import {
  localizeAlebrije,
  localizeEvent,
  localizeNpc,
  localizeRegion,
  localizeSpot,
  localizeStation,
  t,
} from './i18n-core.js';
import { isMusicalPerformer, resolveNpcSoundCategory } from './npc-performers.js';

const PERFORMER_KEYWORDS = ['performer', 'musician', '음악가', '연주자'];
const SINGER_KEYWORDS = ['vocals', '가수', '보컬'];

function localizedMessageField(key, locale) {
  const value = t(key, null, locale);
  return value && value !== key ? value : '';
}

export function normalizeSearchQuery(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

export function matchesSearchFields(query, fields) {
  const normalized = normalizeSearchQuery(query);
  if (!normalized) return true;
  for (const field of fields) {
    if (typeof field === 'string' && field.toLowerCase().includes(normalized)) {
      return true;
    }
  }
  return false;
}

function districtSearchFields(rawDistrict) {
  if (!rawDistrict) return [];
  const en = localizeRegion(rawDistrict, 'en');
  const ko = localizeRegion(rawDistrict, 'ko');
  return [rawDistrict, en.location, en.caption, ko.location, ko.caption];
}

export function matchesSpotSearch(spot, query) {
  if (!normalizeSearchQuery(query)) return true;
  const en = localizeSpot(spot, 'en');
  const ko = localizeSpot(spot, 'ko');
  return matchesSearchFields(query, [
    spot?.name,
    spot?.subtitle,
    spot?.action,
    en?.name,
    en?.subtitle,
    en?.action,
    ko?.name,
    ko?.subtitle,
    ko?.action,
    ...districtSearchFields(spot?.district),
  ]);
}

export function matchesEventSearch(ev, query) {
  if (!normalizeSearchQuery(query)) return true;
  const en = localizeEvent(ev, 'en');
  const ko = localizeEvent(ev, 'ko');
  return matchesSearchFields(query, [
    ev?.title,
    ev?.detail,
    en?.title,
    en?.detail,
    ko?.title,
    ko?.detail,
    ...districtSearchFields(ev?.district),
  ]);
}

export function matchesNpcSearch(npc, query) {
  if (!normalizeSearchQuery(query)) return true;
  const en = localizeNpc(npc, 'en');
  const ko = localizeNpc(npc, 'ko');
  const soundCategory = resolveNpcSoundCategory(npc);
  const fields = [
    npc?.name,
    en?.name,
    en?.role,
    ko?.name,
    ko?.role,
    ...districtSearchFields(npc?.district),
  ];
  if (soundCategory) {
    const soundKey = `map.residentSound.${soundCategory}`;
    fields.push(
      soundCategory,
      localizedMessageField(soundKey, 'en'),
      localizedMessageField(soundKey, 'ko'),
    );
    if (soundCategory === 'singer') {
      fields.push(...SINGER_KEYWORDS);
    }
  }
  if (isMusicalPerformer(npc)) {
    fields.push(
      ...PERFORMER_KEYWORDS,
      localizedMessageField('map.residentPerformerBadgeAria', 'en'),
      localizedMessageField('map.residentPerformerBadgeAria', 'ko'),
    );
  }
  return matchesSearchFields(query, fields);
}

export function matchesAlebrijeSearch(alebrije, query) {
  if (!normalizeSearchQuery(query)) return true;
  const en = localizeAlebrije(alebrije, 'en');
  const ko = localizeAlebrije(alebrije, 'ko');
  const staticDistrictFields =
    alebrije?.staticDistrict && alebrije.staticDistrict !== alebrije?.district
      ? districtSearchFields(alebrije.staticDistrict)
      : [];
  return matchesSearchFields(query, [
    alebrije?.name,
    alebrije?.archetype,
    en?.name,
    en?.archetype,
    en?.lore,
    ko?.name,
    ko?.archetype,
    ko?.lore,
    ...districtSearchFields(alebrije?.district),
    ...staticDistrictFields,
  ]);
}

export function matchesStationSearch(station, query) {
  if (!normalizeSearchQuery(query)) return true;
  return matchesSearchFields(query, [
    station?.name,
    localizeStation(station, 'en'),
    localizeStation(station, 'ko'),
    ...districtSearchFields(station?.district),
  ]);
}

export function matchesVisitorSearch(visitor, query) {
  if (!normalizeSearchQuery(query)) return true;
  return matchesSearchFields(query, [visitor?.name, ...districtSearchFields(visitor?.district)]);
}

export function resolveJournalEmptyKey({ undiscoveredOnly = false, hasSearchQuery = false } = {}) {
  if (hasSearchQuery) return 'map.searchNoMatches';
  return undiscoveredOnly ? 'map.journalAllDiscovered' : 'map.journalNoMatches';
}
