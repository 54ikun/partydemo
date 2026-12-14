import { chromium } from 'playwright-core';
import { readFile,writeFile } from 'node:fs/promises';
import { join } from 'node:path';
const map = process.argv[2];
const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL||'msedge',headless:true});
try {
  const page = await browser.newPage();
  await page.route('**/*',async route=>{
    const path = new URL(route.request().url()).pathname;
    if(path==='/')return route.fulfill({contentType:'text/html',body:`<script type="importmap">{"imports":{"three":"/build/three.module.js","three/addons/":"/examples/jsm/"}}</script>`});
    if(path==='/scene.glb')return route.fulfill({body:await readFile(join(map,'scene.glb'))});
    return route.fulfill({contentType:'text/javascript',body:await readFile(new URL('../node_modules/three'+path,import.meta.url))});
  });
  await page.goto('http://art.local/');
  const url=await page.evaluate(async()=>{
    const T=await import('three');
    const { GLTFLoader }=await import('three/addons/loaders/GLTFLoader.js');
    const renderer=new T.WebGLRenderer({antialias:true});
    renderer.setSize(1100,600);
    const scene=new T.Scene(),camera=new T.OrthographicCamera(-84,84,45.82,-45.82,.1,360);
    scene.background=new T.Color(0x98d6ff);
    scene.add(new T.HemisphereLight(0xffffff,0xbbddfa,1.9));
    const sun=new T.DirectionalLight(0xfff2de,2.1);sun.position.set(-20,50,20);scene.add(sun);
    camera.position.set(3,120,116);camera.lookAt(3,1,0);
    scene.add((await new GLTFLoader().loadAsync('/scene.glb')).scene);
    renderer.render(scene,camera);
    const cover=renderer.domElement.toDataURL('image/webp',.94);
    const preview=renderer.domElement.toDataURL('image/jpeg',.94);
    renderer.setSize(1800,1500);
    Object.assign(camera,{left:-73,right:73,top:60.83,bottom:-60.83});
    camera.position.set(4,180,0);camera.up.set(0,0,-1);camera.lookAt(4,0,0);
    camera.updateProjectionMatrix();renderer.render(scene,camera);
    return {cover,preview,top:renderer.domElement.toDataURL('image/jpeg',.95),routes:renderer.domElement.toDataURL('image/png')};
  });
  for(const [name,data] of Object.entries({'astral.webp':url.cover,'preview.jpg':url.preview,'top.jpg':url.top,'routes.png':url.routes})){
    await writeFile(join(map,name),Buffer.from(data.split(',')[1],'base64'));
  }
} finally { await browser.close(); }
