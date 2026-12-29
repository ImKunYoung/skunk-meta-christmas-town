export const PRESENCE_STATUSES = Object.freeze(['active', 'busy', 'away']);

const PRESENCE_STATUS_SET = new Set(PRESENCE_STATUSES);

export const CUSTOM_STATUS_TEXT_MAX = 60;

export const CUSTOM_STATUS_EMOJIS = Object.freeze(['💬', '📅', '🎯', '☕', '🎧', '🍽️', '🚶', '🎉']);

const CUSTOM_STATUS_EMOJI_SET = new Set(CUSTOM_STATUS_EMOJIS);

export const MAX_STATUS_AUTO_CLEAR_MS = 24 * 60 * 60 * 1000;

export const STATUS_AUTO_CLEAR_DURATIONS = Object.freeze(
  [
    { id: 'none', ms: null, labelKey: 'presence.clearNone' },
    { id: '30m', ms: 30 * 60 * 1000, labelKey: 'presence.clear30m' },
    { id: '1h', ms: 60 * 60 * 1000, labelKey: 'presence.clear1h' },
    { id: '4h', ms: 4 * 60 * 60 * 1000, labelKey: 'presence.clear4h' },
    { id: 'today', ms: null, labelKey: 'presence.clearToday' },
  ].map(Object.freeze),
);

const STATUS_AUTO_CLEAR_DURATION_BY_ID = new Map(
  STATUS_AUTO_CLEAR_DURATIONS.map((entry) => [entry.id, entry]),
);

export const CUSTOM_STATUS_PRESETS = Object.freeze(
  [
    {
      id: 'meeting',
      emoji: '📅',
      status: 'busy',
      defaultDuration: '1h',
      labelKey: 'presence.presetMeeting',
    },
    {
      id: 'focusing',
      emoji: '🎯',
      status: 'busy',
      defaultDuration: '1h',
      labelKey: 'presence.presetFocusing',
    },
    {
      id: 'coffee',
      emoji: '☕',
      status: 'away',
      defaultDuration: '30m',
      labelKey: 'presence.presetCoffee',
    },
    {
      id: 'listening',
      emoji: '🎧',
      status: 'active',
      defaultDuration: 'none',
      labelKey: 'presence.presetListening',
    },
  ].map(Object.freeze),
);

export const IDLE_AFK_MS = 3 * 60 * 1000;
export const HIDDEN_AFK_MS = 60 * 1000;

export function normalizeStatusExpiresAt(
  value,
  { now = Date.now(), maxMs = MAX_STATUS_AUTO_CLEAR_MS } = {},
) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const current = Number.isFinite(now) ? Math.floor(now) : Date.now();
  const limit = Number.isFinite(maxMs) && maxMs > 0 ? Math.floor(maxMs) : MAX_STATUS_AUTO_CLEAR_MS;
  const ts = Math.floor(value);
  if (ts <= current) return null;
  return Math.min(ts, current + limit);
}

export function computeStatusExpiresAt(
  durationId,
  { now = Date.now(), maxMs = MAX_STATUS_AUTO_CLEAR_MS } = {},
) {
  if (typeof durationId !== 'string') return null;
  const entry = STATUS_AUTO_CLEAR_DURATION_BY_ID.get(durationId);
  if (!entry || entry.id === 'none') return null;
  const current = Number.isFinite(now) ? Math.floor(now) : Date.now();
  if (entry.id === 'today') {
    const endOfDay = new Date(current);
    endOfDay.setHours(24, 0, 0, 0);
    return normalizeStatusExpiresAt(endOfDay.getTime(), { now: current, maxMs });
  }
  return normalizeStatusExpiresAt(current + entry.ms, { now: current, maxMs });
}

export function isStatusExpired(statusExpiresAt, { now = Date.now() } = {}) {
  if (typeof statusExpiresAt !== 'number' || !Number.isFinite(statusExpiresAt)) return false;
  const current = Number.isFinite(now) ? now : Date.now();
  return statusExpiresAt <= current;
}

export function formatStatusRemaining(statusExpiresAt, { now = Date.now() } = {}) {
  if (typeof statusExpiresAt !== 'number' || !Number.isFinite(statusExpiresAt)) return '';
  const current = Number.isFinite(now) ? now : Date.now();
  const remainingMs = statusExpiresAt - current;
  if (remainingMs <= 0) return '';
  if (remainingMs < 60_000) return '<1m';
  const totalMinutes = Math.ceil(remainingMs / 60_000);
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins === 0 ? `${hours}h` : `${hours}h ${mins}m`;
}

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
