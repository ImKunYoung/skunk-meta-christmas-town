export const WALK_SPEED = 3.25;
export const RUN_SPEED = 5.1;
const PLAYER_RADIUS = 0.33;
const PLAYER_RADIUS_SQ = PLAYER_RADIUS * PLAYER_RADIUS;

const PLAYER_HEIGHT = 1.76;
const STEP_HEIGHT = 0.18;
const SWEEP_SPACING = 0.16;
const SWEEP_RISE = 0.14;
const SUPPORT_RANGE = 0.28;
const FLOOR_EPSILON = 1e-6;
const diagonal = PLAYER_RADIUS * Math.SQRT1_2;
const OFFSET_X = [-PLAYER_RADIUS, PLAYER_RADIUS, 0, 0, -diagonal, -diagonal, diagonal, diagonal];
const OFFSET_N = [0, 0, -PLAYER_RADIUS, PLAYER_RADIUS, -diagonal, diagonal, -diagonal, diagonal];

const CELL_SIZE = 4;
const LEVEL_SIZE = 2;
const levelAt = (height) => Math.floor(height / LEVEL_SIZE);

function createWalkDescriptor(walk) {
  const x0 = walk[1];
  const x1 = walk[2];
  const n0 = walk[3];
  const n1 = walk[4];
  const h0 = walk[5];
  const h1 = walk[6] === undefined ? h0 : walk[6];
  const axis = walk[7];
  const slopeAxis = !axis ? 0 : axis === 'x' ? 1 : 2;
  const span = slopeAxis === 0 ? 0 : slopeAxis === 1 ? x1 - x0 : n1 - n0;
  const dh = h1 - h0;
  const slopeRate = slopeAxis === 0 ? 0 : dh / span;
  const insetX0 = x0 + PLAYER_RADIUS;
  const insetX1 = x1 - PLAYER_RADIUS;
  const insetN0 = n0 + PLAYER_RADIUS;
  const insetN1 = n1 - PLAYER_RADIUS;
  const fastInterior =
    insetX0 <= insetX1 &&
    insetN0 <= insetN1 &&
    (slopeAxis === 0 ||
      (Number.isFinite(slopeRate) &&
        Math.abs(slopeRate) * PLAYER_RADIUS <= SUPPORT_RANGE - FLOOR_EPSILON));
  return {
    isQuad: false,
    x0,
    x1,
    n0,
    n1,
    insetX0,
    insetX1,
    insetN0,
    insetN1,
    h0,
    dh,
    span,
    slopeAxis,
    slopeRate,
    fastInterior,
  };
}

function createQuadDescriptor(quad) {
  const ax = quad[1];
  const ay = quad[2];
  const bx = quad[3];
  const by = quad[4];
  const cx = quad[5];
  const cy = quad[6];
  const dx = quad[7];
  const dy = quad[8];
  const h0 = quad[9];
  const h1 = quad[10] === undefined ? h0 : quad[10];
  const e1x = bx - ax;
  const e1y = by - ay;
  const e2x = cx - bx;
  const e2y = cy - by;
  const e3x = dx - cx;
  const e3y = dy - cy;
  const e4x = ax - dx;
  const e4y = ay - dy;
  const t1 = e1x * e2y - e1y * e2x;
  const t2 = e2x * e3y - e2y * e3x;
  const t3 = e3x * e4y - e3y * e4x;
  const t4 = e4x * e1y - e4y * e1x;
  const winding =
    t1 > 0 && t2 > 0 && t3 > 0 && t4 > 0 ? 1 : t1 < 0 && t2 < 0 && t3 < 0 && t4 < 0 ? -1 : 0;
  const inset1 = PLAYER_RADIUS * Math.hypot(e1x, e1y);
  const inset2 = PLAYER_RADIUS * Math.hypot(e2x, e2y);
  const inset3 = PLAYER_RADIUS * Math.hypot(e3x, e3y);
  const inset4 = PLAYER_RADIUS * Math.hypot(e4x, e4y);
  const sx = (ax + bx) * 0.5;
  const sy = (ay + by) * 0.5;
  const vx = (cx + dx) * 0.5 - sx;
  const vy = (cy + dy) * 0.5 - sy;
  const lenSq = vx * vx + vy * vy;
  const dh = h1 - h0;
  const hasSlope = dh !== 0 && lenSq > 1e-9;
  const px = hasSlope ? vx / lenSq : 0;
  const py = hasSlope ? vy / lenSq : 0;
  const maxDrop = hasSlope ? (Math.abs(dh) * PLAYER_RADIUS) / Math.sqrt(lenSq) : 0;
  const fastInterior = winding !== 0 && maxDrop <= SUPPORT_RANGE - FLOOR_EPSILON;
  return {
    isQuad: true,
    ax,
    ay,
    bx,
    by,
    cx,
    cy,
    dx,
    dy,
    e1x,
    e1y,
    e2x,
    e2y,
    e3x,
    e3y,
    e4x,
    e4y,
    inset1,
    inset2,
    inset3,
    inset4,
    winding,
    h0,
    dh,
    sx,
    sy,
    px,
    py,
    hasSlope,
    fastInterior,
  };
}

function pointInQuad(desc, x, north) {
  const c1 = desc.e1x * (north - desc.ay) - desc.e1y * (x - desc.ax);
  const c2 = desc.e2x * (north - desc.by) - desc.e2y * (x - desc.bx);
  const c3 = desc.e3x * (north - desc.cy) - desc.e3y * (x - desc.cx);
  const c4 = desc.e4x * (north - desc.dy) - desc.e4y * (x - desc.dx);
  const eps = 1e-5;
  return (
    (c1 >= -eps && c2 >= -eps && c3 >= -eps && c4 >= -eps) ||
    (c1 <= eps && c2 <= eps && c3 <= eps && c4 <= eps)
  );
}

function heightAt(desc, x, north) {
  if (desc.isQuad) {
    if (!desc.hasSlope) return desc.h0;
    const t = Math.max(0, Math.min(1, (x - desc.sx) * desc.px + (north - desc.sy) * desc.py));
    return desc.h0 + t * desc.dh;
  }
  if (desc.slopeAxis === 0) return desc.h0;
  const delta = desc.slopeAxis === 1 ? x - desc.x0 : north - desc.n0;
  return desc.h0 + (delta / desc.span) * desc.dh;
}

function containsPoint(desc, x, north) {
  if (desc.isQuad) return pointInQuad(desc, x, north);
  return x >= desc.x0 && x <= desc.x1 && north >= desc.n0 && north <= desc.n1;
}

function levelBlocksCylinder(level, x, north, yLow, yHigh, radius, rSq) {
  if (!level) return false;
  const boxes = level.boxes;
  if (boxes) {
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i];
      if (box[5] <= yLow || box[4] >= yHigh) continue;
      const dx = x < box[0] ? box[0] - x : x > box[1] ? x - box[1] : 0;
      const dn = north < box[2] ? box[2] - north : north > box[3] ? north - box[3] : 0;
      if (dx * dx + dn * dn < rSq) return true;
    }
  }
  const obbs = level.obbs;
  if (obbs) {
    for (let i = 0; i < obbs.length; i++) {
      const obb = obbs[i];
      if (obb[7] <= yLow || obb[6] >= yHigh) continue;
      const rx = x - obb[0];
      const rn = north - obb[1];
      const c = obb[4];
      const s = obb[5];
      const lx = rx * c + rn * s;
      const ln = -rx * s + rn * c;
      const cx = Math.max(Math.abs(lx) - obb[2], 0);
      const cn = Math.max(Math.abs(ln) - obb[3], 0);
      if (cx * cx + cn * cn < rSq) return true;
    }
  }
  const circles = level.circles;
  if (circles) {
    for (let i = 0; i < circles.length; i++) {
      const circle = circles[i];
      if (circle[4] <= yLow || circle[3] >= yHigh) continue;
      const dx = x - circle[0];
      const dn = north - circle[1];
      const r = circle[2] + radius;
      if (dx * dx + dn * dn < r * r) return true;
    }
  }
  return false;
}

export function createNavigation(initialDistrict = null) {
  let district = initialDistrict;
  let districtVersion = 0;
  let cells = [];
  let minCx = 0;
  let minCn = 0;
  let gridWidth = 0;
  let gridHeight = 0;
  let minH = 0;
  let maxH = -1;
  let levelCount = 0;
  let surfaces = [];
  let surfaceDescs = [];
  let foundId = -1;
  let foundHeight = 0;
  let foundLimit = 0;
  let foundCell;
  let indexed = false;

  function cellAt(x, north) {
    const cx = Math.floor(x / CELL_SIZE) - minCx;
    if (!(cx >= 0 && cx < gridWidth)) return;
    const cn = Math.floor(north / CELL_SIZE) - minCn;
    if (!(cn >= 0 && cn < gridHeight)) return;
    return cells[cx + cn * gridWidth];
  }

  function index(kind, item, x0, x1, n0, n1, bottom, top) {
    const startX = Math.floor(x0 / CELL_SIZE) - minCx;
    const endX = Math.floor(x1 / CELL_SIZE) - minCx;
    const startN = Math.floor(n0 / CELL_SIZE) - minCn;
    const endN = Math.floor(n1 / CELL_SIZE) - minCn;
    const low = levelAt(bottom) - minH;
    const high = levelAt(top) - minH;
    for (let cn = startN; cn <= endN; cn++) {
      const row = cn * gridWidth;
      for (let cx = startX; cx <= endX; cx++) {
        const idx = row + cx;
        let cell = cells[idx];
        if (!cell) {
          cell = { surfaces: null, levels: new Array(levelCount) };
          cells[idx] = cell;
        }
        if (kind === 'surfaces') {
          if (!cell.surfaces) cell.surfaces = [];
          cell.surfaces.push(item);
        }
        const levels = cell.levels;
        for (let h = low; h <= high; h++) {
          let level = levels[h];
          if (!level) {
            level = { surfaces: null, boxes: null, obbs: null, circles: null };
            levels[h] = level;
          }
          if (!level[kind]) level[kind] = [];
          level[kind].push(item);
        }
      }
    }
  }

  function ensureSpatialIndex() {
    if (indexed) return;
    if (!district) throw new Error('District navigation data has not been loaded.');

    const walks = district.walks ?? [];
    const quads = district.quads ?? [];
    const boxes = district.boxes ?? [];
    const obbs = district.obbs ?? [];
    const circles = district.circles ?? [];

    // Unified surfaces array: axis-aligned walks first, followed by curved/bumpy ribbon quads.
    // Quad format: [name, ax, ay, bx, by, cx, cy, dx, dy, h0, h1] where (a,b) is start edge at h0 and (d,c) is end edge at h1.
    surfaces = [...walks, ...quads];
    surfaceDescs = new Array(surfaces.length);
    for (let i = 0; i < walks.length; i++) {
      surfaceDescs[i] = createWalkDescriptor(walks[i]);
    }
    for (let q = 0; q < quads.length; q++) {
      surfaceDescs[walks.length + q] = createQuadDescriptor(quads[q]);
    }

    let bMinCx = Infinity;
    let bMaxCx = -Infinity;
    let bMinCn = Infinity;
    let bMaxCn = -Infinity;
    let bMinH = Infinity;
    let bMaxH = -Infinity;

    function includeBounds(_kind, _item, x0, x1, n0, n1, bottom, top) {
      const cx0 = Math.floor(x0 / CELL_SIZE);
      const cx1 = Math.floor(x1 / CELL_SIZE);
      const cn0 = Math.floor(n0 / CELL_SIZE);
      const cn1 = Math.floor(n1 / CELL_SIZE);
      const low = levelAt(bottom);
      const high = levelAt(top);
      if (cx0 > cx1 || cn0 > cn1 || low > high) return;
      if (cx0 < bMinCx) bMinCx = cx0;
      if (cx1 > bMaxCx) bMaxCx = cx1;
      if (cn0 < bMinCn) bMinCn = cn0;
      if (cn1 > bMaxCn) bMaxCn = cn1;
      if (low < bMinH) bMinH = low;
      if (high > bMaxH) bMaxH = high;
    }

    function visitPrimitives(visit) {
      for (let i = 0; i < walks.length; i++) {
        const w = walks[i];
        const h0 = w[5];
        const h1 = w[6] === undefined ? h0 : w[6];
        visit('surfaces', i, w[1], w[2], w[3], w[4], Math.min(h0, h1), Math.max(h0, h1));
      }
      for (let q = 0; q < quads.length; q++) {
        const quad = quads[q];
        const x0 = Math.min(quad[1], quad[3], quad[5], quad[7]);
        const x1 = Math.max(quad[1], quad[3], quad[5], quad[7]);
        const n0 = Math.min(quad[2], quad[4], quad[6], quad[8]);
        const n1 = Math.max(quad[2], quad[4], quad[6], quad[8]);
        const h0 = quad[9];
        const h1 = quad[10] === undefined ? h0 : quad[10];
        visit('surfaces', walks.length + q, x0, x1, n0, n1, Math.min(h0, h1), Math.max(h0, h1));
      }
      for (let i = 0; i < boxes.length; i++) {
        const box = boxes[i];
        visit(
          'boxes',
          box,
          box[0] - PLAYER_RADIUS,
          box[1] + PLAYER_RADIUS,
          box[2] - PLAYER_RADIUS,
          box[3] + PLAYER_RADIUS,
          box[4] - PLAYER_HEIGHT,
          box[5] - STEP_HEIGHT,
        );
      }
      for (let i = 0; i < obbs.length; i++) {
        const obb = obbs[i];
        const ex = Math.abs(obb[4]) * obb[2] + Math.abs(obb[5]) * obb[3] + PLAYER_RADIUS;
        const en = Math.abs(obb[5]) * obb[2] + Math.abs(obb[4]) * obb[3] + PLAYER_RADIUS;
        visit(
          'obbs',
          obb,
          obb[0] - ex,
          obb[0] + ex,
          obb[1] - en,
          obb[1] + en,
          obb[6] - PLAYER_HEIGHT,
          obb[7] - STEP_HEIGHT,
        );
      }
      for (let i = 0; i < circles.length; i++) {
        const circle = circles[i];
        const reach = circle[2] + PLAYER_RADIUS;
        visit(
          'circles',
          circle,
          circle[0] - reach,
          circle[0] + reach,
          circle[1] - reach,
          circle[1] + reach,
          circle[3] - PLAYER_HEIGHT,
          circle[4] - STEP_HEIGHT,
        );
      }
    }

    // Pass 1: compute integer cell bounds and vertical level bounds across all primitives.
    visitPrimitives(includeBounds);

    if (bMinCx > bMaxCx) {
      cells = [];
      minCx = 0;
      minCn = 0;
      gridWidth = 0;
      gridHeight = 0;
      minH = 0;
      maxH = -1;
      levelCount = 0;
      indexed = true;
      return;
    }

    minCx = bMinCx;
    minCn = bMinCn;
    gridWidth = bMaxCx - bMinCx + 1;
    gridHeight = bMaxCn - bMinCn + 1;
    minH = bMinH;
    maxH = bMaxH;
    levelCount = bMaxH - bMinH + 1;
    cells = new Array(gridWidth * gridHeight);

    // Pass 2: populate flat cell grid and compact vertical buckets.
    // Both runtimes use metres, with north matching Blender +Y (negative Three.js Z).
    visitPrimitives(index);

    indexed = true;
  }

  function setDistrict(nextDistrict) {
    district = nextDistrict;
    districtVersion += 1;
    cells = [];
    minCx = 0;
    minCn = 0;
    gridWidth = 0;
    gridHeight = 0;
    minH = 0;
    maxH = -1;
    levelCount = 0;
    surfaces = [];
    surfaceDescs = [];
    foundId = -1;
    foundHeight = 0;
    foundLimit = 0;
    foundCell = undefined;
    indexed = false;
  }

  function closestIn(candidates, x, north, nearFloor) {
    if (!candidates) return;
    let best = foundId;
    let limit = foundLimit;
    let bestHeight = foundHeight;
    for (let i = candidates.length - 1; i >= 0; i--) {
      const id = candidates[i];
      const desc = surfaceDescs[id];
      if (!containsPoint(desc, x, north)) continue;
      const h = heightAt(desc, x, north);
      const delta = Math.abs(h - nearFloor);
      if (delta < limit || (delta === limit && id > best)) {
        best = id;
        limit = delta;
        bestHeight = h;
        if (delta === 0) break;
      }
    }
    foundId = best;
    foundLimit = limit;
    foundHeight = bestHeight;
  }

  function findNearestSurface(x, north, nearFloor, maxDelta = Infinity) {
    ensureSpatialIndex();
    const cell = cellAt(x, north);
    foundCell = cell;
    if (!cell?.surfaces) {
      foundId = -1;
      return -1;
    }
    const range = Math.min(maxDelta, SUPPORT_RANGE);
    const low = Math.max(minH, levelAt(nearFloor - range));
    const high = Math.min(maxH, levelAt(nearFloor + range));
    const levels = cell.levels;
    foundId = -1;
    foundLimit = range;
    for (let h = low; h <= high; h++) {
      closestIn(levels[h - minH]?.surfaces, x, north, nearFloor);
    }
    if (foundId === -1 && maxDelta === Infinity) {
      foundLimit = Infinity;
      closestIn(cell.surfaces, x, north, nearFloor);
    }
    return foundId;
  }

  function hasSupport(x, north, nearFloor, range) {
    const cell = cellAt(x, north);
    if (!cell?.surfaces) return false;
    const low = Math.max(minH, levelAt(nearFloor - range));
    const high = Math.min(maxH, levelAt(nearFloor + range));
    const levels = cell.levels;
    for (let h = low; h <= high; h++) {
      const candidates = levels[h - minH]?.surfaces;
      if (!candidates) continue;
      for (let i = candidates.length - 1; i >= 0; i--) {
        const desc = surfaceDescs[candidates[i]];
        if (
          containsPoint(desc, x, north) &&
          Math.abs(heightAt(desc, x, north) - nearFloor) <= range
        ) {
          return true;
        }
      }
    }
    return false;
  }

  function regionAt(x, north, nearFloor = 0) {
    const id = findNearestSurface(x, north, nearFloor, Infinity);
    return id >= 0 ? surfaces[id] : undefined;
  }

  function floorAt(x, north, nearFloor = 0) {
    const id = findNearestSurface(x, north, nearFloor, Infinity);
    return id >= 0 ? foundHeight : undefined;
  }

  function hasFooting(x, north, floor, desc, cell) {
    const hi = levelAt(floor) - minH;
    const level = cell && hi >= 0 && hi < levelCount ? cell.levels[hi] : undefined;
    const feet = floor + STEP_HEIGHT;
    const head = floor + PLAYER_HEIGHT;
    if (levelBlocksCylinder(level, x, north, feet, head, PLAYER_RADIUS, PLAYER_RADIUS_SQ)) {
      return false;
    }
    if (desc?.fastInterior) {
      if (!desc.isQuad) {
        if (
          x >= desc.insetX0 &&
          x <= desc.insetX1 &&
          north >= desc.insetN0 &&
          north <= desc.insetN1
        ) {
          return true;
        }
      } else {
        const w = desc.winding;
        if (
          (desc.e1x * (north - desc.ay) - desc.e1y * (x - desc.ax)) * w >= desc.inset1 &&
          (desc.e2x * (north - desc.by) - desc.e2y * (x - desc.bx)) * w >= desc.inset2 &&
          (desc.e3x * (north - desc.cy) - desc.e3y * (x - desc.cx)) * w >= desc.inset3 &&
          (desc.e4x * (north - desc.dy) - desc.e4y * (x - desc.dx)) * w >= desc.inset4
        ) {
          return true;
        }
      }
    }
    for (let i = 0; i < 8; i++) {
      const px = x + OFFSET_X[i];
      const pn = north + OFFSET_N[i];
      if (
        desc &&
        containsPoint(desc, px, pn) &&
        Math.abs(heightAt(desc, px, pn) - floor) <= SUPPORT_RANGE
      ) {
        continue;
      }
      if (!hasSupport(px, pn, floor, SUPPORT_RANGE)) return false;
    }
    return true;
  }

  function canStand(x, north, floor) {
    let id;
    if (floor === undefined) {
      id = findNearestSurface(x, north, 0, Infinity);
      if (id < 0) return false;
      floor = foundHeight;
    } else {
      id = findNearestSurface(x, north, floor, FLOOR_EPSILON);
      if (id < 0) return false;
    }
    return hasFooting(x, north, floor, surfaceDescs[id], foundCell);
  }

  function moveFloor(x0, n0, x1, n1, floor) {
    if (floor === undefined) return;
    if (x0 === x1 && n0 === n1) return canStand(x0, n0, floor) ? floor : undefined;
    const dx = x1 - x0;
    const dn = n1 - n0;
    const steps = Math.ceil(Math.hypot(dx, dn) / SWEEP_SPACING);
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const x = i === steps ? x1 : x0 + dx * t;
      const north = i === steps ? n1 : n0 + dn * t;
      const id = findNearestSurface(x, north, floor, SWEEP_RISE);
      if (id < 0) return;
      floor = foundHeight;
      if (!hasFooting(x, north, floor, surfaceDescs[id], foundCell)) return;
    }
    return floor;
  }

  function resolveStep(x, north, floor, angle, distance, moveFloorFn = moveFloor) {
    return resolveSlidingStep(x, north, floor, angle, distance, moveFloorFn);
  }

  function allTransitPlatforms() {
    const transit = district?.transit ?? { trolley: null, cablecars: [] };
    const list = [];
    if (transit.trolley?.stations) {
      for (const st of transit.trolley.stations) {
        list.push({
          id: `trolley:${st.id}`,
          name: st.name,
          x: st.platform[0],
          north: st.platform[1],
          floor: st.platform[2],
        });
      }
    }
    for (const line of transit.cablecars ?? []) {
      list.push({
        id: `${line.id}:start`,
        name: line.start.name,
        x: line.start.platform[0],
        north: line.start.platform[1],
        floor: line.start.platform[2],
      });
      list.push({
        id: `${line.id}:end`,
        name: line.end.name,
        x: line.end.platform[0],
        north: line.end.platform[1],
        floor: line.end.platform[2],
      });
    }
    return list;
  }

  function isCameraBlocked(x, north, y, radius = 0.24) {
    ensureSpatialIndex();
    const cell = cellAt(x, north);
    if (!cell) return false;
    const rSq = radius * radius;
    const yLow = y - radius;
    const yHigh = y + radius;
    const low = Math.max(minH, levelAt(yLow - STEP_HEIGHT));
    const high = Math.min(maxH, levelAt(yHigh));
    const levels = cell.levels;
    for (let h = low; h <= high; h++) {
      if (levelBlocksCylinder(levels[h - minH], x, north, yLow, yHigh, radius, rSq)) return true;
    }
    return false;
  }

  function clipCameraSegment(x0, n0, y0, x1, n1, y1, radius = 0.24) {
    const dx = x1 - x0;
    const dn = n1 - n0;
    const dy = y1 - y0;
    const dist = Math.hypot(dx, dn, dy);
    if (dist < 1e-4) return 1;
    const steps = Math.max(1, Math.ceil(dist / 0.12));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      if (isCameraBlocked(x0 + dx * t, n0 + dn * t, y0 + dy * t, radius)) {
        return Math.max(0, (i - 1) / steps);
      }
    }
    return 1;
  }

  function findStandableOffset(
    x,
    north,
    floor = 0,
    {
      radii = [0, 1.0, 1.5, 2.2, 3.0],
      angles = 16,
      maxFloorDelta = 1.5,
      baseAngle = 0,
      prefer = null,
    } = {},
  ) {
    if (!Number.isFinite(x) || !Number.isFinite(north) || !Number.isFinite(floor)) return null;
    const angleOffset = Number.isFinite(baseAngle) ? baseAngle : 0;
    const hasPrefer = typeof prefer === 'function';
    let fallback = null;

    for (let rIdx = 0; rIdx < radii.length; rIdx++) {
      const radius = radii[rIdx];
      if (!Number.isFinite(radius) || radius < 0) continue;
      if (radius === 0) {
        const id = findNearestSurface(x, north, floor, Infinity);
        if (id >= 0) {
          const candidateFloor = foundHeight;
          if (
            Math.abs(candidateFloor - floor) <= maxFloorDelta &&
            hasFooting(x, north, candidateFloor, surfaceDescs[id], foundCell)
          ) {
            const candidate = { x, north, floor: candidateFloor };
            if (!hasPrefer || prefer(candidate)) return candidate;
            if (!fallback) fallback = candidate;
          }
        }
        continue;
      }
      const steps = Math.max(1, Math.floor(angles));
      for (let i = 0; i < steps; i++) {
        const theta = angleOffset + (i * Math.PI * 2) / steps;
        const cx = x + Math.sin(theta) * radius;
        const cn = north + Math.cos(theta) * radius;
        const id = findNearestSurface(cx, cn, floor, Infinity);
        if (id >= 0) {
          const candidateFloor = foundHeight;
          if (
            Math.abs(candidateFloor - floor) <= maxFloorDelta &&
            hasFooting(cx, cn, candidateFloor, surfaceDescs[id], foundCell)
          ) {
            const candidate = { x: cx, north: cn, floor: candidateFloor };
            if (!hasPrefer || prefer(candidate)) return candidate;
            if (!fallback) fallback = candidate;
          }
        }
      }
    }
    return fallback;
  }

  return {
    setDistrict,
    getDistrictVersion: () => districtVersion,
    isIndexed: () => indexed,
    regionAt,
    floorAt,
    canStand,
    moveFloor,
    resolveSlidingStep: resolveStep,
    clipCameraSegment,
    findStandableOffset,
    allTransitPlatforms,
  };
}

export function resolveSlidingStep(x, north, floor, angle, distance, moveFloor) {
  let x1 = x + Math.sin(angle) * distance;
  let n1 = north + Math.cos(angle) * distance;
  let nextFloor = moveFloor(x, north, x1, n1, floor);
  if (nextFloor === undefined && x !== x1 && north !== n1) {
    nextFloor = moveFloor(x, north, x1, north, floor);
    if (nextFloor !== undefined) {
      n1 = north;
    } else {
      x1 = x;
      nextFloor = moveFloor(x, north, x, n1, floor);
    }
  }
  if (nextFloor === undefined) return null;
  return {
    x: x1,
    north: n1,
    floor: nextFloor,
    moved: Math.hypot(x1 - x, n1 - north),
  };
}
