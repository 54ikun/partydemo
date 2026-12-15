import * as THREE from 'three';
import type { MinigamePresentationContext } from '../../sdk';
import rules from './rules.json';

// A single locally owned texture keeps the fine astrolabe inlay to one draw call.
export function buildDial(ctx: MinigamePresentationContext): void {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1536;
  const g = canvas.getContext('2d')!;
  g.translate(768, 768);
  const tau = Math.PI * 2;
  function ring(r: number, color: string, width: number) {
    g.beginPath();
    g.arc(0, 0, r, 0, tau);
    g.strokeStyle = color;
    g.lineWidth = width;
    g.stroke();
  }
  function compass(count: number, inner: number, outer: number, fill: string) {
    g.beginPath();
    for (let i = 0; i < count * 2; i++) {
      const a = i * Math.PI / count, r = i % 2 ? inner : outer;
      g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    g.closePath();
    g.fillStyle = fill;
    g.fill();
  }

  const field = g.createRadialGradient(0, 0, 0, 0, 0, 768);
  field.addColorStop(0, '#386e83');
  field.addColorStop(.72, '#236079');
  field.addColorStop(1, '#133e61');
  g.fillStyle = field;
  g.fillRect(-768, -768, 1536, 1536);
  for (let i = 0; i < 24; i++) {
    g.rotate(tau / 24);
    g.fillStyle = '#18395f50';
    g.fillRect(0, 0, 710, 2);
    g.save();
    g.translate(460, 0);
    ring(202, '#75b9bf32', 2);
    g.restore();
  }
  for (let i = 0; i < 600; i++) {
    const angle = ctx.random() * tau;
    const r = Math.sqrt(ctx.random()) * 680;
    g.fillStyle = '#bcfbff50';
    g.fillRect(Math.cos(angle) * r, Math.sin(angle) * r, 3, 3);
  }
  for (const radius of [174, 193, 335, 450, 636, 651]) ring(radius, '#9bdae183', 2);
  ring(333, '#d1ca9170', 3);
  ring(638, '#d1ca9170', 3);
  for (let i = 0; i < 12; i++) {
    g.rotate(tau / 12);
    g.save();
    g.translate(450, 0);
    compass(4, 6, 17, '#afdfe4a8');
    g.restore();
  }
  g.save();
  g.rotate(Math.PI / 8);
  compass(8, 88, 212, '#a3d6ce70');
  g.restore();
  compass(8, 102, 297, '#c6dabb90');
  compass(8, 94, 265, '#2e637a');
  compass(8, 84, 227, '#b3ccab70');
  ring(77, '#315673', 64);
  ring(109, '#dbbf82', 4);
  compass(8, 31, 83, '#ecd394');
  compass(8, 21, 65, '#cf9e5d');
  compass(4, 14, 38, '#fff2bd');

  ring(720, '#112d53', 94);
  for (const r of [677, 749, 763]) ring(r, '#eac478', r === 749 ? 9 : 4);
  for (let i = 0; i < 120; i++) {
    g.rotate(tau / 120);
    const major = i % 5 === 0;
    g.fillStyle = major ? '#f6d487' : '#5896ac';
    g.fillRect(686, -2, major ? 22 : 10, 4);
  }
  for (let i = 0; i < 24; i++) {
    g.rotate(tau / 24);
    g.save();
    g.translate(721, 0);
    compass(4, 11, 24, '#ffdb80');
    compass(4, 7, 17, ['#4becc5', '#fe96b0', '#ffb241', '#8dddff'][Math.floor(i / 6)]);
    g.restore();
    g.beginPath();
    g.arc(0, 0, 722, .053, tau / 24 - .053);
    g.strokeStyle = '#d9b36d';
    g.lineWidth = 3;
    g.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  ctx.onDispose(() => texture.dispose());
  const floor = new THREE.Mesh(new THREE.CircleGeometry(rules.arenaRadius, 96),
    new THREE.MeshBasicMaterial({ map: texture, toneMapped: false, fog: false }));
  floor.rotation.x = -Math.PI / 2;
  ctx.root.add(floor);
}
