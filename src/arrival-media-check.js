import './webcam-presets.css';
import { announceMicTestStatus, announceSpeakerStatus } from './announcer.js';
import { createMicLevelRenderer, syncToggleButton } from './audio-check-ui.js';
import { supportsAudioOutputSelection } from './audio-output.js';
import { bindBlurPrefetchIntent } from './blur-prefetch.js';
import { getLocale, hasLocaleMessages, loadLocaleMessages, t } from './i18n-core.js';
import { createSingleFlightLoader } from './lazy-loader.js';
import { formatPttKeyLabel, parseSavedPttKey } from './ptt-key.js';
import { getWebcamBackgroundPresetLabelKey } from './webcam-backgrounds.js';

export function createArrivalMediaCheckController({
  get,
  arrivalAudioCheck,
  arrivalJoinMutedSwitch,
  arrivalMicTestToggle,
  coarsePointer,
  announcer,
  cocoAudio,
  AUDIO_STORAGE_KEYS,
  MIC_RECOVERY_GUIDES,
  readStorage,
  writeStorage,
  parseSavedMicMode,
  normalizeSavedWebcamBlur,
  getVoice,
  getHudSession,
  ensurePrejoinVoice,
  toggleJoinMuted,
  getSavedMicDeviceId,
  setSavedMicDeviceId,
  getSavedSpeakerDeviceId,
  setSavedSpeakerDeviceId,
  getSavedMicMode,
  setSavedMicMode,
  getSavedCameraDeviceId,
  setSavedCameraDeviceId,
  getSavedWebcamLowBandwidth,
  getSavedWebcamBlur,
  setSavedWebcamBlur,
  getArrivalJoinCameraOff,
  setArrivalJoinCameraOff,
  getMicTestState,
  getMicTestMessage,
  setMicTestMessage,
  getMicTestMessageKey,
  setMicTestMessageKey,
  getSpeakerStatusKey,
  setSpeakerStatusKey,
}) {
  const arrivalMicDeviceSelect = get('arrival-mic-device');
  const arrivalMicTestLabel = get('arrival-mic-test-label');
  const arrivalMicLevelMeter = get('arrival-mic-level-meter');
  const arrivalMicLevelFill = get('arrival-mic-level-fill');
  const arrivalMicTestStatus = get('arrival-mic-test-status');
  const arrivalMicRecoveryNote = get('arrival-mic-recovery-note');
  const arrivalMicModeSelect = get('arrival-mic-mode');
  const arrivalJoinMutedLabel = get('arrival-join-muted-label');
  const arrivalSpeakerDeviceSelect = get('arrival-speaker-device');
  const arrivalSpeakerTestButton = get('arrival-speaker-test');
  const arrivalSpeakerUnsupported = get('arrival-speaker-unsupported');
  const arrivalSpeakerStatus = get('arrival-speaker-status');
  const arrivalCameraDeviceSelect = get('arrival-camera-device');
  const arrivalCameraTestToggle = get('arrival-camera-test-toggle');
  const arrivalCameraTestLabel = get('arrival-camera-test-label');
  const arrivalCameraPreview = get('arrival-camera-preview');
  const arrivalCameraPreviewVideo = get('arrival-camera-preview-video');
  const arrivalCameraPreviewBadge = get('arrival-camera-preview-badge');
  const arrivalCameraTestStatus = get('arrival-camera-test-status');
  const arrivalCameraRecoveryNote = get('arrival-camera-recovery-note');
  const arrivalCameraBlurGroup = get('arrival-camera-blur');
  const arrivalJoinCameraOffLabel = get('arrival-join-camera-off-label');
  const arrivalJoinCameraOffSwitch = get('arrival-join-camera-off');

  let arrivalCameraPreviewController = null;
  let arrivalCameraPreviewLoadGen = 0;
  let arrivalCameraPreviewPendingLoad = false;
  let audioDeviceMonitor = null;
  let speakerTestTimer;

  function renderArrivalJoinCameraUI() {
    const off = Boolean(getArrivalJoinCameraOff());
    if (arrivalJoinCameraOffSwitch) {
      arrivalJoinCameraOffSwitch.setAttribute('aria-checked', String(off));
      arrivalJoinCameraOffSwitch.dataset.state = off ? 'off' : 'on';
    }
  }

  function renderArrivalCameraBlurUI() {
    const savedBlur = getSavedWebcamBlur();
    if (arrivalCameraBlurGroup) {
      for (const btn of arrivalCameraBlurGroup.querySelectorAll?.('[data-blur-mode]') ?? []) {
        btn.setAttribute('aria-pressed', String(btn.dataset?.blurMode === savedBlur));
      }
    }
    if (arrivalCameraPreviewBadge) {
      const presetKey = getWebcamBackgroundPresetLabelKey(savedBlur);
      if (presetKey) {
        arrivalCameraPreviewBadge.textContent = t(presetKey);
        arrivalCameraPreviewBadge.hidden = false;
      } else {
        arrivalCameraPreviewBadge.textContent = '';
        arrivalCameraPreviewBadge.hidden = true;
      }
    }
  }

  function ensureHudLocaleForArrivalCamera() {
    const locale = getLocale();
    if (hasLocaleMessages(locale, 'hud')) return Promise.resolve();
    return loadLocaleMessages(locale, 'hud').catch(() => {});
  }

  const ensureArrivalCameraPreview = createSingleFlightLoader(
    () =>
      Promise.all([
        import('./camera-preview.css'),
        import('./arrival-camera-preview.js'),
        loadLocaleMessages(getLocale(), 'webcam'),
      ]).then(([, { createArrivalCameraPreviewController }]) => {
        arrivalCameraPreviewController = createArrivalCameraPreviewController({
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
          setSavedWebcamBlur: (value) => {
            const next = normalizeSavedWebcamBlur(value);
            setSavedWebcamBlur(next);
            writeStorage(AUDIO_STORAGE_KEYS.webcamBlur, next);
            renderArrivalCameraBlurUI();
          },
          getHudSession,
        });
        return arrivalCameraPreviewController;
      }),
    {
      onError(error) {
        console.error('Could not load arrival camera preview:', error);
      },
    },
  );

  function stopArrivalCameraPreview({ clearError = false } = {}) {
    arrivalCameraPreviewLoadGen += 1;
    arrivalCameraPreviewPendingLoad = false;
    arrivalCameraPreviewController?.stop({ clearError });
  }

  async function refreshCameraDevices() {
    const [ctrl] = await Promise.all([
      ensureArrivalCameraPreview(),
      ensureHudLocaleForArrivalCamera(),
    ]);
    if (!ctrl) return [];
    return ctrl.refreshCameraDevices();
  }

  function toggleArrivalCameraPreview() {
    if (arrivalCameraPreviewController) {
      if (arrivalCameraPreviewController.getState() === 'off') {
        const myGen = ++arrivalCameraPreviewLoadGen;
        void ensureHudLocaleForArrivalCamera().then(() => {
          if (myGen !== arrivalCameraPreviewLoadGen || !arrivalAudioCheck?.open) return;
          arrivalCameraPreviewController?.toggle();
        });
        return;
      }
      arrivalCameraPreviewController.toggle();
      return;
    }
    if (arrivalCameraPreviewPendingLoad) {
      stopArrivalCameraPreview({ clearError: true });
      return;
    }
    const myGen = ++arrivalCameraPreviewLoadGen;
    arrivalCameraPreviewPendingLoad = true;
    void Promise.all([ensureArrivalCameraPreview(), ensureHudLocaleForArrivalCamera()]).then(
      ([ctrl]) => {
        arrivalCameraPreviewPendingLoad = false;
        if (myGen !== arrivalCameraPreviewLoadGen || !ctrl || !arrivalAudioCheck?.open) return;
        void ctrl.start(getSavedCameraDeviceId());
      },
    );
  }

  function toggleJoinCameraOff() {
    setArrivalJoinCameraOff(!getArrivalJoinCameraOff());
    renderArrivalJoinCameraUI();
  }

  const arrivalMicLevelRenderer = createMicLevelRenderer([
    { container: arrivalAudioCheck, fill: arrivalMicLevelFill, meter: arrivalMicLevelMeter },
  ]);

  function renderMicLevel(level, options) {
    arrivalMicLevelRenderer.render(level, options);
    getHudSession()?.renderMicLevel?.(level, options);
  }

  function clearMicTestMessage() {
    setMicTestMessage('');
    setMicTestMessageKey(null);
    renderMicTestUI({ announce: false });
  }

  function renderMicTestUI({ announce = true } = {}) {
    const micTestState = getMicTestState();
    const micTestMessage = getMicTestMessage();
    const micTestMessageKey = getMicTestMessageKey();
    const active = micTestState === 'on';
    const pending = micTestState === 'pending';
    const noteText = micTestMessageKey
      ? t(micTestMessageKey)
      : micTestMessage ||
        (pending ? t('hud.micTestPending') : active ? t('hud.micTestActive') : '');
    const isTimeout = micTestMessageKey === 'hud.micTestTimedOut';
    const guideKey =
      !active && !pending && micTestMessageKey ? MIC_RECOVERY_GUIDES[micTestMessageKey] : null;
    const guideText = guideKey ? t(guideKey) : '';
    if (arrivalMicTestToggle) {
      syncToggleButton(arrivalMicTestToggle, {
        pressed: active,
        state: micTestState,
        label: t('arrival.testMic'),
        labelEl: arrivalMicTestLabel,
        ariaLabel: null,
        describedBy: noteText ? 'arrival-mic-test-status' : null,
      });
    }
    const tone = active ? 'active' : pending ? 'warning' : isTimeout ? null : 'error';
    if (arrivalMicTestStatus) {
      if (!noteText) {
        arrivalMicTestStatus.hidden = true;
        arrivalMicTestStatus.textContent = '';
        delete arrivalMicTestStatus.dataset.tone;
      } else {
        arrivalMicTestStatus.hidden = false;
        if (tone) arrivalMicTestStatus.dataset.tone = tone;
        else delete arrivalMicTestStatus.dataset.tone;
        arrivalMicTestStatus.textContent = noteText;
      }
    }
    if (arrivalMicRecoveryNote) {
      if (guideText) {
        arrivalMicRecoveryNote.hidden = false;
        arrivalMicRecoveryNote.textContent = guideText;
      } else {
        arrivalMicRecoveryNote.hidden = true;
        arrivalMicRecoveryNote.textContent = '';
      }
    }
    getHudSession()?.renderHudMicTestUI?.({ active, pending, noteText, tone });
    announceMicTestStatus(announcer, {
      noteText,
      guideText,
      active,
      pending,
      isTimeout,
      inWorld: Boolean(getHudSession()?.hasSelf?.()),
      announce,
    });
  }

  function renderSpeakerStatus({ announce = true } = {}) {
    const speakerStatusKey = getSpeakerStatusKey();
    const statusText = speakerStatusKey ? t(speakerStatusKey) : '';
    if (arrivalSpeakerStatus) {
      if (!statusText) {
        arrivalSpeakerStatus.hidden = true;
        arrivalSpeakerStatus.textContent = '';
        delete arrivalSpeakerStatus.dataset.tone;
      } else {
        arrivalSpeakerStatus.hidden = false;
        arrivalSpeakerStatus.dataset.tone = 'warning';
        arrivalSpeakerStatus.textContent = statusText;
      }
    }
    getHudSession()?.renderHudSpeakerStatus?.();
    announceSpeakerStatus(announcer, statusText, { announce });
  }

  async function applyOutputDevice(deviceId, { notifyFallback = true } = {}) {
    const nextId = typeof deviceId === 'string' ? deviceId : '';
    const voice = getVoice();
    const [parkResult, voiceResult] = await Promise.all([
      cocoAudio.setOutputDevice(nextId),
      voice ? voice.setOutputDevice(nextId) : Promise.resolve(null),
    ]);
    const fellBack = Boolean(parkResult?.fallback || voiceResult?.fallback);
    if (fellBack) {
      setSavedSpeakerDeviceId('');
      writeStorage(AUDIO_STORAGE_KEYS.speakerDeviceId, '');
      if (parkResult?.supported && parkResult.deviceId) {
        await cocoAudio.setOutputDevice('');
      }
      if (voice && voiceResult?.supported && voiceResult.deviceId) {
        await voice.setOutputDevice('');
      }
      if (arrivalSpeakerDeviceSelect) arrivalSpeakerDeviceSelect.value = '';
      getHudSession()?.setHudSpeakerDeviceValue?.('');
      setSpeakerStatusKey(notifyFallback ? 'hud.speakerFallback' : null);
    } else {
      setSavedSpeakerDeviceId(nextId);
      writeStorage(AUDIO_STORAGE_KEYS.speakerDeviceId, nextId);
      if (arrivalSpeakerDeviceSelect) arrivalSpeakerDeviceSelect.value = nextId;
      getHudSession()?.setHudSpeakerDeviceValue?.(nextId);
      setSpeakerStatusKey(null);
    }
    renderSpeakerStatus();
    return { fellBack, deviceId: getSavedSpeakerDeviceId() };
  }

  function populateAudioDeviceSelect(selectEl, devices, defaultLabel, activeId) {
    if (!selectEl) return;
    const options = [new Option(defaultLabel, '')];
    const seen = new Set(['', 'default']);
    for (const device of devices) {
      if (seen.has(device.deviceId)) continue;
      seen.add(device.deviceId);
      options.push(new Option(device.label, device.deviceId));
    }
    selectEl.replaceChildren(...options);
    selectEl.value = activeId && seen.has(activeId) ? activeId : '';
  }

  const ensureAudioDeviceMonitor = createSingleFlightLoader(
    () =>
      import('./audio-device-monitor.js').then(({ createAudioDeviceMonitor }) => {
        audioDeviceMonitor = createAudioDeviceMonitor({
          onDeviceChange: () => {
            void refreshAudioDevices({ fromDeviceChange: true });
          },
        });
        return audioDeviceMonitor;
      }),
    { fallback: null },
  );

  async function refreshMicDevices() {
    const activeVoice = getVoice();
    if (!activeVoice) return null;
    const devices = await activeVoice.listInputDevices();
    if (getVoice() !== activeVoice) return null;
    const defaultLabel = t('hud.defaultMic');
    const activeId = activeVoice.inputDeviceId || getSavedMicDeviceId();
    populateAudioDeviceSelect(arrivalMicDeviceSelect, devices, defaultLabel, activeId);
    getHudSession()?.populateHudMicDevices?.(devices, defaultLabel, activeId);
    return devices;
  }

  async function refreshOutputDevices() {
    const activeVoice = getVoice();
    const supported = Boolean(
      activeVoice
        ? activeVoice.supportsOutputDevice
        : (cocoAudio.supportsOutputDevice ?? supportsAudioOutputSelection()),
    );
    if (arrivalSpeakerDeviceSelect) arrivalSpeakerDeviceSelect.hidden = !supported;
    if (arrivalSpeakerUnsupported) arrivalSpeakerUnsupported.hidden = supported;
    getHudSession()?.setHudSpeakerSupport?.(supported);
    if (!supported || !activeVoice) return { supported, devices: [] };
    const devices = await activeVoice.listOutputDevices();
    if (getVoice() !== activeVoice) return null;
    const defaultLabel = t('hud.defaultSpeaker');
    const activeId = activeVoice.outputDeviceId || getSavedSpeakerDeviceId();
    populateAudioDeviceSelect(arrivalSpeakerDeviceSelect, devices, defaultLabel, activeId);
    getHudSession()?.populateHudOutputDevices(devices, defaultLabel, activeId);
    return { supported, devices };
  }

  function showNewAudioDeviceToast(
    candidate,
    supportsOutput,
    { titleKey = 'toast.newAudioDeviceTitle', detailKey = null } = {},
  ) {
    const hudSession = getHudSession();
    if (!candidate || !hudSession?.hasSelf()) return;
    const hasInput = Boolean(candidate.input);
    const hasOutput = Boolean(candidate.output && supportsOutput);
    if (!hasInput && !hasOutput) return;
    const deviceLabel = candidate.label || t(hasInput ? 'hud.defaultMic' : 'hud.defaultSpeaker');
    const resolvedDetailKey =
      detailKey ||
      (hasInput && hasOutput
        ? 'toast.newHeadsetDetail'
        : hasInput
          ? 'toast.newMicDetail'
          : 'toast.newSpeakerDetail');
    hudSession.showToast(t(titleKey), t(resolvedDetailKey, { device: deviceLabel }), {
      actionLabel: t('toast.switchAudioAction'),
      actionAriaLabel: t('toast.switchAudioActionAria', { device: deviceLabel }),
      durationMs: 8000,
      scope: 'session',
      key: `audio-device:${candidate.input?.deviceId || ''}:${candidate.output?.deviceId || ''}`,
      onAction: async () => {
        const updates = [];
        if (hasInput) {
          updates.push(applyMicDeviceSelection(candidate.input.deviceId));
        }
        let outputResult = null;
        if (hasOutput) {
          updates.push(
            applyOutputDevice(candidate.output.deviceId).then((result) => {
              outputResult = result;
            }),
          );
        }
        await Promise.all(updates);
        await refreshAudioDevices();
        const latestHudSession = getHudSession();
        if (!latestHudSession?.hasSelf()) return;
        if (hasOutput && outputResult?.fellBack) {
          latestHudSession.showToast(t('toast.speakerFallbackTitle'), t('hud.speakerFallback'), {
            scope: 'session',
          });
          return;
        }
        const appliedInput = Boolean(
          hasInput && getSavedMicDeviceId() === candidate.input.deviceId,
        );
        const appliedOutput = Boolean(hasOutput && !outputResult?.fellBack);
        if (!appliedInput && !appliedOutput) return;
        const confirmDetailKey =
          appliedInput && appliedOutput
            ? 'toast.audioSwitchedHeadsetDetail'
            : appliedInput
              ? 'toast.audioSwitchedMicDetail'
              : 'toast.audioSwitchedSpeakerDetail';
        latestHudSession.showToast(
          t('toast.audioSwitchedTitle'),
          t(confirmDetailKey, { device: deviceLabel }),
          { scope: 'session' },
        );
      },
    });
  }

  function clearMicDeviceSelection() {
    if (arrivalMicDeviceSelect) arrivalMicDeviceSelect.value = '';
    getHudSession()?.setHudMicDeviceValue('');
  }

  async function refreshAudioDevices({ fromDeviceChange = false } = {}) {
    const activeVoice = getVoice();
    const [inputs, outputInfo, monitor] = await Promise.all([
      refreshMicDevices(),
      refreshOutputDevices(),
      ensureAudioDeviceMonitor(),
    ]);
    if (!activeVoice || getVoice() !== activeVoice || !inputs || !outputInfo || !monitor) return;
    const { supported: supportsOutput, devices: outputs } = outputInfo;

    if (!fromDeviceChange) {
      if (!monitor.initialized) {
        monitor.syncBaseline({ inputs, outputs, supportsOutput });
      }
      return;
    }

    const activeOutputId = activeVoice.outputDeviceId || getSavedSpeakerDeviceId();
    const hudSession = getHudSession();
    const { outputDisconnected, switchCandidate } = monitor.evaluate({
      inputs,
      outputs,
      activeOutputId,
      supportsOutput,
      allowSwitchPrompt: Boolean(hudSession?.hasSelf()),
    });

    const savedMicDeviceId = getSavedMicDeviceId();
    if (
      savedMicDeviceId &&
      savedMicDeviceId !== 'default' &&
      !inputs.some((device) => device.deviceId === savedMicDeviceId)
    ) {
      setSavedMicDeviceId('');
      writeStorage(AUDIO_STORAGE_KEYS.micDeviceId, '');
      clearMicDeviceSelection();
    }

    if (outputDisconnected && supportsOutput) {
      await applyOutputDevice('');
      setSpeakerStatusKey('hud.speakerFallback');
      renderSpeakerStatus();
    }

    const toastPlan = monitor.resolveToastPlan({
      outputDisconnected,
      switchCandidate,
      supportsOutput,
    });
    if (!toastPlan || !hudSession?.hasSelf()) return;

    if (toastPlan.hasAction) {
      showNewAudioDeviceToast(toastPlan.candidate, supportsOutput, {
        titleKey: toastPlan.titleKey,
        detailKey: toastPlan.detailKey,
      });
    } else {
      hudSession.showToast(t(toastPlan.titleKey), t(toastPlan.detailKey), { scope: 'session' });
    }
  }

  function applyMicModeSelection(value) {
    const nextMode = parseSavedMicMode(value);
    setSavedMicMode(nextMode);
    writeStorage(AUDIO_STORAGE_KEYS.micMode, nextMode);
    if (arrivalMicModeSelect) arrivalMicModeSelect.value = nextMode;
    getVoice()?.setMode(nextMode);
    getHudSession()?.onMicModeChanged(nextMode);
  }

  function applyMicDeviceSelection(deviceId) {
    const nextId = typeof deviceId === 'string' ? deviceId : '';
    setSavedMicDeviceId(nextId);
    writeStorage(AUDIO_STORAGE_KEYS.micDeviceId, nextId);
    if (arrivalMicDeviceSelect) arrivalMicDeviceSelect.value = nextId;
    getHudSession()?.setHudMicDeviceValue(nextId);
    return getVoice()?.setInputDevice(nextId) ?? Promise.resolve();
  }

  function setSpeakerTestButtonsState(playing) {
    const label = playing ? t('hud.speakerTestPlaying') : t('hud.speakerTest');
    if (arrivalSpeakerTestButton) {
      if (playing) arrivalSpeakerTestButton.dataset.state = 'playing';
      else delete arrivalSpeakerTestButton.dataset.state;
      arrivalSpeakerTestButton.textContent = label;
    }
    getHudSession()?.setHudSpeakerTestButtonState(playing, label);
  }

  async function runSpeakerTest() {
    clearTimeout(speakerTestTimer);
    setSpeakerTestButtonsState(true);
    const played = await cocoAudio.playTestTone();
    if (!played) {
      setSpeakerTestButtonsState(false);
      return;
    }
    speakerTestTimer = setTimeout(() => {
      setSpeakerTestButtonsState(false);
    }, 650);
  }

  function clearSpeakerTest() {
    clearTimeout(speakerTestTimer);
    speakerTestTimer = undefined;
    setSpeakerTestButtonsState(false);
  }

  function syncMicModeOptionLabel() {
    const key = formatPttKeyLabel(parseSavedPttKey(readStorage(AUDIO_STORAGE_KEYS.pttKey)));
    const pttLabel = coarsePointer.matches
      ? t('hud.micModePttTouch')
      : t('hud.micModePtt', { key });
    const ptmLabel = t('hud.micModePtm', { key });
    const pttOption = arrivalMicModeSelect?.querySelector('option[value="ptt"]');
    if (pttOption) pttOption.textContent = pttLabel;
    const ptmOption = arrivalMicModeSelect?.querySelector('option[value="ptm"]');
    if (ptmOption) ptmOption.textContent = ptmLabel;
    getHudSession()?.syncMicModeOptionLabel?.({ pttLabel, ptmLabel });
  }

  function applyLocale() {
    const locale = getLocale();
    if (arrivalMicDeviceSelect?.options[0]?.value === '') {
      arrivalMicDeviceSelect.options[0].textContent = t('hud.defaultMic');
    }
    if (arrivalSpeakerDeviceSelect?.options[0]?.value === '') {
      arrivalSpeakerDeviceSelect.options[0].textContent = t('hud.defaultSpeaker');
    }
    renderMicTestUI({ announce: false });
    renderSpeakerStatus({ announce: false });
    if (arrivalCameraPreviewController) {
      if (!hasLocaleMessages(locale, 'hud')) {
        void loadLocaleMessages(locale, 'hud')
          .then(() => {
            arrivalCameraPreviewController?.renderUI({ announce: false });
          })
          .catch(() => {});
      } else {
        arrivalCameraPreviewController.renderUI({ announce: false });
      }
    }
    const speakerTestText =
      arrivalSpeakerTestButton?.dataset.state === 'playing'
        ? t('hud.speakerTestPlaying')
        : t('hud.speakerTest');
    if (arrivalSpeakerTestButton) arrivalSpeakerTestButton.textContent = speakerTestText;
    syncMicModeOptionLabel();
  }

  function onDrawerOpened() {
    arrivalMicLevelRenderer.flush();
    void refreshCameraDevices();
    if (getVoice()) {
      void refreshAudioDevices();
    }
  }

  function onDrawerClosed() {
    stopArrivalCameraPreview({ clearError: false });
    renderMicLevel(0, { force: true });
  }

  function scheduleDeviceChange() {
    void ensureAudioDeviceMonitor().then((monitor) => monitor?.scheduleChange());
  }

  // Bind controls inside details#arrival-audio-check
  arrivalMicModeSelect?.addEventListener('change', () => {
    applyMicModeSelection(arrivalMicModeSelect.value);
  });
  arrivalMicDeviceSelect?.addEventListener('change', () => {
    applyMicDeviceSelection(arrivalMicDeviceSelect.value);
  });
  arrivalMicTestToggle?.addEventListener('click', async () => {
    const controller = getVoice() ?? (await ensurePrejoinVoice());
    if (controller) void controller.toggleTest();
  });
  arrivalSpeakerDeviceSelect?.addEventListener('change', () => {
    void applyOutputDevice(arrivalSpeakerDeviceSelect.value);
  });
  arrivalSpeakerTestButton?.addEventListener('click', () => {
    void runSpeakerTest();
  });
  arrivalJoinMutedSwitch?.addEventListener('click', toggleJoinMuted);
  arrivalJoinMutedLabel?.addEventListener('click', toggleJoinMuted);
  arrivalJoinCameraOffSwitch?.addEventListener('click', toggleJoinCameraOff);
  arrivalJoinCameraOffLabel?.addEventListener('click', toggleJoinCameraOff);
  bindBlurPrefetchIntent(arrivalCameraTestToggle);
  bindBlurPrefetchIntent(arrivalCameraBlurGroup, { focusEvent: 'focusin' });
  arrivalCameraTestToggle?.addEventListener('click', toggleArrivalCameraPreview);
  arrivalCameraDeviceSelect?.addEventListener('change', () => {
    const nextId = arrivalCameraDeviceSelect.value || '';
    setSavedCameraDeviceId(nextId);
    writeStorage(AUDIO_STORAGE_KEYS.cameraDeviceId, nextId);
    arrivalCameraPreviewController?.onDeviceSelected(nextId);
  });
  arrivalCameraBlurGroup?.addEventListener('click', (event) => {
    const btn = event.target?.closest?.('[data-blur-mode]');
    const nextMode = btn?.dataset?.blurMode;
    if (!nextMode) return;
    const normalized = normalizeSavedWebcamBlur(nextMode);
    setSavedWebcamBlur(normalized);
    writeStorage(AUDIO_STORAGE_KEYS.webcamBlur, normalized);
    renderArrivalCameraBlurUI();
    arrivalCameraPreviewController?.onBlurModeSelected();
  });
  arrivalCameraBlurGroup?.addEventListener('keydown', (event) => {
    const key = event?.key;
    if (key !== 'ArrowLeft' && key !== 'ArrowRight' && key !== 'Home' && key !== 'End') return;
    const btn = event.target?.closest?.('[data-blur-mode]');
    if (!btn) return;
    const group = btn.closest?.('[role="group"]');
    const items = Array.from(group?.querySelectorAll?.('[data-blur-mode]') ?? []);
    if (items.length <= 1) return;
    const idx = items.indexOf(btn);
    if (idx < 0) return;
    event.preventDefault?.();
    const nextIdx =
      key === 'Home'
        ? 0
        : key === 'End'
          ? items.length - 1
          : (idx + (key === 'ArrowRight' ? 1 : -1) + items.length) % items.length;
    items[nextIdx]?.focus?.();
  });

  // Initial drawer hydration (silencing live announcements on mount)
  if (arrivalMicModeSelect) arrivalMicModeSelect.value = getSavedMicMode();
  void refreshOutputDevices();
  renderMicTestUI({ announce: false });
  renderSpeakerStatus({ announce: false });
  renderArrivalJoinCameraUI();
  renderArrivalCameraBlurUI();
  syncMicModeOptionLabel();

  return {
    renderMicLevel,
    clearMicTestMessage,
    renderMicTestUI,
    renderSpeakerStatus,
    applyOutputDevice,
    populateAudioDeviceSelect,
    ensureAudioDeviceMonitor,
    refreshAudioDevices,
    applyMicModeSelection,
    applyMicDeviceSelection,
    clearMicDeviceSelection,
    runSpeakerTest,
    clearSpeakerTest,
    refreshCameraDevices,
    stopArrivalCameraPreview,
    renderArrivalJoinCameraUI,
    renderArrivalCameraBlurUI,
    syncMicModeOptionLabel,
    applyLocale,
    onDrawerOpened,
    onDrawerClosed,
    scheduleDeviceChange,
    setArrivalCameraDeviceValue(deviceId) {
      if (arrivalCameraDeviceSelect) arrivalCameraDeviceSelect.value = deviceId;
    },
    hasAudioDeviceMonitor: () => Boolean(audioDeviceMonitor),
  };
}
