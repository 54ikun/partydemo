import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { matchMaker } from '@colyseus/core';
import { createServer } from 'vite';
import { startStandaloneServer } from '../ds/standalone.mjs';
import { mkdir } from 'node:fs/promises';
import board from '../src/domain/maps/astral.json' with { type: 'json' };

const origin = 'http://127.0.0.1:5192';
const ds = await startStandaloneServer({port:2592,allowedOrigins:[origin]});
const vite = await createServer({server:{port:5192},define:{'import.meta.env.VITE_COLYSEUS_ENDPOINT':JSON.stringify('http://127.0.0.1:2592')}});
const browser = await chromium.launch({channel:'msedge',headless:true});
const errors=[];
try {
  await vite.listen();
  await mkdir('test-results',{recursive:true});
  const pages=[];
  for(let i=0;i<3;i++) {
    const page=await browser.newPage({viewport:{width:960,height:540}});
    pages.push(page);
    page.on('pageerror',error=>errors.push(error.message));
    if (!i) await page.route('**/matchmake/create/**',async route=>{
      const response=await route.fetch();
      await new Promise(resolve=>setTimeout(resolve,180));
      await route.fulfill({response});
    });
    const invite = i ? await pages[0].locator('#room-invite-link').inputValue() : origin;
    await page.goto(invite);
    await page.getByRole('button',{name:'进入游戏',exact:true}).click();
    if (!i) await page.locator('#btn-menu-multiplayer').click();
    await page.waitForFunction(()=>window.__GAME_PROBE__?.snapshot().game.multiplayerStatus==='ready');
    if(!i) await page.locator('#btn-create-room').click();
    else {
      assert.equal(await page.locator('#invite-room-code').inputValue(),new URL(invite).searchParams.get('room'));
      await page.locator('#btn-join-code').click();
    }
    await page.waitForFunction(()=>window.__GAME_PROBE__.snapshot().game.inOnlineRoom,null,{timeout:8500}).catch(async e=>{
      console.error(errors,(await page.locator('body').innerText()).slice(0,600));throw e;
    });
    console.log('Joined:',i+1);
  }
  const [actor, guest]=pages;
  const roomId=new URL(await actor.locator('#room-invite-link').inputValue()).searchParams.get('room');
  const room=matchMaker.getLocalRoomById(roomId);
  await actor.locator('[data-pl=start]').click();
  for(const page of pages) await page.waitForFunction(()=>window.__GAME_PROBE__.snapshot().game.phase==='board_turn');
  const state=room.session.board;
  const [a,b,c]=state.order;
  state.players[a].items=['key_magnet','key_magnet'];
  state.players[b].nodeId=45;
  state.players[c].nodeId=107;
  state.revision++;
  room.lobby.revision++;
  room.broadcastSnapshot();
  const item=actor.locator('[data-item=key_magnet]');
  await item.click();
  async function focused(id) {
    const [x,,z]=board.nodes[state.players[state.order[id]].nodeId].position;
    for(const page of pages) await page.waitForFunction(({id,x,z})=>{
      const {camera,game}=window.__GAME_PROBE__.snapshot();
      return (game.itemSelection?.targetId ?? game.activePlayerId)===id &&
        Math.abs(camera.position[0]-x)<.4 && Math.abs(camera.position[2]-z-9.2)<.4;
    },{id,x,z});
  }
  await focused(1);
  assert.equal(await guest.locator('.pp-stick').count(),0);
  await actor.keyboard.press('ArrowRight');
  await focused(2);
  await guest.screenshot({path:'test-results/aim-observer.png'});
  await actor.locator('[data-cycle="1"]').click();
  await focused(1);
  await actor.keyboard.press('Escape');
  await focused(0);
  assert.equal(state.players[a].items.length,2);
  await item.click();
  await focused(1);
  const knob=await actor.locator('.pp-knob').boundingBox();
  await actor.mouse.move(knob.x+knob.width/2,knob.y+knob.height/2);
  await actor.mouse.down();
  await actor.mouse.move(knob.x+knob.width+30,knob.y+knob.height/2);
  await actor.mouse.up();
  await focused(2);
  await actor.screenshot({path:'test-results/aim-actor.png'});
  await actor.locator('#btn-confirm-item').click();
  await focused(0);
  assert.equal(state.players[a].items.length,1);
  assert.equal(state.players[c].keys,27);
  assert.equal(state.players[b].keys,35);
  assert.deepEqual(errors,[]);
  console.log('3 clients: preview, keyboard, cycle, cancel, drag, confirm and restore OK');
} finally {
  await browser.close();
  await vite.close();
  await ds.close();
}
