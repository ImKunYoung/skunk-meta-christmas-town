import { lerpAngle } from './navigation-helpers.js';
import { createLocalPathfinder } from './pathfinding.js';

export { lerpAngle };

export const CLICK_MAX_MOVE_PX = 5;
export const CLICK_MAX_DURATION_MS = 250;
export const DOUBLE_CLICK_MS = 350;
export const DOUBLE_CLICK_MAX_PX = 16;
export const TOUCH_TAP_MAX_MOVE_PX = 12;
export const TOUCH_TAP_MAX_DURATION_MS = 320;
export const TOUCH_DOUBLE_TAP_MS = 400;
export const TOUCH_DOUBLE_TAP_MAX_PX = 28;
export const ARRIVAL_RADIUS = 0.28;
export const APPROACH_SLOWDOWN_RADIUS = ARRIVAL_RADIUS + 1.0;
export const MIN_APPROACH_SPEED = 0.9;
export const STALL_TIMEOUT_MS = 400;
export const DEFAULT_PLAN_TIME_BUDGET_MS = 2.5;

const MAX_PICK_DISTANCE = 48;
const YAW_LERP_RATE = 10;
const MIN_PICK_DISTANCE = 0.45;
const DEFAULT_PICK_STEP = 0.35;
const ADAPTIVE_STEP_GROWTH = 0.16;
const MAX_ADAPTIVE_STEP = 1.8;
const DEFAULT_MIN_FLOOR = -6;
const DEFAULT_MAX_FLOOR = 64;
const FLOOR_MATCH_TOLERANCE = 0.38;
const STALL_MIN_SPEED = 0.35;
const STALL_MIN_STEP_EPS = 1e-5;
const STALL_MAX_STEP_EPS = 0.012;

export function classifyCanvasPointerRelease({
  startX,
  startY,
  endX,
  endY,
  durationMs,
  dragged = false,
  pinched = false,
  pointerType = 'mouse',
}) {
  if (pinched) return 'ignore';
  const isTouch = pointerType === 'touch';
  const maxMovePx = isTouch ? TOUCH_TAP_MAX_MOVE_PX : CLICK_MAX_MOVE_PX;
  const maxDurationMs = isTouch ? TOUCH_TAP_MAX_DURATION_MS : CLICK_MAX_DURATION_MS;
  const movedPx = Math.hypot((endX ?? startX) - startX, (endY ?? startY) - startY);
  if (dragged || movedPx > maxMovePx || durationMs > maxDurationMs) {
    return 'drag';
  }
  return 'click';
}

export function isDoubleClickGround(prevClick, nextClick) {
  if (!prevClick || !nextClick) return false;
  if (
    prevClick.pointerType &&
    nextClick.pointerType &&
    prevClick.pointerType !== nextClick.pointerType
  ) {
    return false;
  }
  const isTouch = nextClick.pointerType === 'touch' || prevClick.pointerType === 'touch';
  const maxMs = isTouch ? TOUCH_DOUBLE_TAP_MS : DOUBLE_CLICK_MS;
  const maxPx = isTouch ? TOUCH_DOUBLE_TAP_MAX_PX : DOUBLE_CLICK_MAX_PX;
  const elapsed = nextClick.at - prevClick.at;
  if (elapsed < 0 || elapsed > maxMs) return false;
  const distPx = Math.hypot(nextClick.x - prevClick.x, nextClick.y - prevClick.y);
  return distPx <= maxPx;
}

/**
 * Picks the nearest unobstructed walkable ground point along a Three.js world-space ray.
 * Coordinates map Three.js (x, y, z) to navigation (x, north = -z, floor = y).
 */
export function pickGroundPoint({
  origin,
  direction,
  floorAt,
  canStand,
  clipCameraSegment = null,
  maxDistance = MAX_PICK_DISTANCE,
  stepSize = DEFAULT_PICK_STEP,
  minFloor = DEFAULT_MIN_FLOOR,
  maxFloor = DEFAULT_MAX_FLOOR,
}) {
  if (!origin || !direction || typeof floorAt !== 'function' || typeof canStand !== 'function') {
    return null;
  }
  const ox = origin.x;
  const oy = origin.y;
  const oz = origin.z;
  const dx = direction.x;
  const dy = direction.y;
  const dz = direction.z;
  const dirLen = Math.hypot(dx, dy, dz);
  if (dirLen < 1e-6) return null;
  const ndx = dx / dirLen;
  const ndy = dy / dirLen;
  const ndz = dz / dirLen;

  // Rays aimed significantly upward cannot hit walkable ground from above.
  if (ndy > 0.15) return null;

  if (maxDistance < MIN_PICK_DISTANCE || stepSize <= 0) return null;

  const envMin = minFloor - FLOOR_MATCH_TOLERANCE;
  const envMax = maxFloor + FLOOR_MATCH_TOLERANCE;
  let effectiveMaxDistance = maxDistance;
  const startPy = oy + ndy * MIN_PICK_DISTANCE;
  if (ndy < -1e-6) {
    if (startPy < envMin) return null;
    const tExit = (envMin - oy) / ndy;
    if (tExit < effectiveMaxDistance) effectiveMaxDistance = tExit;
  } else if (ndy > 1e-6) {
    if (startPy > envMax) return null;
    const tExit = (envMax - oy) / ndy;
    if (tExit < effectiveMaxDistance) effectiveMaxDistance = tExit;
  } else if (oy < envMin || oy > envMax) {
    return null;
  }
  if (effectiveMaxDistance < MIN_PICK_DISTANCE) return null;

  const maxStep = Math.max(stepSize, MAX_ADAPTIVE_STEP);
  let prevT = MIN_PICK_DISTANCE;
  let prevPy = startPy;
  let prevF = floorAt(ox + ndx * prevT, -(oz + ndz * prevT), prevPy);

  while (prevT < effectiveMaxDistance - 1e-4) {
    const adaptiveStep = Math.min(maxStep, stepSize * (1 + prevT * ADAPTIVE_STEP_GROWTH));
    const sampleT = Math.min(prevT + adaptiveStep, effectiveMaxDistance);
    const px = ox + ndx * sampleT;
    const py = oy + ndy * sampleT;
    const pn = -(oz + ndz * sampleT);
    const f = floorAt(px, pn, py);

    const crossingFloor = f !== undefined ? f : prevF;
    const prevClearFloor =
      prevF !== undefined && crossingFloor !== undefined && prevF < crossingFloor
        ? prevF
        : crossingFloor;
    if (
      crossingFloor !== undefined &&
      py <= crossingFloor + 0.04 &&
      prevPy >= prevClearFloor - 0.12
    ) {
      let lo = prevT;
      let hi = sampleT;
      const refineSteps = hi - lo > 0.7 ? 8 : 6;
      for (let i = 0; i < refineSteps; i++) {
        const mid = (lo + hi) * 0.5;
        const mx = ox + ndx * mid;
        const my = oy + ndy * mid;
        const mn = -(oz + ndz * mid);
        const mf = floorAt(mx, mn, my);
        if (mf !== undefined && my <= mf) {
          hi = mid;
        } else {
          lo = mid;
        }
      }

      const hx = ox + ndx * hi;
      const hy = oy + ndy * hi;
      const hn = -(oz + ndz * hi);
      const hf = floorAt(hx, hn, hy);

      if (hf !== undefined && Math.abs(hy - hf) <= FLOOR_MATCH_TOLERANCE && canStand(hx, hn, hf)) {
        if (typeof clipCameraSegment === 'function') {
          const losClear = clipCameraSegment(ox, -oz, oy, hx, hn, hf + 0.22, 0.12);
          if (losClear < 0.96) return null;
        }
        return { x: hx, north: hn, floor: hf };
      }
    }

    prevT = sampleT;
    prevPy = py;
    prevF = f;
  }

  return null;
}

export function createClickToMoveController({
  floorAt = null,
  canStand = null,
  moveFloor,
  resolveSlidingStep,
  getDistrictVersion = null,
  getFloorBounds = null,
  pathfinder = null,
  pathfindingOptions = null,
  walkSpeed,
  runSpeed,
  arrivalRadius = ARRIVAL_RADIUS,
  approachSlowdownRadius = APPROACH_SLOWDOWN_RADIUS,
  minApproachSpeed = MIN_APPROACH_SPEED,
  waypointRadius = Math.max(ARRIVAL_RADIUS, 0.34),
  stallTimeoutMs = STALL_TIMEOUT_MS,
  planTimeBudgetMs = DEFAULT_PLAN_TIME_BUDGET_MS,
  yawLerpRate = YAW_LERP_RATE,
  angleLerp = lerpAngle,
} = {}) {
  const activePathfinder =
    pathfinder ??
    (typeof canStand === 'function' && typeof moveFloor === 'function'
      ? createLocalPathfinder({
          floorAt,
          canStand,
          moveFloor,
          getDistrictVersion,
          getFloorBounds,
          ...(pathfindingOptions ?? {}),
        })
      : null);
  const planTimeBudget =
    Number.isFinite(planTimeBudgetMs) && planTimeBudgetMs > 0
      ? planTimeBudgetMs
      : DEFAULT_PLAN_TIME_BUDGET_MS;

  let target = null;
  let waypoints = [];
  let waypointIndex = 0;
  let needsPlan = false;
  let replanned = false;
  let stalledMs = 0;
  let activeSearch = null;

  function cancelActiveSearch() {
    if (activeSearch) {
      activeSearch.cancel?.();
      activeSearch = null;
    }
  }

  function clearState() {
    cancelActiveSearch();
    target = null;
    waypoints = [];
    waypointIndex = 0;
    needsPlan = false;
    replanned = false;
    stalledMs = 0;
  }

  function beginPlan(from, goal) {
    cancelActiveSearch();
    if (typeof activePathfinder.createPathSearch === 'function') {
      const search = activePathfinder.createPathSearch(from, goal);
      const res = search.step(performance.now() + planTimeBudget);
      if (!res.done) {
        activeSearch = search;
        return { done: false, path: null };
      }
      return { done: true, path: res.path };
    }
    return { done: true, path: activePathfinder.findPath(from, goal) };
  }

  function setTarget(nextTarget, { running = false, from = null } = {}) {
    if (
      !nextTarget ||
      !Number.isFinite(nextTarget.x) ||
      !Number.isFinite(nextTarget.north) ||
      !Number.isFinite(nextTarget.floor)
    ) {
      clearState();
      return null;
    }
    cancelActiveSearch();
    const candidate = {
      x: nextTarget.x,
      north: nextTarget.north,
      floor: nextTarget.floor,
      running: Boolean(running),
    };

    if (activePathfinder && from && Number.isFinite(from.x) && Number.isFinite(from.north)) {
      const plan = beginPlan(from, candidate);
      if (plan.done) {
        if (!plan.path || plan.path.length === 0) {
          clearState();
          return null;
        }
        target = candidate;
        waypoints = plan.path;
        waypointIndex = 0;
        needsPlan = false;
        replanned = false;
        stalledMs = 0;
        return { ...target };
      }
      target = candidate;
      waypoints = [];
      waypointIndex = 0;
      needsPlan = false;
      replanned = false;
      stalledMs = 0;
      return { ...target };
    }

    target = candidate;
    waypoints = [{ x: candidate.x, north: candidate.north, floor: candidate.floor }];
    waypointIndex = 0;
    needsPlan = Boolean(activePathfinder);
    replanned = false;
    stalledMs = 0;
    return { ...target };
  }

  function cancel() {
    if (!target && !activeSearch) return false;
    clearState();
    return true;
  }

  function isActive() {
    return target !== null;
  }

  function getTarget() {
    return target ? { ...target } : null;
  }

  function getWaypoints() {
    return waypoints.slice(waypointIndex).map((wp) => ({ ...wp }));
  }

  function matchesFloor(targetFloor, currentFloor) {
    if (!Number.isFinite(targetFloor) || !Number.isFinite(currentFloor)) return true;
    return Math.abs(targetFloor - currentFloor) <= FLOOR_MATCH_TOLERANCE;
  }

  function advanceIntermediateWaypoints(x, north, floor) {
    while (waypointIndex < waypoints.length - 1) {
      const wp = waypoints[waypointIndex];
      if (
        Math.hypot(wp.x - x, wp.north - north) <= waypointRadius &&
        matchesFloor(wp.floor, floor)
      ) {
        waypointIndex += 1;
      } else {
        break;
      }
    }
  }

  function step({
    dt,
    self,
    currentYaw,
    canTurn = true,
    reducedMotion = false,
    onStepMoved,
    onArrived,
    onStalled,
  }) {
    if (!target || !self || !dt || dt <= 0) return 'idle';

    if (activeSearch) {
      const res = activeSearch.step(performance.now() + planTimeBudget);
      if (!res.done) return 'planning';
      activeSearch = null;
      if (!res.path || res.path.length === 0) {
        const unreachableTarget = { ...target };
        clearState();
        onStalled?.(unreachableTarget);
        return 'stalled';
      }
      waypoints = res.path;
      waypointIndex = 0;
      stalledMs = 0;
    } else if (needsPlan && activePathfinder) {
      needsPlan = false;
      const plan = beginPlan(self, target);
      if (!plan.done) return 'planning';
      if (!plan.path || plan.path.length === 0) {
        const unreachableTarget = { ...target };
        clearState();
        onStalled?.(unreachableTarget);
        return 'stalled';
      }
      waypoints = plan.path;
      waypointIndex = 0;
    }

    const totalRemaining = Math.hypot(target.x - self.x, target.north - self.north);
    if (totalRemaining <= arrivalRadius && matchesFloor(target.floor, self.floor)) {
      const reached = { ...target };
      clearState();
      onArrived?.(reached);
      return 'arrived';
    }

    advanceIntermediateWaypoints(self.x, self.north, self.floor);
    const activeWaypoint = waypoints[waypointIndex] ?? target;
    const isFinalWaypoint = waypointIndex >= waypoints.length - 1;

    const dx = activeWaypoint.x - self.x;
    const dn = activeWaypoint.north - self.north;
    const remaining = Math.hypot(dx, dn);

    if (isFinalWaypoint && remaining <= arrivalRadius && matchesFloor(target.floor, self.floor)) {
      const reached = { ...target };
      clearState();
      onArrived?.(reached);
      return 'arrived';
    }

    const desiredAngle = Math.atan2(dx, dn);
    const baseSpeed = target.running ? runSpeed : walkSpeed;
    let speed = baseSpeed;
    if (
      !reducedMotion &&
      isFinalWaypoint &&
      remaining < approachSlowdownRadius &&
      approachSlowdownRadius > arrivalRadius
    ) {
      const floorSpeed = Math.min(baseSpeed, minApproachSpeed);
      const t = Math.max(
        0,
        Math.min(1, (remaining - arrivalRadius) / (approachSlowdownRadius - arrivalRadius)),
      );
      speed = floorSpeed + (baseSpeed - floorSpeed) * t;
    }
    const stepDistance = Math.min(dt * speed, remaining);
    const resolved = resolveSlidingStep(
      self.x,
      self.north,
      self.floor,
      desiredAngle,
      stepDistance,
      moveFloor,
    );

    const moved = resolved?.moved ?? 0;
    const nextRemaining = resolved
      ? Math.hypot(activeWaypoint.x - resolved.x, activeWaypoint.north - resolved.north)
      : remaining;
    const progress = remaining - nextRemaining;
    const stallEps = Math.max(
      STALL_MIN_STEP_EPS,
      Math.min(STALL_MIN_SPEED * dt, STALL_MAX_STEP_EPS, stepDistance * 0.5),
    );

    if (!resolved || (moved < stallEps && progress < stallEps)) {
      stalledMs += dt * 1000;
      if (stalledMs >= stallTimeoutMs) {
        if (!replanned && activePathfinder) {
          replanned = true;
          const plan = beginPlan(self, target);
          if (!plan.done) {
            stalledMs = 0;
            return 'planning';
          }
          if (plan.path && plan.path.length > 0) {
            waypoints = plan.path;
            waypointIndex = 0;
            stalledMs = 0;
            return 'blocked';
          }
        }
        const stalledTarget = { ...target };
        clearState();
        onStalled?.(stalledTarget);
        return 'stalled';
      }
      return 'blocked';
    }

    stalledMs = 0;
    const alpha = 1 - Math.exp(-dt * yawLerpRate);
    const nextYaw = canTurn ? angleLerp(currentYaw, desiredAngle, alpha) : currentYaw;

    onStepMoved?.({
      x: resolved.x,
      north: resolved.north,
      floor: resolved.floor,
      yaw: nextYaw,
      moved: resolved.moved,
      running: target.running,
    });

    if (!isFinalWaypoint) {
      advanceIntermediateWaypoints(resolved.x, resolved.north, resolved.floor);
    }

    const finalRemaining = Math.hypot(target.x - resolved.x, target.north - resolved.north);
    if (finalRemaining <= arrivalRadius && matchesFloor(target.floor, resolved.floor)) {
      const reached = { ...target };
      clearState();
      onArrived?.(reached);
      return 'arrived';
    }

    return 'moving';
  }

  return {
    setTarget,
    cancel,
    isActive,
    getTarget,
    getWaypoints,
    step,
  };
}
