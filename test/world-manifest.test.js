import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildWorldManifest,
  countOverlaysByKind,
  countSolidOverlayProps,
  formatProgress,
  getOverlaysByKind,
  worldCounts,
  worldEntities,
  worldIds,
  worldManifest,
} from './helpers/world-manifest.js';

// Canonical minimum baseline floors guarding against accidental truncation of shared/district.json.
// Additive world micro-expansions are always >= these floors without needing routine count edits.
const BASELINE_FLOORS = Object.freeze({
  spots: 78,
  nonStationSpots: 67,
  stationSpots: 11,
  shrineSpots: 14,
  shopSpots: 3,
  events: 107,
  swoopEvents: 10,
  bellEvents: 5,
  npcs: 92,
  stationaryNpcs: 35,
  movingNpcs: 57,
  musicalNpcs: 43,
  overlays: 43,
  benches: 210,
  runtimeBenches: 34,
  koreanNamedBenches: 36,
  alebrijes: 12,
  alebrijeArchetypes: 10,
  trolleyStations: 8,
  transitPlatforms: 12,
  walks: 888,
  boxes: 1719,
  speakers: 36,
});

const BASELINE_OVERLAY_KIND_FLOORS = Object.freeze({
  'cafe-terrace': 2,
  'casa-hearth': 9,
  'lantern-pavilion': 2,
  'plaza-kiosk': 1,
  'station-stair': 8,
  'terrace-bridge': 17,
  'trolley-infill-station': 4,
});

function assertManifestMeetsFloors(counts, floors = BASELINE_FLOORS) {
  for (const [key, minCount] of Object.entries(floors)) {
    const actual = counts[key];
    assert.ok(
      typeof actual === 'number' && actual >= minCount,
      `expected manifest.counts.${key} (${actual}) >= baseline floor ${minCount}`,
    );
  }
}

test('shared/district.json meets canonical baseline entity floors and overlay kind floors', () => {
  assertManifestMeetsFloors(worldCounts, BASELINE_FLOORS);

  for (const [kind, minCount] of Object.entries(BASELINE_OVERLAY_KIND_FLOORS)) {
    const actual = countOverlaysByKind(kind);
    assert.ok(
      actual >= minCount,
      `expected overlay kind "${kind}" count (${actual}) >= baseline floor ${minCount}`,
    );
    assert.equal(getOverlaysByKind(kind).length, actual);
  }
});

test('shared/district.json satisfies non-empty structural and partition invariants', () => {
  assert.equal(
    worldCounts.nonStationSpots + worldCounts.stationSpots,
    worldCounts.spots,
    'nonStationSpots + stationSpots must equal total spots',
  );
  assert.equal(
    worldCounts.movingNpcs + worldCounts.stationaryNpcs,
    worldCounts.npcs,
    'movingNpcs + stationaryNpcs must equal total NPCs',
  );
  assert.equal(
    worldCounts.movingMusicalNpcs + worldCounts.stationaryMusicalNpcs,
    worldCounts.musicalNpcs,
    'movingMusicalNpcs + stationaryMusicalNpcs must equal total musical NPCs',
  );

  const groupedOverlayTotal = Object.values(worldCounts.overlaysByKind).reduce(
    (sum, n) => sum + n,
    0,
  );
  assert.equal(
    groupedOverlayTotal,
    worldCounts.overlays,
    'sum of overlaysByKind counts must equal total overlays',
  );
  assert.equal(
    worldCounts.solidOverlayProps,
    countSolidOverlayProps(worldEntities.overlays),
    'solidOverlayProps must match algebraic derivation from overlays',
  );

  // Every ID-bearing collection must have unique, non-empty string IDs
  for (const [name, list] of [
    ['spots', worldEntities.spots],
    ['events', worldEntities.events],
    ['npcs', worldEntities.npcs],
    ['overlays', worldEntities.overlays],
    ['benches', worldEntities.benches],
    ['alebrijes', worldEntities.alebrijes],
    ['trolleyStations', worldEntities.trolleyStations],
    ['transitPlatforms', worldEntities.transitPlatforms],
  ]) {
    assert.ok(list.length > 0, `expected non-empty ${name}`);
    const seen = new Set();
    for (const item of list) {
      assert.ok(
        typeof item.id === 'string' && item.id.trim().length > 0,
        `${name} entry must have a non-empty string id`,
      );
      assert.equal(seen.has(item.id), false, `duplicate id "${item.id}" in ${name}`);
      seen.add(item.id);
    }
    assert.equal(worldIds[name].length, list.length, `worldIds.${name} length mismatch`);
  }
});

test('baseline floor check fails if any entity array is truncated below baseline', () => {
  const truncated = structuredClone(worldManifest.district);
  truncated.spots = truncated.spots.slice(0, BASELINE_FLOORS.spots - 1);
  const truncatedManifest = buildWorldManifest(truncated);
  assert.throws(
    () => assertManifestMeetsFloors(truncatedManifest.counts, BASELINE_FLOORS),
    /manifest\.counts\.spots/,
    'truncating spots below baseline must fail the floor check',
  );
});

test('worldManifest exports are deeply frozen and read-only', () => {
  assert.equal(Object.isFrozen(worldManifest), true);
  assert.equal(Object.isFrozen(worldCounts), true);
  assert.equal(Object.isFrozen(worldCounts.overlaysByKind), true);
  assert.equal(Object.isFrozen(worldEntities), true);
  assert.equal(Object.isFrozen(worldEntities.spots), true);
  assert.equal(Object.isFrozen(worldEntities.overlaysByKind), true);
  assert.equal(Object.isFrozen(worldIds), true);
  assert.equal(Object.isFrozen(worldIds.spots), true);

  assert.throws(() => {
    worldCounts.spots = 0;
  }, TypeError);
  assert.throws(() => {
    worldEntities.spots.push({ id: 'mutated' });
  }, TypeError);
  assert.throws(() => {
    worldEntities.spots[0].id = 'mutated';
  }, TypeError);
});

test('formatProgress formats live UI counters cleanly', () => {
  assert.equal(formatProgress(0, worldCounts.spots), `0 / ${worldCounts.spots}`);
  assert.equal(formatProgress(1, worldCounts.spots), `1 / ${worldCounts.spots}`);
  assert.equal(formatProgress(0, worldCounts.events), `0 / ${worldCounts.events}`);
  assert.equal(countOverlaysByKind('nonexistent-kind'), 0);
  assert.deepEqual(getOverlaysByKind('nonexistent-kind'), []);
});
