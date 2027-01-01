import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import {
  createActiveSpeakerHudController,
  DESKTOP_MAX_SPEAKER_CHIPS,
  NARROW_MAX_SPEAKER_CHIPS,
  SPEAKER_HOLD_MS,
} from '../src/active-speaker-hud.js';
import { SETTINGS_POPOVER_HTML } from '../src/hud-settings-popover.js';
import { HUD_SHELL_HTML } from '../src/hud-shell.js';
import { MESSAGES, setLocale, t } from '../src/i18n.js';

function createFakeElement(tagName, ns = null, ownerDoc = null) {
  const attributes = new Map();
  const listeners = new Map();
  const styleProps = new Map();
  const el = {
    tagName: String(tagName).toUpperCase(),
    namespaceURI: ns,
    ownerDocument: ownerDoc,
    type: '',
    className: '',
    hidden: false,
    disabled: false,
    inert: false,
    isConnected: true,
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
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      const evt = { target: el, ...event };
      for (const fn of [...(listeners.get(evt.type) ?? [])]) {
        fn(evt);
      }
      return evt;
    },
    listenerCount(type) {
      return listeners.get(type)?.size ?? 0;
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
      if (ownerDoc) {
        ownerDoc.activeElement = el;
      }
    },
  };
  return el;
}

function createFakeDoc() {
  const doc = {
    activeElement: null,
    createElement(tag) {
      return createFakeElement(tag, null, doc);
    },
    createElementNS(ns, tag) {
      return createFakeElement(tag, ns, doc);
    },
  };
  return doc;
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

  // Verify active-speaker-hud.js defines #active-speaker-pill hidden by default with role="region" and mounts it inside .hud-stack.
  const hudStackMatch = HUD_SHELL_HTML.match(
    /<div\b[^>]*class="hud-stack"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/,
  );
  assert.ok(hudStackMatch, 'Expected .hud-stack container in HUD_SHELL_HTML');
  const activeSpeakerSrc = readFileSync(
    new URL('../src/active-speaker-hud.js', import.meta.url),
    'utf8',
  );
  const pillTagMatch = activeSpeakerSrc.match(/<div id="active-speaker-pill"[^>]*>/);
  assert.ok(pillTagMatch, 'Expected #active-speaker-pill in src/active-speaker-hud.js');
  const pillTag = pillTagMatch[0];
  assert.match(pillTag, /\bclass="[^"]*\bplaque\b[^"]*\breflow-row\b[^"]*"/);
  assert.match(pillTag, /\brole="region"/);
  assert.match(pillTag, /\bdata-i18n-aria-label="activeSpeakers\.regionAria"/);
  assert.match(pillTag, /\bhidden\b/);
  assert.doesNotMatch(pillTag, /\baria-live=/);
  assert.match(
    activeSpeakerSrc,
    /mountTemplateRoot\([\s\S]*containerId:\s*'hud-stack'[\s\S]*existingId:\s*'active-speaker-pill'/,
    'Expected lazy #active-speaker-pill to mount inside #hud-stack',
  );
  const meetingReaderSrc = readFileSync(
    new URL('../src/hud-meeting-reader.js', import.meta.url),
    'utf8',
  );
  assert.match(
    meetingReaderSrc,
    /mountTemplateRoot\([\s\S]*anchorId:\s*'wayfinding-pill'/,
    'Expected lazy #meeting-slide-reader to mount before #wayfinding-pill inside .hud-stack',
  );

  // Verify Photo Mode hides non-essential .hud-stack children (which includes #active-speaker-pill).
  const photoCss = readFileSync(new URL('../src/photo-mode.css', import.meta.url), 'utf8');
  assert.match(
    photoCss,
    /body\.photo-mode\s+\.hud-stack\s*>\s*:not\(#event-toast\):not\(#connection-banner\)/,
  );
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
    north: 400.5,
    floor: 12.8,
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
      'Carmen Spotlight · Plaza de la Música, locate speaking',
    );
    assert.ok(
      chip.getAttribute('aria-label').startsWith(`Carmen ${stageTag.textContent}`),
      'EN spotlight aria-label must start with visible "{name} {tag}" label',
    );

    // Korean locale refresh updates spotlight tag and aria-label with visible tag text.
    locale = 'ko';
    setLocale('ko');
    controller.refreshLocale();
    const koChip = pill.children[0];
    const koTag = koChip.children.find((c) => c.className === 'active-speaker-spotlight');
    assert.equal(koTag.textContent, '스포트라이트 · Plaza de la Música');
    assert.equal(
      koChip.getAttribute('aria-label'),
      'Carmen 스포트라이트 · Plaza de la Música, 말하는 중, 위치 찾기',
    );
    assert.ok(
      koChip.getAttribute('aria-label').startsWith(`Carmen ${koTag.textContent}`),
      'KO spotlight aria-label must start with visible "{name} {tag}" label',
    );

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

test('active speaker HUD hides distant non-spotlight speakers when local visitor stands on a spotlight stage', () => {
  const doc = createFakeDoc();
  const pill = createFakeElement('div');
  const clock = createFakeClock(2000);
  // Local visitor is standing on the fiesta-concert spotlight stage podium.
  const presenterSelf = { id: 'self', x: 118, north: 400.5, floor: 12.8 };
  const distantAudience = {
    id: 'audience',
    name: 'Mateo',
    color: '#5ec2ff',
    x: 0,
    north: 74,
    floor: 0.9,
    mic: true,
    speaking: true,
  };
  const nearbyStageMate = {
    id: 'near-peer',
    name: 'Elena',
    color: '#ffbe3d',
    x: 120,
    north: 400.5,
    floor: 12.8,
    mic: true,
    speaking: false,
  };
  const others = new Map([
    [distantAudience.id, distantAudience],
    [nearbyStageMate.id, nearbyStageMate],
  ]);
  setLocale('en');

  const controller = createActiveSpeakerHudController({
    pill,
    getSelf: () => presenterSelf,
    others,
    getVoice: () => ({ isPeerMuted: () => false }),
    blockedPeers: new Set(),
    isQuietMode: () => false,
    t,
    getLocale: () => 'en',
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    doc,
  });

  try {
    // Distant non-spotlight speaker cannot be heard by presenter -> omitted from #active-speaker-pill.
    assert.deepEqual(controller.sync(), []);
    assert.equal(pill.hidden, true);

    // Nearby speaker within proximity range IS audible -> appears in #active-speaker-pill.
    nearbyStageMate.speaking = true;
    const visible = controller.sync();
    assert.deepEqual(
      visible.map((p) => p.id),
      ['near-peer'],
    );
    assert.equal(pill.hidden, false);
  } finally {
    controller.destroy();
    setLocale('en');
  }
});

test('restores focus to fallbackTargets or onRestoreFocus when pill hides, resets, or is destroyed while focused', () => {
  setLocale('en');
  const doc = createFakeDoc();
  const pill = doc.createElement('div');
  pill.hidden = true;
  const fallbackBtn = doc.createElement('button');
  const clock = createFakeClock(1000);
  const self = { id: 'self', x: 0, north: 74, floor: 0.9 };
  const p1 = makePeer('p1', 'Mateo');
  const others = new Map([[p1.id, p1]]);
  let quietMode = false;
  let restoreCalls = 0;

  const controller = createActiveSpeakerHudController({
    pill,
    getSelf: () => self,
    others,
    isQuietMode: () => quietMode,
    fallbackTargets: [fallbackBtn],
    onRestoreFocus: () => {
      restoreCalls += 1;
    },
    t,
    getLocale: () => 'en',
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    doc,
  });

  // 1. Quiet Mode hides pill while focused -> moves focus to fallbackTargets[0].
  controller.sync();
  pill.children[0].focus();
  pill.dispatchEvent({ type: 'focusin' });
  assert.equal(doc.activeElement, pill.children[0]);

  quietMode = true;
  controller.sync();
  assert.equal(pill.hidden, true);
  assert.equal(doc.activeElement, fallbackBtn);
  assert.equal(fallbackBtn.focusCalls, 1);
  assert.equal(restoreCalls, 0);

  // 2. When fallbackTargets[0] is disabled, falls back to onRestoreFocus on disconnect.
  quietMode = false;
  fallbackBtn.disabled = true;
  controller.sync();
  pill.children[0].focus();
  pill.dispatchEvent({ type: 'focusin' });
  others.delete('p1');
  controller.handlePeerLeft('p1');
  assert.equal(pill.hidden, true);
  assert.equal(restoreCalls, 1);

  // 3. reset() restores focus while keeping focus listeners attached for reuse.
  others.set('p1', p1);
  controller.sync();
  pill.children[0].focus();
  pill.dispatchEvent({ type: 'focusin' });
  controller.reset();
  assert.equal(pill.hidden, true);
  assert.equal(restoreCalls, 2);
  assert.equal(pill.listenerCount('focusin'), 1);
  assert.equal(pill.listenerCount('focusout'), 1);

  // 4. destroy() restores focus before clearing children and removes focus listeners.
  controller.sync();
  pill.children[0].focus();
  pill.dispatchEvent({ type: 'focusin' });
  controller.destroy();
  assert.equal(pill.hidden, true);
  assert.equal(pill.children.length, 0);
  assert.equal(restoreCalls, 3);
  assert.equal(pill.listenerCount('focusin'), 0);
  assert.equal(pill.listenerCount('focusout'), 0);
});

test('refocuses adjacent remaining button when focused chip or +N overflow button vanishes, or falls back if none remain', () => {
  setLocale('en');
  const doc = createFakeDoc();
  const pill = doc.createElement('div');
  pill.hidden = true;
  const clock = createFakeClock(2000);
  const self = { id: 'self', x: 0, north: 74, floor: 0.9 };
  let restoreCalls = 0;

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
    onRestoreFocus: () => {
      restoreCalls += 1;
    },
    t,
    getLocale: () => 'en',
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    doc,
  });

  // Order: p3, p2, +1 overflow (p1 in overflow).
  controller.sync();
  clock.advance(100);
  p2.speaking = true;
  controller.sync();
  clock.advance(100);
  p3.speaking = true;
  controller.sync();
  assert.equal(pill.children.length, 3);

  // 1. Focus p3 (index 0), then p3 disconnects -> focus moves to adjacent next button (p2).
  pill.children[0].focus();
  pill.dispatchEvent({ type: 'focusin' });
  others.delete('p3');
  controller.handlePeerLeft('p3');
  assert.equal(pill.children.length, 2);
  assert.equal(pill.children[0].dataset.peerId, 'p2');
  assert.equal(doc.activeElement, pill.children[0]);
  assert.equal(restoreCalls, 0);

  // 2. Re-add p3 so we have [p3, p2, +1]; focus +1 overflow button, then p1 leaves -> +1 vanishes, focus moves to previous button (p2).
  clock.advance(100);
  others.set('p3', makePeer('p3', 'Camila', { speaking: true }));
  controller.sync();
  assert.equal(pill.children.length, 3);
  pill.children[2].focus();
  assert.equal(pill.children[2].classList.contains('active-speaker-overflow'), true);
  others.delete('p1');
  controller.handlePeerLeft('p1');
  assert.equal(pill.children.length, 2);
  assert.equal(doc.activeElement, pill.children[1]);
  assert.equal(doc.activeElement.dataset.peerId, 'p2');
  assert.equal(restoreCalls, 0);

  // 3. Focus p2 (last chip), then both p2 and p3 vanish while a brand-new peer p4 starts speaking -> no previous key remains -> calls onRestoreFocus.
  pill.children[1].focus();
  others.delete('p2');
  others.delete('p3');
  others.set('p4', makePeer('p4', 'Diego', { speaking: true }));
  controller.sync();
  assert.equal(pill.children.length, 1);
  assert.equal(pill.children[0].dataset.peerId, 'p4');
  assert.equal(restoreCalls, 1);

  controller.destroy();
});

test('pauses 600 ms hold expiry on focusin, resumes on focusout, and still removes ineligible peers immediately', () => {
  setLocale('en');
  const doc = createFakeDoc();
  const pill = doc.createElement('div');
  pill.hidden = true;
  const clock = createFakeClock(5000);
  const self = { id: 'self', x: 0, north: 74, floor: 0.9 };
  const blockedPeers = new Set();
  const mutedPeers = new Set();
  const p1 = makePeer('p1', 'Elena');
  const p2 = makePeer('p2', 'Mateo');
  const others = new Map([
    [p1.id, p1],
    [p2.id, p2],
  ]);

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

  controller.sync();
  assert.equal(pill.children.length, 2);

  // Focus first chip -> focusin pauses hold timer.
  pill.children[0].focus();
  pill.dispatchEvent({ type: 'focusin' });

  // p1 stops speaking while focused -> stays visible well beyond 600 ms and no expiry timer runs.
  p1.speaking = false;
  controller.sync();
  assert.equal(clock.pendingCount(), 0);
  clock.advance(2000);
  controller.sync();
  assert.equal(pill.children.length, 2);
  assert.equal(pill.hidden, false);

  // Moving focus between chips inside pill (relatedTarget inside pill) keeps hold paused.
  pill.dispatchEvent({ type: 'focusout', relatedTarget: pill.children[1] });
  clock.advance(2000);
  controller.sync();
  assert.equal(pill.children.length, 2);
  assert.equal(clock.pendingCount(), 0);

  // Muting p2 removes p2 immediately even while pill is focused.
  mutedPeers.add('p2');
  controller.sync();
  assert.equal(pill.children.length, 1);
  assert.equal(pill.children[0].dataset.peerId, 'p1');

  // Focus leaves pill -> resets holdUntil to now() + 600 ms and schedules expiry.
  const outsideBtn = doc.createElement('button');
  pill.dispatchEvent({ type: 'focusout', relatedTarget: outsideBtn });
  assert.equal(pill.hidden, false);
  assert.equal(clock.pendingCount(), 1);

  clock.advance(599);
  assert.equal(pill.hidden, false);
  clock.advance(1);
  assert.equal(pill.hidden, true);
  assert.equal(clock.pendingCount(), 0);

  controller.destroy();
});

test('onActiveSpeakersChange emits boolean transitions across SPEAKER_HOLD_MS, Quiet Mode, and reset', () => {
  setLocale('en');
  const doc = createFakeDoc();
  const pill = doc.createElement('div');
  pill.hidden = true;
  const clock = createFakeClock(2000);
  const self = { id: 'self', x: 0, north: 74, floor: 0.9 };
  let quietMode = false;
  const others = new Map();
  const transitions = [];

  const controller = createActiveSpeakerHudController({
    pill,
    getSelf: () => self,
    others,
    isQuietMode: () => quietMode,
    onActiveSpeakersChange: (active) => transitions.push(active),
    t,
    getLocale: () => 'en',
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    doc,
  });

  // Idle sync does not emit redundant false.
  controller.sync();
  assert.deepEqual(transitions, []);

  // Audible peer starts speaking -> emits true once.
  const mateo = makePeer('p1', 'Mateo', { speaking: true });
  others.set(mateo.id, mateo);
  controller.sync();
  controller.sync();
  assert.deepEqual(transitions, [true]);

  // Peer pauses speaking -> stays true across SPEAKER_HOLD_MS (600 ms).
  mateo.speaking = false;
  controller.sync();
  clock.advance(SPEAKER_HOLD_MS - 1);
  assert.deepEqual(transitions, [true]);

  // Hold expires -> emits false.
  clock.advance(1);
  assert.deepEqual(transitions, [true, false]);

  // Starts speaking again, then Quiet Mode enabled -> immediately emits false.
  mateo.speaking = true;
  controller.sync();
  assert.deepEqual(transitions, [true, false, true]);
  quietMode = true;
  controller.sync();
  assert.deepEqual(transitions, [true, false, true, false]);

  // Quiet Mode disabled while peer is still speaking -> emits true, then reset() emits false.
  quietMode = false;
  controller.sync();
  assert.deepEqual(transitions, [true, false, true, false, true]);
  controller.reset();
  controller.reset();
  assert.deepEqual(transitions, [true, false, true, false, true, false]);

  controller.destroy();
});

test('global incoming voice mute clears active speakers, emits onActiveSpeakersChange(false), and restores on unmute', () => {
  setLocale('en');
  const doc = createFakeDoc();
  const pill = doc.createElement('div');
  pill.hidden = true;
  const clock = createFakeClock(3000);
  const self = { id: 'self', x: 0, north: 74, floor: 0.9 };
  const mateo = makePeer('p1', 'Mateo', { speaking: true });
  const others = new Map([[mateo.id, mateo]]);
  let globalVoiceMuted = false;
  const transitions = [];

  const controller = createActiveSpeakerHudController({
    pill,
    getSelf: () => self,
    others,
    isVoiceMuted: () => globalVoiceMuted,
    onActiveSpeakersChange: (active) => transitions.push(active),
    t,
    getLocale: () => 'en',
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    doc,
  });

  // Unmuted -> speaker is tracked and emits true.
  assert.equal(controller.sync().length, 1);
  assert.equal(pill.hidden, false);
  assert.equal(controller.needsRangeSync(), true);
  assert.deepEqual(transitions, [true]);

  // Global voice mute -> clears tracked speakers, hides pill, emits false.
  globalVoiceMuted = true;
  assert.deepEqual(controller.sync(), []);
  assert.equal(pill.hidden, true);
  assert.equal(pill.children.length, 0);
  assert.equal(controller.needsRangeSync(), false);
  assert.deepEqual(transitions, [true, false]);

  // Unmute while peer still speaking -> restores speaker and emits true.
  globalVoiceMuted = false;
  const restored = controller.sync();
  assert.deepEqual(
    restored.map((p) => p.id),
    ['p1'],
  );
  assert.equal(pill.hidden, false);
  assert.equal(controller.needsRangeSync(), true);
  assert.deepEqual(transitions, [true, false, true]);
  controller.destroy();

  // Default isVoiceMuted falls back to getVoice()?.muted when omitted.
  const voiceState = { muted: false, isPeerMuted: () => false };
  const defaultTransitions = [];
  const defaultController = createActiveSpeakerHudController({
    pill,
    getSelf: () => self,
    others,
    getVoice: () => voiceState,
    onActiveSpeakersChange: (active) => defaultTransitions.push(active),
    t,
    getLocale: () => 'en',
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    doc,
  });

  assert.equal(defaultController.sync().length, 1);
  assert.deepEqual(defaultTransitions, [true]);
  voiceState.muted = true;
  assert.deepEqual(defaultController.sync(), []);
  assert.equal(pill.hidden, true);
  assert.deepEqual(defaultTransitions, [true, false]);
  voiceState.muted = false;
  assert.equal(defaultController.sync().length, 1);
  assert.deepEqual(defaultTransitions, [true, false, true]);
  defaultController.destroy();
});

test('hud-session gates music ducking on incoming voice audibility, keeps local speech ducking, and toggles #music-ducking-status', () => {
  assert.ok(MESSAGES.en['hud.musicDuckingActive'], 'Missing EN key hud.musicDuckingActive');
  assert.ok(MESSAGES.ko['hud.musicDuckingActive'], 'Missing KO key hud.musicDuckingActive');
  assert.match(
    SETTINGS_POPOVER_HTML,
    /<input id="music-volume"[^>]*>\s*<p id="music-ducking-status" class="audio-field-note" hidden><\/p>/,
    'Expected hidden #music-ducking-status note under #music-volume in SETTINGS_POPOVER_HTML',
  );

  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');

  // Verify wiring in createActiveSpeakerHudController, voiceButton, and voiceVolumeInput.
  assert.match(
    hudSrc,
    /createActiveSpeakerHudController\(\{[\s\S]*?isVoiceMuted:\s*\(\)\s*=>\s*!isIncomingVoiceAudible\(\)/,
    'Expected createActiveSpeakerHudController to receive isVoiceMuted',
  );
  const voiceBtnMatch = hudSrc.match(/voiceButton\.addEventListener\('click',[\s\S]*?\n\s*\}\);/);
  assert.ok(voiceBtnMatch, 'Expected voiceButton click handler in src/hud-session.js');
  assert.match(voiceBtnMatch[0], /activeSpeakerHud\.sync\(\);/);
  assert.match(voiceBtnMatch[0], /syncMusicDucking\(\);/);

  const settingsPopoverSrc = readFileSync(
    new URL('../src/hud-settings-popover.js', import.meta.url),
    'utf8',
  );
  const voiceVolMatch = settingsPopoverSrc.match(
    /voiceVolumeInput\?\.addEventListener\('input',[\s\S]*?\n\s*\}\);/,
  );
  assert.ok(
    voiceVolMatch,
    'Expected voiceVolumeInput input handler in src/hud-settings-popover.js',
  );
  assert.match(voiceVolMatch[0], /activeSpeakerHud\.sync\(\);/);
  assert.match(voiceVolMatch[0], /syncMusicDucking\(\);/);

  // Extract and execute the real ducking helpers from src/hud-session.js and src/hud-settings-popover.js.
  const duckingBlockMatch = hudSrc.match(
    /function isIncomingVoiceAudible\(\) \{[\s\S]*?function syncMusicDucking\(\) \{[\s\S]*?\n {2}\}/,
  );
  assert.ok(duckingBlockMatch, 'Expected ducking helpers in src/hud-session.js');
  const renderDuckMatch = settingsPopoverSrc.match(
    /function renderMusicDuckingStatus\(\) \{[\s\S]*?\n {2}\}/,
  );
  assert.ok(renderDuckMatch, 'Expected renderMusicDuckingStatus in src/hud-settings-popover.js');
  const syncVolMatch = settingsPopoverSrc.match(
    /function syncVolumeControls\(\) \{[\s\S]*?\n {2}\}/,
  );
  assert.ok(syncVolMatch, 'Expected syncVolumeControls in src/hud-settings-popover.js');

  const duckingCalls = [];
  const state = {
    voice: null,
    voiceMuted: false,
    voiceVolume: 1,
    musicDuckingEnabled: true,
    musicDuckingActive: false,
    quietMode: false,
    localVoiceSpeaking: false,
    hasAudibleRemoteSpeakers: false,
    activeZone: null,
    musicDuckingStatus: null,
  };

  const sandbox = {
    getVoice: () => state.voice,
    getVoiceMuted: () => state.voiceMuted,
    getVoiceVolume: () => state.voiceVolume,
    getSavedMicMode: () => 'toggle',
    getMusicDuckingEnabled: () => state.musicDuckingEnabled,
    getMusicDuckingActive: () => state.musicDuckingActive,
    privateZoneHud: { getActiveZone: () => state.activeZone },
    cocoAudio: {
      musicVolume: 0.8,
      sfxVolume: 1,
      setVoiceDucking: (active) => {
        duckingCalls.push(active);
      },
    },
    t,
    musicVolumeInput: null,
    musicVolumeValue: null,
    musicDuckingInput: null,
    sfxVolumeInput: null,
    sfxVolumeValue: null,
    voiceVolumeInput: null,
    voiceVolumeValue: null,
    micModeSelect: null,
  };
  for (const prop of [
    'musicDuckingEnabled',
    'musicDuckingActive',
    'quietMode',
    'localVoiceSpeaking',
    'hasAudibleRemoteSpeakers',
    'musicDuckingStatus',
  ]) {
    Object.defineProperty(sandbox, prop, {
      get: () => state[prop],
      set: (value) => {
        state[prop] = value;
      },
      enumerable: true,
    });
  }

  vm.createContext(sandbox);
  vm.runInContext(`${duckingBlockMatch[0]}\n${renderDuckMatch[0]}\n${syncVolMatch[0]}`, sandbox);
  sandbox.settingsPopoverController = {
    renderMusicDuckingStatus: sandbox.renderMusicDuckingStatus,
    syncVolumeControls: sandbox.syncVolumeControls,
  };

  setLocale('en');
  try {
    // 1. Before voice initializes (getVoice() === null), fallback to getVoiceMuted() blocks remote/zone ducking.
    state.voice = null;
    state.voiceMuted = true;
    state.hasAudibleRemoteSpeakers = true;
    state.activeZone = { id: 'meeting-room' };
    sandbox.syncMusicDucking();
    assert.equal(state.musicDuckingActive, false);
    assert.equal(duckingCalls.at(-1), false);

    // 2. Voice initialized and muted -> still no ducking for remote speakers or private zone.
    state.voice = { muted: true };
    state.voiceMuted = false;
    sandbox.syncMusicDucking();
    assert.equal(state.musicDuckingActive, false);
    assert.equal(duckingCalls.at(-1), false);

    // 3. Incoming voice unmuted but volume at 0% -> still no ducking for remote speakers or private zone.
    state.voice = { muted: false };
    state.voiceVolume = 0;
    sandbox.syncMusicDucking();
    assert.equal(state.musicDuckingActive, false);
    assert.equal(duckingCalls.at(-1), false);

    // 4. Local microphone speech still ducks music even when incoming voice is muted or 0% (and safely handles unmounted popover).
    state.voice = { muted: true };
    state.localVoiceSpeaking = true;
    sandbox.syncMusicDucking();
    assert.equal(state.musicDuckingActive, true);
    assert.equal(duckingCalls.at(-1), true);

    // 5. Mounting settings popover later syncs #music-ducking-status via syncVolumeControls().
    const statusEl = createFakeElement('p');
    statusEl.hidden = true;
    state.musicDuckingStatus = statusEl;
    sandbox.syncVolumeControls();
    assert.equal(statusEl.hidden, false);
    assert.equal(statusEl.textContent, MESSAGES.en['hud.musicDuckingActive']);
    assert.equal(statusEl.dataset.tone, 'active');

    // 6. Locale switch updates #music-ducking-status text.
    setLocale('ko');
    sandbox.renderMusicDuckingStatus();
    assert.equal(statusEl.hidden, false);
    assert.equal(statusEl.textContent, MESSAGES.ko['hud.musicDuckingActive']);
    setLocale('en');

    // 7. Local speech stops while muted -> ducking turns off and hides #music-ducking-status.
    state.localVoiceSpeaking = false;
    sandbox.syncMusicDucking();
    assert.equal(state.musicDuckingActive, false);
    assert.equal(statusEl.hidden, true);
    assert.equal(statusEl.textContent, '');
    assert.equal(statusEl.dataset.tone, undefined);

    // 8. Unmuting with non-zero volume re-enables ducking and shows #music-ducking-status.
    state.voice = { muted: false };
    state.voiceVolume = 0.75;
    sandbox.syncMusicDucking();
    assert.equal(state.musicDuckingActive, true);
    assert.equal(statusEl.hidden, false);
    assert.equal(statusEl.textContent, MESSAGES.en['hud.musicDuckingActive']);
    assert.equal(statusEl.dataset.tone, 'active');
  } finally {
    setLocale('en');
  }
});
