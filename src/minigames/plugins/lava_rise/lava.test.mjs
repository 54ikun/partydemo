import test from 'node:test';
import assert from 'node:assert/strict';
import * as rules from './simulation.mjs';
import {createMinigameRuntime,seededRandom} from '../../../domain/minigame-simulation.mjs';
import {minigameResult} from '../../../domain/minigame-ranking.mjs';
import track from './terraces.json' with {type:'json'};

const start=(n=1,durationSec=30,ai=false)=>rules.createMinigame({durationSec,seed:27,practice:n===1,
  players:Array.from({length:n},(_,id)=>({id,ai}))});
const press=(s,...actions)=>rules.stepMinigame(s,new Map(actions.map((a,i)=>[i,{moveX:0,moveZ:0,primary:false,secondary:false,...a}])));
function wait(s,n) {for(let i=0;i<n && !s.ended;i++)rules.stepMinigame(s);}
function place(p,x,z) {
  const h=rules.surface(x,z);
  Object.assign(p,{x,z,y:h.y,stand:h.y,floor:h.i,grounded:true,vy:0,vx:0,vz:0});
}
const punch={secondary:true},jump={primary:true},walk={moveZ:-1};

test('idle player goes out on the first tick of contact, restart restores the lake',()=>{
  const s=start();let prev=s.lava;
  while(!s.ended){prev=s.lava;press(s);assert.ok(s.lava>prev);}
  assert.ok(prev<0 && s.lava>=0 && s.elapsed>3 && s.elapsed<5);
  assert.equal(s.standings[0].eliminated,true);assert.equal(press(s),false);
  assert.equal(start().lava,track.start);
});

test('walk up the tilted board onto the blue suitcase but not through the book pile',()=>{
  const s=start(),p=s.players[0];
  for(let i=0;i<25;i++)press(s,walk);
  assert.ok(p.y>0 && p.y<2 && p.grounded && p.slope>0);
  for(let i=0;i<80;i++)press(s,walk);
  assert.equal(p.y,2.28);assert.equal(p.jumpSerial,0);assert.equal(p.floor,3);
  assert.equal(rules.surface(4.06,6.7).i,5);
  assert.notEqual(rules.surface(5.76,8.4)?.i,5);
  assert.equal(rules.surface(-15,9),null);
});

for(const viaBooks of [false,true])test(`reach the chest from spawn with stick and jump only, via ${viaBooks?'books':'green case'}`,()=>{
  const s=start(),p=s.players[0];let grips=0;
  const route=[[0,4.4],[0,2],[0,0],[0,-3],[1.8,-5.7],viaBooks?[2.74,-8.68]:[0,-5.4],[-.6,-5.45],[.5,-8]];
  function go(x,z,doJump) {
    const climbing=p.best<s.top;
    for(let i=0;i<75&&!s.ended;i++) {
      const dx=x-p.x-p.vx*.09,dz=z-p.z-p.vz*.09,k=1/Math.max(.52,Math.hypot(dx,dz));
      press(s,{moveX:dx*k,moveZ:dz*k,primary:i===0&&doJump});
      if(p.grab?.at===s.tick)grips++;
      if (climbing && p.best===s.top) break;
    }
  }
  for(const [x,z] of route) {
    go(x,z,z<3);
    if (p.best===s.top) break;
  }
  assert.ok(grips>=1);assert.ok(!s.ended && p.alive);assert.equal(p.y,s.top);assert.equal(p.score,9);
  const lava=s.lava;
  go(0,-5.4,true);
  assert.equal(p.y,16.5);assert.ok(s.lava>lava);assert.equal(p.score,9);
  go(.5,-8,true);
  assert.equal(p.y,s.top);assert.equal(s.ended,false);
  if (viaBooks) {
    for(let i=0;i<240 && !s.ended;i++)press(s,{moveZ:-1});
    assert.ok(s.ended && !p.alive && s.elapsed<s.durationSec);
  } else {
    wait(s,s.durationSec*60-s.tick-1);
    assert.equal(s.ended,false);press(s);
    assert.ok(s.ended && p.alive);assert.equal(s.elapsed,s.durationSec);
  }
  assert.equal(s.standings[0].score,9);
});

test('two players can still punch each other on the chest',()=>{
  const s=start(2),[a,b]=s.players;
  place(a,-.12,-8.19);place(b,1.22,-8.19);
  a.yaw=Math.PI/2;press(s,punch);wait(s,5);
  assert.equal(a.best,s.top);assert.equal(b.best,s.top);
  assert.equal(s.ended,false);assert.equal(b.hitAt,6);assert.ok(b.vx>0);
});

test('network jump pulse and a held local button each trigger only once',()=>{
  const rt=createMinigameRuntime({id:'lava_rise',seed:4,practice:true,durationSec:30,players:[{id:9}]},rules);
  rt.advance(1/60,new Map(),new Set([9]));
  for(let i=0;i<70;i++)rt.advance(1/60,new Map());
  assert.equal(rt.state.players[0].jumpSerial,1);assert.ok(rt.state.players[0].grounded);
  const s=start();for(let i=0;i<75;i++)press(s,jump);
  assert.equal(s.players[0].jumpSerial,1);
});

test('simultaneous punches trade; a shove over the rear lip eliminates a rival',()=>{
  const s=start(2),[a,b]=s.players;a.yaw=Math.PI/2;b.yaw=-Math.PI/2;
  press(s,punch,punch);wait(s,4);assert.equal(a.hitAt,-100);press(s);
  assert.equal(a.hitAt,6);assert.equal(b.hitAt,6);assert.equal(a.vx,-b.vx);
  const edge=start(2);place(edge.players[0],0,10.73);place(edge.players[1],0,12.19);
  edge.players[0].yaw=0;press(edge,punch);wait(edge,60);
  assert.ok(edge.ended);assert.equal(edge.standings[0].playerId,0);assert.equal(edge.standings[1].eliminated,true);
});

test('same tick elimination ties; a last-frame jump cannot steal a higher standing',()=>{
  const s=start(2);wait(s,300);assert.deepEqual(s.standings.map(q=>q.rank),[1,1]);
  const t=start(3);t.tick=1799;
  place(t.players[0],0,-5.4);place(t.players[1],.56,-8.19);place(t.players[2],0,1);
  press(t,jump,{},jump);
  assert.deepEqual(t.standings.map(q=>q.playerId),[1,0,2]);assert.equal(t.standings[2].eliminated,true);
  assert.equal(t.players[2].jumpSerial,0);
});

test('strict vote majority, allied immunity, combined impulse and shared team standing',()=>{
  const vote=(...v)=>{const s=start(4);press(s,...v);wait(s,7);press(s,...v);wait(s,111);return s;};
  assert.ok(!vote(punch,punch).teams);
  const s=vote(punch,punch,punch);assert.ok(s.teams);
  const [a,b,c,d]=s.players;[a.x,b.x,c.x,d.x]=[-1.07,1.07,0,6];c.yaw=a.yaw=Math.PI/2;
  press(s,punch,{},punch);wait(s,5);assert.equal(c.hitAt,-100);assert.ok(b.vx>10);assert.equal(d.hitAt,-100);
  place(a,0,4.4);wait(s,180);assert.ok(s.ended);assert.equal(c.alive,false);assert.equal(a.alive,true);
  const result=minigameResult(s.standings,[0,1,2,3],'score');
  assert.deepEqual(result.standings.filter(r=>r.rank===1).map(r=>r.playerId),[0,2]);
});

test('seeded 2-8 player replays survive JSON round-tripping and host ranking',()=>{
  for(const n of [2,3,4,5,6,7,8])for(const sec of [5.8,30]) {
    const a=start(n,sec,true),b=JSON.parse(JSON.stringify(a));
    const left=seededRandom(79),right=seededRandom(79);
    for(let i=0;i<sec*60 && !a.ended;i++) {rules.stepMinigame(a,undefined,left);rules.stepMinigame(b,undefined,right);}
    assert.ok(a.ended);assert.deepEqual(a,b);
    assert.equal(minigameResult(a.standings,a.players.map(p=>p.id),'score').order.length,n);
  }
});
