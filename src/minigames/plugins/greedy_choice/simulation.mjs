import { createRunnerState, finishMinigame, seededRandom } from '../../../domain/minigame-simulation.mjs';
import { advanceTimer, durationTicks } from '../../../domain/minigame-gameplay.mjs';
import manifest from './manifest.json' with { type:'json' };
import layout from './layout.json' with { type:'json' };

const { rounds, directions }=layout;

function beginRound(s,random) {
  const total=durationTicks(s.durationSec);
  s.start=s.tick;
  s.round++;
  // Round the boundaries, not each duration: the 348-tick quick game also gets five reveals.
  s.end=Math.round(total*s.round/rounds);
  const scale=(s.end-s.start)*rounds/manifest.durationSec;
  s.lock=Math.min(s.end,s.start+Math.max(1,Math.round(layout.chooseSec*scale)));
  s.arrive=s.start+Math.round((layout.chooseSec+layout.travelSec)*scale);
  s.impact=s.start+Math.round((layout.chooseSec+layout.travelSec+layout.dropSec)*scale);
  s.coins=directions.map(()=>0);
  s.counts=directions.map(()=>0);
  const paths=directions.map((_,i)=>i);
  const values=Array.from({length:layout.maxCoins},(_,i)=>i+1);
  const draw=pool=>pool.splice(Math.floor(random()*pool.length),1)[0];
  for (let i=0;i<layout.rewarded;i++) s.coins[draw(paths)]=draw(values);
  for (const p of s.players) {
    p.route=-1;
    p.place=-1;
    p.delta=0;
  }
}

export function createMinigame(options) {
  const s=createRunnerState(manifest,options);
  s.round=0;
  const n=s.players.length;
  for (const [i,p] of s.players.entries()) {
    const angle=2*Math.PI*i/n;
    const radius=n===1?0:n<=4?1.5:2.18;
    Object.assign(p,{x:radius*Math.sin(angle),z:radius*Math.cos(angle),score:0});
  }
  beginRound(s,options.random??seededRandom(options.seed));
  return s;
}

function botIntent(coins,random) {
  // Weigh the prize against a chance of taking a less popular route.
  let best=-1, choice=0;
  for (const [i,value] of coins.entries()) {
    if (!value) continue;
    const appeal=random()+value*.055;
    if (appeal>best) { best=appeal; choice=i; }
  }
  const [moveX,moveZ]=directions[choice];
  return {moveX,moveZ};
}

function route(input) {
  if (!input || Math.hypot(input.moveX,input.moveZ)<.5) return -1;
  const dots=directions.map(([x,z])=>x*input.moveX+z*input.moveZ);
  return dots.indexOf(Math.max(...dots));
}

export function stepMinigame(s,inputs=new Map(),random) {
  if (s.ended) return false;
  const timeout=advanceTimer(s);
  // The client holds its direction. Don't put any choice into public snapshots before lock.
  if (s.tick===s.lock) {
    for (const p of s.players) {
      p.route=route(p.ai?botIntent(s.coins,random):inputs.get(p.id));
      if (p.route>=0) p.place=s.counts[p.route]++;
    }
  }
  if (s.tick===s.impact) {
    for (const p of s.players) {
      if (p.route<0 || s.counts[p.route]!==1) continue;
      p.delta=s.coins[p.route];
      p.score+=p.delta;
    }
  }
  if (timeout) finishMinigame(s,manifest.scoring);
  else if (s.tick===s.end) beginRound(s,random);
  return true;
}
