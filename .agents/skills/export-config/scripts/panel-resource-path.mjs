// 资源地址归一化的唯一实现。只改 https://file.craft.qq.com 和相对路径：
// 库资源收成 Game/，其它路径把百分号编码解回中文，相对路径保留原前缀。
// UTF-8 与 GBK 都能解时，只有 GBK 得到汉字而 UTF-8 不是汉字才用 GBK。

function percentEncodedBytes(text) {
  const bytes = [];
  let index = 0;
  while (index < text.length) {
    if (text[index] === '%' && /^[0-9A-Fa-f]{2}$/.test(text.slice(index + 1, index + 3))) {
      bytes.push(Number.parseInt(text.slice(index + 1, index + 3), 16));
      index += 3;
      continue;
    }
    const code = text.charCodeAt(index);
    if (code > 0x7f) return null;
    bytes.push(code);
    index += 1;
  }
  return bytes;
}

function hasCjk(text) {
  return /[\u3400-\u9fff]/.test(text);
}

function decodeGbk(bytes) {
  try {
    return new TextDecoder('gbk', { fatal: true }).decode(Uint8Array.from(bytes));
  } catch {
    return null;
  }
}

function decodeResourcePath(text) {
  const bytes = percentEncodedBytes(text);
  if (!bytes) return text;
  let utf8 = null;
  try {
    utf8 = decodeURIComponent(text);
  } catch {
    utf8 = null;
  }
  const gbk = bytes.some((byte) => byte >= 0x80) ? decodeGbk(bytes) : null;
  if (utf8 && gbk && utf8 !== gbk) {
    return hasCjk(gbk) && !hasCjk(utf8) ? gbk : utf8;
  }
  return utf8 ?? gbk ?? text;
}

function hasNonAscii(text) {
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) > 0x7f) return true;
  }
  return false;
}

function restoreGamePath(source) {
  let path = source;
  try {
    const url = new URL(source);
    if (url.protocol !== 'https:' || url.hostname !== 'file.craft.qq.com') return source;
    path = url.pathname;
  } catch { /* 相对路径 */ }
  if (!/^\/?Game\//.test(path)) return source;
  const decoded = decodeResourcePath(path.startsWith('/') ? path : `/${path}`).replace(/^\/+/, '');
  return decoded.startsWith('Game/') ? decoded : source;
}

function decodeRelativePath(source) {
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(source)) return source;
  const parts = source.match(/^([^?#]*)([?#].*)?$/);
  if (!parts || !parts[1].includes('%')) return source;
  const decoded = decodeResourcePath(parts[1]);
  if (decoded === parts[1] || !hasNonAscii(decoded)) return source;
  const rest = parts[2] ?? '';
  if (/^\/?Game\//.test(decoded)) return decoded.replace(/^\/+/, '') + rest;
  return decoded + rest;
}

function decodeAbsoluteUrl(source) {
  let url;
  try {
    url = new URL(source);
  } catch {
    return source;
  }
  if (url.protocol !== 'https:' || url.hostname !== 'file.craft.qq.com') return source;
  const decodedPath = decodeResourcePath(url.pathname);
  if (decodedPath === url.pathname || !hasNonAscii(decodedPath)) return source;
  const href = url.href;
  const origin = url.origin;
  if (!href.startsWith(origin)) return source;
  const rest = href.slice(origin.length);
  if (!rest.startsWith(url.pathname)) return source;
  return origin + decodedPath + rest.slice(url.pathname.length);
}

export function toPanelResourcePath(value) {
  const source = String(value ?? '').trim();
  if (!source) return source;
  const restored = restoreGamePath(source);
  if (restored.startsWith('Game/')) return restored;
  const absolute = decodeAbsoluteUrl(source);
  if (absolute !== source) return absolute;
  return decodeRelativePath(source);
}
