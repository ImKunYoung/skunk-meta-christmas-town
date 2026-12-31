import { setElementHidden } from './focus.js';

function trimOutboxFallbackPreview(text, maxLen = 64) {
  const normalized = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (normalized.length <= maxLen) return normalized;
  return `${normalized.slice(0, maxLen - 1)}…`;
}

/**
 * Manages the inline loading/error status placeholder inside a deferred <details> popover
 * (#hud-room-switcher or #audio-settings) until the real popover chunk mounts.
 */
export function createPopoverStatusController({
  detailsEl = null,
  statusEl = null,
  retryBtn = null,
  summaryEl = null,
  idPrefix = null,
  i18nPrefix = null,
  loadingKey = i18nPrefix ? `${i18nPrefix}.loadingPopover` : '',
  errorKey = i18nPrefix ? `${i18nPrefix}.errorLoadDetail` : '',
  retryAriaKey = i18nPrefix ? `${i18nPrefix}.retryLoadAria` : '',
  t = (key) => key,
  doc = typeof document !== 'undefined' ? document : null,
  onRetry = null,
  onClosedError = null,
} = {}) {
  const resolvedStatusEl =
    statusEl ?? (idPrefix ? doc?.getElementById?.(`${idPrefix}-status`) : null);
  const resolvedRetryBtn =
    retryBtn ?? (idPrefix ? doc?.getElementById?.(`${idPrefix}-retry`) : null);
  const textEl = resolvedStatusEl?.querySelector?.('.hud-popover-status-text') ?? null;
  let state = 'loading';
  let removed = false;

  function render() {
    if (removed || !resolvedStatusEl) return;
    resolvedStatusEl.dataset.state = state;
    if (textEl) {
      textEl.textContent = t(state === 'error' ? errorKey : loadingKey);
    }
    if (resolvedRetryBtn) {
      const showRetry = state === 'error';
      resolvedRetryBtn.textContent = t('hud.popoverRetry');
      resolvedRetryBtn.setAttribute('aria-label', t(retryAriaKey));
      setElementHidden(resolvedRetryBtn, !showRetry, {
        doc,
        candidates: [summaryEl],
      });
    }
  }

  if (resolvedRetryBtn) {
    resolvedRetryBtn.addEventListener('click', (event) => {
      event?.stopPropagation?.();
      if (removed) return;
      setLoading();
      onRetry?.();
    });
  }

  function setLoading() {
    if (removed) return;
    state = 'loading';
    render();
  }

  function setError() {
    if (removed) return;
    state = 'error';
    render();
  }

  function remove(focusFallback = null) {
    if (removed) return;
    removed = true;
    if (!resolvedStatusEl) return;
    const activeEl = doc?.activeElement ?? null;
    const hadFocus = Boolean(activeEl && resolvedStatusEl.contains?.(activeEl));
    resolvedStatusEl.remove?.();
    if (hadFocus) {
      const nextFocus =
        (typeof focusFallback === 'function' ? focusFallback() : focusFallback) ??
        detailsEl?.querySelector?.(
          'button:not([hidden]):not([disabled]), [role="tab"]:not([hidden]), input:not([hidden]):not([disabled]), summary',
        ) ??
        summaryEl;
      nextFocus?.focus?.({ preventScroll: true });
    }
  }

  function refreshLocale() {
    if (removed || !resolvedStatusEl) return;
    render();
  }

  function handleLoadError() {
    setError();
    if (!detailsEl?.open) {
      onClosedError?.();
    }
  }

  return {
    get state() {
      return state;
    },
    get isRemoved() {
      return removed;
    },
    setLoading,
    setError,
    handleLoadError,
    remove,
    refreshLocale,
  };
}

/**
 * Coordinates pre-load offline outbox buffering, idle warmup, zero-dependency inline
 * fallback bar rendering when the deferred outbox chunk fails to download, and
 * clean handoff to the full outbox controller when it loads.
 */
export function createOfflineOutboxBridge({
  outboxEl = null,
  chatInput = null,
  maxOutbox = 5,
  t = (key) => key,
  showChatStatus = () => {},
  announcer = null,
  canWarmup = () => true,
  ensureLoader = null,
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null,
  idleTimeoutMs = 1500,
  fallbackDelayMs = 350,
} = {}) {
  let controller = null;
  let pendingEnqueues = [];
  let pendingReconnect = null;
  let fallbackActive = false;
  let countEl = null;
  let previewEl = null;
  let clearBtn = null;
  let warmupHandle = null;
  let warmupIsIdle = false;

  function formatFallbackPreview(entry) {
    if (!entry) return '';
    const text = trimOutboxFallbackPreview(entry.payload?.text ?? '');
    if (entry.to) {
      const name = entry.targetLabel || entry.to;
      return t('chat.outboxPreviewDm', { name, text });
    }
    return text;
  }

  function clearFallback({ hide = true } = {}) {
    fallbackActive = false;
    countEl = null;
    previewEl = null;
    clearBtn = null;
    if (!outboxEl) return;
    if (outboxEl.dataset.fallback === 'true') {
      if (hide) {
        setElementHidden(outboxEl, true, {
          doc,
          candidates: [chatInput],
        });
        delete outboxEl.dataset.state;
      }
      outboxEl.replaceChildren?.();
      delete outboxEl.dataset.fallback;
    }
  }

  function renderFallback() {
    if (!outboxEl || controller) return;
    if (pendingEnqueues.length === 0) {
      clearFallback({ hide: true });
      return;
    }
    if (outboxEl.dataset.fallback !== 'true' && doc) {
      outboxEl.replaceChildren?.();
      outboxEl.dataset.fallback = 'true';

      const infoEl = doc.createElement('div');
      infoEl.className = 'outbox-fallback-info';

      countEl = doc.createElement('span');
      countEl.className = 'outbox-fallback-count';

      previewEl = doc.createElement('span');
      previewEl.className = 'outbox-fallback-preview';

      infoEl.append(countEl, previewEl);

      clearBtn = doc.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'outbox-fallback-clear target-min';
      clearBtn.addEventListener('click', () => {
        const hadEntries = pendingEnqueues.length > 0;
        pendingEnqueues = [];
        pendingReconnect = null;
        clearFallback({ hide: true });
        if (hadEntries) {
          const notice = t('chat.outboxCleared');
          showChatStatus(notice);
          announcer?.announcePolite?.(notice, {
            dedupeKey: 'chat-outbox-cleared',
            forceRepeat: true,
          });
        }
      });

      outboxEl.append(infoEl, clearBtn);
    }

    outboxEl.hidden = false;
    outboxEl.dataset.state = 'queued';
    outboxEl.setAttribute('aria-label', t('chat.outboxAria'));

    if (countEl) {
      countEl.textContent = t('chat.outboxQueuedCount', {
        count: pendingEnqueues.length,
        max: maxOutbox,
      });
    }
    if (previewEl) {
      previewEl.textContent = formatFallbackPreview(pendingEnqueues[0]);
    }
    if (clearBtn) {
      clearBtn.textContent = t('chat.outboxClear');
      clearBtn.setAttribute('aria-label', t('chat.outboxClearAria'));
    }
  }

  function cancelWarmup() {
    if (warmupHandle === null) return;
    if (warmupIsIdle && typeof win?.cancelIdleCallback === 'function') {
      win.cancelIdleCallback(warmupHandle);
    } else if (typeof win?.clearTimeout === 'function') {
      win.clearTimeout(warmupHandle);
    } else {
      clearTimeout(warmupHandle);
    }
    warmupHandle = null;
    warmupIsIdle = false;
  }

  function scheduleWarmup() {
    if (
      controller ||
      ensureLoader?.isLoaded?.() ||
      ensureLoader?.isPending?.() ||
      warmupHandle !== null
    ) {
      return false;
    }
    const run = () => {
      warmupHandle = null;
      warmupIsIdle = false;
      if (!canWarmup() || controller || ensureLoader?.isLoaded?.()) return;
      void ensureLoader?.({ silent: true });
    };
    if (typeof win?.requestIdleCallback === 'function') {
      warmupIsIdle = true;
      warmupHandle = win.requestIdleCallback(run, { timeout: idleTimeoutMs });
    } else {
      warmupIsIdle = false;
      const setTimer =
        typeof win?.setTimeout === 'function' ? win.setTimeout.bind(win) : setTimeout;
      warmupHandle = setTimer(run, fallbackDelayMs);
    }
    return true;
  }

  function onLoaded(loadedController) {
    cancelWarmup();
    clearFallback({ hide: pendingEnqueues.length === 0 });
    controller = loadedController;
    if (pendingEnqueues.length > 0) {
      const buffered = pendingEnqueues;
      pendingEnqueues = [];
      for (const entry of buffered) {
        controller.enqueue(entry);
      }
    }
    if (pendingReconnect) {
      const reconnectOpts = pendingReconnect;
      pendingReconnect = null;
      controller.handleReconnect(reconnectOpts);
    }
    return controller;
  }

  function onLoadError() {
    fallbackActive = true;
    renderFallback();
  }

  function enqueue(entry) {
    if (controller) {
      return controller.enqueue(entry);
    }
    if (pendingEnqueues.length >= maxOutbox) {
      return { queued: false, count: pendingEnqueues.length };
    }
    pendingEnqueues.push(entry);
    if (fallbackActive) {
      renderFallback();
    }
    void ensureLoader?.();
    return { queued: true, count: pendingEnqueues.length };
  }

  function handleReconnect(reconnectOpts) {
    if (controller) {
      controller.handleReconnect(reconnectOpts);
      return;
    }
    if (pendingEnqueues.length > 0) {
      pendingReconnect = reconnectOpts;
      void ensureLoader?.();
    }
  }

  function clear() {
    pendingEnqueues = [];
    pendingReconnect = null;
    clearFallback({ hide: true });
    controller?.clear?.();
  }

  function stopFlush() {
    controller?.stopFlush?.();
  }

  function refreshLocale() {
    if (controller) {
      controller.render();
    } else if (fallbackActive) {
      renderFallback();
    }
  }

  return {
    get controller() {
      return controller;
    },
    get pendingCount() {
      return pendingEnqueues.length;
    },
    get isFallbackActive() {
      return fallbackActive;
    },
    scheduleWarmup,
    cancelWarmup,
    onLoaded,
    onLoadError,
    enqueue,
    handleReconnect,
    clear,
    stopFlush,
    refreshLocale,
  };
}

export function createHudDeferredUi({
  hudRoomSwitcher = null,
  hudRoomSummary = null,
  audioSettings = null,
  audioSettingsSummary = null,
  chatOutboxBar = null,
  chatInput = null,
  maxOutbox = 5,
  t,
  doc = document,
  win = window,
  showChatStatus,
  announcer,
  canWarmup,
  openOverlay,
  showHudDeferredLoadError,
  onRetryRoom,
  onRetrySettings,
  getOutboxLoader,
}) {
  const roomEl = hudRoomSwitcher ?? doc.getElementById('hud-room-switcher');
  const roomSummary = hudRoomSummary ?? doc.getElementById('hud-room-trigger');
  const settingsEl = audioSettings ?? doc.getElementById('audio-settings');
  const settingsSummary = audioSettingsSummary ?? settingsEl?.querySelector('summary') ?? null;
  const outboxEl = chatOutboxBar ?? doc.getElementById('chat-outbox');
  const inputEl = chatInput ?? doc.getElementById('chat-input');
  const roomStatus = createPopoverStatusController({
    detailsEl: roomEl,
    idPrefix: 'hud-room-switcher',
    i18nPrefix: 'room',
    summaryEl: roomSummary,
    t,
    doc,
    onRetry: onRetryRoom,
    onClosedError: () =>
      showHudDeferredLoadError('room', () => openOverlay('room-switcher', { opener: roomSummary })),
  });
  const settingsStatus = createPopoverStatusController({
    detailsEl: settingsEl,
    idPrefix: 'audio-settings',
    i18nPrefix: 'settings',
    summaryEl: settingsSummary,
    t,
    doc,
    onRetry: onRetrySettings,
    onClosedError: () =>
      showHudDeferredLoadError('settings', () =>
        openOverlay('audio-settings', { opener: settingsSummary }),
      ),
  });
  const outboxLoader = (...args) => getOutboxLoader()(...args);
  outboxLoader.isLoaded = () => Boolean(getOutboxLoader()?.isLoaded?.());
  outboxLoader.isPending = () => Boolean(getOutboxLoader()?.isPending?.());
  const outbox = createOfflineOutboxBridge({
    outboxEl,
    chatInput: inputEl,
    maxOutbox,
    t,
    showChatStatus,
    announcer,
    canWarmup,
    ensureLoader: outboxLoader,
    doc,
    win,
  });
  return {
    roomStatus,
    settingsStatus,
    outbox,
    refreshLocale() {
      roomStatus.refreshLocale();
      settingsStatus.refreshLocale();
    },
  };
}
