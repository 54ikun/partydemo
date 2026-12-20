import * as T from 'three';
import { definePresentation, type SoundClip } from '../../sdk';
import { spawnRunners, runnerPosition } from '../../kit/runner';
import { runnerPresentation } from '../../kit/runnerPresentation';
import skins from '../../../../configs/colors.json';
import { mountArena, paintGrid } from './arena';
import field from './field.json';

const capture:SoundClip = ctx => {
  const buffer=ctx.createBuffer(1,2200,32000);
  const data=buffer.getChannelData(0);
  for (let i=0;i<data.length;i++) data[i]=.073*Math.sin(i*(.116-i*.000021))*Math.min(1,i/65)*Math.exp(-i/405);
  return buffer;
};

function playerMarker(parent:T.Group, color:T.Color, local:boolean) {
  const root=new T.Group();
  parent.add(root);
  const solid=(tint:T.ColorRepresentation)=>new T.MeshBasicMaterial({color:tint,toneMapped:false,fog:false});
  const shade=new T.Mesh(new T.CircleGeometry(.67,32),new T.MeshBasicMaterial({
    color:0x101529,transparent:true,opacity:.38,depthWrite:false,
  }));
  shade.rotation.x=-Math.PI/2;
  shade.position.y=.014;
  root.add(shade);
  function ring(inner:number,outer:number,y:number,tint:T.ColorRepresentation) {
    const mesh=new T.Mesh(new T.RingGeometry(inner,outer,36),solid(tint));
    mesh.rotation.x=-Math.PI/2;
    mesh.position.y=y;
    root.add(mesh);
  }
  ring(.54,local?.91:.79,.025,0x101829);
  ring(.6,.735,.032,color);
  if (local) {
    ring(.76,.856,.035,0xffffff);
    const triangle=new T.CircleGeometry(.49,3,Math.PI*1.5);
    const arrow=new T.Mesh(triangle,solid(0x121626));
    arrow.rotation.x=-Math.atan2(32,15);
    arrow.position.set(0,2.77,-.5);
    const fill=new T.Mesh(triangle,solid(0xffef53));
    fill.scale.setScalar(.69);
    fill.position.z=.02;
    arrow.add(fill);
    root.add(arrow);
  }
  return root;
}

type Arena={ owners:number[] };
export default definePresentation<Arena>(ctx=>{
  ctx.root.name='territory_war';
  const runners=spawnRunners(ctx,0);
  const local=ctx.players.findIndex(p=>p.control==='local');
  // Reserve selected skins first, then give duplicate seats an unused skin for this round only.
  const available=Object.values(skins).map(s=>parseInt(s.Caramel.slice(1),16))
    .filter(color=>!ctx.players.some(p=>p.color===color));
  const colors=runners.map((r,i)=>{
    r.rig.setHighlight(false);
    let color=r.player.color;
    if (ctx.players.findIndex(p=>p.color===color)!==i) {
      color=available.shift()!;
      r.rig.setCharacterColor(color,true);
    }
    return new T.Color(color).offsetHSL(0,.12,-.035);
  });
  mountArena(ctx);
  const draw=paintGrid(ctx,colors);
  const markers=colors.map((color,i)=>playerMarker(ctx.root,color,i===local));
  const pose=runnerPresentation(ctx.networked);
  const camera={position:new T.Vector3(),lookAt:new T.Vector3(),orthographicHeight:20};
  let previous=-1, score=0, lastSound=-12;
  return {
    present(dt,time,{state:s}) {
      draw(s.owners,time);
      runners.forEach((r,i)=>{
        const p=s.players[i];
        r.x=p.x;
        r.z=p.z;
        if (previous<0) r.rig.root.rotation.y=Math.atan2(-r.x,-r.z);
        pose(r,s.tick,dt,time);
        markers[i].position.copy(r.rig.root.position);
        if (i===local) {
          const next=p.score??0;
          if (previous>=0 && next>score && s.tick-lastSound>=9) {
            ctx.sfx(capture);
            lastSound=s.tick;
          }
          score=next;
        }
      });
      previous=s.tick;
    },
    getCameraPose(aspect,preview) {
      const span=field.columns*field.size+1.4;
      const side=preview && aspect>1;
      // Keep the edge lanes above the scores and clear of the unscaled left thumbstick.
      const screenHeight=Math.max(200,window.innerHeight);
      const stick=Math.min(142,Math.max(108,screenHeight*.31));
      const margin=aspect>=1.45 ? (stick+31)/screenHeight : 0;
      const height=preview ? Math.max(22,span/(side?aspect*.57:aspect*.93))
        : Math.max(20.6,span/(aspect-margin-.06));
      const spare=(aspect-span/height)/2;
      const x=side ? -height*aspect*.19 : !preview && margin ? -height*Math.max(0,margin-spare) : 0;
      const z=side ? height*.095 : preview ? -height*.14 : .54;
      camera.orthographicHeight=height;
      camera.lookAt.set(x,0,z);
      camera.position.set(x,32,z+15);
      return camera;
    },
    getPlayerPosition:id=>runnerPosition(runners,id),
  };
});
