import test from 'node:test';
import assert from 'node:assert/strict';
import { createMinigameRuntime, seededRandom, MINIGAME_STEP } from '../../../domain/minigame-simulation.mjs';
import { createMinigameCoordinator } from '../../../domain/network-minigame.mjs';
import manifest from './manifest.json' with { type: 'json' };
import spec from './plaza.json' with { type: 'json' };
import * as game from './simulation.mjs';

const seats = n => Array.from({length:n},(_,id)=>({id}));
const random = () => 0;
const start = (n=2) => game.createMinigame({players:seats(n),random,practice:n===1});
const move = (moveX=0,moveZ=0,secondary=false,primary=false) => ({moveX,moveZ,primary,secondary});
function advance(s,n,actions=[]) {
  const intents=new Map(actions);
  for(let i=0;i<n;i++) game.stepMinigame(s,intents,random);
}
function face(a,b) {
  Object.assign(a,{ x:0, z:1, y:0, yaw:Math.PI });
  Object.assign(b,{ x:0, z:-1, y:0, yaw:0 });
}

test('持弹者挥拳只传一次，不重置引信；受击者整整 60 帧不能移动、跳跃或反击',()=>{
  const s=start(), [a,b]=s.players;
  face(a,b);
  advance(s,spec.windup,[[0,move(0,0,true)]]);
  assert.equal(s.holder,0);
  advance(s,1);
  assert.equal(s.holder,1);
  assert.equal(s.clock.end,600);
  assert.equal(b.stunnedUntil-s.tick,60);
  const input=[[1,move(1,0,true,true)]];
  advance(s,59,input);
  assert.deepEqual([b.x,b.y,b.jumpSerial,b.punchAt],[0,0,0,-100]);
  advance(s,1,[[1,move(1,0)]]);
  assert.ok(b.x>0);
  assert.equal(s.holder,1);
});

test('挥拳保留原来的 2.24 距离、正面扇区和近身判定',()=>{
  function hit(x,z){
    const s=start(), [a,b]=s.players;
    Object.assign(a,{x:0,z:0,yaw:0});
    Object.assign(b,{x,z});
    advance(s,12,[[0,move(0,0,true)]]);
    return s.holder===1;
  }
  assert.equal(hit(0,2.24),true);
  assert.equal(hit(0,2.25),false);
  assert.equal(hit(1,.38),true);
  assert.equal(hit(1,.37),false);
  assert.equal(hit(0,-.65),true);
  assert.equal(hit(0,-.66),false);
});

test('空手命中只击晕；同时互击不连传；同距离只击中一个席位',()=>{
  const s=start(3),[a,b,c]=s.players;
  face(a,b);
  Object.assign(c,{x:5,z:0,y:0});
  advance(s,12,[[1,move(0,0,true)]]);
  assert.equal(s.holder,0);
  assert.equal(a.hitAt,12);
  const other=start(3);
  face(other.players[0],other.players[1]);
  Object.assign(other.players[1],{x:-.5,z:-.8});
  Object.assign(other.players[2],{x:.5,z:-.8,y:0});
  advance(other,12,[[0,move(0,0,true)],[1,move(0,0,true)]]);
  assert.equal(other.holder,1);
  assert.deepEqual(other.players.map(p=>p.hitAt),[12,12,-100]);
});

test('跳上动物平台可避开低处拳头，落地后仍能跳下',()=>{
  const s=start(), [a,b]=s.players;
  Object.assign(a,{x:-3.8,z:-2.5});
  Object.assign(b,{x:-3.7,z:-2.5});
  advance(s,1,[[1,move(-1,0,false,true)]]);
  advance(s,13,[[1,move(-1,0)]]);
  advance(s,40);
  assert.ok(b.grounded && b.y===1.42 && b.x < -4.05);
  a.yaw=-Math.PI/2;
  assert.ok(Math.abs(b.x-a.x)<spec.reach);
  advance(s,12,[[0,move(0,0,true)]]);
  assert.equal(s.holder,0);
  advance(s,45,[[1,move(1)]]);
  assert.equal(b.y,0);
});

test('可以沿两侧树桩走上栈道，树桩四角和练习靶下方不产生隐形碰撞',()=>{
  for(const t of spec.targets)assert.equal(game.floorAt(t.x,t.z),0);
  for(const dir of [-1,1]){
    const s=start(), p=s.players[0];
    Object.assign(p,{x:-1.6*dir,z:5.04*dir});
    const heights=new Set();
    for(let i=0;i<55;i++){
      advance(s,1,[[0,move(dir)]]);
      heights.add(p.floor);
    }
    assert.deepEqual([...heights],[0,.45,.9,1.35]);
    assert.ok(p.grounded && p.y===1.35);
    assert.equal(game.floorAt(8.95*dir,-4.2*dir),0);
  }
});

test('中央岩台阻挡直跑，但可跳上并跳过',()=>{
  const s=start(), p=s.players[0];
  Object.assign(p,{x:1,z:0});
  advance(s,25,[[0,move(1)]]);
  assert.ok(p.x<2.89 && p.y===0);
  advance(s,1,[[0,move(1,0,false,true)]]);
  advance(s,14,[[0,move(1)]]);
  advance(s,40);
  assert.ok(p.grounded && p.y===1.19);
  advance(s,55,[[0,move(1,0,false,true)]]);
  assert.ok(p.grounded && p.y===0 && p.x>4.14);
});

test('倒数最后一帧先传后爆，出局者留在原地且新弹只给幸存者',()=>{
  const s=start(3);
  face(s.players[0],s.players[1]);
  advance(s,588);
  advance(s,12,[[0,move(0,0,true)]]);
  assert.equal(s.blast.id,1);
  assert.equal(s.holder,0);
  assert.equal(s.clock.end,1200);
  const dead=structuredClone(s.players[1]);
  advance(s,600,[[1,move(1,0,true,true)]]);
  assert.deepEqual(s.players[1],dead);
  assert.equal(s.finalAt,1200);
  advance(s,spec.finale);
  assert.deepEqual(s.standings.map(p=>[p.playerId,p.rank]),[[2,1],[0,2],[1,3]]);
  assert.equal(game.stepMinigame(s),false);
});

test('最慢的八人局没有全局倒计时截断；多人数和 AI 决策可复现',()=>{
  const high=()=>.999999;
  const s=game.createMinigame({players:seats(8),random:high});
  assert.equal(s.clock.end,1200);
  for(let i=0;i<8400+spec.finale;i++)game.stepMinigame(s,new Map(),high);
  assert.equal(s.finalAt,8400);
  assert.equal(s.standings.length,8);
  assert.equal(s.players.filter(p=>p.alive).length,1);
  function run(n){
    const ctx={id:manifest.id,players:seats(n).map(p=>({...p,ai:p.id>0})),seed:1,durationSec:manifest.durationSec};
    const m=createMinigameRuntime(ctx,game);
    assert.ok(m.state.players[m.state.holder].ai);
    const random=seededRandom(99);
    let passes=0;
    while(!m.state.ended){
      const previous=m.state.holder;
      m.advance(MINIGAME_STEP,new Map([[0,move(random()-.5,0)]]));
      if(m.state.holder!==previous&&m.state.tick!==m.state.blast?.tick)passes++;
    }
    assert.ok(passes>0);
    assert.equal(m.state.standings.length,n);
    return m.state;
  }
  for(const n of [2,4,8])assert.deepEqual(run(n),run(n));
});

test('单人靶子 3 秒回传，最后时刻可以把炸弹留在靶子上',()=>{
  const s=start(1);
  s.players[0].z=0;
  advance(s,12,[[0,move(0,0,true)]]);
  assert.equal(s.holder,-1);
  advance(s,180);
  assert.equal(s.holder,0);
  advance(s,396);
  advance(s,12,[[0,move(0,0,true)]]);
  advance(s,spec.finale);
  assert.equal(s.standings[0].eliminated,false);
});

test('指定 5.8 秒也按完整引信运行，服务端只结算一次',()=>{
  let now=0;
  const server=createMinigameCoordinator({now:()=>now,random,loadingMs:5000,
    rules:{durationSec:5.8,introMs:0,catalog:[{manifest,simulation:game}]}});
  const board={round:2,generation:1,players:{a:{keys:0,items:[]},b:{keys:0,items:[]}}};
  const deps={isOnline:()=>true};
  assert.ok(server.begin(board,[{slot:0,sessionId:'a'},{slot:1,sessionId:'b'}]));
  const mini=server.state;
  for(const id of mini.ids)server.command(id,'minigame_ready',{generation:mini.generation});
  server.tick(board,deps);server.tick(board,deps);
  for(now=100;now<=6000;now+=100)server.tick(board,deps);
  assert.equal(mini.phase,'playing');
  for(;now<23000&&mini.phase==='playing';now+=100)server.tick(board,deps);
  assert.equal(mini.phase,'result');
  server.tick(board,deps);
  assert.deepEqual(mini.rewards.map(s=>s.rank),[1,2]);
  assert.equal(board.players.a.keys+board.players.b.keys,3);
  server.reset();
});
