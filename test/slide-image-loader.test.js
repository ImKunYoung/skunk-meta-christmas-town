import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import * as THREE from 'three';
import { spots } from '../shared/navigation.js';
import { MEETING_SLIDE_READER_HTML } from '../src/hud-meeting-reader.js';
import {
  createPrivateMeetingRuntime,
  createPrivateZoneHudController,
} from '../src/hud-meeting-runtime.js';
import { MESSAGES, setLocale, t as translateHud } from '../src/i18n.js';
import {
  createSlideImageLoader,
  SLIDE_IMAGE_RETRY_COOLDOWN_MS,
} from '../src/slide-image-loader.js';

const CONSEJO = spots.find((s) => s.id === 'meeting-consejo');

function createFakeImageFactory() {
  const images = [];
  function createImage() {
    const img = {
      naturalWidth: 1280,
      naturalHeight: 720,
      onload: null,
      onerror: null,
      _src: '',
      get src() {
        return this._src;
      },
      set src(val) {
        this._src = val;
      },
    };
    images.push(img);
    return img;
  }
  return { images, createImage };
}

function createFakeCanvasRecorder() {
  const canvases = [];
  function createElement(tag) {
    assert.equal(tag, 'canvas');
    const record = {
      width: 0,
      height: 0,
      texts: [],
      drawImages: [],
      strokeStyles: [],
      getContext(kind) {
        assert.equal(kind, '2d');
        const ctx = {
          fillStyle: '',
          strokeStyle: '',
          lineWidth: 0,
          font: '',
          createLinearGradient: () => ({ addColorStop() {} }),
          fillRect() {},
          strokeRect() {
            record.strokeStyles.push(this.strokeStyle);
          },
          measureText: (txt) => ({ width: String(txt).length * 8 }),
          fillText(text) {
            record.texts.push({ text: String(text), fillStyle: this.fillStyle });
          },
          drawImage(img, dx, dy, dw, dh) {
            record.drawImages.push({ src: img.src, dx, dy, dw, dh });
          },
        };
        return ctx;
      },
    };
    canvases.push(record);
    return record;
  }
  return { canvases, createElement };
}

function makeEl(id = '') {
  const listeners = new Map();
  const attrs = new Map();
  return {
    id,
    hidden: false,
    disabled: false,
    textContent: '',
    value: '',
    files: [],
    alt: '',
    src: '',
    dataset: {},
    attrs,
    addEventListener(type, fn) {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
    dispatch(type, event = {}) {
      for (const fn of listeners.get(type) ?? []) {
        fn(event);
      }
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    getAttribute(k) {
      return attrs.get(k) ?? null;
    },
    removeAttribute(k) {
      attrs.delete(k);
      if (k === 'src') this.src = '';
    },
    replaceChildren() {},
    click() {
      this.dispatch('click');
    },
  };
}

test('shared slide image loader serves 3D screen and 2D HUD from one request and coordinates Retry recovery', async () => {
  setLocale('en');
  const prevDoc = globalThis.document;
  const recorder = createFakeCanvasRecorder();
  globalThis.document = { createElement: recorder.createElement };

  try {
    const { createPresentationScreens } = await import('../src/presentation-screens.js');
    const { images, createImage } = createFakeImageFactory();
    const now = 1_000;
    const loader = createSlideImageLoader({
      createImage,
      now: () => now,
      retryCooldownMs: SLIDE_IMAGE_RETRY_COOLDOWN_MS,
    });

    const screens = createPresentationScreens(new THREE.Scene(), undefined, {
      imageLoader: loader,
    });
    const slideUrl = '/api/rooms/main/meeting-spots/meeting-consejo/deck/deck-1/assets/asset-1';
    screens.setDeck(CONSEJO.id, {
      id: 'deck-1',
      title: 'Visual Deck',
      slides: [
        {
          kind: 'image',
          title: 'Architecture',
          alt: 'System diagram',
          url: slideUrl,
        },
        {
          kind: 'text',
          title: 'Summary',
          subtitle: 'Key points',
          bullets: ['Point A'],
        },
      ],
    });

    // Only one Image request created so far; 3D canvas shows loading state.
    assert.equal(images.length, 1);
    const consejoCanvas = recorder.canvases[0];
    assert.ok(
      consejoCanvas.texts.some((entry) => entry.text.includes('Loading slide image')),
      '3D screen should show loading text while image loads',
    );
    assert.equal(consejoCanvas.drawImages.length, 0);

    // Mount 2D HUD connected to the exact same loader -> reuses the in-flight request!
    const elements = new Map(
      [
        'meeting-slide-reader',
        'meeting-slide-toggle',
        'meeting-slide-body',
        'meeting-slide-title',
        'meeting-slide-subtitle',
        'meeting-slide-bullets',
        'meeting-slide-footer',
        'meeting-slide-image-wrap',
        'meeting-slide-image',
        'meeting-slide-image-loading',
        'meeting-slide-image-error',
        'meeting-slide-image-retry',
        'meeting-slide-deck-upload',
        'meeting-slide-deck-reset',
        'meeting-slide-deck-error',
      ].map((id) => [id, makeEl(id)]),
    );
    const announcements = [];
    const runtime = createPrivateMeetingRuntime({
      mountSlideReader: () => elements.get('meeting-slide-reader'),
      getElementById: (id) => elements.get(id) ?? null,
      getActiveZone: () => CONSEJO,
      getWorld: () => ({
        getMeetingSlide: (spotId) => screens.getSlide(spotId),
      }),
      announcer: {
        announcePolite(msg) {
          announcements.push(msg);
        },
      },
      slideImageLoader: loader,
    });
    runtime.setActiveZone(CONSEJO);

    // Still only ONE image request total for both 3D screen and 2D HUD.
    assert.equal(images.length, 1);
    assert.equal(elements.get('meeting-slide-image-wrap').hidden, false);
    assert.equal(elements.get('meeting-slide-image-wrap').dataset.imageState, 'loading');
    assert.equal(elements.get('meeting-slide-image-loading').hidden, false);
    assert.equal(elements.get('meeting-slide-image-error').hidden, true);
    assert.equal(elements.get('meeting-slide-image').hidden, true);
    assert.equal(elements.get('meeting-slide-image').src, '');

    // Simulate transient network failure on attempt 1.
    consejoCanvas.texts.length = 0;
    images[0].onerror();

    assert.equal(elements.get('meeting-slide-image-wrap').dataset.imageState, 'error');
    assert.equal(elements.get('meeting-slide-image').hidden, true);
    assert.equal(elements.get('meeting-slide-image').src, '');
    assert.equal(elements.get('meeting-slide-image-loading').hidden, true);
    assert.equal(elements.get('meeting-slide-image-error').hidden, false);
    assert.ok(
      consejoCanvas.texts.some((entry) => entry.text.includes('Slide image failed to load')),
      '3D screen should show distinct error feedback on failure',
    );
    assert.ok(
      announcements.some((msg) => msg.includes('Retry')),
      'HUD should announce image failure politely',
    );

    // Click Retry button in 2D HUD -> starts one new request and transitions both surfaces to loading.
    consejoCanvas.texts.length = 0;
    elements.get('meeting-slide-image-retry').click();

    assert.equal(images.length, 2);
    assert.equal(elements.get('meeting-slide-image-wrap').dataset.imageState, 'loading');
    assert.equal(elements.get('meeting-slide-image-loading').hidden, false);
    assert.equal(elements.get('meeting-slide-image-error').hidden, true);
    assert.ok(
      consejoCanvas.texts.some((entry) => entry.text.includes('Loading slide image')),
      '3D screen should return to loading state during manual Retry',
    );

    // Stale callback from attempt 1 must be ignored.
    const oldOnError = images[0].onerror;
    assert.equal(oldOnError, null, 'previous image handler should be detached on retry');

    // Attempt 2 succeeds -> both 2D HUD and 3D screen render the loaded image.
    images[1].onload();

    assert.equal(elements.get('meeting-slide-image-wrap').dataset.imageState, 'loaded');
    assert.equal(elements.get('meeting-slide-image').hidden, false);
    assert.equal(elements.get('meeting-slide-image').src, slideUrl);
    assert.equal(elements.get('meeting-slide-image').alt, 'System diagram');
    assert.equal(elements.get('meeting-slide-image-loading').hidden, true);
    assert.equal(elements.get('meeting-slide-image-error').hidden, true);
    assert.equal(consejoCanvas.drawImages.length, 1);
    assert.equal(consejoCanvas.drawImages[0].src, slideUrl);
  } finally {
    globalThis.document = prevDoc;
  }
});

test('3D screen respects retry cooldown on slide revisit and clears cache on setDeck/setDecks', async () => {
  setLocale('en');
  const prevDoc = globalThis.document;
  const recorder = createFakeCanvasRecorder();
  globalThis.document = { createElement: recorder.createElement };

  try {
    const { createPresentationScreens } = await import('../src/presentation-screens.js');
    const { images, createImage } = createFakeImageFactory();
    let now = 10_000;
    const loader = createSlideImageLoader({
      createImage,
      now: () => now,
      retryCooldownMs: 5_000,
    });

    const screens = createPresentationScreens(new THREE.Scene(), undefined, {
      imageLoader: loader,
    });
    const slideUrl = '/api/rooms/main/meeting-spots/meeting-consejo/deck/d2/assets/a1';
    screens.setDeck(CONSEJO.id, {
      id: 'd2',
      title: 'Cooldown Deck',
      slides: [
        { kind: 'image', title: 'Photo 1', alt: 'Alt 1', url: slideUrl },
        { kind: 'text', title: 'Text Slide', subtitle: '', bullets: ['B1'] },
      ],
    });
    assert.equal(images.length, 1);

    // Fail the load at t = 10_000.
    images[0].onerror();
    assert.equal(loader.getStatus(slideUrl).status, 'error');

    // Step away to slide 1 and revisit slide 0 BEFORE cooldown expires (t = 12_000).
    now = 12_000;
    screens.stepSlide(CONSEJO.id, 1);
    screens.stepSlide(CONSEJO.id, -1);
    assert.equal(images.length, 1, 'should not retry broken URL before cooldown expires');
    assert.equal(loader.getStatus(slideUrl).status, 'error');

    // Step away and revisit AFTER cooldown expires (t = 15_000).
    now = 15_000;
    screens.stepSlide(CONSEJO.id, 1);
    screens.stepSlide(CONSEJO.id, -1);
    assert.equal(images.length, 2, 'should attempt a fresh load after retry cooldown elapses');
    assert.equal(loader.getStatus(slideUrl).status, 'loading');

    // Capture callback before deck reset to verify stale callbacks are ignored even if invoked manually.
    const capturedOnLoad = images[1].onload;
    screens.setDeck(CONSEJO.id, null);
    assert.equal(loader.size(), 0, 'setDeck must clear all cached image entries');
    capturedOnLoad();
    assert.equal(loader.size(), 0, 'stale onload after deck reset must be ignored');

    // Also verify setDecks clears cache.
    screens.setDeck(CONSEJO.id, {
      id: 'd3',
      title: 'Deck 3',
      slides: [{ kind: 'image', title: 'Photo 2', alt: 'Alt 2', url: slideUrl }],
    });
    assert.equal(loader.size(), 1);
    screens.setDecks({ 'meeting-consejo': null, 'meeting-mirador': null });
    assert.equal(loader.size(), 0, 'setDecks must clear all cached image entries');
  } finally {
    globalThis.document = prevDoc;
  }
});

test('stale load and error callbacks are ignored when slide changes before previous request finishes', () => {
  const { images, createImage } = createFakeImageFactory();
  const loader = createSlideImageLoader({ createImage });

  const slideReaderEl = makeEl('meeting-slide-reader');
  const slideImageWrapEl = makeEl('meeting-slide-image-wrap');
  const slideImageEl = makeEl('meeting-slide-image');
  const slideImageLoadingEl = makeEl('meeting-slide-image-loading');
  const slideImageErrorEl = makeEl('meeting-slide-image-error');

  let currentSlide = {
    spotId: CONSEJO.id,
    index: 0,
    total: 2,
    kind: 'image',
    title: 'Slide 1',
    alt: 'Alt 1',
    url: '/api/rooms/main/meeting-spots/meeting-consejo/deck/d1/assets/a1',
    footer: 'SLIDE 1 / 2',
    isCustomDeck: true,
  };

  const controller = createPrivateZoneHudController({
    slideReaderEl,
    slideImageWrapEl,
    slideImageEl,
    slideImageLoadingEl,
    slideImageErrorEl,
    getSlide: () => currentSlide,
    slideImageLoader: loader,
  });

  controller.setActiveZone(CONSEJO);
  assert.equal(images.length, 1);
  assert.equal(slideImageWrapEl.dataset.imageState, 'loading');

  // Switch to slide 2 before slide 1 finishes loading.
  currentSlide = {
    ...currentSlide,
    index: 1,
    title: 'Slide 2',
    alt: 'Alt 2',
    url: '/api/rooms/main/meeting-spots/meeting-consejo/deck/d1/assets/a2',
    footer: 'SLIDE 2 / 2',
  };
  controller.syncSlide(CONSEJO.id);
  assert.equal(images.length, 2);

  // Slide 1 finishes or errors late -> must not overwrite slide 2's loading state.
  images[0].onerror();
  assert.equal(slideImageWrapEl.dataset.imageState, 'loading');
  assert.equal(slideImageErrorEl.hidden, true);
  assert.equal(slideImageEl.src, '');

  // Slide 2 succeeds -> HUD displays slide 2.
  images[1].onload();
  assert.equal(slideImageWrapEl.dataset.imageState, 'loaded');
  assert.equal(slideImageEl.src, currentSlide.url);
  assert.equal(slideImageEl.hidden, false);
});

test('concurrent presenter and slide broadcasts during deck upload keep slideDeckUploadEl disabled with uploading label', async () => {
  setLocale('en');
  const slideReaderEl = makeEl('meeting-slide-reader');
  const slideDeckUploadEl = makeEl('meeting-slide-deck-upload');
  const slideDeckInputEl = makeEl('meeting-slide-deck-input');
  const slideDeckErrorEl = makeEl('meeting-slide-deck-error');
  const slideDeckResetEl = makeEl('meeting-slide-deck-reset');
  const slidePrevEl = makeEl('meeting-slide-prev');
  const slideNextEl = makeEl('meeting-slide-next');
  const slideLockToggleEl = makeEl('meeting-slide-lock-toggle');
  const elements = new Map([
    ['meeting-slide-reader', slideReaderEl],
    ['meeting-slide-deck-upload', slideDeckUploadEl],
    ['meeting-slide-deck-input', slideDeckInputEl],
    ['meeting-slide-deck-error', slideDeckErrorEl],
    ['meeting-slide-deck-reset', slideDeckResetEl],
    ['meeting-slide-prev', slidePrevEl],
    ['meeting-slide-next', slideNextEl],
    ['meeting-slide-lock-toggle', slideLockToggleEl],
  ]);

  let resolveFetch;
  const fetchStarted = new Promise((resolve) => {
    resolveFetch = resolve;
  });
  let finishFetch;
  const fetchGate = new Promise((resolve) => {
    finishFetch = resolve;
  });

  const runtime = createPrivateMeetingRuntime({
    mountSlideReader: () => slideReaderEl,
    getElementById: (id) => elements.get(id) ?? null,
    getActiveZone: () => CONSEJO,
    getSelf: () => ({ id: 'p1', name: 'Ana', x: CONSEJO.x, north: CONSEJO.north, floor: 0 }),
    getWorld: () => ({
      getMeetingSlide: () => ({
        spotId: CONSEJO.id,
        index: 0,
        total: 4,
        kind: 'text',
        title: 'Default Slide',
        bullets: [],
        isCustomDeck: false,
      }),
      setMeetingSlide: (_spotId, idx) => ({
        spotId: CONSEJO.id,
        index: idx,
        total: 4,
        kind: 'text',
        title: `Slide ${idx + 1}`,
        bullets: [],
        isCustomDeck: false,
      }),
    }),
    getRoomId: () => 'main',
    getSessionToken: () => 'tok-123',
    fetchFn: async () => {
      resolveFetch();
      await fetchGate;
      return {
        ok: true,
        status: 200,
        async json() {
          return { ok: true };
        },
      };
    },
  });
  runtime.setActiveZone(CONSEJO);

  // Start upload.
  slideDeckInputEl.files = [
    {
      name: 'agenda.md',
      type: 'text/markdown',
      async text() {
        return '# Agenda\n- Item 1';
      },
    },
  ];
  slideDeckInputEl.dispatch('change');
  await fetchStarted;

  assert.equal(slideDeckUploadEl.disabled, true);
  assert.equal(slideDeckUploadEl.textContent, translateHud('meeting.deckUploading'));

  // Concurrent presenter broadcast arrives while upload is still in flight.
  runtime.applyPacket({
    type: 'meeting_presenter',
    spotId: CONSEJO.id,
    action: 'release',
    presenter: null,
  });
  assert.equal(
    slideDeckUploadEl.disabled,
    true,
    'presenter broadcast must not re-enable upload button mid-upload',
  );
  assert.equal(slideDeckUploadEl.textContent, translateHud('meeting.deckUploading'));

  // Concurrent slide broadcast arrives while upload is still in flight.
  runtime.applyPacket({
    type: 'meeting_slide',
    spotId: CONSEJO.id,
    slideIndex: 1,
    presenterId: 'p2',
    presenterName: 'Beto',
  });
  assert.equal(
    slideDeckUploadEl.disabled,
    true,
    'slide broadcast must not re-enable upload button mid-upload',
  );
  assert.equal(slideDeckUploadEl.textContent, translateHud('meeting.deckUploading'));

  // Complete upload -> button re-enables and restores default label.
  finishFetch();
  await new Promise((resolve) => setTimeout(resolve, 10));

  assert.equal(slideDeckUploadEl.disabled, false);
  assert.equal(slideDeckUploadEl.textContent, translateHud('meeting.deckUpload'));
});

test('meeting slide image markup, CSS height reservation, and EN/KO i18n keys are defined', async () => {
  const css = await readFile(new URL('../src/hud-meeting-reader.css', import.meta.url), 'utf8');
  const wrapRule = css.match(/\.meeting-slide-image-wrap\s*\{([^}]+)\}/);
  assert.ok(wrapRule, 'expected .meeting-slide-image-wrap rule');
  assert.match(wrapRule[1], /height:\s*126px\s*;/);
  assert.match(wrapRule[1], /min-height:\s*126px\s*;/);
  assert.match(wrapRule[1], /aspect-ratio:\s*16\s*\/\s*9\s*;/);

  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-slide-image-loading"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-slide-image-error"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-slide-image-retry"/);
  assert.match(MEETING_SLIDE_READER_HTML, /data-i18n="meeting\.slideImageRetry"/);
  assert.match(MEETING_SLIDE_READER_HTML, /data-i18n-aria-label="meeting\.slideImageRetryAria"/);

  for (const key of [
    'meeting.slideImageLoading',
    'meeting.slideImageError',
    'meeting.slideImageRetry',
    'meeting.slideImageRetryAria',
    'meeting.slideImageLoadingAnnounce',
    'meeting.slideImageLoadedAnnounce',
    'meeting.slideImageErrorAnnounce',
  ]) {
    assert.ok(MESSAGES.en[key], `missing EN key ${key}`);
    assert.ok(MESSAGES.ko[key], `missing KO key ${key}`);
    assert.match(MESSAGES.ko[key], /[가-힣]/, `KO key ${key} must contain Hangul`);
  }
});
