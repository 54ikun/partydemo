import * as THREE from 'three';
import { defineSession } from '../../sdk';
import { IDLE_INTENT, applyPlayerIntent, locomotion, runnerPosition, spawnRunners, syncRunnerRig } from '../../kit/runner';

interface FallingBlock {
  gx: number;
  gz: number;
  x: number;
  z: number;
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  state: 'solid' | 'shaking' | 'fallen';
  timer: number;
}

const SPEED = 5.4;
const GRID = 5;
const STEP = 2.25;
const baseColor = (blk: Pick<FallingBlock, 'gx' | 'gz'>) => ((blk.gx + blk.gz) % 2 === 0 ? 0xd0c3a8 : 0xb5a78c);

export default defineSession((ctx) => {
  const tex = ctx.textures;
  const blocks: FallingBlock[] = [];
  const geometry = new THREE.BoxGeometry(2.08, 0.78, 2.08);
  const offset = ((GRID - 1) * STEP) / 2;
  for (let gx = 0; gx < GRID; gx++) {
    for (let gz = 0; gz < GRID; gz++) {
      const x = gx * STEP - offset;
      const z = gz * STEP - offset;
      const mat = new THREE.MeshStandardMaterial({
        map: tex.stoneWall.map,
        normalMap: tex.stoneWall.normalMap,
        roughnessMap: tex.stoneWall.roughnessMap,
        color: baseColor({ gx, gz }),
        roughness: 0.84,
        metalness: 0.06,
      });
      const mesh = new THREE.Mesh(geometry, mat);
      mesh.position.set(x, -0.39, z);
      mesh.receiveShadow = true;
      mesh.castShadow = true;
      ctx.root.add(mesh);
      blocks.push({ gx, gz, x, z, mesh, mat, state: 'solid', timer: 0 });
    }
  }
  const runners = spawnRunners(ctx);
  let waveTimer = 0.9;

  const findBlockUnder = (x: number, z: number): FallingBlock | null =>
    blocks.find((blk) => Math.abs(x - blk.x) <= 1.08 && Math.abs(z - blk.z) <= 1.08) ?? null;

  function updateBlocks(dt: number, time: number): void {
    waveTimer -= dt;
    if (waveTimer <= 0) {
      const elapsed = ctx.elapsed();
      waveTimer = Math.max(0.75, 1.55 - elapsed * 0.04);
      const solids = blocks.filter((b) => b.state === 'solid');
      const count = Math.min(Math.max(1, solids.length - 3), 4 + Math.floor(elapsed / 4));
      for (let i = 0; i < count && solids.length > 0; i++) {
        const blk = solids.splice(Math.floor(ctx.random() * solids.length), 1)[0];
        blk.state = 'shaking';
        blk.timer = 1.05;
        blk.mat.color.setHex(0xc95238);
        blk.mat.emissive.setHex(0x6e1a0a);
        blk.mat.emissiveIntensity = 0.45;
      }
    }

    for (const blk of blocks) {
      if (blk.state === 'shaking') {
        blk.timer -= dt;
        blk.mesh.position.x = blk.x + Math.sin(time * 48) * 0.08;
        blk.mesh.position.z = blk.z + Math.cos(time * 44) * 0.08;
        if (blk.timer <= 0) {
          blk.state = 'fallen';
          blk.timer = 2.4;
          blk.mesh.position.set(blk.x, -0.39, blk.z);
        }
      } else if (blk.state === 'fallen') {
        blk.timer -= dt;
        blk.mesh.position.y = Math.max(-4.5, blk.mesh.position.y - 10 * dt);
        if (blk.timer <= 0) {
          blk.state = 'solid';
          blk.mesh.position.set(blk.x, -0.39, blk.z);
          blk.mat.color.setHex(baseColor(blk));
          blk.mat.emissive.setHex(0x000000);
          blk.mat.emissiveIntensity = 0;
        }
      }
    }
  }

  return {
    update(dt, time, intents) {
      updateBlocks(dt, time);

      for (const r of runners) {
        if (!r.alive) {
          r.vy -= 20 * dt;
          r.y += r.vy * dt;
          r.rig.root.position.set(r.x, r.y, r.z);
          r.rig.root.rotation.z += 4 * dt;
          continue;
        }

        r.jumpCooldown = Math.max(0, r.jumpCooldown - dt);
        let mx = 0;
        let mz = 0;
        if (r.player.control !== 'ai') {
          ({ mx, mz } = applyPlayerIntent(ctx, r, intents.get(r.player.id) ?? IDLE_INTENT, SPEED));
        } else {
          r.aiTimer -= dt;
          const under = findBlockUnder(r.x, r.z);
          if (r.aiTimer <= 0 || !under || under.state !== 'solid') {
            r.aiTimer = 0.22;
            let best: FallingBlock | null = null;
            let bestD = Infinity;
            for (const sb of blocks) {
              if (sb.state !== 'solid') continue;
              const d = Math.hypot(sb.x - r.x, sb.z - r.z);
              if (d < bestD) {
                bestD = d;
                best = sb;
              }
            }
            if (best) {
              r.aiTargetX = best.x + (ctx.random() - 0.5) * 0.5;
              r.aiTargetZ = best.z + (ctx.random() - 0.5) * 0.5;
            }
          }
          const dx = r.aiTargetX - r.x;
          const dz = r.aiTargetZ - r.z;
          const d = Math.hypot(dx, dz);
          if (d > 0.25) {
            mx = (dx / d) * (SPEED * 0.88);
            mz = (dz / d) * (SPEED * 0.88);
          }
        }

        r.x = THREE.MathUtils.clamp(r.x + mx * dt, -5.6, 5.6);
        r.z = THREE.MathUtils.clamp(r.z + mz * dt, -5.6, 5.6);

        const support = findBlockUnder(r.x, r.z);
        const hasFloor = support !== null && support.state !== 'fallen';
        r.vy -= 22 * dt;
        r.y += r.vy * dt;
        if (hasFloor && r.y <= 0 && r.vy <= 0) {
          r.y = 0;
          r.vy = 0;
        }

        if (r.y < -2.2) {
          r.alive = false;
          ctx.eliminate(r.player.id);
          ctx.sfx('hit');
        }
        syncRunnerRig(r, mx, mz, time, locomotion(r, mx, mz, r.y < 0 && !hasFloor));
      }
    },
    getPlayerPosition: (playerId) => runnerPosition(runners, playerId),
  };
});
