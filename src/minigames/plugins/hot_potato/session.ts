import * as T from 'three';
import { definePresentation, type CharacterMotion } from '../../sdk';
import { spawnRunners, runnerPosition } from '../../kit/runner';
import { buildPlaza } from './plaza';
import { fighterFx, makeBomb, blastFx, trainingDummy } from './effects';
import spec from './plaza.json';

interface Fighter {
  floor: number; yaw: number; hitAt: number; landedAt: number; stunnedUntil: number;
  punchAt: number; swingYaw: number;
}
interface Arena {
  players: Fighter[];
  holder: number | null;
  targets: { id:number; x:number; z:number; hitAt:number; stunnedUntil:number }[];
  blast: { tick:number; id:number; x:number; y:number; z:number } | null;
  finalAt:number|null;
}

export default definePresentation<Arena>(ctx => {
  ctx.root.name = 'hot_potato';
  buildPlaza(ctx);
  const runners = spawnRunners(ctx);
  const local = Math.max(0,ctx.players.findIndex(p=>p.control==='local'));
  const feedback = runners.map((r,i)=>{
    r.rig.setHighlight(false);
    return fighterFx(ctx.root, r.player.color, i===local);
  });
  const bomb = makeBomb(ctx.root), explosion=blastFx(ctx.root);
  const targets = runners.length===1 ? spec.targets.map(p=>trainingDummy(ctx.root,p.x,p.z)) : [];
  const focus = new T.Vector3(), anchor=new T.Vector3();
  const view = {position:new T.Vector3(),lookAt:new T.Vector3(),orthographicHeight:14.6};
  let prev = -1, aspect=16/9, preview=true;
  const sin=22/Math.hypot(22,18.5), cos=18.5/Math.hypot(22,18.5);
  return {
    present(dt,time,{state:s}) {
      const tick=s.tick;
      const fresh=prev<0 || tick<prev;
      const smooth=ctx.networked && !fresh ? 1-Math.exp(-dt*30) : 1;
      runners.forEach((r,i)=>{
        const p=s.players[i],root=r.rig.root;
        r.x=p.x;r.y=p.y;r.z=p.z;
        const sinceHit=tick-p.hitAt;
        const stunned=tick<p.stunnedUntil;
        const speed=Math.hypot(p.vx,p.vz);
        const sincePunch=tick-p.punchAt;
        const punching=p.alive && !stunned && s.finalAt===null && sincePunch>=0 && sincePunch<39;
        const yaw=punching?p.swingYaw:p.yaw;
        const delta=yaw-root.rotation.y;
        root.rotation.y+=Math.atan2(Math.sin(delta),Math.cos(delta))*(fresh?1:Math.min(1,dt*27));
        root.rotation.x=stunned&&p.alive?-.29*Math.max(0,1-sinceHit/11):0;
        root.position.x+=(p.x-root.position.x)*smooth;
        root.position.z+=(p.z-root.position.z)*smooth;
        root.position.y+=(p.y-root.position.y)*smooth;
        const motion: CharacterMotion = !p.alive?'knockdown':s.finalAt!==null?'victory'
          :stunned?'dizzy':punching?'punch':!p.grounded?p.vy>0?'jump':'fall'
          :tick-p.landedAt<5?'land':speed>.15?'run':'idle';
        const jump=p.jumpSerial!==r.presentedJump;
        r.rig.updateMotion(time+r.player.id,motion,0,speed/2.55,jump);
        r.presentedJump=p.jumpSerial;
        feedback[i](root.position,p.floor,yaw,sinceHit,stunned,p.alive,time);
        if(!fresh && jump && i===local)ctx.sfx('jump');
      });
      for(const [i,t] of s.targets.entries()){
        targets[i](tick-t.hitAt,s.holder===t.id,time);
      }
      const holder=s.players.findIndex(p=>p.id===s.holder);
      const me=s.players[local];
      const track=me.alive?local:holder>=0?holder:s.players.findIndex(p=>p.alive);
      const watching=runners[track>=0?track:local].rig.root.position;
      const follow=fresh?1:1-Math.exp(-dt*(me.alive?16:6));
      focus.x+=(watching.x-focus.x)*follow;
      focus.z+=(watching.z-focus.z)*follow;
      focus.y=1;
      if(s.holder!==null) {
        const target=s.targets.find(t=>t.id===s.holder);
        if(target)anchor.set(target.x,2.75,target.z);
        else {
          anchor.copy(runners[holder].rig.root.position);
          anchor.y+=tick<s.players[holder].stunnedUntil?3.57:2.96;
        }
        // Point towards the carrier when they move outside the camera view.
        const half=view.orthographicHeight/2;
        const dx=anchor.x-focus.x;
        const screenY=(anchor.y-focus.y)*cos-(anchor.z-focus.z)*sin;
        const limitX=half*aspect*.82, limitY=half*(screenY>0?.68:.49);
        const scale=preview?1:Math.max(1,Math.abs(dx)/limitX,Math.abs(screenY)/limitY);
        if(scale>1){
          anchor.x=focus.x+dx/scale;
          anchor.y=4.3;
          anchor.z=focus.z+((anchor.y-focus.y)*cos-screenY/scale)/sin;
        }
        bomb(anchor,time,scale>1?-Math.atan2(dx,screenY):undefined);
      } else bomb(null,time);
      explosion(s.blast,tick-(s.blast?.tick??0));
      if(!fresh && s.blast && s.blast.tick>prev)ctx.sfx('explosion');
      if(!fresh && (runners.some((_,i)=>s.players[i].hitAt>prev)||s.targets.some(t=>t.hitAt>prev)))ctx.sfx('hit');
      prev=tick;
    },
    getCameraPose(ratio, briefing) {
      aspect=ratio;preview=briefing;
      view.orthographicHeight=briefing?18:14.6;
      if(briefing)view.lookAt.set(ratio>1?-4.6:0,1,ratio>1?-1.2:-4);
      else view.lookAt.copy(focus);
      view.position.copy(view.lookAt);
      view.position.y+=22;
      view.position.z+=18.5;
      return view;
    },
    getPlayerPosition:id=>runnerPosition(runners,id),
  };
});
