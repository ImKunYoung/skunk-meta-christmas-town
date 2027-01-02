export const STORAGE_KEY = 'coco-locale';

let localeData = null;
let localeDataResetGen = 0;
const loadedLocaleDataParts = new Set();
const localeDataPartPromises = new Map();
const localeDataLoadPromises = new Map();
let districtKoData = null;
let districtKoPromise = null;
let districtKoUrl = null;

const DEFAULT_LOCALE_DATA_LOADERS = {
  shared: () => import('./locale-data-shared.js'),
  en: () => import('./locale-data-en.js'),
  ko: () => import('./locale-data-ko.js'),
};

const npcDialogueData = { en: null, ko: null };
let npcDialogueResetGen = 0;
const npcDialoguePromises = new Map();

const DEFAULT_NPC_DIALOGUE_LOADERS = {
  en: () => import('./npc-dialogue-en.js'),
  ko: () => import('./npc-dialogue-ko.js'),
};

function detectLocaleDataParts(data) {
  if (data.REGION_LABELS || data.STATION_LABELS || data.CABLECAR_LABELS || data.TROLLEY_LABELS) {
    loadedLocaleDataParts.add('shared');
  }
  if (
    data.EVENT_EN ||
    data.NPC_EN ||
    data.SPOT_EN ||
    data.BENCH_NAME_EN ||
    data.BENCH_LABEL_EN ||
    data.ALEBRIJE_EN
  ) {
    loadedLocaleDataParts.add('en');
  }
  if (
    data.NPC_KO ||
    data.SPOT_KO ||
    data.BENCH_LABEL_KO ||
    data.BENCH_NAME_KO ||
    data.EVENT_KO_TITLE
  ) {
    loadedLocaleDataParts.add('ko');
  }
}

export function registerLocaleData(data, part = null) {
  if (!data) {
    localeDataResetGen += 1;
    localeData = null;
    loadedLocaleDataParts.clear();
    localeDataPartPromises.clear();
    localeDataLoadPromises.clear();
    return;
  }
  localeData = localeData ? { ...localeData, ...data } : { ...data };
  if (part === 'shared' || part === 'en' || part === 'ko') {
    loadedLocaleDataParts.add(part);
  } else {
    detectLocaleDataParts(data);
  }
}

export function hasLocaleData(locale) {
  const has = (p) => loadedLocaleDataParts.has(p);
  if (locale === 'en' || locale === 'ko') return has('shared') && has(locale);
  if (locale === 'all') return has('shared') && has('en') && has('ko');
  return localeData !== null;
}

function loadGenerationGuarded({ isLoaded, getValue, inFlight, key, getGen, loader, onResolved }) {
  if (isLoaded()) return Promise.resolve(getValue());
  if (inFlight.has(key)) return inFlight.get(key);
  const gen = getGen();
  let pending;
  try {
    pending = Promise.resolve(loader());
  } catch (error) {
    return Promise.reject(error);
  }
  const promise = pending
    .then((mod) => {
      if (gen === getGen()) {
        inFlight.delete(key);
        onResolved(mod);
      }
      return getValue();
    })
    .catch((error) => {
      if (gen === getGen()) {
        inFlight.delete(key);
      }
      throw error;
    });
  inFlight.set(key, promise);
  return promise;
}

function loadLocaleDataPart(part, loader) {
  return loadGenerationGuarded({
    isLoaded: () => loadedLocaleDataParts.has(part),
    getValue: () => localeData,
    inFlight: localeDataPartPromises,
    key: part,
    getGen: () => localeDataResetGen,
    loader,
    onResolved: (mod) => {
      registerLocaleData(mod, part);
    },
  });
}

export function loadLocaleData(locale = currentLocale, loader = null) {
  const targetLocale = locale === 'ko' ? 'ko' : 'en';
  if (typeof loader === 'function') {
    if (loadedLocaleDataParts.has(targetLocale)) {
      return Promise.resolve(localeData);
    }
    return loadLocaleDataPart(targetLocale, loader);
  }
  if (hasLocaleData(targetLocale)) {
    return Promise.resolve(localeData);
  }
  if (!localeDataLoadPromises.has(targetLocale)) {
    const pending = Promise.all([
      loadLocaleDataPart('shared', DEFAULT_LOCALE_DATA_LOADERS.shared),
      loadLocaleDataPart(targetLocale, DEFAULT_LOCALE_DATA_LOADERS[targetLocale]),
    ])
      .then(() => {
        localeDataLoadPromises.delete(targetLocale);
        return localeData;
      })
      .catch((error) => {
        localeDataLoadPromises.delete(targetLocale);
        throw error;
      });
    localeDataLoadPromises.set(targetLocale, pending);
  }
  return localeDataLoadPromises.get(targetLocale);
}

export function loadAllLocaleData() {
  if (hasLocaleData('all')) return Promise.resolve(localeData);
  return Promise.all(
    ['shared', 'en', 'ko'].map((p) => loadLocaleDataPart(p, DEFAULT_LOCALE_DATA_LOADERS[p])),
  ).then(() => localeData);
}

export function registerNpcDialogue(locale, data) {
  if (locale == null) {
    npcDialogueResetGen += 1;
    npcDialogueData.en = null;
    npcDialogueData.ko = null;
    npcDialoguePromises.clear();
    return;
  }
  const targetLocale = locale === 'ko' ? 'ko' : 'en';
  if (!data) {
    npcDialogueResetGen += 1;
    npcDialogueData[targetLocale] = null;
    npcDialoguePromises.delete(targetLocale);
    return;
  }
  npcDialogueData[targetLocale] =
    targetLocale === 'ko' ? (data.NPC_DIALOGUE_KO ?? data) : (data.NPC_DIALOGUE_EN ?? data);
}

export function hasNpcDialogue(locale = currentLocale) {
  if (locale === 'all') return npcDialogueData.en !== null && npcDialogueData.ko !== null;
  const targetLocale = locale === 'ko' ? 'ko' : 'en';
  return npcDialogueData[targetLocale] !== null;
}

function isNpcDialogueActive() {
  return npcDialogueData.en !== null || npcDialogueData.ko !== null || npcDialoguePromises.size > 0;
}

export function loadNpcDialogue(locale = currentLocale, loader = null) {
  const targetLocale = locale === 'ko' ? 'ko' : 'en';
  const resolveLoader =
    typeof loader === 'function' ? loader : DEFAULT_NPC_DIALOGUE_LOADERS[targetLocale];
  return loadGenerationGuarded({
    isLoaded: () => npcDialogueData[targetLocale] !== null,
    getValue: () => npcDialogueData[targetLocale],
    inFlight: npcDialoguePromises,
    key: targetLocale,
    getGen: () => npcDialogueResetGen,
    loader: resolveLoader,
    onResolved: (mod) => {
      registerNpcDialogue(targetLocale, mod);
    },
  });
}

export function registerDistrictKoUrl(url) {
  districtKoUrl = typeof url === 'string' && url.length > 0 ? url : null;
}

export function registerDistrictKoData(data) {
  districtKoData = data ?? null;
  if (!districtKoData) {
    districtKoPromise = null;
  }
}

export function hasDistrictKoData() {
  return districtKoData !== null;
}

const DISTRICT_KO_MAX_RETRIES = 2;
const DISTRICT_KO_BASE_DELAY_MS = 250;

export function loadDistrictKo(
  loader,
  { maxRetries = DISTRICT_KO_MAX_RETRIES, retryDelayMs = DISTRICT_KO_BASE_DELAY_MS } = {},
) {
  if (districtKoData) return Promise.resolve(districtKoData);
  const resolveData =
    typeof loader === 'function'
      ? loader
      : districtKoUrl && typeof globalThis.fetch === 'function'
        ? async () => {
            const response = await globalThis.fetch(districtKoUrl);
            if (!response.ok) {
              throw new Error(`Failed to fetch Korean district data (${response.status})`);
            }
            return response.json();
          }
        : null;
  if (!resolveData) return Promise.resolve(null);
  if (!districtKoPromise) {
    const totalAttempts = Math.max(1, Math.floor(maxRetries) + 1);
    const delayBase = Math.max(0, Number(retryDelayMs) || 0);
    let pending;
    pending = (async () => {
      let lastError;
      for (let attempt = 0; attempt < totalAttempts; attempt += 1) {
        try {
          const data = await resolveData();
          registerDistrictKoData(data);
          return data;
        } catch (error) {
          lastError = error;
          if (attempt + 1 < totalAttempts && delayBase > 0) {
            await new Promise((resolve) => setTimeout(resolve, delayBase * 2 ** attempt));
          }
        }
      }
      if (districtKoPromise === pending) {
        districtKoPromise = null;
      }
      if (currentLocale === 'ko') {
        void loadLocaleData('en')
          .then(() => {
            if (currentLocale === 'ko') notifyListeners();
          })
          .catch(() => {});
      }
      throw lastError;
    })();
    districtKoPromise = pending;
  }
  return districtKoPromise;
}

export function hasSpotLocale(spotId) {
  if (!spotId || !localeData) return false;
  return Boolean(localeData.SPOT_EN?.[spotId] || localeData.SPOT_KO?.[spotId]);
}

export const MESSAGES_EN_STARTUP = {
  'doc.title': 'Coco · Land of the Dead',
  'world.ariaLabel': 'The three-dimensional Land of the Dead',
  'arrival.titleHtml': 'Land of<br />the <em>Dead</em>',
  'arrival.tagline': 'Follow the marigolds.',
  'arrival.copy':
    'Cross the golden bridge into a city of lights. There’s a place for you on the other side.',
  'arrival.inviteBadge': 'INVITED DESTINATION',
  'arrival.inviteSpotCopy':
    'You’ve been invited to meet at {place}. Enter your name to arrive right there.',
  'arrival.inviteHostCopy':
    'You’ve been invited to join a friend in the city of lights. Enter your name to arrive beside them.',
  'arrival.nameLabel': 'YOUR VISITOR NAME',
  'arrival.namePlaceholder': 'e.g. Marisol',
  'arrival.nameRequired': 'Please enter a visitor name.',
  'arrival.joinButton': 'Cross the bridge',
  'arrival.knockButton': 'Knock to enter',
  'arrival.knockCancel': 'Cancel',
  'arrival.inviteJoinSpot': 'Join at {place}',
  'arrival.inviteJoinHost': 'Join your friend',
  'arrival.footerWorld': 'COCO <b>·</b> A FAN-MADE WORLD',
  'arrival.reconnectNote': 'Auto-reconnect preserves your place if your connection drops.',
  'arrival.audioCheck': 'Audio & video check',
  'arrival.joinMuted': 'Join muted',
  'arrival.joinMutedBadge': 'Join muted',
  'arrival.micOnBadge': 'Mic on',
  'arrival.testMic': 'Test mic',
  'arrival.joinCameraOff': 'Join with camera off',
  'arrival.testCamera': 'Preview camera',
  'arrival.cameraPreviewAria': 'Local camera preview',
  'hud.cameraDevice': 'Camera',
  'hud.defaultCamera': 'Default camera',
  'hud.cameraNumbered': 'Camera {index}',
  'webcam.blurLabel': 'Background',
  'webcam.blurOff': 'Off',
  'webcam.blurLight': 'Light blur',
  'webcam.blurStrong': 'Strong blur',
  'webcam.presetsGroupAria': 'Virtual background presets',
  'webcam.presetPlazaDeFlores': 'Plaza de Flores',
  'webcam.presetCandlelitCourtyard': 'Candlelit Courtyard',
  'webcam.presetMarigoldBridge': 'Marigold Bridge',
  'webcam.presetWarmStudio': 'Warm Studio',
  'locale.toggleAria': 'EN / KO, switch language between English and Korean',
  'status.loading': 'Lighting the city…',
  'status.downloading': 'Downloading city…',
  'status.optimizing': 'Optimizing instances…',
  'status.compiling': 'Compiling shaders…',
  'status.ready': 'The marigold bridge is open · Up to 24 visitors',
  'status.openingGate': 'Opening the arrival gate…',
  'status.connectionLost': 'Connection lost. Cross again to rejoin.',
  'status.unreachable': 'The local district could not be reached. Try again.',
  'status.invalidName': 'Enter a name from 1 to 24 characters.',
  'status.ipConnectionLimit': 'Too many visitors are already connected from your network.',
  'status.joinRateLimited': 'Too many join attempts from your network. Try again shortly.',
  'status.roomFull': 'This room is full. Try again shortly.',
  'status.districtFull': 'The district is full. Try again shortly.',
  'status.left': 'You left the district. Cross again any time.',
  'status.webglError':
    'The city could not be rendered. Use a WebGL 2 browser and reload this page.',
  'hud.motionPause': 'Pause motion',
  'hud.micMode': 'Mic mode',
  'hud.micModeToggle': 'Toggle (V)',
  'hud.micModePtt': 'Push-to-talk (Hold {key})',
  'hud.micModePttTouch': 'Push-to-talk (Hold button)',
  'hud.micModePtm': 'Push-to-mute (Hold {key})',
  'hud.micDevice': 'Microphone',
  'hud.defaultMic': 'Default microphone',
  'hud.micTestPending': 'Testing…',
  'hud.micTestActive': 'Local loopback active — not sent to nearby visitors.',
  'hud.micTestTimedOut': 'Mic test ended after 10 seconds.',
  'hud.micLevelAria': 'Microphone input level',
  'hud.speakerDevice': 'Speaker',
  'hud.defaultSpeaker': 'Default speaker',
  'hud.speakerNumbered': 'Speaker {index}',
  'hud.speakerTest': 'Test speaker',
  'hud.speakerTestPlaying': 'Playing…',
  'hud.speakerUnsupported':
    'Speaker selection is not supported in this browser; using system default.',
  'hud.speakerFallback': 'Selected speaker unavailable; switched to default output.',
  'toast.micFallbackTitle': 'Microphone switched to default',
  'toast.micFallbackDetail':
    'Your previous microphone disconnected. Audio capture continued on the system default.',
  'toast.speakerFallbackTitle': 'Speaker switched to default',
  'toast.speakerFallbackDetail':
    'Your previous speaker disconnected. Audio output moved to the system default.',
  'toast.speakerFallbackHeadsetDetail':
    'Your previous speaker disconnected and output moved to default. {device} connected. Switch microphone and speaker?',
  'toast.speakerFallbackMicDetail':
    'Your previous speaker disconnected and output moved to default. {device} connected. Switch microphone?',
  'toast.speakerFallbackSpeakerDetail':
    'Your previous speaker disconnected and output moved to default. {device} connected. Switch speaker?',
  'toast.newAudioDeviceTitle': 'New audio device',
  'toast.newHeadsetDetail': '{device} connected. Switch microphone and speaker?',
  'toast.newMicDetail': '{device} connected. Switch microphone?',
  'toast.newSpeakerDetail': '{device} connected. Switch speaker?',
  'toast.audioSwitchedTitle': 'Audio device switched',
  'toast.audioSwitchedHeadsetDetail': 'Microphone and speaker switched to {device}.',
  'toast.audioSwitchedMicDetail': 'Microphone switched to {device}.',
  'toast.audioSwitchedSpeakerDetail': 'Speaker switched to {device}.',
  'toast.switchAudioAction': 'Switch',
  'toast.switchAudioActionAria': 'Switch to {device}',
  'toast.retryAction': 'Retry',
  'voice.unsupported': 'Microphone needs a supported browser on HTTPS or loopback.',
  'voice.disconnected': 'Microphone disconnected.',
  'voice.denied': 'Microphone permission denied.',
  'voice.noDevice': 'No microphone found.',
  'voice.failed': 'Could not start the microphone.',
  'voice.loadError': 'Could not load voice controls. Check your connection and try again.',
  'voice.errorLoadTitle': 'Could not load voice',
  'voice.errorLoadDetail': 'Voice controls failed to load. Try again in a moment.',
  'voice.retryLoadAria': 'Retry loading voice controls',
  'voice.deniedGuide':
    'Click the lock or site-settings icon in your browser address bar, set Microphone to Allow, then retry.',
  'voice.noDeviceGuide':
    'Connect a microphone or check your system audio input settings, then retry.',
  'voice.failedGuide':
    'Check that no other app is using your microphone and your input device is ready, then retry.',
  'voice.disconnectedGuide':
    'Reconnect your microphone or choose another input in Settings, then retry.',
  'voice.unsupportedGuide':
    'Open this page over HTTPS or localhost in a modern browser with microphone support.',
  'voice.permissionRestored': 'Microphone permission restored. Click Mic to speak.',
  'arrival.loadingProgressAria': 'City loading progress',
  'arrival.retryLoad': 'Retry',
  'arrival.copyDiagnostics': 'Copy diagnostics',
  'arrival.reportIssue': 'Report an issue',
  'arrival.diagnosticsCopied': 'Diagnostics copied to clipboard.',
  'arrival.diagnosticsCopyFailed': 'Could not copy diagnostics automatically.',
  'status.webglGuide':
    'Enable hardware acceleration in browser settings, update graphics drivers, or try a WebGL 2 browser, then reload.',
  'status.decodeError': 'Could not decode the city model. Check your connection and try again.',
  'status.networkError':
    'Could not download the city over the network. Check your connection and try again.',
  'status.loadError': 'Could not load the city right now. Try again in a moment.',
  'status.webglRegionAria': 'Graphics status',
  'status.webglPaused': 'Graphics paused while WebGL resets. Rendering will resume automatically…',
  'status.webglStuck': 'Graphics did not recover automatically. Reload the page to continue.',
  'status.webglReload': 'Reload page',
  'status.webglResumed': 'Graphics resumed.',
  'hud.micNumbered': 'Microphone {index}',
  'voice.pausedReconnecting': 'Microphone paused while reconnecting.',
  'voice.unavailableReconnecting': 'Microphone unavailable while reconnecting.',
  'room.mainName': 'Main District',
  'room.overflowName': 'Overflow #{index}',
  'room.customName': 'Room {room}',
  'room.checking': 'Checking live occupancy…',
  'room.unavailable': 'Live occupancy unavailable',
  'room.occupancyOnline': '{players} / {capacity} visitors online',
  'room.totalOnline': '{total} online across {rooms} rooms',
  'room.overflowAutoNotice':
    '{room} is full ({players} / {capacity}). Joining will route you to {next} ({nextPlayers} / {capacity}).',
  'room.allFullNotice':
    'All districts are currently full ({total} visitors online). Try again shortly.',
  'room.customFullNotice':
    '{room} is full ({players} / {capacity}). Choose an open room or enter another room name.',
  'room.lockedNotice':
    '{room} is locked by the host. Knock to request entry, or choose another room.',
  'knock.waitingStatus': 'Knocking on {room}… Waiting for the host to let you in.',
  'knock.waitingCountdownStatus': 'Knocking on {room}… Waiting for the host ({seconds}s left).',
  'knock.waitingCountdownMeta': '{seconds}s left',
  'knock.admittedStatus': 'Host let you in! Entering {room}…',
  'knock.deniedStatus': 'The host declined your request to enter {room}.',
  'knock.deniedWithReasonStatus': 'The host declined your request to enter {room}: “{reason}”',
  'knock.noteLabel': 'Add a short note (optional, 120 chars)',
  'knock.notePlaceholder': 'e.g. Quick question on Q4 slides',
  'knock.expiredStatus':
    'No response from the host of {room}. Try knocking again or choose another room.',
  'knock.roomClosedStatus': '{room} closed while you were waiting. Choose another room.',
  'knock.cancelledStatus': 'Knock request cancelled.',
  'knock.rateLimited': 'Too many knock requests from your network. Try again shortly.',
  'knock.deniedCooldown': 'Your request was recently declined. Try again shortly.',
  'knock.queueFull': 'Too many visitors are waiting to enter. Try again shortly.',
  'knock.roomNotFound': 'This room is no longer available.',
  'knock.passcodeRequired': 'Enter the room passcode before knocking.',
  'knock.invalidPasscode': 'Incorrect room passcode. Try again.',
  'knock.kickedByHost': 'You were removed from this room by the host. Try again later.',
  'room.invalidUrlNotice': 'Invalid room name in URL. Showing Main District instead.',
  'room.switchSummary': 'Switch room',
  'room.activeRoomsLabel': 'Active rooms',
  'room.favoritesLabel': 'Favorites',
  'room.recentRoomsLabel': 'Recent rooms',
  'room.starRoomAria': 'Favorite {room}',
  'room.unstarRoomAria': 'Unfavorite {room}',
  'room.removeSavedAria': 'Remove {room}',
  'room.customLabel': 'Custom room URL',
  'room.customPlaceholder': 'e.g. team-fiesta',
  'room.customApply': 'Select',
  'room.customHint': 'Typing a room URL also applies automatically when you join.',
  'room.customInvalid': 'Use 1–32 lowercase letters, numbers, or hyphens.',
  'room.chipFull': 'Full',
  'room.chipLocked': 'Locked',
  'room.chipPasscode': 'Passcode',
  'room.chipUnlisted': 'Unlisted',
  'room.passcodeLabel': 'ROOM PASSCODE',
  'room.passcodeInputPlaceholder': 'Enter room passcode',
};

export const MESSAGES = {
  en: { ...MESSAGES_EN_STARTUP },
  ko: {},
};

export const FEATURE_LOCALE_SCOPES = [
  'meeting',
  'map',
  'help',
  'invite',
  'photo',
  'quickJump',
  'onboarding',
  'captions',
  'webcam',
  'wayfinding',
  'moderation',
  'toast',
  'room',
  'roster',
];
const FEATURE_LOCALE_SCOPE_SET = new Set(FEATURE_LOCALE_SCOPES);

const DEFAULT_LOCALE_MESSAGE_LOADERS = {
  en: {
    hud: () => import('./i18n-en-hud.js'),
    meeting: () => import('./i18n-en-meeting.js'),
    map: () => import('./i18n-en-map.js'),
    help: () => import('./i18n-en-help.js'),
    invite: () => import('./i18n-en-invite.js'),
    photo: () => import('./i18n-en-photo.js'),
    quickJump: () => import('./i18n-en-quick-jump.js'),
    onboarding: () => import('./i18n-en-onboarding.js'),
    captions: () => import('./i18n-en-captions.js'),
    webcam: () => import('./i18n-en-webcam.js'),
    wayfinding: () => import('./i18n-en-wayfinding.js'),
    moderation: () => import('./i18n-en-moderation.js'),
    toast: () => import('./i18n-en-toast.js'),
    room: () => import('./i18n-en-room.js'),
    roster: () => import('./i18n-en-roster.js'),
  },
  ko: {
    startup: () => import('./i18n-ko-startup.js'),
    hud: () => import('./i18n-ko-hud.js'),
    meeting: () => import('./i18n-ko-meeting.js'),
    map: () => import('./i18n-ko-map.js'),
    help: () => import('./i18n-ko-help.js'),
    invite: () => import('./i18n-ko-invite.js'),
    photo: () => import('./i18n-ko-photo.js'),
    quickJump: () => import('./i18n-ko-quick-jump.js'),
    onboarding: () => import('./i18n-ko-onboarding.js'),
    captions: () => import('./i18n-ko-captions.js'),
    webcam: () => import('./i18n-ko-webcam.js'),
    wayfinding: () => import('./i18n-ko-wayfinding.js'),
    moderation: () => import('./i18n-ko-moderation.js'),
    toast: () => import('./i18n-ko-toast.js'),
    room: () => import('./i18n-ko-room.js'),
    roster: () => import('./i18n-ko-roster.js'),
  },
};

const listeners = new Set();
let localeMessagesResetGen = 0;
const loadedMessageTables = {
  en: { startup: MESSAGES_EN_STARTUP, hud: null, all: null },
  ko: { startup: null, hud: null, all: null },
};
const loadedMessageScopes = {
  en: new Set(['startup']),
  ko: new Set(),
};
const localeMessagesPromises = new Map();

function normalizeMessageScope(scope) {
  if (scope === 'startup' || scope === 'hud' || FEATURE_LOCALE_SCOPE_SET.has(scope)) {
    return scope;
  }
  return 'all';
}

function notifyListeners() {
  for (const fn of listeners) fn(currentLocale);
}

function rebuildLocaleMessages(locale) {
  const tables = loadedMessageTables[locale];
  const next = {
    ...(locale === 'en' ? MESSAGES_EN_STARTUP : {}),
    ...(tables.all ?? {}),
    ...(tables.startup ?? {}),
    ...(tables.hud ?? {}),
  };
  for (const scope of FEATURE_LOCALE_SCOPES) {
    if (tables[scope]) Object.assign(next, tables[scope]);
  }
  MESSAGES[locale] = next;
}

function isScopeActive(scope) {
  return (
    loadedMessageScopes.en.has(scope) ||
    loadedMessageScopes.ko.has(scope) ||
    localeMessagesPromises.has(`en:${scope}`) ||
    localeMessagesPromises.has(`ko:${scope}`)
  );
}

export function registerLocaleMessages(locale, table, scope = 'all') {
  if (locale !== 'en' && locale !== 'ko') return;
  const normalizedScope = normalizeMessageScope(scope);
  if (!table) {
    localeMessagesResetGen += 1;
    if (normalizedScope === 'all') {
      if (locale === 'en') {
        loadedMessageTables.en.hud = null;
        loadedMessageTables.en.all = null;
        loadedMessageScopes.en.delete('hud');
        localeMessagesPromises.delete('en:hud');
        localeMessagesPromises.delete('en:all');
        for (const featureScope of FEATURE_LOCALE_SCOPES) {
          loadedMessageTables.en[featureScope] = null;
          loadedMessageScopes.en.delete(featureScope);
          localeMessagesPromises.delete(`en:${featureScope}`);
        }
        rebuildLocaleMessages('en');
        return;
      }
      loadedMessageTables.ko.startup = null;
      loadedMessageTables.ko.hud = null;
      loadedMessageTables.ko.all = null;
      loadedMessageScopes.ko.clear();
      localeMessagesPromises.delete('ko:startup');
      localeMessagesPromises.delete('ko:hud');
      localeMessagesPromises.delete('ko:all');
      for (const featureScope of FEATURE_LOCALE_SCOPES) {
        loadedMessageTables.ko[featureScope] = null;
        localeMessagesPromises.delete(`ko:${featureScope}`);
      }
      MESSAGES.ko = {};
      return;
    }
    if (locale === 'en' && normalizedScope === 'startup') return;
    loadedMessageTables[locale][normalizedScope] = null;
    loadedMessageTables[locale].all = null;
    loadedMessageScopes[locale].delete(normalizedScope);
    localeMessagesPromises.delete(`${locale}:${normalizedScope}`);
    localeMessagesPromises.delete(`${locale}:all`);
    rebuildLocaleMessages(locale);
    return;
  }
  if (normalizedScope === 'all') {
    loadedMessageTables[locale].all = { ...table };
    loadedMessageScopes[locale].add('startup');
    loadedMessageScopes[locale].add('hud');
  } else {
    loadedMessageTables[locale][normalizedScope] = { ...table };
    loadedMessageScopes[locale].add(normalizedScope);
  }
  rebuildLocaleMessages(locale);
}

export function hasLocaleMessages(locale = currentLocale, scope = 'all') {
  if (locale !== 'en' && locale !== 'ko') return false;
  const scopes = loadedMessageScopes[locale];
  const normalizedScope = normalizeMessageScope(scope);
  if (normalizedScope !== 'all') {
    return scopes.has(normalizedScope);
  }
  return scopes.has('startup') && scopes.has('hud');
}

function extractMessageTable(mod) {
  if (!mod || typeof mod !== 'object') return mod;
  if (mod.default && typeof mod.default === 'object') return mod.default;
  for (const [key, value] of Object.entries(mod)) {
    if (key.startsWith('MESSAGES_') && value && typeof value === 'object') {
      return value;
    }
  }
  return mod;
}

function loadLocaleMessageScope(locale, scope, loader, { notify = true } = {}) {
  return loadGenerationGuarded({
    isLoaded: () => hasLocaleMessages(locale, scope),
    getValue: () => MESSAGES[locale],
    inFlight: localeMessagesPromises,
    key: `${locale}:${scope}`,
    getGen: () => localeMessagesResetGen,
    loader,
    onResolved: (mod) => {
      const table = extractMessageTable(mod);
      registerLocaleMessages(locale, table, scope);
      if (
        notify &&
        (currentLocale === locale || (locale === 'en' && !hasLocaleMessages(currentLocale, scope)))
      ) {
        notifyListeners();
      }
    },
  });
}

export function loadLocaleMessages(locale = currentLocale, scope = 'all', loader = null) {
  const targetLocale = locale === 'ko' ? 'ko' : 'en';
  const targetScope = normalizeMessageScope(scope);

  if (targetLocale === 'en' && targetScope === 'startup') {
    return Promise.resolve(MESSAGES.en);
  }
  if (hasLocaleMessages(targetLocale, targetScope)) {
    return Promise.resolve(MESSAGES[targetLocale]);
  }
  if (typeof loader === 'function') {
    return loadLocaleMessageScope(targetLocale, targetScope, loader);
  }
  if (targetScope !== 'all') {
    const defaultLoader = DEFAULT_LOCALE_MESSAGE_LOADERS[targetLocale]?.[targetScope];
    if (!defaultLoader) return Promise.resolve(MESSAGES[targetLocale]);
    return loadLocaleMessageScope(targetLocale, targetScope, defaultLoader);
  }
  if (targetLocale === 'en') {
    return loadLocaleMessageScope('en', 'hud', DEFAULT_LOCALE_MESSAGE_LOADERS.en.hud);
  }
  const cacheKey = 'ko:all';
  if (localeMessagesPromises.has(cacheKey)) return localeMessagesPromises.get(cacheKey);
  const gen = localeMessagesResetGen;
  const promise = Promise.allSettled([
    loadLocaleMessageScope('ko', 'startup', DEFAULT_LOCALE_MESSAGE_LOADERS.ko.startup, {
      notify: false,
    }),
    loadLocaleMessageScope('ko', 'hud', DEFAULT_LOCALE_MESSAGE_LOADERS.ko.hud, {
      notify: false,
    }),
  ]).then((results) => {
    if (gen === localeMessagesResetGen) {
      localeMessagesPromises.delete(cacheKey);
      if (
        currentLocale === 'ko' &&
        (hasLocaleMessages('ko', 'startup') || hasLocaleMessages('ko', 'hud'))
      ) {
        notifyListeners();
      }
    }
    const rejected = results.find((result) => result.status === 'rejected');
    if (rejected) throw rejected.reason;
    return MESSAGES.ko;
  });
  localeMessagesPromises.set(cacheKey, promise);
  return promise;
}

function normalizeLocale(value) {
  if (typeof value !== 'string') return null;
  const tag = value.trim().toLowerCase();
  if (!tag) return null;
  if (tag === 'ko' || tag.startsWith('ko-')) return 'ko';
  return null;
}

export function detectLocale({
  storage = typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null,
  navigator: nav = typeof globalThis.navigator !== 'undefined' ? globalThis.navigator : null,
} = {}) {
  try {
    const saved = storage?.getItem(STORAGE_KEY);
    if (saved === 'en' || saved === 'ko') return saved;
  } catch {
    // Storage may be unavailable in restricted contexts or Node tests.
  }
  const browserLang = nav?.language ?? nav?.languages?.[0];
  return normalizeLocale(browserLang) === 'ko' ? 'ko' : 'en';
}

let currentLocale = detectLocale();

function syncDocumentLang() {
  if (globalThis.document?.documentElement) {
    globalThis.document.documentElement.lang = currentLocale;
  }
}
syncDocumentLang();

export function getLocale() {
  return currentLocale;
}

export function setLocale(next) {
  if (next !== 'en' && next !== 'ko') return currentLocale;
  currentLocale = next;
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, next);
  } catch {
    // Ignore storage write failures.
  }
  syncDocumentLang();
  notifyListeners();
  if (next === 'ko') {
    if (isScopeActive('hud')) {
      if (!hasLocaleMessages('ko', 'all')) {
        void loadLocaleMessages('ko', 'all').catch(() => {});
      }
    } else if (!hasLocaleMessages('ko', 'startup') && !localeMessagesPromises.has('ko:all')) {
      void loadLocaleMessages('ko', 'startup').catch(() => {});
    }
    if (!districtKoData) {
      void loadDistrictKo()
        .then((data) => {
          if (data && currentLocale === 'ko') {
            notifyListeners();
          }
        })
        .catch(() => {});
    }
  } else if (isScopeActive('hud') && !hasLocaleMessages('en', 'hud')) {
    void loadLocaleMessages('en', 'hud').catch(() => {});
  }
  for (const scope of FEATURE_LOCALE_SCOPES) {
    if (isScopeActive(scope) && !hasLocaleMessages(next, scope)) {
      void loadLocaleMessages(next, scope).catch(() => {});
    }
  }
  if (!hasLocaleData(next)) {
    void loadLocaleData(next)
      .then(() => {
        if (currentLocale === next) notifyListeners();
      })
      .catch(() => {});
  }
  if (isNpcDialogueActive() && !hasNpcDialogue(next)) {
    void loadNpcDialogue(next)
      .then(() => {
        if (currentLocale === next && hasNpcDialogue(next)) notifyListeners();
      })
      .catch(() => {});
  }
  return currentLocale;
}

export function toggleLocale() {
  return setLocale(currentLocale === 'en' ? 'ko' : 'en');
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function t(key, vars = null, locale = currentLocale) {
  const table = MESSAGES[locale] ?? MESSAGES.en;
  let value = table[key] ?? MESSAGES.en[key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      value = value.replaceAll(`{${k}}`, String(v));
    }
  }
  return value;
}

function stripKoreanSuffix(text) {
  if (!text) return '';
  return text
    .replace(/\s*·\s*[^·]*[가-힣][^·]*/g, '')
    .replace(/\s*\([^)]*[가-힣][^)]*\)/g, '')
    .trim();
}

const HILLS_TERRACE_RE = /^(West|East) Hills · Terrace (\d+)$/;
const TERRACE_CASA_RE = /^(West|East) Terrace (\d+) Casa$/;
const DERIVED_CASA_RE = /^(.+) Casa$/;

export function localizeRegion(area, locale = currentLocale) {
  if (!area) return { location: '', caption: '' };
  const entry = localeData?.REGION_LABELS?.[area];
  if (entry) {
    const pair = entry[locale] ?? entry.en;
    return { location: pair[0], caption: pair[1] };
  }
  const patterns = localeData?.REGION_PATTERN_LABELS;
  if (patterns) {
    const pick = (m) => m[locale] ?? m.en;
    const same = (label) => ({ location: label, caption: label });
    const hillsMatch = HILLS_TERRACE_RE.exec(area);
    if (hillsMatch) {
      return same(
        `${pick(patterns.directions[hillsMatch[1]])} ${pick(patterns.hills)} · ${pick(patterns.terrace)} ${hillsMatch[2]}`,
      );
    }
    const terraceCasaMatch = TERRACE_CASA_RE.exec(area);
    if (terraceCasaMatch) {
      return same(
        `${pick(patterns.directions[terraceCasaMatch[1]])} ${pick(patterns.terrace)} ${terraceCasaMatch[2]} ${pick(patterns.casa)}`,
      );
    }
    const casaMatch = DERIVED_CASA_RE.exec(area);
    const baseEntry = casaMatch && localeData.REGION_LABELS?.[casaMatch[1]];
    if (baseEntry) {
      return same(`${pick(baseEntry)[0]} ${pick(patterns.casa)}`);
    }
  }
  if (area === 'Marigold Bridge') {
    return { location: 'Marigold Bridge', caption: 'Puente de Flores' };
  }
  const resolved = locale === 'en' ? stripKoreanSuffix(area) : area;
  return { location: resolved, caption: resolved };
}

export function localizeNpc(def, locale = currentLocale) {
  const id = def.id;
  const targetLocale = locale === 'ko' ? 'ko' : 'en';
  const en = localeData?.NPC_EN?.[id];
  const overlay = targetLocale === 'en' ? en : localeData?.NPC_KO?.[id];
  const dialogue = npcDialogueData[targetLocale]?.[id];
  const enDialogue = npcDialogueData.en?.[id];
  if (overlay || dialogue) {
    return {
      name: def.name,
      role: overlay?.role ?? def.role ?? en?.role ?? '',
      lines:
        targetLocale === 'ko'
          ? (dialogue?.lines ?? overlay?.lines ?? def.lines ?? enDialogue?.lines ?? en?.lines ?? [])
          : (dialogue?.lines ?? overlay?.lines ?? def.lines ?? []),
      context:
        targetLocale === 'ko'
          ? (dialogue?.context ?? overlay?.context ?? enDialogue?.context ?? en?.context)
          : (dialogue?.context ?? overlay?.context),
    };
  }
  return {
    name: def.name,
    role: def.role ?? en?.role ?? '',
    lines: def.lines ?? enDialogue?.lines ?? en?.lines ?? [],
  };
}

function humanizeEventFallback(ev, locale) {
  if (typeof ev?.id === 'string' && ev.id) {
    const cleaned = ev.id.replace(/^evt-/, '').replace(/[-_]+/g, ' ').trim();
    if (cleaned) {
      return cleaned.replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
    }
  }
  if (ev?.district) {
    return localizeRegion(ev.district, locale).location;
  }
  return '';
}

export function localizeEvent(ev, locale = currentLocale) {
  const ko = districtKoData?.events?.[ev.id];
  const en = localeData?.EVENT_EN?.[ev.id];
  const rawTitle = ko?.title ?? ev.title ?? '';
  const rawDetail = ko?.detail ?? ev.detail ?? '';
  if (locale === 'en') {
    if (en) return en;
    const title = stripKoreanSuffix(rawTitle) || humanizeEventFallback(ev, 'en');
    return { title, detail: rawDetail };
  }
  const detail = rawDetail || en?.detail || '';
  if (localeData?.EVENT_KO_TITLE?.[ev.id]) {
    return { title: localeData.EVENT_KO_TITLE[ev.id], detail };
  }
  // Remove mixed "Spanish · Korean" concatenation in Korean locale by keeping the Korean title.
  const parts = rawTitle.split(' · ');
  const koTitle =
    parts.length > 1 && /[가-힣]/.test(parts[parts.length - 1])
      ? parts[parts.length - 1].trim()
      : rawTitle;
  const title = koTitle || en?.title || humanizeEventFallback(ev, 'ko');
  return { title, detail };
}

export function localizeSpot(spot, locale = currentLocale) {
  const overlay = (locale === 'en' ? localeData?.SPOT_EN : localeData?.SPOT_KO)?.[spot.id];
  if (overlay) return overlay;
  const name = spot.name ?? '';
  return {
    name: locale === 'en' ? stripKoreanSuffix(name) : name,
    subtitle: spot.subtitle ?? '',
    action: spot.action ?? '',
  };
}

export function localizeBench(bench, locale = currentLocale) {
  if (locale === 'en') {
    return {
      name: localeData?.BENCH_NAME_EN?.[bench.id] ?? stripKoreanSuffix(bench.name),
      label: localeData?.BENCH_LABEL_EN?.[bench.label] ?? bench.label,
    };
  }
  return {
    name:
      localeData?.BENCH_NAME_KO?.[bench.id] ??
      localeData?.localizeKoBenchName?.(bench.name, localeData.REGION_LABELS) ??
      bench.name,
    label: localeData?.BENCH_LABEL_KO?.[bench.label] ?? bench.label,
  };
}

function localizeTransit(table, item, locale, useLineId) {
  const isStr = typeof item === 'string';
  const id = isStr ? item : useLineId ? (item?.lineId ?? item?.id) : item?.id;
  const entry = localeData?.[table]?.[id];
  if (entry) return entry[locale] ?? entry.en;
  const fb = isStr ? item : (item?.name ?? '');
  return locale === 'en' ? stripKoreanSuffix(fb) : fb;
}

export function localizeTrolley(vehicleOrId, locale = currentLocale) {
  return localizeTransit('TROLLEY_LABELS', vehicleOrId, locale, false);
}

export function localizeStation(stationOrId, locale = currentLocale) {
  const isStr = typeof stationOrId === 'string';
  const id = isStr ? stationOrId : stationOrId?.id;
  const fallback = isStr ? stationOrId : (stationOrId?.name ?? '');
  if (id && localeData?.STATION_LABELS?.[id]) {
    return localeData.STATION_LABELS[id][locale] ?? localeData.STATION_LABELS[id].en;
  }
  if (id?.includes(':')) {
    const [lineId, endKey] = id.split(':');
    const line = localeData?.CABLECAR_LABELS?.[lineId];
    if (line?.[endKey]) return line[endKey][locale] ?? line[endKey].en;
  }
  if (locale === 'en') return stripKoreanSuffix(fallback);
  const koMatch = fallback.match(/\(([^)]*[가-힣][^)]*)\)/);
  return koMatch ? koMatch[1] : fallback;
}

export function localizeCableCar(lineOrId, locale = currentLocale) {
  return localizeTransit('CABLECAR_LABELS', lineOrId, locale, true);
}

export function localizeTerminal(lineId, endKey, fallbackName = '', locale = currentLocale) {
  const entry = localeData?.CABLECAR_LABELS?.[lineId]?.[endKey];
  if (entry) return entry[locale] ?? entry.en;
  return localizeStation(fallbackName, locale);
}

export function localizeAlebrije(al, locale = currentLocale) {
  const id = al?.id;
  const rawArchetype = typeof al?.archetype === 'string' ? al.archetype : '';
  const archKey = rawArchetype ? `map.alebrijeArchetype.${rawArchetype}` : '';
  const target = locale === 'ko' ? 'ko' : 'en';
  const archetype =
    (archKey && (MESSAGES[target]?.[archKey] ?? MESSAGES.en?.[archKey])) || rawArchetype;
  const en = localeData?.ALEBRIJE_EN?.[id];
  if (locale === 'en' && en) {
    return { name: en.name, lore: en.lore, archetype };
  }
  const ko = districtKoData?.alebrijes?.[id];
  return {
    name: ko?.name ?? al?.name ?? en?.name ?? '',
    lore: ko?.lore ?? al?.lore ?? en?.lore ?? '',
    archetype,
  };
}
