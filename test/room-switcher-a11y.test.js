import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { MESSAGES } from '../src/i18n.js';
import { createRoomChipReconciler, setRoomSlugErrorState } from '../src/room-switcher.js';

const indexHtml = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const mainSrc = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const styleCss = fs.readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');

function createMockDom({ blurOnInsertBefore = false } = {}) {
  const doc = {
    activeElement: null,
    body: null,
  };

  function makeEl(tag, id = '') {
    const attrs = new Map();
    const classes = new Set();
    const listeners = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      id,
      type: '',
      hidden: false,
      parentNode: null,
      childNodes: [],
      replaceChildrenCount: 0,
      focusCount: 0,
      lastFocusOptions: null,
      _textContent: '',
      get textContent() {
        return this.childNodes.length
          ? this.childNodes.map((c) => c.textContent).join('')
          : this._textContent;
      },
      set textContent(v) {
        this._textContent = String(v);
      },
      get className() {
        return Array.from(classes).join(' ');
      },
      set className(v) {
        classes.clear();
        for (const cls of String(v).split(/\s+/).filter(Boolean)) classes.add(cls);
      },
      classList: {
        add: (...names) => {
          for (const n of names) classes.add(n);
        },
        remove: (...names) => {
          for (const n of names) classes.delete(n);
        },
        toggle: (name, force) => {
          const shouldAdd = force === undefined ? !classes.has(name) : Boolean(force);
          if (shouldAdd) classes.add(name);
          else classes.delete(name);
          return shouldAdd;
        },
        contains: (name) => classes.has(name),
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => attrs.get(k) ?? null,
      hasAttribute: (k) => attrs.has(k),
      removeAttribute: (k) => attrs.delete(k),
      addEventListener: (type, fn) => {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      click: () => {
        for (const fn of listeners.get('click') ?? []) fn({ target: el });
      },
      focus: (opts) => {
        el.focusCount += 1;
        el.lastFocusOptions = opts ?? null;
        doc.activeElement = el;
      },
      contains: (node) => {
        if (!node) return false;
        if (node === el) return true;
        return el.childNodes.some((child) => child.contains(node));
      },
      remove: () => {
        if (el.parentNode) el.parentNode.removeChild(el);
      },
      removeChild: (child) => {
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
      insertBefore: (node, ref) => {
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
      append: (...nodes) => {
        for (const node of nodes) el.insertBefore(node, null);
      },
      replaceChildren: (...nodes) => {
        el.replaceChildrenCount += 1;
        for (const child of [...el.childNodes]) el.removeChild(child);
        el.append(...nodes);
      },
    };
    return el;
  }

  doc.body = makeEl('body');
  doc.activeElement = doc.body;
  doc.createElement = (tag) => makeEl(tag);
  return { doc, makeEl };
}

test('#room-switcher summary does not override visible #room-total-meta with aria-label', () => {
  const detailsMatch = indexHtml.match(
    /<details\b[^>]*id="room-switcher"[^>]*>[\s\S]*?<\/summary>/,
  );
  assert.ok(detailsMatch, 'expected #room-switcher details and summary in index.html');
  const summaryMatch = detailsMatch[0].match(/<summary\b[^>]*>[\s\S]*?<\/summary>/);
  assert.ok(summaryMatch, 'expected <summary> inside #room-switcher');
  const summaryOpenTag = summaryMatch[0].match(/<summary\b[^>]*>/)[0];

  assert.doesNotMatch(
    summaryOpenTag,
    /\baria-label=/,
    '#room-switcher > summary must not set aria-label that masks #room-total-meta',
  );
  assert.doesNotMatch(
    summaryOpenTag,
    /\bdata-i18n-aria-label=/,
    '#room-switcher > summary must not set data-i18n-aria-label',
  );
  assert.match(summaryMatch[0], /data-i18n="room\.switchSummary"/);
  assert.match(summaryMatch[0], /id="room-total-meta"/);
  assert.match(summaryMatch[0], /class="chevron"[^>]*aria-hidden="true"/);

  assert.equal(
    'room.switchAria' in MESSAGES.en,
    false,
    'unused room.switchAria key should be removed from EN locale',
  );
  assert.equal(
    'room.switchAria' in MESSAGES.ko,
    false,
    'unused room.switchAria key should be removed from KO locale',
  );
});

test('src/main.js uses keyed room chip reconciliation and room slug error ARIA wiring', () => {
  assert.doesNotMatch(
    mainSrc,
    /roomList\.replaceChildren\(/,
    'renderRoomOccupancy must not destroy focused chips with roomList.replaceChildren()',
  );
  assert.match(mainSrc, /createRoomChipReconciler\(/);
  assert.match(mainSrc, /roomChipReconciler\.render\(/);
  assert.match(mainSrc, /setRoomSlugErrorState\(/);
  assert.match(mainSrc, /roomSlugInput\.addEventListener\(\s*['"]input['"]/);
});

test('createRoomChipReconciler preserves focus and DOM nodes across clicks, polls, and reordering', () => {
  const { doc, makeEl } = createMockDom({ blurOnInsertBefore: true });
  const roomList = makeEl('div', 'room-list');
  const summary = makeEl('summary');
  doc.body.append(summary, roomList);

  let activeRoomId = 'main';
  let fullLabel = 'Full';
  let formatName = (id) => (id === 'main' ? 'Main District' : `Room ${id}`);

  let currentRooms = [
    { id: 'main', players: 3, capacity: 24 },
    { id: 'fiesta', players: 1, capacity: 24 },
    { id: 'plaza', players: 24, capacity: 24 },
  ];

  const reconciler = createRoomChipReconciler({
    roomList,
    focusFallback: summary,
    onSelect: (id) => {
      activeRoomId = id;
      reconciler.render(currentRooms, activeRoomId);
    },
    formatRoomName: (id) => formatName(id),
    getFullLabel: () => fullLabel,
    doc,
  });

  reconciler.render(currentRooms, activeRoomId);
  assert.equal(roomList.replaceChildrenCount, 0);
  assert.equal(roomList.childNodes.length, 3);

  const [mainChip, fiestaChip, plazaChip] = roomList.childNodes;
  assert.equal(mainChip.getAttribute('aria-pressed'), 'true');
  assert.equal(fiestaChip.getAttribute('aria-pressed'), 'false');
  assert.equal(plazaChip.classList.contains('is-full'), true);
  assert.match(plazaChip.textContent, /24\/24 · Full/);

  // 1. Focus and click a chip: same DOM node stays focused and aria-pressed flips in place.
  fiestaChip.focus();
  fiestaChip.click();
  assert.equal(activeRoomId, 'fiesta');
  assert.equal(doc.activeElement, fiestaChip, 'click must keep focus on the activated .room-chip');
  assert.equal(roomList.childNodes[1], fiestaChip, 'chip DOM node must be reused');
  assert.equal(fiestaChip.getAttribute('aria-pressed'), 'true');
  assert.equal(fiestaChip.classList.contains('is-active'), true);
  assert.equal(mainChip.getAttribute('aria-pressed'), 'false');
  assert.equal(roomList.replaceChildrenCount, 0);

  // 2. Occupancy poll updates counts and locale labels in place without losing focus.
  currentRooms = [
    { id: 'main', players: 8, capacity: 24 },
    { id: 'fiesta', players: 5, capacity: 24 },
    { id: 'plaza', players: 24, capacity: 24 },
  ];
  fullLabel = '만석';
  formatName = (id) => (id === 'main' ? '메인 광장' : `${id} 방`);
  reconciler.render(currentRooms, activeRoomId);
  assert.equal(doc.activeElement, fiestaChip, 'poll must preserve focus on .room-chip');
  assert.equal(fiestaChip.textContent, 'fiesta 방5/24');
  assert.match(plazaChip.textContent, /24\/24 · 만석/);

  // 3. Reordering chips via insertBefore restores focus even if insertBefore blurs the moved node.
  currentRooms = [
    { id: 'plaza', players: 24, capacity: 24 },
    { id: 'fiesta', players: 5, capacity: 24 },
    { id: 'main', players: 8, capacity: 24 },
  ];
  reconciler.render(currentRooms, activeRoomId);
  assert.deepEqual(roomList.childNodes, [plazaChip, fiestaChip, mainChip]);
  assert.equal(doc.activeElement, fiestaChip, 'reordering must preserve focus on the moved chip');
  assert.deepEqual(fiestaChip.lastFocusOptions, { preventScroll: true });
});

test('createRoomChipReconciler moves focus to adjacent chip or summary fallback when focused chip disappears', () => {
  const { doc, makeEl } = createMockDom();
  const roomList = makeEl('div', 'room-list');
  const summary = makeEl('summary');
  const slugInput = makeEl('input', 'room-slug-input');
  doc.body.append(summary, roomList, slugInput);

  const reconciler = createRoomChipReconciler({
    roomList,
    focusFallback: summary,
    onSelect: () => {},
    formatRoomName: (id) => id,
    getFullLabel: () => 'Full',
    doc,
  });

  reconciler.render(
    [
      { id: 'main', players: 2, capacity: 24 },
      { id: 'main-2', players: 1, capacity: 24 },
      { id: 'custom', players: 1, capacity: 24 },
    ],
    'main',
  );
  const [mainChip, overflowChip, customChip] = roomList.childNodes;

  // Removing a middle focused chip moves focus to the next surviving chip.
  overflowChip.focus();
  reconciler.render(
    [
      { id: 'main', players: 2, capacity: 24 },
      { id: 'custom', players: 1, capacity: 24 },
    ],
    'main',
  );
  assert.equal(doc.activeElement, customChip, 'expected focus to move to the next adjacent chip');

  // Removing the last focused chip moves focus to the previous surviving chip.
  reconciler.render([{ id: 'main', players: 2, capacity: 24 }], 'main');
  assert.equal(doc.activeElement, mainChip, 'expected focus to move to the previous adjacent chip');

  // Removing all remaining chips falls back to #room-switcher > summary.
  reconciler.render([], 'main');
  assert.equal(doc.activeElement, summary, 'expected focus fallback to #room-switcher > summary');
  assert.deepEqual(summary.lastFocusOptions, { preventScroll: true });

  // Focus outside #room-list (e.g. #room-slug-input) is never stolen on poll updates.
  reconciler.render([{ id: 'main', players: 2, capacity: 24 }], 'main');
  slugInput.focus();
  reconciler.render([], 'main');
  assert.equal(doc.activeElement, slugInput, 'must not steal focus from outside #room-list');
});

test('setRoomSlugErrorState toggles aria-invalid, aria-describedby, and hidden state cleanly', () => {
  const { makeEl } = createMockDom();
  const input = makeEl('input', 'room-slug-input');
  const errorEl = makeEl('p', 'room-slug-error');
  errorEl.hidden = true;

  // Invalid slug sets ARIA error attributes and unhides alert text.
  setRoomSlugErrorState({
    input,
    errorEl,
    message: 'Use 1–32 lowercase letters, numbers, or hyphens.',
  });
  assert.equal(errorEl.hidden, false);
  assert.equal(errorEl.textContent, 'Use 1–32 lowercase letters, numbers, or hyphens.');
  assert.equal(input.getAttribute('aria-invalid'), 'true');
  assert.equal(input.getAttribute('aria-describedby'), 'room-slug-error');

  // Locale change while visible updates text and preserves ARIA attributes.
  setRoomSlugErrorState({
    input,
    errorEl,
    message: '영문 소문자, 숫자, 하이픈(-)으로 1~32자까지 입력하세요.',
  });
  assert.equal(errorEl.hidden, false);
  assert.equal(errorEl.textContent, '영문 소문자, 숫자, 하이픈(-)으로 1~32자까지 입력하세요.');
  assert.equal(input.getAttribute('aria-invalid'), 'true');
  assert.equal(input.getAttribute('aria-describedby'), 'room-slug-error');

  // Clearing removes ARIA attributes and hides the alert.
  setRoomSlugErrorState({ input, errorEl, message: null });
  assert.equal(errorEl.hidden, true);
  assert.equal(errorEl.textContent, '');
  assert.equal(input.getAttribute('aria-invalid'), null);
  assert.equal(input.getAttribute('aria-describedby'), null);
});

test('#room-status-dot uses checking and offline states with non-green styling when occupancy is unavailable', () => {
  assert.match(
    indexHtml,
    /id="room-status-dot"[^>]*data-state="checking"/,
    '#room-status-dot should default to data-state="checking" before first occupancy response',
  );
  assert.match(
    mainSrc,
    /roomStatusDot\.dataset\.state\s*=\s*roomFetchFailed\s*\?\s*['"]offline['"]\s*:\s*['"]checking['"]/,
    'renderRoomOccupancy must set roomStatusDot.dataset.state to offline on fetch failure and checking before first response',
  );
  assert.match(
    styleCss,
    /\.room-dot\[data-state="offline"\][^}]*background:\s*#[0-9a-f]{3,8}/i,
    'src/style.css must style .room-dot[data-state="offline"]',
  );
  assert.match(
    styleCss,
    /\.room-dot\[data-state="checking"\][^}]*background:\s*#[0-9a-f]{3,8}/i,
    'src/style.css must style .room-dot[data-state="checking"]',
  );
  assert.doesNotMatch(
    styleCss,
    /\.room-dot\[data-state="offline"\][^}]*#7ee3b3/i,
    'offline dot must not use the green open color',
  );
});

test('#join-form auto-applies pending custom room slug and aborts with error + focus when invalid', () => {
  const submitMatch = mainSrc.match(
    /get\('join-form'\)\.addEventListener\('submit',\s*\(event\)\s*=>\s*\{[\s\S]*?\n\}\);/,
  );
  assert.ok(submitMatch, 'expected #join-form submit handler in src/main.js');
  const handlerBody = submitMatch[0];
  const applyIdx = handlerBody.indexOf('applyCustomRoomSlug()');
  const connectIdx = handlerBody.indexOf('connectRoom(');
  assert.ok(applyIdx !== -1, 'join-form submit handler must call applyCustomRoomSlug()');
  assert.ok(connectIdx !== -1, 'join-form submit handler must call connectRoom()');
  assert.ok(
    applyIdx < connectIdx,
    'applyCustomRoomSlug() must run before connectRoom() on join submit',
  );
  assert.match(handlerBody, /roomSlugInput\?\.value\.trim\(\)/);
  assert.match(handlerBody, /roomSwitcher\.open\s*=\s*true/);
  assert.match(handlerBody, /roomSlugInput\.focus\(\)/);

  assert.match(indexHtml, /data-i18n="room\.customHint"/);
  assert.ok(MESSAGES.en['room.customHint'], 'expected EN room.customHint translation');
  assert.ok(MESSAGES.ko['room.customHint'], 'expected KO room.customHint translation');
});

test('.room-switcher-body caps height with internal vertical scroll so footer badges stay visible', () => {
  const bodyBlock = styleCss.match(/\.room-switcher-body\s*\{[^}]*\}/);
  assert.ok(bodyBlock, 'expected .room-switcher-body rule in src/style.css');
  assert.match(bodyBlock[0], /max-height:/, '.room-switcher-body must cap max-height');
  assert.match(
    bodyBlock[0],
    /overflow-y:\s*auto/,
    '.room-switcher-body must enable internal vertical scrolling',
  );
});
