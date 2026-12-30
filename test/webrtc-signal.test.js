import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  validateIceCandidatePayload,
  validateSdpPayload,
  WEBRTC_SDP_MID_MAX_LENGTH,
  WEBRTC_SDP_MLINE_INDEX_MAX,
} from '../shared/webrtc-signal.js';

test('shared/webrtc-signal.js exports expected constants and has zero module dependencies', () => {
  assert.equal(WEBRTC_SDP_MID_MAX_LENGTH, 64);
  assert.equal(WEBRTC_SDP_MLINE_INDEX_MAX, 32);

  const src = readFileSync(new URL('../shared/webrtc-signal.js', import.meta.url), 'utf8');
  assert.doesNotMatch(
    src,
    /^\s*import\s+/m,
    'shared/webrtc-signal.js must not import internal or Node-only modules',
  );
});

test('validateSdpPayload enforces object shape, expectedType, string type, and size bounds', () => {
  assert.deepEqual(
    validateSdpPayload({ type: 'offer', sdp: 'v=0\r\n' }, { expectedType: 'offer', maxLength: 64 }),
    {
      ok: true,
      sdp: { type: 'offer', sdp: 'v=0\r\n' },
    },
  );
  assert.deepEqual(
    validateSdpPayload(
      { type: 'answer', sdp: 'a'.repeat(64) },
      { expectedType: 'answer', maxLength: 64 },
    ),
    {
      ok: true,
      sdp: { type: 'answer', sdp: 'a'.repeat(64) },
    },
  );

  // Non-object SDP
  assert.deepEqual(validateSdpPayload(null, { expectedType: 'offer', maxLength: 64 }), {
    ok: false,
    error: 'signal_sdp_invalid',
  });
  assert.deepEqual(validateSdpPayload('v=0', { expectedType: 'offer', maxLength: 64 }), {
    ok: false,
    error: 'signal_sdp_invalid',
  });

  // Default type mismatch & non-string error codes
  assert.deepEqual(
    validateSdpPayload({ type: 'answer', sdp: 'v=0' }, { expectedType: 'offer', maxLength: 64 }),
    {
      ok: false,
      error: 'signal_sdp_invalid',
    },
  );
  assert.deepEqual(
    validateSdpPayload({ type: 'offer', sdp: 123 }, { expectedType: 'offer', maxLength: 64 }),
    {
      ok: false,
      error: 'signal_sdp_invalid',
    },
  );

  // Custom type mismatch & non-string error codes
  assert.deepEqual(
    validateSdpPayload(
      { type: 'answer', sdp: 'v=0' },
      {
        expectedType: 'offer',
        maxLength: 64,
        typeMismatchError: 'signal_sdp_type_mismatch',
        nonStringError: 'signal_sdp_size_invalid',
      },
    ),
    {
      ok: false,
      error: 'signal_sdp_type_mismatch',
    },
  );
  assert.deepEqual(
    validateSdpPayload(
      { type: 'offer', sdp: null },
      {
        expectedType: 'offer',
        maxLength: 64,
        typeMismatchError: 'signal_sdp_type_mismatch',
        nonStringError: 'signal_sdp_size_invalid',
      },
    ),
    {
      ok: false,
      error: 'signal_sdp_size_invalid',
    },
  );

  // Empty and oversized SDP
  assert.deepEqual(
    validateSdpPayload({ type: 'offer', sdp: '' }, { expectedType: 'offer', maxLength: 64 }),
    {
      ok: false,
      error: 'signal_sdp_size_invalid',
    },
  );
  assert.deepEqual(
    validateSdpPayload(
      { type: 'offer', sdp: 'a'.repeat(65) },
      { expectedType: 'offer', maxLength: 64 },
    ),
    {
      ok: false,
      error: 'signal_sdp_size_invalid',
    },
  );
});

test('validateIceCandidatePayload enforces null pass-through, candidate bounds, sdpMid, and sdpMLineIndex', () => {
  // Null end-of-candidates pass-through
  assert.deepEqual(validateIceCandidatePayload(null, { maxLength: 128 }), {
    ok: true,
    candidate: null,
  });

  // Non-object rejected
  assert.deepEqual(validateIceCandidatePayload(undefined, { maxLength: 128 }), {
    ok: false,
    error: 'signal_ice_invalid',
  });
  assert.deepEqual(validateIceCandidatePayload('candidate:1', { maxLength: 128 }), {
    ok: false,
    error: 'signal_ice_invalid',
  });

  // Non-string or oversized candidate string
  assert.deepEqual(validateIceCandidatePayload({}, { maxLength: 128 }), {
    ok: false,
    error: 'signal_ice_size_invalid',
  });
  assert.deepEqual(
    validateIceCandidatePayload({ candidate: 'c'.repeat(129) }, { maxLength: 128 }),
    {
      ok: false,
      error: 'signal_ice_size_invalid',
    },
  );

  // Optional sdpMid / sdpMLineIndex normalized to null
  assert.deepEqual(validateIceCandidatePayload({ candidate: '' }, { maxLength: 128 }), {
    ok: true,
    candidate: {
      candidate: '',
      sdpMid: null,
      sdpMLineIndex: null,
    },
  });

  // Boundary values for sdpMid and sdpMLineIndex
  assert.deepEqual(
    validateIceCandidatePayload(
      {
        candidate: 'c'.repeat(128),
        sdpMid: 'm'.repeat(WEBRTC_SDP_MID_MAX_LENGTH),
        sdpMLineIndex: WEBRTC_SDP_MLINE_INDEX_MAX,
      },
      { maxLength: 128 },
    ),
    {
      ok: true,
      candidate: {
        candidate: 'c'.repeat(128),
        sdpMid: 'm'.repeat(WEBRTC_SDP_MID_MAX_LENGTH),
        sdpMLineIndex: WEBRTC_SDP_MLINE_INDEX_MAX,
      },
    },
  );

  // Invalid sdpMid
  assert.deepEqual(validateIceCandidatePayload({ candidate: 'c', sdpMid: 0 }, { maxLength: 128 }), {
    ok: false,
    error: 'signal_ice_invalid',
  });
  assert.deepEqual(
    validateIceCandidatePayload(
      { candidate: 'c', sdpMid: 'm'.repeat(WEBRTC_SDP_MID_MAX_LENGTH + 1) },
      { maxLength: 128 },
    ),
    {
      ok: false,
      error: 'signal_ice_invalid',
    },
  );

  // Invalid sdpMLineIndex
  assert.deepEqual(
    validateIceCandidatePayload({ candidate: 'c', sdpMLineIndex: -1 }, { maxLength: 128 }),
    {
      ok: false,
      error: 'signal_ice_invalid',
    },
  );
  assert.deepEqual(
    validateIceCandidatePayload(
      { candidate: 'c', sdpMLineIndex: WEBRTC_SDP_MLINE_INDEX_MAX + 1 },
      { maxLength: 128 },
    ),
    {
      ok: false,
      error: 'signal_ice_invalid',
    },
  );
  assert.deepEqual(
    validateIceCandidatePayload({ candidate: 'c', sdpMLineIndex: 1.5 }, { maxLength: 128 }),
    {
      ok: false,
      error: 'signal_ice_invalid',
    },
  );
  assert.deepEqual(
    validateIceCandidatePayload({ candidate: 'c', sdpMLineIndex: '0' }, { maxLength: 128 }),
    {
      ok: false,
      error: 'signal_ice_invalid',
    },
  );
});
