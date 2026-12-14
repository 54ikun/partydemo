import * as T from 'three';
import { zones } from './island-layout.mjs';

export function scenery(board,emit) {
  const navy=0x1b3557, brass=0xe6993c, gold=0xffcf55, cream=0xffe7ac;
  const pi=Math.PI;
  const palette={Meridian:0x317e9a,Sakura:0x83c69b,Harvest:0xf3a640,Beacon:0xffcb75,
    Frost:0x91dbfb,Dock:0x32a7a5,Mine:0x80573e,Home:0x92ca8e,Fate:0x4c366b};
  let parts=[];
  function shape(g,c,x,y,z,ry=0,rx=0,rz=0) {
    const mesh=new T.Object3D();
    mesh.position.set(x,y,z);mesh.rotation.set(rx,ry,rz,'YXZ');mesh.updateMatrix();
    g.applyMatrix4(mesh.matrix);
    parts.push([g.index?g.toNonIndexed():g,new T.Color(c)]);
  }
  function flush(name){emit(name,parts);parts=[]}
  const disk=(x,y,z,r,d,c,b=r,k=40)=>shape(new T.CylinderGeometry(r,b,d,k),c,x,y,z);
  const box=(x,y,z,w,h,d,c,yaw=0,tilt=0)=>shape(new T.BoxGeometry(w,h,d),c,x,y,z,yaw,0,tilt);
  const torus=(x,y,z,r,w,c)=>shape(new T.TorusGeometry(r,w,6,48),c,x,y,z,0,pi/2);
  function jewel(x,y,z,r,h,c,tilt=0){
    shape(new T.OctahedronGeometry(1).scale(r,h,r),c,x,y,z,.36,0,tilt);
  }
  const stone=(x,y,z,r,h,c)=>shape(new T.DodecahedronGeometry(1).scale(r,h,r*.9),c,x,y,z,x,.25);
  function lamp(x,y,z){
    disk(x,y+.1,z,.32,.4,brass,.38,8);
    disk(x,y+.88,z,.09,1.4,navy,.14,8);
    disk(x,y+1.77,z,.32,.6,cream,.22,6);
    disk(x,y+2.24,z,.05,.36,0x125669,.5,6);
    jewel(x,y+2.5,z,.1,.2,gold);
  }
  function pillar(x,y,z,h,c){
    disk(x,y+h/2,z,.18,h,c,.25,8);disk(x,y+h,z,.36,.18,gold,.36,8);
    shape(new T.OctahedronGeometry(.39),cream,x,y+h+.45,z);
  }
  function tree(x,y,z,h){
    disk(x,y+.7,z,.19,1.5,0x834930,.25,7);
    for(let j=0;j<3;j++)disk(x,y+1.4+j*.77,z,.04,h, [0x237965,0x36987a,0x65bf89][j],1.3-j*.23,9);
  }
  for(const [id,[x,y,z]] of Object.entries(zones)){
    const r=({Meridian:24.4,Home:11,Dock:11,Mine:11,Fate:17})[id]??17;
    if(['Sakura','Harvest','Beacon','Frost','Meridian'].includes(id))continue;
    const c=palette[id];
    disk(x,y-4.65,z,r-.45,7.4,0x243350,r*.56,18);
    disk(x,y-9.1,z,r*.55,5.2,0x414264,r*.12,18);
    disk(x,y-1,z,r,.92,navy,r-.32);
    disk(x,y-.68,z,r+.05,.23,brass);
    disk(x,y-.435,z,r,.32,c);
    torus(x,y-.27,z,r-.36,.092,gold);
    for(let i=0;i<24;i++){
      const a=pi*i/12,cs=Math.cos(a),sn=Math.sin(a);
      const h=1.8+i*13%7*.48;
      const shade=[0x435374,0x535984,0x333c63,0x6a6581][i%4];
      const u=x+cs*(r-1.1),v=z+sn*(r-1.1);
      stone(u,y-2.6,v,2.2,h*.52,shade);
      jewel(u,y-4.9,v,1.68,h,shade);
      if(i%3===0)jewel(u+cs*2,y-3.2,v+sn*2,.6,1.5,id==='Mine'?gold:0x63dddc,.22);
      box(x+(r-.84)*cs,y-.21,z+(r-.84)*sn,.17,.08,i%3===0?.7:.32,cream,pi/2-a);
    }
    if(id==='Dock'){
      disk(x,y-.22,z,10.1,.11,0x184866,10.1,48);
      disk(x,y-.14,z,5.85,.09,0x227984,5.85,48);
      for(const rad of [4.98,5.4,9.8])torus(x,y-.1,z,rad,.06,gold);
      for(let i=0;i<16;i++){
        const a=i*pi/8;
        const l=i%2===0?1.48:.8;
        shape(new T.ConeGeometry(.39,l*2,4),i%2?0x58d7d7:cream,x+Math.sin(a)*3.42,y-.04,z+Math.cos(a)*3.42,a,pi/2);
        if(i%2)lamp(x+10.25*Math.sin(a),y,z+10.25*Math.cos(a));
      }
      for(const dx of [-4,4]){
        pillar(dx,y,35,4.3,navy);
        for(let j=0;j<4;j++)disk(dx,y+.22+j*.23,35,.64-.12*j,.24,j%2?gold:navy,.76-.12*j,8);
        for(let i=0;i<12;i++)box(dx+Math.sign(dx)*(.31+.59*(i%4)),y+3.98-.55*Math.floor(i/4),35,.59,.55,.12,(i+Math.floor(i/4))%2?navy:cream);
        for(let i=0;i<5;i++){
          const u=dx*i/5;
          box(u,y+3.8+.024*u*u,35,.86,.075,.08,brass,0,.048*u);
          disk(u,y+3.39+.024*u*u,35,.33,.74,i%2?cream:0xed5846,.01,4);
        }
      }
      torus(x,y-.13,z,7.4,.12,cream);
    }
    if(id==='Home'){
      disk(x,y-.22,z,7.9,.13,0xf3cd96,7.9,12);
      torus(x,y-.14,z,7.58,.11,cream);
      for(const sign of [-1,1]){
        const a=sign*6;
        box(a,y+1,z,4,2.5,4,cream);
        const roof=sign<0?0xb43a47:0x247585;
        for(let j=0;j<4;j++){
          const w=2.7-.58*j;
          shape(new T.CylinderGeometry((w-.67)*1.414,1.414*w,.72,4),roof,a,y+2.53+j*.58,z,pi/4);
        }
        box(a,y+2.15,z,5,.23,5,0x743e32);
        box(a+1,y+4,z-.6,.7,2,.82,0x984632);
        box(a+1,y+5,z-.6,.86,.24,.97,cream);
        for(const side of [-1,1]){
          box(a+side*1.96,y+1,z+1.98,.21,2.36,.23,0x763929);
          box(a+side*1.35,y+1,z+2.2,.08,1,.08,cream);
          box(a+side*1.35,y+1,z+2.2,.85,.08,.08,cream);
          box(a+side*1.35,y+.46,z+2.2,1,.22,.4,0x89492e);
          for(let j=-1;j<=1;j++)stone(a+side*1.35+j*.32,y+.68,z+2.29,.18,.18,j?0xf94960:gold);
          for(let j=0;j<5;j++){
            const u=a+side*2.65,v=z-2.8+j*1.22;
            stone(u,y+.08,v,.73,.62,j%2?0x44995a:0x78bb56);
          }
        }
        for(let i=0;i<4;i++)box(a,y-.14,z+2.6+.74*i,1.6,.15,.62,cream);
        lamp(a*.62,y,z+4);
        for(let j=0;j<6;j++)box(sign*(1.25+j*.65),y+.26,z+8,.24,1.08,.24,cream);
        box(sign*2.88,y+.36,z+8,3.65,.22,.16,cream);
        box(a,y+.82,z+2.02,1.18,2.12,.16,navy);
        box(a,y+.78,z+2.08,.92,1.84,.14,0xb25f32);
        jewel(a+.28,y+.78,z+2.2,.11,.11,gold);
        for(const side of [-1,1])box(a+side*1.35,y+1,z+2.08,.79,.94,.2,0x389ac0);
        tree(a,y,z+6,2.5);tree(a,y,z-6,3.2);
        pillar(sign*3,y,-48,3.5,navy);
        for(let j=1;j<5;j++)box(sign*1.85,y-.103,z+3-j*1.51,1.45,.08,1.43,0xffdfaf);
      }
      shape(new T.TorusGeometry(3,.24,6,24,pi),gold,x,y+3.4,-48);
      shape(new T.TorusGeometry(2.72,.11,6,24,pi),0x38ecd9,x,y+3.4,-48);
      jewel(x,y+6.45,-48,.51,.85,0x3ebde8);
    }
    if(id==='Mine'){
      for(let i=0;i<12;i++){
        const a=pi*i/6,h=3+i*7%5;
        disk(x+6*Math.cos(a),y+h/2-.6,z+5*Math.sin(a),1.4,h, i%2?0x6b5771:0x494365,3.2,6);
        shape(new T.OctahedronGeometry(1.45),i%2?gold:brass,x+6*Math.cos(a),y+h-.35,z+5*Math.sin(a));
      }
      box(x,y+2,z+7,5,4,.4,0x19172e);
      for(const sign of [-1,1]){
        box(x+sign*2.52,y+2,z+7.35,.65,4.6,.85,0xb47636);
        box(x+sign*.99,y,z+8.7,.2,.2,4,navy);
      }
      box(x,y+4.34,z+7,6.4,.7,1,0xd89351);
      for(let i=0;i<7;i++)box(x,y-.105,z+7.4+i*.48,3,.18,.24,brass);
      for(let i=0;i<24;i++)disk(x+(i%6)-2,y+.23+Math.floor(i/6)*.48,z+2,.73,.48,gold,.73,12);
      for(const sign of [-1,1]){
        for(let i=0;i<5;i++)jewel(x+sign*(4.4+i*.62),y+1.65,z+6-i*.41,.7,2+i%3,i%2?0x5debe8:0x70aaff,sign*.26);
        box(x+sign*2,y+3.6,z+7.54,2,.36,.4,0xc68542,0,.82*sign);
        lamp(x+sign*3.5,y,z+8);
        box(x+sign*.75,y+.65,z+8.75,.17,1,1.65,navy);
        for(const dz of [-.46,.46])shape(new T.CylinderGeometry(.31,.31,.25,10),navy,x+sign*.89,y+.28,z+8.75+dz,0,0,pi/2);
      }
      box(x,y+.78,z+8.75,1.68,.76,1.42,0xa04e2c);
      for(const dy of [.56,1.11])box(x,y+dy,z+8.75,1.85,.11,1.51,brass);
      for(let i=0;i<6;i++)stone(x+.45*Math.sin(i),y+1.25,z+8.75+.42*Math.cos(i),.39,.42,i%2?gold:0xfff2a4);
      for(let j=0;j<3;j++){
        box(x,y+4+j*2,z-3,4,.32,3,brass);
        for(const side of [-1,1]){
          box(x+side*1.8,y+5+j*2,z-3,.37,2.25,.38,0x713d31);
          box(x,y+5+j*2,z-2,4,.26,.3,0xa86039,0,side*.51);
        }
      }
      shape(new T.TorusGeometry(1.48,.21,6,24),gold,x,y+9,z-1.6);
      for(let i=0;i<4;i++)box(x,y+9,z-1.6,3,.17,.2,brass,0,i*pi/4);
    }
    if(id==='Fate'){
      for(const rad of [12.8,14.6,15.1,16.2])torus(x,y-.21,z,rad,.075,rad===14.6?0x5cd8e9:gold);
      for(let j=0;j<60;j++){
        const a=j*pi/30;
        const u=x+15.65*Math.sin(a),v=z+15.65*Math.cos(a);
        box(u,y-.22,v,.15,.07,.68,cream,a);
        if(j%5===0){
          disk(u,y+.13,v,.76,.82,navy,.91,8);
          disk(u,y+.6,v,.81,.18,gold,.77,8);
          jewel(u,y+1.8,v,.61,1.14,j%2?0x5ee8ff:0xe89eff);
        }
      }
      for(let i=0;i<3;i++)shape(new T.TorusGeometry(3.6-i*.53,.13,6,40),i===1?cream:gold,x,y+3.75,z-12.6,i*.7);
      jewel(x,y+3.75,z-12.6,1.48,2.43,0x4dceee);
      for(let i=0;i<5;i++){
        const dx=x+(i-2)*5.6;
        const color=[0xea9c32,0x389fe4,0xfabb33,0x48bf98,0xf55870][i];
        box(dx,y-.24,z,5.2,.26,16.7,0x222144);
        for(const sign of [-1,1]){
          box(dx+sign*2.38,y-.094,z,.15,.08,16.6,color);
          box(dx+sign*2.12,y-.094,z,.05,.08,16.6,gold);
          pillar(dx,y,z+sign*9.12,1.54,navy);
          disk(dx,y+.1,z+sign*9.12,.57,.45,color,.72,8);
          for(let j=-1;j<=1;j++)jewel(dx+sign*2.29,y-.01,z+j*5.6,.38,.12,gold);
        }
        torus(dx,y-.04,z,1.83,.09,color);
        torus(dx,y-.04,z,1.62,.04,cream);
      }
    }
    flush(id+'_Island');
  }
  const ids=new Map(board.map(n=>[n.guid,n]));
  for(const n of board)for(const id of n.next) {
    const b=ids.get(id);
    const [x,y,z]=n.position,[u,v,w]=b.position;
    const yaw=Math.atan2(u-x,w-z),len=Math.hypot(u-x,w-z), pitch=-Math.atan2(v-y,len);
    const onBridge=n.zone==='Skyway'||b.zone==='Skyway'||(x===0&&u===0&&z>=25);
    if(onBridge){
      for(const [width,dy,c] of [[5.6,-.56,navy],[5.44,-.26,brass],[5.13,-.21,0x35516c]]){
        shape(new T.BoxGeometry(width,dy===-.56?.58:.12,Math.hypot(len,v-y)+.22),c,(x+u)/2,(y+v)/2+dy,(z+w)/2,yaw,pitch);
      }
      for(const sign of [-1,1]){
        const dx=sign*2.62*Math.cos(yaw),dz=-sign*2.62*Math.sin(yaw);
        shape(new T.BoxGeometry(.14,.17,len+.16),gold,(x+u)/2+dx,(y+v)/2+.44,(z+w)/2+dz,yaw,pitch);
        disk(x+dx,y+.12,z+dz,.14,1.5,brass,.2,8);
        jewel(x+dx,y+1.01,z+dz,.21,.27,cream);
      }
    }
    for(const s of [-1,1]){
      box((x+u)/2+s*.32*Math.cos(yaw),(y+v)/2+.074,(z+w)/2-s*.32*Math.sin(yaw),.84,.052,.24,0xffdf74,yaw+s*.56);
    }
  }
  flush('Roads');
  disk(0,-.24,0,1.45,.32,navy,1.49,24);
  disk(0,-.093,0,1.39,.16,0x35516c,1.42,24);
  torus(0,-.006,0,1.355,.055,gold);
  flush('Space');
}
