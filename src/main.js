import './style.css';
import { createVoice } from './voice.js';
import { createWorld } from './world.js';
import { moveFloor, quads, regionAt, RUN_SPEED, spots, walks, WALK_SPEED } from '../shared/navigation.js';

const get = id => document.getElementById(id);
const canvas = get('world');
const names = get('names');
const arrival = get('arrival');
const hud = get('hud');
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
const eventToast = get('event-toast');
const spotAction = get('spot-action');
const keys = new Set();
const others = new Map();
const discovered = new Set();
const walkKeys = new Set(['ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight']);
const captions = {
  'Marigold Bridge': 'Puente de Flores',
  'Arrival Gate': 'Puerta de Llegada',
  'Lantern Street': 'Calle de las Luces',
  'Plaza of Memories': 'Plaza de los Recuerdos',
  'Belfry Walk': 'Paseo del Campanario',
  'Terrace Stair': 'Escalinata del Barrio',
  'Lantern Quarter': 'Barrio de las Luces',
  'West Gallery': 'Galería Poniente',
  'East Gallery': 'Galería Oriente',
  'Sky Stair': 'Escalera del Cielo',
  'Crown Overlook': 'Mirador de la Corona',
  'Lower City': 'Ciudad Baja',
  'Hillside Stair': 'Escalinata de la Ladera',
  'Belfry Court': 'Patio del Campanario',
  'Lantern Balcony': 'Balcón de las Luces',
  'Crown Stair': 'Escalinata de la Corona',
  'Café Marigold': 'Café Marigold · 카페',
  'Candlelit Rest Garden': 'Jardín del Descanso · 휴식 정원',
  'Mercado de Guitarras': 'Mercado · 상업 거리',
  'Paseo de las Velas': 'Paseo de las Velas · 곡선 길',
  'Plaza Fit Gym': 'Plaza Fit · 피트니스 파크',
  'Marigold Vault Tunnel': 'Túnel de Cempasúchil · 터널',
  'East Rest Lounge': 'Mirador del Descanso · 휴식 라운지',
  'Cenote Crystal Cave': 'Gruta del Cenote · 수정 동굴',
  'Sendero de los Arcos': 'Sendero de los Arcos · 아치 곡선 길',
  'Santuario de las Velas': 'Santuario · 촛불 성소',
};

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
let activeSpot;
let sitting = false;
let gymReps = 0;
let candlesLit = 0;
let toastTimer;
let audioCtx;

function playGuitarChord(notes = [293.66, 369.99, 440.0, 587.33]) {
  try {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return;
    audioCtx ??= new AudioCtor();
    if (audioCtx.state === 'suspended') void audioCtx.resume();
    const now = audioCtx.currentTime;
    notes.forEach((freq, i) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + i * 0.065);
      gain.gain.setValueAtTime(0.0001, now + i * 0.065);
      gain.gain.exponentialRampToValueAtTime(0.065, now + i * 0.065 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.065 + 0.9);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(now + i * 0.065);
      osc.stop(now + i * 0.065 + 0.95);
    });
  } catch {
    // Ignore autoplay or headless audio restrictions.
  }
}

function showToast(title, detail) {
  eventToast.replaceChildren();
  const strong = document.createElement('strong');
  strong.textContent = `✦ ${title}`;
  eventToast.append(strong, detail ? ` — ${detail}` : '');
  eventToast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { eventToast.hidden = true; }, 4400);
}

function updateSpotPrompt() {
  if (!activeSpot) {
    spotAction.hidden = true;
    return;
  }
  spotAction.replaceChildren();
  const kbd = document.createElement('kbd');
  kbd.textContent = 'E';
  let label = activeSpot.action;
  if (activeSpot.sit && sitting) label = 'Stand up';
  else if (activeSpot.kind === 'fitness' && gymReps > 0) label = `${activeSpot.action} (${gymReps} reps)`;
  else if (activeSpot.kind === 'shrine' && candlesLit > 0) label = `${activeSpot.action} (${candlesLit} lit)`;
  spotAction.append(kbd, document.createTextNode(label));
  spotAction.hidden = false;
}

function triggerSpotInteraction() {
  if (!self || !activeSpot) return;
  const spot = activeSpot;
  if (spot.sit) {
    sitting = !sitting;
    world.setSitting(sitting);
    if (sitting) {
      world.celebrate(spot.event, self.x, self.north, self.floor);
      showToast(spot.name, spot.kind === 'cafe' ? '따뜻한 Café de Olla를 마시며 쉬고 있습니다.' : '촛불과 야경을 보며 잠시 휴식 중입니다.');
    } else {
      showToast(spot.name, '자리에서 일어났습니다.');
    }
    updateSpotPrompt();
    return;
  }
  if (spot.kind === 'fitness') {
    gymReps += 1;
    const milestone = gymReps % 3 === 0;
    if (milestone) world.celebrate('festive', self.x, self.north, self.floor);
    showToast(`Plaza Fit · ${gymReps}회 완료!`, milestone ? '대단해요! 하늘에 축하 불꽃놀이가 터집니다!' : '활력 충전 중 — 3회마다 축하 불꽃놀이!');
    updateSpotPrompt();
    return;
  }
  if (spot.kind === 'shop') {
    playGuitarChord([293.66, 369.99, 440.0, 587.33, 739.99]);
    world.celebrate('festive', self.x, self.north, self.floor);
    showToast('Mercado de Guitarras', '황금 기타 선율이 울려 퍼지며 상점 거리에 불꽃이 피어납니다!');
    return;
  }
  if (spot.kind === 'shrine') {
    candlesLit += 1;
    playGuitarChord([261.63, 329.63, 392.0, 523.25]);
    world.celebrate('shrine_lanterns', self.x, self.north, self.floor);
    showToast('Santuario de las Velas', `추억의 촛불 #${candlesLit}을 밝혔습니다. 황금 풍등이 밤하늘로 떠오릅니다.`);
    updateSpotPrompt();
    return;
  }
  if (spot.kind === 'cave') {
    playGuitarChord([392.0, 493.88, 587.33, 783.99]);
    world.celebrate('crystal_shimmer', self.x, self.north, self.floor);
    showToast('Cenote Crystal Cave', '발광 수정들이 청록빛과 보랏빛으로 공명합니다!');
    return;
  }
  world.celebrate(spot.event, self.x, self.north, self.floor);
  showToast(spot.name, spot.subtitle);
}

function checkSpots() {
  if (!self) return;
  const { x, north, floor } = self;
  let nearest = null;
  let bestDist = Infinity;
  for (const s of spots) {
    const d = Math.hypot(x - s.x, north - s.north);
    if (d <= s.radius && Math.abs(floor - s.floor) <= 2.2 && d < bestDist) {
      bestDist = d;
      nearest = s;
    }
  }
  if (nearest !== activeSpot) {
    activeSpot = nearest;
    if (!activeSpot && sitting) {
      sitting = false;
      world.setSitting(false);
    }
    if (activeSpot) {
      const first = !discovered.has(activeSpot.id);
      if (first) {
        discovered.add(activeSpot.id);
        world.celebrate(activeSpot.event, x, north, floor);
        if (activeSpot.kind === 'shop' || activeSpot.kind === 'shrine') playGuitarChord();
        showToast(`${activeSpot.name} (${discovered.size}/${spots.length})`, activeSpot.subtitle);
      }
    }
    updateSpotPrompt();
  }
  const mood = activeSpot?.kind === 'cave' || place === 'Cenote Crystal Cave'
    ? 'cave'
    : activeSpot?.kind === 'tunnel' || place === 'Marigold Vault Tunnel'
      ? 'tunnel'
      : 'outdoor';
  world.setMood(mood);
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
  get('district-plan').setAttribute('viewBox', `${west - 5} ${-north - 5} ${east - west + 10} ${north - south + 10}`);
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
  const area = regionAt(x, north, floor)?.[0];
  if (area && place !== area) {
    place = area;
    locationLabel.textContent = area;
    routeName.textContent = captions[area] ?? area;
  }
  const easting = x.toFixed(2);
  const northing = north.toFixed(2);
  mapMarker.setAttribute('cx', easting);
  mapMarker.setAttribute('cy', northing);
  mapAim.setAttribute('transform', `translate(${easting} ${northing}) rotate(${(-self.angle * 180 / Math.PI).toFixed(1)})`);
  checkSpots();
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
  voice?.close();
  voice = undefined;
  socket = undefined;
  self = undefined;
  place = undefined;
  activeSpot = undefined;
  sitting = false;
  discovered.clear();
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
  entryButton.disabled = false;
  entryStatus.textContent = message;
  visitorName.focus({ preventScroll: true });
}

get('join-form').addEventListener('submit', event => {
  event.preventDefault();
  const name = visitorName.value.trim();
  if (!name || socket || entryButton.disabled) return;
  entryButton.disabled = true;
  entryStatus.textContent = 'Opening the arrival gate…';
  const connection = new WebSocket(new URL('/room', window.location.href).href.replace(/^http/, 'ws'));
  connection.binaryType = 'arraybuffer';
  socket = connection;
  voice = createVoice(connection, showMic);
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
spotAction.addEventListener('click', triggerSpotInteraction);

window.addEventListener('keydown', event => {
  if (!self) return;
  if (event.key === 'Escape') {
    if (document.activeElement === chatInput) chatInput.blur();
    releaseLook();
    return;
  }
  if (event.target instanceof HTMLInputElement) return;
  if (event.code === 'KeyE' && activeSpot) {
    event.preventDefault();
    triggerSpotInteraction();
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
    // If the browser denies pointer lock, the captured drag remains usable.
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
  const forward = Number(keys.has('KeyW') || keys.has('ArrowUp')) - Number(keys.has('KeyS') || keys.has('ArrowDown'));
  const right = Number(keys.has('KeyD') || keys.has('ArrowRight')) - Number(keys.has('KeyA') || keys.has('ArrowLeft'));
  if (dt && (forward || right || stick?.speed)) {
    if (sitting) {
      sitting = false;
      world.setSitting(false);
      updateSpotPrompt();
    }
    const usingStick = stick?.speed > 0;
    const angle = world.yaw + (usingStick ? stick.angle : Math.atan2(right, forward));
    const speed = usingStick ? stick.speed : keys.has('ShiftLeft') || keys.has('ShiftRight') ? RUN_SPEED : WALK_SPEED;
    const distance = dt * speed;
    const { x, north, floor } = self;
    let x1 = x + Math.sin(angle) * distance;
    let n1 = north + Math.cos(angle) * distance;
    let nextFloor = moveFloor(x, north, x1, n1, floor);
    // Slide along an obstacle when the diagonal is blocked.
    if (nextFloor === undefined && x !== x1 && north !== n1) {
      nextFloor = moveFloor(x, north, x1, north, floor);
      if (nextFloor !== undefined) n1 = north;
      else {
        x1 = x;
        nextFloor = moveFloor(x, north, x, n1, floor);
      }
    }
    if (nextFloor !== undefined) {
      self.x = x1;
      self.north = n1;
      self.floor = nextFloor;
      dirty = true;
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
  if (self) walk(dt, time);
  world.frame((time - started) / 1_000, dt, self);
  requestAnimationFrame(tick);
}

async function openDistrict() {
  try {
    world = createWorld(canvas, names);
    await world.load();
    requestAnimationFrame(tick);
    entryButton.disabled = false;
    entryStatus.textContent = 'Local district · Up to 24 visitors';
  } catch (error) {
    console.error('Could not load the city:', error);
    entryStatus.textContent = 'The city could not be rendered. Use a WebGL 2 browser and reload this page.';
  }
}
void openDistrict();
