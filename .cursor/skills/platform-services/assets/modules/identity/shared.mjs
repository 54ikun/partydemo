export const unavailable = () => ({ ok: false, code: 'PLATFORM_UNAVAILABLE', message: '当前环境不支持平台服务' });

export const failure = (code = 'INTERNAL_ERROR', message = '服务暂不可用，请稍后重试') => ({ ok: false, code, message });

export const duration = (value, fallback) => (Number.isFinite(value) && value >= 0 ? Math.min(value, 60_000) : fallback);

const httpOrigin = value => {
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) ? url.origin : null;
  } catch {
    return null;
  }
};

export function parentOrigin(win, explicit) {
  if (explicit && explicit !== '*') return httpOrigin(explicit);
  const referrer = httpOrigin(win?.document?.referrer);
  if (referrer) return referrer;
  try {
    return httpOrigin(win?.parent?.location?.origin);
  } catch {
    return null;
  }
}

/** HTTPS gateway base without trailing slashes; plain HTTP only for loopback hosts. */
export function apiBase(value) {
  try {
    const url = new URL(value);
    const local = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !local) || url.username || url.password || url.search || url.hash) return null;
    return url.href.replace(/\/+$/, '');
  } catch {
    return null;
  }
}
