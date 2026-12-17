import { defineConfig, type Plugin } from 'vite';
import { minigameCatalogPlugin } from './tools/minigame-catalog.mjs';

/**
 * Enable msgpackr's official CSP no-eval path inside @colyseus/msgpackr
 * so the production bundle uses only the pure-JS structure reader.
 */
function colyseusCspSafePlugin(): Plugin {
  return {
    name: 'colyseus-csp-safe-msgpackr',
    transform(code, id) {
      const normalized = id.replaceAll('\\', '/');
      if (!normalized.includes('msgpackr') && !normalized.includes('@colyseus/sdk')) return null;
      if (!code.includes('inlineObjectReadThreshold')) return null;

      let next = code.replace(
        /\/\/ no-eval build\r?\n\s*try\s*\{[^}]*\}\s*catch\s*\(error\)\s*\{[^}]*\}/,
        'inlineObjectReadThreshold = Infinity;',
      );
      next = next.replace(
        /if\s*\(readObject\.count\+\+\s*>\s*inlineObjectReadThreshold\)\s*\{[\s\S]*?return readObject\(\)[^\n]*\r?\n\s*\}/,
        '',
      );
      if (next === code) return null;
      return { code: next, map: null };
    },
  };
}

export default defineConfig({
  base: './',
  optimizeDeps: { include: ['lucide'] },
  plugins: [colyseusCspSafePlugin(), minigameCatalogPlugin()],
  server: {
    host: '127.0.0.1', port: 5174, strictPort: true,
    proxy: {
      '/network': {
        target: process.env.COLYSEUS_PROXY_TARGET || 'http://127.0.0.1:2567', ws: true,
        rewrite: (path) => path.replace(/^\/network/, ''),
      },
    },
  },
  build: {
    rollupOptions: { output: { manualChunks: { three: ['three'], networking: ['@colyseus/sdk'] } } },
  },
});
