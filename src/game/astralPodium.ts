import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const stands = [[0,1.84,0],[-2.52,1.24,.18],[2.52,.96,.18]];
export function podiumPlace(rank: number, count: number) {
  const x = (rank-3-(count-4)/2)*2.04;
  const [u,y,z] = stands[rank] ?? [x,.08,2.86-.035*x*x];
  return new T.Vector3(u,y,60+z);
}

export function buildAstralPodium() {
  const group = new T.Group();
  group.position.z = 60;
  const gold=0xffc459, ivory=0xffefbc, teal=0x168c94, blue=0x203455, ink=0x14213b;
  const parts:T.BufferGeometry[]=[];
  const pi=Math.PI;
  function put(g:T.BufferGeometry,c:number,x:number,y:number,z:number) {
    const part=g.index?g.toNonIndexed():g;
    part.deleteAttribute('uv');
    part.translate(x,y,z);
    const rgb=new T.Color(c);
    const colors=new T.BufferAttribute(new Float32Array(part.attributes.position.count*3),3);
    for(let i=0;i<colors.count;i++) colors.setXYZ(i,rgb.r,rgb.g,rgb.b);
    part.setAttribute('color',colors);
    parts.push(part);
  }
  function drum(x:number,y:number,z:number,r:number,h:number,c:number,b=r){
    put(new T.CylinderGeometry(r,b,h,48),c,x,y,z);
  }
  function ring(x:number,y:number,z:number,r:number,t:number,c:number,vertical=false){
    put(new T.TorusGeometry(r,t,6,72).rotateX(vertical?0:pi/2),c,x,y,z);
  }
  function gem(x:number,y:number,z:number,r:number,c:number){
    put(new T.OctahedronGeometry(r).scale(1,1.65,1),c,x,y,z);
  }
  // Concentric inlays and angular cliffs echo the board's floating islands.
  drum(0,-1.7,0,7.9,2.75,blue,5.6);
  drum(0,-.24,0,7.92,.32,gold);
  drum(0,-.08,0,7.86,.16,teal);
  drum(0,.012,0,5.8,.02,blue);
  for(const r of [4.84,5.65,6.04,7.5])ring(0,.024,0,r,.039,gold);
  for(let i=0;i<48;i++){
    const a=i*pi/24;
    put(new T.BoxGeometry(.064,.04,i%4?.32:.84).rotateY(a),ivory,6.8*Math.sin(a),.02,6.8*Math.cos(a));
    if(i%2===0)gem(7*Math.sin(a),-1.8,7*Math.cos(a),1.16,i%4?0x37587f:0x516795);
  }
  stands.forEach(([x,h,z],i)=>{
    const metal=[gold,0xc9eaff,0xf39151][i];
    drum(x,(h-.05)/2,z,1.18,h-.05,ink,1.25);
    drum(x,h/2,z,1.2,h-.28,blue,1.23);
    for(const y of [.12,h-.12])drum(x,y,z,1.26,.12,metal);
    drum(x,h-.025,z,1.14,.05,i?teal:0xdc643d);
    ring(x,h,z,1.05,.042,ivory);
    for(let j=0;j<=i;j++)put(new T.BoxGeometry(.105,.48,.08),metal,x+(j-i/2)*.205,h/2,z+1.226);
    for(const sign of [-1,1])gem(x+sign*.63,h/2,z+1.06,.1,metal);
  });
  // A brass, enamelled celestial dial behind the champion.
  for(const r of [3.45,3.71,4.2])ring(0,1.14,-3.7,r,r===3.71?.23:.06,r===3.71?blue:gold,true);
  for(let i=0;i<48;i++){
    const a=i*pi/24;
    put(new T.BoxGeometry(.075,i%4?.23:.58,.12).rotateZ(-a),i%4?ivory:gold,3.77*Math.sin(a),1.14+3.77*Math.cos(a),-3.46);
  }
  for(const sign of [-1,1]){
    for(let i=0;i<3;i++){
      const x=sign*(4.2+i*1.2),h=4.9-i*.74,z=-3+i*1.34;
      drum(x,h/2,z,.18,h,blue,.28);
      for(const y of [.24,h-.21])drum(x,y,z,.38,.26,gold,.45);
      gem(x,h+.38,z,.32,0x62f3e8);
      if(i===2)continue;
      const c=i?0x16948f:0xc94347;
      put(new T.BoxGeometry(1.03,2.52,.1),c,x,h-1.66,z+.25);
      for(const dx of [-.48,.48])put(new T.BoxGeometry(.04,2.5,.05),gold,x+dx,h-1.66,z+.31);
      gem(x,h-1.58,z+.39,.31,ivory);
      put(new T.ConeGeometry(.73,.74,4).rotateY(pi/4).rotateZ(pi),c,x,h-3.27,z+.25);
    }
    for(let i=0;i<16;i++){
      const a=i*2.4;
      put(new T.DodecahedronGeometry(1).scale(2.35,1.25,2.1),i%2?0xfff9ea:0xd2f0ff,
        sign*(9+3*Math.cos(a)),.35+1.14*Math.sin(a),-5+i%5);
    }
    for(let i=0;i<12;i++){
      const a=i*pi/12;
      put(new T.SphereGeometry(1.38,4,12,a,pi/12).scale(1,1.22,1),i%2?ivory:sign<0?0xff5944:teal,sign*9.2,4.3,-6);
    }
    drum(sign*9.2,2.25,-6,.36,.46,0xa96338,.26);
    drum(sign*9.2,2.5,-6,.42,.09,gold);
  }
  const body=new T.Mesh(mergeGeometries(parts),new T.MeshStandardMaterial({vertexColors:true,roughness:.7}));
  group.add(body);
  const flakes=new T.InstancedMesh(new T.BoxGeometry(.092,.19,.018),new T.MeshBasicMaterial(),96);
  const particle=new T.Object3D();
  for(let i=0;i<flakes.count;i++)flakes.setColorAt(i,new T.Color([gold,ivory,0xff5658,0x67eeda][i%4]));
  flakes.frustumCulled=false;
  group.add(flakes);
  function update(time:number){
    if(!group.visible)return;
    for(let i=0;i<flakes.count;i++){
      const t=time*(.8+i%7*.12);
      particle.position.set((i*7.93%18)-9+Math.sin(t+i)*.62,8-((i*3.72+t)%9),-4+i*1.13%7);
      particle.rotation.set(i+t*3,t*2,i+time);
      particle.updateMatrix();
      flakes.setMatrixAt(i,particle.matrix);
    }
    flakes.instanceMatrix.needsUpdate=true;
  }
  return {group,update,dispose:()=>flakes.dispose()};
}
