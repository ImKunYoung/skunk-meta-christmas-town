import { resolvePrivateVoiceZone, resolveSpotlightVoiceZone } from '../shared/voice.js';
import {
  computePeerVoiceRange,
  DEFAULT_PRIVATE_VOICE_ZONES,
  DEFAULT_SPOTLIGHT_VOICE_ZONES,
} from './voice-range.js';

export const SPEAKER_HOLD_MS = 600;
export const DESKTOP_MAX_SPEAKER_CHIPS = 2;
export const NARROW_MAX_SPEAKER_CHIPS = 1;

const SVG_NS = 'http://www.w3.org/2000/svg';

function createSpeakingWaveIcon(doc) {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'active-speaker-icon');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const use = doc.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', '#icon-speaking');
  svg.append(use);
  return svg;
}

/**
 * Coordinates the compact `#active-speaker-pill` inside `.hud-stack`.
 * Shows only audible remote peers (in voice range, unblocked, not locally muted,
 * and not suppressed by local Quiet Mode), with a 600 ms hold timer on speech end,
 * sorted by most recent speech start, capped by viewport width, with click-to-locate
 * and a `+N` overflow button that opens `#presence-menu`.
 */
export function createActiveSpeakerHudController({
  pill,
  getSelf,
  others,
  getVoice = () => null,
  blockedPeers = null,
  isQuietMode = () => false,
  isNarrowViewport = () => false,
  onLocateVisitor = () => {},
  onOpenRoster = () => {},
  t = (key) => key,
  getLocale = () => 'en',
  localizeSpot = (spot) => ({ name: spot?.name ?? '' }),
  zones = DEFAULT_PRIVATE_VOICE_ZONES,
  spotlightZones = DEFAULT_SPOTLIGHT_VOICE_ZONES,
  holdMs = SPEAKER_HOLD_MS,
  now = () => Date.now(),
  setTimer = (fn, delay) => setTimeout(fn, delay),
  clearTimer = (id) => clearTimeout(id),
  doc = typeof document !== 'undefined' ? document : null,
} = {}) {
  // Map<peerId, { id, startedAt, holdUntil, speaking }>
  const tracked = new Map();
  let expiryTimer = null;
  let lastRenderKey = '';

  function cancelExpiryTimer() {
    if (expiryTimer !== null) {
      clearTimer(expiryTimer);
      expiryTimer = null;
    }
  }

  function scheduleExpiryTimer(nextExpiryAt, currentNow) {
    cancelExpiryTimer();
    if (!Number.isFinite(nextExpiryAt)) return;
    const delay = Math.max(0, Math.ceil(nextExpiryAt - currentNow));
    expiryTimer = setTimer(() => {
      expiryTimer = null;
      sync();
    }, delay);
  }

  function clearRender() {
    if (!pill) return;
    pill.hidden = true;
    if (lastRenderKey !== '') {
      pill.replaceChildren();
      lastRenderKey = '';
    }
  }

  function buildSpeakerChip(entry) {
    const { peer, spotlightZone } = entry;
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'active-speaker-chip target-min reflow-btn';
    btn.dataset.peerId = peer.id;
    const displayName = String(peer.name ?? '');
    const venueName = spotlightZone ? String(localizeSpot(spotlightZone)?.name ?? '') : '';
    const locateLabel = spotlightZone
      ? t('activeSpeakers.locateSpotlightAria', { name: displayName, venue: venueName })
      : t('activeSpeakers.locateAria', { name: displayName });
    btn.setAttribute('aria-label', locateLabel);
    btn.title = locateLabel;
    if (spotlightZone) {
      btn.dataset.spotlight = 'true';
      btn.dataset.spotlightZoneId = spotlightZone.id;
    }

    const dot = doc.createElement('span');
    dot.className = 'active-speaker-dot';
    dot.setAttribute('aria-hidden', 'true');
    if (peer.color) {
      dot.style.setProperty('--avatar-color', peer.color);
    }

    const icon = createSpeakingWaveIcon(doc);

    const nameEl = doc.createElement('span');
    nameEl.className = 'active-speaker-name';
    nameEl.textContent = displayName;

    btn.append(dot, icon, nameEl);
    if (spotlightZone) {
      const stageEl = doc.createElement('span');
      stageEl.className = 'active-speaker-spotlight';
      stageEl.textContent = t('activeSpeakers.spotlightTag', { name: venueName });
      btn.append(stageEl);
    }
    btn.addEventListener('click', () => {
      onLocateVisitor(peer.id);
    });
    return btn;
  }

  function buildOverflowButton(overflowCount) {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'active-speaker-overflow target-min reflow-btn';
    btn.textContent = `+${overflowCount}`;
    const overflowLabel = t('activeSpeakers.overflowAria', { count: overflowCount });
    btn.setAttribute('aria-label', overflowLabel);
    btn.title = overflowLabel;
    btn.addEventListener('click', (event) => {
      event?.stopPropagation?.();
      onOpenRoster(btn);
    });
    return btn;
  }

  function render(entries) {
    if (!pill || !doc) return;
    if (entries.length === 0) {
      clearRender();
      return;
    }

    const maxVisible = isNarrowViewport() ? NARROW_MAX_SPEAKER_CHIPS : DESKTOP_MAX_SPEAKER_CHIPS;
    const visible = entries.slice(0, maxVisible);
    const overflowCount = Math.max(0, entries.length - visible.length);

    const locale = getLocale();
    const renderKey = `${locale}|${overflowCount}|${visible
      .map(
        (entry) =>
          `${entry.peer.id}:${entry.peer.name ?? ''}:${entry.peer.color ?? ''}:${entry.spotlightZone?.id ?? ''}`,
      )
      .join(',')}`;

    pill.hidden = false;
    if (renderKey === lastRenderKey) return;
    lastRenderKey = renderKey;

    const activeEl = doc.activeElement;
    const hadFocusInPill = Boolean(activeEl && pill.contains?.(activeEl));
    const focusedPeerId = hadFocusInPill ? (activeEl.dataset?.peerId ?? null) : null;
    const focusedOverflow = Boolean(
      hadFocusInPill && activeEl.classList?.contains?.('active-speaker-overflow'),
    );

    const nodes = visible.map(buildSpeakerChip);
    let overflowNode = null;
    if (overflowCount > 0) {
      overflowNode = buildOverflowButton(overflowCount);
      nodes.push(overflowNode);
    }
    pill.replaceChildren(...nodes);

    if (hadFocusInPill) {
      if (focusedPeerId) {
        const match = nodes.find((node) => node.dataset?.peerId === focusedPeerId);
        match?.focus?.({ preventScroll: true });
      } else if (focusedOverflow && overflowNode) {
        overflowNode.focus?.({ preventScroll: true });
      }
    }
  }

  function sync({ rangeByPeer = null } = {}) {
    const self = getSelf?.() ?? null;
    if (!self || !others || isQuietMode()) {
      tracked.clear();
      cancelExpiryTimer();
      clearRender();
      return [];
    }

    const voice = getVoice?.() ?? null;
    const currentNow = now();
    let selfZone;
    let selfSpotlight;
    let rangeOpts;

    const getRange = (peer) => {
      const cached = rangeByPeer?.get?.(peer.id);
      if (cached) return cached;
      if (selfZone === undefined) {
        selfZone = resolvePrivateVoiceZone(self, zones);
        selfSpotlight = resolveSpotlightVoiceZone(self, spotlightZones);
        rangeOpts = { zones, selfZone, spotlightZones, selfSpotlight };
      }
      return computePeerVoiceRange(self, peer, rangeOpts);
    };

    const getEligibleRange = (peer) => {
      if (!peer || peer.id === self.id) return null;
      if (blockedPeers?.has?.(peer.id)) return null;
      if (voice?.isPeerMuted?.(peer.id)) return null;
      const range = getRange(peer);
      return range.inRange ? range : null;
    };

    // 1. Update or add actively speaking audible remote peers.
    for (const peer of others.values()) {
      if (!peer || peer.id === self.id) continue;
      const isActivelySpeaking = peer.mic === true && peer.speaking === true;
      if (!isActivelySpeaking) continue;
      if (!getEligibleRange(peer)) {
        tracked.delete(peer.id);
        continue;
      }
      const prev = tracked.get(peer.id);
      if (!prev) {
        tracked.set(peer.id, {
          id: peer.id,
          startedAt: currentNow,
          holdUntil: null,
          speaking: true,
        });
      } else {
        if (!prev.speaking) {
          prev.startedAt = currentNow;
        }
        prev.speaking = true;
        prev.holdUntil = null;
      }
    }

    // 2. Reconcile tracked entries: hold when speech stops, remove immediately if ineligible.
    let nextExpiryAt = Number.POSITIVE_INFINITY;
    const activeEntries = [];

    for (const [id, state] of tracked) {
      const peer = others.get(id);
      const range = peer ? getEligibleRange(peer) : null;
      if (!peer || !range) {
        tracked.delete(id);
        continue;
      }
      const spotlightZone = range.isSpotlight ? range.peerSpotlightZone : null;

      const isActivelySpeaking = peer.mic === true && peer.speaking === true;
      if (isActivelySpeaking) {
        state.speaking = true;
        state.holdUntil = null;
        activeEntries.push({ peer, state, spotlightZone });
        continue;
      }

      // Speech stopped while still connected, unblocked, unmuted, and in range: apply hold timer.
      if (state.holdUntil === null) {
        state.speaking = false;
        state.holdUntil = currentNow + holdMs;
      }
      if (currentNow >= state.holdUntil) {
        tracked.delete(id);
        continue;
      }
      if (state.holdUntil < nextExpiryAt) {
        nextExpiryAt = state.holdUntil;
      }
      activeEntries.push({ peer, state, spotlightZone });
    }

    scheduleExpiryTimer(nextExpiryAt, currentNow);

    activeEntries.sort((a, b) => {
      if (b.state.startedAt !== a.state.startedAt) {
        return b.state.startedAt - a.state.startedAt;
      }
      const nameDiff = String(a.peer.name ?? '').localeCompare(String(b.peer.name ?? ''));
      if (nameDiff !== 0) return nameDiff;
      return String(a.peer.id ?? '').localeCompare(String(b.peer.id ?? ''));
    });

    render(activeEntries);
    return activeEntries.map((entry) => entry.peer);
  }

  function handlePeerLeft(id) {
    if (!id || !tracked.has(id)) return;
    tracked.delete(id);
    sync();
  }

  function needsRangeSync() {
    if (isQuietMode()) return false;
    if (tracked.size > 0) return true;
    if (!others) return false;
    for (const peer of others.values()) {
      if (peer && peer.mic === true && peer.speaking === true) return true;
    }
    return false;
  }

  function refreshLocale() {
    if (pill) {
      pill.setAttribute('aria-label', t('activeSpeakers.regionAria'));
    }
    lastRenderKey = '';
    sync();
  }

  function reset() {
    tracked.clear();
    cancelExpiryTimer();
    clearRender();
  }

  return {
    sync,
    handlePeerLeft,
    needsRangeSync,
    refreshLocale,
    reset,
    destroy: reset,
  };
}
