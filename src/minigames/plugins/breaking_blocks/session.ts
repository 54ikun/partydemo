import * as THREE from 'three';
import { definePresentation } from '../../sdk';
import { runnerPosition, spawnRunners } from '../../kit/runner';
import { runnerPresentation } from '../../kit/runnerPresentation';

interface BlockArena {
  blocks: Array<{ gx: number; gz: number; x: number; z: number; state: 'solid' | 'shaking' | 'fallen'; timer: number }>;
}

export default definePresentation<BlockArena>((ctx) => {
  const presentRunner = runnerPresentation(ctx.networked, -10, .25);
  const geometry = new THREE.BoxGeometry(2.08, 0.78, 2.08);
  const blocks = Array.from({ length: 25 }, (_, i) => {
    const mat = new THREE.MeshStandardMaterial({
      map: ctx.textures.stoneWall.map, normalMap: ctx.textures.stoneWall.normalMap,
      roughnessMap: ctx.textures.stoneWall.roughnessMap, roughness: 0.84, metalness: 0.06,
    });
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.receiveShadow = true; mesh.castShadow = true; ctx.root.add(mesh);
    mesh.position.set(Math.floor(i / 5) * 2.25 - 4.5, -0.39, i % 5 * 2.25 - 4.5);
    return { mesh, mat };
  });
  const runners = spawnRunners(ctx);
  return {
    present(dt, time, { state, events }) {
      for (const event of events) if (event.type === 'eliminated' && !ctx.networked) ctx.sfx('hit');
      state.blocks.forEach((b, i) => {
        const { mesh, mat } = blocks[i];
        mat.color.setHex(b.state === 'shaking' ? 0xc95238 : (b.gx + b.gz) % 2 === 0 ? 0xd0c3a8 : 0xb5a78c);
        mat.emissive.setHex(b.state === 'shaking' ? 0x6e1a0a : 0);
        mat.emissiveIntensity = b.state === 'shaking' ? 0.45 : 0;
        mesh.position.set(b.x + (b.state === 'shaking' ? Math.sin(time * 48) * 0.08 : 0),
          b.state === 'fallen' ? Math.max(-4.5, -0.39 - (2.4 - b.timer) * 10) : -0.39,
          b.z + (b.state === 'shaking' ? Math.cos(time * 44) * 0.08 : 0));
      });
      for (const r of runners) {
        const p = state.players.find(p => p.id === r.player.id)!;
        Object.assign(r, p);
        const alive = presentRunner(r, state.tick, dt, time);
        if (!alive) r.rig.root.rotation.z += 4 * dt;
      }
    },
    getPlayerPosition: playerId => runnerPosition(runners, playerId),
  };
});
