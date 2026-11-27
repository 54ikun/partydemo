// One local export pipeline for npm builds and the bound Craft skill.
import { resolve } from 'node:path';
import { runCli } from './skill-modules/export-config/cli.mjs';
import { assertAssetsWired } from './config-export/assert-asset-wiring.mjs';
import { syncAssetControls, readControlSnapshot, applySnapshotAssetAddresses, decodeSnapshotResourcePaths } from './config-export/sync-asset-controls.mjs';
import { syncSceneAssets } from './config-export/sync-scene-assets.mjs';

const project = resolve(process.cwd());
const previousSnapshot = readControlSnapshot(project);
syncAssetControls(project);
syncSceneAssets(project);
await runCli(['export-config', '--project', project]);
applySnapshotAssetAddresses(project, previousSnapshot);
decodeSnapshotResourcePaths(project);
assertAssetsWired(project);
