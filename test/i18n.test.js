import assert from 'node:assert/strict';
import { test } from 'node:test';
import district from '../shared/district.json' with { type: 'json' };
import { TROLLEY_SPECS } from '../shared/transit.js';
import {
  ALEBRIJE_EN,
  BENCH_LABEL_KO,
  BENCH_NAME_EN,
  BENCH_NAME_KO,
  CABLECAR_LABELS,
  detectLocale,
  EVENT_EN,
  getLocale,
  hasDistrictKoData,
  hasLocaleData,
  hasNpcDialogue,
  loadAllLocaleData,
  loadDistrictKo,
  loadNpcDialogue,
  localizeAlebrije,
  localizeBench,
  localizeCableCar,
  localizeEvent,
  localizeNpc,
  localizeRegion,
  localizeSpot,
  localizeStation,
  localizeTerminal,
  localizeTrolley,
  MESSAGES,
  NPC_DIALOGUE_EN,
  NPC_DIALOGUE_KO,
  NPC_EN,
  NPC_KO,
  registerDistrictKoData,
  registerLocaleData,
  registerNpcDialogue,
  SPOT_EN,
  SPOT_KO,
  STATION_LABELS,
  STORAGE_KEY,
  setLocale,
  subscribe,
  t,
  toggleLocale,
} from '../src/i18n.js';
import { REGION_LABELS } from '../src/locale-data-shared.js';
import { matchesAlebrijeSearch, matchesEventSearch, matchesSpotSearch } from '../src/search.js';
import { worldCounts } from './helpers/world-manifest.js';

const HANGUL = /[가-힣]/;
const UNTRANSLATED_ALEBRIJE = /alebrije/i;
const FORBIDDEN_KO_PLACE_ALIASES = [
  'Estación Oeste',
  'Estación Norte',
  'Gran Panteón',
  'Panadería Abuelita',
  'Teleférico',
  'Café Estrella',
  'Café de las Luces',
  'Plaza Fit',
  'Cenote',
];

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildForbiddenKoPlaceNames() {
  const names = new Set(FORBIDDEN_KO_PLACE_ALIASES);
  const addCandidate = (raw, koLabel) => {
    if (!raw || typeof raw !== 'string') return;
    const cleaned = raw
      .split(' · ')[0]
      .replace(/\s*\(Interior\)$/i, '')
      .trim();
    if (!cleaned || HANGUL.test(cleaned) || cleaned === koLabel) return;
    names.add(cleaned);
  };

  for (const label of Object.values(STATION_LABELS)) {
    addCandidate(label.en, label.ko);
  }
  for (const label of Object.values(CABLECAR_LABELS)) {
    addCandidate(label.en, label.ko);
    addCandidate(label.start?.en, label.start?.ko);
    addCandidate(label.end?.en, label.end?.ko);
  }
  for (const [key, entry] of Object.entries(REGION_LABELS)) {
    const koPrimary = entry.ko?.[0];
    addCandidate(key, koPrimary);
    for (const enVariant of entry.en ?? []) {
      addCandidate(enVariant, koPrimary);
    }
  }

  return [...names]
    .sort((a, b) => b.length - a.length)
    .map((name) => ({
      name,
      pattern: new RegExp(`(?<![A-Za-zÀ-ÖØ-öø-ÿ])${escapeRegExp(name)}(?![A-Za-zÀ-ÖØ-öø-ÿ])`, 'i'),
    }));
}

const FORBIDDEN_KO_PLACE_NAMES = buildForbiddenKoPlaceNames();

function findForbiddenKoPlaceName(text) {
  for (const { name, pattern } of FORBIDDEN_KO_PLACE_NAMES) {
    if (pattern.test(text)) return name;
  }
  return null;
}

test('findForbiddenKoPlaceName flags raw place names and allows intentional cultural terms', () => {
  for (const sample of [
    'Estación Central은 활기가 넘쳐요.',
    'Puente de Flores를 건너보세요.',
    'Plaza de los Recuerdos 테라스에 앉으세요.',
    'Gran Panteón은 평화로운 공간이에요.',
    'Sendero de los Alebrijes를 걸어보세요.',
    'Estación Oeste에서 탑승하세요.',
    'Estación Norte입니다!',
    'Panadería Abuelita에서 빵을 챙겨요.',
    'Teleférico를 타고 올라가요.',
  ]) {
    assert.notEqual(
      findForbiddenKoPlaceName(sample),
      null,
      `Expected forbidden place name to be flagged in: ${sample}`,
    );
  }
  for (const allowed of [
    '향긋한 Café de Olla와 Pan de Muerto를 즐겨보세요.',
    'Papel Picado 깃발 아래에서 ¡Hola amigo! 인사해 보세요.',
    '¡Todos a bordo! ¡Viva la Música! Remember Me VIP 좌석입니다.',
  ]) {
    assert.equal(
      findForbiddenKoPlaceName(allowed),
      null,
      `Unexpected forbidden place match in cultural term sample: ${allowed}`,
    );
  }
});

test('every NPC in shared/district.json has complete EN/KO overlays with baseline and context lines', () => {
  assert.ok(district.npcs.length > 0, 'expected non-empty NPCs in shared/district.json');
  const npcIds = district.npcs.map((n) => n.id).sort();
  assert.deepEqual(
    Object.keys(NPC_EN).sort(),
    npcIds,
    'NPC_EN must have no missing or orphan keys',
  );
  assert.deepEqual(
    Object.keys(NPC_KO).sort(),
    npcIds,
    'NPC_KO must have no missing or orphan keys',
  );
  assert.deepEqual(
    Object.keys(NPC_DIALOGUE_EN).sort(),
    npcIds,
    'NPC_DIALOGUE_EN must have no missing or orphan keys',
  );
  assert.deepEqual(
    Object.keys(NPC_DIALOGUE_KO).sort(),
    npcIds,
    'NPC_DIALOGUE_KO must have no missing or orphan keys',
  );
  const expectedContextKeys = ['alebrije', 'discovered', 'district', 'repeat'];
  for (const npc of district.npcs) {
    assert.ok(NPC_EN[npc.id], `Missing NPC_EN overlay for ${npc.id}`);
    assert.ok(NPC_KO[npc.id], `Missing NPC_KO overlay for ${npc.id}`);
    assert.equal(
      npc.lines,
      undefined,
      `shared/district.json must not duplicate Korean lines for ${npc.id}`,
    );
    const en = localizeNpc(npc, 'en');
    const ko = localizeNpc(npc, 'ko');

    assert.ok(en.role.trim().length > 0, `Empty English role for ${npc.id}`);
    assert.ok(ko.role.trim().length > 0, `Empty Korean role for ${npc.id}`);
    assert.equal(ko.role, npc.role, `Korean role mismatch for ${npc.id}`);
    assert.deepEqual(
      en.lines,
      NPC_DIALOGUE_EN[npc.id].lines,
      `English lines mismatch for ${npc.id}`,
    );
    assert.deepEqual(
      ko.lines,
      NPC_DIALOGUE_KO[npc.id].lines,
      `Korean lines mismatch for ${npc.id}`,
    );
    assert.ok(!HANGUL.test(en.name), `Hangul leaked in EN name for ${npc.id}: ${en.name}`);
    assert.ok(!HANGUL.test(en.role), `Hangul leaked in EN role for ${npc.id}: ${en.role}`);
    assert.ok(HANGUL.test(ko.role), `Expected Korean role for ${npc.id}: ${ko.role}`);

    assert.ok(
      Array.isArray(NPC_DIALOGUE_KO[npc.id].lines) && NPC_DIALOGUE_KO[npc.id].lines.length >= 3,
      `Expected >= 3 KO baseline lines in NPC_DIALOGUE_KO for ${npc.id}`,
    );
    assert.ok(en.lines.length >= 3, `Expected >= 3 EN baseline lines for ${npc.id}`);
    assert.equal(en.lines.length, ko.lines.length, `EN/KO line count mismatch for ${npc.id}`);
    const enSeen = new Set();
    const koSeen = new Set();
    for (let i = 0; i < en.lines.length; i++) {
      assert.ok(en.lines[i].trim().length > 0, `Empty EN line[${i}] for ${npc.id}`);
      assert.ok(
        !HANGUL.test(en.lines[i]),
        `Hangul leaked in EN dialogue for ${npc.id}: ${en.lines[i]}`,
      );
      assert.ok(ko.lines[i].trim().length > 0, `Empty KO line[${i}] for ${npc.id}`);
      assert.ok(HANGUL.test(ko.lines[i]), `Expected Korean dialogue for ${npc.id}: ${ko.lines[i]}`);
      assert.ok(
        !UNTRANSLATED_ALEBRIJE.test(ko.lines[i]),
        `Untranslated Alebrije in KO dialogue for ${npc.id}: ${ko.lines[i]}`,
      );
      const forbiddenLinePlace = findForbiddenKoPlaceName(ko.lines[i]);
      assert.equal(
        forbiddenLinePlace,
        null,
        `Untranslated place name "${forbiddenLinePlace}" in KO dialogue for ${npc.id}: ${ko.lines[i]}`,
      );
      enSeen.add(en.lines[i]);
      koSeen.add(ko.lines[i]);
    }

    assert.ok(en.context && typeof en.context === 'object', `Missing EN context for ${npc.id}`);
    assert.ok(ko.context && typeof ko.context === 'object', `Missing KO context for ${npc.id}`);
    assert.deepEqual(
      Object.keys(en.context).sort(),
      expectedContextKeys,
      `Unexpected EN context keys for ${npc.id}`,
    );
    assert.deepEqual(
      Object.keys(ko.context).sort(),
      expectedContextKeys,
      `Unexpected KO context keys for ${npc.id}`,
    );
    for (const key of expectedContextKeys) {
      assert.ok(en.context[key].trim().length > 0, `Empty EN context.${key} for ${npc.id}`);
      assert.ok(
        !HANGUL.test(en.context[key]),
        `Hangul leaked in EN context.${key} for ${npc.id}: ${en.context[key]}`,
      );
      assert.ok(ko.context[key].trim().length > 0, `Empty KO context.${key} for ${npc.id}`);
      assert.ok(
        HANGUL.test(ko.context[key]),
        `Expected Korean context.${key} for ${npc.id}: ${ko.context[key]}`,
      );
      assert.ok(
        !UNTRANSLATED_ALEBRIJE.test(ko.context[key]),
        `Untranslated Alebrije in KO context.${key} for ${npc.id}: ${ko.context[key]}`,
      );
      const forbiddenContextPlace = findForbiddenKoPlaceName(ko.context[key]);
      assert.equal(
        forbiddenContextPlace,
        null,
        `Untranslated place name "${forbiddenContextPlace}" in KO context.${key} for ${npc.id}: ${ko.context[key]}`,
      );
      enSeen.add(en.context[key]);
      koSeen.add(ko.context[key]);
    }
    assert.equal(
      enSeen.size,
      en.lines.length + expectedContextKeys.length,
      `Duplicate EN dialogue lines for ${npc.id}`,
    );
    assert.equal(
      koSeen.size,
      ko.lines.length + expectedContextKeys.length,
      `Duplicate KO dialogue lines for ${npc.id}`,
    );
  }
});

test('every street event in shared/district.json has complete EN and clean KO localization', () => {
  assert.ok(district.events.length > 0, 'expected non-empty events in shared/district.json');
  assert.deepEqual(
    Object.keys(EVENT_EN).sort(),
    district.events.map((e) => e.id).sort(),
    'EVENT_EN must have no missing or orphan keys',
  );
  for (const ev of district.events) {
    assert.ok(EVENT_EN[ev.id], `Missing EVENT_EN overlay for ${ev.id}`);
    const en = localizeEvent(ev, 'en');
    assert.ok(en.title.trim().length > 0, `Empty EN title for ${ev.id}`);
    assert.ok(en.detail.trim().length > 0, `Empty EN detail for ${ev.id}`);
    assert.ok(!HANGUL.test(en.title), `Hangul leaked in EN event title for ${ev.id}: ${en.title}`);
    assert.ok(
      !HANGUL.test(en.detail),
      `Hangul leaked in EN event detail for ${ev.id}: ${en.detail}`,
    );

    const ko = localizeEvent(ev, 'ko');
    assert.ok(HANGUL.test(ko.title), `Expected Korean event title for ${ev.id}, got: ${ko.title}`);
    assert.ok(
      !ko.title.includes(' · '),
      `Mixed concatenation remained in KO event title for ${ev.id}: ${ko.title}`,
    );
    assert.ok(HANGUL.test(ko.detail), `Expected Korean event detail for ${ev.id}`);
  }
});

test('every alebrije in shared/district.json has complete EN and KO name, lore, and district region', () => {
  assert.ok(district.alebrijes.length > 0, 'expected non-empty alebrijes in shared/district.json');
  assert.deepEqual(
    Object.keys(ALEBRIJE_EN).sort(),
    district.alebrijes.map((a) => a.id).sort(),
    'ALEBRIJE_EN must have no missing or orphan keys',
  );
  for (const al of district.alebrijes) {
    assert.ok(ALEBRIJE_EN[al.id], `Missing ALEBRIJE_EN overlay for ${al.id}`);
    const en = localizeAlebrije(al, 'en');
    assert.ok(en.name.trim().length > 0, `Empty EN name for ${al.id}`);
    assert.ok(en.lore.trim().length > 0, `Empty EN lore for ${al.id}`);
    assert.ok(!HANGUL.test(en.name), `Hangul leaked in EN alebrije name for ${al.id}: ${en.name}`);
    assert.ok(!HANGUL.test(en.lore), `Hangul leaked in EN alebrije lore for ${al.id}: ${en.lore}`);

    const ko = localizeAlebrije(al, 'ko');
    assert.ok(HANGUL.test(ko.name), `Expected Korean alebrije name for ${al.id}, got: ${ko.name}`);
    assert.ok(HANGUL.test(ko.lore), `Expected Korean alebrije lore for ${al.id}, got: ${ko.lore}`);

    assert.ok(
      typeof al.district === 'string' && al.district.trim().length > 0,
      `Missing district for alebrije ${al.id}`,
    );
    const enRegion = localizeRegion(al.district, 'en');
    assert.ok(
      enRegion.location.trim().length > 0,
      `Empty EN region location for alebrije ${al.id} (${al.district})`,
    );
    assert.ok(
      !HANGUL.test(enRegion.location),
      `Hangul leaked in EN region location for alebrije ${al.id}: ${enRegion.location}`,
    );
    const koRegion = localizeRegion(al.district, 'ko');
    assert.ok(
      koRegion.location.trim().length > 0,
      `Empty KO region location for alebrije ${al.id} (${al.district})`,
    );
    assert.ok(
      HANGUL.test(koRegion.location),
      `Expected Korean region location for alebrije ${al.id} (${al.district}), got: ${koRegion.location}`,
    );
  }
});

test('every interactive spot in shared/district.json has complete EN and KO overlays', () => {
  assert.ok(district.spots.length > 0, 'expected non-empty spots in shared/district.json');
  const spotIds = district.spots.map((s) => s.id).sort();
  assert.deepEqual(
    Object.keys(SPOT_EN).sort(),
    spotIds,
    'SPOT_EN must have no missing or orphan keys',
  );
  assert.deepEqual(
    Object.keys(SPOT_KO).sort(),
    spotIds,
    'SPOT_KO must have no missing or orphan keys',
  );
  for (const spot of district.spots) {
    assert.ok(SPOT_EN[spot.id], `Missing SPOT_EN overlay for ${spot.id}`);
    assert.ok(SPOT_KO[spot.id], `Missing SPOT_KO overlay for ${spot.id}`);

    const en = localizeSpot(spot, 'en');
    assert.ok(!HANGUL.test(en.name), `Hangul leaked in EN spot name for ${spot.id}: ${en.name}`);
    assert.ok(
      !HANGUL.test(en.subtitle),
      `Hangul leaked in EN spot subtitle for ${spot.id}: ${en.subtitle}`,
    );
    assert.ok(
      !HANGUL.test(en.action),
      `Hangul leaked in EN spot action for ${spot.id}: ${en.action}`,
    );

    const ko = localizeSpot(spot, 'ko');
    assert.ok(HANGUL.test(ko.name), `Expected Korean spot name for ${spot.id}: ${ko.name}`);
    assert.ok(HANGUL.test(ko.subtitle), `Expected Korean subtitle for ${spot.id}: ${ko.subtitle}`);
    assert.ok(HANGUL.test(ko.action), `Expected Korean action for ${spot.id}: ${ko.action}`);
  }
});

test('all entity locale overlay maps contain zero stale keys absent from shared/district.json', () => {
  const overlayChecks = [
    ['SPOT_EN', SPOT_EN, new Set(district.spots.map((s) => s.id))],
    ['SPOT_KO', SPOT_KO, new Set(district.spots.map((s) => s.id))],
    ['NPC_EN', NPC_EN, new Set(district.npcs.map((n) => n.id))],
    ['NPC_KO', NPC_KO, new Set(district.npcs.map((n) => n.id))],
    ['EVENT_EN', EVENT_EN, new Set(district.events.map((e) => e.id))],
    ['ALEBRIJE_EN', ALEBRIJE_EN, new Set(district.alebrijes.map((a) => a.id))],
    ['BENCH_NAME_EN', BENCH_NAME_EN, new Set(district.benches.map((b) => b.id))],
    ['BENCH_NAME_KO', BENCH_NAME_KO, new Set(district.benches.map((b) => b.id))],
  ];
  for (const [label, overlay, activeIds] of overlayChecks) {
    const staleKeys = Object.keys(overlay).filter((id) => !activeIds.has(id));
    assert.deepEqual(
      staleKeys,
      [],
      `Found stale keys in ${label} absent from shared/district.json: ${staleKeys.join(', ')}`,
    );
  }
});

test('every bench has complete EN and KO localization with zero untranslated names', () => {
  assert.ok(district.benches.length > 0, 'expected non-empty benches in shared/district.json');
  assert.ok(Object.keys(BENCH_NAME_KO).length > 0, 'Expected custom BENCH_NAME_KO entries');
  const koBenches = district.benches.filter((b) => HANGUL.test(b.name));
  assert.ok(koBenches.length > 0, 'Expected Korean-named benches in shared/district.json');
  assert.equal(koBenches.length, worldCounts.koreanNamedBenches);
  for (const bench of koBenches) {
    assert.ok(BENCH_NAME_EN[bench.id], `Missing BENCH_NAME_EN overlay for ${bench.id}`);
  }
  for (const bench of district.benches) {
    const en = localizeBench(bench, 'en');
    assert.ok(!HANGUL.test(en.name), `Hangul leaked in EN bench name for ${bench.id}: ${en.name}`);
    assert.ok(
      !HANGUL.test(en.label),
      `Hangul leaked in EN bench label for ${bench.id}: ${en.label}`,
    );

    assert.ok(
      BENCH_LABEL_KO[bench.label],
      `Missing KO translation for bench label "${bench.label}"`,
    );
    const ko = localizeBench(bench, 'ko');
    assert.ok(HANGUL.test(ko.label), `Expected Korean bench label for ${bench.id}: ${ko.label}`);
    assert.ok(HANGUL.test(ko.name), `Expected Korean bench name for ${bench.id}, got: ${ko.name}`);
    assert.ok(
      !ko.name.includes(' · '),
      `Mixed concatenation remained in KO bench name for ${bench.id}: ${ko.name}`,
    );
  }

  // Parametric rules scale automatically for mapped region benches, cafe seats, and numbered bistros.
  for (const [bench, expectedKo] of [
    [
      { id: 'synthetic-region-bench', name: 'Lantern Quarter Bench', label: 'Sit & Rest' },
      '랜턴 지구 벤치',
    ],
    [
      { id: 'synthetic-cafe-seat', name: 'Café Marigold Window Bistro', label: 'Sit & Rest' },
      '카페 마리골드 창가 비스트로',
    ],
    [
      { id: 'synthetic-bistro', name: 'Café Plaza Bistro 4', label: 'Sit & Sip Café de Olla' },
      '추억 광장 카페 비스트로 4',
    ],
  ]) {
    const ko = localizeBench(bench, 'ko');
    assert.equal(ko.name, expectedKo);
    assert.ok(HANGUL.test(ko.name));
    assert.ok(!ko.name.includes(' · '));
  }
});

test('transit vehicles, stations, cable car lines, and all walk/quad regions localize cleanly without Hangul in EN', () => {
  for (const spec of TROLLEY_SPECS) {
    const en = localizeTrolley(spec, 'en');
    const ko = localizeTrolley(spec, 'ko');
    assert.ok(!HANGUL.test(en), `Hangul leaked in EN trolley ${spec.id}: ${en}`);
    assert.ok(HANGUL.test(ko), `Expected Korean trolley name for ${spec.id}: ${ko}`);
  }

  for (const st of district.transit.trolley.stations) {
    assert.ok(STATION_LABELS[st.id], `Missing STATION_LABELS entry for ${st.id}`);
    const en = localizeStation(st, 'en');
    const ko = localizeStation(st, 'ko');
    assert.ok(!HANGUL.test(en), `Hangul leaked in EN station ${st.id}: ${en}`);
    assert.ok(HANGUL.test(ko), `Expected Korean station name for ${st.id}: ${ko}`);
  }

  for (const line of district.transit.cablecars) {
    assert.ok(CABLECAR_LABELS[line.id], `Missing CABLECAR_LABELS entry for ${line.id}`);
    assert.ok(!HANGUL.test(localizeCableCar(line, 'en')));
    assert.ok(HANGUL.test(localizeCableCar(line, 'ko')));
    for (const endKey of ['start', 'end']) {
      const enTerm = localizeTerminal(line.id, endKey, line[endKey].name, 'en');
      const koTerm = localizeTerminal(line.id, endKey, line[endKey].name, 'ko');
      assert.ok(
        !HANGUL.test(enTerm),
        `Hangul leaked in EN terminal ${line.id}:${endKey}: ${enTerm}`,
      );
      assert.ok(HANGUL.test(koTerm), `Expected Korean terminal ${line.id}:${endKey}: ${koTerm}`);
    }
  }

  const regions = new Set([
    ...district.walks.map((w) => w[0]),
    ...(district.quads ?? []).map((q) => q[0]),
  ]);
  const intentionalSpanishKoCaptions = new Map([
    ['Marigold Bridge', 'Puente de Flores'],
    ['Plaza of Memories', 'Plaza de los Recuerdos'],
  ]);
  for (const area of regions) {
    const en = localizeRegion(area, 'en');
    assert.ok(
      !HANGUL.test(en.location),
      `Hangul leaked in EN region location for ${area}: ${en.location}`,
    );
    assert.ok(
      !HANGUL.test(en.caption),
      `Hangul leaked in EN region caption for ${area}: ${en.caption}`,
    );

    const ko = localizeRegion(area, 'ko');
    assert.ok(ko.location.trim().length > 0, `Empty KO region location for ${area}`);
    assert.ok(ko.caption.trim().length > 0, `Empty KO region caption for ${area}`);
    assert.ok(
      HANGUL.test(ko.location),
      `Expected Hangul in KO region location for ${area}, got: ${ko.location}`,
    );
    const expectedSpanishCaption = intentionalSpanishKoCaptions.get(area);
    if (expectedSpanishCaption) {
      assert.equal(ko.caption, expectedSpanishCaption);
    } else {
      assert.ok(
        HANGUL.test(ko.caption),
        `Expected Hangul in KO region caption for ${area}, got: ${ko.caption}`,
      );
    }
  }

  // Pattern-based fallbacks scale automatically for generated terrace and Casa region names.
  for (const [area, expectedKo, expectedEn] of [
    ['West Hills · Terrace 9', '서쪽 언덕 · 테라스 9', 'West Hills · Terrace 9'],
    ['East Hills · Terrace 12', '동쪽 언덕 · 테라스 12', 'East Hills · Terrace 12'],
    ['West Terrace 7 Casa', '서쪽 테라스 7 카사', 'West Terrace 7 Casa'],
    ['East Terrace 10 Casa', '동쪽 테라스 10 카사', 'East Terrace 10 Casa'],
    ['Lantern Quarter Casa', '랜턴 지구 카사', 'Lantern Quarter Casa'],
    ['Plaza of Memories Casa', '추억 광장 카사', 'Plaza of Memories Casa'],
  ]) {
    const ko = localizeRegion(area, 'ko');
    assert.deepEqual(ko, { location: expectedKo, caption: expectedKo });
    assert.ok(HANGUL.test(ko.location));
    assert.ok(HANGUL.test(ko.caption));
    const en = localizeRegion(area, 'en');
    assert.deepEqual(en, { location: expectedEn, caption: expectedEn });
    assert.ok(!HANGUL.test(en.location));
    assert.ok(!HANGUL.test(en.caption));
  }

  // Fallback district returned by districtOf() / groupByDistrict() must localize cleanly.
  const koFallbackDistrict = localizeRegion('Land of the Dead', 'ko');
  assert.deepEqual(koFallbackDistrict, {
    location: MESSAGES.ko['hud.brandTitle'],
    caption: MESSAGES.ko['hud.brandTitle'],
  });
  assert.ok(HANGUL.test(koFallbackDistrict.location));
  assert.ok(HANGUL.test(koFallbackDistrict.caption));
  const enFallbackDistrict = localizeRegion('Land of the Dead', 'en');
  assert.deepEqual(enFallbackDistrict, {
    location: 'Land of the Dead',
    caption: 'Land of the Dead',
  });
  assert.ok(!HANGUL.test(enFallbackDistrict.location));
  assert.ok(!HANGUL.test(enFallbackDistrict.caption));
});

test('UI message catalogs match across EN and KO and locale state notifies subscribers and persists', () => {
  const enKeys = Object.keys(MESSAGES.en).sort();
  const koKeys = Object.keys(MESSAGES.ko).sort();
  assert.deepEqual(koKeys, enKeys, 'EN and KO message catalogs must contain identical keys');
  for (const key of enKeys) {
    assert.ok(!HANGUL.test(MESSAGES.en[key]), `Hangul leaked in MESSAGES.en[${key}]`);
  }
  assert.ok(!MESSAGES.en['status.ready'].includes('4x Coco Wonderland'));

  const store = new Map();
  const prevStorage = globalThis.localStorage;
  const prevDoc = globalThis.document;
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
  };
  globalThis.document = { documentElement: { lang: 'en' } };
  try {
    setLocale('en');
    assert.equal(getLocale(), 'en');
    assert.equal(globalThis.document.documentElement.lang, 'en');

    const seen = [];
    const unsubscribe = subscribe((loc) => seen.push(loc));
    assert.equal(toggleLocale(), 'ko');
    assert.equal(getLocale(), 'ko');
    assert.equal(store.get(STORAGE_KEY), 'ko');
    assert.equal(globalThis.document.documentElement.lang, 'ko');
    assert.equal(t('hud.leave'), '나가기');
    assert.equal(t('touch.pttHold'), '누르고 말하기');
    assert.equal(t('touch.pttLive'), '말하는 중');
    assert.equal(t('hud.micModePttTouch'), '누르고 말하기 (버튼 누르기)');
    assert.equal(
      t('voice.pttStandbyTouch'),
      '누르고 말하기 대기 중 · 누르고 말하기 버튼을 눌러 말하기',
    );
    assert.ok(
      t('voice.pttStandbyTouchCount', { count: 2, full: 4, silent: 18 }).includes('누르고 말하기'),
    );
    assert.ok(
      t('voice.pttStandbyTouchPrivateCount', { count: 2, name: '회의실' }).includes(
        '누르고 말하기',
      ),
    );
    assert.ok(t('voice.mutedSpeakingPttTouchDetail').includes('누르고 말하기'));
    assert.ok(t('hud.quietRosterHint').includes('마이크'));
    assert.ok(t('quiet.toastOnDetail').includes('마이크'));
    assert.equal(t('toast.reducedMotionTitle'), '모션 감소 중');
    assert.equal(
      t('toast.reducedMotionTransitDetail', { station: '마리골드 다리역' }),
      '마리골드 다리역로 바로 이동하려면 [E] 키를 누르세요.',
    );
    assert.equal(
      t('toast.reducedMotionTransitPromptDetail', { station: '다음 승강장' }),
      '다음 승강장로 바로 이동하려면 안내 버튼을 누르세요.',
    );
    assert.ok(
      !t('toast.reducedMotionTransitPromptDetail', { station: '다음 승강장' }).includes('[E]'),
    );
    assert.equal(t('teleport.jumpTo'), '이동');
    assert.equal(t('teleport.warpHere'), '여기로 이동');
    assert.ok(t('teleport.arrivedSpotTitle', { name: 'Plaza' }).includes('Plaza'));
    assert.ok(t('teleport.arrivedTransitTitle', { name: '북쪽 성소역' }).includes('북쪽 성소역'));
    assert.ok(HANGUL.test(t('teleport.arrivedTransitDetail')));
    assert.equal(t('hud.respawn'), '처음 위치로');
    assert.ok(HANGUL.test(t('hud.respawnTitle')));
    assert.equal(t('teleport.respawnedTitle'), '입장 위치로 복귀');
    assert.ok(HANGUL.test(t('teleport.respawnedDetail')));
    assert.equal(t('help.keySettingsRespawn'), '설정 · 처음 위치로');
    assert.ok(HANGUL.test(t('help.respawnDesc')));
    assert.ok(t('teleport.cooldownDetail', { seconds: 3 }).includes('3'));
    assert.equal(
      t('toast.meetingSyncedDetail', {
        presenter: 'Luna',
        current: 2,
        total: 4,
        title: '트램 & 스카이 케이블카 노선',
      }),
      'Luna님이 슬라이드 2 / 4로 전환했습니다: 트램 & 스카이 케이블카 노선',
    );

    assert.equal(toggleLocale(), 'en');
    assert.equal(getLocale(), 'en');
    assert.equal(store.get(STORAGE_KEY), 'en');
    assert.equal(globalThis.document.documentElement.lang, 'en');
    assert.equal(t('hud.leave'), 'Leave');
    assert.equal(t('touch.pttHold'), 'Hold to talk');
    assert.equal(t('touch.pttLive'), 'Talking');
    assert.equal(t('hud.micModePttTouch'), 'Push-to-talk (Hold button)');
    assert.equal(
      t('voice.pttStandbyTouch'),
      'Push-to-talk ready · Hold the Hold to talk button to speak',
    );
    assert.ok(
      t('voice.pttStandbyTouchCount', { count: 2, full: 4, silent: 18 }).includes('Hold to talk'),
    );
    assert.ok(
      t('voice.pttStandbyTouchPrivateCount', { count: 2, name: 'Mirador' }).includes(
        'Hold to talk',
      ),
    );
    assert.ok(t('voice.mutedSpeakingPttTouchDetail').includes('Hold to talk'));
    assert.ok(t('hud.quietRosterHint').toLowerCase().includes('mic'));
    assert.ok(t('quiet.toastOnDetail').toLowerCase().includes('mic'));
    assert.equal(t('toast.reducedMotionTitle'), 'Reduced motion');
    assert.equal(
      t('toast.reducedMotionTransitDetail', { station: 'Marigold Bridge Station' }),
      'Press [E] to go directly to Marigold Bridge Station.',
    );
    assert.equal(
      t('toast.reducedMotionTransitPromptDetail', { station: 'the next station' }),
      'Use the on-screen prompt to go directly to the next station.',
    );
    assert.ok(
      !t('toast.reducedMotionTransitPromptDetail', { station: 'the next station' }).includes('[E]'),
    );
    assert.equal(t('teleport.jumpTo'), 'Jump to');
    assert.equal(t('teleport.warpHere'), 'Warp here');
    assert.ok(t('teleport.arrivedTransitTitle', { name: 'Crown Hub' }).includes('Crown Hub'));
    assert.ok(t('teleport.arrivedTransitDetail').length > 0);
    assert.ok(t('teleport.arrivedPlayerTitle', { name: 'Luna' }).includes('Luna'));
    assert.equal(t('hud.respawn'), 'Respawn');
    assert.ok(t('hud.respawnTitle').length > 0);
    assert.equal(t('teleport.respawnedTitle'), 'Returned to arrival');
    assert.ok(t('teleport.respawnedDetail').length > 0);
    assert.equal(t('help.keySettingsRespawn'), 'Settings · Respawn');
    assert.ok(t('help.respawnDesc').length > 0);
    assert.equal(
      t('toast.meetingSyncedDetail', {
        presenter: 'Luna',
        current: 2,
        total: 4,
        title: 'TRANVÍA & TELEFÉRICO OPERATIONS',
      }),
      'Luna switched to Slide 2 / 4: TRANVÍA & TELEFÉRICO OPERATIONS',
    );
    assert.deepEqual(seen, ['ko', 'en']);
    unsubscribe();
  } finally {
    globalThis.localStorage = prevStorage;
    globalThis.document = prevDoc;
  }
});

test('3D presentation slides use live district.json counts and contain zero Hangul in EN', async () => {
  const { readFile } = await import('node:fs/promises');
  const screensSrc = await readFile(
    new URL('../src/presentation-screens.js', import.meta.url),
    'utf8',
  );
  assert.ok(!screensSrc.includes('43명의'), 'Stale hardcoded 43 NPC count must be removed');
  assert.ok(!screensSrc.includes('30개 골목'), 'Stale hardcoded 30 event count must be removed');
  assert.ok(!screensSrc.includes('108개 휴식'), 'Stale hardcoded 108 bench count must be removed');
  assert.ok(!screensSrc.includes('5개 테마 카페'), 'Stale hardcoded 5 cafe count must be removed');
  assert.ok(screensSrc.includes('npcCount'), 'NPC count must be derived dynamically via npcCount');
  assert.ok(
    screensSrc.includes('eventCount'),
    'Event count must be derived dynamically via eventCount',
  );
  assert.ok(
    screensSrc.includes('benchCount'),
    'Bench count must be derived dynamically via benchCount',
  );
  assert.ok(
    screensSrc.includes('doorwayCount'),
    'Entrance count must be derived dynamically via doorwayCount',
  );
});

test('detectLocale prefers stored locale, auto-detects ko browser locale without writing storage, and handles blocked storage', () => {
  let writes = 0;
  const emptyStorage = {
    getItem: () => null,
    setItem: () => {
      writes += 1;
    },
  };
  assert.equal(detectLocale({ storage: emptyStorage, navigator: { language: 'ko-KR' } }), 'ko');
  assert.equal(detectLocale({ storage: emptyStorage, navigator: { languages: ['ko'] } }), 'ko');
  assert.equal(detectLocale({ storage: emptyStorage, navigator: { language: 'en-US' } }), 'en');
  assert.equal(detectLocale({ storage: emptyStorage, navigator: { language: 'fr-FR' } }), 'en');
  assert.equal(detectLocale({ storage: emptyStorage, navigator: null }), 'en');
  assert.equal(writes, 0, 'detectLocale must not write to localStorage on initial load');

  const storedEn = { getItem: (k) => (k === STORAGE_KEY ? 'en' : null) };
  assert.equal(detectLocale({ storage: storedEn, navigator: { language: 'ko-KR' } }), 'en');

  const blockedStorage = {
    getItem() {
      throw new Error('SecurityError');
    },
  };
  assert.equal(detectLocale({ storage: blockedStorage, navigator: { language: 'ko-KR' } }), 'ko');
  assert.equal(detectLocale({ storage: blockedStorage, navigator: { language: 'en-US' } }), 'en');
});

test('every data-i18n* key in index.html exists in EN and KO catalogs and target HUD controls are bound', async () => {
  const { readFile } = await import('node:fs/promises');
  const { readAllHudMarkup } = await import('./helpers/hud-markup.js');
  const [{ DISTRICT_MAP_MODAL_HTML }, { CONTROLS_HELP_MODAL_HTML }] = await Promise.all([
    import('../src/district-map-modal.js'),
    import('../src/controls-help-modal.js'),
  ]);
  const html = [
    await readFile(new URL('../index.html', import.meta.url), 'utf8'),
    readAllHudMarkup(),
    DISTRICT_MAP_MODAL_HTML,
    CONTROLS_HELP_MODAL_HTML,
  ].join('\n');

  const attrRe = /data-i18n(?:-(?:html|placeholder|aria-label|title))?="([^"]+)"/g;
  const boundKeys = new Set();
  for (const match of html.matchAll(attrRe)) {
    boundKeys.add(match[1]);
  }
  assert.ok(boundKeys.size > 0, 'Expected data-i18n* bindings in index.html');

  for (const key of boundKeys) {
    assert.ok(key in MESSAGES.en, `Missing MESSAGES.en key referenced by index.html: ${key}`);
    assert.ok(key in MESSAGES.ko, `Missing MESSAGES.ko key referenced by index.html: ${key}`);
    assert.ok(MESSAGES.en[key].trim().length > 0, `Empty MESSAGES.en value for ${key}`);
    assert.ok(MESSAGES.ko[key].trim().length > 0, `Empty MESSAGES.ko value for ${key}`);
  }

  // Confirm every target HUD control has an explicit data-i18n* binding
  const requiredElementPatterns = [
    {
      name: '#motion-toggle',
      re: /<button[^>]*id="motion-toggle"[^>]*data-i18n-title="hud\.motionPause"/,
    },
    { name: '#motion-label', re: /<span[^>]*id="motion-label"[^>]*data-i18n="hud\.motionPause"/ },
    {
      name: '#settings-camera-toggle',
      re: /<button[^>]*id="settings-camera-toggle"[^>]*data-i18n-title="hud\.cameraThirdPersonTitle"/,
    },
    {
      name: '#settings-camera-label',
      re: /<span[^>]*id="settings-camera-label"[^>]*data-i18n="hud\.cameraThirdPerson"/,
    },
    {
      name: '#settings-audio-label',
      re: /<span[^>]*id="settings-audio-label"[^>]*data-i18n="hud\.music"/,
    },
    {
      name: 'hud.settingsSectionWorkspace',
      re: /<div[^>]*class="settings-section-title"[^>]*data-i18n="hud\.settingsSectionWorkspace"/,
    },
    {
      name: 'hud.settingsSectionHelpRecovery',
      re: /<div[^>]*class="settings-section-title"[^>]*data-i18n="hud\.settingsSectionHelpRecovery"/,
    },
    {
      name: '#voice-label',
      re: /<span[^>]*id="voice-label"[^>]*data-i18n="hud\.voice"/,
    },
    {
      name: '#mic-label',
      re: /<span[^>]*id="mic-label"[^>]*data-i18n="hud\.mic"/,
    },
    {
      name: '#settings-quiet-label',
      re: /<span[^>]*id="settings-quiet-label"[^>]*data-i18n="hud\.quietMode"/,
    },
    {
      name: '.settings-tabs',
      re: /<div[^>]*class="settings-tabs"[^>]*role="tablist"[^>]*data-i18n-aria-label="hud\.settingsTabsAria"/,
    },
    {
      name: '#settings-tab-general',
      re: /<button[^>]*id="settings-tab-general"[^>]*data-i18n="hud\.settingsTabGeneral"/,
    },
    {
      name: '#settings-tab-audio',
      re: /<button[^>]*id="settings-tab-audio"[^>]*data-i18n="hud\.settingsTabAudio"/,
    },
    {
      name: '#settings-tab-display',
      re: /<button[^>]*id="settings-tab-display"[^>]*data-i18n="hud\.settingsTabDisplay"/,
    },
    {
      name: '#shortcuts-label',
      re: /<span[^>]*id="shortcuts-label"[^>]*data-i18n="hud\.shortcuts"/,
    },
    {
      name: '#mic-test-label',
      re: /<span[^>]*id="mic-test-label"[^>]*data-i18n="hud\.micTest"/,
    },
    {
      name: '#photo-view-label',
      re: /<span[^>]*id="photo-view-label"[^>]*data-i18n="photo\.thirdPerson"/,
    },
    { name: '#nav-pad-label', re: /<span[^>]*id="nav-pad-label"[^>]*data-i18n="hud\.navPad"/ },
    { name: '#emote-bar', re: /<div[^>]*id="emote-bar"[^>]*data-i18n-aria-label="emote\.barAria"/ },
    {
      name: '.emote-btn[wave]',
      re: /<button[^>]*data-emote="wave"[^>]*data-i18n-aria-label="emote\.waveAria"[^>]*data-i18n-title="emote\.waveAria"/,
    },
    {
      name: '.emote-btn[clap]',
      re: /<button[^>]*data-emote="clap"[^>]*data-i18n-aria-label="emote\.clapAria"[^>]*data-i18n-title="emote\.clapAria"/,
    },
    {
      name: '.emote-btn[cheer]',
      re: /<button[^>]*data-emote="cheer"[^>]*data-i18n-aria-label="emote\.cheerAria"[^>]*data-i18n-title="emote\.cheerAria"/,
    },
    {
      name: '.emote-btn[heart]',
      re: /<button[^>]*data-emote="heart"[^>]*data-i18n-aria-label="emote\.heartAria"[^>]*data-i18n-title="emote\.heartAria"/,
    },
    {
      name: '#map-toggle',
      re: /<button[^>]*id="map-toggle"[^>]*data-i18n-aria-label="map\.openAria"[^>]*data-i18n-title="map\.openAria"/,
    },
    {
      name: '.map-legend',
      re: /<div[^>]*class="map-legend"[^>]*data-i18n-aria-label="map\.legendAria"/,
    },
    {
      name: '.controls turn/tilt/emote',
      re: /data-i18n="controls\.turn"[\s\S]*data-i18n="controls\.tilt"[\s\S]*data-i18n="controls\.emote"/,
    },
    {
      name: '#nav-pad',
      re: /<section[^>]*id="nav-pad"[^>]*data-i18n-aria-label="navPad\.ariaLabel"/,
    },
    { name: '#nav-run-toggle', re: /<button[^>]*id="nav-run-toggle"[^>]*data-i18n="navPad\.run"/ },
    {
      name: '#touch-ptt-label',
      re: /<span[^>]*id="touch-ptt-label"[^>]*data-i18n="touch\.pttHold"/,
    },
    {
      name: '#touch-mode-toggle',
      re: /<button[^>]*id="touch-mode-toggle"[^>]*data-i18n="touch\.modeTapPad"/,
    },
    {
      name: '#controls-help-label',
      re: /<span[^>]*id="controls-help-label"[^>]*data-i18n="hud\.controlsHelp"/,
    },
    {
      name: '#controls-help-title',
      re: /<h2[^>]*id="controls-help-title"[^>]*data-i18n="help\.title"/,
    },
    {
      name: '#mic-mode toggle fallback',
      re: /<option value="toggle" data-i18n="hud\.micModeToggle">Toggle \(V\)<\/option>/,
    },
    {
      name: '#roster-search',
      re: /<input[^>]*id="roster-search"[^>]*data-i18n-placeholder="roster\.searchPlaceholder"[^>]*data-i18n-aria-label="roster\.searchAria"/,
    },
    {
      name: '#map-search',
      re: /<input[^>]*id="map-search"[^>]*data-i18n-placeholder="map\.searchPlaceholder"[^>]*data-i18n-aria-label="map\.searchAria"/,
    },
  ];
  for (const { name, re } of requiredElementPatterns) {
    assert.match(html, re, `Expected i18n binding on ${name} in index.html`);
  }
});

test('accessible names include visible labels in both EN and KO (WCAG 2.2 SC 2.5.3)', async () => {
  for (const locale of ['en', 'ko']) {
    const messages = MESSAGES[locale];
    const toggleAria = messages['locale.toggleAria'];
    assert.ok(
      toggleAria.includes('EN') && toggleAria.includes('KO'),
      `locale.toggleAria in ${locale} must include both EN and KO: ${toggleAria}`,
    );
    assert.ok(
      toggleAria.startsWith('EN / KO'),
      `locale.toggleAria in ${locale} should start with visible label "EN / KO": ${toggleAria}`,
    );

    const settingsLabel = messages['hud.settings'];
    const settingsAria = messages['hud.settingsAria'];
    assert.ok(
      settingsAria.includes(settingsLabel),
      `hud.settingsAria in ${locale} must include hud.settings ("${settingsLabel}"): ${settingsAria}`,
    );
    assert.ok(
      settingsAria.startsWith(settingsLabel),
      `hud.settingsAria in ${locale} should start with hud.settings ("${settingsLabel}"): ${settingsAria}`,
    );

    const emotes = [
      ['emote.waveAria', '1'],
      ['emote.clapAria', '2'],
      ['emote.cheerAria', '3'],
      ['emote.heartAria', '4'],
    ];
    for (const [key, digit] of emotes) {
      const label = messages[key];
      assert.ok(label.includes(digit), `${key} in ${locale} must include "${digit}": ${label}`);
      assert.ok(
        !label.includes(`(${digit})`),
        `${key} in ${locale} must not wrap "${digit}" in parentheses: ${label}`,
      );
    }
  }

  const { readFile } = await import('node:fs/promises');
  const { readAllHudMarkup } = await import('./helpers/hud-markup.js');
  const html = [
    await readFile(new URL('../index.html', import.meta.url), 'utf8'),
    readAllHudMarkup(),
  ].join('\n');
  assert.match(
    html,
    /id="arrival-locale-toggle"[^>]*aria-label="EN \/ KO, switch language between English and Korean"[^>]*data-i18n-aria-label="locale\.toggleAria">\s*<span class="locale-opt" data-lang="en">EN<\/span> <span class="locale-sep" aria-hidden="true">\/<\/span> <span class="locale-opt" data-lang="ko">KO<\/span>/,
  );
  assert.match(
    html,
    /id="hud-locale-toggle"[^>]*aria-label="Language EN \/ KO, switch between English and Korean"[^>]*data-i18n-aria-label="hud\.languageToggleAria">[\s\S]*?<span class="locale-pills"><span class="locale-opt" data-lang="en">EN<\/span><span class="locale-sep" aria-hidden="true">\/<\/span><span class="locale-opt" data-lang="ko">KO<\/span><\/span>/,
  );
  assert.match(
    html,
    /<details id="audio-settings"[^>]*>\s*<summary aria-label="Settings" data-i18n-aria-label="hud\.settingsAria">[\s\S]*?<span class="audio-settings-label" data-i18n="hud\.settings">Settings<\/span>/,
  );
  for (const [emote, label, key, digit] of [
    ['wave', 'Wave 1', 'emote.waveAria', '1'],
    ['clap', 'Clap 2', 'emote.clapAria', '2'],
    ['cheer', 'Cheer 3', 'emote.cheerAria', '3'],
    ['heart', 'Heart 4', 'emote.heartAria', '4'],
  ]) {
    const pattern = new RegExp(
      `data-emote="${emote}"[^>]*aria-label="${label}"[^>]*data-i18n-aria-label="${key}"[^>]*aria-keyshortcuts="${digit}"[^>]*title="${label}"[\\s\\S]*?<kbd aria-hidden="true">${digit}</kbd>`,
    );
    assert.match(html, pattern, `Expected updated markup for emote "${emote}" in index.html`);
  }

  // Standardized binary toggles expose stable noun/toggle labels without mutating aria-label overrides.
  const expectedStableToggleKeys = [
    ['hud.music', 'Music', '음악'],
    ['hud.voice', 'Voice', '음성'],
    ['hud.mic', 'Mic', '마이크'],
    ['hud.shortcuts', 'Keys', '키'],
    ['hud.quietMode', 'Quiet mode', '조용한 모드'],
    ['hud.micTest', 'Mic test', '마이크 테스트'],
    ['hud.motionPause', 'Pause motion', '모션 일시정지'],
    ['hud.cameraThirdPerson', 'Third-person view', '3인칭 시점'],
    ['touch.modeTapPad', 'Tap pad', '탭 패드'],
  ];
  for (const [key, enExpected, koExpected] of expectedStableToggleKeys) {
    assert.equal(MESSAGES.en[key], enExpected, `Expected stable EN label for ${key}`);
    assert.equal(MESSAGES.ko[key], koExpected, `Expected stable KO label for ${key}`);
  }
  for (const locale of ['en', 'ko']) {
    const camLabel = MESSAGES[locale]['hud.cameraThirdPerson'];
    const camTitle = MESSAGES[locale]['hud.cameraThirdPersonTitle'];
    assert.ok(
      camTitle.includes(camLabel),
      `hud.cameraThirdPersonTitle in ${locale} must include hud.cameraThirdPerson`,
    );
  }
  const toggleIdsWithoutAriaLabelOverride = [
    'settings-audio-toggle',
    'voice-toggle',
    'mic-toggle',
    'shortcuts-toggle',
    'settings-quiet-toggle',
    'mic-test-toggle',
    'motion-toggle',
    'settings-camera-toggle',
    'photo-view-toggle',
    'touch-mode-toggle',
  ];
  for (const id of toggleIdsWithoutAriaLabelOverride) {
    const tagMatch = html.match(new RegExp(`<button[^>]*id="${id}"[^>]*>`));
    assert.ok(tagMatch, `Expected <button id="${id}"> in index.html`);
    assert.ok(
      !tagMatch[0].includes('aria-label='),
      `#${id} should not set a mutating/overriding aria-label attribute: ${tagMatch[0]}`,
    );
  }
});

function normalizeLabelText(text) {
  return String(text ?? '')
    .replace(/&amp;/g, '&')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function interpolateMessage(template, params = {}) {
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_match, key) => String(params[key] ?? ''));
}

function extractVisibleControlText(attrs, innerHtml, messages) {
  const selfKey = attrs.match(/\bdata-i18n="([^"]+)"/)?.[1];
  if (selfKey) {
    return messages[selfKey] ?? '';
  }
  const withoutHidden = innerHtml
    .replace(/<(svg|span|kbd|i)\b[^>]*\baria-hidden="true"[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*\baria-hidden="true"[^>]*\/?>/gi, ' ');
  const resolved = withoutHidden.replace(
    /<([a-z0-9-]+)\b[^>]*\bdata-i18n="([^"]+)"[^>]*>[\s\S]*?<\/\1>/gi,
    (_match, _tag, key) => ` ${messages[key] ?? ''} `,
  );
  return resolved.replace(/<[^>]+>/g, ' ');
}

test('all static and dynamic buttons satisfy WCAG 2.2 SC 2.5.3 Label in Name across EN and KO', async () => {
  const { readFile } = await import('node:fs/promises');
  const { readAllHudMarkup } = await import('./helpers/hud-markup.js');
  const [indexHtml, mainSrc] = await Promise.all([
    readFile(new URL('../index.html', import.meta.url), 'utf8'),
    readFile(new URL('../src/main.js', import.meta.url), 'utf8'),
  ]);
  const html = [indexHtml, readAllHudMarkup()].join('\n');

  // 1. Verify #settings-quiet-toggle is always-visible in Settings -> General and uses G211 (no aria-label override).
  const settingsQuietMatch = html.match(/<button\b[^>]*\bid="settings-quiet-toggle"[^>]*>/);
  assert.ok(settingsQuietMatch, 'Expected #settings-quiet-toggle in index.html');
  assert.ok(
    !/settings-phone-action/.test(settingsQuietMatch[0]),
    '#settings-quiet-toggle must remain always visible in Settings -> General',
  );
  assert.ok(
    !/\baria-label=/.test(settingsQuietMatch[0]),
    '#settings-quiet-toggle must not declare aria-label (Technique G211)',
  );
  assert.ok(
    !/\bdata-i18n-aria-label=/.test(settingsQuietMatch[0]),
    '#settings-quiet-toggle must not declare data-i18n-aria-label (Technique G211)',
  );
  assert.ok(
    !/settingsQuietButton\.setAttribute\(['"]aria-label['"]/.test(mainSrc),
    'updateQuietModeUI() must not set aria-label on settingsQuietButton',
  );

  // 2. Scan every <button> and <summary> in index.html that carries data-i18n-aria-label.
  const controlRe = /<(button|summary)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  let checkedStaticControls = 0;
  for (const match of html.matchAll(controlRe)) {
    const [, tag, attrs, inner] = match;
    const ariaKey = attrs.match(/\bdata-i18n-aria-label="([^"]+)"/)?.[1];
    if (!ariaKey) continue;
    const id = attrs.match(/\bid="([^"]+)"/)?.[1] ?? `(${tag}:${ariaKey})`;

    const staticAria = attrs.match(/\baria-label="([^"]+)"/)?.[1];
    if (staticAria !== undefined) {
      assert.equal(
        staticAria,
        MESSAGES.en[ariaKey],
        `Static English aria-label on ${id} should match MESSAGES.en['${ariaKey}']`,
      );
    }

    for (const locale of ['en', 'ko']) {
      const messages = MESSAGES[locale];
      const visibleRaw = extractVisibleControlText(attrs, inner, messages);
      const visibleNorm = normalizeLabelText(visibleRaw);
      if (!visibleNorm) continue;
      const ariaNorm = normalizeLabelText(messages[ariaKey]);
      assert.ok(
        ` ${ariaNorm} `.includes(` ${visibleNorm} `),
        `SC 2.5.3 mismatch on <${tag}> ${id} (${locale}): visible "${visibleNorm}" not found as a standalone phrase in aria-label "${ariaNorm}" (${ariaKey})`,
      );
      if (locale === 'en') checkedStaticControls += 1;
    }
  }
  assert.ok(
    checkedStaticControls >= 10,
    `Expected to validate at least 10 labeled static controls, checked ${checkedStaticControls}`,
  );

  // 2b. Scan every <select> paired with an explicit <label for="..."> across index.html and HUD markup.
  const labelsByFor = new Map();
  for (const labelMatch of html.matchAll(/<label\b([^>]*)>([\s\S]*?)<\/label>/gi)) {
    const [, labelAttrs, labelInner] = labelMatch;
    const forId = labelAttrs.match(/\bfor="([^"]+)"/)?.[1];
    if (forId) {
      labelsByFor.set(forId, { attrs: labelAttrs, inner: labelInner });
    }
  }
  let checkedLabeledSelects = 0;
  for (const selectMatch of html.matchAll(/<select\b([^>]*)>/gi)) {
    const selectAttrs = selectMatch[1];
    const id = selectAttrs.match(/\bid="([^"]+)"/)?.[1];
    if (!id || !labelsByFor.has(id)) continue;
    checkedLabeledSelects += 1;

    const label = labelsByFor.get(id);
    const ariaKey = selectAttrs.match(/\bdata-i18n-aria-label="([^"]+)"/)?.[1];
    const staticAria = selectAttrs.match(/\baria-label="([^"]+)"/)?.[1];
    if (!ariaKey && staticAria === undefined) continue;

    if (ariaKey && staticAria !== undefined) {
      assert.equal(
        staticAria,
        MESSAGES.en[ariaKey],
        `Static English aria-label on #${id} should match MESSAGES.en['${ariaKey}']`,
      );
    }

    const localesToCheck = ariaKey ? ['en', 'ko'] : ['en'];
    for (const locale of localesToCheck) {
      const messages = MESSAGES[locale];
      const visibleRaw = extractVisibleControlText(label.attrs, label.inner, messages);
      const visibleNorm = normalizeLabelText(visibleRaw);
      if (!visibleNorm) continue;
      const ariaText = ariaKey ? messages[ariaKey] : staticAria;
      const ariaNorm = normalizeLabelText(ariaText);
      assert.ok(
        ` ${ariaNorm} `.includes(` ${visibleNorm} `),
        `SC 2.5.3 mismatch on <select> #${id} (${locale}): label "${visibleNorm}" not found as a standalone phrase in aria-label "${ariaNorm}" (${ariaKey ?? 'static aria-label'})`,
      );
    }
  }
  assert.ok(
    checkedLabeledSelects >= 10,
    `Expected to validate at least 10 labeled <select> controls, checked ${checkedLabeledSelects}`,
  );

  // 3. Validate dynamically updated control pairs from src/main.js across EN and KO.
  const dynamicPairs = [
    {
      name: '#camera-toggle / #photo-view-toggle (stable label + tooltip)',
      visibleKey: 'hud.cameraThirdPerson',
      ariaKey: 'hud.cameraThirdPersonTitle',
      requireStart: true,
    },
    {
      name: '#motion-toggle (stable label + tooltip)',
      visibleKey: 'hud.motionPause',
      ariaKey: 'hud.motionPause',
      requireStart: true,
    },
    {
      name: '#photo-toggle',
      visibleKey: 'hud.photoMode',
      ariaKey: 'hud.photoModeAria',
    },
    {
      name: '#photo-shutter (countdown cancel state)',
      visibleKey: 'photo.cancelCountdown',
      ariaKey: 'photo.cancelCountdownAria',
      requireStart: true,
    },
    {
      name: '.roster-mute (mute)',
      visibleKey: 'hud.mutePeer',
      ariaKey: 'hud.mutePeerAria',
      params: { name: 'Mateo' },
    },
    {
      name: '.roster-block (block)',
      visibleKey: 'roster.block',
      ariaKey: 'roster.blockAria',
      params: { name: 'Mateo' },
    },
    {
      name: '.roster-locate',
      visibleKey: 'hud.locate',
      ariaKey: 'hud.locateAria',
      params: { name: 'Mateo' },
    },
    {
      name: '.roster-jump',
      visibleKey: 'teleport.jumpTo',
      ariaKey: 'teleport.jumpToAria',
      params: { name: 'Mateo' },
    },
    {
      name: '.roster-message',
      visibleKey: 'roster.message',
      ariaKey: 'roster.messageAria',
      params: { name: 'Mateo' },
      requireStart: true,
    },
    {
      name: 'deferred-loader retry toast (photo)',
      visibleKey: 'toast.retryAction',
      ariaKey: 'photo.retryLoadAria',
    },
    {
      name: 'deferred-loader retry toast (map)',
      visibleKey: 'toast.retryAction',
      ariaKey: 'map.retryLoadAria',
    },
    {
      name: 'deferred-loader retry toast (help)',
      visibleKey: 'toast.retryAction',
      ariaKey: 'help.retryLoadAria',
    },
    {
      name: 'deferred-loader retry toast (wayfinding)',
      visibleKey: 'toast.retryAction',
      ariaKey: 'wayfinding.retryLoadAria',
    },
    {
      name: 'deferred-loader retry toast (room)',
      visibleKey: 'toast.retryAction',
      ariaKey: 'room.retryLoadAria',
    },
    {
      name: 'deferred-loader retry toast (voice)',
      visibleKey: 'toast.retryAction',
      ariaKey: 'voice.retryLoadAria',
    },
  ];

  for (const locale of ['en', 'ko']) {
    const messages = MESSAGES[locale];
    for (const pair of dynamicPairs) {
      const visible = normalizeLabelText(
        interpolateMessage(messages[pair.visibleKey], pair.params),
      );
      const aria = normalizeLabelText(interpolateMessage(messages[pair.ariaKey], pair.params));
      assert.ok(
        ` ${aria} `.includes(` ${visible} `),
        `SC 2.5.3 mismatch on dynamic control ${pair.name} (${locale}): visible "${visible}" not found as a standalone phrase in aria "${aria}"`,
      );
      if (pair.requireStart) {
        assert.ok(
          aria.startsWith(visible),
          `SC 2.5.3 best practice on ${pair.name} (${locale}): aria "${aria}" should start with visible "${visible}"`,
        );
      }
    }

    // Confirm leading-substring alignment for the static G208 controls as well.
    const leadingStaticChecks = [
      ['#arrival-locale-toggle', 'EN / KO', messages['locale.toggleAria']],
      [
        '#hud-locale-toggle',
        `${messages['hud.language']} EN / KO`,
        messages['hud.languageToggleAria'],
      ],
      ['#photo-shutter', messages['photo.shutter'], messages['photo.shutterAria']],
      [
        '#photo-shutter (Space badge)',
        `${messages['photo.shutter']} Space`,
        messages['photo.shutterAria'],
      ],
      [
        '#photo-shutter (Enter badge)',
        `${messages['photo.shutter']} Enter`,
        messages['photo.shutterAriaEnter'],
      ],
      ['#photo-exit', messages['photo.exit'], messages['photo.exitAria']],
    ];
    for (const [name, visibleRaw, ariaRaw] of leadingStaticChecks) {
      const visible = normalizeLabelText(visibleRaw);
      const aria = normalizeLabelText(ariaRaw);
      assert.ok(
        aria.startsWith(visible),
        `SC 2.5.3 best practice on ${name} (${locale}): aria "${aria}" should start with visible "${visible}"`,
      );
    }
  }
});

function extractPlaceholders(str) {
  return [...str.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]).sort();
}

test('EN and KO message catalogs have identical placeholders and clean single-language copy', () => {
  for (const key of Object.keys(MESSAGES.en)) {
    const enVal = MESSAGES.en[key];
    const koVal = MESSAGES.ko[key];
    assert.ok(typeof enVal === 'string' && enVal.trim().length > 0, `Empty MESSAGES.en[${key}]`);
    assert.ok(typeof koVal === 'string' && koVal.trim().length > 0, `Empty MESSAGES.ko[${key}]`);
    assert.ok(!HANGUL.test(enVal), `Hangul leaked in MESSAGES.en[${key}]: ${enVal}`);
    assert.deepEqual(
      extractPlaceholders(koVal),
      extractPlaceholders(enVal),
      `Placeholder mismatch for MESSAGES key "${key}"`,
    );
    assert.ok(HANGUL.test(koVal), `Expected Korean copy in MESSAGES.ko[${key}]: ${koVal}`);
    assert.ok(
      !koVal
        .split(' · ')
        .some(
          (seg) =>
            !HANGUL.test(seg) && /[A-Za-z]{2,}\s+[A-Za-z]{2,}/.test(seg) && seg !== 'Plaza Fit',
        ),
      `Mixed EN/KO concatenation in MESSAGES.ko[${key}]: ${koVal}`,
    );
  }
});

test('index.html data-i18n* attributes resolve in EN/KO and cover all static HUD controls', async () => {
  const { readFile } = await import('node:fs/promises');
  const [
    { DISTRICT_MAP_MODAL_HTML },
    { CONTROLS_HELP_MODAL_HTML },
    { HUD_SHELL_HTML, PHOTO_SHELL_HTML },
  ] = await Promise.all([
    import('../src/district-map-modal.js'),
    import('../src/controls-help-modal.js'),
    import('../src/hud-shell.js'),
  ]);
  const html = [
    await readFile(new URL('../index.html', import.meta.url), 'utf8'),
    HUD_SHELL_HTML,
    PHOTO_SHELL_HTML,
    DISTRICT_MAP_MODAL_HTML,
    CONTROLS_HELP_MODAL_HTML,
  ].join('\n');

  const attrPattern = /data-i18n(?:-(?:html|placeholder|aria-label|title))?="([^"]+)"/g;
  const referencedKeys = [...html.matchAll(attrPattern)].map((m) => m[1]);
  assert.ok(
    referencedKeys.length >= 60,
    `Expected comprehensive data-i18n* coverage in index.html, found ${referencedKeys.length}`,
  );
  for (const key of referencedKeys) {
    assert.ok(key in MESSAGES.en, `index.html references undefined MESSAGES.en key "${key}"`);
    assert.ok(key in MESSAGES.ko, `index.html references undefined MESSAGES.ko key "${key}"`);
  }

  // Every static aria-label/title outside dynamic #chat-toggle must have a matching data-i18n-* attribute.
  const tagPattern = /<([a-zA-Z0-9-]+)\b([^>]*)>/g;
  for (const match of html.matchAll(tagPattern)) {
    const attrs = match[2];
    if (/\bid="chat-toggle"/.test(attrs)) continue;
    if (/\baria-label="[^"]+"/.test(attrs)) {
      assert.ok(
        /\bdata-i18n-aria-label="[^"]+"/.test(attrs),
        `Element with aria-label is missing data-i18n-aria-label: <${match[1]}${attrs}>`,
      );
    }
    if (/\btitle="[^"]+"/.test(attrs)) {
      assert.ok(
        /\bdata-i18n-title="[^"]+"/.test(attrs),
        `Element with title is missing data-i18n-title: <${match[1]}${attrs}>`,
      );
    }
  }

  // Verify the .controls hint bar has no bare untranslated English words outside <kbd> and data-i18n spans.
  const controlsMatch = html.match(/<div class="controls plaque"[^>]*>([\s\S]*?)<\/div>/);
  assert.ok(controlsMatch, 'Expected .controls bar in index.html');
  const controlsBare = controlsMatch[1]
    .replace(/<kbd>[\s\S]*?<\/kbd>/g, '')
    .replace(/<span[^>]*data-i18n="[^"]+"[^>]*>[\s\S]*?<\/span>/g, '')
    .replace(/<span[^>]*id="look-hint"[^>]*>[\s\S]*?<\/span>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[·–\s]+/g, '');
  assert.equal(
    controlsBare,
    '',
    `Untranslated bare text remained in .controls bar: "${controlsBare}"`,
  );

  // Verify intentional Spanish branding with lang="es" is preserved.
  assert.ok(html.includes('lang="es"><span></span> DÍA DE MUERTOS <span></span>'));
  assert.ok(html.includes('<span lang="es">01 / PUENTE DE FLORES</span>'));
  assert.ok(html.includes('lang="es">TIERRA DE LOS MUERTOS</div>'));
});

test('guarded HUD source files do not regress to hardcoded English or mixed-language copy', async () => {
  const { readFile } = await import('node:fs/promises');
  const [mainSrc, hudSrc, transitSrc, voiceSrc, districtMapSrc] = await Promise.all([
    readFile(new URL('../src/main.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/hud-session.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/transit.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/voice.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/district-map.js', import.meta.url), 'utf8'),
  ]);

  const forbiddenMainPatterns = [
    "'Pause motion'",
    "'Resume motion'",
    "'Tap pad'",
    "'Joystick'",
    "'Invite link copied'",
    "'Copy room URL'",
    "'Waypoint reached'",
    "'Muted locally'",
    "'same level'",
    "'Exploring district'",
    'Stop requested · 하차',
    'Stop request canceled · 하차',
    'At platform · 승강장',
    'Riding transit · 탑승',
    'Reduced motion · 모션 감소 중',
    "'the next station'",
    'Press [E] to go directly to',
    'station: dest.name',
    'Request stop · Next:',
    'Microphone paused while reconnecting.',
    'Microphone unavailable while reconnecting.',
    'Reconnected at Marigold Bridge',
    'Unable to reconnect to the district.',
    'micStatus.textContent ===',
  ];

  const forbiddenByFile = [
    ['src/main.js', mainSrc, forbiddenMainPatterns],
    ['src/hud-session.js', hudSrc, forbiddenMainPatterns],
    ['src/transit.js', transitSrc, ['Next trolley in ', 'Arrives in ']],
    [
      'src/voice.js',
      voiceSrc,
      ['Microphone unavailable while reconnecting.', "'Default microphone'"],
    ],
    [
      'src/district-map.js',
      districtMapSrc,
      [
        'All districts (',
        "'Cable Car Terminal'",
        "'Trolley Station'",
        "'Clear Waypoint'",
        "'Set Waypoint'",
        "'Online · Visitor'",
        'Nearest transit: ',
        'Visitors (',
        "player.own ? ' (you)'",
        "'Every item in this filter has been discovered!'",
      ],
    ],
  ];

  for (const [fileName, source, patterns] of forbiddenByFile) {
    for (const pattern of patterns) {
      assert.ok(
        !source.includes(pattern),
        `Hardcoded or mixed-language HUD copy regressed in ${fileName}: found "${pattern}"`,
      );
    }
  }

  // Verify applyLocale handles data-i18n-title and refreshes dynamic HUD state.
  assert.ok(
    mainSrc.includes('[data-i18n-title]'),
    'applyLocale() must update [data-i18n-title] attributes',
  );
  assert.ok(
    hudSrc.includes('districtMap?.refreshLocale?.()'),
    'applyHudLocale() must refresh districtMap locale state',
  );
  const applyLocaleMatch = mainSrc.match(/function applyLocale\(\)\s*\{[\s\S]*?\n\}/);
  assert.ok(applyLocaleMatch, 'expected applyLocale() function in src/main.js');
  const applyLocaleBody = applyLocaleMatch[0];
  assert.equal(
    (applyLocaleBody.match(/\bupdateMotionButton\(\)/g) ?? []).length,
    1,
    'applyLocale() must call updateMotionButton() exactly once',
  );
  const applyHudLocaleMatch = hudSrc.match(/function applyHudLocale\(\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(applyHudLocaleMatch, 'expected applyHudLocale() function in src/hud-session.js');
  const applyHudLocaleBody = applyHudLocaleMatch[0];
  assert.equal(
    (applyHudLocaleBody.match(/districtMap\?\.refreshLocale\?\.\(\)/g) ?? []).length,
    1,
    'applyHudLocale() must call districtMap?.refreshLocale?.() exactly once',
  );
  assert.ok(
    applyHudLocaleBody.includes('updatePresence({ syncMap: false })'),
    'applyLocale() must call updatePresence({ syncMap: false }) so refreshLocale() owns visitor sync',
  );
  assert.ok(
    !hudSrc.includes('nameEl: name'),
    'visitorRow() must store the nameEl DOM element, not global window.name',
  );
  assert.ok(
    hudSrc.includes("t('toast.disembarkTitle', { station: localizeStation(dest) })"),
    'disembarkRider() must localize dest via localizeStation(dest)',
  );
  assert.ok(
    hudSrc.includes("t('toast.reducedMotionTitle')") &&
      hudSrc.includes('characterShortcutsEnabled && !coarsePointer.matches') &&
      hudSrc.includes("'toast.reducedMotionTransitDetail'") &&
      hudSrc.includes("'toast.reducedMotionTransitPromptDetail'"),
    'reduced-motion transit toast must localize title/detail and gate [E] hint on shortcuts + pointer',
  );
});

test('transit wait ETA labels localize cleanly in both EN and KO', async () => {
  const THREE = await import('three');
  const { createTransitSystem } = await import('../src/transit.js');
  const prevLocale = getLocale();
  const scene = new THREE.Scene();
  const sys = createTransitSystem(scene);
  sys.update(0, 0.016);
  scene.updateMatrixWorld(true);

  const firstStation = district.transit.trolley.stations[0];
  try {
    setLocale('en');
    const enWait = sys
      .nearestBoardable(
        firstStation.platform[0],
        firstStation.platform[1],
        firstStation.platform[2],
      )
      .find((m) => m.kind === 'trolley' && !m.boardable);
    assert.ok(enWait, 'expected a waiting trolley match at t=0');
    assert.ok(!HANGUL.test(enWait.label), `Hangul leaked in EN trolley ETA: ${enWait.label}`);
    assert.ok(enWait.label.includes('Next trolley in'), `Unexpected EN ETA label: ${enWait.label}`);

    setLocale('ko');
    const koWait = sys
      .nearestBoardable(
        firstStation.platform[0],
        firstStation.platform[1],
        firstStation.platform[2],
      )
      .find((m) => m.kind === 'trolley' && !m.boardable);
    assert.ok(koWait, 'expected a waiting trolley match at t=0 in KO');
    assert.ok(HANGUL.test(koWait.label), `Expected Korean trolley ETA: ${koWait.label}`);
    assert.ok(
      !koWait.label.includes('Next trolley in'),
      `English leaked in KO trolley ETA: ${koWait.label}`,
    );
  } finally {
    setLocale(prevLocale);
  }
});

test('District Map cross-tab, transit, and filter search hint keys have EN and KO parity', () => {
  const keys = [
    'map.searchNoMatchesOther',
    'map.visitorsNoMatchesOther',
    'map.searchNoMatchesFilteredSingular',
    'map.searchNoMatchesFilteredPlural',
    'map.searchMatchTransitSingular',
    'map.searchMatchTransitPlural',
  ];
  for (const key of keys) {
    assert.ok(MESSAGES.en[key], `Missing MESSAGES.en['${key}']`);
    assert.ok(MESSAGES.ko[key], `Missing MESSAGES.ko['${key}']`);
    assert.ok(!HANGUL.test(MESSAGES.en[key]), `Hangul leaked in MESSAGES.en['${key}']`);
    assert.ok(HANGUL.test(MESSAGES.ko[key]), `Expected Korean copy in MESSAGES.ko['${key}']`);
  }
  const prevLocale = getLocale();
  try {
    setLocale('en');
    assert.ok(t('map.searchNoMatchesOther', { targets: 'Visitors (2)' }).includes('Visitors (2)'));
    assert.ok(t('map.searchMatchTransitPlural', { count: 3 }).includes('3'));
    setLocale('ko');
    assert.ok(t('map.searchNoMatchesOther', { targets: '방문자 (2)' }).includes('방문자 (2)'));
    assert.ok(t('map.searchMatchTransitPlural', { count: 3 }).includes('3'));
  } finally {
    setLocale(prevLocale);
  }
});

test('top-bar Invite pill and solo-room empty-state keys have EN and KO parity and Label-in-Name alignment', () => {
  const keys = [
    'hud.invite',
    'hud.inviteAria',
    'solo.bannerRegionAria',
    'solo.welcomeTitle',
    'solo.welcomeSubtitle',
    'solo.rosterCopy',
    'solo.copyInvite',
    'solo.exploreMap',
    'solo.dismiss',
  ];
  for (const key of keys) {
    assert.ok(MESSAGES.en[key], `Missing MESSAGES.en['${key}']`);
    assert.ok(MESSAGES.ko[key], `Missing MESSAGES.ko['${key}']`);
    assert.ok(!HANGUL.test(MESSAGES.en[key]), `Hangul leaked in MESSAGES.en['${key}']`);
    assert.ok(HANGUL.test(MESSAGES.ko[key]), `Expected Korean copy in MESSAGES.ko['${key}']`);
  }
  for (const locale of ['en', 'ko']) {
    const visible = normalizeLabelText(MESSAGES[locale]['hud.invite']);
    const aria = normalizeLabelText(MESSAGES[locale]['hud.inviteAria']);
    assert.ok(
      aria.startsWith(visible),
      `hud.inviteAria (${locale}) must start with visible hud.invite ("${visible}"): "${aria}"`,
    );
  }
});

test('chat DM target, Nearby scope, and returned-to-public status keys have EN and KO parity', () => {
  const keys = [
    'chat.inputAria',
    'chat.mentionSuggestionsAria',
    'chat.dmTarget',
    'chat.returnedToPublic',
    'chat.scopeAria',
    'chat.scopeRoom',
    'chat.scopeNearby',
    'chat.scopeNearbyAria',
    'chat.scopeRoomAnnounce',
    'chat.scopeNearbyAnnounce',
    'chat.nearbyBadge',
    'chat.nearbyInputPlaceholder',
    'chat.nearbyInputAria',
    'chat.nearbyEmptyStatus',
    'chat.returnedToNearby',
  ];
  for (const key of keys) {
    assert.ok(MESSAGES.en[key], `Missing MESSAGES.en['${key}']`);
    assert.ok(MESSAGES.ko[key], `Missing MESSAGES.ko['${key}']`);
    assert.ok(!HANGUL.test(MESSAGES.en[key]), `Hangul leaked in MESSAGES.en['${key}']`);
    assert.ok(HANGUL.test(MESSAGES.ko[key]), `Expected Korean copy in MESSAGES.ko['${key}']`);
  }
  const prevLocale = getLocale();
  try {
    setLocale('en');
    assert.equal(t('chat.inputAria'), 'Message');
    assert.equal(t('chat.dmTarget', { name: 'Sol' }), 'Direct message to Sol');
    assert.equal(t('chat.returnedToPublic'), 'Returned to public chat');
    assert.equal(t('chat.scopeNearby', { count: 3 }), 'Nearby (3)');
    assert.equal(t('chat.nearbyBadge'), 'Nearby');
    assert.equal(t('chat.nearbyEmptyStatus', { metres: 12 }), 'No visitors are within 12 m.');
    setLocale('ko');
    assert.equal(t('chat.inputAria'), '메시지');
    assert.equal(t('chat.dmTarget', { name: 'Sol' }), 'Sol에게 귓속말');
    assert.ok(HANGUL.test(t('chat.returnedToPublic')));
    assert.equal(t('chat.scopeNearby', { count: 3 }), '주변 (3)');
    assert.equal(t('chat.nearbyBadge'), '주변');
    assert.ok(HANGUL.test(t('chat.nearbyEmptyStatus', { metres: 12 })));
  } finally {
    setLocale(prevLocale);
  }
});

test('compacted spots, NPCs, events, and alebrijes localize cleanly in EN before loadDistrictKo() and in KO after loadDistrictKo()', async () => {
  const koPayload = {
    events: Object.fromEntries(
      district.events.map((e) => [e.id, { title: e.title, detail: e.detail }]),
    ),
    alebrijes: Object.fromEntries(
      district.alebrijes.map((a) => [a.id, { name: a.name, lore: a.lore }]),
    ),
  };
  const strippedSpots = district.spots.map(
    ({ name: _n, subtitle: _s, action: _a, ...rest }) => rest,
  );
  const strippedNpcs = district.npcs.map(({ role: _r, lines: _l, ...rest }) => rest);
  const strippedEvents = district.events.map(({ title: _t, detail: _d, ...rest }) => rest);
  const strippedAlebrijes = district.alebrijes.map(({ name: _n, lore: _l, ...rest }) => rest);

  registerDistrictKoData(null);
  assert.equal(hasDistrictKoData(), false);

  try {
    // Before Korean district copy loads: EN localization works and KO event/alebrije/search lookups never throw.
    for (const spot of strippedSpots) {
      assert.ok(localizeSpot(spot, 'en').name.length > 0);
      assert.ok(localizeSpot(spot, 'ko').name.length > 0);
    }
    for (const npc of strippedNpcs) {
      const en = localizeNpc(npc, 'en');
      assert.ok(en.role.length > 0 && en.lines.length > 0);
      const koFallback = localizeNpc(npc, 'ko');
      assert.equal(typeof koFallback.role, 'string');
      assert.equal(Array.isArray(koFallback.lines), true);
    }
    for (const ev of strippedEvents) {
      const en = localizeEvent(ev, 'en');
      assert.ok(en.title.length > 0 && en.detail.length > 0);
      assert.equal(matchesEventSearch(ev, en.title), true);
      const koBefore = localizeEvent(ev, 'ko');
      assert.ok(koBefore.title.length > 0, `Expected non-empty KO fallback title for ${ev.id}`);
      assert.ok(koBefore.detail.length > 0, `Expected non-empty KO fallback detail for ${ev.id}`);
    }
    for (const al of strippedAlebrijes) {
      const en = localizeAlebrije(al, 'en');
      assert.ok(en.name.length > 0 && en.lore.length > 0);
      assert.equal(matchesAlebrijeSearch(al, en.name), true);
      const koBefore = localizeAlebrije(al, 'ko');
      assert.ok(koBefore.name.length > 0, `Expected non-empty KO fallback name for ${al.id}`);
      assert.ok(koBefore.lore.length > 0, `Expected non-empty KO fallback lore for ${al.id}`);
    }

    // loadDistrictKo retries transient failures up to the configured cap and clears failed promise cache so a subsequent retry succeeds.
    let attempts = 0;
    await assert.rejects(
      () =>
        loadDistrictKo(
          async () => {
            attempts += 1;
            throw new Error('simulated district-ko failure');
          },
          { retryDelayMs: 0 },
        ),
      /simulated district-ko failure/,
    );
    assert.equal(attempts, 3);
    assert.equal(hasDistrictKoData(), false);

    const loaded = await loadDistrictKo(
      async () => {
        attempts += 1;
        return koPayload;
      },
      { retryDelayMs: 0 },
    );
    assert.equal(attempts, 4);
    assert.equal(loaded, koPayload);
    assert.equal(hasDistrictKoData(), true);

    // Subsequent call returns cached data without re-invoking loader.
    const cached = await loadDistrictKo(
      async () => {
        attempts += 1;
        throw new Error('should not re-fetch cached district-ko');
      },
      { retryDelayMs: 0 },
    );
    assert.equal(attempts, 4);
    assert.equal(cached, koPayload);

    // After loadDistrictKo(): every stripped NPC uses loaded NPC_KO overlay and every event/alebrije matches full Korean copy.
    for (let i = 0; i < strippedNpcs.length; i++) {
      const ko = localizeNpc(strippedNpcs[i], 'ko');
      assert.equal(ko.role, NPC_KO[strippedNpcs[i].id].role);
      assert.deepEqual(ko.lines, NPC_KO[strippedNpcs[i].id].lines);
    }
    for (let i = 0; i < strippedEvents.length; i++) {
      const ko = localizeEvent(strippedEvents[i], 'ko');
      assert.ok(HANGUL.test(ko.title), `Expected Korean title for ${strippedEvents[i].id}`);
      assert.equal(ko.detail, district.events[i].detail);
      assert.equal(matchesEventSearch(strippedEvents[i], ko.title), true);
    }
    for (let i = 0; i < strippedAlebrijes.length; i++) {
      const ko = localizeAlebrije(strippedAlebrijes[i], 'ko');
      assert.ok(
        HANGUL.test(ko.name),
        `Expected Korean alebrije name for ${strippedAlebrijes[i].id}`,
      );
      assert.equal(ko.name, district.alebrijes[i].name);
      assert.equal(ko.lore, district.alebrijes[i].lore);
      assert.equal(matchesAlebrijeSearch(strippedAlebrijes[i], ko.name), true);
    }
  } finally {
    registerDistrictKoData(null);
  }
});

test('localizeEvent provides non-empty fallbacks before any locale chunk loads and loadDistrictKo recovers or falls back to EN', async () => {
  const prevLocale = getLocale();
  const strippedEvents = district.events.map(({ title: _t, detail: _d, ...rest }) => rest);
  const koPayload = {
    events: Object.fromEntries(
      district.events.map((e) => [e.id, { title: e.title, detail: e.detail }]),
    ),
    alebrijes: {},
  };

  try {
    // 1. Before any locale data or district-ko loads: humanized ev.id or district fallback prevents blank titles.
    registerDistrictKoData(null);
    registerLocaleData(null);
    assert.equal(hasLocaleData('en'), false);
    for (const ev of strippedEvents) {
      const koEmpty = localizeEvent(ev, 'ko');
      assert.ok(
        koEmpty.title.length > 0,
        `Expected non-empty humanized title for ${ev.id} before locale data loads`,
      );
      const enEmpty = localizeEvent(ev, 'en');
      assert.ok(
        enEmpty.title.length > 0,
        `Expected non-empty humanized EN title for ${ev.id} before locale data loads`,
      );
    }
    assert.equal(
      localizeEvent({ id: '', district: 'Marigold Bridge' }, 'ko').title,
      'Marigold Bridge',
    );

    // 2. Transient fetch errors recover automatically within bounded retries.
    let transientAttempts = 0;
    const recovered = await loadDistrictKo(
      async () => {
        transientAttempts += 1;
        if (transientAttempts < 3) {
          throw new Error(`transient failure ${transientAttempts}`);
        }
        return koPayload;
      },
      { maxRetries: 2, retryDelayMs: 0 },
    );
    assert.equal(transientAttempts, 3);
    assert.equal(recovered, koPayload);
    assert.equal(hasDistrictKoData(), true);

    // 3. Exhausted retries in Korean locale clear cache, load EVENT_EN, and notify listeners.
    registerDistrictKoData(null);
    registerLocaleData(null);
    setLocale('ko');
    let notifications = 0;
    const unsubscribe = subscribe(() => {
      notifications += 1;
    });
    try {
      let exhaustedAttempts = 0;
      await assert.rejects(
        () =>
          loadDistrictKo(
            async () => {
              exhaustedAttempts += 1;
              throw new Error('persistent district-ko failure');
            },
            { maxRetries: 2, retryDelayMs: 0 },
          ),
        /persistent district-ko failure/,
      );
      assert.equal(exhaustedAttempts, 3);
      assert.equal(hasDistrictKoData(), false);

      // Wait for triggered loadLocaleData('en') and notifyListeners() microtasks.
      for (let i = 0; i < 40 && (!hasLocaleData('en') || notifications === 0); i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert.equal(hasLocaleData('en'), true, 'Expected English locale data fallback to load');
      assert.ok(notifications > 0, 'Expected Korean listeners to refresh after EN fallback loads');

      for (const ev of strippedEvents) {
        const fallback = localizeEvent(ev, 'ko');
        assert.ok(
          fallback.title.length > 0,
          `Expected non-empty title after district-ko failure for ${ev.id}`,
        );
        assert.ok(
          fallback.detail.length > 0,
          `Expected non-empty detail after district-ko failure for ${ev.id}`,
        );
      }
    } finally {
      unsubscribe();
    }
  } finally {
    registerDistrictKoData(null);
    await loadAllLocaleData();
    setLocale(prevLocale);
  }
});

test('matchesSpotSearch and matchesEventSearch return results for cultural EN and KO queries', () => {
  const koPayload = {
    events: Object.fromEntries(
      district.events.map((e) => [e.id, { title: e.title, detail: e.detail }]),
    ),
    alebrijes: {},
  };
  const strippedSpots = district.spots.map(
    ({ name: _n, subtitle: _s, action: _a, ...rest }) => rest,
  );
  const strippedEvents = district.events.map(({ title: _t, detail: _d, ...rest }) => rest);

  registerDistrictKoData(koPayload);
  try {
    const culturalQueries = [
      'pan de muerto',
      'churro',
      '츄러스',
      'mariachi',
      '마리아치',
      'cocoa',
      '핫초코',
      'slide',
      '슬라이드',
      'workout',
      '운동',
    ];
    for (const query of culturalQueries) {
      const spotHits = strippedSpots.filter((spot) => matchesSpotSearch(spot, query));
      assert.ok(
        spotHits.length > 0,
        `Expected matchesSpotSearch to find landmarks for cultural query "${query}"`,
      );
    }

    for (const query of ['pan de muerto', 'mariachi', '마리아치', '핫초코']) {
      const eventHits = strippedEvents.filter((ev) => matchesEventSearch(ev, query));
      assert.ok(
        eventHits.length > 0,
        `Expected matchesEventSearch to find events by detail for query "${query}"`,
      );
    }
  } finally {
    registerDistrictKoData(null);
  }
});

test('loadNpcDialogue lazily loads EN/KO NPC dialogue, deduplicates in-flight calls, clears failed cache, and guards stale resets', async () => {
  const strippedNpcs = district.npcs.map(({ role: _r, lines: _l, ...rest }) => rest);
  registerNpcDialogue(null);
  assert.equal(hasNpcDialogue('en'), false);
  assert.equal(hasNpcDialogue('ko'), false);
  assert.equal(hasNpcDialogue('all'), false);

  try {
    // Before dialogue loads: compact role is still localized, while lines is [] and context is undefined.
    for (const npc of strippedNpcs) {
      const en = localizeNpc(npc, 'en');
      const ko = localizeNpc(npc, 'ko');
      assert.equal(en.role, NPC_EN[npc.id].role);
      assert.deepEqual(en.lines, []);
      assert.equal(en.context, undefined);
      assert.equal(ko.role, NPC_KO[npc.id].role);
      assert.deepEqual(ko.lines, []);
      assert.equal(ko.context, undefined);
    }

    // Failed load clears in-flight cache so subsequent retry succeeds.
    let attempts = 0;
    await assert.rejects(
      () =>
        loadNpcDialogue('ko', async () => {
          attempts += 1;
          throw new Error('simulated npc-dialogue-ko failure');
        }),
      /simulated npc-dialogue-ko failure/,
    );
    assert.equal(attempts, 1);
    assert.equal(hasNpcDialogue('ko'), false);

    // Concurrent calls share a single in-flight promise.
    let resolveKo;
    const koPending = new Promise((resolve) => {
      resolveKo = resolve;
    });
    const p1 = loadNpcDialogue('ko', () => {
      attempts += 1;
      return koPending;
    });
    const p2 = loadNpcDialogue('ko', () => {
      attempts += 1;
      throw new Error('should deduplicate concurrent loadNpcDialogue calls');
    });
    assert.equal(p1, p2);
    assert.equal(attempts, 2);
    resolveKo({ NPC_DIALOGUE_KO });
    await p1;
    assert.equal(hasNpcDialogue('ko'), true);
    assert.equal(hasNpcDialogue('en'), false);

    // Generation guard ignores stale resolution after reset.
    let resolveStaleEn;
    const staleEnPromise = loadNpcDialogue(
      'en',
      () =>
        new Promise((resolve) => {
          resolveStaleEn = resolve;
        }),
    );
    registerNpcDialogue('en', null);
    resolveStaleEn({ NPC_DIALOGUE_EN });
    await staleEnPromise;
    assert.equal(hasNpcDialogue('en'), false);

    // Default dynamic import loader populates all 85 EN NPCs.
    await loadNpcDialogue('en');
    assert.equal(hasNpcDialogue('en'), true);
    assert.equal(hasNpcDialogue('all'), true);

    for (const npc of strippedNpcs) {
      const en = localizeNpc(npc, 'en');
      const ko = localizeNpc(npc, 'ko');
      assert.deepEqual(en.lines, NPC_EN[npc.id].lines);
      assert.deepEqual(en.context, NPC_EN[npc.id].context);
      assert.deepEqual(ko.lines, NPC_KO[npc.id].lines);
      assert.deepEqual(ko.context, NPC_KO[npc.id].context);
    }
  } finally {
    registerNpcDialogue('en', NPC_DIALOGUE_EN);
    registerNpcDialogue('ko', NPC_DIALOGUE_KO);
  }
});

test('localizeNpc preserves fallback lines when compact role metadata loads before dialogue without leaking Hangul into EN', () => {
  const npc = district.npcs[0];
  const strippedNpc = { id: npc.id, name: npc.name };
  const npcWithCustomLines = { id: npc.id, name: npc.name, lines: ['Fallback line 1'] };
  registerNpcDialogue(null);

  try {
    // Compact role metadata is already registered (overlay exists, dialogue does not):
    // def.lines fallback must still work for both KO and EN.
    assert.deepEqual(localizeNpc(npcWithCustomLines, 'ko').lines, ['Fallback line 1']);
    assert.deepEqual(localizeNpc(npcWithCustomLines, 'en').lines, ['Fallback line 1']);

    // When EN dialogue is loaded but KO dialogue is not, KO falls back to EN dialogue lines.
    registerNpcDialogue('en', NPC_DIALOGUE_EN);
    assert.deepEqual(localizeNpc(strippedNpc, 'ko').lines, NPC_DIALOGUE_EN[npc.id].lines);
    assert.deepEqual(localizeNpc(npcWithCustomLines, 'ko').lines, ['Fallback line 1']);

    // When KO dialogue is loaded but EN dialogue is not, EN must never fall back to KO lines.
    registerNpcDialogue(null);
    registerNpcDialogue('ko', NPC_DIALOGUE_KO);
    const enFallback = localizeNpc(strippedNpc, 'en');
    assert.deepEqual(enFallback.lines, []);
    assert.ok(!HANGUL.test(enFallback.role), `Hangul leaked in EN role: ${enFallback.role}`);
  } finally {
    registerNpcDialogue('en', NPC_DIALOGUE_EN);
    registerNpcDialogue('ko', NPC_DIALOGUE_KO);
  }
});

test('setLocale prefetches NPC dialogue only when dialogue is already active and notifies listeners on resolve', async () => {
  const prevLocale = getLocale();
  registerNpcDialogue(null);
  const events = [];
  const unsubscribe = subscribe((loc) => events.push(loc));

  try {
    // Inactive (e.g. arrival screen before approaching any NPC): toggling locale must not load dialogue.
    setLocale('en');
    setLocale('ko');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(hasNpcDialogue('en'), false);
    assert.equal(hasNpcDialogue('ko'), false);

    // Active (previous locale dialogue loaded): switching locale prefetches next locale and notifies listeners.
    setLocale('en');
    registerNpcDialogue('en', NPC_DIALOGUE_EN);
    events.length = 0;
    setLocale('ko');
    assert.deepEqual(events, ['ko']);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(hasNpcDialogue('ko'), true);
    assert.deepEqual(events, ['ko', 'ko']);

    // Active (previous locale dialogue in-flight): switching locale prefetches next locale too.
    registerNpcDialogue(null);
    setLocale('en');
    let resolveEn;
    const pendingEn = loadNpcDialogue(
      'en',
      () =>
        new Promise((resolve) => {
          resolveEn = resolve;
        }),
    );
    events.length = 0;
    setLocale('ko');
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(hasNpcDialogue('ko'), true);
    assert.deepEqual(events, ['ko', 'ko']);
    resolveEn({ NPC_DIALOGUE_EN });
    await pendingEn;
  } finally {
    unsubscribe();
    registerNpcDialogue('en', NPC_DIALOGUE_EN);
    registerNpcDialogue('ko', NPC_DIALOGUE_KO);
    setLocale(prevLocale);
  }
});

test('paused-motion platform notice, warp toast, and riding fallback localize cleanly in EN and KO', () => {
  const prevLocale = getLocale();
  try {
    setLocale('en');
    const enNotice = t('transit.pausedPlatformNotice', { station: 'Estación Central' });
    assert.equal(enNotice, 'Estación Central · Motion paused, use instant travel');
    assert.doesNotMatch(enNotice, /\d+s/);
    assert.equal(
      t('toast.platformWarpTitle', { station: 'Estación Norte' }),
      'Arrived · Estación Norte',
    );
    assert.ok(t('toast.platformWarpDetail').length > 0);
    assert.equal(
      t('prompt.teleportToStation', { station: t('transit.nextStationFallback') }),
      'Go to the next station',
    );

    setLocale('ko');
    const koNotice = t('transit.pausedPlatformNotice', { station: '중앙역' });
    assert.ok(HANGUL.test(koNotice));
    assert.doesNotMatch(koNotice, /\d+초/);
    assert.ok(HANGUL.test(t('toast.platformWarpTitle', { station: '북쪽 성소역' })));
    assert.ok(HANGUL.test(t('toast.platformWarpDetail')));
    const koFallbackPrompt = t('prompt.teleportToStation', {
      station: t('transit.nextStationFallback'),
    });
    assert.equal(koFallbackPrompt, '다음 승강장로 바로 이동');
    assert.ok(!koFallbackPrompt.includes('Next Station'));

    setLocale('en');
    assert.equal(t('photo.cancelCountdown'), 'Cancel');
    assert.ok(t('photo.cancelCountdownAria').startsWith('Cancel'));
    assert.ok(t('photo.errorLoadTitle').length > 0 && !HANGUL.test(t('photo.errorLoadTitle')));
    assert.ok(t('photo.errorLoadDetail').length > 0 && !HANGUL.test(t('photo.errorLoadDetail')));

    setLocale('ko');
    assert.equal(t('photo.cancelCountdown'), '취소');
    assert.ok(t('photo.cancelCountdownAria').startsWith('취소'));
    assert.ok(HANGUL.test(t('photo.errorLoadTitle')));
    assert.ok(HANGUL.test(t('photo.errorLoadDetail')));
  } finally {
    setLocale(prevLocale);
  }
});

test('startup and post-entry (hud) message scopes are disjoint, have 100% EN/KO parity, and cover all startup references', async () => {
  const { readFile } = await import('node:fs/promises');
  const [
    { MESSAGES_EN_STARTUP },
    { MESSAGES_EN_HUD },
    { MESSAGES_KO_STARTUP },
    { MESSAGES_KO_HUD },
  ] = await Promise.all([
    import('../src/i18n-core.js'),
    import('../src/i18n-en-hud.js'),
    import('../src/i18n-ko-startup.js'),
    import('../src/i18n-ko-hud.js'),
  ]);

  const enStartupKeys = Object.keys(MESSAGES_EN_STARTUP).sort();
  const enHudKeys = Object.keys(MESSAGES_EN_HUD).sort();
  const koStartupKeys = Object.keys(MESSAGES_KO_STARTUP).sort();
  const koHudKeys = Object.keys(MESSAGES_KO_HUD).sort();

  assert.deepEqual(
    koStartupKeys,
    enStartupKeys,
    'EN and KO startup message catalogs must have identical keys',
  );
  assert.deepEqual(koHudKeys, enHudKeys, 'EN and KO hud message catalogs must have identical keys');

  const enStartupSet = new Set(enStartupKeys);
  const enOverlap = enHudKeys.filter((k) => enStartupSet.has(k));
  assert.deepEqual(enOverlap, [], `Startup and hud EN scopes must be disjoint: ${enOverlap}`);

  const koStartupSet = new Set(koStartupKeys);
  const koOverlap = koHudKeys.filter((k) => koStartupSet.has(k));
  assert.deepEqual(koOverlap, [], `Startup and hud KO scopes must be disjoint: ${koOverlap}`);

  const combinedKeys = [...enStartupKeys, ...enHudKeys];
  assert.ok(
    combinedKeys.every((key) => key in MESSAGES.en),
    'All startup and core hud keys must be registered in MESSAGES.en',
  );
  const allKeySet = new Set(Object.keys(MESSAGES.en));

  // Every data-i18n* key outside #hud in index.html and every key referenced by src/main.js or src/voice.js
  // must exist in the startup scope so arrival UI never leaks raw keys before HUD loads.
  const [html, mainSrc, voiceSrc] = await Promise.all([
    readFile(new URL('../index.html', import.meta.url), 'utf8'),
    readFile(new URL('../src/main.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/voice.js', import.meta.url), 'utf8'),
  ]);
  assert.equal(html.includes('<section id="hud"'), false, 'index.html must not embed #hud');
  const preHudHtml = html;
  const attrRe = /data-i18n(?:-(?:html|placeholder|aria-label|title))?="([^"]+)"/g;
  for (const match of preHudHtml.matchAll(attrRe)) {
    assert.ok(
      enStartupSet.has(match[1]),
      `Startup HTML references key "${match[1]}" missing from MESSAGES_EN_STARTUP`,
    );
  }
  for (const [fileName, src] of [
    ['src/main.js', mainSrc],
    ['src/voice.js', voiceSrc],
  ]) {
    for (const match of src.matchAll(/['"]([a-zA-Z0-9_.-]+)['"]/g)) {
      const candidate = match[1];
      if (allKeySet.has(candidate)) {
        assert.ok(
          enStartupSet.has(candidate),
          `${fileName} references key "${candidate}" missing from MESSAGES_EN_STARTUP`,
        );
      }
    }
  }
});

const VOID_HTML_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

function extractTopLevelElements(fragment) {
  const cleaned = fragment.replace(/<!--[\s\S]*?-->/g, '');
  const tagRe = /<\/?([a-zA-Z][\w-]*)(\s[^>]*?)?(\/?)>/g;
  const elements = [];
  let depth = 0;
  let startIndex = -1;
  let rootTag = null;
  let rootId = null;

  for (const match of cleaned.matchAll(tagRe)) {
    const [full, rawTag, attrs = '', selfClose] = match;
    const tag = rawTag.toLowerCase();
    const isClosing = full.startsWith('</');
    const isVoid = selfClose === '/' || VOID_HTML_TAGS.has(tag);

    if (isClosing) {
      if (depth > 0) {
        depth -= 1;
        if (depth === 0 && startIndex !== -1) {
          elements.push({
            tag: rootTag,
            id: rootId,
            html: cleaned.slice(startIndex, match.index + full.length),
          });
          startIndex = -1;
          rootTag = null;
          rootId = null;
        }
      }
      continue;
    }

    if (depth === 0) {
      const idMatch = attrs.match(/\bid="([^"]+)"/);
      const id = idMatch ? idMatch[1] : null;
      if (isVoid) {
        elements.push({ tag, id, html: full });
      } else {
        depth = 1;
        startIndex = match.index;
        rootTag = tag;
        rootId = id;
      }
    } else if (!isVoid) {
      depth += 1;
    }
  }

  return elements;
}

test('every top-level data-i18n* container in index.html and hud-shell.js is passed to applyStaticLocale() in src/main.js', async () => {
  const { readFile } = await import('node:fs/promises');
  const [{ HUD_SHELL_HTML }, { PHOTO_SHELL_HTML }, indexHtml, mainSrc] = await Promise.all([
    import('../src/hud-shell.js'),
    import('../src/hud-photo-shell.js'),
    readFile(new URL('../index.html', import.meta.url), 'utf8'),
    readFile(new URL('../src/main.js', import.meta.url), 'utf8'),
  ]);

  const i18nAttrRe = /\bdata-i18n(?:-(?:html|placeholder|aria-label|title))?="([^"]+)"/;
  const mainMatch = indexHtml.match(/<main\b[^>]*\bid="app"[^>]*>([\s\S]*?)<\/main>/);
  assert.ok(mainMatch, 'Expected <main id="app"> container in index.html');
  const outsideMainHtml = indexHtml.replace(mainMatch[0], '');
  assert.equal(
    i18nAttrRe.test(outsideMainHtml),
    false,
    'index.html must not place data-i18n* attributes outside <main id="app">',
  );

  // Map element ID -> variable name for top-level get('<id>') lookups in src/main.js.
  const idToVar = new Map();
  for (const match of mainSrc.matchAll(/(?:const|let)\s+(\w+)\s*=\s*get\('([^']+)'\);/g)) {
    idToVar.set(match[2], match[1]);
  }

  const startupBranchMatch = mainSrc.match(
    /if\s*\(arrivalStaticLocaleKey\s*!==\s*appliedArrivalStaticLocale\)\s*\{([\s\S]*?)\n\s*\}/,
  );
  assert.ok(startupBranchMatch, 'Expected startup static locale branch in applyLocale()');
  const startupAppliedVars = new Set(
    [...startupBranchMatch[1].matchAll(/applyStaticLocale\((\w+)\)/g)].map((m) => m[1]),
  );

  const hudBranchMatch = mainSrc.match(
    /if\s*\(hud\s*&&\s*hudStaticLocaleKey\s*!==\s*appliedHudStaticLocale\)\s*\{([\s\S]*?)\n\s*\}/,
  );
  assert.ok(hudBranchMatch, 'Expected HUD static locale branch in applyLocale()');
  const hudAppliedVars = new Set(
    [...hudBranchMatch[1].matchAll(/applyStaticLocale\((\w+)\)/g)].map((m) => m[1]),
  );
  const hudBranchAppliesPhotoBar =
    /const photoBarEl = get\('photo-bar'\);\s*if \(photoBarEl\) applyStaticLocale\(photoBarEl\);/.test(
      hudBranchMatch[1],
    );

  const startupContainers = extractTopLevelElements(mainMatch[1]).filter((el) =>
    i18nAttrRe.test(el.html),
  );
  assert.ok(startupContainers.length >= 3, 'Expected startup data-i18n* containers in index.html');
  for (const container of startupContainers) {
    assert.ok(
      container.id,
      `Top-level <${container.tag}> in index.html with data-i18n* must have an id`,
    );
    const varName = idToVar.get(container.id);
    assert.ok(
      varName,
      `Top-level #${container.id} in index.html must be queried via get('${container.id}') in src/main.js`,
    );
    assert.ok(
      startupAppliedVars.has(varName),
      `Startup container #${container.id} (${varName}) must be passed to applyStaticLocale() in the startup branch of applyLocale()`,
    );
  }

  const hudContainers = [
    ...extractTopLevelElements(HUD_SHELL_HTML),
    ...extractTopLevelElements(PHOTO_SHELL_HTML),
  ].filter((el) => i18nAttrRe.test(el.html));
  assert.deepEqual(
    hudContainers.map((el) => el.id),
    ['hud', 'photo-bar'],
    'Expected #hud and #photo-bar as top-level data-i18n* containers in src/hud-shell.js',
  );
  for (const container of hudContainers) {
    if (container.id === 'photo-bar') {
      assert.equal(
        hudBranchAppliesPhotoBar,
        true,
        "Post-entry #photo-bar must be passed to applyStaticLocale(get('photo-bar')) in the HUD branch of applyLocale()",
      );
      continue;
    }
    const varName = idToVar.get(container.id);
    assert.ok(
      varName,
      `Post-entry #${container.id} must be queried via get('${container.id}') in src/main.js`,
    );
    assert.ok(
      hudAppliedVars.has(varName),
      `Post-entry container #${container.id} (${varName}) must be passed to applyStaticLocale() in the HUD branch of applyLocale()`,
    );
    assert.equal(
      startupAppliedVars.has(varName),
      false,
      `Post-entry container #${container.id} (${varName}) must stay in the HUD branch, not the startup branch`,
    );
  }
});

test('#photo-bar static labels, titles, and ARIA attributes update cleanly when switching between en and ko', async () => {
  const [{ PHOTO_SHELL_HTML }] = await Promise.all([import('../src/hud-photo-shell.js')]);
  const MESSAGES_EN_HUD = MESSAGES.en;
  const MESSAGES_KO_HUD = MESSAGES.ko;

  const photoBarElement = extractTopLevelElements(PHOTO_SHELL_HTML).find(
    (el) => el.id === 'photo-bar',
  );
  assert.ok(photoBarElement, 'Expected #photo-bar root element in PHOTO_SHELL_HTML');

  const ATTR_TO_DATASET = [
    ['data-i18n', 'i18n'],
    ['data-i18n-html', 'i18nHtml'],
    ['data-i18n-placeholder', 'i18nPlaceholder'],
    ['data-i18n-aria-label', 'i18nAriaLabel'],
    ['data-i18n-title', 'i18nTitle'],
  ];

  const makeMockNode = (openTag) => {
    const dataset = {};
    for (const [attr, prop] of ATTR_TO_DATASET) {
      const m = openTag.match(new RegExp(`\\b${attr}="([^"]+)"`));
      if (m) dataset[prop] = m[1];
    }
    const idMatch = openTag.match(/\bid="([^"]+)"/);
    const classMatch = openTag.match(/\bclass="([^"]+)"/);
    const attrs = new Map();
    const ariaMatch = openTag.match(/\baria-label="([^"]+)"/);
    if (ariaMatch) attrs.set('aria-label', ariaMatch[1]);
    const titleMatch = openTag.match(/\btitle="([^"]+)"/);
    return {
      id: idMatch ? idMatch[1] : '',
      className: classMatch ? classMatch[1] : '',
      dataset,
      textContent: '',
      innerHTML: '',
      placeholder: '',
      title: titleMatch ? titleMatch[1] : '',
      setAttribute(name, value) {
        attrs.set(name, value);
      },
      getAttribute(name) {
        return attrs.get(name) ?? null;
      },
      matches: () => true,
    };
  };

  const openTags = [...photoBarElement.html.matchAll(/<([a-zA-Z][\w-]*)(\s[^>]*?)?>/g)]
    .map((m) => m[0])
    .filter((tag) => /data-i18n(?:-(?:html|placeholder|aria-label|title))?="/.test(tag));

  assert.ok(openTags.length >= 15, `Expected #photo-bar i18n nodes, found ${openTags.length}`);
  const rootNode = makeMockNode(openTags[0]);
  assert.equal(rootNode.id, 'photo-bar');
  assert.equal(rootNode.dataset.i18nAriaLabel, 'photo.toolbarAria');
  const descendantNodes = openTags.slice(1).map(makeMockNode);
  rootNode.querySelectorAll = () => descendantNodes;

  const applyStaticLocaleMirror = (root) => {
    const apply = (el) => {
      const d = el.dataset;
      if (!d) return;
      if (d.i18n) el.textContent = t(d.i18n);
      if (d.i18nHtml) el.innerHTML = t(d.i18nHtml);
      if (d.i18nPlaceholder) el.placeholder = t(d.i18nPlaceholder);
      if (d.i18nAriaLabel) el.setAttribute('aria-label', t(d.i18nAriaLabel));
      if (d.i18nTitle) el.title = t(d.i18nTitle);
    };
    if (typeof root.matches === 'function') apply(root);
    for (const el of root.querySelectorAll()) {
      apply(el);
    }
  };

  const allNodes = [rootNode, ...descendantNodes];
  const prevLocale = getLocale();
  try {
    setLocale('ko');
    applyStaticLocaleMirror(rootNode);
    for (const node of allNodes) {
      const d = node.dataset;
      if (d.i18n) {
        assert.ok(MESSAGES_KO_HUD[d.i18n], `Missing KO HUD key "${d.i18n}"`);
        assert.equal(node.textContent, MESSAGES_KO_HUD[d.i18n]);
        assert.ok(
          HANGUL.test(node.textContent),
          `Expected Hangul for ${d.i18n}: ${node.textContent}`,
        );
      }
      if (d.i18nAriaLabel) {
        assert.ok(MESSAGES_KO_HUD[d.i18nAriaLabel], `Missing KO HUD key "${d.i18nAriaLabel}"`);
        assert.equal(node.getAttribute('aria-label'), MESSAGES_KO_HUD[d.i18nAriaLabel]);
        assert.ok(
          HANGUL.test(node.getAttribute('aria-label')),
          `Expected Hangul for aria-label ${d.i18nAriaLabel}`,
        );
      }
      if (d.i18nTitle) {
        assert.ok(MESSAGES_KO_HUD[d.i18nTitle], `Missing KO HUD key "${d.i18nTitle}"`);
        assert.equal(node.title, MESSAGES_KO_HUD[d.i18nTitle]);
        assert.ok(HANGUL.test(node.title), `Expected Hangul for title ${d.i18nTitle}`);
      }
    }

    setLocale('en');
    applyStaticLocaleMirror(rootNode);
    for (const node of allNodes) {
      const d = node.dataset;
      if (d.i18n) {
        assert.ok(MESSAGES_EN_HUD[d.i18n], `Missing EN HUD key "${d.i18n}"`);
        assert.equal(node.textContent, MESSAGES_EN_HUD[d.i18n]);
        assert.ok(!HANGUL.test(node.textContent), `Hangul leaked in EN for ${d.i18n}`);
      }
      if (d.i18nAriaLabel) {
        assert.ok(MESSAGES_EN_HUD[d.i18nAriaLabel], `Missing EN HUD key "${d.i18nAriaLabel}"`);
        assert.equal(node.getAttribute('aria-label'), MESSAGES_EN_HUD[d.i18nAriaLabel]);
        assert.ok(!HANGUL.test(node.getAttribute('aria-label')), `Hangul leaked in EN aria-label`);
      }
      if (d.i18nTitle) {
        assert.ok(MESSAGES_EN_HUD[d.i18nTitle], `Missing EN HUD key "${d.i18nTitle}"`);
        assert.equal(node.title, MESSAGES_EN_HUD[d.i18nTitle]);
        assert.ok(!HANGUL.test(node.title), `Hangul leaked in EN title`);
      }
    }
  } finally {
    setLocale(prevLocale);
  }
});

test('join rejection startup keys and HUD reconnect/chat error fallback keys have complete EN and KO copy', async () => {
  const [
    { MESSAGES_EN_STARTUP },
    { MESSAGES_EN_HUD },
    { MESSAGES_KO_STARTUP },
    { MESSAGES_KO_HUD },
  ] = await Promise.all([
    import('../src/i18n-core.js'),
    import('../src/i18n-en-hud.js'),
    import('../src/i18n-ko-startup.js'),
    import('../src/i18n-ko-hud.js'),
  ]);

  const startupErrorKeys = [
    'status.invalidName',
    'status.ipConnectionLimit',
    'status.joinRateLimited',
    'status.roomFull',
    'status.districtFull',
  ];
  for (const key of startupErrorKeys) {
    assert.ok(MESSAGES_EN_STARTUP[key], `Missing EN startup key ${key}`);
    assert.ok(MESSAGES_KO_STARTUP[key], `Missing KO startup key ${key}`);
    assert.ok(!HANGUL.test(MESSAGES_EN_STARTUP[key]), `Hangul leaked in EN startup key ${key}`);
    assert.ok(HANGUL.test(MESSAGES_KO_STARTUP[key]), `Expected Hangul in KO startup key ${key}`);
  }

  const hudErrorKeys = ['connection.error', 'chat.errorGeneric'];
  for (const key of hudErrorKeys) {
    assert.ok(MESSAGES_EN_HUD[key], `Missing EN HUD key ${key}`);
    assert.ok(MESSAGES_KO_HUD[key], `Missing KO HUD key ${key}`);
    assert.ok(!HANGUL.test(MESSAGES_EN_HUD[key]), `Hangul leaked in EN HUD key ${key}`);
    assert.ok(HANGUL.test(MESSAGES_KO_HUD[key]), `Expected Hangul in KO HUD key ${key}`);
  }
});

test('all 12 chat emoji picker buttons have localized EN and KO aria-label keys and matching markup', async () => {
  const [{ MESSAGES_EN_HUD }, { MESSAGES_KO_HUD }, { CHAT_EMOJI_POPOVER_HTML }] = await Promise.all(
    [
      import('../src/i18n-en-hud.js'),
      import('../src/i18n-ko-hud.js'),
      import('../src/chat-emoji-popover.js'),
    ],
  );

  const expectedEmojis = [
    ['👋', 'chat.emojiWaveAria'],
    ['👏', 'chat.emojiClapAria'],
    ['🎉', 'chat.emojiPartyAria'],
    ['❤️', 'chat.emojiHeartAria'],
    ['😊', 'chat.emojiSmileAria'],
    ['😂', 'chat.emojiLaughAria'],
    ['🔥', 'chat.emojiFireAria'],
    ['✨', 'chat.emojiSparklesAria'],
    ['🎄', 'chat.emojiTreeAria'],
    ['🎸', 'chat.emojiGuitarAria'],
    ['🌮', 'chat.emojiTacoAria'],
    ['☕', 'chat.emojiCoffeeAria'],
  ];

  const emojiButtons = [
    ...CHAT_EMOJI_POPOVER_HTML.matchAll(
      /<button\b([^>]*\bclass="chat-emoji-item"[^>]*)>([^<]+)<\/button>/g,
    ),
  ];
  assert.equal(emojiButtons.length, expectedEmojis.length, 'Expected 12 .chat-emoji-item buttons');

  for (let i = 0; i < expectedEmojis.length; i += 1) {
    const [emoji, key] = expectedEmojis[i];
    const [, attrs, glyph] = emojiButtons[i];
    assert.equal(glyph.trim(), emoji, `Expected emoji ${emoji} at index ${i}`);
    assert.ok(MESSAGES_EN_HUD[key], `Missing EN HUD key ${key}`);
    assert.ok(MESSAGES_KO_HUD[key], `Missing KO HUD key ${key}`);
    assert.ok(!HANGUL.test(MESSAGES_EN_HUD[key]), `Hangul leaked in EN HUD key ${key}`);
    assert.ok(HANGUL.test(MESSAGES_KO_HUD[key]), `Expected Hangul in KO HUD key ${key}`);
    assert.equal(
      attrs.match(/\bdata-i18n-aria-label="([^"]+)"/)?.[1],
      key,
      `Expected data-i18n-aria-label="${key}" on emoji button ${emoji}`,
    );
    assert.equal(
      attrs.match(/\baria-label="([^"]+)"/)?.[1],
      MESSAGES_EN_HUD[key],
      `Expected static English aria-label on emoji button ${emoji} to match MESSAGES_EN_HUD['${key}']`,
    );
  }
});

test('diagnostics tab and WebGL startup recovery keys exist in EN and KO with clean localization', async () => {
  const [
    { MESSAGES_EN_STARTUP },
    { MESSAGES_KO_STARTUP },
    { MESSAGES_EN_HELP },
    { MESSAGES_KO_HELP },
  ] = await Promise.all([
    import('../src/i18n-core.js'),
    import('../src/i18n-ko-startup.js'),
    import('../src/i18n-en-help.js'),
    import('../src/i18n-ko-help.js'),
  ]);
  const MESSAGES_EN_HUD = MESSAGES_EN_HELP;
  const MESSAGES_KO_HUD = MESSAGES_KO_HELP;

  const startupKeys = [
    'arrival.copyDiagnostics',
    'arrival.reportIssue',
    'arrival.diagnosticsCopied',
    'arrival.diagnosticsCopyFailed',
    'status.webglGuide',
  ];
  for (const key of startupKeys) {
    assert.ok(MESSAGES_EN_STARTUP[key], `Missing EN startup key ${key}`);
    assert.ok(MESSAGES_KO_STARTUP[key], `Missing KO startup key ${key}`);
    assert.ok(!HANGUL.test(MESSAGES_EN_STARTUP[key]), `Hangul leaked in EN startup key ${key}`);
    assert.ok(HANGUL.test(MESSAGES_KO_STARTUP[key]), `Expected Hangul in KO startup key ${key}`);
  }

  const hudKeys = [
    'help.tabDiagnostics',
    'help.diagnosticsSnapshotTitle',
    'help.diagnosticsActionsTitle',
    'help.diagnosticsGuideTitle',
    'help.diagnosticsRoom',
    'help.diagnosticsConnection',
    'help.diagnosticsLatency',
    'help.diagnosticsVoice',
    'help.diagnosticsMicPermission',
    'help.diagnosticsGraphics',
    'help.diagnosticsRenderer',
    'help.diagnosticsViewport',
    'help.diagnosticsLocale',
    'help.diagnosticsPrivacyNote',
    'help.diagnosticsCopy',
    'help.diagnosticsTestConnection',
    'help.diagnosticsSupportLink',
    'help.diagnosticsReload',
    'help.diagnosticsCopied',
    'help.diagnosticsCopyFailed',
    'help.diagnosticsTestRunning',
    'help.diagnosticsTestSuccess',
    'help.diagnosticsTestOffline',
    'help.diagnosticsTestTimeout',
    'help.diagnosticsTipAudio',
    'help.diagnosticsTipGraphics',
    'help.diagnosticsTipConnection',
  ];
  for (const key of hudKeys) {
    assert.ok(MESSAGES_EN_HUD[key], `Missing EN HUD key ${key}`);
    assert.ok(MESSAGES_KO_HUD[key], `Missing KO HUD key ${key}`);
    assert.ok(!HANGUL.test(MESSAGES_EN_HUD[key]), `Hangul leaked in EN HUD key ${key}`);
    assert.ok(HANGUL.test(MESSAGES_KO_HUD[key]), `Expected Hangul in KO HUD key ${key}`);
  }
  const extractPlaceholders = (str) =>
    [...str.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]).sort();
  assert.deepEqual(
    extractPlaceholders(MESSAGES_EN_HUD['help.diagnosticsTestSuccess']),
    extractPlaceholders(MESSAGES_KO_HUD['help.diagnosticsTestSuccess']),
    'Placeholder mismatch for help.diagnosticsTestSuccess',
  );
});

test('spotlight stage zone HUD keys have complete EN/KO parity and matching placeholders', () => {
  const spotlightKeys = [
    'voice.rangeHintSpotlight',
    'voice.spotlightZoneBadge',
    'voice.spotlightZoneEntered',
    'voice.spotlightZoneLeft',
    'voice.spotlightZoneLeftGeneric',
    'voice.micOnSpotlightCount',
    'voice.pttStandbySpotlightCount',
    'voice.pttStandbyTouchSpotlightCount',
    'roster.spotlightBadge',
    'roster.spotlightAria',
    'activeSpeakers.spotlightTag',
    'activeSpeakers.locateSpotlightAria',
  ];
  const extractPlaceholders = (str) =>
    [...str.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]).sort();

  for (const key of spotlightKeys) {
    assert.ok(MESSAGES.en[key], `Missing EN spotlight key: ${key}`);
    assert.ok(MESSAGES.ko[key], `Missing KO spotlight key: ${key}`);
    assert.ok(!HANGUL.test(MESSAGES.en[key]), `Hangul leaked in EN spotlight key: ${key}`);
    assert.ok(HANGUL.test(MESSAGES.ko[key]), `Expected Hangul in KO spotlight key: ${key}`);
    assert.deepEqual(
      extractPlaceholders(MESSAGES.en[key]),
      extractPlaceholders(MESSAGES.ko[key]),
      `Placeholder mismatch between EN and KO for ${key}`,
    );
  }
});

test('presence alert HUD keys have complete EN/KO parity and matching placeholders', () => {
  const presenceAlertKeys = [
    'presence.joinedSingle',
    'presence.joinedBatch',
    'presence.leftSingle',
    'presence.leftBatch',
  ];
  const extractPlaceholders = (str) =>
    [...str.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]).sort();

  for (const key of presenceAlertKeys) {
    assert.ok(MESSAGES.en[key], `Missing EN presence alert key: ${key}`);
    assert.ok(MESSAGES.ko[key], `Missing KO presence alert key: ${key}`);
    assert.ok(!HANGUL.test(MESSAGES.en[key]), `Hangul leaked in EN presence alert key: ${key}`);
    assert.ok(HANGUL.test(MESSAGES.ko[key]), `Expected Hangul in KO presence alert key: ${key}`);
    assert.deepEqual(
      extractPlaceholders(MESSAGES.en[key]),
      extractPlaceholders(MESSAGES.ko[key]),
      `Placeholder mismatch between EN and KO for ${key}`,
    );
  }
});

test('interactive HUD aria-label strings satisfy WCAG 2.2 SC 2.5.3 Label in Name in EN and KO', async () => {
  const MESSAGES_EN_HUD = MESSAGES.en;
  const MESSAGES_KO_HUD = MESSAGES.ko;

  // Non-interactive elements whose <key> and <key>Aria strings do not label a UI control.
  const NON_INTERACTIVE_KEYS = new Set(['toast.queueBadge']);

  // Interactive button pairs whose aria key does not follow the `<labelKey>Aria` naming pattern.
  const EXTRA_LABEL_ARIA_PAIRS = [['chat.delete', 'chat.deleteHostAria']];

  const normalizeForLabelInName = (str) =>
    str
      // Replace {placeholder} tokens with a non-punctuation sentinel so placeholders inserted
      // between visible label words break the match and catch split labels.
      .replace(/\{[a-zA-Z0-9_]+\}/g, ' \uE000 ')
      .replace(/[\p{P}\p{S}]+/gu, ' ')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();

  const allKeys = new Set([...Object.keys(MESSAGES_EN_HUD), ...Object.keys(MESSAGES_KO_HUD)]);
  const pairs = [];
  for (const key of allKeys) {
    if (!key.endsWith('Aria')) continue;
    const baseKey = key.slice(0, -4);
    if (NON_INTERACTIVE_KEYS.has(baseKey)) continue;
    if (baseKey in MESSAGES_EN_HUD || baseKey in MESSAGES_KO_HUD) {
      pairs.push([baseKey, key]);
    }
  }
  for (const pair of EXTRA_LABEL_ARIA_PAIRS) {
    pairs.push(pair);
  }

  assert.ok(
    pairs.length >= 40,
    `Expected at least 40 interactive HUD label-to-aria pairs, found ${pairs.length}`,
  );

  const locales = [
    ['en', MESSAGES_EN_HUD],
    ['ko', MESSAGES_KO_HUD],
  ];

  const failures = [];
  for (const [locale, dict] of locales) {
    for (const [labelKey, ariaKey] of pairs) {
      const label = dict[labelKey];
      const aria = dict[ariaKey];
      assert.equal(typeof label, 'string', `Missing ${locale} label key ${labelKey}`);
      assert.equal(typeof aria, 'string', `Missing ${locale} aria key ${ariaKey}`);

      const normalizedLabel = normalizeForLabelInName(label);
      const normalizedAria = normalizeForLabelInName(aria);
      assert.ok(normalizedLabel.length > 0, `Empty normalized ${locale} label for ${labelKey}`);

      if (!normalizedAria.includes(normalizedLabel)) {
        failures.push(
          `[${locale}] ${ariaKey} (${JSON.stringify(aria)}) does not contain ${labelKey} (${JSON.stringify(label)})`,
        );
      }
    }
  }

  assert.deepEqual(
    failures,
    [],
    `WCAG 2.2 SC 2.5.3 Label in Name mismatches:\n${failures.join('\n')}`,
  );

  // Verify fixed moderation, chat deletion, and gather-all pairs start verbatim with their visible label (Technique G208).
  const g208PrefixPairs = {
    en: [
      ['chat.delete', 'chat.deleteHostAria'],
      ['chat.deleteConfirm', 'chat.deleteConfirmAria'],
      ['gather.joinAction', 'gather.joinActionAria'],
      ['moderation.muteMic', 'moderation.muteMicAria'],
      ['moderation.lowerHand', 'moderation.lowerHandAria'],
      ['moderation.kick', 'moderation.kickAria'],
      ['moderation.kickConfirm', 'moderation.kickConfirmAria'],
    ],
    ko: [
      ['gather.joinAction', 'gather.joinActionAria'],
      ['moderation.muteMic', 'moderation.muteMicAria'],
    ],
  };

  for (const [labelKey, ariaKey] of g208PrefixPairs.en) {
    assert.ok(
      MESSAGES_EN_HUD[ariaKey].startsWith(MESSAGES_EN_HUD[labelKey]),
      `Expected EN ${ariaKey} (${JSON.stringify(MESSAGES_EN_HUD[ariaKey])}) to start with ${labelKey} (${JSON.stringify(MESSAGES_EN_HUD[labelKey])})`,
    );
  }
  for (const [labelKey, ariaKey] of g208PrefixPairs.ko) {
    assert.ok(
      MESSAGES_KO_HUD[ariaKey].startsWith(MESSAGES_KO_HUD[labelKey]),
      `Expected KO ${ariaKey} (${JSON.stringify(MESSAGES_KO_HUD[ariaKey])}) to start with ${labelKey} (${JSON.stringify(MESSAGES_KO_HUD[labelKey])})`,
    );
  }
});

test('combined photo+alebrije sighting HUD toast keys have EN/KO parity, matching placeholders, and stay in HUD chunks', async () => {
  const [{ MESSAGES_EN_PHOTO }, { MESSAGES_KO_PHOTO }, { MESSAGES_KO_STARTUP }] = await Promise.all(
    [
      import('../src/i18n-en-photo.js'),
      import('../src/i18n-ko-photo.js'),
      import('../src/i18n-ko-startup.js'),
    ],
  );
  const MESSAGES_EN_HUD = MESSAGES_EN_PHOTO;
  const MESSAGES_KO_HUD = MESSAGES_KO_PHOTO;
  const expectedPlaceholders = {
    'photo.savedAlebrijeDetail': ['count', 'filename', 'name', 'total'],
    'photo.copiedAlebrijeDetail': ['count', 'name', 'total'],
    'photo.copyFallbackAlebrijeDetail': ['count', 'filename', 'name', 'total'],
  };

  for (const [key, expectedVars] of Object.entries(expectedPlaceholders)) {
    const en = MESSAGES_EN_HUD[key];
    const ko = MESSAGES_KO_HUD[key];
    assert.equal(typeof en, 'string', `Missing EN HUD key ${key}`);
    assert.equal(typeof ko, 'string', `Missing KO HUD key ${key}`);
    assert.equal(key in MESSAGES_KO_STARTUP, false, `${key} must not be in i18n-ko-startup.js`);
    assert.ok(!HANGUL.test(en), `Hangul leaked in EN key ${key}: ${en}`);
    assert.ok(HANGUL.test(ko), `Expected Korean Hangul in KO key ${key}: ${ko}`);

    const enVars = [...en.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]).sort();
    const koVars = [...ko.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]).sort();
    assert.deepEqual(enVars, expectedVars, `Unexpected EN placeholders for ${key}`);
    assert.deepEqual(koVars, expectedVars, `Unexpected KO placeholders for ${key}`);
  }
});

test('alebrije archetypes and collection milestone HUD keys have EN/KO parity, Hangul checks, and search coverage', () => {
  const placeholderRe = /\{[a-zA-Z0-9_]+\}/g;
  const extractPlaceholders = (str) => (str.match(placeholderRe) ?? []).sort();

  const milestoneKeys = [
    'map.journalCompleteBadge',
    'toast.residentsCompleteTitle',
    'toast.residentsCompleteDetail',
    'announce.residentsComplete',
    'toast.alebrijesCompleteTitle',
    'toast.alebrijesCompleteDetail',
    'announce.alebrijesComplete',
  ];

  const uniqueArchetypes = [...new Set(district.alebrijes.map((al) => al.archetype))].sort();
  assert.ok(uniqueArchetypes.length > 0, 'expected non-empty alebrije archetypes');
  assert.equal(
    uniqueArchetypes.length,
    worldCounts.alebrijeArchetypes,
    `expected ${worldCounts.alebrijeArchetypes} distinct alebrije archetypes`,
  );

  for (const key of [
    ...milestoneKeys,
    ...uniqueArchetypes.map((arch) => `map.alebrijeArchetype.${arch}`),
  ]) {
    const enVal = MESSAGES.en[key];
    const koVal = MESSAGES.ko[key];
    assert.ok(typeof enVal === 'string' && enVal.trim().length > 0, `Missing EN key: ${key}`);
    assert.ok(typeof koVal === 'string' && koVal.trim().length > 0, `Missing KO key: ${key}`);
    assert.ok(!HANGUL.test(enVal), `Hangul leaked in EN key ${key}: ${enVal}`);
    assert.ok(HANGUL.test(koVal), `Expected Hangul in KO key ${key}: ${koVal}`);
    assert.deepEqual(
      extractPlaceholders(koVal),
      extractPlaceholders(enVal),
      `Placeholder mismatch between EN and KO for ${key}`,
    );
  }

  for (const al of district.alebrijes) {
    const en = localizeAlebrije(al, 'en');
    const ko = localizeAlebrije(al, 'ko');
    assert.ok(en.archetype.trim().length > 0, `Empty EN archetype for ${al.id}`);
    assert.ok(ko.archetype.trim().length > 0, `Empty KO archetype for ${al.id}`);
    assert.ok(!HANGUL.test(en.archetype), `Hangul leaked in EN archetype for ${al.id}`);
    assert.ok(HANGUL.test(ko.archetype), `Expected Hangul in KO archetype for ${al.id}`);
    assert.equal(
      matchesAlebrijeSearch(al, en.archetype),
      true,
      `matchesAlebrijeSearch should match EN archetype "${en.archetype}" for ${al.id}`,
    );
    assert.equal(
      matchesAlebrijeSearch(al, ko.archetype),
      true,
      `matchesAlebrijeSearch should match KO archetype "${ko.archetype}" for ${al.id}`,
    );
  }
});

test('meeting presenter lock announcement includes notes and shared lock banner / Poll empty state keys have EN/KO parity', () => {
  assert.match(MESSAGES.en['meeting.presenterClaimedAnnounce'], /\bnotes\b/i);
  assert.match(MESSAGES.ko['meeting.presenterClaimedAnnounce'], /노트/);

  const keys = [
    'meeting.presenterClaimedAnnounce',
    'meeting.lockBannerSlides',
    'meeting.lockBannerTimer',
    'meeting.lockBannerPoll',
    'meeting.notesLockedNotice',
    'meeting.boardLockedNotice',
    'meeting.boardLockedHostNotice',
    'meeting.pollEmptyTitle',
    'meeting.pollEmptyDetail',
    'meeting.pollEmptyDetailUnnamed',
  ];

  for (const key of keys) {
    const enVal = MESSAGES.en[key];
    const koVal = MESSAGES.ko[key];
    assert.ok(typeof enVal === 'string' && enVal.trim().length > 0, `Missing EN key: ${key}`);
    assert.ok(typeof koVal === 'string' && koVal.trim().length > 0, `Missing KO key: ${key}`);
    assert.ok(!HANGUL.test(enVal), `Hangul leaked in EN key ${key}: ${enVal}`);
    assert.ok(HANGUL.test(koVal), `Expected Hangul in KO key ${key}: ${koVal}`);
    assert.deepEqual(
      extractPlaceholders(koVal),
      extractPlaceholders(enVal),
      `Placeholder mismatch between EN and KO for ${key}`,
    );
  }
});

test('District Map stacked pin picker and stack badge keys have EN/KO parity and matching placeholders', () => {
  const pickerKeys = [
    'map.pickerHeading',
    'map.pickerAria',
    'map.pickerCloseAria',
    'map.pickerOpenedAnnounce',
    'map.pickerClosedAnnounce',
    'map.stackBadgeAriaSingular',
    'map.stackBadgeAriaPlural',
  ];
  for (const key of pickerKeys) {
    const enVal = MESSAGES.en[key];
    const koVal = MESSAGES.ko[key];
    assert.ok(typeof enVal === 'string' && enVal.trim().length > 0, `Missing EN key: ${key}`);
    assert.ok(typeof koVal === 'string' && koVal.trim().length > 0, `Missing KO key: ${key}`);
    assert.ok(!HANGUL.test(enVal), `Hangul leaked in EN key ${key}: ${enVal}`);
    assert.ok(HANGUL.test(koVal), `Expected Hangul in KO key ${key}: ${koVal}`);
    assert.deepEqual(
      extractPlaceholders(koVal),
      extractPlaceholders(enVal),
      `Placeholder mismatch between EN and KO for ${key}`,
    );
  }
});

test('configurable push-to-talk keybinding strings interpolate {key} in EN and KO', () => {
  const prevLocale = getLocale();
  const keys = [
    'hud.micModePtt',
    'hud.pttKey',
    'hud.pttKeyCustom',
    'hud.pttKeyCustomCurrent',
    'hud.pttKeyListening',
    'hud.pttKeyHint',
    'hud.pttKeyCaptureHint',
    'hud.pttKeyReserved',
    'hud.pttKeySaved',
    'voice.pttStandbyCount',
    'voice.pttStandbyPrivateCount',
    'voice.pttStandbySpotlightCount',
    'voice.mutedSpeakingPttDetail',
    'help.keyHoldB',
  ];
  try {
    for (const key of keys) {
      assert.ok(MESSAGES.en[key], `Missing EN key: ${key}`);
      assert.ok(MESSAGES.ko[key], `Missing KO key: ${key}`);
      assert.ok(!HANGUL.test(MESSAGES.en[key]), `Hangul leaked in EN key ${key}`);
      assert.ok(HANGUL.test(MESSAGES.ko[key]), `Expected Hangul in KO key ${key}`);
    }
    setLocale('en');
    assert.equal(t('hud.micModePtt', { key: 'Space' }), 'Push-to-talk (Hold Space)');
    assert.equal(t('help.keyHoldB', { key: 'Space' }), 'Hold Space');
    assert.equal(t('voice.mutedSpeakingPttDetail', { key: 'Space' }), 'Hold Space to speak.');
    assert.ok(
      t('voice.pttStandbyCount', { count: 2, full: 3, silent: 12, key: 'Space' }).includes(
        'Hold Space to speak',
      ),
    );

    setLocale('ko');
    assert.equal(t('hud.micModePtt', { key: 'Space' }), '누르고 말하기 (Space 누르기)');
    assert.equal(t('help.keyHoldB', { key: 'Space' }), 'Space 누르기');
    assert.equal(
      t('voice.mutedSpeakingPttDetail', { key: 'Space' }),
      '말하려면 Space 키를 누르고 계세요.',
    );
    assert.ok(
      t('voice.pttStandbyCount', { count: 2, full: 3, silent: 12, key: 'Space' }).includes(
        'Space 키를 눌러 말하기',
      ),
    );
  } finally {
    setLocale(prevLocale);
  }
});

test('resident sound role labels, performer badge aria, and locked-story hint have EN/KO HUD parity and stay out of startup catalogs', async () => {
  const [{ MESSAGES_EN_STARTUP }, { MESSAGES_KO_STARTUP }] = await Promise.all([
    import('../src/i18n-core.js'),
    import('../src/i18n-ko-startup.js'),
  ]);
  const soundCategories = [...new Set(district.npcs.map((n) => n.sound).filter(Boolean))].sort();
  assert.equal(soundCategories.length, 13);
  const keys = [
    'map.residentPerformerBadgeAria',
    'map.residentLockedHint',
    ...soundCategories.map((cat) => `map.residentSound.${cat}`),
  ];

  for (const key of keys) {
    assert.ok(MESSAGES.en[key], `Missing EN HUD key: ${key}`);
    assert.ok(MESSAGES.ko[key], `Missing KO HUD key: ${key}`);
    assert.ok(!HANGUL.test(MESSAGES.en[key]), `Hangul leaked in EN key ${key}`);
    assert.ok(HANGUL.test(MESSAGES.ko[key]), `Expected Hangul in KO key ${key}`);
    assert.equal(MESSAGES_EN_STARTUP[key], undefined, `${key} must stay out of EN startup catalog`);
    assert.equal(MESSAGES_KO_STARTUP[key], undefined, `${key} must stay out of KO startup catalog`);
  }
});

test('core HUD locale catalogs exclude deferred feature namespaces while retaining eager trigger and shared lookup keys', async () => {
  const [
    { FEATURE_LOCALE_SCOPES, MESSAGES_EN_STARTUP },
    { MESSAGES_EN_HUD },
    { MESSAGES_KO_STARTUP },
    { MESSAGES_KO_HUD },
  ] = await Promise.all([
    import('../src/i18n-core.js'),
    import('../src/i18n-en-hud.js'),
    import('../src/i18n-ko-startup.js'),
    import('../src/i18n-ko-hud.js'),
  ]);

  const retainedCoreKeys = new Set([
    'map.ariaLabel',
    'map.caption',
    'map.openAria',
    'map.modalTitle',
    'quickJump.openAria',
    'quickJump.openTitle',
    'webcam.stripAria',
    'webcam.recoveryRegionAria',
    'webcam.retry',
    'photo.selfieOrbit',
    'room.loadingPopover',
    'room.retryLoadAria',
    'moderation.cameraLockedTitle',
  ]);
  const deferredSet = new Set(FEATURE_LOCALE_SCOPES);

  for (const key of retainedCoreKeys) {
    assert.ok(key in MESSAGES_EN_HUD, `Expected retained core key "${key}" in MESSAGES_EN_HUD`);
    assert.ok(key in MESSAGES_KO_HUD, `Expected retained core key "${key}" in MESSAGES_KO_HUD`);
  }
  for (const al of district.alebrijes) {
    const archKey = `map.alebrijeArchetype.${al.archetype}`;
    assert.ok(archKey in MESSAGES_EN_HUD, `Expected ${archKey} in MESSAGES_EN_HUD`);
    assert.ok(archKey in MESSAGES_KO_HUD, `Expected ${archKey} in MESSAGES_KO_HUD`);
  }

  for (const [label, dict] of [
    ['MESSAGES_EN_HUD', MESSAGES_EN_HUD],
    ['MESSAGES_KO_HUD', MESSAGES_KO_HUD],
  ]) {
    const leaked = Object.keys(dict).filter((key) => {
      if (retainedCoreKeys.has(key) || key.startsWith('map.alebrijeArchetype.')) return false;
      return deferredSet.has(key.split('.')[0]);
    });
    assert.deepEqual(leaked, [], `${label} must not retain deferred namespace keys: ${leaked}`);
  }

  // Verify all 10 feature modules are pairwise disjoint from startup, core hud, and each other,
  // have 100% EN/KO key + placeholder parity, and partition MESSAGES completely.
  const scopeModules = [
    [
      'meeting',
      '../src/i18n-en-meeting.js',
      '../src/i18n-ko-meeting.js',
      'MESSAGES_EN_MEETING',
      'MESSAGES_KO_MEETING',
    ],
    ['map', '../src/i18n-en-map.js', '../src/i18n-ko-map.js', 'MESSAGES_EN_MAP', 'MESSAGES_KO_MAP'],
    [
      'help',
      '../src/i18n-en-help.js',
      '../src/i18n-ko-help.js',
      'MESSAGES_EN_HELP',
      'MESSAGES_KO_HELP',
    ],
    [
      'invite',
      '../src/i18n-en-invite.js',
      '../src/i18n-ko-invite.js',
      'MESSAGES_EN_INVITE',
      'MESSAGES_KO_INVITE',
    ],
    [
      'photo',
      '../src/i18n-en-photo.js',
      '../src/i18n-ko-photo.js',
      'MESSAGES_EN_PHOTO',
      'MESSAGES_KO_PHOTO',
    ],
    [
      'quickJump',
      '../src/i18n-en-quick-jump.js',
      '../src/i18n-ko-quick-jump.js',
      'MESSAGES_EN_QUICK_JUMP',
      'MESSAGES_KO_QUICK_JUMP',
    ],
    [
      'onboarding',
      '../src/i18n-en-onboarding.js',
      '../src/i18n-ko-onboarding.js',
      'MESSAGES_EN_ONBOARDING',
      'MESSAGES_KO_ONBOARDING',
    ],
    [
      'captions',
      '../src/i18n-en-captions.js',
      '../src/i18n-ko-captions.js',
      'MESSAGES_EN_CAPTIONS',
      'MESSAGES_KO_CAPTIONS',
    ],
    [
      'webcam',
      '../src/i18n-en-webcam.js',
      '../src/i18n-ko-webcam.js',
      'MESSAGES_EN_WEBCAM',
      'MESSAGES_KO_WEBCAM',
    ],
    [
      'wayfinding',
      '../src/i18n-en-wayfinding.js',
      '../src/i18n-ko-wayfinding.js',
      'MESSAGES_EN_WAYFINDING',
      'MESSAGES_KO_WAYFINDING',
    ],
    [
      'moderation',
      '../src/i18n-en-moderation.js',
      '../src/i18n-ko-moderation.js',
      'MESSAGES_EN_MODERATION',
      'MESSAGES_KO_MODERATION',
    ],
    [
      'toast',
      '../src/i18n-en-toast.js',
      '../src/i18n-ko-toast.js',
      'MESSAGES_EN_TOAST',
      'MESSAGES_KO_TOAST',
    ],
    [
      'room',
      '../src/i18n-en-room.js',
      '../src/i18n-ko-room.js',
      'MESSAGES_EN_ROOM',
      'MESSAGES_KO_ROOM',
    ],
    [
      'roster',
      '../src/i18n-en-roster.js',
      '../src/i18n-ko-roster.js',
      'MESSAGES_EN_ROSTER',
      'MESSAGES_KO_ROSTER',
    ],
  ];

  const seenEn = new Set([...Object.keys(MESSAGES_EN_STARTUP), ...Object.keys(MESSAGES_EN_HUD)]);
  const seenKo = new Set([...Object.keys(MESSAGES_KO_STARTUP), ...Object.keys(MESSAGES_KO_HUD)]);
  const extractPlaceholders = (str) =>
    [...str.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]).sort();

  for (const [scope, enPath, koPath, enExport, koExport] of scopeModules) {
    const [enMod, koMod] = await Promise.all([import(enPath), import(koPath)]);
    const enTable = enMod[enExport];
    const koTable = koMod[koExport];
    const enKeys = Object.keys(enTable).sort();
    const koKeys = Object.keys(koTable).sort();
    assert.ok(enKeys.length > 0, `Expected non-empty feature scope ${scope}`);
    assert.deepEqual(koKeys, enKeys, `EN/KO key mismatch in feature scope ${scope}`);
    for (const key of enKeys) {
      assert.equal(seenEn.has(key), false, `Duplicate EN key "${key}" in scope ${scope}`);
      assert.equal(seenKo.has(key), false, `Duplicate KO key "${key}" in scope ${scope}`);
      seenEn.add(key);
      seenKo.add(key);
      assert.ok(!HANGUL.test(enTable[key]), `Hangul leaked in EN ${scope}[${key}]`);
      assert.deepEqual(
        extractPlaceholders(koTable[key]),
        extractPlaceholders(enTable[key]),
        `Placeholder mismatch in ${scope}[${key}]`,
      );
    }
  }

  assert.deepEqual(
    [...seenEn].sort(),
    Object.keys(MESSAGES.en).sort(),
    'startup + core hud + 10 feature scopes must partition MESSAGES.en without gaps',
  );
  assert.deepEqual(
    [...seenKo].sort(),
    Object.keys(MESSAGES.ko).sort(),
    'startup + core hud + 10 feature scopes must partition MESSAGES.ko without gaps',
  );
});

test('feature locale scopes load on demand and setLocale reloads only active scopes while notifying subscribers', async () => {
  const { FEATURE_LOCALE_SCOPES, hasLocaleMessages, loadLocaleMessages, registerLocaleMessages } =
    await import('../src/i18n-core.js');
  const prevLocale = getLocale();
  const prevEn = { ...MESSAGES.en };
  const prevKo = { ...MESSAGES.ko };

  try {
    setLocale('en');
    registerLocaleMessages('en', null, 'all');
    registerLocaleMessages('ko', null, 'all');

    assert.equal(hasLocaleMessages('en', 'hud'), false);
    assert.equal(hasLocaleMessages('en', 'map'), false);
    assert.equal(hasLocaleMessages('en', 'help'), false);
    assert.equal(hasLocaleMessages('ko', 'map'), false);

    // Load core hud + only 'map' feature scope in EN
    await loadLocaleMessages('en', 'hud');
    await loadLocaleMessages('en', 'map');
    assert.equal(hasLocaleMessages('en', 'hud'), true);
    assert.equal(hasLocaleMessages('en', 'map'), true);
    assert.equal(hasLocaleMessages('en', 'help'), false);
    assert.equal(hasLocaleMessages('ko', 'map'), false);
    assert.equal(
      t('map.journalAllDiscovered', null, 'en'),
      'Every item in this filter has been discovered!',
    );

    // Switching to KO must reload startup, hud, and active 'map' scope, but NOT unopened scopes like 'help' or 'meeting'
    const notifications = [];
    const unsubscribe = subscribe((loc) => {
      notifications.push({
        loc,
        koHud: hasLocaleMessages('ko', 'hud'),
        koMap: hasLocaleMessages('ko', 'map'),
        koHelp: hasLocaleMessages('ko', 'help'),
      });
    });
    try {
      setLocale('ko');
      // Wait for async dynamic imports triggered by setLocale('ko') to settle
      for (
        let i = 0;
        i < 40 && (!hasLocaleMessages('ko', 'hud') || !hasLocaleMessages('ko', 'map'));
        i += 1
      ) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert.equal(hasLocaleMessages('ko', 'startup'), true);
      assert.equal(hasLocaleMessages('ko', 'hud'), true);
      assert.equal(hasLocaleMessages('ko', 'map'), true);
      assert.equal(
        hasLocaleMessages('ko', 'help'),
        false,
        'Unopened help scope must not load on setLocale',
      );
      assert.equal(
        hasLocaleMessages('ko', 'meeting'),
        false,
        'Unopened meeting scope must not load on setLocale',
      );
      assert.ok(
        HANGUL.test(t('map.journalAllDiscovered', null, 'ko')),
        'Active map scope must resolve Korean translations after setLocale',
      );
      assert.ok(
        notifications.some((n) => n.loc === 'ko' && n.koMap),
        'Subscribers must be notified once active feature scope resolves',
      );

      // Now open 'help' in KO and switch back to EN: EN 'help' must load, unopened 'meeting' must stay unloaded
      await loadLocaleMessages('ko', 'help');
      assert.equal(hasLocaleMessages('ko', 'help'), true);
      assert.equal(hasLocaleMessages('en', 'help'), false);
      setLocale('en');
      for (let i = 0; i < 40 && !hasLocaleMessages('en', 'help'); i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert.equal(hasLocaleMessages('en', 'help'), true);
      assert.equal(
        hasLocaleMessages('en', 'meeting'),
        false,
        'Unopened meeting scope must stay unloaded',
      );
      assert.equal(t('help.title', null, 'en'), 'Controls & Shortcuts');
    } finally {
      unsubscribe();
    }
  } finally {
    // Restore full catalog registered by src/i18n.js for any subsequent tests
    registerLocaleMessages('en', null, 'all');
    registerLocaleMessages('ko', null, 'all');
    registerLocaleMessages('en', prevEn, 'all');
    registerLocaleMessages('ko', prevKo, 'all');
    for (const scope of FEATURE_LOCALE_SCOPES) {
      await Promise.all([loadLocaleMessages('en', scope), loadLocaleMessages('ko', scope)]);
    }
    setLocale(prevLocale);
  }
});

test('all 20 Gothic Castle and West Wizarding Village region names localize cleanly and 5 gateway NPCs reference their adjacent expansion wing in EN and KO', () => {
  const expansionRegions = [
    ...new Set([
      ...(district.gothicModules ?? []).map((m) => m.region).filter(Boolean),
      ...(district.wizardingModules ?? []).map((m) => m.region).filter(Boolean),
    ]),
  ];
  assert.equal(expansionRegions.length, 20, 'expected 20 named expansion regions');

  for (const region of expansionRegions) {
    const en = localizeRegion(region, 'en');
    const ko = localizeRegion(region, 'ko');
    assert.ok(en.location.trim().length > 0 && en.caption.trim().length > 0, `empty EN ${region}`);
    assert.ok(
      !HANGUL.test(en.location) && !HANGUL.test(en.caption),
      `Hangul leaked in EN ${region}`,
    );
    assert.ok(
      HANGUL.test(ko.location) && HANGUL.test(ko.caption),
      `expected Hangul in KO ${region}`,
    );
  }

  const gatewayExpectations = [
    ['npc-summit-stargazer', /Gothic Castle|Viaducto Gótico/i, /고딕 성|고딕 아치교/],
    ['npc-cafe-summit', /Gothic Castle|Viaducto Gótico/i, /고딕 성|고딕 아치교/],
    [
      'npc-corridor-acantilado-s',
      /West Wizarding Village|Portal del Callejón Mágico/i,
      /서쪽 마법 마을|마법 골목 관문/,
    ],
    [
      'npc-cafe-mirador',
      /West Wizarding Village|Callejón del Encanto/i,
      /서쪽 마법 마을|마법 상점 골목/,
    ],
    [
      'npc-mirador-w-host',
      /West Wizarding Village|Plaza del Caldero Estelar/i,
      /서쪽 마법 마을|별빛 가마솥 광장/,
    ],
  ];
  for (const [npcId, enRe, koRe] of gatewayExpectations) {
    const enText = [
      ...NPC_DIALOGUE_EN[npcId].lines,
      ...Object.values(NPC_DIALOGUE_EN[npcId].context),
    ].join(' ');
    const koText = [
      ...NPC_DIALOGUE_KO[npcId].lines,
      ...Object.values(NPC_DIALOGUE_KO[npcId].context),
    ].join(' ');
    assert.match(
      enText,
      enRe,
      `expected ${npcId} EN dialogue to reference adjacent expansion wing`,
    );
    assert.match(
      koText,
      koRe,
      `expected ${npcId} KO dialogue to reference adjacent expansion wing`,
    );
  }
});
