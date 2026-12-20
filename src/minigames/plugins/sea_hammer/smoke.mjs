import { chromium, devices } from 'playwright-core';
import { mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const mobile = process.argv.includes('--mobile');
const party = process.argv.includes('--party');
const out = `test-results/sea-hammer/${party ? 'party' : 'practice'}-${mobile ? 'touch' : 'pc'}`;
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge' });
try {
  const page = await browser.newPage(mobile ? { ...devices['Pixel 7 landscape'], deviceScaleFactor: 1 }
    : { viewport: { width: 1440, height: 810 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => {
    if (m.type() === 'error' && !m.location().url.endsWith('/favicon.ico')) errors.push(m.text().slice(0, 420));
  });
  const shot = name => page.screenshot({ path: `${out}/${name}.png` });
  const click = s => mobile ? page.locator(s).tap() : page.locator(s).click();
  const game = () => page.evaluate(() => window.__GAME_PROBE__.snapshot().game);
  const phase = value => page.waitForFunction(v => window.__GAME_PROBE__.snapshot().game.phase === v, value);
  const until = left => page.waitForFunction(v => window.__GAME_PROBE__.snapshot().game.minigameTimeLeft <= v, left);
  const sample = () => page.evaluate(async () => {
    const src = document.querySelector('#game > canvas');
    const dst = document.createElement('canvas');
    dst.width = 96; dst.height = 54;
    const ctx = dst.getContext('2d');
    for (let i = 0; i < 15; i++) {
      await new Promise(requestAnimationFrame);
      ctx.drawImage(src, 0, 0, 96, 54);
      const rgba = ctx.getImageData(0, 0, 96, 54).data;
      if (new Set(new Uint32Array(rgba.buffer)).size > 180) return Array.from(rgba);
    }
    throw Error('No 3D frame');
  });
  const open = async () => {
    await page.goto(process.env.GAME_URL || 'http://127.0.0.1:5174/');
    await page.getByRole('button', { name: '进入游戏', exact: true }).click();
    await page.waitForFunction(() => window.__GAME_PROBE__?.snapshot().ready);
  };
  await open();
  if (party) {
    await click('#btn-local-lobby');
    await page.locator('[data-rule=maxPlayers]').selectOption('8');
    await page.locator('[data-rule=mode]').selectOption('mini');
    await page.locator('[data-rule=minigames]').selectOption('10');
    for (let i = 1; i < 8; i++) await click('[data-pl=add]');
    await click('[data-pl=start]');
    await phase('minigame_intro');
    await page.evaluate(async () => {
      const { readCheckpoint, saveCheckpoint } = await import('/src/game/lobbyState.ts');
      const { listMinigames } = await import('/src/minigames/registry.ts');
      const games = listMinigames(8).findIndex(m => m.id === 'sea_hammer');
      saveCheckpoint({ ...readCheckpoint(), games, round: games+1 });
    });
    await open();
    await click('#btn-local-lobby');
    await click('[data-pl=save]');
    await click('[data-pl=resume]');
  } else {
    await click('#btn-menu-practice');
    const cover = page.locator('[data-practice-game=sea_hammer] img');
    await cover.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => document.querySelector('[data-practice-game=sea_hammer] img')?.naturalWidth > 0);
    await click('[data-practice-game=sea_hammer]');
  }
  await page.locator('#btn-minigame-start:enabled').waitFor({ timeout: 60000 });
  assert.equal((await game()).minigameId, 'sea_hammer');
  assert.equal((await game()).minigameTimeLeft, 60);
  assert.equal((await game()).players.length, party ? 8 : 1);
  const a = await sample();
  await page.waitForTimeout(510);
  const b = await sample();
  const changed = a.filter((v, i) => Math.abs(v - b[i]) > 25).length;
  assert.ok(changed > 90);
  await shot('intro');
  await click('#btn-minigame-start');
  await phase('minigame_play');
  await until(59.6);
  assert.equal(await page.locator('#btn-minigame-recenter:visible').count(), 1);
  await shot('play');
  if (party) {
    if (process.argv.includes('--cover')) {
      const data = await page.evaluate(async () => {
        const src = document.querySelector('#game > canvas');
        const dst = document.createElement('canvas');
        dst.width = 1200; dst.height = 500;
        const ctx = dst.getContext('2d');
        for (let i = 0; i < 20; i++) {
          await new Promise(requestAnimationFrame);
          const h = src.width * 5 / 12;
          ctx.drawImage(src, 0, (src.height-h)/2, src.width, h, 0, 0, 1200, 500);
          if (ctx.getImageData(600, 250, 1, 1).data[3]) return dst.toDataURL('image/webp', .94).split(',')[1];
        }
        throw Error('Empty canvas');
      });
      const bytes = Buffer.from(data, 'base64');
      assert.ok(bytes.length > 15000);
      await writeFile(`${out}/practice.webp`, bytes);
    }
    await until(56);
    await shot('elimination');
    assert.ok((await game()).minigameScores.some(p => !p.alive));
    const camera = await page.evaluate(async () => {
      const { MinigameHost } = await import('/src/minigames/host.ts');
      const { readCheckpoint } = await import('/src/game/lobbyState.ts');
      const players = readCheckpoint().players.map((p, i) => ({ ...p, isHuman: i === 4 }));
      const host = new MinigameHost({ add() {} });
      try {
        host.start('sea_hammer', players, () => {}, { seed: 42 });
        await host.ready();
        host.beginPlay();
        host.update(1/60, 0);
        const eye = () => host.getCameraPose(16/9).pos.sub(host.origin);
        const start = eye();
        host.thirdPerson.drag(.25, .05);
        const change = start.distanceTo(eye());
        host.thirdPerson.recenter();
        return { seat: host.getHumanPosition(), eye: start.toArray(), change, reset: start.distanceTo(eye()) };
      } finally { host.dispose(); }
    });
    console.log(camera);
    assert.ok(camera.eye[2] < camera.seat[2] - 7.5 && camera.seat[2] < -5 && camera.eye[1] < 4);
    assert.ok(camera.change > 3 && camera.reset < .001);
  } else {
    await until(58.9);
    if (mobile) await click('[data-control=primary]');
    else await page.keyboard.press('Space');
    await until(58.5);
    assert.ok((await game()).minigameHumanPosition[1] > 1.3);
    await shot('jump');
    await until(58.2);
    assert.ok((await game()).minigameScores[0].alive);
    const { width, height } = page.viewportSize();
    await page.mouse.move(width*.45, height*.45);
    await page.mouse.down();
    await page.mouse.move(width*.62, height*.48, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(180);
    await shot('orbit');
    await click('#btn-minigame-recenter');
    await page.waitForTimeout(200);
    await shot('recenter');
    if (mobile) {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(450);
      await shot('portrait');
      await page.setViewportSize({ width: 844, height: 390 });
    }
    await phase('minigame_result');
    const [result] = (await game()).minigameStandings;
    assert.ok(result.eliminated && result.survivedSec > 3 && result.survivedSec < 4);
    await shot('result');
    await click('#btn-minigame-continue');
    await phase('minigame_play');
    assert.ok((await game()).minigameScores[0].alive);
  }
  assert.deepEqual(errors, []);
  console.log({ mobile, party, changed, out });
} finally {
  await browser.close();
}
