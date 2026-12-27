export const CHAT_REACTION_EMOJIS = Object.freeze([
  Object.freeze({ emoji: '👋', labelKey: 'chat.emojiWaveAria' }),
  Object.freeze({ emoji: '👏', labelKey: 'chat.emojiClapAria' }),
  Object.freeze({ emoji: '🎉', labelKey: 'chat.emojiPartyAria' }),
  Object.freeze({ emoji: '❤️', labelKey: 'chat.emojiHeartAria' }),
  Object.freeze({ emoji: '😊', labelKey: 'chat.emojiSmileAria' }),
  Object.freeze({ emoji: '😂', labelKey: 'chat.emojiLaughAria' }),
  Object.freeze({ emoji: '🔥', labelKey: 'chat.emojiFireAria' }),
  Object.freeze({ emoji: '✨', labelKey: 'chat.emojiSparklesAria' }),
  Object.freeze({ emoji: '🎄', labelKey: 'chat.emojiTreeAria' }),
  Object.freeze({ emoji: '🎸', labelKey: 'chat.emojiGuitarAria' }),
  Object.freeze({ emoji: '🌮', labelKey: 'chat.emojiTacoAria' }),
  Object.freeze({ emoji: '☕', labelKey: 'chat.emojiCoffeeAria' }),
]);

export const QUICK_REACTION_EMOJIS = Object.freeze(['❤️', '😂', '👏', '🎉', '🔥']);
export const CHAT_EDIT_WINDOW_MS = 900_000;
export const CHAT_REACTION_RETENTION_LIMIT = 80;

const ALLOWED_EMOJI_SET = new Set(CHAT_REACTION_EMOJIS.map((item) => item.emoji));
const LABEL_KEY_BY_EMOJI = new Map(CHAT_REACTION_EMOJIS.map((item) => [item.emoji, item.labelKey]));

export function isValidChatReactionEmoji(emoji) {
  return typeof emoji === 'string' && ALLOWED_EMOJI_SET.has(emoji);
}

export function getChatReactionLabelKey(emoji) {
  return LABEL_KEY_BY_EMOJI.get(emoji) ?? '';
}

function normalizePeerIds(rawPeerIds, blockedPeers = null) {
  if (!Array.isArray(rawPeerIds) || rawPeerIds.length === 0) return [];
  const seen = new Set();
  const peerIds = [];
  for (const rawId of rawPeerIds) {
    if (typeof rawId !== 'string') continue;
    const peerId = rawId.trim();
    if (!peerId || seen.has(peerId)) continue;
    if (blockedPeers?.has(peerId)) continue;
    seen.add(peerId);
    peerIds.push(peerId);
  }
  return peerIds;
}

export function normalizeReactionsMap(raw) {
  const normalized = {};
  if (!raw || typeof raw !== 'object') return normalized;
  for (const [emoji, rawValue] of Object.entries(raw)) {
    if (!isValidChatReactionEmoji(emoji)) continue;
    if (rawValue && typeof rawValue === 'object') {
      const rawCount = Number(rawValue.count);
      const count = Number.isFinite(rawCount) ? Math.floor(rawCount) : 0;
      if (count > 0) {
        const peerIds = normalizePeerIds(rawValue.peerIds);
        normalized[emoji] =
          peerIds.length > 0
            ? {
                count,
                selfReacted: Boolean(rawValue.selfReacted),
                peerIds,
              }
            : {
                count,
                selfReacted: Boolean(rawValue.selfReacted),
              };
      }
    }
  }
  return normalized;
}

export function summarizeVisibleReactions(reactions, { blockedPeers = null } = {}) {
  if (!reactions || typeof reactions !== 'object') return [];
  const summary = [];
  for (const [emoji, value] of Object.entries(reactions)) {
    if (!isValidChatReactionEmoji(emoji)) continue;
    if (value && typeof value === 'object') {
      const rawCount = Number(value.count);
      const count = Number.isFinite(rawCount) ? Math.floor(rawCount) : 0;
      if (count > 0) {
        summary.push({
          emoji,
          count,
          selfReacted: Boolean(value.selfReacted),
          peerIds: normalizePeerIds(value.peerIds, blockedPeers),
        });
      }
    }
  }
  return summary;
}

export function applyReactionDelta(reactions, delta, { selfId = '', blockedPeers = null } = {}) {
  if (!delta || typeof delta !== 'object') {
    return {
      reactions: reactions && typeof reactions === 'object' ? reactions : {},
      changed: false,
    };
  }
  const { emoji, id = '', active } = delta;
  if (!isValidChatReactionEmoji(emoji) || typeof active !== 'boolean') {
    return {
      reactions: reactions && typeof reactions === 'object' ? reactions : {},
      changed: false,
    };
  }
  const reactorId = typeof id === 'string' ? id.trim() : '';
  const isSelf = Boolean(selfId && reactorId && reactorId === selfId);
  if (!isSelf && reactorId && blockedPeers?.has(reactorId)) {
    return {
      reactions: reactions && typeof reactions === 'object' ? reactions : {},
      changed: false,
    };
  }

  const next = reactions && typeof reactions === 'object' ? { ...reactions } : {};
  const existing = next[emoji];
  let prevCount = 0;
  let prevSelf = false;
  let prevPeerIds = [];
  if (existing && typeof existing === 'object') {
    const rawCount = Number(existing.count);
    prevCount = Number.isFinite(rawCount) && rawCount > 0 ? Math.floor(rawCount) : 0;
    prevSelf = Boolean(existing.selfReacted);
    prevPeerIds = normalizePeerIds(existing.peerIds);
  }

  const nextCount = active ? prevCount + 1 : Math.max(0, prevCount - 1);
  if (nextCount > 0) {
    let nextPeerIds = prevPeerIds;
    if (reactorId) {
      if (active) {
        if (!prevPeerIds.includes(reactorId)) {
          nextPeerIds = [...prevPeerIds, reactorId];
        }
      } else {
        nextPeerIds = prevPeerIds.filter((peerId) => peerId !== reactorId);
      }
    }
    next[emoji] =
      nextPeerIds.length > 0
        ? {
            count: nextCount,
            selfReacted: isSelf ? active : prevSelf,
            peerIds: nextPeerIds,
          }
        : {
            count: nextCount,
            selfReacted: isSelf ? active : prevSelf,
          };
  } else {
    delete next[emoji];
  }
  return { reactions: next, changed: true };
}
