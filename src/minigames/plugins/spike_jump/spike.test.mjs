import test from 'node:test';
import assert from 'node:assert/strict';
import { createMinigameRuntime, MINIGAME_STEP as dt } from '../../../domain/minigame-simulation.mjs';
import { manifestProblem } from '../../../domain/minigame-manifest.mjs';
import { rankMinigame } from '../../../domain/minigame-ranking.mjs';
import { createMinigameSettlement } from '../../../domain/minigame-rewards.mjs';
import manifest from './manifest.json' with { type: 'json' };
import arena from './arena.json' with { type: 'json' };
import * as rules from './simulation.mjs';

const idle = { moveX: 0, moveZ: 0, primary: false, secondary: false };
const jump = { ...idle, primary: true };
const duck = { ...idle, secondary: true };
const match = (count = 2, durationSec = manifest.durationSec, seed = 314, bots = false) => createMinigameRuntime({
  players: Array.from({length:count}, (_,id) => ({ id, ai: bots && id !== 0 })), id: manifest.id, durationSec, seed,
}, rules);
const passIn = (p, r) => (r.z - p.z) / r.speed;

const practice = (players = [{ id: 0 }]) => createMinigameRuntime({
  id: manifest.id, players, durationSec: manifest.durationSec, seed: 17, practice: true,
}, rules);

test('练习仅一名真人，正式局仍至少两人，单人成绩不能发奖', () => {
  assert.ok(manifest.practice.goal && manifest.practice.rules);
  assert.ok(manifestProblem({ ...manifest, practice: { goal: '测试' } }));
  assert.throws(() => practice([]), /参赛人数/);
  assert.throws(() => practice([{ id: 0 }, { id: 1 }]), /参赛人数/);
  assert.throws(() => practice([{ id: 0, ai: true }]), /真人/);
  assert.throws(() => match(1), /参赛人数/);
  assert.throws(() => createMinigameSettlement([0], 'score', Math.random), /参赛人数/);
});

test('练习没有对手，击退四次后结束，存活时间不含落浆动画', () => {
  const m = practice(), [p] = m.state.players;
  assert.equal(p.x, 0);
  while (!m.state.ended) m.advance(dt, new Map());
  assert.equal(p.hits, 4);
  assert.ok(m.state.elapsed < 20 && p.y < arena.lava);
  assert.equal(m.state.tick - p.hitTick, 60);
  assert.deepEqual(m.state.standings, [{ playerId: 0, rank: 1, score: 0, jumps: 0, eliminated: true,
    survivedSec: Number(p.eliminatedAt.toFixed(1)) }]);
  assert.equal(m.advance(dt, new Map()), 0);
});

test('单人不失误可练满 60 秒，每根计一次分；正式局全灭仍等到零', () => {
  const m = practice(), [p] = m.state.players;
  while (!m.state.ended) {
    const wave = m.state.rollers.find(r => r.id > p.passed);
    const action = wave && passIn(p, wave) < .34 ? wave.high ? duck : jump : idle;
    m.advance(dt, new Map([[0, action]]));
  }
  assert.equal(m.state.tick, 3600);
  assert.ok(p.alive && p.score > 0 && p.score === m.state.serial);
  assert.equal(m.state.standings[0].survivedSec, 60);
  const party = match();
  while (!party.state.ended) party.advance(dt, new Map());
  assert.ok(party.state.players.every(player => !player.alive));
  assert.equal(party.state.tick, 3600);
});

test('左蹲右跳，移动无效，跳跃和蹲下均不能按住自动续动', () => {
  assert.equal(manifestProblem(manifest), null);
  assert.ok(manifestProblem({ ...manifest, actions: {} }));
  assert.ok(manifestProblem({ ...manifest, leftAction: 'unknown' }));
  assert.equal(manifest.actions[manifest.leftAction], '蹲下');
  const m = match(), p = m.state.players[0], x = p.x;
  for (let i=0; i<51; i++) m.advance(dt,new Map([[0,{...jump,moveX:1}]]));
  assert.equal(p.x,x);
  assert.equal(p.jumpSerial,1);
  assert.equal(p.grounded,true);
  for (let i=0; i<28; i++) m.advance(dt,new Map([[0,duck]]));
  assert.equal(p.crouching,true);
  for (let i=0; i<60; i++) {
    m.advance(dt,new Map([[0,duck]]));
    assert.equal(p.crouching,false);
  }
  m.advance(dt,new Map());
  m.advance(dt,new Map([[0,duck]]));
  assert.equal(p.crouching,true);
});

test('帧间点按能下蹲，连点不延长，空中按住蹲下落地不会补触发', () => {
  const m = practice(), [p] = m.state.players;
  const tap = { ...idle, secondaryPressed: true, secondaryReleased: true };
  m.advance(dt, () => new Map([[0, tap]]));
  assert.equal(p.crouching, true);
  for (let i=1; i<28; i++) m.advance(dt, () => new Map([[0, tap]]));
  m.advance(dt, new Map());
  assert.equal(p.crouching, false);
  m.advance(dt, new Map([[0, jump]]));
  for (let i=0; i<65; i++) m.advance(dt, new Map([[0,duck]]));
  assert.equal(p.grounded,true);
  assert.equal(p.crouching,false);
});

test('提前长按躲不过金筒，松开后适时再按才得分', () => {
  for (const retry of [false,true]) {
    const m = practice(), [p] = m.state.players;
    while (p.passed < 2) {
      const wave = m.state.rollers.find(r => r.id > p.passed);
      const lead = passIn(p, wave);
      const input = wave.high ? (retry && lead > .28 && lead < .75 ? idle : duck) : lead < .34 ? jump : idle;
      m.advance(dt, new Map([[0,input]]));
    }
    assert.deepEqual([p.score,p.hits], retry ? [2,0] : [1,1]);
  }
});

test('同一根金筒：起身前三帧仍可躲避，第四帧失效，起跳立即取消保护', () => {
  for (const [lead, interrupt, pass] of [[0,false,true],[27,false,true],[28,false,true],
    [29,false,true],[30,false,true],[31,false,false],[28,true,false]]) {
    const m = match(2,60,2**30), [p] = m.state.players;
    const first = m.state.rollers[0].crossTick;
    while (m.state.tick < first) {
      m.advance(dt,new Map([[0,m.state.tick+1===first-24 ? jump : idle]]));
    }
    const gold = m.state.rollers.find(r => r.id === 2);
    assert.ok(gold.high);
    for (let tick=first+1; tick<=gold.crossTick; tick++) {
      const remaining = gold.crossTick - tick;
      const action = interrupt && remaining===0 ? jump : remaining===lead ? duck : idle;
      m.advance(dt,new Map([[0,action]]));
      if (remaining===1) assert.deepEqual([p.score,p.hits,p.passed],[1,0,1]);
    }
    assert.deepEqual([p.score,p.hits,p.passed],pass ? [2,0,2] : [1,1,2],`提前 ${lead} 帧，起跳 ${interrupt}`);
    for (let i=0; i<16; i++) m.advance(dt,new Map());
    assert.deepEqual([p.score,p.hits,p.z],pass ? [2,0,arena.start] : [1,1,arena.start-arena.retreat]);
  }
});

test('起身中连点不会刷新低姿，完全起身后需要一次新的按下', () => {
  const m = practice(), [p] = m.state.players;
  const tap = { ...idle, secondaryPressed: true, secondaryReleased: true };
  for (let i=0; i<36; i++) {
    m.advance(dt, () => new Map([[0,tap]]));
    assert.equal(p.crouching,i<28);
  }
  m.advance(dt,new Map());
  assert.equal(p.crouching,false);
  m.advance(dt,new Map([[0,duck]]));
  assert.equal(p.crouching,true);
});

test('银筒须跳、金筒须蹲：击退后仍在台上也不得分，同一根不会重复命中或补分', () => {
  const m = match(), [a,b] = m.state.players;
  const crossings = [];
  while (m.state.tick < 390) {
    const roll = m.state.rollers.find(r => r.id > a.passed);
    const intent = roll && passIn(a,roll) < .35 ? roll.high ? duck : jump : idle;
    m.advance(dt,new Map([[0,intent],[1,b.passed===0 ? duck : idle]]));
    if (a.passed > crossings.length) crossings.push([a.passed, b.passed]);
  }
  assert.deepEqual(crossings,[[1,1],[2,1]]);
  assert.equal(b.passed,2);
  assert.deepEqual([a.score,a.hits,a.z],[2,0,arena.start]);
  assert.deepEqual([b.score,b.hits,b.z,b.alive],[0,2,arena.start-2*arena.retreat,true]);
});

test('标准局和快速局从右侧画外逐根入场，角色在同一个起始纵列，滚筒始终向左', () => {
  for (const duration of [5.8,60]) {
    const m = match(8,duration), { state } = m;
    assert.ok(state.players.every(p => p.z === arena.start));
    assert.equal(new Set(state.players.map(p => p.x)).size,8);
    const seen = new Map();
    while (!state.ended) {
      for (const r of state.rollers) {
        if (!seen.has(r.id)) {
          assert.equal(r.id,seen.size+1);
          assert.ok(r.z >= arena.entry,`第 ${r.id} 根生成位置 ${r.z}`);
        } else assert.ok(r.z < seen.get(r.id));
        seen.set(r.id,r.z);
      }
      m.advance(dt,new Map());
    }
    assert.ok(seen.size>=2);
    assert.ok(state.players.every(p => p.score===0));
  }
});

test('普通局到第 3600 帧才结算；出局冻结分数，最后一人仍可得分', () => {
  const m = match(), [a,b] = m.state.players;
  let aloneScore, droppedScore;
  while(!m.state.ended) {
    const wave = m.state.rollers.find(r => r.id>a.passed);
    const action = wave && passIn(a,wave)<.34 ? wave.high ? duck : jump : idle;
    m.advance(dt,new Map([[0,action],[1,b.passed===0 ? action : idle]]));
    if (!b.alive) {
      aloneScore ??= a.score;
      droppedScore ??= b.score;
      assert.equal(b.score,droppedScore);
    }
  }
  assert.equal(m.state.tick,3600);
  assert.equal(m.state.elapsed,60);
  assert.ok(b.hits===4 && b.z<arena.edge && b.y<arena.lava);
  assert.ok(a.score>aloneScore && a.score===m.state.serial && a.alive);
  assert.deepEqual(m.state.standings.map(s=>s.rank),[1,2]);
  assert.equal(m.advance(dt,new Map()),0);
  assert.equal(rules.stepMinigame(m.state),false);
});

test('一根滚筒在最后一帧才到达时，先处理成功或淘汰再结算', () => {
  for (const hit of [true,false]) {
    const m = match(2,dt), s = m.state, p = s.players[0];
    p.hits = 3;
    p.z = arena.start - 3*arena.retreat;
    p.score = 5;
    s.rollers.push({ id: 1, high:true, z:p.z+arena.retreat, speed:arena.retreat/dt, crossTick:1-p.hits });
    m.advance(dt,new Map([[0,hit ? idle : duck]]));
    assert.equal(s.ended,true);
    assert.equal(s.standings[0].score,hit ? 5 : 6);
    assert.equal(s.standings[0].eliminated,hit);
  }
});

test('同排八人同时过筒，首组四根完整同屏，击退后仅按各人后退距离延迟', () => {
  for (const seed of [7,48,314,1256]) {
    const m=match(8,60,seed), s=m.state;
    let four=0;
    // Leave room for both ends of the tilted screen projection, even in portrait.
    const right=arena.center+arena.frameWidth/2-(8.2*arena.lean+arena.radius)*arena.frameWidth/21;
    const last=arena.start-3*arena.retreat;
    const first = s.rollers[0].crossTick;
    while (s.tick<first+54) {
      m.advance(dt,new Map());
      if (s.rollers.filter(r=>r.z>=last && r.z<=right).length===4) four++;
      assert.ok(s.players.every(p=>p.passed===Number(s.tick>=first)));
    }
    assert.ok(four>0,'首组应有四根同时完整进入场地');
    assert.ok(s.players.every(p=>p.hits===1 && p.score===0));
    const second=s.rollers.find(r=>r.id===2);
    const contact=second.crossTick+Math.ceil(arena.retreat/(second.speed*dt));
    while (s.tick<contact-1) m.advance(dt,new Map());
    assert.ok(s.players.every(p=>p.hits===1));
    m.advance(dt,new Map());
    assert.ok(s.players.every(p=>p.hits===2 && p.score===0));
  }
});

test('2 至 8 人均能完整躲过每根；平行滚筒逐渐加速，间距变化，快速局和标准局可复现', () => {
  function run(count,duration,seed,bots) {
    const m=match(count,duration,seed,bots), {state}=m;
    const waves=new Map();
    while(!state.ended) {
      for(const r of state.rollers) waves.set(r.id,r);
      const inputs=new Map();
      for (const p of state.players) {
        const roll=state.rollers.find(r=>r.id>p.passed);
        if (roll && passIn(p,roll)<.34) inputs.set(p.id,roll.high ? duck : jump);
      }
      m.advance(dt,inputs);
    }
    const list=[...waves.values()];
    assert.ok(list.length >= (duration===60 ? 30 : 2));
    for (const p of state.players.filter(p=>!p.ai)) assert.deepEqual([p.hits,p.score],[0,list.length]);
    assert.ok(list.every((r,i)=>!('slope' in r) && (!i || r.speed > list[i-1].speed)));
    if (duration===60) {
      const gaps = list.slice(1).map((r,i)=>r.crossTick-list[i].crossTick);
      assert.ok(new Set(gaps).size>5 && Math.min(...gaps)>=54);
      let start=0;
      gaps.forEach((gap,i)=>{
        if (gap<75) return;
        assert.ok([3,4].includes(i+1-start));
        start=i+1;
      });
    } else assert.equal(state.tick,348);
    return [state.standings,list];
  }
  for (let n=2; n<=8; n++) run(n,60,n,false);
  run(8,5.8,42,false);
  assert.deepEqual(run(8,60,42,true),run(8,60,42,true));
  assert.notDeepEqual(run(2,60,4,false),run(2,60,16,false));
});

test('八人并列跳位、末名并列：按人数发钥匙，同名同奖，其余每人一个道具，行动顺序唯一', () => {
  const ids=[5,7,2,6,3,0,4,1];
  const board=ids.map(()=>({keys:0,items:[]}));
  const ranks=rankMinigame(ids.map((playerId,i)=>({playerId,score:[8,8,7,6,5,4,2,2][i],eliminatedAt:-1})), 'score',60);
  const settle=createMinigameSettlement(ids,'score',()=>.5);
  const result=settle(ranks.reverse(),id=>board[id]);
  assert.deepEqual(result.order,ids);
  assert.deepEqual(result.rewards.map(r=>r.rank),[1,1,3,4,5,6,7,7]);
  assert.deepEqual(ids.map(id=>board[id].keys),[8,8,6,5,4,3,2,2]);
  assert.deepEqual(ids.map(id=>board[id].items.length),[1,1,1,1,1,1,0,0]);
  assert.equal(settle(ranks,id=>board[id]),null);
});
