const PHOTO_FOV_MIN = 30;
const PHOTO_FOV_MAX = 85;
const PHOTO_FOV_DEFAULT = 65;

export const PHOTO_ZOOM_MIN = 0.8;
export const PHOTO_ZOOM_MAX = 2.2;
export const PHOTO_ZOOM_DEFAULT = 1.0;
export const PHOTO_ZOOM_STEP = 0.05;

function clampFov(fov) {
  const numeric = Number(fov);
  if (!Number.isFinite(numeric)) return PHOTO_FOV_DEFAULT;
  return Math.min(PHOTO_FOV_MAX, Math.max(PHOTO_FOV_MIN, Math.round(numeric)));
}

export function clampPhotoZoom(zoom) {
  if (
    zoom === null ||
    zoom === undefined ||
    typeof zoom === 'boolean' ||
    (typeof zoom === 'string' && zoom.trim() === '')
  ) {
    return PHOTO_ZOOM_DEFAULT;
  }
  const numeric = Number(zoom);
  if (!Number.isFinite(numeric)) return PHOTO_ZOOM_DEFAULT;
  return Math.min(PHOTO_ZOOM_MAX, Math.max(PHOTO_ZOOM_MIN, numeric));
}

export function photoZoomToFov(zoom) {
  const clamped = clampPhotoZoom(zoom);
  if (clamped <= PHOTO_ZOOM_DEFAULT) {
    const t = (PHOTO_ZOOM_DEFAULT - clamped) / (PHOTO_ZOOM_DEFAULT - PHOTO_ZOOM_MIN);
    return clampFov(PHOTO_FOV_DEFAULT + t * (PHOTO_FOV_MAX - PHOTO_FOV_DEFAULT));
  }
  const t = (clamped - PHOTO_ZOOM_DEFAULT) / (PHOTO_ZOOM_MAX - PHOTO_ZOOM_DEFAULT);
  return clampFov(PHOTO_FOV_DEFAULT - t * (PHOTO_FOV_DEFAULT - PHOTO_FOV_MIN));
}

export function fovToPhotoZoom(fov) {
  const clamped = clampFov(fov);
  let raw;
  if (clamped >= PHOTO_FOV_DEFAULT) {
    const t = (clamped - PHOTO_FOV_DEFAULT) / (PHOTO_FOV_MAX - PHOTO_FOV_DEFAULT);
    raw = PHOTO_ZOOM_DEFAULT - t * (PHOTO_ZOOM_DEFAULT - PHOTO_ZOOM_MIN);
  } else {
    const t = (PHOTO_FOV_DEFAULT - clamped) / (PHOTO_FOV_DEFAULT - PHOTO_FOV_MIN);
    raw = PHOTO_ZOOM_DEFAULT + t * (PHOTO_ZOOM_MAX - PHOTO_ZOOM_DEFAULT);
  }
  const steps = Math.round(raw / PHOTO_ZOOM_STEP);
  return clampPhotoZoom(Math.round(steps * PHOTO_ZOOM_STEP * 100) / 100);
}

export function formatPhotoZoom(zoom) {
  const hundredths = Math.round(clampPhotoZoom(zoom) * 100);
  return `${(hundredths / 100).toFixed(hundredths % 10 === 0 ? 1 : 2)}x`;
}
