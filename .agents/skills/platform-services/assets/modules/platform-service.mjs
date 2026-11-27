import { apiBase, duration, failure, parentOrigin, unavailable } from './identity/shared.mjs';
import { createQqSession, readQqRuntime } from './identity/qq-session.mjs';

const SERVICE_KEY = Symbol.for('@game-runtime/platform-service/v1');
const REQUEST_PATH = /^\/[A-Za-z0-9/_-]+$/;
const MAX_WAITERS = 16;

export function createPlatformService(options = {}) {
  const win = options.window ?? (typeof window === 'undefined' ? undefined : window);
  let initialized = false, disposed = false, state = 'pending', identity = null, session = 0, initTimer;
  let origin = null, qqSession = null;
  const waiters = new Set(), requests = new Set(), listeners = new Map();

  const emit = (event, ...args) => {
    for (const listener of [...(listeners.get(event) || [])]) {
      try {
        listener(...args);
      } catch {}
    }
  };

  const log = message => {
    try {
      win?.console?.info?.(`[platform-service] ${message}`);
    } catch {}
  };

  const settle = next => {
    const previous = state;
    state = next;
    clearTimeout(initTimer);
    for (const resolve of waiters) resolve();
    waiters.clear();
    if (previous !== next) {
      log(`state ${previous} -> ${next}`);
      emit('state-change', next, previous);
    }
  };

  const invalidate = () => {
    session++;
    for (const cancel of [...requests]) cancel();
  };

  const sameAccount = next => !!identity && identity.api === next.api && identity.appId === next.appId && identity.playerId === next.playerId;

  const adopt = next => {
    if (!sameAccount(next)) invalidate();
    identity = next;
  };

  const onMessage = event => {
    const message = event.data || {};
    const type = message.type;
    if (type !== 'runtime-init' && type !== 'session-token-refresh') return;
    if (disposed || !origin || event.source !== win?.parent || event.origin !== origin) {
      log(`${type} ignored: source/origin mismatch`);
      return;
    }
    const data = message.data;
    if (!data || typeof data !== 'object') {
      log(`${type} ignored: missing data`);
      return;
    }
    if (type === 'runtime-init') {
      const api = typeof data.api === 'string' ? apiBase(data.api.trim()) : null;
      const token = typeof data.token === 'string' ? data.token.trim() : '';
      const appId = typeof data.app_id === 'string' ? data.app_id.trim() : '';
      const playerId = typeof data.player_id === 'string' ? data.player_id.trim() : '';
      if (!api || !token || !appId || !playerId) {
        log('runtime-init ignored: incomplete identity');
        return;
      }
      adopt({ api, token, appId, playerId, playerName: typeof data.player_name === 'string' ? data.player_name.trim() : '' });
      log('runtime-init active');
      settle('active');
    } else if (identity && typeof data.token === 'string' && data.token.trim()) {
      identity = { ...identity, token: data.token.trim() };
      log('session-token-refresh applied');
      emit('token-refreshed');
    } else {
      log('session-token-refresh ignored');
    }
  };

  const listenToParent = () => {
    origin = parentOrigin(win, options.targetOrigin);
    if (!win?.addEventListener || !win.parent || win.parent === win) {
      log('noop: not in a parent frame');
      settle('noop');
    } else if (!origin) {
      log('noop: parent origin unresolved');
      settle('noop');
    } else {
      win.addEventListener('message', onMessage);
      win.addEventListener('pagehide', service.dispose);
      initTimer = setTimeout(() => {
        log('noop: runtime-init timed out');
        settle('noop');
      }, duration(options.initTimeoutMs, 5e3));
      log(`listening for runtime-init from ${origin}`);
    }
  };

  const applyQqIdentity = next => {
    if (disposed) return;
    if (state === 'active' && sameAccount(next)) {
      identity = next;
      log('qq session refreshed');
      emit('token-refreshed');
      return;
    }
    adopt(next);
    log('qq session active');
    settle('active');
  };

  const failQqSession = reason => {
    log(`qq session failed: ${reason}`);
    if (state === 'pending') settle('noop');
  };

  const onQqPageHide = event => {
    if (event.persisted || disposed) return;
    service.dispose();
  };

  const startQq = runtime => {
    if (runtime.invalid) {
      log(`noop: qq runtime config ${runtime.reason}`);
      settle('noop');
      return;
    }
    win.addEventListener?.('pagehide', onQqPageHide);
    initTimer = setTimeout(() => {
      log('noop: qq session timed out');
      settle('noop');
    }, duration(options.initTimeoutMs, 5e3));
    qqSession = createQqSession({ win, runtime, loadSdk: options.loadQqSdk, log, apply: applyQqIdentity, fail: failQqSession });
    void qqSession.start();
  };

  const dispatch = async (request, expectedSession) => {
    if (disposed || state !== 'active' || session !== expectedSession) return unavailable();
    const currentIdentity = identity;
    const controller = new AbortController();
    let timer, cancel;
    const interrupted = new Promise(resolve => {
      cancel = () => {
        controller.abort();
        resolve(unavailable());
      };
      requests.add(cancel);
      timer = setTimeout(() => {
        controller.abort();
        resolve(failure());
      }, duration(request.timeoutMs, 1e4));
    });
    const operation = async () => {
      try {
        const headers = new Headers(request.headers);
        headers.set('Content-Type', 'application/json');
        headers.set('Authorization', `Bearer ${currentIdentity.token}`);
        const fetchImpl = win?.fetch ? win.fetch.bind(win) : globalThis.fetch;
        const response = await fetchImpl(`${currentIdentity.api}${request.path}`, {
          method: 'POST',
          headers,
          body: JSON.stringify(request.body ?? {}),
          signal: controller.signal,
          redirect: 'error',
          credentials: 'omit',
        });
        if (response.status === 401) return failure('AUTH_FAILED', '登录态失效');
        if (response.status === 403) return failure('FORBIDDEN', '无权操作');
        if (response.status !== 200) return failure();
        const envelope = await response.json();
        if (envelope?.code !== 0 || typeof envelope?.data?.result !== 'string' || !envelope.data.result) return failure();
        const data = envelope.data;
        return { ok: data.result === 'OK', code: data.result, message: typeof data.message === 'string' ? data.message : '', data };
      } catch {
        return failure();
      }
    };
    try {
      const result = await Promise.race([operation(), interrupted]);
      if (disposed || session !== expectedSession) return unavailable();
      return { ...result, tokenChanged: identity.token !== currentIdentity.token };
    } finally {
      clearTimeout(timer);
      requests.delete(cancel);
    }
  };

  const service = {
    get disposed() {
      return disposed;
    },
    init() {
      if (initialized || disposed) return Promise.resolve();
      initialized = true;
      const qq = readQqRuntime(win);
      if (qq) startQq(qq);
      else listenToParent();
      return Promise.resolve();
    },
    whenReady() {
      void service.init();
      if (state !== 'pending' || disposed) return Promise.resolve();
      if (waiters.size >= MAX_WAITERS) {
        const oldest = waiters.values().next().value;
        waiters.delete(oldest);
        oldest();
      }
      return new Promise(resolve => waiters.add(resolve));
    },
    getState: () => state,
    isReady: () => state === 'active' && !disposed,
    getApi: () => identity?.api ?? '',
    getAppId: () => identity?.appId ?? '',
    getPlayerId: () => identity?.playerId ?? '',
    getPlayerName: () => identity?.playerName ?? '',
    getSessionId: () => session,
    async request(request) {
      if (!request || typeof request.path !== 'string' || !REQUEST_PATH.test(request.path)) return failure('INVALID_ARGUMENT', '非法请求路径');
      const expected = request.sessionId ?? (state === 'pending' ? null : session);
      await service.whenReady();
      if (disposed || state !== 'active' || (expected !== null && expected !== session)) return unavailable();
      const requestSession = session;
      let result = await dispatch(request, requestSession);
      if (result.code === 'AUTH_FAILED' && (result.tokenChanged || (await qqSession?.reauthenticate()))) {
        result = await dispatch(request, requestSession);
      }
      const { tokenChanged, ...publicResult } = result;
      return publicResult;
    },
    on(event, listener) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(listener);
      return () => service.off(event, listener);
    },
    off(event, listener) {
      listeners.get(event)?.delete(listener);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      qqSession?.dispose();
      qqSession = null;
      invalidate();
      identity = null;
      settle('noop');
      win?.removeEventListener?.('message', onMessage);
      win?.removeEventListener?.('pagehide', service.dispose);
      win?.removeEventListener?.('pagehide', onQqPageHide);
      emit('dispose');
      listeners.clear();
      if (win?.[SERVICE_KEY] === service) delete win[SERVICE_KEY];
    },
  };
  return service;
}

export function getPlatformService(options = {}) {
  const win = options.window ?? (typeof window === 'undefined' ? undefined : window);
  if (!win) throw new Error('getPlatformService requires a browser window');
  if (!win[SERVICE_KEY] || win[SERVICE_KEY].disposed) win[SERVICE_KEY] = createPlatformService({ ...options, window: win });
  return win[SERVICE_KEY];
}

const METHODS = ['init', 'whenReady', 'getState', 'isReady', 'getApi', 'getAppId', 'getPlayerId', 'getPlayerName', 'getSessionId', 'request', 'on', 'off', 'dispose'];

export const PlatformServiceManager = Object.freeze(Object.fromEntries(METHODS.map(method => [method, (...args) => getPlatformService()[method](...args)])));
