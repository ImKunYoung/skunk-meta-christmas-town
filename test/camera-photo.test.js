import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PerspectiveCamera, Scene } from 'three';
import { createNavigation } from '../shared/navigation-core.js';
import { createCharacter } from '../src/character.js';
import { formatPhotoFilename } from '../src/photo.js';
import { withMockDom } from './helpers/mock-dom.js';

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

test('photo mode hides .emote-bar in CSS and wires isPhotoMode gating and Escape overlay priority in main.js', async () => {
  const [css, mainSrc] = await Promise.all([
    readFile(new URL('../src/style.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/main.js', import.meta.url), 'utf8'),
  ]);

  const photoHideBlock = css.match(
    /\/\* Photo Mode \*\/[\s\S]*?display:\s*none\s*!important;\s*\}/,
  );
  assert.ok(photoHideBlock, 'Expected Photo Mode display: none !important rule block in style.css');
  assert.match(
    photoHideBlock[0],
    /body\.photo-mode\s+\.emote-bar\b/,
    'body.photo-mode must hide .emote-bar with display: none !important',
  );

  assert.match(
    mainSrc,
    /createShortcutDispatcher\(\{[\s\S]*?isPhotoMode:\s*\(\)\s*=>\s*photoMode\b/,
    'createShortcutDispatcher in main.js must receive isPhotoMode getter',
  );

  const escapeBlock = mainSrc.match(
    /if\s*\(\s*event\.key\s*===\s*'Escape'\s*&&\s*photoMode\s*\)\s*\{[\s\S]*?setPhotoMode\(false[\s\S]*?return\s+true;\s*\}/,
  );
  assert.ok(escapeBlock, 'Expected Escape photoMode handler in main.js');
  const overlayIdx = escapeBlock[0].indexOf('overlayManager.handleEscape()');
  const exitIdx = escapeBlock[0].indexOf('setPhotoMode(false');
  assert.ok(overlayIdx !== -1, 'Escape photoMode handler must call overlayManager.handleEscape()');
  assert.ok(exitIdx !== -1, 'Escape photoMode handler must call setPhotoMode(false)');
  assert.ok(
    overlayIdx < exitIdx,
    'overlayManager.handleEscape() must run before setPhotoMode(false)',
  );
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

test('main.js wheel listener preserves cycleAction priority and routes open-world scroll to camera zoom', async () => {
  const mainSrc = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');

  const wheelBlock = mainSrc.match(
    /window\.addEventListener\(\s*'wheel'\s*,\s*\(event\)\s*=>\s*\{[\s\S]*?\}\s*,\s*\{\s*passive:\s*true\s*\}\s*,?\s*\);/,
  );
  assert.ok(wheelBlock, 'Expected passive wheel listener in src/main.js');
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

  const cycleIdx = handler.indexOf('actionCandidates.length >= 2');
  const throttleIdx = handler.indexOf('now - lastWheelCycle < 120');
  const zoomIdx = handler.indexOf('world.adjustCameraZoom(event.deltaY, event.deltaMode)');
  const uiIdx = handler.indexOf('updateCameraUI()');

  assert.ok(cycleIdx !== -1, 'wheel listener must check actionCandidates.length >= 2');
  assert.ok(throttleIdx !== -1, 'wheel listener must keep 120 ms cycleAction throttle');
  assert.ok(zoomIdx !== -1, 'wheel listener must call world.adjustCameraZoom');
  assert.ok(uiIdx !== -1, 'wheel listener must call updateCameraUI() on camera mode change');
  assert.ok(
    cycleIdx < zoomIdx && throttleIdx < zoomIdx && zoomIdx < uiIdx,
    'cycleAction must run before adjustCameraZoom, and updateCameraUI() must follow mode changes',
  );
});
