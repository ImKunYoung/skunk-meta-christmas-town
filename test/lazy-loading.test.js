import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import district from '../shared/district.json' with { type: 'json' };
import {
  hasLocaleData,
  loadLocaleData,
  localizeRegion,
  localizeSpot,
  registerLocaleData,
} from '../src/i18n-core.js';
import * as realLocaleData from '../src/locale-data.js';
import {
  matchesEventSearch,
  matchesSpotSearch,
  matchesStationSearch,
  matchesVisitorSearch,
} from '../src/search.js';

const rootDir = fileURLToPath(new URL('..', import.meta.url));

test('loadLocaleData invokes loader synchronously, deduplicates in-flight calls, and recovers from synchronous throws', async () => {
  const prevLoaded = hasLocaleData();
  registerLocaleData(null);
  assert.equal(hasLocaleData(), false);

  try {
    // Synchronous throw must become a rejected promise and not poison future retries
    let syncThrowCalls = 0;
    const syncThrowPromise = loadLocaleData(() => {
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
    const first = loadLocaleData(() => {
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

    const second = loadLocaleData(() => {
      loadCalls += 1;
      return Promise.resolve(realLocaleData);
    });
    assert.equal(loadCalls, 1, 'concurrent loadLocaleData calls must share the in-flight promise');
    assert.equal(second, first);

    resolveDeferred(realLocaleData);
    const loaded = await first;
    assert.equal(loaded, realLocaleData);
    assert.equal(hasLocaleData(), true);
  } finally {
    registerLocaleData(prevLoaded ? realLocaleData : null);
  }
});

test('loadLocaleData clears failed promise cache so subsequent retries succeed', async () => {
  const prevLoaded = hasLocaleData();
  registerLocaleData(null);
  assert.equal(hasLocaleData(), false);

  try {
    let attempts = 0;
    await assert.rejects(
      () =>
        loadLocaleData(async () => {
          attempts += 1;
          throw new Error('simulated chunk network failure');
        }),
      /simulated chunk network failure/,
    );
    assert.equal(attempts, 1);
    assert.equal(hasLocaleData(), false, 'failed load must not mark locale data as loaded');

    const loaded = await loadLocaleData(async () => {
      attempts += 1;
      return realLocaleData;
    });
    assert.equal(
      attempts,
      2,
      'retry after failure must invoke loader instead of reusing failed promise',
    );
    assert.equal(loaded, realLocaleData);
    assert.equal(hasLocaleData(), true);

    const cached = await loadLocaleData(async () => {
      attempts += 1;
      throw new Error('should not be called once locale data is cached');
    });
    assert.equal(attempts, 2, 'subsequent call should return cached locale data');
    assert.equal(cached, realLocaleData);
  } finally {
    registerLocaleData(prevLoaded ? realLocaleData : null);
  }
});

test('bilingual search matches both EN and KO after loadLocaleData and main.js gates entry on locale-data', async () => {
  await loadLocaleData();
  assert.equal(hasLocaleData(), true);

  const spot = district.spots.find(
    (s) => realLocaleData.SPOT_EN[s.id] && realLocaleData.SPOT_KO[s.id],
  );
  assert.ok(spot, 'expected a spot with both EN and KO locale overlays');
  const enSpot = localizeSpot(spot, 'en');
  const koSpot = localizeSpot(spot, 'ko');
  assert.equal(matchesSpotSearch(spot, enSpot.name), true);
  assert.equal(matchesSpotSearch(spot, koSpot.name), true);

  const ev = district.events.find((e) => realLocaleData.EVENT_EN[e.id]);
  assert.ok(ev, 'expected an event with EN overlay');
  assert.equal(matchesEventSearch(ev, realLocaleData.EVENT_EN[ev.id].title), true);

  const stationId = Object.keys(realLocaleData.STATION_LABELS)[0];
  const station = { id: stationId, name: stationId, district: 'Plaza of Memories' };
  assert.equal(matchesStationSearch(station, realLocaleData.STATION_LABELS[stationId].en), true);
  assert.equal(matchesStationSearch(station, realLocaleData.STATION_LABELS[stationId].ko), true);

  const koRegion = localizeRegion('Plaza of Memories', 'ko');
  assert.equal(
    matchesVisitorSearch({ name: 'Elena', district: 'Plaza of Memories' }, koRegion.location),
    true,
  );

  // Verify entry button is only unlocked after districtPromise AND localeDataPromise resolve
  const mainJs = await readFile(path.join(rootDir, 'src/main.js'), 'utf8');
  const openDistrictStart = mainJs.indexOf('async function openDistrict()');
  assert.ok(openDistrictStart >= 0, 'openDistrict should exist in src/main.js');
  const openDistrictBody = mainJs.slice(openDistrictStart, openDistrictStart + 2500);
  const promiseAllIdx = openDistrictBody.indexOf(
    'Promise.all([districtPromise, localeDataPromise])',
  );
  const awaitReadyIdx = openDistrictBody.indexOf('await districtReady;');
  const enableEntryIdx = openDistrictBody.indexOf('entryButton.disabled = false;');
  assert.ok(promiseAllIdx >= 0, 'openDistrict must combine districtPromise and localeDataPromise');
  assert.ok(awaitReadyIdx > promiseAllIdx, 'openDistrict must await districtReady');
  assert.ok(
    enableEntryIdx > awaitReadyIdx,
    'entryButton must remain disabled until localeDataPromise resolves (so post-join search always has locale-data)',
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
  assert.ok(
    hudJs.includes('if (self) {\n              districtMap.open(openOptions);'),
    'ensureDistrictMap must only open pending map if still in-world (self is set)',
  );

  // Lazy audio: resets loadPromise/pendingUnlock and notifies UI on failure, and speaker test resets immediately
  const lazyAudioStart = mainJs.indexOf('function createLazyCocoAudio()');
  assert.ok(lazyAudioStart >= 0);
  const lazyAudioBlock = mainJs.slice(lazyAudioStart, lazyAudioStart + 2000);
  assert.ok(
    lazyAudioBlock.includes('loadPromise = null;\n          pendingUnlock = false;'),
    'lazy audio catch handler must clear loadPromise and pendingUnlock',
  );
  assert.ok(
    lazyAudioBlock.includes(
      "console.error('Could not load audio engine:', error);\n          notify();",
    ),
    'lazy audio catch handler must notify listeners so UI cannot stay stuck',
  );
  assert.ok(
    mainJs.includes('const played = await cocoAudio.playTestTone();\n  if (!played)'),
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

  // ensureRoomChipReconciler deduplicates in-flight loads and resets promise on failure
  const switcherMatch = mainJs.match(/function ensureRoomChipReconciler\(\)\s*\{[\s\S]*?\n\}/);
  assert.ok(switcherMatch, 'expected ensureRoomChipReconciler() in src/main.js');
  assert.ok(
    switcherMatch[0].includes("import('./room-switcher.js')"),
    'ensureRoomChipReconciler() must dynamically import ./room-switcher.js',
  );
  assert.ok(
    switcherMatch[0].includes('roomChipReconcilerPromise = null;'),
    'ensureRoomChipReconciler() must reset roomChipReconcilerPromise on failure for retry',
  );

  // ensureHudSession deduplicates in-flight loads and resets promise on failure
  const hudMatch = mainJs.match(/function ensureHudSession\(\)\s*\{[\s\S]*?\n\}/);
  assert.ok(hudMatch, 'expected ensureHudSession() in src/main.js');
  assert.ok(
    hudMatch[0].includes("import('./hud-session.js')"),
    'ensureHudSession() must dynamically import ./hud-session.js',
  );
  assert.ok(
    hudMatch[0].includes('hudSessionPromise = null;'),
    'ensureHudSession() must reset hudSessionPromise on failure for retry',
  );
});
