import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { AnimationMixer } from 'three';
import mapData from '../src/domain/maps/astral.json' with { type:'json' };
import { ITEM_RULES, useItem, cacheNode, collectNearby } from '../src/domain/board-items.mjs';
import { advanceTurns, applyTurnsCommand, createBoardTurns } from '../src/domain/board-turns.mjs';
import { pickChest } from '../src/domain/board-rules.mjs';

function setup(local=false, c2=!local) {
  const deps={mapData,now:()=>100,random:()=>.25,minDice:2,maxDice:2};
  const state=createBoardTurns({...deps,map:'astral',local,c2,generation:1,players:[{sessionId:'a',slot:0},{sessionId:'b',slot:1}]});
  return {state,deps,p:state.players.a,other:state.players.b};
}
function land({state,deps,p},at) {
  p.nodeId=at;
  Object.assign(state,{phase:'moving',stage:'arrived',nextStepAt:0,remainingSteps:0,window:null,trace:[at]});
  assert.ok(advanceTurns(state,deps));
  assert.equal(state.phase,'landing_pending');
  return state.players.a;
}
test('特殊格布局、道具格贴图与运行时模型动画一一对应', async()=>{
  const dir=new URL('../public/assets/',import.meta.url);
  const bytes=readFileSync(new URL('maps/astral.glb',dir));
  const size=bytes.readUInt32LE(12), doc=JSON.parse(bytes.subarray(20,20+size));
  const faces = {2:'plus',4:'gem',6:'minus'};
  for(const [i,n] of mapData.nodes.entries()) if(faces[n.kind]) {
    const tile=doc.nodes.find(o=>o.extras?.spaceId===i);
    assert.equal(doc.meshes[doc.nodes[tile.children[0]].mesh].name,'Badge_'+(n.amount?'key'+n.amount:faces[n.kind]));
  }
  assert.deepEqual([7,12,13].map(k=>mapData.nodes.filter(n=>n.kind===k).length),[25,16,5]);
  const ids=new Set();
  for(const [i,n] of mapData.nodes.entries()) {
    if(![7,12,13].includes(n.kind))continue;
    const tile=doc.nodes.find(o=>o.extras?.spaceId===i);
    const mesh=doc.meshes[doc.nodes[tile.children[0]].mesh];
    const mat=doc.materials[mesh.primitives[0].material];
    const image=doc.images[doc.textures[mat.pbrMetallicRoughness.baseColorTexture.index].source];
    assert.equal(image.name,n.itemId??(n.kind===12?'warp':'spring'));
    if(n.itemId)ids.add(n.itemId);
  }
  assert.deepEqual(ids,new Set(Object.keys(ITEM_RULES)));
  for (const id of ids) {
    const b=readFileSync(new URL(`items/${id}.glb`,dir));
    const icon=readFileSync(new URL(`items/${id}.png`,dir));
    assert.equal(icon.toString('ascii',1,4),'PNG');
    const {scene,animations}=await new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),'');
    assert.equal(animations[0].name,`Use_${id}`);
    const mixer=new AnimationMixer(scene);mixer.clipAction(animations[0]).play();
    const part=scene.getObjectByName('Mechanism');mixer.setTime(.05);part.updateMatrix();const before=part.matrix.clone();
    mixer.setTime(.48);part.updateMatrix();assert.ok(!part.matrix.equals(before),id);
  }
});
test('最近拾取按三维距离，无重复入账，离开再回到原格可拾回',()=>{
  const {state,p,other}=setup();
  const map={nodes:[[0,0,0],[2,0,0],[1,0,0],[0,4,0]].map(position=>({position}))};
  state.players.c={...other,nodeId:2};state.order.push('c');
  p.nodeId=0;other.nodeId=1;
  state.droppedKeys=[{nodeId:0,ownerId:'a',amount:6}];
  collectNearby(state,map,'b');collectNearby(state,map,'b');
  assert.equal(state.players.c.keys,41);assert.equal(other.keys,35);assert.equal(state.droppedKeys.length,0);
  state.players.c.nodeId=other.nodeId=3;
  state.droppedKeys=[{nodeId:0,ownerId:'a',amount:5}];
  collectNearby(state,map);assert.equal(p.keys,35);
  p.nodeId=1;collectNearby(state,map,'a');assert.equal(p.keys,35);
  p.nodeId=0;collectNearby(state,map,'a');assert.equal(p.keys,40);
});
test('正式对局：掉落处附近的玩家不必等到掷骰才可拾取',()=>{
  for(const local of [true,false]){
    const {state,p,other,deps}=setup(local);
    state.c4=!local;
    p.items=['wrecking_ball'];p.nodeId=29;other.nodeId=28;
    useItem(state,'a','wrecking_ball','b',deps);
    assert.equal(state.lastPickup.playerId,'a');
    assert.equal(p.keys+other.keys,70);
    assert.equal(state.droppedKeys.length,0);
  }
});
test('预选仅限本回合，不能切换到自己、延长时限或提前消耗道具',()=>{
  const {state,deps,p}=setup();p.items=['key_magnet','key_magnet'];
  const {id:windowId,deadline}=state.window;
  const send=(id,itemId,targetId)=>applyTurnsCommand(state,id,'preview_item',{windowId,itemId,targetId},deps);
  assert.equal(send('b','key_magnet','a').ok,false);
  assert.equal(send('a','key_magnet','a').ok,false);
  assert.equal(send('a','key_magnet','b').ok,true);
  assert.equal(state.itemPreview.targetId,'b');
  assert.equal(state.window.deadline,deadline);assert.equal(p.items.length,2);
  assert.equal(send('a',null,null).ok,true);assert.equal(state.itemPreview,null);
  send('a','key_magnet','b');
  assert.ok(applyTurnsCommand(state,'a','use_item',{windowId,itemId:'key_magnet',targetId:'b'},deps).ok);
  assert.equal(state.itemPreview,null);assert.equal(state.players.a.items.length,1);
  assert.equal(send('a','key_magnet','b').ok,false);
});
test('只在终点传送一次，不拾取目的地、不触发连锁，路过照常扣步',()=>{
  const results=[];
  for(const local of [true,false]) {
    const run=setup(local), {state,deps,p}=run;
    state.weaponCacheNodeId=-1;
    let draws=0;deps.random=()=>{draws++;return .321};
    const dest=land(run,4);
    assert.notEqual(dest.nodeId,4);assert.equal(dest.keys,35);assert.equal(dest.hp,30);
    assert.equal(state.lastLanding.origin,4);assert.deepEqual(state.trace,[4]);
    assert.equal(advanceTurns(state,deps),false);assert.equal(draws,1);results.push(dest.nodeId);
    const pass=setup(local);pass.p.nodeId=3;
    Object.assign(pass.state,{phase:'moving',stage:'depart',window:null,remainingSteps:2,nextStepAt:0});
    advanceTurns(pass.state,pass.deps);assert.equal(pass.state.players.a.nodeId,4);assert.equal(pass.state.remainingSteps,1);
  }
  assert.equal(results[0],results[1]);
});
test('定向道具与双重补给只结算一次，受限模式不发放，随机宝箱与补给不遮盖特殊格',()=>{
  for (const [i,n] of mapData.nodes.entries()) if(n.kind===7) {
    for (const local of [true,false]) assert.deepEqual(land(setup(local),i).items,[n.itemId]);
  }
  assert.deepEqual(land(setup(false,false),29).items,[]);
  const r=setup();r.p.hp=28;const p=land(r,6);assert.equal(p.hp,30);assert.equal(p.keys,40);
  for(let i=0;i<50;i++) {
    const rng=()=>i/50;
    for(const index of [pickChest(mapData.nodes,[i],-1,rng),cacheNode(mapData.nodes,-1,rng)])assert.ok(![7,12,13].includes(mapData.nodes[index].kind));
  }
});
test('磁力夹不透支也不能穿盾，钱袋与弹簧靴更新权威状态，靴子只生效一次',()=>{
  for(const shield of [true,false]) {
    const {state,deps,p,other}=setup();p.items=['key_magnet'];other.keys=4;other.hasCactus=shield;
    useItem(state,'a','key_magnet','b',deps);assert.equal(other.keys,shield?4:0);
    assert.equal(p.keys,shield?35:39);assert.equal(other.hasCactus,false);
  }
  const bag=setup();bag.p.items=['star_pouch'];useItem(bag.state,'a','star_pouch',null,bag.deps);assert.equal(bag.p.keys,47);
  const {state,deps,p}=setup();p.items=['spring_boots'];
  const cmd=(type,data={})=>applyTurnsCommand(state,'a',type,{windowId:state.window.id,...data},deps);
  assert.ok(cmd('use_item',{itemId:'spring_boots',targetId:null}).ok);
  assert.ok(cmd('roll_dice').ok);assert.equal(state.diceValue,2);assert.equal(state.remainingSteps,5);assert.equal(state.stepBonus,0);
});
