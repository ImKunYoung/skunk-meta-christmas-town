import './style.css';
import { createCocoAudio } from './audio.js';
import { getLocale, getRegionCaption, onLocaleChange, setLocale, t } from './i18n.js';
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
const eventToast = get('event-toast');
const spotAction = get('spot-action');
const langToggles = [get('arrival-lang-toggle'), get('hud-lang-toggle')].filter(Boolean);

const keys = new Set();
const others = new Map();
const discoveredSpots = new Set();
const triggeredEvents = new Set();
const eventCooldowns = new Map();
const walkKeys = new Set([
  'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight',
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight',
]);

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
let entryStatusState = { key: 'arrival.statusLoading', text: '' };
let micState = 'off';
let micMessage = '';
let pointerLockedOnce = false;

function setEntryStatus(keyOrMessage, isRaw = false) {
  if (isRaw) {
    entryStatusState = { key: null, text: keyOrMessage };
    entryStatus.textContent = keyOrMessage;
    return;
  }
  entryStatusState = { key: keyOrMessage, text: '' };
  entryStatus.textContent = t(keyOrMessage);
}

function updateLookHint() {
  const locked = document.pointerLockElement === canvas;
  lookHint.textContent = locked
    ? t('controls.lookLocked')
    : pointerLockedOnce
      ? t('controls.lookUnlocked')
      : t('controls.lookInitial');
}

function applyTranslations() {
  const locale = getLocale();
  document.title = t('meta.title');
  for (const el of document.querySelectorAll('[data-i18n]')) {
    el.textContent = t(el.dataset.i18n);
  }
  for (const el of document.querySelectorAll('[data-i18n-placeholder]')) {
    el.setAttribute('placeholder', t(el.dataset.i18nPlaceholder));
  }
  for (const el of document.querySelectorAll('[data-i18n-aria-label]')) {
    el.setAttribute('aria-label', t(el.dataset.i18nAriaLabel));
  }
  for (const btn of langToggles) {
    btn.dataset.locale = locale;
  }
  entryStatus.textContent = entryStatusState.key ? t(entryStatusState.key) : entryStatusState.text;
  updateAudioButton();
  showMic(micState, micMessage);
  setChatOpen(!chatBody.hidden);
  updateLookHint();
  if (self) {
    updatePresence();
    updatePlace(true);
  }
}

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
  audioLabel.textContent = t(on ? 'hud.audioOn' : 'hud.audioOff');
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
      ? t('prompt.disembarkAt', { station: pose.nearStation.name })
      : t('prompt.exitVehicle', {
        vehicle: t(riding.kind === 'trolley' ? 'transit.trolleyName' : 'transit.cableCarName'),
      });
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
    setPrompt({ type: 'stand', label: t('prompt.standUp') });
    return;
  }

  const boardable = world.transit.nearestBoardable(x, north, floor);
  if (boardable) {
    const label = t(
      boardable.kind === 'trolley' ? 'prompt.boardTrolley' : 'prompt.rideCableCar',
      { vehicle: boardable.vehicle.name, station: boardable.station.name },
    );
    setPrompt({ type: 'board', boardable, label });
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
    setPrompt({ type: 'npc', npc, label: t('prompt.talkNpc', { name: npc.def.name, role: npc.def.role }) });
    return;
  }

  // Nearest Interactive Spot Action
  if (nearestSpot) {
    let label = nearestSpot.action;
    if (nearestSpot.kind === 'fitness' && gymReps > 0) label = t('prompt.fitnessReps', { action: nearestSpot.action, count: gymReps });
    else if (nearestSpot.kind === 'shrine' && candlesLit > 0) label = t('prompt.shrineCandles', { action: nearestSpot.action, count: candlesLit });
    else if (nearestSpot.kind === 'supermarket' && marketSamples > 0) label = t('prompt.marketSamples', { action: nearestSpot.action, count: marketSamples });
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
    showToast(t('toast.standTitle'), t('toast.standDetail'));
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
      t(b.kind === 'trolley' ? 'toast.boardTrolleyTitle' : 'toast.boardCableCarTitle', { vehicle: b.vehicle.name }),
      t('toast.boardDetail'),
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
    showToast(t('toast.disembarkTitle', { station: dest.name }), t('toast.disembarkDetail'));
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
    showToast(act.bench.name, t('toast.benchDetail'));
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
        showToast(spot.name, t(spot.kind === 'cafe' ? 'toast.cafeSitDetail' : 'toast.spotSitDetail'));
      } else {
        showToast(spot.name, t('toast.spotStandDetail'));
      }
      checkInteractions();
      return;
    }
    if (spot.kind === 'meeting') {
      const title = world.nextMeetingSlide();
      playBell();
      world.celebrate('meeting_slide', self.x, self.north, self.floor);
      showToast(t('toast.meetingSlideTitle'), t('toast.meetingSlideDetail', { title }));
      return;
    }
    if (spot.kind === 'supermarket') {
      marketSamples += 1;
      playNotes([523.25, 659.25, 783.99, 1046.5], 'sine', 0.05, 0.5);
      world.celebrate('supermarket_chime', self.x, self.north, self.floor);
      showToast(spot.name, t('toast.supermarketDetail', { count: marketSamples }));
      checkInteractions();
      return;
    }
    if (spot.kind === 'fitness') {
      gymReps += 1;
      const milestone = gymReps % 3 === 0;
      if (milestone) world.celebrate('concert_finale', self.x, self.north, self.floor);
      showToast(
        t('toast.fitnessTitle', { count: gymReps }),
        t(milestone ? 'toast.fitnessMilestone' : 'toast.fitnessRegular'),
      );
      checkInteractions();
      return;
    }
    if (spot.kind === 'shop' || spot.kind === 'concert') {
      playNotes([293.66, 369.99, 440.0, 587.33, 739.99]);
      world.celebrate('concert_finale', self.x, self.north, self.floor);
      showToast(spot.name, t('toast.concertDetail'));
      return;
    }
    if (spot.kind === 'shrine') {
      candlesLit += 1;
      playNotes([261.63, 329.63, 392.0, 523.25]);
      world.celebrate('shrine_lanterns', self.x, self.north, self.floor);
      showToast(spot.name, t('toast.shrineDetail', { count: candlesLit }));
      checkInteractions();
      return;
    }
    if (spot.kind === 'cave') {
      playNotes([392.0, 493.88, 587.33, 783.99], 'sine', 0.08, 1.1);
      world.celebrate('crystal_shimmer', self.x, self.north, self.floor);
      showToast(spot.name, t('toast.caveDetail'));
      return;
    }
    if (spot.kind === 'station') {
      playBell();
      world.celebrate('station_bell', self.x, self.north, self.floor);
      showToast(spot.name, t('toast.stationDetail'));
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
  item.append(dot, `${player.name}${own ? t('hud.youSuffix') : ''}`);
  return item;
}

function updatePresence() {
  presence.textContent = String(1 + others.size);
  presenceLabel.textContent = t(others.size ? 'hud.visitorPlural' : 'hud.visitorSingular');
  roster.replaceChildren(visitorRow(self, true), ...Array.from(others.values(), p => visitorRow(p, false)));
}

function updatePlace(force = false) {
  const { x, north, floor } = self;
  if (riding) {
    const label = riding.vehicle.name;
    if (force || place !== label) {
      place = label;
      locationLabel.textContent = label;
      routeName.textContent = t(riding.kind === 'trolley' ? 'transit.ridingTrolley' : 'transit.ridingCableCar');
    }
  } else {
    const area = regionAt(x, north, floor)?.[0];
    if (area && (force || place !== area)) {
      place = area;
      locationLabel.textContent = area;
      routeName.textContent = getRegionCaption(area);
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
  chatToggle.setAttribute('aria-label', t(open ? 'chat.hide' : 'chat.show'));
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
}

function showMic(state, message = '') {
  micState = state;
  micMessage = message;
  micButton.dataset.state = state;
  micButton.setAttribute('aria-pressed', String(state === 'on'));
  micLabel.textContent = t(state === 'pending' ? 'hud.micPending' : state === 'on' ? 'hud.micOn' : 'hud.micOff');
  micStatus.textContent = message;
}

function returnToLanding(keyOrMessage, isRaw = false) {
  clearInput();
  releaseLook();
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
  entryButton.disabled = false;
  setEntryStatus(keyOrMessage, isRaw);
  visitorName.focus({ preventScroll: true });
}

get('join-form').addEventListener('submit', event => {
  event.preventDefault();
  cocoAudio.unlock();
  const name = visitorName.value.trim();
  if (!name || socket || entryButton.disabled) return;
  entryButton.disabled = true;
  setEntryStatus('arrival.statusJoining');
  const connection = new WebSocket(new URL('/room', window.location.href).href.replace(/^http/, 'ws'));
  connection.binaryType = 'arraybuffer';
  socket = connection;
  voice = createVoice(connection, showMic);
  connection.addEventListener('open', () => connection.send(JSON.stringify({ type: 'join', name })));
  connection.addEventListener('close', () => {
    if (connection === socket) returnToLanding(self ? 'arrival.statusConnectionLost' : 'arrival.statusUnreachable');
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
        returnToLanding(packet.message, true);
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

for (const btn of langToggles) {
  btn.addEventListener('click', () => setLocale(getLocale() === 'ko' ? 'en' : 'ko'));
}
onLocaleChange(applyTranslations);
applyTranslations();

micButton.addEventListener('click', () => void voice?.toggle());
audioButton.addEventListener('click', () => {
  cocoAudio.toggleMute();
  updateAudioButton();
});
window.addEventListener('pointerdown', () => cocoAudio.unlock(), { passive: true });
window.addEventListener('keydown', () => cocoAudio.unlock(), { passive: true });

get('leave').addEventListener('click', () => {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'leave' }));
  socket?.close(1000);
  returnToLanding('arrival.statusLeft');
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
  if (locked) {
    drag = undefined;
    pointerLockedOnce = true;
  }
  updateLookHint();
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
        if (riding?.vehicle === tr) {
          showToast(t('toast.stationArrivalTitle', { station: st.name }), t('toast.stationArrivalDetail'));
        }
      }
    });
    await world.load(pendingCity);
    requestAnimationFrame(tick);
    entryButton.disabled = false;
    setEntryStatus('arrival.statusReady');
  } catch (error) {
    pendingCity?.dispose();
    console.error('Could not load the city:', error);
    setEntryStatus('arrival.statusWebglError');
  }
}
void openDistrict();
