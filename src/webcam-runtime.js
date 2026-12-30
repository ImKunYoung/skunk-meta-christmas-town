import { resolvePrivateVoiceZone, resolveSpotlightVoiceZone } from '../shared/voice.js';
import { normalizeWebcamBlurMode } from '../shared/webcam.js';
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

export function createWebcamRuntime({
  strip,
  cameraRecovery,
  cameraRecoveryTitle,
  cameraRecoverySteps,
  cameraRetryButton,
  webcamPreviewToggle,
  webcamPreviewLabel,
  webcamSettingsPreview,
  webcamSettingsPreviewVideo,
  webcamSettingsStatus,
  webcamSettingsRecovery,
  webcamLowBandwidthInput,
  webcamBlurGroup,
  getWebcamBlurGroup,
  syncToggleButton,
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

  function hideRecovery() {
    if (!cameraRecovery) return;
    cameraRecovery.hidden = true;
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
    onStateChange: () => {
      onButtonSync?.();
      if (rtc.enabled) {
        hideRecovery();
        if (settingsPreviewState === 'on' && webcamSettingsPreviewVideo) {
          webcamSettingsPreviewVideo.srcObject = rtc.localStream;
        }
      }
      renderBlurButtons();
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
      setSavedWebcamBlur?.('off');
      settingsErrorKey = 'webcam.blurFallback';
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

  function renderBlurButtons() {
    const group = getWebcamBlurGroup?.() ?? webcamBlurGroup;
    if (!group) return;
    const activeMode = rtc.blurMode || 'off';
    const buttons = group.querySelectorAll?.('[data-blur-mode]') ?? [];
    for (const btn of buttons) {
      const mode = btn.dataset?.blurMode;
      btn.setAttribute('aria-pressed', String(mode === activeMode));
    }
  }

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
    t,
    doc,
    computeRange,
  });

  function renderSettingsUI() {
    const active = settingsPreviewState === 'on';
    const pending = settingsPreviewState === 'pending';
    const errorText = settingsErrorKey ? t(settingsErrorKey) : '';
    const statusText = pending
      ? t('webcam.previewPending')
      : active
        ? t('webcam.previewActive')
        : '';
    if (webcamPreviewToggle) {
      syncToggleButton(webcamPreviewToggle, {
        pressed: active,
        state: settingsPreviewState,
        label: active ? t('arrival.stopCameraPreview') : t('arrival.testCamera'),
        labelEl: webcamPreviewLabel,
        ariaLabel: null,
      });
    }
    if (webcamSettingsPreview) webcamSettingsPreview.hidden = !active;
    if (webcamSettingsStatus) {
      webcamSettingsStatus.hidden = !statusText;
      webcamSettingsStatus.textContent = statusText;
    }
    if (webcamSettingsRecovery) {
      webcamSettingsRecovery.hidden = !errorText;
      webcamSettingsRecovery.textContent = errorText;
    }
    if (webcamLowBandwidthInput) {
      webcamLowBandwidthInput.checked = Boolean(rtc.lowBandwidth);
    }
    renderBlurButtons();
  }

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
    if (webcamSettingsPreviewVideo) {
      webcamSettingsPreviewVideo.srcObject = null;
    }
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
      if (webcamSettingsPreviewVideo) {
        webcamSettingsPreviewVideo.srcObject = settingsPreviewStream;
        void webcamSettingsPreviewVideo.play?.().catch(() => {});
      }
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
      const { createWebcamBlurProcessor } = await import('./webcam-blur.js');
      if (myGen !== settingsPreviewGen || !settingsPreviewRawStream) return;
      const processor = createWebcamBlurProcessor({
        rawStream: settingsPreviewRawStream,
        blurMode: mode,
        lowBandwidth: rtc.lowBandwidth,
        profile: getWebcamVideoProfile({ lowBandwidth: rtc.lowBandwidth }),
        onError: () => {
          if (myGen !== settingsPreviewGen) return;
          stopSettingsPreviewBlur();
          settingsPreviewStream = settingsPreviewRawStream;
          if (webcamSettingsPreviewVideo) {
            webcamSettingsPreviewVideo.srcObject = settingsPreviewStream;
          }
          setSavedWebcamBlur?.('off');
          void rtc.setBlurMode('off');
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
      if (webcamSettingsPreviewVideo) {
        webcamSettingsPreviewVideo.srcObject = processedStream;
        void webcamSettingsPreviewVideo.play?.().catch(() => {});
      }
    } catch {
      if (myGen !== settingsPreviewGen) return;
      stopSettingsPreviewBlur();
      settingsPreviewStream = settingsPreviewRawStream;
      if (webcamSettingsPreviewVideo) {
        webcamSettingsPreviewVideo.srcObject = settingsPreviewStream;
      }
      setSavedWebcamBlur?.('off');
      void rtc.setBlurMode('off');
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
    const myGen = ++settingsPreviewGen;
    settingsPreviewState = 'pending';
    settingsErrorKey = null;
    renderSettingsUI();
    if (rtc.enabled && rtc.localStream) {
      settingsPreviewState = 'on';
      if (webcamSettingsPreviewVideo) {
        webcamSettingsPreviewVideo.srcObject = rtc.localStream;
        void webcamSettingsPreviewVideo.play?.().catch(() => {});
      }
      renderSettingsUI();
      return;
    }
    const res = await openWebcamStream({
      deviceId: rtc.selectedDeviceId || getSavedCameraDeviceId?.() || '',
      lowBandwidth: rtc.lowBandwidth,
    });
    if (myGen !== settingsPreviewGen) {
      if (res.stream) stopWebcamStream(res.stream);
      return;
    }
    if (!res.ok || !res.stream) {
      settingsPreviewState = 'off';
      settingsErrorKey = WEBCAM_ERROR_KEYS[res.reason] || 'webcam.errorFailed';
      renderSettingsUI();
      return;
    }
    settingsPreviewRawStream = res.stream;
    settingsPreviewStream = res.stream;
    settingsPreviewState = 'on';
    if (rtc.blurMode !== 'off') {
      await applyBlurToSettingsPreview(myGen);
      if (myGen !== settingsPreviewGen) return;
    } else if (webcamSettingsPreviewVideo) {
      webcamSettingsPreviewVideo.srcObject = settingsPreviewStream;
      void webcamSettingsPreviewVideo.play?.().catch(() => {});
    }
    renderSettingsUI();
    void refreshCameraDevices?.();
  }

  async function handleBlurModeChange(nextMode, { announceToggle = false } = {}) {
    const normalized = normalizeWebcamBlurMode(nextMode);
    setSavedWebcamBlur?.(normalized);
    settingsErrorKey = null;
    const res = await rtc.setBlurMode(normalized);
    renderBlurButtons();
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

  async function toggleCamera() {
    if (!rtc.enabled && isCamerasLockedForSelf()) {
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
    toggleCamera,
    handleDeviceChange,
    handleBlurModeChange,
    handleLowBandwidthChange,
    syncProximity,
    refreshLocale() {
      bubblesHud.refreshLocale();
      renderSettingsUI();
    },
    reset({ notifyServer = false } = {}) {
      rtc.reset({ notifyServer });
      bubblesHud.reset();
      stopSettingsPreview({ clearError: true });
      hideRecovery();
    },
  };
}
