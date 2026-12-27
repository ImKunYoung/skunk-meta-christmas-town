import { allTransitPlatforms, regionAt } from '../shared/navigation.js';

export const STORAGE_KEY = 'coco.exploration.v1';

export function spotCategory(kind) {
  switch (kind) {
    case 'cafe':
      return 'cafes';
    case 'shop':
    case 'supermarket':
      return 'shops';
    case 'station':
      return 'transit';
    case 'shrine':
    case 'concert':
    case 'cave':
    case 'tunnel':
    case 'rest':
    case 'fitness':
    case 'meeting':
    default:
      return 'shrines';
  }
}

export function districtOf(x, north, floor = 0) {
  return regionAt(x, north, floor)?.[0] ?? 'Land of the Dead';
}

export function nearestTransitPlatform(x, north, floor = 0, platforms = allTransitPlatforms()) {
  let best = null;
  let bestDist = Infinity;
  for (const platform of platforms) {
    const horiz = Math.hypot(platform.x - x, platform.north - north);
    const vert = Math.abs((platform.floor ?? 0) - floor);
    const score = horiz + vert * 1.5;
    if (score < bestDist) {
      bestDist = score;
      best = { ...platform, distance: Math.round(horiz) };
    }
  }
  return best;
}

export function groupByDistrict(items, getDistrict = (item) => item.district) {
  const groups = new Map();
  for (const item of items) {
    const district = getDistrict(item) || 'Land of the Dead';
    let list = groups.get(district);
    if (!list) {
      list = [];
      groups.set(district, list);
    }
    list.push(item);
  }
  return Array.from(groups.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([district, entries]) => ({ district, entries }));
}

function readIds(list, valid) {
  const out = new Set();
  if (Array.isArray(list)) {
    for (const id of list) {
      if (typeof id === 'string' && (!valid || valid.has(id))) out.add(id);
    }
  }
  return out;
}

export function loadProgress(
  validSpotIds,
  validEventIds,
  storage = globalThis.localStorage,
  { validNpcIds = null, validAlebrijeIds = null } = {},
) {
  let parsed = null;
  if (storage) {
    try {
      const raw = storage.getItem(STORAGE_KEY);
      if (raw) parsed = JSON.parse(raw);
    } catch {
      // Ignore corrupt or unavailable storage.
    }
  }
  return {
    spots: readIds(parsed?.spots, validSpotIds),
    events: readIds(parsed?.events, validEventIds),
    npcs: readIds(parsed?.npcs, validNpcIds),
    alebrijes: readIds(parsed?.alebrijes, validAlebrijeIds),
  };
}

export function saveProgress(
  discoveredSpots,
  triggeredEvents,
  storage = globalThis.localStorage,
  { metNpcs = null, spottedAlebrijes = null } = {},
) {
  if (!storage) return;
  const hasNpcs = Boolean(metNpcs?.size);
  const hasAlebrijes = Boolean(spottedAlebrijes?.size);
  if (!discoveredSpots.size && !triggeredEvents.size && !hasNpcs && !hasAlebrijes) return;
  const payload = { spots: Array.from(discoveredSpots), events: Array.from(triggeredEvents) };
  if (hasNpcs) payload.npcs = Array.from(metNpcs);
  if (hasAlebrijes) payload.alebrijes = Array.from(spottedAlebrijes);
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore quota or private-mode errors.
  }
}
