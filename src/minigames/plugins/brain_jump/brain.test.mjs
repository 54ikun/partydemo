import test from 'node:test';
import assert from 'node:assert/strict';
import { createMinigameRuntime, MINIGAME_STEP } from '../../../domain/minigame-simulation.mjs';
import { createMinigameSettlement } from '../../../domain/minigame-rewards.mjs';
import * as game from './simulation.mjs';
import manifest from './manifest.json' with { type: 'json' };

const tap = { moveX:1, moveZ:0, primary:true, secondary:false };
const value = ({a,b,op}) => ({'+':a+b, '-':a-b, '*':a*b, '/':a/b})[op];
function start(n=2, durationSec=60, seed=12, bots=false) {
  const players = Array.from({length:n},(_,i)=>({id:i+8, ai:bots && i!==0}));
  return createMinigameRuntime({id:manifest.id, players, durationSec, seed, practice:n===1},game);
}
function advance(run, ticks, ...ids) {
  const inputs = new Map(ids.map(id=>[id,tap]));
  for(let i=0;i<ticks;i++)run.advance(MINIGAME_STEP,inputs);
}

test('60 秒 60 题，四则运算均出现，只有整数商，固定种子可复现',()=>{
  function play(seed) {
    const run=start(1,60,seed), s=run.state;
    const list=[];
    for(let i=0;i<60;i++){
      const q=s.question;
      assert.equal(q.start,i*60);
      assert.equal(q.end,(i+1)*60);
      for(const v of [q.a,q.b])assert.ok(Number.isInteger(v)&&Math.abs(v)<=10);
      assert.ok(Number.isInteger(value(q)));
      if(q.op==='/')assert.notEqual(q.b,0);
      list.push([q.a,q.op,q.b]);
      if(i)assert.notDeepEqual(list[i],list[i-1]);
      advance(run,59);
      assert.equal(s.number,i+1);
      advance(run,1,...(value(q)%2===0?[8]:[]));
    }
    assert.equal(new Set(list.map(row=>row[1])).size,4);
    assert.ok(s.ended);
    assert.equal(s.tick,3600);
    assert.equal(s.standings[0].score,30);
    assert.equal(s.standings[0].jumps,30);
    return list;
  }
  assert.deepEqual(play(4),play(4));
  assert.notDeepEqual(play(3),play(7));
});

test('交卷只认每题首次跳跃；零和负偶数得分，负奇数可扣到负分，站立不变',()=>{
  const run=start(3,3), s=run.state;
  const x=s.players[0].x;
  Object.assign(s.question,{a:-9,b:3,op:'/'});
  advance(run,1,8);
  advance(run,40);
  advance(run,18,8);
  assert.equal(s.players[0].score,0);
  advance(run,1);
  assert.deepEqual(s.players.map(p=>[p.score,p.jumpSerial]),[[-1,1],[0,0],[0,0]]);
  assert.equal(s.players[0].x,x);
  Object.assign(s.question,{a:-3,b:-3,op:'-'});
  advance(run,60,8,9);
  assert.deepEqual(s.players.map(p=>p.score),[0,1,0]);
  Object.assign(s.question,{a:-4,b:2,op:'*'});
  advance(run,60,8,9);
  assert.deepEqual(s.players.map(p=>p.score),[0,1,0]);
});

test('换题边界的两次独立输入都能作答，第二次在落地后起跳',()=>{
  const run=start(2,3),s=run.state;
  Object.assign(s.question,{a:0,b:1,op:'+'});
  advance(run,59);
  run.advance(MINIGAME_STEP,new Map(),new Set([8]));
  assert.equal(s.players[0].score,-1);
  Object.assign(s.question,{a:-2,b:-1,op:'/'});
  run.advance(MINIGAME_STEP,new Map(),new Set([8]));
  advance(run,59);
  assert.equal(s.players[0].score,0);
  advance(run,60);
  assert.deepEqual(s.players.map(p=>[p.score,p.jumpSerial,p.grounded]),[[0,2,true],[0,0,true]]);
});

test('5.8 秒局第六题只收至第 348 帧，同分同奖且结算只发一次',()=>{
  const run=start(3,5.8),s=run.state;
  advance(run,347);
  assert.equal(s.number,6);
  assert.equal(s.question.end,348);
  Object.assign(s.question,{a:-10,b:2,op:'+'});
  advance(run,1,8,10);
  assert.ok(s.ended);
  assert.deepEqual(s.standings.map(p=>[p.playerId,p.rank,p.score]),[[8,1,1],[10,1,1],[9,3,0]]);
  assert.equal(run.advance(MINIGAME_STEP,new Map()),0);
  const players=s.players.map(()=>({keys:0,items:[]}));
  const settle=createMinigameSettlement([8,9,10],manifest.scoring,()=>.2);
  const pay=()=>settle(s.standings,id=>players[id-8]);
  assert.deepEqual(pay().order,[8,10,9]);
  const after=structuredClone(players);
  assert.equal(pay(),null);
  assert.deepEqual(players,after);
  assert.deepEqual(players[0],players[2]);
});

test('2 至 8 人站位互不重叠；AI 按题独立判断，结果可以复现',()=>{
  for(let n=2;n<=8;n++){
    const run=start(n,60,52,true), repeat=start(n,60,52,true);
    const cells=s=>s.players.map(p=>[p.x,p.floor]);
    const before=cells(run.state);
    assert.equal(new Set(before.map(p=>p.join(','))).size,n);
    advance(run,3600);
    advance(repeat,3600);
    assert.deepEqual(cells(run.state),before);
    assert.deepEqual(run.state,repeat.state);
    assert.equal(run.state.players[0].score,0);
    assert.ok(run.state.players.slice(1).every(p=>p.jumpSerial>0 && p.jumpSerial<=60));
  }
});
