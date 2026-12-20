import test from 'node:test';
import assert from 'node:assert/strict';
import { seededRandom } from '../../../domain/minigame-simulation.mjs';
import { createMinigame, stepMinigame } from './simulation.mjs';
import spec from './shaft.json' with { type: 'json' };

const solo = () => createMinigame({ practice:true, players:[{id:7}] });
const party = () => createMinigame({ players:[{id:2},{id:7},{id:9}] });
const input = (moveX,moveZ,primary=false) => ({ moveX,moveZ,primary,secondary:false });

test('2 至 8 人均可从各自的出生位直走上第一层', () => {
  for (let n=2;n<=8;n++) {
    const players=Array.from({length:n},(_,id)=>({id}));
    const s=createMinigame({players});
    const keys=new Map(players.map(p=>[p.id,input(0,-1)]));
    for (let i=0;i<90;i++) stepMinigame(s,keys);
    assert.ok(s.players.every(p=>p.alive && p.grounded && p.best===1));
  }
});

test('所有斜板的两端都落在箱顶内，左右两条路线仅靠步行就能登顶', () => {
  const { rows, rise, stride, depth } = spec;
  const fits = (i,x,w) => rows[i].boxes.some(([cx,width]) => Math.abs(cx-x)+w/2 <= width/2+1e-6);
  for (const [i,row] of rows.entries()) for (const [a,b,w] of row.boards) {
    assert.ok(fits(i,a,w) && fits(i+1,b,w),`第 ${i} 层 ${a} -> ${b}`);
  }
  for (const side of [0,-1]) {
    const s = solo(), p = s.players[0];
    function walk(x,z) {
      for (let n=0;n<250 && !s.ended;n++) {
        const dx=x-p.x, dz=z-p.z, d=Math.hypot(dx,dz);
        if (d<.06) return;
        const scale=1/Math.max(.45,d);
        const y=p.y,water=s.water;
        stepMinigame(s,new Map([[7,input(dx*scale,dz*scale)]]));
        assert.ok(s.water>water && p.grounded && p.alive && Math.abs(p.y-y)<.05);
      }
    }
    for (let i=0;i<rows.length-1;i++) {
      const [a,b]=rows[i].boards.at(side);
      walk(a,-i*stride-depth/2);
      walk(b,-(i+1)*stride+depth/2);
      walk(b,-(i+1)*stride);
      assert.equal(p.best,i+1);
    }
    assert.equal(p.jumpSerial,0);
    assert.equal(p.y,(rows.length-1)*rise);
    assert.equal(s.standings[0].score,12);
    assert.equal(stepMinigame(s),false);
  }
});

test('踩空后下落，原地留在起点也会被上涨的水淹没', () => {
  const s=solo(), p=s.players[0];
  while (!s.ended) stepMinigame(s,new Map([[7,input(1,0)]]));
  assert.ok(p.x>8 && p.y<0 && !p.alive);
  const idle=solo();
  while(!idle.ended) stepMinigame(idle);
  assert.ok(idle.elapsed>s.elapsed && idle.water>=0);
});

test('拳击按前方扇形判定，击退沿纵深生效，长按不会连发', () => {
  const s=party(), [front,me,behind]=s.players;
  Object.assign(me,{x:0,z:.9});
  Object.assign(front,{x:0,z:-.4});
  Object.assign(behind,{x:0,z:2.1});
  const keys=new Map([[7,input(0,0,true)]]);
  for (let i=0;i<6;i++) stepMinigame(s,keys);
  assert.ok(front.vz<0 && front.vy>0 && front.hitAt===6);
  assert.equal(behind.vz,0);
  for (let i=0;i<50;i++) stepMinigame(s,keys);
  assert.equal(me.punchAt,1);
  assert.equal(me.jumpSerial,0);
});

test('同帧对拳互相击退，落水并列，唯一幸存者独得最高分', () => {
  const s=party(), [left,right,safe]=s.players;
  Object.assign(left,{x:-.7,z:-4,y:.7});
  Object.assign(right,{x:.7,z:-4,y:.7});
  const keys=new Map([[2,input(1,0,true)],[7,input(-1,0,true)]]);
  stepMinigame(s,keys);
  for (let i=0;i<5;i++) stepMinigame(s);
  assert.ok(left.vx<0 && right.vx>0);
  while(!s.ended) stepMinigame(s);
  assert.ok(safe.alive && left.eliminatedAt===right.eliminatedAt);
  assert.deepEqual(s.standings.map(p=>[p.playerId,p.rank,p.score]),[[9,1,2],[2,2,0],[7,2,0]]);
});

test('八人局固定种子可复现，时间到仍在顶层的玩家并列', () => {
  function run() {
    const random=seededRandom(5);
    const s=createMinigame({players:Array.from({length:8},(_,id)=>({id,ai:true})),random});
    while(!s.ended) stepMinigame(s,new Map(),random);
    assert.ok(s.players.some(p=>p.best===12));
    return s;
  }
  assert.deepEqual(run(),run());
  const s=party();
  s.players.forEach((p,i)=>Object.assign(p,{x:i-1,z:-12*spec.stride,y:12*spec.rise}));
  while(!s.ended) stepMinigame(s);
  assert.equal(s.elapsed,s.durationSec);
  assert.ok(s.standings.every(p=>p.rank===1 && !p.eliminated));
});
