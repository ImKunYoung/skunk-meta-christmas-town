import {
  isStatusExpired,
  normalizeCustomStatusEmoji,
  normalizeCustomStatusText,
  normalizePresenceStatus,
  normalizeStatusExpiresAt,
} from '../shared/presence.js';
import { SAVED_ROOM_STORAGE_KEYS } from './saved-rooms.js';

export {
  loadSavedRooms,
  MAX_FAVORITE_ROOMS,
  MAX_RECENT_ROOMS,
  parseSavedRoomList,
  recordRecentRoom,
  recordRecentRoomVisit,
  removeSavedRoom,
  removeSavedRoomFromStorage,
  saveSavedRooms,
  toggleFavoriteRoom,
  toggleFavoriteRoomInStorage,
} from './saved-rooms.js';

export const SESSION_PREFERENCE_STORAGE_KEYS = {
  quietMode: 'coco.quietMode',
  status: 'coco.presenceStatus',
  statusText: 'coco.presenceStatusText',
  statusEmoji: 'coco.presenceStatusEmoji',
  statusExpiresAt: 'coco.presenceStatusExpiresAt',
  touchMode: 'coco.touchMode',
  recentRooms: SAVED_ROOM_STORAGE_KEYS.recentRooms,
  favoriteRooms: SAVED_ROOM_STORAGE_KEYS.favoriteRooms,
};

export const DEFAULT_QUIET_MODE = false;
export const DEFAULT_PRESENCE_STATUS = 'active';
export const DEFAULT_STATUS_TEXT = '';
export const DEFAULT_STATUS_EMOJI = '';
export const DEFAULT_STATUS_EXPIRES_AT = null;
export const DEFAULT_TOUCH_MODE = 'joystick';

export function parseSavedQuietMode(raw) {
  return raw === 'true' || raw === true;
}

export function parseSavedPresenceStatus(raw) {
  return normalizePresenceStatus(raw);
}

export function parseSavedStatusText(raw) {
  return normalizeCustomStatusText(raw);
}

export function parseSavedStatusEmoji(raw) {
  return normalizeCustomStatusEmoji(raw);
}

function parseRawStatusExpiresAt(raw) {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : null;
  }
  return null;
}

export function parseSavedStatusExpiresAt(raw, { now = Date.now() } = {}) {
  const parsed = parseRawStatusExpiresAt(raw);
  if (parsed === null) return DEFAULT_STATUS_EXPIRES_AT;
  return normalizeStatusExpiresAt(parsed, { now });
}

export function parseSavedTouchMode(raw) {
  return raw === 'pad' ? 'pad' : DEFAULT_TOUCH_MODE;
}

function defaultSessionPreferences() {
  return {
    quietMode: DEFAULT_QUIET_MODE,
    status: DEFAULT_PRESENCE_STATUS,
    statusText: DEFAULT_STATUS_TEXT,
    statusEmoji: DEFAULT_STATUS_EMOJI,
    statusExpiresAt: DEFAULT_STATUS_EXPIRES_AT,
    touchMode: DEFAULT_TOUCH_MODE,
  };
}

export function loadSessionPreferences(storage, { now = Date.now() } = {}) {
  let rawQuietMode = null;
  let rawStatus = null;
  let rawStatusText = null;
  let rawStatusEmoji = null;
  let rawStatusExpiresAt = null;
  let rawTouchMode = null;
  try {
    rawQuietMode = storage?.getItem?.(SESSION_PREFERENCE_STORAGE_KEYS.quietMode) ?? null;
    rawStatus = storage?.getItem?.(SESSION_PREFERENCE_STORAGE_KEYS.status) ?? null;
    rawStatusText = storage?.getItem?.(SESSION_PREFERENCE_STORAGE_KEYS.statusText) ?? null;
    rawStatusEmoji = storage?.getItem?.(SESSION_PREFERENCE_STORAGE_KEYS.statusEmoji) ?? null;
    rawStatusExpiresAt =
      storage?.getItem?.(SESSION_PREFERENCE_STORAGE_KEYS.statusExpiresAt) ?? null;
    rawTouchMode = storage?.getItem?.(SESSION_PREFERENCE_STORAGE_KEYS.touchMode) ?? null;
  } catch {
    return defaultSessionPreferences();
  }
  const parsedExpiry = parseRawStatusExpiresAt(rawStatusExpiresAt);
  const expired = parsedExpiry !== null && isStatusExpired(parsedExpiry, { now });
  if (expired) {
    return {
      quietMode: parseSavedQuietMode(rawQuietMode),
      status: DEFAULT_PRESENCE_STATUS,
      statusText: DEFAULT_STATUS_TEXT,
      statusEmoji: DEFAULT_STATUS_EMOJI,
      statusExpiresAt: DEFAULT_STATUS_EXPIRES_AT,
      touchMode: parseSavedTouchMode(rawTouchMode),
    };
  }
  const status = parseSavedPresenceStatus(rawStatus);
  const statusText = parseSavedStatusText(rawStatusText);
  const statusEmoji = parseSavedStatusEmoji(rawStatusEmoji);
  const statusExpiresAt =
    status === DEFAULT_PRESENCE_STATUS && !statusText && !statusEmoji
      ? DEFAULT_STATUS_EXPIRES_AT
      : parsedExpiry !== null
        ? normalizeStatusExpiresAt(parsedExpiry, { now })
        : DEFAULT_STATUS_EXPIRES_AT;
  return {
    quietMode: parseSavedQuietMode(rawQuietMode),
    status,
    statusText,
    statusEmoji,
    statusExpiresAt,
    touchMode: parseSavedTouchMode(rawTouchMode),
  };
}

export function saveSessionPreferences(
  storage,
  { quietMode, status, statusText, statusEmoji, statusExpiresAt, touchMode } = {},
  { now = Date.now() } = {},
) {
  try {
    if (quietMode !== undefined) {
      storage?.setItem?.(SESSION_PREFERENCE_STORAGE_KEYS.quietMode, String(Boolean(quietMode)));
    }
    if (status !== undefined) {
      storage?.setItem?.(SESSION_PREFERENCE_STORAGE_KEYS.status, normalizePresenceStatus(status));
    }
    if (statusText !== undefined) {
      storage?.setItem?.(
        SESSION_PREFERENCE_STORAGE_KEYS.statusText,
        normalizeCustomStatusText(statusText),
      );
    }
    if (statusEmoji !== undefined) {
      storage?.setItem?.(
        SESSION_PREFERENCE_STORAGE_KEYS.statusEmoji,
        normalizeCustomStatusEmoji(statusEmoji),
      );
    }
    if (statusExpiresAt !== undefined) {
      const normalized = normalizeStatusExpiresAt(statusExpiresAt, { now });
      if (normalized === null) {
        if (typeof storage?.removeItem === 'function') {
          storage.removeItem(SESSION_PREFERENCE_STORAGE_KEYS.statusExpiresAt);
        } else {
          storage?.setItem?.(SESSION_PREFERENCE_STORAGE_KEYS.statusExpiresAt, '');
        }
      } else {
        storage?.setItem?.(SESSION_PREFERENCE_STORAGE_KEYS.statusExpiresAt, String(normalized));
      }
    }
    if (touchMode !== undefined) {
      storage?.setItem?.(SESSION_PREFERENCE_STORAGE_KEYS.touchMode, parseSavedTouchMode(touchMode));
    }
  } catch {
    // Ignore unavailable or quota-limited storage.
  }
}
