// Canonical pure-JavaScript overlay dimensions, yaw transform helpers, and
// runtime bench geometry parts. Shared by Three.js visual builders
// (src/expansion-overlays.js) and client/server collider derivation
// (shared/overlay-colliders.js) with zero Three.js dependency.

export const OVERLAY_GEOMETRY_SPECS = Object.freeze({
  pillar: Object.freeze({
    radiusTop: 0.14,
    radiusBottom: 0.18,
    height: 3.6,
    radialSegments: 8,
  }),
  beam: Object.freeze({
    width: 1.0,
    height: 0.16,
    depth: 0.18,
  }),
  lantern: Object.freeze({
    radius: 0.24,
    widthSegments: 6,
    heightSegments: 4,
  }),
  plinth: Object.freeze({
    radiusTop: 0.55,
    radiusBottom: 0.65,
    height: 0.4,
    radialSegments: 6,
  }),
  kioskBase: Object.freeze({
    width: 2.6,
    height: 1.1,
    depth: 1.8,
  }),
  kioskRoof: Object.freeze({
    radius: 2.2,
    height: 1.2,
    radialSegments: 4,
  }),
  cafeTable: Object.freeze({
    radiusTop: 0.68,
    radiusBottom: 0.68,
    height: 0.08,
    radialSegments: 12,
  }),
});

/**
 * Transforms a local (lx, lz) offset rotated by [0, rotY, 0] in Three.js
 * into Three.js world (x, z) coordinates where z = -north.
 */
export function localToWorldXZ(x, north, rotY, lx, lz) {
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  return [x + lx * cos + lz * sin, -north - lx * sin + lz * cos];
}

/**
 * Transforms a local (lx, lz) offset rotated by [0, rotY, 0] in Three.js
 * into navigation world (x, north) coordinates where north = -z.
 */
export function localToWorldXN(x, north, rotY, lx, lz) {
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  return [x + lx * cos + lz * sin, north + lx * sin - lz * cos];
}

/**
 * Returns the OBB local +X axis direction [c, s] in navigation (x, north)
 * space for an object rotated by [0, rotY, 0] in Three.js.
 */
export function yawAxisXN(rotY) {
  return [Math.cos(rotY), Math.sin(rotY)];
}

export const LANTERN_PAVILION_SPEC = Object.freeze({
  defaultRadius: 4.0,
  pillarCount: 4,
  pillarAngleOffset: Math.PI / 4,
  pillarRadius: OVERLAY_GEOMETRY_SPECS.pillar.radiusBottom,
  pillarHeight: OVERLAY_GEOMETRY_SPECS.pillar.height,
  plinthRadius: OVERLAY_GEOMETRY_SPECS.plinth.radiusBottom,
  plinthHeight: OVERLAY_GEOMETRY_SPECS.plinth.height,
});

export function getLanternPavilionCornerXN(x, north, radius, index) {
  const angle = (index * Math.PI) / 2 + LANTERN_PAVILION_SPEC.pillarAngleOffset;
  return [x + Math.cos(angle) * radius, north - Math.sin(angle) * radius];
}

export const PLAZA_KIOSK_SPEC = Object.freeze({
  baseHalfW: OVERLAY_GEOMETRY_SPECS.kioskBase.width * 0.5,
  baseHalfD: OVERLAY_GEOMETRY_SPECS.kioskBase.depth * 0.5,
  baseHeight: OVERLAY_GEOMETRY_SPECS.kioskBase.height,
  baseCenterY: OVERLAY_GEOMETRY_SPECS.kioskBase.height * 0.5,
  cornerColumnOffsets: Object.freeze([
    Object.freeze([-1.18, -0.78]),
    Object.freeze([1.18, -0.78]),
    Object.freeze([1.18, 0.78]),
    Object.freeze([-1.18, 0.78]),
  ]),
  columnBottomOffset: 1.05,
  columnTopOffset: 2.08,
  columnRadiusScale: 0.65,
  roofCenterY: 2.6,
});

export const CAFE_TERRACE_SPEC = Object.freeze({
  defaultWidth: 4.8,
  defaultDepth: 3.6,
  pillarScale: Object.freeze([0.85, 0.84, 0.85]),
  pillarCenterY: Number((OVERLAY_GEOMETRY_SPECS.pillar.height * 0.84 * 0.5).toFixed(6)),
  pillarRadius: Number((OVERLAY_GEOMETRY_SPECS.pillar.radiusBottom * 0.85).toFixed(6)),
  pillarColliderHeight: 3.02,
  plinthScale: Object.freeze([0.62, 0.9, 0.62]),
  plinthCenterY: 0.18,
  plinthRadius: Number((OVERLAY_GEOMETRY_SPECS.plinth.radiusBottom * 0.62).toFixed(6)),
  plinthHeight: Number((OVERLAY_GEOMETRY_SPECS.plinth.height * 0.9).toFixed(6)),
  tableOffsetRatio: 0.24,
  tableRadius: OVERLAY_GEOMETRY_SPECS.cafeTable.radiusTop,
  tableCenterY: 0.755,
  tableColliderHeight: 0.82,
});

export const CASA_HEARTH_SPEC = Object.freeze({
  plinthScale: Object.freeze([1.15, 1.2, 0.58]),
  plinthCenterY: Number((OVERLAY_GEOMETRY_SPECS.plinth.height * 1.2 * 0.5).toFixed(6)),
  plinthHalfW: Number((OVERLAY_GEOMETRY_SPECS.plinth.radiusBottom * 1.15).toFixed(6)),
  plinthHalfD: Number((OVERLAY_GEOMETRY_SPECS.plinth.radiusBottom * 0.58).toFixed(6)),
  plinthHeight: Number((OVERLAY_GEOMETRY_SPECS.plinth.height * 1.2).toFixed(6)),
  jambOffsetsX: Object.freeze([-0.62, 0.62]),
  jambScale: Object.freeze([0.68, 0.4, 0.68]),
  jambCenterY: Number((OVERLAY_GEOMETRY_SPECS.pillar.height * 0.4 * 0.5).toFixed(6)),
  jambRadius: Number((OVERLAY_GEOMETRY_SPECS.pillar.radiusBottom * 0.68).toFixed(6)),
  jambHeight: Number((OVERLAY_GEOMETRY_SPECS.pillar.height * 0.4).toFixed(6)),
});

export const TROLLEY_INFILL_STATION_SPEC = Object.freeze({
  canopyHeight: 3.6,
  maxInset: 0.6,
  insetRatio: 0.12,
  canopyColumnRadiusScale: 1.0,
  canopyColumnRadius: OVERLAY_GEOMETRY_SPECS.pillar.radiusBottom,
  pierRadiusScale: 1.6,
  pierRadius: Number((OVERLAY_GEOMETRY_SPECS.pillar.radiusBottom * 1.6).toFixed(6)),
  pierTopOffset: 0.4,
  towerCornerInset: 0.16,
  towerPillarTopOffset: 0.9,
  towerPillarRadiusScale: 1.0,
  towerPillarRadius: OVERLAY_GEOMETRY_SPECS.pillar.radiusBottom,
  towerPillarCapHeight: 0.08,
  towerPillarCapWidth: Number((OVERLAY_GEOMETRY_SPECS.pillar.radiusTop * 2 + 0.06).toFixed(6)),
  landingSlabThickness: 0.32,
  landingPierInset: 0.16,
  landingPierRadiusScale: 1.0,
  landingPierRadius: OVERLAY_GEOMETRY_SPECS.pillar.radiusBottom,
  landingElevatedEps: 0.35,
  landingPierDedupeEps: 0.25,
});

export function getTrolleyInfillLandingPiers(def) {
  const landings = Array.isArray(def?.landings) ? def.landings : [];
  if (landings.length === 0) return [];
  const floor = Number.isFinite(def.floor) ? def.floor : 0;
  const groundFloor = Number.isFinite(def.groundFloor) ? def.groundFloor : floor - 6;
  const dedupeEps = TROLLEY_INFILL_STATION_SPEC.landingPierDedupeEps;
  const towerCorners = [];

  if (Array.isArray(def.towerBounds) && def.towerBounds.length >= 4) {
    const [tx0, tx1, tn0, tn1] = def.towerBounds;
    const inset = TROLLEY_INFILL_STATION_SPEC.towerCornerInset;
    for (const tx of [tx0 + inset, tx1 - inset]) {
      for (const tn of [tn0 + inset, tn1 - inset]) {
        towerCorners.push([tx, tn]);
      }
    }
  }

  const piers = [];
  for (let i = 0; i < landings.length; i++) {
    const l = landings[i];
    if (!Array.isArray(l) || l.length < 5) continue;
    const ly = l[4];
    const pierTop = ly - TROLLEY_INFILL_STATION_SPEC.landingSlabThickness;
    if (
      !Number.isFinite(ly) ||
      ly <= groundFloor + TROLLEY_INFILL_STATION_SPEC.landingElevatedEps ||
      pierTop <= groundFloor
    ) {
      continue;
    }
    const lMinX = Math.min(l[0], l[1]);
    const lMaxX = Math.max(l[0], l[1]);
    const lMinN = Math.min(l[2], l[3]);
    const lMaxN = Math.max(l[2], l[3]);
    const lw = Math.max(0.5, lMaxX - lMinX);
    const ld = Math.max(0.5, lMaxN - lMinN);
    const insetX = Math.min(TROLLEY_INFILL_STATION_SPEC.landingPierInset, lw * 0.25);
    const insetN = Math.min(TROLLEY_INFILL_STATION_SPEC.landingPierInset, ld * 0.25);

    for (const px of [lMinX + insetX, lMaxX - insetX]) {
      for (const pn of [lMinN + insetN, lMaxN - insetN]) {
        let coveredByTower = false;
        for (let t = 0; t < towerCorners.length; t++) {
          if (Math.hypot(px - towerCorners[t][0], pn - towerCorners[t][1]) <= dedupeEps) {
            coveredByTower = true;
            break;
          }
        }
        if (coveredByTower) continue;

        let merged = false;
        for (let p = 0; p < piers.length; p++) {
          if (Math.hypot(px - piers[p].x, pn - piers[p].north) <= dedupeEps) {
            if (pierTop > piers[p].yTop) piers[p].yTop = pierTop;
            merged = true;
            break;
          }
        }
        if (!merged) {
          piers.push({ x: px, north: pn, yTop: pierTop });
        }
      }
    }
  }

  return piers;
}

export const RUNTIME_BENCH_PARTS = Object.freeze([
  // Seat, plush wine cushion, carved backrest, and gold crest (local -Z faces forward)
  Object.freeze([0, 0.46, 0, 1.95, 0.08, 0.56, 0x4b2a1e]),
  Object.freeze([0, 0.52, -0.02, 1.74, 0.05, 0.46, 0x7b2242]),
  Object.freeze([0, 0.84, 0.24, 1.95, 0.48, 0.08, 0x4b2a1e]),
  Object.freeze([0, 1.09, 0.24, 2.02, 0.06, 0.1, 0xe8b954]),
  // Wrought-iron legs
  Object.freeze([-0.86, 0.23, -0.2, 0.08, 0.46, 0.09, 0x262936]),
  Object.freeze([0, 0.23, -0.2, 0.08, 0.46, 0.09, 0x262936]),
  Object.freeze([0.86, 0.23, -0.2, 0.08, 0.46, 0.09, 0x262936]),
  Object.freeze([-0.86, 0.46, 0.22, 0.08, 0.92, 0.09, 0x262936]),
  Object.freeze([0, 0.46, 0.22, 0.08, 0.92, 0.09, 0x262936]),
  Object.freeze([0.86, 0.46, 0.22, 0.08, 0.92, 0.09, 0x262936]),
  // Bronze armrests and front vertical support posts (linking y = 0.46 seat frame to y = 0.65 armrest)
  Object.freeze([-0.95, 0.65, 0.02, 0.08, 0.07, 0.56, 0xb07c45]),
  Object.freeze([0.95, 0.65, 0.02, 0.08, 0.07, 0.56, 0xb07c45]),
  Object.freeze([-0.95, 0.555, -0.2, 0.07, 0.19, 0.07, 0x262936]),
  Object.freeze([0.95, 0.555, -0.2, 0.07, 0.19, 0.07, 0x262936]),
  // Side lantern post, glowing amber glass, and bronze cap
  Object.freeze([-1.12, 0.42, 0.1, 0.12, 0.84, 0.12, 0x262936]),
  Object.freeze([-1.12, 0.92, 0.1, 0.18, 0.26, 0.18, 0xffbe55]),
  Object.freeze([-1.12, 1.09, 0.1, 0.24, 0.08, 0.24, 0xb07c45]),
]);

export function computeRuntimeBenchBounds(parts = RUNTIME_BENCH_PARTS) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < parts.length; i++) {
    const [cx, cy, cz, sx, sy, sz] = parts[i];
    const hx = sx * 0.5;
    const hy = sy * 0.5;
    const hz = sz * 0.5;
    if (cx - hx < minX) minX = cx - hx;
    if (cx + hx > maxX) maxX = cx + hx;
    if (cy - hy < minY) minY = cy - hy;
    if (cy + hy > maxY) maxY = cy + hy;
    if (cz - hz < minZ) minZ = cz - hz;
    if (cz + hz > maxZ) maxZ = cz + hz;
  }

  const r = (v) => Number(v.toFixed(6));
  const rMinX = r(minX);
  const rMaxX = r(maxX);
  const rMinY = r(minY);
  const rMaxY = r(maxY);
  const rMinZ = r(minZ);
  const rMaxZ = r(maxZ);

  return Object.freeze({
    minX: rMinX,
    maxX: rMaxX,
    minY: rMinY,
    maxY: rMaxY,
    minZ: rMinZ,
    maxZ: rMaxZ,
    centerX: r((rMinX + rMaxX) * 0.5),
    centerZ: r((rMinZ + rMaxZ) * 0.5),
    halfW: r((rMaxX - rMinX) * 0.5),
    halfD: r((rMaxZ - rMinZ) * 0.5),
    height: r(rMaxY - rMinY),
  });
}

export const RUNTIME_BENCH_BOUNDS = computeRuntimeBenchBounds(RUNTIME_BENCH_PARTS);
