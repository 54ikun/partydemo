import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createBoardTurns, applyTurnsCommand, advanceTurns } from '../src/domain/board-turns.mjs';
import { ITEM_RULES, useItem, preTurn, landExtension, roundExtensions, collectAt } from '../src/domain/board-items.mjs';
const maps = { astral: JSON.parse(readFileSync(new URL('../src/domain/maps/astral.json', import.meta.url))) };
function fixture(map = 'astral') {
  let time = 100;
  const deps = { mapData: maps[map], now: () => time, random: () => 0.25 };
  const state = createBoardTurns({ ...deps, map, generation: 1, c2: true, players: [{sessionId:'a',slot:0},{sessionId:'b',slot:1}] });
  return { state, deps, time: n => { time = n; } };
}
for (const map of Object.keys(maps)) test(`C2 ${map} 八种道具共享核心、库存与窗口原子性`, () => {
  for (const item of Object.keys(ITEM_RULES)) {
    const {state:s,deps} = fixture(map);
    s.players.a.items = [item];
    const targetId = ITEM_RULES[item].target ? 'b' : null;
    const payload = {windowId:s.window.id,itemId:item,targetId};
    const before = structuredClone(s);
    assert.equal(applyTurnsCommand(s,'b','use_item',payload,deps).ok,false);
    assert.equal(applyTurnsCommand(s,'a','use_item',{...payload,damage:999},deps).ok,false);
    assert.equal(applyTurnsCommand(s,'a','use_item',{...payload,targetId:'unknown'},deps).ok,false);
    assert.deepEqual(s,before);
    assert.equal(applyTurnsCommand(s,'a','use_item',payload,deps).ok,true,item);
    assert.equal(s.players.a.items.length,0);
    const after = structuredClone(s);
    assert.equal(applyTurnsCommand(s,'a','use_item',payload,deps).ok,false);
    assert.deepEqual(s,after);
    if (item === 'health_kit') assert.equal(s.players.a.hp,30);
    if (item === 'cactus_disguise') assert.equal(s.players.a.hasCactus,true);
    if (item === 'nuke_barrel') { assert.equal(s.players.b.nukeTurns,2); assert.equal(s.players.b.hp,24); }
    if (item === 'swap_portal') assert.equal(s.completedTurns,1);
    if (item === 'boxing_glove' || item === 'giga_laser') {
      assert.equal(s.players.b.hp,30); assert.equal(s.droppedKeys[0].ownerId,'b');
      assert.equal(maps[map].nodes[s.players.b.nodeId].kind,11);
    }
    if (item === 'wrecking_ball') assert.equal(s.players.b.hp,18);
  }
});
test('仙人掌抵挡伤害/交换/污染，使用其他道具脱盾，污染锁定失败不消耗', () => {
  for (const item of ['boxing_glove','swap_portal','nuke_barrel']) {
    const {state:s,deps} = fixture(); s.players.a.items=[item]; s.players.b.hasCactus=true;
    useItem(s,'a',item,'b',deps);
    assert.equal(s.players.b.hasCactus,false); assert.equal(s.players.b.hp,30); assert.equal(s.players.b.nukeTurns,0); assert.equal(s.droppedKeys.length,0);
  }
  const {state:s,deps} = fixture(); s.players.a.items=['health_kit']; s.players.a.hasCactus=true; s.players.a.hp=1;
  useItem(s,'a','health_kit',null,deps); assert.equal(s.players.a.hp,21); assert.equal(s.players.a.hasCactus,false);
  s.usedItemThisTurn=false; s.players.a.items=['health_kit']; s.players.a.nukeTurns=1;
  const before=structuredClone(s);
  assert.equal(applyTurnsCommand(s,'a','use_item',{windowId:s.window.id,itemId:'health_kit',targetId:null},deps).ok,false);
  assert.deepEqual(s,before);
});
test('回合前污染与血潮合并后沙虫独立伤害，整轮衰减和补给重生', () => {
  const {state:s,deps} = fixture();
  deps.mapData = structuredClone(deps.mapData);
  deps.mapData.nodes[s.players.a.nodeId].position[1] = -1;
  s.players.a.nukeTurns=2; s.players.a.hasCactus=true; s.bloodTideTurns=2; s.wormTurns=1;
  const events=preTurn(s,'a',deps);
  assert.equal(events.length,2); assert.equal(events[0].result.blocked,true); assert.equal(events[1].result.damage,5);
  assert.equal(s.players.a.nukeTurns,1); assert.equal(s.players.a.hp,25);
  s.weaponCacheRespawnTurns=1;
  roundExtensions(s,deps); assert.equal(s.bloodTideTurns,1); assert.equal(s.wormTurns,0); assert.notEqual(s.weaponCacheNodeId,-1);
  const cache=s.weaponCacheNodeId; collectAt(s,'a',cache,deps.random);
  assert.equal(s.players.a.items.length,1); assert.equal(s.weaponCacheRespawnTurns,3);
  collectAt(s,'a',cache,deps.random); assert.equal(s.players.a.items.length,1);
});
test('模拟事件触发一次、道具发放及宝箱抑制底格', () => {
  for (const event of ['PirateMapMainBoardEvent','PostApoclypseMapEvent']) {
    const {state:s,deps,time} = fixture();
    deps.mapData = structuredClone(deps.mapData);
    Object.assign(deps.mapData.nodes[0], {kind:8, event});
    deps.mapData.nodes[1].kind=7;
    s.players.a.nodeId=0;
    const first=landExtension(s,'a',deps), hp=s.players.a.hp;
    landExtension(s,'a',deps); assert.equal(s.players.a.hp,hp);
    assert.equal(first.events.length,event==='PostApoclypseMapEvent'?1:0);
    s.players.a.nodeId=1;
    landExtension(s,'a',deps); assert.equal(s.players.a.items.length,1);
    s.chestNodeId=s.players.a.nodeId; s.remainingSteps=0; s.phase='moving'; s.stage='depart'; s.window=null; s.nextStepAt=0;
    time(500); advanceTurns(s,deps); assert.equal(s.players.a.items.length,1);
  }
});
test('权威轮转只结算一次回合前机制，断线窗口等待，超时不重复伤害', () => {
  const {state:s,deps,time}=fixture();
  s.players.b.nukeTurns=2; s.wormTurns=1;
  s.phase='landing_pending'; s.window=null; s.nextStepAt=200;
  time(200); assert.equal(advanceTurns(s,deps),true);
  assert.equal(s.turnSessionId,'b'); assert.equal(s.players.b.hp,19); assert.equal(s.players.b.nukeTurns,1);
  const before=structuredClone(s);
  time(s.window.deadline+1);
  assert.equal(advanceTurns(s,{...deps,isOnline:()=>false}),false); assert.deepEqual(s,before);
  assert.equal(advanceTurns(s,deps),true); assert.equal(s.players.b.hp,19); assert.equal(s.players.b.nukeTurns,1);
});

test('火箭规则路线、侧位免撞与他人掉落拾取；RNG失败回滚', () => {
  const mapData={nodes:Array.from({length:12},(_,i)=>({kind:i===0?1:i===11?11:4,edges:i<11?[[i+1,0]]:[[0,0]],position:[i,0,0]}))};
  const deps={mapData,random:()=>0,now:()=>1};
  const s=createBoardTurns({...deps,map:'fixture',generation:1,c2:true,players:[{sessionId:'a',slot:0},{sessionId:'b',slot:1},{sessionId:'c',slot:2}]});
  s.chestNodeId=10; s.weaponCacheNodeId=-1; s.players.a.items=['rocket_skewer'];
  s.players.b.nodeId=2; s.players.b.isSideSlot=false; s.players.c.nodeId=2; s.players.c.isSideSlot=true;
  const result=useItem(s,'a','rocket_skewer',null,deps);
  assert.equal(result.route.length,8); assert.equal(s.players.a.nodeId,8); assert.equal(s.players.b.hp,15); assert.equal(s.players.c.hp,30);
  assert.equal(s.droppedKeys.length,0); assert.ok(s.players.a.keys>35);
  // 火箭经过补给，发放 RNG 异常必须回滚整个命令，而非只回滚补给。
  const bad = createBoardTurns({...deps,map:'fixture',generation:2,c2:true,players:[{sessionId:'a',slot:0},{sessionId:'b',slot:1}]});
  bad.chestNodeId=10; bad.weaponCacheNodeId=1; bad.players.a.items=['rocket_skewer'];
  const before=structuredClone(bad);
  assert.equal(applyTurnsCommand(bad,'a','use_item',{windowId:bad.window.id,itemId:'rocket_skewer',targetId:null},{...deps,random:()=>NaN}).ok,false);
  assert.deepEqual(bad,before);
});
