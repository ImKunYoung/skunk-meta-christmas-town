import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import district from '../shared/district.json' with { type: 'json' };
import {
  getLocale,
  hasLocaleData,
  hasLocaleMessages,
  hasNpcDialogue,
  loadAllLocaleData,
  loadLocaleData,
  loadLocaleMessages,
  loadNpcDialogue,
  localizeAlebrije,
  localizeNpc,
  localizeRegion,
  localizeSpot,
  registerDistrictKoData,
  registerLocaleData,
  registerLocaleMessages,
  registerNpcDialogue,
  setLocale,
  subscribe,
  t,
} from '../src/i18n-core.js';
import { MESSAGES_EN_HUD } from '../src/i18n-en-hud.js';
import { MESSAGES_KO_HUD } from '../src/i18n-ko-hud.js';
import { MESSAGES_KO_STARTUP } from '../src/i18n-ko-startup.js';
import { createSingleFlightLoader } from '../src/lazy-loader.js';
import * as realLocaleDataEn from '../src/locale-data-en.js';
import * as realLocaleDataKo from '../src/locale-data-ko.js';
import * as realLocaleDataShared from '../src/locale-data-shared.js';
import { NPC_DIALOGUE_EN } from '../src/npc-dialogue-en.js';
import { NPC_DIALOGUE_KO } from '../src/npc-dialogue-ko.js';
import {
  matchesAlebrijeSearch,
  matchesEventSearch,
  matchesNpcSearch,
  matchesSpotSearch,
  matchesStationSearch,
  matchesVisitorSearch,
} from '../src/search.js';
import { createDistrictSystemsLoader, createLazyPresentationScreens } from '../src/world.js';

const rootDir = fileURLToPath(new URL('..', import.meta.url));

test('createSingleFlightLoader deduplicates concurrent calls, caches resolved values including undefined, and exposes peek()', async () => {
  let calls = 0;
  let resolveLoad;
  const loader = createSingleFlightLoader(() => {
    calls += 1;
    return new Promise((resolve) => {
      resolveLoad = resolve;
    });
  });

  assert.equal(loader.peek(), null);
  const first = loader();
  const second = loader();
  assert.equal(calls, 1, 'concurrent calls must share a single load invocation');
  assert.equal(second, first, 'concurrent calls must receive the exact same promise');
  assert.equal(loader.peek(), first, 'peek() must return the in-flight promise while pending');

  const value = { ready: true };
  resolveLoad(value);
  assert.equal(await first, value);
  assert.equal(await second, value);
  assert.equal(loader.peek(), null, 'peek() must return null once resolved');

  // Subsequent calls return cached value without invoking load() again
  assert.equal(await loader(), value);
  assert.equal(calls, 1);

  // Resolved undefined values must also be cached
  let undefCalls = 0;
  const undefLoader = createSingleFlightLoader(async () => {
    undefCalls += 1;
  });
  assert.equal(await undefLoader(), undefined);
  assert.equal(await undefLoader(), undefined);
  assert.equal(undefCalls, 1, 'resolved undefined must be cached');
});

test('createSingleFlightLoader evicts on sync throw and async rejection, invokes onError, returns fallback or rethrows, and retries cleanly', async () => {
  // Default fallback (null) + sync throw + async rejection + retry
  let fallbackCalls = 0;
  const fallbackErrors = [];
  const fallbackLoader = createSingleFlightLoader(
    () => {
      fallbackCalls += 1;
      if (fallbackCalls === 1) throw new Error('sync boom');
      if (fallbackCalls === 2) return Promise.reject(new Error('async boom'));
      return Promise.resolve('ok');
    },
    {
      fallback: null,
      onError(error) {
        fallbackErrors.push(error.message);
      },
    },
  );

  assert.equal(await fallbackLoader(), null);
  assert.equal(fallbackLoader.peek(), null);
  assert.deepEqual(fallbackErrors, ['sync boom']);

  assert.equal(await fallbackLoader(), null);
  assert.equal(fallbackLoader.peek(), null);
  assert.deepEqual(fallbackErrors, ['sync boom', 'async boom']);

  assert.equal(await fallbackLoader(), 'ok');
  assert.equal(await fallbackLoader(), 'ok');
  assert.equal(fallbackCalls, 3);

  // Explicit undefined fallback
  let undefFallbackCalls = 0;
  const undefFallbackLoader = createSingleFlightLoader(
    async () => {
      undefFallbackCalls += 1;
      if (undefFallbackCalls === 1) throw new Error('style failed');
      return 'loaded';
    },
    { fallback: undefined },
  );
  assert.equal(await undefFallbackLoader(), undefined);
  assert.equal(await undefFallbackLoader(), 'loaded');
  assert.equal(undefFallbackCalls, 2);

  // Rethrow mode for both sync throw and async rejection, followed by retry success
  let rethrowCalls = 0;
  const rethrowErrors = [];
  const rethrowLoader = createSingleFlightLoader(
    () => {
      rethrowCalls += 1;
      if (rethrowCalls === 1) throw new Error('sync rethrow');
      if (rethrowCalls === 2) return Promise.reject(new Error('async rethrow'));
      return Promise.resolve({ ok: true });
    },
    {
      rethrow: true,
      onError(error) {
        rethrowErrors.push(error.message);
      },
    },
  );

  await assert.rejects(() => rethrowLoader(), /sync rethrow/);
  assert.equal(rethrowLoader.peek(), null);
  await assert.rejects(() => rethrowLoader(), /async rethrow/);
  assert.equal(rethrowLoader.peek(), null);
  assert.deepEqual(rethrowErrors, ['sync rethrow', 'async rethrow']);
  assert.deepEqual(await rethrowLoader(), { ok: true });
  assert.equal(rethrowCalls, 3);
});

test('loadLocaleMessages tracks startup and hud scopes, invokes loaders synchronously, deduplicates, retries after failures, falls back to EN while loading, and notifies subscribers', async () => {
  const prevEnHudLoaded = hasLocaleMessages('en', 'hud');
  const prevKoStartupLoaded = hasLocaleMessages('ko', 'startup');
  const prevKoHudLoaded = hasLocaleMessages('ko', 'hud');
  const prevLocale = getLocale();
  registerLocaleMessages('en', null, 'hud');
  registerLocaleMessages('ko', null);
  assert.equal(hasLocaleMessages('en', 'startup'), true);
  assert.equal(hasLocaleMessages('en', 'hud'), false);
  assert.equal(hasLocaleMessages('en'), false);
  assert.equal(hasLocaleMessages('ko', 'startup'), false);
  assert.equal(hasLocaleMessages('ko', 'hud'), false);
  assert.equal(hasLocaleMessages('ko'), false);
  // While KO startup catalog is unloaded, t() must fall back to MESSAGES.en startup keys.
  assert.equal(t('arrival.joinButton', null, 'ko'), 'Cross the bridge');

  try {
    // Synchronous throw must reject and leave cache clean for retries
    let syncThrowCalls = 0;
    const syncThrowPromise = loadLocaleMessages('ko', 'startup', () => {
      syncThrowCalls += 1;
      throw new Error('simulated sync i18n-ko-startup throw');
    });
    assert.equal(
      syncThrowCalls,
      1,
      'loadLocaleMessages must invoke loader synchronously before returning',
    );
    await assert.rejects(() => syncThrowPromise, /simulated sync i18n-ko-startup throw/);
    assert.equal(hasLocaleMessages('ko', 'startup'), false);

    // Async rejection clears cache so subsequent retry succeeds
    let asyncAttempts = 0;
    await assert.rejects(
      () =>
        loadLocaleMessages('ko', 'startup', async () => {
          asyncAttempts += 1;
          throw new Error('simulated i18n-ko-startup network failure');
        }),
      /simulated i18n-ko-startup network failure/,
    );
    assert.equal(asyncAttempts, 1);
    assert.equal(hasLocaleMessages('ko', 'startup'), false);

    // Deduplication and subscriber notification for startup scope
    let resolveStartup;
    let startupLoadCalls = 0;
    const firstStartup = loadLocaleMessages('ko', 'startup', () => {
      startupLoadCalls += 1;
      return new Promise((resolve) => {
        resolveStartup = resolve;
      });
    });
    assert.equal(startupLoadCalls, 1, 'loadLocaleMessages must invoke loader synchronously');

    const secondStartup = loadLocaleMessages('ko', 'startup', () => {
      startupLoadCalls += 1;
      return Promise.resolve({ MESSAGES_KO_STARTUP });
    });
    assert.equal(
      startupLoadCalls,
      1,
      'concurrent loadLocaleMessages calls must share in-flight promise',
    );
    assert.equal(secondStartup, firstStartup);

    const notified = [];
    const unsubscribe = subscribe((loc) => notified.push(loc));
    try {
      setLocale('ko');
      const countBeforeStartupResolve = notified.length;
      resolveStartup({ MESSAGES_KO_STARTUP });
      await firstStartup;
      assert.equal(hasLocaleMessages('ko', 'startup'), true);
      assert.equal(hasLocaleMessages('ko', 'hud'), false);
      assert.equal(hasLocaleMessages('ko'), false);
      assert.equal(t('arrival.joinButton', null, 'ko'), '다리 건너기');
      assert.ok(
        notified.length > countBeforeStartupResolve,
        'loadLocaleMessages must notify subscribers when Korean startup catalog finishes loading',
      );

      // Load EN hud fallback first, verify KO falls back to EN hud before KO hud loads
      await loadLocaleMessages('en', 'hud', () => Promise.resolve({ MESSAGES_EN_HUD }));
      assert.equal(hasLocaleMessages('en', 'hud'), true);
      assert.equal(hasLocaleMessages('en'), true);
      assert.equal(t('hud.leave', null, 'ko'), 'Leave');

      // Load KO hud scope and verify notification + translation
      const countBeforeHudResolve = notified.length;
      await loadLocaleMessages('ko', 'hud', () => Promise.resolve({ MESSAGES_KO_HUD }));
      assert.equal(hasLocaleMessages('ko', 'hud'), true);
      assert.equal(hasLocaleMessages('ko'), true);
      assert.equal(t('hud.leave', null, 'ko'), '나가기');
      assert.ok(
        notified.length > countBeforeHudResolve,
        'loadLocaleMessages must notify subscribers when Korean hud catalog finishes loading',
      );
    } finally {
      unsubscribe();
    }

    // Subsequent call returns cached table without invoking loader again
    let postCacheCalls = 0;
    await loadLocaleMessages('ko', 'startup', () => {
      postCacheCalls += 1;
      throw new Error('should not invoke loader once cached');
    });
    await loadLocaleMessages('ko', 'hud', () => {
      postCacheCalls += 1;
      throw new Error('should not invoke loader once cached');
    });
    assert.equal(postCacheCalls, 0);

    // Switching EN -> KO while HUD scope is active must not notify subscribers with partial
    // KO startup strings before KO hud strings are also loaded.
    setLocale('en');
    registerLocaleMessages('ko', null);
    assert.equal(hasLocaleMessages('en', 'hud'), true);
    assert.equal(hasLocaleMessages('ko', 'startup'), false);
    assert.equal(hasLocaleMessages('ko', 'hud'), false);
    const atomicSnapshots = [];
    const unsubscribeAtomic = subscribe(() => {
      atomicSnapshots.push({
        locale: getLocale(),
        koStartup: hasLocaleMessages('ko', 'startup'),
        koHud: hasLocaleMessages('ko', 'hud'),
      });
    });
    try {
      setLocale('ko');
      await loadLocaleMessages('ko', 'all');
      const partialKoNotification = atomicSnapshots.find(
        (snap) => snap.locale === 'ko' && snap.koStartup && !snap.koHud,
      );
      assert.equal(
        partialKoNotification,
        undefined,
        'setLocale("ko") with HUD scope active must not notify subscribers with partial KO startup before KO hud loads',
      );
      assert.ok(
        atomicSnapshots.some((snap) => snap.locale === 'ko' && snap.koStartup && snap.koHud),
        'setLocale("ko") with HUD scope active must notify subscribers once both KO scopes are loaded',
      );
    } finally {
      unsubscribeAtomic();
    }
  } finally {
    setLocale(prevLocale);
    registerLocaleMessages('en', prevEnHudLoaded ? MESSAGES_EN_HUD : null, 'hud');
    registerLocaleMessages('ko', null);
    if (prevKoStartupLoaded) registerLocaleMessages('ko', MESSAGES_KO_STARTUP, 'startup');
    if (prevKoHudLoaded) registerLocaleMessages('ko', MESSAGES_KO_HUD, 'hud');
  }
});

test('loadLocaleData invokes loader synchronously, deduplicates in-flight calls, and recovers from synchronous throws', async () => {
  const prevLoaded = hasLocaleData('all');
  registerLocaleData(null);
  assert.equal(hasLocaleData(), false);
  assert.equal(hasLocaleData('en'), false);
  assert.equal(hasLocaleData('ko'), false);

  try {
    // Synchronous throw must become a rejected promise and not poison future retries
    let syncThrowCalls = 0;
    const syncThrowPromise = loadLocaleData('en', () => {
      syncThrowCalls += 1;
      throw new Error('simulated synchronous loader failure');
    });
    assert.equal(
      syncThrowCalls,
      1,
      'loadLocaleData must invoke loader synchronously before returning',
    );
    await assert.rejects(() => syncThrowPromise, /simulated synchronous loader failure/);
    assert.equal(hasLocaleData(), false);

    // Retry invokes loader synchronously and deduplicates concurrent callers
    let resolveDeferred;
    let loadCalls = 0;
    const first = loadLocaleData('en', () => {
      loadCalls += 1;
      return new Promise((resolve) => {
        resolveDeferred = resolve;
      });
    });
    assert.equal(
      loadCalls,
      1,
      'loadLocaleData must invoke loader synchronously instead of deferring into a microtask',
    );

    const second = loadLocaleData('en', () => {
      loadCalls += 1;
      return Promise.resolve(realLocaleDataEn);
    });
    assert.equal(loadCalls, 1, 'concurrent loadLocaleData calls must share the in-flight promise');
    assert.equal(second, first);

    resolveDeferred(realLocaleDataEn);
    const loaded = await first;
    assert.ok(loaded?.SPOT_EN, 'expected EN overlays merged into localeData');
    assert.equal(hasLocaleData(), true);
    assert.equal(
      hasLocaleData('ko'),
      false,
      'loading EN overlays must not mark KO overlays loaded',
    );
  } finally {
    registerLocaleData(null);
    if (prevLoaded) {
      registerLocaleData(realLocaleDataShared, 'shared');
      registerLocaleData(realLocaleDataEn, 'en');
      registerLocaleData(realLocaleDataKo, 'ko');
    }
  }
});

test('loadLocaleData clears failed promise cache so subsequent retries succeed per locale', async () => {
  const prevLoaded = hasLocaleData('all');
  registerLocaleData(null);
  assert.equal(hasLocaleData(), false);

  try {
    let attempts = 0;
    await assert.rejects(
      () =>
        loadLocaleData('ko', async () => {
          attempts += 1;
          throw new Error('simulated chunk network failure');
        }),
      /simulated chunk network failure/,
    );
    assert.equal(attempts, 1);
    assert.equal(hasLocaleData(), false, 'failed load must not mark locale data as loaded');

    const loaded = await loadLocaleData('ko', async () => {
      attempts += 1;
      return realLocaleDataKo;
    });
    assert.equal(
      attempts,
      2,
      'retry after failure must invoke loader instead of reusing failed promise',
    );
    assert.ok(loaded?.SPOT_KO, 'expected KO overlays merged into localeData');
    assert.equal(
      hasLocaleData('en'),
      false,
      'loading KO overlays must not mark EN overlays loaded',
    );

    const cached = await loadLocaleData('ko', async () => {
      attempts += 1;
      throw new Error('should not be called once locale data is cached');
    });
    assert.equal(attempts, 2, 'subsequent call should return cached locale data');
    assert.ok(cached?.SPOT_KO);
  } finally {
    registerLocaleData(null);
    if (prevLoaded) {
      registerLocaleData(realLocaleDataShared, 'shared');
      registerLocaleData(realLocaleDataEn, 'en');
      registerLocaleData(realLocaleDataKo, 'ko');
    }
  }
});

test('bilingual search matches both EN and KO after loadAllLocaleData and openDistrict does not block entry on locale-data', async () => {
  registerLocaleData(null);
  await loadLocaleData('en');
  assert.equal(hasLocaleData('en'), true);
  assert.equal(hasLocaleData('ko'), false);
  assert.equal(hasLocaleData('all'), false);

  await loadAllLocaleData();
  assert.equal(hasLocaleData('all'), true);

  const spot = district.spots.find(
    (s) => realLocaleDataEn.SPOT_EN[s.id] && realLocaleDataKo.SPOT_KO[s.id],
  );
  assert.ok(spot, 'expected a spot with both EN and KO locale overlays');
  const enSpot = localizeSpot(spot, 'en');
  const koSpot = localizeSpot(spot, 'ko');
  assert.equal(matchesSpotSearch(spot, enSpot.name), true);
  assert.equal(matchesSpotSearch(spot, koSpot.name), true);

  const ev = district.events.find((e) => realLocaleDataEn.EVENT_EN[e.id]);
  assert.ok(ev, 'expected an event with EN overlay');
  assert.equal(matchesEventSearch(ev, realLocaleDataEn.EVENT_EN[ev.id].title), true);

  const stationId = Object.keys(realLocaleDataShared.STATION_LABELS)[0];
  const station = { id: stationId, name: stationId, district: 'Plaza of Memories' };
  assert.equal(
    matchesStationSearch(station, realLocaleDataShared.STATION_LABELS[stationId].en),
    true,
  );
  assert.equal(
    matchesStationSearch(station, realLocaleDataShared.STATION_LABELS[stationId].ko),
    true,
  );

  // Before locale-data-shared loads, the arrival bridge region still preserves its Spanish caption.
  registerLocaleData(null);
  assert.deepEqual(localizeRegion('Marigold Bridge', 'en'), {
    location: 'Marigold Bridge',
    caption: 'Puente de Flores',
  });
  await loadAllLocaleData();

  const koRegion = localizeRegion('Plaza of Memories', 'ko');
  assert.equal(
    matchesVisitorSearch({ name: 'Elena', district: 'Plaza of Memories' }, koRegion.location),
    true,
  );

  const npc = district.npcs[0];
  const enNpc = localizeNpc(npc, 'en');
  const koNpc = localizeNpc(npc, 'ko');
  assert.equal(matchesNpcSearch(npc, npc.name), true);
  assert.equal(matchesNpcSearch(npc, enNpc.role), true);
  assert.equal(matchesNpcSearch(npc, koNpc.role), true);

  const al = district.alebrijes[0];
  const enAl = localizeAlebrije(al, 'en');
  const koAl = localizeAlebrije(al, 'ko');
  assert.equal(matchesAlebrijeSearch(al, enAl.name), true);
  assert.equal(matchesAlebrijeSearch(al, koAl.name), true);
  assert.equal(matchesAlebrijeSearch(al, localizeRegion(al.district, 'ko').location), true);

  // Verify openDistrict() does not block entryButton on unconditional loadLocaleData(),
  // only awaits districtPromise (and loadLocaleMessages('ko') when Korean), and loads all overlays on map open/search.
  const mainJs = await readFile(path.join(rootDir, 'src/main.js'), 'utf8');
  const openDistrictStart = mainJs.indexOf('async function openDistrict()');
  assert.ok(openDistrictStart >= 0, 'openDistrict should exist in src/main.js');
  const openDistrictBody = mainJs.slice(openDistrictStart, openDistrictStart + 2500);
  assert.equal(
    openDistrictBody.includes('Promise.all([districtPromise, localeDataPromise])'),
    false,
    'openDistrict must not gate entryButton on unconditional localeDataPromise',
  );
  assert.ok(
    openDistrictBody.includes("loadLocaleMessages('ko', 'startup')"),
    'openDistrict must load only the Korean startup UI catalog on demand when locale is ko',
  );
  assert.equal(
    openDistrictBody.includes("loadLocaleMessages('ko', 'hud')"),
    false,
    'openDistrict must defer Korean post-entry HUD translations until city entry',
  );
  assert.equal(
    openDistrictBody.includes('loadDistrictKo('),
    false,
    'openDistrict must not fetch district-ko before room join',
  );
  assert.equal(
    openDistrictBody.includes('districtKoPromise'),
    false,
    'openDistrict must not gate districtReady or entryButton on districtKoPromise',
  );
  const awaitReadyIdx = openDistrictBody.indexOf('await districtReady;');
  const enableEntryIdx = openDistrictBody.indexOf('entryButton.disabled = false;');
  assert.ok(awaitReadyIdx >= 0, 'openDistrict must await districtReady');
  assert.ok(
    enableEntryIdx > awaitReadyIdx,
    'entryButton must remain disabled until districtReady resolves',
  );
  const hudSessionJs = await readFile(path.join(rootDir, 'src/hud-session.js'), 'utf8');
  assert.ok(
    hudSessionJs.includes('loadDistrictKo()'),
    'src/hud-session.js must lazily load district-ko on Korean room join',
  );
  assert.ok(
    hudSessionJs.includes('loadNpcDialogue('),
    'src/hud-session.js must prewarm and load NPC dialogue lazily',
  );
  assert.equal(
    hudSessionJs.includes('loadAllLocaleData()'),
    false,
    'src/hud-session.js must not eagerly load inactive locale overlays; map search triggers loadAllLocaleData()',
  );
  const ensureDistrictMapMatch = hudSessionJs.match(
    /function ensureDistrictMap\(\)\s*\{[\s\S]*?\n {2}\}/,
  );
  assert.ok(ensureDistrictMapMatch, 'expected ensureDistrictMap() in src/hud-session.js');
  assert.ok(
    ensureDistrictMapMatch[0].includes('loadLocaleData(activeLocale)') ||
      ensureDistrictMapMatch[0].includes('loadLocaleData(getLocale())'),
    'ensureDistrictMap() must load only the active locale data',
  );

  const districtMapJs = await readFile(path.join(rootDir, 'src/district-map.js'), 'utf8');
  assert.ok(
    districtMapJs.includes('loadAllLocaleData()'),
    'src/district-map.js must trigger loadAllLocaleData() for bilingual search',
  );
});

test('arrive() defers wayfinding, district-map, and hud-room-switcher chunks to first interaction and reuses cached mapGeometry', async () => {
  const hudJs = await readFile(path.join(rootDir, 'src/hud-session.js'), 'utf8');

  // arrive() must not eagerly invoke any of the three panel loaders
  const arriveMatch = hudJs.match(/function arrive\([^)]*\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(arriveMatch, 'expected arrive() in src/hud-session.js');
  assert.equal(
    arriveMatch[0].includes('ensureWayfinding('),
    false,
    'arrive() must not eagerly call ensureWayfinding()',
  );
  assert.equal(
    arriveMatch[0].includes('ensureDistrictMap('),
    false,
    'arrive() must not eagerly call ensureDistrictMap()',
  );
  assert.equal(
    arriveMatch[0].includes('ensureHudRoomSwitcher('),
    false,
    'arrive() must not eagerly call ensureHudRoomSwitcher()',
  );

  // drawMap() caches mapGeometry and ensureDistrictMap() passes it to createDistrictMap()
  const drawMapMatch = hudJs.match(/function drawMap\(\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(drawMapMatch, 'expected drawMap() in src/hud-session.js');
  assert.ok(
    drawMapMatch[0].includes('mapGeometry = buildMapGeometry();'),
    'drawMap() must cache buildMapGeometry() into mapGeometry',
  );
  const loadDistrictMapMatch = hudJs.match(
    /const loadDistrictMap = create(?:SingleFlight|Deferred)Loader\([\s\S]*?\n {2}\);/,
  );
  assert.ok(
    loadDistrictMapMatch,
    'expected loadDistrictMap single-flight loader in src/hud-session.js',
  );
  assert.ok(
    /createDistrictMap\(\{[\s\S]*?geometry:\s*mapGeometry\b/.test(loadDistrictMapMatch[0]),
    'loadDistrictMap must pass cached mapGeometry as geometry to createDistrictMap()',
  );

  // On-demand entry points and fallback badge rendering must remain wired
  assert.ok(
    hudJs.includes('void ensureHudRoomSwitcher().then('),
    'room-switcher overlay open must load hud-room-switcher on demand',
  );
  assert.ok(
    hudJs.includes('void ensureDistrictMap();'),
    'district-map overlay open must load district-map on demand',
  );
  assert.ok(
    hudJs.includes('void ensureWayfinding().then((wf) => wf?.locateVisitor(id));'),
    'locateVisitor must load wayfinding on demand',
  );
  assert.ok(
    hudJs.includes('void ensureWayfinding().then((wf) => wf?.toggleFollow(id));'),
    'toggleFollowVisitor must load wayfinding on demand',
  );
  const badgeMatch = hudJs.match(/function updateHudRoomBadge\(\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(badgeMatch, 'expected updateHudRoomBadge() in src/hud-session.js');
  assert.ok(
    badgeMatch[0].includes('const label = formatRoomName(getActiveRoomId());'),
    'updateHudRoomBadge() must preserve fallback room badge rendering before hud-room-switcher loads',
  );
});

test('navigation helpers are isolated and click-to-move / ground-ring are deferred past room Join', async () => {
  const [navHelpersJs, districtMapJs, wayfindingJs, clickToMoveJs, hudJs, worldJs] =
    await Promise.all([
      readFile(path.join(rootDir, 'src/navigation-helpers.js'), 'utf8'),
      readFile(path.join(rootDir, 'src/district-map.js'), 'utf8'),
      readFile(path.join(rootDir, 'src/wayfinding.js'), 'utf8'),
      readFile(path.join(rootDir, 'src/click-to-move.js'), 'utf8'),
      readFile(path.join(rootDir, 'src/hud-session.js'), 'utf8'),
      readFile(path.join(rootDir, 'src/world.js'), 'utf8'),
    ]);

  // 1. Leaf helper module must remain dependency-free
  assert.equal(
    /^\s*import\s/m.test(navHelpersJs),
    false,
    'src/navigation-helpers.js must stay dependency-free with no imports',
  );

  // 2. No static import leak from district-map -> wayfinding/click-to-move or wayfinding -> click-to-move/pathfinding
  assert.equal(
    /import\s+[\s\S]*?from\s+['"]\.\/wayfinding\.js['"]/.test(districtMapJs),
    false,
    'src/district-map.js must not statically import ./wayfinding.js',
  );
  assert.equal(
    /import\s+[\s\S]*?from\s+['"]\.\/click-to-move\.js['"]/.test(districtMapJs),
    false,
    'src/district-map.js must not statically import ./click-to-move.js',
  );
  assert.equal(
    /import\s+[\s\S]*?from\s+['"]\.\/click-to-move\.js['"]/.test(wayfindingJs),
    false,
    'src/wayfinding.js must not statically import ./click-to-move.js',
  );
  assert.equal(
    /import\s+[\s\S]*?from\s+['"]\.\/pathfinding\.js['"]/.test(wayfindingJs),
    false,
    'src/wayfinding.js must not statically import ./pathfinding.js',
  );
  assert.match(
    districtMapJs,
    /import\s*\{\s*formatMinimapWaypointLabel\s*\}\s*from\s*['"]\.\/navigation-helpers\.js['"]/,
    'src/district-map.js must import formatMinimapWaypointLabel from ./navigation-helpers.js',
  );
  assert.match(
    wayfindingJs,
    /import\s*\{\s*formatMinimapWaypointLabel,\s*lerpAngle\s*\}\s*from\s*['"]\.\/navigation-helpers\.js['"]/,
    'src/wayfinding.js must import formatMinimapWaypointLabel and lerpAngle from ./navigation-helpers.js',
  );
  assert.match(
    clickToMoveJs,
    /import\s*\{\s*lerpAngle\s*\}\s*from\s*['"]\.\/navigation-helpers\.js['"]/,
    'src/click-to-move.js must import lerpAngle from ./navigation-helpers.js',
  );

  // 3. arrive() and setLocalPlayer() must not eagerly load click-to-move or ground-ring
  const arriveMatch = hudJs.match(/function arrive\([^)]*\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(arriveMatch, 'expected arrive() in src/hud-session.js');
  assert.equal(
    arriveMatch[0].includes('ensureClickToMove('),
    false,
    'arrive() must not eagerly call ensureClickToMove()',
  );

  const setLocalPlayerMatch = worldJs.match(/setLocalPlayer\(player\)\s*\{[\s\S]*?\n {4}\},/);
  assert.ok(setLocalPlayerMatch, 'expected setLocalPlayer(player) in src/world.js');
  assert.equal(
    setLocalPlayerMatch[0].includes('ensureGroundRing('),
    false,
    'setLocalPlayer() must not eagerly call ensureGroundRing()',
  );

  // 4. Canvas pointerdown warms click-to-move & ground-ring for both touch and mouse, and pointerup awaits & replays first click
  const pointerDownMatch = hudJs.match(
    /canvas\.addEventListener\('pointerdown',\s*\(event\)\s*=>\s*\{[\s\S]*?\n {2}\}\);/,
  );
  assert.ok(pointerDownMatch, 'expected canvas pointerdown listener in src/hud-session.js');
  const warmCalls = pointerDownMatch[0].match(/ensureClickToMove\(\)/g) ?? [];
  assert.ok(
    warmCalls.length >= 2,
    'canvas pointerdown must warm ensureClickToMove() for both touch and mouse inputs',
  );

  const pointerUpMatch = hudJs.match(
    /canvas\.addEventListener\('pointerup',\s*\(event\)\s*=>\s*\{[\s\S]*?\n {2}\}\);/,
  );
  assert.ok(pointerUpMatch, 'expected canvas pointerup listener in src/hud-session.js');
  assert.ok(
    pointerUpMatch[0].includes(
      'Promise.all([ensureClickToMove(), world?.ensureGroundRing?.()]).then(',
    ),
    'canvas pointerup must await ensureClickToMove() and world.ensureGroundRing() before replaying a cold-cache click',
  );
  assert.ok(
    pointerUpMatch[0].includes('handleCanvasGroundClick(capturedGesture)'),
    'canvas pointerup must replay capturedGesture via handleCanvasGroundClick',
  );

  // 5. Verify production build output when dist/assets exists
  const assetsDir = path.join(rootDir, 'dist/assets');
  let assetFiles = [];
  try {
    assetFiles = await readdir(assetsDir);
  } catch {
    if (process.env.CI) {
      assert.fail('dist/assets must exist in CI to verify production chunk import edges');
    }
    return;
  }

  const districtMapChunk = assetFiles.find((f) => /^district-map-[^.]+\.js$/.test(f));
  const wayfindingChunk = assetFiles.find((f) => /^wayfinding-[^.]+\.js$/.test(f));
  assert.ok(districtMapChunk, 'expected built district-map chunk in dist/assets');
  assert.ok(wayfindingChunk, 'expected built wayfinding chunk in dist/assets');

  const [districtMapBuilt, wayfindingBuilt] = await Promise.all([
    readFile(path.join(assetsDir, districtMapChunk), 'utf8'),
    readFile(path.join(assetsDir, wayfindingChunk), 'utf8'),
  ]);
  assert.equal(
    /from\s*["']\.\/wayfinding-[^"']+["']/.test(districtMapBuilt),
    false,
    `built ${districtMapChunk} must not statically import wayfinding chunk`,
  );
  assert.equal(
    /from\s*["']\.\/click-to-move-[^"']+["']/.test(districtMapBuilt),
    false,
    `built ${districtMapChunk} must not statically import click-to-move chunk`,
  );
  assert.equal(
    /from\s*["']\.\/click-to-move-[^"']+["']/.test(wayfindingBuilt),
    false,
    `built ${wayfindingChunk} must not statically import click-to-move chunk`,
  );
});

test('src/main.js guards voice init races, pendingMapOpen close cancellation, and lazy audio failure recovery', async () => {
  const mainJs = await readFile(path.join(rootDir, 'src/main.js'), 'utf8');

  // Voice: deduplicates in-flight initVoiceForConnection and coalesces pre-init mic toggles
  assert.equal(
    mainJs.includes('voiceInitPromise?.then((v) => v?.toggle())'),
    false,
    'pre-init mic toggles must not queue duplicate .then(v => v?.toggle()) callbacks',
  );
  assert.ok(
    mainJs.includes('if (voiceInitPromise) return voiceInitPromise;'),
    'initVoiceForConnection must reuse in-flight voiceInitPromise across reconnects',
  );
  assert.ok(
    mainJs.includes('pendingMicToggle = !pendingMicToggle;'),
    'rapid pre-init mic toggles must coalesce via pendingMicToggle',
  );
  assert.ok(
    mainJs.includes('if (voiceMuted && !voice.muted) voice.toggleMute();'),
    'initVoiceForConnection must apply pre-init voiceMuted state',
  );

  // District map: close path cancels pendingMapOpen and checks self before opening
  const hudJs = await readFile(path.join(rootDir, 'src/hud-session.js'), 'utf8');
  const mapRegStart = hudJs.indexOf("overlayManager.register('district-map'");
  assert.ok(mapRegStart >= 0);
  const mapRegBlock = hudJs.slice(mapRegStart, mapRegStart + 900);
  assert.ok(
    /close:\s*\([^)]*\)\s*=>\s*\{[\s\S]*pendingMapOpen = null;/.test(mapRegBlock),
    'district-map close handler must cancel pendingMapOpen',
  );
  assert.match(
    hudJs,
    /if \(self\) \{\s*districtMap\.open\(openOptions\);/,
    'ensureDistrictMap must only open pending map if still in-world (self is set)',
  );

  // Lazy audio: uses createSingleFlightLoader, resets pendingUnlock and notifies UI on failure, and speaker test resets immediately
  const lazyAudioMatch = mainJs.match(/function createLazyCocoAudio\(\)\s*\{[\s\S]*?\n\}/);
  assert.ok(lazyAudioMatch, 'expected createLazyCocoAudio() in src/main.js');
  const lazyAudioBlock = lazyAudioMatch[0];
  assert.ok(
    lazyAudioBlock.includes('const ensureEngine = createSingleFlightLoader('),
    'lazy audio must use createSingleFlightLoader for single-flight retryable loading',
  );
  assert.match(
    lazyAudioBlock,
    /onError\(error\) \{\s*pendingUnlock = false;\s*console\.error\('Could not load audio engine:', error\);\s*notify\(\);/,
    'lazy audio onError handler must clear pendingUnlock, log error, and notify listeners so UI cannot stay stuck',
  );
  assert.ok(
    lazyAudioBlock.includes('return ensureEngine.peek() ?? Promise.resolve(engine);'),
    'whenPendingLoad must observe in-flight audio load via ensureEngine.peek()',
  );
  const arrivalMediaCheckJs = await readFile(
    path.join(rootDir, 'src/arrival-media-check.js'),
    'utf8',
  );
  assert.ok(
    arrivalMediaCheckJs.includes(
      'const played = await cocoAudio.playTestTone();\n    if (!played)',
    ),
    'speakerTestButton must immediately clear playing state when lazy audio load fails',
  );
});

test('src/main.js lazily loads room-switcher on toggle and hud-session on entry with retry recovery', async () => {
  const mainJs = await readFile(path.join(rootDir, 'src/main.js'), 'utf8');

  // Must not statically import room-switcher.js or hud-session.js
  assert.equal(
    /import\s+[\s\S]*?from\s+['"]\.\/room-switcher\.js['"]/.test(mainJs),
    false,
    'src/main.js must not statically import ./room-switcher.js',
  );
  assert.equal(
    /import\s+[\s\S]*?from\s+['"]\.\/hud-session\.js['"]/.test(mainJs),
    false,
    'src/main.js must not statically import ./hud-session.js',
  );

  // fetchRoomOccupancy must not eagerly trigger ensureRoomChipReconciler
  const fetchMatch = mainJs.match(/(?:async\s+)?function fetchRoomOccupancy\(\)\s*\{[\s\S]*?\n\}/);
  assert.ok(fetchMatch, 'expected fetchRoomOccupancy() in src/main.js');
  assert.equal(
    fetchMatch[0].includes('ensureRoomChipReconciler'),
    false,
    'fetchRoomOccupancy() must not eagerly load room-switcher.js before #room-switcher opens',
  );

  // ensureRoomChipReconciler uses createSingleFlightLoader for deduplication and retry recovery
  const switcherMatch = mainJs.match(
    /const ensureRoomChipReconciler = createSingleFlightLoader\([\s\S]*?\n\);/,
  );
  assert.ok(
    switcherMatch,
    'expected ensureRoomChipReconciler using createSingleFlightLoader in src/main.js',
  );
  assert.ok(
    switcherMatch[0].includes("import('./room-switcher.js')"),
    'ensureRoomChipReconciler must dynamically import ./room-switcher.js',
  );
  assert.ok(
    switcherMatch[0].includes('fallback: null'),
    'ensureRoomChipReconciler must resolve to null on failure for retry',
  );

  // ensureHudSession uses createSingleFlightLoader with rethrow for deduplication and retry recovery
  const hudMatch = mainJs.match(/const ensureHudSession = createSingleFlightLoader\([\s\S]*?\n\);/);
  assert.ok(hudMatch, 'expected ensureHudSession using createSingleFlightLoader in src/main.js');
  assert.ok(
    hudMatch[0].includes("import('./hud-session.js')"),
    'ensureHudSession must dynamically import ./hud-session.js',
  );
  assert.ok(
    hudMatch[0].includes("loadLocaleMessages(activeLocale === 'ko' ? 'ko' : 'en', 'hud')"),
    'ensureHudSession must load only the active locale hud translations in parallel with ./hud-session.js',
  );
  assert.equal(
    hudMatch[0].includes("loadLocaleMessages('en', 'hud')"),
    false,
    'ensureHudSession must not unconditionally load English hud translations in Korean sessions',
  );
  assert.ok(
    hudMatch[0].includes('rethrow: true'),
    'ensureHudSession must rethrow on failure after evicting the in-flight promise for retry',
  );
});

test('every key passed to createHudSession in src/main.js is read in src/hud-session.js', async () => {
  const [mainJs, hudJs] = await Promise.all([
    readFile(path.join(rootDir, 'src/main.js'), 'utf8'),
    readFile(path.join(rootDir, 'src/hud-session.js'), 'utf8'),
  ]);

  const callMatch = mainJs.match(/hudSession = createHudSession\(\{([\s\S]*?)\n {8}\}\);/);
  assert.ok(callMatch, 'expected createHudSession({...}) call in src/main.js');
  const passedKeys = [...callMatch[1].matchAll(/^\s{10}(\w+)(?:,|:)/gm)].map((match) => match[1]);
  assert.ok(passedKeys.length > 0, 'expected bridge properties in createHudSession call');

  const destrMatch = hudJs.match(
    /export function createHudSession\(bridge\)\s*\{\s*const \{([\s\S]*?)\} = bridge;/,
  );
  assert.ok(destrMatch, 'expected bridge destructuring in createHudSession');
  const destructuredKeys = new Set(
    [...destrMatch[1].matchAll(/^\s*(\w+),/gm)].map((match) => match[1]),
  );
  const directKeys = new Set([...hudJs.matchAll(/\bbridge\.(\w+)/g)].map((match) => match[1]));
  const readKeys = new Set([...destructuredKeys, ...directKeys]);

  const unusedKeys = passedKeys.filter((key) => !readKeys.has(key));
  assert.deepEqual(
    unusedKeys,
    [],
    `createHudSession bridge contains unused keys: ${unusedKeys.join(', ')}`,
  );

  const passedSet = new Set(passedKeys);
  const missingKeys = [...readKeys].filter((key) => !passedSet.has(key));
  assert.deepEqual(
    missingKeys,
    [],
    `createHudSession reads keys not passed by src/main.js: ${missingKeys.join(', ')}`,
  );
});

test('detectLocaleDataParts registers compact NPC_KO role and loadNpcDialogue merges lines and context lazily', async () => {
  const npc = district.npcs[0];
  const strippedNpc = { id: npc.id, name: npc.name };
  const npcWithLines = { ...npc, lines: NPC_DIALOGUE_KO[npc.id].lines };
  registerLocaleData(null);
  registerDistrictKoData(null);
  registerNpcDialogue(null);
  try {
    // Fallback to def.lines when neither NPC_KO nor dialogue is loaded
    assert.deepEqual(localizeNpc(npcWithLines, 'ko').lines, npcWithLines.lines);
    assert.deepEqual(localizeNpc(npc, 'ko').lines, []);

    // Safe fallback for stripped NPC before locale-data-ko loads (district-ko omits npcs)
    registerDistrictKoData({ events: {}, alebrijes: {} });
    assert.deepEqual(localizeNpc(strippedNpc, 'ko'), {
      name: npc.name,
      role: '',
      lines: [],
    });

    // Registering compact NPC_KO alone detects the 'ko' locale data part and preserves def.lines fallback
    registerLocaleData({ NPC_KO: realLocaleDataKo.NPC_KO });
    registerLocaleData(realLocaleDataShared, 'shared');
    assert.equal(hasLocaleData('ko'), true);
    assert.equal(hasNpcDialogue('ko'), false);
    const roleOnly = localizeNpc(strippedNpc, 'ko');
    assert.equal(roleOnly.role, realLocaleDataKo.NPC_KO[npc.id].role);
    assert.deepEqual(roleOnly.lines, []);
    assert.equal(roleOnly.context, undefined);
    assert.deepEqual(localizeNpc(npcWithLines, 'ko').lines, npcWithLines.lines);

    // Full NPC def falls back to def.lines while keeping Korean role when KO dialogue is unloaded
    const koWithDefLines = localizeNpc(npcWithLines, 'ko');
    assert.equal(koWithDefLines.role, realLocaleDataKo.NPC_KO[npc.id].role);
    assert.deepEqual(koWithDefLines.lines, npcWithLines.lines);

    // When EN dialogue is loaded before KO dialogue, Korean mode falls back to EN lines and context
    registerNpcDialogue('en', NPC_DIALOGUE_EN);
    const koWithEnFallback = localizeNpc(strippedNpc, 'ko');
    assert.equal(koWithEnFallback.role, realLocaleDataKo.NPC_KO[npc.id].role);
    assert.deepEqual(koWithEnFallback.lines, NPC_DIALOGUE_EN[npc.id].lines);
    assert.deepEqual(koWithEnFallback.context, NPC_DIALOGUE_EN[npc.id].context);

    // Loading lazy NPC dialogue merges Korean lines and context with the compact role
    await loadNpcDialogue('ko');
    assert.equal(hasNpcDialogue('ko'), true);
    const localized = localizeNpc(strippedNpc, 'ko');
    assert.equal(localized.role, realLocaleDataKo.NPC_KO[npc.id].role);
    assert.deepEqual(localized.lines, NPC_DIALOGUE_KO[npc.id].lines);
    assert.deepEqual(localized.context, NPC_DIALOGUE_KO[npc.id].context);
  } finally {
    registerDistrictKoData(null);
    registerLocaleData(null);
    registerNpcDialogue(null);
    registerLocaleData(realLocaleDataShared, 'shared');
    registerLocaleData(realLocaleDataEn, 'en');
    registerLocaleData(realLocaleDataKo, 'ko');
    registerNpcDialogue('en', NPC_DIALOGUE_EN);
    registerNpcDialogue('ko', NPC_DIALOGUE_KO);
  }
});

test('triggerInteraction awaits loadNpcDialogue, sets aria-busy, surfaces retryable errors, handles locale switches, and skips empty speech toasts', async () => {
  const hudSrc = await readFile(path.join(rootDir, 'src/hud-session.js'), 'utf8');
  const fnMatch = hudSrc.match(/function triggerInteraction\(\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(fnMatch, 'Expected triggerInteraction in src/hud-session.js');

  let activeLocale = 'en';
  const loadedLocales = new Set();
  const loadHistory = [];
  const pendingLoads = [];
  const toasts = [];
  const deferredErrors = [];
  const spotActionAttrs = new Map();
  const spotAction = {
    setAttribute: (k, v) => spotActionAttrs.set(k, String(v)),
    removeAttribute: (k) => spotActionAttrs.delete(k),
    getAttribute: (k) => spotActionAttrs.get(k) ?? null,
  };
  const npcAgent = {
    def: { id: 'npc-hector' },
    lineCursor: 0,
    x: 2,
    north: 2,
    floor: 0,
  };
  let nextSpeechText = null;

  const sandbox = {
    self: { x: 0, north: 0, floor: 0, angle: 0 },
    activeAction: { type: 'npc', npc: npcAgent },
    npcTalkPending: false,
    spotAction,
    place: 'Marigold Bridge',
    regionAt: () => ['Marigold Bridge'],
    discoveredSpots: new Set(),
    metNpcs: new Set(),
    npcs: district.npcs,
    NPC_TALK_CELEBRATE: {},
    getLocale: () => activeLocale,
    hasNpcDialogue: (loc) => loadedLocales.has(loc),
    loadNpcDialogue: (loc) => {
      loadHistory.push(loc);
      return new Promise((resolve, reject) => {
        pendingLoads.push({ loc, resolve, reject });
      });
    },
    showHudDeferredLoadError: (prefix, onRetry) => {
      deferredErrors.push({ prefix, onRetry });
      return true;
    },
    world: {
      npcs: {
        talk(agent) {
          if (nextSpeechText !== null) {
            const text = nextSpeechText;
            nextSpeechText = null;
            return { name: 'Héctor', role: 'Guide Guitarist', sound: 'guitar', text };
          }
          agent.lineCursor += 1;
          return {
            name: 'Héctor',
            role: 'Guide Guitarist',
            sound: 'guitar',
            text: `[${activeLocale}] Line ${agent.lineCursor}`,
          };
        },
      },
      alebrijes: { hasNearby: () => false },
      celebrate: () => {},
    },
    cocoAudio: { playNpcTalkChime: () => {} },
    persistJournalProgress: () => {},
    districtMap: { syncProgress: () => {} },
    t,
    showToast: (title, detail) => toasts.push({ title, detail }),
  };

  const triggerInteraction = vm.runInNewContext(`(${fnMatch[0]})`, sandbox);

  // First click starts loading with aria-busy="true"; second concurrent click is ignored while pending.
  triggerInteraction();
  triggerInteraction();
  assert.deepEqual(loadHistory, ['en']);
  assert.equal(sandbox.npcTalkPending, true);
  assert.equal(spotAction.getAttribute('aria-busy'), 'true');
  assert.equal(npcAgent.lineCursor, 0);
  assert.equal(toasts.length, 0);

  // Simulate network failure: clears pending/aria-busy, surfaces retryable 'npc' error without advancing lineCursor.
  pendingLoads.shift().reject(new Error('offline'));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(sandbox.npcTalkPending, false);
  assert.equal(spotAction.getAttribute('aria-busy'), null);
  assert.equal(npcAgent.lineCursor, 0);
  assert.equal(toasts.length, 0);
  assert.equal(deferredErrors.length, 1);
  assert.equal(deferredErrors[0].prefix, 'npc');

  // Retry callback exits safely if self is cleared (player left session).
  const savedSelf = sandbox.self;
  sandbox.self = null;
  deferredErrors[0].onRetry();
  assert.deepEqual(loadHistory, ['en']);
  assert.equal(sandbox.npcTalkPending, false);
  sandbox.self = savedSelf;

  // Invoking the retry callback with an active session retries loading and speaks once resolved.
  deferredErrors[0].onRetry();
  assert.deepEqual(loadHistory, ['en', 'en']);
  assert.equal(sandbox.npcTalkPending, true);
  assert.equal(spotAction.getAttribute('aria-busy'), 'true');
  loadedLocales.add('en');
  pendingLoads.shift().resolve();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(sandbox.npcTalkPending, false);
  assert.equal(spotAction.getAttribute('aria-busy'), null);
  assert.equal(npcAgent.lineCursor, 1);
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].detail, '[en] Line 1');

  // Mid-fetch locale switch to an already-loaded locale continues talking instead of aborting.
  activeLocale = 'ko';
  triggerInteraction();
  assert.deepEqual(loadHistory, ['en', 'en', 'ko']);
  assert.equal(sandbox.npcTalkPending, true);
  assert.equal(spotAction.getAttribute('aria-busy'), 'true');
  activeLocale = 'en';
  pendingLoads.shift().resolve();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(sandbox.npcTalkPending, false);
  assert.equal(spotAction.getAttribute('aria-busy'), null);
  assert.equal(toasts.length, 2);
  assert.equal(toasts[1].detail, '[en] Line 2');

  // Mid-fetch locale switch to an unloaded locale keeps busy state, loads the new locale, then talks.
  loadedLocales.clear();
  activeLocale = 'en';
  triggerInteraction();
  assert.deepEqual(loadHistory, ['en', 'en', 'ko', 'en']);
  activeLocale = 'ko';
  loadedLocales.add('en');
  pendingLoads.shift().resolve();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(loadHistory, ['en', 'en', 'ko', 'en', 'ko']);
  assert.equal(sandbox.npcTalkPending, true);
  assert.equal(spotAction.getAttribute('aria-busy'), 'true');
  loadedLocales.add('ko');
  pendingLoads.shift().resolve();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(sandbox.npcTalkPending, false);
  assert.equal(spotAction.getAttribute('aria-busy'), null);
  assert.equal(toasts.length, 3);
  assert.equal(toasts[2].detail, '[ko] Line 3');

  // Empty speech.text suppresses speech toast.
  nextSpeechText = '';
  triggerInteraction();
  assert.equal(toasts.length, 3);
});

test('triggerInteraction finishes NPC talk after mid-load locale switches, handles rapid switches, guards room leave, and skips empty speech', async () => {
  const hudSrc = await readFile(path.join(rootDir, 'src/hud-session.js'), 'utf8');
  const fnMatch = hudSrc.match(/function triggerInteraction\(\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(fnMatch, 'Expected triggerInteraction in src/hud-session.js');

  let activeLocale = 'en';
  const loadedLocales = new Set();
  const loadRequests = [];
  const pendingResolvers = new Map();
  const toasts = [];
  let nextSpeechText = null;
  const npcAgent = {
    def: { id: 'npc-hector' },
    lineCursor: 0,
    x: 2,
    north: 2,
    floor: 0,
  };

  const sandbox = {
    self: { x: 0, north: 0, floor: 0, angle: 0 },
    activeAction: { type: 'npc', npc: npcAgent },
    npcTalkPending: false,
    place: 'Marigold Bridge',
    regionAt: () => ['Marigold Bridge'],
    discoveredSpots: new Set(),
    metNpcs: new Set(),
    npcs: district.npcs,
    NPC_TALK_CELEBRATE: {},
    getLocale: () => activeLocale,
    hasNpcDialogue: (loc) => loadedLocales.has(loc),
    loadNpcDialogue: (loc) => {
      loadRequests.push(loc);
      return new Promise((resolve) => {
        pendingResolvers.set(loc, () => {
          loadedLocales.add(loc);
          resolve();
        });
      });
    },
    world: {
      npcs: {
        talk(agent) {
          agent.lineCursor += 1;
          return {
            name: 'Héctor',
            role: activeLocale === 'ko' ? '길잡이 기타리스트' : 'Guide Guitarist',
            sound: 'guitar',
            text: nextSpeechText ?? `${activeLocale}:Line ${agent.lineCursor}`,
          };
        },
      },
      alebrijes: { hasNearby: () => false },
      celebrate: () => {},
    },
    cocoAudio: { playNpcTalkChime: () => {} },
    persistJournalProgress: () => {},
    districtMap: { syncProgress: () => {} },
    t,
    showToast: (title, detail) => toasts.push({ title, detail }),
  };

  const triggerInteraction = vm.runInNewContext(`(${fnMatch[0]})`, sandbox);

  // 1. Mid-load locale switch (en -> ko): awaits ko dialogue and completes talk in ko.
  triggerInteraction();
  assert.deepEqual(loadRequests, ['en']);
  assert.equal(sandbox.npcTalkPending, true);
  activeLocale = 'ko';
  pendingResolvers.get('en')();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(loadRequests, ['en', 'ko']);
  assert.equal(sandbox.npcTalkPending, true);
  assert.equal(toasts.length, 0);
  pendingResolvers.get('ko')();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(sandbox.npcTalkPending, false);
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].detail, 'ko:Line 1');

  // 2. Rapid switches (ko -> en -> ko) while loading: clears npcTalkPending cleanly and finishes once stabilized.
  loadedLocales.clear();
  loadRequests.length = 0;
  pendingResolvers.clear();
  activeLocale = 'ko';
  triggerInteraction();
  activeLocale = 'en';
  pendingResolvers.get('ko')();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(loadRequests, ['ko', 'en']);
  assert.equal(sandbox.npcTalkPending, true);
  activeLocale = 'ko';
  pendingResolvers.get('en')();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(sandbox.npcTalkPending, false);
  assert.equal(toasts.length, 2);
  assert.equal(toasts[1].detail, 'ko:Line 2');

  // 3. Player leaves room (self becomes null) mid-load: clears npcTalkPending and skips finishNpcTalk.
  loadedLocales.clear();
  loadRequests.length = 0;
  pendingResolvers.clear();
  activeLocale = 'en';
  triggerInteraction();
  assert.equal(sandbox.npcTalkPending, true);
  sandbox.self = null;
  activeLocale = 'ko';
  pendingResolvers.get('en')();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(loadRequests, ['en']);
  assert.equal(sandbox.npcTalkPending, false);
  assert.equal(toasts.length, 2);

  // 4. Empty speech text is skipped without showing a toast or marking NPC met.
  sandbox.self = { x: 0, north: 0, floor: 0, angle: 0 };
  sandbox.metNpcs.clear();
  loadedLocales.add('en');
  activeLocale = 'en';
  nextSpeechText = '   ';
  triggerInteraction();
  assert.equal(toasts.length, 2);
  assert.equal(sandbox.metNpcs.size, 0);
});

test('createDistrictSystemsLoader loads transit on init, defers npcs behind syncNpcs, applies latest scale/density/locale, reuses instances, and recovers from rejections', async () => {
  const scene = { id: 'scene' };
  const names = { id: 'names' };
  let pointScale = 360;
  let particleDensity = 1;
  let transitCalls = 0;
  let npcCalls = 0;
  let resolveTransit;
  let resolveNpcs;
  const transitInstances = [];
  const npcInstances = [];
  const npcEvents = [];

  const loader = createDistrictSystemsLoader(scene, names, {
    getPointScale: () => pointScale,
    getParticleDensity: () => particleDensity,
    loadTransit: () => {
      transitCalls += 1;
      return new Promise((resolve) => {
        resolveTransit = resolve;
      });
    },
    loadNpcs: () => {
      npcCalls += 1;
      return new Promise((resolve) => {
        resolveNpcs = resolve;
      });
    },
  });

  assert.equal(loader.transit, null);
  assert.equal(loader.npcs, null);

  // Trigger init() twice concurrently -> only transit runs; npcs stay deferred behind syncNpcs()
  const p1 = loader.init();
  const p2 = loader.init();
  assert.equal(p2, p1, 'concurrent init() calls must share the same promise');
  assert.equal(transitCalls, 1);
  assert.equal(npcCalls, 0, 'init() must defer npcs until syncNpcs()');

  resolveTransit({
    createTransitSystem(s) {
      const inst = { kind: 'transit', scene: s };
      transitInstances.push(inst);
      return inst;
    },
  });

  const result = await p1;
  assert.equal(result.transit, transitInstances[0]);
  assert.equal(result.npcs, null);
  assert.equal(loader.transit, transitInstances[0]);
  assert.equal(loader.npcs, null);

  // Trigger syncNpcs() twice concurrently -> loads npcs once and applies latest scale/density/locale
  const np1 = loader.syncNpcs();
  const np2 = loader.syncNpcs();
  assert.equal(np2, np1, 'concurrent syncNpcs() calls must share the same promise');
  assert.equal(npcCalls, 1);

  // Simulate resize and quality change while dynamic import is in flight
  pointScale = 540;
  particleDensity = 0.5;

  resolveNpcs({
    createNpcSystem(s, n) {
      const inst = {
        kind: 'npcs',
        scene: s,
        names: n,
        setScale(v) {
          npcEvents.push(['setScale', v]);
        },
        setDensity(v) {
          npcEvents.push(['setDensity', v]);
        },
        refreshLocale() {
          npcEvents.push(['refreshLocale']);
        },
      };
      npcInstances.push(inst);
      return inst;
    },
  });

  const mountedNpcs = await np1;
  assert.equal(mountedNpcs, npcInstances[0]);
  assert.equal(loader.npcs, npcInstances[0]);
  assert.deepEqual(npcEvents, [['setScale', 540], ['setDensity', 0.5], ['refreshLocale']]);

  // Repeated init() and syncNpcs() calls reuse the same instances without re-invoking loaders
  const repeated = await loader.init();
  assert.equal(repeated.transit, transitInstances[0]);
  assert.equal(await loader.syncNpcs(), npcInstances[0]);
  assert.equal(transitCalls, 1);
  assert.equal(npcCalls, 1);

  // Simulated rejection of either dynamic import clears pending state so retry succeeds cleanly
  let failTransitOnce = true;
  let failNpcsOnce = true;
  let retryTransitCalls = 0;
  let retryNpcCalls = 0;
  const retryLoader = createDistrictSystemsLoader(scene, names, {
    loadTransit: async () => {
      retryTransitCalls += 1;
      if (failTransitOnce) {
        failTransitOnce = false;
        throw new Error('simulated transit chunk failure');
      }
      return {
        createTransitSystem: () => ({ kind: 'transit-retry' }),
      };
    },
    loadNpcs: async () => {
      retryNpcCalls += 1;
      if (failNpcsOnce) {
        failNpcsOnce = false;
        throw new Error('simulated npcs chunk failure');
      }
      return {
        createNpcSystem: () => ({
          kind: 'npcs-retry',
          setScale() {},
          setDensity() {},
          refreshLocale() {},
        }),
      };
    },
  });

  await assert.rejects(() => retryLoader.init(), /simulated transit chunk failure/);
  assert.equal(retryLoader.transit, null);
  assert.equal(retryLoader.npcs, null);
  assert.equal(retryTransitCalls, 1);
  assert.equal(retryNpcCalls, 0);

  const recovered = await retryLoader.init();
  assert.equal(recovered.transit.kind, 'transit-retry');
  assert.equal(retryTransitCalls, 2, 'failed transit loader must retry cleanly');

  await assert.rejects(() => retryLoader.syncNpcs(), /simulated npcs chunk failure/);
  assert.equal(retryLoader.npcs, null);
  assert.equal(retryNpcCalls, 1);

  const recoveredNpcs = await retryLoader.syncNpcs();
  assert.equal(recoveredNpcs.kind, 'npcs-retry');
  assert.equal(retryNpcCalls, 2, 'failed npc loader must retry cleanly');

  // Verify src/world.js has no static imports of npcs.js or transit.js and src/main.js wires syncNpcs after loadDistrictNpcs
  const [worldJs, mainJs] = await Promise.all([
    readFile(path.join(rootDir, 'src/world.js'), 'utf8'),
    readFile(path.join(rootDir, 'src/main.js'), 'utf8'),
  ]);
  assert.equal(
    /import\s+[\s\S]*?from\s+['"]\.\/npcs\.js['"]/.test(worldJs),
    false,
    'src/world.js must not statically import ./npcs.js',
  );
  assert.equal(
    /import\s+[\s\S]*?from\s+['"]\.\/transit\.js['"]/.test(worldJs),
    false,
    'src/world.js must not statically import ./transit.js',
  );
  assert.ok(
    mainJs.includes('await world.initDistrict();'),
    'src/main.js openDistrict() must await world.initDistrict() before enabling entry',
  );
  const hudSessionMatch = mainJs.match(
    /const ensureHudSession = createSingleFlightLoader\([\s\S]*?createHudSession\(/,
  );
  assert.ok(hudSessionMatch, 'expected ensureHudSession in src/main.js');
  assert.ok(
    hudSessionMatch[0].includes('loadDistrictNpcs()') &&
      hudSessionMatch[0].includes('world?.syncNpcs?.()'),
    'ensureHudSession() must load district-npcs and call world?.syncNpcs?.() before createHudSession()',
  );
  const inviteMatch = mainJs.match(/function preloadInviteNav\(\)\s*\{[\s\S]*?\n\}/);
  assert.ok(inviteMatch, 'expected preloadInviteNav() in src/main.js');
  assert.ok(
    inviteMatch[0].includes('loadDistrictNpcs()') && inviteMatch[0].includes('world?.syncNpcs?.()'),
    'preloadInviteNav() must load district-npcs and call world?.syncNpcs?.()',
  );
});

test('createLazyPresentationScreens buffers slide, deck, step, and locale updates before hydration and replays deterministically', async () => {
  const THREE = await import('three');
  const { createPresentationScreens } = await import('../src/presentation-screens.js');
  const prevDoc = globalThis.document;
  const prevLocale = getLocale();
  const canvases = [];
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      const calls = [];
      const ctx = {
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 0,
        font: '',
        createLinearGradient: () => ({ addColorStop() {} }),
        fillRect() {},
        strokeRect() {},
        measureText: (text) => ({ width: String(text).length * 8 }),
        fillText(text) {
          calls.push(String(text));
        },
        drawImage() {},
      };
      const canvas = {
        width: 0,
        height: 0,
        calls,
        getContext(kind) {
          assert.equal(kind, '2d');
          return ctx;
        },
      };
      canvases.push(canvas);
      return canvas;
    },
  };

  try {
    setLocale('en');
    const scene = new THREE.Scene();
    let loadCalls = 0;
    let resolveLoad;
    const screens = createLazyPresentationScreens(scene, {
      loadModule: () => {
        loadCalls += 1;
        return new Promise((resolve) => {
          resolveLoad = resolve;
        });
      },
    });

    // Safe fallback before hydration and no eager load on refreshLocale alone
    assert.equal(screens.getSlide('meeting-consejo'), null);
    assert.equal(screens.getSlide('meeting-mirador'), null);
    assert.deepEqual(screens.getSlides(), {});
    screens.refreshLocale();
    assert.equal(loadCalls, 0, 'refreshLocale before hydration must not trigger eager chunk load');

    // Buffer all mutation types before chunk resolves
    const customDeck = {
      id: 'deck-alpha',
      title: 'Q4 Plan',
      slides: [
        { kind: 'text', title: 'Custom 1', subtitle: 'Sub 1', bullets: ['A'] },
        { kind: 'text', title: 'Custom 2', subtitle: 'Sub 2', bullets: ['B'] },
        { kind: 'text', title: 'Custom 3', subtitle: 'Sub 3', bullets: ['C'] },
      ],
    };
    const slideMap = { 'meeting-consejo': 1, 'meeting-mirador': 2 };
    screens.setSlides(slideMap);
    // Mutating caller object after call must not alter buffered replay
    slideMap['meeting-consejo'] = 0;
    screens.setDecks(
      { 'meeting-consejo': customDeck },
      { 'meeting-consejo': 0, 'meeting-mirador': 2 },
    );
    assert.equal(screens.stepSlide('meeting-consejo', 1), null);
    assert.equal(screens.setSlide('meeting-mirador', 3), null);
    assert.equal(screens.setDeck('meeting-mirador', null, 1), null);
    assert.equal(screens.stepSlide('meeting-mirador', 1), null);
    assert.equal(
      loadCalls,
      1,
      'concurrent pre-hydration mutations must share a single-flight load',
    );
    assert.equal(canvases.length, 0, 'no canvases should be created before hydration completes');

    setLocale('ko');
    screens.refreshLocale();

    resolveLoad({ createPresentationScreens });
    await screens.ensure();

    assert.equal(canvases.length, 2, 'both meeting room canvases should mount after hydration');
    const consejo = screens.getSlide('meeting-consejo');
    const mirador = screens.getSlide('meeting-mirador');
    assert.equal(consejo.deckId, 'deck-alpha');
    assert.equal(consejo.index, 1);
    assert.equal(consejo.title, 'Custom 2');
    assert.equal(consejo.footer, '슬라이드 2 / 3');
    assert.equal(mirador.isCustomDeck, false);
    assert.equal(mirador.index, 2);
    assert.equal(mirador.footer, '슬라이드 3 / 4');
    assert.ok(
      canvases[0].calls.includes('Custom 2'),
      'expected replayed custom slide title drawn on meeting-consejo canvas',
    );
    assert.ok(
      canvases[1].calls.includes('슬라이드 3 / 4'),
      'expected replayed localized slide footer drawn on meeting-mirador canvas',
    );

    // Failure recovery preserves buffered state for retry
    let attempts = 0;
    const errors = [];
    const retryScene = new THREE.Scene();
    const retryScreens = createLazyPresentationScreens(retryScene, {
      loadModule: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error('simulated screens chunk error');
        return { createPresentationScreens };
      },
      onError: (err) => errors.push(err.message),
    });
    retryScreens.setSlide('meeting-consejo', 2);
    await retryScreens.ensure();
    assert.deepEqual(errors, ['simulated screens chunk error']);
    assert.equal(retryScreens.getSlide('meeting-consejo'), null);

    retryScreens.stepSlide('meeting-consejo', 1);
    await retryScreens.ensure();
    assert.equal(attempts, 2);
    assert.equal(retryScreens.getSlide('meeting-consejo').index, 3);
  } finally {
    setLocale(prevLocale);
    globalThis.document = prevDoc;
  }
});

test('src/world.js keeps presentation-screens and city-batching dynamic and overlaps city-batching import with ciudad.glb', async () => {
  const worldJs = await readFile(path.join(rootDir, 'src/world.js'), 'utf8');
  assert.equal(
    /import\s+[\s\S]*?from\s+['"]\.\/presentation-screens\.js['"]/.test(worldJs),
    false,
    'src/world.js must not statically import ./presentation-screens.js',
  );
  assert.equal(
    /export\s+[\s\S]*?from\s+['"]\.\/presentation-screens\.js['"]/.test(worldJs),
    false,
    'src/world.js must not statically re-export ./presentation-screens.js',
  );
  assert.equal(
    /import\s+[\s\S]*?from\s+['"]\.\/city-batching\.js['"]/.test(worldJs),
    false,
    'src/world.js must not statically import ./city-batching.js',
  );
  assert.equal(
    /export\s+[\s\S]*?from\s+['"]\.\/city-batching\.js['"]/.test(worldJs),
    false,
    'src/world.js must not statically re-export ./city-batching.js',
  );

  const loadMatch = worldJs.match(/async load\([\s\S]*?finally\s*\{/);
  assert.ok(loadMatch, 'expected async load() in src/world.js');
  const loadBody = loadMatch[0];
  assert.ok(
    loadBody.includes("import('./city-batching.js')"),
    'world.load() must dynamically import ./city-batching.js',
  );
  assert.ok(
    loadBody.includes('Promise.all([') && loadBody.includes('promise'),
    'world.load() must overlap ./city-batching.js import with pendingCity.promise via Promise.all',
  );
});
