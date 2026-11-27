// Minimal, dependency-free GLB inspector for the asset-usage audit.
// It reads the JSON/BIN chunks only; it never decodes textures or builds GPU data.
const MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;


export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function u32(view, offset) {
  return view.getUint32(offset, true);
}

function readChunks(buffer) {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  if (buffer.byteLength < 20 || u32(view, 0) !== MAGIC) {
    throw new Error('not a GLB file');
  }
  const version = u32(view, 4);
  const length = u32(view, 8);
  if (version !== 2) throw new Error(`unsupported GLB version ${version}`);
  if (length > buffer.byteLength) throw new Error('GLB length exceeds file size');
  let offset = 12;
  let json = null;
  let bin = null;
  while (offset + 8 <= length) {
    const chunkLength = u32(view, offset);
    const chunkType = u32(view, offset + 4);
    const start = offset + 8;
    const end = start + chunkLength;
    if (end > length) throw new Error('GLB chunk exceeds file length');
    if (chunkType === JSON_CHUNK) {
      const text = new TextDecoder().decode(buffer.subarray(start, end));
      json = JSON.parse(text);
    } else if (chunkType === BIN_CHUNK) {
      bin = buffer.subarray(start, end);
    }
    offset = end;
  }
  if (!json) throw new Error('GLB has no JSON chunk');
  return { json, bin, version, length };
}

/** Header-only image size reader. Supports PNG, JPEG, WebP and KTX2. */
export function imageSize(bytes) {
  if (!bytes || bytes.byteLength < 24) return null;
  const b = bytes;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
    return { width: view.getUint32(16, false), height: view.getUint32(20, false), format: 'png' };
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.byteLength) {
      if (b[i] !== 0xff) { i += 1; continue; }
      const marker = b[i + 1];
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
      const length = (b[i + 2] << 8) | b[i + 3];
      if (length < 2) break;
      if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) ||
          (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)) {
        const height = (b[i + 5] << 8) | b[i + 6];
        const width = (b[i + 7] << 8) | b[i + 8];
        return { width, height, format: 'jpeg' };
      }
      i += 2 + length;
    }
    return null;
  }
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
      b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) {
    if (b.byteLength < 30) return null;
    if (b[12] === 0x56 && b[13] === 0x50 && b[14] === 0x38 && b[15] === 0x58) {
      const width = 1 + (((b[24] << 16) | (b[25] << 8) | b[26]) & 0xffffff);
      const height = 1 + (((b[27] << 16) | (b[28] << 8) | b[29]) & 0xffffff);
      return { width, height, format: 'webp' };
    }
    if (b[12] === 0x56 && b[13] === 0x50 && b[14] === 0x38 && b[15] === 0x20) {
      const width = ((b[26] << 8) | b[27]) & 0x3fff;
      const height = ((b[28] << 8) | b[29]) & 0x3fff;
      return { width, height, format: 'webp' };
    }
    return null;
  }
  // KTX2: 12-byte identifier, vkFormat (4), typeSize (4), pixelWidth (4), pixelHeight (4)
  const KTX2 = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.byteLength >= 32 && KTX2.every((value, index) => b[index] === value)) {
    const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const width = view.getUint32(20, true);
    const height = view.getUint32(24, true);
    if (!width || !height) return null;
    return { width, height, format: 'ktx2' };
  }
  return null;
}

function bufferViewBytes(json, index) {
  const view = json.bufferViews?.[index];
  return view && Number.isFinite(view.byteLength) ? view.byteLength : 0;
}

function accessorView(json, index) {
  const accessor = json.accessors?.[index];
  return accessor && Number.isInteger(accessor.bufferView) ? accessor.bufferView : null;
}

function sumViews(json, views) {
  let total = 0;
  for (const index of views) total += bufferViewBytes(json, index);
  return total;
}

function triangleCount(json) {
  let triangles = 0;
  for (const mesh of json.meshes ?? []) {
    for (const primitive of mesh.primitives ?? []) {
      const mode = primitive.mode === undefined ? 4 : primitive.mode;
      if (mode < 4) continue;
      const indices = primitive.indices;
      const accessor = indices !== undefined ? json.accessors?.[indices] : json.accessors?.[primitive.attributes?.POSITION];
      if (!accessor || !Number.isFinite(accessor.count)) continue;
      if (mode === 4) triangles += Math.floor(accessor.count / 3);
      else triangles += Math.max(0, accessor.count - 2);
    }
  }
  return triangles;
}

/**
 * Inspect a GLB buffer.
 * Returns byte attribution (mesh / animation / image / other), triangle count,
 * embedded image dimensions, animation keyframe density and required extensions.
 */
export function inspectGlb(buffer) {
  const { json, bin } = readChunks(buffer);
  const bufferViews = json.bufferViews ?? [];
  const meshViews = new Set();
  const animationViews = new Set();
  const skinViews = new Set();
  const imageViews = new Set();

  for (const mesh of json.meshes ?? []) {
    for (const primitive of mesh.primitives ?? []) {
      for (const index of Object.values(primitive.attributes ?? {})) {
        const view = accessorView(json, index);
        if (view !== null) meshViews.add(view);
      }
      const view = accessorView(json, primitive.indices);
      if (view !== null) meshViews.add(view);
    }
  }
  for (const skin of json.skins ?? []) {
    const view = accessorView(json, skin.inverseBindMatrices);
    if (view !== null) skinViews.add(view);
  }

  let keyframes = 0;
  let duration = 0;
  for (const animation of json.animations ?? []) {
    for (const sampler of animation.samplers ?? []) {
      const inputView = accessorView(json, sampler.input);
      const outputView = accessorView(json, sampler.output);
      if (inputView !== null) animationViews.add(inputView);
      if (outputView !== null) animationViews.add(outputView);
      const input = json.accessors?.[sampler.input];
      if (input) {
        keyframes += Number.isFinite(input.count) ? input.count : 0;
        if (Array.isArray(input.max) && Number.isFinite(input.max[0])) {
          duration = Math.max(duration, input.max[0]);
        }
      }
    }
  }

  const images = [];
  let textureBytes = 0;
  let maxTextureWidth = 0;
  let maxTextureHeight = 0;
  for (const image of json.images ?? []) {
    if (!Number.isInteger(image.bufferView)) continue;
    const view = json.bufferViews?.[image.bufferView];
    if (!view) continue;
    imageViews.add(image.bufferView);
    textureBytes += view.byteLength ?? 0;
    let size = null;
    try {
      if (bin && Number.isFinite(view.byteOffset) && Number.isFinite(view.byteLength)) {
        size = imageSize(bin.subarray(view.byteOffset, view.byteOffset + view.byteLength));
      }
    } catch { /* header parse is best-effort */ }
    if (size) {
      maxTextureWidth = Math.max(maxTextureWidth, size.width);
      maxTextureHeight = Math.max(maxTextureHeight, size.height);
    }
    images.push({ bytes: view.byteLength ?? 0, width: size?.width ?? null, height: size?.height ?? null, format: size?.format ?? image.mimeType ?? 'unknown' });
  }

  const geometryBytes = sumViews(json, meshViews);
  const animationBytes = sumViews(json, animationViews);
  const skinBytes = sumViews(json, skinViews);
  const knownViews = new Set([...meshViews, ...animationViews, ...skinViews, ...imageViews]);
  const otherBytes = bufferViews.reduce((total, view, index) =>
    total + (knownViews.has(index) ? 0 : (view.byteLength ?? 0)), 0);

  return {
    fileBytes: buffer.byteLength,
    version: json.asset?.version ?? null,
    generator: json.asset?.generator ?? null,
    extensionsRequired: Array.isArray(json.extensionsRequired) ? [...json.extensionsRequired] : [],
    extensionsUsed: Array.isArray(json.extensionsUsed) ? [...json.extensionsUsed] : [],
    nodes: (json.nodes ?? []).length,
    meshes: (json.meshes ?? []).length,
    materials: (json.materials ?? []).length,
    skins: (json.skins ?? []).length,
    images,
    triangles: triangleCount(json),
    clips: (json.animations ?? []).length,
    animationChannels: (json.animations ?? []).reduce((total, animation) => total + (animation.channels?.length ?? 0), 0),
    keyframes,
    duration,
    keyframesPerSecond: duration > 0 ? keyframes / duration : 0,
    geometryBytes,
    animationBytes,
    skinBytes,
    textureBytes,
    otherBytes,
    bytesByKind: {
      geometry: geometryBytes,
      animation: animationBytes,
      skin: skinBytes,
      texture: textureBytes,
      other: otherBytes,
    },
  };
}
