import './style.css';
import districtKoUrl from 'virtual:district-ko-url';
import { parseInviteSearch } from '../shared/invite-parse.js';
import { MAX_FRAME_STEP_SECONDS } from '../shared/movement-constants.js';
import {
  loadDistrictArrival,
  loadDistrictNav,
  loadDistrictNpcs,
  regionAt,
  spots,
} from '../shared/navigation.js';
import {
  DEFAULT_ROOM_ID,
  isAutoOverflowRoom,
  isOverflowRoomId,
  normalizeRoomId,
  parseRoomSearch,
} from '../shared/rooms.js';
import { normalizeWebcamBlurMode } from '../shared/webcam-background.js';
import { createAnnouncer } from './announcer.js';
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
const arrivalMicTestToggle = get('arrival-mic-test-toggle');
const arrivalJoinMutedSwitch = get('arrival-join-muted');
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
  webcamHideIncomingVideo: 'coco.webcamHideIncomingVideo',
  webcamBlur: 'coco.webcamBlur',
  micMode: 'coco.micMode',
  pttKey: 'coco.pttKey',
  joinMuted: 'coco.joinMuted',
  chatAlerts: 'coco.chatAlerts',
  chatChannelMutes: 'coco.chatChannelMutes',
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
  return raw === 'ptt' || raw === 'ptm' ? raw : 'toggle';
}

function parseSavedFlag(raw) {
  return raw !== 'false';
}

function hasAudioOutputSelection() {
  const AudioCtor = typeof window !== 'undefined' ? window.AudioContext : globalThis.AudioContext;
  return typeof AudioCtor === 'function' && typeof AudioCtor.prototype?.setSinkId === 'function';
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
      const supported = hasAudioOutputSelection();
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
      return engine ? engine.supportsOutputDevice : hasAudioOutputSelection();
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
function normalizeSavedWebcamBlur(value) {
  return normalizeWebcamBlurMode(value);
}

let savedCameraDeviceId = readStorage(AUDIO_STORAGE_KEYS.cameraDeviceId) || '';
let savedWebcamLowBandwidth = readStorage(AUDIO_STORAGE_KEYS.webcamLowBandwidth) === 'true';
let savedWebcamHideIncomingVideo =
  readStorage(AUDIO_STORAGE_KEYS.webcamHideIncomingVideo) === 'true';
let savedWebcamBlur = normalizeSavedWebcamBlur(readStorage(AUDIO_STORAGE_KEYS.webcamBlur));
let arrivalJoinCameraOff = true;
let arrivalMediaCheck = null;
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
let lockedRoomOverrideId = null;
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

coarsePointer.addEventListener?.('change', () => {
  arrivalMediaCheck?.syncMicModeOptionLabel?.();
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
  renderArrivalJoinMuteUI();
  arrivalMediaCheck?.applyLocale?.();
  updateLocaleButtons();
  entryStatus.textContent = t(entryStatusKey, entryStatusVars);
  arrivalKnockController?.refreshLocale?.();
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
  lockedRoomOverrideId = null;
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
  const hasLockedOverride = Boolean(lockedRoomOverrideId && lockedRoomOverrideId === activeRoomId);
  if (!roomSummary) {
    activeRoomLocked = hasLockedOverride && !invalidRoomUrlNotice;
    if (roomKnockNoteField) roomKnockNoteField.hidden = !activeRoomLocked;
    roomOccupancyCount.textContent = roomFetchFailed ? t('room.unavailable') : t('room.checking');
    roomStatusDot.dataset.state = roomFetchFailed ? 'offline' : 'checking';
    if (activeRoomLocked) roomStatusDot.dataset.state = 'locked';
    syncRoomOverflowNotice(
      invalidRoomUrlNotice
        ? t('room.invalidUrlNotice')
        : activeRoomLocked
          ? t('room.lockedNotice', { room: formatRoomName(activeRoomId) })
          : '',
      true,
      announce,
    );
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
  const roomLocked = Boolean(current.locked) || hasLockedOverride;
  activeRoomLocked = roomLocked && !invalidRoomUrlNotice && !isFull;
  syncArrivalPasscodeField(roomPasscodeField, current.hasPasscode);
  if (roomKnockNoteField) roomKnockNoteField.hidden = !activeRoomLocked;
  roomOccupancyCount.textContent = t('room.occupancyOnline', {
    players: current.players,
    capacity: current.capacity,
  });
  roomStatusDot.dataset.state = activeRoomLocked ? 'locked' : dotState;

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
  } else if (hasLockedOverride) {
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

function toggleJoinMuted() {
  savedJoinMuted = !savedJoinMuted;
  writeStorage(AUDIO_STORAGE_KEYS.joinMuted, String(savedJoinMuted));
  renderArrivalJoinMuteUI();
}

const ensureArrivalMediaCheck = createSingleFlightLoader(
  () =>
    import('./arrival-media-check.js').then(({ createArrivalMediaCheckController }) => {
      arrivalMediaCheck = createArrivalMediaCheckController({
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
        getVoice: () => voice,
        getHudSession: () => hudSession,
        ensurePrejoinVoice,
        toggleJoinMuted,
        getSavedMicDeviceId: () => savedMicDeviceId,
        setSavedMicDeviceId: (value) => {
          savedMicDeviceId = value;
        },
        getSavedSpeakerDeviceId: () => savedSpeakerDeviceId,
        setSavedSpeakerDeviceId: (value) => {
          savedSpeakerDeviceId = value;
        },
        getSavedMicMode: () => savedMicMode,
        setSavedMicMode: (value) => {
          savedMicMode = value;
        },
        getSavedCameraDeviceId: () => savedCameraDeviceId,
        setSavedCameraDeviceId: (value) => {
          savedCameraDeviceId = value;
        },
        getSavedWebcamLowBandwidth: () => savedWebcamLowBandwidth,
        getSavedWebcamBlur: () => savedWebcamBlur,
        setSavedWebcamBlur: (value) => {
          savedWebcamBlur = value;
        },
        getArrivalJoinCameraOff: () => arrivalJoinCameraOff,
        setArrivalJoinCameraOff: (value) => {
          arrivalJoinCameraOff = value;
        },
        getMicTestState: () => micTestState,
        getMicTestMessage: () => micTestMessage,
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
      });
      return arrivalMediaCheck;
    }),
  {
    fallback: null,
    onError(error) {
      console.error('Could not load arrival media check:', error);
    },
  },
);

function renderMicLevel(level, options) {
  if (arrivalMediaCheck) {
    arrivalMediaCheck.renderMicLevel(level, options);
  } else {
    hudSession?.renderMicLevel?.(level, options);
  }
}

function clearMicTestMessage() {
  micTestMessage = '';
  micTestMessageKey = null;
  renderMicTestUI({ announce: false });
}

function renderMicTestUI(options) {
  arrivalMediaCheck?.renderMicTestUI(options);
}

function renderSpeakerStatus(options) {
  arrivalMediaCheck?.renderSpeakerStatus(options);
}

function applyOutputDevice(deviceId, options) {
  if (arrivalMediaCheck) return arrivalMediaCheck.applyOutputDevice(deviceId, options);
  return ensureArrivalMediaCheck().then(
    (ctrl) =>
      ctrl?.applyOutputDevice(deviceId, options) ?? {
        fellBack: false,
        deviceId: savedSpeakerDeviceId,
      },
  );
}

function populateAudioDeviceSelect(selectEl, devices, defaultLabel, activeId) {
  arrivalMediaCheck?.populateAudioDeviceSelect(selectEl, devices, defaultLabel, activeId);
}

function refreshAudioDevices(options) {
  if (arrivalMediaCheck) return arrivalMediaCheck.refreshAudioDevices(options);
  return ensureArrivalMediaCheck().then((ctrl) => ctrl?.refreshAudioDevices(options));
}

function applyMicModeSelection(value) {
  arrivalMediaCheck?.applyMicModeSelection(value);
}

function applyMicDeviceSelection(deviceId) {
  return arrivalMediaCheck?.applyMicDeviceSelection(deviceId) ?? Promise.resolve();
}

function clearMicDeviceSelection() {
  arrivalMediaCheck?.clearMicDeviceSelection();
}

function runSpeakerTest() {
  return arrivalMediaCheck
    ? arrivalMediaCheck.runSpeakerTest()
    : ensureArrivalMediaCheck().then((ctrl) => ctrl?.runSpeakerTest());
}

function clearSpeakerTest() {
  arrivalMediaCheck?.clearSpeakerTest();
}

function refreshCameraDevices() {
  return arrivalMediaCheck
    ? arrivalMediaCheck.refreshCameraDevices()
    : ensureArrivalMediaCheck().then((ctrl) => ctrl?.refreshCameraDevices() ?? []);
}

function stopArrivalCameraPreview(options) {
  arrivalMediaCheck?.stopArrivalCameraPreview(options);
}

cocoAudio.setMusicVolume(parseSavedVolume(readStorage(AUDIO_STORAGE_KEYS.musicVolume)));
cocoAudio.setSfxVolume(parseSavedVolume(readStorage(AUDIO_STORAGE_KEYS.sfxVolume)));
if (savedSpeakerDeviceId) {
  void cocoAudio.setOutputDevice(savedSpeakerDeviceId);
}
renderArrivalJoinMuteUI();

function updateMotionButton() {
  const paused = motion.paused;
  const label = t('hud.motionPause');
  if (motionButton) {
    motionButton.setAttribute('aria-pressed', String(paused));
    motionButton.dataset.state = paused ? 'paused' : 'running';
    motionButton.removeAttribute('aria-label');
    motionButton.title = label;
  }
  if (motionLabel) motionLabel.textContent = label;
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
      ensureArrivalMediaCheck(),
      loadDistrictNav(),
      loadDistrictNpcs(),
      loadLocaleMessages(activeLocale === 'ko' ? 'ko' : 'en', 'hud'),
    ]).then(([{ createHudSession }, { mountHudShell }]) => {
      districtNavLoaded = true;
      void world?.syncExpansionOverlays?.();
      void world?.syncGothicCastle?.();
      void world?.syncWizardingVillage?.();
      void world?.syncAlebrijes?.();
      void world?.syncNpcs?.();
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
          onRoomLockedLanding: handleArrivalRoomLocked,
          onRoomJoined: () => {
            lockedRoomOverrideId = null;
          },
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
            arrivalMediaCheck?.setArrivalCameraDeviceValue(savedCameraDeviceId);
          },
          getSavedWebcamLowBandwidth: () => savedWebcamLowBandwidth,
          setSavedWebcamLowBandwidth: (value) => {
            savedWebcamLowBandwidth = Boolean(value);
            writeStorage(AUDIO_STORAGE_KEYS.webcamLowBandwidth, String(savedWebcamLowBandwidth));
          },
          getSavedWebcamHideIncomingVideo: () => savedWebcamHideIncomingVideo,
          setSavedWebcamHideIncomingVideo: (value) => {
            savedWebcamHideIncomingVideo = Boolean(value);
            writeStorage(
              AUDIO_STORAGE_KEYS.webcamHideIncomingVideo,
              String(savedWebcamHideIncomingVideo),
            );
          },
          getSavedWebcamBlur: () => savedWebcamBlur,
          setSavedWebcamBlur: (value) => {
            savedWebcamBlur = normalizeSavedWebcamBlur(value);
            writeStorage(AUDIO_STORAGE_KEYS.webcamBlur, savedWebcamBlur);
            arrivalMediaCheck?.renderArrivalCameraBlurUI();
          },
          getArrivalJoinCameraOff: () => arrivalJoinCameraOff,
          resetArrivalJoinCameraOff: () => {
            arrivalJoinCameraOff = true;
            arrivalMediaCheck?.renderArrivalJoinCameraUI();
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
      entryProgressMeta,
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
        lockedRoomOverrideId = null;
        activeRoomLocked = false;
        renderRoomOccupancy({ announce: false });
        resumeJoin('');
      },
    });
    return arrivalKnockController;
  }),
);

function handleArrivalRoomLocked() {
  lockedRoomOverrideId = activeRoomId;
  activeRoomLocked = true;
  renderRoomOccupancy({ announce: false });
  updateInvitePreview();
  const name = visitorName.value.trim();
  if (!name) return;
  const passcode = roomPasscodeInput?.value.trim() ?? '';
  const note = roomKnockNoteInput?.value?.trim() ?? '';
  const targetRoomId = activeRoomId;
  void ensureArrivalKnock().then((ctrl) => {
    if (!ctrl || activeRoomId !== targetRoomId || !activeRoomLocked) return;
    ctrl.start({ roomId: targetRoomId, name, passcode, note });
  });
}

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
  let savedHomeSpotId = null;
  if (!pendingInvite) {
    try {
      const rawHomeSpotId = window.localStorage?.getItem('coco.homeSpotId')?.trim() ?? '';
      if (rawHomeSpotId && spots.some((spot) => spot?.id === rawHomeSpotId)) {
        savedHomeSpotId = rawHomeSpotId;
      }
    } catch {
      savedHomeSpotId = null;
    }
  }
  try {
    earlyJoin = startEarlyRoomJoin({
      roomId: activeRoomId,
      name,
      invite: pendingInvite,
      homeSpotId: savedHomeSpotId,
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
    void ensureArrivalMediaCheck().then((ctrl) => {
      if (ctrl && !ctrl.hasAudioDeviceMonitor()) {
        void ctrl.ensureAudioDeviceMonitor();
      }
    });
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

arrivalAudioCheck?.addEventListener('toggle', () => {
  if (arrivalAudioCheck.open) {
    void ensureArrivalMediaCheck().then((ctrl) => {
      if (!ctrl || !arrivalAudioCheck.open) return;
      ctrl.onDrawerOpened();
    });
    void ensurePrejoinVoice().then((controller) => {
      if (controller) void refreshAudioDevices();
    });
  } else {
    if (voice?.testing) {
      voice.stopTest();
    }
    arrivalMediaCheck?.onDrawerClosed();
  }
});

navigator.mediaDevices?.addEventListener?.('devicechange', () => {
  arrivalMediaCheck?.scheduleDeviceChange();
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

// The server rejects any single move beyond its accumulated credit (MAX_CREDIT, derived from
// MOVE_SEND_INTERVAL_MS + MAX_FRAME_STEP_SECONDS at RUN_SPEED + CREDIT_SPEED_MARGIN per second).
// Clamping slow frames to MAX_FRAME_STEP_SECONDS keeps a batched send plus a hitched frame
// within that budget while still advancing at full speed when frames are slow.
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
  void Promise.all([loadDistrictNav(), loadDistrictNpcs()]).then(
    () => {
      districtNavLoaded = true;
      void world?.syncExpansionOverlays?.();
      void world?.syncGothicCastle?.();
      void world?.syncWizardingVillage?.();
      void world?.syncAlebrijes?.();
      void world?.syncNpcs?.();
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
