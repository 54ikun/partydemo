import rules from './rules.json' with { type: 'json' };

export const arc = Math.PI * 2;
export const gapEnd = rules.gapWidth / 2;
export const gapStart = arc - gapEnd;
export const redStart = gapStart - rules.redWidth;
export const levelsFor = seconds => seconds <= 6 ? rules.shortLevels : rules.levels;
export const turn = (disc, tick) => disc.offset + disc.speed * tick / 60;

// In the direction of travel the player encounters safe floor, red, then the gap.
export function sectionAngle(disc, angle, tick) {
  const relative = angle - turn(disc, tick);
  return relative - Math.floor(relative / arc) * arc;
}

export function surface(disc, angle, tick) {
  if (disc.finish) return 'finish';
  const u = sectionAngle(disc, angle, tick);
  if (u < gapEnd || u >= gapStart) return 'gap';
  return u >= redStart ? 'red' : 'safe';
}

export function buildCourse(levels, random) {
  // Stagger adjacent gaps to give the player a runway after a successful jump.
  let offset = random() * arc;
  return Array.from({ length: levels }, (_, i) => {
    if (i) offset -= 1.14 + random() * .26;
    // Limit relative drift over 30 seconds: a jump through one opening
    // should leave time to react before the next hazard, even late in a race.
    // Even the fastest outer rim must be slower than a runner in either direction.
    const speed = -(rules.spin + i * rules.spinPerLevel + random() * .009);
    return { offset, speed, finish: i === levels - 1 };
  });
}
