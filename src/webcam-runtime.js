import { resolvePrivateVoiceZone, resolveSpotlightVoiceZone } from '../shared/voice.js';
import { normalizeWebcamBlurMode, WEBCAM_BLUR_INIT_TIMEOUT_MS } from '../shared/webcam.js';
import { setElementHidden } from './focus.js';
import {
  computePeerVoiceRange,
  DEFAULT_PRIVATE_VOICE_ZONES,
  DEFAULT_SPOTLIGHT_VOICE_ZONES,
} from './voice-range.js';
import { getWebcamVideoProfile, openWebcamStream, stopWebcamStream } from './webcam.js';
import { createWebcamBubblesHudController } from './webcam-bubbles-hud.js';
import { createProximityWebcamController } from './webcam-rtc.js';

export { openWebcamStream, stopWebcamStream };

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

export function createSettingsWebcamPreviewSubscriber({
  webcamPreviewToggle = null,
  webcamPreviewLabel = null,
  webcamSettingsPreview = null,
  webcamSettingsPreviewVideo = null,
  webcamSettingsStatus = null,
  webcamSettingsRecovery = null,
  webcamLowBandwidthInput = null,
  webcamBlurGroup = null,
  syncToggleButton,
  t = (key) => key,
} = {}) {
  return function applySettingsWebcamSnapshot(snapshot) {
    if (!snapshot) return;
    const active = snapshot.state === 'on';
    const pending = snapshot.state === 'pending';
    const errorText = snapshot.errorKey ? t(snapshot.errorKey) : '';
    const statusText = pending
      ? t('webcam.previewPending')
      : active
        ? t('webcam.previewActive')
        : '';
    if (webcamPreviewToggle && typeof syncToggleButton === 'function') {
      const describedByIds = [];
      if (statusText && webcamSettingsStatus) {
        describedByIds.push(webcamSettingsStatus.id || 'webcam-settings-status');
      }
      if (errorText && webcamSettingsRecovery) {
        describedByIds.push(webcamSettingsRecovery.id || 'webcam-settings-recovery');
      }
      syncToggleButton(webcamPreviewToggle, {
        pressed: active,
        state: snapshot.state || 'off',
        label: active ? t('arrival.stopCameraPreview') : t('arrival.testCamera'),
        labelEl: webcamPreviewLabel,
        ariaLabel: null,
        describedBy: describedByIds.length > 0 ? describedByIds.join(' ') : null,
      });
    }
    if (webcamSettingsPreview) {
      webcamSettingsPreview.hidden = !active;
    }
    if (webcamSettingsPreviewVideo) {
      attachVideoStream(webcamSettingsPreviewVideo, active ? snapshot.stream : null);
    }
    if (webcamSettingsStatus) {
      webcamSettingsStatus.hidden = !statusText;
      webcamSettingsStatus.textContent = statusText;
    }
    if (webcamSettingsRecovery) {
      webcamSettingsRecovery.hidden = !errorText;
      webcamSettingsRecovery.textContent = errorText;
    }
    if (webcamLowBandwidthInput) {
      webcamLowBandwidthInput.checked = Boolean(snapshot.lowBandwidth);
    }
    if (webcamBlurGroup) {
      const activeMode =
        snapshot.blurPending || snapshot.blurPaused ? null : snapshot.blurMode || 'off';
      const buttons = webcamBlurGroup.querySelectorAll?.('[data-blur-mode]') ?? [];
      for (const btn of buttons) {
        const mode = btn.dataset?.blurMode;
        btn.setAttribute('aria-pressed', String(activeMode !== null && mode === activeMode));
      }
    }
  };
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
  narrowWebcamQuery,
  getIceServers,
  isCamerasLockedForSelf,
  getSavedCameraDeviceId,
  getSavedWebcamLowBandwidth,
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
  let settingsPreviewBlurProcessor = null;
  let settingsPreviewStream = null;
  let settingsPreviewState = 'off';
  let settingsErrorKey = null;
  let settingsPreviewGen = 0;
  let bubblesHud = null;
  let activeRangeByPeer = null;
  let activeSelfZone;
  const settingsPreviewSubscribers = new Set();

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

    if (!visible) {
      blurGate.root.hidden = true;
      if (blurGate.videoEl) {
        blurGate.videoEl.srcObject = null;
      }
      return;
    }

    blurGate.root.hidden = false;
    blurGate.root.dataset.mode = isPausedFallback ? 'paused' : 'preparing';

    if (blurGate.titleEl) {
      blurGate.titleEl.textContent = t(
        isPausedFallback ? 'webcam.blurGateUnavailableTitle' : 'webcam.blurGatePreparingTitle',
      );
    }
    if (blurGate.bodyEl) {
      blurGate.bodyEl.textContent = t(
        isPausedFallback ? 'webcam.blurGateUnavailableBody' : 'webcam.blurGatePreparingBody',
      );
    }
    if (blurGate.badgeEl) {
      blurGate.badgeEl.textContent = t('webcam.blurGateNotShared');
    }
    if (blurGate.progressEl) {
      blurGate.progressEl.hidden = !isPreparingPreflight;
      if (isPreparingPreflight) {
        blurGate.progressEl.style?.setProperty?.(
          '--blur-init-timeout',
          `${WEBCAM_BLUR_INIT_TIMEOUT_MS}ms`,
        );
      }
    }
    if (blurGate.keepOffBtn) {
      blurGate.keepOffBtn.textContent = t('webcam.blurGateKeepOff');
    }
    if (blurGate.streamRawBtn) {
      blurGate.streamRawBtn.hidden = !isPausedFallback;
      blurGate.streamRawBtn.textContent = t('webcam.blurGateStreamWithoutBlur');
    }
    if (blurGate.closeBtn) {
      blurGate.closeBtn.setAttribute('aria-label', t('webcam.blurGateCloseAria'));
    }
    if (blurGate.videoEl) {
      blurGate.videoEl.classList?.toggle?.('is-mirrored', rtc.mirrored !== false);
      attachVideoStream(blurGate.videoEl, rtc.rawStream);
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
      settingsErrorKey = 'webcam.blurFallback';
      syncBlurGateUI();
      renderSettingsUI();
      bubblesHud?.sync();
      announcer.announcePolite(t('webcam.blurFallback'), {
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
    fallbackTargets: cameraButton ? [cameraButton] : [],
    onRestoreFocus,
    t,
    doc,
    computeRange,
  });

  function stopSettingsPreviewBlur() {
    if (settingsPreviewBlurProcessor) {
      settingsPreviewBlurProcessor.stop();
      settingsPreviewBlurProcessor = null;
    }
  }

  function stopSettingsPreview({ clearError = false } = {}) {
    settingsPreviewGen += 1;
    stopSettingsPreviewBlur();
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
    const mode = rtc.blurMode;
    if (mode === 'off') {
      stopSettingsPreviewBlur();
      settingsPreviewStream = settingsPreviewRawStream;
      renderSettingsUI();
      return;
    }
    if (settingsPreviewBlurProcessor && !settingsPreviewBlurProcessor.stopped) {
      settingsPreviewBlurProcessor.setBlurMode(mode);
      settingsPreviewBlurProcessor.setProfile(
        getWebcamVideoProfile({ lowBandwidth: rtc.lowBandwidth }),
      );
      return;
    }
    try {
      const createProcessor =
        typeof loadBlurProcessor === 'function'
          ? await loadBlurProcessor()
          : (await import('./webcam-blur.js')).createWebcamBlurProcessor;
      if (myGen !== settingsPreviewGen || !settingsPreviewRawStream) return;
      const processor = createProcessor({
        rawStream: settingsPreviewRawStream,
        blurMode: mode,
        lowBandwidth: rtc.lowBandwidth,
        profile: getWebcamVideoProfile({ lowBandwidth: rtc.lowBandwidth }),
        onError: () => {
          if (myGen !== settingsPreviewGen) return;
          stopSettingsPreviewBlur();
          settingsPreviewStream = settingsPreviewRawStream;
          settingsErrorKey = 'webcam.blurFallback';
          renderSettingsUI();
          announcer.announcePolite(t('webcam.blurFallback'), {
            dedupeKey: 'webcam-blur-fallback',
            forceRepeat: true,
          });
        },
      });
      const processedStream = await processor.start();
      if (myGen !== settingsPreviewGen || !settingsPreviewRawStream) {
        processor.stop();
        return;
      }
      settingsPreviewBlurProcessor = processor;
      settingsPreviewStream = processedStream;
      renderSettingsUI();
    } catch {
      if (myGen !== settingsPreviewGen) return;
      stopSettingsPreviewBlur();
      settingsPreviewStream = settingsPreviewRawStream;
      settingsErrorKey = 'webcam.blurFallback';
      renderSettingsUI();
      announcer.announcePolite(t('webcam.blurFallback'), {
        dedupeKey: 'webcam-blur-fallback',
        forceRepeat: true,
      });
    }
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
    const normalized = normalizeWebcamBlurMode(nextMode);
    setSavedWebcamBlur?.(normalized);
    settingsErrorKey = null;
    const res = await rtc.setBlurMode(normalized);
    syncBlurGateUI();
    bubblesHud.sync();
    if (res.ok && settingsPreviewState === 'on' && !rtc.enabled) {
      await applyBlurToSettingsPreview(settingsPreviewGen);
    }
    if (res.ok && announceToggle) {
      announcer.announcePolite(
        t(normalized === 'off' ? 'webcam.blurOffAnnounce' : 'webcam.blurOnAnnounce'),
        { dedupeKey: 'webcam-blur-toggle' },
      );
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
    if (!self || !others || isQuietMode?.()) {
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
      if (!localEnabled && peer.camera !== true) continue;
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
      rtc.reconcilePeers({ rangeByPeer });
      bubblesHud.sync({ rangeByPeer, selfZone });
    } finally {
      activeRangeByPeer = prevRangeByPeer;
      activeSelfZone = prevSelfZone;
    }
  }

  narrowWebcamQuery?.addEventListener?.('change', syncProximity);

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
