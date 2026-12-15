import * as THREE from 'three';
import type { MinigamePresentationContext } from '../../sdk';
import rules from './rules.json';
import { buildDial } from './dial';

const tau = Math.PI * 2;
const gold = 0xffcb66, ivory = 0xfff3d8, slate = 0x34416a, jade = 0x157970;

// Bake the stationary scenery into a single colored triangle mesh, including facet shading.
export function buildIsles(ctx: MinigamePresentationContext): void {
  buildDial(ctx);
  const vertices: number[] = [], colors: number[] = [];
  const light = new THREE.Vector3(-.45, .9, .34).normalize();
  const v = new THREE.Vector3(), n = new THREE.Vector3(), matrix = new THREE.Matrix4();
  const normal = new THREE.Matrix3(), q = new THREE.Quaternion(), scale = new THREE.Vector3();
  let ox = 0, oy = 0, oz = 0;
  const rock = new THREE.DodecahedronGeometry(1);
  const cube = new THREE.BoxGeometry();
  function put(geo: THREE.BufferGeometry, color: number, x: number, y: number, z: number,
    w = 1, h = 1, d = 1, tilt = 0, yaw = 0) {
    q.setFromEuler(new THREE.Euler(0, yaw, tilt, 'YXZ'));
    matrix.compose(v.set(ox + x, oy + y, oz + z), q, scale.set(w, h, d));
    normal.getNormalMatrix(matrix);
    const c = new THREE.Color(color);
    const { position, normal: normals } = geo.attributes;
    for (let i = 0; i < (geo.index?.count ?? position.count); i++) {
      const index = geo.index?.getX(i) ?? i;
      v.fromBufferAttribute(position, index).applyMatrix4(matrix);
      n.fromBufferAttribute(normals, index).applyNormalMatrix(normal);
      const sun = .63 + .46 * n.dot(light);
      vertices.push(v.x, v.y, v.z);
      colors.push(c.r * sun, c.g * sun, c.b * sun + .038);
    }
  }
  function tier(x: number, y: number, z: number, upper: number, lower: number, height: number,
    color: number, sides = 12, tilt = 0, yaw = 0) {
    const geo = new THREE.CylinderGeometry(upper, lower, height, sides);
    put(geo, color, x, y, z, 1, 1, 1, tilt, yaw);
    geo.dispose();
  }
  function island(x: number, y: number, z: number, radius: number, grass: number, segments = 16) {
    ox = x; oy = y; oz = z;
    tier(0, -.22, 0, radius, radius * .96, .4, grass, segments * 2);
    tier(0, -.34, 0, radius + .015, radius, .1, gold, segments * 2);
    tier(0, -1, 0, radius * .98, radius * .6, 1.35, slate, segments);
    for (let i = 0; i < segments; i++) {
      const a = i * tau / segments;
      const r = radius - .38, length = 1 + ctx.random() * 1.45;
      tier(Math.cos(a) * r, -.44 - length / 2, Math.sin(a) * r, .52, .04, length,
        [0x51517a, 0x43476e, 0x496796, 0x474265][i % 4], 5);
      if (i % 3 === 0) put(rock, 0x57cad3, Math.cos(a) * (r + .34), -.82, Math.sin(a) * (r + .34), .17, .36, .17);
    }
  }

  island(0, 0, 0, rules.arenaRadius, 0x2e6a89, 48);
  tier(0, -.09, 0, rules.arenaRadius, rules.arenaRadius + .04, .12, gold, 96);
  function grove(autumn: boolean) {
    for (let i = 0; i < 10; i++) {
      const a = i * tau / 10;
      const x = Math.cos(a) * 1.73, z = Math.sin(a) * 1.67;
      const h = .38 + ctx.random() * .55;
      tier(x, h / 2, z, .065, .1, h, 0x74445a, 6);
      put(rock, autumn ? 0xe55b2c : 0xe75592, x, h, z, .56, .46, .58);
      put(rock, autumn ? 0xffab27 : 0xffaad0, x + .1, h + .23, z, .47, .4, .47);
      put(rock, autumn ? 0xffda55 : 0xffc9da, x - .27, h + .18, z + .13, .27, .25, .3);
    }
  }

  // Spring garden
  island(-10.1, -1, -4.6, 2.42, 0x6acb91);
  grove(false);
  for (let i = 0; i < 3; i++) {
    const y = i * .69, r = 1.43 - .16 * i;
    put(cube, 0xbf3d50, 0, y + .33, 0, r, .66, r);
    put(cube, gold, 0, y + .41, r / 2, r * .8, .23, .05);
    tier(0, y + .68, 0, r * .96, r, .09, gold, 4, 0, Math.PI / 4);
    tier(0, y + .9, 0, r * .44, r * .98, .4, jade, 4, 0, Math.PI / 4);
  }
  tier(0, 2.79, 0, .01, .15, .77, gold, 6);
  put(cube, 0xd53c46, 0, 1, 1.5, 1.73, .13, .16);
  for (const x of [-.61, .61]) put(cube, 0xd53c46, x, .49, 1.5, .13, 1, .16);

  // Ice palace with snow-covered firs
  island(10.1, -1.1, -4.6, 2.5, 0xbbf4ff);
  for (const [x, z, h] of [[0, -.44, 2.6], [-.8, .1, 1.6], [.8, .1, 1.6], [0, .68, 1.18]]) {
    tier(x, h / 2, z, .5, .56, h, 0xe0faff, 8);
    tier(x, h + .5, z, .02, .68, 1.1, 0x367ee6, 8);
    tier(x, h, z, .69, .69, .08, gold, 8);
    put(rock, gold, x, h + 1.1, z, .105, .16, .105);
    put(cube, 0x35639d, x, h * .6, z + .52, .22, .52, .05);
  }
  for (let i = 0; i < 9; i++) {
    const a = i * tau / 9;
    const x = 1.86 * Math.cos(a), z = 1.86 * Math.sin(a);
    tier(x, .55, z, 0, .44, 1.22, jade, 7);
    tier(x, .75, z, 0, .45, .93, 0xffffff, 7);
    tier(x, 1.06, z, 0, .32, .78, 0xffffff, 7);
  }

  // Autumn mill
  island(-9.35, -1.55, 3.58, 2.44, 0xf2a64e);
  grove(true);
  tier(0, 1.02, 0, .56, .85, 2.08, ivory);
  tier(0, 2.48, 0, .07, .97, 1.03, 0xb83938);
  tier(0, 1.12, 0, .76, .79, .15, 0x8c4739);
  const yaw = .84;
  for (let i = 0; i < 4; i++) {
    const a = .66 + i * tau / 4;
    const blade = (r: number, depth: number, length: number, width: number, color: number) => {
      const x = Math.cos(a) * r;
      put(cube, color, x * Math.cos(yaw) + depth * Math.sin(yaw), 2 + Math.sin(a) * r,
        depth * Math.cos(yaw) - x * Math.sin(yaw), length, width, .09, a, yaw);
    };
    blade(.84, 1, 1.7, .37, 0x6b4550);
    blade(1, 1.06, 1.18, .24, ivory);
  }
  put(rock, gold, 1.14 * Math.sin(yaw), 2, 1.14 * Math.cos(yaw), .24, .24, .2);

  // Summer lighthouse
  island(9.7, -1.55, 3.58, 2.44, 0xffda84);
  for (let i = 0; i < 6; i++) {
    tier(0, .24 + i * .46, 0, .66 - i * .05, .71 - i * .05, .46, i % 2 ? ivory : 0xe94135);
  }
  tier(0, 2.8, 0, .71, .66, .14, slate);
  tier(0, 3.14, 0, .42, .42, .62, 0xffcd40);
  tier(0, 3.67, 0, 0, .68, .6, 0xd83737);
  for (const [x,z] of [[-1.48,-.2], [1.48,.21], [-.92,1.36], [.92,-1.54]]) {
    tier(x, .61, z, .09, .14, 1.28, 0x996245, 7);
    for (let i = 0; i < 7; i++) {
      const a = i * tau / 7;
      put(rock, i % 2 ? 0x1eab72 : 0x79cc4f, x + .37 * Math.cos(a), 1.32, z - .37 * Math.sin(a), .52, .11, .21, -.3, a);
    }
  }

  ox = oy = oz = 0;
  const sky = new THREE.Mesh(new THREE.PlaneGeometry(180, 180), new THREE.MeshBasicMaterial({ color: 0x8dd9ff, fog: false, toneMapped: false }));
  sky.position.y = -9;
  sky.rotation.x = -Math.PI / 2;
  ctx.root.add(sky);
  for (let i = 0; i < 32; i++) {
    const x = ctx.random() * 48 - 24, z = ctx.random() * 29 - 20;
    const h = -7 + 2.6 * ctx.random(), r = .6 + ctx.random() * 2.1;
    for (let j = -1; j <= 1; j++) {
      put(rock, 0xf0ffff, x + j * r, h, z + .4 * j, r * 1.25, j === 0 ? r * .64 : .32, r * .84);
    }
  }
  for (let i = 0; i < 40; i++) {
    const a = tau * i / 40, r = 7.8 + ctx.random() * 7;
    put(rock, [0xfddc76, 0x6b83b0, 0x26c6c1][i % 3], Math.cos(a) * r, -2.3, Math.sin(a) * r, .16, .27, .16);
  }
  rock.dispose();
  cube.dispose();
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  ctx.root.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, toneMapped: false })));
}
