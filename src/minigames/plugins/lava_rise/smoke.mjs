// Run from the project root against an isolated browser context, never the user's saves.
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {mkdir,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const {chromium,devices}=createRequire(resolve('package.json'))('playwright-core');
const mode=process.argv[2]||'desktop', mobile=mode==='mobile', party=mode==='party';
const dir=resolve(process.env.SHOTS||'test-results/lava-heap',mode);
await mkdir(dir,{recursive:true});
const browser=await chromium.launch({channel:'msedge'});
try {
  const page=await browser.newPage(mobile?{...devices['Pixel 7 landscape'],deviceScaleFactor:1,viewport:{width:844,height:390}}:{viewport:{width:1440,height:810}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error' && !m.location().url.endsWith('favicon.ico')) {errors.push(m.text().slice(0,350));console.log(errors.at(-1));}});
  const game=()=>page.evaluate(()=>window.__GAME_PROBE__.snapshot().game);
  const shot=label=>page.screenshot({path:`${dir}/${label}.png`});
  const click=s=>mobile?page.locator(s).tap():page.locator(s).click();
  const ready=()=>page.locator('#btn-minigame-start:enabled').waitFor({timeout:45000});
  async function open(){
    await page.goto(process.env.GAME_URL||'http://127.0.0.1:5193');
    await page.getByRole('button',{name:'进入游戏',exact:true}).click();
    await page.waitForFunction(()=>window.__GAME_PROBE__?.snapshot().ready);
  }
  const capture=cover=>page.locator('#game > canvas').evaluate(async(src,cover)=>{
    const dst=document.createElement('canvas');dst.width=cover?1200:100;dst.height=cover?500:60;
    const c=dst.getContext('2d',{willReadFrequently:true});
    for(let i=0;i<24;i++) {
      await new Promise(requestAnimationFrame);
      if(cover)c.drawImage(src,0,-122,1200,675);else c.drawImage(src,0,0,100,60);
      const data=c.getImageData(0,0,dst.width,dst.height).data;
      const colors=new Set(new Uint32Array(data.buffer)).size;
      if(colors>128)return cover?dst.toDataURL('image/webp',.94):{colors,frame:[...data]};
    }
    throw Error('Empty scene');
  },cover);
  try {
    await open();
    if(party){
      await click('#btn-local-lobby');
      await page.locator('[data-rule=mode]').selectOption('mini');
      await page.locator('[data-rule=minigames]').selectOption('15');
      for(let i=0;i<3;i++) await click('[data-pl=add]');
      await click('[data-pl=start]'); await ready();
      await page.evaluate(async()=>{
        const {readCheckpoint,saveCheckpoint}=await import('/src/game/lobbyState.ts');
        const {listMinigames}=await import('/src/minigames/registry.ts');
        const games=listMinigames(4).findIndex(m=>m.id==='lava_rise');
        saveCheckpoint({...readCheckpoint(),games,round:games+1});
      });
      await open();await click('#btn-local-lobby');await click('[data-pl=save]');await click('[data-pl=resume]');
    } else {
      await click('#btn-menu-practice'); await click('[data-practice-game=lava_rise]');
    }
    await ready();await shot('intro');
    assert.equal((await game()).minigameId,'lava_rise');
    await click('#btn-minigame-start');
    await page.waitForFunction(()=>window.__GAME_PROBE__.snapshot().game.phase==='minigame_play');
    const a=await capture(false);await shot('start');
    if(party) {
      await page.keyboard.press('f');await page.waitForTimeout(125);await page.keyboard.press('f');
    }
    const session=await page.context().newCDPSession(page);
    const stick=await page.locator('.pp-minigame-stick').boundingBox();
    const touch=(type,touchPoints)=>session.send('Input.dispatchTouchEvent',{type,touchPoints});
    const point={x:stick.x+stick.width/2,y:stick.y+stick.height/2,id:1};
    if(mobile){await touch('touchStart',[point]);await touch('touchMove',[{...point,y:point.y-52}]);}
    else await page.keyboard.down('w');
    await page.waitForFunction(()=>window.__GAME_PROBE__.snapshot().game.minigameHumanPosition[1]>.65);
    await shot('ramp');const b=await capture(false);
    const diff=a.frame.filter((v,i)=>Math.abs(v-b.frame[i])>14).length;
    console.log(mode,'colors',a.colors,b.colors,'changed',diff);assert.ok(diff>250);
    if(party){
      await writeFile(`${dir}/practice.webp`,Buffer.from((await capture(true)).split(',')[1],'base64'));
      await page.waitForFunction(()=>window.__GAME_PROBE__.snapshot().game.minigameTimeLeft<27.9);
      await page.keyboard.press('f');await page.keyboard.press('Space');await page.waitForTimeout(200);await shot('team');
      await page.waitForTimeout(920);await page.keyboard.press('Space');
      await page.waitForTimeout(1500);await page.keyboard.up('w');await shot('climb');
      await page.waitForFunction(()=>window.__GAME_PROBE__.snapshot().game.minigameTimeLeft<10 || window.__GAME_PROBE__.snapshot().game.phase==='minigame_result',null,{timeout:95000});
      await shot('summit');
      await page.locator('#btn-minigame-continue').waitFor({timeout:115000});
      const rows=(await game()).minigameStandings;
      assert.equal(rows.length,4);assert.equal(rows.find(r=>r.playerId===0).rank,rows.find(r=>r.playerId===2).rank);
      console.log(rows);
    }else{
      await page.waitForFunction(()=>window.__GAME_PROBE__.snapshot().game.minigameScore>=1);
      if(mobile)await touch('touchEnd',[]);else await page.keyboard.up('w');
      const pos=(await game()).minigameHumanPosition; console.log('Pad',pos);
      assert.ok(pos[2]<7.25 && pos[1]>=2);
      if(mobile)await click('[data-control=primary]');else await page.keyboard.press('Space');
      await page.waitForFunction(()=>window.__GAME_PROBE__.snapshot().game.minigameHumanPosition[1]>4);
      await shot('jump');
      if(mobile)await click('[data-control=secondary]');else await page.keyboard.press('f');
      await page.waitForTimeout(98);await shot('punch');
      await page.mouse.move(385,185);await page.mouse.down();await page.mouse.move(555,230,{steps:6});await page.mouse.up();
      await shot('orbit');await click('#btn-minigame-recenter');await shot('center');
      await page.locator('#btn-minigame-continue').waitFor();await shot('result');
      const [row]=(await game()).minigameStandings;
      assert.ok(row.eliminated);assert.ok(row.score>=1);console.log(row);
      await click('#btn-minigame-continue');await page.locator('#btn-practice-restart').waitFor();
      assert.equal((await game()).minigameScore,0);await click('#btn-practice-select');
      await page.locator('[data-practice-game=lava_rise]').waitFor();
    }
    assert.deepEqual(errors,[]);
  }catch(e){await shot('error');console.log(errors);throw e;}
}finally{await browser.close();}
