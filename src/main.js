import './style.css';
import { createCocoAudio } from './audio.js';
import {
  getLocale,
  localizeBench,
  localizeCableCar,
  localizeEvent,
  localizeNpc,
  localizeRegion,
  localizeSpot,
  localizeStation,
  localizeTrolley,
  subscribe as subscribeLocale,
  t,
  toggleLocale,
} from './i18n.js';
import { createVoice } from './voice.js';
import { createWorld, preloadCity } from './world.js';
import {
  benches,
  events,
  loadDistrict,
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
const chatStatus = get('chat-status');
const chatBody = get('chat-body');
const chatToggle = get('chat-toggle');
const chatUnread = get('chat-unread');
const emoteBar = get('emote-bar');
const emoteSelfBadge = get('emote-self-badge');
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
const spotAction = get('spot-action');
const reconnectBanner = get('reconnect-banner');
const reconnectStatus = get('reconnect-status');
const reconnectRetryButton = get('reconnect-retry');
const reconnectLeaveButton = get('reconnect-leave');
const webglNotice = get('webgl-notice');
const localeButtons = [get('arrival-locale-toggle'), get('hud-locale-toggle')].filter(Boolean);

const keys = new Set();
const others = new Map();
const discoveredSpots = new Set();
const triggeredEvents = new Set();
const eventCooldowns = new Map();
const walkKeys = new Set([
  'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight',
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight',
]);
const EMOTE_KEYS = {
  Digit1: 'wave',
  Digit2: 'clap',
  Digit3: 'cheer',
  Digit4: 'heart',
};
const EMOTE_LABELS = {
  wave: '👋 Wave',
  clap: '👏 Clap',
  cheer: '🎉 Cheer',
  heart: '❤️ Heart',
};
const EMOTE_COOLDOWN = 1000;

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
let lastEmote = -Infinity;
let unreadCount = 0;
let selfEmoteTimer;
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
let entryStatusKey = 'status.loading';
let entryStatusRaw = null;
let lookHintKey = 'controls.clickToLook';
let micState = 'off';
let micStatusText = '';
let chatStatusTimer;

function focusWorld() {
  canvas.focus({ preventScroll: true });
}

function releaseHudFocus(event) {
  if (event.detail > 0) focusWorld();
}

function clearChatStatus() {
  clearTimeout(chatStatusTimer);
  chatStatus.textContent = '';
}

function showChatStatus(message = t('chat.rateLimited')) {
  chatStatus.textContent = message;
  clearTimeout(chatStatusTimer);
  chatStatusTimer = setTimeout(() => {
    chatStatus.textContent = '';
  }, 2400);
}

function setEntryStatus(key, rawMessage = null) {
  entryStatusKey = key;
  entryStatusRaw = rawMessage;
  entryStatus.textContent = rawMessage ?? t(key);
}

function updateLocaleButtons() {
  const locale = getLocale();
  for (const btn of localeButtons) {
    btn.dataset.locale = locale;
    for (const opt of btn.querySelectorAll('.locale-opt')) {
      opt.classList.toggle('active', opt.dataset.lang === locale);
    }
  }
}

function applyLocale() {
  document.title = t('doc.title');
  for (const el of document.querySelectorAll('[data-i18n]')) {
    el.textContent = t(el.dataset.i18n);
  }
  for (const el of document.querySelectorAll('[data-i18n-html]')) {
    el.innerHTML = t(el.dataset.i18nHtml);
  }
  for (const el of document.querySelectorAll('[data-i18n-placeholder]')) {
    el.placeholder = t(el.dataset.i18nPlaceholder);
  }
  for (const el of document.querySelectorAll('[data-i18n-aria-label]')) {
    el.setAttribute('aria-label', t(el.dataset.i18nAriaLabel));
  }
  if (micDeviceSelect.options[0]?.value === '') {
    micDeviceSelect.options[0].textContent = t('hud.defaultMic');
  }
  updateLocaleButtons();
  entryStatus.textContent = entryStatusRaw ?? t(entryStatusKey);
  lookHint.textContent = t(lookHintKey);
  updateAudioButton();
  showMic(micState, micStatusText);
  setChatOpen(!chatBody.hidden);
  if (self) {
    updatePresence();
    place = undefined;
    updatePlace();
  } else {
    const start = localizeRegion('Marigold Bridge');
    locationLabel.textContent = start.location;
    routeName.textContent = start.caption;
  }
  world?.refreshLocale?.();
}

for (const btn of localeButtons) {
  btn.addEventListener('click', event => {
    toggleLocale();
    if (self) releaseHudFocus(event);
  });
}
subscribeLocale(applyLocale);

function playNotes(notes = [293.66, 369.99, 440.0, 587.33], wave = 'celesta', step = 0.065, dur = 0.85) {
  cocoAudio.playNotes(notes, wave, step, dur);
}

function playBell() {
  cocoAudio.playBell();
}

function updateAudioButton() {
  const on = cocoAudio.active;
  audioButton.dataset.state = on ? 'on' : 'off';
  audioButton.setAttribute('aria-pressed', String(on));
  audioLabel.textContent = on ? t('hud.musicOn') : t('hud.musicOff');
}
cocoAudio.onStateChange(updateAudioButton);
updateAudioButton();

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
  const options = [new Option(t('hud.defaultMic'), '')];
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
      ? t('prompt.disembarkAt', { station: localizeStation(pose.nearStation) })
      : t('prompt.exitVehicle', {
        vehicle: riding.kind === 'trolley' ? t('transit.trolleyName') : t('transit.cableCarName'),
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
        const locEv = localizeEvent(ev);
        showToast(`${locEv.title} (${triggeredEvents.size}/${events.length})`, locEv.detail);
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
    const locSpot = localizeSpot(nearestSpot);
    showToast(`${locSpot.name} (${discoveredSpots.size}/${spots.length})`, locSpot.subtitle);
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
    setPrompt({ type: 'board', boardable, label: boardable.label });
    return;
  }

  // Nearest Sit-able Bench or Conference Table Chair (all benches & café seats city-wide!)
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
    const locBench = localizeBench(nearBench);
    setPrompt({ type: 'bench', bench: nearBench, label: `${locBench.label} · ${locBench.name}` });
    return;
  }

  // Nearest Coco Skeleton NPC
  const npc = world.npcs.nearestNpc(x, north, floor, 3.6);
  if (npc) {
    const locNpc = localizeNpc(npc.def);
    setPrompt({ type: 'npc', npc, label: t('prompt.talkTo', { name: locNpc.name, role: locNpc.role }) });
    return;
  }

  // Nearest Interactive Spot Action
  if (nearestSpot) {
    const locSpot = localizeSpot(nearestSpot);
    let label = locSpot.action;
    if (nearestSpot.kind === 'fitness' && gymReps > 0) label = t('prompt.fitnessReps', { action: locSpot.action, count: gymReps });
    else if (nearestSpot.kind === 'shrine' && candlesLit > 0) label = t('prompt.candlesLit', { action: locSpot.action, count: candlesLit });
    else if (nearestSpot.kind === 'supermarket' && marketSamples > 0) label = t('prompt.marketSamples', { action: locSpot.action, count: marketSamples });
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
    showToast(t('toast.stoodUpTitle'), t('toast.stoodUpDetail'));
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
    const vehicleName = b.kind === 'trolley' ? localizeTrolley(b.vehicle) : localizeCableCar(b.vehicle);
    showToast(
      b.kind === 'trolley'
        ? t('toast.boardTrolleyTitle', { vehicle: vehicleName })
        : t('toast.boardCableCarTitle', { vehicle: vehicleName }),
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
    const locBench = localizeBench(act.bench);
    showToast(locBench.name, t('toast.benchDetail'));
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
    const locSpot = localizeSpot(spot);
    if (spot.sit) {
      sitting = !sitting;
      world.setSitting(sitting);
      if (sitting) {
        world.celebrate(spot.event, self.x, self.north, self.floor);
        playNotes([293.66, 369.99, 440.0, 587.33]);
        showToast(locSpot.name, spot.kind === 'cafe' ? t('toast.cafeSitDetail') : t('toast.restSitDetail'));
      } else {
        showToast(locSpot.name, t('toast.spotStandDetail'));
      }
      checkInteractions();
      return;
    }
    if (spot.kind === 'meeting') {
      const title = world.nextMeetingSlide();
      playBell();
      world.celebrate('meeting_slide', self.x, self.north, self.floor);
      showToast(t('toast.meetingTitle'), t('toast.meetingDetail', { title }));
      return;
    }
    if (spot.kind === 'supermarket') {
      marketSamples += 1;
      playNotes([523.25, 659.25, 783.99, 1046.5], 'sine', 0.05, 0.5);
      world.celebrate('supermarket_chime', self.x, self.north, self.floor);
      showToast(locSpot.name, t('toast.marketDetail', { count: marketSamples }));
      checkInteractions();
      return;
    }
    if (spot.kind === 'fitness') {
      gymReps += 1;
      const milestone = gymReps % 3 === 0;
      if (milestone) world.celebrate('concert_finale', self.x, self.north, self.floor);
      showToast(
        t('toast.fitnessTitle', { count: gymReps }),
        milestone ? t('toast.fitnessMilestone') : t('toast.fitnessContinue'),
      );
      checkInteractions();
      return;
    }
    if (spot.kind === 'shop' || spot.kind === 'concert') {
      playNotes([293.66, 369.99, 440.0, 587.33, 739.99]);
      world.celebrate('concert_finale', self.x, self.north, self.floor);
      showToast(locSpot.name, t('toast.concertDetail'));
      return;
    }
    if (spot.kind === 'shrine') {
      candlesLit += 1;
      playNotes([261.63, 329.63, 392.0, 523.25]);
      world.celebrate('shrine_lanterns', self.x, self.north, self.floor);
      showToast(locSpot.name, t('toast.shrineDetail', { count: candlesLit }));
      checkInteractions();
      return;
    }
    if (spot.kind === 'cave') {
      playNotes([392.0, 493.88, 587.33, 783.99], 'sine', 0.08, 1.1);
      world.celebrate('crystal_shimmer', self.x, self.north, self.floor);
      showToast(locSpot.name, t('toast.caveDetail'));
      return;
    }
    if (spot.kind === 'station') {
      playBell();
      world.celebrate('station_bell', self.x, self.north, self.floor);
      showToast(locSpot.name, t('toast.stationDetail'));
      return;
    }
    world.celebrate(spot.event, self.x, self.north, self.floor);
    showToast(locSpot.name, locSpot.subtitle);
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
  regions.replaceChildren();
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
  presenceLabel.textContent = others.size ? t('hud.visitorPlural') : t('hud.visitorSingular');
  roster.replaceChildren(visitorRow(self, true), ...Array.from(others.values(), p => visitorRow(p, false)));
}

function updatePlace() {
  const { x, north, floor } = self;
  if (riding) {
    const label = riding.kind === 'trolley' ? localizeTrolley(riding.vehicle) : localizeCableCar(riding.vehicle);
    if (place !== label) {
      place = label;
      locationLabel.textContent = label;
      routeName.textContent = riding.kind === 'trolley' ? t('transit.ridingTrolley') : t('transit.ridingCableCar');
    }
  } else {
    const area = regionAt(x, north, floor)?.[0];
    if (area && place !== area) {
      place = area;
      const loc = localizeRegion(area);
      locationLabel.textContent = loc.location;
      routeName.textContent = loc.caption;
    }
  }
  const easting = x.toFixed(2);
  const northing = north.toFixed(2);
  mapMarker.setAttribute('cx', easting);
  mapMarker.setAttribute('cy', northing);
  mapAim.setAttribute('transform', `translate(${easting} ${northing}) rotate(${(-self.angle * 180 / Math.PI).toFixed(1)})`);
  checkInteractions();
}

function updateUnread() {
  if (unreadCount <= 0) {
    chatUnread.hidden = true;
    chatUnread.textContent = '0';
  } else {
    chatUnread.textContent = unreadCount > 9 ? '9+' : String(unreadCount);
    chatUnread.hidden = false;
  }
}

function resetUnread() {
  unreadCount = 0;
  updateUnread();
}

function showSelfEmote(emote) {
  const label = EMOTE_LABELS[emote];
  if (!label) return;
  emoteSelfBadge.textContent = label;
  emoteSelfBadge.hidden = false;
  const activeBtn = emoteBar?.querySelector(`[data-emote="${emote}"]`);
  if (activeBtn) {
    activeBtn.dataset.active = 'true';
    setTimeout(() => { delete activeBtn.dataset.active; }, 350);
  }
  clearTimeout(selfEmoteTimer);
  selfEmoteTimer = setTimeout(() => { emoteSelfBadge.hidden = true; }, 1800);
}

function sendEmote(emote) {
  if (!self || !EMOTE_LABELS[emote] || socket?.readyState !== WebSocket.OPEN) return;
  const now = performance.now();
  if (now - lastEmote < EMOTE_COOLDOWN) return;
  lastEmote = now;
  socket.send(JSON.stringify({ type: 'emote', emote }));
}

function setChatOpen(open) {
  chatBody.hidden = !open;
  chatToggle.textContent = open ? '−' : '+';
  chatToggle.setAttribute('aria-expanded', String(open));
  chatToggle.setAttribute('aria-label', open ? t('chat.hide') : t('chat.show'));
  if (open) resetUnread();
}

function say({ id, name, color, text }) {
  const line = document.createElement('li');
  const author = document.createElement('strong');
  author.textContent = name;
  author.style.setProperty('--avatar-color', color);
  line.append(author, ': ', text);
  chatLog.append(line);
  if (chatLog.childElementCount > 80) chatLog.firstElementChild.remove();
  chatEmpty.hidden = true;
  chatLog.scrollTop = chatLog.scrollHeight;
  if (id && self && id !== self.id) {
    world.showBubble(id, text, 'chat');
    if (chatBody.hidden) {
      unreadCount += 1;
      updateUnread();
    }
  }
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
    updateAudioButton();
    hudTitle.focus({ preventScroll: true });
  }
}

function showMic(state, message = '') {
  micState = state;
  micStatusText = message;
  micButton.dataset.state = state;
  micButton.setAttribute('aria-pressed', String(state === 'on'));
  micLabel.textContent = state === 'pending' ? t('hud.micPending') : state === 'on' ? t('hud.micOn') : t('hud.micOff');
  micStatus.textContent = message;
  if (state === 'on') {
    if (voice && savedMicDeviceId && !voice.inputDeviceId) {
      savedMicDeviceId = '';
      writeStorage(AUDIO_STORAGE_KEYS.micDeviceId, '');
    }
    void refreshMicDevices();
  }
}

function returnToLanding(statusKey, rawMessage = null) {
  clearInput();
  releaseLook();
  clearReconnectTimer();
  reconnectAttempt = 0;
  resumeToken = null;
  sessionName = '';
  showReconnectBanner(false);
  setChatEnabled(true);
  cocoAudio.suspend();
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
  clearTimeout(selfEmoteTimer);
  eventToast.hidden = true;
  emoteSelfBadge.hidden = true;
  spotAction.hidden = true;
  dirty = false;
  lastMessage = -Infinity;
  lastEmote = -Infinity;
  lastMove = 0;
  resetUnread();
  others.clear();
  roster.replaceChildren();
  roster.parentElement.open = false;
  audioSettings.open = false;
  chatInput.value = '';
  clearChatStatus();
  chatLog.replaceChildren();
  chatEmpty.hidden = false;
  world.clear();
  hud.hidden = true;
  arrival.hidden = false;
  document.body.classList.remove('in-world');
  entryButton.disabled = !worldLoaded;
  entryStatus.classList.remove('is-error');
  setEntryStatus(statusKey, rawMessage);
  visitorName.focus({ preventScroll: true });
}

function leaveDistrict(statusKey, rawMessage = null) {
  manualLeave = true;
  clearReconnectTimer();
  resumeToken = null;
  sessionName = '';
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'leave' }));
  const activeSocket = socket;
  socket = undefined;
  activeSocket?.close(1000);
  returnToLanding(statusKey, rawMessage);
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
    setEntryStatus('status.openingGate');
  }
  const connection = new WebSocket(new URL('/room', window.location.href).href.replace(/^http/, 'ws'));
  connection.binaryType = 'arraybuffer';
  socket = connection;
  voice = createVoice(connection, showMic);
  voice.setVolume(voiceVolume);
  if (savedMicDeviceId) void voice.setInputDevice(savedMicDeviceId);
  void refreshMicDevices();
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
      returnToLanding('status.unreachable');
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
          returnToLanding('status.unreachable', packet.message);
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
      case 'emote':
        if (packet.id && self && packet.id === self.id) {
          showSelfEmote(packet.emote);
        } else if (packet.id) {
          world.triggerEmote(packet.id, packet.emote);
        }
        break;
      case 'chat_rate_limited':
        showChatStatus(packet.message || t('chat.rateLimited'));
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

micButton.addEventListener('click', event => {
  void voice?.toggle();
  releaseHudFocus(event);
});
audioButton.addEventListener('click', event => {
  cocoAudio.toggleMute();
  updateAudioButton();
  releaseHudFocus(event);
});
window.addEventListener('pointerdown', () => {
  if (!self) return;
  cocoAudio.unlock();
}, { passive: true });
window.addEventListener('keydown', () => {
  if (!self) return;
  cocoAudio.unlock();
}, { passive: true });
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
  leaveDistrict('status.left');
});

reconnectRetryButton.addEventListener('click', () => {
  if (!self || socket) return;
  reconnectAttempt = 0;
  connectRoom({ reconnecting: true });
});

reconnectLeaveButton.addEventListener('click', () => {
  leaveDistrict('status.left', 'Returned to the bridge. Cross again any time.');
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
  if (!text || chatInput.disabled || socket?.readyState !== WebSocket.OPEN) return;
  if (now - lastMessage < 430) {
    showChatStatus(t('chat.rateLimited'));
    return;
  }
  lastMessage = now;
  clearChatStatus();
  socket.send(JSON.stringify({ type: 'chat', text }));
  chatInput.value = '';
});
chatToggle.addEventListener('click', event => {
  setChatOpen(chatBody.hidden);
  releaseHudFocus(event);
});
emoteBar.addEventListener('click', event => {
  const btn = event.target.closest('[data-emote]');
  if (btn) sendEmote(btn.dataset.emote);
  releaseHudFocus(event);
});
spotAction.addEventListener('click', event => {
  triggerInteraction();
  releaseHudFocus(event);
});

window.addEventListener('keydown', event => {
  if (!self) return;
  if (event.key === 'Escape') {
    if (document.activeElement instanceof HTMLElement && hud.contains(document.activeElement)) {
      document.activeElement.blur();
    }
    audioSettings.open = false;
    releaseLook();
    return;
  }
  if (
    event.target instanceof HTMLInputElement
    || event.target instanceof HTMLSelectElement
    || event.target instanceof HTMLTextAreaElement
  ) return;
  if (!event.ctrlKey && !event.metaKey && !event.altKey && EMOTE_KEYS[event.code]) {
    event.preventDefault();
    sendEmote(EMOTE_KEYS[event.code]);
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
  }
}

canvas.addEventListener('pointerdown', event => {
  if (!self || drag || event.button !== 0 || document.pointerLockElement === canvas) return;
  if (document.activeElement instanceof HTMLElement && hud.contains(document.activeElement)) {
    document.activeElement.blur();
  }
  canvas.setPointerCapture(event.pointerId);
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
  if (event.pointerType === 'mouse') {
    canvas.requestPointerLock?.()?.catch(() => {});
  }
});
document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === canvas;
  if (locked) drag = undefined;
  lookHintKey = locked ? 'controls.mouseLook' : 'controls.clickOrDragToLook';
  lookHint.textContent = t(lookHintKey);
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
  if (self) {
    cocoAudio.update(
      dt,
      { x: self.x, north: self.north, floor: self.floor, yaw: world.yaw },
      world.npcs?.getAgents() ?? [],
    );
  }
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
    setEntryStatus('status.loading', 'Downloading city…');
    entryProgressMeta.textContent = `${pct}% · ${formatMegabytes(progress.loaded ?? 0)} / ${formatMegabytes(progress.total ?? 6_110_976)} MB`;
    entryProgressMeta.hidden = false;
    entryProgress.hidden = false;
    entryProgress.setAttribute('aria-valuenow', String(pct));
    entryProgressBar.style.width = `${pct}%`;
  } else if (progress.stage === 'optimize') {
    const pct = 92;
    setEntryStatus('status.loading', 'Optimizing instances…');
    entryProgressMeta.textContent = `${pct}%`;
    entryProgressMeta.hidden = false;
    entryProgress.hidden = false;
    entryProgress.setAttribute('aria-valuenow', String(pct));
    entryProgressBar.style.width = `${pct}%`;
  } else if (progress.stage === 'compile') {
    const pct = 97;
    setEntryStatus('status.loading', 'Compiling shaders…');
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
    setEntryStatus('status.ready');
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
  applyLocale();
  let pendingCity;
  let phase = 'webgl';
  retryLoadButton.hidden = true;
  entryButton.disabled = true;
  entryStatus.classList.remove('is-error');
  try {
    pendingCity = preloadCity();
    const districtPromise = loadDistrict();
    districtPromise.catch(() => {});
    if (!world) {
      world = createWorld(canvas, names);
      world.setContextHandlers({
        onContextLost: pauseRenderLoop,
        onContextRestored: resumeRenderLoop,
      });
      world.onStationChime((tr, st) => {
        if (self && Math.hypot(self.x - st.platform[0], self.north - st.platform[1]) < 32) {
          playBell();
          if (riding?.vehicle === tr) {
            showToast(
              t('toast.stationArrivedTitle', { station: localizeStation(st) }),
              t('toast.stationArrivedDetail'),
            );
          }
        }
      });
    }
    phase = 'load';
    const districtReady = districtPromise.then(() => {
      drawMap();
      world.initDistrict();
    });
    districtReady.catch(() => {});
    await world.load(pendingCity, updateLoadProgress);
    await districtReady;
    worldLoaded = true;
    renderActive = true;
    startRenderLoop();
    entryButton.disabled = false;
  } catch (error) {
    pendingCity?.dispose();
    console.error('Could not load the city:', error);
    const classified = classifyStartupError(error, phase);
    entryProgress.hidden = true;
    entryProgressMeta.hidden = true;
    entryStatus.classList.add('is-error');
    setEntryStatus(classified.retryable ? 'status.unreachable' : 'status.webglError', classified.retryable ? classified.message : null);
    retryLoadButton.hidden = !classified.retryable;
  } finally {
    loadingDistrict = false;
  }
}

retryLoadButton.addEventListener('click', () => {
  void openDistrict();
});

void openDistrict();
