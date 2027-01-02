import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { performance } from 'node:perf_hooks';
import { promisify } from 'node:util';
import { WebSocket, WebSocketServer } from 'ws';
import {
  CHAT_IMAGE_MAX_BYTES,
  CHAT_IMAGE_ROOM_MAX_BYTES,
  getChatAttachmentKind,
  isAllowedChatImageMime,
  isValidChatAssetId,
  normalizeChatAttachmentAlt,
  normalizeChatImageDimension,
  resolveChatAttachmentMime,
  sanitizeChatAttachmentFilename,
} from '../shared/chat-attachments.js';
import {
  computeGroupDmKey,
  MAX_GROUP_DM_RECIPIENTS,
  normalizeRecipientIds,
} from '../shared/chat-dm.js';
import { extractFirstExternalUrl, normalizeLinkPreview } from '../shared/chat-link-preview.js';
import {
  CHAT_EDIT_WINDOW_MS,
  CHAT_PIN_LIMIT,
  CHAT_REACTION_RETENTION_LIMIT,
  CHAT_SNIPPET_MAX_LENGTH,
  isValidChatReactionEmoji,
  truncateChatSnippet,
} from '../shared/chat-reactions.js';
import { sanitizeChatText, validateChatText } from '../shared/chat-validation.js';
import { sanitizeInvitePayload } from '../shared/invite.js';
import {
  buildMeetingWhiteboardTemplateItems,
  clampMeetingTimerDurationMs,
  computeMeetingTimerRemainingMs,
  computeMeetingWatchPositionSec,
  createEmptyMeetingNotes,
  createEmptyMeetingWhiteboard,
  createIdleMeetingTimer,
  createIdleMeetingWatch,
  createMeetingWhiteboardPage,
  detectImageMimeFromMagicBytes,
  getMeetingWhiteboardTemplate,
  isAllowedMeetingDeckImageMime,
  MEETING_DECK_MAX_MARKDOWN_BYTES,
  MEETING_DECK_MAX_SLIDES,
  MEETING_DECK_MAX_TOTAL_BYTES,
  MEETING_DEFAULT_SLIDE_COUNT,
  MEETING_SCREEN_MAX_SHARERS,
  MEETING_SCREEN_MAX_VIEWERS,
  MEETING_SCREEN_WS_MAX_PAYLOAD_BYTES,
  MEETING_SCREEN_WS_NON_SIGNAL_MAX_BYTES,
  MEETING_SLIDE_ALT_MAX_LENGTH,
  MEETING_SLIDE_TITLE_MAX_LENGTH,
  MEETING_WHITEBOARD_ASSETS_MAX_PEER_BYTES,
  MEETING_WHITEBOARD_ASSETS_MAX_ROOM_BYTES,
  MEETING_WHITEBOARD_ASSETS_MAX_SPOT_BYTES,
  MEETING_WHITEBOARD_IMAGE_MAX_BYTES,
  MEETING_WHITEBOARD_IMAGE_MAX_DIM,
  MEETING_WHITEBOARD_MAX_HISTORY,
  MEETING_WHITEBOARD_MAX_ITEMS,
  MEETING_WHITEBOARD_MAX_PAGES,
  MEETING_WHITEBOARD_MAX_STROKES,
  MEETING_WHITEBOARD_VIEWPORT_SYNC_MIN_INTERVAL_MS,
  normalizeMeetingDeckTitle,
  normalizeMeetingSlideText,
  normalizeMeetingWhiteboardImageAlt,
  normalizeMeetingWhiteboardPageTitle,
  parseIceServersConfig,
  parseMarkdownSlideDeck,
  parseMeetingWhiteboardAssetUrl,
  resolveMeetingWhiteboardPage,
  validateMeetingNotesDraft,
  validateMeetingPointerCoords,
  validateMeetingScreenAction,
  validateMeetingScreenAnnotation,
  validateMeetingScreenSignal,
  validateMeetingWatchAction,
  validateMeetingWhiteboardCursor,
  validateMeetingWhiteboardItem,
  validateMeetingWhiteboardItemPatch,
  validateMeetingWhiteboardStroke,
  validateMeetingWhiteboardViewport,
  validatePollDraft,
  validateTextSlideDeck,
} from '../shared/meeting.js';
import {
  CREDIT_SPEED_MARGIN,
  FLOOR_EPSILON,
  MAX_CREDIT,
  SIT_MOVE_TOLERANCE,
  SWEEP_RISE,
  SWEEP_SPACING,
} from '../shared/movement-constants.js';
import {
  allTransitPlatforms,
  canStand,
  benches as districtBenches,
  findStandableOffset,
  floorAt,
  moveFloor,
  RUN_SPEED,
  resolveSlidingStep,
  spawns,
  spots,
} from '../shared/navigation.js';
import { quantizeMoveCoord } from '../shared/navigation-shared.js';
import {
  CUSTOM_STATUS_TEXT_MAX,
  isStatusExpired,
  isValidCustomStatusEmoji,
  isValidPresenceStatus,
  MAX_STATUS_AUTO_CLEAR_MS,
  normalizeCustomStatusEmoji,
  normalizeCustomStatusText,
  normalizePresenceStatus,
  normalizeStatusExpiresAt,
} from '../shared/presence.js';
import { normalizeVisitorProfile, visitorProfilesEqual } from '../shared/profile.js';
import {
  DEFAULT_ROOM_ID,
  isAutoOverflowRoom,
  isOverflowRoomId,
  isValidRoomId,
} from '../shared/rooms.js';
import {
  computeBenchSlotPose,
  getBenchSeatMetadata,
  isWithinBenchSitRange,
  normalizeSitDrop,
  STANDARD_SIT_BODY_DROP,
} from '../shared/seating.js';
import {
  findVehiclePlatform,
  getTransitVehicle,
  isPositionOnVehicleRoute,
  TROLLEY_SPECS,
} from '../shared/transit.js';
import {
  directionalVoiceVolume,
  getPrivateVoiceZones,
  getSpotlightVoiceZones,
  PRIVATE_ZONE_FLOOR_TOLERANCE,
  resolvePrivateVoiceZone,
  resolveSpotlightVoiceZone,
  VOICE_BACKLOG,
  VOICE_FRAME_MS,
  VOICE_HEADER_BYTES,
  VOICE_ID_BYTES,
  VOICE_SAMPLES,
} from '../shared/voice.js';
import {
  isWebcamSignalType,
  validateCameraStateMessage,
  validateWebcamRtcSignal,
} from '../shared/webcam.js';
import { listenerAuthorities } from './addresses.js';
import { createJsonValidator } from './json-validator.js';
import { createLinkPreviewService } from './link-preview.js';

const CHAT_INTERVAL = 420;
const CHAT_HISTORY_LIMIT = 30;
const CHAT_REACT_INTERVAL = 250;
const CHAT_REACT_BURST = 6;
const CHAT_EDIT_INTERVAL = 500;
const CHAT_EDIT_BURST = 4;
const CHAT_DELETE_INTERVAL = 500;
const CHAT_DELETE_BURST = 4;
const CHAT_PIN_INTERVAL = 500;
const CHAT_PIN_BURST = 4;
const CHAT_IMAGE_UPLOAD_INTERVAL = 1_500;
const CHAT_IMAGE_UPLOAD_BURST = 3;
const CHAT_IMAGE_MAX_UNATTACHED_PER_PEER = 1;
const CHAT_IMAGE_MAX_ATTACHED_BYTES_PER_PEER = 4 * 1024 * 1024;
const CHAT_LINK_PREVIEW_PEER_INTERVAL = 3_000;
const CHAT_LINK_PREVIEW_PEER_BURST = 3;
const CHAT_LINK_PREVIEW_ROOM_INTERVAL = 1_000;
const CHAT_LINK_PREVIEW_ROOM_BURST = 8;
const CHAT_MESSAGE_ID_MAX = 64;
const EMOTE_INTERVAL = 1000;
const TELEPORT_INTERVAL = 3000;
const RESPAWN_INTERVAL = 1000;
const SPOT_TELEPORT_RADII = [0, 1.0, 1.5, 2.2, 3.0];
const PLAYER_TELEPORT_RADII = [1.5, 2.2, 3.0, 1.0, 0];
const SPOTS_BY_ID = new Map(spots.map((spot) => [spot.id, spot]));
const TRANSIT_PLATFORMS_BY_ID = new Map(
  allTransitPlatforms().map((platform) => [platform.id, platform]),
);
const MEETING_SPOTS = getPrivateVoiceZones(spots);
const SPOTLIGHT_SPOTS = getSpotlightVoiceZones(spots);
const NEARBY_LISTENER_VOLUME_OPTS = {
  heightDifference: 0,
  zones: MEETING_SPOTS,
  senderZone: null,
  listenerZone: null,
  spotlightZones: SPOTLIGHT_SPOTS,
  senderSpotlight: null,
};
const VOICE_FRAME_BYTES = VOICE_HEADER_BYTES + VOICE_SAMPLES;
const VOICE_FRAMES_BY_VOLUME = new Array(256).fill(null);
const TOUCHED_VOICE_VOLUMES = new Uint8Array(256);
const MEETING_SLIDE_INTERVAL = 500;
const MEETING_SLIDE_BURST = 3;
const MEETING_DECK_INTERVAL = 1_500;
const MEETING_DECK_BURST = 3;
const MEETING_POLL_INTERVAL = 400;
const MEETING_POLL_BURST = 4;
const MEETING_TIMER_INTERVAL = 400;
const MEETING_TIMER_BURST = 4;
const MEETING_WATCH_INTERVAL = 400;
const MEETING_WATCH_BURST = 6;
const MEETING_NOTES_INTERVAL = 600;
const MEETING_NOTES_BURST = 4;
const MEETING_WHITEBOARD_INTERVAL = 120;
const MEETING_WHITEBOARD_BURST = 8;
const MEETING_WHITEBOARD_CURSOR_INTERVAL = 40;
const MEETING_WHITEBOARD_CURSOR_BURST = 24;
const MEETING_WHITEBOARD_SYNC_CHUNK_MAX_BYTES = 32 * 1024;
const MEETING_WHITEBOARD_SYNC_CHUNK_MAX_STROKES = 16;
const MEETING_WHITEBOARD_SYNC_MAX_BUFFERED = 48 * 1024;
const MEETING_WHITEBOARD_SYNC_DRAIN_POLL_MS = 10;
const WHITEBOARD_SYNC_ENVELOPE_MIN_BYTES = 200;
const WHITEBOARD_SYNC_PAGE_MIN_BYTES = 44;
const WHITEBOARD_SYNC_STROKE_MIN_BYTES = 62;
const WHITEBOARD_SYNC_POINT_MIN_BYTES = 5;
const WHITEBOARD_SYNC_ITEM_MIN_BYTES = 77;
const MEETING_POINTER_INTERVAL = 50;
const MEETING_POINTER_BURST = 12;
const MEETING_SCREEN_CONTROL_INTERVAL = 500;
const MEETING_SCREEN_CONTROL_BURST = 4;
const MEETING_SCREEN_SIGNAL_INTERVAL = 40;
const MEETING_SCREEN_SIGNAL_BURST = 48;
const MEETING_SCREEN_ANNOTATION_INTERVAL = 40;
const MEETING_SCREEN_ANNOTATION_BURST = 24;
const MEETING_NOTES_FEEDBACK_HALO = 4;
const MEETING_SCREEN_VISIBILITY_HALO = 24;
const MEETING_SPOT_FLOOR_TOLERANCE = PRIVATE_ZONE_FLOOR_TOLERANCE;
const EMOTES = new Set(['wave', 'clap', 'cheer', 'heart', 'dance', 'confetti']);
const MOVE_INTERVAL = 40;
const MOVE_BURST = 3;
const TRANSIT_INTERVAL = 250;
const TRANSIT_BURST = 4;
const SPEAKING_INTERVAL = 120;
const SPEAKING_BURST = 4;
const VOICE_CAPTION_INTERVAL = 250;
const VOICE_CAPTION_BURST = 6;
const VOICE_CAPTION_MAX_LENGTH = 240;
const VOICE_CAPTION_RAW_MAX_LENGTH = 1024;
const MIC_INTERVAL = 250;
const MIC_BURST = 4;
const STATUS_INTERVAL = 400;
const STATUS_BURST = 4;
const PROFILE_INTERVAL = 500;
const PROFILE_BURST = 4;
const QUIET_INTERVAL = 250;
const QUIET_BURST = 4;
const BLOCK_PEER_INTERVAL = 250;
const BLOCK_PEER_BURST = 4;
const CAMERA_STATE_INTERVAL = 250;
const CAMERA_STATE_BURST = 6;
const WEBCAM_RTC_SIGNAL_INTERVAL = 50;
const WEBCAM_RTC_SIGNAL_BURST = 40;
const RAISE_HAND_INTERVAL = 250;
const RAISE_HAND_BURST = 4;
const RING_GLOBAL_COOLDOWN_MS = 5_000;
const RING_TARGET_COOLDOWN_MS = 15_000;
const FOLLOW_INVITE_GLOBAL_COOLDOWN_MS = 5_000;
const FOLLOW_INVITE_TARGET_COOLDOWN_MS = 15_000;
const FOLLOW_INVITE_TOAST_TTL_MS = 60_000;
const FOLLOW_INVITE_RESPONSE_TTL_MS = 600_000;
const GATHER_ALL_COOLDOWN_MS = 30_000;
const MAX_RING_TARGET_TRACKED = 64;
const TYPING_INTERVAL = 400;
const TYPING_BURST = 4;
const PING_INTERVAL = 2_000;
const PING_BURST = 3;
const ROOM_SETTINGS_INTERVAL = 500;
const ROOM_SETTINGS_BURST = 4;
const HOST_MODERATION_INTERVAL = 400;
const HOST_MODERATION_BURST = 6;
const KICK_COOLDOWN_MS = 5 * 60_000;
const MAX_KICKED_IPS = 128;
const MAX_COHOSTS = 5;
const DEFAULT_MAX_SPOTLIGHT_SPEAKERS = 3;
const HOST_SPOTLIGHT_MARKER = Object.freeze({ id: 'host-spotlight', hostSpotlight: true });
const MAX_BANNED_ENTRIES = 128;
const MAX_PENDING_KNOCKS_PER_ROOM = 16;
const KNOCK_TTL_MS = 60_000;
const KNOCK_ADMISSION_TTL_MS = 45_000;
const KNOCK_DENY_COOLDOWN_MS = 10_000;
const KNOCK_RATE_INTERVAL_MS = 5_000;
const KNOCK_RATE_BURST = 3;
const MAX_KNOCK_DENY_IPS = 64;
const MEETING_ZONE_LOCK_INTERVAL = 500;
const MEETING_ZONE_LOCK_BURST = 4;
const MAX_PENDING_KNOCKS_PER_ZONE = 8;
const ZONE_KNOCK_TTL_MS = 45_000;
const ZONE_KNOCK_DENY_COOLDOWN_MS = 10_000;
const ZONE_KNOCK_RATE_INTERVAL_MS = 5_000;
const ZONE_KNOCK_RATE_BURST = 3;
const MEETING_ZONE_KNOCK_HALO = 4;
const PASSCODE_UPDATE_INTERVAL = 2_000;
const PASSCODE_UPDATE_BURST = 2;
const MAX_CONCURRENT_SCRYPT = 2;
const PASSCODE_MAX_LENGTH = 64;
const ROOM_TOPIC_MAX_LENGTH = 160;
const OCCUPANT_PREVIEW_LIMIT = 4;
const MAX_BLOCKED_PEERS = 64;
const PEER_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const POSE_EPSILON = 1e-4;
const MOVE_BACKLOG = 16 * 1024;
const MAX_BACKLOG = 64 * 1024;
const VOICE_BURST = 5;
const TEXT_FRAME_OPTIONS = { binary: false };
const MAX_ROOMS = 8;
const ROOM_CAPACITY = spawns.length;
const MAX_CONNECTIONS = ROOM_CAPACITY * MAX_ROOMS + 32;
const MAX_CONNECTIONS_PER_IP = 6;
const MAX_PLAYERS_PER_IP = 4;
// Allow slow clients (e.g. software WebGL blocking the main thread around the join click)
// to finish sending their join message after the socket opens.
const PRE_JOIN_TIMEOUT_MS = 30_000;
const HEARTBEAT_INTERVAL_MS = 15_000;
const MAX_MISSED_PONGS = 2;
const RESUME_TTL_MS = 60_000;
const ROOM_IDLE_TTL_MS = 5_000;
const JOIN_RATE_INTERVAL_MS = 2_000;
const JOIN_RATE_BURST = 8;
const MAX_JOIN_RATE_ENTRIES = 1_024;
export const DEFAULT_FORWARDED_IP_HEADER = 'x-forwarded-for';
export const DEFAULT_MAX_BINARY_ASSET_MEMORY_BYTES = 96 * 1024 * 1024;
const COLORS = ['#e66559', '#52c6b2', '#e8b357', '#a488e6', '#65a7eb', '#df79b1'];
const INVITE_RING_RADII = [0.9, 1.35, 1.85, 2.4, 3.0, 3.5];
const INVITE_RING_SAMPLES = 16;
const INVITE_PLAYER_SPACING = 0.85;
const INVITE_MAX_FLOOR_DELTA = 1.5;

function normalizeAngle(angle) {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

function samePose(
  player,
  x,
  north,
  floor,
  angle,
  sitting = Boolean(player.sitting),
  sitDrop = player.sitDrop,
) {
  const prevSitDrop = player.sitting
    ? normalizeSitDrop(player.sitDrop, STANDARD_SIT_BODY_DROP)
    : STANDARD_SIT_BODY_DROP;
  const nextSitDrop = sitting
    ? normalizeSitDrop(sitDrop, STANDARD_SIT_BODY_DROP)
    : STANDARD_SIT_BODY_DROP;
  return (
    Math.abs(x - player.x) <= POSE_EPSILON &&
    Math.abs(north - player.north) <= POSE_EPSILON &&
    Math.abs(floor - player.floor) <= POSE_EPSILON &&
    Math.abs(normalizeAngle(angle - player.angle)) <= POSE_EPSILON &&
    Boolean(player.sitting) === Boolean(sitting) &&
    Math.abs(prevSitDrop - nextSitDrop) <= POSE_EPSILON
  );
}

function decodeValidatedImageUpload(
  input,
  { isAllowedMime, maxBytes, invalidError, tooLargeError },
) {
  const declaredMime = typeof input.mimeType === 'string' ? input.mimeType.trim() : '';
  if (declaredMime && !isAllowedMime(declaredMime)) {
    return { ok: false, response: { status: 415, error: 'unsupported_media_type' } };
  }
  const buffer = input.buffer;
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { ok: false, response: { status: 400, error: invalidError } };
  }
  if (buffer.length > maxBytes) {
    return { ok: false, response: { status: 413, error: tooLargeError } };
  }
  const detectedMime = detectImageMimeFromMagicBytes(buffer);
  if (!detectedMime || (declaredMime && declaredMime !== detectedMime)) {
    return { ok: false, response: { status: 415, error: 'unsupported_media_type' } };
  }
  return { ok: true, buffer, mimeType: detectedMime };
}

function parseImageDimensionsFromBuffer(buffer, mimeType) {
  if (!Buffer.isBuffer(buffer)) return null;
  if (mimeType === 'image/png' && buffer.length >= 24) {
    const width = buffer.readUInt32BE(16);
    const height = buffer.readUInt32BE(20);
    if (width >= 1 && height >= 1) return { width, height };
    return null;
  }
  if (mimeType === 'image/jpeg' && buffer.length >= 4) {
    let offset = 2;
    while (offset + 9 < buffer.length) {
      if (buffer[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      while (offset < buffer.length && buffer[offset] === 0xff) offset += 1;
      if (offset >= buffer.length) break;
      const marker = buffer[offset];
      offset += 1;
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
        continue;
      }
      if (offset + 2 > buffer.length) break;
      const length = buffer.readUInt16BE(offset);
      if (length < 2 || offset + length > buffer.length) break;
      const isSof =
        marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isSof && offset + 7 <= buffer.length) {
        const height = buffer.readUInt16BE(offset + 3);
        const width = buffer.readUInt16BE(offset + 5);
        if (width >= 1 && height >= 1) return { width, height };
        return null;
      }
      offset += length;
    }
    return null;
  }
  if (mimeType === 'image/webp' && buffer.length >= 30) {
    const chunk = buffer.toString('ascii', 12, 16);
    if (chunk === 'VP8 ' && buffer.length >= 30) {
      const width = buffer.readUInt16LE(26) & 0x3fff;
      const height = buffer.readUInt16LE(28) & 0x3fff;
      if (width >= 1 && height >= 1) return { width, height };
    } else if (chunk === 'VP8L' && buffer.length >= 25) {
      const bits = buffer.readUInt32LE(21);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >> 14) & 0x3fff) + 1;
      if (width >= 1 && height >= 1) return { width, height };
    } else if (chunk === 'VP8X' && buffer.length >= 30) {
      const width = 1 + (buffer[24] | (buffer[25] << 8) | (buffer[26] << 16));
      const height = 1 + (buffer[27] | (buffer[28] << 8) | (buffer[29] << 16));
      if (width >= 1 && height >= 1) return { width, height };
    }
  }
  return null;
}

function normalizeWhiteboardImageDim(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  if (rounded < 1 || rounded > MEETING_WHITEBOARD_IMAGE_MAX_DIM) return null;
  return rounded;
}

const OOXML_MIMES = new Set([
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
]);

const TEXT_DOCUMENT_MIMES = new Set([
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/json',
]);

const UTF8_FATAL_DECODER = new TextDecoder('utf-8', { fatal: true });

function hasPdfMagicBytes(buffer) {
  return (
    buffer.length >= 5 &&
    buffer[0] === 0x25 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x44 &&
    buffer[3] === 0x46 &&
    buffer[4] === 0x2d
  );
}

function hasZipMagicBytes(buffer) {
  return (
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04
  );
}

async function decodeValidatedChatAssetUpload(
  input,
  { maxBytes, invalidError, tooLargeError, jsonValidator = null },
) {
  const rawDeclaredMime = typeof input.mimeType === 'string' ? input.mimeType.trim() : '';
  const rawFilename = typeof input.filename === 'string' ? input.filename.trim() : '';
  const resolvedMime = resolveChatAttachmentMime(rawDeclaredMime, rawFilename);
  if (rawDeclaredMime && !resolvedMime) {
    return { ok: false, response: { status: 415, error: 'unsupported_media_type' } };
  }
  const buffer = input.buffer;
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { ok: false, response: { status: 400, error: invalidError } };
  }
  if (buffer.length > maxBytes) {
    return { ok: false, response: { status: 413, error: tooLargeError } };
  }

  if (!resolvedMime || isAllowedChatImageMime(resolvedMime)) {
    const detectedImageMime = detectImageMimeFromMagicBytes(buffer);
    if (detectedImageMime && (!resolvedMime || resolvedMime === detectedImageMime)) {
      return { ok: true, buffer, mimeType: detectedImageMime, kind: 'image' };
    }
    if (!resolvedMime && hasPdfMagicBytes(buffer)) {
      return { ok: true, buffer, mimeType: 'application/pdf', kind: 'file' };
    }
    return { ok: false, response: { status: 415, error: 'unsupported_media_type' } };
  }

  if (resolvedMime === 'application/pdf') {
    if (!hasPdfMagicBytes(buffer)) {
      return { ok: false, response: { status: 415, error: 'unsupported_media_type' } };
    }
    return { ok: true, buffer, mimeType: resolvedMime, kind: 'file' };
  }

  if (OOXML_MIMES.has(resolvedMime)) {
    if (!hasZipMagicBytes(buffer)) {
      return { ok: false, response: { status: 415, error: 'unsupported_media_type' } };
    }
    return { ok: true, buffer, mimeType: resolvedMime, kind: 'file' };
  }

  if (TEXT_DOCUMENT_MIMES.has(resolvedMime)) {
    if (buffer.includes(0)) {
      return { ok: false, response: { status: 422, error: 'invalid_utf8_encoding' } };
    }
    if (resolvedMime === 'application/json') {
      if (jsonValidator) {
        const validation = await jsonValidator.validateJsonBuffer(buffer);
        if (!validation.ok) {
          if (validation.reason === 'invalid_json') {
            try {
              UTF8_FATAL_DECODER.decode(buffer);
            } catch {
              return { ok: false, response: { status: 422, error: 'invalid_utf8_encoding' } };
            }
            return { ok: false, response: { status: 422, error: 'invalid_json_syntax' } };
          }
          if (validation.reason === 'queue_full') {
            return { ok: false, response: { status: 503, error: 'validation_busy' } };
          }
          if (validation.reason === 'timeout') {
            return { ok: false, response: { status: 503, error: 'validation_timeout' } };
          }
          return { ok: false, response: { status: 503, error: 'unavailable' } };
        }
        return { ok: true, buffer, mimeType: resolvedMime, kind: 'file' };
      }
      let decodedText;
      try {
        decodedText = UTF8_FATAL_DECODER.decode(buffer);
      } catch {
        return { ok: false, response: { status: 422, error: 'invalid_utf8_encoding' } };
      }
      try {
        JSON.parse(decodedText);
      } catch {
        return { ok: false, response: { status: 422, error: 'invalid_json_syntax' } };
      }
      return { ok: true, buffer, mimeType: resolvedMime, kind: 'file' };
    }
    try {
      UTF8_FATAL_DECODER.decode(buffer);
    } catch {
      return { ok: false, response: { status: 422, error: 'invalid_utf8_encoding' } };
    }
    return { ok: true, buffer, mimeType: resolvedMime, kind: 'file' };
  }

  return { ok: false, response: { status: 415, error: 'unsupported_media_type' } };
}

export function createTokenBucket(burst, interval, updatedAt, tokens = burst) {
  return { burst, interval, tokens, updatedAt };
}

export function refillTokenBucket(bucket, now = performance.now()) {
  const elapsed = Math.max(0, now - bucket.updatedAt);
  bucket.tokens = Math.min(bucket.burst, bucket.tokens + elapsed / bucket.interval);
  bucket.updatedAt = now;
}

function hasToken(bucket, now = performance.now()) {
  refillTokenBucket(bucket, now);
  return bucket.tokens >= 1;
}

function takeToken(bucket) {
  bucket.tokens -= 1;
}

export function consumeToken(bucket, now = performance.now()) {
  if (!hasToken(bucket, now)) return false;
  takeToken(bucket);
  return true;
}

export function createIpRateLimiter(intervalMs, burst, maxEntries) {
  const entries = new Map();

  function prune(now = performance.now(), limit = maxEntries) {
    if (intervalMs <= 0 || burst <= 0) {
      entries.clear();
      return;
    }
    for (const [ip, bucket] of entries) {
      refillTokenBucket(bucket, now);
      if (bucket.tokens >= bucket.burst) {
        entries.delete(ip);
      }
    }
    while (entries.size > limit) {
      const oldestIp = entries.keys().next().value;
      if (oldestIp === undefined) break;
      entries.delete(oldestIp);
    }
  }

  function consume(ip, now = performance.now()) {
    if (intervalMs <= 0 || burst <= 0) return true;
    let bucket = entries.get(ip);
    if (bucket) {
      entries.delete(ip);
      entries.set(ip, bucket);
    } else {
      if (entries.size >= maxEntries) {
        prune(now, maxEntries - 1);
      }
      bucket = createTokenBucket(burst, intervalMs, now);
      entries.set(ip, bucket);
    }
    return consumeToken(bucket, now);
  }

  function clear() {
    entries.clear();
  }

  return { consume, prune, clear };
}

function text(value, max) {
  if (typeof value !== 'string' || value.length > max) return '';
  return value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim();
}

export { sanitizeChatText };

function sanitizeVoiceCaptionText(value) {
  if (typeof value !== 'string' || value.length > VOICE_CAPTION_RAW_MAX_LENGTH) return '';
  const cleaned = value
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned.length > VOICE_CAPTION_MAX_LENGTH
    ? cleaned.slice(0, VOICE_CAPTION_MAX_LENGTH).trimEnd()
    : cleaned;
}

const KNOCK_TEXT_MAX_LENGTH = 120;

function sanitizeKnockText(value, maxLength = KNOCK_TEXT_MAX_LENGTH) {
  if (typeof value !== 'string') return '';
  const cleaned = value
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength).trimEnd() : cleaned;
}

function sanitizePasscode(value) {
  if (typeof value !== 'string' || value.length > PASSCODE_MAX_LENGTH) return '';
  return value.replace(/[\p{Cc}\p{Cf}]/gu, '').trim();
}

function isValidNullableString(value, maxLength) {
  return value === null || (typeof value === 'string' && value.length <= maxLength);
}

function createJoinRejection(errorCode, error, closeCode, extra = null) {
  const rejection =
    closeCode === undefined
      ? { room: null, errorCode, error }
      : { room: null, closeCode, errorCode, error };
  return extra ? { ...rejection, ...extra } : rejection;
}

async function runJoinScrypt(work) {
  try {
    return { ok: true, value: await work() };
  } catch (err) {
    if (err?.code === 'SCRYPT_RATE_LIMITED') {
      return {
        ok: false,
        rejection: createJoinRejection(
          'join_rate_limited',
          'Too many join attempts right now. Try again shortly.',
          1013,
        ),
      };
    }
    throw err;
  }
}

const scryptAsync = promisify(scrypt);

export async function hashPasscode(passcode, salt = randomBytes(16).toString('hex')) {
  const hash = await scryptAsync(passcode, salt, 32);
  return {
    salt,
    hash,
  };
}

export async function verifyPasscodeHash(passcode, salt, expectedHash) {
  if (!passcode || !salt || !expectedHash) return false;
  const derived = await scryptAsync(passcode, salt, 32);
  return derived.length === expectedHash.length && timingSafeEqual(derived, expectedHash);
}

function normalizeIp(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  const unmapped = trimmed.startsWith('::ffff:') ? trimmed.slice(7) : trimmed;
  return isIP(unmapped) ? unmapped : '';
}

function isLoopback(ip) {
  return ip === '127.0.0.1' || ip === '::1';
}

export function resolveClientIp(req, proxied, forwardedIpHeader) {
  const remote = normalizeIp(req.socket?.remoteAddress) || 'unknown';
  if (!proxied || !isLoopback(remote) || !forwardedIpHeader) return remote;
  const raw = req.headers[forwardedIpHeader];
  const header = Array.isArray(raw) ? raw.join(',') : raw;
  if (typeof header !== 'string' || !header.trim()) return remote;
  const parts = header.split(',');
  for (let i = parts.length - 1; i >= 0; i--) {
    const candidate = normalizeIp(parts[i]);
    if (candidate) return candidate;
  }
  return remote;
}

function increment(map, key) {
  map.set(key, (map.get(key) ?? 0) + 1);
}

function decrement(map, key) {
  const next = (map.get(key) ?? 0) - 1;
  if (next > 0) map.set(key, next);
  else map.delete(key);
}

function isValidPeerId(value) {
  return typeof value === 'string' && value.length === 36 && PEER_ID_RE.test(value);
}

function isPeerInviteAvailable(targetPeer) {
  return Boolean(targetPeer) && !targetPeer.player.quietMode && targetPeer.player.status !== 'busy';
}

function isPeerVoiceAvailableTo(targetPeer, senderId) {
  return !targetPeer.player.quietMode && !targetPeer.blockedIds.has(senderId);
}

function resolveEffectiveSenderSpotlight(peer) {
  if (!peer || peer.privateVoiceZone) return null;
  if (peer.spotlightVoiceZone) return peer.spotlightVoiceZone;
  return peer.hostSpotlight ? HOST_SPOTLIGHT_MARKER : null;
}

function forEachNearbyPeer(
  players,
  socket,
  peer,
  callback,
  maxBacklog = Infinity,
  directionalVolume = directionalVoiceVolume,
) {
  NEARBY_LISTENER_VOLUME_OPTS.senderZone = peer.privateVoiceZone ?? null;
  NEARBY_LISTENER_VOLUME_OPTS.senderSpotlight = resolveEffectiveSenderSpotlight(peer);
  for (const [target, listener] of players) {
    if (
      target === socket ||
      target.readyState !== WebSocket.OPEN ||
      target.bufferedAmount >= maxBacklog ||
      !isPeerVoiceAvailableTo(listener, peer.player.id)
    ) {
      continue;
    }
    NEARBY_LISTENER_VOLUME_OPTS.heightDifference = peer.player.floor - listener.player.floor;
    NEARBY_LISTENER_VOLUME_OPTS.listenerZone = listener.privateVoiceZone ?? null;
    const volume = directionalVolume(peer.player, listener.player, NEARBY_LISTENER_VOLUME_OPTS);
    if (volume <= 0) continue;
    callback(target, listener, volume);
  }
}

export function relayVoiceFrame(
  players,
  socket,
  peer,
  data,
  directionalVolume = directionalVoiceVolume,
) {
  let touchedCount = 0;
  NEARBY_LISTENER_VOLUME_OPTS.senderZone = peer.privateVoiceZone ?? null;
  NEARBY_LISTENER_VOLUME_OPTS.senderSpotlight = resolveEffectiveSenderSpotlight(peer);
  try {
    for (const [target, listener] of players) {
      if (
        target === socket ||
        target.readyState !== WebSocket.OPEN ||
        target.bufferedAmount >= VOICE_BACKLOG ||
        !isPeerVoiceAvailableTo(listener, peer.player.id)
      ) {
        continue;
      }
      NEARBY_LISTENER_VOLUME_OPTS.heightDifference = peer.player.floor - listener.player.floor;
      NEARBY_LISTENER_VOLUME_OPTS.listenerZone = listener.privateVoiceZone ?? null;
      const volume = directionalVolume(peer.player, listener.player, NEARBY_LISTENER_VOLUME_OPTS);
      if (volume <= 0) continue;
      let frame = VOICE_FRAMES_BY_VOLUME[volume];
      if (!frame) {
        frame = Buffer.allocUnsafe(VOICE_FRAME_BYTES);
        peer.idBytes.copy(frame, 0);
        frame[VOICE_ID_BYTES] = volume;
        data.copy(frame, VOICE_HEADER_BYTES);
        VOICE_FRAMES_BY_VOLUME[volume] = frame;
        TOUCHED_VOICE_VOLUMES[touchedCount++] = volume;
      }
      target.send(frame);
    }
  } finally {
    for (let i = 0; i < touchedCount; i += 1) {
      VOICE_FRAMES_BY_VOLUME[TOUCHED_VOICE_VOLUMES[i]] = null;
    }
  }
}

function isPeerAvailableTo(targetPeer, senderId) {
  return isPeerInviteAvailable(targetPeer) && !targetPeer.blockedIds.has(senderId);
}

function meetingSpotDistance(player, spot) {
  if (Math.abs(player.floor - spot.floor) > MEETING_SPOT_FLOOR_TOLERANCE) return null;
  const distance = Math.hypot(player.x - spot.x, player.north - spot.north);
  return distance <= spot.radius ? distance : null;
}

function isPlayerInMeetingNoteRadius(player, spot) {
  if (Math.abs(player.floor - spot.floor) > MEETING_SPOT_FLOOR_TOLERANCE) return false;
  const dx = player.x - spot.x;
  const dn = player.north - spot.north;
  const maxRadius = spot.radius + MEETING_NOTES_FEEDBACK_HALO;
  return dx * dx + dn * dn <= maxRadius * maxRadius;
}

function isPlayerInMeetingScreenRadius(player, spot) {
  if (Math.abs(player.floor - spot.floor) > MEETING_SPOT_FLOOR_TOLERANCE) return false;
  const dx = player.x - spot.x;
  const dn = player.north - spot.north;
  const maxRadius = spot.radius + MEETING_SCREEN_VISIBILITY_HALO;
  return dx * dx + dn * dn <= maxRadius * maxRadius;
}

export function estimateMeetingWhiteboardSingleFrameMinBytes(board) {
  if (!board || typeof board !== 'object') return WHITEBOARD_SYNC_ENVELOPE_MIN_BYTES;
  let minBytes = WHITEBOARD_SYNC_ENVELOPE_MIN_BYTES;
  const pages = Array.isArray(board.pages) ? board.pages : [];
  const activePageId = board.activePageId;
  let activePageMatched = false;

  const accumulateCollection = (strokes, items, multiplier) => {
    if (Array.isArray(strokes)) {
      for (let i = 0; i < strokes.length; i += 1) {
        const stroke = strokes[i];
        const pointCount = Array.isArray(stroke?.points) ? stroke.points.length : 0;
        const pointsBytes =
          pointCount > 0 ? pointCount * WHITEBOARD_SYNC_POINT_MIN_BYTES + (pointCount - 1) : 0;
        minBytes += (WHITEBOARD_SYNC_STROKE_MIN_BYTES + pointsBytes) * multiplier;
      }
    }
    if (Array.isArray(items)) {
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        const textBytes = typeof item?.text === 'string' ? item.text.length : 0;
        minBytes += (WHITEBOARD_SYNC_ITEM_MIN_BYTES + textBytes) * multiplier;
      }
    }
  };

  for (let p = 0; p < pages.length; p += 1) {
    const page = pages[p];
    minBytes += WHITEBOARD_SYNC_PAGE_MIN_BYTES;
    const isActive =
      !activePageMatched && (activePageId != null ? page?.id === activePageId : p === 0);
    if (isActive) activePageMatched = true;
    accumulateCollection(page?.strokes, page?.items, isActive ? 2 : 1);
  }

  if (!activePageMatched && pages.length > 0) {
    const fallback = pages[0];
    accumulateCollection(fallback?.strokes, fallback?.items, 1);
  } else if (pages.length === 0) {
    minBytes += WHITEBOARD_SYNC_PAGE_MIN_BYTES;
    accumulateCollection(board.strokes, board.items, 2);
  }

  return minBytes;
}

function serializeMeetingWhiteboardItem(item) {
  if (item.type === 'arrow') {
    return {
      id: item.id,
      type: 'arrow',
      x: item.x,
      y: item.y,
      x2: item.x2,
      y2: item.y2,
      color: item.color,
      text: item.text ?? '',
      authorId: item.authorId ?? null,
      authorName: item.authorName ?? '',
      createdAt: Number.isFinite(item.createdAt) ? item.createdAt : null,
      updatedAt: Number.isFinite(item.updatedAt) ? item.updatedAt : null,
    };
  }
  if (item.type === 'image') {
    return {
      id: item.id,
      type: 'image',
      x: item.x,
      y: item.y,
      w: item.w,
      h: item.h,
      color: item.color,
      text: item.text ?? '',
      assetUrl: item.assetUrl,
      naturalWidth: item.naturalWidth,
      naturalHeight: item.naturalHeight,
      alt: item.alt ?? '',
      authorId: item.authorId ?? null,
      authorName: item.authorName ?? '',
      createdAt: Number.isFinite(item.createdAt) ? item.createdAt : null,
      updatedAt: Number.isFinite(item.updatedAt) ? item.updatedAt : null,
    };
  }
  return {
    id: item.id,
    type: item.type,
    x: item.x,
    y: item.y,
    w: item.w,
    h: item.h,
    color: item.color,
    text: item.text ?? '',
    authorId: item.authorId ?? null,
    authorName: item.authorName ?? '',
    createdAt: Number.isFinite(item.createdAt) ? item.createdAt : null,
    updatedAt: Number.isFinite(item.updatedAt) ? item.updatedAt : null,
  };
}

function getWhiteboardItemAssetId(item) {
  if (item?.type !== 'image') return null;
  if (typeof item.assetId === 'string' && item.assetId) return item.assetId;
  if (typeof item.assetUrl !== 'string') return null;
  const parsed = parseMeetingWhiteboardAssetUrl(item.assetUrl);
  return parsed?.assetId ?? null;
}

function cloneServerWhiteboardItem(item) {
  const cloned = serializeMeetingWhiteboardItem(item);
  if (cloned.type === 'image') {
    const assetId = getWhiteboardItemAssetId(item);
    if (assetId) cloned.assetId = assetId;
  }
  return cloned;
}

function historyEntryReferencesImage(entry) {
  if (!entry) return false;
  return (
    entry.item?.type === 'image' || entry.before?.type === 'image' || entry.after?.type === 'image'
  );
}

function stringifyMeetingWhiteboardStroke(stroke) {
  return JSON.stringify({
    id: stroke.id,
    tool: stroke.tool,
    color: stroke.color,
    width: stroke.width,
    points: Array.isArray(stroke.points) ? stroke.points : [],
    authorId: stroke.authorId ?? null,
    authorName: stroke.authorName ?? '',
    createdAt: Number.isFinite(stroke.createdAt) ? stroke.createdAt : null,
  });
}

export function buildMeetingWhiteboardSyncChunks(spotId, board) {
  const pages =
    Array.isArray(board?.pages) && board.pages.length > 0
      ? board.pages
      : [
          {
            id: 'page-1',
            title: 'Page 1',
            strokes: Array.isArray(board?.strokes) ? board.strokes : [],
            items: Array.isArray(board?.items) ? board.items : [],
          },
        ];
  const pagesMeta = pages.map((page, index) => ({
    id: page.id,
    title: normalizeMeetingWhiteboardPageTitle(page.title, index),
  }));
  const pagesMetaJson = JSON.stringify(pagesMeta);
  const baseOverhead = 256 + Buffer.byteLength(pagesMetaJson, 'utf8');
  const activePage = pages.find((page) => page.id === board?.activePageId) ?? pages[0];
  const activePageId = activePage.id;
  const revision = Number.isInteger(board?.revision) && board.revision >= 0 ? board.revision : 0;
  const updatedById = board?.updatedById ?? null;
  const updatedByName = board?.updatedByName ?? '';
  const updatedAt = Number.isFinite(board?.updatedAt) ? board.updatedAt : null;

  const groups = [];
  let firstPageIdJson = null;
  for (let p = 0; p < pages.length; p += 1) {
    const page = pages[p];
    const pageIdJson = JSON.stringify(page.id);
    if (p === 0) firstPageIdJson = pageIdJson;
    const strokes = Array.isArray(page.strokes) ? page.strokes : [];
    const items = Array.isArray(page.items) ? page.items : [];
    let currentGroup = { pageIdJson, strokeJsons: [], itemJsons: [] };
    let currentBytes = baseOverhead;
    for (let i = 0; i < strokes.length; i += 1) {
      const strokeJson = stringifyMeetingWhiteboardStroke(strokes[i]);
      const strokeBytes = Buffer.byteLength(strokeJson, 'utf8') + 1;
      if (
        currentGroup.strokeJsons.length > 0 &&
        (currentGroup.strokeJsons.length >= MEETING_WHITEBOARD_SYNC_CHUNK_MAX_STROKES ||
          currentBytes + strokeBytes > MEETING_WHITEBOARD_SYNC_CHUNK_MAX_BYTES)
      ) {
        groups.push(currentGroup);
        currentGroup = { pageIdJson, strokeJsons: [], itemJsons: [] };
        currentBytes = baseOverhead;
      }
      currentGroup.strokeJsons.push(strokeJson);
      currentBytes += strokeBytes;
    }
    for (let i = 0; i < items.length; i += 1) {
      const itemJson = JSON.stringify(serializeMeetingWhiteboardItem(items[i]));
      const itemBytes = Buffer.byteLength(itemJson, 'utf8') + 1;
      if (
        (currentGroup.strokeJsons.length > 0 || currentGroup.itemJsons.length > 0) &&
        currentBytes + itemBytes > MEETING_WHITEBOARD_SYNC_CHUNK_MAX_BYTES
      ) {
        groups.push(currentGroup);
        currentGroup = { pageIdJson, strokeJsons: [], itemJsons: [] };
        currentBytes = baseOverhead;
      }
      currentGroup.itemJsons.push(itemJson);
      currentBytes += itemBytes;
    }
    if (currentGroup.strokeJsons.length > 0 || currentGroup.itemJsons.length > 0) {
      groups.push(currentGroup);
    }
  }
  if (groups.length === 0) {
    groups.push({
      pageIdJson: firstPageIdJson ?? JSON.stringify(pages[0].id),
      strokeJsons: [],
      itemJsons: [],
    });
  }
  const chunkCount = groups.length;
  const spotIdSegment = spotId !== undefined ? `,"spotId":${JSON.stringify(spotId)}` : '';
  const framePrefix = `{"type":"meeting_whiteboard","action":"sync"${spotIdSegment},"revision":${revision},"chunkIndex":`;
  const chunkCountSegment = `,"chunkCount":${chunkCount},"pageId":`;
  const metaSegment = `,"pagesMeta":${pagesMetaJson},"activePageId":${JSON.stringify(activePageId)},"strokes":[`;
  const itemsSegment = '],"items":[';
  const frameSuffix = `],"updatedById":${JSON.stringify(updatedById)},"updatedByName":${JSON.stringify(updatedByName)},"updatedAt":${JSON.stringify(updatedAt)}}`;
  return groups.map((group, chunkIndex) =>
    Buffer.from(
      `${framePrefix}${chunkIndex}${chunkCountSegment}${group.pageIdJson}${metaSegment}${group.strokeJsons.join(',')}${itemsSegment}${group.itemJsons.join(',')}${frameSuffix}`,
      'utf8',
    ),
  );
}

export function attachRoom(http, publicOrigin, options = {}) {
  const maxRooms = Math.max(1, options.maxRooms ?? MAX_ROOMS);
  const maxConnections =
    options.maxConnections ??
    (maxRooms === MAX_ROOMS ? MAX_CONNECTIONS : ROOM_CAPACITY * maxRooms + 32);
  const maxConnectionsPerIp = options.maxConnectionsPerIp ?? MAX_CONNECTIONS_PER_IP;
  const maxPlayersPerIp = options.maxPlayersPerIp ?? MAX_PLAYERS_PER_IP;
  const maxResumeSessions = options.maxResumeSessions ?? spawns.length;
  const maxResumeSessionsPerIp = options.maxResumeSessionsPerIp ?? maxPlayersPerIp;
  const joinRateIntervalMs = options.joinRateIntervalMs ?? JOIN_RATE_INTERVAL_MS;
  const joinRateBurst = options.joinRateBurst ?? Math.max(JOIN_RATE_BURST, maxPlayersPerIp);
  const maxJoinRateEntries = Math.max(1, options.maxJoinRateEntries ?? MAX_JOIN_RATE_ENTRIES);
  const preJoinTimeoutMs = options.preJoinTimeoutMs ?? PRE_JOIN_TIMEOUT_MS;
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? HEARTBEAT_INTERVAL_MS;
  const resumeTtlMs = options.resumeTtlMs ?? RESUME_TTL_MS;
  const roomIdleTtlMs = options.roomIdleTtlMs ?? ROOM_IDLE_TTL_MS;
  const chatEditWindowMs = options.chatEditWindowMs ?? CHAT_EDIT_WINDOW_MS;
  const teleportIntervalMs = options.teleportIntervalMs ?? TELEPORT_INTERVAL;
  const respawnIntervalMs =
    options.respawnIntervalMs ?? Math.min(RESPAWN_INTERVAL, teleportIntervalMs);
  const ringGlobalCooldownMs = options.ringGlobalCooldownMs ?? RING_GLOBAL_COOLDOWN_MS;
  const ringTargetCooldownMs = options.ringTargetCooldownMs ?? RING_TARGET_COOLDOWN_MS;
  const followInviteGlobalCooldownMs =
    options.followInviteGlobalCooldownMs ?? FOLLOW_INVITE_GLOBAL_COOLDOWN_MS;
  const followInviteTargetCooldownMs =
    options.followInviteTargetCooldownMs ?? FOLLOW_INVITE_TARGET_COOLDOWN_MS;
  const followInviteResponseTtlMs =
    options.followInviteResponseTtlMs ?? FOLLOW_INVITE_RESPONSE_TTL_MS;
  const followInviteToastTtlMs = Math.min(FOLLOW_INVITE_TOAST_TTL_MS, followInviteResponseTtlMs);
  const gatherAllCooldownMs = Math.max(0, options.gatherAllCooldownMs ?? GATHER_ALL_COOLDOWN_MS);
  const moveFlushIntervalMs = options.moveFlushIntervalMs ?? MOVE_INTERVAL;
  const passcodeUpdateIntervalMs = options.passcodeUpdateIntervalMs ?? PASSCODE_UPDATE_INTERVAL;
  const passcodeUpdateBurst = Math.max(1, options.passcodeUpdateBurst ?? PASSCODE_UPDATE_BURST);
  const kickCooldownMs = Math.max(0, options.kickCooldownMs ?? KICK_COOLDOWN_MS);
  const maxPendingKnocksPerRoom = Math.max(
    1,
    options.maxPendingKnocksPerRoom ?? MAX_PENDING_KNOCKS_PER_ROOM,
  );
  const knockTtlMs = Math.max(50, options.knockTtlMs ?? KNOCK_TTL_MS);
  const knockAdmissionTtlMs = Math.max(50, options.knockAdmissionTtlMs ?? KNOCK_ADMISSION_TTL_MS);
  const knockDenyCooldownMs = Math.max(0, options.knockDenyCooldownMs ?? KNOCK_DENY_COOLDOWN_MS);
  const knockRateIntervalMs = options.knockRateIntervalMs ?? KNOCK_RATE_INTERVAL_MS;
  const knockRateBurst = options.knockRateBurst ?? KNOCK_RATE_BURST;
  const maxPendingKnocksPerZone = Math.max(
    1,
    options.maxPendingKnocksPerZone ?? MAX_PENDING_KNOCKS_PER_ZONE,
  );
  const zoneKnockTtlMs = Math.max(50, options.zoneKnockTtlMs ?? ZONE_KNOCK_TTL_MS);
  const zoneKnockDenyCooldownMs = Math.max(
    0,
    options.zoneKnockDenyCooldownMs ?? ZONE_KNOCK_DENY_COOLDOWN_MS,
  );
  const zoneKnockRateIntervalMs = options.zoneKnockRateIntervalMs ?? ZONE_KNOCK_RATE_INTERVAL_MS;
  const zoneKnockRateBurst = Math.max(1, options.zoneKnockRateBurst ?? ZONE_KNOCK_RATE_BURST);
  const meetingWhiteboardIntervalMs =
    options.meetingWhiteboardIntervalMs ?? MEETING_WHITEBOARD_INTERVAL;
  const whiteboardImageMaxBytes = Math.max(
    1,
    options.whiteboardImageMaxBytes ?? MEETING_WHITEBOARD_IMAGE_MAX_BYTES,
  );
  const whiteboardAssetsMaxRoomBytes = Math.max(
    1,
    options.whiteboardAssetsMaxRoomBytes ?? MEETING_WHITEBOARD_ASSETS_MAX_ROOM_BYTES,
  );
  const whiteboardAssetsMaxSpotBytes = Math.min(
    whiteboardAssetsMaxRoomBytes,
    Math.max(1, options.whiteboardAssetsMaxSpotBytes ?? MEETING_WHITEBOARD_ASSETS_MAX_SPOT_BYTES),
  );
  const whiteboardAssetsMaxPeerBytes = Math.min(
    whiteboardAssetsMaxRoomBytes,
    Math.max(1, options.whiteboardAssetsMaxPeerBytes ?? MEETING_WHITEBOARD_ASSETS_MAX_PEER_BYTES),
  );
  const maxBinaryAssetMemoryBytes = Math.max(
    1,
    Number.isFinite(options.maxBinaryAssetMemoryBytes)
      ? Math.floor(options.maxBinaryAssetMemoryBytes)
      : DEFAULT_MAX_BINARY_ASSET_MEMORY_BYTES,
  );
  const meetingWhiteboardBurst = Math.max(
    1,
    options.meetingWhiteboardBurst ?? MEETING_WHITEBOARD_BURST,
  );
  const meetingWhiteboardCursorIntervalMs =
    options.meetingWhiteboardCursorIntervalMs ?? MEETING_WHITEBOARD_CURSOR_INTERVAL;
  const meetingWhiteboardCursorBurst = Math.max(
    1,
    options.meetingWhiteboardCursorBurst ?? MEETING_WHITEBOARD_CURSOR_BURST,
  );
  const maxConcurrentScrypt = Math.max(1, options.maxConcurrentScrypt ?? MAX_CONCURRENT_SCRYPT);
  const maxSpotlightSpeakers = Math.max(
    1,
    Number.isFinite(options.maxSpotlightSpeakers)
      ? Math.floor(options.maxSpotlightSpeakers)
      : DEFAULT_MAX_SPOTLIGHT_SPEAKERS,
  );
  const hashPasscodeFn = options.hashPasscode ?? hashPasscode;
  const verifyPasscodeHashFn = options.verifyPasscodeHash ?? verifyPasscodeHash;
  const forwardedIpHeader = (
    options.forwardedIpHeader ?? DEFAULT_FORWARDED_IP_HEADER
  ).toLowerCase();
  const resolveMoveFloor = options.moveFloor ?? moveFloor;
  const resolveFloorAt = options.floorAt ?? floorAt;
  const checkCanStand = options.canStand ?? canStand;
  const resolveStandableOffset = options.findStandableOffset ?? findStandableOffset;
  const roomBenches = Array.isArray(options.benches) ? options.benches : districtBenches;
  const benchById = new Map(
    roomBenches
      .filter((bench) => bench && typeof bench.id === 'string' && bench.id.length > 0)
      .map((bench) => [bench.id, bench]),
  );
  const resolveSlideStep = options.resolveSlidingStep ?? resolveSlidingStep;
  const useCustomMoveFloorForSlide = Boolean(options.moveFloor && !options.resolveSlidingStep);
  const checkVehicleRoute = options.isPositionOnVehicleRoute ?? isPositionOnVehicleRoute;
  const resolvePrivateZone = options.resolvePrivateVoiceZone ?? resolvePrivateVoiceZone;
  const resolveSpotlightZone = options.resolveSpotlightVoiceZone ?? resolveSpotlightVoiceZone;
  const computeDirectionalVoiceVolume = options.directionalVoiceVolume ?? directionalVoiceVolume;
  const iceServers = parseIceServersConfig(options.iceServers);
  const meetingScreenControlIntervalMs =
    options.meetingScreenControlIntervalMs ?? MEETING_SCREEN_CONTROL_INTERVAL;
  const meetingScreenControlBurst =
    options.meetingScreenControlBurst ?? MEETING_SCREEN_CONTROL_BURST;
  const meetingScreenSignalIntervalMs =
    options.meetingScreenSignalIntervalMs ?? MEETING_SCREEN_SIGNAL_INTERVAL;
  const meetingScreenSignalBurst = options.meetingScreenSignalBurst ?? MEETING_SCREEN_SIGNAL_BURST;
  const chatLinkPreviewPeerIntervalMs =
    options.chatLinkPreviewPeerIntervalMs ?? CHAT_LINK_PREVIEW_PEER_INTERVAL;
  const chatLinkPreviewPeerBurst = Math.max(
    1,
    options.chatLinkPreviewPeerBurst ?? CHAT_LINK_PREVIEW_PEER_BURST,
  );
  const chatLinkPreviewRoomIntervalMs =
    options.chatLinkPreviewRoomIntervalMs ?? CHAT_LINK_PREVIEW_ROOM_INTERVAL;
  const chatLinkPreviewRoomBurst = Math.max(
    1,
    options.chatLinkPreviewRoomBurst ?? CHAT_LINK_PREVIEW_ROOM_BURST,
  );
  const ownedLinkPreviewService = !options.linkPreviewService;
  const linkPreviewService =
    options.linkPreviewService ?? createLinkPreviewService(options.linkPreviewOptions);
  const ownedJsonValidator = !options.jsonValidator;
  const jsonValidator = options.jsonValidator ?? createJsonValidator(options.jsonValidatorOptions);
  const knownSameOrigins = new Set();
  if (publicOrigin?.origin) {
    knownSameOrigins.add(publicOrigin.origin.toLowerCase());
  }
  function getSameOrigins() {
    const origins = new Set(knownSameOrigins);
    const addr = http.address?.();
    if (addr && typeof addr === 'object' && addr.address && addr.port) {
      for (const authority of listenerAuthorities({
        localAddress: addr.address,
        localPort: addr.port,
      })) {
        origins.add(`http://${authority}`.toLowerCase());
      }
    }
    return origins;
  }
  const meetingScreenAnnotationIntervalMs =
    options.meetingScreenAnnotationIntervalMs ?? MEETING_SCREEN_ANNOTATION_INTERVAL;
  const meetingScreenAnnotationBurst =
    options.meetingScreenAnnotationBurst ?? MEETING_SCREEN_ANNOTATION_BURST;

  function refreshPeerVoiceZones(peer, isZoneAdmitted = null) {
    const candidate = resolvePrivateZone(peer.player, MEETING_SPOTS);
    const privateVoiceZone =
      candidate && (!isZoneAdmitted || isZoneAdmitted(candidate.id, peer.player.id))
        ? candidate
        : null;
    peer.privateVoiceZone = privateVoiceZone;
    peer.spotlightVoiceZone = privateVoiceZone
      ? null
      : resolveSpotlightZone(peer.player, SPOTLIGHT_SPOTS);
  }

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MEETING_SCREEN_WS_MAX_PAYLOAD_BYTES,
  });
  const rooms = new Map();
  const socketToRoom = new Map();
  const globalResumeSessions = new Map();
  const connectionsByIp = new Map();
  const playersByIp = new Map();
  const preJoinTimers = new Map();
  const missedPongs = new WeakMap();
  const dummyKnockSalt = randomBytes(16).toString('hex');
  const dummyKnockHash = randomBytes(32);
  let emptyRoomSeq = 0;
  let assetAccessSeq = 0;
  let activeScryptOps = 0;
  let closed = false;

  function nextAssetAccessSeq() {
    assetAccessSeq += 1;
    return assetAccessSeq;
  }

  function createScryptRateLimitError() {
    const err = new Error('Too many concurrent passcode operations.');
    err.code = 'SCRYPT_RATE_LIMITED';
    return err;
  }

  async function runBoundedScrypt(fn) {
    if (activeScryptOps >= maxConcurrentScrypt) {
      throw createScryptRateLimitError();
    }
    activeScryptOps += 1;
    try {
      return await fn();
    } finally {
      activeScryptOps -= 1;
    }
  }

  function hashPasscodeBounded(passcode, salt) {
    return runBoundedScrypt(() => hashPasscodeFn(passcode, salt));
  }

  function verifyPasscodeHashBounded(passcode, salt, expectedHash) {
    if (!passcode || !salt || !expectedHash) return Promise.resolve(false);
    return runBoundedScrypt(() => verifyPasscodeHashFn(passcode, salt, expectedHash));
  }

  function send(socket, data) {
    if (socket.readyState !== WebSocket.OPEN) return;
    if (socket.bufferedAmount > MAX_BACKLOG) socket.terminate();
    else socket.send(data, TEXT_FRAME_OPTIONS);
  }

  function clearPreJoinTimer(socket) {
    const timer = preJoinTimers.get(socket);
    if (!timer) return;
    clearTimeout(timer);
    preJoinTimers.delete(socket);
  }

  function armPreJoinTimer(socket) {
    clearPreJoinTimer(socket);
    const timer = setTimeout(() => {
      preJoinTimers.delete(socket);
      if (!socketToRoom.has(socket) && socket.readyState === WebSocket.OPEN) {
        socket.close(1008, 'Join timeout.');
      }
    }, preJoinTimeoutMs);
    preJoinTimers.set(socket, timer);
  }

  function rejectJoin(socket, closeCode, errorCode, message, extra = null) {
    clearPreJoinTimer(socket);
    const payload = extra
      ? { type: 'error', code: errorCode, message, ...extra }
      : { type: 'error', code: errorCode, message };
    send(socket, JSON.stringify(payload));
    if (socket.readyState === WebSocket.OPEN) socket.close(closeCode, message);
  }

  function findNearestStandablePlatform(vehicle, x, north) {
    let nearestPlat = null;
    let bestD = Infinity;
    for (const p of vehicle.platforms) {
      const d = Math.hypot(x - p.x, north - p.north);
      if (d < bestD && canStand(p.x, p.north, p.floor)) {
        bestD = d;
        nearestPlat = p;
      }
    }
    return nearestPlat;
  }

  function pickSpawnPose(existing) {
    const [x, north] =
      spawns.find(([sx, sn]) => existing.every((p) => Math.hypot(sx - p.x, sn - p.north) > 0.85)) ??
      spawns[0];
    return { x, north, floor: floorAt(x, north), angle: 0 };
  }

  function findClearStandablePose(
    targetX,
    targetNorth,
    nearFloor,
    existing,
    preferredAngle = 0,
    { faceTarget = false, allowCenter = true } = {},
  ) {
    const baseAngle = Number.isFinite(preferredAngle) ? normalizeAngle(preferredAngle) : 0;
    const isClear = (cx, cn) =>
      existing.every((p) => Math.hypot(cx - p.x, cn - p.north) > INVITE_PLAYER_SPACING);
    const candidate = findStandableOffset(targetX, targetNorth, nearFloor, {
      radii: allowCenter ? [0, ...INVITE_RING_RADII] : INVITE_RING_RADII,
      angles: INVITE_RING_SAMPLES,
      maxFloorDelta: INVITE_MAX_FLOOR_DELTA,
      baseAngle,
      prefer: (spot) => isClear(spot.x, spot.north),
    });
    if (!candidate) return null;
    const dx = targetX - candidate.x;
    const dn = targetNorth - candidate.north;
    const angle =
      faceTarget && Math.hypot(dx, dn) > 1e-4 ? normalizeAngle(Math.atan2(dx, dn)) : baseAngle;
    return { x: candidate.x, north: candidate.north, floor: candidate.floor, angle };
  }

  function resolveInvitePose(invite, existingPeers, existingPlayers) {
    if (invite.hostId) {
      const hostPeer = existingPeers.find((peer) => peer.player.id === invite.hostId);
      if (isPeerInviteAvailable(hostPeer)) {
        if (hostPeer.riding?.vehicle) {
          const plat = findNearestStandablePlatform(
            hostPeer.riding.vehicle,
            hostPeer.player.x,
            hostPeer.player.north,
          );
          if (plat) {
            const pose = findClearStandablePose(
              plat.x,
              plat.north,
              plat.floor,
              existingPlayers,
              hostPeer.player.angle,
              { faceTarget: false, allowCenter: true },
            );
            if (pose) return pose;
          }
        } else {
          const pose = findClearStandablePose(
            hostPeer.player.x,
            hostPeer.player.north,
            hostPeer.player.floor,
            existingPlayers,
            hostPeer.player.angle,
            { faceTarget: true, allowCenter: false },
          );
          if (pose) return pose;
        }
      }
    }

    if (invite.spotId) {
      const spot = SPOTS_BY_ID.get(invite.spotId);
      if (spot) {
        const pose = findClearStandablePose(
          spot.x,
          spot.north,
          spot.floor,
          existingPlayers,
          invite.angle ?? 0,
          { faceTarget: false, allowCenter: true },
        );
        if (pose) return pose;
      }
    }

    if (
      Number.isFinite(invite.x) &&
      Number.isFinite(invite.north) &&
      Number.isFinite(invite.floor)
    ) {
      const pose = findClearStandablePose(
        invite.x,
        invite.north,
        invite.floor,
        existingPlayers,
        invite.angle ?? 0,
        { faceTarget: false, allowCenter: true },
      );
      if (pose) return pose;
    }

    return pickSpawnPose(existingPlayers);
  }

  function resolveHomeSpotPose(homeSpotId, existing) {
    if (typeof homeSpotId !== 'string' || !homeSpotId) return null;
    const spot = SPOTS_BY_ID.get(homeSpotId);
    if (!spot) return null;
    return findClearStandablePose(spot.x, spot.north, spot.floor, existing, 0, {
      faceTarget: false,
      allowCenter: true,
    });
  }

  function pickVisitorColor(existing) {
    return (
      COLORS.find((value) => existing.every((p) => p.color !== value)) ??
      COLORS[existing.length % COLORS.length]
    );
  }

  function resolveResumePose(record, existing) {
    const angle = Number.isFinite(record.angle) ? normalizeAngle(record.angle) : 0;
    if (record.ridingVehicleId) {
      const vehicle = getTransitVehicle(record.ridingVehicleId);
      if (vehicle) {
        const plat = findNearestStandablePlatform(vehicle, record.x, record.north);
        if (plat) return { x: plat.x, north: plat.north, floor: plat.floor, angle, sitting: false };
      }
    }
    if (
      Number.isFinite(record.x) &&
      Number.isFinite(record.north) &&
      Number.isFinite(record.floor)
    ) {
      if (checkCanStand(record.x, record.north, record.floor)) {
        return {
          x: record.x,
          north: record.north,
          floor: record.floor,
          angle,
          sitting: Boolean(record.sitting),
        };
      }
      const standable = resolveStandableOffset(record.x, record.north, record.floor, {
        radii: [0.85, 1.0, 1.3, 1.6, 2.0, 2.5, 3.0],
        baseAngle: angle,
      });
      if (standable && checkCanStand(standable.x, standable.north, standable.floor)) {
        return {
          x: standable.x,
          north: standable.north,
          floor: standable.floor,
          angle,
          sitting: false,
        };
      }
    }
    return { ...pickSpawnPose(existing), sitting: false };
  }

  const joinRateLimiter = createIpRateLimiter(
    joinRateIntervalMs,
    joinRateBurst,
    maxJoinRateEntries,
  );
  const knockRateLimiter = createIpRateLimiter(
    knockRateIntervalMs,
    knockRateBurst,
    maxJoinRateEntries,
  );

  function rejectIfKnockRoomIneligible(
    socket,
    requestedRoomId,
    targetRoom,
    ip,
    { allowUnlisted = true } = {},
  ) {
    if (!targetRoom || rooms.get(requestedRoomId) !== targetRoom || targetRoom.players.size === 0) {
      rejectJoin(socket, 1008, 'room_not_found', 'This room is no longer available.');
      return true;
    }
    if (!allowUnlisted && targetRoom.isUnlisted()) {
      rejectJoin(socket, 1008, 'room_not_found', 'This room is no longer available.');
      return true;
    }
    if (!targetRoom.isLocked()) {
      rejectJoin(socket, 1008, 'room_not_locked', 'This room is open. You can join directly.');
      return true;
    }
    if (targetRoom.isIpBanned(ip)) {
      rejectJoin(
        socket,
        1008,
        'banned_by_host',
        'You were banned from this room for this session.',
      );
      return true;
    }
    if (targetRoom.isIpKicked(ip)) {
      rejectJoin(
        socket,
        1008,
        'kicked_by_host',
        'You were removed from this room by the host. Try again later.',
      );
      return true;
    }
    if (targetRoom.isKnockDenyCoolingDown(ip)) {
      rejectJoin(
        socket,
        1013,
        'knock_denied_cooldown',
        'Your request was recently declined. Try again shortly.',
      );
      return true;
    }
    if (targetRoom.players.size >= ROOM_CAPACITY) {
      rejectJoin(socket, 1013, 'room_full', 'This room is full. Try again shortly.');
      return true;
    }
    return false;
  }

  function evictOldestGlobalResumeSessionForIp(ip, currentRoom) {
    for (const [token, entry] of globalResumeSessions) {
      if (entry.ip === ip) {
        entry.room.clearResumeSession(token);
        if (entry.room !== currentRoom) entry.room.scheduleIdleReclaim();
        return true;
      }
    }
    return false;
  }

  function evictOldestGlobalResumeSession(currentRoom) {
    const oldest = globalResumeSessions.entries().next().value;
    if (!oldest) return false;
    const [token, entry] = oldest;
    entry.room.clearResumeSession(token);
    if (entry.room !== currentRoom) entry.room.scheduleIdleReclaim();
    return true;
  }

  function hasReclaimableEmptyRoom() {
    for (const [roomId, roomInstance] of rooms) {
      if (roomId === DEFAULT_ROOM_ID) continue;
      if (roomInstance.players.size === 0) return true;
    }
    return false;
  }

  function reclaimOldestEmptyRoom() {
    let oldestId = null;
    let oldestRoom = null;
    let oldestOrder = Infinity;
    for (const [roomId, roomInstance] of rooms) {
      if (roomId === DEFAULT_ROOM_ID) continue;
      if (roomInstance.players.size > 0) continue;
      const order = roomInstance.getEmptyOrder();
      if (order < oldestOrder) {
        oldestOrder = order;
        oldestId = roomId;
        oldestRoom = roomInstance;
      }
    }
    if (!oldestRoom) return false;
    oldestRoom.dispose();
    rooms.delete(oldestId);
    return true;
  }

  function disposeRoomIfEmpty(room) {
    if (
      !room ||
      room.players.size > 0 ||
      room.resumeSessions.size > 0 ||
      rooms.get(room.id) !== room
    ) {
      return false;
    }
    room.dispose();
    rooms.delete(room.id);
    return true;
  }

  function getBinaryAssetMemoryBytes() {
    let total = 0;
    for (const roomInstance of rooms.values()) {
      total += roomInstance.getBinaryAssetTotalBytes();
    }
    return total;
  }

  function compareLruCandidates(a, b) {
    return a.lastAccessedAt - b.lastAccessedAt || a.accessSeq - b.accessSeq;
  }

  function ensureGlobalBinaryAssetBudget(
    incomingBytes,
    { replacingBytes = 0, excludeRoomId = null, excludeSpotId = null } = {},
  ) {
    if (incomingBytes <= 0) return true;
    if (incomingBytes > maxBinaryAssetMemoryBytes) return false;
    const currentTotal = getBinaryAssetMemoryBytes();
    const projectedTotal = Math.max(0, currentTotal - replacingBytes) + incomingBytes;
    if (projectedTotal <= maxBinaryAssetMemoryBytes) {
      return true;
    }
    const bytesToFree = projectedTotal - maxBinaryAssetMemoryBytes;

    // Tier 1: idle rooms (no connected players), prioritizing completely empty rooms first.
    const idleRooms = [];
    let reclaimableBytes = 0;
    for (const roomInstance of rooms.values()) {
      if (roomInstance.players.size > 0) continue;
      const roomBytes = roomInstance.getBinaryAssetTotalBytes();
      if (roomBytes <= 0) continue;
      idleRooms.push({
        room: roomInstance,
        hasResume: roomInstance.resumeSessions.size > 0 ? 1 : 0,
        emptyOrder: roomInstance.getEmptyOrder(),
        bytes: roomBytes,
      });
      reclaimableBytes += roomBytes;
    }
    idleRooms.sort(
      (a, b) =>
        a.hasResume - b.hasResume ||
        a.emptyOrder - b.emptyOrder ||
        (a.room.id < b.room.id ? -1 : a.room.id > b.room.id ? 1 : 0),
    );

    // Tiers 2, 3, and 4 across active rooms.
    const unattachedCandidates = [];
    const lruChatAndUnrefWhiteboardCandidates = [];
    const inactiveSpotCandidates = [];
    for (const roomInstance of rooms.values()) {
      if (roomInstance.players.size === 0) continue;
      const collected = roomInstance.collectGlobalEvictionCandidates({
        excludeSpotId: roomInstance.id === excludeRoomId ? excludeSpotId : null,
      });
      for (const item of collected.unattached) {
        unattachedCandidates.push(item);
        reclaimableBytes += item.bytes;
      }
      for (const item of collected.chatAndUnrefWhiteboard) {
        lruChatAndUnrefWhiteboardCandidates.push(item);
        reclaimableBytes += item.bytes;
      }
      for (const item of collected.inactiveSpots) {
        inactiveSpotCandidates.push(item);
        reclaimableBytes += item.bytes;
      }
    }

    if (reclaimableBytes < bytesToFree) {
      return false;
    }

    unattachedCandidates.sort(compareLruCandidates);
    lruChatAndUnrefWhiteboardCandidates.sort(compareLruCandidates);
    inactiveSpotCandidates.sort(compareLruCandidates);

    const hasEnoughRoom = () =>
      Math.max(0, getBinaryAssetMemoryBytes() - replacingBytes) + incomingBytes <=
      maxBinaryAssetMemoryBytes;

    // Execute Tier 1: idle rooms.
    for (const entry of idleRooms) {
      if (hasEnoughRoom()) return true;
      const { room } = entry;
      if (rooms.get(room.id) !== room) continue;
      if (
        room.id !== DEFAULT_ROOM_ID &&
        room.players.size === 0 &&
        room.resumeSessions.size === 0
      ) {
        disposeRoomIfEmpty(room);
      } else {
        room.purgeBinaryAssets();
      }
    }

    // Execute Tiers 2, 3, and 4 in deterministic order.
    const candidateTiers = [
      unattachedCandidates,
      lruChatAndUnrefWhiteboardCandidates,
      inactiveSpotCandidates,
    ];
    for (const tier of candidateTiers) {
      for (const candidate of tier) {
        if (hasEnoughRoom()) return true;
        candidate.evict();
      }
      if (hasEnoughRoom()) return true;
    }

    return hasEnoughRoom();
  }

  function createRoomInstance(id, options = {}) {
    const players = new Map();
    const chatHistory = [];
    const pinnedMessages = [];
    const roomChatById = new Map();
    const nearbyChatById = new Map();
    const dmChatById = new Map();
    const chatAssets = new Map();
    let chatAssetTotalBytes = 0;
    const roomLinkPreviewRateLimit = createTokenBucket(
      chatLinkPreviewRoomBurst,
      chatLinkPreviewRoomIntervalMs,
      performance.now(),
    );

    function scheduleChatLinkPreview(messageId, record, senderSocket, senderPeer, lineText) {
      if (closed || disposed || !record || record.deleted) return;
      const url = extractFirstExternalUrl(lineText, { sameOrigins: getSameOrigins() });
      if (!url) return;
      record.previewUrl = url;
      const version = (record.previewVersion ?? 0) + 1;
      record.previewVersion = version;

      const isCached = Boolean(linkPreviewService.hasCached?.(url));
      if (!isCached) {
        if (!consumeToken(senderPeer.rateLimits.chatLinkPreview)) return;
        if (!consumeToken(roomLinkPreviewRateLimit)) return;
      }

      void Promise.resolve(linkPreviewService.resolve(url))
        .then((rawPreview) => {
          if (closed || disposed || record.deleted || record.previewVersion !== version) return;
          const preview = normalizeLinkPreview(rawPreview);
          if (!preview) return;
          record.linkPreview = preview;
          if (record.scope === 'room' && record.entry) {
            record.entry.linkPreview = preview;
          }
          deliverScopedChatUpdate(record, senderSocket, senderPeer, {
            type: 'chat_link_preview',
            messageId,
            linkPreview: preview,
          });
        })
        .catch(() => {});
    }

    function deleteChatAsset(assetId) {
      if (typeof assetId !== 'string' || !assetId) return false;
      const existing = chatAssets.get(assetId);
      if (!existing) return false;
      chatAssets.delete(assetId);
      chatAssetTotalBytes = Math.max(0, chatAssetTotalBytes - existing.bytes);
      if (existing.attached && existing.messageId) {
        const record = getChatRecordById(existing.messageId);
        if (record && record.attachmentAssetId === assetId) {
          delete record.attachmentAssetId;
          delete record.attachmentAlt;
          if (record.entry && record.entry.attachment?.assetId === assetId) {
            delete record.entry.attachment;
          }
        }
      }
      return true;
    }

    function deleteUnattachedChatAssetsForPeer(peerId) {
      if (typeof peerId !== 'string' || !peerId) return 0;
      let removed = 0;
      for (const [assetId, asset] of chatAssets) {
        if (!asset.attached && asset.uploaderId === peerId) {
          deleteChatAsset(assetId);
          removed += 1;
        }
      }
      return removed;
    }

    function deleteOrphanedNearbyChatAssetsForPeer(peerId) {
      if (typeof peerId !== 'string' || !peerId) return 0;
      let removed = 0;
      for (const [assetId, asset] of chatAssets) {
        if (
          asset.attached &&
          asset.scope === 'nearby' &&
          asset.audienceIds?.size === 1 &&
          asset.audienceIds.has(peerId)
        ) {
          deleteChatAsset(assetId);
          removed += 1;
        }
      }
      return removed;
    }

    function enforcePeerAttachedChatAssetQuota(peerId, keepAssetId = null) {
      if (typeof peerId !== 'string' || !peerId) return 0;
      let peerAttachedBytes = 0;
      const evictableIds = [];
      for (const [assetId, asset] of chatAssets) {
        if (!asset.attached || asset.uploaderId !== peerId) continue;
        peerAttachedBytes += asset.bytes;
        if (assetId !== keepAssetId) {
          evictableIds.push(assetId);
        }
      }
      let removed = 0;
      while (peerAttachedBytes > CHAT_IMAGE_MAX_ATTACHED_BYTES_PER_PEER) {
        const oldestId = evictableIds.shift();
        if (oldestId === undefined) break;
        const existing = chatAssets.get(oldestId);
        if (!existing) continue;
        peerAttachedBytes = Math.max(0, peerAttachedBytes - existing.bytes);
        deleteChatAsset(oldestId);
        removed += 1;
      }
      return removed;
    }

    function evictChatAssetsForBytes(incomingBytes, uploaderId = null) {
      const connectedPeerIds = new Set();
      for (const peer of players.values()) {
        connectedPeerIds.add(peer.player.id);
      }

      const uploaderUnattachedIds = [];
      const otherUnattachedIds = [];
      const disconnectedOrphanScopedIds = [];
      const disconnectedScopedIds = [];
      const disconnectedRoomIds = [];
      const uploaderOwnAttachedIds = [];
      let uploaderOwnAttachedBytes = 0;
      let reclaimableBytes = 0;

      for (const [assetId, asset] of chatAssets) {
        if (!asset.attached) {
          reclaimableBytes += asset.bytes;
          if (uploaderId && asset.uploaderId === uploaderId) {
            uploaderUnattachedIds.push(assetId);
          } else {
            otherUnattachedIds.push(assetId);
          }
          continue;
        }
        if (!connectedPeerIds.has(asset.uploaderId)) {
          reclaimableBytes += asset.bytes;
          if (asset.scope === 'nearby' || asset.scope === 'dm') {
            let hasActiveAudience = false;
            if (asset.audienceIds) {
              for (const audienceId of asset.audienceIds) {
                if (connectedPeerIds.has(audienceId)) {
                  hasActiveAudience = true;
                  break;
                }
              }
            }
            if (!hasActiveAudience) {
              disconnectedOrphanScopedIds.push(assetId);
            } else {
              disconnectedScopedIds.push(assetId);
            }
          } else {
            disconnectedRoomIds.push(assetId);
          }
          continue;
        }
        if (uploaderId && asset.uploaderId === uploaderId) {
          uploaderOwnAttachedIds.push(assetId);
          uploaderOwnAttachedBytes += asset.bytes;
        }
      }

      let evictableOwnAttachedBytes = 0;
      if (uploaderOwnAttachedBytes + incomingBytes > CHAT_IMAGE_MAX_ATTACHED_BYTES_PER_PEER) {
        let remainingOwnBytes = uploaderOwnAttachedBytes;
        for (const assetId of uploaderOwnAttachedIds) {
          if (remainingOwnBytes + incomingBytes <= CHAT_IMAGE_MAX_ATTACHED_BYTES_PER_PEER) {
            break;
          }
          const asset = chatAssets.get(assetId);
          if (!asset) continue;
          remainingOwnBytes -= asset.bytes;
          evictableOwnAttachedBytes += asset.bytes;
        }
      }

      const minimumRetainedBytes = Math.max(
        0,
        chatAssetTotalBytes - reclaimableBytes - evictableOwnAttachedBytes,
      );
      if (minimumRetainedBytes + incomingBytes > CHAT_IMAGE_ROOM_MAX_BYTES) {
        return false;
      }

      while (uploaderUnattachedIds.length >= CHAT_IMAGE_MAX_UNATTACHED_PER_PEER) {
        const oldestOwnId = uploaderUnattachedIds.shift();
        if (oldestOwnId === undefined) break;
        deleteChatAsset(oldestOwnId);
      }

      const evictionQueues = [
        uploaderUnattachedIds,
        otherUnattachedIds,
        disconnectedOrphanScopedIds,
        disconnectedScopedIds,
        disconnectedRoomIds,
      ];
      for (const queue of evictionQueues) {
        while (chatAssetTotalBytes + incomingBytes > CHAT_IMAGE_ROOM_MAX_BYTES) {
          const nextId = queue.shift();
          if (nextId === undefined) break;
          deleteChatAsset(nextId);
        }
        if (chatAssetTotalBytes + incomingBytes <= CHAT_IMAGE_ROOM_MAX_BYTES) {
          break;
        }
      }

      while (
        chatAssetTotalBytes + incomingBytes > CHAT_IMAGE_ROOM_MAX_BYTES &&
        uploaderOwnAttachedBytes + incomingBytes > CHAT_IMAGE_MAX_ATTACHED_BYTES_PER_PEER
      ) {
        const oldestOwnAttachedId = uploaderOwnAttachedIds.shift();
        if (oldestOwnAttachedId === undefined) break;
        const asset = chatAssets.get(oldestOwnAttachedId);
        if (asset) {
          uploaderOwnAttachedBytes = Math.max(0, uploaderOwnAttachedBytes - asset.bytes);
        }
        deleteChatAsset(oldestOwnAttachedId);
      }

      return chatAssetTotalBytes + incomingBytes <= CHAT_IMAGE_ROOM_MAX_BYTES;
    }
    const resumeSessions = new Map();
    const dirtyMoves = new Map();

    function getChatRecordById(messageId) {
      return (
        roomChatById.get(messageId) ?? nearbyChatById.get(messageId) ?? dmChatById.get(messageId)
      );
    }

    function serializePinnedMessages() {
      return pinnedMessages.map((entry) => ({ ...entry }));
    }

    function resolveReplyToSnapshot(
      rawReplyTo,
      { scope, peerId, targetId = null, targetIds = null },
    ) {
      if (rawReplyTo === undefined || rawReplyTo === null || rawReplyTo === '') {
        return { ok: true, replyTo: null };
      }
      if (typeof rawReplyTo !== 'string') {
        return { ok: false, replyTo: null };
      }
      const parentId = rawReplyTo.trim();
      if (!parentId || parentId.length > CHAT_MESSAGE_ID_MAX) {
        return { ok: false, replyTo: null };
      }
      const parentRecord = getChatRecordById(parentId);
      if (!parentRecord || parentRecord.deleted) {
        return { ok: false, replyTo: null };
      }
      if (parentRecord.scope !== scope) {
        return { ok: false, replyTo: null };
      }
      if (scope === 'dm') {
        if (!parentRecord.audienceIds?.has(peerId)) {
          return { ok: false, replyTo: null };
        }
        if (Array.isArray(targetIds)) {
          if (
            targetIds.length === 0 ||
            !targetIds.every((id) => parentRecord.audienceIds?.has(id))
          ) {
            return { ok: false, replyTo: null };
          }
        } else if (!targetId || !parentRecord.audienceIds?.has(targetId)) {
          return { ok: false, replyTo: null };
        }
      } else if (scope === 'nearby') {
        if (!parentRecord.audienceIds?.has(peerId)) {
          return { ok: false, replyTo: null };
        }
      }
      const parentName =
        parentRecord.scope === 'room'
          ? (parentRecord.entry?.name ?? '')
          : (parentRecord.name ?? '');
      const parentText =
        parentRecord.scope === 'room'
          ? parentRecord.entry?.text ||
            parentRecord.entry?.attachment?.alt ||
            (parentRecord.entry?.attachment?.kind === 'file'
              ? parentRecord.entry.attachment.filename || '[File]'
              : parentRecord.entry?.attachment
                ? '[Image]'
                : '')
          : parentRecord.text ||
            parentRecord.attachmentAlt ||
            (parentRecord.attachmentKind === 'file'
              ? parentRecord.attachmentFilename || '[File]'
              : parentRecord.attachmentAssetId
                ? '[Image]'
                : '');
      return {
        ok: true,
        replyTo: {
          messageId: parentId,
          id: parentRecord.id,
          name: parentName,
          text: truncateChatSnippet(parentText, CHAT_SNIPPET_MAX_LENGTH),
        },
      };
    }

    function updatePinnedMessageText(messageId, nextText) {
      const pinned = pinnedMessages.find((item) => item.messageId === messageId);
      if (!pinned) return false;
      pinned.text = truncateChatSnippet(nextText, CHAT_SNIPPET_MAX_LENGTH);
      return true;
    }

    function removePinnedMessage(messageId) {
      const idx = pinnedMessages.findIndex((item) => item.messageId === messageId);
      if (idx === -1) return false;
      pinnedMessages.splice(idx, 1);
      return true;
    }

    function updateHistoryReplyQuotes(messageId, { text: nextText = null, deleted = false } = {}) {
      for (const entry of chatHistory) {
        if (entry.replyTo?.messageId !== messageId) continue;
        if (deleted) {
          entry.replyTo = {
            ...entry.replyTo,
            text: '',
            deleted: true,
          };
        } else if (typeof nextText === 'string') {
          entry.replyTo = {
            ...entry.replyTo,
            text: truncateChatSnippet(nextText, CHAT_SNIPPET_MAX_LENGTH),
          };
        }
      }
    }

    function toggleReaction(reactionsMap, emoji, peerId) {
      let bucket = reactionsMap.get(emoji);
      if (bucket?.active.has(peerId)) {
        bucket.active.delete(peerId);
        if (bucket.active.size === 0 && bucket.departed === 0) {
          reactionsMap.delete(emoji);
        }
        return false;
      }
      if (!bucket) {
        bucket = { active: new Set(), departed: 0 };
        reactionsMap.set(emoji, bucket);
      }
      bucket.active.add(peerId);
      return true;
    }

    function deliverScopedChatUpdate(
      record,
      senderSocket,
      senderPeer,
      payload,
      { skipBlockedInRoom = true } = {},
    ) {
      const encoded = Buffer.from(JSON.stringify(payload), 'utf8');
      if (record.scope === 'dm') {
        send(senderSocket, encoded);
        for (const participantId of record.audienceIds) {
          if (participantId === senderPeer.player.id) continue;
          if (senderPeer.blockedIds.has(participantId)) continue;
          const otherTarget = findPeerById(participantId);
          if (
            otherTarget &&
            otherTarget.socket.readyState === WebSocket.OPEN &&
            isPeerAvailableTo(otherTarget.peer, senderPeer.player.id)
          ) {
            send(otherTarget.socket, encoded);
          }
        }
        return;
      }
      if (record.scope === 'nearby') {
        for (const [targetSocket, listener] of players) {
          if (targetSocket.readyState !== WebSocket.OPEN) continue;
          if (!record.audienceIds.has(listener.player.id)) continue;
          if (
            targetSocket !== senderSocket &&
            !isPeerVoiceAvailableTo(listener, senderPeer.player.id)
          )
            continue;
          send(targetSocket, encoded);
        }
        return;
      }
      for (const [targetSocket, listener] of players) {
        if (targetSocket.readyState !== WebSocket.OPEN) continue;
        if (
          skipBlockedInRoom &&
          targetSocket !== senderSocket &&
          listener.blockedIds.has(senderPeer.player.id)
        )
          continue;
        send(targetSocket, encoded);
      }
    }

    function pruneReactionsForPeer(peerId) {
      if (!peerId) return;
      for (const map of [roomChatById, nearbyChatById, dmChatById]) {
        for (const record of map.values()) {
          for (const bucket of record.reactions.values()) {
            if (bucket.active.delete(peerId)) {
              bucket.departed += 1;
            }
          }
        }
      }
    }

    function projectReactionMap(reactionsMap, { viewerId = '', blockedIds = null } = {}) {
      const projected = {};
      if (!reactionsMap) return projected;
      for (const [emoji, bucket] of reactionsMap) {
        let count = bucket.departed;
        let selfReacted = false;
        for (const peerId of bucket.active) {
          if (blockedIds?.has(peerId)) continue;
          count += 1;
          if (viewerId && peerId === viewerId) {
            selfReacted = true;
          }
        }
        if (count > 0) {
          projected[emoji] = selfReacted ? { count, selfReacted: true } : { count };
        }
      }
      return projected;
    }

    function hasActiveReactor(reactionsMap, targetId) {
      if (!reactionsMap || !targetId) return false;
      for (const bucket of reactionsMap.values()) {
        if (bucket.active.has(targetId)) return true;
      }
      return false;
    }

    function collectBlockedReactionUpdates(peer, targetId) {
      const updates = {};
      let hasUpdates = false;
      const viewerId = peer.player.id;
      const blockedIds = peer.blockedIds;
      for (const [messageId, record] of roomChatById) {
        if (record.deleted || !hasActiveReactor(record.reactions, targetId)) continue;
        updates[messageId] = projectReactionMap(record.reactions, { viewerId, blockedIds });
        hasUpdates = true;
      }
      for (const scopedMap of [nearbyChatById, dmChatById]) {
        for (const [messageId, record] of scopedMap) {
          if (record.deleted || !record.audienceIds?.has(viewerId)) continue;
          if (!hasActiveReactor(record.reactions, targetId)) continue;
          updates[messageId] = projectReactionMap(record.reactions, { viewerId, blockedIds });
          hasUpdates = true;
        }
      }
      return hasUpdates ? updates : null;
    }

    function serializeChatHistory(viewerId = '', blockedIds = null) {
      return chatHistory.map((entry) => ({
        ...entry,
        reactions: projectReactionMap(roomChatById.get(entry.messageId)?.reactions, {
          viewerId,
          blockedIds,
        }),
      }));
    }

    function rememberScopedChat(messageId, record) {
      const targetMap = record.scope === 'dm' ? dmChatById : nearbyChatById;
      targetMap.set(messageId, record);
      while (targetMap.size > CHAT_REACTION_RETENTION_LIMIT) {
        const oldestId = targetMap.keys().next().value;
        if (oldestId === undefined) break;
        const evicted = targetMap.get(oldestId);
        if (evicted?.attachmentAssetId) {
          deleteChatAsset(evicted.attachmentAssetId);
        }
        targetMap.delete(oldestId);
      }
    }
    const isOverflow = isOverflowRoomId(id);
    const isCustomRoom = !isAutoOverflowRoom(id);
    const meetingSlides = Object.fromEntries(MEETING_SPOTS.map((spot) => [spot.id, 0]));
    const meetingDecks = Object.fromEntries(MEETING_SPOTS.map((spot) => [spot.id, null]));
    const meetingPresenters = Object.fromEntries(MEETING_SPOTS.map((spot) => [spot.id, null]));
    const meetingPolls = Object.fromEntries(MEETING_SPOTS.map((spot) => [spot.id, null]));
    const meetingTimers = Object.fromEntries(
      MEETING_SPOTS.map((spot) => [spot.id, createIdleMeetingTimer()]),
    );
    const meetingWatches = Object.fromEntries(
      MEETING_SPOTS.map((spot) => [spot.id, createIdleMeetingWatch()]),
    );
    const meetingNotes = Object.fromEntries(
      MEETING_SPOTS.map((spot) => [spot.id, createEmptyMeetingNotes()]),
    );
    const meetingWhiteboards = Object.fromEntries(
      MEETING_SPOTS.map((spot) => [spot.id, createEmptyMeetingWhiteboard()]),
    );
    const meetingWhiteboardSyncCache = Object.fromEntries(
      MEETING_SPOTS.map((spot) => [spot.id, null]),
    );
    const meetingWhiteboardHistory = Object.fromEntries(
      MEETING_SPOTS.map((spot) => [spot.id, new Map()]),
    );
    const meetingWhiteboardAssets = new Map();
    let meetingWhiteboardAssetTotalBytes = 0;
    let whiteboardAssetScanCount = 0;
    let whiteboardAssetReclaimCount = 0;
    const WHITEBOARD_UNATTACHED_ASSET_TTL_MS = 60_000;
    const meetingPointers = Object.fromEntries(MEETING_SPOTS.map((spot) => [spot.id, null]));
    const meetingScreens = Object.fromEntries(MEETING_SPOTS.map((spot) => [spot.id, []]));
    const meetingZoneLocks = Object.fromEntries(MEETING_SPOTS.map((spot) => [spot.id, null]));

    function isPeerAdmittedToMeetingSpot(spotId, peerId) {
      const lock = meetingZoneLocks[spotId];
      if (!lock) return true;
      return Boolean(peerId && lock.admittedIds.has(peerId));
    }

    function isPeerInsideMeetingSpot(peer, spot) {
      return Boolean(
        peer && spot && !peer.riding && meetingSpotDistance(peer.player, spot) !== null,
      );
    }

    function isPeerNearMeetingZone(peer, spot) {
      if (!peer || !spot || peer.riding) return false;
      if (Math.abs(peer.player.floor - spot.floor) > MEETING_SPOT_FLOOR_TOLERANCE) return false;
      const dx = peer.player.x - spot.x;
      const dn = peer.player.north - spot.north;
      const maxRadius = spot.radius + MEETING_ZONE_KNOCK_HALO;
      return dx * dx + dn * dn <= maxRadius * maxRadius;
    }

    function countActiveAdmittedOccupants(spot) {
      const lock = meetingZoneLocks[spot.id];
      if (!lock) return 0;
      let count = 0;
      for (const candidatePeer of players.values()) {
        if (
          lock.admittedIds.has(candidatePeer.player.id) &&
          isPeerInsideMeetingSpot(candidatePeer, spot)
        ) {
          count += 1;
        }
      }
      return count;
    }

    function refreshRoomPeerVoiceZones(peer) {
      refreshPeerVoiceZones(peer, isPeerAdmittedToMeetingSpot);
    }

    function serializeMeetingZoneLock(spotId, viewerId, occupantCountOverride = null) {
      const lock = meetingZoneLocks[spotId];
      if (!lock) {
        return {
          locked: false,
          lockedById: null,
          lockedByName: '',
          admittedCount: 0,
          admitted: true,
        };
      }
      const spot = SPOTS_BY_ID.get(spotId);
      const occupantCount =
        occupantCountOverride !== null
          ? occupantCountOverride
          : spot
            ? countActiveAdmittedOccupants(spot)
            : lock.admittedIds.size;
      return {
        locked: true,
        lockedById: lock.lockedById,
        lockedByName: lock.lockedByName,
        admittedCount: occupantCount,
        admitted: Boolean(viewerId && lock.admittedIds.has(viewerId)),
      };
    }

    function serializeMeetingZoneLocksForPeer(peer) {
      const viewerId = peer?.player?.id ?? null;
      return serializeMeetingSpotMap((spotId) => serializeMeetingZoneLock(spotId, viewerId));
    }

    function broadcastMeetingZoneLock(spotId, extra = {}, occupantCountOverride = null) {
      if (players.size === 0) return;
      const lock = meetingZoneLocks[spotId];
      if (!lock) {
        let unlockedFrame = null;
        for (const [targetSocket] of players) {
          if (targetSocket.readyState !== WebSocket.OPEN) continue;
          unlockedFrame ??= Buffer.from(
            JSON.stringify({
              type: 'meeting_zone_lock',
              spotId,
              ...serializeMeetingZoneLock(spotId, null),
              ...extra,
            }),
            'utf8',
          );
          send(targetSocket, unlockedFrame);
        }
        return;
      }
      const spot = SPOTS_BY_ID.get(spotId);
      const occupantCount =
        occupantCountOverride !== null
          ? occupantCountOverride
          : spot
            ? countActiveAdmittedOccupants(spot)
            : lock.admittedIds.size;
      let admittedFrame = null;
      let unadmittedFrame = null;
      for (const [targetSocket, targetPeer] of players) {
        if (targetSocket.readyState !== WebSocket.OPEN) continue;
        if (lock.admittedIds.has(targetPeer.player.id)) {
          admittedFrame ??= Buffer.from(
            JSON.stringify({
              type: 'meeting_zone_lock',
              spotId,
              ...serializeMeetingZoneLock(spotId, targetPeer.player.id, occupantCount),
              ...extra,
            }),
            'utf8',
          );
          send(targetSocket, admittedFrame);
        } else {
          unadmittedFrame ??= Buffer.from(
            JSON.stringify({
              type: 'meeting_zone_lock',
              spotId,
              ...serializeMeetingZoneLock(spotId, targetPeer.player.id, occupantCount),
              ...extra,
            }),
            'utf8',
          );
          send(targetSocket, unadmittedFrame);
        }
      }
    }

    function buildMeetingZoneKnockRequestPacket(spotId, knock, pendingCount) {
      return {
        type: 'meeting_zone_knock',
        action: 'request',
        spotId,
        knockId: knock.id,
        requesterId: knock.requesterId,
        requesterName: knock.requesterName,
        ...(knock.note ? { note: knock.note } : {}),
        expiresAt: knock.expiresAt,
        pendingCount,
      };
    }

    function sendZoneKnockToAdmittedOccupants(spot, payload, { requesterId = null } = {}) {
      const lock = meetingZoneLocks[spot.id];
      if (!lock) return;
      const encoded = Buffer.from(JSON.stringify(payload), 'utf8');
      for (const [targetSocket, targetPeer] of players) {
        if (targetSocket.readyState !== WebSocket.OPEN) continue;
        if (!lock.admittedIds.has(targetPeer.player.id)) continue;
        if (!isPeerInsideMeetingSpot(targetPeer, spot)) continue;
        if (requesterId && targetPeer.blockedIds.has(requesterId)) continue;
        send(targetSocket, encoded);
      }
    }

    function expireZoneKnock(spotId, knockId, reason = 'expired') {
      const lock = meetingZoneLocks[spotId];
      if (!lock) return false;
      const knock = lock.pendingKnocks.get(knockId);
      if (!knock) return false;
      clearTimeout(knock.timer);
      lock.pendingKnocks.delete(knockId);
      const requesterEntry = findPeerById(knock.requesterId);
      if (requesterEntry && requesterEntry.socket.readyState === WebSocket.OPEN) {
        send(
          requesterEntry.socket,
          JSON.stringify({
            type: 'meeting_zone_knock',
            action: reason === 'cancelled' ? 'cancelled' : 'expired',
            spotId,
            knockId,
            reason,
          }),
        );
      }
      const spot = SPOTS_BY_ID.get(spotId);
      if (spot && reason !== 'room_closed') {
        sendZoneKnockToAdmittedOccupants(spot, {
          type: 'meeting_zone_knock',
          action: 'resolved',
          spotId,
          knockId,
          requesterId: knock.requesterId,
          requesterName: knock.requesterName,
          reason,
        });
      }
      return true;
    }

    function clearPendingZoneKnocks(spotId, reason = 'unlocked', extra = {}) {
      const lock = meetingZoneLocks[spotId];
      if (!lock || lock.pendingKnocks.size === 0) return;
      const spot = SPOTS_BY_ID.get(spotId);
      for (const [knockId, knock] of [...lock.pendingKnocks.entries()]) {
        clearTimeout(knock.timer);
        lock.pendingKnocks.delete(knockId);
        const requesterEntry = findPeerById(knock.requesterId);
        if (requesterEntry && requesterEntry.socket.readyState === WebSocket.OPEN) {
          send(
            requesterEntry.socket,
            JSON.stringify({
              type: 'meeting_zone_knock',
              action: 'resolved',
              spotId,
              knockId,
              reason,
              ...extra,
            }),
          );
        }
        if (spot && reason !== 'room_closed') {
          sendZoneKnockToAdmittedOccupants(spot, {
            type: 'meeting_zone_knock',
            action: 'resolved',
            spotId,
            knockId,
            requesterId: knock.requesterId,
            requesterName: knock.requesterName,
            reason,
            ...extra,
          });
        }
      }
    }

    function syncAdmittedMeetingStateForPeer(socket, peer, spotId) {
      if (!socket || socket.readyState !== WebSocket.OPEN || !peer) return;
      refreshRoomPeerVoiceZones(peer);
      syncMeetingNotesForPeer(socket, peer);
      syncMeetingDecksForPeer(socket, peer);
      syncMeetingWhiteboardsForPeer(socket, peer);
      syncMeetingScreenMembershipForPeer(socket, peer, { sendStartToViewer: true });
      const activePoll = meetingPolls[spotId];
      if (activePoll) {
        send(
          socket,
          JSON.stringify({
            type: 'meeting_poll',
            action: 'sync',
            spotId,
            poll: serializeMeetingPoll(activePoll),
          }),
        );
      }
      const activeTimer = meetingTimers[spotId];
      if (activeTimer && activeTimer.status !== 'idle') {
        const nowMs = Date.now();
        send(
          socket,
          JSON.stringify({
            type: 'meeting_timer',
            action: 'sync',
            spotId,
            timer: serializeMeetingTimer(activeTimer, nowMs),
            serverNow: nowMs,
          }),
        );
      }
      const activeWatch = meetingWatches[spotId];
      if (activeWatch?.resourceId || activeWatch?.videoId) {
        const nowMs = Date.now();
        send(
          socket,
          JSON.stringify({
            type: 'meeting_watch',
            action: 'sync',
            spotId,
            watch: serializeMeetingWatch(activeWatch, nowMs),
            serverNow: nowMs,
          }),
        );
      }
    }

    function unlockMeetingZone(spotId, { actor = null, reason = 'unlocked' } = {}) {
      const lock = meetingZoneLocks[spotId];
      if (!lock) return false;
      const extra = {
        reason,
        actorId: actor?.player?.id ?? null,
        actorName: actor?.player?.name ?? '',
      };
      clearPendingZoneKnocks(spotId, reason, extra);
      meetingZoneLocks[spotId] = null;
      broadcastMeetingZoneLock(spotId, extra);
      const spot = SPOTS_BY_ID.get(spotId);
      if (spot) {
        for (const [targetSocket, targetPeer] of players) {
          if (targetSocket.readyState !== WebSocket.OPEN) continue;
          if (
            isPeerInsideMeetingSpot(targetPeer, spot) ||
            isPlayerInMeetingNoteRadius(targetPeer.player, spot) ||
            isPlayerInMeetingScreenRadius(targetPeer.player, spot)
          ) {
            syncAdmittedMeetingStateForPeer(targetSocket, targetPeer, spotId);
          }
        }
      }
      return true;
    }

    function syncMeetingZoneLocksOnMembershipChange({
      movedPeer = null,
      movedSocket = null,
      enteredSpotId = null,
      leftSpotId = null,
    } = {}) {
      let spotsToCheck = MEETING_SPOTS;
      if (enteredSpotId !== null || leftSpotId !== null) {
        spotsToCheck = [];
        if (leftSpotId) {
          const leftSpot = SPOTS_BY_ID.get(leftSpotId);
          if (leftSpot) spotsToCheck.push(leftSpot);
        }
        if (enteredSpotId && enteredSpotId !== leftSpotId) {
          const enteredSpot = SPOTS_BY_ID.get(enteredSpotId);
          if (enteredSpot) spotsToCheck.push(enteredSpot);
        }
      }
      for (const spot of spotsToCheck) {
        const lock = meetingZoneLocks[spot.id];
        if (!lock) continue;
        const occupantCount = countActiveAdmittedOccupants(spot);
        if (occupantCount === 0) {
          unlockMeetingZone(spot.id, { reason: 'empty' });
          continue;
        }
        if (lock.lastBroadcastCount !== occupantCount) {
          lock.lastBroadcastCount = occupantCount;
          broadcastMeetingZoneLock(spot.id, { reason: 'occupancy' }, occupantCount);
        }
        if (
          movedPeer &&
          movedSocket &&
          movedSocket.readyState === WebSocket.OPEN &&
          spot.id === enteredSpotId &&
          lock.pendingKnocks.size > 0 &&
          lock.admittedIds.has(movedPeer.player.id) &&
          isPeerInsideMeetingSpot(movedPeer, spot)
        ) {
          for (const knock of lock.pendingKnocks.values()) {
            if (movedPeer.blockedIds.has(knock.requesterId)) continue;
            send(
              movedSocket,
              JSON.stringify(
                buildMeetingZoneKnockRequestPacket(spot.id, knock, lock.pendingKnocks.size),
              ),
            );
          }
        }
      }
    }

    function cleanupZoneLocksForDepartingPeer(peer) {
      const peerId = peer?.player?.id;
      if (!peerId) return;
      for (const spot of MEETING_SPOTS) {
        const lock = meetingZoneLocks[spot.id];
        if (!lock) continue;
        lock.admittedIds.delete(peerId);
        lock.denyCooldownByPeerId.delete(peerId);
        for (const [knockId, knock] of [...lock.pendingKnocks.entries()]) {
          if (knock.requesterId === peerId) {
            expireZoneKnock(spot.id, knockId, 'cancelled');
          }
        }
      }
      syncMeetingZoneLocksOnMembershipChange();
    }

    function serializeMeetingPoll(poll, viewerId = null) {
      if (!poll) return null;
      const counts = Array.isArray(poll.archivedCounts)
        ? poll.options.map((_, index) => {
            const archived = poll.archivedCounts[index];
            return Number.isInteger(archived) && archived > 0 ? archived : 0;
          })
        : new Array(poll.options.length).fill(0);
      const votesByPlayer = {};
      const activePlayerIds = new Set();
      for (const activePeer of players.values()) {
        activePlayerIds.add(activePeer.player.id);
      }
      let totalVotes = counts.reduce((sum, count) => sum + count, 0);
      let totalVoters =
        Number.isInteger(poll.archivedVoters) && poll.archivedVoters > 0 ? poll.archivedVoters : 0;
      let selfVotes = [];
      const allowMultiple = Boolean(poll.allowMultiple);
      const anonymous = Boolean(poll.anonymous);
      for (const [voterId, selection] of poll.votes.entries()) {
        const rawIndices =
          selection instanceof Set
            ? Array.from(selection)
            : Number.isInteger(selection)
              ? [selection]
              : [];
        const validIndices = rawIndices
          .filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < counts.length)
          .sort((a, b) => a - b);
        if (validIndices.length === 0) continue;
        totalVoters += 1;
        for (const optionIndex of validIndices) {
          counts[optionIndex] += 1;
          totalVotes += 1;
        }
        if (viewerId && voterId === viewerId) {
          selfVotes = validIndices;
        }
        if (!anonymous && activePlayerIds.has(voterId)) {
          votesByPlayer[voterId] = allowMultiple ? validIndices : validIndices[0];
        }
      }
      const serialized = {
        id: poll.id,
        question: poll.question,
        options: poll.options.map((opt, index) => ({
          id: opt.id,
          label: opt.label,
          votes: counts[index],
        })),
        allowMultiple,
        anonymous,
        totalVotes,
        totalVoters,
        selfVotes,
        status: poll.status,
        createdById: poll.createdById,
        createdByName: poll.createdByName,
        createdAt: poll.createdAt,
        closedAt: poll.closedAt,
      };
      if (!anonymous) {
        serialized.votesByPlayer = votesByPlayer;
      }
      return serialized;
    }

    function serializeMeetingSpotMap(serializeSpot) {
      const snapshot = {};
      for (const spot of MEETING_SPOTS) {
        snapshot[spot.id] = serializeSpot(spot.id);
      }
      return snapshot;
    }

    function serializeMeetingPollsForPeer(peer) {
      const peerId = peer?.player?.id ?? null;
      return serializeMeetingSpotMap((spotId) =>
        isPeerAdmittedToMeetingSpot(spotId, peerId)
          ? serializeMeetingPoll(meetingPolls[spotId], peerId)
          : null,
      );
    }

    function serializeMeetingTimer(timer, nowMs = Date.now()) {
      const current = timer ?? createIdleMeetingTimer();
      const remainingMs = computeMeetingTimerRemainingMs(current, nowMs);
      return {
        status: current.status,
        durationMs: current.durationMs,
        remainingMs,
        endsAt: current.status === 'running' ? current.endsAt : null,
        updatedById: current.updatedById ?? null,
        updatedByName: current.updatedByName ?? '',
      };
    }

    function serializeMeetingTimersForPeer(peer, nowMs = Date.now()) {
      const peerId = peer?.player?.id ?? null;
      return serializeMeetingSpotMap((spotId) =>
        isPeerAdmittedToMeetingSpot(spotId, peerId)
          ? serializeMeetingTimer(meetingTimers[spotId], nowMs)
          : serializeMeetingTimer(null, nowMs),
      );
    }

    function serializeMeetingWatch(watch, nowMs = Date.now()) {
      const current = watch ?? createIdleMeetingWatch();
      const hasResource = Boolean(current.resourceId || current.videoId);
      if (!hasResource || current.status === 'idle') {
        return createIdleMeetingWatch();
      }
      const mode = current.mode === 'interactive' ? 'interactive' : 'video';
      const status =
        mode === 'interactive'
          ? 'interactive'
          : current.status === 'playing'
            ? 'playing'
            : 'paused';
      const positionSec =
        mode === 'interactive' ? 0 : computeMeetingWatchPositionSec(current, nowMs);
      return {
        status,
        provider: current.provider ?? (current.videoId ? 'youtube' : null),
        mode,
        resourceId: current.resourceId ?? current.videoId ?? null,
        embedUrl: current.embedUrl ?? null,
        canonicalUrl: current.canonicalUrl ?? null,
        videoId: current.videoId ?? null,
        title: current.title ?? '',
        positionSec,
        durationSec:
          mode === 'interactive'
            ? 0
            : Number.isFinite(current.durationSec)
              ? current.durationSec
              : 0,
        updatedAtMs: nowMs,
        updatedById: current.updatedById ?? null,
        updatedByName: current.updatedByName ?? '',
      };
    }

    function serializeMeetingWatchesForPeer(peer, nowMs = Date.now()) {
      const peerId = peer?.player?.id ?? null;
      return serializeMeetingSpotMap((spotId) =>
        isPeerAdmittedToMeetingSpot(spotId, peerId)
          ? serializeMeetingWatch(meetingWatches[spotId], nowMs)
          : serializeMeetingWatch(null, nowMs),
      );
    }

    function serializeMeetingNote(note) {
      const current = note ?? createEmptyMeetingNotes();
      return {
        title: current.title ?? '',
        body: current.body ?? '',
        revision:
          Number.isInteger(current.revision) && current.revision >= 0 ? current.revision : 0,
        updatedById: current.updatedById ?? null,
        updatedByName: current.updatedByName ?? '',
        updatedAt: Number.isFinite(current.updatedAt) ? current.updatedAt : null,
      };
    }

    function serializeMeetingNotesForPeer(peer) {
      const peerId = peer?.player?.id ?? null;
      return serializeMeetingSpotMap((spotId) =>
        isPeerAdmittedToMeetingSpot(spotId, peerId)
          ? serializeMeetingNote(meetingNotes[spotId])
          : serializeMeetingNote(null),
      );
    }

    function getWhiteboardUserHistory(spotId, peerId, pageId) {
      let spotMap = meetingWhiteboardHistory[spotId];
      if (!spotMap) {
        spotMap = new Map();
        meetingWhiteboardHistory[spotId] = spotMap;
      }
      let peerMap = spotMap.get(peerId);
      if (!peerMap) {
        peerMap = new Map();
        spotMap.set(peerId, peerMap);
      }
      const key = typeof pageId === 'string' && pageId ? pageId : 'page-1';
      let entry = peerMap.get(key);
      if (!entry) {
        entry = { undo: [], redo: [] };
        peerMap.set(key, entry);
      }
      return entry;
    }

    function pushWhiteboardUserHistory(
      spotId,
      peerId,
      pageId,
      entry,
      { evictedImage = false } = {},
    ) {
      const history = getWhiteboardUserHistory(spotId, peerId, pageId);
      let shouldReclaim = evictedImage;
      if (!shouldReclaim && history.redo.length > 0) {
        for (let i = 0; i < history.redo.length; i += 1) {
          if (historyEntryReferencesImage(history.redo[i])) {
            shouldReclaim = true;
            break;
          }
        }
      }
      history.undo.push(entry);
      if (history.undo.length > MEETING_WHITEBOARD_MAX_HISTORY) {
        const trimCount = history.undo.length - MEETING_WHITEBOARD_MAX_HISTORY;
        if (!shouldReclaim) {
          for (let i = 0; i < trimCount; i += 1) {
            if (historyEntryReferencesImage(history.undo[i])) {
              shouldReclaim = true;
              break;
            }
          }
        }
        history.undo.splice(0, trimCount);
      }
      history.redo.length = 0;
      if (shouldReclaim) {
        reclaimUnreferencedWhiteboardAssets();
      }
      return history;
    }

    function scanWhiteboardAssetReferences() {
      whiteboardAssetScanCount += 1;
      const activeBySpot = new Map();
      const activeAssetIds = new Set();
      const historyRefCounts = new Map();
      const addHistoryItem = (item) => {
        const assetId = getWhiteboardItemAssetId(item);
        if (!assetId) return;
        historyRefCounts.set(assetId, (historyRefCounts.get(assetId) ?? 0) + 1);
      };
      for (const spot of MEETING_SPOTS) {
        const spotActive = new Set();
        activeBySpot.set(spot.id, spotActive);
        const board = meetingWhiteboards[spot.id];
        if (board) {
          const pages = Array.isArray(board.pages) ? board.pages : [board];
          for (const page of pages) {
            if (!Array.isArray(page?.items)) continue;
            for (const item of page.items) {
              const assetId = getWhiteboardItemAssetId(item);
              if (assetId) {
                spotActive.add(assetId);
                activeAssetIds.add(assetId);
              }
            }
          }
        }
        const spotHistory = meetingWhiteboardHistory[spot.id];
        if (spotHistory) {
          for (const peerMap of spotHistory.values()) {
            for (const pageHistory of peerMap.values()) {
              for (const stack of [pageHistory.undo, pageHistory.redo]) {
                if (!Array.isArray(stack)) continue;
                for (const entry of stack) {
                  addHistoryItem(entry?.item);
                  addHistoryItem(entry?.before);
                  addHistoryItem(entry?.after);
                }
              }
            }
          }
        }
      }
      return { activeBySpot, activeAssetIds, historyRefCounts };
    }

    function isAssetReferencedInSnapshot(snapshot, assetId) {
      return (
        snapshot.activeAssetIds.has(assetId) || (snapshot.historyRefCounts.get(assetId) ?? 0) > 0
      );
    }

    function decrementSnapshotHistoryRefs(snapshot, entry) {
      if (!snapshot || !entry) return;
      for (const candidate of [entry.item, entry.before, entry.after]) {
        const assetId = getWhiteboardItemAssetId(candidate);
        if (!assetId) continue;
        const current = snapshot.historyRefCounts.get(assetId) ?? 0;
        if (current <= 1) {
          snapshot.historyRefCounts.delete(assetId);
        } else {
          snapshot.historyRefCounts.set(assetId, current - 1);
        }
      }
    }

    function collectActivePageWhiteboardAssetIds(spotId) {
      const active = new Set();
      const board = meetingWhiteboards[spotId];
      if (!board) return active;
      const pages = Array.isArray(board.pages) ? board.pages : [board];
      for (const page of pages) {
        if (!Array.isArray(page?.items)) continue;
        for (const item of page.items) {
          const assetId = getWhiteboardItemAssetId(item);
          if (assetId) active.add(assetId);
        }
      }
      return active;
    }

    function entryReferencesInactiveImageAsset(entry, activeAssetIds) {
      for (const candidate of [entry?.item, entry?.before, entry?.after]) {
        const assetId = getWhiteboardItemAssetId(candidate);
        if (assetId && !activeAssetIds.has(assetId)) {
          return true;
        }
      }
      return false;
    }

    function pruneDeletedImageHistoryForScope({
      spotId = null,
      uploaderId = null,
      snapshot = null,
      nowMs = Date.now(),
      onDelete = null,
    } = {}) {
      const spotIds = spotId ? [spotId] : MEETING_SPOTS.map((spot) => spot.id);
      let prunedAny = false;
      for (const sid of spotIds) {
        const spotHistory = meetingWhiteboardHistory[sid];
        if (!spotHistory || spotHistory.size === 0) continue;
        const peerMaps =
          uploaderId !== null
            ? spotHistory.has(uploaderId)
              ? [spotHistory.get(uploaderId)]
              : []
            : [...spotHistory.values()];
        if (peerMaps.length === 0) continue;
        const activeAssetIds = snapshot
          ? (snapshot.activeBySpot.get(sid) ?? new Set())
          : collectActivePageWhiteboardAssetIds(sid);
        for (const peerMap of peerMaps) {
          for (const pageHistory of peerMap.values()) {
            for (const stack of [pageHistory.undo, pageHistory.redo]) {
              if (!Array.isArray(stack) || stack.length === 0) continue;
              let writeIdx = 0;
              for (let i = 0; i < stack.length; i += 1) {
                if (entryReferencesInactiveImageAsset(stack[i], activeAssetIds)) {
                  prunedAny = true;
                  if (snapshot) decrementSnapshotHistoryRefs(snapshot, stack[i]);
                  continue;
                }
                stack[writeIdx] = stack[i];
                writeIdx += 1;
              }
              stack.length = writeIdx;
            }
          }
        }
      }
      if (prunedAny) {
        reclaimUnreferencedWhiteboardAssets({ snapshot, nowMs, onDelete });
      }
      return prunedAny;
    }

    function reclaimUnreferencedWhiteboardAssets({
      reclaimUnattached = false,
      spotId = null,
      uploaderId = null,
      snapshot = null,
      nowMs = Date.now(),
      onDelete = null,
    } = {}) {
      whiteboardAssetReclaimCount += 1;
      if (meetingWhiteboardAssets.size === 0) return;
      const refs = snapshot ?? scanWhiteboardAssetReferences();
      for (const [assetId, asset] of meetingWhiteboardAssets) {
        if (isAssetReferencedInSnapshot(refs, assetId)) continue;
        const expiredUnattached =
          !asset.attached && nowMs - asset.createdAt >= WHITEBOARD_UNATTACHED_ASSET_TTL_MS;
        const matchesUnattachedScope =
          reclaimUnattached &&
          (spotId === null || asset.spotId === spotId) &&
          (uploaderId === null || asset.uploaderId === uploaderId);
        if (asset.attached || expiredUnattached || matchesUnattachedScope) {
          meetingWhiteboardAssets.delete(assetId);
          meetingWhiteboardAssetTotalBytes = Math.max(
            0,
            meetingWhiteboardAssetTotalBytes - asset.bytes,
          );
          if (onDelete) onDelete(asset);
        }
      }
    }

    function entryReferencesWhiteboardAssetId(entry, targetAssetId) {
      for (const candidate of [entry?.item, entry?.before, entry?.after]) {
        const assetId = getWhiteboardItemAssetId(candidate);
        if (assetId === targetAssetId) {
          return true;
        }
      }
      return false;
    }

    function pruneWhiteboardHistoryForAssetId(spotId, targetAssetId) {
      const spotHistory = meetingWhiteboardHistory[spotId];
      if (!spotHistory || spotHistory.size === 0) return;
      for (const peerMap of spotHistory.values()) {
        for (const pageHistory of peerMap.values()) {
          for (const stack of [pageHistory.undo, pageHistory.redo]) {
            if (!Array.isArray(stack) || stack.length === 0) continue;
            let writeIdx = 0;
            for (let i = 0; i < stack.length; i += 1) {
              if (entryReferencesWhiteboardAssetId(stack[i], targetAssetId)) {
                continue;
              }
              stack[writeIdx] = stack[i];
              writeIdx += 1;
            }
            stack.length = writeIdx;
          }
        }
      }
    }

    function deleteWhiteboardAssetById(assetId, { removeBoardItems = false } = {}) {
      const existing = meetingWhiteboardAssets.get(assetId);
      if (!existing) return 0;
      meetingWhiteboardAssets.delete(assetId);
      meetingWhiteboardAssetTotalBytes = Math.max(
        0,
        meetingWhiteboardAssetTotalBytes - existing.bytes,
      );
      pruneWhiteboardHistoryForAssetId(existing.spotId, assetId);
      if (removeBoardItems) {
        const board = meetingWhiteboards[existing.spotId];
        if (board) {
          const pages = Array.isArray(board.pages) ? board.pages : [board];
          let modified = false;
          for (const page of pages) {
            if (!Array.isArray(page?.items) || page.items.length === 0) continue;
            const nextItems = page.items.filter((item) => {
              const itemAssetId = getWhiteboardItemAssetId(item);
              return itemAssetId !== assetId;
            });
            if (nextItems.length !== page.items.length) {
              page.items = nextItems;
              modified = true;
            }
          }
          if (modified) {
            const activePage = resolveMeetingWhiteboardPage(board);
            board.items = activePage.items;
            board.revision = (board.revision ?? 0) + 1;
            meetingWhiteboardSyncCache[existing.spotId] = null;
          }
        }
      }
      return existing.bytes;
    }

    function isMeetingSpotActive(spotId) {
      const spot = SPOTS_BY_ID.get(spotId);
      if (!spot) return false;
      for (const peer of players.values()) {
        if (peer.riding) continue;
        if (
          meetingSpotDistance(peer.player, spot) !== null &&
          isPeerAdmittedToMeetingSpot(spot.id, peer.player.id)
        ) {
          return true;
        }
      }
      return false;
    }

    function evictMeetingDeck(spotId) {
      const existing = meetingDecks[spotId];
      if (!existing?.assets || existing.assets.size === 0) return 0;
      const freedBytes = getMeetingDeckBinaryBytes(existing);
      clearMeetingDeck(spotId);
      meetingSlides[spotId] = 0;
      clearMeetingPointerForSpot(spotId);
      for (const [targetSocket, targetPeer] of players) {
        syncMeetingDecksForPeer(targetSocket, targetPeer);
      }
      return freedBytes;
    }

    function purgeBinaryAssets() {
      for (const assetId of [...chatAssets.keys()]) {
        deleteChatAsset(assetId);
      }
      chatAssetTotalBytes = 0;
      for (const assetId of [...meetingWhiteboardAssets.keys()]) {
        deleteWhiteboardAssetById(assetId, { removeBoardItems: true });
      }
      meetingWhiteboardAssets.clear();
      meetingWhiteboardAssetTotalBytes = 0;
      for (const spot of MEETING_SPOTS) {
        evictMeetingDeck(spot.id);
      }
    }

    function collectGlobalEvictionCandidates({ excludeSpotId = null } = {}) {
      const unattached = [];
      const chatAndUnrefWhiteboard = [];
      const inactiveSpots = [];

      for (const [assetId, asset] of chatAssets) {
        const candidate = {
          bytes: asset.bytes,
          lastAccessedAt: asset.lastAccessedAt ?? asset.createdAt ?? 0,
          accessSeq: asset.accessSeq ?? 0,
          evict: () => deleteChatAsset(assetId),
        };
        if (!asset.attached) {
          unattached.push(candidate);
        } else {
          chatAndUnrefWhiteboard.push(candidate);
        }
      }

      const activePageAssetIdsBySpot = new Map();
      const activeSpotById = new Map();
      for (const spot of MEETING_SPOTS) {
        activePageAssetIdsBySpot.set(spot.id, collectActivePageWhiteboardAssetIds(spot.id));
        activeSpotById.set(spot.id, spot.id === excludeSpotId || isMeetingSpotActive(spot.id));
      }

      for (const [assetId, asset] of meetingWhiteboardAssets) {
        const lastAccessedAt = asset.lastAccessedAt ?? asset.createdAt ?? 0;
        const accessSeq = asset.accessSeq ?? 0;
        if (!asset.attached) {
          unattached.push({
            bytes: asset.bytes,
            lastAccessedAt,
            accessSeq,
            evict: () => deleteWhiteboardAssetById(assetId, { removeBoardItems: false }),
          });
          continue;
        }
        const activePageAssetIds = activePageAssetIdsBySpot.get(asset.spotId);
        if (!activePageAssetIds?.has(assetId)) {
          chatAndUnrefWhiteboard.push({
            bytes: asset.bytes,
            lastAccessedAt,
            accessSeq,
            evict: () => deleteWhiteboardAssetById(assetId, { removeBoardItems: false }),
          });
          continue;
        }
        if (!activeSpotById.get(asset.spotId)) {
          inactiveSpots.push({
            bytes: asset.bytes,
            lastAccessedAt,
            accessSeq,
            evict: () => deleteWhiteboardAssetById(assetId, { removeBoardItems: true }),
          });
        }
      }

      for (const spot of MEETING_SPOTS) {
        if (activeSpotById.get(spot.id)) continue;
        const deck = meetingDecks[spot.id];
        const deckBytes = getMeetingDeckBinaryBytes(deck);
        if (deckBytes <= 0) continue;
        inactiveSpots.push({
          bytes: deckBytes,
          lastAccessedAt: deck.lastAccessedAt ?? deck.updatedAt ?? 0,
          accessSeq: deck.accessSeq ?? 0,
          evict: () => evictMeetingDeck(spot.id),
        });
      }

      return { unattached, chatAndUnrefWhiteboard, inactiveSpots };
    }

    function clearWhiteboardHistoryForPage(spotId, pageId) {
      const spotMap = meetingWhiteboardHistory[spotId];
      if (!spotMap || !pageId) return;
      for (const peerMap of spotMap.values()) {
        peerMap.delete(pageId);
      }
    }

    function clearWhiteboardHistoryForSpot(spotId) {
      meetingWhiteboardHistory[spotId]?.clear();
    }

    function clearWhiteboardHistoryForPeer(peerId) {
      if (!peerId) return;
      for (const spot of MEETING_SPOTS) {
        meetingWhiteboardHistory[spot.id]?.delete(peerId);
      }
      reclaimUnreferencedWhiteboardAssets();
    }

    function serializeMeetingWhiteboardStroke(stroke) {
      return {
        id: stroke.id,
        tool: stroke.tool,
        color: stroke.color,
        width: stroke.width,
        points: stroke.points.map((pt) => [pt[0], pt[1]]),
        authorId: stroke.authorId ?? null,
        authorName: stroke.authorName ?? '',
        createdAt: Number.isFinite(stroke.createdAt) ? stroke.createdAt : null,
      };
    }

    function ensureMeetingWhiteboardPages(board) {
      const current = board ?? createEmptyMeetingWhiteboard();
      if (!Array.isArray(current.pages) || current.pages.length === 0) {
        const firstPage = createMeetingWhiteboardPage({
          id: 'page-1',
          title: 'Page 1',
          strokes: Array.isArray(current.strokes) ? current.strokes : [],
          items: Array.isArray(current.items) ? current.items : [],
        });
        current.pages = [firstPage];
        current.activePageId = firstPage.id;
      }
      const activePage = resolveMeetingWhiteboardPage(current);
      current.activePageId = activePage.id;
      current.strokes = activePage.strokes;
      current.items = activePage.items;
      return current;
    }

    function serializeMeetingWhiteboard(board) {
      const current = ensureMeetingWhiteboardPages(board ?? createEmptyMeetingWhiteboard());
      const pages = current.pages.map((page, index) => ({
        id: page.id,
        title: normalizeMeetingWhiteboardPageTitle(page.title, index),
        strokes: Array.isArray(page.strokes)
          ? page.strokes.map((stroke) => serializeMeetingWhiteboardStroke(stroke))
          : [],
        items: Array.isArray(page.items)
          ? page.items.map((item) => serializeMeetingWhiteboardItem(item))
          : [],
      }));
      const activePage = pages.find((page) => page.id === current.activePageId) ?? pages[0];
      return {
        pages,
        activePageId: activePage.id,
        strokes: activePage.strokes,
        items: activePage.items,
        revision:
          Number.isInteger(current.revision) && current.revision >= 0 ? current.revision : 0,
        updatedById: current.updatedById ?? null,
        updatedByName: current.updatedByName ?? '',
        updatedAt: Number.isFinite(current.updatedAt) ? current.updatedAt : null,
      };
    }

    function serializeMeetingWhiteboardMetadata(board) {
      const current = ensureMeetingWhiteboardPages(board ?? createEmptyMeetingWhiteboard());
      let strokeCount = 0;
      let itemCount = 0;
      for (const page of current.pages) {
        if (Array.isArray(page.strokes)) strokeCount += page.strokes.length;
        if (Array.isArray(page.items)) itemCount += page.items.length;
      }
      return {
        revision:
          Number.isInteger(current.revision) && current.revision >= 0 ? current.revision : 0,
        pageCount: current.pages.length,
        activePageId: current.activePageId,
        strokeCount,
        itemCount,
        updatedById: current.updatedById ?? null,
        updatedByName: current.updatedByName ?? '',
        updatedAt: Number.isFinite(current.updatedAt) ? current.updatedAt : null,
      };
    }

    function serializeMeetingWhiteboardMetadatasForPeer(peer) {
      const peerId = peer?.player?.id ?? null;
      return serializeMeetingSpotMap((spotId) =>
        isPeerAdmittedToMeetingSpot(spotId, peerId)
          ? serializeMeetingWhiteboardMetadata(meetingWhiteboards[spotId])
          : serializeMeetingWhiteboardMetadata(null),
      );
    }

    function broadcastMeetingPointer(spot, message, exceptSocket = null) {
      if (!spot || players.size === 0) return;
      if (players.size === 1 && exceptSocket && players.has(exceptSocket)) return;
      let data = null;
      const getData = () => {
        if (data === null) {
          data = Buffer.from(JSON.stringify(message), 'utf8');
        }
        return data;
      };
      for (const [targetSocket, targetPeer] of players) {
        if (targetSocket === exceptSocket) continue;
        if (targetSocket.readyState !== WebSocket.OPEN) continue;
        if (targetSocket.bufferedAmount >= MOVE_BACKLOG) continue;
        if (!isPeerAdmittedToMeetingSpot(spot.id, targetPeer.player.id)) continue;
        if (!isPlayerInMeetingNoteRadius(targetPeer.player, spot)) continue;
        send(targetSocket, getData());
      }
    }

    function clearMeetingPointerForSpot(spotId, exceptSocket = null) {
      const existing = meetingPointers[spotId];
      if (!existing) return;
      meetingPointers[spotId] = null;
      const spot = SPOTS_BY_ID.get(spotId);
      if (!spot) return;
      broadcastMeetingPointer(
        spot,
        {
          type: 'meeting_pointer',
          action: 'hide',
          spotId,
          presenterId: existing.presenterId,
          presenterName: existing.presenterName,
        },
        exceptSocket,
      );
    }

    function clearMeetingPointersForPeer(peer, { onlyIfOutsideZone = false } = {}) {
      const peerId = peer?.player?.id;
      if (!peerId) return;
      for (const spot of MEETING_SPOTS) {
        const active = meetingPointers[spot.id];
        if (!active || active.presenterId !== peerId) continue;
        if (onlyIfOutsideZone && !peer.riding && meetingSpotDistance(peer.player, spot) !== null) {
          continue;
        }
        clearMeetingPointerForSpot(spot.id);
      }
    }

    function serializeMeetingPresenters() {
      return serializeMeetingSpotMap((spotId) => {
        const lock = meetingPresenters[spotId];
        return lock ? { presenterId: lock.presenterId, presenterName: lock.presenterName } : null;
      });
    }

    function getMeetingSlideCount(spotId) {
      const deck = meetingDecks[spotId];
      return deck?.slides?.length ? deck.slides.length : MEETING_DEFAULT_SLIDE_COUNT;
    }

    function getMeetingDeckBinaryBytes(deck) {
      if (!deck?.assets || deck.assets.size === 0) return 0;
      if (Number.isFinite(deck.binaryBytes)) return deck.binaryBytes;
      let sum = 0;
      for (const asset of deck.assets.values()) {
        sum += asset.bytes;
      }
      return sum;
    }

    function clearMeetingDeck(spotId) {
      const existing = meetingDecks[spotId];
      if (existing?.assets) {
        existing.assets.clear();
      }
      meetingDecks[spotId] = null;
    }

    function serializeMeetingDeck(deck) {
      if (!deck) return null;
      return {
        id: deck.id,
        title: deck.title,
        slides: deck.slides,
        updatedById: deck.updatedById ?? null,
        updatedByName: deck.updatedByName ?? '',
        updatedAt: Number.isFinite(deck.updatedAt) ? deck.updatedAt : null,
      };
    }

    function buildWelcomeMeetingDeckState(player) {
      const welcomeSlides = {};
      const welcomeDecks = {};
      const syncedDeckState = {};
      for (const spot of MEETING_SPOTS) {
        const visible =
          isPeerAdmittedToMeetingSpot(spot.id, player.id) &&
          isPlayerInMeetingScreenRadius(player, spot);
        const deck = visible ? (meetingDecks[spot.id] ?? null) : null;
        const slideIndex = visible ? (meetingSlides[spot.id] ?? 0) : 0;
        welcomeSlides[spot.id] = slideIndex;
        welcomeDecks[spot.id] = serializeMeetingDeck(deck);
        syncedDeckState[spot.id] = {
          deckId: deck?.id ?? null,
          slideIndex,
        };
      }
      return { welcomeSlides, welcomeDecks, syncedDeckState };
    }

    function broadcastMeetingDeck(action, spotId, peer, deck, slideIndex = 0) {
      const spot = SPOTS_BY_ID.get(spotId);
      if (!spot) return;
      const deckId = deck?.id ?? null;
      let data = null;
      const getData = () => {
        if (data === null) {
          data = Buffer.from(
            JSON.stringify({
              type: 'meeting_deck',
              action,
              spotId,
              slideIndex,
              presenterId: peer.player.id,
              presenterName: peer.player.name,
              deck: serializeMeetingDeck(deck),
            }),
            'utf8',
          );
        }
        return data;
      };
      for (const [targetSocket, targetPeer] of players) {
        if (targetSocket.readyState !== WebSocket.OPEN) continue;
        if (!isPeerAdmittedToMeetingSpot(spot.id, targetPeer.player.id)) continue;
        if (targetPeer !== peer && !isPlayerInMeetingScreenRadius(targetPeer.player, spot)) {
          continue;
        }
        send(targetSocket, getData());
        targetPeer.syncedDeckState[spot.id] = { deckId, slideIndex };
      }
    }

    function syncMeetingDecksForPeer(socket, peer) {
      if (socket.readyState !== WebSocket.OPEN) return;
      const { player, syncedDeckState } = peer;
      for (let i = 0; i < MEETING_SPOTS.length; i += 1) {
        const spot = MEETING_SPOTS[i];
        if (!isPeerAdmittedToMeetingSpot(spot.id, player.id)) continue;
        if (!isPlayerInMeetingScreenRadius(player, spot)) continue;
        const currentDeck = meetingDecks[spot.id] ?? null;
        const currentDeckId = currentDeck?.id ?? null;
        const currentSlideIndex = meetingSlides[spot.id] ?? 0;
        const synced = syncedDeckState[spot.id];
        if (synced && synced.deckId === currentDeckId && synced.slideIndex === currentSlideIndex) {
          continue;
        }
        send(
          socket,
          JSON.stringify({
            type: 'meeting_deck',
            action: 'sync',
            spotId: spot.id,
            slideIndex: currentSlideIndex,
            deck: serializeMeetingDeck(currentDeck),
          }),
        );
        syncedDeckState[spot.id] = {
          deckId: currentDeckId,
          slideIndex: currentSlideIndex,
        };
      }
    }

    function findPeerBySessionToken(token) {
      if (typeof token !== 'string' || !token) return null;
      const tokenBuf = Buffer.from(token, 'utf8');
      for (const [candidateSocket, candidatePeer] of players) {
        if (candidateSocket.readyState !== WebSocket.OPEN) continue;
        const candidateToken = candidatePeer.resumeToken;
        if (typeof candidateToken !== 'string' || !candidateToken) continue;
        const candidateBuf = Buffer.from(candidateToken, 'utf8');
        if (candidateBuf.length === tokenBuf.length && timingSafeEqual(candidateBuf, tokenBuf)) {
          return { socket: candidateSocket, peer: candidatePeer };
        }
      }
      return null;
    }

    function broadcastMeetingPresenter(spotId) {
      const lock = meetingPresenters[spotId] ?? null;
      broadcast({
        type: 'meeting_presenter',
        spotId,
        presenterId: lock?.presenterId ?? null,
        presenterName: lock?.presenterName ?? null,
      });
    }

    function broadcastMeetingPoll(action, spotId, peer, poll) {
      if (!poll) {
        const nullPayload = {
          type: 'meeting_poll',
          action,
          spotId,
          actorId: peer.player.id,
          actorName: peer.player.name,
          poll: null,
        };
        if (!meetingZoneLocks[spotId]) {
          broadcast(nullPayload);
          return;
        }
        for (const [targetSocket, targetPeer] of players) {
          if (targetSocket.readyState !== WebSocket.OPEN) continue;
          if (!isPeerAdmittedToMeetingSpot(spotId, targetPeer.player.id)) continue;
          send(targetSocket, JSON.stringify(nullPayload));
        }
        return;
      }
      const redactActor = Boolean(poll.anonymous && action === 'vote');
      for (const [targetSocket, listener] of players) {
        if (targetSocket.readyState !== WebSocket.OPEN) continue;
        if (meetingZoneLocks[spotId] && !isPeerAdmittedToMeetingSpot(spotId, listener.player.id)) {
          continue;
        }
        const payload = {
          type: 'meeting_poll',
          action,
          spotId,
          poll: serializeMeetingPoll(poll, listener.player.id),
        };
        if (!redactActor) {
          payload.actorId = peer.player.id;
          payload.actorName = peer.player.name;
        }
        send(targetSocket, JSON.stringify(payload));
      }
    }

    function commitMeetingTimer(action, spotId, peer, nowMs, nextState) {
      const nextTimer = {
        ...nextState,
        updatedById: peer.player.id,
        updatedByName: peer.player.name,
      };
      meetingTimers[spotId] = nextTimer;
      const payload = {
        type: 'meeting_timer',
        action,
        spotId,
        actorId: peer.player.id,
        actorName: peer.player.name,
        timer: serializeMeetingTimer(nextTimer, nowMs),
        serverNow: nowMs,
      };
      if (!meetingZoneLocks[spotId]) {
        broadcast(payload);
        return;
      }
      const encoded = Buffer.from(JSON.stringify(payload), 'utf8');
      for (const [targetSocket, targetPeer] of players) {
        if (targetSocket.readyState !== WebSocket.OPEN) continue;
        if (!isPeerAdmittedToMeetingSpot(spotId, targetPeer.player.id)) continue;
        send(targetSocket, encoded);
      }
    }

    function commitMeetingWatch(action, spotId, peer, nowMs, nextState) {
      const nextWatch =
        nextState.status === 'idle'
          ? {
              ...createIdleMeetingWatch(),
              updatedAtMs: nowMs,
              updatedById: peer.player.id,
              updatedByName: peer.player.name,
            }
          : {
              ...nextState,
              updatedAtMs: nowMs,
              updatedById: peer.player.id,
              updatedByName: peer.player.name,
            };
      meetingWatches[spotId] = nextWatch;
      const payload = {
        type: 'meeting_watch',
        action,
        spotId,
        actorId: peer.player.id,
        actorName: peer.player.name,
        watch: serializeMeetingWatch(nextWatch, nowMs),
        serverNow: nowMs,
      };
      if (!meetingZoneLocks[spotId]) {
        broadcast(payload);
        return;
      }
      const encoded = Buffer.from(JSON.stringify(payload), 'utf8');
      for (const [targetSocket, targetPeer] of players) {
        if (targetSocket.readyState !== WebSocket.OPEN) continue;
        if (!isPeerAdmittedToMeetingSpot(spotId, targetPeer.player.id)) continue;
        send(targetSocket, encoded);
      }
    }

    function broadcastMeetingNotes(action, spot, authorSocket, peer, note) {
      const serialized = serializeMeetingNote(note);
      let fullData = null;
      const getFullData = () => {
        if (fullData === null) {
          fullData = Buffer.from(
            JSON.stringify({
              type: 'meeting_notes',
              action,
              spotId: spot.id,
              actorId: peer.player.id,
              actorName: peer.player.name,
              notes: serialized,
            }),
            'utf8',
          );
        }
        return fullData;
      };

      if (authorSocket && authorSocket.readyState === WebSocket.OPEN) {
        if (action === 'update') {
          send(
            authorSocket,
            JSON.stringify({
              type: 'meeting_notes',
              action,
              spotId: spot.id,
              actorId: peer.player.id,
              actorName: peer.player.name,
              notes: {
                revision: serialized.revision,
                updatedById: serialized.updatedById,
                updatedByName: serialized.updatedByName,
                updatedAt: serialized.updatedAt,
              },
            }),
          );
        } else {
          send(authorSocket, getFullData());
        }
        peer.syncedNoteRevisions[spot.id] = serialized.revision;
      }

      for (const [targetSocket, targetPeer] of players) {
        if (targetSocket === authorSocket) continue;
        if (targetSocket.readyState !== WebSocket.OPEN) continue;
        if (!isPeerAdmittedToMeetingSpot(spot.id, targetPeer.player.id)) continue;
        if (!isPlayerInMeetingNoteRadius(targetPeer.player, spot)) continue;
        send(targetSocket, getFullData());
        targetPeer.syncedNoteRevisions[spot.id] = serialized.revision;
      }
    }

    function syncMeetingNotesForPeer(socket, peer) {
      if (socket.readyState !== WebSocket.OPEN) return;
      const { player, syncedNoteRevisions } = peer;
      for (let i = 0; i < MEETING_SPOTS.length; i += 1) {
        const spot = MEETING_SPOTS[i];
        if (!isPeerAdmittedToMeetingSpot(spot.id, player.id)) continue;
        const current = meetingNotes[spot.id];
        if (!current || syncedNoteRevisions[spot.id] === current.revision) continue;
        if (!isPlayerInMeetingNoteRadius(player, spot)) continue;
        send(
          socket,
          JSON.stringify({
            type: 'meeting_notes',
            action: 'sync',
            spotId: spot.id,
            conflict: false,
            notes: serializeMeetingNote(current),
          }),
        );
        syncedNoteRevisions[spot.id] = current.revision;
      }
    }

    function serializeMeetingScreen(entry) {
      if (!entry) return null;
      return {
        sessionId: entry.sessionId,
        presenterId: entry.presenterId,
        presenterName: entry.presenterName,
        startedAt: entry.startedAt,
      };
    }

    function findSpotScreenBySession(spotId, sessionId) {
      if (!spotId || !sessionId) return null;
      const entries = meetingScreens[spotId];
      if (!Array.isArray(entries)) return null;
      return entries.find((entry) => entry.sessionId === sessionId) ?? null;
    }

    function findSpotScreenByPresenter(spotId, presenterId) {
      if (!spotId || !presenterId) return null;
      const entries = meetingScreens[spotId];
      if (!Array.isArray(entries)) return null;
      return entries.find((entry) => entry.presenterId === presenterId) ?? null;
    }

    function serializeMeetingScreensForPeer(peer) {
      return serializeMeetingSpotMap((spotId) => {
        const entries = meetingScreens[spotId];
        if (!Array.isArray(entries) || entries.length === 0) return null;
        if (!isPeerAdmittedToMeetingSpot(spotId, peer.player.id)) return null;
        const spot = SPOTS_BY_ID.get(spotId);
        if (!spot || peer.riding || meetingSpotDistance(peer.player, spot) === null) return null;
        const visible = [];
        for (const entry of entries) {
          if (peer.blockedIds.has(entry.presenterId)) continue;
          const presenterEntry = findPeerById(entry.presenterId);
          if (presenterEntry?.peer.blockedIds.has(peer.player.id)) continue;
          visible.push(serializeMeetingScreen(entry));
        }
        return visible.length > 0 ? visible : null;
      });
    }

    function stopMeetingScreenEntry(spotId, entry, { actor = null, reason = 'stopped' } = {}) {
      const entries = meetingScreens[spotId];
      if (!entry || !Array.isArray(entries)) return false;
      const idx = entries.indexOf(entry);
      if (idx === -1) return false;
      entries.splice(idx, 1);
      const spot = SPOTS_BY_ID.get(spotId);
      const encoded = JSON.stringify({
        type: 'meeting_screen',
        action: 'stop',
        spotId,
        sessionId: entry.sessionId,
        presenterId: entry.presenterId,
        actorId: actor?.player?.id ?? null,
        actorName: actor?.player?.name ?? '',
        reason,
      });
      const notified = new Set();
      for (const [targetSocket, targetPeer] of players) {
        if (targetSocket.readyState !== WebSocket.OPEN) continue;
        const targetId = targetPeer.player.id;
        const inSpot = Boolean(
          spot &&
            !targetPeer.riding &&
            meetingSpotDistance(targetPeer.player, spot) !== null &&
            isPeerAdmittedToMeetingSpot(spotId, targetId),
        );
        if (
          inSpot ||
          targetId === entry.presenterId ||
          entry.viewers.has(targetId) ||
          targetId === actor?.player?.id
        ) {
          if (!notified.has(targetSocket)) {
            notified.add(targetSocket);
            send(targetSocket, encoded);
          }
        }
      }
      entry.viewers.clear();
      return true;
    }

    function removeViewerFromScreenEntry(spotId, entry, peerId) {
      if (!entry?.viewers.delete(peerId)) return false;
      const presenterEntry = findPeerById(entry.presenterId);
      if (presenterEntry && presenterEntry.socket.readyState === WebSocket.OPEN) {
        send(
          presenterEntry.socket,
          JSON.stringify({
            type: 'meeting_screen',
            action: 'viewer_left',
            spotId,
            sessionId: entry.sessionId,
            viewerId: peerId,
          }),
        );
      }
      return true;
    }

    function syncMeetingScreenMembershipForPeer(socket, peer, { sendStartToViewer = true } = {}) {
      const peerId = peer?.player?.id;
      if (!peerId) return;
      for (const spot of MEETING_SPOTS) {
        const entries = meetingScreens[spot.id];
        if (!Array.isArray(entries) || entries.length === 0) continue;
        const inside =
          !peer.riding &&
          meetingSpotDistance(peer.player, spot) !== null &&
          isPeerAdmittedToMeetingSpot(spot.id, peerId);

        const ownEntry = findSpotScreenByPresenter(spot.id, peerId);
        if (ownEntry && !inside) {
          stopMeetingScreenEntry(spot.id, ownEntry, {
            actor: peer,
            reason: 'left_spot',
          });
        }

        if (!inside) {
          for (const entry of [...entries]) {
            if (entry.presenterId === peerId) continue;
            if (removeViewerFromScreenEntry(spot.id, entry, peerId)) {
              if (socket.readyState === WebSocket.OPEN) {
                send(
                  socket,
                  JSON.stringify({
                    type: 'meeting_screen',
                    action: 'stop',
                    spotId: spot.id,
                    sessionId: entry.sessionId,
                    presenterId: entry.presenterId,
                    reason: 'viewer_left_spot',
                  }),
                );
              }
            }
          }
          continue;
        }

        const alreadyWatching = entries.some((entry) => entry.viewers.has(peerId));
        if (alreadyWatching || ownEntry) continue;

        const eligible = [];
        for (const entry of entries) {
          if (entry.presenterId === peerId) continue;
          const presenterEntry = findPeerById(entry.presenterId);
          if (
            presenterEntry &&
            (presenterEntry.peer.blockedIds.has(peerId) || peer.blockedIds.has(entry.presenterId))
          ) {
            continue;
          }
          eligible.push({ entry, presenterEntry });
        }
        if (eligible.length === 0) continue;

        if (sendStartToViewer && socket.readyState === WebSocket.OPEN) {
          for (const { entry } of eligible) {
            send(
              socket,
              JSON.stringify({
                type: 'meeting_screen',
                action: 'start',
                spotId: spot.id,
                screen: serializeMeetingScreen(entry),
              }),
            );
          }
        }

        const first = eligible[0];
        if (first.entry.viewers.size >= MEETING_SCREEN_MAX_VIEWERS) {
          if (sendStartToViewer && socket.readyState === WebSocket.OPEN) {
            send(
              socket,
              JSON.stringify({
                type: 'meeting_screen',
                action: 'viewer_limit',
                spotId: spot.id,
                sessionId: first.entry.sessionId,
                maxViewers: MEETING_SCREEN_MAX_VIEWERS,
              }),
            );
          }
          continue;
        }
        first.entry.viewers.add(peerId);
        if (first.presenterEntry && first.presenterEntry.socket.readyState === WebSocket.OPEN) {
          send(
            first.presenterEntry.socket,
            JSON.stringify({
              type: 'meeting_screen',
              action: 'viewer_joined',
              spotId: spot.id,
              sessionId: first.entry.sessionId,
              viewerId: peerId,
              viewerName: peer.player.name,
            }),
          );
        }
      }
    }

    function removeViewerFromAllMeetingScreens(peerId) {
      if (!peerId) return;
      for (const spot of MEETING_SPOTS) {
        const entries = meetingScreens[spot.id];
        if (!Array.isArray(entries)) continue;
        for (const entry of entries) {
          removeViewerFromScreenEntry(spot.id, entry, peerId);
        }
      }
    }

    function evictBlockedPeerFromMeetingScreens(blockerSocket, blockerPeer, targetId) {
      const blockerId = blockerPeer?.player?.id;
      if (!blockerId || !targetId) return;
      for (const spot of MEETING_SPOTS) {
        const entries = meetingScreens[spot.id];
        if (!Array.isArray(entries)) continue;
        for (const entry of entries) {
          if (entry.presenterId === blockerId) {
            if (!entry.viewers.delete(targetId)) continue;
            if (blockerSocket.readyState === WebSocket.OPEN) {
              send(
                blockerSocket,
                JSON.stringify({
                  type: 'meeting_screen',
                  action: 'viewer_left',
                  spotId: spot.id,
                  sessionId: entry.sessionId,
                  viewerId: targetId,
                }),
              );
            }
            const viewerEntry = findPeerById(targetId);
            if (viewerEntry && viewerEntry.socket.readyState === WebSocket.OPEN) {
              send(
                viewerEntry.socket,
                JSON.stringify({
                  type: 'meeting_screen',
                  action: 'stop',
                  spotId: spot.id,
                  sessionId: entry.sessionId,
                  presenterId: entry.presenterId,
                  reason: 'blocked',
                }),
              );
            }
          } else if (entry.presenterId === targetId) {
            if (!entry.viewers.delete(blockerId)) continue;
            const presenterEntry = findPeerById(targetId);
            if (presenterEntry && presenterEntry.socket.readyState === WebSocket.OPEN) {
              send(
                presenterEntry.socket,
                JSON.stringify({
                  type: 'meeting_screen',
                  action: 'viewer_left',
                  spotId: spot.id,
                  sessionId: entry.sessionId,
                  viewerId: blockerId,
                }),
              );
            }
            if (blockerSocket.readyState === WebSocket.OPEN) {
              send(
                blockerSocket,
                JSON.stringify({
                  type: 'meeting_screen',
                  action: 'stop',
                  spotId: spot.id,
                  sessionId: entry.sessionId,
                  presenterId: entry.presenterId,
                  reason: 'blocked',
                }),
              );
            }
          }
        }
      }
    }

    function cancelPendingWhiteboardSync(peer, spotId) {
      const pending = peer?.pendingWhiteboardSyncs?.get(spotId);
      if (!pending) return;
      pending.cancelled = true;
      if (pending.timer !== null) {
        clearTimeout(pending.timer);
        pending.timer = null;
      }
      peer.pendingWhiteboardSyncs.delete(spotId);
    }

    function cancelAllPendingWhiteboardSyncs(peer) {
      if (!peer?.pendingWhiteboardSyncs) return;
      for (const spotId of [...peer.pendingWhiteboardSyncs.keys()]) {
        cancelPendingWhiteboardSync(peer, spotId);
      }
    }

    function pumpMeetingWhiteboardSync(socket, peer, spot, frames, revision) {
      cancelPendingWhiteboardSync(peer, spot.id);
      const state = {
        revision,
        index: 0,
        timer: null,
        cancelled: false,
      };
      peer.pendingWhiteboardSyncs.set(spot.id, state);

      const scheduleRetry = () => {
        if (state.cancelled || disposed || socket.readyState !== WebSocket.OPEN) {
          cancelPendingWhiteboardSync(peer, spot.id);
          return;
        }
        state.timer = setTimeout(() => {
          state.timer = null;
          pump();
        }, MEETING_WHITEBOARD_SYNC_DRAIN_POLL_MS);
        state.timer.unref?.();
      };

      const pump = () => {
        if (state.cancelled || disposed || socket.readyState !== WebSocket.OPEN) {
          cancelPendingWhiteboardSync(peer, spot.id);
          return;
        }
        if (
          !isPeerAdmittedToMeetingSpot(spot.id, peer.player.id) ||
          !isPlayerInMeetingNoteRadius(peer.player, spot)
        ) {
          cancelPendingWhiteboardSync(peer, spot.id);
          return;
        }
        if (state.index >= frames.length) {
          cancelPendingWhiteboardSync(peer, spot.id);
          peer.syncedWhiteboardRevisions[spot.id] = revision;
          const latest = meetingWhiteboards[spot.id];
          if (latest && latest.revision !== revision) {
            syncMeetingWhiteboardsForPeer(socket, peer);
          }
          return;
        }
        const chunk = frames[state.index];
        if (
          socket.bufferedAmount > 0 &&
          socket.bufferedAmount + chunk.length > MEETING_WHITEBOARD_SYNC_MAX_BUFFERED
        ) {
          scheduleRetry();
          return;
        }
        state.index += 1;
        socket.send(chunk, TEXT_FRAME_OPTIONS, (err) => {
          if (err || state.cancelled || disposed || socket.readyState !== WebSocket.OPEN) {
            cancelPendingWhiteboardSync(peer, spot.id);
            return;
          }
          pump();
        });
      };

      pump();
    }

    function broadcastMeetingWhiteboard(action, spot, authorSocket, peer, payload, revision) {
      const data = Buffer.from(
        JSON.stringify({
          type: 'meeting_whiteboard',
          action,
          spotId: spot.id,
          ...payload,
          revision,
          actorId: peer.player.id,
          actorName: peer.player.name,
        }),
        'utf8',
      );

      if (authorSocket && authorSocket.readyState === WebSocket.OPEN) {
        cancelPendingWhiteboardSync(peer, spot.id);
        send(authorSocket, data);
        peer.syncedWhiteboardRevisions[spot.id] = revision;
      }

      for (const [targetSocket, targetPeer] of players) {
        if (targetSocket === authorSocket) continue;
        if (targetSocket.readyState !== WebSocket.OPEN) continue;
        if (!isPeerAdmittedToMeetingSpot(spot.id, targetPeer.player.id)) continue;
        if (!isPlayerInMeetingNoteRadius(targetPeer.player, spot)) continue;
        if (targetPeer.pendingWhiteboardSyncs.has(spot.id)) {
          if (action === 'clear') {
            cancelPendingWhiteboardSync(targetPeer, spot.id);
            send(targetSocket, data);
            targetPeer.syncedWhiteboardRevisions[spot.id] = revision;
          }
          continue;
        }
        send(targetSocket, data);
        targetPeer.syncedWhiteboardRevisions[spot.id] = revision;
      }
    }

    function broadcastMeetingWhiteboardViewport(spot, authorSocket, peer, viewport) {
      if (!spot || players.size === 0) return;
      const data = Buffer.from(
        JSON.stringify({
          type: 'meeting_whiteboard',
          action: 'viewport_sync',
          spotId: spot.id,
          viewport,
          actorId: peer.player.id,
          actorName: peer.player.name,
        }),
        'utf8',
      );
      for (const [targetSocket, targetPeer] of players) {
        if (targetSocket === authorSocket) continue;
        if (targetSocket.readyState !== WebSocket.OPEN) continue;
        if (!isPeerAdmittedToMeetingSpot(spot.id, targetPeer.player.id)) continue;
        if (!isPlayerInMeetingNoteRadius(targetPeer.player, spot)) continue;
        send(targetSocket, data);
      }
    }

    function broadcastMeetingWhiteboardCursor(spot, authorSocket, peer, payload) {
      if (!spot || players.size === 0) return;
      const senderId = peer.player.id;
      const data = Buffer.from(
        JSON.stringify({
          type: 'meeting_whiteboard',
          spotId: spot.id,
          actorId: senderId,
          actorName: peer.player.name,
          ...payload,
        }),
        'utf8',
      );
      for (const [targetSocket, targetPeer] of players) {
        if (targetSocket === authorSocket) continue;
        if (targetSocket.readyState !== WebSocket.OPEN) continue;
        const targetId = targetPeer.player.id;
        if (!isPeerAdmittedToMeetingSpot(spot.id, targetId)) continue;
        if (!isPlayerInMeetingNoteRadius(targetPeer.player, spot)) continue;
        if (peer.blockedIds.has(targetId) || targetPeer.blockedIds.has(senderId)) continue;
        send(targetSocket, data);
      }
    }

    function buildMeetingWhiteboardSyncCacheEntry(spotId, board) {
      const current = ensureMeetingWhiteboardPages(board ?? createEmptyMeetingWhiteboard());
      const revision =
        Number.isInteger(current.revision) && current.revision >= 0 ? current.revision : 0;
      if (
        estimateMeetingWhiteboardSingleFrameMinBytes(current) <=
        MEETING_WHITEBOARD_SYNC_CHUNK_MAX_BYTES
      ) {
        const serialized = serializeMeetingWhiteboard(current);
        const singleFrame = Buffer.from(
          JSON.stringify({
            type: 'meeting_whiteboard',
            action: 'sync',
            spotId,
            revision: serialized.revision,
            board: serialized,
          }),
          'utf8',
        );
        if (singleFrame.length <= MEETING_WHITEBOARD_SYNC_CHUNK_MAX_BYTES) {
          return {
            revision: serialized.revision,
            frames: [singleFrame],
            isSingleFrame: true,
          };
        }
        return {
          revision: serialized.revision,
          frames: buildMeetingWhiteboardSyncChunks(spotId, serialized),
          isSingleFrame: false,
        };
      }
      return {
        revision,
        frames: buildMeetingWhiteboardSyncChunks(spotId, current),
        isSingleFrame: false,
      };
    }

    function syncMeetingWhiteboardsForPeer(socket, peer) {
      if (socket.readyState !== WebSocket.OPEN) return;
      const { player, syncedWhiteboardRevisions, pendingWhiteboardSyncs } = peer;
      for (let i = 0; i < MEETING_SPOTS.length; i += 1) {
        const spot = MEETING_SPOTS[i];
        if (!isPeerAdmittedToMeetingSpot(spot.id, player.id)) continue;
        const current = meetingWhiteboards[spot.id];
        if (!current || syncedWhiteboardRevisions[spot.id] === current.revision) continue;
        if (!isPlayerInMeetingNoteRadius(player, spot)) continue;
        const inFlight = pendingWhiteboardSyncs.get(spot.id);
        if (inFlight && inFlight.revision === current.revision) continue;

        const currentRevision =
          Number.isInteger(current.revision) && current.revision >= 0 ? current.revision : 0;
        let cached = meetingWhiteboardSyncCache[spot.id];
        if (!cached || cached.revision !== currentRevision) {
          cached = buildMeetingWhiteboardSyncCacheEntry(spot.id, current);
          meetingWhiteboardSyncCache[spot.id] = cached;
        }

        if (cached.isSingleFrame) {
          const singleFrame = cached.frames[0];
          if (
            socket.bufferedAmount === 0 ||
            socket.bufferedAmount + singleFrame.length <= MEETING_WHITEBOARD_SYNC_MAX_BUFFERED
          ) {
            cancelPendingWhiteboardSync(peer, spot.id);
            send(socket, singleFrame);
            syncedWhiteboardRevisions[spot.id] = cached.revision;
          } else {
            pumpMeetingWhiteboardSync(socket, peer, spot, cached.frames, cached.revision);
          }
          continue;
        }
        pumpMeetingWhiteboardSync(socket, peer, spot, cached.frames, cached.revision);
      }
    }

    function releasePresenterLocksForPeer(peer, { onlyIfOutsideZone = false } = {}) {
      const peerId = peer?.player?.id;
      if (!peerId) return;
      clearMeetingPointersForPeer(peer, { onlyIfOutsideZone });
      for (const spot of MEETING_SPOTS) {
        const screen = findSpotScreenByPresenter(spot.id, peerId);
        if (screen) {
          const stillInside =
            onlyIfOutsideZone && !peer.riding && meetingSpotDistance(peer.player, spot) !== null;
          if (!stillInside) {
            stopMeetingScreenEntry(spot.id, screen, {
              actor: peer,
              reason: onlyIfOutsideZone ? 'left_spot' : 'presenter_unavailable',
            });
          }
        }
        const lock = meetingPresenters[spot.id];
        if (!lock || lock.presenterId !== peerId) continue;
        if (onlyIfOutsideZone && !peer.riding && meetingSpotDistance(peer.player, spot) !== null) {
          continue;
        }
        meetingPresenters[spot.id] = null;
        broadcastMeetingPresenter(spot.id);
      }
    }

    function compactDepartedAnonymousVotes(poll) {
      if (!poll?.anonymous || !poll.votes?.size) return;
      if (!Array.isArray(poll.archivedCounts)) {
        poll.archivedCounts = new Array(poll.options.length).fill(0);
      }
      if (!Number.isInteger(poll.archivedVoters)) {
        poll.archivedVoters = 0;
      }
      const activePlayerIds = new Set();
      for (const activePeer of players.values()) {
        activePlayerIds.add(activePeer.player.id);
      }
      for (const [voterId, selection] of poll.votes.entries()) {
        if (activePlayerIds.has(voterId)) continue;
        poll.votes.delete(voterId);
        const rawIndices =
          selection instanceof Set
            ? Array.from(selection)
            : Number.isInteger(selection)
              ? [selection]
              : [];
        let hasValidVote = false;
        for (const optionIndex of rawIndices) {
          if (
            Number.isInteger(optionIndex) &&
            optionIndex >= 0 &&
            optionIndex < poll.options.length
          ) {
            poll.archivedCounts[optionIndex] += 1;
            hasValidVote = true;
          }
        }
        if (hasValidVote) {
          poll.archivedVoters += 1;
        }
      }
    }

    function prunePollVotesForPeer(peer) {
      const peerId = peer?.player?.id;
      if (!peerId) return;
      for (const spot of MEETING_SPOTS) {
        const poll = meetingPolls[spot.id];
        if (poll?.status !== 'open') continue;
        if (poll.anonymous) continue;
        if (!poll.votes.delete(peerId)) continue;
        if (players.size > 0) {
          broadcastMeetingPoll('vote', spot.id, peer, poll);
        }
      }
    }
    let unlisted = isCustomRoom ? Boolean(options.unlisted) : false;
    let locked = false;
    let micsLocked = false;
    let camerasLocked = false;
    let chatPaused = false;
    let topic = isCustomRoom ? text(options.topic, ROOM_TOPIC_MAX_LENGTH) : '';
    let passcodeSalt =
      isCustomRoom && typeof options.passcodeSalt === 'string' && options.passcodeSalt
        ? options.passcodeSalt
        : null;
    let passcodeHash =
      isCustomRoom && passcodeSalt && Buffer.isBuffer(options.passcodeHash)
        ? options.passcodeHash
        : null;
    if (!passcodeHash) passcodeSalt = null;
    let passcodeGeneration = 0;
    let disposed = false;
    let hostId = null;
    const coHostIds = new Set();
    const spotlightSpeakerIds = new Set();
    const bannedEntries = new Map();
    const bannedIdByIp = new Map();
    const kickedByIp = new Map();
    const pendingKnocks = new Map();
    const admissionTokens = new Map();
    const knockDenyCooldownByIp = new Map();
    const kickedById = new Map();
    let lastGatherAllAt = -Infinity;
    let moveFlushTimer = null;
    let idleTimer = null;
    let emptyOrder = ++emptyRoomSeq;

    function isRoomHost(peer) {
      return isCustomRoom && Boolean(hostId) && peer?.player?.id === hostId;
    }

    function isRoomCoHost(peer) {
      return isCustomRoom && Boolean(peer?.player?.id) && coHostIds.has(peer.player.id);
    }

    function isRoomModerator(peer) {
      return isRoomHost(peer) || isRoomCoHost(peer);
    }

    function canModerateTargetId(actorPeer, targetId) {
      if (!actorPeer?.player?.id || !targetId) return false;
      if (actorPeer.player.id === targetId) return false;
      if (isRoomHost(actorPeer)) return true;
      if (isRoomCoHost(actorPeer)) {
        return targetId !== hostId && !coHostIds.has(targetId);
      }
      return false;
    }

    function canModerateTarget(actorPeer, targetPeer) {
      return canModerateTargetId(actorPeer, targetPeer?.player?.id);
    }

    function recordSessionBan(ip, targetName = '', byName = '', nowMs = Date.now()) {
      const normalizedIp = typeof ip === 'string' && ip && ip !== 'unknown' ? ip : null;
      if (normalizedIp) {
        const existingId = bannedIdByIp.get(normalizedIp);
        if (existingId) {
          bannedEntries.delete(existingId);
          bannedIdByIp.delete(normalizedIp);
        }
      }
      while (bannedEntries.size >= MAX_BANNED_ENTRIES) {
        const oldest = bannedEntries.entries().next().value;
        if (!oldest) break;
        const [oldestId, oldestEntry] = oldest;
        bannedEntries.delete(oldestId);
        if (oldestEntry.ip && bannedIdByIp.get(oldestEntry.ip) === oldestId) {
          bannedIdByIp.delete(oldestEntry.ip);
        }
      }
      const banId = randomUUID();
      const entry = {
        banId,
        ip: normalizedIp,
        name: targetName,
        byName,
        bannedAt: nowMs,
      };
      bannedEntries.set(banId, entry);
      if (normalizedIp) {
        bannedIdByIp.set(normalizedIp, banId);
      }
      return entry;
    }

    function isIpBanned(ip) {
      return Boolean(typeof ip === 'string' && ip && ip !== 'unknown' && bannedIdByIp.has(ip));
    }

    function clearSessionBan(banId) {
      if (typeof banId !== 'string' || !banId || banId.length > 64) return null;
      const entry = bannedEntries.get(banId);
      if (!entry) return null;
      bannedEntries.delete(banId);
      if (entry.ip && bannedIdByIp.get(entry.ip) === banId) {
        bannedIdByIp.delete(entry.ip);
      }
      if (entry.ip) {
        const kickRecord = kickedByIp.get(entry.ip);
        if (kickRecord) {
          kickedByIp.delete(entry.ip);
          kickedById.delete(kickRecord.id);
        }
      }
      return { banId: entry.banId, targetName: entry.name || '' };
    }

    function getSanitizedBannedList() {
      const list = [];
      for (const entry of bannedEntries.values()) {
        list.push({
          banId: entry.banId,
          name: entry.name,
          byName: entry.byName,
          bannedAt: entry.bannedAt,
        });
      }
      return list;
    }

    function pruneExpiredKicks(nowMs = Date.now()) {
      for (const [kickedIp, record] of kickedByIp) {
        if (record.expiresAt <= nowMs) {
          kickedByIp.delete(kickedIp);
          kickedById.delete(record.id);
        }
      }
    }

    function recordKickCooldown(ip, nowMs = Date.now(), targetName = '') {
      if (kickCooldownMs <= 0 || !ip || ip === 'unknown') return null;
      pruneExpiredKicks(nowMs);
      const existing = kickedByIp.get(ip);
      if (existing) {
        kickedByIp.delete(ip);
        kickedById.delete(existing.id);
      }
      while (kickedByIp.size >= MAX_KICKED_IPS) {
        const oldest = kickedByIp.entries().next().value;
        if (!oldest) break;
        const [oldestIp, oldestRecord] = oldest;
        kickedByIp.delete(oldestIp);
        kickedById.delete(oldestRecord.id);
      }
      const kickId = randomUUID();
      const expiresAt = nowMs + kickCooldownMs;
      kickedByIp.set(ip, { id: kickId, expiresAt, targetName });
      kickedById.set(kickId, ip);
      return { kickId, retryAfterMs: kickCooldownMs };
    }

    function getKickCooldownRemainingMs(ip, nowMs = Date.now()) {
      if (kickCooldownMs <= 0 || !ip || ip === 'unknown') return 0;
      const record = kickedByIp.get(ip);
      if (!record) return 0;
      const remainingMs = record.expiresAt - nowMs;
      if (remainingMs <= 0) {
        kickedByIp.delete(ip);
        kickedById.delete(record.id);
        return 0;
      }
      return Math.ceil(remainingMs);
    }

    function isIpKicked(ip, nowMs = Date.now()) {
      return getKickCooldownRemainingMs(ip, nowMs) > 0;
    }

    function clearKickCooldown(kickId, nowMs = Date.now()) {
      if (typeof kickId !== 'string' || !kickId || kickId.length > 64) return null;
      pruneExpiredKicks(nowMs);
      const ip = kickedById.get(kickId);
      if (!ip) return null;
      const record = kickedByIp.get(ip);
      kickedById.delete(kickId);
      if (record && record.id === kickId) {
        kickedByIp.delete(ip);
      }
      return { kickId, targetName: record?.targetName || '' };
    }

    function pruneExpiredKnockDenials(nowMs = Date.now()) {
      for (const [deniedIp, expiresAt] of knockDenyCooldownByIp) {
        if (expiresAt <= nowMs) knockDenyCooldownByIp.delete(deniedIp);
      }
    }

    function recordKnockDenyCooldown(ip, nowMs = Date.now()) {
      if (knockDenyCooldownMs <= 0 || !ip || ip === 'unknown') return;
      pruneExpiredKnockDenials(nowMs);
      knockDenyCooldownByIp.delete(ip);
      while (knockDenyCooldownByIp.size >= MAX_KNOCK_DENY_IPS) {
        const oldestIp = knockDenyCooldownByIp.keys().next().value;
        if (oldestIp === undefined) break;
        knockDenyCooldownByIp.delete(oldestIp);
      }
      knockDenyCooldownByIp.set(ip, nowMs + knockDenyCooldownMs);
    }

    function isKnockDenyCoolingDown(ip, nowMs = Date.now()) {
      if (knockDenyCooldownMs <= 0 || !ip || ip === 'unknown') return false;
      const expiresAt = knockDenyCooldownByIp.get(ip);
      if (expiresAt === undefined) return false;
      if (expiresAt <= nowMs) {
        knockDenyCooldownByIp.delete(ip);
        return false;
      }
      return true;
    }

    function findHostEntry() {
      if (!isCustomRoom || !hostId) return null;
      return findPeerById(hostId);
    }

    function sendKnockRequestToSocket(targetSocket, knock) {
      if (!targetSocket || targetSocket.readyState !== WebSocket.OPEN) return;
      send(
        targetSocket,
        JSON.stringify({
          type: 'knock_request',
          knockId: knock.id,
          roomId: id,
          name: knock.name,
          ...(knock.note ? { note: knock.note } : {}),
          pendingCount: pendingKnocks.size,
          expiresAt: knock.expiresAt,
        }),
      );
    }

    function sendKnockResolvedToSocket(targetSocket, knockId, reason) {
      if (!targetSocket || targetSocket.readyState !== WebSocket.OPEN) return;
      send(
        targetSocket,
        JSON.stringify({
          type: 'knock_resolved',
          knockId,
          roomId: id,
          reason,
        }),
      );
    }

    function sendKnockResolvedToHost(knockId, reason) {
      const host = findHostEntry();
      if (host) sendKnockResolvedToSocket(host.socket, knockId, reason);
    }

    function forwardPendingKnocksToHost() {
      const host = findHostEntry();
      if (!host || pendingKnocks.size === 0) return;
      for (const knock of pendingKnocks.values()) {
        sendKnockRequestToSocket(host.socket, knock);
      }
    }

    function dismissPendingKnocksOnSocket(targetSocket, reason) {
      if (!targetSocket || pendingKnocks.size === 0) return;
      for (const knockId of pendingKnocks.keys()) {
        sendKnockResolvedToSocket(targetSocket, knockId, reason);
      }
    }

    function consumeAdmissionToken(token) {
      if (typeof token !== 'string' || !token) return;
      const record = admissionTokens.get(token);
      if (!record) return;
      clearTimeout(record.timer);
      admissionTokens.delete(token);
    }

    function peekAdmissionToken(token, ip, nowMs = Date.now()) {
      if (typeof token !== 'string' || !token) return null;
      const record = admissionTokens.get(token);
      if (!record) return null;
      if (record.expiresAt <= nowMs || record.passcodeGeneration !== passcodeGeneration) {
        consumeAdmissionToken(token);
        return null;
      }
      if (record.ip !== ip) return null;
      return record;
    }

    function issueAdmissionToken(ip, verifiedPasscodeGeneration) {
      const token = randomUUID();
      const expiresAt = Date.now() + knockAdmissionTtlMs;
      const timer = setTimeout(() => {
        admissionTokens.delete(token);
      }, knockAdmissionTtlMs);
      timer.unref?.();
      admissionTokens.set(token, {
        ip,
        passcodeGeneration: verifiedPasscodeGeneration,
        expiresAt,
        timer,
      });
      return { admissionToken: token, expiresAt };
    }

    function expireKnock(knockId, reason = 'expired') {
      const knock = pendingKnocks.get(knockId);
      if (!knock) return false;
      clearTimeout(knock.timer);
      pendingKnocks.delete(knockId);
      knock.onSettled?.();
      if (knock.socket.readyState === WebSocket.OPEN) {
        send(
          knock.socket,
          JSON.stringify({
            type: 'knock_expired',
            knockId,
            roomId: id,
            reason,
          }),
        );
        knock.socket.close(1000, reason === 'room_closed' ? 'Room closed' : 'Knock expired');
      }
      if (reason !== 'room_closed') {
        sendKnockResolvedToHost(knockId, reason);
      }
      return true;
    }

    function expireAllPendingKnocks(reason = 'room_closed') {
      for (const knockId of [...pendingKnocks.keys()]) {
        expireKnock(knockId, reason);
      }
    }

    function admitPendingKnock(knock) {
      if (players.size >= ROOM_CAPACITY) {
        if (knock.socket.readyState === WebSocket.OPEN) {
          send(
            knock.socket,
            JSON.stringify({
              type: 'error',
              code: 'room_full',
              message: 'This room is full. Try again shortly.',
            }),
          );
          knock.socket.close(1013, 'Room full');
        }
        return { ok: false, reason: 'room_full' };
      }
      const { admissionToken, expiresAt } = issueAdmissionToken(knock.ip, knock.passcodeGeneration);
      if (knock.socket.readyState === WebSocket.OPEN) {
        send(
          knock.socket,
          JSON.stringify({
            type: 'knock_admitted',
            knockId: knock.id,
            roomId: id,
            admissionToken,
            expiresAt,
          }),
        );
        armPreJoinTimer(knock.socket);
      }
      return { ok: true, admissionToken, expiresAt };
    }

    function denyPendingKnock(knock, reason = '') {
      recordKnockDenyCooldown(knock.ip);
      if (knock.socket.readyState === WebSocket.OPEN) {
        send(
          knock.socket,
          JSON.stringify({
            type: 'knock_denied',
            knockId: knock.id,
            roomId: id,
            ...(reason ? { reason } : {}),
          }),
        );
        knock.socket.close(1008, 'Entry declined by host');
      }
    }

    function admitAllPendingKnocksOnUnlock() {
      if (pendingKnocks.size === 0) return;
      const host = findHostEntry();
      for (const [knockId, knock] of [...pendingKnocks.entries()]) {
        clearTimeout(knock.timer);
        pendingKnocks.delete(knockId);
        knock.onSettled?.();
        admitPendingKnock(knock);
        if (host) sendKnockResolvedToSocket(host.socket, knockId, 'unlocked');
      }
    }

    function addPendingKnock(
      socket,
      name,
      ip,
      verifiedPasscodeGeneration,
      onSettled = null,
      note = '',
    ) {
      if (pendingKnocks.size >= maxPendingKnocksPerRoom) {
        return { ok: false, code: 'knock_queue_full' };
      }
      const knockId = randomUUID();
      const nowMs = Date.now();
      const expiresAt = nowMs + knockTtlMs;
      const timer = setTimeout(() => {
        expireKnock(knockId, 'expired');
      }, knockTtlMs);
      timer.unref?.();
      const sanitizedNote = sanitizeKnockText(note);
      const knock = {
        id: knockId,
        socket,
        name,
        note: sanitizedNote,
        ip,
        passcodeGeneration: verifiedPasscodeGeneration,
        createdAt: nowMs,
        expiresAt,
        timer,
        onSettled,
      };
      pendingKnocks.set(knockId, knock);
      clearPreJoinTimer(socket);
      send(
        socket,
        JSON.stringify({
          type: 'knock_pending',
          knockId,
          roomId: id,
          expiresAt,
        }),
      );
      const host = findHostEntry();
      if (host) {
        sendKnockRequestToSocket(host.socket, knock);
      }
      return { ok: true, knockId, expiresAt };
    }

    function cancelPendingKnock(knockId, reason = 'cancelled') {
      const knock = pendingKnocks.get(knockId);
      if (!knock) return false;
      clearTimeout(knock.timer);
      pendingKnocks.delete(knockId);
      knock.onSettled?.();
      sendKnockResolvedToHost(knockId, reason);
      return true;
    }

    function resolveModerationTarget(
      peer,
      message,
      { allowSelf = false, requirePrimaryHost = false, enforceHierarchy = false } = {},
    ) {
      if (requirePrimaryHost ? !isRoomHost(peer) : !isRoomModerator(peer)) return null;
      const targetId = typeof message.targetId === 'string' ? message.targetId.trim() : '';
      if (!isValidPeerId(targetId) || (!allowSelf && targetId === peer.player.id)) return null;
      const target = findPeerById(targetId);
      if (!target) return null;
      if (
        enforceHierarchy &&
        target.peer.player.id !== peer.player.id &&
        !canModerateTarget(peer, target.peer)
      ) {
        return null;
      }
      if (!consumeToken(peer.rateLimits.hostModeration)) return null;
      return target;
    }

    function applyHostMute(targetSocket, targetPeer, byName, { all = false, locked = false } = {}) {
      targetPeer.player.mic = false;
      targetPeer.player.speaking = false;
      broadcast({
        type: 'voice',
        id: targetPeer.player.id,
        mic: false,
        speaking: false,
      });
      send(
        targetSocket,
        JSON.stringify({
          type: 'host_moderation',
          action: 'muted',
          ...(all ? { all: true } : null),
          ...(locked ? { locked: true } : null),
          byName,
        }),
      );
    }

    function isPeerExemptFromMicLock(peer) {
      return isRoomModerator(peer) || Boolean(peer?.hostSpotlight);
    }

    function enforceMicsLockedForAudience(hostSocket, hostPeer) {
      for (const [targetSocket, targetPeer] of players) {
        if (targetSocket === hostSocket || targetPeer.player.id === hostPeer.player.id) continue;
        if (isPeerExemptFromMicLock(targetPeer)) continue;
        if (!targetPeer.player.mic && !targetPeer.player.speaking) continue;
        applyHostMute(targetSocket, targetPeer, hostPeer.player.name, { all: true, locked: true });
      }
    }

    function applyHostCameraLock(targetSocket, targetPeer, byName) {
      targetPeer.player.camera = false;
      broadcastCameraStateForPeer(targetSocket, targetPeer, false);
      send(
        targetSocket,
        JSON.stringify({
          type: 'host_moderation',
          action: 'camera_locked',
          byName,
        }),
      );
    }

    function enforceCamerasLockedForAudience(hostSocket, hostPeer) {
      for (const [targetSocket, targetPeer] of players) {
        if (targetSocket === hostSocket || targetPeer.player.id === hostPeer.player.id) continue;
        if (isRoomModerator(targetPeer)) continue;
        if (!targetPeer.player.camera) continue;
        applyHostCameraLock(targetSocket, targetPeer, hostPeer.player.name);
      }
    }

    function applyHostLowerHand(
      hostSocket,
      targetSocket,
      targetPeer,
      byName,
      { all = false } = {},
    ) {
      targetPeer.player.handRaised = false;
      targetPeer.player.handRaisedAt = null;
      broadcast({
        type: 'raise_hand',
        id: targetPeer.player.id,
        raised: false,
        handRaisedAt: null,
      });
      if (targetSocket !== hostSocket) {
        send(
          targetSocket,
          JSON.stringify({
            type: 'host_moderation',
            action: 'hand_lowered',
            ...(all ? { all: true } : null),
            byName,
          }),
        );
      }
    }

    function sendModerationResult(socket, action, details) {
      send(
        socket,
        JSON.stringify({
          type: 'host_moderation_result',
          action,
          ...details,
        }),
      );
    }

    function sendModerationRejected(socket, action, reason) {
      send(
        socket,
        JSON.stringify({
          type: 'host_moderation_rejected',
          action,
          reason,
        }),
      );
    }

    function getRoomSettingsFor(playerId) {
      const isHost = isCustomRoom && Boolean(hostId && playerId === hostId);
      const isCoHost = isCustomRoom && Boolean(playerId) && coHostIds.has(playerId);
      const isModerator = isHost || isCoHost;
      return {
        unlisted,
        locked,
        hasPasscode: Boolean(passcodeHash),
        isHost,
        isCoHost,
        hostId: isCustomRoom ? hostId : null,
        coHostIds: isCustomRoom ? [...coHostIds] : [],
        spotlightSpeakerIds: isCustomRoom ? [...spotlightSpeakerIds] : [],
        bannedList: isModerator ? getSanitizedBannedList() : [],
        topic,
        micsLocked,
        camerasLocked,
        chatPaused,
      };
    }

    function broadcastRoomSettings(extra = null) {
      for (const [targetSocket, targetPeer] of players) {
        if (targetSocket.readyState !== WebSocket.OPEN) continue;
        send(
          targetSocket,
          JSON.stringify({
            type: 'room_settings',
            roomSettings: getRoomSettingsFor(targetPeer.player.id),
            ...(extra ?? null),
          }),
        );
      }
    }

    function sendRoomSettingsRateLimited(socket) {
      send(socket, JSON.stringify({ type: 'room_settings_rejected', reason: 'rate_limited' }));
    }

    function applyRoomSettingsFields({
      nextUnlisted,
      nextLocked,
      nextTopic,
      nextMicsLocked,
      nextCamerasLocked,
      nextChatPaused,
    }) {
      let changed = false;
      if (nextUnlisted !== undefined && unlisted !== nextUnlisted) {
        unlisted = nextUnlisted;
        changed = true;
      }
      if (nextLocked !== undefined && locked !== nextLocked) {
        locked = nextLocked;
        changed = true;
      }
      if (nextTopic !== undefined && topic !== nextTopic) {
        topic = nextTopic;
        changed = true;
      }
      if (nextMicsLocked !== undefined && micsLocked !== nextMicsLocked) {
        micsLocked = nextMicsLocked;
        changed = true;
      }
      if (nextCamerasLocked !== undefined && camerasLocked !== nextCamerasLocked) {
        camerasLocked = nextCamerasLocked;
        changed = true;
      }
      if (nextChatPaused !== undefined && chatPaused !== nextChatPaused) {
        chatPaused = nextChatPaused;
        changed = true;
      }
      return changed;
    }

    function getOccupantPreview() {
      if (locked || passcodeHash) return [];
      const names = [];
      for (const peer of players.values()) {
        if (peer.player.quietMode) continue;
        names.push(peer.player.name);
        if (names.length >= OCCUPANT_PREVIEW_LIMIT) break;
      }
      return names;
    }

    function clearMoveFlushTimer() {
      if (!moveFlushTimer) return;
      clearTimeout(moveFlushTimer);
      moveFlushTimer = null;
    }

    function clearDirtyMove(socket) {
      if (!dirtyMoves.delete(socket)) return;
      if (dirtyMoves.size === 0) clearMoveFlushTimer();
    }

    function flushMoves() {
      moveFlushTimer = null;
      if (dirtyMoves.size === 0) return;
      const soleMover = dirtyMoves.size === 1 ? dirtyMoves.keys().next().value : null;
      if (soleMover && players.size <= 1) {
        dirtyMoves.clear();
        return;
      }
      const data = Buffer.from(
        JSON.stringify({ type: 'moves', moves: [...dirtyMoves.values()] }),
        'utf8',
      );
      dirtyMoves.clear();
      for (const socket of players.keys()) {
        if (socket === soleMover) continue;
        if (socket.readyState !== WebSocket.OPEN) continue;
        if (socket.bufferedAmount > MAX_BACKLOG) {
          socket.terminate();
          continue;
        }
        if (socket.bufferedAmount >= MOVE_BACKLOG) continue;
        socket.send(data, TEXT_FRAME_OPTIONS);
      }
    }

    function queueMove(socket, peer) {
      const { player, moveSnapshot } = peer;
      moveSnapshot.x = quantizeMoveCoord(player.x);
      moveSnapshot.north = quantizeMoveCoord(player.north);
      moveSnapshot.floor = quantizeMoveCoord(player.floor);
      moveSnapshot.angle = quantizeMoveCoord(player.angle);
      moveSnapshot.sitting = Boolean(player.sitting);
      if (moveSnapshot.sitting && Number.isFinite(player.sitDrop)) {
        moveSnapshot.sitDrop = normalizeSitDrop(player.sitDrop, STANDARD_SIT_BODY_DROP);
      } else {
        delete moveSnapshot.sitDrop;
      }
      dirtyMoves.set(socket, moveSnapshot);
      if (!moveFlushTimer) {
        moveFlushTimer = setTimeout(flushMoves, moveFlushIntervalMs);
        moveFlushTimer.unref?.();
      }
    }

    function cancelIdleReclaim() {
      if (idleTimer !== null) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
    }

    function scheduleIdleReclaim() {
      if (players.size > 0 || resumeSessions.size > 0) return;
      cancelIdleReclaim();
      idleTimer = setTimeout(() => {
        idleTimer = null;
        if (players.size === 0 && resumeSessions.size === 0 && rooms.get(id) === instance) {
          if (id === DEFAULT_ROOM_ID) {
            purgeBinaryAssets();
          } else {
            dispose();
            rooms.delete(id);
          }
        }
      }, roomIdleTtlMs);
      idleTimer.unref?.();
    }

    function broadcast(message, except, { droppable = false } = {}) {
      if (players.size === 0 || (players.size === 1 && except && players.has(except))) return;
      const data = Buffer.from(JSON.stringify(message), 'utf8');
      for (const socket of players.keys()) {
        if (socket === except) continue;
        if (droppable && socket.bufferedAmount >= MOVE_BACKLOG) continue;
        send(socket, data);
      }
    }

    function storeResumeSession(peer) {
      const token = peer.resumeToken;
      if (!token) return;
      clearResumeSession(token);
      if (maxResumeSessions <= 0 || maxResumeSessionsPerIp <= 0) return;

      let ipCount = 0;
      for (const entry of globalResumeSessions.values()) {
        if (entry.ip === peer.ip) ipCount += 1;
      }
      while (ipCount >= maxResumeSessionsPerIp) {
        if (!evictOldestGlobalResumeSessionForIp(peer.ip, instance)) break;
        ipCount -= 1;
      }
      while (globalResumeSessions.size >= maxResumeSessions) {
        if (!evictOldestGlobalResumeSession(instance)) break;
      }

      const timer = setTimeout(() => {
        resumeSessions.delete(token);
        globalResumeSessions.delete(token);
        scheduleIdleReclaim();
      }, resumeTtlMs);
      timer.unref?.();
      const resumePose = peer.seat
        ? resolveStandUpPose(peer)
        : { x: peer.player.x, north: peer.player.north, floor: peer.player.floor };
      const resumeSitting = peer.seat ? false : Boolean(peer.player.sitting);
      resumeSessions.set(token, {
        ip: peer.ip,
        passcodeGeneration,
        id: peer.player.id,
        name: peer.player.name,
        color: peer.player.color,
        x: resumePose.x,
        north: resumePose.north,
        floor: resumePose.floor,
        angle: peer.player.angle,
        sitting: resumeSitting,
        status: normalizePresenceStatus(peer.player.status),
        statusText: normalizeCustomStatusText(peer.player.statusText),
        statusEmoji: normalizeCustomStatusEmoji(peer.player.statusEmoji),
        statusExpiresAt: normalizeStatusExpiresAt(peer.player.statusExpiresAt, {
          now: Date.now(),
          maxMs: MAX_STATUS_AUTO_CLEAR_MS,
        }),
        ridingVehicleId: peer.riding?.vehicle?.id ?? null,
        quietMode: Boolean(peer.player.quietMode),
        handRaised: Boolean(peer.player.handRaised),
        handRaisedAt:
          peer.player.handRaised && Number.isFinite(peer.player.handRaisedAt)
            ? peer.player.handRaisedAt
            : null,
        profile: normalizeVisitorProfile(peer.player.profile),
        blockedIds: [...peer.blockedIds],
        timer,
      });
      globalResumeSessions.set(token, { room: instance, ip: peer.ip });
    }

    function clearResumeSession(token) {
      if (!token) return;
      const record = resumeSessions.get(token);
      if (!record) return;
      clearTimeout(record.timer);
      resumeSessions.delete(token);
      globalResumeSessions.delete(token);
    }

    function clearAllResumeSessions() {
      for (const [token, record] of resumeSessions) {
        clearTimeout(record.timer);
        globalResumeSessions.delete(token);
      }
      resumeSessions.clear();
    }

    function peekResumeSession(token, ip) {
      if (typeof token !== 'string' || !token) return null;
      const record = resumeSessions.get(token);
      if (!record) return null;
      if (record.passcodeGeneration !== passcodeGeneration) {
        clearResumeSession(token);
        scheduleIdleReclaim();
        return null;
      }
      if (record.ip !== ip) return null;
      return record;
    }

    function findPeerById(targetId) {
      if (!targetId) return null;
      for (const [candidateSocket, candidatePeer] of players) {
        if (candidatePeer.player.id === targetId) {
          return { socket: candidateSocket, peer: candidatePeer };
        }
      }
      return null;
    }

    function sendTypingUpdate(
      socket,
      peer,
      typing,
      target = null,
      scope = 'room',
      { groupKey = null } = {},
    ) {
      if (Array.isArray(target)) {
        const availableTargets = [];
        for (const candidate of target) {
          if (
            candidate &&
            candidate.socket.readyState === WebSocket.OPEN &&
            isPeerAvailableTo(candidate.peer, peer.player.id)
          ) {
            availableTargets.push(candidate);
          }
        }
        if (availableTargets.length === 0) return;
        const toIds = availableTargets.map((item) => item.peer.player.id);
        const payload = Buffer.from(
          JSON.stringify({
            type: 'typing',
            id: peer.player.id,
            name: peer.player.name,
            typing,
            dm: true,
            toIds,
            ...(groupKey ? { groupKey } : {}),
          }),
          'utf8',
        );
        for (const candidate of availableTargets) {
          send(candidate.socket, payload);
        }
        return;
      }
      if (target) {
        if (
          target.socket.readyState !== WebSocket.OPEN ||
          !isPeerAvailableTo(target.peer, peer.player.id)
        ) {
          return;
        }
        send(
          target.socket,
          JSON.stringify({
            type: 'typing',
            id: peer.player.id,
            name: peer.player.name,
            typing,
            dm: true,
            to: target.peer.player.id,
          }),
        );
        return;
      }
      if (scope === 'nearby') {
        const payload = Buffer.from(
          JSON.stringify({
            type: 'typing',
            id: peer.player.id,
            name: peer.player.name,
            typing,
            scope: 'nearby',
          }),
          'utf8',
        );
        forEachNearbyListener(socket, peer, (listenerSocket) => {
          send(listenerSocket, payload);
        });
        return;
      }
      broadcast(
        {
          type: 'typing',
          id: peer.player.id,
          name: peer.player.name,
          typing,
        },
        socket,
      );
    }

    function clearPeerTyping(socket, peer) {
      if (!peer.typing) return;
      const prevTo = peer.typingTo;
      const prevToIds = peer.typingToIds;
      const prevGroupKey = peer.typingGroupKey;
      const prevScope = peer.typingScope ?? 'room';
      peer.typing = false;
      peer.typingTo = null;
      peer.typingToIds = null;
      peer.typingGroupKey = null;
      peer.typingScope = 'room';
      if (Array.isArray(prevToIds) && prevToIds.length > 0) {
        const targets = prevToIds.map((id) => findPeerById(id)).filter(Boolean);
        if (targets.length > 0) {
          sendTypingUpdate(socket, peer, false, targets, 'room', { groupKey: prevGroupKey });
        }
        return;
      }
      if (prevTo) {
        const target = findPeerById(prevTo);
        if (target) sendTypingUpdate(socket, peer, false, target);
        return;
      }
      sendTypingUpdate(socket, peer, false, null, prevScope);
    }

    function deliverDirectMessage(
      socket,
      peer,
      targetId,
      { line, replyTo, now, finalizeAttachment },
    ) {
      const normalizedTargetId = typeof targetId === 'string' ? targetId.trim() : '';
      const target =
        normalizedTargetId && normalizedTargetId !== peer.player.id
          ? findPeerById(normalizedTargetId)
          : null;
      if (!target || target.socket.readyState !== WebSocket.OPEN) {
        sendChatError(socket, 'recipient_offline', 'That visitor is no longer in the district.');
        return;
      }
      if (!isPeerAvailableTo(target.peer, peer.player.id)) {
        sendChatError(
          socket,
          'recipient_unavailable',
          'That visitor is not available for direct messages right now.',
        );
        return;
      }
      const dmReply = resolveReplyToSnapshot(replyTo, {
        scope: 'dm',
        peerId: peer.player.id,
        targetId: target.peer.player.id,
      });
      if (!dmReply.ok) {
        sendChatError(socket, 'reply_invalid', 'That message is no longer available to reply to.');
        return;
      }
      peer.chatAt = now;
      clearPeerTyping(socket, peer);
      const messageId = randomUUID();
      const ts = Date.now();
      const dmAudienceIds = new Set([peer.player.id, target.peer.player.id]);
      const attachmentMeta = finalizeAttachment(messageId, 'dm', dmAudienceIds);
      const dmRecord = {
        scope: 'dm',
        id: peer.player.id,
        name: peer.player.name,
        text: line,
        ts,
        deleted: false,
        deletedByHost: false,
        audienceIds: dmAudienceIds,
        reactions: new Map(),
        ...(attachmentMeta
          ? {
              attachmentAssetId: attachmentMeta.assetId,
              attachmentAlt: attachmentMeta.alt,
              attachmentFilename: attachmentMeta.filename,
              attachmentKind: attachmentMeta.kind,
            }
          : {}),
      };
      rememberScopedChat(messageId, dmRecord);
      const payload = JSON.stringify({
        type: 'chat',
        messageId,
        id: peer.player.id,
        name: peer.player.name,
        color: peer.player.color,
        text: line,
        ts,
        dm: true,
        to: target.peer.player.id,
        toName: target.peer.player.name,
        ...(attachmentMeta ? { attachment: attachmentMeta } : {}),
        ...(dmReply.replyTo ? { replyTo: dmReply.replyTo } : {}),
      });
      send(socket, payload);
      send(target.socket, payload);
      scheduleChatLinkPreview(messageId, dmRecord, socket, peer, line);
    }

    function updateDirectTyping(socket, peer, targetId, typing) {
      const normalizedTargetId = typeof targetId === 'string' ? targetId.trim() : '';
      if (!normalizedTargetId || normalizedTargetId === peer.player.id) return;
      const target = findPeerById(normalizedTargetId);
      if (
        !target ||
        target.socket.readyState !== WebSocket.OPEN ||
        !isPeerAvailableTo(target.peer, peer.player.id)
      ) {
        return;
      }
      if (peer.typing && (peer.typingTo !== normalizedTargetId || peer.typingToIds !== null)) {
        clearPeerTyping(socket, peer);
      }
      peer.typing = typing;
      peer.typingTo = typing ? normalizedTargetId : null;
      peer.typingToIds = null;
      peer.typingGroupKey = null;
      peer.typingScope = 'room';
      sendTypingUpdate(socket, peer, typing, target);
    }

    function forEachNearbyListener(socket, peer, callback, maxBacklog = Infinity) {
      forEachNearbyPeer(players, socket, peer, callback, maxBacklog, computeDirectionalVoiceVolume);
    }

    function clearPeerStatusExpiryTimer(peer) {
      if (peer?.statusExpiryTimer) {
        clearTimeout(peer.statusExpiryTimer);
        peer.statusExpiryTimer = null;
      }
    }

    function schedulePeerStatusExpiryTimer(socket, peer) {
      clearPeerStatusExpiryTimer(peer);
      if (disposed || !peer || players.get(socket) !== peer) return;
      const now = Date.now();
      const expiresAt = normalizeStatusExpiresAt(peer.player.statusExpiresAt, {
        now,
        maxMs: MAX_STATUS_AUTO_CLEAR_MS,
      });
      peer.player.statusExpiresAt = expiresAt;
      if (expiresAt === null) return;
      const delayMs = Math.max(0, expiresAt - now);
      const timer = setTimeout(() => {
        if (peer.statusExpiryTimer === timer) {
          peer.statusExpiryTimer = null;
        }
        if (disposed || players.get(socket) !== peer) return;
        if (peer.player.statusExpiresAt !== expiresAt) return;
        peer.player.status = 'active';
        peer.player.statusText = '';
        peer.player.statusEmoji = '';
        peer.player.statusExpiresAt = null;
        broadcast({
          type: 'status',
          id: peer.player.id,
          status: peer.player.status,
          afk: peer.player.afk,
          statusText: peer.player.statusText,
          statusEmoji: peer.player.statusEmoji,
          statusExpiresAt: peer.player.statusExpiresAt,
        });
      }, delayMs);
      timer.unref?.();
      peer.statusExpiryTimer = timer;
    }

    function remove(socket, { explicitLeave = false } = {}) {
      clearDirtyMove(socket);
      const peer = players.get(socket);
      if (!peer) return;
      clearPeerStatusExpiryTimer(peer);
      cancelAllPendingWhiteboardSyncs(peer);
      clearWhiteboardHistoryForPeer(peer.player.id);
      clearPeerTyping(socket, peer);
      players.delete(socket);
      const wasHost = isCustomRoom && hostId === peer.player.id;
      const wasCoHost = isCustomRoom && coHostIds.delete(peer.player.id);
      const wasSpotlight = isCustomRoom && spotlightSpeakerIds.delete(peer.player.id);
      peer.hostSpotlight = false;
      if (wasHost) {
        let nextPeer = null;
        for (const candidatePeer of players.values()) {
          if (coHostIds.has(candidatePeer.player.id)) {
            nextPeer = candidatePeer;
            break;
          }
        }
        if (!nextPeer) {
          nextPeer = players.values().next().value ?? null;
        }
        hostId = nextPeer ? nextPeer.player.id : null;
        if (hostId) {
          coHostIds.delete(hostId);
        }
      }
      if (players.size === 0) emptyOrder = ++emptyRoomSeq;
      socketToRoom.delete(socket);
      decrement(playersByIp, peer.ip);
      if (explicitLeave) clearResumeSession(peer.resumeToken);
      else storeResumeSession(peer);
      releasePresenterLocksForPeer(peer);
      removeViewerFromAllMeetingScreens(peer.player.id);
      cleanupZoneLocksForDepartingPeer(peer);
      prunePollVotesForPeer(peer);
      pruneReactionsForPeer(peer.player.id);
      deleteUnattachedChatAssetsForPeer(peer.player.id);
      deleteOrphanedNearbyChatAssetsForPeer(peer.player.id);
      broadcast({ type: 'leave', id: peer.player.id });
      if (players.size === 0) {
        spotlightSpeakerIds.clear();
        expireAllPendingKnocks('room_closed');
      } else if (wasHost) {
        broadcastRoomSettings();
        forwardPendingKnocksToHost();
      } else if (wasCoHost || wasSpotlight) {
        broadcastRoomSettings();
      }
      scheduleIdleReclaim();
    }

    function join(
      socket,
      name,
      ip,
      resumeToken,
      invite = null,
      rawProfile = null,
      homeSpotId = null,
    ) {
      cancelIdleReclaim();
      emptyOrder = null;
      const existingPeers = [...players.values()];
      const existing = existingPeers.map((peer) => peer.player);
      clearPreJoinTimer(socket);
      const record = peekResumeSession(resumeToken, ip);
      let resumed = false;
      let pose;
      let playerId;
      let color;
      let status = 'active';
      let statusText = '';
      let statusEmoji = '';
      let statusExpiresAt = null;
      let quietMode = false;
      let handRaised = false;
      let handRaisedAt = null;
      let profile = normalizeVisitorProfile(rawProfile);
      const blockedIds = new Set();
      if (record) {
        clearResumeSession(resumeToken);
        resumed = true;
        pose = resolveResumePose(record, existing);
        playerId = existing.every((p) => p.id !== record.id) ? record.id : randomUUID();
        color = record.color || pickVisitorColor(existing);
        const resumeNow = Date.now();
        if (isStatusExpired(record.statusExpiresAt, { now: resumeNow })) {
          status = 'active';
          statusText = '';
          statusEmoji = '';
          statusExpiresAt = null;
        } else {
          status = normalizePresenceStatus(record.status);
          statusText = normalizeCustomStatusText(record.statusText);
          statusEmoji = normalizeCustomStatusEmoji(record.statusEmoji);
          statusExpiresAt =
            status === 'active' && !statusText && !statusEmoji
              ? null
              : normalizeStatusExpiresAt(record.statusExpiresAt, {
                  now: resumeNow,
                  maxMs: MAX_STATUS_AUTO_CLEAR_MS,
                });
        }
        quietMode = Boolean(record.quietMode);
        handRaised = Boolean(record.handRaised);
        handRaisedAt =
          handRaised && Number.isFinite(record.handRaisedAt) ? record.handRaisedAt : null;
        profile = normalizeVisitorProfile(record.profile);
        if (Array.isArray(record.blockedIds)) {
          for (const blockedId of record.blockedIds) {
            if (blockedIds.size >= MAX_BLOCKED_PEERS) break;
            if (isValidPeerId(blockedId) && blockedId !== playerId) {
              blockedIds.add(blockedId);
            }
          }
        }
      } else {
        pose = invite
          ? resolveInvitePose(invite, existingPeers, existing)
          : (resolveHomeSpotPose(homeSpotId, existing) ?? pickSpawnPose(existing));
        playerId = randomUUID();
        color = pickVisitorColor(existing);
      }
      const player = {
        id: playerId,
        name,
        color,
        x: pose.x,
        north: pose.north,
        floor: pose.floor,
        angle: pose.angle,
        sitting: Boolean(pose.sitting),
        mic: false,
        speaking: false,
        camera: false,
        status,
        afk: false,
        statusText,
        statusEmoji,
        statusExpiresAt,
        quietMode,
        handRaised,
        handRaisedAt,
        dancing: false,
        profile,
      };
      const idBytes = Buffer.from(player.id, 'ascii');
      const nextResumeToken = randomUUID();
      const now = performance.now();
      const peer = {
        player,
        seat: null,
        moveSnapshot: {
          id: player.id,
          x: quantizeMoveCoord(player.x),
          north: quantizeMoveCoord(player.north),
          floor: quantizeMoveCoord(player.floor),
          angle: quantizeMoveCoord(player.angle),
          sitting: Boolean(player.sitting),
        },
        idBytes,
        ip,
        resumeToken: nextResumeToken,
        moveAt: now,
        credit: MAX_CREDIT,
        chatAt: -Infinity,
        emoteAt: -Infinity,
        teleportAt: -Infinity,
        respawnAt: -Infinity,
        ringGlobalAt: -Infinity,
        ringTargetsAt: new Map(),
        followInviteGlobalAt: -Infinity,
        followInviteTargetsAt: new Map(),
        receivedFollowInvitesAt: new Map(),
        rateLimits: {
          move: createTokenBucket(MOVE_BURST, MOVE_INTERVAL, now),
          correction: createTokenBucket(MOVE_BURST, MOVE_INTERVAL, now),
          transit: createTokenBucket(TRANSIT_BURST, TRANSIT_INTERVAL, now),
          speaking: createTokenBucket(SPEAKING_BURST, SPEAKING_INTERVAL, now),
          voiceCaption: createTokenBucket(VOICE_CAPTION_BURST, VOICE_CAPTION_INTERVAL, now),
          mic: createTokenBucket(MIC_BURST, MIC_INTERVAL, now),
          status: createTokenBucket(STATUS_BURST, STATUS_INTERVAL, now),
          profile: createTokenBucket(PROFILE_BURST, PROFILE_INTERVAL, now),
          quiet: createTokenBucket(QUIET_BURST, QUIET_INTERVAL, now),
          blockPeer: createTokenBucket(BLOCK_PEER_BURST, BLOCK_PEER_INTERVAL, now),
          raiseHand: createTokenBucket(RAISE_HAND_BURST, RAISE_HAND_INTERVAL, now),
          typing: createTokenBucket(TYPING_BURST, TYPING_INTERVAL, now),
          chatReact: createTokenBucket(CHAT_REACT_BURST, CHAT_REACT_INTERVAL, now),
          chatEdit: createTokenBucket(CHAT_EDIT_BURST, CHAT_EDIT_INTERVAL, now),
          chatDelete: createTokenBucket(CHAT_DELETE_BURST, CHAT_DELETE_INTERVAL, now),
          chatPin: createTokenBucket(CHAT_PIN_BURST, CHAT_PIN_INTERVAL, now),
          chatUpload: createTokenBucket(CHAT_IMAGE_UPLOAD_BURST, CHAT_IMAGE_UPLOAD_INTERVAL, now),
          chatLinkPreview: createTokenBucket(
            chatLinkPreviewPeerBurst,
            chatLinkPreviewPeerIntervalMs,
            now,
          ),
          ping: createTokenBucket(PING_BURST, PING_INTERVAL, now),
          roomSettings: createTokenBucket(ROOM_SETTINGS_BURST, ROOM_SETTINGS_INTERVAL, now),
          hostModeration: createTokenBucket(HOST_MODERATION_BURST, HOST_MODERATION_INTERVAL, now),
          passcodeUpdate: createTokenBucket(passcodeUpdateBurst, passcodeUpdateIntervalMs, now),
          meetingSlide: createTokenBucket(MEETING_SLIDE_BURST, MEETING_SLIDE_INTERVAL, now),
          meetingDeck: createTokenBucket(MEETING_DECK_BURST, MEETING_DECK_INTERVAL, now),
          meetingPoll: createTokenBucket(MEETING_POLL_BURST, MEETING_POLL_INTERVAL, now),
          meetingTimer: createTokenBucket(MEETING_TIMER_BURST, MEETING_TIMER_INTERVAL, now),
          meetingWatch: createTokenBucket(MEETING_WATCH_BURST, MEETING_WATCH_INTERVAL, now),
          meetingNotes: createTokenBucket(MEETING_NOTES_BURST, MEETING_NOTES_INTERVAL, now),
          meetingWhiteboard: createTokenBucket(
            meetingWhiteboardBurst,
            meetingWhiteboardIntervalMs,
            now,
          ),
          meetingWhiteboardCursor: createTokenBucket(
            meetingWhiteboardCursorBurst,
            meetingWhiteboardCursorIntervalMs,
            now,
          ),
          meetingPointer: createTokenBucket(MEETING_POINTER_BURST, MEETING_POINTER_INTERVAL, now),
          meetingScreenControl: createTokenBucket(
            meetingScreenControlBurst,
            meetingScreenControlIntervalMs,
            now,
          ),
          meetingScreenSignal: createTokenBucket(
            meetingScreenSignalBurst,
            meetingScreenSignalIntervalMs,
            now,
          ),
          meetingScreenAnnotation: createTokenBucket(
            meetingScreenAnnotationBurst,
            meetingScreenAnnotationIntervalMs,
            now,
          ),
          cameraState: createTokenBucket(CAMERA_STATE_BURST, CAMERA_STATE_INTERVAL, now),
          rtcSignal: createTokenBucket(WEBCAM_RTC_SIGNAL_BURST, WEBCAM_RTC_SIGNAL_INTERVAL, now),
          meetingZoneLock: createTokenBucket(
            MEETING_ZONE_LOCK_BURST,
            MEETING_ZONE_LOCK_INTERVAL,
            now,
          ),
          meetingZoneKnock: createTokenBucket(zoneKnockRateBurst, zoneKnockRateIntervalMs, now),
          voice: createTokenBucket(VOICE_BURST, VOICE_FRAME_MS, -Infinity, 0),
        },
        blockedIds,
        lastWhiteboardViewportSyncAt: 0,
        mic: false,
        typing: false,
        typingTo: null,
        typingToIds: null,
        typingGroupKey: null,
        typingScope: 'room',
        riding: null,
        privateVoiceZone: null,
        spotlightVoiceZone: null,
        hostSpotlight: false,
        syncedNoteRevisions: Object.fromEntries(
          MEETING_SPOTS.map((spot) => [
            spot.id,
            isPeerAdmittedToMeetingSpot(spot.id, player.id)
              ? (meetingNotes[spot.id]?.revision ?? 0)
              : -1,
          ]),
        ),
        syncedDeckState: null,
        syncedWhiteboardRevisions: Object.fromEntries(
          MEETING_SPOTS.map((spot) => {
            const board = meetingWhiteboards[spot.id];
            const hasPagesContent = Boolean(
              board &&
                ((Array.isArray(board.pages) &&
                  (board.pages.length > 1 ||
                    board.pages.some(
                      (page) =>
                        (Array.isArray(page.strokes) && page.strokes.length > 0) ||
                        (Array.isArray(page.items) && page.items.length > 0) ||
                        page.title !== 'Page 1',
                    ))) ||
                  board.strokes?.length ||
                  board.items?.length),
            );
            if (!isPeerAdmittedToMeetingSpot(spot.id, player.id)) {
              return [spot.id, -1];
            }
            return [spot.id, hasPagesContent ? -1 : (board?.revision ?? 0)];
          }),
        ),
        pendingWhiteboardSyncs: new Map(),
        passcodeUpdateInFlight: false,
        statusExpiryTimer: null,
      };
      const { welcomeSlides, welcomeDecks, syncedDeckState } = buildWelcomeMeetingDeckState(player);
      peer.syncedDeckState = syncedDeckState;
      refreshRoomPeerVoiceZones(peer);
      players.set(socket, peer);
      if (player.statusExpiresAt !== null) {
        schedulePeerStatusExpiryTimer(socket, peer);
      }
      socketToRoom.set(socket, instance);
      increment(playersByIp, ip);
      if (isCustomRoom && !hostId) {
        hostId = player.id;
      }
      const welcomeNow = Date.now();
      const welcomePlayers = existing.map((otherPlayer) => {
        if (!otherPlayer.camera) return otherPlayer;
        const otherEntry = findPeerById(otherPlayer.id);
        if (
          !otherEntry ||
          !canSeeCameraState(otherEntry.peer, peer) ||
          peer.blockedIds.has(otherPlayer.id) ||
          otherEntry.peer.blockedIds.has(player.id)
        ) {
          return { ...otherPlayer, camera: false };
        }
        return otherPlayer;
      });
      send(
        socket,
        JSON.stringify({
          type: 'welcome',
          roomId: id,
          self: player,
          players: welcomePlayers,
          blockedIds: [...blockedIds],
          history: serializeChatHistory(player.id, blockedIds),
          pinnedMessages: serializePinnedMessages(),
          meetingSlides: welcomeSlides,
          meetingDecks: welcomeDecks,
          meetingPresenters: serializeMeetingPresenters(),
          meetingZoneLocks: serializeMeetingZoneLocksForPeer(peer),
          meetingPolls: serializeMeetingPollsForPeer(peer),
          meetingTimers: serializeMeetingTimersForPeer(peer, welcomeNow),
          meetingWatches: serializeMeetingWatchesForPeer(peer, welcomeNow),
          meetingNotes: serializeMeetingNotesForPeer(peer),
          meetingWhiteboards: serializeMeetingWhiteboardMetadatasForPeer(peer),
          meetingScreens: serializeMeetingScreensForPeer(peer),
          iceServers,
          serverNow: welcomeNow,
          roomSettings: getRoomSettingsFor(player.id),
          resumeToken: nextResumeToken,
          resumed,
        }),
      );
      syncMeetingWhiteboardsForPeer(socket, peer);
      syncMeetingScreenMembershipForPeer(socket, peer, { sendStartToViewer: false });
      broadcast({ type: 'join', player }, socket);
    }

    function sendPosition(socket, peer) {
      const { player } = peer;
      send(
        socket,
        JSON.stringify({
          type: 'position',
          x: player.x,
          north: player.north,
          floor: player.floor,
          riding: Boolean(peer.riding),
        }),
      );
    }

    function sendCorrection(socket, peer, now) {
      if (consumeToken(peer.rateLimits.correction, now)) {
        sendPosition(socket, peer);
      }
    }

    function commitPlayerPose(
      socket,
      peer,
      { x, north, floor, angle, sitting, sitDrop },
      { syncPosition = false, checkChanged = false } = {},
    ) {
      const { player } = peer;
      const nextSitting = sitting !== undefined ? Boolean(sitting) : Boolean(player.sitting);
      const nextSitDrop =
        nextSitting && Number.isFinite(sitDrop)
          ? normalizeSitDrop(sitDrop, STANDARD_SIT_BODY_DROP)
          : undefined;
      const changed =
        !checkChanged || !samePose(player, x, north, floor, angle, nextSitting, nextSitDrop);
      const movedPosition = Math.hypot(x - player.x, north - player.north) > 1e-4;
      const sittingChanged = nextSitting !== Boolean(player.sitting);
      player.x = x;
      player.north = north;
      player.floor = floor;
      player.angle = angle;
      if (sitting !== undefined) {
        player.sitting = nextSitting;
      }
      if (player.dancing && (movedPosition || sittingChanged)) {
        player.dancing = false;
        broadcast({ type: 'emote', id: player.id, emote: 'dance', active: false });
      }
      if (player.sitting && nextSitDrop !== undefined) {
        player.sitDrop = nextSitDrop;
      } else if (!player.sitting || sitDrop === null) {
        delete player.sitDrop;
      }
      const prevPrivateZone = peer.privateVoiceZone ?? null;
      refreshRoomPeerVoiceZones(peer);
      const prevPrivateZoneId = prevPrivateZone?.id ?? null;
      const nextPrivateZoneId = peer.privateVoiceZone?.id ?? null;
      if (prevPrivateZoneId !== nextPrivateZoneId) {
        syncPrivateZoneCamerasForPeer(socket, peer, prevPrivateZone);
        syncMeetingZoneLocksOnMembershipChange({
          movedPeer: peer,
          movedSocket: socket,
          enteredSpotId: nextPrivateZoneId,
          leftSpotId: prevPrivateZoneId,
        });
      }
      syncMeetingNotesForPeer(socket, peer);
      syncMeetingDecksForPeer(socket, peer);
      syncMeetingWhiteboardsForPeer(socket, peer);
      releasePresenterLocksForPeer(peer, { onlyIfOutsideZone: true });
      syncMeetingScreenMembershipForPeer(socket, peer, { sendStartToViewer: true });
      if (syncPosition) {
        sendPosition(socket, peer);
      }
      if (changed) {
        queueMove(socket, peer);
      }
    }

    const SERVER_SLIDE_MAX_STEPS = 6;
    const SERVER_SLIDE_SUBSTEP = 0.09;
    const SERVER_SLIDE_CORNER_OFFSETS = [0.08, -0.08, 0.16, -0.16];

    function validateSlideMove(startX, startN, startFloor, targetX, targetN, heading, credit) {
      const dx = targetX - startX;
      const dn = targetN - startN;
      const straightDist = Math.hypot(dx, dn);
      if (straightDist <= 1e-9 || straightDist > credit + 1e-9) return null;

      // Confirm reported endpoint is standable before attempting any slide fallback.
      const maxFloorDelta = Math.ceil(credit / SWEEP_SPACING) * SWEEP_RISE + FLOOR_EPSILON;
      const targetFloor = resolveFloorAt(targetX, targetN, startFloor);
      if (
        targetFloor === undefined ||
        Math.abs(targetFloor - startFloor) > maxFloorDelta ||
        !checkCanStand(targetX, targetN, targetFloor)
      ) {
        return null;
      }

      // Bounded guided slide walk using shared resolveSlidingStep toward (targetX, targetN).
      let curX = startX;
      let curN = startN;
      let curFloor = startFloor;
      let traversed = 0;
      for (let stepIdx = 0; stepIdx < SERVER_SLIDE_MAX_STEPS; stepIdx++) {
        const rx = targetX - curX;
        const rn = targetN - curN;
        const remDist = Math.hypot(rx, rn);
        if (remDist <= 1e-6) {
          return { floor: curFloor, distance: Math.min(credit, traversed) };
        }
        if (stepIdx > 0 && traversed + remDist <= credit + 1e-9) {
          const finalFloor = resolveMoveFloor(curX, curN, targetX, targetN, curFloor);
          if (finalFloor !== undefined) {
            return { floor: finalFloor, distance: Math.min(credit, traversed + remDist) };
          }
        }
        const stepBudget = Math.min(remDist, SERVER_SLIDE_SUBSTEP);
        const stepAngle = Math.atan2(rx, rn);
        const stepped = useCustomMoveFloorForSlide
          ? resolveSlideStep(curX, curN, curFloor, stepAngle, stepBudget, resolveMoveFloor)
          : resolveSlideStep(curX, curN, curFloor, stepAngle, stepBudget);
        if (!stepped || stepped.moved <= 1e-5) break;
        const segDist = Math.hypot(stepped.x - curX, stepped.north - curN);
        traversed += segDist;
        if (traversed > credit + 1e-9) break;
        curX = stepped.x;
        curN = stepped.north;
        curFloor = stepped.floor;
      }

      const finalRemDist = Math.hypot(targetX - curX, targetN - curN);
      if (finalRemDist <= 1e-6 && traversed <= credit + 1e-9) {
        return { floor: curFloor, distance: Math.min(credit, traversed) };
      }
      if (traversed > 0 && traversed + finalRemDist <= credit + 1e-9) {
        const finalFloor = resolveMoveFloor(curX, curN, targetX, targetN, curFloor);
        if (finalFloor !== undefined) {
          return { floor: finalFloor, distance: Math.min(credit, traversed + finalRemDist) };
        }
      }

      // Bounded two-segment corner sweep for tight corner turns within credit.
      const tryCornerMidpoint = (mx, mn) => {
        const d1 = Math.hypot(mx - startX, mn - startN);
        const d2 = Math.hypot(targetX - mx, targetN - mn);
        if (d1 <= 1e-6 || d2 <= 1e-6 || d1 + d2 > credit + 1e-9) return null;
        const midFloor = resolveMoveFloor(startX, startN, mx, mn, startFloor);
        if (midFloor === undefined) return null;
        const endFloor = resolveMoveFloor(mx, mn, targetX, targetN, midFloor);
        if (endFloor === undefined) return null;
        return { floor: endFloor, distance: Math.min(credit, d1 + d2) };
      };

      const midX = (startX + targetX) * 0.5;
      const midN = (startN + targetN) * 0.5;
      const perpX = -dn / straightDist;
      const perpN = dx / straightDist;
      for (const offset of SERVER_SLIDE_CORNER_OFFSETS) {
        const corner = tryCornerMidpoint(midX + perpX * offset, midN + perpN * offset);
        if (corner) return corner;
      }

      const axisCorner1 = tryCornerMidpoint(targetX, startN);
      if (axisCorner1) return axisCorner1;
      const axisCorner2 = tryCornerMidpoint(startX, targetN);
      if (axisCorner2) return axisCorner2;

      const sinH = Math.sin(heading);
      const cosH = Math.cos(heading);
      const headingProj = sinH * dx + cosH * dn;
      if (headingProj > 1e-4) {
        const headingCorner = tryCornerMidpoint(
          startX + sinH * headingProj * 0.5,
          startN + cosH * headingProj * 0.5,
        );
        if (headingCorner) return headingCorner;
      }

      return null;
    }

    function findOpenBenchSlot(bench, excludePeerId = null) {
      const { slotOffsets } = getBenchSeatMetadata(bench);
      const occupied = new Set();
      for (const otherPeer of players.values()) {
        if (otherPeer.player.id === excludePeerId) continue;
        if (otherPeer.seat?.benchId === bench.id && Number.isInteger(otherPeer.seat.slotIndex)) {
          occupied.add(otherPeer.seat.slotIndex);
        }
      }
      for (let idx = 0; idx < slotOffsets.length; idx++) {
        if (!occupied.has(idx)) return idx;
      }
      return -1;
    }

    function resolveStandUpPose(peer) {
      const ret = peer.seat?.returnPose;
      if (
        ret &&
        Number.isFinite(ret.x) &&
        Number.isFinite(ret.north) &&
        Number.isFinite(ret.floor) &&
        checkCanStand(ret.x, ret.north, ret.floor)
      ) {
        return { x: ret.x, north: ret.north, floor: ret.floor };
      }
      const bench = peer.seat?.benchId ? benchById.get(peer.seat.benchId) : null;
      const originX = bench?.x ?? peer.player.x;
      const originNorth = bench?.north ?? peer.player.north;
      const originFloor = bench?.floor ?? peer.player.floor;
      const baseAngle = Number.isFinite(bench?.yaw) ? bench.yaw : peer.player.angle;
      const offset = resolveStandableOffset(originX, originNorth, originFloor, {
        radii: [0.85, 1.0, 1.3, 1.6, 2.0, 2.5, 3.0],
        baseAngle,
      });
      if (offset && checkCanStand(offset.x, offset.north, offset.floor)) {
        return { x: offset.x, north: offset.north, floor: offset.floor };
      }
      const existing = [...players.values()]
        .filter((other) => other !== peer)
        .map((other) => other.player);
      const spawn = pickSpawnPose(existing);
      return { x: spawn.x, north: spawn.north, floor: spawn.floor };
    }

    function handleSeat(socket, peer, message) {
      const mode = typeof message.mode === 'string' ? message.mode : '';
      const seatSeq =
        Number.isSafeInteger(message.seatSeq) && message.seatSeq >= 0 ? message.seatSeq : null;
      const seatSeqField = seatSeq !== null ? { seatSeq } : {};
      const { player } = peer;

      if (mode === 'sit') {
        const benchId = typeof message.benchId === 'string' ? message.benchId.trim() : '';
        const rejectSeat = (reason) => {
          send(socket, JSON.stringify({ type: 'seat_rejected', reason, benchId, ...seatSeqField }));
        };
        if (peer.riding) {
          rejectSeat('riding');
          return;
        }
        const bench = benchById.get(benchId);
        if (!bench) {
          rejectSeat('invalid_bench');
          return;
        }
        const rangeOrigin = peer.seat?.returnPose ?? player;
        if (!isWithinBenchSitRange(rangeOrigin.x, rangeOrigin.north, rangeOrigin.floor, bench)) {
          rejectSeat('out_of_range');
          return;
        }
        const slotIndex = findOpenBenchSlot(bench, player.id);
        if (slotIndex < 0) {
          rejectSeat('occupied');
          return;
        }
        const now = performance.now();
        if (!consumeToken(peer.rateLimits.move, now)) {
          rejectSeat('rate_limited');
          return;
        }
        let returnPose = peer.seat?.returnPose ?? null;
        if (
          !returnPose ||
          !Number.isFinite(returnPose.x) ||
          !Number.isFinite(returnPose.north) ||
          !Number.isFinite(returnPose.floor) ||
          !checkCanStand(returnPose.x, returnPose.north, returnPose.floor)
        ) {
          if (checkCanStand(player.x, player.north, player.floor)) {
            returnPose = { x: player.x, north: player.north, floor: player.floor };
          } else {
            returnPose = resolveStandUpPose(peer);
          }
        }
        const slotPose = computeBenchSlotPose(bench, slotIndex);
        peer.seat = {
          benchId: bench.id,
          slotIndex,
          sitDrop: slotPose.sitDrop,
          returnPose,
        };
        peer.moveAt = now;
        peer.credit = MAX_CREDIT;
        const seatAngle = normalizeAngle(slotPose.angle);
        commitPlayerPose(socket, peer, {
          x: slotPose.x,
          north: slotPose.north,
          floor: slotPose.floor,
          angle: seatAngle,
          sitting: true,
          sitDrop: slotPose.sitDrop,
        });
        send(
          socket,
          JSON.stringify({
            type: 'seat',
            mode: 'sit',
            benchId: bench.id,
            slotIndex,
            x: player.x,
            north: player.north,
            floor: player.floor,
            angle: player.angle,
            sitting: true,
            sitDrop: slotPose.sitDrop,
            ...seatSeqField,
          }),
        );
        return;
      }

      if (mode === 'stand') {
        if (!player.sitting && !peer.seat) return;
        const now = performance.now();
        if (!consumeToken(peer.rateLimits.move, now)) return;
        const exitPose = peer.seat
          ? resolveStandUpPose(peer)
          : { x: player.x, north: player.north, floor: player.floor };
        peer.seat = null;
        peer.moveAt = now;
        peer.credit = MAX_CREDIT;
        commitPlayerPose(socket, peer, {
          x: exitPose.x,
          north: exitPose.north,
          floor: exitPose.floor,
          angle: player.angle,
          sitting: false,
          sitDrop: null,
        });
        send(
          socket,
          JSON.stringify({
            type: 'seat',
            mode: 'stand',
            x: player.x,
            north: player.north,
            floor: player.floor,
            angle: player.angle,
            sitting: false,
            ...seatSeqField,
          }),
        );
      }
    }

    function move(socket, peer, { x, north, angle, sitting }) {
      if (peer.riding) {
        sendCorrection(socket, peer, performance.now());
        return;
      }
      if (!Number.isFinite(x) || !Number.isFinite(north) || !Number.isFinite(angle)) return;
      const { player } = peer;
      const nextAngle = normalizeAngle(angle);
      const distance = Math.hypot(x - player.x, north - player.north);
      if (peer.seat) {
        if (sitting === true && distance <= SIT_MOVE_TOLERANCE) {
          if (
            samePose(
              player,
              player.x,
              player.north,
              player.floor,
              nextAngle,
              true,
              peer.seat.sitDrop,
            )
          ) {
            return;
          }
          const now = performance.now();
          if (!consumeToken(peer.rateLimits.move, now)) return;
          peer.moveAt = now;
          commitPlayerPose(socket, peer, {
            x: player.x,
            north: player.north,
            floor: player.floor,
            angle: nextAngle,
            sitting: true,
            sitDrop: peer.seat.sitDrop,
          });
          return;
        }
        const now = performance.now();
        if (!hasToken(peer.rateLimits.move, now)) return;
        const exitPose = resolveStandUpPose(peer);
        peer.seat = null;
        peer.credit = MAX_CREDIT;
        peer.moveAt = now;
        const exitDist = Math.hypot(x - exitPose.x, north - exitPose.north);
        if (exitDist <= peer.credit) {
          let floor = resolveMoveFloor(exitPose.x, exitPose.north, x, north, exitPose.floor);
          let pathDistance = exitDist;
          if (floor === undefined) {
            const slide = validateSlideMove(
              exitPose.x,
              exitPose.north,
              exitPose.floor,
              x,
              north,
              nextAngle,
              peer.credit,
            );
            if (slide) {
              floor = slide.floor;
              pathDistance = slide.distance;
            }
          }
          if (floor !== undefined) {
            takeToken(peer.rateLimits.move);
            peer.credit -= pathDistance;
            commitPlayerPose(socket, peer, {
              x,
              north,
              floor,
              angle: nextAngle,
              sitting: false,
              sitDrop: null,
            });
            return;
          }
        }
        takeToken(peer.rateLimits.move);
        commitPlayerPose(
          socket,
          peer,
          {
            x: exitPose.x,
            north: exitPose.north,
            floor: exitPose.floor,
            angle: nextAngle,
            sitting: false,
            sitDrop: null,
          },
          { syncPosition: true },
        );
        return;
      }
      const nextSitting = sitting === true && distance <= SIT_MOVE_TOLERANCE;
      if (samePose(player, x, north, player.floor, nextAngle, nextSitting)) return;
      const now = performance.now();
      if (!hasToken(peer.rateLimits.move, now)) return;
      peer.credit = Math.min(
        MAX_CREDIT,
        peer.credit + ((now - peer.moveAt) * (RUN_SPEED + CREDIT_SPEED_MARGIN)) / 1000,
      );
      peer.moveAt = now;
      if (distance > peer.credit) {
        sendCorrection(socket, peer, now);
        return;
      }
      if (!hasToken(peer.rateLimits.correction, now)) return;
      let floor = resolveMoveFloor(player.x, player.north, x, north, player.floor);
      let pathDistance = distance;
      if (floor === undefined) {
        const slide = validateSlideMove(
          player.x,
          player.north,
          player.floor,
          x,
          north,
          nextAngle,
          peer.credit,
        );
        if (!slide) {
          takeToken(peer.rateLimits.correction);
          sendPosition(socket, peer);
          return;
        }
        floor = slide.floor;
        pathDistance = slide.distance;
      }
      takeToken(peer.rateLimits.move);
      peer.credit -= pathDistance;
      commitPlayerPose(socket, peer, {
        x,
        north,
        floor,
        angle: nextAngle,
        sitting: nextSitting,
        sitDrop: nextSitting ? STANDARD_SIT_BODY_DROP : null,
      });
    }

    function handleTransit(socket, peer, msg) {
      const { player } = peer;
      const mode = msg.mode;
      const transitSeq =
        Number.isSafeInteger(msg.transitSeq) && msg.transitSeq >= 0 ? msg.transitSeq : null;
      const transitSeqField = transitSeq !== null ? { transitSeq } : {};
      const rejectTransit = (reason) => {
        send(
          socket,
          JSON.stringify({
            type: 'transit_rejected',
            mode,
            reason,
            x: player.x,
            north: player.north,
            floor: player.floor,
            riding: Boolean(peer.riding),
            ...transitSeqField,
          }),
        );
      };

      if (mode === 'board') {
        if (peer.riding) {
          rejectTransit('already_riding');
          return;
        }
        const vehicle = getTransitVehicle(msg.vehicle);
        if (!vehicle) {
          rejectTransit('invalid_vehicle');
          return;
        }
        const plat = findVehiclePlatform(vehicle, player.x, player.north, player.floor, 16, 4.5);
        if (!plat) {
          rejectTransit('out_of_range');
          return;
        }
        const now = performance.now();
        if (!consumeToken(peer.rateLimits.transit, now)) {
          rejectTransit('rate_limited');
          return;
        }
        const wasSitting = player.sitting;
        if (peer.seat) {
          const exitPose = resolveStandUpPose(peer);
          peer.seat = null;
          player.x = exitPose.x;
          player.north = exitPose.north;
          player.floor = exitPose.floor;
        }
        player.sitting = false;
        delete player.sitDrop;
        peer.riding = {
          vehicle,
          platform: plat,
          at: now,
          credit: vehicle.boardCredit,
          started: false,
        };
        releasePresenterLocksForPeer(peer, { onlyIfOutsideZone: true });
        syncMeetingScreenMembershipForPeer(socket, peer, { sendStartToViewer: true });
        syncMeetingZoneLocksOnMembershipChange();
        if (wasSitting) queueMove(socket, peer);
        return;
      }
      if (mode === 'ride') {
        if (!peer.riding) {
          sendCorrection(socket, peer, performance.now());
          return;
        }
        const { x, north, floor, angle } = msg;
        if (
          !Number.isFinite(x) ||
          !Number.isFinite(north) ||
          !Number.isFinite(floor) ||
          !Number.isFinite(angle)
        ) {
          sendCorrection(socket, peer, performance.now());
          return;
        }
        const nextAngle = normalizeAngle(angle);
        if (samePose(player, x, north, floor, nextAngle)) return;
        const now = performance.now();
        if (!hasToken(peer.rateLimits.move, now)) return;
        const { vehicle } = peer.riding;
        const dt = Math.max(0, (now - peer.riding.at) / 1000);
        const maxCredit = Math.max(4.0, vehicle.maxSpeed * 0.6);
        const cap = peer.riding.started ? maxCredit : vehicle.boardCredit;
        peer.riding.credit = Math.min(cap, peer.riding.credit + dt * (vehicle.maxSpeed + 1.0));
        peer.riding.at = now;
        const distance = Math.hypot(x - player.x, north - player.north, floor - player.floor);
        if (distance > peer.riding.credit) {
          sendCorrection(socket, peer, now);
          return;
        }
        if (!hasToken(peer.rateLimits.correction, now)) return;
        if (!checkVehicleRoute(vehicle, x, north, floor)) {
          takeToken(peer.rateLimits.correction);
          sendPosition(socket, peer);
          return;
        }
        takeToken(peer.rateLimits.move);
        peer.riding.credit = peer.riding.started
          ? peer.riding.credit - distance
          : Math.min(maxCredit, Math.max(0, peer.riding.credit - distance));
        peer.riding.started = true;
        commitPlayerPose(socket, peer, { x, north, floor, angle: nextAngle });
        return;
      }
      if (mode === 'warp') {
        if (peer.riding) return;
        const lineId = typeof msg.lineId === 'string' ? msg.lineId : '';
        const vehicleId = lineId === 'trolley' ? TROLLEY_SPECS[0]?.id : `${lineId}-0`;
        const vehicle = getTransitVehicle(vehicleId);
        if (!vehicle) return;
        const originPlat = findVehiclePlatform(
          vehicle,
          player.x,
          player.north,
          player.floor,
          16,
          4.5,
        );
        if (!originPlat) return;
        const { x, north, floor, angle = player.angle } = msg;
        if (!Number.isFinite(x) || !Number.isFinite(north) || !Number.isFinite(floor)) return;
        const destPlat = findVehiclePlatform(vehicle, x, north, floor, 12, 4.5);
        if (!destPlat || destPlat.id === originPlat.id) return;
        if (!canStand(destPlat.x, destPlat.north, destPlat.floor)) return;
        const now = performance.now();
        if (!consumeToken(peer.rateLimits.transit, now)) return;
        peer.seat = null;
        peer.moveAt = now;
        peer.credit = MAX_CREDIT;
        const nextAngle = Number.isFinite(angle) ? normalizeAngle(angle) : player.angle;
        commitPlayerPose(
          socket,
          peer,
          {
            x: destPlat.x,
            north: destPlat.north,
            floor: destPlat.floor,
            angle: nextAngle,
            sitting: false,
            sitDrop: null,
          },
          { syncPosition: true, checkChanged: true },
        );
        return;
      }
      if (mode === 'disembark') {
        if (!peer.riding) {
          rejectTransit('not_riding');
          return;
        }
        const now = performance.now();
        if (!consumeToken(peer.rateLimits.transit, now)) {
          rejectTransit('rate_limited');
          return;
        }
        const { vehicle } = peer.riding;
        peer.riding = null;
        peer.moveAt = now;
        peer.credit = MAX_CREDIT;
        const nearestPlat = findNearestStandablePlatform(vehicle, player.x, player.north);
        const { x, north, floor, angle = player.angle } = msg;
        let dest = null;
        if (Number.isFinite(x) && Number.isFinite(north) && Number.isFinite(floor)) {
          const plat = findVehiclePlatform(vehicle, x, north, floor, 12, 4.5);
          const nearRider =
            plat &&
            (plat === nearestPlat ||
              Math.hypot(player.x - plat.x, player.north - plat.north) <= 28);
          if (nearRider && canStand(x, north, floor)) dest = { x, north, floor };
          else if (nearRider && canStand(plat.x, plat.north, plat.floor)) dest = plat;
        }
        if (!dest) dest = nearestPlat;
        if (dest) {
          const nextAngle = Number.isFinite(angle) ? normalizeAngle(angle) : 0;
          commitPlayerPose(
            socket,
            peer,
            {
              x: dest.x,
              north: dest.north,
              floor: dest.floor,
              angle: nextAngle,
            },
            { syncPosition: true, checkChanged: true },
          );
        }
      }
    }

    function sendTeleportRejected(socket, reason, retryAfterMs) {
      const payload = { type: 'teleport_rejected', reason };
      if (retryAfterMs !== undefined) payload.retryAfterMs = retryAfterMs;
      send(socket, JSON.stringify(payload));
    }

    function sendChatError(socket, code, message, extra) {
      send(socket, JSON.stringify({ type: 'chat_error', code, ...extra, message }));
    }

    function sendPeerAlertRejected(socket, type, targetId, reason, retryAfterMs) {
      const payload = { type, targetId, reason };
      if (retryAfterMs !== undefined) payload.retryAfterMs = retryAfterMs;
      send(socket, JSON.stringify(payload));
    }

    function handlePeerAlert(socket, peer, message, config) {
      const {
        type,
        sentType,
        rejectedType,
        globalCooldownMs,
        targetCooldownMs,
        globalAtKey,
        targetsAtKey,
        checkSenderAvailable,
        onBeforeDeliver,
        extraDeliverFields,
        extraSentFields,
      } = config;
      const targetId = typeof message.targetId === 'string' ? message.targetId.trim() : '';
      if (!targetId || targetId === peer.player.id) {
        sendPeerAlertRejected(socket, rejectedType, targetId, 'invalid_target');
        return;
      }
      if (checkSenderAvailable && !checkSenderAvailable(peer)) {
        sendPeerAlertRejected(socket, rejectedType, targetId, 'sender_unavailable');
        return;
      }
      const target = findPeerById(targetId);
      if (!target || target.socket.readyState !== WebSocket.OPEN) {
        sendPeerAlertRejected(socket, rejectedType, targetId, 'player_not_found');
        return;
      }
      if (!isPeerAvailableTo(target.peer, peer.player.id) || peer.blockedIds.has(targetId)) {
        sendPeerAlertRejected(socket, rejectedType, targetId, 'target_unavailable');
        return;
      }
      const now = performance.now();
      const targetsAt = peer[targetsAtKey];
      const lastTargetAt = targetsAt.get(targetId) ?? -Infinity;
      const targetRemaining = targetCooldownMs - (now - lastTargetAt);
      const globalRemaining = globalCooldownMs - (now - peer[globalAtKey]);
      const remaining = Math.max(targetRemaining, globalRemaining);
      if (remaining > 0) {
        sendPeerAlertRejected(socket, rejectedType, targetId, 'cooldown', Math.ceil(remaining));
        return;
      }
      peer[globalAtKey] = now;
      targetsAt.set(targetId, now);
      if (targetsAt.size > MAX_RING_TARGET_TRACKED) {
        for (const [trackedId, ts] of targetsAt) {
          if (now - ts >= targetCooldownMs) targetsAt.delete(trackedId);
        }
      }
      if (onBeforeDeliver) {
        onBeforeDeliver(peer, target, now);
      }
      send(
        target.socket,
        JSON.stringify({
          type,
          fromId: peer.player.id,
          fromName: peer.player.name,
          fromColor: peer.player.color,
          x: peer.player.x,
          north: peer.player.north,
          floor: peer.player.floor,
          ...extraDeliverFields,
        }),
      );
      send(
        socket,
        JSON.stringify({
          type: sentType,
          targetId: target.peer.player.id,
          targetName: target.peer.player.name,
          ...extraSentFields,
        }),
      );
    }

    const ringAlertConfig = {
      type: 'ring',
      sentType: 'ring_sent',
      rejectedType: 'ring_rejected',
      globalCooldownMs: ringGlobalCooldownMs,
      targetCooldownMs: ringTargetCooldownMs,
      globalAtKey: 'ringGlobalAt',
      targetsAtKey: 'ringTargetsAt',
    };

    const followInviteAlertConfig = {
      type: 'follow_invite',
      sentType: 'follow_invite_sent',
      rejectedType: 'follow_invite_rejected',
      globalCooldownMs: followInviteGlobalCooldownMs,
      targetCooldownMs: followInviteTargetCooldownMs,
      globalAtKey: 'followInviteGlobalAt',
      targetsAtKey: 'followInviteTargetsAt',
      checkSenderAvailable: isPeerInviteAvailable,
      onBeforeDeliver(senderPeer, target, now) {
        target.peer.receivedFollowInvitesAt.set(senderPeer.player.id, now);
        if (target.peer.receivedFollowInvitesAt.size > MAX_RING_TARGET_TRACKED) {
          for (const [trackedId, ts] of target.peer.receivedFollowInvitesAt) {
            if (now - ts >= followInviteResponseTtlMs) {
              target.peer.receivedFollowInvitesAt.delete(trackedId);
            }
          }
        }
      },
      extraDeliverFields: { ttlMs: followInviteToastTtlMs },
      extraSentFields: { cooldownMs: followInviteTargetCooldownMs },
    };

    function sendGatherRejected(socket, reason, retryAfterMs) {
      const payload = { type: 'gather_rejected', reason };
      if (retryAfterMs !== undefined) payload.retryAfterMs = retryAfterMs;
      send(socket, JSON.stringify(payload));
    }

    function handleTeleport(socket, peer, message) {
      const { targetType } = message;
      if (
        targetType !== 'spot' &&
        targetType !== 'player' &&
        targetType !== 'spawn' &&
        targetType !== 'transit'
      ) {
        sendTeleportRejected(socket, 'invalid_target');
        return;
      }
      const now = performance.now();
      const isSpawn = targetType === 'spawn';
      const cooldownMs = isSpawn ? respawnIntervalMs : teleportIntervalMs;
      const lastTeleportAt = isSpawn ? peer.respawnAt : peer.teleportAt;
      const remaining = cooldownMs - (now - lastTeleportAt);
      if (remaining > 0) {
        sendTeleportRejected(socket, 'cooldown', Math.ceil(remaining));
        return;
      }

      let pose = null;
      let targetX = 0;
      let targetNorth = 0;
      let label = '';
      let spotId;
      let platformId;
      let playerId;
      let targetEntry = null;

      if (targetType === 'spawn') {
        const existing = [];
        for (const [otherSocket, otherPeer] of players) {
          if (otherSocket === socket) continue;
          existing.push(otherPeer.player);
        }
        pose = pickSpawnPose(existing);
        targetX = pose.x;
        targetNorth = pose.north;
      } else if (targetType === 'spot') {
        const spot = typeof message.spotId === 'string' ? SPOTS_BY_ID.get(message.spotId) : null;
        if (!spot) {
          sendTeleportRejected(socket, 'unknown_spot');
          return;
        }
        pose = findStandableOffset(spot.x, spot.north, spot.floor, {
          radii: SPOT_TELEPORT_RADII,
        });
        if (!pose) {
          sendTeleportRejected(socket, 'no_landing');
          return;
        }
        targetX = spot.x;
        targetNorth = spot.north;
        label = spot.name;
        spotId = spot.id;
      } else if (targetType === 'transit') {
        const platform =
          typeof message.platformId === 'string'
            ? TRANSIT_PLATFORMS_BY_ID.get(message.platformId)
            : null;
        if (!platform) {
          sendTeleportRejected(socket, 'unknown_transit');
          return;
        }
        pose = findStandableOffset(platform.x, platform.north, platform.floor, {
          radii: SPOT_TELEPORT_RADII,
        });
        if (!pose) {
          sendTeleportRejected(socket, 'no_landing');
          return;
        }
        targetX = platform.x;
        targetNorth = platform.north;
        label = platform.name;
        platformId = platform.id;
      } else {
        if (typeof message.playerId !== 'string' || !message.playerId) {
          sendTeleportRejected(socket, 'player_not_found');
          return;
        }
        if (message.playerId === peer.player.id) {
          sendTeleportRejected(socket, 'self_target');
          return;
        }
        targetEntry = findPeerById(message.playerId);
        if (!targetEntry) {
          sendTeleportRejected(socket, 'player_not_found');
          return;
        }
        const targetPeer = targetEntry.peer;
        if (!isPeerAvailableTo(targetPeer, peer.player.id)) {
          sendTeleportRejected(socket, 'target_unavailable');
          return;
        }
        const target = targetPeer.player;
        if (targetPeer.riding) {
          const plat = findNearestStandablePlatform(
            targetPeer.riding.vehicle,
            target.x,
            target.north,
          );
          if (!plat) {
            sendTeleportRejected(socket, 'target_in_transit');
            return;
          }
          pose = { x: plat.x, north: plat.north, floor: plat.floor };
        } else {
          pose = findStandableOffset(target.x, target.north, target.floor, {
            radii: PLAYER_TELEPORT_RADII,
          });
          if (!pose) {
            sendTeleportRejected(socket, 'no_landing');
            return;
          }
        }
        targetX = target.x;
        targetNorth = target.north;
        label = target.name;
        playerId = target.id;
      }

      const { player } = peer;
      const dx = targetX - pose.x;
      const dn = targetNorth - pose.north;
      const angle =
        targetType === 'spawn'
          ? normalizeAngle(pose.angle)
          : normalizeAngle(Math.hypot(dx, dn) > 1e-4 ? Math.atan2(dx, dn) : player.angle);

      const prevPrivateZoneId = peer.riding ? null : (peer.privateVoiceZone?.id ?? null);
      peer.riding = null;
      peer.seat = null;
      peer.credit = MAX_CREDIT;
      peer.moveAt = now;
      if (isSpawn) {
        peer.respawnAt = now;
      } else {
        peer.teleportAt = now;
      }
      player.x = pose.x;
      player.north = pose.north;
      player.floor = pose.floor;
      player.angle = angle;
      player.sitting = false;
      delete player.sitDrop;
      refreshRoomPeerVoiceZones(peer);
      const nextPrivateZoneId = peer.privateVoiceZone?.id ?? null;
      if (prevPrivateZoneId !== nextPrivateZoneId) {
        syncMeetingZoneLocksOnMembershipChange({
          movedPeer: peer,
          movedSocket: socket,
          enteredSpotId: nextPrivateZoneId,
          leftSpotId: prevPrivateZoneId,
        });
      }
      releasePresenterLocksForPeer(peer, { onlyIfOutsideZone: true });
      syncMeetingScreenMembershipForPeer(socket, peer, { sendStartToViewer: true });

      const response = {
        type: 'teleport',
        x: player.x,
        north: player.north,
        floor: player.floor,
        angle: player.angle,
        label,
        targetType,
        targetX,
        targetNorth,
      };
      if (spotId) response.spotId = spotId;
      if (platformId) response.platformId = platformId;
      if (playerId) response.playerId = playerId;

      clearDirtyMove(socket);
      syncMeetingNotesForPeer(socket, peer);
      syncMeetingWhiteboardsForPeer(socket, peer);
      send(socket, JSON.stringify(response));
      syncMeetingDecksForPeer(socket, peer);
      broadcast(
        {
          type: 'move',
          id: player.id,
          x: quantizeMoveCoord(player.x),
          north: quantizeMoveCoord(player.north),
          floor: quantizeMoveCoord(player.floor),
          angle: quantizeMoveCoord(player.angle),
          sitting: false,
        },
        socket,
      );

      if (targetType === 'player' && playerId && targetEntry) {
        const followInviteFromId =
          typeof message.followInviteFromId === 'string' ? message.followInviteFromId.trim() : '';
        if (followInviteFromId && followInviteFromId === playerId) {
          const invitedAt = peer.receivedFollowInvitesAt.get(followInviteFromId);
          if (invitedAt !== undefined) {
            peer.receivedFollowInvitesAt.delete(followInviteFromId);
            if (
              now - invitedAt <= followInviteResponseTtlMs &&
              targetEntry.socket.readyState === WebSocket.OPEN &&
              isPeerAvailableTo(targetEntry.peer, peer.player.id) &&
              !peer.blockedIds.has(followInviteFromId)
            ) {
              send(
                targetEntry.socket,
                JSON.stringify({
                  type: 'follow_invite_response',
                  byId: peer.player.id,
                  byName: peer.player.name,
                  action: 'jump',
                }),
              );
            }
          }
        }
      }
    }

    function relayVoice(socket, peer, data) {
      if (
        !peer?.player.mic ||
        peer.player.afk ||
        peer.player.status === 'away' ||
        data.length !== VOICE_SAMPLES
      ) {
        return;
      }
      if (micsLocked && !isPeerExemptFromMicLock(peer)) return;
      if (!consumeToken(peer.rateLimits.voice)) return;
      relayVoiceFrame(players, socket, peer, data, computeDirectionalVoiceVolume);
    }

    function handleVoiceCaption(socket, peer, message) {
      if (
        !peer?.player.mic ||
        peer.player.quietMode ||
        peer.player.afk ||
        peer.player.status === 'away'
      ) {
        return;
      }
      if (micsLocked && !isPeerExemptFromMicLock(peer)) return;
      if (!consumeToken(peer.rateLimits.voiceCaption)) return;
      const captionText = sanitizeVoiceCaptionText(message.text);
      if (!captionText) return;
      const payload = {
        type: 'voice_caption',
        id: peer.player.id,
        text: captionText,
        isFinal: Boolean(message.isFinal),
      };
      if (Number.isInteger(message.seq) && message.seq >= 0) {
        payload.seq = message.seq;
      }
      const spotlightZone = peer.privateVoiceZone ? null : (peer.spotlightVoiceZone ?? null);
      if (spotlightZone?.id) {
        payload.spotlightZoneId = spotlightZone.id;
      } else if (!peer.privateVoiceZone && peer.hostSpotlight) {
        payload.spotlightMode = isRoomModerator(peer) ? 'megaphone' : 'spotlight';
      }
      const encoded = JSON.stringify(payload);
      forEachNearbyPeer(
        players,
        socket,
        peer,
        (target) => {
          send(target, encoded);
        },
        MAX_BACKLOG,
        computeDirectionalVoiceVolume,
      );
    }

    function resolveNearbyMeetingSpot(player, requestedSpotId) {
      if (requestedSpotId !== undefined) {
        if (typeof requestedSpotId !== 'string' || !requestedSpotId) return null;
        const spot = SPOTS_BY_ID.get(requestedSpotId);
        if (spot?.kind !== 'meeting') return null;
        return meetingSpotDistance(player, spot) !== null ? spot : null;
      }
      let closest = null;
      let closestDist = Infinity;
      for (const spot of MEETING_SPOTS) {
        const distance = meetingSpotDistance(player, spot);
        if (distance !== null && distance < closestDist) {
          closestDist = distance;
          closest = spot;
        }
      }
      return closest;
    }

    function isMeetingSpotLockedByOther(spotId, peerId) {
      const existingLock = meetingPresenters[spotId];
      return Boolean(existingLock && existingLock.presenterId !== peerId);
    }

    function canBypassPresenterLock(peer, spotId) {
      return isRoomHost(peer) || canModerateTargetId(peer, meetingPresenters[spotId]?.presenterId);
    }

    function resolveAuthorizedMeetingSpotWithReason(
      peer,
      requestedSpotId,
      { checkLock = true, allowHostBypass = false } = {},
    ) {
      if (peer.riding) return { spot: null, reason: 'out_of_range', spotId: null };
      const spot = resolveNearbyMeetingSpot(peer.player, requestedSpotId);
      if (!spot) return { spot: null, reason: 'out_of_range', spotId: null };
      if (!isPeerAdmittedToMeetingSpot(spot.id, peer.player.id)) {
        return { spot: null, reason: 'locked', spotId: spot.id };
      }
      if (
        checkLock &&
        isMeetingSpotLockedByOther(spot.id, peer.player.id) &&
        !(allowHostBypass && canBypassPresenterLock(peer, spot.id))
      ) {
        return { spot: null, reason: 'locked', spotId: spot.id };
      }
      return { spot, reason: null, spotId: spot.id };
    }

    function resolveAuthorizedMeetingSpot(
      peer,
      requestedSpotId,
      { checkLock = true, allowHostBypass = false } = {},
    ) {
      return resolveAuthorizedMeetingSpotWithReason(peer, requestedSpotId, {
        checkLock,
        allowHostBypass,
      }).spot;
    }

    function authorizeMeetingDeckByToken(
      spotId,
      sessionToken,
      { allowHostBypass = false, consumeRateLimit = true } = {},
    ) {
      const entry = findPeerBySessionToken(sessionToken);
      if (!entry) return { ok: false, response: { status: 401, error: 'unauthorized' } };
      const { peer } = entry;
      if (peer.riding) return { ok: false, response: { status: 403, error: 'not_in_spot' } };
      const spot = resolveNearbyMeetingSpot(peer.player, spotId);
      if (!spot) return { ok: false, response: { status: 403, error: 'not_in_spot' } };
      if (!isPeerAdmittedToMeetingSpot(spot.id, peer.player.id)) {
        return { ok: false, response: { status: 403, error: 'zone_locked' } };
      }
      if (
        isMeetingSpotLockedByOther(spot.id, peer.player.id) &&
        !(allowHostBypass && canBypassPresenterLock(peer, spot.id))
      ) {
        return { ok: false, response: { status: 403, error: 'presenter_locked' } };
      }
      const allowed = consumeRateLimit
        ? consumeToken(peer.rateLimits.meetingDeck)
        : hasToken(peer.rateLimits.meetingDeck);
      if (!allowed) {
        return { ok: false, response: { status: 429, error: 'rate_limited' } };
      }
      return { ok: true, peer, spot };
    }

    function authorizeMeetingDeckUpload(spotId, sessionToken) {
      const auth = authorizeMeetingDeckByToken(spotId, sessionToken, { consumeRateLimit: false });
      return auth.ok ? { status: 200 } : auth.response;
    }

    function handleMeetingSlide(peer, message) {
      const action = message.action;
      if (action === 'claim') {
        if (peer.riding || peer.player.afk) return;
        const spot = resolveNearbyMeetingSpot(peer.player, message.spotId);
        if (!spot) return;
        if (!isPeerAdmittedToMeetingSpot(spot.id, peer.player.id)) return;
        const existingLock = meetingPresenters[spot.id];
        if (existingLock) return;
        if (!consumeToken(peer.rateLimits.meetingSlide)) return;
        meetingPresenters[spot.id] = {
          presenterId: peer.player.id,
          presenterName: peer.player.name,
        };
        broadcastMeetingPresenter(spot.id);
        return;
      }
      if (action === 'release') {
        let spotId = null;
        if (message.spotId !== undefined) {
          if (typeof message.spotId !== 'string' || !message.spotId) return;
          const spot = SPOTS_BY_ID.get(message.spotId);
          if (spot?.kind !== 'meeting') return;
          spotId = spot.id;
        } else {
          for (const spot of MEETING_SPOTS) {
            if (meetingPresenters[spot.id]?.presenterId === peer.player.id) {
              spotId = spot.id;
              break;
            }
          }
          if (!spotId && isRoomModerator(peer)) {
            const nearbySpot = resolveNearbyMeetingSpot(peer.player);
            if (
              nearbySpot &&
              meetingPresenters[nearbySpot.id] &&
              canModerateTargetId(peer, meetingPresenters[nearbySpot.id].presenterId)
            ) {
              spotId = nearbySpot.id;
            }
          }
        }
        if (!spotId) return;
        const existingLock = meetingPresenters[spotId];
        if (!existingLock) return;
        const isOwner = existingLock.presenterId === peer.player.id;
        const canModerateLock = !isOwner && canModerateTargetId(peer, existingLock.presenterId);
        if (!isOwner && !canModerateLock) return;
        if (!consumeToken(peer.rateLimits.meetingSlide)) return;
        meetingPresenters[spotId] = null;
        broadcastMeetingPresenter(spotId);
        return;
      }
      const delta = action === 'next' ? 1 : action === 'prev' ? -1 : 0;
      if (!delta) return;
      const spot = resolveAuthorizedMeetingSpot(peer, message.spotId);
      if (!spot) return;
      if (!consumeToken(peer.rateLimits.meetingSlide)) return;
      const slideCount = getMeetingSlideCount(spot.id);
      const current = meetingSlides[spot.id] ?? 0;
      const nextIndex = (current + delta + slideCount) % slideCount;
      meetingSlides[spot.id] = nextIndex;
      clearMeetingPointerForSpot(spot.id);
      const currentDeckId = meetingDecks[spot.id]?.id ?? null;
      let data = null;
      const getData = () => {
        if (data === null) {
          data = Buffer.from(
            JSON.stringify({
              type: 'meeting_slide',
              slideIndex: nextIndex,
              presenterId: peer.player.id,
              presenterName: peer.player.name,
              spotId: spot.id,
            }),
            'utf8',
          );
        }
        return data;
      };
      for (const [targetSocket, targetPeer] of players) {
        if (targetSocket.readyState !== WebSocket.OPEN) continue;
        if (!isPeerAdmittedToMeetingSpot(spot.id, targetPeer.player.id)) continue;
        if (targetPeer !== peer && !isPlayerInMeetingScreenRadius(targetPeer.player, spot)) {
          continue;
        }
        send(targetSocket, getData());
        targetPeer.syncedDeckState[spot.id] = { deckId: currentDeckId, slideIndex: nextIndex };
      }
    }

    function handleMeetingDeck(socket, peer, message) {
      if (message.action === 'reset') {
        if (peer.riding) return;
        const spot = resolveNearbyMeetingSpot(peer.player, message.spotId);
        if (!spot) return;
        if (!isPeerAdmittedToMeetingSpot(spot.id, peer.player.id)) return;
        if (
          isMeetingSpotLockedByOther(spot.id, peer.player.id) &&
          !canBypassPresenterLock(peer, spot.id)
        ) {
          send(
            socket,
            JSON.stringify({
              type: 'meeting_deck',
              action: 'error',
              spotId: spot.id,
              error: 'presenter_locked',
            }),
          );
          return;
        }
        if (!consumeToken(peer.rateLimits.meetingDeck)) {
          send(
            socket,
            JSON.stringify({
              type: 'meeting_deck',
              action: 'error',
              spotId: spot.id,
              error: 'rate_limited',
            }),
          );
          return;
        }
        clearMeetingDeck(spot.id);
        meetingSlides[spot.id] = 0;
        clearMeetingPointerForSpot(spot.id);
        broadcastMeetingDeck('reset', spot.id, peer, null, 0);
        return;
      }
      if (message.action === 'update_alt') {
        const spot = resolveAuthorizedMeetingSpot(peer, message.spotId);
        if (!spot) return;
        const deck = meetingDecks[spot.id];
        if (!deck || !Array.isArray(deck.slides)) return;
        const { slideIndex } = message;
        if (!Number.isInteger(slideIndex) || slideIndex < 0 || slideIndex >= deck.slides.length) {
          return;
        }
        const slide = deck.slides[slideIndex];
        if (slide?.kind !== 'image') return;
        if (message.alt !== undefined && typeof message.alt !== 'string') return;
        if (!consumeToken(peer.rateLimits.meetingDeck)) return;
        slide.alt = normalizeMeetingSlideText(message.alt ?? '', MEETING_SLIDE_ALT_MAX_LENGTH);
        deck.updatedById = peer.player.id;
        deck.updatedByName = peer.player.name;
        deck.updatedAt = Date.now();
        const activeSlideIndex = Number.isInteger(meetingSlides[spot.id])
          ? meetingSlides[spot.id]
          : 0;
        broadcastMeetingDeck('update_alt', spot.id, peer, deck, activeSlideIndex);
      }
    }

    function uploadMeetingDeck(spotId, sessionToken, body, { consumeRateLimit = true } = {}) {
      const auth = authorizeMeetingDeckByToken(spotId, sessionToken, { consumeRateLimit });
      if (!auth.ok) return auth.response;
      const { peer, spot } = auth;
      if (!body || typeof body !== 'object') {
        return { status: 400, error: 'deck_invalid' };
      }

      const deckId = randomUUID();
      const assets = new Map();
      let totalBytes = 0;
      let normalizedTitle = '';
      let normalizedSlides = [];

      if (typeof body.markdown === 'string') {
        const rawBytes = Buffer.byteLength(body.markdown, 'utf8');
        if (rawBytes > MEETING_DECK_MAX_MARKDOWN_BYTES) {
          return { status: 413, error: 'deck_too_large' };
        }
        const parsed = parseMarkdownSlideDeck(body.markdown, {
          deckTitle: typeof body.title === 'string' ? body.title : '',
        });
        if (!parsed.ok) {
          return { status: 400, error: parsed.error };
        }
        normalizedTitle = parsed.title;
        normalizedSlides = parsed.slides;
        totalBytes = rawBytes;
      } else if (Array.isArray(body.slides) && body.slides.length > 0) {
        if (body.slides.length > MEETING_DECK_MAX_SLIDES) {
          return { status: 400, error: 'deck_too_many_slides' };
        }
        const hasImageSlide = body.slides.some((item) => item?.kind === 'image');
        if (!hasImageSlide) {
          const validated = validateTextSlideDeck({
            title: typeof body.title === 'string' ? body.title : '',
            slides: body.slides,
          });
          if (!validated.ok) {
            return { status: 400, error: validated.error };
          }
          normalizedTitle = validated.title;
          normalizedSlides = validated.slides;
          totalBytes = Buffer.byteLength(JSON.stringify(validated.slides), 'utf8');
        } else {
          const encodedRoomId = encodeURIComponent(id);
          const encodedSpotId = encodeURIComponent(spot.id);
          for (let i = 0; i < body.slides.length; i++) {
            const raw = body.slides[i];
            if (!raw || typeof raw !== 'object' || raw.kind !== 'image') {
              assets.clear();
              return { status: 400, error: 'deck_invalid' };
            }
            const decoded = decodeValidatedImageUpload(raw, {
              isAllowedMime: isAllowedMeetingDeckImageMime,
              maxBytes: MEETING_DECK_MAX_TOTAL_BYTES - totalBytes,
              invalidError: 'deck_invalid',
              tooLargeError: 'deck_too_large',
            });
            if (!decoded.ok) {
              assets.clear();
              return decoded.response;
            }
            const { buffer, mimeType: detectedMime } = decoded;
            const assetId = randomUUID();
            assets.set(assetId, {
              buffer,
              mimeType: detectedMime,
              bytes: buffer.length,
            });
            totalBytes += buffer.length;
            const slideTitle =
              normalizeMeetingSlideText(raw.title ?? '', MEETING_SLIDE_TITLE_MAX_LENGTH) ||
              `Slide ${i + 1}`;
            const alt = normalizeMeetingSlideText(raw.alt ?? '', MEETING_SLIDE_ALT_MAX_LENGTH);
            normalizedSlides.push({
              kind: 'image',
              title: slideTitle,
              alt,
              url: `/api/rooms/${encodedRoomId}/meeting-spots/${encodedSpotId}/deck/${deckId}/assets/${assetId}`,
            });
          }
          normalizedTitle =
            normalizeMeetingDeckTitle(typeof body.title === 'string' ? body.title : '') ||
            normalizedSlides[0].title;
        }
      } else {
        return { status: 400, error: 'deck_empty' };
      }

      const binaryBytes = assets.size > 0 ? totalBytes : 0;
      if (binaryBytes > 0) {
        const existingDeckBinaryBytes = getMeetingDeckBinaryBytes(meetingDecks[spot.id]);
        if (
          !ensureGlobalBinaryAssetBudget(binaryBytes, {
            replacingBytes: existingDeckBinaryBytes,
            excludeRoomId: id,
            excludeSpotId: spot.id,
          })
        ) {
          assets.clear();
          return { status: 507, error: 'deck_storage_full' };
        }
      }

      clearMeetingDeck(spot.id);
      const nowMs = Date.now();
      const nextDeck = {
        id: deckId,
        title: normalizedTitle,
        slides: normalizedSlides,
        assets,
        totalBytes,
        binaryBytes,
        updatedById: peer.player.id,
        updatedByName: peer.player.name,
        updatedAt: nowMs,
        lastAccessedAt: nowMs,
        accessSeq: nextAssetAccessSeq(),
      };
      meetingDecks[spot.id] = nextDeck;
      meetingSlides[spot.id] = 0;
      broadcastMeetingDeck('upload', spot.id, peer, nextDeck, 0);
      return {
        status: 200,
        deck: serializeMeetingDeck(nextDeck),
        slideIndex: 0,
      };
    }

    function resetMeetingDeckByToken(spotId, sessionToken) {
      const auth = authorizeMeetingDeckByToken(spotId, sessionToken, { allowHostBypass: true });
      if (!auth.ok) return auth.response;
      const { peer, spot } = auth;
      clearMeetingDeck(spot.id);
      meetingSlides[spot.id] = 0;
      broadcastMeetingDeck('reset', spot.id, peer, null, 0);
      return { status: 200, deck: null, slideIndex: 0 };
    }

    function getMeetingDeckAsset(spotId, deckId, assetId, sessionToken) {
      const entry = findPeerBySessionToken(sessionToken);
      if (!entry) return { status: 401, error: 'unauthorized' };
      if (typeof spotId !== 'string' || typeof deckId !== 'string' || typeof assetId !== 'string') {
        return { status: 404, error: 'not_found' };
      }
      if (!isPeerAdmittedToMeetingSpot(spotId, entry.peer.player.id)) {
        return { status: 403, error: 'zone_locked' };
      }
      const deck = meetingDecks[spotId];
      if (!deck || deck.id !== deckId || !deck.assets) {
        return { status: 404, error: 'not_found' };
      }
      const asset = deck.assets.get(assetId) ?? null;
      if (!asset) return { status: 404, error: 'not_found' };
      const nowMs = Date.now();
      deck.lastAccessedAt = nowMs;
      deck.accessSeq = nextAssetAccessSeq();
      asset.lastAccessedAt = nowMs;
      return { status: 200, asset };
    }

    function getMeetingDeckTotalBytes() {
      let sum = 0;
      for (const spot of MEETING_SPOTS) {
        sum += getMeetingDeckBinaryBytes(meetingDecks[spot.id]);
      }
      return sum;
    }

    function authorizeMeetingWhiteboardAssetUpload(spotId, sessionToken) {
      const auth = authorizeMeetingDeckByToken(spotId, sessionToken, { consumeRateLimit: false });
      return auth.ok ? { status: 200 } : auth.response;
    }

    function uploadMeetingWhiteboardAsset(
      spotId,
      sessionToken,
      body,
      { consumeRateLimit = true } = {},
    ) {
      const auth = authorizeMeetingDeckByToken(spotId, sessionToken, { consumeRateLimit });
      if (!auth.ok) return auth.response;
      const { peer, spot } = auth;
      if (!body || typeof body !== 'object') {
        return { status: 400, error: 'image_invalid' };
      }
      const decoded = decodeValidatedImageUpload(body, {
        isAllowedMime: isAllowedMeetingDeckImageMime,
        maxBytes: whiteboardImageMaxBytes,
        invalidError: 'image_invalid',
        tooLargeError: 'image_too_large',
      });
      if (!decoded.ok) {
        return decoded.response;
      }
      const { buffer, mimeType: detectedMime } = decoded;
      const parsedDims = parseImageDimensionsFromBuffer(buffer, detectedMime);
      const naturalWidth =
        normalizeWhiteboardImageDim(parsedDims?.width) ??
        normalizeWhiteboardImageDim(body.width) ??
        1;
      const naturalHeight =
        normalizeWhiteboardImageDim(parsedDims?.height) ??
        normalizeWhiteboardImageDim(body.height) ??
        1;
      const alt = normalizeMeetingWhiteboardImageAlt(body.alt ?? '');

      if (buffer.length > maxBinaryAssetMemoryBytes) {
        return { status: 507, error: 'whiteboard_storage_full' };
      }

      const peerId = peer.player.id;
      const uploadBytes = buffer.length;
      let peerBytes = 0;
      let spotBytes = 0;
      for (const asset of meetingWhiteboardAssets.values()) {
        if (asset.uploaderId === peerId) peerBytes += asset.bytes;
        if (asset.spotId === spot.id) spotBytes += asset.bytes;
      }
      const onAssetDeleted = (asset) => {
        if (asset.uploaderId === peerId) peerBytes = Math.max(0, peerBytes - asset.bytes);
        if (asset.spotId === spot.id) spotBytes = Math.max(0, spotBytes - asset.bytes);
      };
      const exceedsPeerQuota = () => peerBytes + uploadBytes > whiteboardAssetsMaxPeerBytes;
      const exceedsSpotQuota = () => spotBytes + uploadBytes > whiteboardAssetsMaxSpotBytes;
      const exceedsRoomQuota = () =>
        meetingWhiteboardAssetTotalBytes + uploadBytes > whiteboardAssetsMaxRoomBytes;
      const exceedsAnyQuota = () => exceedsPeerQuota() || exceedsSpotQuota() || exceedsRoomQuota();

      if (exceedsAnyQuota() && meetingWhiteboardAssets.size > 0) {
        const snapshot = scanWhiteboardAssetReferences();
        const quotaNowMs = Date.now();
        reclaimUnreferencedWhiteboardAssets({
          snapshot,
          nowMs: quotaNowMs,
          onDelete: onAssetDeleted,
        });
        if (exceedsAnyQuota()) {
          reclaimUnreferencedWhiteboardAssets({
            reclaimUnattached: true,
            spotId: spot.id,
            uploaderId: peerId,
            snapshot,
            nowMs: quotaNowMs,
            onDelete: onAssetDeleted,
          });
        }
        if (exceedsPeerQuota()) {
          reclaimUnreferencedWhiteboardAssets({
            reclaimUnattached: true,
            uploaderId: peerId,
            snapshot,
            nowMs: quotaNowMs,
            onDelete: onAssetDeleted,
          });
        }
        if (exceedsSpotQuota() || exceedsRoomQuota()) {
          reclaimUnreferencedWhiteboardAssets({
            reclaimUnattached: true,
            spotId: spot.id,
            snapshot,
            nowMs: quotaNowMs,
            onDelete: onAssetDeleted,
          });
        }
        if (exceedsPeerQuota()) {
          pruneDeletedImageHistoryForScope({
            uploaderId: peerId,
            snapshot,
            nowMs: quotaNowMs,
            onDelete: onAssetDeleted,
          });
        }
        if (exceedsSpotQuota()) {
          pruneDeletedImageHistoryForScope({
            spotId: spot.id,
            snapshot,
            nowMs: quotaNowMs,
            onDelete: onAssetDeleted,
          });
        }
      }
      if (exceedsAnyQuota()) {
        return { status: 507, error: 'whiteboard_storage_full' };
      }
      if (
        !ensureGlobalBinaryAssetBudget(buffer.length, {
          excludeRoomId: id,
          excludeSpotId: spot.id,
        })
      ) {
        return { status: 507, error: 'whiteboard_storage_full' };
      }

      const assetId = randomUUID();
      const encodedRoomId = encodeURIComponent(id);
      const encodedSpotId = encodeURIComponent(spot.id);
      const assetUrl = `/api/rooms/${encodedRoomId}/meeting-spots/${encodedSpotId}/whiteboard/assets/${assetId}`;
      const nowMs = Date.now();
      meetingWhiteboardAssets.set(assetId, {
        assetId,
        spotId: spot.id,
        url: assetUrl,
        buffer,
        mimeType: detectedMime,
        bytes: buffer.length,
        naturalWidth,
        naturalHeight,
        uploaderId: peer.player.id,
        attached: false,
        createdAt: nowMs,
        lastAccessedAt: nowMs,
        accessSeq: nextAssetAccessSeq(),
      });
      meetingWhiteboardAssetTotalBytes += buffer.length;
      return {
        status: 201,
        asset: {
          assetId,
          assetUrl,
          mimeType: detectedMime,
          bytes: buffer.length,
          naturalWidth,
          naturalHeight,
          alt,
        },
      };
    }

    function getMeetingWhiteboardAsset(spotId, assetId, sessionToken) {
      const entry = findPeerBySessionToken(sessionToken);
      if (!entry) return { status: 401, error: 'unauthorized' };
      if (typeof spotId !== 'string' || typeof assetId !== 'string') {
        return { status: 404, error: 'not_found' };
      }
      if (!isPeerAdmittedToMeetingSpot(spotId, entry.peer.player.id)) {
        return { status: 403, error: 'zone_locked' };
      }
      const asset = meetingWhiteboardAssets.get(assetId) ?? null;
      if (!asset || asset.spotId !== spotId) {
        return { status: 404, error: 'not_found' };
      }
      asset.lastAccessedAt = Date.now();
      asset.accessSeq = nextAssetAccessSeq();
      return { status: 200, asset };
    }

    function getMeetingWhiteboardAssetTotalBytes() {
      return meetingWhiteboardAssetTotalBytes;
    }

    function getMeetingWhiteboardAssetReclaimStats() {
      return {
        scanCount: whiteboardAssetScanCount,
        reclaimCallCount: whiteboardAssetReclaimCount,
      };
    }

    function authorizeChatAssetUpload(sessionToken) {
      const entry = findPeerBySessionToken(sessionToken);
      if (!entry) return { status: 401, error: 'unauthorized' };
      if (!hasToken(entry.peer.rateLimits.chatUpload)) {
        return { status: 429, error: 'rate_limited' };
      }
      return { status: 200 };
    }

    async function uploadChatAsset(sessionToken, body) {
      const entry = findPeerBySessionToken(sessionToken);
      if (!entry) return { status: 401, error: 'unauthorized' };
      const { peer } = entry;
      if (!consumeToken(peer.rateLimits.chatUpload)) {
        return { status: 429, error: 'rate_limited' };
      }
      if (!body || typeof body !== 'object') {
        return { status: 400, error: 'image_invalid' };
      }
      const decoded = await decodeValidatedChatAssetUpload(body, {
        maxBytes: CHAT_IMAGE_MAX_BYTES,
        invalidError: 'image_invalid',
        tooLargeError: 'image_too_large',
        jsonValidator,
      });
      if (!decoded.ok) {
        return decoded.response;
      }
      if (closed || disposed) {
        return { status: 503, error: 'unavailable' };
      }
      const currentEntry = findPeerBySessionToken(sessionToken);
      if (!currentEntry || currentEntry.peer.player.id !== peer.player.id) {
        return { status: 401, error: 'unauthorized' };
      }
      const { buffer, mimeType: detectedMime, kind } = decoded;
      const isImage = kind === 'image';
      const width = isImage ? normalizeChatImageDimension(body.width) : null;
      const height = isImage ? normalizeChatImageDimension(body.height) : null;
      const alt = normalizeChatAttachmentAlt(body.alt ?? '');
      const filename = sanitizeChatAttachmentFilename(body.filename ?? '', detectedMime);
      if (buffer.length > maxBinaryAssetMemoryBytes) {
        return { status: 507, error: 'chat_storage_full' };
      }
      if (!evictChatAssetsForBytes(buffer.length, peer.player.id)) {
        return { status: 507, error: 'chat_storage_full' };
      }
      if (!ensureGlobalBinaryAssetBudget(buffer.length)) {
        return { status: 507, error: 'chat_storage_full' };
      }
      const assetId = randomUUID();
      const encodedRoomId = encodeURIComponent(id);
      const url = `/api/rooms/${encodedRoomId}/chat-assets/${assetId}`;
      const nowMs = Date.now();
      const record = {
        assetId,
        url,
        buffer,
        mimeType: detectedMime,
        kind: getChatAttachmentKind(detectedMime) ?? kind,
        filename,
        bytes: buffer.length,
        width,
        height,
        alt,
        uploaderId: peer.player.id,
        attached: false,
        messageId: null,
        scope: null,
        audienceIds: null,
        createdAt: nowMs,
        lastAccessedAt: nowMs,
        accessSeq: nextAssetAccessSeq(),
      };
      chatAssets.set(assetId, record);
      chatAssetTotalBytes += buffer.length;
      return {
        status: 201,
        attachment: {
          assetId,
          url,
          mimeType: detectedMime,
          kind: record.kind,
          filename,
          bytes: buffer.length,
          ...(width !== null ? { width } : {}),
          ...(height !== null ? { height } : {}),
          alt,
        },
      };
    }

    function getChatAsset(assetId, sessionToken) {
      const entry = findPeerBySessionToken(sessionToken);
      if (!entry) return { status: 401, error: 'unauthorized' };
      if (!isValidChatAssetId(assetId)) return { status: 404, error: 'not_found' };
      const asset = chatAssets.get(assetId);
      if (!asset) return { status: 404, error: 'not_found' };
      const viewerId = entry.peer.player.id;
      if (!asset.attached) {
        if (asset.uploaderId !== viewerId) {
          return { status: 403, error: 'forbidden' };
        }
      } else if (asset.scope === 'dm' || asset.scope === 'nearby') {
        if (!asset.audienceIds?.has(viewerId)) {
          return { status: 403, error: 'forbidden' };
        }
      }
      asset.lastAccessedAt = Date.now();
      asset.accessSeq = nextAssetAccessSeq();
      return { status: 200, asset };
    }

    function getChatAssetTotalBytes() {
      return chatAssetTotalBytes;
    }

    function getBinaryAssetTotalBytes() {
      return getMeetingDeckTotalBytes() + meetingWhiteboardAssetTotalBytes + chatAssetTotalBytes;
    }

    function handleMeetingPoll(peer, message) {
      const action = message.action;
      if (action !== 'create' && action !== 'vote' && action !== 'close' && action !== 'clear') {
        return;
      }
      const spot = resolveAuthorizedMeetingSpot(peer, message.spotId, {
        checkLock: action !== 'vote',
      });
      if (!spot) return;

      const current = meetingPolls[spot.id] ?? null;
      if (action === 'create') {
        if (current && current.status === 'open') return;
        const validated = validatePollDraft({
          question: message.question,
          options: message.options,
          allowMultiple: message.allowMultiple,
          anonymous: message.anonymous,
        });
        if (!validated.ok) return;
        if (!consumeToken(peer.rateLimits.meetingPoll)) return;
        const nextPoll = {
          id: randomUUID(),
          question: validated.question,
          options: validated.options.map((label, index) => ({
            id: `opt-${index}`,
            label,
          })),
          allowMultiple: validated.allowMultiple,
          anonymous: validated.anonymous,
          votes: new Map(),
          archivedCounts: validated.options.map(() => 0),
          archivedVoters: 0,
          status: 'open',
          createdById: peer.player.id,
          createdByName: peer.player.name,
          createdAt: Date.now(),
          closedAt: null,
        };
        meetingPolls[spot.id] = nextPoll;
        broadcastMeetingPoll('create', spot.id, peer, nextPoll);
        return;
      }

      if (action === 'vote') {
        if (current?.status !== 'open') return;
        if (
          message.pollId !== undefined &&
          (typeof message.pollId !== 'string' || message.pollId !== current.id)
        ) {
          return;
        }
        const optionIndex = message.optionIndex;
        if (
          !Number.isInteger(optionIndex) ||
          optionIndex < 0 ||
          optionIndex >= current.options.length
        ) {
          return;
        }
        const existingSet = current.votes.get(peer.player.id) ?? null;
        if (!existingSet && current.anonymous && current.votes.size >= ROOM_CAPACITY) {
          compactDepartedAnonymousVotes(current);
        }
        if (current.allowMultiple) {
          if (existingSet?.has(optionIndex)) {
            if (!consumeToken(peer.rateLimits.meetingPoll)) return;
            existingSet.delete(optionIndex);
            if (existingSet.size === 0) {
              current.votes.delete(peer.player.id);
            }
          } else {
            if (!existingSet && current.votes.size >= ROOM_CAPACITY) return;
            if (!consumeToken(peer.rateLimits.meetingPoll)) return;
            if (existingSet) {
              existingSet.add(optionIndex);
            } else {
              current.votes.set(peer.player.id, new Set([optionIndex]));
            }
          }
        } else {
          if (existingSet?.has(optionIndex) && existingSet.size === 1) return;
          if (!existingSet && current.votes.size >= ROOM_CAPACITY) return;
          if (!consumeToken(peer.rateLimits.meetingPoll)) return;
          current.votes.set(peer.player.id, new Set([optionIndex]));
        }
        broadcastMeetingPoll('vote', spot.id, peer, current);
        return;
      }

      if (action === 'close') {
        if (current?.status !== 'open') return;
        if (!consumeToken(peer.rateLimits.meetingPoll)) return;
        current.status = 'closed';
        current.closedAt = Date.now();
        broadcastMeetingPoll('close', spot.id, peer, current);
        return;
      }

      if (action === 'clear') {
        if (!current) return;
        if (!consumeToken(peer.rateLimits.meetingPoll)) return;
        meetingPolls[spot.id] = null;
        broadcastMeetingPoll('clear', spot.id, peer, null);
      }
    }

    function handleMeetingTimer(peer, message) {
      const action = message.action;
      if (action !== 'start' && action !== 'pause' && action !== 'reset') return;
      const spot = resolveAuthorizedMeetingSpot(peer, message.spotId);
      if (!spot) return;

      const current = meetingTimers[spot.id] ?? createIdleMeetingTimer();
      const nowMs = Date.now();
      let requestedDurationMs = null;
      if (message.durationMs !== undefined) {
        requestedDurationMs = clampMeetingTimerDurationMs(message.durationMs);
        if (requestedDurationMs === null) return;
      }

      if (action === 'start') {
        const currentRemaining = computeMeetingTimerRemainingMs(current, nowMs);
        let nextDurationMs = requestedDurationMs ?? current.durationMs;
        let nextRemainingMs;
        if (requestedDurationMs !== null) {
          nextDurationMs = requestedDurationMs;
          nextRemainingMs = requestedDurationMs;
        } else if (current.status === 'paused' && currentRemaining > 0) {
          nextRemainingMs = currentRemaining;
        } else if (current.status === 'running' && currentRemaining > 0) {
          return;
        } else {
          nextRemainingMs = nextDurationMs;
        }
        if (!consumeToken(peer.rateLimits.meetingTimer)) return;
        commitMeetingTimer('start', spot.id, peer, nowMs, {
          status: 'running',
          durationMs: nextDurationMs,
          remainingMs: nextRemainingMs,
          endsAt: nowMs + nextRemainingMs,
        });
        return;
      }

      if (action === 'pause') {
        if (current.status !== 'running') return;
        const remainingMs = computeMeetingTimerRemainingMs(current, nowMs);
        if (!consumeToken(peer.rateLimits.meetingTimer)) return;
        commitMeetingTimer('pause', spot.id, peer, nowMs, {
          status: 'paused',
          durationMs: current.durationMs,
          remainingMs,
          endsAt: null,
        });
        return;
      }

      if (action === 'reset') {
        const nextDurationMs = requestedDurationMs ?? current.durationMs;
        if (!consumeToken(peer.rateLimits.meetingTimer)) return;
        commitMeetingTimer('reset', spot.id, peer, nowMs, {
          status: 'idle',
          durationMs: nextDurationMs,
          remainingMs: nextDurationMs,
          endsAt: null,
        });
      }
    }

    function handleMeetingWatch(peer, message) {
      const validated = validateMeetingWatchAction(message);
      if (!validated.ok) return;
      const spot = resolveAuthorizedMeetingSpot(peer, message.spotId, {
        checkLock: true,
        allowHostBypass: true,
      });
      if (!spot) return;

      const current = meetingWatches[spot.id] ?? createIdleMeetingWatch();
      const nowMs = Date.now();

      if (validated.action === 'load') {
        if (!consumeToken(peer.rateLimits.meetingWatch)) return;
        const isInteractive = validated.mode === 'interactive';
        commitMeetingWatch('load', spot.id, peer, nowMs, {
          status: isInteractive ? 'interactive' : 'playing',
          provider: validated.provider,
          mode: validated.mode,
          resourceId: validated.resourceId,
          embedUrl: validated.embedUrl,
          canonicalUrl: validated.canonicalUrl,
          videoId: validated.videoId ?? null,
          title: validated.title,
          positionSec: isInteractive ? 0 : validated.positionSec,
          durationSec: isInteractive ? 0 : validated.durationSec,
        });
        return;
      }

      if (validated.action === 'clear') {
        if (!current.resourceId && !current.videoId) return;
        if (!consumeToken(peer.rateLimits.meetingWatch)) return;
        commitMeetingWatch('clear', spot.id, peer, nowMs, createIdleMeetingWatch());
        return;
      }

      if (!current.resourceId && !current.videoId) return;
      if (current.mode === 'interactive') return;
      const livePos = computeMeetingWatchPositionSec(current, nowMs);
      const nextDurationSec =
        validated.durationSec !== null && validated.durationSec > 0
          ? validated.durationSec
          : current.durationSec;
      const nextTitle = validated.title ? validated.title : current.title;
      const preservedEmbed = {
        provider: current.provider ?? (current.videoId ? 'youtube' : null),
        mode: current.mode ?? 'video',
        resourceId: current.resourceId ?? current.videoId ?? null,
        embedUrl: current.embedUrl ?? null,
        canonicalUrl: current.canonicalUrl ?? null,
        videoId: current.videoId ?? null,
      };

      if (validated.action === 'play') {
        const nextPos = validated.positionSec !== null ? validated.positionSec : livePos;
        if (!consumeToken(peer.rateLimits.meetingWatch)) return;
        commitMeetingWatch('play', spot.id, peer, nowMs, {
          ...preservedEmbed,
          status: 'playing',
          title: nextTitle,
          positionSec: nextDurationSec > 0 ? Math.min(nextDurationSec, nextPos) : nextPos,
          durationSec: nextDurationSec,
        });
        return;
      }

      if (validated.action === 'pause') {
        const nextPos = validated.positionSec !== null ? validated.positionSec : livePos;
        if (!consumeToken(peer.rateLimits.meetingWatch)) return;
        commitMeetingWatch('pause', spot.id, peer, nowMs, {
          ...preservedEmbed,
          status: 'paused',
          title: nextTitle,
          positionSec: nextDurationSec > 0 ? Math.min(nextDurationSec, nextPos) : nextPos,
          durationSec: nextDurationSec,
        });
        return;
      }

      if (validated.action === 'seek') {
        const nextPos =
          nextDurationSec > 0
            ? Math.min(nextDurationSec, validated.positionSec)
            : validated.positionSec;
        if (!consumeToken(peer.rateLimits.meetingWatch)) return;
        commitMeetingWatch('seek', spot.id, peer, nowMs, {
          ...preservedEmbed,
          status: current.status === 'playing' ? 'playing' : 'paused',
          title: nextTitle,
          positionSec: nextPos,
          durationSec: nextDurationSec,
        });
      }
    }

    function handleMeetingNotes(socket, peer, message) {
      const action = message.action;
      if (action !== 'update' && action !== 'clear') return;
      const spot = resolveAuthorizedMeetingSpot(peer, message.spotId);
      if (!spot) return;

      const current = meetingNotes[spot.id] ?? createEmptyMeetingNotes();
      if (message.baseRevision !== undefined) {
        if (!Number.isInteger(message.baseRevision) || message.baseRevision < 0) return;
        if (message.baseRevision !== current.revision) {
          if (!consumeToken(peer.rateLimits.meetingNotes)) return;
          send(
            socket,
            JSON.stringify({
              type: 'meeting_notes',
              action: 'sync',
              spotId: spot.id,
              conflict: true,
              notes: serializeMeetingNote(current),
            }),
          );
          peer.syncedNoteRevisions[spot.id] = current.revision;
          return;
        }
      }

      if (action === 'update') {
        const validated = validateMeetingNotesDraft({
          title: message.title,
          body: message.body,
        });
        if (!validated.ok) return;
        if (validated.title === current.title && validated.body === current.body) return;
        if (!consumeToken(peer.rateLimits.meetingNotes)) return;
        const nextNote = {
          title: validated.title,
          body: validated.body,
          revision: current.revision + 1,
          updatedById: peer.player.id,
          updatedByName: peer.player.name,
          updatedAt: Date.now(),
        };
        meetingNotes[spot.id] = nextNote;
        broadcastMeetingNotes('update', spot, socket, peer, nextNote);
        return;
      }

      if (action === 'clear') {
        if (!current.title && !current.body) return;
        if (!consumeToken(peer.rateLimits.meetingNotes)) return;
        const nextNote = {
          title: '',
          body: '',
          revision: current.revision + 1,
          updatedById: peer.player.id,
          updatedByName: peer.player.name,
          updatedAt: Date.now(),
        };
        meetingNotes[spot.id] = nextNote;
        broadcastMeetingNotes('clear', spot, socket, peer, nextNote);
      }
    }

    function sendWhiteboardRejected(
      socket,
      spotId,
      reason,
      { rejectedAction = null, clientStrokeId = null } = {},
    ) {
      if (!socket || socket.readyState !== WebSocket.OPEN) return;
      const payload = {
        type: 'meeting_whiteboard',
        action: 'rejected',
        spotId: typeof spotId === 'string' && spotId ? spotId : null,
        reason,
      };
      if (rejectedAction) payload.rejectedAction = rejectedAction;
      if (clientStrokeId) payload.clientStrokeId = clientStrokeId;
      send(socket, JSON.stringify(payload));
    }

    function handleMeetingWhiteboard(socket, peer, message) {
      const action = message.action;
      if (action === 'cursor_move' || action === 'cursor_hide') {
        if (peer.riding) return;
        if (action === 'cursor_move' && peer.player.afk) return;
        const spot = resolveNearbyMeetingSpot(peer.player, message.spotId);
        if (!spot) return;
        if (!isPeerAdmittedToMeetingSpot(spot.id, peer.player.id)) return;
        if (action === 'cursor_hide') {
          if (!consumeToken(peer.rateLimits.meetingWhiteboardCursor)) return;
          broadcastMeetingWhiteboardCursor(spot, socket, peer, { action: 'cursor_hide' });
          return;
        }
        const cursorBoard = ensureMeetingWhiteboardPages(
          meetingWhiteboards[spot.id] ?? createEmptyMeetingWhiteboard(),
        );
        const validated = validateMeetingWhiteboardCursor(message, {
          pages: cursorBoard.pages,
        });
        if (!validated.ok) return;
        if (!consumeToken(peer.rateLimits.meetingWhiteboardCursor)) return;
        broadcastMeetingWhiteboardCursor(spot, socket, peer, {
          action: 'cursor_move',
          x: validated.cursor.x,
          y: validated.cursor.y,
          pageId: validated.cursor.pageId,
        });
        return;
      }
      if (
        action !== 'stroke' &&
        action !== 'item_add' &&
        action !== 'item_update' &&
        action !== 'item_delete' &&
        action !== 'undo' &&
        action !== 'redo' &&
        action !== 'clear' &&
        action !== 'viewport_sync' &&
        action !== 'page_add' &&
        action !== 'page_rename' &&
        action !== 'page_delete' &&
        action !== 'page_select' &&
        action !== 'template_apply'
      ) {
        return;
      }
      const clientStrokeId =
        typeof message.clientStrokeId === 'string' && message.clientStrokeId.trim()
          ? message.clientStrokeId.trim().slice(0, 64)
          : null;
      const requestedSpotId =
        typeof message.spotId === 'string' && message.spotId.trim() ? message.spotId.trim() : null;
      const auth = resolveAuthorizedMeetingSpotWithReason(peer, message.spotId, {
        allowHostBypass: action === 'clear',
      });
      if (!auth.spot) {
        sendWhiteboardRejected(
          socket,
          auth.spotId ?? requestedSpotId,
          auth.reason ?? 'out_of_range',
          {
            rejectedAction: action,
            clientStrokeId,
          },
        );
        return;
      }
      const { spot } = auth;

      if (action === 'viewport_sync') {
        if (meetingPresenters[spot.id]?.presenterId !== peer.player.id) return;
        const viewportBoard = ensureMeetingWhiteboardPages(
          meetingWhiteboards[spot.id] ?? createEmptyMeetingWhiteboard(),
        );
        const validated = validateMeetingWhiteboardViewport(message.viewport, {
          pages: viewportBoard.pages,
        });
        if (!validated.ok) return;
        const nowMs = Date.now();
        if (
          nowMs - (peer.lastWhiteboardViewportSyncAt ?? 0) <
          MEETING_WHITEBOARD_VIEWPORT_SYNC_MIN_INTERVAL_MS
        ) {
          return;
        }
        if (!consumeToken(peer.rateLimits.meetingWhiteboard)) return;
        peer.lastWhiteboardViewportSyncAt = nowMs;
        broadcastMeetingWhiteboardViewport(spot, socket, peer, validated.viewport);
        return;
      }

      const board = ensureMeetingWhiteboardPages(
        meetingWhiteboards[spot.id] ?? createEmptyMeetingWhiteboard(),
      );
      meetingWhiteboards[spot.id] = board;

      const syncBoardActiveRefs = () => {
        const active = resolveMeetingWhiteboardPage(board);
        board.activePageId = active.id;
        board.strokes = active.strokes;
        board.items = active.items;
      };

      if (action === 'page_add') {
        if (board.pages.length >= MEETING_WHITEBOARD_MAX_PAGES) return;
        if (!consumeToken(peer.rateLimits.meetingWhiteboard)) return;
        const nowMs = Date.now();
        const existingIds = new Set(board.pages.map((p) => p.id));
        let nextPageId = `page-${randomUUID().slice(0, 8)}`;
        while (existingIds.has(nextPageId)) {
          nextPageId = `page-${randomUUID().slice(0, 8)}`;
        }
        const title = normalizeMeetingWhiteboardPageTitle(message.title, board.pages.length);
        const page = createMeetingWhiteboardPage({
          id: nextPageId,
          title,
          strokes: [],
          items: [],
        });
        board.pages.push(page);
        board.activePageId = page.id;
        syncBoardActiveRefs();
        board.revision += 1;
        board.updatedById = peer.player.id;
        board.updatedByName = peer.player.name;
        board.updatedAt = nowMs;
        broadcastMeetingWhiteboard(
          'page_add',
          spot,
          socket,
          peer,
          {
            page: { id: page.id, title: page.title, strokes: [], items: [] },
            activePageId: board.activePageId,
          },
          board.revision,
        );
        return;
      }

      if (action === 'page_rename') {
        const targetId = typeof message.pageId === 'string' ? message.pageId.trim() : '';
        if (!targetId) return;
        const pageIndex = board.pages.findIndex((p) => p.id === targetId);
        if (pageIndex === -1) return;
        if (typeof message.title !== 'string') return;
        const nextTitle = normalizeMeetingWhiteboardPageTitle(message.title, pageIndex);
        if (!nextTitle) return;
        if (!consumeToken(peer.rateLimits.meetingWhiteboard)) return;
        const nowMs = Date.now();
        board.pages[pageIndex].title = nextTitle;
        board.revision += 1;
        board.updatedById = peer.player.id;
        board.updatedByName = peer.player.name;
        board.updatedAt = nowMs;
        broadcastMeetingWhiteboard(
          'page_rename',
          spot,
          socket,
          peer,
          {
            pageId: targetId,
            title: nextTitle,
          },
          board.revision,
        );
        return;
      }

      if (action === 'page_delete') {
        if (board.pages.length <= 1) return;
        const targetId = typeof message.pageId === 'string' ? message.pageId.trim() : '';
        if (!targetId) return;
        const pageIndex = board.pages.findIndex((p) => p.id === targetId);
        if (pageIndex === -1) return;
        if (!consumeToken(peer.rateLimits.meetingWhiteboard)) return;
        const nowMs = Date.now();
        board.pages.splice(pageIndex, 1);
        clearWhiteboardHistoryForPage(spot.id, targetId);
        reclaimUnreferencedWhiteboardAssets();
        if (board.activePageId === targetId) {
          board.activePageId = board.pages[Math.max(0, pageIndex - 1)].id;
        }
        syncBoardActiveRefs();
        board.revision += 1;
        board.updatedById = peer.player.id;
        board.updatedByName = peer.player.name;
        board.updatedAt = nowMs;
        broadcastMeetingWhiteboard(
          'page_delete',
          spot,
          socket,
          peer,
          {
            pageId: targetId,
            activePageId: board.activePageId,
          },
          board.revision,
        );
        return;
      }

      if (action === 'page_select') {
        const targetId = typeof message.pageId === 'string' ? message.pageId.trim() : '';
        if (!targetId) return;
        const targetPage = board.pages.find((p) => p.id === targetId);
        if (!targetPage) return;
        if (!consumeToken(peer.rateLimits.meetingWhiteboard)) return;
        const nowMs = Date.now();
        board.activePageId = targetPage.id;
        syncBoardActiveRefs();
        board.revision += 1;
        board.updatedById = peer.player.id;
        board.updatedByName = peer.player.name;
        board.updatedAt = nowMs;
        broadcastMeetingWhiteboard(
          'page_select',
          spot,
          socket,
          peer,
          {
            pageId: targetPage.id,
            activePageId: board.activePageId,
          },
          board.revision,
        );
        return;
      }

      if (action === 'template_apply') {
        const template = getMeetingWhiteboardTemplate(message.templateId);
        const targetMode =
          message.targetMode === 'new_page' || message.targetMode === 'current_page'
            ? message.targetMode
            : null;
        if (!template || !targetMode) {
          sendWhiteboardRejected(socket, spot.id, 'invalid', {
            rejectedAction: 'template_apply',
          });
          return;
        }
        const validatedItems = buildMeetingWhiteboardTemplateItems(template.id);
        if (!validatedItems || validatedItems.length === 0) {
          sendWhiteboardRejected(socket, spot.id, 'invalid', {
            rejectedAction: 'template_apply',
          });
          return;
        }

        let createdPage = null;
        let appliedPage = null;
        if (targetMode === 'new_page') {
          if (board.pages.length >= MEETING_WHITEBOARD_MAX_PAGES) {
            sendWhiteboardRejected(socket, spot.id, 'page_limit', {
              rejectedAction: 'template_apply',
            });
            return;
          }
          if (validatedItems.length > MEETING_WHITEBOARD_MAX_ITEMS) {
            sendWhiteboardRejected(socket, spot.id, 'item_limit', {
              rejectedAction: 'template_apply',
            });
            return;
          }
        } else {
          const reqPageId =
            typeof message.pageId === 'string' && message.pageId.trim()
              ? message.pageId.trim()
              : null;
          appliedPage = reqPageId
            ? board.pages.find((p) => p.id === reqPageId)
            : resolveMeetingWhiteboardPage(board);
          if (!appliedPage) {
            sendWhiteboardRejected(socket, spot.id, 'invalid', {
              rejectedAction: 'template_apply',
            });
            return;
          }
          if (!Array.isArray(appliedPage.items)) appliedPage.items = [];
          if (!Array.isArray(appliedPage.strokes)) appliedPage.strokes = [];
          if (appliedPage.items.length + validatedItems.length > MEETING_WHITEBOARD_MAX_ITEMS) {
            sendWhiteboardRejected(socket, spot.id, 'item_limit', {
              rejectedAction: 'template_apply',
            });
            return;
          }
        }

        if (!consumeToken(peer.rateLimits.meetingWhiteboard)) {
          sendWhiteboardRejected(socket, spot.id, 'rate_limited', {
            rejectedAction: 'template_apply',
          });
          return;
        }

        const nowMs = Date.now();
        const createdItems = validatedItems.map((validatedItem) => ({
          id: randomUUID(),
          ...validatedItem,
          authorId: peer.player.id,
          authorName: peer.player.name,
          createdAt: nowMs,
          updatedAt: nowMs,
        }));

        if (targetMode === 'new_page') {
          const existingIds = new Set(board.pages.map((p) => p.id));
          let nextPageId = `page-${randomUUID().slice(0, 8)}`;
          while (existingIds.has(nextPageId)) {
            nextPageId = `page-${randomUUID().slice(0, 8)}`;
          }
          const title = normalizeMeetingWhiteboardPageTitle(
            typeof message.title === 'string' && message.title.trim()
              ? message.title
              : template.defaultTitle,
            board.pages.length,
          );
          createdPage = createMeetingWhiteboardPage({
            id: nextPageId,
            title,
            strokes: [],
            items: createdItems,
          });
          board.pages.push(createdPage);
          board.activePageId = createdPage.id;
          appliedPage = createdPage;
        } else {
          for (const item of createdItems) {
            appliedPage.items.push(item);
          }
        }

        syncBoardActiveRefs();
        const history = pushWhiteboardUserHistory(spot.id, peer.player.id, appliedPage.id, {
          kind: 'template_apply',
          templateId: template.id,
          items: createdItems.map((item) => cloneServerWhiteboardItem(item)),
        });
        board.revision += 1;
        board.updatedById = peer.player.id;
        board.updatedByName = peer.player.name;
        board.updatedAt = nowMs;
        const serializedItems = createdItems.map((item) => serializeMeetingWhiteboardItem(item));
        broadcastMeetingWhiteboard(
          'template_apply',
          spot,
          socket,
          peer,
          {
            templateId: template.id,
            targetMode,
            pageId: appliedPage.id,
            ...(createdPage
              ? {
                  page: {
                    id: createdPage.id,
                    title: createdPage.title,
                    strokes: [],
                    items: serializedItems,
                  },
                  activePageId: board.activePageId,
                }
              : { items: serializedItems }),
            actorCanUndo: history.undo.length > 0,
            actorCanRedo: history.redo.length > 0,
          },
          board.revision,
        );
        return;
      }

      const requestedPageId =
        typeof message.pageId === 'string' && message.pageId.trim() ? message.pageId.trim() : null;
      const targetPage = requestedPageId
        ? board.pages.find((p) => p.id === requestedPageId)
        : resolveMeetingWhiteboardPage(board);
      if (!targetPage) return;
      if (!Array.isArray(targetPage.strokes)) targetPage.strokes = [];
      if (!Array.isArray(targetPage.items)) targetPage.items = [];
      const pageId = targetPage.id;

      if (action === 'stroke') {
        const validated = validateMeetingWhiteboardStroke(message.stroke);
        if (!validated.ok) {
          sendWhiteboardRejected(socket, spot.id, 'invalid', {
            rejectedAction: 'stroke',
            clientStrokeId,
          });
          return;
        }
        if (!consumeToken(peer.rateLimits.meetingWhiteboard)) {
          sendWhiteboardRejected(socket, spot.id, 'rate_limited', {
            rejectedAction: 'stroke',
            clientStrokeId,
          });
          return;
        }
        const nowMs = Date.now();
        const stroke = {
          id: randomUUID(),
          ...validated.stroke,
          authorId: peer.player.id,
          authorName: peer.player.name,
          createdAt: nowMs,
        };
        targetPage.strokes.push(stroke);
        if (targetPage.strokes.length > MEETING_WHITEBOARD_MAX_STROKES) {
          targetPage.strokes.splice(0, targetPage.strokes.length - MEETING_WHITEBOARD_MAX_STROKES);
        }
        syncBoardActiveRefs();
        const history = pushWhiteboardUserHistory(spot.id, peer.player.id, pageId, {
          kind: 'stroke_add',
          stroke: {
            ...stroke,
            points: stroke.points.map((pt) => [pt[0], pt[1]]),
          },
        });
        board.revision += 1;
        board.updatedById = peer.player.id;
        board.updatedByName = peer.player.name;
        board.updatedAt = nowMs;
        broadcastMeetingWhiteboard(
          'stroke',
          spot,
          socket,
          peer,
          {
            pageId,
            stroke,
            ...(clientStrokeId ? { clientStrokeId } : {}),
            actorCanUndo: history.undo.length > 0,
            actorCanRedo: history.redo.length > 0,
          },
          board.revision,
        );
        return;
      }

      if (action === 'item_add') {
        const validated = validateMeetingWhiteboardItem(message.item);
        if (!validated.ok) {
          sendWhiteboardRejected(socket, spot.id, 'invalid', { rejectedAction: 'item_add' });
          return;
        }
        let imageAssetRecord = null;
        if (validated.item.type === 'image') {
          const parsedUrl = parseMeetingWhiteboardAssetUrl(validated.item.assetUrl);
          if (
            !parsedUrl ||
            parsedUrl.encodedRoomId !== encodeURIComponent(id) ||
            parsedUrl.encodedSpotId !== encodeURIComponent(spot.id)
          ) {
            sendWhiteboardRejected(socket, spot.id, 'invalid', { rejectedAction: 'item_add' });
            return;
          }
          imageAssetRecord = meetingWhiteboardAssets.get(parsedUrl.assetId) ?? null;
          if (!imageAssetRecord || imageAssetRecord.spotId !== spot.id) {
            sendWhiteboardRejected(socket, spot.id, 'invalid', { rejectedAction: 'item_add' });
            return;
          }
        }
        if (!consumeToken(peer.rateLimits.meetingWhiteboard)) {
          sendWhiteboardRejected(socket, spot.id, 'rate_limited', { rejectedAction: 'item_add' });
          return;
        }
        const nowMs = Date.now();
        if (imageAssetRecord) {
          imageAssetRecord.attached = true;
          imageAssetRecord.lastAccessedAt = nowMs;
          imageAssetRecord.accessSeq = nextAssetAccessSeq();
        }
        const item = {
          id: randomUUID(),
          ...validated.item,
          ...(imageAssetRecord ? { assetId: imageAssetRecord.assetId } : {}),
          authorId: peer.player.id,
          authorName: peer.player.name,
          createdAt: nowMs,
          updatedAt: nowMs,
        };
        targetPage.items.push(item);
        let evictedImage = false;
        if (targetPage.items.length > MEETING_WHITEBOARD_MAX_ITEMS) {
          const trimCount = targetPage.items.length - MEETING_WHITEBOARD_MAX_ITEMS;
          for (let i = 0; i < trimCount; i += 1) {
            if (targetPage.items[i]?.type === 'image') {
              evictedImage = true;
              break;
            }
          }
          targetPage.items.splice(0, trimCount);
        }
        syncBoardActiveRefs();
        const history = pushWhiteboardUserHistory(
          spot.id,
          peer.player.id,
          pageId,
          {
            kind: 'item_add',
            item: cloneServerWhiteboardItem(item),
          },
          { evictedImage },
        );
        board.revision += 1;
        board.updatedById = peer.player.id;
        board.updatedByName = peer.player.name;
        board.updatedAt = nowMs;
        broadcastMeetingWhiteboard(
          'item_add',
          spot,
          socket,
          peer,
          {
            pageId,
            item: serializeMeetingWhiteboardItem(item),
            actorCanUndo: history.undo.length > 0,
            actorCanRedo: history.redo.length > 0,
          },
          board.revision,
        );
        return;
      }

      if (action === 'item_update') {
        const itemId = typeof message.itemId === 'string' ? message.itemId.trim() : '';
        if (!itemId) {
          sendWhiteboardRejected(socket, spot.id, 'invalid', { rejectedAction: 'item_update' });
          return;
        }
        const idx = targetPage.items.findIndex((entry) => entry.id === itemId);
        if (idx === -1) {
          sendWhiteboardRejected(socket, spot.id, 'invalid', { rejectedAction: 'item_update' });
          return;
        }
        const existing = targetPage.items[idx];
        const validated = validateMeetingWhiteboardItemPatch(message.patch, existing);
        if (!validated.ok) {
          sendWhiteboardRejected(socket, spot.id, 'invalid', { rejectedAction: 'item_update' });
          return;
        }
        if (!consumeToken(peer.rateLimits.meetingWhiteboard)) {
          sendWhiteboardRejected(socket, spot.id, 'rate_limited', {
            rejectedAction: 'item_update',
          });
          return;
        }
        const nowMs = Date.now();
        const before = cloneServerWhiteboardItem(existing);
        const updated = {
          ...existing,
          ...validated.item,
          updatedAt: nowMs,
        };
        targetPage.items[idx] = updated;
        syncBoardActiveRefs();
        const afterSerialized = serializeMeetingWhiteboardItem(updated);
        const after = cloneServerWhiteboardItem(updated);
        const history = pushWhiteboardUserHistory(spot.id, peer.player.id, pageId, {
          kind: 'item_update',
          itemId: existing.id,
          before,
          after,
        });
        board.revision += 1;
        board.updatedById = peer.player.id;
        board.updatedByName = peer.player.name;
        board.updatedAt = nowMs;
        broadcastMeetingWhiteboard(
          'item_update',
          spot,
          socket,
          peer,
          {
            pageId,
            item: afterSerialized,
            actorCanUndo: history.undo.length > 0,
            actorCanRedo: history.redo.length > 0,
          },
          board.revision,
        );
        return;
      }

      if (action === 'item_delete') {
        const itemId = typeof message.itemId === 'string' ? message.itemId.trim() : '';
        if (!itemId) {
          sendWhiteboardRejected(socket, spot.id, 'invalid', { rejectedAction: 'item_delete' });
          return;
        }
        const idx = targetPage.items.findIndex((entry) => entry.id === itemId);
        if (idx === -1) {
          sendWhiteboardRejected(socket, spot.id, 'invalid', { rejectedAction: 'item_delete' });
          return;
        }
        const existing = targetPage.items[idx];
        if (existing.authorId !== peer.player.id && !isRoomHost(peer)) {
          sendWhiteboardRejected(socket, spot.id, 'locked', { rejectedAction: 'item_delete' });
          return;
        }
        if (!consumeToken(peer.rateLimits.meetingWhiteboard)) {
          sendWhiteboardRejected(socket, spot.id, 'rate_limited', {
            rejectedAction: 'item_delete',
          });
          return;
        }
        const nowMs = Date.now();
        const removed = cloneServerWhiteboardItem(existing);
        targetPage.items.splice(idx, 1);
        syncBoardActiveRefs();
        const history = pushWhiteboardUserHistory(spot.id, peer.player.id, pageId, {
          kind: 'item_delete',
          item: removed,
          index: idx,
        });
        board.revision += 1;
        board.updatedById = peer.player.id;
        board.updatedByName = peer.player.name;
        board.updatedAt = nowMs;
        broadcastMeetingWhiteboard(
          'item_delete',
          spot,
          socket,
          peer,
          {
            pageId,
            itemId: removed.id,
            actorCanUndo: history.undo.length > 0,
            actorCanRedo: history.redo.length > 0,
          },
          board.revision,
        );
        return;
      }

      if (action === 'undo') {
        const history = getWhiteboardUserHistory(spot.id, peer.player.id, pageId);
        let appliedPayload = null;
        let consumedEntry = null;
        while (history.undo.length > 0) {
          const entry = history.undo[history.undo.length - 1];
          if (entry.kind === 'stroke_add') {
            const idx = targetPage.strokes.findIndex((s) => s.id === entry.stroke.id);
            if (idx === -1) {
              history.undo.pop();
              continue;
            }
            if (!consumeToken(peer.rateLimits.meetingWhiteboard)) return;
            history.undo.pop();
            targetPage.strokes.splice(idx, 1);
            consumedEntry = entry;
            appliedPayload = { strokeId: entry.stroke.id, undoKind: 'stroke_add' };
            break;
          }
          if (entry.kind === 'item_add') {
            const idx = targetPage.items.findIndex((item) => item.id === entry.item.id);
            if (idx === -1) {
              history.undo.pop();
              continue;
            }
            if (!consumeToken(peer.rateLimits.meetingWhiteboard)) return;
            history.undo.pop();
            targetPage.items.splice(idx, 1);
            consumedEntry = entry;
            appliedPayload = { itemId: entry.item.id, undoKind: 'item_add' };
            break;
          }
          if (entry.kind === 'item_update') {
            const idx = targetPage.items.findIndex((item) => item.id === entry.itemId);
            if (idx === -1) {
              history.undo.pop();
              continue;
            }
            if (!consumeToken(peer.rateLimits.meetingWhiteboard)) return;
            history.undo.pop();
            const restored = cloneServerWhiteboardItem(entry.before);
            targetPage.items[idx] = restored;
            consumedEntry = entry;
            appliedPayload = {
              item: serializeMeetingWhiteboardItem(restored),
              undoKind: 'item_update',
            };
            break;
          }
          if (entry.kind === 'item_delete') {
            if (targetPage.items.some((item) => item.id === entry.item.id)) {
              history.undo.pop();
              continue;
            }
            if (!consumeToken(peer.rateLimits.meetingWhiteboard)) return;
            history.undo.pop();
            const restored = cloneServerWhiteboardItem(entry.item);
            const insertAt = Math.min(
              targetPage.items.length,
              Math.max(0, entry.index ?? targetPage.items.length),
            );
            targetPage.items.splice(insertAt, 0, restored);
            if (targetPage.items.length > MEETING_WHITEBOARD_MAX_ITEMS) {
              targetPage.items.splice(0, targetPage.items.length - MEETING_WHITEBOARD_MAX_ITEMS);
            }
            consumedEntry = entry;
            appliedPayload = {
              item: serializeMeetingWhiteboardItem(restored),
              undoKind: 'item_delete',
            };
            break;
          }
          if (entry.kind === 'template_apply') {
            const templateItemIds = new Set(
              Array.isArray(entry.items) ? entry.items.map((item) => item.id) : [],
            );
            const removedIds = [];
            for (const item of targetPage.items) {
              if (templateItemIds.has(item.id)) {
                removedIds.push(item.id);
              }
            }
            if (removedIds.length === 0) {
              history.undo.pop();
              continue;
            }
            if (!consumeToken(peer.rateLimits.meetingWhiteboard)) return;
            history.undo.pop();
            const removedIdSet = new Set(removedIds);
            targetPage.items = targetPage.items.filter((item) => !removedIdSet.has(item.id));
            consumedEntry = entry;
            appliedPayload = {
              itemIds: removedIds,
              undoKind: 'template_apply',
            };
            break;
          }
          history.undo.pop();
        }
        if (!appliedPayload || !consumedEntry) return;
        syncBoardActiveRefs();
        history.redo.push(consumedEntry);
        if (history.redo.length > MEETING_WHITEBOARD_MAX_HISTORY) {
          history.redo.splice(0, history.redo.length - MEETING_WHITEBOARD_MAX_HISTORY);
        }
        const nowMs = Date.now();
        board.revision += 1;
        board.updatedById = peer.player.id;
        board.updatedByName = peer.player.name;
        board.updatedAt = nowMs;
        broadcastMeetingWhiteboard(
          'undo',
          spot,
          socket,
          peer,
          {
            pageId,
            ...appliedPayload,
            actorCanUndo: history.undo.length > 0,
            actorCanRedo: history.redo.length > 0,
          },
          board.revision,
        );
        return;
      }

      if (action === 'redo') {
        const history = getWhiteboardUserHistory(spot.id, peer.player.id, pageId);
        let appliedPayload = null;
        let consumedEntry = null;
        while (history.redo.length > 0) {
          const entry = history.redo[history.redo.length - 1];
          if (entry.kind === 'stroke_add') {
            if (targetPage.strokes.some((s) => s.id === entry.stroke.id)) {
              history.redo.pop();
              continue;
            }
            if (!consumeToken(peer.rateLimits.meetingWhiteboard)) return;
            history.redo.pop();
            const restoredStroke = {
              ...entry.stroke,
              points: entry.stroke.points.map((pt) => [pt[0], pt[1]]),
            };
            targetPage.strokes.push(restoredStroke);
            if (targetPage.strokes.length > MEETING_WHITEBOARD_MAX_STROKES) {
              targetPage.strokes.splice(
                0,
                targetPage.strokes.length - MEETING_WHITEBOARD_MAX_STROKES,
              );
            }
            consumedEntry = entry;
            appliedPayload = { stroke: restoredStroke, redoKind: 'stroke_add' };
            break;
          }
          if (entry.kind === 'item_add') {
            if (targetPage.items.some((item) => item.id === entry.item.id)) {
              history.redo.pop();
              continue;
            }
            if (!consumeToken(peer.rateLimits.meetingWhiteboard)) return;
            history.redo.pop();
            const restored = cloneServerWhiteboardItem(entry.item);
            targetPage.items.push(restored);
            if (targetPage.items.length > MEETING_WHITEBOARD_MAX_ITEMS) {
              targetPage.items.splice(0, targetPage.items.length - MEETING_WHITEBOARD_MAX_ITEMS);
            }
            consumedEntry = entry;
            appliedPayload = {
              item: serializeMeetingWhiteboardItem(restored),
              redoKind: 'item_add',
            };
            break;
          }
          if (entry.kind === 'item_update') {
            const idx = targetPage.items.findIndex((item) => item.id === entry.itemId);
            if (idx === -1) {
              history.redo.pop();
              continue;
            }
            if (!consumeToken(peer.rateLimits.meetingWhiteboard)) return;
            history.redo.pop();
            const restored = cloneServerWhiteboardItem(entry.after);
            targetPage.items[idx] = restored;
            consumedEntry = entry;
            appliedPayload = {
              item: serializeMeetingWhiteboardItem(restored),
              redoKind: 'item_update',
            };
            break;
          }
          if (entry.kind === 'item_delete') {
            const idx = targetPage.items.findIndex((item) => item.id === entry.item.id);
            if (idx === -1) {
              history.redo.pop();
              continue;
            }
            if (!consumeToken(peer.rateLimits.meetingWhiteboard)) return;
            history.redo.pop();
            targetPage.items.splice(idx, 1);
            consumedEntry = entry;
            appliedPayload = { itemId: entry.item.id, redoKind: 'item_delete' };
            break;
          }
          if (entry.kind === 'template_apply') {
            const existingIds = new Set(targetPage.items.map((item) => item.id));
            const toRestore = Array.isArray(entry.items)
              ? entry.items.filter((item) => !existingIds.has(item.id))
              : [];
            if (toRestore.length === 0) {
              history.redo.pop();
              continue;
            }
            if (targetPage.items.length + toRestore.length > MEETING_WHITEBOARD_MAX_ITEMS) {
              sendWhiteboardRejected(socket, spot.id, 'item_limit', { rejectedAction: 'redo' });
              return;
            }
            if (!consumeToken(peer.rateLimits.meetingWhiteboard)) return;
            history.redo.pop();
            const restoredItems = toRestore.map((item) => cloneServerWhiteboardItem(item));
            for (const restored of restoredItems) {
              targetPage.items.push(restored);
            }
            consumedEntry = entry;
            appliedPayload = {
              items: restoredItems.map((item) => serializeMeetingWhiteboardItem(item)),
              redoKind: 'template_apply',
            };
            break;
          }
          history.redo.pop();
        }
        if (!appliedPayload || !consumedEntry) return;
        syncBoardActiveRefs();
        history.undo.push(consumedEntry);
        if (history.undo.length > MEETING_WHITEBOARD_MAX_HISTORY) {
          history.undo.splice(0, history.undo.length - MEETING_WHITEBOARD_MAX_HISTORY);
        }
        const nowMs = Date.now();
        board.revision += 1;
        board.updatedById = peer.player.id;
        board.updatedByName = peer.player.name;
        board.updatedAt = nowMs;
        broadcastMeetingWhiteboard(
          'redo',
          spot,
          socket,
          peer,
          {
            pageId,
            ...appliedPayload,
            actorCanUndo: history.undo.length > 0,
            actorCanRedo: history.redo.length > 0,
          },
          board.revision,
        );
        return;
      }

      if (action === 'clear') {
        if (targetPage.strokes.length === 0 && targetPage.items.length === 0) return;
        if (!consumeToken(peer.rateLimits.meetingWhiteboard)) {
          sendWhiteboardRejected(socket, spot.id, 'rate_limited', { rejectedAction: 'clear' });
          return;
        }
        const nowMs = Date.now();
        targetPage.strokes = [];
        targetPage.items = [];
        syncBoardActiveRefs();
        clearWhiteboardHistoryForPage(spot.id, pageId);
        reclaimUnreferencedWhiteboardAssets();
        board.revision += 1;
        board.updatedById = peer.player.id;
        board.updatedByName = peer.player.name;
        board.updatedAt = nowMs;
        broadcastMeetingWhiteboard(
          'clear',
          spot,
          socket,
          peer,
          { pageId, actorCanUndo: false, actorCanRedo: false },
          board.revision,
        );
      }
    }

    function handleMeetingPointer(socket, peer, message) {
      const action = message.action;
      if (action !== 'move' && action !== 'hide') return;

      if (action === 'hide') {
        let spotId = null;
        if (typeof message.spotId === 'string' && message.spotId) {
          const spot = SPOTS_BY_ID.get(message.spotId);
          if (spot?.kind === 'meeting') spotId = spot.id;
        }
        if (!spotId) {
          const nearby = resolveNearbyMeetingSpot(peer.player);
          spotId = nearby?.id ?? null;
        }
        if (!spotId) return;
        const active = meetingPointers[spotId];
        if (!active || active.presenterId !== peer.player.id) return;
        if (!consumeToken(peer.rateLimits.meetingPointer)) return;
        clearMeetingPointerForSpot(spotId, socket);
        return;
      }

      if (peer.player.afk) return;
      const spot = resolveAuthorizedMeetingSpot(peer, message.spotId);
      if (!spot) return;
      const coords = validateMeetingPointerCoords(message);
      if (!coords.ok) return;
      if (!consumeToken(peer.rateLimits.meetingPointer)) return;
      meetingPointers[spot.id] = {
        presenterId: peer.player.id,
        presenterName: peer.player.name,
        x: coords.x,
        y: coords.y,
        updatedAt: Date.now(),
      };
      broadcastMeetingPointer(
        spot,
        {
          type: 'meeting_pointer',
          action: 'move',
          spotId: spot.id,
          presenterId: peer.player.id,
          presenterName: peer.player.name,
          x: coords.x,
          y: coords.y,
        },
        socket,
      );
    }

    function handleMeetingScreen(socket, peer, message) {
      const validated = validateMeetingScreenAction(message);
      if (!validated.ok) return;
      const { action, sessionId } = validated;

      if (action === 'stop') {
        const host = isRoomHost(peer);
        const moderator = host || isRoomCoHost(peer);
        let spotId = null;
        if (message.spotId !== undefined) {
          if (typeof message.spotId !== 'string' || !message.spotId) return;
          const spot = SPOTS_BY_ID.get(message.spotId);
          if (spot?.kind !== 'meeting') return;
          spotId = spot.id;
        } else {
          for (const spot of MEETING_SPOTS) {
            if (sessionId && findSpotScreenBySession(spot.id, sessionId)) {
              spotId = spot.id;
              break;
            }
            if (!sessionId && findSpotScreenByPresenter(spot.id, peer.player.id)) {
              spotId = spot.id;
              break;
            }
          }
          if (!spotId && moderator) {
            const nearbySpot = resolveNearbyMeetingSpot(peer.player);
            if (nearbySpot && meetingScreens[nearbySpot.id]?.length > 0) {
              spotId = nearbySpot.id;
            }
          }
        }
        if (!spotId) return;
        const entries = meetingScreens[spotId];
        if (!Array.isArray(entries) || entries.length === 0) return;
        let target = null;
        if (sessionId) {
          target = findSpotScreenBySession(spotId, sessionId);
        } else {
          target =
            findSpotScreenByPresenter(spotId, peer.player.id) ?? (moderator ? entries[0] : null);
        }
        if (!target) return;
        const isOwner = target.presenterId === peer.player.id;
        const canModerateShare = !isOwner && canModerateTargetId(peer, target.presenterId);
        if (!isOwner && !canModerateShare) return;
        if (!consumeToken(peer.rateLimits.meetingScreenControl)) return;
        stopMeetingScreenEntry(spotId, target, {
          actor: peer,
          reason: canModerateShare ? 'host_stopped' : 'stopped',
        });
        return;
      }

      if (action === 'unwatch') {
        if (!consumeToken(peer.rateLimits.meetingScreenControl)) return;
        let spotId = null;
        if (typeof message.spotId === 'string' && message.spotId) {
          const spot = SPOTS_BY_ID.get(message.spotId);
          if (spot?.kind === 'meeting') spotId = spot.id;
        } else {
          spotId = resolveNearbyMeetingSpot(peer.player)?.id ?? null;
        }
        if (!spotId) return;
        const entries = meetingScreens[spotId];
        if (!Array.isArray(entries) || entries.length === 0) return;
        if (sessionId) {
          const target = findSpotScreenBySession(spotId, sessionId);
          if (target) removeViewerFromScreenEntry(spotId, target, peer.player.id);
        } else {
          for (const entry of entries) {
            removeViewerFromScreenEntry(spotId, entry, peer.player.id);
          }
        }
        return;
      }

      const sendScreenError = (reason, targetSpotId = null) => {
        const resolvedSpotId =
          targetSpotId ??
          (typeof message.spotId === 'string' && message.spotId ? message.spotId : null);
        send(
          socket,
          JSON.stringify({
            type: 'meeting_screen',
            action: 'error',
            ...(resolvedSpotId ? { spotId: resolvedSpotId } : {}),
            reason,
          }),
        );
      };

      if (peer.riding) {
        if (action === 'start') sendScreenError('riding');
        return;
      }
      if (peer.player.afk) {
        if (action === 'start') sendScreenError('afk');
        return;
      }
      const spot = resolveNearbyMeetingSpot(peer.player, message.spotId);
      if (!spot) {
        if (action === 'start') sendScreenError('outside_spot');
        return;
      }
      if (!isPeerAdmittedToMeetingSpot(spot.id, peer.player.id)) {
        if (action === 'start') sendScreenError('not_admitted', spot.id);
        return;
      }

      if (action === 'start') {
        if (!consumeToken(peer.rateLimits.meetingScreenControl)) {
          sendScreenError('rate_limited', spot.id);
          return;
        }
        const spotEntries = meetingScreens[spot.id];
        const existingOwn = findSpotScreenByPresenter(spot.id, peer.player.id);
        if (!existingOwn && spotEntries.length >= MEETING_SCREEN_MAX_SHARERS) {
          send(
            socket,
            JSON.stringify({
              type: 'meeting_screen',
              action: 'error',
              spotId: spot.id,
              reason: 'share_limit',
              maxSharers: MEETING_SCREEN_MAX_SHARERS,
            }),
          );
          return;
        }
        if (existingOwn) {
          stopMeetingScreenEntry(spot.id, existingOwn, {
            actor: peer,
            reason: 'restarted',
          });
        }
        const entry = {
          sessionId: randomUUID(),
          presenterId: peer.player.id,
          presenterName: peer.player.name,
          startedAt: Date.now(),
          viewers: new Set(),
        };
        spotEntries.push(entry);
        const serialized = serializeMeetingScreen(entry);
        const notifySockets = [];
        for (const [targetSocket, targetPeer] of players) {
          if (targetSocket === socket || targetSocket.readyState !== WebSocket.OPEN) continue;
          if (targetPeer.riding || meetingSpotDistance(targetPeer.player, spot) === null) continue;
          if (!isPeerAdmittedToMeetingSpot(spot.id, targetPeer.player.id)) continue;
          if (
            peer.blockedIds.has(targetPeer.player.id) ||
            targetPeer.blockedIds.has(peer.player.id)
          ) {
            continue;
          }
          notifySockets.push(targetSocket);
          const targetId = targetPeer.player.id;
          const alreadyWatchingOrPresenting = spotEntries.some(
            (other) =>
              other !== entry && (other.viewers.has(targetId) || other.presenterId === targetId),
          );
          if (!alreadyWatchingOrPresenting) {
            if (entry.viewers.size >= MEETING_SCREEN_MAX_VIEWERS) {
              send(
                targetSocket,
                JSON.stringify({
                  type: 'meeting_screen',
                  action: 'viewer_limit',
                  spotId: spot.id,
                  sessionId: entry.sessionId,
                  maxViewers: MEETING_SCREEN_MAX_VIEWERS,
                }),
              );
            } else {
              entry.viewers.add(targetId);
            }
          }
        }
        send(
          socket,
          JSON.stringify({
            type: 'meeting_screen',
            action: 'start',
            spotId: spot.id,
            screen: serialized,
            viewerIds: [...entry.viewers],
          }),
        );
        const viewerEncoded = JSON.stringify({
          type: 'meeting_screen',
          action: 'start',
          spotId: spot.id,
          screen: serialized,
        });
        for (const targetSocket of notifySockets) {
          send(targetSocket, viewerEncoded);
        }
        return;
      }

      if (action === 'watch') {
        if (!consumeToken(peer.rateLimits.meetingScreenControl)) return;
        const spotEntries = meetingScreens[spot.id];
        if (!Array.isArray(spotEntries) || spotEntries.length === 0) return;
        const peerId = peer.player.id;
        const target = sessionId
          ? findSpotScreenBySession(spot.id, sessionId)
          : (spotEntries.find((entry) => entry.presenterId !== peerId) ?? null);
        if (!target || target.presenterId === peerId) return;
        const presenterEntry = findPeerById(target.presenterId);
        if (
          presenterEntry &&
          (presenterEntry.peer.blockedIds.has(peerId) || peer.blockedIds.has(target.presenterId))
        ) {
          return;
        }
        for (const other of spotEntries) {
          if (other !== target) {
            removeViewerFromScreenEntry(spot.id, other, peerId);
          }
        }
        if (!target.viewers.has(peerId) && target.viewers.size >= MEETING_SCREEN_MAX_VIEWERS) {
          send(
            socket,
            JSON.stringify({
              type: 'meeting_screen',
              action: 'viewer_limit',
              spotId: spot.id,
              sessionId: target.sessionId,
              maxViewers: MEETING_SCREEN_MAX_VIEWERS,
            }),
          );
          return;
        }
        target.viewers.add(peerId);
        if (presenterEntry && presenterEntry.socket.readyState === WebSocket.OPEN) {
          send(
            presenterEntry.socket,
            JSON.stringify({
              type: 'meeting_screen',
              action: 'viewer_joined',
              spotId: spot.id,
              sessionId: target.sessionId,
              viewerId: peerId,
              viewerName: peer.player.name,
            }),
          );
        }
      }
    }

    function handleMeetingScreenSignal(_socket, peer, message) {
      if (peer.riding) return;
      const validated = validateMeetingScreenSignal(message);
      if (!validated.ok) return;
      const spot = resolveNearbyMeetingSpot(peer.player, message.spotId);
      if (!spot) return;
      if (!isPeerAdmittedToMeetingSpot(spot.id, peer.player.id)) return;
      const active = findSpotScreenBySession(spot.id, validated.sessionId);
      if (!active) return;
      const senderId = peer.player.id;
      const { targetId, signalType } = validated;
      if (targetId === senderId) return;
      const isPresenterSender = senderId === active.presenterId;
      const isPresenterTarget = targetId === active.presenterId;
      if (!isPresenterSender && !isPresenterTarget) return;
      if (!consumeToken(peer.rateLimits.meetingScreenSignal)) return;
      const targetEntry = findPeerById(targetId);
      if (!targetEntry || targetEntry.socket.readyState !== WebSocket.OPEN) return;
      const targetPeer = targetEntry.peer;
      if (
        targetPeer.riding ||
        meetingSpotDistance(targetPeer.player, spot) === null ||
        !isPeerAdmittedToMeetingSpot(spot.id, targetPeer.player.id)
      ) {
        return;
      }
      if (targetPeer.blockedIds.has(senderId) || peer.blockedIds.has(targetId)) return;
      if (isPresenterSender && !active.viewers.has(targetId)) {
        if (active.viewers.size >= MEETING_SCREEN_MAX_VIEWERS) return;
        active.viewers.add(targetId);
      }
      if (isPresenterTarget && !active.viewers.has(senderId)) return;

      const relay = {
        type: 'meeting_screen_signal',
        spotId: spot.id,
        sessionId: active.sessionId,
        fromId: senderId,
        signalType,
      };
      if (signalType === 'offer' || signalType === 'answer') {
        relay.sdp = validated.sdp;
      } else {
        relay.candidate = validated.candidate;
      }
      send(targetEntry.socket, JSON.stringify(relay));
    }

    function handleMeetingScreenAnnotation(socket, peer, message) {
      if (peer.riding || peer.player.afk) return;
      const validated = validateMeetingScreenAnnotation(message);
      if (!validated.ok) return;
      const spot = resolveNearbyMeetingSpot(peer.player, message.spotId);
      if (!spot) return;
      if (!isPeerAdmittedToMeetingSpot(spot.id, peer.player.id)) return;
      const active = findSpotScreenBySession(spot.id, validated.sessionId);
      if (!active) return;
      const senderId = peer.player.id;
      if (senderId !== active.presenterId && !active.viewers.has(senderId)) return;
      if (isMeetingSpotLockedByOther(spot.id, senderId) && !canBypassPresenterLock(peer, spot.id)) {
        return;
      }
      if (!consumeToken(peer.rateLimits.meetingScreenAnnotation)) return;

      const relay = {
        type: 'meeting_screen_annotation',
        spotId: spot.id,
        sessionId: active.sessionId,
        action: validated.action,
        authorId: senderId,
        authorName: peer.player.name,
      };
      if (validated.action === 'pointer') {
        relay.x = validated.x;
        relay.y = validated.y;
        relay.color = validated.color;
      } else if (validated.action === 'stroke') {
        relay.stroke = validated.stroke;
        if (validated.strokeId) relay.strokeId = validated.strokeId;
        relay.final = validated.final;
      }
      const encoded = JSON.stringify(relay);
      for (const [targetSocket, targetPeer] of players) {
        if (targetSocket === socket || targetSocket.readyState !== WebSocket.OPEN) continue;
        const targetId = targetPeer.player.id;
        if (targetId !== active.presenterId && !active.viewers.has(targetId)) continue;
        if (targetPeer.riding || meetingSpotDistance(targetPeer.player, spot) === null) continue;
        if (!isPeerAdmittedToMeetingSpot(spot.id, targetId)) continue;
        if (peer.blockedIds.has(targetId) || targetPeer.blockedIds.has(senderId)) continue;
        send(targetSocket, encoded);
      }
    }

    function canSeeCameraState(senderPeer, targetPeer) {
      const senderZone = senderPeer.privateVoiceZone ?? null;
      const targetZone = targetPeer.privateVoiceZone ?? null;
      if (senderZone || targetZone) {
        return Boolean(senderZone && targetZone && senderZone.id === targetZone.id);
      }
      return true;
    }

    function canExchangeWebcamSignal(senderPeer, targetPeer) {
      if (!senderPeer || !targetPeer || senderPeer === targetPeer) return false;
      const senderId = senderPeer.player.id;
      const targetId = targetPeer.player.id;
      if (senderPeer.blockedIds.has(targetId) || targetPeer.blockedIds.has(senderId)) {
        return false;
      }
      if (!canSeeCameraState(senderPeer, targetPeer)) {
        return false;
      }
      const heightDiff = senderPeer.player.floor - targetPeer.player.floor;
      const forwardVol = computeDirectionalVoiceVolume(senderPeer.player, targetPeer.player, {
        heightDifference: heightDiff,
        senderZone: senderPeer.privateVoiceZone ?? null,
        listenerZone: targetPeer.privateVoiceZone ?? null,
        senderSpotlight: resolveEffectiveSenderSpotlight(senderPeer),
      });
      if (forwardVol > 0) return true;
      const reverseVol = computeDirectionalVoiceVolume(targetPeer.player, senderPeer.player, {
        heightDifference: -heightDiff,
        senderZone: targetPeer.privateVoiceZone ?? null,
        listenerZone: senderPeer.privateVoiceZone ?? null,
        senderSpotlight: resolveEffectiveSenderSpotlight(targetPeer),
      });
      return reverseVol > 0;
    }

    function broadcastCameraStateForPeer(socket, peer, enabled) {
      const senderId = peer.player.id;
      const payload = JSON.stringify({
        type: 'camera_state',
        id: senderId,
        enabled: Boolean(enabled),
      });
      for (const [targetSocket, targetPeer] of players) {
        if (targetSocket.readyState !== WebSocket.OPEN) continue;
        if (targetSocket !== socket) {
          if (enabled) {
            if (targetPeer.blockedIds.has(senderId) || peer.blockedIds.has(targetPeer.player.id)) {
              continue;
            }
            if (!canSeeCameraState(peer, targetPeer)) {
              continue;
            }
          }
        }
        send(targetSocket, payload);
      }
    }

    function syncPrivateZoneCamerasForPeer(socket, peer, prevPrivateZone) {
      const peerId = peer.player.id;
      for (const [otherSocket, otherPeer] of players) {
        if (otherSocket === socket || otherSocket.readyState !== WebSocket.OPEN) continue;
        const otherId = otherPeer.player.id;
        if (peer.blockedIds.has(otherId) || otherPeer.blockedIds.has(peerId)) continue;
        const otherZone = otherPeer.privateVoiceZone ?? null;
        const couldSeeBefore =
          prevPrivateZone || otherZone
            ? Boolean(prevPrivateZone && otherZone && prevPrivateZone.id === otherZone.id)
            : true;
        const canSeeNow = canSeeCameraState(peer, otherPeer);
        if (couldSeeBefore === canSeeNow) continue;
        if (otherPeer.player.camera) {
          send(
            socket,
            JSON.stringify({
              type: 'camera_state',
              id: otherId,
              enabled: canSeeNow,
            }),
          );
        }
        if (peer.player.camera) {
          send(
            otherSocket,
            JSON.stringify({
              type: 'camera_state',
              id: peerId,
              enabled: canSeeNow,
            }),
          );
        }
      }
    }

    function handleCameraState(socket, peer, message) {
      const validated = validateCameraStateMessage(message);
      if (!validated.ok) return;
      const nextCamera = validated.enabled;
      if (nextCamera && camerasLocked && !isRoomModerator(peer)) {
        if (peer.player.camera) {
          peer.player.camera = false;
          broadcastCameraStateForPeer(socket, peer, false);
        }
        if (consumeToken(peer.rateLimits.cameraState)) {
          send(
            socket,
            JSON.stringify({
              type: 'host_moderation',
              action: 'camera_locked',
            }),
          );
        }
        return;
      }
      if (peer.player.camera !== nextCamera) {
        if (consumeToken(peer.rateLimits.cameraState)) {
          peer.player.camera = nextCamera;
          broadcastCameraStateForPeer(socket, peer, nextCamera);
        } else if (!nextCamera) {
          peer.player.camera = false;
          broadcastCameraStateForPeer(socket, peer, false);
        }
      }
    }

    function handleWebcamRtcSignal(_socket, peer, message) {
      const validated = validateWebcamRtcSignal(message);
      if (!validated.ok) return;
      const senderId = peer.player.id;
      const { targetId, type } = validated;
      if (targetId === senderId) return;
      if (!consumeToken(peer.rateLimits.rtcSignal)) return;
      const targetEntry = findPeerById(targetId);
      if (!targetEntry || targetEntry.socket.readyState !== WebSocket.OPEN) return;
      const targetPeer = targetEntry.peer;
      const senderCamActive = peer.player.camera && (!camerasLocked || isRoomModerator(peer));
      const targetCamActive =
        targetPeer.player.camera && (!camerasLocked || isRoomModerator(targetPeer));
      if (!senderCamActive && !targetCamActive) return;
      if (!canExchangeWebcamSignal(peer, targetPeer)) return;

      const relay = {
        type,
        fromId: senderId,
      };
      if (type === 'rtc_offer' || type === 'rtc_answer') {
        relay.sdp = validated.sdp;
      } else {
        relay.candidate = validated.candidate;
      }
      send(targetEntry.socket, JSON.stringify(relay));
    }

    function handleMeetingZoneLock(_socket, peer, message) {
      const action = message.action;
      if (action !== 'lock' && action !== 'unlock') return;
      if (!consumeToken(peer.rateLimits.meetingZoneLock)) return;
      if (action === 'lock') {
        if (peer.riding || peer.player.afk) return;
        const spot = resolveNearbyMeetingSpot(peer.player, message.spotId);
        if (!spot) return;
        if (meetingZoneLocks[spot.id]) return;
        const admittedIds = new Set();
        for (const candidatePeer of players.values()) {
          if (isPeerInsideMeetingSpot(candidatePeer, spot)) {
            admittedIds.add(candidatePeer.player.id);
          }
        }
        admittedIds.add(peer.player.id);
        meetingZoneLocks[spot.id] = {
          lockedById: peer.player.id,
          lockedByName: peer.player.name,
          lockedAt: Date.now(),
          admittedIds,
          pendingKnocks: new Map(),
          denyCooldownByPeerId: new Map(),
          lastBroadcastCount: admittedIds.size,
        };
        for (const [targetSocket, targetPeer] of players) {
          if (admittedIds.has(targetPeer.player.id)) continue;
          refreshRoomPeerVoiceZones(targetPeer);
          syncMeetingScreenMembershipForPeer(targetSocket, targetPeer, {
            sendStartToViewer: false,
          });
          cancelPendingWhiteboardSync(targetPeer, spot.id);
          targetPeer.syncedDeckState[spot.id] = { deckId: null, slideIndex: 0 };
          targetPeer.syncedNoteRevisions[spot.id] = -1;
          targetPeer.syncedWhiteboardRevisions[spot.id] = -1;
        }
        broadcastMeetingZoneLock(
          spot.id,
          {
            reason: 'locked',
            actorId: peer.player.id,
            actorName: peer.player.name,
          },
          admittedIds.size,
        );
        return;
      }
      // action === 'unlock'
      let spot = null;
      if (typeof message.spotId === 'string' && message.spotId) {
        const candidate = SPOTS_BY_ID.get(message.spotId);
        if (candidate?.kind === 'meeting') {
          spot = candidate;
        }
      } else {
        spot = resolveNearbyMeetingSpot(peer.player);
      }
      if (!spot) return;
      const lock = meetingZoneLocks[spot.id];
      if (!lock) return;
      const isAdmittedOccupant =
        lock.admittedIds.has(peer.player.id) && isPeerInsideMeetingSpot(peer, spot);
      const isModerator = isRoomModerator(peer);
      if (!isAdmittedOccupant && !isModerator) return;
      unlockMeetingZone(spot.id, {
        actor: peer,
        reason: isModerator && !isAdmittedOccupant ? 'moderator_unlocked' : 'unlocked',
      });
    }

    function handleMeetingZoneKnock(socket, peer, message) {
      const action = message.action;
      if (action !== 'knock' && action !== 'cancel' && action !== 'admit' && action !== 'decline') {
        return;
      }
      const spot =
        typeof message.spotId === 'string' && message.spotId
          ? SPOTS_BY_ID.get(message.spotId)
          : resolveNearbyMeetingSpot(peer.player);
      if (spot?.kind !== 'meeting') return;
      const lock = meetingZoneLocks[spot.id];
      if (!lock) {
        if (action === 'knock' && socket.readyState === WebSocket.OPEN) {
          send(
            socket,
            JSON.stringify({
              type: 'meeting_zone_knock',
              action: 'error',
              spotId: spot.id,
              code: 'zone_unlocked',
            }),
          );
        }
        return;
      }

      if (action === 'knock') {
        if (lock.admittedIds.has(peer.player.id)) return;
        if (!isPeerNearMeetingZone(peer, spot)) return;
        const nowMs = Date.now();
        const denyUntil = lock.denyCooldownByPeerId.get(peer.player.id) ?? 0;
        if (denyUntil > nowMs) {
          send(
            socket,
            JSON.stringify({
              type: 'meeting_zone_knock',
              action: 'error',
              spotId: spot.id,
              code: 'denied_cooldown',
              retryAfterMs: Math.ceil(denyUntil - nowMs),
            }),
          );
          return;
        }
        lock.denyCooldownByPeerId.delete(peer.player.id);
        for (const existing of lock.pendingKnocks.values()) {
          if (existing.requesterId === peer.player.id) {
            send(
              socket,
              JSON.stringify({
                type: 'meeting_zone_knock',
                action: 'pending',
                spotId: spot.id,
                knockId: existing.id,
                expiresAt: existing.expiresAt,
              }),
            );
            return;
          }
        }
        if (!consumeToken(peer.rateLimits.meetingZoneKnock)) {
          send(
            socket,
            JSON.stringify({
              type: 'meeting_zone_knock',
              action: 'error',
              spotId: spot.id,
              code: 'rate_limited',
            }),
          );
          return;
        }
        if (lock.pendingKnocks.size >= maxPendingKnocksPerZone) {
          send(
            socket,
            JSON.stringify({
              type: 'meeting_zone_knock',
              action: 'error',
              spotId: spot.id,
              code: 'queue_full',
            }),
          );
          return;
        }
        const knockId = randomUUID();
        const note = sanitizeKnockText(message.note);
        const expiresAt = nowMs + zoneKnockTtlMs;
        const timer = setTimeout(() => {
          expireZoneKnock(spot.id, knockId, 'expired');
        }, zoneKnockTtlMs);
        timer.unref?.();
        const knock = {
          id: knockId,
          spotId: spot.id,
          requesterId: peer.player.id,
          requesterName: peer.player.name,
          note,
          createdAt: nowMs,
          expiresAt,
          timer,
        };
        lock.pendingKnocks.set(knockId, knock);
        send(
          socket,
          JSON.stringify({
            type: 'meeting_zone_knock',
            action: 'pending',
            spotId: spot.id,
            knockId,
            expiresAt,
          }),
        );
        sendZoneKnockToAdmittedOccupants(
          spot,
          buildMeetingZoneKnockRequestPacket(spot.id, knock, lock.pendingKnocks.size),
          { requesterId: peer.player.id },
        );
        return;
      }

      if (action === 'cancel') {
        const requestedKnockId =
          typeof message.knockId === 'string' && message.knockId ? message.knockId : null;
        for (const [knockId, knock] of [...lock.pendingKnocks.entries()]) {
          if (knock.requesterId !== peer.player.id) continue;
          if (requestedKnockId && knockId !== requestedKnockId) continue;
          expireZoneKnock(spot.id, knockId, 'cancelled');
          return;
        }
        return;
      }

      // action === 'admit' || action === 'decline'
      if (!lock.admittedIds.has(peer.player.id) || !isPeerInsideMeetingSpot(peer, spot)) return;
      const knockId = typeof message.knockId === 'string' ? message.knockId.trim() : '';
      if (!knockId) return;
      const knock = lock.pendingKnocks.get(knockId);
      if (!knock) return;
      if (!consumeToken(peer.rateLimits.meetingZoneLock)) return;
      clearTimeout(knock.timer);
      lock.pendingKnocks.delete(knockId);

      if (action === 'admit') {
        lock.admittedIds.add(knock.requesterId);
        const requesterEntry = findPeerById(knock.requesterId);
        if (requesterEntry && requesterEntry.socket.readyState === WebSocket.OPEN) {
          send(
            requesterEntry.socket,
            JSON.stringify({
              type: 'meeting_zone_knock',
              action: 'admitted',
              spotId: spot.id,
              knockId,
              actorId: peer.player.id,
              actorName: peer.player.name,
            }),
          );
        }
        sendZoneKnockToAdmittedOccupants(spot, {
          type: 'meeting_zone_knock',
          action: 'resolved',
          spotId: spot.id,
          knockId,
          requesterId: knock.requesterId,
          requesterName: knock.requesterName,
          actorId: peer.player.id,
          actorName: peer.player.name,
          reason: 'admitted',
        });
        const nextCount = countActiveAdmittedOccupants(spot);
        lock.lastBroadcastCount = nextCount;
        broadcastMeetingZoneLock(
          spot.id,
          {
            reason: 'admitted',
            actorId: peer.player.id,
            actorName: peer.player.name,
          },
          nextCount,
        );
        if (requesterEntry && requesterEntry.socket.readyState === WebSocket.OPEN) {
          syncAdmittedMeetingStateForPeer(requesterEntry.socket, requesterEntry.peer, spot.id);
        }
        return;
      }

      // action === 'decline'
      const declineReason = sanitizeKnockText(message.reason);
      if (zoneKnockDenyCooldownMs > 0) {
        lock.denyCooldownByPeerId.set(knock.requesterId, Date.now() + zoneKnockDenyCooldownMs);
      }
      const requesterEntry = findPeerById(knock.requesterId);
      if (requesterEntry && requesterEntry.socket.readyState === WebSocket.OPEN) {
        send(
          requesterEntry.socket,
          JSON.stringify({
            type: 'meeting_zone_knock',
            action: 'declined',
            spotId: spot.id,
            knockId,
            actorId: peer.player.id,
            actorName: peer.player.name,
            ...(declineReason ? { reason: declineReason } : {}),
          }),
        );
      }
      sendZoneKnockToAdmittedOccupants(spot, {
        type: 'meeting_zone_knock',
        action: 'resolved',
        spotId: spot.id,
        knockId,
        requesterId: knock.requesterId,
        requesterName: knock.requesterName,
        actorId: peer.player.id,
        actorName: peer.player.name,
        reason: 'declined',
      });
    }

    function handleMessage(socket, peer, message) {
      if (message.type === 'move') move(socket, peer, message);
      if (message.type === 'seat') handleSeat(socket, peer, message);
      if (message.type === 'transit') handleTransit(socket, peer, message);
      if (message.type === 'teleport') handleTeleport(socket, peer, message);
      if (message.type === 'meeting_slide') handleMeetingSlide(peer, message);
      if (message.type === 'meeting_deck') handleMeetingDeck(socket, peer, message);
      if (message.type === 'meeting_poll') handleMeetingPoll(peer, message);
      if (message.type === 'meeting_timer') handleMeetingTimer(peer, message);
      if (message.type === 'meeting_watch') handleMeetingWatch(peer, message);
      if (message.type === 'meeting_notes') handleMeetingNotes(socket, peer, message);
      if (message.type === 'meeting_whiteboard') handleMeetingWhiteboard(socket, peer, message);
      if (message.type === 'meeting_pointer') handleMeetingPointer(socket, peer, message);
      if (message.type === 'meeting_screen') handleMeetingScreen(socket, peer, message);
      if (message.type === 'meeting_screen_signal') {
        handleMeetingScreenSignal(socket, peer, message);
      }
      if (message.type === 'meeting_screen_annotation') {
        handleMeetingScreenAnnotation(socket, peer, message);
      }
      if (message.type === 'camera_state') {
        handleCameraState(socket, peer, message);
      }
      if (isWebcamSignalType(message.type)) {
        handleWebcamRtcSignal(socket, peer, message);
      }
      if (message.type === 'meeting_zone_lock') handleMeetingZoneLock(socket, peer, message);
      if (message.type === 'meeting_zone_knock') handleMeetingZoneKnock(socket, peer, message);
      if (message.type === 'mic' && typeof message.enabled === 'boolean') {
        const nextMic = message.enabled;
        if (nextMic && micsLocked && !isPeerExemptFromMicLock(peer)) {
          if (peer.player.mic || peer.player.speaking) {
            peer.player.mic = false;
            peer.player.speaking = false;
            broadcast({
              type: 'voice',
              id: peer.player.id,
              mic: false,
              speaking: false,
            });
          }
          if (consumeToken(peer.rateLimits.mic)) {
            send(
              socket,
              JSON.stringify({
                type: 'host_moderation',
                action: 'mic_locked',
              }),
            );
          }
          return;
        }
        if (nextMic && (peer.player.afk || peer.player.status === 'away')) {
          const wasActive = Boolean(peer.player.mic || peer.player.speaking);
          peer.player.mic = false;
          peer.player.speaking = false;
          const allowed = consumeToken(peer.rateLimits.mic);
          if (wasActive || allowed) {
            broadcast({
              type: 'voice',
              id: peer.player.id,
              mic: false,
              speaking: false,
            });
          }
          if (allowed) {
            send(
              socket,
              JSON.stringify({
                type: 'mic_rejected',
                reason: peer.player.status === 'away' ? 'away' : 'afk',
              }),
            );
          }
          return;
        }
        const nextSpeaking = nextMic ? peer.player.speaking : false;
        if (peer.player.mic !== nextMic || peer.player.speaking !== nextSpeaking) {
          if (consumeToken(peer.rateLimits.mic)) {
            peer.player.mic = nextMic;
            peer.player.speaking = nextSpeaking;
            broadcast(
              {
                type: 'voice',
                id: peer.player.id,
                mic: peer.player.mic,
                speaking: peer.player.speaking,
              },
              undefined,
              { droppable: true },
            );
          } else if (!nextMic) {
            peer.player.mic = false;
            peer.player.speaking = false;
          }
        }
      }
      if (message.type === 'speaking' && typeof message.speaking === 'boolean') {
        const nextSpeaking =
          peer.player.mic &&
          !peer.player.afk &&
          peer.player.status !== 'away' &&
          !(micsLocked && !isPeerExemptFromMicLock(peer)) &&
          message.speaking;
        if (peer.player.speaking !== nextSpeaking && consumeToken(peer.rateLimits.speaking)) {
          peer.player.speaking = nextSpeaking;
          broadcast({
            type: 'voice',
            id: peer.player.id,
            mic: peer.player.mic,
            speaking: peer.player.speaking,
          });
        }
      }
      if (message.type === 'voice_caption') {
        handleVoiceCaption(socket, peer, message);
      }
      if (message.type === 'quiet_mode' && typeof message.enabled === 'boolean') {
        const nextQuiet = message.enabled;
        if (peer.player.quietMode !== nextQuiet && consumeToken(peer.rateLimits.quiet)) {
          peer.player.quietMode = nextQuiet;
          broadcast({
            type: 'quiet_mode',
            id: peer.player.id,
            enabled: peer.player.quietMode,
          });
        }
      }
      if (message.type === 'block_peer' && typeof message.blocked === 'boolean') {
        if (!consumeToken(peer.rateLimits.blockPeer)) return;
        const targetId = typeof message.targetId === 'string' ? message.targetId.trim() : '';
        if (!isValidPeerId(targetId) || targetId === peer.player.id) return;
        if (message.blocked) {
          if (!peer.blockedIds.has(targetId) && peer.blockedIds.size >= MAX_BLOCKED_PEERS) return;
          peer.blockedIds.add(targetId);
        } else {
          peer.blockedIds.delete(targetId);
        }
        const reactionUpdates = collectBlockedReactionUpdates(peer, targetId);
        const blockReply = {
          type: 'block_peer',
          targetId,
          blocked: peer.blockedIds.has(targetId),
        };
        if (reactionUpdates) {
          blockReply.reactionUpdates = reactionUpdates;
        }
        send(socket, JSON.stringify(blockReply));
        if (message.blocked) {
          evictBlockedPeerFromMeetingScreens(socket, peer, targetId);
        }
      }
      if (message.type === 'leave') {
        remove(socket, { explicitLeave: true });
        socket.close(1000, 'Left the district');
      }
      if (message.type === 'chat') {
        const validation = validateChatText(message.text);
        if (validation.code === 'text_too_long') {
          sendChatError(
            socket,
            'text_too_long',
            `Message exceeds the ${validation.maxLength}-character limit.`,
            {
              maxLength: validation.maxLength,
              charCount: validation.charCount,
              excessChars: validation.excessChars,
            },
          );
          return;
        }
        if (validation.code === 'too_many_lines') {
          sendChatError(
            socket,
            'too_many_lines',
            `Message exceeds the ${validation.maxLines}-line limit.`,
            {
              maxLines: validation.maxLines,
              lineCount: validation.lineCount,
              excessLines: validation.excessLines,
            },
          );
          return;
        }
        const line = validation.ok ? validation.text : '';
        const rawAttachment =
          message.attachment && typeof message.attachment === 'object' ? message.attachment : null;
        let pendingAsset = null;
        if (rawAttachment) {
          const requestedAssetId =
            typeof rawAttachment.assetId === 'string' ? rawAttachment.assetId.trim() : '';
          const candidate = isValidChatAssetId(requestedAssetId)
            ? chatAssets.get(requestedAssetId)
            : null;
          if (!candidate || candidate.uploaderId !== peer.player.id || candidate.attached) {
            sendChatError(
              socket,
              'attachment_invalid',
              'That image attachment is no longer available. Please re-attach and try again.',
            );
            return;
          }
          pendingAsset = candidate;
        }
        if (!line && !pendingAsset) return;
        const now = performance.now();
        const remaining = CHAT_INTERVAL - (now - peer.chatAt);
        if (remaining > 0) {
          send(
            socket,
            JSON.stringify({
              type: 'chat_rate_limited',
              retryAfterMs: Math.ceil(remaining),
              message: 'Please wait a moment before sending another message.',
            }),
          );
          return;
        }
        const finalizeAttachment = (messageId, scope, audienceIds = null) => {
          if (!pendingAsset) return null;
          if (typeof rawAttachment?.alt === 'string') {
            pendingAsset.alt = normalizeChatAttachmentAlt(rawAttachment.alt);
          }
          pendingAsset.attached = true;
          pendingAsset.messageId = messageId;
          pendingAsset.scope = scope;
          pendingAsset.audienceIds = audienceIds;
          pendingAsset.lastAccessedAt = Date.now();
          pendingAsset.accessSeq = nextAssetAccessSeq();
          enforcePeerAttachedChatAssetQuota(pendingAsset.uploaderId, pendingAsset.assetId);
          return {
            assetId: pendingAsset.assetId,
            url: pendingAsset.url,
            mimeType: pendingAsset.mimeType,
            kind: pendingAsset.kind,
            filename: pendingAsset.filename,
            bytes: pendingAsset.bytes,
            ...(pendingAsset.width !== null ? { width: pendingAsset.width } : {}),
            ...(pendingAsset.height !== null ? { height: pendingAsset.height } : {}),
            alt: pendingAsset.alt,
          };
        };
        const hasToIds = Array.isArray(message.toIds);
        const hasTarget = message.to !== undefined && message.to !== null && message.to !== '';
        if (hasToIds) {
          const { ids: requestedIds, tooMany } = normalizeRecipientIds(message.toIds, {
            selfId: peer.player.id,
            max: MAX_GROUP_DM_RECIPIENTS,
          });
          if (tooMany) {
            sendChatError(
              socket,
              'group_dm_limit',
              `Group direct messages are limited to ${MAX_GROUP_DM_RECIPIENTS} recipients.`,
            );
            return;
          }
          if (requestedIds.length === 0) {
            sendChatError(
              socket,
              'recipient_offline',
              'That visitor is no longer in the district.',
            );
            return;
          }
          if (requestedIds.length === 1) {
            deliverDirectMessage(socket, peer, requestedIds[0], {
              line,
              replyTo: message.replyTo,
              now,
              finalizeAttachment,
            });
            return;
          }

          const deliverableTargets = [];
          const skipped = [];
          for (const recipientId of requestedIds) {
            const target = findPeerById(recipientId);
            if (!target || target.socket.readyState !== WebSocket.OPEN) {
              skipped.push({ id: recipientId, reason: 'offline' });
              continue;
            }
            if (!isPeerAvailableTo(target.peer, peer.player.id)) {
              skipped.push({
                id: recipientId,
                name: target.peer.player.name,
                reason: 'unavailable',
              });
              continue;
            }
            deliverableTargets.push(target);
          }

          if (deliverableTargets.length === 0) {
            const allOffline = skipped.every((entry) => entry.reason === 'offline');
            sendChatError(
              socket,
              allOffline ? 'recipient_offline' : 'recipient_unavailable',
              allOffline
                ? 'None of those visitors are in the district anymore.'
                : 'None of those visitors are available for direct messages right now.',
            );
            return;
          }

          const deliverableIds = deliverableTargets.map((t) => t.peer.player.id);
          const deliverableNames = deliverableTargets.map((t) => t.peer.player.name);
          const dmReply = resolveReplyToSnapshot(message.replyTo, {
            scope: 'dm',
            peerId: peer.player.id,
            targetIds: deliverableIds,
          });
          if (!dmReply.ok) {
            sendChatError(
              socket,
              'reply_invalid',
              'That message is no longer available to reply to.',
            );
            return;
          }

          peer.chatAt = now;
          clearPeerTyping(socket, peer);
          const messageId = randomUUID();
          const ts = Date.now();
          const dmAudienceIds = new Set([peer.player.id, ...deliverableIds]);
          const groupKey = computeGroupDmKey([peer.player.id, ...requestedIds]);
          const attachmentMeta = finalizeAttachment(messageId, 'dm', dmAudienceIds);
          const dmRecord = {
            scope: 'dm',
            id: peer.player.id,
            name: peer.player.name,
            text: line,
            ts,
            deleted: false,
            deletedByHost: false,
            audienceIds: dmAudienceIds,
            ...(groupKey ? { groupKey } : {}),
            reactions: new Map(),
            ...(attachmentMeta
              ? {
                  attachmentAssetId: attachmentMeta.assetId,
                  attachmentAlt: attachmentMeta.alt,
                  attachmentFilename: attachmentMeta.filename,
                  attachmentKind: attachmentMeta.kind,
                }
              : {}),
          };
          rememberScopedChat(messageId, dmRecord);
          const payload = Buffer.from(
            JSON.stringify({
              type: 'chat',
              messageId,
              id: peer.player.id,
              name: peer.player.name,
              color: peer.player.color,
              text: line,
              ts,
              dm: true,
              toIds: deliverableIds,
              toNames: deliverableNames,
              ...(groupKey ? { groupKey } : {}),
              ...(attachmentMeta ? { attachment: attachmentMeta } : {}),
              ...(dmReply.replyTo ? { replyTo: dmReply.replyTo } : {}),
            }),
            'utf8',
          );
          send(socket, payload);
          for (const target of deliverableTargets) {
            send(target.socket, payload);
          }
          if (skipped.length > 0) {
            send(
              socket,
              JSON.stringify({
                type: 'chat_notice',
                code: 'partial_delivery',
                deliveredCount: deliverableTargets.length,
                skipped,
                ...(groupKey ? { groupKey } : {}),
              }),
            );
          }
          scheduleChatLinkPreview(messageId, dmRecord, socket, peer, line);
          return;
        }
        if (hasTarget) {
          deliverDirectMessage(socket, peer, message.to, {
            line,
            replyTo: message.replyTo,
            now,
            finalizeAttachment,
          });
          return;
        }
        const scope = message.scope === 'nearby' ? 'nearby' : 'room';
        const scopedReply = resolveReplyToSnapshot(message.replyTo, {
          scope,
          peerId: peer.player.id,
        });
        if (!scopedReply.ok) {
          sendChatError(
            socket,
            'reply_invalid',
            'That message is no longer available to reply to.',
          );
          return;
        }
        if (chatPaused && !isRoomModerator(peer)) {
          if (pendingAsset) {
            deleteChatAsset(pendingAsset.assetId);
          }
          sendChatError(socket, 'chat_paused', 'Room chat is paused by the host.');
          return;
        }
        peer.chatAt = now;
        clearPeerTyping(socket, peer);
        const messageId = randomUUID();
        if (scope === 'nearby') {
          const audienceIds = new Set([peer.player.id]);
          const nearbyTargets = [];
          forEachNearbyListener(socket, peer, (target, listener) => {
            audienceIds.add(listener.player.id);
            nearbyTargets.push(target);
          });
          const attachmentMeta = finalizeAttachment(messageId, 'nearby', audienceIds);
          const entry = {
            messageId,
            id: peer.player.id,
            name: peer.player.name,
            color: peer.player.color,
            text: line,
            ts: Date.now(),
            ...(attachmentMeta ? { attachment: attachmentMeta } : {}),
            ...(scopedReply.replyTo ? { replyTo: scopedReply.replyTo } : {}),
          };
          const payload = Buffer.from(
            JSON.stringify({ type: 'chat', ...entry, scope: 'nearby' }),
            'utf8',
          );
          send(socket, payload);
          for (const target of nearbyTargets) {
            send(target, payload);
          }
          const nearbyRecord = {
            scope: 'nearby',
            id: peer.player.id,
            name: peer.player.name,
            text: line,
            ts: entry.ts,
            deleted: false,
            deletedByHost: false,
            audienceIds,
            reactions: new Map(),
            ...(attachmentMeta
              ? {
                  attachmentAssetId: attachmentMeta.assetId,
                  attachmentAlt: attachmentMeta.alt,
                  attachmentFilename: attachmentMeta.filename,
                  attachmentKind: attachmentMeta.kind,
                }
              : {}),
          };
          rememberScopedChat(messageId, nearbyRecord);
          scheduleChatLinkPreview(messageId, nearbyRecord, socket, peer, line);
          return;
        }
        const attachmentMeta = finalizeAttachment(messageId, 'room', null);
        const entry = {
          messageId,
          id: peer.player.id,
          name: peer.player.name,
          color: peer.player.color,
          text: line,
          ts: Date.now(),
          ...(attachmentMeta ? { attachment: attachmentMeta } : {}),
          ...(scopedReply.replyTo ? { replyTo: scopedReply.replyTo } : {}),
        };
        const roomRecord = {
          scope: 'room',
          id: peer.player.id,
          ts: entry.ts,
          entry,
          deleted: false,
          deletedByHost: false,
          reactions: new Map(),
          ...(attachmentMeta ? { attachmentAssetId: attachmentMeta.assetId } : {}),
        };
        chatHistory.push(entry);
        roomChatById.set(messageId, roomRecord);
        if (chatHistory.length > CHAT_HISTORY_LIMIT) {
          chatHistory.shift();
        }
        while (roomChatById.size > CHAT_REACTION_RETENTION_LIMIT) {
          const oldestId = roomChatById.keys().next().value;
          if (oldestId === undefined) break;
          const evicted = roomChatById.get(oldestId);
          if (evicted?.attachmentAssetId) {
            deleteChatAsset(evicted.attachmentAssetId);
          }
          roomChatById.delete(oldestId);
        }
        broadcast({ type: 'chat', ...entry });
        scheduleChatLinkPreview(messageId, roomRecord, socket, peer, line);
      }
      if (message.type === 'chat_react') {
        if (!consumeToken(peer.rateLimits.chatReact)) {
          sendChatError(
            socket,
            'reaction_rate_limited',
            'Please wait a moment before adding more reactions.',
          );
          return;
        }
        const messageId = typeof message.messageId === 'string' ? message.messageId.trim() : '';
        if (!messageId || messageId.length > CHAT_MESSAGE_ID_MAX) return;
        const emoji = message.emoji;
        if (!isValidChatReactionEmoji(emoji)) return;

        const record = getChatRecordById(messageId);
        if (!record || record.deleted) {
          sendChatError(
            socket,
            'reaction_expired',
            'That message is no longer available for reactions.',
          );
          return;
        }

        if (record.scope === 'dm') {
          if (!record.audienceIds.has(peer.player.id)) return;
          let otherCount = 0;
          let hasUnblockedOther = false;
          for (const participantId of record.audienceIds) {
            if (participantId === peer.player.id) continue;
            otherCount += 1;
            if (
              !peer.blockedIds.has(participantId) &&
              !findPeerById(participantId)?.peer.blockedIds.has(peer.player.id)
            ) {
              hasUnblockedOther = true;
            }
          }
          if (otherCount === 0) return;
          if (!hasUnblockedOther) {
            sendChatError(
              socket,
              'reaction_blocked',
              'Reactions are unavailable for this direct message.',
            );
            return;
          }
        } else if (record.scope === 'nearby') {
          if (!record.audienceIds.has(peer.player.id)) return;
        }

        const active = toggleReaction(record.reactions, emoji, peer.player.id);
        deliverScopedChatUpdate(record, socket, peer, {
          type: 'chat_react',
          messageId,
          emoji,
          id: peer.player.id,
          active,
        });
      }
      if (message.type === 'chat_edit') {
        const messageId = typeof message.messageId === 'string' ? message.messageId.trim() : '';
        if (!consumeToken(peer.rateLimits.chatEdit)) {
          sendChatError(
            socket,
            'edit_rate_limited',
            'Please wait a moment before editing messages again.',
            messageId && messageId.length <= CHAT_MESSAGE_ID_MAX ? { messageId } : undefined,
          );
          return;
        }
        if (!messageId || messageId.length > CHAT_MESSAGE_ID_MAX) return;
        const validation = validateChatText(message.text);
        if (validation.code === 'text_too_long') {
          sendChatError(
            socket,
            'text_too_long',
            `Message exceeds the ${validation.maxLength}-character limit.`,
            {
              messageId,
              maxLength: validation.maxLength,
              charCount: validation.charCount,
              excessChars: validation.excessChars,
            },
          );
          return;
        }
        if (validation.code === 'too_many_lines') {
          sendChatError(
            socket,
            'too_many_lines',
            `Message exceeds the ${validation.maxLines}-line limit.`,
            {
              messageId,
              maxLines: validation.maxLines,
              lineCount: validation.lineCount,
              excessLines: validation.excessLines,
            },
          );
          return;
        }
        if (!validation.ok) return;
        const line = validation.text;

        const record = getChatRecordById(messageId);
        if (!record || record.deleted) {
          sendChatError(socket, 'edit_expired', 'That message is no longer available to edit.', {
            messageId,
          });
          return;
        }
        if (record.id !== peer.player.id) {
          sendChatError(socket, 'edit_forbidden', 'You can only edit your own messages.', {
            messageId,
          });
          return;
        }
        if (record.scope !== 'dm' && chatPaused && !isRoomHost(peer)) {
          sendChatError(socket, 'chat_paused', 'Room chat is paused by the host.', {
            messageId,
          });
          return;
        }

        const nowMs = Date.now();
        if (nowMs - record.ts > chatEditWindowMs) {
          sendChatError(
            socket,
            'edit_window_expired',
            'Messages can only be edited within 15 minutes of sending.',
            { messageId },
          );
          return;
        }

        const prevPreviewUrl = record.previewUrl ?? null;
        const hadLinkPreview = Boolean(record.linkPreview);
        const nextPreviewUrl = extractFirstExternalUrl(line, { sameOrigins: getSameOrigins() });
        const previewUrlChanged = nextPreviewUrl !== prevPreviewUrl;
        if (previewUrlChanged) {
          record.previewVersion = (record.previewVersion ?? 0) + 1;
          delete record.linkPreview;
          delete record.previewUrl;
          if (record.scope === 'room' && record.entry) {
            delete record.entry.linkPreview;
          }
        }

        record.editedAt = nowMs;
        if (record.scope === 'room' && record.entry) {
          record.entry.text = line;
          record.entry.editedAt = nowMs;
          updatePinnedMessageText(messageId, line);
          updateHistoryReplyQuotes(messageId, { text: line });
        } else {
          record.text = line;
        }

        const payload = {
          type: 'chat_edit',
          messageId,
          id: record.id,
          text: line,
          editedAt: nowMs,
        };
        deliverScopedChatUpdate(record, socket, peer, payload);
        if (previewUrlChanged) {
          if (hadLinkPreview) {
            deliverScopedChatUpdate(record, socket, peer, {
              type: 'chat_link_preview',
              messageId,
              linkPreview: null,
            });
          }
          if (nextPreviewUrl) {
            scheduleChatLinkPreview(messageId, record, socket, peer, line);
          }
        }
      }
      if (message.type === 'chat_delete') {
        const messageId = typeof message.messageId === 'string' ? message.messageId.trim() : '';
        if (!consumeToken(peer.rateLimits.chatDelete)) {
          sendChatError(
            socket,
            'delete_rate_limited',
            'Please wait a moment before deleting more messages.',
            messageId && messageId.length <= CHAT_MESSAGE_ID_MAX ? { messageId } : undefined,
          );
          return;
        }
        if (!messageId || messageId.length > CHAT_MESSAGE_ID_MAX) return;

        const record = getChatRecordById(messageId);
        if (!record || record.deleted) {
          sendChatError(
            socket,
            'delete_expired',
            'That message is no longer available to delete.',
            { messageId },
          );
          return;
        }

        const isAuthor = record.id === peer.player.id;
        const isPinned =
          record.scope === 'room' && pinnedMessages.some((item) => item.messageId === messageId);
        const isRoomHostModerator =
          !isAuthor &&
          record.scope === 'room' &&
          canModerateTargetId(peer, record.id) &&
          (!isPinned || isRoomHost(peer));
        if (!isAuthor && !isRoomHostModerator) {
          sendChatError(
            socket,
            'delete_forbidden',
            'You do not have permission to delete that message.',
            { messageId },
          );
          return;
        }

        record.deleted = true;
        record.deletedByHost = isRoomHostModerator;
        record.previewVersion = (record.previewVersion ?? 0) + 1;
        delete record.linkPreview;
        delete record.previewUrl;
        record.reactions.clear();
        if (record.attachmentAssetId) {
          deleteChatAsset(record.attachmentAssetId);
          delete record.attachmentAssetId;
          delete record.attachmentAlt;
        }
        let wasPinned = false;
        if (record.scope === 'room' && record.entry) {
          record.entry.text = '';
          record.entry.deleted = true;
          record.entry.deletedByHost = isRoomHostModerator;
          delete record.entry.editedAt;
          delete record.entry.attachment;
          delete record.entry.linkPreview;
          updateHistoryReplyQuotes(messageId, { deleted: true });
          wasPinned = removePinnedMessage(messageId);
        } else {
          record.text = '';
        }

        const payload = {
          type: 'chat_delete',
          messageId,
          id: record.id,
          deletedByHost: isRoomHostModerator,
        };
        deliverScopedChatUpdate(record, socket, peer, payload, { skipBlockedInRoom: false });
        if (wasPinned) {
          broadcast({
            type: 'chat_pin',
            action: 'unpin',
            messageId,
            pin: null,
            pinnedMessages: serializePinnedMessages(),
          });
        }
      }
      if (message.type === 'chat_pin') {
        if (!isRoomHost(peer)) {
          sendChatError(socket, 'pin_host_only', 'Only the room host can pin messages.');
          return;
        }
        if (!consumeToken(peer.rateLimits.chatPin)) {
          sendChatError(
            socket,
            'pin_rate_limited',
            'Please wait a moment before updating pinned messages.',
          );
          return;
        }
        const messageId = typeof message.messageId === 'string' ? message.messageId.trim() : '';
        if (!messageId || messageId.length > CHAT_MESSAGE_ID_MAX) return;
        const currentlyPinned = pinnedMessages.some((item) => item.messageId === messageId);
        const wantPinned = typeof message.pinned === 'boolean' ? message.pinned : !currentlyPinned;
        if (!wantPinned) {
          if (!removePinnedMessage(messageId)) return;
          broadcast({
            type: 'chat_pin',
            action: 'unpin',
            messageId,
            pin: null,
            pinnedMessages: serializePinnedMessages(),
          });
          return;
        }
        if (currentlyPinned) return;
        const record = roomChatById.get(messageId);
        if (!record || record.deleted || !record.entry) {
          sendChatError(socket, 'pin_unavailable', 'Only active room messages can be pinned.');
          return;
        }
        if (pinnedMessages.length >= CHAT_PIN_LIMIT) {
          sendChatError(
            socket,
            'pin_limit_reached',
            `You can pin up to ${CHAT_PIN_LIMIT} messages in a room.`,
          );
          return;
        }
        const pinEntry = {
          messageId,
          id: record.id,
          name: record.entry.name,
          color: record.entry.color,
          text: truncateChatSnippet(
            record.entry.text ||
              record.entry.attachment?.alt ||
              (record.entry.attachment?.kind === 'file'
                ? record.entry.attachment.filename || '[File]'
                : record.entry.attachment
                  ? '[Image]'
                  : ''),
            CHAT_SNIPPET_MAX_LENGTH,
          ),
          ts: record.ts,
          pinnedAt: Date.now(),
          pinnedById: peer.player.id,
          pinnedByName: peer.player.name,
        };
        pinnedMessages.unshift(pinEntry);
        broadcast({
          type: 'chat_pin',
          action: 'pin',
          messageId,
          pin: { ...pinEntry },
          pinnedMessages: serializePinnedMessages(),
        });
      }
      if (message.type === 'typing' && typeof message.typing === 'boolean') {
        if (!consumeToken(peer.rateLimits.typing)) return;
        const hasToIds = Array.isArray(message.toIds);
        const hasTarget = message.to !== undefined && message.to !== null && message.to !== '';
        if (hasToIds) {
          const { ids: normalizedIds, tooMany } = normalizeRecipientIds(message.toIds, {
            selfId: peer.player.id,
            max: MAX_GROUP_DM_RECIPIENTS,
          });
          if (tooMany || normalizedIds.length === 0) return;
          if (normalizedIds.length === 1) {
            updateDirectTyping(socket, peer, normalizedIds[0], message.typing);
            return;
          }
          const groupKey = computeGroupDmKey([peer.player.id, ...normalizedIds]);
          const targets = normalizedIds.map((id) => findPeerById(id)).filter(Boolean);
          const availableTargets = targets.filter(
            (item) =>
              item.socket.readyState === WebSocket.OPEN &&
              isPeerAvailableTo(item.peer, peer.player.id),
          );
          if (availableTargets.length === 0) return;
          if (peer.typing && (peer.typingGroupKey !== groupKey || peer.typingTo !== null)) {
            clearPeerTyping(socket, peer);
          }
          peer.typing = message.typing;
          peer.typingTo = null;
          peer.typingToIds = message.typing ? normalizedIds : null;
          peer.typingGroupKey = message.typing ? groupKey : null;
          peer.typingScope = 'room';
          sendTypingUpdate(socket, peer, message.typing, availableTargets, 'room', { groupKey });
          return;
        }
        if (hasTarget) {
          updateDirectTyping(socket, peer, message.to, message.typing);
          return;
        }
        const scope = message.scope === 'nearby' ? 'nearby' : 'room';
        if (
          peer.typing &&
          (peer.typingTo !== null || peer.typingToIds !== null || peer.typingScope !== scope)
        ) {
          clearPeerTyping(socket, peer);
          if (!message.typing) return;
        }
        peer.typing = message.typing;
        peer.typingTo = null;
        peer.typingToIds = null;
        peer.typingGroupKey = null;
        peer.typingScope = message.typing ? scope : 'room';
        sendTypingUpdate(socket, peer, message.typing, null, scope);
      }
      if (message.type === 'emote') {
        if (
          typeof message.emote !== 'string' ||
          (!EMOTES.has(message.emote) && !isValidChatReactionEmoji(message.emote))
        ) {
          return;
        }
        if (message.emote === 'dance') {
          const active = typeof message.active === 'boolean' ? message.active : true;
          if (!active) {
            if (!peer.player.dancing) return;
            peer.player.dancing = false;
            broadcast({ type: 'emote', id: peer.player.id, emote: 'dance', active: false });
            return;
          }
          const now = performance.now();
          if (now - peer.emoteAt < EMOTE_INTERVAL) return;
          peer.emoteAt = now;
          peer.player.dancing = true;
          broadcast({ type: 'emote', id: peer.player.id, emote: 'dance', active: true });
          return;
        }
        const now = performance.now();
        if (now - peer.emoteAt < EMOTE_INTERVAL) return;
        peer.emoteAt = now;
        if (peer.player.dancing && EMOTES.has(message.emote)) {
          peer.player.dancing = false;
        }
        broadcast({ type: 'emote', id: peer.player.id, emote: message.emote });
      }
      if (message.type === 'raise_hand' && typeof message.raised === 'boolean') {
        const nextRaised = message.raised;
        if (peer.player.handRaised !== nextRaised && consumeToken(peer.rateLimits.raiseHand)) {
          peer.player.handRaised = nextRaised;
          peer.player.handRaisedAt = nextRaised ? Date.now() : null;
          broadcast({
            type: 'raise_hand',
            id: peer.player.id,
            raised: peer.player.handRaised,
            handRaisedAt: peer.player.handRaisedAt,
          });
        }
      }
      if (message.type === 'ring') {
        handlePeerAlert(socket, peer, message, ringAlertConfig);
      }
      if (message.type === 'follow_invite') {
        handlePeerAlert(socket, peer, message, followInviteAlertConfig);
      }
      if (message.type === 'follow_invite_response') {
        const fromId = typeof message.fromId === 'string' ? message.fromId.trim() : '';
        const action = message.action;
        if (
          !fromId ||
          fromId === peer.player.id ||
          (action !== 'follow' && action !== 'jump' && action !== 'decline')
        ) {
          return;
        }
        const invitedAt = peer.receivedFollowInvitesAt.get(fromId);
        if (invitedAt === undefined) return;
        peer.receivedFollowInvitesAt.delete(fromId);
        const now = performance.now();
        if (now - invitedAt > followInviteResponseTtlMs) {
          send(
            socket,
            JSON.stringify({
              type: 'follow_invite_response_expired',
              fromId,
              action,
              reason: 'expired',
            }),
          );
          return;
        }
        const sender = findPeerById(fromId);
        if (!sender || sender.socket.readyState !== WebSocket.OPEN) return;
        if (!isPeerAvailableTo(sender.peer, peer.player.id) || peer.blockedIds.has(fromId)) {
          return;
        }
        send(
          sender.socket,
          JSON.stringify({
            type: 'follow_invite_response',
            byId: peer.player.id,
            byName: peer.player.name,
            action,
          }),
        );
      }
      if (message.type === 'gather_all') {
        if (!isRoomModerator(peer)) {
          sendGatherRejected(socket, 'not_host');
          return;
        }
        if (!isPeerInviteAvailable(peer)) {
          sendGatherRejected(socket, 'host_unavailable');
          return;
        }
        const now = performance.now();
        const remaining = gatherAllCooldownMs - (now - lastGatherAllAt);
        if (remaining > 0) {
          sendGatherRejected(socket, 'cooldown', Math.ceil(remaining));
          return;
        }
        lastGatherAllAt = now;
        const meetingSpot = peer.riding ? null : resolveNearbyMeetingSpot(peer.player);
        const spotId = meetingSpot?.id ?? null;
        const invitePayload = {
          type: 'gather_invite',
          hostId: peer.player.id,
          hostName: peer.player.name,
          hostColor: peer.player.color,
          x: peer.player.x,
          north: peer.player.north,
          floor: peer.player.floor,
        };
        if (spotId) invitePayload.spotId = spotId;
        const serializedInvite = JSON.stringify(invitePayload);
        let invitedCount = 0;
        let skippedCount = 0;
        for (const [targetSocket, targetPeer] of players) {
          if (targetSocket === socket || targetPeer.player.id === peer.player.id) continue;
          if (targetSocket.readyState !== WebSocket.OPEN) continue;
          if (
            !isPeerAvailableTo(targetPeer, peer.player.id) ||
            peer.blockedIds.has(targetPeer.player.id)
          ) {
            skippedCount += 1;
            continue;
          }
          send(targetSocket, serializedInvite);
          invitedCount += 1;
        }
        send(
          socket,
          JSON.stringify({
            type: 'gather_sent',
            invitedCount,
            skippedCount,
            cooldownMs: gatherAllCooldownMs,
          }),
        );
      }
      if (message.type === 'status') {
        const hasStatus = Object.hasOwn(message, 'status') && message.status !== undefined;
        const hasAfk = Object.hasOwn(message, 'afk') && message.afk !== undefined;
        const hasStatusText =
          Object.hasOwn(message, 'statusText') && message.statusText !== undefined;
        const hasStatusEmoji =
          Object.hasOwn(message, 'statusEmoji') && message.statusEmoji !== undefined;
        const hasStatusExpiresAt =
          Object.hasOwn(message, 'statusExpiresAt') && message.statusExpiresAt !== undefined;
        if (!hasStatus && !hasAfk && !hasStatusText && !hasStatusEmoji && !hasStatusExpiresAt) {
          return;
        }
        if (hasStatus && !isValidPresenceStatus(message.status)) return;
        if (hasAfk && typeof message.afk !== 'boolean') return;
        if (hasStatusText && typeof message.statusText !== 'string') return;
        if (hasStatusEmoji) {
          if (typeof message.statusEmoji !== 'string') return;
          const trimmedEmoji = message.statusEmoji.trim();
          if (trimmedEmoji !== '' && !isValidCustomStatusEmoji(trimmedEmoji)) return;
        }
        if (
          hasStatusExpiresAt &&
          message.statusExpiresAt !== null &&
          (typeof message.statusExpiresAt !== 'number' || !Number.isFinite(message.statusExpiresAt))
        ) {
          return;
        }
        const nowMs = Date.now();
        const nextStatus = hasStatus ? message.status : peer.player.status;
        const nextAfk = hasAfk ? message.afk : peer.player.afk;
        const nextStatusText = hasStatusText
          ? text(normalizeCustomStatusText(message.statusText), CUSTOM_STATUS_TEXT_MAX)
          : peer.player.statusText;
        const nextStatusEmoji = hasStatusEmoji
          ? normalizeCustomStatusEmoji(message.statusEmoji)
          : peer.player.statusEmoji;
        const rawNextStatusExpiresAt = hasStatusExpiresAt
          ? normalizeStatusExpiresAt(message.statusExpiresAt, {
              now: nowMs,
              maxMs: MAX_STATUS_AUTO_CLEAR_MS,
            })
          : normalizeStatusExpiresAt(peer.player.statusExpiresAt, {
              now: nowMs,
              maxMs: MAX_STATUS_AUTO_CLEAR_MS,
            });
        const nextStatusExpiresAt =
          nextStatus === 'active' && !nextStatusText && !nextStatusEmoji
            ? null
            : rawNextStatusExpiresAt;
        if (
          peer.player.status === nextStatus &&
          peer.player.afk === nextAfk &&
          peer.player.statusText === nextStatusText &&
          peer.player.statusEmoji === nextStatusEmoji &&
          peer.player.statusExpiresAt === nextStatusExpiresAt
        ) {
          return;
        }
        if (!consumeToken(peer.rateLimits.status)) return;
        const becameAfk = !peer.player.afk && nextAfk;
        const becameAway = peer.player.status !== 'away' && nextStatus === 'away';
        peer.player.status = nextStatus;
        peer.player.afk = nextAfk;
        peer.player.statusText = nextStatusText;
        peer.player.statusEmoji = nextStatusEmoji;
        peer.player.statusExpiresAt = nextStatusExpiresAt;
        schedulePeerStatusExpiryTimer(socket, peer);
        broadcast({
          type: 'status',
          id: peer.player.id,
          status: peer.player.status,
          afk: peer.player.afk,
          statusText: peer.player.statusText,
          statusEmoji: peer.player.statusEmoji,
          statusExpiresAt: peer.player.statusExpiresAt,
        });
        if ((becameAfk || becameAway) && (peer.player.mic || peer.player.speaking)) {
          peer.player.mic = false;
          peer.player.speaking = false;
          broadcast({
            type: 'voice',
            id: peer.player.id,
            mic: false,
            speaking: false,
          });
        }
        if (becameAfk) {
          releasePresenterLocksForPeer(peer);
        }
      }
      if (message.type === 'profile') {
        if (
          !message.profile ||
          typeof message.profile !== 'object' ||
          Array.isArray(message.profile)
        ) {
          return;
        }
        const nextProfile = normalizeVisitorProfile(message.profile);
        if (visitorProfilesEqual(peer.player.profile, nextProfile)) {
          return;
        }
        if (!consumeToken(peer.rateLimits.profile)) return;
        peer.player.profile = nextProfile;
        broadcast({
          type: 'profile',
          id: peer.player.id,
          profile: peer.player.profile,
        });
      }
      if (message.type === 'room_settings') {
        if (!isRoomModerator(peer)) return;
        const hasUnlisted =
          Object.hasOwn(message, 'unlisted') && typeof message.unlisted === 'boolean';
        const hasLocked = Object.hasOwn(message, 'locked') && typeof message.locked === 'boolean';
        const hasMicsLocked =
          Object.hasOwn(message, 'micsLocked') && typeof message.micsLocked === 'boolean';
        const hasCamerasLocked =
          Object.hasOwn(message, 'camerasLocked') && typeof message.camerasLocked === 'boolean';
        const hasChatPaused =
          Object.hasOwn(message, 'chatPaused') && typeof message.chatPaused === 'boolean';
        const hasPasscodeUpdate = Object.hasOwn(message, 'passcode');
        const hasTopicUpdate = Object.hasOwn(message, 'topic');
        if (
          !hasUnlisted &&
          !hasLocked &&
          !hasMicsLocked &&
          !hasCamerasLocked &&
          !hasChatPaused &&
          !hasPasscodeUpdate &&
          !hasTopicUpdate
        ) {
          return;
        }
        const touchesOwnerOnlySettings =
          hasUnlisted || hasLocked || hasPasscodeUpdate || hasTopicUpdate;
        if (touchesOwnerOnlySettings && !isRoomHost(peer)) {
          return;
        }
        if (hasPasscodeUpdate && !isValidNullableString(message.passcode, PASSCODE_MAX_LENGTH)) {
          return;
        }
        if (hasTopicUpdate && !isValidNullableString(message.topic, ROOM_TOPIC_MAX_LENGTH)) {
          return;
        }
        const nextPasscode = hasPasscodeUpdate
          ? message.passcode === null
            ? ''
            : sanitizePasscode(message.passcode)
          : '';
        const nextTopic = hasTopicUpdate
          ? message.topic === null
            ? ''
            : text(message.topic, ROOM_TOPIC_MAX_LENGTH)
          : '';
        const settingsUpdate = {
          nextUnlisted: hasUnlisted ? message.unlisted : undefined,
          nextLocked: hasLocked ? message.locked : undefined,
          nextMicsLocked: hasMicsLocked ? message.micsLocked : undefined,
          nextCamerasLocked: hasCamerasLocked ? message.camerasLocked : undefined,
          nextChatPaused: hasChatPaused ? message.chatPaused : undefined,
          nextTopic: hasTopicUpdate ? nextTopic : undefined,
        };
        const needsPasscodeHash = hasPasscodeUpdate && Boolean(nextPasscode);
        if (needsPasscodeHash) {
          if (peer.passcodeUpdateInFlight) {
            sendRoomSettingsRateLimited(socket);
            return;
          }
          if (!consumeToken(peer.rateLimits.roomSettings)) return;
          if (!consumeToken(peer.rateLimits.passcodeUpdate)) {
            sendRoomSettingsRateLimited(socket);
            return;
          }
          peer.passcodeUpdateInFlight = true;
          const expectedHostId = peer.player.id;
          const expectedGeneration = passcodeGeneration;
          void (async () => {
            try {
              const hashed = await hashPasscodeBounded(nextPasscode);
              if (
                closed ||
                disposed ||
                rooms.get(id) !== instance ||
                socket.readyState !== WebSocket.OPEN ||
                players.get(socket) !== peer ||
                hostId !== expectedHostId ||
                passcodeGeneration !== expectedGeneration
              ) {
                return;
              }
              const wasMicsLocked = micsLocked;
              const wasCamerasLocked = camerasLocked;
              const wasLocked = locked;
              applyRoomSettingsFields(settingsUpdate);
              passcodeSalt = hashed.salt;
              passcodeHash = hashed.hash;
              passcodeGeneration += 1;
              clearAllResumeSessions();
              if (!wasMicsLocked && micsLocked) {
                enforceMicsLockedForAudience(socket, peer);
              }
              if (!wasCamerasLocked && camerasLocked) {
                enforceCamerasLockedForAudience(socket, peer);
              }
              if (wasLocked && !locked) {
                admitAllPendingKnocksOnUnlock();
              }
              broadcastRoomSettings();
            } catch (err) {
              if (
                err?.code === 'SCRYPT_RATE_LIMITED' &&
                !closed &&
                !disposed &&
                rooms.get(id) === instance &&
                socket.readyState === WebSocket.OPEN &&
                players.get(socket) === peer
              ) {
                sendRoomSettingsRateLimited(socket);
              }
            } finally {
              peer.passcodeUpdateInFlight = false;
            }
          })();
          return;
        }
        if (!consumeToken(peer.rateLimits.roomSettings)) return;
        const wasMicsLocked = micsLocked;
        const wasCamerasLocked = camerasLocked;
        const wasLocked = locked;
        let changed = applyRoomSettingsFields(settingsUpdate);
        if (hasPasscodeUpdate && (passcodeHash !== null || passcodeSalt !== null)) {
          passcodeSalt = null;
          passcodeHash = null;
          passcodeGeneration += 1;
          clearAllResumeSessions();
          changed = true;
        }
        if (!wasMicsLocked && micsLocked) {
          enforceMicsLockedForAudience(socket, peer);
        }
        if (!wasCamerasLocked && camerasLocked) {
          enforceCamerasLockedForAudience(socket, peer);
        }
        if (wasLocked && !locked) {
          admitAllPendingKnocksOnUnlock();
        }
        if (changed) {
          broadcastRoomSettings();
        }
      }
      if (message.type === 'mute_peer') {
        const target = resolveModerationTarget(peer, message, { enforceHierarchy: true });
        if (!target) return;
        applyHostMute(target.socket, target.peer, peer.player.name);
        sendModerationResult(socket, 'mute_peer', {
          targetId: target.peer.player.id,
          targetName: target.peer.player.name,
        });
      }
      if (message.type === 'mute_all') {
        if (!isRoomModerator(peer)) return;
        if (!consumeToken(peer.rateLimits.hostModeration)) return;
        let mutedCount = 0;
        for (const [targetSocket, targetPeer] of players) {
          if (targetSocket === socket || targetPeer.player.id === peer.player.id) continue;
          if (!canModerateTarget(peer, targetPeer)) continue;
          if (!targetPeer.player.mic && !targetPeer.player.speaking) continue;
          mutedCount += 1;
          applyHostMute(targetSocket, targetPeer, peer.player.name, { all: true });
        }
        sendModerationResult(socket, 'mute_all', { count: mutedCount });
      }
      if (message.type === 'lower_hand') {
        if (!isRoomModerator(peer)) return;
        if (message.all === true) {
          if (!consumeToken(peer.rateLimits.hostModeration)) return;
          let loweredCount = 0;
          for (const [targetSocket, targetPeer] of players) {
            if (targetPeer.player.id !== peer.player.id && !canModerateTarget(peer, targetPeer)) {
              continue;
            }
            if (!targetPeer.player.handRaised) continue;
            loweredCount += 1;
            applyHostLowerHand(socket, targetSocket, targetPeer, peer.player.name, { all: true });
          }
          sendModerationResult(socket, 'lower_all_hands', { count: loweredCount });
          return;
        }
        const target = resolveModerationTarget(peer, message, {
          allowSelf: true,
          enforceHierarchy: true,
        });
        if (!target) return;
        if (!target.peer.player.handRaised) return;
        applyHostLowerHand(socket, target.socket, target.peer, peer.player.name);
        sendModerationResult(socket, 'lower_hand', {
          targetId: target.peer.player.id,
          targetName: target.peer.player.name,
        });
      }
      if (message.type === 'transfer_host') {
        if (!isRoomHost(peer)) {
          sendModerationRejected(socket, 'transfer_host', 'not_host');
          return;
        }
        const rawTargetId = typeof message.targetId === 'string' ? message.targetId.trim() : '';
        if (!isValidPeerId(rawTargetId) || rawTargetId === peer.player.id) {
          sendModerationRejected(socket, 'transfer_host', 'target_not_found');
          return;
        }
        const target = findPeerById(rawTargetId);
        if (!target) {
          sendModerationRejected(socket, 'transfer_host', 'target_not_found');
          return;
        }
        if (peer.blockedIds.has(rawTargetId)) {
          sendModerationRejected(socket, 'transfer_host', 'target_blocked');
          return;
        }
        if (!consumeToken(peer.rateLimits.hostModeration)) {
          sendModerationRejected(socket, 'transfer_host', 'rate_limited');
          return;
        }
        const targetId = target.peer.player.id;
        const targetName = target.peer.player.name;
        dismissPendingKnocksOnSocket(socket, 'host_changed');
        hostId = targetId;
        coHostIds.delete(targetId);
        if (spotlightSpeakerIds.delete(peer.player.id)) {
          peer.hostSpotlight = false;
        }
        if (micsLocked && (peer.player.mic || peer.player.speaking)) {
          applyHostMute(socket, peer, targetName, { all: true, locked: true });
        }
        if (camerasLocked && peer.player.camera) {
          applyHostCameraLock(socket, peer, targetName);
        }
        broadcastRoomSettings({
          hostTransfer: {
            fromId: peer.player.id,
            fromName: peer.player.name,
            toId: targetId,
            toName: targetName,
          },
        });
        forwardPendingKnocksToHost();
        sendModerationResult(socket, 'transfer_host', { targetId, targetName });
      }
      if (message.type === 'set_cohost' && typeof message.enabled === 'boolean') {
        const target = resolveModerationTarget(peer, message, { requirePrimaryHost: true });
        if (!target) return;
        const targetId = target.peer.player.id;
        const targetName = target.peer.player.name;
        const enable = message.enabled;
        if (enable) {
          if (coHostIds.has(targetId)) return;
          if (coHostIds.size >= MAX_COHOSTS) {
            sendModerationResult(socket, 'set_cohost_limit', {
              targetId,
              targetName,
              maxCoHosts: MAX_COHOSTS,
            });
            return;
          }
          coHostIds.add(targetId);
        } else {
          if (!coHostIds.has(targetId)) return;
          coHostIds.delete(targetId);
          if (spotlightSpeakerIds.delete(targetId)) {
            target.peer.hostSpotlight = false;
          }
          if (micsLocked && (target.peer.player.mic || target.peer.player.speaking)) {
            applyHostMute(target.socket, target.peer, peer.player.name, {
              all: true,
              locked: true,
            });
          }
          if (camerasLocked && target.peer.player.camera) {
            applyHostCameraLock(target.socket, target.peer, peer.player.name);
          }
        }
        broadcastRoomSettings();
        send(
          target.socket,
          JSON.stringify({
            type: 'host_moderation',
            action: enable ? 'cohost_granted' : 'cohost_revoked',
            byName: peer.player.name,
          }),
        );
        sendModerationResult(socket, 'set_cohost', {
          targetId,
          targetName,
          enabled: enable,
        });
      }
      if (message.type === 'set_megaphone' && typeof message.enabled === 'boolean') {
        if (!isRoomModerator(peer)) return;
        if (!consumeToken(peer.rateLimits.hostModeration)) return;
        const selfId = peer.player.id;
        const selfName = peer.player.name;
        const enable = message.enabled;
        if (enable) {
          if (spotlightSpeakerIds.has(selfId)) return;
          if (spotlightSpeakerIds.size >= maxSpotlightSpeakers) {
            sendModerationResult(socket, 'set_spotlight_limit', {
              targetId: selfId,
              targetName: selfName,
              maxSpotlightSpeakers,
            });
            return;
          }
          spotlightSpeakerIds.add(selfId);
          peer.hostSpotlight = true;
        } else {
          if (!spotlightSpeakerIds.has(selfId)) return;
          spotlightSpeakerIds.delete(selfId);
          peer.hostSpotlight = false;
        }
        const pausedInPrivateZone = enable && Boolean(peer.privateVoiceZone);
        broadcastRoomSettings();
        sendModerationResult(socket, 'set_megaphone', {
          targetId: selfId,
          targetName: selfName,
          enabled: enable,
          pausedInPrivateZone,
        });
      }
      if (message.type === 'set_spotlight' && typeof message.enabled === 'boolean') {
        const enable = message.enabled;
        const isModeratorActor = isRoomModerator(peer);
        let target = null;
        if (isModeratorActor) {
          target = resolveModerationTarget(peer, message, {
            allowSelf: true,
            enforceHierarchy: true,
          });
        } else {
          const rawTargetId = typeof message.targetId === 'string' ? message.targetId.trim() : '';
          if (
            !enable &&
            rawTargetId === peer.player.id &&
            peer.hostSpotlight &&
            spotlightSpeakerIds.has(peer.player.id) &&
            consumeToken(peer.rateLimits.hostModeration)
          ) {
            target = { socket, peer };
          }
        }
        if (!target) return;
        const targetId = target.peer.player.id;
        const targetName = target.peer.player.name;
        const isSelfTarget = targetId === peer.player.id;
        if (enable) {
          if (spotlightSpeakerIds.has(targetId)) return;
          if (spotlightSpeakerIds.size >= maxSpotlightSpeakers) {
            sendModerationResult(socket, 'set_spotlight_limit', {
              targetId,
              targetName,
              maxSpotlightSpeakers,
            });
            return;
          }
          spotlightSpeakerIds.add(targetId);
          target.peer.hostSpotlight = true;
        } else {
          if (!spotlightSpeakerIds.has(targetId)) return;
          spotlightSpeakerIds.delete(targetId);
          target.peer.hostSpotlight = false;
          if (
            micsLocked &&
            !isRoomModerator(target.peer) &&
            (target.peer.player.mic || target.peer.player.speaking)
          ) {
            if (isSelfTarget) {
              target.peer.player.mic = false;
              target.peer.player.speaking = false;
              broadcast({
                type: 'voice',
                id: targetId,
                mic: false,
                speaking: false,
              });
            } else {
              applyHostMute(target.socket, target.peer, peer.player.name, { locked: true });
            }
          }
        }
        broadcastRoomSettings();
        if (!isSelfTarget) {
          send(
            target.socket,
            JSON.stringify({
              type: 'host_moderation',
              action: enable ? 'spotlight_granted' : 'spotlight_revoked',
              byName: peer.player.name,
            }),
          );
        }
        if (isSelfTarget && !isModeratorActor) {
          sendModerationResult(socket, 'leave_spotlight', {
            targetId,
            targetName,
            enabled: false,
          });
        } else {
          sendModerationResult(socket, isSelfTarget ? 'set_megaphone' : 'set_spotlight', {
            targetId,
            targetName,
            enabled: enable,
            ...(isSelfTarget
              ? { pausedInPrivateZone: enable && Boolean(peer.privateVoiceZone) }
              : null),
          });
        }
      }
      if (message.type === 'knock_decision') {
        if (!isRoomHost(peer)) return;
        const knockId = typeof message.knockId === 'string' ? message.knockId.trim() : '';
        const decision = message.decision;
        if (!knockId || (decision !== 'admit' && decision !== 'deny')) return;
        if (!consumeToken(peer.rateLimits.hostModeration)) return;
        const knock = pendingKnocks.get(knockId);
        if (!knock) return;
        clearTimeout(knock.timer);
        pendingKnocks.delete(knockId);
        knock.onSettled?.();
        if (decision === 'admit') {
          const admitted = admitPendingKnock(knock);
          sendKnockResolvedToSocket(socket, knockId, admitted.ok ? 'admitted' : 'room_full');
          if (admitted.ok) {
            sendModerationResult(socket, 'knock_admit', {
              knockId,
              targetName: knock.name,
            });
          } else {
            sendModerationResult(socket, 'knock_room_full', {
              knockId,
              targetName: knock.name,
            });
          }
        } else {
          const declineReason = sanitizeKnockText(message.reason);
          denyPendingKnock(knock, declineReason);
          sendKnockResolvedToSocket(socket, knockId, 'denied');
          sendModerationResult(socket, 'knock_deny', {
            knockId,
            targetName: knock.name,
          });
        }
      }
      if (message.type === 'kick') {
        const target = resolveModerationTarget(peer, message, { enforceHierarchy: true });
        if (!target) return;
        const targetId = target.peer.player.id;
        const targetName = target.peer.player.name;
        const kickRecord = recordKickCooldown(target.peer.ip, Date.now(), targetName);
        const retryAfterMs = kickRecord ? kickRecord.retryAfterMs : 0;
        remove(target.socket, { explicitLeave: true });
        send(
          target.socket,
          JSON.stringify({
            type: 'error',
            code: 'kicked_by_host',
            message: 'You were removed from this room by the host.',
            retryAfterMs,
          }),
        );
        if (target.socket.readyState === WebSocket.OPEN) {
          target.socket.close(1008, 'Removed by host');
        }
        const resultDetails = { targetId, targetName };
        if (kickRecord) {
          resultDetails.kickId = kickRecord.kickId;
          resultDetails.retryAfterMs = kickRecord.retryAfterMs;
        }
        sendModerationResult(socket, 'kick', resultDetails);
      }
      if (message.type === 'unkick') {
        if (!isRoomModerator(peer)) return;
        if (!consumeToken(peer.rateLimits.hostModeration)) return;
        const kickId = typeof message.kickId === 'string' ? message.kickId.trim() : '';
        if (!kickId || kickId.length > 64) return;
        const cleared = clearKickCooldown(kickId);
        if (!cleared) return;
        sendModerationResult(socket, 'unkick', {
          kickId: cleared.kickId,
          targetName: cleared.targetName,
        });
      }
      if (message.type === 'ban_peer') {
        const target = resolveModerationTarget(peer, message, { enforceHierarchy: true });
        if (!target) return;
        const targetId = target.peer.player.id;
        const targetName = target.peer.player.name;
        const banEntry = recordSessionBan(target.peer.ip, targetName, peer.player.name);
        coHostIds.delete(targetId);
        remove(target.socket, { explicitLeave: true });
        send(
          target.socket,
          JSON.stringify({
            type: 'error',
            code: 'banned_by_host',
            message: 'You were banned from this room for this session.',
          }),
        );
        if (target.socket.readyState === WebSocket.OPEN) {
          target.socket.close(1008, 'Banned by host');
        }
        broadcastRoomSettings();
        sendModerationResult(socket, 'ban_peer', {
          targetId,
          targetName,
          banId: banEntry.banId,
        });
      }
      if (message.type === 'unban_peer') {
        if (!isRoomModerator(peer)) return;
        if (!consumeToken(peer.rateLimits.hostModeration)) return;
        const banId = typeof message.banId === 'string' ? message.banId.trim() : '';
        if (!banId || banId.length > 64) return;
        const cleared = clearSessionBan(banId);
        if (!cleared) return;
        broadcastRoomSettings();
        sendModerationResult(socket, 'unban_peer', {
          banId: cleared.banId,
          targetName: cleared.targetName,
        });
      }
      if (message.type === 'ping') {
        if (typeof message.ts !== 'number' || !Number.isFinite(message.ts)) return;
        if (!consumeToken(peer.rateLimits.ping)) return;
        send(socket, JSON.stringify({ type: 'pong', ts: message.ts }));
      }
    }

    function dispose() {
      disposed = true;
      for (const peer of players.values()) {
        clearPeerStatusExpiryTimer(peer);
        cancelAllPendingWhiteboardSyncs(peer);
      }
      cancelIdleReclaim();
      clearMoveFlushTimer();
      dirtyMoves.clear();
      roomChatById.clear();
      nearbyChatById.clear();
      dmChatById.clear();
      chatAssets.clear();
      chatAssetTotalBytes = 0;
      meetingWhiteboardAssets.clear();
      meetingWhiteboardAssetTotalBytes = 0;
      unlisted = false;
      locked = false;
      micsLocked = false;
      camerasLocked = false;
      chatPaused = false;
      topic = '';
      passcodeSalt = null;
      passcodeHash = null;
      passcodeGeneration += 1;
      hostId = null;
      coHostIds.clear();
      spotlightSpeakerIds.clear();
      bannedEntries.clear();
      bannedIdByIp.clear();
      for (const spot of MEETING_SPOTS) {
        clearPendingZoneKnocks(spot.id, 'room_closed');
        meetingZoneLocks[spot.id] = null;
        clearMeetingDeck(spot.id);
        clearWhiteboardHistoryForSpot(spot.id);
        meetingWhiteboardSyncCache[spot.id] = null;
      }
      kickedByIp.clear();
      expireAllPendingKnocks('room_closed');
      for (const record of admissionTokens.values()) {
        clearTimeout(record.timer);
      }
      admissionTokens.clear();
      knockDenyCooldownByIp.clear();
      kickedById.clear();
      clearAllResumeSessions();
    }

    function getEmptyOrder() {
      return emptyOrder ?? Infinity;
    }

    const instance = {
      id,
      isOverflow,
      players,
      resumeSessions,
      isUnlisted: () => unlisted,
      isLocked: () => locked,
      hasPasscode: () => Boolean(passcodeHash),
      getPasscodeGeneration: () => passcodeGeneration,
      isIpKicked: (ip) => isIpKicked(ip),
      isIpBanned: (ip) => isIpBanned(ip),
      isKnockDenyCoolingDown: (ip) => isKnockDenyCoolingDown(ip),
      getPendingKnockCount: () => pendingKnocks.size,
      addPendingKnock,
      cancelPendingKnock,
      peekAdmissionToken,
      consumeAdmissionToken,
      getKickCooldownRemainingMs: (ip) => getKickCooldownRemainingMs(ip),
      clearKickCooldown: (kickId) => clearKickCooldown(kickId),
      getPublicTopic: () => (locked || passcodeHash ? '' : topic),
      verifyPasscode: (passcode) => {
        if (!passcode || !passcodeSalt || !passcodeHash) return Promise.resolve(false);
        const salt = passcodeSalt;
        const hash = passcodeHash;
        return verifyPasscodeHashBounded(passcode, salt, hash);
      },
      getOccupantPreview,
      peekResumeSession,
      clearResumeSession,
      scheduleIdleReclaim,
      getEmptyOrder,
      join,
      remove,
      relayVoice,
      handleMessage,
      authorizeMeetingDeckUpload,
      uploadMeetingDeck,
      resetMeetingDeckByToken,
      getMeetingDeckAsset,
      getMeetingDeckTotalBytes,
      authorizeMeetingWhiteboardAssetUpload,
      uploadMeetingWhiteboardAsset,
      getMeetingWhiteboardAsset,
      getMeetingWhiteboardAssetTotalBytes,
      getMeetingWhiteboardAssetReclaimStats,
      authorizeChatAssetUpload,
      uploadChatAsset,
      getChatAsset,
      getChatAssetTotalBytes,
      getBinaryAssetTotalBytes,
      purgeBinaryAssets,
      collectGlobalEvictionCandidates,
      dispose,
    };
    rooms.set(id, instance);
    return instance;
  }

  createRoomInstance(DEFAULT_ROOM_ID);

  async function validateExistingCustomRoom(existing, requestedRoomId, joinOptions, isSocketOpen) {
    if (existing.isIpBanned(joinOptions.ip)) {
      return createJoinRejection(
        'banned_by_host',
        'You were banned from this room for this session.',
        1008,
      );
    }
    const initialKickRemainingMs = existing.getKickCooldownRemainingMs(joinOptions.ip);
    if (initialKickRemainingMs > 0) {
      return createJoinRejection(
        'kicked_by_host',
        'You were removed from this room by the host. Try again later.',
        1008,
        { retryAfterMs: initialKickRemainingMs },
      );
    }
    const hasValidResume = Boolean(
      joinOptions.resumeToken &&
        existing.peekResumeSession(joinOptions.resumeToken, joinOptions.ip),
    );
    let admissionRecord = !hasValidResume
      ? existing.peekAdmissionToken(joinOptions.admissionToken, joinOptions.ip)
      : null;
    if (!hasValidResume) {
      if (existing.isLocked() && !admissionRecord) {
        return createJoinRejection('room_locked', 'This room is locked by the host.', 1008);
      }
      if (existing.hasPasscode()) {
        const admissionMatchesPasscode = Boolean(
          admissionRecord &&
            admissionRecord.passcodeGeneration === existing.getPasscodeGeneration(),
        );
        if (!admissionMatchesPasscode) {
          if (!joinOptions.passcode) {
            return createJoinRejection('passcode_required', 'This room requires a passcode.', 1008);
          }
          const expectedPasscodeGeneration = existing.getPasscodeGeneration();
          const verified = await runJoinScrypt(() => existing.verifyPasscode(joinOptions.passcode));
          if (!verified.ok) return verified.rejection;
          const validPasscode = verified.value;
          if (closed || !isSocketOpen()) {
            return { room: null, aborted: true };
          }
          if (rooms.get(requestedRoomId) !== existing) {
            return createJoinRejection(
              'join_rate_limited',
              'Room state changed. Try again shortly.',
              1013,
            );
          }
          if (existing.isIpBanned(joinOptions.ip)) {
            return createJoinRejection(
              'banned_by_host',
              'You were banned from this room for this session.',
              1008,
            );
          }
          const postScryptKickRemainingMs = existing.getKickCooldownRemainingMs(joinOptions.ip);
          if (postScryptKickRemainingMs > 0) {
            return createJoinRejection(
              'kicked_by_host',
              'You were removed from this room by the host. Try again later.',
              1008,
              { retryAfterMs: postScryptKickRemainingMs },
            );
          }
          if (!validPasscode) {
            return createJoinRejection('invalid_passcode', 'Incorrect room passcode.', 1008);
          }
          if (
            existing.getPasscodeGeneration() !== expectedPasscodeGeneration &&
            existing.hasPasscode()
          ) {
            return createJoinRejection('invalid_passcode', 'Incorrect room passcode.', 1008);
          }
          admissionRecord = existing.peekAdmissionToken(joinOptions.admissionToken, joinOptions.ip);
          if (existing.isLocked() && !admissionRecord) {
            return createJoinRejection('room_locked', 'This room is locked by the host.', 1008);
          }
        }
      }
    }
    if (existing.players.size >= ROOM_CAPACITY) {
      return createJoinRejection('room_full', 'This room is full. Try again shortly.');
    }
    if (admissionRecord) {
      existing.consumeAdmissionToken(joinOptions.admissionToken);
    }
    return { room: existing };
  }

  async function resolveTargetRoom(requestedRoomId, joinOptions = {}, isSocketOpen = () => true) {
    if (isAutoOverflowRoom(requestedRoomId)) {
      const requested = rooms.get(requestedRoomId);
      if (requested) {
        if (requested.players.size < ROOM_CAPACITY) return { room: requested };
      } else if (rooms.size < maxRooms || reclaimOldestEmptyRoom()) {
        return { room: createRoomInstance(requestedRoomId) };
      }
      // Requested main/overflow room is full (or unavailable): pick next open main-N room.
      const maxSearch = maxRooms + 16;
      let firstMissingId = null;
      for (let n = 2; n <= maxSearch; n++) {
        const candidateId = `${DEFAULT_ROOM_ID}-${n}`;
        const existing = rooms.get(candidateId);
        if (existing) {
          if (existing.players.size < ROOM_CAPACITY) return { room: existing };
          continue;
        }
        if (rooms.size < maxRooms) {
          return { room: createRoomInstance(candidateId) };
        }
        if (!firstMissingId) firstMissingId = candidateId;
      }
      if (firstMissingId && reclaimOldestEmptyRoom()) {
        return { room: createRoomInstance(firstMissingId) };
      }
      return createJoinRejection('district_full', 'The district is full. Try again shortly.');
    }

    let existing = rooms.get(requestedRoomId);
    if (disposeRoomIfEmpty(existing)) {
      existing = undefined;
    }
    if (existing) {
      return validateExistingCustomRoom(existing, requestedRoomId, joinOptions, isSocketOpen);
    }
    if (rooms.size >= maxRooms && !hasReclaimableEmptyRoom()) {
      return createJoinRejection('district_full', 'The district is full. Try again shortly.');
    }
    let hashedPasscode = null;
    if (joinOptions.passcode) {
      const hashed = await runJoinScrypt(() => hashPasscodeBounded(joinOptions.passcode));
      if (!hashed.ok) return hashed.rejection;
      hashedPasscode = hashed.value;
      if (closed || !isSocketOpen()) {
        return { room: null, aborted: true };
      }
      // Re-check room existence after awaiting async scrypt in case a concurrent join created it.
      let racedRoom = rooms.get(requestedRoomId);
      if (disposeRoomIfEmpty(racedRoom)) {
        racedRoom = undefined;
      }
      if (racedRoom) {
        return validateExistingCustomRoom(racedRoom, requestedRoomId, joinOptions, isSocketOpen);
      }
    }
    if (rooms.size >= maxRooms && !reclaimOldestEmptyRoom()) {
      return createJoinRejection('district_full', 'The district is full. Try again shortly.');
    }
    return {
      room: createRoomInstance(requestedRoomId, {
        unlisted: Boolean(joinOptions.unlisted),
        topic: joinOptions.topic,
        passcodeSalt: hashedPasscode?.salt ?? null,
        passcodeHash: hashedPasscode?.hash ?? null,
      }),
      created: true,
    };
  }

  function compareRoomIds(a, b) {
    if (a.id === DEFAULT_ROOM_ID) return -1;
    if (b.id === DEFAULT_ROOM_ID) return 1;
    if (a.isOverflow && b.isOverflow) {
      return Number(a.id.slice(5)) - Number(b.id.slice(5));
    }
    if (a.isOverflow) return -1;
    if (b.isOverflow) return 1;
    return a.id.localeCompare(b.id);
  }

  function getRoomsSummary() {
    const list = [...rooms.values()]
      .filter((r) => !r.isUnlisted())
      .sort(compareRoomIds)
      .map((r) => {
        const publicTopic = r.getPublicTopic();
        return {
          id: r.id,
          players: r.players.size,
          capacity: ROOM_CAPACITY,
          isOverflow: r.isOverflow,
          occupantPreview: r.getOccupantPreview(),
          locked: r.isLocked(),
          hasPasscode: r.hasPasscode(),
          ...(publicTopic ? { topic: publicTopic } : {}),
        };
      });
    const totalPlayers = list.reduce((sum, r) => sum + r.players, 0);
    return {
      rooms: list,
      totalPlayers,
      capacityPerRoom: ROOM_CAPACITY,
      maxRooms,
    };
  }

  wss.on('connection', (socket, ip = 'unknown', requestedRoomId = DEFAULT_ROOM_ID) => {
    increment(connectionsByIp, ip);
    let released = false;
    let joinInFlight = false;
    let knockInFlight = false;
    let activeKnock = null;
    function release() {
      if (released) return;
      released = true;
      clearPreJoinTimer(socket);
      if (activeKnock) {
        const { room: knockRoom, knockId } = activeKnock;
        activeKnock = null;
        knockRoom.cancelPendingKnock(knockId, 'cancelled');
      }
      decrement(connectionsByIp, ip);
      const activeRoom = socketToRoom.get(socket);
      if (activeRoom) activeRoom.remove(socket);
    }

    armPreJoinTimer(socket);

    socket.on('pong', () => missedPongs.set(socket, 0));
    socket.on('error', () => socket.terminate());
    socket.on('close', release);
    socket.on('message', (data, binary) => {
      if (socket.readyState !== WebSocket.OPEN) return;
      const activeRoom = socketToRoom.get(socket);
      const peer = activeRoom?.players.get(socket);
      if (binary) {
        if (activeRoom && peer) activeRoom.relayVoice(socket, peer, data);
        return;
      }
      const byteLength = Buffer.isBuffer(data) ? data.length : Buffer.byteLength(data);
      if (byteLength > MEETING_SCREEN_WS_NON_SIGNAL_MAX_BYTES && !peer) {
        socket.close(1009, 'Message too big');
        return;
      }
      let message;
      try {
        message = JSON.parse(data);
      } catch {
        return;
      }
      if (!message || typeof message !== 'object') return;
      if (
        byteLength > MEETING_SCREEN_WS_NON_SIGNAL_MAX_BYTES &&
        message.type !== 'meeting_screen_signal' &&
        !isWebcamSignalType(message.type)
      ) {
        return;
      }
      if (!peer) {
        if (message.type === 'knock_cancel') {
          if (activeKnock) {
            const { room: knockRoom, knockId } = activeKnock;
            activeKnock = null;
            knockRoom.cancelPendingKnock(knockId, 'cancelled');
            send(socket, JSON.stringify({ type: 'knock_cancelled', knockId }));
          }
          if (socket.readyState === WebSocket.OPEN) {
            socket.close(1000, 'Knock cancelled');
          }
          return;
        }
        if (message.type === 'knock') {
          if (joinInFlight || knockInFlight || activeKnock) return;
          const name = text(message.name, 24);
          if (!name) {
            rejectJoin(socket, 1008, 'invalid_name', 'Enter a name from 1 to 24 characters.');
            return;
          }
          if ((playersByIp.get(ip) ?? 0) >= maxPlayersPerIp) {
            rejectJoin(
              socket,
              1013,
              'ip_connection_limit',
              'Too many visitors are already connected from your network.',
            );
            return;
          }
          if (!knockRateLimiter.consume(ip)) {
            rejectJoin(
              socket,
              1013,
              'knock_rate_limited',
              'Too many knock requests from your network. Try again shortly.',
            );
            return;
          }
          if (isAutoOverflowRoom(requestedRoomId)) {
            rejectJoin(
              socket,
              1008,
              'room_not_locked',
              'This room is open. You can join directly.',
            );
            return;
          }
          const rejectRoomNotFound = () => {
            rejectJoin(socket, 1008, 'room_not_found', 'This room is no longer available.');
          };
          const passcode = sanitizePasscode(message.passcode);
          const knockNote = sanitizeKnockText(message.note);
          const rejectRoomNotFoundTimingSafe = () => {
            if (!passcode) {
              rejectRoomNotFound();
              return;
            }
            knockInFlight = true;
            void (async () => {
              try {
                await runJoinScrypt(() =>
                  verifyPasscodeHashBounded(passcode, dummyKnockSalt, dummyKnockHash),
                );
                if (closed || released || socket.readyState !== WebSocket.OPEN) return;
                rejectRoomNotFound();
              } catch {
                if (!closed && !released && socket.readyState === WebSocket.OPEN) {
                  rejectRoomNotFound();
                }
              } finally {
                knockInFlight = false;
              }
            })();
          };
          let existing = rooms.get(requestedRoomId);
          if (disposeRoomIfEmpty(existing)) {
            existing = undefined;
          }
          if (!existing || existing.players.size === 0) {
            rejectRoomNotFoundTimingSafe();
            return;
          }
          const isUnlistedRoom = existing.isUnlisted();
          if (isUnlistedRoom) {
            if (!existing.isLocked() || !existing.hasPasscode() || !passcode) {
              rejectRoomNotFoundTimingSafe();
              return;
            }
          } else {
            if (rejectIfKnockRoomIneligible(socket, requestedRoomId, existing, ip)) {
              return;
            }
            if (existing.getPendingKnockCount() >= maxPendingKnocksPerRoom) {
              rejectJoin(
                socket,
                1013,
                'knock_queue_full',
                'Too many visitors are waiting to enter. Try again shortly.',
              );
              return;
            }
          }
          const finalizeKnock = (
            targetRoom,
            verifiedPasscodeGeneration,
            passcodeVerified = false,
          ) => {
            if (closed || released || socket.readyState !== WebSocket.OPEN) return;
            if (socketToRoom.has(socket) || activeKnock) return;
            if (
              rejectIfKnockRoomIneligible(socket, requestedRoomId, targetRoom, ip, {
                allowUnlisted: passcodeVerified,
              })
            ) {
              return;
            }
            const added = targetRoom.addPendingKnock(
              socket,
              name,
              ip,
              verifiedPasscodeGeneration,
              () => {
                if (activeKnock?.room === targetRoom) activeKnock = null;
              },
              knockNote,
            );
            if (!added.ok) {
              rejectJoin(
                socket,
                1013,
                'knock_queue_full',
                'Too many visitors are waiting to enter. Try again shortly.',
              );
              return;
            }
            activeKnock = { room: targetRoom, knockId: added.knockId };
          };
          if (existing.hasPasscode()) {
            if (!passcode) {
              rejectJoin(socket, 1008, 'passcode_required', 'This room requires a passcode.');
              return;
            }
            const expectedPasscodeGeneration = existing.getPasscodeGeneration();
            knockInFlight = true;
            void (async () => {
              try {
                const verified = await runJoinScrypt(() => existing.verifyPasscode(passcode));
                if (closed || released || socket.readyState !== WebSocket.OPEN) return;
                if (!verified.ok) {
                  if (isUnlistedRoom || existing.isUnlisted()) {
                    rejectRoomNotFound();
                    return;
                  }
                  rejectJoin(
                    socket,
                    verified.rejection.closeCode ?? 1013,
                    verified.rejection.errorCode,
                    verified.rejection.error,
                  );
                  return;
                }
                if (rooms.get(requestedRoomId) !== existing) {
                  if (isUnlistedRoom || existing.isUnlisted()) {
                    rejectRoomNotFound();
                    return;
                  }
                  rejectJoin(
                    socket,
                    1013,
                    'join_rate_limited',
                    'Room state changed. Try again shortly.',
                  );
                  return;
                }
                if (!verified.value) {
                  if (isUnlistedRoom || existing.isUnlisted()) {
                    rejectRoomNotFound();
                    return;
                  }
                  rejectJoin(socket, 1008, 'invalid_passcode', 'Incorrect room passcode.');
                  return;
                }
                if (
                  existing.getPasscodeGeneration() !== expectedPasscodeGeneration &&
                  existing.hasPasscode()
                ) {
                  if (isUnlistedRoom || existing.isUnlisted()) {
                    rejectRoomNotFound();
                    return;
                  }
                  rejectJoin(socket, 1008, 'invalid_passcode', 'Incorrect room passcode.');
                  return;
                }
                finalizeKnock(existing, expectedPasscodeGeneration, true);
              } catch {
                if (!closed && !released && socket.readyState === WebSocket.OPEN) {
                  rejectJoin(socket, 1011, 'server_error', 'Unable to knock right now.');
                }
              } finally {
                knockInFlight = false;
              }
            })();
            return;
          }
          finalizeKnock(existing, existing.getPasscodeGeneration(), false);
          return;
        }
        if (message.type === 'join') {
          if (joinInFlight || knockInFlight) return;
          if (activeKnock) {
            const { room: knockRoom, knockId } = activeKnock;
            activeKnock = null;
            knockRoom.cancelPendingKnock(knockId, 'cancelled');
          }
          const name = text(message.name, 24);
          if (!name) {
            rejectJoin(socket, 1008, 'invalid_name', 'Enter a name from 1 to 24 characters.');
            return;
          }
          if ((playersByIp.get(ip) ?? 0) >= maxPlayersPerIp) {
            rejectJoin(
              socket,
              1013,
              'ip_connection_limit',
              'Too many visitors are already connected from your network.',
            );
            return;
          }
          if (!joinRateLimiter.consume(ip)) {
            rejectJoin(
              socket,
              1013,
              'join_rate_limited',
              'Too many join attempts from your network. Try again shortly.',
            );
            return;
          }
          const token = typeof message.resumeToken === 'string' ? message.resumeToken.trim() : '';
          const admissionToken =
            typeof message.admissionToken === 'string' ? message.admissionToken.trim() : '';
          const unlisted = message.unlisted === true;
          const passcode = sanitizePasscode(message.passcode);
          const topic = text(message.topic, ROOM_TOPIC_MAX_LENGTH);
          const invite = sanitizeInvitePayload(message.invite);
          const profile = normalizeVisitorProfile(message.profile);
          const homeSpotId =
            typeof message.homeSpotId === 'string' && message.homeSpotId.trim()
              ? message.homeSpotId.trim()
              : null;
          joinInFlight = true;
          void (async () => {
            try {
              const result = await resolveTargetRoom(
                requestedRoomId,
                { unlisted, passcode, topic, resumeToken: token, admissionToken, ip },
                () => !released && socket.readyState === WebSocket.OPEN,
              );
              const {
                room: targetRoom,
                closeCode,
                errorCode,
                error,
                retryAfterMs,
                aborted,
                created,
              } = result;
              if (closed || aborted || released || socket.readyState !== WebSocket.OPEN) {
                if (created) disposeRoomIfEmpty(targetRoom);
                return;
              }
              if (socketToRoom.has(socket)) return;
              if (!targetRoom) {
                rejectJoin(
                  socket,
                  closeCode ?? 1013,
                  errorCode,
                  error,
                  retryAfterMs !== undefined ? { retryAfterMs } : null,
                );
                return;
              }
              if ((playersByIp.get(ip) ?? 0) >= maxPlayersPerIp) {
                if (created) disposeRoomIfEmpty(targetRoom);
                rejectJoin(
                  socket,
                  1013,
                  'ip_connection_limit',
                  'Too many visitors are already connected from your network.',
                );
                return;
              }
              if (rooms.get(targetRoom.id) !== targetRoom) {
                rejectJoin(
                  socket,
                  1013,
                  'join_rate_limited',
                  'Room state changed. Try again shortly.',
                );
                return;
              }
              targetRoom.join(socket, name, ip, token, invite, profile, homeSpotId);
            } catch {
              if (!closed && !released && socket.readyState === WebSocket.OPEN) {
                rejectJoin(socket, 1011, 'server_error', 'Unable to join right now.');
              }
            } finally {
              joinInFlight = false;
            }
          })();
        }
        return;
      }
      activeRoom.handleMessage(socket, peer, message);
    });
  });

  const heartbeat = setInterval(() => {
    joinRateLimiter.prune();
    knockRateLimiter.prune();
    for (const socket of wss.clients) {
      if (socket.readyState !== WebSocket.OPEN) continue;
      const missed = missedPongs.get(socket) ?? 0;
      if (missed >= MAX_MISSED_PONGS) {
        socket.terminate();
        continue;
      }
      missedPongs.set(socket, missed + 1);
      socket.ping();
    }
  }, heartbeatIntervalMs).unref();

  http.on('upgrade', (req, socket, head) => {
    const { host, origin } = req.headers;
    const proxied = publicOrigin && host === publicOrigin.host && origin === publicOrigin.origin;
    const direct = origin === `http://${host}` && listenerAuthorities(socket).includes(host);
    let parsedUrl;
    try {
      parsedUrl = new URL(req.url ?? '', 'http://localhost');
    } catch {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      return;
    }
    if (parsedUrl.pathname !== '/room' || (!proxied && !direct)) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    const hasRoomParam = parsedUrl.searchParams.has('room');
    const requestedRoomId = hasRoomParam
      ? (parsedUrl.searchParams.get('room') ?? '')
      : DEFAULT_ROOM_ID;
    if (hasRoomParam && !isValidRoomId(requestedRoomId)) {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      return;
    }
    if (wss.clients.size >= maxConnections) {
      socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      return;
    }
    const ip = resolveClientIp(req, proxied, forwardedIpHeader);
    if ((connectionsByIp.get(ip) ?? 0) >= maxConnectionsPerIp) {
      socket.end('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n');
      return;
    }
    if (typeof origin === 'string' && origin) {
      knownSameOrigins.add(origin.toLowerCase());
    }
    wss.handleUpgrade(req, socket, head, (connection) =>
      wss.emit('connection', connection, ip, requestedRoomId),
    );
  });

  function close() {
    closed = true;
    clearInterval(heartbeat);
    joinRateLimiter.clear();
    knockRateLimiter.clear();
    for (const timer of preJoinTimers.values()) clearTimeout(timer);
    preJoinTimers.clear();
    for (const roomInstance of rooms.values()) roomInstance.dispose();
    rooms.clear();
    globalResumeSessions.clear();
    socketToRoom.clear();
    if (ownedLinkPreviewService) {
      linkPreviewService.close?.();
    }
    const jsonValidatorClose = ownedJsonValidator
      ? Promise.resolve(jsonValidator.close?.())
      : Promise.resolve();
    for (const socket of wss.clients) socket.terminate();
    wss.close();
    return jsonValidatorClose;
  }

  function resolveMeetingDeckRoom(roomId) {
    if (typeof roomId !== 'string' || !isValidRoomId(roomId)) {
      return { ok: false, response: { status: 400, error: 'invalid_room' } };
    }
    const room = rooms.get(roomId);
    if (!room) return { ok: false, response: { status: 401, error: 'unauthorized' } };
    return { ok: true, room };
  }

  function authorizeMeetingDeckUpload({ roomId, spotId, sessionToken }) {
    if (typeof sessionToken !== 'string' || !sessionToken.trim()) {
      return { status: 401, error: 'unauthorized' };
    }
    const resolved = resolveMeetingDeckRoom(roomId);
    if (!resolved.ok) return resolved.response;
    return resolved.room.authorizeMeetingDeckUpload(spotId, sessionToken);
  }

  function uploadMeetingDeck({ roomId, spotId, sessionToken, body, preAuthorized = false }) {
    if (typeof sessionToken !== 'string' || !sessionToken.trim()) {
      return { status: 401, error: 'unauthorized' };
    }
    const resolved = resolveMeetingDeckRoom(roomId);
    if (!resolved.ok) return resolved.response;
    return resolved.room.uploadMeetingDeck(spotId, sessionToken, body, {
      consumeRateLimit: !preAuthorized,
    });
  }

  function resetMeetingDeck({ roomId, spotId, sessionToken }) {
    if (typeof sessionToken !== 'string' || !sessionToken.trim()) {
      return { status: 401, error: 'unauthorized' };
    }
    const resolved = resolveMeetingDeckRoom(roomId);
    if (!resolved.ok) return resolved.response;
    return resolved.room.resetMeetingDeckByToken(spotId, sessionToken);
  }

  function getMeetingDeckAsset({ roomId, spotId, deckId, assetId, sessionToken }) {
    const resolved = resolveMeetingDeckRoom(roomId);
    if (!resolved.ok) return resolved.response;
    return resolved.room.getMeetingDeckAsset(spotId, deckId, assetId, sessionToken);
  }

  function getMeetingDeckMemoryBytes() {
    let total = 0;
    for (const roomInstance of rooms.values()) {
      total += roomInstance.getMeetingDeckTotalBytes();
    }
    return total;
  }

  function authorizeMeetingWhiteboardAssetUpload({ roomId, spotId, sessionToken }) {
    if (typeof sessionToken !== 'string' || !sessionToken.trim()) {
      return { status: 401, error: 'unauthorized' };
    }
    const resolved = resolveMeetingDeckRoom(roomId);
    if (!resolved.ok) return resolved.response;
    return resolved.room.authorizeMeetingWhiteboardAssetUpload(spotId, sessionToken);
  }

  function uploadMeetingWhiteboardAsset({
    roomId,
    spotId,
    sessionToken,
    body,
    preAuthorized = false,
  }) {
    if (typeof sessionToken !== 'string' || !sessionToken.trim()) {
      return { status: 401, error: 'unauthorized' };
    }
    const resolved = resolveMeetingDeckRoom(roomId);
    if (!resolved.ok) return resolved.response;
    return resolved.room.uploadMeetingWhiteboardAsset(spotId, sessionToken, body, {
      consumeRateLimit: !preAuthorized,
    });
  }

  function getMeetingWhiteboardAsset({ roomId, spotId, assetId, sessionToken }) {
    const resolved = resolveMeetingDeckRoom(roomId);
    if (!resolved.ok) return resolved.response;
    return resolved.room.getMeetingWhiteboardAsset(spotId, assetId, sessionToken);
  }

  function getMeetingWhiteboardAssetMemoryBytes() {
    let total = 0;
    for (const roomInstance of rooms.values()) {
      total += roomInstance.getMeetingWhiteboardAssetTotalBytes();
    }
    return total;
  }

  function getMeetingWhiteboardAssetReclaimStats() {
    let scanCount = 0;
    let reclaimCallCount = 0;
    for (const roomInstance of rooms.values()) {
      const stats = roomInstance.getMeetingWhiteboardAssetReclaimStats();
      scanCount += stats.scanCount;
      reclaimCallCount += stats.reclaimCallCount;
    }
    return { scanCount, reclaimCallCount };
  }

  function authorizeChatAssetUpload({ roomId, sessionToken }) {
    if (typeof sessionToken !== 'string' || !sessionToken.trim()) {
      return { status: 401, error: 'unauthorized' };
    }
    const resolved = resolveMeetingDeckRoom(roomId);
    if (!resolved.ok) return resolved.response;
    return resolved.room.authorizeChatAssetUpload(sessionToken);
  }

  async function uploadChatAsset({ roomId, sessionToken, body }) {
    const resolved = resolveMeetingDeckRoom(roomId);
    if (!resolved.ok) return resolved.response;
    return resolved.room.uploadChatAsset(sessionToken, body);
  }

  function getChatAsset({ roomId, assetId, sessionToken }) {
    const resolved = resolveMeetingDeckRoom(roomId);
    if (!resolved.ok) return resolved.response;
    return resolved.room.getChatAsset(assetId, sessionToken);
  }

  function getChatAssetMemoryBytes() {
    let total = 0;
    for (const roomInstance of rooms.values()) {
      total += roomInstance.getChatAssetTotalBytes();
    }
    return total;
  }

  return {
    close,
    getRoomsSummary,
    authorizeMeetingDeckUpload,
    uploadMeetingDeck,
    resetMeetingDeck,
    getMeetingDeckAsset,
    getMeetingDeckMemoryBytes,
    authorizeMeetingWhiteboardAssetUpload,
    uploadMeetingWhiteboardAsset,
    getMeetingWhiteboardAsset,
    getMeetingWhiteboardAssetMemoryBytes,
    getMeetingWhiteboardAssetReclaimStats,
    authorizeChatAssetUpload,
    uploadChatAsset,
    getChatAsset,
    getChatAssetMemoryBytes,
    getBinaryAssetMemoryBytes,
  };
}
