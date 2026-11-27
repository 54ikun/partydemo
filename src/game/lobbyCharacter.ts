import * as THREE from 'three';
import type { CapeId, PartyLook } from '../../ds/lobby-rules.mjs';
import type { CharacterRig } from './realisticArt';

// The same faceted rig is used in the lobby preview and the match.
export function createLobbyCharacter(color: number, look: PartyLook): CharacterRig {
  const root = new THREE.Group(), bodyPivot = new THREE.Group(), headGroup = new THREE.Group(), cape = new THREE.Group();
  root.add(bodyPivot); headGroup.position.y=1.38; bodyPivot.add(headGroup,cape);
  if (look.cape && look.cape !== 'none') addCape(cape, look.cape);
  const main = new THREE.MeshStandardMaterial({color,roughness:.78,flatShading:true});
  const dark = new THREE.MeshStandardMaterial({color:new THREE.Color(color).multiplyScalar(.57),roughness:.84,flatShading:true});
  const trim = new THREE.MeshStandardMaterial({color:0xffd884,roughness:.47,flatShading:true});
  const light = new THREE.MeshStandardMaterial({color:0xfff4dc,roughness:.74,flatShading:true});
  const deep = new THREE.MeshStandardMaterial({color:0x1d2439,roughness:.72,flatShading:true});
  const lens = new THREE.MeshStandardMaterial({color:look.goggles===2?0x8f4cb7:0x9de7f1,roughness:.23,flatShading:true});
  const mesh = (parent:THREE.Object3D, geo:THREE.BufferGeometry, mat:THREE.Material, x:number,y:number,z:number) => {
    const m=new THREE.Mesh(geo,mat); m.position.set(x,y,z);m.castShadow=true;m.receiveShadow=true;parent.add(m);return m;
  };
  mesh(bodyPivot,new THREE.CylinderGeometry(.255,.31,.60,5,1),main,0,.91,0).scale.z=.72;
  mesh(bodyPivot,new THREE.CylinderGeometry(.30,.28,.12,5),dark,0,.67,0).scale.z=.78;
  mesh(bodyPivot,new THREE.OctahedronGeometry(.12),trim,0,.94,.25).scale.set(.62,1.3,.35);
  const head=mesh(headGroup,look.body===2?new THREE.BoxGeometry(.47,.38,.44):new THREE.IcosahedronGeometry(.31,1),main,0,.11,0);
  if(look.body===1)head.scale.set(1.19,1.10,.89);
  for (const sign of [-1,1]) {
    mesh(headGroup,new THREE.BoxGeometry(look.goggles?.15:.08,.062,.052),look.goggles?lens:deep,sign*.108,.126,.254);
    if (look.body===1) mesh(headGroup,new THREE.ConeGeometry(.048,.22,4),main,sign*.18,.42,0).rotation.z=-sign*.56;
    if (look.body===2) mesh(headGroup,new THREE.BoxGeometry(.06,.13,.10),light,sign*.252,.09,0);
  }
  if (look.goggles) mesh(headGroup,new THREE.BoxGeometry(.067,.026,.04),look.goggles===2?trim:deep,0,.125,.262);
  if (look.hat===1){mesh(headGroup,new THREE.CylinderGeometry(.22,.38,.07,6),deep,0,.34,0);mesh(headGroup,new THREE.CylinderGeometry(.16,.22,.16,5),dark,0,.44,0);}
  if (look.hat===2){mesh(headGroup,new THREE.CylinderGeometry(.27,.23,.10,6),trim,0,.375,0); for(let i=0;i<5;i++){const a=i*Math.PI*2/5;mesh(headGroup,new THREE.ConeGeometry(.078,.17,4),trim,.19*Math.cos(a),.49,.19*Math.sin(a));}}
  if (look.hat===3) mesh(headGroup,new THREE.CylinderGeometry(.23,.275,.085,7),dark,0,.32,0);
  const makeLimb=(x:number,y:number,length:number,radius:number) => {
    const limb=new THREE.Group();limb.position.set(x,y,0);bodyPivot.add(limb);
    mesh(limb,new THREE.CylinderGeometry(radius,radius*.8,length,5),dark,0,-length/2,0);
    mesh(limb,new THREE.BoxGeometry(radius*1.55,.12,radius*2.3),main,0,-length-.025,.032);return limb;
  };
  const leftArm=makeLimb(-.32,1.14,.39,.10), rightArm=makeLimb(.32,1.14,.39,.10);
  const leftLeg=makeLimb(-.135,.64,.55,.106),rightLeg=makeLimb(.135,.64,.55,.106);
  leftArm.rotation.z=-.21;rightArm.rotation.z=.21;
  const cactusShell=new THREE.Group();bodyPivot.add(cactusShell);cactusShell.visible=false;
  mesh(cactusShell,new THREE.CylinderGeometry(.42,.35,1.17,7),new THREE.MeshStandardMaterial({color:0x3b9a65,wireframe:true}),0,.82,0);
  const nukeAura=mesh(root,new THREE.TorusGeometry(.56,.024,4,12),new THREE.MeshBasicMaterial({color:0x81ff72}),0,.14,0);nukeAura.rotation.x=-Math.PI/2;nukeAura.visible=false;
  const selectionRing=mesh(root,new THREE.RingGeometry(.43,.57,24),new THREE.MeshBasicMaterial({color:0xffcf62,side:THREE.DoubleSide}),0,.025,0);selectionRing.rotation.x=-Math.PI/2;selectionRing.visible=false;
  return {ready:Promise.resolve(),root,bodyPivot,headGroup,leftArm,rightArm,cape,cactusShell,nukeAura,selectionRing,
    setCactusVisible(v){cactusShell.visible=v;}, setNukeState(v){nukeAura.visible=v;},setHighlight(v){selectionRing.visible=v;},
    setCharacterColor(num){main.color.set(num);dark.color.copy(main.color).multiplyScalar(.57);},
    updateIdle(t,moving,flash,jumping){const swing=moving?Math.sin(t*12)*.64:Math.sin(t*1.8)*.05;leftLeg.rotation.x=-swing;rightLeg.rotation.x=swing;leftArm.rotation.x=swing;rightArm.rotation.x=-swing;bodyPivot.position.y=jumping?.12:moving?Math.abs(swing)*.09:Math.sin(t*2)*.02;bodyPivot.rotation.x=-flash*.26;cape.rotation.x=Math.sin(t*5)*.04+(moving?.12:0);},
    dispose(){const materials=new Set<THREE.Material>(), geometries=new Set<THREE.BufferGeometry>();root.traverse(o=>{if(o instanceof THREE.Mesh){geometries.add(o.geometry);for(const mat of Array.isArray(o.material)?o.material:[o.material])materials.add(mat);}});geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());},
  };
}

/** Back attachment. The sample styles use the same shoulder anchor and silhouette. */
function addCape(anchor: THREE.Group, id: Exclude<CapeId,'none'>): void {
  anchor.position.set(0,1.18,-.185);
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
