import { apiBase } from './shared.mjs';

const EXCHANGE_PATH = '/api/auth/qq-game-session';
const EXCHANGE_TIMEOUT_MS = 10_000;
const BRIDGE_WAIT_MS = 10_000;
const BRIDGE_POLL_MS = 50;
const DEFAULT_EXPIRES_IN_S = 1800;
/** session_token cannot be renewed; a fresh login() + exchange runs this long before expiry. */
const REFRESH_LEAD_MS = 120_000;
const MIN_REFRESH_DELAY_MS = 30_000;
/** Stops a burst of 401s from turning into a burst of login() + exchange round trips. */
const RETRY_COOLDOWN_MS = 5_000;

/** `api` comes from the URL, so it is the only thing deciding where game_token is sent. */
const QQ_API_HOST = /(^|\.)craft\.qq\.com$/;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

const text = value => (typeof value === 'string' ? value.trim() : '');

/** Hosts disagree on naming (`game_token` vs `gameToken`); snake_case wins when both are present. */
const pick = (source, snake, camel) => {
  const value = source?.[snake];
  return value == null || value === '' ? source?.[camel] : value;
};

const trustedApi = value => {
  const api = apiBase(value);
  if (!api) return null;
  const { hostname } = new URL(api);
  return QQ_API_HOST.test(hostname) || LOOPBACK.has(hostname) ? api : null;
};

class QqSessionError extends Error {
  constructor(reason, { status = 0, permanent = false } = {}) {
    super(reason);
    this.status = status;
    this.permanent = permanent;
  }
}

/** Craft appends `api`, `app_id`, `qq_test` to the game URL when syncing to QQ; `qq_test` alone marks the QQ host. */
export function readQqRuntime(win) {
  const search = win?.location?.search;
  const params = new URLSearchParams(typeof search === 'string' ? search : '');
  if (!params.has('qq_test')) return null;
  const api = trustedApi(text(params.get('api')));
  const appId = text(params.get('app_id'));
  const flag = text(params.get('qq_test'));
  const qqTest = flag === '0' || flag === '1' ? Number(flag) : null;
  if (api && appId && qqTest !== null) return { api, appId, qqTest };
  const problems = [!api && 'api (need https *.craft.qq.com, no query/hash)', !appId && 'app_id', qqTest === null && 'qq_test (need 0 or 1)'].filter(Boolean);
  return { invalid: true, reason: `missing or invalid: ${problems.join(', ')}` };
}

/** The SDK picks bridge or mock once, at evaluation time, so it must load after the host bridge exists. */
export async function loadQqSdk(win) {
  const deadline = Date.now() + BRIDGE_WAIT_MS;
  while (!win?.qqAiGameSdk && typeof win?.__qqAiGameBridge?.invoke !== 'function') {
    if (Date.now() >= deadline) return null;
    await new Promise(resolve => setTimeout(resolve, BRIDGE_POLL_MS));
  }
  if (!win?.qqAiGameSdk) await import('./qq-ai-game-sdk.min.js');
  return win?.qqAiGameSdk ?? null;
}

const sessionData = payload => {
  if (typeof payload?.session_token === 'string') return payload;
  if (payload?.code === 0 && payload.data && typeof payload.data === 'object') return payload.data;
  return null;
};

export function createQqSession({ win, runtime, loadSdk = loadQqSdk, log, apply, fail, now = Date.now }) {
  const fetchImpl = win?.fetch ? win.fetch.bind(win) : globalThis.fetch;
  let sdk = null, stopped = false, inflight = null, timer, controller = null, expiresAt = 0, attemptedAt = 0;

  const resolveSdk = async () => {
    if (!sdk) {
      try {
        sdk = await loadSdk(win);
      } catch {
        throw new QqSessionError('sdk load failed');
      }
    }
    if (!sdk || typeof sdk.login !== 'function') throw new QqSessionError('sdk unavailable', { permanent: true });
    if (sdk.isMock) throw new QqSessionError('sdk in mock mode', { permanent: true });
    return sdk;
  };

  const login = async () => {
    let result;
    const ready = await resolveSdk();
    if (stopped) throw new QqSessionError('disposed');
    try {
      result = await ready.login();
    } catch (error) {
      throw new QqSessionError(`login ${text(error?.code) || 'failed'}`);
    }
    const gopenid = text(result?.gopenid);
    const gameToken = text(pick(result, 'game_token', 'gameToken'));
    if (!gopenid || !gameToken) throw new QqSessionError('login returned no credentials');
    return { gopenid, gameToken };
  };

  const exchange = async () => {
    const { gopenid, gameToken } = await login();
    if (stopped) throw new QqSessionError('disposed');
    const request = new AbortController();
    controller = request;
    const timeout = setTimeout(() => request.abort(), EXCHANGE_TIMEOUT_MS);
    try {
      const response = await fetchImpl(`${runtime.api}${EXCHANGE_PATH}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ app_id: runtime.appId, qq_test: runtime.qqTest, game_token: gameToken, gopenid }),
        signal: request.signal,
        redirect: 'error',
        credentials: 'omit',
      });
      if (response.status !== 200) {
        const permanent = response.status === 400 || response.status === 403 || response.status === 503;
        throw new QqSessionError(`exchange http ${response.status}`, { status: response.status, permanent });
      }
      const data = sessionData(await response.json());
      const token = text(data?.session_token);
      const playerId = text(data?.player_id);
      if (!token || !playerId) throw new QqSessionError('exchange response malformed');
      const ttl = Number(pick(data, 'expires_in', 'expiresIn'));
      const expiresIn = ttl > 0 ? ttl : DEFAULT_EXPIRES_IN_S;
      const playerName = text(data.player_name) || `用户${playerId.slice(-6)}`;
      return { identity: { api: runtime.api, token, appId: runtime.appId, playerId, playerName }, expiresIn };
    } catch (error) {
      if (error instanceof QqSessionError) throw error;
      throw new QqSessionError('exchange network error');
    } finally {
      clearTimeout(timeout);
      if (controller === request) controller = null;
    }
  };

  const attempt = async () => {
    try {
      return await exchange();
    } catch (error) {
      if (error.status !== 401 || stopped) throw error;
      return exchange();
    }
  };

  const schedule = expiresIn => {
    expiresAt = now() + expiresIn * 1000;
    clearTimeout(timer);
    const delay = Math.max(expiresIn * 1000 - REFRESH_LEAD_MS, MIN_REFRESH_DELAY_MS);
    timer = setTimeout(() => void refresh(), delay);
  };

  const refresh = () => {
    if (stopped) return Promise.resolve(false);
    if (inflight) return inflight;
    inflight = (async () => {
      try {
        const result = await attempt();
        if (stopped) return false;
        schedule(result.expiresIn);
        apply(result.identity);
        return true;
      } catch (error) {
        if (stopped) return false;
        if (error.permanent) stop();
        fail(error.message);
        return false;
      } finally {
        attemptedAt = now();
        inflight = null;
      }
    })();
    return inflight;
  };

  const coolingDown = () => attemptedAt > 0 && now() - attemptedAt < RETRY_COOLDOWN_MS;

  const onVisibility = () => {
    if (stopped || inflight || win?.document?.visibilityState !== 'visible' || coolingDown()) return;
    if (expiresAt && now() < expiresAt - REFRESH_LEAD_MS) return;
    void refresh();
  };

  function stop() {
    stopped = true;
    clearTimeout(timer);
    controller?.abort();
    win?.document?.removeEventListener?.('visibilitychange', onVisibility);
  }

  return {
    start() {
      win?.document?.addEventListener?.('visibilitychange', onVisibility);
      log('qq session exchanging');
      return refresh();
    },
    /** Resolves true once a new session_token is in place; shares an exchange already in flight. */
    reauthenticate() {
      if (inflight) return refresh();
      if (stopped || coolingDown()) return Promise.resolve(false);
      return refresh();
    },
    dispose: stop,
  };
}
