// node tools/export-astral.mjs <outputs>   (authoring only, never writes the game tree)
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';

const root=process.argv[2];
const map=join(root,'AstralIsles'), items=join(root,'AstralItems');
const basic=process.argv.includes('--basic');
const layout=basic ? {} : {
  boxing_glove:[6,48],health_kit:[16,67],wrecking_ball:[23,92],rocket_skewer:[38,113],
  swap_portal:[62,102],cactus_disguise:[34,86],giga_laser:[169],nuke_barrel:[176],
  key_magnet:[29,55],star_pouch:[74,125],spring_boots:[8,109],
  warp:[14,32,43,79,97,121,137,150],spring:[19,58,82,106,130],
};
const src=await readFile(join(map,'scene.glb'));
const size=src.readUInt32LE(12), doc=JSON.parse(src.toString('utf8',20,20+size));
const board=JSON.parse(await readFile(join(map,'board.json'),'utf8'));
assert.equal(board.length,178);
assert.equal(doc.images?.length??0,basic?13:0,'Unexpected map version; refusing to overlay twice');
if (basic) for(const id of ['gem','minus','plus']) layout[id]=board.filter(n=>n.marker===id).map(n=>n.nodeIndex);
const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||'msedge',headless:true});
let files;
try {
  const page=await browser.newPage();
  await page.route('**/*',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/')return route.fulfill({contentType:'text/html',body:`<script type="importmap">{"imports":{"three":"/build/three.module.js","three/addons/":"/examples/jsm/"}}</script>`});
    const url=new URL(path==='/art.js'?'./astral-art.mjs':'../node_modules/three'+path,import.meta.url);
    await route.fulfill({contentType:'text/javascript',body:await readFile(url)});
  });
  await page.goto('http://art.local/');
  files=await page.evaluate(async ids=>(await import('/art.js')).render(ids),Object.keys(layout));
} finally {await browser.close()}

const chunks=[src.subarray(28+size)];let offset=chunks[0].length;
function addBin(data) {
  const bytes=Buffer.from(data.buffer,data.byteOffset,data.byteLength);
  const view=doc.bufferViews.push({buffer:0,byteOffset:offset,byteLength:bytes.length})-1;
  const pad=Buffer.alloc((4-bytes.length%4)%4);chunks.push(bytes,pad);offset+=bytes.length+pad.length;
  return view;
}
// A separate flat cap keeps the original stone rim, tile transform and GUID intact.
const pos=[],uv=[];
for(let i=0;i<40;i++)for(const n of [-1,i+1,i]){
  const a=n*Math.PI/20,x=n<0?0:Math.cos(a),z=n<0?0:Math.sin(a);
  pos.push(x*.64,.061,z*.64);uv.push(.5+x*.49,.5+z*.49);
}
const attributes={
  POSITION:doc.accessors.push({bufferView:addBin(new Float32Array(pos)),type:'VEC3',componentType:5126,count:120,min:[-.64,.061,-.64],max:[.64,.061,.64]})-1,
  TEXCOORD_0:doc.accessors.push({bufferView:addBin(new Float32Array(uv)),type:'VEC2',componentType:5126,count:120})-1,
};
doc.images??=[];doc.textures??=[];
doc.extensionsUsed=[...new Set([...(doc.extensionsUsed??[]),'KHR_materials_unlit'])];
for(const [id,spaces] of Object.entries(layout)) {
  const image=doc.images.push({name:id,mimeType:'image/png',bufferView:addBin(Buffer.from(files[id+'.tile.png'],'base64'))})-1;
  const texture=doc.textures.push({source:image})-1;
  const material=doc.materials.push({name:'Badge_'+id,extensions:{KHR_materials_unlit:{}},pbrMetallicRoughness:{baseColorTexture:{index:texture},metallicFactor:0}})-1;
  const mesh=doc.meshes.push({name:'Badge_'+id,primitives:[{attributes,material}]})-1;
  for(const index of spaces){
    const n=board[index], tile=doc.nodes.find(o=>o.extras?.guid===n.transformGuid);
    assert.equal(n.marker,basic?id:'gem');assert.equal(tile.extras.spaceId,index);
    (tile.children??=[]).push(doc.nodes.push({name:`Face_${index}_${id}`,mesh})-1);
    if (basic) continue;
    const type=id==='warp'?12:id==='spring'?13:7;
    const marker=type===7?'item':id;
    Object.assign(n,{marker,type,...(marker==='item'?{itemId:id}:{})});
    n.properties.baseNodeType.int=type;
    n.properties.baseNodeType.float=new Float32Array(new Int32Array([type]).buffer)[0];
    n.properties.ConsumeStepOnPass=true;
    Object.assign(tile.extras,{marker,boardType:type,...(marker==='item'?{itemId:id}:{})});
  }
}
doc.buffers[0].byteLength=offset;
const json=Buffer.from(JSON.stringify(doc));
const header=Buffer.alloc(28+Math.ceil(json.length/4)*4,32);src.copy(header,0,0,20);
header.writeUInt32LE(header.length+offset,8);header.writeUInt32LE(header.length-28,12);json.copy(header,20);
header.writeUInt32LE(offset,header.length-8);header.writeUInt32LE(0x004e4942,header.length-4);
const backup=join(map,basic?'before-basic-icons':'before-special-tiles');
await mkdir(backup);
for(const file of ['scene.glb','board.json','AstralIsles.blend','使用说明.md'])await copyFile(join(map,file),join(backup,file));
if (basic) {
  await copyFile(join(map,'astral.webp'),join(backup,'astral.webp'));
  for (const [name,data] of Object.entries(files)) {
    await writeFile(join(items,name==='sheet.png'?'basic-sheet.png':name),Buffer.from(data,'base64'));
  }
  await copyFile(new URL('./astral-art.mjs',import.meta.url),join(items,'basic-art.mjs'));
  await writeFile(join(map,'scene.glb'),Buffer.concat([header,...chunks]));
  await writeFile(join(map,'使用说明.md'),'\n普通格面：gem 蓝底金钥匙，minus 红色裂心，plus 绿色治疗心。原始路网不变。\n',{flag:'a'});
  console.log('Basic tiles:',Object.values(layout).flat().length);
  process.exit(0);
}
await mkdir(items,{recursive:true});
for(const [file,base64] of Object.entries(files))await writeFile(join(items,file),Buffer.from(base64,'base64'));
await copyFile(new URL('./astral-art.mjs',import.meta.url),join(items,'astral-art.mjs'));
await writeFile(join(items,'layout.json'),JSON.stringify(layout,null,2));
await writeFile(join(map,'scene.glb'),Buffer.concat([header,...chunks]));
await writeFile(join(map,'board.json'),JSON.stringify(board,null,2)+'\n');
await writeFile(join(map,'使用说明.md'),'\n## 特殊格版本\n按 marker 判定：item 格领取 itemId；warp 仅在掷骰终点随机传送；spring 恢复 6 生命及 5 钥匙。name 保留旧节点名供定位。场景已内嵌贴图，布局和模型位于相邻的 AstralItems。原件位于 before-special-tiles。\n',{flag:'a'});
console.log(items, Object.keys(files).length, 'files;',Object.values(layout).flat().length,'tiles');
