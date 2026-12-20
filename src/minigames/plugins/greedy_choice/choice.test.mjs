import assert from 'node:assert/strict';
import test from 'node:test';
import { createMinigameRuntime, MINIGAME_STEP } from '../../../domain/minigame-simulation.mjs';
import { createMinigameSettlement } from '../../../domain/minigame-rewards.mjs';
import * as game from './simulation.mjs';
import layout from './layout.json' with {type:'json'};
import manifest from './manifest.json' with {type:'json'};

function start(n,seed=41,durationSec=manifest.durationSec,bots=false) {
  const players=Array.from({length:n},(_,i)=>({id:31-i*3,ai:bots && i>0}));
  return createMinigameRuntime({id:manifest.id,players,seed,durationSec,practice:n===1},game);
}
function until(run,tick,choices=[]) {
  const inputs=new Map();
  choices.forEach((path,i)=>{
    if(path<0) return;
    const [moveX,moveZ]=layout.directions[path];
    inputs.set(run.state.players[i].id,{moveX,moveZ,primary:false,secondary:false});
  });
  while(run.state.tick<tick) assert.equal(run.advance(MINIGAME_STEP,inputs),1);
}
test('单人练习五轮，各 600 帧选路，四台金币各不相同，每轮累加一次',()=>{
  const run=start(1),s=run.state;
  let total=0;
  for(let n=1;n<=5;n++){
    assert.equal(s.round,n);
    assert.equal(s.lock-s.tick,600);
    assert.equal(s.coins.length,6);
    const prizes=s.coins.filter(Boolean);
    assert.equal(prizes.length,4);
    assert.equal(new Set(prizes).size,4);
    assert.ok(prizes.every(v=>Number.isInteger(v)&&v<=8&&v>0));
    const max=Math.max(...prizes);
    until(run,s.lock,[s.coins.indexOf(max)]);
    until(run,s.impact-1);
    assert.equal(s.players[0].score,total);
    total+=max;
    until(run,s.impact);
    assert.equal(s.players[0].score,total);
    until(run,s.end);
  }
  assert.ok(s.ended && s.tick===4200);
  assert.equal(s.standings[0].score,total);
  assert.equal(game.stepMinigame(s),false);
});

test('改选在截止帧生效，此前不公开路线，之后不再改变',()=>{
  const run=start(2),s=run.state;
  for(let route=0;route<6;route++) {
    until(run,(route+1)*80,[route,route]);
    assert.ok(s.players.every(p=>p.route===-1));
    assert.ok(s.counts.every(n=>n===0));
  }
  until(run,s.lock-1,[5,4]);
  until(run,s.lock,[4,2]);
  until(run,s.impact,[0,0]);
  assert.deepEqual(s.players.map(p=>p.route),[4,2]);
  assert.deepEqual(s.players.map(p=>p.score),[s.coins[4],s.coins[2]]);
});

test('八人同路不发金币、不淘汰；下一轮可继续得分，空路和未选不得分',()=>{
  const run=start(8),s=run.state;
  const target=s.coins.findIndex(Boolean);
  until(run,s.impact,Array(8).fill(target));
  assert.equal(s.counts[target],8);
  assert.deepEqual(s.players.map(p=>p.place),[0,1,2,3,4,5,6,7]);
  assert.ok(s.players.every(p=>p.alive && p.score===0));
  until(run,s.end);
  assert.ok(s.players.every(p=>p.route===-1 && p.delta===0));
  const [a,b]=s.coins.flatMap((v,i)=>v?[i]:[]);
  const empty=s.coins.indexOf(0);
  until(run,s.impact,[a,a,b,empty,-1]);
  assert.equal(s.counts[a],2);
  assert.deepEqual(s.players.map(p=>p.score),[0,0,s.coins[b],0,0,0,0,0]);
});

test('5.8 秒快速局保留五次选择及开奖，末轮计分；同分并列、稳定排序、发奖一次',()=>{
  const run=start(3,37,5.8),s=run.state;
  for(let r=1;r<5;r++){
    assert.equal(s.round,r);
    until(run,s.end);
  }
  const i=s.coins.findIndex(Boolean);
  until(run,s.lock-1);
  until(run,s.lock,[-1,-1,i]);
  until(run,348);
  assert.ok(s.ended && s.round===5);
  assert.deepEqual(s.standings.map(p=>[p.playerId,p.rank]),[[25,1],[31,2],[28,2]]);
  const board=new Map(s.players.map(p=>[p.id,{keys:0,items:[]}]));
  const settle=createMinigameSettlement([...board.keys()],manifest.scoring,()=>.4);
  const pay=()=>settle(s.standings,id=>board.get(id));
  assert.deepEqual(pay().order,[25,31,28]);
  const after=structuredClone(board);
  assert.equal(pay(),null);
  assert.deepEqual(board,after);
});

test('AI 只读公开奖池，不跟随真人选择；相同种子可复现',()=>{
  function play(seed,path) {
    const run=start(8,seed,70,true),s=run.state;
    const history=[];
    for(let r=1;r<=5;r++){
      until(run,s.lock,[path]);
      const bots=s.players.slice(1).map(p=>p.route);
      assert.ok(bots.every(i=>s.coins[i]>0));
      history.push([s.coins,bots]);
      until(run,s.end);
    }
    return history;
  }
  assert.deepEqual(play(88,0),play(88,4));
  assert.notDeepEqual(play(72,2),play(88,2));
});
