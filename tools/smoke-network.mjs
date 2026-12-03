import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL || 'msedge' });
const errors = [];
try {
  // Separate browser contexts deliberately share neither storage nor player identity.
  const contexts = await Promise.all([browser.newContext(), browser.newContext()]);
  const pages = await Promise.all(contexts.map(context => context.newPage()));
  await Promise.all(pages.map(async page => {
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(process.env.GAME_URL || 'http://127.0.0.1:5174');
    await page.getByRole('button', { name: '进入游戏', exact: true }).click();
    await page.waitForFunction(() => window.__GAME_PROBE__?.snapshot().ready);
    await page.locator('#btn-menu-multiplayer').click();
    await page.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.multiplayerStatus === 'ready');
  }));
  const [a, b] = pages;
  await a.locator('#btn-create-room').click();
  await a.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.inOnlineRoom);
  await b.locator('#btn-refresh-rooms').click();
  const roomId = await a.locator('#room-code').textContent();
  await b.locator(`[data-join-room="${roomId}"]`).click();
  await Promise.all(pages.map(page => page.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.lobby.occupied === 2)));
  await b.locator('[data-pl="ready"]').click();
  await Promise.all(pages.map(page => page.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.lobby.ready === 1)));
  await b.locator('[data-pl="stand"]').click();
  await Promise.all(pages.map(page => page.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.lobby.occupied === 1)));
  await b.locator('[data-pl="sit"]').first().click();
  await Promise.all(pages.map(page => page.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.lobby.occupied === 2)));
  await a.locator('[data-rule="maxPlayers"]').selectOption('4');
  await Promise.all(pages.map(page => page.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.lobby.maxPlayers === 4)));
  await a.locator('[data-pl="add"]').click();
  await a.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.lobby.bots === 1);
  await a.locator('[data-pl="add"]').click();
  await Promise.all(pages.map(page => page.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.lobby.occupied === 4)));
  await a.locator('[data-pl="start"]').click();
  await a.getByText(/尚未|暂未|第一阶段/).first().waitFor();
  assert.equal((await a.evaluate(() => window.__GAME_PROBE__.snapshot().game)).phase, 'title');
  await b.locator('[data-pl="leave-room"]').click();
  await a.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.lobby.occupied === 3);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ clients: 2, sharedLobby: true, independentSeats: true, ready: true, rulesAndBots: true, leave: true, pageErrors: errors }));
} finally {
  await browser.close();
}
