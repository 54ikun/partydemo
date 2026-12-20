import { createRunnerState, finishMinigame, seededRandom } from '../../../domain/minigame-simulation.mjs';
import { advanceTimer, eliminateRunner, frameIntent, moveRunner } from '../../../domain/minigame-gameplay.mjs';
import manifest from './manifest.json' with { type: 'json' };
import shaft from './shaft.json' with { type: 'json' };

// Boxes: center X, width, asset. Boards: X at lower and upper lips, width.
const { rows, rise, depth, stride, startWater } = shaft;
const summit = rows.length - 1, half = depth/2, gap = stride-depth;
const profile = {
  run: 5.9, groundAccel: 64, airAccel: 15, airBrake: 10, gravity: 25,
  maxJumps: 0, leeway: 0, boundary: { halfWidth: 11, halfDepth: stride*summit+7 },
};
const idle = { moveX: 0, moveZ: 0, primary: false, secondary: false };
const indexAt = z => Math.floor((-z+half)/stride);
const boxAt = (row,x) => row.boxes.find(([cx,w]) => Math.abs(x-cx) <= w/2+.05);
const boardX = ([a,b], t) => a+(b-a)*t;

function surface(x,z) {
  const i = indexAt(z), row = rows[i];
  if (!row) return -Infinity;
  const t = (-z-i*stride-half)/gap;
  if (t <= 0) return boxAt(row,x) ? i*rise : -Infinity;
  return row.boards.some(b => Math.abs(x-boardX(b,t)) <= b[2]/2+.05) ? (i+t)*rise : -Infinity;
}

export function createMinigame(options) {
  const state = createRunnerState(manifest, options);
  const random = options.random ?? seededRandom(options.seed);
  state.water = startWater;
  // Fan out over the three board entrances. Walking straight ahead is safe for every seat.
  const n = state.players.length;
  const center = n===2 ? 2 : Math.ceil(n/3);
  const counts = [Math.ceil((n-center)/2),center,Math.floor((n-center)/2)];
  const starts = [1,0,2].flatMap(i => Array.from({length:counts[i]},(_,j) =>
    rows[0].boards[i][0]+(j-(counts[i]-1)/2)*1.18));
  for (const [slot,p] of state.players.entries()) {
    const x = starts[slot];
    Object.assign(p, { x, z: .9, score: 0, best: 0, yaw: Math.PI, punchAt: -100, hitAt: -100 });
    if (p.ai) Object.assign(p, { pace: .72+.2*random(), bias: random()-.5, route: -1, row: -1 });
  }
  return state;
}

function steer({players, tick, water}, p, random) {
  const i = indexAt(p.z), row = rows[i];
  if (!p.grounded || !row) return idle;
  const foe = players.find(q => q !== p && q.alive && Math.hypot(q.x-p.x,q.z-p.z)<1.62 && Math.abs(q.y-p.y)<.88);
  if (foe && tick-p.punchAt > 68 && tick>62 && random() < (i===summit ? .06 : .012)) {
    const d = Math.hypot(foe.x-p.x,foe.z-p.z) || 1;
    return { moveX: (foe.x-p.x)/d, moveZ: (foe.z-p.z)/d, primaryPressed: true, primary: true };
  }
  let x = 0, z = -summit*stride;
  if (i < summit) {
    const t = (-p.z-i*stride-half)/gap;
    if (p.row !== i) {
      p.row = i;
      const box = t<=0 && boxAt(row,p.x);
      const choices = row.boards.filter(b => box ? boxAt(row,b[0]) === box : Math.abs(boardX(b,t)-p.x) <= b[2]/2+.05);
      const entrance = i===0 && choices.find(b=>Math.abs(b[0]-p.x)<=b[2]/2);
      const pick = entrance || choices[Math.floor(random()*choices.length)];
      p.route = row.boards.indexOf(pick);
    }
    const b = row.boards[p.route];
    if (!b) return idle;
    const linedUp = Math.abs(p.x-b[0]) < .52;
    const aim = Math.max(0, Math.min(1,t+.26));
    x = boardX(b,aim) + p.bias*.5;
    z = -i*stride-half + (t<-.06 && !linedUp ? .8 : -aim*gap-.18);
  }
  const dx = x-p.x, dz = z-p.z;
  const speed = water>p.y-1.3 ? 1 : p.pace;
  const scale = speed/Math.max(.6,Math.hypot(dx,dz));
  return { ...idle, moveX: dx*scale, moveZ: dz*scale };
}

function move(p, input, tick) {
  const stunned = tick-p.hitAt < 15;
  const grounded = p.grounded, oldY = p.y, oldX = p.x, oldZ = p.z;
  if (!stunned && tick-p.punchAt>9 && Math.hypot(input.moveX,input.moveZ)>.08) {
    p.yaw = Math.atan2(input.moveX,input.moveZ);
  }
  if (!stunned && input.primaryPressed && grounded && tick-p.punchAt>=44) p.punchAt = tick;
  // The primary button is a punch, never a jump. The feet follow the actual plank slope.
  moveRunner(p, stunned ? idle : { ...input, primaryPressed: false },
    stunned ? { ...profile, airBrake: 3 } : profile,tick);
  const step = grounded ? .09 : 0;
  let floor = surface(p.x,p.z);
  if (floor > oldY+step) {
    // Slide along a solid stack; a fall cannot snap a player up onto a higher surface.
    if (surface(oldX,p.z) <= oldY+step) { p.x = oldX; p.vx = 0; }
    else if (surface(p.x,oldZ) <= oldY+step) { p.z = oldZ; p.vz = 0; }
    else { p.x = oldX; p.z = oldZ; p.vx = p.vz = 0; }
    floor = surface(p.x,p.z);
  }
  p.grounded = p.vy<=0 && p.y<=floor+step;
  if (p.grounded) {
    p.y = floor;
    p.vy = 0;
    p.lastGroundedTick = tick;
    p.best = Math.max(p.best,indexAt(p.z));
  }
}

function strikes(players, tick) {
  // Collect impulses first so simultaneous punches can trade regardless of seat order.
  const hits = new Map();
  for (const p of players) {
    if (!p.alive || tick-p.punchAt !== 5 || tick-p.hitAt < 15) continue;
    const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
    for (const q of players) {
      if (p === q || !q.alive || tick-q.hitAt < 32 || Math.abs(q.y-p.y)>1.14) continue;
      const dx = q.x-p.x, dz = q.z-p.z, d = Math.hypot(dx,dz);
      if (d>2.1 || (d>.24 && dx*fx+dz*fz < d*.46)) continue;
      const hit = hits.get(q) ?? { x:0, z:0 };
      hit.x += fx; hit.z += fz;
      hits.set(q,hit);
    }
  }
  for (const [p, hit] of hits) {
    const strength = 9/Math.max(1,Math.hypot(hit.x,hit.z));
    p.vx = hit.x*strength; p.vz = hit.z*strength;
    p.vy = 3.8;
    p.grounded = false;
    p.hitAt = tick;
    p.row = -1;
  }
}

export function stepMinigame(s, inputs = new Map(), random = seededRandom(s.tick)) {
  if (s.ended) return false;
  const timeout = advanceTimer(s);
  const t = Math.min(1,s.elapsed/s.durationSec);
  s.water = startWater + (summit*rise-startWater-.12)*(.55*t+.45*t*t);
  const living = s.players.filter(p => p.alive);
  const intents = living.map(p => p.ai ? steer(s,p,random)
    : frameIntent(inputs.get(p.id) ?? idle,p.primaryHeld,false));
  living.forEach((p,i) => {
    move(p,intents[i],s.tick);
    if (p.y <= s.water) eliminateRunner(p,s.elapsed);
    if (s.practice) p.score = p.best;
  });
  strikes(living,s.tick);
  const survivors = living.filter(p => p.alive);
  if (!s.practice) for (const p of survivors) p.score = s.players.length-survivors.length;
  if (timeout || (s.practice ? !survivors.length || survivors[0].best === summit : survivors.length <= 1)) {
    finishMinigame(s,manifest.scoring);
  }
  return true;
}
