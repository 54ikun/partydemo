import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { MinigamePresentationContext } from '../../sdk';
import url from './caldera.glb?url';
import track from './terraces.json' with {type:'json'};

function molten() {
  return new THREE.ShaderMaterial({
    uniforms:{time:{value:0}},
    vertexShader:`varying vec3 p;
      void main(){p=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec3 p; uniform float time;
      float hash(vec2 n){vec3 v=fract(n.xyx*.1031);v+=dot(v,v.yzx+33.33);return fract((v.x+v.y)*v.z);}
      float noise(vec2 n){
        vec2 i=floor(n), f=fract(n); f=f*f*(3.-2.*f);
        return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
      }
      void main(){
        vec2 q=p.xz*.52;
        q+=.79*vec2(noise(q*.78+time*.37),noise(q*.65-time*.3));
        float cell=noise(q+vec2(time*.24,0.))*.7+noise(q*2.8-time*.27)*.22+noise(q*6.+time*.5)*.08;
        float f=abs(cell-.48);
        vec3 c=mix(vec3(.64,.016,.026),vec3(1.,.11,.007),1.-smoothstep(.04,.34,f));
        c=mix(c,vec3(1.,.55,.02),1.-smoothstep(.008,.068,f));
        c=mix(c,vec3(1.,.92,.33),1.-smoothstep(.0,.018,f));
        gl_FragColor=vec4(mix(c,vec3(1.,.39,.15),smoothstep(18.,84.,1./gl_FragCoord.w)),1.);
        #include <colorspace_fragment>
      }`,
  });
}

export async function mountCourse(ctx:MinigamePresentationContext) {
  const response=await fetch(url,{signal:ctx.signal});
  if (!response.ok) throw new Error(`熔岩塔加载失败 ${response.status}`);
  const loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const {scene}=await loader.parseAsync(await response.arrayBuffer(),'');
  if (ctx.signal.aborted) {
    scene.traverse(o=>{if (o instanceof THREE.Mesh) {o.geometry.dispose();o.material.dispose();}});
    ctx.signal.throwIfAborted();
  }
  ctx.root.add(scene);
  const lake=scene.getObjectByName('Lava');
  if (!(lake instanceof THREE.Mesh)) throw new Error('缺少熔岩液面');
  const lava=molten();
  const level={value:track.start};
  const foam=new THREE.ShaderMaterial({vertexColors:true,uniforms:{level},
    vertexShader:`varying vec3 tint;varying vec3 n;varying vec3 pos;
      void main(){tint=color.rgb;n=normal;pos=position;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec3 tint;varying vec3 n;varying vec3 pos;
      uniform float level;
      void main(){
        vec3 N=normalize(n);
        float key=max(0.,dot(N,normalize(vec3(-.48,.78,.36))));
        float heat=exp(-.7*max(0.,pos.y-level));
        vec3 c=tint*(vec3(.52,.59,.74)+key*vec3(.69,.6,.48));
        c+=vec3(.67,.085,.015)*heat*(1.-.7*N.y);
        c=mix(c,vec3(.65,.94,1.),smoothstep(20.,92.,1./gl_FragCoord.w)*.8);
        gl_FragColor=vec4(c,1.);
        #include <colorspace_fragment>
      }`});
  const faded=foam.clone(); faded.uniforms.level=level;
  faded.transparent=true;faded.depthWrite=false;
  faded.fragmentShader=faded.fragmentShader.replace('vec4(c,1.)','vec4(c,.12)');
  const pieces:{mesh:THREE.Mesh;box:THREE.Box3}[]=[];
  const materials=new Set<THREE.Material>();
  scene.updateMatrixWorld(true);
  scene.traverse(o=>{
    if (!(o instanceof THREE.Mesh)) return;
    materials.add(o.material);
    o.material=o===lake?lava:foam;
    if (o.name.startsWith('Prop_')) {
      o.geometry.computeBoundingBox();
      pieces.push({mesh:o,box:o.geometry.boundingBox!.clone()});
    }
  });
  materials.forEach(m=>m.dispose());
  const sky=new THREE.Mesh(new THREE.SphereGeometry(115,40,20),new THREE.ShaderMaterial({
    side:THREE.BackSide,depthWrite:true,
    vertexShader:`varying float h;void main(){h=position.y/115.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying float h;void main(){
      gl_FragColor=vec4(mix(vec3(.73,.96,1.),vec3(.046,.52,.99),smoothstep(-.18,.38,h)),1.);
      #include <colorspace_fragment>
    }`,
  }));
  sky.renderOrder=2;ctx.root.add(sky);
  const sparks=new THREE.InstancedMesh(new THREE.OctahedronGeometry(1),new THREE.MeshBasicMaterial({toneMapped:false}),240);
  sparks.frustumCulled=false;
  const matrix=new THREE.Matrix4();
  for(let i=0;i<sparks.count;i++)sparks.setColorAt(i,new THREE.Color(i%3 ? 0xff9225:0xfff05a));
  ctx.root.add(sparks);ctx.onDispose(()=>sparks.dispose());
  const ray=new THREE.Raycaster(),point=new THREE.Vector3();
  const origin=new THREE.Vector3(),direction=new THREE.Vector3();
  return (time:number,y:number,eye:THREE.Vector3,focus:THREE.Vector3)=>{
    level.value=lake.position.y=y;lava.uniforms.time.value=time;
    sky.position.y=focus.y;
    origin.copy(eye);ctx.root.localToWorld(origin);
    ray.set(origin,direction.subVectors(focus,eye).normalize());
    ray.far=eye.distanceTo(focus)-.12;
    const localRay=new THREE.Ray(eye,direction);
    const distance=eye.distanceToSquared(focus);
    for(const {mesh,box} of pieces) {
      mesh.visible=box.max.y>y;
      if (!mesh.visible) continue;
      const blocked=localRay.intersectBox(box,point) && point.distanceToSquared(eye)<distance &&
        (box.containsPoint(eye) || ray.intersectObject(mesh,false).length>0);
      mesh.material=blocked ? faded : foam;
    }
    for(let i=0;i<sparks.count;i++) {
      const u=(i*.618+time*(.24+.034*(i%7)))%1,a=i*2.4,r=3+i%17;
      const size=(.028+.014*(i%4))*Math.sin(Math.PI*u);
      matrix.makeScale(size,1.8*size,size).setPosition(Math.cos(a)*r+Math.sin(i+time*2)*.46,y+u*(2+i%6),Math.sin(a)*r);
      sparks.setMatrixAt(i,matrix);
    }
    sparks.instanceMatrix.needsUpdate=true;
  };
}
