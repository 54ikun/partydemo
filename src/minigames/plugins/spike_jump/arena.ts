import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { MinigamePresentationContext } from '../../sdk';
import spec from './arena.json' with { type: 'json' };
import forgeUrl from './forge.glb?url';

export type Roller = { id: number; high: boolean; z: number };

// Pitch around the travel axis so the deck stays horizontal on screen.
const pitch = THREE.MathUtils.degToRad(spec.pitchDeg);
export function sideView() {
  let stride = 1;
  return {
    // The same screen-space offset separates lanes, deck tiles and every axle.
    z: (x: number, z: number) => x*spec.lean + z*stride,
    get stride() { return stride; },
    camera(aspect: number, preview: boolean) {
      const panel = preview && aspect >= 1;
      const visible = panel ? .61 : 1;
      const frame = Math.max(spec.frameHeight, 21 / (aspect * visible));
      stride = frame * aspect * visible / spec.frameWidth;
      const offset = panel ? -.195 * frame * Math.min(aspect, 20/9) : 0;
      const lookAt = new THREE.Vector3(0, panel ? -.25 : .78, spec.center*stride + offset);
      const position = new THREE.Vector3(-Math.cos(pitch),Math.sin(pitch),0).multiplyScalar(46).add(lookAt);
      return { position, lookAt, orthographicHeight: frame };
    },
  };
}

// Two drifting noise fields cut through the dark crust of the Blender lake.
function molten() {
  return new THREE.ShaderMaterial({
    uniforms: { t: { value: 0 } },
    vertexShader: `varying vec2 p;
      void main() {
        p = position.xz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `varying vec2 p;
      uniform float t;
      float hash(vec2 v) {
        vec3 q = fract(v.xyx * vec3(.1031,.103,.0973));
        q += dot(q, q.yzx + 33.33);
        return fract((q.x+q.y)*q.z);
      }
      float noise(vec2 v) {
        vec2 i = floor(v), f = fract(v);
        f = f*f*(3.-2.*f);
        return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+1.), f.x), f.y);
      }
      void main() {
        vec2 q = p*.72 + .36*vec2(noise(p*.7+t*.23),noise(p*.8-t*.22));
        float pool = noise(q+vec2(t*.08,0.))*.66 + noise(q*2.3-t*.12)*.23 + noise(q*5.1)*.11;
        float heat = 1.-abs(pool-.53)*2.;
        vec3 c = mix(vec3(.18,.006,.035),vec3(.9,.035,.003),smoothstep(.24,.75,heat));
        c = mix(c,vec3(1.,.31,.006),smoothstep(.72,.95,heat));
        c = mix(c,vec3(1.,.72,.11),smoothstep(.94,1.,heat));
        gl_FragColor = vec4(c,1.);
        #include <colorspace_fragment>
      }`,
  });
}

export function groundShade(parent: THREE.Object3D, width: number, depth: number) {
  const shade = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    vertexShader: `varying vec2 v;
      void main() { v = uv * 2. - 1.; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
    fragmentShader: `varying vec2 v;
      void main() { gl_FragColor = vec4(.04,.016,.1,.53*(1.-smoothstep(.12,1.,dot(v,v)))); }`,
  }));
  shade.rotation.x = -Math.PI / 2;
  parent.add(shade);
  return shade;
}

export async function mountForge(ctx: MinigamePresentationContext, view: ReturnType<typeof sideView>) {
  const res = await fetch(forgeUrl, { signal: ctx.signal });
  if (!res.ok) throw new Error(`熔炉场地加载失败：${res.status}`);
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const { scene } = await loader.parseAsync(await res.arrayBuffer(), '');
  if (ctx.signal.aborted) {
    const resources = new Set<THREE.BufferGeometry | THREE.Material>();
    scene.traverse(o => { if (o instanceof THREE.Mesh) { resources.add(o.geometry); resources.add(o.material); } });
    resources.forEach(item => item.dispose());
    ctx.signal.throwIfAborted();
  }
  ctx.root.add(scene);
  const { width } = spec;
  const lastSpot = spec.start - Math.floor((spec.start-spec.edge)/spec.retreat)*spec.retreat;
  scene.matrixAutoUpdate = false;
  const mesh = (name: string) => {
    const node = scene.getObjectByName(name);
    if (!(node instanceof THREE.Mesh)) throw new Error(`场地缺少 ${name}`);
    return node;
  };
  const lava = molten();
  const glow = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
  const previous = mesh('Lake').material;
  scene.traverse(o => {
    if (!(o instanceof THREE.Mesh)) return;
    if (o.material === previous) o.material = o.name === 'Lake' ? lava : glow;
    else o.material.side = THREE.FrontSide;
    o.receiveShadow = true;
  });
  previous.dispose();
  const platform = new THREE.Group();
  platform.matrixAutoUpdate = false;
  platform.add(mesh('Bridge'),mesh('Inlays'),mesh('Coals'));
  ctx.root.add(platform);
  const flames = [mesh('FlameL'),mesh('FlameR')];
  const rim = new THREE.DirectionalLight(0xff8156, 1.7);
  rim.position.set(-4, 3, -8);
  ctx.root.add(rim, rim.target);
  const sky = new THREE.HemisphereLight(0xc2dfff, 0xff582b, .88);
  ctx.root.add(sky);

  const spares = [mesh('Silver'), mesh('Gold')];
  const length = Math.hypot(1, spec.lean);
  function makeSocket(models: THREE.Mesh[]) {
    const drum = new THREE.Group();
    ctx.root.add(drum);
    drum.rotation.y = -Math.atan(spec.lean);
    drum.add(...models);
    for (const model of models) model.scale.x = length;
    const shade = groundShade(drum, width * 1.32, 1.3);
    shade.position.y = .041;
    return { drum, models, shade };
  }
  const sockets = [makeSocket(spares)];

  const sparks = new Float32Array(160 * 3);
  for (let i = 0; i < sparks.length; i += 3) {
    const behind = ctx.random() < .68;
    sparks[i] = behind ? (ctx.random()-.5)*width*1.7 : width / 2 + .6 + ctx.random() * 6;
    sparks[i+1] = ctx.random()*5;
    sparks[i+2] = behind ? spec.edge - ctx.random()*8 : ctx.random()*18 - 5;
  }
  const dust = new THREE.BufferGeometry();
  dust.setAttribute('position', new THREE.BufferAttribute(sparks,3));
  const embers = new THREE.Points(dust, new THREE.PointsMaterial({ color: 0xffce50, size: .071, toneMapped: false }));
  ctx.root.add(embers);

  return (time: number, rolls: readonly Roller[]) => {
    scene.matrix.makeScale(1,1,view.stride);
    platform.matrix.copy(scene.matrix);
    platform.matrix.elements[2] = spec.lean;
    platform.matrixWorldNeedsUpdate = scene.matrixWorldNeedsUpdate = true;
    embers.scale.z = view.stride;
    lava.uniforms.t.value = time;
    flames.forEach((f,i) => { f.scale.y = 1 + Math.sin(13*time+i)*.081 + Math.sin(24*time+i)*.052; });
    for (let i = 1; i < sparks.length; i += 3) sparks[i] = (time*(.82 + i%11*.052) + i*2.1)%5 + spec.lava;
    dust.attributes.position.needsUpdate = true;
    // Pool the visible rollers; a new wave must not hide an earlier one mid-pass.
    const visible = rolls.filter(r => r.z <= spec.entry);
    while (sockets.length < visible.length) sockets.push(makeSocket(spares.map(m => m.clone())));
    sockets.forEach(({ drum, models, shade }, i) => {
      const r = visible[i];
      drum.visible = !!r;
      if (!drum.visible) return;
      drum.position.z = view.z(0,r.z);
      const sink = Math.max(0, lastSpot - r.z);
      shade.visible = r.z >= spec.edge;
      shade.scale.set(length, r.high ? 1.4 : 1, 1);
      models.forEach((model, index) => {
        model.visible = index === Number(r.high);
        model.position.set(0,(r.high ? spec.gold : spec.silver) - sink*sink*1.5,0);
        model.rotation.set(drum.position.z / spec.radius,0,0);
      });
    });
  };
}
