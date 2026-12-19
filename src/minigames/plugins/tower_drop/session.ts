import * as THREE from 'three';
import { definePresentation, type MinigamePresentationContext } from '../../sdk';
import { spawnRunners, runnerPosition } from '../../kit/runner';
import { ThirdPersonCamera } from '../../kit/thirdPerson';
import { levelsFor, turn, type Disc } from './course.mjs';
import rules from './rules.json';
import { makeTower } from './tower';
import { skyRace } from './sky';

interface Climber {
  layer: number;
  angle: number;
  radius: number;
  best: number;
  scoredAt: number;
  resetAt: number;
  finishTick: number | null;
}
interface TowerState {
  discs: Disc[];
  players: Climber[];
}

function feedback(ctx: MinigamePresentationContext) {
  const canvas = document.createElement('canvas');
  canvas.width = 384;
  canvas.height = 128;
  const g = canvas.getContext('2d')!;
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const tag = new THREE.Sprite(new THREE.SpriteMaterial({
    map, transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
  }));
  tag.scale.set(2.85, .95, 1);
  ctx.onDispose(() => tag.material.dispose());
  tag.renderOrder = 20;
  ctx.root.add(tag);
  ctx.onDispose(() => map.dispose());
  tag.visible = false;
  return (label: string, color: string) => {
    tag.visible = !!label;
    if (label && label !== tag.name) {
      g.clearRect(0,0,384,128);
      g.textAlign = 'center';
      g.lineJoin = 'round';
      g.font = '900 76px system-ui, sans-serif';
      g.lineWidth = 16;
      g.strokeStyle = '#092450';
      g.strokeText(label, 192, 94);
      g.fillStyle = color;
      g.fillText(label, 192, 94);
      tag.name = label;
      map.needsUpdate = true;
    }
    return tag;
  };
}

export default definePresentation<TowerState>(ctx => {
  ctx.root.name = 'tower_drop';
  const total = levelsFor(ctx.durationSec);
  const { tower, decks, runnerWorld } = makeTower(ctx, total);
  const sky = skyRace(ctx);
  const runners = spawnRunners(ctx, rules.startRadius);
  const slot = Math.max(0, ctx.players.findIndex(p => p.control === 'local'));
  const local = runners[slot];
  const show = feedback(ctx);
  const shadowGeo = new THREE.CircleGeometry(.47, 24);
  const shadowMat = new THREE.MeshBasicMaterial({ color: 0x001136, opacity: .42, transparent: true, depthWrite: false });
  const dots = runners.map((r, index) => {
    const a = index * Math.PI * 2 / runners.length;
    r.rig.root.position.set(Math.sin(a)*rules.startRadius, 0, Math.cos(a)*rules.startRadius);
    r.rig.root.rotation.y = a + Math.PI / 2;
    const shadow = new THREE.Mesh(shadowGeo, shadowMat);
    shadow.rotation.x = -Math.PI/2;
    ctx.root.add(shadow);
    return shadow;
  });
  const thirdPerson = new ThirdPersonCamera();
  const start = local.rig.root.position;
  thirdPerson.follow(start.x, 0, start.z, slot * Math.PI * 2 / runners.length - Math.PI / 2);
  let prevTick = 0;
  return {
    thirdPerson,
    present(dt, time, { state }) {
      const me = state.players[slot];
      const tick = state.tick;
      // Keep a stable vertical origin across drops. Horizontal positions stay in
      // world axes so a manual camera heading survives turns and respawns.
      const lift = me.layer > 0 ? Math.max(0, me.y + me.layer * rules.levelHeight) * .42 : 0;
      const height = me.y - lift;
      tower.position.y = -height;
      sky.position.y = -height * .8;
      thirdPerson.follow(me.x, 0, me.z, me.angle - Math.PI / 2);
      ctx.root.localToWorld(runnerWorld.set(me.x, lift, me.z));
      decks.forEach((disc, i) => {
        disc.rotation.y = turn(state.discs[i], tick);
      });

      runners.forEach((r, index) => {
        const p = state.players[index];
        const root = r.rig.root;
        r.x = p.x; r.y = p.y; r.z = p.z;
        root.position.set(p.x, p.y-height, p.z);
        const nearby = Math.hypot(p.x-me.x, p.z-me.z) < .68;
        root.visible = r === local || !nearby || Math.abs(me.y-p.y) > 2;
        const shadow = dots[index];
        shadow.visible = root.visible && p.grounded;
        shadow.position.copy(root.position);
        shadow.position.y += .045;
        const speed = Math.hypot(p.vx, p.vz);
        if (!p.layer) root.rotation.y = p.angle + Math.PI / 2;
        else if (speed > .1) {
          const yaw = Math.atan2(p.vx, p.vz) - root.rotation.y;
          root.rotation.y += Math.atan2(Math.sin(yaw), Math.cos(yaw)) * Math.min(1, dt * 18);
        }
        const jumping = p.jumpSerial !== r.presentedJump;
        // lastGroundedTick advances every grounded tick. Only a touchdown starts the landing pose.
        if (!p.grounded || !p.layer) r.landUntil = 0;
        else if (r.wasAirborne) r.landUntil = time + (speed > .1 ? .06 : .15);
        r.wasAirborne = !p.grounded;
        const motion = p.finishTick != null ? 'victory' : !p.grounded ? p.vy > 0 ? 'jump' : 'fall'
          : time < r.landUntil ? 'land' : speed > .1 ? 'run' : 'idle';
        r.rig.updateMotion(time, motion, 0, speed / 2.55, jumping);
        r.presentedJump = p.jumpSerial;
        if (r === local && jumping) ctx.sfx('jump');
      });
      if (me.resetAt > prevTick) ctx.sfx('hit');
      else if (me.finishTick != null && me.finishTick > prevTick) ctx.sfx('chestFanfare');
      else if (me.scoredAt > prevTick) ctx.sfx('keyPickup');
      const reset = me.resetAt > 0 && tick - me.resetAt < 38;
      const gain = me.scoredAt > 0 && tick - me.scoredAt < 32;
      const tag = show(me.finishTick != null ? '已到底' : reset ? '回到起点' : gain ? '+' + me.best : '',
        reset ? '#ff7369' : '#ffe539');
      if (tag.visible) {
        tag.position.copy(local.rig.root.position);
        tag.position.y += 2.18 + (gain ? (tick - me.scoredAt) * .009 : 0);
      }
      prevTick = tick;
    },
    getPlayerPosition: id => runnerPosition(runners, id),
  };
});
