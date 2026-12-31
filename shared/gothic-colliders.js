// Pure Gothic castle collider & walkable surface derivation and module
// definition validation. Shared by client and server navigation
// (shared/navigation-core.js) with zero Three.js dependency.

import { AXIS_ALIGN_EPS, pushRotatedBox } from './overlay-colliders.js';

export const GOTHIC_CLEARANCE = Object.freeze({
  MIN_ARCH_WIDTH: 2.2,
  MIN_ARCH_HEIGHT: 3.0,
  MIN_CORRIDOR_WIDTH: 2.4,
  MIN_CORRIDOR_HEIGHT: 3.4,
  MIN_STAIR_WIDTH: 1.8,
  MAX_STAIR_SLOPE: 0.75,
  MIN_BALCONY_DEPTH: 1.8,
  MIN_BALCONY_WIDTH: 2.0,
  PARAPET_HEIGHT: 1.1,
  PARAPET_THICKNESS: 0.36,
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

  // Quad format: [region, ax, ay, bx, by, cx, cy, dx, dy, h0, h1]
  // Start edge (a, b) is at ln0 (height h0); end edge (d, c) is at ln1 (height h1).
  const [ax, ay] = toWorldXN(cx, cn, cosY, sinY, minLx, ln0);
  const [bx, by] = toWorldXN(cx, cn, cosY, sinY, maxLx, ln0);
  const [qcx, qcy] = toWorldXN(cx, cn, cosY, sinY, maxLx, ln1);
  const [dx, dy] = toWorldXN(cx, cn, cosY, sinY, minLx, ln1);
  quads.push([region, ax, ay, bx, by, qcx, qcy, dx, dy, h0, h1]);
}

function regionNameFor(def, fallback) {
  return typeof def.region === 'string' && def.region ? def.region : (def.id ?? fallback);
}

function pushTowerDeckAndParapets(
  out,
  region,
  x,
  north,
  cosY,
  sinY,
  entrySide,
  outerHalf,
  innerHalf,
  wallOffset,
  parapetHalfSpan,
  wallT,
  deckFloor,
  parapetH,
) {
  const walkLx0 = entrySide === 'west' ? -outerHalf : -innerHalf;
  const walkLx1 = entrySide === 'east' ? outerHalf : innerHalf;
  const walkLn0 = entrySide === 'south' ? -outerHalf : -innerHalf;
  const walkLn1 = entrySide === 'north' ? outerHalf : innerHalf;

  pushLocalWalkSurface(
    out.walks,
    out.quads,
    region,
    x,
    north,
    cosY,
    sinY,
    walkLx0,
    walkLx1,
    walkLn0,
    walkLn1,
    deckFloor,
  );

  const halfWallT = wallT * 0.5;
  const parapetTop = deckFloor + parapetH;
  if (entrySide !== 'north') {
    pushLocalBox(
      out.boxes,
      out.obbs,
      x,
      north,
      cosY,
      sinY,
      0,
      wallOffset,
      parapetHalfSpan,
      halfWallT,
      deckFloor,
      parapetTop,
    );
  }
  if (entrySide !== 'south') {
    pushLocalBox(
      out.boxes,
      out.obbs,
      x,
      north,
      cosY,
      sinY,
      0,
      -wallOffset,
      parapetHalfSpan,
      halfWallT,
      deckFloor,
      parapetTop,
    );
  }
  if (entrySide !== 'east') {
    pushLocalBox(
      out.boxes,
      out.obbs,
      x,
      north,
      cosY,
      sinY,
      wallOffset,
      0,
      halfWallT,
      parapetHalfSpan,
      deckFloor,
      parapetTop,
    );
  }
  if (entrySide !== 'west') {
    pushLocalBox(
      out.boxes,
      out.obbs,
      x,
      north,
      cosY,
      sinY,
      -wallOffset,
      0,
      halfWallT,
      parapetHalfSpan,
      deckFloor,
      parapetTop,
    );
  }
}

function deriveConicalTurret(def, out) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const radius = positiveOr(def.radius, 2.8);
  const shaftHeight = positiveOr(def.shaftHeight, 8.0);
  const deckFloor = floor + shaftHeight;
  const parapetH = positiveOr(def.parapetHeight, GOTHIC_CLEARANCE.PARAPET_HEIGHT);
  const region = regionNameFor(def, 'gothic-turret');

  // Solid cylindrical turret shaft up to the deck floor (top === deckFloor so
  // players standing on deckFloor are not blocked by the shaft beneath them).
  out.circles.push([x, north, radius * 1.04, floor, deckFloor]);

  // Optional elevated walkable tower observation deck + perimeter battlements.
  if (def.walkableDeck !== false && radius >= 1.8) {
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const wallT = GOTHIC_CLEARANCE.PARAPET_THICKNESS;
    const wallOffset = radius * 0.96;
    const innerHalf = Math.max(1.0, wallOffset - wallT * 0.5);
    const parapetHalfSpan = wallOffset + wallT * 0.5;
    const entrySide = def.entrySide ?? 'south';

    pushTowerDeckAndParapets(
      out,
      region,
      x,
      north,
      cosY,
      sinY,
      entrySide,
      radius,
      innerHalf,
      wallOffset,
      parapetHalfSpan,
      wallT,
      deckFloor,
      parapetH,
    );

    // Four iron canopy corner posts matching buildConicalTurret visual posts.
    const postCoord = radius * 0.86 * 0.7;
    for (const sx of [-1, 1]) {
      for (const sn of [-1, 1]) {
        pushLocalBox(
          out.boxes,
          out.obbs,
          x,
          north,
          cosY,
          sinY,
          sx * postCoord,
          sn * postCoord,
          0.09,
          0.09,
          deckFloor,
          deckFloor + 3.0,
        );
      }
    }
  }
}

function derivePointedArchway(def, out) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const openingWidth = Math.max(GOTHIC_CLEARANCE.MIN_ARCH_WIDTH, positiveOr(def.openingWidth, 3.2));
  const height = Math.max(GOTHIC_CLEARANCE.MIN_ARCH_HEIGHT, positiveOr(def.height, 4.8));
  const depth = positiveOr(def.depth, 1.4);
  const pierWidth = positiveOr(def.pierWidth, 0.72);
  const region = regionNameFor(def, 'gothic-archway');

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

  // Optional walkable threshold strip through the archway.
  if (def.walkable !== false) {
    const halfWalkW = openingWidth * 0.5;
    const halfWalkD = Math.max(depth * 0.5, 1.2);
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
      -halfWalkD,
      halfWalkD,
      floor,
    );
  }
}

function deriveRibbedCorridor(def, out) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const width = Math.max(GOTHIC_CLEARANCE.MIN_CORRIDOR_WIDTH, positiveOr(def.width, 4.4));
  const length = positiveOr(def.length, 12.0);
  const height = Math.max(GOTHIC_CLEARANCE.MIN_CORRIDOR_HEIGHT, positiveOr(def.height, 4.8));
  const wallThickness = positiveOr(def.wallThickness, 0.48);
  const region = regionNameFor(def, 'gothic-corridor');

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const halfW = width * 0.5;
  const halfL = length * 0.5;

  // Walkable vaulted corridor floor (clear interior width).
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

  // Solid flanking arcade/buttress walls along left and right edges.
  const wallOffset = halfW + wallThickness * 0.5;
  const wallTop = def.openArcade ? floor + GOTHIC_CLEARANCE.PARAPET_HEIGHT : floor + height;
  for (const side of [-1, 1]) {
    pushLocalBox(
      out.boxes,
      out.obbs,
      x,
      north,
      cosY,
      sinY,
      side * wallOffset,
      0,
      wallThickness * 0.5,
      halfL,
      floor,
      wallTop,
    );
  }
}

function deriveCrenellatedParapet(def, out) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const length = positiveOr(def.length, 10.0);
  const height = positiveOr(def.height, 1.45);
  const thickness = positiveOr(def.thickness, 0.56);
  const walkwayWidth = finiteOr(def.walkwayWidth, 0);
  const region = regionNameFor(def, 'gothic-parapet');

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);

  // Solid crenellated battlement wall centered at (x, north).
  pushLocalBox(
    out.boxes,
    out.obbs,
    x,
    north,
    cosY,
    sinY,
    0,
    0,
    length * 0.5,
    thickness * 0.5,
    floor,
    floor + height,
  );

  // Optional walkable rampart ledge on the interior (-ln) side of the parapet.
  if (walkwayWidth >= GOTHIC_CLEARANCE.MIN_STAIR_WIDTH) {
    const ln1 = -thickness * 0.5;
    const ln0 = ln1 - walkwayWidth;
    pushLocalWalkSurface(
      out.walks,
      out.quads,
      region,
      x,
      north,
      cosY,
      sinY,
      -length * 0.5,
      length * 0.5,
      ln0,
      ln1,
      floor,
    );

    if (def.southParapet === true) {
      const halfL = length * 0.5;
      const southH = positiveOr(def.southParapetHeight, GOTHIC_CLEARANCE.PARAPET_HEIGHT);
      const southT = positiveOr(def.southParapetThickness, GOTHIC_CLEARANCE.PARAPET_THICKNESS);
      const southOpening = Math.max(0, finiteOr(def.southOpening, 0));
      const southOpeningOffset = finiteOr(def.southOpeningOffset, 0);
      const openMin =
        southOpening > 0 ? Math.max(-halfL, southOpeningOffset - southOpening * 0.5) : 0;
      const openMax =
        southOpening > 0 ? Math.min(halfL, southOpeningOffset + southOpening * 0.5) : 0;
      const segments =
        southOpening > 0 && openMax > openMin
          ? [
              [-halfL, openMin],
              [openMax, halfL],
            ]
          : [[-halfL, halfL]];
      const railLn = ln0 + southT * 0.5;
      for (const [a, b] of segments) {
        const segHalf = (b - a) * 0.5;
        if (segHalf <= 0.05) continue;
        pushLocalBox(
          out.boxes,
          out.obbs,
          x,
          north,
          cosY,
          sinY,
          (a + b) * 0.5,
          railLn,
          segHalf,
          southT * 0.5,
          floor,
          floor + southH,
        );
      }
    }
  }
}

function deriveStainedGlassWindow(def, out) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const width = positiveOr(def.width, 2.4);
  const height = positiveOr(def.height, 4.2);
  const thickness = positiveOr(def.thickness, 0.44);

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);

  // Solid stone window surround/sill wall blocking pass-through.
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
    thickness * 0.5,
    floor,
    floor + height,
  );
}

function deriveClockAstronomyTower(def, out) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const width = Math.max(4.4, positiveOr(def.width, 6.4));
  const shaftHeight = positiveOr(def.shaftHeight, 12.0);
  const deckFloor = floor + shaftHeight;
  const parapetH = positiveOr(def.parapetHeight, GOTHIC_CLEARANCE.PARAPET_HEIGHT);
  const wallT = positiveOr(def.wallThickness, 0.52);
  const region = regionNameFor(def, 'gothic-clock-tower');

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const halfW = width * 0.5;
  const innerHalf = Math.max(1.4, halfW - wallT);

  // Solid lower tower body from ground floor up to deckFloor.
  pushLocalBox(out.boxes, out.obbs, x, north, cosY, sinY, 0, 0, halfW, halfW, floor, deckFloor);

  // Elevated walkable astronomy observatory deck + perimeter parapet railings
  // (extending flush to the outer face on entrySide while leaving entrySide open
  // or split around an explicit entryWidth opening).
  const entrySide = def.entrySide ?? 'south';
  const entryWidth = positiveOr(def.entryWidth, 0);
  const railOffset = innerHalf + wallT * 0.5;
  pushTowerDeckAndParapets(
    out,
    region,
    x,
    north,
    cosY,
    sinY,
    entrySide,
    halfW,
    innerHalf,
    railOffset,
    halfW,
    wallT,
    deckFloor,
    parapetH,
  );
  if (entryWidth > 0) {
    const parapetTop = deckFloor + parapetH;
    if (entrySide === 'north' || entrySide === 'south') {
      pushSplitPerimeterWall(
        out,
        x,
        north,
        cosY,
        sinY,
        'x',
        entrySide === 'north' ? railOffset : -railOffset,
        halfW,
        entryWidth,
        wallT,
        deckFloor,
        parapetTop,
      );
    } else if (entrySide === 'east' || entrySide === 'west') {
      pushSplitPerimeterWall(
        out,
        x,
        north,
        cosY,
        sinY,
        'n',
        entrySide === 'east' ? railOffset : -railOffset,
        halfW,
        entryWidth,
        wallT,
        deckFloor,
        parapetTop,
      );
    }
  }
}

function deriveGothicStaircase(def, out) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const width = Math.max(GOTHIC_CLEARANCE.MIN_STAIR_WIDTH, positiveOr(def.width, 2.6));
  const run = positiveOr(def.run, 7.2);
  const rise = finiteOr(def.rise, 3.6);
  const topFloor = floor + rise;
  const landingDepth = Math.max(0, finiteOr(def.landingDepth, 1.6));
  const railThickness = positiveOr(def.railThickness, 0.28);
  const railHeight = positiveOr(def.railHeight, GOTHIC_CLEARANCE.PARAPET_HEIGHT);
  const region = regionNameFor(def, 'gothic-staircase');

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const halfW = width * 0.5;
  const halfRun = run * 0.5;

  // Walkable sloped staircase quad from ln = -halfRun (floor) to ln = +halfRun (topFloor).
  const [ax, ay] = toWorldXN(x, north, cosY, sinY, -halfW, -halfRun);
  const [bx, by] = toWorldXN(x, north, cosY, sinY, halfW, -halfRun);
  const [qcx, qcy] = toWorldXN(x, north, cosY, sinY, halfW, halfRun);
  const [dx, dy] = toWorldXN(x, north, cosY, sinY, -halfW, halfRun);
  out.quads.push([region, ax, ay, bx, by, qcx, qcy, dx, dy, floor, topFloor]);

  // Optional bottom and top flat landings aligned to the staircase ends.
  if (landingDepth > 0) {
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
      -halfRun - landingDepth,
      -halfRun,
      floor,
    );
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
      halfRun,
      halfRun + landingDepth,
      topFloor,
    );
  }

  // Solid stone balustrades along both left and right sides of the stair flight and top landing.
  const railOffset = halfW + railThickness * 0.5;
  const minH = Math.min(floor, topFloor);
  const maxH = Math.max(floor, topFloor) + railHeight;
  for (const side of [-1, 1]) {
    pushLocalBox(
      out.boxes,
      out.obbs,
      x,
      north,
      cosY,
      sinY,
      side * railOffset,
      0,
      railThickness * 0.5,
      halfRun,
      minH,
      maxH,
    );
    if (landingDepth > 0) {
      pushLocalBox(
        out.boxes,
        out.obbs,
        x,
        north,
        cosY,
        sinY,
        side * railOffset,
        halfRun + landingDepth * 0.5,
        railThickness * 0.5,
        landingDepth * 0.5,
        topFloor,
        topFloor + railHeight,
      );
    }
  }
}

function deriveGothicBalcony(def, out) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const width = Math.max(GOTHIC_CLEARANCE.MIN_BALCONY_WIDTH, positiveOr(def.width, 5.2));
  const depth = Math.max(GOTHIC_CLEARANCE.MIN_BALCONY_DEPTH, positiveOr(def.depth, 2.8));
  const railThickness = positiveOr(def.railThickness, 0.28);
  const railHeight = positiveOr(def.railHeight, GOTHIC_CLEARANCE.PARAPET_HEIGHT);
  const region = regionNameFor(def, 'gothic-balcony');

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const halfW = width * 0.5;
  const halfD = depth * 0.5;

  // Walkable elevated balcony deck.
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

  // Solid front (+ln) and side (-lx, +lx) parapet railings; back (-ln) remains open for entry.
  pushLocalBox(
    out.boxes,
    out.obbs,
    x,
    north,
    cosY,
    sinY,
    0,
    halfD + railThickness * 0.5,
    halfW + railThickness,
    railThickness * 0.5,
    floor,
    floor + railHeight,
  );
  for (const side of [-1, 1]) {
    pushLocalBox(
      out.boxes,
      out.obbs,
      x,
      north,
      cosY,
      sinY,
      side * (halfW + railThickness * 0.5),
      0,
      railThickness * 0.5,
      halfD,
      floor,
      floor + railHeight,
    );
  }
}

function deriveArchedViaduct(def, out) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const width = Math.max(GOTHIC_CLEARANCE.MIN_CORRIDOR_WIDTH, positiveOr(def.width, 6.8));
  const length = positiveOr(def.length, 56.0);
  const railThickness = positiveOr(def.railThickness, 0.48);
  const parapetH = positiveOr(def.parapetHeight, GOTHIC_CLEARANCE.PARAPET_HEIGHT);
  const region = regionNameFor(def, 'gothic-viaduct');

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const halfW = width * 0.5;
  const halfL = length * 0.5;

  // Flush walkable stone viaduct deck spanning the abyss.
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

  // Flanking stone viaduct parapets along left and right edges.
  const railOffset = halfW + railThickness * 0.5;
  for (const side of [-1, 1]) {
    pushLocalBox(
      out.boxes,
      out.obbs,
      x,
      north,
      cosY,
      sinY,
      side * railOffset,
      0,
      railThickness * 0.5,
      halfL,
      floor,
      floor + parapetH,
    );
  }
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
  const halfOpen = opening > 0 ? Math.min(spanHalf - 0.4, opening * 0.5) : 0;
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

function deriveCastleCourtyard(def, out) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const width = Math.max(8.0, positiveOr(def.width, 36.0));
  const depth = Math.max(8.0, positiveOr(def.depth, 40.0));
  const wallT = positiveOr(def.wallThickness, 0.56);
  const parapetH = positiveOr(def.parapetHeight, 1.35);
  const southOpening = Math.max(0, finiteOr(def.southOpening, 6.8));
  const northOpening = Math.max(0, finiteOr(def.northOpening, 9.6));
  const westOpening = Math.max(0, finiteOr(def.westOpening, 0));
  const eastOpening = Math.max(0, finiteOr(def.eastOpening, 0));
  const region = regionNameFor(def, 'gothic-courtyard');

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

  const wallTop = floor + parapetH;
  pushSplitPerimeterWall(
    out,
    x,
    north,
    cosY,
    sinY,
    'x',
    -halfD - wallT * 0.5,
    halfW + wallT,
    southOpening,
    wallT,
    floor,
    wallTop,
  );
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
    wallTop,
  );
  pushSplitPerimeterWall(
    out,
    x,
    north,
    cosY,
    sinY,
    'n',
    -halfW - wallT * 0.5,
    halfD,
    westOpening,
    wallT,
    floor,
    wallTop,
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
    wallTop,
  );

  // Six 0.7 m x 0.7 m stone lantern plinth colliders matching buildCastleCourtyard.
  for (const side of [-1, 1]) {
    for (const ln of [-halfD * 0.55, 0, halfD * 0.55]) {
      pushLocalBox(
        out.boxes,
        out.obbs,
        x,
        north,
        cosY,
        sinY,
        side * 5.2,
        ln,
        0.35,
        0.35,
        floor,
        floor + 0.7,
      );
    }
  }
}

function deriveCandlelitHall(def, out) {
  const x = finiteOr(def.x, 0);
  const north = finiteOr(def.north, 0);
  const floor = finiteOr(def.floor, 0);
  const yaw = finiteOr(def.yaw, 0);
  const width = Math.max(GOTHIC_CLEARANCE.MIN_CORRIDOR_WIDTH, positiveOr(def.width, 10.0));
  const length = positiveOr(def.length, 24.0);
  const height = Math.max(GOTHIC_CLEARANCE.MIN_CORRIDOR_HEIGHT, positiveOr(def.height, 8.0));
  const wallT = positiveOr(def.wallThickness, 0.56);
  const closeNorth = def.closeNorth !== false;
  const region = regionNameFor(def, 'gothic-candlelit-hall');

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const halfW = width * 0.5;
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

  // Flanking stone nave walls.
  const wallOffset = halfW + wallT * 0.5;
  for (const side of [-1, 1]) {
    pushLocalBox(
      out.boxes,
      out.obbs,
      x,
      north,
      cosY,
      sinY,
      side * wallOffset,
      0,
      wallT * 0.5,
      halfL,
      floor,
      floor + height,
    );
  }

  // Solid north apse wall closing the far end of the candlelit hall.
  if (closeNorth) {
    pushLocalBox(
      out.boxes,
      out.obbs,
      x,
      north,
      cosY,
      sinY,
      0,
      halfL + wallT * 0.5,
      halfW + wallT,
      wallT * 0.5,
      floor,
      floor + height,
    );
  }

  // Optional split south facade spandrel walls flanking a central south opening.
  const southOpening = positiveOr(def.southOpening, 0);
  if (southOpening > 0) {
    pushSplitPerimeterWall(
      out,
      x,
      north,
      cosY,
      sinY,
      'x',
      -halfL - wallT * 0.5,
      halfW + wallT,
      southOpening,
      wallT,
      floor,
      floor + height,
    );
  }
}

const GOTHIC_COLLIDER_BUILDERS = new Map([
  ['conical-turret', deriveConicalTurret],
  ['pointed-archway', derivePointedArchway],
  ['ribbed-corridor', deriveRibbedCorridor],
  ['crenellated-parapet', deriveCrenellatedParapet],
  ['stained-glass-window', deriveStainedGlassWindow],
  ['clock-astronomy-tower', deriveClockAstronomyTower],
  ['gothic-staircase', deriveGothicStaircase],
  ['gothic-balcony', deriveGothicBalcony],
  ['arched-viaduct', deriveArchedViaduct],
  ['castle-courtyard', deriveCastleCourtyard],
  ['candlelit-hall', deriveCandlelitHall],
]);

export const GOTHIC_MODULE_KINDS = Object.freeze(Array.from(GOTHIC_COLLIDER_BUILDERS.keys()));

export function validateGothicModule(def) {
  const errors = [];
  if (!def || typeof def !== 'object') {
    return ['gothic module must be an object'];
  }
  const id = typeof def.id === 'string' && def.id.trim() ? def.id : '<missing-id>';
  if (typeof def.id !== 'string' || !def.id.trim()) {
    errors.push('gothic module must specify a non-empty string id');
  }
  if (!GOTHIC_COLLIDER_BUILDERS.has(def.kind)) {
    errors.push(`gothic module "${id}" has unsupported kind "${def.kind}"`);
    return errors;
  }
  for (const coord of ['x', 'north', 'floor']) {
    if (def[coord] !== undefined && !Number.isFinite(def[coord])) {
      errors.push(`gothic module "${id}" has non-finite ${coord}`);
    }
  }
  if (def.yaw !== undefined && !Number.isFinite(def.yaw)) {
    errors.push(`gothic module "${id}" has non-finite yaw`);
  }

  // Enforce player-scale clearances when explicit dimensions are provided.
  if (def.kind === 'pointed-archway') {
    if (def.openingWidth !== undefined && def.openingWidth < GOTHIC_CLEARANCE.MIN_ARCH_WIDTH) {
      errors.push(
        `gothic module "${id}" openingWidth (${def.openingWidth}) must be >= ${GOTHIC_CLEARANCE.MIN_ARCH_WIDTH}m`,
      );
    }
    if (def.height !== undefined && def.height < GOTHIC_CLEARANCE.MIN_ARCH_HEIGHT) {
      errors.push(
        `gothic module "${id}" height (${def.height}) must be >= ${GOTHIC_CLEARANCE.MIN_ARCH_HEIGHT}m`,
      );
    }
  } else if (def.kind === 'ribbed-corridor' || def.kind === 'candlelit-hall') {
    if (def.width !== undefined && def.width < GOTHIC_CLEARANCE.MIN_CORRIDOR_WIDTH) {
      errors.push(
        `gothic module "${id}" width (${def.width}) must be >= ${GOTHIC_CLEARANCE.MIN_CORRIDOR_WIDTH}m`,
      );
    }
    if (def.height !== undefined && def.height < GOTHIC_CLEARANCE.MIN_CORRIDOR_HEIGHT) {
      errors.push(
        `gothic module "${id}" height (${def.height}) must be >= ${GOTHIC_CLEARANCE.MIN_CORRIDOR_HEIGHT}m`,
      );
    }
  } else if (def.kind === 'arched-viaduct') {
    if (def.width !== undefined && def.width < GOTHIC_CLEARANCE.MIN_CORRIDOR_WIDTH) {
      errors.push(
        `gothic module "${id}" width (${def.width}) must be >= ${GOTHIC_CLEARANCE.MIN_CORRIDOR_WIDTH}m`,
      );
    }
  } else if (def.kind === 'gothic-staircase') {
    if (def.width !== undefined && def.width < GOTHIC_CLEARANCE.MIN_STAIR_WIDTH) {
      errors.push(
        `gothic module "${id}" width (${def.width}) must be >= ${GOTHIC_CLEARANCE.MIN_STAIR_WIDTH}m`,
      );
    }
    const run = positiveOr(def.run, 7.2);
    const rise = finiteOr(def.rise, 3.6);
    if (Math.abs(rise) / run > GOTHIC_CLEARANCE.MAX_STAIR_SLOPE) {
      errors.push(
        `gothic module "${id}" stair slope (${(Math.abs(rise) / run).toFixed(2)}) exceeds max ${GOTHIC_CLEARANCE.MAX_STAIR_SLOPE}`,
      );
    }
  } else if (def.kind === 'gothic-balcony') {
    if (def.width !== undefined && def.width < GOTHIC_CLEARANCE.MIN_BALCONY_WIDTH) {
      errors.push(
        `gothic module "${id}" width (${def.width}) must be >= ${GOTHIC_CLEARANCE.MIN_BALCONY_WIDTH}m`,
      );
    }
    if (def.depth !== undefined && def.depth < GOTHIC_CLEARANCE.MIN_BALCONY_DEPTH) {
      errors.push(
        `gothic module "${id}" depth (${def.depth}) must be >= ${GOTHIC_CLEARANCE.MIN_BALCONY_DEPTH}m`,
      );
    }
  }

  return errors;
}

export function validateGothicModules(modules = []) {
  if (!Array.isArray(modules)) {
    return { valid: false, errors: ['gothicModules must be an array'] };
  }
  const errors = [];
  const seenIds = new Set();
  for (let i = 0; i < modules.length; i++) {
    const def = modules[i];
    const modErrors = validateGothicModule(def);
    for (let j = 0; j < modErrors.length; j++) {
      errors.push(modErrors[j]);
    }
    if (typeof def?.id === 'string' && def.id.trim()) {
      if (seenIds.has(def.id)) {
        errors.push(`duplicate gothic module id "${def.id}"`);
      } else {
        seenIds.add(def.id);
      }
    }
  }
  return { valid: errors.length === 0, errors };
}

export function deriveGothicColliders(modules = []) {
  const out = { boxes: [], obbs: [], circles: [], walks: [], quads: [] };
  if (!Array.isArray(modules) || modules.length === 0) return out;
  for (let i = 0; i < modules.length; i++) {
    const def = modules[i];
    if (!def || typeof def !== 'object') continue;
    const builder = GOTHIC_COLLIDER_BUILDERS.get(def.kind);
    if (builder) builder(def, out);
  }
  return out;
}
