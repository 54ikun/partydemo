import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from 'playwright-core';
import { createServer } from 'vite';

const artifacts = fileURLToPath(new URL('./verification/', import.meta.url));
await mkdir(artifacts, { recursive: true });
const vite = await createServer({ server: { host: '127.0.0.1', port: 5193, strictPort: false }, logLevel: 'error' });
const browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL || 'msedge' });

async function checkDisposal(page) {
  const counts = await page.evaluate(async () => {
    const { MinigameHost } = await import('/src/minigames/host.ts');
    const { readCheckpoint } = await import('/src/game/lobbyState.ts');
    const players = readCheckpoint().players;
    const host = new MinigameHost({ add() {} });
    const counts = [];
    try {
      for (let run = 0; run < 2; run++) {
        host.start('crystal_collect', players, () => { throw new Error('cancelled round completed'); }, { seed: 108 });
        await host.ready();
        host.beginPlay();
        host.update(1 / 60, 1);
        const arena = host.group.getObjectByName('crystal_collect');
        const resources = new Map();
        function watch(object) {
          if (!object || resources.has(object)) return;
          resources.set(object, 0);
          object.addEventListener('dispose', () => resources.set(object, resources.get(object) + 1));
        }
        arena.traverse(mesh => {
          if (mesh.isInstancedMesh) watch(mesh);
          watch(mesh.geometry);
          watch(mesh.material);
          watch(mesh.material?.map);
        });
        host.stopAndHide();
        host.stopAndHide();
        if (arena.parent || host.group.visible || host.group.children.some(group => group.children.length)) {
          throw new Error('arena or runner still attached');
        }
        if ([...resources.values()].some(n => n !== 1)) throw new Error('resource missing or released twice');
        counts.push(resources.size);
      }
    } finally { host.dispose(); }
    return counts;
  });
  assert.ok(counts[0] > 20 && counts[0] === counts[1]);
  console.log('two clean exits, tracked resources per round:', counts);
}

async function checkCanvas(page) {
  const colors = await page.locator('#game > canvas').evaluate(async canvas => {
    const target = document.createElement('canvas');
    target.width = 64;
    target.height = 32;
    const g = target.getContext('2d', { willReadFrequently: true });
    for (let i = 0; i < 10; i++) {
      const count = await new Promise(resolve => requestAnimationFrame(() => {
        g.drawImage(canvas, 0, 0, 64, 32);
        resolve(new Set(new Uint32Array(g.getImageData(0, 0, 64, 32).data.buffer)).size);
      }));
      if (count > 50) return count;
    }
    return 0;
  });
  assert.ok(colors > 50, 'expected a rendered game canvas');
}

async function check(mobile) {
  const label = mobile ? 'landscape' : 'desktop';
  const page = await browser.newPage(mobile
    ? { ...devices['Pixel 7 landscape'], viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
    : { viewport: { width: 1366, height: 768 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const click = locator => mobile ? locator.tap() : locator.click();
  const game = () => page.evaluate(() => window.__GAME_PROBE__.snapshot().game);
  const phase = expected => page.waitForFunction(value => window.__GAME_PROBE__.snapshot().game.phase === value, expected, { timeout: 90000 });
  async function openLobby() {
    await page.goto(vite.resolvedUrls.local[0]);
    await click(page.getByRole('button', { name: '进入游戏', exact: true }));
    await page.waitForFunction(() => window.__GAME_PROBE__?.snapshot().ready);
    await click(page.locator('#btn-local-lobby'));
  }
  try {
    await openLobby();
    await page.locator('[data-rule="maxPlayers"]').selectOption('4');
    await page.locator('[data-rule="rounds"]').selectOption(mobile ? '1' : '2');
    await page.locator('[data-rule="mode"]').selectOption('mini');
    await page.locator('[data-rule="minigames"]').selectOption('4');
    for (let i = 0; i < 3; i++) await click(page.locator('[data-pl="add"]'));
    await click(page.locator('[data-pl="start"]'));
    await phase('minigame_intro');
    // Isolated browser storage: use the normal checkpoint path to go straight to game three.
    await page.evaluate(async () => {
      const { readCheckpoint, saveCheckpoint } = await import('/src/game/lobbyState.ts');
      saveCheckpoint({ ...readCheckpoint(), round: 3, games: 2 });
    });
    await openLobby();
    await click(page.locator('[data-pl="save"]'));
    await page.evaluate(() => { window.realRandom = Math.random; Math.random = () => 1791 / 2 ** 32; });
    await click(page.locator('[data-pl="resume"]'));
    await phase('minigame_intro');
    await page.evaluate(() => { Math.random = window.realRandom; });
    const before = await game();
    assert.equal(before.minigameId, 'crystal_collect');
    assert.equal(before.minigameTimeLeft, mobile ? 5.8 : 30);
    await phase('minigame_play');
    const start = (await game()).minigameHumanPosition;
    const client = await page.context().newCDPSession(page);
    if (mobile) {
      const stick = page.locator('.pp-minigame-stick');
      assert.equal(await page.locator('.pp-minigame-touch > button:visible').count(), 0);
      const box = await stick.boundingBox();
      const center = { id: 1, x: box.x + box.width / 2, y: box.y + box.height / 2 };
      await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [center] });
      await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...center, x: center.x + 55 }] });
    } else await page.keyboard.down('d');
    await page.waitForFunction(x => {
      const g = window.__GAME_PROBE__.snapshot().game;
      return g.minigameScore >= 5 && g.minigameHumanPosition?.[0] > x + 1;
    }, start[0], { timeout: 9000 });
    await page.screenshot({ path: artifacts + label + '.png' });
    if (mobile) await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    else await page.keyboard.up('d');
    await checkCanvas(page);
    assert.match(await page.locator('.pp-mg-hud').innerText(), /得分/);
    assert.ok((await game()).minigameTimeLeft < before.minigameTimeLeft);
    console.log(label, 'input + pickup + HUD passed');
    await phase('minigame_result');
    const end = await game();
    assert.equal(end.minigamesCompleted, 3);
    assert.equal(end.minigameStandings.length, before.players.length);
    const local = end.minigameStandings.find(row => row.playerId === before.humanPlayerId);
    assert.ok(local.score >= 5);
    for (const row of end.minigameStandings) {
      const p = end.players[row.playerId], old = before.players[row.playerId];
      assert.equal(p.keys, old.keys + row.keysAwarded);
      assert.deepEqual(p.items, row.itemAwarded ? [...old.items, row.itemAwarded] : old.items);
    }
    if (!mobile) await page.screenshot({ path: artifacts + 'result.png' });
    await click(page.locator('#btn-minigame-continue'));
    await phase('minigame_intro');
    const next = await game();
    assert.equal(next.round, 4);
    assert.equal(next.minigameId, 'cannon_circle');
    await checkDisposal(page);
    assert.deepEqual(errors, []);
    console.log(label, 'score', local.score, 'rewards + next round passed');
  } catch (error) {
    console.error(label, errors, await page.evaluate(() => document.body.innerText.slice(0, 350)));
    throw error;
  } finally { await page.close(); }
}
try {
  await vite.listen();
  await check(true);
  await check(false);
} finally {
  await browser.close();
  await vite.close();
}
