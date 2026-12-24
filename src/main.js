import './style.css';
import districtKoUrl from 'virtual:district-ko-url';
import {
  buildInviteUrl,
  findNearestSpot,
  parseInviteSearch,
  stripInviteParams,
} from '../shared/invite.js';
import {
  benches,
  canStand,
  events,
  findStandableOffset,
  loadDistrict,
  moveFloor,
  RUN_SPEED,
  regionAt,
  resolveSlidingStep,
  spots,
  WALK_SPEED,
} from '../shared/navigation.js';
import {
  isValidPresenceStatus,
  normalizePresenceStatus,
  projectVisitorAvailability,
  resolveEffectivePresence,
} from '../shared/presence.js';
import {
  applyRoomParam,
  DEFAULT_ROOM_ID,
  isAutoOverflowRoom,
  isOverflowRoomId,
  normalizeRoomId,
  parseRoomSearch,
} from '../shared/rooms.js';
import { FULL_VOLUME_METRES, SILENT_METRES } from '../shared/voice.js';
import { createAnnouncer } from './announcer.js';
import { supportsAudioOutputSelection } from './audio-output.js';
import {
  clampLookSensitivity,
  clampPhotoFov,
  loadCameraSettings,
  PHOTO_FOV_DEFAULT,
  saveCameraSettings,
} from './camera-settings.js';
import { resolveChatBubbleTarget } from './chat-bubble.js';
import { createConnectionBannerController, isAriaDisabled } from './connection-banner.js';
import { reconcileChildren, wireFocusTrap } from './focus.js';
import { loadGraphicsSettings, saveGraphicsSettings } from './graphics.js';
import {
  applyVoiceStateUpdate,
  createHudOverlayManager,
  createMicLevelRenderer,
  createPhotoModeController,
  createSettingsTabsController,
  createShortcutDispatcher,
  createSoloBannerController,
  syncToggleButton,
} from './hud-controls.js';
import {
  getLocale,
  hasLocaleData,
  hasLocaleMessages,
  hasSpotLocale,
  loadAllLocaleData,
  loadDistrictKo,
  loadLocaleData,
  loadLocaleMessages,
  localizeBench,
  localizeCableCar,
  localizeEvent,
  localizeNpc,
  localizeRegion,
  localizeSpot,
  localizeStation,
  localizeTrolley,
  registerDistrictKoUrl,
  subscribe as subscribeLocale,
  t,
  toggleLocale,
} from './i18n-core.js';
import { rankCandidates, resolveSelectedAction } from './interactions.js';
import { districtOf, loadProgress, saveProgress } from './journal.js';
import { buildLangNodes, renderTextWithLang, segmentText } from './lang.js';
import { createLookController } from './look.js';
import { buildMapGeometry, renderBaseMapPaths } from './map-geometry.js';
import { buildPromptRenderKey } from './minimap.js';
import { createMotionController, executeTickStep } from './motion.js';
import {
  createAfkTracker,
  PRESENCE_ANNOUNCE_DEDUPE_KEY,
  syncPresenceBadge,
  syncPresenceSummary,
} from './presence.js';
import { createReconnectController } from './reconnect.js';
import {
  closeRoomSocketGracefully,
  deriveRoomOccupancySnapshot,
  openRoomWebSocket,
  setFieldErrorState,
  setRoomSlugErrorState,
} from './room-switcher.js';
import {
  applyRosterFilterState,
  applySinglePeerPresenceUpdate,
  applySinglePeerQuietUpdate,
  createRosterFilterState,
  resetRosterFilterState,
  syncRosterRowRange,
  syncRosterRowVoiceState,
} from './roster-perf.js';
import { createSearchFieldController } from './search-field.js';
import {
  canUseCharacterShortcuts as canUseCharacterShortcutsForContext,
  hasShortcutModifier,
} from './shortcuts.js';
import { createVoiceIcon, createVoiceIconGroup } from './voice-badge.js';
import {
  classifyRosterVoiceGroups,
  computePeerVoiceRange,
  countVisitorsInVoiceRange,
} from './voice-range.js';
import { createWorld, GLB_BYTES, preloadCity } from './world.js';

const get = (id) => document.getElementById(id);
const canvas = get('world');
const names = get('names');
const arrival = get('arrival');
const hud = get('hud');
const hudTitle = get('hud-title');
const entryStatus = get('entry-status');
const entryProgress = get('entry-progress');
const entryProgressBar = get('entry-progress-bar');
const entryProgressMeta = get('entry-progress-meta');
const retryLoadButton = get('retry-load');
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
const hudRoomSwitcher = get('hud-room-switcher');
const hudRoomSummary = get('hud-room-trigger');
const hudRoomLabel = get('hud-room-label');
const hudRoomPopoverTitle = get('hud-room-popover-title');
const visitorName = get('visitor-name');
const visitorNameError = get('visitor-name-error');
const roster = get('roster');
const rosterSearchInput = get('roster-search');
const rosterSearchClear = get('roster-search-clear');
const rosterEmpty = get('roster-empty');
const rosterSoloEmpty = get('roster-solo-empty');
const rosterSoloInvite = get('roster-solo-invite');
const rosterSoloMap = get('roster-solo-map');
const presenceCard = get('presence-menu') ?? roster.closest('details');
const presenceSummary = presenceCard?.querySelector('summary') ?? null;
const hudInviteButton = get('hud-invite-btn');
const soloWelcomeBanner = get('solo-welcome-banner');
const soloWelcomeInvite = get('solo-welcome-invite');
const soloWelcomeMap = get('solo-welcome-map');
const soloWelcomeDismiss = get('solo-welcome-dismiss');
const presence = get('presence-count');
const presenceLabel = get('presence-label');
const presenceDot = get('presence-dot');
const presenceStatusPill = get('presence-status-pill');
const presenceStatusSr = get('presence-status-sr');
const statusPicker = get('status-picker');
const statusPickerButtons = statusPicker
  ? Array.from(statusPicker.querySelectorAll('[data-status]'))
  : [];
const locationLabel = get('location');
const mapToggle = get('map-toggle');
let districtMapModal = null;
const mapMarker = get('map-marker');
const mapAim = get('map-aim');
const routeCard = get('route-card');
const lookHint = get('look-hint');
const routeName = get('route-name');
const inviteCopy = get('invite-copy');
const settingsRoomToggle = get('settings-room-toggle');
const settingsCameraButton = get('settings-camera-toggle');
const settingsCameraLabel = get('settings-camera-label');
const settingsPhotoButton = get('settings-photo-toggle');
const settingsPhotoLabel = get('settings-photo-label');
const photoBar = get('photo-bar');
const photoShutter = get('photo-shutter');
const photoTimerToggle = get('photo-timer-toggle');
const photoZoom = get('photo-zoom');
const photoZoomValue = get('photo-zoom-value');
const photoCopy = get('photo-copy');
const photoViewToggle = get('photo-view-toggle');
const photoViewLabel = get('photo-view-label');
const photoSelfieToggle = get('photo-selfie-toggle');
const photoExit = get('photo-exit');
const photoCountdown = get('photo-countdown');
const photoFlash = get('photo-flash');
const chatLog = get('chat-log');
const chatEmpty = get('chat-empty');
const chatJumpLatest = get('chat-jump-latest');
const chatTyping = get('chat-typing');
const chatTargetBar = get('chat-target');
const chatTargetLabel = get('chat-target-label');
const chatTargetClear = get('chat-target-clear');
const chatScopeBar = get('chat-scope');
const chatScopeRoomBtn = get('chat-scope-room');
const chatScopeNearbyBtn = get('chat-scope-nearby');
const chatForm = get('chat-form');
const chatInput = get('chat-input');
const chatMentionPopover = get('chat-mention-popover');
const chatEmojiToggle = get('chat-emoji-toggle');
const chatEmojiPopover = get('chat-emoji-popover');
const chatSubmit = chatForm.querySelector('button[type="submit"]');
const chatStatus = get('chat-status');
const chatBody = get('chat-body');
const chatToggle = get('chat-toggle');
const chatAlertToggle = get('chat-alert-toggle');
const chatUnread = get('chat-unread');
const emoteBar = get('emote-bar');
const raiseHandBtn = get('raise-hand-btn');
const raiseHandLabel = get('raise-hand-label');
const emoteSelfBadge = get('emote-self-badge');
const joystick = get('joystick');
const joystickThumb = get('joystick-thumb');
const touchControls = get('touch-controls');
const touchPttButton = get('touch-ptt');
const touchPttLabel = get('touch-ptt-label');
const touchModeToggle = get('touch-mode-toggle');
const navPad = get('nav-pad');
const navPadToggle = get('nav-pad-toggle');
const navPadClose = get('nav-pad-close');
const navRunToggle = get('nav-run-toggle');
const navPadButtons = Array.from(navPad.querySelectorAll('[data-nav-action]'));
const coarsePointer = matchMedia('(pointer: coarse)');
const micButton = get('mic-toggle');
const micLabel = get('mic-label');
const micStatus = get('mic-status');
const micRecovery = get('mic-recovery');
const micRecoveryTitle = get('mic-recovery-title');
const micRecoverySteps = get('mic-recovery-steps');
const micRetryButton = get('mic-retry');
const micDismissButton = get('mic-dismiss');
const audioButton = get('audio-toggle');
const audioLabel = get('audio-label');
const settingsAudioButton = get('settings-audio-toggle');
const settingsAudioLabel = get('settings-audio-label');
const voiceButton = get('voice-toggle');
const voiceLabel = get('voice-label');
const voiceRangeHint = get('voice-range-hint');
const settingsQuietButton = get('settings-quiet-toggle');
const settingsQuietLabel = get('settings-quiet-label');
const quietRosterHint = get('quiet-roster-hint');
const shortcutsButton = get('shortcuts-toggle');
const shortcutsLabel = get('shortcuts-label');
const walkHint = get('walk-hint');
const micHint = get('mic-hint');
const charShortcutHints = Array.from(
  document.querySelectorAll('.controls [data-char-shortcut-hint]'),
);
const micHintWrapper = micHint?.closest('[data-char-shortcut-hint]') ?? null;
const arrivalControls = get('arrival-controls');
const motionButton = get('motion-toggle');
const motionLabel = get('motion-label');
const audioSettings = get('audio-settings');
const audioSettingsSummary = audioSettings?.querySelector('summary') ?? null;
const settingsTabGeneral = get('settings-tab-general');
const settingsTabAudio = get('settings-tab-audio');
const settingsTabDisplay = get('settings-tab-display');
const settingsPanelGeneral = get('settings-panel-general');
const settingsPanelAudio = get('settings-panel-audio');
const settingsPanelDisplay = get('settings-panel-display');
const controlsHelpToggle = get('controls-help-toggle');
const micModeSelect = get('mic-mode');
const micDeviceSelect = get('mic-device');
const micTestToggle = get('mic-test-toggle');
const micTestLabel = get('mic-test-label');
const micLevelMeter = get('mic-level-meter');
const micLevelFill = get('mic-level-fill');
const micTestStatus = get('mic-test-status');
const voiceEchoCancellationInput = get('voice-echo-cancellation');
const voiceNoiseSuppressionInput = get('voice-noise-suppression');
const voiceAutoGainControlInput = get('voice-auto-gain-control');
const speakerDeviceSelect = get('speaker-device');
const speakerTestButton = get('speaker-test');
const speakerUnsupported = get('speaker-unsupported');
const speakerStatus = get('speaker-status');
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
const musicVolumeInput = get('music-volume');
const musicVolumeValue = get('music-volume-value');
const sfxVolumeInput = get('sfx-volume');
const sfxVolumeValue = get('sfx-volume-value');
const voiceVolumeInput = get('voice-volume');
const voiceVolumeValue = get('voice-volume-value');
const lookSensitivityInput = get('look-sensitivity');
const lookSensitivityValue = get('look-sensitivity-value');
const invertYInput = get('invert-y');
const graphicsPresetSelect = get('graphics-preset');
const graphicsBloomInput = get('graphics-bloom');
const eventToast = get('event-toast');
const promptStatus = get('prompt-status');
const promptBar = get('prompt-bar');
const spotAction = get('spot-action');
const webglNotice = get('webgl-notice');
const connectionBanner = get('connection-banner');
const connectionMessage = get('connection-message');
const connectionActions = get('connection-actions');
const retryConnectButton = get('retry-connect');
const returnArrivalButton = get('return-arrival');
const spotCycle = get('spot-cycle');
const transitEta = get('transit-eta');
const hudLivePolite = get('hud-live-polite');
const hudLiveAssertive = get('hud-live-assertive');
const localeButtons = [get('arrival-locale-toggle'), get('hud-locale-toggle')].filter(Boolean);

const announcer = createAnnouncer({
  politeEl: hudLivePolite,
  assertiveEl: hudLiveAssertive,
});

voiceRangeHint.textContent = t('voice.rangeHint', {
  full: FULL_VOLUME_METRES,
  silent: SILENT_METRES,
});

const SHORTCUTS_STORAGE_KEY = 'coco:character-shortcuts';
const keys = new Set();
const others = new Map();
const rosterRows = new Map();
const blockedPeers = new Set();
let quietMode = false;
const discoveredSpots = new Set();
const triggeredEvents = new Set();
const eventCooldowns = new Map();
const characterWalkKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD']);
const navigationKeys = new Set([
  'ArrowUp',
  'ArrowLeft',
  'ArrowDown',
  'ArrowRight',
  'ShiftLeft',
  'ShiftRight',
]);
const lookKeys = new Set(['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home']);
const PAD_TAP_YAW = Math.PI / 12;
const PAD_TAP_PITCH = Math.PI / 18;
const PAD_TAP_STEP = 1.2;
const KEY_TAP_YAW = Math.PI / 36;
const KEY_TAP_PITCH = Math.PI / 45;
const HOLD_YAW_SPEED = 1.65;
const HOLD_PITCH_SPEED = 1.2;
const HOLD_DELAY_MS = 180;
const navInput = {
  held: new Set(),
  holds: new Map(),
  padRun: false,
  pendingWalk: null,
  suppressClickButton: null,
  touchMode: 'joystick',
};
const EMOTE_KEYS = {
  Digit1: 'wave',
  Digit2: 'clap',
  Digit3: 'cheer',
  Digit4: 'heart',
};
const EMOTE_LABEL_KEYS = {
  wave: 'emote.waveBadge',
  clap: 'emote.clapBadge',
  cheer: 'emote.cheerBadge',
  heart: 'emote.heartBadge',
};
const EMOTE_COOLDOWN = 1000;

const AUDIO_STORAGE_KEYS = {
  musicVolume: 'coco.musicVolume',
  sfxVolume: 'coco.sfxVolume',
  voiceVolume: 'coco.voiceVolume',
  micDeviceId: 'coco.micDeviceId',
  speakerDeviceId: 'coco.speakerDeviceId',
  micMode: 'coco.micMode',
  joinMuted: 'coco.joinMuted',
  chatAlerts: 'coco.chatAlerts',
  echoCancellation: 'coco.voiceEchoCancellation',
  noiseSuppression: 'coco.voiceNoiseSuppression',
  autoGainControl: 'coco.voiceAutoGainControl',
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
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key, value) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore unavailable or quota-limited storage.
  }
}

function parseSavedVolume(raw) {
  if (raw === null) return 1;
  const num = Number(raw);
  return Number.isFinite(num) ? Math.max(0, Math.min(1, num)) : 1;
}

function parseSavedMicMode(raw) {
  return raw === 'ptt' ? 'ptt' : 'toggle';
}

function parseSavedJoinMuted(raw) {
  return raw !== 'false';
}

function parseSavedAudioProcessingFlag(raw) {
  return raw !== 'false';
}

function parseSavedChatAlerts(raw) {
  return raw !== 'off';
}

let chatAlertsEnabled = parseSavedChatAlerts(readStorage(AUDIO_STORAGE_KEYS.chatAlerts));
let chatFormatMod = null;
let chatFormatPromise = null;
let cachedMentionNames = null;
let chatHistoryEpoch = 0;
let mentionCandidates = [];
let mentionRange = null;
let mentionActiveIndex = 0;
let chatInputComposing = false;
let scrolledUpUnreadCount = 0;
let localTypingActive = false;
let localTypingTargetId = null;
let lastTypingSentAt = -Infinity;
let localTypingStopTimer = null;
const remoteTypingPeers = new Map();
const CHAT_SCROLL_BOTTOM_THRESHOLD = 24;
const CHAT_TYPING_THROTTLE_MS = 2000;
const CHAT_TYPING_IDLE_STOP_MS = 3000;
const CHAT_TYPING_EXPIRE_MS = 4000;

function invalidateMentionNamesCache() {
  cachedMentionNames = null;
}

function getMentionNames(mod = chatFormatMod) {
  if (!mod?.buildMentionNames) return null;
  if (!cachedMentionNames) {
    cachedMentionNames = mod.buildMentionNames(self?.name ?? '', others);
  }
  return cachedMentionNames;
}

function ensureChatFormat() {
  if (chatFormatMod) return Promise.resolve(chatFormatMod);
  if (!chatFormatPromise) {
    chatFormatPromise = import('./chat-format.js')
      .then((mod) => {
        chatFormatMod = mod;
        return mod;
      })
      .catch(() => {
        chatFormatPromise = null;
        return null;
      });
  }
  return chatFormatPromise;
}
function createLazyCocoAudio() {
  let engine = null;
  let loadPromise = null;
  let musicVolume = 1;
  let sfxVolume = 1;
  let muted = false;
  let suspended = false;
  let pendingUnlock = false;
  const stateListeners = new Set();

  function notify() {
    for (const fn of stateListeners) fn();
  }

  function clamp(level, fallback) {
    const num = Number(level);
    return Number.isFinite(num) ? Math.max(0, Math.min(1, num)) : fallback;
  }

  let selectedOutputDeviceId = '';

  function ensureEngine() {
    if (engine) return Promise.resolve(engine);
    if (!loadPromise) {
      loadPromise = import('./audio.js')
        .then(({ createCocoAudio }) => {
          engine = createCocoAudio();
          engine.setMusicVolume(musicVolume);
          engine.setSfxVolume(sfxVolume);
          if (selectedOutputDeviceId) {
            void engine.setOutputDevice(selectedOutputDeviceId);
          }
          engine.setMuted(muted);
          engine.onStateChange(notify);
          if (pendingUnlock && !muted && !suspended) {
            engine.unlock();
          }
          notify();
          return engine;
        })
        .catch((error) => {
          loadPromise = null;
          pendingUnlock = false;
          console.error('Could not load audio engine:', error);
          notify();
          return null;
        });
    }
    return loadPromise;
  }

  return {
    unlock() {
      suspended = false;
      pendingUnlock = true;
      if (engine) {
        engine.unlock();
      } else {
        void ensureEngine();
      }
    },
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
      return engine ? engine.playChatAlert(kind) : false;
    },
    playRingAlert() {
      return engine ? engine.playRingAlert() : false;
    },
    async playTestTone() {
      const loaded = await ensureEngine();
      if (!loaded) return false;
      return loaded.playTestTone();
    },
    async setOutputDevice(deviceId) {
      selectedOutputDeviceId = typeof deviceId === 'string' ? deviceId : '';
      if (engine) {
        return engine.setOutputDevice(selectedOutputDeviceId);
      }
      const supported = supportsAudioOutputSelection();
      return {
        supported,
        deviceId: supported ? selectedOutputDeviceId : '',
        fallback: false,
      };
    },
    setMuted(nextMuted) {
      muted = Boolean(nextMuted);
      if (engine) {
        return engine.setMuted(muted);
      }
      if (!muted) {
        suspended = false;
        pendingUnlock = true;
        void ensureEngine();
      }
      notify();
      return muted;
    },
    setMusicVolume(level) {
      musicVolume = clamp(level, musicVolume);
      if (engine) {
        return engine.setMusicVolume(musicVolume);
      }
      return musicVolume;
    },
    setSfxVolume(level) {
      sfxVolume = clamp(level, sfxVolume);
      if (engine) {
        return engine.setSfxVolume(sfxVolume);
      }
      return sfxVolume;
    },
    toggleMute() {
      if (engine) {
        muted = engine.toggleMute();
        return muted;
      }
      muted = false;
      suspended = false;
      pendingUnlock = true;
      void ensureEngine();
      notify();
      return muted;
    },
    onStateChange(fn) {
      stateListeners.add(fn);
      return () => stateListeners.delete(fn);
    },
    whenPendingLoad() {
      return loadPromise ?? Promise.resolve(engine);
    },
    get supportsOutputDevice() {
      return engine ? engine.supportsOutputDevice : supportsAudioOutputSelection();
    },
    get outputDeviceId() {
      return engine ? engine.outputDeviceId : selectedOutputDeviceId;
    },
    get active() {
      return engine ? engine.active : false;
    },
    get muted() {
      return engine ? engine.muted : muted;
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
let savedJoinMuted = parseSavedJoinMuted(readStorage(AUDIO_STORAGE_KEYS.joinMuted));
let savedAudioProcessing = {
  echoCancellation: parseSavedAudioProcessingFlag(readStorage(AUDIO_STORAGE_KEYS.echoCancellation)),
  noiseSuppression: parseSavedAudioProcessingFlag(readStorage(AUDIO_STORAGE_KEYS.noiseSuppression)),
  autoGainControl: parseSavedAudioProcessingFlag(readStorage(AUDIO_STORAGE_KEYS.autoGainControl)),
};
let voiceMuted = false;
let voiceModulePromise = null;
let voiceInitPromise = null;
let pendingMicToggle = false;
const savedCameraSettings = loadCameraSettings(getLocalStorage());
let lookSensitivity = savedCameraSettings.sensitivity;
let invertY = savedCameraSettings.invertY;
let graphicsSettings = loadGraphicsSettings(getLocalStorage());
let world;
let socket;
let voice;
let self;
let micState = 'off';
let micMessage = '';
let micMessageKey = null;
let micTestState = 'off';
let micTestMessage = '';
let micTestMessageKey = null;
let micRecoverySource = null;
let speakerStatusKey = null;
let speakerTestTimer;
let voiceBlocked = false;
let dirty = false;
let positionDirty = false;
let lastMove = 0;
let lastMessage = -Infinity;
let lastEmote = -Infinity;
let unreadCount = 0;
let lastAnnouncedUnreadCount = 0;
let chatTarget = null;
let chatScope = 'room';
const renderedChatKeys = new Set();
const chatTimeFormatters = new Map();
let selfEmoteTimer;
let activeSelfEmote = null;
let place;
let drag;
let stick;
let activeAction = null;
let actionCandidates = [];
let activeActionIndex = -1;
let manualSelectionId = null;
let manualSelectionOrigin = null;
let lastPromptKey = '';
let lastPromptAnnouncement = '';
let lastEtaText = '';
let lastMarkerCx = '';
let lastMarkerCy = '';
let lastInteractionCheck = 0;
let lastWheelCycle = 0;
let lastRideMoveHintAt = -Infinity;
let riding = null; // { kind: 'trolley' | 'cablecar', vehicle, stopRequested }
let sitting = false;
let photoMode = false;
let photoCapturing = false;
let photoTimerEnabled = false;
let photoZoomFov = PHOTO_FOV_DEFAULT;
let photoModulePromise = null;
let photoStyleLoaded = false;
let photoStylePromise = null;
let pendingPhotoOpen = null;
let photoCountdownTimer = null;
let photoCaptureToken = 0;
let controlsHelp = null;
let controlsHelpPromise = null;
let pendingControlsHelpOpen = null;
let appliedStaticLocale = 'en';

function loadPhotoModule() {
  photoModulePromise ??= import('./photo.js');
  return photoModulePromise;
}

function loadPhotoStyle() {
  if (photoStyleLoaded) return Promise.resolve();
  photoStylePromise ??= import('./photo-mode.css')
    .then(() => {
      photoStyleLoaded = true;
    })
    .catch((error) => {
      photoStylePromise = null;
      console.error('Could not load photo mode styles:', error);
    });
  return photoStylePromise;
}
let wayfinding = null;
let wayfindingPromise = null;
let gymReps = 0;
let candlesLit = 0;
let marketSamples = 0;
let toastTimer;
let sessionName = '';
let resumeToken = null;
let rafId = null;
let renderActive = false;
let renderPaused = false;
let worldLoaded = false;
let districtLoaded = false;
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
let hudRoomController = null;
let hudRoomInitPromise = null;
const ROOM_POLL_INTERVAL_MS = 5_000;
const ROOM_POLL_RETRY_MS = 15_000;
let rosterRefreshTimer = null;
let lastRosterRefresh = 0;
let rosterAreasDirty = false;
let lastRosterLocale = null;
const rosterFilterState = createRosterFilterState();

const ROSTER_REFRESH_MS = 450;
let entryStatusKey = 'status.loading';
let entryStatusRaw = null;
let lookHintKey = 'controls.dragToLook';
let chatStatusTimer;
const CLICK_DRAG_THRESHOLD_PX = 5;
const CLICK_CANCEL_KEYS = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);
let clickToMoveMod = null;
let clickToMove = null;
let clickToMovePromise = null;
let lastGroundClick = null;
let lastHoverPickAt = 0;

function ensureClickToMove() {
  if (clickToMove) return Promise.resolve(clickToMove);
  if (!clickToMovePromise) {
    clickToMovePromise = import('./click-to-move.js')
      .then((mod) => {
        clickToMoveMod = mod;
        clickToMove = mod.createClickToMoveController({
          moveFloor,
          resolveSlidingStep,
          walkSpeed: WALK_SPEED,
          runSpeed: RUN_SPEED,
          angleLerp: mod.lerpAngle,
        });
        return clickToMove;
      })
      .catch(() => {
        clickToMovePromise = null;
        return null;
      });
  }
  return clickToMovePromise;
}

function syncGroundRing({ hover } = {}) {
  world?.setGroundRing?.({
    hover,
    target: clickToMove?.getTarget() ?? null,
    reducedMotion: motion.paused,
  });
}

function cancelClickToMove({ clearHover = false } = {}) {
  const canceled = clickToMove?.cancel() ?? false;
  if (canceled || clearHover) {
    syncGroundRing(clearHover ? { hover: null } : undefined);
  }
  return canceled;
}

function focusWorld() {
  canvas.focus({ preventScroll: true });
}

function releaseHudFocus(event) {
  if (event.detail > 0) focusWorld();
}

hud.addEventListener('click', (event) => {
  if (event.detail === 0) return;
  const target = event.target;
  if (target instanceof Element && target.closest('input, textarea, select, [contenteditable]')) {
    return;
  }
  if (document.activeElement instanceof HTMLElement && hud.contains(document.activeElement)) {
    focusWorld();
  }
});

function clearChatStatus() {
  clearTimeout(chatStatusTimer);
  chatStatus.textContent = '';
}

function showChatStatus(message = t('chat.rateLimited')) {
  chatStatus.textContent = message;
  clearTimeout(chatStatusTimer);
  chatStatusTimer = setTimeout(() => {
    chatStatus.textContent = '';
  }, 2400);
}

function formatChatTime(ts, locale = getLocale()) {
  const tag = locale === 'ko' ? 'ko-KR' : 'en-US';
  let formatter = chatTimeFormatters.get(tag);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(tag, { hour: '2-digit', minute: '2-digit' });
    chatTimeFormatters.set(tag, formatter);
  }
  return formatter.format(new Date(ts));
}

function chatMessageKey(entry) {
  return `${entry.ts ?? ''}|${entry.id ?? ''}|${entry.text ?? ''}`;
}

function getNearbyChatCount() {
  return self ? countVisitorsInVoiceRange(self, others, { blockedPeers }) : 0;
}

function renderChatScope() {
  if (!chatScopeBar) return;
  const dmActive = Boolean(chatTarget);
  chatScopeBar.hidden = dmActive;
  const isNearby = chatScope === 'nearby';
  const nearbyCount = getNearbyChatCount();
  if (chatScopeRoomBtn) {
    chatScopeRoomBtn.setAttribute('aria-pressed', String(!isNearby));
    chatScopeRoomBtn.textContent = t('chat.scopeRoom');
  }
  if (chatScopeNearbyBtn) {
    chatScopeNearbyBtn.setAttribute('aria-pressed', String(isNearby));
    chatScopeNearbyBtn.textContent = t('chat.scopeNearby', { count: nearbyCount });
    chatScopeNearbyBtn.setAttribute(
      'aria-label',
      t('chat.scopeNearbyAria', { count: nearbyCount, metres: SILENT_METRES }),
    );
  }
}

function setChatScope(nextScope, { announce = false } = {}) {
  const normalized = nextScope === 'nearby' ? 'nearby' : 'room';
  const changed = chatScope !== normalized;
  chatScope = normalized;
  renderChatTarget();
  if (announce && changed) {
    announcer.announcePolite(
      chatScope === 'nearby'
        ? t('chat.scopeNearbyAnnounce', { count: getNearbyChatCount(), metres: SILENT_METRES })
        : t('chat.scopeRoomAnnounce'),
      { dedupeKey: 'chat-scope', forceRepeat: true },
    );
  }
}

function renderChatTarget() {
  if (chatTarget) {
    const dmLabel = t('chat.dmTarget', { name: chatTarget.name });
    chatTargetBar.hidden = false;
    chatTargetBar.style.setProperty('--avatar-color', chatTarget.color);
    chatTargetLabel.textContent = dmLabel;
    chatInput.placeholder = t('chat.dmInputPlaceholder', { name: chatTarget.name });
    chatInput.setAttribute('aria-label', dmLabel);
  } else {
    chatTargetBar.hidden = true;
    chatTargetLabel.textContent = '';
    if (chatScope === 'nearby') {
      chatInput.placeholder = t('chat.nearbyInputPlaceholder');
      chatInput.setAttribute('aria-label', t('chat.nearbyInputAria', { metres: SILENT_METRES }));
    } else {
      chatInput.placeholder = t('chat.inputPlaceholder');
      chatInput.setAttribute('aria-label', t('chat.inputAria'));
    }
  }
  renderChatScope();
}

function setChatTarget(player, { announce = false } = {}) {
  if (!player) {
    clearChatTarget({ announce });
    return;
  }
  const prevTargetId = chatTarget?.id ?? null;
  if (localTypingActive && prevTargetId !== player.id) {
    stopLocalTyping();
  }
  chatTarget = { id: player.id, name: player.name, color: player.color };
  renderChatTarget();
  if (announce) {
    announcer.announcePolite(t('chat.dmTarget', { name: chatTarget.name }), {
      dedupeKey: 'chat-target',
      forceRepeat: true,
    });
  }
}

function clearChatTarget({ announce = false } = {}) {
  const hadTarget = chatTarget !== null;
  if (localTypingActive && hadTarget) {
    stopLocalTyping();
  }
  chatTarget = null;
  renderChatTarget();
  if (announce && hadTarget) {
    if (chatScope === 'nearby') {
      announcer.announcePolite(t('chat.returnedToNearby', { metres: SILENT_METRES }), {
        dedupeKey: 'chat-target',
        forceRepeat: true,
      });
    } else {
      announcer.announcePolite(t('chat.returnedToPublic'), {
        dedupeKey: 'chat-target',
        forceRepeat: true,
      });
    }
  }
}

function getUnavailableDmMessage(reason, name = '') {
  if (reason === 'blocked') {
    return name ? t('chat.recipientBlocked', { name }) : t('chat.recipientUnavailable');
  }
  if (reason === 'quiet') return t('quiet.unavailableTitle');
  if (reason === 'offline') return t('chat.recipientOffline');
  return t('chat.recipientUnavailable');
}

function reportUnavailableDm(reason, name = '') {
  const message = getUnavailableDmMessage(reason, name);
  showChatStatus(message);
  announcer.announcePolite(message, {
    dedupeKey: 'chat-reply-unavailable',
    forceRepeat: true,
  });
}

function startDirectMessage(id) {
  const target = others.get(id);
  if (!target) {
    reportUnavailableDm('offline');
    return;
  }
  const availability = projectVisitorAvailability(target, { blockedPeers });
  if (!availability.canMessage) {
    const reason = availability.blocked ? 'blocked' : availability.quiet ? 'quiet' : 'unavailable';
    reportUnavailableDm(reason, target.name);
    return;
  }
  setChatTarget(target, { announce: true });
  setChatOpen(true);
  const details = roster.closest('details');
  if (details) details.open = false;
  chatInput.focus();
}

function updateChatAlertButton() {
  const on = Boolean(chatAlertsEnabled);
  syncToggleButton(chatAlertToggle, {
    pressed: on,
    state: on ? 'on' : 'off',
    ariaLabel: t('chat.alertAria'),
    title: on ? t('chat.alertOnTitle') : t('chat.alertOffTitle'),
  });
}

function setChatAlertsEnabled(enabled, { persist = false, announce = false } = {}) {
  chatAlertsEnabled = Boolean(enabled);
  if (persist) {
    writeStorage(AUDIO_STORAGE_KEYS.chatAlerts, chatAlertsEnabled ? 'on' : 'off');
  }
  updateChatAlertButton();
  if (announce) {
    announcer.announcePolite(
      chatAlertsEnabled ? t('chat.alertEnabledAnnounce') : t('chat.alertDisabledAnnounce'),
    );
  }
}

function refreshChatLocale() {
  const opts = { t, formatChatTime, locale: getLocale() };
  if (chatFormatMod) {
    chatFormatMod.refreshChatLogLocale(chatLog, opts);
  } else {
    void ensureChatFormat().then((mod) => mod?.refreshChatLogLocale(chatLog, opts));
  }
  updateChatAlertButton();
  renderChatTarget();
  updateChatJumpLatest();
  renderChatTyping();
}

function setEntryStatus(key, rawMessage = null) {
  entryStatusKey = key;
  entryStatusRaw = rawMessage;
  entryStatus.textContent = rawMessage ?? t(key);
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

function applyStaticLocale(root = document) {
  for (const el of root.querySelectorAll('[data-i18n]')) {
    el.textContent = t(el.dataset.i18n);
  }
  for (const el of root.querySelectorAll('[data-i18n-html]')) {
    el.innerHTML = t(el.dataset.i18nHtml);
  }
  for (const el of root.querySelectorAll('[data-i18n-placeholder]')) {
    el.placeholder = t(el.dataset.i18nPlaceholder);
  }
  for (const el of root.querySelectorAll('[data-i18n-aria-label]')) {
    el.setAttribute('aria-label', t(el.dataset.i18nAriaLabel));
  }
  for (const el of root.querySelectorAll('[data-i18n-title]')) {
    el.title = t(el.dataset.i18nTitle);
  }
}

function refreshDistrictLocale() {
  if (self) {
    place = undefined;
    updatePlace();
    if (world) checkInteractions();
  } else {
    const start = localizeRegion('Marigold Bridge');
    locationLabel.textContent = start.location;
    routeName.textContent = start.caption;
  }
  districtMap?.refreshLocale?.();
  world?.refreshLocale?.();
  updateInvitePreview();
}

function applyLocale() {
  const locale = getLocale();
  const staticLocaleKey = hasLocaleMessages(locale) ? locale : 'en';
  document.title = t('doc.title');
  if (staticLocaleKey !== appliedStaticLocale) {
    applyStaticLocale(document);
    appliedStaticLocale = staticLocaleKey;
  }
  if (micDeviceSelect.options[0]?.value === '') {
    micDeviceSelect.options[0].textContent = t('hud.defaultMic');
  }
  if (arrivalMicDeviceSelect?.options[0]?.value === '') {
    arrivalMicDeviceSelect.options[0].textContent = t('hud.defaultMic');
  }
  if (speakerDeviceSelect.options[0]?.value === '') {
    speakerDeviceSelect.options[0].textContent = t('hud.defaultSpeaker');
  }
  if (arrivalSpeakerDeviceSelect?.options[0]?.value === '') {
    arrivalSpeakerDeviceSelect.options[0].textContent = t('hud.defaultSpeaker');
  }
  renderMicTestUI();
  renderSpeakerStatus();
  renderArrivalJoinMuteUI();
  const speakerTestText =
    speakerTestButton.dataset.state === 'playing'
      ? t('hud.speakerTestPlaying')
      : t('hud.speakerTest');
  speakerTestButton.textContent = speakerTestText;
  if (arrivalSpeakerTestButton) arrivalSpeakerTestButton.textContent = speakerTestText;
  syncMicModeOptionLabel();
  updateLocaleButtons();
  entryStatus.textContent = entryStatusRaw ?? t(entryStatusKey);
  lookHint.textContent = t(lookHintKey);
  updateMotionButton();
  updateAudioButton();
  updateVoiceButton();
  updateQuietModeUI();
  updateRaiseHandUI();
  updateCameraUI();
  updatePhotoUI();
  updateTouchModeButton();
  voiceRangeHint.textContent = t('voice.rangeHint', {
    full: FULL_VOLUME_METRES,
    silent: SILENT_METRES,
  });
  showMic(micState, micMessage, micMessageKey);
  updateMicHint();
  updateShortcutsUI();
  setChatOpen(!chatBody.hidden);
  refreshChatLocale();
  syncEmoteSelfBadge();
  renderConnectionBanner();
  wayfinding?.refreshLocale?.();
  lastPromptKey = '';
  lastEtaText = '';
  if (self) {
    updatePresence({ syncMap: false });
    place = undefined;
    updatePlace();
    if (world) checkInteractions();
  } else {
    const start = localizeRegion('Marigold Bridge');
    locationLabel.textContent = start.location;
    routeName.textContent = start.caption;
  }
  districtMap?.refreshLocale?.();
  world?.refreshLocale?.();
  updateInvitePreview();
  renderRoomOccupancy();
  updateHudRoomBadge();
  if (!roomSlugError.hidden) {
    setRoomSlugErrorState({
      input: roomSlugInput,
      errorEl: roomSlugError,
      message: t('room.customInvalid'),
    });
  }
  if (visitorNameError && !visitorNameError.hidden) {
    setFieldErrorState({
      input: visitorName,
      errorEl: visitorNameError,
      message: t('arrival.nameRequired'),
    });
  }
}

function formatRoomName(roomId) {
  if (!roomId || roomId === DEFAULT_ROOM_ID) return t('room.mainName');
  if (isOverflowRoomId(roomId)) {
    return t('room.overflowName', { index: roomId.slice(5) });
  }
  return t('room.customName', { room: roomId });
}

function syncRoomUrl(roomId) {
  try {
    window.history.replaceState(null, '', applyRoomParam(window.location.href, roomId));
  } catch {
    // Ignore history errors in restricted browsing contexts.
  }
}

function ensureHudRoomSwitcher() {
  if (hudRoomController) return Promise.resolve(hudRoomController);
  if (hudRoomInitPromise) return hudRoomInitPromise;
  hudRoomInitPromise = import('./hud-room-switcher.js')
    .then(({ createHudRoomSwitcherController }) => {
      hudRoomController = createHudRoomSwitcherController({
        switcherEl: hudRoomSwitcher,
        summaryEl: hudRoomSummary,
        labelEl: hudRoomLabel,
        titleEl: hudRoomPopoverTitle,
        formatRoomName,
        findNextOpenOverflowRoom,
        onCancelReconnect: () => reconnect.cancel(),
        onSwitchFailed: () => {
          if (self && (!socket || socket.readyState !== WebSocket.OPEN)) {
            reconnect.handleDisconnect();
          }
        },
        onClosePopover: () =>
          overlayManager.close('room-switcher', { reason: 'programmatic', restoreFocus: false }),
        onPromoteSocket: promoteRoomSocket,
        onFetchRoomOccupancy: () => void fetchRoomOccupancy(),
        onShowToast: showToast,
        onAnnounce: (text, dedupeKey) => announcer.announcePolite(text, { dedupeKey }),
        getState: () => ({
          hasSelf: Boolean(self),
          sessionName,
          activeRoomId,
          roomSummary,
          roomFetchFailed,
        }),
      });
      return hudRoomController;
    })
    .catch(() => {
      hudRoomInitPromise = null;
      return null;
    });
  return hudRoomInitPromise;
}

function updateHudRoomBadge() {
  if (hudRoomController) {
    hudRoomController.render();
    return;
  }
  const label = formatRoomName(activeRoomId);
  if (hudRoomLabel) hudRoomLabel.textContent = label;
  if (hudRoomPopoverTitle) hudRoomPopoverTitle.textContent = label;
  hudRoomSummary?.setAttribute('aria-label', t('room.hudTriggerAria', { room: label }));
}

function findNextOpenOverflowRoom(summary) {
  if (!summary) return null;
  const byId = new Map(summary.rooms.map((r) => [r.id, r]));
  const maxSearch = (summary.maxRooms ?? 8) + 16;
  for (let n = 2; n <= maxSearch; n++) {
    const id = `${DEFAULT_ROOM_ID}-${n}`;
    const existing = byId.get(id);
    if (existing) {
      if (existing.players < existing.capacity) return existing;
      continue;
    }
    if (summary.rooms.length < (summary.maxRooms ?? 8)) {
      return { id, players: 0, capacity: summary.capacityPerRoom ?? 24, isOverflow: true };
    }
  }
  return null;
}

let roomChipReconciler = null;

async function ensureRoomChipReconciler() {
  if (roomChipReconciler) return roomChipReconciler;
  const { createRoomChipReconciler } = await import('./room-switcher.js');
  if (!roomChipReconciler) {
    roomChipReconciler = createRoomChipReconciler({
      roomList,
      focusFallback: roomSwitcherSummary,
      onSelect: (roomId) => selectRoom(roomId, { clearCustomInput: true }),
      formatRoomName,
      getFullLabel: () => t('room.chipFull'),
    });
  }
  return roomChipReconciler;
}

function selectRoom(nextRoomId, { clearCustomInput = false } = {}) {
  if (!nextRoomId) return;
  activeRoomId = nextRoomId;
  invalidRoomUrlNotice = false;
  if (clearCustomInput && roomSlugInput) {
    roomSlugInput.value = '';
  }
  setRoomSlugErrorState({ input: roomSlugInput, errorEl: roomSlugError, message: null });
  syncRoomUrl(activeRoomId);
  renderRoomOccupancy();
}

function renderRoomOccupancy() {
  if (!roomCurrentLabel || !roomOccupancyCount) return;
  roomCurrentLabel.textContent = formatRoomName(activeRoomId);
  if (!roomSummary) {
    roomOccupancyCount.textContent = roomFetchFailed ? t('room.unavailable') : t('room.checking');
    roomStatusDot.dataset.state = roomFetchFailed ? 'offline' : 'checking';
    if (invalidRoomUrlNotice) {
      roomOverflowNotice.textContent = t('room.invalidUrlNotice');
      roomOverflowNotice.classList.add('is-warning');
      roomOverflowNotice.hidden = false;
    } else {
      roomOverflowNotice.hidden = true;
    }
    roomTotalMeta.hidden = true;
    hudRoomController?.render();
    return;
  }

  const { current, isFull, dotState, nextOverflow, chipRooms } = deriveRoomOccupancySnapshot({
    roomSummary,
    activeRoomId,
    findNextOpenOverflowRoom,
    includeOverflow: !invalidRoomUrlNotice,
  });
  roomOccupancyCount.textContent = t('room.occupancyOnline', {
    players: current.players,
    capacity: current.capacity,
  });
  roomStatusDot.dataset.state = dotState;

  if (invalidRoomUrlNotice) {
    roomOverflowNotice.textContent = t('room.invalidUrlNotice');
    roomOverflowNotice.classList.add('is-warning');
    roomOverflowNotice.hidden = false;
  } else if (isFull) {
    if (isAutoOverflowRoom(activeRoomId)) {
      if (nextOverflow) {
        roomOverflowNotice.textContent = t('room.overflowAutoNotice', {
          room: formatRoomName(activeRoomId),
          players: current.players,
          capacity: current.capacity,
          next: formatRoomName(nextOverflow.id),
          nextPlayers: nextOverflow.players,
        });
        roomOverflowNotice.classList.remove('is-warning');
        roomOverflowNotice.hidden = false;
      } else {
        roomOverflowNotice.textContent = t('room.allFullNotice', {
          total: roomSummary.totalPlayers,
        });
        roomOverflowNotice.classList.add('is-warning');
        roomOverflowNotice.hidden = false;
      }
    } else {
      roomOverflowNotice.textContent = t('room.customFullNotice', {
        room: formatRoomName(activeRoomId),
        players: current.players,
        capacity: current.capacity,
      });
      roomOverflowNotice.classList.add('is-warning');
      roomOverflowNotice.hidden = false;
    }
  } else {
    roomOverflowNotice.hidden = true;
  }

  if (roomSummary.rooms.length > 1) {
    roomTotalMeta.textContent = t('room.totalOnline', {
      total: roomSummary.totalPlayers,
      rooms: roomSummary.rooms.length,
    });
    roomTotalMeta.hidden = false;
  } else {
    roomTotalMeta.hidden = true;
  }

  if (roomChipReconciler) roomChipReconciler.render(chipRooms, activeRoomId);
  hudRoomController?.render();
}

function shouldPollRoomOccupancy() {
  if (document.hidden) return false;
  const arrivalOpen = !self && !arrival.hidden;
  const hudPopoverOpen = Boolean(self && !hud.hidden && hudRoomSwitcher?.open);
  return arrivalOpen || hudPopoverOpen;
}

function fetchRoomOccupancy() {
  if (!shouldPollRoomOccupancy()) return Promise.resolve();
  if (roomFetchPromise) return roomFetchPromise;
  roomFetchPromise = (async () => {
    try {
      const [res] = await Promise.all([
        fetch('/api/rooms', { cache: 'no-store' }),
        !self && !roomChipReconciler ? ensureRoomChipReconciler().catch(() => null) : null,
      ]);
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

function resolveInvitePreview(invite) {
  if (!invite) return null;
  const hasCoordTarget =
    Number.isFinite(invite.x) && Number.isFinite(invite.north) && Number.isFinite(invite.floor);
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
  if (
    districtLoaded &&
    Number.isFinite(invite.x) &&
    Number.isFinite(invite.north) &&
    Number.isFinite(invite.floor)
  ) {
    const validFloor = findStandableOffset(invite.x, invite.north, invite.floor, {
      radii: [0, 0.9, 1.85, 3.0],
      angles: 8,
      maxFloorDelta: 1.5,
    })?.floor;
    if (validFloor !== undefined) {
      const area = regionAt(invite.x, invite.north, validFloor)?.[0];
      if (area) {
        const loc = localizeRegion(area);
        const label = loc.location || loc.caption;
        if (label) return { kind: 'place', label };
      }
    }
  }
  if (invite.hostId) {
    return { kind: 'host', label: t('arrival.inviteHostDest') };
  }
  return null;
}

function updateInvitePreview() {
  const preview = resolveInvitePreview(pendingInvite);
  if (!preview) {
    invitePreview.hidden = true;
    inviteDestination.textContent = '';
    entryCopy.textContent = t('arrival.copy');
    joinButtonLabel.textContent = t('arrival.joinButton');
    return;
  }
  invitePreview.hidden = false;
  if (preview.kind === 'place') {
    renderTextWithLang(inviteDestination, preview.label);
    entryCopy.textContent = t('arrival.inviteSpotCopy', { place: preview.label });
    joinButtonLabel.textContent = t('arrival.inviteJoinSpot', { place: preview.label });
  } else {
    inviteDestination.textContent = preview.label;
    entryCopy.textContent = t('arrival.inviteHostCopy');
    joinButtonLabel.textContent = t('arrival.inviteJoinHost');
  }
}

for (const btn of localeButtons) {
  btn.addEventListener('click', (event) => {
    toggleLocale();
    if (self) releaseHudFocus(event);
  });
}
subscribeLocale(applyLocale);

function loadCharacterShortcutsPref() {
  return readStorage(SHORTCUTS_STORAGE_KEY) !== 'off';
}

function saveCharacterShortcutsPref(enabled) {
  writeStorage(SHORTCUTS_STORAGE_KEY, enabled ? 'on' : 'off');
}

let characterShortcutsEnabled = loadCharacterShortcutsPref();

function isEditableTarget(target) {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

function canUseCharacterShortcuts(event) {
  if (overlayManager.hasOpenOverlay()) return false;
  return canUseCharacterShortcutsForContext(event, {
    enabled: characterShortcutsEnabled,
    activeElement: document.activeElement,
    pointerLockElement: document.pointerLockElement,
    canvas,
    body: document.body,
    hudTitle,
  });
}

function updateShortcutsUI() {
  const on = characterShortcutsEnabled;
  syncToggleButton(shortcutsButton, {
    pressed: on,
    state: on ? 'on' : 'off',
    label: t('hud.shortcuts'),
    labelEl: shortcutsLabel,
    ariaLabel: null,
  });
  walkHint.replaceChildren();
  if (on) {
    for (const key of ['W', 'A', 'S', 'D']) {
      const kbd = document.createElement('kbd');
      kbd.textContent = key;
      walkHint.append(kbd);
    }
    walkHint.append(document.createTextNode(` ${t('controls.walk')}`));
  } else {
    const kbd = document.createElement('kbd');
    kbd.textContent = t('controls.arrows');
    walkHint.append(kbd, document.createTextNode(` ${t('controls.walk')}`));
  }
  for (const hint of charShortcutHints) {
    hint.hidden = !on;
  }
  if (activeAction) setPrompt(activeAction, activeActionIndex, actionCandidates.length || 1);
}

function setCharacterShortcuts(enabled, { persist = false } = {}) {
  characterShortcutsEnabled = enabled;
  if (persist) saveCharacterShortcutsPref(enabled);
  if (!enabled) clearInput();
  updateShortcutsUI();
}

function playNotes(
  notes = [293.66, 369.99, 440.0, 587.33],
  wave = 'celesta',
  step = 0.065,
  dur = 0.85,
) {
  cocoAudio.playNotes(notes, wave, step, dur);
}

function playBell() {
  cocoAudio.playBell();
}

function updateAudioButton() {
  const on = cocoAudio.active;
  const state = on ? 'on' : 'off';
  const label = t('hud.music');
  syncToggleButton(audioButton, {
    pressed: on,
    state,
    label,
    labelEl: audioLabel,
    ariaLabel: null,
  });
  syncToggleButton(settingsAudioButton, {
    pressed: on,
    state,
    label,
    labelEl: settingsAudioLabel,
    ariaLabel: null,
  });
}
cocoAudio.onStateChange(updateAudioButton);
updateAudioButton();

function syncVolumeControls() {
  const musicPct = Math.round(cocoAudio.musicVolume * 100);
  musicVolumeInput.value = String(musicPct);
  musicVolumeValue.textContent = `${musicPct}%`;
  const sfxPct = Math.round(cocoAudio.sfxVolume * 100);
  sfxVolumeInput.value = String(sfxPct);
  sfxVolumeValue.textContent = `${sfxPct}%`;
  const voicePct = Math.round(voiceVolume * 100);
  voiceVolumeInput.value = String(voicePct);
  voiceVolumeValue.textContent = `${voicePct}%`;
  micModeSelect.value = savedMicMode;
  if (arrivalMicModeSelect) arrivalMicModeSelect.value = savedMicMode;
}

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

function syncCameraControls() {
  const pct = Math.round(lookSensitivity * 100);
  if (lookSensitivityInput) lookSensitivityInput.value = String(pct);
  if (lookSensitivityValue) lookSensitivityValue.textContent = `${pct}%`;
  if (invertYInput) invertYInput.checked = invertY;
}

let touchPttPointerId = null;
let touchPttKeyHeld = false;
let touchPttToggled = false;
let suppressTouchPttClick = false;
let suppressTouchPttClickTimer = null;
let lastTouchPttLive = false;

function clearTouchPttClickSuppression() {
  if (suppressTouchPttClickTimer !== null) {
    clearTimeout(suppressTouchPttClickTimer);
    suppressTouchPttClickTimer = null;
  }
  suppressTouchPttClick = false;
}

function scheduleTouchPttClickSuppressionReset() {
  if (suppressTouchPttClickTimer !== null) {
    clearTimeout(suppressTouchPttClickTimer);
  }
  suppressTouchPttClickTimer = setTimeout(() => {
    suppressTouchPttClickTimer = null;
    suppressTouchPttClick = false;
  }, 0);
}

function activateTouchPtt(isStillActive) {
  if (voice) {
    voice.setPushToTalk(true);
  } else {
    void voiceInitPromise?.then((v) => {
      if (v && isStillActive()) v.setPushToTalk(true);
    });
  }
}

function isTouchPttKey(event) {
  return event.code === 'Space' || event.key === ' ' || event.key === 'Enter';
}

function syncMicModeOptionLabel() {
  const label = coarsePointer.matches ? t('hud.micModePttTouch') : t('hud.micModePtt');
  for (const select of [micModeSelect, arrivalMicModeSelect]) {
    const pttOption = select?.querySelector('option[value="ptt"]');
    if (pttOption) pttOption.textContent = label;
  }
}

function releaseTouchPttHold(scope = 'all', pointerId = touchPttPointerId) {
  const releasePointer = scope === 'all' || scope === 'pointer';
  const releaseKeyboard = scope === 'all' || scope === 'keyboard';
  const releaseToggle = scope === 'all' || scope === 'toggle';
  let released = false;

  if (releasePointer && touchPttPointerId !== null) {
    if (pointerId === null || pointerId === touchPttPointerId) {
      const activeId = touchPttPointerId;
      touchPttPointerId = null;
      released = true;
      try {
        if (touchPttButton.hasPointerCapture?.(activeId)) {
          touchPttButton.releasePointerCapture(activeId);
        }
      } catch {}
    }
  }

  if (releaseKeyboard && touchPttKeyHeld) {
    touchPttKeyHeld = false;
    released = true;
  }

  if (releaseToggle && touchPttToggled) {
    touchPttToggled = false;
    released = true;
  }

  if (scope === 'all') {
    clearTouchPttClickSuppression();
  } else if (released && suppressTouchPttClick) {
    scheduleTouchPttClickSuppressionReset();
  }

  if (!released) return;
  if (touchPttPointerId === null && !touchPttKeyHeld && !touchPttToggled) {
    voice?.setPushToTalk(false);
  }
}

function syncTouchPttUI() {
  const visible = coarsePointer.matches && savedMicMode === 'ptt';
  touchPttButton.hidden = !visible;
  if (!visible) {
    if (touchPttPointerId !== null || touchPttKeyHeld || touchPttToggled || suppressTouchPttClick) {
      releaseTouchPttHold('all');
    }
    lastTouchPttLive = false;
    announcer.resetKey('touch-ptt');
  }
  const isLive = micState === 'on';
  touchPttButton.dataset.state = micState;
  touchPttButton.setAttribute('aria-pressed', String(isLive));
  touchPttLabel.textContent = t('touch.pttHold');
  if (visible && isLive !== lastTouchPttLive) {
    lastTouchPttLive = isLive;
    if (isLive) {
      announcer.announcePolite(t('touch.pttLive'), { dedupeKey: 'touch-ptt' });
    } else if (micState === 'standby') {
      announcer.announcePolite(t('voice.pttStandbyTouch'), { dedupeKey: 'touch-ptt' });
    } else {
      announcer.resetKey('touch-ptt');
    }
  }
}

function updateMicHint() {
  if (!micHint) return;
  micHint.replaceChildren();
  if (savedMicMode === 'ptt') {
    const kbd = document.createElement('kbd');
    kbd.textContent = 'B';
    micHint.append(kbd, document.createTextNode(` ${t('controls.ptt')}`));
  } else {
    const kbdV = document.createElement('kbd');
    kbdV.textContent = 'V';
    micHint.append(kbdV, document.createTextNode(` ${t('controls.mute')}`));
  }
  if (micHintWrapper) {
    micHintWrapper.hidden = !characterShortcutsEnabled;
  }
}

const micLevelRenderer = createMicLevelRenderer([
  { container: audioSettings, fill: micLevelFill, meter: micLevelMeter },
  { container: arrivalAudioCheck, fill: arrivalMicLevelFill, meter: arrivalMicLevelMeter },
]);

function renderMicLevel(level, options) {
  micLevelRenderer.render(level, options);
}

function renderMicTestUI() {
  const active = micTestState === 'on';
  const pending = micTestState === 'pending';
  const noteText = micTestMessageKey
    ? t(micTestMessageKey)
    : micTestMessage || (pending ? t('hud.micTestPending') : active ? t('hud.micTestActive') : '');
  syncToggleButton(micTestToggle, {
    pressed: active,
    state: micTestState,
    label: t('hud.micTest'),
    labelEl: micTestLabel,
    ariaLabel: null,
    describedBy: noteText ? 'mic-test-status' : null,
  });
  if (arrivalMicTestToggle) {
    syncToggleButton(arrivalMicTestToggle, {
      pressed: active,
      state: micTestState,
      label: active ? t('arrival.stopTest') : t('arrival.testMic'),
      labelEl: arrivalMicTestLabel,
      ariaLabel: null,
      describedBy: noteText ? 'arrival-mic-test-status' : null,
    });
  }
  const tone = active
    ? 'active'
    : pending
      ? 'warning'
      : micTestMessageKey === 'hud.micTestTimedOut'
        ? null
        : 'error';
  for (const statusEl of [micTestStatus, arrivalMicTestStatus]) {
    if (!statusEl) continue;
    if (!noteText) {
      statusEl.hidden = true;
      statusEl.textContent = '';
      delete statusEl.dataset.tone;
      continue;
    }
    statusEl.hidden = false;
    if (tone) statusEl.dataset.tone = tone;
    else delete statusEl.dataset.tone;
    statusEl.textContent = noteText;
  }
  if (arrivalMicRecoveryNote) {
    const guideKey =
      !active && !pending && micTestMessageKey ? MIC_RECOVERY_GUIDES[micTestMessageKey] : null;
    if (guideKey) {
      arrivalMicRecoveryNote.hidden = false;
      arrivalMicRecoveryNote.textContent = t(guideKey);
    } else {
      arrivalMicRecoveryNote.hidden = true;
      arrivalMicRecoveryNote.textContent = '';
    }
  }
}

function renderSpeakerStatus() {
  for (const statusEl of [speakerStatus, arrivalSpeakerStatus]) {
    if (!statusEl) continue;
    if (!speakerStatusKey) {
      statusEl.hidden = true;
      statusEl.textContent = '';
      delete statusEl.dataset.tone;
      continue;
    }
    statusEl.hidden = false;
    statusEl.dataset.tone = 'warning';
    statusEl.textContent = t(speakerStatusKey);
  }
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
    speakerDeviceSelect.value = '';
    if (arrivalSpeakerDeviceSelect) arrivalSpeakerDeviceSelect.value = '';
    speakerStatusKey = notifyFallback ? 'hud.speakerFallback' : null;
  } else {
    savedSpeakerDeviceId = nextId;
    writeStorage(AUDIO_STORAGE_KEYS.speakerDeviceId, savedSpeakerDeviceId);
    speakerDeviceSelect.value = savedSpeakerDeviceId;
    if (arrivalSpeakerDeviceSelect) arrivalSpeakerDeviceSelect.value = savedSpeakerDeviceId;
    speakerStatusKey = null;
  }
  renderSpeakerStatus();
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

async function refreshMicDevices() {
  const activeVoice = voice;
  if (!activeVoice) return;
  const devices = await activeVoice.listInputDevices();
  if (voice !== activeVoice) return;
  const defaultLabel = t('hud.defaultMic');
  const activeId = activeVoice.inputDeviceId || savedMicDeviceId;
  for (const select of [micDeviceSelect, arrivalMicDeviceSelect]) {
    populateAudioDeviceSelect(select, devices, defaultLabel, activeId);
  }
}

async function refreshOutputDevices() {
  const activeVoice = voice;
  const supported = Boolean(
    activeVoice ? activeVoice.supportsOutputDevice : cocoAudio.supportsOutputDevice,
  );
  speakerDeviceSelect.hidden = !supported;
  speakerUnsupported.hidden = supported;
  if (arrivalSpeakerDeviceSelect) arrivalSpeakerDeviceSelect.hidden = !supported;
  if (arrivalSpeakerUnsupported) arrivalSpeakerUnsupported.hidden = supported;
  if (!supported || !activeVoice) return;
  const devices = await activeVoice.listOutputDevices();
  if (voice !== activeVoice) return;
  const defaultLabel = t('hud.defaultSpeaker');
  const activeId = activeVoice.outputDeviceId || savedSpeakerDeviceId;
  for (const select of [speakerDeviceSelect, arrivalSpeakerDeviceSelect]) {
    populateAudioDeviceSelect(select, devices, defaultLabel, activeId);
  }
}

async function refreshAudioDevices() {
  await Promise.all([refreshMicDevices(), refreshOutputDevices()]);
}

function syncGraphicsControls() {
  if (graphicsPresetSelect) graphicsPresetSelect.value = graphicsSettings.preset;
  if (graphicsBloomInput) graphicsBloomInput.checked = graphicsSettings.bloom;
}

function syncAudioProcessingControls() {
  if (voiceEchoCancellationInput) {
    voiceEchoCancellationInput.checked = savedAudioProcessing.echoCancellation;
  }
  if (voiceNoiseSuppressionInput) {
    voiceNoiseSuppressionInput.checked = savedAudioProcessing.noiseSuppression;
  }
  if (voiceAutoGainControlInput) {
    voiceAutoGainControlInput.checked = savedAudioProcessing.autoGainControl;
  }
}

cocoAudio.setMusicVolume(parseSavedVolume(readStorage(AUDIO_STORAGE_KEYS.musicVolume)));
cocoAudio.setSfxVolume(parseSavedVolume(readStorage(AUDIO_STORAGE_KEYS.sfxVolume)));
if (savedSpeakerDeviceId) {
  void cocoAudio.setOutputDevice(savedSpeakerDeviceId);
}
void refreshOutputDevices();
syncVolumeControls();
syncCameraControls();
syncGraphicsControls();
syncAudioProcessingControls();
updateMicHint();
renderMicTestUI();
renderSpeakerStatus();
renderArrivalJoinMuteUI();

function updateVoiceButton() {
  const on = !(voice ? voice.muted : voiceMuted);
  syncToggleButton(voiceButton, {
    pressed: on,
    state: on ? 'on' : 'off',
    label: t('hud.voice'),
    labelEl: voiceLabel,
    ariaLabel: null,
  });
}

function updateQuietModeUI() {
  const on = Boolean(quietMode);
  const state = on ? 'on' : 'off';
  const label = t('hud.quietMode');
  syncToggleButton(settingsQuietButton, {
    pressed: on,
    state,
    label,
    labelEl: settingsQuietLabel,
    ariaLabel: null,
  });
  if (quietRosterHint) {
    quietRosterHint.hidden = !on;
    quietRosterHint.textContent = t('hud.quietRosterHint');
  }
}

function setQuietMode(next, { syncServer = true, notify = true } = {}) {
  const enabled = Boolean(next);
  const changed = quietMode !== enabled;
  quietMode = enabled;
  if (self) self.quietMode = enabled;
  voice?.setQuietMode?.(enabled);
  world.setLocalQuietMode?.(enabled);
  updateQuietModeUI();
  if (self) {
    const row = rosterRows.get(self.id);
    if (row) updateRosterRowVoice(row, self);
    if (districtMap?.isOpen()) districtMap.syncVisitors();
  }
  if (syncServer && socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ type: 'quiet_mode', enabled }));
  }
  if (notify && changed) {
    const title = enabled ? t('quiet.toastOnTitle') : t('quiet.toastOffTitle');
    const detail = enabled ? t('quiet.toastOnDetail') : t('quiet.toastOffDetail');
    showToast(title, detail);
    announcer.announcePolite(`${title}. ${detail}`);
  }
}

function applyQuietState(id, enabled) {
  applySinglePeerQuietUpdate({
    id,
    enabled,
    self,
    others,
    world,
    rosterRows,
    updateRosterRowVoice,
    districtMap,
    onSelfQuiet: (nextQuiet) => {
      if (self.quietMode === nextQuiet && quietMode === nextQuiet) return;
      setQuietMode(nextQuiet, { syncServer: false, notify: false });
    },
    onPeerQuiet: (peerId, nextQuiet) => {
      wayfinding?.handlePeerQuiet?.(peerId, nextQuiet);
    },
  });
}

function setPeerBlocked(id, nextBlocked, { syncServer = true, notify = true } = {}) {
  if (!id || (self && id === self.id)) return;
  const blocked = Boolean(nextBlocked);
  const changed = blockedPeers.has(id) !== blocked;
  if (blocked) blockedPeers.add(id);
  else blockedPeers.delete(id);
  voice?.setPeerBlocked?.(id, blocked);
  const peer = others.get(id);
  if (blocked) {
    world.clearBubble?.(id);
    wayfinding?.handlePeerBlocked(id);
    clearRemotePeerTyping(id);
    if (chatTarget && chatTarget.id === id) {
      const targetName = peer?.name ?? chatTarget.name;
      clearChatTarget();
      showChatStatus(t('chat.recipientBlocked', { name: targetName }));
    }
  }
  if (peer) syncVisitorMute(id);
  if (syncServer && socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ type: 'block_peer', targetId: id, blocked }));
  }
  if (self) {
    if (presenceCard?.open) syncRosterGroups();
    else rosterAreasDirty = true;
    renderChatScope();
    if (isMentionPopoverOpen()) updateMentionAutocomplete();
    if (micState === 'on' || micState === 'standby') {
      renderMicStatus({ announce: false });
    }
  }
  districtMap?.syncVisitorBlock?.(id);
  if (notify && changed && peer) {
    const title = blocked
      ? t('block.toastBlockedTitle', { name: peer.name })
      : t('block.toastUnblockedTitle', { name: peer.name });
    const detail = blocked ? t('block.toastBlockedDetail') : t('block.toastUnblockedDetail');
    showToast(title, detail);
    announcer.announcePolite(title);
  }
}

const MIC_RECOVERY_GUIDES = {
  'voice.denied': 'voice.deniedGuide',
  'voice.noDevice': 'voice.noDeviceGuide',
  'voice.failed': 'voice.failedGuide',
  'voice.disconnected': 'voice.disconnectedGuide',
  'voice.unsupported': 'voice.unsupportedGuide',
};

function syncMicDescribedBy() {
  if (!micButton) return;
  if (micStatus?.textContent) {
    if (micButton.getAttribute('aria-describedby') !== 'mic-status') {
      micButton.setAttribute('aria-describedby', 'mic-status');
    }
  } else if (micButton.hasAttribute('aria-describedby')) {
    micButton.removeAttribute('aria-describedby');
  }
}

function setMicStatusText(tone, message) {
  if (tone) {
    if (micStatus.dataset.tone !== tone) micStatus.dataset.tone = tone;
  } else if ('tone' in micStatus.dataset) {
    delete micStatus.dataset.tone;
  }
  if (micStatus.textContent !== message) micStatus.textContent = message;
}

function hideMicRecovery() {
  const active = document.activeElement;
  if (!micRecovery.hidden && active && micRecovery.contains(active)) {
    if (
      micRecoverySource === 'test' &&
      audioSettings?.open &&
      !micTestToggle.hidden &&
      !micTestToggle.disabled
    ) {
      micTestToggle.focus({ preventScroll: true });
    } else if (!hud.hidden && !micButton.hidden && !micButton.disabled) {
      micButton.focus({ preventScroll: true });
    } else {
      focusWorld();
    }
  }
  micRecoverySource = null;
  if (!micRecovery.hidden) micRecovery.hidden = true;
}

function showMicRecoveryCard(messageKey, message, source) {
  const guideKey = MIC_RECOVERY_GUIDES[messageKey];
  const steps = t(guideKey);
  setMicStatusText(null, '');
  micRecoveryTitle.textContent = message;
  micRecoverySteps.textContent = steps;
  const hideRetry = messageKey === 'voice.unsupported';
  if (hideRetry && document.activeElement === micRetryButton) {
    micDismissButton.focus({ preventScroll: true });
  }
  micRetryButton.hidden = hideRetry;
  micRecovery.dataset.reason = messageKey.slice('voice.'.length);
  micRecoverySource = source;
  micRecovery.hidden = false;
  announcer.announceAssertive(`${message} ${steps}`, { dedupeKey: 'mic-status' });
  syncMicDescribedBy();
}

function syncVoiceRangeHalo() {
  world?.setVoiceRangeHalo?.({
    micState,
    photoMode,
    reducedMotion: motion.paused,
  });
  syncGroundRing(photoMode ? { hover: null } : undefined);
}

function renderMicStatus({ announce = true, inRangeCount = undefined } = {}) {
  if (voiceBlocked) {
    const message = t('voice.playbackBlocked');
    hideMicRecovery();
    setMicStatusText('warning', message);
    if (announce) announcer.announcePolite(message, { dedupeKey: 'mic-status' });
    syncMicDescribedBy();
    return;
  }
  const activeMicMessage = micMessageKey ? t(micMessageKey) : micMessage;
  if (activeMicMessage) {
    if (micMessageKey && MIC_RECOVERY_GUIDES[micMessageKey]) {
      showMicRecoveryCard(micMessageKey, activeMicMessage, 'live');
      return;
    }
    hideMicRecovery();
    setMicStatusText('error', activeMicMessage);
    if (announce) announcer.announceAssertive(activeMicMessage, { dedupeKey: 'mic-status' });
    syncMicDescribedBy();
    return;
  }
  if (self && micTestMessageKey && MIC_RECOVERY_GUIDES[micTestMessageKey]) {
    showMicRecoveryCard(micTestMessageKey, t(micTestMessageKey), 'test');
    return;
  }
  hideMicRecovery();
  if (micState === 'on') {
    const count =
      inRangeCount !== undefined
        ? inRangeCount
        : countVisitorsInVoiceRange(self, others, { blockedPeers });
    const message = t('voice.micOnRangeCount', {
      count,
      full: FULL_VOLUME_METRES,
      silent: SILENT_METRES,
    });
    setMicStatusText('active', message);
    if (announce) announcer.announcePolite(message, { dedupeKey: 'mic-status' });
    syncMicDescribedBy();
    return;
  }
  if (micState === 'pending') {
    const message = t('voice.micPending');
    setMicStatusText('standby', message);
    if (announce) announcer.announcePolite(message, { dedupeKey: 'mic-status' });
    syncMicDescribedBy();
    return;
  }
  if (micState === 'standby') {
    const count =
      inRangeCount !== undefined
        ? inRangeCount
        : countVisitorsInVoiceRange(self, others, { blockedPeers });
    const message = t(
      coarsePointer.matches ? 'voice.pttStandbyTouchCount' : 'voice.pttStandbyCount',
      {
        count,
        full: FULL_VOLUME_METRES,
        silent: SILENT_METRES,
      },
    );
    setMicStatusText('standby', message);
    if (announce) announcer.announcePolite(message, { dedupeKey: 'mic-status' });
    syncMicDescribedBy();
    return;
  }
  setMicStatusText(null, '');
  announcer.resetKey('mic-status');
  syncMicDescribedBy();
}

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
  syncVoiceRangeHalo();
  if (self && world) checkInteractions();
}

const motion = createMotionController({ onChange: updateMotionButton });
updateMotionButton();

function updateCameraUI() {
  const mode = world?.cameraMode ?? 'first-person';
  const isThird = mode === 'third-person';
  const label = t('hud.cameraThirdPerson');
  const title = t('hud.cameraThirdPersonTitle');
  if (settingsCameraButton) {
    settingsCameraButton.dataset.mode = mode;
    syncToggleButton(settingsCameraButton, {
      pressed: isThird,
      label,
      labelEl: settingsCameraLabel,
      title,
      ariaLabel: null,
    });
  }
  syncToggleButton(photoViewToggle, {
    pressed: isThird,
    label,
    labelEl: photoViewLabel,
    title,
    ariaLabel: null,
  });
  const selfie = Boolean(world?.selfieOrbit);
  photoSelfieToggle.setAttribute('aria-pressed', String(selfie));
  photoSelfieToggle.title = t('photo.selfieOrbitAria');
}

function syncPhotoZoomUI(fov = photoZoomFov) {
  const clamped = clampPhotoFov(fov);
  photoZoomFov = clamped;
  const label = `${clamped}°`;
  if (photoZoom) {
    photoZoom.value = String(clamped);
    photoZoom.setAttribute('aria-valuetext', label);
  }
  if (photoZoomValue) {
    photoZoomValue.textContent = label;
  }
}

function updatePhotoUI() {
  const photoAria = t('hud.photoModeAria');
  const photoText = t('hud.photoMode');
  if (settingsPhotoButton) {
    settingsPhotoButton.setAttribute('aria-pressed', String(photoMode));
    settingsPhotoButton.setAttribute('aria-label', photoAria);
    settingsPhotoButton.title = photoAria;
  }
  if (settingsPhotoLabel) {
    settingsPhotoLabel.textContent = photoText;
  }
  photoBar.hidden = !photoMode;
  const busy =
    photoCapturing || Boolean(photoCountdownTimer?.isRunning()) || Boolean(world?.contextLost);
  photoShutter.disabled = busy;
  if (photoCopy) {
    photoCopy.disabled = busy;
  }
  if (photoTimerToggle) {
    photoTimerToggle.setAttribute('aria-pressed', String(photoTimerEnabled));
  }
  syncPhotoZoomUI();
}

function setPhotoMode(active, options = {}) {
  if (!active) {
    pendingPhotoOpen = null;
    return photoModeController.setActive(false, options);
  }
  if (!self) return false;
  if (photoStyleLoaded) {
    return photoModeController.setActive(true, options);
  }
  pendingPhotoOpen = options;
  void Promise.all([loadPhotoStyle(), loadPhotoModule()]).then(() => {
    if (pendingPhotoOpen === null) return;
    const openOptions = pendingPhotoOpen;
    pendingPhotoOpen = null;
    if (self) {
      photoModeController.setActive(true, openOptions);
    }
  });
  return true;
}

function toggleCameraView() {
  if (!self || !world) return;
  const mode = world.toggleCameraMode();
  updateCameraUI();
  if (mode === 'third-person') {
    showToast(t('camera.toastThirdTitle'), t('camera.toastThirdDetail'));
  } else {
    showToast(t('camera.toastFirstTitle'), t('camera.toastFirstDetail'));
  }
}

function toggleSelfieOrbit() {
  if (!self || !world) return;
  const active = world.toggleSelfieOrbit();
  updateCameraUI();
  if (active) {
    showToast(t('camera.toastSelfieOnTitle'), t('camera.toastSelfieOnDetail'));
  } else {
    showToast(t('camera.toastSelfieOffTitle'), t('camera.toastSelfieOffDetail'));
  }
}

function triggerPhotoFlash() {
  photoFlash.classList.remove('is-flashing');
  // Force reflow so rapid captures retrigger the CSS animation cleanly.
  void photoFlash.offsetWidth;
  photoFlash.classList.add('is-flashing');
}

function hidePhotoCountdown() {
  if (!photoCountdown) return;
  photoCountdown.hidden = true;
  photoCountdown.textContent = '';
}

function cancelPhotoCountdown({ notify = false } = {}) {
  photoCaptureToken += 1;
  const cancelled = Boolean(photoCountdownTimer?.cancel('cancelled'));
  hidePhotoCountdown();
  if (cancelled) {
    updatePhotoUI();
    if (notify) {
      showToast(t('photo.countdownCancelledTitle'), t('photo.countdownCancelledDetail'));
    }
  }
  return cancelled;
}

async function capturePhotoNow(mode = 'download') {
  if (!self || !world || photoCapturing) return;
  if (world.contextLost) {
    showToast(t('photo.errorTitle'), t('photo.errorContextLost'));
    return;
  }
  photoCapturing = true;
  updatePhotoUI();
  try {
    const [{ copyOrDownloadPhotoBlob, downloadPhotoBlob, formatPhotoFilename }, blob] =
      await Promise.all([loadPhotoModule(), world.captureFrame()]);
    if (!blob || blob.size === 0) {
      showToast(
        t('photo.errorTitle'),
        world.contextLost ? t('photo.errorContextLost') : t('photo.errorFailed'),
      );
      return;
    }
    triggerPhotoFlash();
    const filename = formatPhotoFilename(new Date());
    if (mode === 'copy') {
      const result = await copyOrDownloadPhotoBlob(blob, {
        filename,
        downloadBlob: downloadPhotoBlob,
      });
      if (result.method === 'clipboard') {
        showToast(t('photo.copiedTitle'), t('photo.copiedDetail'));
      } else {
        showToast(t('photo.copyFallbackTitle'), t('photo.copyFallbackDetail', { filename }));
      }
      return;
    }
    downloadPhotoBlob(blob, filename);
    showToast(t('photo.savedTitle'), t('photo.savedDetail', { filename }));
  } finally {
    photoCapturing = false;
    updatePhotoUI();
  }
}

async function takePhoto(mode = 'download') {
  if (!self || !world || photoCapturing || photoCountdownTimer?.isRunning()) return;
  if (world.contextLost) {
    showToast(t('photo.errorTitle'), t('photo.errorContextLost'));
    return;
  }
  if (photoTimerEnabled) {
    const token = ++photoCaptureToken;
    const { createPhotoCountdown } = await loadPhotoModule();
    if (token !== photoCaptureToken || !self || !world || world.contextLost || !photoMode) return;
    photoCountdownTimer ??= createPhotoCountdown();
    photoCountdownTimer.start({
      onTick: (remaining) => {
        if (photoCountdown) {
          photoCountdown.textContent = String(remaining);
          photoCountdown.hidden = false;
        }
      },
      onComplete: () => {
        hidePhotoCountdown();
        updatePhotoUI();
        void capturePhotoNow(mode);
      },
      onCancel: () => {
        hidePhotoCountdown();
      },
    });
    updatePhotoUI();
    return;
  }
  await capturePhotoNow(mode);
}

function showToast(
  title,
  detail,
  {
    iconId = null,
    actionLabel = null,
    actionAriaLabel = null,
    onAction = null,
    durationMs = 4800,
  } = {},
) {
  eventToast.replaceChildren();
  const hasAction = Boolean(actionLabel && typeof onAction === 'function');
  eventToast.classList.toggle('has-action', hasAction);
  const strong = document.createElement('strong');
  if (iconId) {
    strong.append(...buildLangNodes(segmentText(title)));
  } else {
    strong.append('✦ ', ...buildLangNodes(segmentText(title)));
  }
  const detailNodes = [];
  if (detail) {
    detailNodes.push(' — ', ...buildLangNodes(segmentText(detail)));
  }
  if (hasAction) {
    const copy = document.createElement('span');
    copy.className = 'event-toast-copy';
    if (iconId) {
      copy.append(createVoiceIcon(iconId, 'event-toast-icon'));
    }
    copy.append(strong, ...detailNodes);
    const actionBtn = document.createElement('button');
    actionBtn.type = 'button';
    actionBtn.className = 'event-toast-action';
    actionBtn.textContent = actionLabel;
    if (actionAriaLabel) {
      actionBtn.setAttribute('aria-label', actionAriaLabel);
    }
    actionBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      clearTimeout(toastTimer);
      eventToast.hidden = true;
      eventToast.classList.remove('has-action');
      onAction();
    });
    eventToast.append(copy, actionBtn);
  } else {
    eventToast.append(strong, ...detailNodes);
  }
  eventToast.hidden = false;
  announcer.announcePolite(detail ? `${title} — ${detail}` : title);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    eventToast.hidden = true;
    eventToast.classList.remove('has-action');
  }, durationMs);
}

function setTransitEta(text) {
  if (text === lastEtaText) return;
  lastEtaText = text;
  if (!text) {
    transitEta.hidden = true;
    transitEta.textContent = '';
    announcer.resetKey('transit-eta');
    return;
  }
  transitEta.textContent = text;
  transitEta.hidden = false;
  announcer.announcePolite(text, { dedupeKey: 'transit-eta', throttleMs: 5000 });
}

function setPrompt(action, index = 0, total = action ? 1 : 0) {
  activeAction = action;
  activeActionIndex = action ? index : -1;
  const isTouch = coarsePointer.matches;
  const key = buildPromptRenderKey(action, index, total, {
    isTouch,
    shortcutsEnabled: characterShortcutsEnabled,
    locale: getLocale(),
  });
  if (key === lastPromptKey) return;
  lastPromptKey = key;

  if (!action) {
    promptBar.hidden = true;
    spotAction.hidden = true;
    spotAction.replaceChildren();
    spotCycle.hidden = true;
    spotCycle.removeAttribute('aria-keyshortcuts');
    if (lastPromptAnnouncement !== '') {
      lastPromptAnnouncement = '';
      promptStatus.textContent = '';
    }
    return;
  }
  spotAction.replaceChildren();
  const label = document.createElement('span');
  label.append(...buildLangNodes(action.segments ?? segmentText(action.label)));
  if (characterShortcutsEnabled && !isTouch) {
    const kbd = document.createElement('kbd');
    kbd.textContent = 'E';
    spotAction.append(kbd);
  }
  spotAction.append(label);
  spotAction.hidden = false;

  if (total > 1) {
    spotCycle.replaceChildren();
    const cycleLabel = document.createElement('span');
    cycleLabel.textContent = t('prompt.nextCycle', { index: index + 1, total });
    const cycleIcon = document.createElement('span');
    cycleIcon.setAttribute('aria-hidden', 'true');
    cycleIcon.textContent = '⟳';
    spotCycle.append(cycleLabel, ' ', cycleIcon);
    if (characterShortcutsEnabled && !isTouch) {
      const qKbd = document.createElement('kbd');
      qKbd.textContent = 'Q';
      spotCycle.append(' ', qKbd);
      spotCycle.setAttribute('aria-keyshortcuts', 'q');
    } else {
      spotCycle.removeAttribute('aria-keyshortcuts');
    }
    spotCycle.hidden = false;
  } else {
    spotCycle.hidden = true;
    spotCycle.removeAttribute('aria-keyshortcuts');
  }
  promptBar.hidden = false;

  const nextAnnouncement =
    total > 1
      ? t('prompt.statusOf', { label: action.label, index: index + 1, total })
      : action.label;
  if (nextAnnouncement !== lastPromptAnnouncement) {
    lastPromptAnnouncement = nextAnnouncement;
    promptStatus.textContent = nextAnnouncement;
  }
}

function cycleAction(delta = 1) {
  if (!self || actionCandidates.length < 2) return;
  const count = actionCandidates.length;
  const current = Math.max(activeActionIndex, 0);
  const nextIdx = (((current + delta) % count) + count) % count;
  const next = actionCandidates[nextIdx];
  manualSelectionId = next.id;
  manualSelectionOrigin = { x: self.x, north: self.north };
  setPrompt(next, nextIdx, count);
}

coarsePointer.addEventListener?.('change', () => {
  syncMicModeOptionLabel();
  syncTouchPttUI();
  renderMicStatus();
  if (activeAction) setPrompt(activeAction, activeActionIndex, actionCandidates.length || 1);
});

function checkInteractions() {
  if (!self) return;
  const { x, north, floor } = self;

  // 1. If currently riding a Trolley or Cable Car!
  if (riding) {
    manualSelectionOrigin = null;
    setTransitEta('');
    const pose = world.transit.getRiderPose(riding);
    if (motion.paused) {
      const ridingCandidates = [];
      const nearAction = pose.nearStation
        ? {
            id: 'disembark',
            type: 'disembark',
            label: t('prompt.disembarkAt', { station: localizeStation(pose.nearStation) }),
          }
        : null;
      const nextAction =
        pose.nextStation && pose.nextStation.id !== pose.nearStation?.id
          ? {
              id: 'disembark-next',
              type: 'disembark-next',
              label: t('prompt.teleportToStation', { station: localizeStation(pose.nextStation) }),
            }
          : null;
      if (nearAction && nextAction) {
        if (riding.boardedStationId === pose.nearStation.id) {
          ridingCandidates.push(nextAction, nearAction);
        } else {
          ridingCandidates.push(nearAction, nextAction);
        }
      } else if (nearAction) {
        ridingCandidates.push(nearAction);
      } else if (nextAction) {
        ridingCandidates.push(nextAction);
      } else {
        ridingCandidates.push({
          id: 'disembark',
          type: 'disembark',
          label: t('prompt.teleportToStation', { station: t('transit.nextStationFallback') }),
        });
      }
      const resolved = resolveSelectedAction(ridingCandidates, manualSelectionId);
      if (manualSelectionId && resolved.active?.id !== manualSelectionId) {
        manualSelectionId = null;
      }
      actionCandidates = resolved.candidates;
      setPrompt(resolved.active, resolved.index, resolved.candidates.length);
      world.setMood('outdoor');
      return;
    }
    actionCandidates = [];
    manualSelectionId = null;
    let label;
    if (pose.nearStation) {
      label = t('prompt.disembarkAt', { station: localizeStation(pose.nearStation) });
    } else {
      const nextName = pose.nextStation
        ? localizeStation(pose.nextStation)
        : t('transit.nextStationFallback');
      label = riding.stopRequested
        ? t('prompt.stopRequested', { station: nextName })
        : t('prompt.requestStop', { station: nextName });
    }
    setPrompt({ id: 'disembark', type: 'disembark', label }, 0, 1);
    world.setMood('outdoor');
    return;
  }

  // 2. Check automatic Path Events along EVERY street, terrace, bridge & winding bumpy alley!
  const nowMs = performance.now();
  for (const ev of events) {
    if (Math.hypot(x - ev.x, north - ev.north) <= ev.radius && Math.abs(floor - ev.floor) <= 2.6) {
      const firstTime = !triggeredEvents.has(ev.id);
      const lastAt = eventCooldowns.get(ev.id) ?? -Infinity;
      if (firstTime) {
        triggeredEvents.add(ev.id);
        saveProgress(discoveredSpots, triggeredEvents);
        districtMap?.syncProgress();
        eventCooldowns.set(ev.id, nowMs);
        world.celebrate(ev.effect, x, north, floor);
        if (ev.notes) playNotes(ev.notes);
        else if (ev.effect === 'station_bell') playBell();
        const locEv = localizeEvent(ev);
        showToast(`${locEv.title} (${triggeredEvents.size}/${events.length})`, locEv.detail);
        break;
      } else if (nowMs - lastAt > 42_000) {
        // Re-visiting any street gently replays its magical visual swirl so every walk stays alive!
        eventCooldowns.set(ev.id, nowMs);
        world.celebrate(ev.effect, x, north, floor);
        break;
      }
    }
  }

  // 3. Collect all in-range Landmark Spots (and trigger first-time discovery for nearest)
  const nearSpots = [];
  let nearestSpot = null;
  let spotDist = Infinity;
  for (const s of spots) {
    const d = Math.hypot(x - s.x, north - s.north);
    if (d <= s.radius && Math.abs(floor - s.floor) <= 2.4) {
      nearSpots.push(s);
      if (d < spotDist) {
        spotDist = d;
        nearestSpot = s;
      }
    }
  }
  if (nearestSpot && !discoveredSpots.has(nearestSpot.id)) {
    discoveredSpots.add(nearestSpot.id);
    saveProgress(discoveredSpots, triggeredEvents);
    districtMap?.syncProgress();
    world.celebrate(nearestSpot.event, x, north, floor);
    if (
      nearestSpot.kind === 'shop' ||
      nearestSpot.kind === 'shrine' ||
      nearestSpot.kind === 'concert'
    )
      playNotes();
    const locSpot = localizeSpot(nearestSpot);
    showToast(`${locSpot.name} (${discoveredSpots.size}/${spots.length})`, locSpot.subtitle);
  }

  // Atmospheric mood for Cave & Tunnel
  const mood =
    nearestSpot?.kind === 'cave' || place === 'Cenote Crystal Cave'
      ? 'cave'
      : nearestSpot?.kind === 'tunnel' || place === 'Marigold Vault Tunnel'
        ? 'tunnel'
        : 'outdoor';
  world.setMood(mood);

  // Clear manual cycle pin if the visitor walked away from where they cycled
  if (
    manualSelectionOrigin &&
    Math.hypot(x - manualSelectionOrigin.x, north - manualSelectionOrigin.north) > 3.0
  ) {
    manualSelectionId = null;
    manualSelectionOrigin = null;
  }

  // 4. Collect all in-range interaction candidates (stand, docked board, bench, npc, spot)
  const candidates = [];

  if (sitting) {
    candidates.push({
      id: 'stand',
      type: 'stand',
      label: t('prompt.standUp'),
      x,
      north,
    });
  }

  const platformMatches =
    world.transit.nearestBoardable(x, north, floor, { motionPaused: motion.paused }) ?? [];
  const waitingLabels = [];
  for (const match of platformMatches) {
    if (match.boardable) {
      candidates.push({
        id: match.id,
        type: 'board',
        boardable: match,
        label: match.label,
        x: match.x,
        north: match.north,
      });
    } else {
      if (match.label && !waitingLabels.includes(match.label)) {
        waitingLabels.push(match.label);
      }
      if (match.paused && match.warpTarget && match.warpLabel) {
        candidates.push({
          id: match.id,
          type: 'platform-warp',
          lineId: match.lineId,
          destination: match.warpTarget,
          label: match.warpLabel,
          x: match.x,
          north: match.north,
        });
      }
    }
  }
  setTransitEta(waitingLabels.join(' · '));

  // In-range Benches or Conference Table Chairs (only when not already seated)
  if (!sitting) {
    for (const b of benches) {
      const d = Math.hypot(x - b.x, north - b.north);
      if (d <= 2.45 && Math.abs(floor - b.floor) <= 1.4) {
        const locBench = localizeBench(b);
        candidates.push({
          id: `bench:${b.id}`,
          type: 'bench',
          bench: b,
          label: `${locBench.label} · ${locBench.name}`,
          x: b.x,
          north: b.north,
        });
      }
    }
  }

  // In-range Coco Skeleton NPCs
  const nearNpcs = world.npcs.nearbyNpcs(x, north, floor, 3.6);
  for (const npc of nearNpcs) {
    const locNpc = localizeNpc(npc.def);
    candidates.push({
      id: `npc:${npc.def.id}`,
      type: 'npc',
      npc,
      label: t('prompt.talkTo', { name: locNpc.name, role: locNpc.role }),
      x: npc.x,
      north: npc.north,
    });
  }

  // In-range Interactive Spot Actions
  for (const spot of nearSpots) {
    const locSpot = localizeSpot(spot);
    let label = locSpot.action;
    if (spot.kind === 'fitness' && gymReps > 0)
      label = t('prompt.fitnessReps', { action: locSpot.action, count: gymReps });
    else if (spot.kind === 'shrine' && candlesLit > 0)
      label = t('prompt.candlesLit', { action: locSpot.action, count: candlesLit });
    else if (spot.kind === 'supermarket' && marketSamples > 0)
      label = t('prompt.marketSamples', { action: locSpot.action, count: marketSamples });
    candidates.push({
      id: `spot:${spot.id}`,
      type: 'spot',
      spot,
      label,
      x: spot.x,
      north: spot.north,
    });
  }

  const ranked = rankCandidates(candidates, self, world.yaw, activeAction?.id ?? null);
  const resolved = resolveSelectedAction(ranked, manualSelectionId);
  if (manualSelectionId && resolved.active?.id !== manualSelectionId) {
    manualSelectionId = null;
    manualSelectionOrigin = null;
  }
  actionCandidates = resolved.candidates;
  setPrompt(resolved.active, resolved.index, resolved.candidates.length);
}

function disembarkRider(dest) {
  riding = null;
  world?.setRiding(false);
  manualSelectionId = null;
  manualSelectionOrigin = null;
  lastRideMoveHintAt = -Infinity;
  self.x = dest.x;
  self.north = dest.north;
  self.floor = dest.floor;
  playBell();
  if (socket?.readyState === WebSocket.OPEN) {
    socket.send(
      JSON.stringify({
        type: 'transit',
        mode: 'disembark',
        x: dest.x,
        north: dest.north,
        floor: dest.floor,
        angle: self.angle,
      }),
    );
  }
  showToast(
    t('toast.disembarkTitle', { station: localizeStation(dest) }),
    t('toast.disembarkDetail'),
  );
  updatePlace();
}

function warpToPlatform(dest, lineId) {
  wayfinding?.stopFollowing({ reason: 'transit', silent: true });
  if (sitting) {
    sitting = false;
    world?.setSitting(false);
  }
  manualSelectionId = null;
  manualSelectionOrigin = null;
  navInput.pendingWalk = null;
  dirty = false;
  positionDirty = false;
  lastMove = performance.now();
  self.x = dest.x;
  self.north = dest.north;
  self.floor = dest.floor;
  playBell();
  if (socket?.readyState === WebSocket.OPEN) {
    socket.send(
      JSON.stringify({
        type: 'transit',
        mode: 'warp',
        lineId,
        x: dest.x,
        north: dest.north,
        floor: dest.floor,
        angle: self.angle,
      }),
    );
  }
  showToast(
    t('toast.platformWarpTitle', { station: localizeStation(dest) }),
    t('toast.platformWarpDetail'),
  );
  updatePlace();
  checkInteractions();
}

function triggerInteraction() {
  if (!self || !activeAction) return;
  const act = activeAction;

  if (act.type === 'stand') {
    if (sitting) {
      sitting = false;
      if (self) self.sitting = false;
      world.setSitting(false);
      dirty = true;
    }
    showToast(t('toast.stoodUpTitle'), t('toast.stoodUpDetail'));
    checkInteractions();
    return;
  }

  if (act.type === 'platform-warp' && act.destination) {
    warpToPlatform(act.destination, act.lineId);
    return;
  }

  if (act.type === 'board') {
    const b = act.boardable;
    cancelClickToMove({ clearHover: true });
    wayfinding?.stopFollowing({ reason: 'transit', silent: true });
    if (sitting) dirty = true;
    sitting = false;
    if (self) self.sitting = false;
    world.setSitting(false);
    manualSelectionId = null;
    manualSelectionOrigin = null;
    lastRideMoveHintAt = -Infinity;
    riding = {
      kind: b.kind,
      vehicle: b.vehicle,
      stopRequested: false,
      boardedStationId: b.station?.id ?? null,
    };
    world.setRiding(true);
    playBell();
    world.celebrate('lanterns', self.x, self.north, self.floor);
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'transit', mode: 'board', vehicle: b.vehicle.id }));
    }
    const vehicleName =
      b.kind === 'trolley' ? localizeTrolley(b.vehicle) : localizeCableCar(b.vehicle);
    showToast(
      b.kind === 'trolley'
        ? t('toast.boardTrolleyTitle', { vehicle: vehicleName })
        : t('toast.boardCableCarTitle', { vehicle: vehicleName }),
      motion.paused ? t('toast.boardReducedMotionDetail') : t('toast.boardDetail'),
    );
    checkInteractions();
    return;
  }

  if (act.type === 'disembark-next' && riding) {
    const dest =
      world.transit.getNextStationPlatform(riding) ??
      world.transit.getDisembarkPlatform(riding, { allowFallback: true });
    if (dest) {
      disembarkRider(dest);
      return;
    }
  }

  if (act.type === 'disembark' && riding) {
    const dest = world.transit.getDisembarkPlatform(riding, { allowFallback: motion.paused });
    if (dest) {
      disembarkRider(dest);
      return;
    }
    riding.stopRequested = !riding.stopRequested;
    const pose = world.transit.getRiderPose(riding);
    const nextName = pose.nextStation
      ? localizeStation(pose.nextStation)
      : t('transit.nextStationFallback');
    if (riding.stopRequested) {
      playBell();
      showToast(
        t('toast.stopRequestedTitle'),
        t('toast.stopRequestedDetail', { station: nextName }),
      );
    } else {
      showToast(t('toast.stopCanceledTitle'), t('toast.stopCanceledDetail'));
    }
    checkInteractions();
    return;
  }

  if (act.type === 'bench') {
    cancelClickToMove({ clearHover: true });
    wayfinding?.stopFollowing({ reason: 'sit', silent: true });
    sitting = true;
    if (self) self.sitting = true;
    world.setSitting(true, act.bench.yaw);
    self.angle = act.bench.yaw;
    dirty = true;
    lookController.syncAimMarker();
    districtMap?.syncSelf({ positionChanged: false });
    world.celebrate('lanterns', self.x, self.north, self.floor);
    playNotes([261.63, 329.63, 392.0], 'sine', 0.09, 0.85);
    const locBench = localizeBench(act.bench);
    showToast(locBench.name, t('toast.benchDetail'));
    checkInteractions();
    return;
  }

  if (act.type === 'npc') {
    const speech = world.npcs.talk(act.npc, self.x, self.north);
    if (speech.prop === 'guitar' || speech.sound === 'guitar')
      playNotes([293.66, 369.99, 440.0, 587.33], 'guitar', 0.055, 0.9);
    else if (speech.prop === 'violin' || speech.prop === 'trumpet' || speech.prop === 'accordion')
      playNotes([392.0, 493.88, 587.33, 783.99], 'celesta', 0.06, 0.75);
    else playNotes([440.0, 554.37, 659.25], 'celesta', 0.06, 0.45);
    world.celebrate('petal_whirl', act.npc.x, act.npc.north, act.npc.floor);
    showToast(`${speech.name} (${speech.role})`, speech.text);
    return;
  }

  if (act.type === 'spot') {
    const spot = act.spot;
    const locSpot = localizeSpot(spot);
    if (spot.sit) {
      sitting = !sitting;
      if (self) self.sitting = sitting;
      world.setSitting(sitting);
      dirty = true;
      if (sitting) {
        world.celebrate(spot.event, self.x, self.north, self.floor);
        playNotes([293.66, 369.99, 440.0, 587.33]);
        showToast(
          locSpot.name,
          spot.kind === 'cafe' ? t('toast.cafeSitDetail') : t('toast.restSitDetail'),
        );
      } else {
        showToast(locSpot.name, t('toast.spotStandDetail'));
      }
      checkInteractions();
      return;
    }
    if (spot.kind === 'meeting') {
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'meeting_slide', action: 'next', spotId: spot.id }));
        return;
      }
      const title = world.nextMeetingSlide();
      playBell();
      world.celebrate('meeting_slide', self.x, self.north, self.floor);
      showToast(t('toast.meetingTitle'), t('toast.meetingDetail', { title }));
      return;
    }
    if (spot.kind === 'supermarket') {
      marketSamples += 1;
      playNotes([523.25, 659.25, 783.99, 1046.5], 'sine', 0.05, 0.5);
      world.celebrate('supermarket_chime', self.x, self.north, self.floor);
      showToast(locSpot.name, t('toast.marketDetail', { count: marketSamples }));
      checkInteractions();
      return;
    }
    if (spot.kind === 'fitness') {
      gymReps += 1;
      const milestone = gymReps % 3 === 0;
      if (milestone) world.celebrate('concert_finale', self.x, self.north, self.floor);
      showToast(
        t('toast.fitnessTitle', { count: gymReps }),
        milestone ? t('toast.fitnessMilestone') : t('toast.fitnessContinue'),
      );
      checkInteractions();
      return;
    }
    if (spot.kind === 'shop' || spot.kind === 'concert') {
      playNotes([293.66, 369.99, 440.0, 587.33, 739.99]);
      world.celebrate('concert_finale', self.x, self.north, self.floor);
      showToast(locSpot.name, t('toast.concertDetail'));
      return;
    }
    if (spot.kind === 'shrine') {
      candlesLit += 1;
      playNotes([261.63, 329.63, 392.0, 523.25]);
      world.celebrate('shrine_lanterns', self.x, self.north, self.floor);
      showToast(locSpot.name, t('toast.shrineDetail', { count: candlesLit }));
      checkInteractions();
      return;
    }
    if (spot.kind === 'cave') {
      playNotes([392.0, 493.88, 587.33, 783.99], 'sine', 0.08, 1.1);
      world.celebrate('crystal_shimmer', self.x, self.north, self.floor);
      showToast(locSpot.name, t('toast.caveDetail'));
      return;
    }
    if (spot.kind === 'station') {
      playBell();
      world.celebrate('station_bell', self.x, self.north, self.floor);
      showToast(locSpot.name, t('toast.stationDetail'));
      return;
    }
    world.celebrate(spot.event, self.x, self.north, self.floor);
    showToast(locSpot.name, locSpot.subtitle);
  }
}

let districtMap = null;
let districtMapPromise = null;
let pendingMapOpen = null;

function drawMap() {
  const mapGeometry = buildMapGeometry();
  renderBaseMapPaths(get('map-regions'), mapGeometry);
  const { vbX, vbY, vbW, vbH } = mapGeometry.bounds;
  get('district-plan').setAttribute('viewBox', `${vbX} ${vbY} ${vbW} ${vbH}`);
}

function requestTeleport(payload) {
  if (!self || socket?.readyState !== WebSocket.OPEN) return;
  cancelClickToMove({ clearHover: true });
  socket.send(JSON.stringify({ type: 'teleport', ...payload }));
}

function ensureDistrictMap() {
  if (!hasLocaleData('all')) {
    void loadAllLocaleData()
      .then(() => {
        districtMap?.refreshLocale?.();
      })
      .catch(() => {});
  }
  if (districtMap) return Promise.resolve(districtMap);
  if (!districtMapPromise) {
    districtMapPromise = Promise.all([
      import('./district-map-modal.css'),
      import('./district-map.js'),
    ])
      .then(([, { createDistrictMap, mountDistrictMapModal }]) => {
        districtMapModal = mountDistrictMapModal(hud);
        districtMapOverlay.element = districtMapModal;
        if (getLocale() !== 'en') {
          applyStaticLocale(districtMapModal);
        }
        districtMap = createDistrictMap({
          getSelf: () => self,
          getOthers: () => others,
          isPeerBlocked: (id) => blockedPeers.has(id),
          discoveredSpots,
          triggeredEvents,
          onOpen: () => {
            clearInput();
          },
          onClose: ({ reason }) => {
            if (reason === 'pointer') focusWorld();
          },
          onWaypointReached: (target) => {
            showToast(t('toast.waypointReachedTitle'), target.title);
            announcer.announcePolite(t('wayfinding.arrivedAnnounce', { title: target.title }));
          },
          onWaypointChange: (next) => {
            if (wayfinding) {
              wayfinding.handleWaypointChange(next);
            } else if (next) {
              void ensureWayfinding().then((wf) => wf?.handleWaypointChange(next));
            }
          },
          isFollowingVisitor: (id) => Boolean(wayfinding?.isFollowing(id)),
          onToggleFollow: (id) => {
            void ensureWayfinding().then((wf) => wf?.toggleFollow(id));
          },
          onTeleport: requestTeleport,
          announcer,
        });
        districtMap.syncProgress();
        districtMap.syncVisitors();
        if (self) districtMap.syncSelf();
        if (pendingMapOpen !== null) {
          const openOptions = pendingMapOpen;
          pendingMapOpen = null;
          if (self) {
            districtMap.open(openOptions);
          }
        }
        return districtMap;
      })
      .catch((error) => {
        districtMapPromise = null;
        if (pendingMapOpen !== null) {
          pendingMapOpen = null;
          if (districtMapModal) districtMapModal.hidden = true;
        }
        console.error('Could not load district map:', error);
        return null;
      });
  }
  return districtMapPromise;
}

const lookController = createLookController({
  getSelf: () => self,
  getWorld: () => world,
  hud,
  mapAim,
  onHeadingChanged: () => {
    dirty = true;
    districtMap?.syncSelf({ positionChanged: false });
  },
});

const overlayManager = createHudOverlayManager({
  doc: document,
  canvas,
  focusWorld,
  releaseLook,
});

const photoModeController = createPhotoModeController({
  doc: document,
  canvas,
  trigger: audioSettingsSummary,
  photoBar,
  primaryFocus: photoShutter,
  fallbackFocus: [photoTimerToggle, photoCopy, photoViewToggle, photoSelfieToggle, photoExit],
  overlayManager,
  canEnter: () => Boolean(self),
  focusWorld,
  releaseLook,
  onStateChange: (active) => {
    photoMode = active;
    if (!photoMode) {
      cancelPhotoCountdown();
      photoZoomFov = PHOTO_FOV_DEFAULT;
      world?.resetPhotoFov?.();
      syncPhotoZoomUI(PHOTO_FOV_DEFAULT);
      if (world?.selfieOrbit) {
        world.setSelfieOrbit(false);
        updateCameraUI();
      }
    } else {
      void loadPhotoModule();
    }
    document.body.classList.toggle('photo-mode', photoMode);
    wayfinding?.setPhotoMode?.(photoMode);
    syncVoiceRangeHalo();
    updatePhotoUI();
  },
  onAnnounce: (active) => {
    if (active) {
      showToast(t('photo.toastEnterTitle'), t('photo.toastEnterDetail'));
    } else {
      showToast(t('photo.toastExitTitle'), t('photo.toastExitDetail'));
    }
  },
});

overlayManager.register('room-switcher', {
  element: hudRoomSwitcher,
  trigger: hudRoomSummary,
  fallbackTrigger: audioSettingsSummary,
  isDetails: true,
  onOpen: () => {
    void ensureHudRoomSwitcher().then((ctrl) => {
      if (!ctrl?.isSwitching()) ctrl?.clearError();
      ctrl?.render();
    });
    startOccupancyPolling({ immediate: true });
  },
  onClose: () => {
    stopOccupancyPolling();
    if (!hudRoomController?.isSwitching()) hudRoomController?.clearError();
  },
});

const soloBannerController = createSoloBannerController({
  element: soloWelcomeBanner,
});

overlayManager.register('presence', {
  element: presenceCard,
  trigger: presenceSummary,
  isDetails: true,
  onOpen: () => {
    if (rosterAreasDirty) {
      if (rosterRefreshTimer) {
        clearTimeout(rosterRefreshTimer);
        rosterRefreshTimer = null;
      }
      refreshRosterAreas();
    }
  },
  onClose: () => {
    clearRosterSearch();
  },
});

overlayManager.register('audio-settings', {
  element: audioSettings,
  trigger: audioSettingsSummary,
  isDetails: true,
  onOpen: () => {
    micLevelRenderer.flush();
    void refreshAudioDevices();
  },
  onClose: () => {
    voice?.stopTest();
    renderMicLevel(0, { force: true });
  },
});

createSettingsTabsController({
  initialTab: 'general',
  tabs: [
    { id: 'general', button: settingsTabGeneral, panel: settingsPanelGeneral },
    { id: 'audio', button: settingsTabAudio, panel: settingsPanelAudio },
    { id: 'display', button: settingsTabDisplay, panel: settingsPanelDisplay },
  ],
});

overlayManager.register('nav-pad', {
  element: navPad,
  trigger: navPadToggle,
  fallbackTrigger: audioSettingsSummary,
  isOpen: () => !navPad.hidden,
  open: (options) => {
    navPad.hidden = false;
    navPadToggle.setAttribute('aria-expanded', 'true');
    if (options?.reason === 'keyboard') {
      navPadClose.focus({ preventScroll: true });
    }
  },
  close: () => {
    navPad.hidden = true;
    navPadToggle.setAttribute('aria-expanded', 'false');
    releasePadHolds();
    if (coarsePointer.matches && navInput.touchMode === 'pad') {
      syncTouchModeUI('joystick');
    }
  },
});

const districtMapOverlay = overlayManager.register('district-map', {
  element: null,
  trigger: mapToggle,
  triggers: [mapToggle, routeCard],
  pausesWorldRender: true,
  isOpen: () => Boolean(districtMap?.isOpen()) || pendingMapOpen !== null,
  open: (options) => {
    if (districtMap) {
      districtMap.open(options);
    } else if (self) {
      pendingMapOpen = options ?? {};
      clearInput();
      void ensureDistrictMap();
    }
  },
  close: (options) => {
    pendingMapOpen = null;
    if (districtMap) {
      districtMap.close(options);
    } else if (districtMapModal) {
      districtMapModal.hidden = true;
    }
  },
});

function isControlsHelpOpen() {
  return Boolean(
    (controlsHelp?.modal && !controlsHelp.modal.hidden) || pendingControlsHelpOpen !== null,
  );
}

function ensureControlsHelp() {
  if (controlsHelp) return Promise.resolve(controlsHelp);
  if (!controlsHelpPromise) {
    controlsHelpPromise = Promise.all([
      import('./controls-help-modal.css'),
      import('./controls-help-modal.js'),
    ])
      .then(([, { createControlsHelpModal }]) => {
        controlsHelp = createControlsHelpModal({
          container: hud,
          isOpen: isControlsHelpOpen,
          onClose: (reason) => overlayManager.close('controls-help', { reason }),
          wireFocusTrap,
        });
        controlsHelpOverlay.element = controlsHelp.modal;
        if (getLocale() !== 'en') {
          applyStaticLocale(controlsHelp.modal);
        }
        if (pendingControlsHelpOpen !== null) {
          const { tab } = pendingControlsHelpOpen;
          pendingControlsHelpOpen = null;
          controlsHelp.open(tab);
          controlsHelpToggle.setAttribute('aria-expanded', 'true');
        }
        return controlsHelp;
      })
      .catch((error) => {
        controlsHelpPromise = null;
        pendingControlsHelpOpen = null;
        controlsHelpToggle.setAttribute('aria-expanded', 'false');
        console.error('Could not load controls help:', error);
        return null;
      });
  }
  return controlsHelpPromise;
}

const controlsHelpOverlay = overlayManager.register('controls-help', {
  element: null,
  trigger: audioSettingsSummary,
  triggers: [audioSettingsSummary, controlsHelpToggle],
  pausesWorldRender: true,
  isOpen: isControlsHelpOpen,
  open: ({ tab } = {}) => {
    clearInput();
    const resolvedTab = tab ?? (coarsePointer.matches ? 'touch' : 'keyboard');
    if (controlsHelp) {
      controlsHelp.open(resolvedTab);
      controlsHelpToggle.setAttribute('aria-expanded', 'true');
    } else {
      pendingControlsHelpOpen = { tab: resolvedTab };
      controlsHelpToggle.setAttribute('aria-expanded', 'true');
      void ensureControlsHelp();
    }
  },
  close: () => {
    pendingControlsHelpOpen = null;
    if (controlsHelp) controlsHelp.close();
    controlsHelpToggle.setAttribute('aria-expanded', 'false');
  },
});

controlsHelpToggle.addEventListener('click', (event) => {
  event.stopPropagation();
  overlayManager.open('controls-help', { opener: audioSettingsSummary });
});

document.addEventListener('pointerdown', (event) => {
  if (!self) return;
  overlayManager.handlePointerDown(event);
});

routeCard.addEventListener('click', () =>
  overlayManager.open('district-map', { opener: mapToggle }),
);

function areaFor(player, own = false) {
  if (own && riding && place) return place;
  const area = districtOf(player.x, player.north, player.floor);
  return area === 'Land of the Dead'
    ? t('hud.brandTitle')
    : localizeRegion(area).location || t('hud.exploringDistrict');
}

function ensureWayfinding() {
  if (wayfinding) return Promise.resolve(wayfinding);
  if (!wayfindingPromise) {
    wayfindingPromise = import('./wayfinding.js')
      .then(({ createWayfindingController }) => {
        wayfinding = createWayfindingController({
          getSelf: () => self,
          getOthers: () => others,
          blockedPeers,
          getWorld: () => world,
          getDistrictMap: () => districtMap,
          ensureDistrictMap,
          isPhotoMode: () => photoMode,
          isRiding: () => Boolean(riding),
          isSitting: () => sitting,
          clearSitting: () => {
            if (sitting) dirty = true;
            sitting = false;
            if (self) self.sitting = false;
            world.setSitting(false);
          },
          areaFor,
          showToast,
          announcer,
          requestTeleport,
          onFollowUIUpdate: () => {
            for (const [id, row] of rosterRows) {
              const peer = id === self?.id ? self : others.get(id);
              if (peer) updateRosterRowVoice(row, peer);
            }
          },
          onAngleChanged: (nextYaw) => {
            if (self && self.angle !== nextYaw) {
              self.angle = nextYaw;
              dirty = true;
            }
          },
          onPlaceUpdate: updatePlace,
        });
        return wayfinding;
      })
      .catch((error) => {
        wayfindingPromise = null;
        console.error('Could not load wayfinding:', error);
        return null;
      });
  }
  return wayfindingPromise;
}

function locateVisitor(id) {
  if (wayfinding) {
    wayfinding.locateVisitor(id);
  } else {
    void ensureWayfinding().then((wf) => wf?.locateVisitor(id));
  }
}

function toggleFollowVisitor(id) {
  cancelClickToMove({ clearHover: true });
  if (wayfinding) {
    wayfinding.toggleFollow(id);
  } else {
    void ensureWayfinding().then((wf) => wf?.toggleFollow(id));
  }
}

function presenceLabelFor(effective) {
  return t(`presence.${effective === 'afk' ? 'afk' : normalizePresenceStatus(effective)}`);
}

function updateStatusPickerUI() {
  const status = normalizePresenceStatus(self?.status);
  const afk = Boolean(self?.afk);
  const effective = resolveEffectivePresence(status, afk);
  const label = presenceLabelFor(effective);
  syncPresenceSummary(
    presenceDot,
    presenceStatusPill,
    presenceStatusSr,
    effective,
    label,
    t('presence.badgeAria', { status: label }),
  );
  for (const btn of statusPickerButtons) {
    const active = btn.dataset.status === status;
    btn.setAttribute('aria-pressed', String(active));
    btn.classList.toggle('is-active', active);
  }
}

function updateRosterRowPresence(row, player) {
  const effective = resolveEffectivePresence(player.status, player.afk);
  row.item.dataset.presence = effective;
  if (row.dot) row.dot.dataset.presence = effective;
  if (!row.presenceBadge) return;
  const label = effective === 'active' ? '' : presenceLabelFor(effective);
  syncPresenceBadge(
    row.presenceBadge,
    effective,
    label,
    label ? t('presence.badgeAria', { status: label }) : '',
  );
}

function updateRosterRowVoiceState(row, player) {
  return syncRosterRowVoiceState({
    row,
    player,
    self,
    blockedPeers,
    voice,
    t,
  });
}

let activeVoiceRangeSnapshot = null;

function getRosterLocaleKey() {
  const currentLocale = getLocale();
  return `${currentLocale}:${hasLocaleMessages(currentLocale) ? 1 : 0}:${hasLocaleData(currentLocale) ? 1 : 0}`;
}

function updateRosterRowRange(row, player, precomputedRange = undefined) {
  const range = syncRosterRowRange({
    row,
    player,
    self,
    blockedPeers,
    t,
    locale: getRosterLocaleKey(),
    range: precomputedRange,
  });
  syncRosterRowVoiceState({
    row,
    player,
    self,
    blockedPeers,
    voice,
    t,
    range,
  });
}

function updateRosterRowVoice(row, player) {
  const own = Boolean(self && self.id === player.id);
  const availability = projectVisitorAvailability(player, { own, blockedPeers });
  const { blocked, quiet, canLocate, canFollow, canJump, canMessage, canRing } = availability;
  const rosterLocaleKey = getRosterLocaleKey();
  const refreshStatic = row.staticLocale !== rosterLocaleKey || row.staticName !== player.name;
  const range = syncRosterRowRange({
    row,
    player,
    self,
    blockedPeers,
    t,
    locale: rosterLocaleKey,
    range: activeVoiceRangeSnapshot?.get(player.id),
  });
  const { state } = syncRosterRowVoiceState({
    row,
    player,
    self,
    blockedPeers,
    voice,
    t,
    range,
  });
  const blockedStr = String(blocked);
  if (row.item.dataset.blocked !== blockedStr) row.item.dataset.blocked = blockedStr;
  const quietStr = String(quiet);
  if (row.item.dataset.quiet !== quietStr) row.item.dataset.quiet = quietStr;
  const handRaised = Boolean(player.handRaised) && !blocked;
  const handRaisedStr = String(handRaised);
  if (row.item.dataset.handRaised !== handRaisedStr) row.item.dataset.handRaised = handRaisedStr;
  if (row.handBadge) {
    row.handBadge.hidden = !handRaised;
    if (refreshStatic && row.handBadgeText) {
      row.handBadgeText.textContent = t('roster.handRaisedBadge');
    }
  }
  if (row.quietBadge) {
    row.quietBadge.hidden = !quiet || blocked;
    if (refreshStatic && row.quietBadgeText) row.quietBadgeText.textContent = t('hud.quietBadge');
  }
  if (row.blockedBadge) {
    row.blockedBadge.hidden = !blocked;
    if (refreshStatic) row.blockedBadge.textContent = t('roster.blockedBadge');
  }
  if (row.socialActionsRow) {
    row.socialActionsRow.hidden = blocked;
  }
  if (row.quietNote) {
    row.quietNote.hidden = !quiet || blocked;
    if (refreshStatic) row.quietNote.textContent = t('quiet.unavailableTitle');
  }
  if (row.muteButton) {
    const muteAria = t('hud.mutePeerAria', { name: player.name });
    row.muteButton.hidden = blocked;
    syncToggleButton(row.muteButton, {
      pressed: state.muted,
      label: row.muteLabel ? t('hud.mutePeer') : undefined,
      labelEl: row.muteLabel,
      ariaLabel: muteAria,
      title: muteAria,
    });
  }
  if (row.blockButton) {
    const blockAria = t('roster.blockAria', { name: player.name });
    syncToggleButton(row.blockButton, {
      pressed: blocked,
      label: t('roster.block'),
      ariaLabel: blockAria,
      title: blockAria,
    });
  }
  if (row.locateBtn) {
    row.locateBtn.hidden = !canLocate;
    if (refreshStatic) {
      row.locateBtn.textContent = t('hud.locate');
      row.locateBtn.setAttribute('aria-label', t('hud.locateAria', { name: player.name }));
    }
  }
  const followingPeer = Boolean(!own && wayfinding?.isFollowing(player.id));
  row.item.dataset.following = String(followingPeer);
  if (row.followBtn) {
    row.followBtn.hidden = !canLocate;
    row.followBtn.disabled = !canFollow && !followingPeer;
    row.followBtn.setAttribute('aria-pressed', String(followingPeer));
    row.followBtn.textContent = followingPeer ? t('follow.active') : t('follow.action');
    if (quiet && !blocked && !followingPeer) {
      row.followBtn.title = t('quiet.unavailableTitle');
      row.followBtn.setAttribute('aria-label', t('follow.actionQuietAria', { name: player.name }));
    } else {
      row.followBtn.removeAttribute('title');
      row.followBtn.setAttribute(
        'aria-label',
        followingPeer
          ? t('follow.activeAria', { name: player.name })
          : t('follow.actionAria', { name: player.name }),
      );
    }
  }
  if (row.jumpBtn) {
    row.jumpBtn.hidden = blocked;
    row.jumpBtn.disabled = !canJump;
    if (refreshStatic) row.jumpBtn.textContent = t('teleport.jumpTo');
    if (quiet && !blocked) {
      row.jumpBtn.title = t('quiet.unavailableTitle');
      row.jumpBtn.setAttribute('aria-label', t('teleport.jumpToQuietAria', { name: player.name }));
    } else {
      row.jumpBtn.removeAttribute('title');
      row.jumpBtn.setAttribute('aria-label', t('teleport.jumpToAria', { name: player.name }));
    }
  }
  if (row.messageBtn) {
    row.messageBtn.hidden = blocked;
    row.messageBtn.disabled = !canMessage;
    if (refreshStatic) row.messageBtn.textContent = t('roster.message');
    if (quiet && !blocked) {
      row.messageBtn.title = t('quiet.unavailableTitle');
      row.messageBtn.setAttribute(
        'aria-label',
        t('roster.messageQuietAria', { name: player.name }),
      );
    } else {
      row.messageBtn.removeAttribute('title');
      row.messageBtn.setAttribute('aria-label', t('roster.messageAria', { name: player.name }));
    }
  }
  if (row.ringBtn) {
    row.ringBtn.hidden = blocked;
    row.ringBtn.disabled = !canRing;
    if (refreshStatic && row.ringLabel) row.ringLabel.textContent = t('roster.ring');
    if (quiet && !blocked) {
      row.ringBtn.title = t('quiet.unavailableTitle');
      row.ringBtn.setAttribute('aria-label', t('roster.ringQuietAria', { name: player.name }));
    } else {
      row.ringBtn.removeAttribute('title');
      row.ringBtn.setAttribute('aria-label', t('roster.ringAria', { name: player.name }));
    }
  }
  if (row.volumeRow && row.volumeSlider && row.volumeValue && row.volumeReset) {
    row.volumeRow.hidden = blocked;
    const savedLevel = voice?.getPeerVolume?.(player.id) ?? 1;
    const savedPercent = Math.round(Math.max(0, Math.min(2, savedLevel)) * 100);
    const displayPercent = state.muted ? 0 : savedPercent;
    row.volumeSlider.value = String(displayPercent);
    row.volumeSlider.style.setProperty('--volume-pct', `${displayPercent / 2}%`);
    row.volumeSlider.setAttribute('aria-valuetext', `${displayPercent}%`);
    row.volumeValue.textContent = `${displayPercent}%`;
    if (refreshStatic) {
      row.volumeSlider.setAttribute('aria-label', t('roster.volumeAria', { name: player.name }));
      row.volumeReset.textContent = t('roster.volumeReset');
      const resetAria = t('roster.volumeResetAria', { name: player.name });
      row.volumeReset.setAttribute('aria-label', resetAria);
      row.volumeReset.title = resetAria;
    }
    row.volumeReset.disabled = !state.muted && displayPercent === 100;
  }
  if (refreshStatic) {
    row.staticLocale = rosterLocaleKey;
    row.staticName = player.name;
  }
}

function syncVisitorMute(id) {
  const peer = others.get(id);
  if (!peer) return;
  const blocked = blockedPeers.has(id);
  const muted = Boolean(voice?.isPeerMuted?.(id)) || blocked;
  world.setVoice(id, {
    mic: Boolean(peer.mic),
    speaking: Boolean(peer.speaking && !blocked),
    muted,
  });
  const row = rosterRows.get(id);
  if (row) updateRosterRowVoice(row, peer);
}

function visitorRow(player, own) {
  const item = document.createElement('li');
  item.dataset.id = player.id;
  item.dataset.playerId = player.id;
  if (own) item.dataset.own = 'true';

  const mainRow = document.createElement('div');
  mainRow.className = 'roster-main';

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'roster-btn';
  const dot = document.createElement('span');
  dot.className = 'roster-dot';
  dot.style.setProperty('--avatar-color', player.color);
  const info = document.createElement('span');
  info.className = 'roster-info';
  const nameRow = document.createElement('span');
  nameRow.className = 'roster-name-row';
  const nameEl = document.createElement('span');
  nameEl.className = 'roster-name';
  nameEl.textContent = `${player.name}${own ? t('hud.youSuffix') : ''}`;
  const presenceBadge = document.createElement('span');
  presenceBadge.className = 'presence-badge';
  presenceBadge.hidden = true;
  nameRow.append(nameEl, presenceBadge);

  let blockedBadge = null;
  if (!own) {
    blockedBadge = document.createElement('span');
    blockedBadge.className = 'roster-blocked-badge';
    blockedBadge.textContent = t('roster.blockedBadge');
    blockedBadge.hidden = true;
    nameRow.append(blockedBadge);
  }
  const areaEl = document.createElement('span');
  areaEl.className = 'roster-district';
  areaEl.textContent = areaFor(player, own);
  info.append(nameRow, areaEl);
  btn.append(dot, info);
  btn.addEventListener('click', () => {
    overlayManager.open('district-map', {
      focusVisitorId: own || blockedPeers.has(player.id) ? null : player.id,
      tab: 'visitors',
      opener: mapToggle,
    });
  });

  const handBadge = document.createElement('span');
  handBadge.className = 'roster-hand-badge';
  handBadge.hidden = !player.handRaised;
  const handBadgeText = document.createElement('span');
  handBadgeText.textContent = t('roster.handRaisedBadge');
  handBadge.append(createVoiceIcon('icon-hand', 'roster-hand-icon'), handBadgeText);

  const quietBadge = document.createElement('span');
  quietBadge.className = 'roster-quiet-badge';
  quietBadge.hidden = true;
  const quietBadgeText = document.createElement('span');
  quietBadgeText.textContent = t('hud.quietBadge');
  quietBadge.append(createVoiceIcon('icon-quiet', 'roster-quiet-icon'), quietBadgeText);

  let rangeBadge = null;
  if (!own) {
    rangeBadge = document.createElement('span');
    rangeBadge.className = 'roster-range-badge';
    rangeBadge.hidden = true;
  }

  const voiceBadge = document.createElement('span');
  voiceBadge.className = 'roster-voice';
  voiceBadge.append(...createVoiceIconGroup());

  if (rangeBadge) {
    mainRow.append(btn, handBadge, quietBadge, rangeBadge, voiceBadge);
  } else {
    mainRow.append(btn, handBadge, quietBadge, voiceBadge);
  }
  item.append(mainRow);

  let socialActionsRow = null;
  let quietNote = null;
  let safetyActionsRow = null;
  let muteButton = null;
  let muteLabel = null;
  let blockButton = null;
  let locateBtn = null;
  let followBtn = null;
  let jumpBtn = null;
  let messageBtn = null;
  let ringBtn = null;
  let ringLabel = null;
  let volumeRow = null;
  let volumeSlider = null;
  let volumeValue = null;
  let volumeReset = null;
  if (!own) {
    const actions = document.createElement('div');
    actions.className = 'roster-actions';

    socialActionsRow = document.createElement('div');
    socialActionsRow.className = 'roster-actions-social';

    locateBtn = document.createElement('button');
    locateBtn.type = 'button';
    locateBtn.className = 'roster-action roster-locate';
    locateBtn.textContent = t('hud.locate');
    locateBtn.setAttribute('aria-label', t('hud.locateAria', { name: player.name }));
    locateBtn.addEventListener('click', () => locateVisitor(player.id));

    followBtn = document.createElement('button');
    followBtn.type = 'button';
    followBtn.className = 'roster-action roster-follow';
    followBtn.setAttribute('aria-pressed', 'false');
    followBtn.textContent = t('follow.action');
    followBtn.setAttribute('aria-label', t('follow.actionAria', { name: player.name }));
    followBtn.addEventListener('click', () => {
      const live = others.get(player.id);
      if (
        !wayfinding?.isFollowing(player.id) &&
        (!live || !projectVisitorAvailability(live, { blockedPeers }).canFollow)
      ) {
        return;
      }
      toggleFollowVisitor(player.id);
    });

    jumpBtn = document.createElement('button');
    jumpBtn.type = 'button';
    jumpBtn.className = 'roster-action roster-jump';
    jumpBtn.textContent = t('teleport.jumpTo');
    jumpBtn.setAttribute('aria-label', t('teleport.jumpToAria', { name: player.name }));
    jumpBtn.addEventListener('click', () => {
      const live = others.get(player.id);
      if (!live || !projectVisitorAvailability(live, { blockedPeers }).canJump) return;
      if (roster.closest('details')) roster.closest('details').open = false;
      requestTeleport({ targetType: 'player', playerId: player.id });
    });

    messageBtn = document.createElement('button');
    messageBtn.type = 'button';
    messageBtn.className = 'roster-action roster-message';
    messageBtn.textContent = t('roster.message');
    messageBtn.setAttribute('aria-label', t('roster.messageAria', { name: player.name }));
    messageBtn.addEventListener('click', () => startDirectMessage(player.id));

    ringBtn = document.createElement('button');
    ringBtn.type = 'button';
    ringBtn.className = 'roster-action roster-ring';
    const ringIcon = createVoiceIcon('icon-bell', 'roster-ring-icon');
    ringLabel = document.createElement('span');
    ringLabel.className = 'roster-ring-label';
    ringLabel.textContent = t('roster.ring');
    ringBtn.append(ringIcon, ringLabel);
    ringBtn.setAttribute('aria-label', t('roster.ringAria', { name: player.name }));
    ringBtn.addEventListener('click', () => requestRing(player.id));

    socialActionsRow.append(locateBtn, followBtn, jumpBtn, messageBtn, ringBtn);

    quietNote = document.createElement('p');
    quietNote.className = 'roster-quiet-note';
    quietNote.hidden = true;

    safetyActionsRow = document.createElement('div');
    safetyActionsRow.className = 'roster-actions-safety';

    muteButton = document.createElement('button');
    muteButton.type = 'button';
    muteButton.className = 'roster-action roster-mute';
    const muteIcon = createVoiceIcon('icon-mic-muted', 'roster-mute-icon');
    muteLabel = document.createElement('span');
    muteLabel.className = 'roster-mute-label';
    muteButton.append(muteIcon, muteLabel);
    muteButton.addEventListener('click', () => {
      voice?.togglePeerMuted?.(player.id);
      syncVisitorMute(player.id);
    });

    blockButton = document.createElement('button');
    blockButton.type = 'button';
    blockButton.className = 'roster-action roster-block';
    blockButton.addEventListener('click', () => {
      setPeerBlocked(player.id, !blockedPeers.has(player.id));
    });

    safetyActionsRow.append(muteButton, blockButton);
    actions.append(socialActionsRow, quietNote, safetyActionsRow);
    item.append(actions);

    volumeRow = document.createElement('div');
    volumeRow.className = 'roster-volume';

    const volumeIcon = createVoiceIcon('icon-voice', 'roster-volume-icon');

    const volumeTrack = document.createElement('div');
    volumeTrack.className = 'roster-volume-track';
    const volumeTick = document.createElement('span');
    volumeTick.className = 'roster-volume-tick';
    volumeTick.setAttribute('aria-hidden', 'true');

    volumeSlider = document.createElement('input');
    volumeSlider.type = 'range';
    volumeSlider.className = 'roster-volume-slider';
    volumeSlider.min = '0';
    volumeSlider.max = '200';
    volumeSlider.step = '5';
    volumeSlider.value = '100';
    volumeSlider.setAttribute('aria-label', t('roster.volumeAria', { name: player.name }));
    volumeSlider.setAttribute('aria-valuetext', '100%');
    volumeTrack.append(volumeTick, volumeSlider);

    volumeValue = document.createElement('output');
    volumeValue.className = 'roster-volume-value';
    volumeValue.textContent = '100%';

    volumeReset = document.createElement('button');
    volumeReset.type = 'button';
    volumeReset.className = 'roster-volume-reset';
    volumeReset.textContent = t('roster.volumeReset');
    volumeReset.setAttribute('aria-label', t('roster.volumeResetAria', { name: player.name }));

    volumeRow.append(volumeIcon, volumeTrack, volumeValue, volumeReset);
    item.append(volumeRow);
  }
  const row = {
    item,
    dot,
    nameEl,
    presenceBadge,
    areaEl,
    voiceBadge,
    rangeBadge,
    handBadge,
    handBadgeText,
    quietBadge,
    quietBadgeText,
    blockedBadge,
    socialActionsRow,
    quietNote,
    safetyActionsRow,
    muteButton,
    muteLabel,
    blockButton,
    locateBtn,
    followBtn,
    jumpBtn,
    messageBtn,
    ringBtn,
    ringLabel,
    volumeRow,
    volumeSlider,
    volumeValue,
    volumeReset,
  };
  if (volumeSlider && volumeReset) {
    volumeSlider.addEventListener('input', () => {
      const percent = Math.max(0, Math.min(200, Math.round(Number(volumeSlider.value) || 0)));
      voice?.setPeerVolume?.(player.id, percent / 100);
      if (percent > 0 && voice?.isPeerMuted?.(player.id)) {
        voice.setPeerMuted(player.id, false);
        syncVisitorMute(player.id);
      } else {
        updateRosterRowVoice(row, others.get(player.id) ?? player);
      }
    });
    volumeReset.addEventListener('click', () => {
      voice?.setPeerVolume?.(player.id, 1);
      if (voice?.isPeerMuted?.(player.id)) {
        voice.setPeerMuted(player.id, false);
        syncVisitorMute(player.id);
      } else {
        updateRosterRowVoice(row, others.get(player.id) ?? player);
      }
    });
  }
  updateRosterRowVoice(row, player);
  updateRosterRowPresence(row, player);
  return row;
}

function updateRosterRowArea(player, own = false, resolvedArea = undefined) {
  const row = rosterRows.get(player.id);
  if (!row) return;
  const nextArea = resolvedArea ?? areaFor(player, own);
  if (row.areaEl.textContent !== nextArea) row.areaEl.textContent = nextArea;
}

let rosterQuery = '';

const rosterInRangeHeading = document.createElement('li');
rosterInRangeHeading.className = 'roster-group-header';
rosterInRangeHeading.dataset.rosterGroup = 'in-range';
rosterInRangeHeading.setAttribute('role', 'presentation');
rosterInRangeHeading.hidden = true;

const rosterOutOfRangeHeading = document.createElement('li');
rosterOutOfRangeHeading.className = 'roster-group-header';
rosterOutOfRangeHeading.dataset.rosterGroup = 'out-of-range';
rosterOutOfRangeHeading.setAttribute('role', 'presentation');
rosterOutOfRangeHeading.hidden = true;

function syncRosterGroups({ rangeByPeer = null } = {}) {
  const selfRow = self ? rosterRows.get(self.id) : null;
  const { inRange, outOfRange } = classifyRosterVoiceGroups(self, others, {
    blockedPeers,
    rangeByPeer,
    quantizeMetres: true,
  });

  let visibleInRange = 0;
  for (const entry of inRange) {
    const row = rosterRows.get(entry.player.id);
    if (row && !row.item.hidden) visibleInRange += 1;
  }
  let visibleOutOfRange = 0;
  for (const entry of outOfRange) {
    const row = rosterRows.get(entry.player.id);
    if (row && !row.item.hidden) visibleOutOfRange += 1;
  }

  const inRangeHidden = visibleInRange === 0;
  if (rosterInRangeHeading.hidden !== inRangeHidden) {
    rosterInRangeHeading.hidden = inRangeHidden;
  }
  const inRangeText = t('roster.inVoiceRangeHeading', { count: visibleInRange });
  if (rosterInRangeHeading.textContent !== inRangeText) {
    rosterInRangeHeading.textContent = inRangeText;
  }
  const outOfRangeHidden = visibleOutOfRange === 0;
  if (rosterOutOfRangeHeading.hidden !== outOfRangeHidden) {
    rosterOutOfRangeHeading.hidden = outOfRangeHidden;
  }
  const outOfRangeText = t('roster.outOfRangeHeading', { count: visibleOutOfRange });
  if (rosterOutOfRangeHeading.textContent !== outOfRangeText) {
    rosterOutOfRangeHeading.textContent = outOfRangeText;
  }

  const desired = [];
  if (selfRow) desired.push(selfRow.item);
  if (inRange.length > 0) {
    desired.push(rosterInRangeHeading);
    for (const entry of inRange) {
      const row = rosterRows.get(entry.player.id);
      if (row) desired.push(row.item);
    }
  } else if (rosterInRangeHeading.parentNode) {
    rosterInRangeHeading.remove();
  }
  if (outOfRange.length > 0) {
    desired.push(rosterOutOfRangeHeading);
    for (const entry of outOfRange) {
      const row = rosterRows.get(entry.player.id);
      if (row) desired.push(row.item);
    }
  } else if (rosterOutOfRangeHeading.parentNode) {
    rosterOutOfRangeHeading.remove();
  }

  reconcileChildren(roster, desired, document);
}

function applyRosterFilter() {
  return applyRosterFilterState({
    state: rosterFilterState,
    query: rosterQuery,
    rosterRows,
    self,
    others,
    districtOf,
    localizeRegion,
    rosterSearchClear,
    rosterEmpty,
    rosterSoloEmpty,
    onFilterChanged: activeVoiceRangeSnapshot ? null : syncRosterGroups,
  });
}

const rosterSearchController = createSearchFieldController({
  input: rosterSearchInput,
  clearBtn: rosterSearchClear,
  announcer,
  dedupeKey: 'roster-search',
  onFocus: clearInput,
  onQueryChange: (nextValue) => {
    rosterQuery = nextValue;
    return applyRosterFilter();
  },
  formatStatus: ({ count, cleared }) => {
    if (cleared) {
      return count === 1
        ? t('roster.searchClearedSingular')
        : t('roster.searchClearedPlural', { count });
    }
    if (count === 0) return t('roster.noMatches');
    return count === 1
      ? t('roster.searchResultsSingular')
      : t('roster.searchResultsPlural', { count });
  },
});

function clearRosterSearch() {
  rosterSearchController.clear({ focusInput: false, announce: false });
}

function refreshRosterAreas() {
  rosterRefreshTimer = null;
  lastRosterRefresh = performance.now();
  if (!presenceCard?.open) {
    rosterAreasDirty = true;
    renderChatScope();
    if (micState === 'on' || micState === 'standby') {
      renderMicStatus({ announce: false });
    }
    return;
  }
  rosterAreasDirty = false;
  if (self) updateRosterRowArea(self, true);
  const rangeByPeer = new Map();
  let inRangeCount = 0;
  activeVoiceRangeSnapshot = rangeByPeer;
  try {
    for (const player of others.values()) {
      updateRosterRowArea(player, false);
      const range = computePeerVoiceRange(self, player);
      rangeByPeer.set(player.id, range);
      if (range.inRange && !blockedPeers.has(player.id)) inRangeCount += 1;
      const row = rosterRows.get(player.id);
      if (row) updateRosterRowRange(row, player, range);
    }
    applyRosterFilter();
  } finally {
    activeVoiceRangeSnapshot = null;
  }
  syncRosterGroups({ rangeByPeer });
  renderChatScope();
  if (micState === 'on' || micState === 'standby') {
    renderMicStatus({ announce: false, inRangeCount });
  }
}

function scheduleRosterRefresh() {
  if (!presenceCard?.open && micState !== 'on' && micState !== 'standby' && chatBody.hidden) {
    rosterAreasDirty = true;
    return;
  }
  const now = performance.now();
  const elapsed = now - lastRosterRefresh;
  if (elapsed >= ROSTER_REFRESH_MS) {
    if (rosterRefreshTimer) {
      clearTimeout(rosterRefreshTimer);
      rosterRefreshTimer = null;
    }
    refreshRosterAreas();
    return;
  }
  if (!rosterRefreshTimer) {
    rosterRefreshTimer = setTimeout(refreshRosterAreas, ROSTER_REFRESH_MS - elapsed);
  }
}

function updatePresence({ syncMap = true, refreshExisting = false } = {}) {
  if (!self) return;
  const rosterLocaleKey = getRosterLocaleKey();
  const refreshStaticLabels = lastRosterLocale !== null && lastRosterLocale !== rosterLocaleKey;
  const shouldRefreshRows = refreshStaticLabels || refreshExisting;
  lastRosterLocale = rosterLocaleKey;
  presence.textContent = String(1 + others.size);
  presenceLabel.textContent = others.size ? t('hud.visitorPlural') : t('hud.visitorSingular');
  updateStatusPickerUI();

  const activeIds = new Set([self.id, ...others.keys()]);
  for (const [id, row] of rosterRows) {
    if (!activeIds.has(id)) {
      row.item.remove();
      rosterRows.delete(id);
    }
  }

  let selfRow = rosterRows.get(self.id);
  if (!selfRow) {
    selfRow = visitorRow(self, true);
    rosterRows.set(self.id, selfRow);
    roster.prepend(selfRow.item);
  } else if (shouldRefreshRows) {
    selfRow.nameEl.textContent = `${self.name}${t('hud.youSuffix')}`;
    if (selfRow.dot && self.color) {
      selfRow.dot.style.setProperty('--avatar-color', self.color);
    }
    updateRosterRowArea(self, true);
    updateRosterRowVoice(selfRow, self);
    updateRosterRowPresence(selfRow, self);
  }

  const rangeByPeer = new Map();
  let inRangeCount = 0;
  activeVoiceRangeSnapshot = rangeByPeer;
  try {
    for (const player of others.values()) {
      const range = computePeerVoiceRange(self, player);
      rangeByPeer.set(player.id, range);
      if (range.inRange && !blockedPeers.has(player.id)) inRangeCount += 1;
      let row = rosterRows.get(player.id);
      if (!row) {
        row = visitorRow(player, false);
        rosterRows.set(player.id, row);
        roster.append(row.item);
      } else if (shouldRefreshRows) {
        row.nameEl.textContent = player.name;
        if (row.dot && player.color) {
          row.dot.style.setProperty('--avatar-color', player.color);
        }
        updateRosterRowArea(player, false);
        updateRosterRowVoice(row, player);
        updateRosterRowPresence(row, player);
      }
    }
    if (shouldRefreshRows) {
      rosterAreasDirty = false;
    }
    applyRosterFilter();
  } finally {
    activeVoiceRangeSnapshot = null;
  }
  syncRosterGroups({ rangeByPeer });
  soloBannerController.syncPresence(others.size);
  renderChatScope();
  if (isMentionPopoverOpen()) updateMentionAutocomplete();
  if (micState === 'on' || micState === 'standby') {
    renderMicStatus({ announce: false, inRangeCount });
  }
  if (syncMap) districtMap?.syncVisitors();
}

async function copyInviteLink() {
  const nearestSpot = self ? findNearestSpot(spots, self.x, self.north, self.floor) : null;
  const url = self
    ? buildInviteUrl({
        origin: window.location.origin,
        pathname: window.location.pathname,
        roomId: activeRoomId,
        hostId: self.id,
        x: self.x,
        north: self.north,
        floor: self.floor,
        angle: self.angle,
        spotId: nearestSpot?.id,
      })
    : window.location.href;
  let copied = false;
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(url);
      copied = true;
    } catch {
      copied = false;
    }
  }
  if (!copied) {
    const probe = document.createElement('textarea');
    probe.value = url;
    probe.setAttribute('readonly', '');
    probe.style.cssText = 'position:fixed;inset:0 auto auto -9999px;opacity:0;';
    document.body.append(probe);
    probe.select();
    try {
      copied = document.execCommand('copy');
    } catch {
      copied = false;
    }
    probe.remove();
  }
  if (copied) {
    showToast(t('toast.inviteCopiedTitle'), t('toast.inviteCopiedDetail'));
  } else {
    showToast(t('toast.inviteCopyFallbackTitle'), url);
  }
}

function applyPresenceState(id, status, afk) {
  applySinglePeerPresenceUpdate({
    id,
    status,
    afk,
    self,
    others,
    world,
    rosterRows,
    updateStatusPickerUI,
    updateRosterRowPresence,
    districtMap,
  });
}

function sendPresenceStatus(nextStatus, nextAfk) {
  if (!self) return;
  const status = normalizePresenceStatus(nextStatus);
  const afk = Boolean(nextAfk);
  const changed = self.status !== status || Boolean(self.afk) !== afk;
  self.status = status;
  self.afk = afk;
  world.setLocalPresence(self);
  updateStatusPickerUI();
  const row = rosterRows.get(self.id);
  if (row) updateRosterRowPresence(row, self);
  if (districtMap?.isOpen()) districtMap.syncVisitors();
  if (changed && socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ type: 'status', status, afk }));
  }
}

function announcePresenceStatus(effective) {
  announcer.announcePolite(t('presence.announced', { status: presenceLabelFor(effective) }), {
    dedupeKey: PRESENCE_ANNOUNCE_DEDUPE_KEY,
  });
}

let lastPointerActivityAt = 0;
const afkTracker = createAfkTracker({
  onAfkChange(nextAfk) {
    if (!self) return;
    const prevEffective = resolveEffectivePresence(self.status, self.afk);
    sendPresenceStatus(self.status, nextAfk);
    const nextEffective = resolveEffectivePresence(self.status, self.afk);
    if (nextEffective !== prevEffective) announcePresenceStatus(nextEffective);
  },
});

function markLocalActivity({ throttle = false } = {}) {
  if (!self) return;
  if (throttle) {
    const now = performance.now();
    if (now - lastPointerActivityAt < 500) return;
    lastPointerActivityAt = now;
  }
  afkTracker.recordActivity();
}

function applyVoiceState(id, mic, speaking) {
  applyVoiceStateUpdate({
    id,
    mic,
    speaking,
    self,
    others,
    rosterRows,
    world,
    voice,
    blockedPeers,
    updateRosterRowVoice: updateRosterRowVoiceState,
  });
}

function updatePlace() {
  const { x, north, floor } = self;
  let resolvedArea;
  if (riding) {
    const label =
      riding.kind === 'trolley'
        ? localizeTrolley(riding.vehicle)
        : localizeCableCar(riding.vehicle);
    if (place !== label) {
      place = label;
      renderTextWithLang(locationLabel, label);
      renderTextWithLang(
        routeName,
        riding.kind === 'trolley' ? t('transit.ridingTrolley') : t('transit.ridingCableCar'),
      );
    }
    resolvedArea = place;
  } else {
    const area = regionAt(x, north, floor)?.[0];
    if (area && place !== area) {
      place = area;
      const loc = localizeRegion(area);
      renderTextWithLang(locationLabel, loc.location);
      renderTextWithLang(routeName, loc.caption);
    }
    const activeArea = area ?? place;
    resolvedArea = activeArea ? localizeRegion(activeArea).location : t('hud.exploringDistrict');
  }
  const easting = x.toFixed(2);
  const northing = north.toFixed(2);
  if (easting !== lastMarkerCx) {
    lastMarkerCx = easting;
    mapMarker.setAttribute('cx', easting);
  }
  if (northing !== lastMarkerCy) {
    lastMarkerCy = northing;
    mapMarker.setAttribute('cy', northing);
  }
  lookController.syncAimMarker();
  districtMap?.syncSelf();
  updateRosterRowArea(self, true, resolvedArea);
  scheduleRosterRefresh();
  checkInteractions();
}

function updateUnread() {
  if (unreadCount <= 0) {
    chatUnread.hidden = true;
    chatUnread.textContent = '0';
    lastAnnouncedUnreadCount = 0;
  } else {
    chatUnread.textContent = unreadCount > 9 ? '9+' : String(unreadCount);
    chatUnread.hidden = false;
    if (unreadCount > lastAnnouncedUnreadCount) {
      const announcement =
        unreadCount === 1
          ? t('chat.unreadSingular')
          : t('chat.unreadPlural', { count: unreadCount });
      announcer.announcePolite(announcement);
      lastAnnouncedUnreadCount = unreadCount;
    }
  }
}

function resetUnread() {
  unreadCount = 0;
  updateUnread();
}

function isChatLogNearBottom() {
  if (chatFormatMod?.isChatNearBottom) {
    return chatFormatMod.isChatNearBottom(chatLog, CHAT_SCROLL_BOTTOM_THRESHOLD);
  }
  return (
    chatLog.scrollHeight - chatLog.scrollTop - chatLog.clientHeight <= CHAT_SCROLL_BOTTOM_THRESHOLD
  );
}

function updateChatJumpLatest() {
  if (!chatJumpLatest) return;
  if (scrolledUpUnreadCount <= 0 || chatBody.hidden) {
    chatJumpLatest.hidden = true;
    chatJumpLatest.textContent = '';
  } else {
    chatJumpLatest.textContent =
      scrolledUpUnreadCount === 1
        ? t('chat.jumpLatestSingular')
        : t('chat.jumpLatestPlural', { count: scrolledUpUnreadCount });
    chatJumpLatest.hidden = false;
  }
}

function resetScrolledUpUnread() {
  scrolledUpUnreadCount = 0;
  updateChatJumpLatest();
}

function scrollChatToLatest() {
  chatLog.scrollTop = chatLog.scrollHeight;
  resetScrolledUpUnread();
}

function isMentionPopoverOpen() {
  return Boolean(chatMentionPopover && !chatMentionPopover.hidden && mentionCandidates.length > 0);
}

function closeMentionPopover() {
  mentionCandidates = [];
  mentionRange = null;
  mentionActiveIndex = 0;
  if (chatMentionPopover) {
    chatMentionPopover.hidden = true;
    chatMentionPopover.replaceChildren();
  }
  chatInput.removeAttribute('role');
  chatInput.removeAttribute('aria-expanded');
  chatInput.removeAttribute('aria-activedescendant');
}

function renderMentionPopover() {
  if (!chatMentionPopover || !chatFormatMod?.renderMentionSuggestions) return;
  if (mentionCandidates.length === 0) {
    closeMentionPopover();
    return;
  }
  const clamped = Math.max(0, Math.min(mentionCandidates.length - 1, mentionActiveIndex));
  mentionActiveIndex = clamped;
  const activeId = chatFormatMod.renderMentionSuggestions(
    chatMentionPopover,
    mentionCandidates,
    clamped,
    document,
  );
  setEmojiPopoverOpen(false);
  chatMentionPopover.hidden = false;
  chatInput.setAttribute('role', 'combobox');
  chatInput.setAttribute('aria-expanded', 'true');
  if (activeId) {
    chatInput.setAttribute('aria-activedescendant', activeId);
    const activeEl = document.getElementById(activeId);
    activeEl?.scrollIntoView?.({ block: 'nearest' });
  } else {
    chatInput.removeAttribute('aria-activedescendant');
  }
}

function updateMentionAutocomplete() {
  if (!chatMentionPopover || !self || chatInputComposing || chatInput.disabled) {
    if (!chatInputComposing) closeMentionPopover();
    return;
  }
  if (!chatFormatMod) {
    void ensureChatFormat().then((mod) => {
      if (mod && document.activeElement === chatInput && !chatInputComposing) {
        updateMentionAutocomplete();
      }
    });
    return;
  }
  const cursor = chatInput.selectionStart ?? chatInput.value.length;
  const range = chatFormatMod.findMentionQuery(chatInput.value, cursor);
  if (!range) {
    closeMentionPopover();
    return;
  }
  const candidates = chatFormatMod.filterMentionCandidates(others, range.query, {
    blockedPeers,
    selfId: self.id,
  });
  if (candidates.length === 0) {
    closeMentionPopover();
    return;
  }
  const prevActiveId = mentionCandidates[mentionActiveIndex]?.id ?? null;
  mentionRange = range;
  mentionCandidates = candidates;
  const preservedIndex = prevActiveId ? candidates.findIndex((c) => c.id === prevActiveId) : -1;
  mentionActiveIndex = Math.max(preservedIndex, 0);
  renderMentionPopover();
}

function selectMentionCandidate(index) {
  if (!chatFormatMod?.applyMentionSelection || !mentionRange) {
    closeMentionPopover();
    return;
  }
  const candidate = mentionCandidates[index];
  if (!candidate) {
    closeMentionPopover();
    return;
  }
  const maxLen = Number(chatInput.getAttribute('maxlength')) || 280;
  const result = chatFormatMod.applyMentionSelection(
    chatInput.value,
    mentionRange,
    candidate.name,
    maxLen,
  );
  closeMentionPopover();
  if (result.inserted) {
    chatInput.value = result.value;
    chatInput.focus();
    chatInput.setSelectionRange(result.cursor, result.cursor);
    handleLocalChatInput();
  } else {
    chatInput.focus();
  }
}

function setEmojiPopoverOpen(open, { restoreFocus = false } = {}) {
  if (!chatEmojiPopover || !chatEmojiToggle) return;
  const next = Boolean(open);
  if (next) closeMentionPopover();
  chatEmojiPopover.hidden = !next;
  chatEmojiToggle.setAttribute('aria-expanded', String(next));
  chatEmojiToggle.dataset.open = next ? 'true' : 'false';
  if (!next && restoreFocus) {
    chatEmojiToggle.focus();
  }
}

function sendTypingPacket(typing, targetId = chatTarget?.id ?? null) {
  if (!self || socket?.readyState !== WebSocket.OPEN) return;
  const payload = targetId ? { type: 'typing', typing, to: targetId } : { type: 'typing', typing };
  socket.send(JSON.stringify(payload));
}

function stopLocalTyping({ send = true } = {}) {
  clearTimeout(localTypingStopTimer);
  localTypingStopTimer = null;
  if (localTypingActive && send) {
    sendTypingPacket(false, localTypingTargetId);
  }
  localTypingActive = false;
  localTypingTargetId = null;
  lastTypingSentAt = -Infinity;
}

function handleLocalChatInput() {
  if (!self || socket?.readyState !== WebSocket.OPEN) return;
  const hasText = chatInput.value.trim().length > 0;
  const targetId = chatTarget?.id ?? null;
  if (!hasText) {
    stopLocalTyping({ send: true });
    return;
  }
  const now = performance.now();
  if (
    !localTypingActive ||
    localTypingTargetId !== targetId ||
    now - lastTypingSentAt >= CHAT_TYPING_THROTTLE_MS
  ) {
    if (localTypingActive && localTypingTargetId !== targetId) {
      sendTypingPacket(false, localTypingTargetId);
    }
    sendTypingPacket(true, targetId);
    localTypingActive = true;
    localTypingTargetId = targetId;
    lastTypingSentAt = now;
  }
  clearTimeout(localTypingStopTimer);
  localTypingStopTimer = setTimeout(() => {
    stopLocalTyping({ send: true });
  }, CHAT_TYPING_IDLE_STOP_MS);
}

function renderChatTyping() {
  if (!chatTyping) return;
  const entries = [...remoteTypingPeers.values()];
  if (entries.length === 0) {
    chatTyping.hidden = true;
    chatTyping.textContent = '';
    return;
  }
  const text = chatFormatMod?.formatTypingIndicator
    ? chatFormatMod.formatTypingIndicator(entries, t)
    : entries.length === 1
      ? entries[0].dm
        ? t('chat.typingSingleDm', { name: entries[0].name })
        : t('chat.typingSingle', { name: entries[0].name })
      : entries.length === 2
        ? t('chat.typingTwo', { first: entries[0].name, second: entries[1].name })
        : t('chat.typingMany', { first: entries[0].name, count: entries.length - 1 });
  chatTyping.textContent = text;
  chatTyping.hidden = !text;
}

function clearRemotePeerTyping(id) {
  const existing = remoteTypingPeers.get(id);
  if (!existing) return;
  clearTimeout(existing.timer);
  remoteTypingPeers.delete(id);
  renderChatTyping();
}

function setRemotePeerTyping(id, name, { dm = false } = {}) {
  if (!id || (self && id === self.id) || blockedPeers.has(id)) return;
  const displayName = (typeof name === 'string' && name.trim()) || others.get(id)?.name || '';
  if (!displayName) return;
  const existing = remoteTypingPeers.get(id);
  if (existing) clearTimeout(existing.timer);
  const timer = setTimeout(() => {
    remoteTypingPeers.delete(id);
    renderChatTyping();
  }, CHAT_TYPING_EXPIRE_MS);
  remoteTypingPeers.set(id, { id, name: displayName, dm: Boolean(dm), timer });
  renderChatTyping();
}

function clearAllRemoteTyping() {
  for (const entry of remoteTypingPeers.values()) {
    clearTimeout(entry.timer);
  }
  remoteTypingPeers.clear();
  renderChatTyping();
}

function highlightEmoteButton(emote) {
  const activeBtn = emoteBar?.querySelector(`[data-emote="${emote}"]`);
  if (activeBtn) {
    activeBtn.dataset.active = 'true';
    setTimeout(() => {
      delete activeBtn.dataset.active;
    }, 350);
  }
}

function syncEmoteSelfBadge() {
  if (activeSelfEmote && EMOTE_LABEL_KEYS[activeSelfEmote]) {
    emoteSelfBadge.textContent = t(EMOTE_LABEL_KEYS[activeSelfEmote]);
    delete emoteSelfBadge.dataset.handRaised;
    emoteSelfBadge.hidden = false;
    return;
  }
  if (self?.handRaised) {
    emoteSelfBadge.textContent = t('emote.handRaisedBadge');
    emoteSelfBadge.dataset.handRaised = 'true';
    emoteSelfBadge.hidden = false;
    return;
  }
  delete emoteSelfBadge.dataset.handRaised;
  emoteSelfBadge.hidden = true;
}

function updateRaiseHandUI() {
  const raised = Boolean(self?.handRaised);
  if (raiseHandBtn) {
    const aria = t(raised ? 'emote.lowerHandAria' : 'emote.raiseHandAria');
    syncToggleButton(raiseHandBtn, {
      pressed: raised,
      label: t(raised ? 'emote.lowerHand' : 'emote.raiseHand'),
      labelEl: raiseHandLabel,
      ariaLabel: aria,
      title: aria,
    });
  }
  syncEmoteSelfBadge();
}

function showSelfEmote(emote) {
  const key = EMOTE_LABEL_KEYS[emote];
  if (!key) return;
  const label = t(key);
  activeSelfEmote = emote;
  syncEmoteSelfBadge();
  announcer.announcePolite(label);
  highlightEmoteButton(emote);
  clearTimeout(selfEmoteTimer);
  selfEmoteTimer = setTimeout(() => {
    activeSelfEmote = null;
    syncEmoteSelfBadge();
  }, 1800);
}

function sendEmote(emote) {
  if (!self || !EMOTE_LABEL_KEYS[emote] || socket?.readyState !== WebSocket.OPEN) return;
  const now = performance.now();
  if (now - lastEmote < EMOTE_COOLDOWN) return;
  lastEmote = now;
  markLocalActivity();
  socket.send(JSON.stringify({ type: 'emote', emote }));
}

function toggleRaiseHand() {
  if (!self || socket?.readyState !== WebSocket.OPEN) return;
  markLocalActivity();
  socket.send(JSON.stringify({ type: 'raise_hand', raised: !self.handRaised }));
}

function applyHandRaisedState(id, raised) {
  const nextRaised = Boolean(raised);
  if (self && self.id === id) {
    const changed = Boolean(self.handRaised) !== nextRaised;
    self.handRaised = nextRaised;
    world.setLocalHandRaised?.(nextRaised);
    updateRaiseHandUI();
    const selfRow = rosterRows.get(self.id);
    if (selfRow) updateRosterRowVoice(selfRow, self);
    if (changed) {
      announcer.announcePolite(
        t(nextRaised ? 'emote.handRaisedAnnounce' : 'emote.handLoweredAnnounce'),
      );
    }
    return;
  }
  const peer = others.get(id);
  if (!peer) return;
  peer.handRaised = nextRaised;
  world.setHandRaised?.(id, nextRaised);
  const row = rosterRows.get(id);
  if (row) updateRosterRowVoice(row, peer);
}

function requestRing(targetId) {
  if (!self || !targetId || socket?.readyState !== WebSocket.OPEN) return;
  const live = others.get(targetId);
  if (!live || !projectVisitorAvailability(live, { blockedPeers }).canRing) return;
  markLocalActivity();
  socket.send(JSON.stringify({ type: 'ring', targetId }));
}

function handleIncomingRing(packet) {
  if (!self || quietMode) return;
  const fromId = typeof packet.fromId === 'string' ? packet.fromId : '';
  if (fromId && blockedPeers.has(fromId)) return;
  if (chatAlertsEnabled && !quietMode) {
    cocoAudio.playRingAlert();
  }
  const sender = fromId ? others.get(fromId) : null;
  const fromName = packet.fromName || sender?.name || '';
  const rawArea = sender
    ? districtOf(sender.x, sender.north, sender.floor)
    : Number.isFinite(packet.x) && Number.isFinite(packet.north) && Number.isFinite(packet.floor)
      ? districtOf(packet.x, packet.north, packet.floor)
      : '';
  const area = rawArea ? localizeRegion(rawArea).location : '';
  showToast(
    t('ring.incomingTitle', { name: fromName }),
    area ? t('ring.incomingDetail', { area }) : '',
    {
      iconId: 'icon-bell',
      actionLabel: fromId ? t('ring.locate') : null,
      actionAriaLabel: fromId ? t('ring.locateAria', { name: fromName }) : null,
      onAction: fromId ? () => locateVisitor(fromId) : null,
      durationMs: 7000,
    },
  );
}

function setChatOpen(open) {
  chatBody.hidden = !open;
  chatToggle.textContent = open ? '−' : '+';
  chatToggle.setAttribute('aria-expanded', String(open));
  chatToggle.setAttribute('aria-label', open ? t('chat.hide') : t('chat.show'));
  if (open) {
    resetUnread();
    renderChatScope();
    if (scrolledUpUnreadCount === 0) {
      chatLog.scrollTop = chatLog.scrollHeight;
    }
    updateChatJumpLatest();
  } else {
    closeMentionPopover();
    setEmojiPopoverOpen(false);
  }
}

function setPadRun(enabled) {
  navInput.padRun = Boolean(enabled);
  navRunToggle.setAttribute('aria-pressed', String(navInput.padRun));
}

function updateTouchModeButton() {
  const usingPad = navInput.touchMode === 'pad';
  syncToggleButton(touchModeToggle, {
    pressed: usingPad,
    state: usingPad ? 'on' : 'off',
    label: t('touch.modeTapPad'),
    ariaLabel: null,
  });
}

function syncTouchModeUI(mode) {
  const next = mode === 'pad' ? 'pad' : 'joystick';
  navInput.touchMode = next;
  touchControls.dataset.mode = next;
  hud.dataset.touchMode = next;
  updateTouchModeButton();
}

function setNavPadOpen(open, { reason = 'programmatic' } = {}) {
  if (open) overlayManager.open('nav-pad');
  else overlayManager.close('nav-pad', { reason });
}

function setTouchMode(mode) {
  const next = mode === 'pad' ? 'pad' : 'joystick';
  syncTouchModeUI(next);
  if (next === 'pad') {
    releaseStick();
    if (!chatBody.hidden && window.innerHeight < 920) setChatOpen(false);
    overlayManager.open('nav-pad');
  } else {
    overlayManager.close('nav-pad', { reason: 'programmatic' });
  }
}

function makeChatCtx(mod) {
  return {
    selfId: self?.id,
    selfName: self?.name ?? '',
    others,
    mentionNames: getMentionNames(mod),
    blockedPeers,
    t,
    formatChatTime,
    onReply: startDirectMessage,
    onReplyUnavailable: (reason, info) => reportUnavailableDm(reason, info?.name ?? ''),
  };
}

function say(
  { id, name, color, text, ts, dm = false, toName, scope },
  { fromHistory = false } = {},
) {
  const timestamp = Number.isFinite(ts) ? ts : Date.now();
  const normalizedScope = !dm && scope === 'nearby' ? 'nearby' : 'room';
  if (!dm && normalizedScope !== 'nearby') {
    renderedChatKeys.add(chatMessageKey({ id, text, ts: timestamp }));
  }
  const line = document.createElement('li');
  const isRemoteLive = Boolean(!fromHistory && id && self && id !== self.id);
  const payload = {
    id,
    name,
    color,
    text,
    timestamp,
    dm,
    toName,
    scope: normalizedScope,
    isRemoteLive,
  };
  const ctx = {
    ...makeChatCtx(chatFormatMod),
    onReplyUnavailable: (reason, info) => reportUnavailableDm(reason, info?.name ?? name),
    onFeedback(hasSelfMention) {
      if (!chatBody.hidden && (dm || hasSelfMention)) {
        announcer.announcePolite(
          t(dm ? 'chat.dmReceivedAnnounce' : 'chat.mentionAnnounce', { name: name ?? '' }),
        );
      }
      if (chatAlertsEnabled && !quietMode) {
        const kind = dm ? 'dm' : hasSelfMention ? 'mention' : chatBody.hidden ? 'public' : null;
        if (kind) cocoAudio.playChatAlert(kind);
      }
    },
  };
  if (chatFormatMod) {
    chatFormatMod.populateChatLine(line, payload, ctx);
  } else {
    line.textContent = `${name ?? ''}: ${text}`;
    void ensureChatFormat().then((mod) => {
      if (mod && line.isConnected) {
        ctx.mentionNames = getMentionNames(mod);
        mod.populateChatLine(line, payload, ctx);
      }
    });
  }

  const wasNearBottom = isChatLogNearBottom();
  chatLog.append(line);
  if (chatLog.childElementCount > 80) chatLog.firstElementChild.remove();
  chatEmpty.hidden = true;
  const isSelfMsg = Boolean(self && id === self.id);
  const shouldScroll = chatFormatMod?.shouldAutoScrollChat
    ? chatFormatMod.shouldAutoScrollChat({
        isNearBottom: wasNearBottom,
        isSelf: isSelfMsg,
        fromHistory,
      })
    : Boolean(fromHistory || isSelfMsg || wasNearBottom);
  if (shouldScroll) {
    chatLog.scrollTop = chatLog.scrollHeight;
    if (scrolledUpUnreadCount > 0) resetScrolledUpUnread();
  } else if (isRemoteLive && !chatBody.hidden) {
    scrolledUpUnreadCount += 1;
    updateChatJumpLatest();
  }
  const bubbleTarget = resolveChatBubbleTarget({ id, selfId: self?.id, dm, fromHistory });
  if (bubbleTarget === 'remote') {
    world.showBubble(id, text, 'chat');
  } else if (bubbleTarget === 'local') {
    world.showLocalBubble(text, 'chat');
  }
  if (isRemoteLive && chatBody.hidden) {
    unreadCount += 1;
    updateUnread();
  }
}

function replayChatHistory(history) {
  if (!Array.isArray(history) || !history.length) return;
  const pending = [];
  for (const e of history) {
    if (e.id && blockedPeers.has(e.id)) continue;
    const timestamp = Number.isFinite(e.ts) ? e.ts : Date.now();
    const dm = Boolean(e.dm);
    const scope = !dm && e.scope === 'nearby' ? 'nearby' : 'room';
    const key = chatMessageKey(e);
    if (renderedChatKeys.has(key)) continue;
    if (!dm && scope !== 'nearby') {
      renderedChatKeys.add(key);
      renderedChatKeys.add(chatMessageKey({ id: e.id, text: e.text, ts: timestamp }));
    }
    pending.push({ ...e, timestamp, dm, scope, isRemoteLive: false });
  }
  if (!pending.length) return;

  const epoch = chatHistoryEpoch;
  const tail = chatLog.lastElementChild;
  const commit = (mod) => {
    if (epoch !== chatHistoryEpoch) return;
    let frag;
    if (mod?.renderChatHistoryFragment) {
      frag = mod.renderChatHistoryFragment(pending, makeChatCtx(mod));
    } else {
      frag = document.createDocumentFragment();
      for (const p of pending) {
        const line = document.createElement('li');
        line.textContent = `${p.name ?? ''}: ${p.text}`;
        frag.append(line);
      }
    }
    const anchor = tail?.parentNode === chatLog ? tail.nextSibling : chatLog.firstChild;
    if (anchor) chatLog.insertBefore(frag, anchor);
    else chatLog.append(frag);
    while (chatLog.childElementCount > 80) chatLog.firstElementChild.remove();
    chatEmpty.hidden = true;
    chatLog.scrollTop = chatLog.scrollHeight;
    if (scrolledUpUnreadCount > 0) resetScrolledUpUnread();
  };

  if (chatFormatMod) commit(chatFormatMod);
  else void ensureChatFormat().then(commit);
}

function setChatEnabled(enabled) {
  chatSubmit.disabled = !enabled;
}

const connectionBannerController = createConnectionBannerController({
  bannerEl: connectionBanner,
  messageEl: connectionMessage,
  actionsEl: connectionActions,
  retryButtonEl: retryConnectButton,
  doc: document,
  focusFallback: () => {
    if (hudTitle && !hud.hidden) {
      hudTitle.focus({ preventScroll: true });
    } else {
      focusWorld();
    }
  },
  announcer,
});

function resolveConnectionBannerMessage(payload) {
  if (!payload) return '';
  return payload.rawMessage ?? t(payload.key, payload.vars ?? null);
}

function renderConnectionBanner() {
  const payload = connectionBannerController.getPayload();
  if (!payload || connectionBannerController.isHidden()) return;
  connectionBannerController.updateMessage(resolveConnectionBannerMessage(payload));
}

function hideConnectionBanner() {
  connectionBannerController.hide();
}

function showConnectionBanner(
  state,
  { key = null, vars = null, rawMessage = null } = {},
  { showActions = true, retryDisabled = false, autoDismissMs = 0 } = {},
) {
  const payload = { state, key, vars, rawMessage };
  const message = resolveConnectionBannerMessage(payload);
  connectionBannerController.show(state, message, {
    showActions,
    retryDisabled,
    autoDismissMs,
    payload,
  });
}

function resetSessionState({ preserveCameraMode = false } = {}) {
  others.clear();
  invalidateMentionNamesCache();
  cancelClickToMove({ clearHover: true });
  lastGroundClick = null;
  wayfinding?.reset();
  world.clear(preserveCameraMode ? { preserveCameraMode: true } : undefined);
  riding = null;
  sitting = false;
  actionCandidates = [];
  manualSelectionId = null;
  manualSelectionOrigin = null;
  lastRideMoveHintAt = -Infinity;
  lastMarkerCx = '';
  lastMarkerCy = '';
  lookController.reset();
  dirty = false;
  positionDirty = false;
  lastMove = 0;
  place = undefined;
  setPrompt(null);
  setTransitEta('');
  setPadRun(false);
  setTouchMode('joystick');
  setNavPadOpen(false);
}

function arrive(packet, options = false) {
  chatHistoryEpoch += 1;
  void ensureClickToMove();
  const isReconnect = typeof options === 'boolean' ? options : Boolean(options?.isReconnect);
  const isRoomSwitch = typeof options === 'object' && Boolean(options?.isRoomSwitch);
  stopOccupancyPolling();
  void ensureWayfinding();
  resumeToken = packet.resumeToken ?? null;
  const assignedRoomId =
    typeof packet.roomId === 'string' && packet.roomId ? packet.roomId : activeRoomId;
  const autoOverflowed =
    !isReconnect && requestedRoomOnJoin !== assignedRoomId && isOverflowRoomId(assignedRoomId);
  activeRoomId = assignedRoomId;
  syncRoomUrl(activeRoomId);
  setChatEnabled(true);
  const preservedQuietMode = isRoomSwitch ? quietMode : false;
  const preservedMicActive = isRoomSwitch && micState === 'on';
  const preservedStatus = isRoomSwitch ? normalizePresenceStatus(self?.status) : 'active';
  if (isReconnect || isRoomSwitch) {
    resetSessionState({ preserveCameraMode: true });
    if (
      isReconnect &&
      (micMessageKey === 'voice.pausedReconnecting' ||
        micMessageKey === 'voice.unavailableReconnecting')
    ) {
      showMic('off', '', null);
    }
  } else {
    setPadRun(false);
    setTouchMode('joystick');
    setNavPadOpen(false);
  }
  if (isRoomSwitch) {
    rosterRows.clear();
    clearRosterSearch();
    roster.replaceChildren();
    clearChatTarget();
    renderedChatKeys.clear();
    clearChatStatus();
    chatLog.replaceChildren();
    chatEmpty.hidden = false;
    resetUnread();
    resetScrolledUpUnread();
    setEmojiPopoverOpen(false);
    stopLocalTyping({ send: false });
    clearAllRemoteTyping();
    districtMap?.clearWaypoint();
  }
  self = {
    ...packet.self,
    status: isRoomSwitch ? preservedStatus : normalizePresenceStatus(packet.self?.status),
    afk: isRoomSwitch ? false : Boolean(packet.self?.afk),
    sitting: Boolean(packet.self?.sitting),
    handRaised: Boolean(packet.self?.handRaised),
  };
  invalidateMentionNamesCache();
  sitting = self.sitting;
  blockedPeers.clear();
  if (!isRoomSwitch) {
    quietMode = Boolean(self.quietMode);
  } else {
    quietMode = preservedQuietMode;
    self.quietMode = preservedQuietMode;
    if (preservedMicActive) self.mic = true;
  }
  void ensureChatFormat();
  if (Array.isArray(packet.blockedIds)) {
    for (const blockedId of packet.blockedIds) {
      if (typeof blockedId === 'string' && blockedId && blockedId !== self.id) {
        blockedPeers.add(blockedId);
      }
    }
  }
  if (isRoomSwitch && socket?.readyState === WebSocket.OPEN) {
    if (quietMode) socket.send(JSON.stringify({ type: 'quiet_mode', enabled: true }));
    if (preservedMicActive) socket.send(JSON.stringify({ type: 'mic', enabled: true }));
    if (preservedStatus !== 'active') {
      socket.send(JSON.stringify({ type: 'status', status: preservedStatus, afk: false }));
    }
  }
  voice?.setQuietMode?.(quietMode);
  voice?.setBlockedPeers?.(blockedPeers);
  world.setLocalPlayer(self);
  world.setSitting(sitting);
  world.setLocalPresence(self);
  world.setLocalQuietMode?.(quietMode);
  world.setLocalHandRaised?.(self.handRaised);
  world.setMeetingSlide?.(
    Number.isInteger(packet.meetingSlideIndex) ? packet.meetingSlideIndex : 0,
  );
  updateQuietModeUI();
  updateStatusPickerUI();
  updateRaiseHandUI();
  afkTracker.start();
  updateCameraUI();
  updatePhotoUI();
  for (const player of packet.players) {
    const normalizedPlayer = {
      ...player,
      sitting: Boolean(player.sitting),
      handRaised: Boolean(player.handRaised),
    };
    others.set(normalizedPlayer.id, normalizedPlayer);
    world.add(normalizedPlayer);
    world.setQuietMode?.(normalizedPlayer.id, Boolean(normalizedPlayer.quietMode));
    world.setHandRaised?.(normalizedPlayer.id, Boolean(normalizedPlayer.handRaised));
    if (blockedPeers.has(normalizedPlayer.id)) {
      world.setVoice(normalizedPlayer.id, {
        mic: Boolean(normalizedPlayer.mic),
        speaking: false,
        muted: true,
      });
    }
  }
  invalidateMentionNamesCache();
  if (
    isReconnect &&
    chatTarget &&
    (!others.has(chatTarget.id) || blockedPeers.has(chatTarget.id))
  ) {
    clearChatTarget({ announce: true });
  }
  replayChatHistory(packet.history);
  lookController.syncPitch();
  updatePresence({ refreshExisting: isReconnect });
  updatePlace();
  void ensureDistrictMap();
  districtMap?.syncProgress();
  if (isRoomSwitch) {
    world.setYaw(self.angle);
    hideConnectionBanner();
    overlayManager.close('room-switcher', { reason: 'programmatic', restoreFocus: false });
    hudRoomController?.handleRoomSwitched({ roomId: activeRoomId, autoOverflowed });
    districtMap?.syncVisitors();
  } else if (!isReconnect) {
    void ensureHudRoomSwitcher();
    updateHudRoomBadge();
    world.setYaw(self.angle);
    if (pendingInvite) {
      pendingInvite = null;
      updateInvitePreview();
      try {
        window.history.replaceState(null, '', stripInviteParams(window.location.href));
      } catch {
        // Ignore history errors in restricted browsing contexts.
      }
    }
    if (autoOverflowed) {
      showToast(
        t('toast.overflowJoinedTitle', { room: formatRoomName(activeRoomId) }),
        t('toast.overflowJoinedDetail'),
      );
    }
    setChatOpen(!coarsePointer.matches);
    inviteCopy.before(motionButton);
    arrival.hidden = true;
    hud.hidden = false;
    document.body.classList.add('in-world');
    window.scrollTo(0, 0);
    updateAudioButton();
    hideConnectionBanner();
    soloBannerController.show({ hasOthers: others.size > 0, isReconnect: false });
    hudTitle.focus({ preventScroll: true });
    if (!savedJoinMuted) {
      requestMicToggle();
    }
  } else {
    updateHudRoomBadge();
    showConnectionBanner(
      'reconnected',
      { key: packet.resumed ? 'connection.reconnectedResumed' : 'connection.reconnected' },
      { showActions: false, autoDismissMs: 4500 },
    );
    districtMap?.syncVisitors();
  }
}

function showMic(state, message = '', messageKey = null) {
  micState = state;
  micMessage = message;
  micMessageKey = messageKey;
  syncVoiceRangeHalo();
  renderMicStatus();
  syncToggleButton(micButton, {
    pressed: state === 'on',
    state,
    label: t('hud.mic'),
    labelEl: micLabel,
    ariaLabel: null,
    describedBy: micStatus.textContent ? 'mic-status' : null,
  });
  if (self) {
    applyVoiceState(self.id, state === 'on', self.speaking);
  }
  syncTouchPttUI();
  if (state === 'on' || state === 'standby') {
    if (voice && savedMicDeviceId && !voice.inputDeviceId) {
      savedMicDeviceId = '';
      writeStorage(AUDIO_STORAGE_KEYS.micDeviceId, '');
    }
    void refreshAudioDevices();
  }
}

function disconnectSocket(sendLeave = false) {
  hudRoomController?.cancelPendingSwitch({ notifyFailure: false });
  const current = socket;
  socket = undefined;
  closeRoomSocketGracefully(current, sendLeave);
}

const reconnect = createReconnectController({
  onAttempt() {
    if (!self || !sessionName) return;
    connectRoom(sessionName, { isReconnect: true });
  },
  onStateChange({ state, attempt, maxAttempts, errorMessage }) {
    setChatEnabled(state === 'idle');
    if (state === 'waiting') {
      showConnectionBanner(
        'reconnecting',
        { key: 'connection.waiting', vars: { attempt: attempt + 1, maxAttempts } },
        { showActions: true, retryDisabled: false },
      );
    } else if (state === 'connecting') {
      showConnectionBanner(
        'reconnecting',
        { key: 'connection.connecting', vars: { attempt, maxAttempts } },
        { showActions: true, retryDisabled: true },
      );
    } else if (state === 'offline') {
      showConnectionBanner(
        'offline',
        { key: 'connection.offline' },
        { showActions: true, retryDisabled: false },
      );
    } else if (state === 'error') {
      showConnectionBanner(
        'offline',
        { rawMessage: errorMessage },
        { showActions: true, retryDisabled: false },
      );
    }
  },
});

function returnToLanding(statusKey, rawMessage = null) {
  setPhotoMode(false, { reason: 'programmatic', announce: false });
  overlayManager.closeAll({ reason: 'programmatic', restoreFocus: false });
  afkTracker.stop();
  districtMap?.clearWaypoint();
  reconnect.cancel();
  hideConnectionBanner();
  clearInput();
  releaseLook();
  disconnectSocket(false);
  hudRoomController?.clearError();
  hudRoomController?.clearInput();
  setPadRun(false);
  setTouchMode('joystick');
  resumeToken = null;
  setChatEnabled(true);
  cocoAudio.suspend();
  voice?.close();
  voice = undefined;
  voiceInitPromise = null;
  pendingMicToggle = false;
  voiceBlocked = false;
  clearTimeout(speakerTestTimer);
  speakerTestTimer = undefined;
  delete speakerTestButton.dataset.state;
  speakerTestButton.textContent = t('hud.speakerTest');
  if (arrivalSpeakerTestButton) {
    delete arrivalSpeakerTestButton.dataset.state;
    arrivalSpeakerTestButton.textContent = t('hud.speakerTest');
  }
  if (arrivalAudioCheck) {
    arrivalAudioCheck.open = false;
  }
  micTestState = 'off';
  micTestMessage = '';
  micTestMessageKey = null;
  speakerStatusKey = null;
  renderMicLevel(0, { force: true });
  renderMicTestUI();
  renderSpeakerStatus();
  renderArrivalJoinMuteUI();
  syncVolumeControls();
  quietMode = false;
  blockedPeers.clear();
  micMessage = '';
  micMessageKey = null;
  updateVoiceButton();
  updateQuietModeUI();
  renderMicStatus();
  sessionName = '';
  self = undefined;
  chatHistoryEpoch += 1;
  invalidateMentionNamesCache();
  resetSessionState();
  eventCooldowns.clear();
  clearTimeout(toastTimer);
  clearTimeout(rosterRefreshTimer);
  rosterRefreshTimer = null;
  lastRosterRefresh = 0;
  rosterAreasDirty = false;
  lastRosterLocale = null;
  resetRosterFilterState(rosterFilterState);
  clearTimeout(selfEmoteTimer);
  activeSelfEmote = null;
  eventToast.hidden = true;
  eventToast.classList.remove('has-action');
  updateRaiseHandUI();
  soloBannerController.reset();
  if (rosterSoloEmpty) rosterSoloEmpty.hidden = true;
  lastMessage = -Infinity;
  lastEmote = -Infinity;
  resetUnread();
  resetScrolledUpUnread();
  closeMentionPopover();
  chatInputComposing = false;
  setEmojiPopoverOpen(false);
  stopLocalTyping({ send: false });
  clearAllRemoteTyping();
  rosterRows.clear();
  clearRosterSearch();
  districtMap?.syncVisitors();
  roster.replaceChildren();
  chatInput.value = '';
  chatScope = 'room';
  clearChatTarget();
  renderedChatKeys.clear();
  clearChatStatus();
  chatLog.replaceChildren();
  chatEmpty.hidden = false;
  world.clear();
  updateCameraUI();
  updatePhotoUI();
  arrivalControls.append(motionButton);
  hud.hidden = true;
  arrival.hidden = false;
  document.body.classList.remove('in-world');
  entryButton.disabled = !worldLoaded;
  entryStatus.classList.remove('is-error');
  setEntryStatus(statusKey, rawMessage);
  const serverUnavailable =
    statusKey === 'status.connectionLost' || statusKey === 'status.unreachable';
  if (serverUnavailable) {
    roomSummary = null;
    roomFetchFailed = true;
    renderRoomOccupancy();
    startOccupancyPolling({ immediate: false, initialDelayMs: ROOM_POLL_RETRY_MS });
  } else {
    startOccupancyPolling();
  }
  setFieldErrorState({ input: visitorName, errorEl: visitorNameError, message: null });
  visitorName.focus({ preventScroll: true });
}

function requestMicToggle() {
  if (voice) {
    void voice.toggle();
    return;
  }
  if (voiceInitPromise) {
    pendingMicToggle = !pendingMicToggle;
  }
}

function initVoiceForConnection(connection, { prejoin = false } = {}) {
  if (voice) {
    if (socket) voice.rebind(socket);
    return Promise.resolve(voice);
  }
  if (voiceInitPromise) return voiceInitPromise;
  if (!voiceModulePromise) {
    voiceModulePromise = import('./voice.js').catch((error) => {
      voiceModulePromise = null;
      throw error;
    });
  }
  const initPromise = Promise.all([voiceModulePromise, cocoAudio.whenPendingLoad()])
    .then(([{ createVoice }]) => {
      if (voiceInitPromise !== initPromise) return null;
      if (voice) {
        if (socket) voice.rebind(socket);
        return voice;
      }
      const activeSocket = socket ?? connection;
      if (!activeSocket && !self && !prejoin) {
        voiceInitPromise = null;
        pendingMicToggle = false;
        return null;
      }
      voice = createVoice(activeSocket, showMic, {
        onPlaybackBlocked(blocked) {
          voiceBlocked = blocked;
          renderMicStatus();
        },
        onSpeaking(speaking) {
          if (speaking) markLocalActivity();
          if (self) applyVoiceState(self.id, self.mic, speaking);
        },
        onInputLevel: renderMicLevel,
        onTestStateChange(state, message = '', messageKey = null) {
          micTestState = state;
          micTestMessage = message;
          micTestMessageKey = messageKey;
          renderMicTestUI();
          renderMicStatus();
          if (state === 'on') {
            if (voice && savedMicDeviceId && !voice.inputDeviceId) {
              savedMicDeviceId = '';
              writeStorage(AUDIO_STORAGE_KEYS.micDeviceId, '');
            }
            void refreshAudioDevices();
          }
        },
        onPermissionChange(state) {
          if (state !== 'granted') return;
          let cleared = false;
          if (micMessageKey === 'voice.denied') {
            micMessage = '';
            micMessageKey = null;
            cleared = true;
          }
          if (micTestMessageKey === 'voice.denied') {
            micTestMessage = '';
            micTestMessageKey = null;
            renderMicTestUI();
            cleared = true;
          }
          if (cleared) {
            renderMicStatus();
            announcer.announcePolite(t('voice.permissionRestored'), {
              dedupeKey: 'mic-permission',
            });
          }
        },
      });
      voice.setVolume(voiceVolume);
      voice.setMode(savedMicMode);
      void voice.setAudioProcessing(savedAudioProcessing);
      voice.setQuietMode(quietMode);
      voice.setBlockedPeers(blockedPeers);
      if (self) {
        voice.updateSpatial(
          { x: self.x, north: self.north, floor: self.floor, yaw: world?.yaw ?? 0 },
          others,
        );
      }
      if (voiceMuted && !voice.muted) voice.toggleMute();
      if (savedMicDeviceId) void voice.setInputDevice(savedMicDeviceId);
      if (savedSpeakerDeviceId) {
        void applyOutputDevice(savedSpeakerDeviceId, { notifyFallback: false });
      }
      const shouldToggleMic = pendingMicToggle;
      pendingMicToggle = false;
      if (!socket && self) {
        voice.disconnect(t('voice.pausedReconnecting'), 'voice.pausedReconnecting');
      } else if (shouldToggleMic) {
        void voice.toggle();
      }
      void refreshAudioDevices();
      updateVoiceButton();
      return voice;
    })
    .catch((error) => {
      if (voiceInitPromise === initPromise) {
        voiceInitPromise = null;
      }
      pendingMicToggle = false;
      console.error('Could not load voice module:', error);
      return null;
    });
  voiceInitPromise = initPromise;
  return initPromise;
}

function ensurePrejoinVoice() {
  return initVoiceForConnection(null, { prejoin: true });
}

function promoteRoomSocket(connection, targetRoomId, packet) {
  const previousSocket = socket;
  socket = connection;
  resumeToken = null;
  requestedRoomOnJoin = targetRoomId;
  activeRoomId = targetRoomId;
  syncRoomUrl(activeRoomId);
  if (previousSocket && previousSocket !== connection) {
    closeRoomSocketGracefully(previousSocket, true);
  }
  bindRoomSocketEvents(connection);
  if (voice) voice.rebind(connection);
  else void initVoiceForConnection(connection);
  updateVoiceButton();
  reconnect.markConnected();
  arrive(packet, { isReconnect: false, isRoomSwitch: true });
}

function connectRoom(name, { isReconnect = false } = {}) {
  if (!isReconnect) {
    requestedRoomOnJoin = activeRoomId;
  }
  if (!hasLocaleData(getLocale())) {
    void loadLocaleData(getLocale())
      .then(() => {
        applyLocale();
      })
      .catch(() => {});
  }
  const connection = openRoomWebSocket(activeRoomId);
  socket = connection;
  if (voice) {
    voice.rebind(connection);
  } else {
    void initVoiceForConnection(connection);
  }
  updateVoiceButton();

  connection.addEventListener('open', () => {
    if (connection !== socket) {
      connection.close();
      return;
    }
    const payload = resumeToken
      ? { type: 'join', name, resumeToken }
      : pendingInvite
        ? { type: 'join', name, invite: pendingInvite }
        : { type: 'join', name };
    connection.send(JSON.stringify(payload));
  });

  bindRoomSocketEvents(connection, { isReconnect });
}

function bindRoomSocketEvents(connection, { isReconnect = false } = {}) {
  connection.addEventListener('close', () => {
    if (connection !== socket) return;
    socket = undefined;
    if (!self) {
      returnToLanding('status.unreachable');
      return;
    }
    voice?.disconnect(t('voice.pausedReconnecting'), 'voice.pausedReconnecting');
    reconnect.handleDisconnect();
  });

  connection.addEventListener('message', (event) => {
    if (connection !== socket) return;
    if (event.data instanceof ArrayBuffer) {
      voice?.receive(event.data);
      return;
    }
    const packet = JSON.parse(event.data);
    switch (packet.type) {
      case 'welcome': {
        const reconnecting = isReconnect || Boolean(self);
        reconnect.markConnected();
        arrive(packet, reconnecting);
        break;
      }
      case 'error':
        socket = undefined;
        connection.close();
        if (!self) {
          returnToLanding('status.unreachable', packet.message);
        } else {
          voice?.disconnect();
          reconnect.fail(packet.message);
        }
        break;
      case 'join': {
        const joinedPlayer = {
          ...packet.player,
          sitting: Boolean(packet.player.sitting),
          handRaised: Boolean(packet.player.handRaised),
        };
        others.set(joinedPlayer.id, joinedPlayer);
        invalidateMentionNamesCache();
        world.add(joinedPlayer);
        world.setQuietMode?.(joinedPlayer.id, Boolean(joinedPlayer.quietMode));
        world.setHandRaised?.(joinedPlayer.id, Boolean(joinedPlayer.handRaised));
        if (blockedPeers.has(joinedPlayer.id)) {
          world.setVoice(joinedPlayer.id, {
            mic: Boolean(joinedPlayer.mic),
            speaking: false,
            muted: true,
          });
        }
        updatePresence();
        break;
      }
      case 'move': {
        const remote = others.get(packet.id);
        if (remote) {
          remote.x = packet.x;
          remote.north = packet.north;
          remote.floor = packet.floor;
          remote.angle = packet.angle;
          remote.sitting = Boolean(packet.sitting);
          wayfinding?.handleRemoteMove(remote);
          scheduleRosterRefresh();
          districtMap?.markVisitorDirty(packet.id);
        }
        world.update(packet);
        break;
      }
      case 'moves': {
        if (!Array.isArray(packet.moves) || packet.moves.length === 0) break;
        let updated = false;
        for (const entry of packet.moves) {
          if (!entry || entry.id === self?.id) continue;
          const remote = others.get(entry.id);
          if (!remote) continue;
          remote.x = entry.x;
          remote.north = entry.north;
          remote.floor = entry.floor;
          remote.angle = entry.angle;
          remote.sitting = Boolean(entry.sitting);
          wayfinding?.handleRemoteMove(remote);
          world.update(entry);
          districtMap?.markVisitorDirty(entry.id);
          updated = true;
        }
        if (updated) {
          scheduleRosterRefresh();
        }
        break;
      }
      case 'voice':
        applyVoiceState(packet.id, packet.mic, packet.speaking);
        break;
      case 'status':
        applyPresenceState(packet.id, packet.status, packet.afk);
        break;
      case 'quiet_mode':
        applyQuietState(packet.id, packet.enabled);
        break;
      case 'raise_hand':
        applyHandRaisedState(packet.id, packet.raised);
        break;
      case 'ring':
        handleIncomingRing(packet);
        break;
      case 'ring_sent':
        showToast(t('ring.sentTitle', { name: packet.targetName || '' }));
        break;
      case 'ring_rejected': {
        let detail;
        if (packet.reason === 'cooldown') {
          const seconds = Math.max(1, Math.ceil((packet.retryAfterMs ?? 1000) / 1000));
          showToast(t('ring.cooldownTitle'), t('ring.cooldownDetail', { seconds }));
          break;
        }
        if (packet.reason === 'player_not_found') {
          detail = t('ring.offlineDetail');
        } else {
          detail = t('ring.unavailableDetail');
        }
        showToast(t('ring.unavailableTitle'), detail);
        break;
      }
      case 'block_peer':
        if (typeof packet.targetId === 'string' && typeof packet.blocked === 'boolean') {
          setPeerBlocked(packet.targetId, packet.blocked, { syncServer: false, notify: false });
        }
        break;
      case 'leave': {
        voice?.forget(packet.id);
        const departed = others.get(packet.id);
        others.delete(packet.id);
        invalidateMentionNamesCache();
        world.remove(packet.id);
        wayfinding?.handlePeerLeft(packet.id);
        clearRemotePeerTyping(packet.id);
        if (chatTarget && chatTarget.id === packet.id) {
          const departedName = departed?.name ?? chatTarget.name;
          clearChatTarget();
          showChatStatus(t('chat.recipientLeft', { name: departedName }));
        }
        updatePresence();
        break;
      }
      case 'position':
        if (!self) break;
        self.x = packet.x;
        self.north = packet.north;
        self.floor = packet.floor;
        updatePlace();
        break;
      case 'teleport': {
        if (!self) break;
        wayfinding?.stopFollowing({ reason: 'teleport', silent: true });
        riding = null;
        world.setRiding(false);
        lastRideMoveHintAt = -Infinity;
        sitting = false;
        self.sitting = false;
        world.setSitting(false);
        navInput.pendingWalk = null;
        dirty = false;
        positionDirty = false;
        lastMove = performance.now();
        self.x = packet.x;
        self.north = packet.north;
        self.floor = packet.floor;
        if (
          Number.isFinite(packet.targetX) &&
          Number.isFinite(packet.targetNorth) &&
          Math.hypot(packet.targetX - self.x, packet.targetNorth - self.north) > 1e-4
        ) {
          self.angle = world.faceToward(self.x, self.north, packet.targetX, packet.targetNorth);
        } else if (Number.isFinite(packet.angle)) {
          self.angle = world.faceToward(
            self.x,
            self.north,
            self.x + Math.sin(packet.angle),
            self.north + Math.cos(packet.angle),
          );
        }
        updatePlace();
        districtMap?.close();
        world.celebrate('petal_whirl', self.x, self.north, self.floor);
        if (packet.targetType === 'spot') {
          const spot = packet.spotId ? spots.find((s) => s.id === packet.spotId) : null;
          const spotName = spot ? localizeSpot(spot).name : packet.label;
          showToast(
            t('teleport.arrivedSpotTitle', { name: spotName }),
            t('teleport.arrivedSpotDetail'),
          );
        } else {
          showToast(
            t('teleport.arrivedPlayerTitle', { name: packet.label }),
            t('teleport.arrivedPlayerDetail'),
          );
        }
        break;
      }
      case 'teleport_rejected': {
        let detail;
        if (packet.reason === 'cooldown') {
          const seconds = Math.max(1, Math.ceil((packet.retryAfterMs ?? 1000) / 1000));
          detail = t('teleport.cooldownDetail', { seconds });
        } else if (packet.reason === 'player_not_found') {
          detail = t('teleport.playerUnavailableDetail');
        } else if (packet.reason === 'target_unavailable') {
          detail = t('teleport.targetUnavailableDetail');
        } else if (packet.reason === 'target_in_transit') {
          detail = t('teleport.targetInTransitDetail');
        } else {
          detail = t('teleport.unavailableDetail');
        }
        showToast(t('teleport.rejectedTitle'), detail);
        break;
      }
      case 'chat':
        if (packet.id && blockedPeers.has(packet.id)) break;
        if (packet.id) clearRemotePeerTyping(packet.id);
        say(packet);
        break;
      case 'typing':
        if (!packet.id || (self && packet.id === self.id) || blockedPeers.has(packet.id)) break;
        if (packet.typing) {
          setRemotePeerTyping(packet.id, packet.name, { dm: Boolean(packet.dm) });
        } else {
          clearRemotePeerTyping(packet.id);
        }
        break;
      case 'emote':
        if (packet.id && blockedPeers.has(packet.id)) break;
        if (packet.id && self && packet.id === self.id) {
          world.triggerLocalEmote(packet.emote);
          if (world.cameraMode === 'third-person') {
            highlightEmoteButton(packet.emote);
          } else {
            showSelfEmote(packet.emote);
          }
        } else if (packet.id) {
          world.triggerEmote(packet.id, packet.emote);
        }
        break;
      case 'meeting_slide': {
        if (!Number.isInteger(packet.slideIndex)) break;
        const slide = world.setMeetingSlide?.(packet.slideIndex);
        const spot =
          (typeof packet.spotId === 'string'
            ? spots.find((s) => s.id === packet.spotId && s.kind === 'meeting')
            : null) ?? spots.find((s) => s.kind === 'meeting');
        if (
          self &&
          spot &&
          Math.hypot(self.x - spot.x, self.north - spot.north) <= spot.radius + 4 &&
          Math.abs(self.floor - spot.floor) <= 2.4
        ) {
          playBell();
          world.celebrate('meeting_slide', spot.x, spot.north, spot.floor);
        }
        if (packet.presenterId && blockedPeers.has(packet.presenterId)) break;
        if (slide) {
          const presenter =
            typeof packet.presenterName === 'string' && packet.presenterName.trim()
              ? packet.presenterName.trim()
              : others.get(packet.presenterId)?.name || self?.name || '';
          showToast(
            t('toast.meetingTitle'),
            t('toast.meetingSyncedDetail', {
              presenter,
              current: slide.index + 1,
              total: slide.total,
              title: slide.title,
            }),
          );
        }
        break;
      }
      case 'chat_rate_limited':
        showChatStatus(packet.message || t('chat.rateLimited'));
        break;
      case 'chat_error':
        if (packet.code === 'recipient_offline') {
          clearChatTarget();
          showChatStatus(t('chat.recipientOffline'));
        } else if (packet.code === 'recipient_unavailable') {
          showChatStatus(t('chat.recipientUnavailable'));
        } else if (packet.message) {
          showChatStatus(packet.message);
        }
        break;
    }
  });
}

get('join-form').addEventListener('submit', (event) => {
  event.preventDefault();
  if (socket || entryButton.disabled) return;
  const name = visitorName.value.trim();
  if (!name) {
    setFieldErrorState({
      input: visitorName,
      errorEl: visitorNameError,
      message: t('arrival.nameRequired'),
    });
    visitorName.focus();
    return;
  }
  setFieldErrorState({ input: visitorName, errorEl: visitorNameError, message: null });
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
  if (micTestMessage || micTestMessageKey) {
    micTestMessage = '';
    micTestMessageKey = null;
    renderMicTestUI();
    renderMicStatus();
  }
  cocoAudio.unlock();
  sessionName = name;
  resumeToken = null;
  entryButton.disabled = true;
  setEntryStatus('status.openingGate');
  connectRoom(name, { isReconnect: false });
});

visitorName.addEventListener('input', () => {
  if ((visitorNameError && !visitorNameError.hidden) || visitorName.hasAttribute('aria-invalid')) {
    setFieldErrorState({ input: visitorName, errorEl: visitorNameError, message: null });
  }
});

micButton.addEventListener('click', (event) => {
  requestMicToggle();
  releaseHudFocus(event);
});
micRetryButton.addEventListener('click', (event) => {
  if (micRecoverySource === 'test') {
    if (audioSettings && !audioSettings.open) overlayManager.open('audio-settings');
    void voice?.startTest();
  } else {
    void voice?.toggle();
  }
  releaseHudFocus(event);
});
micDismissButton.addEventListener('click', (event) => {
  if (micRecoverySource !== 'test') {
    micMessage = '';
    micMessageKey = null;
  }
  if (micTestMessageKey && MIC_RECOVERY_GUIDES[micTestMessageKey]) {
    micTestMessage = '';
    micTestMessageKey = null;
    renderMicTestUI();
  }
  renderMicStatus();
  releaseHudFocus(event);
});
const handleAudioToggleClick = (event) => {
  cocoAudio.toggleMute();
  updateAudioButton();
  releaseHudFocus(event);
};
audioButton.addEventListener('click', handleAudioToggleClick);
settingsAudioButton?.addEventListener('click', handleAudioToggleClick);
voiceButton.addEventListener('click', (event) => {
  if (voice) {
    voice.toggleMute();
    voiceMuted = voice.muted;
  } else {
    voiceMuted = !voiceMuted;
  }
  updateVoiceButton();
  releaseHudFocus(event);
});
settingsQuietButton?.addEventListener('click', (event) => {
  setQuietMode(!quietMode);
  releaseHudFocus(event);
});
settingsRoomToggle?.addEventListener('click', (event) => {
  event.stopPropagation();
  const reason = event.detail === 0 ? 'keyboard' : 'pointer';
  overlayManager.open('room-switcher', {
    opener: audioSettingsSummary,
    reason,
  });
  if (reason === 'keyboard') {
    const firstFocusable = hudRoomSwitcher?.querySelector(
      '.hud-room-popover button, .hud-room-popover input',
    );
    firstFocusable?.focus({ preventScroll: true });
  }
});
updateQuietModeUI();
shortcutsButton.addEventListener('click', (event) => {
  setCharacterShortcuts(!characterShortcutsEnabled, { persist: true });
  releaseHudFocus(event);
});
updateShortcutsUI();
function unlockAudio() {
  if (self) cocoAudio.unlock();
  voice?.unlock();
}
window.addEventListener('pointerdown', unlockAudio, { passive: true });
window.addEventListener('keydown', unlockAudio, { passive: true });
musicVolumeInput.addEventListener('input', () => {
  const level = cocoAudio.setMusicVolume(Number(musicVolumeInput.value) / 100);
  const pct = Math.round(level * 100);
  musicVolumeValue.textContent = `${pct}%`;
  writeStorage(AUDIO_STORAGE_KEYS.musicVolume, String(level));
});
sfxVolumeInput.addEventListener('input', () => {
  const level = cocoAudio.setSfxVolume(Number(sfxVolumeInput.value) / 100);
  const pct = Math.round(level * 100);
  sfxVolumeValue.textContent = `${pct}%`;
  writeStorage(AUDIO_STORAGE_KEYS.sfxVolume, String(level));
});
voiceVolumeInput.addEventListener('input', () => {
  const num = Number(voiceVolumeInput.value) / 100;
  voiceVolume = Number.isFinite(num) ? Math.max(0, Math.min(1, num)) : voiceVolume;
  voice?.setVolume(voiceVolume);
  const pct = Math.round(voiceVolume * 100);
  voiceVolumeValue.textContent = `${pct}%`;
  writeStorage(AUDIO_STORAGE_KEYS.voiceVolume, String(voiceVolume));
});
lookSensitivityInput?.addEventListener('input', () => {
  lookSensitivity = clampLookSensitivity(Number(lookSensitivityInput.value) / 100);
  world?.setLookConfig({ sensitivity: lookSensitivity });
  const pct = Math.round(lookSensitivity * 100);
  if (lookSensitivityValue) lookSensitivityValue.textContent = `${pct}%`;
  saveCameraSettings(getLocalStorage(), { sensitivity: lookSensitivity });
});
invertYInput?.addEventListener('change', () => {
  invertY = Boolean(invertYInput.checked);
  world?.setLookConfig({ invertY });
  saveCameraSettings(getLocalStorage(), { invertY });
});
function applyMicModeSelection(value) {
  savedMicMode = parseSavedMicMode(value);
  writeStorage(AUDIO_STORAGE_KEYS.micMode, savedMicMode);
  micModeSelect.value = savedMicMode;
  if (arrivalMicModeSelect) arrivalMicModeSelect.value = savedMicMode;
  if (savedMicMode !== 'ptt') releaseTouchPttHold('all');
  voice?.setMode(savedMicMode);
  updateMicHint();
  syncTouchPttUI();
}

function applyMicDeviceSelection(deviceId) {
  savedMicDeviceId = typeof deviceId === 'string' ? deviceId : '';
  writeStorage(AUDIO_STORAGE_KEYS.micDeviceId, savedMicDeviceId);
  micDeviceSelect.value = savedMicDeviceId;
  if (arrivalMicDeviceSelect) arrivalMicDeviceSelect.value = savedMicDeviceId;
  void voice?.setInputDevice(savedMicDeviceId);
}

function applyAudioProcessingChange(key, enabled) {
  const nextValue = Boolean(enabled);
  savedAudioProcessing = { ...savedAudioProcessing, [key]: nextValue };
  writeStorage(AUDIO_STORAGE_KEYS[key], String(nextValue));
  syncAudioProcessingControls();
  void voice?.setAudioProcessing({ [key]: nextValue });
}

function setSpeakerTestButtonsState(playing) {
  const label = playing ? t('hud.speakerTestPlaying') : t('hud.speakerTest');
  for (const btn of [speakerTestButton, arrivalSpeakerTestButton]) {
    if (!btn) continue;
    if (playing) btn.dataset.state = 'playing';
    else delete btn.dataset.state;
    btn.textContent = label;
  }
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

function toggleJoinMuted() {
  savedJoinMuted = !savedJoinMuted;
  writeStorage(AUDIO_STORAGE_KEYS.joinMuted, String(savedJoinMuted));
  renderArrivalJoinMuteUI();
}

micModeSelect.addEventListener('change', () => {
  applyMicModeSelection(micModeSelect.value);
});
arrivalMicModeSelect?.addEventListener('change', () => {
  applyMicModeSelection(arrivalMicModeSelect.value);
});
micDeviceSelect.addEventListener('change', () => {
  applyMicDeviceSelection(micDeviceSelect.value);
});
arrivalMicDeviceSelect?.addEventListener('change', () => {
  applyMicDeviceSelection(arrivalMicDeviceSelect.value);
});
micTestToggle.addEventListener('click', async () => {
  const controller = voice ?? (voiceInitPromise ? await voiceInitPromise : null);
  if (controller && self && controller === voice) void controller.toggleTest();
});
voiceEchoCancellationInput?.addEventListener('change', () => {
  applyAudioProcessingChange('echoCancellation', voiceEchoCancellationInput.checked);
});
voiceNoiseSuppressionInput?.addEventListener('change', () => {
  applyAudioProcessingChange('noiseSuppression', voiceNoiseSuppressionInput.checked);
});
voiceAutoGainControlInput?.addEventListener('change', () => {
  applyAudioProcessingChange('autoGainControl', voiceAutoGainControlInput.checked);
});
arrivalMicTestToggle?.addEventListener('click', async () => {
  const controller = voice ?? (await ensurePrejoinVoice());
  if (controller) void controller.toggleTest();
});
speakerDeviceSelect.addEventListener('change', () => {
  void applyOutputDevice(speakerDeviceSelect.value);
});
arrivalSpeakerDeviceSelect?.addEventListener('change', () => {
  void applyOutputDevice(arrivalSpeakerDeviceSelect.value);
});
speakerTestButton.addEventListener('click', () => {
  void runSpeakerTest();
});
arrivalSpeakerTestButton?.addEventListener('click', () => {
  void runSpeakerTest();
});
arrivalJoinMutedSwitch?.addEventListener('click', toggleJoinMuted);
arrivalJoinMutedLabel?.addEventListener('click', toggleJoinMuted);
arrivalAudioCheck?.addEventListener('toggle', () => {
  if (arrivalAudioCheck.open) {
    micLevelRenderer.flush();
    void ensurePrejoinVoice().then((controller) => {
      if (controller) void refreshAudioDevices();
    });
  } else {
    if (voice?.testing) {
      voice.stopTest();
    }
    renderMicLevel(0, { force: true });
  }
});
graphicsPresetSelect?.addEventListener('change', () => {
  graphicsSettings = saveGraphicsSettings(
    { preset: graphicsPresetSelect.value },
    getLocalStorage(),
  );
  syncGraphicsControls();
  world?.setGraphicsQuality(graphicsSettings);
});
graphicsBloomInput?.addEventListener('change', () => {
  graphicsSettings = saveGraphicsSettings(
    {
      preset: graphicsSettings.preset,
      bloom: graphicsBloomInput.checked,
    },
    getLocalStorage(),
  );
  syncGraphicsControls();
  world?.setGraphicsQuality(graphicsSettings);
});
navigator.mediaDevices?.addEventListener?.('devicechange', () => {
  void refreshAudioDevices();
});
motionButton.addEventListener('click', () => {
  motion.toggle();
});

window.addEventListener('online', () => {
  if (self && sessionName) reconnect.handleOnline();
});

retryConnectButton.addEventListener('click', () => {
  if (isAriaDisabled(retryConnectButton)) return;
  if (self && sessionName) reconnect.retryNow();
});

returnArrivalButton.addEventListener('click', () => {
  returnToLanding('status.connectionLost');
});

get('leave').addEventListener('click', () => {
  reconnect.cancel();
  disconnectSocket(true);
  returnToLanding('status.left');
});

chatTargetClear.addEventListener('click', () => {
  clearChatTarget({ announce: true });
  chatInput.focus();
});
chatScopeBar?.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-chat-scope]');
  if (!btn) return;
  setChatScope(btn.dataset.chatScope, { announce: true });
  if (event.detail > 0) chatInput.focus();
});
chatLog.addEventListener(
  'scroll',
  () => {
    if (scrolledUpUnreadCount > 0 && isChatLogNearBottom()) {
      resetScrolledUpUnread();
    }
  },
  { passive: true },
);
chatJumpLatest?.addEventListener('click', (event) => {
  scrollChatToLatest();
  if (event.detail === 0) chatLog.focus({ preventScroll: true });
  else releaseHudFocus(event);
});
chatInput.addEventListener('compositionstart', () => {
  chatInputComposing = true;
});
chatInput.addEventListener('compositionend', () => {
  chatInputComposing = false;
  updateMentionAutocomplete();
});
chatInput.addEventListener('input', (event) => {
  handleLocalChatInput();
  if (!chatInputComposing && !event.isComposing) {
    updateMentionAutocomplete();
  }
});
chatInput.addEventListener('click', () => {
  if (!chatInputComposing) updateMentionAutocomplete();
});
chatInput.addEventListener('keyup', (event) => {
  if (
    !chatInputComposing &&
    (event.key === 'ArrowLeft' ||
      event.key === 'ArrowRight' ||
      event.key === 'Home' ||
      event.key === 'End')
  ) {
    updateMentionAutocomplete();
  }
});
chatInput.addEventListener('blur', () => {
  closeMentionPopover();
});
chatInput.addEventListener('keydown', (event) => {
  if (chatInputComposing || event.isComposing || event.keyCode === 229) return;
  if (!isMentionPopoverOpen()) return;
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    event.stopPropagation();
    mentionActiveIndex = (mentionActiveIndex + 1) % mentionCandidates.length;
    renderMentionPopover();
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    event.stopPropagation();
    mentionActiveIndex =
      (mentionActiveIndex - 1 + mentionCandidates.length) % mentionCandidates.length;
    renderMentionPopover();
  } else if (event.key === 'Enter' || event.key === 'Tab') {
    event.preventDefault();
    event.stopPropagation();
    selectMentionCandidate(mentionActiveIndex);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    closeMentionPopover();
  }
});
chatMentionPopover?.addEventListener('pointerdown', (event) => {
  event.preventDefault();
});
chatMentionPopover?.addEventListener('mousedown', (event) => {
  event.preventDefault();
});
chatMentionPopover?.addEventListener('click', (event) => {
  const option = event.target.closest('[data-mention-index]');
  if (!option) return;
  selectMentionCandidate(Number(option.dataset.mentionIndex));
});
chatEmojiToggle?.addEventListener('click', (event) => {
  event.stopPropagation();
  setEmojiPopoverOpen(chatEmojiPopover.hidden);
});
chatEmojiPopover?.addEventListener('click', (event) => {
  const btn = event.target.closest('.chat-emoji-item');
  if (!btn) return;
  const emoji = btn.dataset.emoji ?? btn.textContent ?? '';
  const start = chatInput.selectionStart ?? chatInput.value.length;
  const end = chatInput.selectionEnd ?? start;
  const maxLen = Number(chatInput.getAttribute('maxlength')) || 280;
  const result = chatFormatMod?.insertEmojiAtCursor
    ? chatFormatMod.insertEmojiAtCursor(chatInput.value, emoji, start, end, maxLen)
    : (() => {
        const nextVal = chatInput.value.slice(0, start) + emoji + chatInput.value.slice(end);
        if (nextVal.length > maxLen) {
          return { value: chatInput.value, cursor: end, inserted: false };
        }
        return { value: nextVal, cursor: start + emoji.length, inserted: true };
      })();
  if (result.inserted) {
    chatInput.value = result.value;
    chatInput.focus();
    chatInput.setSelectionRange(result.cursor, result.cursor);
    handleLocalChatInput();
  } else {
    chatInput.focus();
  }
});
document.addEventListener('pointerdown', (event) => {
  if (
    isMentionPopoverOpen() &&
    event.target instanceof Node &&
    !chatMentionPopover.contains(event.target) &&
    !chatInput.contains(event.target)
  ) {
    closeMentionPopover();
  }
  if (!chatEmojiPopover || chatEmojiPopover.hidden) return;
  if (
    event.target instanceof Node &&
    (chatEmojiPopover.contains(event.target) || chatEmojiToggle?.contains(event.target))
  ) {
    return;
  }
  setEmojiPopoverOpen(false);
});
chatForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (chatInputComposing) return;
  const text = chatInput.value.trim();
  const now = performance.now();
  if (!text || socket?.readyState !== WebSocket.OPEN) return;
  if (now - lastMessage < 430) {
    showChatStatus(t('chat.rateLimited'));
    return;
  }
  lastMessage = now;
  markLocalActivity();
  clearChatStatus();
  closeMentionPopover();
  setEmojiPopoverOpen(false);
  stopLocalTyping({ send: false });
  const payload = chatTarget
    ? { type: 'chat', text, to: chatTarget.id }
    : { type: 'chat', text, scope: chatScope };
  socket.send(JSON.stringify(payload));
  if (!chatTarget && chatScope === 'nearby' && getNearbyChatCount() === 0) {
    showChatStatus(t('chat.nearbyEmptyStatus', { metres: SILENT_METRES }));
  }
  chatInput.value = '';
});
chatToggle.addEventListener('click', (event) => {
  setChatOpen(chatBody.hidden);
  releaseHudFocus(event);
});
chatAlertToggle.addEventListener('click', (event) => {
  setChatAlertsEnabled(!chatAlertsEnabled, { persist: true, announce: true });
  releaseHudFocus(event);
});
emoteBar.addEventListener('click', (event) => {
  const handBtn = event.target.closest('[data-action="raise-hand"]');
  if (handBtn) {
    toggleRaiseHand();
    releaseHudFocus(event);
    return;
  }
  const btn = event.target.closest('[data-emote]');
  if (btn) sendEmote(btn.dataset.emote);
  releaseHudFocus(event);
});
spotAction.addEventListener('click', (event) => {
  triggerInteraction();
  releaseHudFocus(event);
});
spotCycle.addEventListener('click', (event) => {
  cycleAction(1);
  releaseHudFocus(event);
});
navPadToggle.addEventListener('click', (event) => {
  const reason = event.detail > 0 ? 'pointer' : 'keyboard';
  if (navPad.hidden) {
    overlayManager.open('nav-pad', { reason });
    releaseHudFocus(event);
  } else {
    overlayManager.close('nav-pad', { reason });
  }
});
navPadClose.addEventListener('click', (event) => {
  const reason = event.detail > 0 ? 'pointer' : 'keyboard';
  overlayManager.close('nav-pad', { reason });
});
touchModeToggle.addEventListener('click', (event) => {
  setTouchMode(navInput.touchMode === 'pad' ? 'joystick' : 'pad');
  releaseHudFocus(event);
});
navRunToggle.addEventListener('click', (event) => {
  setPadRun(!navInput.padRun);
  releaseHudFocus(event);
});
const handleInviteClick = (event) => {
  void copyInviteLink();
  releaseHudFocus(event);
};
inviteCopy.addEventListener('click', handleInviteClick);
hudInviteButton?.addEventListener('click', handleInviteClick);
rosterSoloInvite?.addEventListener('click', handleInviteClick);
soloWelcomeInvite?.addEventListener('click', handleInviteClick);
rosterSoloMap?.addEventListener('click', (event) => {
  event.stopPropagation();
  overlayManager.close('presence', { reason: 'programmatic', restoreFocus: false });
  overlayManager.open('district-map', { opener: presenceSummary ?? mapToggle });
});
soloWelcomeMap?.addEventListener('click', (event) => {
  event.stopPropagation();
  overlayManager.open('district-map', { opener: soloWelcomeMap });
});
soloWelcomeDismiss?.addEventListener('click', (event) => {
  soloBannerController.dismiss();
  releaseHudFocus(event);
});
settingsCameraButton?.addEventListener('click', (event) => {
  toggleCameraView();
  releaseHudFocus(event);
});
settingsPhotoButton?.addEventListener('click', (event) => {
  const reason = event.detail === 0 ? 'keyboard' : 'pointer';
  setPhotoMode(!photoMode, {
    reason,
    opener: reason === 'keyboard' ? audioSettingsSummary : null,
  });
});
photoShutter.addEventListener('click', (event) => {
  void takePhoto('download');
  releaseHudFocus(event);
});
photoTimerToggle?.addEventListener('click', (event) => {
  photoTimerEnabled = !photoTimerEnabled;
  updatePhotoUI();
  releaseHudFocus(event);
});
photoZoom?.addEventListener('input', () => {
  const nextFov = world
    ? world.setPhotoFov(Number(photoZoom.value))
    : clampPhotoFov(photoZoom.value);
  syncPhotoZoomUI(nextFov);
});
photoCopy?.addEventListener('click', (event) => {
  void takePhoto('copy');
  releaseHudFocus(event);
});
photoViewToggle.addEventListener('click', (event) => {
  toggleCameraView();
  releaseHudFocus(event);
});
photoSelfieToggle.addEventListener('click', (event) => {
  toggleSelfieOrbit();
  releaseHudFocus(event);
});
photoExit.addEventListener('click', (event) => {
  const reason = event.detail === 0 ? 'keyboard' : 'pointer';
  setPhotoMode(false, { reason });
});
mapToggle.addEventListener('click', (event) => {
  event.stopPropagation();
  overlayManager.open('district-map', { opener: mapToggle });
});

window.addEventListener(
  'wheel',
  (event) => {
    if (
      !self ||
      event.ctrlKey ||
      overlayManager.hasOpenOverlay() ||
      isControlsHelpOpen() ||
      districtMap?.isOpen() ||
      pendingMapOpen !== null
    )
      return;
    if (
      event.target instanceof Node &&
      (chatLog.contains(event.target) || chatMentionPopover?.contains(event.target))
    )
      return;
    if (actionCandidates.length >= 2) {
      const now = performance.now();
      if (now - lastWheelCycle < 120) return;
      if (Math.abs(event.deltaY) < 4) return;
      lastWheelCycle = now;
      cycleAction(event.deltaY > 0 ? 1 : -1);
      return;
    }
    if (!world) return;
    const zoomResult = world.adjustCameraZoom(event.deltaY, event.deltaMode);
    if (zoomResult?.modeChanged) {
      updateCameraUI();
    }
  },
  { passive: true },
);

const handleShortcutKeyDown = createShortcutDispatcher({
  isInWorld: () => Boolean(self),
  isEditableTarget,
  hasShortcutModifier,
  canUseCharacterShortcuts,
  isCharacterShortcutsEnabled: () => characterShortcutsEnabled,
  isPhotoMode: () => photoMode,
  overlayManager,
  getActionCount: () => actionCandidates.length,
  cycleAction,
  emoteKeys: EMOTE_KEYS,
  sendEmote,
  toggleRaiseHand,
  toggleMic: () => {
    requestMicToggle();
  },
  hasActiveAction: () => Boolean(activeAction),
  triggerInteraction,
  openDistrictMap: () => {
    overlayManager.open('district-map', { opener: canvas });
  },
  isDistrictMapOpen: () => Boolean(districtMap?.isOpen()) || pendingMapOpen !== null,
  closeDistrictMap: () => {
    overlayManager.close('district-map', { reason: 'keyboard' });
  },
  openControlsHelp: () => {
    overlayManager.open('controls-help', { opener: canvas });
  },
  isControlsHelpOpen,
  closeControlsHelp: () => {
    overlayManager.close('controls-help', { reason: 'keyboard' });
  },
  canOpenChatWithEnter: (event) =>
    event.target === document.body || event.target === canvas || event.target === hudTitle,
  openChat: () => {
    setChatOpen(true);
    chatInput.focus();
  },
  lookKeys,
  resetCameraPitch,
  handleLookKeyTap: (code) => {
    if (code === 'ArrowLeft') applyTurn(-KEY_TAP_YAW, 0);
    else if (code === 'ArrowRight') applyTurn(KEY_TAP_YAW, 0);
    else if (code === 'PageUp') applyTurn(0, KEY_TAP_PITCH);
    else if (code === 'PageDown') applyTurn(0, -KEY_TAP_PITCH);
  },
  characterWalkKeys,
  navigationKeys,
  addKey: (code) => keys.add(code),
  hasKey: (code) => keys.has(code),
  releaseLook,
  focusWorld,
  isHudFocused: () =>
    document.pointerLockElement !== canvas &&
    document.activeElement instanceof HTMLElement &&
    document.activeElement !== hudTitle &&
    hud.contains(document.activeElement),
});
function handleExtraShortcutKeyDown(event) {
  if (!self) return false;
  if (event.key === 'Escape') {
    releaseTouchPttHold('all');
    voice?.setPushToTalk(false);
  }
  if (event.key === 'Escape' && photoMode) {
    if (overlayManager.handleEscape()) {
      event.preventDefault();
      return true;
    }
    if (photoCountdownTimer.isRunning()) {
      cancelPhotoCountdown({ notify: true });
      event.preventDefault();
      return true;
    }
    event.preventDefault();
    setPhotoMode(false, { reason: 'keyboard' });
    return true;
  }
  if (event.key === 'Escape' && isMentionPopoverOpen()) {
    event.preventDefault();
    closeMentionPopover();
    return true;
  }
  if (event.key === 'Escape' && chatEmojiPopover && !chatEmojiPopover.hidden) {
    event.preventDefault();
    setEmojiPopoverOpen(false, { restoreFocus: true });
    return true;
  }
  if (event.key === 'Escape' && document.activeElement === chatInput && chatTarget) {
    event.preventDefault();
    clearChatTarget({ announce: true });
    return true;
  }
  if (
    event.key === 'Escape' &&
    clickToMove?.isActive() &&
    !overlayManager.hasOpenOverlay() &&
    !isControlsHelpOpen() &&
    !isEditableTarget(event.target)
  ) {
    event.preventDefault();
    cancelClickToMove();
    return true;
  }
  if (
    event.key === 'Escape' &&
    wayfinding?.isFollowingAny() &&
    !overlayManager.hasOpenOverlay() &&
    !isControlsHelpOpen() &&
    !isEditableTarget(event.target)
  ) {
    event.preventDefault();
    wayfinding.stopFollowing({ reason: 'escape' });
    return true;
  }
  if (isEditableTarget(event.target) || isControlsHelpOpen()) return false;
  if (CLICK_CANCEL_KEYS.has(event.code) && clickToMove?.isActive()) {
    cancelClickToMove();
  }
  if (event.code === 'KeyP' && !event.repeat && canUseCharacterShortcuts(event)) {
    event.preventDefault();
    setPhotoMode(!photoMode, { reason: 'keyboard', opener: canvas });
    return true;
  }
  if (event.code === 'KeyC' && !event.repeat && canUseCharacterShortcuts(event)) {
    event.preventDefault();
    toggleCameraView();
    return true;
  }
  if (
    photoMode &&
    !overlayManager.hasOpenOverlay() &&
    !event.repeat &&
    !hasShortcutModifier(event) &&
    (event.code === 'Space' || event.key === 'Enter') &&
    (event.target === document.body || event.target === canvas || event.target === hudTitle)
  ) {
    event.preventDefault();
    void takePhoto();
    return true;
  }
  if (
    event.code === 'KeyB' &&
    !event.repeat &&
    savedMicMode === 'ptt' &&
    canUseCharacterShortcuts(event)
  ) {
    event.preventDefault();
    voice?.setPushToTalk(true);
    return true;
  }
  return false;
}

statusPicker?.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-status]');
  if (!btn || !self) return;
  const nextStatus = btn.dataset.status;
  if (!isValidPresenceStatus(nextStatus)) return;
  markLocalActivity();
  sendPresenceStatus(nextStatus, false);
  announcePresenceStatus(nextStatus);
});

window.addEventListener('pointerdown', () => markLocalActivity(), { passive: true });
window.addEventListener('pointermove', () => markLocalActivity({ throttle: true }), {
  passive: true,
});
window.addEventListener('wheel', () => markLocalActivity({ throttle: true }), { passive: true });

window.addEventListener('keydown', (event) => {
  markLocalActivity();
  if (handleExtraShortcutKeyDown(event)) return;
  handleShortcutKeyDown(event);
});
window.addEventListener('keyup', (event) => {
  keys.delete(event.code);
  if (event.code === 'KeyB') voice?.setPushToTalk(false);
});
window.addEventListener('blur', clearInput);
canvas.addEventListener('blur', clearInput);
window.addEventListener('resize', releaseStick);
chatInput.addEventListener('focus', () => {
  clearInput();
  void ensureChatFormat();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    clearInput();
    stopOccupancyPolling();
  } else if (shouldPollRoomOccupancy()) {
    startOccupancyPolling({ immediate: true });
  }
  afkTracker.handleVisibilityChange(document.hidden);
});

function releasePadHold(pointerId) {
  const hold = navInput.holds.get(pointerId);
  if (!hold) return;
  clearTimeout(hold.timer);
  navInput.holds.delete(pointerId);
  navInput.held.delete(hold.action);
  delete hold.button.dataset.active;
  if (hold.continuous) {
    navInput.suppressClickButton = hold.button;
  }
  try {
    if (hold.button.hasPointerCapture?.(pointerId)) hold.button.releasePointerCapture(pointerId);
  } catch {}
}

function releasePadHolds() {
  for (const pointerId of Array.from(navInput.holds.keys())) releasePadHold(pointerId);
  navInput.held.clear();
  navInput.pendingWalk = null;
  navInput.suppressClickButton = null;
  for (const btn of navPadButtons) delete btn.dataset.active;
}

function runPadStep(action) {
  if (!self) return;
  switch (action) {
    case 'turn-left':
      applyTurn(-PAD_TAP_YAW, 0);
      break;
    case 'turn-right':
      applyTurn(PAD_TAP_YAW, 0);
      break;
    case 'look-up':
      applyTurn(0, PAD_TAP_PITCH);
      break;
    case 'look-down':
      applyTurn(0, -PAD_TAP_PITCH);
      break;
    case 'level-view':
      resetCameraPitch();
      break;
    case 'move-forward':
      navInput.pendingWalk = { forward: 1, right: 0, remaining: PAD_TAP_STEP };
      break;
    case 'move-back':
      navInput.pendingWalk = { forward: -1, right: 0, remaining: PAD_TAP_STEP };
      break;
    case 'strafe-left':
      navInput.pendingWalk = { forward: 0, right: -1, remaining: PAD_TAP_STEP };
      break;
    case 'strafe-right':
      navInput.pendingWalk = { forward: 0, right: 1, remaining: PAD_TAP_STEP };
      break;
  }
}

for (const btn of navPadButtons) {
  const action = btn.dataset.navAction;
  btn.addEventListener('pointerdown', (event) => {
    if (!self || event.button !== 0 || action === 'level-view') return;
    navInput.suppressClickButton = null;
    if (document.activeElement === chatInput) chatInput.blur();
    try {
      btn.setPointerCapture?.(event.pointerId);
    } catch {}
    const hold = {
      button: btn,
      action,
      continuous: false,
      timer: setTimeout(() => {
        if (!navInput.holds.has(event.pointerId)) return;
        hold.continuous = true;
        navInput.pendingWalk = null;
        navInput.held.add(action);
        btn.dataset.active = 'true';
      }, HOLD_DELAY_MS),
    };
    navInput.holds.set(event.pointerId, hold);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    btn.addEventListener(type, (event) => releasePadHold(event.pointerId));
  }
  btn.addEventListener('click', () => {
    if (navInput.suppressClickButton === btn) {
      navInput.suppressClickButton = null;
      return;
    }
    runPadStep(action);
  });
}

touchPttButton.addEventListener('pointerdown', (event) => {
  if (!self || savedMicMode !== 'ptt' || touchPttPointerId !== null || event.button !== 0) return;
  event.preventDefault();
  if (document.activeElement === chatInput) chatInput.blur();
  clearTouchPttClickSuppression();
  suppressTouchPttClick = true;
  touchPttToggled = false;
  touchPttPointerId = event.pointerId;
  try {
    touchPttButton.setPointerCapture?.(event.pointerId);
  } catch {}
  activateTouchPtt(() => touchPttPointerId === event.pointerId);
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  touchPttButton.addEventListener(type, (event) => {
    releaseTouchPttHold('pointer', event.pointerId);
  });
}
touchPttButton.addEventListener('keydown', (event) => {
  if (!self || savedMicMode !== 'ptt' || hasShortcutModifier(event) || !isTouchPttKey(event)) {
    return;
  }
  event.preventDefault();
  if (event.repeat || touchPttKeyHeld) return;
  clearTouchPttClickSuppression();
  suppressTouchPttClick = true;
  touchPttToggled = false;
  touchPttKeyHeld = true;
  activateTouchPtt(() => touchPttKeyHeld);
});
touchPttButton.addEventListener('keyup', (event) => {
  if (!touchPttKeyHeld || !isTouchPttKey(event)) return;
  event.preventDefault();
  releaseTouchPttHold('keyboard');
});
touchPttButton.addEventListener('blur', () => {
  releaseTouchPttHold('keyboard');
});
touchPttButton.addEventListener('click', () => {
  if (suppressTouchPttClick) {
    clearTouchPttClickSuppression();
    return;
  }
  if (!self || savedMicMode !== 'ptt') return;
  if (touchPttPointerId !== null || touchPttKeyHeld) return;
  touchPttToggled = !touchPttToggled;
  if (touchPttToggled) {
    activateTouchPtt(() => touchPttToggled);
  } else {
    voice?.setPushToTalk(false);
  }
});
touchPttButton.addEventListener('contextmenu', (event) => {
  event.preventDefault();
});

function clearInput() {
  keys.clear();
  releasePadHolds();
  releaseStick();
  releaseLook();
  releaseTouchPttHold('all');
  voice?.setPushToTalk(false);
}

function moveStick(event) {
  if (stick?.id !== event.pointerId) return;
  const dx = event.clientX - stick.x;
  const dy = event.clientY - stick.y;
  const distance = Math.hypot(dx, dy);
  const travel = Math.min(distance / stick.radius, 1);
  const scale = distance > stick.radius ? stick.radius / distance : 1;
  joystickThumb.style.translate = `${dx * scale}px ${dy * scale}px`;
  const deadZone = 0.15;
  stick.speed =
    travel <= deadZone
      ? 0
      : WALK_SPEED + ((RUN_SPEED - WALK_SPEED) * (travel - deadZone)) / (1 - deadZone);
  stick.angle = Math.atan2(dx, -dy);
}

function releaseStick() {
  if (!stick) return;
  const { id } = stick;
  stick = undefined;
  joystickThumb.style.translate = '';
  try {
    if (joystick.hasPointerCapture(id)) joystick.releasePointerCapture(id);
  } catch {}
}

joystick.addEventListener('pointerdown', (event) => {
  if (!self || stick || event.button !== 0 || event.pointerType === 'mouse') return;
  event.preventDefault();
  if (document.activeElement === chatInput) chatInput.blur();
  const rect = joystick.getBoundingClientRect();
  try {
    joystick.setPointerCapture?.(event.pointerId);
  } catch {}
  stick = {
    id: event.pointerId,
    x: rect.left + rect.width / 2,
    y: rect.top + rect.height / 2,
    radius: (joystick.clientWidth - joystickThumb.offsetWidth) / 2,
  };
  moveStick(event);
});
joystick.addEventListener('pointermove', moveStick);
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  joystick.addEventListener(type, (event) => {
    if (stick?.id === event.pointerId) releaseStick();
  });
}

function releaseLook() {
  lookController.clearPending();
  if (drag) {
    const { id } = drag;
    drag = undefined;
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  }
  if (document.pointerLockElement === canvas) document.exitPointerLock();
}

function applyTurn(dYaw, dPitch = 0) {
  lookController.applyTurn(dYaw * lookSensitivity, dPitch * lookSensitivity);
}

function resetCameraPitch() {
  lookController.resetPitch();
}

canvas.addEventListener('pointerdown', (event) => {
  if (!self || drag || event.button !== 0 || document.pointerLockElement === canvas) return;
  if (document.activeElement === chatInput) chatInput.blur();
  if (document.activeElement instanceof HTMLElement && hud.contains(document.activeElement)) {
    document.activeElement.blur();
  }
  canvas.focus({ preventScroll: true });
  canvas.setPointerCapture(event.pointerId);
  drag = {
    id: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    startX: event.clientX,
    startY: event.clientY,
    downAt: event.timeStamp || performance.now(),
    pointerType: event.pointerType || 'mouse',
    dragged: false,
  };
});
document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === canvas;
  if (locked) {
    drag = undefined;
    syncGroundRing({ hover: null });
  }
  lookHintKey = locked ? 'controls.mouseLook' : 'controls.dragToLook';
  lookHint.textContent = t(lookHintKey);
});
document.addEventListener('mousemove', (event) => {
  if (self && document.pointerLockElement === canvas) {
    lookController.queuePointerLook(event.movementX, event.movementY);
  }
});
canvas.addEventListener('pointermove', (event) => {
  if (!self || document.pointerLockElement === canvas) return;
  if (drag?.id === event.pointerId) {
    if (!drag.dragged) {
      const movedPx = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY);
      if (movedPx <= CLICK_DRAG_THRESHOLD_PX) return;
      drag.dragged = true;
      syncGroundRing({ hover: null });
    }
    lookController.queuePointerLook(event.clientX - drag.x, event.clientY - drag.y);
    drag.x = event.clientX;
    drag.y = event.clientY;
    return;
  }
  if (
    drag ||
    riding ||
    photoMode ||
    event.pointerType === 'touch' ||
    overlayManager.hasOpenOverlay()
  ) {
    return;
  }
  const now = performance.now();
  if (now - lastHoverPickAt < 28) return;
  lastHoverPickAt = now;
  const hit = world?.pickGround?.(event.clientX, event.clientY) ?? null;
  syncGroundRing({ hover: hit });
});
canvas.addEventListener('pointerleave', () => {
  if (!drag) syncGroundRing({ hover: null });
});
canvas.addEventListener('pointerup', (event) => {
  if (drag?.id !== event.pointerId) return;
  const activeDrag = drag;
  drag = undefined;
  try {
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
  } catch {}
  if (!self || riding || document.pointerLockElement === canvas) return;
  if (!clickToMove || !clickToMoveMod) {
    void ensureClickToMove();
    return;
  }
  const upAt = event.timeStamp || performance.now();
  const gesture = clickToMoveMod.classifyCanvasPointerRelease({
    startX: activeDrag.startX,
    startY: activeDrag.startY,
    endX: event.clientX,
    endY: event.clientY,
    durationMs: upAt - activeDrag.downAt,
    dragged: activeDrag.dragged,
    pointerType: activeDrag.pointerType,
  });
  if (gesture !== 'click') return;
  const hit = world?.pickGround?.(event.clientX, event.clientY) ?? null;
  if (!hit) return;
  const clickSample = { x: event.clientX, y: event.clientY, at: upAt };
  const running = clickToMoveMod.isDoubleClickGround(lastGroundClick, clickSample);
  lastGroundClick = clickSample;
  if (sitting) {
    sitting = false;
    world.setSitting(false);
  }
  if (wayfinding?.isFollowingAny()) {
    wayfinding.stopFollowing({ reason: 'manual' });
  }
  clickToMove.setTarget(hit, { running });
  syncGroundRing({ hover: hit });
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, (event) => {
    if (drag?.id === event.pointerId) drag = undefined;
  });
}

function walk(dt, time) {
  // Smooth scenic ride synchronization when aboard a Trolley or Cable Car!
  if (riding) {
    const pose = world.transit.getRiderPose(riding);
    self.x = pose.x;
    self.north = pose.north;
    self.floor = pose.floor;

    // Automatic disembark when a stop was requested and the vehicle docks
    if (riding.stopRequested) {
      const dest = world.transit.getDisembarkPlatform(riding);
      if (dest) {
        disembarkRider(dest);
        return;
      }
    }

    // Detect WASD, arrow keys, or touch joystick input while riding and show a rate-limited exit hint
    const rideForward =
      Number(keys.has('KeyW') || keys.has('ArrowUp')) -
      Number(keys.has('KeyS') || keys.has('ArrowDown'));
    const rideRight =
      Number(keys.has('KeyD') || keys.has('ArrowRight')) -
      Number(keys.has('KeyA') || keys.has('ArrowLeft'));
    if ((rideForward || rideRight || stick?.speed > 0) && time - lastRideMoveHintAt >= 3500) {
      lastRideMoveHintAt = time;
      if (motion.paused) {
        const nextName = pose.nextStation
          ? localizeStation(pose.nextStation)
          : pose.nearStation
            ? localizeStation(pose.nearStation)
            : t('transit.nextStationFallback');
        showToast(
          t('toast.reducedMotionTitle'),
          t(
            characterShortcutsEnabled && !coarsePointer.matches
              ? 'toast.reducedMotionTransitDetail'
              : 'toast.reducedMotionTransitPromptDetail',
            { station: nextName },
          ),
        );
      } else if (pose.nearStation) {
        showToast(
          t('toast.rideAtPlatformTitle'),
          t('toast.rideAtPlatformDetail', { station: localizeStation(pose.nearStation) }),
        );
      } else if (riding.stopRequested) {
        const nextName = pose.nextStation
          ? localizeStation(pose.nextStation)
          : t('transit.nextStationFallback');
        showToast(
          t('toast.stopRequestedTitle'),
          t('toast.rideStopRequestedDetail', { station: nextName }),
        );
      } else {
        const nextName = pose.nextStation
          ? localizeStation(pose.nextStation)
          : t('transit.nextStationFallback');
        showToast(
          t('toast.ridingTransitTitle'),
          t('toast.ridingTransitDetail', { station: nextName }),
        );
      }
    }

    if (time - lastMove >= 75) {
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(
          JSON.stringify({
            type: 'transit',
            mode: 'ride',
            x: self.x,
            north: self.north,
            floor: self.floor,
            angle: self.angle,
          }),
        );
      }
      lastMove = time;
      updatePlace();
    }
    return;
  }

  const forward =
    Number(keys.has('KeyW') || keys.has('ArrowUp') || navInput.held.has('move-forward')) -
    Number(keys.has('KeyS') || keys.has('ArrowDown') || navInput.held.has('move-back'));
  const right =
    Number(keys.has('KeyD') || navInput.held.has('strafe-right')) -
    Number(keys.has('KeyA') || navInput.held.has('strafe-left'));
  const hasManualMove = Boolean(forward || right || stick?.speed);
  const hasArrowTurn = keys.has('ArrowLeft') || keys.has('ArrowRight');
  if (hasManualMove) {
    navInput.pendingWalk = null;
  }
  if ((hasManualMove || hasArrowTurn || navInput.pendingWalk) && clickToMove?.isActive()) {
    cancelClickToMove();
  }
  if ((hasManualMove || navInput.pendingWalk) && wayfinding?.isFollowingAny()) {
    wayfinding.stopFollowing({ reason: 'manual' });
  }
  if (dt && (hasManualMove || navInput.pendingWalk)) {
    if (sitting) {
      sitting = false;
      self.sitting = false;
      world.setSitting(false);
      dirty = true;
    }
    const usingStick = stick?.speed > 0;
    const running = keys.has('ShiftLeft') || keys.has('ShiftRight') || navInput.padRun;
    let angle;
    let speed;
    let distance;
    if (hasManualMove) {
      angle = world.yaw + (usingStick ? stick.angle : Math.atan2(right, forward));
      speed = usingStick ? stick.speed : running ? RUN_SPEED : WALK_SPEED;
      distance = dt * speed;
    } else {
      angle = world.yaw + Math.atan2(navInput.pendingWalk.right, navInput.pendingWalk.forward);
      speed = running ? RUN_SPEED : WALK_SPEED;
      distance = Math.min(dt * speed, navInput.pendingWalk.remaining);
    }
    const { x, north, floor } = self;
    const step = resolveSlidingStep(x, north, floor, angle, distance, moveFloor);
    if (step) {
      const isRunning = speed > WALK_SPEED + 0.6;
      self.x = step.x;
      self.north = step.north;
      self.floor = step.floor;
      dirty = true;
      markLocalActivity({ throttle: true });
      positionDirty = true;
      cocoAudio.stepMovement(step.moved, place, isRunning);
      if (!hasManualMove && navInput.pendingWalk) {
        navInput.pendingWalk.remaining -= distance;
        if (navInput.pendingWalk.remaining <= 1e-4) navInput.pendingWalk = null;
      }
    } else if (!hasManualMove) {
      navInput.pendingWalk = null;
    }
  } else if (dt && wayfinding?.isFollowingAny() && !sitting) {
    if (clickToMove?.isActive()) cancelClickToMove();
    wayfinding.stepFollow({
      dt,
      time,
      moveFloor,
      resolveSlidingStep,
      canStand,
      walkSpeed: WALK_SPEED,
      runSpeed: RUN_SPEED,
      onStepMoved: ({ x: x1, north: n1, floor: nextFloor, yaw: nextYaw, moved, running }) => {
        self.x = x1;
        self.north = n1;
        self.floor = nextFloor;
        world.setYaw(nextYaw);
        self.angle = nextYaw;
        lookController.syncAimMarker();
        dirty = true;
        markLocalActivity({ throttle: true });
        positionDirty = true;
        cocoAudio.stepMovement(moved, place, running);
      },
    });
  } else if (dt && clickToMove?.isActive() && !sitting) {
    clickToMove.step({
      dt,
      self,
      currentYaw: world.yaw,
      canTurn: !drag?.dragged && !world.selfieOrbit,
      onStepMoved: ({ x: x1, north: n1, floor: nextFloor, yaw: nextYaw, moved, running }) => {
        self.x = x1;
        self.north = n1;
        self.floor = nextFloor;
        world.setYaw(nextYaw);
        self.angle = nextYaw;
        lookController.syncAimMarker();
        dirty = true;
        markLocalActivity({ throttle: true });
        positionDirty = true;
        cocoAudio.stepMovement(moved, place, running);
      },
      onArrived: () => {
        syncGroundRing();
      },
      onStalled: () => {
        syncGroundRing();
      },
    });
  }
  if (dirty && time - lastMove >= 55 && socket?.readyState === WebSocket.OPEN) {
    const { x, north, angle } = self;
    socket.send(JSON.stringify({ type: 'move', x, north, angle, sitting }));
    dirty = false;
    lastMove = time;
    if (positionDirty) {
      positionDirty = false;
      updatePlace();
    }
  }
}

function applyContinuousLook(dt) {
  if (!dt) {
    lookController.flushFrame();
    return;
  }
  const yawDir =
    Number(keys.has('ArrowRight') || navInput.held.has('turn-right')) -
    Number(keys.has('ArrowLeft') || navInput.held.has('turn-left'));
  const pitchDir =
    Number(keys.has('PageUp') || navInput.held.has('look-up')) -
    Number(keys.has('PageDown') || navInput.held.has('look-down'));
  lookController.flushFrame({
    yawDelta: yawDir * HOLD_YAW_SPEED * dt * lookSensitivity,
    pitchDelta: pitchDir * HOLD_PITCH_SPEED * dt * lookSensitivity,
  });
}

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
  executeTickStep({
    dt,
    time,
    motion,
    self,
    riding,
    modalOpen: overlayManager.hasRenderPausingOverlay(),
    world,
    districtMap,
    wayfinding,
    cocoAudio,
    voice,
    others,
    applyContinuousLook,
    walk,
    shouldCheckInteractions: (now) => {
      if (now - lastInteractionCheck >= 150) {
        lastInteractionCheck = now;
        return true;
      }
      return false;
    },
    checkInteractions,
  });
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
  cancelPhotoCountdown();
  webglNotice.hidden = false;
  announcer.announceAssertive(t('status.webglPaused'));
  updatePhotoUI();
}

function resumeRenderLoop() {
  renderPaused = false;
  webglNotice.hidden = true;
  announcer.announcePolite(t('status.webglResumed'));
  updatePhotoUI();
  startRenderLoop();
}

function formatMegabytes(bytes) {
  return (bytes / (1024 * 1024)).toFixed(1);
}

function updateLoadProgress(progress) {
  entryStatus.classList.remove('is-error');
  retryLoadButton.hidden = true;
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

function classifyStartupError(error, phase) {
  if (phase === 'webgl') {
    return {
      retryable: false,
      statusKey: 'status.webglError',
    };
  }
  const detail = `${error?.name ?? ''} ${error?.message ?? ''}`.toLowerCase();
  if (detail.includes('webgl')) {
    return {
      retryable: false,
      statusKey: 'status.webglError',
    };
  }
  if (
    detail.includes('draco') ||
    detail.includes('wasm') ||
    detail.includes('webassembly') ||
    detail.includes('decode')
  ) {
    return {
      retryable: true,
      statusKey: 'status.decodeError',
    };
  }
  if (
    error instanceof TypeError ||
    error instanceof ProgressEvent ||
    detail.includes('fetch') ||
    detail.includes('network') ||
    detail.includes('http') ||
    detail.includes('status') ||
    detail.includes('load') ||
    detail.includes('abort') ||
    detail.includes('timeout')
  ) {
    return {
      retryable: true,
      statusKey: 'status.networkError',
    };
  }
  return {
    retryable: true,
    statusKey: 'status.loadError',
  };
}

async function openDistrict() {
  if (loadingDistrict || worldLoaded) return;
  loadingDistrict = true;
  applyLocale();
  let pendingCity;
  let phase = 'webgl';
  retryLoadButton.hidden = true;
  entryButton.disabled = true;
  entryStatus.classList.remove('is-error');
  try {
    pendingCity = preloadCity();
    const districtPromise = loadDistrict();
    const activeLocale = getLocale();
    const localeMessagesPromise = activeLocale === 'ko' ? loadLocaleMessages('ko') : null;
    const districtKoPromise = activeLocale === 'ko' ? loadDistrictKo() : null;
    const koLocaleDataPromise = activeLocale === 'ko' ? loadLocaleData('ko') : null;
    districtPromise.catch(() => {});
    localeMessagesPromise?.catch(() => {});
    districtKoPromise?.catch(() => {});
    koLocaleDataPromise
      ?.then(() => {
        if (getLocale() === 'ko') applyLocale();
      })
      .catch(() => {});
    if (!world) {
      world = createWorld(canvas, names, graphicsSettings);
      world.setLookConfig({ sensitivity: lookSensitivity, invertY });
      syncVoiceRangeHalo();
      world.setContextHandlers({
        onContextLost: pauseRenderLoop,
        onContextRestored: resumeRenderLoop,
      });
      world.onStationChime((tr, st) => {
        if (self && Math.hypot(self.x - st.platform[0], self.north - st.platform[1]) < 32) {
          playBell();
          if (riding?.vehicle === tr && !riding.stopRequested) {
            showToast(
              t('toast.stationArrivedTitle', { station: localizeStation(st) }),
              t('toast.stationArrivedDetail'),
            );
          }
        }
      });
    }
    phase = 'load';
    const districtReady = Promise.all(
      localeMessagesPromise ? [districtPromise, localeMessagesPromise] : [districtPromise],
    ).then(async () => {
      if (districtKoPromise) await districtKoPromise;
      districtLoaded = true;
      refreshDistrictLocale();
      const saved = loadProgress(new Set(spots.map((s) => s.id)), new Set(events.map((e) => e.id)));
      for (const id of saved.spots) discoveredSpots.add(id);
      for (const id of saved.events) triggeredEvents.add(id);
      drawMap();
      world.initDistrict();
    });
    districtReady.catch(() => {});
    await world.load(pendingCity, updateLoadProgress);
    await districtReady;
    worldLoaded = true;
    renderActive = true;
    startRenderLoop();
    entryButton.disabled = false;
  } catch (error) {
    pendingCity?.dispose();
    console.error('Could not load the city:', error);
    const classified = classifyStartupError(error, phase);
    entryProgress.hidden = true;
    entryProgressMeta.hidden = true;
    entryStatus.classList.add('is-error');
    setEntryStatus(classified.statusKey);
    retryLoadButton.hidden = !classified.retryable;
  } finally {
    loadingDistrict = false;
  }
}

function applyCustomRoomSlug() {
  const normalized = normalizeRoomId(roomSlugInput.value);
  if (!normalized) {
    setRoomSlugErrorState({
      input: roomSlugInput,
      errorEl: roomSlugError,
      message: t('room.customInvalid'),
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
    setRoomSlugErrorState({ input: roomSlugInput, errorEl: roomSlugError, message: null });
  }
});
roomSlugInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    applyCustomRoomSlug();
  }
});

retryLoadButton.addEventListener('click', () => {
  void openDistrict();
});

registerDistrictKoUrl(districtKoUrl);
startOccupancyPolling();
void openDistrict();
