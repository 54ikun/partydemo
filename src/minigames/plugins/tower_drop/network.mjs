import assert from 'node:assert/strict';
import { createServer as socket } from 'node:net';
import { matchMaker } from '@colyseus/core';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { startStandaloneServer } from '../../../../ds/standalone.mjs';
import { discoverMinigames } from '../../../domain/minigame-discovery.mjs';
import { supportsPlayers } from '../../../domain/minigame-manifest.mjs';

const probe = socket();
await new Promise((resolve,reject) => probe.once('error',reject).listen(0,'127.0.0.1',resolve));
const { port } = probe.address();
await new Promise(resolve => probe.close(resolve));
process.env.COLYSEUS_PROXY_TARGET = 'http://127.0.0.1:' + port;
process.env.VITE_COLYSEUS_ENDPOINT = '/network';
process.env.VITE_ENABLE_CRAFT_ONLINE = 'false';
const vite = await createServer({ server: { host: '127.0.0.1', port: 5194, strictPort: false }, logLevel: 'error' });
let browser, server;
const errors = [];
try {
  await vite.listen();
  const url = vite.resolvedUrls.local[0];
  server = await startStandaloneServer({ port, allowedOrigins: [new URL(url).origin],
    boardRules: { minigame: { durationSec: 5.8 } } });
  browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL || 'msedge' });
  const pages = await Promise.all([0,1].map(async () => {
    const page = await browser.newPage({ viewport: {width:960,height:540} });
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(url);
    await page.getByRole('button',{name:'进入游戏', exact:true}).click();
    await page.waitForFunction(()=>window.__GAME_PROBE__?.snapshot().ready);
    await page.locator('#btn-menu-multiplayer').click();
    await page.waitForFunction(()=>window.__GAME_PROBE__.snapshot().game.multiplayerStatus==='ready');
    return page;
  }));
  const phase = name => Promise.all(pages.map(page => page.waitForFunction(
    name=>window.__GAME_PROBE__.snapshot().game.phase===name, name, {timeout:60000})));
  const [a,b] = pages;
  await a.locator('#btn-create-room').click();
  const roomId = await a.locator('#room-code').innerText();
  await b.locator('#invite-room-code').fill(roomId);
  await b.locator('#btn-join-code').click();
  await a.waitForFunction(()=>window.__GAME_PROBE__.snapshot().game.lobby.occupied===2);
  await a.locator('[data-pl="start"]').click();
  await phase('board_turn');

  const room = matchMaker.getLocalRoomById(roomId);
  const board = room.session.board;
  const { entries } = await discoverMinigames();
  const index = entries.filter(e=>supportsPlayers(e.manifest,2)).findIndex(e=>e.manifest.id==='tower_drop');
  assert.ok(index >= 0);
  // Position only the isolated server at the round barrier; inputs and awards use real connections.
  Object.assign(board, { round: index + 2, phase:'round_pending', window:null });
  const before = structuredClone(board.players);
  await phase('minigame_intro');
  await Promise.all(pages.map(page=>page.locator('#btn-minigame-start:enabled').click()));
  await phase('minigame_play');
  const mini = room.snapshot().minigame;
  assert.equal(mini.simulation.id,'tower_drop');
  assert.equal(mini.ids.length,2);
  assert.ok(mini.ids.every(id=>mini.ready[id]));
  const cameras = await Promise.all(pages.map((page,i) => page.evaluate(i=>{
    const {camera,game}=window.__GAME_PROBE__.snapshot();
    if (game.minigameId!=='tower_drop' || game.humanPlayerId!==i) throw Error('wrong local seat');
    return camera.position;
  },i)));
  assert.ok(Math.hypot(cameras[0][0]-cameras[1][0], cameras[0][2]-cameras[1][2]) > 12);
  assert.ok(cameras.every(camera => camera[1] < 4));
  await Promise.all(pages.map(page=>page.keyboard.down('w')));
  await Promise.all(pages.map(page=>page.waitForFunction(
    ()=>window.__GAME_PROBE__.snapshot().game.minigameScore>0,null,{timeout:5000})));
  await Promise.all(pages.map(page=>page.keyboard.up('w')));
  assert.ok(mini.simulation.players.every(p=>p.jumpSerial>0 && p.best>=1 && !p.ai));
  await phase('minigame_result');
  assert.deepEqual(mini.rewards.map(r=>r.rank),[1,2]);
  const paid = structuredClone(board.players);
  for (const row of mini.rewards) {
    const id = mini.ids[row.playerId];
    assert.equal(row.score,mini.simulation.players[row.playerId].score);
    assert.equal(paid[id].keys,before[id].keys+(row.rank===1?2:1));
    assert.equal(Boolean(row.itemAwarded),row.rank===1);
    assert.deepEqual(paid[id].items,row.itemAwarded ? [...before[id].items,row.itemAwarded] : before[id].items);
  }
  room.broadcastSnapshot();
  for (const page of pages) {
    assert.deepEqual(await page.evaluate(()=>window.__GAME_PROBE__.snapshot().game.minigameStandings),mini.rewards);
  }
  await phase('board_turn');
  assert.deepEqual(board.order,mini.rewards.map(r=>mini.ids[r.playerId]));
  for (const page of pages) {
    const players=await page.evaluate(()=>window.__GAME_PROBE__.snapshot().game.players);
    for (const p of players) {
      assert.equal(p.keys,paid[mini.ids[p.id]].keys);
      assert.deepEqual(p.items,paid[mini.ids[p.id]].items);
    }
  }
  assert.deepEqual(errors,[]);
  console.log({cameras,rewards:mini.rewards,returnedToBoard:true});
} finally {
  await browser?.close();
  await server?.close();
  await vite.close();
}
