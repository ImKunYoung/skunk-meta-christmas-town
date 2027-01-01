import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync } from 'node:zlib';
import { CHAT_EMOJI_POPOVER_HTML, mountChatEmojiPopover } from '../src/chat-emoji-popover.js';
import { CHAT_MENTION_POPOVER_HTML, mountChatMentionPopover } from '../src/chat-mention-popover.js';
import { CONNECTION_BANNER_HTML, mountConnectionBanner } from '../src/hud-connection-banner.js';
import { MEETING_SLIDE_READER_HTML, mountMeetingSlideReader } from '../src/hud-meeting-reader.js';
import { MIC_RECOVERY_HTML, mountMicRecovery } from '../src/hud-mic-recovery.js';
import { mountNavPad, NAV_PAD_HTML } from '../src/hud-nav-pad.js';
import { mountOnboardingChecklist, ONBOARDING_CHECKLIST_HTML } from '../src/hud-onboarding.js';
import { mountPhotoShell, PHOTO_SHELL_HTML } from '../src/hud-photo-shell.js';
import { mountRoomSwitcherPopover, ROOM_SWITCHER_POPOVER_HTML } from '../src/hud-room-switcher.js';
import { mountSettingsPopover, SETTINGS_POPOVER_HTML } from '../src/hud-settings-popover.js';
import { HUD_SHELL_HTML } from '../src/hud-shell.js';
import { mountSoloWelcomeBanner, SOLO_WELCOME_BANNER_HTML } from '../src/hud-solo-welcome.js';
import { mountTouchControls, TOUCH_CONTROLS_HTML } from '../src/hud-touch-controls.js';
import { LIVE_CAPTIONS_HTML, mountLiveCaptionsTray } from '../src/live-captions-hud.js';
import {
  mountWayfindingHud,
  WAYFINDING_PILL_HTML,
  WAYPOINT_EDGE_ARROW_HTML,
} from '../src/wayfinding.js';

const root = new URL('../', import.meta.url);
const rootDir = fileURLToPath(root);

function createMockContainerDoc() {
  const byId = new Map();
  const makeNode = (id = '', className = '') => {
    const node = {
      id,
      className,
      parentNode: null,
      children: [],
      append(...nodes) {
        for (const child of nodes) {
          if (!child) continue;
          child.parentNode = node;
          node.children.push(child);
          if (child.id) byId.set(child.id, child);
        }
      },
      insertBefore(newNode, refNode) {
        if (!newNode) return newNode;
        const idx = node.children.indexOf(refNode);
        newNode.parentNode = node;
        if (idx === -1) {
          node.children.push(newNode);
        } else {
          node.children.splice(idx, 0, newNode);
        }
        if (newNode.id) byId.set(newNode.id, newNode);
        return newNode;
      },
      querySelector(sel) {
        if (sel.startsWith('.')) {
          const cls = sel.slice(1);
          return (
            node.children.find((child) =>
              String(child.className || '')
                .split(/\s+/)
                .includes(cls),
            ) ?? null
          );
        }
        return null;
      },
    };
    if (id) byId.set(id, node);
    return node;
  };

  const doc = {
    body: makeNode('body'),
    getElementById: (id) => byId.get(id) ?? null,
    createElement: () => ({
      set innerHTML(html) {
        const topNodes = [];
        const firstId = html.match(/id="([^"]+)"/)?.[1] ?? '';
        const firstClass = html.match(/class="([^"]+)"/)?.[1] ?? '';
        if (html.includes('id="photo-bar"') && html.includes('id="photo-countdown"')) {
          topNodes.push(
            makeNode('photo-bar', 'photo-bar'),
            makeNode('photo-countdown', 'photo-countdown'),
            makeNode('photo-flash', 'photo-flash'),
          );
        } else if (
          html.includes('id="voice-captions-live"') &&
          html.includes('id="voice-captions-tray"')
        ) {
          topNodes.push(
            makeNode('voice-captions-live', 'sr-only'),
            makeNode('voice-captions-tray', 'voice-captions-tray'),
          );
        } else {
          topNodes.push(makeNode(firstId, firstClass));
        }
        this.content = {
          firstElementChild: topNodes[0],
          children: topNodes,
        };
      },
    }),
  };

  return { doc, makeNode, byId };
}

test('HUD_SHELL_HTML excludes all 5 lazy HUD subtrees while deferred modules own their markup', () => {
  const deferredMarkers = [
    ['id="photo-bar"', PHOTO_SHELL_HTML],
    ['id="photo-countdown"', PHOTO_SHELL_HTML],
    ['id="photo-flash"', PHOTO_SHELL_HTML],
    ['class="audio-popover settings-popover"', SETTINGS_POPOVER_HTML],
    ['id="hud-locale-toggle"', SETTINGS_POPOVER_HTML],
    ['id="onboarding-checklist"', ONBOARDING_CHECKLIST_HTML],
    ['id="touch-controls"', TOUCH_CONTROLS_HTML],
    ['id="nav-pad"', NAV_PAD_HTML],
    ['id="meeting-slide-reader"', MEETING_SLIDE_READER_HTML],
    ['id="room-presence-panel-visitors"', ROOM_SWITCHER_POPOVER_HTML],
    ['id="room-presence-panel-rooms"', ROOM_SWITCHER_POPOVER_HTML],
    ['id="hud-room-host-controls"', ROOM_SWITCHER_POPOVER_HTML],
    ['id="voice-captions-live"', LIVE_CAPTIONS_HTML],
    ['id="voice-captions-tray"', LIVE_CAPTIONS_HTML],
    ['id="chat-emoji-popover"', CHAT_EMOJI_POPOVER_HTML],
    ['id="solo-welcome-banner"', SOLO_WELCOME_BANNER_HTML],
    ['id="mic-recovery"', MIC_RECOVERY_HTML],
    ['id="connection-banner"', CONNECTION_BANNER_HTML],
    ['id="chat-mention-popover"', CHAT_MENTION_POPOVER_HTML],
    ['id="wayfinding-pill"', WAYFINDING_PILL_HTML],
    ['id="waypoint-edge-arrow"', WAYPOINT_EDGE_ARROW_HTML],
  ];

  for (const [marker, deferredHtml] of deferredMarkers) {
    assert.equal(
      HUD_SHELL_HTML.includes(marker),
      false,
      `HUD_SHELL_HTML must not eagerly include ${marker}`,
    );
    assert.equal(
      deferredHtml.includes(marker),
      true,
      `Deferred subtree HTML must include ${marker}`,
    );
  }

  // Eager HUD_SHELL_HTML opening tag count dropped from 651 (HUD + Photo) to ~385 elements
  // (currently ~409 after chat search, room topic, #chat-scope-status, and #emote-picker-toggle/#emote-picker-popover).
  const eagerTagCount = (HUD_SHELL_HTML.match(/<[a-zA-Z][\w-]*/g) ?? []).length;
  assert.ok(
    eagerTagCount <= 410,
    `Expected eager HUD_SHELL_HTML to have <= 410 elements, got ${eagerTagCount}`,
  );
});

test('all 6 deferred mount helpers are idempotent and preserve anchor ordering', () => {
  const { doc, makeNode } = createMockContainerDoc();
  const app = makeNode('app');
  const hud = makeNode('hud');
  const audioSettings = makeNode('audio-settings');
  const hudRoomSwitcher = makeNode('hud-room-switcher');
  const hudStack = makeNode('hud-stack');
  const activeSpeakerPill = makeNode('active-speaker-pill');
  const wayfindingPill = makeNode('wayfinding-pill');
  hudStack.append(activeSpeakerPill, wayfindingPill);
  hud.append(audioSettings, hudRoomSwitcher, hudStack);
  app.append(hud);

  // 1. Photo shell
  const photoA = mountPhotoShell(app, doc);
  const photoB = mountPhotoShell(app, doc);
  assert.equal(photoA.photoRoot, photoB.photoRoot, 'mountPhotoShell must be idempotent');
  assert.equal(photoA.photoRoot.id, 'photo-bar');
  assert.equal(photoA.photoCountdown.id, 'photo-countdown');
  assert.equal(photoA.photoFlash.id, 'photo-flash');
  assert.equal(
    app.children.filter((c) => c.id === 'photo-bar').length,
    1,
    'mountPhotoShell must append #photo-bar only once',
  );

  // 2. Settings popover
  const settingsA = mountSettingsPopover(audioSettings, doc);
  const settingsB = mountSettingsPopover(audioSettings, doc);
  assert.equal(settingsA, settingsB, 'mountSettingsPopover must be idempotent');
  assert.equal(audioSettings.children.length, 1);

  // 2b. Room switcher popover
  const roomPopoverA = mountRoomSwitcherPopover(hudRoomSwitcher, doc);
  const roomPopoverB = mountRoomSwitcherPopover(hudRoomSwitcher, doc);
  assert.equal(roomPopoverA, roomPopoverB, 'mountRoomSwitcherPopover must be idempotent');
  assert.equal(hudRoomSwitcher.children.length, 1);

  // 3. Onboarding checklist mounts inside #hud-stack, not as a top-level #hud grid child
  const onboardingA = mountOnboardingChecklist(hudStack, doc);
  const onboardingB = mountOnboardingChecklist(hudStack, doc);
  assert.equal(onboardingA, onboardingB, 'mountOnboardingChecklist must be idempotent');
  assert.equal(onboardingA.id, 'onboarding-checklist');
  assert.equal(
    onboardingA.parentNode,
    hudStack,
    'onboarding checklist must mount inside #hud-stack',
  );

  // 4. Touch controls
  const touchA = mountTouchControls(hud, doc);
  const touchB = mountTouchControls(hud, doc);
  assert.equal(touchA, touchB, 'mountTouchControls must be idempotent');
  assert.equal(touchA.id, 'touch-controls');

  // 5. Navigation pad
  const navA = mountNavPad(hud, doc);
  const navB = mountNavPad(hud, doc);
  assert.equal(navA, navB, 'mountNavPad must be idempotent');
  assert.equal(navA.id, 'nav-pad');

  // 6. Meeting slide reader inserts before #wayfinding-pill inside #hud-stack
  const meetingA = mountMeetingSlideReader(hudStack, doc);
  const meetingB = mountMeetingSlideReader(hudStack, doc);
  assert.equal(meetingA, meetingB, 'mountMeetingSlideReader must be idempotent');
  assert.deepEqual(
    hudStack.children.map((c) => c.id),
    ['active-speaker-pill', 'meeting-slide-reader', 'wayfinding-pill', 'onboarding-checklist'],
    '#meeting-slide-reader must insert directly before #wayfinding-pill inside #hud-stack',
  );
  assert.equal(
    hud.children.includes(onboardingA),
    false,
    'onboarding checklist must not be appended to the #hud grid as a top-level child',
  );
});

test('newly extracted lazy HUD panels mount idempotently and preserve #hud-stack anchor ordering', () => {
  const { doc, makeNode } = createMockContainerDoc();
  const hud = makeNode('hud');
  const hudStack = makeNode('hud-stack');
  const activeSpeakerPill = makeNode('active-speaker-pill');
  const micStatus = makeNode('mic-status');
  const chatForm = makeNode('chat-form');
  const chatInput = makeNode('chat-input');
  const chatEmojiToggle = makeNode('chat-emoji-toggle');
  const chatSubmit = makeNode('chat-submit');
  chatForm.append(chatInput, chatEmojiToggle, chatSubmit);
  chatForm.querySelector = (sel) => (sel === 'button[type="submit"]' ? chatSubmit : null);
  const chatLog = makeNode('chat-log');
  const chatCard = makeNode('chat');
  chatCard.append(chatLog, chatForm);
  hudStack.append(activeSpeakerPill, micStatus);
  hud.append(hudStack, chatCard);

  // Mount onboarding + meeting slide reader BEFORE wayfinding mounts, then solo welcome, wayfinding, mic recovery, connection banner
  const onboarding = mountOnboardingChecklist(hudStack, doc);
  const meeting = mountMeetingSlideReader(hudStack, doc);
  const soloA = mountSoloWelcomeBanner(hudStack, doc);
  const soloB = mountSoloWelcomeBanner(hudStack, doc);
  assert.equal(soloA, soloB, 'mountSoloWelcomeBanner must be idempotent');

  const wayfindingA = mountWayfindingHud(hudStack, hud, doc);
  const wayfindingB = mountWayfindingHud(hudStack, hud, doc);
  assert.equal(wayfindingA.wayfindingPill, wayfindingB.wayfindingPill);
  assert.equal(wayfindingA.waypointEdgeArrow, wayfindingB.waypointEdgeArrow);

  const micRecoveryA = mountMicRecovery(hudStack, doc);
  const micRecoveryB = mountMicRecovery(hudStack, doc);
  assert.equal(micRecoveryA, micRecoveryB, 'mountMicRecovery must be idempotent');

  const connBannerA = mountConnectionBanner(hudStack, doc);
  const connBannerB = mountConnectionBanner(hudStack, doc);
  assert.equal(connBannerA, connBannerB, 'mountConnectionBanner must be idempotent');

  assert.deepEqual(
    hudStack.children.map((c) => c.id),
    [
      'active-speaker-pill',
      'meeting-slide-reader',
      'wayfinding-pill',
      'solo-welcome-banner',
      'onboarding-checklist',
      'mic-status',
      'mic-recovery',
      'connection-banner',
    ],
    'lazy #hud-stack children must preserve canonical stack ordering regardless of mount order',
  );
  assert.equal(onboarding.parentNode, hudStack);
  assert.equal(meeting.parentNode, hudStack);

  const captionsA = mountLiveCaptionsTray(hud, doc);
  const captionsB = mountLiveCaptionsTray(hud, doc);
  assert.equal(captionsA.tray, captionsB.tray, 'mountLiveCaptionsTray must be idempotent');
  assert.equal(captionsA.liveRegion, captionsB.liveRegion);

  const emojiA = mountChatEmojiPopover(chatForm, doc);
  const emojiB = mountChatEmojiPopover(chatForm, doc);
  assert.equal(emojiA, emojiB, 'mountChatEmojiPopover must be idempotent');
  assert.deepEqual(
    chatForm.children.map((c) => c.id),
    ['chat-input', 'chat-emoji-toggle', 'chat-emoji-popover', 'chat-submit'],
    '#chat-emoji-popover must insert directly before submit button in #chat-form',
  );

  const mentionA = mountChatMentionPopover(chatForm, doc);
  const mentionB = mountChatMentionPopover(chatForm, doc);
  assert.equal(mentionA, mentionB, 'mountChatMentionPopover must be idempotent');
  assert.equal(mentionA.parentNode, chatForm);
});

test('src/hud-session.js defers optional subtree imports via createDeferredLoader and skips static imports of deferred helpers', () => {
  const hudSessionSrc = readFileSync(new URL('src/hud-session.js', root), 'utf8');
  const chatComposerSrc = readFileSync(new URL('src/chat-composer-popovers.js', root), 'utf8');

  // No eager static imports of deferred subtree helper modules
  assert.doesNotMatch(hudSessionSrc, /from '\.\/onboarding-checklist\.js'/);
  assert.doesNotMatch(hudSessionSrc, /from '\.\/photo-zoom\.js'/);
  assert.doesNotMatch(hudSessionSrc, /from '\.\/diagnostics\.js'/);
  assert.doesNotMatch(hudSessionSrc, /from '\.\/graphics\.js'/);
  assert.doesNotMatch(hudSessionSrc, /from '\.\/visitor-card\.js'/);
  assert.doesNotMatch(hudSessionSrc, /from '\.\/offline-chat-outbox\.js'/);
  assert.doesNotMatch(hudSessionSrc, /from '\.\/background-alerts\.js'/);
  assert.doesNotMatch(hudSessionSrc, /from '\.\/roster-perf\.js'/);

  // All deferred subtree and panel loaders route through createDeferredLoader
  for (const loaderName of [
    'ensurePhotoShell',
    'ensureSettingsPopover',
    'ensureOnboardingChecklist',
    'ensureTouchControls',
    'ensureNavPad',
    'ensureMeetingSlideReader',
    'ensureHudRoomSwitcher',
    'ensureVisitorCard',
    'ensureOfflineChatOutbox',
    'ensureBackgroundAlerts',
    'ensureWayfinding',
    'ensureLiveCaptions',
    'ensureSoloWelcomeBanner',
    'ensureMicRecovery',
    'ensureConnectionBanner',
  ]) {
    assert.match(
      hudSessionSrc,
      new RegExp(`const ${loaderName} = createDeferredLoader\\(`),
      `Expected ${loaderName} to use createDeferredLoader`,
    );
  }
  // The chat composer popover loaders live in the lazy chat-composer-popovers chunk (#742 split).
  for (const loaderName of ['ensureChatEmojiPopover', 'ensureChatMentionPopover']) {
    assert.match(
      chatComposerSrc,
      new RegExp(`const ${loaderName} = createDeferredLoader\\(`),
      `Expected ${loaderName} to use createDeferredLoader in chat-composer-popovers.js`,
    );
  }
});

test('production build splits all 6 deferred HUD subtree chunks and shrinks hud-shell brotli size', () => {
  const distAssetsDir = path.join(rootDir, 'dist', 'assets');
  if (!existsSync(distAssetsDir)) {
    if (process.env.CI) {
      assert.fail('expected dist/assets to exist in CI (run `npm run build` before `npm test`)');
    }
    return;
  }

  const assetFiles = readdirSync(distAssetsDir);
  for (const prefix of [
    'hud-photo-shell',
    'hud-settings-popover',
    'hud-onboarding',
    'hud-touch-controls',
    'hud-nav-pad',
    'hud-meeting-reader',
    'hud-room-switcher',
    'visitor-card',
    'offline-chat-outbox',
    'background-alerts',
  ]) {
    const chunk = assetFiles.find((name) => new RegExp(`^${prefix}-.*\\.js$`).test(name));
    assert.ok(chunk, `expected async chunk ${prefix}-*.js in dist/assets`);
  }

  const hudShellJsName = assetFiles.find((name) => /^hud-shell-.*\.js$/.test(name));
  assert.ok(hudShellJsName, 'expected dist/assets/hud-shell-*.js');
  const hudShellBuf = readFileSync(path.join(distAssetsDir, hudShellJsName));
  const brotliBytes = brotliCompressSync(hudShellBuf).length;
  assert.ok(
    brotliBytes < 10_000,
    `Expected ${hudShellJsName} brotli size (${brotliBytes} B) to stay under 10,000 B`,
  );

  // All co-located lazy HUD CSS chunks and their pre-compressed .br assets must be emitted separately.
  for (const prefix of [
    'hud-meeting-reader',
    'hud-onboarding',
    'hud-nav-controls',
    'hud-settings-popover',
    'hud-room-switcher',
    'visitor-card',
    'offline-chat-outbox',
    'wayfinding',
    'live-captions-hud',
    'chat-emoji-popover',
    'hud-solo-welcome',
    'hud-mic-recovery',
    'hud-connection-banner',
    'chat-mention-popover',
  ]) {
    const cssChunk = assetFiles.find((name) => new RegExp(`^${prefix}-.*\\.css$`).test(name));
    assert.ok(cssChunk, `expected async CSS chunk ${prefix}-*.css in dist/assets`);
    assert.ok(
      assetFiles.includes(`${cssChunk}.br`),
      `expected pre-compressed ${cssChunk}.br in dist/assets`,
    );
  }

  const hudShellCssName = assetFiles.find((name) => /^hud-shell-.*\.css$/.test(name));
  assert.ok(hudShellCssName, 'expected dist/assets/hud-shell-*.css');
  const hudShellCssBuf = readFileSync(path.join(distAssetsDir, hudShellCssName));
  const hudShellCssRawBytes = hudShellCssBuf.length;
  const hudShellCssBrBytes = brotliCompressSync(hudShellCssBuf).length;
  assert.ok(
    hudShellCssRawBytes < 60_000,
    `Expected ${hudShellCssName} raw size (${hudShellCssRawBytes} B) to stay under 60,000 B`,
  );
  assert.ok(
    hudShellCssBrBytes < 10_000,
    `Expected ${hudShellCssName} brotli size (${hudShellCssBrBytes} B) to stay under 10,000 B`,
  );
});

test('src/hud-session.js co-locates dynamic CSS imports in Promise.all with lazy HUD loaders', () => {
  const hudSessionSrc = readFileSync(new URL('src/hud-session.js', root), 'utf8');
  const chatComposerSrc = readFileSync(new URL('src/chat-composer-popovers.js', root), 'utf8');
  const loaderCssPairs = [
    ['ensureMeetingSlideReader', './hud-meeting-reader.css', './hud-meeting-reader.js'],
    ['ensureHudRoomSwitcher', './hud-room-switcher.css', './hud-room-switcher.js'],
    ['ensureOnboardingChecklist', './hud-onboarding.css', './hud-onboarding.js'],
    ['ensureSettingsPopover', './hud-settings-popover.css', './hud-settings-popover.js'],
    ['ensureNavPad', './hud-nav-controls.css', './hud-nav-pad.js'],
    ['ensureTouchControls', './hud-nav-controls.css', './hud-touch-controls.js'],
    ['ensureVisitorCard', './visitor-card.css', './visitor-card.js'],
    ['ensureOfflineChatOutbox', './offline-chat-outbox.css', './offline-chat-outbox.js'],
    ['ensureWayfinding', './wayfinding.css', './wayfinding.js'],
    ['ensureLiveCaptions', './live-captions-hud.css', './live-captions-hud.js'],
    ['ensureSoloWelcomeBanner', './hud-solo-welcome.css', './hud-solo-welcome.js'],
    ['ensureMicRecovery', './hud-mic-recovery.css', './hud-mic-recovery.js'],
    ['ensureConnectionBanner', './hud-connection-banner.css', './hud-connection-banner.js'],
    ['ensureToastController', './hud-toasts.css', './hud-toasts.js'],
    ['ensureActiveSpeakerHud', './active-speaker-hud.css', './active-speaker-hud.js'],
  ];
  for (const [loaderName, cssPath, jsPath] of loaderCssPairs) {
    const escapedCss = cssPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const escapedJs = jsPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    assert.match(
      hudSessionSrc,
      new RegExp(
        `const ${loaderName} = createDeferredLoader\\([\\s\\S]*?Promise\\.all\\(\\[\\s*import\\('${escapedCss}'\\),\\s*import\\('${escapedJs}'\\)(?:,\\s*loadFeatureLocale\\('[^']+'\\))*,?\\s*\\]\\)`,
      ),
      `Expected ${loaderName} to load ${cssPath} and ${jsPath} in parallel via Promise.all`,
    );
  }
  const chatPopoverCssPairs = [
    ['ensureChatEmojiPopover', './chat-emoji-popover.css', './chat-emoji-popover.js'],
    ['ensureChatMentionPopover', './chat-mention-popover.css', './chat-mention-popover.js'],
  ];
  for (const [loaderName, cssPath, jsPath] of chatPopoverCssPairs) {
    const escapedCss = cssPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const escapedJs = jsPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    assert.match(
      chatComposerSrc,
      new RegExp(
        `const ${loaderName} = createDeferredLoader\\([\\s\\S]*?Promise\\.all\\(\\[\\s*import\\('${escapedCss}'\\),\\s*import\\('${escapedJs}'\\),?\\s*\\]\\)`,
      ),
      `Expected ${loaderName} to load ${cssPath} and ${jsPath} in parallel via Promise.all`,
    );
  }
});

test('lazy overlay triggers omit dangling static aria-controls and declare aria-expanded="false"', () => {
  const triggerChecks = [
    ['map-toggle', HUD_SHELL_HTML],
    ['onboarding-help-btn', ONBOARDING_CHECKLIST_HTML],
    ['nav-pad-toggle', SETTINGS_POPOVER_HTML],
    ['controls-help-toggle', SETTINGS_POPOVER_HTML],
  ];

  for (const [id, markup] of triggerChecks) {
    const match = markup.match(new RegExp(`<button\\b[^>]*id="${id}"[^>]*>`));
    assert.ok(match, `Expected #${id} button in static markup`);
    assert.match(
      match[0],
      /\baria-expanded="false"/,
      `Expected #${id} to set aria-expanded="false"`,
    );
    assert.doesNotMatch(
      match[0],
      /\baria-controls=/,
      `Expected #${id} to omit static aria-controls before its lazy overlay mounts`,
    );
  }
});

test('src/hud-session.js wires syncLazyOverlayTriggers across mount, late-mount, and error lifecycles', () => {
  const hudSessionSrc = readFileSync(new URL('src/hud-session.js', root), 'utf8');

  assert.match(hudSessionSrc, /\bsyncLazyOverlayTriggers\b/);
  assert.match(
    hudSessionSrc,
    /syncLazyOverlayTriggers\(\[mapToggle\],\s*\{\s*controlsId:\s*'district-map-modal'/,
  );
  assert.match(
    hudSessionSrc,
    /syncLazyOverlayTriggers\(\[navPadToggle\],\s*\{\s*controlsId:\s*'nav-pad'/,
  );
  assert.match(
    hudSessionSrc,
    /function registerLazyModalOverlay\([\s\S]*?syncLazyOverlayTriggers\(getSyncTriggers\(\),\s*\{\s*controlsId,/,
  );
  assert.match(
    hudSessionSrc,
    /const controlsHelpModal = registerLazyModalOverlay\(\{\s*id:\s*'controls-help',\s*controlsId:\s*'controls-help-modal',[\s\S]*?getSyncTriggers:\s*\(\)\s*=>\s*\[controlsHelpToggle,\s*onboardingHelpBtn\]/,
  );
  assert.match(
    hudSessionSrc,
    /const inviteShareModal = registerLazyModalOverlay\(\{\s*id:\s*'invite-share',\s*controlsId:\s*'invite-share-modal',[\s\S]*?getSyncTriggers:\s*\(\)\s*=>\s*\[hudInviteButton,\s*rosterSoloInvite,\s*soloWelcomeInvite\]/,
  );
  // Late-mounted onboarding and settings triggers inherit mounted overlay state
  assert.match(
    hudSessionSrc,
    /overlayManager\.attachTrigger\('controls-help',\s*onboardingHelpBtn\);\s*controlsHelpModal\.syncTriggers\(\);/,
  );
  assert.match(
    hudSessionSrc,
    /overlayManager\.attachTrigger\('controls-help',\s*controlsHelpToggle,\s*\{\s*expanded:\s*true\s*\}\);\s*controlsHelpModal\.syncTriggers\(\);/,
  );
  assert.match(
    hudSessionSrc,
    /overlayManager\.attachTrigger\('nav-pad',\s*navPadToggle,\s*\{\s*primary:\s*true,\s*expanded:\s*true,\s*\}\);\s*syncNavPadTriggers\(\);/,
  );
});
