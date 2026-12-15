/** Shared pure runner rules. Collision, floor support and knockback belong to the game. */
export const MINIGAME_STEP = 1 / 60;
export const durationTicks = seconds => Math.ceil(seconds / MINIGAME_STEP);

export function advanceTimer(state) {
  state.elapsed = ++state.tick * MINIGAME_STEP;
  return state.tick >= durationTicks(state.durationSec);
}

export function constrainPosition(p, boundary) {
  if ('radius' in boundary) {
    const radius = Math.hypot(p.x, p.z);
    if (radius > boundary.radius) {
      p.x *= boundary.radius / radius;
      p.z *= boundary.radius / radius;
    }
  } else {
    p.x = Math.max(-boundary.halfWidth, Math.min(boundary.halfWidth, p.x));
    p.z = Math.max(-boundary.halfDepth, Math.min(boundary.halfDepth, p.z));
  }
}

export function moveRunner(p, input, profile, tick) {
  const dt = MINIGAME_STEP;
  p.vy -= profile.gravity * dt;
  p.primaryHeld = input.primary;
  const firstJump = p.jumpsUsed === 0 && (tick - p.lastGroundedTick) * dt < profile.leeway;
  const extraJump = p.jumpsUsed > 0 && p.jumpsUsed < profile.maxJumps;
  if (input.primaryPressed && (p.grounded || firstJump || extraJump)) {
    p.vy = profile.speed;
    p.jumpsUsed++;
    p.jumpSerial++;
  }

  const mx = input.moveX * profile.run, mz = input.moveZ * profile.run;
  const dx = mx - p.vx, dz = mz - p.vz, difference = Math.hypot(dx, dz);
  if (difference > 0) {
    const fraction = target => Math.min(1, dt * (p.grounded ? profile.groundAccel : target === 0 ? profile.airBrake : profile.airAccel) / difference);
    p.vx += dx * fraction(mx);
    p.vz += dz * fraction(mz);
  }
  p.x += p.vx * dt;
  p.z += p.vz * dt;
  constrainPosition(p, profile.boundary);
  p.y += p.vy * dt;
}

export function resolveLanding(p, floor, tick) {
  p.grounded = Boolean(floor && p.y <= 0 && p.vy <= 0);
  if (!p.grounded) return;
  p.y = 0;
  p.vy = 0;
  p.jumpsUsed = 0;
  p.lastGroundedTick = tick;
}

export function eliminateRunner(p, elapsed) {
  if (!p.alive) return false;
  p.alive = false;
  p.eliminatedAt = elapsed;
  return true;
}

export function moveEliminated(p, gravity) {
  p.vy -= gravity * MINIGAME_STEP;
  p.x += p.vx * MINIGAME_STEP;
  p.z += p.vz * MINIGAME_STEP;
  p.y += p.vy * MINIGAME_STEP;
}

export function frameIntent(input, primaryHeld, secondaryHeld, first = true, pulse) {
  return {
    ...input,
    primaryPressed: first && (pulse ?? input.primaryPressed ?? (input.primary && !primaryHeld)),
    primaryReleased: first && (input.primaryReleased ?? (!input.primary && primaryHeld)),
    secondaryPressed: first && (input.secondaryPressed ?? (input.secondary && !secondaryHeld)),
    secondaryReleased: first && (input.secondaryReleased ?? (!input.secondary && secondaryHeld)),
  };
}

export function botMovement(player, dx, dz, run, jump = false) {
  const distance = Math.hypot(dx, dz);
  const axis = value => distance > 0.15 ? value / distance * 5.4 * 0.88 / run : 0;
  return frameIntent({ moveX: axis(dx), moveZ: axis(dz), primary: jump, secondary: false }, player.primaryHeld, false);
}
