// Pure runtime collider derivation and discovery contract validation for
// district.overlays and runtime: true benches. Shared by client and server
// navigation (shared/navigation-core.js) with zero Three.js dependency.

export const BENCH_OBB_HALF_W = 0.86;
export const BENCH_OBB_HALF_D = 0.22;
export const BENCH_OBB_HEIGHT = 0.95;

const AXIS_ALIGN_EPS = 1e-4;
const DEDUPE_POS_EPS = 0.02;
const DEDUPE_ANG_EPS = 0.01;

export const OVERLAY_DISCOVERY_TYPES = new Set(['spot', 'transit', 'structural']);
export const STRUCTURAL_OVERLAY_KINDS = new Set(['station-stair', 'terrace-bridge']);

function pushRotatedBox(boxes, obbs, cx, cn, halfW, halfD, c, s, bottom, top) {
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
  const radius = Number.isFinite(def.radius) && def.radius > 0 ? def.radius : 4.0;

  for (let i = 0; i < 4; i++) {
    const angle = (i * Math.PI) / 2 + Math.PI / 4;
    const px = x + Math.cos(angle) * radius;
    const pn = north - Math.sin(angle) * radius;
    // Stone plinth (radius 0.65, height 0.4) + pillar shaft (radius 0.18, height 3.6)
    out.circles.push([px, pn, 0.65, floor, floor + 0.4]);
    out.circles.push([px, pn, 0.18, floor, floor + 3.6]);
  }
}

function derivePlazaKiosk(def, out) {
  const x = Number.isFinite(def.x) ? def.x : 0;
  const north = Number.isFinite(def.north) ? def.north : 0;
  const floor = Number.isFinite(def.floor) ? def.floor : 0;
  const yaw = Number.isFinite(def.yaw) ? def.yaw : 0;
  // Kiosk base: BoxGeometry(2.6, 1.1, 1.8) rotated by (0, yaw, 0) in Three.js.
  // Local +X maps to (cos(yaw), sin(yaw)) in (x, north).
  pushRotatedBox(
    out.boxes,
    out.obbs,
    x,
    north,
    1.3,
    0.9,
    Math.cos(yaw),
    Math.sin(yaw),
    floor,
    floor + 1.1,
  );
}

function deriveCafeTerrace(def, out) {
  const x = Number.isFinite(def.x) ? def.x : 0;
  const north = Number.isFinite(def.north) ? def.north : 0;
  const floor = Number.isFinite(def.floor) ? def.floor : 0;
  const yaw = Number.isFinite(def.yaw) ? def.yaw : 0;
  const width = Number.isFinite(def.width) && def.width > 0 ? def.width : 4.8;
  const depth = Number.isFinite(def.depth) && def.depth > 0 ? def.depth : 3.6;

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const toWorld = (lx, lz) => [x + lx * cosY + lz * sinY, north + lx * sinY - lz * cosY];

  const hw = width * 0.5;
  const hd = depth * 0.5;
  const corners = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
  ];
  for (let i = 0; i < corners.length; i++) {
    const [cx, cn] = toWorld(corners[i][0], corners[i][1]);
    // Plinth scaled (0.62, 0.9, 0.62) -> r = 0.65 * 0.62 = 0.403, h = 0.36
    // Pillar scaled (0.85, 0.84, 0.85) -> r = 0.18 * 0.85 = 0.153, h = 3.02
    out.circles.push([cx, cn, 0.403, floor, floor + 0.36]);
    out.circles.push([cx, cn, 0.153, floor, floor + 3.02]);
  }

  // Two bistro cafe tables (top radius 0.68, top surface at floor + 0.82)
  for (let i = 0; i < 2; i++) {
    const offset = (i === 0 ? -1 : 1) * width * 0.24;
    const [tx, tn] = toWorld(offset, 0);
    out.circles.push([tx, tn, 0.68, floor, floor + 0.82]);
  }
}

function deriveCasaHearth(def, out) {
  const x = Number.isFinite(def.x) ? def.x : 0;
  const north = Number.isFinite(def.north) ? def.north : 0;
  const floor = Number.isFinite(def.floor) ? def.floor : 0;
  const yaw = Number.isFinite(def.yaw) ? def.yaw : 0;
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);

  // Central stone hearth plinth: radius 0.65 * 1.15, height 0.4 * 1.2 at floor + 0.24.
  out.circles.push([x, north, 0.7475, floor, floor + 0.48]);
  // Two slender stone framing jambs: radius 0.18 * 0.68, height 3.6 * 0.4 at floor + 0.72.
  for (const sx of [-0.62, 0.62]) {
    out.circles.push([x + sx * cosY, north + sx * sinY, 0.1224, floor, floor + 1.44]);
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
  const canopyH = 3.6;
  const insetX = Math.min(0.6, deckW * 0.12);
  const insetN = Math.min(0.6, deckD * 0.12);
  const px0 = x0 + insetX;
  const px1 = x1 - insetX;
  const pn0 = n0 + insetN;
  const pn1 = n1 - insetN;

  for (const px of [px0, px1]) {
    for (const pn of [pn0, pn1]) {
      // Canopy column (radiusScale 1.0 -> r = 0.18)
      out.circles.push([px, pn, 0.18, floor, floor + canopyH]);
      // Structural viaduct pier down to street level (radiusScale 1.6 -> r = 0.288)
      if (floor - 0.4 > groundFloor) {
        out.circles.push([px, pn, 0.288, groundFloor, floor - 0.4]);
      }
    }
  }

  if (Array.isArray(def.towerBounds) && def.towerBounds.length >= 4) {
    const [tx0, tx1, tn0, tn1] = def.towerBounds;
    for (const tx of [tx0 + 0.16, tx1 - 0.16]) {
      for (const tn of [tn0 + 0.16, tn1 - 0.16]) {
        // Switchback stair tower corner pillars (radiusScale 1.0 -> r = 0.18)
        out.circles.push([tx, tn, 0.18, groundFloor, floor + 0.9]);
      }
    }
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

    // art/coco_geom.py facing_yaw(angle) = atan2(sin(angle), -cos(angle)) => angle = pi - yaw.
    // Therefore cos(angle) = -cos(yaw) and sin(angle) = sin(yaw).
    const yaw = Number.isFinite(b.yaw) ? b.yaw : 0;
    const c = -Math.cos(yaw);
    const s = Math.sin(yaw);
    const bottom = b.floor;
    const top = b.floor + BENCH_OBB_HEIGHT;

    if (Math.abs(s) < AXIS_ALIGN_EPS) {
      const box = [
        b.x - BENCH_OBB_HALF_W,
        b.x + BENCH_OBB_HALF_W,
        b.north - BENCH_OBB_HALF_D,
        b.north + BENCH_OBB_HALF_D,
        bottom,
        top,
      ];
      if (!hasMatchingBox(existingBoxes, box) && !hasMatchingBox(boxes, box)) {
        boxes.push(box);
      }
    } else if (Math.abs(c) < AXIS_ALIGN_EPS) {
      const box = [
        b.x - BENCH_OBB_HALF_D,
        b.x + BENCH_OBB_HALF_D,
        b.north - BENCH_OBB_HALF_W,
        b.north + BENCH_OBB_HALF_W,
        bottom,
        top,
      ];
      if (!hasMatchingBox(existingBoxes, box) && !hasMatchingBox(boxes, box)) {
        boxes.push(box);
      }
    } else {
      const obb = [b.x, b.north, BENCH_OBB_HALF_W, BENCH_OBB_HALF_D, c, s, bottom, top];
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
