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

function pointInQuad(region, x, north) {
  const [, ax, ay, bx, by, cx, cy, dx, dy] = region;
  const c1 = (bx - ax) * (north - ay) - (by - ay) * (x - ax);
  const c2 = (cx - bx) * (north - by) - (cy - by) * (x - bx);
  const c3 = (dx - cx) * (north - cy) - (dy - cy) * (x - cx);
  const c4 = (ax - dx) * (north - dy) - (ay - dy) * (x - dx);
  const eps = 1e-5;
  return (
    (c1 >= -eps && c2 >= -eps && c3 >= -eps && c4 >= -eps) ||
    (c1 <= eps && c2 <= eps && c3 <= eps && c4 <= eps)
  );
}

function heightAt(region, x, north) {
  if (region.length >= 10) {
    const [, ax, ay, bx, by, cx, cy, dx, dy, h0, h1 = h0] = region;
    if (h0 === h1) return h0;
    const sx = (ax + bx) * 0.5;
    const sy = (ay + by) * 0.5;
    const ex = (cx + dx) * 0.5;
    const ey = (cy + dy) * 0.5;
    const vx = ex - sx;
    const vy = ey - sy;
    const lenSq = vx * vx + vy * vy;
    const t =
      lenSq > 1e-9 ? Math.max(0, Math.min(1, ((x - sx) * vx + (north - sy) * vy) / lenSq)) : 0;
    return h0 + t * (h1 - h0);
  }
  const [, x0, x1, n0, n1, h0, h1, axis] = region;
  if (!axis) return h0;
  const t = axis === 'x' ? (x - x0) / (x1 - x0) : (north - n0) / (n1 - n0);
  return h0 + t * (h1 - h0);
}

function containsPoint(region, x, north) {
  if (region.length >= 10) return pointInQuad(region, x, north);
  return x >= region[1] && x <= region[2] && north >= region[3] && north <= region[4];
}

export function createNavigation(initialDistrict = null) {
  let district = initialDistrict;
  let cells = [];
  let minCx = 0;
  let minCn = 0;
  let gridWidth = 0;
  let gridHeight = 0;
  let minH = 0;
  let maxH = -1;
  let levelCount = 0;
  let surfaces = [];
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

    let bMinCx = Infinity;
    let bMaxCx = -Infinity;
    let bMinCn = Infinity;
    let bMaxCn = -Infinity;
    let bMinH = Infinity;
    let bMaxH = -Infinity;

    function includeBounds(x0, x1, n0, n1, bottom, top) {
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

    // Pass 1: compute integer cell bounds and vertical level bounds across all primitives.
    for (let i = 0; i < walks.length; i++) {
      const w = walks[i];
      const h0 = w[5];
      const h1 = w[6] === undefined ? h0 : w[6];
      includeBounds(w[1], w[2], w[3], w[4], Math.min(h0, h1), Math.max(h0, h1));
    }
    for (let q = 0; q < quads.length; q++) {
      const quad = quads[q];
      const x0 = Math.min(quad[1], quad[3], quad[5], quad[7]);
      const x1 = Math.max(quad[1], quad[3], quad[5], quad[7]);
      const n0 = Math.min(quad[2], quad[4], quad[6], quad[8]);
      const n1 = Math.max(quad[2], quad[4], quad[6], quad[8]);
      const h0 = quad[9];
      const h1 = quad[10] === undefined ? h0 : quad[10];
      includeBounds(x0, x1, n0, n1, Math.min(h0, h1), Math.max(h0, h1));
    }
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i];
      includeBounds(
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
      includeBounds(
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
      includeBounds(
        circle[0] - reach,
        circle[0] + reach,
        circle[1] - reach,
        circle[1] + reach,
        circle[3] - PLAYER_HEIGHT,
        circle[4] - STEP_HEIGHT,
      );
    }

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
    for (let i = 0; i < walks.length; i++) {
      const w = walks[i];
      const h0 = w[5];
      const h1 = w[6] === undefined ? h0 : w[6];
      index('surfaces', i, w[1], w[2], w[3], w[4], Math.min(h0, h1), Math.max(h0, h1));
    }
    for (let q = 0; q < quads.length; q++) {
      const quad = quads[q];
      const x0 = Math.min(quad[1], quad[3], quad[5], quad[7]);
      const x1 = Math.max(quad[1], quad[3], quad[5], quad[7]);
      const n0 = Math.min(quad[2], quad[4], quad[6], quad[8]);
      const n1 = Math.max(quad[2], quad[4], quad[6], quad[8]);
      const h0 = quad[9];
      const h1 = quad[10] === undefined ? h0 : quad[10];
      index('surfaces', walks.length + q, x0, x1, n0, n1, Math.min(h0, h1), Math.max(h0, h1));
    }
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i];
      index(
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
      index(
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
      index(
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

    indexed = true;
  }

  function setDistrict(nextDistrict) {
    district = nextDistrict;
    cells = [];
    minCx = 0;
    minCn = 0;
    gridWidth = 0;
    gridHeight = 0;
    minH = 0;
    maxH = -1;
    levelCount = 0;
    surfaces = [];
    indexed = false;
  }

  function closestIn(candidates, x, north, nearFloor, limit, best = -1) {
    if (!candidates) return best;
    for (let i = candidates.length - 1; i >= 0; i--) {
      const id = candidates[i];
      const region = surfaces[id];
      if (!containsPoint(region, x, north)) continue;
      const delta = Math.abs(heightAt(region, x, north) - nearFloor);
      if (delta < limit || (delta === limit && id > best)) {
        best = id;
        limit = delta;
        if (delta === 0) break;
      }
    }
    return best;
  }

  function nearestSurface(x, north, nearFloor, maxDelta = Infinity) {
    ensureSpatialIndex();
    const cell = cellAt(x, north);
    if (!cell?.surfaces) return;
    const range = Math.min(maxDelta, SUPPORT_RANGE);
    const low = Math.max(minH, levelAt(nearFloor - range));
    const high = Math.min(maxH, levelAt(nearFloor + range));
    const levels = cell.levels;
    let limit = range;
    let best = -1;
    for (let h = low; h <= high; h++) {
      const found = closestIn(levels[h - minH]?.surfaces, x, north, nearFloor, limit, best);
      if (found === best) continue;
      best = found;
      limit = Math.abs(heightAt(surfaces[best], x, north) - nearFloor);
    }
    if (best === -1 && maxDelta === Infinity)
      best = closestIn(cell.surfaces, x, north, nearFloor, Infinity);
    return surfaces[best];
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
        const region = surfaces[candidates[i]];
        if (
          containsPoint(region, x, north) &&
          Math.abs(heightAt(region, x, north) - nearFloor) <= range
        ) {
          return true;
        }
      }
    }
    return false;
  }

  function regionAt(x, north, nearFloor = 0) {
    return nearestSurface(x, north, nearFloor);
  }

  function floorAt(x, north, nearFloor = 0) {
    const region = regionAt(x, north, nearFloor);
    if (region) return heightAt(region, x, north);
  }

  function hasFooting(x, north, floor, region) {
    ensureSpatialIndex();
    const cell = cellAt(x, north);
    const hi = levelAt(floor) - minH;
    const level = cell && hi >= 0 && hi < levelCount ? cell.levels[hi] : undefined;
    const feet = floor + STEP_HEIGHT;
    const head = floor + PLAYER_HEIGHT;
    if (level) {
      const boxes = level.boxes;
      if (boxes) {
        for (let i = 0; i < boxes.length; i++) {
          const box = boxes[i];
          if (box[5] <= feet || box[4] >= head) continue;
          const dx = x < box[0] ? box[0] - x : x > box[1] ? x - box[1] : 0;
          const dn = north < box[2] ? box[2] - north : north > box[3] ? north - box[3] : 0;
          if (dx * dx + dn * dn < PLAYER_RADIUS_SQ) return false;
        }
      }
      const obbs = level.obbs;
      if (obbs) {
        for (let i = 0; i < obbs.length; i++) {
          const obb = obbs[i];
          if (obb[7] <= feet || obb[6] >= head) continue;
          const rx = x - obb[0];
          const rn = north - obb[1];
          const c = obb[4];
          const s = obb[5];
          const lx = rx * c + rn * s;
          const ln = -rx * s + rn * c;
          const dx = Math.abs(lx) - obb[2];
          const dn = Math.abs(ln) - obb[3];
          const cx = Math.max(dx, 0);
          const cn = Math.max(dn, 0);
          if (cx * cx + cn * cn < PLAYER_RADIUS_SQ) return false;
        }
      }
      const circles = level.circles;
      if (circles) {
        for (let i = 0; i < circles.length; i++) {
          const circle = circles[i];
          if (circle[4] <= feet || circle[3] >= head) continue;
          const dx = x - circle[0];
          const dn = north - circle[1];
          const r = circle[2] + PLAYER_RADIUS;
          if (dx * dx + dn * dn < r * r) return false;
        }
      }
    }
    if (region && region.length < 10 && !region[7]) {
      if (
        x - PLAYER_RADIUS >= region[1] &&
        x + PLAYER_RADIUS <= region[2] &&
        north - PLAYER_RADIUS >= region[3] &&
        north + PLAYER_RADIUS <= region[4]
      ) {
        return true;
      }
    }
    for (let i = 0; i < 8; i++) {
      const px = x + OFFSET_X[i];
      const pn = north + OFFSET_N[i];
      if (
        region &&
        containsPoint(region, px, pn) &&
        Math.abs(heightAt(region, px, pn) - floor) <= SUPPORT_RANGE
      ) {
        continue;
      }
      if (!hasSupport(px, pn, floor, SUPPORT_RANGE)) return false;
    }
    return true;
  }

  function canStand(x, north, floor) {
    let region;
    if (floor === undefined) {
      region = regionAt(x, north);
      if (!region) return false;
      floor = heightAt(region, x, north);
    } else {
      region = nearestSurface(x, north, floor, FLOOR_EPSILON);
      if (!region) return false;
    }
    return hasFooting(x, north, floor, region);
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
      const region = nearestSurface(x, north, floor, SWEEP_RISE);
      if (!region) return;
      floor = heightAt(region, x, north);
      if (!hasFooting(x, north, floor, region)) return;
    }
    return floor;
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
      const level = levels[h - minH];
      if (!level) continue;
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
    { radii = [0, 1.0, 1.5, 2.2, 3.0], angles = 16, maxFloorDelta = 1.5 } = {},
  ) {
    if (!Number.isFinite(x) || !Number.isFinite(north) || !Number.isFinite(floor)) return null;
    for (let rIdx = 0; rIdx < radii.length; rIdx++) {
      const radius = radii[rIdx];
      if (!Number.isFinite(radius) || radius < 0) continue;
      if (radius === 0) {
        const candidateFloor = floorAt(x, north, floor);
        if (
          candidateFloor !== undefined &&
          Math.abs(candidateFloor - floor) <= maxFloorDelta &&
          canStand(x, north, candidateFloor)
        ) {
          return { x, north, floor: candidateFloor };
        }
        continue;
      }
      const steps = Math.max(1, Math.floor(angles));
      for (let i = 0; i < steps; i++) {
        const theta = (i * Math.PI * 2) / steps;
        const cx = x + Math.sin(theta) * radius;
        const cn = north + Math.cos(theta) * radius;
        const candidateFloor = floorAt(cx, cn, floor);
        if (
          candidateFloor !== undefined &&
          Math.abs(candidateFloor - floor) <= maxFloorDelta &&
          canStand(cx, cn, candidateFloor)
        ) {
          return { x: cx, north: cn, floor: candidateFloor };
        }
      }
    }
    return null;
  }

  return {
    setDistrict,
    isIndexed: () => indexed,
    regionAt,
    floorAt,
    canStand,
    moveFloor,
    clipCameraSegment,
    findStandableOffset,
    allTransitPlatforms,
  };
}
