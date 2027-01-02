import {
  computeGroupDmKey,
  formatGroupDmLabel,
  MAX_GROUP_DM_RECIPIENTS,
} from '../shared/chat-dm.js';
import { syncToggleButton } from './audio-check-ui.js';
import { formatUnreadBadgeCount } from './chat-channels.js';
import { createDeferredLoader } from './deferred-loader.js';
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

export function createMutedBellSvg(doc = document, { className = '', slashClass = '' } = {}) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  if (className) svg.setAttribute('class', className);
  const useEl = doc.createElementNS(ns, 'use');
  useEl.setAttribute('href', '#icon-bell');
  const slashEl = doc.createElementNS(ns, 'path');
  if (slashClass) slashEl.setAttribute('class', slashClass);
  slashEl.setAttribute('d', 'M3 3l18 18');
  slashEl.setAttribute('fill', 'none');
  slashEl.setAttribute('stroke', 'currentColor');
  slashEl.setAttribute('stroke-width', '2');
  svg.append(useEl, slashEl);
  return svg;
}

export function createChatMuteUiController({
  doc = typeof document !== 'undefined' ? document : null,
  chatAlertToggle,
  chatTargetBar,
  chatTargetClear,
  chatChannels,
  overlayManager,
  announcer,
  t,
  getChatTabLabel,
  getChatAlertsEnabled,
  setChatAlertsEnabled,
  getChatTarget,
  persistMutes,
  onSyncUi,
  releaseHudFocus,
  loadPopover = () =>
    Promise.all([import('./chat-alert-popover.css'), import('./chat-alert-popover.js')]),
} = {}) {
  let popoverCtrl = null;
  let pendingOpen = false;
  let targetMuteBtn = null;

  const ensurePopover = createDeferredLoader(
    () =>
      loadPopover().then(([, { mountChatAlertPopover, createChatAlertPopoverController }]) => {
        if (!popoverCtrl) {
          const root = mountChatAlertPopover(chatAlertToggle?.closest?.('header'), doc);
          popoverCtrl = createChatAlertPopoverController({
            popover: root,
            t,
            getState: () => ({ enabled: getChatAlertsEnabled(), ...chatChannels.getMuteState() }),
            onToggleGlobal: (next) => setChatAlertsEnabled(next, { persist: true, announce: true }),
            onToggleChannel: (ch, next) =>
              setChannelMuted(ch, next, { persist: true, announce: true }),
            onClearMutedDms: () => clearMutedDmPartners({ announce: true }),
          });
          if (overlay) {
            if (typeof overlay.setElement === 'function') {
              overlay.setElement(root);
            } else {
              overlay.element = root;
            }
          }
          if (root?.id) chatAlertToggle?.setAttribute('aria-controls', root.id);
        }
        return popoverCtrl;
      }),
    {
      fallback: null,
      triggers: chatAlertToggle ? [chatAlertToggle] : [],
      logLabel: 'chat alert popover',
      onError() {
        pendingOpen = false;
        overlayManager?.syncExpandedState?.('chat-alert-popover', false);
      },
    },
  );

  const overlay = overlayManager?.register?.('chat-alert-popover', {
    element: null,
    trigger: chatAlertToggle,
    expandedTriggers: chatAlertToggle ? [chatAlertToggle] : [],
    isOpen: () => Boolean(pendingOpen || popoverCtrl?.isOpen?.()),
    open: () => {
      if (popoverCtrl) {
        popoverCtrl.open();
      } else {
        pendingOpen = true;
        void ensurePopover().then((ctrl) => {
          if (!pendingOpen) return;
          pendingOpen = false;
          if (!ctrl) {
            overlayManager?.syncExpandedState?.('chat-alert-popover', false);
            return;
          }
          ctrl.open();
          overlayManager?.syncExpandedState?.('chat-alert-popover', true);
        });
      }
      overlayManager?.syncExpandedState?.('chat-alert-popover', true);
    },
    close: () => {
      pendingOpen = false;
      popoverCtrl?.close?.();
      overlayManager?.syncExpandedState?.('chat-alert-popover', false);
    },
  });

  function setChannelMuted(channel, muted, { persist = true, announce = true } = {}) {
    const res = chatChannels.setChannelMuted(channel, muted);
    if (persist) persistMutes(chatChannels.getMuteState());
    syncAlertButton();
    onSyncUi?.();
    if (announce && res.changed) {
      announcer?.announcePolite?.(
        t(res.muted ? 'chat.channelMutedAnnounce' : 'chat.channelUnmutedAnnounce', {
          channel: getChatTabLabel(channel),
        }),
      );
    }
  }

  function setDmPartnerMuted(
    partnerId,
    muted,
    { name = '', persist = false, announce = true } = {},
  ) {
    const res = chatChannels.setDmPartnerMuted(partnerId, muted);
    if (persist) persistMutes(chatChannels.getMuteState());
    syncAlertButton();
    onSyncUi?.();
    if (announce && res.changed) {
      announcer?.announcePolite?.(
        t(res.muted ? 'chat.dmMutedAnnounce' : 'chat.dmUnmutedAnnounce', {
          name: name || partnerId,
        }),
      );
    }
  }

  function clearMutedDmPartners({ announce = true } = {}) {
    const res = chatChannels.clearMutedDmPartners();
    syncAlertButton();
    onSyncUi?.();
    if (announce && res.changed) {
      announcer?.announcePolite?.(t('chat.alertUnmuteAllDmsAnnounce'));
    }
    return res;
  }

  function syncAlertButton() {
    if (!chatAlertToggle) return;
    const enabled = Boolean(getChatAlertsEnabled());
    const state = !enabled ? 'off' : chatChannels.hasAnyMuted() ? 'partial' : 'on';
    const label =
      state === 'off'
        ? t('chat.alertOffTitle')
        : state === 'partial'
          ? t('chat.alertPartialTitle')
          : t('chat.alertOnTitle');
    chatAlertToggle.dataset.state = state;
    chatAlertToggle.setAttribute('aria-label', label);
    chatAlertToggle.title = label;
    popoverCtrl?.sync?.();
  }

  function syncTargetMuteButton(target) {
    if (!target || !chatTargetBar || !doc) return;
    if (!targetMuteBtn) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.id = 'chat-target-mute';
      btn.className = 'chat-alert-toggle chat-target-mute target-min';
      btn.append(createMutedBellSvg(doc, { slashClass: 'chat-alert-slash' }));
      btn.addEventListener('click', (event) => {
        const current = getChatTarget?.();
        if (!current) return;
        setDmPartnerMuted(current.id, !chatChannels.isDmPartnerMuted(current.id), {
          name: current.name,
        });
        releaseHudFocus?.(event);
      });
      if (chatTargetClear && chatTargetClear.parentNode === chatTargetBar) {
        chatTargetBar.insertBefore(btn, chatTargetClear);
      } else {
        chatTargetBar.append(btn);
      }
      targetMuteBtn = btn;
    }
    const isMuted = chatChannels.isDmPartnerMuted(target.id);
    syncToggleButton(targetMuteBtn, {
      pressed: isMuted,
      state: isMuted ? 'off' : 'on',
      ariaLabel: t(isMuted ? 'chat.dmUnmuteAria' : 'chat.dmMuteAria', { name: target.name }),
      title: t(isMuted ? 'chat.dmUnmuteTitle' : 'chat.dmMuteTitle'),
    });
  }

  return {
    syncAlertButton,
    syncTargetMuteButton,
    setChannelMuted,
    setDmPartnerMuted,
    clearMutedDmPartners,
    createMutedChipIcon: () => createMutedBellSvg(doc, { className: 'chat-dm-chip-muted-icon' }),
  };
}

export function getChatTargetRecipients(target) {
  if (!target) return [];
  if (Array.isArray(target.recipients) && target.recipients.length > 0) {
    return target.recipients;
  }
  if (target.id) {
    return [{ id: target.id, name: target.name ?? target.id, color: target.color ?? '' }];
  }
  return [];
}

export function buildChatTargetFromRecipients(
  players,
  { selfId = null, activeThreadKey = null } = {},
) {
  if (!Array.isArray(players) || players.length === 0) return null;
  const seen = new Set();
  const recipients = [];
  for (const p of players) {
    if (!p || typeof p.id !== 'string' || !p.id || (selfId && p.id === selfId)) continue;
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    recipients.push({
      id: p.id,
      name: p.name ?? p.id,
      color: p.color ?? '',
    });
    if (recipients.length >= MAX_GROUP_DM_RECIPIENTS) break;
  }
  if (recipients.length === 0) return null;
  if (recipients.length === 1 && !activeThreadKey) {
    const single = recipients[0];
    return {
      id: single.id,
      name: single.name,
      color: single.color,
      ids: [single.id],
      recipients,
      isGroup: false,
      threadKey: single.id,
    };
  }
  const ids = recipients.map((r) => r.id);
  const groupKey =
    activeThreadKey || computeGroupDmKey([selfId ?? 'self', ...ids]) || ids.join(',');
  return {
    id: groupKey,
    name: recipients.map((r) => r.name).join(', '),
    color: recipients[0].color,
    ids,
    recipients,
    isGroup: ids.length >= 2,
    threadKey: groupKey,
  };
}

export function renderChatDmThreadChips({
  chatDmThreads,
  chatChannels,
  self,
  others,
  chatMuteUi,
  t,
  doc = typeof document === 'undefined' ? null : document,
}) {
  if (!chatDmThreads || !doc) return;
  if (chatChannels.getActiveTab() !== 'dm') {
    chatDmThreads.hidden = true;
    chatDmThreads.replaceChildren();
    return;
  }
  const partners = chatChannels.getDmPartners(self?.id);
  if (partners.length === 0) {
    chatDmThreads.hidden = true;
    chatDmThreads.replaceChildren();
    return;
  }
  const activePartnerId = chatChannels.getActiveDmPartnerId();
  const frag = doc.createDocumentFragment();
  const ce = (tag) => doc.createElement(tag);
  const svgNs = 'http://www.w3.org/2000/svg';

  const allBtn = ce('button');
  allBtn.type = 'button';
  allBtn.className = 'chat-dm-chip';
  allBtn.dataset.dmPartner = '';
  allBtn.setAttribute('aria-pressed', String(activePartnerId === null));
  const allLabel = ce('span');
  allLabel.className = 'chat-dm-chip-label';
  allLabel.textContent = t('chat.dmThreadAll');
  allBtn.append(allLabel);
  frag.append(allBtn);

  for (const partner of partners) {
    let displayName = partner.name;
    if (partner.isGroup && Array.isArray(partner.participantIds)) {
      const liveNames = partner.participantIds.map(
        (pid, idx) => others.get(pid)?.name || partner.participantNames?.[idx] || pid,
      );
      displayName = formatGroupDmLabel(liveNames) || partner.name;
    } else {
      displayName = others.get(partner.id)?.name || partner.name;
    }
    const isSelected = activePartnerId === partner.id;
    const btn = ce('button');
    btn.type = 'button';
    btn.className = 'chat-dm-chip';
    btn.dataset.dmPartner = partner.id;
    if (partner.isGroup) {
      btn.dataset.dmGroup = 'true';
      const groupIcon =
        typeof doc.createElementNS === 'function' ? doc.createElementNS(svgNs, 'svg') : ce('svg');
      groupIcon.setAttribute('class', 'chat-dm-chip-group-icon');
      groupIcon.setAttribute('viewBox', '0 0 24 24');
      groupIcon.setAttribute('aria-hidden', 'true');
      const pathEl =
        typeof doc.createElementNS === 'function' ? doc.createElementNS(svgNs, 'path') : ce('path');
      pathEl.setAttribute(
        'd',
        'M16 19v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 17.5V19M10 10.5a3.25 3.25 0 1 0 0-6.5 3.25 3.25 0 0 0 0 6.5Zm10 8.5v-1.5a3.5 3.5 0 0 0-2.4-3.32M15.8 4.2a3.25 3.25 0 0 1 0 6.1',
      );
      pathEl.setAttribute('fill', 'none');
      pathEl.setAttribute('stroke', 'currentColor');
      pathEl.setAttribute('stroke-width', '1.6');
      pathEl.setAttribute('stroke-linecap', 'round');
      pathEl.setAttribute('stroke-linejoin', 'round');
      groupIcon.append(pathEl);
      btn.append(groupIcon);
    }
    btn.setAttribute('aria-pressed', String(isSelected));
    const label = ce('span');
    label.className = 'chat-dm-chip-label';
    label.textContent = displayName;
    btn.append(label);
    const hasDraft = !isSelected && Boolean(chatChannels.hasDraft?.(`dm:${partner.id}`));
    const hasUnread = partner.unreadCount > 0 && !isSelected;
    if (partner.muted) {
      btn.classList.add('is-muted');
      btn.append(chatMuteUi.createMutedChipIcon());
    }
    if (hasDraft) {
      btn.classList.add('has-draft');
      btn.dataset.hasDraft = 'true';
      const draftBadge = ce('span');
      draftBadge.className = 'chat-dm-chip-draft';
      draftBadge.setAttribute('aria-hidden', 'true');
      draftBadge.textContent = t('chat.draftBadge');
      btn.append(draftBadge);
    }
    if (hasUnread) {
      const badge = ce('span');
      badge.className = partner.muted ? 'chat-dm-chip-badge is-muted' : 'chat-dm-chip-badge';
      badge.setAttribute('aria-hidden', 'true');
      badge.textContent = formatUnreadBadgeCount(partner.unreadCount);
      btn.append(badge);
    }
    if (hasUnread && hasDraft) {
      btn.setAttribute(
        'aria-label',
        t(partner.muted ? 'chat.dmThreadMutedUnreadDraftAria' : 'chat.dmThreadUnreadDraftAria', {
          name: displayName,
          count: partner.unreadCount,
        }),
      );
    } else if (hasUnread) {
      btn.setAttribute(
        'aria-label',
        t(partner.muted ? 'chat.dmThreadMutedUnreadAria' : 'chat.dmThreadUnreadAria', {
          name: displayName,
          count: partner.unreadCount,
        }),
      );
    } else if (hasDraft) {
      btn.setAttribute(
        'aria-label',
        t(partner.muted ? 'chat.dmThreadMutedDraftAria' : 'chat.dmThreadDraftAria', {
          name: displayName,
        }),
      );
    } else if (partner.muted) {
      btn.setAttribute('aria-label', t('chat.dmThreadMutedAria', { name: displayName }));
    }
    frag.append(btn);
  }

  chatDmThreads.replaceChildren(frag);
  chatDmThreads.hidden = false;
}

export function buildChatSendPayload({ chatTarget, text, chatScope, replyToId }) {
  const isGroupTarget = Boolean(
    chatTarget?.isGroup && Array.isArray(chatTarget.ids) && chatTarget.ids.length >= 2,
  );
  const payload = chatTarget
    ? {
        type: 'chat',
        text,
        ...(isGroupTarget ? { toIds: [...chatTarget.ids] } : { to: chatTarget.id }),
        ...(replyToId ? { replyTo: replyToId } : {}),
      }
    : { type: 'chat', text, scope: chatScope, ...(replyToId ? { replyTo: replyToId } : {}) };
  return { payload, isGroupTarget };
}

export function formatPartialDeliveryNotice({ skipped, others, chatTarget, t }) {
  const recipients = getChatTargetRecipients(chatTarget);
  const names = skipped
    .map(
      (item) =>
        item?.name ||
        others.get(item?.id)?.name ||
        recipients.find((r) => r.id === item?.id)?.name ||
        t('chat.dmUnknownVisitor'),
    )
    .join(', ');
  return t('chat.dmPartialDelivery', { names });
}

export function resolveRemovedTargetRecipient({ chatTarget, peerId, fallbackName }) {
  if (!chatTarget) return null;
  const current = getChatTargetRecipients(chatTarget);
  const match = current.find((r) => r.id === peerId);
  if (!match) return null;
  return {
    name: fallbackName ?? match.name ?? peerId,
    isGroupRemaining: current.length > 1,
  };
}

export function resolveReconnectedTargetRecipients({ chatTarget, others, blockedPeers }) {
  if (!chatTarget) return null;
  const current = getChatTargetRecipients(chatTarget);
  const valid = current
    .filter((r) => others.has(r.id) && !blockedPeers.has(r.id))
    .map((r) => others.get(r.id));
  if (valid.length === 0) return { action: 'clear' };
  if (valid.length !== current.length) return { action: 'update', recipients: valid };
  return { action: 'keep' };
}

export function resolveDmPartnerSelection({
  normalizedId,
  threadInfo,
  selfId,
  others,
  blockedPeers,
  projectVisitorAvailability,
}) {
  let nextTarget = null;
  let unavailableReason = null;
  let unavailableName = '';
  if (threadInfo?.isGroup) {
    const availablePeers = [];
    for (let i = 0; i < (threadInfo.participantIds?.length ?? 0); i += 1) {
      const pid = threadInfo.participantIds[i];
      const peer = others.get(pid);
      if (!peer) {
        if (!unavailableReason) {
          unavailableReason = 'offline';
          unavailableName = threadInfo.participantNames?.[i] ?? pid;
        }
        continue;
      }
      const availability = projectVisitorAvailability(peer, { blockedPeers });
      if (availability.canMessage) availablePeers.push(peer);
      else if (!unavailableReason) {
        unavailableReason = availability.unavailableReason ?? 'unavailable';
        unavailableName = peer.name;
      }
    }
    if (availablePeers.length > 0) {
      nextTarget = buildChatTargetFromRecipients(availablePeers, {
        selfId,
        activeThreadKey: normalizedId,
      });
      unavailableReason = null;
    } else {
      unavailableReason ??= 'offline';
    }
  } else {
    const target = others.get(normalizedId);
    if (target) {
      const availability = projectVisitorAvailability(target, { blockedPeers });
      if (availability.canMessage) nextTarget = target;
      else {
        unavailableReason = availability.unavailableReason ?? 'unavailable';
        unavailableName = target.name;
      }
    } else {
      unavailableReason = 'offline';
    }
  }
  return { nextTarget, unavailableReason, unavailableName };
}

export function resolveDmReplySelection({
  entry,
  dmThread,
  selfId,
  others,
  blockedPeers,
  projectVisitorAvailability,
}) {
  if (dmThread?.isGroup) {
    const availablePeers = dmThread.participantIds
      .map((pid) => others.get(pid))
      .filter((p) => p && projectVisitorAvailability(p, { blockedPeers }).canMessage);
    if (availablePeers.length === 0) {
      return { unavailableReason: 'offline', unavailableName: entry.name ?? '' };
    }
    return {
      partnerId: dmThread.key,
      target: buildChatTargetFromRecipients(availablePeers, {
        selfId,
        activeThreadKey: dmThread.key,
      }),
    };
  }
  const partnerId = selfId && entry.id === selfId ? (entry.to ?? null) : (entry.id ?? null);
  const partner = partnerId ? others.get(partnerId) : null;
  if (!partner) {
    return { unavailableReason: 'offline', unavailableName: entry.name ?? '' };
  }
  const availability = projectVisitorAvailability(partner, { blockedPeers });
  if (!availability.canMessage) {
    return {
      unavailableReason: availability.unavailableReason ?? 'unavailable',
      unavailableName: partner.name,
    };
  }
  return { partnerId, target: partner };
}
