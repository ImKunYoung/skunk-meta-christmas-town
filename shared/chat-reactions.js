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

export const NAMED_EMOTE_EMOJIS = Object.freeze({
  wave: '👋',
  clap: '👏',
  cheer: '🎉',
  heart: '❤️',
});

const NAMED_EMOTE_BY_EMOJI = new Map(
  Object.entries(NAMED_EMOTE_EMOJIS).map(([name, emoji]) => [emoji, name]),
);

export const EMOTE_PICKER_REACTIONS = Object.freeze(
  CHAT_REACTION_EMOJIS.filter((item) => !NAMED_EMOTE_BY_EMOJI.has(item.emoji)),
);

export const QUICK_REACTION_EMOJIS = Object.freeze(['❤️', '😂', '👏', '🎉', '🔥']);

export const NPC_EMOJI_REACTION_PROFILES = Object.freeze({
  '👋': Object.freeze({ duration: 2.0, wave: 1.8, pulse: 0.65, sparkPulse: 0.65, pitchBonus: 0 }),
  '👏': Object.freeze({ duration: 2.0, wave: 1.6, pulse: 0.75, sparkPulse: 0.8, pitchBonus: 0.04 }),
  '🎉': Object.freeze({ duration: 2.5, wave: 2.2, pulse: 0.9, sparkPulse: 1.1, pitchBonus: 0.14 }),
  '❤️': Object.freeze({ duration: 2.2, wave: 1.5, pulse: 0.8, sparkPulse: 0.82, pitchBonus: 0.06 }),
  '😊': Object.freeze({ duration: 1.9, wave: 0, pulse: 0.55, sparkPulse: 0.55, pitchBonus: 0.05 }),
  '😂': Object.freeze({
    duration: 2.3,
    wave: 1.2,
    pulse: 0.85,
    sparkPulse: 0.88,
    pitchBonus: 0.12,
  }),
  '🔥': Object.freeze({
    duration: 2.4,
    wave: 2.1,
    pulse: 0.92,
    sparkPulse: 1.08,
    pitchBonus: 0.12,
  }),
  '✨': Object.freeze({
    duration: 2.3,
    wave: 1.4,
    pulse: 0.82,
    sparkPulse: 1.02,
    pitchBonus: 0.18,
  }),
  '🎄': Object.freeze({
    duration: 2.4,
    wave: 1.6,
    pulse: 0.78,
    sparkPulse: 0.96,
    pitchBonus: 0.16,
  }),
  '🎸': Object.freeze({ duration: 2.6, wave: 1.9, pulse: 0.95, sparkPulse: 1.15, pitchBonus: 0.1 }),
  '🌮': Object.freeze({
    duration: 2.1,
    wave: 0.9,
    pulse: 0.68,
    sparkPulse: 0.68,
    pitchBonus: -0.04,
  }),
  '☕': Object.freeze({
    duration: 2.1,
    wave: 0.8,
    pulse: 0.62,
    sparkPulse: 0.62,
    pitchBonus: -0.06,
  }),
});

export function getNpcEmojiReactionProfile(emoji) {
  if (typeof emoji !== 'string' || !Object.hasOwn(NPC_EMOJI_REACTION_PROFILES, emoji)) {
    return null;
  }
  return NPC_EMOJI_REACTION_PROFILES[emoji];
}
export const CHAT_EDIT_WINDOW_MS = 900_000;
export const CHAT_REACTION_RETENTION_LIMIT = 80;
export const CHAT_PIN_LIMIT = 5;
export const CHAT_SNIPPET_MAX_LENGTH = 140;

export function truncateChatSnippet(value, maxLength = CHAT_SNIPPET_MAX_LENGTH) {
  const limit = Number.isInteger(maxLength) && maxLength > 1 ? maxLength : CHAT_SNIPPET_MAX_LENGTH;
  const normalized = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (normalized.length <= limit) return normalized;
  return `${normalized.slice(0, limit - 1).trimEnd()}…`;
}

export function normalizeReplyTo(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const messageId = typeof raw.messageId === 'string' ? raw.messageId.trim() : '';
  if (!messageId) return null;
  const deleted = Boolean(raw.deleted);
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  const text = deleted ? '' : truncateChatSnippet(raw.text ?? '', CHAT_SNIPPET_MAX_LENGTH);
  return deleted ? { messageId, id, name, text: '', deleted: true } : { messageId, id, name, text };
}

export function normalizePinnedMessage(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const messageId = typeof raw.messageId === 'string' ? raw.messageId.trim() : '';
  if (!messageId) return null;
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  const color = typeof raw.color === 'string' ? raw.color : '';
  const text = truncateChatSnippet(raw.text ?? '', CHAT_SNIPPET_MAX_LENGTH);
  const ts = Number.isFinite(raw.ts) ? raw.ts : Date.now();
  const pinnedAt = Number.isFinite(raw.pinnedAt) ? raw.pinnedAt : ts;
  const pinnedById = typeof raw.pinnedById === 'string' ? raw.pinnedById.trim() : '';
  const pinnedByName = typeof raw.pinnedByName === 'string' ? raw.pinnedByName.trim() : '';
  return {
    messageId,
    id,
    name,
    color,
    text,
    ts,
    pinnedAt,
    pinnedById,
    pinnedByName,
  };
}

const ALLOWED_EMOJI_SET = new Set(CHAT_REACTION_EMOJIS.map((item) => item.emoji));
const LABEL_KEY_BY_EMOJI = new Map(CHAT_REACTION_EMOJIS.map((item) => [item.emoji, item.labelKey]));

export function isValidChatReactionEmoji(emoji) {
  return typeof emoji === 'string' && ALLOWED_EMOJI_SET.has(emoji);
}

export function getChatReactionLabelKey(emoji) {
  return LABEL_KEY_BY_EMOJI.get(emoji) ?? '';
}

export function getNamedEmoteForEmoji(emoji) {
  return typeof emoji === 'string' ? (NAMED_EMOTE_BY_EMOJI.get(emoji) ?? null) : null;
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

export function computeReactionPan(listener, target, yaw, maxRange = Infinity) {
  if (
    !listener ||
    !target ||
    !Number.isFinite(listener.x + listener.north + target.x + target.north)
  ) {
    return null;
  }
  const dx = target.x - listener.x;
  const dn = target.north - listener.north;
  const horiz = Math.hypot(dx, dn);
  if (horiz > maxRange) return null;
  const viewYaw = Number.isFinite(yaw) ? yaw : 0;
  return horiz > 0.01 ? ((dx * Math.cos(viewYaw) - dn * Math.sin(viewYaw)) / horiz) * 0.75 : 0;
}

export function computeReactionAudio(listener, target, yaw, options = {}) {
  if (
    !listener ||
    !target ||
    !Number.isFinite(listener.x + listener.north + target.x + target.north)
  ) {
    return null;
  }
  const opts = options && typeof options === 'object' ? options : {};
  const maxRange =
    opts.maxRange === Infinity ? Infinity : Number.isFinite(opts.maxRange) ? opts.maxRange : 24;
  const refDist = Number.isFinite(opts.refDist) ? Math.max(0, opts.refDist) : 4.5;
  const maxFloorDiff =
    opts.maxFloorDiff === Infinity
      ? Infinity
      : Number.isFinite(opts.maxFloorDiff)
        ? Math.max(0, opts.maxFloorDiff)
        : 3.0;
  const verticalWeight = Number.isFinite(opts.verticalWeight)
    ? Math.max(0, opts.verticalWeight)
    : 2.0;
  const minGain = Number.isFinite(opts.minGain) ? Math.max(0, opts.minGain) : 0.03;

  const hasFloors = Number.isFinite(listener.floor) && Number.isFinite(target.floor);
  const floorDiff = hasFloors ? target.floor - listener.floor : 0;
  if (hasFloors && Math.abs(floorDiff) >= maxFloorDiff) return null;

  const dx = target.x - listener.x;
  const dn = target.north - listener.north;
  const horiz = Math.hypot(dx, dn);
  const dist3d = hasFloors ? Math.hypot(dx, dn, floorDiff * verticalWeight) : horiz;

  let gainScale;
  if (maxRange === Infinity) {
    gainScale = 1;
  } else if (maxRange <= 0 || dist3d >= maxRange) {
    gainScale = 0;
  } else if (dist3d <= refDist) {
    gainScale = 1;
  } else {
    const span = Math.max(0.001, maxRange - refDist);
    gainScale = (1 - (dist3d - refDist) / span) ** 2.2;
  }

  if (minGain > 0 && gainScale < minGain) return null;

  const viewYaw = Number.isFinite(yaw) ? yaw : 0;
  const pan = horiz > 0.01 ? ((dx * Math.cos(viewYaw) - dn * Math.sin(viewYaw)) / horiz) * 0.75 : 0;
  return { pan, gainScale };
}
