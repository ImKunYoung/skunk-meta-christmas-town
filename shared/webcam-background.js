export const WEBCAM_BLUR_MODES = Object.freeze(['off', 'light', 'strong']);
export const WEBCAM_BACKGROUND_PRESETS = Object.freeze([
  'plaza-de-flores',
  'candlelit-courtyard',
  'marigold-bridge',
  'warm-studio',
]);
export const WEBCAM_BACKGROUND_MODES = Object.freeze([
  ...WEBCAM_BLUR_MODES,
  ...WEBCAM_BACKGROUND_PRESETS,
]);

const WEBCAM_BACKGROUND_PRESET_SET = new Set(WEBCAM_BACKGROUND_PRESETS);
const WEBCAM_BACKGROUND_MODE_SET = new Set(WEBCAM_BACKGROUND_MODES);

export function isWebcamBackgroundPreset(value) {
  if (typeof value !== 'string') return false;
  return WEBCAM_BACKGROUND_PRESET_SET.has(value.trim().toLowerCase());
}

export function normalizeWebcamBlurMode(value) {
  if (typeof value !== 'string') return 'off';
  const normalized = value.trim().toLowerCase();
  return WEBCAM_BACKGROUND_MODE_SET.has(normalized) ? normalized : 'off';
}
