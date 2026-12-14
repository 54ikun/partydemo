import { readFile, writeFile } from 'node:fs/promises';
import { MeshoptEncoder } from 'meshoptimizer/encoder';
import { ITEM_RULES } from '../src/domain/board-items.mjs';
await MeshoptEncoder.ready;
for (const name of ['astral']) {
  const source = await readFile(new URL(`../public/assets/maps/${name}.glb`, import.meta.url));
  const jsonLength = source.readUInt32LE(12);
  const doc = JSON.parse(source.subarray(20, 20 + jsonLength).toString());
  // Match the GLB transforms before publishing a compact graph shared by client and server.
  const board = JSON.parse(await readFile(new URL('../src/domain/maps/board.json', import.meta.url)));
  const ids = new Map(board.map(n => [n.guid, n.nodeIndex]));
  const kinds = { start: 1, fork: 0, plus: 2, gem: 4, minus: 6, item: 7, star: 9, gate: 11, warp: 12, spring: 13,
    fortune:14,home:15,exit:16,entry:17,prize:18,ice:19 };
  const nodes = board.map((n, index) => {
    const tile = doc.nodes.find(obj => obj.extras?.spaceId === index);
    if (n.nodeIndex !== index || tile?.extras.guid !== n.transformGuid || tile.name !== n.name ||
        kinds[n.marker] !== n.type || (!n.next.length && n.marker!=='exit') || !n.next.every(id => ids.has(id)) ||
        !n.position.every((v,i) => Math.abs(tile.translation[i] - v) < 1e-5)) throw new Error(`Invalid space ${index}`);
    if (tile.extras.marker !== n.marker || tile.extras.itemId !== n.itemId ||
        (n.marker === 'item' && !Object.hasOwn(ITEM_RULES, n.itemId))) throw new Error(`Invalid badge ${index}`);
    const {name,zone,slot,amount,lane,prize,itemId,position}=n;
    return {name,kind:n.type,zone,slot,amount,lane,prize,itemId,position,edges:n.next.map(id=>[ids.get(id),0])};
  });
  if (ids.size !== board.length || nodes.filter(n=>n.kind===1).map(n=>n.slot).sort().join()!=='0,1,2,3,4,5,6,7') throw new Error('Invalid board');
  const regular=nodes.filter(n=>!['Fate','Dock','Home'].includes(n.zone));
  for (const origin of [...regular,...nodes.filter(n=>n.zone==='Dock')]) {
    const seen = new Set([origin]);
    for (const node of seen) for (const [to] of node.edges) seen.add(nodes[to]);
    if (!regular.every(n=>seen.has(n))) throw new Error(`Unreachable space from ${origin.name}`);
  }
  for(let lane=0;lane<5;lane++){
    const row=nodes.filter(n=>n.lane===lane);
    if(row.map(n=>n.kind).join()!=='17,18,16'||nodes[row[0].edges[0][0]]!==row[1]||nodes[row[1].edges[0][0]]!==row[2])throw new Error('Invalid fate lane');
  }
  await writeFile(new URL('../src/domain/maps/astral.json', import.meta.url), JSON.stringify({nodes}) + '\n');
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
  // Preserve the sign of zero in GLB transforms when reserializing the scene.
  const text = Buffer.from(JSON.stringify(doc, (_, value) => Object.is(value, -0) ? JSON.rawJSON('-0') : value));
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
