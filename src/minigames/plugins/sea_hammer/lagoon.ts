import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { MinigamePresentationContext } from '../../sdk';
import spec from './arena.json' with { type: 'json' };
import url from './lagoon.glb?url';

function ocean() {
  return new T.ShaderMaterial({
    uniforms: { t: { value: 0 }, radius: { value: spec.radius } },
    vertexShader: `varying vec2 p;
      void main() {
        p = position.xz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `varying vec2 p;
      uniform float t, radius;
      float hash(vec2 v) {
        vec3 q = fract(v.xyx * vec3(.1031, .103, .0973));
        q += dot(q, q.yzx + 33.33);
        return fract((q.x + q.y) * q.z);
      }
      float noise(vec2 v) {
        vec2 i = floor(v), f = fract(v);
        f = f*f*(3.-2.*f);
        return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+1.), f.x), f.y);
      }
      // Fold the surface into eight sectors to find the nearest piling and its wake.
      float pier(vec2 q) {
        vec2 a = abs(q);
        float h = max(max(a.x,a.y), (a.x+a.y)*.707107);
        return min(length(q)-1.26, sqrt(max(0.,dot(q,q)+radius*(radius-2.*h)))-1.03);
      }
      void main() {
        vec2 q = p + .24*sin(p.yx*2.2+t*.64) + .08*sin(4.3*p.yx-t);
        float tide = noise(q*.39+t*.12);
        float wave = noise(q*vec2(1.55,4.8)+t*.48);
        float shine = noise(p*vec2(2.5,11.)+t*.54);
        float depth = smoothstep(3.,15.,length(p)+3.*tide+1.3*wave);
        vec3 c = mix(vec3(.008,.64,.65), vec3(.003,.18,.49), depth);
        c *= .81+.22*tide+.15*wave;
        c += vec3(.24,.58,.58)*smoothstep(.74,.91,.54*wave+.46*shine);
        float d = pier(p);
        c *= .51+.49*smoothstep(-.22,.42,pier(p-vec2(.55,-.52))-.32);
        float rim = d+.19*wave+.12*shine+.058*sin(t*3.+p.x*4.);
        float foam = 1.-smoothstep(.23,.32,rim);
        foam += (1.-smoothstep(.02,.065,abs(rim-.48)))*smoothstep(.32,.7,tide);
        c = mix(c,vec3(.74,1.,.97),clamp(foam,0.,1.));
        gl_FragColor = vec4(mix(c,vec3(.18,.63,.86),smoothstep(17.,125.,length(p))),1.);
        #include <colorspace_fragment>
      }`,
  });
}

export async function mountLagoon(ctx: MinigamePresentationContext) {
  const response = await fetch(url, { signal: ctx.signal });
  if (!response.ok) throw new Error(`海上大摆锤场地加载失败：${response.status}`);
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const { scene } = await loader.parseAsync(await response.arrayBuffer(), '');
  if (ctx.signal.aborted) {
    const resources = new Set<T.BufferGeometry | T.Material>();
    scene.traverse(o => {
      if (o instanceof T.Mesh) { resources.add(o.geometry); resources.add(o.material); }
    });
    resources.forEach(r => r.dispose());
    ctx.signal.throwIfAborted();
  }
  ctx.root.add(scene);
  const hammer = scene.getObjectByName('Hammer');
  const water = scene.getObjectByName('Ocean');
  const sky = scene.getObjectByName('Sky');
  if (!hammer || !(water instanceof T.Mesh) || !(sky instanceof T.Mesh)) throw new Error('海上大摆锤场地节点不完整');
  sky.material = new T.ShaderMaterial({
    side: T.BackSide,
    vertexShader: `varying float h;
      void main(){ h = position.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }`,
    fragmentShader: `varying float h;
      void main(){
        gl_FragColor = vec4(mix(vec3(.66,.92,1.), vec3(.038,.42,.96), smoothstep(-8.,48.,h)),1.);
        #include <colorspace_fragment>
      }`,
  });
  const sea = ocean();
  water.material = sea;
  const floats: T.Object3D[] = [];
  scene.traverse(o => {
    if (!(o instanceof T.Mesh) || o === water || o === sky) return;
    if (o.name.startsWith('Buoy_')) floats.push(o);
    o.material.fog = false;
    o.material.side = T.FrontSide;
    o.receiveShadow = true;
    o.castShadow = o === hammer;
  });
  ctx.root.add(new T.HemisphereLight(0xd7f6ff, 0x6ecdeb, .76));
  return (time: number, angle: number) => {
    sea.uniforms.t.value = time;
    hammer.rotation.y = -angle;
    floats.forEach((o, i) => {
      o.position.y = spec.sea + .082 * Math.sin(time*2.8+i*3.1);
      o.rotation.z = .13 * Math.sin(time*2.2+i);
    });
  };
}
