import { frameIntent } from '../../../domain/minigame-gameplay.mjs';
import rules from './rules.json' with { type: 'json' };

export function chaseIntent(state, player) {
  let best = Infinity, target;
  for (const star of state.stars) {
    if (star.readyAt) continue;
    const distance = Math.hypot(star.x - player.x, star.z - player.z);
    // Prefer a free route, but keep chasing a nearby high-value star in a close race.
    const contested = state.players.some(other => other !== player
      && Math.hypot(star.x - other.x, star.z - other.z) + .18 < distance);
    const cost = distance * (contested ? 2.2 : 1) / Math.sqrt(rules.kinds[star.kind].points);
    if (cost < best) { best = cost; target = star; }
  }
  const dx = target ? target.x - player.x : 0;
  const dz = target ? target.z - player.z : 0;
  const scale = rules.botSpeed / (rules.speed * Math.max(.4, Math.hypot(dx, dz)));
  return frameIntent({ moveX: dx * scale, moveZ: dz * scale, primary: false, secondary: false }, false, false);
}
