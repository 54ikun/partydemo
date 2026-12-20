import * as T from 'three';
import type { MinigamePresentationContext } from '../../sdk';
import layout from './layout.json';

export function paint(ctx:MinigamePresentationContext,size:number,draw:(g:CanvasRenderingContext2D)=>void) {
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=size;
  draw(canvas.getContext('2d')!);
  const map=new T.CanvasTexture(canvas);
  map.colorSpace=T.SRGBColorSpace;
  ctx.onDispose(()=>map.dispose());
  return map;
}

function flagstones(ctx:MinigamePresentationContext,hub:boolean) {
  return paint(ctx,512,g=>{
    g.translate(256,256);
    g.fillStyle='#201928'; g.fillRect(-256,-256,512,512);
    const stone=['#645266','#716173','#554c61','#65596f','#726379'];
    for(let ring=0;ring<3;ring++){
      const outer=[120,206,256][ring],inner=[0,122,210][ring],n=[8,12,18][ring];
      g.save();g.rotate(ring*.35);
      for(let i=0;i<n;i++){
        const a=2*Math.PI/n;
        g.beginPath();g.arc(0,0,outer,.009,a-.009);g.arc(0,0,inner,a-.009,.009,true);g.closePath();
        g.fillStyle=stone[(i*3+ring)%5];g.fill();
        g.strokeStyle='#41394a';g.lineWidth=2;g.stroke();
        g.beginPath();g.arc(0,0,outer-3,.022,a-.022);
        g.strokeStyle='#b5a599';g.stroke();
        g.rotate(a);
      }
      g.restore();
    }
    const disk=(r:number,c:string)=>{
      g.fillStyle=c;g.beginPath();g.arc(0,0,r,0,Math.PI*2);g.fill();
    };
    disk(206,'#39202a');disk(201,'#d4a055');disk(196,hub?'#6a1f3c':'#392d42');
    disk(181,'#c88d4e');disk(177,hub?'#882e47':'#493851');
    for(let i=0;i<12;i++){
      g.rotate(Math.PI/6);
      g.fillStyle='#ecc074';
      g.beginPath();g.moveTo(0,180);g.lineTo(-7,188);g.lineTo(0,198);g.lineTo(7,188);g.fill();
      g.fillStyle=hub?'#d99053':'#83604f';
      g.beginPath();g.moveTo(0,0);g.lineTo(-26,64);g.lineTo(0,i%2?166:118);g.lineTo(26,64);g.fill();
      g.fillStyle=hub?'#a64c45':'#57404a';
      g.beginPath();g.moveTo(0,0);g.lineTo(0,i%2?155:112);g.lineTo(20,62);g.fill();
    }
    disk(54,'#bd7949');disk(47,'#402034');disk(35,'#efb654');disk(27,'#955838');
    for(let i=0;i<3800;i++){
      g.fillStyle=i%2?'#24192926':'#ffd68f17';
      g.fillRect((ctx.random()-.5)*512,(ctx.random()-.5)*512,1+ctx.random()*4,1+ctx.random()*2);
    }
  });
}

export function solid(color:number) {
  return new T.MeshBasicMaterial({color,fog:false,toneMapped:false});
}

export function buildVault(ctx:MinigamePresentationContext) {
  const root=ctx.root,rand=ctx.random;
  const lit=new T.MeshStandardMaterial({roughness:.88,flatShading:true,fog:false});
  const flat=solid(0xffffff);
  const temp=new T.Object3D();
  function batch(geo:T.BufferGeometry,mat:T.Material){
    const parts:{m:T.Matrix4;c:number}[]=[];
    return {
      add(x:number,y:number,z:number,w:number,h:number,d:number,c:number,yaw=0,tilt=0){
        temp.position.set(x,y,z);temp.scale.set(w,h,d);
        temp.rotation.set(tilt,yaw,0,'YXZ');temp.updateMatrix();
        parts.push({m:temp.matrix.clone(),c});
      },
      finish(){
        const mesh=new T.InstancedMesh(geo,mat,parts.length);
        const tint=new T.Color();
        parts.forEach(({m,c},i)=>{mesh.setMatrixAt(i,m);mesh.setColorAt(i,tint.setHex(c));});
        root.add(mesh);
        ctx.onDispose(()=>mesh.dispose());
        return mesh;
      }
    };
  }
  const blocks=batch(new T.BoxGeometry(),lit);
  const pillars=batch(new T.CylinderGeometry(1,1,1,16),lit);
  const rocks=batch(new T.ConeGeometry(1,1,6),lit);
  const trim=batch(new T.BoxGeometry(),flat);
  const chains=batch(new T.TorusGeometry(.135,.036,5,10),lit);
  const flame=batch(new T.OctahedronGeometry(1),flat);
  const pit=new T.Mesh(new T.PlaneGeometry(180,180),solid(0x150f20));
  pit.rotation.x=-Math.PI/2;pit.position.y=-10;root.add(pit);
  // Broken spires below the bridges and taller rocky walls at the cavern edge.
  for(let i=0;i<450;i++){
    const angle=rand()*Math.PI*2,r=4+rand()*25;
    const top=r<13.4?-4-rand()*4:-1.8-rand()*4;
    const size=.5+rand()*2.2;
    const tone=[0x211a32,0x271d34,0x1d172b,0x2b263c,0x201a33][i%5];
    rocks.add(r*Math.sin(angle),top-4.5,r*Math.cos(angle),size,9,size,tone,angle,(rand()-.5)*.35);
  }
  const deck=[false,true].map(hub=>new T.MeshBasicMaterial({map:flagstones(ctx,hub),fog:false,toneMapped:false}));
  const carpet=new T.CircleGeometry(1,48);
  function platform(x:number,z:number,r:number,hub=false) {
    pillars.add(x,-4.4,z,r*.81,8.4,r*.81,0x3e3346);
    pillars.add(x,-.92,z,r*.98,.86,r*.98,0x443444);
    pillars.add(x,-.63,z,r*1.015,.16,r*1.015,0xb1773a);
    pillars.add(x,-.33,z,r,.52,r,0x786578);
    pillars.add(x,-.07,z,r*.97,.14,r*.97,0xd39953);
    const floor=new T.Mesh(carpet,deck[Number(hub)]);
    floor.rotation.x=-Math.PI/2;floor.position.set(x,.012,z);floor.scale.setScalar(r*.935);root.add(floor);
    for(let i=0;i<12;i++){
      const a=i*Math.PI/6;
      blocks.add(x+Math.sin(a)*r*.81,-3.12,z+Math.cos(a)*r*.81,.53,4.5,.42,0x54445b,a);
    }
  }
  platform(0,0,3.64,true);
  const torches:T.Vector3[]=[];
  function brazier(x:number,z:number) {
    pillars.add(x,-1.8,z,.39,4.4,.39,0x493546);
    pillars.add(x,.47,z,.53,.32,.53,0x9a5b2b);
    pillars.add(x,.68,z,.46,.2,.46,0x33212b);
    torches.push(new T.Vector3(x,.85,z));
    flame.add(x,1.03,z,.36,.77,.36,0xff671c);
    flame.add(x,1.11,z+.08,.23,.6,.24,0xffed83);
  }
  for(const [nx,nz] of layout.directions) {
    const a=Math.atan2(nx,nz);
    platform(nx*layout.radius,nz*layout.radius,2.58);
    for(const side of [-1,1]){
      const u=nz*side,v=-nx*side;
      const at=(t:number,l:number)=>[nx*t+u*l,nz*t+v*l];
      const [x,z]=at(5.5,1.03);
      blocks.add(x,-.33,z,.28,.43,4.85,0x392234,a);
      for(const t of [3.73,7.08]){
        const [px,pz]=at(t,1.27);
        blocks.add(px,.15,pz,.34,1.08,.34,0x613524,a);
        blocks.add(px,.62,pz,.39,.15,.39,0xbc853e,a);
        blocks.add(px,.79,pz,.22,.17,.22,0xf0bd62,a+Math.PI/4);
      }
      for(let j=0;j<15;j++){
        const [px,pz]=at(3.9+j*.215,1.27);
        chains.add(px,.2+.32*((j-7)/7)**2,pz,1,1,1,0xcd9952,a+Math.PI/2,j%2?.32:1.23);
      }
      const [tx,tz]=at(10.45,2.52);
      brazier(tx,tz);
    }
    for(let j=0;j<11;j++){
      const t=3.51+j*.35;
      blocks.add(nx*t,-.123,nz*t,2.54+rand()*.19,.24,.326,[0x935738,0x78402b,0x855333][j%3],a);
      for(const side of [-1,1]){
        trim.add(nx*t+nz*side*1.07,.01,nz*t-nx*side*1.07,.078,.02,.078,0xd59a55,a);
      }
    }
  }
  for(let i=0;i<24;i++){
    const a=i*Math.PI/12,r=15.6;
    const x=r*Math.sin(a),z=r*Math.cos(a);
    pillars.add(x,-5,z,1.02,8,1.02,0x372b40);
    pillars.add(x,-1.06,z,1.27,.56,1.27,0x5a4354);
    blocks.add(x,-2.94,z,4.21,3.1,1.27,0x392d42,a);
    if(i%2) brazier(x,z);
  }
  for (const group of [blocks,pillars,rocks,chains,trim]) group.finish();
  const flames=flame.finish();
  const halo=paint(ctx,64,g=>{
    const grad=g.createRadialGradient(32,32,1,32,32,32);
    grad.addColorStop(0,'#ffd277cf');grad.addColorStop(.32,'#ff6a2090');grad.addColorStop(1,'#ff310000');
    g.fillStyle=grad;g.fillRect(0,0,64,64);
  });
  const glow=new T.SpriteMaterial({map:halo,blending:T.AdditiveBlending,transparent:true,depthWrite:false,fog:false});
  for(const p of torches){
    const fire=new T.Sprite(glow);
    fire.scale.setScalar(3.8);fire.position.copy(p);fire.position.y+=.67;root.add(fire);
  }
  ctx.onDispose(()=>glow.dispose());
  return (time:number)=>{
    torches.forEach((p,i)=>{
      const f=.16*Math.sin(time*8+i*2)+.09*Math.cos(time*16+i);
      temp.position.set(p.x,1.19+f*.45,p.z+.074);
      temp.scale.set(.22,.65+f,.23);temp.rotation.set(f,0,f*.72);temp.updateMatrix();
      flames.setMatrixAt(i*2+1,temp.matrix);
    });
    flames.instanceMatrix.needsUpdate=true;
  };
}
