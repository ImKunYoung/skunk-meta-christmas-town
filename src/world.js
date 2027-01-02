import * as THREE from 'three';
import { DRACO_GLTF_CONFIG, DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import {
  EYE_HEIGHT,
  FLOOR_SMOOTH_EPSILON,
  FLOOR_SMOOTH_RATE,
  FLOOR_SMOOTH_SNAP_THRESHOLD,
  SIT_EYE_HEIGHT,
} from '../shared/movement-constants.js';
import {
  alebrijes as alebrijeDefs,
  benches as benchDefs,
  canStand,
  clipCameraSegment,
  floorAt,
  getFloorBounds,
  gothicModules as gothicModuleDefs,
  meetingScreens as meetingScreenDefs,
  npcs as npcDefs,
  overlays as overlayDefs,
  wizardingModules as wizardingModuleDefs,
} from '../shared/navigation.js';
import {
  ADDITIVE_FOG_FRAGMENT_GLSL,
  createAtmosphericFogUniforms,
  SHARED_ATMOSPHERIC_FOG_UNIFORMS,
  updateAtmosphericFogUniforms,
} from './atmospheric-fog.js';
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
import {
  acquireCharacterPbrLifecycle,
  releaseCharacterPbrLifecycle,
} from './character-pbr-lifecycle.js';
import { GLB_BYTES, GLB_URL } from './city-glb-meta.js';
import { disposeCityTriplanarLuts } from './city-triplanar-lifecycle.js';
import { readWebglRendererInfo, resolveSoftwareRendererConfig } from './diagnostics.js';
import {
  registerDirectDitherMaterial,
  setDirectDitheringEnabled,
  unregisterDirectDitherMaterial,
} from './direct-dithering.js';
import { resolveGraphicsSettings, scaleParticleCount } from './graphics.js';
import { createSingleFlightLoader } from './lazy-loader.js';
import { expSmoothingFactor } from './smoothing.js';
import {
  applyObjectTextureFiltering,
  clampAnisotropy,
  getRendererMaxAnisotropy,
  setRuntimePbrAnisotropy,
  setRuntimeSoftwareRenderer,
} from './texture-filtering.js';
import { createTwilightEnvironmentController } from './twilight-env.js';
import {
  shouldShowVoiceRangeHalo,
  VOICE_HALO_INNER_RADIUS,
  VOICE_HALO_OUTER_RADIUS,
} from './voice-halo-config.js';

const FIRST_PERSON_FOV = 65;
const VISTA_FOV = 58;
const START_PITCH = 0.045;
const THIRD_PERSON_DISTANCE = 3.5;
const THIRD_PERSON_SIT_DISTANCE = 2.75;
const THIRD_PERSON_SELFIE_DISTANCE = 2.55;

export {
  createAtmosphericFogUniforms,
  SHARED_ATMOSPHERIC_FOG_UNIFORMS,
  updateAtmosphericFogUniforms,
};

const GROUND_PICK_FLOOR_PADDING = 4;
const THIRD_PERSON_LIFT = 0.55;
const THIRD_PERSON_MIN_DIST = 0.55;
const CAMERA_COLLISION_MARGIN = 0.3;
const CAMERA_MIN_FLOOR_CLEARANCE = 0.35;

export { GLB_BYTES, GLB_URL };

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

export function stepDisplayFloor(
  currentFloor,
  targetFloor,
  dt,
  {
    reducedMotion = false,
    riding = false,
    rate = FLOOR_SMOOTH_RATE,
    snapThreshold = FLOOR_SMOOTH_SNAP_THRESHOLD,
    epsilon = FLOOR_SMOOTH_EPSILON,
  } = {},
) {
  if (!Number.isFinite(targetFloor)) return currentFloor;
  if (!Number.isFinite(currentFloor) || reducedMotion || riding) return targetFloor;
  const delta = targetFloor - currentFloor;
  if (Math.abs(delta) > snapThreshold) return targetFloor;
  const factor = expSmoothingFactor(dt, rate);
  if (factor <= 0) return currentFloor;
  const next = currentFloor + delta * factor;
  return Math.abs(targetFloor - next) <= epsilon ? targetFloor : next;
}

export function getThirdPersonMinCameraY(
  visualFloor,
  floor,
  clearance = CAMERA_MIN_FLOOR_CLEARANCE,
) {
  const safeClearance = Number.isFinite(clearance)
    ? Math.max(0, clearance)
    : CAMERA_MIN_FLOOR_CLEARANCE;
  const hasVisual = Number.isFinite(visualFloor);
  const hasFloor = Number.isFinite(floor);
  if (hasVisual && hasFloor) return Math.max(visualFloor + safeClearance, floor);
  if (hasVisual) return visualFloor + safeClearance;
  if (hasFloor) return floor + safeClearance;
  return Number.NaN;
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
  let disposed = false;

  const ensureTransitSystem = createSingleFlightLoader(
    () =>
      Promise.resolve(loadTransit()).then(({ createTransitSystem }) => {
        if (disposed) return null;
        transitSystem = createTransitSystem(scene);
        onTransit?.(transitSystem);
        return transitSystem;
      }),
    { rethrow: true },
  );

  const ensureNpcSystem = createSingleFlightLoader(
    () =>
      Promise.resolve(loadNpcs()).then(({ createNpcSystem }) => {
        if (disposed) return null;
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
      if (disposed) return Promise.resolve({ transit: null, npcs: null });
      if (initPromise) return initPromise;
      const pending = ensureTransitSystem().then(
        (transit) => ({ transit, npcs: npcSystem }),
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
    syncNpcs() {
      if (disposed) return Promise.resolve(null);
      return ensureNpcSystem();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      transitSystem?.dispose?.();
      transitSystem = null;
      npcSystem?.dispose?.();
      npcSystem = null;
      initPromise = null;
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
  let disposed = false;

  function spawnLocalAvatar(player) {
    localAvatar?.dispose();
    localAvatar = actors?.createLocalAvatar
      ? actors.createLocalAvatar(player)
      : characterModule.createCharacter(scene, names, player, { isLocal: true });
  }

  function syncLocalVisible(visible, opts = LOCAL_VISIBILITY_OPTIONS) {
    lastLocalVisible = Boolean(visible);
    localAvatar.setVisible(lastLocalVisible, opts);
  }

  function updateLocalPendingPosition(player, sitting, riding) {
    if (!pendingLocal || !player) return;
    pendingLocal.player.x = player.x;
    pendingLocal.player.north = player.north;
    pendingLocal.player.floor = player.floor;
    pendingLocal.player.angle = player.angle;
    pendingLocal.player.sitting = Boolean(sitting);
    if (riding !== undefined) {
      pendingLocal.player.riding = Boolean(riding);
    }
    if (Number.isFinite(player.sitDrop)) {
      pendingLocal.player.sitDrop = player.sitDrop;
    } else {
      delete pendingLocal.player.sitDrop;
    }
  }

  function replayBufferedState() {
    if (!characterModule || !actors) return;

    if (pendingLocal) {
      const local = pendingLocal;
      pendingLocal = null;
      spawnLocalAvatar(local.player);
      local.presence && localAvatar.setPresence?.(local.presence);
      local.quietMode !== undefined && localAvatar.setQuietMode?.(local.quietMode);
      local.ghostMode !== undefined && localAvatar.setGhostMode?.(local.ghostMode);
      local.handRaised !== undefined && localAvatar.setHandRaised?.(local.handRaised);
      local.isHost !== undefined && localAvatar.setHost?.(local.isHost);
      local.isCoHost !== undefined && localAvatar.setCoHost?.(local.isCoHost);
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
        if (entry.isCoHost !== undefined) {
          actors.setCoHost(entry.player.id, entry.isCoHost);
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
        if (disposed || !mod) return null;
        characterModule = mod;
        if (!actors) {
          actors = mod.createCharacterSystem(scene, names, options);
        }
        replayBufferedState();
        return mod;
      }),
    { onError },
  );

  return {
    get loaded() {
      return Boolean(characterModule && actors);
    },
    get nameplateBatch() {
      return actors ?? null;
    },
    get localAvatar() {
      return localAvatar;
    },
    whenPendingLoad() {
      return ensureCharacterModule.peek() ?? Promise.resolve(characterModule);
    },
    setLocalPlayer(player) {
      if (disposed) return;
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
    triggerLocalEmote(emote, options = null) {
      if (localAvatar) {
        localAvatar.triggerEmote(emote, options);
      } else if (pendingLocal) {
        if (emote === 'dance' && options?.active === false) {
          if (pendingLocal.emote === 'dance') pendingLocal.emote = null;
        } else {
          pendingLocal.emote = emote;
          pendingLocal.bubble = null;
        }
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
    setLocalGhostMode(enabled) {
      if (localAvatar) {
        localAvatar.setGhostMode?.(enabled);
      } else if (pendingLocal) {
        pendingLocal.ghostMode = Boolean(enabled);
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
    setLocalCoHost(isCoHost) {
      if (localAvatar) {
        localAvatar.setCoHost?.(isCoHost);
      } else if (pendingLocal) {
        pendingLocal.isCoHost = Boolean(isCoHost);
      }
    },
    add(player) {
      if (disposed || !player || player.id === undefined) return;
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
        isCoHost: undefined,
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
      if (Number.isFinite(player.sitDrop)) {
        entry.player.sitDrop = player.sitDrop;
      } else {
        delete entry.player.sitDrop;
      }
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
    setCoHost(id, isCoHost) {
      if (actors) {
        actors.setCoHost(id, isCoHost);
        return;
      }
      const entry = pendingRemotes.get(id);
      if (!entry) return;
      entry.isCoHost = Boolean(isCoHost);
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
    triggerEmote(id, emote, options = null) {
      if (actors) {
        actors.triggerEmote(id, emote, options);
        return;
      }
      const entry = pendingRemotes.get(id);
      if (!entry) return;
      if (emote === 'dance' && options?.active === false) {
        if (entry.emote === 'dance') entry.emote = null;
        return;
      }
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
    snapLocal(player, sitting) {
      if (!player) return;
      if (!localAvatar) {
        updateLocalPendingPosition(player, sitting);
        return;
      }
      const snapshot = {
        x: player.x,
        north: player.north,
        floor: player.floor,
        angle: player.angle,
        sitting: Boolean(sitting),
      };
      if (Number.isFinite(player.sitDrop)) {
        snapshot.sitDrop = player.sitDrop;
      }
      if (localAvatar.snap) {
        localAvatar.snap(snapshot);
      } else {
        localAvatar.update(snapshot);
      }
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
      visualFloor = player?.floor,
    ) {
      if (!localAvatar) {
        if (player) {
          updateLocalPendingPosition(player, localUpdate.sitting, localUpdate.riding);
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
      localUpdate.floor = Number.isFinite(visualFloor) ? visualFloor : player.floor;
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
    dispose() {
      if (disposed) return;
      disposed = true;
      pendingLocal = null;
      pendingRemotes.clear();
      pendingNameplateExpandedId = null;
      localAvatar?.dispose();
      localAvatar = null;
      lastLocalVisible = null;
      actors?.dispose?.();
      actors = null;
      characterModule = null;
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
  const disposeLoaders = () => {
    draco.dispose();
  };
  return {
    draco,
    promise,
    setProgressListener(cb) {
      progressListener = cb;
      if (cb && lastProgress) cb(lastProgress);
    },
    dispose() {
      disposeLoaders();
      promise.finally(disposeLoaders).catch(() => {});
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
    fragmentShader: `uniform float elapsed;
uniform sampler2D noiseLut;
uniform vec3 zenith, midSky, horizon, horizonGlow, nadir, auroraA, auroraB, lunar;
varying vec3 sky;
#include <common>
#include <dithering_pars_fragment>
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.13, 311.7))) * 43758.5453123); }
void main() {
vec3 d = normalize(sky);
float h = d.y;
float az = atan(d.x, -d.z);
vec2 uv = vec2(az, h);
float azNorm = az * 0.15915494;
vec3 col = mix(horizon, midSky, smoothstep(-0.04, 0.28, h));
col = mix(col, zenith, smoothstep(0.24, 0.78, h));
col = mix(col, nadir, smoothstep(0.02, 0.42, -h));
float hBand = exp(-abs(h - 0.04) * 7.5);
float glowVar = 0.65 + 0.35 * sin(az * 2.0 + 0.6);
col += horizonGlow * hBand * 0.34 * glowVar;
float cloudA = texture2D(noiseLut, vec2(azNorm * 3.0 + elapsed * 0.001, h * 0.9375)).r;
float cloudB = texture2D(noiseLut, vec2(azNorm * 5.0 - elapsed * 0.0015, h * 1.75 + 0.525)).r;
float cloudMask = smoothstep(0.38, 0.82, cloudA * 0.65 + cloudB * 0.35);
vec3 cloudCol = mix(vec3(0.78, 0.44, 0.92), vec3(1.0, 0.62, 0.76), smoothstep(0.0, 0.3, 0.3 - h));
col = mix(col, cloudCol, cloudMask * exp(-abs(h - 0.18) * 3.8) * 0.40);
if (h > 0.12) {
float aurNoise = texture2D(noiseLut, vec2(azNorm * 2.0, elapsed * 0.00625)).r;
float wave = sin(az * 3.0 + elapsed * 0.14 + aurNoise * 2.8);
float aur = exp(-abs(h - (0.38 + wave * 0.09)) * 16.0) * smoothstep(0.12, 0.36, h);
vec3 aurCol = mix(auroraA, auroraB, 0.5 + 0.5 * sin(az * 2.2 - elapsed * 0.18));
col += aurCol * aur * 0.24;
}
if (h > 0.05) {
float mwDist = abs(d.x * 0.55 + d.y * 0.75 - d.z * 0.35 - 0.35);
float mwNoise = texture2D(noiseLut, vec2(azNorm * 6.0, h * 1.5)).r;
float mw = exp(-mwDist * 5.2) * smoothstep(0.05, 0.38, h) * mwNoise;
col += vec3(0.45, 0.38, 0.85) * mw * 0.22;
}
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
vec3 moonDir = normalize(vec3(0.32, 0.36, -1.0));
float mDist = length(d - moonDir);
float disc = 1.0 - smoothstep(0.024, 0.027, mDist);
float halo = 0.30 * exp(-mDist * 14.0) + 0.14 * exp(-mDist * 4.5);
col += lunar * (disc * 1.15 + halo);
gl_FragColor = vec4(col, 1.0);
#include <tonemapping_fragment>
#include <colorspace_fragment>
#include <dithering_fragment>
}`,
    side: THREE.BackSide,
    transparent: false,
    depthTest: true,
    depthWrite: false,
    depthFunc: THREE.LessEqualDepth,
    toneMapped: true,
    dithering: true,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1150, 32, 20), material);
  mesh.renderOrder = 1000;
  mesh.frustumCulled = false;
  return mesh;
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

function clonePlainMap(map) {
  return map && typeof map === 'object' ? { ...map } : map;
}

export function createLazyPresentationScreens(scene, options = {}) {
  const {
    loadModule = () => import('./presentation-screens.js'),
    onError = (error) => {
      console.error('Could not load presentation screens:', error);
    },
    deferOffscreen = false,
    getAnisotropy = null,
    anisotropy,
  } = options;

  let instance = null;
  let pendingMounts;
  let hasPendingMounts = false;
  let pendingRefreshLocale = false;
  let pendingViewer = null;
  let hasPendingViewer = false;
  let pendingActiveSpot = null;
  let hasPendingActiveSpot = false;
  let pendingTokenProvider = null;
  let hasPendingTokenProvider = false;
  let pendingAnisotropy = anisotropy;
  let hasPendingAnisotropy = false;
  const pendingOps = [];
  let disposed = false;

  function replayBufferedState() {
    if (!instance) return;
    if (hasPendingAnisotropy) {
      hasPendingAnisotropy = false;
      instance.setAnisotropy?.(pendingAnisotropy);
    }
    if (hasPendingViewer) {
      hasPendingViewer = false;
      instance.setViewer?.(pendingViewer);
    }
    if (hasPendingActiveSpot) {
      hasPendingActiveSpot = false;
      instance.setActiveSpot?.(pendingActiveSpot);
    }
    if (pendingOps.length > 0) {
      const ops = pendingOps.splice(0, pendingOps.length);
      for (const op of ops) {
        instance[op.method](...op.args);
      }
    }
    if (pendingRefreshLocale) {
      pendingRefreshLocale = false;
      instance.refreshLocale();
    }
  }

  const ensureScreens = createSingleFlightLoader(
    () =>
      Promise.resolve(loadModule()).then((mod) => {
        if (disposed || !mod?.createPresentationScreens) return null;
        if (!instance) {
          const initialMounts = hasPendingMounts ? pendingMounts : undefined;
          hasPendingMounts = false;
          pendingMounts = undefined;
          const screenOpts = { deferOffscreen };
          if (typeof getAnisotropy === 'function') {
            screenOpts.getAnisotropy = getAnisotropy;
          }
          if (hasPendingAnisotropy) {
            screenOpts.anisotropy = pendingAnisotropy;
            hasPendingAnisotropy = false;
          } else if (Number.isFinite(anisotropy)) {
            screenOpts.anisotropy = anisotropy;
          }
          instance = mod.createPresentationScreens(scene, initialMounts, screenOpts);
          if (hasPendingTokenProvider) {
            instance.setSessionTokenProvider(pendingTokenProvider);
            hasPendingTokenProvider = false;
            pendingTokenProvider = null;
          }
        }
        replayBufferedState();
        return instance;
      }),
    { onError },
  );

  function enqueueMutation(method, args) {
    if (disposed) return;
    pendingOps.push({ method, args });
    void ensureScreens();
  }

  return {
    ensure() {
      return disposed ? Promise.resolve(null) : ensureScreens();
    },
    getSlide(spotId) {
      return instance ? instance.getSlide(spotId) : null;
    },
    getSlides() {
      return instance ? instance.getSlides() : {};
    },
    setSlide(spotId, index) {
      if (instance) return instance.setSlide(spotId, index);
      enqueueMutation('setSlide', [spotId, index]);
      return null;
    },
    setSlides(slideMap) {
      if (instance) {
        instance.setSlides(slideMap);
        return;
      }
      enqueueMutation('setSlides', [clonePlainMap(slideMap)]);
    },
    setDeck(spotId, deck, slideIndex = 0) {
      if (instance) return instance.setDeck(spotId, deck, slideIndex);
      enqueueMutation('setDeck', [spotId, deck, slideIndex]);
      return null;
    },
    setDecks(deckMap, slideMap = null) {
      if (instance) {
        instance.setDecks(deckMap, slideMap);
        return;
      }
      enqueueMutation('setDecks', [clonePlainMap(deckMap), clonePlainMap(slideMap)]);
    },
    stepSlide(spotId, delta = 1) {
      if (instance) return instance.stepSlide(spotId, delta);
      enqueueMutation('stepSlide', [spotId, delta]);
      return null;
    },
    setViewer(player) {
      if (instance) {
        instance.setViewer?.(player);
        return;
      }
      pendingViewer = player;
      hasPendingViewer = true;
    },
    setActiveSpot(spotId) {
      if (disposed) return;
      if (instance) {
        instance.setActiveSpot?.(spotId);
        return;
      }
      pendingActiveSpot = spotId;
      hasPendingActiveSpot = true;
      if (typeof spotId === 'string' && spotId) {
        void ensureScreens();
      }
    },
    setAnisotropy(nextAnisotropy) {
      if (instance) {
        return instance.setAnisotropy?.(nextAnisotropy) ?? 0;
      }
      pendingAnisotropy = nextAnisotropy;
      hasPendingAnisotropy = true;
      return 0;
    },
    refreshLocale() {
      if (disposed) return;
      if (instance) {
        instance.refreshLocale();
        return;
      }
      pendingRefreshLocale = true;
    },
    syncMounts(mounts) {
      if (disposed) return;
      if (instance) {
        instance.syncMounts(mounts);
        return;
      }
      pendingMounts = mounts;
      hasPendingMounts = true;
      void ensureScreens();
    },
    setSessionTokenProvider(provider) {
      if (disposed) return;
      if (instance) {
        instance.setSessionTokenProvider(provider);
        return;
      }
      pendingTokenProvider = typeof provider === 'function' ? provider : null;
      hasPendingTokenProvider = true;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      pendingOps.length = 0;
      pendingMounts = undefined;
      hasPendingMounts = false;
      pendingRefreshLocale = false;
      pendingViewer = null;
      hasPendingViewer = false;
      pendingActiveSpot = null;
      hasPendingActiveSpot = false;
      pendingTokenProvider = null;
      hasPendingTokenProvider = false;
      instance?.dispose?.();
      instance = null;
    },
  };
}

function makePrng(seed) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

export function driftingPetals() {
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
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      { elapsed: { value: 0 }, uOpacity: { value: 1 } },
    ]),
    vertexShader: `uniform float elapsed; attribute float seed; varying float tint, opacity;
#include <fog_pars_vertex>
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
        vec4 mvPosition = modelViewMatrix * vec4(p,1.);
        gl_Position = projectionMatrix * mvPosition;
        gl_PointSize = clamp(120. * (.52 + seed*.72) / max(0.001, -mvPosition.z), 1.2, 10.);
        #include <fog_vertex>
      }`,
    fragmentShader: `uniform float uOpacity;
varying float tint, opacity;
#include <fog_pars_fragment>
void main() {
float l = length(gl_PointCoord-.5);
if (l > 0.5) discard;
vec3 col = mix(vec3(1.,.26,.02), vec3(1.,.82,.32), tint);
${ADDITIVE_FOG_FRAGMENT_GLSL}
gl_FragColor = vec4(col, (1.-smoothstep(.08,.5,l))*opacity*uOpacity);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`,
    fog: true,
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

export const BLOOM_CONFIG = Object.freeze({
  strength: 0.095,
  radius: 0.16,
  threshold: 1.6,
  smoothWidth: 0.32,
  // Attenuate wide Gaussian mips (mips 3-5) to counteract Three.js 3.0 * bloomStrength
  // compositing so emissive windows/arches emit crisp local halos without a full-frame haze.
  mipWeights: Object.freeze([1.0, 0.55, 0.18, 0.06, 0.015]),
});

const OUTPUT_PASS_IGN_FN =
  'float ignDither( vec2 p ) { return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) ); }';
const OUTPUT_PASS_IGN_APPLY =
  'gl_FragColor.rgb = clamp( gl_FragColor.rgb + ( ignDither( gl_FragCoord.xy ) - 0.5 ) / 255.0, 0.0, 1.0 );';

function patchOutputPassDithering(outputPass) {
  const fs = outputPass.material.fragmentShader;
  const withFn = fs.replace(/void\s+main\s*\(\s*\)\s*\{/, `${OUTPUT_PASS_IGN_FN}\n\t\t$&`);
  const patched = withFn.replace(
    /(gl_FragColor\s*=\s*sRGBTransferOETF\s*\(\s*gl_FragColor\s*\)\s*;\s*#endif)/,
    `$1\n\t\t\t${OUTPUT_PASS_IGN_APPLY}`,
  );
  if (patched !== fs && patched !== withFn) {
    outputPass.material.fragmentShader = patched;
    outputPass.material.needsUpdate = true;
  }
  return outputPass;
}

export function createPostProcessing(renderer, scene, camera, bloomSettings = BLOOM_CONFIG) {
  const post = new EffectComposer(renderer);
  // Match the default canvas framebuffer's DEPTH24_STENCIL8 storage so WebGL2
  // blitFramebuffer(DEPTH_BUFFER_BIT) copies main-scene depth without GL_INVALID_OPERATION.
  post.renderTarget1.stencilBuffer = true;
  post.renderTarget2.stencilBuffer = true;
  const renderPass = new RenderPass(scene, camera);
  // Calibrated threshold, soft knee, and wide-mip attenuation keep halos tight around
  // glowing lamps, candles, neon trim, and windows without washing out painted facades.
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(1, 1),
    BLOOM_CONFIG.strength,
    BLOOM_CONFIG.radius,
    BLOOM_CONFIG.threshold,
  );
  function setBloomSettings(next = BLOOM_CONFIG) {
    const strength = next?.bloomStrength ?? next?.strength;
    const radius = next?.bloomRadius ?? next?.radius;
    const threshold = next?.bloomThreshold ?? next?.threshold;
    bloomPass.strength = Number.isFinite(strength) ? strength : BLOOM_CONFIG.strength;
    bloomPass.radius = Number.isFinite(radius) ? radius : BLOOM_CONFIG.radius;
    bloomPass.threshold = Number.isFinite(threshold) ? threshold : BLOOM_CONFIG.threshold;
  }
  setBloomSettings(bloomSettings);
  bloomPass.highPassUniforms.smoothWidth.value = BLOOM_CONFIG.smoothWidth;
  for (let i = 0; i < BLOOM_CONFIG.mipWeights.length && i < bloomPass.bloomTintColors.length; i++) {
    bloomPass.bloomTintColors[i].setScalar(BLOOM_CONFIG.mipWeights[i]);
  }
  const setBloomSize = bloomPass.setSize.bind(bloomPass);
  // Prevent EffectComposer.setSize() from scaling bloom targets by pixelRatio;
  // setSize() below sizes bloom explicitly in CSS pixels.
  bloomPass.setSize = () => {};
  const outputPass = patchOutputPassDithering(new OutputPass());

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

  return { post, renderPass, bloomPass, outputPass, setSize, setBloomSettings, dispose };
}

export function hasVisibleMesh(node) {
  if (!node?.visible) return false;
  if (node.isMesh) return true;
  const children = node.children;
  for (let i = 0; children && i < children.length; i += 1) {
    if (hasVisibleMesh(children[i])) return true;
  }
  return false;
}

export function blitDepthToCanvas(renderer, rt) {
  const gl = rt && renderer?.capabilities?.isWebGL2 && renderer.getContext?.();
  const fb = gl?.blitFramebuffer && renderer.properties?.get?.(rt)?.__webglFramebuffer;
  const dw = gl?.drawingBufferWidth;
  const dh = gl?.drawingBufferHeight;
  if (!fb || !rt.width || !rt.height || !dw || !dh) return false;
  const bind = renderer.state?.bindFramebuffer
    ? (t, b) => renderer.state.bindFramebuffer(t, b)
    : (t, b) => gl.bindFramebuffer(t, b);
  renderer.state?.setScissorTest?.(false);
  bind(gl.READ_FRAMEBUFFER, fb);
  bind(gl.DRAW_FRAMEBUFFER, null);
  gl.blitFramebuffer(0, 0, rt.width, rt.height, 0, 0, dw, dh, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
  bind(gl.FRAMEBUFFER, null);
  return true;
}

export function renderUiOverlayPass({ renderer, uiScene, camera, bloom, postProcessing }) {
  if (!hasVisibleMesh(uiScene)) return false;
  renderer.autoClear = false;
  try {
    renderer.setRenderTarget?.(null);
    if (bloom && postProcessing) {
      blitDepthToCanvas(
        renderer,
        postProcessing.outputPass?.needsSwap
          ? postProcessing.post.writeBuffer
          : postProcessing.post.readBuffer,
      );
    }
    renderer.render(uiScene, camera);
  } finally {
    renderer.autoClear = true;
  }
  return true;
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
  acquireCharacterPbrLifecycle();
  renderer.info.autoReset = false;
  function applyPixelRatio() {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, graphics.pixelRatioCap));
  }
  applyPixelRatio();
  const maxAnisotropy = getRendererMaxAnisotropy(renderer);
  const { detectedSoftwareRenderer, softwareRenderer } = resolveSoftwareRendererConfig(
    readWebglRendererInfo(renderer.getContext?.()),
    { search: typeof window !== 'undefined' ? window.location?.search : '' },
  );
  const effectiveMaxAnisotropy = detectedSoftwareRenderer ? 1 : maxAnisotropy;
  let effectiveAnisotropy = clampAnisotropy(graphics.anisotropy, effectiveMaxAnisotropy);
  setRuntimeSoftwareRenderer(softwareRenderer);
  setRuntimePbrAnisotropy(effectiveAnisotropy, effectiveMaxAnisotropy);
  const surfaceTextureTargets = new Set();
  const registerSurfaceTextureTarget = (target) => {
    if (!target) return;
    surfaceTextureTargets.add(target);
    applyObjectTextureFiltering(target, effectiveAnisotropy, effectiveMaxAnisotropy);
  };
  let disposeSharedCityPbr = null;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  let cityStats = { batches: 0, nodes: 0 };
  let cityRoot = null;
  let cityPbr = null;
  let cityFarLod = null;
  let cityTriplanarApplied = false;
  let cityTriplanarHelpers = null;
  let moodController = null;
  const altitudeFogStrength = { value: 1 };
  canvas.__renderInfo = () => ({
    calls: renderer.info.render.calls,
    triangles: renderer.info.render.triangles,
    cityBatches: cityStats.batches,
    cityNodes: cityStats.nodes,
    pixelRatio: renderer.getPixelRatio(),
    graphicsPreset: graphics.preset,
    bloom: graphics.bloom,
    anisotropy: effectiveAnisotropy,
    maxAnisotropy,
    voiceRangeHalo: getVoiceRangeHaloState(),
  });

  const scene = new THREE.Scene();
  scene.environmentIntensity = graphics.environmentIntensity;
  // Rich deep Pixar Coco violet twilight mist tuned for 4x city depth (500m+ visibility!)
  scene.fog = new THREE.FogExp2('#251858', 0.0024);

  const uiScene = new THREE.Scene();
  uiScene.name = 'ui-overlay-scene';

  // Pixar Coco rich night-vs-jewel-lights contrast: deep indigo ambient + warm marigold key + vivid orchid/cyan rim!
  const hemiLight = new THREE.HemisphereLight('#c4a0f5', '#7e3b76', 1.14);
  scene.add(hemiLight);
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
  const personalLight = new THREE.PointLight('#ffb652', 2.1, 16, 1.85);
  scene.add(personalLight);
  const accentLight = new THREE.PointLight('#ff42d0', 2.8, 28, 1.6);
  accentLight.position.set(0, 6, -80);
  scene.add(accentLight);

  const sky = firmament();
  registerDirectDitherMaterial(sky.material, { allowUnfogged: true });
  function syncDirectDithering() {
    setDirectDitheringEnabled(!graphics.bloom);
  }
  syncDirectDithering();
  const petals = driftingPetals();
  scene.add(sky, petals);

  const screens = createLazyPresentationScreens(uiScene, {
    deferOffscreen: true,
    getAnisotropy: () => effectiveAnisotropy,
  });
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
  const ensureVoiceRangeHalo = createSingleFlightLoader(() =>
    import('./voice-range-halo.js').then(({ createVoiceRangeHalo }) => {
      if (disposed) return null;
      voiceRangeHalo = createVoiceRangeHalo({ sampleFloor: floorAt });
      uiScene.add(voiceRangeHalo.group);
      return voiceRangeHalo;
    }),
  );
  function getPointScale() {
    return height * renderer.getPixelRatio() * 0.5;
  }
  let alebrijes = null;
  let createAlebrijesFlock = null;
  const mountAlebrijes = (defs = alebrijeDefs) => {
    if (disposed || !createAlebrijesFlock) return null;
    if (alebrijes?.syncDefinitions(defs)) return alebrijes;
    alebrijes?.dispose();
    alebrijes = createAlebrijesFlock(scene, defs?.length ? defs : undefined, {
      anisotropy: effectiveAnisotropy,
      maxAnisotropy: effectiveMaxAnisotropy,
    });
    alebrijes.setScale(getPointScale());
    alebrijes.setDensity(graphics.particleDensity);
    return alebrijes;
  };
  const ensureAlebrijes = createSingleFlightLoader(() =>
    import('./alebrijes.js').then(({ createSoaringAlebrijes: createFlock }) => {
      if (disposed) return null;
      createAlebrijesFlock = createFlock;
      return mountAlebrijes(alebrijeDefs);
    }),
  );
  let expansionOverlays = null;
  let pendingExpansionOverlays = null;
  let expansionOverlaysModule = null;
  let runtimeBenches = null;
  const lastDistrictDefs = { ov: null, gc: null, wv: null };
  const sameDefList = (a, b) =>
    a === b ||
    (Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((v, i) => v === b[i]));
  const pendingStageCancels = new Set();
  const nextPaintFrame = () =>
    disposed
      ? Promise.resolve()
      : new Promise((resolve) => {
          const onFrame = () => {
            pendingStageCancels.delete(cancel);
            resolve();
          };
          const hasRaf = typeof globalThis.requestAnimationFrame === 'function';
          const id = hasRaf ? globalThis.requestAnimationFrame(onFrame) : setTimeout(onFrame, 0);
          const cancel = () => {
            pendingStageCancels.delete(cancel);
            if (hasRaf) globalThis.cancelAnimationFrame?.(id);
            else clearTimeout(id);
            resolve();
          };
          pendingStageCancels.add(cancel);
        });
  let districtBuildQueue = Promise.resolve();
  let hasStagedDistrictBuild = false;
  const runStagedDistrictBuild = (task) => {
    const run = async () => {
      if (disposed) return null;
      if (hasStagedDistrictBuild) {
        await nextPaintFrame();
        if (disposed) return null;
      }
      hasStagedDistrictBuild = true;
      return task();
    };
    const next = districtBuildQueue.then(run, run);
    districtBuildQueue = next.then(
      () => {},
      () => {},
    );
    return next;
  };
  const hasRuntimeBenches = (defs = benchDefs) =>
    Array.isArray(defs) && defs.some((b) => b?.runtime);
  let applyAltitudeFog = null;
  const wrapAltitudeFogMount = (target, applyFog) => {
    applyFog(target.group, altitudeFogStrength);
    const baseMount = target.mount.bind(target);
    target.mount = (defs) => {
      const count = baseMount(defs);
      applyFog(target.group, altitudeFogStrength);
      return count;
    };
  };
  const mountRuntimeBenches = (defs = benchDefs) => {
    if (disposed || !expansionOverlaysModule) return null;
    if (runtimeBenches?.mesh) surfaceTextureTargets.delete(runtimeBenches.mesh);
    runtimeBenches?.dispose();
    runtimeBenches = expansionOverlaysModule.createRuntimeBenches(scene, defs);
    if (runtimeBenches?.mesh) {
      if (applyAltitudeFog) {
        applyAltitudeFog(runtimeBenches.mesh, altitudeFogStrength);
      }
      registerSurfaceTextureTarget(runtimeBenches.mesh);
    }
    return runtimeBenches;
  };
  const ensureExpansionOverlays = createSingleFlightLoader(() => {
    const mods = Promise.all([import('./expansion-overlays.js'), import('./city-batching.js')]);
    return runStagedDistrictBuild(async () => {
      const [m, { applyAltitudeFogToCity }] = await mods;
      if (disposed) return null;
      expansionOverlaysModule = m;
      applyAltitudeFog = applyAltitudeFogToCity;
      const initialDefs = Array.isArray(overlayDefs) ? overlayDefs.slice() : [];
      const overlays = m.buildExpansionOverlays(scene, []);
      pendingExpansionOverlays = overlays;
      try {
        await overlays.mountAsync(initialDefs, {
          yieldFrame: nextPaintFrame,
          shouldAbort: () => disposed,
        });
      } finally {
        if (pendingExpansionOverlays === overlays) pendingExpansionOverlays = null;
      }
      if (disposed) {
        overlays.dispose();
        return null;
      }
      wrapAltitudeFogMount(overlays, applyAltitudeFogToCity);
      const mountAsyncBase = overlays.mountAsync.bind(overlays);
      overlays.mountAsync = async (defs, opts) => {
        const count = await mountAsyncBase(defs, opts);
        if (!disposed) applyAltitudeFogToCity(overlays.group, altitudeFogStrength);
        return count;
      };
      const disposeOverlays = overlays.dispose.bind(overlays);
      overlays.dispose = () => {
        if (runtimeBenches?.mesh) surfaceTextureTargets.delete(runtimeBenches.mesh);
        runtimeBenches?.dispose();
        runtimeBenches = null;
        surfaceTextureTargets.delete(overlays.group);
        disposeOverlays();
      };
      lastDistrictDefs.ov = initialDefs;
      expansionOverlays = overlays;
      registerSurfaceTextureTarget(expansionOverlays.group);
      expansionOverlays.updateLod?.(camera.position, graphics);
      mountRuntimeBenches(benchDefs);
      return expansionOverlays;
    });
  });
  const stageDistrictRuntime = (loadModule, defsRef, key, buildKey, assign) => {
    const mods = Promise.all([loadModule(), import('./city-batching.js')]);
    return runStagedDistrictBuild(async () => {
      const [m, { applyAltitudeFogToCity }] = await mods;
      if (disposed) return null;
      applyAltitudeFog = applyAltitudeFogToCity;
      const initialDefs = Array.isArray(defsRef) ? defsRef.slice() : [];
      const rt = m[buildKey](scene, initialDefs, {
        pointScale: getPointScale(),
        particleDensity: graphics.particleDensity,
        altitudeFogStrengthUniform: altitudeFogStrength,
      });
      assign(rt);
      lastDistrictDefs[key] = initialDefs;
      wrapAltitudeFogMount(rt, applyAltitudeFogToCity);
      registerSurfaceTextureTarget(rt.group);
      rt.updateLod(camera.position, graphics);
      return rt;
    });
  };
  let gothicCastle = null;
  const ensureGothicCastle = createSingleFlightLoader(() =>
    stageDistrictRuntime(
      () => import('./gothic-castle-modules.js'),
      gothicModuleDefs,
      'gc',
      'buildGothicCastleRuntime',
      (rt) => {
        gothicCastle = rt;
      },
    ),
  );
  let wizardingVillage = null;
  const ensureWizardingVillage = createSingleFlightLoader(() =>
    stageDistrictRuntime(
      () => import('./wizarding-village-modules.js'),
      wizardingModuleDefs,
      'wv',
      'buildWizardingVillageRuntime',
      (rt) => {
        wizardingVillage = rt;
      },
    ),
  );
  const syncDistrictRuntime = (current, ensure, defs, key, after) => {
    const apply = (rt) => {
      if (!rt || disposed) return null;
      if (!sameDefList(defs, lastDistrictDefs[key])) {
        rt.mount(defs);
        lastDistrictDefs[key] = Array.isArray(defs) ? defs.slice() : [];
      }
      rt.updateLod?.(camera.position, graphics);
      after?.();
      return rt;
    };
    return current ? Promise.resolve(apply(current)) : ensure().then(apply);
  };
  let lanterns = null;
  let fireworks = null;
  let fireflies = null;
  let fountainSparkles = null;
  const ensureAmbientParticles = createSingleFlightLoader(
    () =>
      import('./particles.js').then(
        ({
          createFireworks,
          createFountainSparkles,
          createSkyLanterns,
          createWonderlandFireflies,
        }) => {
          if (disposed) return null;
          lanterns = createSkyLanterns();
          fireworks = createFireworks();
          fireflies = createWonderlandFireflies();
          fountainSparkles = createFountainSparkles();
          const pointScale = getPointScale();
          for (const p of [lanterns, fireworks, fireflies, fountainSparkles]) {
            p.points.material.uniforms.uScale.value = pointScale;
            p.setDensity(graphics.particleDensity);
            scene.add(p.points);
          }
          moodController?.sync(postProcessing?.bloomPass, graphics);
          return { lanterns, fireworks, fireflies, fountainSparkles };
        },
      ),
    {
      onError(error) {
        console.error('Could not load ambient particles:', error);
      },
    },
  );
  let transitSystem = null;
  let npcSystem = null;
  const districtSystems = createDistrictSystemsLoader(scene, names, {
    getPointScale,
    getParticleDensity: () => graphics.particleDensity,
    onTransit: (system) => {
      transitSystem = system;
      if (system?.textureTargets) {
        registerSurfaceTextureTarget(system.textureTargets);
      }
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
    lanterns?.setDensity(d);
    fireflies?.setDensity(d);
    if (fireworks) fireworks.setDensity(graphics.particleDensity);
    fountainSparkles?.setDensity(d);
    gothicCastle?.setCandleDensity(d);
    wizardingVillage?.setAtmosphereDensity(d);
    alebrijes?.setDensity(graphics.particleDensity);
    npcSystem?.setDensity(graphics.particleDensity);
  }
  applyParticleDensity();

  function applyTextureFiltering() {
    effectiveAnisotropy = clampAnisotropy(graphics.anisotropy, effectiveMaxAnisotropy);
    setRuntimePbrAnisotropy(effectiveAnisotropy, effectiveMaxAnisotropy);
    cityPbr?.setMaxAnisotropy(effectiveAnisotropy);
    screens.setAnisotropy(effectiveAnisotropy);
    alebrijes?.setAnisotropy?.(effectiveAnisotropy, effectiveMaxAnisotropy);
    for (const target of surfaceTextureTargets) {
      applyObjectTextureFiltering(target, effectiveAnisotropy, effectiveMaxAnisotropy);
    }
  }

  let targetMood = 'outdoor';
  let targetEnclosed = false;
  let sitting = false;
  let sittingDrop = null;
  let riding = false;
  let transitSteppedThisTick = false;
  let eyeHeight = EYE_HEIGHT;
  let displayFloor = null;
  let hadPlayer = false;
  const localAvatarUpdate = {
    x: 0,
    north: 0,
    floor: 0,
    angle: 0,
    sitting: false,
    sitDrop: null,
    riding: false,
  };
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
  let organicFoliageUniforms = null;
  let syncOrganicFoliageQualityFn = null;

  const camera = new THREE.PerspectiveCamera(VISTA_FOV, 1, 0.25, graphics.drawDistance);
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
  const ensureGroundRing = createSingleFlightLoader(() =>
    Promise.all([
      import('./ground-ring.js'),
      import('./click-to-move.js'),
      import('./visitor-pick.js'),
    ]).then(([{ createGroundRing }, { pickGroundPoint }, { pickVisitorFromRay }]) => {
      if (disposed) return null;
      if (!groundRing) {
        groundRing = createGroundRing();
        uiScene.add(groundRing.group);
      }
      pickGroundPointFn = pickGroundPoint;
      pickVisitorFromRayFn = pickVisitorFromRay;
      return groundRing;
    }),
  );
  let postProcessing = null;
  let disposed = false;
  const characters = createLazyCharacterController(scene, names, {
    getCameraMode: () => cameraMode,
    focusFallback: () => canvas.focus({ preventScroll: true }),
  });
  let width = 1;
  let height = 1;
  const canvasBounds = createCanvasBoundsCache(canvas);
  let contextLost = false;
  const twilightEnv = createTwilightEnvironmentController({
    renderer,
    scene,
    isContextLost: () => contextLost,
  });
  twilightEnv.load();
  let yaw = 0;
  let pitch = START_PITCH;
  let lookSensitivity = DEFAULT_LOOK_SENSITIVITY;
  let invertY = DEFAULT_INVERT_Y;
  let stationChimeCb = null;

  function handleStationChime(tr, st) {
    const platform = st?.platform;
    if (platform) {
      npcSystem?.reactToTransitArrival?.('trolley', platform[0], platform[1], platform[2]);
      alebrijes?.reactToWorldEvent?.('trolley', platform[0], platform[1], platform[2], {
        reducedMotion: reducedMotionActive || voiceRangeState.reducedMotion,
        sourceId: st?.id ? `trolley:${st.id}` : undefined,
      });
    }
    stationChimeCb?.(tr, st);
  }

  function handleCableCarArrival(_cc, terminal) {
    const platform = terminal?.platform;
    if (platform) {
      npcSystem?.reactToTransitArrival?.('cablecar', platform[0], platform[1], platform[2]);
      alebrijes?.reactToWorldEvent?.('cablecar', platform[0], platform[1], platform[2], {
        reducedMotion: reducedMotionActive || voiceRangeState.reducedMotion,
        sourceId: terminal?.id ? `cablecar:${terminal.id}` : undefined,
      });
    }
  }

  function ensurePostProcessing() {
    if (!postProcessing) {
      postProcessing = createPostProcessing(renderer, scene, camera, graphics);
      postProcessing.setSize(width, height);
    }
    return postProcessing;
  }

  function disposePostProcessing() {
    if (!postProcessing) return;
    postProcessing.dispose();
    postProcessing = null;
  }

  const renderUiOverlay = () =>
    renderUiOverlayPass({
      renderer,
      uiScene,
      camera,
      bloom: graphics.bloom,
      postProcessing,
    });

  function renderScene(dt) {
    if (graphics.bloom) {
      ensurePostProcessing().post.render(dt);
    } else {
      renderer.render(scene, camera);
    }
    renderUiOverlay();
  }

  function disposeObjectSubtree(root) {
    if (!root) return;
    if (root.parent) {
      root.parent.remove(root);
    } else {
      scene.remove(root);
    }
    const geometries = new Set();
    const materials = new Set();
    const textures = new Set();
    const collectMaterial = (mat) => {
      if (!mat || materials.has(mat)) return;
      materials.add(mat);
      for (const value of Object.values(mat)) {
        if (value?.isTexture) textures.add(value);
      }
    };
    root.traverse((obj) => {
      if (obj.isBatchedMesh) {
        obj.dispose();
      } else {
        if (obj.isInstancedMesh) obj.dispose();
        if (obj.geometry) geometries.add(obj.geometry);
      }
      if (Array.isArray(obj.material)) {
        for (const m of obj.material) collectMaterial(m);
      } else if (obj.material) {
        collectMaterial(obj.material);
      }
    });
    for (const tex of textures) tex.dispose();
    for (const mat of materials) mat.dispose();
    for (const geo of geometries) geo.dispose();
  }

  function resize() {
    if (disposed) return;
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
        postProcessing = createPostProcessing(renderer, scene, camera, graphics);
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
    if (fireworks) fireworks.points.material.uniforms.uScale.value = pointScale;
    for (const p of [lanterns, fountainSparkles, fireflies]) {
      if (p) p.points.material.uniforms.uScale.value = pointScale;
    }
    npcSystem?.setScale(pointScale);
    alebrijes?.setScale(pointScale);
    gothicCastle?.setCandleScale(pointScale);
    wizardingVillage?.setAtmosphereScale(pointScale);
  }

  resize();
  window.addEventListener('resize', resize);

  let contextHandlers = {};

  function onContextLost(event) {
    event.preventDefault();
    contextLost = true;
    contextHandlers.onContextLost?.();
  }

  function onContextRestored() {
    if (disposed) return;
    contextLost = false;
    applyPixelRatio();
    resize();
    twilightEnv.reload();
    try {
      renderer.compile(scene, camera);
      renderer.compile(uiScene, camera);
    } catch {
      // Synthetic context restore events in tests may not reset driver state.
    }
    contextHandlers.onContextRestored?.();
  }

  canvas.addEventListener('webglcontextlost', onContextLost);
  canvas.addEventListener('webglcontextrestored', onContextRestored);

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
    syncNpcs(defs = npcDefs) {
      if (disposed || !defs?.length) return Promise.resolve(npcSystem);
      return districtSystems.syncNpcs();
    },
    syncAlebrijes(defs = alebrijeDefs) {
      if (!defs?.length) return Promise.resolve(alebrijes);
      if (alebrijes) return Promise.resolve(mountAlebrijes(defs));
      return districtInitialized || ensureAlebrijes.peek()
        ? ensureAlebrijes().then((f) => (f ? mountAlebrijes(defs) : null))
        : Promise.resolve(null);
    },
    syncExpansionOverlays(defs = overlayDefs) {
      return expansionOverlays || defs?.length || hasRuntimeBenches()
        ? syncDistrictRuntime(expansionOverlays, ensureExpansionOverlays, defs, 'ov', () => {
            if (!runtimeBenches && hasRuntimeBenches()) mountRuntimeBenches();
          })
        : Promise.resolve(null);
    },
    syncGothicCastle(defs = gothicModuleDefs) {
      return gothicCastle || defs?.length
        ? syncDistrictRuntime(gothicCastle, ensureGothicCastle, defs, 'gc')
        : Promise.resolve(null);
    },
    getGothicCastleStats() {
      return gothicCastle?.getStats() ?? null;
    },
    syncWizardingVillage(defs = wizardingModuleDefs) {
      return wizardingVillage || defs?.length
        ? syncDistrictRuntime(wizardingVillage, ensureWizardingVillage, defs, 'wv')
        : Promise.resolve(null);
    },
    getWizardingVillageStats() {
      return wizardingVillage?.getStats() ?? null;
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
      scene.environmentIntensity = graphics.environmentIntensity;
      applyPixelRatio();
      applyParticleDensity();
      applyTextureFiltering();
      if (camera.far !== graphics.drawDistance) {
        camera.far = graphics.drawDistance;
        camera.updateProjectionMatrix();
      }
      cityFarLod?.update(camera.position, graphics.preset, {
        force: true,
        anisotropy: effectiveAnisotropy,
        softwareRenderer,
      });
      syncOrganicFoliageQualityFn?.(graphics.preset, { softwareRenderer });
      if (
        cityRoot &&
        !cityTriplanarApplied &&
        !softwareRenderer &&
        cityTriplanarHelpers?.isTriplanarEnabledForPreset(graphics.preset, { softwareRenderer })
      ) {
        cityTriplanarApplied = true;
        const { applyCityTriplanarShader, getCityTriplanarLutsAsync, isEligibleTriplanarMaterial } =
          cityTriplanarHelpers;
        getCityTriplanarLutsAsync().then((luts) => {
          if (disposed || !cityRoot || !luts) return;
          const patched = new Set();
          cityRoot.traverse((obj) => {
            if (!obj.isMesh || !obj.material) return;
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const mat of mats) {
              if (
                !mat ||
                patched.has(mat) ||
                mat.userData?.cityTriplanarShaderApplied ||
                !isEligibleTriplanarMaterial(mat)
              ) {
                continue;
              }
              patched.add(mat);
              applyCityTriplanarShader(mat, { luts });
              mat.needsUpdate = true;
            }
          });
        });
      }
      expansionOverlays?.updateLod?.(camera.position, graphics);
      gothicCastle?.updateLod?.(camera.position, graphics);
      wizardingVillage?.updateLod?.(camera.position, graphics);
      if (!graphics.bloom) {
        disposePostProcessing();
      } else if (postProcessing) {
        postProcessing.setBloomSettings(graphics);
      }
      moodController?.sync(postProcessing?.bloomPass, graphics);
      syncDirectDithering();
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
      return { scene, uiScene, camera, getViewport: () => ({ width, height }) };
    },
    setLocalPlayer(player) {
      characters.setLocalPlayer(player);
      screens.setViewer(player);
    },
    triggerLocalEmote(emote, origin = null) {
      characters.triggerLocalEmote(emote);
      if (origin && Number.isFinite(origin.x + origin.north + origin.floor)) {
        const reduced = reducedMotionActive || voiceRangeState.reducedMotion;
        if (emote === 'confetti' && typeof fireworks !== 'undefined') {
          fireworks?.spawn(
            origin.x,
            origin.floor + 2.2,
            -origin.north,
            'confetti',
            reduced ? 0.28 : 0.45,
          );
        }
        npcSystem?.reactToEmote?.(emote, origin.x, origin.north, origin.floor);
        const npcReaction = npcSystem?.getLastEmoteReaction?.() ?? null;
        const alebrijeReaction =
          alebrijes?.reactToEmote?.(emote, origin.x, origin.north, origin.floor, {
            actorId: origin.id ?? 'local',
            reducedMotion: reduced,
            enclosed: riding ? false : undefined,
          }) ?? null;
        if (alebrijeReaction) {
          return npcReaction ? { ...alebrijeReaction, npcReaction } : alebrijeReaction;
        }
        return npcReaction ? { npcReaction } : null;
      }
      return null;
    },
    cancelLocalEmote(emote) {
      characters.triggerLocalEmote(emote, { active: false });
    },
    showLocalBubble(text, kind = 'chat') {
      characters.showLocalBubble(text, kind);
    },
    setLocalQuietMode(enabled) {
      characters.setLocalQuietMode(enabled);
    },
    setLocalGhostMode(enabled) {
      characters.setLocalGhostMode(enabled);
    },
    setLocalHandRaised(raised) {
      characters.setLocalHandRaised(raised);
    },
    setLocalHost(isHost) {
      characters.setLocalHost(isHost);
    },
    setLocalCoHost(isCoHost) {
      characters.setLocalCoHost(isCoHost);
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
      const bounds = getFloorBounds();
      const pickOptions = {
        origin: ray.origin,
        direction: ray.direction,
        floorAt,
        canStand,
        clipCameraSegment,
      };
      if (
        bounds &&
        Number.isFinite(bounds.minH) &&
        Number.isFinite(bounds.maxH) &&
        bounds.maxH >= bounds.minH &&
        Number.isFinite(bounds.minFloor) &&
        Number.isFinite(bounds.maxFloor)
      ) {
        pickOptions.minFloor = bounds.minFloor - GROUND_PICK_FLOOR_PADDING;
        pickOptions.maxFloor = bounds.maxFloor + GROUND_PICK_FLOOR_PADDING;
      }
      return pickGroundPointFn(pickOptions);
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
      if (disposed || contextLost) return Promise.resolve(null);
      renderer.info.reset();
      if (graphics.bloom) {
        ensurePostProcessing().post.render(0);
      } else {
        renderer.render(scene, camera);
      }
      renderUiOverlay();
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
      if (disposed) return Promise.resolve({ transit: null, npcs: null });
      if (!districtInitialized) {
        districtInitialized = true;
        ensureAmbientParticles();
        ensureAlebrijes();
        screens.syncMounts(meetingScreenDefs);
        screens.refreshLocale();
        if (overlayDefs.length || hasRuntimeBenches()) ensureExpansionOverlays();
        if (gothicModuleDefs.length) ensureGothicCastle();
        if (wizardingModuleDefs.length) ensureWizardingVillage();
      }
      return Promise.all([districtSystems.init(), ensureAmbientParticles()]).then(
        ([systems]) => systems,
      );
    },
    onStationChime(cb) {
      stationChimeCb = cb;
    },
    stepMeetingSlide: screens.stepSlide,
    setMeetingSlide: screens.setSlide,
    setMeetingSlides: screens.setSlides,
    setMeetingDeck: screens.setDeck,
    setMeetingDecks: screens.setDecks,
    setActiveMeetingSpot: screens.setActiveSpot,
    setMeetingSessionTokenProvider(provider) {
      screens.setSessionTokenProvider(provider);
    },
    getMeetingSlide: screens.getSlide,
    refreshLocale() {
      screens.refreshLocale();
      npcSystem?.refreshLocale();
      characters.refreshLocale();
    },
    async load(pendingCity = preloadCity({ renderer }), onProgress) {
      const { draco, promise, setProgressListener } = pendingCity;
      const cityBatchingPromise = import('./city-batching.js');
      const cityPbrPromise = import('./city-pbr.js');
      const organicFoliagePromise = import('./organic-foliage-shader.js');
      const report = (update) => onProgress?.(update);
      try {
        setProgressListener?.(report);
        const [
          { scene: city },
          {
            applyCityRim,
            applyCityTriplanarShader,
            clearGothicCastleCorridor,
            clearWizardingGatewayCorridor,
            getCityTriplanarLutsAsync,
            isEligibleTriplanarMaterial,
            isTriplanarEnabledForPreset,
            optimizeInstancingAsync,
            applyAltitudeFogToCity,
            createCityFarLodController,
            createMoodAtmosphereController,
          },
          { createCityPbrManager, disposeSharedCityPbrSets },
          { applyOrganicFoliageShaders, syncOrganicFoliageQuality },
        ] = await Promise.all([
          promise,
          cityBatchingPromise,
          cityPbrPromise,
          organicFoliagePromise,
        ]);
        disposeSharedCityPbr = disposeSharedCityPbrSets;
        cityTriplanarHelpers = {
          applyCityTriplanarShader,
          getCityTriplanarLutsAsync,
          isEligibleTriplanarMaterial,
          isTriplanarEnabledForPreset,
        };
        moodController = createMoodAtmosphereController({
          scene,
          renderer,
          hemiLight,
          personalLight,
          keyLight: key,
          rimVioletLight: rimViolet,
          rimAquaLight: rimAqua,
          accentLight,
          sky,
          getParticles: () => ({
            petals,
            lanterns,
            fountainSparkles,
            fireflies,
            fireworks,
          }),
          altitudeFogStrength,
          updateAtmosphericFogUniforms,
          sharedFogUniforms: SHARED_ATMOSPHERIC_FOG_UNIFORMS,
        });
        moodController.sync(postProcessing?.bloomPass, graphics);
        setProgressListener?.(null);
        if (disposed) {
          disposeObjectSubtree(city);
          return;
        }
        clearGothicCastleCorridor(city);
        clearWizardingGatewayCorridor(city);
        report({ stage: 'optimize', ratio: 0.9 });
        cityPbr?.dispose();
        cityPbr = createCityPbrManager({
          renderer,
          maxAnisotropy: effectiveAnisotropy,
          softwareRenderer,
          isContextLost: () => contextLost,
        });
        await cityPbr.applyToScene(city);
        report({ stage: 'optimize', ratio: 0.92 });
        await nextPaint();
        if (disposed) {
          disposeObjectSubtree(city);
          return;
        }
        const initialTriplanarEnabled = isTriplanarEnabledForPreset(graphics.preset, {
          softwareRenderer,
        });
        await optimizeInstancingAsync(city, {
          softwareRenderer,
          graphicsPreset: graphics.preset,
          onProgress: ({ ratio }) => {
            report({ stage: 'optimize', ratio: 0.92 + 0.04 * ratio });
          },
        });
        cityTriplanarApplied = initialTriplanarEnabled;
        if (disposed) {
          disposeObjectSubtree(city);
          return;
        }
        freezeStaticMatrices(city);
        applyCityRim(city);
        syncOrganicFoliageQualityFn = syncOrganicFoliageQuality;
        syncOrganicFoliageQuality(graphics.preset, { softwareRenderer });
        organicFoliageUniforms = applyOrganicFoliageShaders(city);
        surfaceTextureTargets.add(city);
        applyObjectTextureFiltering(city, effectiveAnisotropy, effectiveMaxAnisotropy);
        let batches = 0;
        let nodes = 0;
        const collectDirectDither = (mat) => {
          registerDirectDitherMaterial(mat);
        };
        city.traverse((obj) => {
          nodes++;
          if (obj.isMesh && obj.visible) batches++;
          if (obj.isMesh && obj.material) {
            if (Array.isArray(obj.material)) {
              for (const mat of obj.material) collectDirectDither(mat);
            } else {
              collectDirectDither(obj.material);
            }
          }
        });
        applyAltitudeFogToCity(city, altitudeFogStrength);
        syncDirectDithering();
        cityFarLod = createCityFarLodController(city, { softwareRenderer });
        cityFarLod.update(camera.position, graphics.preset, {
          force: true,
          anisotropy: effectiveAnisotropy,
          softwareRenderer,
        });
        cityStats = { batches, nodes };
        cityRoot = city;
        scene.add(city);
        report({ stage: 'compile', ratio: 0.97 });
        await nextPaint();
        if (disposed) {
          disposeObjectSubtree(cityRoot);
          cityRoot = null;
          cityStats = { batches: 0, nodes: 0 };
          return;
        }
        renderer.compile(scene, camera);
        report({ stage: 'ready', ratio: 1 });
      } finally {
        setProgressListener?.(null);
        draco.dispose();
      }
    },
    setMood(mood, options = null) {
      targetMood = mood;
      targetEnclosed = Boolean(options?.enclosed);
    },
    setSitting(active, lookYaw = null, sitDrop = null) {
      sitting = Boolean(active);
      sittingDrop = sitting && Number.isFinite(sitDrop) ? sitDrop : null;
      if (sitting && typeof lookYaw === 'number') yaw = lookYaw;
    },
    snapLocalVisuals(player) {
      if (!player) return;
      displayFloor = Number.isFinite(player.floor) ? player.floor : null;
      characters.snapLocal(player, sitting);
    },
    celebrate(kind, x, north, floor) {
      if (kind === 'lanterns' || kind === 'shrine_lanterns' || kind === 'station_bell') {
        lanterns?.release(x, north, floor, kind === 'shrine_lanterns' ? 34 : 20);
      }
      if (kind === 'crystal_shimmer') {
        fireworks?.spawn(x, floor + 3.2, -north, 'crystal', 0.65);
      } else if (kind === 'tunnel_glow' || kind === 'petal_whirl') {
        fireworks?.spawn(x, floor + 2.6, -north, 'warm', 0.55);
      } else if (
        kind === 'confetti_swirl' ||
        kind === 'supermarket_chime' ||
        kind === 'meeting_slide'
      ) {
        fireworks?.spawn(x, floor + 3.5, -north, 'confetti', 0.65);
      } else if (kind === 'concert_finale' || kind === 'alebrije_swoop') {
        if (kind === 'alebrije_swoop') {
          alebrijes?.triggerSwoop(x, north, floor, {
            reducedMotion: reducedMotionActive || voiceRangeState.reducedMotion,
          });
        }
        fireworks?.spawn(x - 10, floor + 20, -north - 14, 'festive', 1.15);
        fireworks?.spawn(x + 12, floor + 24, -north - 18, 'confetti', 1.15);
        lanterns?.release(x, north, floor, 24);
      } else if (kind === 'firework_warm' || kind === 'shrine_lanterns') {
        fireworks?.spawn(x, floor + 20, -north - 16, 'warm', 1.0);
      } else {
        fireworks?.spawn(x, floor + 24, -north - 18, 'festive', 1.05);
      }
      if (
        kind === 'concert_finale' ||
        kind === 'shrine_lanterns' ||
        kind === 'firework_festive' ||
        kind === 'firework_warm' ||
        kind === 'lanterns'
      ) {
        alebrijes?.reactToWorldEvent?.(kind, x, north, floor, {
          reducedMotion: reducedMotionActive || voiceRangeState.reducedMotion,
        });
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
    setCoHost(id, isCoHost) {
      characters.setCoHost(id, isCoHost);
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
        const reduced = reducedMotionActive || voiceRangeState.reducedMotion;
        if (emote === 'confetti' && typeof fireworks !== 'undefined') {
          fireworks?.spawn(
            origin.x,
            origin.floor + 2.2,
            -origin.north,
            'confetti',
            reduced ? 0.28 : 0.45,
          );
        }
        npcSystem?.reactToEmote?.(emote, origin.x, origin.north, origin.floor);
        const npcReaction = npcSystem?.getLastEmoteReaction?.() ?? null;
        const alebrijeReaction =
          alebrijes?.reactToEmote?.(emote, origin.x, origin.north, origin.floor, {
            actorId: id,
            reducedMotion: reduced,
          }) ?? null;
        if (alebrijeReaction) {
          return npcReaction ? { ...alebrijeReaction, npcReaction } : alebrijeReaction;
        }
        return npcReaction ? { npcReaction } : null;
      }
      return null;
    },
    cancelEmote(id, emote) {
      characters.triggerEmote(id, emote, { active: false });
    },
    remove(id) {
      characters.remove(id);
    },
    clear({ preserveCameraMode = false } = {}) {
      characters.clear();
      screens.setDecks(null, null);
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
      transitSteppedThisTick = false;
      eyeHeight = EYE_HEIGHT;
      displayFloor = null;
      targetMood = 'outdoor';
      targetEnclosed = false;
      moodController?.reset(postProcessing?.bloomPass, graphics);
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
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const cancel of [...pendingStageCancels]) cancel();
      pendingStageCancels.clear();
      window.removeEventListener('resize', resize);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);

      cityPbr?.dispose();
      cityPbr = null;
      organicFoliageUniforms = null;
      syncOrganicFoliageQualityFn = null;
      disposeSharedCityPbr?.();
      disposeSharedCityPbr = null;
      surfaceTextureTargets.clear();
      disposeCityTriplanarLuts();

      twilightEnv.dispose();

      scene.remove(sky);
      sky.material.uniforms.noiseLut?.value?.dispose?.();
      sky.geometry.dispose();
      sky.material.dispose();

      scene.remove(petals);
      petals.geometry.dispose();
      petals.material.dispose();

      disposePostProcessing();

      for (const target of [
        screens,
        lanterns,
        fireworks,
        fireflies,
        fountainSparkles,
        districtSystems,
        alebrijes,
        expansionOverlays,
        pendingExpansionOverlays,
        runtimeBenches,
      ]) {
        target?.dispose();
      }
      gothicCastle?.dispose();
      wizardingVillage?.dispose();
      lanterns =
        fireworks =
        fireflies =
        fountainSparkles =
        transitSystem =
        npcSystem =
        alebrijes =
        createAlebrijesFlock =
        expansionOverlays =
        pendingExpansionOverlays =
        runtimeBenches =
        expansionOverlaysModule =
        gothicCastle =
        wizardingVillage =
          null;
      lastDistrictDefs.ov = lastDistrictDefs.gc = lastDistrictDefs.wv = null;
      if (voiceRangeHalo) {
        uiScene.remove(voiceRangeHalo.group);
        voiceRangeHalo.dispose();
        voiceRangeHalo = null;
      }
      if (groundRing) {
        uiScene.remove(groundRing.group);
        groundRing.dispose();
        groundRing = null;
      }
      pickGroundPointFn = null;
      pickVisitorFromRayFn = null;
      characters.dispose();

      if (cityRoot) {
        cityFarLod?.reset();
        cityFarLod = null;
        disposeObjectSubtree(cityRoot);
        cityRoot = null;
        cityStats = { batches: 0, nodes: 0 };
      }
      cityTriplanarApplied = false;
      cityTriplanarHelpers = null;
      unregisterDirectDitherMaterial(sky.material);

      releaseCharacterPbrLifecycle();
      renderer.dispose();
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
      transitSteppedThisTick = Boolean(syncInstances);
    },
    resetRenderInfo() {
      renderer.info.reset();
    },
    frame(ambientTime, ambientDt, dt, player, simTime = ambientTime, simDt = dt) {
      const transitAlreadyStepped = transitSteppedThisTick;
      transitSteppedThisTick = false;
      if (disposed || contextLost) return;
      reducedMotionActive = voiceRangeState.reducedMotion || ambientDt === 0;
      if (organicFoliageUniforms) {
        organicFoliageUniforms.uOrganicTime.value = ambientTime;
        organicFoliageUniforms.uOrganicSway.value = reducedMotionActive ? 0 : 1;
      }
      const fov = player ? (photoFov ?? FIRST_PERSON_FOV) : VISTA_FOV;
      if (camera.fov !== fov) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
      if (!transitAlreadyStepped) {
        this.stepTransit(simTime, simDt, ambientTime);
        transitSteppedThisTick = false;
      }
      alebrijes?.update(ambientTime, dt);

      let showLocal = false;
      let visualFloor = Number.NaN;
      if (player) {
        screens.setViewer(player);
        const { x, north, floor } = player;
        displayFloor = stepDisplayFloor(displayFloor, floor, dt, {
          reducedMotion: reducedMotionActive,
          riding,
        });
        visualFloor = Number.isFinite(displayFloor) ? displayFloor : floor;
        const goalEye = sitting ? SIT_EYE_HEIGHT : EYE_HEIGHT;
        eyeHeight += (goalEye - eyeHeight) * expSmoothingFactor(dt, 7);
        const eye = visualFloor + eyeHeight;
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
          const pivotY = visualFloor + (sitting ? 1.05 : 1.48);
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
          const minCamY = getThirdPersonMinCameraY(visualFloor, floor, CAMERA_MIN_FLOOR_CLEARANCE);
          const rawY = Math.max(minCamY, pivotY + dirY * targetDist);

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
            getThirdPersonMinCameraY(visualFloor, floor, CAMERA_MIN_FLOOR_CLEARANCE),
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
          accentLight.position.lerp(accentGoal, expSmoothingFactor(dt, 3));
        }
      } else {
        hadPlayer = false;
        displayFloor = null;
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

      syncCameraMatrix();
      camera.getWorldDirection(sightingCamDir);
      const fogStep = expSmoothingFactor(dt, 3.5);
      moodController?.step(
        targetMood,
        player,
        sightingCamDir,
        fogStep,
        postProcessing?.bloomPass,
        graphics,
        { enclosed: targetEnclosed },
      );
      cityFarLod?.update(camera.position, graphics.preset, {
        anisotropy: effectiveAnisotropy,
        softwareRenderer,
      });
      expansionOverlays?.updateLod?.(camera.position, graphics);
      gothicCastle?.updateLod?.(camera.position, graphics);
      wizardingVillage?.updateLod?.(camera.position, graphics);
      syncCameraMatrix();

      sky.position.copy(camera.position);
      sky.material.uniforms.elapsed.value = ambientTime;
      petals.material.uniforms.elapsed.value = ambientTime;
      lanterns?.update(ambientTime);
      fireworks?.update(ambientDt);
      fountainSparkles?.update(ambientTime);
      fireflies?.update(ambientTime);
      gothicCastle?.updateCandles(ambientTime, reducedMotionActive, camera.position, graphics);
      wizardingVillage?.updateAtmosphere(
        ambientTime,
        reducedMotionActive,
        camera.position,
        graphics,
      );
      const nameplateBatch = npcSystem ?? characters.nameplateBatch;
      nameplateBatch?.beginNameplateFrame?.();
      try {
        npcSystem?.update(
          ambientTime,
          ambientDt,
          camera,
          width,
          height,
          player,
          dt,
          characters.getActors(),
          sitting,
        );
        const reducedMotion = voiceRangeState.reducedMotion || ambientDt === 0;
        localAvatarUpdate.sitting = sitting;
        localAvatarUpdate.sitDrop = sitting ? (sittingDrop ?? player?.sitDrop ?? null) : null;
        localAvatarUpdate.riding = riding;
        characters.animateLocal(
          camera,
          width,
          height,
          dt,
          reducedMotion,
          player,
          showLocal,
          localAvatarUpdate,
          visualFloor,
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
        nameplateBatch?.flushNameplateFrame?.();
      }
      renderer.info.reset();
      renderScene(dt);
    },
  };
}
