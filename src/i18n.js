import {
  BENCH_LABEL_EN,
  BENCH_LABEL_KO,
  BENCH_NAME_EN,
  CABLECAR_LABELS,
  EVENT_EN,
  EVENT_KO_TITLE,
  NPC_EN,
  REGION_LABELS,
  SPOT_EN,
  SPOT_KO,
  STATION_LABELS,
  TROLLEY_LABELS,
} from './locale-data.js';

export const STORAGE_KEY = 'coco-locale';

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
    'arrival.joinButton': 'Cross the bridge',
    'arrival.inviteJoinSpot': 'Join at {place}',
    'arrival.inviteJoinHost': 'Join your friend',
    'arrival.footerWorld': 'COCO <b>·</b> A FAN-MADE WORLD',
    'locale.toggleAria': 'EN / KO, switch language between English and Korean',
    'status.loading': 'Lighting the city…',
    'status.ready': 'The marigold bridge is open · Up to 24 visitors',
    'status.openingGate': 'Opening the arrival gate…',
    'status.connectionLost': 'Connection lost. Cross again to rejoin.',
    'status.unreachable': 'The local district could not be reached. Try again.',
    'status.left': 'You left the district. Cross again any time.',
    'status.webglError':
      'The city could not be rendered. Use a WebGL 2 browser and reload this page.',
    'hud.brandTitle': 'Land of the Dead',
    'hud.rosterAria': 'Visitors in the district',
    'hud.visitorSingular': 'visitor',
    'hud.visitorPlural': 'visitors',
    'hud.youSuffix': ' (you)',
    'hud.musicOn': 'Music on',
    'hud.musicOff': 'Music off',
    'hud.voiceOn': 'Voice on',
    'hud.voiceOff': 'Voice off',
    'hud.micOn': 'Mic on',
    'hud.micOff': 'Mic off',
    'hud.micPending': 'Mic…',
    'hud.micStandby': 'Mic (Hold B)',
    'hud.shortcutsOn': 'Keys on',
    'hud.shortcutsOff': 'Keys off',
    'hud.mixerAria': 'Mixer, audio settings',
    'hud.mixer': 'Mixer',
    'hud.mixerGroupAria': 'Audio mixer',
    'hud.micMode': 'Mic mode',
    'hud.micModeToggle': 'Toggle (V / M)',
    'hud.micModePtt': 'Push-to-talk (Hold B)',
    'hud.micDevice': 'Microphone',
    'hud.defaultMic': 'Default microphone',
    'hud.musicVolume': 'Park music',
    'hud.voiceVolume': 'Voice chat',
    'hud.leave': 'Leave',
    'emote.waveAria': 'Wave 1',
    'emote.clapAria': 'Clap 2',
    'emote.cheerAria': 'Cheer 3',
    'emote.heartAria': 'Heart 4',
    'hud.locate': 'Locate',
    'hud.locateAria': 'Locate {name}',
    'teleport.jumpTo': 'Jump to',
    'teleport.jumpToAria': 'Jump to {name}',
    'teleport.warpHere': 'Warp here',
    'teleport.warpToAria': 'Warp to {name}',
    'teleport.arrivedSpotTitle': 'Warped to {name}',
    'teleport.arrivedSpotDetail': 'You arrived near the landmark.',
    'teleport.arrivedPlayerTitle': 'Jumped to {name}',
    'teleport.arrivedPlayerDetail': 'You are now in proximity voice range.',
    'teleport.rejectedTitle': 'Could not warp',
    'teleport.cooldownDetail': 'Wait {seconds}s before warping again.',
    'teleport.playerUnavailableDetail': 'That visitor is no longer in the district.',
    'teleport.targetInTransitDetail': 'That visitor is in transit with no nearby platform.',
    'teleport.unavailableDetail': 'No standable landing spot is available there.',
    'chat.title': 'Plaza chat',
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
    'chat.dmBadgeTo': 'DM → {name}',
    'chat.dmBadgeFrom': 'DM',
    'chat.recipientLeft': '{name} left the district. Switched to Plaza chat.',
    'chat.recipientOffline': 'That visitor is no longer in the district.',
    'roster.message': 'Message',
    'roster.messageAria': 'Direct message {name}',
    'map.ariaLabel': 'District map',
    'map.openAria': 'Open District Map (J)',
    'map.caption': 'DISTRICT MAP',
    'controls.ariaLabel': 'Movement controls',
    'controls.walk': 'walk',
    'controls.arrows': 'Arrows',
    'controls.run': 'run',
    'controls.interact': 'interact',
    'controls.mute': 'mute',
    'controls.mic': 'mic',
    'controls.ptt': 'hold to talk',
    'controls.map': 'map',
    'controls.chat': 'chat',
    'controls.clickToLook': 'Click to look',
    'controls.clickOrDragToLook': 'Click or drag to look',
    'controls.mouseLook': 'Mouse look · Esc releases cursor',
    'touch.ariaLabel': 'Movement joystick',
    'touch.hintHtml': 'Push farther to run<br />Drag the scene to look',
    'voice.unsupported': 'Microphone needs a supported browser on HTTPS or loopback.',
    'voice.disconnected': 'Microphone disconnected.',
    'voice.denied': 'Microphone permission denied.',
    'voice.failed': 'Could not start the microphone.',
    'voice.rangeHint': 'Voice carries {full}–{silent} m',
    'voice.micOnRange': 'Mic on · Voice carries {full}–{silent} m',
    'voice.pttStandby': 'Push-to-talk ready · Hold B to speak',
    'voice.playbackBlocked': 'Click or press a key to enable voice audio.',
    'voice.speaking': 'Speaking',
    'voice.micOn': 'Microphone on',
    'transit.ridingTrolley': 'Tranvía · Riding the Trolley',
    'transit.ridingCableCar': 'Teleférico · Riding the Cable Car',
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
    'toast.inviteCopiedTitle': 'Invite link copied',
    'toast.inviteCopiedDetail': 'Share this link so friends arrive right at your location.',
    'toast.inviteCopyFallbackTitle': 'Copy invite URL',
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
    'arrival.joinButton': '다리 건너기',
    'arrival.inviteJoinSpot': '{place}로 합류',
    'arrival.inviteJoinHost': '친구 곁으로 합류',
    'arrival.footerWorld': 'COCO <b>·</b> 팬메이드 월드',
    'locale.toggleAria': 'EN / KO, 언어 전환 (영어 / 한국어)',
    'status.loading': '도시에 불을 밝히는 중…',
    'status.ready': '마리골드 다리가 열렸습니다 · 최대 24명 입장 가능',
    'status.openingGate': '입국 관문을 여는 중…',
    'status.connectionLost': '연결이 끊겼습니다. 다시 다리를 건너 입장해 주세요.',
    'status.unreachable': '도시에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.',
    'status.left': '도시를 떠났습니다. 언제든 다시 다리를 건너오세요.',
    'status.webglError':
      '도시를 렌더링할 수 없습니다. WebGL 2 지원 브라우저에서 새로고침해 주세요.',
    'hud.brandTitle': '죽은 자들의 땅',
    'hud.rosterAria': '도시의 방문자 목록',
    'hud.visitorSingular': '명 접속',
    'hud.visitorPlural': '명 접속',
    'hud.youSuffix': ' (나)',
    'hud.musicOn': '음악 켜짐',
    'hud.musicOff': '음악 꺼짐',
    'hud.voiceOn': '음성 켜짐',
    'hud.voiceOff': '음성 꺼짐',
    'hud.micOn': '마이크 켜짐',
    'hud.micOff': '마이크 꺼짐',
    'hud.micPending': '마이크…',
    'hud.micStandby': '마이크 (B 누르기)',
    'hud.shortcutsOn': '키 켜짐',
    'hud.shortcutsOff': '키 꺼짐',
    'hud.mixerAria': '믹서, 오디오 설정',
    'hud.mixer': '믹서',
    'hud.mixerGroupAria': '오디오 믹서',
    'hud.micMode': '마이크 모드',
    'hud.micModeToggle': '토글 (V / M)',
    'hud.micModePtt': '누르고 말하기 (B 누르기)',
    'hud.micDevice': '마이크 장치',
    'hud.defaultMic': '기본 마이크',
    'hud.musicVolume': '배경 음악',
    'hud.voiceVolume': '음성 채팅',
    'hud.leave': '나가기',
    'emote.waveAria': '손 흔들기 1',
    'emote.clapAria': '박수 2',
    'emote.cheerAria': '환호 3',
    'emote.heartAria': '하트 4',
    'hud.locate': '위치',
    'hud.locateAria': '{name} 위치 보기',
    'teleport.jumpTo': '이동',
    'teleport.jumpToAria': '{name}에게 바로 이동',
    'teleport.warpHere': '여기로 이동',
    'teleport.warpToAria': '{name}(으)로 바로 이동',
    'teleport.arrivedSpotTitle': '{name} 도착',
    'teleport.arrivedSpotDetail': '명소 근처로 바로 이동했습니다.',
    'teleport.arrivedPlayerTitle': '{name} 근처로 이동',
    'teleport.arrivedPlayerDetail': '이제 근거리 음성 대화가 가능합니다.',
    'teleport.rejectedTitle': '이동할 수 없음',
    'teleport.cooldownDetail': '{seconds}초 후에 다시 이동할 수 있습니다.',
    'teleport.playerUnavailableDetail': '해당 방문자가 도시를 떠났습니다.',
    'teleport.targetInTransitDetail': '상대가 이동 수단에 탑승 중이며 가까운 승강장이 없습니다.',
    'teleport.unavailableDetail': '착지할 수 있는 안전한 공간을 찾지 못했습니다.',
    'chat.title': '광장 채팅',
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
    'chat.dmBadgeTo': '귓속말 → {name}',
    'chat.dmBadgeFrom': '귓속말',
    'chat.recipientLeft': '{name}님이 도시를 떠났습니다. 광장 채팅으로 전환합니다.',
    'chat.recipientOffline': '해당 방문자는 더 이상 도시에 없습니다.',
    'roster.message': '메시지',
    'roster.messageAria': '{name}에게 귓속말 보내기',
    'map.ariaLabel': '도시 지도',
    'map.openAria': '도시 지도 열기 (J)',
    'map.caption': '도시 지도',
    'controls.ariaLabel': '이동 조작 안내',
    'controls.walk': '걷기',
    'controls.arrows': '방향키',
    'controls.run': '달리기',
    'controls.interact': '상호작용',
    'controls.mute': '음소거',
    'controls.mic': '마이크',
    'controls.ptt': '누르고 말하기',
    'controls.map': '지도',
    'controls.chat': '채팅',
    'controls.clickToLook': '클릭하여 시점 회전',
    'controls.clickOrDragToLook': '클릭 또는 드래그로 둘러보기',
    'controls.mouseLook': '마우스 시점 · Esc로 커서 해제',
    'touch.ariaLabel': '이동 조이스틱',
    'touch.hintHtml': '멀리 밀어 달리기<br />화면을 드래그해 둘러보기',
    'voice.unsupported': '마이크는 HTTPS 또는 로컬 환경의 지원 브라우저에서 사용할 수 있습니다.',
    'voice.disconnected': '마이크 연결이 끊겼습니다.',
    'voice.denied': '마이크 권한이 거부되었습니다.',
    'voice.failed': '마이크를 시작할 수 없습니다.',
    'voice.rangeHint': '음성 전달 범위 {full}–{silent} m',
    'voice.micOnRange': '마이크 켜짐 · 음성 전달 범위 {full}–{silent} m',
    'voice.pttStandby': '누르고 말하기 대기 중 · B 키를 눌러 말하기',
    'voice.playbackBlocked': '음성 오디오를 활성화하려면 클릭하거나 키를 누르세요.',
    'voice.speaking': '말하는 중',
    'voice.micOn': '마이크 켜짐',
    'transit.ridingTrolley': '코코 트램 탑승 중',
    'transit.ridingCableCar': '스카이 케이블카 탑승 중',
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
    'toast.inviteCopiedTitle': '초대 링크가 복사되었습니다',
    'toast.inviteCopiedDetail': '이 링크를 공유하면 친구가 현재 위치로 바로 합류합니다.',
    'toast.inviteCopyFallbackTitle': '초대 URL 복사',
  },
};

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
  const entry = REGION_LABELS[area];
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
    const overlay = NPC_EN[def.id];
    if (overlay) {
      return { name: def.name, role: overlay.role, lines: overlay.lines };
    }
  }
  return { name: def.name, role: def.role, lines: def.lines };
}

export function localizeEvent(ev, locale = currentLocale) {
  if (locale === 'en') {
    const overlay = EVENT_EN[ev.id];
    if (overlay) return overlay;
    return { title: stripKoreanSuffix(ev.title), detail: ev.detail };
  }
  if (EVENT_KO_TITLE[ev.id]) {
    return { title: EVENT_KO_TITLE[ev.id], detail: ev.detail };
  }
  // Remove mixed "Spanish · Korean" concatenation in Korean locale by keeping the Korean title.
  const parts = ev.title.split(' · ');
  const koTitle =
    parts.length > 1 && /[가-힣]/.test(parts[parts.length - 1])
      ? parts[parts.length - 1].trim()
      : ev.title;
  return { title: koTitle, detail: ev.detail };
}

export function localizeSpot(spot, locale = currentLocale) {
  if (locale === 'en') {
    const overlay = SPOT_EN[spot.id];
    if (overlay) return overlay;
    return { name: stripKoreanSuffix(spot.name), subtitle: spot.subtitle, action: spot.action };
  }
  const overlay = SPOT_KO[spot.id];
  if (overlay) return overlay;
  return { name: spot.name, subtitle: spot.subtitle, action: spot.action };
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
      name: BENCH_NAME_EN[bench.id] ?? stripKoreanSuffix(bench.name),
      label: BENCH_LABEL_EN[bench.label] ?? bench.label,
    };
  }
  return {
    name: cleanKoBenchName(bench.name),
    label: BENCH_LABEL_KO[bench.label] ?? bench.label,
  };
}

export function localizeTrolley(vehicleOrId, locale = currentLocale) {
  const id = typeof vehicleOrId === 'string' ? vehicleOrId : vehicleOrId?.id;
  const fallback = typeof vehicleOrId === 'string' ? vehicleOrId : (vehicleOrId?.name ?? '');
  const entry = TROLLEY_LABELS[id];
  if (entry) return entry[locale] ?? entry.en;
  return locale === 'en' ? stripKoreanSuffix(fallback) : fallback;
}

export function localizeStation(stationOrId, locale = currentLocale) {
  const id = typeof stationOrId === 'string' ? stationOrId : stationOrId?.id;
  const fallback = typeof stationOrId === 'string' ? stationOrId : (stationOrId?.name ?? '');
  if (id && STATION_LABELS[id]) {
    return STATION_LABELS[id][locale] ?? STATION_LABELS[id].en;
  }
  if (id?.includes(':')) {
    const [lineId, endKey] = id.split(':');
    const line = CABLECAR_LABELS[lineId];
    if (line?.[endKey]) return line[endKey][locale] ?? line[endKey].en;
  }
  if (locale === 'en') return stripKoreanSuffix(fallback);
  const koMatch = fallback.match(/\(([^)]*[가-힣][^)]*)\)/);
  return koMatch ? koMatch[1] : fallback;
}

export function localizeCableCar(lineOrId, locale = currentLocale) {
  const id = typeof lineOrId === 'string' ? lineOrId : (lineOrId?.lineId ?? lineOrId?.id);
  const fallback = typeof lineOrId === 'string' ? lineOrId : (lineOrId?.name ?? '');
  const entry = CABLECAR_LABELS[id];
  if (entry) return entry[locale] ?? entry.en;
  return locale === 'en' ? stripKoreanSuffix(fallback) : fallback;
}

export function localizeTerminal(lineId, endKey, fallbackName = '', locale = currentLocale) {
  const entry = CABLECAR_LABELS[lineId]?.[endKey];
  if (entry) return entry[locale] ?? entry.en;
  return localizeStation(fallbackName, locale);
}

export {
  BENCH_LABEL_KO,
  BENCH_NAME_EN,
  CABLECAR_LABELS,
  EVENT_EN,
  NPC_EN,
  SPOT_EN,
  SPOT_KO,
  STATION_LABELS,
};
