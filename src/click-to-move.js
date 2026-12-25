export const CLICK_MAX_MOVE_PX = 5;
export const CLICK_MAX_DURATION_MS = 250;
export const DOUBLE_CLICK_MS = 350;
export const DOUBLE_CLICK_MAX_PX = 16;
export const TOUCH_TAP_MAX_MOVE_PX = 12;
export const TOUCH_TAP_MAX_DURATION_MS = 320;
export const TOUCH_DOUBLE_TAP_MS = 400;
export const TOUCH_DOUBLE_TAP_MAX_PX = 28;
export const ARRIVAL_RADIUS = 0.28;
export const STALL_TIMEOUT_MS = 400;
export const MAX_PICK_DISTANCE = 48;
export const YAW_LERP_RATE = 10;

const MIN_PICK_DISTANCE = 0.45;
const DEFAULT_PICK_STEP = 0.35;
const FLOOR_MATCH_TOLERANCE = 0.38;
const STALL_PROGRESS_EPS = 0.012;

export const CANCEL_MOVE_KEYS = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);

function normalizeAngleDelta(delta) {
  let d = delta;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function lerpAngle(current, target, alpha) {
  const factor = Math.max(0, Math.min(1, alpha));
  return current + normalizeAngleDelta(target - current) * factor;
}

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

  if (maxDistance < MIN_PICK_DISTANCE) return null;

  let prevT = MIN_PICK_DISTANCE;
  let prevPy = oy + ndy * prevT;

  for (let t = MIN_PICK_DISTANCE + stepSize; t <= maxDistance + 1e-4; t += stepSize) {
    const sampleT = Math.min(t, maxDistance);
    const px = ox + ndx * sampleT;
    const py = oy + ndy * sampleT;
    const pn = -(oz + ndz * sampleT);
    const f = floorAt(px, pn, py);

    if (f !== undefined && py <= f + 0.04 && prevPy >= f - 0.12) {
      let lo = prevT;
      let hi = sampleT;
      for (let i = 0; i < 6; i++) {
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
  }

  return null;
}

export function createClickToMoveController({
  moveFloor,
  resolveSlidingStep,
  walkSpeed,
  runSpeed,
  arrivalRadius = ARRIVAL_RADIUS,
  stallTimeoutMs = STALL_TIMEOUT_MS,
  yawLerpRate = YAW_LERP_RATE,
  angleLerp = lerpAngle,
} = {}) {
  let target = null;
  let stalledMs = 0;

  function setTarget(nextTarget, { running = false } = {}) {
    if (
      !nextTarget ||
      !Number.isFinite(nextTarget.x) ||
      !Number.isFinite(nextTarget.north) ||
      !Number.isFinite(nextTarget.floor)
    ) {
      target = null;
      stalledMs = 0;
      return null;
    }
    target = {
      x: nextTarget.x,
      north: nextTarget.north,
      floor: nextTarget.floor,
      running: Boolean(running),
    };
    stalledMs = 0;
    return { ...target };
  }

  function cancel() {
    if (!target) return false;
    target = null;
    stalledMs = 0;
    return true;
  }

  function isActive() {
    return target !== null;
  }

  function getTarget() {
    return target ? { ...target } : null;
  }

  function step({ dt, self, currentYaw, canTurn = true, onStepMoved, onArrived, onStalled }) {
    if (!target || !self || !dt || dt <= 0) return 'idle';

    const dx = target.x - self.x;
    const dn = target.north - self.north;
    const remaining = Math.hypot(dx, dn);

    if (remaining <= arrivalRadius) {
      const reached = { ...target };
      target = null;
      stalledMs = 0;
      onArrived?.(reached);
      return 'arrived';
    }

    const desiredAngle = Math.atan2(dx, dn);
    const speed = target.running ? runSpeed : walkSpeed;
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
      ? Math.hypot(target.x - resolved.x, target.north - resolved.north)
      : remaining;
    const progress = remaining - nextRemaining;

    if (!resolved || (moved < STALL_PROGRESS_EPS && progress < STALL_PROGRESS_EPS)) {
      stalledMs += dt * 1000;
      if (stalledMs >= stallTimeoutMs) {
        const stalledTarget = { ...target };
        target = null;
        stalledMs = 0;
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

    if (nextRemaining <= arrivalRadius) {
      const reached = { ...target };
      target = null;
      stalledMs = 0;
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
    step,
  };
}
