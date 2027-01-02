import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  buildMeetingWhiteboardTemplateItems,
  getMeetingWhiteboardTemplate,
  MEETING_WHITEBOARD_COLORS,
  MEETING_WHITEBOARD_MAX_ITEMS,
  MEETING_WHITEBOARD_MAX_PAGES,
  MEETING_WHITEBOARD_TEMPLATE_IDS,
  MEETING_WHITEBOARD_TEMPLATES,
  validateMeetingWhiteboardItem,
} from '../shared/meeting.js';
import { spots } from '../shared/navigation.js';
import { createPrivateMeetingRuntime } from '../src/hud-meeting-runtime.js';
import * as whiteboardToolModule from '../src/meeting-whiteboard-tool.js';
import {
  buildMultiPagePdfFromJpegs,
  exportWhiteboardAllPagesToPdfBytes,
  exportWhiteboardAllPagesToPngDataUrl,
  formatWhiteboardExportFilename,
  formatWhiteboardMultiPageExportFilename,
  MEETING_BOARD_BODY_INNER_HTML,
} from '../src/meeting-whiteboard-tool.js';
import { createFakeMeetingDom } from './helpers/meeting-dom-harness.js';
import { joinRoomClient, startRoomServer, teleportToSpot } from './helpers/room-ws-harness.js';

// Minimal valid 1x1 JPEG bytes for PDF structure verification with pdfjs-dist.
const MINIMAL_JPEG_BASE64 =
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

test('shared/meeting.js defines four curated workshop templates under 20 items using validated types and palette colors', () => {
  assert.deepEqual(MEETING_WHITEBOARD_TEMPLATE_IDS, [
    'retro',
    'kanban',
    'brainstorm',
    'matrix_2x2',
  ]);
  assert.equal(MEETING_WHITEBOARD_TEMPLATES.length, 4);
  const allowedTypes = new Set(['rect', 'text', 'sticky']);
  const allowedColors = new Set(MEETING_WHITEBOARD_COLORS);

  for (const id of MEETING_WHITEBOARD_TEMPLATE_IDS) {
    const template = getMeetingWhiteboardTemplate(id);
    assert.ok(template, `Expected template ${id}`);
    assert.ok(template.items.length > 0, `Template ${id} must have items`);
    assert.ok(
      template.items.length < 20,
      `Template ${id} must stay under 20 items (got ${template.items.length})`,
    );
    const built = buildMeetingWhiteboardTemplateItems(id);
    assert.ok(Array.isArray(built) && built.length === template.items.length);
    for (const item of built) {
      assert.ok(allowedTypes.has(item.type), `Invalid type ${item.type} in ${id}`);
      assert.ok(allowedColors.has(item.color), `Invalid color ${item.color} in ${id}`);
      assert.equal(validateMeetingWhiteboardItem(item).ok, true);
    }
  }
  assert.equal(getMeetingWhiteboardTemplate('unknown'), null);
  assert.equal(buildMeetingWhiteboardTemplateItems('unknown'), null);
});

test('server applies template atomically in 1 token and 1 revision, supports single-step undo/redo, enforces limits and presenter lock', async (tCtx) => {
  const spotId = 'meeting-consejo';
  const roomId = 'templates-atomic-room';
  const { origin } = await startRoomServer(tCtx, {
    teleportIntervalMs: 0,
    // Burst of 1 proves applying a 12-item template consumes only 1 rate-limit token!
    meetingWhiteboardBurst: 1,
  });
  const alice = await joinRoomClient(tCtx, origin, 'Alice', { roomId });
  const bob = await joinRoomClient(tCtx, origin, 'Bob', { roomId });
  tCtx.after(() => {
    alice.ws.close();
    bob.ws.close();
  });

  await teleportToSpot(alice, spotId);
  await teleportToSpot(bob, spotId);
  await delay(30);

  // 1. Alice applies Retro template on a new page -> 1 revision, 12 items, no rate_limited
  const aliceApplyPromise = alice.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'template_apply',
  );
  const bobApplyPromise = bob.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'template_apply',
  );
  alice.send({
    type: 'meeting_whiteboard',
    spotId,
    action: 'template_apply',
    templateId: 'retro',
    targetMode: 'new_page',
  });
  const [aliceApply, bobApply] = await Promise.all([aliceApplyPromise, bobApplyPromise]);
  assert.equal(aliceApply.templateId, 'retro');
  assert.equal(aliceApply.targetMode, 'new_page');
  assert.equal(aliceApply.revision, 1);
  assert.equal(aliceApply.page.title, 'Retro');
  assert.equal(aliceApply.page.items.length, 12);
  assert.equal(aliceApply.actorCanUndo, true);
  assert.equal(aliceApply.actorCanRedo, false);
  assert.equal(bobApply.page.id, aliceApply.page.id);
  assert.equal(bobApply.page.items.length, 12);

  const retroPageId = aliceApply.page.id;
  const insertedIds = aliceApply.page.items.map((item) => item.id);

  // Wait for 120ms token bucket refill before Undo
  await delay(150);

  // 2. Single Undo removes all 12 Retro items in one step for both peers
  const aliceUndoPromise = alice.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'undo',
  );
  const bobUndoPromise = bob.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'undo',
  );
  alice.send({
    type: 'meeting_whiteboard',
    spotId,
    action: 'undo',
    pageId: retroPageId,
  });
  const [aliceUndo, bobUndo] = await Promise.all([aliceUndoPromise, bobUndoPromise]);
  assert.equal(aliceUndo.undoKind, 'template_apply');
  assert.deepEqual(aliceUndo.itemIds, insertedIds);
  assert.equal(aliceUndo.actorCanUndo, false);
  assert.equal(aliceUndo.actorCanRedo, true);
  assert.deepEqual(bobUndo.itemIds, insertedIds);

  await delay(150);

  // 3. Single Redo restores all 12 Retro items in one step
  const aliceRedoPromise = alice.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'redo',
  );
  alice.send({
    type: 'meeting_whiteboard',
    spotId,
    action: 'redo',
    pageId: retroPageId,
  });
  const aliceRedo = await aliceRedoPromise;
  assert.equal(aliceRedo.redoKind, 'template_apply');
  assert.equal(aliceRedo.items.length, 12);
  assert.equal(aliceRedo.actorCanUndo, true);
  assert.equal(aliceRedo.actorCanRedo, false);

  await delay(150);

  // 4. Applying Brainstorm on current_page appends to Page 1 without erasing existing items
  const addExistingPromise = alice.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'item_add',
  );
  alice.send({
    type: 'meeting_whiteboard',
    spotId,
    action: 'item_add',
    pageId: 'page-1',
    item: { type: 'sticky', x: 0.1, y: 0.1, w: 0.2, h: 0.15, color: '#3ce8c9', text: 'Keep me' },
  });
  const existingItemPacket = await addExistingPromise;
  await delay(150);

  const appendPromise = alice.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'template_apply',
  );
  alice.send({
    type: 'meeting_whiteboard',
    spotId,
    action: 'template_apply',
    templateId: 'brainstorm',
    targetMode: 'current_page',
    pageId: 'page-1',
  });
  const appendPacket = await appendPromise;
  assert.equal(appendPacket.targetMode, 'current_page');
  assert.equal(appendPacket.items.length, 8);
  await delay(150);

  // Undo on Page 1 removes only the 8 Brainstorm items, leaving 'Keep me' intact
  const undoAppendPromise = alice.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'undo',
  );
  alice.send({ type: 'meeting_whiteboard', spotId, action: 'undo', pageId: 'page-1' });
  const undoAppend = await undoAppendPromise;
  assert.equal(undoAppend.itemIds.length, 8);
  assert.equal(undoAppend.itemIds.includes(existingItemPacket.item.id), false);

  await delay(150);

  // 5. Presenter lock by Bob blocks Alice from applying templates
  const lockPromise = alice.nextPacket(
    (p) => p.type === 'meeting_presenter' && p.presenterId === bob.id,
  );
  bob.send({ type: 'meeting_slide', spotId, action: 'claim' });
  await lockPromise;
  await delay(150);

  const rejectedLockPromise = alice.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'rejected',
  );
  alice.send({
    type: 'meeting_whiteboard',
    spotId,
    action: 'template_apply',
    templateId: 'kanban',
    targetMode: 'new_page',
  });
  const rejectedLock = await rejectedLockPromise;
  assert.equal(rejectedLock.reason, 'locked');
  assert.equal(rejectedLock.rejectedAction, 'template_apply');

  // Release lock and fill up to MEETING_WHITEBOARD_MAX_PAGES (6) to verify page_limit
  const releasePromise = alice.nextPacket(
    (p) => p.type === 'meeting_presenter' && p.presenterId === null,
  );
  bob.send({ type: 'meeting_slide', spotId, action: 'release' });
  await releasePromise;

  // Currently 2 pages (page-1 + Retro). Add 4 more to reach 6.
  for (let i = 0; i < MEETING_WHITEBOARD_MAX_PAGES - 2; i += 1) {
    await delay(150);
    const pAdd = alice.nextPacket(
      (p) => p.type === 'meeting_whiteboard' && p.action === 'page_add',
    );
    alice.send({ type: 'meeting_whiteboard', spotId, action: 'page_add', title: `Extra ${i + 1}` });
    await pAdd;
  }

  await delay(150);
  const pageLimitPromise = alice.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'rejected',
  );
  alice.send({
    type: 'meeting_whiteboard',
    spotId,
    action: 'template_apply',
    templateId: 'matrix_2x2',
    targetMode: 'new_page',
  });
  const pageLimitPacket = await pageLimitPromise;
  assert.equal(pageLimitPacket.reason, 'page_limit');
});

test('server enforces MEETING_WHITEBOARD_MAX_ITEMS when applying a template onto a nearly full page', async (tCtx) => {
  const spotId = 'meeting-consejo';
  const roomId = 'templates-item-limit-room';
  const { origin } = await startRoomServer(tCtx, {
    teleportIntervalMs: 0,
    meetingWhiteboardBurst: 300,
    meetingWhiteboardRefillMs: 1,
  });
  const alice = await joinRoomClient(tCtx, origin, 'Alice', { roomId });
  tCtx.after(() => alice.ws.close());
  await teleportToSpot(alice, spotId);
  await delay(30);

  // Fill page-1 with 245 items (leaving only 5 slots < 12 required for Retro)
  const targetCount = MEETING_WHITEBOARD_MAX_ITEMS - 5;
  for (let i = 0; i < targetCount; i += 1) {
    const pItem = alice.nextPacket(
      (p) => p.type === 'meeting_whiteboard' && p.action === 'item_add',
    );
    alice.send({
      type: 'meeting_whiteboard',
      spotId,
      action: 'item_add',
      pageId: 'page-1',
      item: { type: 'rect', x: 0.1, y: 0.1, w: 0.1, h: 0.1, color: '#3ce8c9', text: '' },
    });
    await pItem;
  }

  const limitPromise = alice.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'rejected',
  );
  alice.send({
    type: 'meeting_whiteboard',
    spotId,
    action: 'template_apply',
    templateId: 'retro',
    targetMode: 'current_page',
    pageId: 'page-1',
  });
  const limitPacket = await limitPromise;
  assert.equal(limitPacket.reason, 'item_limit');
  assert.equal(limitPacket.rejectedAction, 'template_apply');
});

test('multi-page PNG stitching, height cap downscaling, export filenames, and valid multi-page PDF generation', async () => {
  assert.equal(
    formatWhiteboardExportFilename('meeting-consejo', 'Retro', 'png'),
    'meeting-board-meeting-consejo-retro.png',
  );
  assert.equal(
    formatWhiteboardMultiPageExportFilename('meeting-consejo', 'png'),
    'meeting-board-meeting-consejo-all-pages.png',
  );
  assert.equal(
    formatWhiteboardMultiPageExportFilename('meeting-consejo', 'pdf'),
    'meeting-board-meeting-consejo-all-pages.pdf',
  );

  // Create fake canvas document that records fillText headers and returns minimal JPEG for PDF export
  const createdCanvases = [];
  const fakeDoc = {
    createElement(tag) {
      if (tag === 'canvas') {
        const calls = [];
        const ctx = {
          fillStyle: '',
          font: '',
          textBaseline: '',
          textAlign: '',
          save() {},
          restore() {},
          translate() {},
          fillRect(...args) {
            calls.push(['fillRect', ...args]);
          },
          beginPath() {},
          arc() {},
          fill() {},
          stroke() {},
          moveTo() {},
          lineTo() {},
          closePath() {},
          quadraticCurveTo() {},
          drawImage(...args) {
            calls.push(['drawImage', ...args]);
          },
          fillText(...args) {
            calls.push(['fillText', ...args]);
          },
          measureText(str) {
            return { width: String(str || '').length * 7 };
          },
        };
        const canvas = {
          width: 0,
          height: 0,
          _ctx: ctx,
          _calls: calls,
          getContext() {
            return ctx;
          },
          toDataURL(mime) {
            if (mime === 'image/jpeg') {
              return `data:image/jpeg;base64,${MINIMAL_JPEG_BASE64}`;
            }
            return 'data:image/png;base64,iVBORw0KGgo=';
          },
        };
        createdCanvases.push(canvas);
        return canvas;
      }
      return {};
    },
  };

  const pages = [
    { id: 'page-1', title: 'Kickoff', strokes: [], items: [] },
    { id: 'page-2', title: 'Retro', strokes: [], items: [] },
    { id: 'page-3', title: 'Next Steps', strokes: [], items: [] },
  ];

  // Stitched PNG renders all 3 pages with title headers and downscales when maxHeight is capped
  const stitched = exportWhiteboardAllPagesToPngDataUrl(pages, fakeDoc, { maxHeight: 1000 });
  assert.ok(stitched);
  assert.equal(stitched.pageCount, 3);
  assert.equal(stitched.downscaled, true);
  assert.ok(stitched.height <= 1000);
  assert.match(stitched.dataUrl, /^data:image\/png;base64,/);

  const headerTexts = createdCanvases
    .flatMap((c) => c._calls)
    .filter((c) => c[0] === 'fillText')
    .map((c) => c[1]);
  assert.ok(headerTexts.includes('1. Kickoff'));
  assert.ok(headerTexts.includes('2. Retro'));
  assert.ok(headerTexts.includes('3. Next Steps'));

  // Multi-page PDF produces valid PDF 1.4 parsed cleanly by pdfjs-dist with 3 pages
  const pdfBytes = exportWhiteboardAllPagesToPdfBytes(pages, fakeDoc);
  assert.ok(pdfBytes instanceof Uint8Array);
  assert.equal(Buffer.from(pdfBytes.subarray(0, 8)).toString('ascii'), '%PDF-1.4');
  const loadingTask = getDocument({ data: pdfBytes, useWorkerFetch: false });
  const parsedPdf = await loadingTask.promise;
  assert.equal(parsedPdf.numPages, 3);
  await loadingTask.destroy();

  assert.equal(buildMultiPagePdfFromJpegs([]), null);
});

test('whiteboard UI wires Templates popover, existing-content prompt, and Export menu options', () => {
  for (const id of [
    'meeting-board-templates',
    'meeting-board-templates-popover',
    'meeting-board-template-mode-new',
    'meeting-board-template-mode-current',
    'meeting-board-template-existing-prompt',
    'meeting-board-template-retro',
    'meeting-board-template-kanban',
    'meeting-board-template-brainstorm',
    'meeting-board-template-matrix',
    'meeting-board-export-menu',
    'meeting-board-export-current-png',
    'meeting-board-export-all-png',
    'meeting-board-export-all-pdf',
  ]) {
    assert.ok(MEETING_BOARD_BODY_INNER_HTML.includes(`id="${id}"`), `Missing #${id}`);
  }

  const dom = createFakeMeetingDom({ preset: 'whiteboard-pages-zoom' });
  const { byId, doc } = dom;
  const makeBtn = (id, dataset = {}) => {
    const el = doc.createElement('button');
    el.id = id;
    Object.assign(el.dataset, dataset);
    byId.set(id, el);
    return el;
  };
  const makeDiv = (id) => {
    const el = doc.createElement('div');
    el.id = id;
    el.hidden = true;
    byId.set(id, el);
    return el;
  };

  const templatesBtn = makeBtn('meeting-board-templates');
  const popover = makeDiv('meeting-board-templates-popover');
  const modeNew = makeBtn('meeting-board-template-mode-new', { templateMode: 'new_page' });
  const modeCurrent = makeBtn('meeting-board-template-mode-current', {
    templateMode: 'current_page',
  });
  const existingPrompt = makeDiv('meeting-board-template-existing-prompt');
  const existingNew = makeBtn('meeting-board-template-existing-new');
  const existingAppend = makeBtn('meeting-board-template-existing-append');
  const existingCancel = makeBtn('meeting-board-template-existing-cancel');
  const retroCard = makeBtn('meeting-board-template-retro', { boardTemplate: 'retro' });
  const kanbanCard = makeBtn('meeting-board-template-kanban', { boardTemplate: 'kanban' });
  popover.querySelectorAll = (sel) =>
    sel === '[data-board-template]' ? [retroCard, kanbanCard] : [];

  const exportMenu = makeDiv('meeting-board-export-menu');
  const exportCurrentPng = makeBtn('meeting-board-export-current-png');
  const exportAllPng = makeBtn('meeting-board-export-all-png');
  const exportAllPdf = makeBtn('meeting-board-export-all-pdf');

  // Override fake canvas toDataURL to return valid JPEG base64 for PDF export test
  const origCreateEl = doc.createElement.bind(doc);
  doc.createElement = (tag) => {
    const el = origCreateEl(tag);
    if (tag === 'canvas') {
      el.toDataURL = (mime) =>
        mime === 'image/jpeg'
          ? `data:image/jpeg;base64,${MINIMAL_JPEG_BASE64}`
          : 'data:image/png;base64,iVBORw0KGgo=';
    }
    return el;
  };

  const sentWhiteboard = [];
  const zone = spots.find((s) => s.id === 'meeting-consejo');
  const runtime = createPrivateMeetingRuntime({
    whiteboardToolModule,
    getElementById: (id) => byId.get(id) ?? null,
    getActiveZone: () => zone,
    getSelf: () => ({ id: 'self-1', name: 'Mina', x: zone.x, y: zone.y, z: zone.z }),
    getOthers: () => new Map(),
    getBlockedPeers: () => new Set(),
    getQuietMode: () => false,
    triggerMeetingWhiteboardAction: (spotId, payload) => {
      sentWhiteboard.push({ spotId, ...payload });
      return true;
    },
  });
  runtime.setActiveZone(zone);
  runtime.controller.setBoardExpanded(true);

  // Clicking Templates opens popover; clicking Retro in default New page mode sends template_apply immediately
  templatesBtn.click();
  assert.equal(popover.hidden, false);
  retroCard.click();
  assert.equal(popover.hidden, true);
  assert.equal(sentWhiteboard.length, 1);
  assert.deepEqual(sentWhiteboard[0], {
    spotId: 'meeting-consejo',
    action: 'template_apply',
    templateId: 'retro',
    targetMode: 'new_page',
  });

  // Add existing item on page-1, then switch to Current page mode -> clicking Kanban asks confirmation
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    spotId: zone.id,
    action: 'item_add',
    pageId: 'page-1',
    actorId: 'self-1',
    actorName: 'Mina',
    revision: 1,
    item: {
      id: 'existing-1',
      type: 'sticky',
      x: 0.2,
      y: 0.2,
      w: 0.2,
      h: 0.15,
      color: '#3ce8c9',
      text: 'Existing note',
    },
  });
  templatesBtn.click();
  modeCurrent.click();
  assert.equal(modeCurrent.getAttribute('aria-pressed'), 'true');
  assert.equal(modeNew.getAttribute('aria-pressed'), 'false');
  kanbanCard.click();
  // Existing content prompt is shown instead of silently applying
  assert.equal(existingPrompt.hidden, false);
  assert.equal(sentWhiteboard.length, 1);
  existingAppend.click();
  assert.equal(sentWhiteboard.length, 2);
  assert.equal(sentWhiteboard[1].action, 'template_apply');
  assert.equal(sentWhiteboard[1].templateId, 'kanban');
  assert.equal(sentWhiteboard[1].targetMode, 'current_page');

  // Export menu opens and triggers all 3 formats with expected filenames
  byId.get('meeting-board-export').click();
  assert.equal(exportMenu.hidden, false);
  exportCurrentPng.click();
  assert.equal(exportMenu.hidden, true);
  assert.equal(doc.createdAnchors.length, 1);
  assert.equal(doc.createdAnchors[0].download, 'meeting-board-meeting-consejo-page-1.png');

  byId.get('meeting-board-export').click();
  exportAllPng.click();
  assert.equal(doc.createdAnchors.length, 2);
  assert.equal(doc.createdAnchors[1].download, 'meeting-board-meeting-consejo-all-pages.png');

  byId.get('meeting-board-export').click();
  exportAllPdf.click();
  assert.equal(doc.createdAnchors.length, 3);
  assert.equal(doc.createdAnchors[2].download, 'meeting-board-meeting-consejo-all-pages.pdf');

  // Avoid unused var warning
  assert.ok(existingNew && existingCancel);
});
