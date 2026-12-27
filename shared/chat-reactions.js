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

const ALLOWED_EMOJI_SET = new Set(CHAT_REACTION_EMOJIS.map((item) => item.emoji));
const LABEL_KEY_BY_EMOJI = new Map(CHAT_REACTION_EMOJIS.map((item) => [item.emoji, item.labelKey]));

export function isValidChatReactionEmoji(emoji) {
  return typeof emoji === 'string' && ALLOWED_EMOJI_SET.has(emoji);
}

export function getChatReactionLabelKey(emoji) {
  return LABEL_KEY_BY_EMOJI.get(emoji) ?? '';
}

export function normalizeReactionsMap(raw) {
  const normalized = {};
  if (!raw || typeof raw !== 'object') return normalized;
  for (const [emoji, rawValue] of Object.entries(raw)) {
    if (!isValidChatReactionEmoji(emoji)) continue;
    if (Array.isArray(rawValue)) {
      const seen = new Set();
      const peers = [];
      for (const peerId of rawValue) {
        if (typeof peerId !== 'string' || !peerId || seen.has(peerId)) continue;
        seen.add(peerId);
        peers.push(peerId);
      }
      if (peers.length > 0) {
        normalized[emoji] = peers;
      }
      continue;
    }
    if (rawValue && typeof rawValue === 'object') {
      const rawCount = Number(rawValue.count);
      const count = Number.isFinite(rawCount) ? Math.floor(rawCount) : 0;
      if (count > 0) {
        normalized[emoji] = {
          count,
          selfReacted: Boolean(rawValue.selfReacted),
        };
      }
    }
  }
  return normalized;
}

export function summarizeVisibleReactions(reactions, { selfId = '', blockedPeers = null } = {}) {
  if (!reactions || typeof reactions !== 'object') return [];
  const summary = [];
  for (const [emoji, value] of Object.entries(reactions)) {
    if (!isValidChatReactionEmoji(emoji)) continue;
    if (Array.isArray(value)) {
      let count = 0;
      let selfReacted = false;
      for (const peerId of value) {
        if (typeof peerId !== 'string' || !peerId) continue;
        if (blockedPeers?.has(peerId)) continue;
        count += 1;
        if (selfId && peerId === selfId) selfReacted = true;
      }
      if (count > 0) {
        summary.push({ emoji, count, selfReacted });
      }
      continue;
    }
    if (value && typeof value === 'object') {
      const rawCount = Number(value.count);
      const count = Number.isFinite(rawCount) ? Math.floor(rawCount) : 0;
      if (count > 0) {
        summary.push({
          emoji,
          count,
          selfReacted: Boolean(value.selfReacted),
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
  const isSelf = Boolean(selfId && typeof id === 'string' && id && id === selfId);
  if (!isSelf && typeof id === 'string' && id && blockedPeers?.has(id)) {
    return {
      reactions: reactions && typeof reactions === 'object' ? reactions : {},
      changed: false,
    };
  }

  const next = reactions && typeof reactions === 'object' ? { ...reactions } : {};
  const existing = next[emoji];
  let prevCount = 0;
  let prevSelf = false;
  if (Array.isArray(existing)) {
    const legacy = summarizeVisibleReactions({ [emoji]: existing }, { selfId, blockedPeers })[0];
    if (legacy) {
      prevCount = legacy.count;
      prevSelf = legacy.selfReacted;
    }
  } else if (existing && typeof existing === 'object') {
    const rawCount = Number(existing.count);
    prevCount = Number.isFinite(rawCount) && rawCount > 0 ? Math.floor(rawCount) : 0;
    prevSelf = Boolean(existing.selfReacted);
  }

  const nextCount = active ? prevCount + 1 : Math.max(0, prevCount - 1);
  if (nextCount > 0) {
    next[emoji] = {
      count: nextCount,
      selfReacted: isSelf ? active : prevSelf,
    };
  } else {
    delete next[emoji];
  }
  return { reactions: next, changed: true };
}
