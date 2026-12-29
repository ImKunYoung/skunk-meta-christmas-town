export function isAriaDisabled(buttonEl) {
  return buttonEl?.getAttribute('aria-disabled') === 'true';
}

export function formatCooldownClock(totalSeconds) {
  const clamped = Math.max(0, Math.ceil(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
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

const BLOCKING_STATES = new Set(['reconnecting', 'offline', 'error', 'kicked']);

export function createConnectionBannerController({
  bannerEl,
  messageEl,
  actionsEl,
  retryButtonEl,
  mainPlazaButtonEl = null,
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

  function updateRetryLabel(text) {
    if (retryButtonEl && typeof text === 'string') {
      retryButtonEl.textContent = text;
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
      if (bannerEl.style) bannerEl.style.borderColor = '';
    }
    updateMessage('');
    if (actionsEl) {
      actionsEl.hidden = false;
    }
    if (mainPlazaButtonEl) {
      mainPlazaButtonEl.hidden = true;
      setAriaDisabled(mainPlazaButtonEl, false);
    }
    retryButtonEl?.classList?.remove?.('button-quiet', 'connection-return');
    if (retryButtonEl?.style) {
      retryButtonEl.style.color = '';
      retryButtonEl.style.cursor = '';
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
      showMainPlaza = state === 'kicked',
      retryDisabled = false,
      retryLabel = null,
      formatRetryLabel = null,
      enableRetryOnCountdownEnd = false,
      onCountdownEnd = null,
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
      if (bannerEl.style) bannerEl.style.borderColor = state === 'kicked' ? '#e66559cc' : '';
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
    if (mainPlazaButtonEl) {
      const mainPlazaVisible = Boolean(showActions && showMainPlaza);
      if (!mainPlazaVisible) {
        guardFocus(mainPlazaButtonEl);
      }
      mainPlazaButtonEl.hidden = !mainPlazaVisible;
      setAriaDisabled(mainPlazaButtonEl, false);
    }
    if (typeof retryLabel === 'string') {
      updateRetryLabel(retryLabel);
    } else if (typeof formatRetryLabel === 'function') {
      const initialRetryLabel = formatRetryLabel(initialSeconds);
      if (typeof initialRetryLabel === 'string') {
        updateRetryLabel(initialRetryLabel);
      }
    }
    const muteKickedRetry = Boolean(state === 'kicked' && retryDisabled);
    retryButtonEl?.classList?.toggle?.('button-quiet', muteKickedRetry);
    retryButtonEl?.classList?.toggle?.('connection-return', muteKickedRetry);
    if (retryButtonEl?.style) {
      retryButtonEl.style.color = muteKickedRetry ? 'var(--cream)' : '';
      retryButtonEl.style.cursor = muteKickedRetry ? 'not-allowed' : '';
    }
    setAriaDisabled(retryButtonEl, retryDisabled);

    if (announcer && resolvedMessage) {
      if (state === 'offline' || state === 'error' || state === 'kicked') {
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
        if (typeof formatRetryLabel === 'function') {
          const nextRetryLabel = formatRetryLabel(remaining);
          if (typeof nextRetryLabel === 'string') {
            updateRetryLabel(nextRetryLabel);
          }
        }
        if (remaining <= 0) {
          clearCountdown();
          if (enableRetryOnCountdownEnd) {
            retryButtonEl?.classList?.remove?.('button-quiet', 'connection-return');
            if (retryButtonEl?.style) {
              retryButtonEl.style.color = '';
              retryButtonEl.style.cursor = '';
            }
            setAriaDisabled(retryButtonEl, false);
          }
          onCountdownEnd?.();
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
    updateRetryLabel,
    setMainPlazaDisabled: (disabled) => setAriaDisabled(mainPlazaButtonEl, disabled),
    getState: () => currentState,
    getPayload: () => statePayload,
    isHidden: () => Boolean(bannerEl?.hidden),
    destroy: clearTimers,
  };
}
