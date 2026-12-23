import assert from 'node:assert/strict';
import { test } from 'node:test';
import { wireFocusTrap } from '../src/focus.js';

function createFocusTrapHarness(elementIds = ['first', 'middle', 'last']) {
  const listeners = new Map();
  const body = { id: 'body' };

  const target = {
    body,
    activeElement: body,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchKeyDown(overrides = {}) {
      const event = {
        key: 'Tab',
        shiftKey: false,
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
        ...overrides,
      };
      for (const fn of [...(listeners.get('keydown') ?? [])]) {
        fn(event);
      }
      return event;
    },
    listenerCount(type = 'keydown') {
      return listeners.get(type)?.size ?? 0;
    },
  };

  const elements = elementIds.map((id) => {
    const el = {
      id,
      focusCalls: [],
      hasAttribute: () => false,
      getAttribute: () => null,
      closest: () => null,
      getBoundingClientRect: () => ({ width: 100, height: 32 }),
      focus(options) {
        el.focusCalls.push(options);
        target.activeElement = el;
      },
    };
    return el;
  });

  const container = {
    hidden: false,
    ownerDocument: target,
    contains: (node) => elements.includes(node),
    querySelectorAll: () => elements,
  };

  return { target, body, container, elements };
}

function withMockWindow(fn) {
  const prevWindow = globalThis.window;
  globalThis.window = {
    getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
  };
  try {
    return fn();
  } finally {
    globalThis.window = prevWindow;
  }
}

test('wireFocusTrap ignores Tab events when the modal is inactive', () => {
  withMockWindow(() => {
    const { target, container, elements } = createFocusTrapHarness();
    const cleanup = wireFocusTrap(container, { isOpen: () => false, target });

    target.activeElement = elements[2];
    const event = target.dispatchKeyDown({ key: 'Tab' });

    assert.equal(event.defaultPrevented, false);
    assert.equal(target.activeElement, elements[2]);
    assert.equal(elements[0].focusCalls.length, 0);

    cleanup();
  });
});

test('wireFocusTrap ignores non-Tab keys while the modal is open', () => {
  withMockWindow(() => {
    const { target, container, elements } = createFocusTrapHarness();
    const cleanup = wireFocusTrap(container, { isOpen: () => true, target });

    target.activeElement = elements[2];
    const escapeEvent = target.dispatchKeyDown({ key: 'Escape' });
    const enterEvent = target.dispatchKeyDown({ key: 'Enter' });

    assert.equal(escapeEvent.defaultPrevented, false);
    assert.equal(enterEvent.defaultPrevented, false);
    assert.equal(target.activeElement, elements[2]);

    cleanup();
  });
});

test('wireFocusTrap prevents default and does not throw when no focusable elements exist', () => {
  withMockWindow(() => {
    const { target, container } = createFocusTrapHarness([]);
    const cleanup = wireFocusTrap(container, { isOpen: () => true, target });

    const tabEvent = target.dispatchKeyDown({ key: 'Tab' });
    const shiftTabEvent = target.dispatchKeyDown({ key: 'Tab', shiftKey: true });

    assert.equal(tabEvent.defaultPrevented, true);
    assert.equal(shiftTabEvent.defaultPrevented, true);

    cleanup();
  });
});

test('wireFocusTrap wraps Tab from last to first and Shift+Tab from first to last with preventScroll', () => {
  withMockWindow(() => {
    const { target, container, elements } = createFocusTrapHarness(['first', 'middle', 'last']);
    const [first, , last] = elements;
    const cleanup = wireFocusTrap(container, { isOpen: () => true, target });

    // Forward wrap: last -> first
    target.activeElement = last;
    const forward = target.dispatchKeyDown({ key: 'Tab', shiftKey: false });
    assert.equal(forward.defaultPrevented, true);
    assert.equal(target.activeElement, first);
    assert.deepEqual(first.focusCalls, [{ preventScroll: true }]);

    // Backward wrap: first -> last
    const backward = target.dispatchKeyDown({ key: 'Tab', shiftKey: true });
    assert.equal(backward.defaultPrevented, true);
    assert.equal(target.activeElement, last);
    assert.deepEqual(last.focusCalls, [{ preventScroll: true }]);

    cleanup();
  });
});

test('wireFocusTrap allows intermediate Tab and Shift+Tab focus movement to pass through', () => {
  withMockWindow(() => {
    const { target, container, elements } = createFocusTrapHarness(['first', 'middle', 'last']);
    const [first, middle, last] = elements;
    const cleanup = wireFocusTrap(container, { isOpen: () => true, target });

    // Tab from first or middle passes through
    target.activeElement = first;
    assert.equal(target.dispatchKeyDown({ key: 'Tab', shiftKey: false }).defaultPrevented, false);

    target.activeElement = middle;
    assert.equal(target.dispatchKeyDown({ key: 'Tab', shiftKey: false }).defaultPrevented, false);

    // Shift+Tab from last or middle passes through
    target.activeElement = last;
    assert.equal(target.dispatchKeyDown({ key: 'Tab', shiftKey: true }).defaultPrevented, false);

    target.activeElement = middle;
    assert.equal(target.dispatchKeyDown({ key: 'Tab', shiftKey: true }).defaultPrevented, false);

    assert.equal(first.focusCalls.length, 0);
    assert.equal(middle.focusCalls.length, 0);
    assert.equal(last.focusCalls.length, 0);

    cleanup();
  });
});

test('wireFocusTrap recovers focus when activeElement sits outside the container', () => {
  withMockWindow(() => {
    const { target, body, container, elements } = createFocusTrapHarness([
      'first',
      'middle',
      'last',
    ]);
    const [first, , last] = elements;
    const cleanup = wireFocusTrap(container, { isOpen: () => true, target });

    // Tab from outside -> first
    target.activeElement = body;
    const forward = target.dispatchKeyDown({ key: 'Tab', shiftKey: false });
    assert.equal(forward.defaultPrevented, true);
    assert.equal(target.activeElement, first);
    assert.deepEqual(first.focusCalls, [{ preventScroll: true }]);

    // Shift+Tab from outside -> last
    target.activeElement = body;
    const backward = target.dispatchKeyDown({ key: 'Tab', shiftKey: true });
    assert.equal(backward.defaultPrevented, true);
    assert.equal(target.activeElement, last);
    assert.deepEqual(last.focusCalls, [{ preventScroll: true }]);

    cleanup();
  });
});

test('wireFocusTrap cleanup removes the keydown listener', () => {
  withMockWindow(() => {
    const { target, container, elements } = createFocusTrapHarness(['first', 'last']);
    const [first, last] = elements;
    const cleanup = wireFocusTrap(container, { isOpen: () => true, target });

    assert.equal(target.listenerCount('keydown'), 1);
    cleanup();
    assert.equal(target.listenerCount('keydown'), 0);

    target.activeElement = last;
    const event = target.dispatchKeyDown({ key: 'Tab' });
    assert.equal(event.defaultPrevented, false);
    assert.equal(target.activeElement, last);
    assert.equal(first.focusCalls.length, 0);
  });
});

test('wireFocusTrap falls back to !container.hidden when isOpen is omitted and handles missing inputs', () => {
  withMockWindow(() => {
    const { target, container, elements } = createFocusTrapHarness(['only']);
    const [only] = elements;
    container.hidden = true;

    const cleanup = wireFocusTrap(container, { target });
    target.activeElement = only;
    assert.equal(target.dispatchKeyDown({ key: 'Tab' }).defaultPrevented, false);

    container.hidden = false;
    assert.equal(target.dispatchKeyDown({ key: 'Tab' }).defaultPrevented, true);
    assert.deepEqual(only.focusCalls, [{ preventScroll: true }]);

    cleanup();

    const noop = wireFocusTrap(null, { target });
    assert.equal(typeof noop, 'function');
    assert.equal(target.listenerCount('keydown'), 0);
    noop();
  });
});
