import { MEETING_WHITEBOARD_COLORS } from '../../shared/meeting.js';

const SLIDE_IDS = [
  'meeting-slide-reader',
  'meeting-slide-toggle',
  'meeting-slide-body',
  'meeting-slide-counter',
  'meeting-slide-summary-title',
  'meeting-slide-title',
  'meeting-slide-subtitle',
  'meeting-slide-bullets',
  'meeting-slide-footer',
  'meeting-slide-prev',
  'meeting-slide-next',
  'meeting-slide-presenter-badge',
  'meeting-slide-lock-toggle',
];

const POINTER_IDS = [
  'meeting-slide-pointer-toggle',
  'meeting-slide-pointer-overlay',
  'meeting-slide-pointer-cursor',
  'meeting-slide-pointer-label',
];

const TIMER_IDS = [
  'meeting-timer-toggle',
  'meeting-timer-body',
  'meeting-timer-display',
  'meeting-timer-status',
  'meeting-timer-start',
  'meeting-timer-pause',
  'meeting-timer-reset',
  'meeting-timer-custom-min',
  'meeting-timer-custom-sec',
];

const POLL_IDS = [
  'meeting-poll-toggle',
  'meeting-poll-body',
  'meeting-poll-summary',
  'meeting-poll-active',
  'meeting-poll-question',
  'meeting-poll-status-badge',
  'meeting-poll-meta',
  'meeting-poll-options',
  'meeting-poll-close',
  'meeting-poll-clear',
  'meeting-poll-new',
  'meeting-poll-form',
  'meeting-poll-question-input',
  'meeting-poll-add-option',
  'meeting-poll-cancel',
  'meeting-poll-error',
];

const NOTES_IDS = [
  'meeting-notes-toggle',
  'meeting-notes-body',
  'meeting-notes-summary',
  'meeting-notes-meta',
  'meeting-notes-save-state',
  'meeting-notes-lock-notice',
  'meeting-notes-title-input',
  'meeting-notes-body-input',
  'meeting-notes-save',
  'meeting-notes-copy',
  'meeting-notes-clear',
];

const NOTES_CONFLICT_IDS = [
  'meeting-notes-conflict-banner',
  'meeting-notes-conflict-text',
  'meeting-notes-load-latest',
];

const BOARD_BASE_IDS = [
  'meeting-board-toggle',
  'meeting-board-body',
  'meeting-board-summary',
  'meeting-board-lock-notice',
  'meeting-board-tool-pen',
  'meeting-board-tool-eraser',
  'meeting-board-undo',
  'meeting-board-clear',
  'meeting-board-export',
  'meeting-board-status',
];

const BOARD_CONFIRM_IDS = [
  'meeting-board-clear-confirm',
  'meeting-board-clear-confirm-btn',
  'meeting-board-clear-cancel',
  'meeting-board-pages-bar',
  'meeting-board-pages-tabs',
  'meeting-board-page-actions',
  'meeting-board-page-rename',
  'meeting-board-page-rename-input',
  'meeting-board-page-delete',
  'meeting-board-pages-count',
  'meeting-board-page-add',
  'meeting-board-page-delete-confirm',
  'meeting-board-page-delete-confirm-label',
  'meeting-board-page-delete-confirm-btn',
  'meeting-board-page-delete-cancel',
];

const BOARD_ITEMS_IDS = [
  'meeting-board-tool-select',
  'meeting-board-tool-sticky',
  'meeting-board-tool-text',
  'meeting-board-tool-rect',
  'meeting-board-tool-circle',
  'meeting-board-tool-arrow',
  'meeting-board-tool-image',
  'meeting-board-image-input',
  'meeting-board-add-center',
  'meeting-board-redo',
  'meeting-board-images-layer',
  'meeting-board-items-layer',
];

const BOARD_VIEWPORT_IDS = [
  'meeting-board-stage',
  'meeting-board-cursors-layer',
  'meeting-board-tool-hand',
  'meeting-board-zoom-out',
  'meeting-board-zoom-label',
  'meeting-board-zoom-in',
  'meeting-board-fit',
  'meeting-board-follow',
  'meeting-board-cursors-toggle',
];

const BOARD_MINIMAP_IDS = [
  'meeting-board-viewport-controls',
  'meeting-board-minimap',
  'meeting-board-hint',
];

const PRESETS = {
  'whiteboard-pointer': {
    ids: [
      ...SLIDE_IDS,
      ...POINTER_IDS,
      ...TIMER_IDS,
      ...POLL_IDS,
      ...NOTES_IDS,
      ...BOARD_BASE_IDS,
      ...BOARD_CONFIRM_IDS,
    ],
    withBoardCanvas: true,
    includeCompositeOp: true,
    trackAnchors: true,
    withBoardSwatches: true,
    hiddenIds: [
      'meeting-slide-reader',
      'meeting-slide-body',
      'meeting-timer-body',
      'meeting-poll-body',
      'meeting-notes-body',
      'meeting-board-body',
      'meeting-slide-pointer-overlay',
      'meeting-board-clear-confirm',
      'meeting-board-page-delete-confirm',
      'meeting-board-page-rename-input',
      'meeting-board-page-delete',
    ],
  },
  'whiteboard-items': {
    ids: ['meeting-slide-reader', ...BOARD_BASE_IDS, ...BOARD_ITEMS_IDS],
    withBoardCanvas: true,
    includeCompositeOp: false,
    trackCanvases: true,
    withFakeWindow: true,
    withCreateElementNS: true,
    withBoardSwatches: true,
    hiddenIds: ['meeting-slide-reader', 'meeting-board-body'],
  },
  'whiteboard-canvas': {
    ids: [
      'meeting-slide-reader',
      ...BOARD_BASE_IDS,
      ...BOARD_ITEMS_IDS,
      ...BOARD_VIEWPORT_IDS,
      ...BOARD_MINIMAP_IDS,
      'meeting-board-pages-tabs',
      'meeting-board-pages-count',
    ],
    withBoardCanvas: true,
    withBoardMinimapCanvas: true,
    includeCompositeOp: false,
    trackCanvases: true,
    withFakeWindow: true,
    withCreateElementNS: true,
    withBoardSwatches: true,
    hiddenIds: ['meeting-slide-reader', 'meeting-board-body'],
  },
  'whiteboard-pages-zoom': {
    ids: [
      'hud',
      'meeting-slide-reader',
      'meeting-slide-toggle',
      'meeting-slide-body',
      ...BOARD_BASE_IDS,
      ...BOARD_ITEMS_IDS,
      ...BOARD_VIEWPORT_IDS,
      'meeting-board-pages-bar',
      'meeting-board-pages-tabs',
      'meeting-board-pages-count',
      'meeting-board-page-add',
    ],
    withBoardCanvas: true,
    withBoardMinimapCanvas: true,
    includeCompositeOp: false,
    trackCanvases: true,
    trackAnchors: true,
    withCreateElementNS: true,
    hiddenIds: [],
  },
  'whiteboard-confirm-ack': {
    ids: [
      'meeting-slide-reader',
      'meeting-slide-toggle',
      'meeting-slide-body',
      ...BOARD_BASE_IDS,
      'meeting-board-redo',
      ...BOARD_CONFIRM_IDS,
    ],
    withBoardCanvas: true,
    includeCompositeOp: false,
    wireConfirmWrap: true,
    hiddenIds: [
      'meeting-board-clear-confirm',
      'meeting-board-page-delete-confirm',
      'meeting-board-page-rename-input',
      'meeting-board-page-delete',
    ],
  },
  'polls-timer': {
    ids: [...SLIDE_IDS, ...TIMER_IDS, ...POLL_IDS, ...NOTES_IDS],
    withPollOptionRows: true,
    hiddenIds: ['meeting-poll-error'],
  },
  notes: {
    ids: [...SLIDE_IDS, ...TIMER_IDS, ...POLL_IDS, ...NOTES_IDS, ...NOTES_CONFLICT_IDS],
    hiddenIds: [
      'meeting-slide-reader',
      'meeting-slide-body',
      'meeting-timer-body',
      'meeting-poll-body',
      'meeting-notes-body',
      'meeting-notes-conflict-banner',
    ],
  },
  'lazy-runtime': {
    ids: [...SLIDE_IDS, ...TIMER_IDS, ...POLL_IDS],
    hiddenIds: [
      'meeting-slide-reader',
      'meeting-slide-body',
      'meeting-timer-body',
      'meeting-poll-body',
    ],
  },
};

export function createFakeCanvasContext(options = {}) {
  const { includeCompositeOp = false } = options ?? {};
  const calls = [];
  return {
    calls,
    lineCap: '',
    lineJoin: '',
    lineWidth: 1,
    font: '',
    textAlign: '',
    textBaseline: '',
    globalCompositeOperation: 'source-over',
    strokeStyle: '',
    fillStyle: '',
    save() {
      calls.push(['save']);
    },
    restore() {
      calls.push(['restore']);
    },
    translate(x, y) {
      calls.push(['translate', x, y]);
    },
    scale(x, y) {
      calls.push(['scale', x, y]);
    },
    clearRect(x, y, w, h) {
      calls.push(['clearRect', x, y, w, h]);
    },
    fillRect(x, y, w, h) {
      calls.push(['fillRect', x, y, w, h]);
    },
    strokeRect(x, y, w, h) {
      calls.push(['strokeRect', x, y, w, h]);
    },
    beginPath() {
      calls.push(['beginPath']);
    },
    closePath() {
      calls.push(['closePath']);
    },
    moveTo(x, y) {
      calls.push(['moveTo', x, y]);
    },
    lineTo(x, y) {
      calls.push(['lineTo', x, y]);
    },
    quadraticCurveTo(cpx, cpy, x, y) {
      calls.push(['quadraticCurveTo', cpx, cpy, x, y]);
    },
    arc(x, y, r) {
      calls.push(['arc', x, y, r]);
    },
    ellipse(x, y, rx, ry) {
      calls.push(['ellipse', x, y, rx, ry]);
    },
    stroke() {
      if (includeCompositeOp) {
        calls.push(['stroke', this.globalCompositeOperation, this.strokeStyle, this.lineWidth]);
      } else {
        calls.push(['stroke', this.strokeStyle, this.lineWidth]);
      }
    },
    fill() {
      if (includeCompositeOp) {
        calls.push(['fill', this.globalCompositeOperation, this.fillStyle]);
      } else {
        calls.push(['fill', this.fillStyle]);
      }
    },
    fillText(text, x, y) {
      calls.push(['fillText', text, x, y]);
    },
    measureText(text) {
      return { width: String(text).length * 8 };
    },
    drawImage() {
      calls.push(['drawImage']);
    },
  };
}

export function createFakeMeetingElement(id = '', tag = 'div', options = {}) {
  const { doc = null, includeCompositeOp = false, onFocus = null } = options ?? {};
  const attrs = new Map();
  const listeners = new Map();
  const children = [];
  const ctx = tag === 'canvas' ? createFakeCanvasContext({ includeCompositeOp }) : null;
  const el = {
    id,
    tagName: tag.toUpperCase(),
    hidden: false,
    disabled: false,
    textContent: '',
    value: '',
    className: '',
    dataset: {},
    style: {},
    width: 0,
    height: 0,
    children,
    get childNodes() {
      return children;
    },
    parentNode: null,
    ownerDocument: doc,
    focused: false,
    _ctx: ctx,
    _rect: { left: 0, top: 0, width: 480, height: 270 },
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    getAttribute(name) {
      return attrs.get(name) ?? null;
    },
    removeAttribute(name) {
      attrs.delete(name);
    },
    appendChild(child) {
      if (child && typeof child === 'object') {
        if (child.parentNode && typeof child.parentNode.removeChild === 'function') {
          child.parentNode.removeChild(child);
        }
        child.parentNode = el;
      }
      children.push(child);
      return child;
    },
    insertBefore(node, refNode) {
      if (node && typeof node === 'object') {
        if (node.parentNode && typeof node.parentNode.removeChild === 'function') {
          node.parentNode.removeChild(node);
        }
        node.parentNode = el;
      }
      if (!refNode) {
        children.push(node);
        return node;
      }
      const idx = children.indexOf(refNode);
      if (idx === -1) {
        children.push(node);
      } else {
        children.splice(idx, 0, node);
      }
      return node;
    },
    removeChild(child) {
      const idx = children.indexOf(child);
      if (idx !== -1) {
        children.splice(idx, 1);
        if (child && typeof child === 'object') child.parentNode = null;
      }
      return child;
    },
    remove() {
      if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
        el.parentNode.removeChild(el);
      }
    },
    replaceChildren(...nodes) {
      for (const child of children) {
        if (child && typeof child === 'object') child.parentNode = null;
      }
      children.splice(0, children.length, ...nodes);
      for (const node of nodes) {
        if (node && typeof node === 'object') node.parentNode = el;
      }
    },
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === el) return true;
        cur = cur.parentNode;
      }
      return false;
    },
    addEventListener(type, fn) {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type) ?? [];
      const idx = list.indexOf(fn);
      if (idx !== -1) list.splice(idx, 1);
    },
    dispatchEvent(event) {
      if (event?.type === 'blur') {
        el.focused = false;
        if (el.ownerDocument && el.ownerDocument.activeElement === el) {
          el.ownerDocument.activeElement = null;
        }
      }
      const list = [...(listeners.get(event.type) ?? [])];
      for (const fn of list) fn(event);
    },
    dispatch(type, event = {}) {
      const evt = {
        type,
        target: el,
        currentTarget: el,
        preventDefault() {
          this.defaultPrevented = true;
        },
        stopPropagation() {},
        ...event,
      };
      el.dispatchEvent(evt);
      return evt;
    },
    click() {
      if (el.disabled) return;
      this.dispatchEvent({ type: 'click', preventDefault() {}, stopPropagation() {} });
    },
    getBoundingClientRect() {
      return this._rect;
    },
    getContext(kind) {
      return kind === '2d' ? ctx : null;
    },
    toDataURL(mime) {
      return `data:${mime || 'image/png'};base64,FAKEPNG`;
    },
    setPointerCapture() {},
    releasePointerCapture() {},
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    closest(selector) {
      if (selector === '[data-item-id]' && el.dataset?.itemId) return el;
      return null;
    },
    focus() {
      el.focused = true;
      if (el.ownerDocument) el.ownerDocument.activeElement = el;
      if (onFocus) onFocus(el);
      this.dispatchEvent({ type: 'focus' });
    },
    select() {},
  };
  return el;
}

function createFakeWindow() {
  const winListeners = new Map();
  return {
    devicePixelRatio: 1,
    addEventListener(type, fn) {
      const list = winListeners.get(type) ?? [];
      list.push(fn);
      winListeners.set(type, list);
    },
    removeEventListener(type, fn) {
      const list = winListeners.get(type) ?? [];
      const idx = list.indexOf(fn);
      if (idx !== -1) list.splice(idx, 1);
    },
    dispatchEvent(event) {
      const list = [...(winListeners.get(event.type) ?? [])];
      for (const fn of list) fn(event);
    },
    requestAnimationFrame(cb) {
      return setTimeout(() => cb(Date.now()), 0);
    },
    cancelAnimationFrame(id) {
      clearTimeout(id);
    },
  };
}

/**
 * Builds an isolated fake DOM tree for meeting runtime unit tests without
 * mutating `globalThis.document`.
 */
export function createFakeMeetingDom(options = {}) {
  const { preset = 'notes', ...overrides } = options ?? {};
  const presetConfig = PRESETS[preset] ?? PRESETS.notes;
  const config = { ...presetConfig, ...overrides };
  const {
    ids = [],
    hiddenIds = [],
    withBoardCanvas = false,
    withBoardMinimapCanvas = false,
    includeCompositeOp = false,
    trackAnchors = false,
    trackCanvases = false,
    withFakeWindow = false,
    withCreateElementNS = false,
    withBoardSwatches = false,
    wireConfirmWrap = false,
    withPollOptionRows = false,
  } = config;

  const byId = new Map();
  const docListeners = new Map();
  const state = { focusedEl: null };
  const onFocus = (el) => {
    state.focusedEl = el;
  };
  const createdAnchors = trackAnchors ? [] : null;
  const createdCanvases = trackCanvases ? [] : null;
  const win = withFakeWindow ? createFakeWindow() : null;

  const doc = {
    activeElement: null,
    addEventListener(type, fn) {
      const list = docListeners.get(type) ?? [];
      list.push(fn);
      docListeners.set(type, list);
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type) ?? [];
      const idx = list.indexOf(fn);
      if (idx !== -1) list.splice(idx, 1);
    },
    dispatchEvent(event) {
      const list = [...(docListeners.get(event.type) ?? [])];
      for (const fn of list) fn(event);
    },
    createElement(tag) {
      const el = createFakeMeetingElement('', tag, { doc, includeCompositeOp, onFocus });
      if (createdAnchors && tag === 'a') {
        el.clicked = false;
        el.click = () => {
          el.clicked = true;
        };
        createdAnchors.push(el);
      }
      if (createdCanvases && tag === 'canvas') {
        createdCanvases.push(el);
      }
      return el;
    },
    getElementById(id) {
      return byId.get(id) ?? null;
    },
  };
  if (win) doc.defaultView = win;
  if (createdAnchors) doc.createdAnchors = createdAnchors;
  if (createdCanvases) doc.createdCanvases = createdCanvases;
  if (withCreateElementNS) {
    doc.createElementNS = (_ns, tag) =>
      createFakeMeetingElement('', tag, { doc, includeCompositeOp, onFocus });
  }

  const register = (id, tag = 'div') => {
    const el = createFakeMeetingElement(id, tag, { doc, includeCompositeOp, onFocus });
    byId.set(id, el);
    return el;
  };

  for (const id of ids) register(id);
  if (withBoardCanvas) register('meeting-board-canvas', 'canvas');
  if (withBoardMinimapCanvas) {
    const miniCanvas = register('meeting-board-minimap-canvas', 'canvas');
    miniCanvas._rect = { left: 340, top: 170, width: 132, height: 82 };
  }

  let swatches = null;
  if (withBoardSwatches) {
    swatches = MEETING_WHITEBOARD_COLORS.map((color) => {
      const btn = createFakeMeetingElement('', 'button', { doc, includeCompositeOp, onFocus });
      btn.dataset.boardColor = color;
      return btn;
    });
    const boardBody = byId.get('meeting-board-body');
    if (boardBody) {
      boardBody.querySelectorAll = (selector) =>
        selector === '[data-board-color]' ? swatches : [];
    }
  }

  if (wireConfirmWrap) {
    const confirmWrap = byId.get('meeting-board-clear-confirm');
    const confirmBtn = byId.get('meeting-board-clear-confirm-btn');
    const cancelBtn = byId.get('meeting-board-clear-cancel');
    if (confirmWrap && confirmBtn) confirmWrap.appendChild(confirmBtn);
    if (confirmWrap && cancelBtn) confirmWrap.appendChild(cancelBtn);

    const pageDeleteWrap = byId.get('meeting-board-page-delete-confirm');
    const pageDeleteLabel = byId.get('meeting-board-page-delete-confirm-label');
    const pageDeleteConfirmBtn = byId.get('meeting-board-page-delete-confirm-btn');
    const pageDeleteCancelBtn = byId.get('meeting-board-page-delete-cancel');
    if (pageDeleteWrap && pageDeleteLabel) pageDeleteWrap.appendChild(pageDeleteLabel);
    if (pageDeleteWrap && pageDeleteConfirmBtn) pageDeleteWrap.appendChild(pageDeleteConfirmBtn);
    if (pageDeleteWrap && pageDeleteCancelBtn) pageDeleteWrap.appendChild(pageDeleteCancelBtn);
  }

  let optionInputs = null;
  if (withPollOptionRows) {
    optionInputs = [0, 1, 2, 3].map((idx) => {
      const row = register(`meeting-poll-option-row-${idx}`, 'div');
      const label = register(`meeting-poll-option-label-${idx}`, 'label');
      const input = register(`meeting-poll-option-${idx}`, 'input');
      const removeBtn = register(`meeting-poll-remove-${idx}`, 'button');
      row.hidden = idx >= 2;
      row.querySelector = (selector) => {
        if (selector === 'label') return label;
        if (selector === 'input') return input;
        if (selector === 'button[data-remove-option]') return removeBtn;
        return null;
      };
      return { row, label, input, removeBtn };
    });
    const pollFormEl = byId.get('meeting-poll-form');
    if (pollFormEl) {
      pollFormEl.querySelectorAll = (selector) =>
        selector === '.meeting-poll-option-row' ? optionInputs.map((o) => o.row) : [];
    }
  }

  for (const id of hiddenIds) {
    const el = byId.get(id);
    if (el) el.hidden = true;
  }

  const result = {
    doc,
    byId,
    state,
    getElementById: (id) => byId.get(id) ?? null,
  };
  if (win) result.win = win;
  if (createdAnchors) result.createdAnchors = createdAnchors;
  if (createdCanvases) result.createdCanvases = createdCanvases;
  if (swatches) result.swatches = swatches;
  if (optionInputs) result.optionInputs = optionInputs;
  return result;
}
