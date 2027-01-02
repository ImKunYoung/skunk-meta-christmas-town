// Pure geometry primitives shared by district and overlay collider modules.
// Zero imports and zero Three.js dependency.

export const AXIS_ALIGN_EPS = 1e-4;

export function finiteOr(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function positiveOr(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

export function toWorldXN(cx, cn, cosY, sinY, lx, ln) {
  return [cx + lx * cosY - ln * sinY, cn + lx * sinY + ln * cosY];
}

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

export function pushLocalBox(boxes, obbs, cx, cn, cosY, sinY, lx, ln, halfW, halfD, bottom, top) {
  const [wx, wn] = toWorldXN(cx, cn, cosY, sinY, lx, ln);
  pushRotatedBox(boxes, obbs, wx, wn, halfW, halfD, cosY, sinY, bottom, top);
}

export function pushLocalWalkSurface(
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

export function regionNameFor(def, fallback) {
  return typeof def.region === 'string' && def.region ? def.region : (def.id ?? fallback);
}

export function pushSplitPerimeterWall(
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
  cornerMargin = 0.4,
  openingOffset = 0,
) {
  const offset = finiteOr(openingOffset, 0);
  const halfOpen = opening > 0 ? Math.min(spanHalf - cornerMargin, opening * 0.5) : 0;
  let segments;
  if (halfOpen > 0) {
    const openStart = Math.max(-spanHalf, Math.min(spanHalf, offset - halfOpen));
    const openEnd = Math.max(-spanHalf, Math.min(spanHalf, offset + halfOpen));
    segments = [
      [-spanHalf, openStart],
      [openEnd, spanHalf],
    ];
  } else {
    segments = [[-spanHalf, spanHalf]];
  }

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
