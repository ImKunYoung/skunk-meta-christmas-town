import { FULL_VOLUME_METRES, SILENT_METRES } from '../shared/voice.js';

export const VOICE_HALO_FLOOR_OFFSET = 0.06;
export const VOICE_HALO_INNER_RADIUS = FULL_VOLUME_METRES;
export const VOICE_HALO_OUTER_RADIUS = SILENT_METRES;

export function shouldShowVoiceRangeHalo({
  micState = 'off',
  photoMode = false,
  hasPlayer = false,
} = {}) {
  return Boolean(hasPlayer && !photoMode && (micState === 'on' || micState === 'standby'));
}
