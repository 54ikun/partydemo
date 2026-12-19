import * as THREE from 'three';
import type { MinigamePresentationContext } from '../../sdk';

// Distant cloud banks and striped race balloons share a handful of draw calls.
export function skyRace(ctx: MinigamePresentationContext) {
  const sky = new THREE.Group();
  ctx.root.add(sky);
  const dome = new THREE.Mesh(new THREE.SphereGeometry(170, 32, 24), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    vertexShader: `
      varying float h;
      void main(){
        h = position.y / 170.0;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      varying float h;
      void main(){
        vec3 blue = vec3(.065, .48, .93);
        vec3 haze = vec3(.68, .94, 1.);
        gl_FragColor = vec4(mix(blue, haze, smoothstep(-.93, .03, h)), 1.);
        #include <colorspace_fragment>
      }`,
  }));
  sky.add(dome);

  const batches = new Map<THREE.BufferGeometry, Array<{ matrix: THREE.Matrix4; color: number }>>();
  const cloud = new THREE.IcosahedronGeometry(1, 1);
  const box = new THREE.BoxGeometry();
  const drum = new THREE.CylinderGeometry(1, .86, 1, 12);
  const gore = new THREE.SphereGeometry(1, 4, 12, 0, Math.PI / 5);
  function add(geo: THREE.BufferGeometry, color: number, x: number, y: number, z: number,
               w: number, h: number, d: number, yaw = 0) {
    const o = new THREE.Object3D();
    o.position.set(x,y,z);
    o.rotation.y = yaw;
    o.scale.set(w,h,d);
    o.updateMatrix();
    if (!batches.has(geo)) batches.set(geo, []);
    batches.get(geo)!.push({ matrix: o.matrix, color });
  }
  for (let i=0; i<68; i++) {
    const a = i * 2.4;
    const radius = 29 + ctx.random()*47;
    const y = -8 - ctx.random()*68;
    const scale = 2.7 + ctx.random()*4.4;
    for (let j=-2; j<=2; j++) {
      const size = scale * (1 - Math.abs(j) * .2);
      add(cloud, 0xf3fcff, Math.sin(a)*radius+j*scale, y + ctx.random()*2, Math.cos(a)*radius,
        size*1.3, size*.77, size, a);
    }
  }
  const colors = [0xff682c, 0x6447d9, 0x14a090, 0xffbb20];
  for (let i=0; i<30; i++) {
    const a = i*2.4 + .46, r = 19 + i%3 * 6;
    const x = Math.sin(a)*r, z = Math.cos(a)*r, y = -6 - i*2.15;
    for (let j=0; j<10; j++) {
      add(gore, j%2 ? 0xfffaeb : colors[i%4], x,y,z, 2.15,2.65,2.15,j*Math.PI/5);
    }
    add(drum, 0xffa524, x,y-2.37,z, .87,.4,.87);
    add(drum, 0x773d24, x,y-3.82,z, .74,.8,.74);
    add(drum, 0xfba339, x,y-3.48,z, .83,.18,.83);
    for (let j=0; j<4; j++) {
      add(box, 0x2c3555, x+Math.sin(j*Math.PI/2)*.62,y-3,z+Math.cos(j*Math.PI/2)*.62,.055,1.1,.055);
    }
  }
  const mat = new THREE.MeshStandardMaterial({ flatShading: true, roughness: .9 });
  const mist = new THREE.MeshLambertMaterial({ color: 0x819dcc, emissive: 0x92b9de, toneMapped: false, flatShading: true });
  for (const [geo, batch] of batches) {
    const mesh = new THREE.InstancedMesh(geo, geo === cloud ? mist : mat, batch.length);
    batch.forEach(({ matrix, color }, i) => {
      mesh.setMatrixAt(i, matrix);
      mesh.setColorAt(i, new THREE.Color(color));
    });
    sky.add(mesh);
    ctx.onDispose(() => mesh.dispose());
  }
  return sky;
}
