import * as THREE from 'three';
import type { BoardNodeType } from './types';

export interface PbrMaterialMaps {
  map: THREE.DataTexture;
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
}

export interface RealisticTextureBank {
  sand: PbrMaterialMaps;
  grass: PbrMaterialMaps;
  cliff: PbrMaterialMaps;
  wood: PbrMaterialMaps;
  stoneWall: PbrMaterialMaps;
  roofTile: PbrMaterialMaps;
  castIron: PbrMaterialMaps;
  goldBronze: PbrMaterialMaps;
  fabric: PbrMaterialMaps;
  leather: PbrMaterialMaps;
  cobble: PbrMaterialMaps;
  dispose(): void;
}

// Deterministic tileable value noise + FBM (seamless over integer periods)
function hash2(ix: number, iy: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

function tileNoise(u: number, v: number, period: number, seed: number): number {
  const x = ((u % 1) + 1) % 1 * period;
  const y = ((v % 1) + 1) % 1 * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = smoothstep(x - ix);
  const fy = smoothstep(y - iy);
  const ix1 = (ix + 1) % period;
  const iy1 = (iy + 1) % period;

  const a = hash2(ix, iy, seed);
  const b = hash2(ix1, iy, seed);
  const c = hash2(ix, iy1, seed);
  const d = hash2(ix1, iy1, seed);

  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

function tileFbm(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += tileNoise(u, v, p, seed + i * 31) * amp;
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / norm;
}

function tileVoronoi(u: number, v: number, cells: number, seed: number): { f1: number; edge: number; cellVal: number } {
  const x = ((u % 1) + 1) % 1 * cells;
  const y = ((v % 1) + 1) % 1 * cells;
  const ix = Math.floor(x);
  const iy = Math.floor(y);

  let d1 = 99;
  let d2 = 99;
  let bestCell = 0;

  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const cx = (ix + ox + cells) % cells;
      const cy = (iy + oy + cells) % cells;
      const px = ix + ox + 0.15 + hash2(cx, cy, seed) * 0.7;
      const py = iy + oy + 0.15 + hash2(cx, cy, seed + 19) * 0.7;
      const dx = px - x;
      const dy = py - y;
      const d = Math.hypot(dx, dy);
      if (d < d1) {
        d2 = d1;
        d1 = d;
        bestCell = hash2(cx, cy, seed + 73);
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  return { f1: d1, edge: d2 - d1, cellVal: bestCell };
}

function buildPbrPack(
  size: number,
  normalStrength: number,
  repeatX: number,
  repeatY: number,
  sampler: (u: number, v: number) => { r: number; g: number; b: number; h: number; rough: number },
): PbrMaterialMaps {
  const albedo = new Uint8Array(size * size * 4);
  const rough = new Uint8Array(size * size * 4);
  const height = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const s = sampler(u, v);
      const idx = y * size + x;
      height[idx] = s.h;

      const i4 = idx * 4;
      albedo[i4] = Math.max(0, Math.min(255, Math.round(s.r * 255)));
      albedo[i4 + 1] = Math.max(0, Math.min(255, Math.round(s.g * 255)));
      albedo[i4 + 2] = Math.max(0, Math.min(255, Math.round(s.b * 255)));
      albedo[i4 + 3] = 255;

      const rv = Math.max(0, Math.min(255, Math.round(s.rough * 255)));
      rough[i4] = rv;
      rough[i4 + 1] = rv;
      rough[i4 + 2] = rv;
      rough[i4 + 3] = 255;
    }
  }

  // Sobel-like tangent-space normal map from seamless heightfield
  const normals = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;

      const hL = height[y * size + xm];
      const hR = height[y * size + xp];
      const hD = height[ym * size + x];
      const hU = height[yp * size + x];

      const dx = (hL - hR) * normalStrength;
      const dy = (hD - hU) * normalStrength;
      const dz = 1.0;
      const invLen = 1 / Math.hypot(dx, dy, dz);

      const i4 = (y * size + x) * 4;
      normals[i4] = Math.round(((dx * invLen) * 0.5 + 0.5) * 255);
      normals[i4 + 1] = Math.round(((dy * invLen) * 0.5 + 0.5) * 255);
      normals[i4 + 2] = Math.round(((dz * invLen) * 0.5 + 0.5) * 255);
      normals[i4 + 3] = 255;
    }
  }

  const configure = (data: Uint8Array, isColor: boolean): THREE.DataTexture => {
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = 4;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    map: configure(albedo, true),
    normalMap: configure(normals, false),
    roughnessMap: configure(rough, false),
  };
}

let cachedBank: RealisticTextureBank | null = null;

export function getRealisticTextureBank(): RealisticTextureBank {
  if (cachedBank) return cachedBank;

  const S = 256;

  // 1. Tropical beach sand (wind ripples + fine shells + damp variation)
  const sand = buildPbrPack(S, 3.2, 4, 4, (u, v) => {
    const warp = tileFbm(u, v, 4, 3, 11) * 0.14;
    const ripple = Math.sin((u * 10 + warp * 5) * Math.PI * 2) * 0.5 + 0.5;
    const macro = tileFbm(u, v, 4, 4, 17);
    const grain = tileNoise(u, v, 64, 29);
    const shell = tileNoise(u, v, 48, 43) > 0.965 ? 0.14 : 0;
    const h = ripple * 0.38 + macro * 0.35 + grain * 0.27;
    const tone = 0.84 + macro * 0.14 + ripple * 0.05 + (grain - 0.5) * 0.08;
    return {
      r: Math.min(1, 0.85 * tone + shell),
      g: Math.min(1, 0.74 * tone + shell * 0.9),
      b: Math.min(1, 0.55 * tone + shell * 0.8),
      h,
      rough: 0.72 + grain * 0.2 - ripple * 0.06,
    };
  });

  // 2. Caribbean coastal grass & mossy soil
  const grass = buildPbrPack(S, 4.2, 4, 4, (u, v) => {
    const patch = tileFbm(u, v, 4, 4, 101);
    const blades = tileFbm(u, v, 16, 3, 113);
    const fine = tileNoise(u, v, 64, 127);
    const dryMix = Math.max(0, (patch - 0.52) * 1.9);
    const h = blades * 0.65 + fine * 0.35;
    const r = 0.24 + dryMix * 0.22 + blades * 0.11;
    const g = 0.38 + (1 - dryMix) * 0.14 + blades * 0.14;
    const b = 0.14 + dryMix * 0.07 + fine * 0.04;
    return { r, g, b, h, rough: 0.82 + (1 - blades) * 0.14 };
  });

  // 3. Volcanic coastal cliff rock (layered basalt + fractured crevices)
  const cliff = buildPbrPack(S, 7.5, 3, 2, (u, v) => {
    const vor = tileVoronoi(u, v, 6, 211);
    const strata = Math.sin((v * 8 + tileFbm(u, v, 4, 3, 223) * 1.6) * Math.PI * 2) * 0.5 + 0.5;
    const grit = tileFbm(u, v, 16, 3, 229);
    const crack = Math.min(1, vor.edge * 5.2);
    const h = crack * (0.55 + strata * 0.25 + grit * 0.2);
    const shade = (0.28 + vor.cellVal * 0.14 + strata * 0.08 + grit * 0.08) * (0.45 + 0.55 * crack);
    const moss = v > 0.65 && grit > 0.56 ? (v - 0.65) * 0.5 : 0;
    return {
      r: shade * 1.04 - moss * 0.08,
      g: shade * 0.98 + moss * 0.16,
      b: shade * 0.92 - moss * 0.1,
      h,
      rough: 0.78 + (1 - crack) * 0.18,
    };
  });

  // 4. Weathered ship oak planks (boards + nail holes + warped wood grain)
  const wood = buildPbrPack(S, 5.0, 2, 2, (u, v) => {
    const plankCount = 5;
    const plankPos = v * plankCount;
    const plankIdx = Math.floor(plankPos);
    const plankFrac = plankPos - plankIdx;
    const seam = Math.min(plankFrac, 1 - plankFrac);
    const seamMask = Math.min(1, seam * 24);
    const plankOffset = hash2(plankIdx, 3, 307);

    const warp = tileFbm(u + plankOffset, v, 4, 3, 311) * 0.22;
    const rings = Math.sin(((v * 18 + warp * 9) + Math.sin(u * Math.PI * 2) * 0.3) * Math.PI * 2) * 0.5 + 0.5;
    const fiber = tileNoise(u, v * 0.25, 64, 317);
    const plankTint = 0.82 + hash2(plankIdx, 7, 331) * 0.3;

    const h = seamMask * (0.52 + rings * 0.3 + fiber * 0.18);
    const shade = (0.42 + rings * 0.16 + fiber * 0.06) * plankTint * (0.35 + 0.65 * seamMask);
    return {
      r: shade * 0.82,
      g: shade * 0.55,
      b: shade * 0.33,
      h,
      rough: 0.68 + (1 - seamMask) * 0.28 + (1 - rings) * 0.12,
    };
  });

  // 5. Pirate fort weathered plaster & exposed limestone blocks
  const stoneWall = buildPbrPack(S, 5.2, 2, 2, (u, v) => {
    const rows = 8;
    const row = Math.floor(v * rows);
    const rowF = v * rows - row;
    const colShift = (row % 2) * 0.5;
    const cols = 4;
    const colF = ((u * cols + colShift) % 1 + 1) % 1;
    const mortar = Math.min(Math.min(rowF, 1 - rowF) * 14, Math.min(colF, 1 - colF) * 20, 1);
    const blockVar = hash2(Math.floor(u * cols + colShift), row, 401);
    const wear = tileFbm(u, v, 8, 4, 409);

    const h = mortar * (0.55 + wear * 0.3 + blockVar * 0.15);
    const base = (0.62 + blockVar * 0.16 + (wear - 0.5) * 0.18) * (0.62 + 0.38 * mortar);
    return {
      r: base * 1.02,
      g: base * 0.94,
      b: base * 0.8,
      h,
      rough: 0.8 + (1 - mortar) * 0.16,
    };
  });

  // 6. Terracotta curved roof tiles
  const roofTile = buildPbrPack(S, 6.2, 3, 3, (u, v) => {
    const wave = Math.sin(u * Math.PI * 2 * 10) * 0.5 + 0.5;
    const rowF = (v * 8) % 1;
    const lip = Math.min(1, rowF * 9);
    const weather = tileFbm(u, v, 6, 3, 503);
    const h = wave * 0.65 * lip + weather * 0.2;
    const s = (0.62 + weather * 0.25) * (0.65 + 0.35 * lip);
    return {
      r: Math.min(1, s * 0.88),
      g: s * 0.38,
      b: s * 0.24,
      h,
      rough: 0.62 + (1 - weather) * 0.25,
    };
  });

  // 7. Forged cast iron with subtle rust patches
  const castIron = buildPbrPack(S, 4.0, 2, 2, (u, v) => {
    const pit = tileFbm(u, v, 8, 4, 601);
    const rustMask = Math.max(0, (tileFbm(u, v, 6, 3, 613) - 0.62) * 2.8);
    const fine = tileNoise(u, v, 64, 617);
    const h = pit * 0.65 + fine * 0.35;
    const iron = 0.2 + pit * 0.12;
    return {
      r: iron * (1 - rustMask) + 0.42 * rustMask,
      g: iron * (1 - rustMask) + 0.2 * rustMask,
      b: iron * 1.06 * (1 - rustMask) + 0.12 * rustMask,
      h,
      rough: 0.34 + pit * 0.18 + rustMask * 0.45,
    };
  });

  // 8. Aged brushed bronze/gold
  const goldBronze = buildPbrPack(S, 2.5, 2, 2, (u, v) => {
    const brush = tileNoise(u * 0.25, v * 2.0, 32, 701);
    const patina = tileFbm(u, v, 6, 3, 709);
    const h = 0.5 + brush * 0.25 + patina * 0.25;
    const tone = 0.72 + patina * 0.24 + (brush - 0.5) * 0.1;
    return {
      r: Math.min(1, 0.94 * tone),
      g: Math.min(1, 0.72 * tone),
      b: Math.min(1, 0.31 * tone),
      h,
      rough: 0.24 + (1 - patina) * 0.26,
    };
  });

  // 9. Woven pirate linen/canvas fabric
  const fabric = buildPbrPack(S, 2.6, 3, 3, (u, v) => {
    const warp = Math.sin(u * Math.PI * 2 * 28) * 0.5 + 0.5;
    const weft = Math.sin(v * Math.PI * 2 * 28) * 0.5 + 0.5;
    const weave = (warp * 0.5 + weft * 0.5);
    const fold = tileFbm(u, v, 4, 3, 809);
    const h = weave * 0.55 + fold * 0.45;
    const vCol = 0.84 + fold * 0.12 + (weave - 0.5) * 0.08;
    return { r: vCol, g: vCol, b: vCol, h, rough: 0.82 + (1 - weave) * 0.14 };
  });

  // 10. Worn saddle leather
  const leather = buildPbrPack(S, 3.6, 2, 2, (u, v) => {
    const grain = tileVoronoi(u, v, 18, 907);
    const crease = tileFbm(u, v, 6, 3, 919);
    const h = (1 - grain.f1) * 0.55 + crease * 0.45;
    const tone = 0.65 + crease * 0.28 - grain.f1 * 0.12;
    return {
      r: 0.44 * tone,
      g: 0.27 * tone,
      b: 0.16 * tone,
      h,
      rough: 0.48 + crease * 0.26,
    };
  });

  // 11. Coastal cobblestone path
  const cobble = buildPbrPack(S, 6.8, 3, 3, (u, v) => {
    const vor = tileVoronoi(u, v, 7, 991);
    const grit = tileFbm(u, v, 16, 3, 997);
    const stoneMask = Math.min(1, vor.edge * 6.5);
    const h = stoneMask * (0.65 + grit * 0.35);
    const shade = stoneMask > 0.15
      ? (0.48 + vor.cellVal * 0.2 + grit * 0.12)
      : 0.28 + grit * 0.1;
    return {
      r: shade * 1.02,
      g: shade * 0.96,
      b: shade * 0.84,
      h,
      rough: stoneMask > 0.15 ? 0.68 + grit * 0.18 : 0.94,
    };
  });

  const allPacks = [sand, grass, cliff, wood, stoneWall, roofTile, castIron, goldBronze, fabric, leather, cobble];

  cachedBank = {
    sand,
    grass,
    cliff,
    wood,
    stoneWall,
    roofTile,
    castIron,
    goldBronze,
    fabric,
    leather,
    cobble,
    dispose() {
      for (const p of allPacks) {
        p.map.dispose();
        p.normalMap.dispose();
        p.roughnessMap.dispose();
      }
      cachedBank = null;
    },
  };
  return cachedBank;
}

/**
 * Paint a realistic carved weathered-stone & inlaid-bronze medallion top texture for board tiles.
 */
export function createRealisticTileTexture(
  type: BoardNodeType,
  accentHex: string,
  ringHex: string,
): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  const bCanvas = document.createElement('canvas');
  bCanvas.width = size;
  bCanvas.height = size;
  const bCtx = bCanvas.getContext('2d')!;

  // Weathered sandstone medallion base
  const grad = ctx.createRadialGradient(128, 128, 16, 128, 128, 126);
  grad.addColorStop(0, '#c8bba1');
  grad.addColorStop(0.7, '#9e9078');
  grad.addColorStop(1, '#5d5345');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  bCtx.fillStyle = '#9a9a9a';
  bCtx.fillRect(0, 0, size, size);

  // Subtle deterministic stone pitting & cracks
  for (let i = 0; i < 420; i++) {
    const px = hash2(i, 1, 71) * size;
    const py = hash2(i, 2, 71) * size;
    const pr = 1.2 + hash2(i, 3, 71) * 3.8;
    const dark = hash2(i, 4, 71) > 0.45;
    ctx.fillStyle = dark ? 'rgba(42,35,28,0.16)' : 'rgba(235,224,200,0.14)';
    ctx.beginPath();
    ctx.arc(px, py, pr, 0, Math.PI * 2);
    ctx.fill();

    bCtx.fillStyle = dark ? 'rgba(60,60,60,0.28)' : 'rgba(205,205,205,0.22)';
    bCtx.beginPath();
    bCtx.arc(px, py, pr, 0, Math.PI * 2);
    bCtx.fill();
  }

  // Colored weathered mineral/enamel inlay core
  ctx.save();
  ctx.globalAlpha = 0.72;
  const inlay = ctx.createRadialGradient(128, 122, 8, 128, 128, 92);
  inlay.addColorStop(0, accentHex);
  inlay.addColorStop(1, ringHex);
  ctx.fillStyle = inlay;
  ctx.beginPath();
  ctx.arc(128, 128, 92, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Carved bronze & dark recessed outer ring
  ctx.strokeStyle = '#33281d';
  ctx.lineWidth = 18;
  ctx.beginPath();
  ctx.arc(128, 128, 108, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = ringHex;
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(128, 128, 108, 0, Math.PI * 2);
  ctx.stroke();

  bCtx.strokeStyle = '#ffffff';
  bCtx.lineWidth = 14;
  bCtx.beginPath();
  bCtx.arc(128, 128, 108, 0, Math.PI * 2);
  bCtx.stroke();

  // Rivets along outer bronze ring
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const rx = 128 + Math.cos(a) * 108;
    const ry = 128 + Math.sin(a) * 108;
    ctx.fillStyle = '#e5c17b';
    ctx.beginPath();
    ctx.arc(rx, ry, 5, 0, Math.PI * 2);
    ctx.fill();
    bCtx.fillStyle = '#ffffff';
    bCtx.beginPath();
    bCtx.arc(rx, ry, 5.5, 0, Math.PI * 2);
    bCtx.fill();
  }

  // Draw embossed emblem onto both albedo and bump
  const drawEmblem = (target: CanvasRenderingContext2D, mainFill: string, cutoutFill: string) => {
    target.save();
    target.fillStyle = mainFill;
    target.strokeStyle = mainFill;
    target.textAlign = 'center';
    target.textBaseline = 'middle';

    if (type === 'key') {
      target.lineWidth = 14;
      target.beginPath();
      target.arc(96, 128, 28, 0, Math.PI * 2);
      target.stroke();
      target.fillRect(122, 120, 66, 16);
      target.fillRect(156, 136, 12, 22);
      target.fillRect(176, 136, 12, 16);
    } else if (type === 'heal') {
      target.fillRect(108, 66, 40, 124);
      target.fillRect(66, 108, 124, 40);
    } else if (type === 'item') {
      target.font = 'bold 124px Georgia, serif';
      target.fillText('?', 128, 138);
    } else if (type === 'skull') {
      target.beginPath();
      target.arc(128, 112, 44, 0, Math.PI * 2);
      target.fill();
      target.fillRect(102, 142, 52, 32);
      target.fillStyle = cutoutFill;
      target.beginPath();
      target.arc(110, 110, 11, 0, Math.PI * 2);
      target.arc(146, 110, 11, 0, Math.PI * 2);
      target.fill();
      target.fillRect(122, 128, 12, 14);
    } else if (type === 'event') {
      target.font = 'bold 132px Georgia, serif';
      target.fillText('!', 128, 136);
    } else if (type === 'reaper') {
      target.beginPath();
      target.moveTo(82, 174);
      target.lineTo(128, 68);
      target.lineTo(174, 174);
      target.closePath();
      target.fill();
      target.fillStyle = cutoutFill;
      target.beginPath();
      target.arc(128, 134, 18, 0, Math.PI * 2);
      target.fill();
    } else if (type === 'start') {
      // Compass rose star
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const r = i % 2 === 0 ? 64 : 26;
        const px = 128 + Math.cos(a) * r;
        const py = 128 + Math.sin(a) * r;
        if (i === 0) target.beginPath(), target.moveTo(px, py);
        else target.lineTo(px, py);
      }
      target.closePath();
      target.fill();
    } else if (type === 'graveyard') {
      target.fillRect(116, 70, 24, 116);
      target.fillRect(84, 100, 88, 24);
    }
    target.restore();
  };

  // Subtle recessed dark outline + bright raised emblem
  ctx.save();
  ctx.translate(2, 3);
  drawEmblem(ctx, 'rgba(26, 20, 14, 0.65)', 'rgba(26, 20, 14, 0.65)');
  ctx.restore();
  drawEmblem(ctx, '#f4ebd5', '#3d1c19');
  drawEmblem(bCtx, '#f2f2f2', '#333333');

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  map.needsUpdate = true;

  const bumpMap = new THREE.CanvasTexture(bCanvas);
  bumpMap.colorSpace = THREE.NoColorSpace;
  bumpMap.anisotropy = 4;
  bumpMap.needsUpdate = true;

  return { map, bumpMap };
}
