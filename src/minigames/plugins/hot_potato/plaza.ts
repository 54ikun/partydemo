import * as T from 'three';
import type { MinigamePresentationContext } from '../../sdk';
import spec from './plaza.json';

const cream = 0xfff2c1, ink = 0x253444, teal = 0x167e81, dark = 0x195852;
const gold = 0xffb124, coral = 0xee583a, wood = 0xbb6844;
const leaves = [0x369557, 0x53bc5b, 0x9bd745, 0x198662];

// Static scenery is batched by shape. The painted ground is a single texture.
export function buildPlaza(ctx: MinigamePresentationContext) {
  const batches = new Map<T.BufferGeometry, { m: T.Matrix4; color: number }[]>();
  const temp = new T.Object3D();
  function shape(g: T.BufferGeometry) {
    const parts: { m: T.Matrix4; color: number }[] = [];
    batches.set(g,parts);
    return (c: number, x:number,y:number,z:number, w:number,h:number,d:number, rx=0,ry=0,rz=0) => {
      temp.position.set(x,y,z);
      temp.rotation.set(rx,ry,rz,'YXZ');
      temp.scale.set(w,h,d);
      temp.updateMatrix();
      parts.push({m:temp.matrix.clone(),color:c});
    };
  }
  const box = shape(new T.BoxGeometry());
  const ball = shape(new T.SphereGeometry(.5,14,10));
  const leaf = shape(new T.IcosahedronGeometry(.5,0));
  const post = shape(new T.CylinderGeometry(.5,.5,1,12));
  const cone = shape(new T.ConeGeometry(.5,1,6));

  const canvas = document.createElement('canvas');
  canvas.width=1536; canvas.height=1200;
  const g=canvas.getContext('2d')!;
  g.scale(1536/20.48,1200/16);
  g.translate(10.24,8);
  function spot(x:number,z:number,w:number,d:number,c:string,angle=0) {
    g.fillStyle=c;
    g.beginPath();g.ellipse(x,z,w,d,angle,0,Math.PI*2);g.fill();
  }
  g.fillStyle='#b88764';g.fillRect(-10.24,-8,20.48,16);
  for(let i=-10;i<10;i++) for(let j=-8;j<8;j++){
    g.fillStyle=['#f6d69f','#f4cf98','#f5d39c','#f8d7a3'][(i*i+j*j+i*j+22)%4];
    g.fillRect(i+.01,j+.01,.98,.98);
  }
  g.strokeStyle='#e4a267';g.lineWidth=.16;
  g.strokeRect(-9.42,-7.1,18.84,14.2);
  for(let i=-9;i<=9;i++)for(const sign of [-1,1]){
    g.fillStyle=i%2?'#e8a368':'#f6bb75';g.fillRect(i-.45,sign*7.52-.23,.9,.46);
  }
  for(let i=-7;i<=7;i++)for(const sign of [-1,1]){
    g.fillStyle=i%2?'#e8a368':'#f6bb75';g.fillRect(sign*9.86-.22,i-.44,.44,.88);
  }
  for(const [r,col] of [[3.05,'#e5ae75'],[2.89,'#fff2cc'],[2.74,'#35b7ac'],[2.36,'#22888b'],[2.24,'#92dccc']] as const) spot(0,0,r,r,col);
  for(let k=0;k<32;k++){
    const a=k*Math.PI/16;
    spot(2.55*Math.cos(a),2.55*Math.sin(a),.055,.1,'#fff1b4',a);
  }
  function paw(size:number,x:number,z:number,angle:number,c:string){
    g.save();g.translate(x,z);g.rotate(angle);g.scale(size,size);
    spot(0,.29,.72,.5,c);
    for(const sign of [-1,1]){
      spot(.48*sign,.52,.38,.33,c);
      spot(.33*sign,-.6,.25,.40,c,.12*sign);
      spot(.89*sign,-.19,.23,.36,c,.49*sign);
    }
    g.restore();
  }
  paw(1.29,0,0,-.16,'#288b89');
  paw(1.26,0,-.11,-.16,'#fff4c9');
  for (const dir of [-1,1]) for(let i=0;i<5;i++){
    paw(.28,dir*(3.84+i*1.1),dir*(i%2?.37:-.16),dir*1.42,'#ce8a5099');
  }
  // Shallow water under each raised walk. The exposed banks remain walkable.
  for (const a of spec.platforms) {
    if (a.kind!=='deck' || a.w<a.d) continue;
    const dir=Math.sign(a.x), x=a.x+dir*.95, z=a.z-dir*.28;
    for (const [r,c] of [[1,'#cf8e5f'],[.96,'#ffefb6'],[.88,'#93edcd'],[.8,'#39b9be']] as const) {
      spot(x,z,3.46*r,1.94*r,c,-.1);
    }
    for(let i=0;i<16;i++){
      const angle=i*Math.PI/8;
      const px=x+Math.cos(angle)*2.78,pz=z+Math.sin(angle)*1.49;
      if(i%4===1){
        spot(px,pz,.33,.26,'#328976');
        spot(px,pz-.06,.32,.24,'#a0da48');
        spot(px+.08,pz-.12,.09,.09,'#fff5b1');
      } else spot(px,pz,.115,.041,'#edfff5');
    }
  }
  for (const a of spec.platforms) {
    const radius=a.kind==='stump'?.56:.67;
    spot(a.x+.04,a.z+.2,a.w*radius,a.d*radius,'#84422d44');
  }
  const map=new T.CanvasTexture(canvas);
  map.colorSpace=T.SRGBColorSpace;map.anisotropy=4;
  const floor=new T.Mesh(new T.PlaneGeometry(20.48,16),new T.MeshBasicMaterial({map,toneMapped:false}));
  floor.rotation.x=-Math.PI/2;
  ctx.root.add(floor);
  ctx.onDispose(()=>map.dispose());

  box(0x67c063,0,-.55,0,62,1,54);
  box(0xb06b41,0,-.26,0,20.48,.51,16);
  for (const a of spec.platforms) {
    const {x,z,w,d,h}=a;
    if(a.kind==='deck'){
      const across=w>d, length=across?w:d, breadth=across?d:w;
      const count=Math.ceil(length/.39);
      const trim=x<0?teal:coral;
      box(0x7d4535,x,(h-.16)/2,z,w-.14,h-.16,d-.14);
      box(trim,x,h-.24,z,w,.23,d);
      for(const side of [-1,1]){
        const brace=w/2-.23;
        box(wood,x+side*w/4,.5,z+d/2-.055,Math.hypot(brace,.72),.13,.11,0,0,side*Math.atan2(.72,brace));
      }
      for(let i=0;i<count;i++){
        const t=length*((i+.5)/count-.5);
        const px=x+(across?t:0), pz=z+(across?0:t);
        const plank=length/count-.02;
        box([0xe98744,0xf8ac52,0xf6a058][i%3],px,h-.08,pz,across?plank:w,.16,across?d:plank);
        for (const s of [-1,1]){
          const edge=s*(breadth/2-.17);
          post(cream,px+(across?0:edge),h+.002,pz+(across?edge:0),.072,.012,.072);
        }
      }
      for(const s of [-1,1])for(const t of [-1,1]){
        const px=x+s*(w/2-.125), pz=z+t*(d/2-.125);
        post(wood,px,h/2,pz,.39,h,.39);
        post(trim,px,h-.09,pz,.42,.21,.42);
        post(gold,px,h+.025,pz,.29,.04,.29);
      }
      continue;
    }
    if(a.kind==='stump'){
      post(0x854432,x,h/2,z,w,h,d);
      for(let i=0;i<12;i++){
        const angle=i*Math.PI/6;
        const px=x+Math.sin(angle)*(w/2-.06),pz=z+Math.cos(angle)*(d/2-.06);
        box(i%2?0xa35331:wood,px,h*.45,pz,w*.21,h*.9,.12,0,angle);
      }
      post(0xffc368,x,h-.055,z,w*.89,.12,d*.89);
      for(const [i,r] of [.67,.59,.36,.29,.11].entries()){
        post(i%2?0xffc368:0xd78841,x+.036,h+.006+i*.002,z,w*r,.003,d*r);
      }
      continue;
    }
    if(a.kind==='rock'){
      box(0x627782,x,.42,z,w-.06,.84,d-.04);
      for(const side of [-1,1]){
        box(0x899ba2,x+side*.035,.66,z+side*d*.25,w,.53,d*.5-.025);
        for(let i=0;i<3;i++){
          const px=x+side*(w/2-.04),pz=z+(i-1)*.66;
          leaf(i%2?0x7f9092:0x99adb0,px,.34,pz,.57,.85,.96,.2,side*.3);
          leaf(leaves[i],px,.76,pz,.45,.47,.69,.4,.18);
          ball(i%2?gold:coral,px+side*.14,.91,pz,.19,.21,.21);
        }
      }
      box(0x319457,x,h-.18,z,w,.3,d);
      box(0x94d94f,x,h-.072,z,w,.145,d);
      for(const side of [-1,1]){
        post(0xc4ec71,x+.11*side,h+.004,z+side*.46,.86,.012,.73);
      }
      continue;
    }
    if(a.kind==='step'){
      box(wood,x,h-.27,z,w,.46,d);
      box(0x995433,x,h-.11,z,w+.02,.16,d+.02);
      box(0xffc061,x,h-.067,z,w+.045,.13,d+.045);
      for(let k=0;k<5;k++)box(k%2?0xffcc84:0xffdb92,x,h-.022,z+d*((k+.5)/5-.5),w,.046,d/5-.027);
      for(const s of [-1,1])box(teal,x+s*(w/2-.13),h-.013,z,.11,.034,d);
      continue;
    }
    const hip=a.kind==='hippo';
    const skin=hip?0x9483d0:0x69bc52,base=hip?0x7863ad:0x237d55;
    const face=hip?0xc0acf0:0xa5de68;
    for (const s of [-1,1]) for (const t of [-1,1]){
      ball(base,x+1.1*s,.37,z+t*.8,.71,.82,.66);
      ball(face,x+1.1*s,.23,z+t*.85,.64,.43,.68);
    }
    ball(skin,x,.72,z,3.45,1.38,2.68);
    box(base,x,h-.3,z,w,.45,d);
    box(hip?0xb8a4ed:0x46ac65,x,h-.105,z,w+.04,.21,d+.04);
    for (let i=-1;i<=1;i++)for(let j=-1;j<=1;j++){
      post(hip?0xc9bafa:(i+j)%2?0x7ecc58:0xa7e05a,x+i*.92,h-.013,z+j*.71,.81,.034,.65);
    }
    const faceX=hip?x:x+1.25, noseZ=z+(hip?1.19:.92);
    ball(skin,faceX,.82,noseZ,hip?1.98:1.16,1.1,1.09);
    for(const s of [-1,1]){
      const eyeX=faceX+s*(hip?.54:.29);
      if(hip){
        ball(base,x+s*.81,1.2,noseZ-.03,.4,.42,.31);
        ball(0xff9ca7,x+s*.81,1.22,noseZ+.07,.24,.24,.2);
      }
      ball(cream,eyeX,1.09,noseZ+.38,.29,.36,.24);
      ball(ink,eyeX,1.09,noseZ+.48,.185,.245,.15);
      ball(0xffffff,eyeX-.032,1.16,noseZ+.54,.06,.07,.045);
    }
    ball(face,faceX,.71,noseZ+.51,hip?1.74:.91,.68,.72);
    for(const s of [-1,1]){
      ball(base,faceX+s*(hip?.43:.14),.88,noseZ+.76,.112,.083,.105);
      if(hip)box(cream,x+s*.49,.45,noseZ+.75,.21,.24,.14);
    }
    box(ink,faceX,.62,noseZ+.864,hip?.55:.3,.036,.025);
  }

  // Painted fence, palms, water gardens and animal exhibits outside the play area.
  function fence(x:number,z:number,side:boolean,k:number){
    post(wood,x,.48,z,.25,.96,.25);
    post(k%3?gold:coral,x,.96,z,.29,.12,.29);
    for (const y of [.31,.69])box(cream,x+(side?0:.8),y,z+(side?.8:0),side?.13:1.62,.15,side?1.62:.13);
  }
  for (const s of [-1,1]){
    for(let i=0;i<13;i++) if(s>0||i<5||i>7)fence(-10.4+i*1.6,8.04*s,false,i);
    for(let i=0;i<10;i++)fence(10.34*s,-8+i*1.6,true,i);
    for(let i=0;i<14;i++){
      const x=i*1.66-10.7;
      leaf(leaves[i%4],x,.36,9.29*s,2.95,1.4+Math.sin(i)*.46,2.2);
      leaf(leaves[(i+2)%4],11.6*s,.35,x,2.1,1.8,2.5);
      for(let k=0;k<3;k++)ball([0xff6e65,0xffd344,cream][k],x+.29*k,.83+Math.sin(i+k)*.12,8.67*s,.24,.28,.26);
    }
    for(let i=0;i<5;i++){
      const x=s*(12.8+i%2*3.1),z=i*5-10;
      post(0x32b4c4,x,.02,z,4.6,.12,5.1);
      for(let k=0;k<4;k++)post(0x7dd757,x+Math.sin(11*k),.11,z+Math.cos(k*7),.64,.06,.58);
    }
  }
  function palm(x:number,z:number,h:number){
    for(let j=0;j<5;j++)post(j%2?0x955630:wood,x+j*.047,h*(j+.5)/5,z,.41,h/5+.03,.41);
    for(let k=0;k<9;k++){
      const a=k*2.4;
      leaf(leaves[k%4],x+.22+Math.sin(a)*.95,h+.24*(k%3),z+Math.cos(a)*.95,1.01,.43,2.8,.29,a);
    }
    for(let j=0;j<3;j++)ball(0xbd6934,x+.4*Math.cos(j*2),h-.24,z+.4*Math.sin(j*2),.49,.5,.49);
  }
  for(const s of [-1,1]){
    for(const z of [-9,-4,2,8.7])palm(s*12.2,z,2.8+.27*Math.sin(z));
    for(const x of [-8,-3,3,8])palm(x,11.9*s,2.6);
    for(let i=0;i<31;i++)leaf(leaves[i%4],i*1.6-24,.54,14.6*s,4,2.8,5);
  }
  // Giraffes behind the gate.
  for(const s of [-1,1]){
    const x=s*5.8,z=-9.55;
    post(0xf7a93b,x,1.24,z,.78,2.56,.81);
    for(let k=0;k<4;k++)ball(0xad5727,x+.23*Math.sin(k*4),.6+k*.52,z+.31,.33,.38,.18);
    ball(gold,x,2.9,z,1.66,1.46,1.44);
    for (const j of [-1,1]){
      post(wood,x+.38*j,3.56,z,.14,.69,.14);
      ball(0x794634,x+.38*j,3.88,z,.27,.27,.27);
      ball(gold,x+.89*j,3.23,z,.65,.31,.42,0,0,j*.43);
      ball(ink,x+.36*j,3.06,z+.58,.16,.22,.18);
    }
    ball(cream,x,2.69,z+.49,1.53,.8,1.01);
    for(const j of [-1,1])ball(wood,x+.27*j,2.8,z+.96,.13,.1,.11);
    box(wood,2.23*s,1.48,-8.55,.56,2.96,.6);
    box(gold,2.23*s,2.69,-8.55,.8,.21,.79);
    cone(coral,2.23*s,3.38,-8.55,1.08,1,1.08);
  }
  box(dark,0,2.55,-8.55,4.43,1.41,.45);
  box(teal,0,2.56,-8.28,4.28,1.26,.15);
  for(const x of [0,1.2]){
    post(cream,x,2.56,-8.13,1.04,.17,1.03,Math.PI/2);
    post(teal,x,2.56,-8.02,.5,.1,.56,Math.PI/2);
  }
  for(const y of [2.17,2.95])box(cream,-1.2,y,-8.13,.92,.23,.17);
  box(cream,-1.2,2.56,-8.13,.25,1.05,.17,0,0,-.76);
  for(let k=-6;k<=6;k++)box(k%2?cream:coral,k*.37,3.32,-8.56,.37,.2,1,.12);
  const mat=new T.MeshStandardMaterial({roughness:.91,flatShading:true});
  for(const [geometry,parts] of batches){
    const mesh=new T.InstancedMesh(geometry,mat,parts.length);
    const color=new T.Color();
    parts.forEach(({m,color:c},i)=>{mesh.setMatrixAt(i,m);mesh.setColorAt(i,color.setHex(c));});
    ctx.root.add(mesh);
    ctx.onDispose(()=>mesh.dispose());
  }
}
