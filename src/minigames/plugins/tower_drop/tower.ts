import * as THREE from 'three';
import type { MinigamePresentationContext } from '../../sdk';
import rules from './rules.json';
import { arc, gapEnd, gapStart, redStart } from './course.mjs';

const ink = '#103456', white = '#f6ffff', amber = '#ffb926';
const { core, outer, levelHeight } = rules;

type Brush = CanvasRenderingContext2D;

function paint(ctx: MinigamePresentationContext, w: number, h: number, draw: (g: Brush) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d')!);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  ctx.onDispose(() => map.dispose());
  return new THREE.MeshBasicMaterial({ map, toneMapped: false });
}

function box(g: Brush, color: string, x: number, y: number, w: number, h: number) {
  g.fillStyle = color;
  g.fillRect(x, y, w, h);
}

function chevron(g: Brush, x: number, y: number, size: number, color: string) {
  g.lineWidth = size * .35;
  g.lineJoin = 'round';
  g.strokeStyle = color;
  g.beginPath();
  g.moveTo(x - size, y);
  g.lineTo(x, y + size * .52);
  g.lineTo(x + size, y);
  g.stroke();
}

function deck(g: Brush, finish: boolean) {
  // Mark the safe run-up separately from the lip after the gap.
  const bg = g.createLinearGradient(0, 0, 0, 512);
  bg.addColorStop(0, finish ? '#ffac16' : '#11b6c8');
  bg.addColorStop(.55, finish ? '#ffe769' : '#56e2cf');
  bg.addColorStop(1, finish ? '#ffd32e' : '#1faace');
  g.fillStyle = bg;
  g.fillRect(0, 0, 1024, 512);
  for (let i = 0; i < 16; i++) {
    const x = i * 64;
    box(g, '#0a43682e', x, 0, 3, 512);
    box(g, '#ffffff77', x + 3, 0, 2, 512);
    for (let j = 0; j < 6; j++) {
      if ((i + j) % 2) box(g, '#ffffff16', x, 64 + j * 64, 64, 64);
    }
  }
  for (const y of [0, 456]) {
    box(g, ink, 0, y, 1024, 56);
    box(g, white, 0, y + 6, 1024, 8);
    box(g, finish ? '#fff3b8' : '#0c9eba', 0, y + 17, 1024, 30);
    for (let i = 0; i < 32; i++) {
      box(g, finish ? ink : white, i * 32, y + 17, finish ? 16 : 4, i % 4 ? 10 : 22);
      if (finish) box(g, ink, i * 32 + 16, y + 32, 16, 15);
    }
  }
  if (finish) return;
  box(g, amber, 0, 0, 14, 512);
  box(g, ink, 997, 0, 27, 512);
  box(g, amber, 1003, 0, 15, 512);
  for (let n = 0; n < 8; n++) box(g, ink, 1003, n * 64, 15, 26);
  g.translate(924, 256);
  g.rotate(-Math.PI / 2);
  g.scale(1, .58);
  for (const x of [-112, 0, 112]) {
    chevron(g, x, 0, 42, '#0b5573');
    chevron(g, x, 42, 42, white);
  }
}

function hazard(g: Brush) {
  box(g, '#ac0a36', 0, 0, 256, 256);
  box(g, '#ff263e', 5, 5, 246, 246);
  g.transform(1, 0, -.55, 1, 0, 0);
  for (let i = 0; i < 10; i++) box(g, '#ff6751', i * 48, 6, 17, 244);
  g.resetTransform();
  box(g, '#e81239', 59, 85, 138, 86);
  g.strokeStyle = white;
  g.lineWidth = 14;
  g.beginPath();
  for (const sign of [-1, 1]) {
    g.moveTo(88, 128 + sign * 26);
    g.lineTo(168, 128 - sign * 26);
  }
  g.stroke();
}

// A polar strip uses the very same angular and radial bounds as the simulation.
function strip(start: number, end: number, r1: number, r2: number, y1: number, y2 = y1) {
  const xyz = [], uv = [], indices = [];
  const steps = Math.ceil((end - start) * 20);
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const a = start + u * (end - start), x = Math.sin(a), z = Math.cos(a);
    xyz.push(x*r1, y1, z*r1, x*r2, y2, z*r2);
    uv.push(u, 1, u, 0);
    const k = i * 2;
    if (i) indices.push(k-2, k-1, k, k-1, k+1, k);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(indices);
  return geo;
}

// Fade the corridor from the eye to the local runner, never the floor underfoot.
// This also handles the previous deck while falling and the core when orbiting.
function passThrough(mat: THREE.MeshBasicMaterial, runnerWorld: THREE.Vector3) {
  mat.transparent = true;
  mat.onBeforeCompile = shader => {
    shader.uniforms.runnerWorld = { value: runnerWorld };
    shader.vertexShader = 'uniform vec3 runnerWorld; varying vec3 fromFeet;\n' + shader.vertexShader.replace('#include <project_vertex>', `
      #include <project_vertex>
      fromFeet = (modelMatrix * vec4(transformed, 1.)).xyz - runnerWorld;
    `);
    shader.fragmentShader = 'uniform vec3 runnerWorld; varying vec3 fromFeet;\n' + shader.fragmentShader.replace('#include <opaque_fragment>', `
      vec2 axis = normalize(cameraPosition.xz - runnerWorld.xz);
      float front = dot(fromFeet.xz, axis);
      float side = abs(dot(fromFeet.xz, vec2(axis.y, -axis.x)));
      float mask = smoothstep(.0, .38, front) * (1. - smoothstep(.78, 1.28, side));
      diffuseColor.a *= 1. - mask * smoothstep(.01, .25, fromFeet.y);
      if (diffuseColor.a < .01) discard;
      #include <opaque_fragment>
    `);
  };
}

function sleeve(g: Brush, level: number, total: number) {
  box(g, ink, 0, 0, 512, 512);
  box(g, '#164875', 20, 0, 472, 512);
  box(g, '#0b284d', 56, 20, 400, 468);
  for (const x of [4, 461]) {
    box(g, '#f4f7e8', x, 0, 47, 512);
    box(g, '#a5cada', x + 37, 0, 10, 512);
    box(g, amber, x, 315, 47, 85);
    for (let i = 0; i < 4; i++) box(g, ink, x + 7, 90 + 19*i, 30, 8);
  }
  for (const y of [14, 476]) box(g, '#68ffee', 64, y, 384, 10);
  const label = level === total ? 'FIN' : String(level).padStart(2, '0');
  g.fillStyle = level === total ? amber : white;
  g.font = '900 112px Arial, sans-serif';
  g.textAlign = 'center';
  g.fillText(label, 256, 264, 348);
  for (const y of [304, 362]) chevron(g, 256, y, 89, amber);
}

export function makeTower(ctx: MinigamePresentationContext, total: number) {
  const tower = new THREE.Group();
  const runnerWorld = new THREE.Vector3();
  ctx.root.add(tower);
  const surface = paint(ctx, 1024, 512, g => deck(g, false));
  const finish = paint(ctx, 1024, 512, g => deck(g, true));
  const red = paint(ctx, 256, 256, hazard);
  const dark = new THREE.MeshBasicMaterial({ color: ink, toneMapped: false });
  const gold = new THREE.MeshBasicMaterial({ color: amber, toneMapped: false });
  const pale = new THREE.MeshBasicMaterial({ color: white, toneMapped: false });
  const sides = paint(ctx, 512, 64, g => {
    box(g, ink, 0, 0, 512, 64);
    box(g, amber, 0, 1, 512, 11);
    box(g, '#21809b', 0, 54, 512, 6);
    for (let i = 0; i < 8; i++) box(g, '#bafafa', 64*i+18, 24, 28, 15);
  });
  const start = new THREE.Group();
  start.name = 'launch';
  tower.add(start);
  const cap = paint(ctx, 512, 512, g => {
    box(g, ink, 0, 0, 512, 512);
    for (const [radius, color] of [[250,amber],[232,ink],[224,'#118998'],[168,white],[162,ink]] as const) {
      g.fillStyle = color;
      g.beginPath();
      g.arc(256,256,radius,0,Math.PI*2);
      g.fill();
    }
    g.translate(256,256);
    for (let i = 0; i < 24; i++) {
      box(g, white, -3, 173, 6, 42);
      g.rotate(Math.PI / 12);
    }
    for (const y of [-76, -14, 48]) chevron(g, 0, y, 86, amber);
  });
  const underside = new THREE.MeshBasicMaterial({ color: '#205379', side: THREE.BackSide, toneMapped: false });
  const lip = gold.clone();
  for (const mat of [surface, red, sides, underside, lip, cap, dark, gold, pale]) passThrough(mat, runnerWorld);
  start.add(new THREE.Mesh(new THREE.CylinderGeometry(3.45, 3.41, .42, 80, 1, true), dark).translateY(-.21));
  start.add(new THREE.Mesh(new THREE.CircleGeometry(3.45, 80), cap).rotateX(-Math.PI / 2));
  start.add(new THREE.Mesh(new THREE.CircleGeometry(3.41, 80), underside).rotateX(-Math.PI / 2).translateZ(-.42));
  const cylinder = new THREE.CylinderGeometry(core, core, levelHeight, 64, 1, true);
  const trim = new THREE.CylinderGeometry(core+.12, core+.12, .16, 64);
  const top = strip(gapEnd, redStart, core, outer, 0);
  const hazardTop = strip(redStart, gapStart, core, outer, 0);
  const bottom = strip(gapEnd, gapStart, core, outer, -.51);
  const wall = strip(gapEnd, gapStart, outer, outer, 0, -.51);
  const edge = new THREE.BoxGeometry(.07, .48, outer-core);
  const decks = Array.from({ length: total }, (_, i) => {
    const y = -(i+1)*levelHeight;
    const column = new THREE.Group();
    const panel = paint(ctx, 512, 512, g => sleeve(g, i+1, total));
    passThrough(panel, runnerWorld);
    panel.map!.wrapS = THREE.RepeatWrapping;
    panel.map!.repeat.x = 3;
    column.add(new THREE.Mesh(cylinder, panel).translateY(levelHeight/2));
    column.add(new THREE.Mesh(trim, gold).translateY(.66));
    column.add(new THREE.Mesh(trim, pale).translateY(levelHeight-.13));
    const disc = new THREE.Group();
    disc.name = 'disc-' + (i+1);
    column.name = 'column-' + (i+1);
    column.position.y = disc.position.y = y;
    tower.add(column, disc);
    if (i === total-1) {
      disc.add(new THREE.Mesh(strip(0, Math.PI*2, core, outer, 0), finish));
      disc.add(new THREE.Mesh(strip(0, Math.PI*2, outer, outer, 0, -.51), sides));
    } else {
      disc.add(new THREE.Mesh(top, surface), new THREE.Mesh(hazardTop, red),
        new THREE.Mesh(wall, sides), new THREE.Mesh(bottom, underside));
      for (const a of [gapEnd, gapStart]) {
        disc.add(new THREE.Mesh(edge, lip).rotateY(a).translateZ((core+outer)/2).translateY(-.25));
      }
    }
    return disc;
  });
  return { tower, decks, runnerWorld };
}
