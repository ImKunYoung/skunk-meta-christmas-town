import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PerspectiveCamera, Scene, Vector3 } from 'three';
import { allTransitPlatforms, events, spots, transit } from '../shared/navigation.js';
import { projectNameplate } from '../src/calavera.js';
import { createCharacterSystem } from '../src/character.js';
import { createDistrictMap } from '../src/district-map.js';
import {
  createBackgroundInertController,
  createDynamicTablistController,
  createFullscreenFocusController,
  createHoverFocusAutoDismiss,
  createModalDialogShell,
  createTablistController,
  findAdjacentEntry,
  focusElement,
  isFocusableElement,
  isLiveRegionElement,
  preserveFocusAcrossUpdate,
  reconcileChildren,
  resolveTablistNavigationIndex,
  restoreFocusBeforeDisable,
  restoreFocusBeforeHide,
  setElementDisabled,
  setElementHidden,
  syncTabElementState,
  wireFocusTrap,
} from '../src/focus.js';
import { createHudOverlayManager } from '../src/hud-controls.js';
import { syncPhotoCaptureControls } from '../src/hud-photo-shell.js';
import { buildMapGeometry } from '../src/map-geometry.js';
import {
  beginNameplateFrame,
  flushNameplateFrame,
  hideNameplate,
  positionNameplate,
} from '../src/nameplate.js';
import { syncRosterRowActionControls } from '../src/visitor-card.js';
import { createLazyCharacterController } from '../src/world.js';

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

test('focusElement validates focusability, forwards preventScroll, and falls back to ownerDocument', () => {
  const { doc, makeEl } = createMockDom();
  const makeTyped = (tagName, id) => {
    const el = makeEl(id);
    el.tagName = tagName.toUpperCase();
    el.isConnected = true;
    el.hidden = false;
    el.disabled = false;
    el.inert = false;
    el.ownerDocument = doc;
    el.parentElement = null;
    el.focusCalls = [];
    const origFocus = el.focus;
    el.focus = (options) => {
      el.focusCalls.push(options);
      return origFocus.call(el, options);
    };
    const origInsert = el.insertBefore;
    el.insertBefore = (node, ref) => {
      const result = origInsert(node, ref);
      node.parentElement = el;
      return result;
    };
    return el;
  };

  const container = makeTyped('div', 'box');
  const btn = makeTyped('button', 'action');
  container.insertBefore(btn, null);
  doc.body.insertBefore(container, null);
  doc.contains = (node) => doc.body.contains(node);

  // Default preventScroll: true and explicit doc
  assert.equal(focusElement(btn, { doc }), true);
  assert.equal(doc.activeElement, btn);
  assert.deepEqual(btn.focusCalls.at(-1), { preventScroll: true });

  // Explicit preventScroll: false and ownerDocument fallback when doc is omitted
  doc.activeElement = doc.body;
  assert.equal(focusElement(btn, { preventScroll: false }), true);
  assert.equal(doc.activeElement, btn);
  assert.deepEqual(btn.focusCalls.at(-1), { preventScroll: false });

  // Unfocusable targets return false without invoking focus()
  const countBefore = btn.focusCalls.length;
  btn.disabled = true;
  assert.equal(focusElement(btn, { doc }), false);
  btn.disabled = false;

  container.hidden = true;
  assert.equal(focusElement(btn, { doc }), false);
  container.hidden = false;

  container.inert = true;
  assert.equal(focusElement(btn, { doc }), false);
  container.inert = false;

  btn.isConnected = false;
  assert.equal(focusElement(btn, { doc }), false);
  btn.isConnected = true;

  assert.equal(btn.focusCalls.length, countBefore);
  assert.equal(focusElement(null, { doc }), false);
  assert.equal(focusElement({}, { doc }), false);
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

function createTypedDom() {
  const { doc, makeEl } = createMockDom();
  doc.contains = (node) => doc.body.contains(node);
  const makeTyped = (tagName, id) => {
    const el = makeEl(id);
    el.tagName = tagName.toUpperCase();
    el.isConnected = true;
    el.hidden = false;
    el.disabled = false;
    el.inert = false;
    el.open = true;
    el.parentElement = null;
    el.ownerDocument = doc;
    const origInsert = el.insertBefore;
    el.insertBefore = (node, ref) => {
      const result = origInsert(node, ref);
      node.parentElement = el;
      return result;
    };
    return el;
  };
  return { doc, makeTyped };
}

test('restoreFocusBeforeHide handles custom status clear, custom status input exit, and visitor card close/DM handoff', () => {
  const { doc, makeTyped } = createTypedDom();
  const canvas = makeTyped('canvas', 'world');
  const focusWorld = () => canvas.focus({ preventScroll: true });

  // 1. Custom status clear button -> moves focus to #custom-status-input before hiding
  const presenceMenu = makeTyped('details', 'presence-menu');
  const presenceSummary = makeTyped('summary', 'presence-summary');
  const customStatusEmoji = makeTyped('select', 'custom-status-emoji');
  const customStatusInput = makeTyped('input', 'custom-status-input');
  const customStatusClear = makeTyped('button', 'custom-status-clear');
  presenceMenu.insertBefore(presenceSummary, null);
  presenceMenu.insertBefore(customStatusEmoji, null);
  presenceMenu.insertBefore(customStatusInput, null);
  presenceMenu.insertBefore(customStatusClear, null);
  doc.body.insertBefore(canvas, null);
  doc.body.insertBefore(presenceMenu, null);

  customStatusClear.focus();
  assert.equal(
    restoreFocusBeforeHide(customStatusClear, {
      doc,
      candidates: [customStatusInput],
      fallback: focusWorld,
    }),
    true,
  );
  customStatusClear.hidden = true;
  assert.equal(doc.activeElement, customStatusInput);
  assert.deepEqual(customStatusInput.lastFocusOptions, { preventScroll: true });

  // 2. Confirming/canceling #custom-status-input moves focus to a visible control inside #presence-menu
  customStatusInput.focus();
  assert.equal(
    restoreFocusBeforeHide(customStatusInput, {
      doc,
      candidates: [presenceSummary, customStatusEmoji],
      fallback: focusWorld,
    }),
    true,
  );
  assert.equal(doc.activeElement, presenceSummary);
  assert.equal(presenceMenu.contains(doc.activeElement), true);
  assert.notEqual(doc.activeElement, doc.body);

  // 3. Visitor action card close restores focus to visible opener or falls back to canvas
  const opener = makeTyped('button', 'visitor-nameplate');
  const visitorCard = makeTyped('section', 'visitor-action-card');
  const jumpBtn = makeTyped('button', 'visitor-jump');
  const chatInput = makeTyped('input', 'chat-input');
  visitorCard.insertBefore(jumpBtn, null);
  doc.body.insertBefore(opener, null);
  doc.body.insertBefore(visitorCard, null);
  doc.body.insertBefore(chatInput, null);

  // Opener visible -> moves focus to opener before hiding
  jumpBtn.focus();
  assert.equal(
    restoreFocusBeforeHide(visitorCard, { doc, candidates: [opener], fallback: focusWorld }),
    true,
  );
  visitorCard.hidden = true;
  assert.equal(doc.activeElement, opener);

  // Opener hidden (e.g., peer disconnected) -> falls back to canvas
  visitorCard.hidden = false;
  opener.hidden = true;
  jumpBtn.focus();
  assert.equal(
    restoreFocusBeforeHide(visitorCard, { doc, candidates: [opener], fallback: focusWorld }),
    true,
  );
  visitorCard.hidden = true;
  assert.equal(doc.activeElement, canvas);

  // DM handoff: chatInput focused before closing card -> restoreFocusBeforeHide is a no-op
  visitorCard.hidden = false;
  canvas.focusCount = 0;
  chatInput.focus();
  assert.equal(
    restoreFocusBeforeHide(visitorCard, { doc, candidates: [opener], fallback: focusWorld }),
    false,
  );
  visitorCard.hidden = true;
  assert.equal(doc.activeElement, chatInput);
  assert.equal(canvas.focusCount, 0);
});

test('nameplate hideNameplate, positionNameplate, and projectNameplate restore focus before hiding in both unbatched and batched modes', () => {
  const { doc, makeTyped } = createTypedDom();
  const canvas = makeTyped('canvas', 'world');
  doc.body.insertBefore(canvas, null);

  const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 500);
  camera.position.set(0, 1.64, 0);
  camera.lookAt(0, 1.64, -10);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  const scratch = new Vector3();

  function makeLabel(id) {
    const events = [];
    const el = makeTyped('button', id);
    el.style = { transform: '' };
    let hidden = false;
    Object.defineProperty(el, 'hidden', {
      get: () => hidden,
      set: (value) => {
        events.push(`hidden=${Boolean(value)}`);
        hidden = Boolean(value);
      },
      configurable: true,
    });
    doc.body.insertBefore(el, null);
    const onFocusFallback = () => {
      events.push('fallback');
      canvas.focus({ preventScroll: true });
    };
    return { el, events, onFocusFallback };
  }

  // 1. Unbatched hideNameplate restores focus before setting hidden = true
  const unbatched = makeLabel('lbl-unbatched');
  unbatched.el.focus();
  hideNameplate(unbatched.el, unbatched.onFocusFallback);
  assert.equal(doc.activeElement, canvas);
  assert.equal(unbatched.el.hidden, true);
  assert.deepEqual(unbatched.events, ['fallback', 'hidden=true']);

  // 2. Unbatched positionNameplate offscreen restores focus before setting hidden = true
  const offscreen = makeLabel('lbl-offscreen');
  offscreen.el.focus();
  positionNameplate(
    offscreen.el,
    { x: 2, y: 0, z: 0 },
    1280,
    720,
    undefined,
    offscreen.onFocusFallback,
  );
  assert.equal(doc.activeElement, canvas);
  assert.equal(offscreen.el.hidden, true);
  assert.deepEqual(offscreen.events, ['fallback', 'hidden=true']);

  // 3. Unbatched projectNameplate distance culling restores focus before setting hidden = true
  const tooFar = makeLabel('lbl-too-far');
  tooFar.el.focus();
  projectNameplate(
    tooFar.el,
    0,
    1.64,
    -50,
    camera,
    1280,
    720,
    15 ** 2,
    scratch,
    tooFar.onFocusFallback,
  );
  assert.equal(doc.activeElement, canvas);
  assert.equal(tooFar.el.hidden, true);
  assert.deepEqual(tooFar.events, ['fallback', 'hidden=true']);

  // 4. Batched flushNameplateFrame restores focus before setting hidden = true
  const batched = makeLabel('lbl-batched');
  batched.el.focus();
  beginNameplateFrame();
  projectNameplate(
    batched.el,
    0,
    1.64,
    5,
    camera,
    1280,
    720,
    30 ** 2,
    scratch,
    batched.onFocusFallback,
  );
  assert.equal(batched.el.hidden, false);
  flushNameplateFrame();
  assert.equal(doc.activeElement, canvas);
  assert.equal(batched.el.hidden, true);
  assert.deepEqual(batched.events, ['fallback', 'hidden=true']);

  // 5. Unfocused label hiding never invokes onFocusFallback
  const idle = makeLabel('lbl-idle');
  canvas.focus();
  hideNameplate(idle.el, idle.onFocusFallback);
  assert.equal(idle.el.hidden, true);
  assert.deepEqual(idle.events, ['hidden=true']);
});

test('createCharacterSystem restores focus before removing or culling focused visitor nameplates', () => {
  const events = [];
  const doc = {
    activeElement: null,
    body: null,
    createElement(tag) {
      let hidden = false;
      const attrs = new Map();
      const children = [];
      const el = {
        tagName: String(tag).toUpperCase(),
        className: '',
        textContent: '',
        type: '',
        dataset: {},
        style: {
          transform: '',
          setProperty(k, v) {
            this[k] = v;
          },
        },
        children,
        ownerDocument: doc,
        get hidden() {
          return hidden;
        },
        set hidden(v) {
          if (el.tagName === 'BUTTON') events.push(`hidden=${Boolean(v)}`);
          hidden = Boolean(v);
        },
        setAttribute(k, v) {
          attrs.set(k, String(v));
        },
        getAttribute(k) {
          return attrs.get(k) ?? null;
        },
        removeAttribute(k) {
          attrs.delete(k);
        },
        append(...nodes) {
          for (const n of nodes) {
            if (n && typeof n === 'object') {
              n.parentNode = el;
              children.push(n);
            }
          }
        },
        appendChild(node) {
          node.parentNode = el;
          children.push(node);
          return node;
        },
        contains(target) {
          if (target === el) return true;
          return children.some((child) => child.contains?.(target));
        },
        focus() {
          doc.activeElement = el;
        },
        remove() {
          if (el.tagName === 'BUTTON') events.push('remove');
          if (doc.activeElement && el.contains(doc.activeElement)) {
            doc.activeElement = doc.body;
          }
        },
      };
      return el;
    },
    createElementNS(_ns, tag) {
      return doc.createElement(tag);
    },
  };
  doc.body = doc.createElement('body');
  const canvas = doc.createElement('canvas');
  doc.activeElement = doc.body;

  const hadOwnDocument = Object.hasOwn(globalThis, 'document');
  const prevDocument = globalThis.document;
  globalThis.document = doc;
  try {
    const names = doc.createElement('div');
    const scene = new Scene();
    const focusFallback = () => {
      events.push('fallback');
      canvas.focus({ preventScroll: true });
    };
    const sys = createCharacterSystem(scene, names, { initialCapacity: 4, focusFallback });

    const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 500);
    camera.position.set(0, 1.64, 0);
    camera.lookAt(0, 1.64, -10);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();

    // 1. remove(id) while nameplate is focused -> fallback runs before remove()
    const a1 = sys.add({
      id: 'p1',
      name: 'Alice',
      color: '#ff66aa',
      x: 0,
      north: 5,
      floor: 0,
      angle: 0,
    });
    a1.label.focus();
    events.length = 0;
    sys.remove('p1');
    assert.equal(doc.activeElement, canvas);
    assert.deepEqual(events, ['fallback', 'remove']);

    // 2. clear() while nameplate is focused -> fallback runs before remove()
    const a2 = sys.add({
      id: 'p2',
      name: 'Bob',
      color: '#44ccff',
      x: 0,
      north: 5,
      floor: 0,
      angle: 0,
    });
    a2.label.focus();
    events.length = 0;
    sys.clear();
    assert.equal(doc.activeElement, canvas);
    assert.deepEqual(events, ['fallback', 'remove']);

    // 3. Frustum culling in animate() while nameplate is focused -> fallback runs before hidden = true
    const a3 = sys.add({
      id: 'p3',
      name: 'Cara',
      color: '#ffaa33',
      x: 0,
      north: 5,
      floor: 0,
      angle: 0,
    });
    sys.animate(camera, 1280, 720, 0.016);
    assert.equal(a3.label.hidden, false);
    a3.label.focus();
    events.length = 0;
    // Move actor behind camera beyond frustum
    a3.x = 0;
    a3.z = 50;
    sys.animate(camera, 1280, 720, 0.016);
    assert.equal(a3.label.hidden, true);
    assert.equal(doc.activeElement, canvas);
    assert.deepEqual(events, ['fallback', 'hidden=true']);

    sys.dispose();
  } finally {
    if (hadOwnDocument) globalThis.document = prevDocument;
    else delete globalThis.document;
  }
});

test('createLazyCharacterController forwards focusFallback to createCharacterSystem', async () => {
  let receivedOptions = null;
  const fallback = () => {};
  const controller = createLazyCharacterController(null, null, {
    focusFallback: fallback,
    loadModule: async () => ({
      createCharacterSystem(_scene, _names, options) {
        receivedOptions = options;
        return {
          add() {},
          remove() {},
          clear() {},
          animate() {},
          dispose() {},
          setPresence() {},
          setQuietMode() {},
          setHandRaised() {},
          setVoice() {},
          triggerEmote() {},
          showBubble() {},
          setNameplateExpanded() {},
          refreshLocale() {},
        };
      },
      createCharacter() {
        return { setVisible() {}, dispose() {} };
      },
    }),
  });

  controller.add({ id: 'peer-1', name: 'Peer', color: '#fff', x: 0, north: 0, floor: 0, angle: 0 });
  await controller.whenPendingLoad();
  assert.equal(receivedOptions?.focusFallback, fallback);
});

test('src/hud-session.js wires focus restoration across custom status and visitor card hide paths', () => {
  const source = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const roomSwitcherSource = readFileSync(
    new URL('../src/hud-room-switcher.js', import.meta.url),
    'utf8',
  );
  const visitorCardSource = readFileSync(
    new URL('../src/visitor-card.js', import.meta.url),
    'utf8',
  );
  assert.doesNotMatch(roomSwitcherSource, /customStatusInput\.blur\s*\(/);
  assert.match(roomSwitcherSource, /setElementHidden\(customStatusClear,/);
  assert.match(roomSwitcherSource, /onDismissCustomStatusFocus\(customStatusInput,/);
  assert.match(source, /onDismissCustomStatusFocus:\s*restoreFocusBeforeHide/);
  assert.match(visitorCardSource, /restoreFocusBeforeHide\(visitorCard\.item,/);
  assert.match(
    visitorCardSource,
    /controls\.messageBtn\.addEventListener\('click',\s*\(\)\s*=>\s*\{[\s\S]*?startDirectMessage\(id\);\s*onAfterMessage\?\.\(id\);/,
  );
  assert.match(
    visitorCardSource,
    /bindVisitorControlHandlers\(visitorCard,\s*\{[\s\S]*?onAfterMessage:\s*\(\)\s*=>\s*\{\s*closeVisitorCard\(\{\s*restoreFocus:\s*false,\s*announce:\s*false\s*\}\);\s*\}/,
  );
});

test('createBackgroundInertController marks ancestor siblings inert while preserving live regions, exclusions, and pre-existing inert state', () => {
  function makeEl(id, { attrs = {}, inert = false } = {}) {
    const el = {
      id,
      inert,
      parentElement: null,
      children: [],
      getAttribute: (name) => (name in attrs ? attrs[name] : null),
      appendChild(child) {
        child.parentElement = el;
        el.children.push(child);
        return child;
      },
    };
    return el;
  }

  const app = makeEl('app');
  const world = app.appendChild(makeEl('world', { inert: true }));
  const names = app.appendChild(makeEl('names'));
  const arrival = app.appendChild(makeEl('arrival'));
  const hud = app.appendChild(makeEl('hud'));
  const topbar = hud.appendChild(makeEl('topbar'));
  const helpModal = hud.appendChild(makeEl('controls-help-modal'));
  const webglNotice = app.appendChild(makeEl('webgl-notice'));
  const livePolite = app.appendChild(
    makeEl('hud-live-polite', { attrs: { role: 'status', 'aria-live': 'polite' } }),
  );
  const liveAssertive = app.appendChild(
    makeEl('hud-live-assertive', { attrs: { role: 'alert', 'aria-live': 'assertive' } }),
  );

  assert.equal(isLiveRegionElement(livePolite), true);
  assert.equal(isLiveRegionElement(liveAssertive), true);
  assert.equal(isLiveRegionElement(world), false);

  // Arrival controller adopts pre-existing inert #world and excludes #webgl-notice
  const arrivalInert = createBackgroundInertController(arrival, {
    levels: 1,
    initialTargets: [world],
    exclude: (el) => el.id === 'webgl-notice',
  });
  assert.equal(arrivalInert.isActive(), true);
  arrivalInert.setActive(false);
  assert.equal(world.inert, false);
  assert.equal(arrivalInert.isActive(), false);

  // Return to arrival marks #world, #names, #hud inert while sparing live regions and #webgl-notice
  arrivalInert.setActive(true);
  assert.equal(world.inert, true);
  assert.equal(names.inert, true);
  assert.equal(hud.inert, true);
  assert.equal(arrival.inert, false);
  assert.equal(webglNotice.inert, false);
  assert.equal(livePolite.inert, false);
  assert.equal(liveAssertive.inert, false);

  // Entering world again restores all arrival-marked targets
  arrivalInert.setActive(false);
  assert.equal(world.inert, false);
  assert.equal(names.inert, false);
  assert.equal(hud.inert, false);

  // Modal controller (2 levels) marks #hud siblings and #app siblings without touching live regions
  const modalInert = createBackgroundInertController(helpModal, { levels: 2 });
  modalInert.setActive(true);
  assert.equal(topbar.inert, true);
  assert.equal(world.inert, true);
  assert.equal(arrival.inert, true);
  assert.equal(helpModal.inert, false);
  assert.equal(hud.inert, false);
  assert.equal(livePolite.inert, false);
  assert.equal(liveAssertive.inert, false);

  // Idempotent repeat activation does not lose tracked targets
  modalInert.setActive(true);
  modalInert.setActive(false);
  assert.equal(topbar.inert, false);
  assert.equal(world.inert, false);
  assert.equal(arrival.inert, false);
});

function createMockTabButtonForFocusTest(id) {
  const listeners = new Map();
  const attrs = new Map();
  const classes = new Set();
  const focusCalls = [];
  return {
    id,
    tabIndex: -1,
    focusCalls,
    classList: {
      toggle(name, force) {
        if (force === undefined) {
          if (classes.has(name)) {
            classes.delete(name);
            return false;
          }
          classes.add(name);
          return true;
        }
        if (force) classes.add(name);
        else classes.delete(name);
        return Boolean(force);
      },
      contains(name) {
        return classes.has(name);
      },
    },
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    getAttribute(name) {
      return attrs.get(name) ?? null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    focus(opts) {
      focusCalls.push(opts ?? null);
    },
    listenerCount(type) {
      return listeners.get(type)?.size ?? 0;
    },
    dispatch(type, overrides = {}) {
      const event = {
        defaultPrevented: false,
        propagationStopped: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
        stopPropagation() {
          this.propagationStopped = true;
        },
        ...overrides,
      };
      for (const fn of [...(listeners.get(type) ?? [])]) {
        fn(event);
      }
      return event;
    },
  };
}

test('resolveTablistNavigationIndex and syncTabElementState handle wrap-around, modifiers, and ARIA state', () => {
  assert.equal(resolveTablistNavigationIndex({ key: 'ArrowRight' }, 0, 3), 1);
  assert.equal(resolveTablistNavigationIndex({ key: 'ArrowRight' }, 2, 3), 0);
  assert.equal(resolveTablistNavigationIndex({ key: 'ArrowLeft' }, 0, 3), 2);
  assert.equal(resolveTablistNavigationIndex({ key: 'Home' }, 2, 3), 0);
  assert.equal(resolveTablistNavigationIndex({ key: 'End' }, 0, 3), 2);
  assert.equal(resolveTablistNavigationIndex({ key: 'Escape' }, 0, 3), -1);
  assert.equal(resolveTablistNavigationIndex({ key: 'ArrowRight', altKey: true }, 0, 3), -1);
  assert.equal(resolveTablistNavigationIndex({ key: 'ArrowRight', ctrlKey: true }, 0, 3), -1);
  assert.equal(resolveTablistNavigationIndex({ key: 'ArrowRight', metaKey: true }, 0, 3), -1);
  assert.equal(resolveTablistNavigationIndex({ key: 'ArrowRight' }, -1, 3), -1);
  assert.equal(resolveTablistNavigationIndex({ key: 'ArrowRight' }, 0, 0), -1);

  const btn = createMockTabButtonForFocusTest('tab-a');
  const panel = { hidden: true };
  syncTabElementState(btn, true, { panel });
  assert.equal(btn.classList.contains('is-active'), true);
  assert.equal(btn.getAttribute('aria-selected'), 'true');
  assert.equal(btn.getAttribute('tabindex'), '0');
  assert.equal(btn.tabIndex, 0);
  assert.equal(panel.hidden, false);

  syncTabElementState(btn, false, { panel, toggleActiveClass: false });
  assert.equal(btn.classList.contains('is-active'), true);
  assert.equal(btn.getAttribute('aria-selected'), 'false');
  assert.equal(btn.getAttribute('tabindex'), '-1');
  assert.equal(btn.tabIndex, -1);
  assert.equal(panel.hidden, true);
});

test('createTablistController manages click selection, keyboard wrap-around, modifier bypass, onSelect, and destroy', () => {
  const btnA = createMockTabButtonForFocusTest('tab-a');
  const btnB = createMockTabButtonForFocusTest('tab-b');
  const btnC = createMockTabButtonForFocusTest('tab-c');
  const panelA = { hidden: true };
  const panelB = { hidden: false };
  const panelC = { hidden: false };
  const selections = [];

  const controller = createTablistController({
    tabs: [
      { id: 'a', button: btnA, panel: panelA },
      { id: 'b', button: btnB, panel: panelB },
      { id: 'c', button: btnC, panel: panelC },
    ],
    initialTab: 'a',
    onSelect: (tab, meta) => selections.push({ tab, ...meta }),
    stopPropagation: true,
  });

  // Initial state applies silently (notify: false)
  assert.equal(controller.getActiveTab(), 'a');
  assert.equal(selections.length, 0);
  assert.equal(btnA.classList.contains('is-active'), true);
  assert.equal(btnA.getAttribute('aria-selected'), 'true');
  assert.equal(btnA.getAttribute('tabindex'), '0');
  assert.equal(btnA.tabIndex, 0);
  assert.equal(panelA.hidden, false);
  assert.equal(btnB.getAttribute('aria-selected'), 'false');
  assert.equal(btnB.getAttribute('tabindex'), '-1');
  assert.equal(btnB.tabIndex, -1);
  assert.equal(panelB.hidden, true);

  // Pointer click selects tab without focusing and reports viaKeyboard: false
  btnB.dispatch('click', { detail: 1 });
  assert.equal(controller.getActiveTab(), 'b');
  assert.equal(btnB.focusCalls.length, 0);
  assert.deepEqual(selections.at(-1), { tab: 'b', previousTab: 'a', viaKeyboard: false });

  // Keyboard-activated click (detail === 0) reports viaKeyboard: true
  btnC.dispatch('click', { detail: 0 });
  assert.equal(controller.getActiveTab(), 'c');
  assert.deepEqual(selections.at(-1), { tab: 'c', previousTab: 'b', viaKeyboard: true });

  // ArrowRight wraps c -> a, focuses with preventScroll, prevents default, and stops propagation
  const wrapRight = btnC.dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(wrapRight.defaultPrevented, true);
  assert.equal(wrapRight.propagationStopped, true);
  assert.equal(controller.getActiveTab(), 'a');
  assert.deepEqual(btnA.focusCalls.at(-1), { preventScroll: true });
  assert.deepEqual(selections.at(-1), { tab: 'a', previousTab: 'c', viaKeyboard: true });

  // ArrowLeft wraps a -> c
  const wrapLeft = btnA.dispatch('keydown', { key: 'ArrowLeft' });
  assert.equal(wrapLeft.defaultPrevented, true);
  assert.equal(controller.getActiveTab(), 'c');
  assert.deepEqual(btnC.focusCalls.at(-1), { preventScroll: true });

  // Home -> a, End -> c
  btnC.dispatch('keydown', { key: 'Home' });
  assert.equal(controller.getActiveTab(), 'a');
  btnA.dispatch('keydown', { key: 'End' });
  assert.equal(controller.getActiveTab(), 'c');

  // Modifier keys and unrelated keys are bypassed without preventing default
  for (const mod of [{ altKey: true }, { ctrlKey: true }, { metaKey: true }]) {
    const modEvent = btnC.dispatch('keydown', { key: 'ArrowRight', ...mod });
    assert.equal(modEvent.defaultPrevented, false);
    assert.equal(modEvent.propagationStopped, false);
    assert.equal(controller.getActiveTab(), 'c');
  }
  const escEvent = btnC.dispatch('keydown', { key: 'Escape' });
  assert.equal(escEvent.defaultPrevented, false);
  assert.equal(controller.getActiveTab(), 'c');

  // Programmatic setActiveTab ignores unknown IDs and respects notify: false
  const countBefore = selections.length;
  assert.equal(controller.setActiveTab('nonexistent'), 'c');
  assert.equal(controller.setActiveTab('b', { notify: false }), 'b');
  assert.equal(selections.length, countBefore);
  assert.equal(panelB.hidden, false);
  assert.equal(panelC.hidden, true);

  // destroy() removes all click and keydown listeners
  controller.destroy();
  assert.equal(btnA.listenerCount('click'), 0);
  assert.equal(btnA.listenerCount('keydown'), 0);
  btnA.dispatch('click', { detail: 1 });
  assert.equal(controller.getActiveTab(), 'b');
});

test('createTablistController supports optional panels, requirePanel filtering, stopPropagation: false, and fallbackTab', () => {
  const btnOne = createMockTabButtonForFocusTest('one');
  const btnTwo = createMockTabButtonForFocusTest('two');
  const panelOne = { hidden: true };

  // Optional panels allowed by default (requirePanel: false)
  const optionalCtrl = createTablistController({
    tabs: [
      { id: 'one', button: btnOne, panel: panelOne },
      { id: 'two', button: btnTwo },
    ],
    initialTab: 'missing',
    fallbackTab: 'two',
  });
  assert.equal(optionalCtrl.getActiveTab(), 'two');
  assert.equal(panelOne.hidden, true);
  assert.equal(btnTwo.getAttribute('aria-selected'), 'true');

  const keyEvent = btnTwo.dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(keyEvent.defaultPrevented, true);
  assert.equal(keyEvent.propagationStopped, false);
  assert.equal(optionalCtrl.getActiveTab(), 'one');
  assert.equal(panelOne.hidden, false);
  optionalCtrl.destroy();

  // requirePanel: true drops entries lacking a panel
  const strictCtrl = createTablistController({
    tabs: [
      { id: 'one', button: btnOne, panel: panelOne },
      { id: 'two', button: btnTwo },
    ],
    initialTab: 'two',
    requirePanel: true,
  });
  assert.equal(strictCtrl.getActiveTab(), 'one');
  assert.equal(strictCtrl.setActiveTab('two'), 'one');
  strictCtrl.destroy();
});

function createAutoDismissHarness() {
  const { doc, makeTyped } = createTypedDom();
  const listeners = new Map();
  const card = makeTyped('section', 'dismissible-card');
  const firstBtn = makeTyped('button', 'card-first-btn');
  const secondBtn = makeTyped('button', 'card-second-btn');
  const fallbackBtn = makeTyped('button', 'fallback-btn');
  const outsideBtn = makeTyped('button', 'outside-btn');

  card.addEventListener = (type, fn) => {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type).add(fn);
  };
  card.removeEventListener = (type, fn) => {
    listeners.get(type)?.delete(fn);
  };
  card.emit = (type, event = {}) => {
    for (const fn of [...(listeners.get(type) ?? [])]) {
      fn({ type, target: card, ...event });
    }
  };
  card.listenerCount = (type) => listeners.get(type)?.size ?? 0;

  card.insertBefore(firstBtn, null);
  card.insertBefore(secondBtn, null);
  doc.body.insertBefore(card, null);
  doc.body.insertBefore(fallbackBtn, null);
  doc.body.insertBefore(outsideBtn, null);

  let nextTimerId = 1;
  const timers = new Map();
  const setTimer = (fn, ms) => {
    const id = nextTimerId++;
    timers.set(id, { fn, ms });
    return id;
  };
  const clearTimer = (id) => {
    timers.delete(id);
  };
  const flushTimers = () => {
    const pending = [...timers.entries()];
    timers.clear();
    for (const [, entry] of pending) entry.fn();
  };

  return {
    doc,
    card,
    firstBtn,
    secondBtn,
    fallbackBtn,
    outsideBtn,
    timers,
    setTimer,
    clearTimer,
    flushTimers,
  };
}

test('createHoverFocusAutoDismiss pauses on hover and focus, guards internal focusout, and resolves dynamic delays', () => {
  const fx = createAutoDismissHarness();
  let delayMs = 2600;
  let allowed = true;
  let autoDismissCalls = 0;

  const helper = createHoverFocusAutoDismiss({
    element: fx.card,
    doc: fx.doc,
    fallbackTargets: [fx.fallbackBtn],
    canSchedule: () => allowed,
    getDelayMs: () => delayMs,
    onAutoDismiss: () => {
      autoDismissCalls += 1;
    },
    setTimer: fx.setTimer,
    clearTimer: fx.clearTimer,
  });

  // Schedules with dynamic delay
  helper.schedule();
  assert.equal(fx.timers.size, 1);
  assert.equal([...fx.timers.values()][0].ms, 2600);

  // Hovering pauses timer; mouseleave resumes with updated delay
  delayMs = 3600;
  fx.card.emit('mouseenter');
  assert.equal(fx.timers.size, 0);
  fx.card.emit('mouseleave');
  assert.equal(fx.timers.size, 1);
  assert.equal([...fx.timers.values()][0].ms, 3600);

  // Focus inside pauses timer; focusout moving to another child inside element keeps timer paused
  fx.card.emit('focusin', { target: fx.firstBtn });
  assert.equal(fx.timers.size, 0);
  fx.card.emit('focusout', { target: fx.firstBtn, relatedTarget: fx.secondBtn });
  assert.equal(fx.timers.size, 0);

  // Focus moving outside resumes timer
  fx.card.emit('focusout', { target: fx.secondBtn, relatedTarget: fx.outsideBtn });
  assert.equal(fx.timers.size, 1);

  // Combined hover + focus requires both to end before rescheduling
  fx.card.emit('mouseenter');
  fx.card.emit('focusin', { target: fx.firstBtn });
  assert.equal(fx.timers.size, 0);
  fx.card.emit('mouseleave');
  assert.equal(fx.timers.size, 0);
  fx.card.emit('focusout', { target: fx.firstBtn, relatedTarget: fx.outsideBtn });
  assert.equal(fx.timers.size, 1);

  // resetInteraction clears stuck hover/focus state so schedule works again
  fx.card.emit('mouseenter');
  fx.card.emit('focusin', { target: fx.firstBtn });
  assert.equal(fx.timers.size, 0);
  helper.resetInteraction();
  helper.schedule();
  assert.equal(fx.timers.size, 1);

  // Non-positive delay or canSchedule() === false skips timer scheduling
  allowed = false;
  helper.schedule();
  assert.equal(fx.timers.size, 0);
  allowed = true;
  delayMs = 0;
  helper.schedule();
  assert.equal(fx.timers.size, 0);

  // Firing timer invokes onAutoDismiss and hides element
  delayMs = 1500;
  helper.schedule();
  assert.equal(fx.timers.size, 1);
  fx.flushTimers();
  assert.equal(autoDismissCalls, 1);
  assert.equal(fx.card.hidden, true);

  helper.destroy();
});

test('createHoverFocusAutoDismiss restores focus before hiding and cleans up all four listeners on destroy', () => {
  const fx = createAutoDismissHarness();
  const restoreLog = [];

  const helper = createHoverFocusAutoDismiss({
    element: fx.card,
    doc: fx.doc,
    fallbackTargets: [fx.fallbackBtn],
    onRestoreFocus: () => {
      restoreLog.push(`fallback:hidden=${fx.card.hidden}`);
    },
    getDelayMs: () => 5000,
    setTimer: fx.setTimer,
    clearTimer: fx.clearTimer,
  });

  // 1. Focus inside visible card -> moves focus to fallback target before hiding
  fx.firstBtn.focus();
  assert.equal(fx.doc.activeElement, fx.firstBtn);
  const origFocus = fx.fallbackBtn.focus;
  fx.fallbackBtn.focus = (opts) => {
    restoreLog.push(`candidate:hidden=${fx.card.hidden}`);
    origFocus(opts);
  };

  helper.hideNow();
  assert.equal(fx.card.hidden, true);
  assert.equal(fx.doc.activeElement, fx.fallbackBtn);
  assert.deepEqual(restoreLog, ['candidate:hidden=false']);

  // 2. Calling hideNow when already hidden does not re-run focus restoration
  restoreLog.length = 0;
  fx.fallbackBtn.disabled = true;
  fx.doc.activeElement = fx.firstBtn;
  helper.hideNow();
  assert.deepEqual(restoreLog, []);

  // 3. When visible with no focusable candidates, calls onRestoreFocus before hiding
  fx.card.hidden = false;
  fx.firstBtn.focus();
  helper.hideNow();
  assert.equal(fx.card.hidden, true);
  assert.deepEqual(restoreLog, ['fallback:hidden=false']);

  // 4. destroy() cancels active timer and removes all four listeners
  fx.card.hidden = false;
  helper.schedule();
  assert.equal(fx.timers.size, 1);
  assert.equal(fx.card.listenerCount('mouseenter'), 1);
  assert.equal(fx.card.listenerCount('mouseleave'), 1);
  assert.equal(fx.card.listenerCount('focusin'), 1);
  assert.equal(fx.card.listenerCount('focusout'), 1);

  helper.destroy();
  assert.equal(fx.timers.size, 0);
  assert.equal(fx.card.listenerCount('mouseenter'), 0);
  assert.equal(fx.card.listenerCount('mouseleave'), 0);
  assert.equal(fx.card.listenerCount('focusin'), 0);
  assert.equal(fx.card.listenerCount('focusout'), 0);
});

test('restoreFocusBeforeDisable handles matching active elements, non-matching active elements, unfocusable candidates, and fallback callbacks', () => {
  const { doc, makeTyped } = createTypedDom();
  const control = makeTyped('button', 'start-btn');
  const innerSpan = makeTyped('span', 'start-label');
  control.insertBefore(innerSpan, null);
  const disabledCandidate = makeTyped('button', 'pause-btn');
  disabledCandidate.disabled = true;
  const hiddenCandidate = makeTyped('button', 'reset-btn');
  hiddenCandidate.hidden = true;
  const focusableCandidate = makeTyped('button', 'toggle-btn');
  const outsideBtn = makeTyped('button', 'outside-btn');

  doc.body.insertBefore(control, null);
  doc.body.insertBefore(disabledCandidate, null);
  doc.body.insertBefore(hiddenCandidate, null);
  doc.body.insertBefore(focusableCandidate, null);
  doc.body.insertBefore(outsideBtn, null);

  let fallbackCalls = 0;
  const fallback = () => {
    fallbackCalls += 1;
    outsideBtn.focus({ preventScroll: true });
  };

  // 1. Null control returns false safely
  assert.equal(restoreFocusBeforeDisable(null, { doc, candidates: [focusableCandidate] }), false);

  // 2. Non-matching active element is a no-op
  outsideBtn.focus();
  assert.equal(
    restoreFocusBeforeDisable(control, {
      doc,
      candidates: [focusableCandidate],
      fallback,
    }),
    false,
  );
  assert.equal(doc.activeElement, outsideBtn);
  assert.equal(fallbackCalls, 0);

  // 3. Matching active element skips null, self, disabled, and hidden candidates and focuses first focusable candidate
  control.focus();
  assert.equal(
    restoreFocusBeforeDisable(control, {
      doc,
      candidates: [null, control, disabledCandidate, hiddenCandidate, focusableCandidate],
      fallback,
    }),
    true,
  );
  control.disabled = true;
  assert.equal(doc.activeElement, focusableCandidate);
  assert.deepEqual(focusableCandidate.lastFocusOptions, { preventScroll: true });
  assert.equal(fallbackCalls, 0);

  // 4. Matching descendant active element also transfers focus cleanly
  control.disabled = false;
  innerSpan.focus();
  assert.equal(
    restoreFocusBeforeDisable(control, {
      doc,
      candidates: [innerSpan, focusableCandidate],
      fallback,
    }),
    true,
  );
  assert.equal(doc.activeElement, focusableCandidate);
  assert.equal(fallbackCalls, 0);

  // 5. No focusable candidates invokes fallback callback
  focusableCandidate.disabled = true;
  control.focus();
  assert.equal(
    restoreFocusBeforeDisable(control, {
      doc,
      candidates: [disabledCandidate, hiddenCandidate, focusableCandidate],
      fallback,
    }),
    true,
  );
  assert.equal(fallbackCalls, 1);
  assert.equal(doc.activeElement, outsideBtn);

  // 6. No focusable candidates and no fallback returns false
  control.focus();
  assert.equal(
    restoreFocusBeforeDisable(control, {
      doc,
      candidates: [disabledCandidate, hiddenCandidate],
    }),
    false,
  );
});

test('restoreFocusBeforeDisable moves focus out of a direct <summary> child inside <details>', () => {
  const { doc, makeTyped } = createTypedDom();
  const details = makeTyped('details', 'hud-room-switcher');
  const summary = makeTyped('summary', 'hud-room-trigger');
  const outsideBtn = makeTyped('button', 'outside-btn');

  details.insertBefore(summary, null);
  doc.body.insertBefore(details, null);
  doc.body.insertBefore(outsideBtn, null);

  summary.focus();
  assert.equal(
    restoreFocusBeforeDisable(details, {
      doc,
      candidates: [summary, outsideBtn],
      excludeSummary: true,
    }),
    true,
  );
  assert.equal(doc.activeElement, outsideBtn);
  assert.deepEqual(outsideBtn.lastFocusOptions, { preventScroll: true });
});

test('setElementDisabled restores focus only on enabled-to-disabled transition before mutating .disabled', () => {
  const { doc, makeTyped } = createTypedDom();
  const control = makeTyped('button', 'save-btn');
  const innerSpan = makeTyped('span', 'save-label');
  control.insertBefore(innerSpan, null);
  const nextBtn = makeTyped('button', 'copy-btn');
  const outsideBtn = makeTyped('button', 'outside-btn');

  doc.body.insertBefore(control, null);
  doc.body.insertBefore(nextBtn, null);
  doc.body.insertBefore(outsideBtn, null);

  let fallbackCalls = 0;
  const fallback = () => {
    fallbackCalls += 1;
    outsideBtn.focus({ preventScroll: true });
  };

  // 1. Null control returns false safely
  assert.equal(setElementDisabled(null, true, { doc, candidates: [nextBtn], fallback }), false);

  // 2. Enabling (false) sets .disabled = false without moving focus
  control.disabled = true;
  outsideBtn.focus();
  assert.equal(setElementDisabled(control, false, { doc, candidates: [nextBtn], fallback }), false);
  assert.equal(control.disabled, false);
  assert.equal(doc.activeElement, outsideBtn);

  // 3. Disabling when focus is outside mutates .disabled without moving focus
  assert.equal(setElementDisabled(control, true, { doc, candidates: [nextBtn], fallback }), false);
  assert.equal(control.disabled, true);
  assert.equal(doc.activeElement, outsideBtn);

  // 4. Re-disabling an already-disabled control is a no-op for focus restoration
  control.focus();
  assert.equal(setElementDisabled(control, true, { doc, candidates: [nextBtn], fallback }), false);
  assert.equal(control.disabled, true);
  assert.equal(doc.activeElement, control);
  assert.equal(fallbackCalls, 0);

  // 5. Transitioning enabled -> disabled while focused moves focus BEFORE control.disabled becomes true
  control.disabled = false;
  let disabledDuringFocus = null;
  const origNextFocus = nextBtn.focus;
  nextBtn.focus = (opts) => {
    disabledDuringFocus = control.disabled;
    origNextFocus(opts);
  };
  control.focus();
  assert.equal(setElementDisabled(control, true, { doc, candidates: [nextBtn], fallback }), true);
  assert.equal(disabledDuringFocus, false);
  assert.equal(control.disabled, true);
  assert.equal(doc.activeElement, nextBtn);
  assert.deepEqual(nextBtn.lastFocusOptions, { preventScroll: true });
  nextBtn.focus = origNextFocus;

  // 6. Descendant focus also restores cleanly
  control.disabled = false;
  innerSpan.focus();
  assert.equal(setElementDisabled(control, true, { doc, candidates: [nextBtn], fallback }), true);
  assert.equal(control.disabled, true);
  assert.equal(doc.activeElement, nextBtn);

  // 7. No focusable candidates invokes fallback before disabling
  control.disabled = false;
  nextBtn.disabled = true;
  control.focus();
  assert.equal(setElementDisabled(control, true, { doc, candidates: [nextBtn], fallback }), true);
  assert.equal(control.disabled, true);
  assert.equal(fallbackCalls, 1);
  assert.equal(doc.activeElement, outsideBtn);
});

test('setElementHidden restores focus only on visible-to-hidden transition before mutating .hidden', () => {
  const { doc, makeTyped } = createTypedDom();
  const container = makeTyped('div', 'host-actions');
  const innerBtn = makeTyped('button', 'host-mute');
  container.insertBefore(innerBtn, null);
  const siblingBtn = makeTyped('button', 'block-btn');
  const outsideBtn = makeTyped('button', 'outside-btn');

  doc.body.insertBefore(container, null);
  doc.body.insertBefore(siblingBtn, null);
  doc.body.insertBefore(outsideBtn, null);

  let fallbackCalls = 0;
  const fallback = () => {
    fallbackCalls += 1;
    outsideBtn.focus({ preventScroll: true });
  };

  // 1. Null container returns false safely
  assert.equal(setElementHidden(null, true, { doc, candidates: [siblingBtn], fallback }), false);

  // 2. Showing (false) sets .hidden = false without moving focus
  container.hidden = true;
  outsideBtn.focus();
  assert.equal(
    setElementHidden(container, false, { doc, candidates: [siblingBtn], fallback }),
    false,
  );
  assert.equal(container.hidden, false);
  assert.equal(doc.activeElement, outsideBtn);

  // 3. Hiding when focus is outside mutates .hidden without moving focus
  assert.equal(
    setElementHidden(container, true, { doc, candidates: [siblingBtn], fallback }),
    false,
  );
  assert.equal(container.hidden, true);
  assert.equal(doc.activeElement, outsideBtn);

  // 4. Re-hiding an already-hidden container is a no-op for focus restoration
  innerBtn.focus();
  assert.equal(
    setElementHidden(container, true, { doc, candidates: [siblingBtn], fallback }),
    false,
  );
  assert.equal(container.hidden, true);
  assert.equal(doc.activeElement, innerBtn);
  assert.equal(fallbackCalls, 0);

  // 5. Transitioning visible -> hidden while descendant focused moves focus BEFORE container.hidden becomes true
  container.hidden = false;
  let hiddenDuringFocus = null;
  const origSiblingFocus = siblingBtn.focus;
  siblingBtn.focus = (opts) => {
    hiddenDuringFocus = container.hidden;
    origSiblingFocus(opts);
  };
  innerBtn.focus();
  assert.equal(
    setElementHidden(container, true, { doc, candidates: [siblingBtn], fallback }),
    true,
  );
  assert.equal(hiddenDuringFocus, false);
  assert.equal(container.hidden, true);
  assert.equal(doc.activeElement, siblingBtn);
  assert.deepEqual(siblingBtn.lastFocusOptions, { preventScroll: true });
  siblingBtn.focus = origSiblingFocus;

  // 6. No focusable candidates invokes fallback before hiding
  container.hidden = false;
  siblingBtn.disabled = true;
  innerBtn.focus();
  assert.equal(
    setElementHidden(container, true, { doc, candidates: [siblingBtn], fallback }),
    true,
  );
  assert.equal(container.hidden, true);
  assert.equal(fallbackCalls, 1);
  assert.equal(doc.activeElement, outsideBtn);

  // 7. Respects <details> summary exclusion via restoreFocusBeforeHide
  const details = makeTyped('details', 'menu');
  const summary = makeTyped('summary', 'menu-summary');
  details.insertBefore(summary, null);
  doc.body.insertBefore(details, null);
  summary.focus();
  assert.equal(setElementHidden(details, true, { doc, candidates: [outsideBtn], fallback }), false);
  assert.equal(details.hidden, true);
  assert.equal(doc.activeElement, summary);
});

test('preserveFocusAcrossUpdate restores focus to resolved target, candidates, or fallback without stealing outside focus', () => {
  const { doc, makeTyped } = createTypedDom();
  const makeEl = (tagName, id) => {
    const el = makeTyped(tagName, id);
    const baseFocus = el.focus;
    el.focus = (opts) => {
      el.lastFocusOptions = opts;
      baseFocus(opts);
    };
    return el;
  };

  const container = makeEl('div', 'chat-dm-threads');
  const chipA = makeEl('button', 'chip-a');
  chipA.dataset = { dmPartner: 'alice' };
  const outsideInput = makeEl('input', 'chat-input');
  const fallbackTab = makeEl('button', 'chat-tab-dm');
  container.insertBefore(chipA, null);
  doc.body.insertBefore(container, null);
  doc.body.insertBefore(outsideInput, null);
  doc.body.insertBefore(fallbackTab, null);

  // 1. Outside focus is never stolen
  outsideInput.focus();
  let updated = false;
  const ret1 = preserveFocusAcrossUpdate(
    container,
    () => {
      updated = true;
      return 'ok-outside';
    },
    {
      doc,
      resolveTarget: () => chipA,
      candidates: [fallbackTab],
    },
  );
  assert.equal(updated, true);
  assert.equal(ret1, 'ok-outside');
  assert.equal(doc.activeElement, outsideInput);

  // 2. Inside focus captures state before update and restores to resolved replacement element
  chipA.focus();
  let replacement = null;
  const ret2 = preserveFocusAcrossUpdate(
    container,
    () => {
      chipA.remove();
      replacement = makeEl('button', 'chip-a-next');
      replacement.dataset = { dmPartner: 'alice' };
      container.insertBefore(replacement, null);
      doc.activeElement = doc.body;
      return 'rebuilt';
    },
    {
      doc,
      capture: (active) => active.dataset.dmPartner,
      resolveTarget: (partner) =>
        container.childNodes.find((n) => n.dataset?.dmPartner === partner) ?? null,
      candidates: [fallbackTab],
    },
  );
  assert.equal(ret2, 'rebuilt');
  assert.equal(doc.activeElement, replacement);
  assert.deepEqual(replacement.lastFocusOptions, { preventScroll: true });

  // 3. When resolved target is missing/unfocusable, falls back to candidates
  replacement.focus();
  preserveFocusAcrossUpdate(
    container,
    () => {
      replacement.remove();
      container.hidden = true;
      doc.activeElement = doc.body;
    },
    {
      doc,
      resolveTarget: () => null,
      candidates: () => [fallbackTab],
    },
  );
  assert.equal(doc.activeElement, fallbackTab);
  assert.deepEqual(fallbackTab.lastFocusOptions, { preventScroll: true });

  // 4. When all candidates are unfocusable, invokes fallback callback
  container.hidden = false;
  container.insertBefore(chipA, null);
  chipA.focus();
  fallbackTab.disabled = true;
  let fallbackCalled = 0;
  preserveFocusAcrossUpdate(
    container,
    () => {
      chipA.remove();
      doc.activeElement = doc.body;
    },
    {
      doc,
      resolveTarget: () => null,
      candidates: [fallbackTab],
      fallback: () => {
        fallbackCalled += 1;
        outsideInput.focus({ preventScroll: true });
      },
    },
  );
  assert.equal(fallbackCalled, 1);
  assert.equal(doc.activeElement, outsideInput);
});

test('src/hud-session.js wires shared focus helpers across Plaza chat dynamic flows', () => {
  const source = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const pinnedBarSource = readFileSync(
    new URL('../src/chat-pinned-bar.js', import.meta.url),
    'utf8',
  );
  assert.match(source, /preserveFocusAcrossUpdate\(\s*chatDmThreads,/);
  assert.match(pinnedBarSource, /preserveFocusAcrossUpdate\(\s*chatPinnedList,/);
  assert.match(source, /preserveFocusAcrossUpdate\(\s*chatLog,/);
  assert.match(source, /preserveFocusAcrossUpdate\(\s*line,/);
  assert.match(source, /preserveFocusAcrossUpdate\(\s*child,/);
  assert.match(pinnedBarSource, /focusElement\(\s*lineControl,/);
  assert.match(
    source,
    /createRoomTopicNoticeController\(\{[\s\S]*?fallbackCandidates:\s*\(\)\s*=>/,
  );
});

test('createModalDialogShell coordinates open/close ordering, close reasons, backdrop clicks, focus target fallback, and 2-level inert toggling', () => {
  const events = [];

  function makeNode(id, { ariaLive = null } = {}) {
    let hiddenVal = true;
    let inertVal = false;
    const listeners = new Map();
    const node = {
      id,
      parentElement: null,
      children: [],
      focusCalls: [],
      get hidden() {
        return hiddenVal;
      },
      set hidden(value) {
        hiddenVal = Boolean(value);
        events.push(`${id}.hidden=${hiddenVal}`);
      },
      get inert() {
        return inertVal;
      },
      set inert(value) {
        inertVal = Boolean(value);
        events.push(`${id}.inert=${inertVal}`);
      },
      getAttribute(name) {
        if (name === 'aria-live') return ariaLive;
        return null;
      },
      append(...children) {
        for (const child of children) {
          child.parentElement = node;
          node.children.push(child);
        }
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatch(type, event = {}) {
        for (const fn of listeners.get(type) ?? []) {
          fn(event);
        }
      },
      focus(opts) {
        node.focusCalls.push(opts);
        events.push(`${id}.focus`);
      },
    };
    return node;
  }

  // 2-level hierarchy: body -> [app -> [world, liveRegion, modal], outerSibling]
  const body = makeNode('body');
  const app = makeNode('app');
  const world = makeNode('world');
  const liveRegion = makeNode('live', { ariaLive: 'polite' });
  const modal = makeNode('dialog-modal');
  const outerSibling = makeNode('outer-sibling');
  app.append(world, liveRegion, modal);
  body.append(app, outerSibling);

  const backdrop = makeNode('backdrop');
  const closeBtn = makeNode('close-btn');
  const primaryBtn = makeNode('primary-btn');

  const closeReasons = [];
  const trapCalls = [];
  const isOpen = () => !modal.hidden;

  const shell = createModalDialogShell({
    modal,
    backdrop,
    closeBtn,
    initialFocusEl: primaryBtn,
    isOpen,
    onClose: (reason) => closeReasons.push(reason),
    wireFocusTrap: (targetModal, opts) => {
      trapCalls.push({ targetModal, isOpen: opts?.isOpen });
    },
  });

  // Focus trap registered with (modal, { isOpen })
  assert.equal(trapCalls.length, 1);
  assert.equal(trapCalls[0].targetModal, modal);
  assert.equal(trapCalls[0].isOpen, isOpen);

  // Open sets modal.hidden = false BEFORE 2-level inerting, then focuses initialFocusEl with preventScroll
  events.length = 0;
  shell.open();
  assert.equal(modal.hidden, false);
  assert.equal(world.inert, true);
  assert.equal(outerSibling.inert, true);
  assert.equal(liveRegion.inert, false);
  assert.deepEqual(primaryBtn.focusCalls, [{ preventScroll: true }]);
  assert.deepEqual(closeBtn.focusCalls, []);
  assert.deepEqual(events, [
    'dialog-modal.hidden=false',
    'world.inert=true',
    'outer-sibling.inert=true',
    'primary-btn.focus',
  ]);

  // Close button detects pointer (detail > 0) vs keyboard (detail === 0), backdrop always emits pointer
  closeBtn.dispatch('click', { detail: 1 });
  closeBtn.dispatch('click', { detail: 0 });
  backdrop.dispatch('click');
  assert.deepEqual(closeReasons, ['pointer', 'keyboard', 'pointer']);

  // Close deactivates 2-level inerting BEFORE setting modal.hidden = true
  events.length = 0;
  shell.close();
  assert.equal(world.inert, false);
  assert.equal(outerSibling.inert, false);
  assert.equal(modal.hidden, true);
  assert.deepEqual(events, [
    'world.inert=false',
    'outer-sibling.inert=false',
    'dialog-modal.hidden=true',
  ]);

  // Falls back to closeBtn when initialFocusEl is omitted
  const fallbackShell = createModalDialogShell({
    modal,
    closeBtn,
    isOpen,
    onClose: () => {},
  });
  fallbackShell.open();
  assert.deepEqual(closeBtn.focusCalls, [{ preventScroll: true }]);
  fallbackShell.close();

  // Minimal mock without optional backdrop, closeBtn, initialFocusEl, or wireFocusTrap does not throw
  const minimalModal = { hidden: true };
  const minimalShell = createModalDialogShell({ modal: minimalModal });
  assert.doesNotThrow(() => {
    minimalShell.open();
    assert.equal(minimalModal.hidden, false);
    minimalShell.close();
    assert.equal(minimalModal.hidden, true);
  });
});

test('syncRosterRowActionControls preserves focus across volume reset, Quiet Mode, and block transitions', () => {
  const { doc, makeTyped } = createTypedDom();
  const item = makeTyped('div', 'visitor-card');
  const socialActionsRow = makeTyped('div', 'social-actions');
  const locateBtn = makeTyped('button', 'locate-btn');
  const followBtn = makeTyped('button', 'follow-btn');
  const jumpBtn = makeTyped('button', 'jump-btn');
  const messageBtn = makeTyped('button', 'message-btn');
  const ringBtn = makeTyped('button', 'ring-btn');
  socialActionsRow.insertBefore(locateBtn, null);
  socialActionsRow.insertBefore(followBtn, null);
  socialActionsRow.insertBefore(jumpBtn, null);
  socialActionsRow.insertBefore(messageBtn, null);
  socialActionsRow.insertBefore(ringBtn, null);

  const muteButton = makeTyped('button', 'mute-btn');
  const blockButton = makeTyped('button', 'block-btn');
  const closeBtn = makeTyped('button', 'close-btn');

  const volumeRow = makeTyped('div', 'volume-row');
  const volumeSlider = makeTyped('input', 'volume-slider');
  const volumeReset = makeTyped('button', 'volume-reset');
  volumeRow.insertBefore(volumeSlider, null);
  volumeRow.insertBefore(volumeReset, null);

  item.insertBefore(socialActionsRow, null);
  item.insertBefore(muteButton, null);
  item.insertBefore(blockButton, null);
  item.insertBefore(volumeRow, null);
  item.insertBefore(closeBtn, null);
  doc.body.insertBefore(item, null);

  const row = {
    item,
    socialActionsRow,
    locateBtn,
    followBtn,
    jumpBtn,
    messageBtn,
    ringBtn,
    muteButton,
    blockButton,
    closeBtn,
    volumeRow,
    volumeSlider,
    volumeReset,
  };

  const worldCanvas = makeTyped('canvas', 'world-canvas');
  doc.body.insertBefore(worldCanvas, null);
  let worldFocusCalls = 0;
  const focusWorld = () => {
    worldFocusCalls += 1;
    worldCanvas.focus({ preventScroll: true });
  };

  const openState = {
    blocked: false,
    canLocate: true,
    canFollow: true,
    followingPeer: false,
    canJump: true,
    canMessage: true,
    canRing: true,
    volumeResetDisabled: false,
  };
  syncRosterRowActionControls(row, openState, { focusWorld, doc });

  // 1. Activating volumeReset disables it and moves focus to volumeSlider
  volumeReset.focus();
  syncRosterRowActionControls(
    row,
    { ...openState, volumeResetDisabled: true },
    { focusWorld, doc },
  );
  assert.equal(volumeReset.disabled, true);
  assert.equal(doc.activeElement, volumeSlider);
  assert.equal(worldFocusCalls, 0);

  // 2. Peer entering Quiet Mode disables follow/jump/message/ring and moves focus to locateBtn
  followBtn.focus();
  syncRosterRowActionControls(
    row,
    {
      ...openState,
      canFollow: false,
      canJump: false,
      canMessage: false,
      canRing: false,
      volumeResetDisabled: true,
    },
    { focusWorld, doc },
  );
  assert.equal(followBtn.disabled, true);
  assert.equal(jumpBtn.disabled, true);
  assert.equal(messageBtn.disabled, true);
  assert.equal(ringBtn.disabled, true);
  assert.equal(doc.activeElement, locateBtn);

  // 3. Blocking a peer hides socialActionsRow, muteButton, and volumeRow and moves focus to blockButton
  locateBtn.focus();
  syncRosterRowActionControls(
    row,
    {
      blocked: true,
      canLocate: false,
      canFollow: false,
      followingPeer: false,
      canJump: false,
      canMessage: false,
      canRing: false,
      volumeResetDisabled: true,
    },
    { focusWorld, doc },
  );
  assert.equal(socialActionsRow.hidden, true);
  assert.equal(muteButton.hidden, true);
  assert.equal(volumeRow.hidden, true);
  assert.equal(doc.activeElement, blockButton);

  // 4. Blocking while volumeSlider is focused moves focus to closeBtn if blockButton is disabled, else focusWorld
  syncRosterRowActionControls(row, openState, { focusWorld, doc });
  blockButton.disabled = true;
  volumeSlider.focus();
  syncRosterRowActionControls(
    row,
    {
      blocked: true,
      canLocate: false,
      canFollow: false,
      followingPeer: false,
      canJump: false,
      canMessage: false,
      canRing: false,
      volumeResetDisabled: true,
    },
    { focusWorld, doc },
  );
  assert.equal(doc.activeElement, closeBtn);

  syncRosterRowActionControls(row, openState, { focusWorld, doc });
  closeBtn.disabled = true;
  messageBtn.focus();
  syncRosterRowActionControls(
    row,
    {
      blocked: true,
      canLocate: false,
      canFollow: false,
      followingPeer: false,
      canJump: false,
      canMessage: false,
      canRing: false,
      volumeResetDisabled: true,
    },
    { focusWorld, doc },
  );
  assert.equal(worldFocusCalls, 1);
  assert.equal(doc.activeElement, worldCanvas);
});

test('syncPhotoCaptureControls keeps keyboard focus inside Photo Mode toolbar during capture and countdown', () => {
  const { doc, makeTyped } = createTypedDom();
  const photoBar = makeTyped('div', 'photo-bar');
  const photoShutter = makeTyped('button', 'photo-shutter');
  const photoCopy = makeTyped('button', 'photo-copy');
  const photoTimerToggle = makeTyped('button', 'photo-timer-toggle');
  const photoToolsToggle = makeTyped('button', 'photo-tools-toggle');
  const photoExit = makeTyped('button', 'photo-exit');
  for (const el of [photoShutter, photoCopy, photoTimerToggle, photoToolsToggle, photoExit]) {
    photoBar.insertBefore(el, null);
  }
  doc.body.insertBefore(photoBar, null);

  let worldFocusCalls = 0;
  const focusWorld = () => {
    worldFocusCalls += 1;
  };
  const controls = { photoShutter, photoCopy, photoTimerToggle, photoToolsToggle, photoExit };

  // 1. Disabling photoShutter on capture moves focus to photoTimerToggle
  photoShutter.focus();
  syncPhotoCaptureControls(
    controls,
    { captureBlocked: true, countdownRunning: false },
    { focusWorld, doc },
  );
  assert.equal(photoShutter.disabled, true);
  assert.equal(photoCopy.disabled, true);
  assert.equal(doc.activeElement, photoTimerToggle);

  // 2. Starting countdown disables photoCopy while keeping photoShutter enabled -> focus moves to photoShutter
  syncPhotoCaptureControls(
    controls,
    { captureBlocked: false, countdownRunning: false },
    { focusWorld, doc },
  );
  photoCopy.focus();
  syncPhotoCaptureControls(
    controls,
    { captureBlocked: false, countdownRunning: true },
    { focusWorld, doc },
  );
  assert.equal(photoShutter.disabled, false);
  assert.equal(photoCopy.disabled, true);
  assert.equal(doc.activeElement, photoShutter);

  // 3. Capturing while photoCopy is focused skips disabled photoShutter and moves focus to photoTimerToggle
  syncPhotoCaptureControls(
    controls,
    { captureBlocked: false, countdownRunning: false },
    { focusWorld, doc },
  );
  photoCopy.focus();
  syncPhotoCaptureControls(
    controls,
    { captureBlocked: true, countdownRunning: false },
    { focusWorld, doc },
  );
  assert.equal(photoShutter.disabled, true);
  assert.equal(photoCopy.disabled, true);
  assert.equal(doc.activeElement, photoTimerToggle);

  // 4. Falls back to photoExit and then focusWorld when intermediate controls are disabled
  syncPhotoCaptureControls(
    controls,
    { captureBlocked: false, countdownRunning: false },
    { focusWorld, doc },
  );
  photoTimerToggle.disabled = true;
  photoToolsToggle.disabled = true;
  photoShutter.focus();
  syncPhotoCaptureControls(
    controls,
    { captureBlocked: true, countdownRunning: false },
    { focusWorld, doc },
  );
  assert.equal(doc.activeElement, photoExit);

  syncPhotoCaptureControls(
    controls,
    { captureBlocked: false, countdownRunning: false },
    { focusWorld, doc },
  );
  photoExit.disabled = true;
  photoShutter.focus();
  syncPhotoCaptureControls(
    controls,
    { captureBlocked: true, countdownRunning: false },
    { focusWorld, doc },
  );
  assert.equal(worldFocusCalls, 1);
});

test('Settings popover controls route focus to adjacent panel controls, active tab, or summary trigger when disabled', () => {
  const { doc, makeTyped } = createTypedDom();
  const details = makeTyped('details', 'audio-settings');
  details.open = true;
  const summary = makeTyped('summary', 'audio-settings-summary');
  const tabGeneral = makeTyped('button', 'settings-tab-general');
  const tabAudio = makeTyped('button', 'settings-tab-audio');
  const respawnBtn = makeTyped('button', 'settings-respawn');
  const controlsHelpBtn = makeTyped('button', 'controls-help-toggle');
  const desktopAlertsBtn = makeTyped('button', 'settings-desktop-alerts-toggle');
  const quietBtn = makeTyped('button', 'settings-quiet-toggle');

  for (const el of [
    summary,
    tabGeneral,
    tabAudio,
    respawnBtn,
    controlsHelpBtn,
    desktopAlertsBtn,
    quietBtn,
  ]) {
    details.insertBefore(el, null);
  }
  doc.body.insertBefore(details, null);

  // 1. Desktop alerts disabled -> adjacent control in Audio panel
  desktopAlertsBtn.focus();
  assert.equal(
    setElementDisabled(desktopAlertsBtn, true, {
      doc,
      candidates: [quietBtn, tabAudio, summary],
    }),
    true,
  );
  assert.equal(desktopAlertsBtn.disabled, true);
  assert.equal(doc.activeElement, quietBtn);

  // 2. Respawn disabled -> adjacent control in General panel, then summary when others are unavailable
  respawnBtn.focus();
  assert.equal(
    setElementDisabled(respawnBtn, true, {
      doc,
      candidates: [controlsHelpBtn, tabGeneral, summary],
    }),
    true,
  );
  assert.equal(respawnBtn.disabled, true);
  assert.equal(doc.activeElement, controlsHelpBtn);

  respawnBtn.disabled = false;
  controlsHelpBtn.disabled = true;
  tabGeneral.disabled = true;
  respawnBtn.focus();
  assert.equal(
    setElementDisabled(respawnBtn, true, {
      doc,
      candidates: [controlsHelpBtn, tabGeneral, summary],
    }),
    true,
  );
  assert.equal(doc.activeElement, summary);

  // 3. Verify HUD modules wire setElementDisabled / helpers across all three HUD surfaces
  const settingsPopoverSource = readFileSync(
    new URL('../src/hud-settings-popover.js', import.meta.url),
    'utf8',
  );
  const photoShellSource = readFileSync(
    new URL('../src/hud-photo-shell.js', import.meta.url),
    'utf8',
  );
  const visitorCardSource = readFileSync(
    new URL('../src/visitor-card.js', import.meta.url),
    'utf8',
  );
  assert.match(
    settingsPopoverSource,
    /setElementDisabled\(\s*settingsDesktopAlertsButton,\s*ui\.disabled,/,
  );
  assert.match(
    settingsPopoverSource,
    /setElementDisabled\(\s*settingsRespawnButton,\s*!respawnEnabled,/,
  );
  assert.match(photoShellSource, /syncPhotoCaptureControls\(/);
  assert.match(visitorCardSource, /syncRosterRowActionControls\(/);
  assert.doesNotMatch(settingsPopoverSource, /settingsDesktopAlertsButton\.disabled\s*=/);
  assert.doesNotMatch(settingsPopoverSource, /settingsRespawnButton\.disabled\s*=/);
  assert.doesNotMatch(photoShellSource, /photoShutter\.disabled\s*=/);
  assert.doesNotMatch(photoShellSource, /photoCopy\.disabled\s*=/);
});

test('District Map preserves focus across detail card action disabling/hiding, visitor disconnect, and sidebar jump disabling', () => {
  function createMapMockElement(tagName, { id = '', ns = null } = {}) {
    const attrs = new Map();
    const listeners = new Map();
    const classes = new Set();
    const styles = new Map();
    const el = {
      tagName: ns ? tagName : tagName.toUpperCase(),
      namespaceURI: ns,
      id,
      hidden: false,
      disabled: false,
      checked: false,
      value: '',
      type: '',
      textContent: '',
      inert: false,
      dataset: {},
      parentElement: null,
      children: [],
      get childNodes() {
        return el.children;
      },
      classList: {
        add(...tokens) {
          for (const t of tokens) classes.add(t);
        },
        remove(...tokens) {
          for (const t of tokens) classes.delete(t);
        },
        toggle(token, force) {
          const next = force === undefined ? !classes.has(token) : Boolean(force);
          if (next) classes.add(token);
          else classes.delete(token);
          return next;
        },
        contains(token) {
          return classes.has(token);
        },
      },
      style: {
        width: '',
        setProperty(name, value) {
          styles.set(name, String(value));
        },
        getPropertyValue(name) {
          return styles.get(name) ?? '';
        },
        removeProperty(name) {
          styles.delete(name);
        },
      },
      get className() {
        return Array.from(classes).join(' ');
      },
      set className(value) {
        classes.clear();
        for (const part of String(value || '')
          .split(/\s+/)
          .filter(Boolean)) {
          classes.add(part);
        }
      },
      setAttribute(name, value) {
        attrs.set(name, String(value));
        if (name === 'disabled') el.disabled = true;
      },
      getAttribute(name) {
        return attrs.has(name) ? attrs.get(name) : null;
      },
      removeAttribute(name) {
        attrs.delete(name);
        if (name === 'disabled') el.disabled = false;
      },
      hasAttribute(name) {
        if (name === 'disabled') return el.disabled || attrs.has('disabled');
        return attrs.has(name);
      },
      append(...nodes) {
        for (const node of nodes) {
          if (node.parentElement) node.remove();
          node.parentElement = el;
          el.children.push(node);
        }
      },
      insertBefore(node, referenceNode) {
        if (node.parentElement) node.remove();
        node.parentElement = el;
        const idx = referenceNode ? el.children.indexOf(referenceNode) : -1;
        if (idx === -1) el.children.push(node);
        else el.children.splice(idx, 0, node);
        return node;
      },
      removeChild(child) {
        const idx = el.children.indexOf(child);
        if (idx !== -1) {
          el.children.splice(idx, 1);
          child.parentElement = null;
        }
        return child;
      },
      remove() {
        el.parentElement?.removeChild(el);
      },
      replaceChildren(...nodes) {
        for (const child of el.children) child.parentElement = null;
        el.children.length = 0;
        el.append(...nodes);
      },
      contains(target) {
        if (!target) return false;
        if (target === el) return true;
        return el.children.some((child) => child.contains(target));
      },
      matches(selector) {
        if (selector.startsWith('.')) return classes.has(selector.slice(1));
        if (selector.startsWith('#')) return el.id === selector.slice(1);
        if (selector === '[hidden]') return el.hidden;
        if (selector === '[inert]') return el.inert;
        return el.tagName.toLowerCase() === selector.toLowerCase();
      },
      closest(selector) {
        const parts = selector.split(',').map((s) => s.trim());
        let cur = el;
        while (cur) {
          if (parts.some((p) => cur.matches(p))) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll(selector) {
        const out = [];
        const visit = (node) => {
          for (const child of node.children) {
            if (child.matches(selector)) out.push(child);
            visit(child);
          }
        };
        visit(el);
        return out;
      },
      querySelector(selector) {
        return el.querySelectorAll(selector)[0] ?? null;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const list = listeners.get(type);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx !== -1) list.splice(idx, 1);
      },
      dispatchEvent(event) {
        for (const fn of listeners.get(event.type) ?? []) fn(event);
      },
      focus() {
        globalThis.document.activeElement = el;
      },
      getBoundingClientRect() {
        return { width: 800, height: 600, left: 0, top: 0, right: 800, bottom: 600 };
      },
      setPointerCapture() {},
      releasePointerCapture() {},
      hasPointerCapture() {
        return false;
      },
    };
    return el;
  }

  const byId = new Map();
  const root = createMapMockElement('div');
  const register = (tag, id, ns = null) => {
    const el = createMapMockElement(tag, { id, ns });
    if (id) byId.set(id, el);
    return el;
  };

  const modal = register('div', 'district-map-modal');
  modal.hidden = true;
  root.append(modal);
  modal.append(
    register('div', 'district-map-backdrop'),
    register('button', 'district-map-close'),
    register('div', 'district-map-stage'),
    register('svg', 'district-map-svg', 'http://www.w3.org/2000/svg'),
    register('g', 'modal-map-regions', 'http://www.w3.org/2000/svg'),
    register('g', 'modal-map-transit', 'http://www.w3.org/2000/svg'),
    register('g', 'modal-map-landmarks', 'http://www.w3.org/2000/svg'),
    register('g', 'modal-map-visitors', 'http://www.w3.org/2000/svg'),
    register('g', 'modal-map-waypoint', 'http://www.w3.org/2000/svg'),
  );
  const selfGroup = register('g', 'modal-map-self', 'http://www.w3.org/2000/svg');
  const selfArrow = createMapMockElement('path', { ns: 'http://www.w3.org/2000/svg' });
  selfArrow.className = 'self-arrow';
  selfGroup.append(selfArrow);
  modal.append(
    selfGroup,
    register('div', 'map-filter-bar'),
    register('button', 'map-pan-north'),
    register('button', 'map-pan-south'),
    register('button', 'map-pan-west'),
    register('button', 'map-pan-east'),
    register('button', 'map-zoom-in'),
    register('button', 'map-zoom-out'),
    register('button', 'map-zoom-reset'),
  );

  const detailCard = register('div', 'map-detail-card');
  detailCard.hidden = true;
  const detailFollowBtn = register('button', 'map-detail-follow');
  const detailWarpBtn = register('button', 'map-detail-warp');
  const detailWaypointBtn = register('button', 'map-detail-waypoint');
  const detailCopyLinkBtn = register('button', 'map-detail-copy-link');
  const detailCloseBtn = register('button', 'map-detail-close');
  detailCard.append(
    register('strong', 'map-detail-title'),
    register('p', 'map-detail-meta'),
    register('p', 'map-detail-extra'),
    detailFollowBtn,
    detailWarpBtn,
    detailWaypointBtn,
    detailCopyLinkBtn,
    detailCloseBtn,
  );
  modal.append(detailCard);

  const tabBar = createMapMockElement('div');
  const tabJournalBtn = register('button', 'map-tab-journal');
  const tabVisitorsBtn = register('button', 'map-tab-visitors');
  tabBar.append(tabJournalBtn, tabVisitorsBtn);
  modal.append(
    tabBar,
    register('input', 'map-search'),
    register('button', 'map-search-clear'),
    register('div', 'map-panel-journal'),
    register('div', 'map-panel-visitors'),
    register('span', 'journal-landmark-count'),
    register('div', 'journal-landmark-bar'),
    register('span', 'journal-event-count'),
    register('div', 'journal-event-bar'),
    register('button', 'journal-view-landmarks'),
    register('button', 'journal-view-events'),
    register('select', 'journal-district-filter'),
    register('input', 'journal-undiscovered-only'),
    register('div', 'journal-list'),
    register('div', 'modal-visitors-list'),
  );
  root.append(
    register('g', 'map-visitors', 'http://www.w3.org/2000/svg'),
    register('g', 'map-waypoint', 'http://www.w3.org/2000/svg'),
    register('span', 'route-waypoint'),
    register('button', 'map-toggle'),
  );

  const prevDocument = globalThis.document;
  const body = createMapMockElement('body');
  globalThis.document = {
    body,
    documentElement: root,
    activeElement: body,
    getElementById: (id) => byId.get(id) ?? null,
    createElement: (tag) => createMapMockElement(tag),
    createElementNS: (ns, tag) => createMapMockElement(tag, { ns }),
    contains: (target) => root.contains(target),
    addEventListener() {},
    removeEventListener() {},
  };

  try {
    const selfPlayer = { id: 'self', name: 'Elena', x: 0, north: 0, floor: 0, color: '#f4a261' };
    const peer = {
      id: 'p2',
      name: 'Marisol',
      x: 12,
      north: 18,
      floor: 0,
      color: '#4ecdc4',
      quietMode: false,
    };
    const others = new Map([[peer.id, peer]]);
    const geometry = buildMapGeometry({ spots, events, platforms: allTransitPlatforms, transit });
    const map = createDistrictMap({
      geometry,
      getSelf: () => selfPlayer,
      getOthers: () => others,
      discoveredSpots: new Set(),
      triggeredEvents: new Set(),
    });

    map.syncVisitors();
    map.open({ tab: 'visitors', focusVisitorId: peer.id });
    assert.equal(detailCard.hidden, false);
    assert.equal(detailFollowBtn.disabled, false);
    assert.equal(detailWarpBtn.disabled, false);

    // 1. Peer enters Quiet Mode while detailFollowBtn is focused -> focus moves to detailWaypointBtn
    detailFollowBtn.focus();
    peer.quietMode = true;
    map.syncVisitors();
    assert.equal(detailFollowBtn.disabled, true);
    assert.equal(detailWarpBtn.disabled, true);
    assert.ok(
      globalThis.document.activeElement === detailWaypointBtn,
      'expected focus to move from disabled detailFollowBtn to detailWaypointBtn',
    );

    // 2. Sidebar jump button disabling moves focus to the visitor row primary button
    peer.quietMode = false;
    map.syncVisitors();
    const visitorsList = byId.get('modal-visitors-list');
    const peerRow = visitorsList.querySelector('.visitor-card-row');
    assert.ok(peerRow, 'expected peer row in visitors sidebar');
    const rowPrimaryBtn = peerRow.querySelector('.visitor-card-btn');
    const rowJumpBtn = peerRow.querySelector('.visitor-card-jump');
    assert.ok(rowPrimaryBtn && rowJumpBtn);
    assert.equal(rowJumpBtn.disabled, false);

    rowJumpBtn.focus();
    peer.quietMode = true;
    map.syncVisitors();
    assert.equal(rowJumpBtn.disabled, true);
    assert.ok(
      globalThis.document.activeElement === rowPrimaryBtn,
      'expected focus to move from disabled sidebar jump button to visitor row primary button',
    );

    // 3. Disconnecting the selected visitor while detailWaypointBtn is focused hides detailCard and restores focus inside modal
    detailWaypointBtn.focus();
    others.delete(peer.id);
    map.syncVisitors();
    assert.equal(detailCard.hidden, true);
    assert.ok(globalThis.document.activeElement !== body, 'focus must not drop to document.body');
    assert.ok(
      globalThis.document.activeElement === tabVisitorsBtn ||
        globalThis.document.activeElement === tabJournalBtn ||
        globalThis.document.activeElement === byId.get('map-search'),
      'expected focus to stay on District Map sidebar tab or search input after disconnect',
    );
  } finally {
    globalThis.document = prevDocument;
  }
});

test('emote picker restores focus to toggle on keyboard reaction activation and world canvas on pointer click', () => {
  const { doc, makeTyped } = createTypedDom();
  const emoteBar = makeTyped('div', 'emote-bar');
  const emotePickerToggle = makeTyped('button', 'emote-picker-toggle');
  const emotePickerPopover = makeTyped('div', 'emote-picker-popover');
  emotePickerPopover.hidden = true;
  const reactionBtn = makeTyped('button', 'emote-reaction-btn');
  emotePickerPopover.insertBefore(reactionBtn, null);
  const otherHudControl = makeTyped('button', 'other-hud-btn');
  const worldCanvas = makeTyped('canvas', 'world-canvas');

  emoteBar.insertBefore(emotePickerToggle, null);
  emoteBar.insertBefore(emotePickerPopover, null);
  doc.body.insertBefore(emoteBar, null);
  doc.body.insertBefore(otherHudControl, null);
  doc.body.insertBefore(worldCanvas, null);

  let worldFocusCalls = 0;
  const focusWorld = () => {
    worldFocusCalls += 1;
    worldCanvas.focus({ preventScroll: true });
  };
  const releaseHudFocus = (event) => {
    if (event.detail > 0) focusWorld();
  };

  const applyEmotePickerState = (open) => {
    const next = Boolean(open);
    setElementHidden(emotePickerPopover, !next, {
      doc,
      candidates: [emotePickerToggle],
      fallback: focusWorld,
    });
  };

  const overlayManager = createHudOverlayManager({
    doc,
    focusWorld,
  });
  overlayManager.register('emote-picker-popover', {
    element: emotePickerPopover,
    trigger: emotePickerToggle,
    isOpen: () => !emotePickerPopover.hidden,
    open: () => applyEmotePickerState(true),
    close: () => applyEmotePickerState(false),
  });

  // 1. Keyboard activation (event.detail === 0) restores focus to emotePickerToggle
  overlayManager.open('emote-picker-popover', { opener: emotePickerToggle });
  reactionBtn.focus();
  assert.equal(doc.activeElement, reactionBtn);

  const keyboardEvent = { detail: 0 };
  overlayManager.close('emote-picker-popover', {
    reason: 'programmatic',
    restoreFocus: keyboardEvent.detail === 0,
  });
  releaseHudFocus(keyboardEvent);
  assert.equal(emotePickerPopover.hidden, true);
  assert.equal(doc.activeElement, emotePickerToggle);
  assert.equal(worldFocusCalls, 0);

  // 2. Pointer activation (event.detail > 0) closes popover and moves focus to world canvas
  overlayManager.open('emote-picker-popover', { opener: emotePickerToggle });
  reactionBtn.focus();
  const pointerEvent = { detail: 1 };
  overlayManager.close('emote-picker-popover', {
    reason: 'programmatic',
    restoreFocus: pointerEvent.detail === 0,
  });
  releaseHudFocus(pointerEvent);
  assert.equal(emotePickerPopover.hidden, true);
  assert.equal(doc.activeElement, worldCanvas);
  assert.equal(worldFocusCalls, 1);

  // 3. Focus moving to another HUD control (focusout dismissal) does not steal focus back to toggle
  overlayManager.open('emote-picker-popover', { opener: emotePickerToggle });
  otherHudControl.focus();
  overlayManager.close('emote-picker-popover', {
    reason: 'programmatic',
    restoreFocus: false,
  });
  assert.equal(emotePickerPopover.hidden, true);
  assert.equal(doc.activeElement, otherHudControl);
  assert.equal(worldFocusCalls, 1);

  // 4. Direct close when emotePickerToggle is disabled falls back to focusWorld
  overlayManager.open('emote-picker-popover', { opener: emotePickerToggle });
  emotePickerToggle.disabled = true;
  reactionBtn.focus();
  applyEmotePickerState(false);
  assert.equal(emotePickerPopover.hidden, true);
  assert.equal(doc.activeElement, worldCanvas);
  assert.equal(worldFocusCalls, 2);

  // 5. Verify src/hud-session.js wires setElementHidden and keyboard restoreFocus
  const hudSource = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  assert.match(
    hudSource,
    /setElementHidden\(\s*emotePickerPopover,\s*!next,\s*\{\s*doc:\s*document,\s*candidates:\s*\[emotePickerToggle\],\s*fallback:\s*focusWorld,?\s*\}\s*\)/,
  );
  assert.doesNotMatch(hudSource, /emotePickerPopover\.hidden\s*=/);
  assert.match(
    hudSource,
    /const isKeyboard = event\.detail === 0;\s*overlayManager\.close\(\s*'emote-picker-popover',\s*\{\s*reason:\s*isKeyboard \? 'keyboard' : 'programmatic',\s*restoreFocus:\s*isKeyboard,?\s*\}\s*\)/,
  );
});

test('migrated UI modules use setElementHidden/setElementDisabled instead of importing restoreFocusBeforeHide or restoreFocusBeforeDisable', () => {
  const migratedModules = [
    '../src/hud-meeting-runtime.js',
    '../src/hud-room-switcher.js',
    '../src/wayfinding.js',
    '../src/offline-chat-outbox.js',
    '../src/room-topic-notice.js',
  ];
  for (const relativePath of migratedModules) {
    const source = readFileSync(new URL(relativePath, import.meta.url), 'utf8');
    assert.doesNotMatch(
      source,
      /\brestoreFocusBefore(?:Hide|Disable)\b/,
      `${relativePath} should use setElementHidden/setElementDisabled instead of inline restoreFocusBeforeHide/restoreFocusBeforeDisable`,
    );
  }
});

test('createDynamicTablistController manages keyed tabs, roving tabindex, aria-controls, keyboard navigation, and focus fallback', () => {
  function makeInteractiveDoc() {
    const doc = { activeElement: null };
    function makeEl(tagName, id = '') {
      const attrs = new Map();
      const listeners = new Map();
      const childNodes = [];
      const el = {
        id,
        tagName: tagName.toUpperCase(),
        type: '',
        className: '',
        hidden: false,
        disabled: false,
        inert: false,
        isConnected: true,
        textContent: '',
        tabIndex: 0,
        dataset: {},
        parentElement: null,
        ownerDocument: doc,
        childNodes,
        get children() {
          return childNodes;
        },
        setAttribute(name, value) {
          attrs.set(name, String(value));
          if (name === 'tabindex') el.tabIndex = Number.parseInt(value, 10);
        },
        getAttribute(name) {
          return attrs.get(name) ?? null;
        },
        insertBefore(node, ref) {
          const existing = childNodes.indexOf(node);
          if (existing !== -1) childNodes.splice(existing, 1);
          const refIdx = ref ? childNodes.indexOf(ref) : -1;
          if (refIdx === -1) childNodes.push(node);
          else childNodes.splice(refIdx, 0, node);
          node.parentElement = el;
          return node;
        },
        removeChild(node) {
          const idx = childNodes.indexOf(node);
          if (idx !== -1) childNodes.splice(idx, 1);
          if (node.parentElement === el) node.parentElement = null;
          if (doc.activeElement === node || node.contains?.(doc.activeElement)) {
            doc.activeElement = null;
          }
          return node;
        },
        remove() {
          el.parentElement?.removeChild(el);
        },
        contains(target) {
          if (target === el) return true;
          return childNodes.some((child) => child.contains?.(target));
        },
        addEventListener(type, fn) {
          const list = listeners.get(type) ?? [];
          list.push(fn);
          listeners.set(type, list);
        },
        dispatchEvent(event) {
          for (const fn of listeners.get(event.type) ?? []) fn(event);
        },
        focus() {
          doc.activeElement = el;
        },
      };
      return el;
    }
    doc.createElement = (tag) => makeEl(tag);
    return { doc, makeEl };
  }

  const { doc, makeEl } = makeInteractiveDoc();
  const tablist = makeEl('div', 'dynamic-tabs');
  const fallbackBtn = makeEl('button', 'fallback-btn');
  let activeId = 'a';
  const selectedCalls = [];
  let fallbackCalls = 0;

  const ctrl = createDynamicTablistController({
    tablist,
    controlsId: 'dynamic-panel',
    className: 'dyn-tab',
    datasetKey: 'itemId',
    onSelect: (id, meta) => {
      selectedCalls.push({ id, viaKeyboard: meta.viaKeyboard });
      activeId = id;
      ctrl.sync(
        currentItems.map((item) => ({ ...item, selected: item.id === activeId })),
        { doc },
      );
    },
    getFallbackTargets: () => [fallbackBtn],
    onFallback: () => {
      fallbackCalls += 1;
    },
  });

  let currentItems = [
    { id: 'a', label: 'Alpha', selected: true },
    { id: 'b', label: 'Beta', selected: false },
    { id: 'c', label: 'Gamma', selected: false },
  ];
  ctrl.sync(currentItems, { doc });

  assert.equal(tablist.children.length, 3);
  const [btnA, btnB, btnC] = tablist.children;
  for (const btn of [btnA, btnB, btnC]) {
    assert.equal(btn.tagName, 'BUTTON');
    assert.equal(btn.getAttribute('role'), 'tab');
    assert.equal(btn.getAttribute('aria-controls'), 'dynamic-panel');
  }
  assert.equal(btnA.getAttribute('aria-selected'), 'true');
  assert.equal(btnA.getAttribute('tabindex'), '0');
  assert.equal(btnB.getAttribute('tabindex'), '-1');
  assert.equal(btnC.getAttribute('tabindex'), '-1');

  // ArrowRight, ArrowLeft, Home, End wrap-around navigation
  btnA.focus();
  btnA.dispatchEvent({
    type: 'keydown',
    key: 'ArrowLeft',
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(doc.activeElement, btnC);
  assert.equal(btnC.getAttribute('aria-selected'), 'true');
  assert.equal(btnC.getAttribute('tabindex'), '0');
  assert.equal(btnA.getAttribute('tabindex'), '-1');

  btnC.dispatchEvent({
    type: 'keydown',
    key: 'ArrowRight',
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(doc.activeElement, btnA);
  assert.equal(btnA.getAttribute('aria-selected'), 'true');

  btnA.dispatchEvent({ type: 'keydown', key: 'End', preventDefault() {}, stopPropagation() {} });
  assert.equal(doc.activeElement, btnC);
  btnC.dispatchEvent({ type: 'keydown', key: 'Home', preventDefault() {}, stopPropagation() {} });
  assert.equal(doc.activeElement, btnA);

  // Label update + new tab reuses existing nodes and preserves focus
  btnB.focus();
  currentItems = [
    { id: 'a', label: 'Alpha 2', selected: true },
    { id: 'b', label: 'Beta Renamed', selected: false },
    { id: 'c', label: 'Gamma', selected: false },
    { id: 'd', label: 'Delta', selected: false },
  ];
  ctrl.sync(currentItems, { doc });
  assert.equal(tablist.children[0], btnA);
  assert.equal(tablist.children[1], btnB);
  assert.equal(btnB.textContent, 'Beta Renamed');
  assert.equal(doc.activeElement, btnB);

  // Removing focused tab moves focus to adjacent surviving tab
  currentItems = [
    { id: 'a', label: 'Alpha 2', selected: true },
    { id: 'c', label: 'Gamma', selected: false },
    { id: 'd', label: 'Delta', selected: false },
  ];
  ctrl.sync(currentItems, { doc });
  assert.equal(doc.activeElement, btnC);

  // Removing all tabs falls back to configured fallback target
  currentItems = [];
  ctrl.sync(currentItems, { doc });
  assert.equal(tablist.children.length, 0);
  assert.equal(doc.activeElement, fallbackBtn);
  assert.equal(fallbackCalls, 0);
  assert.ok(selectedCalls.every((entry) => entry.viaKeyboard === true));
});

test('createFullscreenFocusController manages initial focus, background inertness, Tab trapping, and clean exit', () => {
  const { doc, makeTyped } = createTypedDom();
  const listeners = new Map();
  doc.addEventListener = (type, fn) => {
    const list = listeners.get(type) ?? [];
    list.push(fn);
    listeners.set(type, list);
  };
  doc.removeEventListener = (type, fn) => {
    const list = listeners.get(type) ?? [];
    const idx = list.indexOf(fn);
    if (idx >= 0) list.splice(idx, 1);
  };
  const dispatchDocKeydown = (key, { shiftKey = false } = {}) => {
    let prevented = false;
    const ev = {
      key,
      shiftKey,
      preventDefault() {
        prevented = true;
      },
    };
    for (const fn of [...(listeners.get('keydown') ?? [])]) {
      fn(ev);
    }
    return prevented;
  };

  // Build HTML -> HEAD + BODY -> MAIN -> (live region, background panel, screenBody -> (actions, stage -> toolbar))
  const htmlEl = makeTyped('html', 'html-root');
  const headEl = makeTyped('head', 'head-root');
  doc.body.tagName = 'BODY';
  for (const container of [htmlEl, doc.body]) {
    Object.defineProperty(container, 'children', { get: () => container.childNodes });
  }
  htmlEl.insertBefore(headEl, null);
  htmlEl.insertBefore(doc.body, null);

  const mainEl = makeTyped('main', 'app');
  Object.defineProperty(mainEl, 'children', { get: () => mainEl.childNodes });
  const livePolite = makeTyped('div', 'hud-live-polite');
  livePolite.getAttribute = (name) =>
    name === 'role' ? 'status' : name === 'aria-live' ? 'polite' : null;
  const bgSibling = makeTyped('div', 'bg-controls');
  const screenBody = makeTyped('div', 'meeting-screen-body');
  Object.defineProperty(screenBody, 'children', { get: () => screenBody.childNodes });
  const actionsRow = makeTyped('div', 'meeting-screen-actions');
  const triggerBtn = makeTyped('button', 'meeting-screen-fullscreen-btn');
  actionsRow.insertBefore(triggerBtn, null);

  const stageEl = makeTyped('div', 'meeting-screen-stage');
  const toolbarEl = makeTyped('div', 'meeting-screen-fs-toolbar');
  const offBtn = makeTyped('button', 'meeting-screen-fs-annotate-off');
  const pointerBtn = makeTyped('button', 'meeting-screen-fs-annotate-pointer');
  const exitBtn = makeTyped('button', 'meeting-screen-fs-exit-btn');
  toolbarEl.insertBefore(offBtn, null);
  toolbarEl.insertBefore(pointerBtn, null);
  toolbarEl.insertBefore(exitBtn, null);
  stageEl.insertBefore(toolbarEl, null);

  screenBody.insertBefore(actionsRow, null);
  screenBody.insertBefore(stageEl, null);
  mainEl.insertBefore(livePolite, null);
  mainEl.insertBefore(bgSibling, null);
  mainEl.insertBefore(screenBody, null);
  doc.body.insertBefore(mainEl, null);

  const toolbarButtons = [offBtn, pointerBtn, exitBtn];
  toolbarEl.querySelectorAll = () => toolbarButtons;
  stageEl.querySelectorAll = () => toolbarButtons;

  const fsCtrl = createFullscreenFocusController({
    getStage: () => stageEl,
    getToolbar: () => toolbarEl,
    getInitialFocusCandidates: () => toolbarButtons,
    getDocument: () => doc,
  });

  // 1. Entering fullscreen moves focus to first enabled toolbar button and marks background inert
  triggerBtn.focus();
  assert.equal(fsCtrl.enter(), true);
  assert.equal(fsCtrl.isActive(), true);
  assert.equal(doc.activeElement, offBtn);
  assert.equal(actionsRow.inert, true);
  assert.equal(bgSibling.inert, true);
  assert.equal(Boolean(livePolite.inert), false, 'Live region must never be marked inert');
  assert.equal(Boolean(headEl.inert), false, 'Ancestor walk must stop before <html>');

  // 2. Shift+Tab on first button wraps to exit button; Tab on exit button wraps to first button
  assert.equal(dispatchDocKeydown('Tab', { shiftKey: true }), true);
  assert.equal(doc.activeElement, exitBtn);
  assert.equal(dispatchDocKeydown('Tab', { shiftKey: false }), true);
  assert.equal(doc.activeElement, offBtn);

  // 3. Exiting clears inertness and removes Tab trap
  assert.equal(fsCtrl.exit(), true);
  assert.equal(fsCtrl.isActive(), false);
  assert.equal(actionsRow.inert, false);
  assert.equal(bgSibling.inert, false);
  assert.equal(dispatchDocKeydown('Tab', { shiftKey: true }), false);

  // 4. When annotation buttons are disabled, entering fullscreen falls back to exit button
  offBtn.disabled = true;
  pointerBtn.disabled = true;
  assert.equal(fsCtrl.enter(), true);
  assert.equal(doc.activeElement, exitBtn);
  assert.equal(fsCtrl.exit(), true);
});
