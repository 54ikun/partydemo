import { MINIGAME_STEP } from '../../../domain/minigame-gameplay.mjs';
import spec from './arena.json' with { type: 'json' };

const idle={moveX:0,moveZ:0,primary:false,primaryPressed:false};
const step=spec.speed*MINIGAME_STEP;
const reach=spec.playerRadius+spec.beamRadius;

// Project only already visible beams onto the landing tick. Leave time
// for the runner to clear the ground again after touching down.
function landing(p,state,random,profile) {
  const airTicks=Math.ceil(1+2*profile.speed/(profile.gravity*MINIGAME_STEP));
  const range=(airTicks-10)*profile.run*MINIGAME_STEP;
  const estimate=state.tick+airTicks+Math.round((random()-.5)*14);
  const offsets=state.beams.map(b=>-spec.radius+(estimate-b.fire)*step);
  let best=-Infinity,x=p.x,z=p.z;
  const heading=p.orbit+random()*2*Math.PI;
  for (let i=0;i<8;i++) {
    const angle=heading+i*Math.PI/4;
    for (const radius of [range*.4,range*.7,range]) {
      const tx=p.x+radius*Math.sin(angle), tz=p.z+radius*Math.cos(angle);
      const edge=Math.hypot(tx,tz);
      if (edge>profile.boundary.radius-.45) continue;
      let space=3;
      for(let j=0;j<state.beams.length;j++) {
        const b=state.beams[j];
        space=Math.min(space,Math.abs(tx*b.nx+tz*b.nz-offsets[j]));
      }
      let score=space-.085*edge;
      for (const q of state.players) {
        if (q!==p && q.alive) score-=.16*Math.max(0,2-Math.hypot(tx-q.x,tz-q.z));
      }
      if (score>best) { best=score;x=tx;z=tz; }
    }
  }
  return {x,z,start:state.tick};
}

export function dodge(p,state,random,profile) {
  if (p.grounded) {
    const near=state.beams.some(b=>{
      const distance=p.x*b.nx+p.z*b.nz-b.offset;
      return distance>=-reach && distance<reach+step*13;
    });
    if (!near) return idle;
    p.plan=landing(p,state,random,profile);
    return {...idle,primary:true,primaryPressed:true};
  }
  if (state.tick-p.plan.start<4) return idle;
  const x=p.plan.x-p.x,z=p.plan.z-p.z;
  const scale=1/Math.max(.42,Math.hypot(x,z));
  return {...idle,moveX:x*scale,moveZ:z*scale};
}
