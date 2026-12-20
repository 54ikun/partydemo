import * as T from 'three';
import { definePresentation } from '../../sdk';
import { spawnRunners, runnerPosition } from '../../kit/runner';
import { runnerPresentation } from '../../kit/runnerPresentation';
import { buildArena } from './arena';
import { emitter, lightStrip, playerFx, type Beam } from './effects';
import spec from './arena.json';

type Arena = {
  beams:Beam[];
  players:{hitColor?:number}[];
  finalAt:number|null;
};

export default definePresentation<Arena>(ctx=>{
  ctx.root.name='laser_jump';
  buildArena(ctx);
  const runners=spawnRunners(ctx,0);
  const pose=runnerPresentation(ctx.networked,0,.08);
  const effects=runners.map(r=>{
    r.rig.setHighlight(false);
    return playerFx(ctx.root,r.player.control==='local',r.player.color);
  });
  const texture=lightStrip(ctx);
  // A beam occupies one slot from the first warning through the far wall.
  const lifetime=spec.warningTicks+2*spec.radius/spec.speed*60;
  const minGap=Math.min(...spec.gapTicks.map(([min])=>min));
  const capacity=Math.floor(lifetime/minGap)+1;
  const slots=Array.from({length:capacity},()=>emitter(ctx.root,texture));
  const camera={position:new T.Vector3(),lookAt:new T.Vector3(),orthographicHeight:21};
  let previous=-1;
  const demo:Beam[]=[
    {id:-2,nx:.6,nz:.8,offset:-3.9,fire:0,color:0},
    {id:-3,nx:-.8,nz:.6,offset:-4.45,fire:0,color:1},
  ];
  return {
    present(dt,time,{state:s}) {
      const first=previous<0 || previous>s.tick;
      const tick=s.finalAt??s.tick;
      const blend=ctx.networked && !first ? 1-Math.exp(-dt*36) : 1;
      // The briefing shows a sample crossing without revealing the real opening direction.
      const beams=s.tick===0 ? demo : s.beams;
      for(const [i,draw] of slots.entries()) draw(beams[i],tick,blend);
      if (!first && beams.some(b=>previous<b.fire && tick>=b.fire)) ctx.sfx('laser');
      let hit=false;
      runners.forEach((r,i)=>{
        const p=s.players[i],root=r.rig.root;
        if(first) root.rotation.y=Math.atan2(p.x,p.z);
        const jump=p.jumpSerial>r.presentedJump;
        r.x=p.x;r.y=p.y;r.z=p.z;r.vy=p.vy;
        r.grounded=p.grounded;r.alive=p.alive;
        r.jumpsUsed=p.jumpsUsed;r.jumpSerial=p.jumpSerial;
        pose(r,s.tick,dt,time);
        const age=s.elapsed-p.eliminatedAt;
        root.visible=p.alive || age<.21;
        root.scale.setScalar(p.alive?1:Math.max(0,1-age/.21));
        effects[i](root.position,p.alive,age,p.hitColor);
        if (jump && r.player.control==='local' && (!first || s.tick<7)) ctx.sfx('jump');
        if (!first && !p.alive && Math.round(p.eliminatedAt*60)>previous) hit=true;
      });
      if (hit) ctx.sfx('hit');
      previous=s.tick;
    },
    getCameraPose(aspect,preview) {
      const side=preview && aspect>1;
      const height=preview ? Math.max(23,19.6/(aspect*(side?.57:.95)))
        : Math.max(runners.length===1?21.6:20.8,19.8/aspect);
      const x=side ? -.19*height*aspect : 0;
      const z=side ? .11*height : preview ? -.145*height : runners.length===1?.54:1.27;
      camera.orthographicHeight=height;
      camera.lookAt.set(x,0,z);
      camera.position.set(x,26,z+17);
      return camera;
    },
    getPlayerPosition:id=>runnerPosition(runners,id),
  };
});
