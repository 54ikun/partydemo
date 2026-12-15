import assert from 'node:assert/strict';
import { createServer as createSocket } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';
import { matchMaker } from '@colyseus/core';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { startStandaloneServer } from '../ds/standalone.mjs';

const socket = createSocket();
await new Promise((resolve, reject) => socket.once('error', reject).listen(0, '127.0.0.1', resolve));
const { port } = socket.address();
await new Promise(resolve => socket.close(resolve));
process.env.COLYSEUS_PROXY_TARGET = 'http://127.0.0.1:' + port;
process.env.VITE_COLYSEUS_ENDPOINT = '/network';
process.env.VITE_ENABLE_CRAFT_ONLINE = 'false';
const vite = await createServer({ server: { host: '127.0.0.1', port: 5194, strictPort: false }, logLevel: 'error' });
const errors = [];
let server, browser;

// Steer with real key events towards the nearest visible star. Never write positions or scores.
async function collect(page, simulation, slot) {
  const player = simulation.players[slot];
  const initial = { x: player.x, z: player.z };
  const held = new Set();
  const distance = p => Math.hypot(p.x - player.x, p.z - player.z);
  const deadline = Date.now() + 15000;
  while (!simulation.ended && !player.score && Date.now() < deadline) {
    const target = simulation.stars.filter(star => !star.readyAt).sort((a, b) => distance(a) - distance(b))[0];
    const dx = target.x - player.x, dz = target.z - player.z;
    const keys = new Set();
    if (Math.abs(dx) > .35) keys.add(dx > 0 ? 'd' : 'a');
    if (Math.abs(dz) > .35) keys.add(dz > 0 ? 's' : 'w');
    for (const key of held) if (!keys.has(key)) {
      await page.keyboard.up(key);
      held.delete(key);
    }
    for (const key of keys) if (!held.has(key)) {
      await page.keyboard.down(key);
      held.add(key);
    }
    await wait(75);
  }
  for (const key of held) await page.keyboard.up(key);
  assert.ok(distance(initial) > .1 && player.score > 0, 'no authoritative pickup for slot ' + slot);
}

try {
  await vite.listen();
  const url = vite.resolvedUrls.local[0];
  server = await startStandaloneServer({ port, allowedOrigins: [new URL(url).origin],
    boardRules: { minigame: { durationSec: 8 } } });
  browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL || 'msedge' });
  const pages = await Promise.all([0, 1].map(async () => {
    const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);
    await page.getByRole('button', { name: '进入游戏', exact: true }).click();
    await page.waitForFunction(() => window.__GAME_PROBE__?.snapshot().ready);
    await page.locator('#btn-menu-multiplayer').click();
    await page.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.multiplayerStatus === 'ready');
    return page;
  }));
  const phase = name => Promise.all(pages.map(page => page.waitForFunction(
    name => window.__GAME_PROBE__.snapshot().game.phase === name, name, { timeout: 60000 })));
  const [a, b] = pages;
  await a.locator('#btn-create-room').click();
  const roomId = await a.locator('#room-code').innerText();
  await b.locator('#invite-room-code').fill(roomId);
  await b.locator('#btn-join-code').click();
  await a.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.lobby.occupied === 2);
  await a.locator('[data-pl="start"]').click();
  await phase('board_turn');

  const room = matchMaker.getLocalRoomById(roomId);
  const board = room.session.board;
  // Test-only starting point: the round counter has advanced just before the third minigame.
  Object.assign(board, { round: 4, phase: 'round_pending', window: null });
  const before = structuredClone(board.players);
  await phase('minigame_play');
  const mini = room.snapshot().minigame;
  assert.equal(mini.simulation.id, 'crystal_collect');
  assert.equal(mini.ids.length, 2);
  assert.ok(mini.ids.every(id => mini.ready[id]));
  assert.ok(mini.simulation.players.every(p => !p.ai));
  const clients = await Promise.all(pages.map(page => page.evaluate(() => {
    const { minigameId, humanPlayerId } = window.__GAME_PROBE__.snapshot().game;
    return [minigameId, humanPlayerId];
  })));
  assert.deepEqual(clients, [['crystal_collect', 0], ['crystal_collect', 1]]);
  console.log('two browser clients ready, server running', mini.simulation.id);
  await Promise.all(pages.map((page, i) => collect(page, mini.simulation, i)));
  await phase('minigame_result');
  assert.equal(mini.phase, 'result');
  assert.equal(mini.simulation.tick, 480);
  assert.deepEqual(mini.rewards.map(r => r.playerId).sort(), [0, 1]);
  const paid = structuredClone(board.players);
  for (const row of mini.rewards) {
    const id = mini.ids[row.playerId];
    assert.equal(row.score, mini.simulation.players[row.playerId].score);
    assert.equal(row.keysAwarded, row.rank === 1 ? 15 : 10);
    assert.equal(paid[id].keys, before[id].keys + row.keysAwarded);
    assert.ok(row.itemAwarded);
    assert.deepEqual(paid[id].items, [...before[id].items, row.itemAwarded]);
  }
  room.broadcastSnapshot();
  for (const page of pages) {
    const result = await page.evaluate(() => window.__GAME_PROBE__.snapshot().game.minigameStandings);
    assert.deepEqual(result, mini.rewards);
  }
  await phase('board_turn');
  for (const page of pages) {
    const players = await page.evaluate(() => window.__GAME_PROBE__.snapshot().game.players);
    for (const p of players) {
      const id = mini.ids[p.id];
      assert.equal(p.keys, paid[id].keys);
      assert.deepEqual(p.items, paid[id].items);
      assert.equal(board.players[id].keys, paid[id].keys);
      assert.deepEqual(board.players[id].items, paid[id].items);
    }
  }
  assert.deepEqual(errors, []);
  console.log('authoritative pickups, same results, one payout, back to board:',
    mini.rewards.map(({ playerId, score, rank, keysAwarded }) => ({ playerId, score, rank, keysAwarded })));
} finally {
  await browser?.close();
  await server?.close();
  await vite.close();
}
