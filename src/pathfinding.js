export const DEFAULT_GRID_RESOLUTION = 0.5;
export const DEFAULT_GRID_PADDING = 8;
export const DEFAULT_MAX_EXPANSIONS = 2000;
export const DEFAULT_TILE_CELLS = 8;
export const DEFAULT_MAX_TILES = 256;

const FLOOR_LEVEL_SIZE = 2;
const FLOOR_MATCH_TOLERANCE = 0.35;
const UNCOMPUTED = Number.NEGATIVE_INFINITY;
const OCTILE_DIAG_DELTA = Math.SQRT2 - 1;
const HEURISTIC_TIE_BREAK = 1.001;

// 8-directional neighbor offsets: 4 cardinals first, then 4 diagonals.
const DIR_X = [1, -1, 0, 0, 1, 1, -1, -1];
const DIR_N = [0, 0, 1, -1, 1, -1, 1, -1];
const DIR_COST = [1, 1, 1, 1, Math.SQRT2, Math.SQRT2, Math.SQRT2, Math.SQRT2];

function floorLevelOf(floor) {
  return Math.floor(floor / FLOOR_LEVEL_SIZE);
}

function octileDistance(gx, gn, goalGx, goalGn) {
  const dx = Math.abs(gx - goalGx);
  const dn = Math.abs(gn - goalGn);
  return (Math.max(dx, dn) + OCTILE_DIAG_DELTA * Math.min(dx, dn)) * HEURISTIC_TIE_BREAK;
}

function createMinHeap() {
  const keys = [];
  const priorities = [];

  function push(key, priority) {
    let i = keys.length;
    keys.push(key);
    priorities.push(priority);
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
    const len = keys.length;
    if (len === 0) return -1;
    const topKey = keys[0];
    const lastKey = keys.pop();
    const lastPriority = priorities.pop();
    const newLen = len - 1;
    if (newLen > 0) {
      let i = 0;
      const half = newLen >> 1;
      while (i < half) {
        let child = (i << 1) + 1;
        const right = child + 1;
        if (right < newLen && priorities[right] < priorities[child]) {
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
    push,
    pop,
    get size() {
      return keys.length;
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
  let lastDistrictVersion = typeof getDistrictVersion === 'function' ? getDistrictVersion() : null;

  function syncDistrictVersion() {
    if (typeof getDistrictVersion !== 'function') return;
    const version = getDistrictVersion();
    if (version !== lastDistrictVersion) {
      tileCache.clear();
      lastDistrictVersion = version;
    }
  }

  function clearCache() {
    tileCache.clear();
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
    const key = `${tx},${tn},${level}`;
    const existing = tileCache.get(key);
    if (existing) {
      // Refresh LRU order.
      tileCache.delete(key);
      tileCache.set(key, existing);
      return existing;
    }
    if (tileCache.size >= tileCapacity) {
      const oldestKey = tileCache.keys().next().value;
      if (oldestKey !== undefined) tileCache.delete(oldestKey);
    }
    const cellCount = tileSize * tileSize;
    const floors = new Float32Array(cellCount);
    floors.fill(UNCOMPUTED);
    const tile = {
      floors,
      // Per-cell 8-bit masks caching verified moveFloor neighbor transitions.
      edgeChecked: new Uint8Array(cellCount),
      edgePassable: new Uint8Array(cellCount),
    };
    tileCache.set(key, tile);
    return tile;
  }

  function getCachedTile(tx, tn, level) {
    return tileCache.get(`${tx},${tn},${level}`) ?? null;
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

  function canTraverseEdge(curGx, curGn, curFloor, dirIdx, nextGx, nextGn, approxNextFloor) {
    const tx = Math.floor(curGx / tileSize);
    const tn = Math.floor(curGn / tileSize);
    const lx = curGx - tx * tileSize;
    const ln = curGn - tn * tileSize;
    const tile = getOrCreateTile(tx, tn, floorLevelOf(curFloor));
    const slot = ln * tileSize + lx;
    const bit = 1 << dirIdx;
    if ((tile.edgeChecked[slot] & bit) !== 0) {
      return (tile.edgePassable[slot] & bit) !== 0 ? approxNextFloor : undefined;
    }
    const nextFloor = moveFloor(
      curGx * cellStep,
      curGn * cellStep,
      nextGx * cellStep,
      nextGn * cellStep,
      curFloor,
    );
    tile.edgeChecked[slot] |= bit;
    if (nextFloor !== undefined && Number.isFinite(nextFloor)) {
      tile.edgePassable[slot] |= bit;
      return nextFloor;
    }
    return undefined;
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

    const gScore = new Float32Array(gridSize);
    gScore.fill(Infinity);
    const cameFrom = new Int32Array(gridSize);
    cameFrom.fill(-1);
    const nodeFloor = new Float32Array(gridSize);
    const closed = new Uint8Array(gridSize);

    const startIdx = (startCell.gn - minGn) * gridWidth + (startCell.gx - minGx);
    const goalGx = goalCell.gx;
    const goalGn = goalCell.gn;
    const goalIdx = (goalGn - minGn) * gridWidth + (goalGx - minGx);

    const open = createMinHeap();
    gScore[startIdx] = 0;
    nodeFloor[startIdx] = startCell.floor;
    open.push(startIdx, octileDistance(startCell.gx, startCell.gn, goalGx, goalGn));

    let expansions = 0;
    let foundIdx = -1;

    while (open.size > 0 && expansions < budget) {
      const curIdx = open.pop();
      if (closed[curIdx]) continue;
      closed[curIdx] = 1;

      const curFloor = nodeFloor[curIdx];
      if (curIdx === goalIdx && Math.abs(curFloor - goalCell.floor) <= FLOOR_MATCH_TOLERANCE) {
        foundIdx = curIdx;
        break;
      }

      expansions += 1;
      const curG = gScore[curIdx];
      const curGn = Math.floor(curIdx / gridWidth) + minGn;
      const curGx = curIdx - (curGn - minGn) * gridWidth + minGx;

      for (let d = 0; d < 8; d++) {
        const dx = DIR_X[d];
        const dn = DIR_N[d];
        const ngx = curGx + dx;
        const ngn = curGn + dn;
        if (ngx < minGx || ngx > maxGx || ngn < minGn || ngn > maxGn) continue;

        const nextIdx = (ngn - minGn) * gridWidth + (ngx - minGx);
        if (closed[nextIdx]) continue;

        const tentativeG = curG + DIR_COST[d];
        if (tentativeG >= gScore[nextIdx]) continue;

        // Cheap cached walkability rejection before running moveFloor sweeps.
        const approxFloor = sampleCellFloor(ngx, ngn, curFloor);
        if (Number.isNaN(approxFloor)) continue;

        // Diagonal corner-cut prevention: both orthogonal adjacent cells must be walkable.
        if (dx !== 0 && dn !== 0) {
          if (
            Number.isNaN(sampleCellFloor(curGx + dx, curGn, curFloor)) ||
            Number.isNaN(sampleCellFloor(curGx, curGn + dn, curFloor))
          ) {
            continue;
          }
        }

        const nextFloor = canTraverseEdge(curGx, curGn, curFloor, d, ngx, ngn, approxFloor);
        if (nextFloor === undefined) continue;

        gScore[nextIdx] = tentativeG;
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
