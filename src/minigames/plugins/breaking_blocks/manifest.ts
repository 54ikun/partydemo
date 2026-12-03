import { defineManifest } from '../../sdk';

export default defineManifest({
  id: 'breaking_blocks',
  name: '碎裂方块',
  icon: '🧱',
  goal: '注意变红的石板，跳过坠海留下的缺口。',
  hint: 'WASD/方向键寻找稳固白砖 · Space 跨缝跳跃',
  scoring: 'survival',
  durationSec: 14,
  order: 20,
  actions: { primary: '跳跃' },
  camera: { height: 12.8, depth: 12.2, lookY: 0.4 },
});
