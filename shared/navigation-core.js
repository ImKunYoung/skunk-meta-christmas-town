export const WALK_SPEED = 3.25;
export const RUN_SPEED = 5.1;
export const PLAYER_RADIUS = 0.33;

const PLAYER_HEIGHT = 1.76;
const STEP_HEIGHT = 0.18;
const SWEEP_SPACING = 0.16;
const SWEEP_RISE = 0.14;
const SUPPORT_RANGE = 0.28;
const FLOOR_EPSILON = 1e-6;
const diagonal = PLAYER_RADIUS * Math.SQRT1_2;
const offsets = [
  [-PLAYER_RADIUS, 0],
  [PLAYER_RADIUS, 0],
  [0, -PLAYER_RADIUS],
  [0, PLAYER_RADIUS],
  [-diagonal, -diagonal],
  [-diagonal, diagonal],
  [diagonal, -diagonal],
  [diagonal, diagonal],
];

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
  let cells = new Map();
  let surfaces = [];
  let indexed = false;

  const cellAt = (x, north) =>
    cells.get(Math.floor(x / CELL_SIZE))?.get(Math.floor(north / CELL_SIZE));

  function index(kind, item, x0, x1, n0, n1, bottom, top) {
    const east = Math.floor(x1 / CELL_SIZE);
    const north = Math.floor(n1 / CELL_SIZE);
    const low = levelAt(bottom);
    const high = levelAt(top);
    for (let x = Math.floor(x0 / CELL_SIZE); x <= east; x++) {
      let column = cells.get(x);
      if (!column) {
        column = new Map();
        cells.set(x, column);
      }
      for (let n = Math.floor(n0 / CELL_SIZE); n <= north; n++) {
        let cell = column.get(n);
        if (!cell) {
          cell = { levels: new Map() };
          column.set(n, cell);
        }
        if (kind === 'surfaces') {
          if (!cell.surfaces) cell.surfaces = [];
          cell.surfaces.push(item);
        }
        for (let h = low; h <= high; h++) {
          let level = cell.levels.get(h);
          if (!level) {
            level = {};
            cell.levels.set(h, level);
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

    cells = new Map();
    // Unified surfaces array: axis-aligned walks first, followed by curved/bumpy ribbon quads.
    // Quad format: [name, ax, ay, bx, by, cx, cy, dx, dy, h0, h1] where (a,b) is start edge at h0 and (d,c) is end edge at h1.
    surfaces = [...walks, ...quads];

    // Both runtimes use metres, with north matching Blender +Y (negative Three.js Z).
    for (let i = 0; i < walks.length; i++) {
      const [, x0, x1, n0, n1, h0, h1 = h0] = walks[i];
      index('surfaces', i, x0, x1, n0, n1, Math.min(h0, h1), Math.max(h0, h1));
    }
    for (let q = 0; q < quads.length; q++) {
      const [, ax, ay, bx, by, cx, cy, dx, dy, h0, h1 = h0] = quads[q];
      const x0 = Math.min(ax, bx, cx, dx);
      const x1 = Math.max(ax, bx, cx, dx);
      const n0 = Math.min(ay, by, cy, dy);
      const n1 = Math.max(ay, by, cy, dy);
      index('surfaces', walks.length + q, x0, x1, n0, n1, Math.min(h0, h1), Math.max(h0, h1));
    }
    for (const box of boxes) {
      const [x0, x1, n0, n1, bottom, top] = box;
      index(
        'boxes',
        box,
        x0 - PLAYER_RADIUS,
        x1 + PLAYER_RADIUS,
        n0 - PLAYER_RADIUS,
        n1 + PLAYER_RADIUS,
        bottom - PLAYER_HEIGHT,
        top - STEP_HEIGHT,
      );
    }
    for (const obb of obbs) {
      const [cx, cn, hw, hd, c, s, bottom, top] = obb;
      const ex = Math.abs(c) * hw + Math.abs(s) * hd + PLAYER_RADIUS;
      const en = Math.abs(s) * hw + Math.abs(c) * hd + PLAYER_RADIUS;
      index(
        'obbs',
        obb,
        cx - ex,
        cx + ex,
        cn - en,
        cn + en,
        bottom - PLAYER_HEIGHT,
        top - STEP_HEIGHT,
      );
    }
    for (const circle of circles) {
      const [x, north, radius, bottom, top] = circle;
      const reach = radius + PLAYER_RADIUS;
      index(
        'circles',
        circle,
        x - reach,
        x + reach,
        north - reach,
        north + reach,
        bottom - PLAYER_HEIGHT,
        top - STEP_HEIGHT,
      );
    }

    indexed = true;
  }

  function setDistrict(nextDistrict) {
    district = nextDistrict;
    cells = new Map();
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
    const high = levelAt(nearFloor + range);
    let limit = range;
    let best = -1;
    for (let h = levelAt(nearFloor - range); h <= high; h++) {
      const found = closestIn(cell.levels.get(h)?.surfaces, x, north, nearFloor, limit, best);
      if (found === best) continue;
      best = found;
      limit = Math.abs(heightAt(surfaces[best], x, north) - nearFloor);
    }
    if (best === -1 && maxDelta === Infinity)
      best = closestIn(cell.surfaces, x, north, nearFloor, Infinity);
    return surfaces[best];
  }

  function regionAt(x, north, nearFloor = 0) {
    return nearestSurface(x, north, nearFloor);
  }

  function floorAt(x, north, nearFloor = 0) {
    const region = regionAt(x, north, nearFloor);
    if (region) return heightAt(region, x, north);
  }

  function hasFooting(x, north, floor) {
    ensureSpatialIndex();
    const level = cellAt(x, north)?.levels.get(levelAt(floor));
    const feet = floor + STEP_HEIGHT;
    const head = floor + PLAYER_HEIGHT;
    if (level?.boxes) {
      for (const [x0, x1, n0, n1, bottom, top] of level.boxes) {
        if (top <= feet || bottom >= head) continue;
        const dx = Math.max(x0 - x, 0, x - x1);
        const dn = Math.max(n0 - north, 0, north - n1);
        if (dx * dx + dn * dn < PLAYER_RADIUS ** 2) return false;
      }
    }
    if (level?.obbs) {
      for (const [cx, cn, hw, hd, c, s, bottom, top] of level.obbs) {
        if (top <= feet || bottom >= head) continue;
        const rx = x - cx;
        const rn = north - cn;
        const lx = rx * c + rn * s;
        const ln = -rx * s + rn * c;
        const dx = Math.max(Math.abs(lx) - hw, 0);
        const dn = Math.max(Math.abs(ln) - hd, 0);
        if (dx * dx + dn * dn < PLAYER_RADIUS ** 2) return false;
      }
    }
    if (level?.circles) {
      for (const [cx, cn, radius, bottom, top] of level.circles) {
        if (top <= feet || bottom >= head) continue;
        if ((x - cx) ** 2 + (north - cn) ** 2 < (radius + PLAYER_RADIUS) ** 2) return false;
      }
    }
    for (const [dx, dn] of offsets) {
      if (!nearestSurface(x + dx, north + dn, floor, SUPPORT_RANGE)) return false;
    }
    return true;
  }

  function canStand(x, north, floor) {
    if (floor === undefined) floor = floorAt(x, north);
    else if (!nearestSurface(x, north, floor, FLOOR_EPSILON)) return false;
    return floor !== undefined && hasFooting(x, north, floor);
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
      if (!hasFooting(x, north, floor)) return;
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

  return {
    setDistrict,
    ensureSpatialIndex,
    isIndexed: () => indexed,
    regionAt,
    floorAt,
    canStand,
    moveFloor,
    allTransitPlatforms,
  };
}
