import spec from './plaza.json' with { type: 'json' };

// Steering uses positions and bomb ownership, never the hidden fuse.
export function chase(p, players, state, floorAt) {
  const armed = state.holder === p.id;
  let other, closest = Infinity;
  for (const q of players) {
    if (p === q) continue;
    const distance = Math.hypot(q.x-p.x, q.z-p.z);
    const cost = armed ? distance + (q.stunnedUntil > state.tick ? 2 : 0)
      : q.id === state.holder ? distance : distance + 5;
    if (cost < closest) { closest = cost; other = q; }
  }
  const dx = other.x-p.x, dz = other.z-p.z, d = Math.hypot(dx,dz);
  const threat = other.id === state.holder;
  const side = p.id % 2 ? 1 : -1;
  const ready = state.tick-p.punchAt >= spec.cooldown && other.stunnedUntil <= state.tick;
  const punch = ready && d < (armed ? 2.05 : 1.77) && Math.abs(other.y-p.y) < .88;
  let x = dx, z = dz;
  if (!punch && armed) {
    x += other.vx * .14;
    z += other.vz * .14;
  } else if (!punch) {
    const weave = Math.sin(state.tick / 44 + p.id) * .44;
    const across = side * (d > 4 ? 1.1 : .47) + weave;
    x = -dx - dz * across;
    z = -dz + dx * across;
    const edge = (a, limit) => Math.sign(a) * Math.max(0, Math.abs(a) - limit + 2) * Math.max(d,2);
    x -= edge(p.x,spec.bounds.halfWidth);
    z -= edge(p.z,spec.bounds.halfDepth);
  }
  const len = Math.hypot(x,z) || 1;
  const speed = .86 + .032 * (p.id % 4);
  const moveX = x / len * speed, moveZ = z / len * speed;
  const ledge = floorAt(p.x + moveX * 1.35,p.z + moveZ * 1.35) > p.y + .47;
  const dodge = threat && d < 2.9 && (Math.floor(state.tick/48) + p.id) % 3 === 0;
  const jump = p.grounded && !punch && (ledge || dodge || (armed && other.y > p.y+1 && d < 3.4));
  return { moveX, moveZ, primary: jump, primaryPressed: jump, secondary: punch, secondaryPressed: punch };
}
