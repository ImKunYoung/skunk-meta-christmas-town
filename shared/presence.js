export const PRESENCE_STATUSES = Object.freeze(['active', 'busy', 'away']);

const PRESENCE_STATUS_SET = new Set(PRESENCE_STATUSES);

export const IDLE_AFK_MS = 3 * 60 * 1000;
export const HIDDEN_AFK_MS = 60 * 1000;

export function isValidPresenceStatus(value) {
  return typeof value === 'string' && PRESENCE_STATUS_SET.has(value);
}

export function normalizePresenceStatus(value) {
  return isValidPresenceStatus(value) ? value : 'active';
}

export function resolveEffectivePresence(status, afk = false) {
  const normalized = normalizePresenceStatus(status);
  if (normalized === 'busy' || normalized === 'away') return normalized;
  return afk ? 'afk' : 'active';
}

export function isPresenceDimmed(status, afk = false) {
  const effective = resolveEffectivePresence(status, afk);
  return effective === 'away' || effective === 'afk';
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
  const actionable = Boolean(player) && !own && !isPeerBlocked;
  return {
    blocked: isPeerBlocked,
    quiet,
    canLocate: actionable,
    canJump: actionable && !quiet,
    canMessage: actionable && !quiet,
  };
}
