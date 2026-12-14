import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CANNON_KEY_COST } from '../src/domain/board-rules.mjs';
import { roundExtensions } from '../src/domain/board-items.mjs';
import { createBoardTurns, applyTurnsCommand, advanceTurns, resumeTurns, continueLocalTurns } from '../src/domain/board-turns.mjs';
const players = [{sessionId:'a',slot:0},{sessionId:'b',slot:1}];
const fixture = {nodes:[{kind:1,edges:[[1,0]]},{kind:4,edges:[[2,0]]},{kind:9,edges:[[3,0]]},{kind:6,edges:[[0,0]]}]};
function setup(mapData = fixture, options = {}) {
  let time = 0, online = true;
  const deps = {mapData,now:()=>time,random:()=>0,minDice:1,maxDice:1,isOnline:()=>online};
  const state = createBoardTurns({map:'fixture',players,generation:7,...deps,operationMs:1000,...options});
  return {state,deps,time:t=>time=t,offline:()=>online=false,online:()=>online=true,
    tick:()=>{time+=250;return advanceTurns(state,deps);},
    command:(type,data={},id=state.turnSessionId)=>applyTurnsCommand(state,id,type,{windowId:state.window?.id,...data},deps)};
}
function rejected(run, type, payload, id='a') {
  const before = structuredClone(run.state);
  assert.equal(applyTurnsCommand(run.state,id,type,payload,run.deps).ok,false);
  assert.deepEqual(run.state,before);
}
test('相同种子与命令：本地屏障消费与服务端基础状态序列一致', () => {
  for (const asset of ['astral']) {
    const mapData = JSON.parse(readFileSync(new URL(`../src/domain/maps/${asset}.json`, import.meta.url)));
    const rng = () => { let seed = 12345; return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296); };
    let time = 0;
    const make = local => {
      const deps = { mapData, now: () => time, random: rng(), minDice: 2, maxDice: 8 };
      const state = createBoardTurns({ map: asset, players, generation: 1, local, c2:true, ...deps });
      return { state, deps };
    };
    const server = make(false), local = make(true);
    const view = s => ({ players: s.players, chest: s.chestNodeId, claims: s.reaperClaims, drops: s.droppedKeys, remaining: s.remainingSteps, dice: s.diceValue, completed: s.completedTurns, round: s.round, active: s.turnSessionId });
    for (let i = 0; i < 2000 && server.state.completedTurns < 24; i++) {
      time += 1000;
      for (const run of [server, local]) {
        const s = run.state;
        if (s.window) {
          const type = s.phase === 'await_roll' ? 'roll_dice' : s.phase === 'branch_choice' ? 'choose_branch' : 'board_choice';
          const data = s.phase === 'branch_choice' ? { to: s.branchOptions[0].to } : s.phase === 'await_roll' ? {} : { choice: s.window.choices[0] };
          assert.equal(applyTurnsCommand(s, s.turnSessionId, type, { windowId: s.window.id, ...data }, run.deps).ok, true);
        } else advanceTurns(s, run.deps);
        if (s.phase === 'arrival_pending') continueLocalTurns(s, time);
        // Both runs enable full landing rules; the local host still releases its barriers.
        if (s.phase === 'extension_pending') { continueLocalTurns(s, time); s.nextStepAt = time + 600; }
        if (s.phase === 'round_pending') { roundExtensions(s,run.deps); s.phase = 'await_roll'; resumeTurns(s, s.turnSessionId, time); if (!s.window) s.window = { id: `1:${++s.windowSerial}`, deadline: time + s.operationMs, choices: [], keyCosts: {} }; }
        if (s.events) s.events.length = 0;
      }
      assert.deepEqual(view(local.state), view(server.state), `${asset} 步骤 ${i}`);
    }
    assert.equal(server.state.completedTurns, 24);
  }
});

test('C1非默认开箱费用与窗口时间一致，恢复保留配置且扣费等于权威窗口',()=>{
  const run=setup(fixture,{chestKeyCost:17,operationMs:4321});
  assert.equal(run.state.window.deadline,4321);
  run.state.chestNodeId=1;run.command('roll_dice');run.tick();
  assert.equal(run.state.phase,'chest_choice');
  assert.equal(run.state.window.keyCosts.buy,17);
  assert.equal(run.state.window.deadline,250+4321);
  resumeTurns(run.state,'a',1000);
  assert.equal(run.state.window.deadline,5321);assert.equal(run.state.window.keyCosts.buy,17);
  run.time(1000);const before=run.state.players.a.keys;
  assert.equal(run.command('board_choice',{choice:'buy'}).ok,true);
  assert.equal(before-run.state.players.a.keys,17);assert.equal(run.state.players.a.goblets,1);
});
test('C1畸形分岔/地图推进安全停止，草稿失败不扣费不移动，后续tick不重复停止',()=>{
  for(const corrupt of [
    run=>{run.state.phase='branch_choice';run.state.branchOptions=[];},
    run=>{run.state.phase='branch_choice';run.state.branchOptions=[{to:999,moveType:'walk',keyCost:10}];},
    run=>{run.state.phase='moving';run.state.window=null;run.deps.mapData={nodes:[]};},
    run=>{run.state.phase='moving';run.state.window=null;run.state.remainingSteps=1;run.deps.mapData={nodes:[{kind:1,edges:[[999,0]]}]};},
  ]){
    const run=setup();corrupt(run);run.time(10000);
    const players=structuredClone(run.state.players), turns=run.state.completedTurns, revision=run.state.revision;
    assert.doesNotThrow(()=>assert.equal(advanceTurns(run.state,run.deps),true));
    assert.equal(run.state.phase,'blocked');assert.equal(run.state.window,null);assert.deepEqual(run.state.branchOptions,[]);
    assert.match(run.state.notice,/安全停止/);assert.deepEqual(run.state.players,players);
    assert.equal(run.state.completedTurns,turns);assert.equal(run.state.revision,revision+1);
    const stopped=structuredClone(run.state);assert.equal(advanceTurns(run.state,run.deps),false);assert.deepEqual(run.state,stopped);
  }
});
test('C1命令验证当前人、字段、重复旧窗口、过期，原子失败且不抽随机数',()=>{
  const run=setup(); const windowId=run.state.window.id;
  rejected(run,'roll_dice',{windowId},'b'); rejected(run,'roll_dice',{});
  rejected(run,'roll_dice',{windowId,dice:8});
  run.time(1000); rejected(run,'roll_dice',{windowId});
  run.time(0); assert.equal(run.command('roll_dice').ok,true);
  rejected(run,'roll_dice',{windowId});
  for(let i=0;i<5;i++)run.tick();
  assert.equal(run.state.turnSessionId,'b'); assert.equal(run.state.players.a.keys,38);
  rejected(run,'roll_dice',{windowId},'b');
});
test('C1迟到tick只走一条边；断线窗口不代操作，恢复换代号，不重复移动/结算',()=>{
  const run=setup();run.offline();run.time(5000);
  assert.equal(advanceTurns(run.state,run.deps),false);
  const old=run.state.window.id;run.online();resumeTurns(run.state,'a',5000);
  assert.notEqual(run.state.window.id,old);assert.equal(run.state.window.deadline,6000);
  run.command('roll_dice');run.time(50000);advanceTurns(run.state,run.deps);
  assert.equal(run.state.players.a.nodeId,1);assert.equal(run.state.nextStepAt,50250);
  assert.equal(advanceTurns(run.state,run.deps),false);
  run.tick();assert.equal(run.state.players.a.keys,38);
  const landing=structuredClone(run.state);resumeTurns(run.state,'a',50250);assert.deepEqual(run.state,landing);
});
test('C1在线超时掷骰/默认路线/宝箱跳过/死神钥匙/大炮步行，非法选项原子失败',()=>{
  const run=setup();run.time(1000);assert.equal(advanceTurns(run.state,run.deps),true);
  assert.equal(run.state.phase,'moving');
  run.state.chestNodeId=1;run.state.players.a.keys=45;run.tick();
  assert.equal(run.state.phase,'chest_choice');
  rejected(run,'board_choice',{windowId:run.state.window.id,choice:'fake'});
  run.time(run.state.window.deadline);advanceTurns(run.state,run.deps);
  assert.equal(run.state.players.a.keys,45);run.tick();assert.equal(run.state.phase,'landing_pending');
  assert.equal(run.state.players.a.keys,45);
  const reaper=setup();reaper.state.players.a.nodeId=1;reaper.state.trace=[1];reaper.state.chestNodeId=0;
  reaper.command('roll_dice');reaper.tick();reaper.tick();assert.equal(reaper.state.phase,'reaper_choice');
  reaper.time(reaper.state.window.deadline);advanceTurns(reaper.state,reaper.deps);
  assert.deepEqual(reaper.state.reaperClaims[2],{ownerId:'a',mode:'keys'});
});
test('C1宝箱购买后重选位置，最终一步到炮台仍提供选择且大炮不耗步',()=>{
  const mapData={nodes:[{kind:1,edges:[[1,0]]},{kind:4,edges:[[2,0],[3,2]]},{kind:5,edges:[[0,0]]},{kind:5,edges:[[0,0]]}]};
  const run=setup(mapData);run.state.chestNodeId=1;run.state.players.a.keys=60;
  run.command('roll_dice');run.tick();assert.equal(run.state.phase,'chest_choice');
  run.command('board_choice',{choice:'buy'});assert.equal(run.state.players.a.keys,20);assert.equal(run.state.players.a.goblets,1);assert.notEqual(run.state.chestNodeId,1);
  run.tick();assert.equal(run.state.phase,'cannon_choice');
  assert.equal(CANNON_KEY_COST,10);assert.equal(run.state.window.keyCosts.fire,CANNON_KEY_COST);
  run.command('board_choice',{choice:'fire'});
  assert.equal(run.state.players.a.nodeId,3);assert.equal(run.state.remainingSteps,0);assert.equal(run.state.players.a.keys,10);
});
test('C1陷阱共享伤害、掉钥匙、复活；不可拾取自己掉落，C2道具机关显式限制',()=>{
  const run=setup();run.state.players.a.nodeId=2;run.state.players.a.hp=1;run.state.chestNodeId=1;
  run.command('roll_dice');run.tick();run.tick();assert.equal(run.state.players.a.hp,30);
  assert.equal(run.state.players.a.keys,26);assert.deepEqual(run.state.droppedKeys,[{ownerId:'a',nodeId:3,amount:9}]);
  const pickup=setup();pickup.state.droppedKeys=[{ownerId:'a',nodeId:1,amount:4},{ownerId:'b',nodeId:1,amount:6}];
  pickup.command('roll_dice');pickup.tick();assert.equal(pickup.state.players.a.keys,41);
  assert.deepEqual(pickup.state.droppedKeys,[{ownerId:'a',nodeId:1,amount:4}]);
  for(const kind of [7,8]){
    const limited=setup({nodes:[{kind:1,edges:[[1,0]]},{kind,edges:[[0,0]]}]});limited.state.chestNodeId=0;
    limited.command('roll_dice');limited.tick();limited.tick();assert.match(limited.state.notice,/C1限制/);
  }
});
test('C1所有交互阶段恢复只刷新窗口，不重复购买/扣费/占领',()=>{
  for(const phase of ['await_roll','branch_choice','chest_choice','cannon_choice','reaper_choice']){
    const run=setup();run.state.phase=phase;
    run.state.window.choices=phase==='branch_choice'?[{to:1,moveType:'walk',keyCost:0}]:['skip'];
    const before=structuredClone(run.state), old=run.state.window.id;
    run.offline();run.time(2000);assert.equal(advanceTurns(run.state,run.deps),false);
    resumeTurns(run.state,'a',2000);
    assert.deepEqual(run.state.players,before.players);assert.deepEqual(run.state.reaperClaims,before.reaperClaims);
    assert.equal(run.state.phase,phase);assert.notEqual(run.state.window.id,old);assert.equal(run.state.window.deadline,3000);
  }
});
test('C1分岔非法输入与超时固定首条步行，不选收费炮；随机错误原子失败',()=>{
  const run=setup({nodes:[{kind:1,edges:[[1,0],[2,0]]},{kind:4,edges:[[0,0]]},{kind:5,edges:[[0,0]]}]});
  run.command('roll_dice');run.tick();assert.equal(run.state.phase,'branch_choice');
  rejected(run,'choose_branch',{windowId:run.state.window.id,to:99});
  rejected(run,'choose_branch',{windowId:run.state.window.id,to:'1'});
  run.time(run.state.window.deadline);advanceTurns(run.state,run.deps);assert.equal(run.state.players.a.nodeId,1);
  const invalid=setup();invalid.deps.random=()=>NaN;
  rejected(invalid,'roll_dice',{windowId:invalid.state.window.id});
});
test('C1死神吸血死亡复活并为主人回8血；护盾一次抵挡；治疗不超过上限',()=>{
  for(const shield of [false,true]){
    const run=setup();run.state.chestNodeId=0;run.state.players.a.nodeId=1;
    run.state.players.a.hp=3;run.state.players.a.hasCactus=shield;run.state.players.b.hp=10;
    run.state.reaperClaims[2]={ownerId:'b',mode:'hp'};
    run.command('roll_dice');run.tick();run.tick();
    assert.equal(run.state.players.a.hp,shield?3:30);assert.equal(run.state.players.b.hp,shield?10:18);
    assert.equal(run.state.players.a.hasCactus,false);assert.deepEqual(run.state.droppedKeys,[]);
  }
  const run=setup({nodes:[{kind:1,edges:[[1,0]]},{kind:3,edges:[[0,0]]}]});
  run.state.chestNodeId=0;run.state.players.a.hp=25;run.command('roll_dice');run.tick();run.tick();assert.equal(run.state.players.a.hp,30);
});
for(const [map,file] of [['astral','astral']])test(`C1真实${map}地图连续24回合与超时选择`,()=>{
  const mapData=JSON.parse(readFileSync(new URL(`../src/domain/maps/${file}.json`,import.meta.url)));
  const run=setup(mapData);let branches=0;
  for(let i=0;i<4000 && run.state.completedTurns<24;i++){
    if(run.state.window){
      if(run.state.phase==='branch_choice')branches++;
      run.time(run.state.window.deadline);advanceTurns(run.state,run.deps);
    }else run.tick();
  }
  assert.equal(run.state.completedTurns,24);assert.equal(run.state.round,13);assert.ok(branches>0);
  assert.equal(run.state.turnSessionId,'a');assert.ok(Object.values(run.state.players).every(p=>p.hp>0&&p.keys>=0));
});
