import * as THREE from 'three';
import { defineSession, type MinigameContext } from '../../sdk';
import {
  IDLE_INTENT, applyPlayerIntent, canJump, jump, locomotion, runnerPosition, spawnRunners, syncRunnerRig,
} from '../../kit/runner';

interface CannonBall {
  mesh: THREE.Mesh;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  life: number;
}

const SPEED = 5.4;
const ARENA_RADIUS = 5.75;

function buildArena(ctx: MinigameContext): THREE.Group[] {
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

export default defineSession((ctx) => {
  const cannons = buildArena(ctx);
  const runners = spawnRunners(ctx);
  const balls: CannonBall[] = [];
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
  let spawnTimer = 0.7;

  function fire(): void {
    const elapsed = ctx.elapsed();
    const cannon = cannons[Math.floor(ctx.random() * cannons.length)];
    const aliveList = runners.filter((r) => r.alive);
    const aimTarget = aliveList.length > 0 ? aliveList[Math.floor(ctx.random() * aliveList.length)] : { x: 0, z: 0 };
    const jitterX = (ctx.random() - 0.5) * 2.2;
    const jitterZ = (ctx.random() - 0.5) * 2.2;
    const dx = aimTarget.x + jitterX - cannon.position.x;
    const dz = aimTarget.z + jitterZ - cannon.position.z;
    const len = Math.max(0.01, Math.hypot(dx, dz));
    const ballSpeed = 7.2 + elapsed * 0.28;

    const mesh = new THREE.Mesh(ballGeometry, ballMaterial);
    mesh.castShadow = true;
    mesh.position.set(cannon.position.x * 0.86, 0.55, cannon.position.z * 0.86);
    ctx.root.add(mesh);
    balls.push({
      mesh,
      x: mesh.position.x,
      y: 0.55,
      z: mesh.position.z,
      vx: (dx / len) * ballSpeed,
      vz: (dz / len) * ballSpeed,
      life: 3.4,
    });
    ctx.sfx('cannonFire');
  }

  return {
    update(dt, time, intents) {
      spawnTimer -= dt;
      if (spawnTimer <= 0) {
        spawnTimer = Math.max(0.42, 1.05 - ctx.elapsed() * 0.038);
        fire();
      }

      for (let i = balls.length - 1; i >= 0; i--) {
        const b = balls[i];
        b.x += b.vx * dt;
        b.z += b.vz * dt;
        b.life -= dt;
        b.mesh.position.set(b.x, b.y, b.z);
        b.mesh.rotation.x += dt * 4;
        if (b.life <= 0) {
          b.mesh.removeFromParent();
          balls.splice(i, 1);
        }
      }

      for (const r of runners) {
        if (!r.alive) {
          r.vy -= 18 * dt;
          r.x += r.vx * dt;
          r.y += r.vy * dt;
          r.z += r.vz * dt;
          r.rig.root.position.set(r.x, r.y, r.z);
          r.rig.root.rotation.x += 5 * dt;
          continue;
        }

        r.jumpCooldown = Math.max(0, r.jumpCooldown - dt);
        let mx = 0;
        let mz = 0;
        if (r.player.control !== 'ai') {
          ({ mx, mz } = applyPlayerIntent(ctx, r, intents.get(r.player.id) ?? IDLE_INTENT, SPEED));
        } else {
          let dodgeX = -r.x * 0.4;
          let dodgeZ = -r.z * 0.4;
          for (const b of balls) {
            const dx = r.x - b.x;
            const dz = r.z - b.z;
            const d = Math.hypot(dx, dz);
            if (d < 3.6 && d > 0.01) {
              const push = (3.6 - d) * 2.2;
              dodgeX += (dx / d) * push - (b.vz / 8) * 1.4;
              dodgeZ += (dz / d) * push + (b.vx / 8) * 1.4;
              if (d < 1.55 && canJump(r) && ctx.random() < 0.14) jump(r, 8.2, 0.55);
            }
          }
          const dl = Math.hypot(dodgeX, dodgeZ);
          if (dl > 0.15) {
            mx = (dodgeX / dl) * (SPEED * 0.88);
            mz = (dodgeZ / dl) * (SPEED * 0.88);
          }
        }

        r.x += mx * dt;
        r.z += mz * dt;
        const radial = Math.hypot(r.x, r.z);
        if (radial > ARENA_RADIUS) {
          r.x = (r.x / radial) * ARENA_RADIUS;
          r.z = (r.z / radial) * ARENA_RADIUS;
        }

        r.vy -= 22 * dt;
        r.y = Math.max(0, r.y + r.vy * dt);
        if (r.y === 0) r.vy = 0;
        syncRunnerRig(r, mx, mz, time, locomotion(r, mx, mz));

        if (r.y < 0.95) {
          for (const b of balls) {
            if (Math.hypot(r.x - b.x, r.z - b.z) < 0.78) {
              r.alive = false;
              ctx.eliminate(r.player.id);
              r.vx = b.vx * 0.9;
              r.vy = 7.5;
              r.vz = b.vz * 0.9;
              ctx.sfx('explosion');
              break;
            }
          }
        }
      }
    },
    getPlayerPosition: (playerId) => runnerPosition(runners, playerId),
    dispose() {
      ballGeometry.dispose();
      ballMaterial.dispose();
    },
  };
});
