import { createRunnerState, finishMinigame, seededRandom } from '../../../domain/minigame-simulation.mjs';
import { advanceTimer, moveRunner } from '../../../domain/minigame-gameplay.mjs';
import manifest from './manifest.json' with { type: 'json' };
import field from './field.json' with { type: 'json' };
import { halfWidth, halfDepth, cellAt, centerX, centerZ, spawnCell } from './grid.mjs';
import { steer } from './bot.mjs';

const profile = {
  run:7.2, groundAccel:86, gravity:0, maxJumps:0, leeway:0,
  boundary:{halfWidth,halfDepth},
};
const idle = {moveX:0,moveZ:0};

export function createMinigame(options) {
  const s=createRunnerState(manifest,options);
  const random=options.random ?? seededRandom(options.seed);
  // Ownership uses roster slots, never assumes participant IDs are consecutive.
  s.owners=Array(field.columns*field.rows).fill(-1);
  s.priority=Math.floor(random()*s.players.length);
  for (const [slot,p] of s.players.entries()) {
    const index=spawnCell(slot,s.players.length);
    Object.assign(p,{x:centerX(index),z:centerZ(index),score:0,cell:-1});
    if (p.ai) Object.assign(p,{target:-1,pace:.71+.19*random()});
  }
  return s;
}

function move(p,input,tick,claim) {
  const x=p.x, z=p.z;
  moveRunner(p,{moveX:input.moveX,moveZ:input.moveZ,primary:false,primaryPressed:false},profile,tick);
  if (p.x===x && p.z===z) return;
  const next=cellAt(p.x,p.z);
  if (next===p.cell) return;
  if (p.cell>=0) {
    // Speed is below one tile per tick. A diagonal can still cross two edges in one tick.
    const dx=next%field.columns-p.cell%field.columns;
    const dz=Math.floor(next/field.columns)-Math.floor(p.cell/field.columns);
    if (dx && dz) {
      const tx=(centerX(p.cell)+dx*field.size/2-x)/(p.x-x);
      const tz=(centerZ(p.cell)+dz*field.size/2-z)/(p.z-z);
      if (Math.abs(tx-tz)>1e-8) claim(p.cell+(tx<tz ? dx : dz*field.columns));
    }
  }
  p.cell=next;
  claim(next);
}

export function stepMinigame(s, inputs=new Map(), random) {
  if (s.ended) return false;
  const timeout=advanceTimer(s);
  const n=s.players.length;
  const intents=s.players.map((p,slot)=>p.ai ? steer(s,slot,random) : inputs.get(p.id) ?? idle);
  const claims=new Map();
  // Equal distances use a seeded rotating priority, not a permanent advantage for seat one.
  for (let i=0;i<n;i++) {
    const slot=(s.priority+s.tick+i)%n, p=s.players[slot];
    move(p,intents[slot],s.tick,index=>{
      const distance=(p.x-centerX(index))**2+(p.z-centerZ(index))**2;
      const other=claims.get(index);
      if (!other || distance<other.distance-1e-9) claims.set(index,{slot,distance});
    });
  }
  for (const [index,{slot}] of claims) {
    const previous=s.owners[index];
    if (previous===slot) continue;
    if (previous>=0) s.players[previous].score--;
    s.owners[index]=slot;
    s.players[slot].score++;
  }
  if (timeout) finishMinigame(s,manifest.scoring);
  return true;
}
