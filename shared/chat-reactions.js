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
  for (const [emoji, rawPeers] of Object.entries(raw)) {
    if (!isValidChatReactionEmoji(emoji) || !Array.isArray(rawPeers)) continue;
    const seen = new Set();
    const peers = [];
    for (const peerId of rawPeers) {
      if (typeof peerId !== 'string' || !peerId || seen.has(peerId)) continue;
      seen.add(peerId);
      peers.push(peerId);
    }
    if (peers.length > 0) {
      normalized[emoji] = peers;
    }
  }
  return normalized;
}

export function summarizeVisibleReactions(reactions, { selfId = '', blockedPeers = null } = {}) {
  if (!reactions || typeof reactions !== 'object') return [];
  const summary = [];
  for (const [emoji, peerIds] of Object.entries(reactions)) {
    if (!isValidChatReactionEmoji(emoji) || !Array.isArray(peerIds)) continue;
    let count = 0;
    let selfReacted = false;
    for (const peerId of peerIds) {
      if (typeof peerId !== 'string' || !peerId) continue;
      if (blockedPeers?.has(peerId)) continue;
      count += 1;
      if (selfId && peerId === selfId) selfReacted = true;
    }
    if (count > 0) {
      summary.push({ emoji, count, selfReacted });
    }
  }
  return summary;
}
