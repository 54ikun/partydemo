import {mkdir,readFile,writeFile,copyFile} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {layout,zones} from './island-layout.mjs';
import {scenery} from './island-scene.mjs';

const dir=process.argv[2], backup=join(dir,'before-nine-islands');
const board=layout(), read=name=>readFile(join(dir,name));
const live=await read('scene.glb');
const liveDoc=JSON.parse(live.subarray(20,20+live.readUInt32LE(12)));
const input=await read('before-nine-islands/scene.glb'), len=input.readUInt32LE(12);
const old=JSON.parse(input.subarray(20,20+len)),bin=input.subarray(len+28);
assert.equal(old.nodes.filter(n=>n.extras?.spaceId!=null).length,178);
function bytes(i){
  const v=old.bufferViews[i];return bin.subarray(v.byteOffset||0,(v.byteOffset||0)+v.byteLength);
}
const images=Object.fromEntries(old.images.map(img=>[img.name,bytes(img.bufferView).toString('base64')]));
const face=n=>n.itemId??n.prize??(n.marker==='start'?'seat'+(n.slot+1):n.amount?'key'+n.amount:n.marker);
const names=Array.from(new Set(board.map(face)));
const browser=await chromium.launch({channel:'msedge',headless:true});
let badges;
try {
  const page=await browser.newPage();
  badges=await page.evaluate(async({names,images})=>{
    const out={};
    for(const name of names){
      if(images[name]){out[name]=images[name];continue}
      const canvas=document.createElement('canvas');canvas.width=canvas.height=192;
      const c=canvas.getContext('2d');
      const seat=name.startsWith('seat'),key=name.startsWith('key')&&name!=='keys';
      const bg=seat?'#147f84':({ice:'#2e49d5',death:'#942345',home:'#308456',fortune:'#b45d12',entry:'#623686',trophy:'#a84d21'})[name]??'#283273';
      for(const [r,color] of [[96,'#182139'],[92,'#ffd375'],[84,bg]]){
        c.fillStyle=color;c.beginPath();c.arc(96,96,r,0,Math.PI*2);c.fill();
      }
      const src=key||name==='keys'?'gem':({ice:'warp',exit:'warp',items:'star_pouch',fortune:'star_pouch'})[name];
      if(src){
        const img=new Image();img.src='data:image/png;base64,'+images[src];await img.decode();
        c.drawImage(img,6,6,180,180);
      }
      const label=seat?name.slice(4):key?'+'+name.slice(3):({star:'★',home:'7+',entry:'▼',ice:'?',exit:'➜',death:'-30',trophy:'🏆',fortune:'奖池',items:'×3',keys:'+30'})[name];
      if(!label)throw Error(name);
      c.font='900 '+(src?63:seat?126:label.length>1?80:109)+'px "Segoe UI Emoji", "Microsoft YaHei", sans-serif';
      c.textAlign='center';c.textBaseline='middle';c.lineWidth=10;c.strokeStyle='#182139';c.fillStyle='#fff6d4';
      const y=src?136:96;c.strokeText(label,96,y,152);c.fillText(label,96,y,152);
      out[name]=canvas.toDataURL().split(',')[1];
    }return out;
  },{names,images});
}finally{await browser.close()}
const d={asset:{version:'2.0',generator:'Astral Isles v3'},scene:0,scenes:[{nodes:[]}],nodes:[],meshes:[],materials:[old.materials[0]],images:[],textures:[],accessors:[],bufferViews:[],extensionsUsed:['KHR_materials_unlit']};
const chunks=[];let offset=0;
function add(bytes){
  const i=d.bufferViews.push({buffer:0,byteLength:bytes.length,byteOffset:offset})-1;
  chunks.push(bytes);offset+=bytes.length;
  const pad=(4-offset%4)%4;chunks.push(Buffer.alloc(pad));offset+=pad;return i;
}
function push(node){d.scenes[0].nodes.push(d.nodes.length);d.nodes.push(node)}
function attr(array,stride=3){
  const min=Array(stride).fill(Infinity),max=min.map(()=>-Infinity);
  const data=new Float32Array(array);
  data.forEach((v,i)=>{const k=i%stride;min[k]=Math.min(v,min[k]);max[k]=Math.max(v,max[k])});
  return d.accessors.push({bufferView:add(Buffer.from(data.buffer)),componentType:5126,count:data.length/stride,type:'VEC'+stride,min,max})-1;
}
const facePos=[],uv=[];
for(let i=0;i<40;i++)for(const j of [-1,i+1,i]){
  const a=j*Math.PI/20,x=j<0?0:Math.cos(a),z=j<0?0:Math.sin(a);
  facePos.push(x*1.28,.008,z*1.28);uv.push(.5+.49*x,.5+.49*z);
}
const cap={POSITION:attr(facePos),TEXCOORD_0:attr(uv,2)};
const meshes={};
for(const [name,data] of Object.entries(badges)){
  const image=d.images.push({name,mimeType:'image/png',bufferView:add(Buffer.from(data,'base64'))})-1;
  const index=d.textures.push({source:image})-1;
  const material=d.materials.push({name:'Badge_'+name,extensions:{KHR_materials_unlit:{}},pbrMetallicRoughness:{baseColorTexture:{index},metallicFactor:0}})-1;
  meshes[name]=d.meshes.push({name:'Badge_'+name,primitives:[{attributes:cap,material}]})-1;
}
let stone;
scenery(board,(name,parts)=>{
  const pos=[],normal=[],colors=[];
  for(const [g,color] of parts){
    for(const v of g.attributes.position.array)pos.push(v);
    for(const v of g.attributes.normal.array)normal.push(v);
    for(let i=0;i<g.attributes.position.count;i++)colors.push(color.r,color.g,color.b);
  }
  const attributes={POSITION:attr(pos),NORMAL:attr(normal),COLOR_0:attr(colors)};
  const mesh=d.meshes.push({name,primitives:[{attributes,material:0}]})-1;
  if(name==='Space')stone=mesh;else push({name,mesh});
});
const previous={Meridian:[0,2.27,0],Harvest:[-18,3.27,-15.5],Frost:[18,4.27,-15.5],Sakura:[-18,.27,15.5],Beacon:[18,.97,15.5]};
for(const obj of old.nodes){
  const zone=obj.name.split('_')[0];
  if(!/^(Aerostat_\d|Cirrus)$/.test(obj.name) && (!previous[zone]||!/^\w+_(basalt|inlaid_track|pavilion|gardens|mill|lighthouse|palace|compass|orrery)$/.test(obj.name)))continue;
  const m=structuredClone(old.meshes[obj.mesh]);
  for(const p of m.primitives)for(const [key,i] of Object.entries(p.attributes)){
    const original=old.accessors[i];
    p.attributes[key]=d.accessors.push({...original,bufferView:add(bytes(original.bufferView))})-1;
  }
  const mesh=d.meshes.push(m)-1;
  if(zone==='Cirrus'){
    push({name:obj.name,mesh,scale:[2.42,1.65,2.44],translation:[0,-3,0]});
  }else if(zone==='Aerostat'){
    const i=Number(obj.name.at(-1));
    const loc=[[-19,0,-43],[20,-2,41],[-60,0,18],[60,0,-21]][i];
    const a=d.accessors[m.primitives[0].attributes.POSITION];
    push({name:obj.name,mesh,scale:[1.65,1.65,1.65],translation:loc.map((v,k)=>v-(a.min[k]+a.max[k])*.825)});
  }else{
    const ground=obj.name.endsWith('_basalt'), track=obj.name.endsWith('_track');
    const s=(zone==='Meridian'?(ground?2.05:track?2.067:1.91):(ground?1.75:track?1.77:1.55));
    push({name:obj.name,mesh,scale:[s,s,s],translation:zones[zone].map((v,i)=>v-s*previous[zone][i]+(i===1?s*.27-.31:0))});
  }
}
for(const n of board){
  const {nodeIndex:spaceId,marker,zone,itemId,slot,amount,prize,lane}=n;
  push({name:n.name,mesh:stone,translation:n.position,children:[d.nodes.length+1],extras:{
    source:'MainScene/',guid:n.transformGuid,spaceId,zone,marker,boardType:n.type,itemId,slot,amount,prize,lane}});
  d.nodes.push({name:'Face_'+spaceId,mesh:meshes[face(n)]});
}
d.buffers=[{byteLength:offset}];
const json=Buffer.from(JSON.stringify(d));
const header=Buffer.alloc(28+Math.ceil(json.length/4)*4,32);input.copy(header,0,0,20);
header.writeUInt32LE(header.length+offset,8);header.writeUInt32LE(header.length-28,12);json.copy(header,20);
header.writeUInt32LE(offset,header.length-8);header.writeUInt32LE(0x004e4942,header.length-4);
assert.deepEqual(JSON.parse(await read('board.json')),JSON.parse(JSON.stringify(board)));
if(liveDoc.asset.generator!=='Astral Isles v3'){
  assert.equal(liveDoc.asset.generator,'Astral Isles v2');
  const copy=join(dir,'before-detail-pass');
  await mkdir(copy,{recursive:true});
  for(const file of ['scene.glb','board.json','AstralIsles.blend','astral.webp','使用说明.md','preview.jpg','top.jpg','routes.png'])
    await copyFile(join(dir,file),join(copy,file),1);
}
await writeFile(join(dir,'scene.glb'),Buffer.concat([header,...chunks]));
console.log(board.length,offset,d.images.length);
