import { SIT_BODY_DROP } from './character.js';

export const VISITOR_PICK_HALF_WIDTH = 0.36;
export const VISITOR_PICK_HEIGHT = 1.82;
const VISITOR_PICK_MAX_DISTANCE = 60;
const VISITOR_PICK_MIN_DISTANCE = 0.25;
const VISITOR_LOS_MIN_CLEAR = 0.96;
const VISITOR_LOS_MARGIN = 0.12;
const VISITOR_LOS_MIN_Y_OFFSET = 0.22;

function intersectRayAabb(ox, oy, oz, dx, dy, dz, minX, minY, minZ, maxX, maxY, maxZ) {
  let tMin = 0;
  let tMax = Infinity;

  if (Math.abs(dx) < 1e-8) {
    if (ox < minX || ox > maxX) return null;
  } else {
    const inv = 1 / dx;
    let t1 = (minX - ox) * inv;
    let t2 = (maxX - ox) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return null;
  }

  if (Math.abs(dy) < 1e-8) {
    if (oy < minY || oy > maxY) return null;
  } else {
    const inv = 1 / dy;
    let t1 = (minY - oy) * inv;
    let t2 = (maxY - oy) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return null;
  }

  if (Math.abs(dz) < 1e-8) {
    if (oz < minZ || oz > maxZ) return null;
  } else {
    const inv = 1 / dz;
    let t1 = (minZ - oz) * inv;
    let t2 = (maxZ - oz) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return null;
  }

  return tMax >= 0 ? tMin : null;
}

/**
 * Picks the nearest visible, unobstructed remote visitor whose vertical bounding box
 * intersects a Three.js world-space ray.
 * Coordinates map Three.js (x, y, z) to navigation (x, north = -z, floor = y).
 */
export function pickVisitorFromRay({
  origin,
  direction,
  actors,
  clipCameraSegment = null,
  maxDistance = VISITOR_PICK_MAX_DISTANCE,
  halfWidth = VISITOR_PICK_HALF_WIDTH,
  height = VISITOR_PICK_HEIGHT,
} = {}) {
  if (!origin || !direction || !actors) return null;
  const ox = origin.x;
  const oy = origin.y;
  const oz = origin.z;
  const dx = direction.x;
  const dy = direction.y;
  const dz = direction.z;
  const dirLen = Math.hypot(dx, dy, dz);
  if (dirLen < 1e-6) return null;
  const ndx = dx / dirLen;
  const ndy = dy / dirLen;
  const ndz = dz / dirLen;

  const list = typeof actors.values === 'function' ? actors.values() : actors;
  let best = null;
  let bestDist = maxDistance;

  for (const actor of list) {
    if (!actor || actor.packedIndex < 0) continue;
    if (!Number.isFinite(actor.x) || !Number.isFinite(actor.y) || !Number.isFinite(actor.z)) {
      continue;
    }
    const sitBlend = Number.isFinite(actor.sitBlend)
      ? Math.max(0, Math.min(1, actor.sitBlend))
      : actor.sitting
        ? 1
        : 0;
    const minX = actor.x - halfWidth;
    const maxX = actor.x + halfWidth;
    const minY = actor.y;
    const effectiveDrop = Number.isFinite(actor.sitDrop) ? actor.sitDrop : SIT_BODY_DROP;
    const maxY = actor.y + Math.max(0.4, height - effectiveDrop * sitBlend);
    const minZ = actor.z - halfWidth;
    const maxZ = actor.z + halfWidth;

    const hitDist = intersectRayAabb(ox, oy, oz, ndx, ndy, ndz, minX, minY, minZ, maxX, maxY, maxZ);
    if (hitDist === null || hitDist < VISITOR_PICK_MIN_DISTANCE || hitDist > bestDist) {
      continue;
    }

    if (typeof clipCameraSegment === 'function') {
      const hx = ox + ndx * hitDist;
      const hy = oy + ndy * hitDist;
      const hz = oz + ndz * hitDist;
      const losClear = clipCameraSegment(
        ox,
        -oz,
        oy,
        hx,
        -hz,
        Math.max(actor.y + VISITOR_LOS_MIN_Y_OFFSET, hy),
        VISITOR_LOS_MARGIN,
      );
      if (losClear < VISITOR_LOS_MIN_CLEAR) continue;
    }

    bestDist = hitDist;
    best = {
      id: actor.id,
      distance: hitDist,
    };
  }

  return best;
}
