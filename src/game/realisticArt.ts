import * as THREE from 'three';
import { buildAstralPodium } from './astralPodium';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { fetchAsset } from '../domain/asset-load.mjs';
import { attachOptionalGlbSlot } from './assetSlots';
import type { BoardGraph } from './boardGraph';
import { boardAssetUrl } from './boardMaps';
import { getRealisticTextureBank, type RealisticTextureBank } from './pbrTextures';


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
  updateVisuals(time: number, overview: boolean, mineKeys: number): void;
  setReaperTileColor(nodeId: number, ownerColorHex: string | null): void;
  updatePathGuide(nodeIds: number[]): void;
  dispose?(): void;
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


export function buildBoardScene(scene: THREE.Scene, graph: BoardGraph, load?: { signal: AbortSignal; onProgress: (loaded: number, total: number) => void }): BoardVisualHandles {
  const tex = getRealisticTextureBank();
  const boardGroup = new THREE.Group();
  const stage = new THREE.Group();
  boardGroup.add(stage);
  const sign = document.createElement('canvas');
  sign.width = 512;
  sign.height = 128;
  const ink = sign.getContext('2d')!;
  const signTexture = new THREE.CanvasTexture(sign);
  signTexture.colorSpace = THREE.SRGBColorSpace;
  const mine = new THREE.Sprite(new THREE.SpriteMaterial({ map: signTexture, toneMapped: false }));
  mine.position.set(-50, 11, 0);
  boardGroup.add(mine);
  let displayedKeys = -1;
  scene.add(boardGroup);
  const slotHandles: ReturnType<typeof attachOptionalGlbSlot>[] = [];
  const chestGroup = buildTreasureChest(tex, slotHandles);
  const weaponCacheGroup = buildWeaponCache(tex, slotHandles);
  const fxGroup = new THREE.Group();
  boardGroup.add(chestGroup, weaponCacheGroup, fxGroup);
  const podium = buildAstralPodium();
  const podiumGroup = podium.group;
  scene.add(podiumGroup);

  const placements = graph.nodes.flatMap((node) => node.edges
    .filter((edge) => edge.moveType === 'walk')
    .map((edge) => ({ node, target: graph.getNode(edge.to) })));
  // The GLB includes the glyphs and one-way chevrons for each route.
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
  let startFlags: THREE.Object3D | undefined;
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
    startFlags = built.getObjectByName('Checkered_start_flags');
    if (startFlags) startFlags.visible = false;
    built.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return;
      object.receiveShadow = true;
      object.castShadow = !object.name.startsWith('Space_') && !object.name.startsWith('Cirrus');
    });
  });

  return {
    ready: Promise.all([ready, ...slotHandles.map((handle) => handle.ready)]),
    boardGroup,
    chestGroup,
    weaponCacheGroup,
    podiumGroup,
    fxGroup,
    updateVisuals(time, overview, mineKeys) {
      mine.scale.setScalar(overview ? 20 : 9);
      mine.scale.y /= 4;
      if (displayedKeys !== mineKeys) {
        displayedKeys = mineKeys;
        ink.clearRect(0, 0, sign.width, sign.height);
        ink.fillStyle = '#372847';
        ink.strokeStyle = '#ffd97a';
        ink.lineWidth = 8;
        ink.beginPath();
        ink.roundRect(5, 5, 502, 118, 26);
        ink.fill();
        ink.stroke();
        ink.textAlign = 'center';
        ink.textBaseline = 'middle';
        ink.font = 'bold 68px "Microsoft YaHei", sans-serif';
        ink.fillStyle = '#ffe192';
        ink.fillText(`矿山岛  ×${mineKeys}`, 256, 66, 460);
        signTexture.needsUpdate = true;
      }
      if (startFlags) startFlags.visible = overview;

      podium.update(time);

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
    dispose() {
      disposed = true;
      disposeMapAsset(stage);
      podium.dispose();
      disposeMapAsset(podiumGroup);
      claimGeometry.dispose();
      for (const ring of claimedTiles.values()) ring.material.dispose();
      guide.dispose();
      guide.geometry.dispose();
      guide.material.dispose();
      for (const handle of slotHandles) handle.dispose();
    },
  };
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
