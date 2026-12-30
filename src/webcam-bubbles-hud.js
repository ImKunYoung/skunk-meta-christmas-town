import { resolvePrivateVoiceZone, resolveSpotlightVoiceZone } from '../shared/voice.js';
import { WEBCAM_MAX_REMOTE_DESKTOP, WEBCAM_MAX_REMOTE_NARROW } from '../shared/webcam.js';
import {
  computePeerVoiceRange,
  DEFAULT_PRIVATE_VOICE_ZONES,
  DEFAULT_SPOTLIGHT_VOICE_ZONES,
} from './voice-range.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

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
  if (videoEl.srcObject !== stream) {
    videoEl.srcObject = stream ?? null;
  }
  if (stream && typeof videoEl.play === 'function') {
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
  t = (key) => key,
  zones = DEFAULT_PRIVATE_VOICE_ZONES,
  spotlightZones = DEFAULT_SPOTLIGHT_VOICE_ZONES,
  doc = typeof document !== 'undefined' ? document : null,
} = {}) {
  let galleryExpanded = false;
  let pinnedPeerId = null;
  // Map<key, { el, video, nameEl, micIcon, pinBtn }>
  const tileNodes = new Map();
  let overflowBtn = null;
  let collapseBtn = null;

  function clearAll() {
    if (!strip) return;
    for (const tile of tileNodes.values()) {
      if (tile.video) tile.video.srcObject = null;
    }
    tileNodes.clear();
    overflowBtn = null;
    collapseBtn = null;
    strip.hidden = true;
    strip.dataset.expanded = 'false';
    strip.replaceChildren?.();
  }

  function createSelfTile(self, webcam) {
    const wrapper = doc.createElement('div');
    wrapper.className = 'webcam-bubble webcam-bubble-self';
    wrapper.dataset.peerId = 'self';

    const video = doc.createElement('video');
    video.className = 'webcam-bubble-video';
    video.autoplay = true;
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('muted', '');
    video.setAttribute('aria-label', t('webcam.selfPreviewAria'));

    const actions = doc.createElement('div');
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

    const blurActive = Boolean(webcam?.blurMode && webcam.blurMode !== 'off');
    const blurBtn = doc.createElement('button');
    blurBtn.type = 'button';
    blurBtn.className = 'webcam-bubble-action webcam-bubble-blur';
    const blurLabel = blurActive ? t('webcam.blurToggleOff') : t('webcam.blurToggleOn');
    blurBtn.setAttribute('aria-label', blurLabel);
    blurBtn.setAttribute('aria-pressed', String(blurActive));
    blurBtn.title = blurLabel;
    blurBtn.append(createSvgIcon(doc, 'icon-blur', 'webcam-bubble-action-icon'));
    blurBtn.addEventListener('click', (event) => {
      event?.stopPropagation?.();
      onToggleBlur();
    });

    actions.append(flipBtn, blurBtn);

    const footer = doc.createElement('div');
    footer.className = 'webcam-bubble-footer';

    const nameEl = doc.createElement('span');
    nameEl.className = 'webcam-bubble-name';
    nameEl.textContent = t('webcam.youLabel');

    const micIcon = createSvgIcon(
      doc,
      self?.mic ? 'icon-mic' : 'icon-mic-muted',
      'webcam-bubble-mic-icon',
    );

    footer.append(nameEl, micIcon);
    wrapper.append(video, actions, footer);
    if (webcam?.mirrored !== false) {
      video.classList.add('is-mirrored');
    }
    return { el: wrapper, video, nameEl, micIcon, flipBtn, blurBtn, pinBtn: null };
  }

  function createRemoteTile(peer) {
    const wrapper = doc.createElement('div');
    wrapper.className = 'webcam-bubble webcam-bubble-remote';
    wrapper.dataset.peerId = peer.id;

    const locateBtn = doc.createElement('button');
    locateBtn.type = 'button';
    locateBtn.className = 'webcam-bubble-hit';
    const locateLabel = t('webcam.locatePeerAria', { name: String(peer.name ?? '') });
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
    nameEl.textContent = String(peer.name ?? '');

    const micIcon = createSvgIcon(
      doc,
      peer.mic ? 'icon-mic' : 'icon-mic-muted',
      'webcam-bubble-mic-icon',
    );

    footer.append(nameEl, micIcon);
    wrapper.append(locateBtn, pinBtn, footer);
    return { el: wrapper, video, fallback, locateBtn, nameEl, micIcon, pinBtn };
  }

  function updateMicIcon(micIcon, isMicOn, isSpeaking) {
    if (!micIcon) return;
    const use = micIcon.firstChild;
    if (use && typeof use.setAttribute === 'function') {
      use.setAttribute('href', isMicOn ? '#icon-mic' : '#icon-mic-muted');
    }
    micIcon.classList?.toggle?.('is-speaking', Boolean(isMicOn && isSpeaking));
    micIcon.classList?.toggle?.('is-muted', !isMicOn);
  }

  function getEligibleRemoteEntries({ rangeByPeer = null } = {}) {
    const self = getSelf?.() ?? null;
    if (!self || !others || isQuietMode()) return [];
    const voice = getVoice?.() ?? null;
    const webcam = getWebcam?.() ?? null;
    const remoteStreams = webcam?.getRemoteStreams?.() ?? new Map();

    const selfZone = resolvePrivateVoiceZone(self, zones);
    const selfSpotlight = resolveSpotlightVoiceZone(self, spotlightZones);
    const rangeOpts = { zones, selfZone, spotlightZones, selfSpotlight };

    const entries = [];
    for (const peer of others.values()) {
      if (!peer || peer.id === self.id) continue;
      if (peer.camera !== true) continue;
      if (blockedPeers?.has?.(peer.id)) continue;
      if (voice?.isPeerMuted?.(peer.id)) continue;
      const range = rangeByPeer?.get?.(peer.id) ?? computePeerVoiceRange(self, peer, rangeOpts);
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

  function sync({ rangeByPeer = null } = {}) {
    if (!strip || !doc) return { visibleRemote: [], overflowCount: 0, hasSelf: false };
    const self = getSelf?.() ?? null;
    const webcam = getWebcam?.() ?? null;
    const hasSelf = Boolean(self && webcam?.enabled && webcam?.localStream);
    const remoteEntries = getEligibleRemoteEntries({ rangeByPeer });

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
    const inPrivateZone = Boolean(self && resolvePrivateVoiceZone(self, zones));

    strip.hidden = false;
    strip.dataset.expanded = galleryExpanded ? 'true' : 'false';
    strip.dataset.privateZone = inPrivateZone ? 'true' : 'false';

    const nextKeys = new Set();
    const orderedNodes = [];

    if (hasSelf) {
      nextKeys.add('self');
      let tile = tileNodes.get('self');
      if (!tile) {
        tile = createSelfTile(self, webcam);
        tileNodes.set('self', tile);
      }
      tile.nameEl.textContent = t('webcam.youLabel');
      tile.video.classList?.toggle?.('is-mirrored', webcam.mirrored !== false);
      tile.el.dataset.speaking = String(Boolean(self.mic && self.speaking));
      tile.el.dataset.pinned = 'false';
      if (tile.flipBtn) {
        const flipLabel = t('webcam.flipSelfView');
        tile.flipBtn.setAttribute('aria-label', flipLabel);
        tile.flipBtn.title = flipLabel;
      }
      if (tile.blurBtn) {
        const blurActive = Boolean(webcam?.blurMode && webcam.blurMode !== 'off');
        const blurLabel = blurActive ? t('webcam.blurToggleOff') : t('webcam.blurToggleOn');
        tile.blurBtn.setAttribute('aria-pressed', String(blurActive));
        tile.blurBtn.setAttribute('aria-label', blurLabel);
        tile.blurBtn.title = blurLabel;
      }
      updateMicIcon(tile.micIcon, Boolean(self.mic), Boolean(self.speaking));
      attachStreamToVideo(tile.video, webcam.localStream);
      orderedNodes.push(tile.el);
    }

    for (const entry of visibleRemote) {
      const key = `peer:${entry.peer.id}`;
      nextKeys.add(key);
      let tile = tileNodes.get(key);
      if (!tile) {
        tile = createRemoteTile(entry.peer);
        tileNodes.set(key, tile);
      }
      const isPinned = entry.peer.id === pinnedPeerId;
      tile.nameEl.textContent = String(entry.peer.name ?? '');
      tile.el.dataset.speaking = String(entry.speaking);
      tile.el.dataset.pinned = String(isPinned);
      tile.el.dataset.hasStream = String(Boolean(entry.stream));
      if (entry.peer.color) {
        tile.el.style?.setProperty?.('--avatar-color', entry.peer.color);
      }
      if (tile.pinBtn) {
        tile.pinBtn.setAttribute('aria-pressed', String(isPinned));
        const pinLabel = isPinned ? t('webcam.unpinSpeaker') : t('webcam.pinSpeaker');
        tile.pinBtn.setAttribute('aria-label', pinLabel);
        tile.pinBtn.title = pinLabel;
        tile.pinBtn.hidden = !(galleryExpanded || inPrivateZone || isPinned);
      }
      updateMicIcon(tile.micIcon, Boolean(entry.peer.mic), entry.speaking);
      attachStreamToVideo(tile.video, entry.stream);
      orderedNodes.push(tile.el);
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
      }
      overflowBtn.textContent = `+${overflowCount}`;
      const label = t('webcam.overflowAria', { count: overflowCount });
      overflowBtn.setAttribute('aria-label', label);
      overflowBtn.setAttribute('aria-expanded', String(galleryExpanded));
      overflowBtn.title = label;
      orderedNodes.push(overflowBtn);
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
      }
      const expandLabel = galleryExpanded ? t('webcam.collapseGallery') : t('webcam.expandGallery');
      collapseBtn.setAttribute('aria-label', expandLabel);
      collapseBtn.setAttribute('aria-expanded', String(galleryExpanded));
      collapseBtn.title = expandLabel;
      orderedNodes.push(collapseBtn);
    }

    // Reconcile DOM children without tearing down existing video elements unnecessarily
    const currentChildren = Array.from(strip.children ?? []);
    const sameOrder =
      currentChildren.length === orderedNodes.length &&
      currentChildren.every((child, idx) => child === orderedNodes[idx]);
    if (!sameOrder) {
      strip.replaceChildren?.(...orderedNodes);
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
      strip.setAttribute('aria-label', t('webcam.stripAria'));
    }
    sync();
  }

  function reset() {
    galleryExpanded = false;
    pinnedPeerId = null;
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
