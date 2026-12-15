import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from 'playwright-core';
import { createServer } from 'vite';

const artifacts = fileURLToPath(new URL('../test-results/', import.meta.url));
await mkdir(artifacts, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL || 'msedge' });
const vite = await createServer({ server: { host: '127.0.0.1', port: 5193, strictPort: false }, logLevel: 'error' });

async function check(mobile) {
  const name = mobile ? 'landscape' : 'desktop';
  const page = await browser.newPage(mobile
    ? { ...devices['Pixel 7 landscape'], viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }
    : { viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const click = locator => mobile ? locator.tap() : locator.click();
  const phase = expected => page.waitForFunction(value => window.__GAME_PROBE__.snapshot().game.phase === value, expected, { timeout: 90000 });
  const touchRoot = page.locator('.pp-minigame-touch');
  const point = async (selector, id) => {
    const box = await touchRoot.locator(selector).boundingBox();
    assert.ok(box, selector);
    return { id, x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  try {
    await page.goto(vite.resolvedUrls.local[0]);
    await click(page.getByRole('button', { name: '进入游戏', exact: true }));
    await page.waitForFunction(() => window.__GAME_PROBE__?.snapshot().ready);
    if (mobile) {
      const layouts = await page.evaluate(async () => {
        const { MinigameTouch } = await import('/src/minigames/touch.ts');
        const { LocalMinigameInput } = await import('/src/minigames/input.ts');
        const parent = document.createElement('div');
        document.body.append(parent);
        const pad = new MinigameTouch(parent);
        const input = new LocalMinigameInput();
        const visible = (inputLayout, actions) => {
          const manifest = { inputLayout, actions };
          input.setActive(true, manifest);
          pad.show(manifest, input);
          return [...parent.querySelectorAll('.pp-minigame-touch > *')]
            .filter(control => control.getBoundingClientRect().width > 0)
            .map(control => control.dataset.control || 'stick');
        };
        try {
          return [visible('move', {}), visible('action', { primary: '跳跃' }),
            visible('move_actions', { primary: '跳跃', secondary: '防御' })];
        } finally {
          pad.dispose(); input.dispose(); parent.remove();
        }
      });
      assert.deepEqual(layouts, [['stick'], ['primary'], ['stick', 'primary', 'secondary']]);
    }
    // Observe actual logical samples without adding diagnostics to the game or changing inputs.
    await page.evaluate(async () => {
      const { LocalMinigameInput } = await import('/src/minigames/input.ts');
      const read = LocalMinigameInput.prototype.read;
      window.samples = [];
      LocalMinigameInput.prototype.read = function () {
        const frame = read.call(this);
        window.samples.push(frame);
        return frame;
      };
    });
    await click(page.getByRole('button', { name: /单机.*进入本地大厅/ }));
    await page.locator('[data-rule="maxPlayers"]').selectOption('4');
    await page.locator('[data-rule="mode"]').selectOption('mini');
    await page.locator('[data-rule="minigames"]').selectOption('2');
    for (let i = 0; i < 3; i++) await click(page.locator('[data-pl="add"]'));
    await click(page.locator('[data-pl="ready"]'));
    await click(page.locator('[data-pl="start"]'));
    await phase('minigame_play');
    console.log(name, 'playing');
    const client = await page.context().newCDPSession(page);
    const touch = (type, touchPoints = []) => client.send('Input.dispatchTouchEvent', { type, touchPoints });
    const first = await page.evaluate(() => window.__GAME_PROBE__.snapshot().game.minigameHumanPosition);
    if (mobile) {
      const stick = await point('.pp-minigame-stick', 1);
      const jump = await point('[data-control="primary"]', 2);
      await touch('touchStart', [stick, jump]);
      await touch('touchMove', [{ ...stick, x: stick.x + 48 }, jump]);
    } else {
      await page.keyboard.down('d');
      await page.keyboard.down('Space');
    }
    await page.waitForFunction(x => {
      const p = window.__GAME_PROBE__.snapshot().game.minigameHumanPosition;
      return p && p[0] > x + .35 && p[1] > .25 && window.samples.filter(s => s.primary && s.moveX > .8).length >= 3;
    }, first[0], { timeout: 7000 });
    await page.screenshot({ path: artifacts + 'minigame-input-' + name + '.png' });
    if (mobile) {
      await touch('touchEnd');
    } else {
      await page.keyboard.up('Space');
      await page.keyboard.up('d');
    }
    await page.waitForFunction(() => window.samples.some(s => s.primaryReleased) && !window.samples.at(-1).moveX);
    assert.equal(await page.evaluate(() => window.samples.filter(s => s.primaryPressed).length), 1);
    if (mobile) {
      const jump = await point('[data-control="primary"]', 2);
      await touch('touchStart', [jump]); await touch('touchEnd');
    } else await page.keyboard.press('Space');
    await page.waitForFunction(() => window.samples.filter(s => s.primaryReleased).length === 2);
    assert.equal(await page.evaluate(() => window.samples.filter(s => s.primaryPressed).length), 2);
    if (mobile) {
      const right = await point('[data-control="right"]', 1);
      const jump = await point('[data-control="primary"]', 2);
      await touch('touchStart', [right, jump]);
      assert.equal(await touchRoot.locator('button[data-held]').count(), 2);
      await touch('touchCancel');
      assert.equal(await touchRoot.locator('[data-held]').count(), 0);
    } else {
      await page.keyboard.down('w');
      await page.evaluate(() => { window.dispatchEvent(new Event('blur')); window.dispatchEvent(new Event('focus')); });
      await page.keyboard.up('w');
    }
    await page.evaluate(() => { window.samples.length = 0; });
    await page.waitForFunction(() => window.samples.length > 3);
    assert.ok(await page.evaluate(() => window.samples.every(s => !s.primary && !s.primaryPressed && !s.moveX && !s.moveZ)));
    console.log(name, 'movement, tap, hold, release, cancel passed');

    // Keep both inputs down across a real result screen and game change.
    if (mobile) await touch('touchStart', [await point('[data-control="right"]', 1), await point('[data-control="primary"]', 2)]);
    else { await page.keyboard.down('d'); await page.keyboard.down('Space'); }
    await phase('minigame_result');
    if (mobile) {
      assert.equal(await touchRoot.locator('[data-held]').count(), 0);
      await touch('touchEnd');
    }
    await page.evaluate(() => { window.samples.length = 0; });
    await click(page.locator('#btn-minigame-continue'));
    await phase('minigame_play');
    await page.waitForFunction(() => window.samples.length > 3);
    assert.ok(await page.evaluate(() => window.samples.every(s => !s.primary && !s.primaryPressed && !s.moveX && !s.moveZ)));
    assert.deepEqual(errors, []);
    console.log(name, 'switch cleared inputs');
  } catch (error) {
    await page.screenshot({ path: artifacts + 'minigame-input-' + name + '-failure.png' });
    console.error(name, errors, await page.evaluate(() => document.body.innerText.slice(0, 400)));
    throw error;
  } finally {
    await page.close();
  }
}

try {
  await vite.listen();
  await check(false);
  await check(true);
} finally {
  await browser.close();
  await vite.close();
}
