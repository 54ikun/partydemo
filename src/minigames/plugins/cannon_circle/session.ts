import * as THREE from 'three';
import { definePresentation, type MinigamePresentationContext } from '../../sdk';
import { runnerPosition, spawnRunners } from '../../kit/runner';
import { runnerPresentation } from '../../kit/runnerPresentation';

function buildArena(ctx: MinigamePresentationContext): THREE.Group[] {
  const tex = ctx.textures;
  const stoneMat = new THREE.MeshStandardMaterial({
    map: tex.stoneWall.map,
    normalMap: tex.stoneWall.normalMap,
    roughnessMap: tex.stoneWall.roughnessMap,
    color: 0xc2b69e,
    roughness: 0.88,
  });
  const cobbleMat = new THREE.MeshStandardMaterial({
    map: tex.cobble.map,
    normalMap: tex.cobble.normalMap,
    roughnessMap: tex.cobble.roughnessMap,
    color: 0xb0a48e,
    roughness: 0.85,
  });
  const bronzeMat = new THREE.MeshStandardMaterial({
    map: tex.goldBronze.map,
    normalMap: tex.goldBronze.normalMap,
    roughnessMap: tex.goldBronze.roughnessMap,
    color: 0xc7a35a,
    roughness: 0.4,
    metalness: 0.8,
  });

  // Weathered maritime stone fortress bastion platform
  const platform = new THREE.Mesh(new THREE.CylinderGeometry(6.5, 7.2, 2.2, 36), stoneMat);
  platform.position.y = -1.1;
  platform.receiveShadow = true;
  platform.castShadow = true;
  const innerRing = new THREE.Mesh(new THREE.CylinderGeometry(5.8, 5.8, 0.08, 36), cobbleMat);
  innerRing.position.y = 0.02;
  innerRing.receiveShadow = true;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(6.15, 0.2, 10, 40), bronzeMat);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.05;
  ctx.root.add(platform, innerRing, rim);

  // 8 surrounding naval cast-iron cannons mounted on weathered oak rafts
  const ironMat = new THREE.MeshStandardMaterial({
    map: tex.castIron.map,
    normalMap: tex.castIron.normalMap,
    roughnessMap: tex.castIron.roughnessMap,
    color: 0x3b4048,
    roughness: 0.42,
    metalness: 0.86,
  });
  const woodMat = new THREE.MeshStandardMaterial({
    map: tex.wood.map,
    normalMap: tex.wood.normalMap,
    roughnessMap: tex.wood.roughnessMap,
    color: 0x734b2b,
    roughness: 0.84,
  });
  const raftGeometry = new THREE.BoxGeometry(1.75, 0.42, 1.75);
  const barrelGeometry = new THREE.CylinderGeometry(0.24, 0.34, 1.55, 14);

  const cannons: THREE.Group[] = [];
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2;
    const r = 9.0;
    const cg = new THREE.Group();
    const raft = new THREE.Mesh(raftGeometry, woodMat);
    raft.position.y = -0.15;
    raft.castShadow = true;
    raft.receiveShadow = true;
    const barrel = new THREE.Mesh(barrelGeometry, ironMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.45, 0.25);
    barrel.castShadow = true;
    cg.add(raft, barrel);
    cg.position.set(Math.cos(ang) * r, 0.15, Math.sin(ang) * r);
    cg.lookAt(0, 0.15, 0);
    ctx.root.add(cg);
    cannons.push(cg);
  }
  return cannons;
}

interface CircleArena {
  balls: Array<{ id: number; x: number; y: number; z: number }>;
}

export default definePresentation<CircleArena>((ctx) => {
  buildArena(ctx);
  const runners = spawnRunners(ctx);
  const presentRunner = runnerPresentation(ctx.networked, -13);
  const balls = new Map<number, THREE.Mesh>();
  const ballGeometry = new THREE.SphereGeometry(0.42, 16, 12);
  const ballMaterial = new THREE.MeshStandardMaterial({
    map: ctx.textures.castIron.map,
    normalMap: ctx.textures.castIron.normalMap,
    color: 0x262930,
    roughness: 0.32,
    metalness: 0.85,
    emissive: 0x9e2a10,
    emissiveIntensity: 0.45,
  });
  return {
    present(dt, time, { state, events }) {
      for (const event of events) if (event.type === 'eliminated' && !ctx.networked) ctx.sfx('explosion');
      for (const [id, mesh] of balls) if (!state.balls.some(b => b.id === id)) { mesh.removeFromParent(); balls.delete(id); }
      for (const b of state.balls) {
        let mesh = balls.get(b.id);
        if (!mesh) {
          mesh = new THREE.Mesh(ballGeometry, ballMaterial);
          mesh.castShadow = true; ctx.root.add(mesh); balls.set(b.id, mesh);
          if (!ctx.networked) ctx.sfx('cannonFire');
        }
        mesh.position.set(b.x, b.y, b.z); mesh.rotation.x += dt * 4;
      }
      for (const r of runners) {
        const p = state.players.find(p => p.id === r.player.id)!;
        Object.assign(r, p);
        const alive = presentRunner(r, state.tick, dt, time);
        if (!alive) r.rig.root.rotation.x += dt * 5;
      }
    },
    getPlayerPosition: (playerId) => runnerPosition(runners, playerId),
    dispose() {
      for (const mesh of balls.values()) mesh.removeFromParent();
      balls.clear();
      ballGeometry.dispose();
      ballMaterial.dispose();
    },
  };
});
