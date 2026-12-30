const { abs, ceil, floor: mathFloor, hypot, max, min, round, SQRT2 } = Math;
const { isFinite: isFin, isNaN: isNumNaN } = Number;

const DEFAULT_GRID_RESOLUTION = 0.5;
const DEFAULT_GRID_PADDING = 8;
const DEFAULT_MAX_EXPANSIONS = 2000;
const DEFAULT_CROSS_FLOOR_PADDING = 24;
const DEFAULT_CROSS_FLOOR_MAX_EXPANSIONS = 16000;
const DEFAULT_MAX_SEARCH_LAYERS = 40;
const MAX_DYNAMIC_SEARCH_LAYERS = 128;
const DYNAMIC_LAYER_MARGIN = 4;
const DEFAULT_TILE_CELLS = 8;
const DEFAULT_MAX_TILES = 2048;

const FLOOR_LEVEL_SIZE = 2;
const FLOOR_MATCH_TOLERANCE = 0.35;
const CROSS_LEVEL_STEP_TOLERANCE = 0.75;
// Navigation moveFloor allows at most SWEEP_RISE / SWEEP_SPACING = 0.14 / 0.16 = 0.875 m vertical
// per 1 m horizontal, so 1 / 0.875 (~1.1428) horizontal meters per vertical meter is admissible
// for district navigation; using 1.0 stays strictly admissible even on 45-degree synthetic ramps.
const VERTICAL_HEURISTIC_SCALE = 1;
const UNCOMPUTED = Number.NEGATIVE_INFINITY;
const OCTILE_DIAG_DELTA = SQRT2 - 1;
const HEURISTIC_TIE_BREAK = 1.001;

// 8-directional neighbor offsets: 4 cardinals first, then 4 diagonals.
const DIR_X = [1, -1, 0, 0, 1, 1, -1, -1];
const DIR_N = [0, 0, 1, -1, 1, -1, 1, -1];
const DIR_COST = [1, 1, 1, 1, SQRT2, SQRT2, SQRT2, SQRT2];
const OPPOSITE_DIR = [1, 0, 3, 2, 7, 6, 5, 4];

// Fast 30-bit V8 Smi tile key bounds: 11 bits tx + 11 bits tn + 8 bits level -> [0, 2^30 - 1].
const SMI_COORD_BIAS = 0x400; // 2^10 = 1,024
const SMI_COORD_SPAN = 0x800; // 2^11 = 2,048
const SMI_LEVEL_BIAS = 0x80; // 2^7 = 128
const SMI_LEVEL_SPAN = 0x100; // 2^8 = 256

// Extended lossless 53-bit tile key bounds: 20 bits tx + 20 bits tn + 13 bits level -> [-2^53 + 1, -1].
const TILE_COORD_BIAS = 0x80000; // 2^19 = 524,288
const TILE_COORD_SPAN = 0x100000; // 2^20 = 1,048,576
const TILE_LEVEL_BIAS = 0x1000; // 2^12 = 4,096
const TILE_LEVEL_SPAN = 0x2000; // 2^13 = 8,192
const TILE_LEVEL_MULT = TILE_COORD_SPAN * TILE_COORD_SPAN; // 2^40

function packTileKey(tx, tn, level) {
  const sx = tx + SMI_COORD_BIAS;
  const sn = tn + SMI_COORD_BIAS;
  const sl = level + SMI_LEVEL_BIAS;
  if ((sx | sn | sl) >= 0 && sx < SMI_COORD_SPAN && sn < SMI_COORD_SPAN && sl < SMI_LEVEL_SPAN) {
    return (sl << 22) | (sn << 11) | sx;
  }
  const ux = tx + TILE_COORD_BIAS;
  const un = tn + TILE_COORD_BIAS;
  const ul = level + TILE_LEVEL_BIAS;
  if ((ux | un | ul) >= 0 && ux < TILE_COORD_SPAN && un < TILE_COORD_SPAN && ul < TILE_LEVEL_SPAN) {
    return -(ul * TILE_LEVEL_MULT + un * TILE_COORD_SPAN + ux) - 1;
  }
  return `${tx},${tn},${level}`;
}

function floorLevelOf(floor) {
  return mathFloor(floor / FLOOR_LEVEL_SIZE);
}

function heuristic3D(gx, gn, floor, goalGx, goalGn, goalFloor, invCellStep) {
  const dx = abs(gx - goalGx);
  const dn = abs(gn - goalGn);
  const h2d = max(dx, dn) + OCTILE_DIAG_DELTA * min(dx, dn);
  const df = abs(floor - goalFloor);
  const hVert = df > FLOOR_MATCH_TOLERANCE ? df * VERTICAL_HEURISTIC_SCALE * invCellStep : 0;
  return max(h2d, hVert) * HEURISTIC_TIE_BREAK;
}

function isFinitePt(p) {
  return Boolean(p && isFin(p.x) && isFin(p.north) && isFin(p.floor));
}

function createMinHeap() {
  let capacity = 0;
  let keys = new Int32Array(0);
  let priorities = new Float64Array(0);
  let size = 0;

  function grow() {
    const nextCap = capacity > 0 ? capacity * 2 : 256;
    const nextKeys = new Int32Array(nextCap);
    const nextPriorities = new Float64Array(nextCap);
    if (size > 0) {
      nextKeys.set(keys.subarray(0, size));
      nextPriorities.set(priorities.subarray(0, size));
    }
    keys = nextKeys;
    priorities = nextPriorities;
    capacity = nextCap;
  }

  function reset() {
    size = 0;
  }

  function push(key, priority) {
    if (size >= capacity) {
      grow();
    }
    let i = size;
    size += 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (priorities[parent] <= priority) break;
      keys[i] = keys[parent];
      priorities[i] = priorities[parent];
      i = parent;
    }
    keys[i] = key;
    priorities[i] = priority;
  }

  function pop() {
    if (size === 0) return -1;
    const topKey = keys[0];
    size -= 1;
    if (size > 0) {
      const lastKey = keys[size];
      const lastPriority = priorities[size];
      let i = 0;
      const half = size >> 1;
      while (i < half) {
        let child = (i << 1) + 1;
        const right = child + 1;
        if (right < size && priorities[right] < priorities[child]) {
          child = right;
        }
        if (lastPriority <= priorities[child]) break;
        keys[i] = keys[child];
        priorities[i] = priorities[child];
        i = child;
      }
      keys[i] = lastKey;
      priorities[i] = lastPriority;
    }
    return topKey;
  }

  return {
    reset,
    push,
    pop,
    get size() {
      return size;
    },
  };
}

/**
 * Creates a lazy local 3D layer-slab A* pathfinder backed by authoritative navigation queries
 * (`floorAt`, `canStand`, `moveFloor`) and a bounded LRU tile cache.
 */
export function createLocalPathfinder({
  floorAt,
  canStand,
  moveFloor,
  getDistrictVersion = null,
  getFloorBounds = null,
  resolution = DEFAULT_GRID_RESOLUTION,
  padding = DEFAULT_GRID_PADDING,
  maxExpansions = DEFAULT_MAX_EXPANSIONS,
  crossFloorPadding = DEFAULT_CROSS_FLOOR_PADDING,
  crossFloorMaxExpansions = DEFAULT_CROSS_FLOOR_MAX_EXPANSIONS,
  maxSearchLayers = null,
  tileCells = DEFAULT_TILE_CELLS,
  maxTiles = DEFAULT_MAX_TILES,
} = {}) {
  if (typeof canStand !== 'function' || typeof moveFloor !== 'function') {
    throw new TypeError('createLocalPathfinder requires canStand and moveFloor functions');
  }

  const cellStep = max(0.2, isFin(resolution) ? resolution : DEFAULT_GRID_RESOLUTION);
  const invCellStep = 1 / cellStep;
  const padMeters = max(1, isFin(padding) ? padding : DEFAULT_GRID_PADDING);
  const nodeBudget = max(
    16,
    mathFloor(isFin(maxExpansions) ? maxExpansions : DEFAULT_MAX_EXPANSIONS),
  );
  const crossFloorPadMeters = max(
    padMeters,
    isFin(crossFloorPadding) ? crossFloorPadding : DEFAULT_CROSS_FLOOR_PADDING,
  );
  const crossFloorNodeBudget = max(
    nodeBudget,
    mathFloor(
      isFin(crossFloorMaxExpansions) ? crossFloorMaxExpansions : DEFAULT_CROSS_FLOOR_MAX_EXPANSIONS,
    ),
  );
  const hasExplicitMaxSearchLayers = isFin(maxSearchLayers);
  const defaultLayerLimit = max(
    1,
    mathFloor(hasExplicitMaxSearchLayers ? maxSearchLayers : DEFAULT_MAX_SEARCH_LAYERS),
  );
  const tileSize = max(2, mathFloor(tileCells));
  const tileCapacity = max(8, mathFloor(maxTiles));

  const tileCache = new Map();
  let lastDistrictVersion = typeof getDistrictVersion === 'function' ? getDistrictVersion() : null;

  // Persistent A* scratch buffers reused across findPath calls.
  let scratchCapacity = 0;
  let gScore = new Float32Array(0);
  let cameFrom = new Int32Array(0);
  let nodeFloor = new Float32Array(0);
  let closedStamp = new Uint32Array(0);
  let gScoreStamp = new Uint32Array(0);
  let layerLevels = new Int32Array(defaultLayerLimit);
  let searchGen = 0;
  let activeSearchToken = null;
  const open = createMinHeap();
  const card = new Int8Array(4);

  function ensureLayerTable(limit) {
    if (limit > layerLevels.length) {
      layerLevels = new Int32Array(limit);
    }
  }

  function beginSearchScratch(requiredSize) {
    if (requiredSize > scratchCapacity) {
      let nextCap = scratchCapacity > 0 ? scratchCapacity : 1024;
      while (nextCap < requiredSize) {
        nextCap *= 2;
      }
      gScore = new Float32Array(nextCap);
      cameFrom = new Int32Array(nextCap);
      nodeFloor = new Float32Array(nextCap);
      closedStamp = new Uint32Array(nextCap);
      gScoreStamp = new Uint32Array(nextCap);
      scratchCapacity = nextCap;
      searchGen = 0;
    }
    searchGen += 1;
    if (searchGen >= 0xffffffff) {
      closedStamp.fill(0);
      gScoreStamp.fill(0);
      searchGen = 1;
    }
    return searchGen;
  }

  function growScratchPreserve(requiredSize, usedSize) {
    if (requiredSize <= scratchCapacity) return;
    let nextCap = scratchCapacity > 0 ? scratchCapacity : 1024;
    while (nextCap < requiredSize) {
      nextCap *= 2;
    }
    const nextGScore = new Float32Array(nextCap);
    const nextCameFrom = new Int32Array(nextCap);
    const nextNodeFloor = new Float32Array(nextCap);
    const nextClosedStamp = new Uint32Array(nextCap);
    const nextGScoreStamp = new Uint32Array(nextCap);
    const copyLen = min(usedSize, scratchCapacity);
    if (copyLen > 0) {
      nextGScore.set(gScore.subarray(0, copyLen));
      nextCameFrom.set(cameFrom.subarray(0, copyLen));
      nextNodeFloor.set(nodeFloor.subarray(0, copyLen));
      nextClosedStamp.set(closedStamp.subarray(0, copyLen));
      nextGScoreStamp.set(gScoreStamp.subarray(0, copyLen));
    }
    gScore = nextGScore;
    cameFrom = nextCameFrom;
    nodeFloor = nextNodeFloor;
    closedStamp = nextClosedStamp;
    gScoreStamp = nextGScoreStamp;
    scratchCapacity = nextCap;
  }

  function syncDistrictVersion() {
    if (typeof getDistrictVersion !== 'function') return;
    const version = getDistrictVersion();
    if (version !== lastDistrictVersion) {
      tileCache.clear();
      activeSearchToken = null;
      lastDistrictVersion = version;
    }
  }

  function getCacheStats() {
    syncDistrictVersion();
    return {
      tileCount: tileCache.size,
      maxTiles: tileCapacity,
      resolution: cellStep,
    };
  }

  function getOrCreateTile(tx, tn, level) {
    const key = packTileKey(tx, tn, level);
    const existing = tileCache.get(key);
    if (existing !== undefined) {
      if (tileCache.size >= tileCapacity) {
        tileCache.delete(key);
        tileCache.set(key, existing);
      }
      return existing;
    }
    if (tileCache.size >= tileCapacity) {
      const oldestKey = tileCache.keys().next().value;
      if (oldestKey !== undefined) {
        tileCache.delete(oldestKey);
      }
    }
    const cellCount = tileSize * tileSize;
    const f = new Float32Array(cellCount);
    f.fill(UNCOMPUTED);
    const tile = {
      f,
      c: new Uint8Array(cellCount),
      p: new Uint8Array(cellCount),
    };
    tileCache.set(key, tile);
    return tile;
  }

  function getCachedTile(tx, tn, level) {
    return tileCache.get(packTileKey(tx, tn, level)) ?? null;
  }

  function sampleCellFloorWithHint(gx, gn, refFloor, hintTile, hintTx, hintTn, hintLevel) {
    const tx = mathFloor(gx / tileSize);
    const tn = mathFloor(gn / tileSize);
    const lx = gx - tx * tileSize;
    const ln = gn - tn * tileSize;
    const tile = tx === hintTx && tn === hintTn ? hintTile : getOrCreateTile(tx, tn, hintLevel);
    const slot = ln * tileSize + lx;
    const cached = tile.f[slot];
    if (cached !== UNCOMPUTED) {
      return cached;
    }

    const wx = gx * cellStep;
    const wn = gn * cellStep;
    const h = typeof floorAt === 'function' ? floorAt(wx, wn, refFloor) : refFloor;
    const value = h !== undefined && isFin(h) && canStand(wx, wn, h) ? h : Number.NaN;
    tile.f[slot] = value;
    return value;
  }

  function sampleCellFloor(gx, gn, refFloor) {
    return sampleCellFloorWithHint(
      gx,
      gn,
      refFloor,
      null,
      Number.NaN,
      Number.NaN,
      floorLevelOf(refFloor),
    );
  }

  function isCachedBlocked(gx, gn, refFloor) {
    const tx = mathFloor(gx / tileSize);
    const tn = mathFloor(gn / tileSize);
    const tile = getCachedTile(tx, tn, floorLevelOf(refFloor));
    if (!tile) return false;
    return isNumNaN(tile.f[(gn - tn * tileSize) * tileSize + (gx - tx * tileSize)]);
  }

  function canTraverseEdge(
    curTile,
    curSlot,
    curTx,
    curTn,
    curLevel,
    curGx,
    curGn,
    curFloor,
    dirIdx,
    nextGx,
    nextGn,
    approxNextFloor,
  ) {
    const bit = 1 << dirIdx;
    if ((curTile.c[curSlot] & bit) !== 0) {
      return (curTile.p[curSlot] & bit) !== 0 ? approxNextFloor : undefined;
    }
    const nextFloor = moveFloor(
      curGx * cellStep,
      curGn * cellStep,
      nextGx * cellStep,
      nextGn * cellStep,
      curFloor,
    );
    const passable = nextFloor !== undefined && isFin(nextFloor);
    const targetLevel = passable ? floorLevelOf(nextFloor) : floorLevelOf(approxNextFloor);

    // Only cache edges that stay within curLevel and match the cached neighbor surface height,
    // so cross-level transitions always resolve exact nextFloor via moveFloor.
    const sameLevelEdge =
      targetLevel === curLevel &&
      (!passable ||
        (!isNumNaN(approxNextFloor) && abs(nextFloor - approxNextFloor) <= FLOOR_MATCH_TOLERANCE));
    if (sameLevelEdge) {
      curTile.c[curSlot] |= bit;
      if (passable) {
        curTile.p[curSlot] |= bit;
      }

      // Cache the symmetric reverse edge when both endpoints share the same floor level.
      const nextTx = mathFloor(nextGx / tileSize);
      const nextTn = mathFloor(nextGn / tileSize);
      const destTile =
        nextTx === curTx && nextTn === curTn ? curTile : getCachedTile(nextTx, nextTn, targetLevel);
      if (destTile !== null) {
        const destSlot = (nextGn - nextTn * tileSize) * tileSize + (nextGx - nextTx * tileSize);
        const revBit = 1 << OPPOSITE_DIR[dirIdx];
        destTile.c[destSlot] |= revBit;
        if (passable) {
          destTile.p[destSlot] |= revBit;
        }
      }
    }

    return passable ? nextFloor : undefined;
  }

  function hasDirectLineOfSight(a, b) {
    const endFloor = moveFloor(a.x, a.north, b.x, b.north, a.floor);
    if (endFloor === undefined || !isFin(endFloor)) return null;
    if (abs(endFloor - b.floor) > FLOOR_MATCH_TOLERANCE) return null;
    return endFloor;
  }

  function segmentHitsCachedObstacle(a, b) {
    const dx = b.x - a.x;
    const dn = b.north - a.north;
    const df = b.floor - a.floor;
    const steps = mathFloor(hypot(dx, dn) * invCellStep);
    if (steps <= 1) return false;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      if (
        isCachedBlocked(
          round((a.x + dx * t) * invCellStep),
          round((a.north + dn * t) * invCellStep),
          a.floor + df * t,
        )
      ) {
        return true;
      }
    }
    return false;
  }

  function snapToWalkableCell(point, isGoal) {
    const baseGx = round(point.x * invCellStep);
    const baseGn = round(point.north * invCellStep);
    let best = null;
    let bestDistSq = Infinity;

    for (let dn = -1; dn <= 1; dn++) {
      for (let dx = -1; dx <= 1; dx++) {
        const gx = baseGx + dx;
        const gn = baseGn + dn;
        const cellFloor = sampleCellFloor(gx, gn, point.floor);
        if (isNumNaN(cellFloor)) continue;
        const wx = gx * cellStep;
        const wn = gn * cellStep;
        const distSq = (wx - point.x) ** 2 + (wn - point.north) ** 2;
        if (distSq >= bestDistSq) continue;

        const linkedFloor = isGoal
          ? moveFloor(wx, wn, point.x, point.north, cellFloor)
          : moveFloor(point.x, point.north, wx, wn, point.floor);
        if (linkedFloor === undefined) continue;
        if (abs(linkedFloor - (isGoal ? point.floor : cellFloor)) > FLOOR_MATCH_TOLERANCE) continue;

        bestDistSq = distSq;
        best = [gx, gn, wx, wn, isGoal ? cellFloor : linkedFloor];
        if (dx === 0 && dn === 0) return best;
      }
    }

    return best;
  }

  function smoothPath(rawPoints) {
    if (rawPoints.length <= 2) {
      return rawPoints.length === 2 ? [rawPoints[1]] : [];
    }
    const waypoints = [];
    let anchorIdx = 0;
    const lastIdx = rawPoints.length - 1;

    while (anchorIdx < lastIdx) {
      const anchor = rawPoints[anchorIdx];
      let nextIdx = anchorIdx + 1;
      let nextFloor = rawPoints[nextIdx].floor;

      // Greedily find the farthest visible waypoint along the raw path, skipping
      // segments that intersect cached blocked cells before running authoritative moveFloor.
      for (let j = lastIdx; j > anchorIdx + 1; j--) {
        if (segmentHitsCachedObstacle(anchor, rawPoints[j])) continue;
        const losFloor = hasDirectLineOfSight(anchor, rawPoints[j]);
        if (losFloor !== null) {
          nextIdx = j;
          nextFloor = losFloor;
          break;
        }
      }

      const chosen = rawPoints[nextIdx];
      waypoints.push({
        x: chosen.x,
        north: chosen.north,
        floor: nextFloor,
      });
      anchorIdx = nextIdx;
    }

    return waypoints;
  }

  function createPathSearch(start, goal, options = {}) {
    const token = {};
    const skipDirectCheck = Boolean(options.skipDirectCheck);
    const isCrossFloor =
      isFinitePt(start) &&
      isFinitePt(goal) &&
      abs(goal.floor - start.floor) > FLOOR_MATCH_TOLERANCE;
    const effectiveCrossPad = isFin(options.crossFloorPadding)
      ? max(padMeters, options.crossFloorPadding)
      : crossFloorPadMeters;
    const effectiveCrossBudget = isFin(options.crossFloorMaxExpansions)
      ? max(nodeBudget, mathFloor(options.crossFloorMaxExpansions))
      : crossFloorNodeBudget;
    const localPad = isFin(options.padding)
      ? max(1, options.padding)
      : isCrossFloor
        ? effectiveCrossPad
        : padMeters;
    const budget = isFin(options.maxExpansions)
      ? max(16, mathFloor(options.maxExpansions))
      : isCrossFloor
        ? effectiveCrossBudget
        : nodeBudget;
    let layerLimit;
    if (isFin(options.maxSearchLayers)) {
      layerLimit = max(1, mathFloor(options.maxSearchLayers));
    } else if (hasExplicitMaxSearchLayers) {
      layerLimit = defaultLayerLimit;
    } else {
      let dynamicLimit = defaultLayerLimit;
      if (isFinitePt(start) && isFinitePt(goal)) {
        const startGoalSpan =
          abs(floorLevelOf(goal.floor) - floorLevelOf(start.floor)) + 1 + DYNAMIC_LAYER_MARGIN;
        dynamicLimit = max(dynamicLimit, startGoalSpan);
      }
      if (typeof getFloorBounds === 'function') {
        const bounds = getFloorBounds();
        if (bounds && isFin(bounds.minH) && isFin(bounds.maxH) && bounds.maxH >= bounds.minH) {
          const boundsSpan = bounds.maxH - bounds.minH + 1 + DYNAMIC_LAYER_MARGIN;
          dynamicLimit = max(dynamicLimit, boundsSpan);
        }
      }
      layerLimit = min(MAX_DYNAMIC_SEARCH_LAYERS, max(1, mathFloor(dynamicLimit)));
    }

    let initialized = false;
    let done = false;
    let result = null;
    let gen = 0;
    let minGx = 0;
    let maxGx = 0;
    let minGn = 0;
    let maxGn = 0;
    let gridWidth = 0;
    let grid2D = 0;
    let activeLayerCount = 0;
    let goalGx = 0;
    let goalGn = 0;
    let goalCell2D = -1;
    let goalFloor = 0;
    let expansions = 0;
    let foundIdx = -1;

    function getOrAssignLayer(level) {
      for (let i = 0; i < activeLayerCount; i++) {
        if (layerLevels[i] === level) return i;
      }
      if (activeLayerCount >= layerLimit) return -1;
      const prevUsed = activeLayerCount * grid2D;
      const slot = activeLayerCount;
      layerLevels[slot] = level;
      activeLayerCount += 1;
      growScratchPreserve(activeLayerCount * grid2D, prevUsed);
      return slot;
    }

    function finish(path) {
      if (activeSearchToken === token) activeSearchToken = null;
      done = true;
      result = path;
      return { done: true, path };
    }

    function initSearch() {
      initialized = true;
      foundIdx = -1;
      if (!isFinitePt(start) || !isFinitePt(goal)) {
        finish(null);
        return;
      }

      if (
        hypot(goal.x - start.x, goal.north - start.north) <= 1e-4 &&
        abs(goal.floor - start.floor) <= FLOOR_MATCH_TOLERANCE
      ) {
        finish([{ x: goal.x, north: goal.north, floor: goal.floor }]);
        return;
      }

      if (!skipDirectCheck) {
        const directFloor = hasDirectLineOfSight(start, goal);
        if (directFloor !== null) {
          finish([{ x: goal.x, north: goal.north, floor: directFloor }]);
          return;
        }
      }

      if (!canStand(goal.x, goal.north, goal.floor)) {
        finish(null);
        return;
      }

      const sc = snapToWalkableCell(start, false);
      const gc = snapToWalkableCell(goal, true);
      if (!sc || !gc) {
        finish(null);
        return;
      }

      if (sc[0] === gc[0] && sc[1] === gc[1] && abs(sc[4] - gc[4]) <= FLOOR_MATCH_TOLERANCE) {
        finish(
          smoothPath([
            { x: start.x, north: start.north, floor: start.floor },
            { x: sc[2], north: sc[3], floor: sc[4] },
            { x: goal.x, north: goal.north, floor: goal.floor },
          ]),
        );
        return;
      }

      minGx = mathFloor((min(start.x, goal.x) - localPad) * invCellStep);
      maxGx = ceil((max(start.x, goal.x) + localPad) * invCellStep);
      minGn = mathFloor((min(start.north, goal.north) - localPad) * invCellStep);
      maxGn = ceil((max(start.north, goal.north) + localPad) * invCellStep);
      gridWidth = maxGx - minGx + 1;
      grid2D = gridWidth * (maxGn - minGn + 1);

      ensureLayerTable(layerLimit);
      activeLayerCount = 1;
      layerLevels[0] = floorLevelOf(sc[4]);
      gen = beginSearchScratch(grid2D);
      activeSearchToken = token;

      const startIdx = (sc[1] - minGn) * gridWidth + (sc[0] - minGx);
      [goalGx, goalGn, , , goalFloor] = gc;
      goalCell2D = (goalGn - minGn) * gridWidth + (goalGx - minGx);
      expansions = 0;

      open.reset();
      gScore[startIdx] = 0;
      gScoreStamp[startIdx] = gen;
      cameFrom[startIdx] = -1;
      nodeFloor[startIdx] = sc[4];
      open.push(startIdx, heuristic3D(sc[0], sc[1], sc[4], goalGx, goalGn, goalFloor, invCellStep));
    }

    function step(deadlineMs = Infinity) {
      if (done) return { done: true, path: result };

      const hasDeadline = isFin(deadlineMs);
      syncDistrictVersion();
      if (!initialized || activeSearchToken !== token) {
        initSearch();
        if (done) return { done: true, path: result };
        if (hasDeadline && performance.now() >= deadlineMs) return { done: false, path: null };
      }

      let stepExpansions = 0;
      if (foundIdx === -1) {
        while (open.size > 0 && expansions < budget) {
          if (
            hasDeadline &&
            stepExpansions > 0 &&
            (stepExpansions & 3) === 0 &&
            performance.now() >= deadlineMs
          ) {
            return { done: false, path: null };
          }

          const curIdx = open.pop();
          if (closedStamp[curIdx] === gen) continue;
          closedStamp[curIdx] = gen;

          const curFloor = nodeFloor[curIdx];
          const curLayerSlot = curIdx < grid2D ? 0 : (curIdx / grid2D) | 0;
          const curLayerBase = curLayerSlot * grid2D;
          const curCell2D = curIdx - curLayerBase;
          if (curCell2D === goalCell2D && abs(curFloor - goalFloor) <= FLOOR_MATCH_TOLERANCE) {
            foundIdx = curIdx;
            break;
          }

          expansions += 1;
          stepExpansions += 1;
          const curG = gScore[curIdx];
          const curGn = ((curCell2D / gridWidth) | 0) + minGn;
          const curGx = curCell2D - (curGn - minGn) * gridWidth + minGx;

          const curTx = mathFloor(curGx / tileSize);
          const curTn = mathFloor(curGn / tileSize);
          const curLevel = layerLevels[curLayerSlot];
          const curTile = getOrCreateTile(curTx, curTn, curLevel);
          const curSlot = (curGn - curTn * tileSize) * tileSize + (curGx - curTx * tileSize);
          const cachedCurFloor = curTile.f[curSlot];
          const canUseTileCache =
            cachedCurFloor === UNCOMPUTED ||
            (!isNumNaN(cachedCurFloor) && abs(cachedCurFloor - curFloor) <= FLOOR_MATCH_TOLERANCE);

          card.fill(-1);
          for (let d = 0; d < 8; d++) {
            const dx = DIR_X[d];
            const dn = DIR_N[d];
            const ngx = curGx + dx;
            const ngn = curGn + dn;
            if (ngx < minGx || ngx > maxGx || ngn < minGn || ngn > maxGn) continue;

            const nextCell2D = (ngn - minGn) * gridWidth + (ngx - minGx);
            const tentativeG = curG + DIR_COST[d];
            const bit = 1 << d;
            let nextFloor;

            if (canUseTileCache && (curTile.c[curSlot] & bit) !== 0) {
              if ((curTile.p[curSlot] & bit) === 0) continue;
              const sameIdx = curLayerBase + nextCell2D;
              if (closedStamp[sameIdx] === gen) continue;
              if (gScoreStamp[sameIdx] === gen && tentativeG >= gScore[sameIdx]) continue;

              const approxFloor = sampleCellFloorWithHint(
                ngx,
                ngn,
                curFloor,
                curTile,
                curTx,
                curTn,
                curLevel,
              );
              const isBlocked = isNumNaN(approxFloor);
              if (d < 4) card[d] = isBlocked ? 0 : 1;
              if (isBlocked) continue;

              if (d >= 4) {
                const xci = dx > 0 ? 0 : 1;
                if (card[xci] === -1) {
                  card[xci] = isNumNaN(
                    sampleCellFloorWithHint(
                      curGx + dx,
                      curGn,
                      curFloor,
                      curTile,
                      curTx,
                      curTn,
                      curLevel,
                    ),
                  )
                    ? 0
                    : 1;
                }
                if (card[xci] === 0) continue;

                const nci = dn > 0 ? 2 : 3;
                if (card[nci] === -1) {
                  card[nci] = isNumNaN(
                    sampleCellFloorWithHint(
                      curGx,
                      curGn + dn,
                      curFloor,
                      curTile,
                      curTx,
                      curTn,
                      curLevel,
                    ),
                  )
                    ? 0
                    : 1;
                }
                if (card[nci] === 0) continue;
              }

              nextFloor = approxFloor;
              gScore[sameIdx] = tentativeG;
              gScoreStamp[sameIdx] = gen;
              cameFrom[sameIdx] = curIdx;
              nodeFloor[sameIdx] = nextFloor;
              open.push(
                sameIdx,
                tentativeG +
                  heuristic3D(ngx, ngn, nextFloor, goalGx, goalGn, goalFloor, invCellStep),
              );
              continue;
            }

            if (canUseTileCache) {
              const approxFloor = sampleCellFloorWithHint(
                ngx,
                ngn,
                curFloor,
                curTile,
                curTx,
                curTn,
                curLevel,
              );
              const isBlocked = isNumNaN(approxFloor);
              if (d < 4) card[d] = isBlocked ? 0 : 1;

              // If the curLevel tile cached a blocked cell while curFloor is near the upper
              // edge of the 2m bucket, check whether stepping enters curLevel + 1 (e.g. stairs
              // rising above a ground-floor obstacle).
              let resolvedApprox = approxFloor;
              if (isBlocked) {
                if (
                  curFloor - curLevel * FLOOR_LEVEL_SIZE <
                  FLOOR_LEVEL_SIZE - CROSS_LEVEL_STEP_TOLERANCE
                ) {
                  continue;
                }
                resolvedApprox = sampleCellFloor(ngx, ngn, curFloor + CROSS_LEVEL_STEP_TOLERANCE);
                if (isNumNaN(resolvedApprox)) continue;
              }

              if (
                abs(resolvedApprox - curFloor) <= CROSS_LEVEL_STEP_TOLERANCE &&
                floorLevelOf(resolvedApprox) === curLevel
              ) {
                const sameIdx = curLayerBase + nextCell2D;
                if (closedStamp[sameIdx] === gen) continue;
                if (gScoreStamp[sameIdx] === gen && tentativeG >= gScore[sameIdx]) continue;
              }

              if (d >= 4) {
                const xci = dx > 0 ? 0 : 1;
                if (card[xci] === -1) {
                  card[xci] = isNumNaN(
                    sampleCellFloorWithHint(
                      curGx + dx,
                      curGn,
                      curFloor,
                      curTile,
                      curTx,
                      curTn,
                      curLevel,
                    ),
                  )
                    ? 0
                    : 1;
                }
                if (card[xci] === 0) continue;

                const nci = dn > 0 ? 2 : 3;
                if (card[nci] === -1) {
                  card[nci] = isNumNaN(
                    sampleCellFloorWithHint(
                      curGx,
                      curGn + dn,
                      curFloor,
                      curTile,
                      curTx,
                      curTn,
                      curLevel,
                    ),
                  )
                    ? 0
                    : 1;
                }
                if (card[nci] === 0) continue;
              }

              nextFloor = canTraverseEdge(
                curTile,
                curSlot,
                curTx,
                curTn,
                curLevel,
                curGx,
                curGn,
                curFloor,
                d,
                ngx,
                ngn,
                resolvedApprox,
              );
              if (nextFloor === undefined) continue;
            } else {
              // Overlapping surface in the same 2m bucket: bypass tile cache and query moveFloor.
              if (d >= 4) {
                const xStep = moveFloor(
                  curGx * cellStep,
                  curGn * cellStep,
                  (curGx + dx) * cellStep,
                  curGn * cellStep,
                  curFloor,
                );
                if (xStep === undefined || !isFin(xStep)) continue;
                const nStep = moveFloor(
                  curGx * cellStep,
                  curGn * cellStep,
                  curGx * cellStep,
                  (curGn + dn) * cellStep,
                  curFloor,
                );
                if (nStep === undefined || !isFin(nStep)) continue;
              }
              nextFloor = moveFloor(
                curGx * cellStep,
                curGn * cellStep,
                ngx * cellStep,
                ngn * cellStep,
                curFloor,
              );
              if (nextFloor === undefined || !isFin(nextFloor)) continue;
            }

            const nextLevel = floorLevelOf(nextFloor);
            const nextLayerSlot =
              nextLevel === curLevel ? curLayerSlot : getOrAssignLayer(nextLevel);
            if (nextLayerSlot < 0) continue;

            const nextIdx = nextLayerSlot * grid2D + nextCell2D;
            if (closedStamp[nextIdx] === gen) continue;
            if (gScoreStamp[nextIdx] === gen && tentativeG >= gScore[nextIdx]) continue;

            gScore[nextIdx] = tentativeG;
            gScoreStamp[nextIdx] = gen;
            cameFrom[nextIdx] = curIdx;
            nodeFloor[nextIdx] = nextFloor;
            open.push(
              nextIdx,
              tentativeG + heuristic3D(ngx, ngn, nextFloor, goalGx, goalGn, goalFloor, invCellStep),
            );
          }
        }

        if (foundIdx === -1) return finish(null);
        if (hasDeadline && performance.now() >= deadlineMs) return { done: false, path: null };
      }

      const reversed = [];
      for (let cursor = foundIdx; cursor !== -1; cursor = cameFrom[cursor]) {
        const cell2D = cursor < grid2D ? cursor : cursor % grid2D;
        const gn = ((cell2D / gridWidth) | 0) + minGn;
        reversed.push({
          x: (cell2D - (gn - minGn) * gridWidth + minGx) * cellStep,
          north: gn * cellStep,
          floor: nodeFloor[cursor],
        });
      }
      reversed.reverse();
      const rawPoints = [{ x: start.x, north: start.north, floor: start.floor }];
      for (const pt of reversed) {
        const prev = rawPoints[rawPoints.length - 1];
        if (
          hypot(pt.x - prev.x, pt.north - prev.north) > 1e-4 ||
          abs(pt.floor - prev.floor) > FLOOR_MATCH_TOLERANCE
        ) {
          rawPoints.push(pt);
        }
      }
      const tail = rawPoints[rawPoints.length - 1];
      if (
        hypot(goal.x - tail.x, goal.north - tail.north) > 1e-4 ||
        abs(goal.floor - tail.floor) > FLOOR_MATCH_TOLERANCE
      ) {
        rawPoints.push({ x: goal.x, north: goal.north, floor: goal.floor });
      }
      return finish(smoothPath(rawPoints));
    }

    return {
      step,
      cancel: () => {
        finish(null);
      },
      isDone: () => done,
    };
  }

  function findPath(start, goal, options = {}) {
    return createPathSearch(start, goal, options).step(Infinity).path;
  }

  return {
    findPath,
    createPathSearch,
    getCacheStats,
  };
}
