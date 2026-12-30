import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as THREE from 'three';
import { spots } from '../shared/navigation.js';
import {
  FULL_VOLUME_METRES,
  getPrivateVoiceZones,
  SILENT_METRES,
  voiceVolume,
} from '../shared/voice.js';
import { createPrivateZoneHudController } from '../src/hud-meeting-runtime.js';
import { localizeSpot, MESSAGES, setLocale, t } from '../src/i18n.js';
import {
  countVoiceRangePeers,
  syncRosterRowRange,
  syncRosterRowVoiceState,
} from '../src/roster-perf.js';
import {
  shouldShowVoiceRangeHalo,
  VOICE_HALO_FLOOR_OFFSET,
  VOICE_HALO_INNER_RADIUS,
  VOICE_HALO_OUTER_RADIUS,
} from '../src/voice-halo-config.js';
import {
  classifyRosterVoiceGroups,
  computePeerVoiceRange,
  countVisitorsInVoiceRange,
  DEFAULT_PRIVATE_VOICE_ZONES,
  DEFAULT_SPOTLIGHT_VOICE_ZONES,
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

  const { raisedHands, inRange, outOfRange } = classifyRosterVoiceGroups(self, others, {
    blockedPeers,
  });
  assert.deepEqual(raisedHands, []);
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

test('classifyRosterVoiceGroups hoists non-blocked raised hands in FIFO order with deterministic tie-breaking', () => {
  const self = { id: 'self', x: 0, north: 0, floor: 0 };
  const others = new Map([
    [
      'second',
      { id: 'second', name: 'Zoe', x: 2, north: 0, floor: 0, handRaised: true, handRaisedAt: 2000 },
    ],
    [
      'first',
      {
        id: 'first',
        name: 'Sofia',
        x: 20,
        north: 0,
        floor: 0,
        handRaised: true,
        handRaisedAt: 1000,
      },
    ],
    [
      'tie-b',
      {
        id: 'tie-b',
        name: 'Elena',
        x: 3,
        north: 0,
        floor: 0,
        handRaised: true,
        handRaisedAt: 2000,
      },
    ],
    [
      'tie-a',
      {
        id: 'tie-a',
        name: 'Elena',
        x: 4,
        north: 0,
        floor: 0,
        handRaised: true,
        handRaisedAt: 2000,
      },
    ],
    ['legacy-b', { id: 'legacy-b', name: 'Mateo', x: 18, north: 0, floor: 0, handRaised: true }],
    [
      'legacy-a',
      {
        id: 'legacy-a',
        name: 'Ana',
        x: 25,
        north: 0,
        floor: 0,
        handRaised: true,
        handRaisedAt: null,
      },
    ],
    [
      'blocked-raised',
      {
        id: 'blocked-raised',
        name: 'Diego',
        x: 1,
        north: 0,
        floor: 0,
        handRaised: true,
        handRaisedAt: 500,
      },
    ],
    ['normal-near', { id: 'normal-near', name: 'Lucia', x: 2, north: 0, floor: 0 }],
    ['normal-far', { id: 'normal-far', name: 'Carlos', x: 30, north: 0, floor: 0 }],
  ]);
  const blockedPeers = new Set(['blocked-raised']);

  // Voice range count still counts all non-blocked in-range peers regardless of raised hand.
  assert.equal(countVisitorsInVoiceRange(self, others, { blockedPeers }), 4);

  const { raisedHands, inRange, outOfRange } = classifyRosterVoiceGroups(self, others, {
    blockedPeers,
  });
  assert.deepEqual(
    raisedHands.map((entry) => entry.player.id),
    ['first', 'tie-a', 'tie-b', 'second', 'legacy-a', 'legacy-b'],
  );
  assert.deepEqual(
    inRange.map((entry) => entry.player.id),
    ['normal-near'],
  );
  assert.deepEqual(
    outOfRange.map((entry) => entry.player.id),
    ['blocked-raised', 'normal-far'],
  );

  // Verify EN and KO localization strings exist for raised-hand alerts, badge, and queue heading.
  const handKeys = [
    'roster.raisedHandsHeading',
    'presence.handsRaisedSingular',
    'presence.handsRaisedPlural',
    'handRaise.toastTitle',
    'handRaise.toastDetail',
    'handRaise.announce',
    'handRaise.announceWithArea',
  ];
  for (const key of handKeys) {
    assert.ok(MESSAGES.en[key], `Missing EN key: ${key}`);
    assert.ok(MESSAGES.ko[key], `Missing KO key: ${key}`);
  }
  setLocale('en');
  assert.equal(t('roster.raisedHandsHeading', { count: 3 }), 'Raised hands (3)');
  setLocale('ko');
  assert.equal(t('roster.raisedHandsHeading', { count: 3 }), '손 든 방문자 (3)');
  setLocale('en');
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
  assert.deepEqual(halo.group.children, [halo.haloMesh]);

  const mesh = halo.haloMesh;
  assert.equal(mesh.name, 'voice-range-halo-disc');
  assert.equal(mesh.renderOrder, 3);
  assert.equal(mesh.material.transparent, true);
  assert.equal(mesh.material.side, THREE.DoubleSide);
  assert.equal(mesh.material.depthWrite, false);
  assert.equal(mesh.material.polygonOffset, true);
  assert.equal(mesh.material.polygonOffsetFactor, -2);
  assert.equal(mesh.material.polygonOffsetUnits, -2);
  assert.equal(mesh.material.toneMapped, false);
  assert.equal(mesh.material.fog, false);
  assert.equal(mesh.material.uniforms.uInnerColor.value.getHex(), 0x45dfa4);
  assert.equal(mesh.material.uniforms.uOuterColor.value.getHex(), 0xffc58a);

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
  assert.equal(mesh.material.uniforms.uInnerScale.value, 1);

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
  for (const resource of [mesh.geometry, mesh.material]) {
    disposalCounts.set(resource, 0);
    const originalDispose = resource.dispose.bind(resource);
    resource.dispose = () => {
      disposalCounts.set(resource, disposalCounts.get(resource) + 1);
      return originalDispose();
    };
  }

  halo.dispose();

  assert.equal(disposalCounts.size, 2);
  for (const count of disposalCounts.values()) {
    assert.equal(count, 1);
  }
});

test('createVoiceRangeHalo conforms to sloped terrain and clips vertices past cliff drop-offs', () => {
  // Synthetic elevated terrace: walkable slope for x <= 4, cliff void for x > 4.
  const sampleFloor = (wx) => {
    if (wx > 4) return undefined;
    return 10 + wx * 0.1;
  };
  const halo = createVoiceRangeHalo({ sampleFloor });
  halo.update({
    player: { x: 0, north: 0, floor: 10 },
    visible: true,
    standby: false,
    ambientTime: 0,
    reducedMotion: true,
  });

  const posAttr = halo.haloMesh.geometry.attributes.position;
  const maskAttr = halo.haloMesh.geometry.attributes.aSurfaceMask;
  let clippedCount = 0;
  let conformedCount = 0;
  for (let i = 0; i < posAttr.count; i++) {
    const lx = posAttr.getX(i);
    const dy = posAttr.getY(i);
    const mask = maskAttr.getX(i);
    if (lx > 4) {
      assert.equal(mask, 0, `expected vertex past cliff (lx=${lx}) to be clipped`);
      clippedCount += 1;
    } else if (Math.abs(lx * 0.1) <= 2.5) {
      assert.equal(mask, 1, `expected walkable terrace vertex (lx=${lx}) to remain visible`);
      assert.ok(
        Math.abs(dy - lx * 0.1) < 1e-4,
        `expected vertex dy=${dy} to match slope ${lx * 0.1}`,
      );
      conformedCount += 1;
    }
  }
  assert.ok(clippedCount > 0, 'expected cliff vertices to be clipped');
  assert.ok(conformedCount > 0, 'expected walkable terrace vertices to conform to slope');
  halo.dispose();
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
  const styleCss =
    readFileSync(new URL('../src/style.css', import.meta.url), 'utf8') +
    '\n' +
    readFileSync(new URL('../src/hud-shell.css', import.meta.url), 'utf8') +
    '\n' +
    readFileSync(new URL('../src/hud-room-switcher.css', import.meta.url), 'utf8') +
    '\n' +
    readFileSync(new URL('../src/visitor-controls.css', import.meta.url), 'utf8');

  assert.match(worldJs, /import\('\.\/voice-range-halo\.js'\)/);
  assert.match(worldJs, /uiScene\.add\(voiceRangeHalo\.group\);/);
  assert.match(styleCss, /\.roster-range-badge\[data-voice-range="full"\]/);
  assert.match(styleCss, /\.roster-range-badge\[data-voice-range="fading"\]/);
  assert.match(styleCss, /\.roster-range-badge\[data-voice-range="out"\]/);
  assert.match(styleCss, /#roster\s+li\[data-out-of-range-speaking="true"\]/);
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

test('computePeerVoiceRange, countVisitorsInVoiceRange, and classifyRosterVoiceGroups isolate meeting-spot participants', () => {
  const consejo = spots.find((spot) => spot.id === 'meeting-consejo');
  const mirador = spots.find((spot) => spot.id === 'meeting-mirador');
  assert.ok(consejo && mirador);

  const selfInside = { id: 'self', x: consejo.x - 5, north: consejo.north, floor: consejo.floor };
  const peerSameZoneFar = {
    id: 'same-far',
    name: 'Mateo',
    x: consejo.x + 5,
    north: consejo.north,
    floor: consejo.floor,
  };
  const peerOutsideNear = {
    id: 'outside-near',
    name: 'Sofia',
    x: consejo.x - 7.2,
    north: consejo.north,
    floor: consejo.floor,
  };
  const peerOtherMeeting = {
    id: 'other-meeting',
    name: 'Elena',
    x: mirador.x,
    north: mirador.north,
    floor: mirador.floor,
  };

  // Same meeting zone 10 m apart -> full volume (255), inRange true, tier full.
  const sameRange = computePeerVoiceRange(selfInside, peerSameZoneFar);
  assert.equal(sameRange.volume, 255);
  assert.equal(sameRange.inRange, true);
  assert.equal(sameRange.tier, 'full');
  assert.equal(sameRange.privateZoneId, 'meeting-consejo');
  assert.equal(sameRange.samePrivateZone, true);

  // Outsider 2.2 m away across the 6.2 m boundary -> volume 0, inRange false, tier out.
  const outsideRange = computePeerVoiceRange(selfInside, peerOutsideNear);
  assert.equal(outsideRange.volume, 0);
  assert.equal(outsideRange.inRange, false);
  assert.equal(outsideRange.tier, 'out');
  assert.equal(outsideRange.samePrivateZone, false);

  const others = new Map([
    [peerSameZoneFar.id, peerSameZoneFar],
    [peerOutsideNear.id, peerOutsideNear],
    [peerOtherMeeting.id, peerOtherMeeting],
  ]);
  assert.equal(countVisitorsInVoiceRange(selfInside, others), 1);
  const { inRange, outOfRange } = classifyRosterVoiceGroups(selfInside, others);
  assert.deepEqual(
    inRange.map((entry) => entry.player.id),
    ['same-far'],
  );
  assert.deepEqual(
    outOfRange.map((entry) => entry.player.id),
    ['outside-near', 'other-meeting'],
  );

  // Outsider perspective: cannot hear meeting-spot participants, can hear another outsider within 12 m.
  const otherOutsider = {
    id: 'other-outsider',
    name: 'Diego',
    x: consejo.x - 9.2,
    north: consejo.north,
    floor: consejo.floor,
  };
  const outsiderOthers = new Map([
    [selfInside.id, selfInside],
    [otherOutsider.id, otherOutsider],
  ]);
  assert.equal(countVisitorsInVoiceRange(peerOutsideNear, outsiderOthers), 1);
  assert.deepEqual(
    classifyRosterVoiceGroups(peerOutsideNear, outsiderOthers).inRange.map((e) => e.player.id),
    ['other-outsider'],
  );
});

test('createPrivateZoneHudController updates badge, voiceRangeHint, and localized EN/KO screen-reader announcements on enter and leave', () => {
  const consejo = spots.find((spot) => spot.id === 'meeting-consejo');
  const mirador = spots.find((spot) => spot.id === 'meeting-mirador');
  assert.ok(consejo && mirador);

  const badgeEl = { hidden: true, dataset: {} };
  const labelEl = { textContent: '' };
  const voiceRangeHintEl = { textContent: '' };
  const announcements = [];
  const resetKeys = [];
  const zoneChanges = [];
  const announcer = {
    announcePolite(message, opts) {
      announcements.push({ message, opts });
    },
    resetKey(key) {
      resetKeys.push(key);
    },
  };

  setLocale('en');
  const controller = createPrivateZoneHudController({
    badgeEl,
    labelEl,
    voiceRangeHintEl,
    announcer,
    t,
    localizeSpot,
    getZones: () => spots,
    onZoneChange: (next, prev) =>
      zoneChanges.push({ next: next?.id ?? null, prev: prev?.id ?? null }),
  });

  // Initial open-area sync keeps badge hidden and emits no announcement.
  const openPos = { x: 0, north: 74, floor: 0.9 };
  controller.sync(openPos, { announce: true });
  assert.equal(badgeEl.hidden, true);
  assert.equal(labelEl.textContent, '');
  assert.equal(voiceRangeHintEl.textContent, 'Voice carries 3–12 m');
  assert.equal(announcements.length, 0);

  // Entering meeting-consejo shows EN badge, updates voiceRangeHint, and announces politely.
  const insideConsejo = { x: consejo.x, north: consejo.north, floor: consejo.floor };
  const entered = controller.sync(insideConsejo, { announce: true });
  assert.equal(entered.changed, true);
  assert.equal(entered.zone?.id, 'meeting-consejo');
  assert.equal(badgeEl.hidden, false);
  assert.equal(badgeEl.dataset.zoneId, 'meeting-consejo');
  assert.match(labelEl.textContent, /Private zone/);
  assert.match(voiceRangeHintEl.textContent, /Private zone/);
  assert.equal(announcements.length, 1);
  assert.match(announcements[0].message, /Entered private zone/);
  assert.equal(announcements[0].opts.dedupeKey, 'private-zone');

  // Staying inside meeting-consejo does not duplicate announcements.
  const stayed = controller.sync({ x: consejo.x + 2, north: consejo.north, floor: consejo.floor });
  assert.equal(stayed.changed, false);
  assert.equal(announcements.length, 1);

  // Switching locale to KO refreshes badge and hint to Korean without re-announcing.
  setLocale('ko');
  controller.refreshLocale();
  assert.match(labelEl.textContent, /비공개 구역/);
  assert.match(voiceRangeHintEl.textContent, /비공개 구역/);
  assert.equal(announcements.length, 1);

  // Leaving meeting-consejo while in KO hides badge, restores open range hint, and announces in Korean.
  const left = controller.sync(openPos, { announce: true });
  assert.equal(left.changed, true);
  assert.equal(left.zone, null);
  assert.equal(badgeEl.hidden, true);
  assert.equal('zoneId' in badgeEl.dataset, false);
  assert.equal(voiceRangeHintEl.textContent, '음성 전달 범위 3–12 m');
  assert.equal(announcements.length, 2);
  assert.match(announcements[1].message, /비공개 구역을 나왔습니다/);

  // Entering meeting-mirador in KO announces in Korean, and reset clears state cleanly.
  controller.sync({ x: mirador.x, north: mirador.north, floor: mirador.floor }, { announce: true });
  assert.equal(announcements.length, 3);
  assert.match(announcements[2].message, /비공개 구역에 들어왔습니다/);
  controller.reset();
  assert.equal(badgeEl.hidden, true);
  assert.equal(controller.getActiveZone(), null);
  assert.deepEqual(resetKeys, ['private-zone']);
  assert.deepEqual(zoneChanges, [
    { next: 'meeting-consejo', prev: null },
    { next: null, prev: 'meeting-consejo' },
    { next: 'meeting-mirador', prev: null },
  ]);

  // Verify all private-zone EN and KO HUD localization keys exist.
  const privateKeys = [
    'voice.rangeHintPrivate',
    'voice.privateZoneBadge',
    'voice.privateZoneEntered',
    'voice.privateZoneLeft',
    'voice.privateZoneLeftGeneric',
    'voice.micOnPrivateCount',
    'voice.pttStandbyPrivateCount',
    'voice.pttStandbyTouchPrivateCount',
    'chat.scopePrivate',
    'chat.scopePrivateAria',
    'chat.scopePrivateAnnounce',
    'chat.privateInputPlaceholder',
    'chat.privateInputAria',
    'chat.privateEmptyStatus',
    'chat.returnedToPrivate',
  ];
  for (const key of privateKeys) {
    assert.ok(MESSAGES.en[key], `Missing EN key: ${key}`);
    assert.ok(MESSAGES.ko[key], `Missing KO key: ${key}`);
  }
  setLocale('en');
});

test('index.html exposes #private-zone-badge without live-region attributes and hud-session.js wires createPrivateZoneHudController', () => {
  const indexHtml =
    readFileSync(new URL('../index.html', import.meta.url), 'utf8') +
    readFileSync(new URL('../src/hud-shell.js', import.meta.url), 'utf8');
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');

  const badgeMatch = indexHtml.match(/<div\b[^>]*id="private-zone-badge"[^>]*>/);
  assert.ok(badgeMatch, 'expected #private-zone-badge in index.html');
  assert.doesNotMatch(badgeMatch[0], /\brole="status"|\brole="alert"|\baria-live=/);
  assert.match(indexHtml, /id="private-zone-label"/);
  assert.match(hudSrc, /createVoiceZoneShellController\(/);
  assert.match(hudSrc, /privateZoneHud\.sync\(self/);
  assert.match(hudSrc, /privateZone:\s*privateZoneHud\.getActiveZone\(\)/);
  assert.match(hudSrc, /function refreshVoiceZoneHud\([\s\S]*?syncVoiceRangeHalo\(\);/);
  assert.match(
    hudSrc,
    /onZoneChange:\s*\([^)]*\)\s*=>\s*\{[\s\S]*?refreshVoiceZoneHud\(\{\s*syncDucking:\s*true\s*\}\);/,
  );

  const photoModeCss = readFileSync(new URL('../src/photo-mode.css', import.meta.url), 'utf8');
  assert.match(photoModeCss, /body\.photo-mode\s+\.private-zone-badge/);
});

test('createVoiceRangeHalo anchors to meeting room boundary at 6.2 m, hides outer layers, and restores open rings on leave', () => {
  const consejo = spots.find((spot) => spot.id === 'meeting-consejo');
  const mirador = spots.find((spot) => spot.id === 'meeting-mirador');
  assert.ok(consejo && mirador);

  const halo = createVoiceRangeHalo();
  const initialGeometry = halo.haloMesh.geometry;
  const initialMaterial = halo.haloMesh.material;
  const uniforms = initialMaterial.uniforms;

  // Enter meeting-consejo while player is offset from room center.
  const playerInConsejo = { x: consejo.x + 2.4, north: consejo.north - 1.8, floor: consejo.floor };
  const consejoState = halo.update({
    player: playerInConsejo,
    visible: true,
    standby: false,
    ambientTime: 0.75,
    reducedMotion: true,
    privateZone: consejo,
  });

  const expectedScale = consejo.radius / VOICE_HALO_INNER_RADIUS;
  assert.equal(halo.group.visible, true);
  assert.equal(consejoState.visible, true);
  assert.equal(consejoState.mode, 'private-zone');
  assert.equal(consejoState.privateZoneId, 'meeting-consejo');
  assert.equal(consejoState.innerRadius, 6.2);
  assert.equal(consejoState.outerRadius, null);
  assert.equal(consejoState.effectiveRadius, 6.2);
  assert.equal(consejoState.outerVisible, false);
  assert.equal(consejoState.x, consejo.x);
  assert.ok(Math.abs(consejoState.y - (consejo.floor + VOICE_HALO_FLOOR_OFFSET)) < 1e-6);
  assert.equal(consejoState.z, -consejo.north);
  assert.equal(halo.group.position.x, consejo.x);
  assert.ok(Math.abs(halo.group.position.y - (consejo.floor + VOICE_HALO_FLOOR_OFFSET)) < 1e-6);
  assert.equal(halo.group.position.z, -consejo.north);
  assert.ok(Math.abs(uniforms.uInnerScale.value - expectedScale) < 1e-6);
  assert.ok(Math.abs(consejoState.innerScale - expectedScale) < 1e-6);
  assert.equal(uniforms.uShowOuter.value, 0);
  const activeRingOpacity = uniforms.uInnerRingOpacity.value;
  const activeFillOpacity = uniforms.uInnerFillOpacity.value;

  // Motion running pulses around the 6.2 m scale; standby dims opacity in private-zone mode.
  const pulsedStandby = halo.update({
    player: playerInConsejo,
    visible: true,
    standby: true,
    ambientTime: 0.75,
    reducedMotion: false,
    privateZone: mirador,
  });
  assert.equal(pulsedStandby.mode, 'private-zone');
  assert.equal(pulsedStandby.privateZoneId, 'meeting-mirador');
  assert.equal(pulsedStandby.standby, true);
  assert.equal(pulsedStandby.x, mirador.x);
  assert.ok(Math.abs(pulsedStandby.y - (mirador.floor + VOICE_HALO_FLOOR_OFFSET)) < 1e-6);
  assert.equal(pulsedStandby.z, -mirador.north);
  assert.ok(pulsedStandby.innerScale > expectedScale);
  assert.ok(uniforms.uInnerRingOpacity.value < activeRingOpacity);
  assert.ok(uniforms.uInnerFillOpacity.value < activeFillOpacity);
  assert.equal(uniforms.uShowOuter.value, 0);

  // Locked private zone switches ring color to warm amber (0xffb95f).
  halo.update({
    player: playerInConsejo,
    visible: true,
    standby: false,
    ambientTime: 0.75,
    reducedMotion: true,
    privateZone: { ...consejo, locked: true },
  });
  assert.equal(uniforms.uInnerColor.value.getHex(), 0xffb95f);

  // Leaving meeting spot restores player-centered 3 m / 12 m rings immediately.
  const openPlayer = { x: 10.5, north: 74.2, floor: 0.9 };
  const openState = halo.update({
    player: openPlayer,
    visible: true,
    standby: false,
    ambientTime: 1.5,
    reducedMotion: true,
    privateZone: null,
  });
  assert.equal(openState.visible, true);
  assert.equal(openState.mode, 'open');
  assert.equal(openState.privateZoneId, null);
  assert.equal(openState.innerRadius, VOICE_HALO_INNER_RADIUS);
  assert.equal(openState.outerRadius, VOICE_HALO_OUTER_RADIUS);
  assert.equal(openState.effectiveRadius, VOICE_HALO_OUTER_RADIUS);
  assert.equal(openState.outerVisible, true);
  assert.equal(openState.x, openPlayer.x);
  assert.ok(Math.abs(openState.y - (openPlayer.floor + VOICE_HALO_FLOOR_OFFSET)) < 1e-6);
  assert.equal(openState.z, -openPlayer.north);
  assert.equal(uniforms.uInnerScale.value, 1);
  assert.equal(uniforms.uShowOuter.value, 1);
  assert.equal(uniforms.uInnerColor.value.getHex(), 0x45dfa4);

  // Verify geometry and material were reused without reallocation.
  assert.equal(halo.haloMesh.geometry, initialGeometry);
  assert.equal(halo.haloMesh.material, initialMaterial);

  halo.dispose();
});

test('DEFAULT_PRIVATE_VOICE_ZONES pre-filters meeting spots and batch helpers bound spot checks to 1 self + N peer scans', () => {
  const meetingZones = getPrivateVoiceZones(spots);
  assert.deepEqual(DEFAULT_PRIVATE_VOICE_ZONES, meetingZones);
  assert.ok(DEFAULT_PRIVATE_VOICE_ZONES.length < spots.length);

  let spotChecks = 0;
  const trackedZones = meetingZones.map((spot) => ({
    ...spot,
    get kind() {
      spotChecks += 1;
      return spot.kind;
    },
  }));

  const consejo = meetingZones.find((spot) => spot.id === 'meeting-consejo');
  assert.ok(consejo);

  const selfOutside = { id: 'self', x: 0, north: 0, floor: 0 };
  const others = new Map();
  for (let i = 0; i < 24; i++) {
    others.set(`p${i}`, {
      id: `p${i}`,
      name: `Peer ${i}`,
      x: i < 8 ? i : i * 2,
      north: 0,
      floor: 0,
    });
  }

  // Single computePeerVoiceRange with pre-resolved null selfZone scans only peer once (2 checks).
  spotChecks = 0;
  const direct = computePeerVoiceRange(selfOutside, others.get('p3'), {
    zones: trackedZones,
    selfZone: null,
  });
  assert.deepEqual(direct, computePeerVoiceRange(selfOutside, others.get('p3')));
  assert.equal(spotChecks, meetingZones.length);

  // Without pre-resolved selfZone, computePeerVoiceRange scans self once and peer once (4 checks),
  // never rescanning inside voiceVolume.
  spotChecks = 0;
  const unhoisted = computePeerVoiceRange(selfOutside, others.get('p3'), { zones: trackedZones });
  assert.deepEqual(unhoisted, direct);
  assert.equal(spotChecks, meetingZones.length * 2);

  // 24-peer batch helpers hoist selfZone once: (1 + 24) * 2 = 50 spot checks.
  const expectedBatchChecks = (1 + others.size) * meetingZones.length;

  spotChecks = 0;
  const count = countVisitorsInVoiceRange(selfOutside, others, { zones: trackedZones });
  assert.equal(count, countVisitorsInVoiceRange(selfOutside, others));
  assert.equal(spotChecks, expectedBatchChecks);

  spotChecks = 0;
  const groups = classifyRosterVoiceGroups(selfOutside, others, { zones: trackedZones });
  const baselineGroups = classifyRosterVoiceGroups(selfOutside, others);
  assert.deepEqual(
    groups.inRange.map((e) => e.player.id),
    baselineGroups.inRange.map((e) => e.player.id),
  );
  assert.deepEqual(
    groups.outOfRange.map((e) => e.player.id),
    baselineGroups.outOfRange.map((e) => e.player.id),
  );
  assert.equal(spotChecks, expectedBatchChecks);

  // Full rangeByPeer cache skips selfZone resolution and performs 0 spot checks.
  const rangeByPeer = new Map();
  for (const peer of others.values()) {
    rangeByPeer.set(peer.id, computePeerVoiceRange(selfOutside, peer));
  }
  spotChecks = 0;
  assert.equal(
    countVisitorsInVoiceRange(selfOutside, others, { rangeByPeer, zones: trackedZones }),
    count,
  );
  classifyRosterVoiceGroups(selfOutside, others, { rangeByPeer, zones: trackedZones });
  assert.equal(spotChecks, 0, 'cached rangeByPeer must perform 0 zone spot checks');
});

test('createPrivateZoneHudController gates redundant DOM writes during steady-state sync and uses prefiltered meeting zones', () => {
  const consejo = spots.find((spot) => spot.id === 'meeting-consejo');
  const mirador = spots.find((spot) => spot.id === 'meeting-mirador');
  assert.ok(consejo && mirador);
  assert.equal(DEFAULT_PRIVATE_VOICE_ZONES.length, 2);

  let domWrites = 0;
  function createTrackedDom() {
    let badgeHidden = true;
    const datasetBacking = {};
    const dataset = new Proxy(datasetBacking, {
      set(target, prop, value) {
        domWrites += 1;
        target[prop] = value;
        return true;
      },
      deleteProperty(target, prop) {
        domWrites += 1;
        return delete target[prop];
      },
    });
    let labelText = '';
    let rangeHintText = '';
    return {
      badgeEl: {
        get hidden() {
          return badgeHidden;
        },
        set hidden(value) {
          domWrites += 1;
          badgeHidden = value;
        },
        dataset,
      },
      labelEl: {
        get textContent() {
          return labelText;
        },
        set textContent(value) {
          domWrites += 1;
          labelText = value;
        },
      },
      voiceRangeHintEl: {
        get textContent() {
          return rangeHintText;
        },
        set textContent(value) {
          domWrites += 1;
          rangeHintText = value;
        },
      },
    };
  }

  let spotChecks = 0;
  const trackedZones = DEFAULT_PRIVATE_VOICE_ZONES.map(
    (zone) =>
      new Proxy(zone, {
        get(target, prop, receiver) {
          if (prop === 'kind') spotChecks += 1;
          return Reflect.get(target, prop, receiver);
        },
      }),
  );

  setLocale('en');
  const dom = createTrackedDom();
  const controller = createPrivateZoneHudController({
    ...dom,
    t,
    localizeSpot,
    getZones: () => trackedZones,
  });

  // First open-area sync before refreshLocale() still renders once because hasRendered starts false.
  const openPos = { x: 0, north: 74, floor: 0.9 };
  const initialSync = controller.sync(openPos, { announce: true });
  assert.equal(initialSync.changed, false);
  assert.ok(domWrites > 0, 'first sync before refreshLocale must perform initial render');
  assert.equal(dom.voiceRangeHintEl.textContent, 'Voice carries 3–12 m');

  // 180 steady-state open-area walking ticks perform 0 DOM writes and only 2 spot checks per tick.
  domWrites = 0;
  spotChecks = 0;
  for (let i = 0; i < 180; i += 1) {
    const res = controller.sync(
      { x: openPos.x + (i % 5) * 0.1, north: openPos.north, floor: openPos.floor },
      { announce: true },
    );
    assert.equal(res.changed, false);
  }
  assert.equal(domWrites, 0, 'steady-state open-area sync must perform 0 DOM writes');
  assert.equal(
    spotChecks,
    180 * DEFAULT_PRIVATE_VOICE_ZONES.length,
    'steady-state sync must scan only the 2 prefiltered private meeting zones',
  );

  // Entering meeting-consejo renders once; 180 steady-state ticks inside perform 0 DOM writes.
  domWrites = 0;
  const entered = controller.sync(
    { x: consejo.x, north: consejo.north, floor: consejo.floor },
    { announce: true },
  );
  assert.equal(entered.changed, true);
  assert.ok(domWrites > 0, 'entering a private zone must render');
  assert.equal(dom.badgeEl.hidden, false);
  assert.equal(dom.badgeEl.dataset.zoneId, 'meeting-consejo');

  domWrites = 0;
  spotChecks = 0;
  for (let i = 0; i < 180; i += 1) {
    const res = controller.sync(
      { x: consejo.x + ((i % 7) - 3) * 0.25, north: consejo.north, floor: consejo.floor },
      { announce: true },
    );
    assert.equal(res.changed, false);
  }
  assert.equal(domWrites, 0, 'steady-state sync inside meeting-consejo must perform 0 DOM writes');
  assert.equal(spotChecks, 180 * DEFAULT_PRIVATE_VOICE_ZONES.length);

  // Explicit refreshLocale still re-renders even without a zone transition.
  domWrites = 0;
  setLocale('ko');
  controller.refreshLocale();
  assert.ok(domWrites > 0, 'refreshLocale must re-render');
  assert.match(dom.labelEl.textContent, /비공개 구역/);

  // Switching directly to meeting-mirador and leaving back to open area both render.
  domWrites = 0;
  const switched = controller.sync({ x: mirador.x, north: mirador.north, floor: mirador.floor });
  assert.equal(switched.changed, true);
  assert.ok(domWrites > 0);
  assert.equal(dom.badgeEl.dataset.zoneId, 'meeting-mirador');

  domWrites = 0;
  const left = controller.sync(openPos);
  assert.equal(left.changed, true);
  assert.ok(domWrites > 0);
  assert.equal(dom.badgeEl.hidden, true);

  // Production path: refreshLocale() before first sync sets hasRendered so first open-area sync does 0 DOM writes.
  setLocale('en');
  domWrites = 0;
  const prodDom = createTrackedDom();
  const prodController = createPrivateZoneHudController({
    ...prodDom,
    t,
    localizeSpot,
  });
  prodController.refreshLocale();
  assert.ok(domWrites > 0);
  domWrites = 0;
  const firstOpen = prodController.sync(openPos);
  assert.equal(firstOpen.changed, false);
  assert.equal(domWrites, 0, 'first open-area sync after refreshLocale must perform 0 DOM writes');
  assert.equal(
    prodController.sync({ x: consejo.x, north: consejo.north, floor: consejo.floor }).zone?.id,
    'meeting-consejo',
  );

  // Verify src/voice-zone-shell.js and src/hud-session.js use DEFAULT_PRIVATE_VOICE_ZONES instead of scanning all 27 spots.
  const voiceZoneShellSrc = readFileSync(
    new URL('../src/voice-zone-shell.js', import.meta.url),
    'utf8',
  );
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  assert.match(voiceZoneShellSrc, /getZones\s*=\s*\(\)\s*=>\s*DEFAULT_PRIVATE_VOICE_ZONES/);
  assert.doesNotMatch(voiceZoneShellSrc, /resolvePrivateVoiceZone\([^)]*,\s*spots\)/);
  assert.match(hudSrc, /getZones:\s*\(\)\s*=>\s*DEFAULT_PRIVATE_VOICE_ZONES/);
  assert.match(hudSrc, /resolvePrivateVoiceZone\(self,\s*DEFAULT_PRIVATE_VOICE_ZONES\)/);
  assert.doesNotMatch(hudSrc, /resolvePrivateVoiceZone\([^)]*,\s*spots\)/);
});

test('spotlight stage podiums classify remote speakers as full-volume in-range with roster spotlight badge and HUD badge/announcements', () => {
  const fiesta = DEFAULT_SPOTLIGHT_VOICE_ZONES.find((z) => z.id === 'fiesta-concert');
  const summit = DEFAULT_SPOTLIGHT_VOICE_ZONES.find((z) => z.id === 'starlight-summit');
  assert.ok(fiesta && summit);

  const listener = { id: 'self', x: 0, north: 74, floor: 0.9 };
  const stageSpeaker = {
    id: 'host',
    name: 'Elena',
    x: fiesta.x + 1.0,
    north: fiesta.north,
    floor: fiesta.floor,
    mic: true,
    speaking: true,
  };
  const plazaAudience = {
    id: 'audience',
    name: 'Mateo',
    x: fiesta.x + 5.0,
    north: fiesta.north,
    floor: fiesta.floor,
    mic: true,
    speaking: false,
  };

  // Remote peer on stage podium is full volume & spotlight even > 12 m away on another floor.
  const stageRange = computePeerVoiceRange(listener, stageSpeaker);
  assert.equal(stageRange.volume, 255);
  assert.equal(stageRange.inRange, true);
  assert.equal(stageRange.tier, 'full');
  assert.equal(stageRange.isSpotlight, true);
  assert.equal(stageRange.spotlightZoneId, 'fiesta-concert');

  // Peer in wider plaza outside 2.5 m podium is out of range from listener on another floor.
  const audienceRange = computePeerVoiceRange(listener, plazaAudience);
  assert.equal(audienceRange.volume, 0);
  assert.equal(audienceRange.inRange, false);
  assert.equal(audienceRange.isSpotlight, false);

  const others = new Map([
    [stageSpeaker.id, stageSpeaker],
    [plazaAudience.id, plazaAudience],
  ]);
  // Off-stage listener hears the stage speaker inbound, but reaches 0 distant peers outbound.
  assert.equal(countVisitorsInVoiceRange(listener, others), 0);
  const groups = classifyRosterVoiceGroups(listener, others);
  assert.deepEqual(
    groups.inRange.map((e) => e.player.id),
    ['host'],
  );
  assert.deepEqual(
    groups.outOfRange.map((e) => e.player.id),
    ['audience'],
  );

  // Roster row rendering applies Spotlight badge and dataset.spotlight.
  setLocale('en');
  const createEl = () => {
    const attrs = new Map();
    return {
      hidden: false,
      textContent: '',
      dataset: {},
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.get(k) ?? null;
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
    };
  };
  const row = { item: createEl(), voiceBadge: createEl(), rangeBadge: createEl() };
  syncRosterRowRange({ row, player: stageSpeaker, self: listener, t, locale: 'en' });
  const voiceState = syncRosterRowVoiceState({
    row,
    player: stageSpeaker,
    self: listener,
    t,
  });
  assert.equal(voiceState.isSpotlight, true);
  assert.equal(row.item.dataset.spotlight, 'true');
  assert.equal(row.rangeBadge.dataset.spotlight, 'true');
  assert.equal(row.rangeBadge.textContent, t('roster.spotlightBadge'));
  assert.equal(row.rangeBadge.getAttribute('aria-label'), t('roster.spotlightAria'));

  // Stepping onto/off spotlight podium updates #spotlight-zone-badge, range hint, and polite announcements in EN & KO.
  const announcements = [];
  const resetKeys = [];
  const spotlightChanges = [];
  const badgeEl = createEl();
  const labelEl = createEl();
  const spotlightBadgeEl = createEl();
  const spotlightLabelEl = createEl();
  const voiceRangeHintEl = createEl();

  const controller = createPrivateZoneHudController({
    badgeEl,
    labelEl,
    spotlightBadgeEl,
    spotlightLabelEl,
    voiceRangeHintEl,
    announcer: {
      announcePolite(message, opts) {
        announcements.push({ message, opts });
      },
      resetKey(key) {
        resetKeys.push(key);
      },
    },
    t,
    localizeSpot,
    onSpotlightZoneChange(next, prev) {
      spotlightChanges.push({ next: next?.id ?? null, prev: prev?.id ?? null });
    },
  });

  const entered = controller.sync(
    { x: fiesta.x, north: fiesta.north, floor: fiesta.floor },
    { announce: true },
  );
  assert.equal(entered.spotlightChanged, true);
  assert.equal(entered.spotlightZone?.id, 'fiesta-concert');
  assert.equal(badgeEl.hidden, true);
  assert.equal(spotlightBadgeEl.hidden, false);
  assert.equal(spotlightBadgeEl.dataset.zoneId, 'fiesta-concert');
  assert.match(spotlightLabelEl.textContent, /Spotlight/);
  assert.match(voiceRangeHintEl.textContent, /Stage spotlight/);
  assert.equal(announcements.length, 1);
  assert.equal(announcements[0].opts.dedupeKey, 'spotlight-zone');
  assert.match(announcements[0].message, /stage spotlight/i);

  // Switch to Korean and verify refreshLocale updates spotlight badge and hint without re-announcing.
  setLocale('ko');
  controller.refreshLocale();
  assert.match(spotlightLabelEl.textContent, /스포트라이트/);
  assert.match(voiceRangeHintEl.textContent, /무대 스포트라이트/);
  assert.equal(announcements.length, 1);

  // Step off podium -> hides badge, restores open range hint, announces exit in Korean.
  const left = controller.sync(
    { x: fiesta.x + 4.5, north: fiesta.north, floor: fiesta.floor },
    { announce: true },
  );
  assert.equal(left.spotlightChanged, true);
  assert.equal(left.spotlightZone, null);
  assert.equal(spotlightBadgeEl.hidden, true);
  assert.equal('zoneId' in spotlightBadgeEl.dataset, false);
  assert.equal(voiceRangeHintEl.textContent, '음성 전달 범위 3–12 m');
  assert.equal(announcements.length, 2);
  assert.match(announcements[1].message, /무대 스포트라이트에서 내려왔습니다/);

  controller.reset();
  assert.deepEqual(resetKeys, ['private-zone', 'spotlight-zone']);
  assert.deepEqual(spotlightChanges, [
    { next: 'fiesta-concert', prev: null },
    { next: null, prev: 'fiesta-concert' },
  ]);

  // Verify #spotlight-zone-badge markup in src/hud-shell.js and hiding in src/photo-mode.css.
  const hudShellSrc = readFileSync(new URL('../src/hud-shell.js', import.meta.url), 'utf8');
  const spotlightMatch = hudShellSrc.match(/<div\b[^>]*id="spotlight-zone-badge"[^>]*>/);
  assert.ok(spotlightMatch, 'expected #spotlight-zone-badge in src/hud-shell.js');
  assert.doesNotMatch(spotlightMatch[0], /\brole="status"|\brole="alert"|\baria-live=/);
  assert.match(hudShellSrc, /id="spotlight-zone-label"/);
  const photoModeCss = readFileSync(new URL('../src/photo-mode.css', import.meta.url), 'utf8');
  assert.match(photoModeCss, /body\.photo-mode\s+\.spotlight-zone-badge/);

  setLocale('en');
});

test('spotlight presenter sees distant speakers as out-of-range inbound while counting all non-private listeners outbound and refreshing chat target on stage transitions', () => {
  const fiesta = DEFAULT_SPOTLIGHT_VOICE_ZONES.find((z) => z.id === 'fiesta-concert');
  const summit = DEFAULT_SPOTLIGHT_VOICE_ZONES.find((z) => z.id === 'starlight-summit');
  const consejo = DEFAULT_PRIVATE_VOICE_ZONES.find((z) => z.id === 'meeting-consejo');
  assert.ok(fiesta && summit && consejo);

  const presenter = {
    id: 'presenter',
    name: 'Elena',
    x: fiesta.x,
    north: fiesta.north,
    floor: fiesta.floor,
  };
  const distantSpeaker = {
    id: 'distant-audience',
    name: 'Mateo',
    x: 0,
    north: 74,
    floor: 0.9,
    mic: true,
    speaking: true,
    quietMode: false,
  };
  const distantQuiet = {
    id: 'distant-quiet',
    name: 'Dante',
    x: 4,
    north: 74,
    floor: 0.9,
    mic: false,
    speaking: false,
    quietMode: true,
  };
  const distantBlocked = {
    id: 'distant-blocked',
    name: 'Diego',
    x: 8,
    north: 74,
    floor: 0.9,
    mic: true,
    speaking: true,
    quietMode: false,
  };
  const privateVisitor = {
    id: 'private-visitor',
    name: 'Lucia',
    x: consejo.x,
    north: consejo.north,
    floor: consejo.floor,
    mic: true,
    speaking: true,
    quietMode: false,
  };
  const coPresenter = {
    id: 'co-presenter',
    name: 'Sofia',
    x: summit.x,
    north: summit.north,
    floor: summit.floor,
    mic: true,
    speaking: true,
    quietMode: false,
  };

  // Presenter -> distant non-spotlight audience is asymmetric:
  // inbound (audience -> presenter) is out of range, outbound (presenter -> audience) is full volume.
  const distantRange = computePeerVoiceRange(presenter, distantSpeaker);
  assert.equal(distantRange.volume, 0);
  assert.equal(distantRange.inRange, false);
  assert.equal(distantRange.tier, 'out');
  assert.equal(distantRange.isSpotlight, false);
  assert.equal(distantRange.outboundVolume, 255);
  assert.equal(distantRange.outboundInRange, true);
  assert.equal(distantRange.outboundTier, 'full');
  assert.equal(distantRange.outboundIsSpotlight, true);

  // Audience -> presenter is symmetric in reverse: inbound full spotlight, outbound out of range.
  const listenerView = computePeerVoiceRange(distantSpeaker, presenter);
  assert.equal(listenerView.volume, 255);
  assert.equal(listenerView.inRange, true);
  assert.equal(listenerView.tier, 'full');
  assert.equal(listenerView.isSpotlight, true);
  assert.equal(listenerView.outboundVolume, 0);
  assert.equal(listenerView.outboundInRange, false);
  assert.equal(listenerView.outboundTier, 'out');
  assert.equal(listenerView.outboundIsSpotlight, false);

  // Private meeting zone visitor is isolated in both directions.
  const privateRange = computePeerVoiceRange(presenter, privateVisitor);
  assert.equal(privateRange.inRange, false);
  assert.equal(privateRange.outboundInRange, false);
  assert.equal(privateRange.isSpotlight, false);
  assert.equal(privateRange.outboundIsSpotlight, false);

  const others = new Map([
    [distantSpeaker.id, distantSpeaker],
    [distantQuiet.id, distantQuiet],
    [distantBlocked.id, distantBlocked],
    [privateVisitor.id, privateVisitor],
    [coPresenter.id, coPresenter],
  ]);
  const blockedPeers = new Set([distantBlocked.id]);

  // Inbound roster grouping: only co-presenter on another spotlight stage is inRange; distant audience stays outOfRange.
  const groups = classifyRosterVoiceGroups(presenter, others, { blockedPeers });
  assert.deepEqual(
    groups.inRange.map((entry) => entry.player.id),
    ['co-presenter'],
  );
  assert.deepEqual(groups.outOfRange.map((entry) => entry.player.id).sort(), [
    'distant-audience',
    'distant-blocked',
    'distant-quiet',
    'private-visitor',
  ]);

  // Outbound listener counts: presenter reaches distantSpeaker, distantQuiet, and coPresenter (3 total; 2 for nearby chat excluding quietMode).
  assert.equal(countVisitorsInVoiceRange(presenter, others, { blockedPeers }), 3);
  assert.equal(
    countVisitorsInVoiceRange(presenter, others, { blockedPeers, excludeQuiet: true }),
    2,
  );
  assert.deepEqual(countVoiceRangePeers(presenter, others, { blockedPeers }), {
    inRangeCount: 3,
    nearbyChatCount: 2,
  });

  // Roster row rendering for distant non-spotlight speaker from presenter's perspective marks outOfRangeSpeaking: true.
  setLocale('en');
  const createEl = () => {
    const attrs = new Map();
    return {
      hidden: false,
      textContent: '',
      dataset: {},
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.get(k) ?? null;
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
    };
  };
  const row = { item: createEl(), voiceBadge: createEl(), rangeBadge: createEl() };
  syncRosterRowRange({ row, player: distantSpeaker, self: presenter, t, locale: 'en' });
  const voiceState = syncRosterRowVoiceState({
    row,
    player: distantSpeaker,
    self: presenter,
    t,
  });
  assert.equal(voiceState.inRange, false);
  assert.equal(voiceState.isSpotlight, false);
  assert.equal(voiceState.outOfRangeSpeaking, true);
  assert.equal(row.item.dataset.outOfRangeSpeaking, 'true');
  assert.equal(row.item.dataset.speaking, 'false');
  assert.equal(row.item.dataset.voiceRange, 'out');
  assert.equal(row.rangeBadge.dataset.spotlight, 'false');
  assert.equal(row.rangeBadge.textContent, t('roster.outOfRangeBadge'));

  // Stepping onto/off spotlight stage updates Nearby chat target count immediately via onSpotlightZoneChange.
  const chatCounts = [];
  const movingSelf = { id: 'self', x: 0, north: 74, floor: 0.9 };
  const audienceOthers = new Map([
    [distantSpeaker.id, distantSpeaker],
    [privateVisitor.id, privateVisitor],
    [
      'far-listener',
      { id: 'far-listener', name: 'Carlos', x: 60, north: 20, floor: 0, quietMode: false },
    ],
  ]);
  const controller = createPrivateZoneHudController({
    badgeEl: createEl(),
    labelEl: createEl(),
    spotlightBadgeEl: createEl(),
    spotlightLabelEl: createEl(),
    voiceRangeHintEl: createEl(),
    t,
    localizeSpot,
    onSpotlightZoneChange() {
      chatCounts.push(
        countVisitorsInVoiceRange(movingSelf, audienceOthers, { excludeQuiet: true }),
      );
    },
  });
  controller.sync(movingSelf);
  assert.deepEqual(chatCounts, []);

  // Step onto spotlight stage -> Nearby chat count jumps to 2 (distantSpeaker + far-listener; excludes privateVisitor).
  movingSelf.x = fiesta.x;
  movingSelf.north = fiesta.north;
  movingSelf.floor = fiesta.floor;
  controller.sync(movingSelf);
  assert.deepEqual(chatCounts, [2]);

  // Step off spotlight stage -> Nearby chat count reverts to 0 (all audience peers are > 12 m away).
  movingSelf.x = fiesta.x + 5;
  controller.sync(movingSelf);
  assert.deepEqual(chatCounts, [2, 0]);

  // Verify src/hud-session.js refreshes chat target and voice halo via refreshVoiceZoneHud() inside onSpotlightZoneChange.
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  assert.match(
    hudSrc,
    /function refreshVoiceZoneHud\([\s\S]*?renderChatTarget\(\);[\s\S]*?syncVoiceRangeHalo\(\);/,
  );
  assert.match(hudSrc, /onSpotlightZoneChange:\s*\(\)\s*=>\s*\{\s*refreshVoiceZoneHud\(\);/);
});
