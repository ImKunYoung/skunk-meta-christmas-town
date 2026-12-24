export const STORAGE_KEY = 'coco-locale';

let localeData = null;
let localeDataPromise = null;
let districtKoData = null;
let districtKoPromise = null;
let districtKoUrl = null;

export function registerLocaleData(data) {
  localeData = data ?? null;
  if (!localeData) {
    localeDataPromise = null;
  }
}

export function hasLocaleData() {
  return localeData !== null;
}

export function loadLocaleData(loader = () => import('./locale-data.js')) {
  if (localeData) return Promise.resolve(localeData);
  if (!localeDataPromise) {
    let pending;
    try {
      pending = Promise.resolve(loader());
    } catch (error) {
      return Promise.reject(error);
    }
    localeDataPromise = pending
      .then((mod) => {
        registerLocaleData(mod);
        return mod;
      })
      .catch((error) => {
        localeDataPromise = null;
        throw error;
      });
  }
  return localeDataPromise;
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
    'help.touchDrag': 'Drag Scene',
    'help.touchPrompt': 'Tap Prompt',
    'help.touchInteract': 'Interact or cycle nearby actions',
    'help.touchEmoteBar': 'Emote Bar',
    'help.touchCamera': '1st / 3rd',
    'help.touchPhoto': 'Photo mode, shutter & Selfie Orbit',
    'help.touchVoiceChat': 'Mic / Chat',
    'help.touchSocialDesc': 'Toggle mic or send plaza & direct messages',
    'help.touchMapDesc': 'Tap mini-map for pins, waypoints & warp',
    'help.footerTip': 'Tip: Open Controls & help anytime from Settings on desktop or mobile.',
  },
  ko: {
    'doc.title': '코코 · 죽은 자들의 땅',
    'world.ariaLabel': '3차원 죽은 자들의 땅',
    'arrival.titleHtml': '죽은 자들의<br /><em>땅</em>',
    'arrival.tagline': '마리골드 꽃잎을 따라오세요.',
    'arrival.copy':
      '황금빛 다리를 건너 불빛의 도시로 들어오세요. 건너편에 당신을 위한 자리가 기다리고 있습니다.',
    'arrival.inviteBadge': '초대 목적지',
    'arrival.inviteHostDest': '초대한 친구 곁',
    'arrival.inviteSpotCopy':
      '{place}에서 만나도록 초대받았습니다. 이름을 입력하고 바로 합류하세요.',
    'arrival.inviteHostCopy':
      '친구가 불빛의 도시에 초대했습니다. 이름을 입력하고 바로 곁으로 합류하세요.',
    'arrival.nameLabel': '방문자 이름',
    'arrival.namePlaceholder': '예: Marisol',
    'arrival.nameRequired': '방문자 이름을 입력하세요.',
    'arrival.joinButton': '다리 건너기',
    'arrival.inviteJoinSpot': '{place}로 합류',
    'arrival.inviteJoinHost': '친구 곁으로 합류',
    'arrival.footerWorld': 'COCO <b>·</b> 팬메이드 월드',
    'arrival.reconnectNote': '연결이 끊겨도 자동 재연결로 현재 위치가 유지됩니다.',
    'arrival.audioCheck': '오디오 확인',
    'arrival.joinMuted': '음소거 입장',
    'arrival.joinMutedBadge': '음소거 입장',
    'arrival.micOnBadge': '마이크 켜짐',
    'arrival.testMic': '마이크 테스트',
    'arrival.stopTest': '테스트 중지',
    'locale.toggleAria': 'EN / KO, 언어 전환 (영어 / 한국어)',
    'status.loading': '도시에 불을 밝히는 중…',
    'status.downloading': '도시 데이터를 불러오는 중…',
    'status.optimizing': '도시 배치를 최적화하는 중…',
    'status.compiling': '셰이더를 컴파일하는 중…',
    'status.ready': '마리골드 다리가 열렸습니다 · 최대 24명 입장 가능',
    'status.openingGate': '입국 관문을 여는 중…',
    'status.connectionLost': '연결이 끊겼습니다. 다시 다리를 건너 입장해 주세요.',
    'status.unreachable': '도시에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.',
    'status.left': '도시를 떠났습니다. 언제든 다시 다리를 건너오세요.',
    'status.webglError':
      '도시를 렌더링할 수 없습니다. WebGL 2 지원 브라우저에서 새로고침해 주세요.',
    'hud.brandTitle': '죽은 자들의 땅',
    'hud.exploringDistrict': '도시 탐험 중',
    'hud.rosterAria': '도시의 방문자 목록',
    'hud.visitorSingular': '명 접속',
    'hud.visitorPlural': '명 접속',
    'hud.youSuffix': ' (나)',
    'presence.yourStatus': '내 상태',
    'presence.active': '활동 중',
    'presence.busy': '바쁨',
    'presence.away': '자리 비움',
    'presence.afk': '부재중',
    'presence.setActiveAria': '활동 중, 상태 설정',
    'presence.setBusyAria': '바쁨, 상태 설정',
    'presence.setAwayAria': '자리 비움, 상태 설정',
    'presence.badgeAria': '상태: {status}',
    'presence.announced': '상태가 {status}(으)로 변경되었습니다',
    'hud.motionPause': '모션 일시정지',
    'hud.navPad': '이동 패드',
    'hud.controlsHelp': '조작 및 단축키',
    'hud.music': '음악',
    'hud.voice': '음성',
    'hud.mic': '마이크',
    'hud.quietMode': '조용한 모드',
    'hud.quietBadge': '조용함',
    'hud.quietRosterHint': '조용한 모드에서는 수신 음성, 귓속말, 이동 요청이 일시 중지됩니다.',
    'quiet.toastOnTitle': '조용한 모드 켜짐',
    'quiet.toastOnDetail': '수신 귓속말, 음성, 이동 요청이 일시 중지됩니다.',
    'quiet.toastOffTitle': '조용한 모드 꺼짐',
    'quiet.toastOffDetail': '수신 귓속말, 음성, 이동 요청을 다시 받을 수 있습니다.',
    'quiet.unavailableTitle': '조용한 모드에서는 이용할 수 없습니다',
    'hud.shortcuts': '키',
    'hud.quickAudioAria': '빠른 오디오 제어',
    'hud.settings': '설정',
    'hud.settingsAria': '설정',
    'hud.settingsGroupAria': '설정 메뉴',
    'hud.settingsTabsAria': '설정 섹션',
    'hud.settingsTabGeneral': '일반',
    'hud.settingsTabAudio': '오디오',
    'hud.settingsTabDisplay': '화면',
    'hud.language': '언어',
    'hud.languageToggleAria': '언어 EN / KO, 영어와 한국어 전환',
    'hud.invite': '초대',
    'hud.inviteAria': '초대 링크 복사',
    'hud.copyInvite': '초대 복사',
    'hud.copyInviteAria': '초대 복사 (링크)',
    'solo.bannerRegionAria': '혼자 입장 안내',
    'solo.welcomeTitle': '이곳의 첫 방문자입니다',
    'solo.welcomeSubtitle': '친구를 초대해 바로 곁에서 만나거나 도시의 명소를 둘러보세요.',
    'solo.rosterCopy': '아직 다른 방문자가 없습니다. 링크를 공유해 이곳에서 만나세요.',
    'solo.copyInvite': '초대 링크 복사',
    'solo.exploreMap': '구역 지도 둘러보기',
    'solo.dismiss': '닫기',
    'hud.audioMixer': '오디오 믹서',
    'hud.camera': '카메라',
    'hud.cameraGroupAria': '카메라 조작',
    'hud.lookSensitivity': '시점 민감도',
    'hud.invertY': 'Y축 반전',
    'hud.cameraThirdPerson': '3인칭 시점',
    'hud.cameraThirdPersonTitle': '3인칭 시점 (C)',
    'hud.photoMode': '사진',
    'hud.photoModeAria': '사진 모드 열기 (P)',
    'hud.micMode': '마이크 모드',
    'hud.micModeToggle': '토글 (V)',
    'hud.micModePtt': '누르고 말하기 (B 누르기)',
    'hud.micModePttTouch': '누르고 말하기 (버튼 누르기)',
    'hud.micDevice': '마이크 장치',
    'hud.defaultMic': '기본 마이크',
    'hud.micTest': '마이크 테스트',
    'hud.micTestPending': '연결 중…',
    'hud.micTestActive': '로컬 확인 중 — 주변 방문자에게 전송되지 않습니다.',
    'hud.micTestTimedOut': '10초가 지나 마이크 테스트가 종료되었습니다.',
    'hud.micLevelAria': '마이크 입력 레벨',
    'hud.voiceProcessing': '음성 처리',
    'hud.echoCancellation': '에코 제거',
    'hud.noiseSuppression': '소음 억제',
    'hud.autoGainControl': '자동 게인 조절',
    'hud.voiceProcessingHint': '노트북 스피커 사용 시 켜 두는 것을 권장합니다.',
    'hud.speakerDevice': '스피커 출력',
    'hud.defaultSpeaker': '기본 스피커',
    'hud.speakerNumbered': '스피커 {index}',
    'hud.speakerTest': '스피커 테스트',
    'hud.speakerTestPlaying': '재생 중…',
    'hud.speakerUnsupported':
      '이 브라우저에서는 스피커 선택이 지원되지 않아 시스템 기본 출력을 사용합니다.',
    'hud.speakerFallback': '선택한 스피커를 사용할 수 없어 기본 출력으로 전환했습니다.',
    'hud.musicVolume': '배경 음악',
    'hud.sfxVolume': '효과음',
    'hud.voiceVolume': '음성 채팅',
    'hud.graphics': '그래픽',
    'hud.graphicsQuality': '품질',
    'hud.graphicsLow': '낮음',
    'hud.graphicsMedium': '중간',
    'hud.graphicsHigh': '높음',
    'hud.graphicsBloom': '블룸 효과',
    'hud.leave': '나가기',
    'connection.regionAria': '연결 상태',
    'connection.retryNow': '지금 다시 연결',
    'connection.returnArrival': '입장 화면으로',
    'emote.barAria': '아바타 감정표현',
    'emote.waveAria': '손 흔들기 1',
    'emote.clapAria': '박수 2',
    'emote.cheerAria': '환호 3',
    'emote.heartAria': '하트 4',
    'emote.raiseHand': '손 들기',
    'emote.lowerHand': '손 내리기',
    'emote.raiseHandAria': '손 들기 5',
    'emote.lowerHandAria': '손 내리기 5',
    'emote.handRaisedBadge': '✋ 손 드는 중',
    'emote.handRaisedTag': '손 드는 중',
    'emote.handRaisedAnnounce': '손을 들었습니다',
    'emote.handLoweredAnnounce': '손을 내렸습니다',
    'hud.locate': '찾기',
    'hud.locateAria': '{name} 위치 찾기',
    'follow.action': '따라가기',
    'follow.active': '따라가는 중',
    'follow.actionAria': '따라가기, {name}',
    'follow.actionQuietAria': '따라가기, {name} — 조용한 모드에서는 이용할 수 없습니다',
    'follow.activeAria': '따라가는 중, {name} 따라가기 중지',
    'wayfinding.regionAria': '활성 목적지 안내',
    'wayfinding.clear': '해제',
    'wayfinding.arrivedAnnounce': '{title}에 도착했습니다.',
    'teleport.jumpTo': '이동',
    'teleport.jumpToAria': '이동, {name}',
    'teleport.jumpToQuietAria': '이동, {name} — 조용한 모드에서는 이용할 수 없습니다',
    'teleport.warpHere': '여기로 이동',
    'teleport.warpToAria': '여기로 이동, {name}',
    'teleport.arrivedSpotTitle': '{name} 도착',
    'teleport.arrivedSpotDetail': '명소 근처로 바로 이동했습니다.',
    'teleport.arrivedPlayerTitle': '{name} 근처로 이동',
    'teleport.arrivedPlayerDetail': '이제 근거리 음성 대화가 가능합니다.',
    'teleport.rejectedTitle': '이동할 수 없음',
    'teleport.cooldownDetail': '{seconds}초 후에 다시 이동할 수 있습니다.',
    'teleport.playerUnavailableDetail': '해당 방문자가 도시를 떠났습니다.',
    'teleport.targetUnavailableDetail': '해당 방문자는 현재 이용할 수 없습니다.',
    'teleport.targetInTransitDetail': '상대가 이동 수단에 탑승 중이며 가까운 승강장이 없습니다.',
    'teleport.unavailableDetail': '착지할 수 있는 안전한 공간을 찾지 못했습니다.',
    'emote.waveBadge': '👋 손 흔들기',
    'emote.clapBadge': '👏 박수',
    'emote.cheerBadge': '🎉 환호',
    'emote.heartBadge': '❤️ 하트',
    'chat.title': '광장 채팅',
    'chat.unreadSingular': '읽지 않은 메시지 1개',
    'chat.unreadPlural': '읽지 않은 메시지 {count}개',
    'chat.hide': '채팅 숨기기',
    'chat.show': '채팅 열기',
    'chat.empty': '건너편의 이웃들에게 인사를 건네 보세요.',
    'chat.logAria': '채팅 메시지',
    'chat.inputAria': '메시지',
    'chat.inputPlaceholder': '메시지를 입력하세요…',
    'chat.sendAria': '메시지 보내기',
    'chat.rateLimited': '잠시 후에 다시 메시지를 보내 주세요.',
    'chat.dmTarget': '{name}에게 귓속말',
    'chat.dmInputPlaceholder': '{name}에게 메시지 입력…',
    'chat.targetClearAria': '전체 채팅으로 돌아가기',
    'chat.returnedToPublic': '전체 채팅으로 돌아왔습니다',
    'chat.dmBadgeTo': '귓속말 → {name}',
    'chat.dmBadgeFrom': '귓속말',
    'chat.reply': '답장',
    'chat.replyAria': '{name}에게 답장',
    'chat.alertAria': '채팅 알림',
    'chat.alertOnTitle': '채팅 알림 켜짐',
    'chat.alertOffTitle': '채팅 알림 꺼짐',
    'chat.alertMuteAria': '채팅 알림 끄기',
    'chat.alertUnmuteAria': '채팅 알림 켜기',
    'chat.alertEnabledAnnounce': '채팅 알림음이 켜졌습니다',
    'chat.alertDisabledAnnounce': '채팅 알림음이 꺼졌습니다',
    'chat.dmReceivedAnnounce': '{name}님의 귓속말',
    'chat.mentionAnnounce': '{name}님이 광장 채팅에서 회원님을 언급했습니다',
    'chat.mentionSuggestionsAria': '방문자 언급 추천',
    'chat.recipientLeft': '{name}님이 도시를 떠났습니다. 광장 채팅으로 전환합니다.',
    'chat.recipientOffline': '해당 방문자는 더 이상 도시에 없습니다.',
    'chat.recipientUnavailable': '해당 방문자에게 지금은 귓속말을 보낼 수 없습니다.',
    'chat.recipientBlocked': '{name}님을 차단했습니다. 광장 채팅으로 전환합니다.',
    'chat.scopeAria': '채팅 대상',
    'chat.scopeRoom': '전체',
    'chat.scopeNearby': '주변 ({count})',
    'chat.scopeNearbyAria': '{metres}m 이내 주변 방문자 ({count}명)',
    'chat.scopeRoomAnnounce': '전체 채팅으로 전환했습니다',
    'chat.scopeNearbyAnnounce': '주변 채팅으로 전환했습니다 ({metres}m 이내 {count}명)',
    'chat.nearbyBadge': '주변',
    'chat.nearbyInputPlaceholder': '주변 방문자에게 메시지 입력…',
    'chat.nearbyInputAria': '주변 메시지 ({metres}m 이내)',
    'chat.nearbyEmptyStatus': '{metres}m 이내에 다른 방문자가 없습니다.',
    'chat.returnedToNearby': '주변 채팅으로 돌아왔습니다 ({metres}m 이내)',
    'chat.jumpLatestSingular': '새 메시지 1개 ↓',
    'chat.jumpLatestPlural': '새 메시지 {count}개 ↓',
    'chat.emojiToggleAria': '이모지 넣기',
    'chat.emojiPickerAria': '이모지 선택',
    'chat.typingSingle': '{name}님이 입력 중…',
    'chat.typingSingleDm': '{name}님이 귓속말 입력 중…',
    'chat.typingTwo': '{first}님과 {second}님이 입력 중…',
    'chat.typingMany': '{first}님 외 {count}명이 입력 중…',
    'roster.message': '메시지',
    'roster.messageAria': '메시지, {name}에게 귓속말 보내기',
    'roster.messageQuietAria': '메시지, {name} — 조용한 모드에서는 이용할 수 없습니다',
    'roster.ring': '호출',
    'roster.ringAria': '호출, {name}에게 알림 보내기',
    'roster.ringQuietAria': '호출, {name} — 조용한 모드에서는 이용할 수 없습니다',
    'roster.handRaisedBadge': '손 드는 중',
    'ring.incomingTitle': '{name}님이 호출했습니다',
    'ring.incomingDetail': '{area}에서 호출',
    'ring.locate': '찾기',
    'ring.locateAria': '{name} 위치 찾기',
    'ring.sentTitle': '{name}님을 호출했습니다',
    'ring.cooldownTitle': '호출 대기 중',
    'ring.cooldownDetail': '{seconds}초 후에 다시 호출할 수 있습니다.',
    'ring.unavailableTitle': '호출할 수 없음',
    'ring.unavailableDetail': '해당 방문자는 조용한 모드이거나 이용할 수 없습니다.',
    'ring.offlineDetail': '해당 방문자가 도시를 떠났습니다.',
    'roster.searchPlaceholder': '방문자 검색…',
    'roster.searchAria': '방문자 검색',
    'roster.searchClearAria': '방문자 검색 지우기',
    'roster.noMatches': '검색과 일치하는 방문자가 없습니다.',
    'roster.searchResultsSingular': '검색과 일치하는 방문자 1명.',
    'roster.searchResultsPlural': '검색과 일치하는 방문자 {count}명.',
    'roster.searchClearedSingular': '방문자 검색을 지웠습니다. 방문자 1명 표시 중.',
    'roster.searchClearedPlural': '방문자 검색을 지웠습니다. 방문자 {count}명 표시 중.',
    'roster.block': '차단',
    'roster.blockAria': '{name} 차단',
    'roster.blockedBadge': '차단됨',
    'roster.volumeAria': '{name} 음성 볼륨',
    'roster.volumeReset': '초기화',
    'roster.volumeResetAria': '{name} 음성 볼륨을 100%로 초기화',
    'block.toastBlockedTitle': '{name} 차단됨',
    'block.toastBlockedDetail': '상대의 음성, 채팅, 감정표현, 귓속말, 이동이 차단되었습니다.',
    'block.toastUnblockedTitle': '{name} 차단 해제됨',
    'block.toastUnblockedDetail': '음성, 채팅, 감정표현, 귓속말, 이동이 다시 복원되었습니다.',
    'controls.ariaLabel': '이동 조작 안내',
    'controls.walk': '걷기',
    'controls.turn': '회전',
    'controls.tilt': '상하 시점',
    'controls.arrows': '방향키',
    'controls.run': '달리기',
    'controls.raiseHand': '손 들기',
    'controls.interact': '상호작용',
    'controls.emote': '감정표현',
    'controls.mute': '음소거',
    'controls.ptt': '누르고 말하기',
    'controls.map': '지도',
    'controls.view': '시점',
    'controls.photo': '사진',
    'controls.chat': '채팅',
    'controls.clickGround': '바닥 클릭',
    'controls.dragToLook': '드래그로 둘러보기',
    'controls.clickToLook': '클릭하여 시점 회전',
    'controls.clickOrDragToLook': '클릭 또는 드래그로 둘러보기',
    'controls.mouseLook': '마우스 시점 · Esc로 커서 해제',
    'navPad.ariaLabel': '이동 패드',
    'navPad.title': '이동 패드',
    'navPad.closeAria': '이동 패드 닫기',
    'navPad.lookGroupAria': '시점 조작',
    'navPad.look': '시점',
    'navPad.move': '이동',
    'navPad.lookUpAria': '위 보기',
    'navPad.lookUpTitle': '위 보기 (PageUp)',
    'navPad.turnLeftAria': '왼쪽 회전',
    'navPad.turnLeftTitle': '왼쪽 회전 (ArrowLeft)',
    'navPad.levelViewAria': '시점 수평 맞추기',
    'navPad.levelViewTitle': '시점 수평 맞추기 (Home)',
    'navPad.turnRightAria': '오른쪽 회전',
    'navPad.turnRightTitle': '오른쪽 회전 (ArrowRight)',
    'navPad.lookDownAria': '아래 보기',
    'navPad.lookDownTitle': '아래 보기 (PageDown)',
    'navPad.moveForwardAria': '앞으로 이동',
    'navPad.moveForwardTitle': '앞으로 이동 (W / Up)',
    'navPad.strafeLeftAria': '왼쪽 이동',
    'navPad.strafeLeftTitle': '왼쪽 이동 (A)',
    'navPad.run': '달리기',
    'navPad.runAria': '달리기 속도 전환',
    'navPad.strafeRightAria': '오른쪽 이동',
    'navPad.strafeRightTitle': '오른쪽 이동 (D)',
    'navPad.moveBackAria': '뒤로 이동',
    'navPad.moveBackTitle': '뒤로 이동 (S / Down)',
    'touch.ariaLabel': '터치 이동 조작',
    'touch.modeTapPad': '탭 패드',
    'touch.pttHold': '누르고 말하기',
    'touch.pttLive': '말하는 중',
    'touch.hintHtml': '멀리 밀어 달리기<br />화면을 드래그해 둘러보기',
    'locate.sameLevel': '같은 높이',
    'locate.above': '+{meters}m 위',
    'locate.below': '−{meters}m 아래',
    'voice.unsupported': '마이크는 HTTPS 또는 로컬 환경의 지원 브라우저에서 사용할 수 있습니다.',
    'voice.disconnected': '마이크 연결이 끊겼습니다.',
    'voice.denied': '마이크 권한이 거부되었습니다.',
    'voice.noDevice': '마이크를 찾을 수 없습니다.',
    'voice.failed': '마이크를 시작할 수 없습니다.',
    'voice.recoveryRegionAria': '마이크 복구 안내',
    'voice.deniedGuide':
      '브라우저 주소창의 자물쇠 또는 사이트 설정 아이콘을 눌러 마이크 권한을 허용으로 바꾼 뒤 다시 시도하세요.',
    'voice.noDeviceGuide':
      '마이크를 연결하거나 시스템 오디오 입력 설정을 확인한 뒤 다시 시도하세요.',
    'voice.failedGuide':
      '다른 앱이 마이크를 사용 중인지와 입력 장치가 준비되었는지 확인한 뒤 다시 시도하세요.',
    'voice.disconnectedGuide':
      '마이크를 다시 연결하거나 설정에서 다른 입력 장치를 선택한 뒤 다시 시도하세요.',
    'voice.unsupportedGuide':
      '마이크를 지원하는 최신 브라우저에서 HTTPS 또는 로컬 환경으로 이 페이지를 열어 주세요.',
    'voice.retry': '마이크 다시 시도',
    'voice.dismiss': '닫기',
    'voice.permissionRestored': '마이크 권한이 복원되었습니다. 말하려면 마이크 버튼을 누르세요.',
    'voice.rangeHint': '음성 전달 범위 {full}–{silent} m',
    'voice.micOnRangeCount': '마이크 켜짐 · {count}명 범위 내 ({full}–{silent} m)',
    'voice.micPending': '마이크 연결 중…',
    'voice.pttStandbyCount':
      '누르고 말하기 대기 중 · {count}명 범위 내 ({full}–{silent} m) · B 키를 눌러 말하기',
    'voice.pttStandbyTouch': '누르고 말하기 대기 중 · 마이크 버튼을 눌러 말하기',
    'voice.pttStandbyTouchCount':
      '누르고 말하기 대기 중 · {count}명 범위 내 ({full}–{silent} m) · 마이크 버튼을 눌러 말하기',
    'voice.playbackBlocked': '음성 오디오를 활성화하려면 클릭하거나 키를 누르세요.',
    'voice.speaking': '말하는 중',
    'voice.speakingOutOfRange': '말하는 중 (범위 밖)',
    'voice.micOn': '마이크 켜짐',
    'voice.mutedLocally': '로컬 음소거됨',
    'roster.inVoiceRangeHeading': '음성 범위 내 ({count})',
    'roster.outOfRangeHeading': '범위 밖 ({count})',
    'roster.inRangeFullBadge': '범위 내 · 최대 · {distance} m',
    'roster.inRangeFadingBadge': '범위 내 · 감소 · {distance} m',
    'roster.outOfRangeBadge': '범위 밖',
    'roster.inRangeFullAria': '음성 범위 내, 최대 음량, {distance}미터 거리',
    'roster.inRangeFadingAria': '음성 범위 내, 음량 감소 구간, {distance}미터 거리',
    'roster.outOfRangeAria': '음성 범위 밖',
    'transit.ridingTrolley': '코코 트램 탑승 중',
    'transit.ridingCableCar': '스카이 케이블카 탑승 중',
    'prompt.nextCycle': '다음 {index}/{total}',
    'prompt.statusOf': '{label} ({total}개 중 {index}번째)',
    'prompt.boardTrolley': '{vehicle} 탑승 · {station}',
    'prompt.rideCableCar': '{line} 탑승 · {terminal}',
    'prompt.disembarkAt': '{station}에서 하차',
    'prompt.teleportToStation': '{station}로 바로 이동',
    'prompt.standUp': '일어나기',
    'prompt.talkTo': '{name} ({role})와 대화하기',
    'prompt.fitnessReps': '{action} ({count}회)',
    'prompt.candlesLit': '{action} ({count}개 점등)',
    'prompt.marketSamples': '{action} ({count}회)',
    'toast.stoodUpTitle': '자리에서 일어났습니다',
    'toast.stoodUpDetail': '불빛의 도시 탐험을 계속해 보세요!',
    'toast.boardTrolleyTitle': '탑승 완료 · {vehicle}',
    'toast.boardCableCarTitle': '케이블카 탑승 · {vehicle}',
    'toast.boardDetail': '마우스로 360° 야경을 둘러보세요! 내리려면 E 키를 누르세요.',
    'toast.boardReducedMotionDetail':
      '모션 감소가 켜져 있습니다. E 키를 눌러 다음 역으로 바로 이동하세요.',
    'toast.disembarkTitle': '하차 완료 · {station}',
    'toast.disembarkDetail': '안전하게 승강장에 내렸습니다.',
    'toast.benchDetail': '잠시 앉아 반짝이는 야경과 밤하늘을 감상하며 쉬고 있습니다.',
    'toast.cafeSitDetail': '따뜻한 Café de Olla와 Pan de Muerto를 즐기며 쉬고 있습니다.',
    'toast.restSitDetail': '촛불 야경을 보며 여유롭게 휴식 중입니다.',
    'toast.spotStandDetail': '자리에서 일어났습니다.',
    'toast.meetingTitle': '회의실 프레젠테이션 전환',
    'toast.meetingDetail': '현재 슬라이드: {title} (테이블 의자에서 E 키로 착석 가능!)',
    'toast.meetingSyncedDetail':
      '{presenter}님이 슬라이드 {current} / {total}로 전환했습니다: {title}',
    'toast.marketDetail': '띠링! 갓 구운 Pan de Muerto와 마리골드 장바구니 #{count} 결제 완료!',
    'toast.fitnessTitle': 'Plaza Fit · {count}회 완료!',
    'toast.fitnessMilestone': '대단해요! 밤하늘에 축하 불꽃놀이가 터집니다!',
    'toast.fitnessContinue': '활력 충전 중 — 3회마다 축하 불꽃놀이!',
    'toast.concertDetail': '화려한 마리아치 기타 선율과 함께 밤하늘에 불꽃이 피어납니다!',
    'toast.shrineDetail': '추억의 촛불 #{count}을 밝혔습니다. 황금 풍등이 밤하늘로 떠오릅니다.',
    'toast.caveDetail': '발광 수정들이 청록빛과 보랏빛으로 신비롭게 공명합니다!',
    'toast.stationDetail': '출발 종소리! 플랫폼 가까이 다가가 E 키로 트램에 탑승해 보세요.',
    'toast.stationArrivedTitle': '{station} 도착!',
    'toast.stationArrivedDetail': '내리시려면 E 키를 누르세요 (6초 후 출발합니다).',
    'photo.toolbarAria': '사진 모드 컨트롤',
    'photo.shutter': '촬영',
    'photo.shutterAria': '촬영, 스냅샷 (Space)',
    'photo.timer': '3초 타이머',
    'photo.timerAria': '3초 타이머, 3초 카운트다운 촬영 전환',
    'photo.zoom': '줌',
    'photo.copy': '복사',
    'photo.copyAria': '복사, 사진을 클립보드에 복사',
    'photo.selfieOrbit': '셀피 회전',
    'photo.selfieOrbitAria': '셀피 회전 카메라 전환',
    'photo.exit': '나가기',
    'photo.exitAria': '나가기, 사진 모드 종료 (Esc)',
    'photo.savedTitle': '사진 저장됨',
    'photo.savedDetail': '{filename} 다운로드 완료',
    'photo.copiedTitle': '사진 복사됨',
    'photo.copiedDetail': 'PNG 스냅샷을 클립보드에 복사했습니다.',
    'photo.copyFallbackTitle': '클립보드 사용 불가 — 사진 저장됨',
    'photo.copyFallbackDetail': '대신 {filename} 파일을 다운로드했습니다.',
    'photo.countdownCancelledTitle': '타이머 취소됨',
    'photo.countdownCancelledDetail': '촬영 전에 카운트다운을 취소했습니다.',
    'photo.errorTitle': '사진을 촬영할 수 없습니다',
    'photo.errorContextLost': '그래픽 컨텍스트를 복구 중입니다. 잠시 후 다시 시도해 주세요.',
    'photo.errorFailed': '현재 화면을 캡처하지 못했습니다.',
    'photo.toastEnterTitle': '사진 모드 켜짐',
    'photo.toastEnterDetail': 'Space 키로 촬영하거나 Esc 키로 나갈 수 있습니다.',
    'photo.toastExitTitle': '사진 모드 꺼짐',
    'photo.toastExitDetail': '기본 HUD로 돌아왔습니다.',
    'camera.toastFirstTitle': '1인칭 시점',
    'camera.toastFirstDetail': 'V 키로 3인칭 시점으로 전환할 수 있습니다.',
    'camera.toastThirdTitle': '3인칭 시점',
    'camera.toastThirdDetail': '1–4 키로 감정 표현을 하거나 V 키로 1인칭으로 돌아갈 수 있습니다.',
    'camera.toastSelfieOnTitle': '셀피 회전 켜짐',
    'camera.toastSelfieOnDetail': '드래그하여 아바타 주위를 회전해 보세요.',
    'camera.toastSelfieOffTitle': '셀피 회전 꺼짐',
    'camera.toastSelfieOffDetail': '카메라가 아바타 뒤로 돌아왔습니다.',
    'toast.inviteCopiedTitle': '초대 링크가 복사되었습니다',
    'toast.inviteCopiedDetail': '이 링크를 공유하면 친구가 현재 위치로 바로 합류합니다.',
    'toast.inviteCopyFallbackTitle': '초대 URL 복사',
    'arrival.loadingProgressAria': '도시 로딩 진행률',
    'arrival.retryLoad': '다시 시도',
    'status.decodeError': '도시 모델을 해독할 수 없습니다. 연결을 확인하고 다시 시도해 주세요.',
    'status.networkError':
      '네트워크에서 도시를 다운로드할 수 없습니다. 연결을 확인하고 다시 시도해 주세요.',
    'status.loadError': '지금 도시를 불러올 수 없습니다. 잠시 후 다시 시도해 주세요.',
    'status.webglPaused':
      'WebGL 재설정 중 그래픽이 일시 정지되었습니다. 렌더링이 자동으로 재개됩니다…',
    'status.webglResumed': '그래픽이 재개되었습니다.',
    'hud.mutePeer': '음소거',
    'hud.mutePeerAria': '{name} 음소거',
    'hud.micNumbered': '마이크 {index}',
    'map.filterAria': '지도 마커 필터',
    'map.canvasAria': '죽은 자들의 땅 인터랙티브 지도',
    'map.zoomGroupAria': '지도 이동 및 확대/축소 조작',
    'map.dismissDetailAria': '선택 닫기',
    'map.journalLandmarks': '명소',
    'map.journalEvents': '산책 이벤트',
    'map.journalLandmarksCount': '명소 ({count})',
    'map.journalEventsCount': '이벤트 ({count})',
    'map.journalDistrictFilterAria': '구역별 필터',
    'map.journalUndiscovered': '미발견만',
    'map.journalNoMatches': '일치하는 항목이 없습니다.',
    'map.searchPlaceholder': '명소, 이벤트, 방문자 검색…',
    'map.searchAria': '지도 및 목록 검색',
    'map.searchClearAria': '검색 지우기',
    'map.searchNoMatches': '검색과 일치하는 항목이 없습니다.',
    'map.searchNoMatchesOther':
      '이 탭에는 일치하는 항목이 없습니다. {targets}에서 일치하는 항목이 있습니다.',
    'map.searchNoMatchesFilteredSingular':
      '현재 필터와 일치하는 항목이 없습니다. 일치하는 항목 1개가 일지 필터에 의해 숨겨져 있습니다.',
    'map.searchNoMatchesFilteredPlural':
      '현재 필터와 일치하는 항목이 없습니다. 일치하는 항목 {count}개가 일지 필터에 의해 숨겨져 있습니다.',
    'map.searchMatchTransitSingular': '지도 위 교통 정류장 1곳',
    'map.searchMatchTransitPlural': '지도 위 교통 정류장 {count}곳',
    'map.searchResultsSingular': '검색과 일치하는 항목 1개.',
    'map.searchResultsPlural': '검색과 일치하는 항목 {count}개.',
    'map.searchClearedSingular': '검색을 지웠습니다. 항목 1개 표시 중.',
    'map.searchClearedPlural': '검색을 지웠습니다. 항목 {count}개 표시 중.',
    'map.visitorsNoMatches': '검색과 일치하는 방문자가 없습니다.',
    'map.visitorsNoMatchesOther':
      '일치하는 방문자가 없습니다. {targets}에서 일치하는 항목이 있습니다.',
    'map.here': '현재 위치',
    'map.category.cafes': '카페',
    'map.category.shops': '상점 및 시장',
    'map.category.transit': '교통',
    'map.category.shrines': '성소 및 문화',
    'navPad.moveGroupAria': '이동 조작',
    'connection.reconnectedResumed':
      '마리골드 다리에 다시 연결되었습니다 · 이전 위치를 복원했습니다.',
    'connection.reconnected': '마리골드 다리에 다시 연결되었습니다.',
    'connection.waiting': '연결이 끊겼습니다. 재연결 중 ({attempt}/{maxAttempts}회 시도)…',
    'connection.connecting': '다시 연결하는 중 ({attempt}/{maxAttempts}회 시도)…',
    'connection.offline': '도시에 다시 연결할 수 없습니다. 연결을 확인하고 다시 시도해 주세요.',
    'voice.pausedReconnecting': '재연결 중 마이크가 일시 중지되었습니다.',
    'voice.unavailableReconnecting': '재연결 중에는 마이크를 사용할 수 없습니다.',
    'transit.nextTrolleyEta': '{station} · 다음 트램 {seconds}초 후 도착',
    'transit.cableCarEta': '{line} · {seconds}초 후 도착',
    'transit.pausedPlatformNotice': '{station} · 모션 일시정지 중, 바로 이동을 사용하세요',
    'transit.nextStationFallback': '다음 승강장',
    'toast.platformWarpTitle': '도착 완료 · {station}',
    'toast.platformWarpDetail': '모션 일시정지 상태에서 다음 승강장으로 바로 이동했습니다.',
    'prompt.stopRequested': '하차 예약됨 · {station} (취소)',
    'prompt.requestStop': '하차 예약 · 다음 역: {station}',
    'toast.stopRequestedTitle': '하차 예약됨',
    'toast.stopRequestedDetail':
      '{station}에 도착하면 자동으로 내립니다. 취소하려면 [E] 키를 누르세요.',
    'toast.stopCanceledTitle': '하차 예약 취소',
    'toast.stopCanceledDetail': '계속 탑승합니다. 다음 역에서 내리려면 [E] 키를 누르세요.',
    'toast.rideAtPlatformTitle': '승강장 정차 중',
    'toast.rideAtPlatformDetail': '{station}에서 내리려면 [E] 키를 누르세요.',
    'toast.rideStopRequestedDetail': '{station}에 도착하면 자동으로 내립니다.',
    'toast.ridingTransitTitle': '교통 탑승 중',
    'toast.ridingTransitDetail': '{station}에서 하차 예약하려면 [E] 키를 누르세요.',
    'toast.reducedMotionTitle': '모션 감소 중',
    'toast.reducedMotionTransitDetail': '{station}로 바로 이동하려면 [E] 키를 누르세요.',
    'toast.reducedMotionTransitPromptDetail': '{station}로 바로 이동하려면 안내 버튼을 누르세요.',
    'toast.waypointReachedTitle': '목적지 도착',
    'toast.locatingTitle': '{name} 위치 확인',
    'toast.locatingDetail': '{area} · {distance}m 거리 ({elevation})',
    'room.mainName': '메인 광장',
    'room.overflowName': '보조 광장 #{index}',
    'room.customName': '{room} 방',
    'room.checking': '실시간 접속 인원 확인 중…',
    'room.unavailable': '실시간 접속 인원을 불러올 수 없습니다',
    'room.occupancyOnline': '{players} / {capacity}명 접속 중',
    'room.totalOnline': '{rooms}개 방 · 총 {total}명 접속 중',
    'room.overflowAutoNotice':
      '{room} 정원이 가득 찼습니다 ({players} / {capacity}). 입장 시 {next} ({nextPlayers} / {capacity})으로 자동 안내됩니다.',
    'room.allFullNotice':
      '현재 모든 방이 가득 찼습니다 (총 {total}명 접속 중). 잠시 후 다시 시도해 주세요.',
    'room.customFullNotice':
      '{room} 정원이 가득 찼습니다 ({players} / {capacity}). 열려 있는 방을 선택하거나 다른 방 이름을 입력하세요.',
    'room.invalidUrlNotice': 'URL의 방 이름이 올바르지 않아 메인 광장으로 전환했습니다.',
    'room.switchSummary': '방 변경',
    'room.activeRoomsLabel': '열려 있는 방',
    'room.customLabel': '사용자 지정 방 주소',
    'room.customPlaceholder': '예: team-fiesta',
    'room.customApply': '선택',
    'room.customHint': '방 주소를 입력하면 입장할 때 자동으로 적용됩니다.',
    'room.customInvalid': '영문 소문자, 숫자, 하이픈(-)으로 1~32자까지 입력하세요.',
    'room.chipFull': '만석',
    'room.hudPopoverAria': '방 전환 메뉴',
    'room.hudTriggerAria': '현재 방: {room}. 방 전환',
    'room.switchButton': '이동',
    'room.switchingTo': '{room}(으)로 이동하는 중…',
    'room.switchFailed': '방을 이동하지 못했습니다. 현재 방 연결을 유지합니다.',
    'room.voicePersistNote': '방을 이동해도 음성 및 오디오 설정이 유지됩니다.',
    'toast.roomSwitchedTitle': '{room}에 입장했습니다',
    'toast.roomSwitchedDetail': '음성 및 오디오 설정이 그대로 유지됩니다.',
    'toast.overflowJoinedTitle': '{room}에 입장했습니다',
    'toast.overflowJoinedDetail':
      '메인 광장이 가득 차서 열려 있는 보조 광장으로 자동 안내되었습니다.',
    'help.eyebrow': '죽은 자들의 땅 · 조작 안내',
    'help.title': '조작 및 단축키',
    'help.closeAria': '조작 안내 닫기',
    'help.tabsAria': '조작 방식 선택',
    'help.tabKeyboard': '키보드 및 마우스',
    'help.tabTouch': '터치 및 모바일',
    'help.groupMovement': '이동 및 시점',
    'help.groupActions': '상호작용 및 감정표현',
    'help.groupCamera': '카메라 및 사진',
    'help.groupVoiceChat': '음성 및 채팅',
    'help.groupMapHelp': '지도 및 도움말',
    'help.groupTouchNav': '터치 이동',
    'help.groupTouchSocial': '음성, 채팅 및 지도',
    'help.keyClickDrag': '클릭 / 드래그',
    'help.keyClickGround': '바닥 클릭',
    'help.keyDrag': '드래그',
    'help.kbClickWalk': '지점으로 걷기 (더블클릭으로 달리기)',
    'help.keyWheel': '휠',
    'help.keyHoldB': 'B 누르기',
    'help.kbWalk': '걷기',
    'help.kbRun': '달리기',
    'help.kbTurn': '회전 및 이동',
    'help.kbTilt': '시점 상하 조절 및 수평',
    'help.kbLook': '주변 둘러보기',
    'help.kbInteract': '상호작용',
    'help.kbCycle': '주변 행동 전환',
    'help.kbEmotes': '손 흔들기, 박수, 환호, 하트',
    'help.kbRaiseHand': '손 들기 / 내리기',
    'help.kbCamera': '1인칭 / 3인칭 시점 전환',
    'help.kbZoom': '카메라 줌 / 1인칭 전환',
    'help.kbPhoto': '사진 모드',
    'help.kbShutter': '사진 스냅샷 촬영',
    'help.kbSelfie': '사진 모드에서 아바타 주위 회전',
    'help.kbMic': '마이크 켜기/끄기',
    'help.kbPtt': '누르고 말하기',
    'help.kbChat': '광장 채팅 열기',
    'help.kbEsc': '오버레이 닫기 또는 귓속말 해제',
    'help.kbMap': '도시 지도',
    'help.kbHelp': '조작 및 단축키',
    'help.touchStick': '왼쪽 스틱',
    'help.touchWalkRun': '걷기 및 멀리 밀어 달리기',
    'help.touchTapPad': '방향 버튼 패드로 전환',
    'help.touchDrag': '화면 드래그',
    'help.touchPrompt': '안내 버튼 탭',
    'help.touchInteract': '상호작용 및 주변 행동 전환',
    'help.touchEmoteBar': '감정표현 바',
    'help.touchCamera': '1인칭 / 3인칭',
    'help.touchPhoto': '사진 모드, 촬영 및 셀피 회전',
    'help.touchVoiceChat': '마이크 / 채팅',
    'help.touchSocialDesc': '마이크 전환 또는 광장·귓속말 채팅',
    'help.touchMapDesc': '미니맵 탭으로 핀 확인, 목적지 설정 및 이동',
    'help.footerTip': '팁: 데스크톱과 모바일 모두 설정 메뉴에서 언제든 조작 안내를 열 수 있습니다.',
  },
};

const MAP_MESSAGES = {
  ariaLabel: ['District map', '도시 지도'],
  openAria: ['Open District Map (M)', '도시 지도 열기 (M)'],
  caption: ['DISTRICT MAP', '도시 지도'],
  modalTitle: ['District Map', '도시 지도'],
  modalSubtitle: ['NOCTURNAL ATLAS · 145 AREAS', '야경 아틀라스 · 145개 구역'],
  closeAria: ['Close district map', '도시 지도 닫기'],
  filterAll: ['All', '전체'],
  filterTransit: ['Transit', '교통'],
  filterCafes: ['Cafes', '카페'],
  filterShrines: ['Shrines & Culture', '성소 및 문화'],
  filterShops: ['Shops & Markets', '상점 및 시장'],
  filterVisitors: ['Visitors', '방문자'],
  panNorth: ['Pan north', '북쪽으로 이동'],
  panSouth: ['Pan south', '남쪽으로 이동'],
  panWest: ['Pan west', '서쪽으로 이동'],
  panEast: ['Pan east', '동쪽으로 이동'],
  zoomIn: ['Zoom in', '확대'],
  zoomOut: ['Zoom out', '축소'],
  zoomReset: ['Reset', '초기화'],
  setWaypoint: ['Set Waypoint', '목적지 설정'],
  clearWaypoint: ['Clear Waypoint', '목적지 해제'],
  legendAria: ['Map legend', '지도 범례'],
  legendWalkways: ['Walkways', '보행로'],
  legendSkyways: ['Skyways', '고가로'],
  legendTrolley: ['Trolley', '트램'],
  legendCableCar: ['Cable Car', '케이블카'],
  legendLandmarkUndiscovered: ['Undiscovered Landmark', '미발견 명소'],
  legendLandmarkDiscovered: ['Discovered Landmark', '발견한 명소'],
  legendVisitors: ['Visitors', '방문자'],
  legendHint: [
    'Drag, arrows, or buttons to pan · Click pin to inspect',
    '드래그, 방향키 또는 버튼으로 이동 · 핀 클릭으로 자세히 보기',
  ],
  sidebarAria: ['Exploration journal and visitors', '탐험 일지 및 방문자 목록'],
  sidebarTabsAria: ['District map sidebar', '도시 지도 사이드바'],
  tabJournal: ['Journal', '탐험 일지'],
  tabVisitors: ['Visitors ({count})', '방문자 ({count})'],
  journalTypeAria: ['Journal entry type', '탐험 일지 항목 유형'],
  allDistricts: ['All districts ({count})', '전체 구역 ({count})'],
  undiscovered: ['Undiscovered', '미발견'],
  discovered: ['Discovered', '발견함'],
  cableCarTerminal: ['Cable Car Terminal', '케이블카 승강장'],
  trolleyStation: ['Trolley Station', '트램 정류장'],
  visitorStatusActive: ['Active · Visitor', '활동 중 · 방문자'],
  visitorStatusBusy: ['Busy · Visitor', '바쁨 · 방문자'],
  visitorStatusAway: ['Away · Visitor', '자리 비움 · 방문자'],
  visitorStatusAfk: ['AFK · Visitor', '부재중 · 방문자'],
  nearestTransit: [
    'Nearest transit: {station} ({distance}m)',
    '가까운 교통: {station} ({distance}m)',
  ],
  journalAllDiscovered: [
    'Every item in this filter has been discovered!',
    '이 필터의 모든 항목을 발견했습니다!',
  ],
  elevation: ['Elev. {value}m', '고도 {value}m'],
};

for (const [k, [en, ko]] of Object.entries(MAP_MESSAGES)) {
  const fullKey = `map.${k}`;
  MESSAGES.en[fullKey] = en;
  MESSAGES.ko[fullKey] = ko;
}

const listeners = new Set();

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
  for (const fn of listeners) fn(currentLocale);
  if (next === 'ko' && !districtKoData) {
    void loadDistrictKo()
      .then((data) => {
        if (data && currentLocale === 'ko') {
          for (const fn of listeners) fn(currentLocale);
        }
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
