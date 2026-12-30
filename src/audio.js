import {
  events as eventDefs,
  overlays as overlayDefs,
  regionAt,
  speakers as speakerDefs,
  spots as spotDefs,
} from '../shared/navigation.js';
import { isEnclosedLocation, isGothicHallRegion } from '../shared/navigation-shared.js';
import { safeDisconnect } from './audio-node.js';
import { applyAudioOutputDevice, supportsAudioOutputSelection } from './audio-output.js';

/**
 * Coco · Land of the Dead Spatial Theme-Park Audio Engine
 * -------------------------------------------------------
 * 1. Invisible Spatial Park Speakers (36 emitters across the 4x city, zero visible meshes):
 *    8 original Pixar *Coco*-inspired amusement-park compositions that cross-fade smoothly
 *    and pan in stereo as you walk near hidden speakers in each district.
 * 2. Proximity NPC Instrument & Character Audio:
 *    Walk near guitarists, violinists, trumpeters, accordionists, maracas dancers, singers,
 *    baristas, trolley conductors, crystal explorers, or market clerks to hear spatially
 *    panned, distance-attenuated sounds matching each NPC!
 * 3. Soft Surface-Aware Player Footsteps:
 *    Gentle, unobtrusive footsteps scaled to walk/run cadence and surface material
 *    (marigold petals, cobblestone, wood interiors, marble concourse, cenote cave).
 */

// MIDI note number -> Hz
const midi = (n) => 440 * 2 ** ((n - 69) / 12);

export const VOICE_DUCK_GAIN = 0.22;
export const VOICE_DUCK_ATTACK_SEC = 0.08;
export const VOICE_DUCK_RELEASE_SEC = 0.35;
export const ENSEMBLE_DUCK_MIN_GAIN = 0.3;
export const ENSEMBLE_DUCK_ATTACK_SEC = 0.22;
export const ENSEMBLE_DUCK_RELEASE_SEC = 0.55;

// ============================================================================
// 8 COCO-INSPIRED THEME-PARK MUSICAL COMPOSITIONS
// Each uses 16-step patterns (4 bars of 4 or 3/4 waltz bars of 3 -> 12/16 steps)
// with bass, nylon guitar chords, melody (trumpet/celesta/accordion/marimba),
// sparkle chimes, and soft festive rhythm!
// ============================================================================
const THEMES = {
  // 1. Marigold Bridge & Arrival Gate: Nostalgic *Remember Me* warmth + Disney Park overture waltz (3/4, D Major)
  bridge_overture: {
    bpm: 112,
    meter: 3, // 3/4 waltz (24 eighth-note steps = 4 bars)
    steps: 24,
    leadVoice: 'celesta',
    padVoice: 'accordion',
    bass: [50, 0, 0, 57, 0, 0, 54, 0, 0, 57, 0, 0, 55, 0, 0, 59, 0, 0, 57, 0, 0, 52, 0, 0],
    chords: [
      [62, 66, 69],
      null,
      [66, 69, 74],
      null,
      [62, 66, 69],
      null,
      [61, 66, 69],
      null,
      [66, 69, 73],
      null,
      [61, 66, 69],
      null,
      [62, 67, 71],
      null,
      [67, 71, 74],
      null,
      [62, 67, 71],
      null,
      [61, 64, 69],
      null,
      [64, 69, 73],
      null,
      [61, 67, 69],
      null,
    ],
    melody: [74, 0, 78, 81, 0, 78, 76, 0, 73, 74, 0, 0, 79, 0, 78, 76, 0, 74, 73, 0, 76, 74, 0, 0],
    sparkle: [86, 0, 0, 90, 0, 0, 85, 0, 0, 88, 0, 0, 91, 0, 0, 86, 0, 0, 85, 0, 88, 86, 0, 0],
    shaker: [0, 0, 1, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 0, 1, 0, 1, 0],
  },

  // 2. Plaza of Memories & Lantern Street: Joyful Coco Mariachi Fiesta Theme-Park Waltz (G Major)
  plaza_fiesta: {
    bpm: 132,
    meter: 3,
    steps: 24,
    leadVoice: 'trumpet',
    padVoice: 'accordion',
    bass: [43, 0, 0, 50, 0, 0, 50, 0, 0, 45, 0, 0, 48, 0, 0, 52, 0, 0, 50, 0, 0, 43, 0, 0],
    chords: [
      [59, 62, 67],
      null,
      [62, 67, 71],
      null,
      [59, 62, 67],
      null,
      [60, 62, 66],
      null,
      [62, 66, 69],
      null,
      [60, 62, 66],
      null,
      [60, 64, 67],
      null,
      [64, 67, 72],
      null,
      [60, 64, 67],
      null,
      [62, 66, 69],
      null,
      [60, 66, 69],
      null,
      [59, 62, 67],
      null,
    ],
    melody: [
      71, 74, 79, 0, 78, 79, 81, 0, 78, 74, 0, 0, 76, 79, 84, 0, 83, 79, 78, 81, 79, 0, 74, 0,
    ],
    sparkle: [83, 0, 86, 0, 91, 0, 86, 0, 90, 0, 86, 0, 84, 0, 88, 0, 91, 0, 90, 0, 86, 0, 83, 0],
    shaker: [1, 0, 1, 0, 1, 1, 1, 0, 1, 0, 1, 1, 1, 0, 1, 0, 1, 1, 1, 0, 1, 0, 1, 1],
  },

  // 3. All Cafés & Chocolaterías: Warm Mexican Acoustic Guitar & Marimba Bolero (F Major, cozy & relaxing!)
  cafe_bolero: {
    bpm: 92,
    meter: 4,
    steps: 16,
    leadVoice: 'marimba',
    padVoice: null,
    bass: [53, 0, 0, 48, 50, 0, 0, 45, 55, 0, 0, 50, 48, 0, 52, 0],
    chords: [
      [65, 69, 72],
      null,
      [69, 72, 77],
      [65, 69, 72],
      [62, 65, 69],
      null,
      [65, 69, 74],
      [62, 65, 69],
      [62, 67, 70],
      null,
      [67, 70, 74],
      [62, 67, 70],
      [60, 64, 67],
      null,
      [64, 67, 70],
      [60, 64, 67],
    ],
    melody: [77, 0, 76, 74, 72, 0, 69, 0, 74, 0, 76, 77, 79, 0, 76, 0],
    sparkle: [81, 0, 0, 0, 86, 0, 0, 0, 82, 0, 0, 0, 84, 0, 88, 0],
    shaker: [0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1],
  },

  // 4. Grand Central Station & Trolley Hubs: Vintage Amusement-Park Main Street Promenade March (C Major)
  station_promenade: {
    bpm: 122,
    meter: 4,
    steps: 16,
    leadVoice: 'accordion',
    padVoice: 'celesta',
    bass: [48, 0, 55, 0, 50, 0, 55, 0, 45, 0, 52, 0, 53, 0, 55, 0],
    chords: [
      null,
      [60, 64, 67],
      null,
      [60, 64, 67],
      null,
      [59, 62, 67],
      null,
      [59, 65, 67],
      null,
      [60, 64, 69],
      null,
      [60, 64, 69],
      null,
      [60, 65, 69],
      null,
      [59, 62, 67],
    ],
    melody: [72, 76, 79, 0, 77, 76, 74, 0, 76, 72, 69, 72, 74, 76, 79, 0],
    sparkle: [84, 0, 88, 0, 91, 0, 86, 0, 88, 0, 84, 0, 89, 0, 91, 0],
    shaker: [1, 0, 1, 0, 1, 0, 1, 1, 1, 0, 1, 0, 1, 0, 1, 1],
  },

  // 5. Lantern Quarter, Crown Overlook & Sky Terraces: Magical Floating Theme-Park Carousel Waltz (A Major)
  sky_carousel: {
    bpm: 120,
    meter: 3,
    steps: 24,
    leadVoice: 'celesta',
    padVoice: 'accordion',
    bass: [45, 0, 0, 52, 0, 0, 52, 0, 0, 47, 0, 0, 54, 0, 0, 49, 0, 0, 50, 0, 0, 52, 0, 0],
    chords: [
      [61, 64, 69],
      null,
      [64, 69, 73],
      null,
      [61, 64, 69],
      null,
      [59, 64, 68],
      null,
      [64, 68, 71],
      null,
      [59, 64, 68],
      null,
      [61, 66, 69],
      null,
      [66, 69, 73],
      null,
      [61, 66, 69],
      null,
      [62, 66, 69],
      null,
      [64, 68, 71],
      null,
      [62, 68, 71],
      null,
    ],
    melody: [76, 0, 81, 80, 0, 76, 73, 0, 76, 71, 0, 0, 78, 0, 81, 80, 0, 78, 76, 0, 74, 73, 0, 0],
    sparkle: [88, 0, 93, 0, 88, 0, 83, 0, 88, 0, 92, 0, 90, 0, 93, 0, 88, 0, 86, 0, 88, 0, 93, 0],
    shaker: [0, 0, 1, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 0, 1, 0, 1, 0],
  },

  // 6. Gran Panteón de las Velas & Starlight Summit: Heartfelt *Remember Me* Candlelit Serenade (D Major)
  panteon_serenade: {
    bpm: 86,
    meter: 4,
    steps: 16,
    leadVoice: 'trumpet',
    padVoice: 'accordion',
    bass: [50, 0, 0, 0, 47, 0, 0, 0, 55, 0, 0, 0, 45, 0, 52, 0],
    chords: [
      [62, 66, 69],
      [66, 69, 73],
      [69, 73, 74],
      [66, 69, 73],
      [62, 66, 71],
      [66, 71, 74],
      [69, 71, 74],
      [66, 71, 74],
      [62, 67, 71],
      [67, 71, 74],
      [67, 70, 74],
      [62, 67, 70],
      [61, 64, 69],
      [64, 69, 73],
      [67, 69, 73],
      [61, 64, 69],
    ],
    melody: [78, 0, 76, 74, 73, 0, 71, 0, 74, 0, 78, 81, 79, 0, 76, 0],
    sparkle: [86, 0, 0, 90, 85, 0, 0, 83, 86, 0, 0, 91, 88, 0, 85, 0],
    shaker: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },

  // 7. Cenote Crystal Cave, Marigold Tunnel & Alebrije Trail: Shimmering Fantasy Grotto (D Lydian)
  cenote_mystic: {
    bpm: 98,
    meter: 4,
    steps: 16,
    leadVoice: 'celesta',
    padVoice: null,
    bass: [50, 0, 0, 0, 52, 0, 0, 0, 55, 0, 0, 0, 57, 0, 0, 0],
    chords: [
      [62, 66, 69],
      null,
      [66, 69, 73],
      null,
      [64, 68, 71],
      null,
      [68, 71, 76],
      null,
      [62, 66, 71],
      null,
      [66, 71, 74],
      null,
      [64, 69, 73],
      null,
      [69, 73, 76],
      null,
    ],
    melody: [78, 81, 85, 0, 83, 80, 76, 0, 78, 83, 86, 0, 85, 81, 76, 0],
    sparkle: [90, 0, 93, 97, 0, 92, 0, 95, 90, 0, 95, 98, 0, 93, 0, 88],
    shaker: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1],
  },

  // 8. Supermarkets, Guitar Row & Fiesta Concert Plaza: High-Energy *Un Poco Loco* Carnival Ranchera (D Major)
  carnival_mercado: {
    bpm: 144,
    meter: 4,
    steps: 16,
    leadVoice: 'marimba',
    padVoice: 'accordion',
    bass: [50, 0, 57, 0, 45, 0, 52, 0, 55, 0, 50, 0, 57, 0, 50, 0],
    chords: [
      null,
      [62, 66, 69],
      null,
      [62, 66, 69],
      null,
      [61, 64, 69],
      null,
      [61, 67, 69],
      null,
      [62, 67, 71],
      null,
      [62, 67, 71],
      null,
      [61, 64, 69],
      null,
      [62, 66, 69],
    ],
    melody: [74, 78, 81, 78, 76, 73, 69, 73, 79, 78, 74, 71, 76, 78, 74, 0],
    sparkle: [86, 0, 90, 0, 88, 0, 85, 0, 91, 0, 86, 0, 88, 90, 86, 0],
    shaker: [1, 1, 0, 1, 1, 1, 0, 1, 1, 1, 0, 1, 1, 1, 0, 1],
  },

  // 9. Gothic Castle Great Halls & Cathedrals: Solemn Pipe Organ & Ethereal Cathedral Choir (4/4, D Minor)
  gothic_cathedral: {
    bpm: 76,
    meter: 4,
    steps: 32,
    leadVoice: 'organ',
    padVoice: 'choir',
    bass: [
      38, 0, 0, 0, 38, 0, 0, 0, 41, 0, 0, 0, 41, 0, 0, 0, 46, 0, 0, 0, 43, 0, 0, 0, 45, 0, 0, 0, 38,
      0, 0, 0,
    ],
    chords: [
      [50, 57, 62, 65],
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      [53, 57, 60, 65],
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      [58, 62, 65, 70],
      null,
      null,
      null,
      [55, 58, 62, 67],
      null,
      null,
      null,
      [57, 61, 64, 69],
      null,
      null,
      null,
      [50, 57, 62, 65],
      null,
      null,
      null,
    ],
    melody: [
      62, 0, 65, 0, 69, 0, 0, 67, 65, 0, 64, 0, 62, 0, 0, 0, 70, 0, 69, 0, 67, 0, 65, 0, 64, 0, 61,
      0, 62, 0, 0, 0,
    ],
    sparkle: [
      74, 0, 0, 0, 81, 0, 0, 0, 77, 0, 0, 0, 76, 0, 0, 0, 82, 0, 0, 0, 79, 0, 0, 0, 76, 0, 0, 0, 74,
      0, 0, 0,
    ],
    shaker: [
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
      0,
    ],
  },
};

// Consonant musical riffs for proximity NPC musicians (D Major / G Major blend cleanly with park BGM!)
const NPC_RIFFS = {
  guitar: [
    [62, 66, 69, 74, 78, 74, 69, 66],
    [67, 71, 74, 79, 78, 74, 71, 67],
    [61, 64, 69, 73, 76, 73, 69, 64],
  ],
  violin: [
    [74, 76, 78, 81, 79, 78, 76, 74],
    [78, 81, 83, 86, 85, 81, 78, 76],
  ],
  trumpet: [
    [74, 74, 78, 81, 0, 78, 76, 74],
    [79, 0, 78, 76, 74, 0, 81, 78],
  ],
  accordion: [
    [62, 66, 69, 66, 67, 71, 74, 71],
    [64, 69, 73, 69, 62, 66, 69, 66],
  ],
  singer: [
    [74, 76, 78, 0, 81, 78, 74, 0],
    [71, 74, 78, 0, 76, 74, 73, 0],
  ],
};

function createParkReverbImpulse(ctx, duration = 1.65, decay = 2.6) {
  const rate = ctx.sampleRate;
  const length = Math.floor(rate * duration);
  const buffer = ctx.createBuffer(2, length, rate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const env = (1 - t) ** decay;
      const white = Math.random() * 2 - 1;
      lp = lp * 0.72 + white * 0.28; // warm open-air plaza tail
      data[i] = lp * env * 0.42;
    }
  }
  return buffer;
}

export function createCathedralReverbImpulse(ctx, duration = 3.8, decay = 1.85) {
  const rate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(rate * duration));
  const buffer = ctx.createBuffer(2, length, rate);
  // Subtle vaulted stone early reflections (in seconds)
  const earlyTaps = [0.023, 0.041, 0.067, 0.097];
  const earlyGains = [0.24, 0.18, 0.14, 0.1];
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lp = 0;
    let seed = (ch === 0 ? 0x51a7b3d1 : 0x9c3e27f5) >>> 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const env = (1 - t) ** decay;
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const white = (seed / 0xffffffff) * 2 - 1;
      // Progressive stone-vault high-frequency damping across the long tail
      const damp = 0.68 + 0.24 * t;
      lp = lp * damp + white * (1 - damp);
      data[i] = lp * env * 0.56;
    }
    for (let k = 0; k < earlyTaps.length; k++) {
      const tapIdx = Math.floor((earlyTaps[k] + ch * 0.004) * rate);
      if (tapIdx > 0 && tapIdx < length) {
        data[tapIdx] += earlyGains[k] * (ch === 0 ? 1 : -1);
      }
    }
  }
  return buffer;
}

function createNoiseBuffer(ctx, seconds = 1.0) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

function classifySurface(placeName = '') {
  const p = placeName.toLowerCase();
  if (p.includes('marigold bridge') || p.includes('puente de flores')) return 'marigold';
  if (p.includes('cenote') || p.includes('cave')) return 'cave';
  if (p.includes('estación central') || p.includes('mausoleo') || p.includes('palacio'))
    return 'marble';
  if (
    p.includes('café') ||
    p.includes('cafe') ||
    p.includes('chocolatería') ||
    p.includes('panadería') ||
    p.includes('casa') ||
    p.includes('shop') ||
    p.includes('consejo') ||
    p.includes('mirador') ||
    p.includes('supermercado') ||
    p.includes('mercado express') ||
    p.includes('checkpoint') ||
    p.includes('tower')
  )
    return 'wood';
  return 'stone';
}

const FOOTSTEP_SURFACES = {
  marigold: {
    filterType: 'bandpass',
    freq: 2600,
    q: 1.4,
    gainScale: 0.85,
    attackDur: 0.012,
    endDur: 0.095,
  },
  wood: { filterType: 'lowpass', freq: 680, gainScale: 0.72, attackDur: 0.007, endDur: 0.068 },
  marble: {
    filterType: 'bandpass',
    freq: 1850,
    q: 2.0,
    gainScale: 0.82,
    attackDur: 0.005,
    endDur: 0.055,
  },
  cave: {
    filterType: 'bandpass',
    freq: 1150,
    q: 1.3,
    gainScale: 0.78,
    attackDur: 0.008,
    endDur: 0.065,
  },
  stone: {
    filterType: 'bandpass',
    freq: 1280,
    q: 1.3,
    gainScale: 0.78,
    attackDur: 0.008,
    endDur: 0.065,
  },
};

const DEFAULT_SPEAKER_RADIUS = 7.0;
const DEFAULT_SPEAKER_REF_DIST = 1.5;
const DERIVED_SPEAKER_RADIUS = 6.0;
const DERIVED_SPEAKER_REF_DIST = 1.4;
const DERIVED_SPEAKER_VOLUME = 0.85;
export const DERIVED_SPEAKER_MIN_PRESENCE = 0.25;
const SPEAKER_VERTICAL_WEIGHT = 2.0;
export const AMBIENT_BED_GAIN = 0.24;

const SPOT_KIND_THEME = {
  cafe: 'cafe_bolero',
  cave: 'cenote_mystic',
  concert: 'carnival_mercado',
  fitness: 'plaza_fiesta',
  meeting: 'station_promenade',
  rest: 'sky_carousel',
  shop: 'carnival_mercado',
  shrine: 'panteon_serenade',
  station: 'station_promenade',
  supermarket: 'carnival_mercado',
  tunnel: 'cenote_mystic',
};

const OVERLAY_KIND_THEME = {
  'cafe-terrace': 'cafe_bolero',
  'casa-hearth': 'cafe_bolero',
  'lantern-pavilion': 'sky_carousel',
  'plaza-kiosk': 'plaza_fiesta',
  'terrace-bridge': 'bridge_overture',
  'trolley-infill-station': 'station_promenade',
};

const EVENT_EFFECT_THEME = {
  alebrije_swoop: 'sky_carousel',
  concert_finale: 'carnival_mercado',
  confetti_swirl: 'plaza_fiesta',
  crystal_shimmer: 'cenote_mystic',
  firework_festive: 'plaza_fiesta',
  firework_warm: 'bridge_overture',
  guitar_serenade: 'cafe_bolero',
  lanterns: 'sky_carousel',
  petal_whirl: 'bridge_overture',
  shrine_lanterns: 'panteon_serenade',
  station_bell: 'station_promenade',
  tunnel_glow: 'cenote_mystic',
};
export const NPC_AUDIO_MAX_DIST = 4.5;
export const NPC_AUDIO_REF_DIST = 0.8;
const NPC_AUDIO_MAX_DIST_SQ = NPC_AUDIO_MAX_DIST * NPC_AUDIO_MAX_DIST;
export const NPC_ENSEMBLE_AUDIO_MAX_DIST = 20.0;
export const NPC_ENSEMBLE_AUDIO_REF_DIST = 2.0;
const NPC_ENSEMBLE_AUDIO_MAX_DIST_SQ = NPC_ENSEMBLE_AUDIO_MAX_DIST * NPC_ENSEMBLE_AUDIO_MAX_DIST;
export const NPC_ENSEMBLE_MAX_FLOOR_DELTA = 1.5;
export const NPC_ENSEMBLE_BEAT_INTERVAL_SEC = 0.45;
const NPC_SOLO_MAX_SLOTS = 3;
const NPC_ENSEMBLE_MAX_SLOTS = 4;
const NPC_VERTICAL_WEIGHT = 2.0;
const NPC_SCAN_CADENCE_SEC = 0.08;

export const ALEBRIJE_FLYBY_MAX_HORIZ_DIST = 52;
export const ALEBRIJE_FLYBY_MAX_DIST = 74;
const ALEBRIJE_FLYBY_REF_DIST = 18;
export const ALEBRIJE_SCAN_CADENCE_SEC = 0.16;
const ALEBRIJE_FLYBY_COOLDOWN_MIN_SEC = 5.2;
const ALEBRIJE_FLYBY_COOLDOWN_SPAN_SEC = 2.6;

export const DEFAULT_ALEBRIJE_VOICE = Object.freeze({
  voice: 'celesta',
  sweep: Object.freeze([420, 1850, 520, 1.6]),
  notes: Object.freeze([76, 83, 88, 95]),
  step: 0.06,
  dur: 0.68,
  vol: 0.115,
  flybyVol: 0.036,
});

export const ALEBRIJE_VOICE_PALETTES = Object.freeze({
  jaguar: Object.freeze({
    voice: 'marimba',
    sweep: Object.freeze([240, 980, 310, 1.3]),
    notes: Object.freeze([57, 64, 69, 76]),
    step: 0.075,
    dur: 0.68,
    vol: 0.13,
    flybyVol: 0.042,
  }),
  owl: Object.freeze({
    voice: 'singer',
    sweep: Object.freeze([260, 760, 290, 2.2]),
    notes: Object.freeze([62, 67, 74, 79]),
    step: 0.095,
    dur: 0.82,
    vol: 0.12,
    flybyVol: 0.038,
  }),
  hummingbird: Object.freeze({
    voice: 'celesta',
    sweep: Object.freeze([1100, 3400, 1450, 2.8]),
    notes: Object.freeze([84, 88, 91, 96]),
    step: 0.038,
    dur: 0.48,
    vol: 0.105,
    flybyVol: 0.036,
  }),
  serpent: Object.freeze({
    voice: 'violin',
    sweep: Object.freeze([320, 1520, 440, 2.4]),
    notes: Object.freeze([64, 67, 71, 76]),
    step: 0.085,
    dur: 0.86,
    vol: 0.12,
    flybyVol: 0.038,
  }),
  dragonfly: Object.freeze({
    voice: 'celesta',
    sweep: Object.freeze([920, 2950, 1180, 3.1]),
    notes: Object.freeze([78, 83, 87, 92]),
    step: 0.045,
    dur: 0.56,
    vol: 0.105,
    flybyVol: 0.036,
  }),
  moth: Object.freeze({
    voice: 'accordion',
    sweep: Object.freeze([380, 1280, 460, 1.9]),
    notes: Object.freeze([69, 73, 76, 81]),
    step: 0.08,
    dur: 0.78,
    vol: 0.1,
    flybyVol: 0.035,
  }),
  eagle: Object.freeze({
    voice: 'trumpet',
    sweep: Object.freeze([290, 1680, 390, 1.4]),
    notes: Object.freeze([67, 74, 79, 83]),
    step: 0.072,
    dur: 0.74,
    vol: 0.115,
    flybyVol: 0.036,
  }),
  quetzal: Object.freeze({
    voice: 'guitar',
    sweep: Object.freeze([560, 2240, 740, 2.0]),
    notes: Object.freeze([71, 74, 78, 83]),
    step: 0.055,
    dur: 0.68,
    vol: 0.13,
    flybyVol: 0.04,
  }),
  falcon: Object.freeze({
    voice: 'trumpet',
    sweep: Object.freeze([680, 2750, 540, 2.5]),
    notes: Object.freeze([81, 79, 76, 88]),
    step: 0.048,
    dur: 0.52,
    vol: 0.11,
    flybyVol: 0.036,
  }),
  xolo: Object.freeze({
    voice: 'marimba',
    sweep: Object.freeze([360, 1420, 480, 1.7]),
    notes: Object.freeze([65, 69, 72, 77]),
    step: 0.062,
    dur: 0.6,
    vol: 0.125,
    flybyVol: 0.04,
  }),
});

export const THEME_KEYS = Object.keys(THEMES);
const THEME_INDEX = Object.create(null);
for (let i = 0; i < THEME_KEYS.length; i++) {
  THEME_INDEX[THEME_KEYS[i]] = i;
}

const listenerBasisScratch = { rightX: 1, rightN: 0 };

function powerAttenuation(distance, maxDist, refDist) {
  if (distance >= maxDist) return 0;
  if (distance <= refDist) return 1;
  const span = Math.max(0.001, maxDist - refDist);
  const u = 1 - (distance - refDist) / span;
  return u ** 2.2;
}

function writeListenerRightVector(yaw = 0, out = listenerBasisScratch) {
  const angle = yaw ?? 0;
  out.rightX = Math.cos(angle);
  out.rightN = -Math.sin(angle);
  return out;
}

export function speakerAttenuation(
  distance,
  radius = DEFAULT_SPEAKER_RADIUS,
  refDist = DEFAULT_SPEAKER_REF_DIST,
) {
  return powerAttenuation(distance, radius, refDist);
}

export function npcAttenuation(
  distance,
  maxDist = NPC_AUDIO_MAX_DIST,
  refDist = NPC_AUDIO_REF_DIST,
) {
  return powerAttenuation(distance, maxDist, refDist);
}

export function alebrijeFlybyAttenuation(
  distance,
  maxDist = ALEBRIJE_FLYBY_MAX_DIST,
  refDist = ALEBRIJE_FLYBY_REF_DIST,
) {
  return powerAttenuation(distance, maxDist, refDist);
}

export function createSpeakerEvalState() {
  return {
    weights: new Float64Array(THEME_KEYS.length),
    panSums: new Float64Array(THEME_KEYS.length),
    topIdx0: -1,
    topWeight0: 0,
    topIdx1: -1,
    topWeight1: 0,
    totalW: 0,
    presence: 0,
    activeSpeaker: '',
    activeTheme: '',
  };
}

export function evaluateSpeakersInto(listener, speakers, out) {
  const basis = writeListenerRightVector(listener.yaw, listenerBasisScratch);
  const { weights, panSums } = out;
  weights.fill(0);
  panSums.fill(0);

  const lx = listener.x;
  const lnorth = listener.north;
  const lfloor = listener.floor;
  let nearestDist = Infinity;
  let nearestSpk = null;

  for (let i = 0; i < speakers.length; i++) {
    const spk = speakers[i];
    const radius = spk.radius ?? DEFAULT_SPEAKER_RADIUS;
    const dx = spk.x - lx;
    const dn = spk.north - lnorth;
    const df = (spk.floor - lfloor) * SPEAKER_VERTICAL_WEIGHT;
    const distSq = dx * dx + dn * dn + df * df;
    if (!(distSq < radius * radius)) continue;

    const d = Math.sqrt(distSq);
    const refDist = spk.refDist ?? DEFAULT_SPEAKER_REF_DIST;
    const atten = speakerAttenuation(d, radius, refDist);
    if (atten <= 0) continue;

    if (d < nearestDist) {
      nearestDist = d;
      nearestSpk = spk;
    }

    const themeIdx = THEME_INDEX[spk.theme];
    if (themeIdx === undefined) continue;

    const horiz = Math.max(0.01, Math.sqrt(dx * dx + dn * dn));
    const panRatio = (dx * basis.rightX + dn * basis.rightN) / horiz;
    const w = atten * (spk.volume ?? 1.0);
    const pan = panRatio * Math.min(0.65, (d / Math.max(0.5, refDist * 1.6)) * 0.65);
    weights[themeIdx] += w;
    panSums[themeIdx] += pan * w;
  }

  let topIdx0 = -1;
  let topWeight0 = 0;
  let topIdx1 = -1;
  let topWeight1 = 0;
  for (let i = 0; i < weights.length; i++) {
    const w = weights[i];
    if (w <= 0) continue;
    if (w > topWeight0) {
      topIdx1 = topIdx0;
      topWeight1 = topWeight0;
      topIdx0 = i;
      topWeight0 = w;
    } else if (w > topWeight1) {
      topIdx1 = i;
      topWeight1 = w;
    }
  }

  const totalW = topWeight0 + topWeight1;
  out.topIdx0 = topIdx0;
  out.topWeight0 = topWeight0;
  out.topIdx1 = topIdx1;
  out.topWeight1 = topWeight1;
  out.totalW = totalW;
  out.presence = Math.min(1.0, totalW);
  out.activeSpeaker = nearestSpk?.name ?? '';
  out.activeTheme = nearestSpk?.theme ?? '';
  return out;
}

export function resolveLandmarkTheme(kind, isOverlay = false) {
  if (isOverlay) {
    return Object.hasOwn(OVERLAY_KIND_THEME, kind) ? OVERLAY_KIND_THEME[kind] : null;
  }
  return Object.hasOwn(SPOT_KIND_THEME, kind) ? SPOT_KIND_THEME[kind] : 'plaza_fiesta';
}

export function resolveEventTheme(effect) {
  return Object.hasOwn(EVENT_EFFECT_THEME, effect) ? EVENT_EFFECT_THEME[effect] : 'plaza_fiesta';
}

export function resolveDistrictAmbientTheme(regionName = '', floor = 0) {
  const name = typeof regionName === 'string' ? regionName.trim().toLowerCase() : '';
  if (name) {
    if (isGothicHallRegion(name)) {
      return 'gothic_cathedral';
    }
    if (
      name.includes('café') ||
      name.includes('cafe') ||
      name.includes('chocolatería') ||
      name.includes('chocolateria') ||
      name.includes('panadería') ||
      name.includes('panaderia') ||
      name.includes('abuelita') ||
      name.includes('artista')
    ) {
      return 'cafe_bolero';
    }
    if (
      name.includes('marigold bridge') ||
      name.includes('puente de flores') ||
      name.includes('arrival') ||
      name.includes('gate stair')
    ) {
      return 'bridge_overture';
    }
    if (
      name.includes('cenote') ||
      name.includes('cave') ||
      name.includes('túnel') ||
      name.includes('tunel') ||
      name.includes('tunnel') ||
      name.includes('alebrije') ||
      name.includes('cristal')
    ) {
      return 'cenote_mystic';
    }
    if (
      name.includes('estación') ||
      name.includes('estacion') ||
      name.includes('station') ||
      name.includes('teleférico') ||
      name.includes('teleferico') ||
      name.includes('consejo') ||
      name.includes('sala mirador')
    ) {
      return 'station_promenade';
    }
    if (
      name.includes('panteón') ||
      name.includes('panteon') ||
      name.includes('mausoleo') ||
      name.includes('velas') ||
      name.includes('mirador de las estrellas')
    ) {
      return 'panteon_serenade';
    }
    if (
      name.includes('supermercado') ||
      name.includes('mercado') ||
      name.includes('guitarra') ||
      name.includes('comercio') ||
      name.includes('música') ||
      name.includes('musica') ||
      name.includes('lower city') ||
      name.includes('ciudad baja')
    ) {
      return 'carnival_mercado';
    }
    if (
      name.includes('lantern quarter') ||
      name.includes('lantern balcony') ||
      name.includes('crown') ||
      name.includes('sky stair') ||
      name.includes('terrace') ||
      name.includes('east hills') ||
      name.includes('west hills') ||
      name.includes('reloj') ||
      name.includes('linterna') ||
      name.includes('arco') ||
      name.includes('ocaso') ||
      name.includes('mirador') ||
      name.includes('gallery') ||
      name.includes('rest lounge') ||
      name.includes('sueños') ||
      name.includes('suenos') ||
      name.includes('farol')
    ) {
      return 'sky_carousel';
    }
    if (
      name.includes('plaza') ||
      name.includes('lantern street') ||
      name.includes('belfry') ||
      name.includes('palacio') ||
      name.includes('gimnasio') ||
      name.includes('gym') ||
      name.includes('passage') ||
      name.includes('lookout') ||
      name.includes('east stair') ||
      name.includes('west stair') ||
      name.includes('flores')
    ) {
      return 'plaza_fiesta';
    }
  }

  const z = Number.isFinite(floor) ? floor : 0;
  if (z < 0) return 'carnival_mercado';
  if (z >= 15) return 'panteon_serenade';
  if (z >= 5) return 'sky_carousel';
  return 'plaza_fiesta';
}

export function mergeDistrictSpeakers(
  explicitSpeakers = [],
  spotList = [],
  overlayList = [],
  eventList = [],
) {
  const explicit = Array.isArray(explicitSpeakers) ? explicitSpeakers : [];
  const merged = explicit.slice();
  const evalState = createSpeakerEvalState();
  const probe = { x: 0, north: 0, floor: 0, yaw: 0 };

  if (Array.isArray(spotList)) {
    for (let i = 0; i < spotList.length; i++) {
      const spot = spotList[i];
      if (
        !spot ||
        !Number.isFinite(spot.x) ||
        !Number.isFinite(spot.north) ||
        !Number.isFinite(spot.floor)
      ) {
        continue;
      }
      probe.x = spot.x;
      probe.north = spot.north;
      probe.floor = spot.floor;
      evaluateSpeakersInto(probe, explicit, evalState);
      if (evalState.presence >= DERIVED_SPEAKER_MIN_PRESENCE) continue;

      const theme = resolveLandmarkTheme(spot.kind, false);
      if (!theme || THEME_INDEX[theme] === undefined) continue;
      const id = spot.id ?? `spot-${i}`;
      merged.push({
        id: `derived-${id}`,
        name: spot.name || id,
        theme,
        x: spot.x,
        north: spot.north,
        floor: spot.floor,
        radius: DERIVED_SPEAKER_RADIUS,
        refDist: DERIVED_SPEAKER_REF_DIST,
        volume: DERIVED_SPEAKER_VOLUME,
      });
    }
  }

  if (Array.isArray(overlayList)) {
    for (let i = 0; i < overlayList.length; i++) {
      const overlay = overlayList[i];
      if (!overlay || !Number.isFinite(overlay.floor)) continue;

      const theme = resolveLandmarkTheme(overlay.kind, true);
      if (!theme || THEME_INDEX[theme] === undefined) continue;

      let ox = overlay.x;
      let onorth = overlay.north;
      if (
        (!Number.isFinite(ox) || !Number.isFinite(onorth)) &&
        overlay.deck &&
        Number.isFinite(overlay.deck.x0) &&
        Number.isFinite(overlay.deck.x1) &&
        Number.isFinite(overlay.deck.n0) &&
        Number.isFinite(overlay.deck.n1)
      ) {
        ox = (overlay.deck.x0 + overlay.deck.x1) * 0.5;
        onorth = (overlay.deck.n0 + overlay.deck.n1) * 0.5;
      } else if (
        (!Number.isFinite(ox) || !Number.isFinite(onorth)) &&
        Number.isFinite(overlay.x0) &&
        Number.isFinite(overlay.x1) &&
        Number.isFinite(overlay.n0) &&
        Number.isFinite(overlay.n1)
      ) {
        ox = (overlay.x0 + overlay.x1) * 0.5;
        onorth = (overlay.n0 + overlay.n1) * 0.5;
      }
      if (!Number.isFinite(ox) || !Number.isFinite(onorth)) continue;

      probe.x = ox;
      probe.north = onorth;
      probe.floor = overlay.floor;
      evaluateSpeakersInto(probe, merged, evalState);
      if (evalState.presence >= DERIVED_SPEAKER_MIN_PRESENCE) continue;

      const id = overlay.id ?? `overlay-${i}`;
      merged.push({
        id: `derived-${id}`,
        name: overlay.name || id,
        theme,
        x: ox,
        north: onorth,
        floor: overlay.floor,
        radius: DERIVED_SPEAKER_RADIUS,
        refDist: DERIVED_SPEAKER_REF_DIST,
        volume: DERIVED_SPEAKER_VOLUME,
      });
    }
  }

  if (Array.isArray(eventList)) {
    for (let i = 0; i < eventList.length; i++) {
      const ev = eventList[i];
      if (
        !ev ||
        !Number.isFinite(ev.x) ||
        !Number.isFinite(ev.north) ||
        !Number.isFinite(ev.floor)
      ) {
        continue;
      }
      probe.x = ev.x;
      probe.north = ev.north;
      probe.floor = ev.floor;
      evaluateSpeakersInto(probe, merged, evalState);
      if (evalState.presence >= DERIVED_SPEAKER_MIN_PRESENCE) continue;

      const theme = resolveEventTheme(ev.effect);
      if (!theme || THEME_INDEX[theme] === undefined) continue;
      const id = ev.id ?? `event-${i}`;
      merged.push({
        id: `derived-${id}`,
        name: ev.title || id,
        theme,
        x: ev.x,
        north: ev.north,
        floor: ev.floor,
        radius: DERIVED_SPEAKER_RADIUS,
        refDist: DERIVED_SPEAKER_REF_DIST,
        volume: DERIVED_SPEAKER_VOLUME,
      });
    }
  }

  return merged;
}

export function createCocoAudio() {
  let ctx = null;
  let master = null;
  let bgmBus = null;
  let npcBus = null;
  let sfxBus = null;
  let alertBus = null;
  let bgmReverbSend = null;
  let sfxReverbSend = null;
  let cathedralConvolver = null;
  let bgmCathedralSend = null;
  let sfxCathedralSend = null;
  let cathedralMix = 0;
  let targetCathedralMix = 0;
  let noiseBuffer = null;
  let muted = false;
  let voiceDucking = false;
  let ensembleDuckGain = 1;
  let lastActive = false;
  const stateListeners = new Set();
  const npcPhraseListeners = [];
  let musicVolume = 1;
  let sfxVolume = 1;
  let selectedOutputDeviceId = '';
  let appliedOutputDeviceId = '';

  function targetMusicGain() {
    if (muted) return 0.0;
    const duckGain = voiceDucking ? VOICE_DUCK_GAIN : ensembleDuckGain;
    return 0.34 * musicVolume * duckGain;
  }

  function targetParkBgmReverbGain(targetBgm = targetMusicGain()) {
    return targetBgm * (1 - cathedralMix * 0.72);
  }

  function targetCathedralBgmReverbGain(targetBgm = targetMusicGain()) {
    return targetBgm * cathedralMix * 0.85;
  }

  function targetParkSfxReverbGain() {
    return 0.34 * sfxVolume * (1 - cathedralMix * 0.72);
  }

  function targetCathedralSfxReverbGain() {
    return 0.55 * sfxVolume * cathedralMix;
  }

  function applyEnsembleDuck(nextDuck, now) {
    const clamped = Math.max(ENSEMBLE_DUCK_MIN_GAIN, Math.min(1, nextDuck));
    if (Math.abs(clamped - ensembleDuckGain) < 1e-4) return;
    const duckingDown = clamped < ensembleDuckGain;
    ensembleDuckGain = clamped;
    if (ctx && !muted && !voiceDucking) {
      const targetBgm = targetMusicGain();
      const timeConstant = duckingDown ? ENSEMBLE_DUCK_ATTACK_SEC : ENSEMBLE_DUCK_RELEASE_SEC;
      bgmBus?.gain.setTargetAtTime(targetBgm, now, timeConstant);
      bgmReverbSend?.gain.setTargetAtTime(targetParkBgmReverbGain(targetBgm), now, timeConstant);
      if (cathedralMix > 0) {
        bgmCathedralSend?.gain.setTargetAtTime(
          targetCathedralBgmReverbGain(targetBgm),
          now,
          timeConstant,
        );
      }
    }
  }

  function isActive() {
    return !muted && ctx?.state === 'running';
  }

  function notifyStateChange() {
    const next = isActive();
    if (next === lastActive) return;
    lastActive = next;
    for (const listener of stateListeners) listener(next);
  }

  function onStateChange(listener) {
    if (typeof listener !== 'function') return () => {};
    stateListeners.add(listener);
    return () => stateListeners.delete(listener);
  }

  function onNpcPhrase(listener) {
    if (typeof listener !== 'function') return () => {};
    if (!npcPhraseListeners.includes(listener)) {
      npcPhraseListeners.push(listener);
    }
    return () => {
      const idx = npcPhraseListeners.indexOf(listener);
      if (idx >= 0) npcPhraseListeners.splice(idx, 1);
    };
  }

  function notifyNpcPhrase(agent, soundKind, gainAmt) {
    for (let i = 0; i < npcPhraseListeners.length; i++) {
      npcPhraseListeners[i](agent, soundKind, gainAmt);
    }
  }

  function clampVolume(level, fallback) {
    const num = Number(level);
    return Number.isFinite(num) ? Math.max(0, Math.min(1, num)) : fallback;
  }

  // Per-theme smooth crossfade state (all 8 themes in a fixed-index array, starting silent until near a speaker)
  const themeEntries = THEME_KEYS.map((key, index) => {
    const theme = THEMES[key];
    return {
      index,
      key,
      stepDur: (60 / theme.bpm) * 0.5,
      steps: theme.steps,
      gain: 0.0,
      targetGain: 0.0,
      pan: 0.0,
      targetPan: 0.0,
      step: 0,
      nextTime: 0,
    };
  });

  // Reusable speaker evaluation buffers and dirty-pose/cadence cache
  const speakerEval = createSpeakerEvalState();
  const lastListenerPose = { x: 0, north: 0, floor: 0, yaw: 0 };
  let listenerPoseValid = false;
  let lastRegionName = null;
  let listenerEnclosed = false;
  let cachedSpeakerDefs = null;
  let cachedSpotDefs = null;
  let cachedOverlayDefs = null;
  let cachedEventDefs = null;
  let mergedSpeakerDefs = [];
  let npcScanElapsed = 0;
  let alebrijeScanElapsed = 0;

  function getActiveSpeakers() {
    if (
      speakerDefs !== cachedSpeakerDefs ||
      spotDefs !== cachedSpotDefs ||
      overlayDefs !== cachedOverlayDefs ||
      eventDefs !== cachedEventDefs
    ) {
      cachedSpeakerDefs = speakerDefs;
      cachedSpotDefs = spotDefs;
      cachedOverlayDefs = overlayDefs;
      cachedEventDefs = eventDefs;
      mergedSpeakerDefs =
        speakerDefs.length > 0
          ? mergeDistrictSpeakers(speakerDefs, spotDefs, overlayDefs, eventDefs)
          : speakerDefs;
      listenerPoseValid = false;
    }
    return mergedSpeakerDefs;
  }

  // Pre-allocated 4 nearest NPC slots for zero-allocation proximity scans
  // (solo-only scans remain capped at NPC_SOLO_MAX_SLOTS = 3; ensembles unlock all 4 slots)
  const npcNearSlots = [
    { agent: null, dist: Infinity, pan: 0, atten: 0 },
    { agent: null, dist: Infinity, pan: 0, atten: 0 },
    { agent: null, dist: Infinity, pan: 0, atten: 0 },
    { agent: null, dist: Infinity, pan: 0, atten: 0 },
  ];

  // Per-NPC proximity sound timers (solo/non-ensemble) and shared ensemble beat clocks
  const npcTimers = new Map();
  const ensembleClocks = new Map();
  // Per-alebrije overhead flyby cooldowns (id -> next allowed ctx.currentTime) & zero-alloc scratch
  const alebrijeTimers = new Map();
  const alebrijeTargetScratch = {
    id: '',
    archetype: null,
    wingBeatRate: 5.2,
    x: 0,
    y: 0,
    z: 0,
    north: 0,
    horizDist: 0,
    dist: 0,
    swooping: false,
  };
  let footstepDist = 0;
  let footLeft = true;
  let activeSpeakerName = '';
  let activeThemeName = '';

  // Bounded per-bus pool of reusable (StereoPannerNode, reverb-send GainNode) pairs
  const MAX_POOL_PER_BUS = 10;
  const FALLBACK_GRACE_SEC = 0.25;
  const freePools = new Map();
  const activeLeases = new Set();
  const destLeases = new WeakMap();

  function releaseLease(lease) {
    if (!lease || !activeLeases.has(lease)) return;
    activeLeases.delete(lease);
    lease.generation += 1;
    lease.activeSources = 0;
    lease.sealed = false;
    lease.maxEndTime = 0;
    lease.cleanups.clear();

    let pool = freePools.get(lease.bus);
    if (!pool) {
      pool = [];
      freePools.set(lease.bus, pool);
    }
    if (pool.length < MAX_POOL_PER_BUS) {
      pool.push(lease);
    } else {
      safeDisconnect(lease.panner);
      safeDisconnect(lease.send);
      lease.connected = false;
      destLeases.delete(lease.panner);
    }
  }

  let reclaimNow = 0;
  function runLeaseCleanup(cleanup) {
    cleanup();
  }
  function reclaimLeaseIfStale(lease) {
    if (!lease.sealed) return;
    if (lease.activeSources <= 0) {
      releaseLease(lease);
    } else if (reclaimNow > lease.maxEndTime + FALLBACK_GRACE_SEC) {
      lease.cleanups.forEach(runLeaseCleanup);
      if (activeLeases.has(lease)) {
        releaseLease(lease);
      }
    }
  }

  function reclaimStaleLeases(now) {
    if (activeLeases.size === 0) return;
    reclaimNow = now;
    activeLeases.forEach(reclaimLeaseIfStale);
  }

  function resumeContext() {
    if (ctx?.state !== 'suspended' || typeof ctx.resume !== 'function') return;
    try {
      Promise.resolve(ctx.resume()).then(notifyStateChange, notifyStateChange);
    } catch {
      notifyStateChange();
    }
  }

  async function applyOutputDevice(targetCtx = ctx) {
    if (!targetCtx || !supportsAudioOutputSelection(targetCtx)) {
      return { supported: false, deviceId: '', fallback: false };
    }
    const desired = selectedOutputDeviceId;
    if (appliedOutputDeviceId === desired) {
      return { supported: true, deviceId: desired, fallback: false };
    }
    const result = await applyAudioOutputDevice(targetCtx, desired);
    if (result.fallback) {
      selectedOutputDeviceId = '';
      appliedOutputDeviceId = '';
    } else if (result.supported && !Object.hasOwn(result, 'errorName')) {
      appliedOutputDeviceId = result.deviceId;
    }
    return result;
  }

  function ensureContext() {
    if (ctx) {
      resumeContext();
      notifyStateChange();
      return ctx;
    }
    try {
      const AudioCtor = window.AudioContext;
      if (!AudioCtor) return null;
      ctx = new AudioCtor();
      appliedOutputDeviceId = '';
      ctx.addEventListener?.('statechange', notifyStateChange);

      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.knee.value = 18;
      comp.ratio.value = 4;
      comp.attack.value = 0.008;
      comp.release.value = 0.18;

      master = ctx.createGain();
      master.gain.value = 0.85;
      master.connect(comp).connect(ctx.destination);

      const initialBgm = targetMusicGain();
      bgmBus = ctx.createGain();
      bgmBus.gain.value = initialBgm; // pleasant lush park background music level
      bgmBus.connect(master);

      npcBus = ctx.createGain();
      npcBus.gain.value = 0.56 * sfxVolume; // clear spatial street musicians & character ambience
      npcBus.connect(master);

      sfxBus = ctx.createGain();
      sfxBus.gain.value = 0.72 * sfxVolume; // footsteps + gentle chimes
      sfxBus.connect(master);

      alertBus = ctx.createGain();
      alertBus.gain.value = 0.72; // chat alert chimes bypass park music mute
      alertBus.connect(comp);

      // Warm open-air theme-park reverb bus with separate pre-convolver music & SFX sends
      const convolver = ctx.createConvolver();
      convolver.buffer = createParkReverbImpulse(ctx);
      convolver.connect(master);
      bgmReverbSend = ctx.createGain();
      bgmReverbSend.gain.value = targetParkBgmReverbGain(initialBgm);
      bgmReverbSend.connect(convolver);
      sfxReverbSend = ctx.createGain();
      sfxReverbSend.gain.value = targetParkSfxReverbGain();
      sfxReverbSend.connect(convolver);

      noiseBuffer = createNoiseBuffer(ctx, 1.2);
      const now = ctx.currentTime + 0.05;
      for (let i = 0; i < themeEntries.length; i++) themeEntries[i].nextTime = now;
      if (selectedOutputDeviceId) {
        void applyOutputDevice(ctx);
      }
      resumeContext();
      notifyStateChange();
      return ctx;
    } catch {
      return null;
    }
  }

  function ensureCathedralReverbBus() {
    if (!ctx || !master || cathedralConvolver) return cathedralConvolver;
    cathedralConvolver = ctx.createConvolver();
    cathedralConvolver.buffer = createCathedralReverbImpulse(ctx);
    cathedralConvolver.connect(master);
    bgmCathedralSend = ctx.createGain();
    bgmCathedralSend.gain.value = targetCathedralBgmReverbGain();
    bgmCathedralSend.connect(cathedralConvolver);
    sfxCathedralSend = ctx.createGain();
    sfxCathedralSend.gain.value = targetCathedralSfxReverbGain();
    sfxCathedralSend.connect(cathedralConvolver);
    // Attach existing pooled & active reverb sends to the new cathedral bus
    for (const lease of activeLeases) {
      if (lease.connected && lease.send && !lease.cathedralConnected) {
        const destSend = lease.bus === bgmBus ? bgmCathedralSend : sfxCathedralSend;
        if (destSend) {
          lease.send.connect(destSend);
          lease.cathedralConnected = true;
        }
      }
    }
    for (const pool of freePools.values()) {
      for (let i = 0; i < pool.length; i++) {
        const lease = pool[i];
        if (lease.connected && lease.send && !lease.cathedralConnected) {
          const destSend = lease.bus === bgmBus ? bgmCathedralSend : sfxCathedralSend;
          if (destSend) {
            lease.send.connect(destSend);
            lease.cathedralConnected = true;
          }
        }
      }
    }
    return cathedralConvolver;
  }

  function makePannedDest(bus, pan = 0, reverbAmt = 0.25) {
    if (!ctx) return null;
    reclaimStaleLeases(ctx.currentTime);

    const targetReverbSend = bus === bgmBus ? bgmReverbSend : sfxReverbSend;
    const targetCathedralSend = bus === bgmBus ? bgmCathedralSend : sfxCathedralSend;
    const pool = freePools.get(bus);
    let lease = pool && pool.length > 0 ? pool.pop() : null;
    if (!lease) {
      const panner = ctx.createStereoPanner();
      const send = targetReverbSend ? ctx.createGain() : null;
      lease = {
        bus,
        panner,
        send,
        connected: false,
        cathedralConnected: false,
        activeSources: 0,
        sealed: false,
        maxEndTime: 0,
        generation: 0,
        cleanups: new Set(),
      };
      destLeases.set(panner, lease);
    }

    lease.panner.pan.value = Math.max(-0.85, Math.min(0.85, pan));
    if (lease.send) {
      lease.send.gain.value = Math.max(reverbAmt, 0);
    }
    if (!lease.connected) {
      lease.panner.connect(bus);
      if (lease.send && targetReverbSend) {
        lease.panner.connect(lease.send).connect(targetReverbSend);
        if (targetCathedralSend) {
          lease.send.connect(targetCathedralSend);
          lease.cathedralConnected = true;
        }
      }
      lease.connected = true;
    } else if (lease.send && targetCathedralSend && !lease.cathedralConnected) {
      lease.send.connect(targetCathedralSend);
      lease.cathedralConnected = true;
    }

    lease.activeSources = 0;
    lease.sealed = false;
    lease.maxEndTime = ctx.currentTime;
    lease.cleanups.clear();
    activeLeases.add(lease);
    return lease.panner;
  }

  function finishPannedDest(dest) {
    if (!dest) return;
    const lease = destLeases.get(dest);
    if (!lease || !activeLeases.has(lease)) return;
    lease.sealed = true;
    if (lease.activeSources <= 0) {
      releaseLease(lease);
    }
  }

  function registerVoice(dest, sources, extraNodes, endTime) {
    const lease = dest ? destLeases.get(dest) : null;
    const trackedLease = lease && activeLeases.has(lease) ? lease : null;
    const capturedGen = trackedLease ? trackedLease.generation : -1;
    let remaining = sources.length;

    for (const src of sources) {
      let done = false;
      const cleanup = () => {
        if (done) return;
        done = true;
        src.onended = null;
        safeDisconnect(src);
        remaining -= 1;
        if (remaining === 0) {
          for (const node of extraNodes) {
            safeDisconnect(node);
          }
        }
        if (trackedLease && trackedLease.generation === capturedGen) {
          trackedLease.cleanups.delete(cleanup);
          trackedLease.activeSources -= 1;
          if (trackedLease.sealed && trackedLease.activeSources <= 0) {
            releaseLease(trackedLease);
          }
        }
      };

      src.onended = cleanup;
      if (trackedLease) {
        trackedLease.activeSources += 1;
        if (endTime > trackedLease.maxEndTime) {
          trackedLease.maxEndTime = endTime;
        }
        trackedLease.cleanups.add(cleanup);
      }
    }
  }

  // --------------------------------------------------------------------------
  // INSTRUMENT SYNTHESIS (Warm Pixar *Coco* Acoustic + Theme-Park Wonderland!)
  // --------------------------------------------------------------------------

  function attachVibrato(param, rateHz, depthHz, startTime, stopTime) {
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.frequency.setValueAtTime(rateHz, startTime);
    lfoGain.gain.setValueAtTime(depthHz, startTime);
    lfo.connect(lfoGain).connect(param);
    lfo.start(startTime);
    lfo.stop(stopTime);
    return { lfo, lfoGain };
  }

  function createGainEnvelope(startTime, peakGain, attackDur, endDur, sustainLevel, sustainOffset) {
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + attackDur);
    if (sustainLevel !== undefined && sustainOffset !== undefined) {
      gain.gain.setValueAtTime(sustainLevel, startTime + sustainOffset);
    }
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + endDur);
    return gain;
  }

  function playNylonGuitar(freq, time, dur, vol, dest) {
    if (!ctx || vol < 0.001) return;
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = createGainEnvelope(time, vol, 0.012, dur);

    osc1.type = 'triangle';
    osc2.type = 'sawtooth';
    osc1.frequency.setValueAtTime(freq, time);
    osc2.frequency.setValueAtTime(freq * 2, time);

    const osc2Gain = ctx.createGain();
    osc2Gain.gain.value = 0.14;

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(3200, freq * 6.5), time);
    filter.frequency.exponentialRampToValueAtTime(Math.max(380, freq * 1.7), time + dur * 0.65);
    filter.Q.value = 1.4;

    osc1.connect(filter);
    osc2.connect(osc2Gain).connect(filter);
    filter.connect(gain).connect(dest);

    const endTime = time + dur + 0.04;
    registerVoice(dest, [osc1, osc2], [osc2Gain, filter, gain], endTime);
    osc1.start(time);
    osc2.start(time);
    osc1.stop(endTime);
    osc2.stop(endTime);
  }

  function playGuitarron(freq, time, dur, vol, dest) {
    if (!ctx || vol < 0.001) return;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = createGainEnvelope(time, vol, 0.018, dur);
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq * 1.015, time);
    osc.frequency.exponentialRampToValueAtTime(freq, time + 0.045);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(420, time);
    filter.frequency.exponentialRampToValueAtTime(160, time + dur);

    osc.connect(filter).connect(gain).connect(dest);
    const endTime = time + dur + 0.04;
    registerVoice(dest, [osc], [filter, gain], endTime);
    osc.start(time);
    osc.stop(endTime);
  }

  function playTrumpet(freq, time, dur, vol, dest) {
    if (!ctx || vol < 0.001) return;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = createGainEnvelope(time, vol, 0.045, dur, vol * 0.85, Math.max(0.06, dur * 0.72));
    const endTime = time + dur + 0.04;

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq * 0.992, time);
    osc.frequency.linearRampToValueAtTime(freq, time + 0.04);

    // Warm mariachi trumpet vibrato
    const { lfo, lfoGain } = attachVibrato(osc.frequency, 5.4, freq * 0.007, time, endTime);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(650, time);
    filter.frequency.linearRampToValueAtTime(2150, time + 0.06);
    filter.frequency.exponentialRampToValueAtTime(1250, time + dur);
    filter.Q.value = 1.9;

    osc.connect(filter).connect(gain).connect(dest);
    registerVoice(dest, [osc, lfo], [lfoGain, filter, gain], endTime);
    osc.start(time);
    osc.stop(endTime);
  }

  function playViolin(freq, time, dur, vol, dest) {
    if (!ctx || vol < 0.001) return;
    const osc = ctx.createOscillator();
    const bp = ctx.createBiquadFilter();
    const lp = ctx.createBiquadFilter();
    const gain = createGainEnvelope(
      time,
      vol,
      Math.min(0.11, dur * 0.35),
      dur,
      vol * 0.9,
      dur * 0.72,
    );
    const endTime = time + dur + 0.05;

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, time);
    const { lfo, lfoGain } = attachVibrato(osc.frequency, 5.8, freq * 0.009, time, endTime);

    bp.type = 'peaking';
    bp.frequency.value = 1450;
    bp.Q.value = 1.6;
    bp.gain.value = 4.0;

    lp.type = 'lowpass';
    lp.frequency.value = 3400;

    osc.connect(bp).connect(lp).connect(gain).connect(dest);
    registerVoice(dest, [osc, lfo], [lfoGain, bp, lp, gain], endTime);
    osc.start(time);
    osc.stop(endTime);
  }

  function playDualPartialVoice(
    freq,
    time,
    dur,
    vol,
    dest,
    {
      overtoneType,
      overtoneRatio,
      overtoneGainScale,
      attack,
      overtoneAttack = 0.004,
      overtoneDur,
      end1,
      end2,
    },
  ) {
    if (!ctx || vol < 0.001) return;
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const g1 = createGainEnvelope(time, vol, attack, dur);
    const g2 = createGainEnvelope(time, vol * overtoneGainScale, overtoneAttack, overtoneDur);

    osc1.type = 'sine';
    osc2.type = overtoneType;
    osc1.frequency.setValueAtTime(freq, time);
    osc2.frequency.setValueAtTime(freq * overtoneRatio, time);

    osc1.connect(g1).connect(dest);
    osc2.connect(g2).connect(dest);
    registerVoice(dest, [osc1], [g1], end1);
    registerVoice(dest, [osc2], [g2], end2);
    osc1.start(time);
    osc2.start(time);
    osc1.stop(end1);
    osc2.stop(end2);
  }

  function playCelesta(freq, time, dur, vol, dest) {
    playDualPartialVoice(freq, time, dur, vol, dest, {
      overtoneType: 'sine',
      overtoneRatio: 3.0,
      overtoneGainScale: 0.22,
      attack: 0.007,
      overtoneAttack: 0.004,
      overtoneDur: dur * 0.32,
      end1: time + dur + 0.04,
      end2: time + dur * 0.36 + 0.02,
    });
  }

  function playMarimba(freq, time, dur, vol, dest) {
    playDualPartialVoice(freq, time, dur, vol, dest, {
      overtoneType: 'triangle',
      overtoneRatio: 3.98,
      overtoneGainScale: 0.16,
      attack: 0.006,
      overtoneAttack: 0.004,
      overtoneDur: 0.065,
      end1: time + dur + 0.03,
      end2: time + 0.09,
    });
  }

  function playAccordion(freq, time, dur, vol, dest) {
    if (!ctx || vol < 0.001) return;
    const o1 = ctx.createOscillator();
    const o2 = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    const gain = createGainEnvelope(time, vol, 0.055, dur, vol * 0.82, Math.max(0.07, dur * 0.75));

    o1.type = 'sawtooth';
    o2.type = 'triangle';
    o1.frequency.setValueAtTime(freq * 0.997, time);
    o2.frequency.setValueAtTime(freq * 1.003, time);

    lp.type = 'lowpass';
    lp.frequency.value = 1350;
    lp.Q.value = 1.2;

    o1.connect(lp);
    o2.connect(lp);
    lp.connect(gain).connect(dest);
    const endTime = time + dur + 0.04;
    registerVoice(dest, [o1, o2], [lp, gain], endTime);
    o1.start(time);
    o2.start(time);
    o1.stop(endTime);
    o2.stop(endTime);
  }

  function playSingerVoice(freq, time, dur, vol, dest) {
    if (!ctx || vol < 0.001) return;
    const osc = ctx.createOscillator();
    const f1 = ctx.createBiquadFilter();
    const f2 = ctx.createBiquadFilter();
    const gain = createGainEnvelope(time, vol, 0.08, dur, vol * 0.86, dur * 0.7);
    const endTime = time + dur + 0.05;

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, time);
    const { lfo, lfoGain } = attachVibrato(osc.frequency, 5.2, freq * 0.011, time, endTime);

    // Warm "ah / oo" vowel formants
    f1.type = 'bandpass';
    f1.frequency.value = 720;
    f1.Q.value = 3.2;
    f2.type = 'bandpass';
    f2.frequency.value = 1320;
    f2.Q.value = 4.0;

    osc.connect(f1).connect(gain);
    osc.connect(f2).connect(gain);
    gain.connect(dest);
    registerVoice(dest, [osc, lfo], [lfoGain, f1, f2, gain], endTime);
    osc.start(time);
    osc.stop(endTime);
  }

  function playShaker(time, vol, dest, bright = 4600) {
    if (!ctx || !noiseBuffer || vol < 0.001) return;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = bright;
    bp.Q.value = 2.2;
    const gain = createGainEnvelope(time, vol, 0.008, 0.065);
    src.connect(bp).connect(gain).connect(dest);
    registerVoice(dest, [src], [bp, gain], time + 0.09);
    src.start(time, Math.random() * 0.5, 0.09);
  }

  function playPipeOrgan(freq, time, dur, vol, dest) {
    if (!ctx || vol < 0.001) return;
    // Layered 8' fundamental, 4' octave, and 2-2/3' nazard pipes through a warm Gothic lowpass
    const o1 = ctx.createOscillator();
    const o2 = ctx.createOscillator();
    const o3 = ctx.createOscillator();
    const g2 = ctx.createGain();
    const g3 = ctx.createGain();
    const lp = ctx.createBiquadFilter();
    const gain = createGainEnvelope(time, vol, 0.065, dur, vol * 0.88, Math.max(0.09, dur * 0.82));

    o1.type = 'sawtooth';
    o2.type = 'triangle';
    o3.type = 'sine';
    o1.frequency.setValueAtTime(freq, time);
    o2.frequency.setValueAtTime(freq * 2.0, time);
    o3.frequency.setValueAtTime(freq * 3.0, time);
    g2.gain.value = 0.42;
    g3.gain.value = 0.16;

    lp.type = 'lowpass';
    lp.frequency.value = Math.min(2600, Math.max(720, freq * 4.5));
    lp.Q.value = 0.9;

    o1.connect(lp);
    o2.connect(g2).connect(lp);
    o3.connect(g3).connect(lp);
    lp.connect(gain).connect(dest);
    const endTime = time + dur + 0.08;
    registerVoice(dest, [o1, o2, o3], [g2, g3, lp, gain], endTime);
    o1.start(time);
    o2.start(time);
    o3.start(time);
    o1.stop(endTime);
    o2.stop(endTime);
    o3.stop(endTime);
  }

  function playCathedralChoir(freq, time, dur, vol, dest) {
    if (!ctx || vol < 0.001) return;
    const o1 = ctx.createOscillator();
    const o2 = ctx.createOscillator();
    const f1 = ctx.createBiquadFilter();
    const f2 = ctx.createBiquadFilter();
    const gain = createGainEnvelope(time, vol, 0.18, dur, vol * 0.84, Math.max(0.2, dur * 0.72));
    const endTime = time + dur + 0.1;

    o1.type = 'sawtooth';
    o2.type = 'triangle';
    o1.frequency.setValueAtTime(freq * 0.9975, time);
    o2.frequency.setValueAtTime(freq * 1.0025, time);

    // Reverent "oo / ah" cathedral choir vowel formants
    f1.type = 'bandpass';
    f1.frequency.value = 540;
    f1.Q.value = 2.6;
    f2.type = 'bandpass';
    f2.frequency.value = 1120;
    f2.Q.value = 3.4;

    o1.connect(f1).connect(gain);
    o2.connect(f2).connect(gain);
    gain.connect(dest);
    registerVoice(dest, [o1, o2], [f1, f2, gain], endTime);
    o1.start(time);
    o2.start(time);
    o1.stop(endTime);
    o2.stop(endTime);
  }

  function playVoiceByName(name, freq, time, dur, vol, dest) {
    if (name === 'trumpet') playTrumpet(freq, time, dur, vol * 0.72, dest);
    else if (name === 'celesta') playCelesta(freq, time, dur * 1.45, vol * 0.92, dest);
    else if (name === 'marimba') playMarimba(freq, time, dur * 0.95, vol * 1.05, dest);
    else if (name === 'accordion') playAccordion(freq, time, dur, vol * 0.62, dest);
    else if (name === 'organ') playPipeOrgan(freq, time, dur * 1.65, vol * 0.78, dest);
    else if (name === 'choir') playCathedralChoir(freq, time, dur * 2.0, vol * 0.72, dest);
  }

  function playAlebrijeVoice(name, freq, time, dur, vol, dest) {
    if (name === 'marimba') playMarimba(freq, time, dur, vol, dest);
    else if (name === 'guitar') playNylonGuitar(freq, time, dur, vol, dest);
    else if (name === 'trumpet') playTrumpet(freq, time, dur, vol, dest);
    else if (name === 'violin') playViolin(freq, time, dur, vol, dest);
    else if (name === 'accordion') playAccordion(freq, time, dur, vol, dest);
    else if (name === 'singer') playSingerVoice(freq, time, dur, vol, dest);
    else playCelesta(freq, time, dur, vol, dest);
  }

  function resolveAlebrijePalette(archetype) {
    return typeof archetype === 'string' && Object.hasOwn(ALEBRIJE_VOICE_PALETTES, archetype)
      ? ALEBRIJE_VOICE_PALETTES[archetype]
      : DEFAULT_ALEBRIJE_VOICE;
  }

  function scheduleWingSweep(startTime, dur, peakGain, sweep, dest) {
    if (!ctx || !noiseBuffer || peakGain < 0.001) return;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(sweep[0], startTime);
    bp.frequency.exponentialRampToValueAtTime(sweep[1], startTime + dur * 0.4);
    bp.frequency.exponentialRampToValueAtTime(sweep[2], startTime + dur * 0.96);
    bp.Q.value = sweep[3];
    const gain = createGainEnvelope(startTime, peakGain, Math.min(0.09, dur * 0.2), dur);
    src.connect(bp).connect(gain).connect(dest);
    const clipDur = dur + 0.06;
    registerVoice(dest, [src], [bp, gain], startTime + clipDur);
    src.start(startTime, Math.random() * 0.3, clipDur);
  }

  // --------------------------------------------------------------------------
  // STEP SCHEDULER FOR ACTIVE INVISIBLE SPEAKERS (THEME-PARK BGM)
  // --------------------------------------------------------------------------
  function scheduleThemeStep(themeKey, st, time) {
    const t = THEMES[themeKey];
    const idx = st.step % t.steps;
    const stepDur = (60 / t.bpm) * 0.5; // eighth-note step
    const g = st.gain;
    if (g < 0.015) return;

    const isGothicOrgan = t.leadVoice === 'organ' || t.padVoice === 'choir';
    const dest = makePannedDest(bgmBus, st.pan, isGothicOrgan ? 0.52 : 0.35);
    const bassNote = t.bass[idx];
    if (bassNote) {
      if (isGothicOrgan) {
        playPipeOrgan(midi(bassNote), time, stepDur * 3.6, 0.2 * g, dest);
      } else {
        playGuitarron(midi(bassNote), time, stepDur * 2.1, 0.24 * g, dest);
      }
    }

    const chord = t.chords[idx];
    if (chord) {
      if (t.padVoice === 'choir') {
        for (let ci = 0; ci < chord.length; ci++) {
          playCathedralChoir(midi(chord[ci]), time + ci * 0.025, stepDur * 5.8, 0.068 * g, dest);
        }
      } else {
        // Mexican acoustic vihuela/guitar gentle arpeggiated strum!
        chord.forEach((n, ci) => {
          playNylonGuitar(midi(n), time + ci * 0.018, stepDur * 1.85, 0.095 * g, dest);
        });
        // Soft carousel accordion pad on downbeats for amusement-park warmth
        if (t.padVoice && idx % (t.meter * 2) === 0) {
          playAccordion(midi(chord[0] - 12), time, stepDur * t.meter * 1.9, 0.055 * g, dest);
        }
      }
    }

    const mel = t.melody[idx];
    if (mel) {
      playVoiceByName(t.leadVoice, midi(mel), time, stepDur * 1.85, 0.14 * g, dest);
      // Mariachi parallel third harmony on accented fiesta phrases!
      if (t.leadVoice === 'trumpet' && idx % 4 === 0) {
        playTrumpet(midi(mel - 4), time + 0.008, stepDur * 1.75, 0.065 * g, dest);
      }
    }

    const spark = t.sparkle[idx];
    if (spark) {
      playCelesta(midi(spark), time, stepDur * 2.3, 0.052 * g, dest);
    }

    if (t.shaker[idx]) {
      playShaker(time, 0.032 * g, dest, 5200);
    }
    finishPannedDest(dest);
  }

  // --------------------------------------------------------------------------
  // PROXIMITY NPC INSTRUMENT & CHARACTER SOUND ENGINE
  // --------------------------------------------------------------------------
  function inferNpcSound(def) {
    if (def.sound) return def.sound;
    if (def.prop === 'guitar') return 'guitar';
    if (def.prop === 'violin') return 'violin';
    if (def.prop === 'trumpet') return 'trumpet';
    if (def.prop === 'accordion') return 'accordion';
    if (def.prop === 'maracas') return 'maracas';
    if (def.prop === 'coffee') return 'coffee';
    if (def.role?.includes('가수')) return 'singer';
    if (
      def.role?.includes('기관사') ||
      def.role?.includes('역무원') ||
      def.role?.includes('안내원')
    )
      return 'conductor';
    if (def.role?.includes('마트') || def.role?.includes('슈퍼')) return 'market';
    if (def.role?.includes('코치')) return 'coach';
    if (def.role?.includes('동굴') || def.role?.includes('천문학자')) return 'crystal';
    if (def.prop === 'marigold') return 'maracas';
    if (def.prop === 'lantern') return 'lantern';
    return 'meeting';
  }

  function triggerNpcPhrase(agent, soundKind, gainAmt, pan, now, sharedStep = -1) {
    const dest = makePannedDest(npcBus, pan, 0.3);
    let step = sharedStep;
    if (step < 0) {
      const st = npcTimers.get(agent.def.id);
      step = st.cursor++;
    }

    try {
      notifyNpcPhrase(agent, soundKind, gainAmt);
      if (soundKind === 'guitar') {
        const riff = NPC_RIFFS.guitar[Math.floor(step / 8) % NPC_RIFFS.guitar.length];
        // Lively Mexican acoustic guitar arpeggio + warm strum
        const n0 = riff[step % riff.length];
        const n1 = riff[(step + 2) % riff.length];
        playNylonGuitar(midi(n0), now, 0.58, 0.24 * gainAmt, dest);
        playNylonGuitar(midi(n1), now + 0.14, 0.5, 0.16 * gainAmt, dest);
        if (step % 4 === 0) {
          playNylonGuitar(midi(n0 - 12), now + 0.01, 0.72, 0.18 * gainAmt, dest);
        }
        return 0.42;
      }

      if (soundKind === 'violin') {
        const riff = NPC_RIFFS.violin[Math.floor(step / 8) % NPC_RIFFS.violin.length];
        const note = riff[step % riff.length];
        playViolin(midi(note), now, 0.56, 0.2 * gainAmt, dest);
        return 0.48;
      }

      if (soundKind === 'trumpet') {
        const riff = NPC_RIFFS.trumpet[Math.floor(step / 8) % NPC_RIFFS.trumpet.length];
        const note = riff[step % riff.length];
        if (note) {
          playTrumpet(midi(note), now, 0.48, 0.18 * gainAmt, dest);
          playTrumpet(midi(note - 4), now + 0.01, 0.45, 0.09 * gainAmt, dest);
        }
        return 0.46;
      }

      if (soundKind === 'accordion') {
        const riff = NPC_RIFFS.accordion[Math.floor(step / 8) % NPC_RIFFS.accordion.length];
        const note = riff[step % riff.length];
        playAccordion(midi(note), now, 0.46, 0.18 * gainAmt, dest);
        if (step % 2 === 0) playAccordion(midi(note + 4), now + 0.02, 0.42, 0.11 * gainAmt, dest);
        return 0.44;
      }

      if (soundKind === 'singer') {
        const riff = NPC_RIFFS.singer[Math.floor(step / 8) % NPC_RIFFS.singer.length];
        const note = riff[step % riff.length];
        if (note) playSingerVoice(midi(note), now, 0.62, 0.2 * gainAmt, dest);
        return 0.55;
      }

      if (soundKind === 'maracas') {
        playShaker(now, 0.15 * gainAmt, dest, 5600);
        playShaker(now + 0.16, 0.1 * gainAmt, dest, 6400);
        if (step % 4 === 0) playCelesta(midi(86), now + 0.06, 0.45, 0.07 * gainAmt, dest);
        return 0.42;
      }

      if (soundKind === 'coffee') {
        // Cozy café sound: gentle espresso steam puff + delicate ceramic cup clink!
        if (step % 2 === 0 && noiseBuffer) {
          const src = ctx.createBufferSource();
          src.buffer = noiseBuffer;
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.setValueAtTime(2800, now);
          bp.frequency.linearRampToValueAtTime(1900, now + 0.55);
          bp.Q.value = 1.8;
          const g = createGainEnvelope(now, 0.075 * gainAmt, 0.12, 0.62);
          src.connect(bp).connect(g).connect(dest);
          registerVoice(dest, [src], [bp, g], now + 0.68);
          src.start(now, Math.random() * 0.4, 0.68);
        } else {
          // Warm porcelain cup & spoon clink
          playCelesta(2680, now, 0.16, 0.09 * gainAmt, dest);
          playCelesta(3420, now + 0.08, 0.14, 0.06 * gainAmt, dest);
        }
        return 1.85 + Math.random() * 0.8;
      }

      if (soundKind === 'conductor') {
        // Gentle vintage brass station bell / soft trolley chime
        if (step % 2 === 0) {
          playCelesta(midi(83), now, 0.65, 0.13 * gainAmt, dest);
          playCelesta(midi(88), now + 0.16, 0.72, 0.12 * gainAmt, dest);
        } else {
          playAccordion(midi(74), now, 0.42, 0.08 * gainAmt, dest);
          playAccordion(midi(78), now, 0.42, 0.07 * gainAmt, dest);
        }
        return 2.6 + Math.random() * 1.1;
      }

      if (soundKind === 'market') {
        // Friendly vintage supermarket register ding!
        playCelesta(midi(84), now, 0.25, 0.11 * gainAmt, dest);
        playCelesta(midi(91), now + 0.1, 0.45, 0.12 * gainAmt, dest);
        return 2.4 + Math.random() * 1.0;
      }

      if (soundKind === 'crystal' || soundKind === 'lantern') {
        const notes = [78, 81, 85, 88, 90];
        const n = notes[step % notes.length];
        playCelesta(midi(n), now, 1.15, 0.1 * gainAmt, dest);
        return 1.35 + Math.random() * 0.6;
      }

      if (soundKind === 'coach') {
        // Upbeat rhythmic claps / gentle whistle
        playShaker(now, 0.09 * gainAmt, dest, 3200);
        if (step % 3 === 0) playCelesta(midi(86), now + 0.05, 0.18, 0.09 * gainAmt, dest);
        return 0.95;
      }

      // Soft meeting/paper ambience chime
      playMarimba(midi(74 + (step % 3) * 2), now, 0.35, 0.065 * gainAmt, dest);
      return 2.2;
    } finally {
      finishPannedDest(dest);
    }
  }

  const agentRegionScratch = { regionName: '' };

  function isEnsembleAgentEligible(a, lfloor, listenerEnclosed, listenerRegionName) {
    if (!(Math.abs(a.floor - lfloor) < NPC_ENSEMBLE_MAX_FLOOR_DELTA)) return false;
    let agentEnclosed;
    let agentRegionName;
    if (typeof a.enclosed === 'boolean') {
      agentEnclosed = a.enclosed;
      agentRegionName = typeof a.regionName === 'string' ? a.regionName : '';
    } else {
      agentRegionName =
        typeof a.regionName === 'string'
          ? a.regionName
          : (regionAt(a.x, a.north, a.floor)?.[0] ?? '');
      agentRegionScratch.regionName = agentRegionName;
      agentEnclosed = isEnclosedLocation(agentRegionScratch);
    }
    if (agentEnclosed !== listenerEnclosed) return false;
    if (listenerEnclosed && agentRegionName !== listenerRegionName) return false;
    return true;
  }

  function updateNpcs(listener, agents, now, listenerEnclosed = false, listenerRegionName = '') {
    if (!agents?.length) {
      applyEnsembleDuck(1, now);
      return;
    }
    const basis = writeListenerRightVector(listener.yaw, listenerBasisScratch);
    const lx = listener.x;
    const lnorth = listener.north;
    const lfloor = listener.floor;

    // Pass 1: Identify the nearest audible ensemble by ensembleCentroid distance (zero allocations).
    let activeEnsembleId = null;
    let bestEnsembleDistSq = Infinity;
    for (let i = 0; i < agents.length; i++) {
      const a = agents[i];
      if (a.talkTimer > 0 || !a.ensembleId) continue;
      if (!isEnsembleAgentEligible(a, lfloor, listenerEnclosed, listenerRegionName)) continue;
      const dx = a.x - lx;
      const dn = a.north - lnorth;
      const df = (a.floor - lfloor) * NPC_VERTICAL_WEIGHT;
      const distSq = dx * dx + dn * dn + df * df;
      if (!(distSq < NPC_ENSEMBLE_AUDIO_MAX_DIST_SQ)) continue;
      const d = Math.sqrt(distSq);
      const atten = npcAttenuation(d, NPC_ENSEMBLE_AUDIO_MAX_DIST, NPC_ENSEMBLE_AUDIO_REF_DIST);
      if (atten < 0.03) continue;

      const c = a.ensembleCentroid;
      let eDistSq = distSq;
      if (c) {
        const cdx = c.x - lx;
        const cdn = c.north - lnorth;
        const cdf = (c.floor - lfloor) * NPC_VERTICAL_WEIGHT;
        eDistSq = cdx * cdx + cdn * cdn + cdf * cdf;
      }
      if (eDistSq < bestEnsembleDistSq) {
        bestEnsembleDistSq = eDistSq;
        activeEnsembleId = a.ensembleId;
      }
    }

    // Pass 2a: Reserve npcNearSlots for members of the nearest active ensemble first.
    let nearCount = 0;
    let maxEnsembleAtten = 0;
    if (activeEnsembleId) {
      for (let i = 0; i < agents.length; i++) {
        const a = agents[i];
        if (a.talkTimer > 0 || a.ensembleId !== activeEnsembleId) continue;
        if (!isEnsembleAgentEligible(a, lfloor, listenerEnclosed, listenerRegionName)) continue;
        const dx = a.x - lx;
        const dn = a.north - lnorth;
        const df = (a.floor - lfloor) * NPC_VERTICAL_WEIGHT;
        const distSq = dx * dx + dn * dn + df * df;
        if (!(distSq < NPC_ENSEMBLE_AUDIO_MAX_DIST_SQ)) continue;
        const d = Math.sqrt(distSq);
        const atten = npcAttenuation(d, NPC_ENSEMBLE_AUDIO_MAX_DIST, NPC_ENSEMBLE_AUDIO_REF_DIST);
        if (atten < 0.03) continue;
        if (atten > maxEnsembleAtten) maxEnsembleAtten = atten;
        if (
          nearCount === NPC_ENSEMBLE_MAX_SLOTS &&
          d >= npcNearSlots[NPC_ENSEMBLE_MAX_SLOTS - 1].dist
        )
          continue;

        const horiz = Math.max(0.01, Math.sqrt(dx * dx + dn * dn));
        const pan = ((dx * basis.rightX + dn * basis.rightN) / horiz) * 0.78;

        let pos = nearCount;
        while (pos > 0 && d < npcNearSlots[pos - 1].dist) {
          pos -= 1;
        }
        if (pos < NPC_ENSEMBLE_MAX_SLOTS) {
          const last = Math.min(nearCount, NPC_ENSEMBLE_MAX_SLOTS - 1);
          for (let j = last; j > pos; j--) {
            const dst = npcNearSlots[j];
            const src = npcNearSlots[j - 1];
            dst.agent = src.agent;
            dst.dist = src.dist;
            dst.pan = src.pan;
            dst.atten = src.atten;
          }
          const slot = npcNearSlots[pos];
          slot.agent = a;
          slot.dist = d;
          slot.pan = pan;
          slot.atten = atten;
          if (nearCount < NPC_ENSEMBLE_MAX_SLOTS) nearCount += 1;
        }
      }
    }

    // Pass 2b: Fill any remaining slots with solo NPCs (<= 4.5m) or other audible ensembles.
    // Solo-only scans remain capped at NPC_SOLO_MAX_SLOTS = 3; ensembles unlock all 4 slots.
    const reservedCount = nearCount;
    const maxSlots = activeEnsembleId ? NPC_ENSEMBLE_MAX_SLOTS : NPC_SOLO_MAX_SLOTS;
    if (nearCount < maxSlots) {
      for (let i = 0; i < agents.length; i++) {
        const a = agents[i];
        if (a.talkTimer > 0) continue;
        if (activeEnsembleId && a.ensembleId === activeEnsembleId) continue;
        const isEnsemble = Boolean(a.ensembleId);
        if (
          isEnsemble &&
          !isEnsembleAgentEligible(a, lfloor, listenerEnclosed, listenerRegionName)
        ) {
          continue;
        }
        const dx = a.x - lx;
        const dn = a.north - lnorth;
        const df = (a.floor - lfloor) * NPC_VERTICAL_WEIGHT;
        const distSq = dx * dx + dn * dn + df * df;
        const maxDistSq = isEnsemble ? NPC_ENSEMBLE_AUDIO_MAX_DIST_SQ : NPC_AUDIO_MAX_DIST_SQ;
        if (!(distSq < maxDistSq)) continue;

        const d = Math.sqrt(distSq);
        const atten = isEnsemble
          ? npcAttenuation(d, NPC_ENSEMBLE_AUDIO_MAX_DIST, NPC_ENSEMBLE_AUDIO_REF_DIST)
          : npcAttenuation(d);
        if (atten < 0.03) continue;
        if (isEnsemble && atten > maxEnsembleAtten) maxEnsembleAtten = atten;
        if (nearCount === maxSlots && d >= npcNearSlots[maxSlots - 1].dist) continue;

        const horiz = Math.max(0.01, Math.sqrt(dx * dx + dn * dn));
        const pan = ((dx * basis.rightX + dn * basis.rightN) / horiz) * 0.78;

        let pos = nearCount;
        while (pos > reservedCount && d < npcNearSlots[pos - 1].dist) {
          pos -= 1;
        }
        if (pos < maxSlots) {
          const last = Math.min(nearCount, maxSlots - 1);
          for (let j = last; j > pos; j--) {
            const dst = npcNearSlots[j];
            const src = npcNearSlots[j - 1];
            dst.agent = src.agent;
            dst.dist = src.dist;
            dst.pan = src.pan;
            dst.atten = src.atten;
          }
          const slot = npcNearSlots[pos];
          slot.agent = a;
          slot.dist = d;
          slot.pan = pan;
          slot.atten = atten;
          if (nearCount < maxSlots) nearCount += 1;
        }
      }
    }

    const nextEnsembleDuck =
      maxEnsembleAtten > 0 ? 1 - (1 - ENSEMBLE_DUCK_MIN_GAIN) * maxEnsembleAtten : 1;
    applyEnsembleDuck(nextEnsembleDuck, now);

    for (let i = 0; i < nearCount; i++) {
      const slot = npcNearSlots[i];
      const a = slot.agent;
      const ensembleId = a.ensembleId;
      if (ensembleId) {
        let clock = ensembleClocks.get(ensembleId);
        if (!clock) {
          clock = { next: now, cursor: 0, step: 0, fired: false };
          ensembleClocks.set(ensembleId, clock);
        }
        if (!clock.fired && now >= clock.next) {
          clock.fired = true;
          clock.step = clock.cursor;
        }
        if (clock.fired) {
          const kind = inferNpcSound(a.def);
          triggerNpcPhrase(a, kind, slot.atten, slot.pan, now, clock.step);
        }
      } else {
        let st = npcTimers.get(a.def.id);
        if (!st) {
          st = { next: now + Math.random() * 0.35, cursor: Math.floor(Math.random() * 8) };
          npcTimers.set(a.def.id, st);
        }
        if (now >= st.next) {
          const kind = inferNpcSound(a.def);
          const interval = triggerNpcPhrase(a, kind, slot.atten, slot.pan, now);
          st.next = now + interval;
        }
      }
    }

    for (let i = 0; i < nearCount; i++) {
      const slot = npcNearSlots[i];
      const a = slot.agent;
      if (a?.ensembleId) {
        const clock = ensembleClocks.get(a.ensembleId);
        if (clock?.fired) {
          clock.fired = false;
          clock.cursor += 1;
          clock.next += NPC_ENSEMBLE_BEAT_INTERVAL_SEC;
          if (clock.next <= now) clock.next = now + NPC_ENSEMBLE_BEAT_INTERVAL_SEC;
        }
      }
      slot.agent = null;
    }
  }

  function updateAlebrijes(listener, alebrijes, now, enclosed = false) {
    if (enclosed || !alebrijes || typeof alebrijes.queryNearestAudioTarget !== 'function') return;
    const target = alebrijes.queryNearestAudioTarget(
      listener.x,
      listener.north,
      listener.floor,
      ALEBRIJE_FLYBY_MAX_HORIZ_DIST,
      alebrijeTargetScratch,
    );
    if (!target?.id) return;

    const nextAllowed = alebrijeTimers.get(target.id);
    if (nextAllowed !== undefined && now < nextAllowed) return;

    const atten = alebrijeFlybyAttenuation(target.dist);
    if (atten < 0.03) return;

    const basis = writeListenerRightVector(listener.yaw, listenerBasisScratch);
    const dx = target.x - listener.x;
    const dn = target.north - listener.north;
    const horiz = Math.max(0.01, target.horizDist);
    const panRatio = (dx * basis.rightX + dn * basis.rightN) / horiz;
    const pan = panRatio * Math.min(0.75, (horiz / 12) * 0.75);

    const dest = makePannedDest(sfxBus, pan, 0.45);
    if (!dest) return;

    const palette = resolveAlebrijePalette(target.archetype);
    const rate =
      Number.isFinite(target.wingBeatRate) && target.wingBeatRate > 0 ? target.wingBeatRate : 5.2;
    const flapPeriod = Math.max(0.11, Math.min(0.32, 1 / rate));
    const pulseDur = Math.min(0.28, flapPeriod * 1.15);
    const wingGain = 0.048 * atten;
    const noteGain = palette.flybyVol * atten;

    try {
      scheduleWingSweep(now, pulseDur, wingGain, palette.sweep, dest);
      scheduleWingSweep(now + flapPeriod, pulseDur * 0.92, wingGain * 0.76, palette.sweep, dest);
      playAlebrijeVoice(
        palette.voice,
        midi(palette.notes[0]),
        now + 0.03,
        palette.dur * 0.75,
        noteGain,
        dest,
      );
      playAlebrijeVoice(
        palette.voice,
        midi(palette.notes[2]),
        now + 0.03 + flapPeriod * 0.75,
        palette.dur * 0.9,
        noteGain * 0.85,
        dest,
      );
      alebrijeTimers.set(
        target.id,
        now + ALEBRIJE_FLYBY_COOLDOWN_MIN_SEC + Math.random() * ALEBRIJE_FLYBY_COOLDOWN_SPAN_SEC,
      );
    } finally {
      finishPannedDest(dest);
    }
  }

  // --------------------------------------------------------------------------
  // SOFT SURFACE-AWARE PLAYER FOOTSTEPS ("발자국 소리 작게 낫으면 좋겠어 내가 걸을때")
  // --------------------------------------------------------------------------
  function playFootstep(placeName = '', running = false) {
    if (sfxVolume <= 0 || !ctx || ctx.state !== 'running' || !noiseBuffer) return;
    const now = ctx.currentTime;
    const surf = classifySurface(placeName);
    footLeft = !footLeft;
    const pitchVar = (footLeft ? 0.96 : 1.04) * (0.96 + Math.random() * 0.08);
    // Deliberately quiet & gentle volume so footsteps feel crisp yet delicate!
    const vol = running ? 0.058 : 0.038;

    // 1. Soft textured contact brush (noise burst filtered by surface material)
    const surface = FOOTSTEP_SURFACES[surf] ?? FOOTSTEP_SURFACES.stone;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const filt = ctx.createBiquadFilter();
    filt.type = surface.filterType;
    filt.frequency.value = surface.freq * pitchVar;
    if (surface.q !== undefined) filt.Q.value = surface.q;
    const g = createGainEnvelope(now, vol * surface.gainScale, surface.attackDur, surface.endDur);

    const pan = footLeft ? -0.09 : 0.09;
    const dest = makePannedDest(sfxBus, pan, surf === 'cave' ? 0.42 : 0.08);
    src.connect(filt).connect(g).connect(dest);
    registerVoice(dest, [src], [filt, g], now + 0.12);
    src.start(now, Math.random() * 0.6, 0.12);

    // 2. Subtle quiet woody/stony heel body thump
    const thump = ctx.createOscillator();
    thump.type = 'sine';
    const baseFreq = surf === 'wood' ? 128 : surf === 'marble' ? 210 : 155;
    thump.frequency.setValueAtTime(baseFreq * pitchVar, now);
    thump.frequency.exponentialRampToValueAtTime(52, now + 0.05);
    const tg = createGainEnvelope(now, vol * 0.65, 0.005, 0.052);
    thump.connect(tg).connect(dest);
    registerVoice(dest, [thump], [tg], now + 0.065);
    thump.start(now);
    thump.stop(now + 0.065);
    finishPannedDest(dest);
  }

  function stepMovement(distanceMoved, placeName, running) {
    if (distanceMoved <= 0.0005) return;
    footstepDist += distanceMoved;
    const stride = running ? 0.9 : 0.72;
    if (footstepDist >= stride) {
      footstepDist %= stride;
      playFootstep(placeName, running);
    }
  }

  // --------------------------------------------------------------------------
  // MAIN FRAME UPDATE: SPATIAL INVISIBLE SPEAKERS + NPC PROXIMITY SCHEDULING
  // --------------------------------------------------------------------------
  function update(dt, listener, agents, alebrijes = null) {
    if (ctx?.state !== 'running' || !listener) return;
    const now = ctx.currentTime;
    reclaimStaleLeases(now);

    const lx = Number.isFinite(listener.x) ? listener.x : 0;
    const lnorth = Number.isFinite(listener.north) ? listener.north : 0;
    const lfloor = Number.isFinite(listener.floor) ? listener.floor : 0;
    const lyaw = Number.isFinite(listener.yaw) ? listener.yaw : 0;

    const activeSpeakers = getActiveSpeakers();

    const poseChanged =
      !listenerPoseValid ||
      lx !== lastListenerPose.x ||
      lnorth !== lastListenerPose.north ||
      lfloor !== lastListenerPose.floor ||
      lyaw !== lastListenerPose.yaw;

    // 1. Evaluate invisible spatial speakers only when listener pose or district speaker data changes
    if (poseChanged) {
      lastListenerPose.x = lx;
      lastListenerPose.north = lnorth;
      lastListenerPose.floor = lfloor;
      lastListenerPose.yaw = lyaw;
      listenerPoseValid = true;

      evaluateSpeakersInto(lastListenerPose, activeSpeakers, speakerEval);
      const { topIdx0, topWeight0, topIdx1, topWeight1, totalW, presence, panSums } = speakerEval;

      const region = regionAt(lx, lnorth, lfloor);
      const regionName =
        region?.[0] ?? (typeof listener.regionName === 'string' ? listener.regionName : '');
      if (regionName !== lastRegionName) {
        lastRegionName = regionName;
        listenerEnclosed = isEnclosedLocation({ regionName });
        targetCathedralMix = isGothicHallRegion(regionName) ? 1 : 0;
      }
      const bedThemeKey = regionName ? resolveDistrictAmbientTheme(regionName, lfloor) : '';
      const bedIdx = bedThemeKey ? (THEME_INDEX[bedThemeKey] ?? -1) : -1;
      const bedGain = bedIdx >= 0 && presence < 1 ? AMBIENT_BED_GAIN * (1 - presence) : 0;

      activeSpeakerName = speakerEval.activeSpeaker;
      activeThemeName = speakerEval.activeTheme || (bedGain > 0 ? bedThemeKey : '');

      for (let i = 0; i < themeEntries.length; i++) {
        const st = themeEntries[i];
        let weight = 0;
        if (i === topIdx0) weight = topWeight0;
        else if (i === topIdx1) weight = topWeight1;
        const spkGain = weight > 0 && totalW > 0.001 ? presence * (weight / totalW) : 0;
        const spkPan = spkGain > 0 ? panSums[i] / Math.max(0.001, weight) : 0;
        const extraBed = i === bedIdx ? bedGain : 0;
        const combinedGain = spkGain + extraBed;
        if (combinedGain > 0) {
          st.targetGain = combinedGain;
          st.targetPan = spkGain > 0 ? (spkPan * spkGain) / combinedGain : 0;
        } else {
          st.targetGain = 0;
          st.targetPan = 0;
        }
      }
    }

    const musicAudible = !muted && musicVolume > 0;
    const smooth = 1 - Math.exp(-dt * 3.6);
    if (cathedralMix !== targetCathedralMix) {
      if (targetCathedralMix > 0) ensureCathedralReverbBus();
      const reverbSmooth = 1 - Math.exp(-dt * 2.4);
      cathedralMix += (targetCathedralMix - cathedralMix) * reverbSmooth;
      if (Math.abs(cathedralMix - targetCathedralMix) < 1e-3) {
        cathedralMix = targetCathedralMix;
      }
      const targetBgm = targetMusicGain();
      bgmReverbSend?.gain.setTargetAtTime(targetParkBgmReverbGain(targetBgm), now, 0.08);
      bgmCathedralSend?.gain.setTargetAtTime(targetCathedralBgmReverbGain(targetBgm), now, 0.08);
      sfxReverbSend?.gain.setTargetAtTime(targetParkSfxReverbGain(), now, 0.08);
      sfxCathedralSend?.gain.setTargetAtTime(targetCathedralSfxReverbGain(), now, 0.08);
    }
    for (let i = 0; i < themeEntries.length; i++) {
      const st = themeEntries[i];
      st.gain += (st.targetGain - st.gain) * smooth;
      if (st.targetGain === 0 && st.gain < 0.005) st.gain = 0;
      st.pan += (st.targetPan - st.pan) * smooth;

      // Lookahead note scheduler (~140ms ahead) for zero-jitter theme-park music!
      if (st.nextTime < now - 0.15) st.nextTime = now + 0.04;
      while (st.nextTime < now + 0.14) {
        if (musicAudible) {
          scheduleThemeStep(st.key, st, st.nextTime);
        }
        st.step = (st.step + 1) % st.steps;
        st.nextTime += st.stepDur;
      }
    }

    // 2. Update Proximity NPC Instrument & Ambient Character Audio on pose change or 0.08s cadence!
    if (sfxVolume > 0) {
      const stepDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
      npcScanElapsed += stepDt;
      if (poseChanged || npcScanElapsed >= NPC_SCAN_CADENCE_SEC) {
        npcScanElapsed = 0;
        updateNpcs(lastListenerPose, agents, now, listenerEnclosed, lastRegionName ?? '');
      }
      if (alebrijes && typeof alebrijes.queryNearestAudioTarget === 'function') {
        alebrijeScanElapsed += stepDt;
        if (alebrijeScanElapsed >= ALEBRIJE_SCAN_CADENCE_SEC) {
          alebrijeScanElapsed = 0;
          updateAlebrijes(lastListenerPose, alebrijes, now, listenerEnclosed);
        }
      }
    } else {
      applyEnsembleDuck(1, now);
      npcScanElapsed = NPC_SCAN_CADENCE_SEC;
      alebrijeScanElapsed = ALEBRIJE_SCAN_CADENCE_SEC;
    }
  }

  // --------------------------------------------------------------------------
  // EVENT CELEBRATION CHIMES & TROLLEY BELLS
  // --------------------------------------------------------------------------
  function playNotes(
    notes = [293.66, 369.99, 440.0, 587.33],
    wave = 'celesta',
    step = 0.068,
    dur = 0.85,
  ) {
    if (sfxVolume <= 0) return;
    const c = ensureContext();
    if (!c) return;
    const now = c.currentTime + 0.01;
    const dest = makePannedDest(sfxBus, 0, 0.35);
    notes.forEach((freq, i) => {
      if (wave === 'celesta' || wave === 'sine') playCelesta(freq, now + i * step, dur, 0.14, dest);
      else playNylonGuitar(freq, now + i * step, dur, 0.16, dest);
    });
    finishPannedDest(dest);
  }

  function playBell() {
    playNotes([783.99, 1046.5], 'celesta', 0.13, 0.95);
  }

  function playNpcTalkChime(soundKind, pan = 0, gainScale = 1) {
    if (sfxVolume <= 0) return;
    const scale = Number.isFinite(gainScale) ? Math.max(0, Math.min(1, gainScale)) : 1;
    if (scale <= 0) return;
    const c = ensureContext();
    if (!c) return;
    const safePan = Number.isFinite(pan) ? pan : 0;
    const dest = makePannedDest(sfxBus, safePan, 0.35);
    if (!dest) return;
    const now = c.currentTime + 0.01;
    const kind = soundKind === 'marigold' ? 'maracas' : soundKind;

    try {
      if (kind === 'guitar') {
        playNylonGuitar(midi(62), now, 0.72, 0.18 * scale, dest);
        playNylonGuitar(midi(66), now + 0.055, 0.68, 0.16 * scale, dest);
        playNylonGuitar(midi(69), now + 0.11, 0.64, 0.16 * scale, dest);
        playNylonGuitar(midi(74), now + 0.165, 0.85, 0.19 * scale, dest);
      } else if (kind === 'violin') {
        playViolin(midi(69), now, 0.36, 0.15 * scale, dest);
        playViolin(midi(73), now + 0.11, 0.42, 0.16 * scale, dest);
        playViolin(midi(76), now + 0.22, 0.56, 0.17 * scale, dest);
      } else if (kind === 'trumpet') {
        playTrumpet(midi(74), now, 0.24, 0.15 * scale, dest);
        playTrumpet(midi(78), now + 0.1, 0.26, 0.15 * scale, dest);
        playTrumpet(midi(81), now + 0.2, 0.48, 0.17 * scale, dest);
        playTrumpet(midi(77), now + 0.21, 0.44, 0.09 * scale, dest);
      } else if (kind === 'accordion') {
        playAccordion(midi(62), now, 0.52, 0.14 * scale, dest);
        playAccordion(midi(66), now + 0.04, 0.48, 0.12 * scale, dest);
        playAccordion(midi(69), now + 0.08, 0.54, 0.13 * scale, dest);
      } else if (kind === 'singer') {
        playSingerVoice(midi(69), now, 0.44, 0.16 * scale, dest);
        playSingerVoice(midi(74), now + 0.16, 0.58, 0.17 * scale, dest);
      } else if (kind === 'maracas') {
        playShaker(now, 0.16 * scale, dest, 5400);
        playShaker(now + 0.09, 0.13 * scale, dest, 6400);
        playCelesta(midi(86), now + 0.05, 0.42, 0.11 * scale, dest);
        playCelesta(midi(90), now + 0.14, 0.48, 0.12 * scale, dest);
      } else if (kind === 'coffee') {
        if (noiseBuffer) {
          const src = c.createBufferSource();
          src.buffer = noiseBuffer;
          const bp = c.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.setValueAtTime(2600, now);
          bp.frequency.linearRampToValueAtTime(1800, now + 0.34);
          bp.Q.value = 1.8;
          const g = createGainEnvelope(now, 0.085 * scale, 0.06, 0.36);
          src.connect(bp).connect(g).connect(dest);
          registerVoice(dest, [src], [bp, g], now + 0.4);
          src.start(now, Math.random() * 0.4, 0.4);
        }
        playCelesta(2680, now + 0.06, 0.18, 0.11 * scale, dest);
        playCelesta(3420, now + 0.14, 0.22, 0.09 * scale, dest);
      } else if (kind === 'conductor') {
        playCelesta(midi(83), now, 0.62, 0.15 * scale, dest);
        playCelesta(midi(88), now + 0.13, 0.78, 0.15 * scale, dest);
        playAccordion(midi(74), now + 0.04, 0.42, 0.07 * scale, dest);
      } else if (kind === 'market') {
        playCelesta(midi(84), now, 0.24, 0.14 * scale, dest);
        playCelesta(midi(91), now + 0.09, 0.48, 0.15 * scale, dest);
      } else if (kind === 'crystal') {
        playCelesta(midi(78), now, 0.85, 0.12 * scale, dest);
        playCelesta(midi(85), now + 0.08, 0.92, 0.12 * scale, dest);
        playCelesta(midi(90), now + 0.16, 1.05, 0.13 * scale, dest);
      } else if (kind === 'lantern') {
        playMarimba(midi(69), now, 0.42, 0.11 * scale, dest);
        playCelesta(midi(76), now + 0.07, 0.68, 0.12 * scale, dest);
        playCelesta(midi(81), now + 0.15, 0.78, 0.13 * scale, dest);
      } else if (kind === 'coach') {
        playShaker(now, 0.14 * scale, dest, 3400);
        playCelesta(midi(86), now + 0.05, 0.22, 0.12 * scale, dest);
        playCelesta(midi(91), now + 0.14, 0.34, 0.13 * scale, dest);
      } else {
        playMarimba(midi(74), now, 0.32, 0.13 * scale, dest);
        playMarimba(midi(78), now + 0.075, 0.34, 0.13 * scale, dest);
        playMarimba(midi(81), now + 0.15, 0.42, 0.14 * scale, dest);
      }
    } finally {
      finishPannedDest(dest);
    }
  }

  function playAlebrijeSwoop(pan = 0, archetype = null, gainScale = 1) {
    if (sfxVolume <= 0) return;
    const scale = Number.isFinite(gainScale) ? Math.max(0, Math.min(1, gainScale)) : 1;
    if (scale <= 0) return;
    const c = ensureContext();
    if (!c) return;
    const safePan = Number.isFinite(pan) ? pan : 0;
    const dest = makePannedDest(sfxBus, safePan, 0.42);
    if (!dest) return;
    const now = c.currentTime + 0.01;
    const palette = resolveAlebrijePalette(archetype);

    try {
      scheduleWingSweep(now, 0.66, 0.14 * scale, palette.sweep, dest);

      const { voice, notes, step, dur, vol } = palette;
      for (let i = 0; i < notes.length; i++) {
        playAlebrijeVoice(
          voice,
          midi(notes[i]),
          now + 0.04 + i * step,
          dur + i * 0.08,
          (i === 1 || i === 2 ? vol * 1.04 : vol) * scale,
          dest,
        );
      }
    } finally {
      finishPannedDest(dest);
    }
  }

  function playAlebrijeChime(pan = 0, archetype = null, gainScale = 1) {
    if (sfxVolume <= 0) return;
    const scale = Number.isFinite(gainScale) ? Math.max(0, Math.min(1, gainScale)) : 1;
    if (scale <= 0) return;
    const c = ensureContext();
    if (!c) return;
    const safePan = Number.isFinite(pan) ? pan : 0;
    const dest = makePannedDest(sfxBus, safePan, 0.36);
    if (!dest) return;
    const now = c.currentTime + 0.01;
    const palette = resolveAlebrijePalette(archetype);

    try {
      const { voice, notes, step, dur, vol } = palette;
      const count = Math.min(3, notes.length);
      for (let i = 0; i < count; i++) {
        playAlebrijeVoice(
          voice,
          midi(notes[i]),
          now + i * (step * 0.85),
          dur * 0.65 + i * 0.05,
          vol * 0.72 * scale,
          dest,
        );
      }
    } finally {
      finishPannedDest(dest);
    }
  }

  function playChatAlert(kind = 'dm') {
    if (ctx?.state !== 'running' || !alertBus) return false;
    const now = ctx.currentTime + 0.01;
    if (kind === 'public') {
      playCelesta(659.25, now, 0.38, 0.085, alertBus);
    } else {
      const notes = kind === 'mention' ? [659.25, 880.0] : [587.33, 880.0];
      notes.forEach((freq, i) => {
        playCelesta(freq, now + i * 0.09, 0.55, 0.14, alertBus);
      });
    }
    return true;
  }

  function playRingAlert() {
    if (ctx?.state !== 'running' || !alertBus) return false;
    const now = ctx.currentTime + 0.01;
    const notes = [659.25, 880.0, 1046.5];
    notes.forEach((freq, i) => {
      playCelesta(freq, now + i * 0.1, 0.65, 0.14, alertBus);
    });
    return true;
  }

  function playHandRaiseAlert() {
    if (ctx?.state !== 'running' || !alertBus) return false;
    const now = ctx.currentTime + 0.01;
    const notes = [523.25, 659.25];
    notes.forEach((freq, i) => {
      playCelesta(freq, now + i * 0.085, 0.48, 0.11, alertBus);
    });
    return true;
  }

  function playPresenceAlert(kind = 'join') {
    if (ctx?.state !== 'running' || !alertBus) return false;
    const now = ctx.currentTime + 0.01;
    if (kind === 'leave') {
      playCelesta(523.25, now, 0.32, 0.055, alertBus);
    } else {
      playCelesta(783.99, now, 0.36, 0.065, alertBus);
    }
    return true;
  }

  async function setOutputDevice(deviceId) {
    selectedOutputDeviceId = typeof deviceId === 'string' ? deviceId : '';
    if (!ctx) {
      const supported = supportsAudioOutputSelection(null);
      return {
        supported,
        deviceId: supported ? selectedOutputDeviceId : '',
        fallback: false,
      };
    }
    return applyOutputDevice(ctx);
  }

  async function playTestTone() {
    const c = ensureContext();
    if (!c) return false;
    if (selectedOutputDeviceId && appliedOutputDeviceId !== selectedOutputDeviceId) {
      await applyOutputDevice(c);
    }
    if (c.state === 'suspended' && typeof c.resume === 'function') {
      try {
        await c.resume();
      } catch {
        // Continue attempting to schedule tone if resume resolves later.
      }
    }
    const notes = [523.25, 659.25, 783.99];
    const now = c.currentTime + 0.02;
    notes.forEach((freq, index) => {
      const start = now + index * 0.11;
      const dur = 0.24;
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.18, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      osc.connect(gain).connect(c.destination);
      osc.onended = () => {
        osc.onended = null;
        safeDisconnect(osc);
        safeDisconnect(gain);
      };
      osc.start(start);
      osc.stop(start + dur + 0.02);
    });
    return true;
  }

  function setMuted(nextMuted) {
    muted = Boolean(nextMuted);
    if (ctx) {
      const targetBgm = targetMusicGain();
      bgmBus?.gain.setTargetAtTime(targetBgm, ctx.currentTime, 0.05);
      bgmReverbSend?.gain.setTargetAtTime(
        targetParkBgmReverbGain(targetBgm),
        ctx.currentTime,
        0.05,
      );
      if (cathedralMix > 0) {
        bgmCathedralSend?.gain.setTargetAtTime(
          targetCathedralBgmReverbGain(targetBgm),
          ctx.currentTime,
          0.05,
        );
      }
    }
    notifyStateChange();
    return muted;
  }

  function setMusicVolume(level) {
    musicVolume = clampVolume(level, musicVolume);
    if (ctx && !muted) {
      const targetBgm = targetMusicGain();
      bgmBus?.gain.setTargetAtTime(targetBgm, ctx.currentTime, 0.05);
      bgmReverbSend?.gain.setTargetAtTime(
        targetParkBgmReverbGain(targetBgm),
        ctx.currentTime,
        0.05,
      );
      if (cathedralMix > 0) {
        bgmCathedralSend?.gain.setTargetAtTime(
          targetCathedralBgmReverbGain(targetBgm),
          ctx.currentTime,
          0.05,
        );
      }
    }
    return musicVolume;
  }

  function setVoiceDucking(active) {
    const next = Boolean(active);
    if (voiceDucking === next) return voiceDucking;
    voiceDucking = next;
    if (ctx && !muted) {
      const targetBgm = targetMusicGain();
      const timeConstant = voiceDucking ? VOICE_DUCK_ATTACK_SEC : VOICE_DUCK_RELEASE_SEC;
      bgmBus?.gain.setTargetAtTime(targetBgm, ctx.currentTime, timeConstant);
      bgmReverbSend?.gain.setTargetAtTime(
        targetParkBgmReverbGain(targetBgm),
        ctx.currentTime,
        timeConstant,
      );
      if (cathedralMix > 0) {
        bgmCathedralSend?.gain.setTargetAtTime(
          targetCathedralBgmReverbGain(targetBgm),
          ctx.currentTime,
          timeConstant,
        );
      }
    }
    return voiceDucking;
  }

  function setSfxVolume(level) {
    sfxVolume = clampVolume(level, sfxVolume);
    if (ctx) {
      sfxBus?.gain.setTargetAtTime(0.72 * sfxVolume, ctx.currentTime, 0.05);
      npcBus?.gain.setTargetAtTime(0.56 * sfxVolume, ctx.currentTime, 0.05);
      sfxReverbSend?.gain.setTargetAtTime(targetParkSfxReverbGain(), ctx.currentTime, 0.05);
      if (cathedralMix > 0) {
        sfxCathedralSend?.gain.setTargetAtTime(
          targetCathedralSfxReverbGain(),
          ctx.currentTime,
          0.05,
        );
      }
    }
    if (sfxVolume <= 0) {
      applyEnsembleDuck(1, ctx?.currentTime ?? 0);
    }
    return sfxVolume;
  }

  function toggleMute() {
    const wasRunning = ctx?.state === 'running';
    if (!wasRunning) {
      ensureContext();
      return setMuted(false);
    }
    return setMuted(!muted);
  }
  function unlock() {
    ensureContext();
  }

  function suspend() {
    for (let i = 0; i < themeEntries.length; i++) {
      const st = themeEntries[i];
      st.gain = 0;
      st.targetGain = 0;
      st.pan = 0;
      st.targetPan = 0;
    }
    npcTimers.clear();
    ensembleClocks.clear();
    alebrijeTimers.clear();
    applyEnsembleDuck(1, ctx?.currentTime ?? 0);
    footstepDist = 0;
    activeSpeakerName = '';
    activeThemeName = '';
    listenerPoseValid = false;
    lastRegionName = null;
    listenerEnclosed = false;
    targetCathedralMix = 0;
    if (cathedralMix > 0) {
      cathedralMix = 0;
      if (ctx) {
        const now = ctx.currentTime;
        const targetBgm = targetMusicGain();
        bgmReverbSend?.gain.setTargetAtTime(targetParkBgmReverbGain(targetBgm), now, 0.05);
        bgmCathedralSend?.gain.setTargetAtTime(0, now, 0.05);
        sfxReverbSend?.gain.setTargetAtTime(targetParkSfxReverbGain(), now, 0.05);
        sfxCathedralSend?.gain.setTargetAtTime(0, now, 0.05);
      }
    }
    npcScanElapsed = 0;
    alebrijeScanElapsed = 0;
    if (
      ctx &&
      ctx.state !== 'suspended' &&
      ctx.state !== 'closed' &&
      typeof ctx.suspend === 'function'
    ) {
      void ctx.suspend().then(notifyStateChange, notifyStateChange);
    }
    notifyStateChange();
  }

  return {
    unlock,
    suspend,
    update,
    stepMovement,
    playNotes,
    playBell,
    playNpcTalkChime,
    playAlebrijeSwoop,
    playAlebrijeChime,
    playChatAlert,
    playRingAlert,
    playHandRaiseAlert,
    playPresenceAlert,
    playTestTone,
    setOutputDevice,
    setMuted,
    setMusicVolume,
    setVoiceDucking,
    setSfxVolume,
    toggleMute,
    onStateChange,
    onNpcPhrase,
    get supportsOutputDevice() {
      return supportsAudioOutputSelection(ctx);
    },
    get outputDeviceId() {
      return selectedOutputDeviceId;
    },
    get active() {
      return isActive();
    },
    get muted() {
      return muted;
    },
    get voiceDucking() {
      return voiceDucking;
    },
    get musicVolume() {
      return musicVolume;
    },
    get sfxVolume() {
      return sfxVolume;
    },
    get activeSpeaker() {
      return activeSpeakerName;
    },
    get activeTheme() {
      return activeThemeName;
    },
    get cathedralReverbMix() {
      return cathedralMix;
    },
    get speakerCount() {
      return speakerDefs.length;
    },
  };
}
