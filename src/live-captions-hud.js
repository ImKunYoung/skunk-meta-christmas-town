import { resolvePrivateVoiceZone, resolveSpotlightVoiceZone } from '../shared/voice.js';
import { copyTextToClipboard } from './diagnostics.js';
import { focusElement, setElementDisabled, setElementHidden } from './focus.js';
import { mountTemplateNodes } from './hud-template-mount.js';
import {
  CAPTION_LANGUAGE_AUTO,
  createVoiceCaptionCapture,
  normalizeCaptionLanguage,
  resolveCaptionLocale,
} from './live-captions-capture.js';
import {
  computePeerVoiceRange,
  DEFAULT_PRIVATE_VOICE_ZONES,
  DEFAULT_SPOTLIGHT_VOICE_ZONES,
} from './voice-range.js';

export const LIVE_CAPTIONS_HTML = `<div id="voice-captions-live" class="sr-only" role="status" aria-live="polite" aria-atomic="true"></div>
<div id="voice-captions-tray" class="voice-captions-tray plaque" role="region" aria-label="Live voice captions" data-i18n-aria-label="captions.regionAria" hidden>
  <div id="voice-captions-list" class="voice-captions-list"></div>
  <div id="voice-captions-status" class="voice-captions-status" hidden>
    <span id="voice-captions-status-text" class="voice-captions-status-text"></span>
    <div class="voice-captions-status-actions">
      <button id="voice-captions-retry" type="button" class="voice-captions-retry-btn" data-i18n="captions.retry" hidden>Retry</button>
      <button id="voice-captions-dismiss" type="button" class="voice-captions-dismiss-btn" aria-label="Dismiss caption notice" data-i18n-aria-label="captions.dismissAria" title="Dismiss caption notice" data-i18n-title="captions.dismissAria">×</button>
    </div>
  </div>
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
    statusBar: doc.getElementById('voice-captions-status'),
    statusText: doc.getElementById('voice-captions-status-text'),
    retryBtn: doc.getElementById('voice-captions-retry'),
    dismissBtn: doc.getElementById('voice-captions-dismiss'),
  };
}

export const CAPTION_HOLD_MS = 6_000;
export const CAPTION_FADE_LEAD_MS = 900;
export const MAX_CAPTION_LINES = 3;
export const MAX_TRANSCRIPT_ENTRIES = 500;

export function formatTranscriptTimestamp(timestampMs) {
  const date = new Date(Number.isFinite(timestampMs) ? timestampMs : Date.now());
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function buildTranscriptFilename(timestampMs = Date.now()) {
  const date = new Date(Number.isFinite(timestampMs) ? timestampMs : Date.now());
  const yyyy = date.getFullYear();
  const mo = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mi = String(date.getMinutes()).padStart(2, '0');
  return `coco-transcript-${yyyy}${mo}${dd}-${hh}${mi}.txt`;
}

export function formatTranscriptText(
  entries,
  {
    t = (key, vars = {}) =>
      key === 'activeSpeakers.spotlightTag' ? `Spotlight · ${vars.name}` : key,
    localizeSpot = (spot) => ({ name: spot?.name ?? '' }),
    spotlightById = null,
    formatTime = formatTranscriptTimestamp,
  } = {},
) {
  if (!Array.isArray(entries) || entries.length === 0) return '';
  return entries
    .map((entry) => {
      const time = entry.formattedTime || formatTime(entry.timestamp);
      const name = String(entry.name ?? '');
      let tag = '';
      if (entry.spotlightZoneId && spotlightById?.has?.(entry.spotlightZoneId)) {
        const zone = spotlightById.get(entry.spotlightZoneId);
        const venueName = String(localizeSpot(zone)?.name ?? '');
        tag = t('activeSpeakers.spotlightTag', { name: venueName });
      } else if (entry.spotlightTag) {
        tag = String(entry.spotlightTag);
      }
      return tag ? `[${time}] ${name} (${tag}): ${entry.text}` : `[${time}] ${name}: ${entry.text}`;
    })
    .join('\n');
}

export function downloadTranscriptFile(
  text,
  filename = buildTranscriptFilename(),
  {
    doc = typeof document !== 'undefined' ? document : null,
    urlApi = typeof URL !== 'undefined' ? URL : null,
  } = {},
) {
  if (!text || !doc?.createElement || typeof urlApi?.createObjectURL !== 'function') {
    return false;
  }
  const blob = new Blob([`${text}\n`], { type: 'text/plain;charset=utf-8' });
  const objectUrl = urlApi.createObjectURL(blob);
  const link = doc.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  if (link.style) {
    link.style.display = 'none';
  }
  doc.body?.append?.(link);
  try {
    link.click?.();
    return true;
  } finally {
    link.remove?.();
    if (typeof urlApi.revokeObjectURL === 'function') {
      urlApi.revokeObjectURL(objectUrl);
    }
  }
}

/**
 * Coordinates the bottom-centered `#voice-captions-tray` subtitle overlay and
 * the expandable `#voice-transcript-drawer` session log.
 * Displays up to three live attributed lines from audible speakers, retains up
 * to 500 finalized session lines locally, filters against local quietMode /
 * blockedPeers / per-peer mute (while still allowing muted-speaker listeners to
 * read captions), fades each live line out after 6 s of silence, and politely
 * announces finalized captions via an aria-live region.
 */
export function createLiveCaptionsHudController({
  tray,
  list,
  liveRegion = null,
  statusBar = null,
  statusText = null,
  retryBtn = null,
  dismissBtn = null,
  drawer = null,
  drawerList = null,
  drawerEmpty = null,
  drawerInterim = null,
  drawerError = null,
  drawerCopyBtn = null,
  drawerDownloadBtn = null,
  drawerClearBtn = null,
  drawerCloseBtn = null,
  drawerLanguageSelect = null,
  drawerStatus = null,
  trayToggleBtn = null,
  trayToggleCount = null,
  pillBtn = null,
  pillCount = null,
  getSelf,
  others,
  getVoice = () => null,
  blockedPeers = null,
  isQuietMode = () => false,
  isEnabled = () => false,
  getLanguage = () => CAPTION_LANGUAGE_AUTO,
  t = (key) => key,
  getLocale = () => 'en',
  localizeSpot = (spot) => ({ name: spot?.name ?? '' }),
  zones = DEFAULT_PRIVATE_VOICE_ZONES,
  spotlightZones = DEFAULT_SPOTLIGHT_VOICE_ZONES,
  holdMs = CAPTION_HOLD_MS,
  fadeLeadMs = CAPTION_FADE_LEAD_MS,
  maxLines = MAX_CAPTION_LINES,
  maxTranscriptEntries = MAX_TRANSCRIPT_ENTRIES,
  now = () => Date.now(),
  setTimer = (fn, delay) => setTimeout(fn, delay),
  clearTimer = (id) => clearTimeout(id),
  formatTime = formatTranscriptTimestamp,
  copyText = null,
  downloadText = null,
  onAnnounce = null,
  onRestoreFocus = null,
  doc = typeof document !== 'undefined' ? document : null,
} = {}) {
  // Map<peerId, { id, text, isFinal, updatedAt, expiresAt, spotlightZoneId }>
  const entries = new Map();
  // Array<{ seq, id, name, color, timestamp, formattedTime, text, spotlightZoneId, spotlightTag }>
  const transcript = [];
  const spotlightById = new Map();
  for (const zone of spotlightZones ?? []) {
    if (zone?.id) spotlightById.set(zone.id, zone);
  }

  let expiryTimer = null;
  let statusTimer = null;
  let lastRenderKey = '';
  let lastInterimRenderKey = '';
  let lastAnnouncement = '';
  let drawerOpen = false;
  let languageError = '';
  let captureStatus = null;
  let noticeDismissed = false;
  let lastCaptureAnnouncementKey = '';
  let nextTranscriptSeq = 0;
  let transcriptRevision = 0;
  let visibleTranscriptCount = 0;
  let renderedTranscriptRevision = -1;
  let renderedLocale = '';
  let drawerListDirty = true;
  let pendingAppends = [];
  let pendingPrunes = 0;
  let renderedSeqs = [];

  function cancelExpiryTimer() {
    if (expiryTimer !== null) {
      clearTimer(expiryTimer);
      expiryTimer = null;
    }
  }

  function cancelStatusTimer() {
    if (statusTimer !== null) {
      clearTimer(statusTimer);
      statusTimer = null;
    }
  }

  function scheduleNextTick(nextWakeAt, currentNow) {
    cancelExpiryTimer();
    if (!Number.isFinite(nextWakeAt)) return;
    const delay = Math.max(0, Math.ceil(nextWakeAt - currentNow));
    expiryTimer = setTimer(() => {
      expiryTimer = null;
      sync({ checkFilters: false });
    }, delay);
  }

  function getDrawerFocusCandidates() {
    return [drawerCloseBtn, drawerLanguageSelect, drawerList];
  }

  function getClosedFocusCandidates() {
    return [pillBtn, trayToggleBtn, retryBtn, dismissBtn];
  }

  function clearTrayRender({ candidates = [], fallback = onRestoreFocus } = {}) {
    setElementHidden(tray, true, { doc, candidates, fallback });
    if (list && (lastRenderKey !== '' || list.children?.length > 0)) {
      list.replaceChildren();
    }
    setElementHidden(statusBar, true, { doc, candidates, fallback });
    lastRenderKey = '';
  }

  function hasActiveStatusNotice() {
    if (noticeDismissed || !captureStatus) return false;
    return (
      captureStatus.status === 'fatal' ||
      captureStatus.status === 'retrying' ||
      captureStatus.status === 'unsupported'
    );
  }

  function resolveCaptureStatusMessage(info) {
    if (!info) return '';
    if (info.status === 'unsupported') {
      return t('hud.liveCaptionsUnsupportedCapture');
    }
    if (info.status === 'retrying') {
      return t('captions.retrying', {
        attempt: info.retryAttempt || 1,
        max: info.maxRetries || 4,
      });
    }
    if (info.status === 'fatal') {
      const code = info.errorCode || '';
      if (code === 'not-allowed') return t('captions.errorNotAllowed');
      if (code === 'service-not-allowed') return t('captions.errorServiceNotAllowed');
      if (code === 'language-not-supported') {
        const langTag = resolveCaptionLocale(getLocale?.(), getLanguage?.());
        return t('captions.errorLanguageNotSupported', { lang: langTag });
      }
      if (code === 'network') return t('captions.errorNetwork');
      if (code === 'audio-capture') return t('captions.errorAudioCapture');
      return t('captions.errorGeneric');
    }
    return '';
  }

  function renderStatusBar({ candidates = [], fallback = onRestoreFocus } = {}) {
    if (!statusBar) return false;
    const visible = Boolean(isEnabled()) && !isQuietMode() && hasActiveStatusNotice();
    setElementHidden(statusBar, !visible, { doc, candidates, fallback });
    if (!visible) {
      if (statusBar.dataset) delete statusBar.dataset.state;
      if (statusText) statusText.textContent = '';
      setElementHidden(retryBtn, true, { doc, candidates, fallback });
      return false;
    }
    if (statusBar.dataset) statusBar.dataset.state = captureStatus.status;
    if (statusText) statusText.textContent = resolveCaptureStatusMessage(captureStatus);
    if (retryBtn) {
      setElementHidden(retryBtn, captureStatus.status === 'unsupported', {
        doc,
        candidates: [dismissBtn, ...candidates],
        fallback,
      });
      retryBtn.textContent = t('captions.retry');
    }
    if (dismissBtn) {
      const dismissAria = t('captions.dismissAria');
      dismissBtn.setAttribute('aria-label', dismissAria);
      dismissBtn.setAttribute('title', dismissAria);
    }
    return true;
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

  function isTranscriptEntryVisible(entry) {
    if (!entry) return false;
    const self = getSelf?.() ?? null;
    if (self && entry.id === self.id) return true;
    if (blockedPeers?.has?.(entry.id)) return false;
    const voice = getVoice?.() ?? null;
    if (voice?.isPeerMuted?.(entry.id)) return false;
    return true;
  }

  function getVisibleTranscript() {
    return transcript.filter(isTranscriptEntryVisible);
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

  function resolveSpotlightTag(spotlightZone, spotlightMode = null) {
    if (spotlightMode === 'megaphone') {
      return t('activeSpeakers.megaphoneTag');
    }
    if (spotlightMode === 'spotlight') {
      return t('activeSpeakers.guestSpotlightTag');
    }
    if (!spotlightZone) return '';
    const venueName = String(localizeSpot(spotlightZone)?.name ?? '');
    return t('activeSpeakers.spotlightTag', { name: venueName });
  }

  function announceLive(message) {
    if (!liveRegion || !message) return;
    if (message === lastAnnouncement) {
      liveRegion.textContent = '';
    }
    lastAnnouncement = message;
    liveRegion.textContent = message;
  }

  function announceFinal(displayName, spotlightTag, text) {
    if (!liveRegion || !text) return;
    const announcement = spotlightTag
      ? t('captions.announceSpotlight', { name: displayName, tag: spotlightTag, text })
      : t('captions.announce', { name: displayName, text });
    announceLive(announcement);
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

    const tag = resolveSpotlightTag(spotlightZone, entry.spotlightMode);
    if (tag) {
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

  function buildTranscriptRow(entry) {
    const row = doc.createElement('div');
    row.className = 'voice-transcript-entry';
    row.dataset.peerId = entry.id;

    const timeEl = doc.createElement('span');
    timeEl.className = 'voice-transcript-time';
    timeEl.textContent = entry.formattedTime || formatTime(entry.timestamp);

    const dot = doc.createElement('span');
    dot.className = 'voice-caption-dot voice-transcript-dot';
    dot.setAttribute('aria-hidden', 'true');
    if (entry.color) {
      dot.style.setProperty('--avatar-color', entry.color);
    }

    const body = doc.createElement('div');
    body.className = 'voice-transcript-body';

    const nameEl = doc.createElement('span');
    nameEl.className = 'voice-caption-name';
    nameEl.textContent = String(entry.name ?? '');
    body.append(nameEl);

    const spotlightZone = entry.spotlightZoneId ? spotlightById.get(entry.spotlightZoneId) : null;
    const tag = spotlightZone ? resolveSpotlightTag(spotlightZone) : entry.spotlightTag || '';
    if (tag) {
      const stageEl = doc.createElement('span');
      stageEl.className = 'voice-caption-spotlight';
      stageEl.textContent = tag;
      body.append(stageEl);
    }

    const textEl = doc.createElement('span');
    textEl.className = 'voice-transcript-text';
    textEl.textContent = entry.text;
    body.append(textEl);

    row.append(timeEl, dot, body);
    return row;
  }

  function setDrawerStatusMessage(message) {
    if (!drawerStatus) return;
    cancelStatusTimer();
    drawerStatus.textContent = message;
    drawerStatus.hidden = !message;
    if (message) {
      statusTimer = setTimer(() => {
        statusTimer = null;
        if (drawerStatus) {
          drawerStatus.textContent = '';
          drawerStatus.hidden = true;
        }
      }, 2_400);
    }
  }

  function syncTranscriptControls(count) {
    const hasEntries = count > 0;

    if (trayToggleBtn) {
      trayToggleBtn.setAttribute('aria-expanded', String(drawerOpen));
    }
    if (trayToggleCount) {
      trayToggleCount.textContent = String(count);
      trayToggleCount.hidden = !hasEntries;
    }
    if (pillBtn) {
      pillBtn.setAttribute('aria-expanded', String(drawerOpen));
    }
    if (pillCount) {
      pillCount.textContent = String(count);
      pillCount.hidden = !hasEntries;
    }
    const drawerFocusCandidates = getDrawerFocusCandidates();
    setElementDisabled(drawerCopyBtn, !hasEntries, { doc, candidates: drawerFocusCandidates });
    setElementDisabled(drawerDownloadBtn, !hasEntries, { doc, candidates: drawerFocusCandidates });
    setElementDisabled(drawerClearBtn, !hasEntries, { doc, candidates: drawerFocusCandidates });
  }

  function renderDrawer(visibleLiveItems, visibleTranscript, visibleCount) {
    const captionsActive = Boolean(isEnabled()) && !isQuietMode();
    syncTranscriptControls(visibleCount);

    if (drawerError) {
      drawerError.textContent = languageError;
      drawerError.hidden = !languageError;
    }

    if (!captionsActive) {
      setElementHidden(drawer, true, { doc, fallback: onRestoreFocus });
      setElementHidden(pillBtn, true, { doc, fallback: onRestoreFocus });
      return;
    }

    const shouldShowDrawer = Boolean(drawer && drawerOpen);
    const shouldShowPill = !drawerOpen && visibleLiveItems.length === 0 && !hasActiveStatusNotice();

    // Unhide the destination surface before hiding the outgoing one so focus transfers cleanly.
    if (shouldShowDrawer && drawer) {
      drawer.hidden = false;
    }
    if (shouldShowPill && pillBtn) {
      pillBtn.hidden = false;
    }

    if (pillBtn && !shouldShowPill) {
      const pillCandidates = shouldShowDrawer
        ? getDrawerFocusCandidates()
        : [trayToggleBtn, retryBtn, dismissBtn];
      setElementHidden(pillBtn, true, {
        doc,
        candidates: pillCandidates,
        fallback: onRestoreFocus,
      });
    }

    if (!drawer) return;
    if (!shouldShowDrawer) {
      setElementHidden(drawer, true, {
        doc,
        candidates: getClosedFocusCandidates(),
        fallback: onRestoreFocus,
      });
      return;
    }

    if (drawerEmpty) {
      drawerEmpty.hidden = visibleCount > 0;
    }

    if (drawerList && doc) {
      const locale = getLocale();
      const needsFullRebuild = drawerListDirty || renderedLocale !== locale;
      const needsUpdate = needsFullRebuild || renderedTranscriptRevision !== transcriptRevision;
      if (needsUpdate) {
        const prevScrollHeight = drawerList.scrollHeight;
        const prevClientHeight = drawerList.clientHeight;
        const prevScrollTop = drawerList.scrollTop;
        const wasNearBottom =
          typeof prevScrollHeight === 'number' &&
          typeof prevClientHeight === 'number' &&
          typeof prevScrollTop === 'number'
            ? prevScrollHeight - prevClientHeight - prevScrollTop <= 28
            : true;

        const canIncrementalPrune =
          pendingPrunes === 0 ||
          (typeof drawerList.removeChild === 'function' && 'firstElementChild' in drawerList);
        const canIncrementalAppend =
          pendingAppends.length === 0 || typeof drawerList.append === 'function';

        let didIncremental = false;
        if (!needsFullRebuild && canIncrementalPrune && canIncrementalAppend) {
          let prunedOk = true;
          let removedCount = 0;
          for (let i = 0; i < pendingPrunes; i++) {
            const first = drawerList.firstElementChild;
            if (!first) {
              prunedOk = false;
              break;
            }
            drawerList.removeChild(first);
            removedCount += 1;
          }
          if (prunedOk) {
            if (removedCount > 0) {
              renderedSeqs.splice(0, removedCount);
            }
            if (pendingAppends.length > 0) {
              const nodes = pendingAppends.map((entry) => buildTranscriptRow(entry));
              drawerList.append(...nodes);
              for (const entry of pendingAppends) {
                renderedSeqs.push(entry.seq);
              }
            }
            didIncremental = true;
          }
        }

        if (!didIncremental) {
          const resolvedVisible = visibleTranscript ?? getVisibleTranscript();
          visibleTranscriptCount = resolvedVisible.length;
          if (drawerEmpty) {
            drawerEmpty.hidden = visibleTranscriptCount > 0;
          }
          const nodes = resolvedVisible.map((entry) => buildTranscriptRow(entry));
          drawerList.replaceChildren(...nodes);
          renderedSeqs = resolvedVisible.map((entry) => entry.seq);
        }

        pendingAppends = [];
        pendingPrunes = 0;
        drawerListDirty = false;
        renderedLocale = locale;
        renderedTranscriptRevision = transcriptRevision;

        if (wasNearBottom) {
          const nextScrollHeight = drawerList.scrollHeight;
          if (typeof nextScrollHeight === 'number') {
            drawerList.scrollTop = nextScrollHeight;
          }
        }
      }
    }

    if (drawerInterim && doc) {
      const activeInterims = visibleLiveItems.filter((item) => !item.entry.isFinal);
      const latestInterim =
        activeInterims.length > 0 ? activeInterims[activeInterims.length - 1] : null;
      if (!latestInterim) {
        drawerInterim.hidden = true;
        if (lastInterimRenderKey !== '') {
          drawerInterim.replaceChildren();
          lastInterimRenderKey = '';
        }
      } else {
        const interimKey = `${latestInterim.entry.id}:${latestInterim.entry.updatedAt}:${latestInterim.peer.name ?? ''}:${latestInterim.entry.text}`;
        drawerInterim.hidden = false;
        if (interimKey !== lastInterimRenderKey) {
          lastInterimRenderKey = interimKey;
          const row = doc.createElement('div');
          row.className = 'voice-transcript-entry is-interim';
          const timeEl = doc.createElement('span');
          timeEl.className = 'voice-transcript-time is-live';
          timeEl.textContent = formatTime(latestInterim.entry.updatedAt);
          const dot = doc.createElement('span');
          dot.className = 'voice-caption-dot voice-transcript-dot is-live';
          dot.setAttribute('aria-hidden', 'true');
          if (latestInterim.peer.color) {
            dot.style.setProperty('--avatar-color', latestInterim.peer.color);
          }
          const body = doc.createElement('div');
          body.className = 'voice-transcript-body';
          const nameEl = doc.createElement('span');
          nameEl.className = 'voice-caption-name';
          nameEl.textContent = String(latestInterim.peer.name ?? '');
          const textEl = doc.createElement('span');
          textEl.className = 'voice-caption-text is-interim';
          textEl.textContent = latestInterim.entry.text;
          body.append(nameEl, textEl);
          row.append(timeEl, dot, body);
          drawerInterim.replaceChildren(row);
        }
      }
    }
  }

  function renderTray(visibleItems) {
    if (!tray || !list || !doc) return;
    const captionsActive = Boolean(isEnabled()) && !isQuietMode();
    const statusVisible = Boolean(statusBar) && captionsActive && hasActiveStatusNotice();
    const willShowDrawer = Boolean(drawer && drawerOpen);
    if ((visibleItems.length === 0 && !statusVisible) || willShowDrawer) {
      let candidates = [];
      if (willShowDrawer) {
        drawer.hidden = false;
        candidates = getDrawerFocusCandidates();
      } else if (captionsActive && pillBtn) {
        pillBtn.hidden = false;
        candidates = [pillBtn];
      }
      clearTrayRender({ candidates });
      renderStatusBar({ candidates });
      return;
    }

    tray.hidden = false;
    if (visibleItems.length === 0) {
      if (lastRenderKey !== '' || list.children?.length > 0) {
        list.replaceChildren();
        lastRenderKey = '';
      }
      renderStatusBar({ candidates: [trayToggleBtn, retryBtn, dismissBtn] });
      return;
    }

    const locale = getLocale();
    const renderKey = `${locale}|${visibleItems
      .map(
        ({ peer, entry, spotlightZone, fading }) =>
          `${entry.id}:${peer.name ?? ''}:${peer.color ?? ''}:${spotlightZone?.id ?? ''}:${entry.isFinal ? 1 : 0}:${fading ? 1 : 0}:${entry.text}`,
      )
      .join('\n')}`;

    if (renderKey !== lastRenderKey) {
      lastRenderKey = renderKey;
      const nodes = visibleItems.map((item) => buildCaptionLine(item));
      list.replaceChildren(...nodes);
    }
    renderStatusBar({ candidates: [trayToggleBtn, retryBtn, dismissBtn] });
  }

  function sync({ checkFilters = true } = {}) {
    let visibleTranscript = null;
    if (checkFilters) {
      visibleTranscript = getVisibleTranscript();
      visibleTranscriptCount = visibleTranscript.length;
      if (drawerOpen && !drawerListDirty) {
        if (
          visibleTranscript.length !== renderedSeqs.length ||
          visibleTranscript.some((entry, index) => entry.seq !== renderedSeqs[index])
        ) {
          drawerListDirty = true;
          pendingAppends = [];
          pendingPrunes = 0;
          transcriptRevision += 1;
        }
      }
    }
    if (!isEnabled() || isQuietMode()) {
      entries.clear();
      cancelExpiryTimer();
      clearTrayRender();
      renderDrawer([], visibleTranscript, visibleTranscriptCount);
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
    renderTray(trimmed);
    renderDrawer(trimmed, visibleTranscript, visibleTranscriptCount);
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
    const spotlightMode =
      packet.spotlightMode === 'megaphone' || packet.spotlightMode === 'spotlight'
        ? packet.spotlightMode
        : null;

    entries.set(packet.id, {
      id: packet.id,
      text,
      isFinal,
      updatedAt: currentNow,
      expiresAt: currentNow + holdMs,
      spotlightZoneId,
      spotlightMode,
    });

    if (isFinal) {
      const spotlightZone = resolveSpotlightZone(peer, spotlightZoneId);
      const spotlightTag = resolveSpotlightTag(spotlightZone, spotlightMode);
      const entry = {
        seq: ++nextTranscriptSeq,
        id: packet.id,
        name: String(peer.name ?? ''),
        color: String(peer.color ?? ''),
        timestamp: currentNow,
        formattedTime: formatTime(currentNow),
        text,
        spotlightZoneId: spotlightZone?.id ?? spotlightZoneId,
        spotlightTag,
      };
      transcript.push(entry);
      visibleTranscriptCount += 1;
      transcriptRevision += 1;
      const trackIncremental = drawerOpen && Boolean(drawerList) && !drawerListDirty;
      if (trackIncremental) {
        pendingAppends.push(entry);
      } else {
        drawerListDirty = true;
        pendingAppends = [];
        pendingPrunes = 0;
      }
      if (transcript.length > maxTranscriptEntries) {
        const pruned = transcript.splice(0, transcript.length - maxTranscriptEntries);
        let prunedVisible = 0;
        for (const item of pruned) {
          if (isTranscriptEntryVisible(item)) {
            prunedVisible += 1;
          }
        }
        visibleTranscriptCount = Math.max(0, visibleTranscriptCount - prunedVisible);
        if (trackIncremental) {
          if (pendingPrunes + prunedVisible > renderedSeqs.length) {
            drawerListDirty = true;
            pendingAppends = [];
            pendingPrunes = 0;
          } else {
            pendingPrunes += prunedVisible;
          }
        }
      }
      announceFinal(String(peer.name ?? ''), spotlightTag, text);
    }

    sync({ checkFilters: false });
    return true;
  }

  function handlePeerLeft(id) {
    if (!id || !entries.has(id)) return;
    entries.delete(id);
    sync({ checkFilters: false });
  }

  function setDrawerOpen(nextOpen) {
    const open = Boolean(nextOpen);
    if (drawerOpen === open) return drawerOpen;
    drawerOpen = open;
    lastRenderKey = '';
    lastInterimRenderKey = '';
    drawerListDirty = true;
    pendingAppends = [];
    pendingPrunes = 0;
    sync();
    if (drawerOpen && drawer && !drawer.hidden && doc && !drawer.contains?.(doc.activeElement)) {
      for (const candidate of getDrawerFocusCandidates()) {
        if (focusElement(candidate, { doc })) break;
      }
    }
    return drawerOpen;
  }

  function setLanguageError(message = '') {
    languageError = typeof message === 'string' ? message.trim() : '';
    if (drawerError) {
      drawerError.textContent = languageError;
      drawerError.hidden = !languageError;
    }
  }

  function setCaptureStatus(info) {
    const prevStatus = captureStatus?.status ?? 'idle';
    const nextStatus = info?.status ?? 'idle';
    const next = info ? { ...info, status: nextStatus } : null;
    const isNoticeState =
      nextStatus === 'fatal' || nextStatus === 'retrying' || nextStatus === 'unsupported';

    if (isNoticeState) {
      const announcementKey = `${nextStatus}:${next.errorCode ?? ''}:${next.retryAttempt ?? 0}:${next.exhausted ? 1 : 0}`;
      if (announcementKey !== lastCaptureAnnouncementKey) {
        noticeDismissed = false;
        lastCaptureAnnouncementKey = announcementKey;
        if (isEnabled() && !isQuietMode()) {
          const msg = resolveCaptureStatusMessage(next);
          if (msg) announceLive(msg);
        }
      }
      captureStatus = next;
    } else if (nextStatus === 'active') {
      const wasBroken = prevStatus === 'fatal' || prevStatus === 'retrying';
      captureStatus = null;
      noticeDismissed = false;
      lastCaptureAnnouncementKey = '';
      if (wasBroken && isEnabled() && !isQuietMode()) {
        announceLive(t('captions.recovered'));
      }
    } else if (captureStatus?.status !== 'unsupported' || !isEnabled()) {
      captureStatus = null;
      lastCaptureAnnouncementKey = '';
    }
    sync({ checkFilters: false });
  }

  function dismissNotice() {
    noticeDismissed = true;
    sync({ checkFilters: false });
  }

  function clearDismissedNotice() {
    noticeDismissed = false;
    lastCaptureAnnouncementKey = '';
  }

  function formatCurrentTranscript() {
    return formatTranscriptText(getVisibleTranscript(), {
      t,
      localizeSpot,
      spotlightById,
      formatTime,
    });
  }

  async function copyTranscript() {
    const content = formatCurrentTranscript();
    if (!content) return false;
    const copier =
      typeof copyText === 'function' ? copyText : (value) => copyTextToClipboard(value, { doc });
    const ok = Boolean(await copier(content));
    const msg = t(ok ? 'captions.transcriptCopied' : 'captions.transcriptCopyFailed');
    setDrawerStatusMessage(msg);
    onAnnounce?.(msg);
    return ok;
  }

  function downloadTranscript() {
    const content = formatCurrentTranscript();
    if (!content) return false;
    const filename = buildTranscriptFilename(now());
    const downloader =
      typeof downloadText === 'function'
        ? downloadText
        : (value, name) => downloadTranscriptFile(value, name, { doc });
    const ok = Boolean(downloader(content, filename));
    if (ok) {
      const msg = t('captions.transcriptDownloaded');
      setDrawerStatusMessage(msg);
      onAnnounce?.(msg);
    }
    return ok;
  }

  function clearTranscript() {
    if (transcript.length === 0) return false;
    transcript.length = 0;
    visibleTranscriptCount = 0;
    transcriptRevision += 1;
    drawerListDirty = true;
    pendingAppends = [];
    pendingPrunes = 0;
    renderedSeqs = [];
    const msg = t('captions.transcriptCleared');
    setDrawerStatusMessage(msg);
    onAnnounce?.(msg);
    sync();
    return true;
  }

  function refreshLocale() {
    if (tray) {
      tray.setAttribute('aria-label', t('captions.regionAria'));
    }
    if (drawer) {
      drawer.setAttribute('aria-label', t('captions.transcriptRegionAria'));
    }
    if (drawerList) {
      drawerList.setAttribute('aria-label', t('captions.transcriptRegionAria'));
    }
    if (drawerCopyBtn) {
      const label = t('captions.transcriptCopy');
      drawerCopyBtn.setAttribute('aria-label', label);
      drawerCopyBtn.setAttribute('title', label);
    }
    if (drawerDownloadBtn) {
      const label = t('captions.transcriptDownload');
      drawerDownloadBtn.setAttribute('aria-label', label);
      drawerDownloadBtn.setAttribute('title', label);
    }
    if (drawerClearBtn) {
      const label = t('captions.transcriptClear');
      drawerClearBtn.setAttribute('aria-label', label);
      drawerClearBtn.setAttribute('title', label);
    }
    if (drawerCloseBtn) {
      const label = t('captions.transcriptCloseAria');
      drawerCloseBtn.setAttribute('aria-label', label);
      drawerCloseBtn.setAttribute('title', label);
    }
    if (trayToggleBtn) {
      const label = t('captions.transcriptOpenAria');
      trayToggleBtn.setAttribute('aria-label', label);
      trayToggleBtn.setAttribute('title', label);
    }
    if (pillBtn) {
      pillBtn.setAttribute('title', t('captions.transcriptOpenAria'));
    }
    lastRenderKey = '';
    lastInterimRenderKey = '';
    renderedLocale = '';
    drawerListDirty = true;
    pendingAppends = [];
    pendingPrunes = 0;
    sync();
  }

  function reset() {
    entries.clear();
    transcript.length = 0;
    drawerOpen = false;
    languageError = '';
    captureStatus = null;
    noticeDismissed = false;
    lastCaptureAnnouncementKey = '';
    lastAnnouncement = '';
    lastInterimRenderKey = '';
    transcriptRevision += 1;
    visibleTranscriptCount = 0;
    renderedTranscriptRevision = -1;
    renderedLocale = '';
    drawerListDirty = true;
    pendingAppends = [];
    pendingPrunes = 0;
    renderedSeqs = [];
    cancelExpiryTimer();
    cancelStatusTimer();
    clearTrayRender();
    setElementHidden(drawer, true, { doc, fallback: onRestoreFocus });
    if (drawerList) drawerList.replaceChildren();
    if (drawerInterim) {
      drawerInterim.hidden = true;
      drawerInterim.replaceChildren();
    }
    if (drawerError) {
      drawerError.hidden = true;
      drawerError.textContent = '';
    }
    if (drawerStatus) {
      drawerStatus.hidden = true;
      drawerStatus.textContent = '';
    }
    setElementHidden(pillBtn, true, { doc, fallback: onRestoreFocus });
    if (liveRegion) liveRegion.textContent = '';
    syncTranscriptControls(0);
  }

  return {
    handleCaption,
    handlePeerLeft,
    sync,
    refreshLocale,
    reset,
    setDrawerOpen,
    isDrawerOpen: () => drawerOpen,
    setLanguageError,
    setCaptureStatus,
    dismissNotice,
    clearDismissedNotice,
    getTranscript: () => getVisibleTranscript().map((entry) => ({ ...entry })),
    formatTranscript: formatCurrentTranscript,
    copyTranscript,
    downloadTranscript,
    clearTranscript,
    get lineCount() {
      return entries.size;
    },
    get transcriptCount() {
      return getVisibleTranscript().length;
    },
  };
}

const VOICE_TRANSCRIPT_DRAWER_HTML = `<section id="voice-transcript-drawer" class="voice-transcript-drawer plaque" role="region" aria-label="Live voice captions transcript" data-i18n-aria-label="captions.transcriptRegionAria" hidden>
  <header class="voice-transcript-header">
    <div class="voice-transcript-title-group">
      <div class="voice-transcript-heading">
        <span class="voice-transcript-live-dot" aria-hidden="true"></span>
        <h2 class="voice-transcript-title" data-i18n="captions.transcript">Transcript</h2>
      </div>
      <div class="voice-transcript-lang-field">
        <label for="voice-transcript-language" class="voice-transcript-lang-label" data-i18n="hud.captionLanguage">Spoken language</label>
        <select id="voice-transcript-language" name="voice-transcript-language" class="voice-transcript-lang-select">
          <option value="auto" data-i18n="hud.captionLanguageAuto">Auto (follow UI language)</option>
          <option value="en-US">English (en-US)</option>
          <option value="ko-KR">Korean (ko-KR)</option>
          <option value="es-ES">Spanish (es-ES)</option>
          <option value="es-MX">Spanish (es-MX)</option>
          <option value="ja-JP">Japanese (ja-JP)</option>
          <option value="zh-CN">Chinese (zh-CN)</option>
          <option value="fr-FR">French (fr-FR)</option>
          <option value="de-DE">German (de-DE)</option>
          <option value="pt-BR">Portuguese (pt-BR)</option>
        </select>
      </div>
    </div>
    <div class="voice-transcript-actions">
      <button id="voice-transcript-copy" type="button" class="voice-transcript-action-btn" aria-label="Copy" data-i18n-aria-label="captions.transcriptCopy" title="Copy" data-i18n-title="captions.transcriptCopy" disabled>
        <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-copy"/></svg>
        <span data-i18n="captions.transcriptCopy">Copy</span>
      </button>
      <button id="voice-transcript-download" type="button" class="voice-transcript-action-btn" aria-label="Download .txt" data-i18n-aria-label="captions.transcriptDownload" title="Download .txt" data-i18n-title="captions.transcriptDownload" disabled>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0-4-4m4 4 4-4M4 19h16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>
        <span data-i18n="captions.transcriptDownload">Download .txt</span>
      </button>
      <button id="voice-transcript-clear" type="button" class="voice-transcript-action-btn" aria-label="Clear" data-i18n-aria-label="captions.transcriptClear" title="Clear" data-i18n-title="captions.transcriptClear" disabled>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16m-2 0-1 12a2 2 0 0 1-2 1.8H9A2 2 0 0 1 7 19L6 7m3-3h6a1 1 0 0 1 1 1v2H8V5a1 1 0 0 1 1-1Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
        <span data-i18n="captions.transcriptClear">Clear</span>
      </button>
      <span class="voice-transcript-divider" aria-hidden="true"></span>
      <button id="voice-transcript-close" type="button" class="voice-transcript-close-btn" aria-label="Collapse transcript" data-i18n-aria-label="captions.transcriptCloseAria" title="Collapse transcript" data-i18n-title="captions.transcriptCloseAria">
        <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-chevron-down"/></svg>
      </button>
    </div>
  </header>
  <p id="voice-transcript-error" class="voice-transcript-error" hidden></p>
  <p id="voice-transcript-status" class="voice-transcript-status" hidden></p>
  <div class="voice-transcript-body-wrap">
    <p id="voice-transcript-empty" class="voice-transcript-empty" data-i18n="captions.transcriptEmpty">Finalized captions from this session will appear here.</p>
    <div id="voice-transcript-list" class="voice-transcript-list" role="log" aria-live="off" tabindex="0" aria-label="Live voice captions transcript" data-i18n-aria-label="captions.transcriptRegionAria"></div>
  </div>
  <div id="voice-transcript-interim" class="voice-transcript-interim" hidden></div>
</section>
<button id="voice-transcript-pill" type="button" class="voice-transcript-pill plaque" aria-expanded="false" aria-controls="voice-transcript-drawer" title="Open live captions transcript" data-i18n-title="captions.transcriptOpenAria" hidden>
  <span class="voice-transcript-live-dot" aria-hidden="true"></span>
  <span data-i18n="captions.transcript">Transcript</span>
  <span id="voice-transcript-pill-count" class="voice-transcript-count" aria-hidden="true" hidden>0</span>
  <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-chevron-up"/></svg>
</button>`;

const VOICE_CAPTIONS_TRAY_ACTIONS_HTML = `<div class="voice-captions-tray-actions">
  <button id="voice-captions-transcript-toggle" type="button" class="voice-captions-transcript-btn" aria-expanded="false" aria-controls="voice-transcript-drawer" aria-label="Open live captions transcript" data-i18n-aria-label="captions.transcriptOpenAria" title="Open live captions transcript" data-i18n-title="captions.transcriptOpenAria">
    <span data-i18n="captions.transcript">Transcript</span>
    <span id="voice-captions-transcript-count" class="voice-transcript-count" aria-hidden="true" hidden>0</span>
    <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-chevron-up"/></svg>
  </button>
</div>`;

function mountTranscriptDrawer(tray, doc) {
  if (!doc || typeof doc.createElement !== 'function') return false;
  let mountedAny = false;
  if (!doc.getElementById?.('voice-transcript-drawer')) {
    const parent = tray?.parentElement ?? doc.querySelector?.('.hud-bottom-center') ?? null;
    if (parent) {
      const template = doc.createElement('template');
      template.innerHTML = VOICE_TRANSCRIPT_DRAWER_HTML;
      const fragment = template.content;
      if (tray && tray.parentElement === parent) {
        parent.insertBefore(fragment, tray);
      } else {
        parent.append(fragment);
      }
      mountedAny = true;
    }
  }
  if (tray && !doc.getElementById?.('voice-captions-transcript-toggle')) {
    const actionsTemplate = doc.createElement('template');
    actionsTemplate.innerHTML = VOICE_CAPTIONS_TRAY_ACTIONS_HTML;
    tray.append(actionsTemplate.content);
    mountedAny = true;
  }
  return mountedAny;
}

export function createLiveCaptionsSession({
  tray,
  list,
  liveRegion,
  statusBar = null,
  statusText = null,
  retryBtn = null,
  dismissBtn = null,
  getSelf,
  others,
  getVoice,
  getSocket,
  blockedPeers,
  isQuietMode,
  isEnabled,
  getLanguage = () => CAPTION_LANGUAGE_AUTO,
  getSpeechRecognition = undefined,
  onLanguageChange = null,
  onLanguageError = null,
  onCaptureError = null,
  onAnnounce = null,
  onReleaseFocus = null,
  onRestoreFocus = null,
  onMountDrawer = null,
  onOpenDrawer = null,
  onCloseDrawer = null,
  onToggleDrawer = null,
  t,
  getLocale,
  localizeSpot,
  setTimer = undefined,
  clearTimer = undefined,
  doc = typeof document !== 'undefined' ? document : null,
} = {}) {
  const mounted = mountTranscriptDrawer(tray, doc);
  const byId = (id) => doc?.getElementById?.(id) ?? null;
  const resolvedStatusBar = statusBar ?? byId('voice-captions-status');
  const resolvedStatusText = statusText ?? byId('voice-captions-status-text');
  const resolvedRetryBtn = retryBtn ?? byId('voice-captions-retry');
  const resolvedDismissBtn = dismissBtn ?? byId('voice-captions-dismiss');
  const drawer = byId('voice-transcript-drawer');
  const drawerList = byId('voice-transcript-list');
  const drawerEmpty = byId('voice-transcript-empty');
  const drawerInterim = byId('voice-transcript-interim');
  const drawerError = byId('voice-transcript-error');
  const drawerStatus = byId('voice-transcript-status');
  const drawerCopyBtn = byId('voice-transcript-copy');
  const drawerDownloadBtn = byId('voice-transcript-download');
  const drawerClearBtn = byId('voice-transcript-clear');
  const drawerCloseBtn = byId('voice-transcript-close');
  const drawerLanguageSelect = byId('voice-transcript-language');
  const trayToggleBtn = byId('voice-captions-transcript-toggle');
  const trayToggleCount = byId('voice-captions-transcript-count');
  const pillBtn = byId('voice-transcript-pill');
  const pillCount = byId('voice-transcript-pill-count');
  if (mounted) {
    onMountDrawer?.(drawer, pillBtn, trayToggleBtn);
  }

  function syncLanguageSelect(lang = getLanguage?.()) {
    if (!drawerLanguageSelect) return;
    const value = normalizeCaptionLanguage(lang);
    const hasOption = Array.from(drawerLanguageSelect.options ?? []).some(
      (opt) => opt.value === value,
    );
    if (!hasOption && value !== CAPTION_LANGUAGE_AUTO && doc?.createElement) {
      const opt = doc.createElement('option');
      opt.value = value;
      opt.textContent = value;
      drawerLanguageSelect.append(opt);
    }
    drawerLanguageSelect.value = value;
  }
  syncLanguageSelect();

  const hud = createLiveCaptionsHudController({
    tray,
    list,
    liveRegion,
    statusBar: resolvedStatusBar,
    statusText: resolvedStatusText,
    retryBtn: resolvedRetryBtn,
    dismissBtn: resolvedDismissBtn,
    drawer,
    drawerList,
    drawerEmpty,
    drawerInterim,
    drawerError,
    drawerCopyBtn,
    drawerDownloadBtn,
    drawerClearBtn,
    drawerCloseBtn,
    drawerLanguageSelect,
    drawerStatus,
    trayToggleBtn,
    trayToggleCount,
    pillBtn,
    pillCount,
    getSelf,
    others,
    getVoice,
    blockedPeers,
    isQuietMode,
    isEnabled,
    getLanguage,
    onAnnounce,
    onRestoreFocus,
    t,
    getLocale,
    localizeSpot,
    ...(setTimer ? { setTimer } : {}),
    ...(clearTimer ? { clearTimer } : {}),
    doc,
  });
  const capture = createVoiceCaptionCapture({
    ...(getSpeechRecognition ? { getSpeechRecognition } : {}),
    getLocale,
    getLanguage,
    isEnabled: () => isEnabled() && !isQuietMode(),
    isTransmitting: () =>
      Boolean(getVoice()?.transmitting) && getSocket()?.readyState === WebSocket.OPEN,
    sendCaption: ({ text, isFinal, seq }) => {
      const sock = getSocket?.();
      if (sock?.readyState !== WebSocket.OPEN) return;
      sock.send(JSON.stringify({ type: 'voice_caption', text, isFinal: Boolean(isFinal), seq }));
    },
    onStatusChange: (statusInfo) => {
      hud.setCaptureStatus(statusInfo);
    },
    onError: (event) => {
      if (event?.error === 'language-not-supported') {
        const langTag = resolveCaptionLocale(getLocale?.(), getLanguage?.());
        const msg = t('hud.captionLanguageUnsupported', { lang: langTag });
        hud.setLanguageError(msg);
        onLanguageError?.(langTag, msg);
        onAnnounce?.(msg);
      }
      onCaptureError?.(event);
    },
    ...(setTimer ? { setTimer } : {}),
    ...(clearTimer ? { clearTimer } : {}),
  });

  resolvedRetryBtn?.addEventListener?.('click', (event) => {
    hud.clearDismissedNotice();
    capture.restart();
    onReleaseFocus?.(event);
  });
  resolvedDismissBtn?.addEventListener?.('click', (event) => {
    hud.dismissNotice();
    onReleaseFocus?.(event);
  });

  trayToggleBtn?.addEventListener?.('click', (event) => {
    if (onToggleDrawer) {
      onToggleDrawer({ opener: trayToggleBtn, event });
    } else {
      hud.setDrawerOpen(!hud.isDrawerOpen());
    }
  });
  pillBtn?.addEventListener?.('click', (event) => {
    if (onOpenDrawer) {
      onOpenDrawer({ opener: pillBtn, event });
    } else {
      hud.setDrawerOpen(true);
    }
  });
  drawerCloseBtn?.addEventListener?.('click', (event) => {
    if (onCloseDrawer) {
      onCloseDrawer({ event });
    } else {
      hud.setDrawerOpen(false);
    }
  });
  drawerCopyBtn?.addEventListener?.('click', (event) => {
    void hud.copyTranscript();
    onReleaseFocus?.(event);
  });
  drawerDownloadBtn?.addEventListener?.('click', (event) => {
    hud.downloadTranscript();
    onReleaseFocus?.(event);
  });
  drawerClearBtn?.addEventListener?.('click', (event) => {
    hud.clearTranscript();
    onReleaseFocus?.(event);
  });
  drawerLanguageSelect?.addEventListener?.('change', () => {
    onLanguageChange?.(drawerLanguageSelect.value);
  });

  return {
    hud,
    capture,
    syncLanguageSelect,
    elements: { drawer, drawerList, pillBtn, trayToggleBtn },
  };
}
