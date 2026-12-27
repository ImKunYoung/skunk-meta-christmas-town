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
  if (data.SPOT_KO || data.BENCH_LABEL_KO || data.EVENT_KO_TITLE) {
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
  if (locale === 'en' || locale === 'ko') {
    return loadedLocaleDataParts.has('shared') && loadedLocaleDataParts.has(locale);
  }
  if (locale === 'all') {
    return (
      loadedLocaleDataParts.has('shared') &&
      loadedLocaleDataParts.has('en') &&
      loadedLocaleDataParts.has('ko')
    );
  }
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

export function loadLocaleData(localeOrLoader = currentLocale, loader = null) {
  if (typeof localeOrLoader === 'function') {
    return loadLocaleData(currentLocale, localeOrLoader);
  }
  const targetLocale = localeOrLoader === 'ko' ? 'ko' : 'en';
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
  if (hasLocaleData('all')) {
    return Promise.resolve(localeData);
  }
  return Promise.all([
    loadLocaleDataPart('shared', DEFAULT_LOCALE_DATA_LOADERS.shared),
    loadLocaleDataPart('en', DEFAULT_LOCALE_DATA_LOADERS.en),
    loadLocaleDataPart('ko', DEFAULT_LOCALE_DATA_LOADERS.ko),
  ]).then(() => localeData);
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

export function loadDistrictKo(loader) {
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
    districtKoPromise = Promise.resolve()
      .then(() => resolveData())
      .then((data) => {
        registerDistrictKoData(data);
        return data;
      })
      .catch((error) => {
        districtKoPromise = null;
        throw error;
      });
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
  'arrival.inviteJoinSpot': 'Join at {place}',
  'arrival.inviteJoinHost': 'Join your friend',
  'arrival.footerWorld': 'COCO <b>·</b> A FAN-MADE WORLD',
  'arrival.reconnectNote': 'Auto-reconnect preserves your place if your connection drops.',
  'arrival.audioCheck': 'Audio check',
  'arrival.joinMuted': 'Join muted',
  'arrival.joinMutedBadge': 'Join muted',
  'arrival.micOnBadge': 'Mic on',
  'arrival.testMic': 'Test mic',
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
  'hud.micModePtt': 'Push-to-talk (Hold B)',
  'hud.micModePttTouch': 'Push-to-talk (Hold button)',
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
  'room.invalidUrlNotice': 'Invalid room name in URL. Showing Main District instead.',
  'room.switchSummary': 'Switch room',
  'room.activeRoomsLabel': 'Active rooms',
  'room.customLabel': 'Custom room URL',
  'room.customPlaceholder': 'e.g. team-fiesta',
  'room.customApply': 'Select',
  'room.customHint': 'Typing a room URL also applies automatically when you join.',
  'room.customInvalid': 'Use 1–32 lowercase letters, numbers, or hyphens.',
  'room.chipFull': 'Full',
  'room.chipLocked': 'Locked',
  'room.chipPasscode': 'Passcode',
  'room.passcodeLabel': 'ROOM PASSCODE',
  'room.passcodeInputPlaceholder': 'Enter room passcode',
};

export const MESSAGES = {
  en: { ...MESSAGES_EN_STARTUP },
  ko: {},
};

const DEFAULT_LOCALE_MESSAGE_LOADERS = {
  en: {
    hud: () => import('./i18n-en-hud.js'),
  },
  ko: {
    startup: () => import('./i18n-ko-startup.js'),
    hud: () => import('./i18n-ko-hud.js'),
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

function notifyListeners() {
  for (const fn of listeners) fn(currentLocale);
}

function rebuildLocaleMessages(locale) {
  const tables = loadedMessageTables[locale];
  const base = locale === 'en' ? MESSAGES_EN_STARTUP : {};
  MESSAGES[locale] = {
    ...base,
    ...(tables.all ?? {}),
    ...(tables.startup ?? {}),
    ...(tables.hud ?? {}),
  };
}

function isHudScopeActive() {
  return (
    loadedMessageScopes.en.has('hud') ||
    loadedMessageScopes.ko.has('hud') ||
    localeMessagesPromises.has('en:hud') ||
    localeMessagesPromises.has('ko:hud')
  );
}

export function registerLocaleMessages(locale, table, scope = 'all') {
  if (locale !== 'en' && locale !== 'ko') return;
  const normalizedScope = scope === 'startup' || scope === 'hud' ? scope : 'all';
  if (!table) {
    localeMessagesResetGen += 1;
    if (locale === 'en') {
      loadedMessageTables.en.hud = null;
      loadedMessageTables.en.all = null;
      loadedMessageScopes.en.delete('hud');
      localeMessagesPromises.delete('en:hud');
      localeMessagesPromises.delete('en:all');
      rebuildLocaleMessages('en');
      return;
    }
    if (normalizedScope === 'all') {
      loadedMessageTables.ko.startup = null;
      loadedMessageTables.ko.hud = null;
      loadedMessageTables.ko.all = null;
      loadedMessageScopes.ko.clear();
      localeMessagesPromises.delete('ko:startup');
      localeMessagesPromises.delete('ko:hud');
      localeMessagesPromises.delete('ko:all');
      MESSAGES.ko = {};
      return;
    }
    loadedMessageTables.ko[normalizedScope] = null;
    loadedMessageTables.ko.all = null;
    loadedMessageScopes.ko.delete(normalizedScope);
    localeMessagesPromises.delete(`ko:${normalizedScope}`);
    localeMessagesPromises.delete('ko:all');
    rebuildLocaleMessages('ko');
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
  if (scope === 'startup' || scope === 'hud') {
    return scopes.has(scope);
  }
  return scopes.has('startup') && scopes.has('hud');
}

function extractMessageTable(mod) {
  return (
    mod?.MESSAGES_EN_HUD ?? mod?.MESSAGES_KO_STARTUP ?? mod?.MESSAGES_KO_HUD ?? mod?.default ?? mod
  );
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

export function loadLocaleMessages(
  locale = currentLocale,
  scopeOrLoader = 'all',
  maybeLoader = null,
) {
  const targetLocale = locale === 'ko' ? 'ko' : 'en';
  let scope = 'all';
  let loader = maybeLoader;
  if (typeof scopeOrLoader === 'function') {
    loader = scopeOrLoader;
  } else if (scopeOrLoader === 'startup' || scopeOrLoader === 'hud' || scopeOrLoader === 'all') {
    scope = scopeOrLoader;
  }

  if (targetLocale === 'en' && scope === 'startup') {
    return Promise.resolve(MESSAGES.en);
  }
  if (hasLocaleMessages(targetLocale, scope)) {
    return Promise.resolve(MESSAGES[targetLocale]);
  }
  if (typeof loader === 'function') {
    return loadLocaleMessageScope(targetLocale, scope, loader);
  }
  if (scope === 'startup' || scope === 'hud') {
    const defaultLoader = DEFAULT_LOCALE_MESSAGE_LOADERS[targetLocale]?.[scope];
    if (!defaultLoader) return Promise.resolve(MESSAGES[targetLocale]);
    return loadLocaleMessageScope(targetLocale, scope, defaultLoader);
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
    if (isHudScopeActive()) {
      if (!hasLocaleMessages('ko', 'all')) {
        void loadLocaleMessages('ko', 'all').catch(() => {});
      }
    } else if (!hasLocaleMessages('ko', 'startup') && !localeMessagesPromises.has('ko:all')) {
      void loadLocaleMessages('ko', 'startup').catch(() => {});
    }
    if (!hasLocaleData('ko')) {
      void loadLocaleData('ko')
        .then(() => {
          if (currentLocale === 'ko') notifyListeners();
        })
        .catch(() => {});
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
  } else if (next === 'en') {
    if (isHudScopeActive() && !hasLocaleMessages('en', 'hud')) {
      void loadLocaleMessages('en', 'hud').catch(() => {});
    }
    if (!hasLocaleData('en')) {
      void loadLocaleData('en')
        .then(() => {
          if (currentLocale === 'en') notifyListeners();
        })
        .catch(() => {});
    }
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
    const hillsMatch = HILLS_TERRACE_RE.exec(area);
    if (hillsMatch) {
      const dir = patterns.directions[hillsMatch[1]];
      const label = `${dir[locale] ?? dir.en} ${patterns.hills[locale] ?? patterns.hills.en} · ${patterns.terrace[locale] ?? patterns.terrace.en} ${hillsMatch[2]}`;
      return { location: label, caption: label };
    }
    const terraceCasaMatch = TERRACE_CASA_RE.exec(area);
    if (terraceCasaMatch) {
      const dir = patterns.directions[terraceCasaMatch[1]];
      const label = `${dir[locale] ?? dir.en} ${patterns.terrace[locale] ?? patterns.terrace.en} ${terraceCasaMatch[2]} ${patterns.casa[locale] ?? patterns.casa.en}`;
      return { location: label, caption: label };
    }
    const casaMatch = DERIVED_CASA_RE.exec(area);
    if (casaMatch) {
      const baseEntry = localeData.REGION_LABELS?.[casaMatch[1]];
      if (baseEntry) {
        const pair = baseEntry[locale] ?? baseEntry.en;
        const label = `${pair[0]} ${patterns.casa[locale] ?? patterns.casa.en}`;
        return { location: label, caption: label };
      }
    }
  }
  if (area === 'Marigold Bridge') {
    return { location: 'Marigold Bridge', caption: 'Puente de Flores' };
  }
  if (locale === 'en') {
    const clean = stripKoreanSuffix(area);
    return { location: clean, caption: clean };
  }
  return { location: area, caption: area };
}

export function localizeNpc(def, locale = currentLocale) {
  if (locale === 'en') {
    const overlay = localeData?.NPC_EN?.[def.id];
    if (overlay) {
      return { name: def.name, role: overlay.role, lines: overlay.lines };
    }
  }
  const ko = districtKoData?.npcs?.[def.id];
  const role = ko?.role ?? def.role ?? localeData?.NPC_EN?.[def.id]?.role ?? '';
  const lines = ko?.lines ?? def.lines ?? localeData?.NPC_EN?.[def.id]?.lines ?? [];
  return { name: def.name, role, lines };
}

export function localizeEvent(ev, locale = currentLocale) {
  const ko = districtKoData?.events?.[ev.id];
  const rawTitle = ko?.title ?? ev.title ?? '';
  const rawDetail = ko?.detail ?? ev.detail ?? '';
  if (locale === 'en') {
    const overlay = localeData?.EVENT_EN?.[ev.id];
    if (overlay) return overlay;
    return { title: stripKoreanSuffix(rawTitle), detail: rawDetail };
  }
  if (localeData?.EVENT_KO_TITLE?.[ev.id]) {
    return { title: localeData.EVENT_KO_TITLE[ev.id], detail: rawDetail };
  }
  // Remove mixed "Spanish · Korean" concatenation in Korean locale by keeping the Korean title.
  const parts = rawTitle.split(' · ');
  const koTitle =
    parts.length > 1 && /[가-힣]/.test(parts[parts.length - 1])
      ? parts[parts.length - 1].trim()
      : rawTitle;
  return { title: koTitle, detail: rawDetail };
}

export function localizeSpot(spot, locale = currentLocale) {
  if (locale === 'en') {
    const overlay = localeData?.SPOT_EN?.[spot.id];
    if (overlay) return overlay;
    return {
      name: stripKoreanSuffix(spot.name ?? ''),
      subtitle: spot.subtitle ?? '',
      action: spot.action ?? '',
    };
  }
  const overlay = localeData?.SPOT_KO?.[spot.id];
  if (overlay) return overlay;
  return {
    name: spot.name ?? '',
    subtitle: spot.subtitle ?? '',
    action: spot.action ?? '',
  };
}

const KO_SEAT_SUFFIXES = [
  ['Patio Bistro West', '서쪽 테라스'],
  ['Patio Bistro East', '동쪽 테라스'],
  ['Window Bistro', '창가 비스트로'],
  ['Indoor Seat', '실내 좌석'],
  ['Bench', '벤치'],
  ['Seat', '좌석'],
];

function cleanKoBenchName(name) {
  if (!/[가-힣]/.test(name)) return name;
  const parts = name.split(' · ');
  let koPart = parts.length > 1 ? parts[parts.length - 1].trim() : name;
  for (const [enSuffix, koSuffix] of KO_SEAT_SUFFIXES) {
    if (koPart.endsWith(` ${enSuffix}`)) {
      koPart = `${koPart.slice(0, -enSuffix.length - 1)} ${koSuffix}`;
      break;
    }
  }
  return koPart;
}

export function localizeBench(bench, locale = currentLocale) {
  if (locale === 'en') {
    return {
      name: localeData?.BENCH_NAME_EN?.[bench.id] ?? stripKoreanSuffix(bench.name),
      label: localeData?.BENCH_LABEL_EN?.[bench.label] ?? bench.label,
    };
  }
  return {
    name: cleanKoBenchName(bench.name),
    label: localeData?.BENCH_LABEL_KO?.[bench.label] ?? bench.label,
  };
}

export function localizeTrolley(vehicleOrId, locale = currentLocale) {
  const id = typeof vehicleOrId === 'string' ? vehicleOrId : vehicleOrId?.id;
  const fallback = typeof vehicleOrId === 'string' ? vehicleOrId : (vehicleOrId?.name ?? '');
  const entry = localeData?.TROLLEY_LABELS?.[id];
  if (entry) return entry[locale] ?? entry.en;
  return locale === 'en' ? stripKoreanSuffix(fallback) : fallback;
}

export function localizeStation(stationOrId, locale = currentLocale) {
  const id = typeof stationOrId === 'string' ? stationOrId : stationOrId?.id;
  const fallback = typeof stationOrId === 'string' ? stationOrId : (stationOrId?.name ?? '');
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
  const id = typeof lineOrId === 'string' ? lineOrId : (lineOrId?.lineId ?? lineOrId?.id);
  const fallback = typeof lineOrId === 'string' ? lineOrId : (lineOrId?.name ?? '');
  const entry = localeData?.CABLECAR_LABELS?.[id];
  if (entry) return entry[locale] ?? entry.en;
  return locale === 'en' ? stripKoreanSuffix(fallback) : fallback;
}

export function localizeTerminal(lineId, endKey, fallbackName = '', locale = currentLocale) {
  const entry = localeData?.CABLECAR_LABELS?.[lineId]?.[endKey];
  if (entry) return entry[locale] ?? entry.en;
  return localizeStation(fallbackName, locale);
}

export function localizeAlebrije(al, locale = currentLocale) {
  const id = al?.id;
  if (locale === 'en') {
    const en = localeData?.ALEBRIJE_EN?.[id];
    if (en) return en;
  }
  const ko = districtKoData?.alebrijes?.[id];
  return {
    name: ko?.name ?? al?.name ?? localeData?.ALEBRIJE_EN?.[id]?.name ?? '',
    lore: ko?.lore ?? al?.lore ?? localeData?.ALEBRIJE_EN?.[id]?.lore ?? '',
  };
}
