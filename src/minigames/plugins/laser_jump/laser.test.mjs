import assert from 'node:assert/strict';
import test from 'node:test';
import { createMinigameRuntime, MINIGAME_STEP } from '../../../domain/minigame-simulation.mjs';
import { createMinigameSettlement } from '../../../domain/minigame-rewards.mjs';
import * as game from './simulation.mjs';
import manifest from './manifest.json' with { type:'json' };
import spec from './arena.json' with { type:'json' };

const jump={moveX:0,moveZ:0,primary:true,secondary:false};
function start(n=1,durationSec=60,seed=42,bots=false){
  const players=Array.from({length:n},(_,i)=>({id:8+i*2,ai:bots && i!==0}));
  return createMinigameRuntime({id:manifest.id,players,practice:n===1,seed,durationSec},game);
}
function advance(run,n,entries=[]){
  const inputs=new Map(entries);
  for(let i=0;i<n;i++) run.advance(MINIGAME_STEP,inputs);
}


test('从中心分散出生，预警时安全，圆墙限制移动',()=>{
  for(let n=1;n<=8;n++){
    const run=start(n),s=run.state;
    for(const p of s.players){
      assert.ok(Math.hypot(p.x,p.z)<2.5);
      for(const other of s.players)if(p!==other)assert.ok(Math.hypot(p.x-other.x,p.z-other.z)>1.7);
    }
    advance(run,spec.warningTicks);
    assert.ok(s.players.every(p=>p.alive));
    assert.equal(s.beams[0].offset,-spec.radius);
  }
  const run=start(),s=run.state;
  for(const b of s.beams) b.fire=200;
  advance(run,100,[[8,{...jump,primary:false,moveX:1}]]);
  assert.equal(s.players[0].x,spec.radius-spec.wallInset);
});

test('开局逐束独立预警、错开发射，相邻方向交叉且颜色不同',()=>{
  for(const seed of [0,1,15,42,99]){
    const run=start(1,60,seed),s=run.state;
    assert.equal(s.beams.length,1);
    const [a]=s.beams;
    assert.equal(a.fire,spec.warningTicks);
    const next=s.next;
    advance(run,next-1);
    assert.equal(s.beams.length,1);
    advance(run,1);
    const b=s.beams[1];
    assert.equal(s.beams.length,2);
    assert.equal(b.fire-a.fire,next);
    assert.notEqual(a.color,b.color);
    assert.ok(Math.abs(a.nx*b.nx+a.nz*b.nz)<.58);
    advance(run,a.fire+1-s.tick);
    assert.ok(a.offset>-spec.radius && b.offset===-spec.radius);
    advance(run,b.fire+1-s.tick);
    assert.ok(a.offset>b.offset && b.offset>-spec.radius);
  }
});

test('圆心不移动：枚举所有起跳帧，即使按开局最长间隔发射也不能撑过前十秒',()=>{
  const random=()=>.99999;
  const first=game.createMinigame({players:[{id:8}],practice:true,random});
  const press=new Map([[8,jump]]),idle=new Map();
  let paths=[first];
  for(let t=1;t<=600 && paths.length;t++){
    // At the center, takeoff time uniquely determines the airborne pose.
    // All grounded paths have the same future options, irrespective of past jumps.
    const next=new Map();
    for(const s of paths){
      for(const inputs of s.players[0].grounded?[idle,press]:[idle]){
        const p={...s.players[0]};
        const branch={...s,players:[p],beams:s.beams.map(b=>({...b}))};
        game.stepMinigame(branch,inputs,random);
        if(p.alive) next.set(p.grounded?0:p.lastGroundedTick+1,branch);
      }
    }
    paths=[...next.values()];
    if(t===130) assert.ok(paths.length>0);
  }
  assert.equal(paths.length,0);
});

test('60 秒逐束匀速扫场，间隔逐步缩短，后期八束以上，移动加单跳可通关',()=>{
  const run=start(8,60,5,true),s=run.state;
  const seen=new Map(),colors=new Set(),directions=new Set();
  let openingPeak=0,midDense=0,endDense=0;
  let last=s.beams[0],born=0;
  const gaps=new Set();
  for(let i=0;i<3600;i++){
    advance(run,1);
    const newest=s.beams.at(-1);
    if(newest.id!==last.id){
      assert.equal(newest.id,last.id+1);
      assert.equal(newest.fire,s.tick+spec.warningTicks);
      const [min,max]=spec.gapTicks[Math.floor(born/spec.stageTicks)];
      const gap=s.tick-born;
      assert.ok(gap>=min && gap<=max);
      assert.equal(newest.fire-last.fire,gap);
      gaps.add(gap);
      born=s.tick;
      last=newest;
    }
    const active=s.beams.filter(b=>Math.abs(b.offset)<spec.radius);
    if(s.tick>spec.warningTicks+spec.gapTicks[0][1]) assert.ok(active.length>=2);
    if(s.tick<=15*60) openingPeak=Math.max(openingPeak,active.length);
    if(i>=20*60 && i<40*60 && active.length>=5) midDense++;
    if(i>=40*60 && active.length>=8) endDense++;
    for (const b of active) {
      assert.ok(Math.abs(Math.hypot(b.nx,b.nz)-1)<1e-10);
      assert.ok(Math.abs(b.offset)<=spec.radius+1e-9);
      if(seen.has(b.id))assert.ok(Math.abs(b.offset-seen.get(b.id)-spec.speed/60)<1e-9);
      seen.set(b.id,b.offset);
      directions.add(b.nx);
      colors.add(b.color);
    }
  }
  assert.ok(colors.size>=4 && directions.size>100 && gaps.size>12);
  assert.ok(openingPeak>=6);
  assert.ok(midDense>=15*60 && endDense>=14*60);
  assert.ok(s.ended && s.tick===3600 && !s.standings[0].eliminated);
  assert.ok(s.standings[0].jumps>40);
  assert.equal(s.standings[0].survivedSec,60);
});

test('触碰立刻出局；结算特效不增加存活时间，长按不连跳',()=>{
  const run=start(),s=run.state;
  advance(run,115,[[8,jump]]);
  assert.equal(s.players[0].jumpSerial,1);
  assert.equal(s.players[0].alive,true);
  advance(run,1);
  assert.equal(s.players[0].alive,false);
  assert.equal(s.finalAt,116);
  advance(run,spec.finaleTicks);
  assert.ok(s.ended && s.standings[0].eliminated);
  assert.equal(s.standings[0].survivedSec,1.9);
});

test('脚底刚进入激光与刚离开激光的跨帧判定不同',()=>{
  function cross(y,vy){
    const r=start(),s=r.state;
    s.tick=115;
    Object.assign(s.players[0],{y,vy,grounded:false,jumpsUsed:1});
    advance(r,1);
    return s.players[0].alive;
  }
  assert.equal(cross(.43,6),true);
  assert.equal(cross(.41,3),false);
  assert.equal(cross(.50,-4),false);
});

test('同时触碰统一判定；仅余一人后按存活顺序发奖一次',()=>{
  const run=start(3),s=run.state;
  for(const p of s.players)Object.assign(p,{x:0,z:0});
  advance(run,99);
  run.advance(MINIGAME_STEP,new Map(),new Set([12]));
  advance(run,16);
  assert.deepEqual(s.players.map(p=>p.alive),[false,false,true]);
  advance(run,spec.finaleTicks);
  assert.deepEqual(s.standings.map(p=>[p.playerId,p.rank]),[[12,1],[8,2],[10,3]]);
  const players=new Map(s.players.map(p=>[p.id,{keys:0,items:[]}]));
  const settle=createMinigameSettlement([...players.keys()],manifest.scoring,()=>.25);
  const pay=()=>settle(s.standings,id=>players.get(id));
  assert.deepEqual(pay().order,[12,8,10]);
  const after=structuredClone(players);
  assert.equal(pay(),null);
  assert.deepEqual(players,after);
});

test('5.8 秒快速局：存活者并列；最后一帧的触碰计入名次',()=>{
  for(const lastHit of [false,true]){
    const players=[8,10].map(id=>({id,ai:true}));
    const run=createMinigameRuntime({id:manifest.id,players,durationSec:5.8,seed:42},game);
    const s=run.state;
    advance(run,347);
    assert.equal(s.ended,false);
    if(lastHit){
      Object.assign(s.players[0],{x:0,y:0,vy:0,grounded:true});
      s.beams=[{id:90,nx:1,nz:0,fire:276,color:0,offset:-spec.speed/60}];
      s.players[1].x=1;
    }
    advance(run,1);
    assert.ok(s.ended && s.tick===348);
    assert.deepEqual(s.standings.map(p=>p.rank),lastHit?[1,2]:[1,1]);
    assert.equal(s.players[0].alive,!lastHit);
    assert.equal(game.stepMinigame(s),false);
  }
});

test('AI 使用移动和跳跃，固定种子可复现，换种子后首束不同',()=>{
  function play(seed){
    const run=start(8,60,seed,true),s=run.state;
    const opening=structuredClone(s.beams[0]);
    advance(run,3600);
    assert.ok(s.ended && s.standings.length===8);
    assert.ok(s.players.slice(1).some(p=>p.jumpSerial>8));
    return {opening,s};
  }
  assert.deepEqual(play(3),play(3));
  assert.notDeepEqual(play(5).opening,play(3).opening);
});
