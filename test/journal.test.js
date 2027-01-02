import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import * as THREE from 'three';
import { alebrijes, allTransitPlatforms, events, npcs, spots } from '../shared/navigation.js';
import { getLocale, localizeNpc, localizeRegion, setLocale, t } from '../src/i18n.js';
import {
  buildResidentDistrictOptions,
  districtOf,
  groupByDistrict,
  loadProgress,
  nearestTransitPlatform,
  RESIDENT_OTHER_DISTRICT_KEY,
  resolveResidentParentDistrict,
  STORAGE_KEY,
  saveProgress,
  spotCategory,
} from '../src/journal.js';
import { REGION_LABELS } from '../src/locale-data-shared.js';
import {
  isMusicalPerformer,
  MUSICAL_SOUNDS,
  NPC_SOUND_CATEGORIES,
  resolveNpcSoundCategory,
} from '../src/npc-performers.js';
import { createNpcSystem } from '../src/npcs.js';
import { withMockDom } from './helpers/mock-dom.js';
import { worldCounts, worldIds } from './helpers/world-manifest.js';

function createMemoryStorage() {
  const store = new Map();
  return {
    get length() {
      return store.size;
    },
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(key, String(value));
    },
    removeItem(key) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
  };
}

test('loadProgress and saveProgress persist only valid landmark and event IDs', () => {
  const storage = createMemoryStorage();
  const validSpots = new Set(spots.map((s) => s.id));
  const validEvents = new Set(events.map((e) => e.id));

  // Empty sets should not write to storage
  saveProgress(new Set(), new Set(), storage);
  assert.equal(storage.length, 0);

  const sampleSpot = spots[0].id;
  const sampleEvent = events[0].id;
  saveProgress(new Set([sampleSpot]), new Set([sampleEvent]), storage);
  assert.equal(storage.length, 1);

  const stored = JSON.parse(storage.getItem(STORAGE_KEY));
  assert.deepEqual(stored, { spots: [sampleSpot], events: [sampleEvent] });

  // Inject an unknown ID and verify loadProgress filters it out
  storage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      spots: [sampleSpot, 'nonexistent-spot'],
      events: [sampleEvent, 'nonexistent-event'],
    }),
  );
  const loaded = loadProgress(validSpots, validEvents, storage);
  assert.deepEqual([...loaded.spots], [sampleSpot]);
  assert.deepEqual([...loaded.events], [sampleEvent]);
});

test('loadProgress handles corrupt JSON gracefully', () => {
  const storage = createMemoryStorage();
  storage.setItem(STORAGE_KEY, '{not valid json');
  const loaded = loadProgress(new Set(['a']), new Set(['b']), storage);
  assert.equal(loaded.spots.size, 0);
  assert.equal(loaded.events.size, 0);
});

test('spotCategory maps every district landmark kind to a valid filter category', () => {
  const allowed = new Set(['transit', 'cafes', 'shrines', 'shops']);
  assert.equal(spots.length, worldCounts.spots);
  for (const spot of spots) {
    const cat = spotCategory(spot.kind);
    assert.ok(allowed.has(cat), `Unexpected category ${cat} for spot kind ${spot.kind}`);
  }
  assert.equal(spotCategory('cafe'), 'cafes');
  assert.equal(spotCategory('shop'), 'shops');
  assert.equal(spotCategory('supermarket'), 'shops');
  assert.equal(spotCategory('station'), 'transit');
  assert.equal(spotCategory('shrine'), 'shrines');

  const transitHubs = spots.filter((spot) => spotCategory(spot.kind) === 'transit');
  assert.equal(
    transitHubs.length,
    worldCounts.stationSpots,
    `expected all ${worldCounts.stationSpots} unique physical transit terminals in transit`,
  );
  const transitHubIdList = transitHubs.map((spot) => spot.id).sort();
  assert.deepEqual(transitHubIdList, worldIds.stationSpots);
  for (const requiredId of [
    'grand-central-station',
    'station-crown-hub',
    'station-mirador-velas',
    'station-terrazas-oeste',
  ]) {
    assert.ok(transitHubIdList.includes(requiredId), `expected ${requiredId} in transit hubs`);
  }
});

test('districtOf, nearestTransitPlatform, and groupByDistrict work across all spots and platforms', () => {
  const platforms = allTransitPlatforms();
  assert.equal(platforms.length, worldCounts.transitPlatforms);

  for (const [spotId, expectedPlatformId] of [
    ['cafe-velas', 'trolley:velas'],
    ['candlelit-shrine', 'trolley:velas'],
    ['cafe-mirador-west', 'trolley:west-mirador'],
    ['plaza-mirador-w', 'trolley:west-mirador'],
    ['supermarket-grand', 'trolley:lower-city'],
    ['meeting-consejo', 'trolley:lower-city'],
  ]) {
    const sp = spots.find((s) => s.id === spotId);
    assert.ok(sp, `expected spot ${spotId}`);
    const nearest = nearestTransitPlatform(sp.x, sp.north, sp.floor, platforms);
    assert.equal(
      nearest?.id,
      expectedPlatformId,
      `expected ${spotId} to route to ${expectedPlatformId}, got ${nearest?.id}`,
    );
  }

  const cafeMarigold = spots.find((s) => s.id === 'cafe-marigold');
  assert.ok(cafeMarigold);
  assert.equal(districtOf(cafeMarigold.x, cafeMarigold.north, cafeMarigold.floor), 'Café Marigold');

  const near = nearestTransitPlatform(
    cafeMarigold.x,
    cafeMarigold.north,
    cafeMarigold.floor,
    platforms,
  );
  assert.ok(near && typeof near.name === 'string' && near.distance >= 0);

  const plazaOfrenda = spots.find((s) => s.id === 'plaza-ofrenda');
  assert.ok(plazaOfrenda, 'expected plaza-ofrenda shrine spot');
  assert.equal(plazaOfrenda.kind, 'shrine');
  assert.equal(plazaOfrenda.event, 'shrine_lanterns');
  assert.equal(spotCategory(plazaOfrenda.kind), 'shrines');
  assert.equal(
    districtOf(plazaOfrenda.x, plazaOfrenda.north, plazaOfrenda.floor),
    'Plaza of Memories',
  );

  const grouped = groupByDistrict(spots, (s) => districtOf(s.x, s.north, s.floor));
  const total = grouped.reduce((sum, g) => sum + g.entries.length, 0);
  assert.equal(total, worldCounts.spots);
});

test('loadProgress and saveProgress persist all 13 physical transit terminal spot IDs', () => {
  const storage = createMemoryStorage();
  const validSpots = new Set(spots.map((s) => s.id));
  const validEvents = new Set(events.map((e) => e.id));
  const transitHubIds = spots
    .filter((spot) => spotCategory(spot.kind) === 'transit')
    .map((spot) => spot.id);
  assert.equal(transitHubIds.length, worldCounts.stationSpots);

  saveProgress(new Set(transitHubIds), new Set(), storage);
  const loaded = loadProgress(validSpots, validEvents, storage);
  assert.deepEqual([...loaded.spots].sort(), [...transitHubIds].sort());
});

test('loadProgress and saveProgress persist NPC and alebrije discoveries while keeping legacy payloads compatible', () => {
  const storage = createMemoryStorage();
  const validSpots = new Set(spots.map((s) => s.id));
  const validEvents = new Set(events.map((e) => e.id));
  const validNpcs = new Set(npcs.map((n) => n.id));
  const validAlebrijes = new Set(alebrijes.map((a) => a.id));

  // Legacy { spots, events } payload loads cleanly and defaults npcs/alebrijes to empty sets
  const sampleSpot = spots[0].id;
  const sampleEvent = events[0].id;
  storage.setItem(STORAGE_KEY, JSON.stringify({ spots: [sampleSpot], events: [sampleEvent] }));
  const legacyLoaded = loadProgress(validSpots, validEvents, storage, {
    validNpcIds: validNpcs,
    validAlebrijeIds: validAlebrijes,
  });
  assert.deepEqual([...legacyLoaded.spots], [sampleSpot]);
  assert.deepEqual([...legacyLoaded.events], [sampleEvent]);
  assert.equal(legacyLoaded.npcs.size, 0);
  assert.equal(legacyLoaded.alebrijes.size, 0);

  // Saving only NPC and alebrije progress writes coco.exploration.v1
  storage.clear();
  const sampleNpc = npcs[0].id;
  const sampleAlebrije = alebrijes[0].id;
  saveProgress(new Set(), new Set(), storage, {
    metNpcs: new Set([sampleNpc]),
    spottedAlebrijes: new Set([sampleAlebrije]),
  });
  assert.equal(storage.length, 1);
  assert.deepEqual(JSON.parse(storage.getItem(STORAGE_KEY)), {
    spots: [],
    events: [],
    npcs: [sampleNpc],
    alebrijes: [sampleAlebrije],
  });

  // Unknown NPC and alebrije IDs are filtered out on load
  storage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      spots: [sampleSpot],
      events: [sampleEvent],
      npcs: [sampleNpc, 'nonexistent-npc', 42],
      alebrijes: [sampleAlebrije, 'nonexistent-alebrije', null],
    }),
  );
  const loaded = loadProgress(validSpots, validEvents, storage, {
    validNpcIds: validNpcs,
    validAlebrijeIds: validAlebrijes,
  });
  assert.deepEqual([...loaded.spots], [sampleSpot]);
  assert.deepEqual([...loaded.events], [sampleEvent]);
  assert.deepEqual([...loaded.npcs], [sampleNpc]);
  assert.deepEqual([...loaded.alebrijes], [sampleAlebrije]);
});

test('nearbyNpcs() talk round-trips met residents through coco.exploration.v1 and keeps repeat talks idempotent', () => {
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const fnMatch = hudSrc.match(/function triggerInteraction\(\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(fnMatch, 'Expected triggerInteraction in src/hud-session.js');

  withMockDom(({ namesContainer }) => {
    const scene = new THREE.Scene();
    const npcSystem = createNpcSystem(scene, namesContainer, { isIndexed: () => false });
    const target = npcSystem.getAgents()[0];
    const nearby = npcSystem.nearbyNpcs(target.x, target.north, target.floor, 3.6);
    const nearbyAgent = nearby.find((agent) => agent.def.id === target.def.id);
    assert.ok(nearbyAgent, 'expected nearbyNpcs() to return target agent');
    assert.equal(nearbyAgent.id, nearbyAgent.def.id);

    const storage = createMemoryStorage();
    const validSpots = new Set(spots.map((s) => s.id));
    const validEvents = new Set(events.map((e) => e.id));
    const validNpcs = new Set(npcs.map((n) => n.id));
    const validAlebrijes = new Set(alebrijes.map((a) => a.id));

    const discoveredSpots = new Set(['cenote-cave']);
    const triggeredEvents = new Set();
    const metNpcs = new Set();
    const spottedAlebrijes = new Set();
    const toasts = [];
    let persistCalls = 0;
    let syncProgressCalls = 0;
    let hasNearbyCalls = 0;

    const sandbox = {
      self: { x: target.x + 1, north: target.north, floor: target.floor, angle: 0 },
      activeAction: { type: 'npc', npc: nearbyAgent },
      place: 'Plaza of Memories',
      regionAt: () => ['Plaza of Memories'],
      discoveredSpots,
      metNpcs,
      npcs,
      NPC_TALK_CELEBRATE: {},
      world: {
        npcs: npcSystem,
        alebrijes: {
          hasNearby: () => {
            hasNearbyCalls += 1;
            return true;
          },
        },
        celebrate: () => {},
      },
      cocoAudio: {
        playNpcTalkChime: () => {},
      },
      persistJournalProgress: () => {
        persistCalls += 1;
        saveProgress(discoveredSpots, triggeredEvents, storage, { metNpcs, spottedAlebrijes });
      },
      districtMap: {
        syncProgress: () => {
          syncProgressCalls += 1;
        },
      },
      t,
      showToast: (title, detail) => toasts.push({ title, detail }),
    };

    const triggerInteraction = vm.runInNewContext(`(${fnMatch[0]})`, sandbox);

    // Before first talk, nameplate is marked unmet
    assert.equal(nearbyAgent.label.getAttribute('data-met'), 'false');

    // First talk gates context behind lineCursor > 0, records the resident, syncs data-met, persists, and shows npcMetTitle
    triggerInteraction();
    assert.equal(hasNearbyCalls, 0, 'Talk 1 must not query alebrijes.hasNearby');
    assert.equal(nearbyAgent.label.getAttribute('data-met'), 'true');
    assert.equal(metNpcs.has(nearbyAgent.id), true);
    assert.equal(metNpcs.size, 1);
    assert.equal(persistCalls, 1);
    assert.equal(syncProgressCalls, 1);
    assert.equal(storage.length, 1);
    assert.ok(
      toasts[0].title.includes(`1/${npcs.length}`),
      `expected first-talk toast title to include resident progress, got "${toasts[0].title}"`,
    );

    const reloaded = loadProgress(validSpots, validEvents, storage, {
      validNpcIds: validNpcs,
      validAlebrijeIds: validAlebrijes,
    });
    assert.deepEqual([...reloaded.npcs], [nearbyAgent.id]);

    // Repeat talk keeps firstTime false (no duplicate save/sync, standard dialogue title) and enables contextual checks
    triggerInteraction();
    assert.equal(hasNearbyCalls, 1, 'Talk 2 must allow alebrijes.hasNearby contextual check');
    assert.equal(metNpcs.size, 1);
    assert.equal(persistCalls, 1);
    assert.equal(syncProgressCalls, 1);
    assert.equal(
      toasts[1].title.includes(`1/${npcs.length}`),
      false,
      `expected repeat-talk toast title without first-time progress suffix, got "${toasts[1].title}"`,
    );

    // Malformed NPC without def.id or id is skipped safely without throwing
    sandbox.activeAction = {
      type: 'npc',
      npc: { lineCursor: 0, x: target.x, north: target.north, floor: target.floor },
    };
    sandbox.world.npcs = {
      talk: () => ({ name: 'Unknown', role: 'Resident', text: 'Hello' }),
    };
    assert.doesNotThrow(() => triggerInteraction());
    assert.equal(metNpcs.size, 1);
    assert.equal(persistCalls, 1);
    assert.equal(syncProgressCalls, 1);
  });
});

test('resident and alebrije completion milestones fire once on transition to total and do not replay after reload', () => {
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const triggerMatch = hudSrc.match(/function triggerInteraction\(\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(triggerMatch, 'Expected triggerInteraction in src/hud-session.js');
  const recordMatch = hudSrc.match(/function recordAlebrijeSighting\([\s\S]*?\n {2}\}/);
  assert.ok(recordMatch, 'Expected recordAlebrijeSighting in src/hud-session.js');
  const sightingMatch = hudSrc.match(/function checkAlebrijeSighting\(\)\s*\{[\s\S]*?\n {4}\}/);
  assert.ok(sightingMatch, 'Expected checkAlebrijeSighting in src/hud-session.js');

  const storage = createMemoryStorage();
  const validSpots = new Set(spots.map((s) => s.id));
  const validEvents = new Set(events.map((e) => e.id));
  const validNpcs = new Set(npcs.map((n) => n.id));
  const validAlebrijes = new Set(alebrijes.map((a) => a.id));

  // 1. Completing the final resident triggers concert_finale, milestone toast, and polite announcement once
  const finalNpc = npcs[npcs.length - 1];
  const metNpcs = new Set(npcs.slice(0, -1).map((n) => n.id));
  const spottedAlebrijes = new Set(alebrijes.slice(0, -1).map((a) => a.id));
  const discoveredSpots = new Set();
  const triggeredEvents = new Set();
  const celebrations = [];
  const toasts = [];
  const announcements = [];

  const npcSandbox = {
    self: { x: 10, north: 20, floor: 0.9, angle: 0 },
    activeAction: {
      type: 'npc',
      npc: { id: finalNpc.id, def: finalNpc, lineCursor: 0, x: 11, north: 20, floor: 0.9 },
    },
    place: 'Plaza of Memories',
    regionAt: () => ['Plaza of Memories'],
    discoveredSpots,
    metNpcs,
    npcs,
    NPC_TALK_CELEBRATE: {},
    world: {
      npcs: {
        talk: () => ({ name: finalNpc.name, role: finalNpc.role, text: 'Hola!' }),
        syncMetNpcs: () => {},
      },
      alebrijes: { hasNearby: () => false },
      celebrate: (kind, x, north, floor) => celebrations.push({ kind, x, north, floor }),
    },
    cocoAudio: { playNpcTalkChime: () => {} },
    persistJournalProgress: () =>
      saveProgress(discoveredSpots, triggeredEvents, storage, { metNpcs, spottedAlebrijes }),
    districtMap: { syncProgress: () => {} },
    announcer: { announcePolite: (msg) => announcements.push(msg) },
    t,
    showToast: (title, detail) => toasts.push({ title, detail }),
  };

  const triggerInteraction = vm.runInNewContext(`(${triggerMatch[0]})`, npcSandbox);
  triggerInteraction();
  assert.equal(metNpcs.size, npcs.length);
  assert.equal(
    celebrations.filter((c) => c.kind === 'concert_finale').length,
    1,
    'expected concert_finale celebration when meeting final resident',
  );
  assert.ok(
    toasts.some(
      (entry) => entry.title === t('toast.residentsCompleteTitle', { total: npcs.length }),
    ),
    'expected residents completion milestone toast',
  );
  assert.ok(
    announcements.includes(t('announce.residentsComplete', { total: npcs.length })),
    'expected residents completion polite announcement',
  );

  // Repeat talk to the same resident must not replay the completion milestone
  triggerInteraction();
  assert.equal(celebrations.filter((c) => c.kind === 'concert_finale').length, 1);
  assert.equal(
    announcements.filter((msg) => msg === t('announce.residentsComplete', { total: npcs.length }))
      .length,
    1,
  );

  // 2. Completing the final alebrije triggers alebrije_swoop, milestone toast, and polite announcement once
  const finalAlebrije = alebrijes[alebrijes.length - 1];
  const alCelebrations = [];
  const alToasts = [];
  const alAnnouncements = [];

  const alSandbox = {
    photoMode: false,
    nowMs: 1000,
    lastAlebrijeSpotCheckAt: 0,
    x: 0,
    north: 80,
    floor: 1,
    spottedAlebrijes,
    alebrijes,
    world: {
      yaw: 0,
      pitch: 0.4,
      alebrijes: {
        querySighting: () => ({
          id: finalAlebrije.id,
          def: finalAlebrije,
          x: finalAlebrije.cx ?? 0,
          north: -(finalAlebrije.cz ?? 0),
        }),
      },
      celebrate: (kind, x, north, floor) => alCelebrations.push({ kind, x, north, floor }),
    },
    cocoAudio: { playAlebrijeSwoop: () => {} },
    persistJournalProgress: () =>
      saveProgress(discoveredSpots, triggeredEvents, storage, { metNpcs, spottedAlebrijes }),
    districtMap: { syncProgress: () => {}, getWaypoint: () => null },
    localizeAlebrije: (def) => ({ name: def.name, lore: def.lore, archetype: def.archetype }),
    announcer: { announcePolite: (msg) => alAnnouncements.push(msg) },
    t,
    showToast: (title, detail) => alToasts.push({ title, detail }),
  };

  const checkAlebrijeSighting = vm.runInNewContext(
    `(() => {\n${recordMatch[0]}\nreturn (${sightingMatch[0]});\n})()`,
    alSandbox,
  );
  checkAlebrijeSighting();
  assert.equal(spottedAlebrijes.size, alebrijes.length);
  assert.equal(
    alCelebrations.filter((c) => c.kind === 'alebrije_swoop').length,
    1,
    'expected alebrije_swoop celebration when spotting final alebrije',
  );
  assert.ok(
    alToasts.some(
      (entry) => entry.title === t('toast.alebrijesCompleteTitle', { total: alebrijes.length }),
    ),
    'expected alebrijes completion milestone toast',
  );
  assert.ok(
    alAnnouncements.includes(t('announce.alebrijesComplete', { total: alebrijes.length })),
    'expected alebrijes completion polite announcement',
  );

  // 3. Reloading completed coco.exploration.v1 save stays idempotent and never replays milestones
  const reloaded = loadProgress(validSpots, validEvents, storage, {
    validNpcIds: validNpcs,
    validAlebrijeIds: validAlebrijes,
  });
  assert.equal(reloaded.npcs.size, npcs.length);
  assert.equal(reloaded.alebrijes.size, alebrijes.length);

  npcSandbox.metNpcs = new Set(reloaded.npcs);
  triggerInteraction();
  assert.equal(
    celebrations.filter((c) => c.kind === 'concert_finale').length,
    1,
    'reloaded completed NPC save must not replay concert_finale',
  );

  alSandbox.spottedAlebrijes = new Set(reloaded.alebrijes);
  alSandbox.nowMs = 2000;
  checkAlebrijeSighting();
  assert.equal(
    alCelebrations.filter((c) => c.kind === 'alebrije_swoop').length,
    1,
    'reloaded completed alebrije save must not replay alebrije_swoop',
  );
});

test('finishNpcTalk scopes district and discovered flags, gates repeat until core lines finish, and queries hasNearby at sightline distance >= 92m', () => {
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const fnMatch = hudSrc.match(/function triggerInteraction\(\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(fnMatch, 'Expected triggerInteraction in src/hud-session.js');

  const talkCalls = [];
  const hasNearbyArgs = [];
  const npcDef = npcs[0];
  const npcAgent = {
    id: npcDef.id,
    def: npcDef,
    lineCursor: 1,
    x: 10,
    north: 20,
    floor: 0,
  };

  let playerRegion = 'Marigold Bridge';
  const npcRegion = 'Arrival Gate';
  const discoveredSpots = new Set(['arrival-checkpoint']);

  const sandbox = {
    self: { x: 11, north: 20, floor: 0, angle: 0 },
    activeAction: { type: 'npc', npc: npcAgent },
    place: 'Marigold Bridge',
    regionAt: (x) => (x === npcAgent.x ? [npcRegion] : [playerRegion]),
    discoveredSpots,
    metNpcs: new Set([npcDef.id]),
    npcs,
    NPC_TALK_CELEBRATE: {},
    world: {
      npcs: {
        talk: (_agent, _px, _pn, ctx) => {
          talkCalls.push(ctx);
          return { name: npcDef.name, role: npcDef.role, text: 'Hola!' };
        },
        syncMetNpcs: () => {},
      },
      alebrijes: {
        hasNearby: (x, north, maxDist) => {
          hasNearbyArgs.push({ x, north, maxDist });
          return true;
        },
      },
      celebrate: () => {},
    },
    cocoAudio: { playNpcTalkChime: () => {} },
    persistJournalProgress: () => {},
    districtMap: { syncProgress: () => {} },
    localizeNpc,
    t,
    showToast: () => {},
  };

  const triggerInteraction = vm.runInNewContext(`(${fnMatch[0]})`, sandbox);

  // Mismatched region, arrival-checkpoint only, and lineCursor < localized lines.length
  triggerInteraction();
  assert.equal(hasNearbyArgs.length, 1);
  assert.ok(
    hasNearbyArgs[0].maxDist >= 92,
    `expected finishNpcTalk to pass sightline maxDist >= 92m to hasNearby, got ${hasNearbyArgs[0].maxDist}`,
  );
  assert.equal(talkCalls[0].alebrije, true);
  assert.equal(talkCalls[0].district, '', 'mismatched player/NPC region must not set district');
  assert.equal(
    talkCalls[0].discovered,
    false,
    'arrival-checkpoint alone must not trigger discovered context',
  );
  assert.equal(
    talkCalls[0].repeat,
    false,
    'repeat must remain false while lineCursor < localized lines.length',
  );

  // Matching region, second discovered spot, and lineCursor >= localized coreLineCount
  const coreLineCount = localizeNpc(npcDef).lines.length;
  assert.ok(coreLineCount > 1, 'expected localized NPC core dialogue lines');
  playerRegion = 'Arrival Gate';
  discoveredSpots.add('cenote-cave');
  npcAgent.lineCursor = coreLineCount;
  triggerInteraction();
  assert.equal(talkCalls[1].district, 'Arrival Gate');
  assert.equal(talkCalls[1].discovered, true);
  assert.equal(talkCalls[1].repeat, true);
});

test('finishNpcTalk wired to createNpcSystem().talk delivers EN and KO context.repeat after core lines and guards empty or missing localizeNpc', () => {
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const fnMatch = hudSrc.match(/function triggerInteraction\(\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(fnMatch, 'Expected triggerInteraction in src/hud-session.js');

  const prevLocale = getLocale();
  try {
    withMockDom(({ namesContainer }) => {
      for (const locale of ['en', 'ko']) {
        setLocale(locale);
        const scene = new THREE.Scene();
        const npcSystem = createNpcSystem(scene, namesContainer, { isIndexed: () => false });
        const target = npcSystem.getAgents()[0];
        const localized = localizeNpc(target.def, locale);
        assert.ok(
          localized.lines.length > 1,
          `expected multiple ${locale} core lines for ${target.def.id}`,
        );
        assert.ok(
          localized.context?.repeat,
          `expected ${locale} context.repeat line for ${target.def.id}`,
        );

        const toasts = [];
        const sandbox = {
          self: { x: target.x + 1, north: target.north, floor: target.floor, angle: 0 },
          activeAction: { type: 'npc', npc: target },
          place: 'Marigold Bridge',
          regionAt: (x) => (x === target.x ? ['Arrival Gate'] : ['Marigold Bridge']),
          discoveredSpots: new Set(),
          metNpcs: new Set(),
          npcs,
          NPC_TALK_CELEBRATE: {},
          world: {
            npcs: npcSystem,
            alebrijes: { hasNearby: () => false },
            celebrate: () => {},
          },
          cocoAudio: { playNpcTalkChime: () => {} },
          persistJournalProgress: () => {},
          districtMap: { syncProgress: () => {} },
          getLocale,
          hasNpcDialogue: () => true,
          localizeNpc,
          t,
          showToast: (title, detail) => toasts.push({ title, detail }),
        };

        const triggerInteraction = vm.runInNewContext(`(${fnMatch[0]})`, sandbox);

        // While lineCursor < localized lines.length, core lines play in order and repeat stays disabled
        for (let i = 0; i < localized.lines.length; i += 1) {
          triggerInteraction();
          assert.equal(
            toasts[i].detail,
            localized.lines[i],
            `expected ${locale} core line ${i} before repeat triggers`,
          );
          assert.notEqual(toasts[i].detail, localized.context.repeat);
          assert.equal(target.lineCursor, i + 1);
        }

        // Once core lines finish, finishNpcTalk passes repeat: true and createNpcSystem().talk returns context.repeat
        triggerInteraction();
        assert.equal(
          toasts[localized.lines.length].detail,
          localized.context.repeat,
          `expected ${locale} context.repeat after finishing all core lines`,
        );
        assert.equal(target.lineCursor, localized.lines.length);
      }
    });

    // Empty localized lines must keep repeat disabled even when lineCursor > 0
    const emptyTalkCalls = [];
    const emptyNpcDef = { id: 'npc-empty-localized-lines', name: 'Empty', role: 'Resident' };
    const emptySandbox = {
      self: { x: 1, north: 0, floor: 0, angle: 0 },
      activeAction: {
        type: 'npc',
        npc: { id: emptyNpcDef.id, def: emptyNpcDef, lineCursor: 3, x: 0, north: 0, floor: 0 },
      },
      place: 'Arrival Gate',
      regionAt: () => ['Arrival Gate'],
      discoveredSpots: new Set(),
      metNpcs: new Set([emptyNpcDef.id]),
      npcs,
      NPC_TALK_CELEBRATE: {},
      world: {
        npcs: {
          talk: (_agent, _px, _pn, ctx) => {
            emptyTalkCalls.push(ctx);
            return { name: emptyNpcDef.name, role: emptyNpcDef.role, text: '' };
          },
          syncMetNpcs: () => {},
        },
        alebrijes: { hasNearby: () => false },
        celebrate: () => {},
      },
      cocoAudio: { playNpcTalkChime: () => {} },
      persistJournalProgress: () => {},
      districtMap: { syncProgress: () => {} },
      localizeNpc: () => ({ name: emptyNpcDef.name, role: emptyNpcDef.role, lines: [] }),
      t,
      showToast: () => {},
    };
    const triggerEmpty = vm.runInNewContext(`(${fnMatch[0]})`, emptySandbox);
    triggerEmpty();
    assert.equal(emptyTalkCalls.length, 1);
    assert.equal(
      emptyTalkCalls[0].repeat,
      false,
      'repeat must remain false when localized lines array is empty',
    );

    // VM sandbox without localizeNpc must not throw and must fall back to def.lines?.length ?? 0
    const fallbackTalkCalls = [];
    const fallbackAgent = {
      id: 'npc-synthetic-fallback',
      def: { id: 'npc-synthetic-fallback', name: 'Synthetic', role: 'Resident', lines: ['A', 'B'] },
      lineCursor: 2,
      x: 0,
      north: 0,
      floor: 0,
    };
    const fallbackSandbox = {
      self: { x: 1, north: 0, floor: 0, angle: 0 },
      activeAction: { type: 'npc', npc: fallbackAgent },
      place: 'Arrival Gate',
      regionAt: () => ['Arrival Gate'],
      discoveredSpots: new Set(),
      metNpcs: new Set([fallbackAgent.id]),
      npcs,
      NPC_TALK_CELEBRATE: {},
      world: {
        npcs: {
          talk: (_agent, _px, _pn, ctx) => {
            fallbackTalkCalls.push(ctx);
            return { name: fallbackAgent.def.name, role: fallbackAgent.def.role, text: 'Fallback' };
          },
          syncMetNpcs: () => {},
        },
        alebrijes: { hasNearby: () => false },
        celebrate: () => {},
      },
      cocoAudio: { playNpcTalkChime: () => {} },
      persistJournalProgress: () => {},
      districtMap: { syncProgress: () => {} },
      t,
      showToast: () => {},
    };
    const triggerFallback = vm.runInNewContext(`(${fnMatch[0]})`, fallbackSandbox);
    assert.doesNotThrow(() => triggerFallback());
    assert.equal(fallbackTalkCalls[0].repeat, true);

    fallbackAgent.lineCursor = 1;
    triggerFallback();
    assert.equal(fallbackTalkCalls[1].repeat, false);
  } finally {
    setLocale(prevLocale);
  }
});

test('isMusicalPerformer and resolveNpcSoundCategory match 3D nameplates and pruned arrival NPCs', () => {
  const prunedPropSounds = new Set([
    'guitar',
    'violin',
    'trumpet',
    'accordion',
    'maracas',
    'coffee',
  ]);
  withMockDom(() => {
    const scene = new THREE.Scene();
    const namesContainer = { append: () => {} };
    const npcSystem = createNpcSystem(scene, namesContainer, { isIndexed: () => false });
    const agents = npcSystem.getAgents();
    assert.equal(agents.length, npcs.length);

    let performerCount = 0;
    const seenSounds = new Set();
    for (const agent of agents) {
      const expectedMusical = isMusicalPerformer(agent.def);
      assert.equal(
        agent.isMusical,
        expectedMusical,
        `agent.isMusical must match isMusicalPerformer for ${agent.id}`,
      );
      assert.equal(
        agent.label.textContent.startsWith('♪ '),
        expectedMusical,
        `3D nameplate ♪ prefix must match isMusicalPerformer for ${agent.id}`,
      );
      if (expectedMusical) performerCount += 1;

      const sound = resolveNpcSoundCategory(agent.def);
      assert.ok(
        sound && NPC_SOUND_CATEGORIES.has(sound),
        `expected sound category for ${agent.id}`,
      );
      seenSounds.add(sound);

      // Simulate vite.config.js pruning redundant sound when sound === prop
      if (agent.def.sound === agent.def.prop && prunedPropSounds.has(agent.def.prop)) {
        const pruned = { ...agent.def, sound: undefined };
        assert.equal(resolveNpcSoundCategory(pruned), sound);
        assert.equal(isMusicalPerformer(pruned), expectedMusical);
      }
    }

    assert.ok(
      performerCount >= 41,
      `expected at least 41 musical performers, got ${performerCount}`,
    );
    assert.equal(MUSICAL_SOUNDS.size, 6);
    assert.equal(seenSounds.size, 13);
    assert.equal(isMusicalPerformer(null), false);
    assert.equal(resolveNpcSoundCategory(null), null);
  });
});

test('finishNpcTalk unlocks Talk 1 context.repeat for syncMetNpcs-restored residents and resumes core and district lines', () => {
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const fnMatch = hudSrc.match(/function triggerInteraction\(\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(fnMatch, 'Expected triggerInteraction in src/hud-session.js');

  const prevLocale = getLocale();
  try {
    withMockDom(({ namesContainer }) => {
      for (const locale of ['en', 'ko']) {
        setLocale(locale);
        const scene = new THREE.Scene();
        const npcSystem = createNpcSystem(scene, namesContainer, { isIndexed: () => false });
        const target = npcSystem.getAgents()[0];
        const localized = localizeNpc(target.def, locale);
        const metNpcs = new Set([target.id]);
        npcSystem.syncMetNpcs(metNpcs);

        const toasts = [];
        const sandbox = {
          self: { x: target.x + 1, north: target.north, floor: target.floor, angle: 0 },
          activeAction: { type: 'npc', npc: target },
          place: 'Arrival Gate',
          regionAt: () => ['Arrival Gate'],
          discoveredSpots: new Set(['arrival-checkpoint', 'cenote-cave']),
          metNpcs,
          npcs,
          NPC_TALK_CELEBRATE: {},
          world: {
            npcs: npcSystem,
            alebrijes: { hasNearby: () => true },
            celebrate: () => {},
          },
          cocoAudio: { playNpcTalkChime: () => {} },
          persistJournalProgress: () => {},
          districtMap: { syncProgress: () => {} },
          getLocale,
          hasNpcDialogue: () => true,
          localizeNpc,
          t,
          showToast: (title, detail) => toasts.push({ title, detail }),
        };

        const triggerInteraction = vm.runInNewContext(`(${fnMatch[0]})`, sandbox);

        // Talk 1 on restored met resident plays context.repeat once
        triggerInteraction();
        assert.equal(
          toasts[0].detail,
          localized.context.repeat,
          `expected ${locale} context.repeat on Talk 1 for restored met resident`,
        );
        assert.equal(target.lineCursor, 0);

        // Talk 2 plays lines[0], Talk 3 plays context.district, Talks 4-5 finish lines[1] and lines[2]
        triggerInteraction();
        assert.equal(toasts[1].detail, localized.lines[0]);
        assert.equal(target.lineCursor, 1);

        triggerInteraction();
        assert.equal(toasts[2].detail, localized.context.district);
        assert.equal(target.lineCursor, 1);

        triggerInteraction();
        assert.equal(toasts[3].detail, localized.lines[1]);
        assert.equal(target.lineCursor, 2);

        triggerInteraction();
        assert.equal(toasts[4].detail, localized.lines[2]);
        assert.equal(target.lineCursor, 3);
      }
    });
  } finally {
    setLocale(prevLocale);
  }
});

test('buildResidentDistrictOptions collapses single-resident sub-areas and accurately partitions all NPCs', () => {
  const HANGUL = /[가-힣]/;
  const enriched = npcs.map((n) => {
    const home = n.path?.[0] ?? [0, 0, n.floor ?? 0];
    return {
      ...n,
      district: districtOf(home[0] ?? 0, home[1] ?? 0, n.floor ?? home[2] ?? 0),
    };
  });
  const rawDistinct = new Set(enriched.map((n) => n.district));
  const { options, matchDistrict } = buildResidentDistrictOptions(
    enriched,
    (d) => localizeRegion(d, 'en').location || d,
  );

  assert.ok(
    options.length < rawDistinct.size / 2,
    `expected grouped options (${options.length}) to sharply reduce raw distinct districts (${rawDistinct.size})`,
  );
  assert.ok(
    options.length < 20,
    `expected fewer than 20 resident neighborhood options, got ${options.length}`,
  );
  const otherOption = options.find((o) => o.value === RESIDENT_OTHER_DISTRICT_KEY);
  const otherCount = otherOption?.count ?? 0;
  assert.ok(
    otherCount / enriched.length < 0.1,
    `expected __other__ resident share < 10%, got ${otherCount}/${enriched.length} (${((otherCount / enriched.length) * 100).toFixed(1)}%)`,
  );

  let totalCount = 0;
  for (const opt of options) {
    assert.ok(
      !HANGUL.test(opt.value),
      `option value must not contain Hangul characters: ${opt.value}`,
    );
    assert.ok(!opt.value.endsWith(' Casa'), `option value must not end with " Casa": ${opt.value}`);
    if (!opt.isOther) {
      assert.ok(opt.count >= 2, `expected multi-resident group for ${opt.value}, got ${opt.count}`);
      assert.ok(
        !HANGUL.test(opt.label),
        `English option label must not contain Hangul characters: ${opt.label}`,
      );
      assert.ok(
        !opt.label.endsWith(' Casa'),
        `English option label must not end with " Casa": ${opt.label}`,
      );
    }
    const matched = enriched.filter((n) => matchDistrict(n.district, opt.value));
    assert.equal(matched.length, opt.count, `count mismatch for ${opt.value}`);
    totalCount += matched.length;
  }
  assert.equal(
    totalCount,
    enriched.length,
    'grouped buckets must partition every NPC exactly once',
  );
  assert.equal(enriched.filter((n) => matchDistrict(n.district, 'all')).length, enriched.length);

  // Unconditional normalization of bilingual and interior Casa suffixes without knownDistricts.
  assert.equal(
    resolveResidentParentDistrict('Casa del Consejo · 대회의실 센터'),
    'Casa del Consejo',
  );
  assert.equal(
    resolveResidentParentDistrict('Supermercado Cempasúchil · 코코 슈퍼마켓'),
    'Lower City',
  );
  assert.equal(resolveResidentParentDistrict('Belfry Court Casa'), 'Plaza of Memories');
  assert.equal(resolveResidentParentDistrict('Unlisted Hall · 미등록 홀'), 'Unlisted Hall');
  assert.equal(resolveResidentParentDistrict('Unlisted Courtyard Casa'), 'Unlisted Courtyard');

  // Every raw NPC district and alebrije district must have a direct EN/KO entry in REGION_LABELS.
  for (const districtName of rawDistinct) {
    const entry = REGION_LABELS[districtName];
    assert.ok(entry, `missing direct REGION_LABELS entry for NPC district: ${districtName}`);
    assert.ok(
      Array.isArray(entry.en) && entry.en.length === 2,
      `invalid EN tuple in REGION_LABELS for NPC district: ${districtName}`,
    );
    assert.ok(
      Array.isArray(entry.ko) && entry.ko.length === 2,
      `invalid KO tuple in REGION_LABELS for NPC district: ${districtName}`,
    );
  }
  for (const al of alebrijes) {
    const entry = REGION_LABELS[al.district];
    assert.ok(entry, `missing direct REGION_LABELS entry for alebrije district: ${al.district}`);
    assert.ok(
      Array.isArray(entry.en) && entry.en.length === 2,
      `invalid EN tuple in REGION_LABELS for alebrije district: ${al.district}`,
    );
    assert.ok(
      Array.isArray(entry.ko) && entry.ko.length === 2,
      `invalid KO tuple in REGION_LABELS for alebrije district: ${al.district}`,
    );
  }
});

test('all *Modules expansion wings roll up cleanly with zero leaked residents and EN/KO REGION_LABELS', () => {
  const HANGUL = /[가-힣]/;
  const districtData = JSON.parse(
    readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
  );
  const moduleArrayKeys = Object.keys(districtData).filter(
    (key) => key.endsWith('Modules') && Array.isArray(districtData[key]),
  );
  assert.ok(
    moduleArrayKeys.includes('gothicModules') && moduleArrayKeys.includes('wizardingModules'),
    `expected gothicModules and wizardingModules in shared/district.json, got: ${moduleArrayKeys.join(', ')}`,
  );

  const expansionRegions = new Set();
  for (const key of moduleArrayKeys) {
    const regions = [...new Set(districtData[key].map((m) => m?.region).filter(Boolean))];
    assert.ok(regions.length > 0, `expected at least one region in ${key}`);
    const parents = new Set();
    for (const region of regions) {
      expansionRegions.add(region);
      const parent = resolveResidentParentDistrict(region);
      assert.notEqual(
        parent,
        region,
        `expansion region "${region}" in ${key} must roll up to a parent neighborhood`,
      );
      parents.add(parent);
    }
    assert.equal(
      parents.size,
      1,
      `expected all regions in ${key} to roll up to a single parent wing, got: ${[...parents].join(', ')}`,
    );
  }

  for (const mod of districtData.gothicModules) {
    if (!mod?.region) continue;
    assert.equal(
      resolveResidentParentDistrict(mod.region),
      'Gothic Castle',
      `expected gothicModules region "${mod.region}" to roll up to Gothic Castle`,
    );
  }
  for (const mod of districtData.wizardingModules) {
    if (!mod?.region) continue;
    assert.equal(
      resolveResidentParentDistrict(mod.region),
      'West Wizarding Village',
      `expected wizardingModules region "${mod.region}" to roll up to West Wizarding Village`,
    );
  }

  const enrichedNpcs = npcs.map((n) => {
    const home = n.path?.[0] ?? [0, 0, n.floor ?? 0];
    return {
      ...n,
      district: districtOf(home[0] ?? 0, home[1] ?? 0, n.floor ?? home[2] ?? 0),
    };
  });
  const { options, matchDistrict } = buildResidentDistrictOptions(
    enrichedNpcs,
    (d) => localizeRegion(d, 'en').location || d,
  );

  const expansionNpcs = enrichedNpcs.filter((n) => expansionRegions.has(n.district));
  assert.ok(
    expansionNpcs.length >= 8,
    `expected at least 8 expansion NPCs, got ${expansionNpcs.length}`,
  );
  const leakedExpansionNpcs = expansionNpcs.filter((n) =>
    matchDistrict(n.district, RESIDENT_OTHER_DISTRICT_KEY),
  );
  assert.deepEqual(
    leakedExpansionNpcs.map((n) => `${n.id} (${n.district})`),
    [],
    'zero expansion residents may fall into RESIDENT_OTHER_DISTRICT_KEY',
  );

  const optionValues = new Set(options.map((o) => o.value));
  assert.ok(
    optionValues.has('Gothic Castle'),
    'expected Gothic Castle in resident district options',
  );
  assert.ok(
    optionValues.has('West Wizarding Village'),
    'expected West Wizarding Village in resident district options',
  );

  // Every non-Other option from buildResidentDistrictOptions must have a direct EN/KO entry in REGION_LABELS.
  for (const opt of options) {
    if (opt.isOther) continue;
    const entry = REGION_LABELS[opt.value];
    assert.ok(
      entry,
      `missing direct REGION_LABELS entry for resident district option: ${opt.value}`,
    );
    assert.ok(
      Array.isArray(entry.en) &&
        entry.en.length === 2 &&
        entry.en.every((s) => typeof s === 'string' && s.length > 0),
      `invalid EN tuple in REGION_LABELS for resident district option: ${opt.value}`,
    );
    assert.ok(
      Array.isArray(entry.ko) &&
        entry.ko.length === 2 &&
        entry.ko.every((s) => typeof s === 'string' && s.length > 0) &&
        HANGUL.test(entry.ko[0]),
      `invalid KO tuple in REGION_LABELS for resident district option: ${opt.value}`,
    );
  }

  assert.equal(localizeRegion('Gothic Castle', 'en').location, 'Gothic Castle');
  assert.equal(localizeRegion('Gothic Castle', 'ko').location, '고딕 성');
  assert.equal(localizeRegion('West Wizarding Village', 'en').location, 'West Wizarding Village');
  assert.equal(localizeRegion('West Wizarding Village', 'ko').location, '서쪽 마법 마을');

  const gothicOwl = alebrijes.find((a) => a.id === 'alebrije-gothic-owl');
  const wizardingDragonfly = alebrijes.find((a) => a.id === 'alebrije-wizarding-dragonfly');
  assert.ok(gothicOwl, 'expected alebrije-gothic-owl in alebrijes');
  assert.ok(wizardingDragonfly, 'expected alebrije-wizarding-dragonfly in alebrijes');
  assert.equal(resolveResidentParentDistrict(gothicOwl.district), 'Gothic Castle');
  assert.equal(
    resolveResidentParentDistrict(wizardingDragonfly.district),
    'West Wizarding Village',
  );
});
