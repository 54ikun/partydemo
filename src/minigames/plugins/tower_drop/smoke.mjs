import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from 'playwright-core';
import { createServer } from 'vite';

const dir = fileURLToPath(new URL('../../../../test-results/tower-drop/', import.meta.url));
await mkdir(dir, { recursive: true });
const vite = await createServer({ server: { host: '127.0.0.1', port: 5193, strictPort: false }, logLevel: 'error' });

async function checkTower(page) {
  const checks = await page.evaluate(async () => {
    const { MinigameHost } = await import('/src/minigames/host.ts');
    const { readCheckpoint } = await import('/src/game/lobbyState.ts');
    const host = new MinigameHost({ add() {} });
    try {
      host.start('tower_drop',readCheckpoint().players,()=>{}, {seed:17, durationSec:30});
      await host.ready();
      host.beginPlay();
      const arena=host.group.getObjectByName('tower_drop');
      const thigh=host.group.getObjectByName('ThighL');
      let firstStride, swing=0;
      const pieces=[arena.getObjectByName('launch')];
      for (let i=1;i<=12;i++) pieces.push(arena.getObjectByName('disc-'+i),arena.getObjectByName('column-'+i));
      for (let frame=0;frame<160;frame++) {
        host.setTouchControl('primary',frame===0 || frame===83);
        host.setTouchControl('up',frame>=50 && frame<125);
        host.update(1/60,frame/60);
        // Sample the actual rig after landing has blended out, before the next jump.
        if (frame>=64 && frame<83) {
          firstStride ??= thigh.quaternion.clone();
          swing=Math.max(swing,firstStride.angleTo(thigh.quaternion));
        }
        for (const part of pieces) {
          if (!part?.visible || !part.parent?.visible || part.parent.parent !== arena) throw Error('tower section hidden or removed');
        }
      }
      return {pieces:pieces.length, score:host.getLocalScore(), height:host.getCameraPose(16/9).pos.y, swing};
    } finally { host.dispose(); }
  });
  assert.equal(checks.pieces,25);
  assert.ok(checks.swing > .2, '角色移动时腿部没有持续摆动');
  assert.ok(checks.score >= 3 && checks.height < 4);
  console.log('160 frames, persistent tower:', checks);
}

async function check(browser, mobile) {
  const name = mobile ? 'landscape' : 'desktop';
  const page = await browser.newPage(mobile ? { ...devices['Pixel 7 landscape'], viewport: { width: 844, height: 390 },
    deviceScaleFactor: 1, isMobile: true, hasTouch: true } : { viewport: { width: 1366, height: 768 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') console.log(m.location().url, m.text().slice(0, 200)); });
  const game = () => page.evaluate(() => window.__GAME_PROBE__.snapshot().game);
  const click = selector => mobile ? page.locator(selector).tap() : page.locator(selector).click();
  const phase = value => page.waitForFunction(v => window.__GAME_PROBE__.snapshot().game.phase === v, value, { timeout: 105000 });
  const shot = label => page.screenshot({ path: dir + label + '.png' });
  const open = async () => {
    await page.goto(vite.resolvedUrls.local[0]);
    await page.getByRole('button', { name: '进入游戏', exact: true }).click();
    await page.waitForFunction(() => window.__GAME_PROBE__?.snapshot().ready);
    await click('#btn-local-lobby');
  };
  try {
    await open();
    await page.locator('[data-rule="maxPlayers"]').selectOption(mobile ? '8' : '4');
    await page.locator('[data-rule="mode"]').selectOption('mini');
    await page.locator('[data-rule="minigames"]').selectOption('3');
    for (let i=1; i<(mobile ? 8 : 4); i++) await click('[data-pl="add"]');
    await click('[data-pl="start"]');
    await phase('minigame_intro');
    await page.evaluate(async () => {
      const { readCheckpoint, saveCheckpoint } = await import('/src/game/lobbyState.ts');
      saveCheckpoint({ ...readCheckpoint(), round: 2, games: 1 });
    });
    await open();
    await click('[data-pl="save"]');
    // Seed only the course. Three.js also uses Math.random for animation clip IDs.
    await page.evaluate(async () => {
      const { MinigameHost } = await import('/src/minigames/host.ts');
      const start = MinigameHost.prototype.start;
      MinigameHost.prototype.start = function (id, players, complete, options) {
        MinigameHost.prototype.start = start;
        return start.call(this, id, players, complete, { ...options, seed: 17 });
      };
    });
    await click('[data-pl="resume"]');
    await phase('minigame_intro');
    const before = await game();
    assert.equal(before.minigameId, 'tower_drop');
    assert.equal(before.minigameTimeLeft, 30);
    await click('#btn-minigame-start:enabled');
    await phase('minigame_play');
    if (!mobile) await shot('start');
    if (mobile) await click('.pp-minigame-touch [data-control="primary"]');
    else await page.keyboard.press('Space');
    await page.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.minigameScore > 0, null, { timeout: 10000 });
    let jump;
    let release;
    if (mobile) {
      const box = await page.locator('.pp-minigame-stick').boundingBox();
      const point = { x: box.x + box.width/2, y: box.y + box.height/2, id: 1 };
      const session = await page.context().newCDPSession(page);
      const touch = (type, touchPoints) => session.send('Input.dispatchTouchEvent', { type, touchPoints });
      const button = await page.locator('.pp-minigame-touch [data-control="primary"]').boundingBox();
      const forward = {...point, y: point.y - 55};
      const action = {x:button.x+button.width/2, y:button.y+button.height/2, id:2};
      await touch('touchStart', [point]);
      await touch('touchMove', [forward]);
      jump = () => touch('touchStart',[forward,action]);
      release = () => touch('touchEnd', []);
    } else {
      await page.keyboard.down('w');
      jump = () => page.keyboard.press('Space');
      release = () => page.keyboard.up('w');
    }
    await page.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.minigameHumanPosition?.[0] > .4);
    await shot(name);
    await page.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.minigameHumanPosition?.[0] > 3.65, null, {timeout:4000});
    await jump();
    await page.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.minigameHumanPosition?.[1] < -8.3, null, {timeout:4000});
    await release();
    if (!mobile) await shot('crossing');
    await page.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.minigameScore >= 3, null, {timeout:4000});
    if (!mobile) await shot('descent');
    const colors = await page.locator('#game > canvas').evaluate(async canvas => {
      const target = document.createElement('canvas');
      target.width = 96;
      target.height = 54;
      const g = target.getContext('2d', { willReadFrequently: true });
      for (let i=0; i<15; i++) {
        const count = await new Promise(resolve => requestAnimationFrame(() => {
          g.drawImage(canvas, 0, 0, 96, 54);
          resolve(new Set(new Uint32Array(g.getImageData(0,0,96,54).data.buffer)).size);
        }));
        if (count > 100) return count;
      }
      return 0;
    });
    assert.ok(colors > 100);
    console.log(name, 'rendered colors:', colors, 'score:', (await game()).minigameScore);
    await phase('minigame_result');
    const end = await game();
    assert.ok(end.minigameStandings.find(r => r.playerId === before.humanPlayerId).score > 0);
    assert.equal(end.minigamesCompleted, 2);
    assert.equal(end.minigameStandings.length, before.players.length);
    end.minigameStandings.forEach((row, i) => {
      assert.equal(row.rank, i+1);
      assert.equal(end.players[row.playerId].keys, before.players[row.playerId].keys + row.keysAwarded);
    });
    if (!mobile) await shot('result');
    await click('#btn-minigame-continue');
    await phase('minigame_intro');
    const next = await game();
    assert.equal(next.round, 3);
    assert.equal(next.minigameId, 'spike_jump');
    if (!mobile) await checkTower(page);
    assert.deepEqual(errors, []);
    console.log(name, 'scores:', end.minigameStandings.map(r=>r.score), 'paid and rotated');
  } catch (error) {
    console.error(errors, await page.evaluate(() => document.body.innerText.slice(0,500)));
    throw error;
  } finally { await page.close(); }
}
let browser;
try {
  await vite.listen();
  browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL || 'msedge' });
  if (!process.argv.includes('--mobile')) await check(browser, false);
  if (!process.argv.includes('--desktop')) await check(browser, true);
} finally {
  await browser?.close();
  await vite.close();
}
