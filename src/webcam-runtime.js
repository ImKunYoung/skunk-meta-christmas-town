import { openWebcamStream, stopWebcamStream } from './webcam.js';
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
  refreshCameraDevices,
  sendCameraState,
  sendRtcSignal,
  onButtonSync,
  onCameraLockedByHost,
  onLocateVisitor,
  announcer,
  t,
  doc,
}) {
  let settingsPreviewStream = null;
  let settingsPreviewState = 'off';
  let settingsErrorKey = null;
  let bubblesHud = null;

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
    onStateChange: () => {
      onButtonSync?.();
      if (rtc.enabled) {
        hideRecovery();
        if (settingsPreviewState === 'on' && webcamSettingsPreviewVideo) {
          webcamSettingsPreviewVideo.srcObject = rtc.localStream;
        }
      }
      bubblesHud?.sync();
    },
    onError: (reason) => {
      if (reason === 'locked') {
        onCameraLockedByHost?.();
      } else {
        showRecovery(reason);
      }
    },
    onTrackEnded: () => {
      announcer.announcePolite(t('webcam.disconnected'), { dedupeKey: 'webcam-ended' });
    },
  });

  const initialDeviceId = getSavedCameraDeviceId?.() || '';
  if (initialDeviceId) void rtc.setDeviceId(initialDeviceId);
  if (getSavedWebcamLowBandwidth?.()) void rtc.setLowBandwidth(true);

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
    t,
    doc,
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
  }

  function stopSettingsPreview({ clearError = false } = {}) {
    if (settingsPreviewStream) {
      stopWebcamStream(settingsPreviewStream);
      settingsPreviewStream = null;
    }
    if (webcamSettingsPreviewVideo) {
      webcamSettingsPreviewVideo.srcObject = null;
    }
    settingsPreviewState = 'off';
    if (clearError) settingsErrorKey = null;
    renderSettingsUI();
  }

  async function toggleSettingsPreview() {
    if (settingsPreviewState === 'on' || settingsPreviewState === 'pending') {
      stopSettingsPreview({ clearError: true });
      return;
    }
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
    if (!res.ok || !res.stream) {
      settingsPreviewState = 'off';
      settingsErrorKey = WEBCAM_ERROR_KEYS[res.reason] || 'webcam.errorFailed';
      renderSettingsUI();
      return;
    }
    settingsPreviewStream = res.stream;
    settingsPreviewState = 'on';
    if (webcamSettingsPreviewVideo) {
      webcamSettingsPreviewVideo.srcObject = res.stream;
      void webcamSettingsPreviewVideo.play?.().catch(() => {});
    }
    renderSettingsUI();
    void refreshCameraDevices?.();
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

  narrowWebcamQuery?.addEventListener?.('change', () => {
    rtc.reconcilePeers();
    bubblesHud.sync();
  });

  return {
    rtc,
    bubblesHud,
    hideRecovery,
    stopSettingsPreview,
    toggleSettingsPreview,
    toggleCamera,
    handleDeviceChange,
    syncProximity() {
      rtc.reconcilePeers();
      bubblesHud.sync();
    },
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
