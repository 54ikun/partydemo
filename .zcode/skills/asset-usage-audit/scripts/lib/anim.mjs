const MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;
const TYPE_COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const COMPONENT_FORMAT = { 5120: 'b', 5121: 'B', 5122: 'h', 5123: 'H', 5125: 'I', 5126: 'f' };
const MAX_SAMPLES = 20000;

function chunks(buffer) {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  if (buffer.byteLength < 20 || view.getUint32(0, true) !== MAGIC) throw new Error('not a GLB file');
  const version = view.getUint32(4, true);
  if (version !== 2) throw new Error('unsupported GLB version ' + version);
  const length = Math.min(view.getUint32(8, true), buffer.byteLength);
  let offset = 12;
  let json = null;
  let bin = null;
  while (offset + 8 <= length) {
    const chunkLength = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    const start = offset + 8;
    const end = start + chunkLength;
    if (end > length) throw new Error('GLB chunk exceeds file length');
    if (chunkType === JSON_CHUNK) json = JSON.parse(new TextDecoder().decode(buffer.subarray(start, end)));
    else if (chunkType === BIN_CHUNK) bin = buffer.subarray(start, end);
    offset = end;
  }
  if (!json) throw new Error('GLB has no JSON chunk');
  return { json, bin };
}

function readAccessor(json, bin, index) {
  const accessor = json.accessors && json.accessors[index];
  if (!accessor) throw new Error('missing accessor ' + index);
  if (accessor.sparse) throw new Error('sparse accessors are not supported by compare-animations');
  const components = TYPE_COMPONENTS[accessor.type];
  const format = COMPONENT_FORMAT[accessor.componentType];
  if (!components || !format) throw new Error('unsupported accessor ' + index);
  const size = format === 'f' || format === 'I' ? 4 : format === 'h' || format === 'H' ? 2 : 1;
  const values = [];
  if (accessor.bufferView === undefined) return values;
  const view = json.bufferViews && json.bufferViews[accessor.bufferView];
  if (!view) throw new Error('missing bufferView ' + accessor.bufferView);
  if (!bin) throw new Error('GLB has no BIN chunk');
  const base = (view.byteOffset || 0) + (accessor.byteOffset || 0);
  const stride = view.byteStride || components * size;
  const count = accessor.count || 0;
  const required = count === 0 ? base : base + (count - 1) * stride + components * size;
  if (required > bin.byteLength) throw new Error('accessor ' + index + ' exceeds bufferView');
  const data = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  for (let item = 0; item < count; item += 1) {
    const entry = [];
    for (let part = 0; part < components; part += 1) {
      const at = base + item * stride + part * size;
      let value;
      if (format === 'f') value = data.getFloat32(at, true);
      else if (format === 'I') value = data.getUint32(at, true);
      else if (format === 'h') value = data.getInt16(at, true);
      else if (format === 'H') value = data.getUint16(at, true);
      else if (format === 'b') value = data.getInt8(at);
      else value = data.getUint8(at);
      if (accessor.normalized) value /= format === 'b' ? 127 : format === 'B' ? 255 : format === 'h' ? 32767 : 65535;
      entry.push(value);
    }
    values.push(entry);
  }
  return values;
}

function groupSlice(raw, path) {
  if (path === 'weights') return raw.map((entry) => entry[0]);
  return raw[0] || [];
}

function readChannel(json, bin, animation, channel) {
  const sampler = animation.samplers && animation.samplers[channel.sampler];
  if (!sampler) throw new Error('missing animation sampler');
  const path = channel.target.path;
  const interpolation = sampler.interpolation || 'LINEAR';
  const times = readAccessor(json, bin, sampler.input).map((entry) => entry[0]);
  const raw = readAccessor(json, bin, sampler.output);
  const isCubic = interpolation === 'CUBICSPLINE';
  const isWeights = path === 'weights';
  const perKey = isWeights ? (times.length ? raw.length / times.length / (isCubic ? 3 : 1) : 0) : 1;
  if (!times.length) return { node: String(channel.target.node), path, interpolation, times, values: [], tangentsIn: null, tangentsOut: null };
  if (!Number.isInteger(perKey) || perKey < 1) throw new Error('animation output does not align with keyframe count');
  const expected = isCubic ? perKey * 3 : perKey;
  if (raw.length !== times.length * expected) {
    throw new Error('animation output count mismatch (' + raw.length + ' values for ' + times.length + ' keys, ' + interpolation + ')');
  }
  const values = [];
  const tangentsIn = [];
  const tangentsOut = [];
  for (let key = 0; key < times.length; key += 1) {
    const base = key * expected;
    if (isCubic) {
      tangentsIn.push(groupSlice(raw.slice(base, base + perKey), path));
      values.push(groupSlice(raw.slice(base + perKey, base + perKey * 2), path));
      tangentsOut.push(groupSlice(raw.slice(base + perKey * 2, base + perKey * 3), path));
    } else {
      values.push(groupSlice(raw.slice(base, base + perKey), path));
    }
  }
  return {
    node: String(channel.target.node),
    path,
    interpolation,
    times,
    values,
    tangentsIn: isCubic ? tangentsIn : null,
    tangentsOut: isCubic ? tangentsOut : null,
  };
}

export function readTracks(buffer) {
  const { json, bin } = chunks(buffer);
  const clips = [];
  for (const animation of json.animations || []) {
    const channels = [];
    for (const channel of animation.channels || []) {
      if (!channel.target || channel.target.node === undefined || !channel.target.path) continue;
      channels.push(readChannel(json, bin, animation, channel));
    }
    clips.push({ name: animation.name || 'clip', channels });
  }
  return { clips, nodes: (json.nodes || []).map((node) => node.name || ''), json };
}

function normalize(vector) {
  const length = Math.hypot.apply(null, vector) || 1;
  return vector.map((value) => value / length);
}

function mix(first, second, amount) {
  return first.map((value, index) => value + (second[index] - value) * amount);
}

function slerp(first, second, amount) {
  let target = second;
  let dot = first.reduce((total, value, index) => total + value * target[index], 0);
  if (dot < 0) { target = target.map((value) => -value); dot = -dot; }
  if (dot > 0.9995) return normalize(mix(first, target, amount));
  const theta = Math.acos(Math.max(-1, Math.min(1, dot)));
  const sine = Math.sin(theta);
  const weightA = Math.sin((1 - amount) * theta) / sine;
  const weightB = Math.sin(amount * theta) / sine;
  return normalize(first.map((value, index) => weightA * value + weightB * target[index]));
}

function cubic(first, firstTangent, second, secondTangent, amount, span) {
  const amount2 = amount * amount;
  const amount3 = amount2 * amount;
  return first.map((value, index) => {
    const m0 = firstTangent[index] * span;
    const m1 = secondTangent[index] * span;
    return (2 * amount3 - 3 * amount2 + 1) * value
      + (amount3 - 2 * amount2 + amount) * m0
      + (-2 * amount3 + 3 * amount2) * second[index]
      + (amount3 - amount2) * m1;
  });
}

function sample(channel, time) {
  const { times, values, interpolation } = channel;
  if (!values.length) return [];
  if (time <= times[0]) return values[0];
  if (time >= times[times.length - 1]) return values[values.length - 1];
  let low = 0;
  let high = times.length - 1;
  while (low + 1 < high) {
    const middle = (low + high) >> 1;
    if (times[middle] <= time) low = middle;
    else high = middle;
  }
  const span = times[high] - times[low];
  if (interpolation === 'STEP' || span <= 0) return values[low];
  const amount = (time - times[low]) / span;
  if (interpolation === 'CUBICSPLINE') {
    const result = cubic(values[low], channel.tangentsOut[low], values[high], channel.tangentsIn[high], amount, span);
    return channel.path === 'rotation' ? normalize(result) : result;
  }
  if (channel.path === 'rotation') return slerp(values[low], values[high], amount);
  return mix(values[low], values[high], amount);
}

function trackError(before, after, isRotation) {
  if (!Array.isArray(before) || !Array.isArray(after) || before.length !== after.length) return Infinity;
  if (isRotation) {
    let dot = 0;
    for (let index = 0; index < before.length; index += 1) dot += before[index] * after[index];
    if (!Number.isFinite(dot)) return Infinity;
    return 1 - Math.min(1, Math.abs(dot));
  }
  let worst = 0;
  for (let index = 0; index < before.length; index += 1) {
    const error = Math.abs(before[index] - after[index]);
    if (!Number.isFinite(error)) return Infinity;
    if (error > worst) worst = error;
  }
  return worst;
}

export function compareTracks(original, optimized, options) {
  const settings = options || {};
  const ignoreWeights = settings.ignoreWeights === true;
  const maxRotation = settings.maxRotation === undefined ? 0.01 : settings.maxRotation;
  const maxVector = settings.maxVector === undefined ? 0.005 : settings.maxVector;
  const originalClips = new Map(original.clips.map((clip) => [clip.name, clip]));
  const optimizedClips = new Map(optimized.clips.map((clip) => [clip.name, clip]));
  const missing = [];
  const extra = [];
  const empty = [];
  let nonFinite = 0;
  let skippedWeights = 0;
  let worstRotation = { error: 0 };
  let worstVector = { error: 0 };
  let comparedChannels = 0;
  let comparedClips = 0;

  for (const [name, clip] of originalClips) {
    const other = optimizedClips.get(name);
    if (!other) { missing.push(name); continue; }
    comparedClips += 1;
    const byKey = new Map(other.channels.map((channel) => [channel.node + '/' + channel.path, channel]));
    for (const channel of clip.channels) {
      if (channel.path === 'weights' && ignoreWeights) { skippedWeights += 1; continue; }
      const key = channel.node + '/' + channel.path;
      const target = byKey.get(key);
      if (!target) { missing.push(name + ':' + key); continue; }
      if (!channel.times.length || !target.times.length) { empty.push(name + ':' + key); continue; }
      comparedChannels += 1;
      const isRotation = channel.path === 'rotation';
      const start = channel.times[0];
      const end = channel.times[channel.times.length - 1];
      const samples = Math.min(MAX_SAMPLES, Math.max(1, Math.round((end - start) * 60)));
      for (let index = 0; index <= samples; index += 1) {
        const time = start + ((end - start) * index) / samples;
        const error = trackError(sample(channel, time), sample(target, time), isRotation);
        if (!Number.isFinite(error)) { nonFinite += 1; continue; }
        const record = { error, clip: name, node: key, time };
        if (isRotation) { if (error > worstRotation.error) worstRotation = record; }
        else if (error > worstVector.error) worstVector = record;
      }
    }
  }
  for (const name of optimizedClips.keys()) if (!originalClips.has(name)) extra.push(name);
  const ok = comparedClips > 0
    && comparedChannels > 0
    && missing.length === 0
    && empty.length === 0
    && nonFinite === 0
    && worstRotation.error <= maxRotation
    && worstVector.error <= maxVector;
  return {
    ok,
    comparedClips,
    comparedChannels,
    skippedWeights,
    missing,
    extra,
    empty,
    nonFinite,
    worstRotation,
    worstVector,
    limits: { maxRotation, maxVector },
  };
}
