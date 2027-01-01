export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

export function createMotionController({
  matchMedia = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? (query) => window.matchMedia(query)
    : null,
  onChange = null,
} = {}) {
  const mediaQuery = matchMedia ? matchMedia(REDUCED_MOTION_QUERY) : null;
  let motionPaused = Boolean(mediaQuery?.matches);
  let userOverride = false;
  let ambientTime = 0;
  let simTime = 0;

  function notify() {
    onChange?.({
      paused: motionPaused,
      userOverride,
      ambientTime,
      simTime,
    });
  }

  function handleMediaChange(event) {
    if (userOverride) return;
    const next = Boolean(event?.matches);
    if (next === motionPaused) return;
    motionPaused = next;
    notify();
  }

  if (mediaQuery && typeof mediaQuery.addEventListener === 'function') {
    mediaQuery.addEventListener('change', handleMediaChange);
  }

  return {
    get paused() {
      return motionPaused;
    },
    get userOverride() {
      return userOverride;
    },
    get ambientTime() {
      return ambientTime;
    },
    get simTime() {
      return simTime;
    },
    setPaused(paused) {
      userOverride = true;
      const next = Boolean(paused);
      if (next !== motionPaused) {
        motionPaused = next;
      }
      notify();
      return motionPaused;
    },
    toggle() {
      return this.setPaused(!motionPaused);
    },
    step(dt) {
      const delta = Number.isFinite(dt) && dt > 0 ? dt : 0;
      if (motionPaused) {
        return { ambientTime, ambientDt: 0, simTime, simDt: 0 };
      }
      simTime += delta;
      ambientTime += delta;
      return { ambientTime, ambientDt: delta, simTime, simDt: delta };
    },
    dispose() {
      if (!mediaQuery) return;
      if (typeof mediaQuery.removeEventListener === 'function') {
        mediaQuery.removeEventListener('change', handleMediaChange);
      }
    },
  };
}

const listenerScratch = { x: 0, north: 0, floor: 0, yaw: 0 };
const EMPTY_AGENTS = Object.freeze([]);

function hasAnyPeer(peers) {
  if (!peers) return false;
  if (peers instanceof Map) return peers.size > 0;
  if (typeof peers === 'object') {
    for (const key in peers) {
      if (Object.hasOwn(peers, key)) return true;
    }
  }
  return false;
}

export function executeTickStep({
  dt,
  time,
  motion,
  self,
  riding,
  modalOpen = false,
  mapOpen = false,
  world,
  districtMap,
  wayfinding,
  cocoAudio,
  voice,
  others,
  applyContinuousLook,
  walk,
  shouldCheckInteractions,
  checkInteractions,
}) {
  const { ambientTime, ambientDt, simTime, simDt } = motion.step(dt);
  const renderPausedByOverlay = Boolean(modalOpen || mapOpen);
  const idleModal = renderPausedByOverlay && !riding;
  world.stepTransit(simTime, simDt, ambientTime, !renderPausedByOverlay);
  if (renderPausedByOverlay) {
    world.resetRenderInfo?.();
    if (self) {
      if (riding) walk(dt, time);
      districtMap?.flushVisitorMoves();
    }
  } else {
    if (self) {
      applyContinuousLook(dt);
      walk(dt, time);
      districtMap?.flushVisitorMoves({ syncCharacterWaypoint: false });
      if (shouldCheckInteractions(time)) {
        checkInteractions();
      }
    }
    world.frame(ambientTime, ambientDt, dt, self, simTime, simDt);
    districtMap?.syncTrackedNpcWaypoint?.();
    wayfinding?.syncFrame(ambientTime);
  }
  if (self) {
    listenerScratch.x = self.x;
    listenerScratch.north = self.north;
    listenerScratch.floor = self.floor;
    listenerScratch.yaw = world.yaw;
    cocoAudio.update(
      dt,
      listenerScratch,
      world.npcs?.getAgents() ?? EMPTY_AGENTS,
      motion.paused ? null : (world.alebrijes ?? null),
    );
    if (voice?.updateSpatial) {
      const hasTrackedPanners =
        typeof voice.activePannerCount === 'number'
          ? voice.activePannerCount > 0
          : hasAnyPeer(others);
      if (!idleModal || hasTrackedPanners) {
        voice.updateSpatial(listenerScratch, others);
      }
    }
  }
}
