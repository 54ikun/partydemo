import * as THREE from 'three';
import {
  attachOptionalGlbSlot,
  isCharacterColorTintEnabled,
  type CharacterAnimState,
  type GlbAttachmentHandle,
  type ModelSlotKey,
} from './assetSlots';
import type { BoardGraph } from './boardGraph';
import { createRealisticTileTexture, getRealisticTextureBank, type RealisticTextureBank } from './pbrTextures';
import { createRealisticOcean, type RealisticOceanHandle } from './realisticEnv';
import type { BoardNodeType, HatStyle } from './types';

function hash1(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function makeStandardMat(
  pack: { map: THREE.DataTexture; normalMap: THREE.DataTexture; roughnessMap: THREE.DataTexture },
  opts: {
    color?: number;
    roughness?: number;
    metalness?: number;
    normalScale?: number;
    vertexColors?: boolean;
    side?: THREE.Side;
  } = {},
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: opts.color ?? 0xffffff,
    map: pack.map,
    normalMap: pack.normalMap,
    normalScale: new THREE.Vector2(opts.normalScale ?? 1.0, opts.normalScale ?? 1.0),
    roughnessMap: pack.roughnessMap,
    roughness: opts.roughness ?? 1.0,
    metalness: opts.metalness ?? 0.0,
    vertexColors: opts.vertexColors ?? false,
    side: opts.side ?? THREE.FrontSide,
  });
  return mat;
}

export interface CharacterRig {
  readonly ready: Promise<void>;
  root: THREE.Group;
  bodyPivot: THREE.Group;
  headGroup: THREE.Group;
  leftArm: THREE.Object3D;
  rightArm: THREE.Object3D;
  cape: THREE.Object3D;
  cactusShell: THREE.Group;
  nukeAura: THREE.Mesh;
  selectionRing: THREE.Mesh;
  setCactusVisible(visible: boolean): void;
  setNukeState(active: boolean): void;
  setHighlight(active: boolean): void;
  setCharacterColor(colorNum: number, tintEnabled: boolean): void;
  updateIdle(time: number, moving: boolean, hitFlash: number, jumping?: boolean): void;
  dispose?(): void;
}

function hatToSlotKey(hat: HatStyle): ModelSlotKey {
  switch (hat) {
    case 'pirate':
      return 'characterPirate';
    case 'sailor':
      return 'characterSailor';
    case 'crown':
      return 'characterCaptain';
    case 'bandana':
      return 'characterRanger';
  }
}

/**
 * Realistic ~6.2-head-proportion Caribbean pirate character with layered PBR cloth/leather/metal,
 * articulated legs/arms/coat-tail, sculpted face/hat, and optional GLB SkeletalMesh hot-swap slot.
 * Grounded precisely at local y = 0.
 */
export function createPartyCharacter(colorNum: number, hat: HatStyle): CharacterRig {
  const tex = getRealisticTextureBank();
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const proceduralRoot = new THREE.Group();
  bodyPivot.add(proceduralRoot);

  // Authentic PBR material palette (muted realistic saturation so golden-hour light shapes materials)
  const coatColor = new THREE.Color(colorNum).lerp(new THREE.Color(0x2c241d), 0.18);
  const shirtColor = new THREE.Color(0xdcd1bc);
  const pantsColor = new THREE.Color(0x3a342e);

  const skinMat = new THREE.MeshStandardMaterial({
    color: 0xc99672,
    roughness: 0.54,
    metalness: 0.02,
  });
  const coatMat = makeStandardMat(tex.fabric, {
    color: coatColor.getHex(),
    roughness: 0.9,
    metalness: 0.02,
    normalScale: 0.55,
  });
  const shirtMat = makeStandardMat(tex.fabric, {
    color: shirtColor.getHex(),
    roughness: 0.92,
    normalScale: 0.4,
  });
  const pantsMat = makeStandardMat(tex.fabric, {
    color: pantsColor.getHex(),
    roughness: 0.88,
    normalScale: 0.5,
  });
  const leatherMat = makeStandardMat(tex.leather, {
    color: 0x5c3a23,
    roughness: 0.65,
    metalness: 0.06,
    normalScale: 0.85,
  });
  const darkLeatherMat = makeStandardMat(tex.leather, {
    color: 0x2c1e15,
    roughness: 0.55,
    metalness: 0.08,
    normalScale: 0.8,
  });
  const goldMat = makeStandardMat(tex.goldBronze, {
    color: 0xf4cf76,
    roughness: 0.34,
    metalness: 0.88,
    normalScale: 0.5,
  });
  const steelMat = makeStandardMat(tex.castIron, {
    color: 0x9aa4ad,
    roughness: 0.32,
    metalness: 0.88,
    normalScale: 0.45,
  });
  const hairMat = new THREE.MeshStandardMaterial({
    color: hat === 'pirate' ? 0x542214 : hat === 'crown' ? 0x3b2c1e : 0x241d18,
    roughness: 0.84,
    metalness: 0.02,
  });

  // ── Articulated Legs with Folded Pirate Leather Boots (sole strictly at y = 0) ──
  const buildLeg = (side: -1 | 1): THREE.Group => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.135, 0.78, 0);

    // Thigh
    const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.088, 0.38, 12), pantsMat);
    thigh.position.y = -0.19;
    thigh.castShadow = true;
    hip.add(thigh);

    // Tall cuffed pirate boot shaft
    const bootShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.092, 0.075, 0.32, 12), darkLeatherMat);
    bootShaft.position.y = -0.52;
    bootShaft.castShadow = true;
    hip.add(bootShaft);

    // Folded boot cuff
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.108, 0.095, 0.09, 12), leatherMat);
    cuff.position.y = -0.37;
    cuff.castShadow = true;
    hip.add(cuff);

    // Foot + rounded boot toe resting flush at local y = -0.78 (world y = 0)
    const sole = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.11, 0.25), darkLeatherMat);
    sole.position.set(0, -0.725, 0.045);
    sole.castShadow = true;
    const toe = new THREE.Mesh(new THREE.SphereGeometry(0.068, 10, 8), darkLeatherMat);
    toe.scale.set(1.0, 0.78, 1.2);
    toe.position.set(0, -0.73, 0.16);
    hip.add(sole, toe);

    return hip;
  };

  const leftLeg = buildLeg(-1);
  const rightLeg = buildLeg(1);
  proceduralRoot.add(leftLeg, rightLeg);

  // ── Sculpted Torso: Waist + Inner Linen Shirt + Open Tailored Coat ──
  const pelvis = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.23, 0.22, 14), pantsMat);
  pelvis.position.set(0, 0.82, 0);
  pelvis.scale.set(1.08, 1, 0.82);
  pelvis.castShadow = true;
  proceduralRoot.add(pelvis);

  // Chest core (linen shirt V-front)
  const chest = new THREE.Mesh(new THREE.CylinderGeometry(0.245, 0.195, 0.52, 16), shirtMat);
  chest.position.set(0, 1.15, 0);
  chest.scale.set(1.12, 1, 0.8);
  chest.castShadow = true;
  chest.receiveShadow = true;
  proceduralRoot.add(chest);

  // Tailored pirate coat panels (left & right lapels leaving shirt visible at center)
  const coatBack = new THREE.Mesh(new THREE.CylinderGeometry(0.262, 0.22, 0.53, 16, 1, false, Math.PI * 0.22, Math.PI * 1.56), coatMat);
  coatBack.position.set(0, 1.15, -0.01);
  coatBack.scale.set(1.14, 1, 0.84);
  coatBack.castShadow = true;
  proceduralRoot.add(coatBack);

  for (const side of [-1, 1] as const) {
    const lapel = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.48, 0.055), coatMat);
    lapel.position.set(side * 0.145, 1.15, 0.185);
    lapel.rotation.y = side * -0.26;
    lapel.rotation.z = side * -0.08;
    lapel.castShadow = true;
    proceduralRoot.add(lapel);

    // Brass coat buttons
    for (let b = 0; b < 3; b++) {
      const btn = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.02, 8), goldMat);
      btn.rotation.x = Math.PI / 2;
      btn.position.set(side * 0.12, 1.24 - b * 0.11, 0.215);
      proceduralRoot.add(btn);
    }

    // Epaulette shoulder pads
    const pauldrons = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.045, 0.16), goldMat);
    pauldrons.position.set(side * 0.28, 1.4, 0);
    pauldrons.rotation.z = side * -0.18;
    pauldrons.castShadow = true;
    proceduralRoot.add(pauldrons);
  }

  // Broad leather baldric (cross-chest strap) & waist belt with brass buckle
  const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.24, 0.11, 16), leatherMat);
  belt.position.set(0, 0.89, 0);
  belt.scale.set(1.1, 1, 0.85);
  belt.castShadow = true;
  const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.1, 0.05), goldMat);
  buckle.position.set(0, 0.89, 0.2);
  const sash = new THREE.Mesh(new THREE.CylinderGeometry(0.245, 0.255, 0.075, 16), coatMat);
  sash.position.set(0, 0.83, 0);
  sash.scale.set(1.11, 1, 0.86);
  proceduralRoot.add(belt, buckle, sash);

  // Side pirate cutlass in leather scabbard
  const scabbardGroup = new THREE.Group();
  scabbardGroup.position.set(-0.27, 0.86, -0.02);
  scabbardGroup.rotation.x = 0.62;
  scabbardGroup.rotation.z = 0.22;
  const sheath = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.016, 0.66, 8), darkLeatherMat);
  sheath.position.y = -0.22;
  const hiltGuard = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.012, 6, 12, Math.PI), goldMat);
  hiltGuard.position.set(0, 0.14, 0.03);
  hiltGuard.rotation.y = Math.PI / 2;
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.15, 8), leatherMat);
  grip.position.y = 0.16;
  const pommel = new THREE.Mesh(new THREE.SphereGeometry(0.028, 8, 8), goldMat);
  pommel.position.y = 0.24;
  scabbardGroup.add(sheath, hiltGuard, grip, pommel);
  proceduralRoot.add(scabbardGroup);

  // Coat tail / cloak panel hinged at lower back
  const capePivot = new THREE.Group();
  capePivot.position.set(0, 0.92, -0.19);
  const coatTailGeo = new THREE.CylinderGeometry(0.22, 0.34, 0.56, 12, 1, true, Math.PI * 0.65, Math.PI * 0.7);
  coatTailGeo.translate(0, -0.28, 0.18);
  const coatTailMat = coatMat.clone();
  coatTailMat.side = THREE.DoubleSide;
  const coatTail = new THREE.Mesh(coatTailGeo, coatTailMat);
  coatTail.castShadow = true;
  capePivot.add(coatTail);
  proceduralRoot.add(capePivot);

  // ── Articulated Arms (Upper arm + Rolled Cuff + Forearm + Hand) ──
  const buildArm = (side: -1 | 1): THREE.Group => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.31, 1.34, 0);
    shoulder.rotation.z = side * -0.14;

    const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.072, 0.28, 10), coatMat);
    upper.position.y = -0.14;
    upper.castShadow = true;

    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.086, 0.082, 0.08, 10), leatherMat);
    cuff.position.y = -0.29;

    const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.056, 0.22, 10), shirtMat);
    forearm.position.y = -0.4;
    forearm.castShadow = true;

    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.058, 10, 8), skinMat);
    hand.scale.set(0.85, 1.08, 0.78);
    hand.position.set(0, -0.53, 0.015);

    shoulder.add(upper, cuff, forearm, hand);
    return shoulder;
  };

  const leftArm = buildArm(-1);
  const rightArm = buildArm(1);
  proceduralRoot.add(leftArm, rightArm);

  // ── Neck & Realistic Sculpted Head ──
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.09, 0.14, 10), skinMat);
  neck.position.set(0, 1.44, 0);
  proceduralRoot.add(neck);

  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.62, 0.01);
  proceduralRoot.add(headGroup);

  // Cranium + tapered jaw
  const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.185, 18, 14), skinMat);
  cranium.scale.set(0.92, 1.06, 0.98);
  cranium.castShadow = true;
  cranium.receiveShadow = true;
  headGroup.add(cranium);

  const jaw = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.095, 0.14, 12), skinMat);
  jaw.position.set(0, -0.12, 0.025);
  jaw.scale.set(0.92, 1, 0.94);
  headGroup.add(jaw);

  // Sculpted nose bridge & ears
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.028, 0.085, 6), skinMat);
  nose.position.set(0, -0.01, 0.185);
  nose.rotation.x = 0.25;
  headGroup.add(nose);

  for (const side of [-1, 1] as const) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.036, 8, 6), skinMat);
    ear.scale.set(0.45, 1.0, 0.75);
    ear.position.set(side * 0.168, -0.01, -0.01);
    headGroup.add(ear);

    // Realistic eye sclera + dark iris + brow ridge
    const sclera = new THREE.Mesh(
      new THREE.SphereGeometry(0.024, 10, 8),
      new THREE.MeshStandardMaterial({ color: 0xf0ece4, roughness: 0.2 }),
    );
    sclera.position.set(side * 0.062, 0.03, 0.155);
    const iris = new THREE.Mesh(
      new THREE.SphereGeometry(0.014, 8, 8),
      new THREE.MeshStandardMaterial({ color: 0x261c16, roughness: 0.15 }),
    );
    iris.position.set(side * 0.062, 0.03, 0.172);
    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.064, 0.018, 0.024), hairMat);
    brow.position.set(side * 0.064, 0.072, 0.168);
    brow.rotation.z = side * -0.12;
    headGroup.add(sclera, iris, brow);
  }

  // Character-specific realistic facial hair & hairstyle
  if (hat === 'pirate') {
    // Full pirate beard & moustache + eyepatch
    const beard = new THREE.Mesh(new THREE.ConeGeometry(0.145, 0.22, 10), hairMat);
    beard.rotation.x = Math.PI;
    beard.position.set(0, -0.17, 0.07);
    beard.scale.set(1.0, 1.0, 0.72);
    const stache = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.035, 0.05), hairMat);
    stache.position.set(0, -0.065, 0.17);
    const patch = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.015, 10), darkLeatherMat);
    patch.rotation.x = Math.PI / 2;
    patch.position.set(-0.062, 0.032, 0.178);
    headGroup.add(beard, stache, patch);
  } else if (hat === 'crown') {
    const goatee = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.12, 8), hairMat);
    goatee.rotation.x = Math.PI;
    goatee.position.set(0, -0.17, 0.115);
    const stache = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.028, 0.04), hairMat);
    stache.position.set(0, -0.062, 0.17);
    headGroup.add(goatee, stache);
  } else {
    // Hair volume at back of head
    const backHair = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 10), hairMat);
    backHair.position.set(0, 0.02, -0.045);
    headGroup.add(backHair);
  }

  // ── Authentic Detailed Pirate Headgear ──
  if (hat === 'pirate') {
    // Tricorne pirate captain hat with turned-up brims, gold trim & plume
    const crownDome = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.19, 0.17, 14), darkLeatherMat);
    crownDome.position.set(0, 0.18, 0);
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.38, 0.035, 3), darkLeatherMat);
    brim.position.set(0, 0.125, -0.02);
    brim.rotation.y = Math.PI;
    brim.castShadow = true;
    const goldEdge = new THREE.Mesh(new THREE.CylinderGeometry(0.37, 0.37, 0.018, 3), goldMat);
    goldEdge.position.set(0, 0.135, -0.02);
    goldEdge.rotation.y = Math.PI;
    const emblem = new THREE.Mesh(new THREE.SphereGeometry(0.038, 8, 8), goldMat);
    emblem.position.set(0, 0.19, 0.185);
    const feather = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.28, 8), coatMat);
    feather.position.set(0.16, 0.28, -0.06);
    feather.rotation.z = -0.55;
    feather.rotation.x = -0.25;
    headGroup.add(crownDome, brim, goldEdge, emblem, feather);
  } else if (hat === 'sailor') {
    // Naval officer peaked cap with visor and gold anchor band
    const capTop = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.18, 0.12, 18), shirtMat);
    capTop.position.set(0, 0.19, -0.01);
    capTop.castShadow = true;
    const capBand = new THREE.Mesh(new THREE.CylinderGeometry(0.185, 0.19, 0.075, 18), coatMat);
    capBand.position.set(0, 0.12, 0);
    const visor = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.21, 0.025, 14, 1, false, -Math.PI * 0.45, Math.PI * 0.9), darkLeatherMat);
    visor.position.set(0, 0.1, 0.055);
    visor.rotation.x = 0.18;
    const badge = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.055, 0.025), goldMat);
    badge.position.set(0, 0.145, 0.19);
    headGroup.add(capTop, capBand, visor, badge);
  } else if (hat === 'crown') {
    // Detailed filigreed royal pirate crown with crimson gems
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.195, 0.18, 0.11, 18), goldMat);
    ring.position.set(0, 0.16, 0);
    ring.castShadow = true;
    const velvet = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 8), coatMat);
    velvet.scale.set(1, 0.55, 1);
    velvet.position.set(0, 0.18, 0);
    const gemMat = new THREE.MeshStandardMaterial({ color: 0xb81d24, roughness: 0.15, metalness: 0.2 });
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const spire = new THREE.Mesh(new THREE.ConeGeometry(0.036, 0.11, 5), goldMat);
      spire.position.set(Math.cos(a) * 0.175, 0.26, Math.sin(a) * 0.175);
      const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.022, 0), gemMat);
      gem.position.set(Math.cos(a) * 0.198, 0.16, Math.sin(a) * 0.198);
      headGroup.add(spire, gem);
    }
    headGroup.add(ring, velvet);
  } else {
    // Weathered buccaneer headwrap bandana with trailing tails
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.195, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), coatMat);
    dome.position.set(0, 0.06, 0);
    dome.castShadow = true;
    const wrap = new THREE.Mesh(new THREE.TorusGeometry(0.185, 0.032, 8, 20), goldMat);
    wrap.rotation.x = Math.PI / 2;
    wrap.position.set(0, 0.1, 0);
    const tail1 = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.22, 0.02), coatMat);
    tail1.position.set(-0.04, 0.02, -0.21);
    tail1.rotation.x = 0.45;
    tail1.rotation.z = 0.2;
    const tail2 = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.18, 0.02), coatMat);
    tail2.position.set(0.04, 0.03, -0.2);
    tail2.rotation.x = 0.55;
    tail2.rotation.z = -0.25;
    headGroup.add(dome, wrap, tail1, tail2);
  }

  // Attach optional user GLB SkeletalMesh slot (auto-hides procedural fallback when configured)
  const glbHandle: GlbAttachmentHandle = attachOptionalGlbSlot(
    hatToSlotKey(hat),
    bodyPivot,
    proceduralRoot,
    1.88,
    0,
    isCharacterColorTintEnabled() ? colorNum : null,
  );

  // ── Tactical Cactus Disguise Shell (realistic ribbed saguaro with owner-color blossom) ──
  const cactusShell = new THREE.Group();
  const cactusMat = makeStandardMat(tex.grass, { color: 0x5c8a47, roughness: 0.85, normalScale: 0.9 });
  const cactusBody = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.5, 1.62, 12), cactusMat);
  cactusBody.position.y = 0.84;
  cactusBody.castShadow = true;
  const cactusCap = new THREE.Mesh(new THREE.SphereGeometry(0.46, 12, 8), cactusMat);
  cactusCap.position.y = 1.65;
  const armL = new THREE.Mesh(new THREE.CapsuleGeometry(0.15, 0.42, 6, 10), cactusMat);
  armL.position.set(-0.56, 1.05, 0);
  armL.rotation.z = 0.48;
  const armR = new THREE.Mesh(new THREE.CapsuleGeometry(0.15, 0.36, 6, 10), cactusMat);
  armR.position.set(0.56, 0.94, 0);
  armR.rotation.z = -0.48;
  const blossom = new THREE.Mesh(
    new THREE.DodecahedronGeometry(0.19, 1),
    new THREE.MeshStandardMaterial({ color: colorNum, roughness: 0.5 }),
  );
  blossom.position.set(0, 2.12, 0);
  cactusShell.add(cactusBody, cactusCap, armL, armR, blossom);
  cactusShell.visible = false;
  root.add(cactusShell);

  // ── Radioactive Nuke Barrel Aura ──
  const nukeAura = new THREE.Mesh(
    new THREE.TorusGeometry(0.68, 0.055, 8, 28),
    new THREE.MeshStandardMaterial({
      color: 0x9de63c,
      emissive: 0x5db812,
      emissiveIntensity: 1.1,
      roughness: 0.35,
    }),
  );
  nukeAura.rotation.x = Math.PI / 2;
  nukeAura.position.y = 0.24;
  nukeAura.visible = false;
  root.add(nukeAura);

  // ── Active Turn Carved Brass Ring Halo ──
  const selectionRing = new THREE.Mesh(
    new THREE.RingGeometry(0.56, 0.72, 32),
    new THREE.MeshBasicMaterial({ color: 0xffd773, side: THREE.DoubleSide, transparent: true, opacity: 0.92 }),
  );
  selectionRing.rotation.x = -Math.PI / 2;
  selectionRing.position.y = 0.035;
  selectionRing.visible = false;
  root.add(selectionRing);

  // ── Player Color Identity Ring & Floating Crest (clearly distinguishes 4 players when sharing characterBase GLB) ──
  const teamRing = new THREE.Mesh(
    new THREE.RingGeometry(0.36, 0.49, 32),
    new THREE.MeshBasicMaterial({ color: colorNum, side: THREE.DoubleSide, transparent: true, opacity: 0.88 }),
  );
  teamRing.rotation.x = -Math.PI / 2;
  teamRing.position.y = 0.025;
  teamRing.visible = false;
  root.add(teamRing);

  const teamCrest = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.11, 0),
    new THREE.MeshStandardMaterial({
      color: colorNum,
      emissive: colorNum,
      emissiveIntensity: 0.45,
      roughness: 0.25,
      metalness: 0.35,
    }),
  );
  teamCrest.position.set(0, 1.98, 0);
  teamCrest.visible = false;
  root.add(teamCrest);

  // Subtle weapon glint accent so steelMat is referenced cleanly
  const beltBuckleRing = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.008, 6, 10), steelMat);
  beltBuckleRing.position.set(0.24, 0.87, 0.06);
  proceduralRoot.add(beltBuckleRing);

  let nukeActive = false;
  let lastTime = 0;

  return {
    ready: glbHandle.ready,
    root,
    bodyPivot,
    headGroup,
    leftArm,
    rightArm,
    cape: capePivot,
    cactusShell,
    nukeAura,
    selectionRing,
    setCactusVisible(visible: boolean) {
      cactusShell.visible = visible;
    },
    setNukeState(active: boolean) {
      nukeActive = active;
      nukeAura.visible = active;
      headGroup.scale.setScalar(active ? 1.32 : 1.0);
    },
    setHighlight(active: boolean) {
      selectionRing.visible = active;
    },
    setCharacterColor(nextColorNum: number, tintEnabled: boolean) {
      glbHandle.setTintColor(tintEnabled ? nextColorNum : null);
      (teamRing.material as THREE.MeshBasicMaterial).color.setHex(nextColorNum);
      const crestMat = teamCrest.material as THREE.MeshStandardMaterial;
      crestMat.color.setHex(nextColorNum);
      crestMat.emissive.setHex(nextColorNum);
      (blossom.material as THREE.MeshStandardMaterial).color.setHex(nextColorNum);
    },
    updateIdle(time: number, moving: boolean, hitFlash: number, jumping = false) {
      const dt = lastTime > 0 ? Math.min(0.05, Math.max(0.001, time - lastTime)) : 0.016;
      lastTime = time;
      const animState: CharacterAnimState = jumping ? 'jump' : moving ? 'walk' : 'idle';
      glbHandle.update(dt, animState);

      const strideSpeed = moving ? 11.5 : 2.1;
      const sway = Math.sin(time * strideSpeed);

      leftLeg.rotation.x = moving ? sway * 0.58 : 0;
      rightLeg.rotation.x = moving ? -sway * 0.58 : 0;
      leftArm.rotation.x = moving ? -sway * 0.52 : Math.sin(time * 1.8) * 0.05;
      rightArm.rotation.x = moving ? sway * 0.52 : -Math.sin(time * 1.8) * 0.05;

      headGroup.rotation.y = Math.sin(time * 1.3) * 0.08;
      const usingGlb = !proceduralRoot.visible && !cactusShell.visible;
      if (usingGlb) {
        bodyPivot.position.y = jumping
          ? Math.max(0, Math.sin(time * 8.2)) * 0.24
          : moving
            ? Math.abs(Math.cos(time * 8.7)) * 0.045
            : 0;
        bodyPivot.rotation.z = 0;
      } else {
        bodyPivot.position.y = moving ? Math.abs(Math.cos(time * strideSpeed)) * 0.06 : Math.sin(time * 2.1) * 0.012;
        bodyPivot.rotation.z = moving ? sway * 0.045 : Math.sin(time * 1.6) * 0.012;
      }
      capePivot.rotation.x = 0.14 + Math.abs(sway) * (moving ? 0.34 : 0.07);

      teamRing.visible = usingGlb;
      teamCrest.visible = usingGlb;
      if (usingGlb) {
        teamCrest.rotation.y = time * 2.2;
        teamCrest.position.y = 1.98 + Math.sin(time * 3.1) * 0.04;
      }

      if (nukeActive) {
        nukeAura.rotation.z = time * 2.4;
        nukeAura.position.y = 0.24 + Math.sin(time * 4.8) * 0.07;
      }
      if (selectionRing.visible) {
        const s = 1 + Math.sin(time * 4.5) * 0.07;
        selectionRing.scale.set(s, s, 1);
      }
      if (hitFlash > 0) {
        bodyPivot.rotation.x = -0.34 * hitFlash;
      } else {
        bodyPivot.rotation.x = THREE.MathUtils.lerp(bodyPivot.rotation.x, 0, 0.16);
      }
    },
    dispose() {
      glbHandle.dispose();
    },
  };
}

export interface BoardVisualHandles {
  readonly ready: Promise<unknown>;
  boardGroup: THREE.Group;
  oceanMesh: THREE.Mesh;
  oceanMat: THREE.Material;
  chestGroup: THREE.Group;
  weaponCacheGroup: THREE.Group;
  pathBeads: THREE.Mesh[];
  nodeMeshes: Map<number, { mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial }>;
  podiumGroup: THREE.Group;
  fxGroup: THREE.Group;
  updateVisuals(time: number, bloodTide: boolean): void;
  setReaperTileColor(nodeId: number, ownerColorHex: string | null): void;
  updatePathGuide(positions: THREE.Vector3[]): void;
  dispose?(): void;
}

/**
 * Sculpted heightfield Caribbean island: organic rocky cliff skirts, sloping damp beach sand,
 * vertex-color terrain blending (wet rock -> golden sand -> coastal turf) with PBR normal maps.
 */
function buildSculptedIsland(
  cx: number,
  cz: number,
  rx: number,
  rz: number,
  plateauY: number,
  sandOnly: boolean,
  seed: number,
  tex: RealisticTextureBank,
): THREE.Group {
  const g = new THREE.Group();
  const segAng = 56;
  const segRad = 14;
  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const colDeepRock = new THREE.Color(0x4c473f);
  const colWetSand = new THREE.Color(0xa68961);
  const colDrySand = new THREE.Color(0xd9c298);
  const colGrass = new THREE.Color(0x55733b);
  const colMoss = new THREE.Color(0x6d7d40);
  const tmpCol = new THREE.Color();

  const coastJitter = (ang: number) =>
    1 +
    Math.sin(ang * 3 + seed) * 0.065 +
    Math.cos(ang * 5 - seed * 1.7) * 0.04 +
    Math.sin(ang * 9 + seed * 2.3) * 0.022;

  for (let ir = 0; ir <= segRad; ir++) {
    const t = ir / segRad; // 0 = center, 1 = submerged seabed skirt
    for (let ia = 0; ia <= segAng; ia++) {
      const ang = (ia / segAng) * Math.PI * 2;
      const jitter = coastJitter(ang);
      const radiusFactor = t * (0.98 + t * 0.22) * jitter;
      const lx = Math.cos(ang) * rx * radiusFactor;
      const lz = Math.sin(ang) * rz * radiusFactor;

      // Height profile: flat playable plateau inside t < 0.72, cliff/beach slope outside
      let y = plateauY;
      const micro =
        Math.sin((cx + lx) * 0.55 + seed) * Math.cos((cz + lz) * 0.55 - seed) * 0.035;

      if (t <= 0.72) {
        y = plateauY - 0.06 + micro * (1 - t * 0.6);
      } else if (t <= 0.88) {
        const k = (t - 0.72) / 0.16;
        const smooth = k * k * (3 - 2 * k);
        const cliffNoise = Math.sin(ang * 11 + seed) * 0.06 * k;
        y = THREE.MathUtils.lerp(plateauY - 0.06, 0.08, smooth) + cliffNoise;
      } else {
        const k = (t - 0.88) / 0.12;
        y = THREE.MathUtils.lerp(0.08, -1.6, k);
      }

      positions.push(cx + lx, y, cz + lz);
      uvs.push((cx + lx) * 0.16, (cz + lz) * 0.16);

      // Realistic terrain color stratification
      if (sandOnly) {
        if (y < 0.04) tmpCol.copy(colWetSand).lerp(colDeepRock, 0.3);
        else tmpCol.copy(colWetSand).lerp(colDrySand, THREE.MathUtils.clamp((y - 0.02) / 0.22, 0, 1));
      } else {
        if (y < 0.05) {
          tmpCol.copy(colDeepRock);
        } else if (t > 0.79) {
          const rockMask = Math.sin(ang * 4 + seed) * 0.5 + 0.5;
          tmpCol.copy(colWetSand).lerp(colDeepRock, rockMask * 0.65);
        } else if (t > 0.68) {
          const k = (t - 0.68) / 0.11;
          tmpCol.copy(colGrass).lerp(colDrySand, k);
        } else {
          const patch = Math.sin((cx + lx) * 0.35 + seed) * Math.cos((cz + lz) * 0.32) * 0.5 + 0.5;
          tmpCol.copy(colGrass).lerp(colMoss, patch);
        }
      }
      colors.push(tmpCol.r, tmpCol.g, tmpCol.b);
    }
  }

  const stride = segAng + 1;
  for (let ir = 0; ir < segRad; ir++) {
    for (let ia = 0; ia < segAng; ia++) {
      const a = ir * stride + ia;
      const b = a + 1;
      const c = (ir + 1) * stride + ia;
      const d = c + 1;
      // Counter-clockwise winding facing +Y (upward normals)
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const mat = makeStandardMat(sandOnly ? tex.sand : tex.grass, {
    color: 0xffffff,
    roughness: 0.92,
    normalScale: 0.95,
    vertexColors: true,
  });

  const terrain = new THREE.Mesh(geo, mat);
  terrain.receiveShadow = true;
  terrain.castShadow = true;
  g.add(terrain);

  // Scatter realistic seamless coastal basalt boulders around the island cliff shoreline
  const rockMat = makeStandardMat(tex.cliff, { color: 0x928c82, roughness: 0.88, normalScale: 1.35 });
  const rockCount = sandOnly ? 4 : 8;
  for (let i = 0; i < rockCount; i++) {
    const a = (i / rockCount) * Math.PI * 2 + seed * 0.7;
    const jitter = coastJitter(a);
    const rr = 0.88 + hash1(seed * 13 + i) * 0.1;
    const bx = cx + Math.cos(a) * rx * rr * jitter;
    const bz = cz + Math.sin(a) * rz * rr * jitter;
    const baseRadius = 0.48 + hash1(seed * 29 + i) * 0.48;
    const rockGeo = new THREE.IcosahedronGeometry(baseRadius, 2);
    const rp = rockGeo.attributes.position;
    const pPhase = seed * 0.73 + i * 1.91;
    for (let v = 0; v < rp.count; v++) {
      const vx = rp.getX(v);
      const vy = rp.getY(v);
      const vz = rp.getZ(v);
      // Continuous spatial displacement (keeps shared vertices watertight with zero cracks)
      const disp =
        1 +
        0.18 * Math.sin(vx * 3.4 + pPhase) * Math.cos(vy * 3.1 - pPhase) +
        0.12 * Math.cos(vz * 4.2 + vx * 2.1 + pPhase * 0.5);
      rp.setXYZ(v, vx * disp * 1.18, vy * disp * 0.68, vz * disp);
    }
    rockGeo.computeVertexNormals();
    const rock = new THREE.Mesh(rockGeo, rockMat);
    rock.position.set(bx, 0.08, bz);
    rock.rotation.set(hash1(i) * 0.3, hash1(i + 5) * Math.PI, hash1(i + 9) * 0.3);
    rock.castShadow = true;
    rock.receiveShadow = true;
    g.add(rock);
  }

  // Lush coastal tropical ferns / bushes along inland rim (only on vegetated islands)
  if (!sandOnly) {
    const bushMat = makeStandardMat(tex.grass, { color: 0x3b5e28, roughness: 0.86, normalScale: 0.9 });
    const bushCount = 6;
    for (let i = 0; i < bushCount; i++) {
      const a = (i / bushCount) * Math.PI * 2 + seed * 1.1 + 0.35;
      const rr = 0.74;
      const bx = cx + Math.cos(a) * rx * rr;
      const bz = cz + Math.sin(a) * rz * rr;
      const cluster = new THREE.Group();
      for (let k = 0; k < 3; k++) {
        const puff = new THREE.Mesh(
          new THREE.IcosahedronGeometry(0.26 + hash1(seed + i * 5 + k) * 0.14, 1),
          bushMat,
        );
        puff.scale.set(1.2, 0.72, 1.1);
        puff.position.set((k - 1) * 0.22, 0.14, (hash1(i + k * 7) - 0.5) * 0.24);
        puff.castShadow = true;
        puff.receiveShadow = true;
        cluster.add(puff);
      }
      cluster.position.set(bx, plateauY - 0.08, bz);
      g.add(cluster);
    }
  }

  return g;
}

/**
 * Realistic curved Caribbean coconut palm with ringed trunk, 8 arched multi-segment fronds
 * that sway in the breeze, and coconut cluster.
 */
function buildRealisticPalmTree(
  x: number,
  y: number,
  z: number,
  scale: number,
  tex: RealisticTextureBank,
  swayList: THREE.Object3D[],
): THREE.Group {
  const g = new THREE.Group();
  const trunkMat = makeStandardMat(tex.wood, { color: 0x8f7458, roughness: 0.9, normalScale: 1.2 });
  const frondMat = makeStandardMat(tex.grass, {
    color: 0x4d7835,
    roughness: 0.68,
    normalScale: 0.7,
    side: THREE.DoubleSide,
  });
  const cocoMat = new THREE.MeshStandardMaterial({ color: 0x5c3e24, roughness: 0.78 });

  // 7-segment tapered curved palm trunk with growth rings
  let curX = 0;
  let curY = 0;
  let curZ = 0;
  const leanAngle = hash1(x * 3.1 + z * 1.7) * Math.PI * 2;
  const leanCos = Math.cos(leanAngle);
  const leanSin = Math.sin(leanAngle);

  for (let i = 0; i < 7; i++) {
    const rTop = 0.17 - i * 0.015;
    const rBot = 0.21 - i * 0.016;
    const segH = 0.56;
    const seg = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, segH, 9), trunkMat);
    const bend = i * 0.055;
    seg.position.set(curX, curY + segH * 0.48, curZ);
    seg.rotation.z = -leanCos * bend;
    seg.rotation.x = leanSin * bend;
    seg.castShadow = true;
    seg.receiveShadow = true;
    g.add(seg);

    curY += segH * 0.92;
    curX += leanCos * bend * 0.38;
    curZ += leanSin * bend * 0.38;
  }

  // Crown group (animated with tropical sea breeze)
  const crown = new THREE.Group();
  crown.position.set(curX, curY, curZ);
  g.add(crown);
  swayList.push(crown);

  // Build arched feathered palm frond geometry (curved plane tapered at tip)
  const frondGeo = new THREE.PlaneGeometry(0.68, 2.35, 3, 7);
  frondGeo.translate(0, 1.175, 0);
  const fp = frondGeo.attributes.position;
  for (let i = 0; i < fp.count; i++) {
    const px = fp.getX(i);
    const py = fp.getY(i);
    const t = py / 2.35; // 0 at stem -> 1 at tip
    const widthProfile = Math.sin(Math.pow(t, 0.72) * Math.PI);
    const archZ = Math.pow(t, 1.7) * 1.05;
    const vFold = Math.abs(px) * 0.28;
    fp.setXYZ(i, px * widthProfile, py * 0.88 - archZ * 0.35, archZ - vFold);
  }
  frondGeo.computeVertexNormals();

  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2 + hash1(x + i) * 0.35;
    const frond = new THREE.Mesh(frondGeo, frondMat);
    frond.rotation.order = 'YXZ';
    frond.rotation.y = ang;
    frond.rotation.x = 0.52 + (i % 2) * 0.28;
    frond.castShadow = true;
    crown.add(frond);
  }

  // Cluster of 3 coconuts tucked under crown
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const coco = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 8), cocoMat);
    coco.scale.set(0.9, 1.12, 0.9);
    coco.position.set(Math.cos(a) * 0.16, -0.1, Math.sin(a) * 0.16);
    coco.castShadow = true;
    crown.add(coco);
  }

  g.position.set(x, y, z);
  g.scale.setScalar(scale);
  return g;
}

/**
 * Realistic Caribbean timber-and-stone pirate tavern/fortress with terracotta pitched roof,
 * timber framing, glowing warm lantern windows, chimney, barrels & optional GLB slot.
 */
function buildPirateHouse(
  x: number,
  y: number,
  z: number,
  rotY: number,
  tex: RealisticTextureBank,
  slotHandles: GlbAttachmentHandle[],
): THREE.Group {
  const g = new THREE.Group();
  const fallback = new THREE.Group();
  g.add(fallback);

  const stoneMat = makeStandardMat(tex.stoneWall, { color: 0xe6dac4, roughness: 0.9, normalScale: 1.15 });
  const roofMat = makeStandardMat(tex.roofTile, { color: 0xb55a3c, roughness: 0.76, normalScale: 1.3 });
  const woodMat = makeStandardMat(tex.wood, { color: 0x6b472b, roughness: 0.84, normalScale: 1.1 });
  const ironMat = makeStandardMat(tex.castIron, { color: 0x454a52, roughness: 0.45, metalness: 0.8 });
  const windowGlowMat = new THREE.MeshStandardMaterial({
    color: 0xffd27a,
    emissive: 0xff9b2f,
    emissiveIntensity: 1.35,
    roughness: 0.2,
  });

  // Heavy stone foundation plinth
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(2.65, 0.36, 2.2), stoneMat);
  plinth.position.y = 0.18;
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  fallback.add(plinth);

  // Main plaster & stone body
  const walls = new THREE.Mesh(new THREE.BoxGeometry(2.35, 1.48, 1.88), stoneMat);
  walls.position.y = 1.1;
  walls.castShadow = true;
  walls.receiveShadow = true;
  fallback.add(walls);

  // Exposed dark oak corner posts & cross-beams (Caribbean colonial framing)
  const corners = [
    [-1.17, -0.94],
    [1.17, -0.94],
    [-1.17, 0.94],
    [1.17, 0.94],
  ];
  for (const [cx, cz] of corners) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.54, 0.14), woodMat);
    post.position.set(cx, 1.1, cz);
    post.castShadow = true;
    fallback.add(post);
  }
  const beamFront = new THREE.Mesh(new THREE.BoxGeometry(2.46, 0.12, 0.14), woodMat);
  beamFront.position.set(0, 1.82, 0.94);
  const beamBack = beamFront.clone();
  beamBack.position.z = -0.94;
  fallback.add(beamFront, beamBack);

  // Gabled terracotta tile roof (2 sloped roof planes + stone gable triangles)
  const roofL = new THREE.Mesh(new THREE.BoxGeometry(2.78, 0.12, 1.42), roofMat);
  roofL.position.set(0, 2.22, 0.56);
  roofL.rotation.x = 0.58;
  roofL.castShadow = true;
  roofL.receiveShadow = true;
  const roofR = new THREE.Mesh(new THREE.BoxGeometry(2.78, 0.12, 1.42), roofMat);
  roofR.position.set(0, 2.22, -0.56);
  roofR.rotation.x = -0.58;
  roofR.castShadow = true;
  roofR.receiveShadow = true;
  const ridge = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 2.82, 8), roofMat);
  ridge.rotation.z = Math.PI / 2;
  ridge.position.y = 2.6;
  fallback.add(roofL, roofR, ridge);

  // Stone chimney
  const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.95, 0.42), stoneMat);
  chimney.position.set(0.75, 2.55, -0.35);
  chimney.castShadow = true;
  fallback.add(chimney);

  // Arched plank door & warm glowing mullioned windows
  const door = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.95, 0.1), woodMat);
  door.position.set(0, 0.84, 0.95);
  const doorBand = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.07, 0.12), ironMat);
  doorBand.position.set(0, 0.96, 0.95);
  fallback.add(door, doorBand);

  for (const wx of [-0.68, 0.68]) {
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.48, 0.1), woodMat);
    frame.position.set(wx, 1.18, 0.94);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.36, 0.11), windowGlowMat);
    glass.position.set(wx, 1.18, 0.95);
    fallback.add(frame, glass);
  }

  // Wooden rum barrels stacked beside door
  for (let i = 0; i < 2; i++) {
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.52, 12), woodMat);
    barrel.position.set(1.05 - i * 0.44, 0.62, 1.18);
    barrel.castShadow = true;
    const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.215, 0.015, 6, 14), ironMat);
    hoop.rotation.x = Math.PI / 2;
    hoop.position.set(1.05 - i * 0.44, 0.62, 1.18);
    fallback.add(barrel, hoop);
  }

  slotHandles.push(attachOptionalGlbSlot('propHouse', g, fallback, 2.85, 0));
  g.position.set(x, y, z);
  g.rotation.y = rotY;
  return g;
}

/**
 * Authentic lathe-turned cast iron naval cannon on spoked oak carriage + cannonball stack.
 */
function buildPirateCannon(
  x: number,
  y: number,
  z: number,
  aimX: number,
  aimZ: number,
  tex: RealisticTextureBank,
  slotHandles: GlbAttachmentHandle[],
): THREE.Group {
  const g = new THREE.Group();
  const fallback = new THREE.Group();
  g.add(fallback);

  const ironMat = makeStandardMat(tex.castIron, { color: 0x3b4047, roughness: 0.42, metalness: 0.86, normalScale: 0.9 });
  const woodMat = makeStandardMat(tex.wood, { color: 0x734b2b, roughness: 0.82, normalScale: 1.0 });

  // Stepped naval oak gun carriage
  const carriage = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.36, 1.08), woodMat);
  carriage.position.set(0, 0.32, -0.04);
  carriage.castShadow = true;
  carriage.receiveShadow = true;
  fallback.add(carriage);

  // 4 wooden wheels with iron rims
  for (const sx of [-0.46, 0.46]) {
    for (const sz of [-0.36, 0.34]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.1, 14), woodMat);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(sx, 0.22, sz);
      wheel.castShadow = true;
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.024, 6, 16), ironMat);
      rim.rotation.y = Math.PI / 2;
      rim.position.set(sx, 0.22, sz);
      fallback.add(wheel, rim);
    }
  }

  // Lathe-turned tapered naval barrel with reinforcing rings & cascabel knob
  const profile = [
    new THREE.Vector2(0.0, -0.68),
    new THREE.Vector2(0.11, -0.62),
    new THREE.Vector2(0.08, -0.54),
    new THREE.Vector2(0.29, -0.48),
    new THREE.Vector2(0.32, -0.42),
    new THREE.Vector2(0.28, -0.36),
    new THREE.Vector2(0.25, 0.02),
    new THREE.Vector2(0.27, 0.08),
    new THREE.Vector2(0.22, 0.14),
    new THREE.Vector2(0.19, 0.62),
    new THREE.Vector2(0.24, 0.72),
    new THREE.Vector2(0.21, 0.78),
    new THREE.Vector2(0.13, 0.78),
    new THREE.Vector2(0.12, 0.52),
  ];
  const barrelGeo = new THREE.LatheGeometry(profile, 20);
  const barrel = new THREE.Mesh(barrelGeo, ironMat);
  barrel.rotation.x = Math.PI / 2 - 0.32;
  barrel.position.set(0, 0.66, 0.14);
  barrel.castShadow = true;
  fallback.add(barrel);

  // Pyramid of iron cannonballs beside carriage
  const ballGeo = new THREE.SphereGeometry(0.13, 12, 10);
  const ballPositions = [
    [0.72, 0.13, 0.1],
    [0.98, 0.13, 0.1],
    [0.85, 0.13, -0.13],
    [0.85, 0.33, 0.02],
  ];
  for (const [bx, by, bz] of ballPositions) {
    const b = new THREE.Mesh(ballGeo, ironMat);
    b.position.set(bx, by, bz);
    b.castShadow = true;
    fallback.add(b);
  }

  slotHandles.push(attachOptionalGlbSlot('propCannon', g, fallback, 1.3, 0));
  g.position.set(x, y, z);
  g.lookAt(aimX, y, aimZ);
  return g;
}

/**
 * Detailed weathered pirate treasure chest with bronze strapping, overflowing gold,
 * lathe-sculpted golden chalice & warm golden beacon glow.
 */
function buildTreasureChest(
  tex: RealisticTextureBank,
  slotHandles: GlbAttachmentHandle[],
): THREE.Group {
  const g = new THREE.Group();
  const fallback = new THREE.Group();
  g.add(fallback);

  const woodMat = makeStandardMat(tex.wood, { color: 0x6b4122, roughness: 0.74, normalScale: 1.0 });
  const goldMat = makeStandardMat(tex.goldBronze, {
    color: 0xffd268,
    roughness: 0.24,
    metalness: 0.92,
    normalScale: 0.45,
  });
  goldMat.emissive = new THREE.Color(0x523100);
  goldMat.emissiveIntensity = 0.28;

  const box = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.56, 0.72), woodMat);
  box.position.y = 0.28;
  box.castShadow = true;
  box.receiveShadow = true;

  const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 1.02, 16, 1, false, 0, Math.PI), woodMat);
  lid.rotation.z = Math.PI / 2;
  lid.position.y = 0.56;
  lid.castShadow = true;

  // Riveted bronze bands
  for (const bx of [-0.36, 0.36]) {
    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.62, 0.76), goldMat);
    strap.position.set(bx, 0.31, 0);
    const lidStrap = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.11, 16, 1, false, 0, Math.PI), goldMat);
    lidStrap.rotation.z = Math.PI / 2;
    lidStrap.position.set(bx, 0.56, 0);
    fallback.add(strap, lidStrap);
  }

  const lock = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.26, 0.1), goldMat);
  lock.position.set(0, 0.5, 0.37);
  fallback.add(box, lid, lock);

  slotHandles.push(attachOptionalGlbSlot('propChest', g, fallback, 0.95, 0));

  // Lathe-sculpted ornate golden goblet floating above chest
  const chaliceProfile = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.14, 0.0),
    new THREE.Vector2(0.12, 0.04),
    new THREE.Vector2(0.045, 0.09),
    new THREE.Vector2(0.04, 0.2),
    new THREE.Vector2(0.16, 0.28),
    new THREE.Vector2(0.21, 0.44),
    new THREE.Vector2(0.18, 0.44),
    new THREE.Vector2(0.13, 0.3),
    new THREE.Vector2(0.0, 0.26),
  ];
  const goblet = new THREE.Mesh(new THREE.LatheGeometry(chaliceProfile, 18), goldMat);
  goblet.position.set(0, 1.12, 0);
  goblet.castShadow = true;
  goblet.name = 'floatingGoblet';

  const halo = new THREE.Mesh(
    new THREE.RingGeometry(0.68, 0.92, 32),
    new THREE.MeshBasicMaterial({ color: 0xffd773, side: THREE.DoubleSide, transparent: true, opacity: 0.78 }),
  );
  halo.rotation.x = -Math.PI / 2;
  halo.position.y = 0.045;

  const chestLight = new THREE.PointLight(0xffb84d, 2.2, 5.5, 1.6);
  chestLight.position.set(0, 1.35, 0);

  g.add(goblet, halo, chestLight);
  return g;
}

function buildWeaponCache(
  tex: RealisticTextureBank,
  slotHandles: GlbAttachmentHandle[],
): THREE.Group {
  const g = new THREE.Group();
  const fallback = new THREE.Group();
  g.add(fallback);

  const crateMat = makeStandardMat(tex.wood, { color: 0x7c362c, roughness: 0.72, normalScale: 1.0 });
  const ironMat = makeStandardMat(tex.castIron, { color: 0x353940, roughness: 0.4, metalness: 0.85 });
  const glowMat = new THREE.MeshStandardMaterial({
    color: 0xff623b,
    emissive: 0xff2f14,
    emissiveIntensity: 1.4,
    roughness: 0.25,
  });

  const body = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.64, 0.7), crateMat);
  body.position.y = 0.34;
  body.castShadow = true;
  body.receiveShadow = true;
  const strapL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.68, 0.74), ironMat);
  strapL.position.set(-0.28, 0.34, 0);
  const strapR = strapL.clone();
  strapR.position.x = 0.28;
  fallback.add(body, strapL, strapR);

  slotHandles.push(attachOptionalGlbSlot('propWeaponCache', g, fallback, 0.9, 0));

  const beacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 0), glowMat);
  beacon.position.y = 1.1;
  beacon.name = 'cacheBeacon';

  const light = new THREE.PointLight(0xff4a2b, 1.8, 4.5, 1.8);
  light.position.y = 1.1;

  g.add(beacon, light);
  return g;
}

/**
 * Decorative weathered pirate shipwreck hull & leaning broken mast off the eastern reef for horizon realism.
 */
function buildShipwreckSilhouette(x: number, z: number, rotY: number, tex: RealisticTextureBank): THREE.Group {
  const g = new THREE.Group();
  const woodMat = makeStandardMat(tex.wood, { color: 0x523926, roughness: 0.9, normalScale: 1.1 });
  const sailMat = makeStandardMat(tex.fabric, { color: 0xcabca1, roughness: 0.94, side: THREE.DoubleSide });

  const hull = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.3, 4.8, 10), woodMat);
  hull.rotation.z = Math.PI / 2;
  hull.rotation.x = 0.32;
  hull.scale.set(0.65, 1.0, 0.95);
  hull.position.y = 0.22;
  hull.castShadow = true;

  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.14, 4.4, 8), woodMat);
  mast.position.set(-0.4, 2.1, 0);
  mast.rotation.z = 0.22;
  mast.castShadow = true;

  const yard = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 2.5, 8), woodMat);
  yard.rotation.x = Math.PI / 2;
  yard.position.set(-0.75, 3.1, 0);

  const sail = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 1.5, 4, 4), sailMat);
  sail.position.set(-0.82, 2.35, 0.15);
  sail.rotation.y = Math.PI / 2;
  sail.rotation.z = 0.15;
  sail.castShadow = true;

  g.add(hull, mast, yard, sail);
  g.position.set(x, -0.1, z);
  g.rotation.y = rotY;
  return g;
}

/**
 * Realistic Sunset Stone Sanctuary Podium with carved podium slabs, iron pirate cage,
 * burning braziers with warm point lights & coastal palms.
 */
function buildPodiumScene(tex: RealisticTextureBank, swayList: THREE.Object3D[]): THREE.Group {
  const g = new THREE.Group();

  // Sculpted sand & stone victory island at z = 60
  g.add(buildSculptedIsland(0, 0, 7.8, 7.6, 0.1, true, 99, tex));

  const stoneMat = makeStandardMat(tex.stoneWall, { color: 0xc9bca5, roughness: 0.86, normalScale: 1.2 });
  const floor = new THREE.Mesh(new THREE.CylinderGeometry(6.2, 6.8, 0.45, 32), stoneMat);
  floor.position.y = -0.18;
  floor.receiveShadow = true;
  g.add(floor);

  const goldMat = makeStandardMat(tex.goldBronze, { color: 0xf4c75c, roughness: 0.32, metalness: 0.85 });
  const silverMat = makeStandardMat(tex.castIron, { color: 0xbac4cf, roughness: 0.34, metalness: 0.82 });
  const bronzeMat = makeStandardMat(tex.goldBronze, { color: 0xb87644, roughness: 0.42, metalness: 0.78 });

  const specs = [
    { x: 0, h: 1.5, w: 1.75, trim: goldMat },
    { x: -2.05, h: 1.0, w: 1.6, trim: silverMat },
    { x: 2.05, h: 0.65, w: 1.6, trim: bronzeMat },
  ];
  for (const s of specs) {
    const stand = new THREE.Mesh(new THREE.BoxGeometry(s.w, s.h, 1.55), stoneMat);
    stand.position.set(s.x, s.h / 2, 0);
    stand.castShadow = true;
    stand.receiveShadow = true;

    const cap = new THREE.Mesh(new THREE.BoxGeometry(s.w + 0.14, 0.14, 1.68), s.trim);
    cap.position.set(s.x, s.h - 0.05, 0);
    cap.castShadow = true;
    cap.receiveShadow = true;
    g.add(stand, cap);
  }

  // 4th place forged iron pirate cage
  const cage = new THREE.Group();
  cage.position.set(4.1, 0, 0.6);
  const barMat = makeStandardMat(tex.castIron, { color: 0x3b4048, roughness: 0.42, metalness: 0.86 });
  const basePlate = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.02, 0.14, 18), barMat);
  basePlate.position.y = 0.07;
  const topPlate = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.95, 0.14, 18), barMat);
  topPlate.position.y = 2.15;
  cage.add(basePlate, topPlate);
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2;
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.1, 8), barMat);
    bar.position.set(Math.cos(ang) * 0.86, 1.1, Math.sin(ang) * 0.86);
    bar.castShadow = true;
    cage.add(bar);
  }
  g.add(cage);

  // Two burning iron torch braziers flanking the podium (layered translucent flames + glowing embers)
  const emberMat = new THREE.MeshStandardMaterial({
    color: 0xff5a12,
    emissive: 0xff3c00,
    emissiveIntensity: 2.0,
    roughness: 0.6,
  });
  const outerFlameMat = new THREE.MeshBasicMaterial({
    color: 0xff6e1a,
    transparent: true,
    opacity: 0.82,
  });
  const innerFlameMat = new THREE.MeshBasicMaterial({
    color: 0xffe27a,
    transparent: true,
    opacity: 0.92,
  });
  for (const bx of [-3.6, 3.6]) {
    const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.28, 1.3, 12), barMat);
    stand.position.set(bx, 0.65, -1.6);
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.2, 0.32, 14), barMat);
    bowl.position.set(bx, 1.38, -1.6);
    const embers = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 6), emberMat);
    embers.scale.set(1, 0.4, 1);
    embers.position.set(bx, 1.5, -1.6);
    const outerFlame = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.68, 9), outerFlameMat);
    outerFlame.position.set(bx, 1.82, -1.6);
    const innerFlame = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.46, 8), innerFlameMat);
    innerFlame.position.set(bx, 1.72, -1.6);
    const fireLight = new THREE.PointLight(0xff8a30, 3.2, 9.5, 1.6);
    fireLight.position.set(bx, 2.0, -1.6);
    g.add(stand, bowl, embers, outerFlame, innerFlame, fireLight);
  }

  g.add(buildRealisticPalmTree(-4.8, 0, -2.9, 0.95, tex, swayList));
  g.add(buildRealisticPalmTree(4.9, 0, -3.1, 0.9, tex, swayList));

  g.position.set(0, 0, 60);
  g.visible = false;
  return g;
}

export function buildPirateBoardScene(
  scene: THREE.Scene,
  graph: BoardGraph,
  sunDirection = new THREE.Vector3(-0.62, 0.42, 0.66).normalize(),
): BoardVisualHandles {
  const tex = getRealisticTextureBank();
  const boardGroup = new THREE.Group();
  scene.add(boardGroup);

  const swayPalms: THREE.Object3D[] = [];
  const slotHandles: GlbAttachmentHandle[] = [];

  // ── Realistic Animated Caribbean Ocean (Fresnel + Shoreline Foam + Sun Glitter) ──
  const oceanHandle: RealisticOceanHandle = createRealisticOcean(sunDirection);
  boardGroup.add(oceanHandle.mesh);

  // ── Sculpted Heightfield Islands Matching Graph Clusters ──
  boardGroup.add(buildSculptedIsland(-2.0, 5.4, 12.2, 4.4, 0.45, false, 11, tex)); // South Main
  boardGroup.add(buildSculptedIsland(-9.6, 1.6, 3.6, 5.6, 0.52, false, 23, tex));  // West Corridor
  boardGroup.add(buildSculptedIsland(9.8, -1.6, 3.6, 5.2, 0.72, false, 37, tex));  // East Palm Isle
  boardGroup.add(buildSculptedIsland(-1.5, -6.5, 9.5, 3.4, 0.85, false, 53, tex)); // North Fortress
  boardGroup.add(buildSculptedIsland(1.4, -0.2, 5.4, 4.2, 0.24, true, 71, tex));   // Central Sandbar Lagoon

  // ── Pirate Taverns, Realistic Palms, Naval Cannon & Distant Shipwreck ──
  boardGroup.add(buildPirateHouse(-11.0, 0.42, 8.6, 0.55, tex, slotHandles));
  boardGroup.add(buildPirateHouse(1.8, 0.82, -9.4, -0.12, tex, slotHandles));

  boardGroup.add(buildRealisticPalmTree(-11.4, 0.48, 4.6, 1.05, tex, swayPalms));
  boardGroup.add(buildRealisticPalmTree(11.6, 0.68, 2.8, 1.1, tex, swayPalms));
  boardGroup.add(buildRealisticPalmTree(11.2, 0.68, -5.2, 0.92, tex, swayPalms));
  boardGroup.add(buildRealisticPalmTree(-7.6, 0.82, -8.3, 1.12, tex, swayPalms));
  boardGroup.add(buildRealisticPalmTree(6.8, 0.82, -8.8, 0.95, tex, swayPalms));
  boardGroup.add(buildRealisticPalmTree(3.5, 0.42, 8.4, 0.88, tex, swayPalms));

  boardGroup.add(buildPirateCannon(8.0, 0.42, 3.2, -8.6, -4.6, tex, slotHandles));
  boardGroup.add(buildShipwreckSilhouette(17.8, -9.4, -0.55, tex));

  // Distant sea stacks / jagged seamless basalt rocks for oceanic horizon depth
  const stackMat = makeStandardMat(tex.cliff, { color: 0x857f76, roughness: 0.9, normalScale: 1.4 });
  const stackSpecs = [
    [-19.5, -12.5, 3.8, 4.4],
    [22.0, -14.2, 4.2, 5.1],
    [-18.0, 11.2, 2.8, 2.6],
    [18.5, 10.6, 3.1, 3.0],
    [-4.5, -18.5, 4.5, 3.8],
  ];
  for (let i = 0; i < stackSpecs.length; i++) {
    const [rx, rz, rw, rh] = stackSpecs[i];
    const geo = new THREE.ConeGeometry(rw, rh, 12, 4);
    const gp = geo.attributes.position;
    for (let v = 0; v < gp.count; v++) {
      const vx = gp.getX(v);
      const vy = gp.getY(v);
      const vz = gp.getZ(v);
      const ang = Math.atan2(vz, vx);
      const disp =
        1 +
        0.16 * Math.sin(ang * 3 + i * 1.4) +
        0.1 * Math.cos(ang * 5 + vy * 0.9 - i);
      gp.setXYZ(v, vx * disp, vy, vz * disp);
    }
    geo.computeVertexNormals();
    const rock = new THREE.Mesh(geo, stackMat);
    rock.position.set(rx, rh * 0.32 - 0.5, rz);
    rock.rotation.y = i * 1.1;
    rock.castShadow = true;
    rock.receiveShadow = true;
    boardGroup.add(rock);
  }

  // Circling seabirds silhouette high above the archipelago
  const gullGroup = new THREE.Group();
  const gullMat = new THREE.MeshStandardMaterial({ color: 0xf4eee2, roughness: 0.8, side: THREE.DoubleSide });
  const gulls: { group: THREE.Group; wingL: THREE.Mesh; wingR: THREE.Mesh; radius: number; height: number; speed: number; phase: number }[] = [];
  for (let i = 0; i < 5; i++) {
    const gg = new THREE.Group();
    const wingGeo = new THREE.PlaneGeometry(0.45, 0.16);
    wingGeo.translate(0.22, 0, 0);
    const wingL = new THREE.Mesh(wingGeo, gullMat);
    wingL.rotation.x = -Math.PI / 2;
    const wingR = new THREE.Mesh(wingGeo, gullMat);
    wingR.rotation.x = -Math.PI / 2;
    wingR.scale.x = -1;
    gg.add(wingL, wingR);
    gullGroup.add(gg);
    gulls.push({
      group: gg,
      wingL,
      wingR,
      radius: 10 + i * 2.4,
      height: 8.5 + (i % 3) * 1.6,
      speed: 0.28 + i * 0.04,
      phase: i * 1.35,
    });
  }
  boardGroup.add(gullGroup);

  // ── Wooden Plank Suspension Bridges & Cobblestone Trails ──
  const woodBridgeMat = makeStandardMat(tex.wood, { color: 0x825836, roughness: 0.85, normalScale: 1.15 });
  const cobblePathMat = makeStandardMat(tex.cobble, { color: 0xc2b59b, roughness: 0.88, normalScale: 1.25 });
  const bronzeArrowMat = makeStandardMat(tex.goldBronze, { color: 0xe6be68, roughness: 0.34, metalness: 0.82 });
  const ropeMat = new THREE.MeshStandardMaterial({ color: 0xa6895b, roughness: 0.94 });

  for (const node of graph.nodes) {
    for (const edge of node.edges) {
      if (edge.moveType === 'cannon') continue;
      const target = graph.getNode(edge.to);
      const start = new THREE.Vector3(node.x, node.y - 0.04, node.z);
      const end = new THREE.Vector3(target.x, target.y - 0.04, target.z);
      const diff = new THREE.Vector3().subVectors(end, start);
      const dist = diff.length();
      const mid = new THREE.Vector3().addVectors(start, end).multiplyScalar(0.5);
      const usableLen = Math.max(0.25, dist - 1.3);

      if (edge.moveType === 'bridge') {
        // Individual weathered oak bridge planks + posts + sagging hemp ropes
        const bridgeRoot = new THREE.Group();
        bridgeRoot.position.copy(mid);
        bridgeRoot.lookAt(end);

        const plankCount = Math.max(4, Math.floor(usableLen / 0.34));
        const stepZ = usableLen / plankCount;
        for (let p = 0; p < plankCount; p++) {
          const zOff = -usableLen / 2 + (p + 0.5) * stepZ;
          const archY = Math.sin(((p + 0.5) / plankCount) * Math.PI) * 0.09;
          const plank = new THREE.Mesh(
            new THREE.BoxGeometry(1.06, 0.09, stepZ * 0.82),
            woodBridgeMat,
          );
          plank.position.set(0, archY, zOff);
          plank.rotation.z = (hash1(node.id * 31 + p) - 0.5) * 0.04;
          plank.castShadow = true;
          plank.receiveShadow = true;
          bridgeRoot.add(plank);
        }

        // End bridge posts & handrail ropes
        for (const sx of [-0.52, 0.52]) {
          for (const sz of [-usableLen / 2 + 0.05, usableLen / 2 - 0.05]) {
            const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.72, 8), woodBridgeMat);
            post.position.set(sx, 0.3, sz);
            post.castShadow = true;
            bridgeRoot.add(post);
          }
          const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, usableLen, 6), ropeMat);
          rope.rotation.x = Math.PI / 2;
          rope.position.set(sx, 0.54, 0);
          bridgeRoot.add(rope);
        }
        boardGroup.add(bridgeRoot);
      } else {
        const deck = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.1, usableLen), cobblePathMat);
        deck.position.copy(mid);
        deck.lookAt(end);
        deck.receiveShadow = true;
        boardGroup.add(deck);
      }

      // Carved bronze directional arrowhead embedded along path
      const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.32, 4), bronzeArrowMat);
      arrow.position.copy(mid).add(new THREE.Vector3(0, 0.11, 0));
      arrow.lookAt(end.x, mid.y + 0.11, end.z);
      arrow.rotateX(Math.PI / 2);
      arrow.castShadow = true;
      boardGroup.add(arrow);
    }
  }

  // ── Carved Stone & Bronze-Inlaid Board Space Medallions ──
  const tileColors: Record<BoardNodeType, { accent: string; ring: string }> = {
    start: { accent: '#c9a66b', ring: '#7a5a2c' },
    key: { accent: '#e0aa3e', ring: '#8a5d14' },
    heal: { accent: '#3d8f5c', ring: '#1f5232' },
    item: { accent: '#3b73a8', ring: '#1e4266' },
    skull: { accent: '#a83c32', ring: '#591b16' },
    event: { accent: '#754ca6', ring: '#3d245e' },
    reaper: { accent: '#5d646e', ring: '#2e333a' },
    graveyard: { accent: '#687875', ring: '#384240' },
  };

  const nodeMeshes = new Map<number, { mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial }>();
  const tileSideMat = makeStandardMat(tex.stoneWall, { color: 0xa69b86, roughness: 0.88, normalScale: 1.1 });
  const tileRimMat = makeStandardMat(tex.goldBronze, { color: 0xb8965a, roughness: 0.44, metalness: 0.72 });

  for (const node of graph.nodes) {
    const palette = tileColors[node.type];
    const { map, bumpMap } = createRealisticTileTexture(node.type, palette.accent, palette.ring);
    const topMat = new THREE.MeshStandardMaterial({
      map,
      bumpMap,
      bumpScale: 0.045,
      roughness: 0.62,
      metalness: 0.12,
    });
    const geo = new THREE.CylinderGeometry(0.92, 1.04, 0.2, 24);
    const mesh = new THREE.Mesh(geo, [tileSideMat, topMat, tileSideMat]);
    mesh.position.set(node.x, node.y - 0.08, node.z);
    mesh.receiveShadow = true;
    mesh.castShadow = true;

    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.93, 0.055, 8, 28), tileRimMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.set(node.x, node.y + 0.015, node.z);
    rim.receiveShadow = true;

    boardGroup.add(mesh, rim);
    nodeMeshes.set(node.id, { mesh, mat: topMat });
  }

  // ── Treasure Chest, Weapon Cache & Golden Navigation Wisps ──
  const chestGroup = buildTreasureChest(tex, slotHandles);
  boardGroup.add(chestGroup);

  const weaponCacheGroup = buildWeaponCache(tex, slotHandles);
  boardGroup.add(weaponCacheGroup);

  const pathBeads: THREE.Mesh[] = [];
  const beadMat = new THREE.MeshStandardMaterial({
    color: 0xffdf78,
    emissive: 0xffa61a,
    emissiveIntensity: 1.35,
    roughness: 0.2,
    metalness: 0.5,
  });
  for (let i = 0; i < 18; i++) {
    const bead = new THREE.Mesh(new THREE.OctahedronGeometry(0.13, 1), beadMat);
    bead.visible = false;
    boardGroup.add(bead);
    pathBeads.push(bead);
  }

  const fxGroup = new THREE.Group();
  boardGroup.add(fxGroup);

  const podiumGroup = buildPodiumScene(tex, swayPalms);
  scene.add(podiumGroup);

  let currentGuidePoints: THREE.Vector3[] = [];

  return {
    ready: Promise.all(slotHandles.map((handle) => handle.ready)),
    boardGroup,
    oceanMesh: oceanHandle.mesh,
    oceanMat: oceanHandle.material,
    chestGroup,
    weaponCacheGroup,
    pathBeads,
    nodeMeshes,
    podiumGroup,
    fxGroup,
    updateVisuals(time: number, bloodTide: boolean) {
      oceanHandle.update(time, bloodTide);

      // Gentle tropical wind swaying coconut palm crowns
      for (let i = 0; i < swayPalms.length; i++) {
        const crown = swayPalms[i];
        crown.rotation.z = Math.sin(time * 1.45 + i * 1.1) * 0.065;
        crown.rotation.x = Math.cos(time * 1.15 + i * 0.8) * 0.045;
      }

      // Soaring seabirds
      for (const g of gulls) {
        const a = time * g.speed + g.phase;
        g.group.position.set(
          Math.cos(a) * g.radius,
          g.height + Math.sin(time * 1.3 + g.phase) * 0.45,
          Math.sin(a) * g.radius,
        );
        g.group.rotation.y = -a;
        const flap = Math.sin(time * 6.5 + g.phase * 2) * 0.42;
        g.wingL.rotation.z = flap;
        g.wingR.rotation.z = -flap;
      }

      // Floating golden goblet above chest
      const goblet = chestGroup.getObjectByName('floatingGoblet');
      if (goblet) {
        goblet.rotation.y = time * 1.8;
        goblet.position.y = 1.14 + Math.sin(time * 3.1) * 0.12;
      }

      // Weapon cache beacon
      const beacon = weaponCacheGroup.getObjectByName('cacheBeacon');
      if (beacon) {
        beacon.rotation.y = time * 2.4;
        beacon.position.y = 1.12 + Math.sin(time * 3.8) * 0.1;
      }

      // Golden light trail guiding to treasure chest
      if (currentGuidePoints.length >= 2) {
        const segCount = currentGuidePoints.length - 1;
        for (let i = 0; i < pathBeads.length; i++) {
          const bead = pathBeads[i];
          const tGlobal = ((i / pathBeads.length) + time * 0.24) % 1;
          const segFloat = tGlobal * segCount;
          const idx = Math.min(segCount - 1, Math.floor(segFloat));
          const frac = segFloat - idx;
          bead.position.lerpVectors(currentGuidePoints[idx], currentGuidePoints[idx + 1], frac);
          bead.position.y += 0.36 + Math.sin(tGlobal * Math.PI * 6 + time * 4) * 0.08;
          bead.rotation.y = time * 3 + i;
          bead.visible = true;
        }
      } else {
        for (const bead of pathBeads) bead.visible = false;
      }
    },
    setReaperTileColor(nodeId: number, ownerColorHex: string | null) {
      const entry = nodeMeshes.get(nodeId);
      if (!entry) return;
      const accent = ownerColorHex ?? '#5d646e';
      const ring = ownerColorHex ? '#e5c17b' : '#2e333a';
      const oldMap = entry.mat.map;
      const oldBump = entry.mat.bumpMap;
      const next = createRealisticTileTexture('reaper', accent, ring);
      entry.mat.map = next.map;
      entry.mat.bumpMap = next.bumpMap;
      entry.mat.needsUpdate = true;
      oldMap?.dispose();
      oldBump?.dispose();
    },
    updatePathGuide(positions: THREE.Vector3[]) {
      currentGuidePoints = positions;
    },
    dispose() {
      oceanHandle.dispose();
      for (const h of slotHandles) h.dispose();
    },
  };
}

export function createDroppedKeyMesh(): THREE.Group {
  const tex = getRealisticTextureBank();
  const g = new THREE.Group();
  const goldMat = makeStandardMat(tex.goldBronze, {
    color: 0xffd56a,
    roughness: 0.24,
    metalness: 0.92,
  });
  goldMat.emissive = new THREE.Color(0x6e4300);
  goldMat.emissiveIntensity = 0.35;

  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.042, 10, 18), goldMat);
  ring.position.y = 0.36;
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.34, 10), goldMat);
  shaft.position.y = 0.14;
  const tooth1 = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.055, 0.045), goldMat);
  tooth1.position.set(0.07, 0.05, 0);
  const tooth2 = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.045, 0.045), goldMat);
  tooth2.position.set(0.055, 0.13, 0);
  g.add(ring, shaft, tooth1, tooth2);
  return g;
}

export function createFloatingDiceMesh(): THREE.Mesh {
  const tex = getRealisticTextureBank();
  const geo = new THREE.BoxGeometry(0.76, 0.76, 0.76);
  const mat = makeStandardMat(tex.stoneWall, {
    color: 0xf0e4ca,
    roughness: 0.36,
    metalness: 0.08,
    normalScale: 0.4,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.visible = false;
  return mesh;
}
