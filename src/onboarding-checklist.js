import { createHoverFocusAutoDismiss } from './focus.js';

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
  toggleButton = null,
  bodyEl = null,
  stepElements = {},
  helpButton = null,
  dismissButton = null,
  readStorage = null,
  writeStorage = null,
  t = (key) => key,
  announcer = null,
  isCoarsePointer = () => false,
  isCompactLayout = null,
  isReducedMotion = () => false,
  doc = typeof document !== 'undefined' ? document : null,
  onRestoreFocus = null,
  fallbackTargets = [],
  autoDismissMs = 2600,
  reducedMotionAutoDismissMs = 3600,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  const readCoarseMode = () =>
    Boolean(typeof isCoarsePointer === 'function' ? isCoarsePointer() : isCoarsePointer);
  const readCompactMode = () => {
    if (typeof isCompactLayout === 'function') return Boolean(isCompactLayout());
    if (isCompactLayout != null) return Boolean(isCompactLayout);
    return readCoarseMode();
  };

  let persistedDone = safeReadStorage(readStorage, ONBOARDING_STORAGE_KEY) === '1';
  let coarseMode = readCoarseMode();
  let compactMode = readCompactMode();
  let collapsed = compactMode;
  let userToggledCollapsed = false;
  const completed = new Set();
  let completedAll = false;

  function persistDone(done) {
    persistedDone = Boolean(done);
    safeWriteStorage(writeStorage, ONBOARDING_STORAGE_KEY, persistedDone ? '1' : '');
  }

  const autoDismiss = createHoverFocusAutoDismiss({
    element,
    doc,
    fallbackTargets,
    onRestoreFocus,
    canSchedule: () => completedAll,
    getDelayMs: () => {
      const reduced = Boolean(
        typeof isReducedMotion === 'function' ? isReducedMotion() : isReducedMotion,
      );
      return reduced ? reducedMotionAutoDismissMs : autoDismissMs;
    },
    setTimer,
    clearTimer,
  });

  function render() {
    const doneCount = completed.size;
    const total = ONBOARDING_STEPS.length;
    const isCollapsed = Boolean(collapsed);

    if (element) {
      if (element.dataset) {
        element.dataset.state = completedAll ? 'complete' : 'active';
        element.dataset.inputMode = coarseMode ? 'touch' : 'desktop';
        element.dataset.compact = compactMode ? 'true' : 'false';
        element.dataset.collapsed = isCollapsed ? 'true' : 'false';
      }
      element.setAttribute?.('data-compact', compactMode ? 'true' : 'false');
      element.setAttribute?.('data-collapsed', isCollapsed ? 'true' : 'false');
    }
    if (toggleButton) {
      toggleButton.setAttribute?.('aria-expanded', isCollapsed ? 'false' : 'true');
    }
    if (bodyEl) {
      bodyEl.hidden = isCollapsed;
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

  function restoreFocusOnCollapse() {
    const active = doc?.activeElement ?? null;
    if (!active || !toggleButton) return;
    const focusInBody = Boolean(bodyEl?.contains?.(active));
    const focusOnHiddenHelp = Boolean(compactMode && helpButton && active === helpButton);
    if (focusInBody || focusOnHiddenHelp) {
      toggleButton.focus?.();
    }
  }

  function setCollapsedState(nextCollapsed, { fromUser = false } = {}) {
    const target = Boolean(nextCollapsed);
    if (fromUser) {
      userToggledCollapsed = true;
    }
    if (target === collapsed) return !collapsed;
    if (target) {
      restoreFocusOnCollapse();
    }
    collapsed = target;
    render();
    return !collapsed;
  }

  function resetAndReveal() {
    completed.clear();
    completedAll = false;
    autoDismiss.resetInteraction();
    autoDismiss.cancelTimer();
    coarseMode = readCoarseMode();
    compactMode = readCompactMode();
    collapsed = compactMode;
    userToggledCollapsed = false;
    render();
    element.hidden = false;
  }

  render();

  return {
    showOnArrival({ isReconnect = false, isRoomSwitch = false } = {}) {
      if (!element || isReconnect || isRoomSwitch) {
        return false;
      }
      if (persistedDone) {
        autoDismiss.hideNow();
        return false;
      }
      resetAndReveal();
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
        autoDismiss.schedule();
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
      autoDismiss.resetInteraction();
      autoDismiss.hideNow();
      if (announce) {
        announcer?.announcePolite?.(t('onboarding.dismissedAnnounce'));
      }
    },

    replay() {
      if (!element) return false;
      persistDone(false);
      resetAndReveal();
      announcer?.announcePolite?.(t('onboarding.replayedAnnounce'));
      return true;
    },

    hide() {
      autoDismiss.resetInteraction();
      autoDismiss.hideNow();
    },

    setInputMode(isCoarse) {
      const nextCoarse = Boolean(isCoarse);
      if (nextCoarse === coarseMode) return;
      coarseMode = nextCoarse;
      render();
    },

    setCompactLayout(isCompact) {
      const nextCompact = Boolean(isCompact);
      if (nextCompact === compactMode) return;
      compactMode = nextCompact;
      if (!compactMode) {
        collapsed = false;
        userToggledCollapsed = false;
      } else if (!userToggledCollapsed) {
        restoreFocusOnCollapse();
        collapsed = true;
      }
      render();
    },

    setCollapsed(nextCollapsed) {
      return setCollapsedState(nextCollapsed, { fromUser: true });
    },

    toggleCollapsed() {
      return setCollapsedState(!collapsed, { fromUser: true });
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

    isCollapsed() {
      return Boolean(collapsed);
    },

    isCompact() {
      return Boolean(compactMode);
    },

    getCompletedSteps() {
      return [...completed];
    },

    destroy() {
      autoDismiss.destroy();
    },
  };
}
