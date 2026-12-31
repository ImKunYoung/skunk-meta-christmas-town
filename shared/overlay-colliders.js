// Pure runtime collider derivation and discovery contract validation for
// district.overlays and runtime: true benches. Shared by client and server
// navigation (shared/navigation-core.js) with zero Three.js dependency.

import {
  CAFE_TERRACE_SPEC,
  CASA_HEARTH_SPEC,
  getLanternPavilionCornerXN,
  getTrolleyInfillLandingPiers,
  LANTERN_PAVILION_SPEC,
  localToWorldXN,
  PLAZA_KIOSK_SPEC,
  RUNTIME_BENCH_BOUNDS,
  TROLLEY_INFILL_STATION_SPEC,
  yawAxisXN,
} from './overlay-specs.js';

export const AXIS_ALIGN_EPS = 1e-4;
const DEDUPE_POS_EPS = 0.02;
const DEDUPE_ANG_EPS = 0.01;

const OVERLAY_DISCOVERY_TYPES = new Set(['spot', 'transit', 'structural']);
const STRUCTURAL_OVERLAY_KINDS = new Set(['station-stair', 'terrace-bridge']);

export function pushRotatedBox(boxes, obbs, cx, cn, halfW, halfD, c, s, bottom, top) {
  if (!(halfW > 0 && halfD > 0 && top > bottom)) return;
  if (Math.abs(s) < AXIS_ALIGN_EPS) {
    boxes.push([cx - halfW, cx + halfW, cn - halfD, cn + halfD, bottom, top]);
  } else if (Math.abs(c) < AXIS_ALIGN_EPS) {
    boxes.push([cx - halfD, cx + halfD, cn - halfW, cn + halfW, bottom, top]);
  } else {
    obbs.push([cx, cn, halfW, halfD, c, s, bottom, top]);
  }
}

function deriveLanternPavilion(def, out) {
  const x = Number.isFinite(def.x) ? def.x : 0;
  const north = Number.isFinite(def.north) ? def.north : 0;
  const floor = Number.isFinite(def.floor) ? def.floor : 0;
  const radius =
    Number.isFinite(def.radius) && def.radius > 0
      ? def.radius
      : LANTERN_PAVILION_SPEC.defaultRadius;

  for (let i = 0; i < LANTERN_PAVILION_SPEC.pillarCount; i++) {
    const [px, pn] = getLanternPavilionCornerXN(x, north, radius, i);
    out.circles.push([
      px,
      pn,
      LANTERN_PAVILION_SPEC.plinthRadius,
      floor,
      floor + LANTERN_PAVILION_SPEC.plinthHeight,
    ]);
    out.circles.push([
      px,
      pn,
      LANTERN_PAVILION_SPEC.pillarRadius,
      floor,
      floor + LANTERN_PAVILION_SPEC.pillarHeight,
    ]);
  }
}

function derivePlazaKiosk(def, out) {
  const x = Number.isFinite(def.x) ? def.x : 0;
  const north = Number.isFinite(def.north) ? def.north : 0;
  const floor = Number.isFinite(def.floor) ? def.floor : 0;
  const yaw = Number.isFinite(def.yaw) ? def.yaw : 0;
  const [c, s] = yawAxisXN(yaw);
  pushRotatedBox(
    out.boxes,
    out.obbs,
    x,
    north,
    PLAZA_KIOSK_SPEC.baseHalfW,
    PLAZA_KIOSK_SPEC.baseHalfD,
    c,
    s,
    floor,
    floor + PLAZA_KIOSK_SPEC.baseHeight,
  );
}

function deriveCafeTerrace(def, out) {
  const x = Number.isFinite(def.x) ? def.x : 0;
  const north = Number.isFinite(def.north) ? def.north : 0;
  const floor = Number.isFinite(def.floor) ? def.floor : 0;
  const yaw = Number.isFinite(def.yaw) ? def.yaw : 0;
  const width =
    Number.isFinite(def.width) && def.width > 0 ? def.width : CAFE_TERRACE_SPEC.defaultWidth;
  const depth =
    Number.isFinite(def.depth) && def.depth > 0 ? def.depth : CAFE_TERRACE_SPEC.defaultDepth;

  const hw = width * 0.5;
  const hd = depth * 0.5;
  const corners = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
  ];
  for (let i = 0; i < corners.length; i++) {
    const [cx, cn] = localToWorldXN(x, north, yaw, corners[i][0], corners[i][1]);
    out.circles.push([
      cx,
      cn,
      CAFE_TERRACE_SPEC.plinthRadius,
      floor,
      floor + CAFE_TERRACE_SPEC.plinthHeight,
    ]);
    out.circles.push([
      cx,
      cn,
      CAFE_TERRACE_SPEC.pillarRadius,
      floor,
      floor + CAFE_TERRACE_SPEC.pillarColliderHeight,
    ]);
  }

  for (let i = 0; i < 2; i++) {
    const offset = (i === 0 ? -1 : 1) * width * CAFE_TERRACE_SPEC.tableOffsetRatio;
    const [tx, tn] = localToWorldXN(x, north, yaw, offset, 0);
    out.circles.push([
      tx,
      tn,
      CAFE_TERRACE_SPEC.tableRadius,
      floor,
      floor + CAFE_TERRACE_SPEC.tableColliderHeight,
    ]);
  }
}

function deriveCasaHearth(def, out) {
  const x = Number.isFinite(def.x) ? def.x : 0;
  const north = Number.isFinite(def.north) ? def.north : 0;
  const floor = Number.isFinite(def.floor) ? def.floor : 0;
  const yaw = Number.isFinite(def.yaw) ? def.yaw : 0;
  const rotY = -yaw;
  const [c, s] = yawAxisXN(rotY);

  // Central stone hearth plinth: rotated box matching the scaled elliptical plinth footprint.
  pushRotatedBox(
    out.boxes,
    out.obbs,
    x,
    north,
    CASA_HEARTH_SPEC.plinthHalfW,
    CASA_HEARTH_SPEC.plinthHalfD,
    c,
    s,
    floor,
    floor + CASA_HEARTH_SPEC.plinthHeight,
  );
  // Two slender stone framing jambs flanking the hearth opening.
  for (const sx of CASA_HEARTH_SPEC.jambOffsetsX) {
    const [jx, jn] = localToWorldXN(x, north, rotY, sx, 0);
    out.circles.push([
      jx,
      jn,
      CASA_HEARTH_SPEC.jambRadius,
      floor,
      floor + CASA_HEARTH_SPEC.jambHeight,
    ]);
  }
}

function deriveTrolleyInfillStation(def, out) {
  const deck = def.deck;
  if (!deck) return;
  const x0 = Number.isFinite(deck.x0) ? deck.x0 : 0;
  const x1 = Number.isFinite(deck.x1) ? deck.x1 : x0 + 8;
  const n0 = Number.isFinite(deck.n0) ? deck.n0 : 0;
  const n1 = Number.isFinite(deck.n1) ? deck.n1 : n0 + 6;
  const floor = Number.isFinite(def.floor) ? def.floor : 0;
  const groundFloor = Number.isFinite(def.groundFloor) ? def.groundFloor : floor - 6;

  const deckW = Math.max(1, x1 - x0);
  const deckD = Math.max(1, n1 - n0);
  const canopyH = TROLLEY_INFILL_STATION_SPEC.canopyHeight;
  const insetX = Math.min(
    TROLLEY_INFILL_STATION_SPEC.maxInset,
    deckW * TROLLEY_INFILL_STATION_SPEC.insetRatio,
  );
  const insetN = Math.min(
    TROLLEY_INFILL_STATION_SPEC.maxInset,
    deckD * TROLLEY_INFILL_STATION_SPEC.insetRatio,
  );
  const px0 = x0 + insetX;
  const px1 = x1 - insetX;
  const pn0 = n0 + insetN;
  const pn1 = n1 - insetN;

  for (const px of [px0, px1]) {
    for (const pn of [pn0, pn1]) {
      out.circles.push([
        px,
        pn,
        TROLLEY_INFILL_STATION_SPEC.canopyColumnRadius,
        floor,
        floor + canopyH,
      ]);
      const pierTop = floor - TROLLEY_INFILL_STATION_SPEC.pierTopOffset;
      if (pierTop > groundFloor) {
        out.circles.push([px, pn, TROLLEY_INFILL_STATION_SPEC.pierRadius, groundFloor, pierTop]);
      }
    }
  }

  if (Array.isArray(def.towerBounds) && def.towerBounds.length >= 4) {
    const [tx0, tx1, tn0, tn1] = def.towerBounds;
    const inset = TROLLEY_INFILL_STATION_SPEC.towerCornerInset;
    for (const tx of [tx0 + inset, tx1 - inset]) {
      for (const tn of [tn0 + inset, tn1 - inset]) {
        out.circles.push([
          tx,
          tn,
          TROLLEY_INFILL_STATION_SPEC.towerPillarRadius,
          groundFloor,
          floor + TROLLEY_INFILL_STATION_SPEC.towerPillarTopOffset,
        ]);
      }
    }
  }

  for (const pier of getTrolleyInfillLandingPiers(def)) {
    out.circles.push([
      pier.x,
      pier.north,
      TROLLEY_INFILL_STATION_SPEC.landingPierRadius,
      groundFloor,
      pier.yTop,
    ]);
  }
}

// Explicit zero-obstacle declarations for walkable structural overlays.
function deriveZeroObstacles() {}

const OVERLAY_COLLIDER_BUILDERS = new Map([
  ['lantern-pavilion', deriveLanternPavilion],
  ['plaza-kiosk', derivePlazaKiosk],
  ['cafe-terrace', deriveCafeTerrace],
  ['casa-hearth', deriveCasaHearth],
  ['trolley-infill-station', deriveTrolleyInfillStation],
  ['station-stair', deriveZeroObstacles],
  ['terrace-bridge', deriveZeroObstacles],
]);

export const OVERLAY_COLLIDER_KINDS = Array.from(OVERLAY_COLLIDER_BUILDERS.keys());

export function deriveOverlayColliders(overlays = []) {
  const out = { boxes: [], obbs: [], circles: [] };
  if (!Array.isArray(overlays) || overlays.length === 0) return out;
  for (let i = 0; i < overlays.length; i++) {
    const def = overlays[i];
    if (!def || typeof def !== 'object') continue;
    const builder = OVERLAY_COLLIDER_BUILDERS.get(def.kind);
    if (builder) builder(def, out);
  }
  return out;
}

function boxesMatch(a, b) {
  return (
    Math.abs(a[0] - b[0]) <= DEDUPE_POS_EPS &&
    Math.abs(a[1] - b[1]) <= DEDUPE_POS_EPS &&
    Math.abs(a[2] - b[2]) <= DEDUPE_POS_EPS &&
    Math.abs(a[3] - b[3]) <= DEDUPE_POS_EPS &&
    Math.abs(a[4] - b[4]) <= DEDUPE_POS_EPS &&
    Math.abs(a[5] - b[5]) <= DEDUPE_POS_EPS
  );
}

function obbsMatch(a, b) {
  if (
    Math.abs(a[0] - b[0]) > DEDUPE_POS_EPS ||
    Math.abs(a[1] - b[1]) > DEDUPE_POS_EPS ||
    Math.abs(a[2] - b[2]) > DEDUPE_POS_EPS ||
    Math.abs(a[3] - b[3]) > DEDUPE_POS_EPS ||
    Math.abs(a[6] - b[6]) > DEDUPE_POS_EPS ||
    Math.abs(a[7] - b[7]) > DEDUPE_POS_EPS
  ) {
    return false;
  }
  const sameSign =
    Math.abs(a[4] - b[4]) <= DEDUPE_ANG_EPS && Math.abs(a[5] - b[5]) <= DEDUPE_ANG_EPS;
  const flippedSign =
    Math.abs(a[4] + b[4]) <= DEDUPE_ANG_EPS && Math.abs(a[5] + b[5]) <= DEDUPE_ANG_EPS;
  return sameSign || flippedSign;
}

function hasMatchingBox(list, candidate) {
  for (let i = 0; i < list.length; i++) {
    if (boxesMatch(list[i], candidate)) return true;
  }
  return false;
}

function hasMatchingObb(list, candidate) {
  for (let i = 0; i < list.length; i++) {
    if (obbsMatch(list[i], candidate)) return true;
  }
  return false;
}

export function deriveRuntimeBenchColliders(benches = [], existingBoxes = [], existingObbs = []) {
  const boxes = [];
  const obbs = [];
  if (!Array.isArray(benches) || benches.length === 0) return { boxes, obbs };

  for (let i = 0; i < benches.length; i++) {
    const b = benches[i];
    if (!b?.runtime) continue;
    if (!Number.isFinite(b.x) || !Number.isFinite(b.north) || !Number.isFinite(b.floor)) continue;

    const yaw = Number.isFinite(b.yaw) ? b.yaw : 0;
    const rotY = -yaw;
    const [cx, cn] = localToWorldXN(
      b.x,
      b.north,
      rotY,
      RUNTIME_BENCH_BOUNDS.centerX,
      RUNTIME_BENCH_BOUNDS.centerZ,
    );
    const [c, s] = yawAxisXN(rotY);
    const halfW = RUNTIME_BENCH_BOUNDS.halfW;
    const halfD = RUNTIME_BENCH_BOUNDS.halfD;
    const bottom = b.floor + RUNTIME_BENCH_BOUNDS.minY;
    const top = b.floor + RUNTIME_BENCH_BOUNDS.maxY;

    if (Math.abs(s) < AXIS_ALIGN_EPS) {
      const box = [cx - halfW, cx + halfW, cn - halfD, cn + halfD, bottom, top];
      if (!hasMatchingBox(existingBoxes, box) && !hasMatchingBox(boxes, box)) {
        boxes.push(box);
      }
    } else if (Math.abs(c) < AXIS_ALIGN_EPS) {
      const box = [cx - halfD, cx + halfD, cn - halfW, cn + halfW, bottom, top];
      if (!hasMatchingBox(existingBoxes, box) && !hasMatchingBox(boxes, box)) {
        boxes.push(box);
      }
    } else {
      const obb = [cx, cn, halfW, halfD, c, s, bottom, top];
      if (!hasMatchingObb(existingObbs, obb) && !hasMatchingObb(obbs, obb)) {
        obbs.push(obb);
      }
    }
  }

  return { boxes, obbs };
}

export function deriveRuntimeColliders(district) {
  const staticBoxes = district?.boxes ?? [];
  const staticObbs = district?.obbs ?? [];
  const staticCircles = district?.circles ?? [];

  const overlayColliders = deriveOverlayColliders(district?.overlays);
  const benchColliders = deriveRuntimeBenchColliders(district?.benches, staticBoxes, staticObbs);

  const boxes =
    overlayColliders.boxes.length || benchColliders.boxes.length
      ? [...staticBoxes, ...overlayColliders.boxes, ...benchColliders.boxes]
      : staticBoxes;
  const obbs =
    overlayColliders.obbs.length || benchColliders.obbs.length
      ? [...staticObbs, ...overlayColliders.obbs, ...benchColliders.obbs]
      : staticObbs;
  const circles = overlayColliders.circles.length
    ? [...staticCircles, ...overlayColliders.circles]
    : staticCircles;

  return { boxes, obbs, circles };
}

export function validateOverlayDiscovery(overlay, { spotIds, transitPlatformIds } = {}) {
  const errors = [];
  if (!overlay || typeof overlay !== 'object') {
    return ['overlay must be an object'];
  }
  const id = overlay.id ?? '<missing-id>';
  const kind = overlay.kind;
  if (!OVERLAY_COLLIDER_BUILDERS.has(kind)) {
    errors.push(`overlay "${id}" has unsupported kind "${kind}"`);
  }
  const discovery = overlay.discovery;
  if (!discovery || typeof discovery !== 'object') {
    errors.push(`overlay "${id}" is missing a discovery descriptor`);
    return errors;
  }
  if (!OVERLAY_DISCOVERY_TYPES.has(discovery.type)) {
    errors.push(`overlay "${id}" has invalid discovery.type "${discovery.type}"`);
    return errors;
  }
  if (STRUCTURAL_OVERLAY_KINDS.has(kind)) {
    if (discovery.type !== 'structural') {
      errors.push(`structural overlay "${id}" (${kind}) must have discovery.type === "structural"`);
    }
  } else if (kind === 'trolley-infill-station') {
    if (discovery.type !== 'transit') {
      errors.push(`station overlay "${id}" must have discovery.type === "transit"`);
    } else if (typeof discovery.id !== 'string' || !discovery.id) {
      errors.push(`station overlay "${id}" must specify a non-empty discovery.id`);
    } else if (transitPlatformIds && !transitPlatformIds.has(discovery.id)) {
      errors.push(`station overlay "${id}" references unknown transit platform "${discovery.id}"`);
    }
  } else {
    if (discovery.type !== 'spot') {
      errors.push(`landmark overlay "${id}" (${kind}) must have discovery.type === "spot"`);
    } else if (typeof discovery.id !== 'string' || !discovery.id) {
      errors.push(`landmark overlay "${id}" must specify a non-empty discovery.id`);
    } else if (spotIds && !spotIds.has(discovery.id)) {
      errors.push(`landmark overlay "${id}" references unknown spot "${discovery.id}"`);
    }
  }
  return errors;
}
