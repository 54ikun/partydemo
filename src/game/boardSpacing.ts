import { CubicBezierCurve3, QuadraticBezierCurve3, Vector3 } from 'three';

// Clearance between players' feet, including room for the arms during a normal stride.
export const PLAYER_SPACING = 1.85;
export const BOARD_CHARACTER_SCALE = 1.43;

// Open the front of the group and fill the flanks before the back row.
const GROUP_OFFSETS = [
  [-2.32, .16], [2.32, .16], [-1.73, -1.69], [1.73, -1.69],
  [0, -2.44], [-1.25, 1.93], [1.25, 1.93],
];

function distanceXZ(a: Vector3, b: Vector3): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

/** The board spline shares a tangent at each tile on an uninterrupted route. */
export function boardWalkControls(from: Vector3, at: Vector3, to: Vector3) {
  const incoming = from.distanceTo(at);
  const outgoing = at.distanceTo(to);
  const tangent = new Vector3().subVectors(to, from).multiplyScalar(0.3 / (incoming + outgoing));
  return {
    arrival: at.clone().addScaledVector(tangent, -incoming),
    departure: at.clone().addScaledVector(tangent, outgoing),
  };
}

export function tryBoardWalkCurve(
  from: Vector3, to: Vector3, occupied: Vector3[], entry?: Vector3, exit?: Vector3,
) {
  // The curve is contained by its control points. Use their bounds to leave
  // crowded sections to the existing collision-checked detour.
  const points = [from, to, entry ?? from, exit ?? to];
  const minX = Math.min(...points.map((point) => point.x));
  const maxX = Math.max(...points.map((point) => point.x));
  const minY = Math.min(...points.map((point) => point.y));
  const maxY = Math.max(...points.map((point) => point.y));
  const minZ = Math.min(...points.map((point) => point.z));
  const maxZ = Math.max(...points.map((point) => point.z));
  if (occupied.some((point) => point.y >= minY - 1.7 && point.y <= maxY + 1.7
    && Math.hypot(Math.max(minX - point.x, point.x - maxX, 0), Math.max(minZ - point.z, point.z - maxZ, 0)) < PLAYER_SPACING)) {
    return null;
  }
  if (entry && exit) return new CubicBezierCurve3(from, entry, exit, to);
  const control = entry ?? exit;
  return control ? new QuadraticBezierCurve3(from, control, to) : null;
}

export function findBoardSlot(center: Vector3, occupied: Vector3[]): Vector3 {
  const clear = (spot: Vector3) => occupied.every((other) => Math.abs(spot.y - other.y) > 1.7 || distanceXZ(spot, other) >= PLAYER_SPACING);
  if (clear(center)) return center;
  for (const [dx,dz] of GROUP_OFFSETS) {
    const spot = new Vector3(center.x + dx, center.y, center.z + dz);
    if (clear(spot)) return spot;
  }
  for (let row = 1; ; row++) {
    const radius = row * (PLAYER_SPACING + 0.02);
    // Keep half of the formation open so the player in the middle can leave.
    const divisions = row * 3;
    for (let i = 0; i <= divisions; i++) {
      const angle = Math.PI + (i % 2 ? divisions - (i - 1) / 2 : i / 2) * Math.PI / divisions;
      const spot = new Vector3(center.x + Math.cos(angle) * radius, center.y, center.z + Math.sin(angle) * radius);
      if (clear(spot)) return spot;
    }
  }
}

/** Find a walk around stationary players. Only compute alternate paths when the direct segment is occupied. */
export function planBoardWalk(from: Vector3, to: Vector3, occupied: Vector3[]): Vector3[] {
  const relevant = occupied.filter((p) => p.y >= Math.min(from.y, to.y) - 1.7 && p.y <= Math.max(from.y, to.y) + 1.7);
  const isClear = (a: Vector3, b: Vector3) => {
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lengthSq = dx * dx + dz * dz;
    return relevant.every((p) => {
      const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / lengthSq));
      return Math.hypot(p.x - a.x - t * dx, p.z - a.z - t * dz) >= PLAYER_SPACING - 0.001;
    });
  };
  if (isClear(from, to)) return [from, to];

  // Sample outside the clearance circles so consecutive samples can be joined by straight segments.
  const radius = PLAYER_SPACING + 0.18;
  const candidates = [from, to];
  for (const center of relevant) {
    const fromAngle = Math.atan2(from.z - center.z, from.x - center.x);
    const toAngle = Math.atan2(to.z - center.z, to.x - center.x);
    const angles = Array.from({ length: 12 }, (_, i) => i * Math.PI / 6);
    for (const angle of [...angles, fromAngle, toAngle]) {
      const point = new Vector3(center.x + Math.cos(angle) * radius, from.y, center.z + Math.sin(angle) * radius);
      if (relevant.every((p) => distanceXZ(point, p) >= PLAYER_SPACING)) candidates.push(point);
    }
  }

  const cost = candidates.map(() => Infinity);
  const previous = candidates.map(() => -1);
  const visited = new Set<number>();
  cost[0] = 0;
  while (!visited.has(1)) {
    const current = cost.reduce((best, value, i) => !visited.has(i) && value < (cost[best] ?? Infinity) ? i : best, -1);
    if (current === -1) {
      // A tightly surrounded formation can leave no ground exit. Go over the cluster for this step.
      const height = Math.max(from.y, to.y, ...relevant.map((p) => p.y)) + 1.95;
      return [from, new Vector3(from.x, height, from.z), new Vector3(to.x, height, to.z), to];
    }
    visited.add(current);
    candidates.forEach((point, i) => {
      const next = cost[current] + distanceXZ(candidates[current], point);
      if (!visited.has(i) && next < cost[i] && isClear(candidates[current], point)) {
        cost[i] = next;
        previous[i] = current;
      }
    });
  }
  const route: Vector3[] = [to];
  for (let index = previous[1]; index !== 0; index = previous[index]) {
    const point = candidates[index];
    const progress = cost[index] / cost[1];
    route.push(new Vector3(point.x, from.y + (to.y - from.y) * progress, point.z));
  }
  return [from, ...route.reverse()];
}
