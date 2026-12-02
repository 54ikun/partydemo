import * as THREE from 'three';
import { COLORS, type PartyLook } from '../../ds/lobby-rules.mjs';
import { isCharacterColorTintEnabled } from './assetSlots';
import { createLobbyCharacter, type CharacterRig } from './lobbyCharacter';

export type CharacterView = 'front' | 'side' | 'back';
const SIZE = { width: 252, height: 336 };
const CACHE_LIMIT = 48;

/** Still images from the real match rig; reuse the game's only WebGL context. */
export class LobbyCharacterImages {
  private readonly cache = new Map<string,string>();
  private readonly pending = new Map<string,Promise<string>>();
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1,1,1,-1,.05,20);
  private readonly canvas = document.createElement('canvas');
  private target: THREE.WebGLRenderTarget | null = null;
  private pixels: Uint8Array | null = null;
  private disposed = false;

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    const key = new THREE.DirectionalLight(0xffebdf,2.0);
    key.position.set(-3,5,4);
    const rim = new THREE.DirectionalLight(0xbecaff,1.65);
    rim.position.set(2,3,-4);
    this.scene.add(new THREE.HemisphereLight(0xf1f4ff,0x77628c,2.05),key,rim);
  }

  public get(look: PartyLook, view: CharacterView): string | Promise<string> {
    const key = [look.model,look.color,look.hat,look.cape,view,isCharacterColorTintEnabled()].join(':');
    const cached = this.cache.get(key);
    if (cached) {
      this.cache.delete(key);
      this.cache.set(key,cached);
      return cached;
    }
    const pending = this.pending.get(key);
    if (pending) return pending;
    const rig = createLobbyCharacter(Number.parseInt(COLORS[look.color].slice(1),16),look);
    const result = rig.ready.then(() => {
      rig.updateMotion(0, 'idle');
      return this.render(rig, view, key);
    }, error => {
      rig.dispose();
      throw error;
    }).finally(() => this.pending.delete(key));
    this.pending.set(key, result);
    return result;
  }

  private render(rig: CharacterRig, view: CharacterView, cacheKey: string): string {
    if (this.disposed) {
      rig.dispose?.();
      return '';
    }
    const {width,height} = SIZE;
    if (!this.target) {
      this.target = new THREE.WebGLRenderTarget(width,height);
      this.target.texture.colorSpace = THREE.SRGBColorSpace;
      this.canvas.width = width;
      this.canvas.height = height;
      this.pixels = new Uint8Array(width*height*4);
    }
    const context = this.canvas.getContext('2d');
    if (!context) {
      rig.dispose?.();
      return '';
    }
    rig.root.rotation.y = {front:-.27,side:-Math.PI/2,back:Math.PI+.32}[view];
    this.scene.add(rig.root);
    const previous = this.renderer.getRenderTarget();
    const previousFace = this.renderer.getActiveCubeFace();
    const previousLevel = this.renderer.getActiveMipmapLevel();
    const previousColor = this.renderer.getClearColor(new THREE.Color());
    const previousAlpha = this.renderer.getClearAlpha();
    try {
      rig.root.updateMatrixWorld(true);
      const bounds = new THREE.Box3();
      rig.root.traverseVisible(node=>{
        if (!(node instanceof THREE.Mesh))return;
        bounds.expandByObject(node, node instanceof THREE.SkinnedMesh);
      });
      const center = bounds.getCenter(new THREE.Vector3());
      const half = Math.max(bounds.max.y-bounds.min.y,(bounds.max.x-bounds.min.x)*height/width)*.56;
      this.camera.left = -half*width/height;
      this.camera.right = half*width/height;
      this.camera.top = half;
      this.camera.bottom = -half;
      this.camera.position.set(center.x,center.y+.3,5);
      this.camera.lookAt(center);
      this.camera.updateProjectionMatrix();

      this.renderer.setRenderTarget(this.target);
      this.renderer.setClearColor(0,0);
      this.renderer.clear();
      this.renderer.render(this.scene,this.camera);
      const pixels = this.pixels!;
      this.renderer.readRenderTargetPixels(this.target,0,0,width,height,pixels);
      const image = context.createImageData(width,height);
      for (let y=0;y<height;y++) {
        const from=(height-1-y)*width*4;
        image.data.set(pixels.subarray(from,from+width*4),y*width*4);
      }
      context.putImageData(image,0,0);
      const src = this.canvas.toDataURL('image/png');
      if (this.cache.size >= CACHE_LIMIT) this.cache.delete(this.cache.keys().next().value!);
      this.cache.set(cacheKey,src);
      return src;
    } finally {
      this.renderer.setRenderTarget(previous,previousFace,previousLevel);
      this.renderer.setClearColor(previousColor,previousAlpha);
      rig.root.removeFromParent();
      rig.dispose?.();
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.target?.dispose();
    this.target = null;
    this.pixels = null;
    this.cache.clear();
  }
}
