import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from 'playwright-core';

const artifacts = fileURLToPath(new URL('../test-results/', import.meta.url));
await mkdir(artifacts, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL || 'msedge' });
const root = process.env.GAME_URL || 'http://127.0.0.1:5174';
const errors = [];

try {
  const page = await browser.newPage({
    ...devices['Pixel 7'], viewport: { width: 412, height: 780 }, deviceScaleFactor: 3,
  });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(root);
  await page.getByRole('button', { name: '进入游戏', exact: true }).tap();
  await page.waitForFunction(() => window.__GAME_PROBE__?.snapshot().ready);
  const capture = () => page.evaluate(() => window.__GAME_PROBE__.snapshot());
  const settings = page.getByRole('dialog', { name: '设置' });
  const openHomeSettings = () => page.locator('#btn-menu-settings').tap();
  const closeSettings = () => settings.getByRole('button', { name: '完成' }).tap();
  const quality = settings.getByRole('combobox', { name: /画质/ });
  const frameLimit = settings.getByRole('combobox', { name: '帧率上限' });
  const shadows = settings.getByRole('combobox', { name: '实时阴影' });

  await openHomeSettings();
  assert.equal(await quality.inputValue(), 'auto');
  const baseline = (await capture()).graphics;
  assert.equal(baseline.pixelRatio, 0.9);
  assert.equal(baseline.realtimeShadows, false);
  assert.equal(await page.locator('#game > canvas').evaluate((canvas) => canvas.getContext('webgl2').getContextAttributes().antialias), false);
  await quality.selectOption('high');
  assert.equal((await capture()).graphics.realtimeShadows, true);
  await frameLimit.selectOption('30');
  await shadows.selectOption('off');
  await settings.getByRole('checkbox', { name: '显示帧率' }).tap();
  await settings.getByRole('checkbox', { name: '游戏音效' }).tap();
  await page.screenshot({ path: artifacts + 'mobile-settings.png' });
  const high = (await capture()).graphics;
  assert.deepEqual([high.bufferWidth, high.bufferHeight], [824, 1560]);
  assert.equal(high.realtimeShadows, false);
  await closeSettings();

  await page.reload();
  await page.getByRole('button', { name: '进入游戏', exact: true }).tap();
  await page.waitForFunction(() => window.__GAME_PROBE__?.snapshot().ready);
  await openHomeSettings();
  assert.equal(await quality.inputValue(), 'high');
  assert.equal(await frameLimit.inputValue(), '30');
  assert.equal(await shadows.inputValue(), 'off');
  assert.equal(await settings.getByRole('checkbox', { name: '游戏音效' }).isChecked(), false);
  assert.equal(await settings.getByRole('checkbox', { name: '显示帧率' }).isChecked(), true);
  await settings.getByRole('button', { name: '恢复默认' }).tap();
  assert.equal(await quality.inputValue(), 'auto');
  assert.equal(await frameLimit.inputValue(), '60');
  assert.equal(await settings.getByRole('checkbox', { name: '游戏音效' }).isChecked(), true);
  await settings.getByRole('checkbox', { name: '显示帧率' }).tap();
  await closeSettings();

  const openLobby = () => page.getByRole('button', { name: /单机.*进入本地大厅/ }).tap();
  const fillLobby = async (count) => {
    await page.locator('[data-rule="maxPlayers"]').selectOption(String(count));
    for (let i = 1; i < count; i++) await page.locator('[data-pl="add"]').tap();
    await page.locator('[data-pl="ready"]').tap();
  };

  await openLobby();
  assert.equal(await page.locator('[data-rule="map"]').inputValue(), 'astral');
  await page.locator('[data-rule="turnSeconds"]').selectOption('0');
  await fillLobby(8);
  await page.locator('[data-pl="start"]').tap();
  await page.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.phase === 'board_turn', null, { timeout: 60_000 });

  const overview = page.locator('#btn-overview');
  await overview.tap();
  await page.waitForFunction(() => window.__GAME_PROBE__.snapshot().camera.position[1] > 130);
  await page.waitForTimeout(500);
  assert.equal(await overview.getAttribute('aria-pressed'), 'true');
  const client = await page.context().newCDPSession(page);
  const touch = (type, touchPoints) => client.send('Input.dispatchTouchEvent', { type, touchPoints });
  const point = (id, x, y) => ({ id, x, y, radiusX: 2, radiusY: 2 });
  async function gesture(from, to) {
    await touch('touchStart', from);
    for (let step = 1; step <= 8; step++) {
      const t = step / 8;
      await touch('touchMove', from.map((start, i) => point(start.id, start.x + (to[i].x - start.x) * t, start.y + (to[i].y - start.y) * t)));
    }
    await touch('touchEnd', []);
  }

  const camera = () => window.__GAME_PROBE__.snapshot().camera.position;
  const before = await page.evaluate(camera);
  await gesture([point(0, 213, 365)], [point(0, 283, 417)]);
  await page.waitForFunction(([x, , z]) => {
    const [nextX, , nextZ] = window.__GAME_PROBE__.snapshot().camera.position;
    return Math.hypot(nextX - x, nextZ - z) > 8;
  }, before);
  await page.waitForTimeout(350);
  const afterPan = await page.evaluate(camera);

  const close = [point(0, 160, 380), point(1, 250, 380)];
  const wide = [point(0, 110, 380), point(1, 300, 380)];
  await gesture(close, wide);
  await page.waitForFunction((y) => window.__GAME_PROBE__.snapshot().camera.position[1] < y - 35, afterPan[1]);
  await page.waitForTimeout(500);
  const afterSpread = await page.evaluate(camera);
  assert.equal(await page.evaluate(() => visualViewport.scale), 1);
  await gesture(wide, close);
  await page.waitForFunction((y) => window.__GAME_PROBE__.snapshot().camera.position[1] > y + 35, afterSpread[1]);
  await page.waitForTimeout(500);
  const afterPinch = await page.evaluate(camera);
  await page.screenshot({ path: artifacts + 'mobile-board-touch.png' });

  async function assertHudFits(width, height) {
    for (const selector of ['#btn-overview', '#btn-board-settings', '#btn-back-home', '#btn-roll-dice', '.pp-player-card']) {
      for (const element of await page.locator(selector).all()) {
        const rect = await element.boundingBox();
        assert.ok(rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= width && rect.y + rect.height <= height, JSON.stringify({ selector, rect }));
        if (selector.startsWith('#btn-')) assert.ok(rect.height >= 43.9, JSON.stringify({ selector, rect }));
      }
    }
  }
  await assertHudFits(412, 780);
  await page.setViewportSize({ width: 780, height: 412 });
  await page.waitForFunction(() => window.__GAME_PROBE__.snapshot().viewport.orientation === 'landscape');
  await assertHudFits(780, 412);
  await page.setViewportSize({ width: 412, height: 780 });
  await page.waitForFunction(() => window.__GAME_PROBE__.snapshot().viewport.orientation === 'portrait');

  await page.locator('#btn-board-settings').tap();
  assert.equal(await settings.isVisible(), true);
  await quality.selectOption('high');
  await page.waitForFunction(() => {
    const graphics = window.__GAME_PROBE__.snapshot().graphics;
    return graphics.realtimeShadows && graphics.bufferWidth === 824;
  });
  await shadows.selectOption('off');
  assert.equal((await capture()).graphics.realtimeShadows, false);
  await quality.selectOption('auto');
  await shadows.selectOption('auto');
  await frameLimit.selectOption('30');
  await closeSettings();
  const start = await capture();
  await page.waitForTimeout(1300);
  const end = await capture();
  assert.ok(end.frameCount - start.frameCount <= 42, '30 FPS limit is applied');
  assert.ok(end.graphics.fps > 0 && end.graphics.fps <= 31);
  assert.equal(end.graphics.realtimeShadows, false);
  assert.equal(end.graphics.bufferWidth, baseline.bufferWidth);
  assert.equal(end.graphics.bufferHeight, baseline.bufferHeight);

  await overview.tap();
  await page.waitForFunction(() => window.__GAME_PROBE__.snapshot().camera.position[1] < 25);
  assert.equal(await overview.getAttribute('aria-pressed'), 'false');
  await page.evaluate(() => { Math.random = () => .5; });
  await page.locator('#btn-roll-dice').tap();
  const route = page.getByRole('button', { name: '路线 1', exact: true });
  await route.waitFor();
  await route.tap();
  await page.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.boardPoses[0].locomotion === 'walk');
  await page.locator('#btn-back-home').tap();
  await page.reload();
  await page.getByRole('button', { name: '进入游戏', exact: true }).tap();
  await page.waitForFunction(() => window.__GAME_PROBE__?.snapshot().ready);

  await openLobby();
  await page.locator('[data-rule="mode"]').selectOption('mini');
  await fillLobby(4);
  await page.locator('[data-pl="start"]').tap();
  await page.locator('#btn-minigame-start').tap({ timeout: 60_000 });
  await page.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.phase === 'minigame_play');
  const buttonPoint = async (name, id) => {
    const bounds = await page.getByRole('button', { name, exact: true }).boundingBox();
    return point(id, bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  };
  const right = await buttonPoint('右移', 2);
  const jump = await buttonPoint('跳跃', 3);
  const runnerBefore = (await capture()).game.minigameHumanPosition;
  await touch('touchStart', [right, jump]);
  assert.equal(await page.locator('.pp-minigame-touch button[data-held]').count(), 2);
  await page.waitForFunction((x) => {
    const position = window.__GAME_PROBE__.snapshot().game.minigameHumanPosition;
    return position && position[0] > x + 0.35 && position[1] > 0.25;
  }, runnerBefore[0]);
  await page.screenshot({ path: artifacts + 'mobile-minigame.png' });
  await touch('touchEnd', []);
  assert.equal(await page.locator('.pp-minigame-touch button[data-held]').count(), 0);

  assert.deepEqual(errors, []);
  console.log(JSON.stringify({
    before, afterPan, afterSpread, afterPinch,
    highBuffer: [high.bufferWidth, high.bufferHeight], smooth: end.graphics, errors,
  }, null, 2));
} finally { await browser.close(); }
