import * as THREE from 'three';
import { definePresentation } from '../../sdk';
import { runnerPosition, spawnRunners } from '../../kit/runner';
import { ThirdPersonCamera } from '../../kit/thirdPerson';
import { mountCourse } from './arena';
import track from './terraces.json' with {type:'json'};
import './brief.css';

type Lava = {
  lava:number; top:number; voteUntil:number; teams:boolean;
  players:{floor:number;team:number;votes:number;yaw:number;angle:number;slope:number;punchAt:number;hitAt:number;grab:null|{at:number}}[];
};
const flat=(color:number)=>new THREE.MeshBasicMaterial({color,toneMapped:false});
const colors=[0x21f7fc,0xff3350];
class ClimbCamera extends ThirdPersonCamera {
  override getPose(aspect:number) { return {...super.getPose(aspect),zoom:.84}; }
}

function gauge() {
  const uniforms={surface:{value:0},player:{value:0},steps:{value:16},aspect:{value:1}};
  const bar=new THREE.Mesh(new THREE.PlaneGeometry(1,1),new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,depthTest:false,uniforms,
    vertexShader:`varying vec2 p;uniform float aspect;void main(){p=uv;gl_Position=vec4(-.924+position.x*.104/aspect,.04+position.y*.84,0.,1.);}`,
    fragmentShader:`varying vec2 p;uniform float surface,player,steps;void main(){
      float d=abs(p.x-.42),v=(p.y-.055)/.89;
      vec3 col=vec3(.024,.019,.068);float a=.9;
      if (d>.24 || abs(v-.5)>.535)a=0.;
      else if (d>.197 || abs(v-.5)>.526)col=vec3(1.);
      else if(v<surface)col=vec3(1.,.064,.003);
      if(abs(v-surface)<.006 && d<.2)col=vec3(1.,.78,.024);
      if(v>=0. && d<.10 && abs(fract(v*steps+.5)-.5)<.036)col=vec3(.86,.92,1.);
      if (abs(v-player)<(p.x-.24)*.063 && p.x>.24) {col=vec3(1.,.78,.008);a=1.;}
      gl_FragColor=vec4(col,a);
      #include <colorspace_fragment>
    }`,
  }));
  bar.frustumCulled=false;bar.renderOrder=100;
  return {bar,uniforms};
}

export default definePresentation<Lava>(ctx=>{
  const runners=spawnRunners(ctx,0);
  const local=Math.max(0,ctx.players.findIndex(p=>p.control==='local'));
  let draw:Awaited<ReturnType<typeof mountCourse>>;
  const ready=mountCourse(ctx).then(fn=>{draw=fn;});
  const camera=new ClimbCamera({distance:7.1,height:1.65,pitch:.21});
  const marker=new THREE.Mesh(new THREE.ConeGeometry(.17,.27,4),flat(0xffee48));
  const {bar,uniforms}=gauge();
  marker.rotation.z=Math.PI;ctx.root.add(marker,bar);
  const fx=runners.map((r,i)=>{
    r.rig.setHighlight(false);
    const shade=new THREE.Mesh(new THREE.CircleGeometry(.53,32),new THREE.MeshBasicMaterial({
      color:0x141c4c,transparent:true,opacity:.34,depthWrite:false}));
    const ring=new THREE.Mesh(new THREE.RingGeometry(.45,.52,32),flat(r.player.color));
    const badge=new THREE.Mesh(new THREE.OctahedronGeometry(.15),flat(0xffffff));
    const fist=new THREE.Mesh(new THREE.RingGeometry(.75,.86,24,1,-1.04,2.08),flat(i===local?0xffe560:0xfffcdf));
    fist.material.side=THREE.DoubleSide;
    const shock=new THREE.Mesh(new THREE.RingGeometry(.3,.39,10),flat(0xffdb5a));
    ctx.root.add(shade,ring,badge,fist,shock);
    return {shade,ring,badge,fist,shock};
  });
  const aim=new THREE.Vector3();let focus=local,last=0,followY=0;
  return {
    ready,thirdPerson:camera,
    getPlayerPosition:id=>runnerPosition(runners,id),
    present(dt,time,{state:s,events}) {
      const {players,tick,lava}=s,me=players[local];
      if (!players[focus].alive) {
        const ally=players.findIndex((p,i)=>p.alive && players[i].team===me.team);
        const next=ally>=0?ally:players.findIndex(p=>p.alive);
        if (next>=0) {focus=next;followY=players[next].y;camera.recenter();}
      }
      const p=players[focus],aspect=window.innerWidth/window.innerHeight;
      followY+= (p.y-followY)*(1-Math.exp(-dt*(p.grounded?17:11)));
      aim.set(p.x,Math.max(lava-.25,followY),p.z);
      if (!tick && aspect>=1) aim.x-=2.48;
      camera.follow(aim.x,aim.y,aim.z);
      const {position,lookAt}=camera.getPose(aspect);
      draw(time,lava,position,lookAt);
      bar.visible=tick>0 && !s.ended;
      uniforms.aspect.value=aspect;uniforms.steps.value=10;
      uniforms.surface.value=(lava-track.start)/(s.top-track.start);
      uniforms.player.value=Math.min(1,(p.y-track.start)/(s.top-track.start));
      marker.visible=me.alive;
      marker.position.set(me.x,me.y+2.13+.046*Math.sin(time*5),me.z);
      marker.rotation.y=time*2;
      let impact=false;
      runners.forEach((r,i)=>{
        const q=players[i],root=r.rig.root,{shade,ring,badge,fist,shock}=fx[i];
        const age=tick-q.punchAt,hit=tick-q.hitAt,grip=tick-(q.grab?.at??-100);
        const jumping=r.presentedJump!==q.jumpSerial;
        const out=q.alive?0:s.elapsed-q.eliminatedAt;
        root.position.set(q.x,q.y+.046-out*6,q.z);
        r.x=root.position.x;r.y=q.y;r.z=root.position.z;r.presentedJump=q.jumpSerial;
        root.visible=q.alive || out<.34;
        const basis=q.angle,yaw=q.yaw,turn=yaw-root.rotation.y;
        root.rotation.y+=Math.atan2(Math.sin(turn),Math.cos(turn))*(age<10 || !tick ? 1 : Math.min(1,dt*20));
        root.rotation.z=hit<16 ? .42*(1-hit/16) : 0;
        const speed=Math.hypot(q.vx,q.vz);
        const motion=!q.alive?'fall':hit<14?'dizzy':q.grab?'aim':age<20?'punch':
          !q.grounded?q.vy>0?'jump':'fall':s.ended?'victory':speed>.3?'run':'idle';
        r.rig.updateMotion(time+i,motion,Math.max(0,1-hit/16),Math.max(1,speed/3.8),jumping,.075);
        const color=s.teams?colors[q.team]:r.player.color;
        ring.material.color.setHex(color);
        shade.visible=ring.visible=q.alive && q.grounded;
        shade.position.set(r.x,q.y+.056,r.z);ring.position.copy(shade.position);ring.position.y+=.008;
        shade.rotation.set(-Math.PI/2+Math.atan(q.slope),basis,0,'YXZ');ring.rotation.copy(shade.rotation);
        badge.visible=q.alive && (s.teams || q.votes>=2 && tick<s.voteUntil);
        badge.position.set(r.x,q.y+(i===local?2.52:2.04),r.z);
        badge.material.color.setHex(s.teams?color:0xffffff);
        fist.visible=q.alive && age<13 && hit>=14;
        fist.position.set(r.x+Math.sin(yaw)*.48,q.y+.9,r.z+Math.cos(yaw)*.48);
        fist.rotation.set(-Math.PI/2,yaw,-Math.PI/2,'YXZ');
        fist.scale.setScalar(.49+1.17*Math.sin(Math.PI*age/13));
        shock.visible=hit<12 || grip<10 || (!q.alive && out<.31);
        shock.material.color.setHex(grip<10?0x6bffef:0xffda42);
        shock.position.set(r.x,q.alive?q.y+1:lava+.07,r.z);
        shock.scale.setScalar(q.alive ? .7+Math.min(hit,grip)*.13 : .8+out*9);
        if (shock.visible) {
          if (q.alive) shock.lookAt(ctx.root.localToWorld(position.clone()));
          else shock.rotation.set(-Math.PI/2,0,0);
        }
        impact ||= q.hitAt>last;
        if (i===local && jumping) ctx.sfx('jump');
      });
      if (events.some(e=>e.type==='eliminated')) ctx.sfx('explosion');
      else if (impact) ctx.sfx('hit');
      else if ((me.grab?.at??-1)>last) ctx.sfx('keyPickup');
      else if (me.punchAt>last) ctx.sfx('step');
      last=tick;
    },
  };
});
