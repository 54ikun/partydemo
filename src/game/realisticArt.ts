import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { fetchAsset } from '../domain/asset-load.mjs';
import { attachOptionalGlbSlot } from './assetSlots';
import type { BoardGraph } from './boardGraph';
import { boardAssetUrl } from './boardMaps';
import { getRealisticTextureBank, type RealisticTextureBank } from './pbrTextures';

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

export interface BoardVisualHandles {
  readonly ready: Promise<unknown>;
  boardGroup: THREE.Group;
  chestGroup: THREE.Group;
  weaponCacheGroup: THREE.Group;
  podiumGroup: THREE.Group;
  fxGroup: THREE.Group;
  updateVisuals(time: number, bloodTide: boolean): void;
  setReaperTileColor(nodeId: number, ownerColorHex: string | null): void;
  updatePathGuide(nodeIds: number[]): void;
  playCrane(name: string, time: number): void;
  playWorm(position: THREE.Vector3, time: number): void;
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
function buildTreasureChest(
  tex: RealisticTextureBank,
  slotHandles: ReturnType<typeof attachOptionalGlbSlot>[],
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
  slotHandles: ReturnType<typeof attachOptionalGlbSlot>[],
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

export function buildBoardScene(scene: THREE.Scene, graph: BoardGraph, load?: { signal: AbortSignal; onProgress: (loaded: number, total: number) => void }): BoardVisualHandles {
  const tex = getRealisticTextureBank();
  const boardGroup = new THREE.Group();
  const stage = new THREE.Group();
  boardGroup.add(stage);
  scene.add(boardGroup);
  const swayPalms: THREE.Object3D[] = [];
  const slotHandles: ReturnType<typeof attachOptionalGlbSlot>[] = [];
  const chestGroup = buildTreasureChest(tex, slotHandles);
  const weaponCacheGroup = buildWeaponCache(tex, slotHandles);
  const fxGroup = new THREE.Group();
  boardGroup.add(chestGroup, weaponCacheGroup, fxGroup);
  const podiumGroup = buildPodiumScene(tex, swayPalms);
  scene.add(podiumGroup);

  const placements = graph.nodes.flatMap((node) => node.edges
    .filter((edge) => edge.moveType === 'walk')
    .map((edge) => ({ node, target: graph.getNode(edge.to) })));
  const arrows = new THREE.InstancedMesh(
    new THREE.ShapeGeometry(new THREE.Shape([
      new THREE.Vector2(-0.16, -0.2),
      new THREE.Vector2(0.16, -0.2),
      new THREE.Vector2(0, 0.22),
    ])),
    new THREE.MeshBasicMaterial({ color: graph.map === 'pirate' ? 0xf1ca84 : 0xe7c18a, side: THREE.DoubleSide }),
    placements.length,
  );
  const arrow = new THREE.Object3D();
  arrow.rotation.order = 'YXZ';
  arrow.rotation.x = -Math.PI / 2;
  placements.forEach(({ node, target }, index) => {
    arrow.position.set((node.x + target.x) / 2, (node.y + target.y) / 2 + 0.12, (node.z + target.z) / 2);
    arrow.rotation.y = -Math.atan2(target.x - node.x, node.z - target.z);
    arrow.updateMatrix();
    arrows.setMatrixAt(index, arrow.matrix);
  });
  arrows.computeBoundingSphere();
  boardGroup.add(arrows);

  const tileIcons = makeTileIcons(graph);
  boardGroup.add(tileIcons);
  const claimGeometry = new THREE.RingGeometry(0.78, 0.96, 32);
  claimGeometry.rotateX(-Math.PI / 2);
  const claimedTiles = new Map<number, THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>>();
  const dashInterval = 0.54;
  const maxDashes = placements.reduce((total, { node, target }) => total
    + Math.ceil(Math.hypot(target.x - node.x, target.z - node.z) / dashInterval), 0);
  const guide = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(0.13, 0.34).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xe9ba52, opacity: 0.82, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, toneMapped: false }),
    maxDashes,
  );
  guide.count = 0;
  guide.frustumCulled = false;
  const guideDash = new THREE.Object3D();
  boardGroup.add(guide);

  let disposed = false;
  let tideProgress = 0;
  let lastUpdate = 0;
  let tidalWater: THREE.Object3D | undefined;
  let worm: THREE.Object3D | undefined;
  let wormStarted = -Infinity;
  const wormTarget = new THREE.Vector3();
  const waterMaterials = new Set<THREE.MeshStandardMaterial>();
  const waterBlue = new THREE.Color(0x27aeb8);
  const waterRed = new THREE.Color(0xa81c26);
  const mobile = matchMedia('(pointer: coarse)').matches;
  const url = boardAssetUrl(graph.map, 'glb').replace(/\.glb$/, mobile ? '.mobile.glb' : '.glb');
  const ready = (async () => {
    const loader = new GLTFLoader();
    if (mobile) {
      const { MeshoptDecoder } = await import('three/addons/libs/meshopt_decoder.module.js');
      loader.setMeshoptDecoder(MeshoptDecoder);
    }
    const bytes = await fetchAsset(url, load);
    load?.signal.throwIfAborted();
    return loader.parseAsync(bytes, url.slice(0, url.lastIndexOf('/') + 1));
  })().then(({ scene: built }) => {
    if (disposed || load?.signal.aborted) {
      disposeMapAsset(built);
      return;
    }
    stage.add(built);
    tidalWater = built.getObjectByName('TidalWater');
    worm = built.getObjectByName('SandWorm');
    if (worm) {
      worm.visible = false;
      const size = new THREE.Box3().setFromObject(worm).getSize(new THREE.Vector3());
      worm.scale.setScalar(4 / Math.max(size.x, size.y, size.z));
    }
    built.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      object.receiveShadow = true;
    });
    if (graph.map === 'wreck') {
      built.getObjectByName('Environment')?.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        // GLTFLoader splits the exported material batches into separate meshes.
        // Exclude oil, glass and fades so they do not cast solid silhouettes.
        const materials: THREE.Material[] = Array.isArray(object.material) ? object.material : [object.material];
        object.castShadow = materials.every(mat => !mat.transparent && !/oil|glass|fade/i.test(mat.name));
      });
    }
    tidalWater?.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      const materials: THREE.Material[] = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) {
        if (material instanceof THREE.MeshStandardMaterial && /water/i.test(material.name)) {
          waterMaterials.add(material);
        }
      }
    });
  });
  const cranes = new Map<string, number>();

  return {
    ready: Promise.all([ready, ...slotHandles.map((handle) => handle.ready)]),
    boardGroup,
    chestGroup,
    weaponCacheGroup,
    podiumGroup,
    fxGroup,
    updateVisuals(time, bloodTide) {
      const dt = Math.max(0, Math.min(time - lastUpdate, 0.1));
      lastUpdate = time;
      if (tidalWater) {
        const direction = bloodTide ? 1 : -1;
        tideProgress = THREE.MathUtils.clamp(tideProgress + dt * direction / graph.riseSeconds, 0, 1);
        tidalWater.position.y = tideProgress * graph.waterRise;
        for (const water of waterMaterials) water.color.copy(waterBlue).lerp(waterRed, tideProgress);
      }

      for (const [name, started] of cranes) {
        const crane = stage.getObjectByName(name);
        const t = time - started;
        if (crane) crane.position.y = t < 1.3 ? -0.6 * Math.sin(t / 1.3 * Math.PI) : 0;
        if (t >= 1.3) cranes.delete(name);
      }
      if (worm) {
        const t = (time - wormStarted) / 1.1;
        worm.visible = t >= 0 && t < 1;
        if (worm.visible) {
          const rise = Math.sin(Math.PI * t);
          worm.position.copy(wormTarget);
          worm.position.y += -2.2 + rise * 2.4;
          worm.rotation.x = -0.38 * rise;
        }
      }

      for (const [index, crown] of swayPalms.entries()) {
        crown.rotation.z = Math.sin(time * 1.45 + index * 1.1) * 0.065;
        crown.rotation.x = Math.cos(time * 1.15 + index * 0.8) * 0.045;
      }

      const goblet = chestGroup.getObjectByName('floatingGoblet');
      if (goblet) {
        goblet.rotation.y = time * 1.8;
        goblet.position.y = 1.14 + Math.sin(time * 3.1) * 0.12;
      }
      const beacon = weaponCacheGroup.getObjectByName('cacheBeacon');
      if (beacon) {
        beacon.rotation.y = time * 2.4;
        beacon.position.y = 1.12 + Math.sin(time * 3.8) * 0.1;
      }
    },
    setReaperTileColor(nodeId, ownerColorHex) {
      const current = claimedTiles.get(nodeId);
      if (current) {
        current.removeFromParent();
        current.material.dispose();
        claimedTiles.delete(nodeId);
      }
      if (!ownerColorHex) return;
      const node = graph.getNode(nodeId);
      const ring = new THREE.Mesh(claimGeometry, new THREE.MeshBasicMaterial({ color: ownerColorHex }));
      ring.position.set(node.x, node.y + 0.08, node.z);
      boardGroup.add(ring);
      claimedTiles.set(nodeId, ring);
    },
    updatePathGuide(nodeIds) {
      let count = 0;
      for (let i = 1; i < nodeIds.length; i++) {
        const from = graph.getNode(nodeIds[i - 1]);
        const to = graph.getNode(nodeIds[i]);
        if (!from.edges.some((edge) => edge.to === to.id && edge.moveType === 'walk')) continue;
        const distance = Math.hypot(to.x - from.x, to.z - from.z);
        guideDash.rotation.y = Math.atan2(to.x - from.x, to.z - from.z);
        for (let along = 0.85; along < distance - 0.68; along += dashInterval) {
          const t = along / distance;
          guideDash.position.set(THREE.MathUtils.lerp(from.x, to.x, t), THREE.MathUtils.lerp(from.y, to.y, t) + 0.07,
            THREE.MathUtils.lerp(from.z, to.z, t));
          guideDash.updateMatrix();
          guide.setMatrixAt(count++, guideDash.matrix);
        }
      }
      guide.count = count;
      guide.instanceMatrix.needsUpdate = true;
    },
    playCrane(name, time) {
      cranes.set(name, time);
    },
    playWorm(position, time) {
      wormTarget.copy(position);
      wormStarted = time;
    },
    dispose() {
      disposed = true;
      disposeMapAsset(stage);
      disposeMapAsset(tileIcons);
      arrows.geometry.dispose();
      arrows.material.dispose();
      claimGeometry.dispose();
      for (const ring of claimedTiles.values()) ring.material.dispose();
      guide.dispose();
      guide.geometry.dispose();
      guide.material.dispose();
      for (const handle of slotHandles) handle.dispose();
    },
  };
}

function makeTileIcons(graph: BoardGraph): THREE.Group {
  const group = new THREE.Group();
  const appearances = {
    start: ['▲', '#2a614f'],
    key: ['◆', '#835116'],
    heal: ['✚', '#27784b'],
    item: ['■', '#285a90'],
    skull: ['×', '#973129'],
    event: ['!', '#793795'],
    reaper: ['♟', '#333652'],
  } as const;
  const marker = new THREE.Object3D();
  marker.rotation.x = -Math.PI / 2;
  for (const [type, [glyph, color]] of Object.entries(appearances)) {
    const nodes = graph.nodes.filter((node) => node.type === type);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = color;
    ctx.font = 'bold 49px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(glyph, 32, 33);
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    const icons = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.08, 1.08),
      new THREE.MeshBasicMaterial({ map, alphaTest: 0.35, toneMapped: false }), nodes.length);
    nodes.forEach((node, index) => {
      marker.position.set(node.x, node.y + 0.075, node.z);
      marker.updateMatrix();
      icons.setMatrixAt(index, marker.matrix);
    });
    icons.computeBoundingSphere();
    group.add(icons);
  }
  return group;
}

function disposeMapAsset(root: THREE.Object3D): void {
  const disposed = new Set<THREE.Texture>();
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    object.geometry.dispose();
    const materials: (THREE.MeshStandardMaterial | THREE.MeshBasicMaterial)[] = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      const map = material.map;
      if (map && !disposed.has(map)) {
        map.dispose();
        if (typeof ImageBitmap !== 'undefined' && map.image instanceof ImageBitmap) map.image.close();
        disposed.add(map);
      }
      material.dispose();
    }
  });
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
