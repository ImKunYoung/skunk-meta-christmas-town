import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { PerspectiveCamera, Scene } from 'three';
import { createNavigation } from '../shared/navigation-core.js';
import { createSoaringAlebrijes } from '../src/alebrijes.js';
import {
  clampPhotoFov,
  PHOTO_FOV_DEFAULT,
  PHOTO_FOV_MAX,
  PHOTO_FOV_MIN,
} from '../src/camera-settings.js';
import { createCharacter } from '../src/character.js';
import { createHudOverlayManager } from '../src/hud-controls.js';
import {
  copyOrDownloadPhotoBlob,
  createPhotoCountdown,
  formatPhotoFilename,
} from '../src/photo.js';
import {
  clampPhotoZoom,
  formatPhotoZoom,
  fovToPhotoZoom,
  PHOTO_ZOOM_DEFAULT,
  PHOTO_ZOOM_MAX,
  PHOTO_ZOOM_MIN,
  PHOTO_ZOOM_STEP,
  photoZoomToFov,
} from '../src/photo-zoom.js';
import { withMockDom } from './helpers/mock-dom.js';
import { worldCounts } from './helpers/world-manifest.js';

test('clipCameraSegment returns 1 in open space and clamps before box, OBB, and circle obstacles', () => {
  const nav = createNavigation({
    walks: [['Plaza', -20, 20, -20, 20, 0]],
    quads: [],
    boxes: [
      // Wall at north = -2.0..-1.7, spanning x = -4..4, y = 0..4
      [-4, 4, -2.0, -1.7, 0, 4],
    ],
    obbs: [
      // Angled wall centered at (6, 0), half extents (0.2, 2.0), unrotated, y = 0..4
      [6, 0, 0.2, 2.0, 1, 0, 0, 4],
    ],
    circles: [
      // Pillar at (0, 6), radius 0.5, y = 0..4
      [0, 6, 0.5, 0, 4],
    ],
  });

  // Unobstructed segment heading east
  assert.equal(nav.clipCameraSegment(0, 0, 1.5, 3.5, 0, 1.9, 0.24), 1);

  // Segment heading south through the box wall at north = -1.7..-2.0
  const boxT = nav.clipCameraSegment(0, 0, 1.5, 0, -3.5, 1.9, 0.24);
  assert.ok(boxT > 0 && boxT < 0.5, `expected box clamp < 0.5, got ${boxT}`);
  const hitNorth = -3.5 * boxT;
  assert.ok(hitNorth > -1.7, `camera must stop in front of wall (-1.7), got ${hitNorth}`);

  // Segment heading east into the OBB wall at x = 5.8..6.2
  const obbT = nav.clipCameraSegment(4.0, 0, 1.5, 7.5, 0, 1.9, 0.24);
  assert.ok(obbT > 0 && obbT < 0.55, `expected OBB clamp < 0.55, got ${obbT}`);
  const hitX = 4.0 + 3.5 * obbT;
  assert.ok(hitX < 5.8, `camera must stop in front of OBB (5.8), got ${hitX}`);

  // Segment heading north into the circular pillar at (0, 6) r=0.5
  const circleT = nav.clipCameraSegment(0, 4.0, 1.5, 0, 7.5, 1.9, 0.24);
  assert.ok(circleT > 0 && circleT < 0.5, `expected circle clamp < 0.5, got ${circleT}`);
  const hitCircleNorth = 4.0 + 3.5 * circleT;
  assert.ok(hitCircleNorth < 5.5, `camera must stop before pillar (5.5), got ${hitCircleNorth}`);
});

test('createCharacter setVisible hides local mesh and nameplate in first-person and shows mesh + emote bubble in third-person', () => {
  withMockDom(({ namesContainer, appended }) => {
    const scene = new Scene();
    const character = createCharacter(scene, namesContainer, {
      id: 'local-1',
      name: 'Marisol',
      color: '#ff9238',
      x: 0,
      north: 10,
      floor: 0,
      angle: 0,
    });
    const root = scene.children[0];
    const label = appended[0];

    const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 500);
    camera.position.set(0, 2.0, -6.5);
    camera.lookAt(0, 1.5, -10);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();

    // First-person mode: hide mesh, nameplate, and emote bubble
    character.setVisible(false, { showNameplate: false });
    character.triggerEmote('wave');
    const bubble = appended[1];
    assert.ok(bubble, 'expected emote bubble element to be created');

    character.animate(camera, 1280, 720, 0.05);
    assert.equal(root.visible, false);
    assert.equal(label.hidden, true);
    assert.equal(bubble.hidden, true);

    // Third-person mode: show mesh and emote bubble while keeping own nameplate hidden
    character.setVisible(true, { showNameplate: false });
    character.animate(camera, 1280, 720, 0.05);
    assert.equal(root.visible, true);
    assert.equal(label.hidden, true);
    assert.equal(bubble.hidden, false);
    assert.equal(bubble.dataset.kind, 'emote');
    assert.ok(bubble.style.transform.startsWith('translate3d('));

    character.dispose();
  });
});

test('formatPhotoFilename builds zero-padded timestamped PNG filenames', () => {
  const sample = new Date(2026, 11, 22, 9, 5, 3);
  assert.equal(formatPhotoFilename(sample), 'coco-land-of-the-dead-20261222-090503.png');
});

test('world.js captures frames synchronously without enabling preserveDrawingBuffer', async () => {
  const worldSrc = await readFile(new URL('../src/world.js', import.meta.url), 'utf8');
  assert.ok(
    !worldSrc.includes('preserveDrawingBuffer'),
    'WebGLRenderer must not enable preserveDrawingBuffer',
  );
  assert.ok(worldSrc.includes('captureFrame()'), 'world API must expose captureFrame()');
  assert.ok(
    worldSrc.includes('post.render(0)'),
    'captureFrame must render synchronously via post.render(0)',
  );
  assert.ok(worldSrc.includes('canvas.toBlob'), 'captureFrame must use canvas.toBlob');
});

test('photo mode hides .emote-bar, scopes touch controls to :not(.photo-mode-move), exposes #photo-bar pose/move controls, and wires isPhotoMode gating in hud-session.js', async () => {
  const [css, hudSrc, indexHtml, hudShellJs] = await Promise.all([
    readFile(new URL('../src/photo-mode.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/hud-session.js', import.meta.url), 'utf8'),
    readFile(new URL('../index.html', import.meta.url), 'utf8'),
    readFile(new URL('../src/hud-photo-shell.js', import.meta.url), 'utf8'),
  ]);
  const html = `${indexHtml}\n${hudShellJs}`;

  const photoHideBlock = css.match(
    /\/\* Photo Mode \*\/[\s\S]*?display:\s*none\s*!important;\s*\}/,
  );
  assert.ok(
    photoHideBlock,
    'Expected Photo Mode display: none !important rule block in photo-mode.css',
  );
  assert.match(
    photoHideBlock[0],
    /body\.photo-mode\s+\.emote-bar\b/,
    'body.photo-mode must hide .emote-bar with display: none !important',
  );
  assert.match(
    photoHideBlock[0],
    /body\.photo-mode:not\(\.photo-mode-move\)\s+\.touch-controls\b/,
    'body.photo-mode must scope .touch-controls hiding to :not(.photo-mode-move)',
  );
  assert.match(
    photoHideBlock[0],
    /body\.photo-mode:not\(\.photo-mode-move\)\s+\.nav-pad\b/,
    'body.photo-mode must scope .nav-pad hiding to :not(.photo-mode-move)',
  );

  const photoBarBlock = html.match(
    /<div id="photo-bar"[\s\S]*?<\/div>\s*<div id="photo-countdown"/,
  );
  assert.ok(photoBarBlock, 'Expected #photo-bar markup in index.html');
  for (const emote of ['wave', 'clap', 'cheer', 'heart']) {
    assert.ok(
      photoBarBlock[0].includes(`data-emote="${emote}"`),
      `#photo-bar must include compact ${emote} pose button`,
    );
  }
  assert.ok(
    photoBarBlock[0].includes('id="photo-raise-hand"') &&
      photoBarBlock[0].includes('data-action="raise-hand"'),
    '#photo-bar must include #photo-raise-hand button',
  );
  assert.ok(
    photoBarBlock[0].includes('id="photo-move-toggle"'),
    '#photo-bar must include #photo-move-toggle button',
  );

  assert.match(
    hudSrc,
    /createShortcutDispatcher\(\{[\s\S]*?isPhotoMode:\s*\(\)\s*=>\s*photoMode\b/,
    'createShortcutDispatcher in hud-session.js must receive isPhotoMode getter',
  );
  assert.match(
    hudShellJs,
    /classList\.toggle\(\s*'photo-mode-move'\s*,\s*getPhotoMode\(\)\s*&&\s*photoMoveEnabled\s*\)/,
    'hud-photo-shell.js must toggle photo-mode-move based on getPhotoMode() && photoMoveEnabled',
  );

  const escapeBlock = hudSrc.match(
    /if\s*\(\s*event\.key\s*===\s*'Escape'\s*&&\s*photoMode\s*\)\s*\{[\s\S]*?setPhotoMode\(false[\s\S]*?return\s+true;\s*\}/,
  );
  assert.ok(escapeBlock, 'Expected Escape photoMode handler in hud-session.js');
  const overlayIdx = escapeBlock[0].indexOf('overlayManager.handleEscape()');
  const exitIdx = escapeBlock[0].indexOf('setPhotoMode(false');
  assert.ok(overlayIdx !== -1, 'Escape photoMode handler must call overlayManager.handleEscape()');
  assert.ok(exitIdx !== -1, 'Escape photoMode handler must call setPhotoMode(false)');
  assert.ok(
    overlayIdx < exitIdx,
    'overlayManager.handleEscape() must run before setPhotoMode(false)',
  );
});

test('clampPhotoFov clamps values to [30, 85] and world/main reset FOV on Photo Mode exit', async () => {
  assert.equal(PHOTO_FOV_MIN, 30);
  assert.equal(PHOTO_FOV_MAX, 85);
  assert.equal(PHOTO_FOV_DEFAULT, 65);
  assert.equal(clampPhotoFov(10), 30);
  assert.equal(clampPhotoFov(30), 30);
  assert.equal(clampPhotoFov(65), 65);
  assert.equal(clampPhotoFov(85), 85);
  assert.equal(clampPhotoFov(120), 85);
  assert.equal(clampPhotoFov(47.6), 48);
  assert.equal(clampPhotoFov(Number.NaN), 65);
  assert.equal(clampPhotoFov('invalid'), 65);

  const [worldSrc, hudSrc] = await Promise.all([
    readFile(new URL('../src/world.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/hud-session.js', import.meta.url), 'utf8'),
  ]);

  assert.ok(worldSrc.includes('setPhotoFov(fov)'), 'world API must expose setPhotoFov(fov)');
  assert.ok(worldSrc.includes('resetPhotoFov()'), 'world API must expose resetPhotoFov()');
  assert.match(
    worldSrc,
    /const\s+fov\s*=\s*player\s*\?\s*\(photoFov\s*\?\?\s*FIRST_PERSON_FOV\)\s*:\s*VISTA_FOV/,
    'world.frame() must apply photoFov override when active',
  );
  assert.match(
    hudSrc,
    /onStateChange:\s*\(active\)\s*=>\s*\{[\s\S]*?if\s*\(!photoMode\)\s*\{[\s\S]*?world\?\.resetPhotoFov\?\.\(\)/,
    'photoModeController onStateChange must call world.resetPhotoFov() when Photo Mode closes',
  );
});

test('photoZoomToFov and fovToPhotoZoom map magnification inversely to FOV with clamping and round-trip stability', async () => {
  assert.equal(PHOTO_ZOOM_MIN, 0.8);
  assert.equal(PHOTO_ZOOM_MAX, 2.2);
  assert.equal(PHOTO_ZOOM_DEFAULT, 1.0);
  assert.equal(PHOTO_ZOOM_STEP, 0.05);

  // Clamping and invalid inputs
  assert.equal(clampPhotoZoom(0.2), PHOTO_ZOOM_MIN);
  assert.equal(clampPhotoZoom(0.8), 0.8);
  assert.equal(clampPhotoZoom(1.0), 1.0);
  assert.equal(clampPhotoZoom(2.2), 2.2);
  assert.equal(clampPhotoZoom(5.0), PHOTO_ZOOM_MAX);
  assert.equal(clampPhotoZoom(Number.NaN), PHOTO_ZOOM_DEFAULT);
  assert.equal(clampPhotoZoom('invalid'), PHOTO_ZOOM_DEFAULT);
  assert.equal(clampPhotoZoom(null), PHOTO_ZOOM_DEFAULT);
  assert.equal(clampPhotoZoom(''), PHOTO_ZOOM_DEFAULT);

  // Endpoints and default anchor
  assert.equal(photoZoomToFov(0.8), 85);
  assert.equal(photoZoomToFov(1.0), 65);
  assert.equal(photoZoomToFov(2.2), 30);
  assert.equal(photoZoomToFov(0.1), 85);
  assert.equal(photoZoomToFov(9.9), 30);
  assert.equal(photoZoomToFov(Number.NaN), 65);

  assert.equal(fovToPhotoZoom(85), 0.8);
  assert.equal(fovToPhotoZoom(65), 1.0);
  assert.equal(fovToPhotoZoom(30), 2.2);
  assert.equal(fovToPhotoZoom(120), 0.8);
  assert.equal(fovToPhotoZoom(10), 2.2);
  assert.equal(fovToPhotoZoom(Number.NaN), 1.0);

  // Round-trip default stability
  assert.equal(fovToPhotoZoom(photoZoomToFov(PHOTO_ZOOM_DEFAULT)), PHOTO_ZOOM_DEFAULT);
  assert.equal(photoZoomToFov(fovToPhotoZoom(PHOTO_FOV_DEFAULT)), PHOTO_FOV_DEFAULT);

  // Every 0.05x slider step strictly decreases FOV (zooms in) and round-trips cleanly
  let prevFov = Infinity;
  for (let steps = 16; steps <= 44; steps += 1) {
    const zoom = Math.round(steps * 5) / 100;
    const fov = photoZoomToFov(zoom);
    assert.ok(fov < prevFov, `Increasing zoom to ${zoom}x must narrow FOV (${fov}° < ${prevFov}°)`);
    assert.equal(
      fovToPhotoZoom(fov),
      zoom,
      `Step ${zoom}x -> ${fov}° must round-trip back to ${zoom}x`,
    );
    prevFov = fov;
  }

  // Formatting
  assert.equal(formatPhotoZoom(0.8), '0.8x');
  assert.equal(formatPhotoZoom(0.85), '0.85x');
  assert.equal(formatPhotoZoom(1.0), '1.0x');
  assert.equal(formatPhotoZoom(1.05), '1.05x');
  assert.equal(formatPhotoZoom(1.85), '1.85x');
  assert.equal(formatPhotoZoom(2.2), '2.2x');
  assert.equal(formatPhotoZoom(Number.NaN), '1.0x');

  // Verify markup, session wiring, and mobile ergonomics CSS
  const [hudShellSrc, photoCss] = await Promise.all([
    readFile(new URL('../src/hud-photo-shell.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/photo-mode.css', import.meta.url), 'utf8'),
  ]);
  assert.match(
    hudShellSrc,
    /id="photo-zoom"[^>]*min="0\.8"[^>]*max="2\.2"[^>]*step="0\.05"[^>]*value="1\.0"[^>]*aria-valuetext="1\.0x"/,
    '#photo-zoom must use magnification bounds 0.8..2.2 step 0.05 default 1.0',
  );
  assert.match(
    hudShellSrc,
    /id="photo-zoom-value"[^>]*>1\.0x</,
    '#photo-zoom-value must default to 1.0x',
  );
  assert.match(
    hudShellSrc,
    /id="photo-view-label"[^>]*data-i18n="photo\.thirdPerson">3rd person</,
    '#photo-view-label must use concise photo.thirdPerson label',
  );
  assert.match(
    hudShellSrc,
    /photoZoom\?\.addEventListener\('input'[\s\S]*?photoZoomToFov\(Number\(photoZoom\.value\)\)[\s\S]*?world\.setPhotoFov/,
    'photoZoom input handler must convert magnification to FOV degrees before calling world.setPhotoFov',
  );
  assert.match(
    photoCss,
    /\.photo-zoom-slider\s*\{[^}]*height:\s*(?:44px|var\(--touch-min\))/,
    '.photo-zoom-slider must have a 44px vertical touch target',
  );
  assert.match(
    photoCss,
    /\.photo-zoom-slider::-webkit-slider-runnable-track\s*\{[^}]*height:\s*6px/,
    '.photo-zoom-slider track must be 6px tall',
  );
  assert.match(
    photoCss,
    /\.photo-zoom-slider::-webkit-slider-thumb\s*\{[^}]*width:\s*20px;\s*height:\s*20px/,
    '.photo-zoom-slider thumb must be 20px',
  );
  assert.match(
    photoCss,
    /@media \(max-width: 520px\)\s*\{[\s\S]*?\.photo-btn\s*\{[^}]*white-space:\s*nowrap/,
    'Mobile 520px .photo-btn rule must prevent label wrapping',
  );
});

test('createPhotoCountdown ticks 3..1 before capture and cancels cleanly without firing onComplete', () => {
  const scheduled = [];
  let nextId = 1;
  const setTimer = (fn, ms) => {
    const entry = { id: nextId++, fn, ms, cleared: false };
    scheduled.push(entry);
    return entry.id;
  };
  const clearTimer = (id) => {
    const entry = scheduled.find((item) => item.id === id);
    if (entry) entry.cleared = true;
  };

  // Full 3-second countdown completes cleanly
  const ticks = [];
  let completed = 0;
  const countdown = createPhotoCountdown({ setTimer, clearTimer });
  assert.equal(countdown.isRunning(), false);

  countdown.start({
    onTick: (sec) => ticks.push(sec),
    onComplete: () => {
      completed += 1;
    },
  });
  assert.equal(countdown.isRunning(), true);
  assert.deepEqual(ticks, [3]);

  scheduled[0].fn();
  assert.deepEqual(ticks, [3, 2]);
  assert.equal(completed, 0);

  scheduled[1].fn();
  assert.deepEqual(ticks, [3, 2, 1]);
  assert.equal(completed, 0);

  scheduled[2].fn();
  assert.equal(completed, 1);
  assert.equal(countdown.isRunning(), false);
  assert.equal(countdown.getRemaining(), 0);

  // Cancellation before completion stops timer and never calls onComplete
  const cancelTicks = [];
  let cancelCompleted = 0;
  const cancelReasons = [];
  countdown.start({
    onTick: (sec) => cancelTicks.push(sec),
    onComplete: () => {
      cancelCompleted += 1;
    },
    onCancel: (reason) => cancelReasons.push(reason),
  });
  assert.deepEqual(cancelTicks, [3]);
  const pendingTimer = scheduled.at(-1);
  assert.equal(countdown.cancel('exit'), true);
  assert.equal(countdown.cancel('exit'), false);
  assert.equal(pendingTimer.cleared, true);
  assert.equal(countdown.isRunning(), false);
  assert.deepEqual(cancelReasons, ['exit']);

  // Firing a stale timer callback after cancel must remain a no-op
  pendingTimer.fn();
  assert.equal(cancelCompleted, 0);
  assert.deepEqual(cancelTicks, [3]);
});

test('copyOrDownloadPhotoBlob writes image/png via ClipboardItem and falls back to download on error or missing API', async () => {
  const sampleBlob = new Blob(['png-bytes'], { type: 'image/png' });
  const filename = 'coco-land-of-the-dead-20261223-220000.png';

  // 1. Clipboard write succeeds
  const writtenItems = [];
  const downloads = [];
  class FakeClipboardItem {
    constructor(data) {
      this.data = data;
    }
  }
  const okResult = await copyOrDownloadPhotoBlob(sampleBlob, {
    filename,
    ClipboardItemCtor: FakeClipboardItem,
    clipboard: {
      async write(items) {
        writtenItems.push(...items);
      },
    },
    downloadBlob: (blob, name) => downloads.push({ blob, name }),
  });
  assert.equal(okResult.method, 'clipboard');
  assert.equal(writtenItems.length, 1);
  assert.equal(writtenItems[0].data['image/png'], sampleBlob);
  assert.equal(downloads.length, 0);

  // 2. Clipboard write rejects -> falls back to download
  const deniedResult = await copyOrDownloadPhotoBlob(sampleBlob, {
    filename,
    ClipboardItemCtor: FakeClipboardItem,
    clipboard: {
      async write() {
        throw new Error('NotAllowedError');
      },
    },
    downloadBlob: (blob, name) => downloads.push({ blob, name }),
  });
  assert.equal(deniedResult.method, 'download-fallback');
  assert.equal(downloads.length, 1);
  assert.equal(downloads[0].blob, sampleBlob);
  assert.equal(downloads[0].name, filename);

  // 3. ClipboardItem unavailable -> falls back to download
  const missingResult = await copyOrDownloadPhotoBlob(sampleBlob, {
    filename,
    ClipboardItemCtor: undefined,
    clipboard: undefined,
    downloadBlob: (blob, name) => downloads.push({ blob, name }),
  });
  assert.equal(missingResult.method, 'download-fallback');
  assert.equal(downloads.length, 2);
});

test('world.js wires damped camera zoom while preserving clipCameraSegment and floor clearance', async () => {
  const worldSrc = await readFile(new URL('../src/world.js', import.meta.url), 'utf8');

  assert.match(
    worldSrc,
    /adjustCameraZoom\s*\(\s*deltaY\s*,\s*deltaMode\s*=\s*0\s*\)\s*\{[\s\S]*?stepCameraZoom\(/,
    'world.js must expose adjustCameraZoom(deltaY, deltaMode) delegating to stepCameraZoom',
  );
  assert.match(
    worldSrc,
    /zoomDistance\s*\+=\s*\(\s*targetZoomDistance\s*-\s*zoomDistance\s*\)/,
    'world.js frame() must damp zoomDistance toward targetZoomDistance',
  );
  assert.match(
    worldSrc,
    /const\s+zoomScale\s*=\s*zoomDistance\s*\/\s*DEFAULT_CAMERA_ZOOM_DISTANCE\s*;[\s\S]*?clipCameraSegment\([\s\S]*?CAMERA_MIN_FLOOR_CLEARANCE/,
    'world.js must apply zoomScale while preserving clipCameraSegment and CAMERA_MIN_FLOOR_CLEARANCE',
  );
});

test('hud-session.js wheel listener preserves cycleAction priority and routes open-world scroll to camera zoom', async () => {
  const hudSrc = await readFile(new URL('../src/hud-session.js', import.meta.url), 'utf8');

  const wheelBlock = hudSrc.match(
    /window\.addEventListener\(\s*'wheel'\s*,\s*\(event\)\s*=>\s*\{[\s\S]*?\}\s*,\s*\{\s*passive:\s*true\s*\}\s*,?\s*\);/,
  );
  assert.ok(wheelBlock, 'Expected passive wheel listener in src/hud-session.js');
  const handler = wheelBlock[0];

  assert.match(
    handler,
    /event\.ctrlKey/,
    'wheel listener must ignore ctrlKey pinch-to-zoom events',
  );
  assert.match(
    handler,
    /overlayManager\.hasOpenOverlay\(\)/,
    'wheel listener must ignore scroll events when any overlay is open',
  );
  assert.match(
    handler,
    /pendingMapOpen\s*!==\s*null/,
    'wheel listener must ignore scroll events while district map is opening',
  );
  assert.match(
    handler,
    /chatLog\.contains\(event\.target\)/,
    'wheel listener must ignore scroll events inside chatLog',
  );

  const cycleIdx = handler.indexOf('!photoMode && actionCandidates.length >= 2');
  const throttleIdx = handler.indexOf('now - lastWheelCycle < 120');
  const zoomIdx = handler.indexOf('world.adjustCameraZoom(event.deltaY, event.deltaMode)');
  const uiIdx = handler.indexOf('updateCameraUI()');

  assert.ok(
    cycleIdx !== -1,
    'wheel listener must guard action cycling with !photoMode && actionCandidates.length >= 2',
  );
  assert.ok(throttleIdx !== -1, 'wheel listener must keep 120 ms cycleAction throttle');
  assert.ok(zoomIdx !== -1, 'wheel listener must call world.adjustCameraZoom');
  assert.ok(uiIdx !== -1, 'wheel listener must call updateCameraUI() on camera mode change');
  assert.ok(
    cycleIdx < zoomIdx && throttleIdx < zoomIdx && zoomIdx < uiIdx,
    'cycleAction must run before adjustCameraZoom, and updateCameraUI() must follow mode changes',
  );
});

test('Photo Mode guards Escape with optional chaining, supports pointer countdown cancel, and retries failed photo module imports', async () => {
  const [hudSrc, cssSrc] = await Promise.all([
    readFile(new URL('../src/hud-session.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/photo-mode.css', import.meta.url), 'utf8'),
  ]);

  // 1. Escape handler guards photoController?.isCountdownRunning() and preserves overlay -> cancel -> exit order.
  const escapeBlock = hudSrc.match(
    /if\s*\(\s*event\.key\s*===\s*'Escape'\s*&&\s*photoMode\s*\)\s*\{[\s\S]*?setPhotoMode\(false[\s\S]*?return\s+true;\s*\}/,
  );
  assert.ok(escapeBlock, 'Expected Escape photoMode handler in hud-session.js');
  assert.match(
    escapeBlock[0],
    /if\s*\(\s*photoController\?\.isCountdownRunning\(\)\s*\)\s*\{[\s\S]*?cancelPhotoCountdown\(\{\s*notify:\s*true\s*\}\)/,
    'Escape handler must use optional chaining on photoController?.isCountdownRunning() before cancelling countdown',
  );
  assert.ok(
    !escapeBlock[0].includes('photoCountdownTimer.isRunning()'),
    'Escape handler must not call unguarded photoCountdownTimer.isRunning()',
  );
  const overlayIdx = escapeBlock[0].indexOf('overlayManager.handleEscape()');
  const cancelIdx = escapeBlock[0].indexOf('photoController?.isCountdownRunning()');
  const exitIdx = escapeBlock[0].indexOf('setPhotoMode(false');
  assert.ok(
    overlayIdx < cancelIdx && cancelIdx < exitIdx,
    'Escape order must be overlayManager.handleEscape() -> photoController?.isCountdownRunning() -> setPhotoMode(false)',
  );

  // 2. Pointer countdown cancellation: photoShutter stays enabled during countdown, switches to Cancel,
  //    routes clicks to cancelPhotoCountdown({ notify: true }), and photoTimerToggle cancels when turned off.
  const photoShellSrc = await readFile(
    new URL('../src/hud-photo-shell.js', import.meta.url),
    'utf8',
  );
  assert.match(
    photoShellSrc,
    /(?:const\s+)?photoShutterLabel\s*=\s*get\('photo-shutter-label'\)/,
    'hud-photo-shell.js must query #photo-shutter-label',
  );
  const updatePhotoBlock = photoShellSrc.match(/function\s+updatePhotoUI\(\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(updatePhotoBlock, 'Expected updatePhotoUI() in hud-photo-shell.js');
  assert.match(
    updatePhotoBlock[0],
    /const\s+countdownRunning\s*=\s*Boolean\(photoCountdownTimer\?\.isRunning\(\)\)/,
    'updatePhotoUI must track countdownRunning separately from captureBlocked',
  );
  assert.match(
    updatePhotoBlock[0],
    /const\s+captureBlocked\s*=\s*photoCapturing\s*\|\|\s*Boolean\(world\?\.contextLost\)/,
    'updatePhotoUI must keep photoShutter disabled while capturing or contextLost',
  );
  assert.match(
    updatePhotoBlock[0],
    /syncPhotoCaptureControls\(\s*\{[\s\S]*?photoShutter[\s\S]*?\},\s*\{\s*captureBlocked,\s*countdownRunning\s*\}/,
    'updatePhotoUI must keep photoShutter enabled while countdown is running via syncPhotoCaptureControls',
  );
  assert.match(
    updatePhotoBlock[0],
    /photoShutter\.classList\.toggle\('is-cancelling',\s*countdownRunning\)/,
    'updatePhotoUI must toggle is-cancelling class on photoShutter during countdown',
  );
  assert.match(
    updatePhotoBlock[0],
    /countdownRunning\s*\?\s*t\('photo\.cancelCountdownAria'\)\s*:\s*t\((?:'photo\.shutterAria'|useEnterShutter\s*\?\s*'photo\.shutterAriaEnter'\s*:\s*'photo\.shutterAria')\)/,
    'updatePhotoUI must swap photoShutter aria-label during countdown',
  );
  assert.match(
    updatePhotoBlock[0],
    /countdownRunning\s*\?\s*t\('photo\.cancelCountdown'\)\s*:\s*t\('photo\.shutter'\)/,
    'updatePhotoUI must swap photoShutterLabel text during countdown',
  );
  assert.match(
    photoShellSrc,
    /const\s+copyDisabled\s*=\s*Boolean\(captureBlocked\s*\|\|\s*countdownRunning\)/,
    'syncPhotoCaptureControls must keep photoCopy disabled during capture, contextLost, or countdown',
  );
  assert.match(
    cssSrc,
    /\.photo-btn-shutter\.is-cancelling\s*\{/,
    'photo-mode.css must style .photo-btn-shutter.is-cancelling',
  );
  assert.match(
    photoShellSrc,
    /photoShutter\??\.addEventListener\('click',\s*\(event\)\s*=>\s*\{[\s\S]*?if\s*\(photoCountdownTimer\?\.isRunning\(\)\)\s*\{\s*cancelPhotoCountdown\(\{\s*notify:\s*true\s*\}\);[\s\S]*?\}\s*else\s*\{\s*void\s+takePhoto\('download'\);/,
    'photoShutter click handler must cancel an active countdown and otherwise trigger download capture',
  );
  assert.match(
    photoShellSrc,
    /photoTimerToggle\?\.addEventListener\('click',\s*\(event\)\s*=>\s*\{[\s\S]*?if\s*\(!photoTimerEnabled\s*&&\s*photoCountdownTimer\?\.isRunning\(\)\)\s*\{\s*cancelPhotoCountdown\(\{\s*notify:\s*true\s*\}\);/,
    'photoTimerToggle click handler must cancel an active countdown when toggled off',
  );

  // 3. loadPhotoModule resets cache on rejection, callers catch & show localized toasts, and prewarm catches.
  assert.match(
    hudSrc,
    /const\s+loadPhotoModule\s*=\s*createDeferredLoader\(\(\)\s*=>\s*import\('\.\/photo\.js'\),\s*\{[\s\S]*?rethrow:\s*true,/,
    'loadPhotoModule must use createDeferredLoader with rethrow: true so import failures evict cache and rethrow',
  );
  const setPhotoBlock = hudSrc.match(/function\s+setPhotoMode\([\s\S]*?\n {2}\}/);
  assert.ok(setPhotoBlock, 'Expected setPhotoMode in hud-session.js');
  assert.match(
    setPhotoBlock[0],
    /\.catch\(\([^)]*\)\s*=>\s*\{[\s\S]*?pendingPhotoOpen\s*=\s*null;[\s\S]*?showHudDeferredLoadError\('photo',/,
    'setPhotoMode must clear pendingPhotoOpen and show localized error toast on import failure',
  );
  const deferredErrorHelperBlock = hudSrc.match(
    /function\s+showHudDeferredLoadError\([\s\S]*?\n {2}\}/,
  );
  assert.ok(deferredErrorHelperBlock, 'Expected showHudDeferredLoadError in hud-session.js');
  assert.match(
    deferredErrorHelperBlock[0],
    /showDeferredLoadError\(\{[\s\S]*?showToast,[\s\S]*?title:\s*t\(`\$\{prefix\}\.errorLoadTitle`\),[\s\S]*?detail:\s*t\(`\$\{prefix\}\.errorLoadDetail`\),/,
    'showHudDeferredLoadError must delegate to showDeferredLoadError with localized errorLoadTitle and errorLoadDetail',
  );
  const captureBlock = photoShellSrc.match(/async\s+function\s+capturePhotoNow\([\s\S]*?\n {2}\}/);
  assert.ok(captureBlock, 'Expected capturePhotoNow in hud-photo-shell.js');
  assert.match(
    captureBlock[0],
    /photoMod\s*=\s*await\s+loadPhotoModule\(\);[\s\S]*?catch\s*\(error\)\s*\{[\s\S]*?showToast\(t\('photo\.errorTitle'\),\s*t\('photo\.errorLoadDetail'\)\)/,
    'capturePhotoNow must catch loadPhotoModule rejections and show localized error toast',
  );
  const takePhotoBlock = photoShellSrc.match(/async\s+function\s+takePhoto\([\s\S]*?\n {2}\}/);
  assert.ok(takePhotoBlock, 'Expected takePhoto in hud-photo-shell.js');
  assert.match(
    takePhotoBlock[0],
    /const\s+token\s*=\s*\+\+photoCaptureToken;[\s\S]*?photoMod\s*=\s*await\s+loadPhotoModule\(\);[\s\S]*?catch\s*\(error\)\s*\{[\s\S]*?if\s*\(token\s*===\s*photoCaptureToken\s*&&\s*getSelf\(\)\s*&&\s*getPhotoMode\(\)\)\s*\{\s*showToast\(t\('photo\.errorTitle'\),\s*t\('photo\.errorLoadDetail'\)\);/,
    'takePhoto must catch loadPhotoModule rejections with photoCaptureToken guard and show localized error toast',
  );
  assert.match(
    hudSrc,
    /void\s+loadPhotoModule\(\)\.catch\(\(\)\s*=>\s*\{\}\);/,
    'photoModeController prewarm must attach .catch(() => {}) to avoid unhandled rejections',
  );
});

test('loadPhotoModule-style retry cache resets on rejection and succeeds on subsequent retry', async () => {
  let cachedPromise = null;
  let attempts = 0;
  function loadWithRetry(importer) {
    cachedPromise ??= importer().catch((error) => {
      cachedPromise = null;
      throw error;
    });
    return cachedPromise;
  }

  await assert.rejects(
    () =>
      loadWithRetry(async () => {
        attempts += 1;
        throw new Error('transient network error');
      }),
    /transient network error/,
  );
  assert.equal(attempts, 1);
  assert.equal(cachedPromise, null);

  const mod = { createPhotoCountdown };
  const loaded = await loadWithRetry(async () => {
    attempts += 1;
    return mod;
  });
  assert.equal(attempts, 2);
  assert.equal(loaded, mod);

  // Subsequent calls reuse the resolved module without invoking the importer again.
  const cached = await loadWithRetry(async () => {
    attempts += 1;
    throw new Error('should not re-import after success');
  });
  assert.equal(attempts, 2);
  assert.equal(cached, mod);
});

test('mobile photo mode renders compact single-row shutter dock, collapsible #photo-tools-drawer, and touch-aware entry toast', async () => {
  const [css, hudSrc, hudShellJs, enHud, koHud] = await Promise.all([
    readFile(new URL('../src/photo-mode.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/hud-session.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/hud-photo-shell.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/i18n-en-photo.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/i18n-ko-photo.js', import.meta.url), 'utf8'),
  ]);

  // 1. Markup: #photo-tools-drawer immediately follows #photo-tools-toggle before #photo-exit,
  // and its children match the mobile grid visual order without CSS order overrides.
  const drawerMatch = hudShellJs.match(
    /<button id="photo-tools-toggle"[^>]*>[\s\S]*?<\/button>\s*<div id="photo-tools-drawer"[^>]*data-open="false"[^>]*>([\s\S]*?)<\/div>\s*<button id="photo-exit"/,
  );
  assert.ok(
    drawerMatch,
    'Expected #photo-tools-drawer immediately after #photo-tools-toggle and before #photo-exit in hud-shell.js',
  );
  const expectedDrawerIds = [
    'photo-zoom',
    'photo-pose-group',
    'photo-timer-toggle',
    'photo-copy',
    'photo-view-toggle',
    'photo-selfie-toggle',
  ];
  let prevIdx = -1;
  for (const id of expectedDrawerIds) {
    const idx = drawerMatch[1].indexOf(`id="${id}"`);
    assert.ok(idx !== -1, `#photo-tools-drawer must contain secondary control #${id}`);
    assert.ok(
      idx > prevIdx,
      `#photo-tools-drawer child #${id} must follow previous drawer control in DOM order`,
    );
    prevIdx = idx;
  }
  assert.match(
    hudShellJs,
    /<button id="photo-tools-toggle"[^>]*aria-expanded="false"[^>]*aria-controls="photo-tools-drawer"[^>]*data-i18n-aria-label="photo\.toolsAria"/,
    '#photo-tools-toggle must declare aria-expanded, aria-controls, and data-i18n-aria-label',
  );

  // 2. CSS: desktop display: contents, mobile compact flex dock, collapsible drawer, lowered touch offset
  assert.match(
    css,
    /\.photo-tools-drawer\s*\{\s*display:\s*contents;\s*\}/,
    'Desktop #photo-tools-drawer must use display: contents to preserve horizontal toolbar',
  );
  assert.match(
    css,
    /\.photo-tools-toggle\s*\{\s*display:\s*none;\s*\}/,
    'Desktop #photo-tools-toggle must be hidden',
  );
  const mobileMediaMatch = css.match(/@media\s*\(max-width:\s*520px\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(mobileMediaMatch, 'Expected @media (max-width: 520px) block in src/photo-mode.css');
  assert.doesNotMatch(
    mobileMediaMatch[1],
    /\border\s*:/,
    'Mobile @media (max-width: 520px) must not use CSS order overrides for #photo-tools-drawer items',
  );
  assert.match(
    css,
    /@media\s*\(max-width:\s*520px\)\s*\{[\s\S]*?\.photo-bar\s*\{[^}]*display:\s*flex;[^}]*flex-wrap:\s*nowrap;/,
    'Mobile #photo-bar must render as a single-row flex dock at max-width: 520px',
  );
  assert.match(
    css,
    /\.photo-tools-drawer\[data-open="false"\]\s*\{\s*display:\s*none;\s*\}/,
    'Mobile #photo-tools-drawer must hide when data-open="false"',
  );
  assert.doesNotMatch(
    css,
    /bottom:\s*calc\(324px/,
    'Coarse-pointer mobile touch controls must no longer use the old 324px bottom offset',
  );

  // 3. Session state: coarsePointer toast branching and auto-collapse on Move & countdown
  assert.match(
    hudSrc,
    /onAnnounce:\s*\(active\)\s*=>\s*\{[\s\S]*?coarsePointer\.matches\s*\?\s*'photo\.toastEnterDetailTouch'\s*:\s*(?:'photo\.toastEnterDetail'|isSpaceBoundToPtt\(\)\s*\?\s*'photo\.toastEnterDetailEnter'\s*:\s*'photo\.toastEnterDetail')/,
    'onAnnounce must branch on coarsePointer.matches for touch-specific Photo Mode toast copy',
  );
  assert.match(
    hudShellJs,
    /photoMoveToggle\?\.addEventListener\('click'[\s\S]*?if\s*\(photoMoveEnabled\)\s*\{\s*overlayManager\.close\('photo-tools'/,
    'Enabling Move must close #photo-tools-drawer via overlayManager',
  );
  assert.match(
    hudShellJs,
    /createPhotoCountdown[\s\S]*?overlayManager\.close\('photo-tools'[\s\S]*?photoCountdownTimer\.start\(/,
    'Starting 3s photo countdown must close #photo-tools-drawer via overlayManager',
  );

  // 4. Localization: EN & KO keys present, touch toast has zero Space/Esc mentions, WCAG 2.5.3 prefix
  for (const [label, src] of [
    ['en', enHud],
    ['ko', koHud],
  ]) {
    const toolsMatch = src.match(/'photo\.tools':\s*'([^']+)'/);
    const toolsAriaMatch = src.match(/'photo\.toolsAria':\s*'([^']+)'/);
    const touchToastMatch = src.match(/'photo\.toastEnterDetailTouch':\s*'([^']+)'/);
    assert.ok(toolsMatch, `Missing photo.tools in ${label}`);
    assert.ok(toolsAriaMatch, `Missing photo.toolsAria in ${label}`);
    assert.ok(touchToastMatch, `Missing photo.toastEnterDetailTouch in ${label}`);
    assert.ok(
      toolsAriaMatch[1].startsWith(toolsMatch[1]),
      `${label} photo.toolsAria must begin with visible photo.tools label`,
    );
    assert.doesNotMatch(
      touchToastMatch[1],
      /\b(Space|Esc)\b/i,
      `${label} photo.toastEnterDetailTouch must not mention Space or Esc keys`,
    );
  }
});

test('photo mode hides non-essential .hud-stack children while preserving #event-toast and #connection-banner, clears interactive toasts, and coordinates #photo-tools-drawer through overlayManager', async () => {
  const [css, hudSrc, photoShellSrc] = await Promise.all([
    readFile(new URL('../src/photo-mode.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/hud-session.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/hud-photo-shell.js', import.meta.url), 'utf8'),
  ]);

  const photoHideBlock = css.match(
    /\/\* Photo Mode \*\/[\s\S]*?display:\s*none\s*!important;\s*\}/,
  );
  assert.ok(photoHideBlock, 'Expected Photo Mode display: none !important block in photo-mode.css');
  assert.match(
    photoHideBlock[0],
    /body\.photo-mode\s+\.hud-stack\s*>\s*:not\(#event-toast\):not\(#connection-banner\)/,
    'body.photo-mode must hide non-essential .hud-stack children while excluding #event-toast and #connection-banner',
  );
  assert.doesNotMatch(
    photoHideBlock[0],
    /body\.photo-mode\s+\.connection-banner\b/,
    'body.photo-mode must not hide .connection-banner with display: none !important',
  );
  assert.match(
    css,
    /body\.photo-mode\s+\.hud-stack\s*\{\s*pointer-events:\s*none;\s*\}/,
    'body.photo-mode .hud-stack must set pointer-events: none so empty stack space does not block camera drags',
  );
  assert.match(
    photoHideBlock[0],
    /body\.photo-mode\s+#interactive-toast\b/,
    'body.photo-mode must hide #interactive-toast with display: none !important',
  );
  assert.match(
    photoHideBlock[0],
    /body\.photo-mode\s+\.meeting-slide-reader\b/,
    'body.photo-mode must hide .meeting-slide-reader with display: none !important',
  );
  assert.match(
    hudSrc,
    /onStateChange:\s*\(active\)\s*=>\s*\{[\s\S]*?setInteractiveToastsPaused\(true,\s*\{\s*restoreFocus:\s*false\s*\}\);[\s\S]*?if\s*\(!photoMode\)\s*\{\s*setInteractiveToastsPaused\(false\);\s*\}/,
    'photoModeController.onStateChange must pause interactive toasts without restoring focus on Photo Mode entry and resume them on exit',
  );

  const registerBlock = photoShellSrc.match(
    /overlayManager\.register\('photo-tools',\s*\{[\s\S]*?\n {2}\}\);/,
  );
  assert.ok(
    registerBlock,
    'Expected overlayManager.register("photo-tools", ...) in hud-photo-shell.js',
  );
  assert.match(registerBlock[0], /element:\s*photoToolsDrawer\b/);
  assert.match(registerBlock[0], /trigger:\s*photoToolsToggle\b/);
  assert.match(registerBlock[0], /photoMoveEnabled\s*=\s*false/);
  assert.match(registerBlock[0], /classList\.toggle\('photo-mode-move',\s*false\)/);

  assert.match(
    photoShellSrc,
    /photoToolsToggle\?\.addEventListener\('click'[\s\S]*?overlayManager\.toggle\('photo-tools'/,
    '#photo-tools-toggle click handler must toggle photo-tools via overlayManager',
  );
  assert.match(
    hudSrc,
    /onStateChange:\s*\(active\)\s*=>\s*\{\s*overlayManager\.close\('photo-tools'/,
    'photoModeController onStateChange must close photo-tools via overlayManager before updating photoMode',
  );
  assert.match(
    hudSrc,
    /function\s+returnToLanding\([\s\S]*?overlayManager\.close\('photo-tools'/,
    'returnToLanding must close photo-tools via overlayManager',
  );
  assert.match(
    hudSrc,
    /if\s*\(\s*!photoMode\s*&&[\s\S]*?world\.alebrijes\?\.querySighting\s*===\s*'function'/,
    'alebrije sky sighting check must be guarded with !photoMode so ambient sightings do not overwrite Photo Mode toasts',
  );
});

test('overlayManager photo-tools lifecycle enforces Move mutual exclusion, outside-tap dismissal, and Escape focus restoration', () => {
  let activeEl = null;
  const makeEl = (id, { interactive = false } = {}) => {
    const children = new Set();
    const el = {
      id,
      tagName: interactive ? 'BUTTON' : 'DIV',
      hidden: false,
      disabled: false,
      inert: false,
      parent: null,
      addChild(child) {
        child.parent = el;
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
      closest(selector) {
        if (interactive && selector.includes('button')) return el;
        return el.parent ? el.parent.closest(selector) : null;
      },
      focus() {
        activeEl = el;
      },
    };
    return el;
  };

  const canvas = makeEl('world');
  const drawer = makeEl('photo-tools-drawer');
  const zoomSlider = drawer.addChild(makeEl('photo-zoom', { interactive: true }));
  const toolsToggle = makeEl('photo-tools-toggle', { interactive: true });
  const moveToggle = makeEl('photo-move-toggle', { interactive: true });
  const roots = [canvas, drawer, toolsToggle, moveToggle];
  const doc = {
    contains: (target) => roots.some((root) => root.contains(target)),
  };

  let photoMode = true;
  let photoMoveEnabled = true;
  let photoToolsOpen = false;
  let focusWorldCalls = 0;

  const overlayManager = createHudOverlayManager({
    doc,
    canvas,
    focusWorld: () => {
      focusWorldCalls += 1;
      canvas.focus();
    },
  });

  overlayManager.register('photo-tools', {
    element: drawer,
    trigger: toolsToggle,
    isOpen: () => Boolean(photoMode && photoToolsOpen),
    open: () => {
      if (!photoMode) return;
      photoToolsOpen = true;
      photoMoveEnabled = false;
    },
    close: () => {
      photoToolsOpen = false;
    },
  });

  // Opening photo-tools disables Move
  overlayManager.toggle('photo-tools', { reason: 'pointer', opener: toolsToggle });
  assert.equal(photoToolsOpen, true);
  assert.equal(photoMoveEnabled, false);
  assert.equal(overlayManager.getOpenId(), 'photo-tools');

  // Inside-drawer pointerdown keeps drawer open
  assert.equal(overlayManager.handlePointerDown({ target: zoomSlider }), false);
  assert.equal(photoToolsOpen, true);

  // Trigger pointerdown keeps drawer open (click handler toggles it)
  assert.equal(overlayManager.handlePointerDown({ target: toolsToggle }), false);
  assert.equal(photoToolsOpen, true);

  // Outside canvas pointerdown closes drawer and focuses #world while keeping Photo Mode active
  assert.equal(overlayManager.handlePointerDown({ target: canvas }), true);
  assert.equal(photoToolsOpen, false);
  assert.equal(photoMode, true);
  assert.equal(focusWorldCalls, 1);
  assert.equal(activeEl, canvas);

  // Re-open with keyboard, then Escape closes only drawer and restores focus to #photo-tools-toggle
  overlayManager.toggle('photo-tools', { reason: 'keyboard', opener: toolsToggle });
  assert.equal(photoToolsOpen, true);
  assert.equal(overlayManager.handleEscape(), true);
  assert.equal(photoToolsOpen, false);
  assert.equal(photoMode, true);
  assert.equal(activeEl, toolsToggle);

  // Second Escape sees no open overlay (so caller can exit Photo Mode)
  assert.equal(overlayManager.handleEscape(), false);

  // Opening drawer then closing programmatically on Photo Mode exit clears overlay state
  overlayManager.open('photo-tools', { opener: toolsToggle });
  assert.equal(photoToolsOpen, true);
  overlayManager.close('photo-tools', { reason: 'programmatic', restoreFocus: false });
  photoMode = false;
  assert.equal(photoToolsOpen, false);
  assert.equal(overlayManager.hasOpenOverlay(), false);

  overlayManager.destroy();
});

test('capturePhotoNow awards alebrije Journal credit using active camera pose (selfieOrbit/photoFov) and emits one combined toast', async () => {
  const hudSrc = await readFile(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const photoShellSrc = await readFile(
    new URL('../src/hud-photo-shell.js', import.meta.url),
    'utf8',
  );
  const worldSrc = await readFile(new URL('../src/world.js', import.meta.url), 'utf8');

  assert.match(
    worldSrc,
    /getCameraSightingPose\(\)\s*\{[\s\S]*?camera\.getWorldDirection\([\s\S]*?photoFov[\s\S]*?minCosAngle/,
    'src/world.js must expose getCameraSightingPose() incorporating camera direction and photoFov',
  );

  const recordMatch = hudSrc.match(/function recordAlebrijeSighting\([\s\S]*?\n {2}\}/);
  assert.ok(recordMatch, 'expected recordAlebrijeSighting() in src/hud-session.js');

  const fnMatch = photoShellSrc.match(
    /async function capturePhotoNow\(mode = 'download'\)\s*\{[\s\S]*?\n {2}\}/,
  );
  assert.ok(fnMatch, 'expected capturePhotoNow() in src/hud-photo-shell.js');

  const sampleDef = {
    id: 'alebrije-plaza-jaguar',
    name: 'Turquoise Jaguar',
    lore: 'Soars over the plaza',
    archetype: 'jaguar',
  };

  async function runCapture({
    mode,
    copyMethod = 'clipboard',
    sighting = null,
    blobSize = 128,
    initialSpottedIds = [],
    includeCelebrate = true,
    camPose = {
      x: 2,
      north: 76,
      floor: 1.2,
      yaw: 0.4,
      pitch: 0.35,
      fov: 45,
      minCosAngle: 0.82,
    },
    querySightingImpl = null,
    alebrijesDefs = new Array(worldCounts.alebrijes).fill(sampleDef),
  }) {
    const spottedAlebrijes = new Set(initialSpottedIds);
    const toasts = [];
    const announcements = [];
    const swoopCalls = [];
    const celebrations = [];
    const queryArgs = [];
    let persistCalls = 0;
    let syncCalls = 0;
    let clearWaypointCalls = 0;
    let flashCalls = 0;
    let activeWaypoint = { kind: 'alebrije', id: sampleDef.id };

    const world = {
      contextLost: false,
      yaw: 0,
      pitch: 0.1,
      getCameraSightingPose: () => camPose,
      captureFrame: async () => (blobSize > 0 ? { size: blobSize } : { size: 0 }),
      alebrijes: {
        querySighting: (args) => {
          queryArgs.push(args);
          return querySightingImpl ? querySightingImpl(args) : sighting;
        },
      },
    };
    if (includeCelebrate) {
      world.celebrate = (kind, x, north, floor) => celebrations.push({ kind, x, north, floor });
    }

    const sandbox = {
      self: { x: 0, north: 78, floor: 0 },
      getSelf: () => sandbox.self,
      getWorld: () => world,
      getAlebrijes: () => sandbox.alebrijes,
      getSpottedAlebrijes: () => spottedAlebrijes,
      photoCapturing: false,
      spottedAlebrijes,
      alebrijes: alebrijesDefs,
      world,
      updatePhotoUI: () => {},
      loadPhotoModule: async () => ({
        formatPhotoFilename: () => 'coco-2026.png',
        downloadPhotoBlob: () => {},
        copyOrDownloadPhotoBlob: async () => ({ method: copyMethod }),
      }),
      triggerPhotoFlash: () => {
        flashCalls += 1;
      },
      persistJournalProgress: () => {
        persistCalls += 1;
      },
      districtMap: {
        syncProgress: () => {
          syncCalls += 1;
        },
        getWaypoint: () => activeWaypoint,
        clearWaypoint: () => {
          clearWaypointCalls += 1;
          activeWaypoint = null;
        },
      },
      cocoAudio: {
        playAlebrijeSwoop: (pan, archetype) => swoopCalls.push({ pan, archetype }),
      },
      localizeAlebrije: (def) => ({ name: def.name, lore: def.lore }),
      showToast: (title, detail) => toasts.push({ title, detail }),
      announcer: {
        announcePolite: (msg) => announcements.push(msg),
      },
      t: (key, params = {}) => `${key}:${JSON.stringify(params)}`,
      console,
      Date,
      Math,
      Number,
    };

    const capturePhotoNow = vm.runInNewContext(
      `(() => {\n${recordMatch[0]}\nreturn (${fnMatch[0]});\n})()`,
      sandbox,
    );
    await capturePhotoNow(mode);
    return {
      spottedAlebrijes,
      toasts,
      announcements,
      swoopCalls,
      celebrations,
      queryArgs,
      persistCalls,
      syncCalls,
      clearWaypointCalls,
      flashCalls,
    };
  }

  const sightingPayload = {
    id: sampleDef.id,
    def: sampleDef,
    x: 12,
    north: 82,
    y: 26,
    z: -82,
  };

  // Download mode with framed alebrije credits Journal, passes archetype audio, and emits one combined toast
  const dl = await runCapture({ mode: 'download', sighting: sightingPayload });
  assert.equal(dl.flashCalls, 1);
  assert.equal(dl.queryArgs.length, 1);
  assert.equal(dl.queryArgs[0].yaw, 0.4);
  assert.equal(dl.queryArgs[0].pitch, 0.35);
  assert.equal(dl.queryArgs[0].minCosAngle, 0.82);
  assert.equal(dl.queryArgs[0].requireLook, true);
  assert.equal(dl.spottedAlebrijes.has(sampleDef.id), true);
  assert.equal(dl.persistCalls, 1);
  assert.equal(dl.syncCalls, 1);
  assert.equal(dl.clearWaypointCalls, 1);
  assert.equal(dl.swoopCalls.length, 1);
  assert.ok(Number.isFinite(dl.swoopCalls[0].pan) && Math.abs(dl.swoopCalls[0].pan) <= 0.75);
  assert.equal(dl.swoopCalls[0].archetype, sampleDef.archetype);
  assert.equal(dl.celebrations.length, 0);
  assert.equal(dl.announcements.length, 1);
  assert.ok(dl.announcements[0].startsWith('announce.alebrijeSpotted:'));
  assert.equal(dl.toasts.length, 1, 'expected exactly one combined photo+alebrije toast');
  assert.ok(dl.toasts[0].title.startsWith('photo.savedTitle:'));
  assert.ok(dl.toasts[0].detail.startsWith('photo.savedAlebrijeDetail:'));

  // Clipboard copy mode with framed alebrije emits one combined copied toast
  const cp = await runCapture({ mode: 'copy', copyMethod: 'clipboard', sighting: sightingPayload });
  assert.equal(cp.spottedAlebrijes.has(sampleDef.id), true);
  assert.equal(cp.swoopCalls[0].archetype, sampleDef.archetype);
  assert.equal(cp.toasts.length, 1);
  assert.ok(cp.toasts[0].title.startsWith('photo.copiedTitle:'));
  assert.ok(cp.toasts[0].detail.startsWith('photo.copiedAlebrijeDetail:'));

  // Copy fallback mode with framed alebrije emits one combined fallback toast
  const fb = await runCapture({ mode: 'copy', copyMethod: 'download', sighting: sightingPayload });
  assert.equal(fb.spottedAlebrijes.has(sampleDef.id), true);
  assert.equal(fb.toasts.length, 1);
  assert.ok(fb.toasts[0].title.startsWith('photo.copyFallbackTitle:'));
  assert.ok(fb.toasts[0].detail.startsWith('photo.copyFallbackAlebrijeDetail:'));

  // (N-1)/N -> N/N photo sighting fires alebrije_swoop celebration, milestone toast, and polite announcement
  const priorIds = Array.from(
    { length: worldCounts.alebrijes - 1 },
    (_, i) => `alebrije-prior-${i}`,
  );
  const finalCapture = await runCapture({
    mode: 'download',
    sighting: sightingPayload,
    initialSpottedIds: priorIds,
  });
  assert.equal(finalCapture.spottedAlebrijes.size, worldCounts.alebrijes);
  assert.equal(finalCapture.swoopCalls.length, 1);
  assert.equal(finalCapture.swoopCalls[0].archetype, sampleDef.archetype);
  assert.deepEqual(finalCapture.celebrations, [
    { kind: 'alebrije_swoop', x: 0, north: 78, floor: 0 },
  ]);
  assert.equal(finalCapture.toasts.length, 2);
  assert.ok(finalCapture.toasts[0].title.startsWith('photo.savedTitle:'));
  assert.ok(finalCapture.toasts[0].detail.startsWith('photo.savedAlebrijeDetail:'));
  assert.ok(finalCapture.toasts[1].title.startsWith('toast.alebrijesCompleteTitle:'));
  assert.ok(finalCapture.toasts[1].detail.startsWith('toast.alebrijesCompleteDetail:'));
  assert.equal(finalCapture.announcements.length, 2);
  assert.ok(finalCapture.announcements[0].startsWith('announce.alebrijeSpotted:'));
  assert.ok(finalCapture.announcements[1].startsWith('announce.alebrijesComplete:'));

  // Missing archetype falls back to null and missing world.celebrate does not throw on 10/10 completion
  const noArchPayload = {
    id: 'alebrije-no-archetype',
    def: { id: 'alebrije-no-archetype', name: 'Sky Spirit', lore: 'Glides silently' },
    x: 12,
    north: 82,
    y: 26,
    z: -82,
  };
  const noArchFinal = await runCapture({
    mode: 'copy',
    copyMethod: 'clipboard',
    sighting: noArchPayload,
    initialSpottedIds: priorIds,
    includeCelebrate: false,
  });
  assert.equal(noArchFinal.spottedAlebrijes.size, worldCounts.alebrijes);
  assert.equal(noArchFinal.swoopCalls[0].archetype, null);
  assert.equal(noArchFinal.toasts.length, 2);
  assert.ok(noArchFinal.toasts[0].title.startsWith('photo.copiedTitle:'));
  assert.ok(noArchFinal.toasts[1].title.startsWith('toast.alebrijesCompleteTitle:'));

  // Repeated photo when already at N/N must not replay completion milestone
  const fullSpottedIds = [...priorIds, sampleDef.id];
  const repeatAtFull = await runCapture({
    mode: 'download',
    sighting: sightingPayload,
    initialSpottedIds: fullSpottedIds,
  });
  assert.equal(repeatAtFull.queryArgs.length, 0);
  assert.equal(repeatAtFull.swoopCalls.length, 0);
  assert.equal(repeatAtFull.celebrations.length, 0);
  assert.equal(repeatAtFull.announcements.length, 0);
  assert.equal(repeatAtFull.toasts.length, 1);
  assert.ok(repeatAtFull.toasts[0].detail.startsWith('photo.savedDetail:'));

  // Empty/invalid blob must not query or award sighting credit
  const empty = await runCapture({ mode: 'download', sighting: sightingPayload, blobSize: 0 });
  assert.equal(empty.queryArgs.length, 0);
  assert.equal(empty.spottedAlebrijes.size, 0);
  assert.equal(empty.toasts.length, 1);
  assert.ok(empty.toasts[0].title.startsWith('photo.errorTitle:'));

  // Real createSoaringAlebrijes frustum integration: away/downward shots beneath an alebrije must not credit, while framed shots must credit
  const realScene = new Scene();
  const realAlebrijes = createSoaringAlebrijes(realScene);
  realAlebrijes.update(2.0);
  const defs = realAlebrijes.getDefinitions();
  const target = defs[0];
  const otherIds = defs.filter((d) => d.id !== target.id).map((d) => d.id);
  const targetPos = realAlebrijes.querySighting({
    x: target.cx,
    north: -target.cz - 6,
    floor: 0.9,
    spottedIds: new Set(otherIds),
  });
  assert.equal(targetPos?.id, target.id);

  const camX = targetPos.x;
  const camNorth = targetPos.north - 15;
  const camFloor = 0.9;
  const dx = targetPos.x - camX;
  const dy = targetPos.y - (camFloor + 1.65);
  const dz = targetPos.z - -camNorth;
  const aimYaw = Math.atan2(dx, -dz);
  const aimPitch = Math.atan2(dy, Math.hypot(dx, dz));

  const realAway = await runCapture({
    mode: 'download',
    initialSpottedIds: otherIds,
    alebrijesDefs: defs,
    camPose: {
      x: camX,
      north: camNorth,
      floor: camFloor,
      yaw: aimYaw + Math.PI,
      pitch: -0.3,
      fov: 45,
      minCosAngle: 0.82,
    },
    querySightingImpl: (args) => realAlebrijes.querySighting(args),
  });
  assert.equal(realAway.queryArgs.length, 1);
  assert.equal(realAway.queryArgs[0].requireLook, true);
  assert.equal(
    realAway.spottedAlebrijes.has(target.id),
    false,
    'away/downward photo must not credit overhead alebrije',
  );

  const realFramed = await runCapture({
    mode: 'download',
    initialSpottedIds: otherIds,
    alebrijesDefs: defs,
    camPose: {
      x: camX,
      north: camNorth,
      floor: camFloor,
      yaw: aimYaw,
      pitch: aimPitch,
      fov: 45,
      minCosAngle: 0.82,
    },
    querySightingImpl: (args) => realAlebrijes.querySighting(args),
  });
  assert.equal(realFramed.queryArgs.length, 1);
  assert.equal(realFramed.queryArgs[0].requireLook, true);
  assert.equal(realFramed.queryArgs[0].viewerX, 0);
  assert.equal(realFramed.queryArgs[0].viewerNorth, 78);
  assert.equal(realFramed.queryArgs[0].viewerFloor, 0);
  assert.equal(
    realFramed.spottedAlebrijes.has(target.id),
    true,
    'framed photo aimed at alebrije must credit sighting',
  );

  // Indoor visitor near a doorway with third-person/selfie-orbit camera swung outdoors aimed at alebrije must NOT credit sighting, while still saving photo cleanly
  const doorwayAlebrijes = createSoaringAlebrijes(new Scene(), defs, {
    regionAt: (x) => (x < -1 ? ['Lantern Street Shop'] : ['Plaza of Memories']),
    clipSegment: () => 1,
  });
  doorwayAlebrijes.update(2.0);
  const indoorDoorway = await runCapture({
    mode: 'download',
    initialSpottedIds: otherIds,
    alebrijesDefs: defs,
    camPose: {
      x: camX,
      north: camNorth,
      floor: camFloor,
      yaw: aimYaw,
      pitch: aimPitch,
      fov: 45,
      minCosAngle: 0.82,
    },
    querySightingImpl: (args) =>
      doorwayAlebrijes.querySighting({ ...args, viewerX: -5, viewerNorth: camNorth }),
  });
  assert.equal(
    indoorDoorway.spottedAlebrijes.has(target.id),
    false,
    'indoor visitor with outdoor selfie-orbit camera must not credit alebrije sighting',
  );
  assert.equal(indoorDoorway.swoopCalls.length, 0);
  assert.equal(indoorDoorway.toasts.length, 1);
  assert.ok(indoorDoorway.toasts[0].detail.startsWith('photo.savedDetail:'));

  // Outdoor visitor aiming at an occluded alebrije saves photo cleanly without crediting sighting
  const occludedAlebrijes = createSoaringAlebrijes(new Scene(), defs, {
    regionAt: () => ['Plaza of Memories'],
    clipSegment: () => 0.4,
  });
  occludedAlebrijes.update(2.0);
  const occludedShot = await runCapture({
    mode: 'copy',
    copyMethod: 'clipboard',
    initialSpottedIds: otherIds,
    alebrijesDefs: defs,
    camPose: {
      x: camX,
      north: camNorth,
      floor: camFloor,
      yaw: aimYaw,
      pitch: aimPitch,
      fov: 45,
      minCosAngle: 0.82,
    },
    querySightingImpl: (args) => occludedAlebrijes.querySighting(args),
  });
  assert.equal(
    occludedShot.spottedAlebrijes.has(target.id),
    false,
    'occluded sightline photo must not credit alebrije sighting',
  );
  assert.equal(occludedShot.toasts.length, 1);
  assert.ok(occludedShot.toasts[0].detail.startsWith('photo.copiedDetail:'));
});
