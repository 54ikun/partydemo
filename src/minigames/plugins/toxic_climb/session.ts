import * as THREE from 'three';
import { definePresentation } from '../../sdk';
import { runnerPosition, spawnRunners } from '../../kit/runner';
import { ThirdPersonCamera } from '../../kit/thirdPerson';
import { mountShaft } from './arena';
import shaft from './shaft.json' with { type: 'json' };

type ClimbState = {
  water: number;
  players: { yaw: number; punchAt: number; hitAt: number; best: number }[];
};
const top = shaft.rows.length - 1;

export default definePresentation<ClimbState>(ctx => {
  const runners = spawnRunners(ctx,0);
  const local = Math.max(0,ctx.players.findIndex(p => p.control === 'local'));
  let draw: Awaited<ReturnType<typeof mountShaft>>;
  const ready = mountShaft(ctx).then(update => { draw = update; });
  const marker = new THREE.Mesh(new THREE.ConeGeometry(.21,.32,4),
    new THREE.MeshBasicMaterial({ color: 0xffef50, toneMapped: false }));
  marker.rotation.z = Math.PI;
  ctx.root.add(marker);
  const effects = runners.map((r,i) => {
    r.rig.setHighlight(false);
    const shade = new THREE.Mesh(new THREE.CircleGeometry(.52,20),new THREE.MeshBasicMaterial({
      color: 0x081223, transparent: true, opacity: .52, depthWrite: false,
    }));
    shade.rotation.x = -Math.PI/2;
    const arc = new THREE.Mesh(new THREE.RingGeometry(.87,1,24,1,-.92,1.84),
      new THREE.MeshBasicMaterial({ color: i === local ? 0xffe542 : 0xffffff, side: THREE.DoubleSide, toneMapped: false }));
    const shock = new THREE.Mesh(new THREE.RingGeometry(.72,1,10),new THREE.MeshBasicMaterial({
      color: 0xff6635, transparent: true, depthWrite: false, toneMapped: false,
    }));
    ctx.root.add(shade,arc,shock);
    return { shade,arc,shock };
  });
  const camera = new ThirdPersonCamera({distance: 8.6, pitch: .43, height: 1.25});
  const aim = new THREE.Vector3();
  let lastTick = -1, best = 0, following = local;
  return {
    ready,
    thirdPerson: camera,
    getPlayerPosition: id => runnerPosition(runners,id),
    present(dt,time,{state,events}) {
      const { players,tick,water } = state;
      const me = players[local];
      if (!players[following].alive) {
        const next = players.findIndex(p => p.alive);
        if (next>=0) following = next;
      }
      const target = players[following];
      aim.set(target.x,target.y,target.z);
      if (!tick) aim.set(-2.8,.45,1.15);
      camera.follow(aim.x,aim.y,aim.z);
      const {position,lookAt} = camera.getPose(window.innerWidth/window.innerHeight);
      draw(time,water,position,lookAt);
      marker.visible = me.alive;
      marker.position.set(me.x,me.y+2.18+.045*Math.sin(time*6),me.z);
      marker.rotation.y = time*2;
      let impact = events.some(e=>e.type==='eliminated');
      runners.forEach((r,i) => {
        const p = players[i], root = r.rig.root;
        const { shade,arc,shock } = effects[i];
        const hitAge = tick-p.hitAt, punchAge = tick-p.punchAt;
        const hit = Math.max(0,1-hitAge/18);
        const sinceOut = state.elapsed-p.eliminatedAt;
        r.x = p.x; r.y = p.y; r.z = p.z;
        root.visible = p.alive || sinceOut < .42;
        root.position.set(p.x,p.y+.035-(p.alive ? 0 : sinceOut*5),p.z);
        const yaw = p.yaw-root.rotation.y;
        root.rotation.y += Math.atan2(Math.sin(yaw),Math.cos(yaw))*(!tick || punchAge<10 ? 1 : Math.min(1,dt*21));
        root.rotation.z = hit*.46;
        const speed = Math.hypot(p.vx,p.vz);
        const motion = !p.alive ? 'fall' : hit ? 'dizzy' : punchAge < 21 ? 'punch'
          : !p.grounded ? 'fall' : state.ended ? 'victory' : speed>.3 ? 'run' : 'idle';
        r.rig.updateMotion(time+i,motion,hit,Math.max(1,speed/3));
        shade.visible = p.grounded && p.alive;
        shade.position.set(p.x,p.y+.055,p.z);
        shade.rotation.x = -Math.PI/2+(p.y%shaft.rise>.001 ? Math.atan(shaft.rise/(shaft.stride-shaft.depth)) : 0);
        arc.visible = p.alive && punchAge < 13 && !hit;
        arc.position.set(p.x,p.y+.94,p.z);
        arc.rotation.set(-Math.PI/2,p.yaw,-Math.PI/2,'YXZ');
        const radius = .5+Math.sin(Math.PI*punchAge/13)*1.17;
        arc.scale.setScalar(radius);
        shock.visible = hitAge < 14;
        shock.material.opacity = 1-hitAge/14;
        shock.scale.setScalar(.3+hitAge*.068);
        shock.position.set(p.x,p.y+1,p.z);
        if (shock.visible) shock.lookAt(ctx.root.localToWorld(position.clone()));
        if (p.hitAt>lastTick) impact = true;
      });
      if (impact) ctx.sfx('hit');
      else if (me.best>best) ctx.sfx(me.best===top ? 'chestFanfare' : 'keyPickup');
      else if (me.punchAt>lastTick) ctx.sfx('step');
      best = me.best;
      lastTick = tick;
    },
  };
});
