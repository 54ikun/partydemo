import * as THREE from 'three';
import type { CapeId, PartyLook } from '../../ds/lobby-rules.mjs';
import { attachCharacterGlb, CHARACTER_HEIGHT, isCharacterColorTintEnabled } from './assetSlots';
import type { CharacterMotion } from './characterMotions';

export interface CharacterRig {
  readonly ready: Promise<void>;
  root: THREE.Group;
  setCactusVisible(visible: boolean): void;
  setNukeState(active: boolean): void;
  setHighlight(active: boolean, targeted?: boolean): void;
  setCharacterColor(color: number, tintEnabled: boolean): void;
  readonly diceJumpExitTime: number;
    /** walk/run share the jog when available; walkRate is visible speed / 2.55. */
  updateMotion(time: number, state: CharacterMotion, hitFlash?: number, walkRate?: number, restartJump?: boolean, fallBlend?: number): 'diceImpact' | undefined;
  dispose(): void;
}

/** The same skinned model and accessories are used in the lobby and the match. */
export function createLobbyCharacter(color: number, look: PartyLook): CharacterRig {
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  const accessories = new THREE.Group();
  const hatAnchor = new THREE.Group();
  const capeAnchor = new THREE.Group();
  const cape = new THREE.Group();
  root.add(bodyPivot);
  bodyPivot.add(accessories);
  accessories.add(hatAnchor, capeAnchor);
  capeAnchor.add(cape);
  capeAnchor.position.set(0, .20, -.035);
  hatAnchor.position.y = CHARACTER_HEIGHT - .36;
  accessories.visible = false;

  const materials = new Set<THREE.Material>();
  const geometries = new Set<THREE.BufferGeometry>();
  const mesh = (parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number) => {
    const part = new THREE.Mesh(geometry, material);
    part.position.set(x, y, z);
    part.castShadow = true;
    part.receiveShadow = true;
    parent.add(part);
    return part;
  };
  const hatMaterial = (color: number) => new THREE.MeshStandardMaterial({ color, roughness: .84, flatShading: true });
  if (look.hat === 1) {
    mesh(hatAnchor, new THREE.CylinderGeometry(.22, .38, .07, 6), hatMaterial(0x1d2439), 0, .34, 0);
    mesh(hatAnchor, new THREE.CylinderGeometry(.16, .22, .16, 5), hatMaterial(new THREE.Color(color).multiplyScalar(.57).getHex()), 0, .44, 0);
  }
  if (look.hat === 2) {
    const gold = hatMaterial(0xffd884);
    mesh(hatAnchor, new THREE.CylinderGeometry(.27, .23, .10, 6), gold, 0, .375, 0);
    for (let i = 0; i < 5; i++) {
      const angle = i * Math.PI * 2 / 5;
      mesh(hatAnchor, new THREE.ConeGeometry(.078, .17, 4), gold, .19 * Math.cos(angle), .49, .19 * Math.sin(angle));
    }
  }
  if (look.hat === 3) {
    mesh(hatAnchor, new THREE.CylinderGeometry(.23, .275, .085, 7), hatMaterial(new THREE.Color(color).multiplyScalar(.57).getHex()), 0, .32, 0);
  }
  if (look.cape !== 'none') addCape(cape, look.cape);

  const cactusShell = mesh(bodyPivot, new THREE.CylinderGeometry(.42, .35, 1.17, 7),
    new THREE.MeshStandardMaterial({ color: 0x3b9a65, wireframe: true }), 0, .82, 0);
  const nukeAura = mesh(root, new THREE.TorusGeometry(.56, .024, 4, 12),
    new THREE.MeshBasicMaterial({ color: 0x81ff72 }), 0, .14, 0);
  const selectionRing = mesh(root, new THREE.RingGeometry(.56, .70, 48),
    new THREE.MeshBasicMaterial({ color: 0xffcf62, side: THREE.DoubleSide, toneMapped:false }), 0, .08, 0);
  selectionRing.castShadow = false;
  cactusShell.visible = nukeAura.visible = selectionRing.visible = false;
  nukeAura.rotation.x = selectionRing.rotation.x = -Math.PI / 2;

  // Collect only locally owned meshes before the GLB joins the rig.
  root.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return;
    geometries.add(node.geometry);
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) materials.add(material);
  });
  const glb = attachCharacterGlb(look.model, bodyPivot, isCharacterColorTintEnabled() ? color : null, (model) => {
    model.getObjectByName('Head')?.attach(hatAnchor);
    model.getObjectByName('Chest')?.attach(capeAnchor);
    accessories.visible = true;
  });
  let lastTime: number | undefined;
  return {
    ready: glb.ready,
    get diceJumpExitTime() { return glb.diceJumpExitTime; },
    root,
    setCactusVisible(visible) { cactusShell.visible = visible; },
    setNukeState(active) { nukeAura.visible = active; },
    setHighlight(active, targeted = false) {
      selectionRing.visible = active;
      selectionRing.scale.setScalar(targeted ? 1.32 : 1);
      (selectionRing.material as THREE.MeshBasicMaterial).color.setHex(targeted ? 0x30ffef : 0xffcf62);
    },
    setCharacterColor(nextColor, tintEnabled) {
      glb.setTintColor(tintEnabled ? nextColor : null);
    },
    updateMotion(time, state, flash = 0, walkRate = 1, restartJump = false, fallBlend = .15) {
      const dt = lastTime === undefined ? .016 : THREE.MathUtils.clamp(time - lastTime, .001, .05);
      lastTime = time;
      bodyPivot.rotation.x = -flash * .26;
      const moving = state === 'walk' || state === 'run';
      cape.rotation.x = Math.sin(time * 5) * .04 + (moving ? .12 : 0);
      return glb.update(dt, state, walkRate, restartJump, fallBlend);
    },
    dispose() {
      accessories.add(hatAnchor, capeAnchor);
      glb.dispose();
      geometries.forEach(geometry => geometry.dispose());
      materials.forEach(material => material.dispose());
    },
  };
}

/** Back attachment. The sample styles use the same shoulder anchor and silhouette. */
function addCape(anchor: THREE.Group, id: Exclude<CapeId,'none'>): void {
  anchor.position.set(0,.9,-.46);
  anchor.scale.setScalar(.78);
  const crimson = id === 'crimson';
  const base = crimson ? 0xbb2746 : 0x4351bf;
  const accent = crimson ? 0xffcf77 : 0x91edff;
  const hem = [new THREE.Vector3(-.40,-1.00,-.27), new THREE.Vector3(-.20,-1.06,-.33), new THREE.Vector3(0,-1.02,-.39), new THREE.Vector3(.21,-1.05,-.34), new THREE.Vector3(.40,-.98,-.26)];
  const shoulders = [-.27,-.14,0,.14,.27].map((x,i)=>new THREE.Vector3(x,-Math.abs(i-2)*.026,-.065-Math.sin(i*Math.PI/4)*.035));
  const clothMat = new THREE.MeshStandardMaterial({color:0xffffff,vertexColors:true,roughness:.86,side:THREE.DoubleSide});
  const color = new THREE.Color();
  const pos:number[] = [], colors:number[] = [];
  function tri(a:THREE.Vector3,b:THREE.Vector3,c:THREE.Vector3,tint:number, shade=1):void {
    color.setHex(tint).multiplyScalar(shade);
    for(const v of [a,b,c]) {pos.push(v.x,v.y,v.z);colors.push(color.r,color.g,color.b);}
  }
  for (let i=0;i<4;i+=1) {
    const t=shoulders[i], n=shoulders[i+1], a=hem[i], b=hem[i+1];
    const edgeA=a.clone().lerp(t,.045),edgeB=b.clone().lerp(n,.045);
    tri(t,n,edgeA,base,[.67,1.1,.77,1.12][i]);
    tri(n,edgeB,edgeA,base,[.81,1.02,.65,.95][i]);
    tri(edgeA,edgeB,a,accent,.85); tri(edgeB,b,a,accent,1);
  }
  const clothGeo=new THREE.BufferGeometry();
  clothGeo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  clothGeo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  clothGeo.computeVertexNormals();
  const cloth=new THREE.Mesh(clothGeo,clothMat); cloth.castShadow=true; anchor.add(cloth);

  const emblem=new THREE.Shape();
  for(let i=0;i<8;i++){const t=Math.PI/2+i*Math.PI/4,r=i%2===0?.16:.05,x=Math.cos(t)*r,y=Math.sin(t)*r;if(i===0)emblem.moveTo(x,y);else emblem.lineTo(x,y);}
  emblem.closePath();
  const sign=new THREE.Mesh(new THREE.ShapeGeometry(emblem),new THREE.MeshStandardMaterial({color:accent,metalness:.12,roughness:.47,side:THREE.DoubleSide}));
  sign.position.set(0,-.46,-.267);sign.rotation.x=.29;anchor.add(sign);
  const clasp=new THREE.Mesh(new THREE.CylinderGeometry(.036,.036,.029,8),new THREE.MeshStandardMaterial({color:accent,roughness:.48}));
  clasp.rotation.x=Math.PI/2;clasp.position.set(.18,-.04,.32);anchor.add(clasp);
  const otherClasp=new THREE.Mesh(clasp.geometry,clasp.material);otherClasp.rotation.copy(clasp.rotation);otherClasp.position.copy(clasp.position);otherClasp.position.x*=-1;anchor.add(otherClasp);
}
