import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';

const exports = {};
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/game/jogAnimation.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports, require: () => THREE });
const { bindJog } = exports;
async function fixture(name) {
  const bytes = readFileSync(new URL(`../public/assets/characters/pummel-original/${name}.glb`, import.meta.url));
  const jsonLength = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.subarray(20, 20 + jsonLength));
  // Real GLB nodes, skins, inverse binds and animation accessors; skip textures in Node.
  for (const mesh of json.meshes ?? []) for (const primitive of mesh.primitives) delete primitive.material;
  delete json.materials; delete json.textures; delete json.images;
  const text = Buffer.from(JSON.stringify(json));
  const padded = Buffer.alloc(Math.ceil(text.length / 4) * 4, 32); text.copy(padded);
  const binary = bytes.subarray(20 + jsonLength);
  const header = Buffer.alloc(20);
  header.writeUInt32LE(0x46546c67, 0); header.writeUInt32LE(2, 4);
  header.writeUInt32LE(20 + padded.length + binary.length, 8);
  header.writeUInt32LE(padded.length, 12); header.writeUInt32LE(0x4e4f534a, 16);
  const buffer = Buffer.concat([header, padded, binary]);
  return new GLTFLoader().parseAsync(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength), '');
}
const source = await fixture('googley-jog-preview');
for (const name of ['googley', 'beady', 'buttons', 'goggles']) {
  test(`${name}: real GLTFLoader clip binds all 41 cloned bones, loops 0.8s without root drift`, async () => {
    const model = await fixture(name), target = clone(model.scene);
    const hips = target.getObjectByName('mixamorigHips');
    const rest = hips.position.clone();
    assert.ok(Math.abs(rest.y - 0.8409444093704224) < 1e-8);
    const clip = bindJog(source.scene, source.animations[0], target);
    assert.equal(clip.duration, 0.8); assert.equal(clip.tracks.length, 42);
    assert.equal(clip.tracks.filter(t => t.name.endsWith('.quaternion')).length, 41);
    for (const track of clip.tracks) {
      assert.ok(THREE.PropertyBinding.findNode(target, THREE.PropertyBinding.parseTrackName(track.name).nodeName));
      assert.ok(Math.abs(track.times[0]) < 1e-7);
      const n = track.getValueSize();
      for (let i = 0; i < n; i++) assert.ok(Math.abs(track.values[i] - track.values[track.values.length - n + i]) < 1e-5);
    }
    const mixer = new THREE.AnimationMixer(target), action = mixer.clipAction(clip).play();
    assert.equal(action.loop, THREE.LoopRepeat);
    for (let i = 0; i < 240; i++) {
      mixer.update(1 / 60);
      assert.equal(hips.position.x, Math.fround(rest.x));
      assert.equal(hips.position.z, Math.fround(rest.z));
      assert.ok(Math.abs(hips.position.y - rest.y) < 0.04);
      assert.equal(target.position.length(), 0);
    }
    assert.equal(model.scene.getObjectByName('mixamorigHips').position.y, rest.y);
    mixer.stopAllAction(); assert.ok(hips.position.distanceTo(rest) < 1e-6);
    console.log(`${name}: 41 joints / 42 tracks / hips rest ${rest.y}m / 0.8s / 5 cycles`);
  });
}
test('incompatible bind height/units fails explicitly rather than distorting character', async () => {
  const target = (await fixture('beady')).scene;
  target.getObjectByName('mixamorigHips').position.y *= 100;
  assert.throws(() => bindJog(source.scene, source.animations[0], target), /bind pose\/units/);
});
test('missing named clip fails explicitly', () => {
  assert.throws(() => bindJog(source.scene, new THREE.AnimationClip('Wrong', 1, []), source.scene), /missing/);
});
test('shared walk/run override retains legacy preview and airborne actions', () => {
  const text = readFileSync(new URL('../src/game/assetSlots.ts', import.meta.url), 'utf8');
  assert.match(text, /walk: jog, run: jog/);
  assert.match(text, /preview: \[idle, .*\[jog\] : \[\]\), walk, jumps\.diceJump, .*jumps\.jump, \.\.\.motions\.preview, jumps\.fall, jumps\.land\]/);
  assert.match(text, /action !== previous/);
  assert.match(text, /legacy-fallback/);
  for (const id of ['breaking_blocks', 'cannon_circle']) {
    assert.match(readFileSync(new URL(`../src/minigames/plugins/${id}/session.ts`, import.meta.url), 'utf8'), /presentRunner\(r, state.tick, dt, time\)/);
  }
});
