import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const exports = {};
vm.runInNewContext(ts.transpileModule(
  readFileSync(new URL('../src/app/mobileOrientation.ts', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
).outputText, { exports });
const { tryMobileLandscape, tryExitFullscreen } = exports;
function setup() {
  const calls = [];
  const root = { async requestFullscreen() {
    assert.equal(this, root);
    calls.push('fullscreen');
    env.document.fullscreenElement = root;
  } };
  const orientation = { async lock(value) {
    assert.equal(this, orientation);
    calls.push(value);
  } };
  const env = {
    document: {
      documentElement: root, fullscreenElement: null,
      async exitFullscreen() { assert.equal(this, env.document); calls.push('exit'); this.fullscreenElement = null; },
    },
    orientation, isSecureContext: true,
  };
  return { env, calls, root };
}

test('用户请求先等待根节点全屏，再请求 landscape，并保留接收对象', async () => {
  const { env, calls, root } = setup();
  let complete;
  root.requestFullscreen = () => {
    calls.push('fullscreen');
    return new Promise(resolve => { complete = () => { env.document.fullscreenElement = root; resolve(); }; });
  };
  const pending = tryMobileLandscape(env);
  assert.deepEqual(calls, ['fullscreen']);
  complete();
  const message = await pending;
  assert.deepEqual(calls, ['fullscreen', 'landscape']);
  assert.match(message, /已进入全屏/);
  assert.match(message, /已接受横屏锁定请求/);
  assert.match(message, /实际方向请以屏幕显示为准/);
});

test('全屏同步异常或异步拒绝，仍尝试方向锁；锁定失败不报成功', async () => {
  for (const sync of [true, false]) {
    const { env, root, calls } = setup();
    root.requestFullscreen = () => { if (sync) throw new Error('拒绝'); return Promise.reject(new Error('拒绝')); };
    env.orientation.lock = value => { calls.push(value); if (sync) throw new Error('系统限制'); return Promise.reject(new Error('系统限制')); };
    const message = await tryMobileLandscape(env);
    assert.deepEqual(calls, ['landscape']);
    assert.match(message, /全屏请求被拒绝/);
    assert.match(message, /横屏锁定未成功/);
    assert.doesNotMatch(message, /已进入全屏|已接受横屏/);
  }
});

test('不支持全屏但 lock 可用，不能跳过 lock', async () => {
  const { env, root, calls } = setup();
  delete root.requestFullscreen;
  const message = await tryMobileLandscape(env);
  assert.deepEqual(calls, ['landscape']);
  assert.match(message, /不支持网页全屏/);
  assert.match(message, /已接受横屏锁定请求/);
});

test('HTTP 和 iOS 类不支持情况提供降级指引，不阻断竖屏', async () => {
  const { env, root } = setup();
  delete root.requestFullscreen;
  delete env.orientation;
  env.isSecureContext = false;
  const message = await tryMobileLandscape(env);
  for (const phrase of ['HTTP', 'iOS', '可继续竖屏游戏', '关闭系统方向锁定', '转动手机', '系统浏览器', '不能保证强制横屏']) {
    assert.ok(message.includes(phrase), phrase);
  }
  assert.doesNotMatch(message, /已进入全屏|已接受横屏/);
});

test('已经全屏不重复请求；Promise 完成但无全屏状态不能报全屏成功', async () => {
  const { env, root, calls } = setup();
  env.document.fullscreenElement = root;
  await tryMobileLandscape(env);
  assert.deepEqual(calls, ['landscape']);
  env.document.fullscreenElement = null;
  root.requestFullscreen = async () => {};
  const message = await tryMobileLandscape(env);
  assert.match(message, /未进入全屏/);
  assert.doesNotMatch(message, /已进入全屏/);
});

test('销毁后不继续锁定或提供异步状态写入内容', async () => {
  for (const stage of ['fullscreen', 'lock']) {
    const { env, root, calls } = setup();
    let disposed = false, complete;
    const wait = () => new Promise(resolve => { complete = resolve; });
    if (stage === 'fullscreen') root.requestFullscreen = wait;
    else { env.document.fullscreenElement = root; env.orientation.lock = wait; }
    const pending = tryMobileLandscape(env, () => disposed);
    disposed = true;
    complete();
    assert.equal(await pending, '');
    assert.deepEqual(calls, []);
    assert.equal(await tryMobileLandscape(env, () => true), '');
  }
});

test('退出全屏核实状态、捕获异常且不调用 unlock', async () => {
  const { env, root, calls } = setup();
  env.orientation.unlock = () => assert.fail('不能解锁他人的方向状态');
  assert.match(await tryExitFullscreen(env), /当前未处于全屏/);
  env.document.fullscreenElement = root;
  assert.equal(await tryExitFullscreen(env), '已退出全屏。');
  assert.deepEqual(calls, ['exit']);
  env.document.fullscreenElement = root;
  env.document.exitFullscreen = async () => {};
  assert.match(await tryExitFullscreen(env), /尚未退出全屏/);
  env.document.exitFullscreen = () => { throw new Error('拒绝'); };
  assert.match(await tryExitFullscreen(env), /退出全屏未成功/);
  delete env.document.exitFullscreen;
  assert.match(await tryExitFullscreen(env), /不支持网页退出全屏/);
});

test('退出请求等待期间销毁不提供状态写入内容', async () => {
  const { env, root } = setup();
  env.document.fullscreenElement = root;
  let disposed = false, reject;
  env.document.exitFullscreen = () => new Promise((_, no) => { reject = no; });
  const pending = tryExitFullscreen(env, () => disposed);
  disposed = true;
  reject(new Error('拒绝'));
  assert.equal(await pending, '');
});
