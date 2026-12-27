import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync } from 'node:zlib';
import { MEETING_SLIDE_READER_HTML, mountMeetingSlideReader } from '../src/hud-meeting-reader.js';
import { mountNavPad, NAV_PAD_HTML } from '../src/hud-nav-pad.js';
import { mountOnboardingChecklist, ONBOARDING_CHECKLIST_HTML } from '../src/hud-onboarding.js';
import { mountPhotoShell, PHOTO_SHELL_HTML } from '../src/hud-photo-shell.js';
import { mountSettingsPopover, SETTINGS_POPOVER_HTML } from '../src/hud-settings-popover.js';
import { HUD_SHELL_HTML } from '../src/hud-shell.js';
import { mountTouchControls, TOUCH_CONTROLS_HTML } from '../src/hud-touch-controls.js';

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
  // (currently ~401 after chat search, room topic, and #chat-scope-status sr-only spans).
  const eagerTagCount = (HUD_SHELL_HTML.match(/<[a-zA-Z][\w-]*/g) ?? []).length;
  assert.ok(
    eagerTagCount <= 405,
    `Expected eager HUD_SHELL_HTML to have <= 405 elements, got ${eagerTagCount}`,
  );
});

test('all 6 deferred mount helpers are idempotent and preserve anchor ordering', () => {
  const { doc, makeNode } = createMockContainerDoc();
  const app = makeNode('app');
  const hud = makeNode('hud');
  const audioSettings = makeNode('audio-settings');
  const hudStack = makeNode('hud-stack');
  const activeSpeakerPill = makeNode('active-speaker-pill');
  const wayfindingPill = makeNode('wayfinding-pill');
  hudStack.append(activeSpeakerPill, wayfindingPill);
  hud.append(audioSettings, hudStack);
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

test('src/hud-session.js defers optional subtree imports via createDeferredLoader and skips static imports of deferred helpers', () => {
  const hudSessionSrc = readFileSync(new URL('src/hud-session.js', root), 'utf8');

  // No eager static imports of deferred subtree helper modules
  assert.doesNotMatch(hudSessionSrc, /from '\.\/onboarding-checklist\.js'/);
  assert.doesNotMatch(hudSessionSrc, /from '\.\/photo-zoom\.js'/);
  assert.doesNotMatch(hudSessionSrc, /from '\.\/diagnostics\.js'/);
  assert.doesNotMatch(hudSessionSrc, /from '\.\/graphics\.js'/);

  // All 6 subtree loaders route through createDeferredLoader
  for (const loaderName of [
    'ensurePhotoShell',
    'ensureSettingsPopover',
    'ensureOnboardingChecklist',
    'ensureTouchControls',
    'ensureNavPad',
    'ensureMeetingSlideReader',
  ]) {
    assert.match(
      hudSessionSrc,
      new RegExp(`const ${loaderName} = createDeferredLoader\\(`),
      `Expected ${loaderName} to use createDeferredLoader`,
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
    /syncLazyOverlayTriggers\(\[controlsHelpToggle,\s*onboardingHelpBtn\],\s*\{\s*controlsId:\s*'controls-help-modal'/,
  );
  // Late-mounted onboarding and settings triggers inherit mounted overlay state
  assert.match(
    hudSessionSrc,
    /overlayManager\.attachTrigger\('controls-help',\s*onboardingHelpBtn\);\s*syncControlsHelpTriggers\(\);/,
  );
  assert.match(
    hudSessionSrc,
    /overlayManager\.attachTrigger\('controls-help',\s*controlsHelpToggle,\s*\{\s*expanded:\s*true\s*\}\);\s*syncControlsHelpTriggers\(\);/,
  );
  assert.match(
    hudSessionSrc,
    /overlayManager\.attachTrigger\('nav-pad',\s*navPadToggle,\s*\{\s*primary:\s*true,\s*expanded:\s*true,\s*\}\);\s*syncNavPadTriggers\(\);/,
  );
});
