import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import district from '../shared/district.json' with { type: 'json' };
import { createCocoAudio } from '../src/audio.js';
import { localizeSpot, MESSAGES, setLocale, t } from '../src/i18n.js';
import {
  computeSpatialPan,
  EFFECT_AUDIO_CUES,
  isCandleShrine,
  playFeedbackAudio,
  resolveEffectAudio,
  resolveSpotDiscoveryFeedback,
  resolveSpotInteractionFeedback,
  resolveStationMode,
  resolveStreetEventFeedback,
} from '../src/spot-feedback.js';
import { worldCounts } from './helpers/world-manifest.js';

const HANGUL = /[가-힣]/;
const SUPPORTED_EFFECTS = Object.keys(EFFECT_AUDIO_CUES);
const SUPPORTED_EFFECT_SET = new Set(SUPPORTED_EFFECTS);
const VALID_AUDIO_TYPES = new Set(['notes', 'bell', 'alebrije_swoop', 'npc_chime']);

function assertValidAudioCue(cue, label) {
  assert.ok(cue && typeof cue === 'object', `${label} must resolve an audio cue`);
  assert.ok(
    VALID_AUDIO_TYPES.has(cue.type),
    `${label} has unsupported audio cue type: ${cue?.type}`,
  );
  if (cue.type === 'notes') {
    assert.ok(
      Array.isArray(cue.notes) && cue.notes.length > 0,
      `${label} notes cue must have at least one frequency`,
    );
    for (const freq of cue.notes) {
      assert.ok(
        Number.isFinite(freq) && freq > 0,
        `${label} note frequency must be positive finite`,
      );
    }
  }
  if (cue.type === 'npc_chime') {
    assert.ok(
      typeof cue.soundKind === 'string' && cue.soundKind.length > 0,
      `${label} npc_chime must define soundKind`,
    );
  }
  if (cue.type === 'alebrije_swoop') {
    assert.ok(Number.isFinite(cue.pan), `${label} alebrije_swoop pan must be finite`);
  }
}

function resolveLocalizedToast(toast, locale) {
  const prev = setLocale(locale);
  try {
    const title = toast.titleKey ? t(toast.titleKey, toast.titleParams) : toast.title;
    const detail = toast.detailKey ? t(toast.detailKey, toast.detailParams) : toast.detail;
    return { title, detail };
  } finally {
    setLocale(prev);
  }
}

test('every street event in shared/district.json has a valid visual effect, first-time audio, and silent cooldown replay', () => {
  assert.equal(district.events.length, worldCounts.events);
  for (const ev of district.events) {
    assert.ok(
      SUPPORTED_EFFECT_SET.has(ev.effect),
      `Street event ${ev.id} uses unknown effect "${ev.effect}"`,
    );
    assert.ok(
      EFFECT_AUDIO_CUES[ev.effect],
      `Street event ${ev.id} effect "${ev.effect}" is missing from EFFECT_AUDIO_CUES`,
    );

    const first = resolveStreetEventFeedback(ev, {
      firstTime: true,
      player: { x: ev.x - 2, north: ev.north - 2 },
      yaw: 0,
    });
    assert.equal(first.effect, ev.effect, `Street event ${ev.id} must preserve authored effect`);
    assertValidAudioCue(first.audio, `street event ${ev.id}`);
    if (Array.isArray(ev.notes) && ev.notes.length > 0) {
      assert.equal(first.audio.type, 'notes');
      assert.deepEqual(first.audio.notes, ev.notes);
    }

    const repeat = resolveStreetEventFeedback(ev, { firstTime: false });
    assert.equal(repeat.effect, ev.effect);
    assert.equal(repeat.audio, null, `Repeat cooldown for ${ev.id} must remain visual-only`);
  }
});

test('every spot in shared/district.json has a valid authored effect, discovery audio, and non-sit interaction feedback', () => {
  assert.equal(district.spots.length, worldCounts.spots);
  for (const spot of district.spots) {
    assert.ok(
      SUPPORTED_EFFECT_SET.has(spot.event),
      `Spot ${spot.id} uses unknown event "${spot.event}"`,
    );
    assert.ok(
      EFFECT_AUDIO_CUES[spot.event],
      `Spot ${spot.id} event "${spot.event}" is missing from EFFECT_AUDIO_CUES`,
    );

    const discovery = resolveSpotDiscoveryFeedback(spot, {
      player: { x: spot.x - 1, north: spot.north - 1 },
      yaw: 0,
    });
    assert.equal(discovery.effect, spot.event, `Discovery for ${spot.id} must use authored event`);
    assertValidAudioCue(discovery.audio, `spot discovery ${spot.id}`);

    if (spot.sit || spot.kind === 'meeting') continue;

    const locEn = localizeSpot(spot, 'en');
    const locKo = localizeSpot(spot, 'ko');
    const feedback = resolveSpotInteractionFeedback(spot, {
      locSpot: locEn,
      transit: district.transit,
      counters: { gymReps: 0, candlesLit: 0, marketSamples: 0 },
      player: { x: spot.x - 1, north: spot.north - 1 },
      yaw: 0,
    });

    assertValidAudioCue(feedback.audio, `spot interaction ${spot.id}`);
    if (spot.kind !== 'fitness') {
      assert.equal(
        feedback.effect,
        spot.event,
        `Spot ${spot.id} interaction must use authored effect "${spot.event}"`,
      );
    }

    if (feedback.toast.titleKey) {
      assert.ok(MESSAGES.en[feedback.toast.titleKey], `Missing EN key ${feedback.toast.titleKey}`);
      assert.ok(MESSAGES.ko[feedback.toast.titleKey], `Missing KO key ${feedback.toast.titleKey}`);
    }
    if (feedback.toast.detailKey) {
      assert.ok(
        MESSAGES.en[feedback.toast.detailKey],
        `Missing EN key ${feedback.toast.detailKey}`,
      );
      assert.ok(
        MESSAGES.ko[feedback.toast.detailKey],
        `Missing KO key ${feedback.toast.detailKey}`,
      );
    }

    const enToast = resolveLocalizedToast(feedback.toast, 'en');
    assert.ok(enToast.title.trim().length > 0, `Empty EN toast title for ${spot.id}`);
    assert.ok(enToast.detail.trim().length > 0, `Empty EN toast detail for ${spot.id}`);
    assert.ok(!HANGUL.test(enToast.title), `Hangul leaked into EN title for ${spot.id}`);
    assert.ok(!HANGUL.test(enToast.detail), `Hangul leaked into EN detail for ${spot.id}`);

    const koFeedback = resolveSpotInteractionFeedback(spot, {
      locSpot: locKo,
      transit: district.transit,
      counters: { gymReps: 0, candlesLit: 0, marketSamples: 0 },
      player: { x: spot.x - 1, north: spot.north - 1 },
      yaw: 0,
    });
    const koToast = resolveLocalizedToast(koFeedback.toast, 'ko');
    assert.ok(koToast.title.trim().length > 0, `Empty KO toast title for ${spot.id}`);
    assert.ok(koToast.detail.trim().length > 0, `Empty KO toast detail for ${spot.id}`);
    assert.ok(HANGUL.test(koToast.detail), `Expected Korean toast detail for ${spot.id}`);
  }
});

test('shops trigger authored visual effects with shop-specific non-concert copy', () => {
  const expected = {
    'guitar-bazaar': 'guitar_serenade',
    'lantern-street-atelier': 'confetti_swirl',
    'lantern-street-florist': 'petal_whirl',
  };
  const shops = district.spots.filter((s) => s.kind === 'shop');
  assert.equal(shops.length, worldCounts.shopSpots);

  for (const shop of shops) {
    const feedback = resolveSpotInteractionFeedback(shop, {
      locSpot: localizeSpot(shop, 'en'),
      transit: district.transit,
    });
    assert.equal(feedback.effect, expected[shop.id] ?? shop.event);
    assert.notEqual(feedback.toast.detailKey, 'toast.concertDetail');

    const en = resolveLocalizedToast(feedback.toast, 'en');
    const ko = resolveLocalizedToast(feedback.toast, 'ko');
    assert.ok(
      !/mariachi/i.test(en.detail),
      `Shop ${shop.id} EN detail should not mention mariachi: ${en.detail}`,
    );
    assert.ok(
      !ko.detail.includes('마리아치'),
      `Shop ${shop.id} KO detail should not mention 마리아치: ${ko.detail}`,
    );
  }
});

test('summit and beacon shrines trigger authored effects without forcing shrine_lanterns, shrineDetail, or candle increments', () => {
  const summitIds = new Set([
    'starlight-summit',
    'spot-west-hills-summit-terrace',
    'spot-east-hills-summit-terrace',
    'crown-tower-gallery',
  ]);
  const shrines = district.spots.filter((s) => s.kind === 'shrine');
  assert.equal(shrines.length, worldCounts.shrineSpots);

  let candleCount = 0;
  let summitCount = 0;
  for (const shrine of shrines) {
    const feedback = resolveSpotInteractionFeedback(shrine, {
      locSpot: localizeSpot(shrine, 'en'),
      transit: district.transit,
      counters: { candlesLit: 2 },
    });
    assert.equal(feedback.effect, shrine.event);

    if (summitIds.has(shrine.id)) {
      summitCount += 1;
      assert.equal(isCandleShrine(shrine), false);
      assert.notEqual(feedback.effect, 'shrine_lanterns');
      assert.notEqual(feedback.toast.detailKey, 'toast.shrineDetail');
      assert.equal(feedback.counters.candlesLit, 2, `${shrine.id} must not increment candlesLit`);
    } else {
      candleCount += 1;
      assert.equal(isCandleShrine(shrine), true);
      assert.equal(feedback.effect, 'shrine_lanterns');
      assert.equal(feedback.toast.detailKey, 'toast.shrineDetail');
      assert.equal(feedback.counters.candlesLit, 3, `${shrine.id} must increment candlesLit`);
      assert.equal(feedback.refreshInteractions, true);
    }
  }
  assert.equal(summitCount, summitIds.size);
  assert.equal(candleCount, shrines.length - summitCount);
});

test('cable-car terminals show localized cable-car boarding copy while trolley stations keep trolley copy', () => {
  const cableCarIds = new Set([
    'station-crown-hub',
    'station-mirador-estrellas',
    'station-sala-mirador',
  ]);
  const trolleyIds = new Set([
    'grand-central-station',
    'station-mirador-este',
    'station-panteon-norte',
    'station-mirador-velas',
    'station-acantilado-noroeste',
    'station-mirador-oeste',
    'station-mercado-oeste',
    'station-terrazas-oeste',
    'station-puerta-sur',
    'station-ciudad-baja',
  ]);

  const stations = district.spots.filter((s) => s.kind === 'station');
  assert.equal(stations.length, worldCounts.stationSpots);

  for (const station of stations) {
    const mode = resolveStationMode(station, district.transit);
    const feedback = resolveSpotInteractionFeedback(station, {
      locSpot: localizeSpot(station, 'en'),
      transit: district.transit,
    });
    assert.equal(feedback.effect, 'station_bell');
    assert.equal(feedback.audio.type, 'bell');

    const en = resolveLocalizedToast(feedback.toast, 'en');
    const ko = resolveLocalizedToast(feedback.toast, 'ko');

    if (cableCarIds.has(station.id)) {
      assert.equal(mode, 'cablecar', `${station.id} must resolve as cablecar`);
      assert.equal(feedback.toast.detailKey, 'toast.cableCarStationDetail');
      assert.match(en.detail, /cable car/i);
      assert.ok(!/trolley/i.test(en.detail));
      assert.ok(ko.detail.includes('케이블카'));
      assert.ok(!ko.detail.includes('트램'));
    } else {
      assert.ok(trolleyIds.has(station.id), `Unexpected station id: ${station.id}`);
      assert.equal(mode, 'trolley', `${station.id} must resolve as trolley`);
      assert.equal(feedback.toast.detailKey, 'toast.stationDetail');
      assert.match(en.detail, /trolley/i);
      assert.ok(ko.detail.includes('트램'));
    }
  }
});

test('fitness reps play audio on every rep and trigger fireworks only on 3-rep milestones; supermarket increments counter', () => {
  const gym = district.spots.find((s) => s.id === 'plaza-fit-gym');
  assert.ok(gym);

  let counters = { gymReps: 0, candlesLit: 0, marketSamples: 0 };
  for (let rep = 1; rep <= 3; rep += 1) {
    const fb = resolveSpotInteractionFeedback(gym, {
      locSpot: localizeSpot(gym, 'en'),
      transit: district.transit,
      counters,
    });
    counters = fb.counters;
    assert.equal(counters.gymReps, rep);
    assertValidAudioCue(fb.audio, `fitness rep ${rep}`);
    assert.equal(fb.refreshInteractions, true);
    if (rep === 3) {
      assert.equal(fb.effect, 'concert_finale');
      assert.equal(fb.toast.detailKey, 'toast.fitnessMilestone');
    } else {
      assert.equal(fb.effect, null);
      assert.equal(fb.toast.detailKey, 'toast.fitnessContinue');
    }
  }

  const market = district.spots.find((s) => s.id === 'supermarket-west');
  assert.ok(market);
  const marketFb = resolveSpotInteractionFeedback(market, {
    locSpot: localizeSpot(market, 'en'),
    transit: district.transit,
    counters,
  });
  assert.equal(marketFb.effect, 'supermarket_chime');
  assert.equal(marketFb.counters.marketSamples, 1);
  assert.equal(marketFb.toast.detailKey, 'toast.marketDetail');
  assert.equal(marketFb.refreshInteractions, true);
  assertValidAudioCue(marketFb.audio, 'supermarket interaction');
});

test('playFeedbackAudio dispatches all cue types and respects sfxVolume mute gating in createCocoAudio', () => {
  const calls = [];
  const mockAudio = {
    playNotes: (...args) => calls.push(['notes', args]),
    playBell: () => calls.push(['bell']),
    playAlebrijeSwoop: (pan) => calls.push(['alebrije_swoop', pan]),
    playNpcTalkChime: (kind, pan) => calls.push(['npc_chime', kind, pan]),
  };

  assert.equal(playFeedbackAudio(mockAudio, resolveEffectAudio('concert_finale')), true);
  assert.equal(playFeedbackAudio(mockAudio, resolveEffectAudio('station_bell')), true);
  assert.equal(
    playFeedbackAudio(mockAudio, resolveEffectAudio('alebrije_swoop', { pan: 0.5 })),
    true,
  );
  assert.equal(playFeedbackAudio(mockAudio, resolveEffectAudio('workout')), true);
  assert.equal(playFeedbackAudio(mockAudio, null), false);

  assert.deepEqual(
    calls.map((c) => c[0]),
    ['notes', 'bell', 'alebrije_swoop', 'npc_chime'],
  );
  assert.equal(calls[2][1], 0.5);
  assert.equal(calls[3][1], 'coach');

  // Verify spatial pan calculation is bounded and finite
  const rightPan = computeSpatialPan({ x: 10, north: 0 }, { x: 0, north: 0 }, 0);
  const leftPan = computeSpatialPan({ x: -10, north: 0 }, { x: 0, north: 0 }, 0);
  assert.ok(rightPan > 0 && rightPan <= 0.75);
  assert.ok(leftPan < 0 && leftPan >= -0.75);
  assert.equal(computeSpatialPan(null, null, Number.NaN), 0);

  // Verify createCocoAudio respects sfxVolume = 0 without creating AudioContext or throwing
  let contextCreated = false;
  const origAudioContext = globalThis.AudioContext;
  const origWebkitAudioContext = globalThis.webkitAudioContext;
  globalThis.AudioContext = class {
    constructor() {
      contextCreated = true;
    }
  };
  globalThis.webkitAudioContext = undefined;
  try {
    const audio = createCocoAudio();
    audio.setSfxVolume(0);
    for (const effect of SUPPORTED_EFFECTS) {
      playFeedbackAudio(audio, resolveEffectAudio(effect));
    }
    assert.equal(
      contextCreated,
      false,
      'Muted sfxVolume (0) must not create or trigger audio playback',
    );
  } finally {
    globalThis.AudioContext = origAudioContext;
    globalThis.webkitAudioContext = origWebkitAudioContext;
  }
});

test('hud-session.js delegates street discovery, spot discovery, and spot interactions to spot-feedback.js', () => {
  const hudSrc = fs.readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  assert.ok(hudSrc.includes("import('./spot-feedback.js')"));
  assert.ok(hudSrc.includes('resolveStreetEventFeedback('));
  assert.ok(hudSrc.includes('resolveSpotDiscoveryFeedback('));
  assert.ok(hudSrc.includes('resolveSpotInteractionFeedback('));
  assert.ok(hudSrc.includes('isCandleShrine(spot)'));
});

test('alebrije_swoop cues forward optional archetype through resolveEffectAudio, resolveStreetEventFeedback, and playFeedbackAudio', () => {
  const swoopCalls = [];
  const mockAudio = {
    playAlebrijeSwoop: (pan, archetype) => swoopCalls.push({ pan, archetype }),
  };

  const cue = resolveEffectAudio('alebrije_swoop', { pan: -0.35, archetype: 'eagle' });
  assert.equal(cue.type, 'alebrije_swoop');
  assert.equal(cue.pan, -0.35);
  assert.equal(cue.archetype, 'eagle');
  assert.equal(playFeedbackAudio(mockAudio, cue), true);
  assert.deepEqual(swoopCalls[0], { pan: -0.35, archetype: 'eagle' });

  const swoopEvent = district.events.find((e) => e.effect === 'alebrije_swoop');
  assert.ok(swoopEvent);
  const fb = resolveStreetEventFeedback(swoopEvent, {
    firstTime: false,
    player: { x: swoopEvent.x - 2, north: swoopEvent.north },
    yaw: 0,
    archetype: 'falcon',
  });
  assert.equal(fb.extraAudio?.type, 'alebrije_swoop');
  assert.equal(fb.extraAudio?.archetype, 'falcon');
  playFeedbackAudio(mockAudio, fb.extraAudio);
  assert.equal(swoopCalls[1].archetype, 'falcon');
});
