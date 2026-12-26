import { normalizeReactionsMap } from '../shared/chat-reactions.js';
import { createTablistController } from './focus.js';

export const CHAT_CHANNEL_TABS = Object.freeze(['all', 'room', 'nearby', 'dm']);
export const CHAT_CHANNEL_BUFFER_LIMIT = 80;

const VALID_TABS = new Set(CHAT_CHANNEL_TABS);

export function resolveMessageChannel({ dm = false, scope = 'room' } = {}) {
  if (dm) return 'dm';
  if (scope === 'nearby') return 'nearby';
  return 'room';
}

function isValidChatTab(tab) {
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
  const entriesById = new Map();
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
    const messageId =
      typeof entry.messageId === 'string' && entry.messageId ? entry.messageId : undefined;
    const stored = {
      ...entry,
      ...(messageId ? { messageId } : {}),
      reactions: normalizeReactionsMap(entry.reactions),
      timestamp,
      dm: channel === 'dm',
      scope: channel === 'nearby' ? 'nearby' : 'room',
      channel,
      _seq: ++seq,
    };
    const bucket = buffers[channel];
    bucket.push(stored);
    if (messageId) {
      entriesById.set(messageId, stored);
    }
    let evicted = false;
    while (bucket.length > maxItems) {
      const removed = bucket.shift();
      if (removed?.messageId && entriesById.get(removed.messageId) === removed) {
        entriesById.delete(removed.messageId);
      }
      evicted = true;
    }
    return { channel, entry: stored, evicted };
  }

  function applyReaction(messageId, reactions) {
    const entry = typeof messageId === 'string' && messageId ? entriesById.get(messageId) : null;
    if (!entry) {
      return {
        updated: false,
        entry: null,
        channel: null,
        isVisibleInActiveTab: false,
      };
    }
    entry.reactions = normalizeReactionsMap(reactions);
    return {
      updated: true,
      entry,
      channel: entry.channel,
      isVisibleInActiveTab: isChannelVisible(entry.channel),
    };
  }

  function getMessageById(messageId) {
    if (typeof messageId !== 'string' || !messageId) return null;
    return entriesById.get(messageId) ?? null;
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
    entriesById.clear();
    activeTab = 'all';
    seq = 0;
  }

  return {
    addMessage,
    addHistoryBatch,
    applyReaction,
    getMessageById,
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

export function createChatTabsController({
  tabs = [],
  panel = null,
  initialTab = 'all',
  onSelect = null,
} = {}) {
  const entries = tabs.filter((entry) => entry?.id && entry?.button);
  function syncPanelLabel(activeId) {
    if (!panel) return;
    const activeEntry = entries.find((entry) => entry.id === activeId);
    if (activeEntry?.button?.id) {
      panel.setAttribute?.('aria-labelledby', activeEntry.button.id);
    }
  }
  const controller = createTablistController({
    tabs: entries,
    initialTab,
    fallbackTab: 'all',
    onSelect: (tab, meta) => {
      syncPanelLabel(tab);
      onSelect?.(tab, meta);
    },
    stopPropagation: true,
  });
  syncPanelLabel(controller.getActiveTab());

  function setActiveTab(id, options) {
    const next = controller.setActiveTab(id, options);
    syncPanelLabel(next);
    return next;
  }

  function syncBadges(unreadCounts = {}, { getTabLabel = null, formatUnreadAria = null } = {}) {
    const activeId = controller.getActiveTab();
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
    getActiveTab: controller.getActiveTab,
    setActiveTab,
    syncBadges,
    destroy: controller.destroy,
  };
}
