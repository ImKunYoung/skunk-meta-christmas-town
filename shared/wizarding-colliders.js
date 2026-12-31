// Pure wizarding village collider & walkable surface derivation and module
// definition validation. Shared by client and server navigation
// (shared/navigation-core.js) and district maps (src/map-geometry.js) with
// zero Three.js dependency.

const AXIS_ALIGN_EPS = 1e-4;

export const WIZARDING_CLEARANCE = Object.freeze({
  MIN_GATEWAY_WIDTH: 2.6,
  MIN_GATEWAY_HEIGHT: 3.4,
  MIN_STREET_WIDTH: 3.6,
  MIN_SQUARE_WIDTH: 10.0,
  MIN_SQUARE_DEPTH: 10.0,
  CURB_HEIGHT: 1.05,
  CURB_THICKNESS: 0.42,
  PARAPET_HEIGHT: 1.1,
  PARAPET_THICKNESS: 0.48,
});

function finiteOr(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function positiveOr(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

function toWorldXN(cx, cn, cosY, sinY, lx, ln) {
  return [cx + lx * cosY - ln * sinY, cn + lx * sinY + ln * cosY];
}

function pushRotatedBox(boxes, obbs, cx, cn, halfW, halfD, c, s, bottom, top) {
  if (!(halfW > 0 && halfD > 0 && top > bottom)) return;
  if (Math.abs(s) < AXIS_ALIGN_EPS) {
    boxes.push([cx - halfW, cx + halfW, cn - halfD, cn + halfD, bottom, top]);
  } else if (Math.abs(c) < AXIS_ALIGN_EPS) {
    boxes.push([cx - halfD, cx + halfD, cn - halfW, cn + halfW, bottom, top]);
  } else {
    obbs.push([cx, cn, halfW, halfD, c, s, bottom, top]);
  }
}

function pushLocalBox(boxes, obbs, cx, cn, cosY, sinY, lx, ln, halfW, halfD, bottom, top) {
  const [wx, wn] = toWorldXN(cx, cn, cosY, sinY, lx, ln);
  pushRotatedBox(boxes, obbs, wx, wn, halfW, halfD, cosY, sinY, bottom, top);
}

function pushLocalWalkSurface(
  walks,
  quads,
  region,
  cx,
  cn,
  cosY,
  sinY,
  lx0,
  lx1,
  ln0,
  ln1,
  h0,
  h1 = h0,
) {
  const minLx = Math.min(lx0, lx1);
  const maxLx = Math.max(lx0, lx1);
  const minLn = Math.min(ln0, ln1);
  const maxLn = Math.max(ln0, ln1);
  if (!(maxLx > minLx && maxLn > minLn)) return;

  const isFlat = Math.abs(h1 - h0) < 1e-6;
  if (isFlat && Math.abs(sinY) < AXIS_ALIGN_EPS) {
    const sign = cosY >= 0 ? 1 : -1;
    const xA = cx + minLx * sign;
    const xB = cx + maxLx * sign;
    const nA = cn + minLn * sign;
    const nB = cn + maxLn * sign;
    walks.push([
      region,
      Math.min(xA, xB),
      Math.max(xA, xB),
      Math.min(nA, nB),
      Math.max(nA, nB),
      h0,
    ]);
    return;
  }
  if (isFlat && Math.abs(cosY) < AXIS_ALIGN_EPS) {
    const sign = sinY >= 0 ? 1 : -1;
    const xA = cx - minLn * sign;
    const xB = cx - maxLn * sign;
    const nA = cn + minLx * sign;
    const nB = cn + maxLx * sign;
    walks.push([
      region,
      Math.min(xA, xB),
      Math.max(xA, xB),
      Math.min(nA, nB),
      Math.max(nA, nB),
      h0,
    ]);
    return;
  }

  const [ax, ay] = toWorldXN(cx, cn, cosY, sinY, minLx, ln0);
  const [bx, by] = toWorldXN(cx, cn, cosY, sinY, maxLx, ln0);
  const [qcx, qcy] = toWorldXN(cx, cn, cosY, sinY, maxLx, ln1);
  const [dx, dy] = toWorldXN(cx, cn, cosY, sinY, minLx, ln1);
  quads.push([region, ax, ay, bx, by, qcx, qcy, dx, dy, h0, h1]);
}

function regionNameFor(def, fallback) {
  return typeof def.region === 'string' && def.region ? def.region : (def.id ?? fallback);
}

function computePolylineNormals(points) {
  const count = points.length;
  const normals = new Array(count);
  for (let i = 0; i < count; i++) {
    let tx = 0;
    let tn = 0;
    if (i > 0) {
      const dx = points[i][0] - points[i - 1][0];
      const dn = points[i][1] - points[i - 1][1];
      const len = Math.hypot(dx, dn);
      if (len > 1e-6) {
        tx += dx / len;
        tn += dn / len;
      }
    }
    if (i < count - 1) {
      const dx = points[i + 1][0] - points[i][0];
      const dn = points[i + 1][1] - points[i][1];
      const len = Math.hypot(dx, dn);
      if (len > 1e-6) {
        tx += dx / len;
        tn += dn / len;
      }
    }
    const tLen = Math.hypot(tx, tn);
    if (tLen > 1e-6) {
      tx /= tLen;
      tn /= tLen;
      // Left normal perpendicular to tangent (tx, tn)
      normals[i] = [-tn, tx];
    } else {
      normals[i] = [0, 1];
    }
  }
  return normals;
}

function deriveVillageGateway(def, out) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const openingWidth = Math.max(
    WIZARDING_CLEARANCE.MIN_GATEWAY_WIDTH,
    positiveOr(def.openingWidth, 4.4),
  );
  const height = Math.max(WIZARDING_CLEARANCE.MIN_GATEWAY_HEIGHT, positiveOr(def.height, 5.6));
  const depth = positiveOr(def.depth, 1.8);
  const pierWidth = positiveOr(def.pierWidth, 0.9);
  const thresholdHalfDepth = Math.max(depth * 0.5, positiveOr(def.thresholdHalfDepth, 1.7));
  const region = regionNameFor(def, 'wizarding-gateway');

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const pierCenterOffset = openingWidth * 0.5 + pierWidth * 0.5;

  // Flanking stone piers leaving clear openingWidth between them.
  for (const side of [-1, 1]) {
    pushLocalBox(
      out.boxes,
      out.obbs,
      x,
      north,
      cosY,
      sinY,
      side * pierCenterOffset,
      0,
      pierWidth * 0.5,
      depth * 0.5,
      floor,
      floor + height,
    );
  }

  // Walkable cobblestone threshold bridging Mirador del Café Oeste and the high street.
  if (def.walkable !== false) {
    const halfWalkW = openingWidth * 0.5;
    pushLocalWalkSurface(
      out.walks,
      out.quads,
      region,
      x,
      north,
      cosY,
      sinY,
      -halfWalkW,
      halfWalkW,
      -thresholdHalfDepth,
      thresholdHalfDepth,
      floor,
    );
  }
}

function deriveCobbleStreet(def, out) {
  const floor = finiteOr(def.floor, 0);
  const width = Math.max(WIZARDING_CLEARANCE.MIN_STREET_WIDTH, positiveOr(def.width, 6.2));
  const curbHeight = positiveOr(def.curbHeight, WIZARDING_CLEARANCE.CURB_HEIGHT);
  const curbThickness = positiveOr(def.curbThickness, WIZARDING_CLEARANCE.CURB_THICKNESS);
  const region = regionNameFor(def, 'wizarding-street');
  const halfW = width * 0.5;

  // Curved polyline street mode: shared mitered vertices between consecutive quads.
  if (Array.isArray(def.points) && def.points.length >= 2) {
    const pts = def.points;
    const normals = computePolylineNormals(pts);
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      const n0 = normals[i];
      const n1 = normals[i + 1];
      const h0 = finiteOr(p0[2], floor);
      const h1 = finiteOr(p1[2], floor);

      const ax = p0[0] - n0[0] * halfW;
      const ay = p0[1] - n0[1] * halfW;
      const bx = p0[0] + n0[0] * halfW;
      const by = p0[1] + n0[1] * halfW;
      const cx = p1[0] + n1[0] * halfW;
      const cy = p1[1] + n1[1] * halfW;
      const dx = p1[0] - n1[0] * halfW;
      const dy = p1[1] - n1[1] * halfW;

      out.quads.push([region, ax, ay, bx, by, cx, cy, dx, dy, h0, h1]);

      if (def.curbs !== false) {
        const segDx = p1[0] - p0[0];
        const segDn = p1[1] - p0[1];
        const segLen = Math.hypot(segDx, segDn);
        if (segLen > 1e-4) {
          const ux = segDx / segLen;
          const un = segDn / segLen;
          // Local +ln along segment direction (ux, un), local +lx = (un, -ux).
          // In toWorldXN: (-sinY, cosY) = (ux, un) => cosY = un, sinY = -ux.
          const cosY = un;
          const sinY = -ux;
          const midX = (p0[0] + p1[0]) * 0.5;
          const midN = (p0[1] + p1[1]) * 0.5;
          const curbOffset = halfW + curbThickness * 0.5;
          const minH = Math.min(h0, h1);
          const maxH = Math.max(h0, h1) + curbHeight;
          for (const side of [-1, 1]) {
            pushLocalBox(
              out.boxes,
              out.obbs,
              midX,
              midN,
              cosY,
              sinY,
              side * curbOffset,
              0,
              curbThickness * 0.5,
              segLen * 0.5 + 0.12,
              minH,
              maxH,
            );
          }
        }
      }
    }
    return;
  }

  // Straight street segment fallback.
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const yaw = finiteOr(def.yaw, 0);
  const length = positiveOr(def.length, 16.0);
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const halfL = length * 0.5;

  pushLocalWalkSurface(
    out.walks,
    out.quads,
    region,
    x,
    north,
    cosY,
    sinY,
    -halfW,
    halfW,
    -halfL,
    halfL,
    floor,
  );

  if (def.curbs !== false) {
    const curbOffset = halfW + curbThickness * 0.5;
    for (const side of [-1, 1]) {
      pushLocalBox(
        out.boxes,
        out.obbs,
        x,
        north,
        cosY,
        sinY,
        side * curbOffset,
        0,
        curbThickness * 0.5,
        halfL,
        floor,
        floor + curbHeight,
      );
    }
  }
}

function deriveCrookedStorefront(def, out) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const width = positiveOr(def.width, 6.4);
  const depth = positiveOr(def.depth, 5.2);
  const stories = Math.max(1, Math.min(4, Math.round(positiveOr(def.stories, 2))));
  const storyHeight = positiveOr(def.storyHeight, 3.3);
  const totalHeight = stories * storyHeight + 2.4;

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);

  // Solid storefront footprint collider blocking wall pass-through.
  pushLocalBox(
    out.boxes,
    out.obbs,
    x,
    north,
    cosY,
    sinY,
    0,
    0,
    width * 0.5,
    depth * 0.5,
    floor,
    floor + totalHeight,
  );
}

function pushSplitPerimeterWall(
  out,
  x,
  north,
  cosY,
  sinY,
  axis,
  fixedCoord,
  spanHalf,
  opening,
  wallT,
  bottom,
  top,
) {
  const halfOpen = opening > 0 ? Math.min(spanHalf - 0.5, opening * 0.5) : 0;
  const segments =
    halfOpen > 0
      ? [
          [-spanHalf, -halfOpen],
          [halfOpen, spanHalf],
        ]
      : [[-spanHalf, spanHalf]];

  for (const [a, b] of segments) {
    const segHalf = (b - a) * 0.5;
    if (segHalf <= 0.05) continue;
    const mid = (a + b) * 0.5;
    if (axis === 'x') {
      pushLocalBox(
        out.boxes,
        out.obbs,
        x,
        north,
        cosY,
        sinY,
        mid,
        fixedCoord,
        segHalf,
        wallT * 0.5,
        bottom,
        top,
      );
    } else {
      pushLocalBox(
        out.boxes,
        out.obbs,
        x,
        north,
        cosY,
        sinY,
        fixedCoord,
        mid,
        wallT * 0.5,
        segHalf,
        bottom,
        top,
      );
    }
  }
}

function deriveVillageSquare(def, out) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const width = Math.max(WIZARDING_CLEARANCE.MIN_SQUARE_WIDTH, positiveOr(def.width, 24.0));
  const depth = Math.max(WIZARDING_CLEARANCE.MIN_SQUARE_DEPTH, positiveOr(def.depth, 22.0));
  const wallT = positiveOr(def.parapetThickness, WIZARDING_CLEARANCE.PARAPET_THICKNESS);
  const parapetH = positiveOr(def.parapetHeight, WIZARDING_CLEARANCE.PARAPET_HEIGHT);
  const northOpening = Math.max(0, finiteOr(def.northOpening, 0));
  const southOpening = Math.max(0, finiteOr(def.southOpening, 0));
  const eastOpening = Math.max(0, finiteOr(def.eastOpening, 0));
  const westOpening = Math.max(0, finiteOr(def.westOpening, 0));
  const region = regionNameFor(def, 'wizarding-square');

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const halfW = width * 0.5;
  const halfD = depth * 0.5;

  pushLocalWalkSurface(
    out.walks,
    out.quads,
    region,
    x,
    north,
    cosY,
    sinY,
    -halfW,
    halfW,
    -halfD,
    halfD,
    floor,
  );

  // Perimeter stone parapet walls with configurable openings.
  pushSplitPerimeterWall(
    out,
    x,
    north,
    cosY,
    sinY,
    'x',
    halfD + wallT * 0.5,
    halfW + wallT,
    northOpening,
    wallT,
    floor,
    floor + parapetH,
  );
  pushSplitPerimeterWall(
    out,
    x,
    north,
    cosY,
    sinY,
    'x',
    -(halfD + wallT * 0.5),
    halfW + wallT,
    southOpening,
    wallT,
    floor,
    floor + parapetH,
  );
  pushSplitPerimeterWall(
    out,
    x,
    north,
    cosY,
    sinY,
    'n',
    halfW + wallT * 0.5,
    halfD,
    eastOpening,
    wallT,
    floor,
    floor + parapetH,
  );
  pushSplitPerimeterWall(
    out,
    x,
    north,
    cosY,
    sinY,
    'n',
    -(halfW + wallT * 0.5),
    halfD,
    westOpening,
    wallT,
    floor,
    floor + parapetH,
  );

  // Optional central magical lantern obelisk / cauldron fountain plinth.
  const monumentRadius = finiteOr(def.monumentRadius, 1.5);
  if (monumentRadius > 0) {
    out.circles.push([x, north, monumentRadius, floor, floor + 4.8]);
  }
}

function deriveLanternPost(def, out) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const radius = positiveOr(def.radius, 0.24);
  const height = positiveOr(def.height, 4.2);

  out.circles.push([x, north, radius, floor, floor + height]);
}

const WIZARDING_COLLIDER_BUILDERS = new Map([
  ['village-gateway', deriveVillageGateway],
  ['cobble-street', deriveCobbleStreet],
  ['crooked-storefront', deriveCrookedStorefront],
  ['village-square', deriveVillageSquare],
  ['lantern-post', deriveLanternPost],
]);

export const WIZARDING_MODULE_KINDS = Object.freeze(Array.from(WIZARDING_COLLIDER_BUILDERS.keys()));

export function validateWizardingModule(def) {
  const errors = [];
  if (!def || typeof def !== 'object') {
    return ['wizarding module must be an object'];
  }
  const id = typeof def.id === 'string' && def.id.trim() ? def.id : '<missing-id>';
  if (typeof def.id !== 'string' || !def.id.trim()) {
    errors.push('wizarding module must specify a non-empty string id');
  }
  if (!WIZARDING_COLLIDER_BUILDERS.has(def.kind)) {
    errors.push(`wizarding module "${id}" has unsupported kind "${def.kind}"`);
    return errors;
  }
  for (const coord of ['x', 'north', 'floor', 'yaw']) {
    if (def[coord] !== undefined && !Number.isFinite(def[coord])) {
      errors.push(`wizarding module "${id}" has non-finite ${coord}`);
    }
  }

  if (def.kind === 'village-gateway') {
    if (
      def.openingWidth !== undefined &&
      def.openingWidth < WIZARDING_CLEARANCE.MIN_GATEWAY_WIDTH
    ) {
      errors.push(
        `wizarding module "${id}" openingWidth (${def.openingWidth}) must be >= ${WIZARDING_CLEARANCE.MIN_GATEWAY_WIDTH}m`,
      );
    }
    if (def.height !== undefined && def.height < WIZARDING_CLEARANCE.MIN_GATEWAY_HEIGHT) {
      errors.push(
        `wizarding module "${id}" height (${def.height}) must be >= ${WIZARDING_CLEARANCE.MIN_GATEWAY_HEIGHT}m`,
      );
    }
  } else if (def.kind === 'cobble-street') {
    if (def.width !== undefined && def.width < WIZARDING_CLEARANCE.MIN_STREET_WIDTH) {
      errors.push(
        `wizarding module "${id}" width (${def.width}) must be >= ${WIZARDING_CLEARANCE.MIN_STREET_WIDTH}m`,
      );
    }
    if (def.points !== undefined) {
      if (!Array.isArray(def.points) || def.points.length < 2) {
        errors.push(`wizarding module "${id}" points must be an array of at least 2 waypoints`);
      } else {
        for (let i = 0; i < def.points.length; i++) {
          const pt = def.points[i];
          if (
            !Array.isArray(pt) ||
            pt.length < 2 ||
            !Number.isFinite(pt[0]) ||
            !Number.isFinite(pt[1])
          ) {
            errors.push(`wizarding module "${id}" has invalid waypoint at index ${i}`);
          }
        }
      }
    }
  } else if (def.kind === 'village-square') {
    if (def.width !== undefined && def.width < WIZARDING_CLEARANCE.MIN_SQUARE_WIDTH) {
      errors.push(
        `wizarding module "${id}" width (${def.width}) must be >= ${WIZARDING_CLEARANCE.MIN_SQUARE_WIDTH}m`,
      );
    }
    if (def.depth !== undefined && def.depth < WIZARDING_CLEARANCE.MIN_SQUARE_DEPTH) {
      errors.push(
        `wizarding module "${id}" depth (${def.depth}) must be >= ${WIZARDING_CLEARANCE.MIN_SQUARE_DEPTH}m`,
      );
    }
  }

  return errors;
}

export function validateWizardingModules(modules = []) {
  if (!Array.isArray(modules)) {
    return { valid: false, errors: ['wizardingModules must be an array'] };
  }
  const errors = [];
  const seenIds = new Set();
  for (let i = 0; i < modules.length; i++) {
    const def = modules[i];
    const modErrors = validateWizardingModule(def);
    for (let j = 0; j < modErrors.length; j++) {
      errors.push(modErrors[j]);
    }
    if (typeof def?.id === 'string' && def.id.trim()) {
      if (seenIds.has(def.id)) {
        errors.push(`duplicate wizarding module id "${def.id}"`);
      } else {
        seenIds.add(def.id);
      }
    }
  }
  return { valid: errors.length === 0, errors };
}

export function deriveWizardingColliders(modules = []) {
  const out = { boxes: [], obbs: [], circles: [], walks: [], quads: [] };
  if (!Array.isArray(modules) || modules.length === 0) return out;
  for (let i = 0; i < modules.length; i++) {
    const def = modules[i];
    if (!def || typeof def !== 'object') continue;
    const builder = WIZARDING_COLLIDER_BUILDERS.get(def.kind);
    if (builder) builder(def, out);
  }
  return out;
}
