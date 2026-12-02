import { readFile, writeFile } from 'node:fs/promises';
import { MeshoptEncoder } from 'meshoptimizer/encoder';
await MeshoptEncoder.ready;
for (const name of ['pirate', 'rusty-ruins']) {
  const source = await readFile(new URL(`../public/assets/maps/${name}.glb`, import.meta.url));
  const jsonLength = source.readUInt32LE(12);
  const doc = JSON.parse(source.subarray(20, 20 + jsonLength).toString());
  const bin = source.subarray(28 + jsonLength);
  const chunks = [];
  let offset = 0;
  let fallbackOffset = 0;
  const append = data => {
    const start = offset;
    chunks.push(Buffer.from(data));
    offset += data.length;
    const pad = (4 - offset % 4) % 4;
    if (pad) { chunks.push(Buffer.alloc(pad)); offset += pad; }
    return start;
  };
  for (const [index, view] of doc.bufferViews.entries()) {
    const raw = bin.subarray(view.byteOffset || 0, (view.byteOffset || 0) + view.byteLength);
    const accessor = doc.accessors.find(a => a.bufferView === index);
    if (!accessor) { view.byteOffset = append(raw); continue; }
    if (accessor.byteOffset || view.byteStride || accessor.sparse) throw new Error('不支持交错或稀疏数据');
    const mode = accessor.type === 'SCALAR' ? 'INDICES' : 'ATTRIBUTES';
    const stride = raw.length / accessor.count;
    const encoded = MeshoptEncoder.encodeGltfBuffer(raw, accessor.count, stride, mode);
    view.extensions = { EXT_meshopt_compression: {
      buffer: 0, byteOffset: append(encoded), byteLength: encoded.length,
      byteStride: stride, count: accessor.count, mode, filter: 'NONE',
    } };
    view.buffer = 1;
    view.byteOffset = fallbackOffset;
    if (mode === 'ATTRIBUTES') view.byteStride = stride;
    fallbackOffset += view.byteLength;
  }
  doc.extensionsUsed = [...(doc.extensionsUsed || []), 'EXT_meshopt_compression'];
  doc.extensionsRequired = [...(doc.extensionsRequired || []), 'EXT_meshopt_compression'];
  doc.buffers = [{ byteLength: offset }, { byteLength: fallbackOffset, extensions: { EXT_meshopt_compression: { fallback: true } } }];
  const text = Buffer.from(JSON.stringify(doc));
  const json = Buffer.alloc(Math.ceil(text.length / 4) * 4, 32);
  text.copy(json);
  const header = Buffer.alloc(20);
  header.writeUInt32LE(0x46546c67, 0); header.writeUInt32LE(2, 4);
  header.writeUInt32LE(28 + json.length + offset, 8);
  header.writeUInt32LE(json.length, 12); header.writeUInt32LE(0x4e4f534a, 16);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(offset, 0); binHeader.writeUInt32LE(0x004e4942, 4);
  const output = Buffer.concat([header, json, binHeader, ...chunks]);
  await writeFile(new URL(`../public/assets/maps/${name}.mobile.glb`, import.meta.url), output);
  console.log(`${name}: ${source.length} -> ${output.length} bytes（无损，保留全部网格与贴图）`);
}
