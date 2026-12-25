export function createHudPrewarmer(isReady, prewarm, env = globalThis) {
  let done = false;
  let cancelPending = null;
  const off = [];
  const stop = () => {
    cancelPending?.();
    cancelPending = null;
    while (off.length) off.pop()();
  };
  const trigger = () => {
    if (done || !isReady()) return false;
    done = true;
    stop();
    try {
      prewarm()?.catch?.(() => {});
    } catch {
      // Suppress background prewarm errors so arrival status stays clean until Join submit.
    }
    return true;
  };
  return {
    trigger,
    scheduleIdle() {
      if (done || cancelPending || !isReady() || env.navigator?.connection?.saveData) return false;
      const run = () => {
        cancelPending = null;
        trigger();
      };
      if (typeof env.requestIdleCallback === 'function') {
        const id = env.requestIdleCallback(run, { timeout: 1500 });
        cancelPending = () => env.cancelIdleCallback?.(id);
      } else {
        const id = env.setTimeout(run, 200);
        cancelPending = () => env.clearTimeout?.(id);
      }
      return true;
    },
    bind(nameInput, submitButton) {
      for (const [el, events] of [
        [nameInput, ['focus', 'input']],
        [submitButton, ['pointerenter', 'mouseenter', 'focus']],
      ]) {
        for (const type of events) {
          el?.addEventListener?.(type, trigger);
          off.push(() => el?.removeEventListener?.(type, trigger));
        }
      }
      return stop;
    },
    onSubmit() {
      done = true;
      stop();
    },
  };
}
