import * as THREE from 'three';
import { definePresentation } from '../../sdk';
import { runnerPosition, spawnRunners } from '../../kit/runner';
import { runnerPresentation } from '../../kit/runnerPresentation';
import { buildIsles } from './arena';
import rules from './rules.json';
import manifest from './manifest.json';

interface Star { slot: number; x: number; z: number; kind: number; readyAt: number }
interface Arena {
  stars: Star[];
  pickups: Array<{ slot: number; tick: number; kind: number; x: number; z: number; playerId: number }>;
}

const facing = -Math.atan2(manifest.camera.height, manifest.camera.depth);

function gem(color: string) {
  const positions: number[] = [], colors: number[] = [];
  const base = new THREE.Color(color);
  const tip = (i: number, scale: number, z: number) => {
    const a = i * Math.PI / 5, r = (i % 2 ? .5 : 1) * scale;
    return [Math.sin(a) * r, Math.cos(a) * r, z];
  };
  const white = new THREE.Color(0xfffce8);
  const dark = base.clone().multiplyScalar(.27);
  for (let i = 0; i < 10; i++) {
    const a = tip(i, .89, .04), b = tip(i + 1, .89, .04);
    const outer = tip(i, 1, 0), next = tip(i + 1, 1, 0);
    positions.push(...a, ...b, 0, 0, .42, ...outer, ...a, ...b, ...b, ...next, ...outer);
    const shade = base.clone().multiplyScalar(i % 2 ? .7 : 1);
    const edge = i < 3 || i > 7 ? white : dark;
    colors.push(...shade.toArray(), ...shade.toArray(), ...base.clone().lerp(white, i % 2 ? .46 : .93).toArray());
    for (let j = 0; j < 6; j++) colors.push(...edge.toArray());
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geometry;
}

function pickupTexture(points: number, color: string) {
  const canvas = document.createElement('canvas');
  canvas.width = 192;
  canvas.height = 128;
  const g = canvas.getContext('2d')!;
  g.font = '900 88px system-ui, sans-serif';
  g.textAlign = 'center';
  g.lineJoin = 'round';
  g.lineWidth = 15;
  g.strokeStyle = '#10233d';
  g.strokeText('+' + points, 96, 95);
  g.fillStyle = color;
  g.fillText('+' + points, 96, 95);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export default definePresentation<Arena>(ctx => {
  ctx.root.name = manifest.id;
  buildIsles(ctx);
  const runners = spawnRunners(ctx);
  const pose = runnerPresentation(ctx.networked);
  const local = ctx.players.find(p => p.control === 'local');
  const capacity = rules.baseStars + runners.length;
  const plane = new THREE.PlaneGeometry(1.5, 1);
  const ring = new THREE.RingGeometry(.84, 1, 28);
  const matrix = new THREE.Object3D();
  const stars = rules.kinds.map(kind => {
    const texture = pickupTexture(kind.points, kind.color);
    ctx.onDispose(() => texture.dispose());
    const crystal = new THREE.InstancedMesh(gem(kind.color), new THREE.MeshBasicMaterial({
      side: THREE.DoubleSide, vertexColors: true, toneMapped: false,
    }), capacity);
    const halo = new THREE.InstancedMesh(ring, new THREE.MeshBasicMaterial({
      color: kind.color, transparent: true, opacity: .75, depthWrite: false, toneMapped: false,
    }), capacity * 2);
    const bonus = new THREE.InstancedMesh(plane, new THREE.MeshBasicMaterial({
      map: texture, transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
    }), capacity * 2);
    bonus.renderOrder = 5;
    for (const mesh of [crystal, halo, bonus]) {
      mesh.count = 0;
      mesh.frustumCulled = false;
      ctx.root.add(mesh);
      // Host frees the geometry/material; instance buffers have their own lifetime.
      ctx.onDispose(() => mesh.dispose());
    }
    return { crystal, halo, bonus };
  });
  function place(mesh: THREE.InstancedMesh, x: number, y: number, z: number, size: number, pitch: number, angle = 0) {
    matrix.position.set(x, y, z);
    matrix.rotation.set(pitch, 0, angle);
    matrix.scale.setScalar(size);
    matrix.updateMatrix();
    mesh.setMatrixAt(mesh.count++, matrix.matrix);
  }
  const shadow = new THREE.CircleGeometry(.49, 24);
  const shade = new THREE.MeshBasicMaterial({ color: 0x061533, opacity: .47, transparent: true, depthWrite: false });
  for (const r of runners) {
    const mesh = new THREE.Mesh(shadow, shade);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = .02;
    r.rig.root.add(mesh);
    ctx.onDispose(() => mesh.removeFromParent());
  }
  ctx.onDispose(() => { shadow.dispose(); shade.dispose(); });
  let lastTick = 0;
  return {
    present(dt, time, { state }) {
      for (const r of runners) {
        Object.assign(r, state.players.find(p => p.id === r.player.id));
        pose(r, state.tick, dt, time);
      }
      for (const { crystal, halo, bonus } of stars) crystal.count = halo.count = bonus.count = 0;
      for (const star of state.stars) {
        if (star.readyAt) continue;
        const { crystal, halo } = stars[star.kind];
        const size = rules.kinds[star.kind].size;
        const t = time * 3.7 + star.slot * 2.4;
        place(crystal, star.x, .54 + .09 * Math.sin(t), star.z, size, facing, Math.cos(t * .48) * .17);
        place(halo, star.x, .035, star.z, size * (.63 + .05 * Math.cos(t)), -Math.PI / 2);
      }
      for (const pickup of state.pickups) {
        const { halo, bonus } = stars[pickup.kind];
        const progress = (state.tick - pickup.tick) / rules.feedbackTicks;
        if (pickup.tick > lastTick && pickup.playerId === local?.id) ctx.sfx('keyPickup');
        if (progress < .45) place(halo, pickup.x, .04, pickup.z, .37 + progress * 1.65, -Math.PI / 2);
        place(bonus, pickup.x, 2.55 + progress * .95, pickup.z, Math.min(1, (1 - progress) * 4), facing);
      }
      for (const { crystal, halo, bonus } of stars) {
        crystal.instanceMatrix.needsUpdate = halo.instanceMatrix.needsUpdate = bonus.instanceMatrix.needsUpdate = true;
      }
      lastTick = state.tick;
    },
    getPlayerPosition: id => runnerPosition(runners, id),
  };
});
