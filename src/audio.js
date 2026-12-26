import { speakers as speakerDefs } from '../shared/navigation.js';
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
const SPEAKER_VERTICAL_WEIGHT = 2.0;
export const NPC_AUDIO_MAX_DIST = 4.5;
export const NPC_AUDIO_REF_DIST = 0.8;
const NPC_VERTICAL_WEIGHT = 2.0;

function powerAttenuation(distance, maxDist, refDist) {
  if (distance >= maxDist) return 0;
  if (distance <= refDist) return 1;
  const span = Math.max(0.001, maxDist - refDist);
  const u = 1 - (distance - refDist) / span;
  return u ** 2.2;
}

function listenerRightVector(yaw = 0) {
  const angle = yaw ?? 0;
  return {
    rightX: Math.cos(angle),
    rightN: -Math.sin(angle),
  };
}

function projectSpatialSource(listener, source, verticalWeight, basis) {
  const dx = source.x - listener.x;
  const dn = source.north - listener.north;
  const df = (source.floor - listener.floor) * verticalWeight;
  const distance = Math.hypot(dx, dn, df);
  const horiz = Math.max(0.01, Math.hypot(dx, dn));
  const panRatio = (dx * basis.rightX + dn * basis.rightN) / horiz;
  return { distance, panRatio };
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

export function evaluateSpeakers(listener, speakers = speakerDefs) {
  const basis = listenerRightVector(listener.yaw);

  const themeWeight = {};
  const themePanSum = {};
  let nearestDist = Infinity;
  let nearestSpk = null;

  for (const spk of speakers) {
    const { distance: d, panRatio } = projectSpatialSource(
      listener,
      spk,
      SPEAKER_VERTICAL_WEIGHT,
      basis,
    );
    const radius = spk.radius ?? DEFAULT_SPEAKER_RADIUS;
    const refDist = spk.refDist ?? DEFAULT_SPEAKER_REF_DIST;
    const atten = speakerAttenuation(d, radius, refDist);
    if (atten <= 0) continue;

    if (d < nearestDist) {
      nearestDist = d;
      nearestSpk = spk;
    }

    const w = atten * (spk.volume ?? 1.0);
    const pan = panRatio * Math.min(0.65, (d / Math.max(0.5, refDist * 1.6)) * 0.65);
    themeWeight[spk.theme] = (themeWeight[spk.theme] ?? 0) + w;
    themePanSum[spk.theme] = (themePanSum[spk.theme] ?? 0) + pan * w;
  }

  const ranked = Object.entries(themeWeight).sort((a, b) => b[1] - a[1]);
  const top2 = ranked.slice(0, 2);
  const totalW = top2.reduce((acc, [, w]) => acc + w, 0);
  const presence = Math.min(1.0, totalW);

  return {
    top2,
    totalW,
    presence,
    themePanSum,
    activeSpeaker: nearestSpk?.name ?? '',
    activeTheme: nearestSpk?.theme ?? '',
  };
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
  let noiseBuffer = null;
  let muted = false;
  let lastActive = false;
  const stateListeners = new Set();
  let musicVolume = 1;
  let sfxVolume = 1;
  let selectedOutputDeviceId = '';
  let appliedOutputDeviceId = '';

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

  function clampVolume(level, fallback) {
    const num = Number(level);
    return Number.isFinite(num) ? Math.max(0, Math.min(1, num)) : fallback;
  }

  // Per-theme smooth crossfade state (all 8 themes, starting silent until near a speaker)
  const themeState = {};
  for (const key of Object.keys(THEMES)) {
    themeState[key] = {
      gain: 0.0,
      targetGain: 0.0,
      pan: 0.0,
      targetPan: 0.0,
      step: 0,
      nextTime: 0,
    };
  }

  // Per-NPC proximity sound timers
  const npcTimers = new Map();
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

  function safeDisconnect(node) {
    if (!node || typeof node.disconnect !== 'function') return;
    try {
      node.disconnect();
    } catch {
      // Ignore already-disconnected errors in strict/mocked AudioContexts
    }
  }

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

  function reclaimStaleLeases(now) {
    if (activeLeases.size === 0) return;
    for (const lease of Array.from(activeLeases)) {
      if (!lease.sealed) continue;
      if (lease.activeSources <= 0) {
        releaseLease(lease);
      } else if (now > lease.maxEndTime + FALLBACK_GRACE_SEC) {
        for (const cleanup of Array.from(lease.cleanups)) {
          cleanup();
        }
        if (activeLeases.has(lease)) {
          releaseLease(lease);
        }
      }
    }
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

      bgmBus = ctx.createGain();
      bgmBus.gain.value = muted ? 0.0 : 0.34 * musicVolume; // pleasant lush park background music level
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
      bgmReverbSend.gain.value = muted ? 0.0 : 0.34 * musicVolume;
      bgmReverbSend.connect(convolver);
      sfxReverbSend = ctx.createGain();
      sfxReverbSend.gain.value = 0.34 * sfxVolume;
      sfxReverbSend.connect(convolver);

      noiseBuffer = createNoiseBuffer(ctx, 1.2);
      const now = ctx.currentTime + 0.05;
      for (const st of Object.values(themeState)) st.nextTime = now;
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

  function makePannedDest(bus, pan = 0, reverbAmt = 0.25) {
    if (!ctx) return null;
    reclaimStaleLeases(ctx.currentTime);

    const targetReverbSend = bus === bgmBus ? bgmReverbSend : sfxReverbSend;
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
      }
      lease.connected = true;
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

  function playVoiceByName(name, freq, time, dur, vol, dest) {
    if (name === 'trumpet') playTrumpet(freq, time, dur, vol * 0.72, dest);
    else if (name === 'celesta') playCelesta(freq, time, dur * 1.45, vol * 0.92, dest);
    else if (name === 'marimba') playMarimba(freq, time, dur * 0.95, vol * 1.05, dest);
    else if (name === 'accordion') playAccordion(freq, time, dur, vol * 0.62, dest);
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

    const dest = makePannedDest(bgmBus, st.pan, 0.35);
    const bassNote = t.bass[idx];
    if (bassNote) {
      playGuitarron(midi(bassNote), time, stepDur * 2.1, 0.24 * g, dest);
    }

    const chord = t.chords[idx];
    if (chord) {
      // Mexican acoustic vihuela/guitar gentle arpeggiated strum!
      chord.forEach((n, ci) => {
        playNylonGuitar(midi(n), time + ci * 0.018, stepDur * 1.85, 0.095 * g, dest);
      });
      // Soft carousel accordion pad on downbeats for amusement-park warmth
      if (t.padVoice && idx % (t.meter * 2) === 0) {
        playAccordion(midi(chord[0] - 12), time, stepDur * t.meter * 1.9, 0.055 * g, dest);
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

  function triggerNpcPhrase(agent, soundKind, gainAmt, pan, now) {
    const dest = makePannedDest(npcBus, pan, 0.3);
    const st = npcTimers.get(agent.def.id);
    const step = st.cursor++;

    try {
      if (soundKind === 'guitar') {
        const riff = NPC_RIFFS.guitar[step % NPC_RIFFS.guitar.length];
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

  function updateNpcs(listener, agents, now) {
    if (!agents?.length) return;
    const basis = listenerRightVector(listener.yaw);

    // Rank nearby NPCs within a very tight 4.5m proximity bubble
    const near = [];
    for (const a of agents) {
      const { distance: d, panRatio } = projectSpatialSource(
        listener,
        a,
        NPC_VERTICAL_WEIGHT,
        basis,
      );
      const atten = npcAttenuation(d);
      if (atten >= 0.03) {
        near.push({ a, d, pan: panRatio * 0.78, atten });
      }
    }
    near.sort((u, v) => u.d - v.d);

    for (let i = 0; i < Math.min(3, near.length); i++) {
      const { a, pan, atten } = near[i];
      let st = npcTimers.get(a.def.id);
      if (!st) {
        st = { next: now + Math.random() * 0.35, cursor: Math.floor(Math.random() * 8) };
        npcTimers.set(a.def.id, st);
      }
      if (now >= st.next) {
        const kind = inferNpcSound(a.def);
        const interval = triggerNpcPhrase(a, kind, atten, pan, now);
        st.next = now + interval;
      }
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
  function update(dt, listener, agents) {
    if (ctx?.state !== 'running' || !listener) return;
    const now = ctx.currentTime;
    reclaimStaleLeases(now);

    // 1. Evaluate all 36 INVISIBLE spatial speakers with tight local range (silent outside!)
    const { top2, totalW, presence, themePanSum, activeSpeaker, activeTheme } = evaluateSpeakers(
      listener,
      speakerDefs,
    );

    activeSpeakerName = activeSpeaker;
    activeThemeName = activeTheme;

    const musicAudible = !muted && musicVolume > 0;
    for (const [key, st] of Object.entries(themeState)) {
      const match = top2.find(([k]) => k === key);
      if (match && totalW > 0.001) {
        const share = match[1] / totalW;
        st.targetGain = presence * share;
        st.targetPan = (themePanSum[key] ?? 0) / Math.max(0.001, match[1]);
      } else {
        st.targetGain = 0;
        st.targetPan = 0;
      }
      const smooth = 1 - Math.exp(-dt * 3.6);
      st.gain += (st.targetGain - st.gain) * smooth;
      if (st.targetGain === 0 && st.gain < 0.005) st.gain = 0;
      st.pan += (st.targetPan - st.pan) * smooth;

      // Lookahead note scheduler (~140ms ahead) for zero-jitter theme-park music!
      const stepDur = (60 / THEMES[key].bpm) * 0.5;
      if (st.nextTime < now - 0.15) st.nextTime = now + 0.04;
      while (st.nextTime < now + 0.14) {
        if (musicAudible) {
          scheduleThemeStep(key, st, st.nextTime);
        }
        st.step = (st.step + 1) % THEMES[key].steps;
        st.nextTime += stepDur;
      }
    }

    // 2. Update Proximity NPC Instrument & Ambient Character Audio!
    if (sfxVolume > 0) {
      updateNpcs(listener, agents, now);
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
      const targetBgm = muted ? 0.0 : 0.34 * musicVolume;
      bgmBus?.gain.setTargetAtTime(targetBgm, ctx.currentTime, 0.05);
      bgmReverbSend?.gain.setTargetAtTime(targetBgm, ctx.currentTime, 0.05);
    }
    notifyStateChange();
    return muted;
  }

  function setMusicVolume(level) {
    musicVolume = clampVolume(level, musicVolume);
    if (ctx && !muted) {
      const targetBgm = 0.34 * musicVolume;
      bgmBus?.gain.setTargetAtTime(targetBgm, ctx.currentTime, 0.05);
      bgmReverbSend?.gain.setTargetAtTime(targetBgm, ctx.currentTime, 0.05);
    }
    return musicVolume;
  }

  function setSfxVolume(level) {
    sfxVolume = clampVolume(level, sfxVolume);
    if (ctx) {
      sfxBus?.gain.setTargetAtTime(0.72 * sfxVolume, ctx.currentTime, 0.05);
      npcBus?.gain.setTargetAtTime(0.56 * sfxVolume, ctx.currentTime, 0.05);
      sfxReverbSend?.gain.setTargetAtTime(0.34 * sfxVolume, ctx.currentTime, 0.05);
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
    for (const st of Object.values(themeState)) {
      st.gain = 0;
      st.targetGain = 0;
      st.pan = 0;
      st.targetPan = 0;
    }
    npcTimers.clear();
    footstepDist = 0;
    activeSpeakerName = '';
    activeThemeName = '';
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
    playChatAlert,
    playRingAlert,
    playHandRaiseAlert,
    playPresenceAlert,
    playTestTone,
    setOutputDevice,
    setMuted,
    setMusicVolume,
    setSfxVolume,
    toggleMute,
    onStateChange,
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
    get speakerCount() {
      return speakerDefs.length;
    },
  };
}
