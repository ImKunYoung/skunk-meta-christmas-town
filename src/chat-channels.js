import { computeGroupDmKey, formatGroupDmLabel, isGroupDmKey } from '../shared/chat-dm.js';
import {
  applyReactionDelta as applyReactionDeltaToMap,
  CHAT_PIN_LIMIT,
  CHAT_REACTION_RETENTION_LIMIT,
  CHAT_SNIPPET_MAX_LENGTH,
  normalizePinnedMessage,
  normalizeReactionsMap,
  normalizeReplyTo,
  truncateChatSnippet,
} from '../shared/chat-reactions.js';
import { createTablistController } from './focus.js';
import { matchesSearchFields, normalizeSearchQuery } from './search.js';

export const CHAT_CHANNEL_TABS = Object.freeze(['all', 'room', 'nearby', 'dm']);
export const CHAT_MUTE_CHANNELS = Object.freeze(['room', 'nearby', 'dm']);
export const CHAT_CHANNEL_BUFFER_LIMIT = CHAT_REACTION_RETENTION_LIMIT;

const VALID_TABS = new Set(CHAT_CHANNEL_TABS);
const VALID_MUTE_CHANNELS = new Set(CHAT_MUTE_CHANNELS);

export function parseSavedChatChannelMutes(raw) {
  const base = { room: false, nearby: false, dm: false };
  if (!raw) return base;
  let parsed = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return base;
    }
  }
  if (!parsed || typeof parsed !== 'object') return base;
  return {
    room: Boolean(parsed.room),
    nearby: Boolean(parsed.nearby),
    dm: Boolean(parsed.dm),
  };
}

export function serializeChatChannelMutes(state) {
  const normalized = parseSavedChatChannelMutes(state);
  return JSON.stringify(normalized);
}

export function normalizeClientLinkPreview(p) {
  if (!p || typeof p !== 'object' || typeof p.url !== 'string' || !/^https?:\/\//i.test(p.url)) {
    return null;
  }
  const domain = typeof p.domain === 'string' ? p.domain.trim() : '';
  const title = typeof p.title === 'string' ? p.title.trim() : '';
  if (!domain || !title) return null;
  const desc = typeof p.description === 'string' ? p.description.trim() : '';
  const site = typeof p.siteName === 'string' ? p.siteName.trim() : '';
  return {
    url: p.url,
    domain,
    title,
    ...(site ? { siteName: site } : {}),
    ...(desc ? { description: desc } : {}),
  };
}

export function resolveMessageChannel({ dm = false, scope = 'room' } = {}) {
  if (dm) return 'dm';
  if (scope === 'nearby') return 'nearby';
  return 'room';
}

export function resolveDmPartner(entry, selfId = null) {
  if (!entry || resolveMessageChannel(entry) !== 'dm') return null;
  const isOutgoing = Boolean(selfId && entry.id && entry.id === selfId);
  const id = isOutgoing
    ? typeof entry.to === 'string' && entry.to
      ? entry.to
      : null
    : typeof entry.id === 'string' && entry.id
      ? entry.id
      : null;
  if (!id) return null;
  const rawName = isOutgoing ? entry.toName : entry.name;
  const hasName = typeof rawName === 'string' && rawName.trim().length > 0;
  return {
    id,
    name: hasName ? rawName.trim() : id,
    hasName,
    color: !isOutgoing && typeof entry.color === 'string' ? entry.color : '',
  };
}

export function resolveDmThread(entry, selfId = null) {
  if (!entry || resolveMessageChannel(entry) !== 'dm') return null;
  const hasGroupKey = isGroupDmKey(entry.groupKey);
  const rawToIds = Array.isArray(entry.toIds) ? entry.toIds : null;
  const rawToNames = Array.isArray(entry.toNames) ? entry.toNames : null;
  const isGroup = hasGroupKey || Boolean(rawToIds && rawToIds.length >= 2);
  if (isGroup) {
    const participantIds = [];
    const participantNames = [];
    const seen = new Set();
    const addParticipant = (pid, pname) => {
      if (typeof pid !== 'string') return;
      const trimmedId = pid.trim();
      if (!trimmedId || (selfId && trimmedId === selfId) || seen.has(trimmedId)) return;
      seen.add(trimmedId);
      participantIds.push(trimmedId);
      const trimmedName = typeof pname === 'string' ? pname.trim() : '';
      participantNames.push(trimmedName || trimmedId);
    };
    if (typeof entry.id === 'string' && entry.id) {
      addParticipant(entry.id, entry.name);
    }
    if (rawToIds) {
      for (let i = 0; i < rawToIds.length; i += 1) {
        addParticipant(rawToIds[i], rawToNames?.[i]);
      }
    }
    const threadKey = hasGroupKey
      ? entry.groupKey
      : computeGroupDmKey([entry.id, ...(rawToIds ?? [])]);
    if (!threadKey) return null;
    const label = formatGroupDmLabel(participantNames) || threadKey;
    const fullNames = participantNames.join(', ') || label;
    return {
      key: threadKey,
      id: threadKey,
      isGroup: true,
      name: label,
      fullNames,
      hasName: participantNames.length > 0,
      color: '',
      participantIds,
      participantNames,
    };
  }
  const partner = resolveDmPartner(entry, selfId);
  if (!partner) return null;
  return {
    ...partner,
    key: partner.id,
    isGroup: false,
    fullNames: partner.name,
    participantIds: [partner.id],
    participantNames: [partner.name],
  };
}

function isValidChatTab(tab) {
  return typeof tab === 'string' && VALID_TABS.has(tab);
}

function reactionsMapsEqual(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (let i = 0; i < aKeys.length; i += 1) {
    const key = aKeys[i];
    if (key !== bKeys[i]) return false;
    const av = a[key];
    const bv = b[key];
    if (!av || !bv) return false;
    if (av.count !== bv.count || Boolean(av.selfReacted) !== Boolean(bv.selfReacted)) {
      return false;
    }
    const aPeers = av.peerIds;
    const bPeers = bv.peerIds;
    const aLen = Array.isArray(aPeers) ? aPeers.length : 0;
    const bLen = Array.isArray(bPeers) ? bPeers.length : 0;
    if (aLen !== bLen) return false;
    for (let j = 0; j < aLen; j += 1) {
      if (aPeers[j] !== bPeers[j]) return false;
    }
  }
  return true;
}

export function resolveChatDraftKey({ target = null, scope = 'room', blocked = false } = {}) {
  if (blocked) return null;
  if (target) {
    const threadKey = target.threadKey ?? target.id;
    return typeof threadKey === 'string' && threadKey ? `dm:${threadKey}` : null;
  }
  return scope === 'nearby' ? 'nearby' : 'room';
}

function normalizeDraftKey(key) {
  return typeof key === 'string' && key.trim() ? key.trim() : null;
}

function normalizeChatDraft(draft) {
  if (!draft || typeof draft !== 'object') return null;
  const text = typeof draft.text === 'string' ? draft.text : '';
  const replyTarget =
    draft.replyTarget && typeof draft.replyTarget === 'object' ? { ...draft.replyTarget } : null;
  const stagedAttachment =
    draft.stagedAttachment && typeof draft.stagedAttachment === 'object'
      ? draft.stagedAttachment
      : null;
  if (!text.trim() && !replyTarget && !stagedAttachment) return null;
  return { text, replyTarget, stagedAttachment };
}

export function createChatChannelStore({
  limit = CHAT_CHANNEL_BUFFER_LIMIT,
  initialMutes = null,
} = {}) {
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
  const initialMuteState = parseSavedChatChannelMutes(initialMutes);
  const mutedChannels = {
    room: initialMuteState.room,
    nearby: initialMuteState.nearby,
    dm: initialMuteState.dm,
  };
  const mutedDmPartners = new Set();
  const dmUnreadByPartner = new Map();
  let dmUnreadFallback = 0;
  const entriesById = new Map();
  const draftsByKey = new Map();
  let pinnedMessages = [];
  let activeTab = 'all';
  let activeDmPartnerId = null;
  let seq = 0;

  function setPinnedMessages(list) {
    if (!Array.isArray(list)) {
      pinnedMessages = [];
      return [];
    }
    const next = [];
    const seen = new Set();
    for (const raw of list) {
      const normalized = normalizePinnedMessage(raw);
      if (!normalized || seen.has(normalized.messageId)) continue;
      seen.add(normalized.messageId);
      next.push(normalized);
      if (next.length >= CHAT_PIN_LIMIT) break;
    }
    pinnedMessages = next;
    return getPinnedMessages();
  }

  function getPinnedMessages() {
    return pinnedMessages.map((item) => ({ ...item }));
  }

  function isMessagePinned(messageId) {
    if (typeof messageId !== 'string' || !messageId) return false;
    return pinnedMessages.some((item) => item.messageId === messageId);
  }

  function applyPinUpdate(update) {
    if (!update || typeof update !== 'object') {
      return { changed: false, pinnedMessages: getPinnedMessages() };
    }
    if (Array.isArray(update.pinnedMessages)) {
      const prevSignature = pinnedMessages
        .map((item) => `${item.messageId}:${item.text}`)
        .join('\n');
      const next = setPinnedMessages(update.pinnedMessages);
      const nextSignature = next.map((item) => `${item.messageId}:${item.text}`).join('\n');
      return { changed: prevSignature !== nextSignature, pinnedMessages: next };
    }
    if (update.action === 'pin' && update.pin) {
      const normalized = normalizePinnedMessage(update.pin);
      if (!normalized) {
        return { changed: false, pinnedMessages: getPinnedMessages() };
      }
      const existingIdx = pinnedMessages.findIndex(
        (item) => item.messageId === normalized.messageId,
      );
      if (existingIdx !== -1) {
        pinnedMessages.splice(existingIdx, 1);
      }
      pinnedMessages.unshift(normalized);
      if (pinnedMessages.length > CHAT_PIN_LIMIT) {
        pinnedMessages.length = CHAT_PIN_LIMIT;
      }
      return { changed: true, pinnedMessages: getPinnedMessages() };
    }
    if (update.action === 'unpin' && typeof update.messageId === 'string' && update.messageId) {
      const idx = pinnedMessages.findIndex((item) => item.messageId === update.messageId);
      if (idx === -1) {
        return { changed: false, pinnedMessages: getPinnedMessages() };
      }
      pinnedMessages.splice(idx, 1);
      return { changed: true, pinnedMessages: getPinnedMessages() };
    }
    return { changed: false, pinnedMessages: getPinnedMessages() };
  }

  function updateQuotesForParent(messageId, { text = null, deleted = false } = {}) {
    if (typeof messageId !== 'string' || !messageId) return [];
    const affectedIds = [];
    for (const bucket of [buffers.room, buffers.nearby, buffers.dm]) {
      for (const item of bucket) {
        if (item.replyTo?.messageId !== messageId) continue;
        if (deleted) {
          item.replyTo = { ...item.replyTo, text: '', deleted: true };
        } else if (typeof text === 'string') {
          item.replyTo = {
            ...item.replyTo,
            text: truncateChatSnippet(text, CHAT_SNIPPET_MAX_LENGTH),
          };
        }
        if (item.messageId) {
          affectedIds.push(item.messageId);
        }
      }
    }
    return affectedIds;
  }

  function syncDmUnreadTotal() {
    let sum = dmUnreadFallback;
    for (const count of dmUnreadByPartner.values()) {
      sum += count;
    }
    unread.dm = sum;
    return unread.dm;
  }

  function getTotalUnread() {
    return unread.room + unread.nearby + unread.dm;
  }

  function getMuteState() {
    return {
      room: mutedChannels.room,
      nearby: mutedChannels.nearby,
      dm: mutedChannels.dm,
      dmPartners: [...mutedDmPartners],
    };
  }

  function setChannelMuted(channel, muted) {
    if (typeof channel !== 'string' || !VALID_MUTE_CHANNELS.has(channel)) {
      return { changed: false, muted: false, state: getMuteState() };
    }
    const next = Boolean(muted);
    const changed = mutedChannels[channel] !== next;
    mutedChannels[channel] = next;
    return { changed, muted: next, state: getMuteState() };
  }

  function isChannelMuted(channel) {
    return typeof channel === 'string' && Boolean(mutedChannels[channel]);
  }

  function setDmPartnerMuted(partnerId, muted) {
    if (typeof partnerId !== 'string' || !partnerId) {
      return { changed: false, muted: false, partnerId: null, state: getMuteState() };
    }
    const next = Boolean(muted);
    const had = mutedDmPartners.has(partnerId);
    if (next) mutedDmPartners.add(partnerId);
    else mutedDmPartners.delete(partnerId);
    return { changed: had !== next, muted: next, partnerId, state: getMuteState() };
  }

  function isDmPartnerMuted(partnerId) {
    return typeof partnerId === 'string' && partnerId.length > 0 && mutedDmPartners.has(partnerId);
  }

  function clearMutedDmPartners() {
    const clearedCount = mutedDmPartners.size;
    if (clearedCount === 0) {
      return { changed: false, clearedCount: 0, state: getMuteState() };
    }
    mutedDmPartners.clear();
    return { changed: true, clearedCount, state: getMuteState() };
  }

  function hasAnyMuted() {
    return (
      mutedChannels.room || mutedChannels.nearby || mutedChannels.dm || mutedDmPartners.size > 0
    );
  }

  function isMessageMuted(entry, { selfId = null } = {}) {
    if (!entry || typeof entry !== 'object') return false;
    const channel = entry.channel ?? resolveMessageChannel(entry);
    if (channel === 'dm') {
      if (mutedChannels.dm) return true;
      const threadKey =
        entry.threadKey ?? entry.partnerId ?? resolveDmThread(entry, selfId)?.key ?? null;
      return Boolean(threadKey && mutedDmPartners.has(threadKey));
    }
    return Boolean(mutedChannels[channel]);
  }

  function getUnmutedUnreadTotal() {
    let total = 0;
    if (!mutedChannels.room) total += unread.room;
    if (!mutedChannels.nearby) total += unread.nearby;
    if (!mutedChannels.dm) {
      total += dmUnreadFallback;
      for (const [partnerId, count] of dmUnreadByPartner.entries()) {
        if (!mutedDmPartners.has(partnerId)) total += count;
      }
    }
    return total;
  }

  function isChannelVisible(channel, tab = activeTab) {
    return tab === 'all' || tab === channel;
  }

  function isEntryVisibleInView(
    entry,
    { tab = activeTab, dmPartnerId = activeDmPartnerId, selfId = null } = {},
  ) {
    const channel = entry?.channel ?? resolveMessageChannel(entry);
    if (!isChannelVisible(channel, tab)) return false;
    if (tab === 'dm' && dmPartnerId) {
      const thread = resolveDmThread(entry, selfId);
      return Boolean(thread && thread.key === dmPartnerId);
    }
    return true;
  }

  function getMessageSearchFields(entry) {
    return [
      entry.text,
      entry.name,
      entry.toName,
      ...(Array.isArray(entry.toNames) ? entry.toNames : []),
      entry.attachment?.filename,
      entry.attachment?.alt,
      entry.linkPreview?.title,
      entry.linkPreview?.domain,
    ];
  }

  function matchesMessage(
    entry,
    { tab = activeTab, query = '', dmPartnerId = activeDmPartnerId, selfId = null } = {},
  ) {
    if (!entry) return false;
    if (!isEntryVisibleInView(entry, { tab, dmPartnerId, selfId })) return false;
    const normalizedQuery = normalizeSearchQuery(query);
    if (!normalizedQuery) return true;
    return matchesSearchFields(normalizedQuery, getMessageSearchFields(entry));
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
    const deleted = Boolean(entry.deleted);
    const deletedByHost = deleted && Boolean(entry.deletedByHost);
    const editedAt = !deleted && Number.isFinite(entry.editedAt) ? entry.editedAt : undefined;
    const replyTo = !deleted ? normalizeReplyTo(entry.replyTo) : null;
    const rawAtt = !deleted && entry.attachment;
    const attachment =
      typeof rawAtt?.assetId === 'string' &&
      rawAtt.assetId &&
      typeof rawAtt.url === 'string' &&
      rawAtt.url.startsWith('/api/rooms/')
        ? { ...rawAtt }
        : null;
    const linkPreview = !deleted ? normalizeClientLinkPreview(entry.linkPreview) : null;
    const stored = {
      ...entry,
      ...(messageId ? { messageId } : {}),
      ...(editedAt !== undefined ? { editedAt } : {}),
      ...(replyTo ? { replyTo } : {}),
      ...(attachment ? { attachment } : {}),
      ...(linkPreview ? { linkPreview } : {}),
      text: deleted ? '' : (entry.text ?? ''),
      deleted,
      deletedByHost,
      reactions: deleted ? {} : normalizeReactionsMap(entry.reactions),
      timestamp,
      dm: channel === 'dm',
      scope: channel === 'nearby' ? 'nearby' : 'room',
      channel,
      _seq: ++seq,
    };
    if (!replyTo) {
      delete stored.replyTo;
    }
    if (!attachment) {
      delete stored.attachment;
    }
    if (!linkPreview) {
      delete stored.linkPreview;
    }
    const bucket = buffers[channel];
    bucket.push(stored);
    if (messageId) {
      entriesById.set(messageId, stored);
    }
    const evictedEntries = [];
    while (bucket.length > maxItems) {
      const removed = bucket.shift();
      if (removed) {
        evictedEntries.push(removed);
        if (removed.messageId && entriesById.get(removed.messageId) === removed) {
          entriesById.delete(removed.messageId);
        }
      }
    }
    return { channel, entry: stored, evicted: evictedEntries.length > 0, evictedEntries };
  }

  function mutateMessageById(messageId, mutate, { allowDeleted = false } = {}) {
    const entry = typeof messageId === 'string' && messageId ? entriesById.get(messageId) : null;
    if (!entry || (!allowDeleted && entry.deleted)) {
      return {
        updated: false,
        entry: null,
        channel: null,
        isVisibleInActiveTab: false,
      };
    }
    const updated = mutate(entry) !== false;
    return {
      updated,
      entry,
      channel: entry.channel,
      isVisibleInActiveTab: isChannelVisible(entry.channel),
    };
  }

  function applyReaction(messageId, reactions) {
    return mutateMessageById(messageId, (entry) => {
      const nextReactions = normalizeReactionsMap(reactions);
      if (reactionsMapsEqual(entry.reactions, nextReactions)) return false;
      entry.reactions = nextReactions;
      return true;
    });
  }

  function applyReactionDelta(messageId, delta, { selfId = '', blockedPeers = null } = {}) {
    return mutateMessageById(messageId, (entry) => {
      const next = applyReactionDeltaToMap(entry.reactions, delta, { selfId, blockedPeers });
      if (!next.changed) return false;
      entry.reactions = next.reactions;
      return true;
    });
  }

  function setLinkPreview(messageId, rawPreview) {
    return mutateMessageById(messageId, (entry) => {
      const next = rawPreview ? normalizeClientLinkPreview(rawPreview) : null;
      const prev = entry.linkPreview ?? null;
      if (
        prev === next ||
        (prev &&
          next &&
          prev.url === next.url &&
          prev.domain === next.domain &&
          prev.title === next.title &&
          (prev.description ?? '') === (next.description ?? ''))
      ) {
        return false;
      }
      if (next) entry.linkPreview = next;
      else delete entry.linkPreview;
      return true;
    });
  }

  function editMessage(messageId, { text, editedAt } = {}) {
    const result = mutateMessageById(messageId, (entry) => {
      if (typeof text === 'string') {
        if (entry.linkPreview && !/https?:\/\//i.test(text)) {
          delete entry.linkPreview;
        }
        entry.text = text;
      }
      entry.editedAt = Number.isFinite(editedAt) ? editedAt : Date.now();
    });
    const affectedReplyIds =
      typeof text === 'string' ? updateQuotesForParent(messageId, { text }) : [];
    let pinUpdated = false;
    if (typeof messageId === 'string' && messageId && typeof text === 'string') {
      const pinned = pinnedMessages.find((item) => item.messageId === messageId);
      if (pinned) {
        pinned.text = truncateChatSnippet(text, CHAT_SNIPPET_MAX_LENGTH);
        pinUpdated = true;
      }
    }
    return {
      ...result,
      affectedReplyIds,
      pinUpdated,
    };
  }

  function deleteMessage(messageId, { deletedByHost = false } = {}) {
    const result = mutateMessageById(
      messageId,
      (entry) => {
        entry.text = '';
        entry.deleted = true;
        entry.deletedByHost = Boolean(deletedByHost);
        entry.reactions = {};
        delete entry.editedAt;
        delete entry.replyTo;
        delete entry.attachment;
        delete entry.linkPreview;
      },
      { allowDeleted: true },
    );
    const affectedReplyIds = updateQuotesForParent(messageId, { deleted: true });
    let pinUpdated = false;
    if (typeof messageId === 'string' && messageId) {
      const idx = pinnedMessages.findIndex((item) => item.messageId === messageId);
      if (idx !== -1) {
        pinnedMessages.splice(idx, 1);
        pinUpdated = true;
      }
    }
    return {
      ...result,
      affectedReplyIds,
      pinUpdated,
    };
  }

  function getMessageById(messageId) {
    if (typeof messageId !== 'string' || !messageId) return null;
    return entriesById.get(messageId) ?? null;
  }

  function addMessage(entry, { isRemoteLive = false, chatOpen = true, selfId = null } = {}) {
    const { channel, entry: stored, evicted, evictedEntries } = appendToBuffer(entry);
    const thread = channel === 'dm' ? resolveDmThread(stored, selfId) : null;
    const isVisibleInActiveTab = isEntryVisibleInView(stored, {
      tab: activeTab,
      dmPartnerId: activeDmPartnerId,
      selfId,
    });
    let unreadIncremented = false;
    if (isRemoteLive && (!chatOpen || !isVisibleInActiveTab)) {
      if (channel === 'dm') {
        if (thread?.key) {
          dmUnreadByPartner.set(thread.key, (dmUnreadByPartner.get(thread.key) ?? 0) + 1);
        } else {
          dmUnreadFallback += 1;
        }
        syncDmUnreadTotal();
      } else {
        unread[channel] += 1;
      }
      unreadIncremented = true;
    }
    return {
      channel,
      entry: stored,
      partnerId: thread?.key ?? null,
      threadKey: thread?.key ?? null,
      evicted,
      evictedEntries,
      isVisibleInActiveTab,
      unreadIncremented,
    };
  }

  function addHistoryBatch(entries, { selfId = null } = {}) {
    if (!Array.isArray(entries) || entries.length === 0) {
      return { addedToActiveView: false };
    }
    let addedToActiveView = false;
    for (const entry of entries) {
      const { entry: stored } = appendToBuffer(entry);
      if (
        isEntryVisibleInView(stored, { tab: activeTab, dmPartnerId: activeDmPartnerId, selfId })
      ) {
        addedToActiveView = true;
      }
    }
    return { addedToActiveView };
  }

  function getMessages(
    tab = activeTab,
    { query = '', dmPartnerId = activeDmPartnerId, selfId = null } = {},
  ) {
    let list;
    if (tab === 'all') {
      list = [...buffers.room, ...buffers.nearby, ...buffers.dm];
      list.sort((a, b) => a.timestamp - b.timestamp || a._seq - b._seq);
    } else if (tab in buffers) {
      list = buffers[tab].slice();
    } else {
      return [];
    }

    const activePartner = tab === 'dm' && dmPartnerId ? dmPartnerId : null;
    const normalizedQuery = normalizeSearchQuery(query);
    if (!activePartner && !normalizedQuery) {
      return list;
    }

    return list.filter((entry) => {
      if (activePartner) {
        const thread = resolveDmThread(entry, selfId);
        if (!thread || thread.key !== activePartner) return false;
      }
      if (normalizedQuery) {
        return matchesSearchFields(normalizedQuery, getMessageSearchFields(entry));
      }
      return true;
    });
  }

  function getDmPartners(selfId = null) {
    const byKey = new Map();
    for (const entry of buffers.dm) {
      const thread = resolveDmThread(entry, selfId);
      if (!thread) continue;
      let existing = byKey.get(thread.key);
      if (!existing) {
        existing = {
          id: thread.key,
          threadKey: thread.key,
          isGroup: thread.isGroup,
          name: thread.name,
          fullNames: thread.fullNames,
          hasName: thread.hasName,
          color: thread.color,
          participantIds: [...thread.participantIds],
          participantNamesById: new Map(
            thread.participantIds.map((pid, idx) => [pid, thread.participantNames[idx] ?? pid]),
          ),
          lastTimestamp: entry.timestamp,
          lastSeq: entry._seq,
          messageCount: 0,
        };
        byKey.set(thread.key, existing);
      } else if (thread.isGroup) {
        for (let i = 0; i < thread.participantIds.length; i += 1) {
          const pid = thread.participantIds[i];
          const pname = thread.participantNames[i] ?? pid;
          if (!existing.participantNamesById.has(pid)) {
            existing.participantIds.push(pid);
          }
          if (pname && (pname !== pid || !existing.participantNamesById.has(pid))) {
            existing.participantNamesById.set(pid, pname);
          }
        }
        const mergedNames = existing.participantIds.map(
          (pid) => existing.participantNamesById.get(pid) ?? pid,
        );
        existing.name = formatGroupDmLabel(mergedNames) || existing.id;
        existing.fullNames = mergedNames.join(', ') || existing.name;
      }
      existing.messageCount += 1;
      if (
        !thread.isGroup &&
        thread.hasName &&
        (!existing.hasName || entry._seq >= existing.lastSeq)
      ) {
        existing.name = thread.name;
        existing.fullNames = thread.fullNames;
        existing.hasName = true;
      }
      if (thread.color) {
        existing.color = thread.color;
      }
      if (
        entry.timestamp > existing.lastTimestamp ||
        (entry.timestamp === existing.lastTimestamp && entry._seq > existing.lastSeq)
      ) {
        existing.lastTimestamp = entry.timestamp;
        existing.lastSeq = entry._seq;
      }
    }
    const threads = [...byKey.values()];
    threads.sort((a, b) => b.lastTimestamp - a.lastTimestamp || b.lastSeq - a.lastSeq);
    return threads.map(
      ({
        id,
        threadKey,
        isGroup,
        name,
        fullNames,
        color,
        participantIds,
        participantNamesById,
        lastTimestamp,
        messageCount,
      }) => ({
        id,
        threadKey,
        isGroup,
        name,
        fullNames,
        color,
        participantIds,
        participantNames: participantIds.map((pid) => participantNamesById.get(pid) ?? pid),
        lastTimestamp,
        messageCount,
        unreadCount: dmUnreadByPartner.get(id) ?? 0,
        muted: mutedChannels.dm || mutedDmPartners.has(id),
        partnerMuted: mutedDmPartners.has(id),
      }),
    );
  }

  function setActiveDmPartner(partnerId, { chatOpen = true } = {}) {
    const nextId = typeof partnerId === 'string' && partnerId ? partnerId : null;
    const changed = activeDmPartnerId !== nextId;
    activeDmPartnerId = nextId;
    if (chatOpen && activeTab === 'dm') {
      if (activeDmPartnerId) {
        dmUnreadByPartner.delete(activeDmPartnerId);
      } else {
        dmUnreadByPartner.clear();
        dmUnreadFallback = 0;
      }
      syncDmUnreadTotal();
    }
    return {
      changed,
    };
  }

  function clearUnreadForTab(tab = activeTab) {
    if (tab === 'all') {
      unread.room = 0;
      unread.nearby = 0;
      dmUnreadByPartner.clear();
      dmUnreadFallback = 0;
      syncDmUnreadTotal();
    } else if (tab === 'dm') {
      if (activeDmPartnerId) {
        dmUnreadByPartner.delete(activeDmPartnerId);
      } else {
        dmUnreadByPartner.clear();
        dmUnreadFallback = 0;
      }
      syncDmUnreadTotal();
    } else if (tab in unread) {
      unread[tab] = 0;
    }
    return getTotalUnread();
  }

  function clearAllUnread() {
    unread.room = 0;
    unread.nearby = 0;
    dmUnreadByPartner.clear();
    dmUnreadFallback = 0;
    unread.dm = 0;
    return 0;
  }

  function setActiveTab(nextTab, { chatOpen = true } = {}) {
    if (!isValidChatTab(nextTab)) {
      return { changed: false, activeTab };
    }
    const changed = activeTab !== nextTab;
    activeTab = nextTab;
    if (chatOpen) {
      clearUnreadForTab(activeTab);
    }
    return { changed, activeTab };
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

  function getDraft(key) {
    const normalizedKey = normalizeDraftKey(key);
    if (!normalizedKey) return null;
    const stored = draftsByKey.get(normalizedKey);
    if (!stored) return null;
    return {
      text: stored.text,
      replyTarget: stored.replyTarget ? { ...stored.replyTarget } : null,
      stagedAttachment: stored.stagedAttachment,
    };
  }

  function setDraft(key, draft) {
    const normalizedKey = normalizeDraftKey(key);
    if (!normalizedKey) return null;
    const previous = draftsByKey.get(normalizedKey) ?? null;
    const normalizedDraft = normalizeChatDraft(draft);
    if (!normalizedDraft) {
      draftsByKey.delete(normalizedKey);
      return previous;
    }
    draftsByKey.set(normalizedKey, normalizedDraft);
    return previous;
  }

  function clearDraft(key) {
    const normalizedKey = normalizeDraftKey(key);
    if (!normalizedKey) return null;
    const previous = draftsByKey.get(normalizedKey) ?? null;
    draftsByKey.delete(normalizedKey);
    return previous;
  }

  function hasDraft(key) {
    const normalizedKey = normalizeDraftKey(key);
    return Boolean(normalizedKey && draftsByKey.has(normalizedKey));
  }

  function hasAnyDmDraft() {
    for (const key of draftsByKey.keys()) {
      if (key.startsWith('dm:')) return true;
    }
    return false;
  }

  function getDraftKeys() {
    return [...draftsByKey.keys()];
  }

  function reset() {
    buffers.room.length = 0;
    buffers.nearby.length = 0;
    buffers.dm.length = 0;
    unread.room = 0;
    unread.nearby = 0;
    unread.dm = 0;
    dmUnreadByPartner.clear();
    dmUnreadFallback = 0;
    mutedDmPartners.clear();
    entriesById.clear();
    draftsByKey.clear();
    pinnedMessages = [];
    activeTab = 'all';
    activeDmPartnerId = null;
    seq = 0;
  }

  return {
    addMessage,
    addHistoryBatch,
    applyReaction,
    applyReactionDelta,
    setLinkPreview,
    editMessage,
    deleteMessage,
    setPinnedMessages,
    applyPinUpdate,
    getPinnedMessages,
    isMessagePinned,
    getMessageById,
    getMessages,
    matchesMessage,
    getDmPartners,
    getActiveDmPartnerId() {
      return activeDmPartnerId;
    },
    setActiveDmPartner,
    getActiveTab() {
      return activeTab;
    },
    setActiveTab,
    clearUnreadForTab,
    clearAllUnread,
    getUnreadCounts,
    getTotalUnread,
    getUnmutedUnreadTotal,
    setChannelMuted,
    isChannelMuted,
    setDmPartnerMuted,
    isDmPartnerMuted,
    clearMutedDmPartners,
    getMuteState,
    hasAnyMuted,
    isMessageMuted,
    getDraft,
    setDraft,
    clearDraft,
    hasDraft,
    hasAnyDmDraft,
    getDraftKeys,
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

  function syncBadges(
    unreadCounts = {},
    {
      getTabLabel = null,
      formatUnreadAria = null,
      mutedChannels = null,
      formatMutedAria = null,
      formatMutedUnreadAria = null,
      draftTabs = null,
      draftLabel = '',
      formatDraftAria = null,
      formatUnreadDraftAria = null,
      formatMutedDraftAria = null,
      formatMutedUnreadDraftAria = null,
    } = {},
  ) {
    const activeId = controller.getActiveTab();
    for (const entry of entries) {
      const isSelected = entry.id === activeId;
      const isMuted = entry.id !== 'all' && Boolean(mutedChannels?.[entry.id]);
      const rawCount = entry.id === 'all' ? 0 : Number(unreadCounts[entry.id] ?? 0);
      const count = !isSelected && Number.isFinite(rawCount) && rawCount > 0 ? rawCount : 0;
      const hasDraft = !isSelected && entry.id !== 'all' && Boolean(draftTabs?.[entry.id]);
      entry.button.classList?.toggle?.('is-muted', isMuted);
      if (isMuted) entry.button.setAttribute?.('data-muted', 'true');
      else entry.button.removeAttribute?.('data-muted');
      entry.button.classList?.toggle?.('has-draft', hasDraft);
      if (hasDraft) entry.button.setAttribute?.('data-has-draft', 'true');
      else entry.button.removeAttribute?.('data-has-draft');
      if (entry.draftBadge) {
        if (hasDraft && draftLabel) {
          entry.draftBadge.textContent = draftLabel;
        }
        entry.draftBadge.hidden = !hasDraft;
      }
      if (entry.badge) {
        entry.badge.classList?.toggle?.('is-muted', isMuted);
        if (isMuted) entry.badge.setAttribute?.('data-muted', 'true');
        else entry.badge.removeAttribute?.('data-muted');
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
        if (count > 0 && hasDraft && isMuted && formatMutedUnreadDraftAria) {
          entry.button.setAttribute('aria-label', formatMutedUnreadDraftAria(label, count));
        } else if (count > 0 && hasDraft && formatUnreadDraftAria) {
          entry.button.setAttribute('aria-label', formatUnreadDraftAria(label, count));
        } else if (count > 0 && isMuted && formatMutedUnreadAria) {
          entry.button.setAttribute('aria-label', formatMutedUnreadAria(label, count));
        } else if (count > 0 && formatUnreadAria) {
          entry.button.setAttribute('aria-label', formatUnreadAria(label, count));
        } else if (hasDraft && isMuted && formatMutedDraftAria) {
          entry.button.setAttribute('aria-label', formatMutedDraftAria(label));
        } else if (hasDraft && formatDraftAria) {
          entry.button.setAttribute('aria-label', formatDraftAria(label));
        } else if (isMuted && formatMutedAria) {
          entry.button.setAttribute('aria-label', formatMutedAria(label));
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
