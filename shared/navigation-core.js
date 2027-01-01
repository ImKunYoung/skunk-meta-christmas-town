import { deriveGothicColliders } from './gothic-colliders.js';
import {
  FLOOR_EPSILON,
  PLAYER_HEIGHT,
  PLAYER_RADIUS,
  RUN_SPEED,
  STEP_HEIGHT,
  SUPPORT_RANGE,
  SWEEP_RISE,
  SWEEP_SPACING,
  WALK_SPEED,
} from './movement-constants.js';
import { collectTransitPlatforms, quantizeMoveCoord } from './navigation-shared.js';
import { deriveRuntimeColliders } from './overlay-colliders.js';
import { deriveCablePlatformColliders } from './transit-platform-specs.js';
import { deriveWizardingColliders } from './wizarding-colliders.js';

export { RUN_SPEED, WALK_SPEED };

const PLAYER_RADIUS_SQ = PLAYER_RADIUS * PLAYER_RADIUS;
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

const EMPTY_INT32 = new Int32Array(0);
const EMPTY_UINT32 = new Uint32Array(0);
const EMPTY_UINT8 = new Uint8Array(0);

function buildOffsets(offsets) {
  let total = 0;
  for (let i = 1; i < offsets.length; i++) {
    total += offsets[i];
    offsets[i] = total;
  }
  return total;
}

function buildSpatialGrid(walks, quads, boxes, obbs, circles) {
  const surfaceCount = walks.length + quads.length;
  const boxStartIdx = surfaceCount;
  const obbStartIdx = boxStartIdx + boxes.length;
  const circleStartIdx = obbStartIdx + obbs.length;
  const totalPrimitives = circleStartIdx + circles.length;

  if (totalPrimitives === 0) return null;

  const primBounds = new Int32Array(totalPrimitives * 6);
  let bMinCx = Infinity;
  let bMaxCx = -Infinity;
  let bMinCn = Infinity;
  let bMaxCn = -Infinity;
  let bMinH = Infinity;
  let bMaxH = -Infinity;

  function includeBounds(primIndex, x0, x1, n0, n1, bottom, top) {
    const off = primIndex * 6;
    const cx0 = Math.floor(x0 / CELL_SIZE);
    const cx1 = Math.floor(x1 / CELL_SIZE);
    const cn0 = Math.floor(n0 / CELL_SIZE);
    const cn1 = Math.floor(n1 / CELL_SIZE);
    const low = levelAt(bottom);
    const high = levelAt(top);
    if (!(cx0 <= cx1 && cn0 <= cn1 && low <= high)) {
      primBounds[off] = 1;
      primBounds[off + 1] = 0;
      return;
    }
    primBounds[off] = cx0;
    primBounds[off + 1] = cx1;
    primBounds[off + 2] = cn0;
    primBounds[off + 3] = cn1;
    primBounds[off + 4] = low;
    primBounds[off + 5] = high;
    if (cx0 < bMinCx) bMinCx = cx0;
    if (cx1 > bMaxCx) bMaxCx = cx1;
    if (cn0 < bMinCn) bMinCn = cn0;
    if (cn1 > bMaxCn) bMaxCn = cn1;
    if (low < bMinH) bMinH = low;
    if (high > bMaxH) bMaxH = high;
  }

  function countKindBuckets(startPrim, endPrim, offsets) {
    for (let p = startPrim; p < endPrim; p++) {
      const off = p * 6;
      const startX = primBounds[off];
      const endX = primBounds[off + 1];
      if (startX > endX) continue;
      const startN = primBounds[off + 2];
      const endN = primBounds[off + 3];
      const low = primBounds[off + 4];
      const high = primBounds[off + 5];
      for (let cn = startN; cn <= endN; cn++) {
        const row = cn * gridWidth;
        for (let cx = startX; cx <= endX; cx++) {
          const levelBase = cellToActive[row + cx] * levelCount;
          for (let h = low; h <= high; h++) {
            offsets[levelToBucket[levelBase + h] + 1]++;
          }
        }
      }
    }
  }

  function fillKindBuckets(
    startPrim,
    endPrim,
    offsets,
    items,
    cellItems = null,
    cellCursor = null,
  ) {
    if (startPrim >= endPrim) return;
    levelCursor.set(offsets.subarray(0, activeBucketCount));
    for (let p = startPrim; p < endPrim; p++) {
      const off = p * 6;
      const startX = primBounds[off];
      const endX = primBounds[off + 1];
      if (startX > endX) continue;
      const id = p - startPrim;
      const startN = primBounds[off + 2];
      const endN = primBounds[off + 3];
      const low = primBounds[off + 4];
      const high = primBounds[off + 5];
      for (let cn = startN; cn <= endN; cn++) {
        const row = cn * gridWidth;
        for (let cx = startX; cx <= endX; cx++) {
          const activeCell = cellToActive[row + cx];
          if (cellItems !== null) {
            cellItems[cellCursor[activeCell]++] = id;
          }
          const levelBase = activeCell * levelCount;
          for (let h = low; h <= high; h++) {
            const bucket = levelToBucket[levelBase + h];
            items[levelCursor[bucket]++] = id;
          }
        }
      }
    }
  }

  // Pass 1: compute integer cell bounds and vertical level bounds across all primitives.
  for (let i = 0; i < walks.length; i++) {
    const w = walks[i];
    const h0 = w[5];
    const h1 = w[6] === undefined ? h0 : w[6];
    includeBounds(i, w[1], w[2], w[3], w[4], Math.min(h0, h1), Math.max(h0, h1));
  }
  for (let q = 0; q < quads.length; q++) {
    const quad = quads[q];
    const x0 = Math.min(quad[1], quad[3], quad[5], quad[7]);
    const x1 = Math.max(quad[1], quad[3], quad[5], quad[7]);
    const n0 = Math.min(quad[2], quad[4], quad[6], quad[8]);
    const n1 = Math.max(quad[2], quad[4], quad[6], quad[8]);
    const h0 = quad[9];
    const h1 = quad[10] === undefined ? h0 : quad[10];
    includeBounds(walks.length + q, x0, x1, n0, n1, Math.min(h0, h1), Math.max(h0, h1));
  }
  for (let i = 0; i < boxes.length; i++) {
    const box = boxes[i];
    includeBounds(
      boxStartIdx + i,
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
      obbStartIdx + i,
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
      circleStartIdx + i,
      circle[0] - reach,
      circle[0] + reach,
      circle[1] - reach,
      circle[1] + reach,
      circle[3] - PLAYER_HEIGHT,
      circle[4] - STEP_HEIGHT,
    );
  }

  if (bMinCx > bMaxCx) return null;

  const minCx = bMinCx;
  const minCn = bMinCn;
  const gridWidth = bMaxCx - bMinCx + 1;
  const gridHeight = bMaxCn - bMinCn + 1;
  const minH = bMinH;
  const maxH = bMaxH;
  const levelCount = bMaxH - bMinH + 1;

  for (let p = 0; p < totalPrimitives; p++) {
    const off = p * 6;
    if (primBounds[off] > primBounds[off + 1]) continue;
    primBounds[off] -= minCx;
    primBounds[off + 1] -= minCx;
    primBounds[off + 2] -= minCn;
    primBounds[off + 3] -= minCn;
    primBounds[off + 4] -= minH;
    primBounds[off + 5] -= minH;
  }

  // Pass 2a: discover populated grid cells and assign dense active cell indices.
  const cellToActive = new Int32Array(gridWidth * gridHeight);
  cellToActive.fill(-1);
  let activeCellCount = 0;
  for (let p = 0; p < totalPrimitives; p++) {
    const off = p * 6;
    const startX = primBounds[off];
    const endX = primBounds[off + 1];
    if (startX > endX) continue;
    const startN = primBounds[off + 2];
    const endN = primBounds[off + 3];
    for (let cn = startN; cn <= endN; cn++) {
      const row = cn * gridWidth;
      for (let cx = startX; cx <= endX; cx++) {
        const idx = row + cx;
        if (cellToActive[idx] === -1) {
          cellToActive[idx] = activeCellCount++;
        }
      }
    }
  }

  // Pass 2b: discover active (cell, level) buckets and count per-cell surface entries.
  const levelToBucket = new Int32Array(activeCellCount * levelCount);
  levelToBucket.fill(-1);
  const cellSurfaceOffsets = new Uint32Array(activeCellCount + 1);
  let activeBucketCount = 0;
  for (let p = 0; p < totalPrimitives; p++) {
    const off = p * 6;
    const startX = primBounds[off];
    const endX = primBounds[off + 1];
    if (startX > endX) continue;
    const startN = primBounds[off + 2];
    const endN = primBounds[off + 3];
    const low = primBounds[off + 4];
    const high = primBounds[off + 5];
    const isSurface = p < surfaceCount;
    for (let cn = startN; cn <= endN; cn++) {
      const row = cn * gridWidth;
      for (let cx = startX; cx <= endX; cx++) {
        const activeCell = cellToActive[row + cx];
        if (isSurface) cellSurfaceOffsets[activeCell + 1]++;
        const levelBase = activeCell * levelCount;
        for (let h = low; h <= high; h++) {
          const slot = levelBase + h;
          if (levelToBucket[slot] === -1) {
            levelToBucket[slot] = activeBucketCount++;
          }
        }
      }
    }
  }

  // Pass 2c: count per-bucket entries for each primitive kind.
  const levelSurfaceOffsets = new Uint32Array(activeBucketCount + 1);
  const levelBoxOffsets = new Uint32Array(activeBucketCount + 1);
  const levelObbOffsets = new Uint32Array(activeBucketCount + 1);
  const levelCircleOffsets = new Uint32Array(activeBucketCount + 1);

  countKindBuckets(0, surfaceCount, levelSurfaceOffsets);
  countKindBuckets(boxStartIdx, obbStartIdx, levelBoxOffsets);
  countKindBuckets(obbStartIdx, circleStartIdx, levelObbOffsets);
  countKindBuckets(circleStartIdx, totalPrimitives, levelCircleOffsets);

  // Prefix sums to build CSR offsets and allocate flat primitive-ID buffers.
  const cellSurfaceItems = new Uint32Array(buildOffsets(cellSurfaceOffsets));
  const levelSurfaceItems = new Uint32Array(buildOffsets(levelSurfaceOffsets));
  const levelBoxItems = new Uint32Array(buildOffsets(levelBoxOffsets));
  const levelObbItems = new Uint32Array(buildOffsets(levelObbOffsets));
  const levelCircleItems = new Uint32Array(buildOffsets(levelCircleOffsets));

  // Pass 3: fill flat CSR item arrays in primitive insertion order using write cursors.
  // Both runtimes use metres, with north matching Blender +Y (negative Three.js Z).
  const cellCursor = cellSurfaceOffsets.slice(0, activeCellCount);
  const levelCursor = new Uint32Array(activeBucketCount);

  fillKindBuckets(
    0,
    surfaceCount,
    levelSurfaceOffsets,
    levelSurfaceItems,
    cellSurfaceItems,
    cellCursor,
  );
  fillKindBuckets(boxStartIdx, obbStartIdx, levelBoxOffsets, levelBoxItems);
  fillKindBuckets(obbStartIdx, circleStartIdx, levelObbOffsets, levelObbItems);
  fillKindBuckets(circleStartIdx, totalPrimitives, levelCircleOffsets, levelCircleItems);

  const cellHasObstacle = new Uint8Array(activeCellCount);
  const bucketHasObstacle = new Uint8Array(activeBucketCount);
  for (let activeCell = 0; activeCell < activeCellCount; activeCell++) {
    const levelBase = activeCell * levelCount;
    let cellBlocked = 0;
    for (let h = 0; h < levelCount; h++) {
      const bucket = levelToBucket[levelBase + h];
      if (bucket < 0) continue;
      if (
        levelBoxOffsets[bucket] < levelBoxOffsets[bucket + 1] ||
        levelObbOffsets[bucket] < levelObbOffsets[bucket + 1] ||
        levelCircleOffsets[bucket] < levelCircleOffsets[bucket + 1]
      ) {
        bucketHasObstacle[bucket] = 1;
        cellBlocked = 1;
      }
    }
    if (cellBlocked) cellHasObstacle[activeCell] = 1;
  }

  return {
    cellToActive,
    levelToBucket,
    cellHasObstacle,
    bucketHasObstacle,
    cellSurfaceOffsets,
    cellSurfaceItems,
    levelSurfaceOffsets,
    levelSurfaceItems,
    levelBoxOffsets,
    levelBoxItems,
    levelObbOffsets,
    levelObbItems,
    levelCircleOffsets,
    levelCircleItems,
    minCx,
    minCn,
    gridWidth,
    gridHeight,
    minH,
    maxH,
    levelCount,
  };
}

export function createNavigation(initialDistrict = null, options = null) {
  const footingStats = options?.footingStats ?? null;
  const cameraLosStats = options?.cameraLosStats ?? null;
  let district = initialDistrict;
  let districtVersion = 0;
  let cellToActive = EMPTY_INT32;
  let levelToBucket = EMPTY_INT32;
  let cellHasObstacle = EMPTY_UINT8;
  let bucketHasObstacle = EMPTY_UINT8;
  let cellSurfaceOffsets = EMPTY_UINT32;
  let cellSurfaceItems = EMPTY_UINT32;
  let levelSurfaceOffsets = EMPTY_UINT32;
  let levelSurfaceItems = EMPTY_UINT32;
  let levelBoxOffsets = EMPTY_UINT32;
  let levelBoxItems = EMPTY_UINT32;
  let levelObbOffsets = EMPTY_UINT32;
  let levelObbItems = EMPTY_UINT32;
  let levelCircleOffsets = EMPTY_UINT32;
  let levelCircleItems = EMPTY_UINT32;
  let minCx = 0;
  let minCn = 0;
  let gridWidth = 0;
  let gridHeight = 0;
  let minH = 0;
  let maxH = -1;
  let levelCount = 0;
  let surfaces = [];
  let surfaceDescs = [];
  let boxes = [];
  let obbs = [];
  let circles = [];
  let foundId = -1;
  let foundHeight = 0;
  let foundLimit = 0;
  let foundActiveCell = -1;
  let blockNormalX = 0;
  let blockNormalN = 0;
  let surfaceVisitStamp = EMPTY_UINT32;
  let surfaceVisitToken = 0;
  let boundaryOpposingScore = Infinity;
  let boundaryOpposingNx = 0;
  let boundaryOpposingNn = 0;
  let boundaryFoundOpposing = false;
  let boundaryFallbackScore = Infinity;
  let boundaryFallbackNx = 0;
  let boundaryFallbackNn = 0;
  let boundaryFoundFallback = false;
  let clampBestT = 0;
  let clampBestFloor = 0;
  let clampFailT = 1;
  let indexed = false;

  function resetSpatialGrid() {
    cellToActive = EMPTY_INT32;
    levelToBucket = EMPTY_INT32;
    cellHasObstacle = EMPTY_UINT8;
    bucketHasObstacle = EMPTY_UINT8;
    cellSurfaceOffsets = EMPTY_UINT32;
    cellSurfaceItems = EMPTY_UINT32;
    levelSurfaceOffsets = EMPTY_UINT32;
    levelSurfaceItems = EMPTY_UINT32;
    levelBoxOffsets = EMPTY_UINT32;
    levelBoxItems = EMPTY_UINT32;
    levelObbOffsets = EMPTY_UINT32;
    levelObbItems = EMPTY_UINT32;
    levelCircleOffsets = EMPTY_UINT32;
    levelCircleItems = EMPTY_UINT32;
    minCx = 0;
    minCn = 0;
    gridWidth = 0;
    gridHeight = 0;
    minH = 0;
    maxH = -1;
    levelCount = 0;
    surfaceVisitStamp = EMPTY_UINT32;
    surfaceVisitToken = 0;
  }

  function cellAt(x, north) {
    const cx = Math.floor(x / CELL_SIZE) - minCx;
    if (!(cx >= 0 && cx < gridWidth)) return -1;
    const cn = Math.floor(north / CELL_SIZE) - minCn;
    if (!(cn >= 0 && cn < gridHeight)) return -1;
    return cellToActive[cx + cn * gridWidth];
  }

  function levelBlocksCylinder(bucket, x, north, yLow, yHigh, radius, rSq) {
    if (bucket < 0) return false;
    const boxStart = levelBoxOffsets[bucket];
    const boxEnd = levelBoxOffsets[bucket + 1];
    for (let i = boxStart; i < boxEnd; i++) {
      const box = boxes[levelBoxItems[i]];
      if (box[5] <= yLow || box[4] >= yHigh) continue;
      const dx = x < box[0] ? box[0] - x : x > box[1] ? x - box[1] : 0;
      const dn = north < box[2] ? box[2] - north : north > box[3] ? north - box[3] : 0;
      if (dx * dx + dn * dn < rSq) return true;
    }
    const obbStart = levelObbOffsets[bucket];
    const obbEnd = levelObbOffsets[bucket + 1];
    for (let i = obbStart; i < obbEnd; i++) {
      const obb = obbs[levelObbItems[i]];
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
    const circleStart = levelCircleOffsets[bucket];
    const circleEnd = levelCircleOffsets[bucket + 1];
    for (let i = circleStart; i < circleEnd; i++) {
      const circle = circles[levelCircleItems[i]];
      if (circle[4] <= yLow || circle[3] >= yHigh) continue;
      const dx = x - circle[0];
      const dn = north - circle[1];
      const r = circle[2] + radius;
      if (dx * dx + dn * dn < r * r) return true;
    }
    return false;
  }

  function ensureSpatialIndex() {
    if (indexed) return;
    if (!district) throw new Error('District navigation data has not been loaded.');

    const staticWalks = district.walks ?? [];
    const staticQuads = district.quads ?? [];
    const derived = deriveRuntimeColliders(district);
    const gothic = deriveGothicColliders(district.gothicModules);
    const wizarding = deriveWizardingColliders(district.wizardingModules);
    const cablePlatforms = deriveCablePlatformColliders(district.transit?.cablecars);
    const walks =
      gothic.walks.length || wizarding.walks.length || cablePlatforms.walks.length
        ? [...staticWalks, ...gothic.walks, ...wizarding.walks, ...cablePlatforms.walks]
        : staticWalks;
    const quads =
      gothic.quads.length || wizarding.quads.length || cablePlatforms.quads.length
        ? [...staticQuads, ...gothic.quads, ...wizarding.quads, ...cablePlatforms.quads]
        : staticQuads;
    boxes =
      gothic.boxes.length || wizarding.boxes.length || cablePlatforms.boxes.length
        ? [...derived.boxes, ...gothic.boxes, ...wizarding.boxes, ...cablePlatforms.boxes]
        : derived.boxes;
    obbs =
      gothic.obbs.length || wizarding.obbs.length || cablePlatforms.obbs.length
        ? [...derived.obbs, ...gothic.obbs, ...wizarding.obbs, ...cablePlatforms.obbs]
        : derived.obbs;
    circles =
      gothic.circles.length || wizarding.circles.length
        ? [...derived.circles, ...gothic.circles, ...wizarding.circles]
        : derived.circles;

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

    const grid = buildSpatialGrid(walks, quads, boxes, obbs, circles);
    if (!grid) {
      resetSpatialGrid();
      indexed = true;
      return;
    }

    cellToActive = grid.cellToActive;
    levelToBucket = grid.levelToBucket;
    cellHasObstacle = grid.cellHasObstacle;
    bucketHasObstacle = grid.bucketHasObstacle;
    cellSurfaceOffsets = grid.cellSurfaceOffsets;
    cellSurfaceItems = grid.cellSurfaceItems;
    levelSurfaceOffsets = grid.levelSurfaceOffsets;
    levelSurfaceItems = grid.levelSurfaceItems;
    levelBoxOffsets = grid.levelBoxOffsets;
    levelBoxItems = grid.levelBoxItems;
    levelObbOffsets = grid.levelObbOffsets;
    levelObbItems = grid.levelObbItems;
    levelCircleOffsets = grid.levelCircleOffsets;
    levelCircleItems = grid.levelCircleItems;
    minCx = grid.minCx;
    minCn = grid.minCn;
    gridWidth = grid.gridWidth;
    gridHeight = grid.gridHeight;
    minH = grid.minH;
    maxH = grid.maxH;
    levelCount = grid.levelCount;
    surfaceVisitStamp = new Uint32Array(surfaces.length);
    surfaceVisitToken = 0;

    indexed = true;
  }

  function setDistrict(nextDistrict) {
    district = nextDistrict;
    districtVersion += 1;
    resetSpatialGrid();
    surfaces = [];
    surfaceDescs = [];
    boxes = [];
    obbs = [];
    circles = [];
    foundId = -1;
    foundHeight = 0;
    foundLimit = 0;
    foundActiveCell = -1;
    blockNormalX = 0;
    blockNormalN = 0;
    clampBestT = 0;
    clampBestFloor = 0;
    clampFailT = 1;
    indexed = false;
  }

  function closestIn(items, start, end, x, north, nearFloor) {
    if (start >= end) return;
    let best = foundId;
    let limit = foundLimit;
    let bestHeight = foundHeight;
    for (let i = end - 1; i >= start; i--) {
      const id = items[i];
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
    const activeCell = cellAt(x, north);
    foundActiveCell = activeCell;
    if (activeCell < 0) {
      foundId = -1;
      return -1;
    }
    const cellStart = cellSurfaceOffsets[activeCell];
    const cellEnd = cellSurfaceOffsets[activeCell + 1];
    if (cellStart === cellEnd) {
      foundId = -1;
      return -1;
    }
    const range = Math.min(maxDelta, SUPPORT_RANGE);
    const low = Math.max(minH, levelAt(nearFloor - range));
    const high = Math.min(maxH, levelAt(nearFloor + range));
    const levelBase = activeCell * levelCount;
    foundId = -1;
    foundLimit = range;
    for (let h = low; h <= high; h++) {
      const bucket = levelToBucket[levelBase + h - minH];
      if (bucket < 0) continue;
      closestIn(
        levelSurfaceItems,
        levelSurfaceOffsets[bucket],
        levelSurfaceOffsets[bucket + 1],
        x,
        north,
        nearFloor,
      );
    }
    if (foundId === -1 && maxDelta === Infinity) {
      foundLimit = Infinity;
      closestIn(cellSurfaceItems, cellStart, cellEnd, x, north, nearFloor);
    }
    return foundId;
  }

  function hasSupport(x, north, nearFloor, range) {
    const activeCell = cellAt(x, north);
    if (activeCell < 0) return false;
    if (cellSurfaceOffsets[activeCell] === cellSurfaceOffsets[activeCell + 1]) return false;
    const low = Math.max(minH, levelAt(nearFloor - range));
    const high = Math.min(maxH, levelAt(nearFloor + range));
    const levelBase = activeCell * levelCount;
    for (let h = low; h <= high; h++) {
      const bucket = levelToBucket[levelBase + h - minH];
      if (bucket < 0) continue;
      const start = levelSurfaceOffsets[bucket];
      const end = levelSurfaceOffsets[bucket + 1];
      for (let i = end - 1; i >= start; i--) {
        const desc = surfaceDescs[levelSurfaceItems[i]];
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

  function surfaceNormalAt(x, north, nearFloor = 0) {
    const id = findNearestSurface(x, north, nearFloor, Infinity);
    if (id < 0) return { x: 0, y: 1, z: 0 };
    const desc = surfaceDescs[id];
    let dhDx = 0;
    let dhDn = 0;
    if (desc.isQuad) {
      if (desc.hasSlope) {
        dhDx = desc.px * desc.dh;
        dhDn = desc.py * desc.dh;
      }
    } else if (desc.slopeAxis === 1 && desc.span) {
      dhDx = desc.dh / desc.span;
    } else if (desc.slopeAxis === 2 && desc.span) {
      dhDn = desc.dh / desc.span;
    }
    if (dhDx === 0 && dhDn === 0) return { x: 0, y: 1, z: 0 };
    // Three.js world space maps z = -north, so dh/dz = -dh/dn and normal ~ (-dh/dx, 1, +dh/dn).
    const nx = -dhDx;
    const nz = dhDn;
    const invLen = 1 / Math.hypot(nx, 1, nz);
    return { x: nx * invLen, y: invLen, z: nz * invLen };
  }

  function hasFooting(x, north, floor, desc, activeCell) {
    const hi = levelAt(floor) - minH;
    const bucket =
      activeCell >= 0 && hi >= 0 && hi < levelCount
        ? levelToBucket[activeCell * levelCount + hi]
        : -1;
    const feet = floor + STEP_HEIGHT;
    const head = floor + PLAYER_HEIGHT;
    if (levelBlocksCylinder(bucket, x, north, feet, head, PLAYER_RADIUS, PLAYER_RADIUS_SQ)) {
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
          if (footingStats) footingStats.fastInterior += 1;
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
          if (footingStats) footingStats.fastInterior += 1;
          return true;
        }
      }
    }
    if (footingStats) footingStats.boundaryFallback += 1;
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
    return hasFooting(x, north, floor, surfaceDescs[id], foundActiveCell);
  }

  function findRisingRampSurface(x, north, nearFloor, maxRise, activeCell) {
    const low = Math.max(minH, levelAt(nearFloor));
    const high = Math.min(maxH, levelAt(nearFloor + maxRise));
    const levelBase = activeCell * levelCount;
    let bestId = -1;
    let bestHeight = Infinity;
    for (let h = low; h <= high; h++) {
      const bucket = levelToBucket[levelBase + h - minH];
      if (bucket < 0) continue;
      const start = levelSurfaceOffsets[bucket];
      const end = levelSurfaceOffsets[bucket + 1];
      if (end - start <= 1) continue;
      for (let i = end - 1; i >= start; i--) {
        const id = levelSurfaceItems[i];
        const desc = surfaceDescs[id];
        if (!(desc.isQuad ? desc.hasSlope : desc.slopeAxis !== 0)) continue;
        if (!containsPoint(desc, x, north)) continue;
        const sh = heightAt(desc, x, north);
        if (sh > nearFloor + FLOOR_EPSILON && sh <= nearFloor + maxRise && sh < bestHeight) {
          bestId = id;
          bestHeight = sh;
        }
      }
    }
    if (bestId >= 0) {
      foundId = bestId;
      foundHeight = bestHeight;
    }
    return bestId;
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
      const flatHeight = foundHeight;
      const desc = surfaceDescs[id];
      if (!desc.isQuad && desc.slopeAxis === 0 && foundActiveCell >= 0) {
        const rampId = findRisingRampSurface(x, north, floor, SWEEP_RISE, foundActiveCell);
        if (
          rampId >= 0 &&
          hasFooting(x, north, foundHeight, surfaceDescs[rampId], foundActiveCell)
        ) {
          floor = foundHeight;
          continue;
        }
      }
      floor = flatHeight;
      if (!hasFooting(x, north, floor, desc, foundActiveCell)) return;
    }
    return floor;
  }

  function extractObstacleNormal(bucket, x, north, yLow, yHigh, prevX, prevN) {
    if (bucket < 0) return false;
    let bestPen = -1;
    let bestNx = 0;
    let bestNn = 0;

    const boxStart = levelBoxOffsets[bucket];
    const boxEnd = levelBoxOffsets[bucket + 1];
    for (let i = boxStart; i < boxEnd; i++) {
      const box = boxes[levelBoxItems[i]];
      if (box[5] <= yLow || box[4] >= yHigh) continue;
      const clX = Math.max(box[0], Math.min(x, box[1]));
      const clN = Math.max(box[2], Math.min(north, box[3]));
      const vx = x - clX;
      const vn = north - clN;
      const distSq = vx * vx + vn * vn;
      if (distSq >= PLAYER_RADIUS_SQ) continue;
      let nx;
      let nn;
      let pen;
      if (distSq > 1e-18) {
        const dist = Math.sqrt(distSq);
        nx = vx / dist;
        nn = vn / dist;
        pen = PLAYER_RADIUS - dist;
      } else {
        const dW = x - box[0];
        const dE = box[1] - x;
        const dS = north - box[2];
        const dN = box[3] - north;
        if (dW <= dE && dW <= dS && dW <= dN) {
          nx = -1;
          nn = 0;
          pen = PLAYER_RADIUS + dW;
        } else if (dE <= dS && dE <= dN) {
          nx = 1;
          nn = 0;
          pen = PLAYER_RADIUS + dE;
        } else if (dS <= dN) {
          nx = 0;
          nn = -1;
          pen = PLAYER_RADIUS + dS;
        } else {
          nx = 0;
          nn = 1;
          pen = PLAYER_RADIUS + dN;
        }
      }
      if (pen > bestPen) {
        bestPen = pen;
        bestNx = nx;
        bestNn = nn;
      }
    }

    const obbStart = levelObbOffsets[bucket];
    const obbEnd = levelObbOffsets[bucket + 1];
    for (let i = obbStart; i < obbEnd; i++) {
      const obb = obbs[levelObbItems[i]];
      if (obb[7] <= yLow || obb[6] >= yHigh) continue;
      const rx = x - obb[0];
      const rn = north - obb[1];
      const c = obb[4];
      const s = obb[5];
      const lx = rx * c + rn * s;
      const ln = -rx * s + rn * c;
      const hx = obb[2];
      const hn = obb[3];
      const clLx = Math.max(-hx, Math.min(lx, hx));
      const clLn = Math.max(-hn, Math.min(ln, hn));
      const vlx = lx - clLx;
      const vln = ln - clLn;
      const distSq = vlx * vlx + vln * vln;
      if (distSq >= PLAYER_RADIUS_SQ) continue;
      let nlx;
      let nln;
      let pen;
      if (distSq > 1e-18) {
        const dist = Math.sqrt(distSq);
        nlx = vlx / dist;
        nln = vln / dist;
        pen = PLAYER_RADIUS - dist;
      } else {
        const dxFace = hx - Math.abs(lx);
        const dnFace = hn - Math.abs(ln);
        if (dxFace <= dnFace) {
          nlx = lx >= 0 ? 1 : -1;
          nln = 0;
          pen = PLAYER_RADIUS + dxFace;
        } else {
          nlx = 0;
          nln = ln >= 0 ? 1 : -1;
          pen = PLAYER_RADIUS + dnFace;
        }
      }
      let wx = nlx * c - nln * s;
      let wn = nlx * s + nln * c;
      const wLen = Math.hypot(wx, wn);
      if (wLen > 1e-12) {
        wx /= wLen;
        wn /= wLen;
      }
      if (pen > bestPen) {
        bestPen = pen;
        bestNx = wx;
        bestNn = wn;
      }
    }

    const circleStart = levelCircleOffsets[bucket];
    const circleEnd = levelCircleOffsets[bucket + 1];
    for (let i = circleStart; i < circleEnd; i++) {
      const circle = circles[levelCircleItems[i]];
      if (circle[4] <= yLow || circle[3] >= yHigh) continue;
      const vx = x - circle[0];
      const vn = north - circle[1];
      const r = circle[2] + PLAYER_RADIUS;
      const distSq = vx * vx + vn * vn;
      if (distSq >= r * r) continue;
      let nx;
      let nn;
      let pen;
      if (distSq > 1e-18) {
        const dist = Math.sqrt(distSq);
        nx = vx / dist;
        nn = vn / dist;
        pen = r - dist;
      } else {
        const bx = prevX - x;
        const bn = prevN - north;
        const bLen = Math.hypot(bx, bn);
        if (bLen > 1e-12) {
          nx = bx / bLen;
          nn = bn / bLen;
        } else {
          nx = 1;
          nn = 0;
        }
        pen = r;
      }
      if (pen > bestPen) {
        bestPen = pen;
        bestNx = nx;
        bestNn = nn;
      }
    }

    if (bestPen >= 0) {
      blockNormalX = bestNx;
      blockNormalN = bestNn;
      return true;
    }
    return false;
  }

  function considerBoundaryEdge(
    ax,
    ay,
    bx,
    by,
    enx,
    enn,
    x,
    north,
    floor,
    moveDx,
    moveDn,
    failMask,
  ) {
    const ex = bx - ax;
    const ey = by - ay;
    const len = Math.hypot(ex, ey);
    if (len <= 1e-9) return;
    const tx = ex / len;
    const tn = ey / len;
    const u = (x - ax) * tx + (north - ay) * tn;
    const uc = Math.max(0, Math.min(len, u));
    const closestX = ax + tx * uc;
    const closestN = ay + tn * uc;
    const segDist = Math.hypot(x - closestX, north - closestN);
    if (segDist >= PLAYER_RADIUS + 1e-4) return;

    const dist = (x - ax) * enx + (north - ay) * enn;
    const outAtClosestVoid = !hasSupport(
      closestX - enx * 0.02,
      closestN - enn * 0.02,
      floor,
      SUPPORT_RANGE,
    );
    if (!outAtClosestVoid && dist < 0) return;

    if (failMask !== 0) {
      let blocksFailing = false;
      const seamMargin = len > 0.1 ? 0.05 : 0;
      for (let i = 0; i < 8; i++) {
        if ((failMask & (1 << i)) === 0) continue;
        const px = x + OFFSET_X[i];
        const pn = north + OFFSET_N[i];
        const pDist = (px - ax) * enx + (pn - ay) * enn;
        if (pDist >= 1e-4) continue;
        const pu = (px - ax) * tx + (pn - ay) * tn;
        if (outAtClosestVoid) {
          if (pu >= -PLAYER_RADIUS && pu <= len + PLAYER_RADIUS) {
            blocksFailing = true;
            break;
          }
        } else if (pu >= seamMargin && pu <= len - seamMargin) {
          const qx = ax + tx * pu;
          const qn = ay + tn * pu;
          if (!hasSupport(qx - enx * 0.02, qn - enn * 0.02, floor, SUPPORT_RANGE)) {
            blocksFailing = true;
            break;
          }
        }
      }
      if (!blocksFailing) return;
    } else if (!outAtClosestVoid) {
      return;
    }

    const dot = moveDx * enx + moveDn * enn;
    if (dot < -1e-9) {
      if (dist < boundaryOpposingScore) {
        boundaryOpposingScore = dist;
        boundaryOpposingNx = enx;
        boundaryOpposingNn = enn;
        boundaryFoundOpposing = true;
      }
    } else if (dist < boundaryFallbackScore) {
      boundaryFallbackScore = dist;
      boundaryFallbackNx = enx;
      boundaryFallbackNn = enn;
      boundaryFoundFallback = true;
    }
  }

  function considerSurfaceBoundaryEdges(candDesc, x, north, floor, moveDx, moveDn, failMask) {
    if (!candDesc.isQuad) {
      const clX = Math.max(candDesc.x0, Math.min(candDesc.x1, x));
      const clN = Math.max(candDesc.n0, Math.min(candDesc.n1, north));
      if (Math.abs(heightAt(candDesc, clX, clN) - floor) > SUPPORT_RANGE) return;
      considerBoundaryEdge(
        candDesc.x0,
        candDesc.n0,
        candDesc.x0,
        candDesc.n1,
        1,
        0,
        x,
        north,
        floor,
        moveDx,
        moveDn,
        failMask,
      );
      considerBoundaryEdge(
        candDesc.x1,
        candDesc.n0,
        candDesc.x1,
        candDesc.n1,
        -1,
        0,
        x,
        north,
        floor,
        moveDx,
        moveDn,
        failMask,
      );
      considerBoundaryEdge(
        candDesc.x0,
        candDesc.n0,
        candDesc.x1,
        candDesc.n0,
        0,
        1,
        x,
        north,
        floor,
        moveDx,
        moveDn,
        failMask,
      );
      considerBoundaryEdge(
        candDesc.x0,
        candDesc.n1,
        candDesc.x1,
        candDesc.n1,
        0,
        -1,
        x,
        north,
        floor,
        moveDx,
        moveDn,
        failMask,
      );
      return;
    }

    const w = candDesc.winding;
    if (w === 0) return;
    if (Math.abs(heightAt(candDesc, x, north) - floor) > SUPPORT_RANGE) return;
    for (let e = 0; e < 4; e++) {
      let ax;
      let ay;
      let bx;
      let by;
      let ex;
      let ey;
      if (e === 0) {
        ax = candDesc.ax;
        ay = candDesc.ay;
        bx = candDesc.bx;
        by = candDesc.by;
        ex = candDesc.e1x;
        ey = candDesc.e1y;
      } else if (e === 1) {
        ax = candDesc.bx;
        ay = candDesc.by;
        bx = candDesc.cx;
        by = candDesc.cy;
        ex = candDesc.e2x;
        ey = candDesc.e2y;
      } else if (e === 2) {
        ax = candDesc.cx;
        ay = candDesc.cy;
        bx = candDesc.dx;
        by = candDesc.dy;
        ex = candDesc.e3x;
        ey = candDesc.e3y;
      } else {
        ax = candDesc.dx;
        ay = candDesc.dy;
        bx = candDesc.ax;
        by = candDesc.ay;
        ex = candDesc.e4x;
        ey = candDesc.e4y;
      }
      const len = Math.hypot(ex, ey);
      if (len <= 1e-9) continue;
      considerBoundaryEdge(
        ax,
        ay,
        bx,
        by,
        (-ey * w) / len,
        (ex * w) / len,
        x,
        north,
        floor,
        moveDx,
        moveDn,
        failMask,
      );
    }
  }

  function extractSurfaceBoundaryNormal(desc, x, north, floor, moveDx, moveDn) {
    boundaryOpposingScore = Infinity;
    boundaryOpposingNx = 0;
    boundaryOpposingNn = 0;
    boundaryFoundOpposing = false;
    boundaryFallbackScore = Infinity;
    boundaryFallbackNx = 0;
    boundaryFallbackNn = 0;
    boundaryFoundFallback = false;

    let failMask = 0;
    let sumX = 0;
    let sumN = 0;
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
      if (!hasSupport(px, pn, floor, SUPPORT_RANGE)) {
        failMask |= 1 << i;
        sumX -= OFFSET_X[i];
        sumN -= OFFSET_N[i];
      }
    }

    if (gridWidth > 0 && gridHeight > 0 && surfaceVisitStamp.length === surfaces.length) {
      surfaceVisitToken = (surfaceVisitToken + 1) >>> 0;
      if (surfaceVisitToken === 0) {
        surfaceVisitStamp.fill(0);
        surfaceVisitToken = 1;
      }
      const visitToken = surfaceVisitToken;
      const queryRadius = PLAYER_RADIUS + 1e-4;
      const cx0 = Math.max(0, Math.floor((x - queryRadius) / CELL_SIZE) - minCx);
      const cx1 = Math.min(gridWidth - 1, Math.floor((x + queryRadius) / CELL_SIZE) - minCx);
      const cn0 = Math.max(0, Math.floor((north - queryRadius) / CELL_SIZE) - minCn);
      const cn1 = Math.min(gridHeight - 1, Math.floor((north + queryRadius) / CELL_SIZE) - minCn);
      const low = Math.max(minH, levelAt(floor - SUPPORT_RANGE));
      const high = Math.min(maxH, levelAt(floor + SUPPORT_RANGE));

      for (let cn = cn0; cn <= cn1; cn++) {
        const rowOffset = cn * gridWidth;
        for (let cx = cx0; cx <= cx1; cx++) {
          const activeCell = cellToActive[cx + rowOffset];
          if (activeCell < 0) continue;
          if (cellSurfaceOffsets[activeCell] === cellSurfaceOffsets[activeCell + 1]) continue;
          const levelBase = activeCell * levelCount;
          for (let h = low; h <= high; h++) {
            const bucket = levelToBucket[levelBase + h - minH];
            if (bucket < 0) continue;
            const start = levelSurfaceOffsets[bucket];
            const end = levelSurfaceOffsets[bucket + 1];
            for (let i = start; i < end; i++) {
              const id = levelSurfaceItems[i];
              if (surfaceVisitStamp[id] === visitToken) continue;
              surfaceVisitStamp[id] = visitToken;
              considerSurfaceBoundaryEdges(
                surfaceDescs[id],
                x,
                north,
                floor,
                moveDx,
                moveDn,
                failMask,
              );
            }
          }
        }
      }
    } else if (desc) {
      considerSurfaceBoundaryEdges(desc, x, north, floor, moveDx, moveDn, failMask);
    }

    if (boundaryFoundOpposing) {
      blockNormalX = boundaryOpposingNx;
      blockNormalN = boundaryOpposingNn;
      return true;
    }

    const sumLen = Math.hypot(sumX, sumN);
    if (sumLen > 1e-9 && sumX * moveDx + sumN * moveDn < -1e-9) {
      blockNormalX = sumX / sumLen;
      blockNormalN = sumN / sumLen;
      return true;
    }

    if (boundaryFoundFallback) {
      blockNormalX = boundaryFallbackNx;
      blockNormalN = boundaryFallbackNn;
      return true;
    }

    // Fallback: average inward direction from failing 8-offset footing probes
    if (sumLen > 1e-9) {
      blockNormalX = sumX / sumLen;
      blockNormalN = sumN / sumLen;
      return true;
    }
    return false;
  }

  function extractBlockingNormal(x0, n0, startFloor, x1, n1) {
    const dx = x1 - x0;
    const dn = n1 - n0;
    const dist = Math.hypot(dx, dn);
    if (dist <= 1e-12) return false;
    let prevId = findNearestSurface(x0, n0, startFloor, FLOOR_EPSILON);
    let prevX = x0;
    let prevN = n0;
    let curF = startFloor;
    const steps = Math.ceil(dist / SWEEP_SPACING);
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const sx = i === steps ? x1 : x0 + dx * t;
      const sn = i === steps ? n1 : n0 + dn * t;
      const id = findNearestSurface(sx, sn, curF, SWEEP_RISE);
      if (id < 0) {
        return extractSurfaceBoundaryNormal(
          prevId >= 0 ? surfaceDescs[prevId] : null,
          sx,
          sn,
          curF,
          dx,
          dn,
        );
      }
      const nextF = foundHeight;
      const activeCell = foundActiveCell;
      const desc = surfaceDescs[id];
      const hi = levelAt(nextF) - minH;
      const bucket =
        activeCell >= 0 && hi >= 0 && hi < levelCount
          ? levelToBucket[activeCell * levelCount + hi]
          : -1;
      if (
        extractObstacleNormal(
          bucket,
          sx,
          sn,
          nextF + STEP_HEIGHT,
          nextF + PLAYER_HEIGHT,
          prevX,
          prevN,
        )
      ) {
        return true;
      }
      if (!hasFooting(sx, sn, nextF, desc, activeCell)) {
        return extractSurfaceBoundaryNormal(desc, sx, sn, nextF, dx, dn);
      }
      prevId = id;
      prevX = sx;
      prevN = sn;
      curF = nextF;
    }
    return false;
  }

  function standableFloorAt(x, north, refFloor, maxRise = SWEEP_RISE) {
    const id = findNearestSurface(x, north, refFloor, maxRise);
    if (id < 0) return undefined;
    const h = foundHeight;
    return hasFooting(x, north, h, surfaceDescs[id], foundActiveCell) ? h : undefined;
  }

  function finalizeQuantizedStep(
    startX,
    startN,
    startFloor,
    targetX,
    targetN,
    targetFloor,
    maxDist,
    nx = 0,
    nn = 0,
  ) {
    const qx = quantizeMoveCoord(targetX);
    const qn = quantizeMoveCoord(targetN);
    if (standableFloorAt(qx, qn, targetFloor) !== undefined) {
      const moved = Math.hypot(targetX - startX, targetN - startN);
      return {
        x: targetX,
        north: targetN,
        floor: targetFloor,
        moved: Math.min(maxDist, moved),
      };
    }

    if (nx !== 0 || nn !== 0) {
      const nudgeX = targetX + nx * CONTACT_STANDOFF;
      const nudgeN = targetN + nn * CONTACT_STANDOFF;
      const nudgeDist = Math.hypot(nudgeX - startX, nudgeN - startN);
      if (nudgeDist <= maxDist + 1e-9) {
        const nudgeFloor = moveFloor(startX, startN, nudgeX, nudgeN, startFloor);
        if (
          nudgeFloor !== undefined &&
          standableFloorAt(quantizeMoveCoord(nudgeX), quantizeMoveCoord(nudgeN), nudgeFloor) !==
            undefined
        ) {
          return {
            x: nudgeX,
            north: nudgeN,
            floor: nudgeFloor,
            moved: Math.min(maxDist, nudgeDist),
          };
        }
      }
    }

    let bestX = 0;
    let bestN = 0;
    let bestFloor;
    let bestErrSq = Infinity;
    for (let dx = -2; dx <= 2; dx++) {
      for (let dn = -2; dn <= 2; dn++) {
        if (dx === 0 && dn === 0) continue;
        const cx = quantizeMoveCoord(qx + dx * 0.001);
        const cn = quantizeMoveCoord(qn + dn * 0.001);
        const errSq = (cx - targetX) * (cx - targetX) + (cn - targetN) * (cn - targetN);
        if (errSq >= bestErrSq) continue;
        const stepDist = Math.hypot(cx - startX, cn - startN);
        if (stepDist > maxDist + 1e-9) continue;
        const candFloor = moveFloor(startX, startN, cx, cn, startFloor);
        if (candFloor !== undefined) {
          bestErrSq = errSq;
          bestX = cx;
          bestN = cn;
          bestFloor = candFloor;
        }
      }
    }
    if (bestFloor !== undefined) {
      return {
        x: bestX,
        north: bestN,
        floor: bestFloor,
        moved: Math.min(maxDist, Math.hypot(bestX - startX, bestN - startN)),
      };
    }

    const dx = targetX - startX;
    const dn = targetN - startN;
    for (const frac of [0.95, 0.9, 0.75, 0.5]) {
      const cx = quantizeMoveCoord(startX + dx * frac);
      const cn = quantizeMoveCoord(startN + dn * frac);
      if (cx === startX && cn === startN) continue;
      const stepDist = Math.hypot(cx - startX, cn - startN);
      if (stepDist > maxDist + 1e-9) continue;
      const candFloor = moveFloor(startX, startN, cx, cn, startFloor);
      if (candFloor !== undefined) {
        return {
          x: cx,
          north: cn,
          floor: candFloor,
          moved: Math.min(maxDist, stepDist),
        };
      }
    }
    return null;
  }

  function clampContact(x, north, dx, dn, floor, dist) {
    let lo = 0;
    let hi = 1;
    let bestT = 0;
    let bestFloor = floor;
    const iters =
      dist > MAX_SLIDE_SUBSTEP
        ? Math.min(12, CONTACT_CLAMP_ITERS + Math.ceil(Math.log2(dist / MAX_SLIDE_SUBSTEP)))
        : CONTACT_CLAMP_ITERS;
    for (let i = 0; i < iters; i++) {
      const mid = (lo + hi) * 0.5;
      const nextFloor = moveFloor(x, north, x + dx * mid, north + dn * mid, floor);
      if (nextFloor !== undefined) {
        lo = mid;
        bestT = mid;
        bestFloor = nextFloor;
      } else {
        hi = mid;
      }
    }
    if (bestT > 0 && dist > 1e-9) {
      const standoffT = Math.max(0, bestT - CONTACT_STANDOFF / dist);
      const standoffFloor =
        standoffT > 0
          ? moveFloor(x, north, x + dx * standoffT, north + dn * standoffT, floor)
          : floor;
      if (standoffFloor !== undefined) {
        bestT = standoffT;
        bestFloor = standoffFloor;
      }
    }
    clampBestT = bestT;
    clampBestFloor = bestFloor;
    clampFailT = hi;
  }

  function clampTangentFromStart(startX, startN, startFloor, baseX, baseN, tx, tn) {
    let lo = 0;
    let hi = 1;
    let bestT = 0;
    let bestFloor = startFloor;
    const dist = Math.hypot(tx, tn);
    const iters =
      dist > MAX_SLIDE_SUBSTEP
        ? Math.min(12, CONTACT_CLAMP_ITERS + Math.ceil(Math.log2(dist / MAX_SLIDE_SUBSTEP)))
        : CONTACT_CLAMP_ITERS;
    for (let i = 0; i < iters; i++) {
      const mid = (lo + hi) * 0.5;
      const nextFloor = moveFloor(startX, startN, baseX + tx * mid, baseN + tn * mid, startFloor);
      if (nextFloor !== undefined) {
        lo = mid;
        bestT = mid;
        bestFloor = nextFloor;
      } else {
        hi = mid;
      }
    }
    if (bestT > 0 && dist > 1e-9) {
      const standoffT = Math.max(0, bestT - CONTACT_STANDOFF / dist);
      const standoffFloor =
        standoffT > 0
          ? moveFloor(startX, startN, baseX + tx * standoffT, baseN + tn * standoffT, startFloor)
          : moveFloor(startX, startN, baseX, baseN, startFloor);
      if (standoffFloor !== undefined) {
        bestT = standoffT;
        bestFloor = standoffFloor;
      }
    }
    clampBestT = bestT;
    clampBestFloor = bestFloor;
  }

  function tryStandoffStep(
    startX,
    startN,
    startFloor,
    baseX,
    baseN,
    dx,
    dn,
    nx,
    nn,
    fullDx,
    fullDn,
    maxDist,
  ) {
    for (let i = 0; i < STANDOFF_DISTANCES.length; i++) {
      const standoff = STANDOFF_DISTANCES[i];
      let candX = baseX + dx + nx * standoff;
      let candN = baseN + dn + nn * standoff;
      let stepDx = candX - startX;
      let stepDn = candN - startN;
      const stepDist = Math.hypot(stepDx, stepDn);
      if (stepDist <= MIN_SLIDE_MOVED) continue;
      if (stepDist > maxDist) {
        const scale = maxDist / stepDist;
        stepDx *= scale;
        stepDn *= scale;
        candX = startX + stepDx;
        candN = startN + stepDn;
      }
      if (stepDx * fullDx + stepDn * fullDn <= 0) continue;
      const f = moveFloor(startX, startN, candX, candN, startFloor);
      if (f !== undefined) {
        const finalized = finalizeQuantizedStep(
          startX,
          startN,
          startFloor,
          candX,
          candN,
          f,
          maxDist,
          nx,
          nn,
        );
        if (finalized && finalized.moved > MIN_SLIDE_MOVED) return finalized;
      }
    }
    return null;
  }

  function tryForwardAngularProbe(
    startX,
    startN,
    startFloor,
    sinA,
    cosA,
    distance,
    preferSign,
    nx,
    nn,
  ) {
    for (let i = 0; i < ANGULAR_PROBE_COS.length; i++) {
      const cOff = ANGULAR_PROBE_COS[i];
      const sOffMag = ANGULAR_PROBE_SIN[i];
      const projDist = distance * cOff;
      for (let side = 0; side < 2; side++) {
        const sOff = side === 0 ? preferSign * sOffMag : -preferSign * sOffMag;
        const dirX = sinA * cOff + cosA * sOff;
        const dirN = cosA * cOff - sinA * sOff;
        if (projDist > MIN_SLIDE_MOVED) {
          const candX = startX + dirX * projDist;
          const candN = startN + dirN * projDist;
          const f = moveFloor(startX, startN, candX, candN, startFloor);
          if (f !== undefined) {
            const finalized = finalizeQuantizedStep(
              startX,
              startN,
              startFloor,
              candX,
              candN,
              f,
              distance,
              nx,
              nn,
            );
            if (finalized && finalized.moved > MIN_SLIDE_MOVED) return finalized;
          }
        }
        if (distance > MIN_SLIDE_MOVED) {
          const candX = startX + dirX * distance;
          const candN = startN + dirN * distance;
          const f = moveFloor(startX, startN, candX, candN, startFloor);
          if (f !== undefined) {
            const finalized = finalizeQuantizedStep(
              startX,
              startN,
              startFloor,
              candX,
              candN,
              f,
              distance,
              nx,
              nn,
            );
            if (finalized && finalized.moved > MIN_SLIDE_MOVED) return finalized;
          }
        }
      }
    }
    return null;
  }

  function resolveStep(x, north, floor, angle, distance, moveFloorFn = moveFloor) {
    if (moveFloorFn !== moveFloor) {
      return resolveSlidingStep(x, north, floor, angle, distance, moveFloorFn);
    }
    if (!Number.isFinite(distance) || distance <= 0 || !Number.isFinite(angle)) return null;
    if (floor === undefined) return null;

    const fullDx = Math.sin(angle) * distance;
    const fullDn = Math.cos(angle) * distance;
    const fullX = x + fullDx;
    const fullN = north + fullDn;
    const fullFloor = moveFloor(x, north, fullX, fullN, floor);
    if (fullFloor !== undefined) {
      return finalizeQuantizedStep(x, north, floor, fullX, fullN, fullFloor, distance);
    }

    // Clamp to contact point along desired direction
    clampContact(x, north, fullDx, fullDn, floor, distance);
    const contactT = clampBestT;
    const contactFloor = clampBestFloor;
    const failT = clampFailT;
    const curX = x + fullDx * contactT;
    const curN = north + fullDn * contactT;
    const remScale = 1 - contactT;
    const remDx = fullDx * remScale;
    const remDn = fullDn * remScale;
    let slideNx = 0;
    let slideNn = 0;

    if (remScale > 1e-9) {
      const failX = x + fullDx * failT;
      const failN = north + fullDn * failT;
      let hasNormal = extractBlockingNormal(curX, curN, contactFloor, failX, failN);
      if (!hasNormal || blockNormalX * remDx + blockNormalN * remDn >= -1e-9) {
        if (failT < 1) {
          hasNormal = extractBlockingNormal(curX, curN, contactFloor, fullX, fullN);
        }
      }

      if (hasNormal) {
        const nx1 = blockNormalX;
        const nn1 = blockNormalN;
        slideNx = nx1;
        slideNn = nn1;
        const dot1 = remDx * nx1 + remDn * nn1;
        if (dot1 < 0) {
          const tx = remDx - dot1 * nx1;
          const tn = remDn - dot1 * nn1;
          const tLenSq = tx * tx + tn * tn;
          if (tLenSq > 1e-12) {
            const candX = curX + tx;
            const candN = curN + tn;
            const candDist = Math.hypot(candX - x, candN - north);
            if (candDist <= distance + 1e-9) {
              const slideFloor = moveFloor(x, north, candX, candN, floor);
              if (slideFloor !== undefined) {
                const finalized = finalizeQuantizedStep(
                  x,
                  north,
                  floor,
                  candX,
                  candN,
                  slideFloor,
                  distance,
                  nx1,
                  nn1,
                );
                if (finalized) return finalized;
              }
            }

            // Secondary projection when first tangent hits a second constraint at a corner
            if (extractBlockingNormal(curX, curN, contactFloor, candX, candN)) {
              const nx2 = blockNormalX;
              const nn2 = blockNormalN;
              const normalDot = nx1 * nx2 + nn1 * nn2;
              if (normalDot < 0.999) {
                const dot2 = tx * nx2 + tn * nn2;
                let hasValidTx2 = false;
                let tx2 = 0;
                let tn2 = 0;
                if (dot2 < 0) {
                  tx2 = tx - dot2 * nx2;
                  tn2 = tn - dot2 * nn2;
                  if (
                    tx2 * nx1 + tn2 * nn1 >= -1e-6 &&
                    tx2 * tx2 + tn2 * tn2 > SECONDARY_TANGENT_EPS_SQ
                  ) {
                    hasValidTx2 = true;
                    const candX2 = curX + tx2;
                    const candN2 = curN + tn2;
                    const candDist2 = Math.hypot(candX2 - x, candN2 - north);
                    if (candDist2 <= distance + 1e-9) {
                      const f2 = moveFloor(x, north, candX2, candN2, floor);
                      if (f2 !== undefined) {
                        const finalized = finalizeQuantizedStep(
                          x,
                          north,
                          floor,
                          candX2,
                          candN2,
                          f2,
                          distance,
                          nx2,
                          nn2,
                        );
                        if (finalized && finalized.moved > MIN_SLIDE_MOVED) return finalized;
                      }
                    }
                  }
                }
                if (hasValidTx2) {
                  const standoff2 = tryStandoffStep(
                    x,
                    north,
                    floor,
                    curX,
                    curN,
                    tx2,
                    tn2,
                    nx2,
                    nn2,
                    fullDx,
                    fullDn,
                    distance,
                  );
                  if (standoff2) return standoff2;
                }
                const standoff1 = tryStandoffStep(
                  x,
                  north,
                  floor,
                  curX,
                  curN,
                  tx,
                  tn,
                  nx1,
                  nn1,
                  fullDx,
                  fullDn,
                  distance,
                );
                if (standoff1) return standoff1;
                if (normalDot > -0.99) {
                  const cnx = nx1 + nx2;
                  const cnn = nn1 + nn2;
                  const cLen = Math.hypot(cnx, cnn);
                  if (cLen > 1e-9) {
                    const standoffBoth = tryStandoffStep(
                      x,
                      north,
                      floor,
                      curX,
                      curN,
                      tx,
                      tn,
                      cnx / cLen,
                      cnn / cLen,
                      fullDx,
                      fullDn,
                      distance,
                    );
                    if (standoffBoth) return standoffBoth;
                  }
                }
              } else {
                // Same constraint grazed due to quantization/FP drift or diverging curb: nudge outward
                const standoffSame = tryStandoffStep(
                  x,
                  north,
                  floor,
                  curX,
                  curN,
                  tx,
                  tn,
                  nx1,
                  nn1,
                  fullDx,
                  fullDn,
                  distance,
                );
                if (standoffSame) return standoffSame;
              }
            }

            // Scaled tangent retry (binary search along tangent validated from original start)
            clampTangentFromStart(x, north, floor, curX, curN, tx, tn);
            if (clampBestT > 0) {
              const retryX = curX + tx * clampBestT;
              const retryN = curN + tn * clampBestT;
              const retryDist = Math.hypot(retryX - x, retryN - north);
              if (retryDist <= distance + 1e-9) {
                const finalized = finalizeQuantizedStep(
                  x,
                  north,
                  floor,
                  retryX,
                  retryN,
                  clampBestFloor,
                  distance,
                  nx1,
                  nn1,
                );
                if (
                  finalized &&
                  (finalized.moved > MIN_SLIDE_MOVED || distance <= MIN_SLIDE_MOVED)
                ) {
                  return finalized;
                }
              }
            }

            // Bounded forward angular fallback when tangent clamping yields zero progress
            const invDist = 1 / distance;
            const sinA = fullDx * invDist;
            const cosA = fullDn * invDist;
            const preferSign = cosA * tx - sinA * tn >= 0 ? 1 : -1;
            const angularStep = tryForwardAngularProbe(
              x,
              north,
              floor,
              sinA,
              cosA,
              distance,
              preferSign,
              nx1,
              nn1,
            );
            if (angularStep) return angularStep;
          }
        }
      } else if (Math.abs(remDx) > AXIS_EPSILON && Math.abs(remDn) > AXIS_EPSILON) {
        // Fallback to world-axis slide if normal extraction could not identify a boundary
        const xFloor = moveFloor(x, north, curX + remDx, curN, floor);
        if (xFloor !== undefined) {
          const moved = Math.hypot(curX + remDx - x, curN - north);
          if (moved <= distance + 1e-9) {
            const finalized = finalizeQuantizedStep(
              x,
              north,
              floor,
              curX + remDx,
              curN,
              xFloor,
              distance,
            );
            if (finalized) return finalized;
          }
        }
        const nFloor = moveFloor(x, north, curX, curN + remDn, floor);
        if (nFloor !== undefined) {
          const moved = Math.hypot(curX - x, curN + remDn - north);
          if (moved <= distance + 1e-9) {
            const finalized = finalizeQuantizedStep(
              x,
              north,
              floor,
              curX,
              curN + remDn,
              nFloor,
              distance,
            );
            if (finalized) return finalized;
          }
        }
      }
    }

    if (contactT > 0) {
      return finalizeQuantizedStep(
        x,
        north,
        floor,
        curX,
        curN,
        contactFloor,
        distance,
        slideNx,
        slideNn,
      );
    }
    return null;
  }

  function allTransitPlatforms() {
    return collectTransitPlatforms(district?.transit);
  }

  function isCameraBlocked(x, north, y, radius = 0.24) {
    ensureSpatialIndex();
    if (cameraLosStats) cameraLosStats.blockedChecks += 1;
    const activeCell = cellAt(x, north);
    if (activeCell < 0 || !cellHasObstacle[activeCell]) return false;
    const rSq = radius * radius;
    const yLow = y - radius;
    const yHigh = y + radius;
    const low = Math.max(minH, levelAt(yLow - STEP_HEIGHT));
    const high = Math.min(maxH, levelAt(yHigh));
    const levelBase = activeCell * levelCount;
    for (let h = low; h <= high; h++) {
      const bucket = levelToBucket[levelBase + h - minH];
      if (
        bucket >= 0 &&
        bucketHasObstacle[bucket] &&
        levelBlocksCylinder(bucket, x, north, yLow, yHigh, radius, rSq)
      ) {
        return true;
      }
    }
    return false;
  }

  function bucketOverlapsAabb(bucket, minX, maxX, minN, maxN, minY, maxY) {
    const boxStart = levelBoxOffsets[bucket];
    const boxEnd = levelBoxOffsets[bucket + 1];
    for (let i = boxStart; i < boxEnd; i++) {
      const box = boxes[levelBoxItems[i]];
      if (
        box[5] > minY &&
        box[4] < maxY &&
        box[1] > minX &&
        box[0] < maxX &&
        box[3] > minN &&
        box[2] < maxN
      ) {
        return true;
      }
    }
    const obbStart = levelObbOffsets[bucket];
    const obbEnd = levelObbOffsets[bucket + 1];
    for (let i = obbStart; i < obbEnd; i++) {
      const obb = obbs[levelObbItems[i]];
      if (obb[7] <= minY || obb[6] >= maxY) continue;
      const ex = Math.abs(obb[4]) * obb[2] + Math.abs(obb[5]) * obb[3];
      const en = Math.abs(obb[5]) * obb[2] + Math.abs(obb[4]) * obb[3];
      if (obb[0] + ex > minX && obb[0] - ex < maxX && obb[1] + en > minN && obb[1] - en < maxN) {
        return true;
      }
    }
    const circleStart = levelCircleOffsets[bucket];
    const circleEnd = levelCircleOffsets[bucket + 1];
    for (let i = circleStart; i < circleEnd; i++) {
      const circle = circles[levelCircleItems[i]];
      if (circle[4] <= minY || circle[3] >= maxY) continue;
      const r = circle[2];
      if (
        circle[0] + r > minX &&
        circle[0] - r < maxX &&
        circle[1] + r > minN &&
        circle[1] - r < maxN
      ) {
        return true;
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
    ensureSpatialIndex();
    if (gridWidth === 0 || gridHeight === 0) return 1;

    const segMinY = Math.min(y0, y1) - radius - STEP_HEIGHT;
    const segMaxY = Math.max(y0, y1) + radius;
    if (levelAt(segMaxY) < minH || levelAt(segMinY) > maxH) return 1;

    const minX = minCx * CELL_SIZE;
    const maxX = (minCx + gridWidth) * CELL_SIZE;
    const minN = minCn * CELL_SIZE;
    const maxN = (minCn + gridHeight) * CELL_SIZE;

    let tMin = 0;
    let tMax = 1;
    if (Math.abs(dx) < 1e-12) {
      if (x0 < minX || x0 >= maxX) return 1;
    } else {
      const tx0 = (minX - x0) / dx;
      const tx1 = (maxX - x0) / dx;
      const enterX = Math.min(tx0, tx1);
      const exitX = Math.max(tx0, tx1);
      if (enterX > tMin) tMin = enterX;
      if (exitX < tMax) tMax = exitX;
      if (tMin > tMax) return 1;
    }
    if (Math.abs(dn) < 1e-12) {
      if (n0 < minN || n0 >= maxN) return 1;
    } else {
      const tn0 = (minN - n0) / dn;
      const tn1 = (maxN - n0) / dn;
      const enterN = Math.min(tn0, tn1);
      const exitN = Math.max(tn0, tn1);
      if (enterN > tMin) tMin = enterN;
      if (exitN < tMax) tMax = exitN;
      if (tMin > tMax) return 1;
    }

    const steps = Math.max(1, Math.ceil(dist / 0.12));
    const sx = x0 + dx * tMin;
    const sn = n0 + dn * tMin;
    let cx = Math.floor(sx / CELL_SIZE) - minCx;
    let cn = Math.floor(sn / CELL_SIZE) - minCn;
    if (cx < 0) cx = 0;
    else if (cx >= gridWidth) cx = gridWidth - 1;
    if (cn < 0) cn = 0;
    else if (cn >= gridHeight) cn = gridHeight - 1;

    const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
    const stepN = dn > 0 ? 1 : dn < 0 ? -1 : 0;
    const tDeltaX = stepX !== 0 ? Math.abs(CELL_SIZE / dx) : Infinity;
    const tDeltaN = stepN !== 0 ? Math.abs(CELL_SIZE / dn) : Infinity;
    let tMaxX =
      stepX > 0
        ? ((cx + minCx + 1) * CELL_SIZE - x0) / dx
        : stepX < 0
          ? ((cx + minCx) * CELL_SIZE - x0) / dx
          : Infinity;
    let tMaxN =
      stepN > 0
        ? ((cn + minCn + 1) * CELL_SIZE - n0) / dn
        : stepN < 0
          ? ((cn + minCn) * CELL_SIZE - n0) / dn
          : Infinity;

    let tCur = tMin;
    let lastTestedI = 0;
    while (cx >= 0 && cx < gridWidth && cn >= 0 && cn < gridHeight && tCur <= tMax) {
      const tNext = Math.min(tMax, tMaxX, tMaxN);
      if (cameraLosStats) cameraLosStats.cellsVisited += 1;
      const activeCell = cellToActive[cx + cn * gridWidth];
      const iStart = Math.max(lastTestedI + 1, Math.floor(tCur * steps));
      const iEnd = Math.min(steps, Math.ceil(tNext * steps));
      let hasObstacleInSpan = false;
      if (activeCell >= 0 && cellHasObstacle[activeCell] && iStart <= iEnd) {
        const tA = iStart / steps;
        const tB = iEnd / steps;
        const xA = x0 + dx * tA;
        const xB = x0 + dx * tB;
        const nA = n0 + dn * tA;
        const nB = n0 + dn * tB;
        const yA = y0 + dy * tA;
        const yB = y0 + dy * tB;
        const spanMinX = Math.min(xA, xB) - radius;
        const spanMaxX = Math.max(xA, xB) + radius;
        const spanMinN = Math.min(nA, nB) - radius;
        const spanMaxN = Math.max(nA, nB) + radius;
        const spanMinY = Math.min(yA, yB) - radius;
        const spanMaxY = Math.max(yA, yB) + radius;
        const low = Math.max(minH, levelAt(spanMinY - STEP_HEIGHT));
        const high = Math.min(maxH, levelAt(spanMaxY));
        const levelBase = activeCell * levelCount - minH;
        for (let h = low; h <= high; h++) {
          const bucket = levelToBucket[levelBase + h];
          if (
            bucket >= 0 &&
            bucketHasObstacle[bucket] &&
            bucketOverlapsAabb(bucket, spanMinX, spanMaxX, spanMinN, spanMaxN, spanMinY, spanMaxY)
          ) {
            hasObstacleInSpan = true;
            break;
          }
        }
      }
      if (!hasObstacleInSpan) {
        if (cameraLosStats) cameraLosStats.cellsSkipped += 1;
      } else {
        for (let i = iStart; i <= iEnd; i++) {
          const t = i / steps;
          if (isCameraBlocked(x0 + dx * t, n0 + dn * t, y0 + dy * t, radius)) {
            return Math.max(0, (i - 1) / steps);
          }
        }
        lastTestedI = iEnd;
      }
      if (tNext >= tMax) break;
      tCur = tNext;
      if (tMaxX <= tMaxN) {
        tMaxX += tDeltaX;
        cx += stepX;
      } else {
        tMaxN += tDeltaN;
        cn += stepN;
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
            hasFooting(x, north, candidateFloor, surfaceDescs[id], foundActiveCell)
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
            hasFooting(cx, cn, candidateFloor, surfaceDescs[id], foundActiveCell)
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

  function getFloorBounds() {
    if (!indexed || maxH < minH) {
      return {
        minH: 0,
        maxH: -1,
        minFloor: Infinity,
        maxFloor: -Infinity,
      };
    }
    return {
      minH,
      maxH,
      minFloor: minH * LEVEL_SIZE,
      maxFloor: (maxH + 1) * LEVEL_SIZE,
    };
  }

  return {
    setDistrict,
    getDistrictVersion: () => districtVersion,
    getFloorBounds,
    isIndexed: () => indexed,
    regionAt,
    floorAt,
    surfaceNormalAt,
    canStand,
    moveFloor,
    resolveSlidingStep: resolveStep,
    clipCameraSegment,
    findStandableOffset,
    allTransitPlatforms,
  };
}

const MAX_SLIDE_SUBSTEP = 0.04;
const MAX_SLIDE_SUBSTEPS = 32;
const CONTACT_CLAMP_ITERS = 6;
const CONTACT_STANDOFF = 0.0018;
const MIN_SLIDE_MOVED = 1e-4;
const SECONDARY_TANGENT_EPS_SQ = 1e-6;
const STANDOFF_DISTANCES = [CONTACT_STANDOFF, 0.005, 0.012, 0.025];
const ANGULAR_PROBE_DEGREES = [12, 24, 36, 48, 60, 72, 80];
const ANGULAR_PROBE_COS = ANGULAR_PROBE_DEGREES.map((d) => Math.cos((d * Math.PI) / 180));
const ANGULAR_PROBE_SIN = ANGULAR_PROBE_DEGREES.map((d) => Math.sin((d * Math.PI) / 180));
const AXIS_EPSILON = 1e-12;

function clampSlideContact(x, north, dx, dn, floor, moveFloor) {
  let lo = 0;
  let hi = 1;
  let bestT = 0;
  let bestFloor = floor;
  for (let i = 0; i < CONTACT_CLAMP_ITERS; i++) {
    const mid = (lo + hi) * 0.5;
    const nextFloor = moveFloor(x, north, x + dx * mid, north + dn * mid, floor);
    if (nextFloor !== undefined) {
      lo = mid;
      bestT = mid;
      bestFloor = nextFloor;
    } else {
      hi = mid;
    }
  }
  return bestT > 0 ? { t: bestT, floor: bestFloor } : null;
}

export function resolveSlidingStep(x, north, floor, angle, distance, moveFloor) {
  if (!Number.isFinite(distance) || distance <= 0 || !Number.isFinite(angle)) return null;
  const sinA = Math.sin(angle);
  const cosA = Math.cos(angle);
  const subSteps = Math.min(
    MAX_SLIDE_SUBSTEPS,
    Math.max(1, Math.ceil(distance / MAX_SLIDE_SUBSTEP)),
  );
  const subDist = distance / subSteps;
  const dx = sinA * subDist;
  const dn = cosA * subDist;
  const hasBothAxes = Math.abs(dx) > AXIS_EPSILON && Math.abs(dn) > AXIS_EPSILON;

  let curX = x;
  let curN = north;
  let curFloor = floor;
  let totalMoved = 0;

  for (let s = 0; s < subSteps; s++) {
    const fullFloor = moveFloor(curX, curN, curX + dx, curN + dn, curFloor);
    if (fullFloor !== undefined) {
      curX += dx;
      curN += dn;
      curFloor = fullFloor;
      totalMoved += subDist;
      continue;
    }

    let remScale = 1;
    let subMoved = 0;

    const clamped = clampSlideContact(curX, curN, dx, dn, curFloor, moveFloor);
    if (clamped) {
      curX += dx * clamped.t;
      curN += dn * clamped.t;
      curFloor = clamped.floor;
      subMoved += subDist * clamped.t;
      remScale = 1 - clamped.t;
    }

    if (hasBothAxes && remScale > 0) {
      const remDx = dx * remScale;
      const remDn = dn * remScale;
      const canProbeX = curX + remDx !== curX;
      const canProbeN = curN + remDn !== curN;
      let slideFloor = canProbeX ? moveFloor(curX, curN, curX + remDx, curN, curFloor) : undefined;
      if (slideFloor !== undefined) {
        curX += remDx;
        curFloor = slideFloor;
        subMoved += Math.abs(remDx);
      } else {
        slideFloor = canProbeN ? moveFloor(curX, curN, curX, curN + remDn, curFloor) : undefined;
        if (slideFloor !== undefined) {
          curN += remDn;
          curFloor = slideFloor;
          subMoved += Math.abs(remDn);
        } else {
          const clampedX = canProbeX
            ? clampSlideContact(curX, curN, remDx, 0, curFloor, moveFloor)
            : null;
          if (clampedX) {
            curX += remDx * clampedX.t;
            curFloor = clampedX.floor;
            subMoved += Math.abs(remDx) * clampedX.t;
          } else {
            const clampedN = canProbeN
              ? clampSlideContact(curX, curN, 0, remDn, curFloor, moveFloor)
              : null;
            if (clampedN) {
              curN += remDn * clampedN.t;
              curFloor = clampedN.floor;
              subMoved += Math.abs(remDn) * clampedN.t;
            }
          }
        }
      }
    }

    totalMoved += subMoved;
    if (subMoved === 0) break;
  }

  if (totalMoved === 0) return null;
  return {
    x: curX,
    north: curN,
    floor: curFloor,
    moved: totalMoved,
  };
}

const NAV_BINARY_MAGIC = 0x31564e43; // 'CNV1' little-endian
const NAV_BINARY_HEADER_BYTES = 24;
const WALK_AXES = [null, 'y', 'x'];

function createVarintReader(bytes, startOffset) {
  let offset = startOffset;
  return () => {
    let shift = 0;
    let value = 0;
    while (offset < bytes.length) {
      const byte = bytes[offset++];
      value |= (byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) {
        return (value >>> 1) ^ -(value & 1);
      }
      shift += 7;
    }
    throw new Error('Unexpected end of binary navigation table');
  };
}

function readVarintTable(readInt, rowCount, scales) {
  const stride = scales.length;
  const out = new Array(rowCount);
  for (let r = 0; r < rowCount; r++) {
    const row = new Array(stride);
    for (let c = 0; c < stride; c++) {
      const n = readInt();
      const scale = scales[c];
      row[c] = scale === 1 ? n : n / scale;
    }
    out[r] = row;
  }
  return out;
}

function readVarintWalks(readInt, rowCount) {
  const out = new Array(rowCount);
  for (let r = 0; r < rowCount; r++) {
    const regionIdx = readInt();
    const x0 = readInt() / 100;
    const x1 = readInt() / 100;
    const n0 = readInt() / 100;
    const n1 = readInt() / 100;
    const floor0 = readInt() / 100;
    const axisFlag = readInt();
    if (axisFlag === 0) {
      out[r] = [regionIdx, x0, x1, n0, n1, floor0];
    } else {
      const floor1 = readInt() / 100;
      const axis = WALK_AXES[axisFlag];
      if (!axis) throw new Error(`Unknown binary walk axis flag: ${axisFlag}`);
      out[r] = [regionIdx, x0, x1, n0, n1, floor0, floor1, axis];
    }
  }
  return out;
}

function decodeDistrictNavBinary(navBinary) {
  const bytes =
    navBinary instanceof ArrayBuffer
      ? new Uint8Array(navBinary)
      : ArrayBuffer.isView(navBinary)
        ? new Uint8Array(navBinary.buffer, navBinary.byteOffset, navBinary.byteLength)
        : null;
  if (!bytes || bytes.byteLength < NAV_BINARY_HEADER_BYTES) {
    throw new Error('Invalid binary navigation table buffer');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0, true);
  if (magic !== NAV_BINARY_MAGIC) {
    throw new Error(`Unexpected binary navigation header magic: 0x${magic.toString(16)}`);
  }
  const walkCount = view.getUint32(4, true);
  const quadCount = view.getUint32(8, true);
  const boxCount = view.getUint32(12, true);
  const obbCount = view.getUint32(16, true);
  const circleCount = view.getUint32(20, true);

  const readInt = createVarintReader(bytes, NAV_BINARY_HEADER_BYTES);
  return {
    walks: readVarintWalks(readInt, walkCount),
    quads: readVarintTable(readInt, quadCount, QUAD_SCALES),
    boxes: readVarintTable(readInt, boxCount, BOX_SCALES),
    obbs: readVarintTable(readInt, obbCount, OBB_SCALES),
    circles: readVarintTable(readInt, circleCount, CIRCLE_SCALES),
  };
}

const QUAD_SCALES = [1, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100];
const BOX_SCALES = [100, 100, 100, 100, 100, 100];
const OBB_SCALES = [100, 100, 100, 100, 10_000, 10_000, 100, 100];
const CIRCLE_SCALES = [100, 100, 100, 100, 100];

export function expandDistrictNav(district, navBinary = null) {
  if (!district || typeof district !== 'object') return district;

  if (navBinary) {
    const tables = decodeDistrictNavBinary(navBinary);
    district.walks = tables.walks;
    district.quads = tables.quads;
    district.boxes = tables.boxes;
    district.obbs = tables.obbs;
    district.circles = tables.circles;
  }

  if (Array.isArray(district.benches) && Array.isArray(district.benchLabels)) {
    const labels = district.benchLabels;
    district.benches = district.benches.map((entry) => {
      if (!Array.isArray(entry)) return entry;
      const bench = {
        id: entry[0],
        name: entry[1],
        x: entry[2],
        north: entry[3],
        floor: entry[4],
        yaw: entry[5],
        label: typeof entry[6] === 'number' ? labels[entry[6]] : entry[6],
      };
      if (entry[7]) bench.runtime = true;
      return bench;
    });
  }

  const regions = district.regions;
  if (Array.isArray(regions)) {
    for (const list of [district.walks, district.quads]) {
      if (Array.isArray(list)) {
        for (const item of list) {
          if (typeof item[0] === 'number') item[0] = regions[item[0]];
        }
      }
    }
  }
  return district;
}
