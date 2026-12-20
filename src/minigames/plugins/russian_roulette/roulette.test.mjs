import test from 'node:test';
import assert from 'node:assert/strict';
import { createMinigameCoordinator } from '../../../domain/network-minigame.mjs';
import { seededRandom } from '../../../domain/minigame-simulation.mjs';
import manifest from './manifest.json' with {type:'json'};
import arena from './arena.json' with {type:'json'};
import * as simulation from './simulation.mjs';

const game = (n,options={}) => simulation.createMinigame({
  players:Array.from({length:n},(_,i)=>({id:9+i*3})),practice:n===1,...options,
});
const move = (id,x,z,primary=false) => new Map([[id,{moveX:x,moveZ:z,primary,secondary:false}]]);
const step = (s,input,random=()=>0) => simulation.stepMinigame(s,input,random);
function until(s,predicate,random=()=>0,input) {
  while(!predicate(s) && !s.ended) step(s,input,random);
  assert.ok(predicate(s),`Stopped in ${s.phase} at ${s.tick}`);
}
const lock = s => until(s,s=>s.phase==='aim');
const shot = s => until(s,s=>s.phase==='hit');
function fly(s,id,x,z) {
  const p = s.players.find(q=>q.id===id);
  step(s,move(id,x,z,true));
  assert.ok(!p.grounded && p.vy>0);
  until(s,()=>p.grounded,()=>0,move(id,x,z));
}

test('eight fixed towers from solo practice through the last elimination',()=>{
  const layout=structuredClone(game(8).pads);
  assert.equal(layout.length,8);
  assert.equal(new Set(layout.map(p=>`${p.x},${p.z}`)).size,8);
  for(let n=1;n<=8;n++) {
    const s=game(n);
    const initial=s.pads;
    assert.deepEqual(initial,layout);
    while(!s.ended) {
      step(s);
      assert.equal(s.pads,initial);
      if(s.tick===s.clock.start) assert.deepEqual(s.pads,layout);
    }
    assert.equal(s.round,Math.max(1,n-1));
    assert.deepEqual(s.pads,layout);
  }
});

test('a previously hit platform remains reachable and can be occupied again',()=>{
  const s=game(3);
  lock(s); shot(s);
  assert.equal(s.danger,0);
  until(s,s=>s.round===2);
  assert.deepEqual(s.players.filter(p=>p.alive).map(p=>p.pad),[1,2]);
  lock(s);
  fly(s,12,-1,0);
  assert.equal(s.players[1].pad,0);
  assert.equal(s.danger,0);
  assert.equal(s.pads.length,8);
});

test('2–8 players spawn on separate high towers, immobile until the seeded draw',()=>{
  for(let n=2;n<=8;n++) {
    const s=game(n);
    assert.equal(s.pads.length,8);
    const start=structuredClone(s.players);
    assert.equal(new Set(start.map(p=>p.pad)).size,n);
    assert.ok(start.every(p=>p.y===arena.height && p.y>3));
    until(s,s=>s.phase==='aim',()=>.999,move(9,1,0));
    assert.deepEqual(s.players,start);
    assert.equal(s.target,start.at(-1).id);
    assert.equal(s.danger,n-1);
  }
});

test('moving alone stops at the rim; tap to jump vertically, no auto-repeat or midair double jump',()=>{
  const s=game(8), p=s.players[0];
  lock(s);
  until(s,s=>s.tick===s.clock.start+45,()=>0,move(9,1,0));
  assert.ok(p.x>s.pads[0].x+1 && p.grounded && p.pad===0 && p.jumpSerial===0);
  for(let i=0;i<10;i++) step(s);
  const x=p.x, z=p.z;
  for(let i=0;i<70;i++) {
    step(s,move(9,0,0,i!==10));
    if (i===22) assert.ok(p.y>arena.height+1.7);
  }
  assert.equal(p.jumpSerial,1);
  assert.ok(p.grounded && p.x===x && p.z===z);
  step(s);
  step(s,move(9,0,0,true));
  assert.equal(p.jumpSerial,2);
});

test('air steering controls the real landing point, misses recover to the original deck',()=>{
  const s=game(8),p=s.players[0];
  lock(s);
  step(s,move(9,1,0,true));
  for(let i=0;i<15;i++) step(s,move(9,1,0));
  const before=p.x;
  for(let i=0;i<19;i++) step(s,move(9,-1,0));
  assert.ok(p.x<before && p.vx<0 && !p.grounded);
  until(s,()=>p.grounded);
  assert.equal(p.pad,0);
  fly(s,9,0,1);
  assert.equal(p.pad,0);
  assert.equal(p.y,arena.height);
  assert.equal(s.danger,0);
});

test('the gun follows the body but the red platform changes only when the feet land',()=>{
  const s=game(4);
  lock(s);
  step(s,move(9,1,0,true));
  assert.equal(s.target,9);
  assert.equal(s.danger,0);
  until(s,s=>s.players[0].y>arena.height+1,()=>0,move(9,1,0));
  assert.equal(s.players[0].grounded,false);
  until(s,s=>s.players[0].grounded,()=>0,move(9,1,0));
  assert.equal(s.danger,1);
  assert.notEqual(s.players[0].x,s.pads[1].x);
  fly(s,18,0,1);
  shot(s);
  assert.equal(s.players[3].pad,2);
  assert.deepEqual(s.victims,[9,12]);
  const [a,b]=s.players;
  assert.ok(Math.hypot(a.x-b.x,a.z-b.z)>1.1);
  assert.deepEqual(s.players.map(p=>p.alive),[false,false,true,true]);
  assert.equal(s.players[0].eliminatedAt,s.players[1].eliminatedAt);
  until(s,s=>s.round===2);
  assert.equal(s.pads.length,8);
  lock(s);
  assert.equal(s.target,15);
});

test('landing on the firing tick counts; jumping in place does not evade the shot',()=>{
  const s=game(4);
  lock(s);
  fly(s,9,1,0);
  until(s,s=>s.tick===s.clock.end-49);
  step(s,move(12,Math.SQRT1_2,-Math.SQRT1_2,true));
  until(s,s=>s.tick===s.clock.end-1,()=>0,move(12,Math.SQRT1_2,-Math.SQRT1_2));
  assert.equal(s.players[1].grounded,false);
  step(s,move(9,0,0,true));
  shot(s);
  assert.deepEqual(s.victims,[9]);
  assert.equal(s.players[1].pad,2);
  assert.equal(s.players[0].jumpSerial,2);
});

test('a shared final tower eliminates both players; no empty shot or second settlement',()=>{
  const s=game(2);
  lock(s);
  fly(s,9,1,0);
  until(s,s=>s.ended,()=>.999);
  assert.deepEqual(s.victims,[9,12]);
  assert.ok(s.standings.every(p=>p.eliminated));
  assert.equal(step(s),false);
});

test('three players can share a platform, while a fourth survives',()=>{
  const s=game(4);
  lock(s);
  fly(s,9,1,0);
  fly(s,15,-Math.SQRT1_2,Math.SQRT1_2);
  shot(s);
  assert.deepEqual(s.victims,[9,12,15]);
  until(s,s=>s.ended);
  assert.equal(s.standings[0].playerId,18);
});

test('AI chases or flees, fixed seed repeats the full match; short timer still fires',()=>{
  function run() {
    const s=game(8);
    s.players.forEach(p=>{p.ai=true;});
    until(s,s=>s.ended,seededRandom(33));
    assert.ok(s.elapsed<manifest.durationSec && s.players.some(p=>p.jumpSerial>0));
    assert.ok(s.players.filter(p=>p.alive).length<=1);
    return s.standings;
  }
  assert.deepEqual(run(),run());
  const s=game(4,{durationSec:5.8});
  until(s,s=>s.ended);
  assert.ok(s.players.some(p=>!p.alive) && s.tick===348);
});

test('solo drill: jump off the marked tower three times or fall with it',()=>{
  const s=game(1);
  for(let i=0;i<3;i++) {
    lock(s);
    const a=s.pads[s.danger], b=s.pads[s.danger+1];
    const d=Math.hypot(b.x-a.x,b.z-a.z);
    fly(s,9,(b.x-a.x)/d,(b.z-a.z)/d);
    shot(s);
    assert.equal(s.players[0].alive,true);
  }
  until(s,s=>s.ended);
  assert.equal(s.standings[0].eliminated,false);
  const idle=game(1);
  until(idle,s=>s.ended);
  assert.equal(idle.standings[0].eliminated,true);
});

test('network coordinator settles the entire shared tower at the same tick',()=>{
  let now=0;
  const room=createMinigameCoordinator({now:()=>now,random:seededRandom(99),loadingMs:5000,
    rules:{catalog:[{manifest,simulation}],introMs:0}});
  const ids=['A','B'];
  const board={generation:1,round:2,players:Object.fromEntries(ids.map(id=>[id,{keys:0,items:[]}]))};
  const deps={isOnline:()=>true};
  assert.ok(room.begin(board,ids.map((sessionId,slot)=>({sessionId,slot}))));
  const {generation}=room.state;
  for(const id of ids) assert.ok(room.command(id,'minigame_ready',{generation}).ok);
  room.tick(board,deps); room.tick(board,deps);
  while(now<15000 && room.state.phase==='playing') {
    const {tick,phase,clock}=room.state.simulation;
    const intent={moveX:1,moveZ:0,primary:phase==='aim' && tick===clock.start,secondary:false};
    assert.ok(room.command('A','minigame_input',{generation,tick,intent}).ok);
    now+=100;
    room.tick(board,deps);
    assert.ok(room.state);
  }
  assert.equal(room.state.phase,'result');
  assert.equal(room.state.rewards.length,2);
  assert.ok(room.state.rewards.every(r=>r.eliminated));
  const paid=structuredClone(board.players);
  room.tick(board,deps);
  assert.deepEqual(board.players,paid);
});
