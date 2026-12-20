import { createRunnerState, finishMinigame, seededRandom, MINIGAME_STEP } from '../../../domain/minigame-simulation.mjs';
import { advanceTimer, durationTicks, eliminateRunner, frameIntent, moveRunner, resolveLanding } from '../../../domain/minigame-gameplay.mjs';
import manifest from './manifest.json' with { type: 'json' };
import spec from './arena.json' with { type: 'json' };
import { dodge } from './bot.mjs';

const profile = {
  run:5.65, speed:8.6, gravity:23, maxJumps:1, leeway:0,
  groundAccel:72, airAccel:40, airBrake:32, boundary:{radius:spec.radius-spec.wallInset},
};
const idle = {moveX:0,moveZ:0,primary:false,secondary:false};
const travel = spec.speed*MINIGAME_STEP;
const reach = spec.playerRadius+spec.beamRadius;

function warn(s,random) {
  const stage=Math.min(spec.gapTicks.length-1,Math.floor(s.tick/spec.stageTicks));
  const [minGap,maxGap]=spec.gapTicks[stage];
  const last=s.beams.at(-1);
  // Turn 55-125 degrees either way so consecutive sweeps always intersect.
  const angle=last ? Math.atan2(last.nz,last.nx)+(random()<.5?-1:1)*(55+70*random())*Math.PI/180
    : random()*2*Math.PI;
  const colors=spec.colors.map((_,i)=>i).filter(i=>i!==last?.color && i!==s.beams.at(-2)?.color);
  const color=colors[Math.floor(random()*colors.length)];
  s.beams.push({id:++s.serial,nx:Math.cos(angle),nz:Math.sin(angle),color,
    fire:s.tick+spec.warningTicks,offset:-spec.radius});
  s.next=s.tick+minGap+Math.floor(random()*(maxGap-minGap+1));
}

export function createMinigame(options) {
  const s=createRunnerState(manifest,options);
  const random=options.random ?? seededRandom(options.seed);
  const n=s.players.length;
  const ring=n===1 ? 0 : Math.max(1.02,.89/Math.sin(Math.PI/n));
  for (const [i,p] of s.players.entries()) {
    const angle=i*2*Math.PI/n+(n===2 ? Math.PI/2 : 0);
    p.x=ring*Math.sin(angle);
    p.z=ring*Math.cos(angle);
    if (p.ai) p.orbit=angle+random()*.8;
  }
  Object.assign(s,{beams:[],serial:0,finalAt:null});
  warn(s,random);
  return s;
}

// Inside a circular wall, projection on the chord normal gives the exact sweep.
// The beam is faster than a runner, so the signed distance always decreases.
// Check foot height only during the fraction of this tick that overlaps the beam.
function touches(beam,x,y,z,p) {
  const before=x*beam.nx+z*beam.nz-beam.offset+travel;
  const after=p.x*beam.nx+p.z*beam.nz-beam.offset;
  if (before < -reach || after > reach) return false;
  const t=p.y>=y ? Math.max(0,(before-reach)/(before-after))
    : Math.min(1,(before+reach)/(before-after));
  return y+(p.y-y)*t <= spec.beamHeight+spec.beamRadius;
}

export function stepMinigame(s,inputs=new Map(),random) {
  if (s.ended) return false;
  const timeout=advanceTimer(s);
  if (s.finalAt!==null) {
    if (timeout || s.tick-s.finalAt>=spec.finaleTicks) {
      // The finishing flash does not add survival time to the winner.
      const result={...s,elapsed:s.finalAt*MINIGAME_STEP};
      finishMinigame(result,manifest.scoring);
      s.standings=result.standings;
      s.ended=true;
    }
    return true;
  }
  if (s.tick===s.next && s.tick+spec.warningTicks<durationTicks(s.durationSec)) warn(s,random);
  for (const beam of s.beams) beam.offset=-spec.radius+Math.max(0,s.tick-beam.fire)*travel;
  while (s.beams.length && s.beams[0].offset>spec.radius) s.beams.shift();

  const live=s.players.filter(p=>p.alive);
  const intents=live.map(p=>p.ai ? dodge(p,s,random,profile) : frameIntent(inputs.get(p.id)??idle,p.primaryHeld,false));
  for (const [i,p] of live.entries()) {
    const {x,y,z}=p;
    moveRunner(p,intents[i],profile,s.tick);
    resolveLanding(p,true,s.tick);
    const hit=s.beams.find(b=>s.tick>=b.fire && touches(b,x,y,z,p));
    if (hit) {
      eliminateRunner(p,s.elapsed);
      p.hitColor=hit.color;
      p.vx=p.vy=p.vz=0;
    }
  }
  if (timeout) finishMinigame(s,manifest.scoring);
  else if (s.players.filter(p=>p.alive).length<=(s.practice?0:1)) s.finalAt=s.tick;
  return true;
}
