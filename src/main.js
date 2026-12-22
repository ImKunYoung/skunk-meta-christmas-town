import './style.css';
import { createCocoAudio } from './audio.js';
import { createVoice } from './voice.js';
import { createWorld } from './world.js';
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
const entryStatus = get('entry-status');
const entryProgress = get('entry-progress');
const entryProgressBar = get('entry-progress-bar');
const entryProgressMeta = get('entry-progress-meta');
const retryLoadButton = get('retry-load');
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
const chatForm = get('chat-form');
const chatInput = get('chat-input');
const chatSubmit = chatForm.querySelector('button[type="submit"]');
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
const eventToast = get('event-toast');
const spotAction = get('spot-action');
const reconnectBanner = get('reconnect-banner');
const reconnectStatus = get('reconnect-status');
const reconnectRetryButton = get('reconnect-retry');
const reconnectLeaveButton = get('reconnect-leave');
const webglNotice = get('webgl-notice');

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

const cocoAudio = createCocoAudio();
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
let riding = null; // { kind: 'trolley' | 'cablecar', vehicle }
let sitting = false;
let gymReps = 0;
let candlesLit = 0;
let marketSamples = 0;
let toastTimer;
let sessionName = '';
let resumeToken = null;
let reconnectTimer = null;
let reconnectAttempt = 0;
let manualLeave = false;
let rafId = null;
let renderActive = false;
let renderPaused = false;
let worldLoaded = false;
let loadingDistrict = false;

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

function showToast(title, detail) {
  eventToast.replaceChildren();
  const strong = document.createElement('strong');
  strong.textContent = `✦ ${title}`;
  eventToast.append(strong, detail ? ` — ${detail}` : '');
  eventToast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { eventToast.hidden = true; }, 4800);
}

function setPrompt(action) {
  activeAction = action;
  if (!action) {
    spotAction.hidden = true;
    return;
  }
  spotAction.replaceChildren();
  const kbd = document.createElement('kbd');
  kbd.textContent = 'E';
  spotAction.append(kbd, document.createTextNode(action.label));
  spotAction.hidden = false;
}

function checkInteractions() {
  if (!self) return;
  const { x, north, floor } = self;

  // 1. If currently riding a Trolley or Cable Car!
  if (riding) {
    const pose = world.transit.getRiderPose(riding);
    const label = pose.nearStation
      ? `Disembark at ${pose.nearStation.name}`
      : `Exit ${riding.kind === 'trolley' ? 'Trolley' : 'Cable Car'} (Nearest Station)`;
    setPrompt({ type: 'disembark', label });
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

  // 3. Check first-time Landmark Spot discovery
  let nearestSpot = null;
  let spotDist = Infinity;
  for (const s of spots) {
    const d = Math.hypot(x - s.x, north - s.north);
    if (d <= s.radius && Math.abs(floor - s.floor) <= 2.4 && d < spotDist) {
      spotDist = d;
      nearestSpot = s;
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

  // 4. Priority for [E] Prompt: Sit Stand-Up -> Transit Boarding -> Bench Seat -> Talk to NPC -> Spot Action!
  if (sitting) {
    setPrompt({ type: 'stand', label: 'Stand up' });
    return;
  }

  const boardable = world.transit.nearestBoardable(x, north, floor);
  if (boardable) {
    setPrompt({ type: 'board', boardable, label: boardable.label });
    return;
  }

  // Nearest Sit-able Bench or Conference Table Chair (108 seats city-wide!)
  let nearBench = null;
  let benchDist = 2.45;
  for (const b of benches) {
    const d = Math.hypot(x - b.x, north - b.north);
    if (d <= benchDist && Math.abs(floor - b.floor) <= 1.4) {
      benchDist = d;
      nearBench = b;
    }
  }
  if (nearBench) {
    setPrompt({ type: 'bench', bench: nearBench, label: `${nearBench.label} · ${nearBench.name}` });
    return;
  }

  // Nearest Coco Skeleton NPC
  const npc = world.npcs.nearestNpc(x, north, floor, 3.6);
  if (npc) {
    setPrompt({ type: 'npc', npc, label: `Talk to ${npc.def.name} (${npc.def.role})` });
    return;
  }

  // Nearest Interactive Spot Action
  if (nearestSpot) {
    let label = nearestSpot.action;
    if (nearestSpot.kind === 'fitness' && gymReps > 0) label = `${nearestSpot.action} (${gymReps} reps)`;
    else if (nearestSpot.kind === 'shrine' && candlesLit > 0) label = `${nearestSpot.action} (${candlesLit} lit)`;
    else if (nearestSpot.kind === 'supermarket' && marketSamples > 0) label = `${nearestSpot.action} (${marketSamples})`;
    setPrompt({ type: 'spot', spot: nearestSpot, label });
    return;
  }

  setPrompt(null);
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
    riding = { kind: b.kind, vehicle: b.vehicle };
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
    riding = null;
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

function setChatEnabled(enabled) {
  chatInput.disabled = !enabled;
  chatSubmit.disabled = !enabled;
  chatInput.placeholder = enabled ? 'Write a message…' : 'Reconnecting…';
}

function clearReconnectTimer() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function showReconnectBanner(visible, message = '', { retryDisabled = false } = {}) {
  reconnectBanner.hidden = !visible;
  if (visible) {
    reconnectStatus.textContent = message;
    reconnectRetryButton.disabled = retryDisabled;
  }
}

function arrive(packet) {
  const wasInWorld = Boolean(self);
  resumeToken = packet.resumeToken ?? null;
  clearReconnectTimer();
  reconnectAttempt = 0;
  showReconnectBanner(false);
  setChatEnabled(true);

  if (wasInWorld) {
    for (const id of others.keys()) {
      voice?.forget(id);
      world.remove(id);
    }
    others.clear();
    if (riding) riding = null;
  }

  self = packet.self;
  for (const player of packet.players) {
    others.set(player.id, player);
    world.add(player);
  }
  updatePresence();
  updatePlace();
  if (wasInWorld) {
    showToast('Reconnected', packet.resumed ? 'Restored your place in the city.' : 'Back in the district.');
  } else {
    setChatOpen(!coarsePointer.matches);
    arrival.hidden = true;
    hud.hidden = false;
    document.body.classList.add('in-world');
    window.scrollTo(0, 0);
  }
}

function showMic(state, message = '') {
  micButton.dataset.state = state;
  micButton.setAttribute('aria-pressed', String(state === 'on'));
  micLabel.textContent = state === 'pending' ? 'Mic…' : state === 'on' ? 'Mic on' : 'Mic off';
  micStatus.textContent = message;
}

function returnToLanding(message) {
  clearInput();
  releaseLook();
  clearReconnectTimer();
  reconnectAttempt = 0;
  resumeToken = null;
  sessionName = '';
  showReconnectBanner(false);
  setChatEnabled(true);
  voice?.close();
  voice = undefined;
  socket = undefined;
  self = undefined;
  place = undefined;
  activeAction = null;
  riding = null;
  sitting = false;
  discoveredSpots.clear();
  triggeredEvents.clear();
  eventCooldowns.clear();
  clearTimeout(toastTimer);
  eventToast.hidden = true;
  spotAction.hidden = true;
  dirty = false;
  lastMessage = -Infinity;
  lastMove = 0;
  others.clear();
  roster.replaceChildren();
  roster.parentElement.open = false;
  chatInput.value = '';
  chatLog.replaceChildren();
  chatEmpty.hidden = false;
  world.clear();
  hud.hidden = true;
  arrival.hidden = false;
  document.body.classList.remove('in-world');
  entryButton.disabled = !worldLoaded;
  entryStatus.classList.remove('is-error');
  entryStatus.textContent = message;
  visitorName.focus({ preventScroll: true });
}

function leaveDistrict(message) {
  manualLeave = true;
  clearReconnectTimer();
  resumeToken = null;
  sessionName = '';
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'leave' }));
  const activeSocket = socket;
  socket = undefined;
  activeSocket?.close(1000);
  returnToLanding(message);
  manualLeave = false;
}

function scheduleReconnect(reason = 'Connection interrupted.') {
  clearReconnectTimer();
  const delayMs = Math.min(15_000, 1_000 * (2 ** reconnectAttempt));
  const seconds = Math.max(1, Math.ceil(delayMs / 1_000));
  reconnectAttempt += 1;
  setChatEnabled(false);
  showReconnectBanner(true, `${reason} Reconnecting in ${seconds}s…`, { retryDisabled: false });
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (!self || manualLeave) return;
    connectRoom({ reconnecting: true });
  }, delayMs);
}

function connectRoom({ reconnecting = false } = {}) {
  if (!sessionName || socket) return;
  clearReconnectTimer();
  if (reconnecting) {
    setChatEnabled(false);
    showReconnectBanner(true, 'Reconnecting to the district…', { retryDisabled: true });
  } else {
    entryButton.disabled = true;
    entryStatus.classList.remove('is-error');
    entryStatus.textContent = 'Opening the arrival gate…';
  }
  const connection = new WebSocket(new URL('/room', window.location.href).href.replace(/^http/, 'ws'));
  connection.binaryType = 'arraybuffer';
  socket = connection;
  voice = createVoice(connection, showMic);
  connection.addEventListener('open', () => {
    if (connection !== socket) return;
    const payload = resumeToken
      ? { type: 'join', name: sessionName, resumeToken }
      : { type: 'join', name: sessionName };
    connection.send(JSON.stringify(payload));
  });
  connection.addEventListener('close', () => {
    if (connection !== socket) return;
    socket = undefined;
    voice?.close();
    voice = undefined;
    if (manualLeave) {
      manualLeave = false;
      return;
    }
    if (!self) {
      returnToLanding('The local district could not be reached. Try again.');
      return;
    }
    scheduleReconnect('Connection interrupted.');
  });
  connection.addEventListener('message', event => {
    if (connection !== socket) return;
    if (event.data instanceof ArrayBuffer) {
      voice?.receive(event.data);
      return;
    }
    const packet = JSON.parse(event.data);
    switch (packet.type) {
      case 'welcome':
        arrive(packet);
        break;
      case 'error':
        if (!self) {
          manualLeave = true;
          connection.close();
          returnToLanding(packet.message);
          manualLeave = false;
        } else {
          connection.close();
          scheduleReconnect(packet.message || 'Could not reconnect.');
        }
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
        voice?.forget(packet.id);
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
}

get('join-form').addEventListener('submit', event => {
  event.preventDefault();
  cocoAudio.unlock();
  const name = visitorName.value.trim();
  if (!name || socket || entryButton.disabled) return;
  manualLeave = false;
  sessionName = name;
  resumeToken = null;
  reconnectAttempt = 0;
  connectRoom({ reconnecting: false });
});

micButton.addEventListener('click', () => void voice?.toggle());
audioButton.addEventListener('click', () => {
  cocoAudio.toggleMute();
  updateAudioButton();
});
window.addEventListener('pointerdown', () => cocoAudio.unlock(), { passive: true });
window.addEventListener('keydown', () => cocoAudio.unlock(), { passive: true });

get('leave').addEventListener('click', () => {
  leaveDistrict('You left the district. Cross again any time.');
});

reconnectRetryButton.addEventListener('click', () => {
  if (!self || socket) return;
  reconnectAttempt = 0;
  connectRoom({ reconnecting: true });
});

reconnectLeaveButton.addEventListener('click', () => {
  leaveDistrict('Returned to the bridge. Cross again any time.');
});

window.addEventListener('online', () => {
  if (self && !socket && !manualLeave && !reconnectBanner.hidden) {
    reconnectAttempt = 0;
    connectRoom({ reconnecting: true });
  }
});

chatForm.addEventListener('submit', event => {
  event.preventDefault();
  const text = chatInput.value.trim();
  const now = performance.now();
  if (!text || chatInput.disabled || socket?.readyState !== WebSocket.OPEN || now - lastMessage < 430) return;
  lastMessage = now;
  socket.send(JSON.stringify({ type: 'chat', text }));
  chatInput.value = '';
});
chatToggle.addEventListener('click', () => setChatOpen(chatBody.hidden));
spotAction.addEventListener('click', triggerInteraction);

window.addEventListener('keydown', event => {
  if (!self) return;
  if (event.key === 'Escape') {
    if (document.activeElement === chatInput) chatInput.blur();
    releaseLook();
    return;
  }
  if (event.target instanceof HTMLInputElement) return;
  if (event.code === 'KeyE' && activeAction) {
    event.preventDefault();
    triggerInteraction();
    return;
  }
  if (event.key === 'Enter' && (event.target === document.body || event.target === canvas)) {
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
  rafId = null;
  if (renderPaused) return;
  started ??= time;
  const dt = Math.min((time - (previous ?? time)) / 1_000, 0.05);
  previous = time;
  if (self) walk(dt, time);
  world.frame((time - started) / 1_000, dt, self);
  cocoAudio.update(
    dt,
    self ? { x: self.x, north: self.north, floor: self.floor, yaw: world.yaw } : { x: 0, north: 0, floor: 2, yaw: 0 },
    world.npcs.getAgents(),
  );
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
  webglNotice.hidden = false;
}

function resumeRenderLoop() {
  renderPaused = false;
  webglNotice.hidden = true;
  startRenderLoop();
}

function formatMegabytes(bytes) {
  return (bytes / (1024 * 1024)).toFixed(1);
}

function updateLoadProgress(progress) {
  entryStatus.classList.remove('is-error');
  retryLoadButton.hidden = true;
  if (progress.stage === 'download') {
    const ratio = Math.max(0, Math.min(1, progress.ratio ?? 0));
    const pct = Math.round(ratio * 90);
    entryStatus.textContent = 'Downloading city…';
    entryProgressMeta.textContent = `${pct}% · ${formatMegabytes(progress.loaded ?? 0)} / ${formatMegabytes(progress.total ?? 6_110_976)} MB`;
    entryProgressMeta.hidden = false;
    entryProgress.hidden = false;
    entryProgress.setAttribute('aria-valuenow', String(pct));
    entryProgressBar.style.width = `${pct}%`;
  } else if (progress.stage === 'optimize') {
    const pct = 92;
    entryStatus.textContent = 'Optimizing instances…';
    entryProgressMeta.textContent = `${pct}%`;
    entryProgressMeta.hidden = false;
    entryProgress.hidden = false;
    entryProgress.setAttribute('aria-valuenow', String(pct));
    entryProgressBar.style.width = `${pct}%`;
  } else if (progress.stage === 'compile') {
    const pct = 97;
    entryStatus.textContent = 'Compiling shaders…';
    entryProgressMeta.textContent = `${pct}%`;
    entryProgressMeta.hidden = false;
    entryProgress.hidden = false;
    entryProgress.setAttribute('aria-valuenow', String(pct));
    entryProgressBar.style.width = `${pct}%`;
  } else if (progress.stage === 'ready') {
    entryProgress.setAttribute('aria-valuenow', '100');
    entryProgressBar.style.width = '100%';
    entryProgress.hidden = true;
    entryProgressMeta.hidden = true;
    entryStatus.textContent = '4x Coco Wonderland · Up to 24 visitors';
  }
}

function classifyStartupError(error, phase) {
  if (phase === 'webgl') {
    return {
      retryable: false,
      message: 'The city could not be rendered. Use a WebGL 2 browser and reload this page.',
    };
  }
  const detail = `${error?.name ?? ''} ${error?.message ?? ''}`.toLowerCase();
  if (detail.includes('webgl')) {
    return {
      retryable: false,
      message: 'The city could not be rendered. Use a WebGL 2 browser and reload this page.',
    };
  }
  if (detail.includes('draco') || detail.includes('wasm') || detail.includes('webassembly') || detail.includes('decode')) {
    return {
      retryable: true,
      message: 'Could not decode the city model. Check your connection and try again.',
    };
  }
  if (
    error instanceof TypeError
    || error instanceof ProgressEvent
    || detail.includes('fetch')
    || detail.includes('network')
    || detail.includes('http')
    || detail.includes('status')
    || detail.includes('load')
    || detail.includes('abort')
    || detail.includes('timeout')
  ) {
    return {
      retryable: true,
      message: 'Could not download the city over the network. Check your connection and try again.',
    };
  }
  return {
    retryable: true,
    message: 'Could not load the city right now. Try again in a moment.',
  };
}

async function openDistrict() {
  if (loadingDistrict || worldLoaded) return;
  loadingDistrict = true;
  let phase = 'webgl';
  retryLoadButton.hidden = true;
  entryButton.disabled = true;
  entryStatus.classList.remove('is-error');
  try {
    if (!world) {
      world = createWorld(canvas, names, {
        onContextLost: pauseRenderLoop,
        onContextRestored: resumeRenderLoop,
      });
      world.onStationChime((tr, st) => {
        if (self && Math.hypot(self.x - st.platform[0], self.north - st.platform[1]) < 32) {
          playBell();
          if (riding?.vehicle === tr) {
            showToast(`${st.name} 도착!`, '내리시려면 E 키를 누르세요 (6초 후 출발합니다).');
          }
        }
      });
    }
    phase = 'load';
    await world.load(updateLoadProgress);
    worldLoaded = true;
    renderActive = true;
    startRenderLoop();
    entryButton.disabled = false;
  } catch (error) {
    console.error('Could not load the city:', error);
    const classified = classifyStartupError(error, phase);
    entryProgress.hidden = true;
    entryProgressMeta.hidden = true;
    entryStatus.classList.add('is-error');
    entryStatus.textContent = classified.message;
    retryLoadButton.hidden = !classified.retryable;
  } finally {
    loadingDistrict = false;
  }
}

retryLoadButton.addEventListener('click', () => {
  void openDistrict();
});

void openDistrict();
