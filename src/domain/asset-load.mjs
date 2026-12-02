export async function fetchAsset(url, { signal, onProgress = () => {}, fetcher = fetch } = {}) {
  const response = await fetcher(url, { signal });
  if (!response.ok) throw new Error(`资源请求失败 HTTP ${response.status}`);
  const total = Number(response.headers.get('content-length')) || 0;
  const reader = response.body?.getReader();
  if (!reader) {
    const buffer = await response.arrayBuffer();
    signal?.throwIfAborted();
    onProgress(buffer.byteLength, total);
    return buffer;
  }
  const parts = [];
  let loaded = 0;
  try {
    while (true) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      loaded += value.byteLength;
      onProgress(loaded, total);
    }
    signal?.throwIfAborted();
    const bytes = new Uint8Array(loaded);
    let offset = 0;
    for (const part of parts) { bytes.set(part, offset); offset += part.byteLength; }
    return bytes.buffer;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export function withLoadDeadline(work, controller, milliseconds = 90000) {
  let timer;
  let onAbort;
  const aborted = new Promise((_, reject) => {
    onAbort = () => reject(controller.signal.reason || new Error('加载已取消'));
    controller.signal.addEventListener('abort', onAbort, { once: true });
    if (controller.signal.aborted) onAbort();
    timer = setTimeout(() => controller.abort(new Error('加载超时，请检查网络后重试')), milliseconds);
  });
  return Promise.race([work, aborted]).finally(() => {
    clearTimeout(timer);
    controller.signal.removeEventListener('abort', onAbort);
  });
}
