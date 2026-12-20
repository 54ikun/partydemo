import * as T from 'three';
import { definePresentation, type CharacterMotion } from '../../sdk';
import { spawnRunners, runnerPosition } from '../../kit/runner';
import { buildVault, solid } from './arena';
import { choicePanel } from './choices';
import { buildPrizes, clamp } from './effects';
import layout from './layout.json';

type Arena={
  start:number;lock:number;arrive:number;impact:number;end:number;round:number;
  coins:number[];counts:number[];
  players:{route:number;place:number;delta:number}[];
};

export default definePresentation<Arena>(ctx=>{
  ctx.root.name='greedy_choice';
  const flicker=buildVault(ctx);
  const prizes=buildPrizes(ctx);
  const choices=choicePanel(ctx);
  const runners=spawnRunners(ctx,0);
  const camera={position:new T.Vector3(),lookAt:new T.Vector3(),orthographicHeight:26};
  const markers=runners.map(r=>{
    r.rig.setHighlight(false);
    const local=r.player.control==='local';
    const ring=new T.Mesh(new T.RingGeometry(.61,local?.84:.72,32),solid(local?0xffe06a:r.player.color));
    ring.rotation.x=-Math.PI/2;
    ctx.root.add(ring);
    if(local){
      const arrow=new T.Mesh(new T.CircleGeometry(.38,3,-Math.PI/2),solid(0xffdf48));
      arrow.position.set(0,2.7,0);
      arrow.rotation.x=-1;
      r.rig.root.add(arrow);
      ctx.onDispose(()=>{arrow.removeFromParent();arrow.geometry.dispose();arrow.material.dispose();});
    }
    return ring;
  });
  let previous=-1;
  return {
    choicePanel:choices,
    present(dt,time,{state:s}){
      flicker(time);
      const choosing=s.tick<s.lock;
      const selection=choices.update(s.round,s.coins,(s.lock-s.tick)/60,s.tick<s.arrive);
      const tick=ctx.networked && previous>=s.start
        ? Math.min(s.tick,Math.max(s.tick-6,previous+dt*60)) : s.tick;
      const travel=clamp((tick-s.lock)/Math.max(1,s.arrive-s.lock));
      const drop=(tick-s.arrive)/Math.max(1,s.impact-s.arrive);
      const t=(tick-s.impact)/Math.max(1,s.end-s.impact);
      prizes.forEach((draw,i)=>draw(time,selection,choosing,s.coins[i],s.counts[i],drop,t));
      if(previous>=0 && tick>=s.impact && previous<s.impact){
        if(s.counts.some(n=>n>1)) ctx.sfx('explosion');
        if(s.counts.some((n,i)=>n===1 && s.coins[i]>0)) ctx.sfx('keyPickup');
      }
      if(previous>=0 && tick>=s.lock && previous<s.lock) ctx.sfx('step');
      runners.forEach((r,i)=>{
        const p=s.players[i],root=r.rig.root;
        let motion:CharacterMotion='idle',scale=1;
        r.x=p.x;r.z=p.z;r.y=0;
        if(p.route>=0){
          const [x,z]=layout.directions[p.route];
          const n=s.counts[p.route],a=2*Math.PI*p.place/n;
          const u=n>1?Math.sin(a):0,v=n>1?Math.cos(a):0;
          const spread=n<4?1.22:1.65;
          const delay=.105*Math.floor(p.place/2);
          const walk=clamp((travel-delay)/(1-.105*Math.floor((n-1)/2)));
          // Two abreast on the bridge, then fan out on the destination.
          const leave=clamp(walk*3),land=clamp((walk-.69)/.31);
          const lane=n>1?(p.place%2?.65:-.65)*leave*(1-land):0;
          r.x=p.x*(1-leave)+x*layout.radius*walk+u*spread*land+z*lane;
          r.z=p.z*(1-leave)+z*layout.radius*walk+v*spread*land-x*lane;
          if(walk<1){
            motion='run';
            root.rotation.y=Math.atan2(x,z);
          }else{
            root.rotation.y=0;
            if(t>=0 && n>1){
              const out=clamp(t/.62);
              r.y=4*Math.sin(out*Math.PI)-out*1.7;
              r.x+=u*out*3.4;r.z+=v*out*3.4;
              root.rotation.x=out*Math.PI*2;
              scale=clamp((.63-t)*5);
              motion='fall';
            }else if(p.delta>0) motion='victory';
          }
          if(n===1 && s.round<layout.rounds) scale=clamp((.79-t)*6);
          if(t>.82 && s.round<layout.rounds){
            r.x=p.x;r.z=p.z;r.y=0;motion='idle';
            root.rotation.x=0;
            scale=clamp((t-.82)*6);
          }
        }else root.rotation.set(0,0,0);
        root.position.set(r.x,r.y,r.z);
        root.scale.setScalar(scale);
        root.visible=scale>.01;
        r.rig.updateMotion(time+i,motion,0,1.48);
        markers[i].position.set(r.x,.06,r.z);
        markers[i].visible=r.y===0 && scale>.8;
      });
      previous=tick;
    },
    getCameraPose(aspect,preview){
      const side=preview && aspect>1;
      const height=preview?Math.max(27.5,side?43/aspect:28/aspect):Math.max(25.8,26.2/aspect);
      const z=side?height*.09:preview?-height*.12:aspect<1?.16:1.13;
      const x=side?-.19*height*aspect:0;
      camera.orthographicHeight=height;
      camera.lookAt.set(x,0,z);camera.position.set(x,30,z+18);
      if(!preview) choices.project(height,aspect,z,.6);
      return camera;
    },
    getPlayerPosition:id=>runnerPosition(runners,id),
  };
});
