import { resolvePrivateVoiceZone, resolveSpotlightVoiceZone } from '../shared/voice.js';
import { mountTemplateNodes } from './hud-template-mount.js';
import { createVoiceCaptionCapture } from './live-captions-capture.js';
import {
  computePeerVoiceRange,
  DEFAULT_PRIVATE_VOICE_ZONES,
  DEFAULT_SPOTLIGHT_VOICE_ZONES,
} from './voice-range.js';

export const LIVE_CAPTIONS_HTML = `<div id="voice-captions-live" class="sr-only" role="status" aria-live="polite" aria-atomic="true"></div>
<div id="voice-captions-tray" class="voice-captions-tray plaque" role="region" aria-label="Live voice captions" data-i18n-aria-label="captions.regionAria" hidden>
  <div id="voice-captions-list" class="voice-captions-list"></div>
</div>`;

export function mountLiveCaptionsTray(container = null, doc = document) {
  const target = container ?? doc.querySelector?.('.hud-bottom-center') ?? null;
  mountTemplateNodes({
    container: target,
    containerId: null,
    fallbackToBody: false,
    existingId: 'voice-captions-tray',
    html: LIVE_CAPTIONS_HTML,
    anchorId: 'emote-self-badge',
    doc,
  });
  return {
    tray: doc.getElementById('voice-captions-tray'),
    list: doc.getElementById('voice-captions-list'),
    liveRegion: doc.getElementById('voice-captions-live'),
  };
}

export const CAPTION_HOLD_MS = 6_000;
export const CAPTION_FADE_LEAD_MS = 900;
export const MAX_CAPTION_LINES = 3;

/**
 * Coordinates the bottom-centered `#voice-captions-tray` subtitle overlay.
 * Displays up to three live attributed lines from audible speakers, filters
 * against local quietMode / blockedPeers / per-peer mute (while still allowing
 * muted-speaker listeners to read captions), fades each line out after 6 s of
 * silence, and politely announces finalized captions via an aria-live region.
 */
export function createLiveCaptionsHudController({
  tray,
  list,
  liveRegion = null,
  getSelf,
  others,
  getVoice = () => null,
  blockedPeers = null,
  isQuietMode = () => false,
  isEnabled = () => false,
  t = (key) => key,
  getLocale = () => 'en',
  localizeSpot = (spot) => ({ name: spot?.name ?? '' }),
  zones = DEFAULT_PRIVATE_VOICE_ZONES,
  spotlightZones = DEFAULT_SPOTLIGHT_VOICE_ZONES,
  holdMs = CAPTION_HOLD_MS,
  fadeLeadMs = CAPTION_FADE_LEAD_MS,
  maxLines = MAX_CAPTION_LINES,
  now = () => Date.now(),
  setTimer = (fn, delay) => setTimeout(fn, delay),
  clearTimer = (id) => clearTimeout(id),
  doc = typeof document !== 'undefined' ? document : null,
} = {}) {
  // Map<peerId, { id, text, isFinal, updatedAt, expiresAt, spotlightZoneId }>
  const entries = new Map();
  const spotlightById = new Map();
  for (const zone of spotlightZones ?? []) {
    if (zone?.id) spotlightById.set(zone.id, zone);
  }

  let expiryTimer = null;
  let lastRenderKey = '';
  let lastAnnouncement = '';

  function cancelExpiryTimer() {
    if (expiryTimer !== null) {
      clearTimer(expiryTimer);
      expiryTimer = null;
    }
  }

  function scheduleNextTick(nextWakeAt, currentNow) {
    cancelExpiryTimer();
    if (!Number.isFinite(nextWakeAt)) return;
    const delay = Math.max(0, Math.ceil(nextWakeAt - currentNow));
    expiryTimer = setTimer(() => {
      expiryTimer = null;
      sync();
    }, delay);
  }

  function clearRender() {
    if (tray) tray.hidden = true;
    if (list && lastRenderKey !== '') {
      list.replaceChildren();
    }
    lastRenderKey = '';
  }

  function resolvePeer(id) {
    if (!id) return null;
    const self = getSelf?.() ?? null;
    if (self && self.id === id) return self;
    return others?.get?.(id) ?? null;
  }

  function isPeerEligible(id) {
    if (!id) return false;
    const self = getSelf?.() ?? null;
    if (self && id === self.id) return true;
    if (blockedPeers?.has?.(id)) return false;
    const voice = getVoice?.() ?? null;
    if (voice?.isPeerMuted?.(id)) return false;
    return Boolean(others?.get?.(id));
  }

  function resolveSpotlightZone(peer, explicitZoneId = null) {
    if (explicitZoneId && spotlightById.has(explicitZoneId)) {
      return spotlightById.get(explicitZoneId);
    }
    const self = getSelf?.() ?? null;
    if (!self || !peer) return null;
    if (peer.id === self.id) {
      return resolveSpotlightVoiceZone(self, spotlightZones);
    }
    const selfZone = resolvePrivateVoiceZone(self, zones);
    const selfSpotlight = resolveSpotlightVoiceZone(self, spotlightZones);
    const range = computePeerVoiceRange(self, peer, {
      zones,
      selfZone,
      spotlightZones,
      selfSpotlight,
    });
    return range.isSpotlight ? range.peerSpotlightZone : null;
  }

  function announceFinal(displayName, spotlightTag, text) {
    if (!liveRegion || !text) return;
    const announcement = spotlightTag
      ? t('captions.announceSpotlight', { name: displayName, tag: spotlightTag, text })
      : t('captions.announce', { name: displayName, text });
    if (announcement === lastAnnouncement) {
      liveRegion.textContent = '';
    }
    lastAnnouncement = announcement;
    liveRegion.textContent = announcement;
  }

  function buildCaptionLine(item) {
    const { peer, entry, spotlightZone, fading } = item;
    const row = doc.createElement('div');
    row.className = fading ? 'voice-caption-line is-fading' : 'voice-caption-line';
    row.dataset.peerId = entry.id;
    row.dataset.final = entry.isFinal ? 'true' : 'false';

    const speaker = doc.createElement('span');
    speaker.className = 'voice-caption-speaker';

    const dot = doc.createElement('span');
    dot.className = 'voice-caption-dot';
    dot.setAttribute('aria-hidden', 'true');
    if (peer.color) {
      dot.style.setProperty('--avatar-color', peer.color);
    }

    const nameEl = doc.createElement('span');
    nameEl.className = 'voice-caption-name';
    nameEl.textContent = String(peer.name ?? '');

    speaker.append(dot, nameEl);

    if (spotlightZone) {
      const venueName = String(localizeSpot(spotlightZone)?.name ?? '');
      const tag = t('activeSpeakers.spotlightTag', { name: venueName });
      const stageEl = doc.createElement('span');
      stageEl.className = 'voice-caption-spotlight';
      stageEl.textContent = tag;
      speaker.append(stageEl);
    }

    const textEl = doc.createElement('span');
    textEl.className = entry.isFinal ? 'voice-caption-text' : 'voice-caption-text is-interim';
    textEl.textContent = entry.text;

    row.append(speaker, textEl);
    return row;
  }

  function render(visibleItems) {
    if (!tray || !list || !doc) return;
    if (visibleItems.length === 0) {
      clearRender();
      return;
    }

    const locale = getLocale();
    const renderKey = `${locale}|${visibleItems
      .map(
        ({ peer, entry, spotlightZone, fading }) =>
          `${entry.id}:${peer.name ?? ''}:${peer.color ?? ''}:${spotlightZone?.id ?? ''}:${entry.isFinal ? 1 : 0}:${fading ? 1 : 0}:${entry.text}`,
      )
      .join('\n')}`;

    tray.hidden = false;
    if (renderKey === lastRenderKey) return;
    lastRenderKey = renderKey;

    const nodes = visibleItems.map((item) => buildCaptionLine(item));
    list.replaceChildren(...nodes);
  }

  function sync() {
    if (!isEnabled() || isQuietMode()) {
      entries.clear();
      cancelExpiryTimer();
      clearRender();
      return [];
    }

    const currentNow = now();
    let nextWakeAt = Number.POSITIVE_INFINITY;
    const valid = [];

    for (const [id, entry] of entries) {
      if (currentNow >= entry.expiresAt || !isPeerEligible(id)) {
        entries.delete(id);
        continue;
      }
      const peer = resolvePeer(id);
      if (!peer) {
        entries.delete(id);
        continue;
      }
      const remaining = entry.expiresAt - currentNow;
      const fading = fadeLeadMs > 0 && remaining <= fadeLeadMs;
      const wakeAt = fading ? entry.expiresAt : Math.max(currentNow, entry.expiresAt - fadeLeadMs);
      if (wakeAt < nextWakeAt) nextWakeAt = wakeAt;
      if (entry.expiresAt < nextWakeAt) nextWakeAt = entry.expiresAt;
      valid.push({
        peer,
        entry,
        spotlightZone: resolveSpotlightZone(peer, entry.spotlightZoneId),
        fading,
      });
    }

    // Keep the most recent `maxLines` speakers, displayed oldest-to-newest top-to-bottom.
    valid.sort((a, b) => a.entry.updatedAt - b.entry.updatedAt);
    const trimmed = valid.length > maxLines ? valid.slice(valid.length - maxLines) : valid;
    if (valid.length > maxLines) {
      const keepIds = new Set(trimmed.map((item) => item.entry.id));
      for (const id of entries.keys()) {
        if (!keepIds.has(id)) entries.delete(id);
      }
    }

    scheduleNextTick(nextWakeAt, currentNow);
    render(trimmed);
    return trimmed;
  }

  function handleCaption(packet) {
    if (!packet || typeof packet.id !== 'string' || typeof packet.text !== 'string') return false;
    if (!isEnabled() || isQuietMode()) return false;
    const text = packet.text.trim();
    if (!text) return false;
    if (!isPeerEligible(packet.id)) return false;
    const peer = resolvePeer(packet.id);
    if (!peer) return false;

    const currentNow = now();
    const isFinal = Boolean(packet.isFinal);
    const spotlightZoneId =
      typeof packet.spotlightZoneId === 'string' && packet.spotlightZoneId
        ? packet.spotlightZoneId
        : null;

    entries.set(packet.id, {
      id: packet.id,
      text,
      isFinal,
      updatedAt: currentNow,
      expiresAt: currentNow + holdMs,
      spotlightZoneId,
    });

    sync();

    if (isFinal) {
      const spotlightZone = resolveSpotlightZone(peer, spotlightZoneId);
      const venueName = spotlightZone ? String(localizeSpot(spotlightZone)?.name ?? '') : '';
      const spotlightTag = spotlightZone
        ? t('activeSpeakers.spotlightTag', { name: venueName })
        : '';
      announceFinal(String(peer.name ?? ''), spotlightTag, text);
    }
    return true;
  }

  function handlePeerLeft(id) {
    if (!id || !entries.has(id)) return;
    entries.delete(id);
    sync();
  }

  function refreshLocale() {
    if (tray) {
      tray.setAttribute('aria-label', t('captions.regionAria'));
    }
    lastRenderKey = '';
    sync();
  }

  function reset() {
    entries.clear();
    lastAnnouncement = '';
    cancelExpiryTimer();
    clearRender();
    if (liveRegion) liveRegion.textContent = '';
  }

  return {
    handleCaption,
    handlePeerLeft,
    sync,
    refreshLocale,
    reset,
    get lineCount() {
      return entries.size;
    },
  };
}

export function createLiveCaptionsSession({
  tray,
  list,
  liveRegion,
  getSelf,
  others,
  getVoice,
  getSocket,
  blockedPeers,
  isQuietMode,
  isEnabled,
  t,
  getLocale,
  localizeSpot,
  doc = typeof document !== 'undefined' ? document : null,
} = {}) {
  const hud = createLiveCaptionsHudController({
    tray,
    list,
    liveRegion,
    getSelf,
    others,
    getVoice,
    blockedPeers,
    isQuietMode,
    isEnabled,
    t,
    getLocale,
    localizeSpot,
    doc,
  });
  const capture = createVoiceCaptionCapture({
    getLocale,
    isEnabled: () => isEnabled() && !isQuietMode(),
    isTransmitting: () =>
      Boolean(getVoice()?.transmitting) && getSocket()?.readyState === WebSocket.OPEN,
    sendCaption: ({ text, isFinal, seq }) => {
      const sock = getSocket?.();
      if (sock?.readyState !== WebSocket.OPEN) return;
      sock.send(JSON.stringify({ type: 'voice_caption', text, isFinal: Boolean(isFinal), seq }));
    },
  });
  return { hud, capture };
}
