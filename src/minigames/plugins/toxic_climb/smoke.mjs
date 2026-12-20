import { chromium, devices } from 'playwright-core';
import { mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const folder = 'test-results/toxic-climb';
await mkdir(folder, { recursive:true });
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge' });
const errors = [];
async function check(mode) {
  const mobile = mode==='touch';
  const page = await browser.newPage(mobile ? { ...devices['Pixel 7 landscape'], deviceScaleFactor:1,
    viewport:{ width:844, height:390 } } : { viewport:{ width:1366,height:768 } });
  page.on('pageerror', e=>errors.push(e.message));
  page.on('console', m=>{
    if(m.type()!=='error' || m.location().url.endsWith('/favicon.ico')) return;
    errors.push(`${m.location().url} ${m.text()}`);
    console.log(errors.at(-1));
  });
  const game = () => page.evaluate(()=>window.__GAME_PROBE__.snapshot().game);
  const shot = name => page.screenshot({path:`${folder}/${mode}-${name}.png`});
  const click = s => mobile ? page.locator(s).tap() : page.locator(s).click();
  const ready = () => page.locator('#btn-minigame-start:enabled').waitFor({timeout:60000});
  const sample = () => page.locator('#game > canvas').evaluate(async canvas => {
    const target = document.createElement('canvas');
    target.width=96; target.height=54;
    const g=target.getContext('2d',{willReadFrequently:true});
    for(let i=0;i<20;i++) {
      await new Promise(requestAnimationFrame);
      g.drawImage(canvas,0,0,96,54);
      const data=g.getImageData(0,0,96,54).data;
      const colors=new Set(new Uint32Array(data.buffer)).size;
      if(colors>128) return {colors,pixels:Array.from(data)};
    }
    throw Error('场景没有有效像素');
  });
  const open = async () => {
    await page.goto(process.env.GAME_URL || 'http://127.0.0.1:5197');
    await page.getByRole('button',{name:'进入游戏',exact:true}).click();
    await page.waitForFunction(()=>window.__GAME_PROBE__?.snapshot().ready);
  };
  try {
    await open();
    if(mode==='party') {
      await click('#btn-local-lobby');
      await page.locator('[data-rule=mode]').selectOption('mini');
      await page.locator('[data-rule=minigames]').selectOption('15');
      for(let i=0;i<3;i++) await click('[data-pl=add]');
      await click('[data-pl=start]');
      await ready();
      await page.evaluate(async()=>{
        const {readCheckpoint,saveCheckpoint} = await import('/src/game/lobbyState.ts');
        const {listMinigames} = await import('/src/minigames/registry.ts');
        const games=listMinigames(4).findIndex(g=>g.id==='toxic_climb');
        saveCheckpoint({...readCheckpoint(),games,round:games+1});
      });
      await open();
      await click('#btn-local-lobby');
      await click('[data-pl=save]');
      await click('[data-pl=resume]');
    } else {
      await click('#btn-menu-practice');
      await click('[data-practice-game=toxic_climb]');
    }
    await ready();
    assert.equal((await game()).minigameId,'toxic_climb');
    const a=await sample();
    await shot('intro');
    await click('#btn-minigame-start');
    await page.waitForFunction(()=>window.__GAME_PROBE__.snapshot().game.minigameTimeLeft<34.8);
    await shot('play');
    const b=await sample();
    const changes=a.pixels.filter((v,i)=>Math.abs(v-b.pixels[i])>12).length;
    console.log(mode,'colors',b.colors,'changed channels',changes);
    assert.ok(changes>350);
    if(mode==='party') {
      await page.keyboard.press('Space');
      await page.waitForTimeout(145);
      await shot('punch');
      await page.waitForTimeout(450);
      await shot('walk');
      if(process.argv.includes('--cover')) {
        const image=await page.locator('#game > canvas').evaluate(async canvas=>{
          const cover=document.createElement('canvas');
          cover.width=1200; cover.height=500;
          const g=cover.getContext('2d');
          for(let i=0;i<20;i++) {
            await new Promise(requestAnimationFrame);
            g.drawImage(canvas,0,-5,1200,675);
            if(new Set(new Uint32Array(g.getImageData(0,0,1200,500).data.buffer)).size>256) return cover.toDataURL('image/webp',.92);
          }
          throw Error('封面截图失败');
        });
        await writeFile(`${folder}/practice.webp`, Buffer.from(image.split(',')[1],'base64'));
      }
      await page.locator('#btn-minigame-continue').waitFor({timeout:105000});
      const end=await game();
      assert.equal(end.minigameStandings.length,4);
      console.log(end.minigameStandings);
    } else {
      const session=await page.context().newCDPSession(page);
      const stick=await page.locator('.pp-minigame-stick').boundingBox();
      const touch=(type,points)=>session.send('Input.dispatchTouchEvent',{type,touchPoints:points});
      const point={x:stick.x+stick.width/2,y:stick.y+stick.height/2,id:1};
      if(mobile) {
        await touch('touchStart',[point]);
        await touch('touchMove',[{...point,y:point.y-55}]);
      } else await page.keyboard.down('w');
      await page.waitForFunction(()=>window.__GAME_PROBE__.snapshot().game.minigameHumanPosition[1]>.35);
      const [x,h,z]=(await game()).minigameHumanPosition;
      console.log('ramp',x,h,z);
      assert.ok(h<1.75 && h>0 && z < -2.4);
      await shot('ramp');
      await page.waitForFunction(()=>window.__GAME_PROBE__.snapshot().game.minigameScore===1);
      if(mobile) await touch('touchEnd',[]);
      else await page.keyboard.up('w');
      assert.ok((await game()).minigameHumanPosition[1]>=1.75);
      await shot('walk');
      if(mobile) await click('[data-control=primary]');
      else await page.keyboard.press('Space');
      await page.waitForTimeout(120);
      await shot('punch');
      await page.mouse.move(380,195);
      await page.mouse.down();
      await page.mouse.move(515,170,{steps:8});
      await page.mouse.up();
      await page.waitForTimeout(200);
      await shot('orbit');
      await click('#btn-minigame-recenter');
      await page.keyboard.down('d');
      await page.locator('#btn-minigame-continue').waitFor();
      await page.keyboard.up('d');
      const [row]=(await game()).minigameStandings;
      assert.equal(row.score,1);
      assert.ok(row.eliminated);
      await shot('result');
      await click('#btn-minigame-continue');
      await page.locator('#btn-practice-restart').waitFor();
      assert.equal((await game()).minigameScore,0);
      await click('#btn-practice-select');
      await page.locator('[data-practice-game=toxic_climb]').waitFor();
    }
    assert.deepEqual(errors,[]);
  } catch(e) {
    await shot('error');
    throw e;
  } finally { await page.close(); }
}
try {
  for(const mode of ['desktop','touch','party']) if(!process.argv[2] || process.argv.includes(mode)) await check(mode);
} finally { await browser.close(); }
