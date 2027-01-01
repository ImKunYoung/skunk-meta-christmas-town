import { isWebcamBackgroundPreset } from '../shared/webcam.js';
import { bindBlurPrefetchIntent } from './blur-prefetch.js';
import {
  getWebcamVideoProfile,
  listWebcamDevices,
  openWebcamStream,
  stopWebcamStream,
} from './webcam.js';
import { createWebcamPreviewBlurController } from './webcam-preview-blur.js';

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
  let activeStream = null;
  let previewGen = 0;
  let previewState = 'off';
  let errorKey = null;

  function attachPreviewVideoStream(stream) {
    activeStream = stream ?? null;
    if (arrivalCameraPreviewVideo) {
      arrivalCameraPreviewVideo.srcObject = activeStream;
      if (activeStream) {
        void arrivalCameraPreviewVideo.play?.().catch(() => {});
      }
    }
  }

  const previewBlur = createWebcamPreviewBlurController({
    loadCreateProcessor: async () => {
      const mod = await loadBlurModule();
      return mod?.createWebcamBlurProcessor;
    },
    getProfile: getWebcamVideoProfile,
    onStreamChange: (stream) => {
      attachPreviewVideoStream(stream);
    },
    onFallback: ({ mode, rawStream: fallbackRawStream }) => {
      setSavedWebcamBlur('off');
      attachPreviewVideoStream(fallbackRawStream);
      errorKey = isWebcamBackgroundPreset(mode) ? 'webcam.presetFallback' : 'webcam.blurFallback';
      renderUI({ announce: true });
    },
  });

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

  function stop({ clearError = false } = {}) {
    previewGen += 1;
    previewBlur.stop();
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
    await previewBlur.apply({
      rawStream,
      blurMode: getSavedWebcamBlur(),
      lowBandwidth: getSavedWebcamLowBandwidth(),
      isStale: () => myGen !== previewGen || !rawStream || previewState !== 'on',
    });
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
