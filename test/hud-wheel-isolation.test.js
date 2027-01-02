import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';

import { shouldIgnoreWorldWheelTarget } from '../src/hud-session.js';

function createMockElement({
  id = '',
  hidden = false,
  attrs = {},
  parentElement = null,
  onLayoutRead = null,
} = {}) {
  const attrMap = new Map(Object.entries(attrs));
  const el = {
    id,
    hidden,
    parentElement,
    getAttribute(name) {
      return attrMap.has(name) ? attrMap.get(name) : null;
    },
    hasAttribute(name) {
      return attrMap.has(name);
    },
    closest(selector) {
      if (selector !== '[data-world-wheel-ignore]') return null;
      let cursor = el;
      while (cursor) {
        if (cursor.hasAttribute?.('data-world-wheel-ignore')) {
          return cursor;
        }
        cursor = cursor.parentElement ?? null;
      }
      return null;
    },
    get scrollHeight() {
      onLayoutRead?.('scrollHeight');
      return 400;
    },
    get clientHeight() {
      onLayoutRead?.('clientHeight');
      return 120;
    },
  };
  return el;
}

test('shouldIgnoreWorldWheelTarget honors visible [data-world-wheel-ignore] ancestors with zero layout reads', () => {
  const layoutReads = [];
  const origGetComputedStyle = globalThis.getComputedStyle;
  globalThis.getComputedStyle = () => {
    layoutReads.push('getComputedStyle');
    return { overflowY: 'auto' };
  };

  try {
    const popover = createMockElement({
      id: 'chat-recipient-popover',
      hidden: false,
      attrs: { 'data-world-wheel-ignore': 'true' },
      onLayoutRead: (prop) => layoutReads.push(prop),
    });
    const optionRow = createMockElement({
      id: 'recipient-option',
      parentElement: popover,
      onLayoutRead: (prop) => layoutReads.push(prop),
    });
    const textNode = {
      nodeType: 3,
      parentElement: optionRow,
    };

    const hudStack = {
      contains: () => true,
      get scrollHeight() {
        layoutReads.push('hudStack.scrollHeight');
        return 300;
      },
      get clientHeight() {
        layoutReads.push('hudStack.clientHeight');
        return 120;
      },
    };

    assert.equal(
      shouldIgnoreWorldWheelTarget(popover, { hudStack, isHudStackScrollable: () => false }),
      true,
      'Visible [data-world-wheel-ignore] host itself should suppress world wheel zoom',
    );
    assert.equal(
      shouldIgnoreWorldWheelTarget(optionRow, { hudStack, isHudStackScrollable: () => false }),
      true,
      'Descendant inside visible [data-world-wheel-ignore] host should suppress world wheel zoom',
    );
    assert.equal(
      shouldIgnoreWorldWheelTarget(textNode, { hudStack, isHudStackScrollable: () => false }),
      true,
      'Text node inside visible [data-world-wheel-ignore] host should resolve via parentElement.closest',
    );
    assert.deepEqual(
      layoutReads,
      [],
      'Matching [data-world-wheel-ignore] must perform zero layout geometry or getComputedStyle reads',
    );
  } finally {
    if (origGetComputedStyle === undefined) {
      delete globalThis.getComputedStyle;
    } else {
      globalThis.getComputedStyle = origGetComputedStyle;
    }
  }
});

test('shouldIgnoreWorldWheelTarget ignores hidden or opted-out [data-world-wheel-ignore] ancestors', () => {
  const hiddenPopover = createMockElement({
    id: 'chat-recipient-popover',
    hidden: true,
    attrs: { 'data-world-wheel-ignore': 'true' },
  });
  const hiddenChild = createMockElement({
    id: 'recipient-option',
    parentElement: hiddenPopover,
  });

  const optedOutHost = createMockElement({
    id: 'non-ignoring-host',
    hidden: false,
    attrs: { 'data-world-wheel-ignore': 'false' },
  });
  const optedOutChild = createMockElement({
    id: 'opted-out-child',
    parentElement: optedOutHost,
  });

  const canvas = createMockElement({ id: 'world-canvas' });

  assert.equal(
    shouldIgnoreWorldWheelTarget(hiddenPopover),
    false,
    'Hidden [data-world-wheel-ignore] host must not block world wheel zoom',
  );
  assert.equal(
    shouldIgnoreWorldWheelTarget(hiddenChild),
    false,
    'Child inside hidden [data-world-wheel-ignore] host must not block world wheel zoom',
  );
  assert.equal(
    shouldIgnoreWorldWheelTarget(optedOutChild),
    false,
    'Explicit data-world-wheel-ignore="false" must not block world wheel zoom',
  );
  assert.equal(
    shouldIgnoreWorldWheelTarget(canvas),
    false,
    'Plain canvas element without [data-world-wheel-ignore] must allow world wheel zoom',
  );
});

test('HUD chat inputs, popovers, and meeting scroll surfaces declare data-world-wheel-ignore and overscroll-behavior: contain', async () => {
  const [
    hudShellJs,
    hudShellCss,
    chatFormatJs,
    chatRichUiCss,
    recipientPickerJs,
    recipientPickerCss,
    pinnedBarJs,
    replyPinCss,
    meetingReaderJs,
    meetingReaderCss,
    meetingScreenJs,
    meetingScreenCss,
    mentionPopoverJs,
    mentionPopoverCss,
    webcamBubblesJs,
    webcamBubblesCss,
  ] = await Promise.all([
    readFile(new URL('../src/hud-shell.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/hud-shell.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-format.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-rich-ui.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-recipient-picker.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-recipient-picker.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-pinned-bar.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-reply-pin.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/hud-meeting-reader.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/hud-meeting-reader.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/meeting-screen-tool.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/meeting-screen-tool.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-mention-popover.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-mention-popover.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/webcam-bubbles-hud.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/webcam-bubbles.css', import.meta.url), 'utf8'),
  ]);

  assert.match(
    hudShellJs,
    /<textarea[^>]*id="chat-input"[^>]*data-world-wheel-ignore="true"/,
    '#chat-input must declare data-world-wheel-ignore="true"',
  );
  assert.match(
    hudShellCss,
    /#chat-input\s*\{[^}]*overscroll-behavior:\s*contain;/,
    '#chat-input must set overscroll-behavior: contain',
  );

  assert.match(
    chatFormatJs,
    /editInput\.className\s*=\s*'chat-edit-input';[\s\S]*?editInput\.setAttribute\('data-world-wheel-ignore',\s*'true'\);/,
    '.chat-edit-input must set data-world-wheel-ignore="true"',
  );
  assert.match(
    chatRichUiCss,
    /\.chat-edit-input\s*\{[^}]*overscroll-behavior:\s*contain;/,
    '.chat-edit-input must set overscroll-behavior: contain',
  );

  assert.match(
    recipientPickerJs,
    /popover\.id\s*=\s*'chat-recipient-popover';[\s\S]*?popover\.setAttribute\('data-world-wheel-ignore',\s*'true'\);/,
    '#chat-recipient-popover must set data-world-wheel-ignore="true"',
  );
  assert.match(
    recipientPickerCss,
    /\.chat-recipient-popover-list\s*\{[^}]*overscroll-behavior:\s*contain;/,
    '.chat-recipient-popover-list must set overscroll-behavior: contain',
  );

  assert.match(
    pinnedBarJs,
    /chatPinnedList\.id\s*=\s*'chat-pinned-list';[\s\S]*?chatPinnedList\.setAttribute\('data-world-wheel-ignore',\s*'true'\);/,
    '#chat-pinned-list must set data-world-wheel-ignore="true"',
  );
  assert.match(
    replyPinCss,
    /\.chat-pinned-list\s*\{[^}]*overscroll-behavior:\s*contain;/,
    '.chat-pinned-list must set overscroll-behavior: contain',
  );

  assert.match(
    meetingReaderJs,
    /id="meeting-screen-body"[^>]*data-world-wheel-ignore="true"/,
    '#meeting-screen-body shell must declare data-world-wheel-ignore="true"',
  );
  assert.match(
    meetingScreenJs,
    /id="meeting-screen-body"[^>]*data-world-wheel-ignore="true"/,
    'MEETING_SCREEN_BODY_HTML must declare data-world-wheel-ignore="true"',
  );
  assert.match(
    meetingScreenCss,
    /\.meeting-screen-body\s*\{[^}]*overscroll-behavior:\s*contain;/,
    '.meeting-screen-body must set overscroll-behavior: contain',
  );

  assert.match(
    meetingReaderJs,
    /id="meeting-watch-body"[^>]*data-world-wheel-ignore="true"/,
    '#meeting-watch-body must declare data-world-wheel-ignore="true"',
  );
  assert.match(
    meetingReaderJs,
    /id="meeting-notes-body"[^>]*data-world-wheel-ignore="true"/,
    '#meeting-notes-body must declare data-world-wheel-ignore="true"',
  );
  assert.match(
    meetingReaderCss,
    /\.meeting-notes-body\s*\{[^}]*overscroll-behavior:\s*contain;/,
    '.meeting-notes-body must set overscroll-behavior: contain',
  );
  assert.match(
    meetingReaderCss,
    /\.meeting-watch-body\s*\{[^}]*overscroll-behavior:\s*contain;/,
    '.meeting-watch-body must set overscroll-behavior: contain',
  );

  assert.match(
    mentionPopoverJs,
    /id="chat-mention-popover"[^>]*data-world-wheel-ignore="true"/,
    '#chat-mention-popover must declare data-world-wheel-ignore="true"',
  );
  assert.match(
    mentionPopoverCss,
    /\.chat-mention-popover\s*\{[^}]*overscroll-behavior:\s*contain;/,
    '.chat-mention-popover must set overscroll-behavior: contain',
  );

  assert.match(
    webcamBubblesJs,
    /strip\.dataset\.worldWheelIgnore\s*=\s*'true';/,
    'Expanded #webcam-bubble-strip must set data-world-wheel-ignore="true"',
  );
  assert.match(
    webcamBubblesCss,
    /\.webcam-bubble-strip\[data-expanded="true"\]\s*\{[^}]*overscroll-behavior:\s*contain;/,
    'Expanded .webcam-bubble-strip must set overscroll-behavior: contain',
  );
});

test('static guard: every scrollable CSS surface in src/ is accounted for by wheel isolation or modal/overlay guards', async () => {
  const ACCOUNTED_SCROLL_SURFACES = new Set([
    // Declarative data-world-wheel-ignore surfaces
    'chat-mention-popover.css :: .chat-mention-popover',
    'chat-recipient-picker.css :: .chat-recipient-popover-list',
    'chat-reply-pin.css :: .chat-pinned-list',
    'meeting-screen-tool.css :: .meeting-screen-body',
    'hud-meeting-reader.css :: .meeting-watch-body',
    'webcam-bubbles.css :: .webcam-bubble-strip[data-expanded="true"]',
    // Explicitly wheel-guarded HUD surfaces in hud-session.js
    'hud-shell.css :: #chat-log',
    'hud-shell.css :: .hud-stack',
    'hud-meeting-reader.css :: .meeting-slide-body',
    'hud-meeting-reader.css :: .meeting-timer-body, .meeting-poll-body, .meeting-notes-body',
    'meeting-whiteboard-tool.css :: .meeting-board-body',
    'meeting-whiteboard-tool.css :: .meeting-board-item-editor',
    'meeting-whiteboard-tool.css :: .meeting-board-templates-popover',
    'live-captions-hud.css :: .voice-transcript-list',
    // Full-screen modals & overlayManager-registered popovers
    'controls-help-modal.css :: .help-modal-body',
    'district-map-modal.css :: .map-pin-picker-list',
    'district-map-modal.css :: .sidebar-scroll',
    'district-map-modal.css :: .map-modal-body',
    'hud-nav-controls.css :: .nav-pad',
    'hud-room-switcher.css :: .hud-room-popover',
    'hud-room-switcher.css :: .hud-room-popover .room-chips',
    'hud-room-switcher.css :: .hud-room-mgmt-list',
    'hud-room-switcher.css :: .hud-room-pending-knocks-list',
    'hud-room-switcher.css :: .hud-room-popover, .roster-popover',
    'hud-room-switcher.css :: #roster',
    'hud-settings-popover.css :: .audio-popover',
    'invite-share-modal.css :: .invite-modal-body',
    'photo-mode.css :: .photo-tools-drawer[data-open="true"]',
    'quick-jump-modal.css :: .quick-jump-results',
    // Pre-join lobby / document / responsive layout containers
    'style.css :: html, body',
    'style.css :: .room-switcher-body',
    'style.css :: .entry-audio-body',
    'hud-shell.css :: .side-panels',
    'hud-onboarding.css :: .onboarding-checklist[data-collapsed="false"] .onboarding-body',
  ]);

  const srcDir = new URL('../src/', import.meta.url);
  const files = (await readdir(srcDir)).filter((name) => name.endsWith('.css')).sort();
  const unaccounted = [];

  for (const file of files) {
    const css = await readFile(new URL(file, srcDir), 'utf8');
    const ruleRe = /([^{}@]+)\{([^{}]+)\}/g;
    let match = ruleRe.exec(css);
    while (match) {
      if (/\boverflow(?:-y)?\s*:\s*(?:auto|scroll)\b/.test(match[2])) {
        const selector = match[1]
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .replace(/\s+/g, ' ')
          .trim();
        const key = `${file} :: ${selector}`;
        if (!ACCOUNTED_SCROLL_SURFACES.has(key)) {
          unaccounted.push(key);
        }
      }
      match = ruleRe.exec(css);
    }
  }

  assert.deepEqual(
    unaccounted,
    [],
    `New scrollable HUD CSS surface(s) found without wheel isolation registration: ${unaccounted.join(', ')}. Add data-world-wheel-ignore="true" + overscroll-behavior: contain (or register as an overlay) and update ACCOUNTED_SCROLL_SURFACES.`,
  );
});
