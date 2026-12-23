import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findAdjacentEntry, reconcileChildren } from '../src/focus.js';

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
