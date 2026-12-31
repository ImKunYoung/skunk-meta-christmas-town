import { resolvePrivateVoiceZone, resolveSpotlightVoiceZone } from '../shared/voice.js';
import {
  isWebcamBackgroundPreset,
  WEBCAM_MAX_REMOTE_DESKTOP,
  WEBCAM_MAX_REMOTE_EXPANDED_DESKTOP,
  WEBCAM_MAX_REMOTE_EXPANDED_NARROW,
  WEBCAM_MAX_REMOTE_NARROW,
} from '../shared/webcam.js';
import { bindBlurPrefetchIntent } from './blur-prefetch.js';
import {
  findAdjacentEntry,
  focusElement,
  isFocusableElement,
  reconcileChildren,
  restoreFocusBeforeHide,
  setElementDisabled,
  setElementHidden,
} from './focus.js';
import {
  computePeerVoiceRange,
  DEFAULT_PRIVATE_VOICE_ZONES,
  DEFAULT_SPOTLIGHT_VOICE_ZONES,
} from './voice-range.js';
import { getWebcamBackgroundPresetLabelKey } from './webcam-backgrounds.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const SELF_ACTIONS_ID = 'webcam-self-actions';
const OVERFLOW_ENTRY_KEY = '__overflow__';
const COLLAPSE_ENTRY_KEY = '__collapse__';
const GALLERY_CONTROLS_ENTRY_KEY = '__gallery_controls__';
const PREV_PAGE_ENTRY_KEY = '__prev_page__';
const NEXT_PAGE_ENTRY_KEY = '__next_page__';
const GALLERY_COLLAPSE_ENTRY_KEY = '__gallery_collapse__';

const INLINE_ICON_PATHS = {
  'icon-camera-flip': [
    'M4 9a7 7 0 0 1 12.6-3.2L18 7.5M20 15a7 7 0 0 1-12.6 3.2L6 16.5',
    'M18 4v3.5h-3.5M6 20v-3.5h3.5',
  ],
  'icon-blur': [
    'M12 3a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z',
    'M6.5 19a5.5 5.5 0 0 1 11 0',
    'M4 5h.01M4 10h.01M4 15h.01M20 5h.01M20 10h.01M20 15h.01',
  ],
  'icon-pin': ['M14.5 4.5 19.5 9.5 16 13l-1 4-4-4-4.5 4.5M11 13l-4-4 4-1 3.5-3.5'],
  'icon-chevron-left': ['M15 6l-6 6 6 6'],
  'icon-chevron-right': ['M9 6l6 6-6 6'],
  'icon-chevron-up': ['M6 15l6-6 6 6'],
};

function createSvgIcon(doc, symbolId, className = '') {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  if (className) svg.setAttribute('class', className);
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const paths = INLINE_ICON_PATHS[symbolId];
  if (paths) {
    for (const d of paths) {
      const path = doc.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', d);
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke', 'currentColor');
      path.setAttribute('stroke-width', '1.7');
      path.setAttribute('stroke-linecap', 'round');
      path.setAttribute('stroke-linejoin', 'round');
      svg.append(path);
    }
    return svg;
  }
  const use = doc.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', `#${symbolId}`);
  svg.append(use);
  return svg;
}

function attachStreamToVideo(videoEl, stream) {
  if (!videoEl) return;
  const nextStream = stream ?? null;
  const streamChanged = videoEl.srcObject !== nextStream;
  if (streamChanged) {
    videoEl.srcObject = nextStream;
  }
  if (
    nextStream &&
    (streamChanged || videoEl.paused === true) &&
    typeof videoEl.play === 'function'
  ) {
    const playPromise = videoEl.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {});
    }
  }
}

export function createWebcamBubblesHudController({
  strip,
  getSelf = () => null,
  others = null,
  getVoice = () => null,
  getWebcam = () => null,
  blockedPeers = null,
  isQuietMode = () => false,
  isGhostMode = () => false,
  isNarrowViewport = () => false,
  onLocateVisitor = () => {},
  onToggleMirror = () => {},
  onToggleBlur = () => {},
  onGalleryStateChange = null,
  announcer = null,
  fallbackTargets = [],
  onRestoreFocus = null,
  t = (key) => key,
  zones = DEFAULT_PRIVATE_VOICE_ZONES,
  spotlightZones = DEFAULT_SPOTLIGHT_VOICE_ZONES,
  computeRange = computePeerVoiceRange,
  doc = typeof document !== 'undefined' ? document : null,
} = {}) {
  let galleryExpanded = false;
  let pageIndex = 0;
  let totalPages = 1;
  let pinnedPeerId = null;
  let selfControlsOpen = false;
  const lastEmittedGalleryState = {
    galleryExpanded: false,
    pageIndex: 0,
    pinnedPeerId: null,
  };
  // Map<key, { el, video, nameEl, micIcon, pinBtn, cache }>
  const tileNodes = new Map();
  let overflowBtn = null;
  let overflowCache = null;
  let collapseBtn = null;
  let collapseCache = null;
  let galleryControlsEl = null;
  let galleryPrevBtn = null;
  let galleryPageStatusEl = null;
  let galleryNextBtn = null;
  let galleryCollapseBtn = null;
  let galleryCollapseLabelEl = null;
  let galleryControlsCache = null;
  const stripState = {
    hidden: null,
    expanded: null,
    privateZone: null,
    ariaLabel: null,
  };

  function notifyGalleryStateChange() {
    if (
      lastEmittedGalleryState.galleryExpanded === galleryExpanded &&
      lastEmittedGalleryState.pageIndex === pageIndex &&
      lastEmittedGalleryState.pinnedPeerId === pinnedPeerId
    ) {
      return;
    }
    lastEmittedGalleryState.galleryExpanded = galleryExpanded;
    lastEmittedGalleryState.pageIndex = pageIndex;
    lastEmittedGalleryState.pinnedPeerId = pinnedPeerId;
    onGalleryStateChange?.({ galleryExpanded, pageIndex, pinnedPeerId });
  }

  function announceGalleryState(
    kind,
    { page = pageIndex + 1, total = totalPages, count = 0 } = {},
  ) {
    if (!announcer?.announcePolite) return;
    if (kind === 'expanded') {
      announcer.announcePolite(t('webcam.galleryExpandedAnnounce', { page, total, count }), {
        dedupeKey: 'webcam-gallery-state',
        forceRepeat: true,
      });
    } else if (kind === 'collapsed') {
      announcer.announcePolite(t('webcam.galleryCollapsedAnnounce'), {
        dedupeKey: 'webcam-gallery-state',
        forceRepeat: true,
      });
    } else if (kind === 'page') {
      announcer.announcePolite(t('webcam.pageChangedAnnounce', { page, total }), {
        dedupeKey: 'webcam-gallery-page',
        forceRepeat: true,
      });
    }
  }

  function closeSelfControls({ focusToggle = false } = {}) {
    if (!selfControlsOpen) return;
    const selfTile = tileNodes.get('self');
    if (selfTile?.actions) {
      restoreFocusBeforeHide(selfTile.actions, {
        doc,
        candidates: [selfTile.toggleBtn, ...fallbackTargets],
        fallback: onRestoreFocus,
      });
    }
    selfControlsOpen = false;
    sync();
    if (focusToggle && selfTile?.toggleBtn && doc?.activeElement !== selfTile.toggleBtn) {
      focusElement(selfTile.toggleBtn, { doc });
    }
  }

  function resolveSelfFocusTarget(tile) {
    if (!tile) return null;
    const preferred = selfControlsOpen
      ? [tile.flipBtn, tile.blurBtn, tile.toggleBtn]
      : [tile.toggleBtn, tile.flipBtn, tile.blurBtn];
    for (const candidate of preferred) {
      if (candidate && isFocusableElement(candidate, doc)) {
        return candidate;
      }
    }
    return tile.toggleBtn || tile.flipBtn || tile.blurBtn || null;
  }

  function handleDocumentClick(event) {
    if (!selfControlsOpen) return;
    const selfTile = tileNodes.get('self');
    if (selfTile?.el?.contains?.(event?.target)) return;
    closeSelfControls();
  }
  doc?.addEventListener?.('click', handleDocumentClick);

  function resolveSelfBlurUiState(webcam) {
    const blurPending = Boolean(webcam?.blurPending || webcam?.blurState === 'preparing');
    const blurPaused = Boolean(webcam?.blurPaused || webcam?.blurState === 'blur_failed_paused');
    const activeMode = webcam?.blurMode || 'off';
    const preferredMode = webcam?.preferredBlurMode || 'light';
    const blurActive = Boolean(!blurPending && !blurPaused && activeMode !== 'off');
    const activeIsPreset = blurActive && isWebcamBackgroundPreset(activeMode);
    const preferredIsPreset = !blurActive && isWebcamBackgroundPreset(preferredMode);
    const backgroundKind = activeIsPreset ? 'preset' : blurActive ? 'blur' : 'off';
    const blurStatus = blurPaused ? 'paused' : blurPending ? 'pending' : blurActive ? 'on' : 'off';
    let blurLabel;
    if (blurPending) {
      blurLabel = t('webcam.blurPreparing');
    } else if (blurPaused) {
      blurLabel = t('webcam.blurPaused');
    } else if (activeIsPreset) {
      const presetKey = getWebcamBackgroundPresetLabelKey(activeMode);
      blurLabel = t('webcam.presetToggleOff', { name: presetKey ? t(presetKey) : activeMode });
    } else if (blurActive) {
      blurLabel = t('webcam.blurToggleOff');
    } else if (preferredIsPreset) {
      const presetKey = getWebcamBackgroundPresetLabelKey(preferredMode);
      blurLabel = t('webcam.presetToggleOn', { name: presetKey ? t(presetKey) : preferredMode });
    } else {
      blurLabel = t('webcam.blurToggleOn');
    }
    return { blurPending, blurPaused, blurActive, blurStatus, backgroundKind, blurLabel };
  }

  function getEntryKeyForNode(node) {
    if (!node) return null;
    if (node.dataset?.peerId === 'self') return 'self';
    if (node.dataset?.peerId) return `peer:${node.dataset.peerId}`;
    if (node === overflowBtn || node.classList?.contains?.('webcam-bubble-overflow')) {
      return OVERFLOW_ENTRY_KEY;
    }
    if (node === collapseBtn || node.classList?.contains?.('webcam-bubble-expand')) {
      return COLLAPSE_ENTRY_KEY;
    }
    if (node === galleryControlsEl || node.classList?.contains?.('webcam-gallery-controls')) {
      return GALLERY_CONTROLS_ENTRY_KEY;
    }
    return null;
  }

  function findFocusedEntryKey(activeEl) {
    if (!activeEl) return null;
    if (activeEl === overflowBtn) return OVERFLOW_ENTRY_KEY;
    if (activeEl === collapseBtn) return COLLAPSE_ENTRY_KEY;
    if (activeEl === galleryPrevBtn) return PREV_PAGE_ENTRY_KEY;
    if (activeEl === galleryNextBtn) return NEXT_PAGE_ENTRY_KEY;
    if (activeEl === galleryCollapseBtn) return GALLERY_COLLAPSE_ENTRY_KEY;
    for (const [key, tile] of tileNodes) {
      if (tile.el === activeEl || tile.el?.contains?.(activeEl)) {
        return key;
      }
    }
    return null;
  }

  function clearAll() {
    if (!strip) return;
    restoreFocusBeforeHide(strip, {
      doc,
      candidates: fallbackTargets,
      fallback: onRestoreFocus,
    });
    selfControlsOpen = false;
    for (const tile of tileNodes.values()) {
      if (tile.video) tile.video.srcObject = null;
    }
    tileNodes.clear();
    overflowBtn = null;
    overflowCache = null;
    collapseBtn = null;
    collapseCache = null;
    galleryControlsEl = null;
    galleryPrevBtn = null;
    galleryPageStatusEl = null;
    galleryNextBtn = null;
    galleryCollapseBtn = null;
    galleryCollapseLabelEl = null;
    galleryControlsCache = null;
    if (stripState.hidden !== true) {
      strip.hidden = true;
      stripState.hidden = true;
    }
    if (stripState.expanded !== 'false') {
      strip.dataset.expanded = 'false';
      stripState.expanded = 'false';
    }
    stripState.privateZone = null;
    if (!strip.children || strip.children.length > 0) {
      strip.replaceChildren?.();
    }
  }

  function createSelfTile(self, webcam) {
    const wrapper = doc.createElement('div');
    wrapper.className = 'webcam-bubble webcam-bubble-self';
    wrapper.dataset.peerId = 'self';
    const controlsOpenStr = String(selfControlsOpen);
    wrapper.dataset.controlsOpen = controlsOpenStr;
    wrapper.addEventListener('keydown', (event) => {
      if (event?.key !== 'Escape' || !selfControlsOpen) return;
      event.preventDefault?.();
      event.stopPropagation?.();
      closeSelfControls({ focusToggle: true });
    });

    const video = doc.createElement('video');
    video.className = 'webcam-bubble-video';
    video.autoplay = true;
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('muted', '');
    const selfPreviewAria = t('webcam.selfPreviewAria');
    video.setAttribute('aria-label', selfPreviewAria);

    const toggleBtn = doc.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'webcam-bubble-hit webcam-bubble-self-toggle';
    const toggleLabel = t('webcam.selfControlsToggleAria');
    toggleBtn.setAttribute('aria-label', toggleLabel);
    toggleBtn.title = toggleLabel;
    toggleBtn.setAttribute('aria-controls', SELF_ACTIONS_ID);
    toggleBtn.setAttribute('aria-expanded', controlsOpenStr);
    toggleBtn.addEventListener('click', (event) => {
      event?.stopPropagation?.();
      if (selfControlsOpen) {
        closeSelfControls();
      } else {
        selfControlsOpen = true;
        sync();
      }
    });

    const actions = doc.createElement('div');
    actions.id = SELF_ACTIONS_ID;
    actions.setAttribute('id', SELF_ACTIONS_ID);
    actions.className = 'webcam-bubble-actions';

    const flipBtn = doc.createElement('button');
    flipBtn.type = 'button';
    flipBtn.className = 'webcam-bubble-action webcam-bubble-flip';
    const flipLabel = t('webcam.flipSelfView');
    flipBtn.setAttribute('aria-label', flipLabel);
    flipBtn.title = flipLabel;
    flipBtn.append(createSvgIcon(doc, 'icon-camera-flip', 'webcam-bubble-action-icon'));
    flipBtn.addEventListener('click', (event) => {
      event?.stopPropagation?.();
      onToggleMirror();
    });

    const { blurPending, blurActive, blurStatus, backgroundKind, blurLabel } =
      resolveSelfBlurUiState(webcam);
    const blurBtn = doc.createElement('button');
    blurBtn.type = 'button';
    blurBtn.className = 'webcam-bubble-action webcam-bubble-blur';
    blurBtn.setAttribute('aria-label', blurLabel);
    blurBtn.setAttribute('aria-pressed', String(blurActive));
    blurBtn.setAttribute('aria-busy', String(blurPending));
    blurBtn.dataset.blurState = blurStatus;
    blurBtn.dataset.backgroundKind = backgroundKind;
    blurBtn.disabled = blurPending;
    blurBtn.title = blurLabel;
    blurBtn.append(createSvgIcon(doc, 'icon-blur', 'webcam-bubble-action-icon'));
    blurBtn.addEventListener('click', (event) => {
      event?.stopPropagation?.();
      onToggleBlur();
    });
    bindBlurPrefetchIntent(blurBtn, { doc });

    actions.append(flipBtn, blurBtn);

    const footer = doc.createElement('div');
    footer.className = 'webcam-bubble-footer';

    const youLabel = t('webcam.youLabel');
    const nameEl = doc.createElement('span');
    nameEl.className = 'webcam-bubble-name';
    nameEl.textContent = youLabel;

    const micIcon = createSvgIcon(
      doc,
      self?.mic ? 'icon-mic' : 'icon-mic-muted',
      'webcam-bubble-mic-icon',
    );

    footer.append(nameEl, micIcon);
    wrapper.append(video, toggleBtn, actions, footer);
    const isMirrored = webcam?.mirrored !== false;
    if (isMirrored) {
      video.classList.add('is-mirrored');
    }
    return {
      el: wrapper,
      video,
      toggleBtn,
      actions,
      nameEl,
      micIcon,
      flipBtn,
      blurBtn,
      pinBtn: null,
      cache: {
        name: youLabel,
        mirrored: isMirrored,
        speaking: null,
        pinned: null,
        controlsOpen: controlsOpenStr,
        toggleLabel,
        flipLabel,
        blurActive,
        blurPending,
        blurStatus,
        backgroundKind,
        blurLabel,
        selfPreviewAria,
        micOn: null,
        micSpeaking: null,
      },
    };
  }

  function createRemoteTile(peer) {
    const wrapper = doc.createElement('div');
    wrapper.className = 'webcam-bubble webcam-bubble-remote';
    wrapper.dataset.peerId = peer.id;

    const locateBtn = doc.createElement('button');
    locateBtn.type = 'button';
    locateBtn.className = 'webcam-bubble-hit';
    const peerName = String(peer.name ?? '');
    const locateLabel = t('webcam.locatePeerAria', { name: peerName });
    locateBtn.setAttribute('aria-label', locateLabel);
    locateBtn.title = locateLabel;
    locateBtn.addEventListener('click', () => {
      onLocateVisitor(peer.id);
    });

    const video = doc.createElement('video');
    video.className = 'webcam-bubble-video';
    video.autoplay = true;
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('muted', '');

    const fallback = doc.createElement('div');
    fallback.className = 'webcam-bubble-fallback';
    fallback.setAttribute('aria-hidden', 'true');
    const initial = String(peer.name ?? '?')
      .trim()
      .slice(0, 1)
      .toUpperCase();
    fallback.textContent = initial || '?';

    locateBtn.append(fallback, video);

    const audioBadge = doc.createElement('span');
    audioBadge.className = 'webcam-bubble-audio-badge';
    const audioBadgeLabel = t('webcam.audioOnlyBadge');
    audioBadge.textContent = audioBadgeLabel;
    audioBadge.hidden = peer.camera === true;

    const pinBtn = doc.createElement('button');
    pinBtn.type = 'button';
    pinBtn.className = 'webcam-bubble-action webcam-bubble-pin';
    const pinLabel = t('webcam.pinSpeaker');
    pinBtn.setAttribute('aria-label', pinLabel);
    pinBtn.title = pinLabel;
    pinBtn.setAttribute('aria-pressed', 'false');
    pinBtn.append(createSvgIcon(doc, 'icon-pin', 'webcam-bubble-action-icon'));
    pinBtn.addEventListener('click', (event) => {
      event?.stopPropagation?.();
      pinnedPeerId = pinnedPeerId === peer.id ? null : peer.id;
      sync();
    });

    const footer = doc.createElement('div');
    footer.className = 'webcam-bubble-footer';

    const nameEl = doc.createElement('span');
    nameEl.className = 'webcam-bubble-name';
    nameEl.textContent = peerName;

    const micIcon = createSvgIcon(
      doc,
      peer.mic ? 'icon-mic' : 'icon-mic-muted',
      'webcam-bubble-mic-icon',
    );

    footer.append(nameEl, micIcon);
    wrapper.append(locateBtn, audioBadge, pinBtn, footer);
    return {
      el: wrapper,
      video,
      fallback,
      audioBadge,
      locateBtn,
      nameEl,
      micIcon,
      pinBtn,
      cache: {
        name: peerName,
        locateLabel,
        speaking: null,
        pinned: null,
        hasStream: null,
        audioOnly: null,
        audioBadgeLabel,
        avatarColor: null,
        pinPressed: 'false',
        pinLabel,
        pinHidden: null,
        micOn: null,
        micSpeaking: null,
      },
    };
  }

  function updateMicIcon(micIcon, isMicOn, isSpeaking, cache = null) {
    if (!micIcon) return;
    const speakingActive = Boolean(isMicOn && isSpeaking);
    if (!cache || cache.micOn !== isMicOn) {
      const use = micIcon.firstChild;
      if (use && typeof use.setAttribute === 'function') {
        use.setAttribute('href', isMicOn ? '#icon-mic' : '#icon-mic-muted');
      }
      micIcon.classList?.toggle?.('is-muted', !isMicOn);
      if (cache) cache.micOn = isMicOn;
    }
    if (!cache || cache.micSpeaking !== speakingActive) {
      micIcon.classList?.toggle?.('is-speaking', speakingActive);
      if (cache) cache.micSpeaking = speakingActive;
    }
  }

  function getEligibleRemoteEntries({ rangeByPeer = null, selfZone = undefined } = {}) {
    const self = getSelf?.() ?? null;
    if (!self || !others || isQuietMode() || isGhostMode()) return [];
    const voice = getVoice?.() ?? null;
    const webcam = getWebcam?.() ?? null;
    const remoteStreams = webcam?.getRemoteStreams?.() ?? new Map();

    let resolvedSelfZone = selfZone;
    let rangeOpts;

    const entries = [];
    for (const peer of others.values()) {
      if (!peer || peer.id === self.id) continue;
      if (peer.camera !== true && peer.mic !== true && peer.speaking !== true) continue;
      if (blockedPeers?.has?.(peer.id)) continue;
      if (voice?.isPeerMuted?.(peer.id)) continue;
      let range = rangeByPeer?.get?.(peer.id);
      if (!range) {
        if (rangeOpts === undefined) {
          if (resolvedSelfZone === undefined) {
            resolvedSelfZone = resolvePrivateVoiceZone(self, zones);
          }
          const selfSpotlight = resolveSpotlightVoiceZone(self, spotlightZones);
          rangeOpts = { zones, selfZone: resolvedSelfZone, spotlightZones, selfSpotlight };
        }
        range = computeRange(self, peer, rangeOpts);
      }
      if (!range.inRange && !range.outboundInRange) continue;
      const audioOnly = peer.camera !== true;
      entries.push({
        peer,
        range,
        audioOnly,
        stream: audioOnly ? null : (remoteStreams.get(peer.id) ?? null),
        speaking: Boolean(peer.mic && peer.speaking),
        samePrivateZone: Boolean(range.samePrivateZone),
      });
    }

    entries.sort((a, b) => {
      const aPinned = a.peer.id === pinnedPeerId ? 1 : 0;
      const bPinned = b.peer.id === pinnedPeerId ? 1 : 0;
      if (aPinned !== bPinned) return bPinned - aPinned;
      const aCam = a.audioOnly ? 0 : 1;
      const bCam = b.audioOnly ? 0 : 1;
      if (aCam !== bCam) return bCam - aCam;
      const aSpeaking = a.speaking ? 1 : 0;
      const bSpeaking = b.speaking ? 1 : 0;
      if (aSpeaking !== bSpeaking) return bSpeaking - aSpeaking;
      if (a.range.distance !== b.range.distance) return a.range.distance - b.range.distance;
      const nameDiff = String(a.peer.name ?? '').localeCompare(String(b.peer.name ?? ''));
      if (nameDiff !== 0) return nameDiff;
      return String(a.peer.id ?? '').localeCompare(String(b.peer.id ?? ''));
    });

    return entries;
  }

  function ensureGalleryControls() {
    if (galleryControlsEl) return;
    galleryControlsEl = doc.createElement('div');
    galleryControlsEl.className = 'webcam-gallery-controls';

    const spacer = doc.createElement('div');
    spacer.className = 'webcam-gallery-spacer';
    spacer.setAttribute('aria-hidden', 'true');

    const pagination = doc.createElement('div');
    pagination.className = 'webcam-gallery-pagination';

    galleryPrevBtn = doc.createElement('button');
    galleryPrevBtn.type = 'button';
    galleryPrevBtn.className = 'webcam-gallery-page-btn webcam-gallery-prev target-min';
    galleryPrevBtn.append(createSvgIcon(doc, 'icon-chevron-left', 'webcam-bubble-action-icon'));
    galleryPrevBtn.addEventListener('click', (event) => {
      event?.stopPropagation?.();
      if (pageIndex <= 0) return;
      pageIndex -= 1;
      const result = sync();
      announceGalleryState('page', { page: result.pageIndex + 1, total: result.totalPages });
    });

    galleryPageStatusEl = doc.createElement('span');
    galleryPageStatusEl.className = 'webcam-gallery-page-status';

    galleryNextBtn = doc.createElement('button');
    galleryNextBtn.type = 'button';
    galleryNextBtn.className = 'webcam-gallery-page-btn webcam-gallery-next target-min';
    galleryNextBtn.append(createSvgIcon(doc, 'icon-chevron-right', 'webcam-bubble-action-icon'));
    galleryNextBtn.addEventListener('click', (event) => {
      event?.stopPropagation?.();
      if (pageIndex >= totalPages - 1) return;
      pageIndex += 1;
      const result = sync();
      announceGalleryState('page', { page: result.pageIndex + 1, total: result.totalPages });
    });

    pagination.append(galleryPrevBtn, galleryPageStatusEl, galleryNextBtn);

    galleryCollapseBtn = doc.createElement('button');
    galleryCollapseBtn.type = 'button';
    galleryCollapseBtn.className = 'webcam-gallery-collapse target-min';
    galleryCollapseBtn.append(createSvgIcon(doc, 'icon-chevron-up', 'webcam-bubble-action-icon'));
    galleryCollapseLabelEl = doc.createElement('span');
    galleryCollapseLabelEl.className = 'webcam-gallery-collapse-label';
    galleryCollapseBtn.append(galleryCollapseLabelEl);
    galleryCollapseBtn.addEventListener('click', (event) => {
      event?.stopPropagation?.();
      galleryExpanded = false;
      pageIndex = 0;
      sync();
      announceGalleryState('collapsed');
    });

    galleryControlsEl.append(spacer, pagination, galleryCollapseBtn);
    galleryControlsCache = {
      prevLabel: null,
      prevDisabled: null,
      nextLabel: null,
      nextDisabled: null,
      statusText: null,
      collapseLabel: null,
      collapseAria: null,
      collapseExpanded: null,
    };
  }

  function sync({ rangeByPeer = null, selfZone = undefined } = {}) {
    if (!strip || !doc) {
      return {
        visibleRemote: [],
        overflowCount: 0,
        hasSelf: false,
        galleryExpanded,
        pinnedPeerId,
        pageIndex,
        totalPages,
      };
    }
    const self = getSelf?.() ?? null;
    const webcam = getWebcam?.() ?? null;
    const hasSelf = Boolean(self && webcam?.enabled && webcam?.localStream);
    const remoteEntries = getEligibleRemoteEntries({ rangeByPeer, selfZone });

    if (pinnedPeerId && !remoteEntries.some((entry) => entry.peer.id === pinnedPeerId)) {
      pinnedPeerId = null;
    }

    if (!hasSelf && remoteEntries.length === 0) {
      galleryExpanded = false;
      pageIndex = 0;
      totalPages = 1;
      clearAll();
      notifyGalleryStateChange();
      return {
        visibleRemote: [],
        overflowCount: 0,
        hasSelf: false,
        galleryExpanded: false,
        pinnedPeerId: null,
        pageIndex: 0,
        totalPages: 1,
      };
    }

    const narrow = Boolean(isNarrowViewport());
    const compactMax = narrow ? WEBCAM_MAX_REMOTE_NARROW : WEBCAM_MAX_REMOTE_DESKTOP;
    const expandedMax = narrow
      ? WEBCAM_MAX_REMOTE_EXPANDED_NARROW
      : WEBCAM_MAX_REMOTE_EXPANDED_DESKTOP;

    let visibleRemote;
    if (galleryExpanded) {
      const pinnedEntry =
        pinnedPeerId && expandedMax > 1
          ? remoteEntries.find((entry) => entry.peer.id === pinnedPeerId)
          : null;
      if (pinnedEntry) {
        const unpinned = remoteEntries.filter((entry) => entry.peer.id !== pinnedPeerId);
        const perPage = Math.max(1, expandedMax - 1);
        totalPages = Math.max(1, Math.ceil(unpinned.length / perPage));
        pageIndex = Math.max(0, Math.min(pageIndex, totalPages - 1));
        const start = pageIndex * perPage;
        visibleRemote = [pinnedEntry, ...unpinned.slice(start, start + perPage)];
      } else {
        totalPages = Math.max(1, Math.ceil(remoteEntries.length / expandedMax));
        pageIndex = Math.max(0, Math.min(pageIndex, totalPages - 1));
        const start = pageIndex * expandedMax;
        visibleRemote = remoteEntries.slice(start, start + expandedMax);
      }
    } else {
      pageIndex = 0;
      totalPages = 1;
      visibleRemote = remoteEntries.slice(0, compactMax);
    }

    const overflowCount = Math.max(0, remoteEntries.length - visibleRemote.length);
    const totalInCall = remoteEntries.length + (hasSelf ? 1 : 0);
    const resolvedSelfZone =
      selfZone !== undefined ? selfZone : self ? resolvePrivateVoiceZone(self, zones) : null;
    const inPrivateZone = Boolean(self && resolvedSelfZone);

    const expandedStr = galleryExpanded ? 'true' : 'false';
    const privateZoneStr = inPrivateZone ? 'true' : 'false';
    if (stripState.hidden !== false) {
      strip.hidden = false;
      stripState.hidden = false;
    }
    if (stripState.expanded !== expandedStr) {
      strip.dataset.expanded = expandedStr;
      stripState.expanded = expandedStr;
    }
    if (stripState.privateZone !== privateZoneStr) {
      strip.dataset.privateZone = privateZoneStr;
      stripState.privateZone = privateZoneStr;
    }

    const activeEl = doc?.activeElement ?? null;
    const hadFocusInStrip = Boolean(activeEl && (activeEl === strip || strip.contains?.(activeEl)));
    const focusedEntryKey = hadFocusInStrip ? findFocusedEntryKey(activeEl) : null;
    const previousEntryKeys = hadFocusInStrip
      ? Array.from(strip.children ?? [], getEntryKeyForNode).filter(Boolean)
      : [];

    const nextKeys = new Set();
    const orderedNodes = [];
    const nextFocusMap = new Map();

    let selfNode = null;
    if (hasSelf) {
      nextKeys.add('self');
      let tile = tileNodes.get('self');
      if (!tile) {
        tile = createSelfTile(self, webcam);
        tileNodes.set('self', tile);
      }
      const { cache } = tile;
      const youLabel = t('webcam.youLabel');
      if (cache.name !== youLabel) {
        tile.nameEl.textContent = youLabel;
        cache.name = youLabel;
      }
      const selfPreviewAria = t('webcam.selfPreviewAria');
      if (cache.selfPreviewAria !== selfPreviewAria) {
        tile.video.setAttribute('aria-label', selfPreviewAria);
        cache.selfPreviewAria = selfPreviewAria;
      }
      const isMirrored = webcam.mirrored !== false;
      if (cache.mirrored !== isMirrored) {
        tile.video.classList?.toggle?.('is-mirrored', isMirrored);
        cache.mirrored = isMirrored;
      }
      const speakingStr = String(Boolean(self.mic && self.speaking));
      if (cache.speaking !== speakingStr) {
        tile.el.dataset.speaking = speakingStr;
        cache.speaking = speakingStr;
      }
      if (cache.pinned !== 'false') {
        tile.el.dataset.pinned = 'false';
        cache.pinned = 'false';
      }
      const controlsOpenStr = String(selfControlsOpen);
      if (cache.controlsOpen !== controlsOpenStr) {
        tile.el.dataset.controlsOpen = controlsOpenStr;
        tile.toggleBtn?.setAttribute('aria-expanded', controlsOpenStr);
        cache.controlsOpen = controlsOpenStr;
      }
      if (tile.toggleBtn) {
        const toggleLabel = t('webcam.selfControlsToggleAria');
        if (cache.toggleLabel !== toggleLabel) {
          tile.toggleBtn.setAttribute('aria-label', toggleLabel);
          tile.toggleBtn.title = toggleLabel;
          cache.toggleLabel = toggleLabel;
        }
      }
      if (tile.flipBtn) {
        const flipLabel = t('webcam.flipSelfView');
        if (cache.flipLabel !== flipLabel) {
          tile.flipBtn.setAttribute('aria-label', flipLabel);
          tile.flipBtn.title = flipLabel;
          cache.flipLabel = flipLabel;
        }
      }
      if (tile.blurBtn) {
        const { blurPending, blurActive, blurStatus, backgroundKind, blurLabel } =
          resolveSelfBlurUiState(webcam);
        if (cache.blurActive !== blurActive) {
          tile.blurBtn.setAttribute('aria-pressed', String(blurActive));
          cache.blurActive = blurActive;
        }
        if (cache.blurPending !== blurPending) {
          tile.blurBtn.setAttribute('aria-busy', String(blurPending));
          setElementDisabled(tile.blurBtn, blurPending, {
            doc,
            candidates: [tile.flipBtn, tile.toggleBtn, ...fallbackTargets],
            fallback: onRestoreFocus,
          });
          cache.blurPending = blurPending;
        }
        if (cache.blurStatus !== blurStatus) {
          tile.blurBtn.dataset.blurState = blurStatus;
          cache.blurStatus = blurStatus;
        }
        if (cache.backgroundKind !== backgroundKind) {
          tile.blurBtn.dataset.backgroundKind = backgroundKind;
          cache.backgroundKind = backgroundKind;
        }
        if (cache.blurLabel !== blurLabel) {
          tile.blurBtn.setAttribute('aria-label', blurLabel);
          tile.blurBtn.title = blurLabel;
          cache.blurLabel = blurLabel;
        }
      }
      updateMicIcon(tile.micIcon, Boolean(self.mic), Boolean(self.speaking), cache);
      attachStreamToVideo(tile.video, webcam.localStream);
      selfNode = tile.el;
      nextFocusMap.set('self', resolveSelfFocusTarget(tile));
    } else if (selfControlsOpen) {
      selfControlsOpen = false;
    }

    const remoteOrderedNodes = [];
    for (const entry of visibleRemote) {
      const key = `peer:${entry.peer.id}`;
      nextKeys.add(key);
      let tile = tileNodes.get(key);
      if (!tile) {
        tile = createRemoteTile(entry.peer);
        tileNodes.set(key, tile);
      }
      const { cache } = tile;
      const isPinned = entry.peer.id === pinnedPeerId;
      const peerName = String(entry.peer.name ?? '');
      if (cache.name !== peerName) {
        tile.nameEl.textContent = peerName;
        cache.name = peerName;
      }
      if (tile.locateBtn) {
        const locateLabel = t('webcam.locatePeerAria', { name: peerName });
        if (cache.locateLabel !== locateLabel) {
          tile.locateBtn.setAttribute('aria-label', locateLabel);
          tile.locateBtn.title = locateLabel;
          cache.locateLabel = locateLabel;
        }
      }
      const speakingStr = String(entry.speaking);
      if (cache.speaking !== speakingStr) {
        tile.el.dataset.speaking = speakingStr;
        cache.speaking = speakingStr;
      }
      const pinnedStr = String(isPinned);
      if (cache.pinned !== pinnedStr) {
        tile.el.dataset.pinned = pinnedStr;
        cache.pinned = pinnedStr;
      }
      const audioOnlyStr = String(Boolean(entry.audioOnly));
      if (cache.audioOnly !== audioOnlyStr) {
        tile.el.dataset.audioOnly = audioOnlyStr;
        if (tile.audioBadge) {
          tile.audioBadge.hidden = !entry.audioOnly;
        }
        cache.audioOnly = audioOnlyStr;
      }
      if (tile.audioBadge) {
        const audioBadgeLabel = t('webcam.audioOnlyBadge');
        if (cache.audioBadgeLabel !== audioBadgeLabel) {
          tile.audioBadge.textContent = audioBadgeLabel;
          cache.audioBadgeLabel = audioBadgeLabel;
        }
      }
      const hasStreamStr = String(Boolean(!entry.audioOnly && entry.stream));
      if (cache.hasStream !== hasStreamStr) {
        tile.el.dataset.hasStream = hasStreamStr;
        cache.hasStream = hasStreamStr;
      }
      const avatarColor = entry.peer.color || null;
      if (avatarColor && cache.avatarColor !== avatarColor) {
        tile.el.style?.setProperty?.('--avatar-color', avatarColor);
        cache.avatarColor = avatarColor;
      }
      if (tile.pinBtn) {
        if (cache.pinPressed !== pinnedStr) {
          tile.pinBtn.setAttribute('aria-pressed', pinnedStr);
          cache.pinPressed = pinnedStr;
        }
        const pinLabel = isPinned ? t('webcam.unpinSpeaker') : t('webcam.pinSpeaker');
        if (cache.pinLabel !== pinLabel) {
          tile.pinBtn.setAttribute('aria-label', pinLabel);
          tile.pinBtn.title = pinLabel;
          cache.pinLabel = pinLabel;
        }
        const pinHidden = !(galleryExpanded || inPrivateZone || isPinned);
        if (cache.pinHidden !== pinHidden) {
          setElementHidden(tile.pinBtn, pinHidden, {
            doc,
            candidates: [tile.locateBtn, ...fallbackTargets],
            fallback: onRestoreFocus,
          });
          cache.pinHidden = pinHidden;
        }
      }
      updateMicIcon(tile.micIcon, Boolean(entry.peer.mic), entry.speaking, cache);
      attachStreamToVideo(tile.video, entry.audioOnly ? null : entry.stream);
      remoteOrderedNodes.push(tile.el);
      nextFocusMap.set(key, tile.locateBtn || null);
    }

    if (
      galleryExpanded &&
      pinnedPeerId &&
      visibleRemote.length > 0 &&
      visibleRemote[0].peer.id === pinnedPeerId
    ) {
      orderedNodes.push(remoteOrderedNodes[0]);
      if (selfNode) orderedNodes.push(selfNode);
      for (let i = 1; i < remoteOrderedNodes.length; i += 1) {
        orderedNodes.push(remoteOrderedNodes[i]);
      }
    } else {
      if (selfNode) orderedNodes.push(selfNode);
      orderedNodes.push(...remoteOrderedNodes);
    }

    for (const [key, tile] of [...tileNodes]) {
      if (!nextKeys.has(key)) {
        if (tile.video) tile.video.srcObject = null;
        tileNodes.delete(key);
      }
    }

    if (galleryExpanded) {
      ensureGalleryControls();
      const prevLabel = t('webcam.prevPageAria');
      if (galleryControlsCache.prevLabel !== prevLabel) {
        galleryPrevBtn.setAttribute('aria-label', prevLabel);
        galleryPrevBtn.title = prevLabel;
        galleryControlsCache.prevLabel = prevLabel;
      }
      const prevDisabled = pageIndex <= 0;
      const nextDisabled = pageIndex >= totalPages - 1;
      if (galleryControlsCache.prevDisabled !== prevDisabled && !prevDisabled) {
        setElementDisabled(galleryPrevBtn, false, {
          doc,
          candidates: [galleryNextBtn, galleryCollapseBtn, ...fallbackTargets],
          fallback: onRestoreFocus,
        });
        galleryControlsCache.prevDisabled = false;
      }
      if (galleryControlsCache.nextDisabled !== nextDisabled && !nextDisabled) {
        setElementDisabled(galleryNextBtn, false, {
          doc,
          candidates: [galleryPrevBtn, galleryCollapseBtn, ...fallbackTargets],
          fallback: onRestoreFocus,
        });
        galleryControlsCache.nextDisabled = false;
      }
      if (galleryControlsCache.prevDisabled !== prevDisabled) {
        setElementDisabled(galleryPrevBtn, prevDisabled, {
          doc,
          candidates: [galleryNextBtn, galleryCollapseBtn, ...fallbackTargets],
          fallback: onRestoreFocus,
        });
        galleryControlsCache.prevDisabled = prevDisabled;
      }

      const nextLabel = t('webcam.nextPageAria');
      if (galleryControlsCache.nextLabel !== nextLabel) {
        galleryNextBtn.setAttribute('aria-label', nextLabel);
        galleryNextBtn.title = nextLabel;
        galleryControlsCache.nextLabel = nextLabel;
      }
      if (galleryControlsCache.nextDisabled !== nextDisabled) {
        setElementDisabled(galleryNextBtn, nextDisabled, {
          doc,
          candidates: [galleryPrevBtn, galleryCollapseBtn, ...fallbackTargets],
          fallback: onRestoreFocus,
        });
        galleryControlsCache.nextDisabled = nextDisabled;
      }

      const statusText = t('webcam.pageStatus', {
        page: pageIndex + 1,
        total: totalPages,
        count: totalInCall,
      });
      if (galleryControlsCache.statusText !== statusText) {
        galleryPageStatusEl.textContent = statusText;
        galleryControlsCache.statusText = statusText;
      }

      const collapseLabel = t('webcam.collapseLabel');
      if (galleryControlsCache.collapseLabel !== collapseLabel) {
        galleryCollapseLabelEl.textContent = collapseLabel;
        galleryControlsCache.collapseLabel = collapseLabel;
      }
      const collapseAria = t('webcam.collapseGallery');
      if (galleryControlsCache.collapseAria !== collapseAria) {
        galleryCollapseBtn.setAttribute('aria-label', collapseAria);
        galleryCollapseBtn.title = collapseAria;
        galleryControlsCache.collapseAria = collapseAria;
      }
      if (galleryControlsCache.collapseExpanded !== expandedStr) {
        galleryCollapseBtn.setAttribute('aria-expanded', expandedStr);
        galleryControlsCache.collapseExpanded = expandedStr;
      }

      orderedNodes.push(galleryControlsEl);
      if (!prevDisabled) nextFocusMap.set(PREV_PAGE_ENTRY_KEY, galleryPrevBtn);
      if (!nextDisabled) nextFocusMap.set(NEXT_PAGE_ENTRY_KEY, galleryNextBtn);
      nextFocusMap.set(GALLERY_COLLAPSE_ENTRY_KEY, galleryCollapseBtn);
    } else if (overflowCount > 0) {
      if (!overflowBtn) {
        overflowBtn = doc.createElement('button');
        overflowBtn.type = 'button';
        overflowBtn.className = 'webcam-bubble-overflow target-min';
        overflowBtn.addEventListener('click', (event) => {
          event?.stopPropagation?.();
          galleryExpanded = true;
          pageIndex = 0;
          const result = sync();
          announceGalleryState('expanded', {
            page: result.pageIndex + 1,
            total: result.totalPages,
            count: result.totalInCall,
          });
        });
        overflowCache = { text: null, label: null, expanded: null };
      }
      const overflowText = `+${overflowCount}`;
      if (overflowCache.text !== overflowText) {
        overflowBtn.textContent = overflowText;
        overflowCache.text = overflowText;
      }
      const label = t('webcam.overflowAria', { count: overflowCount });
      if (overflowCache.label !== label) {
        overflowBtn.setAttribute('aria-label', label);
        overflowBtn.title = label;
        overflowCache.label = label;
      }
      if (overflowCache.expanded !== expandedStr) {
        overflowBtn.setAttribute('aria-expanded', expandedStr);
        overflowCache.expanded = expandedStr;
      }
      orderedNodes.push(overflowBtn);
      nextFocusMap.set(OVERFLOW_ENTRY_KEY, overflowBtn);
    } else if (inPrivateZone && visibleRemote.length > 0) {
      if (!collapseBtn) {
        collapseBtn = doc.createElement('button');
        collapseBtn.type = 'button';
        collapseBtn.className = 'webcam-bubble-expand target-min';
        collapseBtn.append(createSvgIcon(doc, 'icon-expand', 'webcam-bubble-action-icon'));
        collapseBtn.addEventListener('click', (event) => {
          event?.stopPropagation?.();
          galleryExpanded = true;
          pageIndex = 0;
          const result = sync();
          announceGalleryState('expanded', {
            page: result.pageIndex + 1,
            total: result.totalPages,
            count: result.totalInCall,
          });
        });
        collapseCache = { label: null, expanded: null };
      }
      const expandLabel = t('webcam.expandGallery');
      if (collapseCache.label !== expandLabel) {
        collapseBtn.setAttribute('aria-label', expandLabel);
        collapseBtn.title = expandLabel;
        collapseCache.label = expandLabel;
      }
      if (collapseCache.expanded !== expandedStr) {
        collapseBtn.setAttribute('aria-expanded', expandedStr);
        collapseCache.expanded = expandedStr;
      }
      orderedNodes.push(collapseBtn);
      nextFocusMap.set(COLLAPSE_ENTRY_KEY, collapseBtn);
    }

    // Reconcile DOM children without tearing down existing video elements unnecessarily
    const currentChildren = Array.from(strip.children ?? []);
    const sameOrder =
      currentChildren.length === orderedNodes.length &&
      currentChildren.every((child, idx) => child === orderedNodes[idx]);
    if (!sameOrder) {
      reconcileChildren(strip, orderedNodes, doc);
    }

    if (hadFocusInStrip) {
      const currentActive = doc?.activeElement ?? null;
      const focusStillInStrip = Boolean(
        currentActive &&
          (currentActive === strip || strip.contains?.(currentActive)) &&
          isFocusableElement(currentActive, doc),
      );
      if (!focusStillInStrip) {
        const candidates = [];
        if (focusedEntryKey) {
          const sameEntryTarget = nextFocusMap.get(focusedEntryKey);
          if (sameEntryTarget) candidates.push(sameEntryTarget);
          if (
            (focusedEntryKey === OVERFLOW_ENTRY_KEY || focusedEntryKey === COLLAPSE_ENTRY_KEY) &&
            nextFocusMap.has(GALLERY_COLLAPSE_ENTRY_KEY)
          ) {
            candidates.push(nextFocusMap.get(GALLERY_COLLAPSE_ENTRY_KEY));
          } else if (focusedEntryKey === GALLERY_COLLAPSE_ENTRY_KEY) {
            if (nextFocusMap.has(OVERFLOW_ENTRY_KEY)) {
              candidates.push(nextFocusMap.get(OVERFLOW_ENTRY_KEY));
            }
            if (nextFocusMap.has(COLLAPSE_ENTRY_KEY)) {
              candidates.push(nextFocusMap.get(COLLAPSE_ENTRY_KEY));
            }
          } else if (focusedEntryKey === PREV_PAGE_ENTRY_KEY) {
            if (nextFocusMap.has(NEXT_PAGE_ENTRY_KEY)) {
              candidates.push(nextFocusMap.get(NEXT_PAGE_ENTRY_KEY));
            }
            if (nextFocusMap.has(GALLERY_COLLAPSE_ENTRY_KEY)) {
              candidates.push(nextFocusMap.get(GALLERY_COLLAPSE_ENTRY_KEY));
            }
          } else if (focusedEntryKey === NEXT_PAGE_ENTRY_KEY) {
            if (nextFocusMap.has(PREV_PAGE_ENTRY_KEY)) {
              candidates.push(nextFocusMap.get(PREV_PAGE_ENTRY_KEY));
            }
            if (nextFocusMap.has(GALLERY_COLLAPSE_ENTRY_KEY)) {
              candidates.push(nextFocusMap.get(GALLERY_COLLAPSE_ENTRY_KEY));
            }
          } else if (
            focusedEntryKey === OVERFLOW_ENTRY_KEY &&
            nextFocusMap.has(COLLAPSE_ENTRY_KEY)
          ) {
            candidates.push(nextFocusMap.get(COLLAPSE_ENTRY_KEY));
          } else if (
            focusedEntryKey === COLLAPSE_ENTRY_KEY &&
            nextFocusMap.has(OVERFLOW_ENTRY_KEY)
          ) {
            candidates.push(nextFocusMap.get(OVERFLOW_ENTRY_KEY));
          }
          const adjacent = findAdjacentEntry(previousEntryKeys, focusedEntryKey, nextFocusMap);
          if (adjacent) candidates.push(adjacent);
        }
        for (const entryTarget of nextFocusMap.values()) {
          if (entryTarget) candidates.push(entryTarget);
        }
        candidates.push(...fallbackTargets);

        let restored = false;
        for (const candidate of candidates) {
          if (focusElement(candidate, { doc })) {
            restored = true;
            break;
          }
        }
        if (!restored) {
          onRestoreFocus?.();
        }
      }
    }

    notifyGalleryStateChange();

    return {
      visibleRemote: visibleRemote.map((entry) => entry.peer),
      overflowCount,
      totalInCall,
      hasSelf,
      galleryExpanded,
      pinnedPeerId,
      pageIndex,
      totalPages,
    };
  }

  function setGalleryExpanded(next) {
    galleryExpanded = Boolean(next);
    if (!galleryExpanded) {
      pageIndex = 0;
    }
    return sync();
  }

  function setPageIndex(nextPage) {
    pageIndex = Math.max(0, Math.floor(Number(nextPage) || 0));
    return sync();
  }

  function nextPage() {
    if (!galleryExpanded) return sync();
    pageIndex = Math.min(pageIndex + 1, Math.max(0, totalPages - 1));
    return sync();
  }

  function prevPage() {
    if (!galleryExpanded) return sync();
    pageIndex = Math.max(0, pageIndex - 1);
    return sync();
  }

  function setPinnedPeer(peerId) {
    pinnedPeerId = peerId || null;
    return sync();
  }

  function refreshLocale() {
    if (strip) {
      const stripAria = t('webcam.stripAria');
      if (stripState.ariaLabel !== stripAria) {
        strip.setAttribute('aria-label', stripAria);
        stripState.ariaLabel = stripAria;
      }
    }
    for (const tile of tileNodes.values()) {
      if (!tile.cache) continue;
      if ('flipLabel' in tile.cache) {
        tile.cache.name = null;
        tile.cache.toggleLabel = null;
        tile.cache.flipLabel = null;
        tile.cache.blurLabel = null;
        tile.cache.selfPreviewAria = null;
      } else {
        tile.cache.locateLabel = null;
        tile.cache.pinLabel = null;
        tile.cache.audioBadgeLabel = null;
      }
    }
    if (overflowCache) overflowCache.label = null;
    if (collapseCache) collapseCache.label = null;
    if (galleryControlsCache) {
      galleryControlsCache.prevLabel = null;
      galleryControlsCache.nextLabel = null;
      galleryControlsCache.statusText = null;
      galleryControlsCache.collapseLabel = null;
      galleryControlsCache.collapseAria = null;
    }
    sync();
  }

  function reset() {
    galleryExpanded = false;
    pageIndex = 0;
    totalPages = 1;
    pinnedPeerId = null;
    selfControlsOpen = false;
    lastEmittedGalleryState.galleryExpanded = false;
    lastEmittedGalleryState.pageIndex = 0;
    lastEmittedGalleryState.pinnedPeerId = null;
    stripState.hidden = null;
    stripState.expanded = null;
    stripState.privateZone = null;
    stripState.ariaLabel = null;
    clearAll();
  }

  return {
    sync,
    setGalleryExpanded,
    setPageIndex,
    nextPage,
    prevPage,
    setPinnedPeer,
    refreshLocale,
    reset,
    get galleryExpanded() {
      return galleryExpanded;
    },
    get pageIndex() {
      return pageIndex;
    },
    get totalPages() {
      return totalPages;
    },
    get pinnedPeerId() {
      return pinnedPeerId;
    },
  };
}
