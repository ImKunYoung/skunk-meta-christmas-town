export const PRESENCE_STATUSES = Object.freeze(['active', 'busy', 'away']);

const PRESENCE_STATUS_SET = new Set(PRESENCE_STATUSES);

export const CUSTOM_STATUS_TEXT_MAX = 60;

export const CUSTOM_STATUS_EMOJIS = Object.freeze(['💬', '📅', '🎯', '☕', '🎧', '🍽️', '🚶', '🎉']);

const CUSTOM_STATUS_EMOJI_SET = new Set(CUSTOM_STATUS_EMOJIS);

export const CUSTOM_STATUS_PRESETS = Object.freeze(
  [
    { id: 'meeting', emoji: '📅', status: 'busy', labelKey: 'presence.presetMeeting' },
    { id: 'focusing', emoji: '🎯', status: 'busy', labelKey: 'presence.presetFocusing' },
    { id: 'coffee', emoji: '☕', status: 'away', labelKey: 'presence.presetCoffee' },
    { id: 'listening', emoji: '🎧', status: 'active', labelKey: 'presence.presetListening' },
  ].map(Object.freeze),
);

export const IDLE_AFK_MS = 3 * 60 * 1000;
export const HIDDEN_AFK_MS = 60 * 1000;

export function isValidPresenceStatus(value) {
  return typeof value === 'string' && PRESENCE_STATUS_SET.has(value);
}

export function normalizePresenceStatus(value) {
  return isValidPresenceStatus(value) ? value : 'active';
}

export function isValidCustomStatusEmoji(value) {
  return typeof value === 'string' && CUSTOM_STATUS_EMOJI_SET.has(value.trim());
}

export function normalizeCustomStatusEmoji(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return CUSTOM_STATUS_EMOJI_SET.has(trimmed) ? trimmed : '';
}

export function normalizeCustomStatusText(value) {
  if (typeof value !== 'string') return '';
  const cleaned = value
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= CUSTOM_STATUS_TEXT_MAX) return cleaned;
  let sliced = cleaned.slice(0, CUSTOM_STATUS_TEXT_MAX);
  const lastCode = sliced.charCodeAt(sliced.length - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    sliced = sliced.slice(0, -1);
  }
  return sliced.trim();
}

export function formatCustomStatus(statusEmoji = '', statusText = '') {
  const emoji = normalizeCustomStatusEmoji(statusEmoji);
  const text = normalizeCustomStatusText(statusText);
  if (emoji && text) return `${emoji} ${text}`;
  return emoji || text;
}

export function resolveEffectivePresence(status, afk = false) {
  const normalized = normalizePresenceStatus(status);
  if (normalized === 'busy' || normalized === 'away') return normalized;
  return afk ? 'afk' : 'active';
}

export function projectVisitorAvailability(
  player,
  { own = false, blocked = false, isBlocked = null, blockedPeers = null } = {},
) {
  const peerId = player?.id;
  const isPeerBlocked =
    !own &&
    Boolean(
      blocked ||
        (typeof isBlocked === 'function' ? isBlocked(peerId) : false) ||
        (peerId !== undefined && peerId !== null && blockedPeers?.has?.(peerId)),
    );
  const quiet = Boolean(player?.quietMode);
  const busy = player?.status === 'busy';
  const actionable = Boolean(player) && !own && !isPeerBlocked;
  const available = actionable && !quiet && !busy;
  const unavailableReason = isPeerBlocked ? 'blocked' : quiet ? 'quiet' : busy ? 'busy' : null;
  return {
    blocked: isPeerBlocked,
    quiet,
    busy,
    unavailableReason,
    canLocate: actionable,
    canFollow: available,
    canJump: available,
    canMessage: available,
    canRing: available,
  };
}
