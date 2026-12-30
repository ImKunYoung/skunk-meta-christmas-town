import {
  HIDDEN_AFK_MS,
  IDLE_AFK_MS,
  normalizeCustomStatusEmoji,
  normalizeCustomStatusText,
  normalizePresenceStatus,
  normalizeStatusExpiresAt,
} from '../shared/presence.js';

export const PRESENCE_ANNOUNCE_DEDUPE_KEY = 'presence-status';

export function syncPresenceBadge(badge, effective, label, badgeAria) {
  if (!badge) return;
  const active = effective === 'active' || !label;
  badge.removeAttribute?.('aria-label');
  badge.hidden = active;
  if (badge.dataset) {
    if (active) delete badge.dataset.presence;
    else badge.dataset.presence = effective;
  }

  if (badgeAria === undefined) {
    badge.textContent = active ? '' : label;
    return;
  }

  if (active) {
    badge.textContent = '';
    return;
  }

  const srText = badgeAria || label;
  let visualEl = badge.querySelector?.('.presence-badge-text') ?? null;
  let srEl = badge.querySelector?.('.sr-only') ?? null;
  if (!visualEl || !srEl) {
    const doc = badge.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
    if (!doc?.createElement) {
      badge.textContent = srText;
      return;
    }
    visualEl = doc.createElement('span');
    visualEl.className = 'presence-badge-text';
    visualEl.setAttribute('aria-hidden', 'true');
    srEl = doc.createElement('span');
    srEl.className = 'sr-only';
    if (typeof badge.replaceChildren === 'function') {
      badge.replaceChildren(visualEl, srEl);
    } else {
      badge.textContent = '';
      badge.append?.(visualEl, srEl);
    }
  }
  if (visualEl.textContent !== label) visualEl.textContent = label;
  if (srEl.textContent !== srText) srEl.textContent = srText;
}

export function syncRoleBadge(
  badge,
  isActive,
  label,
  srLabel = label,
  visualClass = 'role-badge-text',
) {
  if (!badge) return;
  const active = Boolean(isActive) && Boolean(label);
  badge.removeAttribute?.('aria-label');
  badge.hidden = !active;

  if (!active) {
    badge.textContent = '';
    return;
  }

  const srText = srLabel || label;
  let visualEl = badge.querySelector?.(`.${visualClass}`) ?? null;
  let srEl = badge.querySelector?.('.sr-only') ?? null;
  if (!visualEl || !srEl) {
    const doc = badge.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
    if (!doc?.createElement) {
      badge.textContent = srText;
      return;
    }
    visualEl = doc.createElement('span');
    visualEl.className = visualClass;
    visualEl.setAttribute?.('aria-hidden', 'true');
    srEl = doc.createElement('span');
    srEl.className = 'sr-only';
    if (typeof badge.replaceChildren === 'function') {
      badge.replaceChildren(visualEl, srEl);
    } else {
      badge.textContent = '';
      badge.append?.(visualEl, srEl);
    }
  }
  if (visualEl.textContent !== label) visualEl.textContent = label;
  if (srEl.textContent !== srText) srEl.textContent = srText;
}

export function syncHostBadge(badge, isHost, label, srLabel = label) {
  syncRoleBadge(badge, isHost, label, srLabel, 'host-badge-text');
}

export function syncPresenceSummary(
  dot,
  pill,
  sr,
  effective,
  label,
  badgeAria,
  { pillLabel = label } = {},
) {
  if (dot) {
    dot.dataset.presence = effective;
    dot.title = pillLabel || label;
  }
  if (sr) sr.textContent = badgeAria;
  syncPresenceBadge(pill, effective, pillLabel);
}

export function createAfkTracker({
  idleMs = IDLE_AFK_MS,
  hiddenMs = HIDDEN_AFK_MS,
  onAfkChange,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  now = () => performance.now(),
  isHidden = () => (typeof document !== 'undefined' ? Boolean(document.hidden) : false),
} = {}) {
  let running = false;
  let afk = false;
  let timer = null;
  let lastActivityAt = 0;

  function clearScheduled() {
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
  }

  function markAfk() {
    timer = null;
    if (!running || afk) return;
    afk = true;
    onAfkChange?.(true);
  }

  function scheduleForCurrentState(hidden = isHidden()) {
    if (!running || afk) return;
    clearScheduled();
    const elapsed = Math.max(0, now() - lastActivityAt);
    const remainingIdle = Math.max(0, idleMs - elapsed);
    const delayMs = hidden ? Math.min(remainingIdle, hiddenMs) : remainingIdle;
    timer = setTimer(markAfk, delayMs);
  }

  function start() {
    running = true;
    afk = false;
    lastActivityAt = now();
    scheduleForCurrentState();
  }

  function stop() {
    running = false;
    afk = false;
    clearScheduled();
  }

  function recordActivity() {
    if (!running) return;
    lastActivityAt = now();
    if (afk) {
      afk = false;
      onAfkChange?.(false);
    }
    scheduleForCurrentState();
  }

  function handleVisibilityChange(hidden = isHidden()) {
    scheduleForCurrentState(hidden);
  }

  return {
    start,
    stop,
    recordActivity,
    handleVisibilityChange,
    isAfk: () => afk,
  };
}

export function applySinglePeerPresenceUpdate({
  id,
  status,
  afk,
  statusText,
  statusEmoji,
  statusExpiresAt,
  self,
  others,
  world,
  rosterRows,
  updateStatusPickerUI,
  updateRosterRowPresence,
  districtMap = null,
}) {
  const nextStatus = normalizePresenceStatus(status);
  const nextAfk = Boolean(afk);
  const isSelf = Boolean(self && self.id === id);
  const target = isSelf ? self : others.get(id);
  if (!target) return false;
  const prevStatusText = normalizeCustomStatusText(target.statusText);
  const prevStatusEmoji = normalizeCustomStatusEmoji(target.statusEmoji);
  const prevStatusExpiresAt = normalizeStatusExpiresAt(target.statusExpiresAt);
  const nextStatusText =
    statusText !== undefined ? normalizeCustomStatusText(statusText) : prevStatusText;
  const nextStatusEmoji =
    statusEmoji !== undefined ? normalizeCustomStatusEmoji(statusEmoji) : prevStatusEmoji;
  const rawNextStatusExpiresAt =
    statusExpiresAt !== undefined ? normalizeStatusExpiresAt(statusExpiresAt) : prevStatusExpiresAt;
  const nextStatusExpiresAt =
    nextStatus === 'active' && !nextStatusText && !nextStatusEmoji ? null : rawNextStatusExpiresAt;
  if (
    target.status === nextStatus &&
    Boolean(target.afk) === nextAfk &&
    prevStatusText === nextStatusText &&
    prevStatusEmoji === nextStatusEmoji &&
    prevStatusExpiresAt === nextStatusExpiresAt
  ) {
    return false;
  }
  target.status = nextStatus;
  target.afk = nextAfk;
  target.statusText = nextStatusText;
  target.statusEmoji = nextStatusEmoji;
  target.statusExpiresAt = nextStatusExpiresAt;
  if (isSelf) {
    world?.setLocalPresence?.(self);
    updateStatusPickerUI?.();
  } else {
    world?.setPresence?.(id, {
      status: nextStatus,
      afk: nextAfk,
      statusText: nextStatusText,
      statusEmoji: nextStatusEmoji,
      statusExpiresAt: nextStatusExpiresAt,
    });
  }
  const row = rosterRows?.get(id);
  if (row) updateRosterRowPresence?.(row, target);
  if (districtMap?.isOpen?.()) {
    districtMap.syncVisitors();
  }
  return true;
}

export function resolvePresenceAutoMute({
  prevStatus = 'active',
  prevAfk = false,
  nextStatus = 'active',
  nextAfk = false,
  micMode = 'toggle',
  micState = 'off',
  transmitting = false,
  quietMode = false,
} = {}) {
  const becameAfk = !prevAfk && Boolean(nextAfk);
  const becameAway = prevStatus !== 'away' && nextStatus === 'away';
  if (!becameAfk && !becameAway) {
    return { releasePtt: false, muteOpenMic: false, reason: null };
  }
  const openMicActive =
    !quietMode &&
    micMode === 'toggle' &&
    (micState === 'on' || micState === 'pending' || Boolean(transmitting));
  return {
    releasePtt: true,
    muteOpenMic: openMicActive,
    reason: openMicActive ? (becameAway ? 'away' : 'afk') : null,
  };
}
