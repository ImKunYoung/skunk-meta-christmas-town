import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { spots } from '../shared/navigation.js';
import { MEETING_SLIDE_READER_HTML } from '../src/hud-meeting-reader.js';
import { createPrivateMeetingRuntime } from '../src/hud-meeting-runtime.js';
import { localizeSpot, setLocale, t } from '../src/i18n.js';
import { createFakeMeetingDom } from './helpers/meeting-dom-harness.js';

function createBoardRuntime() {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);
  const { doc, byId, getElementById } = createFakeMeetingDom({ preset: 'whiteboard-confirm-ack' });
  const sent = [];

  const runtime = createPrivateMeetingRuntime({
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    getActiveZone: () => consejo,
    getSelf: () => ({
      id: 'self-1',
      name: 'Mina',
      x: consejo.x,
      north: consejo.north,
      floor: consejo.floor,
    }),
    triggerMeetingWhiteboardAction: (spotId, payload) => {
      sent.push({ spotId, ...payload });
      return true;
    },
    spots,
    t,
    localizeSpot,
    getLocaleFn: () => 'en',
  });

  runtime.setActiveZone(consejo);
  byId.get('meeting-board-toggle').click();

  return { consejo, doc, byId, sent, runtime };
}

function findPillByPageId(pagesTabs, pageId) {
  return pagesTabs.children.find((pill) => pill.dataset?.pageId === pageId) ?? null;
}

function findChildByClass(parent, cls) {
  return parent?.children?.find((child) => String(child.className).includes(cls)) ?? null;
}

test('MEETING_SLIDE_READER_HTML and hud-meeting-reader.css define page delete confirm bar and 24px action buttons', () => {
  const pagesBarIdx = MEETING_SLIDE_READER_HTML.indexOf('id="meeting-board-pages-bar"');
  const pageDeleteConfirmIdx = MEETING_SLIDE_READER_HTML.indexOf(
    'id="meeting-board-page-delete-confirm"',
  );
  const stageIdx = MEETING_SLIDE_READER_HTML.indexOf('id="meeting-board-stage"');
  assert.ok(
    pagesBarIdx > 0 && pageDeleteConfirmIdx > pagesBarIdx && stageIdx > pageDeleteConfirmIdx,
    'expected #meeting-board-page-delete-confirm directly below #meeting-board-pages-bar',
  );
  assert.match(
    MEETING_SLIDE_READER_HTML,
    /id="meeting-board-page-delete-confirm"[^>]*class="[^"]*meeting-board-clear-confirm[^"]*"[^>]*hidden/,
  );
  assert.match(
    MEETING_SLIDE_READER_HTML,
    /id="meeting-board-page-delete-confirm-btn"[^>]*meeting-tool-btn-danger/,
  );
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-board-page-delete-cancel"/);

  const css = readFileSync(new URL('../src/hud-meeting-reader.css', import.meta.url), 'utf8');
  const actionBtnRule = css.match(/\.meeting-board-page-action-btn\s*\{([^}]+)\}/);
  assert.ok(actionBtnRule, 'expected .meeting-board-page-action-btn CSS rule');
  assert.match(actionBtnRule[1], /min-width:\s*var\(--target-min\)\s*;/);
  assert.match(actionBtnRule[1], /min-height:\s*var\(--target-min\)\s*;/);
  assert.match(actionBtnRule[1], /width:\s*var\(--target-min\)\s*;/);
  assert.match(actionBtnRule[1], /height:\s*var\(--target-min\)\s*;/);

  const pillRule = css.match(/\.meeting-board-page-pill\s*\{([^}]+)\}/);
  assert.ok(pillRule, 'expected .meeting-board-page-pill CSS rule');
  assert.match(pillRule[1], /gap:\s*6px\s*;/);
});

test('renderBoardPages reconciles tabs in place and preserves active rename input across remote strokes and viewport syncs', () => {
  const { consejo, doc, byId, sent, runtime } = createBoardRuntime();
  const pagesTabs = byId.get('meeting-board-pages-tabs');

  // Add page-2 and page-3
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    action: 'page_add',
    spotId: consejo.id,
    revision: 1,
    actorId: 'self-1',
    actorName: 'Mina',
    page: { id: 'page-2', title: 'Architecture' },
    activePageId: 'page-2',
  });
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    action: 'page_add',
    spotId: consejo.id,
    revision: 2,
    actorId: 'other-1',
    actorName: 'Mateo',
    page: { id: 'page-3', title: 'Action items' },
    activePageId: 'page-2',
  });

  const pill1Before = findPillByPageId(pagesTabs, 'page-1');
  const tab1Before = findChildByClass(pill1Before, 'meeting-board-page-tab');
  const pill2Before = findPillByPageId(pagesTabs, 'page-2');
  const renameBtn2 = findChildByClass(pill2Before, 'meeting-board-page-rename-btn');
  assert.ok(pill1Before && tab1Before && pill2Before && renameBtn2);

  // Start renaming page-2
  renameBtn2.click();
  const input = findChildByClass(pill2Before, 'meeting-board-page-rename-input');
  assert.ok(input, 'expected inline rename input');
  assert.equal(doc.activeElement, input);
  assert.equal(findPillByPageId(pagesTabs, 'page-1'), pill1Before, 'pill-1 reused in place');
  assert.equal(findPillByPageId(pagesTabs, 'page-2'), pill2Before, 'pill-2 reused in place');

  // Simulate user typing unsaved text
  input.value = 'Arch v2 draft';

  // Remote stroke triggers syncBoard
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    action: 'stroke',
    spotId: consejo.id,
    pageId: 'page-2',
    revision: 3,
    actorId: 'other-1',
    actorName: 'Mateo',
    stroke: {
      id: 'stroke-remote-1',
      tool: 'pen',
      color: '#3ce8c9',
      width: 2.5,
      points: [
        [0.1, 0.1],
        [0.4, 0.4],
      ],
      authorId: 'other-1',
      authorName: 'Mateo',
    },
  });

  // Remote viewport sync triggers onWhiteboardViewportSync -> syncBoard
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    action: 'viewport',
    spotId: consejo.id,
    actorId: 'other-1',
    actorName: 'Mateo',
    viewport: { centerX: 0.6, centerY: 0.5, zoom: 1.5 },
  });

  // Remote rename of another page updates tab-1 label in place without touching rename input
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    action: 'page_rename',
    spotId: consejo.id,
    pageId: 'page-1',
    title: 'Agenda Updated',
    revision: 4,
    actorId: 'other-1',
    actorName: 'Mateo',
  });

  assert.equal(
    findChildByClass(pill2Before, 'meeting-board-page-rename-input'),
    input,
    'rename input node must remain mounted and identical across syncs',
  );
  assert.equal(input.value, 'Arch v2 draft', 'unsaved rename text must remain intact');
  assert.equal(doc.activeElement, input, 'keyboard focus must remain in rename input');
  assert.equal(sent.length, 0, 'syncs must not commit partial rename');
  assert.equal(
    findChildByClass(pill1Before, 'meeting-board-page-tab'),
    tab1Before,
    'non-editing tab button must be updated in place',
  );
  assert.equal(tab1Before.textContent, '1 · Agenda Updated');

  // Pressing Enter commits rename and restores focus to page-2 tab button
  input.dispatchEvent({
    type: 'keydown',
    key: 'Enter',
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].action, 'page_rename');
  assert.equal(sent[0].pageId, 'page-2');
  assert.equal(sent[0].title, 'Arch v2 draft');
  const tab2 = findChildByClass(pill2Before, 'meeting-board-page-tab');
  assert.equal(doc.activeElement, tab2, 'Enter should return focus to the page tab');

  // If the focused page disappears remotely, focus moves to an adjacent tab
  const pill3 = findPillByPageId(pagesTabs, 'page-3');
  const tab3 = findChildByClass(pill3, 'meeting-board-page-tab');
  tab2.focus();
  assert.equal(doc.activeElement, tab2);
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    action: 'page_delete',
    spotId: consejo.id,
    pageId: 'page-2',
    activePageId: 'page-1',
    revision: 5,
    actorId: 'other-1',
    actorName: 'Mateo',
  });
  assert.equal(
    doc.activeElement,
    tab3,
    'deleting focused page should move focus to adjacent page tab',
  );
});

test('inline page delete confirmation guards page_delete, enforces mutual exclusion, restores focus, and auto-dismisses', () => {
  const { consejo, doc, byId, sent, runtime } = createBoardRuntime();
  const pagesTabs = byId.get('meeting-board-pages-tabs');
  const clearBtn = byId.get('meeting-board-clear');
  const clearConfirmWrap = byId.get('meeting-board-clear-confirm');
  const pageDeleteWrap = byId.get('meeting-board-page-delete-confirm');
  const pageDeleteLabel = byId.get('meeting-board-page-delete-confirm-label');
  const pageDeleteConfirmBtn = byId.get('meeting-board-page-delete-confirm-btn');
  const pageDeleteCancelBtn = byId.get('meeting-board-page-delete-cancel');

  // Seed a stroke so Clear is enabled and add page-2 and page-3
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    action: 'stroke',
    spotId: consejo.id,
    pageId: 'page-1',
    revision: 1,
    actorId: 'other-1',
    actorName: 'Mateo',
    stroke: {
      id: 'stroke-1',
      tool: 'pen',
      color: '#3ce8c9',
      width: 2.5,
      points: [
        [0.1, 0.1],
        [0.3, 0.3],
      ],
      authorId: 'other-1',
      authorName: 'Mateo',
    },
  });
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    action: 'page_add',
    spotId: consejo.id,
    revision: 2,
    actorId: 'self-1',
    actorName: 'Mina',
    page: { id: 'page-2', title: 'Architecture' },
    activePageId: 'page-1',
  });
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    action: 'page_add',
    spotId: consejo.id,
    revision: 3,
    actorId: 'self-1',
    actorName: 'Mina',
    page: { id: 'page-3', title: 'Action items' },
    activePageId: 'page-1',
  });

  // Switch local tab to page-1 (which has the stroke so Clear is enabled)
  const pill1 = findPillByPageId(pagesTabs, 'page-1');
  findChildByClass(pill1, 'meeting-board-page-tab').click();

  const pill2 = findPillByPageId(pagesTabs, 'page-2');
  const delBtn2 = findChildByClass(pill2, 'meeting-board-page-delete-btn');
  assert.ok(delBtn2);
  assert.equal(pageDeleteWrap.hidden, true);

  // 1. Clicking delete opens confirmation bar with target title, focuses Cancel, and sends NO page_delete
  delBtn2.click();
  assert.equal(sent.length, 0);
  assert.equal(pageDeleteWrap.hidden, false);
  assert.equal(delBtn2.getAttribute('aria-expanded'), 'true');
  assert.equal(
    pageDeleteLabel.textContent,
    "Delete page 'Architecture' and its drawings for everyone?",
  );
  assert.equal(doc.activeElement, pageDeleteCancelBtn);

  // 2. Clicking Cancel closes bar and returns focus to page delete button
  pageDeleteCancelBtn.click();
  assert.equal(sent.length, 0);
  assert.equal(pageDeleteWrap.hidden, true);
  assert.equal(delBtn2.getAttribute('aria-expanded'), 'false');
  assert.equal(doc.activeElement, delBtn2);

  // 3. Pressing Escape closes bar and returns focus to page delete button
  delBtn2.click();
  assert.equal(pageDeleteWrap.hidden, false);
  assert.equal(runtime.handleEscape(), true);
  assert.equal(pageDeleteWrap.hidden, true);
  assert.equal(doc.activeElement, delBtn2);

  // 4. Mutual exclusion with #meeting-board-clear-confirm
  delBtn2.click();
  assert.equal(pageDeleteWrap.hidden, false);
  assert.equal(clearConfirmWrap.hidden, true);
  clearBtn.click();
  assert.equal(clearConfirmWrap.hidden, false);
  assert.equal(pageDeleteWrap.hidden, true);
  delBtn2.click();
  assert.equal(pageDeleteWrap.hidden, false);
  assert.equal(clearConfirmWrap.hidden, true);

  // 5. Auto-dismiss if another participant deletes the pending page, moving focus to adjacent tab
  const pill3 = findPillByPageId(pagesTabs, 'page-3');
  const tab3 = findChildByClass(pill3, 'meeting-board-page-tab');
  assert.equal(doc.activeElement, pageDeleteCancelBtn);
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    action: 'page_delete',
    spotId: consejo.id,
    pageId: 'page-2',
    activePageId: 'page-1',
    revision: 4,
    actorId: 'other-1',
    actorName: 'Mateo',
  });
  assert.equal(pageDeleteWrap.hidden, true);
  assert.equal(
    doc.activeElement,
    tab3,
    'auto-dismiss on remote page deletion should move focus to adjacent tab',
  );

  // 6. Auto-dismiss if presenter lock engages, moving focus to valid fallback tab
  const delBtn3 = findChildByClass(pill3, 'meeting-board-page-delete-btn');
  delBtn3.click();
  assert.equal(pageDeleteWrap.hidden, false);
  assert.equal(doc.activeElement, pageDeleteCancelBtn);
  runtime.applyPacket({
    type: 'meeting_presenter',
    spotId: consejo.id,
    presenterId: 'other-1',
    presenterName: 'Mateo',
  });
  assert.equal(pageDeleteWrap.hidden, true);
  assert.equal(
    doc.activeElement,
    tab3,
    'auto-dismiss on presenter lock should move focus to valid fallback control',
  );

  // Unlock presenter so we can test Confirm delete
  runtime.applyPacket({
    type: 'meeting_presenter',
    spotId: consejo.id,
    presenterId: null,
    presenterName: '',
  });
  const delBtn3Unlocked = findChildByClass(pill3, 'meeting-board-page-delete-btn');
  delBtn3Unlocked.click();
  assert.equal(pageDeleteWrap.hidden, false);
  pageDeleteConfirmBtn.click();
  assert.equal(pageDeleteWrap.hidden, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].action, 'page_delete');
  assert.equal(sent[0].pageId, 'page-3');

  // 7. Korean locale check for all new page delete confirmation keys
  setLocale('ko');
  for (const key of [
    'meeting.boardPageDeleteBarAria',
    'meeting.boardPageDeleteConfirmPrompt',
    'meeting.boardPageDeleteConfirm',
    'meeting.boardPageDeleteCancel',
  ]) {
    assert.match(t(key, { title: '안건' }), /[가-힣]/, `Expected Hangul for ${key}`);
  }
  setLocale('en');
});
