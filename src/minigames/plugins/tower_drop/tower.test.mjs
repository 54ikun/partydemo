import test from 'node:test';
import assert from 'node:assert/strict';
import { createMinigameRuntime, MINIGAME_STEP } from '../../../domain/minigame-simulation.mjs';
import { createMinigameSettlement } from '../../../domain/minigame-rewards.mjs';
import { manifestProblem } from '../../../domain/minigame-manifest.mjs';
import { createMinigameCoordinator } from '../../../domain/network-minigame.mjs';
import { arc, gapStart, gapEnd, redStart, turn, surface } from './course.mjs';
import rules from './rules.json' with { type: 'json' };
import manifest from './manifest.json' with { type: 'json' };
import * as game from './simulation.mjs';

const seats = count => Array.from({ length: count }, (_, id) => ({id}));
const initial = () => game.createMinigame({players: seats(2), seed: 5});
const input = (moveX = 0, moveZ = 0, primary = false) =>
  new Map([[0, { moveX, moveZ, primary, secondary: false }]]);

test('单人练习：独自起跳得分，抵达塔底立即以满分结束', () => {
  const runtime = createMinigameRuntime({
    id: manifest.id, players: seats(1), durationSec: manifest.durationSec, seed: 17, practice: true,
  }, game);
  const s = runtime.state, [p] = s.players;
  runtime.advance(MINIGAME_STEP, input(0, 0, true));
  for (let i = 1; i < 50; i++) runtime.advance(MINIGAME_STEP, input());
  assert.equal(p.score, 1);
  assert.equal(s.ended, false);
  for (const disc of s.discs) Object.assign(disc, { offset: p.angle, speed: 0 });
  for (let i = 0; i < 180 && !s.ended; i++) runtime.advance(MINIGAME_STEP, input());
  assert.equal(s.ended, true);
  assert.equal(s.standings.length, 1);
  assert.equal(s.standings[0].score, 78);
  assert.equal(s.standings[0].finishTick, s.tick);
});

test('同种子可重现，2 到 8 人，电脑使用统一输入，标准与快速局按实际时长结束', () => {
  function run(n, durationSec) {
    const players = seats(n).map(p => ({ ...p, ai: p.id !== 0 }));
    const runtime = createMinigameRuntime({id:manifest.id, players, durationSec, seed: 17}, game);
    const s = runtime.state;
    assert.equal(s.discs.length, durationSec === 30 ? 12 : 4);
    assert.equal(new Set(s.discs.map(d=>Math.abs(d.speed))).size, s.discs.length);
    for (let i=0; i<durationSec*60; i++) {
      assert.equal(runtime.advance(MINIGAME_STEP, new Map()), 1);
      for (const p of s.players) {
        if (p.ai) assert.ok(Math.hypot(p.decision.moveX,p.decision.moveZ) <= 1);
        if (p.layer) assert.ok(p.radius >= rules.innerLimit && p.radius <= rules.outerLimit);
        assert.equal(p.score, p.best * (p.best+1)/2);
      }
    }
    assert.equal(s.ended, true);
    assert.equal(s.tick, durationSec*60);
    assert.equal(s.standings.length, n);
    assert.equal(s.players[0].best, 0);
    assert.ok(s.players.some(p=>p.ai && p.score>0));
    assert.equal(runtime.advance(1, input()), 0);
    return s;
  }
  for (let n=2; n<=8; n++) run(n, 5.8);
  assert.deepEqual(run(8,30), run(8,30));
});

test('八个起跳位均落在首层安全跑道，留出第一次手动跳跃的时间', () => {
  const s=game.createMinigame({players:seats(8),seed:17});
  const move = new Map(s.players.map(p=>[p.id,{moveX:0,moveZ:-1}]));
  for(let i=0;i<50;i++) game.stepMinigame(s,move);
  for (const p of s.players) {
    assert.equal(p.layer,1);
    assert.ok(p.grounded && p.resetAt===0);
    assert.equal(surface(s.discs[0],p.angle,s.tick),'safe');
  }
});

test('各层内外圈都能正反向等速跑动，最外圈也能反向越过盘面刻度', () => {
  const s = initial();
  for (const [i, disc] of s.discs.entries()) {
    if (disc.finish) continue;
    for (const radius of [rules.innerLimit, rules.laneRadius, rules.outerLimit]) {
      const forward = turn(disc, 0) + 2;
      const copy = structuredClone(s);
      for (const p of copy.players) {
        Object.assign(p, { layer: i+1, target: i+1, radius, angle: forward, y: -(i+1)*rules.levelHeight });
      }
      const intents = new Map([[0, { moveZ: -1 }], [1, { moveZ: 1 }]]);
      for (let t = 0; t < 12; t++) game.stepMinigame(copy, intents);
      const [a, b] = copy.players;
      assert.ok(Math.abs((a.angle - forward) * radius - rules.speed * .2) < 1e-9);
      assert.ok(Math.abs((forward - b.angle) * radius - rules.speed * .2) < 1e-9);
      assert.ok(b.angle - turn(disc, copy.tick) < 2);
    }
  }
});

test('内外墙、连续缺口逐层计分、终点锁定', () => {
  const s=initial(), p=s.players[0];
  Object.assign(p,{layer:1,target:1,score:1,best:1,y:-rules.levelHeight});
  for (const disc of s.discs) Object.assign(disc, {offset:0, speed:0});
  for (let i=0; i<180; i++) game.stepMinigame(s,input(1,0));
  assert.equal(p.finishTick > 0, true);
  assert.equal(p.score,78);
  assert.equal(p.radius,rules.outerLimit);
  const arrived = structuredClone(p);
  game.stepMinigame(s,input(1,0,true));
  assert.deepEqual(p,arrived);
  const second = initial();
  for (const disc of second.discs) Object.assign(disc,{offset:-.5,speed:0});
  for (let i=0; i<100; i++) game.stepMinigame(second,input(-1,0));
  assert.equal(second.players[0].radius,rules.innerLimit);
});

test('红区以脚下判定，跳跃可越过，回顶后不重复得分', () => {
  const s=initial(), p=s.players[0], disc=s.discs[1];
  Object.assign(p,{target:2, layer:2, best:2, score:3, radius:4.8, y:-2*rules.levelHeight});
  p.angle = turn(disc,1) + (redStart+gapStart)/2;
  assert.equal(surface(disc,p.angle,1),'red');
  const air=structuredClone(s);
  game.stepMinigame(air,input(0,0,true));
  assert.ok(!air.players[0].grounded && air.players[0].resetAt === 0);
  game.stepMinigame(s);
  assert.equal(p.resetAt,1);
  assert.equal(p.layer,0);
  assert.equal(p.y,0);
  assert.equal(p.score,3);
  Object.assign(s.discs[0],{offset:-.5,speed:0});
  for (let i=0; i<80; i++) game.stepMinigame(s,input(0,0,true));
  assert.equal(p.layer,1);
  assert.equal(p.score,3);
});

test('每个旋转盘只有一个缺口，完整红扇区紧邻缺口且内外道均触发回顶', () => {
  const s = initial();
  assert.ok(rules.levelHeight >= 6);
  assert.ok(rules.redWidth >= Math.PI/3);
  for (const [i,disc] of s.discs.entries()) {
    const at = radians => surface(disc,turn(disc,72)+radians,72);
    const samples = Array.from({length:720},(_,k)=>at(k*arc/720));
    const entries = type => samples.filter((v,j)=>v===type && samples[(j+719)%720]!==v).length;
    if (disc.finish) {
      assert.ok(samples.every(v=>v==='finish'));
      continue;
    }
    assert.equal(entries('gap'),1);
    assert.equal(entries('red'),1);
    assert.equal(at(gapEnd+.01),'safe');
    assert.equal(at(redStart+.01),'red');
    assert.equal(at(gapStart+.01),'gap');
    for (const radius of [rules.innerLimit, rules.laneRadius, rules.outerLimit]) {
      const copy = structuredClone(s);
      const p = copy.players[0];
      Object.assign(p,{layer:i+1,target:i+1,y:-(i+1)*rules.levelHeight,radius,angle:turn(disc,1)+redStart+.3});
      game.stepMinigame(copy);
      assert.equal(p.resetAt,1);
    }
  }
});

test('同一跑道：过早起跳会踩红，合时起跳落入单一缺口，晚跳已触红', () => {
  function run(delay) {
    const s=initial(), p=s.players[0];
    Object.assign(s.discs[0],{offset:0,speed:-1.4});
    Object.assign(s.discs[1],{offset:-1.45,speed:-1.45});
    Object.assign(p,{layer:1,target:1,best:1,score:1,y:-rules.levelHeight,radius:rules.laneRadius,angle:3.42});
    for (let i=0;i<98 && !p.resetAt && p.layer===1;i++) game.stepMinigame(s,input(0,-1,i===delay));
    return p;
  }
  assert.ok(run(0).resetAt);
  const timed=run(18);
  assert.equal(timed.layer,2);
  assert.equal(timed.score,3);
  assert.equal(timed.grounded,true);
  assert.ok(run(26).resetAt);
});

test('最后一帧仍能触底，按首次完成帧分先后，同帧按席位', () => {
  const s=initial();
  s.tick=1798;
  for (const [i,p] of s.players.entries()) {
    Object.assign(p,{layer:11,best:11,target:12,score:66,y:-12*rules.levelHeight + (1-i)*.01,grounded:false});
  }
  game.stepMinigame(s);
  assert.equal(s.ended,false);
  game.stepMinigame(s);
  assert.deepEqual(s.standings.map(p=>p.finishTick),[1800,1799]);
  assert.equal(game.stepMinigame(s),false);
  const pay = () => createMinigameSettlement([0,1],'score',()=>.1,manifest.tieBreak);
  const get = id=>({keys:20,goblets:10-id,items:[]});
  assert.deepEqual(pay()(s.standings,get).order,[1,0]);
  s.standings[0].finishTick=1799;
  assert.deepEqual(pay()(s.standings,get).order,[0,1]);
});

test('真实积分不加小数；积分、完赛帧、未完赛奖杯、钥匙、席位，按最终名次只发一次', () => {
  assert.equal(manifestProblem({...manifest,scoring:'survival'}),'tieBreak 无效');
  const ids=[5,1,7,3,6,4,0,2];
  const data=[[78,400,0,0],[78,333,0,0],[10,null,5,7],[10,null,4,50],
    [10,null,5,7],[10,null,5,15],[3,null,10,90],[78,333,9,50]];
  const board = data.map(([, ,goblets,keys])=>({goblets,keys,items:[]}));
  const rows=data.map(([score,finishTick],i)=>({
    playerId:ids[i],score,finishTick,eliminated:false,survivedSec:30,rank:score===78?1:score===10?4:8,
  })).reverse();
  const settle=createMinigameSettlement(ids,manifest.scoring,()=>.1,manifest.tieBreak);
  const get=id=>board[ids.indexOf(id)];
  const result=settle(rows,get);
  assert.deepEqual(result.order,[1,2,5,4,7,6,3,0]);
  assert.deepEqual(result.rewards.map(p=>p.rank),[1,2,3,4,5,6,7,8]);
  assert.deepEqual(result.rewards.map(p=>p.score),[78,78,78,10,10,10,10,3]);
  assert.equal(get(1).keys,8);
  assert.equal(get(2).keys,57);
  assert.deepEqual(get(0).items,[]);
  assert.equal(get(1).telemetry.minigamesWon,1);
  assert.equal(get(2).telemetry.minigamesWon,0);
  assert.equal(settle(rows,get),null);
  assert.equal(get(1).items.length,1);
});

test('服务端用实际房间席位和发奖前资产裁决同分，不信任客户端', () => {
  let clock=0;
  const server=createMinigameCoordinator({now:()=>clock,random:()=>.25,loadingMs:500,
    rules:{introMs:1,durationSec:MINIGAME_STEP,catalog:[{manifest,simulation:game}]}});
  const board={round:2,generation:1,players:{a:{goblets:1,keys:6,items:[]},b:{goblets:2,keys:1,items:[]}}};
  const deps={isOnline:()=>true};
  assert.ok(server.begin(board,[{slot:7,sessionId:'b'},{slot:2,sessionId:'a'}]));
  const mini=server.state;
  assert.equal(mini.simulation.id,manifest.id);
  for (const id of ['a','b']) server.command(id,'minigame_ready',{generation:mini.generation});
  server.tick(board,deps);
  clock+=2; server.tick(board,deps);
  clock+=20; server.tick(board,deps);
  assert.deepEqual(mini.rewards.map(r=>[r.playerId,r.rank]),[[1,1],[0,2]]);
  assert.equal(board.players.b.keys,3);
  assert.equal(board.players.a.keys,7);
  assert.equal(board.players.b.items.length,1);
  assert.equal(board.players.a.items.length,0);
  server.reset();
});
