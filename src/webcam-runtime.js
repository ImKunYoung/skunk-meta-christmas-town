import { resolvePrivateVoiceZone, resolveSpotlightVoiceZone } from '../shared/voice.js';
import {
  isWebcamBackgroundPreset,
  normalizeWebcamBlurMode,
  WEBCAM_BLUR_INIT_TIMEOUT_MS,
} from '../shared/webcam.js';
import { bindBlurPrefetchIntent } from './blur-prefetch.js';
import { setElementHidden } from './focus.js';
import { mountTemplateRoot } from './hud-template-mount.js';
import {
  computePeerVoiceRange,
  DEFAULT_PRIVATE_VOICE_ZONES,
  DEFAULT_SPOTLIGHT_VOICE_ZONES,
} from './voice-range.js';
import { getWebcamVideoProfile, openWebcamStream, stopWebcamStream } from './webcam.js';
import { getWebcamBackgroundPresetLabelKey } from './webcam-backgrounds.js';
import { createWebcamBubblesHudController } from './webcam-bubbles-hud.js';
import { createWebcamPreviewBlurController } from './webcam-preview-blur.js';
import { createProximityWebcamController } from './webcam-rtc.js';

export { openWebcamStream, stopWebcamStream };

export const WEBCAM_BLUR_GATE_HTML = `<div id="webcam-blur-gate" class="webcam-blur-gate plaque" role="region" aria-label="Background blur privacy check" data-i18n-aria-label="webcam.blurGateRegionAria" data-mode="preparing" hidden>
<div class="webcam-blur-gate-head">
<p id="webcam-blur-gate-title" class="webcam-blur-gate-title" data-i18n="webcam.blurGatePreparingTitle">Preparing background blur</p>
<button id="webcam-blur-gate-close" type="button" class="button-quiet webcam-blur-gate-close target-min" aria-label="Close preview and keep camera off" data-i18n-aria-label="webcam.blurGateCloseAria"><span aria-hidden="true">&times;</span></button>
</div>
<div class="webcam-blur-gate-preview">
<video id="webcam-blur-gate-video" class="webcam-blur-gate-video is-mirrored" autoplay muted playsinline aria-label="Your webcam preview" data-i18n-aria-label="webcam.selfPreviewAria"></video>
<span id="webcam-blur-gate-badge" class="webcam-blur-gate-badge" data-i18n="webcam.blurGateNotShared">Not shared yet</span>
</div>
<div id="webcam-blur-gate-progress" class="webcam-blur-gate-progress" role="progressbar" aria-labelledby="webcam-blur-gate-title" aria-valuemin="0" aria-valuemax="100" hidden>
<span class="webcam-blur-gate-progress-bar"></span>
</div>
<p id="webcam-blur-gate-body" class="webcam-blur-gate-body" data-i18n="webcam.blurGatePreparingBody">Preparing background blur… Your camera stays private until blur is ready.</p>
<div id="webcam-blur-gate-actions" class="webcam-blur-gate-actions">
<button id="webcam-blur-gate-keep-off" type="button" class="webcam-blur-gate-primary" data-i18n="webcam.blurGateKeepOff">Keep camera off</button>
<button id="webcam-blur-gate-stream-raw" type="button" class="button-quiet webcam-blur-gate-secondary" data-i18n="webcam.blurGateStreamWithoutBlur" hidden>Stream without blur</button>
</div>
</div>`;

export const CAMERA_RECOVERY_HTML = `<div id="camera-recovery" class="mic-recovery plaque" role="region" aria-label="Camera recovery" data-i18n-aria-label="webcam.recoveryRegionAria" hidden>
<div class="mic-recovery-copy">
<p id="camera-recovery-title" class="mic-recovery-title"></p>
<p id="camera-recovery-steps" class="mic-recovery-steps"></p>
</div>
<div class="mic-recovery-actions">
<button id="camera-dismiss" type="button" class="button-quiet mic-dismiss" data-i18n="voice.dismiss">Dismiss</button>
<button id="camera-retry" type="button" class="mic-retry" data-i18n="webcam.retry">Retry camera</button>
</div>
</div>`;

export function mountWebcamHud(hudStack = null, doc = document) {
  const blurGateRoot = mountTemplateRoot({
    container: hudStack,
    containerId: 'hud-stack',
    existingId: 'webcam-blur-gate',
    html: WEBCAM_BLUR_GATE_HTML,
    anchorId: 'private-zone-badge',
    fallbackAnchorIds: ['spotlight-zone-badge', 'active-speaker-pill', 'mic-status'],
    doc,
  });
  const cameraRecovery = mountTemplateRoot({
    container: hudStack,
    containerId: 'hud-stack',
    existingId: 'camera-recovery',
    html: CAMERA_RECOVERY_HTML,
    anchorId: 'mic-recovery',
    fallbackAnchorIds: ['connection-banner'],
    doc,
  });
  return { blurGateRoot, cameraRecovery };
}

const WEBCAM_ERROR_KEYS = {
  denied: 'webcam.errorDenied',
  not_found: 'webcam.errorNotFound',
  busy: 'webcam.errorBusy',
  insecure: 'webcam.errorInsecure',
  unsupported: 'webcam.errorUnsupported',
  failed: 'webcam.errorFailed',
};

function attachVideoStream(videoEl, stream) {
  if (!videoEl) return;
  const next = stream ?? null;
  if (videoEl.srcObject !== next) {
    videoEl.srcObject = next;
  }
  if (next && typeof videoEl.play === 'function') {
    void videoEl.play().catch(() => {});
  }
}

export function createWebcamRuntime({
  strip,
  cameraButton = null,
  cameraRecovery,
  cameraRecoveryTitle,
  cameraRecoverySteps,
  cameraRetryButton,
  blurGate = null,
  onRestoreFocus = null,
  getSelf,
  others,
  getVoice,
  blockedPeers,
  isQuietMode,
  isGhostMode = () => false,
  narrowWebcamQuery,
  getIceServers,
  isCamerasLockedForSelf,
  getSavedCameraDeviceId,
  getSavedWebcamLowBandwidth,
  getSavedWebcamHideIncomingVideo = null,
  setSavedWebcamHideIncomingVideo = null,
  getSavedWebcamBlur,
  setSavedWebcamBlur,
  refreshCameraDevices,
  sendCameraState,
  sendRtcSignal,
  onButtonSync,
  onCameraLockedByHost,
  onLocateVisitor,
  announcer,
  t,
  doc,
  computeRange = computePeerVoiceRange,
  openStream = openWebcamStream,
  loadBlurProcessor = null,
  mediaDevices = null,
  PeerConnection = null,
  win = typeof window !== 'undefined' ? window : null,
  nav = typeof navigator !== 'undefined' ? navigator : null,
}) {
  let settingsPreviewRawStream = null;
  let settingsPreviewStream = null;
  let settingsPreviewState = 'off';
  let settingsErrorKey = null;
  let settingsPreviewGen = 0;
  let bubblesHud = null;
  let activeRangeByPeer = null;
  let activeSelfZone;
  let lastBlurGateMode = null;
  const settingsPreviewSubscribers = new Set();

  function resolveGateEffectMode() {
    if (rtc.blurMode && rtc.blurMode !== 'off') return rtc.blurMode;
    return rtc.preferredBlurMode || 'light';
  }

  function resolveFallbackErrorKey(mode) {
    return isWebcamBackgroundPreset(mode) ? 'webcam.presetFallback' : 'webcam.blurFallback';
  }

  function hideRecovery() {
    if (!cameraRecovery) return;
    setElementHidden(cameraRecovery, true, {
      doc,
      candidates: cameraButton ? [cameraButton] : [],
      fallback: onRestoreFocus,
    });
    delete cameraRecovery.dataset.reason;
    if (cameraRecoveryTitle) cameraRecoveryTitle.textContent = '';
    if (cameraRecoverySteps) cameraRecoverySteps.textContent = '';
  }

  function showRecovery(reason) {
    if (!cameraRecovery) return;
    if (reason === 'locked') {
      hideRecovery();
      return;
    }
    const key = WEBCAM_ERROR_KEYS[reason] || 'webcam.errorFailed';
    const message = t(key);
    cameraRecovery.dataset.reason = reason || 'failed';
    if (cameraRecoveryTitle) cameraRecoveryTitle.textContent = t('hud.webcam');
    if (cameraRecoverySteps) cameraRecoverySteps.textContent = message;
    if (cameraRetryButton) {
      cameraRetryButton.hidden = reason === 'unsupported' || reason === 'insecure';
    }
    cameraRecovery.hidden = false;
    announcer.announcePolite(message, { dedupeKey: 'camera-recovery', forceRepeat: true });
  }

  function syncBlurGateUI() {
    if (!blurGate?.root) return;
    const isPreparingPreflight = rtc.blurState === 'preparing' && !rtc.enabled;
    const isPausedFallback = rtc.blurState === 'blur_failed_paused';
    const visible = isPreparingPreflight || isPausedFallback;
    const nextMode = isPausedFallback ? 'paused' : isPreparingPreflight ? 'preparing' : null;
    const prevMode = lastBlurGateMode;
    lastBlurGateMode = nextMode;

    if (prevMode === 'preparing' && nextMode !== 'preparing') {
      announcer?.resetKey?.('webcam-blur-gate-preparing');
    }

    if (!visible) {
      setElementHidden(blurGate.root, true, {
        doc,
        candidates: cameraButton ? [cameraButton] : [],
        fallback: onRestoreFocus,
      });
      if (blurGate.progressEl) {
        blurGate.progressEl.hidden = true;
        blurGate.progressEl.removeAttribute?.('aria-valuetext');
      }
      if (blurGate.videoEl) {
        blurGate.videoEl.srcObject = null;
      }
      return;
    }

    blurGate.root.hidden = false;
    blurGate.root.dataset.mode = nextMode;

    const effectMode = resolveGateEffectMode();
    const isPreset = isWebcamBackgroundPreset(effectMode);
    const presetKey = isPreset ? getWebcamBackgroundPresetLabelKey(effectMode) : null;
    const presetName = presetKey ? t(presetKey) : effectMode;
    const preparingBody = isPreset
      ? t('webcam.presetGatePreparingBody', { name: presetName })
      : t('webcam.blurGatePreparingBody');
    const unavailableBody = isPreset
      ? t('webcam.presetGateUnavailableBody', { name: presetName })
      : t('webcam.blurGateUnavailableBody');

    blurGate.root.setAttribute?.(
      'aria-label',
      t(isPreset ? 'webcam.presetGateRegionAria' : 'webcam.blurGateRegionAria'),
    );

    if (blurGate.titleEl) {
      blurGate.titleEl.textContent = t(
        isPausedFallback
          ? isPreset
            ? 'webcam.presetGateUnavailableTitle'
            : 'webcam.blurGateUnavailableTitle'
          : isPreset
            ? 'webcam.presetGatePreparingTitle'
            : 'webcam.blurGatePreparingTitle',
      );
    }
    if (blurGate.bodyEl) {
      blurGate.bodyEl.textContent = isPausedFallback ? unavailableBody : preparingBody;
    }
    if (blurGate.badgeEl) {
      blurGate.badgeEl.textContent = t('webcam.blurGateNotShared');
    }
    if (blurGate.progressEl) {
      blurGate.progressEl.hidden = !isPreparingPreflight;
      if (isPreparingPreflight) {
        blurGate.progressEl.setAttribute?.(
          'aria-valuetext',
          isPreset ? t('webcam.presetPreparing', { name: presetName }) : t('webcam.blurPreparing'),
        );
        blurGate.progressEl.style?.setProperty?.(
          '--blur-init-timeout',
          `${WEBCAM_BLUR_INIT_TIMEOUT_MS}ms`,
        );
      } else {
        blurGate.progressEl.removeAttribute?.('aria-valuetext');
      }
    }
    if (blurGate.keepOffBtn) {
      blurGate.keepOffBtn.textContent = t('webcam.blurGateKeepOff');
    }
    if (blurGate.streamRawBtn) {
      setElementHidden(blurGate.streamRawBtn, !isPausedFallback, {
        doc,
        candidates: [blurGate.keepOffBtn, cameraButton],
        fallback: onRestoreFocus,
      });
      blurGate.streamRawBtn.textContent = t(
        isPreset ? 'webcam.presetGateStreamWithoutBackground' : 'webcam.blurGateStreamWithoutBlur',
      );
    }
    if (blurGate.closeBtn) {
      blurGate.closeBtn.setAttribute('aria-label', t('webcam.blurGateCloseAria'));
    }
    if (blurGate.videoEl) {
      blurGate.videoEl.classList?.toggle?.('is-mirrored', rtc.mirrored !== false);
      attachVideoStream(blurGate.videoEl, rtc.rawStream);
    }
    if (nextMode === 'preparing' && prevMode !== 'preparing') {
      announcer?.announcePolite?.(preparingBody, {
        dedupeKey: 'webcam-blur-gate-preparing',
        forceRepeat: true,
      });
    }
  }

  function getSettingsPreviewState() {
    const activeStream =
      settingsPreviewState === 'on'
        ? rtc.enabled && rtc.localStream
          ? rtc.localStream
          : settingsPreviewStream
        : null;
    return {
      state: settingsPreviewState,
      stream: activeStream,
      errorKey: settingsErrorKey,
      lowBandwidth: Boolean(rtc.lowBandwidth),
      hideIncomingVideo: Boolean(rtc.hideIncomingVideo),
      blurMode: rtc.blurMode || 'off',
      blurPending: Boolean(rtc.blurPending),
      blurPaused: Boolean(rtc.blurPaused),
    };
  }

  function renderSettingsUI() {
    if (settingsPreviewSubscribers.size === 0) return;
    const snapshot = getSettingsPreviewState();
    for (const listener of settingsPreviewSubscribers) {
      listener(snapshot);
    }
  }

  function subscribeSettingsPreview(listener) {
    if (typeof listener !== 'function') return () => {};
    settingsPreviewSubscribers.add(listener);
    listener(getSettingsPreviewState());
    return () => {
      settingsPreviewSubscribers.delete(listener);
      if (settingsPreviewSubscribers.size === 0 && settingsPreviewState !== 'off') {
        stopSettingsPreview({ clearError: false });
      }
    };
  }

  const rtc = createProximityWebcamController({
    getSelf,
    others,
    getVoice,
    blockedPeers,
    isQuietMode,
    isGhostMode,
    isNarrowViewport: () => Boolean(narrowWebcamQuery?.matches),
    getIceServers,
    isCamerasLockedForSelf,
    sendCameraState,
    sendRtcSignal,
    computeRange,
    loadBlurProcessor,
    mediaDevices,
    PeerConnection,
    win,
    nav,
    onStateChange: () => {
      onButtonSync?.();
      if (rtc.enabled) {
        hideRecovery();
      }
      syncBlurGateUI();
      renderSettingsUI();
      bubblesHud?.sync(
        activeRangeByPeer
          ? { rangeByPeer: activeRangeByPeer, selfZone: activeSelfZone }
          : undefined,
      );
    },
    onError: (reason) => {
      if (reason === 'locked') {
        onCameraLockedByHost?.();
      } else {
        showRecovery(reason);
      }
    },
    onBlurFallback: () => {
      const fallbackKey = resolveFallbackErrorKey(resolveGateEffectMode());
      settingsErrorKey = fallbackKey;
      syncBlurGateUI();
      renderSettingsUI();
      bubblesHud?.sync();
      announcer.announcePolite(t(fallbackKey), {
        dedupeKey: 'webcam-blur-fallback',
        forceRepeat: true,
      });
    },
    onTrackEnded: () => {
      announcer.announcePolite(t('webcam.disconnected'), { dedupeKey: 'webcam-ended' });
    },
  });

  const initialDeviceId = getSavedCameraDeviceId?.() || '';
  if (initialDeviceId) void rtc.setDeviceId(initialDeviceId);
  if (getSavedWebcamLowBandwidth?.()) void rtc.setLowBandwidth(true);
  if (getSavedWebcamHideIncomingVideo?.()) rtc.setHideIncomingVideo(true);
  const initialBlur = normalizeWebcamBlurMode(getSavedWebcamBlur?.());
  if (initialBlur !== 'off') void rtc.setBlurMode(initialBlur);

  bubblesHud = createWebcamBubblesHudController({
    strip,
    getSelf,
    others,
    getVoice,
    getWebcam: () => rtc,
    blockedPeers,
    isQuietMode,
    isGhostMode,
    isNarrowViewport: () => Boolean(narrowWebcamQuery?.matches),
    onLocateVisitor,
    onToggleMirror: () => {
      rtc.toggleMirrored();
      bubblesHud.sync();
    },
    onToggleBlur: () => {
      const nextMode = rtc.blurMode === 'off' ? rtc.preferredBlurMode : 'off';
      void handleBlurModeChange(nextMode, { announceToggle: true });
    },
    onToggleHideIncomingVideo: (nextValue) => {
      handleHideIncomingVideoChange(
        nextValue === undefined ? !rtc.hideIncomingVideo : Boolean(nextValue),
      );
    },
    onGalleryStateChange: (nextState) => {
      rtc.setGalleryState(nextState, { rangeByPeer: activeRangeByPeer });
    },
    announcer,
    fallbackTargets: cameraButton ? [cameraButton] : [],
    onRestoreFocus,
    t,
    doc,
    computeRange,
  });

  const settingsPreviewBlur = createWebcamPreviewBlurController({
    loadCreateProcessor: async () =>
      typeof loadBlurProcessor === 'function'
        ? await loadBlurProcessor()
        : (await import('./webcam-blur.js')).createWebcamBlurProcessor,
    getProfile: getWebcamVideoProfile,
    onStreamChange: (stream) => {
      settingsPreviewStream = stream;
      renderSettingsUI();
    },
    onFallback: ({ mode, rawStream }) => {
      const fallbackKey = resolveFallbackErrorKey(mode);
      settingsPreviewStream = rawStream;
      settingsErrorKey = fallbackKey;
      setSavedWebcamBlur?.('off');
      void rtc.setBlurMode('off');
      renderSettingsUI();
      announcer.announcePolite(t(fallbackKey), {
        dedupeKey: 'webcam-blur-fallback',
        forceRepeat: true,
      });
    },
  });

  function stopSettingsPreview({ clearError = false } = {}) {
    settingsPreviewGen += 1;
    settingsPreviewBlur.stop();
    if (settingsPreviewRawStream) {
      stopWebcamStream(settingsPreviewRawStream);
      settingsPreviewRawStream = null;
    }
    settingsPreviewStream = null;
    settingsPreviewState = 'off';
    if (clearError) settingsErrorKey = null;
    renderSettingsUI();
  }

  async function applyBlurToSettingsPreview(myGen) {
    if (!settingsPreviewRawStream || settingsPreviewState !== 'on' || rtc.enabled) return;
    await settingsPreviewBlur.apply({
      rawStream: settingsPreviewRawStream,
      blurMode: rtc.blurMode,
      lowBandwidth: rtc.lowBandwidth,
      isStale: () =>
        myGen !== settingsPreviewGen ||
        !settingsPreviewRawStream ||
        settingsPreviewState !== 'on' ||
        rtc.enabled,
    });
  }

  async function toggleSettingsPreview() {
    if (settingsPreviewState === 'on' || settingsPreviewState === 'pending') {
      stopSettingsPreview({ clearError: true });
      return;
    }
    if (settingsPreviewSubscribers.size === 0) {
      return;
    }
    const myGen = ++settingsPreviewGen;
    settingsErrorKey = null;
    if (rtc.enabled && rtc.localStream) {
      settingsPreviewState = 'on';
      renderSettingsUI();
      announcer?.announcePolite?.(t('webcam.previewActive'), {
        dedupeKey: 'settings-camera-preview',
      });
      return;
    }
    settingsPreviewState = 'pending';
    renderSettingsUI();
    announcer?.announcePolite?.(t('webcam.previewPending'), {
      dedupeKey: 'settings-camera-preview',
    });
    const res = await openStream({
      deviceId: rtc.selectedDeviceId || getSavedCameraDeviceId?.() || '',
      lowBandwidth: rtc.lowBandwidth,
      mediaDevices,
      win,
      nav,
    });
    if (myGen !== settingsPreviewGen || settingsPreviewSubscribers.size === 0) {
      if (res.stream) stopWebcamStream(res.stream);
      return;
    }
    if (!res.ok || !res.stream) {
      settingsPreviewState = 'off';
      settingsErrorKey = WEBCAM_ERROR_KEYS[res.reason] || 'webcam.errorFailed';
      renderSettingsUI();
      announcer?.announcePolite?.(t(settingsErrorKey), {
        dedupeKey: 'settings-camera-preview-error',
        forceRepeat: true,
      });
      return;
    }
    settingsPreviewRawStream = res.stream;
    settingsPreviewStream = res.stream;
    settingsPreviewState = 'on';
    if (rtc.blurMode !== 'off') {
      await applyBlurToSettingsPreview(myGen);
      if (myGen !== settingsPreviewGen) return;
    }
    renderSettingsUI();
    announcer?.announcePolite?.(t('webcam.previewActive'), {
      dedupeKey: 'settings-camera-preview',
    });
    void refreshCameraDevices?.();
  }

  async function handleBlurModeChange(nextMode, { announceToggle = false } = {}) {
    const previousMode = rtc.blurMode;
    const normalized = normalizeWebcamBlurMode(nextMode);
    setSavedWebcamBlur?.(normalized);
    settingsErrorKey = null;
    const res = await rtc.setBlurMode(normalized);
    syncBlurGateUI();
    bubblesHud.sync();
    if (res.ok && settingsPreviewState === 'on' && !rtc.enabled) {
      await applyBlurToSettingsPreview(settingsPreviewGen);
    }
    if (res.ok && announceToggle && rtc.blurMode === normalized) {
      let announceText;
      if (normalized === 'off') {
        announceText = t(
          isWebcamBackgroundPreset(previousMode)
            ? 'webcam.presetOffAnnounce'
            : 'webcam.blurOffAnnounce',
        );
      } else if (isWebcamBackgroundPreset(normalized)) {
        const presetKey = getWebcamBackgroundPresetLabelKey(normalized);
        announceText = t('webcam.presetOnAnnounce', {
          name: presetKey ? t(presetKey) : normalized,
        });
      } else {
        announceText = t('webcam.blurOnAnnounce');
      }
      announcer.announcePolite(announceText, { dedupeKey: 'webcam-blur-toggle' });
    }
    renderSettingsUI();
    return res;
  }

  async function handleLowBandwidthChange(nextValue) {
    await rtc.setLowBandwidth(nextValue);
    if (settingsPreviewState === 'on' && !rtc.enabled) {
      stopSettingsPreview({ clearError: true });
      await toggleSettingsPreview();
    }
    renderSettingsUI();
  }

  function handleHideIncomingVideoChange(nextValue) {
    const next = Boolean(nextValue);
    setSavedWebcamHideIncomingVideo?.(next);
    rtc.setHideIncomingVideo(next);
    bubblesHud.sync(
      activeRangeByPeer ? { rangeByPeer: activeRangeByPeer, selfZone: activeSelfZone } : undefined,
    );
    renderSettingsUI();
    announcer?.announcePolite?.(
      t(next ? 'webcam.incomingVideoPausedAnnounce' : 'webcam.incomingVideoResumedAnnounce'),
      { dedupeKey: 'webcam-hide-incoming-video', forceRepeat: true },
    );
    return next;
  }

  function keepCameraOff() {
    rtc.disable({ notifyServer: true });
    syncBlurGateUI();
    renderSettingsUI();
    announcer.announcePolite(t('webcam.cameraOffAnnounce'), { dedupeKey: 'camera-toggle' });
  }

  function streamWithoutBlur() {
    setSavedWebcamBlur?.('off');
    settingsErrorKey = null;
    const res = rtc.confirmStreamWithoutBlur();
    syncBlurGateUI();
    renderSettingsUI();
    if (res.ok) {
      announcer.announcePolite(t('webcam.cameraOnAnnounce'), { dedupeKey: 'camera-toggle' });
      void refreshCameraDevices?.();
    }
    return res;
  }

  if (blurGate?.keepOffBtn) {
    blurGate.keepOffBtn.addEventListener('click', () => {
      keepCameraOff();
    });
  }
  if (blurGate?.closeBtn) {
    blurGate.closeBtn.addEventListener('click', () => {
      keepCameraOff();
    });
  }
  if (blurGate?.streamRawBtn) {
    blurGate.streamRawBtn.addEventListener('click', () => {
      streamWithoutBlur();
    });
  }

  async function toggleCamera() {
    if (!rtc.enabled && !rtc.pending && !rtc.blurPaused && isCamerasLockedForSelf()) {
      onCameraLockedByHost?.();
      return;
    }
    stopSettingsPreview({ clearError: true });
    const res = await rtc.toggle();
    if (res.ok) {
      announcer.announcePolite(
        t(res.enabled ? 'webcam.cameraOnAnnounce' : 'webcam.cameraOffAnnounce'),
        { dedupeKey: 'camera-toggle' },
      );
      if (res.enabled) void refreshCameraDevices?.();
    }
  }

  function handleDeviceChange(nextId) {
    void rtc.setDeviceId(nextId);
    if (settingsPreviewState === 'on' && !rtc.enabled) {
      stopSettingsPreview({ clearError: true });
      void toggleSettingsPreview();
    }
  }

  function computeSharedRange() {
    const self = getSelf?.() ?? null;
    if (!self || !others || isQuietMode?.() || isGhostMode?.()) {
      return { rangeByPeer: null, selfZone: undefined };
    }
    const voice = getVoice?.() ?? null;
    const selfZone = resolvePrivateVoiceZone(self, DEFAULT_PRIVATE_VOICE_ZONES);
    const selfSpotlight = resolveSpotlightVoiceZone(self, DEFAULT_SPOTLIGHT_VOICE_ZONES);
    const rangeOpts = {
      zones: DEFAULT_PRIVATE_VOICE_ZONES,
      selfZone,
      spotlightZones: DEFAULT_SPOTLIGHT_VOICE_ZONES,
      selfSpotlight,
    };
    const rangeByPeer = new Map();
    const localEnabled = Boolean(rtc.enabled);
    for (const peer of others.values()) {
      if (!peer || peer.id === self.id) continue;
      if (!localEnabled && peer.camera !== true && peer.mic !== true && peer.speaking !== true) {
        continue;
      }
      if (blockedPeers?.has?.(peer.id)) continue;
      if (voice?.isPeerMuted?.(peer.id)) continue;
      rangeByPeer.set(peer.id, computeRange(self, peer, rangeOpts));
    }
    return { rangeByPeer, selfZone };
  }

  function syncProximity() {
    const { rangeByPeer, selfZone } = computeSharedRange();
    const prevRangeByPeer = activeRangeByPeer;
    const prevSelfZone = activeSelfZone;
    activeRangeByPeer = rangeByPeer;
    activeSelfZone = selfZone;
    try {
      rtc.reconcilePeers({
        rangeByPeer,
        galleryExpanded: bubblesHud.galleryExpanded,
        pageIndex: bubblesHud.pageIndex,
        pinnedPeerId: bubblesHud.pinnedPeerId,
      });
      bubblesHud.sync({ rangeByPeer, selfZone });
    } finally {
      activeRangeByPeer = prevRangeByPeer;
      activeSelfZone = prevSelfZone;
    }
  }

  narrowWebcamQuery?.addEventListener?.('change', syncProximity);
  bindBlurPrefetchIntent(cameraButton, { doc, nav });

  return {
    rtc,
    bubblesHud,
    hideRecovery,
    stopSettingsPreview,
    toggleSettingsPreview,
    getSettingsPreviewState,
    subscribeSettingsPreview,
    keepCameraOff,
    streamWithoutBlur,
    toggleCamera,
    handleDeviceChange,
    handleBlurModeChange,
    handleLowBandwidthChange,
    handleHideIncomingVideoChange,
    syncProximity,
    refreshLocale() {
      bubblesHud.refreshLocale();
      syncBlurGateUI();
      renderSettingsUI();
    },
    reset({ notifyServer = false } = {}) {
      rtc.reset({ notifyServer });
      bubblesHud.reset();
      stopSettingsPreview({ clearError: true });
      syncBlurGateUI();
      hideRecovery();
    },
  };
}
