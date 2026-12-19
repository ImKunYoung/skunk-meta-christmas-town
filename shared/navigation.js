import district from './district.json' with { type: 'json' };

export const { spawns, walks } = district;
// Elliptical flat terraces (hillside decks): [name, cx, cy, rx, ry, height].
// Rectangles in `walks` win where the two overlap, so a street or stair that
// crosses a deck keeps its own floor height at the junction.
export const terraces = district.terraces ?? [];
export const WALK_SPEED = 3.25;
export const RUN_SPEED = 5.1;
export const PLAYER_RADIUS = 0.33;
const diagonal = PLAYER_RADIUS * Math.SQRT1_2;
const offsets = [[0, 0], [-PLAYER_RADIUS, 0], [PLAYER_RADIUS, 0], [0, -PLAYER_RADIUS], [0, PLAYER_RADIUS],
  [-diagonal, -diagonal], [-diagonal, diagonal], [diagonal, -diagonal], [diagonal, diagonal]];

// Both runtimes use metres, with north matching Blender +Y (negative Three.js Z).
export function regionAt(x, north) {
  for (let i = walks.length - 1; i >= 0; i--) {
    const w = walks[i];
    if (x >= w[1] && x <= w[2] && north >= w[3] && north <= w[4]) return w;
  }
  for (let i = terraces.length - 1; i >= 0; i--) {
    const [name, cx, cy, rx, ry, h] = terraces[i];
    if (((x - cx) / rx) ** 2 + ((north - cy) / ry) ** 2 <= 1) return [name, cx - rx, cx + rx, cy - ry, cy + ry, h];
  }
}

export function floorAt(x, north, region = regionAt(x, north)) {
  if (!region) return;
  const [, x0, x1, n0, n1, h0, h1, axis] = region;
  if (!axis) return h0;
  const t = axis === 'x' ? (x - x0) / (x1 - x0) : (north - n0) / (n1 - n0);
  return h0 + t * (h1 - h0);
}

export function canStand(x, north) {
  for (const [dx, dn] of offsets) {
    if (!regionAt(x + dx, north + dn)) return false;
  }
  // Colliders may carry an optional [z0, z1] floor-height range (stacked
  // hillside tiers reuse the same plan lists); entries without one block at
  // every height, as before.
  const floor = floorAt(x, north);
  for (const [x0, x1, n0, n1, z0, z1] of district.boxes) {
    if (z0 !== undefined && (floor < z0 || floor > z1)) continue;
    const dx = Math.max(x0 - x, 0, x - x1);
    const dn = Math.max(n0 - north, 0, north - n1);
    if (dx * dx + dn * dn < PLAYER_RADIUS ** 2) return false;
  }
  for (const [cx, cn, radius, z0, z1] of district.circles) {
    if (z0 !== undefined && (floor < z0 || floor > z1)) continue;
    if ((x - cx) ** 2 + (north - cn) ** 2 < (radius + PLAYER_RADIUS) ** 2) return false;
  }
  return true;
}

export function canMove(x0, n0, x1, n1) {
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, n1 - n0) / 0.16));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    if (!canStand(x0 + (x1 - x0) * t, n0 + (n1 - n0) * t)) return false;
  }
  return true;
}
