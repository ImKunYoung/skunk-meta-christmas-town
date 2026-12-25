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
  if (data.EVENT_EN || data.NPC_EN || data.SPOT_EN || data.BENCH_NAME_EN || data.BENCH_LABEL_EN) {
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

function loadLocaleDataPart(part, loader) {
  if (loadedLocaleDataParts.has(part)) return Promise.resolve(localeData);
  if (localeDataPartPromises.has(part)) return localeDataPartPromises.get(part);
  const gen = localeDataResetGen;
  let pending;
  try {
    pending = Promise.resolve(loader());
  } catch (error) {
    return Promise.reject(error);
  }
  const promise = pending
    .then((mod) => {
      if (gen === localeDataResetGen) {
        registerLocaleData(mod, part);
        localeDataPartPromises.delete(part);
      }
      return localeData;
    })
    .catch((error) => {
      if (gen === localeDataResetGen) {
        localeDataPartPromises.delete(part);
      }
      throw error;
    });
  localeDataPartPromises.set(part, promise);
  return promise;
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

export const MESSAGES = {
  en: {
    'doc.title': 'Coco · Land of the Dead',
    'world.ariaLabel': 'The three-dimensional Land of the Dead',
    'arrival.titleHtml': 'Land of<br />the <em>Dead</em>',
    'arrival.tagline': 'Follow the marigolds.',
    'arrival.copy':
      'Cross the golden bridge into a city of lights. There’s a place for you on the other side.',
    'arrival.inviteBadge': 'INVITED DESTINATION',
    'arrival.inviteHostDest': 'Beside your host',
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
    'arrival.stopTest': 'Stop test',
    'locale.toggleAria': 'EN / KO, switch language between English and Korean',
    'status.loading': 'Lighting the city…',
    'status.downloading': 'Downloading city…',
    'status.optimizing': 'Optimizing instances…',
    'status.compiling': 'Compiling shaders…',
    'status.ready': 'The marigold bridge is open · Up to 24 visitors',
    'status.openingGate': 'Opening the arrival gate…',
    'status.connectionLost': 'Connection lost. Cross again to rejoin.',
    'status.unreachable': 'The local district could not be reached. Try again.',
    'status.left': 'You left the district. Cross again any time.',
    'status.webglError':
      'The city could not be rendered. Use a WebGL 2 browser and reload this page.',
    'hud.brandTitle': 'Land of the Dead',
    'hud.exploringDistrict': 'Exploring district',
    'hud.rosterAria': 'Visitors in the district',
    'hud.visitorSingular': 'visitor',
    'hud.visitorPlural': 'visitors',
    'hud.youSuffix': ' (you)',
    'presence.yourStatus': 'Your status',
    'presence.active': 'Active',
    'presence.busy': 'Busy',
    'presence.away': 'Away',
    'presence.afk': 'AFK',
    'presence.setActiveAria': 'Set status to Active',
    'presence.setBusyAria': 'Set status to Busy',
    'presence.setAwayAria': 'Set status to Away',
    'presence.badgeAria': 'Status: {status}',
    'presence.announced': 'Status set to {status}',
    'hud.motionPause': 'Pause motion',
    'hud.navPad': 'Nav pad',
    'hud.controlsHelp': 'Controls & help',
    'hud.music': 'Music',
    'hud.voice': 'Voice',
    'hud.mic': 'Mic',
    'hud.quietMode': 'Quiet mode',
    'hud.quietBadge': 'Quiet',
    'hud.quietRosterHint': 'Quiet mode pauses incoming voice, DMs, and teleports.',
    'quiet.toastOnTitle': 'Quiet mode on',
    'quiet.toastOnDetail': 'Incoming DMs, voice, and teleports are paused.',
    'quiet.toastOffTitle': 'Quiet mode off',
    'quiet.toastOffDetail': 'Incoming DMs, voice, and teleports are enabled again.',
    'quiet.unavailableTitle': 'Unavailable in Quiet mode',
    'hud.shortcuts': 'Keys',
    'hud.quickAudioAria': 'Quick audio controls',
    'hud.settings': 'Settings',
    'hud.settingsAria': 'Settings',
    'hud.settingsGroupAria': 'Settings menu',
    'hud.settingsTabsAria': 'Settings sections',
    'hud.settingsTabGeneral': 'General',
    'hud.settingsTabAudio': 'Audio',
    'hud.settingsTabDisplay': 'Display',
    'hud.language': 'Language',
    'hud.languageToggleAria': 'Language EN / KO, switch between English and Korean',
    'hud.invite': 'Invite',
    'hud.inviteAria': 'Invite — copy link',
    'hud.copyInvite': 'Copy invite',
    'hud.copyInviteAria': 'Copy invite link',
    'solo.bannerRegionAria': 'Solo room welcome',
    'solo.welcomeTitle': 'You are the first visitor here',
    'solo.welcomeSubtitle':
      'Invite a friend to arrive beside you, or explore landmarks across the city.',
    'solo.rosterCopy': 'No other visitors yet. Share your link to meet here.',
    'solo.copyInvite': 'Copy Invite Link',
    'solo.exploreMap': 'Explore District Map',
    'solo.dismiss': 'Dismiss',
    'hud.audioMixer': 'Audio mixer',
    'hud.camera': 'Camera',
    'hud.cameraGroupAria': 'Camera controls',
    'hud.lookSensitivity': 'Look sensitivity',
    'hud.invertY': 'Invert Y-axis',
    'hud.cameraThirdPerson': 'Third-person view',
    'hud.cameraThirdPersonTitle': 'Third-person view (C)',
    'hud.photoMode': 'Photo',
    'hud.photoModeAria': 'Enter photo mode (P)',
    'hud.micMode': 'Mic mode',
    'hud.micModeToggle': 'Toggle (V)',
    'hud.micModePtt': 'Push-to-talk (Hold B)',
    'hud.micModePttTouch': 'Push-to-talk (Hold button)',
    'hud.micDevice': 'Microphone',
    'hud.defaultMic': 'Default microphone',
    'hud.micTest': 'Mic test',
    'hud.micTestPending': 'Testing…',
    'hud.micTestActive': 'Local loopback active — not sent to nearby visitors.',
    'hud.micTestTimedOut': 'Mic test ended after 10 seconds.',
    'hud.micLevelAria': 'Microphone input level',
    'hud.voiceProcessing': 'Voice processing',
    'hud.echoCancellation': 'Echo cancellation',
    'hud.noiseSuppression': 'Noise suppression',
    'hud.autoGainControl': 'Auto gain control',
    'hud.voiceProcessingHint': 'Recommended on for laptop speakers.',
    'hud.speakerDevice': 'Speaker',
    'hud.defaultSpeaker': 'Default speaker',
    'hud.speakerNumbered': 'Speaker {index}',
    'hud.speakerTest': 'Test speaker',
    'hud.speakerTestPlaying': 'Playing…',
    'hud.speakerUnsupported':
      'Speaker selection is not supported in this browser; using system default.',
    'hud.speakerFallback': 'Selected speaker unavailable; switched to default output.',
    'hud.musicVolume': 'Park music',
    'hud.sfxVolume': 'Sound effects',
    'hud.voiceVolume': 'Voice chat',
    'hud.graphics': 'Graphics',
    'hud.graphicsQuality': 'Quality',
    'hud.graphicsLow': 'Low',
    'hud.graphicsMedium': 'Medium',
    'hud.graphicsHigh': 'High',
    'hud.graphicsBloom': 'Bloom glow',
    'hud.leave': 'Leave',
    'connection.regionAria': 'Connection status',
    'connection.retryNow': 'Retry now',
    'connection.returnArrival': 'Return to arrival',
    'emote.barAria': 'Avatar emotes',
    'emote.waveAria': 'Wave 1',
    'emote.clapAria': 'Clap 2',
    'emote.cheerAria': 'Cheer 3',
    'emote.heartAria': 'Heart 4',
    'emote.raiseHand': 'Raise hand',
    'emote.lowerHand': 'Lower hand',
    'emote.raiseHandAria': 'Raise hand 5',
    'emote.lowerHandAria': 'Lower hand 5',
    'emote.handRaisedBadge': '✋ Hand raised',
    'emote.handRaisedTag': 'Hand raised',
    'emote.handRaisedAnnounce': 'Hand raised',
    'emote.handLoweredAnnounce': 'Hand lowered',
    'hud.locate': 'Locate',
    'hud.locateAria': 'Locate {name}',
    'follow.action': 'Follow',
    'follow.active': 'Following',
    'follow.actionAria': 'Follow {name}',
    'follow.actionQuietAria': 'Follow {name} — unavailable in Quiet mode',
    'follow.activeAria': 'Following {name} — stop following',
    'wayfinding.regionAria': 'Active waypoint status',
    'wayfinding.clear': 'Clear',
    'wayfinding.arrivedAnnounce': 'Arrived at {title}.',
    'teleport.jumpTo': 'Jump to',
    'teleport.jumpToAria': 'Jump to {name}',
    'teleport.jumpToQuietAria': 'Jump to {name} — unavailable in Quiet mode',
    'teleport.warpHere': 'Warp here',
    'teleport.warpToAria': 'Warp here, {name}',
    'teleport.arrivedSpotTitle': 'Warped to {name}',
    'teleport.arrivedSpotDetail': 'You arrived near the landmark.',
    'teleport.arrivedPlayerTitle': 'Jumped to {name}',
    'teleport.arrivedPlayerDetail': 'You are now in proximity voice range.',
    'teleport.rejectedTitle': 'Could not warp',
    'teleport.cooldownDetail': 'Wait {seconds}s before warping again.',
    'teleport.playerUnavailableDetail': 'That visitor is no longer in the district.',
    'teleport.targetUnavailableDetail': 'That visitor is not available right now.',
    'teleport.targetInTransitDetail': 'That visitor is in transit with no nearby platform.',
    'teleport.unavailableDetail': 'No standable landing spot is available there.',
    'emote.waveBadge': '👋 Wave',
    'emote.clapBadge': '👏 Clap',
    'emote.cheerBadge': '🎉 Cheer',
    'emote.heartBadge': '❤️ Heart',
    'chat.title': 'Plaza chat',
    'chat.unreadSingular': '1 unread message',
    'chat.unreadPlural': '{count} unread messages',
    'chat.hide': 'Hide chat',
    'chat.show': 'Show chat',
    'chat.empty': 'Say hello to the other side.',
    'chat.logAria': 'Chat messages',
    'chat.inputAria': 'Message',
    'chat.inputPlaceholder': 'Write a message…',
    'chat.sendAria': 'Send message',
    'chat.rateLimited': 'Please wait a moment before sending another message.',
    'chat.dmTarget': 'Direct message to {name}',
    'chat.dmInputPlaceholder': 'Message {name}…',
    'chat.targetClearAria': 'Return to public chat',
    'chat.returnedToPublic': 'Returned to public chat',
    'chat.dmBadgeTo': 'DM → {name}',
    'chat.dmBadgeFrom': 'DM',
    'chat.reply': 'Reply',
    'chat.replyAria': 'Reply to {name}',
    'chat.alertAria': 'Chat alerts',
    'chat.alertOnTitle': 'Chat alerts on',
    'chat.alertOffTitle': 'Chat alerts muted',
    'chat.alertMuteAria': 'Mute chat alerts',
    'chat.alertUnmuteAria': 'Unmute chat alerts',
    'chat.alertEnabledAnnounce': 'Chat alert chimes enabled',
    'chat.alertDisabledAnnounce': 'Chat alert chimes muted',
    'chat.dmReceivedAnnounce': 'Direct message from {name}',
    'chat.mentionAnnounce': '{name} mentioned you in Plaza chat',
    'chat.mentionSuggestionsAria': 'Mention a visitor',
    'chat.recipientLeft': '{name} left the district. Switched to Plaza chat.',
    'chat.recipientOffline': 'That visitor is no longer in the district.',
    'chat.recipientUnavailable': 'That visitor is not available for direct messages right now.',
    'chat.recipientBlocked': '{name} was blocked. Switched to Plaza chat.',
    'chat.scopeAria': 'Chat audience',
    'chat.scopeRoom': 'Room',
    'chat.scopeNearby': 'Nearby ({count})',
    'chat.scopeNearbyAria': 'Nearby visitors within {metres} metres ({count} in range)',
    'chat.scopeRoomAnnounce': 'Switched to Room chat',
    'chat.scopeNearbyAnnounce': 'Switched to Nearby chat ({count} within {metres} m)',
    'chat.nearbyBadge': 'Nearby',
    'chat.nearbyInputPlaceholder': 'Message nearby visitors…',
    'chat.nearbyInputAria': 'Nearby message (within {metres} m)',
    'chat.nearbyEmptyStatus': 'No visitors are within {metres} m.',
    'chat.returnedToNearby': 'Returned to Nearby chat (within {metres} m)',
    'chat.jumpLatestSingular': '1 new message ↓',
    'chat.jumpLatestPlural': '{count} new messages ↓',
    'chat.emojiToggleAria': 'Insert emoji',
    'chat.emojiPickerAria': 'Emoji picker',
    'chat.typingSingle': '{name} is typing…',
    'chat.typingSingleDm': '{name} is typing a DM…',
    'chat.typingTwo': '{first} and {second} are typing…',
    'chat.typingMany': '{first} and {count} others are typing…',
    'roster.message': 'Message',
    'roster.messageAria': 'Message {name}',
    'roster.messageQuietAria': 'Message {name} — unavailable in Quiet mode',
    'roster.ring': 'Ring',
    'roster.ringAria': 'Ring {name}',
    'roster.ringQuietAria': 'Ring {name} — unavailable in Quiet mode',
    'roster.handRaisedBadge': 'Hand raised',
    'ring.incomingTitle': '{name} rang you',
    'ring.incomingDetail': 'From {area}',
    'ring.locate': 'Locate',
    'ring.locateAria': 'Locate {name}',
    'ring.sentTitle': 'Rang {name}',
    'ring.cooldownTitle': 'Ring on cooldown',
    'ring.cooldownDetail': 'Wait {seconds}s before ringing again.',
    'ring.unavailableTitle': 'Cannot ring visitor',
    'ring.unavailableDetail': 'That visitor is in Quiet mode or unavailable.',
    'ring.offlineDetail': 'That visitor is no longer in the district.',
    'roster.searchPlaceholder': 'Search visitors…',
    'roster.searchAria': 'Search visitors',
    'roster.searchClearAria': 'Clear visitor search',
    'roster.noMatches': 'No visitors match your search.',
    'roster.searchResultsSingular': '1 visitor matches your search.',
    'roster.searchResultsPlural': '{count} visitors match your search.',
    'roster.searchClearedSingular': 'Visitor search cleared. Showing 1 visitor.',
    'roster.searchClearedPlural': 'Visitor search cleared. Showing {count} visitors.',
    'roster.block': 'Block',
    'roster.blockAria': 'Block {name}',
    'roster.blockedBadge': 'Blocked',
    'roster.volumeAria': 'Voice volume for {name}',
    'roster.volumeReset': 'Reset',
    'roster.volumeResetAria': 'Reset voice volume for {name} to 100%',
    'block.toastBlockedTitle': 'Blocked {name}',
    'block.toastBlockedDetail': 'Their voice, chat, emotes, DMs, and teleports are now hidden.',
    'block.toastUnblockedTitle': 'Unblocked {name}',
    'block.toastUnblockedDetail': 'Voice, chat, emotes, DMs, and teleports are restored.',
    'controls.ariaLabel': 'Movement controls',
    'controls.walk': 'walk',
    'controls.turn': 'turn',
    'controls.tilt': 'tilt',
    'controls.arrows': 'Arrows',
    'controls.run': 'run',
    'controls.raiseHand': 'raise hand',
    'controls.interact': 'interact',
    'controls.emote': 'emote',
    'controls.mute': 'mute',
    'controls.ptt': 'hold to talk',
    'controls.map': 'map',
    'controls.view': 'view',
    'controls.photo': 'photo',
    'controls.chat': 'chat',
    'controls.clickGround': 'Click ground',
    'controls.dragToLook': 'Drag to look',
    'controls.clickToLook': 'Click to look',
    'controls.clickOrDragToLook': 'Click or drag to look',
    'controls.mouseLook': 'Mouse look · Esc releases cursor',
    'navPad.ariaLabel': 'Navigation pad',
    'navPad.title': 'NAVIGATION PAD',
    'navPad.closeAria': 'Close navigation pad',
    'navPad.lookGroupAria': 'Look controls',
    'navPad.look': 'Look',
    'navPad.move': 'Move',
    'navPad.lookUpAria': 'Look up',
    'navPad.lookUpTitle': 'Look up (PageUp)',
    'navPad.turnLeftAria': 'Turn left',
    'navPad.turnLeftTitle': 'Turn left (ArrowLeft)',
    'navPad.levelViewAria': 'Level view',
    'navPad.levelViewTitle': 'Level view (Home)',
    'navPad.turnRightAria': 'Turn right',
    'navPad.turnRightTitle': 'Turn right (ArrowRight)',
    'navPad.lookDownAria': 'Look down',
    'navPad.lookDownTitle': 'Look down (PageDown)',
    'navPad.moveForwardAria': 'Move forward',
    'navPad.moveForwardTitle': 'Move forward (W / Up)',
    'navPad.strafeLeftAria': 'Strafe left',
    'navPad.strafeLeftTitle': 'Strafe left (A)',
    'navPad.run': 'Run',
    'navPad.runAria': 'Toggle run speed',
    'navPad.strafeRightAria': 'Strafe right',
    'navPad.strafeRightTitle': 'Strafe right (D)',
    'navPad.moveBackAria': 'Move back',
    'navPad.moveBackTitle': 'Move back (S / Down)',
    'touch.ariaLabel': 'Touch navigation controls',
    'touch.modeTapPad': 'Tap pad',
    'touch.pttHold': 'Hold to talk',
    'touch.pttLive': 'Talking',
    'touch.hintHtml': 'Push farther to run<br />Drag the scene to look',
    'locate.sameLevel': 'same level',
    'locate.above': '+{meters}m above',
    'locate.below': '−{meters}m below',
    'voice.unsupported': 'Microphone needs a supported browser on HTTPS or loopback.',
    'voice.disconnected': 'Microphone disconnected.',
    'voice.denied': 'Microphone permission denied.',
    'voice.noDevice': 'No microphone found.',
    'voice.failed': 'Could not start the microphone.',
    'voice.recoveryRegionAria': 'Microphone recovery',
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
    'voice.retry': 'Retry microphone',
    'voice.dismiss': 'Dismiss',
    'voice.permissionRestored': 'Microphone permission restored. Click Mic to speak.',
    'voice.rangeHint': 'Voice carries {full}–{silent} m',
    'voice.micOnRangeCount': 'Mic on · {count} in range ({full}–{silent} m)',
    'voice.micPending': 'Connecting microphone…',
    'voice.pttStandbyCount':
      'Push-to-talk ready · {count} in range ({full}–{silent} m) · Hold B to speak',
    'voice.pttStandbyTouch': 'Push-to-talk ready · Hold the mic button to speak',
    'voice.pttStandbyTouchCount':
      'Push-to-talk ready · {count} in range ({full}–{silent} m) · Hold the mic button to speak',
    'voice.playbackBlocked': 'Click or press a key to enable voice audio.',
    'voice.speaking': 'Speaking',
    'voice.speakingOutOfRange': 'Speaking (out of range)',
    'voice.micOn': 'Microphone on',
    'voice.mutedLocally': 'Muted locally',
    'roster.inVoiceRangeHeading': 'In voice range ({count})',
    'roster.outOfRangeHeading': 'Out of range ({count})',
    'roster.inRangeFullBadge': 'In range · Full · {distance} m',
    'roster.inRangeFadingBadge': 'In range · Fading · {distance} m',
    'roster.outOfRangeBadge': 'Out of range',
    'roster.inRangeFullAria': 'In voice range, full volume, {distance} metres away',
    'roster.inRangeFadingAria': 'In voice range, fading volume, {distance} metres away',
    'roster.outOfRangeAria': 'Out of voice range',
    'transit.ridingTrolley': 'Tranvía · Riding the Trolley',
    'transit.ridingCableCar': 'Teleférico · Riding the Cable Car',
    'prompt.nextCycle': 'Next {index}/{total}',
    'prompt.statusOf': '{label} ({index} of {total})',
    'prompt.boardTrolley': 'Board {vehicle} · {station}',
    'prompt.rideCableCar': 'Ride {line} · {terminal}',
    'prompt.disembarkAt': 'Disembark at {station}',
    'prompt.teleportToStation': 'Go to {station}',
    'prompt.standUp': 'Stand up',
    'prompt.talkTo': 'Talk to {name} ({role})',
    'prompt.fitnessReps': '{action} ({count} reps)',
    'prompt.candlesLit': '{action} ({count} lit)',
    'prompt.marketSamples': '{action} ({count})',
    'prompt.nextSlide': 'Next presentation slide',
    'prompt.prevSlide': 'Previous presentation slide',
    'toast.stoodUpTitle': 'You stood up',
    'toast.stoodUpDetail': 'Continue exploring the city of lights!',
    'toast.boardTrolleyTitle': 'Boarded · {vehicle}',
    'toast.boardCableCarTitle': 'Boarded Cable Car · {vehicle}',
    'toast.boardDetail': 'Look around 360° with the mouse! Press E to disembark.',
    'toast.boardReducedMotionDetail':
      'Reduced motion is on. Press E to go directly to the next station.',
    'toast.disembarkTitle': 'Disembarked · {station}',
    'toast.disembarkDetail': 'You stepped safely onto the platform.',
    'toast.benchDetail': 'Resting for a moment beneath the glowing night sky.',
    'toast.cafeSitDetail': 'Relaxing with warm Café de Olla and Pan de Muerto.',
    'toast.restSitDetail': 'Unwinding quietly under the warm candlelight.',
    'toast.spotStandDetail': 'You stood up.',
    'toast.meetingTitle': 'Conference Slide Switched',
    'toast.meetingDetail': 'Now showing: {title} (Press E at a table chair to sit!)',
    'toast.meetingSyncedDetail': '{presenter} switched to Slide {current} / {total}: {title}',
    'toast.marketDetail': 'Ding! Basket #{count} of warm Pan de Muerto and marigolds checked out!',
    'toast.fitnessTitle': 'Plaza Fit · {count} reps!',
    'toast.fitnessMilestone': 'Amazing! Celebration fireworks burst across the night sky!',
    'toast.fitnessContinue': 'Energized — fireworks launch every 3 reps!',
    'toast.concertDetail': 'Mariachi guitars soar as fireworks blossom across the night sky!',
    'toast.shrineDetail': 'Lit remembrance candle #{count}. Golden sky lanterns rise overhead.',
    'toast.caveDetail': 'The glowing crystals resonate in shimmering turquoise and violet!',
    'toast.stationDetail': 'Departure bell! Step near the platform and press E to board a trolley.',
    'toast.stationArrivedTitle': 'Arriving at {station}!',
    'toast.stationArrivedDetail': 'Press E to disembark (departing in 6 seconds).',
    'photo.toolbarAria': 'Photo mode controls',
    'photo.shutter': 'Shutter',
    'photo.shutterAria': 'Shutter, take photo snapshot (Space)',
    'photo.timer': '3s timer',
    'photo.timerAria': '3s timer, toggle 3-second photo countdown',
    'photo.zoom': 'Zoom',
    'photo.copy': 'Copy',
    'photo.copyAria': 'Copy photo to clipboard',
    'photo.selfieOrbit': 'Selfie Orbit',
    'photo.selfieOrbitAria': 'Toggle selfie orbit camera',
    'photo.posesAria': 'Photo mode poses',
    'photo.move': 'Move',
    'photo.moveToggleAria': 'Move, toggle touch movement controls',
    'photo.exit': 'Exit',
    'photo.exitAria': 'Exit photo mode (Esc)',
    'photo.savedTitle': 'Photo saved',
    'photo.savedDetail': 'Downloaded {filename}',
    'photo.copiedTitle': 'Photo copied',
    'photo.copiedDetail': 'Copied PNG snapshot to your clipboard.',
    'photo.copyFallbackTitle': 'Clipboard unavailable — photo saved',
    'photo.copyFallbackDetail': 'Downloaded {filename} instead.',
    'photo.countdownCancelledTitle': 'Timer cancelled',
    'photo.countdownCancelledDetail': 'Countdown stopped before taking the photo.',
    'photo.errorTitle': 'Could not take photo',
    'photo.errorContextLost': 'Graphics context is resetting. Try again in a moment.',
    'photo.errorFailed': 'Unable to capture the current frame.',
    'photo.toastEnterTitle': 'Photo mode on',
    'photo.toastEnterDetail': 'Press Space to take a photo or Esc to exit.',
    'photo.toastExitTitle': 'Photo mode off',
    'photo.toastExitDetail': 'Returned to normal HUD.',
    'camera.toastFirstTitle': 'First-person view',
    'camera.toastFirstDetail': 'Press V to switch to third-person view.',
    'camera.toastThirdTitle': 'Third-person view',
    'camera.toastThirdDetail': 'Press 1–4 to emote or V to return to first-person.',
    'camera.toastSelfieOnTitle': 'Selfie orbit on',
    'camera.toastSelfieOnDetail': 'Drag to orbit around your avatar.',
    'camera.toastSelfieOffTitle': 'Selfie orbit off',
    'camera.toastSelfieOffDetail': 'Camera returned behind your avatar.',
    'toast.inviteCopiedTitle': 'Invite link copied',
    'toast.inviteCopiedDetail': 'Share this link so friends arrive right at your location.',
    'toast.inviteCopyFallbackTitle': 'Copy invite URL',
    'arrival.loadingProgressAria': 'City loading progress',
    'arrival.retryLoad': 'Retry',
    'status.decodeError': 'Could not decode the city model. Check your connection and try again.',
    'status.networkError':
      'Could not download the city over the network. Check your connection and try again.',
    'status.loadError': 'Could not load the city right now. Try again in a moment.',
    'status.webglPaused':
      'Graphics paused while WebGL resets. Rendering will resume automatically…',
    'status.webglResumed': 'Graphics resumed.',
    'hud.mutePeer': 'Mute',
    'hud.mutePeerAria': 'Mute {name}',
    'hud.micNumbered': 'Microphone {index}',
    'map.filterAria': 'Filter map markers',
    'map.canvasAria': 'Interactive map of the Land of the Dead',
    'map.zoomGroupAria': 'Map pan and zoom controls',
    'map.dismissDetailAria': 'Dismiss selection',
    'map.journalLandmarks': 'Landmarks',
    'map.journalEvents': 'Walking Events',
    'map.journalLandmarksCount': 'Landmarks ({count})',
    'map.journalEventsCount': 'Events ({count})',
    'map.journalDistrictFilterAria': 'Filter by district',
    'map.journalUndiscovered': 'Undiscovered',
    'map.journalNoMatches': 'No entries match this filter.',
    'map.searchPlaceholder': 'Search landmarks, events, visitors…',
    'map.searchAria': 'Search map and sidebar',
    'map.searchClearAria': 'Clear search',
    'map.searchNoMatches': 'No entries match your search.',
    'map.searchNoMatchesOther': 'No entries here. Matches in {targets}.',
    'map.searchNoMatchesFilteredSingular':
      'No entries match this filter. 1 matching entry is hidden by your journal filters.',
    'map.searchNoMatchesFilteredPlural':
      'No entries match this filter. {count} matching entries are hidden by your journal filters.',
    'map.searchMatchTransitSingular': '1 transit station on the map',
    'map.searchMatchTransitPlural': '{count} transit stations on the map',
    'map.searchResultsSingular': '1 entry matches your search.',
    'map.searchResultsPlural': '{count} entries match your search.',
    'map.searchClearedSingular': 'Search cleared. Showing 1 entry.',
    'map.searchClearedPlural': 'Search cleared. Showing {count} entries.',
    'map.visitorsNoMatches': 'No visitors match your search.',
    'map.visitorsNoMatchesOther': 'No visitors match. Matches in {targets}.',
    'map.here': 'Here',
    'map.category.cafes': 'Cafe',
    'map.category.shops': 'Shop & Market',
    'map.category.transit': 'Transit',
    'map.category.shrines': 'Shrine & Culture',
    'navPad.moveGroupAria': 'Movement controls',
    'connection.reconnectedResumed': 'Reconnected at Marigold Bridge · Restored your place.',
    'connection.reconnected': 'Reconnected at Marigold Bridge.',
    'connection.waiting': 'Connection lost. Reconnecting (attempt {attempt} of {maxAttempts})…',
    'connection.connecting': 'Reconnecting (attempt {attempt} of {maxAttempts})…',
    'connection.offline':
      'Unable to reconnect to the district. Check your connection and try again.',
    'voice.pausedReconnecting': 'Microphone paused while reconnecting.',
    'voice.unavailableReconnecting': 'Microphone unavailable while reconnecting.',
    'transit.nextTrolleyEta': '{station} · Next trolley in {seconds}s',
    'transit.cableCarEta': '{line} · Arrives in {seconds}s',
    'transit.pausedPlatformNotice': '{station} · Motion paused, use instant travel',
    'transit.nextStationFallback': 'the next station',
    'toast.platformWarpTitle': 'Arrived · {station}',
    'toast.platformWarpDetail': 'Traveled directly to the next platform while motion is paused.',
    'prompt.stopRequested': 'Stop requested · {station} (Cancel)',
    'prompt.requestStop': 'Request stop · Next: {station}',
    'toast.stopRequestedTitle': 'Stop requested',
    'toast.stopRequestedDetail':
      'You will disembark automatically at {station}. Press [E] to cancel.',
    'toast.stopCanceledTitle': 'Stop request canceled',
    'toast.stopCanceledDetail': 'Staying aboard. Press [E] to request a stop at the next station.',
    'toast.rideAtPlatformTitle': 'At platform',
    'toast.rideAtPlatformDetail': 'Press [E] to disembark at {station}.',
    'toast.rideStopRequestedDetail': 'You will disembark automatically at {station}.',
    'toast.ridingTransitTitle': 'Riding transit',
    'toast.ridingTransitDetail': 'Press [E] to request a stop at {station}.',
    'toast.reducedMotionTitle': 'Reduced motion',
    'toast.reducedMotionTransitDetail': 'Press [E] to go directly to {station}.',
    'toast.reducedMotionTransitPromptDetail':
      'Use the on-screen prompt to go directly to {station}.',
    'toast.waypointReachedTitle': 'Waypoint reached',
    'toast.locatingTitle': 'Locating {name}',
    'toast.locatingDetail': '{area} · {distance}m away ({elevation})',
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
    'room.hudPopoverAria': 'Room switcher',
    'room.hudTriggerAria': 'Current room: {room}. Switch room',
    'room.switchButton': 'Switch',
    'room.switchingTo': 'Switching to {room}…',
    'room.switchFailed': 'Could not switch rooms. You are still connected here.',
    'room.voicePersistNote': 'Voice and audio settings stay active when switching.',
    'toast.roomSwitchedTitle': 'Joined {room}',
    'toast.roomSwitchedDetail': 'Voice and audio settings stayed active.',
    'toast.overflowJoinedTitle': 'Joined {room}',
    'toast.overflowJoinedDetail':
      'Main District was full, so you arrived in an open overflow room.',
    'help.eyebrow': 'LAND OF THE DEAD · REFERENCE',
    'help.title': 'Controls & Shortcuts',
    'help.closeAria': 'Close controls help',
    'help.tabsAria': 'Control schemes',
    'help.tabKeyboard': 'Keyboard & Mouse',
    'help.tabTouch': 'Touch & Mobile',
    'help.groupMovement': 'Movement & Look',
    'help.groupActions': 'Actions & Emotes',
    'help.groupCamera': 'Camera & Photo',
    'help.groupVoiceChat': 'Voice & Chat',
    'help.groupMapHelp': 'Map & Help',
    'help.groupTouchNav': 'Touch Navigation',
    'help.groupTouchSocial': 'Voice, Chat & Map',
    'help.keyClickDrag': 'Click / Drag',
    'help.keyClickGround': 'Click ground',
    'help.keyDrag': 'Drag',
    'help.kbClickWalk': 'Walk to spot (double-click to run)',
    'help.keyWheel': 'Wheel',
    'help.keyHoldB': 'Hold B',
    'help.kbWalk': 'Walk',
    'help.kbRun': 'Run',
    'help.kbTurn': 'Turn & move',
    'help.kbTilt': 'Tilt & level view',
    'help.kbLook': 'Look around',
    'help.kbInteract': 'Interact',
    'help.kbCycle': 'Cycle nearby actions',
    'help.kbEmotes': 'Wave, Clap, Cheer, Heart',
    'help.kbRaiseHand': 'Raise or lower hand',
    'help.kbCamera': '1st / 3rd person view',
    'help.kbZoom': 'Zoom camera / 1st person',
    'help.kbPhoto': 'Photo mode',
    'help.kbShutter': 'Take photo snapshot',
    'help.kbSelfie': 'Orbit avatar in photo mode',
    'help.kbMic': 'Toggle mic',
    'help.kbPtt': 'Push-to-talk',
    'help.kbChat': 'Open plaza chat',
    'help.kbEsc': 'Close overlay or clear DM',
    'help.kbMap': 'District Map',
    'help.kbHelp': 'Controls & shortcuts',
    'help.touchStick': 'Left Stick',
    'help.touchWalkRun': 'Walk & push farther to run',
    'help.touchTapPad': 'Switch to directional pad',
    'help.touchTapGround': 'Tap ground',
    'help.touchTapWalk': 'Walk to spot (double-tap to run)',
    'help.touchDrag': 'Drag Scene',
    'help.touchPrompt': 'Tap Prompt',
    'help.touchInteract': 'Interact or cycle nearby actions',
    'help.touchEmoteBar': 'Emote Bar',
    'help.touchCamera': '1st / 3rd',
    'help.touchPinch': 'Pinch',
    'help.touchPinchZoom': 'Two-finger zoom / 1st person',
    'help.touchPhoto': 'Photo mode, shutter & Selfie Orbit',
    'help.touchVoiceChat': 'Mic / Chat',
    'help.touchSocialDesc': 'Toggle mic or send plaza & direct messages',
    'help.touchMapDesc': 'Tap mini-map for pins, waypoints & warp',
    'help.footerTip': 'Tip: Open Controls & help anytime from Settings on desktop or mobile.',
  },
  ko: {},
};

const MAP_MESSAGES_EN = {
  ariaLabel: 'District map',
  openAria: 'Open District Map (M)',
  caption: 'DISTRICT MAP',
  modalTitle: 'District Map',
  modalSubtitle: 'NOCTURNAL ATLAS · 145 AREAS',
  closeAria: 'Close district map',
  filterAll: 'All',
  filterTransit: 'Transit',
  filterCafes: 'Cafes',
  filterShrines: 'Shrines & Culture',
  filterShops: 'Shops & Markets',
  filterVisitors: 'Visitors',
  panNorth: 'Pan north',
  panSouth: 'Pan south',
  panWest: 'Pan west',
  panEast: 'Pan east',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  zoomReset: 'Reset',
  setWaypoint: 'Set Waypoint',
  clearWaypoint: 'Clear Waypoint',
  legendAria: 'Map legend',
  legendWalkways: 'Walkways',
  legendSkyways: 'Skyways',
  legendTrolley: 'Trolley',
  legendCableCar: 'Cable Car',
  legendLandmarkUndiscovered: 'Undiscovered Landmark',
  legendLandmarkDiscovered: 'Discovered Landmark',
  legendVisitors: 'Visitors',
  legendHint: 'Drag, arrows, or buttons to pan · Click pin to inspect',
  sidebarAria: 'Exploration journal and visitors',
  sidebarTabsAria: 'District map sidebar',
  tabJournal: 'Journal',
  tabVisitors: 'Visitors ({count})',
  journalTypeAria: 'Journal entry type',
  allDistricts: 'All districts ({count})',
  undiscovered: 'Undiscovered',
  discovered: 'Discovered',
  cableCarTerminal: 'Cable Car Terminal',
  trolleyStation: 'Trolley Station',
  visitorStatusActive: 'Active · Visitor',
  visitorStatusBusy: 'Busy · Visitor',
  visitorStatusAway: 'Away · Visitor',
  visitorStatusAfk: 'AFK · Visitor',
  nearestTransit: 'Nearest transit: {station} ({distance}m)',
  journalAllDiscovered: 'Every item in this filter has been discovered!',
  elevation: 'Elev. {value}m',
};

for (const [k, en] of Object.entries(MAP_MESSAGES_EN)) {
  MESSAGES.en[`map.${k}`] = en;
}

const listeners = new Set();
let localeMessagesResetGen = 0;
const loadedMessageLocales = new Set(['en']);
const localeMessagesPromises = new Map();

function notifyListeners() {
  for (const fn of listeners) fn(currentLocale);
}

export function registerLocaleMessages(locale, table) {
  if (locale !== 'ko') return;
  if (!table) {
    localeMessagesResetGen += 1;
    MESSAGES.ko = {};
    loadedMessageLocales.delete('ko');
    localeMessagesPromises.delete('ko');
    return;
  }
  MESSAGES.ko = { ...table };
  loadedMessageLocales.add('ko');
}

export function hasLocaleMessages(locale = currentLocale) {
  if (locale === 'en') return true;
  return loadedMessageLocales.has(locale);
}

export function loadLocaleMessages(locale = currentLocale, loader = () => import('./i18n-ko.js')) {
  if (locale !== 'ko') return Promise.resolve(MESSAGES.en);
  if (loadedMessageLocales.has('ko')) return Promise.resolve(MESSAGES.ko);
  if (localeMessagesPromises.has('ko')) return localeMessagesPromises.get('ko');
  const gen = localeMessagesResetGen;
  let pending;
  try {
    pending = Promise.resolve(loader());
  } catch (error) {
    return Promise.reject(error);
  }
  const promise = pending
    .then((mod) => {
      if (gen === localeMessagesResetGen) {
        const table = mod?.MESSAGES_KO ?? mod?.default ?? mod;
        registerLocaleMessages('ko', table);
        localeMessagesPromises.delete('ko');
        if (currentLocale === 'ko') {
          notifyListeners();
        }
      }
      return MESSAGES.ko;
    })
    .catch((error) => {
      if (gen === localeMessagesResetGen) {
        localeMessagesPromises.delete('ko');
      }
      throw error;
    });
  localeMessagesPromises.set('ko', promise);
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
    if (!hasLocaleMessages('ko')) {
      void loadLocaleMessages('ko').catch(() => {});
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
  } else if (next === 'en' && !hasLocaleData('en')) {
    void loadLocaleData('en')
      .then(() => {
        if (currentLocale === 'en') notifyListeners();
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

export function localizeRegion(area, locale = currentLocale) {
  if (!area) return { location: '', caption: '' };
  const entry = localeData?.REGION_LABELS?.[area];
  if (entry) {
    const pair = entry[locale] ?? entry.en;
    return { location: pair[0], caption: pair[1] };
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
