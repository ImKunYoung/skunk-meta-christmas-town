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
    const expectedSdpType = message.type === 'rtc_offer' ? 'offer' : 'answer';
    const rawSdp = message.sdp;
    if (!rawSdp || typeof rawSdp !== 'object') {
      return { ok: false, error: 'signal_sdp_invalid' };
    }
    if (rawSdp.type !== expectedSdpType || typeof rawSdp.sdp !== 'string') {
      return { ok: false, error: 'signal_sdp_invalid' };
    }
    if (rawSdp.sdp.length === 0 || rawSdp.sdp.length > WEBCAM_SDP_MAX_LENGTH) {
      return { ok: false, error: 'signal_sdp_size_invalid' };
    }
    return {
      ok: true,
      type: message.type,
      targetId,
      sdp: { type: expectedSdpType, sdp: rawSdp.sdp },
    };
  }

  const rawCandidate = message.candidate;
  if (rawCandidate === null) {
    return {
      ok: true,
      type: 'rtc_ice',
      targetId,
      candidate: null,
    };
  }
  if (!rawCandidate || typeof rawCandidate !== 'object') {
    return { ok: false, error: 'signal_ice_invalid' };
  }
  if (
    typeof rawCandidate.candidate !== 'string' ||
    rawCandidate.candidate.length > WEBCAM_ICE_CANDIDATE_MAX_LENGTH
  ) {
    return { ok: false, error: 'signal_ice_size_invalid' };
  }
  let sdpMid = null;
  if (rawCandidate.sdpMid !== undefined && rawCandidate.sdpMid !== null) {
    if (typeof rawCandidate.sdpMid !== 'string' || rawCandidate.sdpMid.length > 64) {
      return { ok: false, error: 'signal_ice_invalid' };
    }
    sdpMid = rawCandidate.sdpMid;
  }
  let sdpMLineIndex = null;
  if (rawCandidate.sdpMLineIndex !== undefined && rawCandidate.sdpMLineIndex !== null) {
    if (
      !Number.isInteger(rawCandidate.sdpMLineIndex) ||
      rawCandidate.sdpMLineIndex < 0 ||
      rawCandidate.sdpMLineIndex > 32
    ) {
      return { ok: false, error: 'signal_ice_invalid' };
    }
    sdpMLineIndex = rawCandidate.sdpMLineIndex;
  }
  return {
    ok: true,
    type: 'rtc_ice',
    targetId,
    candidate: {
      candidate: rawCandidate.candidate,
      sdpMid,
      sdpMLineIndex,
    },
  };
}
