import { frameIntent } from '../../../domain/minigame-gameplay.mjs';
import { arc, sectionAngle, gapEnd, redStart } from './course.mjs';
import rules from './rules.json' with { type: 'json' };

export function dropIntent(state, p) {
  const idle = { moveX: 0, moveZ: 0, primary: false, secondary: false };
  const input = (x, z, jump) => frameIntent({ ...idle, moveX: x, moveZ: z, primary: jump }, p.primaryHeld, false);
  if (p.finishTick != null || state.tick - p.resetAt < 16 + (p.id % 4) * 6) return input(0, 0, false);
  const disc = state.discs[p.target - 1];
  if (disc.finish) return input(0, 0, false);
  const speed = .69 + (p.id % 4) * .07;
  const u = sectionAngle(disc, p.angle, state.tick);
  if (!p.layer) return input(0, 0, p.grounded);
  if (!p.grounded) {
    // After clearing the lip, avoid running straight into the next red sector.
    if (p.layer < p.target) {
      const height = p.y + p.target * rules.levelHeight;
      const t = (p.vy + Math.sqrt(p.vy ** 2 + 2 * rules.gravity * height)) / rules.gravity;
      const landing = (u - disc.speed * t) % arc;
      return input(0, landing > redStart - .64 && landing < arc - gapEnd ? .75 : 0, false);
    }
    return input(0, -1, false);
  }
  const flight = 2 * rules.jumpSpeed / rules.gravity;
  const reach = (rules.speed / p.radius - disc.speed) * flight;
  const jump = u + reach >= arc - gapEnd + .19 + (p.id % 3) * .055;
  if (jump) return input(0, -1, true);
  return input(0, -speed, false);
}
