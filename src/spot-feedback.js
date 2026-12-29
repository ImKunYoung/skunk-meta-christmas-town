/**
 * Pure, deterministic feedback dispatcher for landmark interactions,
 * landmark discoveries, and street events.
 *
 * Keeps visual effect selection, localized toast copy resolution, transit mode
 * detection, and audio cue mapping decoupled from DOM/WebGL so every spot and
 * street event in shared/district.json can be verified directly in Node.
 */

export const SUPPORTED_CELEBRATE_EFFECTS = Object.freeze([
  'alebrije_swoop',
  'concert_finale',
  'confetti_swirl',
  'crystal_shimmer',
  'firework_festive',
  'firework_warm',
  'guitar_serenade',
  'lanterns',
  'meeting_slide',
  'petal_whirl',
  'shrine_lanterns',
  'station_bell',
  'supermarket_chime',
  'tunnel_glow',
  'workout',
]);

const DEFAULT_NOTES_CUE = Object.freeze({
  type: 'notes',
  notes: Object.freeze([293.66, 369.99, 440.0, 587.33]),
  wave: 'celesta',
  step: 0.068,
  dur: 0.85,
});

export const EFFECT_AUDIO_CUES = Object.freeze({
  station_bell: Object.freeze({ type: 'bell' }),
  alebrije_swoop: Object.freeze({ type: 'alebrije_swoop', pan: 0 }),
  concert_finale: Object.freeze({
    type: 'notes',
    notes: Object.freeze([293.66, 369.99, 440.0, 587.33, 739.99]),
    wave: 'celesta',
    step: 0.068,
    dur: 0.85,
  }),
  shrine_lanterns: Object.freeze({
    type: 'notes',
    notes: Object.freeze([261.63, 329.63, 392.0, 523.25]),
    wave: 'celesta',
    step: 0.068,
    dur: 0.85,
  }),
  crystal_shimmer: Object.freeze({
    type: 'notes',
    notes: Object.freeze([392.0, 493.88, 587.33, 783.99]),
    wave: 'sine',
    step: 0.08,
    dur: 1.1,
  }),
  supermarket_chime: Object.freeze({
    type: 'notes',
    notes: Object.freeze([523.25, 659.25, 783.99, 1046.5]),
    wave: 'sine',
    step: 0.05,
    dur: 0.5,
  }),
  guitar_serenade: Object.freeze({
    type: 'notes',
    notes: Object.freeze([293.66, 369.99, 440.0, 587.33]),
    wave: 'guitar',
    step: 0.065,
    dur: 0.85,
  }),
  lanterns: Object.freeze({
    type: 'notes',
    notes: Object.freeze([329.63, 392.0, 493.88, 659.25]),
    wave: 'celesta',
    step: 0.075,
    dur: 0.95,
  }),
  firework_warm: Object.freeze({
    type: 'notes',
    notes: Object.freeze([293.66, 369.99, 440.0, 587.33]),
    wave: 'celesta',
    step: 0.065,
    dur: 0.85,
  }),
  firework_festive: Object.freeze({
    type: 'notes',
    notes: Object.freeze([329.63, 415.3, 493.88, 659.25, 830.61]),
    wave: 'celesta',
    step: 0.06,
    dur: 0.9,
  }),
  petal_whirl: Object.freeze({
    type: 'notes',
    notes: Object.freeze([392.0, 493.88, 587.33, 739.99]),
    wave: 'celesta',
    step: 0.055,
    dur: 0.78,
  }),
  confetti_swirl: Object.freeze({
    type: 'notes',
    notes: Object.freeze([349.23, 440.0, 523.25, 698.46]),
    wave: 'celesta',
    step: 0.055,
    dur: 0.72,
  }),
  tunnel_glow: Object.freeze({
    type: 'notes',
    notes: Object.freeze([261.63, 329.63, 392.0, 493.88]),
    wave: 'sine',
    step: 0.09,
    dur: 1.05,
  }),
  meeting_slide: Object.freeze({
    type: 'notes',
    notes: Object.freeze([440.0, 554.37, 659.25]),
    wave: 'celesta',
    step: 0.06,
    dur: 0.65,
  }),
  workout: Object.freeze({
    type: 'npc_chime',
    soundKind: 'coach',
    pan: 0,
  }),
});

const SHOP_DETAIL_KEYS = Object.freeze({
  guitar_serenade: 'toast.shopGuitarDetail',
  confetti_swirl: 'toast.shopCraftDetail',
  petal_whirl: 'toast.shopFloristDetail',
});

const SUMMIT_SHRINE_DETAIL_KEYS = Object.freeze({
  alebrije_swoop: 'toast.summitAlebrijeDetail',
  concert_finale: 'toast.summitFireworksDetail',
  firework_festive: 'toast.summitFireworksDetail',
  firework_warm: 'toast.summitFireworksDetail',
  lanterns: 'toast.summitBeaconDetail',
});

const STATION_PLATFORM_MAX_DIST = 15;
const STATION_PLATFORM_MAX_FLOOR_DIFF = 4;

/**
 * Computes stereo pan [-0.75, 0.75] for a world target relative to player pose.
 */
export function computeSpatialPan(target, player, yaw = 0) {
  if (
    !target ||
    !player ||
    !Number.isFinite(target.x) ||
    !Number.isFinite(target.north) ||
    !Number.isFinite(player.x) ||
    !Number.isFinite(player.north) ||
    !Number.isFinite(yaw)
  ) {
    return 0;
  }
  const dx = target.x - player.x;
  const dn = target.north - player.north;
  const horiz = Math.hypot(dx, dn);
  if (horiz <= 0.01) return 0;
  const rightX = Math.cos(yaw);
  const rightN = -Math.sin(yaw);
  return ((dx * rightX + dn * rightN) / horiz) * 0.75;
}

/**
 * Returns true only for candle-lighting shrines (as opposed to summit/beacon shrines).
 */
export function isCandleShrine(spot) {
  return spot?.kind === 'shrine' && spot?.event === 'shrine_lanterns';
}

/**
 * Classifies a station spot as 'cablecar' or 'trolley' using transit platform metadata.
 */
export function resolveStationMode(spot, transit) {
  if (!spot || !transit) return 'trolley';
  const sx = Number(spot.x);
  const sn = Number(spot.north);
  const sf = Number(spot.floor);
  if (!Number.isFinite(sx) || !Number.isFinite(sn) || !Number.isFinite(sf)) {
    return 'trolley';
  }

  let bestMode = 'trolley';
  let bestDist = Infinity;

  const consider = (mode, platform) => {
    if (!Array.isArray(platform) || platform.length < 3) return;
    const [px, pn, pf] = platform;
    if (Math.abs(sf - pf) > STATION_PLATFORM_MAX_FLOOR_DIFF) return;
    const d = Math.hypot(sx - px, sn - pn);
    if (d <= STATION_PLATFORM_MAX_DIST && d < bestDist) {
      bestDist = d;
      bestMode = mode;
    }
  };

  for (const st of transit.trolley?.stations ?? []) {
    consider('trolley', st?.platform);
  }
  for (const line of transit.cablecars ?? []) {
    consider('cablecar', line?.start?.platform);
    consider('cablecar', line?.end?.platform);
  }

  return bestMode;
}

/**
 * Maps a celebration effect (and optional explicit notes) to a playable audio cue descriptor.
 */
export function resolveEffectAudio(effect, { notes = null, pan = 0, archetype = null } = {}) {
  if (Array.isArray(notes) && notes.length > 0) {
    return {
      type: 'notes',
      notes: [...notes],
      wave: DEFAULT_NOTES_CUE.wave,
      step: DEFAULT_NOTES_CUE.step,
      dur: DEFAULT_NOTES_CUE.dur,
    };
  }

  const base = EFFECT_AUDIO_CUES[effect] ?? DEFAULT_NOTES_CUE;
  if (base.type === 'alebrije_swoop') {
    return {
      type: 'alebrije_swoop',
      pan: Number.isFinite(pan) ? pan : 0,
      archetype: typeof archetype === 'string' && archetype ? archetype : null,
    };
  }
  if (base.type === 'npc_chime') {
    return {
      type: 'npc_chime',
      soundKind: base.soundKind,
      pan: Number.isFinite(pan) ? pan : 0,
    };
  }
  if (base.type === 'bell') {
    return { type: 'bell' };
  }
  return {
    type: 'notes',
    notes: [...base.notes],
    wave: base.wave,
    step: base.step,
    dur: base.dur,
  };
}

const STREET_EVENT_EFFECT_CUE_EFFECTS = new Set(['station_bell', 'alebrije_swoop']);

/**
 * Resolves visual effect and audio cue for a street event.
 * First visits play the authored notes cue when present, plus the decoupled
 * bell/swoop effect cue (`extraAudio`). Re-visits after cooldown replay only
 * the bell/swoop effect cue (`audio` stays null) so other effects remain
 * visual-only.
 */
export function resolveStreetEventFeedback(
  ev,
  { firstTime = true, player = null, yaw = 0, archetype = null } = {},
) {
  const effect = ev?.effect ?? 'lanterns';
  const pan = computeSpatialPan(ev, player, yaw);
  const effectAudio = STREET_EVENT_EFFECT_CUE_EFFECTS.has(effect)
    ? resolveEffectAudio(effect, { pan, archetype })
    : null;
  if (!firstTime) {
    return { effect, audio: null, extraAudio: effectAudio };
  }
  const baseAudio = resolveEffectAudio(effect, { notes: ev?.notes, pan, archetype });
  const extraAudio = effectAudio && !(baseAudio?.type === effectAudio.type) ? effectAudio : null;
  return {
    effect,
    audio: baseAudio,
    extraAudio,
  };
}

/**
 * Resolves visual effect and audio cue for first-time landmark spot discovery.
 */
export function resolveSpotDiscoveryFeedback(
  spot,
  { player = null, yaw = 0, archetype = null } = {},
) {
  const effect = spot?.event ?? 'lanterns';
  const pan = computeSpatialPan(spot, player, yaw);
  return {
    effect,
    audio: resolveEffectAudio(effect, { pan, archetype }),
  };
}

/**
 * Resolves visual effect, audio cue, toast descriptor, and counter updates
 * for a non-sit, non-meeting landmark spot interaction.
 */
export function resolveSpotInteractionFeedback(
  spot,
  { locSpot = null, transit = null, counters = {}, player = null, yaw = 0, archetype = null } = {},
) {
  const name = locSpot?.name ?? spot?.name ?? '';
  const subtitle = locSpot?.subtitle ?? spot?.subtitle ?? '';
  const nextCounters = {
    gymReps: counters.gymReps ?? 0,
    candlesLit: counters.candlesLit ?? 0,
    marketSamples: counters.marketSamples ?? 0,
  };
  const pan = computeSpatialPan(spot, player, yaw);
  const authoredEffect = spot?.event ?? 'lanterns';

  if (spot?.kind === 'supermarket') {
    nextCounters.marketSamples += 1;
    return {
      effect: authoredEffect,
      audio: resolveEffectAudio(authoredEffect, { pan }),
      toast: {
        title: name,
        detailKey: 'toast.marketDetail',
        detailParams: { count: nextCounters.marketSamples },
      },
      counters: nextCounters,
      refreshInteractions: true,
    };
  }

  if (spot?.kind === 'fitness') {
    nextCounters.gymReps += 1;
    const milestone = nextCounters.gymReps % 3 === 0;
    return {
      effect: milestone ? 'concert_finale' : null,
      audio: resolveEffectAudio(milestone ? 'concert_finale' : authoredEffect, { pan }),
      toast: {
        titleKey: 'toast.fitnessTitle',
        titleParams: { count: nextCounters.gymReps },
        detailKey: milestone ? 'toast.fitnessMilestone' : 'toast.fitnessContinue',
      },
      counters: nextCounters,
      refreshInteractions: true,
    };
  }

  if (spot?.kind === 'shop') {
    return {
      effect: authoredEffect,
      audio: resolveEffectAudio(authoredEffect, { pan }),
      toast: {
        title: name,
        detailKey: SHOP_DETAIL_KEYS[authoredEffect] ?? 'toast.shopDetail',
      },
      counters: nextCounters,
      refreshInteractions: false,
    };
  }

  if (spot?.kind === 'concert') {
    return {
      effect: authoredEffect,
      audio: resolveEffectAudio(authoredEffect, { pan }),
      toast: {
        title: name,
        detailKey: 'toast.concertDetail',
      },
      counters: nextCounters,
      refreshInteractions: false,
    };
  }

  if (spot?.kind === 'shrine') {
    if (isCandleShrine(spot)) {
      nextCounters.candlesLit += 1;
      return {
        effect: authoredEffect,
        audio: resolveEffectAudio(authoredEffect, { pan }),
        toast: {
          title: name,
          detailKey: 'toast.shrineDetail',
          detailParams: { count: nextCounters.candlesLit },
        },
        counters: nextCounters,
        refreshInteractions: true,
      };
    }
    return {
      effect: authoredEffect,
      audio: resolveEffectAudio(authoredEffect, { pan, archetype }),
      toast: {
        title: name,
        detailKey: SUMMIT_SHRINE_DETAIL_KEYS[authoredEffect] ?? 'toast.summitBeaconDetail',
      },
      counters: nextCounters,
      refreshInteractions: false,
    };
  }

  if (spot?.kind === 'cave') {
    return {
      effect: authoredEffect,
      audio: resolveEffectAudio(authoredEffect, { pan }),
      toast: {
        title: name,
        detailKey: 'toast.caveDetail',
      },
      counters: nextCounters,
      refreshInteractions: false,
    };
  }

  if (spot?.kind === 'station') {
    const mode = resolveStationMode(spot, transit);
    return {
      effect: authoredEffect,
      audio: resolveEffectAudio(authoredEffect, { pan }),
      toast: {
        title: name,
        detailKey: mode === 'cablecar' ? 'toast.cableCarStationDetail' : 'toast.stationDetail',
      },
      stationMode: mode,
      counters: nextCounters,
      refreshInteractions: false,
    };
  }

  return {
    effect: authoredEffect,
    audio: resolveEffectAudio(authoredEffect, { pan }),
    toast: {
      title: name,
      detail: subtitle,
    },
    counters: nextCounters,
    refreshInteractions: false,
  };
}

/**
 * Plays a resolved audio cue through a CocoAudio-compatible interface.
 * Respects sfxVolume/mute gating enforced by src/audio.js primitives.
 */
export function playFeedbackAudio(audio, cue) {
  if (!audio || !cue) return false;
  switch (cue.type) {
    case 'notes':
      audio.playNotes?.(cue.notes, cue.wave, cue.step, cue.dur);
      return true;
    case 'bell':
      audio.playBell?.();
      return true;
    case 'alebrije_swoop':
      audio.playAlebrijeSwoop?.(cue.pan ?? 0, cue.archetype ?? null);
      return true;
    case 'npc_chime':
      audio.playNpcTalkChime?.(cue.soundKind, cue.pan ?? 0);
      return true;
    default:
      return false;
  }
}
