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

export const RESIDENT_OTHER_DISTRICT_KEY = '__other__';

const HILLS_SUBAREA_RE = /^(West|East) (?:Hills · Terrace|Terrace) \d+(?: Casa)?$/;
const CASA_SUBAREA_RE = /^(.+) Casa$/;
const KOREAN_SUFFIX_RE = /\s*·\s*[^·]*[가-힣][^·]*/g;

const RESIDENT_NEIGHBORHOOD_ROLLUPS = Object.freeze({
  'Estación Puerta Sur': 'Arrival Gate',

  'Lantern Street': 'Plaza of Memories',
  'Lantern Balcony': 'Plaza of Memories',
  Plaza: 'Plaza of Memories',
  'Café Marigold': 'Plaza of Memories',
  'Belfry Court': 'Plaza of Memories',
  'Palacio de los Recuerdos': 'Plaza of Memories',

  'Teleférico Corona': 'Crown Overlook',
  'West Gallery': 'Crown Overlook',
  'East Gallery': 'Crown Overlook',
  'Sendero del Cenote': 'Crown Overlook',
  'East Rest Lounge': 'Crown Overlook',
  'Puente de Cristal': 'Crown Overlook',

  'Avenida de la Estación': 'Estación Central',
  'Café de la Estación': 'Estación Central',
  'Callejón del Reloj': 'Estación Central',

  'Estación Ciudad Baja': 'Lower City',
  'Rampa de la Ciudad Baja': 'Lower City',
  'Plaza Supermercado': 'Lower City',
  'Supermercado Cempasúchil': 'Lower City',

  'Plaza del Consejo': 'Casa del Consejo',
  'Paseo del Comercio': 'Casa del Consejo',

  'Mercado Express': 'Plaza Mercado Oeste',
  'Estación Mercado Oeste': 'Plaza Mercado Oeste',
  'Rampa Estación Oeste': 'Plaza Mercado Oeste',
  'Plaza Abuelita': 'Plaza Mercado Oeste',
  'Panadería & Café Abuelita': 'Plaza Mercado Oeste',
  'Callejón de los Sueños': 'Plaza Mercado Oeste',
  'Avenida del Mercado': 'Plaza Mercado Oeste',

  'Estación Terrazas Oeste': 'West Hills',

  'Mirador del Café Oeste': 'West Cliffs',
  'Café del Mirador': 'West Cliffs',
  'Estación Mirador Oeste': 'West Cliffs',
  'Mirador del Acantilado Sur': 'West Cliffs',
  'Mirador del Acantilado Norte': 'West Cliffs',
  'Chocolatería del Acantilado': 'West Cliffs',
  'Sendero de los Alebrijes': 'West Cliffs',

  'Mirador del Consejo': 'Camino de las Linternas',
  'Sala Mirador': 'Camino de las Linternas',

  'Mausoleo de las Velas': 'Gran Panteón de las Velas',
  'Café de las Velas': 'Gran Panteón de las Velas',
  'Camino del Panteón': 'Gran Panteón de las Velas',
  'Subida del Panteón Este': 'Gran Panteón de las Velas',
  'Estación Panteón Norte': 'Gran Panteón de las Velas',
  'Estación Mirador Velas': 'Gran Panteón de las Velas',

  'Subida de los Artistas': 'Barrio de los Artistas',
  'Café Estrella Norte': 'Barrio de los Artistas',
  'Estación Acantilado Noroeste': 'Barrio de los Artistas',

  'Café Mirador de las Estrellas': 'Mirador de las Estrellas',
  'Arco de las Estrellas Oeste': 'Mirador de las Estrellas',
  'Arco de las Estrellas Este': 'Mirador de las Estrellas',

  'Viaducto Gótico': 'Gothic Castle',
  'Portal del Castillo': 'Gothic Castle',
  'Patio del Castillo': 'Gothic Castle',
  'Salón de las Velas': 'Gothic Castle',
  'Escalera Oeste': 'Gothic Castle',
  'Escalera Este': 'Gothic Castle',
  'Galería Oeste': 'Gothic Castle',
  'Galería Este': 'Gothic Castle',
  'Almena Norte': 'Gothic Castle',
  'Balcón Oeste': 'Gothic Castle',
  'Balcón Este': 'Gothic Castle',
  'Escalera de la Torre': 'Gothic Castle',
  'Torre del Reloj y Astronomía': 'Gothic Castle',
  'Torreón Suroeste': 'Gothic Castle',
  'Torreón Sureste': 'Gothic Castle',
  'Torreón Noroeste': 'Gothic Castle',
  'Torreón Noreste': 'Gothic Castle',

  'Portal del Callejón Mágico': 'West Wizarding Village',
  'Callejón del Encanto': 'West Wizarding Village',
  'Plaza del Caldero Estelar': 'West Wizarding Village',
});

export function resolveResidentParentDistrict(rawDistrict) {
  if (!rawDistrict) return 'Land of the Dead';
  const hillsMatch = HILLS_SUBAREA_RE.exec(rawDistrict);
  if (hillsMatch) return `${hillsMatch[1]} Hills`;
  const withoutKorean = rawDistrict.replace(KOREAN_SUFFIX_RE, '').trim() || rawDistrict;
  const casaMatch = CASA_SUBAREA_RE.exec(withoutKorean);
  const normalized = casaMatch ? casaMatch[1] : withoutKorean;
  return RESIDENT_NEIGHBORHOOD_ROLLUPS[normalized] ?? normalized;
}

export function buildResidentDistrictOptions(
  items,
  localizeDistrict = (d) => d,
  { minGroupSize = 2 } = {},
) {
  const counts = new Map();
  for (const item of items) {
    const parent = resolveResidentParentDistrict(item?.district);
    counts.set(parent, (counts.get(parent) ?? 0) + 1);
  }
  const majorGroups = [];
  const otherParents = new Set();
  let otherCount = 0;
  for (const [parent, count] of counts.entries()) {
    if (count >= minGroupSize) {
      majorGroups.push({
        value: parent,
        label: localizeDistrict(parent),
        count,
        isOther: false,
      });
    } else {
      otherParents.add(parent);
      otherCount += count;
    }
  }
  majorGroups.sort((a, b) => a.label.localeCompare(b.label));
  const options =
    otherCount > 0
      ? [
          ...majorGroups,
          {
            value: RESIDENT_OTHER_DISTRICT_KEY,
            label: '',
            count: otherCount,
            isOther: true,
          },
        ]
      : majorGroups;
  const matchDistrict = (rawDistrict, filterValue) => {
    if (!filterValue || filterValue === 'all') return true;
    const parent = resolveResidentParentDistrict(rawDistrict);
    if (filterValue === RESIDENT_OTHER_DISTRICT_KEY) {
      return otherParents.has(parent);
    }
    return parent === filterValue;
  };
  return { options, matchDistrict };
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
