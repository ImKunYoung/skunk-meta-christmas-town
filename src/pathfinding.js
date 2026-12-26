const DEFAULT_GRID_RESOLUTION = 0.5;
const DEFAULT_GRID_PADDING = 8;
const DEFAULT_MAX_EXPANSIONS = 2000;
const DEFAULT_TILE_CELLS = 8;
const DEFAULT_MAX_TILES = 256;

const FLOOR_LEVEL_SIZE = 2;
const FLOOR_MATCH_TOLERANCE = 0.35;
const UNCOMPUTED = Number.NEGATIVE_INFINITY;
const OCTILE_DIAG_DELTA = Math.SQRT2 - 1;
const HEURISTIC_TIE_BREAK = 1.001;

// 8-directional neighbor offsets: 4 cardinals first, then 4 diagonals.
const DIR_X = [1, -1, 0, 0, 1, 1, -1, -1];
const DIR_N = [0, 0, 1, -1, 1, -1, 1, -1];
const DIR_COST = [1, 1, 1, 1, Math.SQRT2, Math.SQRT2, Math.SQRT2, Math.SQRT2];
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
  if (
    (sx | sn) >= 0 &&
    sx < SMI_COORD_SPAN &&
    sn < SMI_COORD_SPAN &&
    sl >= 0 &&
    sl < SMI_LEVEL_SPAN
  ) {
    return (sl << 22) | (sn << 11) | sx;
  }
  const ux = tx + TILE_COORD_BIAS;
  const un = tn + TILE_COORD_BIAS;
  const ul = level + TILE_LEVEL_BIAS;
  if (
    ux >= 0 &&
    ux < TILE_COORD_SPAN &&
    un >= 0 &&
    un < TILE_COORD_SPAN &&
    ul >= 0 &&
    ul < TILE_LEVEL_SPAN
  ) {
    return -(ul * TILE_LEVEL_MULT + un * TILE_COORD_SPAN + ux) - 1;
  }
  return `${tx},${tn},${level}`;
}

function floorLevelOf(floor) {
  return Math.floor(floor / FLOOR_LEVEL_SIZE);
}

function octileDistance(gx, gn, goalGx, goalGn) {
  const dx = Math.abs(gx - goalGx);
  const dn = Math.abs(gn - goalGn);
  return (Math.max(dx, dn) + OCTILE_DIAG_DELTA * Math.min(dx, dn)) * HEURISTIC_TIE_BREAK;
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
 * Creates a lazy local 2D A* pathfinder backed by authoritative navigation queries
 * (`floorAt`, `canStand`, `moveFloor`) and a bounded LRU tile cache.
 */
export function createLocalPathfinder({
  floorAt,
  canStand,
  moveFloor,
  getDistrictVersion = null,
  resolution = DEFAULT_GRID_RESOLUTION,
  padding = DEFAULT_GRID_PADDING,
  maxExpansions = DEFAULT_MAX_EXPANSIONS,
  tileCells = DEFAULT_TILE_CELLS,
  maxTiles = DEFAULT_MAX_TILES,
} = {}) {
  if (typeof canStand !== 'function' || typeof moveFloor !== 'function') {
    throw new TypeError('createLocalPathfinder requires canStand and moveFloor functions');
  }

  const cellStep = Math.max(
    0.2,
    Number.isFinite(resolution) ? resolution : DEFAULT_GRID_RESOLUTION,
  );
  const invCellStep = 1 / cellStep;
  const padMeters = Math.max(1, Number.isFinite(padding) ? padding : DEFAULT_GRID_PADDING);
  const nodeBudget = Math.max(
    16,
    Math.floor(Number.isFinite(maxExpansions) ? maxExpansions : DEFAULT_MAX_EXPANSIONS),
  );
  const tileSize = Math.max(2, Math.floor(tileCells));
  const tileCapacity = Math.max(8, Math.floor(maxTiles));

  const tileCache = new Map();
  let accessTick = 0;
  let lastDistrictVersion = typeof getDistrictVersion === 'function' ? getDistrictVersion() : null;

  // Persistent A* scratch buffers reused across findPath calls.
  let scratchCapacity = 0;
  let gScore = new Float32Array(0);
  let cameFrom = new Int32Array(0);
  let nodeFloor = new Float32Array(0);
  let closedStamp = new Uint32Array(0);
  let gScoreStamp = new Uint32Array(0);
  let searchGen = 0;
  const open = createMinHeap();

  function ensureScratch(gridSize) {
    if (gridSize > scratchCapacity) {
      let nextCap = scratchCapacity > 0 ? scratchCapacity : 1024;
      while (nextCap < gridSize) {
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

  function syncDistrictVersion() {
    if (typeof getDistrictVersion !== 'function') return;
    const version = getDistrictVersion();
    if (version !== lastDistrictVersion) {
      tileCache.clear();
      accessTick = 0;
      lastDistrictVersion = version;
    }
  }

  function clearCache() {
    tileCache.clear();
    accessTick = 0;
    if (typeof getDistrictVersion === 'function') {
      lastDistrictVersion = getDistrictVersion();
    }
  }

  function getCacheStats() {
    syncDistrictVersion();
    return {
      tileCount: tileCache.size,
      maxTiles: tileCapacity,
      tileCells: tileSize,
      resolution: cellStep,
    };
  }

  function getOrCreateTile(tx, tn, level) {
    const key = packTileKey(tx, tn, level);
    const existing = tileCache.get(key);
    if (existing !== undefined) {
      accessTick += 1;
      existing.lastUsed = accessTick;
      return existing;
    }
    if (tileCache.size >= tileCapacity) {
      let oldestKey;
      let oldestTick = Infinity;
      for (const [entryKey, entryTile] of tileCache) {
        if (entryTile.lastUsed < oldestTick) {
          oldestTick = entryTile.lastUsed;
          oldestKey = entryKey;
        }
      }
      if (oldestKey !== undefined) {
        tileCache.delete(oldestKey);
      }
    }
    const cellCount = tileSize * tileSize;
    const floors = new Float32Array(cellCount);
    floors.fill(UNCOMPUTED);
    accessTick += 1;
    const tile = {
      floors,
      // Per-cell 8-bit masks caching verified moveFloor neighbor transitions.
      edgeChecked: new Uint8Array(cellCount),
      edgePassable: new Uint8Array(cellCount),
      lastUsed: accessTick,
    };
    tileCache.set(key, tile);
    return tile;
  }

  function getCachedTile(tx, tn, level) {
    return tileCache.get(packTileKey(tx, tn, level)) ?? null;
  }

  function sampleCellFloorWithHint(gx, gn, refFloor, hintTile, hintTx, hintTn, hintLevel) {
    const tx = Math.floor(gx / tileSize);
    const tn = Math.floor(gn / tileSize);
    const lx = gx - tx * tileSize;
    const ln = gn - tn * tileSize;
    const tile = tx === hintTx && tn === hintTn ? hintTile : getOrCreateTile(tx, tn, hintLevel);
    const slot = ln * tileSize + lx;
    const cached = tile.floors[slot];
    if (cached !== UNCOMPUTED) {
      return cached;
    }

    const wx = gx * cellStep;
    const wn = gn * cellStep;
    const h = typeof floorAt === 'function' ? floorAt(wx, wn, refFloor) : refFloor;
    const walkable = h !== undefined && Number.isFinite(h) && canStand(wx, wn, h);
    const value = walkable ? h : Number.NaN;
    tile.floors[slot] = value;
    return value;
  }

  /**
   * Returns the authoritative standable floor height at grid cell (gx, gn) near `refFloor`,
   * or `NaN` if the cell is blocked / unwalkable. Results are lazily cached per tile & level.
   */
  function sampleCellFloor(gx, gn, refFloor) {
    const tx = Math.floor(gx / tileSize);
    const tn = Math.floor(gn / tileSize);
    const lx = gx - tx * tileSize;
    const ln = gn - tn * tileSize;
    const level = floorLevelOf(refFloor);
    const tile = getOrCreateTile(tx, tn, level);
    const slot = ln * tileSize + lx;
    const cached = tile.floors[slot];
    if (cached !== UNCOMPUTED) {
      return cached;
    }

    const wx = gx * cellStep;
    const wn = gn * cellStep;
    const h = typeof floorAt === 'function' ? floorAt(wx, wn, refFloor) : refFloor;
    const walkable = h !== undefined && Number.isFinite(h) && canStand(wx, wn, h);
    const value = walkable ? h : Number.NaN;
    tile.floors[slot] = value;
    return value;
  }

  function isCachedBlocked(gx, gn, refFloor) {
    const tx = Math.floor(gx / tileSize);
    const tn = Math.floor(gn / tileSize);
    const tile = getCachedTile(tx, tn, floorLevelOf(refFloor));
    if (!tile) return false;
    const lx = gx - tx * tileSize;
    const ln = gn - tn * tileSize;
    const val = tile.floors[ln * tileSize + lx];
    return Number.isNaN(val);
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
    if ((curTile.edgeChecked[curSlot] & bit) !== 0) {
      return (curTile.edgePassable[curSlot] & bit) !== 0 ? approxNextFloor : undefined;
    }
    const nextFloor = moveFloor(
      curGx * cellStep,
      curGn * cellStep,
      nextGx * cellStep,
      nextGn * cellStep,
      curFloor,
    );
    curTile.edgeChecked[curSlot] |= bit;
    const passable = nextFloor !== undefined && Number.isFinite(nextFloor);
    if (passable) {
      curTile.edgePassable[curSlot] |= bit;
    }

    // Cache the symmetric reverse edge when both endpoints share the same floor level.
    const targetLevel = passable ? floorLevelOf(nextFloor) : floorLevelOf(approxNextFloor);
    if (targetLevel === curLevel) {
      const nextTx = Math.floor(nextGx / tileSize);
      const nextTn = Math.floor(nextGn / tileSize);
      const destTile =
        nextTx === curTx && nextTn === curTn ? curTile : getCachedTile(nextTx, nextTn, targetLevel);
      if (destTile !== null) {
        const destSlot = (nextGn - nextTn * tileSize) * tileSize + (nextGx - nextTx * tileSize);
        const revBit = 1 << OPPOSITE_DIR[dirIdx];
        destTile.edgeChecked[destSlot] |= revBit;
        if (passable) {
          destTile.edgePassable[destSlot] |= revBit;
        }
      }
    }

    return passable ? nextFloor : undefined;
  }

  function hasDirectLineOfSight(a, b) {
    const endFloor = moveFloor(a.x, a.north, b.x, b.north, a.floor);
    if (endFloor === undefined || !Number.isFinite(endFloor)) return null;
    if (Math.abs(endFloor - b.floor) > FLOOR_MATCH_TOLERANCE) return null;
    return endFloor;
  }

  /**
   * Cheap pre-filter against cached blocked cells along segment a -> b so string-pulling
   * avoids expensive moveFloor sweeps through obstacles already discovered by A*.
   */
  function segmentHitsCachedObstacle(a, b) {
    const dx = b.x - a.x;
    const dn = b.north - a.north;
    const dist = Math.hypot(dx, dn);
    const steps = Math.floor(dist * invCellStep);
    if (steps <= 1) return false;
    const refFloor = (a.floor + b.floor) * 0.5;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const gx = Math.round((a.x + dx * t) * invCellStep);
      const gn = Math.round((a.north + dn * t) * invCellStep);
      if (isCachedBlocked(gx, gn, refFloor)) return true;
    }
    return false;
  }

  function snapToWalkableCell(point, isGoal) {
    const baseGx = Math.round(point.x * invCellStep);
    const baseGn = Math.round(point.north * invCellStep);
    let best = null;
    let bestDistSq = Infinity;

    for (let dn = -1; dn <= 1; dn++) {
      for (let dx = -1; dx <= 1; dx++) {
        const gx = baseGx + dx;
        const gn = baseGn + dn;
        const cellFloor = sampleCellFloor(gx, gn, point.floor);
        if (Number.isNaN(cellFloor)) continue;
        const wx = gx * cellStep;
        const wn = gn * cellStep;
        const distSq = (wx - point.x) ** 2 + (wn - point.north) ** 2;
        if (distSq >= bestDistSq) continue;

        const linkedFloor = isGoal
          ? moveFloor(wx, wn, point.x, point.north, cellFloor)
          : moveFloor(point.x, point.north, wx, wn, point.floor);
        if (linkedFloor === undefined) continue;
        const expectedFloor = isGoal ? point.floor : cellFloor;
        if (Math.abs(linkedFloor - expectedFloor) > FLOOR_MATCH_TOLERANCE) continue;

        bestDistSq = distSq;
        best = {
          gx,
          gn,
          x: wx,
          north: wn,
          floor: isGoal ? cellFloor : linkedFloor,
        };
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

  function findPath(start, goal, options = {}) {
    if (
      !start ||
      !goal ||
      !Number.isFinite(start.x) ||
      !Number.isFinite(start.north) ||
      !Number.isFinite(start.floor) ||
      !Number.isFinite(goal.x) ||
      !Number.isFinite(goal.north) ||
      !Number.isFinite(goal.floor)
    ) {
      return null;
    }

    syncDistrictVersion();

    const distToGoal = Math.hypot(goal.x - start.x, goal.north - start.north);
    if (distToGoal <= 1e-4 && Math.abs(goal.floor - start.floor) <= FLOOR_MATCH_TOLERANCE) {
      return [{ x: goal.x, north: goal.north, floor: goal.floor }];
    }

    // Fast path: direct unobstructed line of sight needs no grid expansion and produces zero zigzag.
    const directFloor = hasDirectLineOfSight(start, goal);
    if (directFloor !== null) {
      return [{ x: goal.x, north: goal.north, floor: directFloor }];
    }

    // Reject targets that aren't standable at their clicked floor.
    if (!canStand(goal.x, goal.north, goal.floor)) {
      return null;
    }

    const startCell = snapToWalkableCell(start, false);
    const goalCell = snapToWalkableCell(goal, true);
    if (!startCell || !goalCell) return null;

    if (
      startCell.gx === goalCell.gx &&
      startCell.gn === goalCell.gn &&
      Math.abs(startCell.floor - goalCell.floor) <= FLOOR_MATCH_TOLERANCE
    ) {
      return smoothPath([
        { x: start.x, north: start.north, floor: start.floor },
        { x: startCell.x, north: startCell.north, floor: startCell.floor },
        { x: goal.x, north: goal.north, floor: goal.floor },
      ]);
    }

    const localPad = Number.isFinite(options.padding) ? Math.max(1, options.padding) : padMeters;
    const budget = Number.isFinite(options.maxExpansions)
      ? Math.max(16, Math.floor(options.maxExpansions))
      : nodeBudget;

    const minGx = Math.floor((Math.min(start.x, goal.x) - localPad) * invCellStep);
    const maxGx = Math.ceil((Math.max(start.x, goal.x) + localPad) * invCellStep);
    const minGn = Math.floor((Math.min(start.north, goal.north) - localPad) * invCellStep);
    const maxGn = Math.ceil((Math.max(start.north, goal.north) + localPad) * invCellStep);
    const gridWidth = maxGx - minGx + 1;
    const gridHeight = maxGn - minGn + 1;
    const gridSize = gridWidth * gridHeight;

    const gen = ensureScratch(gridSize);

    const startIdx = (startCell.gn - minGn) * gridWidth + (startCell.gx - minGx);
    const goalGx = goalCell.gx;
    const goalGn = goalCell.gn;
    const goalIdx = (goalGn - minGn) * gridWidth + (goalGx - minGx);

    open.reset();
    gScore[startIdx] = 0;
    gScoreStamp[startIdx] = gen;
    cameFrom[startIdx] = -1;
    nodeFloor[startIdx] = startCell.floor;
    open.push(startIdx, octileDistance(startCell.gx, startCell.gn, goalGx, goalGn));

    let expansions = 0;
    let foundIdx = -1;

    while (open.size > 0 && expansions < budget) {
      const curIdx = open.pop();
      if (closedStamp[curIdx] === gen) continue;
      closedStamp[curIdx] = gen;

      const curFloor = nodeFloor[curIdx];
      if (curIdx === goalIdx && Math.abs(curFloor - goalCell.floor) <= FLOOR_MATCH_TOLERANCE) {
        foundIdx = curIdx;
        break;
      }

      expansions += 1;
      const curG = gScore[curIdx];
      const curGn = ((curIdx / gridWidth) | 0) + minGn;
      const curGx = curIdx - (curGn - minGn) * gridWidth + minGx;

      // Hoist current cell tile lookup once per expanded node across all 8 neighbors.
      const curTx = Math.floor(curGx / tileSize);
      const curTn = Math.floor(curGn / tileSize);
      const curLevel = floorLevelOf(curFloor);
      const curTile = getOrCreateTile(curTx, curTn, curLevel);
      const curSlot = (curGn - curTn * tileSize) * tileSize + (curGx - curTx * tileSize);

      // Lazily track cardinal neighbor walkability (-1 unknown, 0 blocked, 1 walkable) for diagonal corner checks.
      let card0 = -1;
      let card1 = -1;
      let card2 = -1;
      let card3 = -1;

      for (let d = 0; d < 8; d++) {
        const dx = DIR_X[d];
        const dn = DIR_N[d];
        const ngx = curGx + dx;
        const ngn = curGn + dn;
        if (ngx < minGx || ngx > maxGx || ngn < minGn || ngn > maxGn) continue;

        const nextIdx = (ngn - minGn) * gridWidth + (ngx - minGx);
        if (closedStamp[nextIdx] === gen) continue;

        const tentativeG = curG + DIR_COST[d];
        if (gScoreStamp[nextIdx] === gen && tentativeG >= gScore[nextIdx]) continue;

        // Cheap cached walkability rejection before running moveFloor sweeps.
        const approxFloor = sampleCellFloorWithHint(
          ngx,
          ngn,
          curFloor,
          curTile,
          curTx,
          curTn,
          curLevel,
        );
        const isBlocked = Number.isNaN(approxFloor);
        if (d < 4) {
          const status = isBlocked ? 0 : 1;
          if (d === 0) card0 = status;
          else if (d === 1) card1 = status;
          else if (d === 2) card2 = status;
          else card3 = status;
        }
        if (isBlocked) continue;

        // Diagonal corner-cut prevention: both orthogonal adjacent cells must be walkable.
        if (d >= 4) {
          let xOk = dx > 0 ? card0 : card1;
          if (xOk === -1) {
            xOk = Number.isNaN(
              sampleCellFloorWithHint(curGx + dx, curGn, curFloor, curTile, curTx, curTn, curLevel),
            )
              ? 0
              : 1;
            if (dx > 0) card0 = xOk;
            else card1 = xOk;
          }
          if (xOk === 0) continue;

          let nOk = dn > 0 ? card2 : card3;
          if (nOk === -1) {
            nOk = Number.isNaN(
              sampleCellFloorWithHint(curGx, curGn + dn, curFloor, curTile, curTx, curTn, curLevel),
            )
              ? 0
              : 1;
            if (dn > 0) card2 = nOk;
            else card3 = nOk;
          }
          if (nOk === 0) continue;
        }

        const bit = 1 << d;
        let nextFloor;
        if ((curTile.edgeChecked[curSlot] & bit) !== 0) {
          if ((curTile.edgePassable[curSlot] & bit) === 0) continue;
          nextFloor = approxFloor;
        } else {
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
            approxFloor,
          );
          if (nextFloor === undefined) continue;
        }

        gScore[nextIdx] = tentativeG;
        gScoreStamp[nextIdx] = gen;
        cameFrom[nextIdx] = curIdx;
        nodeFloor[nextIdx] = nextFloor;
        open.push(nextIdx, tentativeG + octileDistance(ngx, ngn, goalGx, goalGn));
      }
    }

    if (foundIdx === -1) return null;

    // Reconstruct raw path from start to goal.
    const reversed = [];
    let cursor = foundIdx;
    while (cursor !== -1) {
      const gn = Math.floor(cursor / gridWidth) + minGn;
      const gx = cursor - (gn - minGn) * gridWidth + minGx;
      reversed.push({ x: gx * cellStep, north: gn * cellStep, floor: nodeFloor[cursor] });
      cursor = cameFrom[cursor];
    }
    reversed.reverse();

    const rawPoints = [{ x: start.x, north: start.north, floor: start.floor }];
    for (const pt of reversed) {
      const prev = rawPoints[rawPoints.length - 1];
      if (Math.hypot(pt.x - prev.x, pt.north - prev.north) > 1e-4) {
        rawPoints.push(pt);
      }
    }
    const tail = rawPoints[rawPoints.length - 1];
    if (Math.hypot(goal.x - tail.x, goal.north - tail.north) > 1e-4) {
      rawPoints.push({ x: goal.x, north: goal.north, floor: goal.floor });
    }

    return smoothPath(rawPoints);
  }

  return {
    findPath,
    clearCache,
    getCacheStats,
  };
}
