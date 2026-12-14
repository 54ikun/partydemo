import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const artifacts = fileURLToPath(new URL('../test-results/', import.meta.url));
const root = process.env.GAME_URL || 'http://127.0.0.1:5174';
const key = 'party-checkpoint-astral-v2';
const browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL || 'msedge' });
const errors = [];
await mkdir(artifacts, { recursive: true });

async function lobby(page) {
  await page.getByRole('button', { name: /单机.*进入本地大厅/ }).click();
}

async function board(page) {
  await page.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.phase === 'board_turn', { timeout: 60000 });
}

async function rollTwo(page) {
  await page.evaluate(() => { Math.random = () => 0; });
  await page.locator('#btn-roll-dice').click();
}

async function restore(page, baseline, node, mapData, blockingNode = null) {
  await page.locator('#btn-back-home').click();
  const saved = structuredClone(baseline);
  saved.players[0].nodeId = node;
  if (blockingNode !== null) Object.assign(saved.players[1], { nodeId: blockingNode, isSideSlot: false });
  saved.chest = mapData.nodes.findLastIndex(entry => entry.kind === 4);
  saved.cache = -1;
  await page.evaluate(({ key, saved }) => localStorage.setItem(key, JSON.stringify(saved)), { key, saved });
  await lobby(page);
  await page.locator('[data-pl="save"]').click();
  await page.locator('[data-pl="resume"]').click();
  await board(page);
  assert.equal((await gameState(page)).players[0].nodeId, node);
}

async function gameState(page) {
  return page.evaluate(() => window.__GAME_PROBE__.snapshot().game);
}

function closestPair(poses) {
  let distance = Infinity;
  for (const [index, a] of poses.entries()) {
    for (const b of poses.slice(index + 1)) {
      if (Math.abs(a.position[1] - b.position[1]) > 1.7) continue;
      distance = Math.min(distance, Math.hypot(a.position[0] - b.position[0], a.position[2] - b.position[2]));
    }
  }
  return distance;
}

try {
  for (const [map, asset, nodeCount] of [['astral', 'astral', 154]]) {
    const mapData = JSON.parse(await readFile(new URL('../src/domain/maps/' + asset + '.json', import.meta.url), 'utf8'));
    assert.equal(mapData.nodes.length, nodeCount);
    assert.equal(mapData.nodes.filter((node) => node.kind === 1).length, 8);
    for (const node of mapData.nodes) {
      assert.ok(node.edges.length || node.kind === 16);
      assert.ok(node.edges.every(([to]) => Number.isInteger(to) && to >= 0 && to < nodeCount));
    }
    const page = await browser.newPage({ viewport: { width: 1536, height: 864 } });
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() !== 'error' || message.location().url.endsWith('/favicon.ico')) return;
      errors.push(`${message.location().url} ${message.text()}`);
    });
    page.on('response', (response) => { if (response.status() >= 400) errors.push(response.url()); });
    await page.goto(root);
    await page.getByRole('button', { name: '进入游戏', exact: true }).click();
    await page.waitForFunction(() => window.__GAME_PROBE__?.snapshot().ready);
    await lobby(page);
    const playerCount = 8;
    await page.locator('[data-rule="maxPlayers"]').selectOption(String(playerCount));
    assert.equal(await page.locator('[data-rule="map"]').inputValue(), map);
    await page.locator('[data-rule="turnSeconds"]').selectOption('0');
    await page.locator('.pl-map img').evaluate((image) => image.decode());
    for (let bot = 1; bot < playerCount; bot++) await page.locator('[data-pl="add"]').click();
    await page.locator('[data-pl="ready"]').click();
    const assetLoaded = page.waitForResponse((response) => response.ok() && response.url().endsWith('/' + asset + '.glb'));
    await page.locator('[data-pl="start"]').click();
    await assetLoaded;
    await board(page);
    const baseline = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), key);
    assert.equal((await gameState(page)).mapName, map);
    assert.ok((await gameState(page)).players.every((player) => mapData.nodes[player.nodeId].kind === 1));
    assert.ok(closestPair((await gameState(page)).boardPoses) >= 1.1);
    await page.screenshot({ path: artifacts + '/astral-eight.png' });
    await page.locator('#btn-overview').click();
    await page.waitForFunction(() => window.__GAME_PROBE__.snapshot().camera.position[1] > 154);
    await page.waitForTimeout(2200);
    await page.screenshot({ path: artifacts + '/' + asset + '-overview.png' });
    {
      const camera = () => window.__GAME_PROBE__.snapshot().camera.position;
      const before = await page.evaluate(camera);
      await page.mouse.move(940, 360);
      await page.mouse.down();
      await page.mouse.move(1120, 440, { steps: 9 });
      await page.mouse.up();
      await page.waitForFunction((x) => Math.abs(window.__GAME_PROBE__.snapshot().camera.position[0] - x) > 8, before[0]);
      await page.mouse.wheel(0, -260);
      await page.waitForFunction(() => window.__GAME_PROBE__.snapshot().camera.position[1] < 135);
      const dragDest = await page.evaluate(camera);
      await page.keyboard.down('ArrowDown');
      await page.waitForFunction((z) => window.__GAME_PROBE__.snapshot().camera.position[2] > z + 4, dragDest[2]);
      await page.keyboard.up('ArrowDown');
      await page.screenshot({ path: artifacts + '/astral-overview-pan.png' });
    }
    await page.locator('#btn-overview').click();

    const grouped = structuredClone(baseline);
    grouped.players.forEach((p,i)=>{p.nodeId=28; p.isSideSlot=i!==0});
    await restore(page,grouped,28,mapData);
    const poses=(await gameState(page)).boardPoses;
    const [x,,z]=mapData.nodes[28].position;
    assert.ok(closestPair(poses) >= 1.84);
    assert.equal(poses.filter(({position:[a,,b]})=>Math.hypot(a-x,b-z)>1.85 && Math.hypot(a-x,b-z)<2.5).length,7);
    await page.screenshot({path: artifacts+'/astral-grouped.png'});
    const fork = mapData.nodes.findIndex(n => n.edges.length === 2);
    const startNode = mapData.nodes[fork];
    const [firstBranch] = startNode.edges[0];
    await restore(page, baseline, fork, mapData, firstBranch);
    await rollTwo(page);
    const branch = page.getByRole('button', { name: '路线 1', exact: true });
    await branch.waitFor().catch(async error => { console.error(JSON.stringify(await gameState(page)), errors); throw error; });
    assert.equal(await page.locator('.pp-route-marker:visible').count(), startNode.edges.length);
    assert.equal(await page.locator('.pp-modal-card:visible').count(), 0);
    assert.equal((await gameState(page)).lastDiceValue, 2);
    await page.screenshot({ path: artifacts + '/' + asset + '-route-choice.png' });
    // Sample actual rendered character positions on every frame while crossing the occupied route.
    const framesPromise = page.evaluate((start) => new Promise((resolve) => {
      const frames = [];
      const deadline = performance.now() + 12_000;
      const sample = (time) => {
        const snap = window.__GAME_PROBE__.snapshot();
        if (snap.game.turnStep === 'moving') frames.push({ time, poses: snap.game.boardPoses });
        if (snap.game.players[0].nodeId !== start || time > deadline) resolve({ frames, node: snap.game.players[0].nodeId });
        else requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    }), fork);
    await branch.click();
    const { frames, node } = await framesPromise;
    assert.equal(node, firstBranch, JSON.stringify({ errors, frames: frames.length, first: frames[0]?.poses[0], last: frames.at(-1)?.poses[0] }));
    assert.ok(frames.length >= 8);
    const [startX, , startZ] = frames[0].poses[0].position;
    const [endX, , endZ] = frames.at(-1).poses[0].position;
    const elapsed = (frames.at(-1).time - frames[0].time) / 1000;
    const averageSpeed = Math.hypot(endX - startX, endZ - startZ) / elapsed;
    assert.ok(elapsed >= 0.4 && averageSpeed <= 6.5, JSON.stringify({ elapsed, averageSpeed }));
    assert.ok(frames.every(({ poses }) => closestPair(poses) >= 1.1));
    assert.ok(frames.every(({ poses }) => poses[0].locomotion === 'walk'));
    assert.equal(await page.locator('.pp-route-marker').count(), 0);

    // 存档fixture定位稀有路径；交互通过真实UI，非自然随机覆盖。
    const approach = kind => mapData.nodes.findIndex(n => n.edges.length === 1 && mapData.nodes[n.edges[0][0]].kind !== 0
      && mapData.nodes[n.edges[0][0]].edges.length === 1 && mapData.nodes[mapData.nodes[n.edges[0][0]].edges[0][0]].kind === kind);
    const reaperApproach = approach(9);
    assert.ok(reaperApproach >= 0);
    await restore(page, baseline, reaperApproach, mapData);
    await rollTwo(page);
    await page.getByRole('button', { name: '吸取 8 点生命', exact: true }).click();
    await page.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.totalTurnsTaken > 0);
    const chestApproach = approach(5) >= 0 ? approach(5) : approach(4);
    const first = mapData.nodes[chestApproach].edges[0][0], chestTarget = mapData.nodes[first].edges[0][0];
    const chestSave = structuredClone(baseline); chestSave.chest = chestTarget;
    // restore的默认宝箱位置由显式保存后的baseline派生，随后直接替换该存档重新载入。
    await page.locator('#btn-back-home').click();
    chestSave.players[0].nodeId = chestApproach; chestSave.players[0].keys = 60; chestSave.cache = -1;
    await page.evaluate(({key,saved}) => localStorage.setItem(key, JSON.stringify(saved)), {key,saved:chestSave});
    await lobby(page); await page.locator('[data-pl="save"]').click(); await page.locator('[data-pl="resume"]').click(); await board(page);
    await rollTwo(page);
    await page.getByRole('button', { name: /立即开箱/ }).click();
    await page.waitForFunction(() => window.__GAME_PROBE__.snapshot().game.players[0].goblets === 1);
    assert.equal((await gameState(page)).players[0].keys, 20);
    await restore(page,baseline,101,mapData);
    await rollTwo(page);
    const at = node => page.waitForFunction(node=>window.__GAME_PROBE__.snapshot().game.players[0].nodeId===node,node);
    await at(137);
    await page.screenshot({path:artifacts+'/astral-home.png'});
    await restore(page,baseline,137,mapData);
    await page.evaluate(()=>{Math.random=()=>.8});
    await page.locator('#btn-roll-dice').click();
    await at(138);
    await page.waitForFunction(()=>window.__GAME_PROBE__.snapshot().game.players[0].nodeId<124);
    await restore(page,baseline,100,mapData);
    await page.evaluate(()=>{Math.random=()=>.2});
    await page.locator('#btn-roll-dice').click();
    await at(139);
    await page.waitForFunction(()=>window.__GAME_PROBE__.snapshot().game.players[0].goblets===1);
    await page.screenshot({path:artifacts+'/astral-fate.png'});
    await at(141);
    await page.waitForFunction(()=>window.__GAME_PROBE__.snapshot().game.players[0].nodeId<124);
    await restore(page,{...baseline,mineKeys:27},11,mapData);
    await rollTwo(page);
    await page.waitForFunction(()=>window.__GAME_PROBE__.snapshot().game.players[0].keys===62);
    assert.equal((await gameState(page)).mineKeys,0);
    console.log(asset + ' passed（含死神、宝箱、家园岛、命运岛与暴富格）');
    await page.close();
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
