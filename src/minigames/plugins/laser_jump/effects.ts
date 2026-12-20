import * as T from 'three';
import type { MinigamePresentationContext } from '../../sdk';
import spec from './arena.json';

export type Beam = {id:number; nx:number; nz:number; offset:number; fire:number; color:number};
const flat=(color:number)=>new T.MeshBasicMaterial({color,toneMapped:false,fog:false});

function part(parent:T.Object3D,geometry:T.BufferGeometry,material:T.MeshBasicMaterial,x=0,y=0,z=0) {
  const mesh=new T.Mesh(geometry,material);
  mesh.position.set(x,y,z);
  parent.add(mesh);
  return mesh;
}

export function lightStrip(ctx:MinigamePresentationContext){
  const canvas=document.createElement('canvas');
  canvas.width=4;canvas.height=128;
  const g=canvas.getContext('2d')!;
  const paint=g.createLinearGradient(0,0,0,128);
  for(const [position,opacity] of [[0,0],[.3,.16],[.46,.62],[.5,.95],[.54,.62],[.7,.16],[1,0]]){
    paint.addColorStop(position,'rgba(255,255,255,'+opacity+')');
  }
  g.fillStyle=paint;g.fillRect(0,0,4,128);
  const texture=new T.CanvasTexture(canvas);
  ctx.onDispose(()=>texture.dispose());
  return texture;
}

export function emitter(root:T.Group,map:T.Texture) {
  const mount=new T.Group(),line=new T.Group(),preview=new T.Group();
  root.add(mount);mount.add(line,preview);
  const neon=flat(0xffffff), white=flat(0xfffaff), steel=flat(0x0b1120);
  const glow=neon.clone();
  glow.map=map;glow.blending=T.AdditiveBlending;
  glow.transparent=true;glow.depthWrite=false;
  const bar=new T.BoxGeometry();
  const flash=part(line,bar,neon);
  flash.scale.set(1,2*spec.beamRadius,2*spec.beamRadius);
  const core=part(line,bar,white,0,.065,.029);
  core.scale.set(1,.059,.071);
  const haze=part(line,new T.PlaneGeometry(1,1.15),glow,0,.095,.04);
  haze.rotation.x=-Math.PI/2;
  const reflection=glow.clone();
  reflection.opacity=.47;
  part(line,new T.PlaneGeometry(1,1.9),reflection,0,-spec.beamHeight+.027).rotation.x=-Math.PI/2;
  const cap=new T.CylinderGeometry(.34,.34,.76,12);
  const lens=new T.CylinderGeometry(.275,.275,.12,12);
  const tips=[-1,1].map(()=>{
    const motor=new T.Group();
    mount.add(motor);
    part(motor,cap,steel);
    part(motor,lens,neon,0,.42);
    part(motor,lens,white,0,.49).scale.set(.52,.45,.52);
    part(motor,new T.CylinderGeometry(.358,.358,.33,12),neon);
    return motor;
  });
  const arrows=Array.from({length:3},(_,i)=>{
    const mark=new T.Group();
    mark.position.set(0,-spec.beamHeight+.045,1.03+i*.54);
    preview.add(mark);
    for(const side of [-1,1]){
      const ray=part(mark,bar,neon,side*.235,0,0);
      ray.scale.set(.62,.035,.117);
      ray.rotation.y=side*.57;
    }
    return mark;
  });
  let previous=-1;
  return (b:Beam|undefined,tick:number,blend:number) => {
    mount.visible=!!b;
    if (!b) return;
    const warning=tick<b.fire;
    if (b.id!==previous){
      previous=b.id;
      blend=1;
      neon.color.set(spec.colors[b.color]);
      glow.color.copy(neon.color);
      reflection.color.copy(neon.color);
    }
    // Local X is tangent to the wall; local Z is the sweep direction.
    const offset=T.MathUtils.lerp(mount.position.x*b.nx+mount.position.z*b.nz,b.offset,blend);
    mount.position.set(b.nx*offset,spec.beamHeight,b.nz*offset);
    mount.rotation.y=Math.atan2(b.nx,b.nz);
    const half=Math.sqrt(Math.max(0,spec.radius**2-offset**2));
    const pulse=.99+.15*Math.cos((b.fire-tick)*.37);
    line.visible=!warning && half>.001;
    line.scale.x=2*half;
    tips[0].position.x=-half;
    tips[1].position.x=half;
    tips[1].visible=half>.04;
    tips[0].scale.setScalar(warning?pulse:1);
    preview.visible=warning;
    if (warning) arrows.forEach((a,i)=>a.scale.setScalar(.82+.21*Math.cos((b.fire-tick)*.33+i*1.5)));
  };
}

export function playerFx(root:T.Group,local:boolean,color:number) {
  const pad=new T.Group(), burst=new T.Group();
  root.add(pad,burst);
  const shade=flat(0x000511);
  shade.transparent=true;shade.opacity=.55;shade.depthWrite=false;
  const shadow=part(pad,new T.CircleGeometry(.62,24),shade,0,.026);
  shadow.rotation.x=-Math.PI/2;
  const accent=flat(local?0xffec49:color);
  part(pad,new T.RingGeometry(.565,local?.73:.645,40),accent,0,.041).rotation.x=-Math.PI/2;
  const arrow=new T.Group();
  if(local){
    root.add(arrow);
    arrow.rotation.x=-Math.atan2(26,17);
    const shape=new T.CircleGeometry(.42,3,Math.PI*1.5);
    part(arrow,shape,flat(0x071120));
    part(arrow,shape,accent,0,0,.02).scale.setScalar(.77);
  }
  const sparks=flat(0xffffff), geometry=new T.OctahedronGeometry(.17);
  const bits=Array.from({length:10},()=>part(burst,geometry,sparks));
  const ripple=part(burst,new T.TorusGeometry(.83,.042,6,36),sparks);
  ripple.rotation.x=-Math.PI/2;
  return (pos:T.Vector3,alive:boolean,age:number,hitColor?:number) => {
    pad.visible=arrow.visible=alive;
    pad.position.set(pos.x,0,pos.z);
    shadow.scale.setScalar(1-pos.y*.21);
    arrow.position.set(pos.x,pos.y+2.52,pos.z-.22);
    burst.visible=!alive && age>=0 && age<.4;
    if(!burst.visible)return;
    const f=age/.4;
    burst.position.copy(pos);burst.position.y+=.48;
    sparks.color.set(f<.23?'#ffffff':spec.colors[hitColor??0]);
    ripple.scale.setScalar(.41+f*1.68);
    ripple.visible=f<.72;
    bits.forEach((mesh,i)=>{
      const a=i*2.4,r=.39+f*(1.14+.25*(i%3));
      mesh.position.set(r*Math.cos(a),f*(1.1+i%3)-1.42*f*f,r*Math.sin(a));
      mesh.scale.set(1-f,2*(1-f),1-f);
      mesh.rotation.z=a+f*4;
    });
  };
}
