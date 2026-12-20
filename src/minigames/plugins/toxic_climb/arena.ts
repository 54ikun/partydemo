import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { MinigamePresentationContext } from '../../sdk';
import shaftUrl from './shaft.glb?url';

function waste(stream: boolean) {
  return new THREE.ShaderMaterial({
    uniforms: { t: { value: 0 }, stream: { value: stream } },
    vertexShader: `varying vec3 p;
      void main() {
        p = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }`,
    fragmentShader: `varying vec3 p;
      uniform float t;
      uniform bool stream;
      void main() {
        vec2 q = stream ? vec2(p.x*12., p.y*2.+t*8.) : p.xz*1.4;
        q += .55*vec2(sin(q.y*1.6+t)+sin(q.x*.8+t),cos(q.x*2.-t));
        float wave = sin(q.x*1.7+t)+sin(q.y*1.5-t)+sin(q.x+q.y+t*.7);
        float rim = smoothstep(1.2,1.5,wave);
        vec3 c = mix(vec3(.018,.31,.05),vec3(.45,.96,.015),.55+.14*wave);
        c = mix(c,vec3(.84,1.,.24),rim);
        gl_FragColor = vec4(c,1.);
        #include <colorspace_fragment>
      }`,
  });
}

export async function mountShaft(ctx: MinigamePresentationContext) {
  const response = await fetch(shaftUrl, { signal: ctx.signal });
  if (!response.ok) throw new Error(`货仓加载失败：${response.status}`);
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const { scene } = await loader.parseAsync(await response.arrayBuffer(), '');
  if (ctx.signal.aborted) {
    scene.traverse(o => {
      if (o instanceof THREE.Mesh) { o.geometry.dispose(); o.material.dispose(); }
    });
    ctx.signal.throwIfAborted();
  }
  ctx.root.add(scene);
  const fans: THREE.Mesh[] = [], jets: THREE.Mesh[] = [];
  const obstacles: { mesh: THREE.Mesh; box: THREE.Box3 }[] = [];
  const pool = waste(false), jet = waste(true);
  const water = scene.getObjectByName('Effluent');
  if (!(water instanceof THREE.Mesh) || !(water.material instanceof THREE.MeshStandardMaterial)) {
    throw new Error('货仓缺少核废水模型');
  }
  const lamps = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
  const background = water.material.clone();
  background.color.setHex(0xadbcdc);
  const solid = water.material;
  const faded = solid.clone();
  faded.transparent = true;
  faded.depthWrite = false;
  faded.opacity = .13;
  scene.updateMatrixWorld();
  scene.traverse(o => {
    if (!(o instanceof THREE.Mesh)) return;
    if (/^(Reactor|Warehouse|Turbine)/.test(o.name)) o.material = background;
    if (/^(Level|Ramp)/.test(o.name)) obstacles.push({ mesh:o, box:new THREE.Box3().setFromObject(o) });
    o.material.side = THREE.FrontSide;
    if (o.name.startsWith('Turbine')) fans.push(o);
    if (o.name.startsWith('Discharge')) { o.material = jet; jets.push(o); }
    if (o.name.startsWith('Worklights')) o.material = lamps;
  });
  water.material = pool;
  const outlets = jets.map(o => o.position.y + 2.52*o.scale.y);
  const ray = new THREE.Ray(), point = new THREE.Vector3();
  const foam = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1),
    new THREE.MeshBasicMaterial({ color: 0xe5ff87, toneMapped: false }), 84);
  const transform = new THREE.Matrix4();
  foam.frustumCulled = false;
  ctx.root.add(foam);
  ctx.onDispose(() => foam.dispose());
  return (time: number, y: number, eye: THREE.Vector3, focus: THREE.Vector3) => {
    ray.origin.copy(focus);
    ray.direction.subVectors(eye,focus).normalize();
    const range = eye.distanceToSquared(focus);
    for (const {mesh,box} of obstacles) {
      const blocked = ray.intersectBox(box,point) && point.distanceToSquared(focus) < range;
      mesh.material = blocked || box.containsPoint(eye) ? faded : solid;
    }
    for (const fan of fans) fan.rotation.z = time * (fan.position.x > 0 ? .6 : -.6);
    jets.forEach((flow,i) => {
      flow.visible = outlets[i] > y;
      flow.position.y = y;
      flow.scale.y = Math.max(.001,(outlets[i]-y)/2.52);
    });
    water.position.y = y;
    pool.uniforms.t.value = jet.uniforms.t.value = time;
    for (let i=0; i<foam.count; i++) {
      const flow = jets[i%jets.length];
      const t = (time*1.6+i*.618)%1;
      const r = flow.visible ? (.06+.074*(i%4))*Math.sin(t*Math.PI) : 0;
      transform.makeScale(r,r,r).setPosition(flow.position.x+Math.sin(42*i)*t*1.36,
        y+t*(1-t)*(2+i%3),flow.position.z+Math.cos(i)*.88);
      foam.setMatrixAt(i,transform);
    }
    foam.instanceMatrix.needsUpdate = true;
  };
}
