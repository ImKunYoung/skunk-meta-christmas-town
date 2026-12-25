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

export const MIN_CAMERA_ZOOM_DISTANCE = 1.25;
export const MAX_CAMERA_ZOOM_DISTANCE = 8;
export const DEFAULT_CAMERA_ZOOM_DISTANCE = 3.5;
export const FIRST_PERSON_SNAP_DISTANCE = MIN_CAMERA_ZOOM_DISTANCE;
export const WHEEL_LINE_HEIGHT_PX = 16;
export const WHEEL_PAGE_HEIGHT_PX = 480;
export const CAMERA_ZOOM_STEP_PER_PX = 0.0045;
export const PINCH_ZOOM_DELTA_SCALE = 4;

export const PHOTO_FOV_MIN = 30;
export const PHOTO_FOV_MAX = 85;
export const PHOTO_FOV_DEFAULT = 65;

export function clampPhotoFov(fov) {
  const numeric = Number(fov);
  if (!Number.isFinite(numeric)) return PHOTO_FOV_DEFAULT;
  return Math.min(PHOTO_FOV_MAX, Math.max(PHOTO_FOV_MIN, Math.round(numeric)));
}

export function clampCameraZoomDistance(value) {
  if (
    value === null ||
    value === undefined ||
    typeof value === 'boolean' ||
    (typeof value === 'string' && value.trim() === '')
  ) {
    return DEFAULT_CAMERA_ZOOM_DISTANCE;
  }
  const num = Number(value);
  if (!Number.isFinite(num)) return DEFAULT_CAMERA_ZOOM_DISTANCE;
  return Math.max(MIN_CAMERA_ZOOM_DISTANCE, Math.min(MAX_CAMERA_ZOOM_DISTANCE, num));
}

export function normalizeWheelDelta(deltaY, deltaMode = 0) {
  const num = Number(deltaY);
  if (!Number.isFinite(num) || num === 0) return 0;
  if (deltaMode === 1) return num * WHEEL_LINE_HEIGHT_PX;
  if (deltaMode === 2) return num * WHEEL_PAGE_HEIGHT_PX;
  return num;
}

export function pinchSpanDeltaToZoomDeltaY(prevSpanPx, nextSpanPx) {
  if (
    !Number.isFinite(prevSpanPx) ||
    !Number.isFinite(nextSpanPx) ||
    prevSpanPx <= 0 ||
    nextSpanPx <= 0
  ) {
    return 0;
  }
  const spanDelta = nextSpanPx - prevSpanPx;
  if (spanDelta === 0) return 0;
  return -spanDelta * PINCH_ZOOM_DELTA_SCALE;
}

export function shouldSnapToFirstPerson(distance) {
  return Number.isFinite(distance) && distance < FIRST_PERSON_SNAP_DISTANCE;
}

export function stepCameraZoom({
  mode = 'first-person',
  distance = DEFAULT_CAMERA_ZOOM_DISTANCE,
  deltaY = 0,
  deltaMode = 0,
} = {}) {
  const currentMode = mode === 'third-person' ? 'third-person' : 'first-person';
  const currentDistance = clampCameraZoomDistance(distance);
  const deltaPx = normalizeWheelDelta(deltaY, deltaMode);
  if (deltaPx === 0) {
    return { mode: currentMode, distance: currentDistance, modeChanged: false };
  }
  const zoomDelta = deltaPx * CAMERA_ZOOM_STEP_PER_PX;
  if (currentMode === 'first-person') {
    if (zoomDelta > 0) {
      return {
        mode: 'third-person',
        distance: clampCameraZoomDistance(MIN_CAMERA_ZOOM_DISTANCE + zoomDelta),
        modeChanged: true,
      };
    }
    return { mode: 'first-person', distance: currentDistance, modeChanged: false };
  }
  const rawNext = currentDistance + zoomDelta;
  if (shouldSnapToFirstPerson(rawNext)) {
    return {
      mode: 'first-person',
      distance: MIN_CAMERA_ZOOM_DISTANCE,
      modeChanged: true,
    };
  }
  return {
    mode: 'third-person',
    distance: clampCameraZoomDistance(rawNext),
    modeChanged: false,
  };
}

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
