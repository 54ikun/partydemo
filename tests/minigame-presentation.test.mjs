import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as THREE from 'three';

const exports = {};
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/minigames/kit/runnerPresentation.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports, require: () => ({ LAND_TIME: .19 }) });
const { runnerPresentation } = exports;
function setup(networked = false) {
  const calls = [];
  const r = { player: { id: 0 }, rig: { root: new THREE.Group(), updateMotion: (...args) => calls.push(args) },
    x: 0, y: 0, z: 0, vx: 5.4, vy: 0, vz: 0, alive: true, grounded: true,
    jumpsUsed: 0, jumpSerial: 0, landUntil: 0, presentedJump: 0, wasAirborne: false };
  const present = runnerPresentation(networked);
  present(r, 0, 1 / 60, 0);
  return { r, calls, present };
}

test('20Hz快照在60Hz渲染中连续插值，重复快照不重启动作且不外推', () => {
  const { r, calls, present } = setup(true);
  for (let frame = 1; frame <= 12; frame++) {
    const tick = Math.ceil(frame / 3) * 3;
    r.x = tick / 60 * 5.4;
    const before = JSON.stringify({ x: r.x, vx: r.vx, alive: r.alive });
    const previous = r.rig.root.position.x;
    present(r, tick, 1 / 60, frame / 60);
    assert.ok(Math.abs(r.rig.root.position.x - previous - 0.09) < 1e-8);
    assert.equal(calls.at(-1)[1], 'walk');
    assert.ok(Math.abs(calls.at(-1)[3] - 5.4 / 2.55) < 1e-8);
    assert.equal(JSON.stringify({ x: r.x, vx: r.vx, alive: r.alive }), before);
  }
  for (let frame = 13; frame <= 30; frame++) present(r, 12, 1 / 60, frame / 60);
  assert.equal(r.rig.root.position.x, r.x);
  assert.equal(calls.at(-1)[1], 'idle');
});

test('实际位移而非输入速度决定idle/walk和步频，转向限速并走最短角', () => {
  const { r, calls, present } = setup();
  present(r, 1, 1 / 60, 1 / 60);
  assert.equal(calls.at(-1)[1], 'idle');
  r.x = 0.045;
  present(r, 2, 1 / 60, 2 / 60);
  assert.equal(calls.at(-1)[1], 'walk');
  assert.ok(Math.abs(calls.at(-1)[3] - 2.7 / 2.55) < 1e-8);
  assert.ok(Math.abs(r.rig.root.rotation.y - 0.2) < 1e-8);
  r.rig.root.rotation.y = Math.PI - 0.01;
  r.x -= 0.001; r.z -= 0.09;
  present(r, 3, 1 / 60, 3 / 60);
  assert.ok(r.rig.root.rotation.y > Math.PI - 0.01);
});

test('升空、下降、落地和淘汰选择独立动作；二段跳重播起跳', () => {
  const { r, calls, present } = setup();
  const sample = (tick, y, vy, alive = true) => {
    Object.assign(r, { y, vy, alive, grounded: y === 0 }); present(r, tick, 1 / 60, tick / 60);
    return calls.at(-1)[1];
  };
  r.jumpsUsed = r.jumpSerial = 1;
  assert.equal(sample(1, 0.1, 8), 'jump');
  r.jumpsUsed = r.jumpSerial = 2;
  assert.equal(sample(2, 0.2, 8), 'jump');
  assert.equal(calls.at(-1)[4], true);
  assert.equal(sample(3, 0.2, -1), 'fall');
  assert.equal(sample(4, 0, 0), 'land');
  assert.equal(sample(5, -0.01, -1), 'fall');
  assert.equal(sample(6, 0.1, 7.5, false), 'fall');
});

test('快照回退和大跳变硬对齐，不把校正距离计为步速', () => {
  const { r, calls, present } = setup(true);
  r.x = 10;
  present(r, 3, 1 / 60, 0.1);
  assert.equal(r.rig.root.position.x, 10);
  assert.equal(calls.at(-1)[1], 'idle');
  r.x = 2;
  present(r, 0, 1 / 60, 0.2);
  assert.equal(r.rig.root.position.x, 2);
  assert.equal(calls.at(-1)[3], 0);
});
