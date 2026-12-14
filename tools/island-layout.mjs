import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const TAU=Math.PI*2;
const guid=value=>createHash('sha256').update('astral-isles-v2:'+value).digest('hex').slice(0,32)
  .replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/,'$1-$2-$3-$4-$5');
const kinds={fork:0,start:1,plus:2,gem:4,minus:6,item:7,star:9,warp:12,spring:13,
  fortune:14,home:15,exit:16,entry:17,prize:18,ice:19};
export const zones={
  Meridian:[0,2,0], Sakura:[-40,1,34], Harvest:[-40,3,-34], Beacon:[40,2,34], Frost:[40,4,-34],
  Dock:[0,2,45], Home:[0,3,-44], Fate:[52,3,0], Mine:[-50,2,0],
};

export function layout() {
  const nodes=[];
  function add(zone,position,marker,extra={}) {
    const nodeIndex=nodes.length;
    const name=zone+'_'+String(nodeIndex).padStart(3,'0')+'_'+marker;
    const node={nodeIndex,name,zone,marker,type:kinds[marker],guid:guid(name),transformGuid:guid('obj'+name),
      position:position.map(x=>+x.toFixed(4)),next:[],connections:[],...extra};
    nodes.push(node);
    return node;
  }
  function link(a,b) {
    a.next.push(b.guid);
    for(const [src,dest,dir] of [[a,b,1],[b,a,2]]) src.connections.push({
      transition:0,connection_type:dir,nodeGUID:{serializedGuid:dest.guid},disabledOnStart:false});
  }
  const items=['health_kit','key_magnet','boxing_glove','star_pouch','rocket_skewer','swap_portal',
    'spring_boots','wrecking_ball','cactus_disguise','giga_laser','nuke_barrel'];
  function ring(zone,count,r,marker) {
    const [x,y,z]=zones[zone];
    const list=Array.from({length:count},(_,i)=>{
      const a=TAU*i/count;
      const kind=marker(i);
      const [key,extra]=Array.isArray(kind)?kind:[kind,{}];
      return add(zone,[x+r*Math.cos(a),y,z+r*Math.sin(a)],key,extra);
    });
    list.forEach((n,i)=>link(n,list[(i+1)%count]));
    return list;
  }
  const main=ring('Meridian',28,21,i=>[
    'star','gem','minus','plus','warp','gem','spring','gem','plus','minus','gem','warp','gem','fortune',
    'star','minus','gem','plus','warp','gem','spring','star','gem','minus','gem','warp','plus','gem'][i]);
  const item=itemId=>['item',{itemId}];
  for(const zone of ['Sakura','Beacon','Harvest','Frost']) {
    const outer=ring(zone,18,13.8,i=>{
      if(zone==='Sakura')return i%3===1?item('health_kit'):i===12?'spring':'plus';
      if(zone==='Harvest')return ['gem',{amount:1+(i*3)%5}];
      if(zone==='Beacon')return item(items[i%items.length]);
      return ['ice','warp','minus','ice','spring','warp','star','ice','gem'][i%9];
    });
    const [x,,z]=zones[zone], a=Math.atan2(z,x);
    const at=(circle,angle,delta)=>circle[(Math.round(angle/TAU*circle.length)+circle.length+delta)%circle.length];
    for(const side of [-1,1]){
      const innerNode=at(main,a,side), outerNode=at(outer,a+Math.PI,-side);
      const [start,end]=side<0?[innerNode,outerNode]:[outerNode,innerNode];
      let prev=start;
      for(let i=1;i<=3;i++){
        const point=start.position.map((v,k)=>v+(end.position[k]-v)*i/4);
        const special=zone==='Harvest'&&side===1&&i===2;
        const node=add('Skyway',point,special?'fortune':i===2?'warp':i===1?'gem':'plus');
        link(prev,node);prev=node;
      }
      link(prev,end);
    }
  }
  let approach=main[7];
  for(const z of [25.8,30.6,35.4,40.2,45]){
    const n=add('Dock',[0,2,z],z===30.6?'plus':z===35.4?'warp':z===40.2?'item':'gem',z===40.2?{itemId:'key_magnet'}:{});
    link(n,approach);approach=n;
  }
  for(let slot=0;slot<8;slot++){
    const a=-.8+slot*(Math.PI+1.6)/7;
    const start=add('Dock',[7.4*Math.cos(a),2,45+7.4*Math.sin(a)],'start',{slot});
    link(start,approach);
  }
  const wait=add('Home',[0,3,-41],'home');
  link(wait,add('Home',[0,3,-48],'exit'));
  ['trophy','keys','trophy','items','death'].forEach((prize,lane)=>{
    const x=52+(lane-2)*5.6;
    const start=add('Fate',[x,3,-5.6],'entry',{lane});
    const effect=add('Fate',[x,3,0],'prize',{lane,prize});
    link(start,effect);link(effect,add('Fate',[x,3,5.6],'exit',{lane}));
  });
  for(const n of nodes){
    assert.ok(n.type!==undefined);
    for (const b of nodes.slice(0,n.nodeIndex)){
      const gap=Math.hypot(n.position[0]-b.position[0],n.position[2]-b.position[2]);
      assert.ok(gap>=4.5,n.name+' / '+b.name+' : '+gap);
    }
  }
  return nodes;
}
