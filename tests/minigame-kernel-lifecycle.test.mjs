import test from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as THREE from 'three';
import * as simulation from '../src/domain/minigame-simulation.mjs';
import { fixtureCatalog, fixtureManifest } from './fixtures/minigame.mjs';
import * as ranking from '../src/domain/minigame-ranking.mjs';
import { withLoadDeadline } from '../src/domain/asset-load.mjs';

const { MINIGAME_STEP: dt, createMinigameRuntime, SERVER_MAX_STEPS } = simulation;
const rules = fixtureCatalog[0].simulation;
const players = [{ id: 0, isHuman: true }, { id: 1, isHuman: false }];
const context = { id: fixtureManifest.id, seed: 731, durationSec: 3, players };
const read = path => readFileSync(new URL('../src/minigames/' + path, import.meta.url), 'utf8');

// Use the real host, input, adapter and scene code, without a browser, renderer or asset downloads.
function load(path, deps, window) {
  const exports = {};
  const { outputText } = ts.transpileModule(read(path), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } });
  vm.runInNewContext(outputText, {
    exports, window, AbortController, structuredClone, console: { error() {} },
    require: id => {
      assert.ok(id in deps, id);
      return deps[id];
    },
  }, { filename: path });
  return exports;
}
const kit = load('kit/simulation.ts', { '../../domain/minigame-simulation.mjs': simulation });
const { ThirdPersonCamera } = load('kit/thirdPerson.ts', { three: THREE });
function fixture(factory, ready = Promise.resolve()) {
  const window = new EventTarget();
  const released = [], results = [], errors = [];
  const bank = new Proxy({}, { get: () => ({ map: null, normalMap: null, roughnessMap: null }) });
  const { MinigameHost } = load('host.ts', {
    three: THREE,
    '../domain/asset-load.mjs': { withLoadDeadline },
    '../domain/minigame-simulation.mjs': simulation,
    '../domain/minigame-ranking.mjs': ranking,
    '../game/lobbyCharacter': {
      createLobbyCharacter: () => ({
        root: new THREE.Group(), ready, setHighlight() {}, updateMotion() {},
        dispose() { released.push('rig'); },
      }),
    },
    '../game/pbrTextures': { getRealisticTextureBank: () => bank },
    '../game/sound': { sound: { cannonFire() {}, hit() {}, explosion() {} } },
    './kit/simulation': kit, './input': load('input.ts', {}, window),
    './registry': {
      getMinigameManifest: () => fixtureManifest,
      getLoadedMinigame: () => factory,
      getLoadedSimulation: () => rules,
    },
  }, window);
  const host = new MinigameHost(new THREE.Scene());
  const start = (options = {}, id = context.id) => host.start(id, players, result => results.push(result), {
    seed: context.seed, durationSec: context.durationSec, onError: e => errors.push(e), ...options,
  });
  const listeners = () => ['keydown','keyup','blur','focusin'].flatMap(type => getEventListeners(window, type)).length;
  return { host, start, released, results, errors, listeners };
}

test('逐帧输入两次，客户端表现消耗额外随机数不影响关键帧和结果', async () => {
    const run = async extra => {
      const frames = [], events = [];
      const env = fixture(ctx => {
        const actors = ctx.players.map(player => ctx.spawnCharacter(player.id));
        return { present(delta, time, frame) {
          for (let i = 0; i < extra; i++) ctx.random();
          actors.forEach((actor, index) => {
            const { x, y, z } = frame.state.players[index];
            actor.root.position.set(x, y, z);
          });
          if ([1, 30, 60, 90].includes(frame.state.tick) || frame.state.ended) frames.push(frame.state);
          events.push(...frame.events);
        } };
      });
      const { host, start, results, errors, released, listeners } = env;
      start();
      host.update(2, 0);
      assert.equal(host.beginPlay(), false);
      await host.ready();
      assert.equal(frames.length, 0);
      assert.equal(host.beginPlay(), true);
      assert.equal(listeners(), 4);
      for (let tick = 1; tick <= 200; tick++) {
        host.setTouchControl('right', tick % 60 < 7);
        host.setTouchControl('primary', tick % 40 === 6);
        host.update(dt, tick * dt);
      }
      assert.deepEqual(errors, []);
      assert.equal(results.length, 1);
      assert.equal(results[0].length, 2);
      assert.equal(events.filter(e => e.type === 'ended').length, 1);
      assert.deepEqual(frames.slice(0, 3).map(f => f.tick), [1, 30, 60]);
      assert.equal(frames.at(-1).ended, true);
      assert.equal(listeners(), 0);
      host.dispose();
      assert.deepEqual(released, ['rig', 'rig']);
      return structuredClone({ frames, results, events });
    };
    assert.deepEqual(await run(0), await run(7));
});

test('个人视角：手动环视保留世界朝向，转弯后输入跟随镜头，复位和重开不串局', async () => {
  const { host, start } = fixture(() => ({ thirdPerson: new ThirdPersonCamera(), present() {} }));
  start();
  await host.ready();
  host.beginPlay();
  const camera = host.thirdPerson;
  camera.follow(1, 0, 3, -Math.PI / 2);
  const initial = host.getCameraPose(2);
  camera.drag(1 / 2.8, .1);
  assert.ok(host.getCameraPose(2).pos.y > initial.pos.y);
  assert.ok(Math.abs(camera.movementYaw + Math.PI / 2) < 1e-9);
  const yaw = camera.yaw;
  camera.follow(2, 0, 1, 0);
  assert.equal(camera.yaw, yaw);
  assert.equal(camera.movementYaw, yaw);
  camera.recenter();
  assert.equal(camera.movementYaw, 0);
  assert.equal(host.getCameraPose(2).pos.y, initial.pos.y);
  camera.drag(-1, 1);
  start();
  assert.notEqual(host.thirdPerson, camera);
  assert.equal(host.thirdPerson.yaw, 0);
  assert.equal(host.getCameraPose(2).pos.y, initial.pos.y);
  host.dispose();
  assert.equal(host.thirdPerson, undefined);
});

test('个人视角：本地和联机按相同角度换算移动，保留摇杆力度、跳跃和四字段协议', async () => {
  const { LocalMinigameInput } = load('input.ts', {}, new EventTarget());
  const input = new LocalMinigameInput();
  input.setActive(true, fixtureManifest);
  input.setTouchMove(0, -.7);
  const camera = new ThirdPersonCamera();
  camera.drag(1 / 2.8, 0);
  const local = input.read(camera.movementYaw);
  assert.ok(Math.abs(local.moveX - .7) < 1e-9 && Math.abs(local.moveZ) < 1e-9);
  input.dispose();
  const { host, start } = fixture(() => ({ thirdPerson: camera, present() {} }));
  const sent = [];
  const state = rules.createMinigame(context);
  start({ authority: () => state, sendInput: frame => sent.push(frame) });
  await host.ready();
  host.update(0, 0);
  host.setTouchMove(0, -.7);
  host.setTouchControl('primary', true);
  host.update(.05, .05);
  host.update(.05, .1);
  assert.equal(sent.length, 1);
  assert.ok(simulation.validIntent(sent[0]));
  assert.equal(sent[0].moveX, local.moveX);
  assert.equal(sent[0].moveZ, local.moveZ);
  assert.equal(sent[0].primary, true);
  host.dispose();
});

test('阶段03 帧间短按、连续点按、长按和松开分别按逻辑帧消费，补步不重复', () => {
  const window = new EventTarget();
  const { LocalMinigameInput } = load('input.ts', {}, window);
  const input = new LocalMinigameInput();
  input.setActive(true, { inputLayout: 'move_actions', actions: { primary: '跳跃', secondary: '防御' } });
  const samples = [];
  const driver = kit.simulationDriver({ ...context, finish: assert.fail }, context.id, {
    createMinigame: rules.createMinigame,
    stepMinigame(state, intents, random) {
      samples.push(intents.get(0));
      return rules.stepMinigame(state, intents, random);
    },
  });
  const advance = seconds => driver(seconds, () => new Map([[0, input.read()]]));
  input.setTouchMove(.3, -.4);
  for (let i = 0; i < 2; i++) {
    input.setTouchControl('primary', true);
    input.setTouchControl('primary', false);
  }
  input.setTouchControl('secondary', true);
  advance(dt / 2);
  assert.equal(samples.length, 0);
  const state = advance(3 * dt);
  assert.deepEqual(samples.map(s => [s.primary, s.primaryPressed, s.primaryReleased]), [
    [false, true, true], [false, true, true], [false, false, false],
  ]);
  assert.equal(state.players[0].jumpSerial, 2);
  assert.deepEqual(samples.map(s => s.secondaryPressed), [true, false, false]);
  assert.ok(samples.every(s => s.secondary && s.moveX === .3 && s.moveZ === -.4));
  input.setTouchControl('secondary', false);
  advance(2 * dt);
  assert.deepEqual(samples.slice(-2).map(s => s.secondaryReleased), [true, false]);
  input.dispose();
});

test('阶段03 取消、失焦、切换清键；单动作和纯移动布局不接收隐藏操作', () => {
  const window = new EventTarget();
  const { LocalMinigameInput } = load('input.ts', {}, window);
  const input = new LocalMinigameInput();
  input.setActive(true, { inputLayout: 'move_actions', actions: { primary: '跳跃' } });
  input.setTouchMove(1, 1);
  input.setAim(3, -4);
  input.setTouchControl('primary', true);
  input.setTouchControl('primary', false, true);
  const cancelled = input.read();
  assert.deepEqual([cancelled.aimX, cancelled.aimZ], [.6, -.8]);
  assert.ok(Math.abs(Math.hypot(cancelled.moveX, cancelled.moveZ) - 1) < 1e-9);
  assert.equal(cancelled.primaryPressed, false);
  input.setTouchControl('primary', true);
  window.dispatchEvent(new Event('blur'));
  assert.ok(Object.values(input.read()).every(value => !value));
  input.setTouchControl('primary', true);
  input.setActive(true, { inputLayout: 'move' });
  input.setTouchControl('primary', true);
  assert.ok(Object.values(input.read()).every(value => !value));
  input.setTouchControl('left', true);
  assert.equal(input.read().moveX, -1);
  input.setActive(true, { inputLayout: 'action', actions: { primary: '确认' } });
  input.setTouchMove(1, 1);
  input.setTouchControl('right', true);
  input.setTouchControl('secondary', true);
  assert.ok(Object.values(input.read()).every(value => !value));
  input.setTouchControl('primary', true);
  assert.equal(input.read().primaryPressed, true);
  input.dispose();
});

test('阶段03 联机每100ms仅发送旧四字段，长按一次脉冲、短按不遗漏', async () => {
  const state = rules.createMinigame(context);
  const sent = [];
  const { host, start } = fixture(() => ({ present() {} }));
  start({ authority: () => state, sendInput: frame => sent.push(frame) });
  await host.ready();
  host.update(0, 0);
  host.setTouchMove(.4, .5);
  host.setAim(1, 0);
  host.setTouchControl('primary', true);
  host.update(.05, .05);
  assert.equal(sent.length, 0);
  for (let i = 2; i <= 4; i++) host.update(.05, i * .05);
  host.setTouchControl('primary', false);
  host.setTouchControl('primary', true);
  host.setTouchControl('primary', false);
  for (let i = 5; i <= 6; i++) host.update(.05, i * .05);
  assert.deepEqual(sent.map(s => s.primary), [true, false, true]);
  assert.ok(sent.every(s => simulation.validIntent(s) && s.moveX === .4 && s.moveZ === .5));
  assert.equal(simulation.validIntent({ ...sent[0], primaryPressed: true }), false);
  assert.equal(state.tick, 0);
  host.dispose();
});

test('阶段02 暂停不计时、补步封顶且不欠帧，超时按逻辑帧结束，停止幂等', () => {
  for (const limit of [3, SERVER_MAX_STEPS]) {
    const runtime = createMinigameRuntime({ ...context, durationSec: .5 }, rules, limit);
    const step = seconds => runtime.advance(seconds, new Map(), new Set());
    assert.equal(step(dt / 2), 0);
    for (const delta of [0, -1, NaN, Infinity]) assert.equal(step(delta), 0);
    assert.equal(step(dt / 2), 1);
    assert.equal(step(60), limit);
    assert.equal(step(dt), 1);
    for (let i = 0; i < 30; i++) step(dt);
    assert.equal(runtime.state.tick, 30);
    assert.equal(runtime.state.ended, true);
    assert.equal(step(10), 0);
  }
  const cancelled = createMinigameRuntime(context, rules);
  cancelled.stop(); cancelled.stop();
  assert.equal(cancelled.advance(1, new Map(), new Set()), 0);
  assert.equal(cancelled.state.ended, false);
  assert.deepEqual(cancelled.state.standings, []);
});

test('阶段02 中途退出隔离旧回调，清理失败不影响其他资源，复用纹理不释放', async () => {
  const contexts = [], freed = [];
  const texture = new THREE.Texture();
  texture.addEventListener('dispose', () => freed.push('texture'));
  const { host, start, released, results, listeners } = fixture(ctx => {
    contexts.push(ctx);
    ctx.spawnCharacter(0);
    const geo = new THREE.BoxGeometry(), mat = new THREE.MeshBasicMaterial({ map: texture });
    geo.addEventListener('dispose', () => freed.push('geometry'));
    mat.addEventListener('dispose', () => freed.push('material'));
    ctx.root.add(new THREE.Mesh(geo, mat), new THREE.Mesh(geo, mat));
    const timer = setTimeout(() => assert.fail('旧定时器未释放'), 1000);
    ctx.onDispose(() => { clearTimeout(timer); freed.push('timer'); });
    return { update() {}, dispose() { freed.push('session'); throw new Error('清理失败'); } };
  });
  start(); await host.ready(); host.beginPlay(); host.update(dt, 1);
  host.stopAndHide(); host.stopAndHide();
  assert.equal(listeners(), 0);
  assert.equal(contexts[0].signal.aborted, true);
  assert.deepEqual(freed, ['timer', 'session', 'geometry', 'material']);
  assert.deepEqual(released, ['rig']);
  assert.equal(host.getActiveId(), null);
  start(); await host.ready(); host.beginPlay();
  contexts[0].finish(); contexts[0].eliminate(1); contexts[0].setScore(0, 500);
  assert.throws(() => contexts[0].spawnCharacter(0));
  assert.notEqual(contexts[0].root, contexts[1].root);
  assert.equal(contexts[0].root.parent, null);
  host.update(dt, 1);
  assert.equal(host.getLocalScore(), 0);
  assert.equal(host.getAliveCount(), 2);
  assert.equal(results.length, 0);
  host.dispose();
  assert.equal(listeners(), 0);
});

test('场地与角色都就绪才进入演示，预览不消耗逻辑帧或输入', async () => {
  const assets = Promise.withResolvers();
  let preview = 0;
  const ticks = [];
  const { host, start, listeners } = fixture(() => ({
    ready: assets.promise,
    preview() { preview++; },
    present(_dt, _time, frame) { ticks.push(frame.state.tick); },
  }));
  start();
  const ready = host.ready();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(host.beginPlay(), false);
  assets.resolve();
  await ready;
  for (let i=0; i<150; i++) host.update(.05,i*.05);
  assert.equal(preview,150);
  assert.equal(host.getTimeLeft(),context.durationSec);
  assert.equal(listeners(),0);
  assert.equal(host.beginPlay(),true);
  host.update(dt,8);
  assert.deepEqual(ticks,[1]);
  host.dispose();
});

test('阶段02 旧版会话重复结束只采纳首次请求且完成回调至多一次', async () => {
  let calls = 0;
  const { host, start, results } = fixture(ctx => ({ update() {
    calls++;
    ctx.finish(); ctx.finish([]); ctx.eliminate(1);
  } }));
  start(); await host.ready(); host.beginPlay();
  host.update(3 * dt, 1); host.update(dt, 2);
  assert.equal(calls, 1);
  assert.equal(results.length, 1);
  assert.equal(results[0].length, 2);
  host.dispose();
});

test('阶段02 工厂失败、角色加载失败、运行异常、结束帧失败都清理且不回调发奖', async () => {
  for (const mode of ['factory', 'rig', 'running', 'ending', 'camera', 'position']) {
    const ready = Promise.withResolvers();
    let cleanups = 0;
    const { host, start, results, errors, listeners, released } = fixture(ctx => {
      ctx.onDispose(() => cleanups++);
      ctx.spawnCharacter(0);
      if (mode === 'factory') throw new Error('factory');
      if (mode === 'running') return { update() { ctx.finish(); throw new Error('running'); } };
      if (mode === 'camera') return { present() {}, getCameraPose() { throw new Error('camera'); } };
      if (mode === 'position') return { present() {}, getPlayerPosition() { throw new Error('position'); } };
      return { present() { throw new Error('ending'); } };
    }, ready.promise);
    if (mode === 'factory') assert.throws(() => start(), /factory/);
    else {
      start({ durationSec: dt });
      const loading = host.ready();
      if (mode === 'rig') {
        ready.reject(new Error('rig'));
        await assert.rejects(loading, /rig/);
      } else {
        ready.resolve(); await loading; host.beginPlay();
        if (mode === 'camera') host.getCameraPose(1);
        else if (mode === 'position') host.getHumanPosition();
        else host.update(dt, 0);
        assert.equal(errors.length, 1);
        assert.equal(errors[0].message, mode);
      }
    }
    host.update(1, 1);
    assert.equal(host.group.visible, false);
    assert.equal(results.length, 0);
    assert.equal(cleanups, 1);
    assert.deepEqual(released, ['rig']);
    assert.equal(listeners(), 0);
    host.dispose();
  }
});

test('阶段02 加载期间退出后旧 ready 立即失效，迟到角色不影响新局', async () => {
  const gate = Promise.withResolvers();
  let first = true;
  const { host, start, results } = fixture(ctx => {
    if (first) ctx.spawnCharacter(0);
    first = false;
    return { update() {} };
  }, gate.promise);
  start();
  const loading = host.ready();
  start();
  await assert.rejects(loading, { name: 'AbortError' });
  await host.ready(); host.beginPlay();
  gate.resolve(); await Promise.resolve();
  host.update(dt, dt);
  assert.equal(host.group.visible, true);
  assert.equal(results.length, 0);
  host.dispose();
});

test('阶段02 联机只投影，重复快照只产生一次事件，没有客户端结算或状态回写', async () => {
  const state = rules.createMinigame(context);
  const events = [], sent = [];
  let phase = 'intro';
  const { host, start, results, listeners, errors } = fixture(() => ({
    present(delta, time, frame) {
      events.push(...frame.events);
      frame.state.players[0].x = 999;
    },
  }));
  start({ authority: () => state, networkPhase: () => phase, sendInput: input => sent.push(input) });
  await host.ready();
  host.update(1, 1);
  assert.equal(listeners(), 0);
  phase = 'playing';
  host.update(.05, 2); host.update(.05, 3);
  assert.equal(sent.length, 1);
  assert.equal(state.tick, 0);
  assert.notEqual(state.players[0].x, 999);
  phase = 'result';
  state.tick = 20; state.ended = true;
  state.players[1].alive = false; state.players[1].eliminatedAt = 20 * dt;
  for (let i = 0; i < 5; i++) host.update(.05, 4);
  assert.deepEqual(events.map(e => e.type), ['eliminated', 'ended']);
  assert.equal(sent.length, 1);
  assert.deepEqual(errors, []);
  assert.equal(results.length, 0);
  assert.equal(listeners(), 0);
  host.dispose();
});
