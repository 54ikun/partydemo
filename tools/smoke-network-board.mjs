import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
const browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL || 'msedge' });
const errors = [];
try {
  for (const map of ['astral']) {
    const contexts = await Promise.all([browser.newContext(), browser.newContext()]);
    try {
      const pages = await Promise.all(contexts.map(context => context.newPage()));
      await Promise.all(pages.map(async page => {
        page.on('pageerror', error => errors.push(error.message));
        await page.addInitScript(() => {
          window.__B_NETWORK_SOCKETS__ = [];
          const Native = window.WebSocket;
          window.WebSocket = class extends Native {
            constructor(...args) { super(...args); window.__B_NETWORK_SOCKETS__.push(this); }
          };
        });
        await page.goto(process.env.GAME_URL || 'http://127.0.0.1:5174');
        await page.getByRole('button', { name: '进入游戏', exact: true }).click();
        await page.waitForFunction(() => window.__GAME_PROBE__?.snapshot().ready);
        await page.locator('#btn-menu-multiplayer').click();
        await page.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.multiplayerStatus === 'ready');
      }));
      const [a, b] = pages;
      await a.locator('#btn-create-room').click();
      await a.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.inOnlineRoom);
      assert.equal(await a.locator('[data-rule="map"]').inputValue(), map);
      await b.locator('#btn-refresh-rooms').click();
      const roomId = await a.evaluate(() => {
        const sockets = window.__B_NETWORK_SOCKETS__.filter(socket => socket.url.includes('sessionId='));
        return new URL(sockets.at(-1).url).pathname.split('/').at(-1);
      });
      const inviteLink = await a.locator('#room-invite-link').inputValue();
      const invite = new URL(inviteLink);
      assert.deepEqual([...invite.searchParams.keys()], ['room']);
      assert.equal(invite.searchParams.get('room'), roomId);
      await b.goto(inviteLink);
      await b.getByRole('button', { name: '进入游戏', exact: true }).click();
      await b.waitForFunction(() => window.__GAME_PROBE__?.snapshot().ready);
      await b.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.multiplayerStatus === 'ready');
      assert.equal(await b.locator('#invite-room-code').inputValue(), roomId);
      await b.locator('#btn-join-code').click();
      await a.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.lobby.occupied === 2);
      {
        await b.route('**/assets/maps/*.glb', route => route.fulfill({ status: 503, body: 'B阶段测试资源失败' }));
        await a.locator('[data-pl="start"]').click();
        await a.waitForFunction(() => document.querySelector('#network-status')?.textContent?.includes('加载失败')).catch(async error => {
          console.log(JSON.stringify(await Promise.all(pages.map(page => page.evaluate(() => ({ status: document.querySelector('#network-status')?.textContent, game: window.__GAME_PROBE__?.snapshot().game }))))));
          throw error;
        });
        await Promise.all(pages.map(page => page.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.phase === 'title')));
        await b.unroute('**/assets/maps/*.glb');
        // 下一代次阻塞资源并由玩家取消，旧请求即使返回也不得开局。
        let cancelRelease;
        const cancelHeld = new Promise(resolve => { cancelRelease = resolve; });
        let cancelRequested;
        const cancelRequest = new Promise(resolve => { cancelRequested = resolve; });
        await b.route('**/assets/maps/*.glb', async route => { cancelRequested(); await cancelHeld; await route.continue().catch(() => {}); });
        await a.locator('[data-pl="start"]').click();
        await cancelRequest;
        const stableButton = await a.locator('#btn-network-exit').elementHandle();
        const bounds = await stableButton.boundingBox();
        await a.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
        await a.mouse.down();
        await a.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        assert.equal(await stableButton.evaluate(button => button === document.querySelector('#btn-network-exit') && button.isConnected), true);
        await a.mouse.up();
        await Promise.all(pages.map(page => page.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.phase === 'title')));
        cancelRelease();
        await b.unroute('**/assets/maps/*.glb');
      }
      let releaseDownload;
      const heldDownload = new Promise(resolve => { releaseDownload = resolve; });
      let downloadRequested;
      const requested = new Promise(resolve => { downloadRequested = resolve; });
      await b.route('**/assets/maps/*.glb', async route => { downloadRequested(); await heldDownload; await route.continue().catch(() => {}); });
      await a.locator('[data-pl="start"]').click();
      await requested;
      await a.locator('#network-status').getByText(/地图准备/).waitFor();
      assert.notEqual(await a.evaluate(() => window.__GAME_PROBE__.snapshot().game.phase), 'board_turn');
      assert.notEqual(await b.evaluate(() => window.__GAME_PROBE__.snapshot().game.phase), 'board_turn');
      releaseDownload();
      await Promise.all(pages.map(page => page.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.phase === 'board_turn', null, { timeout: 60000 })));
      assert.match(await a.locator('#network-status').textContent(), /已连接/);
      assert.doesNotMatch(await a.locator('#network-status').textContent(), /取消|加载失败/);
      // 强制关闭客户端WebSocket，验证await_roll期间自动恢复且保留同一席位。
      const beforeReconnect = await a.evaluate(() => window.__GAME_PROBE__.snapshot().game.players.map(player => player.nodeId));
      await a.evaluate(() => {
        for (const socket of window.__B_NETWORK_SOCKETS__ || []) if (socket.url.includes('sessionId=')) socket.close();
      });
      await a.locator('#network-status').getByText(/恢复连接/).waitFor();
      assert.equal(await a.evaluate(() => window.__GAME_PROBE__.snapshot().game.inOnlineRoom), false);
      await a.waitForFunction(() => {
        const sockets = window.__B_NETWORK_SOCKETS__.filter(socket => socket.url.includes('sessionId='));
        return sockets.length >= 2 && sockets.at(-1).readyState === WebSocket.OPEN;
      });
      await a.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.turnStep === 'action_choice');
      assert.deepEqual(await a.evaluate(() => window.__GAME_PROBE__.snapshot().game.players.map(player => player.nodeId)), beforeReconnect);
      await b.keyboard.press('Space');
      await a.locator('#btn-roll-dice').click();
      for (let step = 0; step < 40; step++) {
        const current = await a.evaluate(() => window.__GAME_PROBE__.snapshot().game.boardTrial);
        if (current.completedTurns > 0) break;
        if (current.phase === 'branch_choice') await a.keyboard.press('1');
        if (['chest_choice','reaper_choice'].includes(current.phase)) await a.locator('[data-board-choice]').first().click();
        await a.waitForFunction(revision => window.__GAME_PROBE__.snapshot().game.boardTrial.revision > revision, current.revision);
      }
      await Promise.all(pages.map(page => page.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.boardTrial.completedTurns === 1)));
      const shared = await Promise.all(pages.map(page => page.evaluate(() => window.__GAME_PROBE__.snapshot().game.boardTrial)));
      assert.deepEqual(shared[0], shared[1]);
      assert.equal(shared[0].map, map);
      assert.equal(shared[0].turnSessionId, shared[0].order[1]);
      await a.locator('#btn-back-home').click();
      await b.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.phase === 'title');
      console.log(JSON.stringify({ map, sharedTurns: shared[0].completedTurns, errors }));
    } finally { await Promise.all(contexts.map(context => context.close())); }
  }
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
