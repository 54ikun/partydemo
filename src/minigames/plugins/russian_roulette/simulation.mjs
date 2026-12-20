import { createRunnerState, finishMinigame, seededRandom } from '../../../domain/minigame-simulation.mjs';
import { advanceTimer, eliminateRunner, frameIntent, moveRunner, resolveLanding } from '../../../domain/minigame-gameplay.mjs';
import manifest from './manifest.json' with { type: 'json' };
import arena from './arena.json' with { type: 'json' };

const tau = 2 * Math.PI;
const idle = {moveX:0,moveZ:0,primary:false,secondary:false};
const walk = {run:4.6, speed:9.5, gravity:24, maxJumps:1, leeway:0,
  groundAccel:65, airAccel:64, airBrake:39, boundary:{radius:9.3}};
const leap = {...walk,run:7.05};
const distance = (a,b) => Math.hypot(b.x-a.x,b.z-a.z);

function phase(s, name, ticks) {
  s.phase = name;
  s.clock = { start: s.tick, end: s.tick + ticks };
}

function assignTowers(s) {
  s.round++;
  s.target = null;
  s.danger = null;
  s.victims = [];
  s.players.forEach((p,i) => {
    if (!p.alive) return;
    const pad = s.practice ? s.round-1 : i;
    Object.assign(p,s.pads[pad],{pad,y:arena.height,grounded:true,jumpsUsed:0,
      vx:0,vy:0,vz:0,thinkAt:0,botGoal:null,primaryHeld:false});
  });
  phase(s,'spin',s.quick ? 46 : 120);
}

export function createMinigame(options) {
  const s = createRunnerState(manifest,options);
  // Tower IDs and positions are arena geometry, independent of the remaining roster.
  s.pads = Array.from({length:arena.platforms},(_,i)=>{
    const a = tau*(i-.5)/arena.platforms;
    return {x:arena.radius*Math.sin(a),z:arena.radius*Math.cos(a)};
  });
  s.quick = s.durationSec <= 6;
  s.round = 0;
  assignTowers(s);
  return s;
}

function botIntent(s,p,alive,random) {
  if (p.grounded && s.tick >= p.thinkAt) {
    p.thinkAt = s.tick+14+Math.floor(random()*16);
    const hunt = p.id===s.target;
    const crowd = i => alive.filter(q=>q!==p && q.pad===i).length;
    if (hunt ? crowd(p.pad) : p.pad!==s.danger) return idle;
    const nearby = s.pads.filter(q=>q!==s.pads[p.pad] && distance(s.pads[p.pad],q)<6);
    const weight = q => {
      const closest = Math.min(...alive.filter(other=>other!==p).map(other=>distance(q,other)));
      return (hunt ? 1 : -1)*(crowd(s.pads.indexOf(q))*4-closest);
    };
    p.botGoal = nearby.sort((a,b)=>weight(b)-weight(a))[0];
  }
  if (!p.botGoal) return idle;
  const goal = p.botGoal, d = distance(p,goal);
  if (d<1.42) return idle;
  return {...idle,moveX:(goal.x-p.x)/d,moveZ:(goal.z-p.z)/d,primary:p.grounded};
}

function keepOnDeck(p,platform) {
  const d = distance(p,platform), edge = arena.pad-.14;
  if (d>edge) {
    p.x = platform.x+(p.x-platform.x)*edge/d;
    p.z = platform.z+(p.z-platform.z)*edge/d;
  }
}

function separate(s,alive) {
  for (let i=0;i<alive.length;i++) {
    const p = alive[i];
    if (!p.grounded) continue;
    for (let j=0;j<i;j++) {
      const q = alive[j];
      if (!q.grounded || q.pad!==p.pad) continue;
      const d = distance(p,q);
      if (d>=1.16) continue;
      const push = Math.min(.08,(1.16-d)/2);
      const dx = d ? (p.x-q.x)*push/d : push, dz = d ? (p.z-q.z)*push/d : 0;
      p.x += dx; p.z += dz; q.x -= dx; q.z -= dz;
      keepOnDeck(p,s.pads[p.pad]);
      keepOnDeck(q,s.pads[q.pad]);
    }
  }
}

function move(s,p,raw) {
  const input = frameIntent(raw,p.primaryHeld,false);
  const wasGrounded = p.grounded;
  const platform = s.pads[p.pad];
  // Shared runner physics measures height relative to the floor, not the tower base.
  p.y -= arena.height;
  const above = p.y >= 0;
  moveRunner(p,input,wasGrounded && !input.primaryPressed ? walk : leap,s.tick);
  if (wasGrounded && p.vy <= 0) {
    // Walking can line up a jump at the lip but never initiates one.
    keepOnDeck(p,platform);
  } else {
    const r = Math.hypot(p.x,p.z);
    if (r<2.32) { p.x *= 2.32/r; p.z *= 2.32/r; }
  }
  const floor = above && p.vy<=0 && p.y<=0 ? s.pads.findIndex(q=>distance(q,p)<=arena.pad) : -1;
  if (floor>=0) p.pad = floor;
  // Missed jumps recover on the last safe tower, never on the closest one.
  const missed = p.y < -2.65;
  if (missed) {
    Object.assign(p,platform,{vx:0,vz:0,vy:0,y:0});
  }
  resolveLanding(p,missed || floor>=0,s.tick);
  p.y += arena.height;
  if (!wasGrounded && p.grounded) {
    p.botGoal = null;
    p.thinkAt = s.tick+12;
  }
}

function chase(s,alive,inputs,random) {
  const intents = alive.map(p=>p.ai ? botIntent(s,p,alive,random) : inputs.get(p.id) ?? idle);
  alive.forEach((p,i)=>move(s,p,intents[i]));
  separate(s,alive);
  const target = alive.find(p=>p.id===s.target);
  // The gun follows the body in the air. Tower membership changes only on touchdown.
  if (target) s.danger = target.pad;
  if (s.tick < s.clock.end) return;
  for (const p of alive) {
    if (p.pad === s.danger && eliminateRunner(p,s.elapsed)) s.victims.push(p.id);
  }
  phase(s,'hit',s.quick ? 36 : 81);
}

export function stepMinigame(s,inputs=new Map(),random=seededRandom(s.tick)) {
  if (s.ended) return false;
  const timeout = advanceTimer(s);
  const alive = s.players.filter(p=>p.alive);
  if (s.phase==='spin') for (const p of alive) p.primaryHeld = !!inputs.get(p.id)?.primary;
  if (s.phase==='hit') for (const p of alive) if (!p.grounded) move(s,p,idle);
  if (s.phase==='aim') chase(s,alive,inputs,random);
  else if (s.tick >= s.clock.end) {
    if (s.phase==='spin') {
      const chosen = s.practice ? alive[0] : alive[Math.floor(random()*alive.length)];
      s.target = s.practice ? null : chosen.id;
      s.danger = chosen.pad;
      for (const p of alive) if (p.ai) p.thinkAt = s.tick + 22 + Math.floor(random()*34);
      phase(s,'aim',s.quick ? 160 : 240);
    } else if (s.practice ? !alive.length || s.round===3 : alive.length<=1) {
      finishMinigame(s,manifest.scoring);
    } else assignTowers(s);
  }
  if (timeout) finishMinigame(s,manifest.scoring);
  return true;
}
