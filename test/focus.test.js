import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  findAdjacentEntry,
  isFocusableElement,
  reconcileChildren,
  restoreFocusBeforeHide,
  wireFocusTrap,
} from '../src/focus.js';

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

function createMockDom({ blurOnInsertBefore = false, withChildRemove = true } = {}) {
  const doc = {
    activeElement: null,
    body: null,
  };

  function makeEl(id) {
    const el = {
      id,
      parentNode: null,
      childNodes: [],
      insertBeforeCalls: 0,
      focusCount: 0,
      lastFocusOptions: null,
      focus(opts) {
        el.focusCount += 1;
        el.lastFocusOptions = opts ?? null;
        doc.activeElement = el;
      },
      contains(node) {
        if (!node) return false;
        if (node === el) return true;
        return el.childNodes.some((child) => child.contains(node));
      },
      removeChild(child) {
        const idx = el.childNodes.indexOf(child);
        if (idx !== -1) {
          el.childNodes.splice(idx, 1);
          child.parentNode = null;
          if (doc.activeElement && child.contains(doc.activeElement)) {
            doc.activeElement = doc.body;
          }
        }
        return child;
      },
      insertBefore(node, ref) {
        el.insertBeforeCalls += 1;
        const hadFocus = Boolean(doc.activeElement && node.contains(doc.activeElement));
        if (node.parentNode) {
          const oldIdx = node.parentNode.childNodes.indexOf(node);
          if (oldIdx !== -1) node.parentNode.childNodes.splice(oldIdx, 1);
        }
        node.parentNode = el;
        if (ref === null || ref === undefined) {
          el.childNodes.push(node);
        } else {
          const refIdx = el.childNodes.indexOf(ref);
          if (refIdx === -1) el.childNodes.push(node);
          else el.childNodes.splice(refIdx, 0, node);
        }
        if (blurOnInsertBefore && hadFocus) {
          doc.activeElement = doc.body;
        }
        return node;
      },
    };
    if (withChildRemove) {
      el.remove = () => {
        if (el.parentNode) el.parentNode.removeChild(el);
      };
    }
    return el;
  }

  doc.body = makeEl('body');
  doc.activeElement = doc.body;
  return { doc, makeEl };
}

test('reconcileChildren reuses existing nodes in place and removes stale children', () => {
  const { doc, makeEl } = createMockDom();
  const parent = makeEl('parent');
  const a = makeEl('a');
  const b = makeEl('b');
  const c = makeEl('c');

  reconcileChildren(parent, [a, b], doc);
  assert.deepEqual(parent.childNodes, [a, b]);
  assert.equal(parent.insertBeforeCalls, 2);

  // Reconciling the same order reuses nodes without calling insertBefore again.
  reconcileChildren(parent, [a, b], doc);
  assert.deepEqual(parent.childNodes, [a, b]);
  assert.equal(parent.insertBeforeCalls, 2);

  // Removing `a` and appending `c` keeps `b` in place and only inserts `c`.
  reconcileChildren(parent, [b, c], doc);
  assert.deepEqual(parent.childNodes, [b, c]);
  assert.equal(a.parentNode, null);
  assert.equal(parent.insertBeforeCalls, 3);
});

test('reconcileChildren falls back to parent.removeChild when child.remove is unavailable', () => {
  const { doc, makeEl } = createMockDom({ withChildRemove: false });
  const parent = makeEl('parent');
  const a = makeEl('a');
  const b = makeEl('b');

  reconcileChildren(parent, [a, b], doc);
  reconcileChildren(parent, [b], doc);
  assert.deepEqual(parent.childNodes, [b]);
  assert.equal(a.parentNode, null);
});

test('reconcileChildren restores focus on moved node or focused descendant when insertBefore blurs', () => {
  const { doc, makeEl } = createMockDom({ blurOnInsertBefore: true });
  const parent = makeEl('parent');
  const a = makeEl('a');
  const b = makeEl('b');
  const c = makeEl('c');
  const innerBtn = makeEl('inner-btn');
  c.insertBefore(innerBtn, null);

  reconcileChildren(parent, [a, b, c], doc);

  // Focus directly on a moved node.
  b.focus();
  reconcileChildren(parent, [b, a, c], doc);
  assert.deepEqual(parent.childNodes, [b, a, c]);
  assert.equal(doc.activeElement, b);
  assert.deepEqual(b.lastFocusOptions, { preventScroll: true });

  // Focus on a descendant inside a moved node.
  innerBtn.focus();
  reconcileChildren(parent, [c, b, a], doc);
  assert.deepEqual(parent.childNodes, [c, b, a]);
  assert.equal(doc.activeElement, innerBtn);
  assert.deepEqual(innerBtn.lastFocusOptions, { preventScroll: true });
});

test('reconcileChildren falls back to replaceChildren when childNodes or insertBefore is missing', () => {
  const received = [];
  const minimalParent = {
    replaceChildren(...nodes) {
      received.push(...nodes);
    },
  };
  const nodes = [{ id: 'x' }, { id: 'y' }];
  reconcileChildren(minimalParent, nodes, null);
  assert.deepEqual(received, nodes);

  // Parent without childNodes, insertBefore, or replaceChildren does not throw.
  assert.doesNotThrow(() => reconcileChildren({}, nodes, null));
});

test('reconcileChildren handles omitted doc in non-DOM and global document environments', () => {
  assert.equal(typeof document, 'undefined');

  const { makeEl } = createMockDom({ blurOnInsertBefore: true });
  const parent = makeEl('parent');
  const a = makeEl('a');
  const b = makeEl('b');

  // Works cleanly when doc is omitted and global document is undefined.
  assert.doesNotThrow(() => reconcileChildren(parent, [a, b]));
  assert.deepEqual(parent.childNodes, [a, b]);

  // Uses globalThis.document when doc is omitted in a DOM environment.
  const dom = createMockDom({ blurOnInsertBefore: true });
  const domParent = dom.makeEl('dom-parent');
  const first = dom.makeEl('first');
  const second = dom.makeEl('second');

  const hadOwnDocument = Object.hasOwn(globalThis, 'document');
  const prevDocument = globalThis.document;
  globalThis.document = dom.doc;
  try {
    reconcileChildren(domParent, [first, second]);
    second.focus();
    reconcileChildren(domParent, [second, first]);
    assert.deepEqual(domParent.childNodes, [second, first]);
    assert.equal(dom.doc.activeElement, second);
    assert.deepEqual(second.lastFocusOptions, { preventScroll: true });
  } finally {
    if (hadOwnDocument) globalThis.document = prevDocument;
    else delete globalThis.document;
  }
});

test('findAdjacentEntry prefers next surviving key, falls back to previous, and returns null if none', () => {
  const previousKeys = ['a', 'b', 'c', 'd'];

  // Prefers next surviving entry after focusedKey, skipping removed keys in between.
  const forwardMap = new Map([
    ['a', { id: 'a' }],
    ['d', { id: 'd' }],
  ]);
  assert.deepEqual(findAdjacentEntry(previousKeys, 'b', forwardMap), { id: 'd' });

  // Falls back to previous surviving entry when no later keys survive.
  const backwardMap = new Map([
    ['a', { id: 'a' }],
    ['b', { id: 'b' }],
  ]);
  assert.deepEqual(findAdjacentEntry(previousKeys, 'd', backwardMap), { id: 'b' });

  // Returns null when focusedKey is not in previousKeys.
  assert.equal(findAdjacentEntry(previousKeys, 'missing', forwardMap), null);

  // Returns null when nextMap has no surviving entries from previousKeys.
  assert.equal(findAdjacentEntry(previousKeys, 'b', new Map()), null);
});

test('reconcileChildren moves only changed roster rows on a 2-peer swap and preserves focus on a peer volume slider', () => {
  const { doc, makeEl } = createMockDom({ blurOnInsertBefore: true });
  const roster = makeEl('roster');
  const selfRow = makeEl('self');
  const inRangeHeading = makeEl('in-range-heading');
  const outOfRangeHeading = makeEl('out-of-range-heading');
  const peers = Array.from({ length: 24 }, (_, idx) => {
    const li = makeEl(`peer-${idx}`);
    const volumeSlider = makeEl(`slider-${idx}`);
    volumeSlider.type = 'range';
    li.insertBefore(volumeSlider, null);
    return { li, volumeSlider };
  });

  const initialOrder = [
    selfRow,
    inRangeHeading,
    ...peers.slice(0, 12).map((p) => p.li),
    outOfRangeHeading,
    ...peers.slice(12).map((p) => p.li),
  ];
  reconcileChildren(roster, initialOrder, doc);
  assert.equal(roster.childNodes.length, 27);

  // Focus the volume slider inside peer-4, then swap peer-3 and peer-4.
  peers[4].volumeSlider.focus();
  assert.equal(doc.activeElement, peers[4].volumeSlider);
  roster.insertBeforeCalls = 0;

  const swappedOrder = [...initialOrder];
  const idx3 = swappedOrder.indexOf(peers[3].li);
  const idx4 = swappedOrder.indexOf(peers[4].li);
  [swappedOrder[idx3], swappedOrder[idx4]] = [swappedOrder[idx4], swappedOrder[idx3]];

  reconcileChildren(roster, swappedOrder, doc);

  // Only the single moved peer row should be reinserted; all other 26 nodes stay untouched.
  assert.equal(roster.insertBeforeCalls, 1);
  assert.deepEqual(roster.childNodes, swappedOrder);
  assert.equal(doc.activeElement, peers[4].volumeSlider);
  assert.deepEqual(peers[4].volumeSlider.lastFocusOptions, { preventScroll: true });

  // Steady-state reconcile with identical order performs 0 insertBefore mutations.
  roster.insertBeforeCalls = 0;
  reconcileChildren(roster, swappedOrder, doc);
  assert.equal(roster.insertBeforeCalls, 0);
  assert.equal(doc.activeElement, peers[4].volumeSlider);
});

test('isFocusableElement checks disabled, hidden, inert, disconnected, closed details, and computed styles', () => {
  const { doc, makeEl } = createMockDom();
  const makeTyped = (tagName, id) => {
    const el = makeEl(id);
    el.tagName = tagName.toUpperCase();
    el.isConnected = true;
    el.hidden = false;
    el.disabled = false;
    el.inert = false;
    el.open = false;
    el.parentElement = null;
    const origInsert = el.insertBefore;
    el.insertBefore = (node, ref) => {
      const result = origInsert(node, ref);
      node.parentElement = el;
      return result;
    };
    return el;
  };

  const details = makeTyped('details', 'room-switcher');
  const summary = makeTyped('summary', 'room-trigger');
  const popover = makeTyped('div', 'room-popover');
  const chip = makeTyped('button', 'room-chip');
  details.insertBefore(summary, null);
  details.insertBefore(popover, null);
  popover.insertBefore(chip, null);
  doc.body.insertBefore(details, null);
  doc.contains = (node) => doc.body.contains(node);

  // Closed <details>: summary is focusable, popover chip is not
  assert.equal(isFocusableElement(summary, doc), true);
  assert.equal(isFocusableElement(chip, doc), false);

  // Open <details>: both summary and chip are focusable
  details.open = true;
  assert.equal(isFocusableElement(chip, doc), true);

  // Disabled / hidden / inert / disconnected checks
  chip.disabled = true;
  assert.equal(isFocusableElement(chip, doc), false);
  chip.disabled = false;

  popover.hidden = true;
  assert.equal(isFocusableElement(chip, doc), false);
  popover.hidden = false;

  popover.inert = true;
  assert.equal(isFocusableElement(chip, doc), false);
  popover.inert = false;

  chip.isConnected = false;
  assert.equal(isFocusableElement(chip, doc), false);
  chip.isConnected = true;

  // Computed display:none / visibility:hidden via doc.defaultView
  doc.defaultView = {
    getComputedStyle: (node) => ({
      display: node === summary ? 'none' : 'block',
      visibility: node === popover ? 'hidden' : 'visible',
    }),
  };
  assert.equal(isFocusableElement(summary, doc), false);
  assert.equal(isFocusableElement(chip, doc), false);
});

test('restoreFocusBeforeHide guards contained focus, excludes <details> summary, skips hiding candidates, and falls back', () => {
  const { doc, makeEl } = createMockDom();
  const makeTyped = (tagName, id) => {
    const el = makeEl(id);
    el.tagName = tagName.toUpperCase();
    el.isConnected = true;
    el.hidden = false;
    el.disabled = false;
    el.inert = false;
    el.open = true;
    el.parentElement = null;
    const origInsert = el.insertBefore;
    el.insertBefore = (node, ref) => {
      const result = origInsert(node, ref);
      node.parentElement = el;
      return result;
    };
    return el;
  };

  const details = makeTyped('details', 'hud-room-switcher');
  const summary = makeTyped('summary', 'hud-room-trigger');
  const popover = makeTyped('div', 'hud-room-popover');
  const chip = makeTyped('button', 'room-chip');
  const fallbackBtn = makeTyped('button', 'audio-summary');
  const outsideBtn = makeTyped('button', 'mic-toggle');

  details.insertBefore(summary, null);
  details.insertBefore(popover, null);
  popover.insertBefore(chip, null);
  doc.body.insertBefore(details, null);
  doc.body.insertBefore(fallbackBtn, null);
  doc.body.insertBefore(outsideBtn, null);
  doc.contains = (node) => doc.body.contains(node);

  let fallbackCalls = 0;
  const fallback = () => {
    fallbackCalls += 1;
    doc.activeElement = doc.body;
  };

  // 1. Focus outside container -> returns false without moving focus
  outsideBtn.focus();
  assert.equal(
    restoreFocusBeforeHide(details, { doc, candidates: [summary, fallbackBtn], fallback }),
    false,
  );
  assert.equal(doc.activeElement, outsideBtn);
  assert.equal(fallbackCalls, 0);

  // 2. Focus on <details> direct <summary> -> excluded by default, no-op
  summary.focus();
  assert.equal(
    restoreFocusBeforeHide(details, { doc, candidates: [fallbackBtn], fallback }),
    false,
  );
  assert.equal(doc.activeElement, summary);
  assert.equal(fallbackCalls, 0);

  // 3. Focus inside popover -> moves to first focusable candidate (<summary>), skipping hiding candidate (chip)
  chip.focus();
  assert.equal(
    restoreFocusBeforeHide(details, { doc, candidates: [chip, summary, fallbackBtn], fallback }),
    true,
  );
  assert.equal(doc.activeElement, summary);
  assert.deepEqual(summary.lastFocusOptions, { preventScroll: true });
  assert.equal(fallbackCalls, 0);

  // 4. Hidden summary -> falls through to fallbackBtn
  summary.hidden = true;
  chip.focus();
  assert.equal(
    restoreFocusBeforeHide(details, { doc, candidates: [summary, fallbackBtn], fallback }),
    true,
  );
  assert.equal(doc.activeElement, fallbackBtn);
  assert.deepEqual(fallbackBtn.lastFocusOptions, { preventScroll: true });

  // 5. No focusable candidates -> calls fallback callback
  fallbackBtn.disabled = true;
  chip.focus();
  assert.equal(
    restoreFocusBeforeHide(details, { doc, candidates: [summary, fallbackBtn], fallback }),
    true,
  );
  assert.equal(fallbackCalls, 1);
});
