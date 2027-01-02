import {
  createEmptyMeetingWhiteboard,
  createMeetingWhiteboardPage,
  getMeetingWhiteboardTemplate,
  isAllowedMeetingDeckImageMime,
  isAllowedMeetingWhiteboardColor,
  MEETING_WHITEBOARD_CURSOR_IDLE_MS,
  MEETING_WHITEBOARD_CURSOR_THROTTLE_MS,
  MEETING_WHITEBOARD_DEFAULT_CAMERA,
  MEETING_WHITEBOARD_DEFAULT_COLOR,
  MEETING_WHITEBOARD_DEFAULT_ERASER_WIDTH,
  MEETING_WHITEBOARD_DEFAULT_PAGE_ID,
  MEETING_WHITEBOARD_DEFAULT_PEN_WIDTH,
  MEETING_WHITEBOARD_IMAGE_ALT_MAX_LENGTH,
  MEETING_WHITEBOARD_IMAGE_MAX_BYTES,
  MEETING_WHITEBOARD_ITEM_DEFAULTS,
  MEETING_WHITEBOARD_ITEM_TEXT_MAX_LENGTH,
  MEETING_WHITEBOARD_MAX_ITEMS,
  MEETING_WHITEBOARD_MAX_PAGES,
  MEETING_WHITEBOARD_MAX_POINTS_PER_STROKE,
  MEETING_WHITEBOARD_MAX_STROKES,
  MEETING_WHITEBOARD_MAX_ZOOM,
  MEETING_WHITEBOARD_MIN_ZOOM,
  MEETING_WHITEBOARD_PAGE_TITLE_MAX_LENGTH,
  MEETING_WHITEBOARD_VIEWPORT_SYNC_MIN_INTERVAL_MS,
  MEETING_WHITEBOARD_WORLD_MAX,
  MEETING_WHITEBOARD_WORLD_MIN,
  MEETING_WHITEBOARD_WORLD_SPAN,
  normalizeMeetingWhiteboard,
  normalizeMeetingWhiteboardImageAlt,
  normalizeMeetingWhiteboardPageTitle,
  normalizeMeetingWhiteboardText,
  resolveMeetingWhiteboardPage,
  validateMeetingWhiteboardCursor,
  validateMeetingWhiteboardItem,
  validateMeetingWhiteboardStroke,
  validateMeetingWhiteboardViewport,
} from '../shared/meeting.js';
import { spots } from '../shared/navigation.js';
import {
  createDynamicTablistController,
  findAdjacentEntry,
  reconcileChildren,
  setElementDisabled,
  setElementHidden,
} from './focus.js';
import { t } from './i18n-core.js';
import { createKeyboard2DSurfaceController } from './meeting-keyboard-surface.js';
import {
  evaluateMeetingSlideFeedback,
  hydrateMeetingMap,
  resolveDoc,
  resolveMeetingActorName,
} from './meeting-runtime-helpers.js';
import { resolveSlideImageLoader, sharedSlideImageLoader } from './slide-image-loader.js';

const MEETING_WHITEBOARD_ANNOUNCE_KEY = 'meeting-whiteboard';

const BOARD_ITEM_TYPE_LABEL_KEYS = {
  sticky: 'meeting.boardToolSticky',
  text: 'meeting.boardToolText',
  rect: 'meeting.boardToolRect',
  circle: 'meeting.boardToolCircle',
  arrow: 'meeting.boardToolArrow',
  image: 'meeting.boardToolImage',
};

export const MEETING_BOARD_BODY_INNER_HTML = `    <div class="meeting-board-toolbar reflow-row">
      <div class="meeting-board-tools" role="group" aria-label="Whiteboard drawing tools" data-i18n-aria-label="meeting.boardToolsAria">
        <button id="meeting-board-tool-select" type="button" class="meeting-board-tool-btn target-min reflow-btn" data-board-tool="select" aria-pressed="false" data-i18n="meeting.boardToolSelect">Select</button>
        <button id="meeting-board-tool-hand" type="button" class="meeting-board-tool-btn target-min reflow-btn" data-board-tool="hand" aria-pressed="false" data-i18n="meeting.boardToolHand">Hand</button>
        <button id="meeting-board-tool-pen" type="button" class="meeting-board-tool-btn target-min reflow-btn" data-board-tool="pen" aria-pressed="true" data-i18n="meeting.boardToolPen">Pen</button>
        <button id="meeting-board-tool-eraser" type="button" class="meeting-board-tool-btn target-min reflow-btn" data-board-tool="eraser" aria-pressed="false" data-i18n="meeting.boardToolEraser">Eraser</button>
        <button id="meeting-board-tool-sticky" type="button" class="meeting-board-tool-btn target-min reflow-btn" data-board-tool="sticky" aria-pressed="false" data-i18n="meeting.boardToolSticky">Sticky</button>
        <button id="meeting-board-tool-text" type="button" class="meeting-board-tool-btn target-min reflow-btn" data-board-tool="text" aria-pressed="false" data-i18n="meeting.boardToolText">Text</button>
        <button id="meeting-board-tool-rect" type="button" class="meeting-board-tool-btn target-min reflow-btn" data-board-tool="rect" aria-pressed="false" data-i18n="meeting.boardToolRect">Rect</button>
        <button id="meeting-board-tool-circle" type="button" class="meeting-board-tool-btn target-min reflow-btn" data-board-tool="circle" aria-pressed="false" data-i18n="meeting.boardToolCircle">Circle</button>
        <button id="meeting-board-tool-arrow" type="button" class="meeting-board-tool-btn target-min reflow-btn" data-board-tool="arrow" aria-pressed="false" data-i18n="meeting.boardToolArrow">Arrow</button>
        <button id="meeting-board-tool-image" type="button" class="meeting-board-tool-btn target-min reflow-btn" data-i18n="meeting.boardToolImage">Image</button>
        <input id="meeting-board-image-input" type="file" accept="image/png,image/jpeg,image/webp" aria-label="Upload whiteboard image" data-i18n-aria-label="meeting.boardImageInputAria" hidden tabindex="-1" />
      </div>
      <div class="meeting-board-colors" role="group" aria-label="Stroke colors" data-i18n-aria-label="meeting.boardColorsAria">
        <button type="button" class="meeting-board-swatch target-min reflow-btn" data-board-color="#3ce8c9" aria-pressed="true" aria-label="Mint cyan" data-i18n-aria-label="meeting.boardColorMint"><span class="meeting-board-swatch-dot" aria-hidden="true"></span></button>
        <button type="button" class="meeting-board-swatch target-min reflow-btn" data-board-color="#fabc45" aria-pressed="false" aria-label="Warm amber" data-i18n-aria-label="meeting.boardColorAmber"><span class="meeting-board-swatch-dot" aria-hidden="true"></span></button>
        <button type="button" class="meeting-board-swatch target-min reflow-btn" data-board-color="#ffb4ab" aria-pressed="false" aria-label="Coral rose" data-i18n-aria-label="meeting.boardColorCoral"><span class="meeting-board-swatch-dot" aria-hidden="true"></span></button>
        <button type="button" class="meeting-board-swatch target-min reflow-btn" data-board-color="#e0e0fe" aria-pressed="false" aria-label="Soft white" data-i18n-aria-label="meeting.boardColorWhite"><span class="meeting-board-swatch-dot" aria-hidden="true"></span></button>
      </div>
      <div class="meeting-board-actions" role="group" aria-label="Whiteboard actions" data-i18n-aria-label="meeting.boardActionsAria">
        <button id="meeting-board-add-center" type="button" class="meeting-tool-btn target-min reflow-btn" data-i18n="meeting.boardAddAtCenter" aria-label="Add at center of whiteboard" data-i18n-aria-label="meeting.boardAddAtCenterAria">Add at center</button>
        <button id="meeting-board-templates" type="button" class="meeting-tool-btn meeting-board-templates-btn target-min reflow-btn" aria-expanded="false" aria-controls="meeting-board-templates-popover" aria-haspopup="dialog" data-i18n="meeting.boardTemplates">Templates</button>
        <button id="meeting-board-undo" type="button" class="meeting-tool-btn target-min reflow-btn" data-i18n="meeting.boardUndo" disabled>Undo</button>
        <button id="meeting-board-redo" type="button" class="meeting-tool-btn target-min reflow-btn" data-i18n="meeting.boardRedo" disabled>Redo</button>
        <button id="meeting-board-clear" type="button" class="meeting-tool-btn meeting-board-clear-btn target-min reflow-btn" aria-expanded="false" aria-controls="meeting-board-clear-confirm" data-i18n="meeting.boardClear" disabled>Clear</button>
        <button id="meeting-board-export" type="button" class="meeting-tool-btn meeting-board-export-btn target-min reflow-btn" aria-expanded="false" aria-controls="meeting-board-export-menu" aria-haspopup="menu" data-i18n="meeting.boardExportMenu">Export ▾</button>
      </div>
    </div>
    <div id="meeting-board-clear-confirm" class="meeting-board-clear-confirm reflow-row" role="group" aria-label="Confirm board clear" data-i18n-aria-label="meeting.boardClearBarAria" hidden>
      <span id="meeting-board-clear-confirm-label" class="meeting-board-clear-confirm-label" data-i18n="meeting.boardClearConfirmPrompt">Clear shared board for everyone?</span>
      <div class="meeting-board-clear-confirm-actions reflow-row">
        <button id="meeting-board-clear-confirm-btn" type="button" class="meeting-tool-btn meeting-tool-btn-danger target-min reflow-btn" data-i18n="meeting.boardClearConfirm">Confirm clear</button>
        <button id="meeting-board-clear-cancel" type="button" class="meeting-tool-btn target-min reflow-btn" data-i18n="meeting.boardClearCancel">Cancel</button>
      </div>
    </div>
    <div id="meeting-board-pages-bar" class="meeting-board-pages-bar reflow-row">
      <div id="meeting-board-pages-tabs" class="meeting-board-pages-tabs" role="tablist" aria-label="Whiteboard pages" data-i18n-aria-label="meeting.boardPagesAria"></div>
      <div class="meeting-board-pages-meta">
        <div id="meeting-board-page-actions" class="meeting-board-page-actions" role="group" aria-label="Active whiteboard page actions" data-i18n-aria-label="meeting.boardPageActionsAria">
          <button id="meeting-board-page-rename" type="button" class="meeting-board-page-action-btn meeting-board-page-rename-btn target-min" aria-label="Rename Page 1"><span aria-hidden="true">✎</span></button>
          <input id="meeting-board-page-rename-input" type="text" class="meeting-board-page-rename-input" maxlength="32" aria-label="Page title" data-i18n-aria-label="meeting.boardPageRenameInputAria" hidden />
          <button id="meeting-board-page-delete" type="button" class="meeting-board-page-action-btn meeting-board-page-delete-btn target-min" aria-controls="meeting-board-page-delete-confirm" aria-expanded="false" aria-label="Delete Page 1" hidden><span aria-hidden="true">×</span></button>
        </div>
        <span id="meeting-board-pages-count" class="meeting-board-pages-count">1 / 6 pages</span>
        <button id="meeting-board-page-add" type="button" class="meeting-board-page-add-btn target-min reflow-btn" data-i18n="meeting.boardPageAdd" aria-label="Add whiteboard page" data-i18n-aria-label="meeting.boardPageAddAria">+ Page</button>
      </div>
    </div>
    <div id="meeting-board-page-delete-confirm" class="meeting-board-clear-confirm meeting-board-page-delete-confirm reflow-row" role="group" aria-label="Confirm page deletion" data-i18n-aria-label="meeting.boardPageDeleteBarAria" hidden>
      <span id="meeting-board-page-delete-confirm-label" class="meeting-board-clear-confirm-label meeting-board-page-delete-confirm-label">Delete page and its drawings for everyone?</span>
      <div class="meeting-board-clear-confirm-actions meeting-board-page-delete-confirm-actions reflow-row">
        <button id="meeting-board-page-delete-confirm-btn" type="button" class="meeting-tool-btn meeting-tool-btn-danger target-min reflow-btn" data-i18n="meeting.boardPageDeleteConfirm">Confirm delete</button>
        <button id="meeting-board-page-delete-cancel" type="button" class="meeting-tool-btn target-min reflow-btn" data-i18n="meeting.boardPageDeleteCancel">Cancel</button>
      </div>
    </div>
    <div id="meeting-board-stage" class="meeting-board-stage">
      <div id="meeting-board-images-layer" class="meeting-board-images-layer" aria-hidden="true"></div>
      <canvas id="meeting-board-canvas" class="meeting-board-canvas" width="960" height="540" tabindex="0" role="img" aria-label="Shared meeting whiteboard canvas" data-i18n-aria-label="meeting.boardCanvasAria" aria-describedby="meeting-board-hint"></canvas>
      <div id="meeting-board-items-layer" class="meeting-board-items-layer" role="group" data-passthrough="true" aria-label="Whiteboard items" data-i18n-aria-label="meeting.boardItemsAria"></div>
      <div id="meeting-board-cursors-layer" class="meeting-board-cursors-layer" aria-hidden="true"></div>
      <div id="meeting-board-viewport-controls" class="meeting-board-viewport-controls" role="group" aria-label="Whiteboard viewport controls" data-i18n-aria-label="meeting.boardViewportAria">
        <button id="meeting-board-zoom-out" type="button" class="meeting-board-viewport-btn target-min" aria-label="Zoom out" data-i18n-aria-label="meeting.boardZoomOutAria">−</button>
        <span id="meeting-board-zoom-label" class="meeting-board-zoom-label">100%</span>
        <button id="meeting-board-zoom-in" type="button" class="meeting-board-viewport-btn target-min" aria-label="Zoom in" data-i18n-aria-label="meeting.boardZoomInAria">+</button>
        <button id="meeting-board-fit" type="button" class="meeting-board-viewport-btn meeting-board-fit-btn target-min" data-i18n="meeting.boardFit">Fit</button>
        <span class="meeting-board-viewport-divider" aria-hidden="true"></span>
        <button id="meeting-board-follow" type="button" class="meeting-board-viewport-btn meeting-board-follow-btn target-min" aria-pressed="false" data-i18n="meeting.boardFollowNoPresenter" disabled>No presenter</button>
        <button id="meeting-board-cursors-toggle" type="button" class="meeting-board-viewport-btn meeting-board-cursors-btn target-min" aria-pressed="true" data-i18n="meeting.boardCursors">Cursors</button>
      </div>
      <div id="meeting-board-minimap" class="meeting-board-minimap" role="region" aria-label="Whiteboard minimap" data-i18n-aria-label="meeting.boardMinimapAria">
        <canvas id="meeting-board-minimap-canvas" class="meeting-board-minimap-canvas" width="160" height="96" tabindex="0" role="img" aria-label="Whiteboard minimap viewport navigator" data-i18n-aria-label="meeting.boardMinimapCanvasAria" aria-describedby="meeting-board-hint"></canvas>
      </div>
      <div id="meeting-board-templates-popover" class="meeting-board-templates-popover" role="dialog" aria-label="Workshop templates" data-i18n-aria-label="meeting.boardTemplatesAria" data-world-wheel-ignore="true" hidden>
        <div class="meeting-board-templates-header">
          <span class="meeting-board-templates-title" data-i18n="meeting.boardTemplatesTitle">Workshop templates</span>
          <div class="meeting-board-template-mode" role="group" aria-label="Template target page" data-i18n-aria-label="meeting.boardTemplateTargetAria">
            <button id="meeting-board-template-mode-new" type="button" class="meeting-board-template-mode-btn target-min" data-template-mode="new_page" aria-pressed="true" data-i18n="meeting.boardTemplateModeNew">New page</button>
            <button id="meeting-board-template-mode-current" type="button" class="meeting-board-template-mode-btn target-min" data-template-mode="current_page" aria-pressed="false" data-i18n="meeting.boardTemplateModeCurrent">Current page</button>
          </div>
        </div>
        <div id="meeting-board-template-existing-prompt" class="meeting-board-template-existing-prompt" role="group" aria-label="Template target confirmation" hidden>
          <span id="meeting-board-template-existing-label" class="meeting-board-template-existing-label" data-i18n="meeting.boardTemplateExistingPrompt">Current page already has content. Add on a new page or append here?</span>
          <div class="meeting-board-template-existing-actions">
            <button id="meeting-board-template-existing-new" type="button" class="meeting-tool-btn target-min" data-i18n="meeting.boardTemplateExistingNewPage">Add on new page</button>
            <button id="meeting-board-template-existing-append" type="button" class="meeting-tool-btn target-min" data-i18n="meeting.boardTemplateExistingAppend">Append to current page</button>
            <button id="meeting-board-template-existing-cancel" type="button" class="meeting-tool-btn target-min" data-i18n="meeting.boardTemplateExistingCancel">Cancel</button>
          </div>
        </div>
        <div class="meeting-board-templates-grid">
          <button id="meeting-board-template-retro" type="button" class="meeting-board-template-card" data-board-template="retro">
            <span class="meeting-board-template-preview meeting-board-template-preview-retro" aria-hidden="true">
              <span class="mb-tp-col mb-tp-mint"></span>
              <span class="mb-tp-col mb-tp-amber"></span>
              <span class="mb-tp-col mb-tp-coral"></span>
            </span>
            <span class="meeting-board-template-name" data-i18n="meeting.boardTemplateRetro">Retro</span>
          </button>
          <button id="meeting-board-template-kanban" type="button" class="meeting-board-template-card" data-board-template="kanban">
            <span class="meeting-board-template-preview meeting-board-template-preview-kanban" aria-hidden="true">
              <span class="mb-tp-lane"><span class="mb-tp-bar"></span><span class="mb-tp-card"></span></span>
              <span class="mb-tp-lane"><span class="mb-tp-bar"></span><span class="mb-tp-card mb-tp-card-tall"></span></span>
              <span class="mb-tp-lane"><span class="mb-tp-bar"></span><span class="mb-tp-card mb-tp-card-short"></span></span>
            </span>
            <span class="meeting-board-template-name" data-i18n="meeting.boardTemplateKanban">Kanban</span>
          </button>
          <button id="meeting-board-template-brainstorm" type="button" class="meeting-board-template-card" data-board-template="brainstorm">
            <span class="meeting-board-template-preview meeting-board-template-preview-brainstorm" aria-hidden="true">
              <span class="mb-tp-hub"></span>
              <span class="mb-tp-node mb-tp-node-tl"></span>
              <span class="mb-tp-node mb-tp-node-br"></span>
            </span>
            <span class="meeting-board-template-name" data-i18n="meeting.boardTemplateBrainstorm">Brainstorm</span>
          </button>
          <button id="meeting-board-template-matrix" type="button" class="meeting-board-template-card" data-board-template="matrix_2x2">
            <span class="meeting-board-template-preview meeting-board-template-preview-matrix" aria-hidden="true">
              <span class="mb-tp-quad"></span>
              <span class="mb-tp-quad"></span>
              <span class="mb-tp-quad"></span>
              <span class="mb-tp-quad"></span>
            </span>
            <span class="meeting-board-template-name" data-i18n="meeting.boardTemplateMatrix">2x2 Matrix</span>
          </button>
        </div>
      </div>
      <div id="meeting-board-export-menu" class="meeting-board-export-menu" role="menu" aria-label="Export whiteboard options" data-i18n-aria-label="meeting.boardExportMenuAria" hidden>
        <button id="meeting-board-export-current-png" type="button" class="meeting-board-export-menu-item target-min" role="menuitem" data-i18n="meeting.boardExportCurrentPng">Current page (PNG)</button>
        <button id="meeting-board-export-all-png" type="button" class="meeting-board-export-menu-item target-min" role="menuitem" data-i18n="meeting.boardExportAllPng">All pages stitched (PNG)</button>
        <button id="meeting-board-export-all-pdf" type="button" class="meeting-board-export-menu-item target-min" role="menuitem" data-i18n="meeting.boardExportAllPdf">All pages (PDF)</button>
      </div>
    </div>
    <div class="meeting-board-footer reflow-row">
      <p id="meeting-board-status" class="meeting-board-status" role="status" aria-live="polite" aria-atomic="true" data-state="synced">Shared board · Empty · Synced</p>
      <span id="meeting-board-hint" class="meeting-board-hint" data-i18n="meeting.boardKeyboardHint">Paste (Ctrl+V) or drop PNG, JPEG, WebP · Arrows to move · Space/Enter to draw · Hand tool or minimap + Arrows/Home to pan · Scroll or Space + drag to pan · Ctrl/Cmd + scroll to zoom</span>
    </div>`;

export const MEETING_BOARD_BODY_HTML = `  <div id="meeting-board-body" class="meeting-board-body" role="tabpanel" aria-labelledby="meeting-board-toggle" hidden>
${MEETING_BOARD_BODY_INNER_HTML}
  </div>`;

function isInteractiveDescendantTarget(target, root) {
  let node = target;
  while (node && node !== root) {
    const tag = String(node.tagName || '').toUpperCase();
    if (
      tag === 'INPUT' ||
      tag === 'TEXTAREA' ||
      tag === 'SELECT' ||
      tag === 'BUTTON' ||
      tag === 'A' ||
      node.isContentEditable
    ) {
      return true;
    }
    node = node.parentNode ?? node.parentElement ?? null;
  }
  return false;
}

function resolveMeetingSpot(packet, meetingSpots) {
  if (!packet || typeof packet.spotId !== 'string' || !packet.spotId) return null;
  return meetingSpots.find((s) => s.id === packet.spotId) ?? null;
}

function dispatchMeetingToast(title, detail, dedupeKey, { showToast, announcer, announcement }) {
  showToast?.(title, detail, { announce: false });
  announcer?.announcePolite?.(announcement ?? detail, {
    dedupeKey,
    forceRepeat: true,
  });
}

function dispatchMeetingPacketFeedback(
  packet,
  {
    self,
    others,
    blockedPeers,
    quietMode,
    actorIdKey = 'actorId',
    actorNameKey = 'actorName',
    title,
    detail,
    announcement,
    dedupeKey,
    showToast,
    announcer,
    playBell = null,
    celebrate = null,
  },
) {
  const actorId = packet?.[actorIdKey] ?? null;
  const isSelfActor = Boolean(self && actorId && actorId === self.id);
  if (isSelfActor || quietMode) return;
  if (actorId && blockedPeers?.has?.(actorId)) return;
  const actorName = resolveMeetingActorName(packet?.[actorNameKey], actorId, others, self);
  playBell?.();
  celebrate?.();
  dispatchMeetingToast(
    typeof title === 'function' ? title(actorName) : title,
    typeof detail === 'function' ? detail(actorName) : detail,
    dedupeKey,
    {
      showToast,
      announcer,
      announcement: typeof announcement === 'function' ? announcement(actorName) : announcement,
    },
  );
}

export function mountMeetingBoardBody(
  boardBodyEl = null,
  { getElementById = null, applyStaticLocale = null } = {},
) {
  const target =
    boardBodyEl ??
    getElementById?.('meeting-board-body') ??
    (typeof document !== 'undefined' ? document.getElementById('meeting-board-body') : null);
  if (!target) return null;
  const alreadyMounted = Boolean(
    getElementById?.('meeting-board-canvas') ?? target.querySelector?.('#meeting-board-canvas'),
  );
  if (!alreadyMounted && 'innerHTML' in target) {
    target.innerHTML = MEETING_BOARD_BODY_INNER_HTML;
    applyStaticLocale?.(target);
  }
  return target;
}

const WHITEBOARD_BASE_WIDTH = 480;
const WHITEBOARD_PREVIEW_MAX_POINTS = MEETING_WHITEBOARD_MAX_POINTS_PER_STROKE * 2;
const WHITEBOARD_EXPORT_WIDTH = 960;
const WHITEBOARD_EXPORT_HEIGHT = 540;
const WHITEBOARD_EXPORT_MAX_WIDTH = 2560;
const WHITEBOARD_EXPORT_MAX_HEIGHT = 1440;
const WHITEBOARD_EXPORT_HEADER_HEIGHT = 36;
const WHITEBOARD_STITCH_MAX_HEIGHT = 8192;
const WHITEBOARD_STITCH_MAX_PIXELS = 16_777_216;
const WHITEBOARD_GRID_BASE_STEP = 20;
const WHITEBOARD_BG_COLOR = '#0a0c21';
const WHITEBOARD_DOT_COLOR = 'rgba(60, 232, 201, 0.18)';
const WHITEBOARD_ITEM_TOOL_SET = new Set(['sticky', 'text', 'rect', 'circle', 'arrow']);
const WHITEBOARD_STICKY_FILLS = Object.freeze({
  '#3ce8c9': 'rgba(45, 212, 191, 0.22)',
  '#fabc45': 'rgba(238, 152, 0, 0.22)',
  '#ffb4ab': 'rgba(255, 165, 174, 0.22)',
  '#e0e0fe': 'rgba(218, 226, 253, 0.18)',
});

export function clampWhiteboardCamera(camera) {
  const rawZoom = Number.isFinite(camera?.zoom)
    ? camera.zoom
    : MEETING_WHITEBOARD_DEFAULT_CAMERA.zoom;
  const zoom = Math.min(
    MEETING_WHITEBOARD_MAX_ZOOM,
    Math.max(MEETING_WHITEBOARD_MIN_ZOOM, rawZoom),
  );
  const rawCenterX = Number.isFinite(camera?.centerX)
    ? camera.centerX
    : MEETING_WHITEBOARD_DEFAULT_CAMERA.centerX;
  const rawCenterY = Number.isFinite(camera?.centerY)
    ? camera.centerY
    : MEETING_WHITEBOARD_DEFAULT_CAMERA.centerY;
  const centerX = Math.min(
    MEETING_WHITEBOARD_WORLD_MAX,
    Math.max(MEETING_WHITEBOARD_WORLD_MIN, rawCenterX),
  );
  const centerY = Math.min(
    MEETING_WHITEBOARD_WORLD_MAX,
    Math.max(MEETING_WHITEBOARD_WORLD_MIN, rawCenterY),
  );
  return {
    centerX: Math.round(centerX * 10_000) / 10_000,
    centerY: Math.round(centerY * 10_000) / 10_000,
    zoom: Math.round(zoom * 1_000) / 1_000,
  };
}

export function worldToScreen(wx, wy, camera, viewportWidth, viewportHeight) {
  const cam = camera ?? MEETING_WHITEBOARD_DEFAULT_CAMERA;
  const zoom = Number.isFinite(cam.zoom) && cam.zoom > 0 ? cam.zoom : 1;
  const cx = Number.isFinite(cam.centerX) ? cam.centerX : 0.5;
  const cy = Number.isFinite(cam.centerY) ? cam.centerY : 0.5;
  return [((wx - cx) * zoom + 0.5) * viewportWidth, ((wy - cy) * zoom + 0.5) * viewportHeight];
}

export function screenToWorld(sx, sy, camera, viewportWidth, viewportHeight) {
  const cam = camera ?? MEETING_WHITEBOARD_DEFAULT_CAMERA;
  const zoom = Number.isFinite(cam.zoom) && cam.zoom > 0 ? cam.zoom : 1;
  const cx = Number.isFinite(cam.centerX) ? cam.centerX : 0.5;
  const cy = Number.isFinite(cam.centerY) ? cam.centerY : 0.5;
  const safeW = viewportWidth > 0 ? viewportWidth : 1;
  const safeH = viewportHeight > 0 ? viewportHeight : 1;
  const rawX = (sx / safeW - 0.5) / zoom + cx;
  const rawY = (sy / safeH - 0.5) / zoom + cy;
  const x = Math.min(MEETING_WHITEBOARD_WORLD_MAX, Math.max(MEETING_WHITEBOARD_WORLD_MIN, rawX));
  const y = Math.min(MEETING_WHITEBOARD_WORLD_MAX, Math.max(MEETING_WHITEBOARD_WORLD_MIN, rawY));
  return [Math.round(x * 10_000) / 10_000, Math.round(y * 10_000) / 10_000];
}

export function computeWhiteboardContentBounds(strokes, items) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const includePoint = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };
  if (Array.isArray(strokes)) {
    for (const stroke of strokes) {
      if (!Array.isArray(stroke?.points)) continue;
      for (const pt of stroke.points) {
        if (Array.isArray(pt) && pt.length >= 2) {
          includePoint(pt[0], pt[1]);
        }
      }
    }
  }
  if (Array.isArray(items)) {
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      if (item.type === 'arrow') {
        includePoint(item.x, item.y);
        includePoint(item.x2 ?? item.x, item.y2 ?? item.y);
      } else {
        const x = item.x ?? 0;
        const y = item.y ?? 0;
        const w = item.w ?? 0.18;
        const h = item.h ?? 0.16;
        includePoint(x, y);
        includePoint(x + w, y + h);
      }
    }
  }
  if (!Number.isFinite(minX)) return null;
  return { minX, minY, maxX, maxY };
}

export function computeFitWhiteboardCamera(strokes, items, padding = 0.12) {
  const bounds = computeWhiteboardContentBounds(strokes, items);
  if (!bounds) return { ...MEETING_WHITEBOARD_DEFAULT_CAMERA };
  const pad = Number.isFinite(padding) && padding >= 0 ? padding : 0.12;
  const spanX = Math.max(0.25, bounds.maxX - bounds.minX + pad * 2);
  const spanY = Math.max(0.25, bounds.maxY - bounds.minY + pad * 2);
  const zoom = Math.min(1 / spanX, 1 / spanY, 1.5);
  return clampWhiteboardCamera({
    centerX: (bounds.minX + bounds.maxX) / 2,
    centerY: (bounds.minY + bounds.maxY) / 2,
    zoom,
  });
}

const whiteboardMinimapCache = new WeakMap();

function invalidateWhiteboardMinimapCache(canvas) {
  if (canvas) {
    whiteboardMinimapCache.delete(canvas);
  }
}

function drawWhiteboardMinimapStatic(ctx, strokes, items, width, height) {
  const toMiniX = (wx) =>
    ((wx - MEETING_WHITEBOARD_WORLD_MIN) / MEETING_WHITEBOARD_WORLD_SPAN) * width;
  const toMiniY = (wy) =>
    ((wy - MEETING_WHITEBOARD_WORLD_MIN) / MEETING_WHITEBOARD_WORLD_SPAN) * height;

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#0a0e19';
  ctx.fillRect(0, 0, width, height);

  // Subtle origin [0, 1] frame guide
  ctx.save();
  ctx.strokeStyle = 'rgba(87, 241, 219, 0.18)';
  ctx.lineWidth = 1;
  ctx.strokeRect?.(
    toMiniX(0),
    toMiniY(0),
    width / MEETING_WHITEBOARD_WORLD_SPAN,
    height / MEETING_WHITEBOARD_WORLD_SPAN,
  );

  // Plot stroke bounds
  if (Array.isArray(strokes)) {
    for (const stroke of strokes) {
      if (
        stroke?.tool === 'eraser' ||
        !Array.isArray(stroke?.points) ||
        stroke.points.length === 0
      ) {
        continue;
      }
      let sMinX = Infinity;
      let sMinY = Infinity;
      let sMaxX = -Infinity;
      let sMaxY = -Infinity;
      for (const pt of stroke.points) {
        if (!Array.isArray(pt) || pt.length < 2) continue;
        if (pt[0] < sMinX) sMinX = pt[0];
        if (pt[1] < sMinY) sMinY = pt[1];
        if (pt[0] > sMaxX) sMaxX = pt[0];
        if (pt[1] > sMaxY) sMaxY = pt[1];
      }
      if (!Number.isFinite(sMinX)) continue;
      const rx = toMiniX(sMinX);
      const ry = toMiniY(sMinY);
      const rw = Math.max(2, toMiniX(sMaxX) - rx);
      const rh = Math.max(2, toMiniY(sMaxY) - ry);
      ctx.fillStyle = stroke.color || MEETING_WHITEBOARD_DEFAULT_COLOR;
      ctx.fillRect(rx, ry, rw, rh);
    }
  }

  // Plot simplified items
  if (Array.isArray(items)) {
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      const color = item.color || MEETING_WHITEBOARD_DEFAULT_COLOR;
      if (item.type === 'arrow') {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(toMiniX(item.x ?? 0), toMiniY(item.y ?? 0));
        ctx.lineTo(toMiniX(item.x2 ?? item.x ?? 0), toMiniY(item.y2 ?? item.y ?? 0));
        ctx.stroke();
      } else if (item.type === 'image') {
        const rx = toMiniX(item.x ?? 0);
        const ry = toMiniY(item.y ?? 0);
        const rw = Math.max(4, ((item.w ?? 0.42) / MEETING_WHITEBOARD_WORLD_SPAN) * width);
        const rh = Math.max(4, ((item.h ?? 0.32) / MEETING_WHITEBOARD_WORLD_SPAN) * height);
        ctx.fillStyle = '#27293b';
        ctx.fillRect(rx, ry, rw, rh);
        ctx.strokeStyle = '#4eead2';
        ctx.lineWidth = 1;
        ctx.strokeRect?.(rx, ry, rw, rh);
      } else {
        const rx = toMiniX(item.x ?? 0);
        const ry = toMiniY(item.y ?? 0);
        const rw = Math.max(3, ((item.w ?? 0.18) / MEETING_WHITEBOARD_WORLD_SPAN) * width);
        const rh = Math.max(3, ((item.h ?? 0.16) / MEETING_WHITEBOARD_WORLD_SPAN) * height);
        ctx.fillStyle = color;
        ctx.fillRect(rx, ry, rw, rh);
      }
    }
  }
  ctx.restore();
}

function drawWhiteboardMinimapViewport(ctx, camera, width, height) {
  const toMiniX = (wx) =>
    ((wx - MEETING_WHITEBOARD_WORLD_MIN) / MEETING_WHITEBOARD_WORLD_SPAN) * width;
  const toMiniY = (wy) =>
    ((wy - MEETING_WHITEBOARD_WORLD_MIN) / MEETING_WHITEBOARD_WORLD_SPAN) * height;

  ctx.save();
  const cam = clampWhiteboardCamera(camera);
  const visW = 1 / cam.zoom;
  const visH = 1 / cam.zoom;
  const rawVw = (visW / MEETING_WHITEBOARD_WORLD_SPAN) * width;
  const rawVh = (visH / MEETING_WHITEBOARD_WORLD_SPAN) * height;
  const vw = Math.max(8, rawVw);
  const vh = Math.max(6, rawVh);
  const vcx = toMiniX(cam.centerX);
  const vcy = toMiniY(cam.centerY);
  const vx = vcx - vw / 2;
  const vy = vcy - vh / 2;
  ctx.fillStyle = 'rgba(87, 241, 219, 0.12)';
  ctx.fillRect(vx, vy, vw, vh);
  ctx.strokeStyle = '#57f1db';
  ctx.lineWidth = 1.5;
  if (typeof ctx.strokeRect === 'function') {
    ctx.strokeRect(vx, vy, vw, vh);
  } else {
    ctx.beginPath();
    ctx.moveTo(vx, vy);
    ctx.lineTo(vx + vw, vy);
    ctx.lineTo(vx + vw, vy + vh);
    ctx.lineTo(vx, vy + vh);
    ctx.closePath?.();
    ctx.stroke();
  }
  ctx.restore();
}

export function renderWhiteboardMinimap(
  canvas,
  strokes,
  items,
  camera = MEETING_WHITEBOARD_DEFAULT_CAMERA,
  cacheOptions = null,
) {
  if (!canvas || typeof canvas.getContext !== 'function') return false;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  const width = canvas.width > 0 ? canvas.width : 160;
  const height = canvas.height > 0 ? canvas.height : 96;

  if (typeof ctx.drawImage === 'function') {
    let entry = whiteboardMinimapCache.get(canvas);
    if (!entry) {
      const targetDoc =
        cacheOptions?.doc ??
        canvas.ownerDocument ??
        (typeof document !== 'undefined' ? document : null);
      if (targetDoc && typeof targetDoc.createElement === 'function') {
        const offscreen = targetDoc.createElement('canvas');
        const offscreenCtx = offscreen?.getContext?.('2d') ?? null;
        if (offscreenCtx) {
          entry = {
            canvas: offscreen,
            ctx: offscreenCtx,
            zoneId: undefined,
            pageId: undefined,
            revision: undefined,
            strokes: null,
            strokeCount: -1,
            items: null,
            itemCount: -1,
            width: 0,
            height: 0,
          };
          whiteboardMinimapCache.set(canvas, entry);
        }
      }
    }
    if (entry) {
      const zoneId = cacheOptions?.zoneId ?? null;
      const pageId = cacheOptions?.pageId ?? null;
      const revision = cacheOptions?.revision ?? null;
      const strokeCount = Array.isArray(strokes) ? strokes.length : -1;
      const itemCount = Array.isArray(items) ? items.length : -1;
      const stale =
        entry.zoneId !== zoneId ||
        entry.pageId !== pageId ||
        entry.revision !== revision ||
        entry.strokes !== strokes ||
        entry.strokeCount !== strokeCount ||
        entry.items !== items ||
        entry.itemCount !== itemCount ||
        entry.width !== width ||
        entry.height !== height;
      if (stale) {
        if (entry.canvas.width !== width) entry.canvas.width = width;
        if (entry.canvas.height !== height) entry.canvas.height = height;
        drawWhiteboardMinimapStatic(entry.ctx, strokes, items, width, height);
        entry.zoneId = zoneId;
        entry.pageId = pageId;
        entry.revision = revision;
        entry.strokes = strokes;
        entry.strokeCount = strokeCount;
        entry.items = items;
        entry.itemCount = itemCount;
        entry.width = width;
        entry.height = height;
      }
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(entry.canvas, 0, 0);
      drawWhiteboardMinimapViewport(ctx, camera, width, height);
      return true;
    }
  }

  drawWhiteboardMinimapStatic(ctx, strokes, items, width, height);
  drawWhiteboardMinimapViewport(ctx, camera, width, height);
  return true;
}

export function downsampleWhiteboardPoints(
  points,
  maxPoints = MEETING_WHITEBOARD_MAX_POINTS_PER_STROKE,
) {
  if (!Array.isArray(points) || points.length <= maxPoints) return points ?? [];
  if (maxPoints <= 1) return [points[0]];
  const sampled = [];
  const lastIndex = points.length - 1;
  for (let i = 0; i < maxPoints; i += 1) {
    const idx = Math.round((i * lastIndex) / (maxPoints - 1));
    sampled.push(points[idx]);
  }
  return sampled;
}

function compactWhiteboardPreviewPoints(points, maxPoints = WHITEBOARD_PREVIEW_MAX_POINTS) {
  if (!Array.isArray(points) || points.length <= maxPoints) return points ?? [];
  const tailCount = Math.min(Math.floor(maxPoints / 4), Math.max(1, points.length - 2));
  const prefixCount = Math.max(2, Math.floor(maxPoints / 2));
  const splitIdx = points.length - tailCount;
  const compactedPrefix = downsampleWhiteboardPoints(points.slice(0, splitIdx), prefixCount);
  return compactedPrefix.concat(points.slice(splitIdx));
}

function drawWhiteboardStroke(
  ctx,
  stroke,
  width,
  height,
  camera = MEETING_WHITEBOARD_DEFAULT_CAMERA,
) {
  if (!ctx || !stroke || !Array.isArray(stroke.points) || stroke.points.length === 0) return;
  const cam = camera ?? MEETING_WHITEBOARD_DEFAULT_CAMERA;
  const zoom = Number.isFinite(cam.zoom) && cam.zoom > 0 ? cam.zoom : 1;
  const scale = (width / WHITEBOARD_BASE_WIDTH) * zoom;
  const lineWidth = Math.max(1, (stroke.width ?? MEETING_WHITEBOARD_DEFAULT_PEN_WIDTH) * scale);
  const pts = stroke.points;
  // Viewport culling when zoomed/panned
  const halfW = 0.5 / zoom;
  const halfH = 0.5 / zoom;
  const margin = Math.max(0.05, lineWidth / Math.max(1, Math.min(width, height)) / zoom);
  const visMinX = cam.centerX - halfW - margin;
  const visMaxX = cam.centerX + halfW + margin;
  const visMinY = cam.centerY - halfH - margin;
  const visMaxY = cam.centerY + halfH + margin;
  let anyVisible = false;
  for (let i = 0; i < pts.length; i += 1) {
    const [wx, wy] = pts[i];
    if (wx >= visMinX && wx <= visMaxX && wy >= visMinY && wy <= visMaxY) {
      anyVisible = true;
      break;
    }
  }
  if (!anyVisible && pts.length > 1) {
    let sMinX = Infinity;
    let sMaxX = -Infinity;
    let sMinY = Infinity;
    let sMaxY = -Infinity;
    for (let i = 0; i < pts.length; i += 1) {
      const [wx, wy] = pts[i];
      if (wx < sMinX) sMinX = wx;
      if (wx > sMaxX) sMaxX = wx;
      if (wy < sMinY) sMinY = wy;
      if (wy > sMaxY) sMaxY = wy;
    }
    if (sMaxX < visMinX || sMinX > visMaxX || sMaxY < visMinY || sMinY > visMaxY) {
      return;
    }
  } else if (!anyVisible) {
    return;
  }

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = lineWidth;
  if (stroke.tool === 'eraser') {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.strokeStyle = 'rgba(0, 0, 0, 1)';
    ctx.fillStyle = 'rgba(0, 0, 0, 1)';
  } else {
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = stroke.color || MEETING_WHITEBOARD_DEFAULT_COLOR;
    ctx.fillStyle = stroke.color || MEETING_WHITEBOARD_DEFAULT_COLOR;
  }
  if (pts.length === 1) {
    const [sx, sy] = worldToScreen(pts[0][0], pts[0][1], cam, width, height);
    ctx.beginPath();
    ctx.arc(sx, sy, lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    const [x0, y0] = worldToScreen(pts[0][0], pts[0][1], cam, width, height);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    for (let i = 1; i < pts.length; i += 1) {
      const [sx, sy] = worldToScreen(pts[i][0], pts[i][1], cam, width, height);
      ctx.lineTo(sx, sy);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function resolveWhiteboardCanvasSize(canvas, { rect = null, dpr = null } = {}) {
  const targetRect =
    rect ??
    (typeof canvas.getBoundingClientRect === 'function' ? canvas.getBoundingClientRect() : null);
  const cssWidth = targetRect && targetRect.width > 0 ? targetRect.width : 480;
  const cssHeight =
    targetRect && targetRect.height > 0 ? targetRect.height : Math.round((cssWidth * 9) / 16);
  const pixelRatio =
    Number.isFinite(dpr) && dpr > 0
      ? dpr
      : typeof window !== 'undefined' && Number.isFinite(window.devicePixelRatio)
        ? Math.min(2, Math.max(1, window.devicePixelRatio))
        : 1;
  return {
    targetWidth: Math.max(1, Math.round(cssWidth * pixelRatio)),
    targetHeight: Math.max(1, Math.round(cssHeight * pixelRatio)),
  };
}

export function formatWhiteboardExportFilename(spotId, pageTitle = '', extension = 'png') {
  const cleanSpot =
    String(spotId || 'board')
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'board';
  const cleanPage = String(pageTitle || 'page-1')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  const cleanExt =
    String(extension || 'png')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '') || 'png';
  return cleanPage
    ? `meeting-board-${cleanSpot}-${cleanPage}.${cleanExt}`
    : `meeting-board-${cleanSpot}.${cleanExt}`;
}

export function formatWhiteboardMultiPageExportFilename(spotId, extension = 'png') {
  const cleanSpot =
    String(spotId || 'board')
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'board';
  const cleanExt =
    String(extension || 'png')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '') || 'png';
  return `meeting-board-${cleanSpot}-all-pages.${cleanExt}`;
}

function drawWhiteboardKeyboardCursor(ctx, cursor, width, height) {
  if (!ctx || !cursor || typeof cursor !== 'object') return;
  if (!Number.isFinite(cursor.x) || !Number.isFinite(cursor.y)) return;
  const cx = Math.min(1, Math.max(0, cursor.x)) * width;
  const cy = Math.min(1, Math.max(0, cursor.y)) * height;
  const scale = Math.max(0.75, width / WHITEBOARD_BASE_WIDTH);
  const radius = Math.round(9 * scale);
  const arm = Math.round(14 * scale);
  const isDrawing = Boolean(cursor.drawing);
  const isEraser = cursor.tool === 'eraser';
  const accentColor = isEraser ? '#ffffff' : cursor.color || MEETING_WHITEBOARD_DEFAULT_COLOR;

  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Outer dark contrast halo
  ctx.strokeStyle = '#140d23';
  ctx.lineWidth = Math.max(3, 4 * scale);
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();

  // Inner bright reticle ring
  ctx.strokeStyle = isDrawing ? accentColor : '#ffcf87';
  ctx.lineWidth = Math.max(1.5, 2 * scale);
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();

  // Crosshair ticks
  ctx.beginPath();
  ctx.moveTo(cx - arm, cy);
  ctx.lineTo(cx - radius - 2, cy);
  ctx.moveTo(cx + radius + 2, cy);
  ctx.lineTo(cx + arm, cy);
  ctx.moveTo(cx, cy - arm);
  ctx.lineTo(cx, cy - radius - 2);
  ctx.moveTo(cx, cy + radius + 2);
  ctx.lineTo(cx, cy + arm);
  ctx.stroke();

  // Center dot (larger and accented while drawing)
  ctx.fillStyle = isDrawing ? accentColor : '#ffcf87';
  ctx.beginPath();
  ctx.arc(cx, cy, isDrawing ? Math.max(3, 3.5 * scale) : Math.max(2, 2.2 * scale), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function renderWhiteboardCanvas(
  canvas,
  strokes,
  {
    previewStroke = null,
    dpr = null,
    camera = MEETING_WHITEBOARD_DEFAULT_CAMERA,
    keyboardCursor = null,
  } = {},
) {
  if (!canvas || typeof canvas.getContext !== 'function') return false;
  const { targetWidth, targetHeight } = resolveWhiteboardCanvasSize(canvas, { dpr });
  if (canvas.width !== targetWidth) canvas.width = targetWidth;
  if (canvas.height !== targetHeight) canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  ctx.clearRect(0, 0, targetWidth, targetHeight);
  if (Array.isArray(strokes)) {
    for (const stroke of strokes) {
      drawWhiteboardStroke(ctx, stroke, targetWidth, targetHeight, camera);
    }
  }
  if (previewStroke) {
    drawWhiteboardStroke(ctx, previewStroke, targetWidth, targetHeight, camera);
  }
  if (keyboardCursor) {
    drawWhiteboardKeyboardCursor(ctx, keyboardCursor, targetWidth, targetHeight);
  }
  return true;
}

const WHITEBOARD_CURSOR_THEMES = Object.freeze([
  Object.freeze({ arrow: '#38e8c6', bg: '#38e8c6', text: '#00382e' }),
  Object.freeze({ arrow: '#ffc640', bg: '#ffc640', text: '#261a00' }),
  Object.freeze({ arrow: '#ffbfc4', bg: '#ffbfc4', text: '#400010' }),
  Object.freeze({ arrow: '#c8d4ff', bg: '#c8d4ff', text: '#101836' }),
  Object.freeze({ arrow: '#7dd3fc', bg: '#7dd3fc', text: '#082032' }),
  Object.freeze({ arrow: '#a3e635', bg: '#a3e635', text: '#1a2e05' }),
]);
const WHITEBOARD_CURSOR_FADE_WINDOW_MS = 400;
const WHITEBOARD_CURSOR_SVG_NS = 'http://www.w3.org/2000/svg';
const whiteboardCursorNodeMeta = new WeakMap();

export function getWhiteboardCursorTheme(actorId) {
  const key = typeof actorId === 'string' ? actorId : '';
  let hash = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const index = (hash >>> 0) % WHITEBOARD_CURSOR_THEMES.length;
  return WHITEBOARD_CURSOR_THEMES[index];
}

export function renderWhiteboardCursorsLayer(
  layerEl,
  cursors,
  {
    camera = MEETING_WHITEBOARD_DEFAULT_CAMERA,
    activePageId = MEETING_WHITEBOARD_DEFAULT_PAGE_ID,
    width = 0,
    height = 0,
    visible = true,
    nowMs = Date.now(),
    idleMs = MEETING_WHITEBOARD_CURSOR_IDLE_MS,
    doc = null,
  } = {},
) {
  if (!layerEl) return 0;
  const ownerDoc =
    doc ?? layerEl.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
  const stageW = Number.isFinite(width) && width > 0 ? width : 0;
  const stageH = Number.isFinite(height) && height > 0 ? height : 0;
  const safeIdleMs =
    Number.isFinite(idleMs) && idleMs > 0 ? idleMs : MEETING_WHITEBOARD_CURSOR_IDLE_MS;

  const existingNodes = new Map();
  const children = layerEl.children;
  if (children && children.length > 0) {
    for (let i = children.length - 1; i >= 0; i -= 1) {
      const child = children[i];
      const id = child?.dataset?.actorId;
      if (id) existingNodes.set(id, child);
      else child?.remove?.();
    }
  }

  const clearAll = () => {
    for (const node of existingNodes.values()) {
      node.remove?.();
    }
    return 0;
  };

  if (!visible || stageW <= 0 || stageH <= 0 || !Array.isArray(cursors) || cursors.length === 0) {
    return clearAll();
  }

  const seenIds = new Set();
  const workList = [];
  let needsMeasurement = false;

  for (let i = 0; i < cursors.length; i += 1) {
    const cursor = cursors[i];
    if (!cursor || typeof cursor.actorId !== 'string' || !cursor.actorId) continue;
    if (cursor.pageId !== activePageId) continue;
    const age = nowMs - (Number.isFinite(cursor.updatedAt) ? cursor.updatedAt : nowMs);
    if (age >= safeIdleMs) continue;
    const [rawSx, rawSy] = worldToScreen(cursor.x, cursor.y, camera, stageW, stageH);
    if (
      !Number.isFinite(rawSx) ||
      !Number.isFinite(rawSy) ||
      rawSx < 0 ||
      rawSx > stageW ||
      rawSy < 0 ||
      rawSy > stageH
    ) {
      continue;
    }

    seenIds.add(cursor.actorId);
    const sx = Number(rawSx.toFixed(2));
    const sy = Number(rawSy.toFixed(2));
    const nextTransform = `translate3d(${Number((sx - 2).toFixed(2))}px, ${Number((sy - 2).toFixed(2))}px, 0)`;
    let cursorEl = existingNodes.get(cursor.actorId);
    let meta = cursorEl ? whiteboardCursorNodeMeta.get(cursorEl) : null;
    if (!cursorEl && ownerDoc?.createElement) {
      cursorEl = ownerDoc.createElement('div');
      cursorEl.className = 'meeting-board-cursor';
      if (cursorEl.style) cursorEl.style.transform = nextTransform;
      if (cursorEl.dataset) cursorEl.dataset.actorId = cursor.actorId;
      else cursorEl.setAttribute?.('data-actor-id', cursor.actorId);

      let pathEl = null;
      if (typeof ownerDoc.createElementNS === 'function') {
        const svgEl = ownerDoc.createElementNS(WHITEBOARD_CURSOR_SVG_NS, 'svg');
        svgEl.setAttribute?.('class', 'meeting-board-cursor-arrow');
        svgEl.setAttribute?.('width', '18');
        svgEl.setAttribute?.('height', '18');
        svgEl.setAttribute?.('viewBox', '0 0 18 18');
        svgEl.setAttribute?.('aria-hidden', 'true');
        pathEl = ownerDoc.createElementNS(WHITEBOARD_CURSOR_SVG_NS, 'path');
        pathEl.setAttribute?.('d', 'M2 2L15 7.5L9.5 9.5L7.5 15L2 2Z');
        pathEl.setAttribute?.('stroke', '#0c1325');
        pathEl.setAttribute?.('stroke-width', '1.5');
        pathEl.setAttribute?.('stroke-linejoin', 'round');
        svgEl.appendChild(pathEl);
        cursorEl.appendChild(svgEl);
      }

      const labelEl = ownerDoc.createElement('span');
      labelEl.className = 'meeting-board-cursor-label';
      cursorEl.appendChild(labelEl);
      layerEl.appendChild(cursorEl);

      meta = {
        pathEl,
        labelEl,
        lastText: null,
        lastHidden: null,
        cachedLabelWidth: null,
        lastThemeArrow: null,
        lastSide: null,
        lastFading: null,
        lastTransform: nextTransform,
      };
      whiteboardCursorNodeMeta.set(cursorEl, meta);
    }
    if (!cursorEl) continue;
    if (!meta) {
      meta = {
        pathEl: cursorEl.querySelector?.('path') ?? null,
        labelEl: cursorEl.querySelector?.('.meeting-board-cursor-label') ?? null,
        lastText: null,
        lastHidden: null,
        cachedLabelWidth: null,
        lastThemeArrow: null,
        lastSide: null,
        lastFading: null,
        lastTransform: null,
      };
      whiteboardCursorNodeMeta.set(cursorEl, meta);
    }

    const nextText = typeof cursor.actorName === 'string' ? cursor.actorName.trim() : '';
    const nextHidden = !nextText;
    if (meta.lastText !== nextText) {
      if (meta.labelEl && meta.labelEl.textContent !== nextText) {
        meta.labelEl.textContent = nextText;
      }
      meta.lastText = nextText;
      meta.cachedLabelWidth = nextHidden ? 0 : null;
    }
    if (meta.lastHidden !== nextHidden) {
      if (meta.labelEl && Boolean(meta.labelEl.hidden) !== nextHidden) {
        meta.labelEl.hidden = nextHidden;
      }
      meta.lastHidden = nextHidden;
      if (nextHidden) meta.cachedLabelWidth = 0;
    }
    if (meta.cachedLabelWidth === null && meta.labelEl && !nextHidden) {
      needsMeasurement = true;
    }
    workList.push({
      cursor,
      cursorEl,
      meta,
      sx,
      sy,
      nextTransform,
      fading: age >= Math.max(0, safeIdleMs - WHITEBOARD_CURSOR_FADE_WINDOW_MS),
    });
  }

  for (const [actorId, node] of existingNodes.entries()) {
    if (!seenIds.has(actorId)) {
      node.remove?.();
    }
  }

  if (needsMeasurement) {
    for (let i = 0; i < workList.length; i += 1) {
      const { meta } = workList[i];
      if (meta.cachedLabelWidth === null && meta.labelEl && !meta.lastHidden) {
        const measuredW = Number(meta.labelEl.offsetWidth);
        meta.cachedLabelWidth = Number.isFinite(measuredW) && measuredW > 0 ? measuredW : 0;
      }
    }
  }

  for (let i = 0; i < workList.length; i += 1) {
    const { cursor, cursorEl, meta, sx, nextTransform, fading } = workList[i];
    const nextText = meta.lastText || '';
    const estimatedLabelW =
      meta.cachedLabelWidth > 0
        ? meta.cachedLabelWidth
        : nextText
          ? Math.ceil(nextText.length * 6.8 + 18)
          : 0;
    const flipLeft =
      estimatedLabelW > 0 && sx + 12 + estimatedLabelW + 8 > stageW && sx >= stageW * 0.45;
    const nextSide = flipLeft ? 'left' : 'right';
    if (meta.lastSide !== nextSide) {
      if (cursorEl.dataset) cursorEl.dataset.labelSide = nextSide;
      else cursorEl.setAttribute?.('data-label-side', nextSide);
      meta.lastSide = nextSide;
    }
    const fadingStr = fading ? 'true' : 'false';
    if (meta.lastFading !== fadingStr) {
      if (cursorEl.dataset) cursorEl.dataset.fading = fadingStr;
      else cursorEl.setAttribute?.('data-fading', fadingStr);
      meta.lastFading = fadingStr;
    }
    if (cursorEl.style && meta.lastTransform !== nextTransform) {
      if (cursorEl.style.transform !== nextTransform) {
        cursorEl.style.transform = nextTransform;
      }
      meta.lastTransform = nextTransform;
    }
    const theme = getWhiteboardCursorTheme(cursor.actorId);
    if (meta.lastThemeArrow !== theme.arrow) {
      meta.pathEl?.setAttribute?.('fill', theme.arrow);
      cursorEl.style?.setProperty?.('--board-cursor-bg', theme.bg);
      cursorEl.style?.setProperty?.('--board-cursor-text', theme.text);
      meta.lastThemeArrow = theme.arrow;
    }
  }
  return workList.length;
}

function drawRoundedRectPath(ctx, x, y, w, h, radius) {
  const r = Math.min(radius, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  if (typeof ctx.quadraticCurveTo === 'function') {
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
  } else {
    ctx.lineTo(x + w, y + h);
    ctx.lineTo(x, y + h);
    ctx.lineTo(x, y);
  }
  ctx.closePath?.();
}

function wrapCanvasTextLines(ctx, text, maxWidth, maxLines = 6) {
  if (!text) return [];
  const paragraphs = String(text).split('\n');
  const lines = [];
  const measure = (str) =>
    typeof ctx.measureText === 'function' ? ctx.measureText(str).width : str.length * 8;
  for (const para of paragraphs) {
    if (lines.length >= maxLines) break;
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let current = words[0];
    for (let i = 1; i < words.length; i += 1) {
      const candidate = `${current} ${words[i]}`;
      if (measure(candidate) <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = words[i];
        if (lines.length >= maxLines) break;
      }
    }
    if (lines.length < maxLines) lines.push(current);
  }
  return lines.slice(0, maxLines);
}

function drawWhiteboardItem(ctx, item, width, height, camera = MEETING_WHITEBOARD_DEFAULT_CAMERA) {
  if (!ctx || !item || typeof item !== 'object') return;
  const cam = camera ?? MEETING_WHITEBOARD_DEFAULT_CAMERA;
  const zoom = Number.isFinite(cam.zoom) && cam.zoom > 0 ? cam.zoom : 1;
  const color = item.color || MEETING_WHITEBOARD_DEFAULT_COLOR;
  const text = typeof item.text === 'string' ? item.text : '';
  const fontScale = Math.max(0.65, Math.min(1.5, (width / WHITEBOARD_EXPORT_WIDTH) * zoom));
  const bodyFontPx = Math.round(14 * fontScale);
  const lineHeightPx = Math.round(18 * fontScale);
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';

  if (item.type === 'arrow') {
    const [x1, y1] = worldToScreen(item.x ?? 0, item.y ?? 0, cam, width, height);
    const [x2, y2] = worldToScreen(
      item.x2 ?? item.x ?? 0,
      item.y2 ?? item.y ?? 0,
      cam,
      width,
      height,
    );
    const angle = Math.atan2(y2 - y1, x2 - x1);
    const headLen = Math.max(8, Math.round(12 * fontScale));
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = Math.max(1.5, 2.5 * fontScale);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(
      x2 - headLen * Math.cos(angle - Math.PI / 6),
      y2 - headLen * Math.sin(angle - Math.PI / 6),
    );
    ctx.lineTo(
      x2 - headLen * Math.cos(angle + Math.PI / 6),
      y2 - headLen * Math.sin(angle + Math.PI / 6),
    );
    ctx.closePath?.();
    ctx.fill();

    if (text && typeof ctx.fillText === 'function') {
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2 - Math.round(14 * fontScale);
      ctx.font = `600 ${Math.max(10, Math.round(13 * fontScale))}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const labelW = Math.min(200, (ctx.measureText?.(text)?.width ?? text.length * 8) + 16);
      drawRoundedRectPath(ctx, mx - labelW / 2, my - 11, labelW, 22, 11);
      ctx.fillStyle = 'rgba(6, 14, 32, 0.9)';
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#edf2ff';
      ctx.fillText(text, mx, my);
    }
    ctx.restore();
    return;
  }

  const [x, y] = worldToScreen(item.x ?? 0, item.y ?? 0, cam, width, height);
  const w = (item.w ?? 0.18) * zoom * width;
  const h = (item.h ?? 0.16) * zoom * height;

  if (item.type === 'sticky') {
    drawRoundedRectPath(ctx, x, y, w, h, Math.max(6, Math.round(12 * fontScale)));
    ctx.fillStyle =
      WHITEBOARD_STICKY_FILLS[color.toLowerCase()] ?? WHITEBOARD_STICKY_FILLS['#3ce8c9'];
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.25, 2 * fontScale);
    ctx.stroke();
    if (typeof ctx.fillText === 'function') {
      const pad = Math.max(6, Math.round(12 * fontScale));
      let textY = y + pad;
      if (item.authorName) {
        ctx.font = `700 ${Math.max(8, Math.round(10 * fontScale))}px sans-serif`;
        ctx.fillStyle = color;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(item.authorName.toUpperCase(), x + pad, textY);
        textY += Math.max(12, Math.round(16 * fontScale));
      }
      ctx.font = `500 ${bodyFontPx}px sans-serif`;
      ctx.fillStyle = '#edf2ff';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      const lines = wrapCanvasTextLines(ctx, text, Math.max(40, w - pad * 2), 5);
      for (const line of lines) {
        ctx.fillText(line, x + pad, textY);
        textY += lineHeightPx;
      }
    }
  } else if (item.type === 'text') {
    drawRoundedRectPath(ctx, x, y, w, h, Math.max(4, Math.round(8 * fontScale)));
    ctx.fillStyle = 'rgba(6, 14, 32, 0.78)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(133, 148, 144, 0.55)';
    ctx.lineWidth = 1;
    ctx.stroke();
    if (typeof ctx.fillText === 'function') {
      ctx.font = `600 ${bodyFontPx}px sans-serif`;
      ctx.fillStyle = color;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      const lines = wrapCanvasTextLines(ctx, text, Math.max(40, w - 16), 3);
      let textY = y + Math.max(4, Math.round(8 * fontScale));
      for (const line of lines) {
        ctx.fillText(line, x + Math.max(4, Math.round(8 * fontScale)), textY);
        textY += lineHeightPx;
      }
    }
  } else if (item.type === 'rect') {
    drawRoundedRectPath(ctx, x, y, w, h, Math.max(6, Math.round(12 * fontScale)));
    ctx.fillStyle = 'rgba(23, 31, 51, 0.88)';
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.25, 2 * fontScale);
    ctx.stroke();
    if (text && typeof ctx.fillText === 'function') {
      ctx.font = `600 ${bodyFontPx}px sans-serif`;
      ctx.fillStyle = '#edf2ff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const lines = wrapCanvasTextLines(ctx, text, Math.max(40, w - 16), 3);
      const startY = y + h / 2 - ((lines.length - 1) * lineHeightPx) / 2;
      lines.forEach((line, idx) => {
        ctx.fillText(line, x + w / 2, startY + idx * lineHeightPx);
      });
    }
  } else if (item.type === 'circle') {
    ctx.beginPath();
    if (typeof ctx.ellipse === 'function') {
      ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    } else {
      ctx.arc(x + w / 2, y + h / 2, Math.min(w, h) / 2, 0, Math.PI * 2);
    }
    ctx.fillStyle = 'rgba(23, 31, 51, 0.82)';
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.25, 2 * fontScale);
    ctx.stroke();
    if (text && typeof ctx.fillText === 'function') {
      ctx.font = `600 ${bodyFontPx}px sans-serif`;
      ctx.fillStyle = '#edf2ff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const lines = wrapCanvasTextLines(ctx, text, Math.max(40, w - 20), 3);
      const startY = y + h / 2 - ((lines.length - 1) * lineHeightPx) / 2;
      lines.forEach((line, idx) => {
        ctx.fillText(line, x + w / 2, startY + idx * lineHeightPx);
      });
    }
  }
  ctx.restore();
}

export function computeWhiteboardImageWorldSize(naturalWidth, naturalHeight) {
  const stageAspect = WHITEBOARD_EXPORT_WIDTH / WHITEBOARD_EXPORT_HEIGHT;
  const imgW = Number.isFinite(naturalWidth) && naturalWidth > 0 ? naturalWidth : 16;
  const imgH = Number.isFinite(naturalHeight) && naturalHeight > 0 ? naturalHeight : 9;
  const worldAspect = imgW / imgH / stageAspect;
  let w = 0.44;
  let h = w / worldAspect;
  if (h > 0.56) {
    h = 0.56;
    w = h * worldAspect;
  }
  if (w > 0.68) {
    w = 0.68;
    h = w / worldAspect;
  }
  const minSize = 0.04;
  if (w < minSize) {
    w = minSize;
    h = Math.min(1, Math.max(minSize, w / worldAspect));
  }
  if (h < minSize) {
    h = minSize;
    w = Math.min(1, Math.max(minSize, h * worldAspect));
  }
  return {
    w: Math.round(Math.min(1, Math.max(minSize, w)) * 10_000) / 10_000,
    h: Math.round(Math.min(1, Math.max(minSize, h)) * 10_000) / 10_000,
  };
}

export function computeAspectPreservingImageResize(corner, orig, dx, dy) {
  const stageAspect = WHITEBOARD_EXPORT_WIDTH / WHITEBOARD_EXPORT_HEIGHT;
  const origW = Math.max(0.04, orig.w ?? 0.42);
  const origH = Math.max(0.04, orig.h ?? 0.32);
  const worldAspect =
    Number.isFinite(orig.naturalWidth) &&
    orig.naturalWidth > 0 &&
    Number.isFinite(orig.naturalHeight) &&
    orig.naturalHeight > 0
      ? orig.naturalWidth / orig.naturalHeight / stageAspect
      : origW / origH;
  const anchorX = corner === 'nw' || corner === 'sw' ? orig.x + origW : orig.x;
  const anchorY = corner === 'nw' || corner === 'ne' ? orig.y + origH : orig.y;
  const signX = corner === 'nw' || corner === 'sw' ? -1 : 1;
  const signY = corner === 'nw' || corner === 'ne' ? -1 : 1;
  const rawW = origW + signX * dx;
  const rawH = origH + signY * dy;
  const scaleX = rawW / origW;
  const scaleY = rawH / origH;
  const useX = Math.abs(dx / origW) >= Math.abs(dy / origH);
  let targetW = useX ? origW * scaleX : origH * scaleY * worldAspect;
  const minW = Math.max(0.04, 0.04 * worldAspect);
  const maxWByHeight = Math.min(1, 1 * worldAspect);
  const maxWByBounds =
    signX < 0 ? anchorX - MEETING_WHITEBOARD_WORLD_MIN : MEETING_WHITEBOARD_WORLD_MAX - anchorX;
  const maxHByBounds =
    signY < 0 ? anchorY - MEETING_WHITEBOARD_WORLD_MIN : MEETING_WHITEBOARD_WORLD_MAX - anchorY;
  const maxW = Math.max(minW, Math.min(1, maxWByHeight, maxWByBounds, maxHByBounds * worldAspect));
  targetW = Math.min(maxW, Math.max(minW, targetW));
  const targetH = Math.min(1, Math.max(0.04, targetW / worldAspect));
  const nextX = signX < 0 ? anchorX - targetW : anchorX;
  const nextY = signY < 0 ? anchorY - targetH : anchorY;
  return {
    x:
      Math.round(
        Math.min(
          MEETING_WHITEBOARD_WORLD_MAX - targetW,
          Math.max(MEETING_WHITEBOARD_WORLD_MIN, nextX),
        ) * 10_000,
      ) / 10_000,
    y:
      Math.round(
        Math.min(
          MEETING_WHITEBOARD_WORLD_MAX - targetH,
          Math.max(MEETING_WHITEBOARD_WORLD_MIN, nextY),
        ) * 10_000,
      ) / 10_000,
    w: Math.round(targetW * 10_000) / 10_000,
    h: Math.round(targetH * 10_000) / 10_000,
  };
}

function renderWhiteboardPageToCanvas(strokesOrBoard, doc = null, itemsArg = null, options = null) {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : null);
  if (!targetDoc || typeof targetDoc.createElement !== 'function') return null;
  const strokes = Array.isArray(strokesOrBoard)
    ? strokesOrBoard
    : Array.isArray(strokesOrBoard?.strokes)
      ? strokesOrBoard.strokes
      : [];
  const items = Array.isArray(itemsArg)
    ? itemsArg
    : !Array.isArray(strokesOrBoard) && Array.isArray(strokesOrBoard?.items)
      ? strokesOrBoard.items
      : [];

  const bounds = computeWhiteboardContentBounds(strokes, items);
  let exportWidth = WHITEBOARD_EXPORT_WIDTH;
  let exportHeight = WHITEBOARD_EXPORT_HEIGHT;
  let exportCamera = MEETING_WHITEBOARD_DEFAULT_CAMERA;

  if (bounds) {
    const pad = 0.08;
    const minX = Math.max(MEETING_WHITEBOARD_WORLD_MIN, bounds.minX - pad);
    const minY = Math.max(MEETING_WHITEBOARD_WORLD_MIN, bounds.minY - pad);
    const maxX = Math.min(MEETING_WHITEBOARD_WORLD_MAX, bounds.maxX + pad);
    const maxY = Math.min(MEETING_WHITEBOARD_WORLD_MAX, bounds.maxY + pad);
    const outsideOrigin = minX < 0 || minY < 0 || maxX > 1 || maxY > 1;
    if (outsideOrigin) {
      const spanX = Math.max(1, maxX - minX);
      const spanY = Math.max(1, maxY - minY);
      const rawW = Math.round(spanX * WHITEBOARD_EXPORT_WIDTH);
      const rawH = Math.round(spanY * WHITEBOARD_EXPORT_HEIGHT);
      const downscale = Math.min(
        1,
        WHITEBOARD_EXPORT_MAX_WIDTH / Math.max(1, rawW),
        WHITEBOARD_EXPORT_MAX_HEIGHT / Math.max(1, rawH),
      );
      exportWidth = Math.min(
        WHITEBOARD_EXPORT_MAX_WIDTH,
        Math.max(480, Math.round(rawW * downscale)),
      );
      exportHeight = Math.min(
        WHITEBOARD_EXPORT_MAX_HEIGHT,
        Math.max(270, Math.round(rawH * downscale)),
      );
      const worldSpan = Math.max(spanX, spanY);
      exportCamera = {
        centerX: (minX + maxX) / 2,
        centerY: (minY + maxY) / 2,
        zoom: 1 / worldSpan,
      };
    }
  }

  const headerTitle =
    typeof options?.headerTitle === 'string' && options.headerTitle.trim()
      ? options.headerTitle.trim()
      : '';
  const headerHeight = headerTitle ? WHITEBOARD_EXPORT_HEADER_HEIGHT : 0;
  const totalHeight = exportHeight + headerHeight;

  const bgCanvas = targetDoc.createElement('canvas');
  bgCanvas.width = exportWidth;
  bgCanvas.height = totalHeight;
  const bgCtx = bgCanvas.getContext?.('2d');
  if (!bgCtx) return null;

  bgCtx.fillStyle = WHITEBOARD_BG_COLOR;
  bgCtx.fillRect(0, 0, exportWidth, totalHeight);

  if (headerHeight > 0) {
    bgCtx.fillStyle = '#14182b';
    bgCtx.fillRect(0, 0, exportWidth, headerHeight);
    bgCtx.fillStyle = 'rgba(68, 226, 205, 0.28)';
    bgCtx.fillRect(0, headerHeight - 1, exportWidth, 1);
    bgCtx.fillStyle = '#bacac4';
    bgCtx.font = '600 14px system-ui, -apple-system, sans-serif';
    bgCtx.textBaseline = 'middle';
    bgCtx.textAlign = 'left';
    bgCtx.fillText?.(headerTitle, 16, Math.round(headerHeight / 2));
  }

  bgCtx.save?.();
  if (headerHeight > 0) {
    bgCtx.translate?.(0, headerHeight);
  }
  bgCtx.fillStyle = WHITEBOARD_DOT_COLOR;
  const step = 24;
  for (let y = step / 2; y < exportHeight; y += step) {
    for (let x = step / 2; x < exportWidth; x += step) {
      bgCtx.beginPath();
      bgCtx.arc(x, y, 1.25, 0, Math.PI * 2);
      bgCtx.fill();
    }
  }

  const resolveImage =
    typeof options?.resolveImage === 'function'
      ? options.resolveImage
      : (url) => sharedSlideImageLoader?.getStatus?.(url)?.image ?? null;
  for (const item of items) {
    if (item?.type !== 'image' || typeof item.assetUrl !== 'string') continue;
    const img = resolveImage(item.assetUrl);
    if (!img || typeof bgCtx.drawImage !== 'function') continue;
    const [ix, iy] = worldToScreen(
      item.x ?? 0,
      item.y ?? 0,
      exportCamera,
      exportWidth,
      exportHeight,
    );
    const iw = (item.w ?? 0.42) * exportCamera.zoom * exportWidth;
    const ih = (item.h ?? 0.32) * exportCamera.zoom * exportHeight;
    try {
      bgCtx.drawImage(img, ix, iy, iw, ih);
    } catch {
      // Ignore unloaded or broken image sources during PNG export.
    }
  }

  const inkCanvas = targetDoc.createElement('canvas');
  inkCanvas.width = exportWidth;
  inkCanvas.height = exportHeight;
  const inkCtx = inkCanvas.getContext?.('2d');
  if (inkCtx && strokes.length > 0) {
    for (const stroke of strokes) {
      drawWhiteboardStroke(inkCtx, stroke, exportWidth, exportHeight, exportCamera);
    }
    bgCtx.drawImage(inkCanvas, 0, 0);
  }
  for (const item of items) {
    if (item?.type === 'image') continue;
    drawWhiteboardItem(bgCtx, item, exportWidth, exportHeight, exportCamera);
  }
  bgCtx.restore?.();
  return { canvas: bgCanvas, width: exportWidth, height: totalHeight };
}

export function exportWhiteboardToPngDataUrl(
  strokesOrBoard,
  doc = null,
  itemsArg = null,
  options = null,
) {
  const rendered = renderWhiteboardPageToCanvas(strokesOrBoard, doc, itemsArg, options);
  if (!rendered) return null;
  return typeof rendered.canvas.toDataURL === 'function'
    ? rendered.canvas.toDataURL('image/png')
    : null;
}

export function exportWhiteboardAllPagesToPngDataUrl(pages, doc = null, options = null) {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : null);
  if (!targetDoc || typeof targetDoc.createElement !== 'function') return null;
  const pageList =
    Array.isArray(pages) && pages.length > 0 ? pages.slice(0, MEETING_WHITEBOARD_MAX_PAGES) : [];
  if (pageList.length === 0) return null;

  const renderedPages = [];
  for (let i = 0; i < pageList.length; i += 1) {
    const page = pageList[i];
    const title = normalizeMeetingWhiteboardPageTitle(page?.title, i);
    const rendered = renderWhiteboardPageToCanvas(
      page?.strokes ?? [],
      targetDoc,
      page?.items ?? [],
      {
        ...options,
        headerTitle: `${i + 1}. ${title}`,
      },
    );
    if (!rendered) return null;
    renderedPages.push(rendered);
  }

  const maxHeight =
    Number.isFinite(options?.maxHeight) && options.maxHeight > 0
      ? options.maxHeight
      : WHITEBOARD_STITCH_MAX_HEIGHT;
  const maxPixels =
    Number.isFinite(options?.maxPixels) && options.maxPixels > 0
      ? options.maxPixels
      : WHITEBOARD_STITCH_MAX_PIXELS;

  const rawWidth = renderedPages.reduce((acc, entry) => Math.max(acc, entry.width), 1);
  const rawHeight = renderedPages.reduce((acc, entry) => acc + entry.height, 0);
  const heightScale = rawHeight > maxHeight ? maxHeight / rawHeight : 1;
  const pixelScale =
    rawWidth * rawHeight > maxPixels ? Math.sqrt(maxPixels / (rawWidth * rawHeight)) : 1;
  const scale = Math.min(1, heightScale, pixelScale);
  const downscaled = scale < 1;

  const stitchedWidth = Math.max(1, Math.round(rawWidth * scale));
  const scaledHeights = renderedPages.map((entry) => Math.max(1, Math.round(entry.height * scale)));
  const stitchedHeight = Math.min(
    maxHeight,
    scaledHeights.reduce((sum, h) => sum + h, 0),
  );

  const stitchedCanvas = targetDoc.createElement('canvas');
  stitchedCanvas.width = stitchedWidth;
  stitchedCanvas.height = stitchedHeight;
  const stitchedCtx = stitchedCanvas.getContext?.('2d');
  if (!stitchedCtx) return null;

  stitchedCtx.fillStyle = WHITEBOARD_BG_COLOR;
  stitchedCtx.fillRect(0, 0, stitchedWidth, stitchedHeight);

  let offsetY = 0;
  for (let i = 0; i < renderedPages.length; i += 1) {
    const entry = renderedPages[i];
    const drawW = Math.max(1, Math.round(entry.width * scale));
    const drawH = scaledHeights[i];
    const drawX = Math.floor((stitchedWidth - drawW) / 2);
    stitchedCtx.drawImage?.(entry.canvas, drawX, offsetY, drawW, drawH);
    offsetY += drawH;
  }

  let dataUrl = null;
  try {
    dataUrl =
      typeof stitchedCanvas.toDataURL === 'function' ? stitchedCanvas.toDataURL('image/png') : null;
  } catch {
    dataUrl = null;
  }
  if (!dataUrl) return null;
  return {
    dataUrl,
    width: stitchedWidth,
    height: stitchedHeight,
    pageCount: renderedPages.length,
    downscaled,
  };
}

function decodeBase64ToBytes(base64) {
  if (typeof atob === 'function') {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(base64, 'base64'));
  }
  return null;
}

function encodeBytesToBase64(bytes) {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  if (typeof btoa === 'function') {
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }
  return null;
}

function asciiToBytes(text) {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) {
    bytes[i] = text.charCodeAt(i) & 0xff;
  }
  return bytes;
}

export function buildMultiPagePdfFromJpegs(pageEntries) {
  if (!Array.isArray(pageEntries) || pageEntries.length === 0) return null;
  const validEntries = [];
  for (const entry of pageEntries) {
    if (
      !entry ||
      !(entry.jpegBytes instanceof Uint8Array) ||
      entry.jpegBytes.length === 0 ||
      !Number.isFinite(entry.width) ||
      !Number.isFinite(entry.height) ||
      entry.width <= 0 ||
      entry.height <= 0
    ) {
      return null;
    }
    validEntries.push(entry);
  }

  const chunks = [];
  let byteLength = 0;
  const pushBytes = (bytes) => {
    chunks.push(bytes);
    byteLength += bytes.length;
  };
  const pushAscii = (str) => {
    pushBytes(asciiToBytes(str));
  };

  pushAscii('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

  const pageCount = validEntries.length;
  // Object numbering:
  // 1: Catalog
  // 2: Pages
  // For page i (0-indexed):
  //   pageObj = 3 + i * 3
  //   contentObj = 4 + i * 3
  //   imageObj = 5 + i * 3
  const totalObjects = 2 + pageCount * 3;
  const offsets = new Array(totalObjects + 1).fill(0);

  const pageKidsRefs = [];
  for (let i = 0; i < pageCount; i += 1) {
    pageKidsRefs.push(`${3 + i * 3} 0 R`);
  }

  // 1: Catalog
  offsets[1] = byteLength;
  pushAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // 2: Pages
  offsets[2] = byteLength;
  pushAscii(
    `2 0 obj\n<< /Type /Pages /Kids [${pageKidsRefs.join(' ')}] /Count ${pageCount} >>\nendobj\n`,
  );

  for (let i = 0; i < pageCount; i += 1) {
    const entry = validEntries[i];
    const pageObjId = 3 + i * 3;
    const contentObjId = 4 + i * 3;
    const imageObjId = 5 + i * 3;
    const widthPt = 720;
    const heightPt = Math.max(1, Math.round((entry.height / entry.width) * widthPt * 100) / 100);
    const contentStream = `q\n${widthPt} 0 0 ${heightPt} 0 0 cm\n/Im0 Do\nQ\n`;
    const contentBytes = asciiToBytes(contentStream);

    // Page object
    offsets[pageObjId] = byteLength;
    pushAscii(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${widthPt} ${heightPt}] /Resources << /XObject << /Im0 ${imageObjId} 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`,
    );

    // Content stream object
    offsets[contentObjId] = byteLength;
    pushAscii(`${contentObjId} 0 obj\n<< /Length ${contentBytes.length} >>\nstream\n`);
    pushBytes(contentBytes);
    pushAscii('endstream\nendobj\n');

    // Image XObject
    offsets[imageObjId] = byteLength;
    pushAscii(
      `${imageObjId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${Math.round(entry.width)} /Height ${Math.round(entry.height)} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${entry.jpegBytes.length} >>\nstream\n`,
    );
    pushBytes(entry.jpegBytes);
    pushAscii('\nendstream\nendobj\n');
  }

  const xrefOffset = byteLength;
  pushAscii(`xref\n0 ${totalObjects + 1}\n`);
  pushAscii('0000000000 65535 f \n');
  for (let objId = 1; objId <= totalObjects; objId += 1) {
    pushAscii(`${String(offsets[objId]).padStart(10, '0')} 00000 n \n`);
  }
  pushAscii(
    `trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
  );

  const output = new Uint8Array(byteLength);
  let cursor = 0;
  for (const chunk of chunks) {
    output.set(chunk, cursor);
    cursor += chunk.length;
  }
  return output;
}

export function exportWhiteboardAllPagesToPdfBytes(pages, doc = null, options = null) {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : null);
  if (!targetDoc || typeof targetDoc.createElement !== 'function') return null;
  const pageList =
    Array.isArray(pages) && pages.length > 0 ? pages.slice(0, MEETING_WHITEBOARD_MAX_PAGES) : [];
  if (pageList.length === 0) return null;

  const entries = [];
  for (let i = 0; i < pageList.length; i += 1) {
    const page = pageList[i];
    const title = normalizeMeetingWhiteboardPageTitle(page?.title, i);
    const rendered = renderWhiteboardPageToCanvas(
      page?.strokes ?? [],
      targetDoc,
      page?.items ?? [],
      {
        ...options,
        headerTitle: `${i + 1}. ${title}`,
      },
    );
    if (!rendered || typeof rendered.canvas.toDataURL !== 'function') return null;
    const jpegDataUrl = rendered.canvas.toDataURL('image/jpeg', 0.92);
    if (typeof jpegDataUrl !== 'string' || !jpegDataUrl.includes(',')) return null;
    const base64 = jpegDataUrl.slice(jpegDataUrl.indexOf(',') + 1);
    const jpegBytes = decodeBase64ToBytes(base64);
    if (!jpegBytes || jpegBytes.length === 0) return null;
    entries.push({
      jpegBytes,
      width: rendered.width,
      height: rendered.height,
    });
  }
  return buildMultiPagePdfFromJpegs(entries);
}

const FALLBACK_WHITEBOARD_SYNC_STATES = new WeakMap();

function resolvePendingWhiteboardSyncMap(meetingWhiteboards, pendingWhiteboardSyncs) {
  if (pendingWhiteboardSyncs) return pendingWhiteboardSyncs;
  if (!meetingWhiteboards || typeof meetingWhiteboards !== 'object') return null;
  let stateMap = FALLBACK_WHITEBOARD_SYNC_STATES.get(meetingWhiteboards);
  if (!stateMap) {
    stateMap = new Map();
    FALLBACK_WHITEBOARD_SYNC_STATES.set(meetingWhiteboards, stateMap);
  }
  return stateMap;
}

export function applyMeetingWhiteboardPacket(
  packet,
  {
    spots: meetingSpots = spots,
    self = null,
    others = null,
    blockedPeers = null,
    quietMode = false,
    meetingWhiteboards = null,
    pendingWhiteboardSyncs = null,
    onWhiteboardUpdated = null,
    onWhiteboardViewportSync = null,
    onWhiteboardCursor = null,
    showToast = null,
    announcer = null,
    t: translate = t,
  } = {},
) {
  if (!packet) return false;
  const action = packet.action;
  if (
    action !== 'stroke' &&
    action !== 'item_add' &&
    action !== 'item_update' &&
    action !== 'item_delete' &&
    action !== 'undo' &&
    action !== 'redo' &&
    action !== 'clear' &&
    action !== 'sync' &&
    action !== 'viewport_sync' &&
    action !== 'cursor_move' &&
    action !== 'cursor_hide' &&
    action !== 'page_add' &&
    action !== 'page_rename' &&
    action !== 'page_delete' &&
    action !== 'page_select' &&
    action !== 'template_apply'
  ) {
    return false;
  }
  const spot = resolveMeetingSpot(packet, meetingSpots);
  if (!spot) return false;

  if (action === 'viewport_sync') {
    const validated = validateMeetingWhiteboardViewport(packet.viewport);
    if (!validated.ok) return false;
    const isSelfActor = Boolean(self && packet.actorId && packet.actorId === self.id);
    const actorName =
      (typeof packet.actorName === 'string' && packet.actorName.trim()) ||
      (packet.actorId ? others?.get?.(packet.actorId)?.name : '') ||
      '';
    onWhiteboardViewportSync?.(spot, validated.viewport, {
      actorId: typeof packet.actorId === 'string' ? packet.actorId : null,
      actorName,
      isSelfActor,
      packet,
    });
    return true;
  }

  if (action === 'cursor_move' || action === 'cursor_hide') {
    const actorId = typeof packet.actorId === 'string' && packet.actorId ? packet.actorId : null;
    if (!actorId) return false;
    const isSelfActor = Boolean(self && actorId === self.id);
    if (isSelfActor) return false;
    if (blockedPeers?.has(actorId)) return false;
    const actorName =
      (typeof packet.actorName === 'string' && packet.actorName.trim()) ||
      others?.get?.(actorId)?.name ||
      '';
    if (action === 'cursor_hide') {
      onWhiteboardCursor?.(spot, {
        action: 'cursor_hide',
        actorId,
        actorName,
      });
      return true;
    }
    const validated = validateMeetingWhiteboardCursor(packet);
    if (!validated.ok) return false;
    onWhiteboardCursor?.(spot, {
      action: 'cursor_move',
      actorId,
      actorName,
      x: validated.cursor.x,
      y: validated.cursor.y,
      pageId: validated.cursor.pageId,
    });
    return true;
  }

  const syncMap = resolvePendingWhiteboardSyncMap(meetingWhiteboards, pendingWhiteboardSyncs);

  const normalizePacketItem = (rawItem, fallbackCount) => {
    const validated = validateMeetingWhiteboardItem(rawItem);
    if (!validated.ok) return null;
    const itemId =
      typeof rawItem?.id === 'string' && rawItem.id.trim()
        ? rawItem.id.trim().slice(0, 64)
        : `item-${fallbackCount + 1}`;
    return {
      id: itemId,
      ...validated.item,
      authorId:
        typeof rawItem?.authorId === 'string'
          ? rawItem.authorId
          : typeof packet.actorId === 'string'
            ? packet.actorId
            : null,
      authorName:
        typeof rawItem?.authorName === 'string'
          ? rawItem.authorName.trim()
          : typeof packet.actorName === 'string'
            ? packet.actorName.trim()
            : '',
      createdAt: Number.isFinite(rawItem?.createdAt) ? rawItem.createdAt : null,
      updatedAt: Number.isFinite(rawItem?.updatedAt) ? rawItem.updatedAt : null,
    };
  };

  if (action === 'sync') {
    const chunkCount = packet.chunkCount;
    const isMultiChunk = Number.isInteger(chunkCount) && chunkCount > 1;
    if (isMultiChunk) {
      const chunkIndex = packet.chunkIndex;
      const revision = packet.revision;
      if (
        !Number.isInteger(chunkIndex) ||
        chunkIndex < 0 ||
        chunkIndex >= chunkCount ||
        !Number.isInteger(revision) ||
        revision < 0
      ) {
        return false;
      }
      const existingPending = syncMap?.get(spot.id) ?? null;
      if (existingPending && revision < existingPending.revision) {
        return false;
      }
      const pending =
        existingPending &&
        existingPending.revision === revision &&
        existingPending.chunkCount === chunkCount
          ? existingPending
          : {
              revision,
              chunkCount,
              chunks: new Array(chunkCount),
              itemChunks: new Array(chunkCount),
              pageIdChunks: new Array(chunkCount),
              pagesMeta: null,
              activePageId: null,
              receivedCount: 0,
              updatedById: null,
              updatedByName: '',
              updatedAt: null,
            };
      if (pending.chunks[chunkIndex] === undefined) {
        pending.receivedCount += 1;
      }
      pending.chunks[chunkIndex] = Array.isArray(packet.strokes) ? packet.strokes : [];
      pending.itemChunks[chunkIndex] = Array.isArray(packet.items) ? packet.items : [];
      pending.pageIdChunks[chunkIndex] =
        typeof packet.pageId === 'string' && packet.pageId.trim()
          ? packet.pageId.trim()
          : MEETING_WHITEBOARD_DEFAULT_PAGE_ID;
      if (Array.isArray(packet.pagesMeta) && packet.pagesMeta.length > 0) {
        pending.pagesMeta = packet.pagesMeta;
      }
      if (typeof packet.activePageId === 'string' && packet.activePageId.trim()) {
        pending.activePageId = packet.activePageId.trim();
      }
      if (typeof packet.updatedById === 'string' && packet.updatedById) {
        pending.updatedById = packet.updatedById;
      }
      if (typeof packet.updatedByName === 'string' && packet.updatedByName.trim()) {
        pending.updatedByName = packet.updatedByName.trim();
      }
      if (Number.isFinite(packet.updatedAt)) {
        pending.updatedAt = packet.updatedAt;
      }
      syncMap?.set(spot.id, pending);
      if (pending.receivedCount < chunkCount) {
        return true;
      }
      syncMap?.delete(spot.id);
      let normalized;
      if (Array.isArray(pending.pagesMeta) && pending.pagesMeta.length > 0) {
        const pagesById = new Map();
        const assembledPages = pending.pagesMeta.map((meta, idx) => {
          const pageObj = {
            id: typeof meta?.id === 'string' && meta.id.trim() ? meta.id.trim() : `page-${idx + 1}`,
            title: normalizeMeetingWhiteboardPageTitle(meta?.title, idx),
            strokes: [],
            items: [],
          };
          pagesById.set(pageObj.id, pageObj);
          return pageObj;
        });
        for (let i = 0; i < chunkCount; i += 1) {
          const chunkPageId = pending.pageIdChunks[i];
          const target = pagesById.get(chunkPageId) ?? assembledPages[0];
          const chunkStrokes = pending.chunks[i];
          if (Array.isArray(chunkStrokes)) {
            for (let j = 0; j < chunkStrokes.length; j += 1) {
              target.strokes.push(chunkStrokes[j]);
            }
          }
          const chunkItems = pending.itemChunks[i];
          if (Array.isArray(chunkItems)) {
            for (let j = 0; j < chunkItems.length; j += 1) {
              target.items.push(chunkItems[j]);
            }
          }
        }
        normalized = normalizeMeetingWhiteboard({
          pages: assembledPages,
          activePageId: pending.activePageId,
          revision: pending.revision,
          updatedById: pending.updatedById,
          updatedByName: pending.updatedByName,
          updatedAt: pending.updatedAt,
        });
      } else {
        const assembledStrokes = [];
        const assembledItems = [];
        for (let i = 0; i < chunkCount; i += 1) {
          const chunkStrokes = pending.chunks[i];
          if (Array.isArray(chunkStrokes)) {
            for (let j = 0; j < chunkStrokes.length; j += 1) {
              assembledStrokes.push(chunkStrokes[j]);
            }
          }
          const chunkItems = pending.itemChunks[i];
          if (Array.isArray(chunkItems)) {
            for (let j = 0; j < chunkItems.length; j += 1) {
              assembledItems.push(chunkItems[j]);
            }
          }
        }
        normalized = normalizeMeetingWhiteboard({
          strokes: assembledStrokes,
          items: assembledItems,
          revision: pending.revision,
          updatedById: pending.updatedById,
          updatedByName: pending.updatedByName,
          updatedAt: pending.updatedAt,
        });
      }
      meetingWhiteboards?.set(spot.id, normalized);
      onWhiteboardUpdated?.(normalized, spot, 'sync', { isSelfActor: false, packet });
      return true;
    }

    syncMap?.delete(spot.id);
    const rawBoard = packet.board && typeof packet.board === 'object' ? packet.board : packet;
    const normalized = normalizeMeetingWhiteboard(rawBoard);
    meetingWhiteboards?.set(spot.id, normalized);
    onWhiteboardUpdated?.(normalized, spot, 'sync', { isSelfActor: false, packet });
    return true;
  }

  const existing = normalizeMeetingWhiteboard(
    meetingWhiteboards?.get(spot.id) ?? createEmptyMeetingWhiteboard(),
  );
  const nextPages = existing.pages.map((page) => ({
    id: page.id,
    title: page.title,
    strokes: [...page.strokes],
    items: [...page.items],
  }));
  let nextActivePageId = existing.activePageId;
  let announceTitle = '';

  if (action === 'page_add') {
    const rawPage = packet.page;
    if (
      !rawPage ||
      typeof rawPage !== 'object' ||
      nextPages.length >= MEETING_WHITEBOARD_MAX_PAGES
    ) {
      return false;
    }
    const pageId =
      typeof rawPage.id === 'string' && rawPage.id.trim()
        ? rawPage.id.trim().slice(0, 64)
        : `page-${nextPages.length + 1}`;
    if (!nextPages.some((page) => page.id === pageId)) {
      const title = normalizeMeetingWhiteboardPageTitle(rawPage.title, nextPages.length);
      nextPages.push(createMeetingWhiteboardPage({ id: pageId, title, strokes: [], items: [] }));
      announceTitle = title;
    }
    if (
      typeof packet.activePageId === 'string' &&
      nextPages.some((p) => p.id === packet.activePageId)
    ) {
      nextActivePageId = packet.activePageId;
    } else {
      nextActivePageId = pageId;
    }
  } else if (action === 'page_rename') {
    const targetId = typeof packet.pageId === 'string' ? packet.pageId.trim() : '';
    const idx = nextPages.findIndex((page) => page.id === targetId);
    if (idx === -1 || typeof packet.title !== 'string') return false;
    const title = normalizeMeetingWhiteboardPageTitle(packet.title, idx);
    nextPages[idx].title = title;
    announceTitle = title;
  } else if (action === 'page_delete') {
    if (nextPages.length <= 1) return false;
    const targetId = typeof packet.pageId === 'string' ? packet.pageId.trim() : '';
    const idx = nextPages.findIndex((page) => page.id === targetId);
    if (idx === -1) return false;
    nextPages.splice(idx, 1);
    if (
      typeof packet.activePageId === 'string' &&
      nextPages.some((p) => p.id === packet.activePageId)
    ) {
      nextActivePageId = packet.activePageId;
    } else if (!nextPages.some((p) => p.id === nextActivePageId)) {
      nextActivePageId = nextPages[Math.max(0, idx - 1)].id;
    }
  } else if (action === 'page_select') {
    const targetId =
      typeof packet.activePageId === 'string' && packet.activePageId.trim()
        ? packet.activePageId.trim()
        : typeof packet.pageId === 'string'
          ? packet.pageId.trim()
          : '';
    const targetPage = nextPages.find((page) => page.id === targetId);
    if (!targetPage) return false;
    nextActivePageId = targetPage.id;
    announceTitle = targetPage.title;
  } else if (action === 'template_apply') {
    const template = getMeetingWhiteboardTemplate(packet.templateId);
    const templateLabel = template
      ? translate(template.labelKey) || template.defaultTitle
      : typeof packet.templateId === 'string'
        ? packet.templateId
        : '';
    if (packet.targetMode === 'new_page' && packet.page && typeof packet.page === 'object') {
      const rawPage = packet.page;
      if (nextPages.length >= MEETING_WHITEBOARD_MAX_PAGES) return false;
      const pageId =
        typeof rawPage.id === 'string' && rawPage.id.trim()
          ? rawPage.id.trim().slice(0, 64)
          : `page-${nextPages.length + 1}`;
      const pageItems = [];
      if (Array.isArray(rawPage.items)) {
        for (const rawItem of rawPage.items) {
          const normalizedItem = normalizePacketItem(rawItem, pageItems.length);
          if (normalizedItem) pageItems.push(normalizedItem);
        }
      }
      const title = normalizeMeetingWhiteboardPageTitle(rawPage.title, nextPages.length);
      if (!nextPages.some((page) => page.id === pageId)) {
        nextPages.push(
          createMeetingWhiteboardPage({ id: pageId, title, strokes: [], items: pageItems }),
        );
      }
      if (
        typeof packet.activePageId === 'string' &&
        nextPages.some((p) => p.id === packet.activePageId)
      ) {
        nextActivePageId = packet.activePageId;
      } else {
        nextActivePageId = pageId;
      }
      announceTitle = templateLabel || title;
    } else if (Array.isArray(packet.items) && packet.items.length > 0) {
      const requestedPageId =
        typeof packet.pageId === 'string' && packet.pageId.trim() ? packet.pageId.trim() : null;
      const targetPage =
        (requestedPageId && nextPages.find((page) => page.id === requestedPageId)) ||
        nextPages.find((page) => page.id === nextActivePageId) ||
        nextPages[0];
      if (!targetPage) return false;
      for (const rawItem of packet.items) {
        const normalizedItem = normalizePacketItem(rawItem, targetPage.items.length);
        if (!normalizedItem) continue;
        const idx = targetPage.items.findIndex((entry) => entry.id === normalizedItem.id);
        if (idx !== -1) {
          targetPage.items[idx] = normalizedItem;
        } else {
          targetPage.items.push(normalizedItem);
          if (targetPage.items.length > MEETING_WHITEBOARD_MAX_ITEMS) {
            targetPage.items.splice(0, targetPage.items.length - MEETING_WHITEBOARD_MAX_ITEMS);
          }
        }
      }
      announceTitle = templateLabel || targetPage.title;
    } else {
      return false;
    }
  } else {
    const requestedPageId =
      typeof packet.pageId === 'string' && packet.pageId.trim() ? packet.pageId.trim() : null;
    const targetPage =
      (requestedPageId && nextPages.find((page) => page.id === requestedPageId)) ||
      nextPages.find((page) => page.id === nextActivePageId) ||
      nextPages[0];
    const nextStrokes = targetPage.strokes;
    const nextItems = targetPage.items;

    const appendStrokeIfNew = (rawStroke) => {
      const validated = validateMeetingWhiteboardStroke(rawStroke);
      if (!validated.ok) return false;
      const strokeId =
        typeof rawStroke?.id === 'string' && rawStroke.id.trim()
          ? rawStroke.id.trim().slice(0, 64)
          : `stroke-${nextStrokes.length + 1}`;
      if (!nextStrokes.some((item) => item.id === strokeId)) {
        nextStrokes.push({
          id: strokeId,
          ...validated.stroke,
          authorId:
            typeof rawStroke?.authorId === 'string'
              ? rawStroke.authorId
              : typeof packet.actorId === 'string'
                ? packet.actorId
                : null,
          authorName:
            typeof rawStroke?.authorName === 'string'
              ? rawStroke.authorName.trim()
              : typeof packet.actorName === 'string'
                ? packet.actorName.trim()
                : '',
          createdAt: Number.isFinite(rawStroke?.createdAt) ? rawStroke.createdAt : null,
        });
        if (nextStrokes.length > MEETING_WHITEBOARD_MAX_STROKES) {
          nextStrokes.splice(0, nextStrokes.length - MEETING_WHITEBOARD_MAX_STROKES);
        }
      }
      return true;
    };

    const upsertItem = (rawItem) => {
      const normalizedItem = normalizePacketItem(rawItem, nextItems.length);
      if (!normalizedItem) return false;
      const idx = nextItems.findIndex((entry) => entry.id === normalizedItem.id);
      if (idx !== -1) {
        nextItems[idx] = normalizedItem;
      } else {
        nextItems.push(normalizedItem);
        if (nextItems.length > MEETING_WHITEBOARD_MAX_ITEMS) {
          nextItems.splice(0, nextItems.length - MEETING_WHITEBOARD_MAX_ITEMS);
        }
      }
      return true;
    };

    if (action === 'stroke') {
      if (!appendStrokeIfNew(packet.stroke)) return false;
    } else if (action === 'item_add' || action === 'item_update') {
      if (!upsertItem(packet.item)) return false;
    } else if (action === 'item_delete') {
      const targetId = typeof packet.itemId === 'string' ? packet.itemId : '';
      if (!targetId) return false;
      const idx = nextItems.findIndex((entry) => entry.id === targetId);
      if (idx !== -1) nextItems.splice(idx, 1);
    } else if (action === 'undo') {
      if (typeof packet.strokeId === 'string' && packet.strokeId) {
        const idx = nextStrokes.findIndex((item) => item.id === packet.strokeId);
        if (idx !== -1) nextStrokes.splice(idx, 1);
      } else if (Array.isArray(packet.itemIds) && packet.itemIds.length > 0) {
        const idSet = new Set(packet.itemIds.filter((entry) => typeof entry === 'string' && entry));
        if (idSet.size === 0) return false;
        for (let i = nextItems.length - 1; i >= 0; i -= 1) {
          if (idSet.has(nextItems[i]?.id)) nextItems.splice(i, 1);
        }
      } else if (typeof packet.itemId === 'string' && packet.itemId) {
        const idx = nextItems.findIndex((entry) => entry.id === packet.itemId);
        if (idx !== -1) nextItems.splice(idx, 1);
      } else if (packet.item) {
        if (!upsertItem(packet.item)) return false;
      } else {
        return false;
      }
    } else if (action === 'redo') {
      if (packet.stroke) {
        if (!appendStrokeIfNew(packet.stroke)) return false;
      } else if (Array.isArray(packet.items) && packet.items.length > 0) {
        let appliedAny = false;
        for (const rawItem of packet.items) {
          if (upsertItem(rawItem)) appliedAny = true;
        }
        if (!appliedAny) return false;
      } else if (typeof packet.itemId === 'string' && packet.itemId) {
        const idx = nextItems.findIndex((entry) => entry.id === packet.itemId);
        if (idx !== -1) nextItems.splice(idx, 1);
      } else if (packet.item) {
        if (!upsertItem(packet.item)) return false;
      } else {
        return false;
      }
    } else if (action === 'clear') {
      syncMap?.delete(spot.id);
      nextStrokes.length = 0;
      nextItems.length = 0;
    }
  }

  const resolvedActivePage = nextPages.find((page) => page.id === nextActivePageId) ?? nextPages[0];
  const nextBoard = {
    pages: nextPages,
    activePageId: resolvedActivePage.id,
    strokes: resolvedActivePage.strokes,
    items: resolvedActivePage.items,
    revision:
      Number.isInteger(packet.revision) && packet.revision >= 0
        ? packet.revision
        : existing.revision + 1,
    updatedById: typeof packet.actorId === 'string' ? packet.actorId : existing.updatedById,
    updatedByName:
      typeof packet.actorName === 'string' ? packet.actorName.trim() : existing.updatedByName,
    updatedAt: Date.now(),
  };
  meetingWhiteboards?.set(spot.id, nextBoard);
  const isSelfActor = Boolean(self && packet.actorId && packet.actorId === self.id);
  onWhiteboardUpdated?.(nextBoard, spot, action, { isSelfActor, packet });

  if (action === 'clear') {
    dispatchMeetingPacketFeedback(
      packet,
      spot,
      MEETING_WHITEBOARD_ANNOUNCE_KEY,
      { self, others, blockedPeers, quietMode, showToast, announcer },
      (actorName) => ({
        title: translate('meeting.boardLabel'),
        detail: translate('meeting.boardClearedToast', { name: actorName }),
      }),
    );
  } else if (!isSelfActor && announcer?.announcePolite) {
    const feedback = evaluateMeetingSlideFeedback({
      self,
      spot,
      presenterId: packet.actorId ?? null,
      blockedPeers,
      quietMode,
    });
    if (feedback.shouldShowToast) {
      const actorName =
        (typeof packet.actorName === 'string' && packet.actorName.trim()) ||
        (packet.actorId ? others?.get?.(packet.actorId)?.name : '') ||
        '';
      if (actorName) {
        const announceKey =
          action === 'undo'
            ? 'meeting.boardUndoAnnounce'
            : action === 'redo'
              ? 'meeting.boardRedoAnnounce'
              : action === 'item_add'
                ? 'meeting.boardItemAddedAnnounce'
                : action === 'item_update'
                  ? 'meeting.boardItemUpdatedAnnounce'
                  : action === 'item_delete'
                    ? 'meeting.boardItemDeletedAnnounce'
                    : action === 'page_add'
                      ? 'meeting.boardPageAddedAnnounce'
                      : action === 'page_rename'
                        ? 'meeting.boardPageRenamedAnnounce'
                        : action === 'page_delete'
                          ? 'meeting.boardPageDeletedAnnounce'
                          : action === 'page_select'
                            ? 'meeting.boardPageSelectedAnnounce'
                            : action === 'template_apply'
                              ? 'meeting.boardTemplateAddedAnnounce'
                              : 'meeting.boardStrokeAnnounce';
        announcer.announcePolite(
          translate(announceKey, { name: actorName, title: announceTitle }),
          {
            dedupeKey: MEETING_WHITEBOARD_ANNOUNCE_KEY,
            throttleMs: 1500,
          },
        );
      }
    }
  }
  return true;
}

export function createMeetingWhiteboardHudController({
  boardToggleEl = null,
  boardBodyEl = null,
  boardSummaryEl = null,
  boardToolSelectEl = null,
  boardToolHandEl = null,
  boardToolPenEl = null,
  boardToolEraserEl = null,
  boardToolStickyEl = null,
  boardToolTextEl = null,
  boardToolRectEl = null,
  boardToolCircleEl = null,
  boardToolArrowEl = null,
  boardToolImageEl = null,
  boardColorSwatchEls = null,
  boardAddCenterEl = null,
  boardTemplatesEl = null,
  boardUndoEl = null,
  boardRedoEl = null,
  boardClearEl = null,
  boardClearConfirmWrapEl = null,
  boardClearConfirmEl = null,
  boardClearCancelEl = null,
  boardPageDeleteConfirmWrapEl = null,
  boardPageDeleteConfirmLabelEl = null,
  boardPageDeleteConfirmEl = null,
  boardPageDeleteCancelEl = null,
  boardExportEl = null,
  boardPagesTabsEl = null,
  boardPageActionsEl = null,
  boardPageRenameEl = null,
  boardPageRenameInputEl = null,
  boardPageDeleteEl = null,
  boardPagesCountEl = null,
  boardPageAddEl = null,
  boardStageEl = null,
  boardImagesLayerEl = null,
  boardCanvasEl = null,
  boardItemsLayerEl = null,
  boardCursorsLayerEl = null,
  boardZoomOutEl = null,
  boardZoomLabelEl = null,
  boardZoomInEl = null,
  boardFitEl = null,
  boardFollowEl = null,
  boardCursorsToggleEl = null,
  boardMinimapCanvasEl = null,
  slideReaderEl = null,
  boardStatusEl = null,
  getWhiteboard = null,
  getWhiteboardPreview = null,
  getWhiteboardPendingStrokes = null,
  getWhiteboardSyncStatus = null,
  getWhiteboardTool = () => 'pen',
  getWhiteboardColor = () => MEETING_WHITEBOARD_DEFAULT_COLOR,
  getWhiteboardCamera = () => MEETING_WHITEBOARD_DEFAULT_CAMERA,
  getWhiteboardFollowState = () => ({ following: false, presenterName: '' }),
  getWhiteboardPanState = () => 'none',
  getWhiteboardActivePageId = null,
  getRenamingBoardPageId = () => null,
  getWhiteboardHistoryState = null,
  getSelectedBoardItemId = () => null,
  getEditingBoardItemId = () => null,
  onSelectBoardPage = null,
  onStartRenameBoardPage = null,
  onCommitRenameBoardPage = null,
  onCancelRenameBoardPage = null,
  onSelectBoardItem = null,
  onStartEditBoardItem = null,
  onCommitEditBoardItem = null,
  onUpdateBoardImageAlt = null,
  onCancelEditBoardItem = null,
  onMoveBoardItem = null,
  onDeleteBoardItem = null,
  onNudgeBoardItem = null,
  getWhiteboardKeyboardCursor = null,
  getWhiteboardRemoteCursors = null,
  isWhiteboardCursorsVisible = () => true,
  onBoardFullSync = null,
  getPresenterLockState = () => ({ lock: null, isLockedByOther: false }),
  getActiveZone = () => null,
  isBoardExpanded = () => false,
  getSelfId = null,
  getIsRoomHost = null,
  slideImageLoader = undefined,
  getSessionToken = null,
  fetchFn = null,
  createObjectURL = null,
  revokeObjectURL = null,
  nowFn = () => Date.now(),
  focusWorld = null,
  t: translate = t,
} = {}) {
  const shell = { getActiveZone };
  let boardClearConfirmOpen = false;
  let boardPageDeleteConfirmPageId = null;

  let boardBackingCanvas = null;
  let boardBackingCtx = null;
  let boardCacheZoneId = null;
  let boardCachePageId = null;
  let boardCacheRevision = null;
  let boardCacheStrokes = null;
  let boardCacheStrokeCount = -1;
  let boardCacheWidth = 0;
  let boardCacheHeight = 0;
  let boardCacheCenterX = null;
  let boardCacheCenterY = null;
  let boardCacheZoom = null;

  function resetBoardRenderCache() {
    boardCacheZoneId = null;
    boardCachePageId = null;
    boardCacheRevision = null;
    boardCacheStrokes = null;
    boardCacheStrokeCount = -1;
    boardCacheWidth = 0;
    boardCacheHeight = 0;
    boardCacheCenterX = null;
    boardCacheCenterY = null;
    boardCacheZoom = null;
    invalidateWhiteboardMinimapCache(boardMinimapCanvasEl);
  }
  const boardItemNodeMap = new Map();
  const boardImageNodeMap = new Map();
  const boardImageLoaderUnsubs = new Map();
  let previousBoardItemIds = [];
  const boardArrowVisualMap = new Map();
  let boardArrowsSvgEl = null;
  let activeBoardPageContext = { zoneId: null, pageId: null, isLockedByOther: false };
  let activeRenameInputPageId = null;
  let renameInputSettled = false;
  const boardPageActionCleanupFns = [];

  const boardPageTablist = createDynamicTablistController({
    tablist: boardPagesTabsEl,
    controlsId: 'meeting-board-stage',
    className: 'meeting-board-page-tab',
    datasetKey: 'pageId',
    onSelect: (pageId, { item } = {}) => {
      const targetZoneId = item?.zoneId ?? activeBoardPageContext.zoneId;
      onSelectBoardPage?.(targetZoneId, pageId);
    },
    onCreateButton: (tabBtn, entry) => {
      tabBtn.addEventListener?.('dblclick', (ev) => {
        if (entry.item?.isLockedByOther) return;
        ev.stopPropagation?.();
        onStartRenameBoardPage?.(entry.id);
      });
    },
    getFallbackTargets: () => [boardPageAddEl, boardCanvasEl, boardToggleEl],
    onFallback: focusWorld,
  });

  function bindBoardPageActionListeners() {
    for (const cleanup of boardPageActionCleanupFns.splice(0)) cleanup();
    if (boardPageRenameEl) {
      const onRenameClick = (ev) => {
        ev.stopPropagation?.();
        if (activeBoardPageContext.isLockedByOther || !activeBoardPageContext.pageId) return;
        onStartRenameBoardPage?.(activeBoardPageContext.pageId);
      };
      boardPageRenameEl.addEventListener?.('click', onRenameClick);
      boardPageActionCleanupFns.push(() => {
        boardPageRenameEl?.removeEventListener?.('click', onRenameClick);
      });
    }
    if (boardPageDeleteEl) {
      const onDeleteClick = (ev) => {
        ev.stopPropagation?.();
        if (activeBoardPageContext.isLockedByOther || !activeBoardPageContext.pageId) return;
        const nextConfirmPageId =
          boardPageDeleteConfirmPageId === activeBoardPageContext.pageId
            ? null
            : activeBoardPageContext.pageId;
        setBoardPageDeleteConfirmPageId(nextConfirmPageId, { restoreFocus: true });
      };
      boardPageDeleteEl.addEventListener?.('click', onDeleteClick);
      boardPageActionCleanupFns.push(() => {
        boardPageDeleteEl?.removeEventListener?.('click', onDeleteClick);
      });
    }
    if (boardPageRenameInputEl) {
      const commitRename = ({ restoreFocus = true } = {}) => {
        if (renameInputSettled || !activeRenameInputPageId) return;
        renameInputSettled = true;
        onCommitRenameBoardPage?.(
          activeBoardPageContext.zoneId,
          activeRenameInputPageId,
          boardPageRenameInputEl.value,
          { restoreFocus },
        );
      };
      const cancelRename = ({ restoreFocus = true } = {}) => {
        if (renameInputSettled || !activeRenameInputPageId) return;
        renameInputSettled = true;
        onCancelRenameBoardPage?.({ restoreFocus });
      };
      const onRenameKeyDown = (ev) => {
        ev.stopPropagation?.();
        if (ev.key === 'Enter') {
          if (ev.isComposing || ev.keyCode === 229) return;
          ev.preventDefault?.();
          commitRename({ restoreFocus: true });
        } else if (ev.key === 'Escape') {
          ev.preventDefault?.();
          cancelRename({ restoreFocus: true });
        }
      };
      const onRenameBlur = () => {
        commitRename({ restoreFocus: false });
      };
      boardPageRenameInputEl.addEventListener?.('keydown', onRenameKeyDown);
      boardPageRenameInputEl.addEventListener?.('blur', onRenameBlur);
      boardPageActionCleanupFns.push(() => {
        boardPageRenameInputEl?.removeEventListener?.('keydown', onRenameKeyDown);
        boardPageRenameInputEl?.removeEventListener?.('blur', onRenameBlur);
      });
    }
  }
  bindBoardPageActionListeners();

  function clearBoardItemNodes() {
    boardItemNodeMap.clear();
    boardImageNodeMap.clear();
    for (const unsub of boardImageLoaderUnsubs.values()) {
      unsub?.();
    }
    boardImageLoaderUnsubs.clear();
    previousBoardItemIds = [];
    boardArrowVisualMap.clear();
    boardArrowsSvgEl = null;
  }

  function clearBoardPageNodes({ doc = null, restoreFocus = false } = {}) {
    activeBoardPageContext = { zoneId: null, pageId: null, isLockedByOther: false };
    activeRenameInputPageId = null;
    renameInputSettled = false;
    boardPageTablist.clear({
      doc,
      restoreFocus,
      fallbackTargets: [boardToggleEl],
      onFallback: focusWorld,
    });
  }
  const activeSlideImageLoader = resolveSlideImageLoader({
    slideImageLoader,
    getSessionToken,
    fetchFn,
    createObjectURL,
    revokeObjectURL,
  });

  let cachedBoardStageRect = null;
  let cachedBoardCanvasRect = null;

  function invalidateBoardRects() {
    cachedBoardStageRect = null;
    cachedBoardCanvasRect = null;
  }

  function getBoardStageRect({ refresh = false } = {}) {
    if (!refresh && cachedBoardStageRect) {
      return cachedBoardStageRect;
    }
    const rect = boardStageEl?.getBoundingClientRect?.() ?? null;
    if (rect && rect.width > 0 && rect.height > 0) {
      cachedBoardStageRect = rect;
      return rect;
    }
    cachedBoardStageRect = null;
    return null;
  }

  function getBoardCanvasRect({ refresh = false } = {}) {
    if (!refresh && cachedBoardCanvasRect) {
      return cachedBoardCanvasRect;
    }
    const rect = boardCanvasEl?.getBoundingClientRect?.() ?? null;
    if (rect && rect.width > 0 && rect.height > 0) {
      cachedBoardCanvasRect = rect;
      return rect;
    }
    cachedBoardCanvasRect = null;
    return null;
  }

  bindBoardPageActionListeners();

  function ensureBoardBackingCanvas() {
    if (boardBackingCanvas && boardBackingCtx) return true;
    const targetDoc = resolveDoc(boardCanvasEl, boardBodyEl);
    if (!targetDoc || typeof targetDoc.createElement !== 'function') return false;
    const offscreen = targetDoc.createElement('canvas');
    const offscreenCtx = offscreen?.getContext?.('2d') ?? null;
    if (!offscreenCtx) return false;
    boardBackingCanvas = offscreen;
    boardBackingCtx = offscreenCtx;
    return true;
  }

  function renderBoardCanvas(
    zoneId,
    board,
    previewStroke = null,
    { rect = null, activePage = null, keyboardCursor = null } = {},
  ) {
    if (!boardCanvasEl || typeof boardCanvasEl.getContext !== 'function') return false;
    const page =
      activePage ?? resolveMeetingWhiteboardPage(board, getWhiteboardActivePageId?.(zoneId));
    const strokes = Array.isArray(page?.strokes) ? page.strokes : [];
    const camera = clampWhiteboardCamera(getWhiteboardCamera?.(zoneId));
    const rawPendingStrokes = zoneId ? (getWhiteboardPendingStrokes?.(zoneId) ?? []) : [];
    const pendingStrokes = rawPendingStrokes.filter(
      (entry) => !entry.pageId || entry.pageId === page.id,
    );
    const { targetWidth, targetHeight } = resolveWhiteboardCanvasSize(boardCanvasEl, {
      rect: rect ?? getBoardCanvasRect(),
    });
    if (boardCanvasEl.width !== targetWidth) boardCanvasEl.width = targetWidth;
    if (boardCanvasEl.height !== targetHeight) boardCanvasEl.height = targetHeight;
    const ctx = boardCanvasEl.getContext('2d');
    if (!ctx) return false;

    const revision = board?.revision ?? null;
    if (ensureBoardBackingCanvas() && typeof ctx.drawImage === 'function') {
      const cacheStale =
        boardCacheZoneId !== zoneId ||
        boardCachePageId !== page.id ||
        boardCacheRevision !== revision ||
        boardCacheStrokes !== strokes ||
        boardCacheStrokeCount !== strokes.length ||
        boardCacheWidth !== targetWidth ||
        boardCacheHeight !== targetHeight ||
        boardCacheCenterX !== camera.centerX ||
        boardCacheCenterY !== camera.centerY ||
        boardCacheZoom !== camera.zoom;
      if (cacheStale) {
        if (boardBackingCanvas.width !== targetWidth) boardBackingCanvas.width = targetWidth;
        if (boardBackingCanvas.height !== targetHeight) boardBackingCanvas.height = targetHeight;
        boardBackingCtx.clearRect(0, 0, targetWidth, targetHeight);
        for (const stroke of strokes) {
          drawWhiteboardStroke(boardBackingCtx, stroke, targetWidth, targetHeight, camera);
        }
        boardCacheZoneId = zoneId;
        boardCachePageId = page.id;
        boardCacheRevision = revision;
        boardCacheStrokes = strokes;
        boardCacheStrokeCount = strokes.length;
        boardCacheWidth = targetWidth;
        boardCacheHeight = targetHeight;
        boardCacheCenterX = camera.centerX;
        boardCacheCenterY = camera.centerY;
        boardCacheZoom = camera.zoom;
      }
      ctx.clearRect(0, 0, targetWidth, targetHeight);
      ctx.drawImage(boardBackingCanvas, 0, 0);
      for (const pendingStroke of pendingStrokes) {
        drawWhiteboardStroke(ctx, pendingStroke, targetWidth, targetHeight, camera);
      }
      if (previewStroke) {
        drawWhiteboardStroke(ctx, previewStroke, targetWidth, targetHeight, camera);
      }
      if (keyboardCursor) {
        drawWhiteboardKeyboardCursor(ctx, keyboardCursor, targetWidth, targetHeight);
      }
      return true;
    }

    ctx.clearRect(0, 0, targetWidth, targetHeight);
    for (const stroke of strokes) {
      drawWhiteboardStroke(ctx, stroke, targetWidth, targetHeight, camera);
    }
    for (const pendingStroke of pendingStrokes) {
      drawWhiteboardStroke(ctx, pendingStroke, targetWidth, targetHeight, camera);
    }
    if (previewStroke) {
      drawWhiteboardStroke(ctx, previewStroke, targetWidth, targetHeight, camera);
    }
    if (keyboardCursor) {
      drawWhiteboardKeyboardCursor(ctx, keyboardCursor, targetWidth, targetHeight);
    }
    return true;
  }

  function getBoardToolEntries() {
    return [
      { id: 'select', el: boardToolSelectEl },
      { id: 'hand', el: boardToolHandEl },
      { id: 'pen', el: boardToolPenEl },
      { id: 'eraser', el: boardToolEraserEl },
      { id: 'sticky', el: boardToolStickyEl },
      { id: 'text', el: boardToolTextEl },
      { id: 'rect', el: boardToolRectEl },
      { id: 'circle', el: boardToolCircleEl },
      { id: 'arrow', el: boardToolArrowEl },
    ];
  }

  function setArrowSvgGeometry(visual, x1, y1, x2, y2, zoom) {
    if (!visual) return;
    const angle = Math.atan2(y2 - y1, x2 - x1);
    const headLen = Math.max(8, Math.min(20, 12 * zoom));
    visual.line.setAttribute('x1', String(x1));
    visual.line.setAttribute('y1', String(y1));
    visual.line.setAttribute('x2', String(x2));
    visual.line.setAttribute('y2', String(y2));
    const p1x = x2 - headLen * Math.cos(angle - Math.PI / 6);
    const p1y = y2 - headLen * Math.sin(angle - Math.PI / 6);
    const p2x = x2 - headLen * Math.cos(angle + Math.PI / 6);
    const p2y = y2 - headLen * Math.sin(angle + Math.PI / 6);
    visual.head.setAttribute('points', `${x2},${y2} ${p1x},${p1y} ${p2x},${p2y}`);
    visual.hit.setAttribute('x1', String(x1));
    visual.hit.setAttribute('y1', String(y1));
    visual.hit.setAttribute('x2', String(x2));
    visual.hit.setAttribute('y2', String(y2));
  }

  function resizeBoardImageByStep(targetEntry, deltaStep) {
    if (targetEntry?.item?.type !== 'image' || targetEntry.isLockedByOther) return;
    const targetItem = targetEntry.item;
    const orig = {
      x: targetItem.x ?? 0,
      y: targetItem.y ?? 0,
      w: targetItem.w ?? 0.42,
      h: targetItem.h ?? 0.32,
      naturalWidth: targetItem.naturalWidth,
      naturalHeight: targetItem.naturalHeight,
    };
    const patch = computeAspectPreservingImageResize('se', orig, deltaStep, 0);
    if (patch.x === orig.x && patch.y === orig.y && patch.w === orig.w && patch.h === orig.h) {
      return;
    }
    onMoveBoardItem?.(targetEntry.zoneId, targetItem.id, patch);
  }

  function renderBoardItems(
    zone,
    activePage,
    {
      isLockedByOther,
      canHostDelete,
      selfId,
      activeTool,
      camera = MEETING_WHITEBOARD_DEFAULT_CAMERA,
      suppressFocusRestore = false,
    },
  ) {
    if (!boardItemsLayerEl) return;
    const doc = resolveDoc(boardItemsLayerEl, boardCanvasEl, boardBodyEl);
    if (!doc || typeof doc.createElement !== 'function') return;

    const cam = clampWhiteboardCamera(camera);
    const items = Array.isArray(activePage?.items) ? activePage.items : [];
    const selectedId = getSelectedBoardItemId?.() ?? null;
    const editingId = !isLockedByOther ? (getEditingBoardItemId?.() ?? null) : null;
    const panState = getWhiteboardPanState?.() ?? 'none';
    const isPassthrough =
      activeTool === 'pen' ||
      activeTool === 'eraser' ||
      activeTool === 'hand' ||
      panState !== 'none';

    if (boardItemsLayerEl.dataset) {
      const nextPassthrough = String(isPassthrough);
      if (boardItemsLayerEl.dataset.passthrough !== nextPassthrough) {
        boardItemsLayerEl.dataset.passthrough = nextPassthrough;
      }
    }

    const activeEl = doc.activeElement ?? null;
    let focusedItemId = null;
    let focusedControl = null;
    if (activeEl) {
      for (const [id, entry] of boardItemNodeMap) {
        if (entry.editorEl && activeEl === entry.editorEl) {
          focusedItemId = id;
          focusedControl = 'editor';
          break;
        }
        if (entry.editBtn && activeEl === entry.editBtn) {
          focusedItemId = id;
          focusedControl = 'edit';
          break;
        }
        if (entry.delBtn && activeEl === entry.delBtn) {
          focusedItemId = id;
          focusedControl = 'delete';
          break;
        }
        if (entry.imageAltInputEl && activeEl === entry.imageAltInputEl) {
          focusedItemId = id;
          focusedControl = 'imageAlt';
          break;
        }
        if (entry.imageShrinkBtn && activeEl === entry.imageShrinkBtn) {
          focusedItemId = id;
          focusedControl = 'imageShrink';
          break;
        }
        if (entry.imageEnlargeBtn && activeEl === entry.imageEnlargeBtn) {
          focusedItemId = id;
          focusedControl = 'imageEnlarge';
          break;
        }
        if (entry.imageDelBtn && activeEl === entry.imageDelBtn) {
          focusedItemId = id;
          focusedControl = 'imageDelete';
          break;
        }
        if (
          entry.bodyBtn === activeEl ||
          (typeof entry.bodyBtn?.contains === 'function' && entry.bodyBtn.contains(activeEl)) ||
          entry.el === activeEl ||
          (typeof entry.el.contains === 'function' && entry.el.contains(activeEl))
        ) {
          focusedItemId = id;
          focusedControl = 'body';
          break;
        }
      }
    }

    const halfW = 0.5 / cam.zoom;
    const halfH = 0.5 / cam.zoom;
    const cullPad = Math.max(0.15, 0.15 / cam.zoom);
    const visMinX = cam.centerX - halfW - cullPad;
    const visMaxX = cam.centerX + halfW + cullPad;
    const visMinY = cam.centerY - halfH - cullPad;
    const visMaxY = cam.centerY + halfH + cullPad;

    const isItemVisible = (item) => {
      if (item.id === selectedId || item.id === editingId) return true;
      if (item.type === 'arrow') {
        const minX = Math.min(item.x ?? 0, item.x2 ?? item.x ?? 0);
        const maxX = Math.max(item.x ?? 0, item.x2 ?? item.x ?? 0);
        const minY = Math.min(item.y ?? 0, item.y2 ?? item.y ?? 0);
        const maxY = Math.max(item.y ?? 0, item.y2 ?? item.y ?? 0);
        return maxX >= visMinX && minX <= visMaxX && maxY >= visMinY && minY <= visMaxY;
      }
      const x = item.x ?? 0;
      const y = item.y ?? 0;
      const w = item.w ?? 0.18;
      const h = item.h ?? 0.16;
      return x + w >= visMinX && x <= visMaxX && y + h >= visMinY && y <= visMaxY;
    };

    const desiredNodes = [];
    const arrowItems = items.filter((item) => item.type === 'arrow' && isItemVisible(item));
    if (arrowItems.length > 0 && typeof doc.createElementNS === 'function') {
      const SVG_NS = 'http://www.w3.org/2000/svg';
      if (!boardArrowsSvgEl) {
        boardArrowsSvgEl = doc.createElementNS(SVG_NS, 'svg');
        boardArrowsSvgEl.setAttribute('class', 'meeting-board-arrows-svg');
        boardArrowsSvgEl.setAttribute(
          'viewBox',
          `0 0 ${WHITEBOARD_EXPORT_WIDTH} ${WHITEBOARD_EXPORT_HEIGHT}`,
        );
        boardArrowsSvgEl.setAttribute('preserveAspectRatio', 'none');
        boardArrowsSvgEl.setAttribute('aria-hidden', 'true');
      }
      const nextArrowIds = new Set();
      const desiredSvgChildren = [];
      for (const arrow of arrowItems) {
        nextArrowIds.add(arrow.id);
        let visual = boardArrowVisualMap.get(arrow.id);
        if (!visual) {
          const line = doc.createElementNS(SVG_NS, 'line');
          line.setAttribute('stroke-linecap', 'round');
          const head = doc.createElementNS(SVG_NS, 'polygon');
          const hit = doc.createElementNS(SVG_NS, 'line');
          hit.setAttribute('class', 'meeting-board-arrow-hit');
          visual = { line, head, hit, arrowId: arrow.id };
          hit.addEventListener?.('pointerdown', (ev) => {
            ev.stopPropagation?.();
            onSelectBoardItem?.(visual.arrowId);
          });
          boardArrowVisualMap.set(arrow.id, visual);
        }
        visual.arrowId = arrow.id;
        const color = arrow.color || MEETING_WHITEBOARD_DEFAULT_COLOR;
        const isSelected = selectedId === arrow.id;
        visual.line.setAttribute('stroke', color);
        visual.line.setAttribute('stroke-width', isSelected ? '3.5' : '2.5');
        visual.head.setAttribute('fill', color);
        if (!boardItemNodeMap.get(arrow.id)?.isDragging) {
          const [x1, y1] = worldToScreen(
            arrow.x ?? 0,
            arrow.y ?? 0,
            cam,
            WHITEBOARD_EXPORT_WIDTH,
            WHITEBOARD_EXPORT_HEIGHT,
          );
          const [x2, y2] = worldToScreen(
            arrow.x2 ?? arrow.x ?? 0,
            arrow.y2 ?? arrow.y ?? 0,
            cam,
            WHITEBOARD_EXPORT_WIDTH,
            WHITEBOARD_EXPORT_HEIGHT,
          );
          setArrowSvgGeometry(visual, x1, y1, x2, y2, cam.zoom);
        }
        desiredSvgChildren.push(visual.line, visual.head, visual.hit);
      }
      reconcileChildren(boardArrowsSvgEl, desiredSvgChildren, doc);
      for (const [arrowId] of boardArrowVisualMap) {
        if (!nextArrowIds.has(arrowId)) boardArrowVisualMap.delete(arrowId);
      }
      desiredNodes.push(boardArrowsSvgEl);
    } else {
      boardArrowVisualMap.clear();
    }

    const nextVisibleIds = new Set();
    const nextVisibleOrder = [];
    let editorToFocus = null;
    for (const item of items) {
      if (!isItemVisible(item)) continue;
      nextVisibleIds.add(item.id);
      nextVisibleOrder.push(item.id);
      const isSelected = selectedId === item.id;
      const isEditing = editingId === item.id;
      const canDelete = !isLockedByOther && (item.authorId === selfId || canHostDelete);

      let entry = boardItemNodeMap.get(item.id);
      if (!entry) {
        const el = doc.createElement('div');
        el.setAttribute('role', 'group');
        const bodyBtn = doc.createElement('button');
        bodyBtn.type = 'button';
        bodyBtn.className = 'meeting-board-item-body';
        const createdEntry = {
          el,
          bodyBtn,
          authorEl: null,
          textEl: null,
          actionsEl: null,
          editBtn: null,
          delBtn: null,
          editorEl: null,
          resizeHandles: null,
          imageBarEl: null,
          imageAltInputEl: null,
          imageShrinkBtn: null,
          imageEnlargeBtn: null,
          imageDelBtn: null,
          hasEditBtn: false,
          hasDeleteBtn: false,
          zoneId: zone.id,
          item,
          cam,
          isSelected,
          isEditing,
          isLockedByOther,
          canDelete,
          isDragging: false,
        };
        el.addEventListener?.('keydown', (ev) => {
          if (createdEntry.isEditing) return;
          if (ev.key === 'Escape') {
            ev.preventDefault?.();
            ev.stopPropagation?.();
            onSelectBoardItem?.(null);
          }
        });
        bodyBtn.addEventListener?.('click', (ev) => {
          if (createdEntry.isEditing) return;
          ev.stopPropagation?.();
          onSelectBoardItem?.(createdEntry.item.id);
        });
        bodyBtn.addEventListener?.('dblclick', (ev) => {
          if (createdEntry.isEditing) return;
          ev.stopPropagation?.();
          if (createdEntry.isLockedByOther) return;
          onStartEditBoardItem?.(createdEntry.item.id);
        });
        bodyBtn.addEventListener?.('keydown', (ev) => {
          if (createdEntry.isEditing) return;
          if (ev.key === 'Escape') {
            ev.preventDefault?.();
            ev.stopPropagation?.();
            onSelectBoardItem?.(null);
            return;
          }
          if (ev.target && ev.target !== bodyBtn) return;
          if (ev.key === ' ') {
            ev.preventDefault?.();
            ev.stopPropagation?.();
            onSelectBoardItem?.(createdEntry.item.id);
            return;
          }
          if (createdEntry.isLockedByOther) return;
          if (ev.key === 'Enter' || ev.key === 'F2') {
            ev.preventDefault?.();
            ev.stopPropagation?.();
            onStartEditBoardItem?.(createdEntry.item.id);
            return;
          }
          if (ev.key === 'Delete' || ev.key === 'Backspace') {
            ev.preventDefault?.();
            ev.stopPropagation?.();
            onDeleteBoardItem?.(createdEntry.zoneId, createdEntry.item.id);
            return;
          }
          const step = ev.shiftKey ? 0.05 : 0.02;
          if (ev.key === 'ArrowLeft') {
            ev.preventDefault?.();
            ev.stopPropagation?.();
            onNudgeBoardItem?.(createdEntry.zoneId, createdEntry.item.id, -step, 0);
          } else if (ev.key === 'ArrowRight') {
            ev.preventDefault?.();
            ev.stopPropagation?.();
            onNudgeBoardItem?.(createdEntry.zoneId, createdEntry.item.id, step, 0);
          } else if (ev.key === 'ArrowUp') {
            ev.preventDefault?.();
            ev.stopPropagation?.();
            onNudgeBoardItem?.(createdEntry.zoneId, createdEntry.item.id, 0, -step);
          } else if (ev.key === 'ArrowDown') {
            ev.preventDefault?.();
            ev.stopPropagation?.();
            onNudgeBoardItem?.(createdEntry.zoneId, createdEntry.item.id, 0, step);
          } else if (
            createdEntry.item.type === 'image' &&
            createdEntry.isSelected &&
            !ev.ctrlKey &&
            !ev.metaKey &&
            !ev.altKey &&
            (ev.key === '+' || ev.key === '=' || ev.key === '-' || ev.key === '_')
          ) {
            ev.preventDefault?.();
            ev.stopPropagation?.();
            const delta = ev.key === '+' || ev.key === '=' ? step : -step;
            resizeBoardImageByStep(createdEntry, delta);
          }
        });
        bodyBtn.addEventListener?.('pointerdown', (ev) => {
          if (createdEntry.isEditing) return;
          if (ev.button !== undefined && ev.button !== 0) return;
          ev.stopPropagation?.();
          onSelectBoardItem?.(createdEntry.item.id);
          if (createdEntry.isLockedByOther) return;
          const stageRect = getBoardCanvasRect();
          if (!stageRect || stageRect.width <= 0 || stageRect.height <= 0) return;
          const dragItem = createdEntry.item;
          const dragZoneId = createdEntry.zoneId;
          const dragCam = createdEntry.cam;
          const startClientX = ev.clientX;
          const startClientY = ev.clientY;
          const origX = dragItem.x ?? 0;
          const origY = dragItem.y ?? 0;
          const origX2 = dragItem.x2 ?? origX;
          const origY2 = dragItem.y2 ?? origY;
          let latestDx = 0;
          let latestDy = 0;
          let moved = false;
          createdEntry.isDragging = true;

          const computeNextPatch = (dx, dy) => {
            if (dragItem.type === 'arrow') {
              const minDx = MEETING_WHITEBOARD_WORLD_MIN - Math.min(origX, origX2);
              const maxDx = MEETING_WHITEBOARD_WORLD_MAX - Math.max(origX, origX2);
              const minDy = MEETING_WHITEBOARD_WORLD_MIN - Math.min(origY, origY2);
              const maxDy = MEETING_WHITEBOARD_WORLD_MAX - Math.max(origY, origY2);
              const clampedDx = Math.min(maxDx, Math.max(minDx, dx));
              const clampedDy = Math.min(maxDy, Math.max(minDy, dy));
              return {
                x: Math.round((origX + clampedDx) * 10_000) / 10_000,
                y: Math.round((origY + clampedDy) * 10_000) / 10_000,
                x2: Math.round((origX2 + clampedDx) * 10_000) / 10_000,
                y2: Math.round((origY2 + clampedDy) * 10_000) / 10_000,
              };
            }
            const maxX = Math.max(
              MEETING_WHITEBOARD_WORLD_MIN,
              MEETING_WHITEBOARD_WORLD_MAX - (dragItem.w ?? 0.18),
            );
            const maxY = Math.max(
              MEETING_WHITEBOARD_WORLD_MIN,
              MEETING_WHITEBOARD_WORLD_MAX - (dragItem.h ?? 0.16),
            );
            return {
              x:
                Math.round(
                  Math.min(maxX, Math.max(MEETING_WHITEBOARD_WORLD_MIN, origX + dx)) * 10_000,
                ) / 10_000,
              y:
                Math.round(
                  Math.min(maxY, Math.max(MEETING_WHITEBOARD_WORLD_MIN, origY + dy)) * 10_000,
                ) / 10_000,
            };
          };

          const applyArrowPreview = (ax1, ay1, ax2, ay2) => {
            const mx = (ax1 + ax2) / 2;
            const my = (ay1 + ay2) / 2;
            const [sxPct, syPct] = worldToScreen(mx, my, dragCam, 100, 100);
            el.style.left = `${Math.max(-20, Math.min(110, sxPct - 4))}%`;
            el.style.top = `${Math.max(-20, Math.min(110, syPct - 4))}%`;
            const visual = boardArrowVisualMap.get(dragItem.id);
            if (visual) {
              const [sx1, sy1] = worldToScreen(
                ax1,
                ay1,
                dragCam,
                WHITEBOARD_EXPORT_WIDTH,
                WHITEBOARD_EXPORT_HEIGHT,
              );
              const [sx2, sy2] = worldToScreen(
                ax2,
                ay2,
                dragCam,
                WHITEBOARD_EXPORT_WIDTH,
                WHITEBOARD_EXPORT_HEIGHT,
              );
              setArrowSvgGeometry(visual, sx1, sy1, sx2, sy2, dragCam.zoom);
            }
          };

          const onMove = (moveEv) => {
            const dx = (moveEv.clientX - startClientX) / (stageRect.width * dragCam.zoom);
            const dy = (moveEv.clientY - startClientY) / (stageRect.height * dragCam.zoom);
            if (!moved && Math.hypot(dx, dy) < 0.005 / dragCam.zoom) return;
            moved = true;
            latestDx = dx;
            latestDy = dy;
            const patch = computeNextPatch(dx, dy);
            if (dragItem.type === 'arrow') {
              applyArrowPreview(patch.x, patch.y, patch.x2, patch.y2);
            } else {
              const [nextLeftPct, nextTopPct] = worldToScreen(patch.x, patch.y, dragCam, 100, 100);
              el.style.left = `${nextLeftPct}%`;
              el.style.top = `${nextTopPct}%`;
              if (dragItem.type === 'image') {
                const imgEntry = boardImageNodeMap.get(dragItem.id);
                if (imgEntry?.el) {
                  imgEntry.el.style.left = `${nextLeftPct}%`;
                  imgEntry.el.style.top = `${nextTopPct}%`;
                }
              }
            }
          };

          const dragDoc = resolveDoc(el, boardItemsLayerEl, boardCanvasEl);
          const win = dragDoc?.defaultView ?? (typeof window !== 'undefined' ? window : null);
          const cleanup = () => {
            createdEntry.isDragging = false;
            win?.removeEventListener?.('pointermove', onMove);
            win?.removeEventListener?.('pointerup', onUp);
            win?.removeEventListener?.('pointercancel', onCancel);
          };
          const onUp = () => {
            cleanup();
            if (moved) {
              onMoveBoardItem?.(dragZoneId, dragItem.id, computeNextPatch(latestDx, latestDy));
            }
          };
          const onCancel = () => {
            cleanup();
            if (moved) {
              if (dragItem.type === 'arrow') {
                applyArrowPreview(origX, origY, origX2, origY2);
              } else {
                const [origLeftPct, origTopPct] = worldToScreen(origX, origY, dragCam, 100, 100);
                el.style.left = `${origLeftPct}%`;
                el.style.top = `${origTopPct}%`;
                if (dragItem.type === 'image') {
                  const imgEntry = boardImageNodeMap.get(dragItem.id);
                  if (imgEntry?.el) {
                    imgEntry.el.style.left = `${origLeftPct}%`;
                    imgEntry.el.style.top = `${origTopPct}%`;
                  }
                }
              }
            }
          };
          win?.addEventListener?.('pointermove', onMove);
          win?.addEventListener?.('pointerup', onUp);
          win?.addEventListener?.('pointercancel', onCancel);
        });
        entry = createdEntry;
        boardItemNodeMap.set(item.id, entry);
      }

      entry.zoneId = zone.id;
      entry.item = item;
      entry.cam = cam;
      entry.isSelected = isSelected;
      entry.isEditing = isEditing;
      entry.isLockedByOther = isLockedByOther;
      entry.canDelete = canDelete;

      const { el } = entry;
      const nextClassName =
        item.type === 'arrow'
          ? 'meeting-board-item meeting-board-item--arrow-handle'
          : `meeting-board-item meeting-board-item--${item.type}`;
      if (el.className !== nextClassName) el.className = nextClassName;

      if (!entry.isDragging) {
        if (item.type === 'arrow') {
          const mx = ((item.x ?? 0) + (item.x2 ?? item.x ?? 0)) / 2;
          const my = ((item.y ?? 0) + (item.y2 ?? item.y ?? 0)) / 2;
          const [sxPct, syPct] = worldToScreen(mx, my, cam, 100, 100);
          el.style.left = `${Math.max(-20, Math.min(110, sxPct - 4))}%`;
          el.style.top = `${Math.max(-20, Math.min(110, syPct - 4))}%`;
        } else {
          const [leftPct, topPct] = worldToScreen(item.x ?? 0, item.y ?? 0, cam, 100, 100);
          el.style.left = `${leftPct}%`;
          el.style.top = `${topPct}%`;
          el.style.width = `${(item.w ?? 0.18) * cam.zoom * 100}%`;
          el.style.height = `${(item.h ?? 0.16) * cam.zoom * 100}%`;
          if (item.type === 'rect' || item.type === 'circle') {
            el.style.borderColor = item.color || MEETING_WHITEBOARD_DEFAULT_COLOR;
          }
        }
      }

      if (el.dataset) {
        el.dataset.itemId = item.id;
        el.dataset.itemType = item.type;
        el.dataset.color = item.color || MEETING_WHITEBOARD_DEFAULT_COLOR;
        el.dataset.selected = String(isSelected);
        el.dataset.locked = String(isLockedByOther);
      }

      const typeLabelKey = BOARD_ITEM_TYPE_LABEL_KEYS[item.type];
      const typeLabel = typeLabelKey ? translate(typeLabelKey) : item.type;
      const itemLabelDetail = item.type === 'image' ? item.alt || '' : item.text || '';
      const itemAriaLabel = `${typeLabel}${itemLabelDetail ? `: ${itemLabelDetail}` : ''}`;
      if (el.getAttribute?.('aria-label') !== itemAriaLabel) {
        el.setAttribute('aria-label', itemAriaLabel);
      }
      const pressedValue = String(isSelected);
      if (entry.bodyBtn.getAttribute?.('aria-pressed') !== pressedValue) {
        entry.bodyBtn.setAttribute('aria-pressed', pressedValue);
      }
      if (entry.bodyBtn.getAttribute?.('aria-label') !== itemAriaLabel) {
        entry.bodyBtn.setAttribute('aria-label', itemAriaLabel);
      }

      const desiredItemChildren = [];
      if (item.type === 'image') {
        entry.editorEl = null;
        reconcileChildren(entry.bodyBtn, [], doc);
        desiredItemChildren.push(entry.bodyBtn);

        if (isSelected && !isLockedByOther) {
          if (!entry.resizeHandles) {
            const corners = ['nw', 'ne', 'sw', 'se'];
            entry.resizeHandles = corners.map((corner) => {
              const handle = doc.createElement('span');
              handle.className = 'meeting-board-resize-handle';
              if (handle.dataset) handle.dataset.resizeCorner = corner;
              handle.addEventListener?.('pointerdown', (ev) => {
                if (ev.button !== undefined && ev.button !== 0) return;
                ev.stopPropagation?.();
                ev.preventDefault?.();
                if (entry.isLockedByOther) return;
                const stageRect = getBoardCanvasRect();
                if (!stageRect || stageRect.width <= 0 || stageRect.height <= 0) return;
                const resizeItem = entry.item;
                const resizeZoneId = entry.zoneId;
                const resizeCam = entry.cam;
                const startClientX = ev.clientX;
                const startClientY = ev.clientY;
                const orig = {
                  x: resizeItem.x ?? 0,
                  y: resizeItem.y ?? 0,
                  w: resizeItem.w ?? 0.42,
                  h: resizeItem.h ?? 0.32,
                  naturalWidth: resizeItem.naturalWidth,
                  naturalHeight: resizeItem.naturalHeight,
                };
                let latestPatch = null;
                let moved = false;
                entry.isDragging = true;

                const applyBoxPreview = (box) => {
                  const [leftPct, topPct] = worldToScreen(box.x, box.y, resizeCam, 100, 100);
                  const wPct = `${box.w * resizeCam.zoom * 100}%`;
                  const hPct = `${box.h * resizeCam.zoom * 100}%`;
                  el.style.left = `${leftPct}%`;
                  el.style.top = `${topPct}%`;
                  el.style.width = wPct;
                  el.style.height = hPct;
                  const imgEntry = boardImageNodeMap.get(resizeItem.id);
                  if (imgEntry?.el) {
                    imgEntry.el.style.left = `${leftPct}%`;
                    imgEntry.el.style.top = `${topPct}%`;
                    imgEntry.el.style.width = wPct;
                    imgEntry.el.style.height = hPct;
                  }
                };

                const onMove = (moveEv) => {
                  const dx = (moveEv.clientX - startClientX) / (stageRect.width * resizeCam.zoom);
                  const dy = (moveEv.clientY - startClientY) / (stageRect.height * resizeCam.zoom);
                  if (!moved && Math.hypot(dx, dy) < 0.003 / resizeCam.zoom) return;
                  moved = true;
                  latestPatch = computeAspectPreservingImageResize(corner, orig, dx, dy);
                  applyBoxPreview(latestPatch);
                };

                const dragDoc = resolveDoc(el, boardItemsLayerEl, boardCanvasEl);
                const win = dragDoc?.defaultView ?? (typeof window !== 'undefined' ? window : null);
                const cleanup = () => {
                  entry.isDragging = false;
                  win?.removeEventListener?.('pointermove', onMove);
                  win?.removeEventListener?.('pointerup', onUp);
                  win?.removeEventListener?.('pointercancel', onCancel);
                };
                const onUp = () => {
                  cleanup();
                  if (moved && latestPatch) {
                    onMoveBoardItem?.(resizeZoneId, resizeItem.id, latestPatch);
                  }
                };
                const onCancel = () => {
                  cleanup();
                  if (moved) {
                    applyBoxPreview(orig);
                  }
                };
                win?.addEventListener?.('pointermove', onMove);
                win?.addEventListener?.('pointerup', onUp);
                win?.addEventListener?.('pointercancel', onCancel);
              });
              return handle;
            });
          }
          for (const handle of entry.resizeHandles) {
            desiredItemChildren.push(handle);
          }

          if (!entry.imageBarEl) {
            const barEl = doc.createElement('div');
            barEl.className = 'meeting-board-image-bar';
            barEl.addEventListener?.('pointerdown', (ev) => {
              ev.stopPropagation?.();
            });
            barEl.addEventListener?.('dblclick', (ev) => {
              ev.stopPropagation?.();
            });
            const altInput = doc.createElement('input');
            altInput.type = 'text';
            altInput.className = 'meeting-board-image-alt-input';
            altInput.setAttribute('maxlength', String(MEETING_WHITEBOARD_IMAGE_ALT_MAX_LENGTH));
            altInput.setAttribute('aria-label', translate('meeting.boardImageAltAria'));
            altInput.setAttribute('placeholder', translate('meeting.boardImageAltPlaceholder'));
            altInput.addEventListener?.('keydown', (ev) => {
              ev.stopPropagation?.();
              if (ev.key === 'Enter') {
                if (ev.isComposing || ev.keyCode === 229) return;
                ev.preventDefault?.();
                onUpdateBoardImageAlt?.(entry.zoneId, entry.item.id, altInput.value);
                entry.bodyBtn.focus?.();
              } else if (ev.key === 'Escape') {
                ev.preventDefault?.();
                altInput.value = entry.item.alt ?? '';
                entry.bodyBtn.focus?.();
              }
            });
            altInput.addEventListener?.('blur', () => {
              onUpdateBoardImageAlt?.(entry.zoneId, entry.item.id, altInput.value);
            });
            entry.imageAltInputEl = altInput;

            const shrinkBtn = doc.createElement('button');
            shrinkBtn.type = 'button';
            shrinkBtn.className = 'meeting-board-item-action meeting-board-image-resize target-min';
            shrinkBtn.textContent = '−';
            shrinkBtn.setAttribute('aria-label', translate('meeting.boardImageResizeSmallerAria'));
            shrinkBtn.addEventListener?.('pointerdown', (ev) => {
              ev.stopPropagation?.();
              ev.preventDefault?.();
            });
            shrinkBtn.addEventListener?.('click', (ev) => {
              ev.stopPropagation?.();
              resizeBoardImageByStep(entry, ev.shiftKey ? -0.05 : -0.02);
            });
            entry.imageShrinkBtn = shrinkBtn;

            const enlargeBtn = doc.createElement('button');
            enlargeBtn.type = 'button';
            enlargeBtn.className =
              'meeting-board-item-action meeting-board-image-resize target-min';
            enlargeBtn.textContent = '+';
            enlargeBtn.setAttribute('aria-label', translate('meeting.boardImageResizeLargerAria'));
            enlargeBtn.addEventListener?.('pointerdown', (ev) => {
              ev.stopPropagation?.();
              ev.preventDefault?.();
            });
            enlargeBtn.addEventListener?.('click', (ev) => {
              ev.stopPropagation?.();
              resizeBoardImageByStep(entry, ev.shiftKey ? 0.05 : 0.02);
            });
            entry.imageEnlargeBtn = enlargeBtn;

            const delBtn = doc.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'meeting-board-item-action meeting-board-item-delete target-min';
            delBtn.textContent = '×';
            delBtn.setAttribute('aria-label', translate('meeting.boardImageDeleteAria'));
            delBtn.addEventListener?.('pointerdown', (ev) => {
              ev.stopPropagation?.();
              ev.preventDefault?.();
            });
            delBtn.addEventListener?.('click', (ev) => {
              ev.stopPropagation?.();
              onDeleteBoardItem?.(entry.zoneId, entry.item.id);
            });
            entry.imageDelBtn = delBtn;
            entry.imageBarEl = barEl;
          }
          if (doc?.activeElement !== entry.imageAltInputEl) {
            const expectedAlt = item.alt ?? '';
            if (entry.imageAltInputEl.value !== expectedAlt) {
              entry.imageAltInputEl.value = expectedAlt;
            }
          }
          const shrinkAria = translate('meeting.boardImageResizeSmallerAria');
          if (entry.imageShrinkBtn.getAttribute?.('aria-label') !== shrinkAria) {
            entry.imageShrinkBtn.setAttribute('aria-label', shrinkAria);
          }
          const enlargeAria = translate('meeting.boardImageResizeLargerAria');
          if (entry.imageEnlargeBtn.getAttribute?.('aria-label') !== enlargeAria) {
            entry.imageEnlargeBtn.setAttribute('aria-label', enlargeAria);
          }
          const barChildren = [entry.imageAltInputEl, entry.imageShrinkBtn, entry.imageEnlargeBtn];
          if (canDelete) barChildren.push(entry.imageDelBtn);
          reconcileChildren(entry.imageBarEl, barChildren, doc);
          desiredItemChildren.push(entry.imageBarEl);
        }

        entry.hasEditBtn = false;
        entry.hasDeleteBtn = isSelected && canDelete;
        reconcileChildren(el, desiredItemChildren, doc);
        desiredNodes.push(el);
        continue;
      }

      if (isEditing) {
        if (!entry.editorEl) {
          const editor = doc.createElement('textarea');
          editor.className = 'meeting-board-item-editor';
          if (editor.dataset) {
            editor.dataset.itemId = item.id;
          }
          editor.value = item.text ?? '';
          editor.setAttribute('maxlength', String(MEETING_WHITEBOARD_ITEM_TEXT_MAX_LENGTH));
          editor.setAttribute('placeholder', translate('meeting.boardItemEditPlaceholder'));
          editor.setAttribute('aria-label', translate('meeting.boardItemEditPlaceholder'));
          let settled = false;
          const commit = ({ restoreFocus = true } = {}) => {
            if (settled) return;
            settled = true;
            onCommitEditBoardItem?.(entry.zoneId, entry.item.id, editor.value, { restoreFocus });
          };
          const cancel = ({ restoreFocus = true } = {}) => {
            if (settled) return;
            settled = true;
            onCancelEditBoardItem?.({ restoreFocus });
          };
          editor.addEventListener?.('keydown', (ev) => {
            ev.stopPropagation?.();
            if (ev.key === 'Escape') {
              ev.preventDefault?.();
              cancel({ restoreFocus: true });
            } else if (ev.key === 'Enter' && !ev.shiftKey) {
              if (ev.isComposing || ev.keyCode === 229) return;
              ev.preventDefault?.();
              commit({ restoreFocus: true });
            }
          });
          editor.addEventListener?.('pointerdown', (ev) => {
            ev.stopPropagation?.();
          });
          editor.addEventListener?.('blur', () => {
            commit({ restoreFocus: false });
          });
          entry.editorEl = editor;
          editorToFocus = editor;
        }
        desiredItemChildren.push(entry.editorEl);
      } else {
        entry.editorEl = null;
        const hasAuthor = Boolean(item.type === 'sticky' && item.authorName);
        if (el.dataset) {
          el.dataset.hasAuthor = String(hasAuthor);
        }
        if (hasAuthor) {
          if (!entry.authorEl) {
            entry.authorEl = doc.createElement('span');
            entry.authorEl.className = 'meeting-board-item-author';
          }
          entry.authorEl.style.color = item.color || MEETING_WHITEBOARD_DEFAULT_COLOR;
          if (entry.authorEl.textContent !== item.authorName) {
            entry.authorEl.textContent = item.authorName;
          }
          desiredItemChildren.push(entry.authorEl);
        }
        if (!entry.textEl) {
          entry.textEl = doc.createElement('span');
          entry.textEl.className = 'meeting-board-item-text';
        }
        if (item.type === 'text') {
          entry.textEl.style.color = item.color || MEETING_WHITEBOARD_DEFAULT_COLOR;
        }
        const nextText = item.text || (item.type === 'arrow' ? '→' : '');
        if (entry.textEl.textContent !== nextText) {
          entry.textEl.textContent = nextText;
        }
        reconcileChildren(entry.bodyBtn, [entry.textEl], doc);
        desiredItemChildren.push(entry.bodyBtn);
      }

      const showEdit = isSelected && !isLockedByOther && !isEditing;
      const showDelete = isSelected && canDelete;
      entry.hasEditBtn = showEdit;
      entry.hasDeleteBtn = showDelete;
      if (showEdit || showDelete) {
        if (!entry.actionsEl) {
          const actionsEl = doc.createElement('div');
          actionsEl.className = 'meeting-board-item-actions';
          actionsEl.addEventListener?.('pointerdown', (ev) => {
            ev.stopPropagation?.();
          });
          actionsEl.addEventListener?.('dblclick', (ev) => {
            ev.stopPropagation?.();
          });
          entry.actionsEl = actionsEl;
        }
        const desiredActionBtns = [];
        if (showEdit) {
          if (!entry.editBtn) {
            const editBtn = doc.createElement('button');
            editBtn.type = 'button';
            editBtn.className = 'meeting-board-item-action meeting-board-item-edit target-min';
            editBtn.textContent = '✎';
            editBtn.addEventListener?.('pointerdown', (ev) => {
              ev.stopPropagation?.();
            });
            editBtn.addEventListener?.('dblclick', (ev) => {
              ev.stopPropagation?.();
            });
            editBtn.addEventListener?.('click', (ev) => {
              ev.stopPropagation?.();
              if (entry.isLockedByOther) return;
              onStartEditBoardItem?.(entry.item.id);
            });
            entry.editBtn = editBtn;
          }
          const editAria = translate('meeting.boardItemEditAria');
          if (entry.editBtn.getAttribute?.('aria-label') !== editAria) {
            entry.editBtn.setAttribute('aria-label', editAria);
          }
          desiredActionBtns.push(entry.editBtn);
        }
        if (showDelete) {
          if (!entry.delBtn) {
            const delBtn = doc.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'meeting-board-item-action meeting-board-item-delete target-min';
            delBtn.textContent = '×';
            delBtn.addEventListener?.('pointerdown', (ev) => {
              ev.stopPropagation?.();
              ev.preventDefault?.();
            });
            delBtn.addEventListener?.('dblclick', (ev) => {
              ev.stopPropagation?.();
            });
            delBtn.addEventListener?.('click', (ev) => {
              ev.stopPropagation?.();
              onDeleteBoardItem?.(entry.zoneId, entry.item.id);
            });
            entry.delBtn = delBtn;
          }
          const delAria = translate('meeting.boardItemDeleteAria');
          if (entry.delBtn.getAttribute?.('aria-label') !== delAria) {
            entry.delBtn.setAttribute('aria-label', delAria);
          }
          desiredActionBtns.push(entry.delBtn);
        }
        reconcileChildren(entry.actionsEl, desiredActionBtns, doc);
        desiredItemChildren.push(entry.actionsEl);
      }

      reconcileChildren(el, desiredItemChildren, doc);
      desiredNodes.push(el);
    }

    reconcileChildren(boardItemsLayerEl, desiredNodes, doc);
    for (const [id] of boardItemNodeMap) {
      if (!nextVisibleIds.has(id)) boardItemNodeMap.delete(id);
    }

    if (boardImagesLayerEl) {
      const desiredImageNodes = [];
      const activeImageUrls = new Set();
      const nextVisibleImageIds = new Set();
      for (const item of items) {
        if (item.type !== 'image' || !isItemVisible(item)) continue;
        nextVisibleImageIds.add(item.id);
        const assetUrl = typeof item.assetUrl === 'string' ? item.assetUrl : '';
        if (assetUrl) activeImageUrls.add(assetUrl);
        let imgEntry = boardImageNodeMap.get(item.id);
        if (!imgEntry) {
          const wrapEl = doc.createElement('div');
          wrapEl.className = 'meeting-board-image-node';
          if (wrapEl.dataset) wrapEl.dataset.itemId = item.id;
          const imgEl = doc.createElement('img');
          imgEl.className = 'meeting-board-image-img';
          imgEl.setAttribute('draggable', 'false');
          wrapEl.appendChild?.(imgEl);
          imgEntry = { el: wrapEl, imgEl, src: '' };
          boardImageNodeMap.set(item.id, imgEntry);
        }
        const itemEntry = boardItemNodeMap.get(item.id);
        if (!itemEntry?.isDragging) {
          const [leftPct, topPct] = worldToScreen(item.x ?? 0, item.y ?? 0, cam, 100, 100);
          imgEntry.el.style.left = `${leftPct}%`;
          imgEntry.el.style.top = `${topPct}%`;
          imgEntry.el.style.width = `${(item.w ?? 0.42) * cam.zoom * 100}%`;
          imgEntry.el.style.height = `${(item.h ?? 0.32) * cam.zoom * 100}%`;
        }
        const nextAlt = item.alt ?? '';
        if (imgEntry.imgEl.getAttribute?.('alt') !== nextAlt) {
          imgEntry.imgEl.setAttribute('alt', nextAlt);
        }
        if (assetUrl) {
          if (!boardImageLoaderUnsubs.has(assetUrl) && activeSlideImageLoader?.subscribe) {
            const unsub = activeSlideImageLoader.subscribe(assetUrl, (state) => {
              if (state?.status === 'loaded' && state.src) {
                for (const candidate of boardImageNodeMap.values()) {
                  if (candidate.assetUrl === assetUrl && candidate.src !== state.src) {
                    candidate.src = state.src;
                    candidate.imgEl.src = state.src;
                  }
                }
              }
            });
            boardImageLoaderUnsubs.set(assetUrl, unsub);
          }
          imgEntry.assetUrl = assetUrl;
          const imageState = activeSlideImageLoader?.load?.(assetUrl) ?? {
            status: 'loaded',
            src: assetUrl,
          };
          if (imageState.status === 'loaded' && imageState.src && imgEntry.src !== imageState.src) {
            imgEntry.src = imageState.src;
            imgEntry.imgEl.src = imageState.src;
          }
        }
        desiredImageNodes.push(imgEntry.el);
      }
      reconcileChildren(boardImagesLayerEl, desiredImageNodes, doc);
      for (const [id] of boardImageNodeMap) {
        if (!nextVisibleImageIds.has(id)) boardImageNodeMap.delete(id);
      }
      for (const [url, unsub] of boardImageLoaderUnsubs) {
        if (!activeImageUrls.has(url)) {
          unsub?.();
          boardImageLoaderUnsubs.delete(url);
        }
      }
    }

    if (editorToFocus) {
      editorToFocus.focus?.();
    } else if (focusedItemId && !suppressFocusRestore) {
      const focusedEntry = boardItemNodeMap.get(focusedItemId);
      if (focusedEntry) {
        let target = null;
        if (focusedEntry.isEditing) {
          target = focusedEntry.editorEl;
        } else if (focusedControl === 'edit' && focusedEntry.hasEditBtn && focusedEntry.editBtn) {
          target = focusedEntry.editBtn;
        } else if (
          focusedControl === 'delete' &&
          focusedEntry.hasDeleteBtn &&
          focusedEntry.delBtn
        ) {
          target = focusedEntry.delBtn;
        } else if (
          focusedControl === 'imageAlt' &&
          focusedEntry.isSelected &&
          !focusedEntry.isLockedByOther &&
          focusedEntry.imageAltInputEl
        ) {
          target = focusedEntry.imageAltInputEl;
        } else if (
          focusedControl === 'imageShrink' &&
          focusedEntry.isSelected &&
          !focusedEntry.isLockedByOther &&
          focusedEntry.imageShrinkBtn
        ) {
          target = focusedEntry.imageShrinkBtn;
        } else if (
          focusedControl === 'imageEnlarge' &&
          focusedEntry.isSelected &&
          !focusedEntry.isLockedByOther &&
          focusedEntry.imageEnlargeBtn
        ) {
          target = focusedEntry.imageEnlargeBtn;
        } else if (
          focusedControl === 'imageDelete' &&
          focusedEntry.isSelected &&
          !focusedEntry.isLockedByOther &&
          focusedEntry.hasDeleteBtn &&
          focusedEntry.imageDelBtn
        ) {
          target = focusedEntry.imageDelBtn;
        } else {
          target = focusedEntry.bodyBtn;
        }
        if (target && doc.activeElement !== target) {
          target.focus?.({ preventScroll: true });
        }
      } else {
        const adjacentEntry =
          findAdjacentEntry(previousBoardItemIds, focusedItemId, boardItemNodeMap) ??
          boardItemNodeMap.values().next().value ??
          null;
        const fallbackTarget =
          adjacentEntry?.bodyBtn ??
          adjacentEntry?.editorEl ??
          boardCanvasEl ??
          boardAddCenterEl ??
          boardToggleEl;
        if (fallbackTarget && typeof fallbackTarget.focus === 'function') {
          fallbackTarget.focus({ preventScroll: true });
        } else {
          focusWorld?.();
        }
      }
    }
    previousBoardItemIds = nextVisibleOrder;
  }

  function renderBoardPages(
    zone,
    board,
    activePage,
    { isLockedByOther, presenterLock = null, suppressFocusRestore = false } = {},
  ) {
    const pages =
      Array.isArray(board?.pages) && board.pages.length > 0 ? board.pages : [activePage];
    if (boardPagesCountEl) {
      const nextCountText = translate('meeting.boardPageCount', {
        count: pages.length,
        max: MEETING_WHITEBOARD_MAX_PAGES,
      });
      if (boardPagesCountEl.textContent !== nextCountText) {
        boardPagesCountEl.textContent = nextCountText;
      }
    }
    const boardDoc = resolveDoc(
      boardPagesTabsEl,
      boardPageActionsEl,
      boardPageRenameEl,
      boardPageRenameInputEl,
      boardPageDeleteEl,
      boardPageAddEl,
      boardBodyEl,
    );
    if (boardPageAddEl) {
      setElementDisabled(
        boardPageAddEl,
        isLockedByOther || pages.length >= MEETING_WHITEBOARD_MAX_PAGES,
        {
          doc: boardDoc,
          candidates: [boardExportEl, boardToggleEl],
          fallback: focusWorld,
        },
      );
    }

    const prevPageOrder = boardPageTablist.getOrder();
    activeBoardPageContext = {
      zoneId: zone?.id ?? null,
      pageId: activePage?.id ?? null,
      isLockedByOther: Boolean(isLockedByOther),
    };

    const tabItems = pages.map((page, index) => {
      const isActive = page.id === activePage.id;
      const isPresenterPage = Boolean(presenterLock && page.id === board?.activePageId);
      const label = isPresenterPage
        ? `${index + 1} · ${page.title} (${translate('meeting.boardPagePresenterBadge')})`
        : `${index + 1} · ${page.title}`;
      return {
        id: page.id,
        label,
        selected: isActive,
        zoneId: zone.id,
        isLockedByOther: Boolean(isLockedByOther),
      };
    });

    if (boardPagesTabsEl) {
      boardPageTablist.sync(tabItems, {
        doc: boardDoc,
        suppressFocusRestore,
        fallbackTargets: [boardPageAddEl, boardCanvasEl, boardToggleEl],
        onFallback: focusWorld,
      });
    }

    const activeTabBtn =
      (activePage ? boardPageTablist.getButton(activePage.id) : null) ??
      boardPageTablist.getFirstButton();
    const renamingPageId = !isLockedByOther ? (getRenamingBoardPageId?.() ?? null) : null;
    const isRenamingActive = Boolean(activePage && renamingPageId === activePage.id);
    const showRenameBtn = Boolean(activePage && !isLockedByOther && !isRenamingActive);
    const showRenameInput = Boolean(activePage && !isLockedByOther && isRenamingActive);
    const showDeleteBtn = Boolean(
      activePage && pages.length > 1 && !isLockedByOther && !isRenamingActive,
    );
    const showActionsGroup = showRenameBtn || showRenameInput || showDeleteBtn;

    if (boardPageRenameEl && activePage) {
      const renameAria = translate('meeting.boardPageRenameAria', { title: activePage.title });
      if (boardPageRenameEl.getAttribute?.('aria-label') !== renameAria) {
        boardPageRenameEl.setAttribute?.('aria-label', renameAria);
      }
    }
    if (boardPageDeleteEl && activePage) {
      const delAria = translate('meeting.boardPageDeleteAria', { title: activePage.title });
      if (boardPageDeleteEl.getAttribute?.('aria-label') !== delAria) {
        boardPageDeleteEl.setAttribute?.('aria-label', delAria);
      }
    }
    if (boardPageRenameInputEl) {
      const renameInputAria = translate('meeting.boardPageRenameInputAria');
      if (boardPageRenameInputEl.getAttribute?.('aria-label') !== renameInputAria) {
        boardPageRenameInputEl.setAttribute?.('aria-label', renameInputAria);
      }
      const maxLenAttr = String(MEETING_WHITEBOARD_PAGE_TITLE_MAX_LENGTH);
      if (boardPageRenameInputEl.getAttribute?.('maxlength') !== maxLenAttr) {
        boardPageRenameInputEl.setAttribute?.('maxlength', maxLenAttr);
      }
    }

    if (showActionsGroup && boardPageActionsEl?.hidden) {
      boardPageActionsEl.hidden = false;
    }

    if (showRenameInput && boardPageRenameInputEl) {
      const enteringRename = activeRenameInputPageId !== activePage.id;
      if (enteringRename) {
        activeRenameInputPageId = activePage.id;
        renameInputSettled = false;
        boardPageRenameInputEl.value = activePage.title;
      }
      if (boardPageRenameInputEl.hidden) {
        boardPageRenameInputEl.hidden = false;
      }
      if (enteringRename) {
        boardPageRenameInputEl.focus?.({ preventScroll: true });
      }
      if (boardPageRenameEl) {
        setElementHidden(boardPageRenameEl, true, {
          doc: boardDoc,
          candidates: [boardPageRenameInputEl, activeTabBtn, boardPageAddEl, boardToggleEl],
          fallback: focusWorld,
        });
      }
      if (boardPageDeleteEl) {
        setElementHidden(boardPageDeleteEl, true, {
          doc: boardDoc,
          candidates: [boardPageRenameInputEl, activeTabBtn, boardPageAddEl, boardToggleEl],
          fallback: focusWorld,
        });
      }
    } else {
      activeRenameInputPageId = null;
      renameInputSettled = false;
      if (boardPageRenameEl) {
        if (showRenameBtn) {
          if (boardPageRenameEl.hidden) boardPageRenameEl.hidden = false;
        } else {
          setElementHidden(boardPageRenameEl, true, {
            doc: boardDoc,
            candidates: [activeTabBtn, boardPageAddEl, boardExportEl, boardToggleEl],
            fallback: focusWorld,
          });
        }
      }
      if (boardPageDeleteEl) {
        if (showDeleteBtn) {
          if (boardPageDeleteEl.hidden) boardPageDeleteEl.hidden = false;
        } else {
          setElementHidden(boardPageDeleteEl, true, {
            doc: boardDoc,
            candidates: [
              boardPageRenameEl,
              activeTabBtn,
              boardPageAddEl,
              boardExportEl,
              boardToggleEl,
            ],
            fallback: focusWorld,
          });
        }
      }
      if (boardPageRenameInputEl) {
        if (suppressFocusRestore) {
          if (!boardPageRenameInputEl.hidden) boardPageRenameInputEl.hidden = true;
        } else {
          setElementHidden(boardPageRenameInputEl, true, {
            doc: boardDoc,
            candidates: [activeTabBtn, boardPageRenameEl, boardPageAddEl, boardToggleEl],
            fallback: focusWorld,
          });
        }
      }
    }

    if (boardPageActionsEl && !showActionsGroup) {
      setElementHidden(boardPageActionsEl, true, {
        doc: boardDoc,
        candidates: [activeTabBtn, boardPageAddEl, boardExportEl, boardToggleEl],
        fallback: focusWorld,
      });
    }

    syncBoardPageDeleteConfirmVisibility({
      restoreFocus: false,
      zone,
      board,
      isLockedByOther,
      previousPageIds: prevPageOrder,
    });
  }

  function computeBoardCanClear(zone) {
    if (!zone) return false;
    const board = getWhiteboard?.(zone.id) ?? createEmptyMeetingWhiteboard();
    const { isLockedByOther, canHostUnlock } = getPresenterLockState(zone);
    const activePageId = isLockedByOther
      ? board.activePageId
      : (getWhiteboardActivePageId?.(zone.id) ?? board.activePageId);
    const activePage = resolveMeetingWhiteboardPage(board, activePageId);
    const strokes = Array.isArray(activePage.strokes) ? activePage.strokes : [];
    const items = Array.isArray(activePage.items) ? activePage.items : [];
    if (strokes.length + items.length === 0) return false;
    return !isLockedByOther || canHostUnlock;
  }

  function syncBoardClearConfirmVisibility({ restoreFocus = false, canClear } = {}) {
    const activeZone = shell.getActiveZone();
    const allowClear = typeof canClear === 'boolean' ? canClear : computeBoardCanClear(activeZone);
    if (!allowClear || !isBoardExpanded()) {
      boardClearConfirmOpen = false;
    }
    const confirmVisible = allowClear && isBoardExpanded() && boardClearConfirmOpen;
    const boardDoc = resolveDoc(
      boardClearConfirmWrapEl,
      boardClearEl,
      boardExportEl,
      boardToggleEl,
    );
    boardClearEl?.setAttribute?.('aria-expanded', String(confirmVisible));
    if (boardClearConfirmWrapEl) {
      setElementHidden(boardClearConfirmWrapEl, !confirmVisible, {
        doc: boardDoc,
        candidates: restoreFocus
          ? [boardClearEl, boardExportEl, boardToggleEl]
          : [boardExportEl, boardToggleEl],
        fallback: focusWorld,
      });
    }
    return confirmVisible;
  }

  function setBoardClearConfirmOpen(open, { restoreFocus = false } = {}) {
    const next = Boolean(open);
    if (next && boardPageDeleteConfirmPageId) {
      setBoardPageDeleteConfirmPageId(null, { restoreFocus: false });
    }
    if (next === boardClearConfirmOpen && !restoreFocus) {
      return syncBoardClearConfirmVisibility({ restoreFocus: false });
    }
    boardClearConfirmOpen = next;
    const visible = syncBoardClearConfirmVisibility({ restoreFocus });
    if (visible && restoreFocus) {
      boardClearCancelEl?.focus?.();
    }
    return visible;
  }

  function cancelBoardClearConfirm({ restoreFocus = false } = {}) {
    if (!boardClearConfirmOpen) return false;
    setBoardClearConfirmOpen(false, { restoreFocus });
    return true;
  }

  function resolvePendingDeleteBoardPage(zone, boardOverride = null, isLockedByOtherOverride) {
    if (!zone || !isBoardExpanded() || !boardPageDeleteConfirmPageId) {
      return { page: null, canDelete: false };
    }
    const board = boardOverride ?? getWhiteboard?.(zone.id) ?? createEmptyMeetingWhiteboard();
    const locked =
      typeof isLockedByOtherOverride === 'boolean'
        ? isLockedByOtherOverride
        : getPresenterLockState(zone).isLockedByOther;
    if (locked) return { page: null, canDelete: false };
    const pages = Array.isArray(board?.pages) ? board.pages : [];
    if (pages.length <= 1) return { page: null, canDelete: false };
    const page = pages.find((entry) => entry.id === boardPageDeleteConfirmPageId) ?? null;
    return { page, canDelete: Boolean(page) };
  }

  function syncBoardPageDeleteConfirmVisibility({
    restoreFocus = false,
    zone = shell.getActiveZone(),
    board = null,
    isLockedByOther,
    previousPageIds = boardPageTablist.getOrder(),
    previousConfirmPageId = boardPageDeleteConfirmPageId,
  } = {}) {
    const prevPageId = previousConfirmPageId;
    const { page, canDelete } = resolvePendingDeleteBoardPage(zone, board, isLockedByOther);
    if (!canDelete) {
      boardPageDeleteConfirmPageId = null;
    }
    const confirmVisible = Boolean(canDelete && page);
    if (boardPageDeleteEl) {
      const expanded = String(confirmVisible && activeBoardPageContext.pageId === page.id);
      if (boardPageDeleteEl.getAttribute?.('aria-expanded') !== expanded) {
        boardPageDeleteEl.setAttribute?.('aria-expanded', expanded);
      }
    }
    if (confirmVisible && boardPageDeleteConfirmLabelEl) {
      const promptText = translate('meeting.boardPageDeleteConfirmPrompt', { title: page.title });
      if (boardPageDeleteConfirmLabelEl.textContent !== promptText) {
        boardPageDeleteConfirmLabelEl.textContent = promptText;
      }
    }
    const boardDoc = resolveDoc(
      boardPageDeleteConfirmWrapEl,
      boardPagesTabsEl,
      boardPageDeleteEl,
      boardPageAddEl,
      boardExportEl,
      boardToggleEl,
    );
    if (boardPageDeleteConfirmWrapEl) {
      const prevTabBtn = prevPageId ? boardPageTablist.getButton(prevPageId) : null;
      const adjacentTabBtn =
        !prevTabBtn && prevPageId
          ? (boardPageTablist.findAdjacentButton(previousPageIds, prevPageId) ??
            boardPageTablist.getFirstButton())
          : null;
      const candidates = restoreFocus
        ? [
            boardPageDeleteEl,
            prevTabBtn,
            adjacentTabBtn,
            boardPageAddEl,
            boardExportEl,
            boardToggleEl,
          ]
        : [
            adjacentTabBtn,
            prevTabBtn,
            boardPageTablist.getFirstButton(),
            boardPageAddEl,
            boardExportEl,
            boardToggleEl,
          ];
      setElementHidden(boardPageDeleteConfirmWrapEl, !confirmVisible, {
        doc: boardDoc,
        candidates,
        fallback: focusWorld,
      });
    }
    return confirmVisible;
  }

  function setBoardPageDeleteConfirmPageId(pageId, { restoreFocus = false } = {}) {
    const nextId = typeof pageId === 'string' && pageId ? pageId : null;
    if (nextId && boardClearConfirmOpen) {
      setBoardClearConfirmOpen(false, { restoreFocus: false });
    }
    if (nextId === boardPageDeleteConfirmPageId && !restoreFocus) {
      return syncBoardPageDeleteConfirmVisibility({ restoreFocus: false });
    }
    const prevPageId = boardPageDeleteConfirmPageId;
    boardPageDeleteConfirmPageId = nextId;
    const visible = syncBoardPageDeleteConfirmVisibility({
      restoreFocus,
      previousConfirmPageId: prevPageId,
    });
    if (visible && restoreFocus) {
      boardPageDeleteCancelEl?.focus?.();
    }
    return visible;
  }

  function cancelBoardPageDeleteConfirm({ restoreFocus = false } = {}) {
    if (!boardPageDeleteConfirmPageId) return false;
    setBoardPageDeleteConfirmPageId(null, { restoreFocus });
    return true;
  }

  function getBoardPageDeleteConfirmPageId() {
    return boardPageDeleteConfirmPageId;
  }

  function mapBoardRejectedReasonKey(reason) {
    switch (reason) {
      case 'rate_limited':
        return 'meeting.boardStatusRejectedRateLimited';
      case 'locked':
        return 'meeting.boardStatusRejectedLocked';
      case 'out_of_range':
        return 'meeting.boardStatusRejectedOutOfRange';
      default:
        return 'meeting.boardStatusRejectedInvalid';
    }
  }

  function syncBoardStageGrid(camera) {
    if (!boardStageEl?.style) return;
    const gridStep = Math.max(8, Math.min(96, WHITEBOARD_GRID_BASE_STEP * camera.zoom));
    const stageRect = getBoardStageRect();
    const stageW = stageRect && stageRect.width > 0 ? stageRect.width : 480;
    const stageH = stageRect && stageRect.height > 0 ? stageRect.height : 270;
    const offsetX =
      ((((-camera.centerX * camera.zoom + 0.5) * stageW) % gridStep) + gridStep) % gridStep;
    const offsetY =
      ((((-camera.centerY * camera.zoom + 0.5) * stageH) % gridStep) + gridStep) % gridStep;
    const nextBgSize = `${Math.round(gridStep * 10) / 10}px ${Math.round(gridStep * 10) / 10}px`;
    const nextBgPos = `${Math.round(offsetX * 10) / 10}px ${Math.round(offsetY * 10) / 10}px`;
    if (boardStageEl.style.backgroundSize !== nextBgSize) {
      boardStageEl.style.backgroundSize = nextBgSize;
    }
    if (boardStageEl.style.backgroundPosition !== nextBgPos) {
      boardStageEl.style.backgroundPosition = nextBgPos;
    }
  }

  function renderBoardViewport(
    zone,
    board,
    activePage,
    {
      strokes,
      items,
      camera,
      isLockedByOther,
      canHostUnlock,
      selfId,
      activeTool,
      suppressFocusRestore = false,
    },
  ) {
    syncBoardStageGrid(camera);
    if (boardCanvasEl && isBoardExpanded()) {
      const previewStroke = getWhiteboardPreview?.(zone.id) ?? null;
      const keyboardCursor = isLockedByOther
        ? null
        : (getWhiteboardKeyboardCursor?.(zone.id) ?? null);
      renderBoardCanvas(zone.id, board, previewStroke, {
        rect: getBoardCanvasRect(),
        activePage,
        keyboardCursor,
      });
    }
    if (boardItemsLayerEl && isBoardExpanded()) {
      renderBoardItems(zone, activePage, {
        isLockedByOther,
        canHostDelete: canHostUnlock || Boolean(getIsRoomHost?.()),
        selfId,
        activeTool,
        camera,
        suppressFocusRestore,
      });
    }
    if (boardCursorsLayerEl) {
      const stageRect = getBoardStageRect() ?? getBoardCanvasRect();
      const remoteCursors = isBoardExpanded() ? (getWhiteboardRemoteCursors?.(zone.id) ?? []) : [];
      renderWhiteboardCursorsLayer(boardCursorsLayerEl, remoteCursors, {
        camera,
        activePageId: activePage.id,
        width: stageRect?.width ?? 0,
        height: stageRect?.height ?? 0,
        visible: isBoardExpanded() && Boolean(isWhiteboardCursorsVisible?.()),
        nowMs: nowFn(),
        doc: resolveDoc(boardCursorsLayerEl, boardStageEl, boardBodyEl),
      });
    }
    if (boardMinimapCanvasEl && isBoardExpanded()) {
      renderWhiteboardMinimap(boardMinimapCanvasEl, strokes, items, camera, {
        zoneId: zone.id,
        pageId: activePage.id,
        revision: board?.revision ?? null,
        doc: resolveDoc(boardMinimapCanvasEl, boardCanvasEl, boardBodyEl),
      });
    }
  }

  function renderBoardCamera(zone, { suppressFocusRestore = false } = {}) {
    if (!zone) return null;
    const board = getWhiteboard?.(zone.id) ?? createEmptyMeetingWhiteboard();
    const { isLockedByOther, canHostUnlock } = getPresenterLockState(zone);
    const activePageId = getWhiteboardActivePageId?.(zone.id) ?? board.activePageId;
    const activePage = resolveMeetingWhiteboardPage(board, activePageId);
    const strokes = Array.isArray(activePage.strokes) ? activePage.strokes : [];
    const items = Array.isArray(activePage.items) ? activePage.items : [];
    const camera = clampWhiteboardCamera(getWhiteboardCamera?.(zone.id));
    const boardDoc = resolveDoc(boardBodyEl, boardCanvasEl, boardToggleEl, slideReaderEl);

    const zoomLabel = `${Math.round(camera.zoom * 100)}%`;
    if (boardZoomLabelEl && boardZoomLabelEl.textContent !== zoomLabel) {
      boardZoomLabelEl.textContent = zoomLabel;
    }
    const zoomOutDisabled = camera.zoom <= MEETING_WHITEBOARD_MIN_ZOOM + 0.001;
    if (boardZoomOutEl && Boolean(boardZoomOutEl.disabled) !== zoomOutDisabled) {
      setElementDisabled(boardZoomOutEl, zoomOutDisabled, {
        doc: boardDoc,
        candidates: [boardZoomInEl, boardFitEl, boardToggleEl],
        fallback: focusWorld,
      });
    }
    const zoomInDisabled = camera.zoom >= MEETING_WHITEBOARD_MAX_ZOOM - 0.001;
    if (boardZoomInEl && Boolean(boardZoomInEl.disabled) !== zoomInDisabled) {
      setElementDisabled(boardZoomInEl, zoomInDisabled, {
        doc: boardDoc,
        candidates: [boardZoomOutEl, boardFitEl, boardToggleEl],
        fallback: focusWorld,
      });
    }

    renderBoardViewport(zone, board, activePage, {
      strokes,
      items,
      camera,
      isLockedByOther,
      canHostUnlock,
      selfId: getSelfId?.() ?? null,
      activeTool: getWhiteboardTool?.() ?? 'pen',
      suppressFocusRestore,
    });
    return board;
  }

  function renderBoard(zone, { suppressFocusRestore = false } = {}) {
    onBoardFullSync?.();
    const boardDoc = resolveDoc(
      boardBodyEl,
      boardCanvasEl,
      boardUndoEl,
      boardRedoEl,
      boardClearEl,
      boardClearConfirmWrapEl,
      boardExportEl,
      boardToggleEl,
    );
    const toolEntries = getBoardToolEntries();
    if (!zone) {
      boardClearConfirmOpen = false;
      syncBoardClearConfirmVisibility({ restoreFocus: false, canClear: false });
      boardPageDeleteConfirmPageId = null;
      syncBoardPageDeleteConfirmVisibility({ restoreFocus: false, zone: null });
      if (boardSummaryEl) {
        boardSummaryEl.textContent = translate('meeting.boardSummaryEmpty');
        if (boardSummaryEl.dataset) boardSummaryEl.dataset.state = 'empty';
      }
      if (boardToggleEl?.dataset) {
        boardToggleEl.dataset.boardState = 'empty';
      }
      if (boardStatusEl) {
        boardStatusEl.textContent = translate('meeting.boardStatusEmpty');
        if (boardStatusEl.dataset) boardStatusEl.dataset.state = 'synced';
      }
      if (boardCanvasEl?.dataset) {
        boardCanvasEl.dataset.locked = 'true';
      }
      for (const { el } of toolEntries) {
        setElementDisabled(el, true, {
          doc: boardDoc,
          candidates: [boardToggleEl],
          fallback: focusWorld,
        });
      }
      setElementDisabled(boardToolImageEl, true, {
        doc: boardDoc,
        candidates: [boardToggleEl],
        fallback: focusWorld,
      });
      if (boardColorSwatchEls) {
        for (const swatch of boardColorSwatchEls) {
          setElementDisabled(swatch, true, {
            doc: boardDoc,
            candidates: [boardToggleEl],
            fallback: focusWorld,
          });
        }
      }
      setElementDisabled(boardAddCenterEl, true, {
        doc: boardDoc,
        candidates: [boardToggleEl],
        fallback: focusWorld,
      });
      setElementDisabled(boardTemplatesEl, true, {
        doc: boardDoc,
        candidates: [boardToggleEl],
        fallback: focusWorld,
      });
      setElementDisabled(boardUndoEl, true, {
        doc: boardDoc,
        candidates: [boardToggleEl],
        fallback: focusWorld,
      });
      setElementDisabled(boardRedoEl, true, {
        doc: boardDoc,
        candidates: [boardToggleEl],
        fallback: focusWorld,
      });
      setElementDisabled(boardClearEl, true, {
        doc: boardDoc,
        candidates: [boardToggleEl],
        fallback: focusWorld,
      });
      setElementDisabled(boardExportEl, true, {
        doc: boardDoc,
        candidates: [boardToggleEl],
        fallback: focusWorld,
      });
      setElementDisabled(boardPageAddEl, true, {
        doc: boardDoc,
        candidates: [boardToggleEl],
        fallback: focusWorld,
      });
      setElementDisabled(boardZoomOutEl, true, {
        doc: boardDoc,
        candidates: [boardToggleEl],
        fallback: focusWorld,
      });
      setElementDisabled(boardZoomInEl, true, {
        doc: boardDoc,
        candidates: [boardToggleEl],
        fallback: focusWorld,
      });
      setElementDisabled(boardFitEl, true, {
        doc: boardDoc,
        candidates: [boardToggleEl],
        fallback: focusWorld,
      });
      setElementDisabled(boardFollowEl, true, {
        doc: boardDoc,
        candidates: [boardToggleEl],
        fallback: focusWorld,
      });
      if (boardCursorsToggleEl) {
        boardCursorsToggleEl.setAttribute(
          'aria-pressed',
          String(Boolean(isWhiteboardCursorsVisible?.())),
        );
        setElementDisabled(boardCursorsToggleEl, true, {
          doc: boardDoc,
          candidates: [boardToggleEl],
          fallback: focusWorld,
        });
      }
      if (boardCursorsLayerEl) {
        renderWhiteboardCursorsLayer(boardCursorsLayerEl, [], {
          visible: false,
          doc: boardDoc,
        });
      }
      if (boardPageActionsEl) {
        setElementHidden(boardPageActionsEl, true, {
          doc: boardDoc,
          candidates: [boardToggleEl],
          fallback: focusWorld,
        });
      }
      if (boardPageRenameInputEl) {
        setElementHidden(boardPageRenameInputEl, true, {
          doc: boardDoc,
          candidates: [boardToggleEl],
          fallback: focusWorld,
        });
      }
      if (boardPageDeleteEl) {
        setElementHidden(boardPageDeleteEl, true, {
          doc: boardDoc,
          candidates: [boardToggleEl],
          fallback: focusWorld,
        });
      }
      if (boardPagesTabsEl) {
        clearBoardPageNodes({ doc: boardDoc, restoreFocus: true });
      }
      if (boardItemsLayerEl) {
        const activeBoardEl = boardDoc?.activeElement ?? null;
        const activeInItems = Boolean(
          activeBoardEl &&
            (boardItemsLayerEl === activeBoardEl ||
              (typeof boardItemsLayerEl.contains === 'function' &&
                boardItemsLayerEl.contains(activeBoardEl)) ||
              Array.from(boardItemNodeMap.values()).some(
                (entry) =>
                  entry.el === activeBoardEl ||
                  entry.bodyBtn === activeBoardEl ||
                  entry.editorEl === activeBoardEl ||
                  entry.editBtn === activeBoardEl ||
                  entry.delBtn === activeBoardEl,
              )),
        );
        clearBoardItemNodes();
        if (typeof boardItemsLayerEl.replaceChildren === 'function') {
          boardItemsLayerEl.replaceChildren();
        }
        if (typeof boardImagesLayerEl?.replaceChildren === 'function') {
          boardImagesLayerEl.replaceChildren();
        }
        if (activeInItems) {
          if (
            boardToggleEl &&
            typeof boardToggleEl.focus === 'function' &&
            !boardToggleEl.disabled &&
            !boardToggleEl.hidden
          ) {
            boardToggleEl.focus({ preventScroll: true });
          } else {
            focusWorld?.();
          }
        }
      }
      if (boardCanvasEl) {
        resetBoardRenderCache();
        renderWhiteboardCanvas(boardCanvasEl, []);
      }
      return null;
    }

    const board = getWhiteboard?.(zone.id) ?? createEmptyMeetingWhiteboard();
    const pages =
      Array.isArray(board.pages) && board.pages.length > 0
        ? board.pages
        : [resolveMeetingWhiteboardPage(board)];
    const { lock, isLockedByOther, canHostUnlock } = getPresenterLockState(zone);
    const activePageId = getWhiteboardActivePageId?.(zone.id) ?? board.activePageId;
    const activePage = resolveMeetingWhiteboardPage(board, activePageId);
    const strokes = Array.isArray(activePage.strokes) ? activePage.strokes : [];
    const items = Array.isArray(activePage.items) ? activePage.items : [];
    const selfId = getSelfId?.() ?? null;
    const totalCount = strokes.length + items.length;
    const anyPageHasContent = pages.some(
      (page) =>
        (Array.isArray(page.strokes) && page.strokes.length > 0) ||
        (Array.isArray(page.items) && page.items.length > 0),
    );
    const hasContent = totalCount > 0;
    const hasOwnContent = Boolean(
      selfId &&
        (strokes.some((stroke) => stroke.authorId === selfId) ||
          items.some((item) => item.authorId === selfId)),
    );
    const historyState = getWhiteboardHistoryState?.(zone.id, activePage.id) ?? null;
    const canUndo =
      typeof historyState?.canUndo === 'boolean' ? historyState.canUndo : hasOwnContent;
    const canRedo = Boolean(historyState?.canRedo);
    const canClear = hasContent && (!isLockedByOther || canHostUnlock);
    const activeTool = getWhiteboardTool?.() ?? 'pen';
    const activeColor = getWhiteboardColor?.() ?? MEETING_WHITEBOARD_DEFAULT_COLOR;

    if (boardSummaryEl) {
      boardSummaryEl.textContent = anyPageHasContent
        ? translate('meeting.boardSummaryPresent')
        : translate('meeting.boardSummaryEmpty');
      if (boardSummaryEl.dataset) {
        boardSummaryEl.dataset.state = anyPageHasContent ? 'present' : 'empty';
      }
    }
    if (boardToggleEl?.dataset) {
      boardToggleEl.dataset.boardState = anyPageHasContent ? 'present' : 'empty';
    }

    if (boardCanvasEl?.dataset) {
      boardCanvasEl.dataset.locked = String(isLockedByOther);
      boardCanvasEl.dataset.tool = activeTool;
      boardCanvasEl.dataset.panning = getWhiteboardPanState?.() ?? 'none';
    }

    for (const { id, el } of toolEntries) {
      if (!el) continue;
      el.setAttribute('aria-pressed', String(activeTool === id));
      const toolDisabled = id === 'hand' ? false : isLockedByOther;
      setElementDisabled(el, toolDisabled, {
        doc: boardDoc,
        candidates: [boardToolHandEl, boardExportEl, boardToggleEl],
        fallback: focusWorld,
      });
    }
    if (boardToolImageEl) {
      setElementDisabled(boardToolImageEl, isLockedByOther, {
        doc: boardDoc,
        candidates: [boardToolHandEl, boardExportEl, boardToggleEl],
        fallback: focusWorld,
      });
    }
    if (boardColorSwatchEls) {
      for (const swatch of boardColorSwatchEls) {
        const swatchColor = swatch?.dataset?.boardColor?.toLowerCase?.() ?? '';
        swatch.setAttribute('aria-pressed', String(swatchColor === activeColor.toLowerCase()));
        setElementDisabled(swatch, isLockedByOther, {
          doc: boardDoc,
          candidates: [boardExportEl, boardToggleEl],
          fallback: focusWorld,
        });
      }
    }
    setElementDisabled(boardAddCenterEl, isLockedByOther, {
      doc: boardDoc,
      candidates: [boardExportEl, boardToggleEl],
      fallback: focusWorld,
    });
    setElementDisabled(boardTemplatesEl, isLockedByOther, {
      doc: boardDoc,
      candidates: [boardExportEl, boardToggleEl],
      fallback: focusWorld,
    });
    setElementDisabled(boardUndoEl, isLockedByOther || !canUndo, {
      doc: boardDoc,
      candidates: [boardRedoEl, boardClearEl, boardExportEl, boardToggleEl],
      fallback: focusWorld,
    });
    setElementDisabled(boardRedoEl, isLockedByOther || !canRedo, {
      doc: boardDoc,
      candidates: [boardUndoEl, boardClearEl, boardExportEl, boardToggleEl],
      fallback: focusWorld,
    });
    setElementDisabled(boardClearEl, !canClear, {
      doc: boardDoc,
      candidates: [boardExportEl, boardToggleEl],
      fallback: focusWorld,
    });
    syncBoardClearConfirmVisibility({ restoreFocus: false, canClear });
    setElementDisabled(boardExportEl, false, {
      doc: boardDoc,
      candidates: [boardToggleEl],
      fallback: focusWorld,
    });

    renderBoardPages(zone, board, activePage, {
      isLockedByOther,
      presenterLock: lock,
      suppressFocusRestore,
    });

    const followState = getWhiteboardFollowState?.(zone.id) ?? {
      following: false,
      presenterName: '',
      hasPresenter: false,
      isSelfPresenter: false,
    };
    const canFollow = Boolean(followState.hasPresenter && !followState.isSelfPresenter);
    const isFollowing = Boolean(canFollow && followState.following);

    if (boardStatusEl) {
      const pendingStrokes = getWhiteboardPendingStrokes?.(zone.id) ?? [];
      const syncStatus = getWhiteboardSyncStatus?.(zone.id) ?? null;
      if (pendingStrokes.length > 0) {
        boardStatusEl.textContent =
          pendingStrokes.length === 1
            ? translate('meeting.boardStatusPendingSingle')
            : translate('meeting.boardStatusPendingCount', { count: pendingStrokes.length });
        if (boardStatusEl.dataset) boardStatusEl.dataset.state = 'pending';
      } else if (syncStatus?.state === 'offline') {
        boardStatusEl.textContent = translate('meeting.boardStatusOffline');
        if (boardStatusEl.dataset) boardStatusEl.dataset.state = 'offline';
      } else if (syncStatus?.state === 'rejected') {
        boardStatusEl.textContent = translate(mapBoardRejectedReasonKey(syncStatus.reason));
        if (boardStatusEl.dataset) boardStatusEl.dataset.state = 'rejected';
      } else {
        let baseStatus;
        if (totalCount === 0) {
          baseStatus = translate('meeting.boardStatusEmpty');
        } else if (items.length === 0) {
          baseStatus =
            strokes.length === 1
              ? translate('meeting.boardStatusSingle')
              : translate('meeting.boardStatusCount', { count: strokes.length });
        } else {
          baseStatus =
            totalCount === 1
              ? translate('meeting.boardStatusItemsSingle')
              : translate('meeting.boardStatusItemsCount', { count: totalCount });
        }
        boardStatusEl.textContent =
          isFollowing && followState.presenterName
            ? `${baseStatus} · ${translate('meeting.boardStatusFollowing', {
                name: followState.presenterName,
                page: activePage.title,
              })}`
            : baseStatus;
        if (boardStatusEl.dataset) boardStatusEl.dataset.state = 'synced';
      }
    }

    const camera = clampWhiteboardCamera(getWhiteboardCamera?.(zone.id));
    if (boardZoomLabelEl) {
      boardZoomLabelEl.textContent = `${Math.round(camera.zoom * 100)}%`;
    }
    setElementDisabled(boardZoomOutEl, camera.zoom <= MEETING_WHITEBOARD_MIN_ZOOM + 0.001, {
      doc: boardDoc,
      candidates: [boardZoomInEl, boardFitEl, boardToggleEl],
      fallback: focusWorld,
    });
    setElementDisabled(boardZoomInEl, camera.zoom >= MEETING_WHITEBOARD_MAX_ZOOM - 0.001, {
      doc: boardDoc,
      candidates: [boardZoomOutEl, boardFitEl, boardToggleEl],
      fallback: focusWorld,
    });
    setElementDisabled(boardFitEl, false, {
      doc: boardDoc,
      candidates: [boardToggleEl],
      fallback: focusWorld,
    });
    if (boardFollowEl) {
      boardFollowEl.setAttribute('aria-pressed', String(isFollowing));
      if (!followState.hasPresenter) {
        boardFollowEl.textContent = translate('meeting.boardFollowNoPresenter');
      } else if (followState.isSelfPresenter) {
        boardFollowEl.textContent = translate('meeting.boardFollowPresenting');
      } else if (isFollowing) {
        boardFollowEl.textContent = followState.presenterName
          ? translate('meeting.boardFollowing', { name: followState.presenterName })
          : translate('meeting.boardFollowingGeneric');
      } else {
        boardFollowEl.textContent = followState.presenterName
          ? translate('meeting.boardFollowPresenter', { name: followState.presenterName })
          : translate('meeting.boardFollow');
      }
      setElementDisabled(boardFollowEl, !canFollow, {
        doc: boardDoc,
        candidates: [boardFitEl, boardToggleEl],
        fallback: focusWorld,
      });
    }
    if (boardCursorsToggleEl) {
      boardCursorsToggleEl.setAttribute(
        'aria-pressed',
        String(Boolean(isWhiteboardCursorsVisible?.())),
      );
      setElementDisabled(boardCursorsToggleEl, false, {
        doc: boardDoc,
        candidates: [boardFitEl, boardToggleEl],
        fallback: focusWorld,
      });
    }
    renderBoardViewport(zone, board, activePage, {
      strokes,
      items,
      camera,
      isLockedByOther,
      canHostUnlock,
      selfId,
      activeTool,
      suppressFocusRestore,
    });
    return board;
  }

  function syncBoardCursors(spotId = shell.getActiveZone()?.id) {
    const activeZone = shell.getActiveZone();
    if (!boardCursorsLayerEl) return 0;
    if (!activeZone || (spotId && spotId !== activeZone.id)) {
      if (!activeZone) {
        renderWhiteboardCursorsLayer(boardCursorsLayerEl, [], {
          visible: false,
          doc: resolveDoc(boardCursorsLayerEl, boardStageEl, boardBodyEl),
        });
      }
      return 0;
    }
    const board = getWhiteboard?.(activeZone.id) ?? createEmptyMeetingWhiteboard();
    const activePageId = getWhiteboardActivePageId?.(activeZone.id) ?? board.activePageId;
    const activePage = resolveMeetingWhiteboardPage(board, activePageId);
    const camera = clampWhiteboardCamera(getWhiteboardCamera?.(activeZone.id));
    const stageRect = getBoardStageRect() ?? getBoardCanvasRect();
    const remoteCursors = isBoardExpanded()
      ? (getWhiteboardRemoteCursors?.(activeZone.id) ?? [])
      : [];
    const visible = isBoardExpanded() && Boolean(isWhiteboardCursorsVisible?.());
    if (boardCursorsToggleEl) {
      boardCursorsToggleEl.setAttribute(
        'aria-pressed',
        String(Boolean(isWhiteboardCursorsVisible?.())),
      );
    }
    return renderWhiteboardCursorsLayer(boardCursorsLayerEl, remoteCursors, {
      camera,
      activePageId: activePage.id,
      width: stageRect?.width ?? 0,
      height: stageRect?.height ?? 0,
      visible,
      nowMs: nowFn(),
      doc: resolveDoc(boardCursorsLayerEl, boardStageEl, boardBodyEl),
    });
  }

  function syncBoardPreview(spotId = shell.getActiveZone()?.id, { rect = null } = {}) {
    const activeZone = shell.getActiveZone();
    if (!activeZone) return false;
    if (spotId && spotId !== activeZone.id) return false;
    if (!boardCanvasEl || !isBoardExpanded()) return false;
    const board = getWhiteboard?.(activeZone.id) ?? createEmptyMeetingWhiteboard();
    const previewStroke = getWhiteboardPreview?.(activeZone.id) ?? null;
    const { isLockedByOther } = getPresenterLockState(activeZone);
    const keyboardCursor = isLockedByOther
      ? null
      : (getWhiteboardKeyboardCursor?.(activeZone.id) ?? null);
    return renderBoardCanvas(activeZone.id, board, previewStroke, { rect, keyboardCursor });
  }

  function handleEscape() {
    if (boardPageDeleteConfirmPageId) {
      setBoardPageDeleteConfirmPageId(null, { restoreFocus: true });
      return true;
    }
    if (boardClearConfirmOpen) {
      setBoardClearConfirmOpen(false, { restoreFocus: true });
      return true;
    }
    return false;
  }

  function onCollapsePanels() {
    if (boardClearConfirmOpen) {
      boardClearConfirmOpen = false;
      syncBoardClearConfirmVisibility({ restoreFocus: false, canClear: false });
    }
    if (boardPageDeleteConfirmPageId) {
      boardPageDeleteConfirmPageId = null;
      syncBoardPageDeleteConfirmVisibility({ restoreFocus: false, zone: null });
    }
  }

  function resetCache() {
    resetBoardRenderCache();
    boardClearConfirmOpen = false;
    boardPageDeleteConfirmPageId = null;
  }

  function bindElements(elements = {}) {
    if (elements.boardToggleEl !== undefined) boardToggleEl = elements.boardToggleEl;
    if (elements.boardBodyEl !== undefined) boardBodyEl = elements.boardBodyEl;
    if (elements.boardSummaryEl !== undefined) boardSummaryEl = elements.boardSummaryEl;
    if (elements.boardToolSelectEl !== undefined) boardToolSelectEl = elements.boardToolSelectEl;
    if (elements.boardToolHandEl !== undefined) boardToolHandEl = elements.boardToolHandEl;
    if (elements.boardToolPenEl !== undefined) boardToolPenEl = elements.boardToolPenEl;
    if (elements.boardToolEraserEl !== undefined) boardToolEraserEl = elements.boardToolEraserEl;
    if (elements.boardToolStickyEl !== undefined) boardToolStickyEl = elements.boardToolStickyEl;
    if (elements.boardToolTextEl !== undefined) boardToolTextEl = elements.boardToolTextEl;
    if (elements.boardToolRectEl !== undefined) boardToolRectEl = elements.boardToolRectEl;
    if (elements.boardToolCircleEl !== undefined) boardToolCircleEl = elements.boardToolCircleEl;
    if (elements.boardToolArrowEl !== undefined) boardToolArrowEl = elements.boardToolArrowEl;
    if (elements.boardToolImageEl !== undefined) boardToolImageEl = elements.boardToolImageEl;
    if (elements.boardColorSwatchEls !== undefined) {
      boardColorSwatchEls = elements.boardColorSwatchEls;
    }
    if (elements.boardAddCenterEl !== undefined) boardAddCenterEl = elements.boardAddCenterEl;
    if (elements.boardTemplatesEl !== undefined) boardTemplatesEl = elements.boardTemplatesEl;
    if (elements.boardUndoEl !== undefined) boardUndoEl = elements.boardUndoEl;
    if (elements.boardRedoEl !== undefined) boardRedoEl = elements.boardRedoEl;
    if (elements.boardClearEl !== undefined) boardClearEl = elements.boardClearEl;
    if (elements.boardClearConfirmWrapEl !== undefined) {
      boardClearConfirmWrapEl = elements.boardClearConfirmWrapEl;
    }
    if (elements.boardClearConfirmEl !== undefined) {
      boardClearConfirmEl = elements.boardClearConfirmEl;
    }
    if (elements.boardClearCancelEl !== undefined) {
      boardClearCancelEl = elements.boardClearCancelEl;
    }
    if (elements.boardPageDeleteConfirmWrapEl !== undefined) {
      boardPageDeleteConfirmWrapEl = elements.boardPageDeleteConfirmWrapEl;
    }
    if (elements.boardPageDeleteConfirmLabelEl !== undefined) {
      boardPageDeleteConfirmLabelEl = elements.boardPageDeleteConfirmLabelEl;
    }
    if (elements.boardPageDeleteConfirmEl !== undefined) {
      boardPageDeleteConfirmEl = elements.boardPageDeleteConfirmEl;
    }
    if (elements.boardPageDeleteCancelEl !== undefined) {
      boardPageDeleteCancelEl = elements.boardPageDeleteCancelEl;
    }
    if (elements.boardExportEl !== undefined) boardExportEl = elements.boardExportEl;
    if (elements.boardPagesTabsEl !== undefined) {
      boardPagesTabsEl = elements.boardPagesTabsEl;
      boardPageTablist.setTablist(boardPagesTabsEl);
    }
    if (elements.boardPageActionsEl !== undefined) boardPageActionsEl = elements.boardPageActionsEl;
    if (elements.boardPageRenameEl !== undefined) boardPageRenameEl = elements.boardPageRenameEl;
    if (elements.boardPageRenameInputEl !== undefined) {
      boardPageRenameInputEl = elements.boardPageRenameInputEl;
    }
    if (elements.boardPageDeleteEl !== undefined) boardPageDeleteEl = elements.boardPageDeleteEl;
    if (
      elements.boardPageRenameEl !== undefined ||
      elements.boardPageRenameInputEl !== undefined ||
      elements.boardPageDeleteEl !== undefined
    ) {
      bindBoardPageActionListeners();
    }
    if (elements.boardPagesCountEl !== undefined) boardPagesCountEl = elements.boardPagesCountEl;
    if (elements.boardPageAddEl !== undefined) boardPageAddEl = elements.boardPageAddEl;
    if (elements.boardStageEl !== undefined) {
      boardStageEl = elements.boardStageEl;
      invalidateBoardRects();
    }
    if (elements.boardImagesLayerEl !== undefined) {
      boardImagesLayerEl = elements.boardImagesLayerEl;
    }
    if (elements.boardCanvasEl !== undefined) {
      boardCanvasEl = elements.boardCanvasEl;
      invalidateBoardRects();
    }
    if (elements.boardItemsLayerEl !== undefined) {
      boardItemsLayerEl = elements.boardItemsLayerEl;
      clearBoardItemNodes();
    }
    if (elements.boardCursorsLayerEl !== undefined) {
      boardCursorsLayerEl = elements.boardCursorsLayerEl;
    }
    if (elements.boardZoomOutEl !== undefined) boardZoomOutEl = elements.boardZoomOutEl;
    if (elements.boardZoomLabelEl !== undefined) boardZoomLabelEl = elements.boardZoomLabelEl;
    if (elements.boardZoomInEl !== undefined) boardZoomInEl = elements.boardZoomInEl;
    if (elements.boardFitEl !== undefined) boardFitEl = elements.boardFitEl;
    if (elements.boardFollowEl !== undefined) boardFollowEl = elements.boardFollowEl;
    if (elements.boardCursorsToggleEl !== undefined) {
      boardCursorsToggleEl = elements.boardCursorsToggleEl;
    }
    if (elements.boardMinimapCanvasEl !== undefined) {
      boardMinimapCanvasEl = elements.boardMinimapCanvasEl;
    }
    if (elements.boardStatusEl !== undefined) boardStatusEl = elements.boardStatusEl;
  }

  return {
    renderBoard,
    renderBoardCamera,
    syncBoardCursors,
    syncBoardPreview,
    setBoardClearConfirmOpen,
    cancelBoardClearConfirm,
    setBoardPageDeleteConfirmPageId,
    cancelBoardPageDeleteConfirm,
    getBoardPageDeleteConfirmPageId,
    getBoardStageRect,
    getBoardCanvasRect,
    invalidateBoardRects,
    resetCache,
    onCollapsePanels,
    handleEscape,
    bindElements,
  };
}

export function createMeetingWhiteboardRuntimeTool({
  controller,
  meetingSpots = [],
  getElementById = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null),
  applyStaticLocale = null,
  getActiveZone = () => null,
  getSelf = () => null,
  getOthers = () => null,
  getBlockedPeers = () => null,
  getQuietMode = () => false,
  getIsRoomHost = () => false,
  getRoomId = () => null,
  getSessionToken = () => null,
  getSocket = () => null,
  openSocketReadyState = typeof WebSocket !== 'undefined' ? WebSocket.OPEN : 1,
  getMeetingPresenter = () => null,
  isSlideLockedByOther = () => false,
  isSelfMeetingPresenter = () => false,
  triggerMeetingWhiteboardAction = null,
  showToast = null,
  announcer = null,
  focusWorld = null,
  slideReaderEl = null,
  slideImageLoader = undefined,
  createObjectURL = null,
  revokeObjectURL = null,
  fetchFn = typeof fetch === 'function' ? (...args) => fetch(...args) : null,
  t: translate = t,
  nowFn = () => Date.now(),
  setTimeoutFn = (fn, ms) => setTimeout(fn, ms),
  clearTimeoutFn = (id) => clearTimeout(id),
  setIntervalFn = (fn, ms) => setInterval(fn, ms),
  clearIntervalFn = (id) => clearInterval(id),
  requestAnimationFrameFn = typeof requestAnimationFrame === 'function'
    ? (fn) => requestAnimationFrame(fn)
    : null,
  cancelAnimationFrameFn = typeof cancelAnimationFrame === 'function'
    ? (id) => cancelAnimationFrame(id)
    : null,
} = {}) {
  const runtimeSlideImageLoader = slideImageLoader ?? sharedSlideImageLoader;
  const meetingWhiteboards = new Map();
  const pendingWhiteboardSyncs = new Map();
  const boardHistoryState = new Map();
  const localBoardPageIds = new Map();

  const boardToggleEl = getElementById('meeting-board-toggle');
  const boardBodyEl = getElementById('meeting-board-body');
  const boardSummaryEl = getElementById('meeting-board-summary');

  mountMeetingBoardBody(boardBodyEl, { getElementById, applyStaticLocale });

  const boardToolSelectEl = getElementById('meeting-board-tool-select');
  const boardToolHandEl = getElementById('meeting-board-tool-hand');
  const boardToolPenEl = getElementById('meeting-board-tool-pen');
  const boardToolEraserEl = getElementById('meeting-board-tool-eraser');
  const boardToolStickyEl = getElementById('meeting-board-tool-sticky');
  const boardToolTextEl = getElementById('meeting-board-tool-text');
  const boardToolRectEl = getElementById('meeting-board-tool-rect');
  const boardToolCircleEl = getElementById('meeting-board-tool-circle');
  const boardToolArrowEl = getElementById('meeting-board-tool-arrow');
  const boardToolImageEl = getElementById('meeting-board-tool-image');
  const boardImageInputEl = getElementById('meeting-board-image-input');
  const boardColorSwatchEls = Array.from(
    boardBodyEl?.querySelectorAll?.('[data-board-color]') ?? [],
  );
  const boardAddCenterEl = getElementById('meeting-board-add-center');
  const boardTemplatesEl = getElementById('meeting-board-templates');
  const boardTemplatesPopoverEl = getElementById('meeting-board-templates-popover');
  const boardTemplateModeNewEl = getElementById('meeting-board-template-mode-new');
  const boardTemplateModeCurrentEl = getElementById('meeting-board-template-mode-current');
  const boardTemplateExistingPromptEl = getElementById('meeting-board-template-existing-prompt');
  const boardTemplateExistingNewEl = getElementById('meeting-board-template-existing-new');
  const boardTemplateExistingAppendEl = getElementById('meeting-board-template-existing-append');
  const boardTemplateExistingCancelEl = getElementById('meeting-board-template-existing-cancel');
  const boardTemplateCardEls = Array.from(
    boardTemplatesPopoverEl?.querySelectorAll?.('[data-board-template]') ?? [],
  );
  const boardUndoEl = getElementById('meeting-board-undo');
  const boardRedoEl = getElementById('meeting-board-redo');
  const boardClearEl = getElementById('meeting-board-clear');
  const boardClearConfirmWrapEl = getElementById('meeting-board-clear-confirm');
  const boardClearConfirmEl = getElementById('meeting-board-clear-confirm-btn');
  const boardClearCancelEl = getElementById('meeting-board-clear-cancel');
  const boardPageDeleteConfirmWrapEl = getElementById('meeting-board-page-delete-confirm');
  const boardPageDeleteConfirmLabelEl = getElementById('meeting-board-page-delete-confirm-label');
  const boardPageDeleteConfirmEl = getElementById('meeting-board-page-delete-confirm-btn');
  const boardPageDeleteCancelEl = getElementById('meeting-board-page-delete-cancel');
  const boardExportEl = getElementById('meeting-board-export');
  const boardExportMenuEl = getElementById('meeting-board-export-menu');
  const boardExportCurrentPngEl = getElementById('meeting-board-export-current-png');
  const boardExportAllPngEl = getElementById('meeting-board-export-all-png');
  const boardExportAllPdfEl = getElementById('meeting-board-export-all-pdf');
  const boardPagesTabsEl = getElementById('meeting-board-pages-tabs');
  const boardPageActionsEl = getElementById('meeting-board-page-actions');
  const boardPageRenameEl = getElementById('meeting-board-page-rename');
  const boardPageRenameInputEl = getElementById('meeting-board-page-rename-input');
  const boardPageDeleteEl = getElementById('meeting-board-page-delete');
  const boardPagesCountEl = getElementById('meeting-board-pages-count');
  const boardPageAddEl = getElementById('meeting-board-page-add');
  const boardStageEl = getElementById('meeting-board-stage');
  const boardImagesLayerEl = getElementById('meeting-board-images-layer');
  const boardCanvasEl = getElementById('meeting-board-canvas');
  const boardItemsLayerEl = getElementById('meeting-board-items-layer');
  const boardCursorsLayerEl = getElementById('meeting-board-cursors-layer');
  const boardZoomOutEl = getElementById('meeting-board-zoom-out');
  const boardZoomLabelEl = getElementById('meeting-board-zoom-label');
  const boardZoomInEl = getElementById('meeting-board-zoom-in');
  const boardFitEl = getElementById('meeting-board-fit');
  const boardFollowEl = getElementById('meeting-board-follow');
  const boardCursorsToggleEl = getElementById('meeting-board-cursors-toggle');
  const boardMinimapCanvasEl = getElementById('meeting-board-minimap-canvas');
  const boardStatusEl = getElementById('meeting-board-status');

  function getMeetingWhiteboard(spotId) {
    return spotId
      ? (meetingWhiteboards.get(spotId) ?? createEmptyMeetingWhiteboard())
      : createEmptyMeetingWhiteboard();
  }

  function getActiveBoardPageId(spotId) {
    const board = getMeetingWhiteboard(spotId);
    const localId = spotId ? localBoardPageIds.get(spotId) : null;
    if (localId && board.pages?.some((page) => page.id === localId)) return localId;
    return board.activePageId;
  }

  function getActiveBoardPage(spotId) {
    const board = getMeetingWhiteboard(spotId);
    return resolveMeetingWhiteboardPage(board, getActiveBoardPageId(spotId));
  }

  function getBoardHistoryKey(spotId, pageId) {
    return `${spotId}:${pageId || MEETING_WHITEBOARD_DEFAULT_PAGE_ID}`;
  }

  let boardTool = 'pen';
  let boardColor = MEETING_WHITEBOARD_DEFAULT_COLOR;
  let activeBoardStroke = null;
  let activeBoardArrow = null;
  let activeBoardPan = null;
  let activeBoardMinimapDrag = null;
  let boardSpacePanHeld = false;
  const activeBoardTouchPoints = new Map();
  let lastBoardPinchState = null;
  const boardCameras = new Map();
  const boardFollowSpots = new Set();
  const boardPresenterViewports = new Map();
  let boardFollowRafId = null;
  let boardFollowTarget = null;
  let lastViewportSyncSentAt = -Infinity;
  let pendingViewportSyncTimer = null;
  let pendingViewportSyncSpotId = null;
  const boardRemoteCursors = new Map();
  let boardCursorsVisible = true;
  let boardCursorExpiryTimer = null;
  let lastBoardCursorSentAt = -Infinity;
  let pendingBoardCursorTimer = null;
  let pendingBoardCursorPayload = null;
  let activeLocalBoardCursorSpotId = null;

  function cancelPendingBoardCursorEmit() {
    if (pendingBoardCursorTimer !== null) {
      clearTimeoutFn(pendingBoardCursorTimer);
      pendingBoardCursorTimer = null;
    }
    pendingBoardCursorPayload = null;
  }

  function stopBoardCursorExpiryTimer() {
    if (boardCursorExpiryTimer !== null) {
      clearIntervalFn(boardCursorExpiryTimer);
      boardCursorExpiryTimer = null;
    }
  }

  function hasAnyRemoteBoardCursors() {
    for (const spotMap of boardRemoteCursors.values()) {
      if (spotMap.size > 0) return true;
    }
    return false;
  }

  function pruneExpiredBoardCursors(nowMs = nowFn()) {
    let changedActiveSpot = false;
    const activeSpotId = getActiveZone?.()?.id ?? null;
    for (const [spotId, spotMap] of boardRemoteCursors.entries()) {
      let spotChanged = false;
      for (const [actorId, entry] of spotMap.entries()) {
        if (nowMs - entry.updatedAt >= MEETING_WHITEBOARD_CURSOR_IDLE_MS) {
          spotMap.delete(actorId);
          spotChanged = true;
        }
      }
      if (spotMap.size === 0) {
        boardRemoteCursors.delete(spotId);
      }
      if (spotChanged && spotId === activeSpotId) {
        changedActiveSpot = true;
      }
    }
    if (!hasAnyRemoteBoardCursors()) {
      stopBoardCursorExpiryTimer();
    }
    return changedActiveSpot;
  }

  function ensureBoardCursorExpiryTimer() {
    if (boardCursorExpiryTimer !== null || !hasAnyRemoteBoardCursors()) return;
    boardCursorExpiryTimer = setIntervalFn(() => {
      const activeSpotId = getActiveZone?.()?.id ?? null;
      const changed = pruneExpiredBoardCursors(nowFn());
      if (activeSpotId && (changed || (boardRemoteCursors.get(activeSpotId)?.size ?? 0) > 0)) {
        controller.syncBoardCursors(activeSpotId);
      }
    }, 200);
  }

  function getRemoteBoardCursorsForSpot(spotId) {
    if (!spotId) return [];
    const spotMap = boardRemoteCursors.get(spotId);
    if (!spotMap || spotMap.size === 0) return [];
    const blockedPeers = getBlockedPeers?.();
    const nowMs = nowFn();
    const result = [];
    for (const [actorId, entry] of spotMap.entries()) {
      if (blockedPeers?.has(actorId)) continue;
      if (nowMs - entry.updatedAt >= MEETING_WHITEBOARD_CURSOR_IDLE_MS) {
        spotMap.delete(actorId);
        continue;
      }
      result.push(entry);
    }
    if (spotMap.size === 0) {
      boardRemoteCursors.delete(spotId);
      if (!hasAnyRemoteBoardCursors()) {
        stopBoardCursorExpiryTimer();
      }
    }
    return result;
  }

  function emitLocalBoardCursorHide(spotId = activeLocalBoardCursorSpotId) {
    cancelPendingBoardCursorEmit();
    const targetSpotId = spotId ?? activeLocalBoardCursorSpotId;
    if (!targetSpotId || activeLocalBoardCursorSpotId !== targetSpotId) {
      if (!spotId) activeLocalBoardCursorSpotId = null;
      return;
    }
    activeLocalBoardCursorSpotId = null;
    triggerMeetingWhiteboardAction?.(targetSpotId, { action: 'cursor_hide' });
  }

  function emitLocalBoardCursorMove(spotId, x, y, pageId) {
    if (!spotId || !pageId || !Number.isFinite(x) || !Number.isFinite(y)) return;
    const nowMs = nowFn();
    const elapsed = nowMs - lastBoardCursorSentAt;
    if (elapsed >= MEETING_WHITEBOARD_CURSOR_THROTTLE_MS) {
      cancelPendingBoardCursorEmit();
      lastBoardCursorSentAt = nowMs;
      activeLocalBoardCursorSpotId = spotId;
      triggerMeetingWhiteboardAction?.(spotId, {
        action: 'cursor_move',
        x,
        y,
        pageId,
      });
      return;
    }
    pendingBoardCursorPayload = { spotId, x, y, pageId };
    if (pendingBoardCursorTimer === null) {
      const waitMs = Math.max(8, MEETING_WHITEBOARD_CURSOR_THROTTLE_MS - elapsed);
      pendingBoardCursorTimer = setTimeoutFn(() => {
        const queued = pendingBoardCursorPayload;
        pendingBoardCursorTimer = null;
        pendingBoardCursorPayload = null;
        if (!queued) return;
        const activeZone = getActiveZone();
        if (!activeZone || activeZone.id !== queued.spotId || !controller.isBoardExpanded?.()) {
          return;
        }
        if (getActiveBoardPageId(queued.spotId) !== queued.pageId) return;
        lastBoardCursorSentAt = nowFn();
        activeLocalBoardCursorSpotId = queued.spotId;
        triggerMeetingWhiteboardAction?.(queued.spotId, {
          action: 'cursor_move',
          x: queued.x,
          y: queued.y,
          pageId: queued.pageId,
        });
      }, waitMs);
    }
  }
  let boardPreviewRafId = null;
  let boardCameraRafId = null;
  let pendingBoardCameraSpotId = null;
  let pendingBoardCameraNeedsFullSync = false;
  const pendingBoardStrokes = new Map();
  const boardSyncFeedback = new Map();
  let nextClientStrokeSeq = 0;
  let selectedBoardItemId = null;
  let editingBoardItemId = null;
  let renamingBoardPageId = null;
  let pendingSelectNextAddedItem = null;
  let centerAddCounter = 0;

  function getBoardCamera(spotId) {
    if (!spotId) return { ...MEETING_WHITEBOARD_DEFAULT_CAMERA };
    return boardCameras.get(spotId) ?? { ...MEETING_WHITEBOARD_DEFAULT_CAMERA };
  }

  function cancelBoardFollowAnimation() {
    if (boardFollowRafId !== null && typeof cancelAnimationFrameFn === 'function') {
      cancelAnimationFrameFn(boardFollowRafId);
    }
    boardFollowRafId = null;
    boardFollowTarget = null;
  }

  function cancelPendingViewportSync() {
    if (pendingViewportSyncTimer !== null) {
      clearTimeoutFn(pendingViewportSyncTimer);
      pendingViewportSyncTimer = null;
    }
    pendingViewportSyncSpotId = null;
  }

  function emitBoardViewportSync(spotId) {
    if (!spotId || !isSelfMeetingPresenter(spotId)) return;
    const camera = getBoardCamera(spotId);
    const pageId = getActiveBoardPageId(spotId);
    const now = nowFn();
    const elapsed = now - lastViewportSyncSentAt;
    if (elapsed >= MEETING_WHITEBOARD_VIEWPORT_SYNC_MIN_INTERVAL_MS) {
      cancelPendingViewportSync();
      lastViewportSyncSentAt = now;
      triggerMeetingWhiteboardAction?.(spotId, {
        action: 'viewport_sync',
        viewport: { ...camera, pageId },
      });
      return;
    }
    pendingViewportSyncSpotId = spotId;
    if (pendingViewportSyncTimer === null) {
      const waitMs = Math.max(16, MEETING_WHITEBOARD_VIEWPORT_SYNC_MIN_INTERVAL_MS - elapsed);
      pendingViewportSyncTimer = setTimeoutFn(() => {
        const targetSpotId = pendingViewportSyncSpotId;
        pendingViewportSyncTimer = null;
        pendingViewportSyncSpotId = null;
        if (!targetSpotId || !isSelfMeetingPresenter(targetSpotId)) return;
        lastViewportSyncSentAt = nowFn();
        triggerMeetingWhiteboardAction?.(targetSpotId, {
          action: 'viewport_sync',
          viewport: {
            ...getBoardCamera(targetSpotId),
            pageId: getActiveBoardPageId(targetSpotId),
          },
        });
      }, waitMs);
    }
  }

  function cancelBoardCameraFrame() {
    if (boardCameraRafId !== null) {
      cancelAnimationFrameFn?.(boardCameraRafId);
      boardCameraRafId = null;
    }
    pendingBoardCameraSpotId = null;
    pendingBoardCameraNeedsFullSync = false;
  }

  function scheduleBoardCameraRender(spotId, { fullSync = false } = {}) {
    if (!spotId) return;
    if (typeof requestAnimationFrameFn !== 'function') {
      const needsFullSync = fullSync || pendingBoardCameraNeedsFullSync;
      cancelBoardCameraFrame();
      if (needsFullSync) {
        controller.syncBoard(spotId);
      } else {
        controller.syncBoardCamera(spotId);
      }
      return;
    }
    pendingBoardCameraSpotId = spotId;
    if (fullSync) {
      pendingBoardCameraNeedsFullSync = true;
    }
    if (boardCameraRafId !== null) return;
    boardCameraRafId = requestAnimationFrameFn(() => {
      const targetSpotId = pendingBoardCameraSpotId;
      const needsFullSync = pendingBoardCameraNeedsFullSync;
      boardCameraRafId = null;
      pendingBoardCameraSpotId = null;
      pendingBoardCameraNeedsFullSync = false;
      if (!targetSpotId) return;
      if (needsFullSync) {
        controller.syncBoard(targetSpotId);
      } else {
        controller.syncBoardCamera(targetSpotId);
      }
    });
  }

  function setBoardCamera(
    spotId,
    nextCamera,
    { userInitiated = false, broadcast = true, immediate = false } = {},
  ) {
    if (!spotId) return null;
    const clamped = clampWhiteboardCamera(nextCamera);
    boardCameras.set(spotId, clamped);
    let followChanged = false;
    if (userInitiated) {
      cancelBoardFollowAnimation();
      if (boardFollowSpots.has(spotId)) {
        boardFollowSpots.delete(spotId);
        followChanged = true;
      }
      if (broadcast) {
        emitBoardViewportSync(spotId);
      }
    }
    if (immediate || typeof requestAnimationFrameFn !== 'function') {
      const needsFullSync = followChanged || pendingBoardCameraNeedsFullSync;
      cancelBoardCameraFrame();
      if (needsFullSync) {
        controller.syncBoard(spotId);
      } else {
        controller.syncBoardCamera(spotId);
      }
    } else {
      scheduleBoardCameraRender(spotId, { fullSync: followChanged });
    }
    return clamped;
  }

  function animateBoardCameraTo(spotId, targetCamera) {
    if (!spotId || !targetCamera) return;
    const clampedTarget = clampWhiteboardCamera(targetCamera);
    if (typeof requestAnimationFrameFn !== 'function') {
      setBoardCamera(spotId, clampedTarget, {
        userInitiated: false,
        broadcast: false,
        immediate: true,
      });
      return;
    }
    boardFollowTarget = { spotId, camera: clampedTarget };
    if (boardFollowRafId !== null) return;
    const step = () => {
      boardFollowRafId = null;
      if (!boardFollowTarget) return;
      const { spotId: targetSpotId, camera: goal } = boardFollowTarget;
      if (!boardFollowSpots.has(targetSpotId)) {
        boardFollowTarget = null;
        return;
      }
      const curr = getBoardCamera(targetSpotId);
      const dx = goal.centerX - curr.centerX;
      const dy = goal.centerY - curr.centerY;
      const dz = goal.zoom - curr.zoom;
      if (Math.abs(dx) < 0.002 && Math.abs(dy) < 0.002 && Math.abs(dz) < 0.005) {
        boardFollowTarget = null;
        setBoardCamera(targetSpotId, goal, {
          userInitiated: false,
          broadcast: false,
          immediate: true,
        });
        return;
      }
      const alpha = 0.28;
      setBoardCamera(
        targetSpotId,
        {
          centerX: curr.centerX + dx * alpha,
          centerY: curr.centerY + dy * alpha,
          zoom: curr.zoom + dz * alpha,
        },
        { userInitiated: false, broadcast: false, immediate: true },
      );
      boardFollowRafId = requestAnimationFrameFn(step);
    };
    boardFollowRafId = requestAnimationFrameFn(step);
  }

  function getBoardFollowState(spotId) {
    if (!spotId) {
      return { following: false, presenterName: '', hasPresenter: false, isSelfPresenter: false };
    }
    const presenterLock = getMeetingPresenter(spotId);
    if (!presenterLock) {
      return { following: false, presenterName: '', hasPresenter: false, isSelfPresenter: false };
    }
    const isSelfPresenter = isSelfMeetingPresenter(spotId);
    const presenterName = presenterLock.presenterName || '';
    const following = !isSelfPresenter && boardFollowSpots.has(spotId);
    return { following, presenterName, hasPresenter: true, isSelfPresenter };
  }

  function getBoardPanState() {
    if (activeBoardPan) return 'active';
    if (boardSpacePanHeld || boardTool === 'hand') return 'ready';
    return 'none';
  }
  let boardCanvasFocused = false;
  let boardKeyboardSurface = null;
  let boardMinimapKeyboardSurface = null;

  function cancelBoardPreviewFrame() {
    if (boardPreviewRafId !== null) {
      cancelAnimationFrameFn?.(boardPreviewRafId);
      boardPreviewRafId = null;
    }
  }

  function clearBoardPanState() {
    if (activeBoardPan?.pointerId !== null && activeBoardPan?.pointerId !== undefined) {
      try {
        boardCanvasEl?.releasePointerCapture?.(activeBoardPan.pointerId);
      } catch {
        // Pointer capture may already be released.
      }
    }
    activeBoardPan = null;
    activeBoardTouchPoints.clear();
    lastBoardPinchState = null;
    boardSpacePanHeld = false;
  }

  function clearActiveBoardStroke() {
    cancelBoardPreviewFrame();
    activeBoardArrow = null;
    if (!activeBoardStroke) return;
    const { pointerId } = activeBoardStroke;
    activeBoardStroke = null;
    if (pointerId !== null && pointerId !== undefined) {
      try {
        boardCanvasEl?.releasePointerCapture?.(pointerId);
      } catch {
        // Pointer capture may already be released.
      }
    }
  }

  const hudController = createMeetingWhiteboardHudController({
    slideReaderEl,
    slideImageLoader: runtimeSlideImageLoader,
    getSessionToken,
    fetchFn,
    createObjectURL,
    revokeObjectURL,
    boardToggleEl,
    boardBodyEl,
    boardSummaryEl,
    boardToolSelectEl,
    boardToolHandEl,
    boardToolPenEl,
    boardToolEraserEl,
    boardToolStickyEl,
    boardToolTextEl,
    boardToolRectEl,
    boardToolCircleEl,
    boardToolArrowEl,
    boardToolImageEl,
    boardColorSwatchEls,
    boardAddCenterEl,
    boardTemplatesEl,
    boardUndoEl,
    boardRedoEl,
    boardClearEl,
    boardClearConfirmWrapEl,
    boardClearConfirmEl,
    boardClearCancelEl,
    boardPageDeleteConfirmWrapEl,
    boardPageDeleteConfirmLabelEl,
    boardPageDeleteConfirmEl,
    boardPageDeleteCancelEl,
    boardExportEl,
    boardPagesTabsEl,
    boardPageActionsEl,
    boardPageRenameEl,
    boardPageRenameInputEl,
    boardPageDeleteEl,
    boardPagesCountEl,
    boardPageAddEl,
    boardStageEl,
    boardImagesLayerEl,
    boardCanvasEl,
    boardItemsLayerEl,
    boardCursorsLayerEl,
    boardZoomOutEl,
    boardZoomLabelEl,
    boardZoomInEl,
    boardFitEl,
    boardFollowEl,
    boardCursorsToggleEl,
    boardMinimapCanvasEl,
    boardStatusEl,
    getWhiteboard: getMeetingWhiteboard,
    getWhiteboardActivePageId: (spotId) => getActiveBoardPageId(spotId),
    getRenamingBoardPageId: () => renamingBoardPageId,
    getWhiteboardPreview: (spotId) =>
      activeBoardStroke &&
      activeBoardStroke.spotId === spotId &&
      activeBoardStroke.pageId === getActiveBoardPageId(spotId)
        ? activeBoardStroke.stroke
        : null,
    getWhiteboardPendingStrokes: (spotId) =>
      spotId ? (pendingBoardStrokes.get(spotId) ?? []) : [],
    getWhiteboardSyncStatus: (spotId) => {
      if (!spotId) return null;
      const feedback = boardSyncFeedback.get(spotId) ?? null;
      if (feedback) return feedback;
      const socket = getSocket?.() ?? null;
      if (socket && socket.readyState !== openSocketReadyState) {
        return { state: 'offline' };
      }
      return null;
    },
    getWhiteboardTool: () => boardTool,
    getWhiteboardColor: () => boardColor,
    getWhiteboardCamera: getBoardCamera,
    getWhiteboardFollowState: getBoardFollowState,
    getWhiteboardPanState: getBoardPanState,
    getWhiteboardHistoryState: (spotId, pageId) =>
      spotId
        ? (boardHistoryState.get(
            getBoardHistoryKey(spotId, pageId ?? getActiveBoardPageId(spotId)),
          ) ?? null)
        : null,
    getSelectedBoardItemId: () => selectedBoardItemId,
    getEditingBoardItemId: () => editingBoardItemId,
    onSelectBoardPage: (spotId, pageId) => {
      if (!spotId || !pageId) return;
      if (getActiveBoardPageId(spotId) !== pageId) {
        emitLocalBoardCursorHide(spotId);
      }
      selectedBoardItemId = null;
      editingBoardItemId = null;
      renamingBoardPageId = null;
      localBoardPageIds.set(spotId, pageId);
      if (boardFollowSpots.has(spotId)) {
        boardFollowSpots.delete(spotId);
        if (boardFollowTarget?.spotId === spotId) {
          cancelBoardFollowAnimation();
        }
      }
      if (isSelfMeetingPresenter(spotId)) {
        triggerMeetingWhiteboardAction?.(spotId, {
          action: 'page_select',
          pageId,
        });
      }
      controller.syncBoard(spotId);
    },
    onStartRenameBoardPage: (pageId) => {
      const activeZone = getActiveZone();
      if (!activeZone || isSlideLockedByOther(activeZone.id)) return;
      controller.setBoardPageDeleteConfirmPageId(null, { restoreFocus: false });
      renamingBoardPageId = pageId;
      controller.syncBoard(activeZone.id);
    },
    onCommitRenameBoardPage: (spotId, pageId, rawTitle, { restoreFocus = true } = {}) => {
      renamingBoardPageId = null;
      const syncOptions = restoreFocus ? undefined : { suppressFocusRestore: true };
      if (!spotId || !pageId || isSlideLockedByOther(spotId)) {
        controller.syncBoard(spotId, syncOptions);
        return;
      }
      const board = getMeetingWhiteboard(spotId);
      const idx = board.pages?.findIndex((page) => page.id === pageId) ?? -1;
      if (idx !== -1) {
        const nextTitle = normalizeMeetingWhiteboardPageTitle(rawTitle, idx);
        if (board.pages[idx].title !== nextTitle) {
          triggerMeetingWhiteboardAction?.(spotId, {
            action: 'page_rename',
            pageId,
            title: nextTitle,
          });
        }
      }
      controller.syncBoard(spotId, syncOptions);
    },
    onCancelRenameBoardPage: ({ restoreFocus = true } = {}) => {
      renamingBoardPageId = null;
      controller.syncBoard(undefined, restoreFocus ? undefined : { suppressFocusRestore: true });
    },
    onSelectBoardItem: (itemId) => {
      if (selectedBoardItemId === itemId && editingBoardItemId === null) return;
      selectedBoardItemId = itemId;
      if (editingBoardItemId !== itemId) editingBoardItemId = null;
      controller.syncBoard();
    },
    onStartEditBoardItem: (itemId) => {
      const activeZone = getActiveZone();
      if (!activeZone || isSlideLockedByOther(activeZone.id)) return;
      selectedBoardItemId = itemId;
      editingBoardItemId = itemId;
      controller.syncBoard(activeZone.id);
    },
    onCommitEditBoardItem: (spotId, itemId, rawText, { restoreFocus = true } = {}) => {
      editingBoardItemId = null;
      const syncOptions = restoreFocus ? undefined : { suppressFocusRestore: true };
      if (!spotId || !itemId || isSlideLockedByOther(spotId)) {
        controller.syncBoard(spotId, syncOptions);
        return;
      }
      const activePage = getActiveBoardPage(spotId);
      const existing = activePage.items?.find((entry) => entry.id === itemId);
      const nextText = normalizeMeetingWhiteboardText(rawText);
      if (existing && existing.text !== nextText) {
        triggerMeetingWhiteboardAction?.(spotId, {
          action: 'item_update',
          pageId: activePage.id,
          itemId,
          patch: { text: nextText },
        });
      }
      controller.syncBoard(spotId, syncOptions);
    },
    onUpdateBoardImageAlt: (spotId, itemId, rawAlt) => {
      if (!spotId || !itemId || isSlideLockedByOther(spotId)) return;
      const activePage = getActiveBoardPage(spotId);
      const existing = activePage.items?.find((entry) => entry.id === itemId);
      if (existing?.type !== 'image') return;
      const nextAlt = normalizeMeetingWhiteboardImageAlt(rawAlt);
      if ((existing.alt ?? '') === nextAlt) return;
      triggerMeetingWhiteboardAction?.(spotId, {
        action: 'item_update',
        pageId: activePage.id,
        itemId,
        patch: { alt: nextAlt },
      });
    },
    onCancelEditBoardItem: ({ restoreFocus = true } = {}) => {
      editingBoardItemId = null;
      controller.syncBoard(undefined, restoreFocus ? undefined : { suppressFocusRestore: true });
    },
    onMoveBoardItem: (spotId, itemId, patch) => {
      if (!spotId || !itemId || !patch || isSlideLockedByOther(spotId)) return;
      triggerMeetingWhiteboardAction?.(spotId, {
        action: 'item_update',
        pageId: getActiveBoardPageId(spotId),
        itemId,
        patch,
      });
    },
    onDeleteBoardItem: (spotId, itemId) => {
      if (!spotId || !itemId || isSlideLockedByOther(spotId)) return;
      const activePage = getActiveBoardPage(spotId);
      const existing = activePage.items?.find((entry) => entry.id === itemId);
      const selfId = getSelf?.()?.id ?? null;
      if (!existing || (existing.authorId !== selfId && !getIsRoomHost?.())) return;
      if (selectedBoardItemId === itemId) selectedBoardItemId = null;
      if (editingBoardItemId === itemId) editingBoardItemId = null;
      triggerMeetingWhiteboardAction?.(spotId, {
        action: 'item_delete',
        pageId: activePage.id,
        itemId,
      });
      controller.syncBoard(spotId);
    },
    onNudgeBoardItem: (spotId, itemId, dx, dy) => {
      if (!spotId || !itemId || isSlideLockedByOther(spotId)) return;
      const activePage = getActiveBoardPage(spotId);
      const item = activePage.items?.find((entry) => entry.id === itemId);
      if (!item) return;
      let patch;
      if (item.type === 'arrow') {
        const minDx = MEETING_WHITEBOARD_WORLD_MIN - Math.min(item.x, item.x2);
        const maxDx = MEETING_WHITEBOARD_WORLD_MAX - Math.max(item.x, item.x2);
        const minDy = MEETING_WHITEBOARD_WORLD_MIN - Math.min(item.y, item.y2);
        const maxDy = MEETING_WHITEBOARD_WORLD_MAX - Math.max(item.y, item.y2);
        const clampedDx = Math.min(maxDx, Math.max(minDx, dx));
        const clampedDy = Math.min(maxDy, Math.max(minDy, dy));
        patch = {
          x: Math.round((item.x + clampedDx) * 10_000) / 10_000,
          y: Math.round((item.y + clampedDy) * 10_000) / 10_000,
          x2: Math.round((item.x2 + clampedDx) * 10_000) / 10_000,
          y2: Math.round((item.y2 + clampedDy) * 10_000) / 10_000,
        };
      } else {
        const maxX = Math.max(
          MEETING_WHITEBOARD_WORLD_MIN,
          MEETING_WHITEBOARD_WORLD_MAX - (item.w ?? 0.18),
        );
        const maxY = Math.max(
          MEETING_WHITEBOARD_WORLD_MIN,
          MEETING_WHITEBOARD_WORLD_MAX - (item.h ?? 0.16),
        );
        patch = {
          x:
            Math.round(
              Math.min(maxX, Math.max(MEETING_WHITEBOARD_WORLD_MIN, item.x + dx)) * 10_000,
            ) / 10_000,
          y:
            Math.round(
              Math.min(maxY, Math.max(MEETING_WHITEBOARD_WORLD_MIN, item.y + dy)) * 10_000,
            ) / 10_000,
        };
      }
      triggerMeetingWhiteboardAction?.(spotId, {
        action: 'item_update',
        pageId: activePage.id,
        itemId,
        patch,
      });
    },
    getWhiteboardKeyboardCursor: (spotId) => {
      if (!spotId || !boardCanvasEl || !boardKeyboardSurface) return null;
      const doc = resolveDoc(boardCanvasEl, boardBodyEl);
      const isFocused = boardCanvasFocused || doc?.activeElement === boardCanvasEl;
      if (!isFocused || isSlideLockedByOther(spotId)) return null;
      const pos = boardKeyboardSurface.getPosition();
      return {
        x: pos.x,
        y: pos.y,
        drawing: Boolean(activeBoardStroke && activeBoardStroke.spotId === spotId),
        color: boardColor,
        tool: boardTool,
      };
    },
    getWhiteboardRemoteCursors: getRemoteBoardCursorsForSpot,
    isWhiteboardCursorsVisible: () => boardCursorsVisible,
    onBoardFullSync: cancelBoardCameraFrame,
    getPresenterLockState: (zone) => controller.getPresenterLockState(zone),
    getActiveZone: () => controller.getActiveZone(),
    isBoardExpanded: () => controller.isBoardExpanded(),
    getSelfId: () => getSelf?.()?.id ?? null,
    getIsRoomHost: () => Boolean(getIsRoomHost?.()),
    nowFn,
    announcer,
    focusWorld,
    t: translate,
  });

  controller.attachWhiteboardHud(hudController, {
    onBoardCollapsed: () => {
      emitLocalBoardCursorHide();
      renamingBoardPageId = null;
      cancelBoardCameraFrame();
      clearBoardPanState();
      clearActiveBoardStroke();
    },
  });

  function wireListeners() {
    if (typeof ResizeObserver === 'function' && (boardStageEl || boardCanvasEl)) {
      const boardResizeObserver = new ResizeObserver(() => {
        controller.invalidateBoardRects();
      });
      if (boardStageEl) boardResizeObserver.observe(boardStageEl);
      if (boardCanvasEl && boardCanvasEl !== boardStageEl) {
        boardResizeObserver.observe(boardCanvasEl);
      }
    }
    const boardToolButtons = [
      { id: 'select', el: boardToolSelectEl },
      { id: 'hand', el: boardToolHandEl },
      { id: 'pen', el: boardToolPenEl },
      { id: 'eraser', el: boardToolEraserEl },
      { id: 'sticky', el: boardToolStickyEl },
      { id: 'text', el: boardToolTextEl },
      { id: 'rect', el: boardToolRectEl },
      { id: 'circle', el: boardToolCircleEl },
      { id: 'arrow', el: boardToolArrowEl },
    ];
    for (const { id, el } of boardToolButtons) {
      el?.addEventListener('click', () => {
        boardTool = id;
        if (id === 'pen' || id === 'eraser' || id === 'hand') {
          selectedBoardItemId = null;
          editingBoardItemId = null;
        }
        controller.syncBoard();
      });
    }
    for (const swatch of boardColorSwatchEls) {
      swatch?.addEventListener('click', () => {
        const nextColor = swatch.dataset?.boardColor;
        if (!isAllowedMeetingWhiteboardColor(nextColor)) return;
        boardColor = nextColor.toLowerCase();
        if (boardTool === 'eraser') {
          boardTool = 'pen';
        } else if (boardTool === 'select' && selectedBoardItemId) {
          const activeZone = getActiveZone();
          if (activeZone && !isSlideLockedByOther(activeZone.id)) {
            triggerMeetingWhiteboardAction?.(activeZone.id, {
              action: 'item_update',
              pageId: getActiveBoardPageId(activeZone.id),
              itemId: selectedBoardItemId,
              patch: { color: boardColor },
            });
          }
        }
        controller.syncBoard();
      });
    }

    function addBoardItem(spotId, type, rawCoords) {
      if (!spotId || isSlideLockedByOther(spotId)) return false;
      const pageId = getActiveBoardPageId(spotId);
      let itemPayload;
      if (type === 'arrow') {
        itemPayload = {
          type: 'arrow',
          x: rawCoords.x,
          y: rawCoords.y,
          x2: rawCoords.x2,
          y2: rawCoords.y2,
          color: boardColor,
          text: '',
        };
      } else {
        const defaults =
          MEETING_WHITEBOARD_ITEM_DEFAULTS[type] ?? MEETING_WHITEBOARD_ITEM_DEFAULTS.sticky;
        const w = defaults.w;
        const h = defaults.h;
        const x = Math.min(
          Math.max(MEETING_WHITEBOARD_WORLD_MIN, rawCoords.x),
          Math.max(MEETING_WHITEBOARD_WORLD_MIN, MEETING_WHITEBOARD_WORLD_MAX - w),
        );
        const y = Math.min(
          Math.max(MEETING_WHITEBOARD_WORLD_MIN, rawCoords.y),
          Math.max(MEETING_WHITEBOARD_WORLD_MIN, MEETING_WHITEBOARD_WORLD_MAX - h),
        );
        itemPayload = {
          type,
          x: Math.round(x * 10_000) / 10_000,
          y: Math.round(y * 10_000) / 10_000,
          w,
          h,
          color: boardColor,
          text: '',
        };
      }
      const validated = validateMeetingWhiteboardItem(itemPayload);
      if (!validated.ok) return false;
      pendingSelectNextAddedItem = {
        spotId,
        pageId,
        editText: type === 'sticky' || type === 'text',
      };
      return Boolean(
        triggerMeetingWhiteboardAction?.(spotId, {
          action: 'item_add',
          pageId,
          item: validated.item,
        }),
      );
    }

    function addBoardItemAtCenter() {
      const activeZone = getActiveZone();
      if (!activeZone || isSlideLockedByOther(activeZone.id)) return false;
      const type = WHITEBOARD_ITEM_TOOL_SET.has(boardTool) ? boardTool : 'sticky';
      const cam = getBoardCamera(activeZone.id);
      const offset = (centerAddCounter % 5) * 0.03;
      centerAddCounter += 1;
      if (type === 'arrow') {
        const x = Math.min(
          MEETING_WHITEBOARD_WORLD_MAX - 0.25,
          Math.max(MEETING_WHITEBOARD_WORLD_MIN, cam.centerX - 0.14 + offset),
        );
        const y = Math.min(
          MEETING_WHITEBOARD_WORLD_MAX - 0.1,
          Math.max(MEETING_WHITEBOARD_WORLD_MIN, cam.centerY - 0.02 + offset),
        );
        return addBoardItem(activeZone.id, 'arrow', {
          x,
          y,
          x2: Math.min(MEETING_WHITEBOARD_WORLD_MAX, x + MEETING_WHITEBOARD_ITEM_DEFAULTS.arrow.dx),
          y2: y,
        });
      }
      const defaults = MEETING_WHITEBOARD_ITEM_DEFAULTS[type];
      return addBoardItem(activeZone.id, type, {
        x: cam.centerX - defaults.w / 2 + offset,
        y: cam.centerY - defaults.h / 2 + offset,
      });
    }

    boardAddCenterEl?.addEventListener('click', () => {
      addBoardItemAtCenter();
    });
    boardPageAddEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone || isSlideLockedByOther(activeZone.id)) return;
      renamingBoardPageId = null;
      triggerMeetingWhiteboardAction?.(activeZone.id, { action: 'page_add' });
    });
    boardUndoEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone || isSlideLockedByOther(activeZone.id)) return;
      triggerMeetingWhiteboardAction?.(activeZone.id, {
        action: 'undo',
        pageId: getActiveBoardPageId(activeZone.id),
      });
    });
    boardRedoEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone || isSlideLockedByOther(activeZone.id)) return;
      triggerMeetingWhiteboardAction?.(activeZone.id, {
        action: 'redo',
        pageId: getActiveBoardPageId(activeZone.id),
      });
    });
    boardClearEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      if (isSlideLockedByOther(activeZone.id) && !getIsRoomHost?.()) return;
      const isExpanded = boardClearEl.getAttribute?.('aria-expanded') === 'true';
      controller.setBoardClearConfirmOpen(!isExpanded, { restoreFocus: true });
    });
    boardClearCancelEl?.addEventListener('click', () => {
      controller.setBoardClearConfirmOpen(false, { restoreFocus: true });
    });
    boardClearConfirmEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      controller.setBoardClearConfirmOpen(false, { restoreFocus: true });
      if (!activeZone) return;
      if (isSlideLockedByOther(activeZone.id) && !getIsRoomHost?.()) return;
      selectedBoardItemId = null;
      editingBoardItemId = null;
      const sent = triggerMeetingWhiteboardAction?.(activeZone.id, {
        action: 'clear',
        pageId: getActiveBoardPageId(activeZone.id),
      });
      if (sent === false) {
        boardSyncFeedback.set(activeZone.id, { state: 'offline' });
        controller.syncBoard(activeZone.id);
      }
    });
    boardPageDeleteCancelEl?.addEventListener('click', () => {
      controller.setBoardPageDeleteConfirmPageId(null, { restoreFocus: true });
    });
    boardPageDeleteConfirmEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      const targetPageId = controller.getBoardPageDeleteConfirmPageId();
      controller.setBoardPageDeleteConfirmPageId(null, { restoreFocus: true });
      if (!activeZone || !targetPageId || isSlideLockedByOther(activeZone.id)) return;
      const board = getMeetingWhiteboard(activeZone.id);
      if (!board.pages || board.pages.length <= 1) return;
      if (renamingBoardPageId === targetPageId) renamingBoardPageId = null;
      const sent = triggerMeetingWhiteboardAction?.(activeZone.id, {
        action: 'page_delete',
        pageId: targetPageId,
      });
      if (sent === false) {
        boardSyncFeedback.set(activeZone.id, { state: 'offline' });
        controller.syncBoard(activeZone.id);
      }
    });
    let templateTargetMode = 'new_page';
    let pendingTemplateId = null;

    function syncTemplatePopoverControls() {
      const activeZone = getActiveZone();
      const board = activeZone ? getMeetingWhiteboard(activeZone.id) : null;
      const atMaxPages = Boolean(
        board && (board.pages?.length ?? 0) >= MEETING_WHITEBOARD_MAX_PAGES,
      );
      if (atMaxPages && templateTargetMode === 'new_page') {
        templateTargetMode = 'current_page';
      }
      if (boardTemplateModeNewEl) {
        boardTemplateModeNewEl.disabled = atMaxPages;
        boardTemplateModeNewEl.setAttribute(
          'aria-pressed',
          String(templateTargetMode === 'new_page'),
        );
      }
      if (boardTemplateModeCurrentEl) {
        boardTemplateModeCurrentEl.setAttribute(
          'aria-pressed',
          String(templateTargetMode === 'current_page'),
        );
      }
      if (boardTemplateExistingNewEl) {
        boardTemplateExistingNewEl.disabled = atMaxPages;
      }
      if (boardTemplateExistingPromptEl) {
        boardTemplateExistingPromptEl.hidden = !pendingTemplateId;
      }
    }

    function setTemplatesPopoverOpen(open, { restoreFocus = false } = {}) {
      if (!boardTemplatesPopoverEl) return;
      const shouldOpen = Boolean(open);
      if (shouldOpen) {
        setExportMenuOpen(false, { restoreFocus: false });
        pendingTemplateId = null;
        syncTemplatePopoverControls();
      } else {
        pendingTemplateId = null;
        if (boardTemplateExistingPromptEl) boardTemplateExistingPromptEl.hidden = true;
      }
      boardTemplatesPopoverEl.hidden = !shouldOpen;
      boardTemplatesEl?.setAttribute('aria-expanded', String(shouldOpen));
      if (shouldOpen) {
        boardTemplateCardEls[0]?.focus?.();
      } else if (restoreFocus) {
        boardTemplatesEl?.focus?.();
      }
    }

    function setExportMenuOpen(open, { restoreFocus = false } = {}) {
      if (!boardExportMenuEl) return;
      const shouldOpen = Boolean(open);
      if (shouldOpen) {
        setTemplatesPopoverOpen(false, { restoreFocus: false });
      }
      boardExportMenuEl.hidden = !shouldOpen;
      boardExportEl?.setAttribute('aria-expanded', String(shouldOpen));
      if (shouldOpen) {
        boardExportCurrentPngEl?.focus?.();
      } else if (restoreFocus) {
        boardExportEl?.focus?.();
      }
    }

    function applyTemplateSelection(templateId, targetMode) {
      const activeZone = getActiveZone();
      if (!activeZone || isSlideLockedByOther(activeZone.id)) return;
      const template = getMeetingWhiteboardTemplate(templateId);
      if (!template) return;
      const payload = {
        action: 'template_apply',
        templateId: template.id,
        targetMode,
      };
      if (targetMode === 'current_page') {
        payload.pageId = getActiveBoardPageId(activeZone.id);
      }
      setTemplatesPopoverOpen(false, { restoreFocus: true });
      const sent = triggerMeetingWhiteboardAction?.(activeZone.id, payload);
      if (sent === false) {
        boardSyncFeedback.set(activeZone.id, { state: 'offline' });
        controller.syncBoard(activeZone.id);
      }
    }

    function triggerDownloadUrl(doc, href, filename, { revokeAfter = false } = {}) {
      if (!doc || typeof doc.createElement !== 'function' || !href) return false;
      const link = doc.createElement('a');
      link.href = href;
      link.download = filename;
      link.click?.();
      if (revokeAfter && typeof revokeObjectURL === 'function') {
        setTimeout(() => {
          try {
            revokeObjectURL(href);
          } catch {
            // Ignore cleanup errors.
          }
        }, 1_000);
      }
      return true;
    }

    function exportCurrentPagePng() {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      const activePage = getActiveBoardPage(activeZone.id);
      const doc = resolveDoc(boardCanvasEl, boardExportEl);
      const dataUrl = exportWhiteboardToPngDataUrl(activePage.strokes, doc, activePage.items, {
        resolveImage: (url) => runtimeSlideImageLoader?.getStatus?.(url)?.image ?? null,
      });
      if (
        !dataUrl ||
        !triggerDownloadUrl(
          doc,
          dataUrl,
          formatWhiteboardExportFilename(activeZone.id, activePage.title),
        )
      ) {
        dispatchMeetingToast(
          translate('meeting.boardLabel'),
          translate('meeting.boardExportFailedToast'),
          MEETING_WHITEBOARD_ANNOUNCE_KEY,
          { showToast, announcer },
        );
        return;
      }
      dispatchMeetingToast(
        translate('meeting.boardLabel'),
        translate('meeting.boardExportedToast'),
        MEETING_WHITEBOARD_ANNOUNCE_KEY,
        { showToast, announcer },
      );
    }

    function exportAllPagesPdf() {
      const activeZone = getActiveZone();
      if (!activeZone) return false;
      const board = getMeetingWhiteboard(activeZone.id);
      const pages =
        Array.isArray(board.pages) && board.pages.length > 0
          ? board.pages
          : [getActiveBoardPage(activeZone.id)];
      const doc = resolveDoc(boardCanvasEl, boardExportEl);
      const pdfBytes = exportWhiteboardAllPagesToPdfBytes(pages, doc, {
        resolveImage: (url) => runtimeSlideImageLoader?.getStatus?.(url)?.image ?? null,
      });
      if (!pdfBytes || !doc || typeof doc.createElement !== 'function') {
        dispatchMeetingToast(
          translate('meeting.boardLabel'),
          translate('meeting.boardExportFailedToast'),
          MEETING_WHITEBOARD_ANNOUNCE_KEY,
          { showToast, announcer },
        );
        return false;
      }
      let href = null;
      let revokeAfter = false;
      if (typeof Blob === 'function' && typeof createObjectURL === 'function') {
        try {
          const blob = new Blob([pdfBytes], { type: 'application/pdf' });
          href = createObjectURL(blob);
          revokeAfter = Boolean(href);
        } catch {
          href = null;
        }
      }
      if (!href) {
        const b64 = encodeBytesToBase64(pdfBytes);
        if (b64) href = `data:application/pdf;base64,${b64}`;
      }
      if (
        !href ||
        !triggerDownloadUrl(
          doc,
          href,
          formatWhiteboardMultiPageExportFilename(activeZone.id, 'pdf'),
          {
            revokeAfter,
          },
        )
      ) {
        dispatchMeetingToast(
          translate('meeting.boardLabel'),
          translate('meeting.boardExportFailedToast'),
          MEETING_WHITEBOARD_ANNOUNCE_KEY,
          { showToast, announcer },
        );
        return false;
      }
      dispatchMeetingToast(
        translate('meeting.boardLabel'),
        translate('meeting.boardExportedAllPdfToast'),
        MEETING_WHITEBOARD_ANNOUNCE_KEY,
        { showToast, announcer },
      );
      return true;
    }

    function exportAllPagesStitchedPng() {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      const board = getMeetingWhiteboard(activeZone.id);
      const pages =
        Array.isArray(board.pages) && board.pages.length > 0
          ? board.pages
          : [getActiveBoardPage(activeZone.id)];
      const doc = resolveDoc(boardCanvasEl, boardExportEl);
      const stitched = exportWhiteboardAllPagesToPngDataUrl(pages, doc, {
        resolveImage: (url) => runtimeSlideImageLoader?.getStatus?.(url)?.image ?? null,
      });
      if (!stitched?.dataUrl) {
        // Fall back to multi-page PDF if stitched canvas exceeds browser memory limits.
        exportAllPagesPdf();
        return;
      }
      if (
        !triggerDownloadUrl(
          doc,
          stitched.dataUrl,
          formatWhiteboardMultiPageExportFilename(activeZone.id, 'png'),
        )
      ) {
        dispatchMeetingToast(
          translate('meeting.boardLabel'),
          translate('meeting.boardExportFailedToast'),
          MEETING_WHITEBOARD_ANNOUNCE_KEY,
          { showToast, announcer },
        );
        return;
      }
      dispatchMeetingToast(
        translate('meeting.boardLabel'),
        translate('meeting.boardExportedAllPngToast'),
        MEETING_WHITEBOARD_ANNOUNCE_KEY,
        { showToast, announcer },
      );
    }

    boardTemplatesEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone || isSlideLockedByOther(activeZone.id)) return;
      const isOpen = boardTemplatesPopoverEl && !boardTemplatesPopoverEl.hidden;
      setTemplatesPopoverOpen(!isOpen, { restoreFocus: isOpen });
    });

    boardTemplateModeNewEl?.addEventListener('click', () => {
      if (boardTemplateModeNewEl.disabled) return;
      templateTargetMode = 'new_page';
      pendingTemplateId = null;
      syncTemplatePopoverControls();
    });

    boardTemplateModeCurrentEl?.addEventListener('click', () => {
      templateTargetMode = 'current_page';
      pendingTemplateId = null;
      syncTemplatePopoverControls();
    });

    for (const cardEl of boardTemplateCardEls) {
      cardEl.addEventListener('click', () => {
        const activeZone = getActiveZone();
        if (!activeZone || isSlideLockedByOther(activeZone.id)) return;
        const templateId = cardEl.dataset?.boardTemplate;
        if (!templateId) return;
        if (templateTargetMode === 'current_page') {
          const activePage = getActiveBoardPage(activeZone.id);
          const hasExistingContent =
            (activePage?.strokes?.length ?? 0) > 0 || (activePage?.items?.length ?? 0) > 0;
          if (hasExistingContent && boardTemplateExistingPromptEl) {
            pendingTemplateId = templateId;
            syncTemplatePopoverControls();
            const firstPromptBtn =
              boardTemplateExistingNewEl && !boardTemplateExistingNewEl.disabled
                ? boardTemplateExistingNewEl
                : boardTemplateExistingAppendEl;
            firstPromptBtn?.focus?.();
            return;
          }
        }
        applyTemplateSelection(templateId, templateTargetMode);
      });
    }

    boardTemplateExistingNewEl?.addEventListener('click', () => {
      if (!pendingTemplateId || boardTemplateExistingNewEl.disabled) return;
      applyTemplateSelection(pendingTemplateId, 'new_page');
    });

    boardTemplateExistingAppendEl?.addEventListener('click', () => {
      if (!pendingTemplateId) return;
      applyTemplateSelection(pendingTemplateId, 'current_page');
    });

    boardTemplateExistingCancelEl?.addEventListener('click', () => {
      pendingTemplateId = null;
      syncTemplatePopoverControls();
      boardTemplateCardEls[0]?.focus?.();
    });

    boardTemplatesPopoverEl?.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation?.();
        setTemplatesPopoverOpen(false, { restoreFocus: true });
      }
    });

    boardExportEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      if (!boardExportMenuEl) {
        exportCurrentPagePng();
        return;
      }
      const isOpen = !boardExportMenuEl.hidden;
      setExportMenuOpen(!isOpen, { restoreFocus: isOpen });
    });

    boardExportCurrentPngEl?.addEventListener('click', () => {
      setExportMenuOpen(false, { restoreFocus: true });
      exportCurrentPagePng();
    });

    boardExportAllPngEl?.addEventListener('click', () => {
      setExportMenuOpen(false, { restoreFocus: true });
      exportAllPagesStitchedPng();
    });

    boardExportAllPdfEl?.addEventListener('click', () => {
      setExportMenuOpen(false, { restoreFocus: true });
      exportAllPagesPdf();
    });

    boardExportMenuEl?.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation?.();
        setExportMenuOpen(false, { restoreFocus: true });
        return;
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const items = [boardExportCurrentPngEl, boardExportAllPngEl, boardExportAllPdfEl].filter(
          Boolean,
        );
        if (items.length === 0) return;
        const doc = resolveDoc(boardExportMenuEl, boardExportEl);
        const currentIdx = items.indexOf(doc?.activeElement);
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        const nextIdx = currentIdx === -1 ? 0 : (currentIdx + delta + items.length) % items.length;
        items[nextIdx]?.focus?.();
      }
    });

    const boardDocForDismiss = resolveDoc(boardBodyEl, boardCanvasEl);
    boardDocForDismiss?.addEventListener?.('pointerdown', (event) => {
      const target = event?.target;
      if (!target) return;
      if (boardTemplatesPopoverEl && !boardTemplatesPopoverEl.hidden) {
        const insideTemplates =
          boardTemplatesPopoverEl.contains?.(target) || boardTemplatesEl?.contains?.(target);
        if (!insideTemplates) {
          setTemplatesPopoverOpen(false, { restoreFocus: false });
        }
      }
      if (boardExportMenuEl && !boardExportMenuEl.hidden) {
        const insideExport =
          boardExportMenuEl.contains?.(target) || boardExportEl?.contains?.(target);
        if (!insideExport) {
          setExportMenuOpen(false, { restoreFocus: false });
        }
      }
    });

    function mapBoardImageUploadError(code) {
      if (code === 'unsupported_media_type') return translate('meeting.boardImageUnsupportedType');
      if (code === 'image_too_large') return translate('meeting.boardImageTooLarge');
      if (code === 'whiteboard_storage_full') return translate('meeting.boardImageStorageFull');
      if (code === 'presenter_locked' || code === 'zone_locked') {
        return translate('meeting.boardImageLocked');
      }
      if (code === 'rate_limited') return translate('meeting.boardImageRateLimited');
      return translate('meeting.boardImageUploadFailed');
    }

    async function probeLocalImageDimensions(file) {
      if (typeof createImageBitmap === 'function') {
        try {
          const bitmap = await createImageBitmap(file);
          const dims = { width: bitmap.width, height: bitmap.height };
          bitmap.close?.();
          if (dims.width > 0 && dims.height > 0) return dims;
        } catch {
          // Fall through to Image probe or server-side header parsing.
        }
      }
      if (
        typeof globalThis.Image === 'function' &&
        typeof URL !== 'undefined' &&
        typeof URL.createObjectURL === 'function'
      ) {
        try {
          const objectUrl = URL.createObjectURL(file);
          try {
            const dims = await new Promise((resolve) => {
              const img = new globalThis.Image();
              img.onload = () =>
                resolve({
                  width: img.naturalWidth || img.width || 0,
                  height: img.naturalHeight || img.height || 0,
                });
              img.onerror = () => resolve(null);
              img.src = objectUrl;
            });
            if (dims && dims.width > 0 && dims.height > 0) return dims;
          } finally {
            URL.revokeObjectURL?.(objectUrl);
          }
        } catch {
          // Ignore probe failure.
        }
      }
      return null;
    }

    async function uploadWhiteboardImageFile(file, { worldX = null, worldY = null } = {}) {
      if (!file) return false;
      const activeZone = getActiveZone();
      if (!activeZone || isSlideLockedByOther(activeZone.id)) return false;
      const roomId = getRoomId?.();
      const sessionToken = getSessionToken?.();
      if (!roomId || !sessionToken || !fetchFn) {
        dispatchMeetingToast(
          translate('meeting.boardLabel'),
          translate('meeting.boardImageUploadFailed'),
          MEETING_WHITEBOARD_ANNOUNCE_KEY,
          { showToast, announcer },
        );
        return false;
      }
      const mimeType = typeof file.type === 'string' ? file.type.trim().toLowerCase() : '';
      if (mimeType && !isAllowedMeetingDeckImageMime(mimeType)) {
        dispatchMeetingToast(
          translate('meeting.boardLabel'),
          mapBoardImageUploadError('unsupported_media_type'),
          MEETING_WHITEBOARD_ANNOUNCE_KEY,
          { showToast, announcer },
        );
        return false;
      }
      if (typeof file.size === 'number' && file.size > MEETING_WHITEBOARD_IMAGE_MAX_BYTES) {
        dispatchMeetingToast(
          translate('meeting.boardLabel'),
          mapBoardImageUploadError('image_too_large'),
          MEETING_WHITEBOARD_ANNOUNCE_KEY,
          { showToast, announcer },
        );
        return false;
      }
      const dims = await probeLocalImageDimensions(file);
      const formData = new FormData();
      formData.append('file', file, file.name || 'image.png');
      if (mimeType) formData.append('mimeType', mimeType);
      if (dims?.width) formData.append('width', String(dims.width));
      if (dims?.height) formData.append('height', String(dims.height));

      const url = `/api/rooms/${encodeURIComponent(roomId)}/meeting-spots/${encodeURIComponent(activeZone.id)}/whiteboard/assets`;
      let response;
      try {
        response = await fetchFn(url, {
          method: 'POST',
          headers: {
            'X-Coco-Session-Token': sessionToken,
          },
          body: formData,
        });
      } catch {
        dispatchMeetingToast(
          translate('meeting.boardLabel'),
          translate('meeting.boardImageUploadFailed'),
          MEETING_WHITEBOARD_ANNOUNCE_KEY,
          { showToast, announcer },
        );
        return false;
      }
      let data = null;
      try {
        data = await response.json();
      } catch {
        data = null;
      }
      if (!response.ok || !data?.asset?.assetUrl) {
        const errorCode =
          typeof data?.error === 'string'
            ? data.error
            : response.status === 413
              ? 'image_too_large'
              : response.status === 415
                ? 'unsupported_media_type'
                : response.status === 507
                  ? 'whiteboard_storage_full'
                  : response.status === 403
                    ? 'presenter_locked'
                    : response.status === 429
                      ? 'rate_limited'
                      : 'upload_failed';
        dispatchMeetingToast(
          translate('meeting.boardLabel'),
          mapBoardImageUploadError(errorCode),
          MEETING_WHITEBOARD_ANNOUNCE_KEY,
          { showToast, announcer },
        );
        return false;
      }
      const currentZone = getActiveZone();
      if (!currentZone || currentZone.id !== activeZone.id || isSlideLockedByOther(activeZone.id)) {
        return false;
      }
      const asset = data.asset;
      const naturalWidth = asset.naturalWidth || dims?.width || 16;
      const naturalHeight = asset.naturalHeight || dims?.height || 9;
      const { w, h } = computeWhiteboardImageWorldSize(naturalWidth, naturalHeight);
      const cam = getBoardCamera(activeZone.id);
      const centerX = Number.isFinite(worldX) ? worldX : cam.centerX;
      const centerY = Number.isFinite(worldY) ? worldY : cam.centerY;
      const x = Math.min(
        Math.max(MEETING_WHITEBOARD_WORLD_MIN, centerX - w / 2),
        Math.max(MEETING_WHITEBOARD_WORLD_MIN, MEETING_WHITEBOARD_WORLD_MAX - w),
      );
      const y = Math.min(
        Math.max(MEETING_WHITEBOARD_WORLD_MIN, centerY - h / 2),
        Math.max(MEETING_WHITEBOARD_WORLD_MIN, MEETING_WHITEBOARD_WORLD_MAX - h),
      );
      const validated = validateMeetingWhiteboardItem({
        type: 'image',
        x: Math.round(x * 10_000) / 10_000,
        y: Math.round(y * 10_000) / 10_000,
        w,
        h,
        color: boardColor,
        text: '',
        assetUrl: asset.assetUrl,
        naturalWidth,
        naturalHeight,
        alt: asset.alt ?? '',
      });
      if (!validated.ok) return false;
      const pageId = getActiveBoardPageId(activeZone.id);
      boardTool = 'select';
      pendingSelectNextAddedItem = {
        spotId: activeZone.id,
        pageId,
        editText: false,
      };
      return Boolean(
        triggerMeetingWhiteboardAction?.(activeZone.id, {
          action: 'item_add',
          pageId,
          item: validated.item,
        }),
      );
    }

    function extractFirstImageFileFromTransfer(transfer) {
      if (!transfer) return null;
      if (transfer.items && typeof transfer.items.length === 'number') {
        for (let i = 0; i < transfer.items.length; i += 1) {
          const entry = transfer.items[i];
          if (entry?.kind === 'file') {
            const file = entry.getAsFile?.() ?? null;
            if (file) return file;
          }
        }
      }
      if (
        transfer.files &&
        typeof transfer.files.length === 'number' &&
        transfer.files.length > 0
      ) {
        return transfer.files[0];
      }
      return null;
    }

    boardToolImageEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone || isSlideLockedByOther(activeZone.id)) return;
      boardImageInputEl?.click?.();
    });

    boardImageInputEl?.addEventListener('change', () => {
      const file = boardImageInputEl.files?.[0] ?? null;
      boardImageInputEl.value = '';
      if (!file) return;
      void uploadWhiteboardImageFile(file);
    });

    function handleBoardPaste(ev) {
      if (!controller.isBoardExpanded()) return;
      const activeZone = getActiveZone();
      if (!activeZone || isSlideLockedByOther(activeZone.id)) return;
      const target = ev.target;
      const tag = target?.tagName?.toLowerCase?.() ?? '';
      if (tag === 'input' || tag === 'textarea' || target?.isContentEditable) return;
      const file = extractFirstImageFileFromTransfer(ev.clipboardData);
      if (!file) return;
      ev.preventDefault?.();
      void uploadWhiteboardImageFile(file);
    }

    boardStageEl?.addEventListener?.('paste', handleBoardPaste);
    boardBodyEl?.addEventListener?.('paste', (ev) => {
      if (ev.target === boardStageEl || boardStageEl?.contains?.(ev.target)) return;
      handleBoardPaste(ev);
    });

    boardStageEl?.addEventListener?.('dragover', (ev) => {
      const activeZone = getActiveZone();
      if (!activeZone || isSlideLockedByOther(activeZone.id)) return;
      const types = ev.dataTransfer?.types;
      const hasFiles = Array.isArray(types)
        ? types.includes('Files')
        : typeof types?.includes === 'function'
          ? types.includes('Files')
          : Boolean(ev.dataTransfer?.files?.length || ev.dataTransfer?.items?.length);
      if (!hasFiles) return;
      ev.preventDefault?.();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
      if (boardStageEl.dataset) boardStageEl.dataset.dropActive = 'true';
    });

    boardStageEl?.addEventListener?.('dragleave', () => {
      if (boardStageEl?.dataset) delete boardStageEl.dataset.dropActive;
    });

    boardStageEl?.addEventListener?.('drop', (ev) => {
      if (boardStageEl?.dataset) delete boardStageEl.dataset.dropActive;
      const activeZone = getActiveZone();
      if (!activeZone || isSlideLockedByOther(activeZone.id)) return;
      const file = extractFirstImageFileFromTransfer(ev.dataTransfer);
      if (!file) return;
      ev.preventDefault?.();
      let worldX = null;
      let worldY = null;
      const rect = boardStageEl.getBoundingClientRect?.();
      if (
        rect &&
        rect.width > 0 &&
        rect.height > 0 &&
        Number.isFinite(ev.clientX) &&
        Number.isFinite(ev.clientY)
      ) {
        const cam = getBoardCamera(activeZone.id);
        const [wx, wy] = screenToWorld(
          ev.clientX - rect.left,
          ev.clientY - rect.top,
          cam,
          rect.width,
          rect.height,
        );
        worldX = wx;
        worldY = wy;
      }
      void uploadWhiteboardImageFile(file, { worldX, worldY });
    });

    function announceBoardPan(camera, { isHome = false } = {}) {
      if (!announcer?.announcePolite) return;
      if (isHome) {
        announcer.announcePolite(translate('meeting.boardKeyboardPanResetAnnounce'), {
          dedupeKey: MEETING_WHITEBOARD_ANNOUNCE_KEY,
          forceRepeat: true,
        });
        return;
      }
      if (!camera) return;
      const x = Math.round(
        ((camera.centerX - MEETING_WHITEBOARD_WORLD_MIN) / MEETING_WHITEBOARD_WORLD_SPAN) * 100,
      );
      const y = Math.round(
        ((camera.centerY - MEETING_WHITEBOARD_WORLD_MIN) / MEETING_WHITEBOARD_WORLD_SPAN) * 100,
      );
      announcer.announcePolite(translate('meeting.boardKeyboardPanAnnounce', { x, y }), {
        dedupeKey: MEETING_WHITEBOARD_ANNOUNCE_KEY,
        forceRepeat: true,
      });
    }

    boardKeyboardSurface = createKeyboard2DSurfaceController({
      initialX: 0.5,
      initialY: 0.5,
      panCoarseStep: 0.15,
      panFineStep: 0.03,
      isEnabled: () => {
        const activeZone = getActiveZone();
        if (!activeZone) return false;
        if (boardTool === 'hand') return true;
        return !isSlideLockedByOther(activeZone.id);
      },
      panMode: () => boardTool === 'hand',
      allowActionKey: () => boardTool !== 'select' && boardTool !== 'hand',
      allowEscapeKey: () => Boolean(activeBoardStroke),
      onPan: ({ dx, dy, isHome }) => {
        const activeZone = getActiveZone();
        if (!activeZone) return;
        boardCanvasFocused = true;
        if (isHome) {
          setBoardCamera(activeZone.id, MEETING_WHITEBOARD_DEFAULT_CAMERA, {
            userInitiated: true,
            broadcast: true,
          });
          announceBoardPan(MEETING_WHITEBOARD_DEFAULT_CAMERA, { isHome: true });
          return;
        }
        const cam = getBoardCamera(activeZone.id);
        const zoom = Number.isFinite(cam.zoom) && cam.zoom > 0 ? cam.zoom : 1;
        const nextCamera = setBoardCamera(
          activeZone.id,
          {
            centerX: cam.centerX + dx / zoom,
            centerY: cam.centerY + dy / zoom,
            zoom: cam.zoom,
          },
          { userInitiated: true, broadcast: true },
        );
        if (nextCamera) {
          announceBoardPan(nextCamera, { isHome: false });
        }
      },
      onMove: ({ x, y }) => {
        const activeZone = getActiveZone();
        if (!activeZone || isSlideLockedByOther(activeZone.id)) return;
        boardCanvasFocused = true;
        if (activeBoardStroke && activeBoardStroke.spotId === activeZone.id) {
          const cam = getBoardCamera(activeZone.id);
          const [wx, wy] = screenToWorld(x, y, cam, 1, 1);
          const pts = activeBoardStroke.stroke.points;
          const prev = pts[pts.length - 1];
          if (!prev || prev[0] !== wx || prev[1] !== wy) {
            pts.push([wx, wy]);
            if (pts.length > WHITEBOARD_PREVIEW_MAX_POINTS) {
              activeBoardStroke.stroke.points = compactWhiteboardPreviewPoints(
                pts,
                WHITEBOARD_PREVIEW_MAX_POINTS,
              );
            }
          }
          scheduleBoardPreviewRender();
        } else {
          controller.syncBoardPreview(activeZone.id);
        }
      },
      onAction: ({ x, y }) => {
        const activeZone = getActiveZone();
        if (!activeZone || isSlideLockedByOther(activeZone.id)) return;
        boardCanvasFocused = true;
        if (boardTool === 'pen' || boardTool === 'eraser') {
          if (activeBoardStroke) {
            finishBoardStroke({ submit: true });
            announcer?.announcePolite?.(translate('meeting.boardKeyboardStrokeCommittedAnnounce'), {
              dedupeKey: MEETING_WHITEBOARD_ANNOUNCE_KEY,
              forceRepeat: true,
            });
            return;
          }
          cancelBoardPreviewFrame();
          const rawRect = boardCanvasEl?.getBoundingClientRect?.();
          const rect =
            rawRect && rawRect.width > 0 && rawRect.height > 0
              ? {
                  left: rawRect.left,
                  top: rawRect.top,
                  width: rawRect.width,
                  height: rawRect.height,
                }
              : null;
          const width =
            boardTool === 'eraser'
              ? MEETING_WHITEBOARD_DEFAULT_ERASER_WIDTH
              : MEETING_WHITEBOARD_DEFAULT_PEN_WIDTH;
          const cam = getBoardCamera(activeZone.id);
          const [wx, wy] = screenToWorld(x, y, cam, 1, 1);
          activeBoardStroke = {
            spotId: activeZone.id,
            pageId: getActiveBoardPageId(activeZone.id),
            pointerId: null,
            source: 'keyboard',
            rect,
            stroke: {
              tool: boardTool,
              color: boardColor,
              width,
              points: [[wx, wy]],
            },
          };
          controller.syncBoardPreview(activeZone.id, { rect });
          announcer?.announcePolite?.(translate('meeting.boardKeyboardStrokeStartedAnnounce'), {
            dedupeKey: MEETING_WHITEBOARD_ANNOUNCE_KEY,
            forceRepeat: true,
          });
          return;
        }
        if (WHITEBOARD_ITEM_TOOL_SET.has(boardTool)) {
          const cam = getBoardCamera(activeZone.id);
          const [wx, wy] = screenToWorld(x, y, cam, 1, 1);
          if (boardTool === 'arrow') {
            addBoardItem(activeZone.id, 'arrow', {
              x: wx,
              y: wy,
              x2: Math.min(
                MEETING_WHITEBOARD_WORLD_MAX,
                wx + MEETING_WHITEBOARD_ITEM_DEFAULTS.arrow.dx,
              ),
              y2: wy,
            });
          } else {
            const defaults = MEETING_WHITEBOARD_ITEM_DEFAULTS[boardTool];
            addBoardItem(activeZone.id, boardTool, {
              x: wx - defaults.w / 2,
              y: wy - defaults.h / 2,
            });
          }
        }
      },
      onEscape: () => {
        if (!activeBoardStroke) return;
        finishBoardStroke({ submit: false });
        announcer?.announcePolite?.(translate('meeting.boardKeyboardStrokeCancelledAnnounce'), {
          dedupeKey: MEETING_WHITEBOARD_ANNOUNCE_KEY,
          forceRepeat: true,
        });
      },
    });

    const releaseSpacePan = () => {
      if (!boardSpacePanHeld) return;
      boardSpacePanHeld = false;
      const activeZone = getActiveZone();
      if (activeZone) controller.syncBoard(activeZone.id);
    };
    boardCanvasEl?.addEventListener('focus', () => {
      boardCanvasFocused = true;
      const activeZone = getActiveZone();
      if (activeZone) {
        controller.syncBoardPreview(activeZone.id);
      }
    });
    boardCanvasEl?.addEventListener('blur', () => {
      boardCanvasFocused = false;
      releaseSpacePan();
      const activeZone = getActiveZone();
      if (activeBoardStroke?.source === 'keyboard') {
        finishBoardStroke({ submit: false });
      } else if (activeZone) {
        controller.syncBoardPreview(activeZone.id);
      }
    });
    boardCanvasEl?.addEventListener('keydown', (event) => {
      const activeZone = getActiveZone();
      if (activeZone && !event.ctrlKey && !event.metaKey && !event.altKey) {
        if (event.key === '+' || event.key === '=') {
          event.preventDefault?.();
          event.stopPropagation?.();
          zoomBoardBy(activeZone.id, 1.25);
          return;
        }
        if (event.key === '-' || event.key === '_') {
          event.preventDefault?.();
          event.stopPropagation?.();
          zoomBoardBy(activeZone.id, 1 / 1.25);
          return;
        }
        if (event.key === '0') {
          event.preventDefault?.();
          event.stopPropagation?.();
          setBoardCamera(activeZone.id, MEETING_WHITEBOARD_DEFAULT_CAMERA, {
            userInitiated: true,
            broadcast: true,
          });
          return;
        }
      }
      const result = boardKeyboardSurface.handleKeyDown(event);
      if (activeZone && (event.key === ' ' || event.code === 'Space')) {
        if (!boardSpacePanHeld) {
          boardSpacePanHeld = true;
          controller.syncBoard(activeZone.id);
        }
        if (!result.handled && event.code === 'Space' && !isSlideLockedByOther(activeZone.id)) {
          event.preventDefault?.();
          event.stopPropagation?.();
        }
      }
    });
    boardCanvasEl?.addEventListener('keyup', (event) => {
      if (event.key === ' ' || event.code === 'Space') {
        releaseSpacePan();
      }
    });
    const boardWin =
      resolveDoc(boardCanvasEl, boardBodyEl)?.defaultView ??
      (typeof window !== 'undefined' ? window : null);
    if (boardWin && typeof boardWin.addEventListener === 'function') {
      boardWin.addEventListener('keyup', (event) => {
        if (event.key === ' ' || event.code === 'Space') {
          releaseSpacePan();
        }
      });
      boardWin.addEventListener('blur', releaseSpacePan);
    }
    boardBodyEl?.addEventListener('keydown', (event) => {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      const isSpaceKey = event.code === 'Space' || event.key === ' ';
      if (isSpaceKey) {
        if (isInteractiveDescendantTarget(event.target, boardBodyEl)) {
          return;
        }
        const target = event.target;
        const isMinimapTarget = Boolean(
          boardMinimapCanvasEl &&
            target &&
            (target === boardMinimapCanvasEl ||
              (typeof boardMinimapCanvasEl.contains === 'function' &&
                boardMinimapCanvasEl.contains(target))),
        );
        if (isMinimapTarget) {
          return;
        }
        const isCanvasOrStageTarget =
          !target ||
          target === boardCanvasEl ||
          target === boardStageEl ||
          target === boardBodyEl ||
          target === boardItemsLayerEl;
        if (!isCanvasOrStageTarget) {
          return;
        }
        if (!boardSpacePanHeld) {
          boardSpacePanHeld = true;
          controller.syncBoard(activeZone.id);
        }
        event.preventDefault?.();
        return;
      }
      if (!(event.ctrlKey || event.metaKey)) return;
      if (isSlideLockedByOther(activeZone.id)) return;
      const key = typeof event.key === 'string' ? event.key.toLowerCase() : '';
      if (key === 'z' && !event.shiftKey) {
        event.preventDefault?.();
        event.stopPropagation?.();
        triggerMeetingWhiteboardAction?.(activeZone.id, {
          action: 'undo',
          pageId: getActiveBoardPageId(activeZone.id),
        });
      } else if ((key === 'z' && event.shiftKey) || key === 'y') {
        event.preventDefault?.();
        event.stopPropagation?.();
        triggerMeetingWhiteboardAction?.(activeZone.id, {
          action: 'redo',
          pageId: getActiveBoardPageId(activeZone.id),
        });
      }
    });
    boardBodyEl?.addEventListener('keyup', (event) => {
      if (event.code === 'Space' || event.key === ' ') {
        if (isInteractiveDescendantTarget(event.target, boardBodyEl)) {
          return;
        }
        releaseSpacePan();
      }
    });

    function zoomBoardBy(spotId, factor, anchorClientX = null, anchorClientY = null) {
      if (!spotId) return;
      const cam = getBoardCamera(spotId);
      const nextZoom = Math.min(
        MEETING_WHITEBOARD_MAX_ZOOM,
        Math.max(MEETING_WHITEBOARD_MIN_ZOOM, cam.zoom * factor),
      );
      let nextCenterX = cam.centerX;
      let nextCenterY = cam.centerY;
      const rect = controller.getBoardCanvasRect();
      if (
        rect &&
        rect.width > 0 &&
        rect.height > 0 &&
        Number.isFinite(anchorClientX) &&
        Number.isFinite(anchorClientY)
      ) {
        const sx = anchorClientX - rect.left;
        const sy = anchorClientY - rect.top;
        const [wx, wy] = screenToWorld(sx, sy, cam, rect.width, rect.height);
        nextCenterX = wx - (sx / rect.width - 0.5) / nextZoom;
        nextCenterY = wy - (sy / rect.height - 0.5) / nextZoom;
      }
      setBoardCamera(
        spotId,
        { centerX: nextCenterX, centerY: nextCenterY, zoom: nextZoom },
        { userInitiated: true, broadcast: true },
      );
    }

    boardZoomOutEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      zoomBoardBy(activeZone.id, 1 / 1.25);
    });
    boardZoomInEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      zoomBoardBy(activeZone.id, 1.25);
    });
    boardFitEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      const activePage = getActiveBoardPage(activeZone.id);
      const fitCamera = computeFitWhiteboardCamera(activePage.strokes, activePage.items);
      setBoardCamera(activeZone.id, fitCamera, { userInitiated: true, broadcast: true });
    });
    boardFollowEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      const presenterLock = getMeetingPresenter(activeZone.id);
      if (!presenterLock || isSelfMeetingPresenter(activeZone.id)) {
        if (boardFollowSpots.delete(activeZone.id)) {
          cancelBoardFollowAnimation();
          controller.syncBoard(activeZone.id);
        }
        return;
      }
      if (boardFollowSpots.has(activeZone.id)) {
        boardFollowSpots.delete(activeZone.id);
        cancelBoardFollowAnimation();
        controller.syncBoard(activeZone.id);
      } else {
        boardFollowSpots.add(activeZone.id);
        const stored = boardPresenterViewports.get(activeZone.id);
        const board = getMeetingWhiteboard(activeZone.id);
        const targetPageId =
          stored?.actorId === presenterLock.presenterId && stored?.viewport?.pageId
            ? stored.viewport.pageId
            : board.activePageId;
        if (targetPageId && board.pages?.some((page) => page.id === targetPageId)) {
          if (getActiveBoardPageId(activeZone.id) !== targetPageId) {
            emitLocalBoardCursorHide(activeZone.id);
          }
          localBoardPageIds.set(activeZone.id, targetPageId);
        }
        if (stored?.actorId === presenterLock.presenterId && stored?.viewport) {
          animateBoardCameraTo(activeZone.id, stored.viewport);
        }
        controller.syncBoard(activeZone.id);
      }
    });
    boardCursorsToggleEl?.addEventListener('click', () => {
      boardCursorsVisible = !boardCursorsVisible;
      boardCursorsToggleEl.setAttribute('aria-pressed', String(boardCursorsVisible));
      const activeZone = getActiveZone();
      if (activeZone) {
        controller.syncBoardCursors(activeZone.id);
      }
    });

    function jumpBoardFromMinimapEvent(event, cachedRect = null) {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      const rect = cachedRect ?? boardMinimapCanvasEl?.getBoundingClientRect?.();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      const nx = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
      const ny = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
      const centerX = MEETING_WHITEBOARD_WORLD_MIN + nx * MEETING_WHITEBOARD_WORLD_SPAN;
      const centerY = MEETING_WHITEBOARD_WORLD_MIN + ny * MEETING_WHITEBOARD_WORLD_SPAN;
      const cam = getBoardCamera(activeZone.id);
      setBoardCamera(
        activeZone.id,
        { centerX, centerY, zoom: cam.zoom },
        { userInitiated: true, broadcast: true },
      );
    }

    boardMinimapCanvasEl?.addEventListener('pointerdown', (event) => {
      if (event.button !== undefined && event.button !== 0) return;
      event.preventDefault?.();
      event.stopPropagation?.();
      const rawRect = boardMinimapCanvasEl?.getBoundingClientRect?.();
      if (!rawRect || rawRect.width <= 0 || rawRect.height <= 0) return;
      const rect = {
        left: rawRect.left,
        top: rawRect.top,
        width: rawRect.width,
        height: rawRect.height,
      };
      activeBoardMinimapDrag = { pointerId: event.pointerId ?? null, rect };
      if (event.pointerId !== undefined) {
        try {
          boardMinimapCanvasEl.setPointerCapture?.(event.pointerId);
        } catch {
          // Fake DOM or unsupported capture target.
        }
      }
      jumpBoardFromMinimapEvent(event, rect);
    });
    boardMinimapCanvasEl?.addEventListener('pointermove', (event) => {
      if (!activeBoardMinimapDrag) return;
      if (
        activeBoardMinimapDrag.pointerId !== null &&
        event.pointerId !== undefined &&
        event.pointerId !== activeBoardMinimapDrag.pointerId
      ) {
        return;
      }
      jumpBoardFromMinimapEvent(event, activeBoardMinimapDrag.rect);
    });
    const finishMinimapDrag = () => {
      if (!activeBoardMinimapDrag) return;
      const { pointerId } = activeBoardMinimapDrag;
      activeBoardMinimapDrag = null;
      if (pointerId !== null && pointerId !== undefined) {
        try {
          boardMinimapCanvasEl?.releasePointerCapture?.(pointerId);
        } catch {
          // Ignore capture release errors.
        }
      }
    };
    boardMinimapCanvasEl?.addEventListener('pointerup', finishMinimapDrag);
    boardMinimapCanvasEl?.addEventListener('pointercancel', finishMinimapDrag);
    boardMinimapKeyboardSurface = createKeyboard2DSurfaceController({
      panMode: true,
      panCoarseStep: 0.1,
      panFineStep: 0.02,
      isEnabled: () => Boolean(getActiveZone()),
      allowActionKey: false,
      allowEscapeKey: false,
      onPan: ({ dx, dy, isHome }) => {
        const activeZone = getActiveZone();
        if (!activeZone) return;
        if (isHome) {
          setBoardCamera(activeZone.id, MEETING_WHITEBOARD_DEFAULT_CAMERA, {
            userInitiated: true,
            broadcast: true,
          });
          announceBoardPan(MEETING_WHITEBOARD_DEFAULT_CAMERA, { isHome: true });
          return;
        }
        const cam = getBoardCamera(activeZone.id);
        const nextCamera = setBoardCamera(
          activeZone.id,
          {
            centerX: cam.centerX + dx * MEETING_WHITEBOARD_WORLD_SPAN,
            centerY: cam.centerY + dy * MEETING_WHITEBOARD_WORLD_SPAN,
            zoom: cam.zoom,
          },
          { userInitiated: true, broadcast: true },
        );
        if (nextCamera) {
          announceBoardPan(nextCamera, { isHome: false });
        }
      },
    });
    boardMinimapCanvasEl?.addEventListener('keydown', (event) => {
      boardMinimapKeyboardSurface.handleKeyDown(event);
    });

    function isScrollableBoardEditorTarget(target) {
      if (!target) return false;
      const editor =
        typeof target.closest === 'function'
          ? target.closest('.meeting-board-item-editor')
          : typeof target.className === 'string' &&
              target.className.split(/\s+/).includes('meeting-board-item-editor')
            ? target
            : null;
      if (!editor) return false;
      const scrollHeight = Number(editor.scrollHeight);
      const clientHeight = Number(editor.clientHeight);
      return (
        Number.isFinite(scrollHeight) &&
        Number.isFinite(clientHeight) &&
        scrollHeight > clientHeight + 1
      );
    }

    const wheelTargetEl = boardStageEl ?? boardCanvasEl;
    wheelTargetEl?.addEventListener(
      'wheel',
      (event) => {
        const activeZone = getActiveZone();
        if (!activeZone) return;
        if (isScrollableBoardEditorTarget(event.target)) return;
        event.preventDefault?.();
        const deltaX = Number.isFinite(event.deltaX) ? event.deltaX : 0;
        const deltaY = Number.isFinite(event.deltaY) ? event.deltaY : 0;
        if (event.ctrlKey || event.metaKey) {
          const zoomFactor = Math.exp(-deltaY * 0.0025);
          zoomBoardBy(activeZone.id, zoomFactor, event.clientX, event.clientY);
        } else {
          const rect = controller.getBoardCanvasRect();
          if (!rect || rect.width <= 0 || rect.height <= 0) return;
          const cam = getBoardCamera(activeZone.id);
          setBoardCamera(
            activeZone.id,
            {
              centerX: cam.centerX + deltaX / (rect.width * cam.zoom),
              centerY: cam.centerY + deltaY / (rect.height * cam.zoom),
              zoom: cam.zoom,
            },
            { userInitiated: true, broadcast: true },
          );
        }
      },
      { passive: false },
    );

    function readWorldBoardPoint(event, cachedRect = null, spotId = null) {
      const rect = cachedRect ?? boardCanvasEl?.getBoundingClientRect?.();
      if (!rect || rect.width <= 0 || rect.height <= 0) return null;
      const cam = getBoardCamera(spotId ?? getActiveZone()?.id ?? null);
      return screenToWorld(
        event.clientX - rect.left,
        event.clientY - rect.top,
        cam,
        rect.width,
        rect.height,
      );
    }

    function scheduleBoardPreviewRender() {
      if (!activeBoardStroke) return;
      if (typeof requestAnimationFrameFn !== 'function') {
        controller.syncBoardPreview(activeBoardStroke.spotId, { rect: activeBoardStroke.rect });
        return;
      }
      if (boardPreviewRafId !== null) return;
      boardPreviewRafId = requestAnimationFrameFn(() => {
        boardPreviewRafId = null;
        if (!activeBoardStroke) return;
        controller.syncBoardPreview(activeBoardStroke.spotId, { rect: activeBoardStroke.rect });
      });
    }

    function finishBoardStroke({ submit = true } = {}) {
      cancelBoardPreviewFrame();
      if (!activeBoardStroke) return;
      const { spotId, pageId, stroke, pointerId } = activeBoardStroke;
      activeBoardStroke = null;
      if (pointerId !== null && pointerId !== undefined) {
        try {
          boardCanvasEl?.releasePointerCapture?.(pointerId);
        } catch {
          // Pointer capture may already be released.
        }
      }
      if (submit && spotId && !isSlideLockedByOther(spotId) && stroke.points.length > 0) {
        const sampled = downsampleWhiteboardPoints(
          stroke.points,
          MEETING_WHITEBOARD_MAX_POINTS_PER_STROKE,
        );
        const validated = validateMeetingWhiteboardStroke({
          tool: stroke.tool,
          color: stroke.color,
          width: stroke.width,
          points: sampled,
        });
        if (validated.ok) {
          const strokePageId = pageId ?? getActiveBoardPageId(spotId);
          const clientStrokeId = `cs-${++nextClientStrokeSeq}`;
          const sent = triggerMeetingWhiteboardAction?.(spotId, {
            action: 'stroke',
            pageId: strokePageId,
            clientStrokeId,
            stroke: validated.stroke,
          });
          if (sent === false) {
            boardSyncFeedback.set(spotId, { state: 'offline' });
          } else {
            boardSyncFeedback.delete(spotId);
            const list = pendingBoardStrokes.get(spotId) ?? [];
            list.push({
              clientStrokeId,
              pageId: strokePageId,
              ...validated.stroke,
            });
            pendingBoardStrokes.set(spotId, list);
          }
        }
      }
      controller.syncBoard(spotId);
    }

    function finishBoardPan() {
      if (!activeBoardPan) return;
      const { spotId, pointerId } = activeBoardPan;
      activeBoardPan = null;
      if (pointerId !== null && pointerId !== undefined) {
        try {
          boardCanvasEl?.releasePointerCapture?.(pointerId);
        } catch {
          // Ignore capture release errors.
        }
      }
      controller.syncBoard(spotId);
    }

    boardCanvasEl?.addEventListener('pointerdown', (event) => {
      const activeZone = getActiveZone();
      if (!activeZone) return;

      if (event.pointerType === 'touch' && event.pointerId !== undefined) {
        activeBoardTouchPoints.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (activeBoardTouchPoints.size === 2) {
          finishBoardStroke({ submit: false });
          activeBoardArrow = null;
          activeBoardPan = null;
          const pts = [...activeBoardTouchPoints.values()];
          lastBoardPinchState = {
            dist: Math.max(1, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)),
            midX: (pts[0].x + pts[1].x) / 2,
            midY: (pts[0].y + pts[1].y) / 2,
          };
          event.preventDefault?.();
          return;
        }
      }

      const isMiddleClick = event.button === 1;
      const isPanAction =
        isMiddleClick ||
        ((event.button === undefined || event.button === 0) &&
          (boardTool === 'hand' || boardSpacePanHeld));

      if (isPanAction) {
        const rawRect = controller.getBoardCanvasRect();
        if (!rawRect || rawRect.width <= 0 || rawRect.height <= 0) return;
        if (activeBoardStroke?.source === 'keyboard') {
          finishBoardStroke({ submit: false });
        }
        event.preventDefault?.();
        if (event.pointerId !== undefined) {
          try {
            boardCanvasEl.setPointerCapture?.(event.pointerId);
          } catch {
            // Fake DOM or unsupported capture target.
          }
        }
        const cam = getBoardCamera(activeZone.id);
        activeBoardPan = {
          spotId: activeZone.id,
          pointerId: event.pointerId ?? null,
          startClientX: event.clientX,
          startClientY: event.clientY,
          origCenterX: cam.centerX,
          origCenterY: cam.centerY,
          zoom: cam.zoom,
          width: rawRect.width,
          height: rawRect.height,
        };
        controller.syncBoard(activeZone.id);
        return;
      }

      if (event.button !== undefined && event.button !== 0) return;
      if (isSlideLockedByOther(activeZone.id)) return;
      if (boardTool === 'select') {
        if (selectedBoardItemId !== null || editingBoardItemId !== null) {
          selectedBoardItemId = null;
          editingBoardItemId = null;
          controller.syncBoard(activeZone.id);
        }
        return;
      }
      const rawRect = boardCanvasEl?.getBoundingClientRect?.();
      if (!rawRect || rawRect.width <= 0 || rawRect.height <= 0) return;
      const rect = {
        left: rawRect.left,
        top: rawRect.top,
        width: rawRect.width,
        height: rawRect.height,
      };
      const pt = readWorldBoardPoint(event, rect, activeZone.id);
      if (!pt) return;
      event.preventDefault?.();

      if (
        boardTool === 'sticky' ||
        boardTool === 'text' ||
        boardTool === 'rect' ||
        boardTool === 'circle'
      ) {
        const defaults = MEETING_WHITEBOARD_ITEM_DEFAULTS[boardTool];
        addBoardItem(activeZone.id, boardTool, {
          x: pt[0] - defaults.w / 2,
          y: pt[1] - defaults.h / 2,
        });
        return;
      }
      if (boardTool === 'arrow') {
        activeBoardArrow = {
          spotId: activeZone.id,
          pointerId: event.pointerId ?? null,
          rect,
          start: pt,
          end: pt,
        };
        return;
      }

      cancelBoardPreviewFrame();
      if (event.pointerId !== undefined) {
        try {
          boardCanvasEl.setPointerCapture?.(event.pointerId);
        } catch {
          // Fake DOM or unsupported capture target.
        }
      }
      const width =
        boardTool === 'eraser'
          ? MEETING_WHITEBOARD_DEFAULT_ERASER_WIDTH
          : MEETING_WHITEBOARD_DEFAULT_PEN_WIDTH;
      activeBoardStroke = {
        spotId: activeZone.id,
        pageId: getActiveBoardPageId(activeZone.id),
        pointerId: event.pointerId ?? null,
        rect,
        stroke: {
          tool: boardTool,
          color: boardColor,
          width,
          points: [pt],
        },
      };
      controller.syncBoardPreview(activeZone.id, { rect });
    });
    boardCanvasEl?.addEventListener('pointermove', (event) => {
      if (
        event.pointerType === 'touch' &&
        event.pointerId !== undefined &&
        activeBoardTouchPoints.has(event.pointerId)
      ) {
        activeBoardTouchPoints.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (activeBoardTouchPoints.size === 2 && lastBoardPinchState) {
          const activeZone = getActiveZone();
          const rect = controller.getBoardCanvasRect();
          if (activeZone && rect && rect.width > 0 && rect.height > 0) {
            const pts = [...activeBoardTouchPoints.values()];
            const dist = Math.max(1, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
            const midX = (pts[0].x + pts[1].x) / 2;
            const midY = (pts[0].y + pts[1].y) / 2;
            const ratio = dist / lastBoardPinchState.dist;
            const cam = getBoardCamera(activeZone.id);
            const nextZoom = Math.min(
              MEETING_WHITEBOARD_MAX_ZOOM,
              Math.max(MEETING_WHITEBOARD_MIN_ZOOM, cam.zoom * ratio),
            );
            const dx = (midX - lastBoardPinchState.midX) / (rect.width * nextZoom);
            const dy = (midY - lastBoardPinchState.midY) / (rect.height * nextZoom);
            lastBoardPinchState = { dist, midX, midY };
            setBoardCamera(
              activeZone.id,
              {
                centerX: cam.centerX - dx,
                centerY: cam.centerY - dy,
                zoom: nextZoom,
              },
              { userInitiated: true, broadcast: true },
            );
          }
          return;
        }
      }

      if (activeBoardPan) {
        if (
          activeBoardPan.pointerId !== null &&
          event.pointerId !== undefined &&
          event.pointerId !== activeBoardPan.pointerId
        ) {
          return;
        }
        const dx =
          (event.clientX - activeBoardPan.startClientX) /
          (activeBoardPan.width * activeBoardPan.zoom);
        const dy =
          (event.clientY - activeBoardPan.startClientY) /
          (activeBoardPan.height * activeBoardPan.zoom);
        setBoardCamera(
          activeBoardPan.spotId,
          {
            centerX: activeBoardPan.origCenterX - dx,
            centerY: activeBoardPan.origCenterY - dy,
            zoom: activeBoardPan.zoom,
          },
          { userInitiated: true, broadcast: true },
        );
        return;
      }

      if (activeBoardArrow) {
        const pt = readWorldBoardPoint(event, activeBoardArrow.rect, activeBoardArrow.spotId);
        if (pt) activeBoardArrow.end = pt;
        return;
      }
      if (!activeBoardStroke) return;
      if (
        activeBoardStroke.pointerId !== null &&
        event.pointerId !== undefined &&
        event.pointerId !== activeBoardStroke.pointerId
      ) {
        return;
      }
      const pt = readWorldBoardPoint(event, activeBoardStroke.rect, activeBoardStroke.spotId);
      if (!pt) return;
      const pts = activeBoardStroke.stroke.points;
      const prev = pts[pts.length - 1];
      const minStep = 0.004 / Math.max(0.25, getBoardCamera(activeBoardStroke.spotId).zoom);
      if (prev && Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) < minStep) return;
      pts.push(pt);
      if (pts.length > WHITEBOARD_PREVIEW_MAX_POINTS) {
        activeBoardStroke.stroke.points = compactWhiteboardPreviewPoints(
          pts,
          WHITEBOARD_PREVIEW_MAX_POINTS,
        );
      }
      scheduleBoardPreviewRender();
    });
    boardCanvasEl?.addEventListener('pointerup', (event) => {
      if (event.pointerId !== undefined && activeBoardTouchPoints.has(event.pointerId)) {
        activeBoardTouchPoints.delete(event.pointerId);
        if (activeBoardTouchPoints.size < 2) lastBoardPinchState = null;
      }
      if (activeBoardPan) {
        finishBoardPan();
        return;
      }
      if (activeBoardArrow) {
        const arrow = activeBoardArrow;
        activeBoardArrow = null;
        const endPt = readWorldBoardPoint(event, arrow.rect, arrow.spotId) ?? arrow.end;
        const dist = Math.hypot(endPt[0] - arrow.start[0], endPt[1] - arrow.start[1]);
        const x2 =
          dist < 0.02
            ? Math.min(
                MEETING_WHITEBOARD_WORLD_MAX,
                arrow.start[0] + MEETING_WHITEBOARD_ITEM_DEFAULTS.arrow.dx,
              )
            : endPt[0];
        const y2 = dist < 0.02 ? arrow.start[1] : endPt[1];
        addBoardItem(arrow.spotId, 'arrow', {
          x: arrow.start[0],
          y: arrow.start[1],
          x2,
          y2,
        });
        return;
      }
      finishBoardStroke({ submit: true });
    });
    boardCanvasEl?.addEventListener('pointercancel', (event) => {
      if (event?.pointerId !== undefined) {
        activeBoardTouchPoints.delete(event.pointerId);
        if (activeBoardTouchPoints.size < 2) lastBoardPinchState = null;
      }
      finishBoardPan();
      activeBoardArrow = null;
      finishBoardStroke({ submit: false });
    });

    boardStageEl?.addEventListener('pointermove', (event) => {
      const activeZone = getActiveZone();
      if (!activeZone || !controller.isBoardExpanded?.()) return;
      const target = event?.target ?? null;
      if (
        target?.closest?.('#meeting-board-viewport-controls') ||
        target?.closest?.('#meeting-board-minimap')
      ) {
        emitLocalBoardCursorHide(activeZone.id);
        return;
      }
      const rect = controller.getBoardCanvasRect() ?? controller.getBoardStageRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      const pt = readWorldBoardPoint(event, rect, activeZone.id);
      if (!pt) return;
      const pageId = getActiveBoardPageId(activeZone.id);
      emitLocalBoardCursorMove(activeZone.id, pt[0], pt[1], pageId);
    });
    boardStageEl?.addEventListener('pointerleave', () => {
      const activeZone = getActiveZone();
      emitLocalBoardCursorHide(activeZone?.id ?? activeLocalBoardCursorSpotId);
    });
  }

  wireListeners();

  function hydrateWelcome(rawWhiteboards) {
    hydrateMeetingMap(meetingWhiteboards, rawWhiteboards, normalizeMeetingWhiteboard);
  }

  function applyPacket(packet, { allowFeedback = true } = {}) {
    const self = getSelf?.() ?? null;
    const others = getOthers?.() ?? null;
    const blockedPeers = getBlockedPeers?.() ?? null;
    const quietMode = Boolean(getQuietMode?.());
    const packetShowToast = allowFeedback ? showToast : null;
    const packetAnnouncer = allowFeedback ? announcer : null;
    switch (packet.type) {
      case 'meeting_whiteboard':
        if (packet.action === 'rejected') {
          const spotId =
            typeof packet.spotId === 'string' && packet.spotId
              ? packet.spotId
              : (getActiveZone()?.id ?? null);
          if (!spotId) return false;
          const clientStrokeId =
            typeof packet.clientStrokeId === 'string' && packet.clientStrokeId
              ? packet.clientStrokeId
              : null;
          if (clientStrokeId) {
            const list = pendingBoardStrokes.get(spotId);
            if (list) {
              const idx = list.findIndex((entry) => entry.clientStrokeId === clientStrokeId);
              if (idx !== -1) list.splice(idx, 1);
              if (list.length === 0) pendingBoardStrokes.delete(spotId);
            }
          } else if (packet.reason === 'locked' || packet.reason === 'out_of_range') {
            pendingBoardStrokes.delete(spotId);
          }
          const reason =
            typeof packet.reason === 'string' && packet.reason ? packet.reason : 'invalid';
          boardSyncFeedback.set(spotId, { state: 'rejected', reason });
          if (reason === 'page_limit') {
            dispatchMeetingToast(
              translate('meeting.boardLabel'),
              translate('meeting.boardTemplatePageLimitToast'),
              MEETING_WHITEBOARD_ANNOUNCE_KEY,
              { showToast: packetShowToast, announcer: packetAnnouncer },
            );
          } else if (reason === 'item_limit') {
            dispatchMeetingToast(
              translate('meeting.boardLabel'),
              translate('meeting.boardTemplateItemLimitToast'),
              MEETING_WHITEBOARD_ANNOUNCE_KEY,
              { showToast: packetShowToast, announcer: packetAnnouncer },
            );
          }
          controller.syncBoard(spotId);
          return true;
        }
        return applyMeetingWhiteboardPacket(packet, {
          spots: meetingSpots,
          self,
          others,
          blockedPeers,
          quietMode,
          meetingWhiteboards,
          pendingWhiteboardSyncs,
          showToast: packetShowToast,
          announcer: packetAnnouncer,
          onWhiteboardUpdated: (board, spot, action, meta) => {
            const packetPageId =
              (typeof meta?.packet?.pageId === 'string' && meta.packet.pageId.trim()) ||
              board.activePageId;
            const historyKey = getBoardHistoryKey(spot.id, packetPageId);
            if (action === 'stroke' && typeof meta?.packet?.clientStrokeId === 'string') {
              const list = pendingBoardStrokes.get(spot.id);
              if (list) {
                const idx = list.findIndex(
                  (entry) => entry.clientStrokeId === meta.packet.clientStrokeId,
                );
                if (idx !== -1) list.splice(idx, 1);
                if (list.length === 0) pendingBoardStrokes.delete(spot.id);
              }
            }
            if (action === 'sync') {
              pendingBoardStrokes.delete(spot.id);
              boardSyncFeedback.delete(spot.id);
            } else if (action === 'clear' || action === 'page_delete') {
              const list = pendingBoardStrokes.get(spot.id);
              if (list) {
                const remaining = list.filter(
                  (entry) => entry.pageId && entry.pageId !== packetPageId,
                );
                if (remaining.length > 0) {
                  pendingBoardStrokes.set(spot.id, remaining);
                } else {
                  pendingBoardStrokes.delete(spot.id);
                }
              }
              boardSyncFeedback.delete(spot.id);
            } else if (meta?.isSelfActor) {
              boardSyncFeedback.delete(spot.id);
            }
            if (action === 'clear') {
              boardHistoryState.set(historyKey, { canUndo: false, canRedo: false });
              if (getActiveBoardPageId(spot.id) === packetPageId) {
                selectedBoardItemId = null;
                editingBoardItemId = null;
              }
            } else if (action === 'page_delete') {
              boardHistoryState.delete(historyKey);
              if (renamingBoardPageId === packetPageId) {
                renamingBoardPageId = null;
              }
              const currentLocal = localBoardPageIds.get(spot.id);
              if (
                !currentLocal ||
                currentLocal === packetPageId ||
                !board.pages?.some((page) => page.id === currentLocal)
              ) {
                localBoardPageIds.set(spot.id, board.activePageId);
              }
            } else if (action === 'page_add') {
              if (meta?.isSelfActor || isSlideLockedByOther(spot.id)) {
                localBoardPageIds.set(spot.id, board.activePageId);
                selectedBoardItemId = null;
                editingBoardItemId = null;
              }
            } else if (action === 'template_apply') {
              if (
                meta?.packet?.targetMode === 'new_page' &&
                (meta?.isSelfActor || isSlideLockedByOther(spot.id))
              ) {
                localBoardPageIds.set(spot.id, board.activePageId);
                selectedBoardItemId = null;
                editingBoardItemId = null;
              }
              if (meta?.isSelfActor) {
                const nextCanUndo =
                  typeof meta.packet?.actorCanUndo === 'boolean' ? meta.packet.actorCanUndo : true;
                const nextCanRedo =
                  typeof meta.packet?.actorCanRedo === 'boolean' ? meta.packet.actorCanRedo : false;
                boardHistoryState.set(historyKey, { canUndo: nextCanUndo, canRedo: nextCanRedo });
                const template = getMeetingWhiteboardTemplate(meta.packet?.templateId);
                const templateTitle = template
                  ? translate(template.labelKey) || template.defaultTitle
                  : '';
                if (templateTitle) {
                  dispatchMeetingToast(
                    translate('meeting.boardLabel'),
                    translate('meeting.boardTemplateAddedToast', { title: templateTitle }),
                    MEETING_WHITEBOARD_ANNOUNCE_KEY,
                    { showToast: packetShowToast, announcer: packetAnnouncer },
                  );
                }
              }
            } else if (action === 'page_select') {
              if (
                meta?.isSelfActor ||
                (isSlideLockedByOther(spot.id) &&
                  (boardFollowSpots.has(spot.id) || !localBoardPageIds.has(spot.id)))
              ) {
                localBoardPageIds.set(spot.id, board.activePageId);
                selectedBoardItemId = null;
                editingBoardItemId = null;
              }
            } else if (action === 'sync') {
              const currentLocal = localBoardPageIds.get(spot.id);
              if (
                isSlideLockedByOther(spot.id) ||
                !currentLocal ||
                !board.pages?.some((page) => page.id === currentLocal)
              ) {
                localBoardPageIds.set(spot.id, board.activePageId);
              }
            } else if (meta?.isSelfActor && action !== 'page_rename') {
              const prev = boardHistoryState.get(historyKey) ?? { canUndo: false, canRedo: false };
              const nextCanUndo =
                typeof meta.packet?.actorCanUndo === 'boolean'
                  ? meta.packet.actorCanUndo
                  : action === 'undo'
                    ? prev.canUndo
                    : true;
              const nextCanRedo =
                typeof meta.packet?.actorCanRedo === 'boolean'
                  ? meta.packet.actorCanRedo
                  : action === 'undo';
              boardHistoryState.set(historyKey, { canUndo: nextCanUndo, canRedo: nextCanRedo });
              if (
                action === 'item_add' &&
                pendingSelectNextAddedItem &&
                pendingSelectNextAddedItem.spotId === spot.id &&
                (!pendingSelectNextAddedItem.pageId ||
                  pendingSelectNextAddedItem.pageId === packetPageId) &&
                meta.packet?.item?.id
              ) {
                selectedBoardItemId = meta.packet.item.id;
                editingBoardItemId = pendingSelectNextAddedItem.editText
                  ? meta.packet.item.id
                  : null;
                pendingSelectNextAddedItem = null;
              }
            }
            const activePage = getActiveBoardPage(spot.id);
            if (
              selectedBoardItemId &&
              !activePage.items?.some((entry) => entry.id === selectedBoardItemId)
            ) {
              selectedBoardItemId = null;
              editingBoardItemId = null;
            }
            controller.syncBoard(spot.id);
          },
          onWhiteboardViewportSync: (spot, viewport, meta) => {
            if (meta?.isSelfActor) return;
            const presenterLock = getMeetingPresenter(spot.id);
            if (!presenterLock || !meta?.actorId || presenterLock.presenterId !== meta.actorId) {
              return;
            }
            boardPresenterViewports.set(spot.id, {
              viewport,
              actorId: meta.actorId,
              actorName: meta.actorName || presenterLock.presenterName || '',
            });
            if (boardFollowSpots.has(spot.id)) {
              if (viewport.pageId) {
                const board = getMeetingWhiteboard(spot.id);
                if (board.pages?.some((page) => page.id === viewport.pageId)) {
                  localBoardPageIds.set(spot.id, viewport.pageId);
                }
              }
              animateBoardCameraTo(spot.id, viewport);
            }
            controller.syncBoard(spot.id);
          },
          onWhiteboardCursor: (spot, cursorEvent) => {
            if (!spot || !cursorEvent?.actorId) return;
            let spotMap = boardRemoteCursors.get(spot.id);
            if (cursorEvent.action === 'cursor_hide') {
              if (!spotMap?.delete(cursorEvent.actorId)) return;
              if (spotMap.size === 0) {
                boardRemoteCursors.delete(spot.id);
                if (!hasAnyRemoteBoardCursors()) {
                  stopBoardCursorExpiryTimer();
                }
              }
              controller.syncBoardCursors(spot.id);
              return;
            }
            if (!spotMap) {
              spotMap = new Map();
              boardRemoteCursors.set(spot.id, spotMap);
            }
            spotMap.set(cursorEvent.actorId, {
              actorId: cursorEvent.actorId,
              actorName: cursorEvent.actorName || '',
              x: cursorEvent.x,
              y: cursorEvent.y,
              pageId: cursorEvent.pageId,
              updatedAt: nowFn(),
            });
            ensureBoardCursorExpiryTimer();
            controller.syncBoardCursors(spot.id);
          },
          t: translate,
        });
      default:
        return false;
    }
  }

  function onPresentersHydrated() {
    for (const spotId of [...boardFollowSpots]) {
      if (!getMeetingPresenter(spotId) || isSelfMeetingPresenter(spotId)) {
        boardFollowSpots.delete(spotId);
        if (boardFollowTarget?.spotId === spotId) {
          cancelBoardFollowAnimation();
        }
      }
    }
    for (const [spotId, stored] of [...boardPresenterViewports]) {
      const lock = getMeetingPresenter(spotId);
      if (!lock || stored?.actorId !== lock.presenterId) {
        boardPresenterViewports.delete(spotId);
      }
    }
  }

  function onPresenterUpdated(lock, spot, { packetAnnouncer = null } = {}) {
    const wasFollowing = boardFollowSpots.has(spot.id);
    const storedViewport = boardPresenterViewports.get(spot.id);
    if (!lock) {
      boardFollowSpots.delete(spot.id);
      boardPresenterViewports.delete(spot.id);
      if (boardFollowTarget?.spotId === spot.id) {
        cancelBoardFollowAnimation();
      }
      if (pendingViewportSyncSpotId === spot.id) {
        cancelPendingViewportSync();
      }
      if (wasFollowing) {
        packetAnnouncer?.announcePolite?.(translate('meeting.boardFollowReleasedAnnounce'), {
          dedupeKey: MEETING_WHITEBOARD_ANNOUNCE_KEY,
          forceRepeat: true,
        });
      }
    } else if (isSelfMeetingPresenter(spot.id)) {
      boardFollowSpots.delete(spot.id);
      boardPresenterViewports.delete(spot.id);
      if (boardFollowTarget?.spotId === spot.id) {
        cancelBoardFollowAnimation();
      }
    } else if (storedViewport && storedViewport.actorId !== lock.presenterId) {
      boardPresenterViewports.delete(spot.id);
    }
    if (isSlideLockedByOther(spot.id)) {
      renamingBoardPageId = null;
      localBoardPageIds.delete(spot.id);
      if (activeBoardStroke?.spotId === spot.id) {
        clearActiveBoardStroke();
      }
      pendingBoardStrokes.delete(spot.id);
    } else if (isSelfMeetingPresenter(spot.id)) {
      const localPageId = localBoardPageIds.get(spot.id);
      const board = getMeetingWhiteboard(spot.id);
      if (
        localPageId &&
        localPageId !== board.activePageId &&
        board.pages?.some((page) => page.id === localPageId)
      ) {
        triggerMeetingWhiteboardAction?.(spot.id, {
          action: 'page_select',
          pageId: localPageId,
        });
      }
    }
  }

  function handlePeerBlocked(peerId) {
    if (!peerId) return;
    let boardCursorRemoved = false;
    for (const [spotId, spotMap] of boardRemoteCursors.entries()) {
      if (spotMap.delete(peerId)) {
        boardCursorRemoved = true;
        if (spotMap.size === 0) boardRemoteCursors.delete(spotId);
      }
    }
    if (boardCursorRemoved) {
      if (!hasAnyRemoteBoardCursors()) stopBoardCursorExpiryTimer();
      controller.syncBoardCursors();
    }
  }

  function onZoneExit(prevZoneId) {
    renamingBoardPageId = null;
    cancelBoardCameraFrame();
    clearBoardPanState();
    if (prevZoneId) {
      emitLocalBoardCursorHide(prevZoneId);
      if (activeBoardStroke?.spotId === prevZoneId) {
        clearActiveBoardStroke();
      }
    }
  }

  function onCollapsePanels() {
    renamingBoardPageId = null;
    cancelBoardCameraFrame();
    clearBoardPanState();
    clearActiveBoardStroke();
    emitLocalBoardCursorHide();
  }

  function reset() {
    cancelBoardFollowAnimation();
    cancelBoardCameraFrame();
    cancelPendingViewportSync();
    cancelPendingBoardCursorEmit();
    stopBoardCursorExpiryTimer();
    boardRemoteCursors.clear();
    activeLocalBoardCursorSpotId = null;
    lastBoardCursorSentAt = -Infinity;
    clearBoardPanState();
    clearActiveBoardStroke();
    lastViewportSyncSentAt = -Infinity;
    boardCanvasFocused = false;
    boardKeyboardSurface?.reset?.();
    boardMinimapKeyboardSurface?.reset?.();
    meetingWhiteboards.clear();
    pendingWhiteboardSyncs.clear();
    pendingBoardStrokes.clear();
    boardSyncFeedback.clear();
    boardHistoryState.clear();
    localBoardPageIds.clear();
    boardCameras.clear();
    boardFollowSpots.clear();
    boardPresenterViewports.clear();
    activeBoardTouchPoints.clear();
    lastBoardPinchState = null;
    activeBoardPan = null;
    activeBoardMinimapDrag = null;
    boardSpacePanHeld = false;
    selectedBoardItemId = null;
    editingBoardItemId = null;
    renamingBoardPageId = null;
    pendingSelectNextAddedItem = null;
    activeBoardArrow = null;
  }

  return {
    hudController,
    hydrateWelcome,
    applyPacket,
    onPresentersHydrated,
    onPresenterUpdated,
    handlePeerBlocked,
    onZoneExit,
    onCollapsePanels,
    getCamera: getBoardCamera,
    setCamera: setBoardCamera,
    reset,
  };
}
