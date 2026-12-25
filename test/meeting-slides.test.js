import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import * as THREE from 'three';

function createFakeCanvas() {
  const calls = [];
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 0,
    font: '',
    createLinearGradient() {
      return { addColorStop() {} };
    },
    fillRect() {},
    strokeRect() {},
    measureText(text) {
      return { width: String(text).length * 8 };
    },
    fillText(text) {
      calls.push(String(text));
    },
  };
  return {
    width: 0,
    height: 0,
    calls,
    getContext(kind) {
      assert.equal(kind, '2d');
      return ctx;
    },
  };
}

test('createPresentationScreens isolates canvas, texture, material, and slide state per meeting room', async () => {
  const prevDoc = globalThis.document;
  const canvases = [];
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      const c = createFakeCanvas();
      canvases.push(c);
      return c;
    },
  };

  try {
    const { createPresentationScreens } = await import('../src/world.js');
    const scene = new THREE.Scene();
    const screens = createPresentationScreens(scene);

    assert.equal(canvases.length, 2, 'Expected a dedicated <canvas> per meeting room');
    assert.equal(scene.children.length, 2, 'Expected two presentation screen meshes in scene');

    const [consejoMesh, miradorMesh] = scene.children;
    assert.notEqual(
      consejoMesh.material,
      miradorMesh.material,
      'Each meeting room screen must have its own MeshBasicMaterial',
    );
    assert.notEqual(
      consejoMesh.material.map,
      miradorMesh.material.map,
      'Each meeting room screen must have its own CanvasTexture',
    );
    assert.notEqual(
      consejoMesh.material.map.image,
      miradorMesh.material.map.image,
      'Each meeting room screen must bind its own <canvas>',
    );

    // Stepping meeting-consejo backward from 0 wraps to 3 and leaves meeting-mirador at 0.
    const prev = screens.stepSlide('meeting-consejo', -1);
    assert.equal(prev.spotId, 'meeting-consejo');
    assert.equal(prev.index, 3);
    assert.equal(screens.getSlide('meeting-consejo').index, 3);
    assert.equal(screens.getSlide('meeting-mirador').index, 0);

    // Stepping meeting-consejo forward from 3 wraps to 0.
    const wrapped = screens.stepSlide('meeting-consejo', 1);
    assert.equal(wrapped.index, 0);
    assert.equal(screens.getSlide('meeting-mirador').index, 0);

    // Setting meeting-mirador leaves meeting-consejo untouched.
    const mirador2 = screens.setSlide('meeting-mirador', 2);
    assert.equal(mirador2.spotId, 'meeting-mirador');
    assert.equal(mirador2.index, 2);
    assert.deepEqual(screens.getSlides(), {
      'meeting-consejo': 0,
      'meeting-mirador': 2,
    });

    // Hydrating from welcome.meetingSlides updates both rooms independently.
    screens.setSlides({ 'meeting-consejo': 1, 'meeting-mirador': 3 });
    assert.deepEqual(screens.getSlides(), {
      'meeting-consejo': 1,
      'meeting-mirador': 3,
    });

    // Unknown spotId returns null without mutating either screen.
    assert.equal(screens.setSlide('unknown-room', 2), null);
    assert.equal(screens.stepSlide('unknown-room', 1), null);
    assert.deepEqual(screens.getSlides(), {
      'meeting-consejo': 1,
      'meeting-mirador': 3,
    });
  } finally {
    globalThis.document = prevDoc;
  }
});

test('hud-session delegates meeting_slide handling to applyMeetingSlidePacket and exposes bidirectional slide prompt actions', async () => {
  const hudSrc = await readFile(new URL('../src/hud-session.js', import.meta.url), 'utf8');

  assert.match(
    hudSrc,
    /slideAction:\s*'next'[\s\S]*?t\('prompt\.nextSlide'\)/,
    'Expected next-slide prompt candidate using prompt.nextSlide',
  );
  assert.match(
    hudSrc,
    /slideAction:\s*'prev'[\s\S]*?t\('prompt\.prevSlide'\)/,
    'Expected prev-slide prompt candidate using prompt.prevSlide',
  );
  assert.match(
    hudSrc,
    /case 'meeting_slide':[\s\S]*?applyMeetingSlidePacket\(packet,/,
    'Expected meeting_slide handler to delegate to applyMeetingSlidePacket',
  );
});

function createMeetingSlideHarness({
  self,
  quietMode = false,
  blockedPeers = new Set(),
  others = new Map(),
} = {}) {
  const spot = {
    id: 'meeting-consejo',
    kind: 'meeting',
    x: 20,
    north: -10,
    floor: 0,
    radius: 6,
  };
  const slideCalls = [];
  const celebrateCalls = [];
  const bellCalls = [];
  const toastCalls = [];
  const announcements = [];

  const world = {
    setMeetingSlide(spotId, slideIndex) {
      slideCalls.push({ spotId, slideIndex });
      return {
        spotId,
        index: slideIndex,
        total: 4,
        title: `Slide ${slideIndex + 1}`,
      };
    },
    celebrate(kind, x, north, floor) {
      celebrateCalls.push({ kind, x, north, floor });
    },
  };

  function playBell() {
    bellCalls.push(true);
  }

  function showToast(title, detail) {
    toastCalls.push({ title, detail });
    announcements.push(detail ? `${title} — ${detail}` : title);
  }

  function translate(key, params = {}) {
    if (key === 'toast.meetingTitle') return 'Meeting Room';
    if (key === 'toast.meetingSyncedDetail') {
      return `${params.presenter} · Slide ${params.current}/${params.total}: ${params.title}`;
    }
    return key;
  }

  return {
    spot,
    slideCalls,
    celebrateCalls,
    bellCalls,
    toastCalls,
    announcements,
    run(packet) {
      return applyMeetingSlidePacket(packet, {
        spots: [spot],
        self,
        others,
        blockedPeers,
        quietMode,
        world,
        playBell,
        showToast,
        t: translate,
      });
    },
  };
}

let applyMeetingSlidePacket;
let evaluateMeetingSlideFeedback;

test.before(async () => {
  ({ applyMeetingSlidePacket, evaluateMeetingSlideFeedback } = await import(
    '../src/hud-session.js'
  ));
});

test('meeting_slide updates 3D board silently for distant visitors without toast, bell, celebration, or announcement', () => {
  // Horizontally farther than spot.radius + 4 (6 + 4 = 10)
  const farHorizontal = createMeetingSlideHarness({
    self: { id: 'listener-1', name: 'Elena', x: 30.1, north: -10, floor: 0 },
  });
  const handledH = farHorizontal.run({
    spotId: 'meeting-consejo',
    slideIndex: 2,
    presenterId: 'presenter-1',
    presenterName: 'Mateo',
  });
  assert.equal(handledH, true);
  assert.deepEqual(farHorizontal.slideCalls, [{ spotId: 'meeting-consejo', slideIndex: 2 }]);
  assert.equal(farHorizontal.bellCalls.length, 0);
  assert.equal(farHorizontal.celebrateCalls.length, 0);
  assert.equal(farHorizontal.toastCalls.length, 0);
  assert.equal(farHorizontal.announcements.length, 0);

  // Vertically farther than 2.4 units
  const farVertical = createMeetingSlideHarness({
    self: { id: 'listener-2', name: 'Sofia', x: 20, north: -10, floor: 2.5 },
  });
  const handledV = farVertical.run({
    spotId: 'meeting-consejo',
    slideIndex: 1,
    presenterId: 'presenter-1',
    presenterName: 'Mateo',
  });
  assert.equal(handledV, true);
  assert.deepEqual(farVertical.slideCalls, [{ spotId: 'meeting-consejo', slideIndex: 1 }]);
  assert.equal(farVertical.bellCalls.length, 0);
  assert.equal(farVertical.celebrateCalls.length, 0);
  assert.equal(farVertical.toastCalls.length, 0);
  assert.equal(farVertical.announcements.length, 0);
});

test('meeting_slide alerts nearby non-quiet visitors with bell, celebration, toast, and polite announcement', () => {
  // Exactly on the inclusive boundary: horizontal distance == spot.radius + 4 (10), floor delta == 2.4
  const nearby = createMeetingSlideHarness({
    self: { id: 'listener-1', name: 'Elena', x: 30, north: -10, floor: 2.4 },
    quietMode: false,
  });
  const handled = nearby.run({
    spotId: 'meeting-consejo',
    slideIndex: 1,
    presenterId: 'presenter-1',
    presenterName: 'Mateo',
  });

  assert.equal(handled, true);
  assert.deepEqual(nearby.slideCalls, [{ spotId: 'meeting-consejo', slideIndex: 1 }]);
  assert.equal(nearby.bellCalls.length, 1);
  assert.deepEqual(nearby.celebrateCalls, [{ kind: 'meeting_slide', x: 20, north: -10, floor: 0 }]);
  assert.deepEqual(nearby.toastCalls, [
    { title: 'Meeting Room', detail: 'Mateo · Slide 2/4: Slide 2' },
  ]);
  assert.deepEqual(nearby.announcements, ['Meeting Room — Mateo · Slide 2/4: Slide 2']);
});

test('meeting_slide suppresses bell, celebration, toast, and announcement for nearby quiet visitors on remote slides', () => {
  const quietListener = createMeetingSlideHarness({
    self: { id: 'listener-1', name: 'Elena', x: 21, north: -10, floor: 0 },
    quietMode: true,
  });
  const handled = quietListener.run({
    spotId: 'meeting-consejo',
    slideIndex: 3,
    presenterId: 'presenter-1',
    presenterName: 'Mateo',
  });

  assert.equal(handled, true);
  assert.deepEqual(quietListener.slideCalls, [{ spotId: 'meeting-consejo', slideIndex: 3 }]);
  assert.equal(quietListener.bellCalls.length, 0);
  assert.equal(quietListener.celebrateCalls.length, 0);
  assert.equal(quietListener.toastCalls.length, 0);
  assert.equal(quietListener.announcements.length, 0);
});

test('meeting_slide suppresses bell, celebration, toast, and announcement for blocked presenters while updating 3D board', () => {
  const blocked = createMeetingSlideHarness({
    self: { id: 'listener-1', name: 'Elena', x: 20, north: -10, floor: 0 },
    quietMode: false,
    blockedPeers: new Set(['presenter-1']),
  });
  const handled = blocked.run({
    spotId: 'meeting-consejo',
    slideIndex: 2,
    presenterId: 'presenter-1',
    presenterName: 'Mateo',
  });

  assert.equal(handled, true);
  assert.deepEqual(blocked.slideCalls, [{ spotId: 'meeting-consejo', slideIndex: 2 }]);
  assert.equal(blocked.bellCalls.length, 0);
  assert.equal(blocked.celebrateCalls.length, 0);
  assert.equal(blocked.toastCalls.length, 0);
  assert.equal(blocked.announcements.length, 0);
});

test('meeting_slide always confirms slide changes for the presenter even when quietMode is enabled', () => {
  const quietPresenter = createMeetingSlideHarness({
    self: { id: 'presenter-1', name: 'Mateo', x: 20, north: -10, floor: 0 },
    quietMode: true,
  });
  const handled = quietPresenter.run({
    spotId: 'meeting-consejo',
    slideIndex: 1,
    presenterId: 'presenter-1',
    presenterName: 'Mateo',
  });

  assert.equal(handled, true);
  assert.deepEqual(quietPresenter.slideCalls, [{ spotId: 'meeting-consejo', slideIndex: 1 }]);
  assert.equal(quietPresenter.bellCalls.length, 1);
  assert.deepEqual(quietPresenter.celebrateCalls, [
    { kind: 'meeting_slide', x: 20, north: -10, floor: 0 },
  ]);
  assert.deepEqual(quietPresenter.toastCalls, [
    { title: 'Meeting Room', detail: 'Mateo · Slide 2/4: Slide 2' },
  ]);
  assert.deepEqual(quietPresenter.announcements, ['Meeting Room — Mateo · Slide 2/4: Slide 2']);

  // Even if the presenter stepped outside proximity before the broadcast arrived, toast confirmation still shows.
  const movedPresenter = createMeetingSlideHarness({
    self: { id: 'presenter-1', name: 'Mateo', x: 45, north: -10, floor: 0 },
    quietMode: true,
  });
  movedPresenter.run({
    spotId: 'meeting-consejo',
    slideIndex: 2,
    presenterId: 'presenter-1',
    presenterName: 'Mateo',
  });
  assert.deepEqual(movedPresenter.slideCalls, [{ spotId: 'meeting-consejo', slideIndex: 2 }]);
  assert.equal(movedPresenter.bellCalls.length, 0);
  assert.equal(movedPresenter.celebrateCalls.length, 0);
  assert.equal(movedPresenter.toastCalls.length, 1);
  assert.equal(movedPresenter.announcements.length, 1);
});

test('evaluateMeetingSlideFeedback handles missing self and invalid packets safely', () => {
  const feedback = evaluateMeetingSlideFeedback({
    self: null,
    spot: { id: 'meeting-consejo', kind: 'meeting', x: 20, north: -10, floor: 0, radius: 6 },
    presenterId: 'presenter-1',
    blockedPeers: new Set(),
    quietMode: false,
  });
  assert.deepEqual(feedback, {
    isNearby: false,
    isPresenter: false,
    isBlocked: false,
    shouldPlayEffects: false,
    shouldShowToast: false,
  });

  const harness = createMeetingSlideHarness({
    self: { id: 'listener-1', name: 'Elena', x: 20, north: -10, floor: 0 },
  });
  assert.equal(harness.run({ spotId: 'meeting-consejo', slideIndex: 'bad' }), false);
  assert.equal(harness.run({ spotId: '', slideIndex: 1 }), false);
  assert.equal(harness.run({ spotId: 'unknown-spot', slideIndex: 1 }), false);
  assert.equal(harness.slideCalls.length, 0);
});
