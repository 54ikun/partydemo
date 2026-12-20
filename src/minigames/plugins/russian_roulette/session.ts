import * as T from 'three';
import { definePresentation } from '../../sdk';
import { runnerPosition, spawnRunners } from '../../kit/runner';
import { runnerPresentation } from '../../kit/runnerPresentation';
import { mount, prompt, ring } from './arena';
import spec from './arena.json' with { type: 'json' };

type Round = {
  round: number; phase: 'spin' | 'aim' | 'hit';
  clock: {start: number; end: number}; target: number | null;
  danger: number | null; victims: number[];
  pads: {x: number; z: number}[];
};

export default definePresentation<Round>(ctx => {
  const runners = spawnRunners(ctx,0);
  const local = runners.findIndex(r => r.player.control === 'local');
  const pose = runnerPresentation(ctx.networked);
  const camera = {position:new T.Vector3(),lookAt:new T.Vector3(),orthographicHeight:20};
  const message = prompt(ctx);
  let arena: Awaited<ReturnType<typeof mount>>;
  const ready = mount(ctx).then(result => { arena = result; });
  const arrow = new T.Mesh(new T.CircleGeometry(.33,3,-Math.PI/2),new T.MeshBasicMaterial({color:0xffe342,toneMapped:false}));
  arrow.rotation.x = -Math.atan2(19,17);
  ctx.root.add(arrow);
  const fx = runners.map((r,i) => {
    r.rig.setHighlight(false);
    const shadow = ring(0,.56,0x101426);
    shadow.material.transparent = true;
    shadow.material.opacity = .45;
    const mark = ring(.52,i===local ? .68 : .6,i===local ? 0xffe342 : r.player.color);
    ctx.root.add(mark,shadow);
    return {mark,shadow};
  });
  const point = new T.Vector3();
  let last = -1, jumps = 0, angle = 0;
  return {
    ready,
    getPlayerPosition: id => runnerPosition(runners,id),
    getCameraPose(aspect,preview) {
      const side = preview && aspect > 1;
      const h = Math.max(21.6,(side ? 31 : 18.8)/aspect);
      const x = side ? -.19*h*aspect : 0, z = preview && !side ? -h*.2 : .36;
      camera.orthographicHeight = h;
      const center = 2.45;
      camera.lookAt.set(x,center,z);
      camera.position.set(x,center+19,z+17);
      const sign = message.sign;
      sign.rotation.x = -Math.atan2(19,17);
      const w = Math.min(h*aspect*.78,h*.54);
      sign.scale.set(w,w*144/1024,1);
      const y = h*(aspect < 1 ? .27 : .431);
      sign.position.set(aspect < 1 ? 0 : .105*h*aspect, center+y*17/Math.hypot(17,19),z-y*19/Math.hypot(17,19));
      return camera;
    },
    present(dt,time,{state:s}) {
      const {phase,clock,tick} = s;
      const age = (tick-clock.start)/60;
      const me = s.players[local];
      const target = runners.find(r => r.player.id === s.target);
      const name = s.target === me?.id ? '你' : Array.from(target?.player.name ?? '').slice(0,7).join('');
      const danger = s.danger === null ? null : s.pads[s.danger];
      const seconds = (Math.ceil((clock.end-tick)/6)/10).toFixed(1);
      message.sign.visible = tick > 0;
      const status = phase === 'spin' ? (s.practice ? `第 ${s.round}/3 轮 · 转枪中` : '转枪点名中…')
        : phase === 'aim' ? `${s.practice ? '跳离红台' : `锁定 ${name}`}  ${seconds} 秒`
        : !s.victims.length ? '成功避开！' : !s.practice && !s.players.some(p=>p.alive) ? '同台命中 · 全员出局'
        : `${(s.danger ?? 0)+1} 号台 · ${s.victims.length} 人出局`;
      message.draw(status,phase === 'aim' || (phase === 'hit' && !!s.victims.length));
      if (me && me.jumpSerial > jumps) { jumps = me.jumpSerial; ctx.sfx('jump'); }
      if (last !== clock.start && tick && tick-clock.start < 12) {
        if (phase === 'aim') ctx.sfx('laser');
        else if (phase === 'hit') ctx.sfx('cannonFire');
        else if (phase === 'spin') ctx.sfx('click');
      }
      last = clock.start;
      arena.blast(danger?.x ?? 0,danger?.z ?? 0,phase === 'hit' ? age : -1);
      arena.pads.forEach(({pad,halo,alert},i) => {
        const slot = s.pads[i];
        pad.position.set(slot.x,0,slot.z);
        const risk = s.danger === i;
        alert.visible = risk;
        alert.material.opacity = .65+.18*Math.sin(age*16);
        halo.material.color.setHex(risk ? 0xff1632 : 0xffdb72);
        halo.scale.setScalar(risk ? 1.04+.04*Math.sin(age*16) : 1);
      });
      runners.forEach((r,i) => {
        const p = s.players[i], root = r.rig.root;
        const t = p.alive ? 0 : Math.min(1,(s.elapsed-p.eliminatedAt)/.68);
        r.x = p.x; r.z = p.z; r.y = p.y+.04; r.alive = p.alive;
        r.grounded = p.grounded; r.vy = p.vy; r.jumpsUsed = p.jumpsUsed; r.jumpSerial = p.jumpSerial;
        pose(r,tick,dt,time);
        if (!tick || phase === 'spin') root.rotation.y = 0;
        root.visible = t < 1;
        if (!p.alive) {
          root.position.set(p.x*(1+t*.28),p.y+1.65*Math.sin(t*Math.PI)-3.4*t*t,p.z*(1+t*.28));
          root.rotation.z = t*Math.PI*2;
          root.scale.setScalar(1-t*t);
        }
        const {shadow,mark} = fx[i];
        const overDeck = s.pads.some(pad=>Math.hypot(root.position.x-pad.x,root.position.z-pad.z)<=spec.pad);
        shadow.visible = p.alive && (p.grounded || (overDeck && p.y>=spec.height));
        shadow.scale.setScalar(p.grounded ? 1 : .76);
        shadow.position.set(root.position.x,spec.height+.035,root.position.z);
        mark.visible = shadow.visible && (p.grounded || i===local);
        mark.position.copy(shadow.position); mark.position.y += .006;
        if (i === local) {
          arrow.visible = p.alive;
          arrow.position.copy(root.position); arrow.position.y += 2.32+.09*Math.sin(time*5);
        }
      });
      if (target) {
        const p = s.players[target.player.slot];
        if (phase === 'hit') point.set(p.x,p.y+1,p.z);
        else { point.copy(target.rig.root.position); point.y += .96; }
        angle = Math.atan2(point.z,point.x);
      } else if (danger) point.set(danger.x,spec.height+.25,danger.z);
      else angle += dt*(!tick ? 1.2 : 8.7);
      arena.aim(danger ? point : null,angle,age,phase === 'aim',phase === 'hit');
    },
  };
});
