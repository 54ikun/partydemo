// Run inside the offline art exporter. The same meshes produce the inventory and board art.
import * as T from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const gold = 0xffb329, ivory = 0xfff6da, dark = 0x243457, red = 0xef3247, mint = 0x26d79d;
const cyan = 0x43e4ff, purple = 0x803cff, blue = 0x167de5, pink = 0xff4993;
const pi = Math.PI;
function sculpt(id) {
  const body = new T.Group(), part = new T.Group();
  body.name = 'Charm'; part.name = 'Mechanism'; body.add(part);
  const mats = new Map();
  function mesh(geo, color, x, y, z, parent = body) {
    if (!mats.has(color)) mats.set(color, new T.MeshStandardMaterial({ color, roughness: .44, metalness: .08 }));
    const obj = new T.Mesh(geo, mats.get(color));
    parent.add(obj); obj.position.set(x,y,z); return obj;
  }
  function box(c,x,y,z,w,h,d,p) { return mesh(new RoundedBoxGeometry(w,h,d,1,Math.min(w,h,d)*.23),c,x,y,z,p); }
  function ball(c,x,y,z,w,h=w,d=w,p) {
    const obj=mesh(new T.SphereGeometry(1,16,12),c,x,y,z,p); obj.scale.set(w,h,d); return obj;
  }
  function tube(c,x,y,z,r,h,b=r,p) { return mesh(new T.CylinderGeometry(r,b,h,20),c,x,y,z,p); }
  function ring(c,x,y,z,r,t,p,arc=pi*2) { return mesh(new T.TorusGeometry(r,t,8,32,arc),c,x,y,z,p); }
  function star(c,x,y,z,r,p) {
    const s = new T.Shape();
    for(let i=0;i<10;i++) {
      const a=i*pi/5, l=i%2?r*.51:r;
      s[i?'lineTo':'moveTo'](l*Math.sin(a),l*Math.cos(a));
    }
    s.closePath();
    return mesh(new T.ExtrudeGeometry(s,{depth:.05,bevelSize:.018,bevelThickness:.018,bevelSegments:1}),c,x,y,z,p);
  }
  if(id==='gem') {
    ring(0xe57618,0,.38,-.05,.306,.132);
    ring(0xffcd32,0,.4,.015,.304,.113);
    box(gold,0,-.301,0,.208,.96,.219);
    for(const y of [-.42,-.686])box(0xffba15,.195,y,0,.36,.164,.204);
    box(0xfff68a,-.036,-.31,.11,.041,.756,.018);
    star(ivory,-.253,.59,.142,.111);
  } else if(id==='plus'||id==='minus') {
    const shape=new T.Shape();
    shape.moveTo(0,-.62);
    shape.bezierCurveTo(-.16,-.49,-.77,-.09,-.71,.3);
    shape.bezierCurveTo(-.66,.68,-.2,.76,0,.45);
    shape.bezierCurveTo(.2,.76,.66,.68,.71,.3);
    shape.bezierCurveTo(.77,-.09,.16,-.49,0,-.62);
    mesh(new T.ExtrudeGeometry(shape,{depth:.08,bevelSize:.065,bevelThickness:.08,bevelSegments:3}),id==='plus'?mint:red,0,0,0);
    ball(0xffede5,-.4,.41,.164,.118,.062,.027).rotation.z=.55;
    if(id==='plus'){
      box(ivory,0,.035,.21,.68,.19,.087);box(ivory,0,.035,.21,.19,.68,.087);
    }else{
      const crack=new T.Shape();
      const pts=[[.03,.5],[-.24,.075],[-.036,.056],[-.108,-.48],[.23,.117],[.018,.13],[.145,.53]];
      pts.forEach(([x,y],i)=>crack[i?'lineTo':'moveTo'](x,y));
      mesh(new T.ShapeGeometry(crack),0x53162a,0,0,.18).material.side=T.DoubleSide;
    }
  } else if(id==='boxing_glove') {
    box(dark,0,-.42,0,.72,.33,.61);box(0xb41743,0,-.44,0,.76,.25,.64);
    star(gold,0,-.44,.33,.12); ball(red,0,.17,0,.55,.54,.46,part);
    ball(0xfa475b,-.4,0,.27,.22,.28,.21,part);ball(0xff9d9b,.23,.43,.35,.14,.07,.04,part);
  } else if(id==='health_kit') {
    box(red,0,-.07,0,1.32,.93,.53);box(0xad1a47,0,-.07,0,1.35,.09,.55);
    box(ivory,0,.58,0,.65,.11,.16,part);
    for(const x of [-.26,.26]){box(ivory,x,.47,0,.12,.25,.15,part);box(gold,x*1.8,.27,.26,.15,.18,.09)}
    box(ivory,0,-.08,.3,.61,.19,.08);box(ivory,0,-.08,.3,.19,.61,.08);
  } else if(id==='wrecking_ball') {
    ball(0x3e517a,0,-.14,0,.54); ring(gold,0,-.14,0,.531,.037).rotation.x=pi/2;
    for(let i=0;i<8;i++)ball(0xffd356,.54*Math.sin(i*pi/4),-.14,.54*Math.cos(i*pi/4),.062);
    tube(dark,0,.38,0,.16,.16,.22);ring(gold,0,.59,0,.17,.065,part);star(ivory,0,.03,.52,.125);
  } else if(id==='rocket_skewer') {
    ball(ivory,0,.07,0,.34,.62,.34);tube(red,0,.62,0,.04,.46,.31);
    tube(dark,0,-.43,0,.27,.18,.3);ring(gold,0,.13,.32,.15,.05);ball(blue,0,.13,.34,.146,.15,.065);
    for(const side of [-1,1])box(red,.34*side,-.32,0,.21,.54,.17).rotation.z=.5*side;
    tube(0xff762e,0,-.7,0,.22,.43,.03,part);ball(gold,0,-.57,.09,.12,.22,.11,part);
  } else if(id==='swap_portal'||id==='warp') {
    ring(id==='warp'?cyan:gold,0,0,0,.54,.093);ring(purple,0,0,0,.38,.089,part,pi*1.62);
    ring(id==='warp'?ivory:cyan,0,0,.015,.202,.065,part,pi*1.52).rotation.z=pi;
    for(const side of [-1,1])star(ivory,.44*side,.31*side,.09,.13,part);
  } else if(id==='cactus_disguise') {
    box(mint,0,.05,0,.52,1.13,.51);ball(mint,0,.54,0,.26);
    for(const side of [-1,1]) {
      const y=side*.13;box(0x1ab581,side*.36,y-.13,0,.53,.25,.26,part);box(mint,side*.52,y,0,.24,.49,.26,part);
      ball(dark,side*.095,.23,.26,.043);
    }
    tube(0xdf6134,0,-.53,0,.35,.39,.26);tube(gold,0,-.39,0,.4,.12);star(pink,-.12,.72,.16,.17,part);
  } else if(id==='giga_laser') {
    // Stylized solar prism with orbiting gold bands.
    mesh(new T.OctahedronGeometry(.56),pink,0,0,0).scale.y=1.38;
    for(const side of [-1,1])ring(gold,0,0,0,.61,.054,part).rotation.x=pi/2+side*.53;
    star(ivory,0,0,.55,.19);ball(cyan,.61,0,0,.11,.11,.11,part);
  } else if(id==='nuke_barrel') {
    tube(0x7adc33,0,0,0,.46,1.1);for(const y of [-.51,-.26,.26,.51])tube(dark,0,y,0,.5,.088);
    box(gold,0,0,.456,.4,.4,.04).rotation.z=pi/4;box(dark,0,.05,.49,.074,.21,.04);ball(dark,0,-.114,.5,.05);
    for(let i=0;i<3;i++)ball(0xcfff42,(i-1)*.23,.65+(i%2)*.16,0,.12,.12,.12,part);
  } else if(id==='key_magnet') {
    ring(red,0,.02,0,.42,.159,body,pi).rotation.z=pi;
    for(const x of [-.42,.42]){box(red,x,.22,0,.318,.44,.31);box(ivory,x,.505,0,.33,.22,.33);}
    ring(gold,0,.43,0,.11,.052,part);box(gold,0,.15,0,.082,.38,.09,part);box(gold,.06,.02,0,.2,.085,.09,part);
  } else if(id==='star_pouch') {
    ball(0xf88323,0,-.13,0,.56,.5,.45);tube(gold,0,.49,0,.36,.35,.14,part);
    tube(0xbd364c,0,.298,0,.27,.13);star(ivory,0,-.14,.45,.27);ball(red,.24,.3,.15,.113);
  } else if(id==='spring_boots') {
    box(blue,-.16,.28,0,.62,.64,.56);box(blue,.05,.02,0,1.07,.39,.57);
    box(0xff7433,-.16,.58,0,.72,.17,.64);box(ivory,.05,-.13,0,1.13,.13,.63);
    star(gold,-.18,.25,.31,.16);box(dark,.05,-.61,0,1.1,.113,.58,part);
    for(let i=0;i<3;i++)ring(gold,.05,-.27-.12*i,0,.253,.05,part).rotation.x=pi/2+.11;
  } else if(id==='spring') {
    mesh(new T.OctahedronGeometry(.57),cyan,0,0,0).scale.y=1.25;
    box(ivory,0,0,.55,.55,.17,.09,part);box(ivory,0,0,.55,.17,.55,.09,part);
    ring(mint,0,-.4,0,.59,.069).rotation.x=1.29;
  } else throw new Error(id);
  return body;
}

function action(id) {
  const keys = {
    boxing_glove: [0,-.23,.33,.12,0], health_kit: [0,.11,.03,.21,0], wrecking_ball: [0,.16,.02,.22,0],
    rocket_skewer: [0,-.28,.08,-.34,0], cactus_disguise: [0,.26,-.11,.2,0], nuke_barrel: [0,.22,.4,.65,0],
    key_magnet: [0,.32,.12,-.2,0], star_pouch: [0,.15,.02,.3,0], spring_boots: [0,.25,-.16,.15,0],
  };
  const tracks = [], times=[0,.22,.48,.76,1];
  if(keys[id]) tracks.push(new T.VectorKeyframeTrack('Mechanism.position',times,keys[id].flatMap(y=>[0,y,0])));
  else tracks.push(new T.QuaternionKeyframeTrack('Mechanism.quaternion',times,times.flatMap(t=>[0,0,Math.sin(pi*t),Math.cos(pi*t)])));
  tracks.push(new T.VectorKeyframeTrack('Charm.scale',times,[.25,1.14,1,1.06,.08].flatMap(s=>[s,s,s])));
  return new T.AnimationClip(`Use_${id}`,1,tracks);
}

export async function render(ids) {
  const renderer = new T.WebGLRenderer({alpha:true,antialias:true,preserveDrawingBuffer:true});
  renderer.setSize(320,320);
  const scene=new T.Scene(), camera=new T.OrthographicCamera(-1,1,1,-1,.1,20);
  camera.position.set(1.7,1.8,7);camera.lookAt(0,0,0);
  const light=new T.DirectionalLight(0xfff2de,2.15);light.position.set(-3,6,5);
  scene.add(light,new T.HemisphereLight(0xfffbff,0xb5bbff,1.9));
  const output={};
  const canvas=n=>{const el=document.createElement('canvas');el.width=el.height=n;return el.getContext('2d')};
  const sheet=canvas(800);sheet.canvas.height=600;sheet.fillStyle='#182441';sheet.fillRect(0,0,800,600);
  const png=ctx=>ctx.canvas.toDataURL('image/png').split(',')[1];
  for(const [i,id] of ids.entries()) {
    const body=sculpt(id);scene.add(body);
    const bbox=new T.Box3().setFromObject(body), size=bbox.getSize(new T.Vector3());
    const holder=new T.Group();holder.add(body);scene.add(holder);
    holder.scale.setScalar(1.62/Math.max(size.x,size.y));
    holder.position.copy(bbox.getCenter(new T.Vector3())).multiplyScalar(-holder.scale.x);
    holder.rotation.z=id==='rocket_skewer'?.56:id==='key_magnet'?-.26:id==='gem'?-.73:0;
    renderer.render(scene,camera);
    const icon=canvas(192);icon.imageSmoothingQuality='high';
    icon.shadowColor='#182037';icon.shadowBlur=5;icon.shadowOffsetY=4;
    icon.drawImage(renderer.domElement,0,0,192,192);
    output[id+'.png']=png(icon);
    const badge=canvas(192);
    const colors={gem:['#5ae3ff','#1551a5'],minus:['#ff735d','#ffe1cb'],plus:['#22da9c','#d4fff3']}[id];
    for(const [r,c] of [[96,'#152552'],[92,colors?.[0]??(id==='warp'?'#35ebff':id==='spring'?'#95ffcd':'#ffbd37')],[82,colors?.[1]??(id==='warp'?'#45108d':id==='spring'?'#066361':'#fff0ba')]]) {
      badge.fillStyle=c;badge.beginPath();badge.arc(96,96,r,0,2*pi);badge.fill();
    }
    badge.drawImage(icon.canvas,7,7,178,178);
    output[id+'.tile.png']=png(badge);
    if(i<12)sheet.drawImage(badge.canvas,4+i%4*200,4+Math.floor(i/4)*200);
    scene.remove(holder);body.removeFromParent();
    if(!colors && id!=='spring' && id!=='warp') {
      const glb=await new GLTFExporter().parseAsync(body,{binary:true,animations:[action(id)]});
      const bytes=new Uint8Array(glb);let encoded='';
      for(let k=0;k<bytes.length;k+=16384)encoded+=String.fromCharCode(...bytes.subarray(k,k+16384));
      output[id+'.glb']=btoa(encoded);
    }
  }
  output['sheet.png']=png(sheet);renderer.dispose();return output;
}
