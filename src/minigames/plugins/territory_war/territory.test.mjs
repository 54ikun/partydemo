import test from 'node:test';
import assert from 'node:assert/strict';
import { createMinigameRuntime, MINIGAME_STEP } from '../../../domain/minigame-simulation.mjs';
import { createMinigameSettlement } from '../../../domain/minigame-rewards.mjs';
import manifest from './manifest.json' with { type: 'json' };
import field from './field.json' with { type: 'json' };
import { cellAt, centerX, centerZ, halfDepth, halfWidth } from './grid.mjs';
import * as game from './simulation.mjs';

const input=(moveX,moveZ)=>({moveX,moveZ,primary:true,secondary:true});
function start(n=2, durationSec=30, bots=false) {
  const players=Array.from({length:n},(_,i)=>({id:11+i*2,ai:bots&&i!==0}));
  return createMinigameRuntime({id:manifest.id,players,durationSec,practice:n===1,seed:87},game);
}
function advance(run,n,entries=[]) {
  const inputs=new Map(entries);
  for(let i=0;i<n;i++) run.advance(MINIGAME_STEP,inputs);
}
function verify(s) {
  for (const [slot,p] of s.players.entries()) {
    assert.equal(p.score,s.owners.filter(index=>index===slot).length);
    assert.ok(Math.abs(p.x)<=halfWidth && Math.abs(p.z)<=halfDepth);
    assert.equal(p.jumpSerial,0);
  }
}
test('1 至 8 人：起点沿外圈等距，出发前所有格子无主，静止不刷分',()=>{
  const perimeter=[];
  for(let x=0;x<field.columns;x++)perimeter.push(x);
  for(let z=1;z<field.rows;z++)perimeter.push(z*field.columns+field.columns-1);
  for(let x=field.columns-2;x>=0;x--)perimeter.push((field.rows-1)*field.columns+x);
  for(let z=field.rows-2;z>=1;z--)perimeter.push(z*field.columns);
  for(let n=1;n<=8;n++){
    const r=start(n),s=r.state;
    const spots=s.players.map(p=>perimeter.indexOf(cellAt(p.x,p.z))).sort((a,b)=>a-b);
    assert.ok(spots[0]>=0 && new Set(spots).size===n);
    for(let i=0;i<n;i++){
      const gap=(spots[i+1]??spots[0]+perimeter.length)-spots[i];
      assert.ok(Math.abs(gap-perimeter.length/n)<1);
    }
    advance(r,60);
    assert.ok(s.owners.length>=200 && s.owners.every(v=>v===-1));
    verify(s);
  }
});

test('单人练习：横穿整行后原路返回不重复计分，边界不越界',()=>{
  const run=start(1),s=run.state;
  advance(run,150,[[11,input(1,0)]]);
  advance(run,300,[[11,input(-1,0)]]);
  advance(run,300,[[11,input(1,0)]]);
  assert.equal(s.players[0].score,field.columns);
  assert.equal(s.players[0].x,halfWidth);
  verify(s);
  advance(run,1800-s.tick);
  assert.ok(s.ended && s.tick===1800);
  assert.equal(s.standings[0].score,field.columns);
});

test('进入对手所在格时立即转移一分，停止移动不反复占领',()=>{
  const run=start(),s=run.state;
  advance(run,1,[[11,input(0,-1)]]);
  assert.equal(s.players[0].score,1);
  advance(run,130,[[13,input(0,1)]]);
  advance(run,35);
  const scores=s.players.map(p=>p.score);
  assert.deepEqual(scores,[0,field.rows]);
  verify(s);
});

test('同帧进入同一格：按距中心的距离决定，完全同距也只分给一人',()=>{
  function contest(offset) {
    const run=start(),s=run.state;
    Object.assign(s.players[0],{x:-.69,z:0,vx:7.2,cell:cellAt(-.69,0)});
    Object.assign(s.players[1],{x:offset,z:0,vx:-7.2,cell:cellAt(offset,0)});
    advance(run,1,[[11,input(1,0)],[13,input(-1,0)]]);
    verify(s);
    assert.equal(s.owners.filter(owner=>owner>=0).length,1);
    return s.owners[cellAt(0,0)];
  }
  assert.equal(contest(.615),1);
  assert.equal(contest(.69),contest(.69));
});

test('斜走穿过两条格线时中间格不漏涂，仅碰到角点不算',()=>{
  function cross(z) {
    const run=start(1),s=run.state;
    Object.assign(s.players[0],{x:.57,z,vx:5,vz:5,cell:cellAt(.57,z)});
    advance(run,1,[[11,input(.7,.7)]]);
    verify(s);
    return s.owners.map((slot,i)=>slot>=0?[centerX(i).toFixed(1),centerZ(i).toFixed(1)]:null).filter(Boolean);
  }
  assert.deepEqual(cross(.54),[['1.2','0.0'],['1.2','1.2']]);
  assert.deepEqual(cross(.57),[['1.2','1.2']]);
});

test('5.8 秒的最后一帧先抢格后排名，同分同奖，只能结算一次',()=>{
  const run=start(3,5.8),s=run.state;
  advance(run,347);
  const i=cellAt(s.players[0].x,s.players[0].z);
  s.owners[i]=1;
  s.players[1].score=1;
  advance(run,1,[[11,input(0,-1)],[15,input(0,1)]]);
  verify(s);
  assert.ok(s.ended && s.tick===348);
  assert.deepEqual(s.standings.map(r=>[r.playerId,r.rank,r.score]),[[11,1,1],[15,1,1],[13,3,0]]);
  const players=new Map(s.players.map(p=>[p.id,{keys:0,items:[]}]));
  const settle=createMinigameSettlement([...players.keys()],'score',()=>.2);
  const pay=()=>settle(s.standings,id=>players.get(id));
  assert.deepEqual(pay().order,[11,15,13]);
  const paid=structuredClone(players);
  assert.equal(pay(),null);
  assert.deepEqual(players,paid);
  assert.deepEqual(players.get(11),players.get(15));
});

test('8 人标准局：逐帧核对地板及积分，AI 会抢色，固定种子结果一致',()=>{
  function play(){
    const run=start(8,30,true),s=run.state;
    let steals=0;
    for(let t=0;t<1800;t++){
      const old=s.owners.slice();
      advance(run,1,[[11,input(Math.sin(t/47),Math.cos(t/47))]]);
      if (old.some((v,i)=>v>=0 && v!==s.owners[i])) steals++;
      verify(s);
    }
    assert.ok(steals>0 && s.ended && s.tick===1800);
    assert.equal(s.standings.length,8);
    assert.ok(s.players.slice(1).every(p=>p.cell>=0));
    return s;
  }
  assert.deepEqual(play(),play());
});
