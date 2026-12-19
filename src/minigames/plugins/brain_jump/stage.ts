import * as T from 'three';
import type { MinigamePresentationContext } from '../../sdk';
import { panel } from './display';
import layout from './layout.json';

const {width:span,height:level} = layout;
const navy = 0x193557, blue = 0x147ab4, aqua = 0x42d8df, gold = 0xffae23, cream = 0xffed9e;

function backdrop(ctx: MinigamePresentationContext) {
  const {g} = panel(ctx,52,52,0,4,-5,36);
  const size = g.canvas.width;
  const paint = g.createLinearGradient(0,0,0,size);
  paint.addColorStop(0,'#132351');
  paint.addColorStop(.32,'#105585');
  paint.addColorStop(.54,'#36c3c2');
  paint.addColorStop(.72,'#143f76');
  paint.addColorStop(1,'#152245');
  g.fillStyle = paint;
  g.fillRect(0,0,size,size);
  g.translate(size/2,size/2);
  g.fillStyle = '#c2ffff16';
  for(let i=0;i<30;i++){
    g.rotate(Math.PI/15);
    g.beginPath(); g.moveTo(0,0); g.lineTo(size,-size*.05); g.lineTo(size,size*.05); g.fill();
  }
  for(let i=0;i<245;i++){
    const x = Math.sin(i*21.76)*size*.48, y = Math.cos(i*15.5)*size*.45;
    g.save(); g.translate(x,y); g.rotate(i*.43);
    g.fillStyle = ['#ffce51','#fffada','#68fff1','#ff947e'][i%4];
    g.fillRect(-3,-6,4+i%4,9+i%7);
    g.restore();
  }
}

function starGeometry(){
  const shape = new T.Shape();
  for(let i=0;i<10;i++){
    const angle = i*Math.PI/5, radius = i%2?.53:1;
    shape[i?'lineTo':'moveTo'](Math.sin(angle)*radius,Math.cos(angle)*radius);
  }
  shape.closePath();
  return new T.ExtrudeGeometry(shape,{depth:.2,bevelThickness:.1,bevelSize:.07,bevelSegments:3});
}

export function buildStage(ctx: MinigamePresentationContext) {
  backdrop(ctx);
  // Repeated stage pieces share four draw calls, including the marquee lights.
  const batches: (()=>void)[] = [];
  const temp = new T.Object3D();
  function batch(geometry:T.BufferGeometry, lit=true) {
    const parts:{matrix:T.Matrix4; color:number}[] = [];
    batches.push(()=>{
      const material = lit ? new T.MeshStandardMaterial({roughness:.63}) : new T.MeshBasicMaterial({toneMapped:false});
      const mesh = new T.InstancedMesh(geometry,material,parts.length);
      const color = new T.Color();
      parts.forEach(({matrix,color:c},i)=>{mesh.setMatrixAt(i,matrix);mesh.setColorAt(i,color.setHex(c));});
      ctx.root.add(mesh);
      ctx.onDispose(()=>mesh.dispose());
    });
    return (color:number,x:number,y:number,z:number,w:number,h:number,d:number,turn=0,tilt=0) => {
      temp.position.set(x,y,z);
      temp.rotation.set(0,tilt,turn);
      temp.scale.set(w,h,d);
      temp.updateMatrix();
      parts.push({matrix:temp.matrix.clone(),color});
    };
  }
  const box = batch(new T.BoxGeometry());
  const lamp = batch(new T.SphereGeometry(.5,12,8),false);
  const star = batch(starGeometry());
  const post = batch(new T.CylinderGeometry(.5,.5,1,24));
  const roof = level*2, edge = span*2;
  // Curtains, gold tiebacks and angled ribbons on either side of the tower.
  for(const sign of [-1,1]){
    for(let i=0;i<9;i++){
      const x = sign*(11.88+i*.67);
      const color = [0xa82e56,0xe43c53,0xff5d57][i%3];
      post(color,x,8.65,-2.4-i*.02,1.26,13.5,1.46,-sign*.23);
      post(color,x,-3.26,-2.38-i*.02,1.31,11.85,1.45,sign*.18);
    }
    for(let i=0;i<3;i++)box(i===1?gold:cream,sign*13.43,2.01+.21*i,-1.36,7.24,.25,.42);
    for(let i=0;i<3;i++){
      const x = sign*(6.27+i*1.17);
      box(navy,x,roof+1.01,-.65,1.68,1.5,.35,.12*sign);
      box(i%2?blue:aqua,x,roof+1.07,-.43,1.61,1.28,.3,.12*sign);
      const radius = i===1?1.08:.58;
      star(0xc75d22,x,roof+1.35,-.1,radius,radius,.8,-sign*.17);
      star(i===1?0xffbf22:cream,x,roof+1.47,.18,radius,radius,1,-sign*.17);
    }
  }
  // The eight bays have a shared front edge, with the nametags on the floor fascia.
  box(navy,0,level-1,-2,edge*2+.76,roof+3,.65);
  const seats = layout.seats[ctx.players.length-1];
  for(let n=0;n<8;n++){
    const x = (n%4-1.5)*span, y = n<4?level:0;
    const player = ctx.players[seats.indexOf(n)];
    const local = player?.control==='local';
    const trim = local?0xffc634:player?aqua:0x32789a;
    const back = player?local?0xffb942:0x47ccdb:0x255378;
    box(back,x,y+1.65,-1.54,span-.27,3.76,.36);
    for(let k=0;k<9;k++){
      box(player?(local?0xffce62:0x69e1e0):0x30668a,x+(k-4)*.48,y+1.71,-1.34,.23,3.56,.035);
    }
    for(const s of [-1,1]){
      box(blue,x+s*(span/2-.19),y+1.72,-.58,.35,3.65,1.94);
      box(trim,x+s*(span/2-.28),y+1.72,.43,.12,3.62,.18);
    }
    if (!player) {
      star(0x1b4066,x,y+1.65,-1,.94,.94,.9);
      star(0x4985a0,x,y+1.76,-.89,.89,.89,.9);
    } else {
      post(0x163962,x,y-.08,0,3.58,.15,2.09);
      post(trim,x,y-.018,0,3.38,.064,1.97);
      for(const s of [-1,1]){
        star(cream,x+s*1.65,y+1.4,-1,.24,.24,.2,s*.35);
        star(cream,x+s*1.26,y+2.52,-1,.15,.15,.2,-s*.2);
      }
    }
    box(navy,x,y-.31,0,span,.58,2.38);
    box(trim,x,y-.04,1.14,span-.06,.13,.15);
    box(blue,x,y-.55,1.15,span-.03,.09,.11);
  }
  for(let i=-2;i<=2;i++){
    const x = i*span;
    box(navy,x,level,.7,.29,roof,.8);
    box(blue,x,level,1.12,.2,roof,.1);
    for(let k=0;k<2;k++){
      box(i===2||i===-2?gold:aqua,x,k*level+1.75,1.2,.073,3.22,.1);
    }
  }
  for(const s of [-1,1]){
    const x = s*(edge+.24);
    box(gold,x,level-.24,.76,.44,roof+.91,.95);
    box(0xde522e,x,level-.24,1.23,.35,roof+.87,.09);
    for(let k=0;k<17;k++)lamp(0xfff4bc,x,k*.525-.41,1.32,.21,.21,.19);
  }
  box(navy,0,roof-.24,0,edge*2+.94,.73,2.6);
  box(gold,0,roof+.07,1.07,edge*2+1.08,.22,.54);
  box(0xf47532,0,roof-.11,1.24,edge*2+.96,.15,.24);
  box(navy,0,-3.28,0,edge*2+.94,5.26,2.44);
  for(let k=-18;k<=18;k++){
    box(blue,k*.548,-3.28,1.27,.46,4.84,.16);
    lamp(cream,k*.548,-.89,1.41,.16,.16,.1);
  }
  box(gold,0,-.69,1.28,edge*2+1.05,.15,.21);
  const boardY = roof+1.44;
  box(navy,0,boardY,-.28,11.98,3.13,1.29);
  box(gold,0,boardY,.43,11.77,2.97,.32);
  box(0x10223c,0,boardY,.65,11.34,2.69,.22);
  for(const s of [-1,1])for(let i=0;i<6;i++){
    lamp(0xfffbd8,5.745*s,boardY-1.18+i*.47,.69,.138,.138,.14);
  }
  for(const apply of batches)apply();
}
