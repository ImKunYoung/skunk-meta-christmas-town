import './style.css';
import { createCocoAudio } from './audio.js';
import { rankCandidates, resolveSelectedAction } from './interactions.js';
import { createVoice } from './voice.js';
import { createWorld, preloadCity } from './world.js';
import {
  benches,
  events,
  moveFloor,
  quads,
  regionAt,
  RUN_SPEED,
  spots,
  transit,
  walks,
  WALK_SPEED,
} from '../shared/navigation.js';

const get = id => document.getElementById(id);
const canvas = get('world');
const names = get('names');
const arrival = get('arrival');
const hud = get('hud');
const hudTitle = get('hud-title');
const entryStatus = get('entry-status');
const entryButton = get('join-button');
const visitorName = get('visitor-name');
const roster = get('roster');
const presence = get('presence-count');
const presenceLabel = get('presence-label');
const locationLabel = get('location');
const mapMarker = get('map-marker');
const mapAim = get('map-aim');
const lookHint = get('look-hint');
const routeName = get('route-name');
const chatLog = get('chat-log');
const chatEmpty = get('chat-empty');
const chatInput = get('chat-input');
const chatBody = get('chat-body');
const chatToggle = get('chat-toggle');
const joystick = get('joystick');
const joystickThumb = get('joystick-thumb');
const coarsePointer = matchMedia('(pointer: coarse)');
const micButton = get('mic-toggle');
const micLabel = get('mic-label');
const micStatus = get('mic-status');
const audioButton = get('audio-toggle');
const audioLabel = get('audio-label');
const audioSettings = get('audio-settings');
const micDeviceSelect = get('mic-device');
const musicVolumeInput = get('music-volume');
const musicVolumeValue = get('music-volume-value');
const voiceVolumeInput = get('voice-volume');
const voiceVolumeValue = get('voice-volume-value');
const eventToast = get('event-toast');
const promptBar = get('prompt-bar');
const spotAction = get('spot-action');
const spotCycle = get('spot-cycle');
const transitEta = get('transit-eta');

const keys = new Set();
const others = new Map();
const discoveredSpots = new Set();
const triggeredEvents = new Set();
const eventCooldowns = new Map();
const walkKeys = new Set([
  'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight',
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight',
]);

const captions = {
  'Marigold Bridge': 'Puente de Flores · 마리골드 다리',
  'Arrival Gate': 'Puerta de Llegada · 입국 관문',
  'Arrival Checkpoint': 'Aduana · 입국 검문소 (실내)',
  'Lantern Street': 'Calle de las Luces · 등불 거리',
  'Plaza of Memories': 'Plaza de los Recuerdos · 추억 광장',
  'Palacio de los Recuerdos': 'Palacio · 추억의 궁전 (실내)',
  'Belfry Walk': 'Paseo del Campanario · 종탑 길',
  'Belfry Court': 'Patio del Campanario · 종탑 안뜰',
  'Terrace Stair': 'Escalinata · 테라스 계단',
  'Lantern Quarter': 'Barrio de las Luces · 랜턴 지구',
  'West Gallery': 'Galería Poniente · 서쪽 회랑',
  'East Gallery': 'Galería Oriente · 동쪽 회랑',
  'Sky Stair': 'Escalera del Cielo · 하늘 계단',
  'Crown Overlook': 'Mirador de la Corona · 왕관 전망대',
  'Lower City': 'Ciudad Baja · 아래 도시',
  'Hillside Stair': 'Escalinata de la Ladera · 언덕 계단',
  'Lantern Balcony': 'Balcón de las Luces · 발코니',
  'Crown Stair': 'Escalinata de la Corona · 왕관 계단',
  'Estación Central': 'Estación Central · 중앙 기차역',
  'Estación Mercado Oeste': 'Estación Oeste · 서쪽 트램역',
  'Estación Panteón Norte': 'Estación Norte · 북쪽 성소역',
  'Teleférico Corona': 'Teleférico · 스카이 케이블카 승강장',
  'Supermercado Cempasúchil · 코코 슈퍼마켓': 'Supermercado · 코코 슈퍼마켓 (실내)',
  'Mercado Express · 서쪽 슈퍼마켓': 'Mercado Express · 서쪽 마트 (실내)',
  'Casa del Consejo · 대회의실 센터': 'Casa del Consejo · 대회의실 (실내)',
  'Sala Mirador · 스카이 전망 회의실': 'Sala Mirador · 전망 회의실 (실내)',
  'Café Marigold': 'Café Marigold · 카페 마리골드',
  'Café de la Estación · 중앙역 카페': 'Café Estación · 중앙역 카페',
  'Panadería & Café Abuelita': 'Panadería Abuelita · 할머니 빵집 카페',
  'Café del Mirador · 서쪽 전망 카페': 'Café del Mirador · 절벽 전망 카페',
  'Café Estrella Norte · 별빛 카페': 'Café Estrella · 별빛 카페',
  'Café de las Velas · 촛불 성소 카페': 'Café de las Velas · 촛불 성소 카페',
  'Chocolatería del Acantilado': 'Chocolatería · 절벽 초콜릿 카페',
  'Chocolatería del Acantilado · 절벽 초콜릿 카페': 'Chocolatería · 절벽 초콜릿 카페 (실내)',
  'Café Mirador de las Estrellas · 별빛 정상 카페': 'Café Estrellas · 별빛 정상 카페',
  'Gran Panteón de las Velas': 'Gran Panteón · 촛불 묘지 성소',
  'Mausoleo de las Velas': 'Mausoleo · 촛불 마우솔레움 (실내)',
  'Plaza de la Música': 'Plaza de la Música · 피에스타 음악당',
  'Mirador de las Estrellas': 'Mirador Estrellas · 별빛 정상',
  'Cenote Crystal Cave': 'Gruta del Cenote · 발광 수정 동굴',
  'Marigold Vault Tunnel': 'Túnel de Cempasúchil · 메리골드 터널',
  'Plaza Fit Gym': 'Plaza Fit · 야외 피트니스 파크',
};

const AUDIO_STORAGE_KEYS = {
  musicVolume: 'coco.musicVolume',
  voiceVolume: 'coco.voiceVolume',
  micDeviceId: 'coco.micDeviceId',
};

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

const cocoAudio = createCocoAudio();
let voiceVolume = parseSavedVolume(readStorage(AUDIO_STORAGE_KEYS.voiceVolume));
let savedMicDeviceId = readStorage(AUDIO_STORAGE_KEYS.micDeviceId) ?? '';
let world;
let socket;
let voice;
let self;
let dirty = false;
let lastMove = 0;
let lastMessage = -Infinity;
let place;
let drag;
let stick;
let activeAction = null;
let actionCandidates = [];
let activeActionIndex = -1;
let manualSelectionId = null;
let manualSelectionOrigin = null;
let lastPromptKey = '';
let lastEtaText = '';
let lastInteractionCheck = 0;
let lastWheelCycle = 0;
let lastRideMoveHintAt = -Infinity;
let riding = null; // { kind: 'trolley' | 'cablecar', vehicle, stopRequested }
let sitting = false;
let gymReps = 0;
let candlesLit = 0;
let marketSamples = 0;
let toastTimer;

function playNotes(notes = [293.66, 369.99, 440.0, 587.33], wave = 'celesta', step = 0.065, dur = 0.85) {
  cocoAudio.playNotes(notes, wave, step, dur);
}

function playBell() {
  cocoAudio.playBell();
}

function updateAudioButton() {
  const on = !cocoAudio.muted;
  audioButton.dataset.state = on ? 'on' : 'off';
  audioButton.setAttribute('aria-pressed', String(on));
  audioLabel.textContent = on ? 'Music on' : 'Music off';
}

function syncVolumeControls() {
  const musicPct = Math.round(cocoAudio.musicVolume * 100);
  musicVolumeInput.value = String(musicPct);
  musicVolumeValue.textContent = `${musicPct}%`;
  const voicePct = Math.round(voiceVolume * 100);
  voiceVolumeInput.value = String(voicePct);
  voiceVolumeValue.textContent = `${voicePct}%`;
}

async function refreshMicDevices() {
  if (!voice) return;
  const devices = await voice.listInputDevices();
  const options = [new Option('Default microphone', '')];
  const seen = new Set(['', 'default']);
  for (const device of devices) {
    if (seen.has(device.deviceId)) continue;
    seen.add(device.deviceId);
    options.push(new Option(device.label, device.deviceId));
  }
  micDeviceSelect.replaceChildren(...options);
  const activeId = voice.inputDeviceId || savedMicDeviceId;
  if (activeId && seen.has(activeId)) {
    micDeviceSelect.value = activeId;
  } else {
    micDeviceSelect.value = '';
  }
}

cocoAudio.setMusicVolume(parseSavedVolume(readStorage(AUDIO_STORAGE_KEYS.musicVolume)));
syncVolumeControls();

function showToast(title, detail) {
  eventToast.replaceChildren();
  const strong = document.createElement('strong');
  strong.textContent = `✦ ${title}`;
  eventToast.append(strong, detail ? ` — ${detail}` : '');
  eventToast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { eventToast.hidden = true; }, 4800);
}

function setTransitEta(text) {
  if (text === lastEtaText) return;
  lastEtaText = text;
  if (!text) {
    transitEta.hidden = true;
    transitEta.textContent = '';
    return;
  }
  transitEta.textContent = text;
  transitEta.hidden = false;
}

function setPrompt(action, index = 0, total = action ? 1 : 0) {
  activeAction = action;
  activeActionIndex = action ? index : -1;
  const isTouch = coarsePointer.matches;
  const key = action ? `${action.id}|${action.label}|${index}|${total}|${isTouch}` : '';
  if (key === lastPromptKey) return;
  lastPromptKey = key;

  if (!action) {
    promptBar.hidden = true;
    spotAction.hidden = true;
    spotCycle.hidden = true;
    return;
  }
  spotAction.replaceChildren();
  const kbd = document.createElement('kbd');
  kbd.textContent = 'E';
  spotAction.append(kbd, document.createTextNode(action.label));
  spotAction.hidden = false;

  if (total > 1) {
    spotCycle.replaceChildren();
    if (!isTouch) {
      const tabKbd = document.createElement('kbd');
      tabKbd.textContent = 'Tab';
      spotCycle.append(tabKbd, document.createTextNode(`${index + 1}/${total} ⟳`));
    } else {
      spotCycle.textContent = `Next ${index + 1}/${total} ⟳`;
    }
    spotCycle.hidden = false;
  } else {
    spotCycle.hidden = true;
  }
  promptBar.hidden = false;
}

function cycleAction(delta = 1) {
  if (!self || riding || actionCandidates.length < 2) return;
  const count = actionCandidates.length;
  const current = activeActionIndex >= 0 ? activeActionIndex : 0;
  const nextIdx = ((current + delta) % count + count) % count;
  const next = actionCandidates[nextIdx];
  manualSelectionId = next.id;
  manualSelectionOrigin = { x: self.x, north: self.north };
  setPrompt(next, nextIdx, count);
}

function checkInteractions() {
  if (!self) return;
  const { x, north, floor } = self;

  // 1. If currently riding a Trolley or Cable Car!
  if (riding) {
    actionCandidates = [];
    manualSelectionId = null;
    manualSelectionOrigin = null;
    setTransitEta('');
    const pose = world.transit.getRiderPose(riding);
    let label;
    if (pose.nearStation) {
      label = `Disembark at ${pose.nearStation.name}`;
    } else {
      const nextName = pose.nextStation?.name ?? 'Next Station';
      label = riding.stopRequested
        ? `Stop requested · ${nextName} (Cancel)`
        : `Request stop · Next: ${nextName}`;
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
        eventCooldowns.set(ev.id, nowMs);
        world.celebrate(ev.effect, x, north, floor);
        if (ev.notes) playNotes(ev.notes);
        else if (ev.effect === 'station_bell') playBell();
        showToast(`${ev.title} (${triggeredEvents.size}/${events.length})`, ev.detail);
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
    world.celebrate(nearestSpot.event, x, north, floor);
    if (nearestSpot.kind === 'shop' || nearestSpot.kind === 'shrine' || nearestSpot.kind === 'concert') playNotes();
    showToast(`${nearestSpot.name} (${discoveredSpots.size}/${spots.length})`, nearestSpot.subtitle);
  }

  // Atmospheric mood for Cave & Tunnel
  const mood = nearestSpot?.kind === 'cave' || place === 'Cenote Crystal Cave'
    ? 'cave'
    : nearestSpot?.kind === 'tunnel' || place === 'Marigold Vault Tunnel'
      ? 'tunnel'
      : 'outdoor';
  world.setMood(mood);

  // Clear manual cycle pin if the visitor walked away from where they cycled
  if (manualSelectionOrigin && Math.hypot(x - manualSelectionOrigin.x, north - manualSelectionOrigin.north) > 3.0) {
    manualSelectionId = null;
    manualSelectionOrigin = null;
  }

  // 4. Collect all in-range interaction candidates (stand, docked board, bench, npc, spot)
  const candidates = [];

  if (sitting) {
    candidates.push({
      id: 'stand',
      type: 'stand',
      label: 'Stand up',
      x,
      north,
      maxDist: 1.0,
    });
  }

  const platformMatches = world.transit.nearestBoardable(x, north, floor) ?? [];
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
        maxDist: match.maxDist,
      });
    } else {
      waitingLabels.push(match.label);
    }
  }
  setTransitEta(waitingLabels.join(' · '));

  // In-range Benches or Conference Table Chairs (only when not already seated)
  if (!sitting) {
    for (const b of benches) {
      const d = Math.hypot(x - b.x, north - b.north);
      if (d <= 2.45 && Math.abs(floor - b.floor) <= 1.4) {
        candidates.push({
          id: `bench:${b.id}`,
          type: 'bench',
          bench: b,
          label: `${b.label} · ${b.name}`,
          x: b.x,
          north: b.north,
          maxDist: 2.45,
        });
      }
    }
  }

  // In-range Coco Skeleton NPCs
  const nearNpcs = world.npcs.nearbyNpcs(x, north, floor, 3.6);
  for (const npc of nearNpcs) {
    candidates.push({
      id: `npc:${npc.def.id}`,
      type: 'npc',
      npc,
      label: `Talk to ${npc.def.name} (${npc.def.role})`,
      x: npc.x,
      north: npc.north,
      maxDist: 3.6,
    });
  }

  // In-range Interactive Spot Actions
  for (const spot of nearSpots) {
    let label = spot.action;
    if (spot.kind === 'fitness' && gymReps > 0) label = `${spot.action} (${gymReps} reps)`;
    else if (spot.kind === 'shrine' && candlesLit > 0) label = `${spot.action} (${candlesLit} lit)`;
    else if (spot.kind === 'supermarket' && marketSamples > 0) label = `${spot.action} (${marketSamples})`;
    candidates.push({
      id: `spot:${spot.id}`,
      type: 'spot',
      spot,
      label,
      x: spot.x,
      north: spot.north,
      maxDist: spot.radius,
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
  lastRideMoveHintAt = -Infinity;
  self.x = dest.x;
  self.north = dest.north;
  self.floor = dest.floor;
  playBell();
  if (socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({
      type: 'transit',
      mode: 'disembark',
      x: dest.x,
      north: dest.north,
      floor: dest.floor,
      angle: self.angle,
    }));
  }
  showToast(`하차 완료 · ${dest.name}`, '안전하게 승강장에 내렸습니다.');
  updatePlace();
}

function triggerInteraction() {
  if (!self || !activeAction) return;
  const act = activeAction;

  if (act.type === 'stand') {
    sitting = false;
    world.setSitting(false);
    showToast('자리에서 일어났습니다', '환상의 도시 탐험을 계속해 보세요!');
    checkInteractions();
    return;
  }

  if (act.type === 'board') {
    const b = act.boardable;
    sitting = false;
    world.setSitting(false);
    manualSelectionId = null;
    manualSelectionOrigin = null;
    lastRideMoveHintAt = -Infinity;
    riding = { kind: b.kind, vehicle: b.vehicle, stopRequested: false };
    playBell();
    world.celebrate('lanterns', self.x, self.north, self.floor);
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'transit', mode: 'board', vehicle: b.vehicle.id }));
    }
    showToast(
      b.kind === 'trolley' ? `탑승 완료 · ${b.vehicle.name}` : `케이블카 탑승 · ${b.vehicle.name}`,
      '마우스로 360° 야경을 둘러보세요! 내리려면 E 키를 누르세요.',
    );
    checkInteractions();
    return;
  }

  if (act.type === 'disembark' && riding) {
    const dest = world.transit.getDisembarkPlatform(riding);
    if (dest) {
      disembarkRider(dest);
      return;
    }
    riding.stopRequested = !riding.stopRequested;
    const pose = world.transit.getRiderPose(riding);
    const nextName = pose.nextStation?.name ?? '다음 승강장';
    if (riding.stopRequested) {
      playBell();
      showToast('Stop requested · 하차 예약됨', `${nextName}에 도착하면 자동으로 내립니다. 취소하려면 [E] 키를 누르세요.`);
    } else {
      showToast('Stop request canceled · 하차 예약 취소', '계속 탑승합니다. 다음 역에서 내리려면 [E] 키를 누르세요.');
    }
    checkInteractions();
    return;
  }

  if (act.type === 'bench') {
    sitting = true;
    world.setSitting(true, act.bench.yaw);
    self.angle = act.bench.yaw;
    dirty = true;
    world.celebrate('lanterns', self.x, self.north, self.floor);
    playNotes([261.63, 329.63, 392.0], 'sine', 0.09, 0.85);
    showToast(act.bench.name, '잠시 앉아 반짝이는 코코 야경과 밤하늘을 감상하며 쉬고 있습니다.');
    checkInteractions();
    return;
  }

  if (act.type === 'npc') {
    const speech = world.npcs.talk(act.npc, self.x, self.north);
    if (speech.prop === 'guitar' || speech.sound === 'guitar') playNotes([293.66, 369.99, 440.0, 587.33], 'guitar', 0.055, 0.9);
    else if (speech.prop === 'violin' || speech.prop === 'trumpet' || speech.prop === 'accordion') playNotes([392.0, 493.88, 587.33, 783.99], 'celesta', 0.06, 0.75);
    else playNotes([440.0, 554.37, 659.25], 'celesta', 0.06, 0.45);
    world.celebrate('petal_whirl', act.npc.x, act.npc.north, act.npc.floor);
    showToast(`${speech.name} (${speech.role})`, speech.text);
    return;
  }

  if (act.type === 'spot') {
    const spot = act.spot;
    if (spot.sit) {
      sitting = !sitting;
      world.setSitting(sitting);
      if (sitting) {
        world.celebrate(spot.event, self.x, self.north, self.floor);
        playNotes([293.66, 369.99, 440.0, 587.33]);
        showToast(spot.name, spot.kind === 'cafe' ? '따뜻한 Café de Olla와 판 데 무에르토를 즐기며 쉬고 있습니다.' : '촛불 야경을 보며 여유롭게 휴식 중입니다.');
      } else {
        showToast(spot.name, '자리에서 일어났습니다.');
      }
      checkInteractions();
      return;
    }
    if (spot.kind === 'meeting') {
      const title = world.nextMeetingSlide();
      playBell();
      world.celebrate('meeting_slide', self.x, self.north, self.floor);
      showToast('회의실 프레젠테이션 전환', `현재 슬라이드: ${title} (테이블 의자에서 E 키로 착석 가능!)`);
      return;
    }
    if (spot.kind === 'supermarket') {
      marketSamples += 1;
      playNotes([523.25, 659.25, 783.99, 1046.5], 'sine', 0.05, 0.5);
      world.celebrate('supermarket_chime', self.x, self.north, self.floor);
      showToast(spot.name, `띠링! 갓 구운 판 데 무에르토와 마리골드 장바구니 #${marketSamples} 결제 완료!`);
      checkInteractions();
      return;
    }
    if (spot.kind === 'fitness') {
      gymReps += 1;
      const milestone = gymReps % 3 === 0;
      if (milestone) world.celebrate('concert_finale', self.x, self.north, self.floor);
      showToast(`Plaza Fit · ${gymReps}회 완료!`, milestone ? '대단해요! 밤하늘에 축하 불꽃놀이가 터집니다!' : '활력 충전 중 — 3회마다 축하 불꽃놀이!');
      checkInteractions();
      return;
    }
    if (spot.kind === 'shop' || spot.kind === 'concert') {
      playNotes([293.66, 369.99, 440.0, 587.33, 739.99]);
      world.celebrate('concert_finale', self.x, self.north, self.floor);
      showToast(spot.name, '화려한 마리아치 기타 선율과 함께 밤하늘에 불꽃이 피어납니다!');
      return;
    }
    if (spot.kind === 'shrine') {
      candlesLit += 1;
      playNotes([261.63, 329.63, 392.0, 523.25]);
      world.celebrate('shrine_lanterns', self.x, self.north, self.floor);
      showToast(spot.name, `추억의 촛불 #${candlesLit}을 밝혔습니다. 황금 풍등이 밤하늘로 떠오릅니다.`);
      checkInteractions();
      return;
    }
    if (spot.kind === 'cave') {
      playNotes([392.0, 493.88, 587.33, 783.99], 'sine', 0.08, 1.1);
      world.celebrate('crystal_shimmer', self.x, self.north, self.floor);
      showToast(spot.name, '발광 수정들이 청록빛과 보랏빛으로 신비롭게 공명합니다!');
      return;
    }
    if (spot.kind === 'station') {
      playBell();
      world.celebrate('station_bell', self.x, self.north, self.floor);
      showToast(spot.name, '출발 종소리! 플랫폼 가까이 다가가 E 키로 트램에 탑승해 보세요.');
      return;
    }
    world.celebrate(spot.event, self.x, self.north, self.floor);
    showToast(spot.name, spot.subtitle);
  }
}

function drawMap() {
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  const footprints = new Map();
  for (const [, x0, x1, n0, n1, floor, end = floor] of walks) {
    west = Math.min(west, x0);
    east = Math.max(east, x1);
    south = Math.min(south, n0);
    north = Math.max(north, n1);
    const outline = `M${x0},${n0}H${x1}V${n1}H${x0}Z`;
    const raised = Math.max(floor, end) > 2.7;
    if (raised || !footprints.has(outline)) footprints.set(outline, raised);
  }
  for (const [, ax, ay, bx, by, cx, cy, dx, dy, h0, h1 = h0] of quads) {
    west = Math.min(west, ax, bx, cx, dx);
    east = Math.max(east, ax, bx, cx, dx);
    south = Math.min(south, ay, by, cy, dy);
    north = Math.max(north, ay, by, cy, dy);
    const outline = `M${ax},${ay}L${bx},${by}L${cx},${cy}L${dx},${dy}Z`;
    const raised = Math.max(h0, h1) > 2.7;
    if (raised || !footprints.has(outline)) footprints.set(outline, raised);
  }
  const street = [];
  const raised = [];
  for (const [outline, high] of footprints) (high ? raised : street).push(outline);
  const regions = get('map-regions');
  for (const [outlines, classes] of [[street, 'walk-route'], [raised, 'walk-route high-route']]) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', outlines.join(''));
    path.setAttribute('class', classes);
    regions.append(path);
  }
  // Draw golden Trolley Loop & glowing Cable Car routes right on the minimap!
  if (transit.trolley?.points?.length) {
    const pts = transit.trolley.points;
    const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0]},${p[1]}`).join('') + 'Z';
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    path.setAttribute('class', 'transit-route');
    regions.append(path);
  }
  for (const line of transit.cablecars ?? []) {
    if (!line.points?.length) continue;
    const d = line.points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0]},${p[1]}`).join('');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    path.setAttribute('class', 'cable-route');
    regions.append(path);
  }
  get('district-plan').setAttribute('viewBox', `${west - 10} ${-north - 10} ${east - west + 20} ${north - south + 20}`);
}
drawMap();

function visitorRow(player, own) {
  const item = document.createElement('li');
  const dot = document.createElement('span');
  dot.className = 'roster-dot';
  dot.style.setProperty('--avatar-color', player.color);
  item.append(dot, `${player.name}${own ? ' (you)' : ''}`);
  return item;
}

function updatePresence() {
  presence.textContent = String(1 + others.size);
  presenceLabel.textContent = others.size ? 'visitors' : 'visitor';
  roster.replaceChildren(visitorRow(self, true), ...Array.from(others.values(), p => visitorRow(p, false)));
}

function updatePlace() {
  const { x, north, floor } = self;
  if (riding) {
    const label = riding.vehicle.name;
    if (place !== label) {
      place = label;
      locationLabel.textContent = label;
      routeName.textContent = riding.kind === 'trolley' ? 'Tranvía · 코코 트램 탑승 중' : 'Teleférico · 케이블카 탑승 중';
    }
  } else {
    const area = regionAt(x, north, floor)?.[0];
    if (area && place !== area) {
      place = area;
      locationLabel.textContent = area;
      routeName.textContent = captions[area] ?? area;
    }
  }
  const easting = x.toFixed(2);
  const northing = north.toFixed(2);
  mapMarker.setAttribute('cx', easting);
  mapMarker.setAttribute('cy', northing);
  mapAim.setAttribute('transform', `translate(${easting} ${northing}) rotate(${(-self.angle * 180 / Math.PI).toFixed(1)})`);
  checkInteractions();
}

function setChatOpen(open) {
  chatBody.hidden = !open;
  chatToggle.textContent = open ? '−' : '+';
  chatToggle.setAttribute('aria-expanded', String(open));
  chatToggle.setAttribute('aria-label', open ? 'Hide chat' : 'Show chat');
}

function say({ name, color, text }) {
  const line = document.createElement('li');
  const author = document.createElement('strong');
  author.textContent = name;
  author.style.setProperty('--avatar-color', color);
  line.append(author, ': ', text);
  chatLog.append(line);
  if (chatLog.childElementCount > 80) chatLog.firstElementChild.remove();
  chatEmpty.hidden = true;
  chatLog.scrollTop = chatLog.scrollHeight;
}

function arrive(packet) {
  self = packet.self;
  for (const player of packet.players) {
    others.set(player.id, player);
    world.add(player);
  }
  updatePresence();
  updatePlace();
  setChatOpen(!coarsePointer.matches);
  arrival.hidden = true;
  hud.hidden = false;
  document.body.classList.add('in-world');
  window.scrollTo(0, 0);
  hudTitle.focus({ preventScroll: true });
}

function showMic(state, message = '') {
  micButton.dataset.state = state;
  micButton.setAttribute('aria-pressed', String(state === 'on'));
  micLabel.textContent = state === 'pending' ? 'Mic…' : state === 'on' ? 'Mic on' : 'Mic off';
  micStatus.textContent = message;
  if (state === 'on') {
    if (voice && savedMicDeviceId && !voice.inputDeviceId) {
      savedMicDeviceId = '';
      writeStorage(AUDIO_STORAGE_KEYS.micDeviceId, '');
    }
    void refreshMicDevices();
  }
}

function returnToLanding(message) {
  clearInput();
  releaseLook();
  cocoAudio.suspend();
  voice?.close();
  voice = undefined;
  socket = undefined;
  self = undefined;
  place = undefined;
  activeAction = null;
  actionCandidates = [];
  activeActionIndex = -1;
  manualSelectionId = null;
  manualSelectionOrigin = null;
  lastPromptKey = '';
  lastEtaText = '';
  lastRideMoveHintAt = -Infinity;
  riding = null;
  sitting = false;
  discoveredSpots.clear();
  triggeredEvents.clear();
  eventCooldowns.clear();
  clearTimeout(toastTimer);
  eventToast.hidden = true;
  promptBar.hidden = true;
  spotAction.hidden = true;
  spotCycle.hidden = true;
  transitEta.hidden = true;
  dirty = false;
  lastMessage = -Infinity;
  lastMove = 0;
  others.clear();
  roster.replaceChildren();
  roster.parentElement.open = false;
  audioSettings.open = false;
  chatInput.value = '';
  chatLog.replaceChildren();
  chatEmpty.hidden = false;
  world.clear();
  hud.hidden = true;
  arrival.hidden = false;
  document.body.classList.remove('in-world');
  entryButton.disabled = false;
  entryStatus.textContent = message;
  visitorName.focus({ preventScroll: true });
}

get('join-form').addEventListener('submit', event => {
  event.preventDefault();
  const name = visitorName.value.trim();
  if (!name || socket || entryButton.disabled) return;
  cocoAudio.unlock();
  entryButton.disabled = true;
  entryStatus.textContent = 'Opening the arrival gate…';
  const connection = new WebSocket(new URL('/room', window.location.href).href.replace(/^http/, 'ws'));
  connection.binaryType = 'arraybuffer';
  socket = connection;
  voice = createVoice(connection, showMic);
  voice.setVolume(voiceVolume);
  if (savedMicDeviceId) void voice.setInputDevice(savedMicDeviceId);
  void refreshMicDevices();
  connection.addEventListener('open', () => connection.send(JSON.stringify({ type: 'join', name })));
  connection.addEventListener('close', () => {
    if (connection === socket) returnToLanding(self ? 'Connection lost. Cross again to rejoin.' : 'The local district could not be reached. Try again.');
  });
  connection.addEventListener('message', event => {
    if (connection !== socket) return;
    if (event.data instanceof ArrayBuffer) {
      voice.receive(event.data);
      return;
    }
    const packet = JSON.parse(event.data);
    switch (packet.type) {
      case 'welcome':
        arrive(packet);
        break;
      case 'error':
        connection.close();
        returnToLanding(packet.message);
        break;
      case 'join':
        others.set(packet.player.id, packet.player);
        world.add(packet.player);
        updatePresence();
        break;
      case 'move':
        world.update(packet);
        break;
      case 'leave':
        voice.forget(packet.id);
        others.delete(packet.id);
        world.remove(packet.id);
        updatePresence();
        break;
      case 'position':
        self.x = packet.x;
        self.north = packet.north;
        self.floor = packet.floor;
        updatePlace();
        break;
      case 'chat':
        say(packet);
        break;
    }
  });
});

micButton.addEventListener('click', () => void voice?.toggle());
audioButton.addEventListener('click', () => {
  cocoAudio.toggleMute();
  updateAudioButton();
});
audioSettings.addEventListener('toggle', () => {
  if (audioSettings.open) void refreshMicDevices();
});
musicVolumeInput.addEventListener('input', () => {
  const level = cocoAudio.setMusicVolume(Number(musicVolumeInput.value) / 100);
  const pct = Math.round(level * 100);
  musicVolumeValue.textContent = `${pct}%`;
  writeStorage(AUDIO_STORAGE_KEYS.musicVolume, String(level));
});
voiceVolumeInput.addEventListener('input', () => {
  const num = Number(voiceVolumeInput.value) / 100;
  voiceVolume = Number.isFinite(num) ? Math.max(0, Math.min(1, num)) : voiceVolume;
  voice?.setVolume(voiceVolume);
  const pct = Math.round(voiceVolume * 100);
  voiceVolumeValue.textContent = `${pct}%`;
  writeStorage(AUDIO_STORAGE_KEYS.voiceVolume, String(voiceVolume));
});
micDeviceSelect.addEventListener('change', () => {
  savedMicDeviceId = micDeviceSelect.value;
  writeStorage(AUDIO_STORAGE_KEYS.micDeviceId, savedMicDeviceId);
  void voice?.setInputDevice(savedMicDeviceId);
});
navigator.mediaDevices?.addEventListener?.('devicechange', () => {
  void refreshMicDevices();
});

get('leave').addEventListener('click', () => {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'leave' }));
  socket?.close(1000);
  returnToLanding('You left the district. Cross again any time.');
});

get('chat-form').addEventListener('submit', event => {
  event.preventDefault();
  const text = chatInput.value.trim();
  const now = performance.now();
  if (!text || socket?.readyState !== WebSocket.OPEN || now - lastMessage < 430) return;
  lastMessage = now;
  socket.send(JSON.stringify({ type: 'chat', text }));
  chatInput.value = '';
});
chatToggle.addEventListener('click', () => setChatOpen(chatBody.hidden));
spotAction.addEventListener('click', triggerInteraction);
spotCycle.addEventListener('click', () => cycleAction(1));

window.addEventListener('wheel', event => {
  if (!self || riding || actionCandidates.length < 2) return;
  if (event.target instanceof Node && chatLog.contains(event.target)) return;
  const now = performance.now();
  if (now - lastWheelCycle < 120) return;
  if (Math.abs(event.deltaY) < 4) return;
  lastWheelCycle = now;
  cycleAction(event.deltaY > 0 ? 1 : -1);
}, { passive: true });

window.addEventListener('keydown', event => {
  if (!self) return;
  if (event.key === 'Escape') {
    if (document.activeElement === chatInput) chatInput.blur();
    audioSettings.open = false;
    releaseLook();
    return;
  }
  if (
    event.target instanceof HTMLInputElement
    || event.target instanceof HTMLSelectElement
    || event.target instanceof HTMLTextAreaElement
  ) return;
  if (event.code === 'Tab' && !riding && actionCandidates.length >= 2) {
    event.preventDefault();
    cycleAction(event.shiftKey ? -1 : 1);
    return;
  }
  if (event.code === 'KeyM' && !event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault();
    void voice?.toggle();
    return;
  }
  if (event.code === 'KeyE' && activeAction) {
    event.preventDefault();
    triggerInteraction();
    return;
  }
  if (event.key === 'Enter' && (event.target === document.body || event.target === canvas || event.target === hudTitle)) {
    event.preventDefault();
    setChatOpen(true);
    chatInput.focus();
  }
  if (!walkKeys.has(event.code)) return;
  event.preventDefault();
  keys.add(event.code);
});
window.addEventListener('keyup', event => keys.delete(event.code));
window.addEventListener('blur', clearInput);
window.addEventListener('resize', releaseStick);
chatInput.addEventListener('focus', clearInput);
document.addEventListener('visibilitychange', () => { if (document.hidden) clearInput(); });

function clearInput() {
  keys.clear();
  releaseStick();
  releaseLook();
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
  stick.speed = travel <= deadZone ? 0 : WALK_SPEED + (RUN_SPEED - WALK_SPEED) * (travel - deadZone) / (1 - deadZone);
  stick.angle = Math.atan2(dx, -dy);
}

function releaseStick() {
  if (!stick) return;
  const { id } = stick;
  stick = undefined;
  joystickThumb.style.translate = '';
  if (joystick.hasPointerCapture(id)) joystick.releasePointerCapture(id);
}

joystick.addEventListener('pointerdown', event => {
  if (!self || stick || event.button !== 0 || event.pointerType === 'mouse') return;
  event.preventDefault();
  if (document.activeElement === chatInput) chatInput.blur();
  const rect = joystick.getBoundingClientRect();
  joystick.setPointerCapture(event.pointerId);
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
  joystick.addEventListener(type, event => { if (stick?.id === event.pointerId) releaseStick(); });
}

function releaseLook() {
  if (drag) {
    const { id } = drag;
    drag = undefined;
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  }
  if (document.pointerLockElement === canvas) document.exitPointerLock();
}

function aim(dx, dy) {
  world.look(dx, dy);
  if (self.angle !== world.yaw) {
    self.angle = world.yaw;
    dirty = true;
    checkInteractions();
  }
}

canvas.addEventListener('pointerdown', event => {
  if (!self || drag || event.button !== 0 || document.pointerLockElement === canvas) return;
  if (document.activeElement === chatInput) chatInput.blur();
  canvas.setPointerCapture(event.pointerId);
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
  if (event.pointerType === 'mouse') {
    canvas.requestPointerLock?.()?.catch(() => {});
  }
});
document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === canvas;
  if (locked) drag = undefined;
  lookHint.textContent = locked ? 'Mouse look · Esc releases cursor' : 'Click or drag to look';
});
document.addEventListener('mousemove', event => {
  if (self && document.pointerLockElement === canvas) aim(event.movementX, event.movementY);
});
canvas.addEventListener('pointermove', event => {
  if (!self || drag?.id !== event.pointerId || document.pointerLockElement === canvas) return;
  aim(event.clientX - drag.x, event.clientY - drag.y);
  drag.x = event.clientX;
  drag.y = event.clientY;
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => { if (drag?.id === event.pointerId) drag = undefined; });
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
    const rideForward = Number(keys.has('KeyW') || keys.has('ArrowUp')) - Number(keys.has('KeyS') || keys.has('ArrowDown'));
    const rideRight = Number(keys.has('KeyD') || keys.has('ArrowRight')) - Number(keys.has('KeyA') || keys.has('ArrowLeft'));
    if ((rideForward || rideRight || stick?.speed > 0) && time - lastRideMoveHintAt >= 3500) {
      lastRideMoveHintAt = time;
      if (pose.nearStation) {
        showToast('At platform · 승강장 정차 중', `Press [E] to disembark at ${pose.nearStation.name}.`);
      } else if (riding.stopRequested) {
        const nextName = pose.nextStation?.name ?? 'the next station';
        showToast('Stop requested · 하차 예약됨', `You will disembark automatically at ${nextName}.`);
      } else {
        const nextName = pose.nextStation?.name ?? 'the next station';
        showToast('Riding transit · 탑승 중', `Press [E] to request a stop at ${nextName}.`);
      }
    }

    if (time - lastMove >= 75) {
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({
          type: 'transit',
          mode: 'ride',
          x: self.x,
          north: self.north,
          floor: self.floor,
          angle: self.angle,
        }));
      }
      lastMove = time;
      updatePlace();
    }
    return;
  }

  const forward = Number(keys.has('KeyW') || keys.has('ArrowUp')) - Number(keys.has('KeyS') || keys.has('ArrowDown'));
  const right = Number(keys.has('KeyD') || keys.has('ArrowRight')) - Number(keys.has('KeyA') || keys.has('ArrowLeft'));
  if (dt && (forward || right || stick?.speed)) {
    if (sitting) {
      sitting = false;
      world.setSitting(false);
    }
    const usingStick = stick?.speed > 0;
    const angle = world.yaw + (usingStick ? stick.angle : Math.atan2(right, forward));
    const speed = usingStick ? stick.speed : keys.has('ShiftLeft') || keys.has('ShiftRight') ? RUN_SPEED : WALK_SPEED;
    const distance = dt * speed;
    const { x, north, floor } = self;
    let x1 = x + Math.sin(angle) * distance;
    let n1 = north + Math.cos(angle) * distance;
    let nextFloor = moveFloor(x, north, x1, n1, floor);
    if (nextFloor === undefined && x !== x1 && north !== n1) {
      nextFloor = moveFloor(x, north, x1, north, floor);
      if (nextFloor !== undefined) n1 = north;
      else {
        x1 = x;
        nextFloor = moveFloor(x, north, x, n1, floor);
      }
    }
    if (nextFloor !== undefined) {
      const moved = Math.hypot(x1 - x, n1 - north);
      const isRunning = speed > WALK_SPEED + 0.6;
      self.x = x1;
      self.north = n1;
      self.floor = nextFloor;
      dirty = true;
      cocoAudio.stepMovement(moved, place, isRunning);
    }
  }
  if (dirty && time - lastMove >= 55 && socket?.readyState === WebSocket.OPEN) {
    const { x, north, angle } = self;
    socket.send(JSON.stringify({ type: 'move', x, north, angle }));
    dirty = false;
    lastMove = time;
    updatePlace();
  }
}

let previous;
let started;
function tick(time) {
  started ??= time;
  const dt = Math.min((time - (previous ?? time)) / 1_000, 0.05);
  previous = time;
  if (self) {
    walk(dt, time);
    if (time - lastInteractionCheck >= 150) {
      lastInteractionCheck = time;
      checkInteractions();
    }
  }
  world.frame((time - started) / 1_000, dt, self);
  if (self) {
    cocoAudio.update(
      dt,
      { x: self.x, north: self.north, floor: self.floor, yaw: world.yaw },
      world.npcs.getAgents(),
    );
  }
  requestAnimationFrame(tick);
}

async function openDistrict() {
  let pendingCity;
  try {
    pendingCity = preloadCity();
    world = createWorld(canvas, names);
    world.onStationChime((tr, st) => {
      if (self && Math.hypot(self.x - st.platform[0], self.north - st.platform[1]) < 32) {
        playBell();
        if (riding?.vehicle === tr && !riding.stopRequested) {
          showToast(`${st.name} 도착!`, '내리시려면 E 키를 누르세요 (6초 후 출발합니다).');
        }
      }
    });
    await world.load(pendingCity);
    requestAnimationFrame(tick);
    entryButton.disabled = false;
    entryStatus.textContent = '4x Coco Wonderland · Up to 24 visitors';
  } catch (error) {
    pendingCity?.dispose();
    console.error('Could not load the city:', error);
    entryStatus.textContent = 'The city could not be rendered. Use a WebGL 2 browser and reload this page.';
  }
}
void openDistrict();
