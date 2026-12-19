import { resolve } from 'node:path';
import { discoverMinigames } from '../src/domain/minigame-discovery.mjs';

// Virtual data only: no generated file, server imports or simulation code in the client catalog.
export function minigameCatalogPlugin() {
  const id = 'virtual:minigame-catalog';
  let root;
  let building;
  return {
    name: 'minigame-catalog',
    configResolved(config) {
      root = resolve(config.root, 'src/minigames/plugins');
      building = config.command === 'build';
    },
    // In dev, load().addWatchFile() also registers an import; a directory is not a module.
    configureServer(server) { server.watcher.add(root); },
    resolveId(source) { if (source === id) return '\0' + id; },
    async load(source) {
      if (source !== '\0' + id) return;
      if (building) this.addWatchFile(root);
      const { entries, legacyFolders } = await discoverMinigames(root, message => this.warn(message));
      // The virtual catalog embeds names and rules, so editing a manifest must invalidate it.
      for (const { manifest } of entries) this.addWatchFile(resolve(root, manifest.id, 'manifest.json'));
      return 'export const legacyFolders = ' + JSON.stringify(legacyFolders)
        + ';export default ' + JSON.stringify(entries.map(entry => entry.manifest));
    },
  };
}
