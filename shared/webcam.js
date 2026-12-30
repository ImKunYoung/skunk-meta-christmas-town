import { validateIceCandidatePayload, validateSdpPayload } from './webrtc-signal.js';

const PEER_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const WEBCAM_DEFAULT_WIDTH = 640;
export const WEBCAM_DEFAULT_HEIGHT = 360;
export const WEBCAM_DEFAULT_FPS = 24;
export const WEBCAM_DEFAULT_MAX_BITRATE_BPS = 350_000;

export const WEBCAM_LOW_BW_WIDTH = 320;
export const WEBCAM_LOW_BW_HEIGHT = 180;
export const WEBCAM_LOW_BW_FPS = 15;
export const WEBCAM_LOW_BW_MAX_BITRATE_BPS = 150_000;

export const WEBCAM_MAX_REMOTE_DESKTOP = 4;
export const WEBCAM_MAX_REMOTE_NARROW = 2;

export const WEBCAM_BLUR_MODES = Object.freeze(['off', 'light', 'strong']);
export const WEBCAM_BLUR_INIT_TIMEOUT_MS = 12_000;
const WEBCAM_BLUR_MODE_SET = new Set(WEBCAM_BLUR_MODES);

export function normalizeWebcamBlurMode(value) {
  if (typeof value !== 'string') return 'off';
  const normalized = value.trim().toLowerCase();
  return WEBCAM_BLUR_MODE_SET.has(normalized) ? normalized : 'off';
}

export const WEBCAM_SDP_MAX_LENGTH = 32 * 1024;
export const WEBCAM_ICE_CANDIDATE_MAX_LENGTH = 4 * 1024;

export const WEBCAM_SIGNAL_TYPES = Object.freeze(['rtc_offer', 'rtc_answer', 'rtc_ice']);
const WEBCAM_SIGNAL_TYPE_SET = new Set(WEBCAM_SIGNAL_TYPES);

export function isWebcamSignalType(type) {
  return typeof type === 'string' && WEBCAM_SIGNAL_TYPE_SET.has(type);
}

export function validateCameraStateMessage(message) {
  if (!message || typeof message !== 'object' || message.type !== 'camera_state') {
    return { ok: false, error: 'camera_state_invalid' };
  }
  if (typeof message.enabled !== 'boolean') {
    return { ok: false, error: 'camera_state_enabled_invalid' };
  }
  return { ok: true, enabled: message.enabled };
}

export function validateWebcamRtcSignal(message) {
  if (!message || typeof message !== 'object' || !isWebcamSignalType(message.type)) {
    return { ok: false, error: 'signal_type_invalid' };
  }
  const targetId = typeof message.targetId === 'string' ? message.targetId.trim() : '';
  if (targetId.length !== 36 || !PEER_ID_RE.test(targetId)) {
    return { ok: false, error: 'signal_target_invalid' };
  }

  if (message.type === 'rtc_offer' || message.type === 'rtc_answer') {
    const validatedSdp = validateSdpPayload(message.sdp, {
      expectedType: message.type === 'rtc_offer' ? 'offer' : 'answer',
      maxLength: WEBCAM_SDP_MAX_LENGTH,
    });
    if (!validatedSdp.ok) {
      return validatedSdp;
    }
    return {
      ok: true,
      type: message.type,
      targetId,
      sdp: validatedSdp.sdp,
    };
  }

  const validatedCandidate = validateIceCandidatePayload(message.candidate, {
    maxLength: WEBCAM_ICE_CANDIDATE_MAX_LENGTH,
  });
  if (!validatedCandidate.ok) {
    return validatedCandidate;
  }
  return {
    ok: true,
    type: 'rtc_ice',
    targetId,
    candidate: validatedCandidate.candidate,
  };
}
