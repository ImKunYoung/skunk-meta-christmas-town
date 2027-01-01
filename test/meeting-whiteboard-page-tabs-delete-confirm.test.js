import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { spots } from '../shared/navigation.js';
import { MEETING_SLIDE_READER_HTML as BASE_MEETING_SLIDE_READER_HTML } from '../src/hud-meeting-reader.js';

const MEETING_SLIDE_READER_HTML = `${BASE_MEETING_SLIDE_READER_HTML}\n${whiteboardToolModule.MEETING_BOARD_BODY_HTML}`;

import { createPrivateMeetingRuntime } from '../src/hud-meeting-runtime.js';
import { localizeSpot, setLocale, t } from '../src/i18n.js';
import * as whiteboardToolModule from '../src/meeting-whiteboard-tool.js';
import { createFakeMeetingDom } from './helpers/meeting-dom-harness.js';

function createBoardRuntime() {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);
  const { doc, byId, getElementById } = createFakeMeetingDom({ preset: 'whiteboard-confirm-ack' });
  const sent = [];

  const runtime = createPrivateMeetingRuntime({
    whiteboardToolModule,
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

function findTabByPageId(pagesTabs, pageId) {
  return pagesTabs.children.find((tab) => tab.dataset?.pageId === pageId) ?? null;
}

test('MEETING_SLIDE_READER_HTML and hud-meeting-reader.css define pure page tablist, sibling actions group, and page delete confirm bar', () => {
  const pagesBarIdx = MEETING_SLIDE_READER_HTML.indexOf('id="meeting-board-pages-bar"');
  const pageActionsIdx = MEETING_SLIDE_READER_HTML.indexOf('id="meeting-board-page-actions"');
  const pageDeleteConfirmIdx = MEETING_SLIDE_READER_HTML.indexOf(
    'id="meeting-board-page-delete-confirm"',
  );
  const stageIdx = MEETING_SLIDE_READER_HTML.indexOf('id="meeting-board-stage"');
  assert.ok(
    pagesBarIdx > 0 &&
      pageActionsIdx > pagesBarIdx &&
      pageDeleteConfirmIdx > pageActionsIdx &&
      stageIdx > pageDeleteConfirmIdx,
    'expected #meeting-board-page-actions inside #meeting-board-pages-bar and #meeting-board-page-delete-confirm directly below it',
  );
  assert.match(
    MEETING_SLIDE_READER_HTML,
    /id="meeting-board-page-actions"[^>]*role="group"[^>]*aria-label="Active whiteboard page actions"/,
  );
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-board-page-rename"/);
  assert.match(MEETING_SLIDE_READER_HTML, /id="meeting-board-page-rename-input"[^>]*hidden/);
  assert.match(
    MEETING_SLIDE_READER_HTML,
    /id="meeting-board-page-delete"[^>]*aria-controls="meeting-board-page-delete-confirm"[^>]*aria-expanded="false"[^>]*hidden/,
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

  const css = `${readFileSync(new URL('../src/hud-meeting-reader.css', import.meta.url), 'utf8')}\n${readFileSync(new URL('../src/meeting-whiteboard-tool.css', import.meta.url), 'utf8')}`;
  const actionBtnRule = css.match(/\.meeting-board-page-action-btn\s*\{([^}]+)\}/);
  assert.ok(actionBtnRule, 'expected .meeting-board-page-action-btn CSS rule');
  assert.match(actionBtnRule[1], /min-width:\s*var\(--target-min\)\s*;/);
  assert.match(actionBtnRule[1], /min-height:\s*var\(--target-min\)\s*;/);
  assert.match(actionBtnRule[1], /width:\s*var\(--target-min\)\s*;/);
  assert.match(actionBtnRule[1], /height:\s*var\(--target-min\)\s*;/);

  assert.doesNotMatch(
    css,
    /\.meeting-board-page-pill\b/,
    'legacy .meeting-board-page-pill removed',
  );
  const actionsGroupRule = css.match(/\.meeting-board-page-actions\s*\{([^}]+)\}/);
  assert.ok(actionsGroupRule, 'expected .meeting-board-page-actions CSS rule');
  assert.match(actionsGroupRule[1], /gap:\s*6px\s*;/);
});

test('renderBoardPages renders direct role=tab buttons with roving tabindex, aria-controls, arrow navigation, and sibling rename controls', () => {
  const { consejo, doc, byId, sent, runtime } = createBoardRuntime();
  const pagesTabs = byId.get('meeting-board-pages-tabs');
  const renameBtn = byId.get('meeting-board-page-rename');
  const renameInput = byId.get('meeting-board-page-rename-input');
  const deleteBtn = byId.get('meeting-board-page-delete');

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

  // Pure tablist: only direct <button role="tab"> children, no nested controls
  assert.equal(pagesTabs.children.length, 3);
  for (const child of pagesTabs.children) {
    assert.equal(child.tagName, 'BUTTON');
    assert.equal(child.getAttribute('role'), 'tab');
    assert.equal(child.getAttribute('aria-controls'), 'meeting-board-stage');
    assert.equal(child.children.length, 0);
  }

  const tab1Before = findTabByPageId(pagesTabs, 'page-1');
  const tab2Before = findTabByPageId(pagesTabs, 'page-2');
  const tab3Before = findTabByPageId(pagesTabs, 'page-3');
  assert.ok(tab1Before && tab2Before && tab3Before);

  // Roving tabindex: only active tab (page-2) has tabindex="0"
  assert.equal(tab1Before.getAttribute('aria-selected'), 'false');
  assert.equal(tab1Before.getAttribute('tabindex'), '-1');
  assert.equal(tab2Before.getAttribute('aria-selected'), 'true');
  assert.equal(tab2Before.getAttribute('tabindex'), '0');
  assert.equal(tab3Before.getAttribute('aria-selected'), 'false');
  assert.equal(tab3Before.getAttribute('tabindex'), '-1');

  // ArrowRight / ArrowLeft / Home / End wrap-around navigation with immediate focus movement
  tab2Before.focus();
  tab2Before.dispatchEvent({
    type: 'keydown',
    key: 'ArrowRight',
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(doc.activeElement, tab3Before);
  assert.equal(tab3Before.getAttribute('aria-selected'), 'true');
  assert.equal(tab3Before.getAttribute('tabindex'), '0');
  assert.equal(tab2Before.getAttribute('tabindex'), '-1');

  // Wrap around ArrowRight from last tab -> first tab
  tab3Before.dispatchEvent({
    type: 'keydown',
    key: 'ArrowRight',
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(doc.activeElement, tab1Before);
  assert.equal(tab1Before.getAttribute('aria-selected'), 'true');
  assert.equal(tab1Before.getAttribute('tabindex'), '0');

  // Wrap around ArrowLeft from first tab -> last tab
  tab1Before.dispatchEvent({
    type: 'keydown',
    key: 'ArrowLeft',
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(doc.activeElement, tab3Before);
  assert.equal(tab3Before.getAttribute('aria-selected'), 'true');

  // Home -> first tab, End -> last tab, then back to page-2
  tab3Before.dispatchEvent({
    type: 'keydown',
    key: 'Home',
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(doc.activeElement, tab1Before);
  tab1Before.dispatchEvent({
    type: 'keydown',
    key: 'End',
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(doc.activeElement, tab3Before);
  tab3Before.dispatchEvent({
    type: 'keydown',
    key: 'ArrowLeft',
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(doc.activeElement, tab2Before);
  assert.equal(tab2Before.getAttribute('aria-selected'), 'true');

  // Sibling active-page actions reflect page-2
  assert.equal(renameBtn.hidden, false);
  assert.equal(renameBtn.getAttribute('aria-label'), 'Rename Architecture');
  assert.equal(deleteBtn.hidden, false);
  assert.equal(deleteBtn.getAttribute('aria-label'), 'Delete Architecture');
  assert.equal(renameInput.hidden, true);

  // Start renaming active page-2 via sibling rename button
  renameBtn.click();
  assert.equal(renameInput.hidden, false);
  assert.equal(renameBtn.hidden, true);
  assert.equal(deleteBtn.hidden, true);
  assert.equal(doc.activeElement, renameInput);
  assert.equal(findTabByPageId(pagesTabs, 'page-1'), tab1Before, 'tab-1 reused in place');
  assert.equal(findTabByPageId(pagesTabs, 'page-2'), tab2Before, 'tab-2 reused in place');

  // Simulate user typing unsaved text
  renameInput.value = 'Arch v2 draft';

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

  assert.equal(renameInput.hidden, false, 'rename input must remain visible across syncs');
  assert.equal(renameInput.value, 'Arch v2 draft', 'unsaved rename text must remain intact');
  assert.equal(doc.activeElement, renameInput, 'keyboard focus must remain in rename input');
  assert.equal(sent.length, 0, 'syncs must not commit partial rename');
  assert.equal(
    findTabByPageId(pagesTabs, 'page-1'),
    tab1Before,
    'non-editing tab button must be updated in place',
  );
  assert.equal(tab1Before.textContent, '1 · Agenda Updated');

  // Pressing Escape cancels rename without sending and returns focus to active tab
  renameInput.dispatchEvent({
    type: 'keydown',
    key: 'Escape',
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(sent.length, 0);
  assert.equal(renameInput.hidden, true);
  assert.equal(renameBtn.hidden, false);
  assert.equal(doc.activeElement, tab2Before, 'Escape should return focus to active page tab');

  // Start rename again and press Enter to commit and return focus to page-2 tab button
  renameBtn.click();
  assert.equal(doc.activeElement, renameInput);
  renameInput.value = 'Arch v2 draft';
  renameInput.dispatchEvent({
    type: 'keydown',
    key: 'Enter',
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].action, 'page_rename');
  assert.equal(sent[0].pageId, 'page-2');
  assert.equal(sent[0].title, 'Arch v2 draft');
  assert.equal(renameInput.hidden, true);
  assert.equal(doc.activeElement, tab2Before, 'Enter should return focus to the page tab');

  // If the focused page disappears remotely, focus moves to an adjacent tab
  tab2Before.focus();
  assert.equal(doc.activeElement, tab2Before);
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
    tab3Before,
    'deleting focused page should move focus to adjacent page tab',
  );
});

test('inline page delete confirmation guards page_delete, enforces mutual exclusion, restores focus, and auto-dismisses', () => {
  const { consejo, doc, byId, sent, runtime } = createBoardRuntime();
  const pagesTabs = byId.get('meeting-board-pages-tabs');
  const deleteBtn = byId.get('meeting-board-page-delete');
  const clearBtn = byId.get('meeting-board-clear');
  const clearConfirmWrap = byId.get('meeting-board-clear-confirm');
  const pageDeleteWrap = byId.get('meeting-board-page-delete-confirm');
  const pageDeleteLabel = byId.get('meeting-board-page-delete-confirm-label');
  const pageDeleteConfirmBtn = byId.get('meeting-board-page-delete-confirm-btn');
  const pageDeleteCancelBtn = byId.get('meeting-board-page-delete-cancel');

  // Seed a stroke so Clear is enabled on page-2 and add page-2 and page-3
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
    action: 'stroke',
    spotId: consejo.id,
    pageId: 'page-2',
    revision: 2,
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
    revision: 3,
    actorId: 'self-1',
    actorName: 'Mina',
    page: { id: 'page-3', title: 'Action items' },
    activePageId: 'page-2',
  });

  // Active page is page-2 (which has the stroke so Clear is enabled)
  const tab2 = findTabByPageId(pagesTabs, 'page-2');
  tab2.click();
  assert.equal(deleteBtn.hidden, false);
  assert.equal(deleteBtn.getAttribute('aria-label'), 'Delete Architecture');
  assert.equal(pageDeleteWrap.hidden, true);

  // 1. Clicking delete opens confirmation bar with target title, focuses Cancel, and sends NO page_delete
  deleteBtn.click();
  assert.equal(sent.length, 0);
  assert.equal(pageDeleteWrap.hidden, false);
  assert.equal(deleteBtn.getAttribute('aria-expanded'), 'true');
  assert.equal(
    pageDeleteLabel.textContent,
    "Delete page 'Architecture' and its drawings for everyone?",
  );
  assert.equal(doc.activeElement, pageDeleteCancelBtn);

  // 2. Clicking Cancel closes bar and returns focus to page delete button
  pageDeleteCancelBtn.click();
  assert.equal(sent.length, 0);
  assert.equal(pageDeleteWrap.hidden, true);
  assert.equal(deleteBtn.getAttribute('aria-expanded'), 'false');
  assert.equal(doc.activeElement, deleteBtn);

  // 3. Pressing Escape closes bar and returns focus to page delete button
  deleteBtn.click();
  assert.equal(pageDeleteWrap.hidden, false);
  assert.equal(runtime.handleEscape(), true);
  assert.equal(pageDeleteWrap.hidden, true);
  assert.equal(doc.activeElement, deleteBtn);

  // 4. Mutual exclusion with #meeting-board-clear-confirm
  deleteBtn.click();
  assert.equal(pageDeleteWrap.hidden, false);
  assert.equal(clearConfirmWrap.hidden, true);
  clearBtn.click();
  assert.equal(clearConfirmWrap.hidden, false);
  assert.equal(pageDeleteWrap.hidden, true);
  deleteBtn.click();
  assert.equal(pageDeleteWrap.hidden, false);
  assert.equal(clearConfirmWrap.hidden, true);

  // 5. Auto-dismiss if another participant deletes the pending page, moving focus to adjacent tab
  const tab3 = findTabByPageId(pagesTabs, 'page-3');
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
  tab3.click();
  deleteBtn.click();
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
  tab3.click();
  assert.equal(deleteBtn.hidden, false);
  deleteBtn.click();
  assert.equal(pageDeleteWrap.hidden, false);
  pageDeleteConfirmBtn.click();
  assert.equal(pageDeleteWrap.hidden, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].action, 'page_delete');
  assert.equal(sent[0].pageId, 'page-3');

  // 7. Korean locale check for all page action & delete confirmation keys
  setLocale('ko');
  for (const key of [
    'meeting.boardPageActionsAria',
    'meeting.boardPageDeleteBarAria',
    'meeting.boardPageDeleteConfirmPrompt',
    'meeting.boardPageDeleteConfirm',
    'meeting.boardPageDeleteCancel',
  ]) {
    assert.match(t(key, { title: '안건' }), /[가-힣]/, `Expected Hangul for ${key}`);
  }
  setLocale('en');
});
