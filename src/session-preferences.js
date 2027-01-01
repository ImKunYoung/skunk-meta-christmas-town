import { spots } from '../shared/navigation.js';
import {
  isStatusExpired,
  normalizeCustomStatusEmoji,
  normalizeCustomStatusText,
  normalizePresenceStatus,
  normalizeStatusExpiresAt,
} from '../shared/presence.js';
import {
  normalizeProfileBio,
  normalizeProfileLinks,
  normalizeProfileRole,
} from '../shared/profile.js';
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
  profileRole: 'coco.profileRole',
  profileBio: 'coco.profileBio',
  profileLinks: 'coco.profileLinks',
  touchMode: 'coco.touchMode',
  homeSpotId: 'coco.homeSpotId',
  recentRooms: SAVED_ROOM_STORAGE_KEYS.recentRooms,
  favoriteRooms: SAVED_ROOM_STORAGE_KEYS.favoriteRooms,
};

const VALID_HOME_SPOT_IDS = new Set(
  spots.map((spot) => spot?.id).filter((id) => typeof id === 'string' && id.length > 0),
);

export const DEFAULT_QUIET_MODE = false;
export const DEFAULT_PRESENCE_STATUS = 'active';
export const DEFAULT_STATUS_TEXT = '';
export const DEFAULT_STATUS_EMOJI = '';
export const DEFAULT_STATUS_EXPIRES_AT = null;
export const DEFAULT_PROFILE_ROLE = '';
export const DEFAULT_PROFILE_BIO = '';
export const DEFAULT_PROFILE_LINKS = Object.freeze([]);
export const DEFAULT_TOUCH_MODE = 'joystick';
export const DEFAULT_HOME_SPOT_ID = null;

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

export function parseSavedProfileRole(raw) {
  return normalizeProfileRole(raw);
}

export function parseSavedProfileBio(raw) {
  return normalizeProfileBio(raw);
}

export function parseSavedProfileLinks(raw) {
  if (Array.isArray(raw)) {
    return normalizeProfileLinks(raw);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      return normalizeProfileLinks(JSON.parse(trimmed));
    } catch {
      return [];
    }
  }
  return [];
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

export function parseSavedTouchMode(raw) {
  return raw === 'pad' ? 'pad' : DEFAULT_TOUCH_MODE;
}

export function parseSavedHomeSpotId(raw) {
  if (typeof raw !== 'string') return DEFAULT_HOME_SPOT_ID;
  const trimmed = raw.trim();
  if (!trimmed) return DEFAULT_HOME_SPOT_ID;
  return VALID_HOME_SPOT_IDS.has(trimmed) ? trimmed : DEFAULT_HOME_SPOT_ID;
}

function defaultSessionPreferences() {
  return {
    quietMode: DEFAULT_QUIET_MODE,
    status: DEFAULT_PRESENCE_STATUS,
    statusText: DEFAULT_STATUS_TEXT,
    statusEmoji: DEFAULT_STATUS_EMOJI,
    statusExpiresAt: DEFAULT_STATUS_EXPIRES_AT,
    profileRole: DEFAULT_PROFILE_ROLE,
    profileBio: DEFAULT_PROFILE_BIO,
    profileLinks: [],
    touchMode: DEFAULT_TOUCH_MODE,
    homeSpotId: DEFAULT_HOME_SPOT_ID,
  };
}

export function loadSessionPreferences(storage, { now = Date.now() } = {}) {
  let rawQuietMode = null;
  let rawStatus = null;
  let rawStatusText = null;
  let rawStatusEmoji = null;
  let rawStatusExpiresAt = null;
  let rawProfileRole = null;
  let rawProfileBio = null;
  let rawProfileLinks = null;
  let rawTouchMode = null;
  let rawHomeSpotId = null;
  try {
    rawQuietMode = storage?.getItem?.(SESSION_PREFERENCE_STORAGE_KEYS.quietMode) ?? null;
    rawStatus = storage?.getItem?.(SESSION_PREFERENCE_STORAGE_KEYS.status) ?? null;
    rawStatusText = storage?.getItem?.(SESSION_PREFERENCE_STORAGE_KEYS.statusText) ?? null;
    rawStatusEmoji = storage?.getItem?.(SESSION_PREFERENCE_STORAGE_KEYS.statusEmoji) ?? null;
    rawStatusExpiresAt =
      storage?.getItem?.(SESSION_PREFERENCE_STORAGE_KEYS.statusExpiresAt) ?? null;
    rawProfileRole = storage?.getItem?.(SESSION_PREFERENCE_STORAGE_KEYS.profileRole) ?? null;
    rawProfileBio = storage?.getItem?.(SESSION_PREFERENCE_STORAGE_KEYS.profileBio) ?? null;
    rawProfileLinks = storage?.getItem?.(SESSION_PREFERENCE_STORAGE_KEYS.profileLinks) ?? null;
    rawTouchMode = storage?.getItem?.(SESSION_PREFERENCE_STORAGE_KEYS.touchMode) ?? null;
    rawHomeSpotId = storage?.getItem?.(SESSION_PREFERENCE_STORAGE_KEYS.homeSpotId) ?? null;
  } catch {
    return defaultSessionPreferences();
  }
  const profileRole = parseSavedProfileRole(rawProfileRole);
  const profileBio = parseSavedProfileBio(rawProfileBio);
  const profileLinks = parseSavedProfileLinks(rawProfileLinks);
  const homeSpotId = parseSavedHomeSpotId(rawHomeSpotId);
  const parsedExpiry = parseRawStatusExpiresAt(rawStatusExpiresAt);
  const expired = parsedExpiry !== null && isStatusExpired(parsedExpiry, { now });
  if (expired) {
    return {
      quietMode: parseSavedQuietMode(rawQuietMode),
      status: DEFAULT_PRESENCE_STATUS,
      statusText: DEFAULT_STATUS_TEXT,
      statusEmoji: DEFAULT_STATUS_EMOJI,
      statusExpiresAt: DEFAULT_STATUS_EXPIRES_AT,
      profileRole,
      profileBio,
      profileLinks,
      touchMode: parseSavedTouchMode(rawTouchMode),
      homeSpotId,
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
    profileRole,
    profileBio,
    profileLinks,
    touchMode: parseSavedTouchMode(rawTouchMode),
    homeSpotId,
  };
}

export function saveSessionPreferences(
  storage,
  {
    quietMode,
    status,
    statusText,
    statusEmoji,
    statusExpiresAt,
    profileRole,
    profileBio,
    profileLinks,
    touchMode,
    homeSpotId,
  } = {},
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
    if (profileRole !== undefined) {
      storage?.setItem?.(
        SESSION_PREFERENCE_STORAGE_KEYS.profileRole,
        normalizeProfileRole(profileRole),
      );
    }
    if (profileBio !== undefined) {
      storage?.setItem?.(
        SESSION_PREFERENCE_STORAGE_KEYS.profileBio,
        normalizeProfileBio(profileBio),
      );
    }
    if (profileLinks !== undefined) {
      storage?.setItem?.(
        SESSION_PREFERENCE_STORAGE_KEYS.profileLinks,
        JSON.stringify(normalizeProfileLinks(profileLinks)),
      );
    }
    if (touchMode !== undefined) {
      storage?.setItem?.(SESSION_PREFERENCE_STORAGE_KEYS.touchMode, parseSavedTouchMode(touchMode));
    }
    if (homeSpotId !== undefined) {
      const normalized = parseSavedHomeSpotId(homeSpotId);
      if (normalized === null) {
        if (typeof storage?.removeItem === 'function') {
          storage.removeItem(SESSION_PREFERENCE_STORAGE_KEYS.homeSpotId);
        } else {
          storage?.setItem?.(SESSION_PREFERENCE_STORAGE_KEYS.homeSpotId, '');
        }
      } else {
        storage?.setItem?.(SESSION_PREFERENCE_STORAGE_KEYS.homeSpotId, normalized);
      }
    }
  } catch {
    // Ignore unavailable or quota-limited storage.
  }
}
