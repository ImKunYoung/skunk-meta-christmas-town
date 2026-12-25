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

test('hud-session gates meeting_slide toasts on proximity and exposes bidirectional slide prompt actions', async () => {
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
    /case 'meeting_slide':[\s\S]*?const isNearby =[\s\S]*?if \(!isNearby\) break;[\s\S]*?playBell\(\);[\s\S]*?world\.celebrate\('meeting_slide'[\s\S]*?showToast\(/,
    'Expected meeting_slide handler to gate playBell, world.celebrate, and showToast behind isNearby',
  );
});
