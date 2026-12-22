import { allTransitPlatforms, regionAt } from '../shared/navigation.js';

export const STORAGE_KEY = 'coco.exploration.v1';

export const FILTER_CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'transit', label: 'Transit' },
  { id: 'cafes', label: 'Cafes' },
  { id: 'shrines', label: 'Shrines & Culture' },
  { id: 'shops', label: 'Shops & Markets' },
  { id: 'visitors', label: 'Visitors' },
];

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

export function spotCategoryLabel(kind) {
  switch (spotCategory(kind)) {
    case 'cafes':
      return 'Cafe';
    case 'shops':
      return 'Shop & Market';
    case 'transit':
      return 'Transit';
    case 'shrines':
    default:
      return 'Shrine & Culture';
  }
}

export function districtOf(x, north, floor = 0) {
  return regionAt(x, north, floor)?.[0] ?? 'Land of the Dead';
}

export function formatElevation(floor) {
  const num = Number.isFinite(floor) ? floor : 0;
  const rounded = Math.abs(num) < 0.05 ? 0 : Math.round(num * 10) / 10;
  const sign = rounded > 0 ? '+' : '';
  return `Elev. ${sign}${rounded.toFixed(1)}m`;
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

export function loadProgress(validSpotIds, validEventIds, storage = globalThis.localStorage) {
  const spots = new Set();
  const events = new Set();
  if (!storage) return { spots, events };
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return { spots, events };
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed?.spots)) {
      for (const id of parsed.spots) {
        if (typeof id === 'string' && (!validSpotIds || validSpotIds.has(id))) {
          spots.add(id);
        }
      }
    }
    if (Array.isArray(parsed?.events)) {
      for (const id of parsed.events) {
        if (typeof id === 'string' && (!validEventIds || validEventIds.has(id))) {
          events.add(id);
        }
      }
    }
  } catch {
    // Ignore corrupt or unavailable storage.
  }
  return { spots, events };
}

export function saveProgress(discoveredSpots, triggeredEvents, storage = globalThis.localStorage) {
  if (!storage) return;
  if (discoveredSpots.size === 0 && triggeredEvents.size === 0) return;
  try {
    storage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        spots: Array.from(discoveredSpots),
        events: Array.from(triggeredEvents),
      }),
    );
  } catch {
    // Ignore quota or private-mode errors.
  }
}
