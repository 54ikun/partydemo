import * as T from 'three';

const flat = (color: number) => new T.MeshBasicMaterial({ color, toneMapped: false, side: T.DoubleSide });
const pigment = (color: number) => new T.MeshStandardMaterial({ color, roughness: .64 });
const yellow = 0xffda32, red = 0xff342e;
function add<M extends T.Material>(parent: T.Object3D, geo: T.BufferGeometry, mat: M, x=0, y=0, z=0) {
  const part = new T.Mesh(geo,mat);
  part.position.set(x,y,z);
  parent.add(part);
  return part;
}
function star() {
  const path=new T.Shape();
  for(let i=0;i<10;i++){
    const radius=i%2?.105:.21, a=i*Math.PI/5;
    path[i?'lineTo':'moveTo'](Math.sin(a)*radius,Math.cos(a)*radius);
  }
  path.closePath();
  return new T.ExtrudeGeometry(path,{depth:.04,bevelSize:.014,bevelThickness:.015,bevelSegments:1});
}

export function fighterFx(root:T.Group, color:number, local:boolean) {
  const circle = add(root,new T.CircleGeometry(.58,24),
    new T.MeshBasicMaterial({color:0x492a33,transparent:true,opacity:.24,depthWrite:false}));
  circle.rotation.x=-Math.PI/2;
  const marker = new T.Group();
  root.add(marker);
  const mat=flat(local?yellow:color);
  const ring = add(marker,new T.RingGeometry(.59,.71,36),mat,0,.034);
  ring.rotation.x=-Math.PI/2;
  const arrow=add(marker,new T.ConeGeometry(.175,.32,4),mat,0,.054,.89);
  arrow.rotation.x=Math.PI/2;
  if(local){
    const tip=add(marker,new T.RingGeometry(.71,.77,36),flat(0x472331),0,.033);
    tip.rotation.x=-Math.PI/2;
  }
  const halo=new T.Group();
  root.add(halo);
  const arc=add(halo,new T.TorusGeometry(.83,.019,6,32),flat(yellow));
  arc.rotation.x=Math.PI/2;
  const geo=star();
  const stars=Array.from({length:3},()=>add(halo,geo,flat(yellow)));
  const hit=add(root,geo,flat(0xfff4b9));
  return (pos:T.Vector3, floor:number, yaw:number, hurt:number, stunned:boolean, alive:boolean, time:number) => {
    circle.position.set(pos.x,floor+.037,pos.z);
    circle.scale.setScalar(Math.max(.52,1-(pos.y-floor)*.24));
    marker.position.copy(pos);
    marker.rotation.y=yaw;
    marker.visible=alive;
    halo.visible=alive&&stunned;
    halo.position.copy(pos);halo.position.y+=2.06;
    stars.forEach((s,i)=>{
      const a=time*6+i*2*Math.PI/3;
      s.position.set(.83*Math.sin(a),.05*Math.sin(a*3),.83*Math.cos(a));
      s.rotation.set(-.72,0,.26*Math.sin(a));
    });
    hit.visible=hurt>=0&&hurt<12;
    hit.position.copy(pos);hit.position.y+=1.05;hit.position.z+=.65;
    hit.rotation.set(-.75,0,hurt*.2);hit.scale.setScalar(Math.max(0,3.4-hurt*.28));
  };
}

export function makeBomb(root: T.Group) {
  const group=new T.Group();
  root.add(group);
  add(group,new T.SphereGeometry(.48,24,16),pigment(0x202038));
  add(group,new T.TorusGeometry(.46,.038,8,36),flat(0xef3a28)).rotation.x=Math.PI/2;
  add(group,new T.CylinderGeometry(.16,.22,.18,12),pigment(0xf6961c),0,.49);
  const wire=new T.QuadraticBezierCurve3(new T.Vector3(0,.56,0),new T.Vector3(.02,.96,0),new T.Vector3(.42,.84,0));
  add(group,new T.TubeGeometry(wire,9,.043,6,false),flat(0x6c331e));
  const spark=add(group,star(),flat(yellow),.43,.84);
  const pointer = new T.Group();
  group.add(pointer);
  pointer.rotation.x=-.87;
  add(pointer,new T.ConeGeometry(.22,.33,4),flat(red),0,.747);
  const warning=add(root,new T.RingGeometry(.83,.95,40),flat(red));
  warning.rotation.x=-.87;
  return (position:T.Vector3|null, time:number, edgeAngle?:number) => {
    group.visible=!!position;
    warning.visible=!!position&&edgeAngle!==undefined;
    if(!position)return;
    group.position.copy(position);
    group.position.y+=.08*Math.sin(6*time);
    const phase=Math.sin(time*7);
    group.scale.setScalar((edgeAngle===undefined?1.14:1)+.035*phase);
    pointer.rotation.z=edgeAngle??Math.PI;
    warning.position.copy(position);
    warning.position.y+=.1;
    warning.scale.setScalar(.75+phase*.06);
    spark.rotation.set(-.85,0,time*6);
    spark.scale.setScalar(1.02+.32*Math.sin(time*21));
  };
}

export function trainingDummy(root:T.Group,x:number,z:number){
  const pivot=new T.Group();root.add(pivot);
  pivot.position.set(x,0,z);
  add(pivot,new T.CylinderGeometry(.46,.58,.22,16),pigment(0x20545e),0,.11);
  add(pivot,new T.CylinderGeometry(.115,.115,1.05,10),pigment(0xac5e31),0,.64);
  const disc=new T.Group();pivot.add(disc);
  disc.position.y=1.03;
  const paint=pigment(0xe85b32);
  const cream=flat(0xffefbe);
  for(const side of [-1,1])add(disc,new T.SphereGeometry(.195,14,10),paint,side*.45,.48,-.05);
  for(let k=0;k<4;k++){
    const radius=[.62,.49,.33,.16][k];
    const m=add(disc,new T.CylinderGeometry(radius,radius,.23,24),k%2?cream:paint,0,0,.03*k);
    m.rotation.x=Math.PI/2;
  }
  return (hitAge:number,holding:boolean,time:number)=>{
    disc.rotation.set(-.46+.7*Math.max(0,1-hitAge/14),0,holding?.24*Math.sin(time*16):0);
    paint.emissive.setRGB(holding?.39:0,.02,0);
  };
}

export function blastFx(root:T.Group) {
  const burst=new T.Group();root.add(burst);
  const ring=add(burst,new T.TorusGeometry(1,.065,6,40),flat(yellow));
  ring.rotation.x=Math.PI/2;
  const smoke=new T.IcosahedronGeometry(1,1);
  const puffs=Array.from({length:14},(_,i)=>add(burst,smoke,flat(i%2?0xff7826:yellow)));
  return (at:{x:number;y:number;z:number}|null,age:number)=>{
    burst.visible=!!at&&age>=0&&age<36;
    if(!at||!burst.visible)return;
    burst.position.set(at.x,at.y+.48,at.z);
    const f=age/36;
    ring.scale.setScalar(.52+Math.sqrt(f)*2.1);
    ring.visible=f<.55;
    puffs.forEach((p,i)=>{
      const a=i*2.4,radius=(.7+i%4*.36)*Math.sqrt(f);
      p.position.set(Math.cos(a)*radius,.22+f*(1+i%3),Math.sin(a)*radius);
      p.scale.setScalar((1-f)*(.46+i%3*.16));
      p.material.color.setHex(f>.42?(i%2?0x817682:0xb7a5a2):i%2?0xff7826:yellow);
    });
  };
}

