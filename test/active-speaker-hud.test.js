import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  createActiveSpeakerHudController,
  DESKTOP_MAX_SPEAKER_CHIPS,
  NARROW_MAX_SPEAKER_CHIPS,
  SPEAKER_HOLD_MS,
} from '../src/active-speaker-hud.js';
import { HUD_SHELL_HTML } from '../src/hud-shell.js';
import { MESSAGES, setLocale, t } from '../src/i18n.js';

function createFakeElement(tagName, ns = null) {
  const attributes = new Map();
  const listeners = new Map();
  const styleProps = new Map();
  const el = {
    tagName: String(tagName).toUpperCase(),
    namespaceURI: ns,
    type: '',
    className: '',
    hidden: false,
    textContent: '',
    title: '',
    dataset: {},
    children: [],
    parent: null,
    focusCalls: 0,
    style: {
      setProperty(name, value) {
        styleProps.set(name, String(value));
      },
      getPropertyValue(name) {
        return styleProps.get(name) ?? '';
      },
    },
    classList: {
      contains(cls) {
        return String(el.className).split(/\s+/).includes(cls);
      },
    },
    setAttribute(name, value) {
      attributes.set(name, String(value));
    },
    getAttribute(name) {
      return attributes.get(name) ?? null;
    },
    append(...nodes) {
      for (const node of nodes) {
        node.parent = el;
        el.children.push(node);
      }
    },
    replaceChildren(...nodes) {
      for (const child of el.children) child.parent = null;
      el.children = [];
      el.append(...nodes);
    },
    contains(target) {
      if (!target) return false;
      if (target === el) return true;
      return el.children.some((child) => child.contains(target));
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    click() {
      let stopped = false;
      const event = {
        type: 'click',
        target: el,
        stopPropagation() {
          stopped = true;
        },
        get propagationStopped() {
          return stopped;
        },
      };
      for (const fn of listeners.get('click') ?? []) fn(event);
      return event;
    },
    focus() {
      el.focusCalls += 1;
    },
  };
  return el;
}

function createFakeDoc() {
  return {
    activeElement: null,
    createElement(tag) {
      return createFakeElement(tag);
    },
    createElementNS(ns, tag) {
      return createFakeElement(tag, ns);
    },
  };
}

function createFakeClock(startMs = 1000) {
  let current = startMs;
  let nextId = 1;
  const timers = new Map();
  return {
    now: () => current,
    setTimer(fn, delay) {
      const id = nextId++;
      timers.set(id, { at: current + Math.max(0, delay), fn });
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    advance(ms) {
      const target = current + ms;
      while (true) {
        let earliestId = null;
        let earliestAt = Number.POSITIVE_INFINITY;
        for (const [id, entry] of timers) {
          if (entry.at <= target && entry.at < earliestAt) {
            earliestAt = entry.at;
            earliestId = id;
          }
        }
        if (earliestId === null) break;
        const entry = timers.get(earliestId);
        timers.delete(earliestId);
        current = entry.at;
        entry.fn();
      }
      current = target;
    },
    pendingCount: () => timers.size,
  };
}

function makePeer(id, name, overrides = {}) {
  return {
    id,
    name,
    color: '#ff9966',
    x: 2,
    north: 74,
    floor: 0.9,
    mic: true,
    speaking: true,
    ...overrides,
  };
}

test('shows audible in-range remote speaker chip and stays hidden when idle', () => {
  setLocale('en');
  const doc = createFakeDoc();
  const pill = doc.createElement('div');
  pill.hidden = true;
  const clock = createFakeClock(5000);
  const self = {
    id: 'self',
    name: 'Local',
    x: 0,
    north: 74,
    floor: 0.9,
    mic: true,
    speaking: true,
  };
  const others = new Map();
  const located = [];

  const controller = createActiveSpeakerHudController({
    pill,
    getSelf: () => self,
    others,
    onLocateVisitor: (id) => located.push(id),
    t,
    getLocale: () => 'en',
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    doc,
  });

  // Idle (even when local self is speaking): pill stays hidden.
  assert.deepEqual(controller.sync(), []);
  assert.equal(pill.hidden, true);
  assert.equal(pill.children.length, 0);

  // Add audible remote peer within voice range.
  const mateo = makePeer('p1', 'Mateo', { color: '#45dfa4' });
  others.set(mateo.id, mateo);
  const active = controller.sync();
  assert.equal(active.length, 1);
  assert.equal(pill.hidden, false);
  assert.equal(pill.children.length, 1);

  const chip = pill.children[0];
  assert.equal(chip.tagName, 'BUTTON');
  assert.equal(chip.type, 'button');
  assert.equal(chip.classList.contains('target-min'), true);
  assert.equal(chip.dataset.peerId, 'p1');
  assert.equal(chip.getAttribute('aria-label'), 'Locate Mateo, speaking');

  // Dot, #icon-speaking SVG, and display name are rendered.
  const [dot, svg, nameEl] = chip.children;
  assert.equal(dot.style.getPropertyValue('--avatar-color'), '#45dfa4');
  assert.equal(svg.tagName, 'SVG');
  assert.equal(svg.children[0].getAttribute('href'), '#icon-speaking');
  assert.equal(nameEl.textContent, 'Mateo');

  // Clicking the chip invokes locateVisitor(peer.id).
  chip.click();
  assert.deepEqual(located, ['p1']);
});

test('filters out blocked, locally muted, out-of-range, mic-off, and Quiet Mode speakers', () => {
  setLocale('en');
  const doc = createFakeDoc();
  const pill = doc.createElement('div');
  pill.hidden = true;
  const clock = createFakeClock(1000);
  const self = { id: 'self', x: 0, north: 74, floor: 0.9 };
  const blockedPeers = new Set(['blocked']);
  const mutedPeers = new Set(['muted']);
  let quietMode = false;

  const others = new Map([
    ['audible', makePeer('audible', 'Elena')],
    ['blocked', makePeer('blocked', 'Blocked')],
    ['muted', makePeer('muted', 'Muted')],
    ['far', makePeer('far', 'FarAway', { x: 200, north: 200 })],
    ['micOff', makePeer('micOff', 'MicOff', { mic: false, speaking: true })],
    ['silent', makePeer('silent', 'Silent', { mic: true, speaking: false })],
  ]);

  const controller = createActiveSpeakerHudController({
    pill,
    getSelf: () => self,
    others,
    getVoice: () => ({ isPeerMuted: (id) => mutedPeers.has(id) }),
    blockedPeers,
    isQuietMode: () => quietMode,
    t,
    getLocale: () => 'en',
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    doc,
  });

  const visible = controller.sync();
  assert.deepEqual(
    visible.map((p) => p.id),
    ['audible'],
  );
  assert.equal(pill.hidden, false);

  // Enabling Quiet Mode suppresses the pill immediately.
  quietMode = true;
  assert.deepEqual(controller.sync(), []);
  assert.equal(pill.hidden, true);
  assert.equal(controller.needsRangeSync(), false);

  // Disabling Quiet Mode restores the audible speaker.
  quietMode = false;
  const restored = controller.sync();
  assert.deepEqual(
    restored.map((p) => p.id),
    ['audible'],
  );
  assert.equal(pill.hidden, false);
});

test('holds speaker chip for 600 ms after speaking stops, but removes immediately on disconnect, block, mute, or range exit', () => {
  setLocale('en');
  const doc = createFakeDoc();
  const pill = doc.createElement('div');
  pill.hidden = true;
  const clock = createFakeClock(10_000);
  const self = { id: 'self', x: 0, north: 74, floor: 0.9 };
  const blockedPeers = new Set();
  const mutedPeers = new Set();
  const mateo = makePeer('p1', 'Mateo');
  const others = new Map([[mateo.id, mateo]]);

  const controller = createActiveSpeakerHudController({
    pill,
    getSelf: () => self,
    others,
    getVoice: () => ({ isPeerMuted: (id) => mutedPeers.has(id) }),
    blockedPeers,
    t,
    getLocale: () => 'en',
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    doc,
  });

  assert.equal(SPEAKER_HOLD_MS, 600);
  controller.sync();
  assert.equal(pill.hidden, false);

  // Speech ends -> chip stays visible for 599 ms, then clears at 600 ms.
  mateo.speaking = false;
  controller.sync();
  assert.equal(pill.hidden, false);
  clock.advance(599);
  assert.equal(pill.hidden, false);
  clock.advance(1);
  assert.equal(pill.hidden, true);
  assert.equal(clock.pendingCount(), 0);

  // Speaking again before hold expires cancels removal.
  mateo.speaking = true;
  controller.sync();
  mateo.speaking = false;
  controller.sync();
  clock.advance(300);
  mateo.speaking = true;
  controller.sync();
  clock.advance(500);
  assert.equal(pill.hidden, false);

  // Immediate removal on local mute (even while in hold window).
  mateo.speaking = false;
  controller.sync();
  mutedPeers.add('p1');
  controller.sync();
  assert.equal(pill.hidden, true);
  mutedPeers.delete('p1');

  // Immediate removal on block.
  mateo.speaking = true;
  controller.sync();
  blockedPeers.add('p1');
  controller.sync();
  assert.equal(pill.hidden, true);
  blockedPeers.delete('p1');

  // Immediate removal on leaving voice range.
  mateo.speaking = true;
  controller.sync();
  assert.equal(pill.hidden, false);
  mateo.x = 250;
  mateo.north = 250;
  controller.sync();
  assert.equal(pill.hidden, true);

  // Immediate removal on disconnect.
  mateo.x = 2;
  mateo.north = 74;
  controller.sync();
  assert.equal(pill.hidden, false);
  others.delete('p1');
  controller.handlePeerLeft('p1');
  assert.equal(pill.hidden, true);
});

test('sorts by most recent speech start, caps chips by viewport, and opens roster on +N click', () => {
  setLocale('en');
  const doc = createFakeDoc();
  const pill = doc.createElement('div');
  pill.hidden = true;
  const clock = createFakeClock(2000);
  const self = { id: 'self', x: 0, north: 74, floor: 0.9 };
  let narrow = false;
  let rosterOpened = 0;

  const p1 = makePeer('p1', 'Alice', { speaking: true });
  const p2 = makePeer('p2', 'Bruno', { speaking: false });
  const p3 = makePeer('p3', 'Camila', { speaking: false });
  const others = new Map([
    [p1.id, p1],
    [p2.id, p2],
    [p3.id, p3],
  ]);

  const controller = createActiveSpeakerHudController({
    pill,
    getSelf: () => self,
    others,
    isNarrowViewport: () => narrow,
    onOpenRoster: () => {
      rosterOpened += 1;
    },
    t,
    getLocale: () => 'en',
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    doc,
  });

  // p1 starts at t=2000, p2 starts at t=2100, p3 starts at t=2200 -> order: p3, p2, p1.
  controller.sync();
  clock.advance(100);
  p2.speaking = true;
  controller.sync();
  clock.advance(100);
  p3.speaking = true;
  controller.sync();

  // Desktop caps at 2 chips + 1 overflow button (+1).
  assert.equal(DESKTOP_MAX_SPEAKER_CHIPS, 2);
  assert.equal(pill.children.length, 3);
  assert.equal(pill.children[0].dataset.peerId, 'p3');
  assert.equal(pill.children[1].dataset.peerId, 'p2');
  const overflowDesktop = pill.children[2];
  assert.equal(overflowDesktop.textContent, '+1');
  assert.equal(overflowDesktop.getAttribute('aria-label'), '+1 more speaking — open visitor list');

  const clickEvent = overflowDesktop.click();
  assert.equal(rosterOpened, 1);
  assert.equal(clickEvent.propagationStopped, true);

  // Narrow viewport (<= 650px) caps at 1 chip + 1 overflow button (+2).
  assert.equal(NARROW_MAX_SPEAKER_CHIPS, 1);
  narrow = true;
  controller.sync();
  assert.equal(pill.children.length, 2);
  assert.equal(pill.children[0].dataset.peerId, 'p3');
  assert.equal(pill.children[1].textContent, '+2');
  assert.equal(pill.children[1].getAttribute('aria-label'), '+2 more speaking — open visitor list');
});

test('localizes active-speaker strings in EN and KO and places #active-speaker-pill inside .hud-stack', () => {
  const keys = [
    'activeSpeakers.regionAria',
    'activeSpeakers.locateAria',
    'activeSpeakers.overflowAria',
  ];
  for (const key of keys) {
    assert.ok(key in MESSAGES.en, `Missing EN key ${key}`);
    assert.ok(key in MESSAGES.ko, `Missing KO key ${key}`);
  }

  const doc = createFakeDoc();
  const pill = doc.createElement('div');
  const self = { id: 'self', x: 0, north: 74, floor: 0.9 };
  const others = new Map([
    ['p1', makePeer('p1', 'Elena')],
    ['p2', makePeer('p2', 'Mateo')],
    ['p3', makePeer('p3', 'Sofia')],
  ]);
  let locale = 'ko';
  setLocale('ko');
  try {
    const controller = createActiveSpeakerHudController({
      pill,
      getSelf: () => self,
      others,
      t,
      getLocale: () => locale,
      doc,
    });
    controller.refreshLocale();
    assert.equal(pill.getAttribute('aria-label'), MESSAGES.ko['activeSpeakers.regionAria']);
    assert.equal(
      pill.children[0].getAttribute('aria-label'),
      t('activeSpeakers.locateAria', { name: 'Elena' }),
    );
    assert.equal(
      pill.children[2].getAttribute('aria-label'),
      t('activeSpeakers.overflowAria', { count: 1 }),
    );

    locale = 'en';
    setLocale('en');
    controller.refreshLocale();
    assert.equal(pill.getAttribute('aria-label'), MESSAGES.en['activeSpeakers.regionAria']);
  } finally {
    setLocale('en');
  }

  // Verify HUD_SHELL_HTML places #active-speaker-pill inside .hud-stack, hidden by default, with role="region".
  const hudStackMatch = HUD_SHELL_HTML.match(
    /<div\b[^>]*class="hud-stack"[^>]*>([\s\S]*?)<\/div>\s*<div/,
  );
  assert.ok(hudStackMatch, 'Expected .hud-stack container in HUD_SHELL_HTML');
  const pillTagMatch = HUD_SHELL_HTML.match(/<div id="active-speaker-pill"[^>]*>/);
  assert.ok(pillTagMatch, 'Expected #active-speaker-pill in HUD_SHELL_HTML');
  const pillTag = pillTagMatch[0];
  assert.match(pillTag, /\bclass="[^"]*\bplaque\b[^"]*\breflow-row\b[^"]*"/);
  assert.match(pillTag, /\brole="region"/);
  assert.match(pillTag, /\bdata-i18n-aria-label="activeSpeakers\.regionAria"/);
  assert.match(pillTag, /\bhidden\b/);
  assert.doesNotMatch(pillTag, /\baria-live=/);
  assert.ok(
    HUD_SHELL_HTML.indexOf('id="private-zone-badge"') <
      HUD_SHELL_HTML.indexOf('id="active-speaker-pill"'),
    'Expected #active-speaker-pill below #private-zone-badge',
  );
  assert.ok(
    HUD_SHELL_HTML.indexOf('id="active-speaker-pill"') <
      HUD_SHELL_HTML.indexOf('id="meeting-slide-reader"'),
    'Expected #active-speaker-pill above #meeting-slide-reader inside .hud-stack',
  );

  // Verify Photo Mode hides .hud-stack (which contains #active-speaker-pill).
  const photoCss = readFileSync(new URL('../src/photo-mode.css', import.meta.url), 'utf8');
  assert.match(photoCss, /body\.photo-mode\s+\.hud-stack/);
});

test('active speaker HUD displays stage spotlight venue indicator for remote podium speakers and respects Quiet Mode, mute, and block', () => {
  const doc = createFakeDoc();
  const pill = createFakeElement('div');
  const clock = createFakeClock(2000);
  const self = { id: 'self', x: 0, north: 74, floor: 0.9 };
  const host = {
    id: 'host',
    name: 'Carmen',
    color: '#ffbe3d',
    x: 118,
    north: 390,
    floor: 11.7,
    mic: true,
    speaking: true,
  };
  const others = new Map([[host.id, host]]);
  const blockedPeers = new Set();
  let muted = false;
  let quiet = false;
  let locale = 'en';
  setLocale('en');

  const controller = createActiveSpeakerHudController({
    pill,
    getSelf: () => self,
    others,
    getVoice: () => ({ isPeerMuted: (id) => id === host.id && muted }),
    blockedPeers,
    isQuietMode: () => quiet,
    t,
    getLocale: () => locale,
    localizeSpot: (spot) => ({
      name: spot.id === 'fiesta-concert' ? 'Plaza de la Música' : spot.name,
    }),
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    doc,
  });

  try {
    const visible = controller.sync();
    assert.deepEqual(
      visible.map((p) => p.id),
      ['host'],
    );
    assert.equal(pill.hidden, false);
    const chip = pill.children[0];
    assert.equal(chip.dataset.spotlight, 'true');
    assert.equal(chip.dataset.spotlightZoneId, 'fiesta-concert');
    const stageTag = chip.children.find((c) => c.className === 'active-speaker-spotlight');
    assert.ok(stageTag, 'expected .active-speaker-spotlight venue tag on stage speaker chip');
    assert.equal(stageTag.textContent, 'Spotlight · Plaza de la Música');
    assert.equal(
      chip.getAttribute('aria-label'),
      'Locate Carmen, speaking on stage spotlight at Plaza de la Música',
    );

    // Korean locale refresh updates spotlight tag.
    locale = 'ko';
    setLocale('ko');
    controller.refreshLocale();
    const koTag = pill.children[0].children.find((c) => c.className === 'active-speaker-spotlight');
    assert.equal(koTag.textContent, '스포트라이트 · Plaza de la Música');

    // Quiet Mode hides spotlight speaker immediately.
    quiet = true;
    assert.deepEqual(controller.sync(), []);
    assert.equal(pill.hidden, true);
    quiet = false;

    // Local mute hides spotlight speaker immediately.
    muted = true;
    assert.deepEqual(controller.sync(), []);
    assert.equal(pill.hidden, true);
    muted = false;

    // Blocked peer hides spotlight speaker immediately.
    blockedPeers.add(host.id);
    assert.deepEqual(controller.sync(), []);
    assert.equal(pill.hidden, true);
  } finally {
    controller.destroy();
    setLocale('en');
  }
});
