import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAnnouncer } from '../src/announcer.js';
import {
  createConnectionBannerController,
  formatCooldownClock,
  isAriaDisabled,
} from '../src/connection-banner.js';
import { createReconnectController } from '../src/reconnect.js';

function createMockElement(id, docState) {
  const attrs = new Map();
  const children = new Set();
  const el = {
    id,
    hidden: false,
    disabled: false,
    textContent: '',
    dataset: {},
    focusCalls: [],
    addChild(child) {
      children.add(child);
      return child;
    },
    contains(target) {
      if (!target) return false;
      if (target === el) return true;
      for (const child of children) {
        if (child.contains(target)) return true;
      }
      return false;
    },
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    removeAttribute(name) {
      attrs.delete(name);
    },
    focus(opts) {
      el.focusCalls.push(opts ?? null);
      docState.activeElement = el;
    },
  };
  return el;
}

function createHarness() {
  const docState = { activeElement: null };
  const bannerEl = createMockElement('connection-banner', docState);
  bannerEl.hidden = true;
  const messageEl = bannerEl.addChild(createMockElement('connection-message', docState));
  const actionsEl = bannerEl.addChild(createMockElement('connection-actions', docState));
  const retryButtonEl = actionsEl.addChild(createMockElement('retry-connect', docState));
  const mainPlazaButtonEl = actionsEl.addChild(createMockElement('join-main-plaza', docState));
  mainPlazaButtonEl.hidden = true;
  const returnButtonEl = actionsEl.addChild(createMockElement('return-arrival', docState));
  const hudTitleEl = createMockElement('hud-title', docState);
  const worldEl = createMockElement('world', docState);
  const politeEl = { textContent: '' };
  const assertiveEl = { textContent: '' };

  const frames = [];
  const announcer = createAnnouncer({
    politeEl,
    assertiveEl,
    scheduleFrame: (fn) => {
      frames.push(fn);
      return frames.length;
    },
    cancelFrame: () => {},
  });

  let nextTimerId = 1;
  const timers = new Map();
  let nextIntervalId = 1;
  const intervals = new Map();
  const controller = createConnectionBannerController({
    bannerEl,
    messageEl,
    actionsEl,
    retryButtonEl,
    mainPlazaButtonEl,
    doc: docState,
    focusFallback: () => hudTitleEl.focus({ preventScroll: true }),
    announcer,
    schedule: (fn, ms) => {
      const id = nextTimerId++;
      timers.set(id, { fn, ms });
      return id;
    },
    unschedule: (id) => {
      timers.delete(id);
    },
    scheduleInterval: (fn, ms) => {
      const id = nextIntervalId++;
      intervals.set(id, { fn, ms });
      return id;
    },
    unscheduleInterval: (id) => {
      intervals.delete(id);
    },
  });

  function flushFrames() {
    while (frames.length > 0) {
      const fn = frames.shift();
      fn();
    }
  }

  function flushTimers() {
    for (const [id, { fn }] of [...timers.entries()]) {
      timers.delete(id);
      fn();
    }
  }

  function tickIntervals() {
    for (const [id, { fn }] of [...intervals.entries()]) {
      if (intervals.has(id)) {
        fn();
      }
    }
  }

  return {
    docState,
    bannerEl,
    messageEl,
    actionsEl,
    retryButtonEl,
    mainPlazaButtonEl,
    returnButtonEl,
    hudTitleEl,
    worldEl,
    politeEl,
    assertiveEl,
    controller,
    intervals,
    flushFrames,
    flushTimers,
    tickIntervals,
  };
}

test('activating #retry-connect keeps focus via aria-disabled="true" and blocks repeat activation', () => {
  const h = createHarness();
  let attempts = 0;

  const reconnect = createReconnectController({
    maxAttempts: 3,
    baseDelayMs: 1000,
    onAttempt: () => {
      attempts += 1;
    },
    onStateChange: ({ state, attempt, maxAttempts }) => {
      if (state === 'waiting') {
        h.controller.show(
          'reconnecting',
          `Connection lost. Reconnecting (attempt ${attempt + 1} of ${maxAttempts})…`,
          { showActions: true, retryDisabled: false },
        );
      } else if (state === 'connecting') {
        h.controller.show('reconnecting', `Reconnecting (attempt ${attempt} of ${maxAttempts})…`, {
          showActions: true,
          retryDisabled: true,
        });
      }
    },
    schedule: () => 1,
    unschedule: () => {},
  });

  reconnect.handleDisconnect();
  h.retryButtonEl.focus();
  assert.equal(h.docState.activeElement, h.retryButtonEl);
  assert.equal(isAriaDisabled(h.retryButtonEl), false);

  function activateRetry() {
    if (isAriaDisabled(h.retryButtonEl)) return;
    reconnect.retryNow();
  }

  // First activation enters connecting state synchronously
  activateRetry();
  assert.equal(attempts, 1);
  assert.equal(h.retryButtonEl.disabled, false, 'must not set native disabled=true');
  assert.equal(h.retryButtonEl.getAttribute('aria-disabled'), 'true');
  assert.equal(
    h.docState.activeElement,
    h.retryButtonEl,
    'focus must remain on #retry-connect during connecting',
  );

  // Repeat activation while connecting is ignored
  activateRetry();
  assert.equal(attempts, 1);

  h.flushFrames();
  assert.equal(h.politeEl.textContent, 'Reconnecting (attempt 1 of 3)…');
});

test('hiding #connection-banner or #connection-actions moves focus from inside the banner to #hud-title', () => {
  const h = createHarness();

  // Case 1: showActions: false (reconnected state) while focus is on #retry-connect
  h.controller.show('reconnecting', 'Connection lost. Reconnecting…', {
    showActions: true,
    retryDisabled: false,
  });
  h.retryButtonEl.focus();
  assert.equal(h.docState.activeElement, h.retryButtonEl);

  h.controller.show('reconnected', 'Reconnected at Marigold Bridge.', {
    showActions: false,
    autoDismissMs: 4500,
  });
  assert.equal(h.actionsEl.hidden, true);
  assert.equal(h.docState.activeElement, h.hudTitleEl);
  assert.deepEqual(h.hudTitleEl.focusCalls.at(-1), { preventScroll: true });

  // Case 2: autoDismissMs expires while focus is inside the banner
  h.returnButtonEl.focus();
  assert.equal(h.docState.activeElement, h.returnButtonEl);
  h.flushTimers();
  assert.equal(h.bannerEl.hidden, true);
  assert.equal(h.docState.activeElement, h.hudTitleEl);

  // Case 3: explicit hide() while focus is on #return-arrival
  h.controller.show('offline', 'Unable to reconnect to the district.', {
    showActions: true,
    retryDisabled: false,
  });
  h.flushFrames();
  assert.equal(h.assertiveEl.textContent, 'Unable to reconnect to the district.');

  h.returnButtonEl.focus();
  h.controller.hide();
  assert.equal(h.bannerEl.hidden, true);
  assert.equal(h.docState.activeElement, h.hudTitleEl);

  // Case 4: focus outside the banner is preserved when banner hides
  h.controller.show('reconnecting', 'Reconnecting…', { showActions: true });
  h.worldEl.focus();
  const prevHudFocusCalls = h.hudTitleEl.focusCalls.length;
  h.controller.hide();
  assert.equal(h.docState.activeElement, h.worldEl);
  assert.equal(h.hudTitleEl.focusCalls.length, prevHudFocusCalls);
});

test('degraded state shows non-blocking polite warning, clears on recovery, and yields to disconnect banners', () => {
  const h = createHarness();

  const shown = h.controller.show(
    'degraded',
    'Poor connection — some outgoing voice audio is being dropped.',
  );
  assert.equal(shown, true);
  assert.equal(h.bannerEl.hidden, false);
  assert.equal(h.bannerEl.dataset.state, 'degraded');
  assert.equal(h.controller.getState(), 'degraded');
  assert.equal(h.actionsEl.hidden, true, 'degraded warning must be non-blocking without actions');

  h.flushFrames();
  assert.equal(
    h.politeEl.textContent,
    'Poor connection — some outgoing voice audio is being dropped.',
  );
  assert.equal(
    h.assertiveEl.textContent,
    '',
    'degraded warning must not use assertive live region',
  );

  // Recovery clears the degraded banner
  assert.equal(h.controller.hideIfState('degraded'), true);
  assert.equal(h.bannerEl.hidden, true);
  assert.equal(h.controller.getState(), null);

  // Degraded yields immediately to reconnecting, and cannot overwrite it
  h.controller.show('degraded', 'Poor connection — some outgoing voice audio is being dropped.');
  h.controller.show('reconnecting', 'Connection lost. Reconnecting (attempt 1 of 3)…', {
    showActions: true,
    retryDisabled: false,
  });
  assert.equal(h.bannerEl.dataset.state, 'reconnecting');
  assert.equal(h.actionsEl.hidden, false);

  const blocked = h.controller.show(
    'degraded',
    'Poor connection — some outgoing voice audio is being dropped.',
  );
  assert.equal(blocked, false, 'degraded must not overwrite reconnecting banner');
  assert.equal(h.bannerEl.dataset.state, 'reconnecting');
  assert.equal(
    h.controller.hideIfState('degraded'),
    false,
    'degraded recovery must not hide reconnecting banner',
  );
  assert.equal(h.bannerEl.hidden, false);

  // Offline also takes priority over degraded
  h.controller.show('offline', 'Unable to reconnect to the district.', {
    showActions: true,
    retryDisabled: false,
  });
  assert.equal(h.controller.show('degraded', 'Audio drops'), false);
  assert.equal(h.bannerEl.dataset.state, 'offline');
  h.flushFrames();
  assert.equal(h.assertiveEl.textContent, 'Unable to reconnect to the district.');
});

test('countdown ticks update messageEl every second without repeating screen-reader announcements', () => {
  const h = createHarness();
  const format = (seconds) => `Connection lost. Reconnecting in ${seconds}s (attempt 2 of 5)…`;

  h.controller.show('reconnecting', format(3), {
    showActions: true,
    retryDisabled: false,
    countdownSeconds: 3,
    formatCountdown: format,
  });

  assert.equal(h.messageEl.textContent, format(3));
  assert.equal(h.intervals.size, 1);
  assert.equal([...h.intervals.values()][0].ms, 1_000);

  h.flushFrames();
  assert.equal(h.politeEl.textContent, format(3));

  // Clear live region and verify subsequent ticks only update messageEl
  h.politeEl.textContent = '';

  h.tickIntervals();
  h.flushFrames();
  assert.equal(h.messageEl.textContent, format(2));
  assert.equal(
    h.politeEl.textContent,
    '',
    'countdown ticks must not re-announce to screen readers',
  );

  h.tickIntervals();
  h.flushFrames();
  assert.equal(h.messageEl.textContent, format(1));
  assert.equal(h.politeEl.textContent, '');

  h.tickIntervals();
  h.flushFrames();
  assert.equal(h.messageEl.textContent, format(0));
  assert.equal(h.intervals.size, 0, 'countdown interval must clear once it reaches 0');
});

test('countdown interval is cleared on subsequent show, hide, and destroy', () => {
  const h = createHarness();
  const format = (seconds) => `Connection lost. Reconnecting in ${seconds}s…`;

  // 1. Subsequent show() clears active countdown so old timer cannot overwrite new message
  h.controller.show('reconnecting', format(4), {
    showActions: true,
    retryDisabled: false,
    countdownSeconds: 4,
    formatCountdown: format,
  });
  assert.equal(h.intervals.size, 1);

  // Blocked degraded show() must NOT clear the active waiting countdown
  assert.equal(h.controller.show('degraded', 'Poor connection'), false);
  assert.equal(h.intervals.size, 1);

  h.controller.show('reconnecting', 'Reconnecting (attempt 2 of 5)…', {
    showActions: true,
    retryDisabled: true,
  });
  assert.equal(h.intervals.size, 0, 'subsequent show must clear prior countdown interval');
  assert.equal(h.messageEl.textContent, 'Reconnecting (attempt 2 of 5)…');

  // 2. hide() clears active countdown
  h.controller.show('reconnecting', format(8), {
    showActions: true,
    retryDisabled: false,
    countdownSeconds: 8,
    formatCountdown: format,
  });
  assert.equal(h.intervals.size, 1);
  h.controller.hide();
  assert.equal(h.intervals.size, 0, 'hide() must clear active countdown interval');

  // 3. destroy() clears active countdown
  h.controller.show('reconnecting', format(16), {
    showActions: true,
    retryDisabled: false,
    countdownSeconds: 16,
    formatCountdown: format,
  });
  assert.equal(h.intervals.size, 1);
  h.controller.destroy();
  assert.equal(h.intervals.size, 0, 'destroy() must clear active countdown interval');
});

test('formatCooldownClock formats M:SS values cleanly', () => {
  assert.equal(formatCooldownClock(0), '0:00');
  assert.equal(formatCooldownClock(5), '0:05');
  assert.equal(formatCooldownClock(60), '1:00');
  assert.equal(formatCooldownClock(298), '4:58');
  assert.equal(formatCooldownClock(300), '5:00');
  assert.equal(formatCooldownClock(-10), '0:00');
});

test('kicked state shows Main Plaza action, disables retry during cooldown, announces assertively once, and enables retry at zero', () => {
  const h = createHarness();
  let endedCount = 0;

  h.controller.show(
    'kicked',
    'You were removed from this room by the host. You can rejoin in 0:02.',
    {
      showActions: true,
      showMainPlaza: true,
      retryDisabled: true,
      enableRetryOnCountdownEnd: true,
      countdownSeconds: 2,
      formatCountdown: (seconds) =>
        seconds <= 0
          ? 'You were removed from this room by the host. You can try rejoining now or head to Main Plaza.'
          : `You were removed from this room by the host. You can rejoin in ${formatCooldownClock(seconds)}.`,
      formatRetryLabel: (seconds) =>
        seconds <= 0 ? 'Rejoin room' : `Rejoin in ${formatCooldownClock(seconds)}`,
      onCountdownEnd: () => {
        endedCount += 1;
        h.controller.updateMessage(
          'You were removed from this room by the host. You can try rejoining now or head to Main Plaza.',
        );
      },
    },
  );

  assert.equal(h.bannerEl.hidden, false);
  assert.equal(h.bannerEl.dataset.state, 'kicked');
  assert.equal(h.mainPlazaButtonEl.hidden, false);
  assert.equal(h.retryButtonEl.getAttribute('aria-disabled'), 'true');
  assert.equal(h.retryButtonEl.textContent, 'Rejoin in 0:02');
  assert.equal(isAriaDisabled(h.retryButtonEl), true);

  // Degraded cannot overwrite kicked state
  assert.equal(h.controller.show('degraded', 'Poor connection'), false);
  assert.equal(h.bannerEl.dataset.state, 'kicked');

  // Assertive live announcement on initial kick
  h.flushFrames();
  assert.equal(
    h.assertiveEl.textContent,
    'You were removed from this room by the host. You can rejoin in 0:02.',
  );
  h.assertiveEl.textContent = '';
  h.politeEl.textContent = '';

  // Tick 1: silent update to 0:01, retry remains aria-disabled
  h.tickIntervals();
  h.flushFrames();
  assert.equal(
    h.messageEl.textContent,
    'You were removed from this room by the host. You can rejoin in 0:01.',
  );
  assert.equal(h.retryButtonEl.textContent, 'Rejoin in 0:01');
  assert.equal(isAriaDisabled(h.retryButtonEl), true);
  assert.equal(h.assertiveEl.textContent, '');
  assert.equal(h.politeEl.textContent, '');

  // Tick 2: reaches 0, re-enables retry as Rejoin room and invokes onCountdownEnd
  h.tickIntervals();
  h.flushFrames();
  assert.equal(h.intervals.size, 0);
  assert.equal(isAriaDisabled(h.retryButtonEl), false);
  assert.equal(h.retryButtonEl.textContent, 'Rejoin room');
  assert.equal(endedCount, 1);

  // Hide resets Main Plaza visibility and clears state
  h.mainPlazaButtonEl.focus();
  h.controller.hide();
  assert.equal(h.bannerEl.hidden, true);
  assert.equal(h.mainPlazaButtonEl.hidden, true);
  assert.equal(h.docState.activeElement, h.hudTitleEl);
});
