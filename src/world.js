import * as THREE from 'three';
import { DRACO_GLTF_CONFIG, DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import {
  alebrijes as alebrijeDefs,
  benchCount,
  benches as benchDefs,
  canStand,
  clipCameraSegment,
  doorwayCount,
  eventCount,
  floorAt,
  meetingScreens as meetingScreenDefs,
  npcs as npcDefs,
  overlays as overlayDefs,
  spots as spotDefs,
} from '../shared/navigation.js';
import {
  clampCameraZoomDistance,
  clampLookSensitivity,
  clampPhotoFov,
  computeLookDelta,
  DEFAULT_CAMERA_ZOOM_DISTANCE,
  DEFAULT_INVERT_Y,
  DEFAULT_LOOK_SENSITIVITY,
  stepCameraZoom,
} from './camera-settings.js';
import { GLB_BYTES, GLB_URL } from './city-glb-meta.js';
import { readWebglRendererInfo } from './diagnostics.js';
import { resolveGraphicsSettings, scaleParticleCount } from './graphics.js';
import { getLocale } from './i18n-core.js';
import { createSingleFlightLoader } from './lazy-loader.js';
import { beginNameplateFrame, flushNameplateFrame } from './nameplate.js';
import {
  createFireworks,
  createFountainSparkles,
  createSkyLanterns,
  createWonderlandFireflies,
} from './particles.js';
import { sharedSlideImageLoader } from './slide-image-loader.js';
import {
  shouldShowVoiceRangeHalo,
  VOICE_HALO_INNER_RADIUS,
  VOICE_HALO_OUTER_RADIUS,
} from './voice-halo-config.js';

const EYE_HEIGHT = 1.64;
const SIT_EYE_HEIGHT = 1.12;
const FIRST_PERSON_FOV = 65;
const VISTA_FOV = 58;
const START_PITCH = 0.045;
const THIRD_PERSON_DISTANCE = 3.5;
const THIRD_PERSON_SIT_DISTANCE = 2.75;
const THIRD_PERSON_SELFIE_DISTANCE = 2.55;
const THIRD_PERSON_LIFT = 0.55;
const THIRD_PERSON_MIN_DIST = 0.55;
const CAMERA_COLLISION_MARGIN = 0.24;
const CAMERA_MIN_FLOOR_CLEARANCE = 0.35;

export { GLB_BYTES, GLB_URL };

const SPATIAL_BATCH_CELL_SIZE = 140;
const SPATIAL_BATCH_MAX_CELL_SPAN = 180;
const SPATIAL_BATCH_MIN_MATERIAL_TRIS = 12_000;
const SPATIAL_BATCH_MIN_CELL_TRIS = 3_500;
const SPATIAL_BATCH_MIN_COARSE_TRIS = 2_000;
const DEFAULT_OPTIMIZE_FRAME_BUDGET_MS = 12;
const nextPaint = () =>
  typeof globalThis.requestAnimationFrame === 'function'
    ? new Promise((resolve) => globalThis.requestAnimationFrame(resolve))
    : new Promise((resolve) => setTimeout(resolve, 0));

export function getDracoWorkerLimit(
  hardwareConcurrency = globalThis.navigator?.hardwareConcurrency,
) {
  const cores = Number.isFinite(hardwareConcurrency) ? Math.floor(hardwareConcurrency) : 2;
  return Math.max(2, Math.min(4, cores));
}

function mergePresenceState(prev, next) {
  if (!next || typeof next !== 'object') return prev;
  const merged = prev ? { ...prev } : {};
  if (next.status !== undefined) merged.status = next.status;
  if (next.afk !== undefined) merged.afk = next.afk;
  if (next.statusText !== undefined) merged.statusText = next.statusText;
  if (next.statusEmoji !== undefined) merged.statusEmoji = next.statusEmoji;
  return merged;
}

const LOCAL_VISIBILITY_OPTIONS = Object.freeze({ showNameplate: false });

export function createDistrictSystemsLoader(
  scene,
  names,
  {
    getPointScale = () => 1,
    getParticleDensity = () => 1,
    loadTransit = () => import('./transit.js'),
    loadNpcs = () => import('./npcs.js'),
    onTransit = null,
    onNpcs = null,
  } = {},
) {
  let transitSystem = null;
  let npcSystem = null;
  let initPromise = null;

  const ensureTransitSystem = createSingleFlightLoader(
    () =>
      Promise.resolve(loadTransit()).then(({ createTransitSystem }) => {
        transitSystem = createTransitSystem(scene);
        onTransit?.(transitSystem);
        return transitSystem;
      }),
    { rethrow: true },
  );

  const ensureNpcSystem = createSingleFlightLoader(
    () =>
      Promise.resolve(loadNpcs()).then(({ createNpcSystem }) => {
        npcSystem = createNpcSystem(scene, names);
        npcSystem.setScale(getPointScale());
        npcSystem.setDensity(getParticleDensity());
        npcSystem.refreshLocale();
        onNpcs?.(npcSystem);
        return npcSystem;
      }),
    { rethrow: true },
  );

  return {
    get transit() {
      return transitSystem;
    },
    get npcs() {
      return npcSystem;
    },
    init() {
      if (initPromise) return initPromise;
      const pending = Promise.all([ensureTransitSystem(), ensureNpcSystem()]).then(
        ([transit, npcs]) => ({ transit, npcs }),
        (error) => {
          if (initPromise === pending) {
            initPromise = null;
          }
          throw error;
        },
      );
      initPromise = pending;
      return pending;
    },
  };
}

export function createLazyCharacterController(scene, names, options = {}) {
  const {
    loadModule = () => import('./character.js'),
    getCameraMode = () => 'first-person',
    onError = (error) => {
      console.error('Could not load character system:', error);
    },
  } = options;

  let characterModule = null;
  let actors = null;
  let localAvatar = null;
  let lastLocalVisible = null;
  let pendingLocal = null;
  const pendingRemotes = new Map();
  let pendingNameplateExpandedId = null;

  function spawnLocalAvatar(player) {
    localAvatar?.dispose();
    localAvatar = actors?.createLocalAvatar
      ? actors.createLocalAvatar(player)
      : characterModule.createCharacter(scene, names, player);
  }

  function syncLocalVisible(visible, opts = LOCAL_VISIBILITY_OPTIONS) {
    lastLocalVisible = Boolean(visible);
    localAvatar.setVisible(lastLocalVisible, opts);
  }

  function updateLocalPendingPosition(player, sitting) {
    if (!pendingLocal || !player) return;
    pendingLocal.player.x = player.x;
    pendingLocal.player.north = player.north;
    pendingLocal.player.floor = player.floor;
    pendingLocal.player.angle = player.angle;
    pendingLocal.player.sitting = Boolean(sitting);
  }

  function replayBufferedState() {
    if (!characterModule || !actors) return;

    if (pendingLocal) {
      const local = pendingLocal;
      pendingLocal = null;
      spawnLocalAvatar(local.player);
      local.presence && localAvatar.setPresence?.(local.presence);
      local.quietMode !== undefined && localAvatar.setQuietMode?.(local.quietMode);
      local.handRaised !== undefined && localAvatar.setHandRaised?.(local.handRaised);
      local.isHost !== undefined && localAvatar.setHost?.(local.isHost);
      local.emote !== null && localAvatar.triggerEmote?.(local.emote);
      local.bubble !== null && localAvatar.showBubble?.(local.bubble.text, local.bubble.kind);
      syncLocalVisible(getCameraMode() === 'third-person');
      localAvatar.refreshLocale?.();
    }

    if (pendingRemotes.size > 0) {
      const entries = [...pendingRemotes.values()];
      pendingRemotes.clear();
      for (const entry of entries) {
        actors.add(entry.player);
        if (entry.presence) {
          actors.setPresence(entry.player.id, entry.presence);
        }
        if (entry.quietMode !== undefined) {
          actors.setQuietMode(entry.player.id, entry.quietMode);
        }
        if (entry.handRaised !== undefined) {
          actors.setHandRaised(entry.player.id, entry.handRaised);
        }
        if (entry.isHost !== undefined) {
          actors.setHost(entry.player.id, entry.isHost);
        }
        if (entry.voice !== null) {
          actors.setVoice(entry.player.id, entry.voice);
        }
        if (entry.emote !== null) {
          actors.triggerEmote(entry.player.id, entry.emote);
        }
        if (entry.bubble !== null) {
          actors.showBubble(entry.player.id, entry.bubble.text, entry.bubble.kind);
        }
      }
      if (pendingNameplateExpandedId !== null) {
        actors.setNameplateExpanded?.(pendingNameplateExpandedId);
        pendingNameplateExpandedId = null;
      }
      actors.refreshLocale?.();
    } else if (pendingNameplateExpandedId !== null) {
      actors.setNameplateExpanded?.(pendingNameplateExpandedId);
      pendingNameplateExpandedId = null;
    }
  }

  const ensureCharacterModule = createSingleFlightLoader(
    () =>
      Promise.resolve(loadModule()).then((mod) => {
        if (!mod) return null;
        characterModule = mod;
        if (!actors) {
          actors = mod.createCharacterSystem(scene, names, options);
        }
        replayBufferedState();
        return mod;
      }),
    { fallback: null, onError },
  );

  return {
    get loaded() {
      return Boolean(characterModule && actors);
    },
    get localAvatar() {
      return localAvatar;
    },
    whenPendingLoad() {
      return ensureCharacterModule.peek() ?? Promise.resolve(characterModule);
    },
    setLocalPlayer(player) {
      if (!player) {
        pendingLocal = null;
        localAvatar?.dispose();
        localAvatar = null;
        lastLocalVisible = null;
        return;
      }
      if (characterModule) {
        pendingLocal = null;
        spawnLocalAvatar(player);
        syncLocalVisible(getCameraMode() === 'third-person');
        return;
      }
      pendingLocal = {
        player: { ...player },
        presence: null,
        quietMode: undefined,
        handRaised: undefined,
        bubble: null,
        emote: null,
      };
      void ensureCharacterModule();
    },
    setLocalVisible(visible, opts) {
      if (localAvatar) syncLocalVisible(visible, opts);
    },
    triggerLocalEmote(emote) {
      if (localAvatar) {
        localAvatar.triggerEmote(emote);
      } else if (pendingLocal) {
        pendingLocal.emote = emote;
        pendingLocal.bubble = null;
      }
    },
    showLocalBubble(text, kind = 'chat') {
      if (localAvatar) {
        localAvatar.showBubble(text, kind);
      } else if (pendingLocal) {
        pendingLocal.bubble = { text, kind };
      }
    },
    setLocalPresence(state) {
      if (localAvatar) {
        localAvatar.setPresence?.(state);
      } else if (pendingLocal) {
        pendingLocal.presence = mergePresenceState(pendingLocal.presence, state);
      }
    },
    setLocalQuietMode(enabled) {
      if (localAvatar) {
        localAvatar.setQuietMode?.(enabled);
      } else if (pendingLocal) {
        pendingLocal.quietMode = Boolean(enabled);
      }
    },
    setLocalHandRaised(raised) {
      if (localAvatar) {
        localAvatar.setHandRaised?.(raised);
      } else if (pendingLocal) {
        pendingLocal.handRaised = Boolean(raised);
      }
    },
    setLocalHost(isHost) {
      if (localAvatar) {
        localAvatar.setHost?.(isHost);
      } else if (pendingLocal) {
        pendingLocal.isHost = Boolean(isHost);
      }
    },
    add(player) {
      if (!player || player.id === undefined) return;
      if (actors) {
        actors.add(player);
        return;
      }
      if (pendingRemotes.has(player.id)) {
        pendingRemotes.delete(player.id);
      }
      pendingRemotes.set(player.id, {
        player: { ...player },
        voice: null,
        presence: null,
        quietMode: undefined,
        handRaised: undefined,
        isHost: undefined,
        bubble: null,
        emote: null,
      });
      void ensureCharacterModule();
    },
    update(player) {
      if (actors) {
        actors.update(player);
        return;
      }
      const entry = pendingRemotes.get(player?.id);
      if (!entry) return;
      entry.player.x = player.x;
      entry.player.north = player.north;
      entry.player.floor = player.floor;
      entry.player.angle = player.angle;
      entry.player.sitting = Boolean(player.sitting);
    },
    remove(id) {
      if (actors) {
        actors.remove(id);
        return;
      }
      pendingRemotes.delete(id);
      if (pendingNameplateExpandedId === id) {
        pendingNameplateExpandedId = null;
      }
    },
    setVoice(id, state) {
      if (actors) {
        actors.setVoice(id, state);
        return;
      }
      const entry = pendingRemotes.get(id);
      if (!entry) return;
      entry.voice = state ? { ...state } : state;
    },
    setPresence(id, state) {
      if (actors) {
        actors.setPresence(id, state);
        return;
      }
      const entry = pendingRemotes.get(id);
      if (!entry) return;
      entry.presence = mergePresenceState(entry.presence, state);
    },
    setQuietMode(id, enabled) {
      if (actors) {
        actors.setQuietMode(id, enabled);
        return;
      }
      const entry = pendingRemotes.get(id);
      if (!entry) return;
      entry.quietMode = Boolean(enabled);
    },
    setHandRaised(id, raised) {
      if (actors) {
        actors.setHandRaised(id, raised);
        return;
      }
      const entry = pendingRemotes.get(id);
      if (!entry) return;
      entry.handRaised = Boolean(raised);
    },
    setHost(id, isHost) {
      if (actors) {
        actors.setHost(id, isHost);
        return;
      }
      const entry = pendingRemotes.get(id);
      if (!entry) return;
      entry.isHost = Boolean(isHost);
    },
    showBubble(id, text, kind = 'chat') {
      if (actors) {
        actors.showBubble(id, text, kind);
        return;
      }
      const entry = pendingRemotes.get(id);
      if (!entry) return;
      entry.bubble = { text, kind };
    },
    clearBubble(id) {
      if (actors) {
        actors.clearBubble(id);
        return;
      }
      const entry = pendingRemotes.get(id);
      if (!entry) return;
      entry.bubble = null;
      entry.emote = null;
    },
    triggerEmote(id, emote) {
      if (actors) {
        actors.triggerEmote(id, emote);
        return;
      }
      const entry = pendingRemotes.get(id);
      if (!entry) return;
      entry.emote = emote;
      entry.bubble = null;
    },
    setNameplateExpanded(activeId = null) {
      if (actors) {
        actors.setNameplateExpanded?.(activeId);
        return;
      }
      pendingNameplateExpandedId = activeId;
    },
    getActors() {
      return actors ? actors.getActors() : null;
    },
    refreshLocale() {
      actors?.refreshLocale?.();
      localAvatar?.refreshLocale?.();
    },
    animateLocal(
      camera,
      frameWidth,
      frameHeight,
      dt,
      reducedMotion,
      player,
      showLocal,
      localUpdate,
    ) {
      if (!localAvatar) {
        if (player) {
          updateLocalPendingPosition(player, localUpdate.sitting);
        }
        return;
      }
      const nextVisible = Boolean(player && showLocal);
      if (!nextVisible) {
        if (lastLocalVisible !== false) syncLocalVisible(false);
        return;
      }
      localUpdate.x = player.x;
      localUpdate.north = player.north;
      localUpdate.floor = player.floor;
      localUpdate.angle = player.angle;
      localAvatar.update(localUpdate);
      if (lastLocalVisible !== true) syncLocalVisible(true);
      localAvatar.animate(camera, frameWidth, frameHeight, dt, reducedMotion);
    },
    animateActors(camera, frameWidth, frameHeight, dt, reducedMotion) {
      actors?.animate(camera, frameWidth, frameHeight, dt, reducedMotion);
    },
    clear() {
      pendingLocal = null;
      pendingRemotes.clear();
      pendingNameplateExpandedId = null;
      actors?.clear();
      localAvatar?.dispose();
      localAvatar = null;
      lastLocalVisible = null;
    },
  };
}

export function preloadCity() {
  const draco = new DRACOLoader()
    .setDecoderPath(DRACO_GLTF_CONFIG)
    .setWorkerLimit(getDracoWorkerLimit())
    .preload();
  let progressListener = null;
  let lastProgress = { stage: 'download', loaded: 0, total: GLB_BYTES, ratio: 0 };
  const emit = (update) => {
    lastProgress = update;
    progressListener?.(update);
  };
  const promise = new GLTFLoader().setDRACOLoader(draco).loadAsync(GLB_URL, (event) => {
    const total = event.lengthComputable && event.total > 0 ? event.total : GLB_BYTES;
    const loaded = Math.min(total, event.loaded ?? 0);
    const ratio = total > 0 ? Math.min(1, loaded / total) : 0;
    emit({ stage: 'download', loaded, total, ratio });
  });
  promise.catch(() => {});
  return {
    draco,
    promise,
    setProgressListener(cb) {
      progressListener = cb;
      if (cb && lastProgress) cb(lastProgress);
    },
    dispose() {
      draco.dispose();
      promise.finally(() => draco.dispose()).catch(() => {});
    },
  };
}

const SKY_NOISE_LUT_SIZE = 256;
const SKY_NOISE_LUT_BASE_PERIOD = 8;

function hash2Periodic(ix, iy, period, seed) {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  const n = Math.sin((x + seed * 13.7) * 127.13 + (y + seed * 7.1) * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function periodicValueNoise(u, v, period, seed) {
  const px = u * period;
  const py = v * period;
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const fx = px - ix;
  const fy = py - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash2Periodic(ix, iy, period, seed);
  const b = hash2Periodic(ix + 1, iy, period, seed);
  const c = hash2Periodic(ix, iy + 1, period, seed);
  const d = hash2Periodic(ix + 1, iy + 1, period, seed);
  const ab = a + (b - a) * sx;
  const cd = c + (d - c) * sx;
  return ab + (cd - ab) * sy;
}

function createSkyNoiseLut(size = SKY_NOISE_LUT_SIZE, basePeriod = SKY_NOISE_LUT_BASE_PERIOD) {
  const data = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      let sum = 0;
      let amp = 0.5;
      let period = basePeriod;
      for (let octave = 0; octave < 4; octave++) {
        sum += amp * periodicValueNoise(u, v, period, octave);
        period *= 2;
        amp *= 0.5;
      }
      data[y * size + x] = Math.round(Math.min(1, Math.max(0, sum)) * 255);
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RedFormat, THREE.UnsignedByteType);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Dreamlike Pixar *Coco* Fantasy Sky Dome:
 * Velvety midnight indigo zenith -> royal twilight violet -> glowing orchid-magenta & warm
 * marigold-plum horizon mist, animated cosmic nebula clouds, delicate cyan-violet aurora ribbons,
 * multi-colored twinkling starfield, Milky Way stardust band, and luminous pearlescent moon!
 */
export function firmament() {
  const noiseLut = createSkyNoiseLut();
  const material = new THREE.ShaderMaterial({
    uniforms: {
      elapsed: { value: 0 },
      noiseLut: { value: noiseLut },
      zenith: { value: new THREE.Color('#06041c') },
      midSky: { value: new THREE.Color('#1d1358') },
      horizon: { value: new THREE.Color('#5a2d8c') },
      horizonGlow: { value: new THREE.Color('#d4378e') },
      nadir: { value: new THREE.Color('#110a2e') },
      auroraA: { value: new THREE.Color('#4af2f5') },
      auroraB: { value: new THREE.Color('#ff48d0') },
      lunar: { value: new THREE.Color('#ffefc2') },
    },
    vertexShader: `varying vec3 sky; void main() {
      sky = position;
      vec4 pos = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      gl_Position = pos.xyww;
    }`,
    fragmentShader: `
      uniform float elapsed;
      uniform sampler2D noiseLut;
      uniform vec3 zenith, midSky, horizon, horizonGlow, nadir, auroraA, auroraB, lunar;
      varying vec3 sky;

      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.13, 311.7))) * 43758.5453123); }

      void main() {
        vec3 d = normalize(sky);
        float h = d.y;
        float az = atan(d.x, -d.z);
        vec2 uv = vec2(az, h);
        float azNorm = az * 0.15915494;

        // Layered Pixar Coco twilight gradient
        vec3 col = mix(horizon, midSky, smoothstep(-0.04, 0.28, h));
        col = mix(col, zenith, smoothstep(0.24, 0.78, h));
        col = mix(col, nadir, smoothstep(0.02, 0.42, -h));

        // Dreamy warm magenta-orchid city bounce glow hugging the horizon mist
        float hBand = exp(-abs(h - 0.04) * 7.5);
        float glowVar = 0.65 + 0.35 * sin(az * 2.0 + 0.6);
        col += horizonGlow * hBand * 0.34 * glowVar;

        // Animated luminous Coco nebula clouds catching magenta & lavender city light
        float cloudA = texture2D(noiseLut, vec2(azNorm * 3.0 + elapsed * 0.001, h * 0.9375)).r;
        float cloudB = texture2D(noiseLut, vec2(azNorm * 5.0 - elapsed * 0.0015, h * 1.75 + 0.525)).r;
        float cloudMask = smoothstep(0.38, 0.82, cloudA * 0.65 + cloudB * 0.35);
        vec3 cloudCol = mix(vec3(0.78, 0.44, 0.92), vec3(1.0, 0.62, 0.76), smoothstep(0.0, 0.3, 0.3 - h));
        col = mix(col, cloudCol, cloudMask * exp(-abs(h - 0.18) * 3.8) * 0.40);

        // Subtle shimmering fantasy aurora ribbons high across the violet dome
        if (h > 0.12) {
          float aurNoise = texture2D(noiseLut, vec2(azNorm * 2.0, elapsed * 0.00625)).r;
          float wave = sin(az * 3.0 + elapsed * 0.14 + aurNoise * 2.8);
          float aur = exp(-abs(h - (0.38 + wave * 0.09)) * 16.0) * smoothstep(0.12, 0.36, h);
          vec3 aurCol = mix(auroraA, auroraB, 0.5 + 0.5 * sin(az * 2.2 - elapsed * 0.18));
          col += aurCol * aur * 0.24;
        }

        // Diagonal Milky Way stardust veil
        if (h > 0.05) {
          float mwDist = abs(d.x * 0.55 + d.y * 0.75 - d.z * 0.35 - 0.35);
          float mwNoise = texture2D(noiseLut, vec2(azNorm * 6.0, h * 1.5)).r;
          float mw = exp(-mwDist * 5.2) * smoothstep(0.05, 0.38, h) * mwNoise;
          col += vec3(0.45, 0.38, 0.85) * mw * 0.22;
        }

        // Multi-scale twinkling colorful stars
        if (h > 0.02) {
          for (int layer = 0; layer < 2; layer++) {
            float scale = layer == 0 ? 190.0 : 340.0;
            vec2 cell = uv * vec2(scale, scale * 1.15);
            vec2 id = floor(cell);
            float rnd = hash(id + float(layer) * 19.3);
            vec2 off = vec2(hash(id + 3.1), hash(id + 7.4)) - 0.5;
            float dist = length(fract(cell) - 0.5 - off * 0.62);
            float twinkle = 0.65 + 0.35 * sin(elapsed * (1.8 + rnd * 3.5) + rnd * 62.8);
            float star = (1.0 - smoothstep(0.02, 0.16, dist)) * step(layer == 0 ? 0.968 : 0.982, rnd);
            vec3 sCol = mix(vec3(1.0, 0.88, 0.68), mix(vec3(0.68, 0.92, 1.0), vec3(1.0, 0.70, 0.95), fract(rnd * 17.3)), fract(rnd * 31.7));
            col += sCol * star * twinkle * smoothstep(0.02, 0.28, h) * (layer == 0 ? 1.05 : 0.72);
          }
        }

        // Luminous pearlescent Full Moon with warm golden-violet corona halo
        vec3 moonDir = normalize(vec3(0.32, 0.36, -1.0));
        float mDist = length(d - moonDir);
        float disc = 1.0 - smoothstep(0.024, 0.027, mDist);
        float halo = 0.30 * exp(-mDist * 14.0) + 0.14 * exp(-mDist * 4.5);
        col += lunar * (disc * 1.15 + halo);

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    side: THREE.BackSide,
    transparent: false,
    depthTest: true,
    depthWrite: false,
    depthFunc: THREE.LessEqualDepth,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1150, 32, 20), material);
  mesh.renderOrder = 1000;
  mesh.frustumCulled = false;
  return mesh;
}

const IDENTITY_MATRIX = new THREE.Matrix4();

function geometryAttributeSignature(geometry) {
  const pos = geometry.getAttribute('position');
  if (!pos || pos.count === 0) return null;
  const names = Object.keys(geometry.attributes).sort();
  const parts = new Array(names.length);
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    const attr = geometry.getAttribute(name);
    const ctor = attr.array?.constructor?.name ?? 'unknown';
    parts[i] = `${name}:${attr.itemSize}:${attr.normalized ? 1 : 0}:${ctor}`;
  }
  return `${geometry.getIndex() !== null ? 'idx' : 'nonidx'}|${parts.join(',')}`;
}

function collectStaticMeshes(node, out) {
  if (!node.visible) return;
  if (node.isMesh) {
    if (
      !node.isInstancedMesh &&
      !node.isBatchedMesh &&
      !node.isSkinnedMesh &&
      !node.morphTargetInfluences &&
      node.geometry &&
      node.material &&
      !Array.isArray(node.material)
    ) {
      out.push(node);
    }
  }
  const { children } = node;
  for (let i = 0; i < children.length; i++) {
    collectStaticMeshes(children[i], out);
  }
}

function geometryTriangleCount(geometry) {
  const index = geometry.getIndex();
  if (index) return index.count / 3;
  const pos = geometry.getAttribute('position');
  return pos ? pos.count / 3 : 0;
}

const BUCKET_YIELD_CHUNK_MASK = 255;

const OPEN_SHEET_CITY_MATERIALS = new Set([
  'Coco | petal0',
  'Coco | petal1',
  'Coco | petal2',
  'Coco | petal3',
  'Coco | petal4',
  'Coco | petal5',
  'Coco | al-cyan',
  'Coco | al-lime',
  'Coco | al-pink',
  'Coco | al-gold',
]);

function normalizeStaticCityMaterialSide(material) {
  if (
    !material.transparent &&
    !(material.alphaTest > 0) &&
    material.side === THREE.DoubleSide &&
    !OPEN_SHEET_CITY_MATERIALS.has(material.name) &&
    material.userData?.openSheet !== true
  ) {
    material.side = THREE.FrontSide;
  }
  return material.side;
}

function hasMaterialTextures(material) {
  return Boolean(
    material.map ||
      material.normalMap ||
      material.roughnessMap ||
      material.metalnessMap ||
      material.emissiveMap ||
      material.aoMap ||
      material.lightMap ||
      material.alphaMap ||
      material.bumpMap ||
      material.displacementMap ||
      material.envMap,
  );
}

function hasCustomMaterialShader(material) {
  return (
    material.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile ||
    material.customProgramCacheKey !== THREE.Material.prototype.customProgramCacheKey
  );
}

function quantizePbrScalar(value) {
  return Math.round((Number.isFinite(value) ? value : 0) * 10_000);
}

const WHITE_COLOR = new THREE.Color(0xffffff);

function applyEmissiveVColorShader(material) {
  if (material.userData?.emissiveVColorShaderApplied) return material;
  material.customProgramCacheKey = () => 'city-batch-emissive-vcolor';
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )\n  totalEmissiveRadiance *= vColor.rgb * vColor.a;\n#endif',
    );
  };
  material.userData = { ...material.userData, emissiveVColorShaderApplied: true };
  return material;
}

function isOfflineVertexColorEmissiveMaterial(material) {
  if (!material.isMeshStandardMaterial || !material.vertexColors) return false;
  const emissive = material.emissive;
  const emissiveIntensity = material.emissiveIntensity ?? 1;
  if (
    !emissive ||
    (emissive.r === 0 && emissive.g === 0 && emissive.b === 0) ||
    !(emissiveIntensity > 0)
  ) {
    return false;
  }
  return (
    material.userData?.emissiveVColor === true ||
    (material.color?.r === 1 && material.color?.g === 1 && material.color?.b === 1)
  );
}

function classifyStaticMaterial(material, materialCache) {
  let info = materialCache.get(material.uuid);
  if (info !== undefined) return info;

  const side = normalizeStaticCityMaterialSide(material);
  const isOfflineEmissiveVColor = isOfflineVertexColorEmissiveMaterial(material);
  if (isOfflineEmissiveVColor) {
    applyEmissiveVColorShader(material);
  }

  const fallback = {
    mergeable: false,
    key: `uuid:${material.uuid}`,
    side,
    emissiveMode: isOfflineEmissiveVColor ? 'vcolor' : 'none',
    effectiveEmissiveIntensity: isOfflineEmissiveVColor ? (material.emissiveIntensity ?? 1) : 0,
  };

  const allowVertexColors = Boolean(
    material.vertexColors &&
      (material.userData?.offlineVertexColor === true || isOfflineEmissiveVColor),
  );
  const hasExternalCustomShader =
    hasCustomMaterialShader(material) && !material.userData?.emissiveVColorShaderApplied;

  if (
    !material.isMeshStandardMaterial ||
    material.isMeshPhysicalMaterial ||
    material.transparent ||
    material.opacity !== 1 ||
    material.alphaTest > 0 ||
    (material.vertexColors && !allowVertexColors) ||
    material.depthWrite !== true ||
    material.depthTest !== true ||
    material.blending !== THREE.NormalBlending ||
    material.toneMapped !== true ||
    hasMaterialTextures(material) ||
    hasExternalCustomShader
  ) {
    materialCache.set(material.uuid, fallback);
    return fallback;
  }

  const emissive = material.emissive;
  const emissiveIntensity = material.emissiveIntensity ?? 1;
  const hasEmissive =
    Boolean(emissive) &&
    (emissive.r !== 0 || emissive.g !== 0 || emissive.b !== 0) &&
    emissiveIntensity > 0;

  let emissiveMode = 'none';
  let effectiveEmissiveIntensity = 0;

  if (hasEmissive) {
    const color = material.color;
    const cc = color ? color.r * color.r + color.g * color.g + color.b * color.b : 0;
    if (cc <= 1e-12) {
      materialCache.set(material.uuid, fallback);
      return fallback;
    }
    const scale = (emissive.r * color.r + emissive.g * color.g + emissive.b * color.b) / cc;
    if (
      !(scale > 0) ||
      Math.abs(emissive.r - scale * color.r) > 1e-3 ||
      Math.abs(emissive.g - scale * color.g) > 1e-3 ||
      Math.abs(emissive.b - scale * color.b) > 1e-3
    ) {
      materialCache.set(material.uuid, fallback);
      return fallback;
    }
    emissiveMode = 'vcolor';
    effectiveEmissiveIntensity = scale * emissiveIntensity;
  }

  const key = [
    'pbr',
    `s:${side}`,
    `r:${quantizePbrScalar(material.roughness)}`,
    `m:${quantizePbrScalar(material.metalness)}`,
    `f:${material.flatShading ? 1 : 0}`,
    `v:${material.vertexColors ? 1 : 0}`,
    `t:${material.transparent ? 1 : 0}`,
    `a:${quantizePbrScalar(material.alphaTest)}`,
    `e:${emissiveMode}`,
    `i:${emissiveMode === 'vcolor' ? 'vcolor' : '0'}`,
  ].join('|');

  info = {
    mergeable: true,
    key,
    side,
    emissiveMode,
    effectiveEmissiveIntensity,
  };
  materialCache.set(material.uuid, info);
  return info;
}

function createMergedBatchMaterial(template, info) {
  const isEmissive = info.emissiveMode === 'vcolor';
  const sideTag = info.side === THREE.DoubleSide ? 'Double' : 'Front';
  const rTag = Math.round((template.roughness ?? 0) * 100);
  const material = new THREE.MeshStandardMaterial({
    name: `${isEmissive ? 'Merged_Emissive' : 'Merged_PBR'}_${sideTag}_r${rTag}`,
    color: 0xffffff,
    roughness: template.roughness,
    metalness: template.metalness,
    flatShading: template.flatShading,
    vertexColors: Boolean(template.vertexColors),
    side: info.side,
    transparent: false,
    alphaTest: 0,
    ...(isEmissive ? { emissive: 0xffffff, emissiveIntensity: 1 } : {}),
  });
  if (isEmissive) {
    applyEmissiveVColorShader(material);
  }
  return material;
}

function unionInstanceBoundingBox(targetBox, geometry, matrix, scratchBox) {
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const geoBox = geometry.boundingBox;
  if (!geoBox || geoBox.isEmpty()) return;
  scratchBox.copy(geoBox).applyMatrix4(matrix);
  targetBox.union(scratchBox);
}

function createInstancingBucketContext(
  root,
  {
    cellSize = SPATIAL_BATCH_CELL_SIZE,
    maxCellSpan = SPATIAL_BATCH_MAX_CELL_SPAN,
    minMaterialTriangles = SPATIAL_BATCH_MIN_MATERIAL_TRIS,
    minCellTriangles = SPATIAL_BATCH_MIN_CELL_TRIS,
    minCoarseTriangles = SPATIAL_BATCH_MIN_COARSE_TRIS,
  } = {},
) {
  const meshes = [];
  collectStaticMeshes(root, meshes);
  if (meshes.length === 0) return null;

  return {
    meshes,
    cellSize,
    maxCellSpan,
    minMaterialTriangles,
    minCellTriangles,
    minCoarseTriangles,
    meshBox: new THREE.Box3(),
    signatureCache: new Map(),
    materialCache: new Map(),
    materialGroups: new Map(),
  };
}

function bucketStaticMesh(mesh, ctx) {
  const { cellSize, maxCellSpan, meshBox, signatureCache, materialCache, materialGroups } = ctx;
  const geo = mesh.geometry;
  let sig = signatureCache.get(geo.uuid);
  if (sig === undefined) {
    sig = geometryAttributeSignature(geo);
    signatureCache.set(geo.uuid, sig);
  }
  if (!sig) return;
  if (!geo.boundingBox) geo.computeBoundingBox();

  const matInfo = classifyStaticMaterial(mesh.material, materialCache);
  const tris = geometryTriangleCount(geo);
  const matKey = `${matInfo.key}|${sig}`;
  let group = materialGroups.get(matKey);
  if (!group) {
    group = {
      materialInfo: matInfo,
      sourceMaterials: new Set(),
      totalTris: 0,
      allMeshes: [],
      bounds: new THREE.Box3().makeEmpty(),
      cells: new Map(),
      oversized: { meshes: [], bounds: new THREE.Box3().makeEmpty() },
    };
    materialGroups.set(matKey, group);
  }
  group.sourceMaterials.add(mesh.material);
  group.totalTris += tris;
  group.allMeshes.push(mesh);

  if (cellSize > 0 && geo.boundingBox && !geo.boundingBox.isEmpty()) {
    meshBox.copy(geo.boundingBox).applyMatrix4(mesh.matrixWorld);
    group.bounds.union(meshBox);
    const spanX = meshBox.max.x - meshBox.min.x;
    const spanZ = meshBox.max.z - meshBox.min.z;
    if (maxCellSpan > 0 && (spanX > maxCellSpan || spanZ > maxCellSpan)) {
      group.oversized.bounds.union(meshBox);
      group.oversized.meshes.push(mesh);
    } else {
      const cx = (meshBox.min.x + meshBox.max.x) * 0.5;
      const cz = (meshBox.min.z + meshBox.max.z) * 0.5;
      const gx = Math.floor(cx / cellSize);
      const gz = Math.floor(cz / cellSize);
      const cellKey = `${gx},${gz}`;
      let cell = group.cells.get(cellKey);
      if (!cell) {
        cell = { gx, gz, tris: 0, meshes: [], bounds: new THREE.Box3().makeEmpty() };
        group.cells.set(cellKey, cell);
      }
      cell.bounds.union(meshBox);
      cell.tris += tris;
      cell.meshes.push(mesh);
    }
  } else {
    let cell = group.cells.get('all');
    if (!cell) {
      cell = { gx: 0, gz: 0, tris: 0, meshes: [], fallback: true };
      group.cells.set('all', cell);
    }
    cell.tris += tris;
    cell.meshes.push(mesh);
  }
}

function finalizeInstancingBuckets(root, ctx) {
  const {
    cellSize,
    minMaterialTriangles,
    minCellTriangles,
    minCoarseTriangles,
    materialCache,
    materialGroups,
  } = ctx;
  const buckets = [];
  for (const group of materialGroups.values()) {
    const isMerged = group.materialInfo.mergeable && group.sourceMaterials.size > 1;
    const mergedMaterial = isMerged
      ? createMergedBatchMaterial(group.allMeshes[0].material, group.materialInfo)
      : null;
    const isEmissiveMerged = isMerged && group.materialInfo.emissiveMode === 'vcolor';

    if (
      cellSize <= 0 ||
      group.totalTris < minMaterialTriangles ||
      (group.cells.size <= 1 && group.oversized.meshes.length === 0)
    ) {
      buckets.push({
        cellTag: null,
        list: group.allMeshes,
        bounds: cellSize > 0 && !group.bounds.isEmpty() ? group.bounds : null,
        mergedMaterial,
        isEmissiveMerged,
      });
      continue;
    }

    const coarseCells = new Map();
    const fallbackList = [];
    for (const cell of group.cells.values()) {
      if (!cell.fallback && cell.tris >= minCellTriangles) {
        buckets.push({
          cellTag: `${cell.gx}_${cell.gz}`,
          list: cell.meshes,
          bounds: cell.bounds.isEmpty() ? null : cell.bounds,
          mergedMaterial,
          isEmissiveMerged,
        });
      } else if (cell.fallback) {
        for (let i = 0; i < cell.meshes.length; i++) fallbackList.push(cell.meshes[i]);
      } else {
        const cgx = Math.floor(cell.gx / 2);
        const cgz = Math.floor(cell.gz / 2);
        const coarseKey = `${cgx}_${cgz}`;
        let coarse = coarseCells.get(coarseKey);
        if (!coarse) {
          coarse = { cgx, cgz, tris: 0, meshes: [], bounds: new THREE.Box3().makeEmpty() };
          coarseCells.set(coarseKey, coarse);
        }
        coarse.bounds.union(cell.bounds);
        coarse.tris += cell.tris;
        for (let i = 0; i < cell.meshes.length; i++) coarse.meshes.push(cell.meshes[i]);
      }
    }

    const superCells = new Map();
    for (const coarse of coarseCells.values()) {
      if (coarse.tris >= minCoarseTriangles) {
        buckets.push({
          cellTag: `c_${coarse.cgx}_${coarse.cgz}`,
          list: coarse.meshes,
          bounds: coarse.bounds.isEmpty() ? null : coarse.bounds,
          mergedMaterial,
          isEmissiveMerged,
        });
      } else {
        const superKey = `s_${Math.floor(coarse.cgx / 2)}_${Math.floor(coarse.cgz / 2)}`;
        let superCell = superCells.get(superKey);
        if (!superCell) {
          superCell = { meshes: [], bounds: new THREE.Box3().makeEmpty() };
          superCells.set(superKey, superCell);
        }
        superCell.bounds.union(coarse.bounds);
        for (let i = 0; i < coarse.meshes.length; i++) superCell.meshes.push(coarse.meshes[i]);
      }
    }
    for (const [superTag, superCell] of superCells) {
      buckets.push({
        cellTag: superTag,
        list: superCell.meshes,
        bounds: superCell.bounds.isEmpty() ? null : superCell.bounds,
        mergedMaterial,
        isEmissiveMerged,
      });
    }
    if (group.oversized.meshes.length > 0) {
      buckets.push({
        cellTag: 'oversized',
        list: group.oversized.meshes,
        bounds: group.oversized.bounds.isEmpty() ? null : group.oversized.bounds,
        mergedMaterial,
        isEmissiveMerged,
      });
    }
    if (fallbackList.length > 0) {
      buckets.push({
        cellTag: 'fallback',
        list: fallbackList,
        bounds: null,
        mergedMaterial,
        isEmissiveMerged,
      });
    }
  }

  const rootIsIdentity = root.matrixWorld.equals(IDENTITY_MATRIX);
  const invRootMatrix = rootIsIdentity ? null : root.matrixWorld.clone().invert();
  const tempMatrix = invRootMatrix ? new THREE.Matrix4() : null;
  const tempBox = new THREE.Box3();
  const tempColor4 = new THREE.Vector4();
  const replaced = [];

  return {
    buckets,
    cellSize,
    rootIsIdentity,
    invRootMatrix,
    tempMatrix,
    tempBox,
    tempColor4,
    materialCache,
    replaced,
  };
}

function buildMaterialBatch(bucket, root, state) {
  const {
    cellSize,
    rootIsIdentity,
    invRootMatrix,
    tempMatrix,
    tempBox,
    tempColor4,
    materialCache,
    replaced,
  } = state;
  const { cellTag, list, bounds, mergedMaterial, isEmissiveMerged } = bucket;
  const material = mergedMaterial ?? list[0].material;
  const uniqueGeos = new Map();
  let maxVertexCount = 0;
  let maxIndexCount = 0;

  for (let i = 0; i < list.length; i++) {
    const geo = list[i].geometry;
    if (!uniqueGeos.has(geo.uuid)) {
      uniqueGeos.set(geo.uuid, geo);
      maxVertexCount += geo.getAttribute('position').count;
      const index = geo.getIndex();
      if (index) maxIndexCount += index.count;
    }
  }

  const batch = new THREE.BatchedMesh(list.length, maxVertexCount, maxIndexCount, material);
  const baseName = material.name ? `Coco_Batch_${material.name}` : 'Coco_Batch';
  batch.name = cellTag ? `${baseName}_${cellTag}` : baseName;
  batch.frustumCulled = true;
  batch.perObjectFrustumCulled = false;
  batch.sortObjects = Boolean(material.transparent);

  const geoIds = new Map();
  let allGeometriesAdded = true;
  for (const [uuid, geo] of uniqueGeos) {
    try {
      geoIds.set(uuid, batch.addGeometry(geo));
    } catch {
      allGeometriesAdded = false;
      // Incompatible geometry stays attached as a standard fallback mesh.
    }
  }

  const canReuseBucketBounds =
    rootIsIdentity && cellSize > 0 && allGeometriesAdded && bounds !== null && !bounds.isEmpty();
  const batchBoundingBox = canReuseBucketBounds ? null : new THREE.Box3().makeEmpty();
  let addedInstances = 0;
  for (let i = 0; i < list.length; i++) {
    const mesh = list[i];
    const geoId = geoIds.get(mesh.geometry.uuid);
    if (geoId === undefined) continue;
    const instanceId = batch.addInstance(geoId);
    const instanceMatrix = rootIsIdentity
      ? mesh.matrixWorld
      : tempMatrix.multiplyMatrices(invRootMatrix, mesh.matrixWorld);
    batch.setMatrixAt(instanceId, instanceMatrix);
    if (mergedMaterial) {
      const srcMat = mesh.material;
      if (isEmissiveMerged) {
        const info = materialCache.get(srcMat.uuid);
        if (srcMat.vertexColors) {
          tempColor4.set(1, 1, 1, info.effectiveEmissiveIntensity);
        } else {
          tempColor4.set(
            srcMat.color.r,
            srcMat.color.g,
            srcMat.color.b,
            info.effectiveEmissiveIntensity,
          );
        }
        batch.setColorAt(instanceId, tempColor4);
      } else if (srcMat.vertexColors) {
        batch.setColorAt(instanceId, WHITE_COLOR);
      } else {
        batch.setColorAt(instanceId, srcMat.color);
      }
    }
    if (!canReuseBucketBounds) {
      unionInstanceBoundingBox(batchBoundingBox, mesh.geometry, instanceMatrix, tempBox);
    }
    replaced.push(mesh);
    addedInstances++;
  }

  if (addedInstances > 0) {
    const batchBoundingSphere = new THREE.Sphere();
    const finalBounds = canReuseBucketBounds ? bounds : batchBoundingBox;
    if (finalBounds.isEmpty()) {
      batchBoundingSphere.set(new THREE.Vector3(), 0);
    } else {
      finalBounds.getBoundingSphere(batchBoundingSphere);
    }
    batch.boundingSphere = batchBoundingSphere;
    root.add(batch);
  } else {
    batch.dispose();
  }
}

function detachReplacedMesh(mesh, root) {
  let node = mesh;
  const parent = node.parent;
  if (parent) parent.remove(node);
  node = parent;
  while (
    node &&
    node !== root &&
    node.children.length === 0 &&
    !node.isMesh &&
    !node.isLight &&
    !node.isCamera
  ) {
    const next = node.parent;
    if (next) next.remove(node);
    node = next;
  }
}

/**
 * Groups static GLTF meshes by 2D XZ spatial cell, material, and compatible
 * vertex-attribute layout into THREE.BatchedMesh batches with tight box-derived
 * bounding spheres for zero-CPU-cost batch-level frustum culling, detaches
 * replaced meshes, and prunes empty ancestor container nodes from the static
 * city scene graph. Yields between slices whenever elapsed work reaches
 * `frameBudgetMs` and reports bucket completion.
 */
export async function optimizeInstancingAsync(
  root,
  {
    frameBudgetMs = DEFAULT_OPTIMIZE_FRAME_BUDGET_MS,
    onProgress = null,
    yieldFrame = nextPaint,
    ...spatialOptions
  } = {},
) {
  const budget =
    Number.isFinite(frameBudgetMs) && frameBudgetMs >= 0
      ? frameBudgetMs
      : DEFAULT_OPTIMIZE_FRAME_BUDGET_MS;
  const now = () => globalThis.performance?.now?.() ?? Date.now();

  let sliceStart = now();
  root.updateMatrixWorld(true);
  if (now() - sliceStart >= budget) {
    await yieldFrame();
    sliceStart = now();
  }

  const bucketCtx = createInstancingBucketContext(root, spatialOptions);
  if (!bucketCtx) return;

  const { meshes } = bucketCtx;
  for (let i = 0; i < meshes.length; i++) {
    bucketStaticMesh(meshes[i], bucketCtx);
    if (
      (i & BUCKET_YIELD_CHUNK_MASK) === BUCKET_YIELD_CHUNK_MASK &&
      i + 1 < meshes.length &&
      now() - sliceStart >= budget
    ) {
      await yieldFrame();
      sliceStart = now();
    }
  }

  const state = finalizeInstancingBuckets(root, bucketCtx);

  const totalBuckets = state.buckets.length;
  if (totalBuckets > 0 && now() - sliceStart >= budget) {
    await yieldFrame();
    sliceStart = now();
  }

  for (let i = 0; i < totalBuckets; i++) {
    buildMaterialBatch(state.buckets[i], root, state);
    const completed = i + 1;
    if (completed < totalBuckets && now() - sliceStart >= budget) {
      onProgress?.({ completed, total: totalBuckets, ratio: completed / totalBuckets });
      await yieldFrame();
      sliceStart = now();
    }
  }

  onProgress?.({ completed: totalBuckets, total: totalBuckets, ratio: 1 });
  if (now() - sliceStart >= budget) {
    await yieldFrame();
    sliceStart = now();
  }

  const { replaced } = state;
  for (let i = 0; i < replaced.length; i++) {
    detachReplacedMesh(replaced[i], root);
    if ((i & 511) === 511 && i + 1 < replaced.length && now() - sliceStart >= budget) {
      await yieldFrame();
      sliceStart = now();
    }
  }
}

/**
 * Computes world matrices once for a static subtree and disables per-frame
 * matrixAutoUpdate on the root and every static descendant.
 */
export function freezeStaticMatrices(root) {
  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    obj.matrixAutoUpdate = false;
  });
}

/**
 * Interactive 3D Presentation Screens mounted inside BOTH Meeting Rooms!
 * Pressing [E] cycles live canvas-rendered slides right on the 3D conference room wall!
 */
function buildPresentationSlides(locale = getLocale()) {
  const npcCount = npcDefs.length;
  const cafeCount = spotDefs.filter((s) => s.kind === 'cafe').length;
  const entranceCount = doorwayCount;

  if (locale === 'ko') {
    return [
      {
        title: 'CIUDAD DE LOS MUERTOS · 도시 안내',
        subtitle: 'Casa del Consejo · 죽은 자들의 땅 마스터플랜',
        bullets: [
          `• 500m × 500m 야경 도시 · ${entranceCount}개 건물 입구 자유 입장`,
          `• 구불구불한 골목길 & ${benchCount}개 휴식 벤치 · ${cafeCount}개 테마 카페`,
          '• Estación Central 중앙역 · 순환 트램 3대 · 케이블카 2노선',
          '• 슈퍼마켓 2곳 · 컨퍼런스 회의실 2곳 · 촛불 성소 · 수정 동굴',
        ],
        accent: '#ff66d9',
        footer: (i, n) => `슬라이드 ${i + 1} / ${n}`,
      },
      {
        title: '트램 & 스카이 케이블카 노선',
        subtitle: '실시간 순환 트램 & Teleférico 운행 안내',
        bullets: [
          '• 트램 순환: 중앙역 → 동쪽 전망역 → 북쪽 성소역 → 서쪽 시장역',
          '• 마리골드 다리 위 이중 철교를 가로지르는 파노라마 야경',
          '• 케이블카 1호선: 왕관 전망대 ↔ 별빛 정상 (Mirador Estrellas)',
          '• 케이블카 2호선: 왕관 전망대 ↔ 스카이 회의실 (Sala Mirador)',
        ],
        accent: '#45fff4',
        footer: (i, n) => `슬라이드 ${i + 1} / ${n}`,
      },
      {
        title: 'DÍA DE MUERTOS 축제 & 주민',
        subtitle: '거리마다 펼쳐지는 인터랙티브 이벤트와 NPC',
        bullets: [
          `• ${npcCount}명의 개성 넘치는 해골 NPC (마리아치·바리스타·기관사·점장)`,
          `• ${eventCount}개 거리 이벤트: 꽃잎 회오리·풍등·불꽃놀이·기타 세레나데`,
          '• 슈퍼마켓 Pan de Muerto 시식 & Café de Olla 휴식 모드',
          '• 회의실 테이블에 둘러앉아 근접 음성 채팅으로 실시간 회의!',
        ],
        accent: '#ffc845',
        footer: (i, n) => `슬라이드 ${i + 1} / ${n}`,
      },
      {
        title: '팀 브레인스토밍 · 회의 보드',
        subtitle: '마이크를 켜고 동료들과 함께 대화해 보세요',
        bullets: [
          '• 안건 1: 오늘의 도시 탐험 코스 정하기 (트램 투어 추천!)',
          '• 안건 2: 최고의 야경 카페 & 벤치 스팟 투표하기',
          '• 안건 3: Mirador de las Estrellas에서 단체 불꽃놀이 보기',
          '• E 키를 다시 누르면 다음 슬라이드로 전환됩니다 ✦',
        ],
        accent: '#a682ff',
        footer: (i, n) => `슬라이드 ${i + 1} / ${n}`,
      },
    ];
  }

  return [
    {
      title: 'CIUDAD DE LOS MUERTOS · CITY OVERVIEW',
      subtitle: 'Casa del Consejo · Land of the Dead Masterplan',
      bullets: [
        `• 500m × 500m illuminated city · ${entranceCount} enterable doorways`,
        `• Winding alleys & ${benchCount} benches · ${cafeCount} themed cafés`,
        '• Estación Central · 3 circulating trolleys · 2 cable car lines',
        '• 2 markets · 2 conference rooms · Candle Sanctuary · Cenote Cave',
      ],
      accent: '#ff66d9',
      footer: (i, n) => `SLIDE ${i + 1} / ${n}`,
    },
    {
      title: 'TRANVÍA & TELEFÉRICO OPERATIONS',
      subtitle: 'Live Circulating Trolley & Sky Cable Car Routes',
      bullets: [
        '• Trolley Loop: Central → East Overlook → North → West Market',
        '• Panoramic double-viaduct crossing above Puente de Flores',
        '• Cable Car 1: Crown Hub ↔ Mirador de las Estrellas Summit',
        '• Cable Car 2: Crown Hub ↔ Sala Mirador Sky Conference',
      ],
      accent: '#45fff4',
      footer: (i, n) => `SLIDE ${i + 1} / ${n}`,
    },
    {
      title: 'DÍA DE MUERTOS FESTIVAL & RESIDENTS',
      subtitle: 'Interactive Street Events & Skeleton NPCs City-Wide',
      bullets: [
        `• ${npcCount} animated skeleton NPCs (mariachis, baristas & conductors)`,
        `• ${eventCount} street events: petal swirls, lanterns, fireworks & serenades`,
        '• Pan de Muerto market checkout & Café de Olla lounge seating',
        '• Pull up a conference chair and talk live with proximity voice!',
      ],
      accent: '#ffc845',
      footer: (i, n) => `SLIDE ${i + 1} / ${n}`,
    },
    {
      title: 'TEAM BRAINSTORMING · MEETING BOARD',
      subtitle: 'Toggle Mic On to chat live with fellow visitors',
      bullets: [
        '• Agenda 1: Pick today’s walking & scenic trolley tour route',
        '• Agenda 2: Vote on the best night-view café & bench spot',
        '• Agenda 3: Watch the fireworks finale at Mirador de las Estrellas',
        '• Press E again to advance to the next presentation slide ✦',
      ],
      accent: '#a682ff',
      footer: (i, n) => `SLIDE ${i + 1} / ${n}`,
    },
  ];
}

function drawFittedText(ctx, text, x, y, maxWidth, fontSize, weight = '') {
  let size = fontSize;
  const prefix = weight ? `${weight} ` : '';
  ctx.font = `${prefix}${size}px "Segoe UI", sans-serif`;
  while (size > 12 && ctx.measureText(text).width > maxWidth) {
    size -= 1;
    ctx.font = `${prefix}${size}px "Segoe UI", sans-serif`;
  }
  ctx.fillText(text, x, y, maxWidth);
}

const DEFAULT_MEETING_SCREEN_MOUNTS = [
  // Mount right in front of the back-wall screen frames inside BOTH Meeting Rooms!
  // Casa del Consejo: (154, 64, -3.6), d=13.5 -> back wall screen at north = 64 + 6.75 - 0.58 = 70.17, y = -3.6 + 2.55 = -1.05
  { spotId: 'meeting-consejo', x: 154, y: -1.05, north: 70.14 },
  // Sala Mirador: (186, 182, 8.1), d=10.5 -> back wall screen at north = 182 + 5.25 - 0.58 = 186.67, y = 8.1 + 2.55 = 10.65
  { spotId: 'meeting-mirador', x: 186, y: 10.65, north: 186.64 },
];

export function createPresentationScreens(
  scene,
  mounts = meetingScreenDefs,
  { imageLoader = sharedSlideImageLoader } = {},
) {
  const planeGeo = new THREE.PlaneGeometry(5.1, 2.35);
  const screens = new Map();

  function clearScreenImageSubscription(screen) {
    screen.unsubscribeImage?.();
    screen.unsubscribeImage = null;
    screen.activeImageUrl = null;
  }

  function currentSlides() {
    return buildPresentationSlides(getLocale());
  }

  function normalizeSlideIndex(index, length) {
    const n = Number.isFinite(index) ? Math.trunc(index) : 0;
    return ((n % length) + length) % length;
  }

  function stripBulletPrefix(line) {
    return String(line ?? '').replace(/^\s*•\s*/, '');
  }

  function getScreenSlides(screen) {
    return screen?.customDeck?.slides?.length ? screen.customDeck.slides : currentSlides();
  }

  function formatSlideFooter(slide, idx, total) {
    if (typeof slide.footer === 'function') return slide.footer(idx, total);
    return getLocale() === 'ko' ? `슬라이드 ${idx + 1} / ${total}` : `SLIDE ${idx + 1} / ${total}`;
  }

  function formatSlidePayload(screen, slides, idx) {
    const s = slides[idx];
    const isImage = s.kind === 'image';
    return {
      spotId: screen.spotId,
      index: idx,
      total: slides.length,
      kind: isImage ? 'image' : 'text',
      title: s.title || '',
      subtitle: isImage ? '' : s.subtitle || '',
      bullets: isImage || !Array.isArray(s.bullets) ? [] : s.bullets.map(stripBulletPrefix),
      url: isImage ? s.url || null : null,
      alt: isImage ? s.alt || '' : '',
      footer: formatSlideFooter(s, idx, slides.length),
      deckId: screen.customDeck?.id ?? null,
      deckTitle: screen.customDeck?.title ?? '',
      isCustomDeck: Boolean(screen.customDeck),
    };
  }

  function renderScreen(screen) {
    const slides = getScreenSlides(screen);
    const idx = normalizeSlideIndex(screen.slideIdx, slides.length);
    screen.slideIdx = idx;
    const s = slides[idx];
    const { ctx, tex } = screen;
    const accent = s.accent || '#45fff4';
    const grad = ctx.createLinearGradient(0, 0, 768, 384);
    grad.addColorStop(0, '#160d32');
    grad.addColorStop(1, '#2b1854');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 768, 384);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 8;
    ctx.strokeRect(14, 14, 740, 356);
    const footerText = formatSlideFooter(s, idx, slides.length);
    if (s.kind === 'image' && s.url) {
      const boxX = 28;
      const boxY = 26;
      const boxW = 712;
      const boxH = 296;
      ctx.fillStyle = '#0d0720';
      ctx.fillRect(boxX, boxY, boxW, boxH);
      const deckId = screen.customDeck?.id ?? null;
      if (screen.activeImageUrl !== s.url || !screen.unsubscribeImage) {
        clearScreenImageSubscription(screen);
        screen.activeImageUrl = s.url;
        screen.unsubscribeImage = imageLoader.subscribe(s.url, () => {
          if (
            (screen.customDeck?.id ?? null) === deckId &&
            screen.slideIdx === idx &&
            screen.activeImageUrl === s.url
          ) {
            renderScreen(screen);
          }
        });
      }
      const imageState = imageLoader.load(s.url);
      if (
        imageState.status === 'loaded' &&
        imageState.image &&
        imageState.image.naturalWidth > 0 &&
        imageState.image.naturalHeight > 0
      ) {
        const iw = imageState.image.naturalWidth;
        const ih = imageState.image.naturalHeight;
        const scale = Math.min(boxW / iw, boxH / ih);
        const dw = Math.max(1, Math.round(iw * scale));
        const dh = Math.max(1, Math.round(ih * scale));
        const dx = boxX + Math.round((boxW - dw) / 2);
        const dy = boxY + Math.round((boxH - dh) / 2);
        ctx.drawImage?.(imageState.image, dx, dy, dw, dh);
      } else if (imageState.status === 'error') {
        const isKo = getLocale() === 'ko';
        ctx.strokeStyle = '#ff7b9c';
        ctx.lineWidth = 2;
        ctx.strokeRect(boxX + 4, boxY + 4, boxW - 8, boxH - 8);
        ctx.fillStyle = '#ff9ab8';
        drawFittedText(
          ctx,
          isKo ? '슬라이드 이미지를 불러오지 못했습니다' : 'Slide image failed to load',
          48,
          164,
          672,
          22,
          'bold',
        );
        ctx.fillStyle = '#e6d8f5';
        drawFittedText(
          ctx,
          isKo
            ? '슬라이드 리더에서 다시 시도를 선택해 주세요'
            : 'Select Retry in the slide reader to reload',
          48,
          202,
          672,
          16,
        );
      } else {
        const isKo = getLocale() === 'ko';
        ctx.fillStyle = '#8bf7e8';
        drawFittedText(
          ctx,
          isKo ? '슬라이드 이미지 불러오는 중…' : 'Loading slide image…',
          48,
          164,
          672,
          20,
          'bold',
        );
        const caption = s.alt || s.title || '';
        if (caption) {
          ctx.fillStyle = '#d6c4ec';
          drawFittedText(ctx, caption, 48, 202, 672, 16);
        }
      }
      ctx.fillStyle = accent;
      drawFittedText(ctx, s.title || '', 34, 352, 550, 18, 'bold');
      ctx.fillStyle = '#c8b2e8';
      ctx.font = 'bold 16px "Segoe UI", sans-serif';
      ctx.fillText(footerText, 605, 352, 125);
    } else {
      clearScreenImageSubscription(screen);
      ctx.fillStyle = accent;
      drawFittedText(ctx, s.title || '', 42, 68, 684, 26, 'bold');
      ctx.fillStyle = '#ffe5b0';
      if (s.subtitle) {
        drawFittedText(ctx, s.subtitle, 42, 106, 684, 20);
      }
      ctx.fillStyle = '#f5e8ff';
      const bullets = Array.isArray(s.bullets) ? s.bullets : [];
      const bulletStep = bullets.length > 4 ? 32 : 44;
      const bulletStartY = s.subtitle ? 156 : 126;
      bullets.forEach((line, i) => {
        const text = /^\s*•/.test(line) ? line : `• ${line}`;
        drawFittedText(
          ctx,
          text,
          44,
          bulletStartY + i * bulletStep,
          680,
          bullets.length > 4 ? 17 : 19,
        );
      });
      ctx.fillStyle = '#c8b2e8';
      ctx.font = 'bold 16px "Segoe UI", sans-serif';
      ctx.fillText(footerText, 605, 348, 125);
    }
    tex.needsUpdate = true;
    return formatSlidePayload(screen, slides, idx);
  }

  function syncMounts(nextMounts) {
    const list = nextMounts?.length ? nextMounts : DEFAULT_MEETING_SCREEN_MOUNTS;
    for (const mount of list) {
      if (!mount?.spotId || screens.has(mount.spotId)) continue;
      const canvas = document.createElement('canvas');
      canvas.width = 768;
      canvas.height = 384;
      const ctx = canvas.getContext('2d');
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      const mat = new THREE.MeshBasicMaterial({ map: tex });
      const mesh = new THREE.Mesh(planeGeo, mat);
      mesh.position.set(mount.x, mount.y, -mount.north);
      scene.add(mesh);
      const screen = {
        spotId: mount.spotId,
        canvas,
        ctx,
        tex,
        mat,
        mesh,
        slideIdx: 0,
        customDeck: null,
        activeImageUrl: null,
        unsubscribeImage: null,
      };
      renderScreen(screen);
      screens.set(mount.spotId, screen);
    }
  }

  syncMounts(mounts);

  function resolveScreen(spotId) {
    if (spotId === undefined || spotId === null) {
      return screens.values().next().value ?? null;
    }
    return typeof spotId === 'string' ? (screens.get(spotId) ?? null) : null;
  }

  return {
    getSlide(spotId) {
      const screen = resolveScreen(spotId);
      if (!screen) return null;
      const slides = getScreenSlides(screen);
      const idx = normalizeSlideIndex(screen.slideIdx, slides.length);
      return formatSlidePayload(screen, slides, idx);
    },
    getSlides() {
      const result = {};
      for (const [spotId, screen] of screens) {
        result[spotId] = screen.slideIdx;
      }
      return result;
    },
    setSlide(spotId, index) {
      const screen = resolveScreen(spotId);
      if (!screen) return null;
      const slides = getScreenSlides(screen);
      screen.slideIdx = normalizeSlideIndex(index, slides.length);
      return renderScreen(screen);
    },
    setSlides(slideMap) {
      for (const [spotId, screen] of screens) {
        const slides = getScreenSlides(screen);
        const raw = slideMap && typeof slideMap === 'object' ? slideMap[spotId] : 0;
        screen.slideIdx = normalizeSlideIndex(Number.isInteger(raw) ? raw : 0, slides.length);
        renderScreen(screen);
      }
    },
    setDeck(spotId, deck, slideIndex = 0) {
      const screen = resolveScreen(spotId);
      if (!screen) return null;
      clearScreenImageSubscription(screen);
      imageLoader.clear();
      screen.customDeck = deck?.slides?.length ? deck : null;
      const slides = getScreenSlides(screen);
      screen.slideIdx = normalizeSlideIndex(slideIndex, slides.length);
      return renderScreen(screen);
    },
    setDecks(deckMap, slideMap = null) {
      imageLoader.clear();
      for (const [spotId, screen] of screens) {
        clearScreenImageSubscription(screen);
        const nextDeck = deckMap && typeof deckMap === 'object' ? deckMap[spotId] : null;
        screen.customDeck = nextDeck?.slides?.length ? nextDeck : null;
        const slides = getScreenSlides(screen);
        const raw = slideMap && typeof slideMap === 'object' ? slideMap[spotId] : screen.slideIdx;
        screen.slideIdx = normalizeSlideIndex(Number.isInteger(raw) ? raw : 0, slides.length);
        renderScreen(screen);
      }
    },
    stepSlide(spotId, delta = 1) {
      const screen = resolveScreen(spotId);
      if (!screen) return null;
      const slides = getScreenSlides(screen);
      const step = delta < 0 ? -1 : 1;
      screen.slideIdx = normalizeSlideIndex(screen.slideIdx + step, slides.length);
      return renderScreen(screen);
    },
    refreshLocale() {
      for (const screen of screens.values()) {
        renderScreen(screen);
      }
    },
    syncMounts,
  };
}

function makePrng(seed) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function driftingPetals() {
  const size = 1800;
  const points = new Float32Array(size * 3);
  const seeds = new Float32Array(size);
  const random = makePrng(92173);
  for (let i = 0; i < size; i++) {
    const tide = i < 720;
    points[i * 3] = tide ? (i % 2 ? -1 : 1) * (4.04 + random() * 0.85) : (random() - 0.5) * 440;
    points[i * 3 + 1] = tide ? -2 : 0.8 + random() * 26.0;
    points[i * 3 + 2] = tide ? 7 - random() * 45 : -20 - random() * 460;
    seeds[i] = random();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(points, 3));
  geo.setAttribute('seed', new THREE.BufferAttribute(seeds, 1));
  const material = new THREE.ShaderMaterial({
    uniforms: { elapsed: { value: 0 } },
    vertexShader: `uniform float elapsed; attribute float seed; varying float tint, opacity;
      void main() {
        vec3 p = position;
        p.x += sin(elapsed*.73+seed*32.4)*.45;
        p.z += cos(elapsed*.65+seed*16.5)*.45;
        if (p.y < 0.) {
          float drop = mod(seed*12.5+elapsed*(.62+seed*1.1),12.5);
          p.y = .32-drop;
          opacity = (1.-smoothstep(7.,12.5,drop))*.64;
        } else {
          p.y += sin(elapsed*.72+seed*28.4)*1.15;
          opacity = .36+sin(elapsed*.91+seed*27.)*.18;
        }
        tint = seed;
        vec4 view = modelViewMatrix * vec4(p,1.);
        gl_Position = projectionMatrix * view;
        gl_PointSize = clamp(120. * (.52 + seed*.72) / -view.z, 1.2, 10.);
      }`,
    fragmentShader: `varying float tint, opacity; void main() {
      float l = length(gl_PointCoord-.5);
      vec3 col = mix(vec3(1.,.26,.02), vec3(1.,.82,.32), tint);
      gl_FragColor = vec4(col, (1.-smoothstep(.08,.5,l))*opacity);
      #include <colorspace_fragment>
    }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const group = new THREE.Points(geo, material);
  group.frustumCulled = false;
  return group;
}

export const RENDERER_OPTIONS = Object.freeze({
  antialias: false,
  powerPreference: 'high-performance',
});

export function createPostProcessing(renderer, scene, camera) {
  const post = new EffectComposer(renderer);
  const renderPass = new RenderPass(scene, camera);
  // High threshold (1.20) ensures ONLY glowing fairy lights, candles, neon trim & windows bloom crisply!
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.28, 0.38, 1.2);
  const setBloomSize = bloomPass.setSize.bind(bloomPass);
  // Prevent EffectComposer.setSize() from scaling bloom targets by pixelRatio;
  // setSize() below sizes bloom explicitly in CSS pixels.
  bloomPass.setSize = () => {};
  const outputPass = new OutputPass();

  post.addPass(renderPass);
  post.addPass(bloomPass);
  post.addPass(outputPass);

  function setSize(width, height) {
    const pixelRatio = renderer.getPixelRatio();
    post.setPixelRatio(pixelRatio);
    post.setSize(width, height);
    // Never upscale bloom above the drawing buffer (e.g. when devicePixelRatio < 1).
    const bloomScale = Math.min(1, pixelRatio);
    setBloomSize(width * bloomScale, height * bloomScale);
  }

  function dispose() {
    post.dispose();
    bloomPass.dispose();
    outputPass.dispose();
    renderPass.dispose?.();
  }

  return { post, renderPass, bloomPass, outputPass, setSize, dispose };
}

export function createCanvasBoundsCache(canvas) {
  const rect = { left: 0, top: 0, width: 0, height: 0 };

  function refresh() {
    const bounds =
      typeof canvas?.getBoundingClientRect === 'function' ? canvas.getBoundingClientRect() : null;
    rect.left = bounds?.left ?? 0;
    rect.top = bounds?.top ?? 0;
    rect.width = bounds?.width || canvas?.clientWidth || 0;
    rect.height = bounds?.height || canvas?.clientHeight || 0;
    return rect;
  }

  function get() {
    if (!rect.width || !rect.height) {
      refresh();
    }
    return rect;
  }

  return { refresh, get };
}

export function createWorld(canvas, names, initialGraphics) {
  let graphics = resolveGraphicsSettings(initialGraphics);
  const renderer = new THREE.WebGLRenderer({
    canvas,
    ...RENDERER_OPTIONS,
  });
  renderer.info.autoReset = false;
  function applyPixelRatio() {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, graphics.pixelRatioCap));
  }
  applyPixelRatio();
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  let cityStats = { batches: 0, nodes: 0 };
  canvas.__renderInfo = () => ({
    calls: renderer.info.render.calls,
    triangles: renderer.info.render.triangles,
    cityBatches: cityStats.batches,
    cityNodes: cityStats.nodes,
    pixelRatio: renderer.getPixelRatio(),
    graphicsPreset: graphics.preset,
    bloom: graphics.bloom,
    voiceRangeHalo: getVoiceRangeHaloState(),
  });

  const scene = new THREE.Scene();
  // Rich deep Pixar Coco violet twilight mist tuned for 4x city depth (500m+ visibility!)
  scene.fog = new THREE.FogExp2('#251858', 0.0024);

  // Pixar Coco rich night-vs-jewel-lights contrast: deep indigo ambient + warm marigold key + vivid orchid/cyan rim!
  scene.add(new THREE.HemisphereLight('#c4a0f5', '#6b2c5e', 1.06));
  const key = new THREE.DirectionalLight('#ffdba8', 1.24);
  key.position.set(-45, 78, 38);
  scene.add(key);
  const rimViolet = new THREE.DirectionalLight('#9e5eff', 0.96);
  rimViolet.position.set(58, 36, -85);
  scene.add(rimViolet);
  const rimAqua = new THREE.DirectionalLight('#35daf0', 0.44);
  rimAqua.position.set(-65, 24, -140);
  scene.add(rimAqua);

  // Dynamic personal warm candlelight bounce (illuminates enterable rooms & bumpy alleys without washing out walls!)
  const personalLight = new THREE.PointLight('#ffb652', 3.2, 18, 1.6);
  scene.add(personalLight);
  const accentLight = new THREE.PointLight('#ff42d0', 2.8, 28, 1.6);
  accentLight.position.set(0, 6, -80);
  scene.add(accentLight);

  const sky = firmament();
  const petals = driftingPetals();
  const lanterns = createSkyLanterns();
  const fireworks = createFireworks();
  const fireflies = createWonderlandFireflies();
  scene.add(sky, petals, lanterns.points, fireworks.points, fireflies.points);

  const screens = createPresentationScreens(scene);
  let voiceRangeHalo = null;
  let voiceRangeState = {
    micState: 'off',
    photoMode: false,
    reducedMotion: false,
    privateZone: null,
  };
  const emptyVoiceRangeState = () => {
    const zone = voiceRangeState.privateZone;
    const isPrivateZone = Boolean(
      zone &&
        Number.isFinite(zone.x) &&
        Number.isFinite(zone.north) &&
        Number.isFinite(zone.radius) &&
        zone.radius > 0,
    );
    return {
      visible: false,
      standby: voiceRangeState.micState === 'standby',
      reducedMotion: voiceRangeState.reducedMotion,
      mode: isPrivateZone ? 'private-zone' : 'open',
      privateZoneId: isPrivateZone ? (zone.id ?? null) : null,
      innerRadius: isPrivateZone ? zone.radius : VOICE_HALO_INNER_RADIUS,
      outerRadius: isPrivateZone ? null : VOICE_HALO_OUTER_RADIUS,
      effectiveRadius: isPrivateZone ? zone.radius : VOICE_HALO_OUTER_RADIUS,
      outerVisible: false,
      x: 0,
      y: 0,
      z: 0,
      innerScale: 1,
    };
  };
  function getVoiceRangeHaloState() {
    return voiceRangeHalo ? voiceRangeHalo.getState() : emptyVoiceRangeState();
  }
  const ensureVoiceRangeHalo = createSingleFlightLoader(
    () =>
      import('./voice-range-halo.js').then(({ createVoiceRangeHalo }) => {
        voiceRangeHalo = createVoiceRangeHalo();
        scene.add(voiceRangeHalo.group);
        return voiceRangeHalo;
      }),
    { fallback: null },
  );
  function getPointScale() {
    return height * renderer.getPixelRatio() * 0.5;
  }
  let alebrijes = null;
  let createAlebrijesFlock = null;
  const mountAlebrijes = (defs = alebrijeDefs) => {
    if (!createAlebrijesFlock) return null;
    if (alebrijes?.syncDefinitions(defs)) return alebrijes;
    alebrijes?.dispose();
    alebrijes = createAlebrijesFlock(scene, defs?.length ? defs : undefined);
    alebrijes.setScale(getPointScale());
    alebrijes.setDensity(graphics.particleDensity);
    return alebrijes;
  };
  const ensureAlebrijes = createSingleFlightLoader(
    () =>
      import('./alebrijes.js').then(({ createSoaringAlebrijes: createFlock }) => {
        createAlebrijesFlock = createFlock;
        return mountAlebrijes(alebrijeDefs);
      }),
    { fallback: null },
  );
  let expansionOverlays = null;
  let expansionOverlaysModule = null;
  let runtimeBenches = null;
  const hasRuntimeBenches = (defs = benchDefs) =>
    Array.isArray(defs) && defs.some((b) => b?.runtime);
  const mountRuntimeBenches = (defs = benchDefs) => {
    if (!expansionOverlaysModule) return null;
    runtimeBenches?.dispose();
    runtimeBenches = expansionOverlaysModule.createRuntimeBenches(scene, defs);
    return runtimeBenches;
  };
  const ensureExpansionOverlays = createSingleFlightLoader(
    () =>
      import('./expansion-overlays.js').then((m) => {
        expansionOverlaysModule = m;
        const overlays = m.buildExpansionOverlays(scene, overlayDefs);
        const disposeOverlays = overlays.dispose.bind(overlays);
        overlays.dispose = () => {
          runtimeBenches?.dispose();
          runtimeBenches = null;
          disposeOverlays();
        };
        expansionOverlays = overlays;
        mountRuntimeBenches(benchDefs);
        return expansionOverlays;
      }),
    { fallback: null },
  );
  let fountainSparkles = null;
  let transitSystem = null;
  let npcSystem = null;
  const districtSystems = createDistrictSystemsLoader(scene, names, {
    getPointScale,
    getParticleDensity: () => graphics.particleDensity,
    onTransit: (system) => {
      transitSystem = system;
    },
    onNpcs: (system) => {
      npcSystem = system;
    },
  });
  let districtInitialized = false;

  function applyParticleDensity() {
    const d = graphics.particleDensity;
    petals.geometry.setDrawRange(
      0,
      scaleParticleCount(petals.geometry.attributes.position.count, d),
    );
    lanterns.setDensity(d);
    fireflies.setDensity(d);
    fireworks.setDensity(graphics.particleDensity);
    fountainSparkles?.setDensity(d);
    alebrijes?.setDensity(graphics.particleDensity);
    npcSystem?.setDensity(graphics.particleDensity);
  }
  applyParticleDensity();

  const outdoorFog = new THREE.Color('#251858');
  const caveFog = new THREE.Color('#123d5c');
  const tunnelFog = new THREE.Color('#3b194d');
  let targetMood = 'outdoor';
  let sitting = false;
  let riding = false;
  let eyeHeight = EYE_HEIGHT;
  let hadPlayer = false;
  const localAvatarUpdate = { x: 0, north: 0, floor: 0, angle: 0, sitting: false };
  let cameraMode = 'first-person';
  let selfieOrbit = false;
  let photoFov = null;
  let cameraBlend = 0;
  let targetZoomDistance = DEFAULT_CAMERA_ZOOM_DISTANCE;
  let zoomDistance = DEFAULT_CAMERA_ZOOM_DISTANCE;
  let armDistance = 0;
  let orbitYaw = 0;
  let orbitPitch = -0.08;
  const accentGoal = new THREE.Vector3();
  const sightingCamDir = new THREE.Vector3();
  let reducedMotionActive = false;

  const camera = new THREE.PerspectiveCamera(VISTA_FOV, 1, 0.085, graphics.drawDistance);
  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  let cameraMatrixDirty = true;
  let cameraPoseVersion = 0;
  let lastCamPosX = Number.NaN;
  let lastCamPosY = Number.NaN;
  let lastCamPosZ = Number.NaN;
  let lastCamQuatX = Number.NaN;
  let lastCamQuatY = Number.NaN;
  let lastCamQuatZ = Number.NaN;
  let lastCamQuatW = Number.NaN;
  let lastCamFov = Number.NaN;
  let lastCamAspect = Number.NaN;
  function syncCameraMatrix() {
    const pos = camera.position;
    const quat = camera.quaternion;
    const poseChanged =
      pos.x !== lastCamPosX ||
      pos.y !== lastCamPosY ||
      pos.z !== lastCamPosZ ||
      quat.x !== lastCamQuatX ||
      quat.y !== lastCamQuatY ||
      quat.z !== lastCamQuatZ ||
      quat.w !== lastCamQuatW ||
      camera.fov !== lastCamFov ||
      camera.aspect !== lastCamAspect;
    if (poseChanged) {
      lastCamPosX = pos.x;
      lastCamPosY = pos.y;
      lastCamPosZ = pos.z;
      lastCamQuatX = quat.x;
      lastCamQuatY = quat.y;
      lastCamQuatZ = quat.z;
      lastCamQuatW = quat.w;
      lastCamFov = camera.fov;
      lastCamAspect = camera.aspect;
      cameraPoseVersion += 1;
      cameraMatrixDirty = true;
    }
    if (cameraMatrixDirty || camera.matrixWorldNeedsUpdate) {
      camera.updateMatrixWorld();
      cameraMatrixDirty = false;
    }
  }
  function preparePointerRay(clientX, clientY, pickerFn) {
    if (contextLost) return null;
    if (!pickerFn) {
      ensureGroundRing();
      return null;
    }
    const rect = canvasBounds.get();
    if (!rect.width || !rect.height) return null;
    pointerNdc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    if (cameraMatrixDirty || camera.matrixWorldNeedsUpdate) {
      camera.updateMatrixWorld();
      cameraMatrixDirty = false;
    }
    raycaster.setFromCamera(pointerNdc, camera);
    return raycaster.ray;
  }
  let groundRing = null;
  let pickGroundPointFn = null;
  let pickVisitorFromRayFn = null;
  const groundRingState = {
    hover: null,
    target: null,
    blocked: null,
    reducedMotion: false,
  };
  let groundRingPhotoMode = false;
  const cloneRingPoint = (p) => (p ? { ...p } : null);
  const emptyGroundRingState = () => ({
    hoverVisible: false,
    targetVisible: false,
    blockedVisible: false,
    running: false,
    rippleScale: 1,
    blockedScale: 1,
    chevronY: 0.42,
    ...groundRingState,
  });
  const clearGroundRing = () =>
    groundRing?.update({
      reducedMotion: groundRingState.reducedMotion,
    });
  const ensureGroundRing = createSingleFlightLoader(
    () =>
      Promise.all([
        import('./ground-ring.js'),
        import('./click-to-move.js'),
        import('./visitor-pick.js'),
      ]).then(([{ createGroundRing }, { pickGroundPoint }, { pickVisitorFromRay }]) => {
        if (!groundRing) {
          groundRing = createGroundRing();
          scene.add(groundRing.group);
        }
        pickGroundPointFn = pickGroundPoint;
        pickVisitorFromRayFn = pickVisitorFromRay;
        return groundRing;
      }),
    { fallback: null },
  );
  let postProcessing = null;
  const characters = createLazyCharacterController(scene, names, {
    getCameraMode: () => cameraMode,
    focusFallback: () => canvas.focus({ preventScroll: true }),
  });
  let width = 1;
  let height = 1;
  const canvasBounds = createCanvasBoundsCache(canvas);
  let contextLost = false;
  let yaw = 0;
  let pitch = START_PITCH;
  let lookSensitivity = DEFAULT_LOOK_SENSITIVITY;
  let invertY = DEFAULT_INVERT_Y;
  let stationChimeCb = null;

  function handleStationChime(tr, st) {
    const platform = st?.platform;
    if (platform) {
      npcSystem?.reactToTransitArrival?.('trolley', platform[0], platform[1], platform[2]);
    }
    stationChimeCb?.(tr, st);
  }

  function handleCableCarArrival(_cc, terminal) {
    const platform = terminal?.platform;
    if (platform) {
      npcSystem?.reactToTransitArrival?.('cablecar', platform[0], platform[1], platform[2]);
    }
  }

  function ensurePostProcessing() {
    if (!postProcessing) {
      postProcessing = createPostProcessing(renderer, scene, camera);
      postProcessing.setSize(width, height);
    }
    return postProcessing;
  }

  function disposePostProcessing() {
    if (!postProcessing) return;
    postProcessing.dispose();
    postProcessing = null;
  }

  function renderScene(dt) {
    if (graphics.bloom) {
      ensurePostProcessing().post.render(dt);
    } else {
      renderer.render(scene, camera);
    }
  }

  function resize() {
    canvasBounds.refresh();
    const nextWidth = canvas.clientWidth;
    const nextHeight = canvas.clientHeight;
    if (!nextWidth || !nextHeight) return;
    width = nextWidth;
    height = nextHeight;
    if (contextLost) return;
    renderer.setSize(width, height, false);
    if (graphics.bloom) {
      if (!postProcessing) {
        postProcessing = createPostProcessing(renderer, scene, camera);
      }
      postProcessing.setSize(width, height);
    }
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    if (camera.aspect !== lastCamAspect) {
      lastCamAspect = camera.aspect;
      cameraPoseVersion += 1;
      cameraMatrixDirty = true;
    }
    const pointScale = getPointScale();
    fireworks.points.material.uniforms.uScale.value = pointScale;
    for (const p of [lanterns, fountainSparkles, fireflies]) {
      if (p) p.points.material.uniforms.uScale.value = pointScale;
    }
    npcSystem?.setScale(pointScale);
    alebrijes?.setScale(pointScale);
  }

  resize();
  window.addEventListener('resize', resize);

  let contextHandlers = {};

  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    contextLost = true;
    contextHandlers.onContextLost?.();
  });

  canvas.addEventListener('webglcontextrestored', () => {
    contextLost = false;
    applyPixelRatio();
    resize();
    try {
      renderer.compile(scene, camera);
    } catch {
      // Synthetic context restore events in tests may not reset driver state.
    }
    contextHandlers.onContextRestored?.();
  });

  function setCameraMode(mode) {
    cameraMode = mode === 'third-person' ? 'third-person' : 'first-person';
    if (cameraMode === 'first-person') {
      selfieOrbit = false;
    }
    characters.setLocalVisible(cameraMode === 'third-person', LOCAL_VISIBILITY_OPTIONS);
    return cameraMode;
  }

  return {
    get yaw() {
      return yaw;
    },
    get contextLost() {
      return contextLost;
    },
    get pitch() {
      return pitch;
    },
    get cameraMode() {
      return cameraMode;
    },
    get cameraZoomDistance() {
      return targetZoomDistance;
    },
    get selfieOrbit() {
      return selfieOrbit;
    },
    get transit() {
      return transitSystem;
    },
    get npcs() {
      return npcSystem;
    },
    get alebrijes() {
      return alebrijes;
    },
    syncAlebrijes(defs = alebrijeDefs) {
      if (!defs?.length) return Promise.resolve(alebrijes);
      if (alebrijes) return Promise.resolve(mountAlebrijes(defs));
      return districtInitialized || ensureAlebrijes.peek()
        ? ensureAlebrijes().then((f) => (f ? mountAlebrijes(defs) : null))
        : Promise.resolve(null);
    },
    syncExpansionOverlays(defs = overlayDefs) {
      const apply = (ov) => {
        ov?.mount(defs);
        if (!runtimeBenches && hasRuntimeBenches()) mountRuntimeBenches();
        return ov;
      };
      if (expansionOverlays) return Promise.resolve(apply(expansionOverlays));
      return defs?.length > 0 || hasRuntimeBenches()
        ? ensureExpansionOverlays().then(apply)
        : Promise.resolve(null);
    },
    getRendererInfo() {
      return readWebglRendererInfo(renderer.getContext?.());
    },
    setGraphicsQuality(next = {}) {
      const nextPreset = next.preset !== undefined ? next.preset : graphics.preset;
      const nextBloom =
        next.bloom !== undefined
          ? next.bloom
          : next.preset !== undefined
            ? undefined
            : graphics.bloom;
      graphics = resolveGraphicsSettings({ preset: nextPreset, bloom: nextBloom });
      applyPixelRatio();
      applyParticleDensity();
      if (camera.far !== graphics.drawDistance) {
        camera.far = graphics.drawDistance;
        camera.updateProjectionMatrix();
      }
      if (!graphics.bloom) {
        disposePostProcessing();
      }
      resize();
      return { ...graphics };
    },
    setCameraPreferences({ cameraMode: nextMode, zoomDistance: nextZoomDistance } = {}) {
      if (nextMode !== undefined) {
        setCameraMode(nextMode);
        cameraBlend = cameraMode === 'third-person' ? 1 : 0;
      }
      if (nextZoomDistance !== undefined) {
        const clamped = clampCameraZoomDistance(nextZoomDistance);
        targetZoomDistance = clamped;
        zoomDistance = clamped;
      }
      return {
        cameraMode,
        zoomDistance: targetZoomDistance,
      };
    },
    toggleCameraMode() {
      return setCameraMode(cameraMode === 'third-person' ? 'first-person' : 'third-person');
    },
    adjustCameraZoom(deltaY, deltaMode = 0) {
      const result = stepCameraZoom({
        mode: cameraMode,
        distance: targetZoomDistance,
        deltaY,
        deltaMode,
      });
      targetZoomDistance = result.distance;
      if (result.modeChanged) {
        if (result.mode === 'third-person') {
          zoomDistance = result.distance;
        }
        setCameraMode(result.mode);
      }
      return {
        cameraMode,
        zoomDistance: targetZoomDistance,
        modeChanged: result.modeChanged,
      };
    },
    setSelfieOrbit(active) {
      const next = Boolean(active);
      if (next && !selfieOrbit) {
        cameraMode = 'third-person';
        orbitYaw = yaw;
        orbitPitch = -0.08;
      }
      selfieOrbit = next;
      characters.setLocalVisible(cameraMode === 'third-person', LOCAL_VISIBILITY_OPTIONS);
      return selfieOrbit;
    },
    toggleSelfieOrbit() {
      return this.setSelfieOrbit(!selfieOrbit);
    },
    setPhotoFov(fov) {
      photoFov = clampPhotoFov(fov);
      return photoFov;
    },
    resetPhotoFov() {
      photoFov = null;
      return FIRST_PERSON_FOV;
    },
    setRiding(active) {
      riding = Boolean(active);
    },
    getBeaconHost() {
      return { scene, camera, getViewport: () => ({ width, height }) };
    },
    setLocalPlayer(player) {
      characters.setLocalPlayer(player);
    },
    triggerLocalEmote(emote, origin = null) {
      characters.triggerLocalEmote(emote);
      if (origin && Number.isFinite(origin.x + origin.north + origin.floor)) {
        npcSystem?.reactToEmote?.(emote, origin.x, origin.north, origin.floor);
        alebrijes?.reactToEmote?.(emote, origin.x, origin.north, origin.floor, {
          actorId: origin.id ?? 'local',
          reducedMotion: reducedMotionActive || voiceRangeState.reducedMotion,
        });
      }
    },
    showLocalBubble(text, kind = 'chat') {
      characters.showLocalBubble(text, kind);
    },
    setLocalQuietMode(enabled) {
      characters.setLocalQuietMode(enabled);
    },
    setLocalHandRaised(raised) {
      characters.setLocalHandRaised(raised);
    },
    setLocalHost(isHost) {
      characters.setLocalHost(isHost);
    },
    setVoiceRangeHalo({ micState, photoMode, reducedMotion, privateZone } = {}) {
      if (micState !== undefined) voiceRangeState.micState = micState;
      if (photoMode !== undefined) voiceRangeState.photoMode = Boolean(photoMode);
      if (reducedMotion !== undefined) voiceRangeState.reducedMotion = Boolean(reducedMotion);
      if (privateZone !== undefined) voiceRangeState.privateZone = privateZone || null;
      const { micState: m, photoMode: pm, reducedMotion: rm, privateZone: pz } = voiceRangeState;
      if (shouldShowVoiceRangeHalo({ micState: m, photoMode: pm, hasPlayer: hadPlayer })) {
        ensureVoiceRangeHalo();
      } else {
        voiceRangeHalo?.update({
          player: null,
          visible: false,
          standby: m === 'standby',
          reducedMotion: rm,
          privateZone: pz,
        });
      }
      return getVoiceRangeHaloState();
    },
    pickVisitor(clientX, clientY) {
      const ray = preparePointerRay(clientX, clientY, pickVisitorFromRayFn);
      if (!ray) return null;
      const actorMap = characters.getActors();
      if (!actorMap) return null;
      return pickVisitorFromRayFn({
        origin: ray.origin,
        direction: ray.direction,
        actors: actorMap,
        clipCameraSegment,
      });
    },
    setVisitorNameplateExpanded(activeId = null) {
      characters.setNameplateExpanded(activeId);
    },
    pickGround(clientX, clientY) {
      const ray = preparePointerRay(clientX, clientY, pickGroundPointFn);
      if (!ray) return null;
      return pickGroundPointFn({
        origin: ray.origin,
        direction: ray.direction,
        floorAt,
        canStand,
        clipCameraSegment,
      });
    },
    getCameraPoseVersion() {
      return cameraPoseVersion;
    },
    setGroundRing({ hover, target, blocked, photoMode, reducedMotion } = {}) {
      if (hover !== undefined) groundRingState.hover = cloneRingPoint(hover);
      if (target !== undefined) groundRingState.target = cloneRingPoint(target);
      if (blocked !== undefined) groundRingState.blocked = cloneRingPoint(blocked);
      if (photoMode !== undefined) groundRingPhotoMode = Boolean(photoMode);
      if (reducedMotion !== undefined) groundRingState.reducedMotion = Boolean(reducedMotion);
      if (
        !groundRingPhotoMode &&
        (groundRingState.hover || groundRingState.target || groundRingState.blocked)
      ) {
        ensureGroundRing();
      } else {
        clearGroundRing();
      }
      return groundRing ? groundRing.getState() : emptyGroundRingState();
    },
    ensureGroundRing,
    isGroundRingReady() {
      return Boolean(groundRing && pickGroundPointFn && pickVisitorFromRayFn);
    },
    getCameraSightingPose() {
      camera.getWorldDirection(sightingCamDir);
      const fov = Number.isFinite(photoFov) ? photoFov : camera.fov || FIRST_PERSON_FOV;
      const aspect = camera.aspect || (width && height ? width / height : 16 / 9);
      const halfVerticalRad = (fov * Math.PI) / 360;
      const halfConeRad = Math.atan(Math.tan(halfVerticalRad) * Math.max(1, aspect));
      return {
        x: camera.position.x,
        north: -camera.position.z,
        floor: camera.position.y - 1.65,
        yaw: Math.atan2(sightingCamDir.x, -sightingCamDir.z),
        pitch: Math.asin(THREE.MathUtils.clamp(sightingCamDir.y, -1, 1)),
        fov,
        minCosAngle: THREE.MathUtils.clamp(Math.cos(halfConeRad), 0.35, 0.96),
      };
    },
    captureFrame() {
      if (contextLost) return Promise.resolve(null);
      renderer.info.reset();
      if (graphics.bloom) {
        ensurePostProcessing().post.render(0);
      } else {
        renderer.render(scene, camera);
      }
      return new Promise((resolve) => {
        if (typeof canvas.toBlob === 'function') {
          canvas.toBlob((blob) => resolve(blob ?? null), 'image/png');
        } else {
          resolve(null);
        }
      });
    },
    setContextHandlers(handlers = {}) {
      contextHandlers = { ...contextHandlers, ...handlers };
    },
    initDistrict() {
      if (!districtInitialized) {
        districtInitialized = true;
        const pointScale = getPointScale();
        fountainSparkles = createFountainSparkles();
        fountainSparkles.points.material.uniforms.uScale.value = pointScale;
        fountainSparkles.setDensity(graphics.particleDensity);
        scene.add(fountainSparkles.points);
        ensureAlebrijes();
        screens.syncMounts(meetingScreenDefs);
        screens.refreshLocale();
        if (overlayDefs.length > 0 || hasRuntimeBenches()) {
          ensureExpansionOverlays();
        }
      }
      return districtSystems.init();
    },
    onStationChime(cb) {
      stationChimeCb = cb;
    },
    stepMeetingSlide(spotId, delta = 1) {
      return screens.stepSlide(spotId, delta);
    },
    setMeetingSlide(spotId, index) {
      return screens.setSlide(spotId, index);
    },
    setMeetingSlides(slideMap) {
      screens.setSlides(slideMap);
    },
    setMeetingDeck(spotId, deck, slideIndex = 0) {
      return screens.setDeck(spotId, deck, slideIndex);
    },
    setMeetingDecks(deckMap, slideMap = null) {
      screens.setDecks(deckMap, slideMap);
    },
    getMeetingSlide(spotId) {
      return screens.getSlide(spotId);
    },
    refreshLocale() {
      screens.refreshLocale();
      npcSystem?.refreshLocale();
      characters.refreshLocale();
    },
    async load(pendingCity = preloadCity(), onProgress) {
      const { draco, promise, setProgressListener } = pendingCity;
      const report = (update) => onProgress?.(update);
      try {
        setProgressListener?.(report);
        const { scene: city } = await promise;
        setProgressListener?.(null);
        report({ stage: 'optimize', ratio: 0.92 });
        await nextPaint();
        await optimizeInstancingAsync(city, {
          onProgress: ({ ratio }) => {
            report({ stage: 'optimize', ratio: 0.92 + 0.04 * ratio });
          },
        });
        freezeStaticMatrices(city);
        let batches = 0;
        let nodes = 0;
        city.traverse((obj) => {
          nodes++;
          if (obj.isMesh && obj.visible) batches++;
        });
        cityStats = { batches, nodes };
        scene.add(city);
        report({ stage: 'compile', ratio: 0.97 });
        await nextPaint();
        renderer.compile(scene, camera);
        report({ stage: 'ready', ratio: 1 });
      } finally {
        setProgressListener?.(null);
        draco.dispose();
      }
    },
    setMood(mood) {
      targetMood = mood;
    },
    setSitting(active, lookYaw = null) {
      sitting = Boolean(active);
      if (sitting && typeof lookYaw === 'number') yaw = lookYaw;
    },
    celebrate(kind, x, north, floor) {
      if (kind === 'lanterns' || kind === 'shrine_lanterns' || kind === 'station_bell') {
        lanterns.release(x, north, floor, kind === 'shrine_lanterns' ? 34 : 20);
      }
      if (kind === 'crystal_shimmer') {
        fireworks.spawn(x, floor + 3.2, -north, 'crystal', 0.65);
      } else if (kind === 'tunnel_glow' || kind === 'petal_whirl') {
        fireworks.spawn(x, floor + 2.6, -north, 'warm', 0.55);
      } else if (
        kind === 'confetti_swirl' ||
        kind === 'supermarket_chime' ||
        kind === 'meeting_slide'
      ) {
        fireworks.spawn(x, floor + 3.5, -north, 'confetti', 0.65);
      } else if (kind === 'concert_finale' || kind === 'alebrije_swoop') {
        if (kind === 'alebrije_swoop') {
          alebrijes?.triggerSwoop(x, north, floor);
        }
        fireworks.spawn(x - 10, floor + 20, -north - 14, 'festive', 1.15);
        fireworks.spawn(x + 12, floor + 24, -north - 18, 'confetti', 1.15);
        lanterns.release(x, north, floor, 24);
      } else if (kind === 'firework_warm' || kind === 'shrine_lanterns') {
        fireworks.spawn(x, floor + 20, -north - 16, 'warm', 1.0);
      } else {
        fireworks.spawn(x, floor + 24, -north - 18, 'festive', 1.05);
      }
      npcSystem?.reactToCelebration?.(kind, x, north, floor);
    },
    add(player) {
      characters.add(player);
    },
    update(player) {
      characters.update(player);
    },
    setVoice(id, state) {
      characters.setVoice(id, state);
    },
    setPresence(id, state) {
      characters.setPresence(id, state);
    },
    setLocalPresence(state) {
      characters.setLocalPresence(state);
    },
    setQuietMode(id, enabled) {
      characters.setQuietMode(id, enabled);
    },
    setHandRaised(id, raised) {
      characters.setHandRaised(id, raised);
    },
    setHost(id, isHost) {
      characters.setHost(id, isHost);
    },
    clearBubble(id) {
      characters.clearBubble(id);
    },
    showBubble(id, text, kind = 'chat') {
      characters.showBubble(id, text, kind);
    },
    triggerEmote(id, emote, origin = null) {
      characters.triggerEmote(id, emote);
      if (origin && Number.isFinite(origin.x + origin.north + origin.floor)) {
        npcSystem?.reactToEmote?.(emote, origin.x, origin.north, origin.floor);
        alebrijes?.reactToEmote?.(emote, origin.x, origin.north, origin.floor, {
          actorId: id,
          reducedMotion: reducedMotionActive || voiceRangeState.reducedMotion,
        });
      }
    },
    remove(id) {
      characters.remove(id);
    },
    clear({ preserveCameraMode = false } = {}) {
      characters.clear();
      screens.setSlide(0);
      voiceRangeState = {
        ...voiceRangeState,
        micState: 'off',
        photoMode: false,
        privateZone: null,
      };
      voiceRangeHalo?.update({
        player: null,
        visible: false,
        standby: false,
        reducedMotion: voiceRangeState.reducedMotion,
        privateZone: null,
      });
      groundRingState.hover = groundRingState.target = groundRingState.blocked = null;
      groundRingPhotoMode = false;
      clearGroundRing();
      yaw = 0;
      pitch = START_PITCH;
      sitting = false;
      riding = false;
      eyeHeight = EYE_HEIGHT;
      targetMood = 'outdoor';
      armDistance = 0;
      selfieOrbit = false;
      photoFov = null;
      if (!preserveCameraMode) {
        cameraMode = 'first-person';
        cameraBlend = 0;
        targetZoomDistance = DEFAULT_CAMERA_ZOOM_DISTANCE;
        zoomDistance = DEFAULT_CAMERA_ZOOM_DISTANCE;
      } else {
        cameraBlend = cameraMode === 'third-person' ? 1 : 0;
        zoomDistance = targetZoomDistance;
      }
    },
    turnBy(dYaw, dPitch = 0) {
      if (selfieOrbit) {
        orbitYaw = (orbitYaw + dYaw) % (Math.PI * 2);
        orbitPitch = THREE.MathUtils.clamp(orbitPitch + dPitch, -0.75, 0.95);
        return;
      }
      yaw = (yaw + dYaw) % (Math.PI * 2);
      pitch = THREE.MathUtils.clamp(pitch + dPitch, -1.22, 1.22);
    },
    setYaw(nextYaw) {
      if (Number.isFinite(nextYaw)) yaw = nextYaw;
    },
    resetPitch() {
      if (selfieOrbit) {
        orbitPitch = -0.08;
        return;
      }
      pitch = START_PITCH;
    },
    setLookConfig({ sensitivity, invertY: nextInvertY } = {}) {
      if (sensitivity !== undefined) {
        lookSensitivity = clampLookSensitivity(sensitivity);
      }
      if (nextInvertY !== undefined) {
        invertY = Boolean(nextInvertY);
      }
      return { sensitivity: lookSensitivity, invertY };
    },
    look(dx, dy) {
      const { dYaw, dPitch } = computeLookDelta(dx, dy, {
        sensitivity: lookSensitivity,
        invertY,
      });
      this.turnBy(dYaw, dPitch);
    },
    faceToward(fromX, fromNorth, targetX, targetNorth) {
      const dx = targetX - fromX;
      const dn = targetNorth - fromNorth;
      if (Math.hypot(dx, dn) < 1e-4) return yaw;
      yaw = Math.atan2(dx, dn);
      return yaw;
    },
    stepTransit(simTime, simDt, ambientTime = simTime, syncInstances = true) {
      transitSystem?.update(
        simTime,
        simDt,
        handleStationChime,
        ambientTime,
        syncInstances,
        handleCableCarArrival,
      );
    },
    resetRenderInfo() {
      renderer.info.reset();
    },
    frame(ambientTime, ambientDt, dt, player, simTime = ambientTime, simDt = dt) {
      if (contextLost) return;
      reducedMotionActive = voiceRangeState.reducedMotion || ambientDt === 0;
      const fov = player ? (photoFov ?? FIRST_PERSON_FOV) : VISTA_FOV;
      if (camera.fov !== fov) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
      this.stepTransit(simTime, simDt, ambientTime);
      alebrijes?.update(ambientTime, dt);

      let showLocal = false;
      if (player) {
        const { x, north, floor } = player;
        const goalEye = sitting ? SIT_EYE_HEIGHT : EYE_HEIGHT;
        eyeHeight += (goalEye - eyeHeight) * Math.min(1, dt * 7);
        const eye = floor + eyeHeight;
        const targetBlend = cameraMode === 'third-person' ? 1 : 0;
        cameraBlend += (targetBlend - cameraBlend) * (1 - Math.exp(-dt * 9));
        if (Math.abs(cameraBlend - targetBlend) < 0.002) cameraBlend = targetBlend;
        zoomDistance += (targetZoomDistance - zoomDistance) * (1 - Math.exp(-dt * 12));
        if (Math.abs(zoomDistance - targetZoomDistance) < 0.002) zoomDistance = targetZoomDistance;

        const horizontal = Math.cos(pitch);
        const fpLookX = x + Math.sin(yaw) * horizontal;
        const fpLookY = eye + Math.sin(pitch);
        const fpLookZ = -north - Math.cos(yaw) * horizontal;

        if (cameraBlend > 0.001) {
          const pivotY = floor + (sitting ? 1.05 : 1.48);
          const zoomScale = zoomDistance / DEFAULT_CAMERA_ZOOM_DISTANCE;
          const baseDist =
            (selfieOrbit
              ? THIRD_PERSON_SELFIE_DISTANCE
              : sitting || riding
                ? THIRD_PERSON_SIT_DISTANCE
                : THIRD_PERSON_DISTANCE) * zoomScale;
          const targetDist = baseDist * cameraBlend;

          let dirX;
          let dirNorth;
          let dirY;
          let lookX;
          let lookY;
          let lookZ;
          if (selfieOrbit) {
            const oHoriz = Math.cos(orbitPitch);
            dirX = Math.sin(orbitYaw) * oHoriz;
            dirNorth = Math.cos(orbitYaw) * oHoriz;
            dirY = -Math.sin(orbitPitch) + 0.12;
            lookX = x;
            lookY = pivotY + 0.04;
            lookZ = -north;
          } else {
            const clampedPitch = THREE.MathUtils.clamp(pitch, -0.85, 0.72);
            const tpHoriz = Math.cos(clampedPitch);
            dirX = -Math.sin(yaw) * tpHoriz;
            dirNorth = -Math.cos(yaw) * tpHoriz;
            dirY = -Math.sin(clampedPitch) + THIRD_PERSON_LIFT / baseDist;
            lookX = x + Math.sin(yaw) * horizontal * 5;
            lookY = eye + Math.sin(pitch) * 5;
            lookZ = -north - Math.cos(yaw) * horizontal * 5;
          }

          const len = Math.hypot(dirX, dirNorth, dirY) || 1;
          dirX /= len;
          dirNorth /= len;
          dirY /= len;

          const rawX = x + dirX * targetDist;
          const rawNorth = north + dirNorth * targetDist;
          const rawY = Math.max(floor + CAMERA_MIN_FLOOR_CLEARANCE, pivotY + dirY * targetDist);

          const clearT = clipCameraSegment(
            x,
            north,
            pivotY,
            rawX,
            rawNorth,
            rawY,
            CAMERA_COLLISION_MARGIN,
          );
          const safeDist = targetDist * clearT;
          if (safeDist < armDistance) {
            armDistance = safeDist;
          } else {
            armDistance += (safeDist - armDistance) * (1 - Math.exp(-dt * 10));
          }

          const frac = targetDist > 1e-4 ? Math.min(1, armDistance / targetDist) : 0;
          const camX = x + (rawX - x) * frac;
          const camNorth = north + (rawNorth - north) * frac;
          const camY = Math.max(
            floor + CAMERA_MIN_FLOOR_CLEARANCE,
            pivotY + (rawY - pivotY) * frac,
          );

          camera.position.set(camX, camY, -camNorth);
          camera.lookAt(lookX, lookY, lookZ);
          showLocal = cameraMode === 'third-person' && armDistance >= THIRD_PERSON_MIN_DIST;
        } else {
          armDistance = 0;
          camera.position.set(x, eye, -north);
          camera.lookAt(fpLookX, fpLookY, fpLookZ);
        }

        personalLight.position.set(x, eye + 0.6, -north);
        // Move colorful bounce accent light smoothly near player's forward sightline
        accentGoal.set(x + Math.sin(yaw) * 7, eye + 3.5, -north - Math.cos(yaw) * 7);
        if (!hadPlayer) {
          accentLight.position.copy(accentGoal);
          hadPlayer = true;
        } else {
          accentLight.position.lerp(accentGoal, Math.min(1, dt * 3));
        }
      } else {
        hadPlayer = false;
        armDistance = 0;
        // Dramatic Landing Vista looking across the Marigold Bridge, soaring Trolley Arch Bridge, and glowing Coco spires!
        const p = ambientTime * 0.065;
        camera.position.set(
          -13.4 + Math.sin(p) * 1.4,
          8.2 + Math.cos(p) * 0.7,
          21.5 + Math.sin(p) * 0.9,
        );
        camera.lookAt(2.5, 11.4, -56);
        personalLight.position.set(0, 6, -15);
        accentLight.position.set(0, 18, -50);
      }

      const moodColor =
        targetMood === 'cave' ? caveFog : targetMood === 'tunnel' ? tunnelFog : outdoorFog;
      const moodDensity = targetMood === 'cave' ? 0.011 : targetMood === 'tunnel' ? 0.0085 : 0.0024;
      scene.fog.color.lerp(moodColor, Math.min(1, dt * 3.5));
      scene.fog.density += (moodDensity - scene.fog.density) * Math.min(1, dt * 3.5);
      syncCameraMatrix();

      sky.position.copy(camera.position);
      sky.material.uniforms.elapsed.value = ambientTime;
      petals.material.uniforms.elapsed.value = ambientTime;
      lanterns.update(ambientTime);
      fireworks.update(ambientDt);
      fountainSparkles?.update(ambientTime);
      fireflies.update(ambientTime);
      beginNameplateFrame();
      try {
        npcSystem?.update(ambientTime, ambientDt, camera, width, height, player);
        const reducedMotion = voiceRangeState.reducedMotion || ambientDt === 0;
        localAvatarUpdate.sitting = sitting;
        characters.animateLocal(
          camera,
          width,
          height,
          dt,
          reducedMotion,
          player,
          showLocal,
          localAvatarUpdate,
        );
        const haloVisible = shouldShowVoiceRangeHalo({
          micState: voiceRangeState.micState,
          photoMode: voiceRangeState.photoMode,
          hasPlayer: Boolean(player),
        });
        if (haloVisible) ensureVoiceRangeHalo();
        voiceRangeHalo?.update({
          player,
          visible: haloVisible,
          standby: voiceRangeState.micState === 'standby',
          ambientTime,
          reducedMotion,
          privateZone: voiceRangeState.privateZone,
        });
        groundRing?.update({
          ...(player && !groundRingPhotoMode ? groundRingState : null),
          cameraPosition: camera.position,
          ambientTime,
          reducedMotion: groundRingState.reducedMotion || ambientDt === 0,
        });
        characters.animateActors(camera, width, height, dt, reducedMotion);
      } finally {
        flushNameplateFrame();
      }
      renderer.info.reset();
      renderScene(dt);
    },
  };
}
