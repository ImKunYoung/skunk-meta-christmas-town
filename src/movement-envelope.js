export const MOVE_ACCEL_RATE = 14;
export const MOVE_DECEL_RATE = 20;
export const MOVE_REST_SPEED_EPS = 0.08;
export const MOVE_SHARP_TURN_RATE = 20;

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
  sharpTurnRate = MOVE_SHARP_TURN_RATE,
} = {}) {
  const safeMaxSpeed = Number.isFinite(maxSpeed) && maxSpeed > 0 ? maxSpeed : Infinity;
  let moveSpeed = 0;
  let lastHeading = null;

  function reset() {
    moveSpeed = 0;
    lastHeading = null;
  }

  function step({
    dt,
    active = false,
    targetSpeed = 0,
    heading = null,
    reducedMotion = false,
    discreteTurn,
  }) {
    const delta = Number.isFinite(dt) && dt > 0 ? dt : 0;

    if (active) {
      if (Number.isFinite(heading)) {
        if (lastHeading !== null) {
          const rawDelta = heading - lastHeading;
          const deltaAngle = Math.atan2(Math.sin(rawDelta), Math.cos(rawDelta));
          if (deltaAngle !== 0) {
            const shouldProject =
              discreteTurn === true ||
              (discreteTurn !== false &&
                (delta === 0 || Math.abs(deltaAngle) / delta >= sharpTurnRate));
            if (shouldProject) {
              const projection = Math.cos(deltaAngle);
              moveSpeed *= projection > 1e-12 ? projection : 0;
            }
          }
        }
        lastHeading = heading;
      }
      const clampedTarget = Math.min(
        safeMaxSpeed,
        Math.max(0, Number.isFinite(targetSpeed) ? targetSpeed : 0),
      );
      const v0 = Math.min(safeMaxSpeed, Math.max(0, moveSpeed));
      let distance = 0;
      if (delta > 0) {
        const rate = clampedTarget >= v0 ? accelRate : decelRate;
        if (rate > 0) {
          const alpha = 1 - Math.exp(-delta * rate);
          distance = clampedTarget * delta + ((v0 - clampedTarget) * alpha) / rate;
          moveSpeed = v0 + (clampedTarget - v0) * alpha;
        } else {
          distance = v0 * delta;
          moveSpeed = v0;
        }
      } else {
        moveSpeed = v0;
      }
      moveSpeed = Math.min(safeMaxSpeed, Math.max(0, moveSpeed));
      return {
        speed: moveSpeed,
        distance,
        angle: lastHeading,
        coasting: false,
      };
    }

    if (reducedMotion || moveSpeed <= 0 || lastHeading === null) {
      moveSpeed = 0;
      return {
        speed: 0,
        distance: 0,
        angle: lastHeading,
        coasting: false,
      };
    }

    const v0 = Math.min(safeMaxSpeed, moveSpeed);
    let distance = 0;
    if (restSpeedEps > 0 && v0 <= restSpeedEps) {
      moveSpeed = 0;
    } else if (delta > 0) {
      if (decelRate > 0) {
        const decay = Math.exp(-delta * decelRate);
        const nextSpeed = v0 * decay;
        if (restSpeedEps > 0 && nextSpeed < restSpeedEps) {
          distance = (v0 - restSpeedEps) / decelRate;
          moveSpeed = 0;
        } else {
          distance = (v0 * (1 - decay)) / decelRate;
          moveSpeed = Math.min(safeMaxSpeed, nextSpeed);
        }
      } else {
        distance = v0 * delta;
        moveSpeed = v0;
      }
    } else if (v0 < restSpeedEps) {
      moveSpeed = 0;
    } else {
      moveSpeed = v0;
    }
    return {
      speed: moveSpeed,
      distance,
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
