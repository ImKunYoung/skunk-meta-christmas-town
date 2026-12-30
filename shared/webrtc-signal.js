export const WEBRTC_SDP_MID_MAX_LENGTH = 64;
export const WEBRTC_SDP_MLINE_INDEX_MAX = 32;

export function validateSdpPayload(
  rawSdp,
  {
    expectedType,
    maxLength,
    typeMismatchError = 'signal_sdp_invalid',
    nonStringError = 'signal_sdp_invalid',
  } = {},
) {
  if (!rawSdp || typeof rawSdp !== 'object') {
    return { ok: false, error: 'signal_sdp_invalid' };
  }
  if (rawSdp.type !== expectedType) {
    return { ok: false, error: typeMismatchError };
  }
  if (typeof rawSdp.sdp !== 'string') {
    return { ok: false, error: nonStringError };
  }
  if (rawSdp.sdp.length === 0 || rawSdp.sdp.length > maxLength) {
    return { ok: false, error: 'signal_sdp_size_invalid' };
  }
  return {
    ok: true,
    sdp: { type: expectedType, sdp: rawSdp.sdp },
  };
}

export function validateIceCandidatePayload(rawCandidate, { maxLength } = {}) {
  if (rawCandidate === null) {
    return {
      ok: true,
      candidate: null,
    };
  }
  if (!rawCandidate || typeof rawCandidate !== 'object') {
    return { ok: false, error: 'signal_ice_invalid' };
  }
  if (typeof rawCandidate.candidate !== 'string' || rawCandidate.candidate.length > maxLength) {
    return { ok: false, error: 'signal_ice_size_invalid' };
  }
  let sdpMid = null;
  if (rawCandidate.sdpMid !== undefined && rawCandidate.sdpMid !== null) {
    if (
      typeof rawCandidate.sdpMid !== 'string' ||
      rawCandidate.sdpMid.length > WEBRTC_SDP_MID_MAX_LENGTH
    ) {
      return { ok: false, error: 'signal_ice_invalid' };
    }
    sdpMid = rawCandidate.sdpMid;
  }
  let sdpMLineIndex = null;
  if (rawCandidate.sdpMLineIndex !== undefined && rawCandidate.sdpMLineIndex !== null) {
    if (
      !Number.isInteger(rawCandidate.sdpMLineIndex) ||
      rawCandidate.sdpMLineIndex < 0 ||
      rawCandidate.sdpMLineIndex > WEBRTC_SDP_MLINE_INDEX_MAX
    ) {
      return { ok: false, error: 'signal_ice_invalid' };
    }
    sdpMLineIndex = rawCandidate.sdpMLineIndex;
  }
  return {
    ok: true,
    candidate: {
      candidate: rawCandidate.candidate,
      sdpMid,
      sdpMLineIndex,
    },
  };
}
