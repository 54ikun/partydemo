import { defineManifest } from '../../sdk';

export default defineManifest({
  id: 'cannon_circle',
  name: '加农炮圈',
  icon: '💣',
  goal: '绕开四周加农炮发射的炮弹。',
  hint: 'WASD/方向键躲避炮弹 · Space 跳跃，空中再按一次可二段跳',
  scoring: 'survival',
  durationSec: 14,
  order: 10,
  actions: { primary: '跳跃' },
  camera: { height: 13, depth: 13, lookY: 0.5 },
});
