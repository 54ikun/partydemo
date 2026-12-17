import { chromium, devices } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

async function sample(page) {
  return page.evaluate(async () => {
    const canvas = document.querySelector('#game > canvas');
    const copy = document.createElement('canvas');
    copy.width = 96; copy.height = 54;
    const ctx = copy.getContext('2d');
    for (let i=0; i<15; i++) {
      await new Promise(requestAnimationFrame);
      ctx.drawImage(canvas,0,0,96,54);
      const rgba = ctx.getImageData(0,0,96,54).data;
      const colors = new Set(new Uint32Array(rgba.buffer)).size;
      if (colors>128) return { colors, data: Array.from(rgba) };
    }
    throw new Error('WebGL 场景没有渲染出有效像素');
  });
}

// Inspect the game canvas, excluding the DOM overlays. The bright blue-white
// spikes should enter on the right and the dark front fascia should be level.
function checkSideView(entry,approach) {
  function silverX({data}) {
    let sum=0, count=0;
    // Sample the roller over the deck, to the right of the lineup.
    for(let y=21;y<36;y++) for(let x=56;x<96;x++) {
      const i=(96*y+x)*4;
      if(data[i]>188 && data[i+1]>178 && data[i+2]>188 && Math.abs(data[i+2]-data[i])<27) {sum+=x; count++;}
    }
    assert.ok(count>2,`应能看见银色尖刺，当前命中 ${count} 像素`);
    return sum/count;
  }
  const right=silverX(entry), middle=silverX(approach);
  assert.ok(right>82 && middle<right-9,`银筒应从右侧向左移动：${right} -> ${middle}`);
  const {data}=approach;
  const rows=[34,56,82].map(start=>{
    for(let y=35;y<49;y++) {
      let dark=0;
      for(let x=start;x<start+12;x++) if(data[(96*y+x)*4+1]<90) dark++;
      if(dark>=8) return y;
    }
    throw new Error('右侧应延续石台侧壁');
  });
  assert.ok(Math.max(...rows)-Math.min(...rows)<=1,'石台长边应保持水平');
  console.log('Side view (96x54): silver X',right,'->',middle,'front edge Y',rows);
}

export async function checkSpikeJump(page,count,mobile=false) {
  const folder = process.env.ARTIFACT_DIR || 'test-results/spike-jump';
  await mkdir(folder,{recursive:true});
  const game = () => page.evaluate(() => window.__GAME_PROBE__.snapshot().game);
  const shot = name => page.screenshot({path:`${folder}/${mobile?'touch':'pc'}-${name}.png`});
  const until = left => page.waitForFunction(left => window.__GAME_PROBE__.snapshot().game.minigameTimeLeft<=left,left,{timeout:8000});
  const prepared = () => page.locator('#btn-minigame-start:enabled').waitFor({timeout:60000});
  for(let i=1; i<count; i++) await page.locator('[data-pl=add]').click();
  await page.locator('[data-rule=mode]').selectOption('mini');
  await page.locator('[data-rule=minigames]').selectOption('2');
  await page.locator('[data-pl=start]').click();
  await prepared();
  const initial = await game();
  assert.equal(initial.minigameId,'spike_jump');
  assert.equal(initial.minigameReadyIds.length,count-1);
  assert.equal(await page.locator('.mg-seat').count(),count);
  assert.doesNotMatch(await page.locator('.mg-intro').innerText(), /Space|Shift|WASD|空格|键盘/i);
  const a=await sample(page);
  await page.waitForTimeout(450);
  const b=await sample(page);
  const changes = a.data.filter((v,i)=>Math.abs(v-b.data[i])>12).length;
  assert.ok(changes>400);
  assert.equal((await game()).minigameTimeLeft,60);
  assert.ok(await page.locator('.mg-seat img').evaluateAll(imgs=>imgs.every(img=>img.naturalWidth>0)));
  await shot('intro');
  if(mobile) {
    const size=page.viewportSize();
    await page.setViewportSize({width:390,height:844});
    await page.waitForTimeout(900);
    await shot('portrait-intro');
    await page.setViewportSize(size);
    await page.waitForTimeout(1000);
  }
  await page.locator('#btn-minigame-start').click();
  assert.equal(await page.locator('.pp-minigame-stick:visible').count(),0);
  const bounds=await page.locator('.mg-player').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().toJSON()));
  const left=await page.getByRole('button', { name:'蹲下', exact:true }).boundingBox();
  const right=await page.getByRole('button', { name:'跳跃', exact:true }).boundingBox();
  assert.ok(bounds[0].left>left.x+left.width && bounds.at(-1).right<right.x);
  await until(58.6);
  await shot('entry');
  const entry=await sample(page);
  await until(57.5);
  await shot('approach');
  checkSideView(entry,await sample(page));
  await until(56);
  await shot('lineup');
  await until(55.7);
  if(mobile) await page.locator('[data-control=primary]').tap();
  else await page.keyboard.press('Space');
  await until(55.4);
  assert.ok((await game()).minigameHumanPosition[1]>.9);
  await until(55.2);
  assert.equal((await game()).minigameScore,1);
  assert.ok(await page.locator('.mg-player.self em').evaluate(el=>el.getAnimations().length>0));
  await shot('jump');
  await until(54.9);
  await shot('gold');
  await until(54.5);
  if(mobile) await page.locator('[data-control=secondary]').tap();
  else await page.keyboard.down('Shift');
  await until(54.1);
  assert.equal((await game()).minigameScore,2);
  await shot('duck');
  if (!mobile) await page.keyboard.up('Shift');
  const live=await sample(page);
  assert.equal(await page.locator('.mg-player').count(),count);
  if (mobile) {
    await page.setViewportSize({width:390,height:844});
    await page.waitForTimeout(800);
    await shot('portrait-play');
    await page.setViewportSize({width:812,height:375});
  }
  await until(52.2);
  const hit=await game();
  assert.equal(hit.minigameScore,2);
  assert.ok(hit.minigameHumanPosition[2]<0 && hit.minigameScores[0].alive);
  console.log('WebGL pixels:',a.colors,b.colors,live.colors,'changed channels:',changes,'players:',count,'score after hit:',hit.minigameScore);
  await page.locator('#btn-minigame-continue').waitFor({timeout:100000});
  const end=await game();
  assert.equal(end.minigameTimeLeft,0);
  assert.equal(end.minigameStandings.find(p=>p.playerId===0).score,2);
  assert.equal(end.minigameStandings.length,count);
  for (const r of end.minigameStandings) {
    const before=initial.players[r.playerId], after=end.players[r.playerId];
    assert.equal(after.keys-before.keys,count-r.rank+1);
    assert.equal(after.itemCount-before.itemCount,Number(!!r.itemAwarded));
  }
  console.log('Standings:',end.minigameStandings);
  await shot('result');
  await page.locator('#btn-minigame-continue').click();
  await prepared();
  assert.equal((await game()).round,2);
  assert.equal((await game()).minigameScore,0);
  assert.equal((await game()).minigameAliveCount,count);
  await page.locator('#btn-minigame-home').click();
  assert.equal((await game()).phase,'title');
  assert.equal(await page.locator('.mg-player,.pp-minigame-touch:visible').count(),0);
}

if (import.meta.url===pathToFileURL(process.argv[1]).href) {
  const mobile=process.argv.includes('--mobile');
  const browser=await chromium.launch({headless:true,channel:process.env.BROWSER_CHANNEL || 'msedge'});
  const errors=[];
  try {
    const page=await browser.newPage(mobile ? {...devices['Pixel 7 landscape'], deviceScaleFactor:1} : {viewport:{width:1440,height:810}});
    page.on('pageerror',e=>errors.push(e.message));
    page.on('response',r=>{if(r.status()>=400 && !r.url().endsWith('favicon.ico')) errors.push(`${r.status()} ${r.url()}`);});
    await page.goto(process.env.GAME_URL || 'http://127.0.0.1:5174');
    await page.getByRole('button',{name:'进入游戏',exact:true}).click();
    await page.waitForFunction(()=>window.__GAME_PROBE__?.snapshot().ready);
    await page.getByRole('button',{name:/单机.*进入本地大厅/}).click();
    await checkSpikeJump(page,mobile?8:4,mobile);
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
}
