import { bindBlurPrefetchIntent } from './blur-prefetch.js';
import {
  getWebcamVideoProfile,
  listWebcamDevices,
  openWebcamStream,
  stopWebcamStream,
} from './webcam.js';

const WEBCAM_ERROR_KEYS = {
  denied: 'webcam.errorDenied',
  not_found: 'webcam.errorNotFound',
  busy: 'webcam.errorBusy',
  insecure: 'webcam.errorInsecure',
  unsupported: 'webcam.errorUnsupported',
  failed: 'webcam.errorFailed',
};

export function createArrivalCameraPreviewController({
  arrivalAudioCheck,
  arrivalCameraDeviceSelect,
  arrivalCameraTestToggle,
  arrivalCameraTestLabel,
  arrivalCameraPreview,
  arrivalCameraPreviewVideo,
  arrivalCameraTestStatus,
  arrivalCameraRecoveryNote,
  syncToggleButton,
  populateAudioDeviceSelect,
  announcer,
  t,
  getSavedCameraDeviceId,
  getSavedWebcamLowBandwidth,
  getSavedWebcamBlur,
  setSavedWebcamBlur,
  getHudSession,
  openStream = openWebcamStream,
  stopStream = stopWebcamStream,
  listDevices = listWebcamDevices,
  loadBlurModule = () => import('./webcam-blur.js'),
}) {
  let rawStream = null;
  let blurProcessor = null;
  let activeStream = null;
  let previewGen = 0;
  let previewState = 'off';
  let errorKey = null;

  bindBlurPrefetchIntent(arrivalCameraTestToggle, { loadBlurModule });
  bindBlurPrefetchIntent(arrivalCameraDeviceSelect, { loadBlurModule });

  function renderUI({ announce = true } = {}) {
    const active = previewState === 'on';
    const pending = previewState === 'pending';
    const errorText = errorKey ? t(errorKey) : '';
    const statusText = pending
      ? t('webcam.previewPending')
      : active
        ? t('webcam.previewActive')
        : '';
    if (arrivalCameraTestToggle) {
      syncToggleButton(arrivalCameraTestToggle, {
        pressed: active,
        state: previewState,
        label: active ? t('arrival.stopCameraPreview') : t('arrival.testCamera'),
        labelEl: arrivalCameraTestLabel,
        ariaLabel: null,
        describedBy: errorText
          ? 'arrival-camera-recovery-note'
          : statusText
            ? 'arrival-camera-test-status'
            : null,
      });
    }
    if (arrivalCameraPreview) {
      arrivalCameraPreview.hidden = !active;
    }
    if (arrivalCameraTestStatus) {
      if (!statusText) {
        arrivalCameraTestStatus.hidden = true;
        arrivalCameraTestStatus.textContent = '';
        delete arrivalCameraTestStatus.dataset.tone;
      } else {
        arrivalCameraTestStatus.hidden = false;
        arrivalCameraTestStatus.dataset.tone = active ? 'active' : 'warning';
        arrivalCameraTestStatus.textContent = statusText;
      }
    }
    if (arrivalCameraRecoveryNote) {
      if (!errorText) {
        arrivalCameraRecoveryNote.hidden = true;
        arrivalCameraRecoveryNote.textContent = '';
      } else {
        arrivalCameraRecoveryNote.hidden = false;
        arrivalCameraRecoveryNote.textContent = errorText;
      }
    }
    if (announce && (errorText || statusText)) {
      announcer.announcePolite(errorText || statusText, { dedupeKey: 'arrival-camera-preview' });
    }
  }

  function stopBlur() {
    if (blurProcessor) {
      blurProcessor.stop();
      blurProcessor = null;
    }
  }

  function stop({ clearError = false } = {}) {
    previewGen += 1;
    stopBlur();
    if (rawStream) {
      stopStream(rawStream);
      rawStream = null;
    } else if (activeStream) {
      stopStream(activeStream);
    }
    activeStream = null;
    if (arrivalCameraPreviewVideo) {
      arrivalCameraPreviewVideo.srcObject = null;
    }
    previewState = 'off';
    if (clearError) errorKey = null;
    renderUI({ announce: false });
  }

  async function applyBlur(myGen = previewGen) {
    if (!rawStream || previewState !== 'on') return;
    const blurMode = getSavedWebcamBlur();
    if (blurMode === 'off') {
      stopBlur();
      activeStream = rawStream;
      if (arrivalCameraPreviewVideo) {
        arrivalCameraPreviewVideo.srcObject = activeStream;
        void arrivalCameraPreviewVideo.play?.().catch(() => {});
      }
      return;
    }
    if (blurProcessor && !blurProcessor.stopped) {
      blurProcessor.setBlurMode(blurMode);
      return;
    }
    try {
      const { createWebcamBlurProcessor } = await loadBlurModule();
      if (myGen !== previewGen || !rawStream) return;
      const lowBandwidth = getSavedWebcamLowBandwidth();
      const processor = createWebcamBlurProcessor({
        rawStream,
        blurMode,
        lowBandwidth,
        profile: getWebcamVideoProfile({ lowBandwidth }),
        onError: () => {
          if (myGen !== previewGen) return;
          stopBlur();
          setSavedWebcamBlur('off');
          activeStream = rawStream;
          if (arrivalCameraPreviewVideo) {
            arrivalCameraPreviewVideo.srcObject = activeStream;
          }
          errorKey = 'webcam.blurFallback';
          renderUI({ announce: true });
        },
      });
      const processedStream = await processor.start();
      if (myGen !== previewGen || !rawStream) {
        processor.stop();
        return;
      }
      blurProcessor = processor;
      activeStream = processedStream;
      if (arrivalCameraPreviewVideo) {
        arrivalCameraPreviewVideo.srcObject = processedStream;
        void arrivalCameraPreviewVideo.play?.().catch(() => {});
      }
    } catch {
      if (myGen !== previewGen) return;
      stopBlur();
      setSavedWebcamBlur('off');
      activeStream = rawStream;
      if (arrivalCameraPreviewVideo) {
        arrivalCameraPreviewVideo.srcObject = activeStream;
      }
      errorKey = 'webcam.blurFallback';
      renderUI({ announce: true });
    }
  }

  async function refreshCameraDevices() {
    const devices = await listDevices({ t });
    const defaultLabel = t('hud.defaultCamera');
    const savedDeviceId = getSavedCameraDeviceId();
    populateAudioDeviceSelect(arrivalCameraDeviceSelect, devices, defaultLabel, savedDeviceId);
    getHudSession?.()?.populateHudCameraDevices?.(devices, defaultLabel, savedDeviceId);
    return devices;
  }

  async function start(deviceId = getSavedCameraDeviceId()) {
    stop({ clearError: true });
    const myGen = ++previewGen;
    previewState = 'pending';
    renderUI({ announce: false });
    const res = await openStream({
      deviceId,
      lowBandwidth: getSavedWebcamLowBandwidth(),
    });
    if (myGen !== previewGen) {
      if (res.stream) stopStream(res.stream);
      return;
    }
    if (!res.ok || !res.stream) {
      previewState = 'off';
      errorKey = WEBCAM_ERROR_KEYS[res.reason] || 'webcam.errorFailed';
      renderUI({ announce: true });
      return;
    }
    if (!arrivalAudioCheck?.open) {
      stopStream(res.stream);
      previewState = 'off';
      renderUI({ announce: false });
      return;
    }
    rawStream = res.stream;
    activeStream = res.stream;
    previewState = 'on';
    errorKey = null;
    if (getSavedWebcamBlur() !== 'off') {
      await applyBlur(myGen);
      if (myGen !== previewGen) return;
    } else if (arrivalCameraPreviewVideo) {
      arrivalCameraPreviewVideo.srcObject = activeStream;
      void arrivalCameraPreviewVideo.play?.().catch(() => {});
    }
    renderUI({ announce: true });
    void refreshCameraDevices();
  }

  function toggle() {
    if (previewState === 'on' || previewState === 'pending') {
      stop({ clearError: true });
      return;
    }
    void start(getSavedCameraDeviceId());
  }

  function onBlurModeSelected() {
    errorKey = null;
    if (previewState === 'on') {
      void applyBlur(previewGen);
    } else {
      renderUI({ announce: false });
    }
  }

  function onDeviceSelected(deviceId) {
    if (previewState === 'on') {
      void start(deviceId);
    }
  }

  return {
    renderUI,
    refreshCameraDevices,
    start,
    stop,
    toggle,
    onBlurModeSelected,
    onDeviceSelected,
    getState: () => previewState,
  };
}
