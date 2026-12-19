import * as T from 'three';
import type { MinigamePresentationContext } from '../../sdk';
import layout from './layout.json';

export type Question = { a: number; b: number; op: '+' | '-' | '*' | '/'; start: number; end: number };
const symbols = { '+': '+', '-': '\u2212', '*': '\u00d7', '/': '\u00f7' };
const number = (n: number) => n < 0 ? '\u2212' + -n : String(n);

export function panel(ctx: MinigamePresentationContext, w:number, h:number, x:number, y:number, z:number, pixels=100) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w*pixels);
  canvas.height = Math.round(h*pixels);
  const g = canvas.getContext('2d')!;
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  const mesh = new T.Mesh(new T.PlaneGeometry(w,h), new T.MeshBasicMaterial({ map, transparent:true, toneMapped:false, fog:false }));
  mesh.position.set(x,y,z);
  ctx.root.add(mesh);
  ctx.onDispose(()=>map.dispose());
  return { mesh, map, g };
}

export function quizBoard(ctx: MinigamePresentationContext) {
  const y = 2*layout.height+1.44;
  const {g,map} = panel(ctx,11,2.16,0,y,.8,128);
  const {width,height} = g.canvas;
  const progress = new T.Mesh(new T.PlaneGeometry(1,.115),new T.MeshBasicMaterial({toneMapped:false}));
  progress.position.set(0,y-1.24,.83);
  ctx.root.add(progress);
  let current: number | undefined;
  return (q:Question|null, tick:number) => {
    const left = q ? Math.max(0,(q.end-tick)/(q.end-q.start)) : 1;
    progress.scale.x = 10.86*left;
    progress.position.x = (progress.scale.x-10.86)/2;
    progress.material.color.setHex(left>.25 ? 0x36ffe0 : 0xff694c);
    if (current===(q?.start ?? -1)) return;
    current = q?.start ?? -1;
    const text = q ? number(q.a)+' '+symbols[q.op]+' '+(q.b<0?'('+number(q.b)+')':q.b)+' = ?' : '6 + 8 = ?';
    g.fillStyle = '#ffffff';
    g.fillRect(0,0,width,height);
    g.fillStyle = '#08090c';
    g.font = '900 212px Arial, sans-serif';
    g.textAlign = 'center';
    const metrics = g.measureText(text);
    g.fillText(text,width/2,(height+metrics.actualBoundingBoxAscent-metrics.actualBoundingBoxDescent)/2,width-70);
    map.needsUpdate = true;
  };
}

export function boothLights(ctx: MinigamePresentationContext, i:number) {
  const player = ctx.players[i];
  const seat = layout.seats[ctx.players.length-1][i];
  const x = (seat%4-1.5)*layout.width, y = seat<4 ? layout.height : 0;
  const local = player.control==='local';
  const tag = panel(ctx,3.48,.67,x,y-.286,1.29,144);
  const {g} = tag;
  const {width:w,height:h} = g.canvas;
  const accent = new T.Color(player.color).getStyle();
  g.fillStyle = local ? '#ffdf50' : '#172b52';
  g.beginPath(); g.roundRect(0,0,w,h,h*.34); g.fill();
  g.fillStyle = accent;
  g.beginPath(); g.arc(.52*h,.5*h,.34*h,0,2*Math.PI); g.fill();
  g.strokeStyle = '#fff'; g.lineWidth = 3; g.stroke();
  g.fillStyle = local ? '#19223e' : 'white';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = '900 68px "Microsoft YaHei", sans-serif';
  g.fillText(player.name,(w+h*.8)/2,h*.53,w-h*1.24);
  const shade = new T.Mesh(new T.CircleGeometry(1,32),
    new T.MeshBasicMaterial({color:0x1a2544,opacity:.38,transparent:true,depthWrite:false}));
  shade.rotation.x = -Math.PI/2;
  shade.position.set(x,.028+y,0);
  ctx.root.add(shade);
  const led = new T.Mesh(new T.BoxGeometry(.26,.26,.08),new T.MeshBasicMaterial({toneMapped:false}));
  led.position.set(x-1.99,y-.28,1.28);
  led.rotation.z = Math.PI/4;
  const other = led.clone();
  other.position.x = x+1.99;
  ctx.root.add(led,other);
  const point = panel(ctx,1.52,1.04,x+1.38,y+2.42,.82);
  point.mesh.visible = false;
  const ink = point.g;
  let previous = 0;
  return (rise:number, answered:boolean, delta:number, age:number) => {
    shade.scale.set(.94-.18*rise,.68-.12*rise,1);
    point.mesh.visible = delta!==0 && age<47;
    led.material.color.setHex(answered ? 0xffe446 : point.mesh.visible ? delta>0?0x39ff99:0xff4956 : 0x7fbadc);
    if (!point.mesh.visible) return;
    point.mesh.position.y = y+2.26+age*.014;
    point.mesh.material.opacity = Math.min(1,(47-age)/12);
    if (delta===previous) return;
    previous = delta;
    ink.clearRect(0,0,152,104);
    ink.font = '1000 87px Arial, sans-serif';
    ink.lineJoin = 'round'; ink.lineWidth = 15;
    ink.textAlign = 'center'; ink.strokeStyle = '#192341';
    ink.fillStyle = delta>0?'#60ffac':'#ff7670';
    const text = delta>0?'+1':'\u22121';
    ink.strokeText(text,76,84);
    ink.fillText(text,76,84);
    point.map.needsUpdate = true;
  };
}
