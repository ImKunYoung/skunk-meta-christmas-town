export function isAriaDisabled(buttonEl) {
  return buttonEl?.getAttribute('aria-disabled') === 'true';
}

function setAriaDisabled(buttonEl, disabled) {
  if (!buttonEl) return;
  if (disabled) {
    buttonEl.setAttribute('aria-disabled', 'true');
  } else {
    buttonEl.removeAttribute('aria-disabled');
  }
  if ('disabled' in buttonEl) {
    buttonEl.disabled = false;
  }
}

const BLOCKING_STATES = new Set(['reconnecting', 'offline', 'error']);

export function createConnectionBannerController({
  bannerEl,
  messageEl,
  actionsEl,
  retryButtonEl,
  doc = typeof document !== 'undefined' ? document : null,
  focusFallback = () => {},
  announcer = null,
  schedule = (fn, ms) => setTimeout(fn, ms),
  unschedule = (id) => clearTimeout(id),
  scheduleInterval = (fn, ms) => setInterval(fn, ms),
  unscheduleInterval = (id) => clearInterval(id),
} = {}) {
  let timer = null;
  let countdownTimer = null;
  let statePayload = null;
  let currentState = null;

  function clearTimer() {
    if (timer !== null) {
      unschedule(timer);
      timer = null;
    }
  }

  function clearCountdown() {
    if (countdownTimer !== null) {
      unscheduleInterval(countdownTimer);
      countdownTimer = null;
    }
  }

  function clearTimers() {
    clearTimer();
    clearCountdown();
  }

  function guardFocus(containerEl) {
    const active = doc?.activeElement ?? null;
    if (active && containerEl?.contains?.(active)) {
      focusFallback();
      return true;
    }
    return false;
  }

  function updateMessage(text) {
    if (messageEl) {
      messageEl.textContent = text;
    }
  }

  function hide() {
    clearTimers();
    guardFocus(bannerEl);
    statePayload = null;
    currentState = null;
    if (bannerEl) {
      bannerEl.hidden = true;
      bannerEl.removeAttribute('data-state');
    }
    updateMessage('');
    if (actionsEl) {
      actionsEl.hidden = false;
    }
    setAriaDisabled(retryButtonEl, false);
  }

  function hideIfState(state) {
    if (currentState !== state) return false;
    hide();
    return true;
  }

  function show(
    state,
    message,
    {
      showActions = state !== 'degraded',
      retryDisabled = false,
      autoDismissMs = 0,
      payload = null,
      countdownSeconds = 0,
      formatCountdown = null,
    } = {},
  ) {
    if (state === 'degraded' && !bannerEl?.hidden && BLOCKING_STATES.has(currentState)) {
      return false;
    }
    clearTimers();
    statePayload = payload;
    currentState = state;
    if (bannerEl) {
      bannerEl.dataset.state = state;
      bannerEl.hidden = false;
    }
    const initialSeconds =
      typeof countdownSeconds === 'number' && Number.isFinite(countdownSeconds)
        ? Math.max(0, Math.ceil(countdownSeconds))
        : 0;
    const resolvedMessage =
      message ||
      (initialSeconds > 0 && typeof formatCountdown === 'function'
        ? formatCountdown(initialSeconds)
        : '');
    updateMessage(resolvedMessage);

    if (!showActions) {
      guardFocus(actionsEl ?? bannerEl);
    }
    if (actionsEl) {
      actionsEl.hidden = !showActions;
    }
    setAriaDisabled(retryButtonEl, retryDisabled);

    if (announcer && resolvedMessage) {
      if (state === 'offline' || state === 'error') {
        announcer.announceAssertive(resolvedMessage);
      } else {
        announcer.announcePolite(resolvedMessage);
      }
    }

    if (initialSeconds > 0 && typeof formatCountdown === 'function') {
      let remaining = initialSeconds;
      countdownTimer = scheduleInterval(() => {
        remaining = Math.max(0, remaining - 1);
        const nextMessage = formatCountdown(remaining);
        if (typeof nextMessage === 'string') {
          updateMessage(nextMessage);
        }
        if (remaining <= 0) {
          clearCountdown();
        }
      }, 1_000);
    }

    if (autoDismissMs > 0) {
      timer = schedule(() => {
        timer = null;
        hide();
      }, autoDismissMs);
    }
    return true;
  }

  return {
    show,
    hide,
    hideIfState,
    updateMessage,
    getState: () => currentState,
    getPayload: () => statePayload,
    isHidden: () => Boolean(bannerEl?.hidden),
    isRetryDisabled: () => isAriaDisabled(retryButtonEl),
    destroy: clearTimers,
  };
}
