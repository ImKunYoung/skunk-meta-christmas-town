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

  function notify() {
    onChange?.({
      paused: motionPaused,
      userOverride,
      ambientTime,
    });
  }

  function handleMediaChange(event) {
    if (userOverride) return;
    const next = Boolean(event?.matches);
    if (next === motionPaused) return;
    motionPaused = next;
    notify();
  }

  if (mediaQuery) {
    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handleMediaChange);
    } else if (typeof mediaQuery.addListener === 'function') {
      mediaQuery.addListener(handleMediaChange);
    }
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
      if (motionPaused) {
        return { ambientTime, ambientDt: 0 };
      }
      const delta = Number.isFinite(dt) && dt > 0 ? dt : 0;
      ambientTime += delta;
      return { ambientTime, ambientDt: delta };
    },
    dispose() {
      if (!mediaQuery) return;
      if (typeof mediaQuery.removeEventListener === 'function') {
        mediaQuery.removeEventListener('change', handleMediaChange);
      } else if (typeof mediaQuery.removeListener === 'function') {
        mediaQuery.removeListener(handleMediaChange);
      }
    },
  };
}
