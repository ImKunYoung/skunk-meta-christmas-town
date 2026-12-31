import { setElementHidden } from './focus.js';

export const MAX_OFFLINE_CHAT_OUTBOX = 5;
export const OFFLINE_CHAT_FLUSH_INTERVAL_MS = 450;
const RECENT_FLUSH_RECOVERY_MS = 2_000;

function trimPreviewText(text, maxLen = 64) {
  const normalized = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (normalized.length <= maxLen) return normalized;
  return `${normalized.slice(0, maxLen - 1)}…`;
}

/**
 * Manages the offline chat outbox queue, persistent outbox bar rendering,
 * room-overflow gating on reconnect, DM recipient pruning, and atomic
 * retry-safe flushing.
 */
export function createOfflineChatOutboxController({
  outboxEl = null,
  chatInput = null,
  getSocket = () => null,
  isSocketOpen = () => {
    const ws = getSocket();
    return Boolean(ws && ws.readyState === 1);
  },
  sendPayload = (payload) => {
    const ws = getSocket();
    if (ws?.readyState !== 1) {
      throw new Error('Socket is not open');
    }
    ws.send(JSON.stringify(payload));
  },
  getOthers = () => new Map(),
  getBlockedPeers = () => new Set(),
  getActiveRoomId = () => '',
  formatRoomName = (roomId) => roomId,
  getLastMessageTime = () => 0,
  setLastMessageTime = () => {},
  now = () => performance.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  t = (key) => key,
  showChatStatus = () => {},
  announcer = null,
  onSent = () => {},
  maxOutbox = MAX_OFFLINE_CHAT_OUTBOX,
  flushIntervalMs = OFFLINE_CHAT_FLUSH_INTERVAL_MS,
  recentFlushWindowMs = RECENT_FLUSH_RECOVERY_MS,
  doc = typeof document !== 'undefined' ? document : null,
} = {}) {
  const entries = [];
  let flushTimer = null;
  let pausedForRoomChange = false;
  let pausedToRoomId = null;
  let lastFlushed = null;

  let domInitialized = false;
  let summaryEl = null;
  let previewEl = null;
  let sendBtn = null;
  let clearBtn = null;

  function ensureDom() {
    if (domInitialized || !outboxEl || !doc) return;
    domInitialized = true;

    const infoEl = doc.createElement('div');
    infoEl.className = 'chat-outbox-info';

    summaryEl = doc.createElement('span');
    summaryEl.id = 'chat-outbox-count';
    summaryEl.className = 'chat-outbox-count';

    previewEl = doc.createElement('span');
    previewEl.id = 'chat-outbox-preview';
    previewEl.className = 'chat-outbox-preview';

    infoEl.append(summaryEl, previewEl);

    const actionsEl = doc.createElement('div');
    actionsEl.className = 'chat-outbox-actions';

    sendBtn = doc.createElement('button');
    sendBtn.type = 'button';
    sendBtn.id = 'chat-outbox-send';
    sendBtn.className = 'chat-outbox-btn chat-outbox-send target-min';
    sendBtn.hidden = true;
    sendBtn.addEventListener('click', () => {
      sendAnyway();
    });

    clearBtn = doc.createElement('button');
    clearBtn.type = 'button';
    clearBtn.id = 'chat-outbox-clear';
    clearBtn.className = 'chat-outbox-btn chat-outbox-clear target-min';
    clearBtn.addEventListener('click', () => {
      clear({ announce: true });
    });

    actionsEl.append(sendBtn, clearBtn);
    outboxEl.append(infoEl, actionsEl);
  }

  function stopFlush() {
    if (flushTimer !== null) {
      clearTimer(flushTimer);
      flushTimer = null;
    }
  }

  function clearLastFlushed() {
    lastFlushed = null;
  }

  function formatEntryPreview(entry) {
    if (!entry) return '';
    const text = trimPreviewText(entry.payload?.text ?? '');
    if (entry.to || (Array.isArray(entry.toIds) && entry.toIds.length > 0)) {
      const name = entry.targetLabel || entry.to || entry.toIds?.join(', ') || '';
      return t('chat.outboxPreviewDm', { name, text });
    }
    return text;
  }

  function render() {
    if (!outboxEl) return;
    if (entries.length === 0) {
      setElementHidden(outboxEl, true, {
        doc,
        candidates: [chatInput],
      });
      delete outboxEl.dataset.state;
      return;
    }
    ensureDom();
    outboxEl.hidden = false;
    outboxEl.dataset.state = pausedForRoomChange ? 'paused' : 'queued';
    const regionLabel = t('chat.outboxAria');
    outboxEl.setAttribute('aria-label', regionLabel);

    const nextEntry = entries[0];
    if (summaryEl) {
      if (pausedForRoomChange) {
        const roomName = formatRoomName(pausedToRoomId || getActiveRoomId());
        summaryEl.textContent = t('chat.outboxRoomChanged', {
          room: roomName,
          count: entries.length,
        });
      } else {
        summaryEl.textContent = t('chat.outboxQueuedCount', {
          count: entries.length,
          max: maxOutbox,
        });
      }
    }
    if (previewEl) {
      previewEl.textContent = formatEntryPreview(nextEntry);
    }
    if (sendBtn) {
      setElementHidden(sendBtn, !pausedForRoomChange, {
        doc,
        candidates: [clearBtn, chatInput],
      });
      if (pausedForRoomChange) {
        const roomName = formatRoomName(pausedToRoomId || getActiveRoomId());
        sendBtn.textContent = t('chat.outboxSendAnyway');
        sendBtn.setAttribute('aria-label', t('chat.outboxSendAnywayAria', { room: roomName }));
      }
    }
    if (clearBtn) {
      clearBtn.textContent = t('chat.outboxClear');
      clearBtn.setAttribute('aria-label', t('chat.outboxClearAria'));
    }
  }

  function announcePrunedDms(prunedEntries) {
    if (!prunedEntries.length) return;
    const notice =
      prunedEntries.length === 1
        ? t('chat.outboxDmPrunedSingular', {
            name: prunedEntries[0].targetLabel || prunedEntries[0].to,
          })
        : t('chat.outboxDmPrunedPlural', { count: prunedEntries.length });
    showChatStatus(notice);
    announcer?.announcePolite?.(notice, {
      dedupeKey: 'chat-outbox-dm-pruned',
      forceRepeat: true,
    });
  }

  function isDirectMessageTargetValid(
    entry,
    others = getOthers(),
    blockedPeers = getBlockedPeers(),
  ) {
    if (Array.isArray(entry?.toIds) && entry.toIds.length > 0) {
      return entry.toIds.some((id) => Boolean(others?.has?.(id) && !blockedPeers?.has?.(id)));
    }
    if (!entry?.to) return true;
    return Boolean(others?.has?.(entry.to) && !blockedPeers?.has?.(entry.to));
  }

  function pruneInvalidDirectMessages({
    others = getOthers(),
    blockedPeers = getBlockedPeers(),
    announce = true,
  } = {}) {
    if (entries.length === 0) return [];
    const pruned = [];
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const entry = entries[i];
      const isDmEntry = Boolean(entry.to || (Array.isArray(entry.toIds) && entry.toIds.length > 0));
      if (isDmEntry && !isDirectMessageTargetValid(entry, others, blockedPeers)) {
        pruned.unshift(entry);
        entries.splice(i, 1);
      }
    }
    if (pruned.length > 0) {
      if (entries.length === 0) {
        stopFlush();
        pausedForRoomChange = false;
        pausedToRoomId = null;
      }
      render();
      if (announce) announcePrunedDms(pruned);
    }
    return pruned;
  }

  function enqueue({ roomId = null, to = null, toIds = null, targetLabel = '', payload }) {
    if (entries.length >= maxOutbox) {
      return { queued: false, count: entries.length, max: maxOutbox };
    }
    const normalizedToIds = Array.isArray(toIds)
      ? toIds.filter((id) => typeof id === 'string' && id.trim().length > 0)
      : null;
    entries.push({
      roomId: typeof roomId === 'string' && roomId ? roomId : null,
      to: typeof to === 'string' && to ? to : null,
      ...(normalizedToIds && normalizedToIds.length > 0 ? { toIds: normalizedToIds } : {}),
      targetLabel: typeof targetLabel === 'string' ? targetLabel : '',
      payload,
    });
    render();
    return { queued: true, count: entries.length, max: maxOutbox };
  }

  function clear({ announce = false } = {}) {
    const hadEntries = entries.length > 0;
    stopFlush();
    entries.length = 0;
    pausedForRoomChange = false;
    pausedToRoomId = null;
    lastFlushed = null;
    render();
    if (announce && hadEntries) {
      const notice = t('chat.outboxCleared');
      showChatStatus(notice);
      announcer?.announcePolite?.(notice, {
        dedupeKey: 'chat-outbox-cleared',
        forceRepeat: true,
      });
    }
  }

  function scheduleFlush(delayMs) {
    stopFlush();
    flushTimer = setTimer(() => {
      flushTimer = null;
      flush();
    }, delayMs);
  }

  function flush() {
    stopFlush();
    if (entries.length === 0 || pausedForRoomChange || !isSocketOpen()) return false;

    const others = getOthers();
    const blockedPeers = getBlockedPeers();
    const prunedBeforeSend = [];
    while (entries.length > 0 && !isDirectMessageTargetValid(entries[0], others, blockedPeers)) {
      prunedBeforeSend.push(entries.shift());
    }
    if (prunedBeforeSend.length > 0) {
      render();
      announcePrunedDms(prunedBeforeSend);
      if (entries.length === 0) return false;
    }

    const currentNow = now();
    const waitMs = Math.max(0, flushIntervalMs - (currentNow - getLastMessageTime()));
    if (waitMs > 0) {
      scheduleFlush(waitMs);
      return false;
    }

    const entry = entries[0];
    try {
      sendPayload(entry.payload);
    } catch {
      render();
      return false;
    }

    entries.shift();
    setLastMessageTime(currentNow);
    lastFlushed = { entry, sentAt: currentNow };
    onSent(entry);
    render();

    if (entries.length > 0) {
      scheduleFlush(flushIntervalMs);
    }
    return true;
  }

  function handleReconnect({
    previousRoomId = null,
    assignedRoomId = null,
    others = getOthers(),
    blockedPeers = getBlockedPeers(),
  } = {}) {
    stopFlush();
    if (entries.length === 0) {
      pausedForRoomChange = false;
      pausedToRoomId = null;
      render();
      return { action: 'empty', prunedCount: 0 };
    }

    const pruned = pruneInvalidDirectMessages({ others, blockedPeers, announce: true });
    if (entries.length === 0) {
      return { action: 'pruned-all', prunedCount: pruned.length };
    }

    const hasMismatchedRoom = entries.some((entry) =>
      Boolean(entry.roomId && assignedRoomId && entry.roomId !== assignedRoomId),
    );
    const roomChanged = Boolean(
      previousRoomId && assignedRoomId && previousRoomId !== assignedRoomId,
    );

    if (roomChanged || hasMismatchedRoom) {
      pausedForRoomChange = true;
      pausedToRoomId = assignedRoomId;
      render();
      const roomName = formatRoomName(assignedRoomId || getActiveRoomId());
      const announceText = t('chat.outboxRoomChangedAnnounce', {
        room: roomName,
        count: entries.length,
      });
      announcer?.announcePolite?.(announceText, {
        dedupeKey: 'chat-outbox-room-changed',
        forceRepeat: true,
      });
      return { action: 'paused-room-change', prunedCount: pruned.length };
    }

    pausedForRoomChange = false;
    pausedToRoomId = null;
    render();
    flush();
    return { action: 'flushing', prunedCount: pruned.length };
  }

  function sendAnyway() {
    if (entries.length === 0) return false;
    const currentRoomId = getActiveRoomId() || pausedToRoomId;
    for (const entry of entries) {
      entry.roomId = currentRoomId || null;
    }
    pausedForRoomChange = false;
    pausedToRoomId = null;
    render();
    if (isSocketOpen()) {
      return flush();
    }
    return false;
  }

  function restoreTextToInputIfEmpty(text) {
    if (!chatInput || typeof text !== 'string' || !text) return false;
    if (String(chatInput.value ?? '').trim() !== '') return false;
    chatInput.value = text;
    return true;
  }

  function handleServerChatError({ type = 'chat_error', code = null } = {}) {
    if (!lastFlushed) return false;
    const currentNow = now();
    if (currentNow - lastFlushed.sentAt > recentFlushWindowMs) {
      lastFlushed = null;
      return false;
    }
    const { entry } = lastFlushed;
    lastFlushed = null;

    if (type === 'chat_rate_limited') {
      if (entries.length < maxOutbox) {
        entries.unshift(entry);
        render();
        if (isSocketOpen() && !pausedForRoomChange) {
          scheduleFlush(flushIntervalMs * 2);
        }
        return true;
      }
      return restoreTextToInputIfEmpty(entry.payload?.text);
    }

    if (code === 'edit_window_expired') {
      return false;
    }

    if (
      code === 'recipient_offline' ||
      code === 'recipient_unavailable' ||
      code === 'reply_invalid' ||
      code === 'chat_paused'
    ) {
      return restoreTextToInputIfEmpty(entry.payload?.text);
    }

    if (!entry._retried && entries.length < maxOutbox) {
      entry._retried = true;
      entries.unshift(entry);
      render();
      const notice = t('chat.outboxRetryQueued', {
        count: entries.length,
        max: maxOutbox,
      });
      announcer?.announcePolite?.(notice, {
        dedupeKey: 'chat-outbox-retry-queued',
        forceRepeat: true,
      });
      return true;
    }

    return restoreTextToInputIfEmpty(entry.payload?.text);
  }

  return {
    get entries() {
      return entries;
    },
    get length() {
      return entries.length;
    },
    get isPausedForRoomChange() {
      return pausedForRoomChange;
    },
    enqueue,
    clear,
    stopFlush,
    flush,
    handleReconnect,
    pruneInvalidDirectMessages,
    handleServerChatError,
    clearLastFlushed,
    render,
  };
}
