import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium, devices } from 'playwright-core';

const mobile = process.argv.includes('--mobile');
const folder = process.env.ARTIFACT_DIR || 'test-results/practice';
await mkdir(folder, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL || 'msedge' });
try {
  const page = await browser.newPage(mobile ? { ...devices['Pixel 7 landscape'], deviceScaleFactor: 1 } : { viewport: { width: 1440, height: 810 } });
  const errors = [], maps = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', res => {
    if (res.status() >= 400 && !res.url().endsWith('favicon.ico')) errors.push(`${res.status()} ${res.url()}`);
    if (/\/assets\/maps\/.*\.glb/.test(res.url())) maps.push(res.url());
  });
  const game = () => page.evaluate(() => window.__GAME_PROBE__.snapshot().game);
  const save = () => page.evaluate(() => localStorage.getItem('party-checkpoint-astral-v2'));
  const shot = name => page.screenshot({ path: `${folder}/${mobile ? 'touch' : 'pc'}-${name}.png` });
  const click = selector => mobile ? page.locator(selector).tap() : page.locator(selector).click();
  const prepared = () => page.locator('#btn-minigame-start:enabled').waitFor({ timeout: 60000 });
  const until = left => page.waitForFunction(value => window.__GAME_PROBE__.snapshot().game.minigameTimeLeft <= value, left);
  const play = () => page.locator('#btn-practice-restart').waitFor();
  const landscape = page.viewportSize();
  const portraitShot = async name => {
    if (!mobile) return;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(500);
    await shot(`portrait-${name}`);
    await page.setViewportSize(landscape);
    await page.waitForTimeout(500);
  };
  const sample = () => page.evaluate(async () => {
    const canvas = document.querySelector('#game > canvas');
    const copy = document.createElement('canvas');
    copy.width = 96; copy.height = 54;
    const ctx = copy.getContext('2d');
    for (let i = 0; i < 12; i++) {
      await new Promise(requestAnimationFrame);
      ctx.drawImage(canvas, 0, 0, 96, 54);
      const pixels = ctx.getImageData(0, 0, 96, 54).data;
      const colors = new Set(new Uint32Array(pixels.buffer)).size;
      if (colors > 128) return { colors, data: Array.from(pixels) };
    }
    throw Error('没有有效的练习场地画面');
  });

  await page.goto(process.env.GAME_URL || 'http://127.0.0.1:5174/');
  await page.getByRole('button', { name: '进入游戏', exact: true }).click();
  await page.waitForFunction(() => window.__GAME_PROBE__?.snapshot().ready);
  const before = await save();
  await shot('home');
  await portraitShot('home');
  await click('#btn-menu-practice');
  const ai = n => `input[name="practice-ai"][value="${n}"]`;
  assert.ok(await page.locator(ai(0)).isChecked());
  if (process.argv.includes('--ai')) {
    const roulette = '[data-practice-game="russian_roulette"]';
    for (const count of [7,1]) {
      await click(ai(count));
      assert.equal(await page.locator('.pp-practice-head output').innerText(), `共 ${count+1} 人`);
      await page.locator(roulette).scrollIntoViewIfNeeded();
      await page.locator(`${roulette} img`).evaluate(img=>img.decode());
      await shot(`ai-${count}-select`);
      if (count===7) await portraitShot('ai-select');
      await click(roulette); await prepared();
      const start = await game();
      assert.equal(start.matchMode,'practice');
      assert.equal(start.players.length,count+1);
      assert.equal(start.players.filter(p=>p.isHuman).length,1);
      assert.equal(start.lobby.occupied,0);
      assert.equal(start.boardInitialized,false);
      assert.match(await page.locator('.mg-goal').innerText(),/同台全员出局/);
      await shot(`ai-${count}-intro`);
      await click('#btn-minigame-start'); await play();
      const a = await sample();
      await page.waitForFunction(()=>window.__GAME_PROBE__.snapshot().game.minigameTimeLeft>3);
      await until(3);
      const b = await sample();
      assert.ok(a.data.filter((v,i)=>Math.abs(v-b.data[i])>15).length>80);
      await shot(`ai-${count}-play`);
      if (count===7) {
        await click('#btn-practice-restart'); await play();
      } else {
        await page.locator('.mg-ai-result').waitFor({timeout:60000});
        const end = await game();
        const mine = end.minigameStandings.find(r=>r.playerId===end.humanPlayerId);
        assert.equal(await page.locator('.pp-result-row.self b').innerText(),`#${mine.rank}`);
        assert.equal(await page.locator('.pp-result-row').count(),2);
        assert.equal(await page.locator('.mg-keys,.pp-result-item').count(),0);
        assert.ok(end.minigameStandings.every(r=>r.keysAwarded===0 && r.itemAwarded===null));
        assert.equal(end.minigamesCompleted,0);
        await shot('ai-result');
        await click('#btn-minigame-continue'); await play();
      }
      assert.equal((await game()).minigameAliveCount,count+1);
      await click('#btn-practice-select');
      assert.ok(await page.locator(ai(count)).isChecked());
    }
    await click(ai(0));
    await click(roulette); await prepared();
    assert.equal((await game()).players.length,1);
    assert.match(await page.locator('.mg-goal').innerText(),/连续三轮/);
    await click('#btn-practice-select');
    assert.equal(await save(),before);
    console.log('AI practice: 7 → 1 → 0, live simulation, replay, rankings and solo rules verified');
  }
  const entry = '[data-practice-game="spike_jump"]';
  await page.locator(`${entry} img`).evaluate(img => img.decode());
  await shot('select');
  await portraitShot('select');
  await click(entry);
  await prepared();
  const initial = await game();
  assert.equal(initial.matchMode, 'practice');
  assert.equal(initial.minigameId, 'spike_jump');
  assert.equal(initial.boardInitialized, false);
  assert.deepEqual(initial.players.map(p => p.isHuman), [true]);
  assert.deepEqual(initial.minigameReadyIds, [0]);
  assert.equal(initial.lobby.occupied, 0);
  assert.equal(initial.inOnlineRoom, false);
  assert.doesNotMatch(await page.locator('.mg-intro').innerText(), /Space|Shift|WASD|空格|键盘/i);
  assert.deepEqual(await page.locator('.mg-actions kbd, .mg-actions b').allTextContents(), ['左侧', '蹲下', '右侧', '跳跃']);
  const a = await sample();
  await page.waitForTimeout(500);
  const b = await sample();
  const changed = a.data.filter((v, i) => Math.abs(v - b.data[i]) > 15).length;
  assert.ok(changed > 180);
  assert.equal((await game()).minigameTimeLeft, 60);
  await shot('intro');
  await portraitShot('intro');
  await click('#btn-minigame-start');
  await play();
  const duck = await page.getByRole('button', { name: '蹲下', exact: true }).boundingBox();
  const jump = await page.getByRole('button', { name: '跳跃', exact: true }).boundingBox();
  assert.ok(duck.x + duck.width < landscape.width / 4 && jump.x > landscape.width * .75);
  await until(56);
  const live = await sample();
  await shot('play');
  await until(55.7);
  await click('[data-control=primary]');
  await until(55.2);
  const jumped = await game();
  assert.ok(jumped.minigameHumanPosition[1] > .9);
  assert.equal(jumped.minigameScore, 1);
  await shot('jump');
  await until(54.5);
  if (mobile) await click('[data-control=secondary]');
  else await page.keyboard.down('Shift');
  await until(54);
  if (!mobile) await page.keyboard.up('Shift');
  assert.equal((await game()).minigameScore, 2);
  await portraitShot('play');
  await until(51.5);
  const hit = await game();
  assert.equal(hit.minigameScore, 2);
  assert.ok(hit.minigameHumanPosition[2] < 0 && hit.minigameScores[0].alive);
  await page.locator('#btn-minigame-continue').waitFor({ timeout: 45000 });
  const end = await game();
  assert.equal(end.phase, 'minigame_result');
  const [result] = end.minigameStandings;
  assert.deepEqual([result.score, result.eliminated, result.keysAwarded, result.itemAwarded], [2, true, 0, null]);
  assert.ok(result.survivedSec < 30 && end.minigameTimeLeft > 0);
  assert.equal(end.minigamesCompleted, 0);
  assert.deepEqual(end.players, initial.players);
  assert.equal(await page.locator('.mg-keys,.pp-result-item').count(), 0);
  await shot('result');
  await portraitShot('result');
  if (mobile) await click('#btn-minigame-continue');
  else await page.keyboard.press('Space');
  await play();
  assert.equal((await game()).minigameScore, 0);
  if (!mobile) {
    await page.keyboard.press('Space');
    await until(59.7);
    assert.ok((await game()).minigameHumanPosition[1] > .9);
  }
  await until(58.5);
  await click('#btn-practice-restart');
  await play();
  const fresh = await game();
  assert.ok(fresh.minigameTimeLeft > 59 && fresh.minigameAliveCount === 1 && fresh.minigameStandings.length === 0);
  await click('#btn-practice-select');
  assert.equal((await game()).menuView, 'practice');
  assert.equal(await page.locator('.mg-player,.pp-minigame-touch:visible').count(), 0);
  await click(entry);
  await prepared();
  await click('#btn-minigame-home');
  assert.equal((await game()).menuView, 'home');
  assert.equal(await save(), before);
  assert.deepEqual(maps, []);
  console.log({ mobile, pixels: [a.colors, b.colors, live.colors], changed, hitScore: hit.minigameScore, result, freshTime: fresh.minigameTimeLeft, maps });

  if (!mobile) {
    // A real two-seat checkpoint should survive another practice session intact.
    await click('#btn-local-lobby');
    await click('[data-pl=name]');
    await page.locator('#pl-name-input').fill('练习选手');
    await click('[data-pl=apply]');
    await click('[data-pl=add]');
    await page.locator('[data-rule=mode]').selectOption('mini');
    await click('[data-pl=start]');
    await prepared();
    assert.equal((await game()).matchMode, 'mini');
    assert.equal((await game()).players.length, 2);
    assert.equal(await page.locator('#btn-practice-select').count(), 0);
    const checkpoint = await save();
    assert.ok(checkpoint);
    await click('#btn-minigame-home');
    await click('#btn-menu-practice');
    await click(entry);
    await prepared();
    assert.equal((await game()).players[0].name, '练习选手');
    await click('#btn-minigame-start');
    await play();
    await click('#btn-minigame-home');
    assert.equal(await save(), checkpoint);
    await click('#btn-local-lobby');
    assert.equal((await game()).lobby.bots, 1);
    await click('[data-pl=save]');
    await click('[data-pl=resume]');
    await prepared();
    assert.equal((await game()).players.length, 2);
    console.log('Local profile, two-seat checkpoint and resume verified');
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
