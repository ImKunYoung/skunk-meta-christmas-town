export function isAriaDisabled(buttonEl) {
  return buttonEl?.getAttribute('aria-disabled') === 'true';
}

export function setAriaDisabled(buttonEl, disabled) {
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

  function show(
    state,
    message,
    { showActions = true, retryDisabled = false, autoDismissMs = 0, payload = null } = {},
  ) {
    clearTimer();
    statePayload = payload;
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
  }

  return {
    show,
    hide,
    updateMessage,
    getPayload: () => statePayload,
    isHidden: () => Boolean(bannerEl?.hidden),
    isRetryDisabled: () => isAriaDisabled(retryButtonEl),
    destroy: clearTimer,
  };
}
