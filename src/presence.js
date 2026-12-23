import { HIDDEN_AFK_MS, IDLE_AFK_MS } from '../shared/presence.js';

export const PRESENCE_ANNOUNCE_DEDUPE_KEY = 'presence-status';

export function syncPresenceSummary(dot, pill, sr, effective, label, badgeAria) {
  if (dot) {
    dot.dataset.presence = effective;
    dot.title = label;
  }
  if (sr) sr.textContent = badgeAria;
  if (!pill) return;
  const active = effective === 'active';
  pill.hidden = active;
  pill.textContent = active ? '' : label;
  if (active) delete pill.dataset.presence;
  else pill.dataset.presence = effective;
}

export function announcePresenceChange(prev, next, announcer, message) {
  if (!announcer || next === prev) return false;
  return announcer.announcePolite(message, { dedupeKey: PRESENCE_ANNOUNCE_DEDUPE_KEY });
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

  function scheduleForCurrentState() {
    clearScheduled();
    if (!running || afk) return;
    const elapsed = Math.max(0, now() - lastActivityAt);
    const remainingIdle = Math.max(0, idleMs - elapsed);
    const delayMs = isHidden() ? Math.min(remainingIdle, hiddenMs) : remainingIdle;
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
    if (!running) return;
    if (afk) return;
    clearScheduled();
    const elapsed = Math.max(0, now() - lastActivityAt);
    const remainingIdle = Math.max(0, idleMs - elapsed);
    const delayMs = hidden ? Math.min(remainingIdle, hiddenMs) : remainingIdle;
    timer = setTimer(markAfk, delayMs);
  }

  return {
    start,
    stop,
    recordActivity,
    handleVisibilityChange,
    isAfk: () => afk,
    isRunning: () => running,
  };
}
