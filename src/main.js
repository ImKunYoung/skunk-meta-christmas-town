import './style.css';
import { createVoice } from './voice.js';
import { createWorld } from './world.js';
import { canMove, regionAt, RUN_SPEED, walks, WALK_SPEED } from '../shared/navigation.js';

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
const micButton = get('mic-toggle');
const micLabel = get('mic-label');
const micStatus = get('mic-status');
const keys = new Set();
const others = new Map();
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

function drawMap() {
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  const regions = get('map-regions');
  for (const [, x0, x1, n0, n1, floor, end] of walks) {
    west = Math.min(west, x0);
    east = Math.max(east, x1);
    south = Math.min(south, n0);
    north = Math.max(north, n1);
    const walk = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    walk.setAttribute('x', x0);
    walk.setAttribute('y', n0);
    walk.setAttribute('width', x1 - x0);
    walk.setAttribute('height', n1 - n0);
    if (Math.max(floor, end ?? floor) > 2.7) walk.classList.add('high-route');
    regions.append(walk);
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
  const { x, north } = self;
  const area = regionAt(x, north)?.[0];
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
  releaseLook();
  voice?.close();
  voice = undefined;
  socket = undefined;
  self = undefined;
  place = undefined;
  dirty = false;
  lastMessage = -Infinity;
  lastMove = 0;
  keys.clear();
  others.clear();
  roster.replaceChildren();
  roster.parentElement.open = false;
  chatInput.value = '';
  chatLog.replaceChildren();
  chatEmpty.hidden = false;
  setChatOpen(true);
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
        world.update(packet.id, packet.x, packet.north, packet.angle);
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

window.addEventListener('keydown', event => {
  if (!self) return;
  if (event.key === 'Escape') {
    if (document.activeElement === chatInput) chatInput.blur();
    releaseLook();
    return;
  }
  if (event.target instanceof HTMLInputElement) return;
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
window.addEventListener('blur', () => keys.clear());
chatInput.addEventListener('focus', () => {
  keys.clear();
  releaseLook();
});
document.addEventListener('visibilitychange', () => { if (document.hidden) keys.clear(); });
for (const button of document.querySelectorAll('[data-key]')) {
  button.addEventListener('pointerdown', event => {
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    keys.add(button.dataset.key);
  });
  button.addEventListener('lostpointercapture', () => keys.delete(button.dataset.key));
}

function releaseLook() {
  drag = undefined;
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
canvas.addEventListener('lostpointercapture', event => {
  if (drag?.id === event.pointerId) drag = undefined;
});

function walk(dt, time) {
  const forward = Number(keys.has('KeyW') || keys.has('ArrowUp')) - Number(keys.has('KeyS') || keys.has('ArrowDown'));
  const right = Number(keys.has('KeyD') || keys.has('ArrowRight')) - Number(keys.has('KeyA') || keys.has('ArrowLeft'));
  if (forward || right) {
    const angle = world.yaw + Math.atan2(right, forward);
    const distance = dt * (keys.has('ShiftLeft') || keys.has('ShiftRight') ? RUN_SPEED : WALK_SPEED);
    const { x, north } = self;
    const x1 = x + Math.sin(angle) * distance;
    const n1 = north + Math.cos(angle) * distance;
    if (canMove(x, north, x1, n1)) {
      self.x = x1;
      self.north = n1;
    } else if (x !== x1 && canMove(x, north, x1, north)) self.x = x1;
    else if (north !== n1 && canMove(x, north, x, n1)) self.north = n1;
    if (self.x !== x || self.north !== north) dirty = true;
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
