import { resolvePrivateVoiceZone, resolveSpotlightVoiceZone } from '../shared/voice.js';
import {
  isWebcamBackgroundPreset,
  WEBCAM_MAX_REMOTE_DESKTOP,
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
  isNarrowViewport = () => false,
  onLocateVisitor = () => {},
  onToggleMirror = () => {},
  onToggleBlur = () => {},
  fallbackTargets = [],
  onRestoreFocus = null,
  t = (key) => key,
  zones = DEFAULT_PRIVATE_VOICE_ZONES,
  spotlightZones = DEFAULT_SPOTLIGHT_VOICE_ZONES,
  computeRange = computePeerVoiceRange,
  doc = typeof document !== 'undefined' ? document : null,
} = {}) {
  let galleryExpanded = false;
  let pinnedPeerId = null;
  let selfControlsOpen = false;
  // Map<key, { el, video, nameEl, micIcon, pinBtn, cache }>
  const tileNodes = new Map();
  let overflowBtn = null;
  let overflowCache = null;
  let collapseBtn = null;
  let collapseCache = null;
  const stripState = {
    hidden: null,
    expanded: null,
    privateZone: null,
    ariaLabel: null,
  };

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
    return null;
  }

  function findFocusedEntryKey(activeEl) {
    if (!activeEl) return null;
    if (activeEl === overflowBtn) return OVERFLOW_ENTRY_KEY;
    if (activeEl === collapseBtn) return COLLAPSE_ENTRY_KEY;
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
    wrapper.append(locateBtn, pinBtn, footer);
    return {
      el: wrapper,
      video,
      fallback,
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
    if (!self || !others || isQuietMode()) return [];
    const voice = getVoice?.() ?? null;
    const webcam = getWebcam?.() ?? null;
    const remoteStreams = webcam?.getRemoteStreams?.() ?? new Map();

    let resolvedSelfZone = selfZone;
    let rangeOpts;

    const entries = [];
    for (const peer of others.values()) {
      if (!peer || peer.id === self.id) continue;
      if (peer.camera !== true) continue;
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
      entries.push({
        peer,
        range,
        stream: remoteStreams.get(peer.id) ?? null,
        speaking: Boolean(peer.mic && peer.speaking),
        samePrivateZone: Boolean(range.samePrivateZone),
      });
    }

    entries.sort((a, b) => {
      const aPinned = a.peer.id === pinnedPeerId ? 1 : 0;
      const bPinned = b.peer.id === pinnedPeerId ? 1 : 0;
      if (aPinned !== bPinned) return bPinned - aPinned;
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

  function sync({ rangeByPeer = null, selfZone = undefined } = {}) {
    if (!strip || !doc) return { visibleRemote: [], overflowCount: 0, hasSelf: false };
    const self = getSelf?.() ?? null;
    const webcam = getWebcam?.() ?? null;
    const hasSelf = Boolean(self && webcam?.enabled && webcam?.localStream);
    const remoteEntries = getEligibleRemoteEntries({ rangeByPeer, selfZone });

    if (pinnedPeerId && !remoteEntries.some((entry) => entry.peer.id === pinnedPeerId)) {
      pinnedPeerId = null;
    }

    if (!hasSelf && remoteEntries.length === 0) {
      galleryExpanded = false;
      clearAll();
      return { visibleRemote: [], overflowCount: 0, hasSelf: false };
    }

    const maxVisible = isNarrowViewport() ? WEBCAM_MAX_REMOTE_NARROW : WEBCAM_MAX_REMOTE_DESKTOP;
    const visibleRemote = remoteEntries.slice(0, maxVisible);
    const overflowCount = Math.max(0, remoteEntries.length - visibleRemote.length);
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
      orderedNodes.push(tile.el);
      nextFocusMap.set('self', resolveSelfFocusTarget(tile));
    } else if (selfControlsOpen) {
      selfControlsOpen = false;
    }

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
      const hasStreamStr = String(Boolean(entry.stream));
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
      attachStreamToVideo(tile.video, entry.stream);
      orderedNodes.push(tile.el);
      nextFocusMap.set(key, tile.locateBtn || null);
    }

    for (const [key, tile] of [...tileNodes]) {
      if (!nextKeys.has(key)) {
        if (tile.video) tile.video.srcObject = null;
        tileNodes.delete(key);
      }
    }

    if (overflowCount > 0) {
      if (!overflowBtn) {
        overflowBtn = doc.createElement('button');
        overflowBtn.type = 'button';
        overflowBtn.className = 'webcam-bubble-overflow target-min';
        overflowBtn.addEventListener('click', (event) => {
          event?.stopPropagation?.();
          galleryExpanded = !galleryExpanded;
          sync();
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
          galleryExpanded = !galleryExpanded;
          sync();
        });
        collapseCache = { label: null, expanded: null };
      }
      const expandLabel = galleryExpanded ? t('webcam.collapseGallery') : t('webcam.expandGallery');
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
          if (focusedEntryKey === OVERFLOW_ENTRY_KEY && nextFocusMap.has(COLLAPSE_ENTRY_KEY)) {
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

    return {
      visibleRemote: visibleRemote.map((entry) => entry.peer),
      overflowCount,
      hasSelf,
      galleryExpanded,
      pinnedPeerId,
    };
  }

  function setGalleryExpanded(next) {
    galleryExpanded = Boolean(next);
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
      }
    }
    if (overflowCache) overflowCache.label = null;
    if (collapseCache) collapseCache.label = null;
    sync();
  }

  function reset() {
    galleryExpanded = false;
    pinnedPeerId = null;
    selfControlsOpen = false;
    stripState.hidden = null;
    stripState.expanded = null;
    stripState.privateZone = null;
    stripState.ariaLabel = null;
    clearAll();
  }

  return {
    sync,
    setGalleryExpanded,
    setPinnedPeer,
    refreshLocale,
    reset,
    get galleryExpanded() {
      return galleryExpanded;
    },
    get pinnedPeerId() {
      return pinnedPeerId;
    },
  };
}
