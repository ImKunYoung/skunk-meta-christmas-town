export const MOVE_ACCEL_RATE = 14;
export const MOVE_DECEL_RATE = 20;
export const MOVE_REST_SPEED_EPS = 0.08;

/**
 * Tracks a single scalar horizontal speed and instantaneous heading angle.
 * Heading changes take effect on the same frame with zero lateral momentum drift,
 * while scalar speed ramps smoothly on start and decays rapidly on release.
 */
export function createScalarSpeedEnvelope({
  maxSpeed,
  accelRate = MOVE_ACCEL_RATE,
  decelRate = MOVE_DECEL_RATE,
  restSpeedEps = MOVE_REST_SPEED_EPS,
} = {}) {
  const safeMaxSpeed = Number.isFinite(maxSpeed) && maxSpeed > 0 ? maxSpeed : Infinity;
  let moveSpeed = 0;
  let lastHeading = null;

  function reset() {
    moveSpeed = 0;
    lastHeading = null;
  }

  function step({ dt, active = false, targetSpeed = 0, heading = null, reducedMotion = false }) {
    const delta = Number.isFinite(dt) && dt > 0 ? dt : 0;

    if (active) {
      if (Number.isFinite(heading)) {
        lastHeading = heading;
      }
      const clampedTarget = Math.min(
        safeMaxSpeed,
        Math.max(0, Number.isFinite(targetSpeed) ? targetSpeed : 0),
      );
      if (delta > 0) {
        const rate = clampedTarget >= moveSpeed ? accelRate : decelRate;
        const alpha = 1 - Math.exp(-delta * rate);
        moveSpeed += (clampedTarget - moveSpeed) * alpha;
      }
      moveSpeed = Math.min(safeMaxSpeed, Math.max(0, moveSpeed));
      return {
        speed: moveSpeed,
        angle: lastHeading,
        coasting: false,
      };
    }

    if (reducedMotion || moveSpeed <= 0 || lastHeading === null) {
      moveSpeed = 0;
      return {
        speed: 0,
        angle: lastHeading,
        coasting: false,
      };
    }

    if (delta > 0) {
      moveSpeed *= Math.exp(-delta * decelRate);
    }
    if (moveSpeed < restSpeedEps) {
      moveSpeed = 0;
    } else if (moveSpeed > safeMaxSpeed) {
      moveSpeed = safeMaxSpeed;
    }
    return {
      speed: moveSpeed,
      angle: lastHeading,
      coasting: moveSpeed > 0,
    };
  }

  return {
    step,
    reset,
    getSpeed: () => moveSpeed,
    getHeading: () => lastHeading,
  };
}
