import assert from 'node:assert/strict';
import { chromium, devices } from 'playwright-core';
import { createServer } from 'vite';

const vite = await createServer({ server: { host: '127.0.0.1', port: 5193 }, logLevel: 'error' });
let browser;
try {
  await vite.listen();
  browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL || 'msedge' });
  const mobile = await browser.newPage({ ...devices['Pixel 7 landscape'], deviceScaleFactor: 1 });
  const desktop = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  for (const page of [mobile, desktop]) {
    await page.goto(vite.resolvedUrls.local[0]);
    await page.evaluate(async () => {
      await import('/src/style.css');
      const { MinigameTouch } = await import('/src/minigames/touch.ts');
      const { LocalMinigameInput } = await import('/src/minigames/input.ts');
      const input = new LocalMinigameInput();
      const root = document.createElement('div');
      document.body.replaceChildren(root);
      const pad = new MinigameTouch(root);
      window.inputTest = {
        read: () => input.read(),
        show(inputLayout, actions, leftAction) {
          const manifest = { inputLayout, actions, leftAction };
          input.setActive(true, manifest);
          pad.show(manifest, input);
          return [...root.querySelector('.pp-minigame-touch').children]
            .filter(control => control.getBoundingClientRect().width)
            .map(control => control.dataset.control || 'stick');
        },
      };
    });
  }

  const layout = (page, ...args) => page.evaluate(args => window.inputTest.show(...args), args);
  const read = page => page.evaluate(() => window.inputTest.read());
  const actions = { primary: '跳跃', secondary: '防御' };
  await layout(desktop, 'move_actions', actions);
  await desktop.keyboard.down('KeyD');
  await desktop.keyboard.press('Space');
  const keys = await read(desktop);
  assert.deepEqual([keys.moveX, keys.primaryPressed, keys.primaryReleased], [1, true, true]);
  await desktop.keyboard.up('KeyD');
  assert.equal((await read(desktop)).moveX, 0);

  const split = { primary: '跳跃', secondary: '蹲下' };
  await layout(desktop, 'action', split, 'secondary');
  const duck = desktop.getByRole('button', { name: '蹲下' });
  const leap = desktop.getByRole('button', { name: '跳跃' });
  assert.ok((await duck.boundingBox()).x < desktop.viewportSize().width / 4);
  assert.ok((await leap.boundingBox()).x > desktop.viewportSize().width * .7);
  for (const [button, key, action] of [[duck, 'KeyF', 'secondary'], [leap, 'Space', 'primary']]) {
    await button.click();
    assert.equal((await read(desktop))[`${action}Pressed`], true);
    await desktop.keyboard.down(key);
    assert.equal((await read(desktop))[`${action}Pressed`], true);
    assert.equal((await read(desktop))[`${action}Pressed`], false);
    await desktop.keyboard.up(key);
    assert.equal((await read(desktop))[`${action}Released`], true);
  }

  assert.deepEqual(await layout(mobile, 'move'), ['stick']);
  assert.deepEqual(await layout(mobile, 'action', { primary: '确认' }), ['primary']);
  assert.deepEqual(await layout(mobile, 'action', split), ['primary','secondary']);
  const left = mobile.getByRole('button',{ name:'跳跃' });
  const right = mobile.getByRole('button',{ name:'蹲下' });
  assert.ok((await left.boundingBox()).x < mobile.viewportSize().width / 4);
  assert.ok((await right.boundingBox()).x > mobile.viewportSize().width * .7);
  await left.tap();
  assert.equal((await read(mobile)).primaryPressed,true);
  await right.tap();
  assert.equal((await read(mobile)).secondaryPressed,true);
  assert.deepEqual(await layout(mobile, 'move_actions', actions), ['stick', 'primary', 'secondary']);
  const stick = await mobile.locator('.pp-minigame-stick').boundingBox();
  const jump = await mobile.locator('.pp-minigame-touch [data-control="primary"]').boundingBox();
  assert.ok(stick && jump);
  const cdp = await mobile.context().newCDPSession(mobile);
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [
      { x: stick.x + stick.width * .75, y: stick.y + stick.height * .5, id: 1 },
      { x: jump.x + jump.width * .5, y: jump.y + jump.height * .5, id: 2 },
    ],
  });
  const touch = await read(mobile);
  assert.ok(touch.moveX > .5 && touch.primaryPressed);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  assert.deepEqual(await read(mobile).then(s => [s.moveX, s.primary]), [0, false]);
  assert.equal(await mobile.locator('.pp-minigame-touch [data-held]').count(), 0);
  console.log('小游戏输入：桌面左右按钮、鼠标与键盘切换、触屏三种布局、双指操作及取消清理通过');
} finally {
  await browser?.close();
  await vite.close();
}
