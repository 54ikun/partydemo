import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
const browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL || 'msedge' });
const errors = [];
try {
  for (const map of ['pirate', 'wreck']) {
    const contexts = await Promise.all([browser.newContext(), browser.newContext()]);
    try {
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
      await a.locator('[data-rule="map"]').selectOption(map);
      await b.locator('#btn-refresh-rooms').click();
      await b.locator('[data-join-room]').first().click();
      await a.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.lobby.occupied === 2);
      await a.locator('[data-pl="board-trial"]').click();
      await Promise.all(pages.map(page => page.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.phase === 'board_turn', null, { timeout: 60000 })));
      await b.keyboard.press('Space');
      await a.locator('#btn-roll-dice').click();
      // The real maps branch at their start node; the authority must pause for a choice.
      await a.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.turnStep === 'branch_choice');
      await a.keyboard.press('1');
      await a.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.lastDiceValue > 0);
      // Continue legitimate server-offered branches until the explicit stop at landing.
      for (let step = 0; step < 30; step++) {
        const state = await a.evaluate(() => window.__GAME_PROBE__.snapshot().game);
        if (state.turnStep === 'branch_choice') await a.keyboard.press('1');
        if (state.remainingSteps === 0 && state.lastDiceValue > 0) break;
        await a.waitForFunction(previous => {
          const state = window.__GAME_PROBE__.snapshot().game;
          return state.turnStep === 'branch_choice' || state.remainingSteps !== previous;
        }, state.remainingSteps, { timeout: 10000 });
      }
      await Promise.all(pages.map(page => page.waitForFunction(() => {
        const state = window.__GAME_PROBE__.snapshot().game;
        return state.lastDiceValue > 0 && state.remainingSteps === 0;
      })));
      const states = await Promise.all(pages.map(page => page.evaluate(() => window.__GAME_PROBE__.snapshot().game)));
      assert.deepEqual(states[0].players.map(player => player.nodeId), states[1].players.map(player => player.nodeId));
      assert.equal(states[0].lastDiceValue, states[1].lastDiceValue);
      await a.locator('#btn-back-home').click();
      await b.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.phase === 'title');
      console.log(JSON.stringify({ map, sharedNodes: states[0].players.map(player => player.nodeId), dice: states[0].lastDiceValue, exitCancelsTrial: true, errors }));
    } finally { await Promise.all(contexts.map(context => context.close())); }
  }
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
