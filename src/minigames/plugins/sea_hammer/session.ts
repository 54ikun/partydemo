import * as T from 'three';
import { definePresentation, type MinigamePresentationContext, type SoundClip } from '../../sdk';
import { runnerPosition, spawnRunners } from '../../kit/runner';
import { runnerPresentation } from '../../kit/runnerPresentation';
import { ThirdPersonCamera } from '../../kit/thirdPerson';
import { mountLagoon } from './lagoon';
import spec from './arena.json' with { type: 'json' };

type Round = { angle: number; players: { warning: boolean }[] };

class ShoulderCamera extends ThirdPersonCamera {
  briefing = true;
  private readonly view = { position: new T.Vector3(), lookAt: new T.Vector3() };
  private readonly right = new T.Vector3();

  constructor() {
    super({ distance: 8.15, height: 1.12, pitch: .30 });
  }

  override getPose(aspect: number) {
    const base = super.getPose(aspect), pose = this.view;
    pose.position.copy(base.position);
    pose.lookAt.copy(base.lookAt);
    const right = this.right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    if (this.briefing && aspect >= 1) {
      // Keep the player in the open portion beside the briefing panel.
      pose.position.lerp(pose.lookAt, -.22);
      pose.lookAt.addScaledVector(right, -.88 * aspect);
      pose.position.addScaledVector(right, 2.85);
    } else {
      const shoulder = Math.min(1, aspect * .78);
      pose.position.addScaledVector(right, 3.85 * shoulder);
      pose.lookAt.addScaledVector(right, 1.7 * shoulder);
    }
    return pose;
  }
}
const splashSound: SoundClip = audio => {
  const buffer = audio.createBuffer(1, 16000, 32000);
  const data = buffer.getChannelData(0);
  let noise = 0;
  for (let i = 0; i < data.length; i++) {
    const t = i / data.length;
    noise = .77 * noise + .23 * (Math.random() * 2 - 1);
    data[i] = (.07 * Math.sin(480 * t + 840 * t * t) + .77 * noise) * (1 - t) ** 3;
  }
  return buffer;
};

function ring(inner: number, outer: number, color: number) {
  const mesh = new T.Mesh(new T.RingGeometry(inner, outer, 48), new T.MeshBasicMaterial({
    color, toneMapped: false, transparent: true, depthWrite: false, fog: false,
  }));
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

function splash(ctx: MinigamePresentationContext) {
  const foam = ring(.84, 1, 0xffffff);
  const drops = new T.InstancedMesh(new T.IcosahedronGeometry(.107), foam.material, 14);
  ctx.root.add(foam, drops);
  ctx.onDispose(() => drops.dispose());
  const particle = new T.Object3D();
  return (x: number, z: number, age: number) => {
    const t = age / .46;
    foam.visible = drops.visible = t >= 0 && t < 1;
    if (!foam.visible) return;
    foam.position.set(x, spec.sea + .04, z);
    foam.material.opacity = 1 - t*t;
    foam.scale.setScalar(.26 + 1.3*t);
    for (let i = 0; i < drops.count; i++) {
      const r = .18 + (.56 + .21*(i%4))*t;
      particle.position.set(x + r*Math.sin(i*2.4), spec.sea + (3+i%5)*t*(1-t), z + r*Math.cos(i*2.4));
      particle.scale.set(.78, 1.9-t, .78);
      particle.updateMatrix();
      drops.setMatrixAt(i, particle.matrix);
    }
    drops.instanceMatrix.needsUpdate = true;
  };
}

export default definePresentation<Round>(ctx => {
  const runners = spawnRunners(ctx, 0);
  const thirdPerson = new ShoulderCamera();
  const local = Math.max(0, runners.findIndex(r => r.player.control === 'local'));
  const initialYaw = -Math.round(8 * local / runners.length) * Math.PI / 4;
  thirdPerson.follow(spec.radius*Math.sin(initialYaw), 0, spec.radius*Math.cos(initialYaw), initialYaw);
  const pose = runnerPresentation(ctx.networked, 0, .08);
  let draw: Awaited<ReturnType<typeof mountLagoon>>;
  const ready = mountLagoon(ctx).then(render => { draw = render; });
  const actors = runners.map(r => {
    r.rig.setHighlight(false);
    const shadow = ring(0, .49, 0x4c2622);
    shadow.material.opacity = .38;
    const halo = ring(.81, 1, 0xffee21);
    ctx.root.add(halo, shadow);
    return { halo, shadow, spray: splash(ctx), warned: false, splashed: false };
  });
  let angle = 0, demo = 0, lastTick = -1;
  let followed = local;
  return {
    ready, thirdPerson,
    present(dt, time, { state: s, events }) {
      const preview = s.tick === 0;
      thirdPerson.briefing = preview;
      const reset = lastTick <= 0 || s.tick - lastTick > 15;
      lastTick = s.tick;
      if (preview) demo += dt * 3.24;
      angle = preview ? demo : ctx.networked && !reset ? T.MathUtils.damp(angle, s.angle, 38, dt) : s.angle;
      draw(time, angle);
      if (events.some(e => e.type === 'eliminated' && s.tick - e.tick < 8)) ctx.sfx('hit');
      runners.forEach((r, i) => {
        const p = s.players[i], fx = actors[i];
        const { root } = r.rig;
        const age = p.alive ? 0 : s.elapsed - p.eliminatedAt;
        const flight = Math.min(1.4, age / spec.splashSec);
        const dx = (p.x*1.85 - p.z*1.52) / spec.radius;
        const dz = (p.z*1.85 + p.x*1.52) / spec.radius;
        const jump = p.jumpSerial > r.jumpSerial;
        r.x = p.x + dx*flight;
        r.z = p.z + dz*flight;
        r.y = p.alive ? p.y : p.y*(1-flight) + spec.sea*flight + 5.5*flight*(1-flight);
        r.vy = p.vy;
        r.alive = p.alive;
        r.grounded = p.grounded;
        r.jumpsUsed = p.jumpsUsed;
        r.jumpSerial = p.jumpSerial;
        root.rotation.y = Math.atan2(-p.x, -p.z);
        root.rotation.z = -flight * Math.sign(dx) * 3.65;
        root.visible = r.y > spec.sea - 2;
        let warning = p.warning;
        if (preview) {
          const delta = Math.atan2(p.z, p.x) - angle;
          const gap = Math.atan2(Math.sin(delta), Math.cos(delta));
          warning = gap > .18 && gap < .18 + 3.24*spec.warningSec;
          r.y = Math.max(0, 2.1*(1-(gap/1.15)**2));
          root.position.set(p.x, r.y, p.z);
          r.rig.updateMotion(time+i, r.y > 0 ? gap > 0 ? 'jump' : 'fall' : 'idle', 0, 1);
        } else {
          pose(r, s.tick, dt, time);
          if (i === local && jump) ctx.sfx('jump');
          if (i === local && warning && !fx.warned) ctx.sfx('keyPickup');
          fx.warned = warning;
        }
        fx.shadow.visible = p.alive;
        fx.shadow.position.set(p.x, .026, p.z);
        fx.shadow.scale.setScalar(1 - .17*Math.max(0, r.y));
        fx.halo.visible = p.alive;
        fx.halo.position.set(p.x, .035, p.z);
        fx.halo.scale.setScalar(warning ? 1.19 + .05*Math.sin(time*34) : .77);
        fx.halo.material.color.setHex(warning ? 0xffed00 : r.player.color);
        fx.spray(p.x + dx, p.z + dz, age - spec.splashSec);
        if (!fx.splashed && age >= spec.splashSec) {
          if (age < spec.splashSec + .15) ctx.sfx(splashSound);
          fx.splashed = true;
        }
      });
      const target = s.players[followed];
      if (!target.alive && s.elapsed - target.eliminatedAt > 1.1) {
        const next = s.players.findIndex(p => p.alive);
        if (next >= 0) { followed = next; thirdPerson.recenter(); }
      }
      const p = s.players[followed], r = runners[followed];
      const lift = r.alive ? r.y*(preview ? .22 : .38) : Math.max(-.8, r.y*.32);
      thirdPerson.follow(r.x, lift, r.z, Math.atan2(p.x, p.z));
    },
    getPlayerPosition: id => runnerPosition(runners, id),
  };
});
