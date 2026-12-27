import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alebrijes, allTransitPlatforms, events, npcs, spots } from '../shared/navigation.js';
import {
  districtOf,
  groupByDistrict,
  loadProgress,
  nearestTransitPlatform,
  STORAGE_KEY,
  saveProgress,
  spotCategory,
} from '../src/journal.js';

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
  assert.equal(spots.length, 49);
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
    7,
    'expected all 7 unique physical transit terminals in transit',
  );
  assert.deepEqual(transitHubs.map((spot) => spot.id).sort(), [
    'grand-central-station',
    'station-crown-hub',
    'station-mercado-oeste',
    'station-mirador-este',
    'station-mirador-estrellas',
    'station-panteon-norte',
    'station-sala-mirador',
  ]);
});

test('districtOf, nearestTransitPlatform, and groupByDistrict work across all spots and platforms', () => {
  const platforms = allTransitPlatforms();
  assert.equal(platforms.length, 8);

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
  assert.equal(total, 49);
});

test('loadProgress and saveProgress persist all 7 physical transit terminal spot IDs', () => {
  const storage = createMemoryStorage();
  const validSpots = new Set(spots.map((s) => s.id));
  const validEvents = new Set(events.map((e) => e.id));
  const transitHubIds = spots
    .filter((spot) => spotCategory(spot.kind) === 'transit')
    .map((spot) => spot.id);
  assert.equal(transitHubIds.length, 7);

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
