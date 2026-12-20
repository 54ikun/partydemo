import * as T from 'three';
import type { MinigamePresentationContext } from '../../sdk';
import spec from './arena.json';

const tau=2*Math.PI, radius=spec.radius;
const hull=0x132233, steel=0x486378, trim=0x89a5ad, dark=0x081323;
const amber=0xffb637, ice=0x7bfaff;

function deck(ctx:MinigamePresentationContext) {
  const face=document.createElement('canvas');
  face.width=face.height=1536;
  const g=face.getContext('2d')!;
  g.translate(768,768);
  g.scale(768/radius,768/radius);
  const fill=g.createRadialGradient(0,0,.6,0,0,radius);
  fill.addColorStop(0,'#294353');
  fill.addColorStop(.72,'#203347');
  fill.addColorStop(1,'#111f31');
  g.fillStyle=fill;
  g.fillRect(-radius,-radius,radius*2,radius*2);
  // A fine honeycomb surface and larger bearings show motion without hiding beam edges.
  g.beginPath();
  for(let z=-10;z<=10;z++)for(let x=-9;x<=9;x++) {
    const px=(x+(z%2)*.5)*1.16, pz=z*1.005;
    for(let k=0;k<=6;k++){
      const a=k*Math.PI/3;
      const u=px+Math.sin(a)*.65,v=pz+Math.cos(a)*.65;
      if(k)g.lineTo(u,v);else g.moveTo(u,v);
    }
  }
  g.strokeStyle='#3b52636e';g.lineWidth=.019;g.stroke();
  function ring(r:number,stroke:number,color:string,from=0,to=tau){
    g.strokeStyle=color;g.lineWidth=stroke;
    g.beginPath();g.arc(0,0,r,from,to);g.stroke();
  }
  for (const r of [2.78,5.98,7.51,8.13])ring(r,.034,'#4c6c80');
  ring(7.93,.18,'#101b29');
  ring(8.23,.042,'#8eebef');
  ring(1.56,.08,'#496779');
  ring(1.7,.022,'#608393');
  for(let i=0;i<96;i++){
    const a=tau*i/96;
    ring(7.92,i%4?.13:.26,i%4?'#547787':'#a2c9cf',a-.004,a+.004);
    if(i%8)continue;
    ring(7.69,.065,'#3badc0',a+.043,a+tau/12-.043);
    ring(2.68,.076,'#587f90',a+.07,a+.41);
    g.save();g.rotate(a);
    g.fillStyle='#3a5568';g.fillRect(6.05,-.019,1.41,.038);
    g.fillStyle='#9abaa9';
    for(const side of [-1,1]){
      g.save();g.translate(7.02,0);g.rotate(side*.62);
      g.fillRect(0,-.026,.34,.052);g.restore();
    }
    g.restore();
  }
  for(let i=0;i<6;i++){
    const a=tau*i/6;
    ring(1.36,.105,'#43969e',a+.05,a+.84);
    g.save();g.rotate(a);
    g.fillStyle='#6898a7';
    g.beginPath();g.moveTo(.38,0);g.lineTo(1,-.24);g.lineTo(.88,.13);g.closePath();g.fill();
    g.restore();
  }
  const texture=new T.CanvasTexture(face);
  texture.colorSpace=T.SRGBColorSpace;
  texture.anisotropy=4;
  ctx.onDispose(()=>texture.dispose());
  const plate=new T.Mesh(new T.CircleGeometry(radius,160),new T.MeshBasicMaterial({map:texture,toneMapped:false,fog:false}));
  plate.rotation.x=-Math.PI/2;
  ctx.root.add(plate);
}

export function buildArena(ctx:MinigamePresentationContext) {
  deck(ctx);
  type Batch={matrix:T.Matrix4;color:number}[];
  const blocks:Batch=[], glow:Batch=[], drums:Batch=[];
  const temp=new T.Object3D();
  const metal=new T.MeshStandardMaterial({roughness:.55,metalness:.32,flatShading:true});
  const lit=new T.MeshBasicMaterial({toneMapped:false,fog:false});
  function piece(batch:Batch,c:number,x:number,y:number,z:number,w:number,h:number,d:number,angle=0){
    temp.position.set(x,y,z);
    temp.rotation.y=angle;
    temp.scale.set(w,h,d);
    temp.updateMatrix();
    batch.push({matrix:temp.matrix.clone(),color:c});
  }
  function rim(batch:Batch,c:number,a:number,r:number,y:number,w:number,h:number,d:number,turn=0){
    piece(batch,c,Math.sin(a)*r,y,Math.cos(a)*r,w,h,d,a+turn);
  }
  function ring(c:number,r:number,y:number,tube:number){
    const part=new T.Mesh(new T.TorusGeometry(r,tube,6,144),new T.MeshBasicMaterial({color:c,toneMapped:false}));
    part.rotation.x=-Math.PI/2;part.position.y=y;ctx.root.add(part);
  }
  // Lower service well. Power buses run under the raised circular arena.
  piece(glow,0x08121f,0,-4.3,0,128,.1,128);
  for(let i=0;i<32;i++){
    const a=i*tau/32;
    rim(blocks,0x142334,a,15,-3.67,2.22,.75,11);
    rim(glow,0x1e5061,a,16,-3.23,.055,.04,11);
    for(let k=0;k<4;k++)rim(blocks,hull,a,11.8+k*.48,-2.95,1.83,.46,.28);
  }
  for(const r of [10.7,13.8,17.5,21.4])ring(0x22546a,r,-3.13,.06);
  for(let i=0;i<8;i++){
    const a=i*tau/8;
    rim(blocks,dark,a,15,-2.28,3.36,1.2,13);
    rim(blocks,hull,a,15,-1.58,2.8,.36,13);
    for(const side of [-1,1]){
      rim(glow,0x198e9a,a+side*.07,15,-1.34,.082,.05,11.4);
      rim(blocks,steel,a+side*.113,11.1,-1.25,.38,.7,3.3);
    }
    for(let j=0;j<9;j++)rim(blocks,0x273e50,a,10+j*.52,-1.37,1.5,.18,.33);
    const x=13*Math.sin(a),z=13*Math.cos(a);
    for(const [color,y,d] of [[dark,-1.38,4.05],[steel,-1.05,3.85],[hull,-.83,3.46],[dark,-.58,2.77]]){
      piece(drums,color,x,y,z,d,.42,d,a);
    }
    for(let j=0;j<12;j++){
      const b=j*tau/12;
      piece(glow,j%3?0x258c9b:0x95efea,x+1.48*Math.sin(b),-.54,z+1.48*Math.cos(b),.55,.12,.15,b);
      piece(blocks,0x304659,x+.78*Math.sin(b),-.37,z+.78*Math.cos(b),.29,.15,.92,b+.45);
    }
    piece(drums,hull,x,-.27,z,.95,.31,.95);
    piece(glow,amber,x,-.08,z,.46,.05,.46,a+Math.PI/4);
  }
  piece(drums,dark,0,-1.19,0,18.98,2.28,18.98);
  ring(0x198a99,9.48,-.65,.083);
  ring(0x334e67,9.46,-.88,.15);
  ring(ice,radius,.07,.046);
  ring(0x1b7683,8.49,.37,.032);
  for(let i=0;i<48;i++){
    const a=i*tau/48;
    rim(blocks,hull,a,8.93,.105,1.2,.52,1.02);
    rim(blocks,i%4===0?trim:steel,a,8.98,.405,1.11,.12,.84);
    rim(blocks,dark,a,8.92,.48,.93,.064,.48);
    rim(glow,i%4===0?amber:0x39929f,a,8.65,.49,1.03,.04,.08);
    if (i%4===0) {
      for(let j=-1;j<=1;j++)rim(glow,amber,a+j*.028,8.94,.53,.13,.05,.33,.34);
    } else {
      rim(glow,ice,a,8.94,.52,.67,.034,.105);
    }
    if (i%6===0){
      rim(blocks,dark,a,9.58,.08,1.76,1.02,.91);
      rim(blocks,0x577080,a,9.65,.6,1.48,.18,.71);
      rim(glow,0xff7031,a,9.72,.7,1.21,.04,.21);
    }
  }
  function mount(parts:Batch,geometry:T.BufferGeometry,material:T.Material){
    const mesh=new T.InstancedMesh(geometry,material,parts.length);
    const tint=new T.Color();
    parts.forEach(({matrix,color},i)=>{mesh.setMatrixAt(i,matrix);mesh.setColorAt(i,tint.setHex(color));});
    ctx.root.add(mesh);
    ctx.onDispose(()=>mesh.dispose());
  }
  const cube=new T.BoxGeometry();
  mount(blocks,cube,metal);mount(glow,cube,lit);
  mount(drums,new T.CylinderGeometry(.5,.5,1,64),metal);
}
