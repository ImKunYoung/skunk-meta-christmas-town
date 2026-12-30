import './style.css';
import './webcam-bubbles.css';
import districtKoUrl from 'virtual:district-ko-url';
import { parseInviteSearch } from '../shared/invite-parse.js';
import { loadDistrictArrival, loadDistrictNav, regionAt, spots } from '../shared/navigation.js';
import {
  DEFAULT_ROOM_ID,
  isAutoOverflowRoom,
  isOverflowRoomId,
  normalizeRoomId,
  parseRoomSearch,
} from '../shared/rooms.js';
import { normalizeWebcamBlurMode } from '../shared/webcam.js';
import { announceMicTestStatus, announceSpeakerStatus, createAnnouncer } from './announcer.js';
import { createMicLevelRenderer, syncToggleButton } from './audio-check-ui.js';
import { supportsAudioOutputSelection } from './audio-output.js';
import { loadCameraSettings } from './camera-settings.js';
import { createDeferredLoader } from './deferred-loader.js';
import { copyTextToClipboard, formatViewportString, probeCanvasWebglInfo } from './diagnostics.js';
import { setFieldErrorState } from './field-error.js';
import { loadGraphicsSettings } from './graphics.js';
import { createHudPrewarmer } from './hud-prewarm.js';
import {
  getLocale,
  hasDistrictKoData,
  hasLocaleData,
  hasLocaleMessages,
  hasSpotLocale,
  loadDistrictKo,
  loadLocaleData,
  loadLocaleMessages,
  localizeRegion,
  localizeSpot,
  registerDistrictKoUrl,
  subscribe as subscribeLocale,
  t,
  toggleLocale,
} from './i18n-core.js';
import { renderTextWithLang } from './lang.js';
import { createSingleFlightLoader } from './lazy-loader.js';
import { createMotionController, executeTickStep } from './motion.js';
import {
  deriveRoomOccupancySnapshot,
  findNextOpenOverflowRoom,
  resetArrivalPasscodeField,
  startEarlyRoomJoin,
  syncArrivalPasscodeField,
  syncRoomUrl,
} from './room-occupancy.js';
import {
  getWebcamVideoProfile,
  listWebcamDevices,
  openWebcamStream,
  stopWebcamStream,
} from './webcam.js';
import { createWebglNoticeController } from './webgl-notice.js';
import { createWorld, GLB_BYTES, preloadCity } from './world.js';

const get = (id) => document.getElementById(id);
const canvas = get('world');
const names = get('names');
const arrival = get('arrival');
let hud = get('hud');
const entryStatus = get('entry-status');
const entryProgress = get('entry-progress');
const entryProgressBar = get('entry-progress-bar');
const entryProgressMeta = get('entry-progress-meta');
const retryLoadButton = get('retry-load');
const knockCancelButton = get('knock-cancel-button');
const entryCopyDiagnosticsButton = get('entry-copy-diagnostics');
const entrySupportLink = get('entry-support-link');
const entryWebglGuide = get('entry-webgl-guide');
const entryDiagStatus = get('entry-diag-status');
const entryButton = get('join-button');
const joinButtonLabel = get('join-button-label');
const entryCopy = get('entry-copy');
const invitePreview = get('invite-preview');
const inviteDestination = get('invite-destination');
const roomStatusDot = get('room-status-dot');
const roomCurrentLabel = get('room-current-label');
const roomOccupancyCount = get('room-occupancy-count');
const roomOverflowNotice = get('room-overflow-notice');
const roomSwitcher = get('room-switcher');
const roomSwitcherSummary = roomSwitcher?.querySelector('summary') ?? null;
const roomTotalMeta = get('room-total-meta');
const roomList = get('room-list');
const roomSlugInput = get('room-slug-input');
const roomSlugApply = get('room-slug-apply');
const roomSlugError = get('room-slug-error');
const visitorName = get('visitor-name');
const visitorNameError = get('visitor-name-error');
const roomPasscodeField = get('room-passcode-field');
const roomPasscodeInput = get('room-passcode-input');
const roomPasscodeError = get('room-passcode-error');
const roomKnockNoteField = get('room-knock-note-field');
const roomKnockNoteInput = get('room-knock-note-input');
const coarsePointer = matchMedia('(pointer: coarse)');
const arrivalControls = get('arrival-controls');
const motionButton = get('motion-toggle');
const motionLabel = get('motion-label');
const arrivalAudioCheck = get('arrival-audio-check');
const arrivalMicStateBadge = get('arrival-mic-state-badge');
const arrivalMicDeviceSelect = get('arrival-mic-device');
const arrivalMicTestToggle = get('arrival-mic-test-toggle');
const arrivalMicTestLabel = get('arrival-mic-test-label');
const arrivalMicLevelMeter = get('arrival-mic-level-meter');
const arrivalMicLevelFill = get('arrival-mic-level-fill');
const arrivalMicTestStatus = get('arrival-mic-test-status');
const arrivalMicRecoveryNote = get('arrival-mic-recovery-note');
const arrivalMicModeSelect = get('arrival-mic-mode');
const arrivalJoinMutedLabel = get('arrival-join-muted-label');
const arrivalJoinMutedSwitch = get('arrival-join-muted');
const arrivalSpeakerDeviceSelect = get('arrival-speaker-device');
const arrivalSpeakerTestButton = get('arrival-speaker-test');
const arrivalSpeakerUnsupported = get('arrival-speaker-unsupported');
const arrivalSpeakerStatus = get('arrival-speaker-status');
const arrivalCameraDeviceSelect = get('arrival-camera-device');
const arrivalCameraTestToggle = get('arrival-camera-test-toggle');
const arrivalCameraTestLabel = get('arrival-camera-test-label');
const arrivalCameraPreview = get('arrival-camera-preview');
const arrivalCameraPreviewVideo = get('arrival-camera-preview-video');
const arrivalCameraTestStatus = get('arrival-camera-test-status');
const arrivalCameraRecoveryNote = get('arrival-camera-recovery-note');
const arrivalCameraBlurGroup = get('arrival-camera-blur');
const arrivalJoinCameraOffLabel = get('arrival-join-camera-off-label');
const arrivalJoinCameraOffSwitch = get('arrival-join-camera-off');
const webglNotice = get('webgl-notice');
const webglNoticeMessage = get('webgl-notice-message');
const webglReloadButton = get('webgl-reload');
const hudLivePolite = get('hud-live-polite');
const hudLiveAssertive = get('hud-live-assertive');
const localeButtons = [];
function bindLocaleButton(btn) {
  if (!btn || localeButtons.includes(btn)) return;
  localeButtons.push(btn);
  btn.addEventListener('click', (event) => {
    toggleLocale();
    if (hudSession?.hasSelf?.()) hudSession.releaseHudFocus(event);
  });
  updateLocaleButtons();
}
bindLocaleButton(get('arrival-locale-toggle'));

const announcer = createAnnouncer({
  politeEl: hudLivePolite,
  assertiveEl: hudLiveAssertive,
});

const webglNoticeController = createWebglNoticeController({
  noticeEl: webglNotice,
  messageEl: webglNoticeMessage,
  reloadButtonEl: webglReloadButton,
  t,
  doc: document,
  focusFallback: () => {
    if (arrival && !arrival.hidden) {
      visitorName?.focus?.({ preventScroll: true });
    } else {
      const hudTitle = get('hud-title');
      if (hudTitle && hud && !hud.hidden) {
        hudTitle.focus({ preventScroll: true });
      } else {
        canvas?.focus?.({ preventScroll: true });
      }
    }
  },
  announcer,
  reload: () => window.location.reload(),
});

const AUDIO_STORAGE_KEYS = {
  musicVolume: 'coco.musicVolume',
  sfxVolume: 'coco.sfxVolume',
  voiceVolume: 'coco.voiceVolume',
  micDeviceId: 'coco.micDeviceId',
  speakerDeviceId: 'coco.speakerDeviceId',
  cameraDeviceId: 'coco.cameraDeviceId',
  webcamLowBandwidth: 'coco.webcamLowBandwidth',
  webcamBlur: 'coco.webcamBlur',
  micMode: 'coco.micMode',
  pttKey: 'coco.pttKey',
  joinMuted: 'coco.joinMuted',
  chatAlerts: 'coco.chatAlerts',
  desktopAlerts: 'coco.desktopAlerts',
  liveCaptions: 'coco.liveCaptions',
  captionLanguage: 'coco.captionLanguage',
  echoCancellation: 'coco.voiceEchoCancellation',
  noiseSuppression: 'coco.voiceNoiseSuppression',
  autoGainControl: 'coco.voiceAutoGainControl',
};

const MIC_RECOVERY_GUIDES = {
  'voice.denied': 'voice.deniedGuide',
  'voice.noDevice': 'voice.noDeviceGuide',
  'voice.failed': 'voice.failedGuide',
  'voice.disconnected': 'voice.disconnectedGuide',
  'voice.unsupported': 'voice.unsupportedGuide',
};

function getLocalStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function readStorage(key) {
  try {
    return getLocalStorage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function writeStorage(key, value) {
  try {
    getLocalStorage()?.setItem(key, value);
  } catch {
    // Ignore unavailable or quota-limited storage.
  }
}

function clampUnit(level, fallback = 1) {
  const num = Number(level);
  return Number.isFinite(num) ? Math.max(0, Math.min(1, num)) : fallback;
}

function parseSavedVolume(raw) {
  return raw === null ? 1 : clampUnit(raw);
}

function parseSavedMicMode(raw) {
  return raw === 'ptt' ? 'ptt' : 'toggle';
}

function parseSavedFlag(raw) {
  return raw !== 'false';
}

function createLazyCocoAudio() {
  let engine = null;
  let musicVolume = 1;
  let sfxVolume = 1;
  let voiceDucking = false;
  let suspended = false;
  let pendingUnlock = false;
  const stateListeners = new Set();
  const npcPhraseListeners = new Map();

  function notify() {
    for (const fn of stateListeners) fn();
  }

  let selectedOutputDeviceId = '';

  const ensureEngine = createSingleFlightLoader(
    () =>
      import('./audio.js').then(({ createCocoAudio }) => {
        engine = createCocoAudio();
        engine.setMusicVolume(musicVolume);
        engine.setSfxVolume(sfxVolume);
        if (selectedOutputDeviceId) {
          void engine.setOutputDevice(selectedOutputDeviceId);
        }
        engine.setVoiceDucking(voiceDucking);
        engine.onStateChange(notify);
        for (const fn of npcPhraseListeners.keys()) {
          npcPhraseListeners.set(fn, engine.onNpcPhrase(fn));
        }
        if (pendingUnlock && !suspended) {
          engine.unlock();
        }
        notify();
        return engine;
      }),
    {
      fallback: null,
      onError(error) {
        pendingUnlock = false;
        console.error('Could not load audio engine:', error);
        notify();
      },
    },
  );

  function startUnlock() {
    suspended = false;
    pendingUnlock = true;
    if (engine) engine.unlock();
    else void ensureEngine();
  }

  return {
    unlock: startUnlock,
    suspend() {
      suspended = true;
      pendingUnlock = false;
      engine?.suspend();
      notify();
    },
    update(...args) {
      engine?.update(...args);
    },
    stepMovement(...args) {
      engine?.stepMovement(...args);
    },
    playNotes(...args) {
      engine?.playNotes(...args);
    },
    playBell() {
      engine?.playBell();
    },
    playChatAlert(kind) {
      return Boolean(engine?.playChatAlert(kind));
    },
    playRingAlert() {
      return Boolean(engine?.playRingAlert());
    },
    playHandRaiseAlert() {
      return Boolean(engine?.playHandRaiseAlert());
    },
    playPresenceAlert(kind) {
      return engine ? engine.playPresenceAlert(kind) : false;
    },
    playNpcTalkChime(soundKind, pan = 0, gainScale = 1) {
      return engine?.playNpcTalkChime(soundKind, pan, gainScale);
    },
    playAlebrijeSwoop(pan = 0, archetype = null, gainScale = 1) {
      return engine?.playAlebrijeSwoop(pan, archetype, gainScale);
    },
    playAlebrijeChime(pan = 0, archetype = null, gainScale = 1) {
      return engine?.playAlebrijeChime(pan, archetype, gainScale);
    },
    onNpcPhrase(fn) {
      const off = engine?.onNpcPhrase(fn);
      npcPhraseListeners.set(fn, off);
      return () => {
        npcPhraseListeners.get(fn)?.();
        npcPhraseListeners.delete(fn);
      };
    },
    async playTestTone() {
      return Boolean(await (await ensureEngine())?.playTestTone());
    },
    async setOutputDevice(deviceId) {
      selectedOutputDeviceId = typeof deviceId === 'string' ? deviceId : '';
      if (engine) return engine.setOutputDevice(selectedOutputDeviceId);
      const supported = supportsAudioOutputSelection();
      return {
        supported,
        deviceId: supported ? selectedOutputDeviceId : '',
        fallback: false,
      };
    },
    setMusicVolume(level) {
      musicVolume = clampUnit(level, musicVolume);
      return engine ? engine.setMusicVolume(musicVolume) : musicVolume;
    },
    setSfxVolume(level) {
      sfxVolume = clampUnit(level, sfxVolume);
      return engine ? engine.setSfxVolume(sfxVolume) : sfxVolume;
    },
    setVoiceDucking(active) {
      voiceDucking = Boolean(active);
      return engine ? engine.setVoiceDucking(voiceDucking) : voiceDucking;
    },
    toggleMute() {
      if (engine) return engine.toggleMute();
      startUnlock();
      notify();
      return false;
    },
    onStateChange(fn) {
      stateListeners.add(fn);
      return () => stateListeners.delete(fn);
    },
    whenPendingLoad() {
      return ensureEngine.peek() ?? Promise.resolve(engine);
    },
    get supportsOutputDevice() {
      return engine ? engine.supportsOutputDevice : supportsAudioOutputSelection();
    },
    get active() {
      return Boolean(engine?.active);
    },
    get musicVolume() {
      return engine ? engine.musicVolume : musicVolume;
    },
    get sfxVolume() {
      return engine ? engine.sfxVolume : sfxVolume;
    },
  };
}

const cocoAudio = createLazyCocoAudio();
let voiceVolume = parseSavedVolume(readStorage(AUDIO_STORAGE_KEYS.voiceVolume));
let savedMicDeviceId = readStorage(AUDIO_STORAGE_KEYS.micDeviceId) ?? '';
let savedSpeakerDeviceId = readStorage(AUDIO_STORAGE_KEYS.speakerDeviceId) ?? '';
let savedMicMode = parseSavedMicMode(readStorage(AUDIO_STORAGE_KEYS.micMode));
let savedJoinMuted = parseSavedFlag(readStorage(AUDIO_STORAGE_KEYS.joinMuted));
let savedCameraDeviceId = readStorage(AUDIO_STORAGE_KEYS.cameraDeviceId) || '';
let savedWebcamLowBandwidth = readStorage(AUDIO_STORAGE_KEYS.webcamLowBandwidth) === 'true';
let savedWebcamBlur = normalizeWebcamBlurMode(readStorage(AUDIO_STORAGE_KEYS.webcamBlur));
let arrivalJoinCameraOff = true;
let arrivalCameraPreviewRawStream = null;
let arrivalCameraPreviewBlurProcessor = null;
let arrivalCameraPreviewStream = null;
let arrivalCameraPreviewGen = 0;
let arrivalCameraPreviewState = 'off';
let arrivalCameraErrorKey = null;
let savedAudioProcessing = {
  echoCancellation: parseSavedFlag(readStorage(AUDIO_STORAGE_KEYS.echoCancellation)),
  noiseSuppression: parseSavedFlag(readStorage(AUDIO_STORAGE_KEYS.noiseSuppression)),
  autoGainControl: parseSavedFlag(readStorage(AUDIO_STORAGE_KEYS.autoGainControl)),
};
let voiceMuted = false;
let activeVoiceTriggers = [];
const loadVoiceModule = createDeferredLoader(() => import('./voice.js'), {
  rethrow: true,
  triggers: () => activeVoiceTriggers,
  logLabel: 'voice module',
});
let voiceInitPromise = null;
let pendingMicToggle = false;
const savedCameraSettings = loadCameraSettings(getLocalStorage());
let lookSensitivity = savedCameraSettings.sensitivity;
let invertY = savedCameraSettings.invertY;
let graphicsSettings = loadGraphicsSettings(getLocalStorage());
let world;
let voice;
let micTestState = 'off';
let micTestMessage = '';
let micTestMessageKey = null;
let speakerStatusKey = null;
let speakerTestTimer;
let voiceBlocked = false;
let rafId = null;
let renderActive = false;
let renderPaused = false;
let worldLoaded = false;
let districtLoaded = false;
let districtNavLoaded = false;
let loadingDistrict = false;
let pendingInvite = parseInviteSearch(window.location.search);
const initialRoomSearch = parseRoomSearch(window.location.search);
let activeRoomId = initialRoomSearch.roomId ?? DEFAULT_ROOM_ID;
let invalidRoomUrlNotice = initialRoomSearch.invalid;
let requestedRoomOnJoin = activeRoomId;
let roomSummary = null;
let roomFetchFailed = false;
let roomPollTimer = null;
let roomPollToken = 0;
let roomFetchPromise = null;
const ROOM_POLL_INTERVAL_MS = 5_000;
const ROOM_POLL_RETRY_MS = 15_000;
let entryStatusKey = 'status.loading';
let entryStatusVars = null;
let activeRoomLocked = false;
let arrivalKnockController = null;
let pendingAdmissionToken = '';
let hudSession = null;
let joining = false;
let retryLoadAction = 'retry';
let lastStartupErrorCategory = null;
let entryDiagStatusKey = null;

function setEntryStatus(key, vars = null) {
  entryStatusKey = key;
  entryStatusVars = vars;
  entryStatus.textContent = t(key, vars);
}

function updateLocaleButtons() {
  const locale = getLocale();
  for (const btn of localeButtons) {
    btn.dataset.locale = locale;
    for (const opt of btn.querySelectorAll('.locale-opt')) {
      opt.classList.toggle('active', opt.dataset.lang === locale);
    }
  }
}

function syncMicModeOptionLabel() {
  const key = (readStorage(AUDIO_STORAGE_KEYS.pttKey) || 'KeyB')
    .replace(/^Key/, '')
    .replace('CapsLock', 'Caps Lock');
  const label = coarsePointer.matches ? t('hud.micModePttTouch') : t('hud.micModePtt', { key });
  const pttOption = arrivalMicModeSelect?.querySelector('option[value="ptt"]');
  if (pttOption) pttOption.textContent = label;
  hudSession?.syncMicModeOptionLabel?.(label);
}
coarsePointer.addEventListener?.('change', () => {
  syncMicModeOptionLabel();
});

let appliedArrivalStaticLocale = 'en';
let appliedHudStaticLocale = 'en';

function syncRetryLoadLabel() {
  if (!retryLoadButton) return;
  const retryKey = retryLoadAction === 'reload' ? 'status.webglReload' : 'arrival.retryLoad';
  retryLoadButton.dataset.i18n = retryKey;
  retryLoadButton.textContent = t(retryKey);
}

function applyStaticLocale(root = document) {
  if (!root) return;
  const apply = (el) => {
    const d = el.dataset;
    if (!d) return;
    if (d.i18n) el.textContent = t(d.i18n);
    if (d.i18nHtml) el.innerHTML = t(d.i18nHtml);
    if (d.i18nPlaceholder) el.placeholder = t(d.i18nPlaceholder);
    if (d.i18nAriaLabel) el.setAttribute('aria-label', t(d.i18nAriaLabel));
    if (d.i18nTitle) el.title = t(d.i18nTitle);
  };
  if (root !== document && typeof root.matches === 'function') apply(root);
  for (const el of root.querySelectorAll(
    '[data-i18n],[data-i18n-html],[data-i18n-placeholder],[data-i18n-aria-label],[data-i18n-title]',
  )) {
    apply(el);
  }
}

function refreshDistrictLocale() {
  hudSession?.refreshDistrictLocale?.();
  world?.refreshLocale?.();
  updateInvitePreview();
}

function applyLocale() {
  const locale = getLocale();
  const arrivalStaticLocaleKey = hasLocaleMessages(locale, 'startup') ? locale : 'en';
  const hudStaticLocaleKey = hasLocaleMessages(locale, 'hud')
    ? locale
    : hasLocaleMessages('en', 'hud')
      ? 'en'
      : appliedHudStaticLocale;
  document.title = t('doc.title');
  if (arrivalStaticLocaleKey !== appliedArrivalStaticLocale) {
    applyStaticLocale(arrival);
    applyStaticLocale(canvas);
    applyStaticLocale(webglNotice);
    appliedArrivalStaticLocale = arrivalStaticLocaleKey;
  }
  if (hud && hudStaticLocaleKey !== appliedHudStaticLocale) {
    applyStaticLocale(hud);
    const photoBarEl = get('photo-bar');
    if (photoBarEl) applyStaticLocale(photoBarEl);
    appliedHudStaticLocale = hudStaticLocaleKey;
  }
  webglNoticeController.refreshLocale();
  if (arrivalMicDeviceSelect?.options[0]?.value === '') {
    arrivalMicDeviceSelect.options[0].textContent = t('hud.defaultMic');
  }
  if (arrivalSpeakerDeviceSelect?.options[0]?.value === '') {
    arrivalSpeakerDeviceSelect.options[0].textContent = t('hud.defaultSpeaker');
  }
  renderMicTestUI({ announce: false });
  renderSpeakerStatus({ announce: false });
  renderArrivalJoinMuteUI();
  const speakerTestText =
    arrivalSpeakerTestButton?.dataset.state === 'playing'
      ? t('hud.speakerTestPlaying')
      : t('hud.speakerTest');
  if (arrivalSpeakerTestButton) arrivalSpeakerTestButton.textContent = speakerTestText;
  syncMicModeOptionLabel();
  updateLocaleButtons();
  entryStatus.textContent = t(entryStatusKey, entryStatusVars);
  syncRetryLoadLabel();
  if (entryDiagStatus && entryDiagStatusKey && !entryDiagStatus.hidden) {
    entryDiagStatus.textContent = t(entryDiagStatusKey);
  }
  updateMotionButton();
  hudSession?.applyLocale?.();
  world?.refreshLocale?.();
  updateInvitePreview();
  renderRoomOccupancy({ announce: false });
  if (!roomSlugError.hidden) {
    showFieldErrorSilently(roomSlugInput, roomSlugError, t('room.customInvalid'));
  }
  if (visitorNameError && !visitorNameError.hidden) {
    showFieldErrorSilently(visitorName, visitorNameError, t('arrival.nameRequired'));
  }
}

function showFieldErrorSilently(input, errorEl, message) {
  setFieldErrorState({ input, errorEl, message, announcer, announce: false });
}

function formatRoomName(roomId) {
  if (!roomId || roomId === DEFAULT_ROOM_ID) return t('room.mainName');
  if (isOverflowRoomId(roomId)) {
    return t('room.overflowName', { index: roomId.slice(5) });
  }
  return t('room.customName', { room: roomId });
}

let roomChipReconciler = null;
let arrivalSavedRooms = null;

const ensureRoomChipReconciler = createSingleFlightLoader(
  () =>
    import('./room-switcher.js').then(
      ({ createArrivalSavedRoomsController, createRoomChipReconciler }) => {
        const shared = {
          roomList,
          focusFallback: roomSwitcherSummary,
          onSelect: (roomId) => selectRoom(roomId, { clearCustomInput: true }),
          formatRoomName,
          getFullLabel: () => t('room.chipFull'),
          getLockedLabel: () => t('room.chipLocked'),
          getPasscodeLabel: () => t('room.chipPasscode'),
          getUnlistedLabel: () => t('room.chipUnlisted'),
          getStarLabel: (room, starred) =>
            t(starred ? 'room.unstarRoomAria' : 'room.starRoomAria', { room }),
          getRemoveLabel: (room) => t('room.removeSavedAria', { room }),
        };
        if (!arrivalSavedRooms) {
          arrivalSavedRooms = createArrivalSavedRoomsController({
            ...shared,
            getLocalStorage,
            onChanged: () => renderRoomOccupancy({ announce: false }),
          });
        }
        if (!roomChipReconciler) {
          roomChipReconciler = createRoomChipReconciler({
            ...shared,
            onToggleFavorite: (roomId) => arrivalSavedRooms?.toggleFavorite(roomId),
            isFavorite: (roomId) => Boolean(arrivalSavedRooms?.isFavorite(roomId)),
          });
        }
        return roomChipReconciler;
      },
    ),
  {
    fallback: null,
    onError(error) {
      console.error('Could not load room switcher:', error);
    },
  },
);

function selectRoom(nextRoomId, { clearCustomInput = false } = {}) {
  if (!nextRoomId) return;
  arrivalKnockController?.cancel({ sendCancel: true, showCancelledStatus: false });
  activeRoomId = nextRoomId;
  invalidRoomUrlNotice = false;
  resetArrivalPasscodeField(roomPasscodeField, roomPasscodeInput);
  if (roomKnockNoteField) roomKnockNoteField.hidden = true;
  if (roomKnockNoteInput) roomKnockNoteInput.value = '';
  if (clearCustomInput && roomSlugInput) {
    roomSlugInput.value = '';
  }
  setFieldErrorState({ input: roomSlugInput, errorEl: roomSlugError, message: null, announcer });
  syncRoomUrl(activeRoomId);
  renderRoomOccupancy();
}

function syncRoomOverflowNotice(text, isWarning, announce) {
  if (text) {
    roomOverflowNotice.textContent = text;
    roomOverflowNotice.classList.toggle('is-warning', isWarning);
    roomOverflowNotice.hidden = false;
    if (announce) {
      announcer.announcePolite(text, { dedupeKey: 'room-overflow-notice' });
    }
  } else {
    roomOverflowNotice.hidden = true;
    announcer.resetKey('room-overflow-notice');
  }
}

function renderRoomOccupancy({ announce = true } = {}) {
  if (!roomCurrentLabel || !roomOccupancyCount) return;
  roomCurrentLabel.textContent = formatRoomName(activeRoomId);
  if (!roomSummary) {
    activeRoomLocked = false;
    if (roomKnockNoteField) roomKnockNoteField.hidden = true;
    roomOccupancyCount.textContent = roomFetchFailed ? t('room.unavailable') : t('room.checking');
    roomStatusDot.dataset.state = roomFetchFailed ? 'offline' : 'checking';
    syncRoomOverflowNotice(invalidRoomUrlNotice ? t('room.invalidUrlNotice') : '', true, announce);
    roomTotalMeta.hidden = true;
    arrivalSavedRooms?.render({ roomSummary: null, activeRoomId });
    updateInvitePreview();
    hudSession?.renderHudRoomSwitcher?.({ announce });
    return;
  }

  const { current, isFull, dotState, nextOverflow, chipRooms } = deriveRoomOccupancySnapshot({
    roomSummary,
    activeRoomId,
    findNextOpenOverflowRoom,
    includeOverflow: !invalidRoomUrlNotice,
  });
  activeRoomLocked = Boolean(current.locked) && !invalidRoomUrlNotice && !isFull;
  syncArrivalPasscodeField(roomPasscodeField, current.hasPasscode);
  if (roomKnockNoteField) roomKnockNoteField.hidden = !activeRoomLocked;
  roomOccupancyCount.textContent = t('room.occupancyOnline', {
    players: current.players,
    capacity: current.capacity,
  });
  roomStatusDot.dataset.state = dotState;

  let noticeText = '';
  let noticeWarning = false;
  if (invalidRoomUrlNotice) {
    noticeText = t('room.invalidUrlNotice');
    noticeWarning = true;
  } else if (current.locked) {
    noticeText = t('room.lockedNotice', {
      room: formatRoomName(activeRoomId),
    });
    noticeWarning = true;
  } else if (isFull) {
    if (isAutoOverflowRoom(activeRoomId)) {
      if (nextOverflow) {
        noticeText = t('room.overflowAutoNotice', {
          room: formatRoomName(activeRoomId),
          players: current.players,
          capacity: current.capacity,
          next: formatRoomName(nextOverflow.id),
          nextPlayers: nextOverflow.players,
        });
      } else {
        noticeText = t('room.allFullNotice', {
          total: roomSummary.totalPlayers,
        });
        noticeWarning = true;
      }
    } else {
      noticeText = t('room.customFullNotice', {
        room: formatRoomName(activeRoomId),
        players: current.players,
        capacity: current.capacity,
      });
      noticeWarning = true;
    }
  }
  syncRoomOverflowNotice(noticeText, noticeWarning, announce);

  if (roomSummary.rooms.length > 1) {
    roomTotalMeta.textContent = t('room.totalOnline', {
      total: roomSummary.totalPlayers,
      rooms: roomSummary.rooms.length,
    });
    roomTotalMeta.hidden = false;
  } else {
    roomTotalMeta.hidden = true;
  }

  arrivalSavedRooms?.render({ roomSummary, activeRoomId });
  if (roomChipReconciler) roomChipReconciler.render(chipRooms, activeRoomId);
  updateInvitePreview();
  hudSession?.renderHudRoomSwitcher?.({ announce });
}

function shouldPollRoomOccupancy() {
  if (document.hidden) return false;
  const hasSelf = Boolean(hudSession?.hasSelf?.());
  const arrivalOpen = !hasSelf && !arrival.hidden;
  const hudPopoverOpen = Boolean(hasSelf && !hud?.hidden && hudSession?.isHudRoomSwitcherOpen?.());
  return arrivalOpen || hudPopoverOpen;
}

function fetchRoomOccupancy() {
  if (!shouldPollRoomOccupancy()) return Promise.resolve();
  if (roomFetchPromise) return roomFetchPromise;
  roomFetchPromise = (async () => {
    try {
      const res = await fetch('/api/rooms', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!data || !Array.isArray(data.rooms)) throw new Error('Invalid rooms payload');
      roomSummary = data;
      roomFetchFailed = false;
    } catch {
      roomFetchFailed = true;
    } finally {
      roomFetchPromise = null;
    }
    renderRoomOccupancy();
  })();
  return roomFetchPromise;
}

function stopOccupancyPolling() {
  roomPollToken += 1;
  if (roomPollTimer !== null) {
    clearTimeout(roomPollTimer);
    roomPollTimer = null;
  }
}

function scheduleOccupancyPoll(delayMs, token) {
  if (token !== roomPollToken || !shouldPollRoomOccupancy()) return;
  roomPollTimer = setTimeout(() => {
    roomPollTimer = null;
    if (token !== roomPollToken || !shouldPollRoomOccupancy()) return;
    void pollRoomOccupancy(token);
  }, delayMs);
}

async function pollRoomOccupancy(token) {
  await fetchRoomOccupancy();
  if (token !== roomPollToken || !shouldPollRoomOccupancy()) return;
  scheduleOccupancyPoll(roomFetchFailed ? ROOM_POLL_RETRY_MS : ROOM_POLL_INTERVAL_MS, token);
}

function startOccupancyPolling({ immediate = true, initialDelayMs = ROOM_POLL_INTERVAL_MS } = {}) {
  stopOccupancyPolling();
  const token = roomPollToken;
  if (immediate) {
    void pollRoomOccupancy(token);
  } else {
    scheduleOccupancyPoll(initialDelayMs, token);
  }
}

function hasCoordInvite(invite) {
  return (
    Number.isFinite(invite?.x) && Number.isFinite(invite.north) && Number.isFinite(invite.floor)
  );
}

function resolveInvitePreview(invite) {
  if (!invite) return null;
  const hasCoordTarget = hasCoordInvite(invite);
  if ((invite.spotId || hasCoordTarget) && !hasLocaleData(getLocale())) {
    void loadLocaleData(getLocale())
      .then(() => {
        updateInvitePreview();
      })
      .catch(() => {});
  }
  if (invite.spotId) {
    const spot = districtLoaded ? spots.find((item) => item.id === invite.spotId) : null;
    if (spot) {
      return { kind: 'place', label: localizeSpot(spot).name };
    }
    if (hasSpotLocale(invite.spotId)) {
      return {
        kind: 'place',
        label: localizeSpot({ id: invite.spotId, name: invite.spotId }).name,
      };
    }
  }
  if (districtNavLoaded && hasCoordTarget) {
    const region = regionAt(invite.x, invite.north, invite.floor);
    if (region?.[0]) {
      return { kind: 'place', label: localizeRegion(region[0]).location };
    }
  }
  if (invite.hostName) {
    return {
      kind: 'host',
      label: t('arrival.inviteHost', { name: invite.hostName }),
    };
  }
  if (invite.spotId) {
    return { kind: 'place', label: invite.spotId };
  }
  return null;
}

function updateInvitePreview() {
  const preview = resolveInvitePreview(pendingInvite);
  if (!preview) {
    invitePreview.hidden = true;
    inviteDestination.textContent = '';
    entryCopy.textContent = t('arrival.copy');
    joinButtonLabel.textContent = t(
      activeRoomLocked ? 'arrival.knockButton' : 'arrival.joinButton',
    );
    return;
  }
  invitePreview.hidden = false;
  if (preview.kind === 'place') {
    renderTextWithLang(inviteDestination, preview.label);
    entryCopy.textContent = t('arrival.inviteSpotCopy', { place: preview.label });
    joinButtonLabel.textContent = activeRoomLocked
      ? t('arrival.knockButton')
      : t('arrival.inviteJoinSpot', { place: preview.label });
  } else {
    inviteDestination.textContent = preview.label;
    entryCopy.textContent = t('arrival.inviteHostCopy');
    joinButtonLabel.textContent = activeRoomLocked
      ? t('arrival.knockButton')
      : t('arrival.inviteJoinHost');
  }
}

subscribeLocale(applyLocale);

function renderArrivalJoinMuteUI() {
  const muted = Boolean(savedJoinMuted);
  if (arrivalJoinMutedSwitch) {
    arrivalJoinMutedSwitch.setAttribute('aria-checked', String(muted));
    arrivalJoinMutedSwitch.dataset.state = muted ? 'muted' : 'on';
  }
  if (arrivalMicStateBadge) {
    arrivalMicStateBadge.dataset.state = muted ? 'muted' : 'on';
    arrivalMicStateBadge.textContent = muted
      ? t('arrival.joinMutedBadge')
      : t('arrival.micOnBadge');
  }
}

const WEBCAM_ERROR_KEYS = {
  denied: 'webcam.errorDenied',
  not_found: 'webcam.errorNotFound',
  busy: 'webcam.errorBusy',
  insecure: 'webcam.errorInsecure',
  unsupported: 'webcam.errorUnsupported',
  failed: 'webcam.errorFailed',
};

function renderArrivalJoinCameraUI() {
  const off = Boolean(arrivalJoinCameraOff);
  if (arrivalJoinCameraOffSwitch) {
    arrivalJoinCameraOffSwitch.setAttribute('aria-checked', String(off));
    arrivalJoinCameraOffSwitch.dataset.state = off ? 'off' : 'on';
  }
}

function renderArrivalCameraPreviewUI({ announce = true } = {}) {
  const active = arrivalCameraPreviewState === 'on';
  const pending = arrivalCameraPreviewState === 'pending';
  const errorText = arrivalCameraErrorKey ? t(arrivalCameraErrorKey) : '';
  const statusText = pending ? t('webcam.previewPending') : active ? t('webcam.previewActive') : '';
  if (arrivalCameraTestToggle) {
    syncToggleButton(arrivalCameraTestToggle, {
      pressed: active,
      state: arrivalCameraPreviewState,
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

function renderArrivalCameraBlurUI() {
  if (!arrivalCameraBlurGroup) return;
  for (const btn of arrivalCameraBlurGroup.querySelectorAll?.('[data-blur-mode]') ?? []) {
    btn.setAttribute('aria-pressed', String(btn.dataset?.blurMode === savedWebcamBlur));
  }
}

function stopArrivalCameraPreviewBlur() {
  if (arrivalCameraPreviewBlurProcessor) {
    arrivalCameraPreviewBlurProcessor.stop();
    arrivalCameraPreviewBlurProcessor = null;
  }
}

function stopArrivalCameraPreview({ clearError = false } = {}) {
  arrivalCameraPreviewGen += 1;
  stopArrivalCameraPreviewBlur();
  if (arrivalCameraPreviewRawStream) {
    stopWebcamStream(arrivalCameraPreviewRawStream);
    arrivalCameraPreviewRawStream = null;
  } else if (arrivalCameraPreviewStream) {
    stopWebcamStream(arrivalCameraPreviewStream);
  }
  arrivalCameraPreviewStream = null;
  if (arrivalCameraPreviewVideo) {
    arrivalCameraPreviewVideo.srcObject = null;
  }
  arrivalCameraPreviewState = 'off';
  if (clearError) arrivalCameraErrorKey = null;
  renderArrivalCameraPreviewUI({ announce: false });
}

async function applyBlurToArrivalCameraPreview(myGen) {
  if (!arrivalCameraPreviewRawStream || arrivalCameraPreviewState !== 'on') return;
  if (savedWebcamBlur === 'off') {
    stopArrivalCameraPreviewBlur();
    arrivalCameraPreviewStream = arrivalCameraPreviewRawStream;
    if (arrivalCameraPreviewVideo) {
      arrivalCameraPreviewVideo.srcObject = arrivalCameraPreviewStream;
      void arrivalCameraPreviewVideo.play?.().catch(() => {});
    }
    return;
  }
  if (arrivalCameraPreviewBlurProcessor && !arrivalCameraPreviewBlurProcessor.stopped) {
    arrivalCameraPreviewBlurProcessor.setBlurMode(savedWebcamBlur);
    return;
  }
  try {
    const { createWebcamBlurProcessor } = await import('./webcam-blur.js');
    if (myGen !== arrivalCameraPreviewGen || !arrivalCameraPreviewRawStream) return;
    const processor = createWebcamBlurProcessor({
      rawStream: arrivalCameraPreviewRawStream,
      blurMode: savedWebcamBlur,
      lowBandwidth: savedWebcamLowBandwidth,
      profile: getWebcamVideoProfile({ lowBandwidth: savedWebcamLowBandwidth }),
      onError: () => {
        if (myGen !== arrivalCameraPreviewGen) return;
        stopArrivalCameraPreviewBlur();
        savedWebcamBlur = 'off';
        writeStorage(AUDIO_STORAGE_KEYS.webcamBlur, savedWebcamBlur);
        renderArrivalCameraBlurUI();
        arrivalCameraPreviewStream = arrivalCameraPreviewRawStream;
        if (arrivalCameraPreviewVideo) {
          arrivalCameraPreviewVideo.srcObject = arrivalCameraPreviewStream;
        }
        arrivalCameraErrorKey = 'webcam.blurFallback';
        renderArrivalCameraPreviewUI({ announce: true });
      },
    });
    const processedStream = await processor.start();
    if (myGen !== arrivalCameraPreviewGen || !arrivalCameraPreviewRawStream) {
      processor.stop();
      return;
    }
    arrivalCameraPreviewBlurProcessor = processor;
    arrivalCameraPreviewStream = processedStream;
    if (arrivalCameraPreviewVideo) {
      arrivalCameraPreviewVideo.srcObject = processedStream;
      void arrivalCameraPreviewVideo.play?.().catch(() => {});
    }
  } catch {
    if (myGen !== arrivalCameraPreviewGen) return;
    stopArrivalCameraPreviewBlur();
    savedWebcamBlur = 'off';
    writeStorage(AUDIO_STORAGE_KEYS.webcamBlur, savedWebcamBlur);
    renderArrivalCameraBlurUI();
    arrivalCameraPreviewStream = arrivalCameraPreviewRawStream;
    if (arrivalCameraPreviewVideo) {
      arrivalCameraPreviewVideo.srcObject = arrivalCameraPreviewStream;
    }
    arrivalCameraErrorKey = 'webcam.blurFallback';
    renderArrivalCameraPreviewUI({ announce: true });
  }
}

async function refreshCameraDevices() {
  const devices = await listWebcamDevices({ t });
  const defaultLabel = t('hud.defaultCamera');
  populateAudioDeviceSelect(arrivalCameraDeviceSelect, devices, defaultLabel, savedCameraDeviceId);
  hudSession?.populateHudCameraDevices?.(devices, defaultLabel, savedCameraDeviceId);
  return devices;
}

async function startArrivalCameraPreview(deviceId = savedCameraDeviceId) {
  stopArrivalCameraPreview({ clearError: true });
  const myGen = ++arrivalCameraPreviewGen;
  arrivalCameraPreviewState = 'pending';
  renderArrivalCameraPreviewUI({ announce: false });
  const res = await openWebcamStream({
    deviceId,
    lowBandwidth: savedWebcamLowBandwidth,
  });
  if (myGen !== arrivalCameraPreviewGen) {
    if (res.stream) stopWebcamStream(res.stream);
    return;
  }
  if (!res.ok || !res.stream) {
    arrivalCameraPreviewState = 'off';
    arrivalCameraErrorKey = WEBCAM_ERROR_KEYS[res.reason] || 'webcam.errorFailed';
    renderArrivalCameraPreviewUI({ announce: true });
    return;
  }
  if (!arrivalAudioCheck?.open) {
    stopWebcamStream(res.stream);
    arrivalCameraPreviewState = 'off';
    renderArrivalCameraPreviewUI({ announce: false });
    return;
  }
  arrivalCameraPreviewRawStream = res.stream;
  arrivalCameraPreviewStream = res.stream;
  arrivalCameraPreviewState = 'on';
  arrivalCameraErrorKey = null;
  if (savedWebcamBlur !== 'off') {
    await applyBlurToArrivalCameraPreview(myGen);
    if (myGen !== arrivalCameraPreviewGen) return;
  } else if (arrivalCameraPreviewVideo) {
    arrivalCameraPreviewVideo.srcObject = arrivalCameraPreviewStream;
    void arrivalCameraPreviewVideo.play?.().catch(() => {});
  }
  renderArrivalCameraPreviewUI({ announce: true });
  void refreshCameraDevices();
}

function toggleArrivalCameraPreview() {
  if (arrivalCameraPreviewState === 'on' || arrivalCameraPreviewState === 'pending') {
    stopArrivalCameraPreview({ clearError: true });
    return;
  }
  void startArrivalCameraPreview(savedCameraDeviceId);
}

function toggleJoinCameraOff() {
  arrivalJoinCameraOff = !arrivalJoinCameraOff;
  renderArrivalJoinCameraUI();
}

const arrivalMicLevelRenderer = createMicLevelRenderer([
  { container: arrivalAudioCheck, fill: arrivalMicLevelFill, meter: arrivalMicLevelMeter },
]);

function renderMicLevel(level, options) {
  arrivalMicLevelRenderer.render(level, options);
  hudSession?.renderMicLevel?.(level, options);
}

function clearMicTestMessage() {
  micTestMessage = '';
  micTestMessageKey = null;
  renderMicTestUI({ announce: false });
}

function renderMicTestUI({ announce = true } = {}) {
  const active = micTestState === 'on';
  const pending = micTestState === 'pending';
  const noteText = micTestMessageKey
    ? t(micTestMessageKey)
    : micTestMessage || (pending ? t('hud.micTestPending') : active ? t('hud.micTestActive') : '');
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
  hudSession?.renderHudMicTestUI?.({ active, pending, noteText, tone });
  announceMicTestStatus(announcer, {
    noteText,
    guideText,
    active,
    pending,
    isTimeout,
    inWorld: Boolean(hudSession?.hasSelf?.()),
    announce,
  });
}

function renderSpeakerStatus({ announce = true } = {}) {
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
  hudSession?.renderHudSpeakerStatus?.();
  announceSpeakerStatus(announcer, statusText, { announce });
}

async function applyOutputDevice(deviceId, { notifyFallback = true } = {}) {
  const nextId = typeof deviceId === 'string' ? deviceId : '';
  const [parkResult, voiceResult] = await Promise.all([
    cocoAudio.setOutputDevice(nextId),
    voice ? voice.setOutputDevice(nextId) : Promise.resolve(null),
  ]);
  const fellBack = Boolean(parkResult?.fallback || voiceResult?.fallback);
  if (fellBack) {
    savedSpeakerDeviceId = '';
    writeStorage(AUDIO_STORAGE_KEYS.speakerDeviceId, '');
    if (parkResult?.supported && parkResult.deviceId) {
      await cocoAudio.setOutputDevice('');
    }
    if (voice && voiceResult?.supported && voiceResult.deviceId) {
      await voice.setOutputDevice('');
    }
    if (arrivalSpeakerDeviceSelect) arrivalSpeakerDeviceSelect.value = '';
    hudSession?.setHudSpeakerDeviceValue?.('');
    speakerStatusKey = notifyFallback ? 'hud.speakerFallback' : null;
  } else {
    savedSpeakerDeviceId = nextId;
    writeStorage(AUDIO_STORAGE_KEYS.speakerDeviceId, savedSpeakerDeviceId);
    if (arrivalSpeakerDeviceSelect) arrivalSpeakerDeviceSelect.value = savedSpeakerDeviceId;
    hudSession?.setHudSpeakerDeviceValue?.(savedSpeakerDeviceId);
    speakerStatusKey = null;
  }
  renderSpeakerStatus();
  return { fellBack, deviceId: savedSpeakerDeviceId };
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

let audioDeviceMonitor = null;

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
  const activeVoice = voice;
  if (!activeVoice) return null;
  const devices = await activeVoice.listInputDevices();
  if (voice !== activeVoice) return null;
  const defaultLabel = t('hud.defaultMic');
  const activeId = activeVoice.inputDeviceId || savedMicDeviceId;
  populateAudioDeviceSelect(arrivalMicDeviceSelect, devices, defaultLabel, activeId);
  hudSession?.populateHudMicDevices?.(devices, defaultLabel, activeId);
  return devices;
}

async function refreshOutputDevices() {
  const activeVoice = voice;
  const supported = Boolean(
    activeVoice ? activeVoice.supportsOutputDevice : cocoAudio.supportsOutputDevice,
  );
  if (arrivalSpeakerDeviceSelect) arrivalSpeakerDeviceSelect.hidden = !supported;
  if (arrivalSpeakerUnsupported) arrivalSpeakerUnsupported.hidden = supported;
  hudSession?.setHudSpeakerSupport?.(supported);
  if (!supported || !activeVoice) return { supported, devices: [] };
  const devices = await activeVoice.listOutputDevices();
  if (voice !== activeVoice) return null;
  const defaultLabel = t('hud.defaultSpeaker');
  const activeId = activeVoice.outputDeviceId || savedSpeakerDeviceId;
  populateAudioDeviceSelect(arrivalSpeakerDeviceSelect, devices, defaultLabel, activeId);
  hudSession?.populateHudOutputDevices(devices, defaultLabel, activeId);
  return { supported, devices };
}

function showNewAudioDeviceToast(
  candidate,
  supportsOutput,
  { titleKey = 'toast.newAudioDeviceTitle', detailKey = null } = {},
) {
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
      if (!hudSession?.hasSelf()) return;
      if (hasOutput && outputResult?.fellBack) {
        hudSession.showToast(t('toast.speakerFallbackTitle'), t('hud.speakerFallback'), {
          scope: 'session',
        });
        return;
      }
      const appliedInput = Boolean(hasInput && savedMicDeviceId === candidate.input.deviceId);
      const appliedOutput = Boolean(hasOutput && !outputResult?.fellBack);
      if (!appliedInput && !appliedOutput) return;
      const confirmDetailKey =
        appliedInput && appliedOutput
          ? 'toast.audioSwitchedHeadsetDetail'
          : appliedInput
            ? 'toast.audioSwitchedMicDetail'
            : 'toast.audioSwitchedSpeakerDetail';
      hudSession.showToast(
        t('toast.audioSwitchedTitle'),
        t(confirmDetailKey, { device: deviceLabel }),
        { scope: 'session' },
      );
    },
  });
}

function clearMicDeviceSelection() {
  if (arrivalMicDeviceSelect) arrivalMicDeviceSelect.value = '';
  hudSession?.setHudMicDeviceValue('');
}

async function refreshAudioDevices({ fromDeviceChange = false } = {}) {
  const activeVoice = voice;
  const [inputs, outputInfo, monitor] = await Promise.all([
    refreshMicDevices(),
    refreshOutputDevices(),
    ensureAudioDeviceMonitor(),
  ]);
  if (!activeVoice || voice !== activeVoice || !inputs || !outputInfo || !monitor) return;
  const { supported: supportsOutput, devices: outputs } = outputInfo;

  if (!fromDeviceChange) {
    if (!monitor.initialized) {
      monitor.syncBaseline({ inputs, outputs, supportsOutput });
    }
    return;
  }

  const activeOutputId = activeVoice.outputDeviceId || savedSpeakerDeviceId;
  const { outputDisconnected, switchCandidate } = monitor.evaluate({
    inputs,
    outputs,
    activeOutputId,
    supportsOutput,
    allowSwitchPrompt: Boolean(hudSession?.hasSelf()),
  });

  if (
    savedMicDeviceId &&
    savedMicDeviceId !== 'default' &&
    !inputs.some((device) => device.deviceId === savedMicDeviceId)
  ) {
    savedMicDeviceId = '';
    writeStorage(AUDIO_STORAGE_KEYS.micDeviceId, '');
    clearMicDeviceSelection();
  }

  if (outputDisconnected && supportsOutput) {
    await applyOutputDevice('');
    speakerStatusKey = 'hud.speakerFallback';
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
  savedMicMode = parseSavedMicMode(value);
  writeStorage(AUDIO_STORAGE_KEYS.micMode, savedMicMode);
  if (arrivalMicModeSelect) arrivalMicModeSelect.value = savedMicMode;
  voice?.setMode(savedMicMode);
  hudSession?.onMicModeChanged(savedMicMode);
}

function applyMicDeviceSelection(deviceId) {
  savedMicDeviceId = typeof deviceId === 'string' ? deviceId : '';
  writeStorage(AUDIO_STORAGE_KEYS.micDeviceId, savedMicDeviceId);
  if (arrivalMicDeviceSelect) arrivalMicDeviceSelect.value = savedMicDeviceId;
  hudSession?.setHudMicDeviceValue(savedMicDeviceId);
  return voice?.setInputDevice(savedMicDeviceId) ?? Promise.resolve();
}

function setSpeakerTestButtonsState(playing) {
  const label = playing ? t('hud.speakerTestPlaying') : t('hud.speakerTest');
  if (arrivalSpeakerTestButton) {
    if (playing) arrivalSpeakerTestButton.dataset.state = 'playing';
    else delete arrivalSpeakerTestButton.dataset.state;
    arrivalSpeakerTestButton.textContent = label;
  }
  hudSession?.setHudSpeakerTestButtonState(playing, label);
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

function toggleJoinMuted() {
  savedJoinMuted = !savedJoinMuted;
  writeStorage(AUDIO_STORAGE_KEYS.joinMuted, String(savedJoinMuted));
  renderArrivalJoinMuteUI();
}

cocoAudio.setMusicVolume(parseSavedVolume(readStorage(AUDIO_STORAGE_KEYS.musicVolume)));
cocoAudio.setSfxVolume(parseSavedVolume(readStorage(AUDIO_STORAGE_KEYS.sfxVolume)));
if (savedSpeakerDeviceId) {
  void cocoAudio.setOutputDevice(savedSpeakerDeviceId);
}
if (arrivalMicModeSelect) arrivalMicModeSelect.value = savedMicMode;
void refreshOutputDevices();
renderMicTestUI({ announce: false });
renderSpeakerStatus({ announce: false });
renderArrivalJoinMuteUI();
renderArrivalJoinCameraUI();
renderArrivalCameraPreviewUI({ announce: false });

function updateMotionButton() {
  const paused = motion.paused;
  syncToggleButton(motionButton, {
    pressed: paused,
    state: paused ? 'paused' : 'running',
    label: t('hud.motionPause'),
    labelEl: motionLabel,
    ariaLabel: null,
  });
  document.documentElement.dataset.motion = paused ? 'paused' : 'running';
  hudSession?.onMotionChanged?.();
}

const motion = createMotionController({ onChange: updateMotionButton });
updateMotionButton();

function collectVoiceTriggers(trigger, triggers) {
  const list = [];
  if (trigger) list.push(trigger);
  if (Array.isArray(triggers)) {
    for (const el of triggers) {
      if (el) list.push(el);
    }
  } else if (triggers) {
    list.push(triggers);
  }
  return list;
}

function requestMicToggle({ trigger = null } = {}) {
  if (hudSession?.isMicLocked?.()) {
    hudSession.notifyMicLocked?.();
    return;
  }
  if (voice) {
    void voice.toggle();
    return;
  }
  const activeTrigger = trigger ?? hudSession?.getMicTrigger?.() ?? null;
  if (voiceInitPromise) {
    pendingMicToggle = !pendingMicToggle;
    if (activeTrigger) loadVoiceModule.markBusy(activeTrigger);
    return;
  }
  const activeSocket = hudSession?.getSocket?.();
  if (activeSocket || hudSession?.hasSelf?.()) {
    pendingMicToggle = true;
    void initVoiceForConnection(activeSocket, {
      trigger: activeTrigger,
      onRetry: () => requestMicToggle({ trigger: activeTrigger }),
    });
  }
}

function rebindExistingVoice() {
  const activeSocket = hudSession?.getSocket();
  if (activeSocket) voice.rebind(activeSocket);
  return voice;
}

function initVoiceForConnection(
  connection,
  { prejoin = false, trigger = null, triggers = null, onRetry = null } = {},
) {
  if (voice) return Promise.resolve(rebindExistingVoice());
  const nextTriggers = collectVoiceTriggers(trigger, triggers);
  if (voiceInitPromise && nextTriggers.length > 0) loadVoiceModule.markBusy(nextTriggers);
  if (voiceInitPromise) return voiceInitPromise;
  if (prejoin && micTestMessageKey === 'voice.loadError') {
    clearMicTestMessage();
  }
  activeVoiceTriggers = nextTriggers;
  const initPromise = Promise.all([loadVoiceModule(), cocoAudio.whenPendingLoad()])
    .then(([{ createVoice }]) => {
      if (voiceInitPromise !== initPromise) return null;
      activeVoiceTriggers = [];
      if (voice) return rebindExistingVoice();
      const activeSocket = hudSession?.getSocket() ?? connection;
      const hasSelf = Boolean(hudSession?.hasSelf());
      if (!activeSocket && !hasSelf && !prejoin) {
        voiceInitPromise = null;
        pendingMicToggle = false;
        return null;
      }
      hudSession?.clearVoiceLoadError?.();
      if (micTestMessageKey === 'voice.loadError') {
        clearMicTestMessage();
      }
      voice = createVoice(activeSocket, (...args) => hudSession?.showMic(...args), {
        onPlaybackBlocked(blocked) {
          voiceBlocked = blocked;
          hudSession?.renderMicStatus();
        },
        onSpeaking(speaking) {
          hudSession?.onVoiceSpeaking(speaking);
        },
        onTransmitChange(active) {
          hudSession?.onVoiceTransmitChange?.(active);
        },
        onMutedSpeech({ mode }) {
          hudSession?.showMutedSpeechWarning(mode);
        },
        onBackpressure(v) {
          hudSession?.onVoiceDrop(v);
        },
        onInputLevel: renderMicLevel,
        onTestStateChange(state, message = '', messageKey = null) {
          micTestState = state;
          micTestMessage = message;
          micTestMessageKey = messageKey;
          renderMicTestUI();
          hudSession?.renderMicStatus();
          if (state === 'on') {
            if (voice && savedMicDeviceId && !voice.inputDeviceId) {
              savedMicDeviceId = '';
              writeStorage(AUDIO_STORAGE_KEYS.micDeviceId, '');
            }
            void refreshAudioDevices();
          }
        },
        onMicFallback() {
          savedMicDeviceId = '';
          writeStorage(AUDIO_STORAGE_KEYS.micDeviceId, '');
          clearMicDeviceSelection();
          void refreshAudioDevices();
          hudSession?.onVoiceMicFallback?.();
          if (hudSession?.hasSelf()) {
            hudSession.showToast(t('toast.micFallbackTitle'), t('toast.micFallbackDetail'), {
              scope: 'session',
            });
          } else {
            announcer.announcePolite(
              `${t('toast.micFallbackTitle')} — ${t('toast.micFallbackDetail')}`,
            );
          }
        },
        onPermissionChange(state) {
          if (state !== 'granted') return;
          void refreshAudioDevices();
          let cleared = Boolean(hudSession?.clearDeniedMicError());
          if (micTestMessageKey === 'voice.denied') {
            clearMicTestMessage();
            cleared = true;
          }
          if (cleared) {
            hudSession?.renderMicStatus();
            announcer.announcePolite(t('voice.permissionRestored'), {
              dedupeKey: 'mic-permission',
            });
          }
        },
      });
      voice.setVolume(voiceVolume);
      voice.setMode(savedMicMode);
      void voice.setAudioProcessing(savedAudioProcessing);
      voice.setQuietMode(Boolean(hudSession?.getQuietMode()));
      const blockedPeers = hudSession?.getBlockedPeers();
      if (blockedPeers) voice.setBlockedPeers(blockedPeers);
      hudSession?.syncVoiceSpatial(voice);
      if (voiceMuted && !voice.muted) voice.toggleMute();
      if (savedMicDeviceId) void voice.setInputDevice(savedMicDeviceId);
      if (savedSpeakerDeviceId) {
        void applyOutputDevice(savedSpeakerDeviceId, { notifyFallback: false });
      }
      const shouldToggleMic = pendingMicToggle;
      pendingMicToggle = false;
      if (!hudSession?.getSocket?.() && hudSession?.hasSelf?.()) {
        voice.disconnect(t('voice.pausedReconnecting'), 'voice.pausedReconnecting');
      } else if (shouldToggleMic) {
        void voice.toggle();
      }
      void refreshAudioDevices();
      hudSession?.updateVoiceButton?.();
      return voice;
    })
    .catch(() => {
      if (voiceInitPromise === initPromise) {
        voiceInitPromise = null;
      }
      activeVoiceTriggers = [];
      const hadPendingToggle = pendingMicToggle;
      pendingMicToggle = false;
      if (prejoin && !hudSession?.hasSelf?.()) {
        micTestState = 'off';
        micTestMessage = '';
        micTestMessageKey = 'voice.loadError';
        renderMicTestUI();
      } else if (hudSession) {
        const retryCallback =
          typeof onRetry === 'function'
            ? onRetry
            : hadPendingToggle
              ? () => requestMicToggle({ trigger })
              : () =>
                  void initVoiceForConnection(hudSession?.getSocket?.() ?? connection, {
                    trigger: trigger ?? hudSession?.getMicTrigger?.(),
                  });
        hudSession.notifyVoiceLoadError?.(retryCallback);
      }
      return null;
    });
  voiceInitPromise = initPromise;
  return initPromise;
}

function ensurePrejoinVoice() {
  const summary = arrivalAudioCheck?.querySelector?.('summary') ?? null;
  const triggers = [arrivalMicTestToggle, summary].filter(Boolean);
  return initVoiceForConnection(null, { prejoin: true, triggers });
}

const ensureHudSession = createSingleFlightLoader(
  () => {
    const activeLocale = getLocale();
    return Promise.all([
      import('./hud-session.js'),
      import('./hud-shell.js'),
      import('./hud-shell.css'),
      import('./chat-reply-pin.css'),
      loadDistrictNav(),
      loadLocaleMessages(activeLocale === 'ko' ? 'ko' : 'en', 'hud'),
    ]).then(([{ createHudSession }, { mountHudShell }]) => {
      districtNavLoaded = true;
      void world?.syncExpansionOverlays?.();
      void world?.syncAlebrijes?.();
      if (!hudSession) {
        const { hudRoot } = mountHudShell();
        hud = hudRoot;
        const locale = getLocale();
        if (locale !== 'en') {
          applyStaticLocale(hudRoot);
          appliedHudStaticLocale = hasLocaleMessages(locale, 'hud') ? locale : 'en';
        }
        hudSession = createHudSession({
          get,
          applyStaticLocale,
          bindLocaleButton,
          copyTextToClipboard,
          formatViewportString,
          canvas,
          arrival,
          hud: hudRoot,
          arrivalControls,
          motionButton,
          visitorName,
          visitorNameError,
          entryButton,
          entryStatus,
          arrivalAudioCheck,
          coarsePointer,
          announcer,
          motion,
          cocoAudio,
          AUDIO_STORAGE_KEYS,
          MIC_RECOVERY_GUIDES,
          getLocalStorage,
          readStorage,
          writeStorage,
          formatRoomName,
          syncRoomUrl,
          findNextOpenOverflowRoom,
          renderRoomOccupancy,
          fetchRoomOccupancy,
          startOccupancyPolling,
          stopOccupancyPolling,
          setEntryStatus,
          updateInvitePreview,
          renderMicLevel,
          renderMicTestUI,
          renderSpeakerStatus,
          renderArrivalJoinMuteUI,
          applyOutputDevice,
          populateAudioDeviceSelect,
          refreshAudioDevices,
          applyMicModeSelection,
          applyMicDeviceSelection,
          runSpeakerTest,
          clearSpeakerTest,
          initVoiceForConnection,
          requestMicToggle,
          getWorld: () => world,
          isWorldLoaded: () => worldLoaded,
          getVoice: () => voice,
          clearVoice: () => {
            voice?.close();
            voice = undefined;
            voiceInitPromise = null;
            pendingMicToggle = false;
            voiceBlocked = false;
          },
          getVoiceInitPromise: () => voiceInitPromise,
          getVoiceVolume: () => voiceVolume,
          setVoiceVolume: (value) => {
            voiceVolume = value;
          },
          getVoiceMuted: () => voiceMuted,
          setVoiceMuted: (value) => {
            voiceMuted = value;
          },
          getVoiceBlocked: () => voiceBlocked,
          getSavedMicDeviceId: () => savedMicDeviceId,
          setSavedMicDeviceId: (value) => {
            savedMicDeviceId = value;
          },
          getSavedMicMode: () => savedMicMode,
          getSavedJoinMuted: () => savedJoinMuted,
          getSavedCameraDeviceId: () => savedCameraDeviceId,
          setSavedCameraDeviceId: (value) => {
            savedCameraDeviceId = typeof value === 'string' ? value : '';
            writeStorage(AUDIO_STORAGE_KEYS.cameraDeviceId, savedCameraDeviceId);
            if (arrivalCameraDeviceSelect) arrivalCameraDeviceSelect.value = savedCameraDeviceId;
          },
          getSavedWebcamLowBandwidth: () => savedWebcamLowBandwidth,
          setSavedWebcamLowBandwidth: (value) => {
            savedWebcamLowBandwidth = Boolean(value);
            writeStorage(AUDIO_STORAGE_KEYS.webcamLowBandwidth, String(savedWebcamLowBandwidth));
          },
          getSavedWebcamBlur: () => savedWebcamBlur,
          setSavedWebcamBlur: (value) => {
            savedWebcamBlur = normalizeWebcamBlurMode(value);
            writeStorage(AUDIO_STORAGE_KEYS.webcamBlur, savedWebcamBlur);
            renderArrivalCameraBlurUI();
          },
          getArrivalJoinCameraOff: () => arrivalJoinCameraOff,
          resetArrivalJoinCameraOff: () => {
            arrivalJoinCameraOff = true;
            renderArrivalJoinCameraUI();
          },
          refreshCameraDevices,
          stopArrivalCameraPreview,
          getSavedAudioProcessing: () => savedAudioProcessing,
          setSavedAudioProcessing: (value) => {
            savedAudioProcessing = value;
          },
          setMicTestState: (value) => {
            micTestState = value;
          },
          setMicTestMessage: (value) => {
            micTestMessage = value;
          },
          getMicTestMessageKey: () => micTestMessageKey,
          setMicTestMessageKey: (value) => {
            micTestMessageKey = value;
          },
          getSpeakerStatusKey: () => speakerStatusKey,
          setSpeakerStatusKey: (value) => {
            speakerStatusKey = value;
          },
          getLookSensitivity: () => lookSensitivity,
          setLookSensitivity: (value) => {
            lookSensitivity = value;
          },
          getInvertY: () => invertY,
          setInvertY: (value) => {
            invertY = value;
          },
          getGraphicsSettings: () => graphicsSettings,
          setGraphicsSettings: (value) => {
            graphicsSettings = value;
          },
          getActiveRoomId: () => activeRoomId,
          setActiveRoomId: (value) => {
            activeRoomId = value;
          },
          getRequestedRoomOnJoin: () => requestedRoomOnJoin,
          setRequestedRoomOnJoin: (value) => {
            requestedRoomOnJoin = value;
          },
          getRoomSummary: () => roomSummary,
          setRoomSummary: (value) => {
            roomSummary = value;
          },
          getRoomFetchFailed: () => roomFetchFailed,
          setRoomFetchFailed: (value) => {
            roomFetchFailed = value;
          },
          getPendingInvite: () => pendingInvite,
          clearPendingInvite: () => {
            pendingInvite = null;
          },
          ROOM_POLL_RETRY_MS,
        });
      }
      applyLocale();
      return hudSession;
    });
  },
  {
    rethrow: true,
    onError(error) {
      console.error('Could not load HUD session:', error);
    },
  },
);

const hudPrewarmer = createHudPrewarmer(() => worldLoaded, ensureHudSession);
hudPrewarmer.bind(visitorName, entryButton);

const ensureArrivalKnock = createSingleFlightLoader(() =>
  import('./arrival-knock.js').then(({ createArrivalKnockController }) => {
    const resumeJoin = (token = '') => {
      pendingAdmissionToken = token;
      entryButton.disabled = false;
      get('join-form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    };
    arrivalKnockController = createArrivalKnockController({
      entryButton,
      entryStatus,
      knockCancelButton,
      visitorNameInput: visitorName,
      roomPasscodeField,
      roomPasscodeInput,
      roomPasscodeError,
      announcer,
      formatRoomName,
      setEntryStatus,
      isWorldLoaded: () => worldLoaded,
      fetchRoomOccupancy: () => void fetchRoomOccupancy(),
      onAdmitted: (token) => resumeJoin(token),
      onRoomUnlocked: () => {
        activeRoomLocked = false;
        resumeJoin('');
      },
    });
    return arrivalKnockController;
  }),
);

knockCancelButton?.addEventListener('click', () => {
  arrivalKnockController?.cancel({ sendCancel: true, showCancelledStatus: true });
});

get('join-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (joining || hudSession?.hasActiveSocket?.() || entryButton.disabled) return;
  if (arrivalKnockController?.isPending()) return;
  const name = visitorName.value.trim();
  if (!name) {
    setFieldErrorState({
      input: visitorName,
      errorEl: visitorNameError,
      message: t('arrival.nameRequired'),
      announcer,
    });
    visitorName.focus();
    return;
  }
  setFieldErrorState({ input: visitorName, errorEl: visitorNameError, message: null, announcer });
  if (roomSlugInput?.value.trim()) {
    if (!applyCustomRoomSlug()) {
      if (roomSwitcher) roomSwitcher.open = true;
      roomSlugInput.focus();
      return;
    }
  }
  if (voice?.testing) {
    voice.stopTest();
  }
  stopArrivalCameraPreview({ clearError: true });
  if (micTestMessage || micTestMessageKey) {
    clearMicTestMessage();
    hudSession?.renderMicStatus?.();
  }
  cocoAudio.unlock();
  const passcode = roomPasscodeInput?.value.trim() ?? '';
  const admissionToken = pendingAdmissionToken;
  pendingAdmissionToken = '';
  if (activeRoomLocked && !admissionToken) {
    const note = roomKnockNoteInput?.value?.trim() ?? '';
    const ctrl = await ensureArrivalKnock();
    ctrl?.start({ roomId: activeRoomId, name, passcode, note });
    return;
  }
  joining = true;
  entryButton.disabled = true;
  entryStatus.classList.remove('is-error');
  setEntryStatus(
    admissionToken ? 'knock.admittedStatus' : 'status.openingGate',
    admissionToken ? { room: formatRoomName(activeRoomId) } : null,
  );
  hudPrewarmer.onSubmit();
  let earlyJoin = null;
  try {
    earlyJoin = startEarlyRoomJoin({
      roomId: activeRoomId,
      name,
      invite: pendingInvite,
      passcode,
      admissionToken,
    });
    if (!hasLocaleData(getLocale())) {
      void loadLocaleData(getLocale()).catch(() => {});
    }
    if (getLocale() === 'ko' && !hasDistrictKoData()) {
      void loadDistrictKo().catch(() => {});
    }
    if (!voice && !voiceInitPromise) {
      void loadVoiceModule().catch(() => {});
    }
    if (!audioDeviceMonitor) {
      void ensureAudioDeviceMonitor();
    }
    const session = await ensureHudSession();
    session.join(name, { earlyJoin });
  } catch {
    earlyJoin?.dispose();
    entryStatus.classList.add('is-error');
    setEntryStatus('status.networkError');
    entryButton.disabled = !worldLoaded;
  } finally {
    joining = false;
  }
});

visitorName.addEventListener('input', () => {
  if ((visitorNameError && !visitorNameError.hidden) || visitorName.hasAttribute('aria-invalid')) {
    setFieldErrorState({ input: visitorName, errorEl: visitorNameError, message: null, announcer });
  }
});

arrivalMicModeSelect?.addEventListener('change', () => {
  applyMicModeSelection(arrivalMicModeSelect.value);
});
arrivalMicDeviceSelect?.addEventListener('change', () => {
  applyMicDeviceSelection(arrivalMicDeviceSelect.value);
});
arrivalMicTestToggle?.addEventListener('click', async () => {
  const controller = voice ?? (await ensurePrejoinVoice());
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
arrivalCameraTestToggle?.addEventListener('click', toggleArrivalCameraPreview);
arrivalCameraDeviceSelect?.addEventListener('change', () => {
  savedCameraDeviceId = arrivalCameraDeviceSelect.value || '';
  writeStorage(AUDIO_STORAGE_KEYS.cameraDeviceId, savedCameraDeviceId);
  if (arrivalCameraPreviewState === 'on') {
    void startArrivalCameraPreview(savedCameraDeviceId);
  }
});
renderArrivalCameraBlurUI();
arrivalCameraBlurGroup?.addEventListener('click', (event) => {
  const btn = event.target?.closest?.('[data-blur-mode]');
  const nextMode = btn?.dataset?.blurMode;
  if (!nextMode) return;
  savedWebcamBlur = normalizeWebcamBlurMode(nextMode);
  writeStorage(AUDIO_STORAGE_KEYS.webcamBlur, savedWebcamBlur);
  arrivalCameraErrorKey = null;
  renderArrivalCameraBlurUI();
  if (arrivalCameraPreviewState === 'on') {
    void applyBlurToArrivalCameraPreview(arrivalCameraPreviewGen);
  }
});
arrivalAudioCheck?.addEventListener('toggle', () => {
  if (arrivalAudioCheck.open) {
    arrivalMicLevelRenderer.flush();
    void refreshCameraDevices();
    void ensurePrejoinVoice().then((controller) => {
      if (controller) void refreshAudioDevices();
    });
  } else {
    if (voice?.testing) {
      voice.stopTest();
    }
    stopArrivalCameraPreview({ clearError: false });
    renderMicLevel(0, { force: true });
  }
});

navigator.mediaDevices?.addEventListener?.('devicechange', () => {
  void ensureAudioDeviceMonitor().then((monitor) => monitor?.scheduleChange());
});
motionButton.addEventListener('click', () => {
  motion.toggle();
});

roomSwitcher?.addEventListener('toggle', () => {
  if (!roomSwitcher.open) return;
  void ensureRoomChipReconciler().then((reconciler) => {
    if (reconciler) renderRoomOccupancy();
  });
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    stopOccupancyPolling();
  } else if (shouldPollRoomOccupancy()) {
    startOccupancyPolling({ immediate: true });
  }
});

// The server rejects any single move beyond its accumulated credit (MAX_CREDIT 1.15 units,
// refilled at RUN_SPEED + 0.3 per second). Allowing up to 0.21 s per frame keeps movement
// within that budget while still advancing at full speed when frames are slow.
const MAX_FRAME_STEP_SECONDS = 0.21;
let previous;
function tick(time) {
  rafId = null;
  if (renderPaused) return;
  const dt = Math.min((time - (previous ?? time)) / 1_000, MAX_FRAME_STEP_SECONDS);
  previous = time;
  if (hudSession) {
    hudSession.tickFrame(dt, time);
  } else {
    executeTickStep({
      dt,
      time,
      motion,
      self: null,
      riding: null,
      modalOpen: false,
      world,
      districtMap: null,
      cocoAudio,
      voice,
      others: null,
    });
  }
  rafId = requestAnimationFrame(tick);
}

function startRenderLoop() {
  if (!renderActive || renderPaused || rafId !== null) return;
  previous = undefined;
  rafId = requestAnimationFrame(tick);
}

function pauseRenderLoop() {
  renderPaused = true;
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  hudSession?.onRenderPaused?.();
  webglNoticeController.showPaused();
}

function resumeRenderLoop() {
  renderPaused = false;
  webglNoticeController.hide();
  announcer.announcePolite(t('status.webglResumed'));
  hudSession?.onRenderResumed?.();
  startRenderLoop();
}

function formatMegabytes(bytes) {
  return (bytes / (1024 * 1024)).toFixed(1);
}

let diagnosticsModulePromise = null;
function loadDiagnosticsModule() {
  if (!diagnosticsModulePromise) {
    diagnosticsModulePromise = import('./diagnostics-report.js').catch(() => {
      diagnosticsModulePromise = null;
      return null;
    });
  }
  return diagnosticsModulePromise;
}

function buildStartupDiagnosticsSnapshot() {
  const rendererInfo = world?.getRendererInfo?.() ?? probeCanvasWebglInfo(document);
  return {
    roomId: activeRoomId || DEFAULT_ROOM_ID,
    connectionState: 'startup',
    voiceStatus: 'off',
    micPermission: voice?.permissionState ?? 'unknown',
    graphicsTier: graphicsSettings?.preset ?? 'unknown',
    bloom: Boolean(graphicsSettings?.bloom),
    webgl2: rendererInfo.webgl2,
    renderer: rendererInfo.renderer,
    viewport: formatViewportString(window),
    locale: getLocale(),
    startupError: lastStartupErrorCategory ?? 'webgl',
  };
}

function hideEntryRecoveryButtons() {
  retryLoadButton.hidden = true;
  if (entryCopyDiagnosticsButton) entryCopyDiagnosticsButton.hidden = true;
  if (entrySupportLink) entrySupportLink.hidden = true;
  if (entryWebglGuide) entryWebglGuide.hidden = true;
}

function updateLoadProgress(progress) {
  entryStatus.classList.remove('is-error');
  hideEntryRecoveryButtons();
  if (entryDiagStatus) entryDiagStatus.hidden = true;
  entryDiagStatusKey = null;
  const showProgress = (pct, statusKey, metaText = `${pct}%`) => {
    setEntryStatus(statusKey);
    entryProgressMeta.textContent = metaText;
    entryProgressMeta.hidden = false;
    entryProgress.hidden = false;
    entryProgress.setAttribute('aria-valuenow', String(pct));
    entryProgressBar.style.width = `${pct}%`;
  };
  if (progress.stage === 'download') {
    const ratio = Math.max(0, Math.min(1, progress.ratio ?? 0));
    const pct = Math.round(ratio * 90);
    showProgress(
      pct,
      'status.downloading',
      `${pct}% · ${formatMegabytes(progress.loaded ?? 0)} / ${formatMegabytes(progress.total ?? GLB_BYTES)} MB`,
    );
  } else if (progress.stage === 'optimize') {
    const ratio = Number.isFinite(progress.ratio)
      ? Math.max(0.92, Math.min(0.96, progress.ratio))
      : 0.92;
    showProgress(Math.round(ratio * 100), 'status.optimizing');
  } else if (progress.stage === 'compile') {
    showProgress(97, 'status.compiling');
  } else if (progress.stage === 'ready') {
    entryProgress.setAttribute('aria-valuenow', '100');
    entryProgressBar.style.width = '100%';
    entryProgress.hidden = true;
    entryProgressMeta.hidden = true;
    setEntryStatus('status.ready');
  }
}

function preloadInviteNav() {
  if (!hasCoordInvite(pendingInvite)) return;
  void loadDistrictNav().then(
    () => {
      districtNavLoaded = true;
      void world?.syncAlebrijes?.();
      updateInvitePreview();
    },
    () => {},
  );
}

async function openDistrict() {
  if (loadingDistrict || worldLoaded) return;
  loadingDistrict = true;
  applyLocale();
  let pendingCity;
  let phase = 'webgl';
  retryLoadAction = 'retry';
  lastStartupErrorCategory = null;
  entryDiagStatusKey = null;
  retryLoadButton.dataset.i18n = 'arrival.retryLoad';
  retryLoadButton.textContent = t('arrival.retryLoad');
  hideEntryRecoveryButtons();
  if (entryDiagStatus) {
    entryDiagStatus.textContent = '';
    entryDiagStatus.hidden = true;
  }
  entryButton.disabled = true;
  entryStatus.classList.remove('is-error');
  try {
    pendingCity = preloadCity();
    const districtPromise = loadDistrictArrival();
    preloadInviteNav();
    const activeLocale = getLocale();
    const localeMessagesPromise =
      activeLocale === 'ko' ? loadLocaleMessages('ko', 'startup') : null;
    const koLocaleDataPromise = activeLocale === 'ko' ? loadLocaleData('ko') : null;
    districtPromise.catch(() => {});
    localeMessagesPromise?.catch(() => {});
    koLocaleDataPromise
      ?.then(() => {
        if (getLocale() === 'ko') applyLocale();
      })
      .catch(() => {});
    if (!world) {
      world = createWorld(canvas, names, graphicsSettings);
      world.setLookConfig({ sensitivity: lookSensitivity, invertY });
      world.setCameraPreferences?.({
        cameraMode: savedCameraSettings.cameraMode,
        zoomDistance: savedCameraSettings.zoomDistance,
      });
      world.setContextHandlers({
        onContextLost: pauseRenderLoop,
        onContextRestored: resumeRenderLoop,
      });
      world.onStationChime((tr, st) => {
        hudSession?.onStationChime?.(tr, st);
      });
    }
    phase = 'load';
    const districtReady = Promise.all(
      localeMessagesPromise ? [districtPromise, localeMessagesPromise] : [districtPromise],
    ).then(async () => {
      districtLoaded = true;
      refreshDistrictLocale();
      await world.initDistrict();
    });
    districtReady.catch(() => {});
    await world.load(pendingCity, updateLoadProgress);
    await districtReady;
    worldLoaded = true;
    renderActive = true;
    startRenderLoop();
    entryButton.disabled = false;
    hudPrewarmer.scheduleIdle();
  } catch (error) {
    pendingCity?.dispose();
    console.error('Could not load the city:', error);
    const diag = await loadDiagnosticsModule();
    const classified = diag?.classifyStartupError?.(error, phase) ?? {
      retryable: true,
      action: phase === 'webgl' ? 'reload' : 'retry',
      statusKey: phase === 'webgl' ? 'status.webglError' : 'status.networkError',
      guideKey: phase === 'webgl' ? 'status.webglGuide' : null,
      showDiagnostics: true,
      errorCategory: phase === 'webgl' ? 'webgl' : 'network',
    };
    retryLoadAction = classified.action ?? 'retry';
    lastStartupErrorCategory = classified.errorCategory ?? null;
    entryProgress.hidden = true;
    entryProgressMeta.hidden = true;
    entryStatus.classList.add('is-error');
    setEntryStatus(classified.statusKey);
    syncRetryLoadLabel();
    retryLoadButton.hidden = !classified.retryable;
    if (entryWebglGuide) {
      if (classified.guideKey) {
        entryWebglGuide.textContent = t(classified.guideKey);
        entryWebglGuide.hidden = false;
      } else {
        entryWebglGuide.hidden = true;
      }
    }
    if (entryCopyDiagnosticsButton) {
      entryCopyDiagnosticsButton.hidden = !classified.showDiagnostics;
    }
    if (entrySupportLink) {
      const supportHref =
        classified.showDiagnostics && diag?.buildSupportIssueUrl
          ? diag.buildSupportIssueUrl(buildStartupDiagnosticsSnapshot())
          : null;
      if (supportHref) {
        entrySupportLink.href = supportHref;
        entrySupportLink.hidden = false;
      } else {
        entrySupportLink.removeAttribute('href');
        entrySupportLink.hidden = true;
      }
    }
  } finally {
    loadingDistrict = false;
  }
}

function applyCustomRoomSlug() {
  const normalized = normalizeRoomId(roomSlugInput.value);
  if (!normalized) {
    setFieldErrorState({
      input: roomSlugInput,
      errorEl: roomSlugError,
      message: t('room.customInvalid'),
      announcer,
    });
    return false;
  }
  roomSlugInput.value = normalized;
  selectRoom(normalized);
  return true;
}

roomSlugApply.addEventListener('click', applyCustomRoomSlug);
roomSlugInput.addEventListener('input', () => {
  if (!roomSlugError.hidden || roomSlugInput.hasAttribute('aria-invalid')) {
    setFieldErrorState({
      input: roomSlugInput,
      errorEl: roomSlugError,
      message: null,
      announcer,
    });
  }
});
roomSlugInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    applyCustomRoomSlug();
  }
});

retryLoadButton.addEventListener('click', () => {
  if (retryLoadAction === 'reload') {
    window.location.reload();
    return;
  }
  void openDistrict();
});

entryCopyDiagnosticsButton?.addEventListener('click', async () => {
  const diag = await loadDiagnosticsModule();
  const snapshot = buildStartupDiagnosticsSnapshot();
  const text =
    diag?.formatDiagnosticsSnapshot?.(snapshot) ??
    `Coco Land of the Dead - Diagnostics (non-PII)\nRoom: ${snapshot.roomId}\nConnection: ${snapshot.connectionState}\nStartup error: ${snapshot.startupError}`;
  const copied = await copyTextToClipboard(text, { doc: document, nav: navigator });
  entryDiagStatusKey = copied ? 'arrival.diagnosticsCopied' : 'arrival.diagnosticsCopyFailed';
  const statusText = t(entryDiagStatusKey);
  if (entryDiagStatus) {
    entryDiagStatus.textContent = statusText;
    entryDiagStatus.hidden = false;
  }
  announcer.announcePolite(statusText);
});

registerDistrictKoUrl(districtKoUrl);
startOccupancyPolling();
void openDistrict();
