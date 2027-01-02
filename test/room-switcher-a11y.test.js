import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { setFieldErrorState } from '../src/field-error.js';
import { MESSAGES } from '../src/i18n.js';
import { createRoomChipReconciler } from '../src/room-switcher.js';

const indexHtml = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const mainSrc = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const styleCss = fs.readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
const hudRoomSwitcherSrc = fs.readFileSync(
  new URL('../src/hud-room-switcher.js', import.meta.url),
  'utf8',
);
const hudRoomSwitcherCss = fs.readFileSync(
  new URL('../src/hud-room-switcher.css', import.meta.url),
  'utf8',
);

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
  assert.match(mainSrc, /setFieldErrorState\(\s*\{[\s\S]*?input:\s*roomSlugInput/);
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

test('setFieldErrorState toggles aria-invalid, aria-describedby, and hidden state cleanly for room slug errors', () => {
  const { makeEl } = createMockDom();
  const input = makeEl('input', 'room-slug-input');
  const errorEl = makeEl('p', 'room-slug-error');
  errorEl.hidden = true;

  // Invalid slug sets ARIA error attributes and unhides alert text.
  setFieldErrorState({
    input,
    errorEl,
    message: 'Use 1–32 lowercase letters, numbers, or hyphens.',
  });
  assert.equal(errorEl.hidden, false);
  assert.equal(errorEl.textContent, 'Use 1–32 lowercase letters, numbers, or hyphens.');
  assert.equal(input.getAttribute('aria-invalid'), 'true');
  assert.equal(input.getAttribute('aria-describedby'), 'room-slug-error');

  // Locale change while visible updates text and preserves ARIA attributes.
  setFieldErrorState({
    input,
    errorEl,
    message: '영문 소문자, 숫자, 하이픈(-)으로 1~32자까지 입력하세요.',
  });
  assert.equal(errorEl.hidden, false);
  assert.equal(errorEl.textContent, '영문 소문자, 숫자, 하이픈(-)으로 1~32자까지 입력하세요.');
  assert.equal(input.getAttribute('aria-invalid'), 'true');
  assert.equal(input.getAttribute('aria-describedby'), 'room-slug-error');

  // Clearing removes ARIA attributes and hides the alert.
  setFieldErrorState({ input, errorEl, message: null });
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
    /get\('join-form'\)\.addEventListener\('submit',\s*async\s*\(event\)\s*=>\s*\{[\s\S]*?\n\}\);/,
  );
  assert.ok(submitMatch, 'expected #join-form submit handler in src/main.js');
  const handlerBody = submitMatch[0];
  const applyIdx = handlerBody.indexOf('applyCustomRoomSlug()');
  const connectIdx = handlerBody.indexOf('ensureHudSession()');
  assert.ok(applyIdx !== -1, 'join-form submit handler must call applyCustomRoomSlug()');
  assert.ok(connectIdx !== -1, 'join-form submit handler must call ensureHudSession()');
  assert.ok(
    applyIdx < connectIdx,
    'applyCustomRoomSlug() must run before ensureHudSession() on join submit',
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

test('#join-form provides novalidate, nickname-autocompleted required #visitor-name, and hidden #visitor-name-error without duplicate alert role', () => {
  const formMatch = indexHtml.match(/<form\b[^>]*id="join-form"[^>]*>[\s\S]*?<\/form>/);
  assert.ok(formMatch, 'expected #join-form in index.html');
  const formOpenTag = formMatch[0].match(/<form\b[^>]*>/)[0];
  assert.match(formOpenTag, /\bnovalidate\b/, '#join-form must include novalidate');
  assert.doesNotMatch(
    formOpenTag,
    /\bautocomplete="off"/i,
    '#join-form must omit autocomplete="off" so browser autofill works on #visitor-name',
  );

  const inputMatch = formMatch[0].match(/<input\b[^>]*id="visitor-name"[^>]*>/);
  assert.ok(inputMatch, 'expected #visitor-name inside #join-form');
  assert.match(inputMatch[0], /\brequired\b/, '#visitor-name must keep required attribute');
  assert.match(
    inputMatch[0],
    /\bautocomplete="nickname"/,
    '#visitor-name must set autocomplete="nickname" per WCAG 2.2 SC 1.3.5 / H98',
  );

  const errorMatch = formMatch[0].match(/<p\b[^>]*id="visitor-name-error"[^>]*>/);
  assert.ok(errorMatch, 'expected #visitor-name-error inside #join-form');
  assert.doesNotMatch(
    errorMatch[0],
    /\brole="(alert|status)"/,
    '#visitor-name-error must not duplicate live-region roles (announced via shared announcer)',
  );
  assert.doesNotMatch(
    errorMatch[0],
    /\baria-live=/,
    '#visitor-name-error must not carry aria-live',
  );
  assert.match(errorMatch[0], /\bhidden\b/, '#visitor-name-error must start hidden');

  assert.match(
    styleCss,
    /\.entry-field-error\s*\{[^}]*color:\s*#ffb9a8/i,
    'src/style.css must style .entry-field-error with #ffb9a8 text',
  );
  assert.match(
    styleCss,
    /\.entry-field input\[aria-invalid="true"\]\s*\{[^}]*border-color:/,
    'src/style.css must add an aria-invalid border accent on .entry-field input',
  );
});

test('src/main.js wires setFieldErrorState and input-clear listener for #visitor-name', () => {
  const submitMatch = mainSrc.match(
    /get\('join-form'\)\.addEventListener\('submit',\s*async\s*\(event\)\s*=>\s*\{[\s\S]*?\n\}\);/,
  );
  assert.ok(submitMatch, 'expected #join-form submit handler in src/main.js');
  const handlerBody = submitMatch[0];

  const guardIdx = handlerBody.indexOf(
    'if (joining || hudSession?.hasActiveSocket?.() || entryButton.disabled) return;',
  );
  const emptyCheckIdx = handlerBody.indexOf('if (!name)');
  assert.ok(
    guardIdx !== -1,
    'submit handler must guard joining || hudSession?.hasActiveSocket?.() || entryButton.disabled',
  );
  assert.ok(emptyCheckIdx !== -1, 'submit handler must check !name');
  assert.ok(
    guardIdx < emptyCheckIdx,
    'active-join / entryButton.disabled guard must run before empty name validation',
  );

  assert.match(handlerBody, /setFieldErrorState\(\s*\{[\s\S]*?input:\s*visitorName/);
  assert.match(handlerBody, /errorEl:\s*visitorNameError/);
  assert.match(handlerBody, /t\('arrival\.nameRequired'\)/);
  assert.match(handlerBody, /visitorName\.focus\(\)/);
  assert.match(mainSrc, /visitorName\.addEventListener\(\s*['"]input['"]/);

  assert.ok(MESSAGES.en['arrival.nameRequired'], 'expected EN arrival.nameRequired translation');
  assert.ok(MESSAGES.ko['arrival.nameRequired'], 'expected KO arrival.nameRequired translation');
});

test('setFieldErrorState toggles aria-invalid, aria-describedby, and hidden state cleanly', () => {
  const { makeEl } = createMockDom();
  const input = makeEl('input', 'visitor-name');
  const errorEl = makeEl('p', 'visitor-name-error');
  errorEl.hidden = true;

  setFieldErrorState({
    input,
    errorEl,
    message: MESSAGES.en['arrival.nameRequired'],
  });
  assert.equal(errorEl.hidden, false);
  assert.equal(errorEl.textContent, MESSAGES.en['arrival.nameRequired']);
  assert.equal(input.getAttribute('aria-invalid'), 'true');
  assert.equal(input.getAttribute('aria-describedby'), 'visitor-name-error');

  setFieldErrorState({
    input,
    errorEl,
    message: MESSAGES.ko['arrival.nameRequired'],
  });
  assert.equal(errorEl.hidden, false);
  assert.equal(errorEl.textContent, MESSAGES.ko['arrival.nameRequired']);
  assert.equal(input.getAttribute('aria-invalid'), 'true');
  assert.equal(input.getAttribute('aria-describedby'), 'visitor-name-error');

  setFieldErrorState({ input, errorEl, message: null });
  assert.equal(errorEl.hidden, true);
  assert.equal(errorEl.textContent, '');
  assert.equal(input.getAttribute('aria-invalid'), null);
  assert.equal(input.getAttribute('aria-describedby'), null);
});

test('setFieldErrorState routes assertive announcements with forceRepeat, respects announce:false, and resets key on clear', () => {
  const { makeEl } = createMockDom();
  const input = makeEl('input', 'visitor-name');
  const errorEl = makeEl('p', 'visitor-name-error');
  errorEl.hidden = true;

  const calls = [];
  const resets = [];
  const announcer = {
    announceAssertive(message, options) {
      calls.push({ message, options });
      return true;
    },
    resetKey(key) {
      resets.push(key);
    },
  };

  setFieldErrorState({
    input,
    errorEl,
    message: MESSAGES.en['arrival.nameRequired'],
    announcer,
  });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {
    message: MESSAGES.en['arrival.nameRequired'],
    options: { dedupeKey: 'visitor-name-error', forceRepeat: true },
  });

  // Repeated submission still announces via forceRepeat: true
  setFieldErrorState({
    input,
    errorEl,
    message: MESSAGES.en['arrival.nameRequired'],
    announcer,
  });
  assert.equal(calls.length, 2);

  // Locale refresh suppresses re-announcement
  setFieldErrorState({
    input,
    errorEl,
    message: MESSAGES.ko['arrival.nameRequired'],
    announcer,
    announce: false,
  });
  assert.equal(calls.length, 2);

  // Clearing error resets the dedupe key
  setFieldErrorState({ input, errorEl, message: null, announcer });
  assert.deepEqual(resets, ['visitor-name-error']);
});

test('createRoomChipReconciler renders star/remove action buttons and restores focus when a saved chip is removed', () => {
  const { doc, makeEl } = createMockDom();
  const roomList = makeEl('div', 'room-favorites-list');
  const summary = makeEl('summary');
  doc.body.append(summary, roomList);

  const selected = [];
  const starred = new Set(['team-fiesta', 'design-crit']);
  let rooms = [
    { id: 'team-fiesta', players: 4, capacity: 24, isFavorite: true },
    { id: 'design-crit', players: 0, capacity: 24, isFavorite: true, isIdle: true },
  ];

  const reconciler = createRoomChipReconciler({
    roomList,
    focusFallback: summary,
    onSelect: (id) => selected.push(id),
    onToggleFavorite: (id) => {
      if (starred.has(id)) starred.delete(id);
      else starred.add(id);
      rooms = rooms.filter((r) => starred.has(r.id));
      reconciler.render(rooms, 'main');
    },
    onRemove: (id) => {
      starred.delete(id);
      rooms = rooms.filter((r) => r.id !== id);
      reconciler.render(rooms, 'main');
    },
    isFavorite: (id) => starred.has(id),
    formatRoomName: (id) => `Room ${id}`,
    getFullLabel: () => 'Full',
    doc,
  });

  reconciler.render(rooms, 'main');
  assert.equal(roomList.childNodes.length, 2);

  const [fiestaItem, critItem] = roomList.childNodes;
  assert.equal(fiestaItem.classList.contains('room-chip-item'), true);
  assert.equal(critItem.classList.contains('is-idle'), true);

  const [fiestaStar, fiestaChip, fiestaRemove] = fiestaItem.childNodes;
  const [critStar, critChip, critRemove] = critItem.childNodes;
  assert.equal(fiestaStar.getAttribute('aria-pressed'), 'true');
  assert.equal(fiestaStar.getAttribute('aria-label'), 'Unfavorite Room team-fiesta');
  assert.equal(fiestaRemove.getAttribute('aria-label'), 'Remove Room team-fiesta');
  assert.match(critChip.textContent, /0\/24/);

  // Clicking chip selects the room.
  fiestaChip.click();
  assert.deepEqual(selected, ['team-fiesta']);

  // Focusing the remove button and activating it moves focus to the surviving adjacent chip.
  fiestaRemove.focus();
  fiestaRemove.click();
  assert.equal(roomList.childNodes.length, 1);
  assert.equal(
    doc.activeElement,
    critChip,
    'removing focused chip must move focus to adjacent chip',
  );

  // Focusing the star button on the last chip and unstarring moves focus to focusFallback.
  critStar.focus();
  critStar.click();
  assert.equal(roomList.childNodes.length, 0);
  assert.equal(doc.activeElement, summary, 'emptying list must restore focus to fallback');
  assert.ok(critRemove);
});

test('HUD_ROOM_KNOCK_PROMPT_HTML pairs #hud-room-knock-passcode-label with #hud-room-knock-passcode-input and coarse-pointer CSS enforces 44px targets', () => {
  const knockPromptMatch = hudRoomSwitcherSrc.match(
    /const HUD_ROOM_KNOCK_PROMPT_HTML\s*=\s*`([\s\S]*?)`;/,
  );
  assert.ok(knockPromptMatch, 'expected HUD_ROOM_KNOCK_PROMPT_HTML in src/hud-room-switcher.js');
  const knockHtml = knockPromptMatch[1];

  const rowMatch = knockHtml.match(
    /<div\b[^>]*id="hud-room-knock-passcode-row"[^>]*>[\s\S]*?<\/div>\s*<\/div>/,
  );
  assert.ok(
    rowMatch,
    'expected #hud-room-knock-passcode-row wrapper in HUD_ROOM_KNOCK_PROMPT_HTML',
  );
  assert.match(
    rowMatch[0],
    /<div\b[^>]*id="hud-room-knock-passcode-row"[^>]*class="room-custom-group"[^>]*\bhidden\b/,
    '#hud-room-knock-passcode-row must use .room-custom-group and start hidden',
  );

  const labelMatch = rowMatch[0].match(/<label\b[^>]*id="hud-room-knock-passcode-label"[^>]*>/);
  assert.ok(labelMatch, 'expected #hud-room-knock-passcode-label inside passcode row');
  assert.match(
    labelMatch[0],
    /\bfor="hud-room-knock-passcode-input"/,
    '#hud-room-knock-passcode-label must associate with #hud-room-knock-passcode-input via for',
  );
  assert.match(
    labelMatch[0],
    /\bclass="eyebrow"/,
    '#hud-room-knock-passcode-label must use .eyebrow class',
  );
  assert.doesNotMatch(
    labelMatch[0],
    /\bdata-i18n=/,
    '#hud-room-knock-passcode-label must not set data-i18n that would overwrite interpolated {room} text',
  );
  assert.match(
    rowMatch[0],
    /<div\b[^>]*class="room-custom-row"[^>]*>[\s\S]*?<input\b[^>]*id="hud-room-knock-passcode-input"[^>]*>/,
    '#hud-room-knock-passcode-input must remain inside .room-custom-row for flex input styling',
  );

  const coarseRuleMatch = hudRoomSwitcherCss.match(
    /@media \(pointer: coarse\)\s*\{[\s\S]*?min-width:\s*var\(--touch-min\);\s*min-height:\s*var\(--touch-min\);/,
  );
  assert.ok(coarseRuleMatch, 'expected @media (pointer: coarse) var(--touch-min) rule');
  assert.match(
    coarseRuleMatch[0],
    /#hud-room-knock-passcode-input\b/,
    'coarse-pointer touch target rule must include #hud-room-knock-passcode-input',
  );
  assert.match(
    coarseRuleMatch[0],
    /#hud-room-knock-send\b/,
    'coarse-pointer touch target rule must include #hud-room-knock-send',
  );
  assert.match(
    coarseRuleMatch[0],
    /#hud-room-knock-cancel\b/,
    'coarse-pointer touch target rule must include #hud-room-knock-cancel',
  );
});

test('#hud-room-pending-knocks-list carries aria-labelledby and .hud-room-knock-note wraps cleanly without ellipsis clipping', () => {
  const listTagMatch = hudRoomSwitcherSrc.match(
    /<ul\b[^>]*id="hud-room-pending-knocks-list"[^>]*>/,
  );
  assert.ok(listTagMatch, 'expected #hud-room-pending-knocks-list in src/hud-room-switcher.js');
  assert.match(
    listTagMatch[0],
    /\baria-labelledby="hud-room-pending-knocks-label"/,
    '#hud-room-pending-knocks-list must reference #hud-room-pending-knocks-label via aria-labelledby',
  );

  const rowBlock = hudRoomSwitcherCss.match(/\.hud-room-knock-row\s*\{[^}]*\}/);
  assert.ok(rowBlock, 'expected .hud-room-knock-row rule in src/hud-room-switcher.css');
  assert.match(rowBlock[0], /flex-wrap:\s*wrap/, '.hud-room-knock-row must allow wrapping');
  assert.match(
    rowBlock[0],
    /align-items:\s*flex-start/,
    '.hud-room-knock-row must align wrapped items to flex-start',
  );

  const noteBlock = hudRoomSwitcherCss.match(/\.hud-room-knock-note\s*\{[^}]*\}/);
  assert.ok(noteBlock, 'expected .hud-room-knock-note rule in src/hud-room-switcher.css');
  assert.match(noteBlock[0], /white-space:\s*normal/, '.hud-room-knock-note must wrap lines');
  assert.match(
    noteBlock[0],
    /overflow-wrap:\s*anywhere/,
    '.hud-room-knock-note must break long unspaced tokens cleanly',
  );
  assert.doesNotMatch(
    noteBlock[0],
    /white-space:\s*nowrap/,
    '.hud-room-knock-note must not clip with nowrap',
  );
  assert.doesNotMatch(
    noteBlock[0],
    /text-overflow:\s*ellipsis/,
    '.hud-room-knock-note must not truncate with ellipsis',
  );

  const actionsBlock = hudRoomSwitcherCss.match(/\.hud-room-knock-row-actions\s*\{[^}]*\}/);
  assert.ok(actionsBlock, 'expected .hud-room-knock-row-actions rule in src/hud-room-switcher.css');
  assert.match(
    actionsBlock[0],
    /margin-left:\s*auto/,
    '.hud-room-knock-row-actions must right-align when wrapped on narrow viewports',
  );
});
