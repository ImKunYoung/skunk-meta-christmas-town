export const CHAT_CHANNEL_TABS = Object.freeze(['all', 'room', 'nearby', 'dm']);
export const CHAT_BUFFER_CHANNELS = Object.freeze(['room', 'nearby', 'dm']);
export const CHAT_CHANNEL_BUFFER_LIMIT = 80;

const VALID_TABS = new Set(CHAT_CHANNEL_TABS);

export function resolveMessageChannel({ dm = false, scope = 'room' } = {}) {
  if (dm) return 'dm';
  if (scope === 'nearby') return 'nearby';
  return 'room';
}

export function isValidChatTab(tab) {
  return typeof tab === 'string' && VALID_TABS.has(tab);
}

export function createChatChannelStore({ limit = CHAT_CHANNEL_BUFFER_LIMIT } = {}) {
  const maxItems = Number.isInteger(limit) && limit > 0 ? limit : CHAT_CHANNEL_BUFFER_LIMIT;
  const buffers = {
    room: [],
    nearby: [],
    dm: [],
  };
  const unread = {
    room: 0,
    nearby: 0,
    dm: 0,
  };
  let activeTab = 'all';
  let seq = 0;

  function getTotalUnread() {
    return unread.room + unread.nearby + unread.dm;
  }

  function isChannelVisible(channel, tab = activeTab) {
    return tab === 'all' || tab === channel;
  }

  function appendToBuffer(entry) {
    const channel = resolveMessageChannel(entry);
    const timestamp = Number.isFinite(entry.timestamp)
      ? entry.timestamp
      : Number.isFinite(entry.ts)
        ? entry.ts
        : Date.now();
    const stored = {
      ...entry,
      timestamp,
      dm: channel === 'dm',
      scope: channel === 'nearby' ? 'nearby' : 'room',
      channel,
      _seq: ++seq,
    };
    const bucket = buffers[channel];
    bucket.push(stored);
    let evicted = false;
    while (bucket.length > maxItems) {
      bucket.shift();
      evicted = true;
    }
    return { channel, entry: stored, evicted };
  }

  function addMessage(entry, { isRemoteLive = false, chatOpen = true } = {}) {
    const { channel, entry: stored, evicted } = appendToBuffer(entry);
    const isVisibleInActiveTab = isChannelVisible(channel);
    let unreadIncremented = false;
    if (isRemoteLive && (!chatOpen || !isVisibleInActiveTab)) {
      unread[channel] += 1;
      unreadIncremented = true;
    }
    return {
      channel,
      entry: stored,
      evicted,
      isVisibleInActiveTab,
      unreadIncremented,
      totalUnread: getTotalUnread(),
    };
  }

  function addHistoryBatch(entries) {
    if (!Array.isArray(entries) || entries.length === 0) {
      return { addedCount: 0, addedToActiveView: false };
    }
    let addedCount = 0;
    let addedToActiveView = false;
    for (const entry of entries) {
      const { channel } = appendToBuffer(entry);
      addedCount += 1;
      if (isChannelVisible(channel)) {
        addedToActiveView = true;
      }
    }
    return { addedCount, addedToActiveView };
  }

  function getMessages(tab = activeTab) {
    if (tab === 'all') {
      const merged = [...buffers.room, ...buffers.nearby, ...buffers.dm];
      merged.sort((a, b) => a.timestamp - b.timestamp || a._seq - b._seq);
      return merged;
    }
    if (tab in buffers) {
      return buffers[tab].slice();
    }
    return [];
  }

  function clearUnreadForTab(tab = activeTab) {
    if (tab === 'all') {
      unread.room = 0;
      unread.nearby = 0;
      unread.dm = 0;
    } else if (tab in unread) {
      unread[tab] = 0;
    }
    return getTotalUnread();
  }

  function clearAllUnread() {
    unread.room = 0;
    unread.nearby = 0;
    unread.dm = 0;
    return 0;
  }

  function setActiveTab(nextTab, { chatOpen = true } = {}) {
    if (!isValidChatTab(nextTab)) {
      return { changed: false, activeTab, totalUnread: getTotalUnread() };
    }
    const changed = activeTab !== nextTab;
    activeTab = nextTab;
    if (chatOpen) {
      clearUnreadForTab(activeTab);
    }
    return { changed, activeTab, totalUnread: getTotalUnread() };
  }

  function getUnreadCounts() {
    return {
      room: unread.room,
      nearby: unread.nearby,
      dm: unread.dm,
    };
  }

  function getBufferCounts() {
    return {
      room: buffers.room.length,
      nearby: buffers.nearby.length,
      dm: buffers.dm.length,
    };
  }

  function reset() {
    buffers.room.length = 0;
    buffers.nearby.length = 0;
    buffers.dm.length = 0;
    unread.room = 0;
    unread.nearby = 0;
    unread.dm = 0;
    activeTab = 'all';
    seq = 0;
  }

  return {
    addMessage,
    addHistoryBatch,
    getMessages,
    getActiveTab() {
      return activeTab;
    },
    setActiveTab,
    clearUnreadForTab,
    clearAllUnread,
    getUnreadCounts,
    getTotalUnread,
    getBufferCounts,
    reset,
  };
}

export function formatUnreadBadgeCount(count) {
  const n = Number(count);
  if (!Number.isFinite(n) || n <= 0) return '0';
  return n > 9 ? '9+' : String(Math.floor(n));
}

export function createChatTabsController({ tabs = [], initialTab = 'all', onSelect = null } = {}) {
  const entries = tabs.filter((entry) => entry?.id && entry?.button);
  const cleanupFns = [];
  let activeId = entries.find((entry) => entry.id === initialTab)?.id ?? entries[0]?.id ?? 'all';

  function applyState(nextId, { focus = false, notify = true, viaKeyboard = false } = {}) {
    if (!entries.some((entry) => entry.id === nextId)) return activeId;
    const previousTab = activeId;
    activeId = nextId;
    for (const entry of entries) {
      const selected = entry.id === activeId;
      entry.button.classList?.toggle('is-active', selected);
      entry.button.setAttribute('aria-selected', String(selected));
      entry.button.tabIndex = selected ? 0 : -1;
      if (selected && focus) {
        entry.button.focus?.({ preventScroll: true });
      }
    }
    if (notify) {
      onSelect?.(activeId, { previousTab, viaKeyboard });
    }
    return activeId;
  }

  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    const onClick = (event) => {
      applyState(entry.id, { focus: false, notify: true, viaKeyboard: event?.detail === 0 });
    };
    const onKeyDown = (event) => {
      if (entries.length === 0) return;
      let targetIndex = -1;
      if (event.key === 'ArrowRight') {
        targetIndex = (index + 1) % entries.length;
      } else if (event.key === 'ArrowLeft') {
        targetIndex = (index - 1 + entries.length) % entries.length;
      } else if (event.key === 'Home') {
        targetIndex = 0;
      } else if (event.key === 'End') {
        targetIndex = entries.length - 1;
      } else {
        return;
      }
      event.preventDefault?.();
      event.stopPropagation?.();
      applyState(entries[targetIndex].id, { focus: true, notify: true, viaKeyboard: true });
    };
    entry.button.addEventListener?.('click', onClick);
    entry.button.addEventListener?.('keydown', onKeyDown);
    cleanupFns.push(() => {
      entry.button.removeEventListener?.('click', onClick);
      entry.button.removeEventListener?.('keydown', onKeyDown);
    });
  }

  applyState(activeId, { focus: false, notify: false });

  function syncBadges(unreadCounts = {}, { getTabLabel = null, formatUnreadAria = null } = {}) {
    for (const entry of entries) {
      const isSelected = entry.id === activeId;
      const rawCount = entry.id === 'all' ? 0 : Number(unreadCounts[entry.id] ?? 0);
      const count = !isSelected && Number.isFinite(rawCount) && rawCount > 0 ? rawCount : 0;
      if (entry.badge) {
        if (count > 0) {
          entry.badge.textContent = formatUnreadBadgeCount(count);
          entry.badge.hidden = false;
        } else {
          entry.badge.textContent = '0';
          entry.badge.hidden = true;
        }
      }
      if (getTabLabel) {
        const label = getTabLabel(entry.id);
        if (count > 0 && formatUnreadAria) {
          entry.button.setAttribute('aria-label', formatUnreadAria(label, count));
        } else {
          entry.button.removeAttribute?.('aria-label');
        }
      }
    }
  }

  return {
    getActiveTab() {
      return activeId;
    },
    setActiveTab(id, options) {
      return applyState(id, options);
    },
    syncBadges,
    destroy() {
      for (const fn of cleanupFns.splice(0)) fn();
    },
  };
}
