import { chromium, devices } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { ITEM_RULES } from '../src/domain/board-items.mjs';

const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||'msedge',headless:true});
const errors=[];
await mkdir('test-results',{recursive:true});
const key='party-checkpoint-astral-v2';
async function pixels(page) {
  return page.evaluate(()=>new Promise(resolve=>{
    const start=window.__GAME_PROBE__.snapshot().frameCount;
    const next=()=>{
      if(window.__GAME_PROBE__.snapshot().frameCount===start)return requestAnimationFrame(next);
      const c=document.createElement('canvas');c.width=160;c.height=90;
      const ctx=c.getContext('2d');ctx.drawImage(document.querySelector('#game > canvas'),0,0,160,90);
      resolve(Array.from(new Uint32Array(ctx.getImageData(0,0,160,90).data.buffer)));
    };
    requestAnimationFrame(next);
  }));
}
try {
  for (const mobile of [false,true]) {
    const page=await browser.newPage(mobile?{...devices['Pixel 7'],viewport:{width:780,height:412},deviceScaleFactor:1}:{viewport:{width:1280,height:720}});
    const platform=mobile?'phone':'desktop';
    page.on('pageerror',e=>errors.push(e.message));
    page.on('response',r=>{if(r.status()>=400)errors.push(r.url())});
    page.on('console',m=>{if(/THREE.PropertyBinding|THREE.GLTFLoader/.test(m.text()))errors.push(m.text())});
    await page.goto(process.env.GAME_URL||'http://127.0.0.1:5174');
    const lobby=()=>page.getByRole('button',{name:/单机.*进入本地大厅/}).click();
    const board=()=>page.waitForFunction(()=>window.__GAME_PROBE__.snapshot().game.phase==='board_turn');
    const state=()=>page.evaluate(()=>window.__GAME_PROBE__.snapshot().game);
    await page.getByRole('button',{name:'进入游戏',exact:true}).click();await lobby();
    await page.locator('[data-pl=add]').click();await page.locator('[data-pl=start]').click();await board();
    const base=await page.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
    async function restore(nodeId,items) {
      await page.locator('#btn-back-home').click();
      const saved=structuredClone(base);
      Object.assign(saved.players[0],{nodeId,items,hp:17});
      Object.assign(saved.players[1],{nodeId:33,isSideSlot:false});
      saved.cache=-1;saved.chest=8;
      await page.evaluate(({key,saved})=>localStorage.setItem(key,JSON.stringify(saved)),{key,saved});
      await lobby();await page.locator('[data-pl=save]').click();await page.locator('[data-pl=resume]').click();await board();
    }
    const sequence=mobile?['key_magnet']:Object.keys(ITEM_RULES);
    for(const id of sequence) {
      await restore(31,id==='key_magnet'?[id,id]:[id]);
      assert.equal(await page.locator('[data-item]').count(),11);
      const button=page.locator(`[data-item="${id}"]`);
      assert.equal(await button.locator('b').textContent(),id==='key_magnet'?'2':'1');
      await button.locator('img').evaluate(img=>img.decode());
      const before=await pixels(page);
      if (id==='key_magnet') await page.screenshot({path:`test-results/special-${platform}.png`});
      await button.click();
      if (ITEM_RULES[id].target) await page.locator('.pp-stick').waitFor();
      if (id==='key_magnet') {
        await page.locator('#btn-prompt-cancel').click();
        assert.equal((await state()).players[0].items.length,2);
        await button.click();
        await page.waitForTimeout(730);
        await page.screenshot({path:`test-results/aim-${platform}.png`});
      }
      await page.locator('#btn-confirm-item').click();
      if(id==='key_magnet') {
        await page.waitForTimeout(230);
        const after=await pixels(page);
        assert.ok(new Set(after).size>200);
        const changed=after.filter((v,i)=>v!==before[i]).length;
        assert.ok(changed>100);console.log(platform,'canvas changed pixels:',changed);
        await page.screenshot({path:`test-results/magnet-${platform}.png`});
      }
      await page.waitForFunction(()=>window.__GAME_PROBE__.snapshot().game.turnStep!=='item_animating');
      const p=(await state()).players[0];assert.equal(p.items.length,id==='key_magnet'?1:0,id);
      if (id==='key_magnet') assert.equal(p.keys,43);
      if (id==='star_pouch') assert.equal(p.keys,47);
      if (id==='spring_boots') {
        await page.evaluate(()=>{Math.random=()=>0});await page.locator('#btn-roll-dice').click();
        await page.waitForFunction(()=>window.__GAME_PROBE__.snapshot().game.remainingSteps===5);
      }
    }
    await page.evaluate(()=>{Math.random=()=>0});
    await restore(2,[]);
    await page.locator('#btn-roll-dice').click();
    await page.locator('[data-board-route="0"]').first().click();
    await page.waitForFunction(()=>window.__GAME_PROBE__.snapshot().game.players[0].nodeId===0);
    assert.equal((await state()).turnStep,'resolving_tile');
    await page.screenshot({path:`test-results/warp-${platform}.png`});
    await restore(base.players[0].nodeId,[]);await page.locator('#btn-roll-dice').click();
    await page.waitForFunction(()=>window.__GAME_PROBE__.snapshot().game.players[0].items.includes('key_magnet'));
    console.log(platform,'items used:',sequence.length,'warp and pickup OK');
    await page.close();
  }
  assert.deepEqual(errors,[]);
} finally { await browser.close(); }
