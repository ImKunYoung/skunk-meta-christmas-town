import assert from 'node:assert/strict';
import { test } from 'node:test';
import district from '../shared/district.json' with { type: 'json' };
import { TROLLEY_SPECS } from '../shared/transit.js';
import {
  BENCH_LABEL_KO,
  BENCH_NAME_EN,
  CABLECAR_LABELS,
  detectLocale,
  EVENT_EN,
  getLocale,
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
  NPC_EN,
  SPOT_EN,
  SPOT_KO,
  STATION_LABELS,
  STORAGE_KEY,
  setLocale,
  subscribe,
  t,
  toggleLocale,
} from '../src/i18n.js';

const HANGUL = /[가-힣]/;

test('every NPC in shared/district.json has a complete English overlay with zero Hangul', () => {
  assert.equal(district.npcs.length, 57);
  for (const npc of district.npcs) {
    assert.ok(NPC_EN[npc.id], `Missing NPC_EN overlay for ${npc.id}`);
    const en = localizeNpc(npc, 'en');
    assert.ok(en.role.trim().length > 0, `Empty English role for ${npc.id}`);
    assert.equal(en.lines.length, npc.lines.length, `Line count mismatch for ${npc.id}`);
    assert.ok(!HANGUL.test(en.name), `Hangul leaked in EN name for ${npc.id}: ${en.name}`);
    assert.ok(!HANGUL.test(en.role), `Hangul leaked in EN role for ${npc.id}: ${en.role}`);
    for (const line of en.lines) {
      assert.ok(line.trim().length > 0, `Empty English line for ${npc.id}`);
      assert.ok(!HANGUL.test(line), `Hangul leaked in EN dialogue for ${npc.id}: ${line}`);
    }
    const ko = localizeNpc(npc, 'ko');
    assert.equal(ko.role, npc.role);
    assert.deepEqual(ko.lines, npc.lines);
  }
});

test('every street event in shared/district.json has complete EN and clean KO localization', () => {
  assert.equal(district.events.length, 71);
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

test('every interactive spot in shared/district.json has complete EN and KO overlays', () => {
  assert.equal(district.spots.length, 27);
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
    assert.ok(HANGUL.test(ko.subtitle), `Expected Korean subtitle for ${spot.id}: ${ko.subtitle}`);
    assert.ok(HANGUL.test(ko.action), `Expected Korean action for ${spot.id}: ${ko.action}`);
  }
});

test('every Korean-named bench has an EN overlay and every bench label has a KO translation', () => {
  assert.equal(district.benches.length, 176);
  const koBenches = district.benches.filter((b) => HANGUL.test(b.name));
  assert.equal(koBenches.length, 36);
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
    assert.ok(
      !ko.name.includes(' · '),
      `Mixed concatenation remained in KO bench name for ${bench.id}: ${ko.name}`,
    );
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
  }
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
    assert.equal(t('teleport.jumpTo'), '이동');
    assert.equal(t('teleport.warpHere'), '여기로 이동');
    assert.ok(t('teleport.arrivedSpotTitle', { name: 'Plaza' }).includes('Plaza'));
    assert.ok(t('teleport.cooldownDetail', { seconds: 3 }).includes('3'));

    assert.equal(toggleLocale(), 'en');
    assert.equal(getLocale(), 'en');
    assert.equal(store.get(STORAGE_KEY), 'en');
    assert.equal(globalThis.document.documentElement.lang, 'en');
    assert.equal(t('hud.leave'), 'Leave');
    assert.equal(t('teleport.jumpTo'), 'Jump to');
    assert.equal(t('teleport.warpHere'), 'Warp here');
    assert.ok(t('teleport.arrivedPlayerTitle', { name: 'Luna' }).includes('Luna'));
    assert.deepEqual(seen, ['ko', 'en']);
    unsubscribe();
  } finally {
    globalThis.localStorage = prevStorage;
    globalThis.document = prevDoc;
  }
});

test('3D presentation slides use live district.json counts and contain zero Hangul in EN', async () => {
  const { readFile } = await import('node:fs/promises');
  const worldSrc = await readFile(new URL('../src/world.js', import.meta.url), 'utf8');
  assert.ok(!worldSrc.includes('43명의'), 'Stale hardcoded 43 NPC count must be removed');
  assert.ok(!worldSrc.includes('30개 골목'), 'Stale hardcoded 30 event count must be removed');
  assert.ok(!worldSrc.includes('108개 휴식'), 'Stale hardcoded 108 bench count must be removed');
  assert.ok(!worldSrc.includes('5개 테마 카페'), 'Stale hardcoded 5 cafe count must be removed');
  assert.ok(worldSrc.includes('npcDefs.length'), 'NPC count must be derived dynamically');
  assert.ok(worldSrc.includes('eventDefs.length'), 'Event count must be derived dynamically');
  assert.ok(worldSrc.includes('benchDefs.length'), 'Bench count must be derived dynamically');
  assert.ok(
    worldSrc.includes('doorwayCount'),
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
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');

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
      re: /<button[^>]*id="motion-toggle"[^>]*data-i18n-aria-label="hud\.motionPause"/,
    },
    { name: '#motion-label', re: /<span[^>]*id="motion-label"[^>]*data-i18n="hud\.motionPause"/ },
    { name: '#nav-pad-label', re: /<span[^>]*id="nav-pad-label"[^>]*data-i18n="hud\.navPad"/ },
    {
      name: '#invite-copy',
      re: /<button[^>]*id="invite-copy"[^>]*data-i18n-aria-label="hud\.inviteAria"/,
    },
    { name: '#invite-label', re: /<span[^>]*id="invite-label"[^>]*data-i18n="hud\.inviteCopy"/ },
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
      name: '#touch-mode-toggle',
      re: /<button[^>]*id="touch-mode-toggle"[^>]*data-i18n="touch\.modeTapPad"/,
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

    const mixerLabel = messages['hud.mixer'];
    const mixerAria = messages['hud.mixerAria'];
    assert.ok(
      mixerAria.includes(mixerLabel),
      `hud.mixerAria in ${locale} must include hud.mixer ("${mixerLabel}"): ${mixerAria}`,
    );
    assert.ok(
      mixerAria.startsWith(mixerLabel),
      `hud.mixerAria in ${locale} should start with hud.mixer ("${mixerLabel}"): ${mixerAria}`,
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
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(
    html,
    /id="arrival-locale-toggle"[^>]*aria-label="EN \/ KO, switch language between English and Korean"[^>]*data-i18n-aria-label="locale\.toggleAria">\s*<span class="locale-opt" data-lang="en">EN<\/span> <span class="locale-sep" aria-hidden="true">\/<\/span> <span class="locale-opt" data-lang="ko">KO<\/span>/,
  );
  assert.match(
    html,
    /id="hud-locale-toggle"[^>]*aria-label="EN \/ KO, switch language between English and Korean"[^>]*data-i18n-aria-label="locale\.toggleAria">\s*<span class="locale-opt" data-lang="en">EN<\/span> <span class="locale-sep" aria-hidden="true">\/<\/span> <span class="locale-opt" data-lang="ko">KO<\/span>/,
  );
  assert.match(
    html,
    /<details id="audio-settings"[^>]*>\s*<summary aria-label="Mixer, audio settings" data-i18n-aria-label="hud\.mixerAria">[\s\S]*?<span class="chevron" aria-hidden="true">⌄<\/span>/,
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
});
