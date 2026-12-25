import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as THREE from 'three';
import { FULL_VOLUME_METRES, SILENT_METRES, voiceVolume } from '../shared/voice.js';
import { MESSAGES, setLocale, t } from '../src/i18n.js';
import {
  classifyRosterVoiceGroups,
  computePeerVoiceRange,
  countVisitorsInVoiceRange,
  shouldShowVoiceRangeHalo,
  VOICE_HALO_FLOOR_OFFSET,
  VOICE_HALO_INNER_RADIUS,
  VOICE_HALO_OUTER_RADIUS,
} from '../src/voice-range.js';
import { createVoiceRangeHalo } from '../src/voice-range-halo.js';

test('computePeerVoiceRange matches shared/voice.js voiceVolume across horizontal and vertical 3D distances', () => {
  const self = { id: 'self', x: 10, north: 20, floor: 0 };

  const insideFull = computePeerVoiceRange(self, { id: 'a', x: 12, north: 20, floor: 0 });
  assert.equal(insideFull.volume, 255);
  assert.equal(insideFull.inRange, true);
  assert.equal(insideFull.tier, 'full');
  assert.equal(insideFull.roundedMetres, 2);

  const exactFull = computePeerVoiceRange(self, {
    id: 'b',
    x: 10 + FULL_VOLUME_METRES,
    north: 20,
    floor: 0,
  });
  assert.equal(exactFull.volume, 255);
  assert.equal(exactFull.inRange, true);
  assert.equal(exactFull.tier, 'full');
  assert.equal(exactFull.roundedMetres, FULL_VOLUME_METRES);

  const fading = computePeerVoiceRange(self, { id: 'c', x: 18, north: 20, floor: 0 });
  assert.equal(fading.volume, voiceVolume(self, { x: 18, north: 20 }, 0));
  assert.ok(fading.volume > 0 && fading.volume < 255);
  assert.equal(fading.inRange, true);
  assert.equal(fading.tier, 'fading');
  assert.equal(fading.roundedMetres, 8);

  const exactCutoff = computePeerVoiceRange(self, {
    id: 'd',
    x: 10 + SILENT_METRES,
    north: 20,
    floor: 0,
  });
  assert.equal(exactCutoff.volume, 0);
  assert.equal(exactCutoff.inRange, false);
  assert.equal(exactCutoff.tier, 'out');

  const far = computePeerVoiceRange(self, { id: 'e', x: 28, north: 20, floor: 0 });
  assert.equal(far.volume, 0);
  assert.equal(far.inRange, false);
  assert.equal(far.tier, 'out');
  assert.equal(far.roundedMetres, 18);

  // Directly above or below with > 12 m vertical elevation must be out of range.
  const directlyAbove = computePeerVoiceRange(self, { id: 'f', x: 10, north: 20, floor: 12.5 });
  assert.equal(directlyAbove.volume, 0);
  assert.equal(directlyAbove.inRange, false);
  assert.equal(directlyAbove.tier, 'out');

  const directlyBelow = computePeerVoiceRange(self, { id: 'g', x: 10, north: 20, floor: -13 });
  assert.equal(directlyBelow.volume, 0);
  assert.equal(directlyBelow.inRange, false);
  assert.equal(directlyBelow.tier, 'out');

  // Vertical difference within 12 m still fades smoothly.
  const upstairsFading = computePeerVoiceRange(self, { id: 'h', x: 10, north: 20, floor: 6 });
  assert.equal(upstairsFading.volume, voiceVolume(self, { x: 10, north: 20 }, 6));
  assert.equal(upstairsFading.inRange, true);
  assert.equal(upstairsFading.tier, 'fading');
  assert.equal(upstairsFading.roundedMetres, 6);
});

test('countVisitorsInVoiceRange and classifyRosterVoiceGroups partition, sort, and respect blocked peers', () => {
  const self = { id: 'self', x: 0, north: 0, floor: 0 };
  const others = new Map([
    ['mateo', { id: 'mateo', name: 'Mateo', x: 8, north: 0, floor: 0 }],
    ['sofia', { id: 'sofia', name: 'Sofia', x: 18, north: 0, floor: 0 }],
    ['elena', { id: 'elena', name: 'Elena', x: 2, north: 0, floor: 0 }],
    ['blocked-near', { id: 'blocked-near', name: 'Diego', x: 1, north: 0, floor: 0 }],
    ['above', { id: 'above', name: 'Lucia', x: 0, north: 0, floor: 15 }],
  ]);
  const blockedPeers = new Set(['blocked-near']);

  assert.equal(countVisitorsInVoiceRange(self, others, { blockedPeers }), 2);

  const { inRange, outOfRange } = classifyRosterVoiceGroups(self, others, { blockedPeers });
  assert.deepEqual(
    inRange.map((entry) => entry.player.id),
    ['elena', 'mateo'],
  );
  assert.equal(inRange[0].range.tier, 'full');
  assert.equal(inRange[1].range.tier, 'fading');
  assert.deepEqual(
    outOfRange.map((entry) => entry.player.id),
    ['sofia', 'blocked-near', 'above'],
  );
});

test('countVisitorsInVoiceRange counts quietMode peers by default and excludes them when excludeQuiet is true', () => {
  const self = { id: 'self', x: 0, north: 0, floor: 0 };
  const others = new Map([
    ['open-near', { id: 'open-near', name: 'Elena', x: 2, north: 0, floor: 0, quietMode: false }],
    ['quiet-near', { id: 'quiet-near', name: 'Dante', x: 3, north: 0, floor: 0, quietMode: true }],
    [
      'blocked-near',
      { id: 'blocked-near', name: 'Diego', x: 1, north: 0, floor: 0, quietMode: false },
    ],
    ['quiet-far', { id: 'quiet-far', name: 'Lucia', x: 20, north: 0, floor: 0, quietMode: true }],
  ]);
  const blockedPeers = new Set(['blocked-near']);

  // Default (excludeQuiet = false) keeps microphone range counts unchanged.
  assert.equal(countVisitorsInVoiceRange(self, others, { blockedPeers }), 2);
  assert.equal(countVisitorsInVoiceRange(self, others, { blockedPeers, excludeQuiet: false }), 2);

  // Nearby chat count excludes quietMode peers as well as blocked and out-of-range peers.
  assert.equal(countVisitorsInVoiceRange(self, others, { blockedPeers, excludeQuiet: true }), 1);

  // When only quietMode peers are in voice range, excludeQuiet drops the count to 0.
  others.get('open-near').quietMode = true;
  assert.equal(countVisitorsInVoiceRange(self, others, { blockedPeers }), 2);
  assert.equal(countVisitorsInVoiceRange(self, others, { blockedPeers, excludeQuiet: true }), 0);
});

test('shouldShowVoiceRangeHalo shows for mic on or standby and hides when off, in photo mode, or without player', () => {
  assert.equal(
    shouldShowVoiceRangeHalo({ micState: 'on', photoMode: false, hasPlayer: true }),
    true,
  );
  assert.equal(
    shouldShowVoiceRangeHalo({ micState: 'standby', photoMode: false, hasPlayer: true }),
    true,
  );
  assert.equal(
    shouldShowVoiceRangeHalo({ micState: 'off', photoMode: false, hasPlayer: true }),
    false,
  );
  assert.equal(
    shouldShowVoiceRangeHalo({ micState: 'pending', photoMode: false, hasPlayer: true }),
    false,
  );
  assert.equal(
    shouldShowVoiceRangeHalo({ micState: 'on', photoMode: true, hasPlayer: true }),
    false,
  );
  assert.equal(
    shouldShowVoiceRangeHalo({ micState: 'standby', photoMode: true, hasPlayer: true }),
    false,
  );
  assert.equal(
    shouldShowVoiceRangeHalo({ micState: 'on', photoMode: false, hasPlayer: false }),
    false,
  );
});

test('createVoiceRangeHalo builds concentric 3 m and 12 m rings at floor + 0.06 and respects reduced motion', () => {
  assert.equal(VOICE_HALO_INNER_RADIUS, FULL_VOLUME_METRES);
  assert.equal(VOICE_HALO_OUTER_RADIUS, SILENT_METRES);

  const halo = createVoiceRangeHalo();
  assert.equal(halo.group.visible, false);
  assert.deepEqual(halo.group.children, [
    halo.fadeZone,
    halo.innerFill,
    halo.innerRing,
    halo.outerRing,
  ]);

  const expectedLayers = [
    {
      mesh: halo.innerFill,
      name: 'voice-range-inner-fill',
      color: 0x45dfa4,
      opacity: 0.08,
      polygonOffset: -1,
      renderOrder: 2,
    },
    {
      mesh: halo.innerRing,
      name: 'voice-range-inner-ring',
      color: 0x45dfa4,
      opacity: 0.78,
      polygonOffset: -2,
      renderOrder: 3,
    },
    {
      mesh: halo.fadeZone,
      name: 'voice-range-fade-zone',
      color: 0x45dfa4,
      opacity: 0.03,
      polygonOffset: -1,
      renderOrder: 1,
    },
    {
      mesh: halo.outerRing,
      name: 'voice-range-outer-ring',
      color: 0xffc58a,
      opacity: 0.68,
      polygonOffset: -2,
      renderOrder: 3,
    },
  ];

  for (const expected of expectedLayers) {
    const { mesh } = expected;
    assert.equal(mesh.name, expected.name);
    assert.equal(mesh.rotation.x, -Math.PI / 2);
    assert.equal(mesh.renderOrder, expected.renderOrder);
    assert.equal(mesh.material.color.getHex(), expected.color);
    assert.equal(mesh.material.opacity, expected.opacity);
    assert.equal(mesh.material.transparent, true);
    assert.equal(mesh.material.side, THREE.DoubleSide);
    assert.equal(mesh.material.depthWrite, false);
    assert.equal(mesh.material.polygonOffset, true);
    assert.equal(mesh.material.polygonOffsetFactor, expected.polygonOffset);
    assert.equal(mesh.material.polygonOffsetUnits, expected.polygonOffset);
  }

  const player = { x: 4.5, north: -12.25, floor: 3.1 };
  const activeState = halo.update({
    player,
    visible: true,
    standby: false,
    ambientTime: 0.75,
    reducedMotion: false,
  });
  assert.equal(halo.group.visible, true);
  assert.equal(activeState.visible, true);
  assert.equal(halo.group.position.x, 4.5);
  assert.ok(Math.abs(halo.group.position.y - (3.1 + VOICE_HALO_FLOOR_OFFSET)) < 1e-6);
  assert.equal(halo.group.position.z, 12.25);
  assert.ok(activeState.innerScale > 1, 'expected pulse scale > 1 when motion is running');

  // Reduced motion must freeze pulse scale at 1.0 regardless of ambientTime.
  const pausedStateA = halo.update({
    player,
    visible: true,
    standby: false,
    ambientTime: 0.75,
    reducedMotion: true,
  });
  const pausedStateB = halo.update({
    player,
    visible: true,
    standby: false,
    ambientTime: 2.35,
    reducedMotion: true,
  });
  assert.equal(pausedStateA.innerScale, 1);
  assert.equal(pausedStateB.innerScale, 1);
  assert.equal(halo.innerRing.scale.x, 1);

  // Turning off hides immediately.
  const hiddenState = halo.update({
    player,
    visible: false,
    standby: false,
    ambientTime: 3.0,
    reducedMotion: false,
  });
  assert.equal(hiddenState.visible, false);
  assert.equal(halo.group.visible, false);

  const disposalCounts = new Map();
  for (const { mesh } of expectedLayers) {
    for (const resource of [mesh.geometry, mesh.material]) {
      disposalCounts.set(resource, 0);
      const originalDispose = resource.dispose.bind(resource);
      resource.dispose = () => {
        disposalCounts.set(resource, disposalCounts.get(resource) + 1);
        return originalDispose();
      };
    }
  }

  halo.dispose();

  assert.equal(disposalCounts.size, expectedLayers.length * 2);
  for (const count of disposalCounts.values()) {
    assert.equal(count, 1);
  }
});

test('EN and KO localization strings exist for live mic status, roster voice groups, and range badges', () => {
  const keys = [
    'voice.micOnRangeCount',
    'voice.pttStandbyCount',
    'voice.pttStandbyTouchCount',
    'voice.speakingOutOfRange',
    'roster.inVoiceRangeHeading',
    'roster.outOfRangeHeading',
    'roster.inRangeFullBadge',
    'roster.inRangeFadingBadge',
    'roster.outOfRangeBadge',
    'roster.inRangeFullAria',
    'roster.inRangeFadingAria',
    'roster.outOfRangeAria',
  ];

  for (const key of keys) {
    assert.ok(MESSAGES.en[key], `Missing EN key: ${key}`);
    assert.ok(MESSAGES.ko[key], `Missing KO key: ${key}`);
  }

  setLocale('en');
  assert.equal(
    t('voice.micOnRangeCount', { count: 2, full: FULL_VOLUME_METRES, silent: SILENT_METRES }),
    'Mic on · 2 in range (3–12 m)',
  );
  assert.equal(t('roster.inVoiceRangeHeading', { count: 2 }), 'In voice range (2)');
  assert.equal(t('roster.outOfRangeHeading', { count: 1 }), 'Out of range (1)');

  setLocale('ko');
  assert.equal(
    t('voice.micOnRangeCount', { count: 2, full: FULL_VOLUME_METRES, silent: SILENT_METRES }),
    '마이크 켜짐 · 2명 범위 내 (3–12 m)',
  );
  assert.equal(t('roster.inVoiceRangeHeading', { count: 2 }), '음성 범위 내 (2)');
  assert.equal(t('roster.outOfRangeHeading', { count: 1 }), '범위 밖 (1)');
  setLocale('en');
});

test('world.js adds voiceRangeHalo directly to scene (not localAvatar) and style.css styles out-of-range speakers', () => {
  const worldJs = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');
  const styleCss = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');

  assert.match(worldJs, /import\('\.\/voice-range-halo\.js'\)/);
  assert.match(worldJs, /scene\.add\(voiceRangeHalo\.group\);/);
  assert.match(styleCss, /\.roster-range-badge\[data-voice-range="full"\]/);
  assert.match(styleCss, /\.roster-range-badge\[data-voice-range="fading"\]/);
  assert.match(styleCss, /\.roster-range-badge\[data-voice-range="out"\]/);
  assert.match(styleCss, /#roster li\[data-out-of-range-speaking="true"\]/);
});

test('classifyRosterVoiceGroups and countVisitorsInVoiceRange reuse provided rangeByPeer without recomputing ranges', () => {
  const self = { id: 'self', x: 0, north: 0, floor: 0 };
  // Give peers getters that throw if coordinates are read, proving computePeerVoiceRange is skipped.
  const makeGuardedPeer = (id, name) => ({
    id,
    name,
    get x() {
      throw new Error(`unexpected coordinate read for ${id}`);
    },
    get north() {
      throw new Error(`unexpected coordinate read for ${id}`);
    },
  });
  const others = new Map([
    ['p1', makeGuardedPeer('p1', 'Mateo')],
    ['p2', makeGuardedPeer('p2', 'Elena')],
    ['p3', makeGuardedPeer('p3', 'Sofia')],
  ]);
  const cachedP1 = { volume: 120, distance: 7.2, roundedMetres: 7, inRange: true, tier: 'fading' };
  const cachedP2 = { volume: 255, distance: 2.1, roundedMetres: 2, inRange: true, tier: 'full' };
  const cachedP3 = { volume: 0, distance: 20, roundedMetres: 20, inRange: false, tier: 'out' };
  const rangeByPeer = new Map([
    ['p1', cachedP1],
    ['p2', cachedP2],
    ['p3', cachedP3],
  ]);

  assert.equal(countVisitorsInVoiceRange(self, others, { rangeByPeer }), 2);

  const { inRange, outOfRange } = classifyRosterVoiceGroups(self, others, { rangeByPeer });
  assert.deepEqual(
    inRange.map((entry) => entry.player.id),
    ['p2', 'p1'],
  );
  assert.equal(inRange[0].range, cachedP2);
  assert.equal(inRange[1].range, cachedP1);
  assert.deepEqual(
    outOfRange.map((entry) => entry.player.id),
    ['p3'],
  );
  assert.equal(outOfRange[0].range, cachedP3);
});

test('classifyRosterVoiceGroups suppresses sub-metre swap thrashing when quantizeMetres is enabled while keeping exact sort by default', () => {
  const self = { id: 'self', x: 0, north: 0, floor: 0 };
  const others = new Map([
    ['ana', { id: 'ana', name: 'Ana', x: 3.1, north: 0, floor: 0 }],
    ['beto', { id: 'beto', name: 'Beto', x: 3.4, north: 0, floor: 0 }],
  ]);

  // Sub-metre swap: Beto moves slightly closer than Ana, both still round to 3 m.
  const swapped = new Map([
    ['ana', { id: 'ana', name: 'Ana', x: 3.45, north: 0, floor: 0 }],
    ['beto', { id: 'beto', name: 'Beto', x: 3.05, north: 0, floor: 0 }],
  ]);

  // Default (exact floating-point sort) swaps order when exact distances cross.
  assert.deepEqual(
    classifyRosterVoiceGroups(self, others).inRange.map((e) => e.player.id),
    ['ana', 'beto'],
  );
  assert.deepEqual(
    classifyRosterVoiceGroups(self, swapped).inRange.map((e) => e.player.id),
    ['beto', 'ana'],
  );

  // Quantized 1-metre sort keeps stable name tie-break order across sub-metre jitter.
  assert.deepEqual(
    classifyRosterVoiceGroups(self, others, { quantizeMetres: true }).inRange.map(
      (e) => e.player.id,
    ),
    ['ana', 'beto'],
  );
  assert.deepEqual(
    classifyRosterVoiceGroups(self, swapped, { quantizeMetres: true }).inRange.map(
      (e) => e.player.id,
    ),
    ['ana', 'beto'],
  );

  // Once distances cross a full metre boundary (e.g. 5 m vs 3 m), quantized sort reorders.
  const separated = new Map([
    ['ana', { id: 'ana', name: 'Ana', x: 5.2, north: 0, floor: 0 }],
    ['beto', { id: 'beto', name: 'Beto', x: 2.8, north: 0, floor: 0 }],
  ]);
  assert.deepEqual(
    classifyRosterVoiceGroups(self, separated, { quantizeMetres: true }).inRange.map(
      (e) => e.player.id,
    ),
    ['beto', 'ana'],
  );
});
