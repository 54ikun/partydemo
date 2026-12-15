import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from 'playwright-core';
import { createServer } from 'vite';

const artifacts = fileURLToPath(new URL('../test-results/', import.meta.url));
await mkdir(artifacts, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL || 'msedge' });
const vite = await createServer({ server: { host: '127.0.0.1', port: 5193, strictPort: false }, logLevel: 'error' });

// Use the loaded assets and an isolated host so these exits do not advance the saved match.
async function checkRotation(page, client) {
  const listeners = async () => {
    const { result } = await client.send('Runtime.evaluate', {
      includeCommandLineAPI: true, returnByValue: true,
      expression: "['keydown','keyup','blur','focusin'].map(k => getEventListeners(window)[k]?.length ?? 0)",
    });
    return result.value;
  };
  const baseline = await listeners();
  const host = await page.evaluateHandle(async () => {
    const { MinigameHost } = await import('/src/minigames/host.ts');
    return new MinigameHost({ add() {} });
  });
  const counts = [];
  try {
    for (let cycle = 0; cycle < 2; cycle++) {
      const resources = {};
      for (const id of ['cannon_circle', 'breaking_blocks', 'crystal_collect']) {
        await host.evaluate(async (host, id) => {
          const { readCheckpoint } = await import('/src/game/lobbyState.ts');
          const { players } = readCheckpoint();
          host.start(id, players, () => { throw Error('unexpected settlement'); }, { seed: 108 });
          await host.ready();
          if (!host.beginPlay()) throw Error('host not ready');
          for (let i = 1; i <= 60; i++) host.update(1 / 60, i / 60);
          if (host.group.children[0].children.length !== players.length) throw Error('incorrect actor count');
        }, id);
        assert.deepEqual(await listeners(), baseline.map(n => n + 1));
        resources[id] = await host.evaluate(host => {
          const [actors, arena] = host.group.children;
          const tracked = new Map();
          function watch(resource) {
            if (!resource || tracked.has(resource)) return;
            tracked.set(resource, 0);
            resource.addEventListener('dispose', () => tracked.set(resource, tracked.get(resource) + 1));
          }
          arena.traverse(obj => {
            if (obj.isInstancedMesh) watch(obj);
            watch(obj.geometry);
            if (Array.isArray(obj.material)) obj.material.forEach(watch);
            else watch(obj.material);
          });
          host.stopAndHide();
          host.stopAndHide();
          if (arena.parent || actors.children.length || host.group.children.length !== 1 || host.group.visible) {
            throw Error('arena or actors still attached');
          }
          if (!tracked.size || [...tracked.values()].some(n => n !== 1)) throw Error('missing or duplicate disposal');
          return tracked.size;
        });
        assert.deepEqual(await listeners(), baseline);
      }
      counts.push(resources);
    }
    assert.deepEqual(counts[0], counts[1]);
    console.log('two rotations, listeners restored, actors detached, released per pass:', counts[0]);
  } finally {
    await host.evaluate(host => host.dispose());
    await host.dispose();
  }
}

async function check(mode) {
  const mobile = mode === 'mini';
  const page = await browser.newPage(mobile
    ? { ...devices['Pixel 7 landscape'], viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }
    : { viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const click = locator => mobile ? locator.tap() : locator.click();
  const game = () => page.evaluate(() => window.__GAME_PROBE__.snapshot().game);
  const phase = expected => page.waitForFunction(value => window.__GAME_PROBE__.snapshot().game.phase === value, expected, { timeout: 90000 });
  const client = await page.context().newCDPSession(page);
  const touch = (type, touchPoints = []) => client.send('Input.dispatchTouchEvent', { type, touchPoints });
  const point = async (control, id) => {
    const box = await page.locator(`.pp-minigame-touch [data-control="${control}"]`).boundingBox();
    return { id, x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  try {
    await page.goto(vite.resolvedUrls.local[0]);
    await click(page.getByRole('button', { name: '进入游戏', exact: true }));
    await page.waitForFunction(() => window.__GAME_PROBE__?.snapshot().ready);
    await click(page.getByRole('button', { name: /单机.*进入本地大厅/ }));
    await page.locator('[data-rule="maxPlayers"]').selectOption('4');
    await page.locator('[data-rule="rounds"]').selectOption(mobile ? '1' : '2');
    if (mobile) {
      await page.locator('[data-rule="mode"]').selectOption('mini');
      await page.locator('[data-rule="minigames"]').selectOption('3');
    }
    const count = mobile ? 4 : 2;
    for (let i = 1; i < count; i++) await click(page.locator('[data-pl="add"]'));
    await click(page.locator('[data-pl="start"]'));
    if (!mobile) {
      await phase('board_turn');
      // Keep the board traversal short. The real turn barrier still has to open.
      await page.evaluate(() => { Math.random = () => 0; });
      await page.locator('#btn-roll-dice').click();
      await page.waitForFunction(() => {
        const state = window.__GAME_PROBE__.snapshot().game;
        if (state.phase !== 'board_turn') return true;
        if (state.turnStep === 'branch_choice') document.querySelector('[data-board-route="0"]')?.click();
        return false;
      }, null, { timeout: 60000 });
      assert.equal((await game()).totalTurnsTaken, count);
    }
    for (const id of mobile ? ['cannon_circle', 'breaking_blocks'] : ['cannon_circle']) {
      await phase('minigame_intro');
      const before = await game();
      assert.equal(before.matchMode, mode);
      assert.equal(before.minigameId, id);
      assert.equal(before.minigameTimeLeft, mobile ? 5.8 : 14);
      await phase('minigame_play');
      const start = (await game()).minigameHumanPosition;
      if (mobile) await touch('touchStart', [await point('right', 1), await point('primary', 2)]);
      else { await page.keyboard.down('d'); await page.keyboard.press('Space'); }
      await page.waitForFunction(x => {
        const p = window.__GAME_PROBE__.snapshot().game.minigameHumanPosition;
        return p && p[0] > x + .1 && p[1] > .2;
      }, start[0], { timeout: 8000 });
      if (mobile) await touch('touchEnd');
      else await page.keyboard.up('d');
      await page.screenshot({ path: artifacts + 'migration-' + mode + '-' + id + '.png' });
      await phase('minigame_result');
      const end = await game();
      assert.equal(end.minigamesCompleted, before.minigamesCompleted + 1);
      assert.equal(new Set(end.minigameStandings.map(s => s.playerId)).size, count);
      for (const row of end.minigameStandings) {
        const p = end.players[row.playerId], old = before.players[row.playerId];
        assert.equal(row.keysAwarded, [15, 10, 6][row.rank - 1] ?? 3);
        assert.equal(p.keys, old.keys + row.keysAwarded);
        assert.deepEqual(p.items, row.itemAwarded ? [...old.items, row.itemAwarded] : old.items);
      }
      await click(page.locator('#btn-minigame-continue'));
      await phase(mobile ? 'minigame_intro' : 'board_turn');
      const next = await game();
      assert.equal(next.round, before.round + 1);
      const order = await page.evaluate(async () => (await import('/src/game/lobbyState.ts')).readCheckpoint().order);
      assert.deepEqual(order, end.minigameStandings.map(s => s.playerId));
      if (mobile) assert.equal(next.minigameId, id === 'cannon_circle' ? 'breaking_blocks' : 'crystal_collect');
      else assert.equal(next.activePlayerId, order[0]);
      console.log(mode, id, before.minigameTimeLeft, 'move + jump, results, rewards, next round', next.round);
    }
    if (!mobile) await checkRotation(page, client);
    assert.deepEqual(errors, []);
  } catch (error) {
    await page.screenshot({ path: artifacts + 'migration-' + mode + '-failure.png' });
    console.error(mode, errors, await page.evaluate(() => document.body.innerText.slice(0, 500)));
    throw error;
  } finally { await page.close(); }
}

try {
  await vite.listen();
  await check('mini');
  await check('board');
} finally {
  await browser.close();
  await vite.close();
}
