import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { loadModel } from '../infrastructure/assets/loadModel';
import { ITEMS_CATALOG } from './config';
import type { ItemId } from './types';

export type BoardEffectTask = (dt: number) => boolean;
const WARP_SECONDS = .88;
const IMPACT_TIME: Partial<Record<ItemId, number>> = {
  boxing_glove: .76, wrecking_ball: .78, giga_laser: .4, nuke_barrel: .94, key_magnet: .5,
};

const models = new Map<ItemId,GLTF>();
export async function preloadItems(signal: AbortSignal) {
  await Promise.all((Object.keys(ITEMS_CATALOG) as ItemId[]).map(async id => {
    if (models.has(id)) return;
    const gltf = await loadModel(`${import.meta.env.BASE_URL}assets/items/${id}.glb`, signal);
    if (!gltf.animations[0]) throw new Error(`道具缺少动画：${id}`);
    models.set(id, gltf);
  }));
}

interface Effect { root: THREE.Object3D; elapsed: number; duration: number; sample(t: number): void; dispose(): void }
export class BoardEffects {
  private readonly active = new Set<Effect>();
  constructor(private readonly getGroup: () => THREE.Group) {}

  private animate(root: THREE.Object3D, duration: number, sample: Effect['sample'], dispose = () => {}) {
    this.getGroup().add(root);
    this.active.add({root,duration,elapsed:0,sample,dispose});
    sample(0);
  }
  private remove(fx: Effect) {
    this.active.delete(fx);
    fx.root.removeFromParent();
    fx.dispose();
  }
  public clear() { for (const fx of this.active) this.remove(fx); }
  public update(dt: number) {
    for (const fx of this.active) {
      fx.elapsed += dt;
      fx.sample(Math.min(1,fx.elapsed/fx.duration));
      if (fx.elapsed >= fx.duration) this.remove(fx);
    }
  }
  public spawnRingBurst(pos: THREE.Vector3, color: number) {
    const mesh = new THREE.Mesh(new THREE.RingGeometry(.25,.52,32),
      new THREE.MeshBasicMaterial({color,side:THREE.DoubleSide,transparent:true,depthWrite:false}));
    mesh.rotation.x = -Math.PI/2;
    mesh.position.copy(pos).y += .14;
    this.animate(mesh,.45,t=>{
      mesh.scale.setScalar(1+t*3.4);
      mesh.material.opacity = 1-t;
    },()=>{mesh.geometry.dispose();mesh.material.dispose()});
  }
  private charm(id: ItemId, duration: number, sample: (node: THREE.Group,t:number)=>void) {
    const model = models.get(id);
    if (!model) return;
    const root = new THREE.Group(), clone = model.scene.clone();
    root.add(clone);
    const mixer = new THREE.AnimationMixer(clone);
    const clip = model.animations[0];
    const action = mixer.clipAction(clip).setLoop(THREE.LoopOnce,1).play();
    action.clampWhenFinished = true;
    this.animate(root,duration,t=>{
      mixer.setTime(t*clip.duration);
      sample(root,t);
    },()=>{mixer.stopAllAction();mixer.uncacheRoot(clone)});
  }
  public pickup(id: ItemId, pos: THREE.Vector3) {
    this.charm(id,.82,(node,t)=>{
      node.position.copy(pos).y += 1.5 + 1.4*t;
      node.rotation.y = (t-.5)*1.4;
      node.scale.setScalar(.83);
    });
  }
  public warp(from: THREE.Vector3, to: THREE.Vector3) {
    for (const pos of [from,to]) {
      this.spawnRingBurst(pos,0x35ebff);
      this.charm('swap_portal',WARP_SECONDS,(node,t)=>{
        node.position.copy(pos).y += .18 + t*1.65;
        node.rotation.set(-Math.PI/2,0,t*Math.PI*2);
        node.scale.setScalar(1.65);
      });
    }
  }
  public use(id: ItemId, from: THREE.Vector3, to: THREE.Vector3, route: THREE.Vector3[] = []) {
    if (id === 'swap_portal') { this.warp(from,to); return WARP_SECONDS; }
    if (id === 'rocket_skewer') {
      const path=[from,...route];
      const duration = Math.max(.45,route.length*.14);
      this.charm(id,duration,(node,t)=>{
        const cursor=t*route.length, i=Math.min(Math.floor(cursor),route.length-1);
        node.position.copy(from);
        if (i>=0) {
          node.position.lerpVectors(path[i],path[i+1],cursor-i);
          node.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),path[i+1].clone().sub(path[i]).normalize());
        }
        node.position.y += .7 + .25*Math.sin(cursor*Math.PI);
      });
      return duration;
    }
    if (id === 'giga_laser') {
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(.11,.29,6,16),new THREE.MeshBasicMaterial({color:0xff3981,transparent:true}));
      beam.position.copy(to).y += 3;
      this.animate(beam,1,t=>{
        beam.material.opacity = t < .37 ? 0 : Math.sin((t-.37)/.63*Math.PI);
        beam.scale.x=beam.scale.z=1+Math.sin(t*22)*.28;
      },()=>{beam.geometry.dispose();beam.material.dispose()});
    }
    const duration = 1;
    this.charm(id,duration,(node,t)=>{
      const arc = Math.sin(t*Math.PI);
      node.position.copy(from);
      node.rotation.x = -.42;
      switch(id) {
        case 'boxing_glove':
          node.position.lerp(to, Math.min(1,t*t*1.7)).y += 1+arc*1.45;
          node.rotation.z = -Math.PI*.46*t; break;
        case 'wrecking_ball':
          node.position.copy(to).y += .64 + 5*(1-Math.min(1,t*t*1.6));
          node.rotation.z = t*4; break;
        case 'giga_laser':
          node.position.copy(to).y += 3.6 + .4*arc;
          node.rotation.y = t*5; break;
        case 'nuke_barrel':
          node.position.lerp(to,t).y += 1+arc*3;
          node.rotation.z = t*Math.PI*2; break;
        case 'key_magnet':
          node.position.lerp(to,arc).y += 2.05+arc*.6;
          node.rotation.z = -.6*Math.sin(t*Math.PI*2); break;
        case 'cactus_disguise':
          node.position.y += 2.7-1.95*t;
          node.rotation.y = t*Math.PI*2; break;
        case 'spring_boots':
          node.position.y += 1.4+Math.abs(Math.sin(t*Math.PI*2))*1.2; break;
        case 'star_pouch':
          node.position.y += 2.25+arc*.54;
          node.rotation.z = .35*Math.sin(t*18); break;
        case 'health_kit':
          node.position.y += 1.55+1.25*t;
          node.rotation.y = (t-.5)*1.9; break;
      }
    });
    this.spawnRingBurst(to,new THREE.Color(ITEMS_CATALOG[id].accentColor).getHex());
    return duration;
  }
  public impactTime(id: ItemId) { return IMPACT_TIME[id] ?? 0; }
}
