// Run from the project root with a Vite dev server. --party uses an isolated local checkpoint.
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const {chromium,devices} = createRequire(resolve('package.json'))('playwright-core');
const party = process.argv.includes('--party'), mobile = process.argv.includes('--mobile');
const out = resolve(process.env.SHOTS || 'test-results/roulette', `${party?'party':'solo'}-${mobile?'mobile':'pc'}`);
await mkdir(out,{recursive:true});
const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'msedge'});
try {
  const page = await browser.newPage(mobile ? {...devices['Pixel 7 landscape'],deviceScaleFactor:1} : {viewport:{width:1440,height:810}});
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => {if(m.type()==='error' && !m.location().url.endsWith('favicon.ico')) errors.push(m.text().slice(0,300));});
  const shot = label => page.screenshot({path:`${out}/${label}.png`});
  const click = selector => mobile ? page.locator(selector).tap() : page.locator(selector).click();
  const phase = name => page.waitForFunction(n => window.__GAME_PROBE__.snapshot().game.phase===n,name);
  const game = () => page.evaluate(() => window.__GAME_PROBE__.snapshot().game);
  const open = async () => {
    await page.goto(process.env.GAME_URL || 'http://127.0.0.1:5174/');
    await page.getByRole('button',{name:'进入游戏',exact:true}).click();
    await page.waitForFunction(()=>window.__GAME_PROBE__?.snapshot().ready);
  };
  const capture = async cover => page.evaluate(async full => {
    const src = document.querySelector('#game > canvas'), dst = document.createElement('canvas');
    dst.width = full ? 1200 : 192; dst.height = full ? 500 : 108;
    const pen = dst.getContext('2d');
    for(let i=0;i<20;i++) {
      await new Promise(requestAnimationFrame);
      const h = full ? src.width*5/12 : src.height;
      pen.drawImage(src,0,(src.height-h)/2,src.width,h,0,0,dst.width,dst.height);
      const bytes = pen.getImageData(0,0,dst.width,dst.height).data;
      if(new Set(new Uint32Array(bytes.buffer)).size>180) return full ? dst.toDataURL('image/webp',.94).split(',')[1] : Array.from(bytes);
    }
    throw Error('Empty 3D frame');
  },cover);
  try {
    await open();
    if(party) {
      await click('#btn-local-lobby');
      await page.locator('[data-rule=maxPlayers]').selectOption('8');
      await page.locator('[data-rule=mode]').selectOption('mini');
      await page.locator('[data-rule=minigames]').selectOption('30');
      for(let i=1;i<8;i++) await click('[data-pl=add]');
      await click('[data-pl=start]');
      await phase('minigame_intro');
      await page.evaluate(async () => {
        const {readCheckpoint,saveCheckpoint} = await import('/src/game/lobbyState.ts');
        const {listMinigames} = await import('/src/minigames/registry.ts');
        const games = listMinigames(8).findIndex(m=>m.id==='russian_roulette');
        saveCheckpoint({...readCheckpoint(),games,round:games+1});
      });
      await open();
      await click('#btn-local-lobby'); await click('[data-pl=save]'); await click('[data-pl=resume]');
    } else {
      await click('#btn-menu-practice');
      const entry = '[data-practice-game=russian_roulette]';
      await page.locator(entry).scrollIntoViewIfNeeded();
      await shot('menu');
      await click(entry);
    }
    await page.locator('#btn-minigame-start:enabled').waitFor({timeout:60000});
    assert.equal((await game()).minigameId,'russian_roulette');
    assert.equal((await game()).players.length,party?8:1);
    await shot('intro');
    await click('#btn-minigame-start'); await phase('minigame_play');
    const a = await capture(false);
    await shot('spin');
    const stick = await page.locator('.pp-minigame-stick').boundingBox();
    const cdp = mobile ? await page.context().newCDPSession(page) : null;
    const button = page.getByRole('button',{name:'跳跃',exact:true});
    const jump = await button.boundingBox();
    assert.ok(stick && jump && jump.x>stick.x+stick.width);
    const thumb = {id:1,x:stick.x+stick.width*.83,y:stick.y+stick.height*.5};
    const finger = {id:2,x:jump.x+jump.width/2,y:jump.y+jump.height/2};
    const touch = points => cdp.send('Input.dispatchTouchEvent',{type:points.length?'touchStart':'touchEnd',touchPoints:points});
    const hold = async () => {
      if (mobile) return touch([thumb]);
      await page.keyboard.down('ArrowRight');
    };
    const release = async () => {
      if (mobile) return touch([]);
      await page.keyboard.up('ArrowRight');
    };
    const start=(await game()).minigameHumanPosition;
    assert.ok(start[1]>3);
    await hold();
    await page.waitForTimeout(400);
    assert.deepEqual((await game()).minigameHumanPosition,start);
    await page.waitForFunction(()=>window.__GAME_PROBE__.snapshot().game.minigameTimeLeft>3);
    await page.waitForFunction(()=>window.__GAME_PROBE__.snapshot().game.minigameTimeLeft<=3.4);
    const rim=(await game()).minigameHumanPosition;
    assert.equal(rim[1],start[1]);
    assert.ok(rim[0]>start[0]+.8 && rim[0]<start[0]+1.8);
    await shot('walk');
    if (mobile) await touch([thumb,finger]);
    else await page.keyboard.press('Space');
    await page.waitForFunction(()=>window.__GAME_PROBE__.snapshot().game.minigameHumanPosition[1]>4.35);
    await page.waitForFunction(()=>window.__GAME_PROBE__.snapshot().game.minigameHumanPosition[0]>1.25);
    await release();
    assert.ok((await game()).minigameHumanPosition[1]>4.35);
    await shot('jump');
    await page.waitForFunction(y=>window.__GAME_PROBE__.snapshot().game.minigameHumanPosition[1]===y,start[1]);
    const landed=(await game()).minigameHumanPosition;
    assert.ok(landed[0]>1.4);
    console.log({start,rim,landed});
    await page.waitForTimeout(360);
    await shot('aim');
    const b = await capture(false);
    const changed = a.filter((v,i)=>Math.abs(v-b[i])>25).length;
    assert.ok(changed>180);
    if (party) {
      await writeFile(`${out}/practice.webp`,Buffer.from(await capture(true),'base64'));
      await page.waitForFunction(()=>window.__GAME_PROBE__.snapshot().game.minigameTimeLeft<=.3);
      await shot('final-aim');
      await writeFile(`${out}/final-aim.webp`,Buffer.from(await capture(true),'base64'));
      await page.waitForFunction(()=>window.__GAME_PROBE__.snapshot().game.minigameScores.some(p=>!p.alive));
      await shot('hit');
      await page.waitForTimeout(220);
      await shot('blast');
      console.log('First shot eliminated:',(await game()).minigameScores.filter(p=>!p.alive).length);
      await page.waitForFunction(()=>window.__GAME_PROBE__.snapshot().game.minigameTimeLeft>2);
      const survivors=(await game()).minigameAliveCount;
      assert.ok(survivors>=2 && survivors<8);
      console.log('Next round survivors:',survivors);
      await shot('next');
    } else {
      await phase('minigame_result');
      const [row] = (await game()).minigameStandings;
      assert.ok(row.eliminated && row.survivedSec>12);
      await shot('result');
      await click('#btn-minigame-continue'); await phase('minigame_play');
      assert.ok((await game()).minigameScores[0].alive);
      await click('#btn-practice-select');
      await page.locator('[data-practice-game=russian_roulette]').waitFor();
    }
    assert.deepEqual(errors,[]);
    console.log({party,mobile,changed,out});
  } catch(e) {
    await shot('error'); console.error(errors,await game().then(g=>[g.phase,g.minigameId,g.minigameHumanPosition]).catch(()=>null)); throw e;
  }
} finally { await browser.close(); }
