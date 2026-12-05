import { rankMinigame } from './minigame-ranking.mjs';

export const MINIGAME_STEP = 1 / 60;
export const MINIGAME_IDS = ['cannon_circle', 'breaking_blocks'];
// CharacterMover prefab values (resources.assets); arena shape remains game-specific.
const jumpProfiles = {
  cannon_circle: { speed: 26, gravity: 90, maxJumps: 2, leeway: 0.3, run: 18, groundAccel: 3000, airAccel: 3000, airBrake: 3000 }, // BulletDodgePlayer #10832
  breaking_blocks: { speed: 13, gravity: 35, maxJumps: 1, leeway: 10, run: 6, groundAccel: 40.5, airAccel: 12.75, airBrake: 0 }, // VoxelTowerPlayer #11452
};
export function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function validIntent(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === 4
    && ['moveX', 'moveZ'].every(k => Number.isFinite(value[k]) && Math.abs(value[k]) <= 1)
    && Math.hypot(value.moveX, value.moveZ) <= 1.000001
    && typeof value.primary === 'boolean' && typeof value.secondary === 'boolean';
}
const idle = { moveX: 0, moveZ: 0, primary: false, secondary: false };
export function createMinigame({ id, players, durationSec = 14 }) {
  if (!MINIGAME_IDS.includes(id) || players.length < 2 || players.length > 8 || new Set(players.map(p => p.id)).size !== players.length) throw new Error('无效小游戏或人数');
  return { id, durationSec, tick: 0, elapsed: 0, ended: false, standings: [], serial: 0, waveTimer: id === 'cannon_circle' ? 0.7 : 0.9,
    players: players.map((p, slot) => {
      const angle = slot / players.length * Math.PI * 2 + Math.PI / 4;
      const x = Math.cos(angle) * 3.05, z = Math.sin(angle) * 3.05;
      return { id: p.id, ai: !!p.ai, x, y: 0, z, vx: 0, vy: 0, vz: 0, alive: true, eliminatedAt: -1,
        grounded: true, lastGroundedTick: 0, jumpsUsed: 0, jumpSerial: 0, primaryHeld: false,
        aiTimer: 0.25 + slot * 0.12, aiTargetX: x, aiTargetZ: z };
    }), balls: [], blocks: Array.from({ length: 25 }, (_, i) => ({ gx: Math.floor(i / 5), gz: i % 5, x: Math.floor(i / 5) * 2.25 - 4.5, z: i % 5 * 2.25 - 4.5, state: 'solid', timer: 0 })) };
}
const under = (s, x, z) => s.blocks.find(b => Math.abs(x - b.x) <= 1.08 && Math.abs(z - b.z) <= 1.08);
export function stepMinigame(s, inputs = new Map(), random = Math.random, jumpPresses) {
  if (s.ended) return false;
  const dt = MINIGAME_STEP;
  s.elapsed = ++s.tick * dt;
  s.waveTimer -= dt;
  if (s.waveTimer <= 0) {
    if (s.id === 'cannon_circle') {
      s.waveTimer = Math.max(0.42, 1.05 - s.elapsed * 0.038);
      const angle = Math.floor(random() * 8) / 8 * Math.PI * 2;
      const x = Math.cos(angle) * 9, z = Math.sin(angle) * 9;
      const alive = s.players.filter(p => p.alive);
      const target = alive.length ? alive[Math.floor(random() * alive.length)] : { x: 0, z: 0 };
      const dx = target.x + (random() - 0.5) * 2.2 - x, dz = target.z + (random() - 0.5) * 2.2 - z;
      const len = Math.max(0.01, Math.hypot(dx, dz)), speed = 7.2 + s.elapsed * 0.28;
      s.balls.push({ id: ++s.serial, x: x * 0.86, y: 0.55, z: z * 0.86, vx: dx / len * speed, vz: dz / len * speed, life: 3.4 });
    } else {
      s.waveTimer = Math.max(0.75, 1.55 - s.elapsed * 0.04);
      const solids = s.blocks.filter(b => b.state === 'solid');
      const count = Math.min(Math.max(1, solids.length - 3), 4 + Math.floor(s.elapsed / 4));
      for (let i = 0; i < count && solids.length; i++) {
        const block = solids.splice(Math.floor(random() * solids.length), 1)[0];
        block.state = 'shaking'; block.timer = 1.05;
      }
    }
  }
  for (const b of s.balls) { b.x += b.vx * dt; b.z += b.vz * dt; b.life -= dt; }
  s.balls = s.balls.filter(b => b.life > 0);
  if (s.id === 'breaking_blocks') for (const b of s.blocks) {
    if (b.state === 'solid') continue;
    b.timer -= dt;
    if (b.timer <= 0) {
      if (b.state === 'shaking') { b.state = 'fallen'; b.timer = 2.4; }
      else { b.state = 'solid'; b.timer = 0; }
    }
  }
  for (const p of s.players) {
    if (!p.alive) {
      p.vy -= (s.id === 'cannon_circle' ? 18 : 20) * dt;
      p.x += p.vx * dt; p.z += p.vz * dt; p.y += p.vy * dt;
      continue;
    }
    const profile = jumpProfiles[s.id];
    p.vy -= profile.gravity * dt;
    const input = inputs.get(p.id) ?? idle;
    let pressed = jumpPresses ? jumpPresses.has(p.id) : input.primary && !p.primaryHeld;
    p.primaryHeld = input.primary;
    let mx = input.moveX * profile.run, mz = input.moveZ * profile.run;
    if (p.ai) {
      mx = 0; mz = 0;
      if (s.id === 'cannon_circle') {
        let dx = -p.x * 0.4, dz = -p.z * 0.4;
        for (const b of s.balls) {
          const x = p.x - b.x, z = p.z - b.z, d = Math.hypot(x, z);
          if (d < 3.6 && d > 0.01) {
            const push = (3.6 - d) * 2.2;
            dx += x / d * push - b.vz / 8 * 1.4; dz += z / d * push + b.vx / 8 * 1.4;
            if (d < 1.55 && p.grounded && random() < 0.14) pressed = true;
          }
        }
        const d = Math.hypot(dx, dz);
        if (d > 0.15) { mx = dx / d * 5.4 * 0.88; mz = dz / d * 5.4 * 0.88; }
      } else {
        p.aiTimer -= dt;
        const support = under(s, p.x, p.z);
        if (p.aiTimer <= 0 || !support || support.state !== 'solid') {
          p.aiTimer = 0.22;
          const best = s.blocks.filter(b => b.state === 'solid').sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z))[0];
          if (best) { p.aiTargetX = best.x + (random() - 0.5) * 0.5; p.aiTargetZ = best.z + (random() - 0.5) * 0.5; }
        }
        const dx = p.aiTargetX - p.x, dz = p.aiTargetZ - p.z, d = Math.hypot(dx, dz);
        if (d > 0.25) { mx = dx / d * 5.4 * 0.88; mz = dz / d * 5.4 * 0.88; }
      }
    }
    if (pressed && (p.grounded || (p.jumpsUsed === 0 && (s.tick - p.lastGroundedTick) * dt < profile.leeway)
      || (p.jumpsUsed > 0 && p.jumpsUsed < profile.maxJumps))) {
      p.vy = profile.speed; p.jumpsUsed++; p.jumpSerial++;
    }
    const dx = mx - p.vx, dz = mz - p.vz, difference = Math.hypot(dx, dz);
    if (difference > 0) {
      const fraction = target => Math.min(1, dt * (p.grounded ? profile.groundAccel : target === 0 ? profile.airBrake : profile.airAccel) / difference);
      p.vx += dx * fraction(mx); p.vz += dz * fraction(mz);
    }
    p.x += p.vx * dt; p.z += p.vz * dt;
    if (s.id === 'cannon_circle') {
      const radius = Math.hypot(p.x, p.z);
      if (radius > 5.75) { p.x *= 5.75 / radius; p.z *= 5.75 / radius; }
    } else { p.x = Math.max(-5.6, Math.min(5.6, p.x)); p.z = Math.max(-5.6, Math.min(5.6, p.z)); }
    p.y += p.vy * dt;
    const support = under(s, p.x, p.z);
    const floor = s.id === 'cannon_circle' || support && support.state !== 'fallen';
    p.grounded = Boolean(floor && p.y <= 0 && p.vy <= 0);
    if (p.grounded) { p.y = 0; p.vy = 0; p.jumpsUsed = 0; p.lastGroundedTick = s.tick; }
    const hit = s.id === 'cannon_circle' && p.y < 0.95 ? s.balls.find(b => Math.hypot(p.x - b.x, p.z - b.z) < 0.78) : null;
    if (hit || p.y < -2.2) {
      p.alive = false; p.eliminatedAt = s.elapsed;
      if (hit) { p.vx = hit.vx * 0.9; p.vy = 7.5; p.vz = hit.vz * 0.9; }
      else { p.vx = 0; p.vz = 0; }
    }
  }
  if (s.elapsed >= s.durationSec || s.players.filter(p => p.alive).length <= 1) {
    s.ended = true;
    s.standings = rankMinigame(s.players.map(p => ({ playerId: p.id, eliminatedAt: p.eliminatedAt })), 'survival', s.elapsed);
  }
  return true;
}
