import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { MeshoptDecoder } from 'meshoptimizer/decoder';
import { fetchAsset, withLoadDeadline } from '../src/domain/asset-load.mjs';

test('资源流返回实际字节进度，未知总长不虚构百分比', async () => {
  const progress = [];
  const result = await fetchAsset('/map', { fetcher: async () => new Response(new Uint8Array([1, 2, 3])), onProgress: (...args) => progress.push(args) });
  assert.deepEqual([...new Uint8Array(result)], [1, 2, 3]);
  assert.deepEqual(progress.at(-1), [3, 0]);
});
test('HTTP 失败可以重新请求', async () => {
  await assert.rejects(fetchAsset('/map', { fetcher: async () => new Response('', { status: 503 }) }), /503/);
  assert.equal((await fetchAsset('/map', { fetcher: async () => new Response('ok') })).byteLength, 2);
});
test('取消后即使旧资源返回也不能交付成功', async () => {
  const controller = new AbortController();
  const task = fetchAsset('/map', { signal: controller.signal, fetcher: async () => {
    controller.abort();
    return new Response('late');
  } });
  await assert.rejects(task, { name: 'AbortError' });
});
test('截止时间与取消能结束挂起操作，重试不受旧任务影响', async () => {
  const controller = new AbortController();
  await assert.rejects(withLoadDeadline(new Promise(() => {}), controller, 10), /超时/);
  assert.equal(controller.signal.aborted, true);
  const next = new AbortController();
  assert.equal(await withLoadDeadline(Promise.resolve('new'), next, 100), 'new');
  assert.equal(next.signal.aborted, false);
  const cancelled = new AbortController();
  const pending = withLoadDeadline(new Promise(() => {}), cancelled, 100);
  cancelled.abort();
  await assert.rejects(pending, { name: 'AbortError' });
});

for (const name of ['pirate', 'rusty-ruins']) {
  test(`${name} 移动地图所有顶点索引逐字节无损，场景材质贴图完整`, async () => {
    await MeshoptDecoder.ready;
    const parse = bytes => {
      const length = bytes.readUInt32LE(12);
      return { doc: JSON.parse(bytes.subarray(20, 20 + length)), bin: bytes.subarray(28 + length) };
    };
    const original = await readFile(new URL(`../public/assets/maps/${name}.glb`, import.meta.url));
    const mobile = await readFile(new URL(`../public/assets/maps/${name}.mobile.glb`, import.meta.url));
    assert.ok(mobile.length < original.length * .55);
    const a = parse(original), b = parse(mobile);
    for (const key of ['nodes', 'meshes', 'materials', 'images', 'accessors', 'scenes']) assert.deepEqual(a.doc[key], b.doc[key]);
    for (const [index, view] of b.doc.bufferViews.entries()) {
      const source = a.doc.bufferViews[index];
      const expected = a.bin.subarray(source.byteOffset || 0, (source.byteOffset || 0) + source.byteLength);
      const ext = view.extensions?.EXT_meshopt_compression;
      if (ext) {
        const decoded = new Uint8Array(view.byteLength);
        MeshoptDecoder.decodeGltfBuffer(decoded, ext.count, ext.byteStride, b.bin.subarray(ext.byteOffset, ext.byteOffset + ext.byteLength), ext.mode, ext.filter);
        assert.deepEqual(Buffer.from(decoded), expected);
      } else assert.deepEqual(b.bin.subarray(view.byteOffset, view.byteOffset + view.byteLength), expected);
    }
  });
}
