import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import skins from '../configs/colors.json' with { type: 'json' };
import { COLORS } from '../src/domain/lobby-rules.mjs';

const lib = {};
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/game/characterMotions.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: lib, require: () => THREE });
async function glb(path) {
  const data = readFileSync(new URL(`../public/assets/${path}.glb`, import.meta.url));
  return new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset, data.byteOffset + data.length), '');
}
const source = (await glb('models/Character')).scene;
const clips = (await Promise.all(lib.MOTIONS.map(name => glb(`animations/${name}`)))).flatMap(g => g.animations);
test('八套配色完整覆盖蒙皮材质', () => {
  const materials = new Set();
  source.traverse(obj => { if (obj.isSkinnedMesh) materials.add(obj.material.name); });
  assert.equal(materials.size, 6);
  assert.equal(new Set(COLORS).size, 8);
  for (const palette of Object.values(skins)) assert.deepEqual(new Set(Object.keys(palette)), materials);
});
test('角色动作绑定真实克隆骨架，跑跳不累积平移，掷骰触发早于退出', () => {
  const actor = clone(source);
  const { actions, preview, diceImpact } = lib.bindMotions(actor, clips);
  assert.equal(preview.length, lib.MOTIONS.length);
  assert.equal(actions.dizzy.name, 'DizzyIdle');
  assert.ok(diceImpact > 0 && diceImpact < actions.diceJump.duration * lib.DICE_JUMP_BLEND.idleExitPhase);
  const mixer = new THREE.AnimationMixer(actor);
  for (const clip of new Set(Object.values(actions))) {
    assert.ok(clip.duration > 0 && clip.validate());
    assert.equal(clip.tracks.length, 22);
    mixer.clipAction(clip).play();
    for (let i = 0; i < 90; ++i) {
      mixer.update(clip.duration / 30);
      const root = actor.getObjectByName('Root');
      assert.equal(Math.hypot(root.position.x, root.position.z), 0);
      assert.ok(Number.isFinite(root.position.y));
    }
    mixer.stopAllAction();
  }
  assert.throws(() => lib.bindMotions(actor, []), /Idle/);
  assert.throws(() => lib.bindMotions(new THREE.Group(), clips), /骨骼/);
});
