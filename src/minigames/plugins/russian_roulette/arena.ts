import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { MinigamePresentationContext } from '../../sdk';
import spec from './arena.json' with { type: 'json' };
import url from './wheel.glb?url';

const solid = (color: number) => new T.MeshBasicMaterial({color, fog: false, toneMapped: false});
export function ring(inner: number, outer: number, color: number) {
  const mesh = new T.Mesh(new T.RingGeometry(inner, outer, 64), solid(color));
  mesh.rotation.x = -Math.PI/2;
  return mesh;
}

function paint(ctx: MinigamePresentationContext, w: number, h: number) {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const pen = canvas.getContext('2d')!;
  pen.textAlign = 'center'; pen.textBaseline = 'middle';
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  ctx.onDispose(() => map.dispose());
  return {pen,map};
}

export function prompt(ctx: MinigamePresentationContext) {
  const {pen,map} = paint(ctx, 768, 108);
  pen.scale(.75,.75);
  const sign = new T.Mesh(new T.PlaneGeometry(1,1),new T.MeshBasicMaterial({
    map, transparent: true, toneMapped: false, fog: false, depthWrite: false, depthTest: false,
  }));
  sign.renderOrder = 100;
  sign.visible = false;
  ctx.root.add(sign);
  let last = '';
  return {
    sign,
    draw(text: string, danger: boolean) {
      if (text === last) return;
      last = text;
      pen.clearRect(0,0,1024,144);
      pen.font = '900 68px "Microsoft YaHei", sans-serif';
      const half = Math.min(496,pen.measureText(text).width/2+62);
      pen.fillStyle = danger ? '#a41335' : '#21172f';
      pen.strokeStyle = danger ? '#ff9781' : '#ffcb55'; pen.lineWidth = 7;
      pen.beginPath(); pen.roundRect(512-half,9,2*half,125,54); pen.fill(); pen.stroke();
      pen.fillStyle = '#fff7d8'; pen.fillText(text,512,76,880);
      map.needsUpdate = true;
    },
  };
}

export async function mount(ctx: MinigamePresentationContext) {
  const response = await fetch(url,{signal:ctx.signal});
  if (!response.ok) throw Error(`轮盘模型加载失败：${response.status}`);
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const {scene} = await loader.parseAsync(await response.arrayBuffer(),'');
  if (ctx.signal.aborted) {
    const resources = new Set<T.Material|T.BufferGeometry>();
    scene.traverse(o => { if (o instanceof T.Mesh) {resources.add(o.geometry); resources.add(o.material);} });
    resources.forEach(r => r.dispose());
    ctx.signal.throwIfAborted();
  }
  ctx.root.add(scene);
  const gun = scene.getObjectByName('Revolver'), base = scene.getObjectByName('Podium');
  if (!gun || !base) throw Error('轮盘模型缺少枪身或台座');
  scene.traverse(o => {
    if (!(o instanceof T.Mesh)) return;
    o.material.fog = false;
    o.material.side = T.FrontSide;
    o.receiveShadow = true;
    o.castShadow = o === gun || o.name.startsWith('Dice') || o === base;
  });
  const pads = Array.from({length:spec.platforms}, (_, i) => {
    const pad = i ? base.clone(false) : base;
    if (i) scene.add(pad);
    const halo = ring(spec.pad-.17,spec.pad+.015,0xffda46);
    halo.position.y = spec.height+.025;
    const alert = ring(0,spec.pad-.15,0xff1631);
    alert.material.transparent = true;
    alert.material.depthWrite = false;
    alert.position.y = spec.height+.02;
    const {pen,map} = paint(ctx,128,128);
    pen.font = '900 118px Arial'; pen.fillStyle = '#fff2c6';
    pen.fillText(String(i+1),64,72);
    const number = new T.Mesh(new T.PlaneGeometry(.92,.92),new T.MeshBasicMaterial({
      map,transparent:true,depthWrite:false,toneMapped:false,fog:false,
    }));
    number.position.set(0,spec.height-1.65,1.21);
    pad.add(halo,alert,number);
    return {pad,halo,alert};
  });
  const wave = ring(.84,1,0xffe474);
  wave.material.transparent = true;
  wave.material.depthWrite = false;
  const sparks = new T.InstancedMesh(new T.OctahedronGeometry(.16),solid(0xffbd37),24);
  const particle = new T.Object3D();
  sparks.frustumCulled = false;
  ctx.root.add(wave,sparks);
  ctx.onDispose(()=>sparks.dispose());
  const beam = new T.Mesh(new T.BoxGeometry(1,1,1),solid(0xff193f));
  const core = new T.Mesh(new T.BoxGeometry(1,1,1),solid(0xfff4af));
  const flash = new T.Mesh(new T.OctahedronGeometry(1),solid(0xffeb54));
  const target = new T.Group();
  const scope = ring(.86,.95,0xff1439);
  scope.rotation.x = 0;
  target.add(scope);
  for (let i=0; i<4; i++) {
    const a = i*Math.PI/2;
    const bar = new T.Mesh(new T.BoxGeometry(.42,.105,.06),solid(0xff1631));
    bar.position.set(.94*Math.cos(a),.94*Math.sin(a),0);
    bar.rotation.z = a;
    target.add(bar);
  }
  target.traverse(o => {
    if (!(o instanceof T.Mesh)) return;
    o.renderOrder = 30;
    o.material.depthTest = o.material.depthWrite = false;
    o.material.transparent = true;
  });
  ctx.root.add(beam,core,flash,target);
  const pivot = new T.Vector3(0,spec.pivot,0), axis = new T.Vector3();
  return {
    pads,
    blast(x:number,z:number,age:number) {
      const t = age/.72;
      wave.visible = sparks.visible = t >= 0 && t < 1;
      if (!wave.visible) return;
      wave.position.set(x,spec.height+.12,z);
      wave.scale.setScalar(.15+2.7*Math.sqrt(t));
      wave.material.opacity = 1-t;
      sparks.position.set(x,spec.height,z);
      for (let i=0;i<sparks.count;i++) {
        const a = i*2.4, r = (1.3+i%4*.57)*t;
        particle.position.set(r*Math.cos(a),(6+i%7)*t*(1-t)-2*t,r*Math.sin(a));
        particle.rotation.set(t*8,a,t*13);
        particle.scale.set(1-t,2*(1-t),1-t);
        particle.updateMatrix();
        sparks.setMatrixAt(i,particle.matrix);
      }
      sparks.instanceMatrix.needsUpdate = true;
    },
    aim(point: T.Vector3 | null, angle: number, age: number, locked: boolean, fired: boolean) {
      const length = point ? axis.subVectors(point,pivot).length() : 0;
      if (point) axis.normalize();
      else axis.set(Math.cos(angle),0,Math.sin(angle));
      const kick = fired ? Math.max(0,1-age*4) : 0;
      gun.position.copy(pivot).addScaledVector(axis,-kick*.28);
      gun.rotation.set(0,-Math.atan2(axis.z,axis.x),Math.asin(axis.y),'YXZ');
      target.visible = locked;
      beam.visible = core.visible = locked || (fired && age < .14);
      flash.visible = fired && age < .2;
      if (!point) return;
      target.position.copy(point);
      target.rotation.set(-Math.atan2(19,17),0,age*1.6,'XYZ');
      target.scale.setScalar(.95+.07*Math.sin(age*13));
      const muzzle = spec.muzzle-kick*.28;
      flash.position.copy(pivot).addScaledVector(axis,muzzle+.29);
      flash.scale.setScalar(.72*kick);
      for (const line of [beam,core]) {
        line.rotation.copy(gun.rotation);
        line.position.copy(pivot).addScaledVector(axis,(length+muzzle)/2);
        const width = (line===beam ? .095 : .036)*(fired ? 3 : 1);
        line.scale.set(length-muzzle,width,width);
        if (line===core) line.position.y += width;
      }
    },
  };
}
