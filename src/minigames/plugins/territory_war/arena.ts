import * as T from 'three';
import type { MinigamePresentationContext } from '../../sdk';
import field from './field.json';

const {columns,rows,size}=field;
const width=columns*size, depth=rows*size;
const dark=0x132235, steel=0x475b70, light=0x98b8cb, mint=0x51ffeb, gold=0xffb325;

function paint(ctx:MinigamePresentationContext, resolution:number, draw:(g:CanvasRenderingContext2D)=>void) {
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=resolution;
  draw(canvas.getContext('2d')!);
  const texture=new T.CanvasTexture(canvas);
  texture.colorSpace=T.SRGBColorSpace;
  texture.anisotropy=4;
  ctx.onDispose(()=>texture.dispose());
  return texture;
}

function circuitDeck(ctx:MinigamePresentationContext) {
  const map=paint(ctx,2048,g=>{
    g.translate(1024,1024);
    g.scale(32,32);
    g.fillStyle='#101c2b';
    g.fillRect(-32,-32,64,64);
    for(let x=-32;x<32;x+=4) for(let z=-32;z<32;z+=4){
      g.fillStyle=(x+z)%8 ? '#233c4d' : '#203749';
      g.beginPath();g.roundRect(x+.04,z+.04,3.92,3.92,.19);g.fill();
      g.strokeStyle='#345063';g.lineWidth=.038;
      g.strokeRect(x+.22,z+.22,3.56,3.56);
      for(let i=0;i<4;i++){
        g.fillStyle='#0c1927';
        g.fillRect(x+.45+i*.21,z+.46,.1,.57);
        g.fillRect(x+2.82+i*.21,z+3.08,.1,.49);
      }
    }
    for(const sx of [-1,1])for(const sz of [-1,1]){
      g.save();g.scale(sx,sz);
      for(let i=0;i<5;i++){
        g.strokeStyle=i===2?'#53e6d9':'#24798c';g.lineWidth=i===2?.065:.088;
        g.beginPath();g.moveTo(3,7+i*.27);g.lineTo(11+i*.42,7+i*.27);
        g.lineTo(14+i*.42,10+i*.27);g.lineTo(24,10+i*.27);g.stroke();
        g.beginPath();g.moveTo(13,3+i*.3);g.lineTo(16+i*.38,3+i*.3);
        g.lineTo(18+i*.38,5+i*.3);g.lineTo(24,5+i*.3);g.stroke();
        g.fillStyle='#71f9ed';
        g.fillRect(19+i*.31,5+i*.3-.1,.2,.2);
      }
      for(let i=0;i<9;i++){
        g.fillStyle=i%3?'#398393':'#63dfcc';
        g.fillRect(16.45+i*.36,.12,.17,1.27);
      }
      g.restore();
    }
    for(const sign of [-1,1]){
      const glow=g.createLinearGradient(0,sign*6.1,0,sign*11.4);
      glow.addColorStop(0,'#19d8e695');glow.addColorStop(1,'#0392ad00');
      g.fillStyle=glow;
      g.fillRect(-15,sign*6.1,30,sign*5.3);
    }
  });
  map.wrapS=map.wrapT=T.MirroredRepeatWrapping;
  map.repeat.set(2,2);
  map.offset.set(-.5,-.5);
  const deck=new T.Mesh(new T.PlaneGeometry(128,128),new T.MeshBasicMaterial({map,toneMapped:false,fog:false}));
  deck.rotation.x=-Math.PI/2;
  deck.position.y=-1.45;
  ctx.root.add(deck);
}

// Batch the four corner locks, recessed power rails and luminous edge strips by material.
export function mountArena(ctx:MinigamePresentationContext) {
  circuitDeck(ctx);
  type Piece={matrix:T.Matrix4;color:number};
  const panels:Piece[]=[], lights:Piece[]=[], drums:Piece[]=[];
  const temp=new T.Object3D();
  function put(parts:Piece[],color:number,x:number,y:number,z:number,w:number,h:number,d:number,angle=0) {
    temp.position.set(x,y,z);
    temp.rotation.set(0,angle,0);
    temp.scale.set(w,h,d);
    temp.updateMatrix();
    parts.push({matrix:temp.matrix.clone(),color});
  }
  const xEdge=width/2,zEdge=depth/2;
  put(panels,dark,0,-.64,0,width+1.54,1.02,depth+1.54);
  put(lights,0x223443,0,-.07,0,width+.1,.12,depth+.1);
  for(const s of [-1,1]){
    for(const side of [true,false]){
      const edge=side?xEdge:zEdge, length=side?depth:width;
      const rail=(parts:Piece[],color:number,along:number,out:number,y:number,w:number,h:number,d:number,angle=0)=>{
        put(parts,color,side?s*(edge+out):along,y,side?along:s*(edge+out),w,h,d,(side?Math.PI/2:0)+angle);
      };
      rail(panels,steel,0,.45,-.18,length,.53,.81);
      rail(lights,mint,0,.115,.065,length,.036,.091);
      rail(panels,dark,0,.44,.092,length,.048,.43);
      rail(lights,0x15d6d3,0,.85,-.34,length,.115,.048);
      const segments=side?4:8;
      for(let i=0;i<segments;i++){
        const c=length*((i+.5)/segments-.5);
        const w=length/segments;
        rail(panels,light,c,.46,.115,w-.09,.088,.48);
        rail(panels,dark,c,.45,.168,w-.46,.045,.25);
        if(i%3===0 || i===segments-1){
          for(let j=-4;j<=4;j++)rail(lights,gold,c+j*.275,.45,.194,.15,.02,.24,.54);
        } else {
          rail(lights,0xbefff5,c,.45,.2,w-.88,.036,.105);
        }
      }
    }
    for(const t of [-1,1]){
      const x=s*(xEdge+.4),z=t*(zEdge+.4);
      put(panels,dark,x,-.15,z,1.31,.84,1.31);
      put(panels,light,x,.26,z,1.2,.17,1.2);
      put(drums,dark,x,.4,z,.99,.14,.99,Math.PI/8);
      put(drums,0x2bc0cc,x,.5,z,.77,.1,.77,Math.PI/8);
      put(lights,mint,x,.57,z,.42,.035,.42,Math.PI/4);
      for(const u of [-1,1])put(panels,gold,x+u*.51,.408,z,.12,.13,.62);
    }
    for(const t of [-1,1]){
      const x=s*(xEdge+1.2), z=t*3.92;
      put(panels,dark,x,-.59,z,1.26,1.2,3.68);
      put(panels,steel,x,.016,z,1.16,.14,3.5);
      put(panels,dark,x,.12,z,.96,.09,3.15);
      for(let k=-4;k<=4;k++){
        put(panels,0x385364,x,.18,z+k*.32,.85,.1,.21);
        put(lights,k<3?mint:0x488193,x+s*.05,.242,z+k*.32,.58,.035,.108);
      }
    }
    for(const k of [-1,1]){
      const x=k*6.6,z=s*(zEdge+1.03);
      put(panels,dark,x,-.5,z,4.95,.9,.52);
      put(lights,gold,x,-.03,z,4.28,.1,.15);
    }
  }
  function batch(parts:Piece[],geo:T.BufferGeometry,mat:T.Material) {
    const mesh=new T.InstancedMesh(geo,mat,parts.length);
    const color=new T.Color();
    parts.forEach(({matrix,color:c},i)=>{mesh.setMatrixAt(i,matrix);mesh.setColorAt(i,color.setHex(c));});
    ctx.root.add(mesh);
    ctx.onDispose(()=>mesh.dispose());
  }
  const metal=new T.MeshStandardMaterial({roughness:.58,metalness:.19,flatShading:true});
  const cube=new T.BoxGeometry();
  batch(panels,cube,metal);
  batch(drums,new T.CylinderGeometry(.5,.5,1,8),metal);
  batch(lights,cube,new T.MeshBasicMaterial({toneMapped:false,fog:false}));
}

export function paintGrid(ctx:MinigamePresentationContext, colors:T.Color[]) {
  const map=paint(ctx,128,g=>{
    g.fillStyle='#b5c1cb';g.fillRect(0,0,128,128);
    g.fillStyle='#fff';g.fillRect(0,0,128,123);
    const face=g.createLinearGradient(0,0,15,120);
    face.addColorStop(0,'#ffffff');face.addColorStop(1,'#e9eef4');
    g.fillStyle=face;g.fillRect(3,5,122,116);
    g.fillStyle='#cbd2d8';
    for(const x of [8,116])for(const y of [8,113])g.fillRect(x,y,4,4);
  });
  const total=columns*rows;
  const tiles=new T.InstancedMesh(new T.PlaneGeometry(size-.052,size-.052),
    new T.MeshBasicMaterial({map,toneMapped:false,fog:false}),total);
  const neutral=new T.Color(0xdce1e6), white=new T.Color(0xffffff), tint=new T.Color();
  const pose=new T.Matrix4();
  const last=new Int8Array(total).fill(-1);
  const since=new Float32Array(total).fill(-1);
  for(let i=0;i<total;i++){
    pose.makeRotationX(-Math.PI/2);
    pose.setPosition((i%columns-(columns-1)/2)*size,0,(Math.floor(i/columns)-(rows-1)/2)*size);
    tiles.setMatrixAt(i,pose);
    tiles.setColorAt(i,neutral);
  }
  tiles.instanceColor!.setUsage(T.DynamicDrawUsage);
  ctx.root.add(tiles);
  ctx.onDispose(()=>tiles.dispose());
  return (owners:readonly number[], time:number) => {
    let changed=false;
    for(let i=0;i<total;i++){
      const owner=owners[i];
      if (last[i]!==owner) {
        last[i]=owner;
        since[i]=time;
      }
      if (since[i]<0) continue;
      const flash=Math.max(0,1-(time-since[i])/.2);
      tint.copy(owner<0?neutral:colors[owner]).lerp(white,.29*flash*flash);
      tiles.setColorAt(i,tint);
      if (!flash) since[i]=-1;
      changed=true;
    }
    if (changed) tiles.instanceColor!.needsUpdate=true;
  };
}
