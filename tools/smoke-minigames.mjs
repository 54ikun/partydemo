import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';

const browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL || 'msedge' });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(process.env.GAME_URL || 'http://127.0.0.1:5174');
  await page.getByRole('button', { name: '进入游戏', exact: true }).click();
  await page.waitForFunction(() => window.__GAME_PROBE__?.snapshot().ready);
  await page.getByRole('button', { name: /单机.*进入本地大厅/ }).click();
  const game = () => page.evaluate(() => window.__GAME_PROBE__.snapshot().game);
  const hasPool = !!await page.locator('[data-rule="mode"] option[value="mini"]').count();
  if (!hasPool) await page.getByText('暂无可用迷你游戏，可正常游玩图板游戏。').waitFor();
  await page.locator('[data-rule="rounds"]').selectOption('2');
  await page.locator('[data-rule="trophies"]').selectOption('20');
  await page.locator('[data-rule="fastWalk"]').check();
  await page.locator('[data-pl="add"]').click();
  await page.evaluate(() => { Math.random = () => 0; });
  await page.locator('[data-pl="start"]').click();
  await page.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.phase === 'board_turn', null, { timeout: 60000 });
  let sawSecondRound = false;
  let winner;
  for (let action = 0; action < 160; action++) {
    const state = await game();
    if (hasPool && state.phase === 'minigame_intro') {
      await page.locator('#btn-minigame-start:enabled').click();
      await page.locator('#btn-minigame-continue').waitFor({timeout: (state.minigameDuration*2+15)*1000});
      const result = await game();
      assert.equal(result.minigamesCompleted,1);
      assert.equal(result.minigameStandings.length,2);
      winner = result.minigameStandings[0].playerId;
      await page.locator('#btn-minigame-continue').click();
      const next = await game();
      assert.equal(next.phase,'board_turn');
      assert.equal(next.activePlayerId,winner);
      assert.equal(next.round,2);
      sawSecondRound = true;
      break;
    }
    if (!hasPool) {
      assert.equal(state.minigamesCompleted, 0);
      assert.doesNotMatch(state.phase, /^minigame_/);
    }
    if (state.phase === 'podium') break;
    if (state.round === 2) sawSecondRound = true;
    const route = page.locator('[data-board-route="0"]:visible').first();
    const dice = page.locator('#btn-roll-dice:visible:enabled');
    if (await route.count()) await route.click();
    else if (await dice.count()) await dice.click();
    const frame = await page.evaluate(() => window.__GAME_PROBE__.snapshot().frameCount);
    await page.waitForFunction(n => window.__GAME_PROBE__.snapshot().frameCount >= n + 20, frame);
  }
  assert.ok(sawSecondRound, '应进入第 2 棋盘回合');
  if (hasPool) {
    assert.notEqual(winner,undefined);
    console.log('单机棋盘：已按小游戏结果进入第 2 轮，首位玩家 ID',winner);
  } else {
    assert.equal((await game()).phase, 'podium');
    assert.equal((await game()).totalTurnsTaken, 4);
    console.log('空小游戏池：单机真人 + AI 正常完成两轮棋盘并进入领奖台');
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
