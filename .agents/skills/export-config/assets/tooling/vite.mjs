import { resolve, join } from 'node:path';
import { exportProjectConfig, resolvedProjectConfigs } from './project.mjs';

export function gameConfig() {
  let root, state, server;
  const refresh = async () => {
    await exportProjectConfig(root, { onWarn: message => console.warn(`[LightGame config] ${message}`) });
    state = await resolvedProjectConfigs(root);
  };
  return {
    name: 'lightgame-config',
    enforce: 'pre',
    async configResolved(config) { root = config.root; await refresh(); },
    configureServer(value) { server = value; },
    transform(code, id) {
      const path = resolve(id.split('?')[0]);
      const query = new URLSearchParams(id.includes('?') ? id.slice(id.indexOf('?') + 1) : '');
      const data = state?.resolved.get(path);
      if (data !== undefined && !query.has('raw') && !query.has('url')) return { code: JSON.stringify(data), map: null };
    },
    async hotUpdate(context) {
      if (this.environment.name !== 'client') return;
      const path = resolve(context.file);
      const configRoot = resolve(root, state.manifest.configs);
      if (path === join(root, 'game-runtime.json') || path === join(root, 'unified_data_control_config.json')
          || path.startsWith(`${configRoot}/`) || path.startsWith(`${configRoot}\\`)) {
        await refresh();
        server?.moduleGraph.invalidateAll();
        server?.ws.send({ type: 'full-reload' });
        return [];
      }
    },
  };
}
