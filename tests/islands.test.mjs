import test from 'node:test';
import assert from 'node:assert/strict';
import mapData from '../src/domain/maps/astral.json' with {type:'json'};
import { createBoardTurns, advanceTurns, applyTurnsCommand, continueLocalTurns } from '../src/domain/board-turns.mjs';
import { hurtPlayer, validateItem } from '../src/domain/board-items.mjs';

const {nodes}=mapData;
const at=kind=>nodes.findIndex(n=>n.kind===kind);
function setup(local=false) {
  let time=0;
  const deps={mapData,now:()=>time,random:()=>0};
  const players=[{sessionId:'a',slot:2},{sessionId:'b',slot:7}];
  const s=createBoardTurns({...deps,map:'astral',players,local,c2:!local,generation:1});
  function tick(){
    time=s.nextStepAt;
    assert.ok(advanceTurns(s,deps));
    if(s.phase==='arrival_pending') continueLocalTurns(s,time);
    assert.notEqual(s.phase,'blocked');
  }
  function land(nodeId){
    s.players[s.turnSessionId].nodeId=nodeId;
    Object.assign(s,{phase:'moving',window:null,nextStepAt:time,remainingSteps:0});
    tick();
    assert.equal(s.phase,'landing_pending');
  }
  return {s,deps,tick,land};
}

test('四个主题环、出生位及三格命运路线',()=>{
  assert.equal(nodes.length,154);
  nodes.forEach((a,i)=>{
    for(const b of nodes.slice(0,i)) assert.ok(Math.hypot(a.position[0]-b.position[0],a.position[2]-b.position[2])>=4.5);
  });
  const zone=name=>nodes.filter(n=>n.zone===name);
  assert.equal(zone('Beacon').filter(n=>n.kind===7 && n.itemId).length,18);
  assert.equal(zone('Sakura').filter(n=>n.kind===2 || n.itemId==='health_kit').length,17);
  assert.deepEqual(new Set(zone('Harvest').map(n=>n.amount)),new Set([1,2,3,4,5]));
  assert.equal(zone('Frost').filter(n=>n.kind===19).length,6);
  assert.deepEqual(nodes.filter(n=>n.kind===1).map(n=>n.slot),[0,1,2,3,4,5,6,7]);
  assert.equal(nodes.filter(n=>n.kind===14).length,2);
  const next=n=>nodes[n.edges[0][0]];
  const lanes=zone('Fate').filter(n=>n.kind===17);
  assert.deepEqual(lanes.map(n=>next(n).prize),['trophy','keys','trophy','items','death']);
  assert.ok(lanes.every(n=>next(next(n)).kind===16));
});
test('稀疏座号不随行动顺序改变，死亡回原座位',()=>{
  const {s}=setup();
  assert.equal(nodes[s.players.a.nodeId].slot,2);
  assert.equal(nodes[s.players.b.nodeId].slot,7);
  s.order.reverse();s.players.b.nodeId=4;
  hurtPlayer(s,'b',30,true,mapData);
  assert.equal(nodes[s.players.b.nodeId].slot,7);
});
for(const local of [true,false]){
  test('矿山奖池只由钥匙格累积，跨玩家领取并清零 local='+local,()=>{
    const {s,land,tick}=setup(local);
    land(nodes.findIndex(n=>n.amount===5));
    assert.equal(s.players.a.keys,40);
    assert.equal(s.mineKeys,3);
    tick();
    land(at(14));
    assert.equal(s.players.b.keys,38);
    assert.equal(s.mineKeys,0);
  });
  test('家园只看原始骰点，禁止道具绕过 local='+local,()=>{
    for(const roll of [6,7,8]){
      const {s,deps,tick}=setup(local);
      Object.assign(s.players.a,{nodeId:at(15),items:['swap_portal','rocket_skewer']});
      assert.ok(validateItem(s,'a','swap_portal','b'));
      assert.ok(validateItem(s,'a','rocket_skewer',null));
      s.stepBonus=3;
      assert.ok(applyTurnsCommand(s,'a','roll_dice',{windowId:s.window.id},{...deps,minDice:roll,maxDice:roll}).ok);
      assert.equal(s.remainingSteps,Number(roll>6));
      tick();
      if(roll>6){assert.equal(nodes[s.players.a.nodeId].kind,16);tick();}
      assert.equal(s.players.a.nodeId===at(15),roll===6);
      tick();assert.equal(s.turnSessionId,'b');
    }
  });
  test('特殊星门、命运岛五路、死亡复活与出口再传送 local='+local,()=>{
    for(let lane=0;lane<5;lane++){
      const {s,deps,land,tick}=setup(local);
      s.players.a.hasCactus=true;
      deps.random=()=>(lane+1.5)/6;
      land(at(19));
      assert.equal(nodes[s.players.a.nodeId].lane,lane);
      tick();tick();tick();
      const p=s.players.a;
      assert.equal(p.goblets,Number(lane===0||lane===2));
      assert.equal(p.keys,lane===1?65:lane===4?26:35);
      if(lane===4) assert.equal(s.droppedKeys[0].amount,9);
      assert.equal(p.items.length,lane===3?3:0);
      if(lane===4){
        assert.equal(nodes[p.nodeId].slot,2);assert.equal(p.hp,30);assert.equal(p.hasCactus,false);
        tick();assert.equal(s.turnSessionId,'b');
      }else{
        deps.random=()=>.999;
        tick();tick();tick();
        assert.equal(nodes[s.players.a.nodeId].kind,17);
        assert.equal(s.fateVisits,2);
      }
    }
    const {s,land}=setup(local);
    land(at(19));assert.equal(s.players.a.nodeId,at(15));
  });
}
