export const PROTOCOL_VERSION = 1;
export const MAX_MESSAGE_BYTES = 4096;

/** Transport-neutral admission gate. Actor identity must come from the connection. */
export function createCommandGate({ now = Date.now, burst = 30, perSecond = 15 } = {}) {
  let lastSequence = 0;
  let tokens = burst;
  let lastTime = now();
  return {
    accept(message) {
      const time = now();
      tokens = Math.min(burst, tokens + Math.max(0, time - lastTime) * perSecond / 1000);
      lastTime = time;
      if (tokens < 1) return { ok: false, error: 'RATE_LIMITED' };
      tokens -= 1;
      if (!message || typeof message !== 'object' || Array.isArray(message)) return { ok: false, error: 'INVALID_COMMAND' };
      if (message.protocolVersion !== PROTOCOL_VERSION) return { ok: false, error: 'PROTOCOL_MISMATCH' };
      if (!Number.isSafeInteger(message.sequence) || message.sequence <= lastSequence) return { ok: false, error: 'STALE_SEQUENCE' };
      if (typeof message.type !== 'string' || message.type.length > 64) return { ok: false, error: 'INVALID_COMMAND' };
      let encoded;
      try { encoded = JSON.stringify(message); } catch { return { ok: false, error: 'INVALID_COMMAND' }; }
      if (new TextEncoder().encode(encoded).length > MAX_MESSAGE_BYTES) return { ok: false, error: 'MESSAGE_TOO_LARGE' };
      lastSequence = message.sequence;
      return { ok: true };
    },
  };
}
