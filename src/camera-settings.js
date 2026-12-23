export const CAMERA_STORAGE_KEYS = {
  lookSensitivity: 'coco.lookSensitivity',
  invertY: 'coco.invertY',
};

export const MIN_LOOK_SENSITIVITY = 0.25;
export const MAX_LOOK_SENSITIVITY = 2.5;
export const DEFAULT_LOOK_SENSITIVITY = 1;
export const DEFAULT_INVERT_Y = false;

export const LOOK_YAW_SCALE = 0.0045;
export const LOOK_PITCH_SCALE = 0.004;

export function clampLookSensitivity(value) {
  if (
    value === null ||
    value === undefined ||
    typeof value === 'boolean' ||
    (typeof value === 'string' && value.trim() === '')
  ) {
    return DEFAULT_LOOK_SENSITIVITY;
  }
  const num = Number(value);
  if (!Number.isFinite(num)) return DEFAULT_LOOK_SENSITIVITY;
  return Math.max(MIN_LOOK_SENSITIVITY, Math.min(MAX_LOOK_SENSITIVITY, num));
}

export function parseSavedLookSensitivity(raw) {
  return clampLookSensitivity(raw);
}

export function parseSavedInvertY(raw) {
  return raw === 'true' || raw === true;
}

export function computeLookDelta(
  dx,
  dy,
  { sensitivity = DEFAULT_LOOK_SENSITIVITY, invertY = DEFAULT_INVERT_Y } = {},
) {
  const scale = clampLookSensitivity(sensitivity);
  const pitchSign = invertY ? -1 : 1;
  return {
    dYaw: dx * LOOK_YAW_SCALE * scale,
    dPitch: -dy * LOOK_PITCH_SCALE * scale * pitchSign,
  };
}

export function loadCameraSettings(storage) {
  let rawSensitivity = null;
  let rawInvertY = null;
  try {
    rawSensitivity = storage?.getItem?.(CAMERA_STORAGE_KEYS.lookSensitivity) ?? null;
    rawInvertY = storage?.getItem?.(CAMERA_STORAGE_KEYS.invertY) ?? null;
  } catch {
    return {
      sensitivity: DEFAULT_LOOK_SENSITIVITY,
      invertY: DEFAULT_INVERT_Y,
    };
  }
  return {
    sensitivity: parseSavedLookSensitivity(rawSensitivity),
    invertY: parseSavedInvertY(rawInvertY),
  };
}

export function saveCameraSettings(storage, { sensitivity, invertY } = {}) {
  try {
    if (sensitivity !== undefined) {
      storage?.setItem?.(
        CAMERA_STORAGE_KEYS.lookSensitivity,
        String(clampLookSensitivity(sensitivity)),
      );
    }
    if (invertY !== undefined) {
      storage?.setItem?.(CAMERA_STORAGE_KEYS.invertY, String(Boolean(invertY)));
    }
  } catch {
    // Ignore unavailable or quota-limited storage.
  }
}
