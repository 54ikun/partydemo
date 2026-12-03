import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const artifacts = fileURLToPath(new URL('../test-results/', import.meta.url));
await mkdir(artifacts, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL || 'msedge' });
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(process.env.GAME_URL || 'http://127.0.0.1:5174');
  await page.getByRole('button', { name: '进入游戏', exact: true }).click();
  await page.waitForFunction(() => window.__GAME_PROBE__?.snapshot().ready);
  await page.getByRole('button', { name: /单机.*进入本地大厅/ }).click();
  await page.locator('[data-rule="maxPlayers"]').selectOption('4');
  await page.locator('[data-rule="mode"]').selectOption('mini');
  await page.locator('[data-rule="minigames"]').selectOption('2');
  for (let i = 0; i < 3; i++) await page.locator('[data-pl="add"]').click();
  await page.locator('[data-pl="ready"]').click();
  await page.locator('[data-pl="start"]').click();
  const kinds = [];
  for (let i = 0; i < 2; i++) {
    await page.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.phase === 'minigame_intro', { timeout: 60000 });
    kinds.push(await page.evaluate(() => window.__GAME_PROBE__.snapshot().game.minigameId));
    await page.locator('#btn-minigame-start').click();
    await page.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.phase === 'minigame_play');
    await page.mouse.click(10, 100);
    await page.keyboard.down('KeyD');
    await page.keyboard.press('Space');
    await page.keyboard.up('KeyD');
    await page.screenshot({ path: artifacts + `/04-minigame-${i + 1}.png` });
    await page.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.phase === 'minigame_result', { timeout: 90000 });
    await page.locator('#btn-minigame-continue').click();
  }
  await page.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.phase === 'podium', { timeout: 30000 });
  await page.screenshot({ path: artifacts + '/05-podium.png' });
  const game = await page.evaluate(() => window.__GAME_PROBE__.snapshot().game);
  assert.equal(game.minigamesCompleted, 2);
  assert.equal(errors.length, 0, errors.join('\n'));
  console.log(JSON.stringify({ kinds, phase: game.phase, completed: game.minigamesCompleted, errors }));
  await page.locator('#btn-podium-home').click();
  await page.getByRole('button', { name: /单机.*进入本地大厅/ }).click();
  await page.locator('[data-rule="mode"]').selectOption('board');
  await page.locator('[data-rule="rounds"]').selectOption('1');
  // 固定骰子只为缩短完整棋盘→AI轮转→小游戏串联，不替换核心或动画。
  await page.evaluate(() => { Math.random = () => 0; });
  await page.locator('[data-pl="start"]').click();
  await page.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.phase === 'board_turn');
  for (let action = 0; action < 100; action++) {
    const state = await page.evaluate(() => window.__GAME_PROBE__.snapshot().game);
    if (state.phase !== 'board_turn') break;
    const route = page.locator('[data-board-route="0"]:visible').first();
    if (await route.count()) await route.click();
    else if (await page.locator('#btn-roll-dice:visible:enabled').count()) await page.locator('#btn-roll-dice').click();
    const frame = await page.evaluate(() => window.__GAME_PROBE__.snapshot().frameCount);
    await page.waitForFunction(frame => window.__GAME_PROBE__.snapshot().frameCount >= frame + 30, frame);
  }
  await page.waitForFunction(() => ['minigame_intro','minigame_play','minigame_result'].includes(window.__GAME_PROBE__.snapshot().game.phase), { timeout: 60000 });
  assert.equal((await page.evaluate(() => window.__GAME_PROBE__.snapshot().game)).totalTurnsTaken, 4);
  await page.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.phase === 'podium', { timeout: 60000 });
  assert.equal(errors.length, 0, errors.join('\n'));
  console.log('棋盘完整四人回合→小游戏→领奖台串联通过');
} finally { await browser.close(); }
