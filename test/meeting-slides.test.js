import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import * as THREE from 'three';

function createFakeCanvas() {
  const calls = [];
  const fillTextCalls = [];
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
    fillText(text, x, y, maxWidth) {
      calls.push(String(text));
      fillTextCalls.push({ text: String(text), x, y, maxWidth, font: ctx.font });
    },
  };
  return {
    width: 0,
    height: 0,
    calls,
    fillTextCalls,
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
    const { createPresentationScreens } = await import('../src/presentation-screens.js');
    const scene = new THREE.Scene();
    const screens = createPresentationScreens(scene);

    assert.equal(canvases.length, 2, 'Expected a dedicated <canvas> per meeting room');
    assert.equal(scene.children.length, 2, 'Expected two presentation screen meshes in scene');

    for (const mesh of scene.children) {
      const canvas = mesh.material.map.image;
      assert.equal(canvas.width, 1536, 'Expected 1536px wide presentation canvas');
      assert.equal(canvas.height, 708, 'Expected 708px tall presentation canvas');
      const planeAspect = mesh.geometry.parameters.width / mesh.geometry.parameters.height;
      const canvasAspect = canvas.width / canvas.height;
      const aspectDelta = Math.abs(canvasAspect - planeAspect) / planeAspect;
      assert.ok(
        aspectDelta <= 0.005,
        `Expected canvas aspect (${canvasAspect.toFixed(4)}) to match PlaneGeometry (${planeAspect.toFixed(4)}) within 0.5%`,
      );
    }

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
  const meetingRuntimeSrc = await readFile(
    new URL('../src/hud-meeting-runtime.js', import.meta.url),
    'utf8',
  );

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
    /case 'meeting_slide':[\s\S]*?handleMeetingPacket\(packet\);/,
    'Expected meeting_slide handler in hud-session to route through handleMeetingPacket',
  );
  assert.match(
    meetingRuntimeSrc,
    /case 'meeting_slide':[\s\S]*?applyMeetingSlidePacket\(packet,/,
    'Expected meeting_slide handler in hud-meeting-runtime to delegate to applyMeetingSlidePacket',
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
let createPrivateZoneHudController;
let evaluateMeetingSlideFeedback;
let formatMeetingSlideAnnouncement;
let MEETING_SLIDE_ANNOUNCE_KEY;

test.before(async () => {
  ({
    applyMeetingSlidePacket,
    createPrivateZoneHudController,
    evaluateMeetingSlideFeedback,
    formatMeetingSlideAnnouncement,
    MEETING_SLIDE_ANNOUNCE_KEY,
  } = await import('../src/hud-meeting-runtime.js'));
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

test('createPresentationScreens returns full localized slide text with stripped DOM bullets while drawing bulleted text on canvas', async () => {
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
    const { setLocale } = await import('../src/i18n.js');
    const { createPresentationScreens } = await import('../src/presentation-screens.js');
    setLocale('en');
    const scene = new THREE.Scene();
    const screens = createPresentationScreens(scene);

    const enSlide = screens.getSlide('meeting-consejo');
    assert.equal(enSlide.spotId, 'meeting-consejo');
    assert.equal(enSlide.index, 0);
    assert.equal(enSlide.total, 4);
    assert.match(enSlide.title, /CITY OVERVIEW/);
    assert.match(enSlide.subtitle, /Casa del Consejo/);
    assert.equal(enSlide.footer, 'SLIDE 1 / 4');
    assert.equal(enSlide.bullets.length, 4);
    for (const bullet of enSlide.bullets) {
      assert.ok(bullet.length > 0, 'Expected non-empty bullet text');
      assert.doesNotMatch(bullet, /^\s*•/, 'Expected decorative bullet prefix stripped for DOM');
    }
    assert.ok(
      canvases[0].calls.some((text) => text.startsWith('• ')),
      'Expected 3D canvas drawing to retain visual bullet prefix',
    );

    const stepped = screens.stepSlide('meeting-consejo', 1);
    assert.equal(stepped.index, 1);
    assert.equal(stepped.footer, 'SLIDE 2 / 4');
    assert.match(stepped.subtitle, /Trolley/);
    assert.equal(stepped.bullets.length, 4);

    setLocale('ko');
    screens.refreshLocale();
    const koSlide = screens.getSlide('meeting-consejo');
    assert.equal(koSlide.index, 1);
    assert.equal(koSlide.footer, '슬라이드 2 / 4');
    assert.match(koSlide.title, /트램/);
    assert.match(koSlide.subtitle, /실시간/);
    assert.equal(koSlide.bullets.length, 4);
    for (const bullet of koSlide.bullets) {
      assert.doesNotMatch(bullet, /^\s*•/);
    }
    setLocale('en');
  } finally {
    globalThis.document = prevDoc;
  }
});

test('createPresentationScreens fits 6-bullet Korean custom decks cleanly above the footer at 1536x708', async () => {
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
    const { setLocale } = await import('../src/i18n.js');
    const { createPresentationScreens } = await import('../src/presentation-screens.js');
    setLocale('ko');
    const scene = new THREE.Scene();
    const screens = createPresentationScreens(scene);
    const consejoCanvas = canvases[0];
    consejoCanvas.fillTextCalls.length = 0;

    screens.setDeck('meeting-consejo', {
      id: 'ko-six-bullets',
      title: '6개 항목 테스트',
      slides: [
        {
          kind: 'text',
          title: '분기별 도시 운영 회의 안건',
          subtitle: 'Casa del Consejo · 6개 핵심 항목 점검',
          bullets: [
            '안건 1: 트램 순환 배차 간격 최적화',
            '안건 2: 케이블카 2노선 야간 조명 점검',
            '안건 3: 광장 불꽃놀이 안전 구역 안내',
            '안건 4: 카페 및 휴식 벤치 동선 개선',
            '안건 5: 신규 방문객 음성 안내 다국어 확인',
            '안건 6: 다음 주 축제 리허설 일정 확정',
          ],
        },
      ],
    });

    const footerCall = consejoCanvas.fillTextCalls.find((c) => c.text === '슬라이드 1 / 1');
    const bulletCalls = consejoCanvas.fillTextCalls.filter((c) => c.text.startsWith('• '));
    assert.ok(footerCall, 'Expected localized Korean footer text to be drawn');
    assert.equal(bulletCalls.length, 6, 'Expected all 6 bullets to be drawn');
    assert.ok(
      footerCall.y < consejoCanvas.height,
      `Expected footer baseline (${footerCall.y}) inside 708px canvas`,
    );
    const lastBullet = bulletCalls[bulletCalls.length - 1];
    assert.ok(
      lastBullet.y + 34 < footerCall.y,
      `Expected 6th bullet (${lastBullet.y}) to clear footer (${footerCall.y}) without overlap`,
    );
    setLocale('en');
  } finally {
    globalThis.document = prevDoc;
  }
});

function createFakeSlideReaderDom() {
  const attrs = new Map();
  const listChildren = [];
  const fakeDoc = {
    createElement(tag) {
      return { tagName: tag.toUpperCase(), textContent: '' };
    },
  };
  return {
    readerEl: { hidden: true, dataset: {} },
    toggleEl: {
      attrs,
      setAttribute(name, value) {
        attrs.set(name, String(value));
      },
      getAttribute(name) {
        return attrs.get(name) ?? null;
      },
    },
    bodyEl: { hidden: true },
    counterEl: { textContent: '' },
    summaryTitleEl: { textContent: '' },
    titleEl: { textContent: '' },
    subtitleEl: { textContent: '', hidden: false },
    bulletsEl: {
      ownerDocument: fakeDoc,
      children: listChildren,
      replaceChildren(...nodes) {
        listChildren.splice(0, listChildren.length, ...nodes);
      },
    },
    footerEl: { textContent: '' },
  };
}

test('createPrivateZoneHudController syncs #meeting-slide-reader across enter, toggle, room switch, slide sync, locale refresh, exit, and reset', async () => {
  const { spots } = await import('../shared/navigation.js');
  const { localizeSpot, setLocale, t } = await import('../src/i18n.js');
  const consejo = spots.find((spot) => spot.id === 'meeting-consejo');
  const mirador = spots.find((spot) => spot.id === 'meeting-mirador');
  assert.ok(consejo && mirador);

  const slidesByLocale = {
    en: {
      'meeting-consejo': {
        spotId: 'meeting-consejo',
        index: 0,
        total: 4,
        title: 'CITY OVERVIEW',
        subtitle: 'Land of the Dead Masterplan',
        bullets: ['500m illuminated city', 'Winding alleys & benches'],
        footer: 'SLIDE 1 / 4',
      },
      'meeting-mirador': {
        spotId: 'meeting-mirador',
        index: 2,
        total: 4,
        title: 'FESTIVAL & RESIDENTS',
        subtitle: 'Interactive Street Events',
        bullets: ['Animated skeleton NPCs', 'Live proximity voice'],
        footer: 'SLIDE 3 / 4',
      },
    },
    ko: {
      'meeting-consejo': {
        spotId: 'meeting-consejo',
        index: 0,
        total: 4,
        title: '도시 안내',
        subtitle: '죽은 자들의 땅 마스터플랜',
        bullets: ['500m 야경 도시', '구불구불한 골목길'],
        footer: '슬라이드 1 / 4',
      },
      'meeting-mirador': {
        spotId: 'meeting-mirador',
        index: 2,
        total: 4,
        title: '축제 & 주민',
        subtitle: '인터랙티브 이벤트',
        bullets: ['해골 NPC', '근접 음성 채팅'],
        footer: '슬라이드 3 / 4',
      },
    },
  };

  let activeLocale = 'en';
  const dom = createFakeSlideReaderDom();
  const resetKeys = [];
  const announcer = {
    announcePolite() {},
    resetKey(key) {
      resetKeys.push(key);
    },
  };

  setLocale('en');
  const controller = createPrivateZoneHudController({
    slideReaderEl: dom.readerEl,
    slideToggleEl: dom.toggleEl,
    slideBodyEl: dom.bodyEl,
    slideCounterEl: dom.counterEl,
    slideSummaryTitleEl: dom.summaryTitleEl,
    slideTitleEl: dom.titleEl,
    slideSubtitleEl: dom.subtitleEl,
    slideBulletsEl: dom.bulletsEl,
    slideFooterEl: dom.footerEl,
    getSlide: (spotId) => slidesByLocale[activeLocale][spotId] ?? null,
    announcer,
    t,
    localizeSpot,
    getZones: () => spots,
  });

  // Starts hidden and collapsed.
  assert.equal(dom.readerEl.hidden, true);
  assert.equal(dom.toggleEl.getAttribute('aria-selected'), 'false');
  assert.equal(dom.bodyEl.hidden, true);

  // Entering meeting-consejo reveals and populates transcript while staying collapsed by default.
  controller.sync({ x: consejo.x, north: consejo.north, floor: consejo.floor });
  assert.equal(dom.readerEl.hidden, false);
  assert.equal(dom.readerEl.dataset.spotId, 'meeting-consejo');
  assert.equal(dom.counterEl.textContent, '1 / 4');
  assert.equal(dom.summaryTitleEl.textContent, 'CITY OVERVIEW');
  assert.equal(dom.titleEl.textContent, 'CITY OVERVIEW');
  assert.equal(dom.subtitleEl.textContent, 'Land of the Dead Masterplan');
  assert.deepEqual(
    dom.bulletsEl.children.map((li) => li.textContent),
    ['500m illuminated city', 'Winding alleys & benches'],
  );
  assert.equal(dom.footerEl.textContent, 'SLIDE 1 / 4');
  assert.equal(dom.bodyEl.hidden, true);

  // Expanding tab exposes body and updates aria-selected.
  assert.equal(controller.toggleSlideExpanded(), true);
  assert.equal(dom.toggleEl.getAttribute('aria-selected'), 'true');
  assert.equal(dom.bodyEl.hidden, false);

  // Updating another room's slide does not overwrite the active room's transcript.
  assert.equal(controller.syncSlide('meeting-mirador', slidesByLocale.en['meeting-mirador']), null);
  assert.equal(dom.titleEl.textContent, 'CITY OVERVIEW');

  // Updating the active room's slide updates the transcript DOM.
  controller.syncSlide('meeting-consejo', {
    spotId: 'meeting-consejo',
    index: 1,
    total: 4,
    title: 'TRANVÍA OPERATIONS',
    subtitle: 'Live Trolley Routes',
    bullets: ['Trolley Loop', 'Cable Car 1'],
    footer: 'SLIDE 2 / 4',
  });
  assert.equal(dom.titleEl.textContent, 'TRANVÍA OPERATIONS');
  assert.equal(dom.counterEl.textContent, '2 / 4');
  assert.deepEqual(
    dom.bulletsEl.children.map((li) => li.textContent),
    ['Trolley Loop', 'Cable Car 1'],
  );

  // Locale refresh updates transcript text to Korean.
  activeLocale = 'ko';
  setLocale('ko');
  controller.refreshLocale();
  assert.equal(dom.titleEl.textContent, '도시 안내');
  assert.equal(dom.subtitleEl.textContent, '죽은 자들의 땅 마스터플랜');
  assert.equal(dom.footerEl.textContent, '슬라이드 1 / 4');
  assert.deepEqual(
    dom.bulletsEl.children.map((li) => li.textContent),
    ['500m 야경 도시', '구불구불한 골목길'],
  );

  // Switching to meeting-mirador loads mirador's slide.
  controller.sync({ x: mirador.x, north: mirador.north, floor: mirador.floor });
  assert.equal(dom.readerEl.dataset.spotId, 'meeting-mirador');
  assert.equal(dom.titleEl.textContent, '축제 & 주민');
  assert.equal(dom.footerEl.textContent, '슬라이드 3 / 4');

  // Leaving meeting room hides, collapses, and clears the transcript.
  controller.sync({ x: 0, north: 74, floor: 0.9 });
  assert.equal(dom.readerEl.hidden, true);
  assert.equal(dom.bodyEl.hidden, true);
  assert.equal(dom.toggleEl.getAttribute('aria-selected'), 'false');
  assert.equal(dom.titleEl.textContent, '');
  assert.equal(dom.bulletsEl.children.length, 0);

  // Re-entering and resetting clears state and resets meeting slide announcer key.
  controller.sync({ x: consejo.x, north: consejo.north, floor: consejo.floor });
  controller.reset();
  assert.equal(dom.readerEl.hidden, true);
  assert.ok(resetKeys.includes(MEETING_SLIDE_ANNOUNCE_KEY));
  setLocale('en');
});

test('applyMeetingSlidePacket updates transcript silently under quietMode and blocked presenters, and announces full slide politely when allowed', async () => {
  const { createAnnouncer } = await import('../src/announcer.js');
  const { setLocale, t } = await import('../src/i18n.js');
  setLocale('en');

  const spot = {
    id: 'meeting-consejo',
    kind: 'meeting',
    x: 20,
    north: -10,
    floor: 0,
    radius: 6,
  };
  const makeWorld = () => ({
    setMeetingSlide(spotId, slideIndex) {
      return {
        spotId,
        index: slideIndex,
        total: 4,
        title: `Slide ${slideIndex + 1} Title`,
        subtitle: `Subtitle ${slideIndex + 1}`,
        bullets: [`First bullet ${slideIndex + 1}`, `Second bullet ${slideIndex + 1}`],
        footer: `SLIDE ${slideIndex + 1} / 4`,
      };
    },
    celebrate() {},
  });

  // 1. Nearby non-quiet visitor gets visual toast (announce: false), full polite announcement, and transcript update.
  const politeEl = { textContent: '' };
  let scheduled = [];
  const canceled = [];
  let nextFrameId = 1;
  const announcer = createAnnouncer({
    politeEl,
    scheduleFrame(fn) {
      const id = nextFrameId++;
      scheduled.push({ id, fn });
      return id;
    },
    cancelFrame(id) {
      canceled.push(id);
      scheduled = scheduled.filter((item) => item.id !== id);
    },
  });

  const syncedSlides = [];
  const toastCalls = [];
  const handled = applyMeetingSlidePacket(
    {
      spotId: 'meeting-consejo',
      slideIndex: 1,
      presenterId: 'presenter-1',
      presenterName: 'Mateo',
    },
    {
      spots: [spot],
      self: { id: 'listener-1', name: 'Elena', x: 20, north: -10, floor: 0 },
      quietMode: false,
      world: makeWorld(),
      showToast: (title, detail, opts) => toastCalls.push({ title, detail, opts }),
      announcer,
      onSlideUpdated: (slide) => syncedSlides.push(slide),
      t,
    },
  );
  assert.equal(handled, true);
  assert.equal(syncedSlides.length, 1);
  assert.equal(syncedSlides[0].title, 'Slide 2 Title');
  assert.equal(toastCalls.length, 1);
  assert.equal(toastCalls[0].opts?.announce, false);

  // Rapid second slide cancels the first pending frame cleanly.
  applyMeetingSlidePacket(
    {
      spotId: 'meeting-consejo',
      slideIndex: 2,
      presenterId: 'presenter-1',
      presenterName: 'Mateo',
    },
    {
      spots: [spot],
      self: { id: 'listener-1', name: 'Elena', x: 20, north: -10, floor: 0 },
      quietMode: false,
      world: makeWorld(),
      showToast: (title, detail, opts) => toastCalls.push({ title, detail, opts }),
      announcer,
      onSlideUpdated: (slide) => syncedSlides.push(slide),
      t,
    },
  );
  assert.equal(canceled.length, 1);
  assert.equal(scheduled.length, 1);
  scheduled[0].fn();
  assert.match(politeEl.textContent, /Mateo/);
  assert.match(politeEl.textContent, /Slide 3 Title/);
  assert.match(politeEl.textContent, /Subtitle 3/);
  assert.match(politeEl.textContent, /First bullet 3/);
  assert.match(politeEl.textContent, /Second bullet 3/);

  // 2. Quiet mode suppresses toast and polite live announcement, but still calls onSlideUpdated silently.
  const quietSynced = [];
  const quietToasts = [];
  const quietAnnounces = [];
  applyMeetingSlidePacket(
    {
      spotId: 'meeting-consejo',
      slideIndex: 3,
      presenterId: 'presenter-1',
      presenterName: 'Mateo',
    },
    {
      spots: [spot],
      self: { id: 'listener-1', name: 'Elena', x: 20, north: -10, floor: 0 },
      quietMode: true,
      world: makeWorld(),
      showToast: (...args) => quietToasts.push(args),
      announcer: {
        announcePolite(msg) {
          quietAnnounces.push(msg);
        },
      },
      onSlideUpdated: (slide) => quietSynced.push(slide),
      t,
    },
  );
  assert.equal(quietSynced.length, 1);
  assert.equal(quietSynced[0].index, 3);
  assert.equal(quietToasts.length, 0);
  assert.equal(quietAnnounces.length, 0);

  // 3. Blocked presenter suppresses toast and polite live announcement, but still calls onSlideUpdated silently.
  const blockedSynced = [];
  const blockedToasts = [];
  const blockedAnnounces = [];
  applyMeetingSlidePacket(
    {
      spotId: 'meeting-consejo',
      slideIndex: 0,
      presenterId: 'presenter-1',
      presenterName: 'Mateo',
    },
    {
      spots: [spot],
      self: { id: 'listener-1', name: 'Elena', x: 20, north: -10, floor: 0 },
      blockedPeers: new Set(['presenter-1']),
      quietMode: false,
      world: makeWorld(),
      showToast: (...args) => blockedToasts.push(args),
      announcer: {
        announcePolite(msg) {
          blockedAnnounces.push(msg);
        },
      },
      onSlideUpdated: (slide) => blockedSynced.push(slide),
      t,
    },
  );
  assert.equal(blockedSynced.length, 1);
  assert.equal(blockedSynced[0].index, 0);
  assert.equal(blockedToasts.length, 0);
  assert.equal(blockedAnnounces.length, 0);

  // Direct formatting helper supports Korean locale without presenter.
  setLocale('ko');
  const koText = formatMeetingSlideAnnouncement(
    {
      index: 0,
      total: 4,
      title: '도시 안내',
      subtitle: '마스터플랜',
      bullets: ['항목 하나', '항목 둘'],
    },
    { t },
  );
  assert.match(koText, /슬라이드 1 \/ 4/);
  assert.match(koText, /도시 안내/);
  assert.match(koText, /마스터플랜/);
  assert.match(koText, /항목 하나/);
  setLocale('en');
});

test('hud-shell.js exposes #meeting-slide-reader region with disclosure and slide navigation controls', async () => {
  const hudShell = await readFile(new URL('../src/hud-meeting-reader.js', import.meta.url), 'utf8');
  const readerTag = hudShell.match(/<div\b[^>]*id="meeting-slide-reader"[^>]*>/);
  assert.ok(readerTag, 'Expected #meeting-slide-reader in src/hud-shell.js');
  assert.match(readerTag[0], /\brole="region"/);
  assert.match(readerTag[0], /\bclass="[^"]*\bplaque\b[^"]*"/);
  assert.match(readerTag[0], /\bhidden\b/);
  assert.match(hudShell, /id="meeting-drawer-tabs"[^>]*role="tablist"/);
  assert.match(hudShell, /id="meeting-slide-toggle"[^>]*role="tab"[^>]*aria-selected="false"/);
  assert.match(hudShell, /id="meeting-slide-body"[^>]*role="tabpanel"[^>]*hidden/);
  assert.match(hudShell, /id="meeting-slide-prev"/);
  assert.match(hudShell, /id="meeting-slide-next"/);
  assert.match(hudShell, /<ul id="meeting-slide-bullets"/);
  assert.doesNotMatch(hudShell, /class="meeting-slide-presenter-bar/);
});

test('createPrivateZoneHudController avoids slide DOM writes and preserves <li> node identity on steady-state sync', async () => {
  const { spots } = await import('../shared/navigation.js');
  const { localizeSpot, setLocale, t } = await import('../src/i18n.js');
  const consejo = spots.find((spot) => spot.id === 'meeting-consejo');
  assert.ok(consejo);

  let domWrites = 0;
  let createElementCalls = 0;
  let replaceChildrenCalls = 0;

  function createTrackedTextEl() {
    let text = '';
    let isHidden = false;
    return {
      get textContent() {
        return text;
      },
      set textContent(value) {
        domWrites += 1;
        text = value;
      },
      get hidden() {
        return isHidden;
      },
      set hidden(value) {
        domWrites += 1;
        isHidden = value;
      },
    };
  }

  const attrs = new Map();
  const listChildren = [];
  let readerHidden = true;
  const datasetBacking = {};
  const readerDataset = new Proxy(datasetBacking, {
    set(target, prop, value) {
      domWrites += 1;
      target[prop] = value;
      return true;
    },
    deleteProperty(target, prop) {
      domWrites += 1;
      return delete target[prop];
    },
  });
  let bodyHidden = true;
  let bulletsText = '';

  const dom = {
    readerEl: {
      get hidden() {
        return readerHidden;
      },
      set hidden(value) {
        domWrites += 1;
        readerHidden = value;
      },
      dataset: readerDataset,
    },
    toggleEl: {
      setAttribute(name, value) {
        domWrites += 1;
        attrs.set(name, String(value));
      },
      getAttribute(name) {
        return attrs.get(name) ?? null;
      },
    },
    bodyEl: {
      get hidden() {
        return bodyHidden;
      },
      set hidden(value) {
        domWrites += 1;
        bodyHidden = value;
      },
    },
    counterEl: createTrackedTextEl(),
    summaryTitleEl: createTrackedTextEl(),
    titleEl: createTrackedTextEl(),
    subtitleEl: createTrackedTextEl(),
    bulletsEl: {
      ownerDocument: {
        createElement(tag) {
          createElementCalls += 1;
          return { tagName: tag.toUpperCase(), textContent: '' };
        },
      },
      children: listChildren,
      get textContent() {
        return bulletsText;
      },
      set textContent(value) {
        domWrites += 1;
        bulletsText = value;
      },
      replaceChildren(...nodes) {
        replaceChildrenCalls += 1;
        domWrites += 1;
        listChildren.splice(0, listChildren.length, ...nodes);
      },
    },
    footerEl: createTrackedTextEl(),
  };

  let activeSlide = {
    spotId: 'meeting-consejo',
    index: 0,
    total: 4,
    title: 'CITY OVERVIEW',
    subtitle: 'Land of the Dead Masterplan',
    bullets: ['500m illuminated city', 'Winding alleys & benches', 'Plaza central', 'Vista norte'],
    footer: 'SLIDE 1 / 4',
  };

  setLocale('en');
  const controller = createPrivateZoneHudController({
    slideReaderEl: dom.readerEl,
    slideToggleEl: dom.toggleEl,
    slideBodyEl: dom.bodyEl,
    slideCounterEl: dom.counterEl,
    slideSummaryTitleEl: dom.summaryTitleEl,
    slideTitleEl: dom.titleEl,
    slideSubtitleEl: dom.subtitleEl,
    slideBulletsEl: dom.bulletsEl,
    slideFooterEl: dom.footerEl,
    getSlide: (spotId) => (spotId === 'meeting-consejo' ? activeSlide : null),
    t,
    localizeSpot,
  });

  // Initial open-area sync renders once; subsequent 180 steady-state open-area ticks perform 0 mutations.
  const openPos = { x: 0, north: 74, floor: 0.9 };
  controller.sync(openPos);
  domWrites = 0;
  createElementCalls = 0;
  replaceChildrenCalls = 0;
  for (let i = 0; i < 180; i += 1) {
    const res = controller.sync({ x: openPos.x + (i % 4) * 0.1, north: openPos.north, floor: 0.9 });
    assert.equal(res.changed, false);
  }
  assert.equal(domWrites, 0);
  assert.equal(createElementCalls, 0);
  assert.equal(replaceChildrenCalls, 0);

  // Entering meeting-consejo renders the slide once and creates the 4 bullet <li> nodes.
  controller.sync({ x: consejo.x, north: consejo.north, floor: consejo.floor });
  assert.equal(dom.bulletsEl.children.length, 4);
  assert.equal(createElementCalls, 4);
  assert.equal(replaceChildrenCalls, 1);
  const initialBulletNodes = [...dom.bulletsEl.children];

  // 180 steady-state movement ticks inside meeting-consejo perform 0 mutations and keep the exact <li> nodes.
  domWrites = 0;
  createElementCalls = 0;
  replaceChildrenCalls = 0;
  for (let i = 0; i < 180; i += 1) {
    const res = controller.sync({
      x: consejo.x + ((i % 7) - 3) * 0.25,
      north: consejo.north,
      floor: consejo.floor,
    });
    assert.equal(res.changed, false);
  }
  assert.equal(domWrites, 0, 'steady-state sync inside meeting-consejo must perform 0 DOM writes');
  assert.equal(
    createElementCalls,
    0,
    'steady-state sync inside meeting-consejo must allocate 0 <li> nodes',
  );
  assert.equal(
    replaceChildrenCalls,
    0,
    'steady-state sync inside meeting-consejo must perform 0 replaceChildren calls',
  );
  assert.equal(dom.bulletsEl.children.length, initialBulletNodes.length);
  for (let i = 0; i < initialBulletNodes.length; i += 1) {
    assert.strictEqual(
      dom.bulletsEl.children[i],
      initialBulletNodes[i],
      'existing <li> node reference must be preserved across unchanged sync ticks',
    );
  }

  // Explicit syncSlide still updates slide content and replaces <li> nodes when slide changes.
  activeSlide = {
    spotId: 'meeting-consejo',
    index: 1,
    total: 4,
    title: 'TRANVÍA OPERATIONS',
    subtitle: 'Live Trolley Routes',
    bullets: ['Trolley Loop', 'Cable Car 1'],
    footer: 'SLIDE 2 / 4',
  };
  controller.syncSlide('meeting-consejo', activeSlide);
  assert.equal(dom.titleEl.textContent, 'TRANVÍA OPERATIONS');
  assert.equal(createElementCalls, 2);
  assert.equal(replaceChildrenCalls, 1);
  assert.deepEqual(
    dom.bulletsEl.children.map((li) => li.textContent),
    ['Trolley Loop', 'Cable Car 1'],
  );
});

test('hud-shell.js and hud-shell.css make #meeting-slide-body and #hud-stack keyboard-focusable scrollable regions', async () => {
  const [hudShellBase, meetingReader, hudCss, meetingCss] = await Promise.all([
    readFile(new URL('../src/hud-shell.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/hud-meeting-reader.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/hud-shell.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/hud-meeting-reader.css', import.meta.url), 'utf8'),
  ]);
  const hudShell = `${hudShellBase}\n${meetingReader}`;

  const slideBodyTag = hudShell.match(/<div\b[^>]*id="meeting-slide-body"[^>]*>/);
  assert.ok(slideBodyTag, 'Expected #meeting-slide-body in src/hud-shell.js');
  assert.match(slideBodyTag[0], /\btabindex="0"/);
  assert.match(slideBodyTag[0], /\brole="tabpanel"/);
  assert.match(slideBodyTag[0], /\baria-labelledby="meeting-slide-toggle"/);

  const hudStackTag = hudShell.match(/<div\b[^>]*id="hud-stack"[^>]*>/);
  assert.ok(hudStackTag, 'Expected #hud-stack in src/hud-shell.js');
  assert.match(hudStackTag[0], /\bclass="[^"]*\bhud-stack\b[^"]*"/);
  assert.match(hudStackTag[0], /\brole="region"/);
  assert.match(hudStackTag[0], /\baria-label="Status notices"/);
  assert.match(hudStackTag[0], /\bdata-i18n-aria-label="hud\.stackAria"/);
  assert.doesNotMatch(
    hudStackTag[0],
    /\btabindex=/,
    '#hud-stack tabindex should be managed conditionally when overflowing',
  );

  assert.match(
    meetingCss,
    /#meeting-slide-body:focus-visible\s*\{[^}]*outline:\s*2px solid #ffcf87;[^}]*outline-offset:\s*-2px;/,
    'Expected :focus-visible outline rule for #meeting-slide-body in src/hud-meeting-reader.css',
  );
  assert.match(
    hudCss,
    /#hud-stack:focus-visible,\s*#chat-log:focus-visible\s*\{[^}]*outline:\s*2px solid #ffcf87;[^}]*outline-offset:\s*-2px;/,
    'Expected shared :focus-visible outline rule for #hud-stack and #chat-log in src/hud-shell.css',
  );

  const { setLocale, t } = await import('../src/i18n.js');
  setLocale('en');
  assert.equal(t('hud.stackAria'), 'Status notices');
  setLocale('ko');
  assert.equal(t('hud.stackAria'), '상태 알림');
  setLocale('en');
});

test('shouldIgnoreWorldWheelTarget excludes #meeting-slide-body and overflowing #hud-stack from world wheel zoom', async () => {
  const { shouldIgnoreWorldWheelTarget } = await import('../src/hud-session.js');

  const slideChild = { id: 'slide-child' };
  const stackChild = { id: 'stack-child' };
  const chatChild = { id: 'chat-child' };
  const outsideNode = { id: 'canvas' };

  const chatLog = { contains: (node) => node === chatLog || node === chatChild };
  const chatMentionPopover = { contains: () => false };
  const meetingSlideBody = {
    hidden: false,
    contains: (node) => node === meetingSlideBody || node === slideChild,
  };
  const hudStack = {
    scrollHeight: 160,
    clientHeight: 160,
    contains: (node) =>
      node === hudStack || node === stackChild || node === meetingSlideBody || node === slideChild,
  };

  assert.equal(
    shouldIgnoreWorldWheelTarget(slideChild, {
      chatLog,
      chatMentionPopover,
      meetingSlideBody,
      hudStack,
    }),
    true,
    'Wheel inside visible #meeting-slide-body must not trigger world zoom',
  );
  assert.equal(
    shouldIgnoreWorldWheelTarget(stackChild, {
      chatLog,
      chatMentionPopover,
      meetingSlideBody,
      hudStack,
    }),
    false,
    'Wheel inside non-overflowing #hud-stack should still allow world zoom',
  );

  hudStack.scrollHeight = 240;
  assert.equal(
    shouldIgnoreWorldWheelTarget(stackChild, {
      chatLog,
      chatMentionPopover,
      meetingSlideBody,
      hudStack,
    }),
    true,
    'Wheel inside overflowing #hud-stack must not trigger world zoom',
  );

  assert.equal(
    shouldIgnoreWorldWheelTarget(chatChild, {
      chatLog,
      chatMentionPopover,
      meetingSlideBody,
      hudStack,
    }),
    true,
  );
  assert.equal(
    shouldIgnoreWorldWheelTarget(outsideNode, {
      chatLog,
      chatMentionPopover,
      meetingSlideBody,
      hudStack,
    }),
    false,
  );
});

test('shouldIgnoreWorldWheelTarget reuses cached isHudStackScrollable without reading layout geometry', async () => {
  const { shouldIgnoreWorldWheelTarget } = await import('../src/hud-session.js');

  const stackChild = { id: 'stack-child' };
  const outsideNode = { id: 'canvas' };
  let scrollHeightReads = 0;
  let clientHeightReads = 0;
  let scrollHeight = 240;
  const clientHeight = 160;
  const hudStack = {
    get scrollHeight() {
      scrollHeightReads += 1;
      return scrollHeight;
    },
    get clientHeight() {
      clientHeightReads += 1;
      return clientHeight;
    },
    contains: (node) => node === hudStack || node === stackChild,
  };

  let cachedScrollable = false;
  assert.equal(
    shouldIgnoreWorldWheelTarget(stackChild, {
      hudStack,
      isHudStackScrollable: () => cachedScrollable,
    }),
    false,
    'Cached non-scrollable getter should allow world zoom without reading layout',
  );
  cachedScrollable = true;
  assert.equal(
    shouldIgnoreWorldWheelTarget(stackChild, {
      hudStack,
      isHudStackScrollable: () => cachedScrollable,
    }),
    true,
    'Cached scrollable getter should suppress world zoom without reading layout',
  );
  assert.equal(
    shouldIgnoreWorldWheelTarget(stackChild, {
      hudStack,
      isHudStackScrollable: true,
    }),
    true,
    'Boolean true isHudStackScrollable should suppress world zoom without reading layout',
  );
  assert.equal(
    shouldIgnoreWorldWheelTarget(stackChild, {
      hudStack,
      isHudStackScrollable: false,
    }),
    false,
    'Boolean false isHudStackScrollable should allow world zoom without reading layout',
  );
  assert.equal(
    shouldIgnoreWorldWheelTarget(outsideNode, {
      hudStack,
      isHudStackScrollable: () => true,
    }),
    false,
  );
  assert.equal(scrollHeightReads, 0, 'Expected zero scrollHeight reads when cached state is given');
  assert.equal(clientHeightReads, 0, 'Expected zero clientHeight reads when cached state is given');

  // Omitting isHudStackScrollable falls back to direct geometry check.
  scrollHeight = 240;
  assert.equal(shouldIgnoreWorldWheelTarget(stackChild, { hudStack }), true);
  assert.equal(scrollHeightReads, 1);
  assert.equal(clientHeightReads, 1);
});

test('observeScrollableFocusability uses ResizeObserver + rAF coalescing, caches scrollability, preserves focus until blur (WCAG F55), and cleans up', async () => {
  const { observeScrollableFocusability } = await import('../src/hud-session.js');

  const attrs = new Map();
  const listeners = new Map();
  const fakeDoc = { activeElement: null };
  const childA = { id: 'wayfinding-pill' };
  const childB = { id: 'active-speaker-pill' };
  let scrollHeight = 120;
  let clientHeight = 120;
  let layoutReadCount = 0;
  const fakeStack = {
    children: [childA, childB],
    get scrollHeight() {
      layoutReadCount += 1;
      return scrollHeight;
    },
    get clientHeight() {
      layoutReadCount += 1;
      return clientHeight;
    },
    ownerDocument: fakeDoc,
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    hasAttribute(name) {
      return attrs.has(name);
    },
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    removeAttribute(name) {
      attrs.delete(name);
    },
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    removeEventListener(type, fn) {
      if (listeners.get(type) === fn) listeners.delete(type);
    },
  };

  let resizeCb = null;
  const observedTargets = [];
  let resizeDisconnected = false;
  class FakeResizeObserver {
    constructor(cb) {
      resizeCb = cb;
    }
    observe(target) {
      observedTargets.push(target);
    }
    disconnect() {
      resizeDisconnected = true;
    }
  }

  let nextFrameId = 1;
  const queuedFrames = new Map();
  const cancelledFrames = [];
  const fakeRaf = (cb) => {
    const id = nextFrameId++;
    queuedFrames.set(id, cb);
    return id;
  };
  const fakeCancelRaf = (id) => {
    cancelledFrames.push(id);
    queuedFrames.delete(id);
  };
  const flushFrames = () => {
    const callbacks = Array.from(queuedFrames.values());
    queuedFrames.clear();
    for (const cb of callbacks) cb();
  };

  const observer = observeScrollableFocusability(fakeStack, {
    doc: fakeDoc,
    ResizeObserverCtor: FakeResizeObserver,
    requestAnimationFrameFn: fakeRaf,
    cancelAnimationFrameFn: fakeCancelRaf,
  });

  // Observes #hud-stack and its direct child widgets.
  assert.deepEqual(observedTargets, [fakeStack, childA, childB]);

  // Initial non-overflowing state has no tabindex and cached isScrollable() is false.
  assert.equal(fakeStack.hasAttribute('tabindex'), false);
  assert.equal(observer.isScrollable(), false);
  assert.equal(layoutReadCount, 2, 'Expected exactly one initial scrollHeight/clientHeight read');

  // Burst of ResizeObserver notifications coalesces into a single rAF callback.
  layoutReadCount = 0;
  scrollHeight = 220;
  clientHeight = 140;
  resizeCb();
  resizeCb();
  resizeCb();
  assert.equal(queuedFrames.size, 1, 'Expected multiple resize events to coalesce into one rAF');
  assert.equal(layoutReadCount, 0, 'Expected no synchronous layout reads before animation frame');
  flushFrames();
  assert.equal(layoutReadCount, 2, 'Expected a single sync read when the coalesced frame runs');
  assert.equal(fakeStack.getAttribute('tabindex'), '0');
  assert.equal(observer.isScrollable(), true);

  // If overflow shrinks while #hud-stack has focus, keep tabindex="0" until blur while updating cached state.
  fakeDoc.activeElement = fakeStack;
  scrollHeight = 140;
  resizeCb();
  flushFrames();
  assert.equal(
    fakeStack.getAttribute('tabindex'),
    '0',
    'Must not strip tabindex while #hud-stack holds focus',
  );
  assert.equal(observer.isScrollable(), false);

  // Once focus leaves (#hud-stack blurs), tabindex is removed.
  fakeDoc.activeElement = null;
  listeners.get('blur')();
  assert.equal(fakeStack.hasAttribute('tabindex'), false);
  assert.equal(observer.isScrollable(), false);

  // Overflow again re-adds tabindex="0", then shrinking unfocused removes it immediately on frame flush.
  scrollHeight = 260;
  resizeCb();
  flushFrames();
  assert.equal(fakeStack.getAttribute('tabindex'), '0');
  assert.equal(observer.isScrollable(), true);

  scrollHeight = 141; // exactly clientHeight + 1 (not > clientHeight + 1)
  resizeCb();
  flushFrames();
  assert.equal(fakeStack.hasAttribute('tabindex'), false);
  assert.equal(observer.isScrollable(), false);

  // Pending animation frame is cancelled on disconnect(), and observer/listeners are torn down.
  scrollHeight = 260;
  resizeCb();
  assert.equal(queuedFrames.size, 1);
  const pendingId = Array.from(queuedFrames.keys())[0];
  observer.disconnect();
  assert.deepEqual(cancelledFrames, [pendingId]);
  assert.equal(queuedFrames.size, 0);
  assert.equal(resizeDisconnected, true);
  assert.equal(listeners.has('blur'), false);

  // Fallback when ResizeObserver and requestAnimationFrame are unavailable works synchronously without throwing.
  scrollHeight = 260;
  const fallbackObserver = observeScrollableFocusability(fakeStack, {
    doc: fakeDoc,
    ResizeObserverCtor: null,
    requestAnimationFrameFn: null,
    cancelAnimationFrameFn: null,
  });
  assert.equal(fallbackObserver.isScrollable(), true);
  assert.equal(fakeStack.getAttribute('tabindex'), '0');
  scrollHeight = 120;
  assert.equal(fallbackObserver.sync(), false);
  assert.equal(fallbackObserver.isScrollable(), false);
  assert.equal(fakeStack.hasAttribute('tabindex'), false);
  fallbackObserver.disconnect();
});

test('hud-session.js wires hudStackScrollObserver cached scrollability and pagehide/dispose teardown', async () => {
  const hudSession = await readFile(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  assert.match(
    hudSession,
    /const hudStackScrollObserver = observeScrollableFocusability\(hudStack\);/,
  );
  assert.match(
    hudSession,
    /window\.addEventListener\('pagehide',\s*cleanupHudStackScrollObserver\)/,
  );
  assert.match(
    hudSession,
    /shouldIgnoreWorldWheelTarget\(event\.target,\s*\{\s*meetingSlideBody:\s*meetingRuntime\?\.getSlideBodyEl\?\.\(\)\s*\?\?\s*null,\s*meetingTimerBody:\s*meetingRuntime\?\.getTimerBodyEl\?\.\(\)\s*\?\?\s*null,\s*meetingPollBody:\s*meetingRuntime\?\.getPollBodyEl\?\.\(\)\s*\?\?\s*null,\s*hudStack,\s*isHudStackScrollable:\s*hudStackScrollObserver\.isScrollable,\s*\}\)/,
  );
  assert.match(hudSession, /dispose\(\)\s*\{[^}]*cleanupHudStackScrollObserver\(\);[^}]*\}/);
  assert.doesNotMatch(
    hudSession,
    /function observeScrollableFocusability[\s\S]*?MutationObserver/,
    'observeScrollableFocusability must not attach a MutationObserver',
  );
});

test('hud-shell.js and hud-session.js wire presenter lock controls, welcome hydration, and E-prompt gating', async () => {
  const hudShell = await readFile(new URL('../src/hud-meeting-reader.js', import.meta.url), 'utf8');
  const hudSession = await readFile(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const meetingRuntime = await readFile(
    new URL('../src/hud-meeting-runtime.js', import.meta.url),
    'utf8',
  );
  assert.match(hudShell, /id="meeting-slide-presenter-badge"[^>]*hidden/);
  assert.match(hudShell, /id="meeting-slide-lock-toggle"[^>]*aria-pressed="false"/);
  assert.match(hudSession, /meetingPresenters:\s*packet\.meetingPresenters/);
  assert.match(meetingRuntime, /hydratePresenters\(snapshot\.meetingPresenters\)/);
  assert.match(
    meetingRuntime,
    /case 'meeting_presenter':[\s\S]*?applyMeetingPresenterPacket\(packet,/,
  );
  assert.match(hudSession, /if \(isMeetingSlideLockedByOther\(spot\.id\)\) continue;/);
  assert.match(meetingRuntime, /if \(isSlideLockedByOther\(spotId\)\) return;/);
});

test('createPrivateZoneHudController renders presenter badge, lock toggle, disabled nav buttons, and locale refresh', async () => {
  const { spots } = await import('../shared/navigation.js');
  const { localizeSpot, setLocale, t } = await import('../src/i18n.js');
  const { MEETING_PRESENTER_ANNOUNCE_KEY } = await import('../src/hud-meeting-runtime.js');
  const consejo = spots.find((spot) => spot.id === 'meeting-consejo');
  assert.ok(consejo);

  const dom = createFakeSlideReaderDom();
  const lockAttrs = new Map();
  const presenterBadgeEl = { hidden: true, textContent: '', dataset: {} };
  const lockToggleEl = {
    hidden: false,
    disabled: false,
    textContent: '',
    setAttribute(name, value) {
      lockAttrs.set(name, String(value));
    },
    getAttribute(name) {
      return lockAttrs.get(name) ?? null;
    },
  };
  const prevEl = { disabled: false };
  const nextEl = { disabled: false };

  const presenterMap = new Map();
  const resetKeys = [];
  const announcer = {
    announcePolite() {},
    resetKey(key) {
      resetKeys.push(key);
    },
  };

  setLocale('en');
  const controller = createPrivateZoneHudController({
    slideReaderEl: dom.readerEl,
    slideToggleEl: dom.toggleEl,
    slideBodyEl: dom.bodyEl,
    slideCounterEl: dom.counterEl,
    slideSummaryTitleEl: dom.summaryTitleEl,
    slideTitleEl: dom.titleEl,
    slideSubtitleEl: dom.subtitleEl,
    slideBulletsEl: dom.bulletsEl,
    slideFooterEl: dom.footerEl,
    slidePresenterBadgeEl: presenterBadgeEl,
    slideLockToggleEl: lockToggleEl,
    slidePrevEl: prevEl,
    slideNextEl: nextEl,
    getSlide: (spotId) =>
      spotId === 'meeting-consejo'
        ? {
            spotId: 'meeting-consejo',
            index: 0,
            total: 4,
            title: 'CITY OVERVIEW',
            subtitle: 'Masterplan',
            bullets: ['Item one'],
            footer: 'SLIDE 1 / 4',
          }
        : null,
    getPresenter: (spotId) => presenterMap.get(spotId) ?? null,
    getSelfId: () => 'self-1',
    announcer,
    t,
    localizeSpot,
    getZones: () => spots,
  });

  // Entering unlocked meeting room: badge hidden, claim toggle visible, prev/next enabled.
  controller.sync({ x: consejo.x, north: consejo.north, floor: consejo.floor });
  assert.equal(presenterBadgeEl.hidden, true);
  assert.equal(lockToggleEl.hidden, false);
  assert.equal(lockToggleEl.disabled, false);
  assert.equal(lockToggleEl.textContent, 'Lock');
  assert.equal(lockToggleEl.getAttribute('aria-label'), 'Lock presenter controls');
  assert.equal(lockToggleEl.getAttribute('aria-pressed'), 'false');
  assert.equal(prevEl.disabled, false);
  assert.equal(nextEl.disabled, false);
  const initialBullets = [...dom.bulletsEl.children];

  // Syncing presenter for another room is a no-op.
  assert.equal(controller.syncPresenter('meeting-mirador'), false);

  // Locking by self shows self badge, switches toggle to Unlock, keeps prev/next enabled, preserves bullet nodes.
  presenterMap.set('meeting-consejo', { presenterId: 'self-1', presenterName: 'Luna' });
  assert.equal(controller.syncPresenter('meeting-consejo'), true);
  assert.equal(presenterBadgeEl.hidden, false);
  assert.equal(presenterBadgeEl.textContent, 'Presenting');
  assert.equal(presenterBadgeEl.dataset.state, 'self');
  assert.equal(lockToggleEl.hidden, false);
  assert.equal(lockToggleEl.textContent, 'Unlock');
  assert.equal(lockToggleEl.getAttribute('aria-label'), 'Unlock presenter controls');
  assert.equal(lockToggleEl.getAttribute('aria-pressed'), 'true');
  assert.equal(prevEl.disabled, false);
  assert.equal(nextEl.disabled, false);
  assert.strictEqual(dom.bulletsEl.children[0], initialBullets[0]);

  // Locking by another visitor shows presenter name badge, hides lock toggle, and disables prev/next.
  presenterMap.set('meeting-consejo', { presenterId: 'other-2', presenterName: 'Mateo' });
  assert.equal(controller.syncPresenter('meeting-consejo'), true);
  assert.equal(presenterBadgeEl.hidden, false);
  assert.equal(presenterBadgeEl.textContent, 'Presenter: Mateo');
  assert.equal(presenterBadgeEl.dataset.state, 'other');
  assert.equal(lockToggleEl.hidden, true);
  assert.equal(lockToggleEl.disabled, true);
  assert.equal(prevEl.disabled, true);
  assert.equal(nextEl.disabled, true);

  // Locale refresh updates badge to Korean.
  setLocale('ko');
  controller.refreshLocale();
  assert.equal(presenterBadgeEl.textContent, '발표자: Mateo');

  // Releasing lock re-enables prev/next and shows Korean claim button.
  presenterMap.delete('meeting-consejo');
  controller.syncPresenter('meeting-consejo');
  assert.equal(presenterBadgeEl.hidden, true);
  assert.equal(lockToggleEl.hidden, false);
  assert.equal(lockToggleEl.textContent, '잠금');
  assert.equal(lockToggleEl.getAttribute('aria-label'), '발표자 제어 잠금');
  assert.equal(prevEl.disabled, false);
  assert.equal(nextEl.disabled, false);

  // Reset clears presenter UI and resets presenter announcement key.
  controller.reset();
  assert.equal(presenterBadgeEl.hidden, true);
  assert.equal(lockToggleEl.hidden, true);
  assert.ok(resetKeys.includes(MEETING_PRESENTER_ANNOUNCE_KEY));
  setLocale('en');
});

test('applyMeetingPresenterPacket updates presenter map, invokes callback, and announces nearby lock changes', async () => {
  const { spots } = await import('../shared/navigation.js');
  const { setLocale, t } = await import('../src/i18n.js');
  const { applyMeetingPresenterPacket } = await import('../src/hud-meeting-runtime.js');
  const consejo = spots.find((spot) => spot.id === 'meeting-consejo');
  assert.ok(consejo);

  setLocale('en');
  const meetingPresenters = new Map();
  const announcements = [];
  const updates = [];
  const announcer = {
    announcePolite(message, opts) {
      announcements.push({ message, opts });
    },
  };

  // Invalid or non-meeting spotId is ignored.
  assert.equal(
    applyMeetingPresenterPacket({ spotId: 'unknown' }, { spots, meetingPresenters }),
    false,
  );
  assert.equal(meetingPresenters.size, 0);

  // Claim packet updates map, invokes callback, and announces to nearby non-quiet visitor.
  const applied = applyMeetingPresenterPacket(
    { spotId: 'meeting-consejo', presenterId: 'p-2', presenterName: 'Mateo' },
    {
      spots,
      self: { id: 'p-1', x: consejo.x, north: consejo.north, floor: consejo.floor },
      meetingPresenters,
      announcer,
      onPresenterUpdated: (lock, spot) => updates.push({ lock, spotId: spot.id }),
      t,
    },
  );
  assert.equal(applied, true);
  assert.deepEqual(meetingPresenters.get('meeting-consejo'), {
    presenterId: 'p-2',
    presenterName: 'Mateo',
  });
  assert.equal(updates.length, 1);
  assert.equal(announcements.length, 1);
  assert.match(announcements[0].message, /Mateo locked presenter controls/);

  // Release packet clears map and announces unlocked state.
  applyMeetingPresenterPacket(
    { spotId: 'meeting-consejo', presenterId: null, presenterName: null },
    {
      spots,
      self: { id: 'p-1', x: consejo.x, north: consejo.north, floor: consejo.floor },
      meetingPresenters,
      announcer,
      onPresenterUpdated: (lock, spot) => updates.push({ lock, spotId: spot.id }),
      t,
    },
  );
  assert.equal(meetingPresenters.has('meeting-consejo'), false);
  assert.equal(updates.length, 2);
  assert.equal(updates[1].lock, null);
  assert.equal(announcements.length, 2);
  assert.match(announcements[1].message, /open to everyone/);
});

test('createPrivateZoneHudController moves focus to #meeting-slide-toggle on remote presenter lock and restores focus via focusWorld on zone exit', async () => {
  const { spots } = await import('../shared/navigation.js');
  const { localizeSpot, setLocale, t } = await import('../src/i18n.js');
  const consejo = spots.find((spot) => spot.id === 'meeting-consejo');
  assert.ok(consejo);
  setLocale('en');

  const doc = {
    body: null,
    activeElement: null,
    contains(node) {
      return Boolean(doc.body?.contains(node));
    },
    createElement(tag) {
      return makeEl(tag);
    },
  };

  function makeEl(tag, id = '') {
    const attrs = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      id,
      hidden: false,
      disabled: false,
      inert: false,
      isConnected: true,
      dataset: {},
      textContent: '',
      parentNode: null,
      parentElement: null,
      childNodes: [],
      ownerDocument: doc,
      focusCalls: [],
      setAttribute(name, value) {
        attrs.set(name, String(value));
      },
      getAttribute(name) {
        return attrs.get(name) ?? null;
      },
      focus(opts) {
        el.focusCalls.push(opts ?? null);
        doc.activeElement = el;
      },
      contains(node) {
        if (!node) return false;
        if (node === el) return true;
        return el.childNodes.some((child) => child.contains(node));
      },
      appendChild(node) {
        node.parentNode = el;
        node.parentElement = el;
        el.childNodes.push(node);
        return node;
      },
      replaceChildren(...nodes) {
        el.childNodes.length = 0;
        for (const node of nodes) el.appendChild(node);
      },
    };
    return el;
  }

  doc.body = makeEl('body', 'body');
  doc.activeElement = doc.body;
  const canvas = makeEl('canvas', 'world');
  let focusWorldCalls = 0;
  const focusWorld = () => {
    focusWorldCalls += 1;
    canvas.focus({ preventScroll: true });
  };

  const readerEl = makeEl('div', 'meeting-slide-reader');
  const toggleEl = makeEl('button', 'meeting-slide-toggle');
  const bodyEl = makeEl('div', 'meeting-slide-body');
  const lockToggleEl = makeEl('button', 'meeting-slide-lock-toggle');
  const prevEl = makeEl('button', 'meeting-slide-prev');
  const nextEl = makeEl('button', 'meeting-slide-next');
  const bulletsEl = makeEl('ul', 'meeting-slide-bullets');
  bodyEl.appendChild(bulletsEl);
  readerEl.appendChild(toggleEl);
  readerEl.appendChild(prevEl);
  readerEl.appendChild(nextEl);
  readerEl.appendChild(lockToggleEl);
  readerEl.appendChild(bodyEl);
  doc.body.appendChild(canvas);
  doc.body.appendChild(readerEl);

  let presenter = null;
  const controller = createPrivateZoneHudController({
    slideReaderEl: readerEl,
    slideToggleEl: toggleEl,
    slideBodyEl: bodyEl,
    slideBulletsEl: bulletsEl,
    slideLockToggleEl: lockToggleEl,
    slidePrevEl: prevEl,
    slideNextEl: nextEl,
    getSlide: (spotId) => ({
      spotId,
      index: 0,
      total: 4,
      title: 'Slide 1',
      bullets: ['Point A'],
      footer: '1/4',
    }),
    getPresenter: () => presenter,
    getSelfId: () => 'self-1',
    getIsRoomHost: () => false,
    focusWorld,
    t,
    localizeSpot,
    getZones: () => spots,
  });

  controller.sync({ x: consejo.x, north: consejo.north, floor: consejo.floor });

  // 1. Remote presenter lock claim while focused on lock toggle, prev, or next moves focus to #meeting-slide-toggle
  for (const focusedControl of [lockToggleEl, prevEl, nextEl]) {
    presenter = null;
    controller.syncPresenter('meeting-consejo');
    focusedControl.focus();
    assert.equal(doc.activeElement, focusedControl);

    presenter = { presenterId: 'peer-2', presenterName: 'Mateo' };
    controller.syncPresenter('meeting-consejo');
    assert.equal(lockToggleEl.hidden, true);
    assert.equal(lockToggleEl.disabled, true);
    assert.equal(prevEl.disabled, true);
    assert.equal(nextEl.disabled, true);
    assert.equal(doc.activeElement, toggleEl);
  }

  // 2. Collapsing #meeting-slide-body while focused inside moves focus to #meeting-slide-toggle
  controller.toggleSlideExpanded();
  assert.equal(bodyEl.hidden, false);
  bodyEl.focus();
  controller.toggleSlideExpanded();
  assert.equal(bodyEl.hidden, true);
  assert.equal(doc.activeElement, toggleEl);

  // 3. Leaving meeting zone while focused inside #meeting-slide-reader restores focus via focusWorld
  toggleEl.focus();
  assert.equal(doc.activeElement, toggleEl);
  controller.sync({ x: 0, north: 74, floor: 0.9 });
  assert.equal(readerEl.hidden, true);
  assert.equal(focusWorldCalls, 1);
  assert.equal(doc.activeElement, canvas);
});

test('meeting tabbed drawer enforces single active panel, collapse-on-reclick, poll auto-expand, and ARIA arrow-key navigation', async () => {
  const { spots } = await import('../shared/navigation.js');
  const { createPrivateMeetingRuntime } = await import('../src/hud-meeting-runtime.js');
  const { localizeSpot, setLocale, t } = await import('../src/i18n.js');
  const consejo = spots.find((spot) => spot.id === 'meeting-consejo');
  assert.ok(consejo);

  const byId = new Map();
  const doc = { activeElement: null };
  function makeNode(id, tag = 'div') {
    const attrs = new Map();
    const listeners = new Map();
    const node = {
      id,
      tagName: tag.toUpperCase(),
      hidden: false,
      disabled: false,
      tabIndex: -1,
      textContent: '',
      value: '',
      dataset: {},
      style: {},
      children: [],
      ownerDocument: doc,
      setAttribute(name, value) {
        attrs.set(name, String(value));
      },
      getAttribute(name) {
        return attrs.get(name) ?? null;
      },
      removeAttribute(name) {
        attrs.delete(name);
      },
      addEventListener(type, fn) {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
      dispatchEvent(event) {
        for (const fn of listeners.get(event.type) ?? []) fn(event);
      },
      click() {
        for (const fn of listeners.get('click') ?? []) fn();
      },
      focus() {
        doc.activeElement = node;
      },
      contains(target) {
        return target === node;
      },
      querySelectorAll() {
        return [];
      },
      replaceChildren() {},
    };
    byId.set(id, node);
    return node;
  }

  for (const id of [
    'meeting-slide-reader',
    'meeting-slide-toggle',
    'meeting-slide-body',
    'meeting-slide-counter',
    'meeting-slide-title',
    'meeting-slide-subtitle',
    'meeting-slide-bullets',
    'meeting-slide-footer',
    'meeting-slide-prev',
    'meeting-slide-next',
    'meeting-presenter-inline',
    'meeting-slide-presenter-badge',
    'meeting-slide-lock-toggle',
    'meeting-timer-toggle',
    'meeting-timer-body',
    'meeting-timer-display',
    'meeting-timer-status',
    'meeting-poll-toggle',
    'meeting-poll-body',
    'meeting-poll-summary',
    'meeting-notes-toggle',
    'meeting-notes-body',
    'meeting-notes-summary',
  ]) {
    makeNode(id, id.endsWith('-toggle') ? 'button' : 'div');
  }

  setLocale('en');
  let activeZone = consejo;
  const runtime = createPrivateMeetingRuntime({
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById: (id) => byId.get(id) ?? null,
    getActiveZone: () => activeZone,
    getSelf: () => ({
      id: 'self-1',
      name: 'Luna',
      x: consejo.x,
      north: consejo.north,
      floor: consejo.floor,
    }),
    getWorld: () => ({
      getMeetingSlide: () => ({
        spotId: 'meeting-consejo',
        index: 0,
        total: 4,
        title: 'CITY OVERVIEW',
        bullets: ['Item one'],
        footer: 'SLIDE 1 / 4',
      }),
    }),
    t,
    localizeSpot,
  });

  runtime.setActiveZone(consejo);

  const slideTab = byId.get('meeting-slide-toggle');
  const timerTab = byId.get('meeting-timer-toggle');
  const pollTab = byId.get('meeting-poll-toggle');
  const notesTab = byId.get('meeting-notes-toggle');
  const slideBody = byId.get('meeting-slide-body');
  const timerBody = byId.get('meeting-timer-body');
  const pollBody = byId.get('meeting-poll-body');
  const notesBody = byId.get('meeting-notes-body');

  // Initially all panels collapsed; first tab holds roving tabindex="0".
  assert.equal(slideBody.hidden, true);
  assert.equal(timerBody.hidden, true);
  assert.equal(pollBody.hidden, true);
  assert.equal(notesBody.hidden, true);
  assert.equal(slideTab.getAttribute('tabindex'), '0');
  assert.equal(timerTab.getAttribute('tabindex'), '-1');

  // Opening Slides, then Timer collapses Slides.
  slideTab.click();
  assert.equal(slideBody.hidden, false);
  assert.equal(slideTab.getAttribute('aria-selected'), 'true');
  timerTab.click();
  assert.equal(slideBody.hidden, true);
  assert.equal(slideTab.getAttribute('aria-selected'), 'false');
  assert.equal(timerBody.hidden, false);
  assert.equal(timerTab.getAttribute('aria-selected'), 'true');
  assert.equal(timerTab.getAttribute('tabindex'), '0');

  // Clicking active Timer tab again collapses back to minimal bar.
  timerTab.click();
  assert.equal(timerBody.hidden, true);
  assert.equal(timerTab.getAttribute('aria-selected'), 'false');
  assert.equal(slideTab.getAttribute('tabindex'), '0');

  // ArrowRight from Slides -> Timer, End -> Notes, Home -> Slides, ArrowLeft -> Notes.
  slideTab.click();
  let prevented = false;
  slideTab.dispatchEvent({
    type: 'keydown',
    key: 'ArrowRight',
    preventDefault() {
      prevented = true;
    },
  });
  assert.equal(prevented, true);
  assert.equal(timerBody.hidden, false);
  assert.equal(slideBody.hidden, true);
  assert.equal(doc.activeElement, timerTab);

  timerTab.dispatchEvent({ type: 'keydown', key: 'End', preventDefault() {} });
  assert.equal(notesBody.hidden, false);
  assert.equal(timerBody.hidden, true);
  assert.equal(doc.activeElement, notesTab);

  notesTab.dispatchEvent({ type: 'keydown', key: 'Home', preventDefault() {} });
  assert.equal(slideBody.hidden, false);
  assert.equal(notesBody.hidden, true);
  assert.equal(doc.activeElement, slideTab);

  slideTab.dispatchEvent({ type: 'keydown', key: 'ArrowLeft', preventDefault() {} });
  assert.equal(notesBody.hidden, false);
  assert.equal(slideBody.hidden, true);
  assert.equal(doc.activeElement, notesTab);

  // Auto-expanding an incoming open poll switches active tab to Poll and collapses Slides/Notes.
  slideTab.click();
  assert.equal(slideBody.hidden, false);
  runtime.applyPacket({
    type: 'meeting_poll',
    action: 'create',
    spotId: 'meeting-consejo',
    poll: {
      id: 'poll-99',
      question: 'Next stop?',
      options: [
        { id: 'o0', label: 'Cafe', votes: 1 },
        { id: 'o1', label: 'Plaza', votes: 0 },
      ],
      totalVotes: 1,
      status: 'open',
    },
  });
  assert.equal(slideBody.hidden, true);
  assert.equal(pollBody.hidden, false);
  assert.equal(pollTab.getAttribute('aria-selected'), 'true');
  assert.equal(byId.get('meeting-poll-summary').hidden, false);
  assert.equal(byId.get('meeting-poll-summary').textContent, '1');

  activeZone = null;
  runtime.reset();
});
