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
} = {}) {
  let timer = null;
  let statePayload = null;
  let currentState = null;

  function clearTimer() {
    if (timer !== null) {
      unschedule(timer);
      timer = null;
    }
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
    clearTimer();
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
    } = {},
  ) {
    if (state === 'degraded' && !bannerEl?.hidden && BLOCKING_STATES.has(currentState)) {
      return false;
    }
    clearTimer();
    statePayload = payload;
    currentState = state;
    if (bannerEl) {
      bannerEl.dataset.state = state;
      bannerEl.hidden = false;
    }
    updateMessage(message);

    if (!showActions) {
      guardFocus(actionsEl ?? bannerEl);
    }
    if (actionsEl) {
      actionsEl.hidden = !showActions;
    }
    setAriaDisabled(retryButtonEl, retryDisabled);

    if (announcer && message) {
      if (state === 'offline' || state === 'error') {
        announcer.announceAssertive(message);
      } else {
        announcer.announcePolite(message);
      }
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
    destroy: clearTimer,
  };
}
