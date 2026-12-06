export function privateIPv4Addresses(interfaces) {
  const addresses = new Set();
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries || []) {
      if (entry.internal || (entry.family !== 'IPv4' && entry.family !== 4)) continue;
      const parts = entry.address.split('.');
      if (parts.length !== 4 || parts.some(part => !/^\d{1,3}$/.test(part) || Number(part) > 255)) continue;
      const [a, b] = parts.map(Number);
      if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) {
        addresses.add(entry.address);
      }
    }
  }
  return [...addresses];
}

export function createLanConfig(interfaces, userOrigins = '') {
  const phoneUrls = privateIPv4Addresses(interfaces).map(address => `http://${address}:5174`);
  const explicitOrigins = userOrigins.split(',').map(value => value.trim()).filter(Boolean);
  for (const origin of explicitOrigins) {
    let valid = false;
    try {
      const url = new URL(origin);
      valid = ['http:', 'https:'].includes(url.protocol) && url.origin === origin && !origin.includes('*');
    } catch {}
    if (!valid) throw new Error(`COLYSEUS_ORIGINS 必须为精确的 http(s) Origin，不能使用通配符或路径：${origin}`);
  }
  return {
    phoneUrls,
    origins: [...new Set(['http://127.0.0.1:5174', 'http://localhost:5174', ...explicitOrigins, ...phoneUrls])].join(','),
  };
}
