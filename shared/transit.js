import { transit } from './navigation.js';
import { CABLE_CABIN_OFFSET_Y } from './transit-platform-specs.js';

export const TROLLEY_SPEED = 12.0; // metres/sec along the scenic viaduct loop
export const STATION_DWELL = 6.0; // seconds paused at each station
export const CABLE_CYCLE = 52.0; // seconds one-way + dwell

export const TROLLEY_DECK_OFFSET_Y = 0.81;
export { CABLE_CABIN_OFFSET_Y };
export const CABLE_PASSING_OFFSET = 2.4; // metres peak lateral separation at midpoint (u = 0.5), clearing Mid Canyon Tower shaft
export const CABLE_ESTE_PASSING_OFFSETS = Object.freeze([-1.4, -5.0]); // biased +north / -x away from East Terrace 6 Casa (Hill_E162L5)
export const CABLE_NORTE_DEPARTURE_LIFT = 0; // Crown Hub anchor (-20.5, 157.5) clears Hillside Stair laterally with zero ad-hoc lift
export const CABLE_NORTE_DEPARTURE_SPAN = 0.04; // u span over which departure lift tapers smoothly to 0

export function getCablePassingOffset(u, carIndex = 0, lineId = null) {
  if (!Number.isFinite(u) || u <= 0 || u >= 1) return 0;
  const s = Math.sin(Math.PI * u);
  if (lineId === 'teleferico-este') {
    const peak = carIndex === 0 ? CABLE_ESTE_PASSING_OFFSETS[0] : CABLE_ESTE_PASSING_OFFSETS[1];
    return peak * s * s;
  }
  const side = carIndex === 0 ? 1 : -1;
  return side * CABLE_PASSING_OFFSET * s * s;
}

export function getCableVerticalOffset(u, lineId = null) {
  if (
    lineId !== 'teleferico-norte' ||
    !Number.isFinite(u) ||
    u < 0 ||
    u >= CABLE_NORTE_DEPARTURE_SPAN
  ) {
    return 0;
  }
  return (
    CABLE_NORTE_DEPARTURE_LIFT * 0.5 * (1 + Math.cos((Math.PI * u) / CABLE_NORTE_DEPARTURE_SPAN))
  );
}

const DEFAULT_TROLLEY_SPECS = [
  {
    id: 'trolley-red',
    name: 'Tranvía Rojo (빨간 전망 트램)',
    body: 0xb8293d,
    trim: 0xf0ad55,
    stripe: 0xffc645,
    offset: 0.0,
  },
  {
    id: 'trolley-pink',
    name: 'Tranvía Rosa (분홍 축제 트램)',
    body: 0xd93ca6,
    trim: 0xffd166,
    stripe: 0x55fff4,
    offset: 0.333,
  },
  {
    id: 'trolley-gold',
    name: 'Tranvía Dorado (황금 마리골드 트램)',
    body: 0xe68a2e,
    trim: 0x9b2d5e,
    stripe: 0xff62ec,
    offset: 0.667,
  },
];

export function parseColorHex(v, fallback) {
  if (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 0xffffff) return v | 0;
  if (typeof v === 'string') {
    const s = v.trim();
    const m = s.match(/^(?:#|0x)([0-9a-f]{6})$/i);
    if (m) return Number.parseInt(m[1], 16);
    const m3 = s.match(/^#([0-9a-f]{3})$/i);
    if (m3) return Number.parseInt(m3[1].replace(/./g, '$&$&'), 16);
  }
  return fallback;
}

export function normalizeTrolleySpecs(rawSpecs) {
  const src = Array.isArray(rawSpecs) && rawSpecs.length ? rawSpecs : DEFAULT_TROLLEY_SPECS;
  const n = src.length;
  return src.map((e, i) => {
    const fb = DEFAULT_TROLLEY_SPECS[i % DEFAULT_TROLLEY_SPECS.length];
    return {
      id: typeof e?.id === 'string' && e.id ? e.id : `trolley-${i}`,
      name: typeof e?.name === 'string' && e.name ? e.name : fb.name,
      body: parseColorHex(e?.body, fb.body),
      trim: parseColorHex(e?.trim, fb.trim),
      stripe: parseColorHex(e?.stripe, fb.stripe),
      offset:
        typeof e?.offset === 'number' && Number.isFinite(e.offset)
          ? ((e.offset % 1) + 1) % 1
          : i / n,
    };
  });
}

export function getTrolleySpecs(trolleyData = transit.trolley) {
  return normalizeTrolleySpecs(trolleyData?.vehicles);
}

export const TROLLEY_SPECS = getTrolleySpecs();

const ARC_DIVISIONS = 200;
const GRID_CELL_SIZE = 8;
const GRID_PADDING_EPS = 1e-9;

function distSq3(a, b) {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return dx * dx + dy * dy + dz * dz;
}

function evalCatmullRomAxis(x0, x1, x2, x3, dt0, dt1, dt2, t) {
  let t1 = (x1 - x0) / dt0 - (x2 - x0) / (dt0 + dt1) + (x2 - x1) / dt1;
  let t2 = (x2 - x1) / dt1 - (x3 - x1) / (dt1 + dt2) + (x3 - x2) / dt2;
  t1 *= dt1;
  t2 *= dt1;
  const c0 = x1;
  const c1 = t1;
  const c2 = -3 * x1 + 3 * x2 - 2 * t1 - t2;
  const c3 = 2 * x1 - 2 * x2 + t1 + t2;
  const tSq = t * t;
  return c0 + c1 * t + c2 * tSq + c3 * tSq * t;
}

function createRouteSampler(
  rawPoints,
  closed,
  gridPadding = 0,
  lateralOffsetFn = null,
  verticalOffsetFn = null,
) {
  const n = rawPoints.length;
  const segCount = closed ? n : n - 1;
  const ghostP0 = [0, 0, 0];
  const ghostP3 = [0, 0, 0];
  const tanA = [0, 0, 0];
  const tanB = [0, 0, 0];
  const baseTan = [0, 0, 0];
  const offsetTanA = [0, 0, 0];
  const offsetTanB = [0, 0, 0];

  function getPointInto(t, out) {
    const p = segCount * t;
    let intPoint = Math.floor(p);
    let weight = p - intPoint;

    if (closed) {
      intPoint += intPoint > 0 ? 0 : (Math.floor(Math.abs(intPoint) / n) + 1) * n;
    } else if (weight === 0 && intPoint === n - 1) {
      intPoint = n - 2;
      weight = 1;
    }

    let p0;
    let p3;
    if (closed || intPoint > 0) {
      p0 = rawPoints[(intPoint - 1) % n];
    } else {
      const a = rawPoints[0];
      const b = rawPoints[1];
      ghostP0[0] = 2 * a[0] - b[0];
      ghostP0[1] = 2 * a[1] - b[1];
      ghostP0[2] = 2 * a[2] - b[2];
      p0 = ghostP0;
    }

    const p1 = rawPoints[intPoint % n];
    const p2 = rawPoints[(intPoint + 1) % n];

    if (closed || intPoint + 2 < n) {
      p3 = rawPoints[(intPoint + 2) % n];
    } else {
      const a = rawPoints[n - 1];
      const b = rawPoints[n - 2];
      ghostP3[0] = 2 * a[0] - b[0];
      ghostP3[1] = 2 * a[1] - b[1];
      ghostP3[2] = 2 * a[2] - b[2];
      p3 = ghostP3;
    }

    let dt0 = distSq3(p0, p1) ** 0.25;
    let dt1 = distSq3(p1, p2) ** 0.25;
    let dt2 = distSq3(p2, p3) ** 0.25;
    if (dt1 < 1e-4) dt1 = 1.0;
    if (dt0 < 1e-4) dt0 = dt1;
    if (dt2 < 1e-4) dt2 = dt1;

    out[0] = evalCatmullRomAxis(p0[0], p1[0], p2[0], p3[0], dt0, dt1, dt2, weight);
    out[1] = evalCatmullRomAxis(p0[1], p1[1], p2[1], p3[1], dt0, dt1, dt2, weight);
    out[2] = evalCatmullRomAxis(p0[2], p1[2], p2[2], p3[2], dt0, dt1, dt2, weight);
    return out;
  }

  function getPoint(t) {
    return getPointInto(t, [0, 0, 0]);
  }

  // Arc-length parameterization table (matches Three.js Curve.getLengths / getUtoTmapping).
  const arcLengths = [0];
  let last = getPoint(0);
  let sum = 0;
  for (let i = 1; i <= ARC_DIVISIONS; i++) {
    const current = getPoint(i / ARC_DIVISIONS);
    sum += Math.hypot(current[0] - last[0], current[1] - last[1], current[2] - last[2]);
    arcLengths.push(sum);
    last = current;
  }
  const length = sum;

  function uToT(u) {
    const target = u * length;
    let low = 0;
    let high = ARC_DIVISIONS;
    while (low <= high) {
      const mid = (low + high) >>> 1;
      const diff = arcLengths[mid] - target;
      if (diff < 0) low = mid + 1;
      else if (diff > 0) high = mid - 1;
      else return mid / ARC_DIVISIONS;
    }
    const i = Math.max(0, Math.min(ARC_DIVISIONS - 1, high));
    const lenBefore = arcLengths[i];
    const segLen = arcLengths[i + 1] - lenBefore;
    const frac = segLen > 0 ? (target - lenBefore) / segLen : 0;
    return (i + frac) / ARC_DIVISIONS;
  }

  function getBaseTangentAtInto(u, out) {
    const t = uToT(u);
    const delta = 0.0001;
    const t1 = Math.max(0, t - delta);
    const t2 = Math.min(1, t + delta);
    getPointInto(t1, tanA);
    getPointInto(t2, tanB);
    const dx = tanB[0] - tanA[0];
    const dn = tanB[1] - tanA[1];
    const df = tanB[2] - tanA[2];
    const len = Math.hypot(dx, dn, df) || 1;
    out[0] = dx / len;
    out[1] = dn / len;
    out[2] = df / len;
    return out;
  }

  function getPointAtInto(u, out) {
    getPointInto(uToT(u), out);
    if (lateralOffsetFn) {
      const offset = lateralOffsetFn(u);
      if (offset !== 0) {
        getBaseTangentAtInto(u, baseTan);
        const hLen = Math.hypot(baseTan[0], baseTan[1]);
        if (hLen > 1e-9) {
          out[0] += (baseTan[1] / hLen) * offset;
          out[1] += (-baseTan[0] / hLen) * offset;
        }
      }
    }
    if (verticalOffsetFn) {
      out[2] += verticalOffsetFn(u);
    }
    return out;
  }

  function getPointAt(u) {
    return getPointAtInto(u, [0, 0, 0]);
  }

  function getTangentAtInto(u, out) {
    if (!lateralOffsetFn && !verticalOffsetFn) {
      return getBaseTangentAtInto(u, out);
    }
    const delta = 0.0001;
    const u1 = Math.max(0, u - delta);
    const u2 = Math.min(1, u + delta);
    getPointAtInto(u1, offsetTanA);
    getPointAtInto(u2, offsetTanB);
    const dx = offsetTanB[0] - offsetTanA[0];
    const dn = offsetTanB[1] - offsetTanA[1];
    const df = offsetTanB[2] - offsetTanA[2];
    const len = Math.hypot(dx, dn, df) || 1;
    out[0] = dx / len;
    out[1] = dn / len;
    out[2] = df / len;
    return out;
  }

  function getTangentAt(u) {
    return getTangentAtInto(u, [0, 0, 0]);
  }

  // Lazily populated dense polyline (~1.5m per segment) and flat-array 2D uniform spatial grid.
  const gridPaddingSq = gridPadding * gridPadding;
  let indexed = false;
  let sampleCount = 0;
  let sampleX = null;
  let sampleN = null;
  let sampleF = null;
  let cells = null;
  let minCx = 0;
  let minCn = 0;
  let gridWidth = 0;
  let gridHeight = 0;
  let populatedCellCount = 0;

  function cellAt(x, north) {
    const cx = Math.floor(x / GRID_CELL_SIZE) - minCx;
    if (!(cx >= 0 && cx < gridWidth)) return;
    const cn = Math.floor(north / GRID_CELL_SIZE) - minCn;
    if (!(cn >= 0 && cn < gridHeight)) return;
    return cells[cx + cn * gridWidth];
  }

  function ensureRouteIndex() {
    if (indexed) return;
    sampleCount = Math.max(64, Math.ceil(length / 1.5));
    sampleX = new Float64Array(sampleCount + 1);
    sampleN = new Float64Array(sampleCount + 1);
    sampleF = new Float64Array(sampleCount + 1);
    for (let i = 0; i <= sampleCount; i++) {
      const pt = getPointAt(i / sampleCount);
      sampleX[i] = pt[0];
      sampleN[i] = pt[1];
      sampleF[i] = pt[2];
    }

    const pad = gridPadding + GRID_PADDING_EPS;
    let bMinCx = Infinity;
    let bMaxCx = -Infinity;
    let bMinCn = Infinity;
    let bMaxCn = -Infinity;

    for (let i = 0; i < sampleCount; i++) {
      const ax = sampleX[i];
      const bx = sampleX[i + 1];
      const an = sampleN[i];
      const bn = sampleN[i + 1];
      const cx0 = Math.floor((Math.min(ax, bx) - pad) / GRID_CELL_SIZE);
      const cx1 = Math.floor((Math.max(ax, bx) + pad) / GRID_CELL_SIZE);
      const cn0 = Math.floor((Math.min(an, bn) - pad) / GRID_CELL_SIZE);
      const cn1 = Math.floor((Math.max(an, bn) + pad) / GRID_CELL_SIZE);
      if (cx0 < bMinCx) bMinCx = cx0;
      if (cx1 > bMaxCx) bMaxCx = cx1;
      if (cn0 < bMinCn) bMinCn = cn0;
      if (cn1 > bMaxCn) bMaxCn = cn1;
    }

    minCx = bMinCx;
    minCn = bMinCn;
    gridWidth = bMaxCx - bMinCx + 1;
    gridHeight = bMaxCn - bMinCn + 1;
    cells = new Array(gridWidth * gridHeight);
    populatedCellCount = 0;

    for (let i = 0; i < sampleCount; i++) {
      const ax = sampleX[i];
      const bx = sampleX[i + 1];
      const an = sampleN[i];
      const bn = sampleN[i + 1];
      const startX = Math.floor((Math.min(ax, bx) - pad) / GRID_CELL_SIZE) - minCx;
      const endX = Math.floor((Math.max(ax, bx) + pad) / GRID_CELL_SIZE) - minCx;
      const startN = Math.floor((Math.min(an, bn) - pad) / GRID_CELL_SIZE) - minCn;
      const endN = Math.floor((Math.max(an, bn) + pad) / GRID_CELL_SIZE) - minCn;
      for (let cn = startN; cn <= endN; cn++) {
        const row = cn * gridWidth;
        for (let cx = startX; cx <= endX; cx++) {
          const idx = row + cx;
          let list = cells[idx];
          if (!list) {
            list = [];
            cells[idx] = list;
            populatedCellCount += 1;
          }
          list.push(i);
        }
      }
    }

    indexed = true;
  }

  let bestSq = Infinity;
  let bestDx = Infinity;
  let bestDn = Infinity;
  let bestDf = Infinity;

  function findClosestSegment(x, north, floor, floorOffset, candidateSegments) {
    bestSq = Infinity;
    bestDx = Infinity;
    bestDn = Infinity;
    bestDf = Infinity;
    const count = candidateSegments ? candidateSegments.length : sampleCount;
    for (let k = 0; k < count; k++) {
      const i = candidateSegments ? candidateSegments[k] : k;
      const ax = sampleX[i];
      const an = sampleN[i];
      const af = sampleF[i] + floorOffset;
      const abx = sampleX[i + 1] - ax;
      const abn = sampleN[i + 1] - an;
      const abf = sampleF[i + 1] + floorOffset - af;
      const lenSq = abx * abx + abn * abn + abf * abf;
      let s = lenSq > 0 ? ((x - ax) * abx + (north - an) * abn + (floor - af) * abf) / lenSq : 0;
      if (s < 0) s = 0;
      else if (s > 1) s = 1;
      const dx = x - (ax + abx * s);
      const dn = north - (an + abn * s);
      const df = floor - (af + abf * s);
      const dSq = dx * dx + dn * dn + df * df;
      if (dSq < bestSq) {
        bestSq = dSq;
        bestDx = dx;
        bestDn = dn;
        bestDf = df;
      }
    }
  }

  function scanAllSegments(x, north, floor, floorOffset) {
    findClosestSegment(x, north, floor, floorOffset, null);
    return {
      distance: Math.sqrt(bestSq),
      horizontal: bestSq < Infinity ? Math.hypot(bestDx, bestDn) : Infinity,
      vertical: bestSq < Infinity ? Math.abs(bestDf) : Infinity,
    };
  }

  function distanceToRoute(x, north, floor, floorOffset = 0) {
    ensureRouteIndex();
    const cell = cellAt(x, north);
    if (cell) {
      findClosestSegment(x, north, floor, floorOffset, cell);
      if (bestSq <= gridPaddingSq) {
        return {
          distance: Math.sqrt(bestSq),
          horizontal: Math.hypot(bestDx, bestDn),
          vertical: Math.abs(bestDf),
        };
      }
    }
    return scanAllSegments(x, north, floor, floorOffset);
  }

  function isWithinRoute(x, north, floor, floorOffset, horizontalTolerance, verticalTolerance) {
    ensureRouteIndex();
    if (
      horizontalTolerance * horizontalTolerance + verticalTolerance * verticalTolerance >
      gridPaddingSq + GRID_PADDING_EPS
    ) {
      findClosestSegment(x, north, floor, floorOffset, null);
    } else {
      const cell = cellAt(x, north);
      if (!cell) return false;
      findClosestSegment(x, north, floor, floorOffset, cell);
    }
    return (
      bestSq < Infinity &&
      Math.hypot(bestDx, bestDn) <= horizontalTolerance &&
      Math.abs(bestDf) <= verticalTolerance
    );
  }

  function getRouteIndexStats() {
    return {
      indexed,
      samplePointCount: indexed ? sampleCount + 1 : 0,
      gridCellCount: indexed ? populatedCellCount : 0,
    };
  }

  return {
    length,
    getPointAt,
    getPointAtInto,
    getTangentAt,
    getTangentAtInto,
    distanceToRoute,
    isWithinRoute,
    getRouteIndexStats,
  };
}

const TROLLEY_HORIZONTAL_TOLERANCE = 1.6;
const TROLLEY_VERTICAL_TOLERANCE = 0.85;
const CABLE_HORIZONTAL_TOLERANCE = 1.0;
const CABLE_VERTICAL_TOLERANCE = 0.75;

const vehicles = new Map();
let builtForTransit = null;

function ensureVehicles() {
  if (builtForTransit === transit) return vehicles;
  builtForTransit = transit;
  vehicles.clear();

  if (transit.trolley?.points?.length >= 4) {
    const sampler = createRouteSampler(
      transit.trolley.points,
      true,
      Math.hypot(TROLLEY_HORIZONTAL_TOLERANCE, TROLLEY_VERTICAL_TOLERANCE),
    );
    const platforms = (transit.trolley.stations ?? []).map((st) => ({
      id: `trolley:${st.id}`,
      name: st.name,
      x: st.platform[0],
      north: st.platform[1],
      floor: st.platform[2],
    }));
    for (const spec of getTrolleySpecs(transit.trolley)) {
      vehicles.set(spec.id, {
        id: spec.id,
        kind: 'trolley',
        lineId: 'trolley',
        name: spec.name,
        sampler,
        platforms,
        maxSpeed: TROLLEY_SPEED,
        floorOffset: TROLLEY_DECK_OFFSET_Y,
        horizontalTolerance: TROLLEY_HORIZONTAL_TOLERANCE,
        verticalTolerance: TROLLEY_VERTICAL_TOLERANCE,
        boardCredit: 24,
      });
    }
  }

  for (const line of transit.cablecars ?? []) {
    if (!line.points || line.points.length < 2) continue;
    const gridPadding = Math.hypot(CABLE_HORIZONTAL_TOLERANCE, CABLE_VERTICAL_TOLERANCE);
    const platforms = [
      {
        id: `${line.id}:start`,
        name: line.start.name,
        x: line.start.platform[0],
        north: line.start.platform[1],
        floor: line.start.platform[2],
      },
      {
        id: `${line.id}:end`,
        name: line.end.name,
        x: line.end.platform[0],
        north: line.end.platform[1],
        floor: line.end.platform[2],
      },
    ];
    for (let k = 0; k < 2; k++) {
      const id = `${line.id}-${k}`;
      const sampler = createRouteSampler(
        line.points,
        false,
        gridPadding,
        (u) => getCablePassingOffset(u, k, line.id),
        (u) => getCableVerticalOffset(u, line.id),
      );
      // Smoothstep peak derivative is 1.5 over the active 84% of each half-cycle.
      const maxSpeed = (sampler.length * 1.5) / (CABLE_CYCLE * 0.84);
      vehicles.set(id, {
        id,
        kind: 'cablecar',
        lineId: line.id,
        name: line.name,
        sampler,
        platforms,
        maxSpeed,
        floorOffset: CABLE_CABIN_OFFSET_Y,
        horizontalTolerance: CABLE_HORIZONTAL_TOLERANCE,
        verticalTolerance: CABLE_VERTICAL_TOLERANCE,
        boardCredit: 18,
      });
    }
  }

  return vehicles;
}

export function getTransitVehicle(id) {
  if (typeof id !== 'string') return undefined;
  return ensureVehicles().get(id);
}

function getVehiclePlatforms(idOrVehicle) {
  const vehicle = typeof idOrVehicle === 'string' ? getTransitVehicle(idOrVehicle) : idOrVehicle;
  return vehicle ? vehicle.platforms : [];
}

export function findVehiclePlatform(
  idOrVehicle,
  x,
  north,
  floor,
  maxDist = 16,
  maxFloorDelta = 4.5,
) {
  const platforms = getVehiclePlatforms(idOrVehicle);
  let best = null;
  let bestD = Infinity;
  for (const p of platforms) {
    const d = Math.hypot(x - p.x, north - p.north);
    if (d <= maxDist && Math.abs(floor - p.floor) <= maxFloorDelta && d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return best;
}

export function isPositionOnVehicleRoute(idOrVehicle, x, north, floor) {
  const vehicle = typeof idOrVehicle === 'string' ? getTransitVehicle(idOrVehicle) : idOrVehicle;
  if (!vehicle) return false;
  if (typeof vehicle.sampler.isWithinRoute === 'function') {
    return vehicle.sampler.isWithinRoute(
      x,
      north,
      floor,
      vehicle.floorOffset,
      vehicle.horizontalTolerance,
      vehicle.verticalTolerance,
    );
  }
  const { horizontal, vertical } = vehicle.sampler.distanceToRoute(
    x,
    north,
    floor,
    vehicle.floorOffset,
  );
  return horizontal <= vehicle.horizontalTolerance && vertical <= vehicle.verticalTolerance;
}
