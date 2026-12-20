import * as T from 'three';
import type { MinigamePresentationContext } from '../../sdk';
import { paint, solid } from './arena';
import layout from './layout.json';

export const clamp=(n:number)=>Math.min(1,Math.max(0,n));

function arrowModel(){
  const shape=new T.Shape();
  shape.moveTo(-1.25,-.46);
  for (const [x,y] of [[-.11,-.46],[-.11,-1.06],[1.32,0],[-.11,1.06],[-.11,.46],[-1.25,.46],[-1,0]]) shape.lineTo(x,y);
  shape.closePath();
  const geo=new T.ExtrudeGeometry(shape,{depth:.1,bevelThickness:.035,bevelSize:.05,bevelSegments:1});
  const group=new T.Group();
  const fill=solid(0x47ed67);
  for(const [color,y,size] of [[0x170f23,0,1.2],[0xfff5ce,.12,1.1],[0,.225,1]]){
    const slab=new T.Mesh(geo,color===0?fill:solid(color));
    slab.rotation.x=-Math.PI/2;slab.scale.set(size,size,1);slab.position.y=y;
    group.add(slab);
  }
  return {group,fill};
}

function mint(ctx:MinigamePresentationContext){
  const face=paint(ctx,128,g=>{
    const gold=g.createLinearGradient(20,0,105,128);
    gold.addColorStop(0,'#ffffbf');gold.addColorStop(.5,'#ffda27');gold.addColorStop(1,'#ed8b0a');
    g.fillStyle=gold;g.fillRect(0,0,128,128);
    g.strokeStyle='#fff689';g.lineWidth=7;
    g.beginPath();g.arc(64,64,59,0,2*Math.PI);g.stroke();
    g.strokeStyle='#cb6909';g.lineWidth=6;
    g.beginPath();g.arc(64,64,48,0,2*Math.PI);g.stroke();
    g.fillStyle='#c26910';
    g.beginPath();g.moveTo(64,24);g.lineTo(90,64);g.lineTo(64,104);g.lineTo(38,64);g.fill();
    g.fillStyle='#fff285';g.beginPath();g.moveTo(64,31);g.lineTo(64,96);g.lineTo(43,64);g.fill();
  });
  const geo=new T.CylinderGeometry(.433,.433,.185,24);
  const materials=[solid(0xd77a04),new T.MeshBasicMaterial({map:face,toneMapped:false,fog:false}),solid(0xffb512)];
  const shadow=solid(0x2c1420);
  const disc=new T.CircleGeometry(.455,20);
  return (root:T.Group,i:number)=>{
    const coin=new T.Mesh(geo,materials),shade=new T.Mesh(disc,shadow);
    shade.rotation.x=-Math.PI/2;
    root.add(coin,shade);
    return (count:number,t:number,won:boolean,blown:boolean,time:number)=>{
      const progress=clamp((t-.028*i)*2.65);
      coin.visible=i<count && (!won || progress<1) && (!blown || t<.3);
      shade.visible=coin.visible && t<0;
      if(!coin.visible) return;
      const radius=count===1?0:count<5?.9:1.32;
      const angle=i*Math.PI*2/count;
      const x=radius*Math.cos(angle), z=radius*Math.sin(angle);
      shade.position.set(x,.045,z);
      const fly=won?progress:0;
      const scatter=blown?clamp(t/.3):0;
      const r=1-fly+scatter;
      coin.position.set(x*r,.32+.06*Math.sin(time*3+i)+fly*1.5+Math.sin(Math.PI*fly)*1.05+scatter*2,z*r);
      coin.scale.setScalar(1-fly*.76-scatter);
      coin.rotation.set(.46+.1*Math.sin(time*2+i),time*.42+i,fly*4+scatter*5);
    };
  };
}

function bombModel(root:T.Group) {
  const ball=new T.Group(),blast=new T.Group();
  root.add(ball,blast);
  const iron=new T.MeshStandardMaterial({color:0x241a2b,roughness:.46,metalness:.22});
  const shell=new T.Mesh(new T.SphereGeometry(.92,20,14),iron);
  ball.add(shell);
  const brass=solid(0xe09639);
  const collar=new T.Mesh(new T.CylinderGeometry(.29,.35,.34,12),brass);
  collar.position.y=.92;
  const fuse=new T.Mesh(new T.CylinderGeometry(.065,.065,.61,8),solid(0xefd7a1));
  fuse.position.set(.135,1.29,0);fuse.rotation.z=-.48;
  const hot=solid(0xffdd53);
  const spark=new T.Mesh(new T.OctahedronGeometry(.29),hot);
  spark.position.set(.28,1.58,0);
  ball.add(collar,fuse,spark);
  for(const sign of [-1,1]){
    const mark=new T.Mesh(new T.BoxGeometry(.22,.85,.1),solid(0xff5038));
    mark.position.z=.91;mark.rotation.z=sign*.78;ball.add(mark);
  }
  const ring=new T.Mesh(new T.TorusGeometry(1,.062,6,40),hot);
  ring.rotation.x=Math.PI/2;blast.add(ring);
  const geo=new T.DodecahedronGeometry(.77);
  const smoke=solid(0x66516a),fire=solid(0xff682d);
  const bits=Array.from({length:18},(_,i)=>{
    const bit=new T.Mesh(geo,i%3===0?smoke:i%3===1?fire:hot);
    blast.add(bit);return bit;
  });
  return (drop:number,t:number,crowded:boolean,time:number)=>{
    ball.visible=crowded && drop>=0 && t<0;
    blast.visible=crowded && t>=0 && t<.54;
    if(ball.visible){
      ball.position.set(0,1.25+7*(1-drop*drop),-1.7*(1-drop));
      ball.rotation.set(-.79,0,.58+Math.sin(9*time)*.1);
      spark.scale.setScalar(1+.48*Math.sin(time*27));
    }
    if(!blast.visible) return;
    const u=t/.54;
    ring.position.y=.28+u;ring.scale.setScalar(.55+u*3.26);
    bits.forEach((bit,i)=>{
      const a=2.4*i,r=.2+u*(2.15+(i%3)*.74);
      bit.position.set(Math.cos(a)*r,1+Math.sin(u*Math.PI)*(1+i%4*.33),Math.sin(a)*r);
      bit.scale.setScalar((1-u)*(i%3===2?1.4:1));
      bit.rotation.set(i,u*4,a);
    });
  };
}

export function buildPrizes(ctx:MinigamePresentationContext){
  const makeCoin=mint(ctx);
  return layout.directions.map(([x,z],index)=>{
    const platform=new T.Group();
    platform.position.set(x*layout.radius,0,z*layout.radius);
    const arrow=arrowModel();
    arrow.group.rotation.y=-Math.atan2(z,x);
    ctx.root.add(platform,arrow.group);
    const coins=Array.from({length:layout.maxCoins},(_,i)=>makeCoin(platform,i));
    const bomb=bombModel(platform);
    return (time:number,selected:number,choosing:boolean,count:number,people:number,drop:number,t:number)=>{
      const active=index===selected;
      arrow.group.visible=choosing;
      arrow.group.position.set(x*layout.marker,.26+.075*Math.sin(time*4),z*layout.marker);
      arrow.fill.color.setHex(active?0xff273b:0x30e468);
      arrow.group.scale.setScalar(active?1.12:1);
      for(const draw of coins) draw(count,t,people===1,people>1,time);
      bomb(drop,t,people>1,time);
    };
  });
}
