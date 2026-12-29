import { isOverflowRoomId, normalizeRoomId } from '../shared/rooms.js';

export const SAVED_ROOM_STORAGE_KEYS = {
  recentRooms: 'coco.recentRooms',
  favoriteRooms: 'coco.favoriteRooms',
};

export const MAX_RECENT_ROOMS = 8;
export const MAX_FAVORITE_ROOMS = 12;

export function parseSavedRoomList(raw, { max = MAX_RECENT_ROOMS } = {}) {
  let items = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      items = JSON.parse(trimmed);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(items)) return [];
  const limit = Number.isFinite(max) && max > 0 ? Math.floor(max) : 0;
  if (limit === 0) return [];
  const seen = new Set();
  const result = [];
  for (const item of items) {
    if (typeof item !== 'string') continue;
    const normalized = normalizeRoomId(item);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
    if (result.length >= limit) break;
  }
  return result;
}

export function loadSavedRooms(storage) {
  let rawFavorites = null;
  let rawRecent = null;
  try {
    rawFavorites = storage?.getItem?.(SAVED_ROOM_STORAGE_KEYS.favoriteRooms) ?? null;
    rawRecent = storage?.getItem?.(SAVED_ROOM_STORAGE_KEYS.recentRooms) ?? null;
  } catch {
    return { favoriteRooms: [], recentRooms: [] };
  }
  return {
    favoriteRooms: parseSavedRoomList(rawFavorites, { max: MAX_FAVORITE_ROOMS }),
    recentRooms: parseSavedRoomList(rawRecent, { max: MAX_RECENT_ROOMS }),
  };
}

export function saveSavedRooms(storage, { favoriteRooms, recentRooms } = {}) {
  try {
    if (favoriteRooms !== undefined) {
      const normalizedFavorites = parseSavedRoomList(favoriteRooms, { max: MAX_FAVORITE_ROOMS });
      storage?.setItem?.(
        SAVED_ROOM_STORAGE_KEYS.favoriteRooms,
        JSON.stringify(normalizedFavorites),
      );
    }
    if (recentRooms !== undefined) {
      const normalizedRecent = parseSavedRoomList(recentRooms, { max: MAX_RECENT_ROOMS });
      storage?.setItem?.(SAVED_ROOM_STORAGE_KEYS.recentRooms, JSON.stringify(normalizedRecent));
    }
  } catch {
    // Ignore unavailable or quota-limited storage.
  }
}

export function recordRecentRoom(saved, roomId, { maxRecent = MAX_RECENT_ROOMS } = {}) {
  const favoriteRooms = parseSavedRoomList(saved?.favoriteRooms, { max: MAX_FAVORITE_ROOMS });
  const recentRooms = parseSavedRoomList(saved?.recentRooms, { max: maxRecent });
  const normalized = normalizeRoomId(roomId);
  if (!normalized) {
    return { favoriteRooms, recentRooms };
  }
  if (isOverflowRoomId(normalized) && !favoriteRooms.includes(normalized)) {
    return { favoriteRooms, recentRooms };
  }
  const nextRecent = parseSavedRoomList([normalized, ...recentRooms], { max: maxRecent });
  return { favoriteRooms, recentRooms: nextRecent };
}

export function toggleFavoriteRoom(saved, roomId, { maxFavorites = MAX_FAVORITE_ROOMS } = {}) {
  const favoriteRooms = parseSavedRoomList(saved?.favoriteRooms, { max: maxFavorites });
  const recentRooms = parseSavedRoomList(saved?.recentRooms, { max: MAX_RECENT_ROOMS });
  const normalized = normalizeRoomId(roomId);
  if (!normalized) {
    return { favoriteRooms, recentRooms, isFavorite: false };
  }
  if (favoriteRooms.includes(normalized)) {
    return {
      favoriteRooms: favoriteRooms.filter((id) => id !== normalized),
      recentRooms,
      isFavorite: false,
    };
  }
  const nextFavorites = parseSavedRoomList([normalized, ...favoriteRooms], { max: maxFavorites });
  return {
    favoriteRooms: nextFavorites,
    recentRooms,
    isFavorite: true,
  };
}

export function removeSavedRoom(saved, roomId, { scope = 'all' } = {}) {
  const favoriteRooms = parseSavedRoomList(saved?.favoriteRooms, { max: MAX_FAVORITE_ROOMS });
  const recentRooms = parseSavedRoomList(saved?.recentRooms, { max: MAX_RECENT_ROOMS });
  const normalized = normalizeRoomId(roomId);
  if (!normalized) {
    return { favoriteRooms, recentRooms };
  }
  const nextFavorites =
    scope === 'all' || scope === 'favorite'
      ? favoriteRooms.filter((id) => id !== normalized)
      : favoriteRooms;
  const nextRecent =
    scope === 'all' || scope === 'recent'
      ? recentRooms.filter((id) => id !== normalized)
      : recentRooms;
  return { favoriteRooms: nextFavorites, recentRooms: nextRecent };
}

export function recordRecentRoomVisit(storage, roomId) {
  const next = recordRecentRoom(loadSavedRooms(storage), roomId);
  saveSavedRooms(storage, { recentRooms: next.recentRooms });
  return next;
}

export function toggleFavoriteRoomInStorage(storage, roomId) {
  const next = toggleFavoriteRoom(loadSavedRooms(storage), roomId);
  saveSavedRooms(storage, { favoriteRooms: next.favoriteRooms });
  return next;
}

export function removeSavedRoomFromStorage(storage, roomId, options) {
  const next = removeSavedRoom(loadSavedRooms(storage), roomId, options);
  saveSavedRooms(storage, next);
  return next;
}

export function deriveSavedRoomChips({
  roomSummary = null,
  favoriteRooms = [],
  recentRooms = [],
  activeRoomId = null,
  localOccupancy = null,
  roomSettings = null,
} = {}) {
  const capacity = roomSummary?.capacityPerRoom ?? 24;
  const liveRooms = Array.isArray(roomSummary?.rooms) ? roomSummary.rooms : [];
  const byId = new Map(liveRooms.map((r) => [r.id, r]));

  const resolveRoomEntry = (id, isFavorite) => {
    const live = byId.get(id);
    const isActive = Boolean(activeRoomId && id === activeRoomId);
    const hasLiveData = Boolean(live) || (isActive && Boolean(localOccupancy || roomSettings));
    const base = live ?? {
      id,
      players: 0,
      capacity,
      isOverflow: isOverflowRoomId(id),
    };
    const merged =
      isActive && (localOccupancy || roomSettings)
        ? {
            ...base,
            ...(Number.isFinite(localOccupancy?.players) && localOccupancy.players >= 0
              ? { players: localOccupancy.players }
              : null),
            ...(localOccupancy?.occupantPreview?.length
              ? { occupantPreview: localOccupancy.occupantPreview }
              : null),
            ...(roomSettings
              ? {
                  locked: Boolean(roomSettings.locked),
                  hasPasscode: Boolean(roomSettings.hasPasscode),
                  unlisted: Boolean(roomSettings.unlisted),
                }
              : null),
          }
        : base;
    return {
      ...merged,
      isFavorite: Boolean(isFavorite),
      isSaved: true,
      isIdle: !hasLiveData,
    };
  };

  const favoriteIds = new Set();
  const favoriteChips = [];
  if (Array.isArray(favoriteRooms)) {
    for (const id of favoriteRooms) {
      if (typeof id !== 'string' || !id || favoriteIds.has(id)) continue;
      favoriteIds.add(id);
      favoriteChips.push(resolveRoomEntry(id, true));
    }
  }

  const seenRecent = new Set();
  const recentChips = [];
  if (Array.isArray(recentRooms)) {
    for (const id of recentRooms) {
      if (typeof id !== 'string' || !id || favoriteIds.has(id) || seenRecent.has(id)) continue;
      seenRecent.add(id);
      recentChips.push(resolveRoomEntry(id, false));
    }
  }

  return { favoriteChips, recentChips, favoriteIds };
}
