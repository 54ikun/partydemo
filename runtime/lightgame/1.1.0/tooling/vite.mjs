import { resolve, relative, join } from 'node:path';
import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import { verifyRuntime } from './project.mjs';

export function lightgame(options = {}) {
  const virtualId = 'virtual:lightgame/bootstrap';
  const resolvedId = `\0${virtualId}`;
  const entry = options.entry ?? '/src/main.ts';
  let root, outDir, manifest;
  return {
    name: 'lightgame-platform',
    enforce: 'pre',
    async configResolved(config) {
      root = config.root;
      outDir = resolve(root, config.build.outDir);
      ({ manifest } = await verifyRuntime(root));
      const packageJson = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
      const require = createRequire(join(root, 'package.json'));
      for (const dependency of ['vite', 'three', 'phaser']) {
        const expected = packageJson.dependencies?.[dependency] ?? packageJson.devDependencies?.[dependency];
        if (!expected) continue;
        const packagePath = dependency === 'three'
          ? resolve(require.resolve('three'), '..', '..', 'package.json')
          : require.resolve(`${dependency}/package.json`);
        const actual = JSON.parse(await readFile(packagePath, 'utf8')).version;
        if (actual !== expected) throw new Error(`[LightGame] ${dependency} version mismatch: project requires ${expected}, toolchain provides ${actual}. Align the toolchain; do not silently fall back.`);
      }
    },
    resolveId(id) {
      if (id === virtualId || id === `/${virtualId}`) return resolvedId;
    },
    load(id) {
      if (id !== resolvedId) return;
      const runtimeUrl = `/${relative(root, resolve(root, manifest.root, 'platform/platform.mjs')).replaceAll('\\', '/')}`;
      const identityUrl = `/${relative(root, resolve(root, manifest.root, 'platform/platform-service.mjs')).replaceAll('\\', '/')}`;
      return `let bridge;
try { const sdk = await import(${JSON.stringify(runtimeUrl)}); bridge = sdk.startPlatform(); } catch (error) { console.error('[LightGame] platform startup failed', error); }
if (new URLSearchParams(window.location.search).has('qq_test')) {
  try {
    const { getPlatformService } = await import(${JSON.stringify(identityUrl)});
    void getPlatformService({ initTimeoutMs: 20000 }).init();
  } catch (error) { console.error('[LightGame] QQ identity startup failed', error); }
}
try { await import(${JSON.stringify(entry)}); } catch (error) { console.error('[LightGame] game startup failed', error); throw error; }
if (import.meta.hot) import.meta.hot.dispose(() => bridge?.dispose());
`;
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        let matched = 0;
        const target = entry.replace(/^\.?\//, '');
        const transformed = html.replace(/<script\b([^>]*?)\bsrc\s*=\s*(["'])([^"']+)\2([^>]*)>\s*<\/script>/gi, (tag, before, quote, source) => {
          if (source.replace(/^\.?\//, '') !== target) return tag;
          matched++;
          return `<script type="module" src="/${virtualId}"></script>`;
        });
        if (matched !== 1) throw new Error(`[LightGame] expected exactly one ${entry} module script in index.html, found ${matched}`);
        return transformed;
      },
    },
    async closeBundle() {
      if (options.profile === false || !outDir) return;
      let html;
      try { html = await readFile(join(outDir, 'index.html'), 'utf8'); }
      catch (error) { if (error.code === 'ENOENT') return; throw error; }
      const tag = '<script src="https://file.craft.qq.com/QA/profile_toolbox.js"></script>';
      await writeFile(join(outDir, 'index_profile.html'), html.replace('</head>', `  ${tag}\n</head>`), 'utf8');
    },
  };
}
