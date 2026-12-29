import {
  normalizeCustomStatusEmoji,
  normalizeCustomStatusText,
  normalizePresenceStatus,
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
  touchMode: 'coco.touchMode',
  recentRooms: SAVED_ROOM_STORAGE_KEYS.recentRooms,
  favoriteRooms: SAVED_ROOM_STORAGE_KEYS.favoriteRooms,
};

export const DEFAULT_QUIET_MODE = false;
export const DEFAULT_PRESENCE_STATUS = 'active';
export const DEFAULT_STATUS_TEXT = '';
export const DEFAULT_STATUS_EMOJI = '';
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

export function parseSavedTouchMode(raw) {
  return raw === 'pad' ? 'pad' : DEFAULT_TOUCH_MODE;
}

function defaultSessionPreferences() {
  return {
    quietMode: DEFAULT_QUIET_MODE,
    status: DEFAULT_PRESENCE_STATUS,
    statusText: DEFAULT_STATUS_TEXT,
    statusEmoji: DEFAULT_STATUS_EMOJI,
    touchMode: DEFAULT_TOUCH_MODE,
  };
}

export function loadSessionPreferences(storage) {
  let rawQuietMode = null;
  let rawStatus = null;
  let rawStatusText = null;
  let rawStatusEmoji = null;
  let rawTouchMode = null;
  try {
    rawQuietMode = storage?.getItem?.(SESSION_PREFERENCE_STORAGE_KEYS.quietMode) ?? null;
    rawStatus = storage?.getItem?.(SESSION_PREFERENCE_STORAGE_KEYS.status) ?? null;
    rawStatusText = storage?.getItem?.(SESSION_PREFERENCE_STORAGE_KEYS.statusText) ?? null;
    rawStatusEmoji = storage?.getItem?.(SESSION_PREFERENCE_STORAGE_KEYS.statusEmoji) ?? null;
    rawTouchMode = storage?.getItem?.(SESSION_PREFERENCE_STORAGE_KEYS.touchMode) ?? null;
  } catch {
    return defaultSessionPreferences();
  }
  return {
    quietMode: parseSavedQuietMode(rawQuietMode),
    status: parseSavedPresenceStatus(rawStatus),
    statusText: parseSavedStatusText(rawStatusText),
    statusEmoji: parseSavedStatusEmoji(rawStatusEmoji),
    touchMode: parseSavedTouchMode(rawTouchMode),
  };
}

export function saveSessionPreferences(
  storage,
  { quietMode, status, statusText, statusEmoji, touchMode } = {},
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
    if (touchMode !== undefined) {
      storage?.setItem?.(SESSION_PREFERENCE_STORAGE_KEYS.touchMode, parseSavedTouchMode(touchMode));
    }
  } catch {
    // Ignore unavailable or quota-limited storage.
  }
}
