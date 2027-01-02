import {
  formatStatusRemaining,
  HIDDEN_AFK_MS,
  IDLE_AFK_MS,
  isStatusExpired,
  normalizeCustomStatusEmoji,
  normalizeCustomStatusText,
  normalizePresenceStatus,
  normalizeStatusExpiresAt,
} from '../shared/presence.js';
import { normalizeVisitorProfile } from '../shared/profile.js';

export const PRESENCE_ANNOUNCE_DEDUPE_KEY = 'presence-status';
export const PRESENCE_MIC_PROMPT_TOAST_KEY = 'presence-mic-prompt';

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
    (micMode === 'toggle' || micMode === 'ptm') &&
    (micState === 'on' ||
      micState === 'pending' ||
      micState === 'hold-muted' ||
      Boolean(transmitting));
  return {
    releasePtt: true,
    muteOpenMic: openMicActive,
    reason: openMicActive ? (becameAway ? 'away' : 'afk') : null,
  };
}

export function resolveAfkReturnMicPrompt({
  nextAfk = false,
  autoMutedByAfk = false,
  status = 'active',
  micState = 'off',
  quietMode = false,
  micsLocked = false,
} = {}) {
  if (nextAfk || !autoMutedByAfk) {
    return { showPrompt: false, clearAutoMuted: false, promptKind: null };
  }
  if (quietMode || micsLocked || micState === 'on' || micState === 'pending') {
    return { showPrompt: false, clearAutoMuted: true, promptKind: null };
  }
  const normalizedStatus = normalizePresenceStatus(status);
  return {
    showPrompt: true,
    clearAutoMuted: false,
    promptKind: normalizedStatus === 'away' ? 'away-join' : 'afk-return',
  };
}

export function resolveJoinMicAction({
  savedJoinMuted = true,
  status = 'active',
  quietMode = false,
  micsLocked = false,
} = {}) {
  if (savedJoinMuted) {
    return { action: 'none' };
  }
  const normalizedStatus = normalizePresenceStatus(status);
  if (normalizedStatus === 'away') {
    if (quietMode || micsLocked) {
      return { action: 'none' };
    }
    return { action: 'prompt-away' };
  }
  return { action: 'unmute' };
}

function computeNextRemainingChangeMs(remainingMs) {
  if (remainingMs <= 0) return 0;
  if (remainingMs < 60_000) return remainingMs;
  if (remainingMs === 60_000) return 1;
  return remainingMs % 60_000 || 60_000;
}

export function createPresenceCountdownController({
  getSelf,
  getOthers,
  onSelfExpired,
  onSelfTick,
  onPeerTick,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  now = () => Date.now(),
} = {}) {
  let expiryTimer = null;
  let countdownTimer = null;
  let lastSelfRemaining = '';
  const lastPeerRemaining = new Map();

  function clearTimersOnly() {
    if (expiryTimer !== null) {
      clearTimer(expiryTimer);
      expiryTimer = null;
    }
    if (countdownTimer !== null) {
      clearTimer(countdownTimer);
      countdownTimer = null;
    }
  }

  function clear() {
    clearTimersOnly();
    lastSelfRemaining = '';
    lastPeerRemaining.clear();
  }

  function forgetPeer(id) {
    lastPeerRemaining.delete(id);
  }

  function schedule() {
    clearTimersOnly();
    const currentNow = now();
    const self = getSelf?.() ?? null;
    let nextTickMs = Infinity;

    if (self && typeof self.statusExpiresAt === 'number' && Number.isFinite(self.statusExpiresAt)) {
      if (isStatusExpired(self.statusExpiresAt, { now: currentNow })) {
        lastSelfRemaining = '';
        onSelfExpired?.();
        return;
      }
      const remainingMs = Math.max(0, self.statusExpiresAt - currentNow);
      lastSelfRemaining = formatStatusRemaining(self.statusExpiresAt, { now: currentNow });
      expiryTimer = setTimer(() => {
        expiryTimer = null;
        lastSelfRemaining = '';
        onSelfExpired?.();
      }, remainingMs);
      const selfStepMs = computeNextRemainingChangeMs(remainingMs);
      if (selfStepMs > 0 && selfStepMs < remainingMs) {
        nextTickMs = Math.min(nextTickMs, selfStepMs);
      }
    } else {
      lastSelfRemaining = '';
    }

    const others = getOthers?.();
    if (others) {
      for (const id of lastPeerRemaining.keys()) {
        if (!others.has(id)) lastPeerRemaining.delete(id);
      }
      for (const [id, peer] of others) {
        if (
          !peer ||
          typeof peer.statusExpiresAt !== 'number' ||
          !Number.isFinite(peer.statusExpiresAt)
        ) {
          lastPeerRemaining.delete(id);
          continue;
        }
        const remainingMs = peer.statusExpiresAt - currentNow;
        if (remainingMs <= 0) {
          if (lastPeerRemaining.has(id)) {
            lastPeerRemaining.delete(id);
            onPeerTick?.(id, peer, '');
          }
          continue;
        }
        const formatted = formatStatusRemaining(peer.statusExpiresAt, { now: currentNow });
        lastPeerRemaining.set(id, formatted);
        const peerStepMs = computeNextRemainingChangeMs(remainingMs);
        if (peerStepMs > 0) {
          nextTickMs = Math.min(nextTickMs, peerStepMs);
        }
      }
    }

    if (Number.isFinite(nextTickMs)) {
      countdownTimer = setTimer(() => {
        countdownTimer = null;
        tick();
      }, nextTickMs);
    }
  }

  function tick() {
    const currentNow = now();
    const self = getSelf?.() ?? null;
    if (self && typeof self.statusExpiresAt === 'number' && Number.isFinite(self.statusExpiresAt)) {
      if (isStatusExpired(self.statusExpiresAt, { now: currentNow })) {
        lastSelfRemaining = '';
        onSelfExpired?.();
        return;
      }
      const nextSelfRemaining = formatStatusRemaining(self.statusExpiresAt, { now: currentNow });
      if (nextSelfRemaining !== lastSelfRemaining) {
        lastSelfRemaining = nextSelfRemaining;
        onSelfTick?.(self, nextSelfRemaining);
      }
    } else {
      lastSelfRemaining = '';
    }

    const others = getOthers?.();
    if (others) {
      for (const [id, peer] of others) {
        const prevRemaining = lastPeerRemaining.get(id) ?? '';
        const nextRemaining =
          peer && typeof peer.statusExpiresAt === 'number' && Number.isFinite(peer.statusExpiresAt)
            ? formatStatusRemaining(peer.statusExpiresAt, { now: currentNow })
            : '';
        if (nextRemaining !== prevRemaining) {
          if (nextRemaining) lastPeerRemaining.set(id, nextRemaining);
          else lastPeerRemaining.delete(id);
          onPeerTick?.(id, peer, nextRemaining);
        }
      }
    }

    schedule();
  }

  return {
    schedule,
    clear,
    forgetPeer,
  };
}

export function resolveOfflineReconnectPresence({
  isReconnect = false,
  isRoomSwitch = false,
  presenceDirtyOffline = false,
  self = null,
  now = Date.now(),
} = {}) {
  if (!isReconnect || isRoomSwitch || !presenceDirtyOffline || !self) return null;
  if (
    typeof self.statusExpiresAt === 'number' &&
    Number.isFinite(self.statusExpiresAt) &&
    isStatusExpired(self.statusExpiresAt, { now })
  ) {
    return {
      status: 'active',
      afk: false,
      statusText: '',
      statusEmoji: '',
      statusExpiresAt: null,
      expired: true,
    };
  }
  const status = normalizePresenceStatus(self.status);
  const statusText = normalizeCustomStatusText(self.statusText);
  const statusEmoji = normalizeCustomStatusEmoji(self.statusEmoji);
  const rawExpiresAt = normalizeStatusExpiresAt(self.statusExpiresAt, { now });
  const statusExpiresAt = status === 'active' && !statusText && !statusEmoji ? null : rawExpiresAt;
  return {
    status,
    afk: Boolean(self.afk),
    statusText,
    statusEmoji,
    statusExpiresAt,
    expired: false,
  };
}

export function resolveOfflineReconnectProfile({
  isReconnect = false,
  isRoomSwitch = false,
  profileDirtyOffline = false,
  self = null,
} = {}) {
  if (!isReconnect || isRoomSwitch || !profileDirtyOffline || !self) return null;
  return normalizeVisitorProfile(self.profile);
}
