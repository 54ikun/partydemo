import * as THREE from 'three';
import { definePresentation, type CharacterMotion, type MinigameFrame, type MinigamePresentationContext } from '../../sdk';
import { spawnRunners, runnerPosition } from '../../kit/runner';
import { groundShade, mountForge, sideView, type Roller } from './arena';
import { fx } from './sounds';
import spec from './arena.json' with { type: 'json' };
import crouch from './crouch.json' with { type: 'json' };

const lowRoot = new THREE.Vector3().fromArray(crouch.root);
const lowPose = Object.entries(crouch.rotations).map(([name, values]) => ({
  name, target: new THREE.Quaternion().fromArray(values).normalize(),
}));
const { holdTicks, riseTicks } = spec.crouch;
const demoSpeed = 4.8;
const splashDelay = .58;

// Sample the same timeline as the collision check, even if a render spans several ticks.
function crouchWeight(age: number) {
  if (age < 0 || age >= holdTicks + riseTicks) return 0;
  return age < holdTicks ? THREE.MathUtils.smoothstep(age + 1, 0, .09 * 60)
    : 1 - THREE.MathUtils.smoothstep(age - holdTicks + 1, 0, riseTicks);
}

function bindCrouch(root: THREE.Object3D) {
  const joints = lowPose.map(({ name, target }) => {
    const bone = root.getObjectByName(name);
    if (!bone) throw new Error(`下蹲动作缺少骨骼：${name}`);
    return { bone, target, base: bone.quaternion.clone() };
  });
  const pivot = root.getObjectByName('Root')!;
  const basePosition = pivot.position.clone();
  return {
    // Restore the mixer sample, including tracks that didn't change this frame.
    restore() {
      pivot.position.copy(basePosition);
      for (const { bone, base } of joints) bone.quaternion.copy(base);
    },
    blend(weight: number) {
      basePosition.copy(pivot.position);
      pivot.position.lerp(lowRoot, weight);
      for (const { bone, target, base } of joints) {
        base.copy(bone.quaternion);
        if (bone.name === 'Head') bone.rotateX(-.11);
        bone.quaternion.slerp(target, weight);
      }
    },
  };
}

type SpikePlayer = { crouchUntil: number; hitTick: number; hits: number; passed: number };
type SpikeState = {
  rollers: (Roller & { speed: number })[];
  players: SpikePlayer[];
};

function localFeedback(ctx: MinigamePresentationContext) {
  const seat = ctx.players.findIndex(p => p.control === 'local');
  type State = MinigameFrame<SpikeState>['state'];
  let last: State | undefined;
  let warned = 0, streak = 0;
  return (state: State) => {
    if (seat < 0 || state.tick === last?.tick) return;
    const p = state.players[seat], prev = last?.players[seat];
    const previousTick = last?.tick ?? 0;
    last = state;
    // Don't replay old actions when joining an already running round.
    if (!prev && state.tick > 6) return;
    if (p.hits > (prev?.hits ?? 0)) {
      streak = 0;
      ctx.sfx(fx.hit);
      if (!p.alive) ctx.sfx(fx.fall);
    }
    if (!p.alive) {
      const splash = p.hitTick + Math.ceil(splashDelay * 60);
      if (previousTick < splash && state.tick >= splash) ctx.sfx(fx.splash);
      return;
    }
    const next = state.rollers.find(r => r.id > p.passed);
    if (next && next.id > warned && (next.z - p.z) / next.speed <= .5) {
      warned = next.id;
      ctx.sfx(next.high ? fx.gold : fx.silver);
    }
    if (p.hits !== (prev?.hits ?? 0)) return;
    if (p.jumpSerial > (prev?.jumpSerial ?? 0)) ctx.sfx(fx.jump);
    if (prev && !prev.grounded && p.grounded) ctx.sfx(fx.land);
    if (p.crouchUntil > (prev?.crouchUntil ?? 0)) ctx.sfx(fx.duck);
    if ((p.score ?? 0) > (prev?.score ?? 0)) ctx.sfx(fx.score[streak++ % fx.score.length]);
  };
}

export default definePresentation<SpikeState>(ctx => {
  const runners = spawnRunners(ctx, 0);
  const feedback = localFeedback(ctx);
  const count = runners.length;
  const view = sideView();
  let drawArena: Awaited<ReturnType<typeof mountForge>>;
  const ready = mountForge(ctx, view).then(draw => { drawArena = draw; });
  const actors = runners.map(r => {
    const local = r.player.control === 'local';
    const shade = groundShade(ctx.root, 1.86, 1.25);
    const marker = local ? new THREE.Mesh(new THREE.ConeGeometry(.18,.29,4), new THREE.MeshBasicMaterial({ color: 0xffef5a, toneMapped: false })) : null;
    const halo = local ? new THREE.Mesh(new THREE.RingGeometry(.58,.72,48),new THREE.MeshBasicMaterial({
      color: 0xffd348, side: THREE.DoubleSide, toneMapped: false,
    })) : null;
    if (marker && halo) {
      r.rig.setHighlight(false);
      ctx.root.add(halo);
      marker.rotation.z = Math.PI;
      ctx.root.add(marker);
    }
    const shock = new THREE.Mesh(new THREE.RingGeometry(.84,1,32), new THREE.MeshBasicMaterial({
      transparent: true, side: THREE.DoubleSide, depthWrite: false, toneMapped: false,
    }));
    shock.visible = false;
    ctx.root.add(shock);
    let low: ReturnType<typeof bindCrouch> | undefined;
    function pose(time: number, bend: number, hit: number, preview = false) {
      const { root } = r.rig;
      root.visible = r.y > spec.lava - 1.5;
      const airborne = r.alive && !r.grounded;
      const rising = r.vy > 0;
      if (r.wasAirborne && r.grounded) r.landUntil = time+.17;
      r.wasAirborne = airborne;
      const motion: CharacterMotion = !r.alive ? 'fall' : airborne ? rising ? 'jump' : 'fall'
        : time < r.landUntil ? 'land' : 'idle';
      const jumping = !preview && r.jumpSerial !== r.presentedJump;
      r.presentedJump = r.jumpSerial;
      low?.restore();
      r.rig.updateMotion(time+r.player.slot, motion, hit, 1, jumping, .085);
      low ??= bindCrouch(root);
      low.blend(bend);
      root.rotation.x = -hit*.19;
      root.rotation.y = .22 + Math.sin(time*1.7+r.player.slot)*.04;
      const x = r.x, z = view.z(x,r.z);
      root.position.set(x, r.y+.19*Math.sin(Math.PI*hit), z);
      shade.rotation.x = -Math.PI/2;
      shock.rotation.copy(shade.rotation);
      shade.visible = r.alive;
      shade.position.set(x,.045,z);
      shade.scale.setScalar(1 - .2*Math.max(0,r.y));
      if (marker && halo) {
        halo.rotation.copy(shade.rotation);
        halo.visible = r.alive;
        halo.position.set(x,.06,z);
        marker.visible = r.alive;
        marker.position.set(x,r.y+2.08-.49*bend+.05*Math.sin(time*5),z-.06+.63*bend);
        marker.rotation.y = time*2;
      }
    }
    return {
      demo(time: number, rolls: Roller[]) {
        r.x = (r.player.slot - (count-1)/2)*spec.spacing;
        r.z = spec.start;
        const near = rolls.find(w => Math.abs(w.z - r.z) < 1.56);
        const distance = near ? near.z - r.z : 0;
        r.y = near && !near.high ? 1.6*(1-(distance/1.56)**2) : 0;
        r.vy = distance;
        r.grounded = r.y === 0;
        const age = (holdTicks + riseTicks) / 2 - distance / demoSpeed * 60;
        pose(time,near?.high ? crouchWeight(age) : 0,0,true);
      },
      play(time: number, dt: number, p: Pick<typeof r,'x'|'y'|'z'|'vy'|'grounded'|'alive'|'jumpSerial'> &
        SpikePlayer, tick: number) {
        const initial = tick <= 3 || !ctx.networked;
        r.x = p.x;
        r.z = initial ? p.z : THREE.MathUtils.damp(r.z,p.z,36,dt);
        r.y = initial ? p.y : THREE.MathUtils.damp(r.y,p.y,36,dt);
        r.vy = p.vy;
        r.grounded = p.grounded;
        r.jumpSerial = p.jumpSerial;
        r.alive = p.alive;
        const age = (tick-p.hitTick)/60;
        const pulse = p.alive ? age/.32 : (age-splashDelay)/.48;
        shock.visible = pulse >= 0 && pulse < 1;
        if (shock.visible) {
          const x = r.x;
          shock.position.set(x, p.alive ? .093 : spec.lava+.04, view.z(x,p.alive ? r.z : spec.edge-1.5));
          shock.scale.setScalar(.38+pulse*1.12);
          shock.material.color.setHex(p.alive ? 0xff4937 : 0xffed50);
          shock.material.opacity = 1-pulse;
        }
        const bend = p.crouchUntil ? crouchWeight(tick - p.crouchUntil + holdTicks) : 0;
        pose(time,bend,Math.max(0,1-age/.32));
      },
    };
  });

  let demoTime = 0;
  let previous: Roller[] = [];
  return {
    ready,
    preview(dt,time) {
      demoTime += dt;
      const rolls = [false,true,false,false,true,true].map((high,i) => ({ id: i, high,
        z: spec.entry - (demoTime*demoSpeed + demoSpeed + i*5)%30 }));
      drawArena(time,rolls);
      for (const actor of actors) actor.demo(time,rolls);
    },
    present(dt,time,{ state }) {
      feedback(state);
      if (ctx.networked) {
        // Match the characters' smoothing and keep each roller's own track when
        // the previous one leaves the platform and its array slot is reused.
        previous = state.rollers.map(r => {
          const last = previous.find(old => old.id === r.id);
          return { ...r, z: last ? THREE.MathUtils.damp(last.z,r.z,36,dt) : r.z };
        });
        drawArena(time,previous);
      } else drawArena(time,state.rollers);
      actors.forEach((actor,i) => actor.play(time,dt,state.players[i],state.tick));
    },
    getCameraPose: view.camera,
    getPlayerPosition: id => runnerPosition(runners,id),
  };
});
