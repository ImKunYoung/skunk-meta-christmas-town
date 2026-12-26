import { restoreFocusBeforeHide } from './focus.js';

export const ONBOARDING_STORAGE_KEY = 'coco.onboardingDone';

export const ONBOARDING_STEPS = Object.freeze(['move', 'map', 'communicate', 'emote']);

const STEP_COPY_KEYS = Object.freeze({
  move: {
    title: 'onboarding.stepMoveTitle',
    desktop: 'onboarding.stepMoveDesktop',
    touch: 'onboarding.stepMoveTouch',
  },
  map: {
    title: 'onboarding.stepMapTitle',
    desktop: 'onboarding.stepMapDesktop',
    touch: 'onboarding.stepMapTouch',
  },
  communicate: {
    title: 'onboarding.stepCommunicateTitle',
    desktop: 'onboarding.stepCommunicateDesktop',
    touch: 'onboarding.stepCommunicateTouch',
  },
  emote: {
    title: 'onboarding.stepEmoteTitle',
    desktop: 'onboarding.stepEmoteDesktop',
    touch: 'onboarding.stepEmoteTouch',
  },
});

const STEP_SET = new Set(ONBOARDING_STEPS);

function safeReadStorage(readStorage, key) {
  if (typeof readStorage !== 'function') return null;
  try {
    return readStorage(key);
  } catch {
    return null;
  }
}

function safeWriteStorage(writeStorage, key, value) {
  if (typeof writeStorage !== 'function') return false;
  try {
    writeStorage(key, value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Manages the non-blocking first-visit interactive onboarding checklist card.
 * Tracks four live HUD actions (move, map, communicate, emote), adapts hints
 * dynamically between desktop and touch input modes, persists completion or
 * dismissal in localStorage with graceful in-memory fallback, and supports
 * replay from Settings.
 */
export function createOnboardingChecklistController({
  element = null,
  titleEl = null,
  progressEl = null,
  completeEl = null,
  stepElements = {},
  helpButton = null,
  dismissButton = null,
  readStorage = null,
  writeStorage = null,
  t = (key) => key,
  announcer = null,
  isCoarsePointer = () => false,
  isReducedMotion = () => false,
  doc = typeof document !== 'undefined' ? document : null,
  onRestoreFocus = null,
  fallbackTargets = [],
  autoDismissMs = 2600,
  reducedMotionAutoDismissMs = 3600,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  let persistedDone = safeReadStorage(readStorage, ONBOARDING_STORAGE_KEY) === '1';
  let coarseMode = Boolean(
    typeof isCoarsePointer === 'function' ? isCoarsePointer() : isCoarsePointer,
  );
  const completed = new Set();
  let completedAll = false;
  let hovered = false;
  let focused = false;
  let dismissTimer = null;

  function cancelTimer() {
    if (dismissTimer !== null) {
      clearTimer(dismissTimer);
      dismissTimer = null;
    }
  }

  function persistDone(done) {
    persistedDone = Boolean(done);
    safeWriteStorage(writeStorage, ONBOARDING_STORAGE_KEY, persistedDone ? '1' : '');
  }

  function hideNow() {
    cancelTimer();
    if (element && !element.hidden) {
      restoreFocusBeforeHide(element, {
        doc,
        candidates: fallbackTargets,
        fallback: onRestoreFocus,
      });
    }
    if (element) {
      element.hidden = true;
    }
  }

  function scheduleCompletionDismiss() {
    cancelTimer();
    if (!element || element.hidden || !completedAll || hovered || focused) return;
    const reduced = Boolean(
      typeof isReducedMotion === 'function' ? isReducedMotion() : isReducedMotion,
    );
    const delay = reduced ? reducedMotionAutoDismissMs : autoDismissMs;
    if (!(delay > 0)) return;
    dismissTimer = setTimer(() => {
      dismissTimer = null;
      if (hovered || focused) return;
      hideNow();
    }, delay);
  }

  function render() {
    const doneCount = completed.size;
    const total = ONBOARDING_STEPS.length;

    if (element?.dataset) {
      element.dataset.state = completedAll ? 'complete' : 'active';
      element.dataset.inputMode = coarseMode ? 'touch' : 'desktop';
    }
    if (titleEl) {
      titleEl.textContent = t('onboarding.title');
    }
    if (progressEl) {
      progressEl.textContent = t('onboarding.progress', { done: doneCount, total });
    }
    if (completeEl) {
      completeEl.hidden = !completedAll;
      completeEl.textContent = completedAll ? t('onboarding.completeMessage') : '';
    }
    if (helpButton) {
      helpButton.textContent = t('onboarding.controlsHelp');
    }
    if (dismissButton) {
      dismissButton.textContent = t('onboarding.dismiss');
    }

    for (const stepId of ONBOARDING_STEPS) {
      const refs = stepElements[stepId];
      if (!refs) continue;
      const done = completed.has(stepId);
      const keys = STEP_COPY_KEYS[stepId];
      const itemEl = refs.item ?? null;
      const titleNode = refs.title ?? null;
      const hintNode = refs.hint ?? null;
      const iconUse = refs.iconUse ?? null;
      const statusNode = refs.status ?? null;

      if (itemEl) {
        if (itemEl.dataset) {
          itemEl.dataset.done = done ? 'true' : 'false';
        }
        itemEl.setAttribute?.('data-done', done ? 'true' : 'false');
      }
      if (titleNode) {
        titleNode.textContent = t(keys.title);
      }
      if (hintNode) {
        hintNode.textContent = t(coarseMode ? keys.touch : keys.desktop);
      }
      if (iconUse) {
        iconUse.setAttribute?.('href', done ? '#icon-check' : '#icon-circle');
      }
      if (statusNode) {
        statusNode.textContent = t(
          done ? 'onboarding.stepStatusCompleted' : 'onboarding.stepStatusRemaining',
        );
      }
    }
  }

  const onMouseEnter = () => {
    hovered = true;
    cancelTimer();
  };
  const onMouseLeave = () => {
    hovered = false;
    scheduleCompletionDismiss();
  };
  const onFocusIn = () => {
    focused = true;
    cancelTimer();
  };
  const onFocusOut = (event) => {
    const nextTarget = event?.relatedTarget ?? null;
    if (nextTarget && typeof element?.contains === 'function' && element.contains(nextTarget)) {
      return;
    }
    focused = false;
    scheduleCompletionDismiss();
  };

  element?.addEventListener?.('mouseenter', onMouseEnter);
  element?.addEventListener?.('mouseleave', onMouseLeave);
  element?.addEventListener?.('focusin', onFocusIn);
  element?.addEventListener?.('focusout', onFocusOut);

  render();

  return {
    showOnArrival({ isReconnect = false, isRoomSwitch = false } = {}) {
      if (!element || isReconnect || isRoomSwitch) {
        return false;
      }
      if (persistedDone) {
        hideNow();
        return false;
      }
      completed.clear();
      completedAll = false;
      hovered = false;
      focused = false;
      cancelTimer();
      coarseMode = Boolean(
        typeof isCoarsePointer === 'function' ? isCoarsePointer() : isCoarsePointer,
      );
      render();
      element.hidden = false;
      return true;
    },

    completeStep(stepId) {
      if (!element || element.hidden || completedAll || !STEP_SET.has(stepId)) {
        return false;
      }
      if (completed.has(stepId)) {
        return false;
      }
      completed.add(stepId);
      const total = ONBOARDING_STEPS.length;
      const allDone = completed.size >= total;
      completedAll = allDone;
      render();

      if (allDone) {
        persistDone(true);
        announcer?.announcePolite?.(t('onboarding.completeAnnounce'));
        scheduleCompletionDismiss();
      } else {
        const stepTitle = t(STEP_COPY_KEYS[stepId].title);
        announcer?.announcePolite?.(
          t('onboarding.stepDoneAnnounce', {
            step: stepTitle,
            done: completed.size,
            total,
          }),
        );
      }
      return true;
    },

    dismiss({ persist = true, announce = true } = {}) {
      if (persist) {
        persistDone(true);
      }
      hovered = false;
      focused = false;
      hideNow();
      if (announce) {
        announcer?.announcePolite?.(t('onboarding.dismissedAnnounce'));
      }
    },

    replay() {
      if (!element) return false;
      persistDone(false);
      completed.clear();
      completedAll = false;
      hovered = false;
      focused = false;
      cancelTimer();
      coarseMode = Boolean(
        typeof isCoarsePointer === 'function' ? isCoarsePointer() : isCoarsePointer,
      );
      render();
      element.hidden = false;
      announcer?.announcePolite?.(t('onboarding.replayedAnnounce'));
      return true;
    },

    hide() {
      hovered = false;
      focused = false;
      hideNow();
    },

    setInputMode(isCoarse) {
      const nextCoarse = Boolean(isCoarse);
      if (nextCoarse === coarseMode) return;
      coarseMode = nextCoarse;
      render();
    },

    refreshLocale() {
      render();
    },

    isVisible() {
      return Boolean(element && !element.hidden);
    },

    isDone() {
      return persistedDone;
    },

    isComplete() {
      return completedAll;
    },

    getCompletedSteps() {
      return [...completed];
    },

    destroy() {
      cancelTimer();
      element?.removeEventListener?.('mouseenter', onMouseEnter);
      element?.removeEventListener?.('mouseleave', onMouseLeave);
      element?.removeEventListener?.('focusin', onFocusIn);
      element?.removeEventListener?.('focusout', onFocusOut);
    },
  };
}
