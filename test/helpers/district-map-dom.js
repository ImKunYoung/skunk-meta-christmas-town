import { performance } from 'node:perf_hooks';
import { createDistrictMap } from '../../src/district-map.js';
import { buildMapGeometry } from '../../src/map-geometry.js';

/**
 * Builds a lightweight mock DOM with operation counters for exercising
 * createDistrictMap visitor pin updates without a browser.
 */
export function createDistrictMapMockDom() {
  const counters = {
    createElementNS: 0,
    createElement: 0,
    addEventListener: 0,
    replaceChildren: 0,
    setAttribute: 0,
    removeAttribute: 0,
    classListToggle: 0,
    modalAriaWrites: 0,
    modalTransformWrites: 0,
    modalPinSetAttribute: new Map(),
    modalPinRemoveAttribute: new Map(),
    modalPinClassListToggle: 0,
    sidebarReplaceChildren: 0,
    detailMetaReplaceChildren: 0,
    waypointReplaceChildren: 0,
    detailCardOffsetHeightReads: 0,
    detailCardHeightWrites: 0,
  };

  function resetCounters() {
    counters.createElementNS = 0;
    counters.createElement = 0;
    counters.addEventListener = 0;
    counters.replaceChildren = 0;
    counters.setAttribute = 0;
    counters.removeAttribute = 0;
    counters.classListToggle = 0;
    counters.modalAriaWrites = 0;
    counters.modalTransformWrites = 0;
    counters.modalPinSetAttribute.clear();
    counters.modalPinRemoveAttribute.clear();
    counters.modalPinClassListToggle = 0;
    counters.sidebarReplaceChildren = 0;
    counters.detailMetaReplaceChildren = 0;
    counters.waypointReplaceChildren = 0;
    counters.detailCardOffsetHeightReads = 0;
    counters.detailCardHeightWrites = 0;
  }

  const byId = new Map();
  const docListeners = new Map();
  const docState = { activeElement: null };

  function makeClassList(el) {
    const set = new Set();
    return {
      add(...names) {
        for (const n of names) set.add(n);
      },
      remove(...names) {
        for (const n of names) set.delete(n);
      },
      toggle(name, force) {
        counters.classListToggle += 1;
        if (el.classList.contains('visitor-pin')) {
          counters.modalPinClassListToggle += 1;
        }
        if (force === undefined) {
          if (set.has(name)) {
            set.delete(name);
            return false;
          }
          set.add(name);
          return true;
        }
        if (force) set.add(name);
        else set.delete(name);
        return Boolean(force);
      },
      contains(name) {
        return set.has(name);
      },
      get value() {
        return Array.from(set).join(' ');
      },
      set value(str) {
        set.clear();
        for (const part of String(str).split(/\s+/).filter(Boolean)) set.add(part);
      },
      _el: el,
    };
  }

  function createEl(tag, ns = null) {
    const attrs = new Map();
    const listeners = new Map();
    const styleProps = new Map();
    const children = [];
    const el = {
      tagName: tag.toUpperCase(),
      namespaceURI: ns,
      id: '',
      hidden: false,
      inert: false,
      value: '',
      checked: false,
      textContent: '',
      dataset: {},
      parentElement: null,
      children,
      removedCount: 0,
      get offsetHeight() {
        if (el.id === 'map-detail-card') counters.detailCardOffsetHeightReads += 1;
        return el.hidden ? 0 : 120;
      },
      style: {
        width: '',
        setProperty(k, v) {
          if (el.id === 'district-map-stage' && k === '--detail-card-height') {
            counters.detailCardHeightWrites += 1;
          }
          styleProps.set(k, String(v));
        },
        removeProperty(k) {
          styleProps.delete(k);
        },
        getPropertyValue(k) {
          return styleProps.get(k) ?? '';
        },
      },
      classList: null,
      get className() {
        return el.classList.value;
      },
      set className(v) {
        el.classList.value = v;
      },
      setAttribute(name, val) {
        counters.setAttribute += 1;
        if (el.classList.contains('visitor-pin')) {
          if (name === 'aria-label') counters.modalAriaWrites += 1;
          if (name === 'transform') counters.modalTransformWrites += 1;
          counters.modalPinSetAttribute.set(
            name,
            (counters.modalPinSetAttribute.get(name) ?? 0) + 1,
          );
        }
        const str = String(val);
        attrs.set(name, str);
        if (name === 'class') el.classList.value = str;
        if (name === 'id') {
          el.id = str;
          byId.set(str, el);
        }
      },
      getAttribute(name) {
        return attrs.has(name) ? attrs.get(name) : null;
      },
      hasAttribute(name) {
        return attrs.has(name);
      },
      removeAttribute(name) {
        counters.removeAttribute += 1;
        if (el.classList.contains('visitor-pin')) {
          counters.modalPinRemoveAttribute.set(
            name,
            (counters.modalPinRemoveAttribute.get(name) ?? 0) + 1,
          );
        }
        attrs.delete(name);
      },
      append(...nodes) {
        for (const node of nodes) {
          if (node.parentElement) node.remove();
          node.parentElement = el;
          children.push(node);
        }
      },
      replaceChildren(...nodes) {
        counters.replaceChildren += 1;
        if (el.id === 'modal-visitors-list') counters.sidebarReplaceChildren += 1;
        if (el.id === 'map-detail-meta') counters.detailMetaReplaceChildren += 1;
        if (el.id === 'modal-map-waypoint' || el.id === 'map-waypoint') {
          counters.waypointReplaceChildren += 1;
        }
        for (const child of children) {
          child.parentElement = null;
          child.removedCount += 1;
          if (docState.activeElement === child) docState.activeElement = doc.body;
        }
        children.length = 0;
        if (nodes.length) el.append(...nodes);
      },
      remove() {
        if (!el.parentElement) return;
        const siblings = el.parentElement.children;
        const idx = siblings.indexOf(el);
        if (idx >= 0) siblings.splice(idx, 1);
        el.parentElement = null;
        el.removedCount += 1;
        if (docState.activeElement === el) docState.activeElement = doc.body;
      },
      addEventListener(type, fn) {
        counters.addEventListener += 1;
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      dispatchEvent(type, event = {}) {
        const evt = {
          type,
          target: el,
          stopPropagation() {},
          preventDefault() {},
          ...event,
        };
        for (const fn of listeners.get(type) ?? []) fn(evt);
      },
      click() {
        el.dispatchEvent('click', { detail: 1 });
      },
      focus() {
        docState.activeElement = el;
      },
      contains(target) {
        if (!target) return false;
        if (target === el) return true;
        return children.some((c) => c.contains(target));
      },
      closest(selector) {
        let cur = el;
        while (cur) {
          if (selector.includes('[hidden]') && cur.hidden) return cur;
          if (selector.includes('[inert]') && cur.inert) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(selector) {
        if (selector === '.self-arrow') {
          return children.find((c) => c.classList.contains('self-arrow')) ?? null;
        }
        return null;
      },
      querySelectorAll() {
        return [];
      },
      getBoundingClientRect() {
        return { width: 400, height: 300 };
      },
    };
    el.classList = makeClassList(el);
    return el;
  }

  const body = createEl('body');
  const documentElement = createEl('html');
  docState.activeElement = body;

  const doc = {
    body,
    documentElement,
    get activeElement() {
      return docState.activeElement;
    },
    getElementById(id) {
      return byId.get(id) ?? null;
    },
    createElement(tag) {
      counters.createElement += 1;
      return createEl(tag);
    },
    createElementNS(ns, tag) {
      counters.createElementNS += 1;
      return createEl(tag, ns);
    },
    contains(target) {
      return body.contains(target);
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
  };

  const requiredIds = [
    ['district-map-modal', 'div', true],
    ['district-map-backdrop', 'div', false],
    ['district-map-close', 'button', false],
    ['district-map-stage', 'div', false],
    ['district-map-svg', 'svg', false],
    ['modal-map-regions', 'g', false],
    ['modal-map-transit', 'g', false],
    ['modal-map-landmarks', 'g', false],
    ['modal-map-visitors', 'g', false],
    ['modal-map-waypoint', 'g', false],
    ['modal-map-self', 'g', false],
    ['map-filter-bar', 'div', false],
    ['map-zoom-in', 'button', false],
    ['map-zoom-out', 'button', false],
    ['map-zoom-reset', 'button', false],
    ['map-detail-card', 'div', true],
    ['map-detail-title', 'h3', false],
    ['map-detail-meta', 'div', false],
    ['map-detail-extra', 'p', false],
    ['map-detail-warp', 'button', true],
    ['map-detail-waypoint', 'button', false],
    ['map-detail-close', 'button', false],
    ['map-tab-journal', 'button', false],
    ['map-tab-visitors', 'button', false],
    ['map-panel-journal', 'div', false],
    ['map-panel-visitors', 'div', true],
    ['journal-landmark-count', 'span', false],
    ['journal-landmark-bar', 'div', false],
    ['journal-event-count', 'span', false],
    ['journal-event-bar', 'div', false],
    ['journal-view-landmarks', 'button', false],
    ['journal-view-events', 'button', false],
    ['journal-district-filter', 'select', false],
    ['journal-undiscovered-only', 'input', false],
    ['journal-list', 'div', false],
    ['modal-visitors-list', 'div', false],
    ['map-visitors', 'g', false],
    ['map-waypoint', 'g', false],
    ['route-waypoint', 'span', true],
    ['map-toggle', 'button', false],
  ];

  for (const [id, tag, hidden] of requiredIds) {
    const el = createEl(tag);
    el.id = id;
    el.hidden = hidden;
    byId.set(id, el);
    body.append(el);
  }
  const arrow = createEl('polygon');
  arrow.classList.add('self-arrow');
  byId.get('modal-map-self').append(arrow);

  resetCounters();
  return { doc, byId, counters, resetCounters };
}

/**
 * Runs the steady-state 23-visitor modal pin flush scenario with warmup,
 * counter reset, and timing around the measured flush loop.
 */
export function runDistrictMapVisitorFlushScenario({
  visitorCount = 23,
  warmupFrames = 20,
  frames = 200,
} = {}) {
  const { doc, counters, resetCounters } = createDistrictMapMockDom();
  const prevDoc = globalThis.document;
  globalThis.document = doc;
  try {
    const self = {
      id: 'self',
      name: 'Self',
      color: '#ffcb47',
      x: 0,
      north: 74,
      floor: 0.9,
      angle: 0,
    };
    const others = new Map();
    for (let i = 1; i <= visitorCount; i += 1) {
      others.set(`v${i}`, {
        id: `v${i}`,
        name: `Visitor ${i}`,
        color: '#aabbcc',
        x: -10 + (i % 5) * 2,
        north: 70 + Math.floor(i / 5) * 2,
        floor: 0.9,
        angle: 0,
      });
    }
    const map = createDistrictMap({
      geometry: buildMapGeometry(),
      getSelf: () => self,
      getOthers: () => others,
      discoveredSpots: new Set(),
      triggeredEvents: new Set(),
    });
    map.syncVisitors();
    map.open({ tab: 'visitors' });

    const ids = Array.from(others.keys());
    for (let f = 0; f < warmupFrames; f += 1) {
      const delta = f % 2 === 0 ? 0.05 : -0.05;
      for (const id of ids) {
        const p = others.get(id);
        p.x += delta;
        p.north += delta;
        map.markVisitorDirty(id);
      }
      map.flushVisitorMoves();
    }

    resetCounters();

    const t0 = performance.now();
    for (let f = 0; f < frames; f += 1) {
      const delta = f % 2 === 0 ? 0.05 : -0.05;
      for (const id of ids) {
        const p = others.get(id);
        p.x += delta;
        p.north += delta;
        map.markVisitorDirty(id);
      }
      map.flushVisitorMoves();
    }
    const elapsedMs = performance.now() - t0;

    return { counters, elapsedMs, frames, visitorCount };
  } finally {
    globalThis.document = prevDoc;
  }
}
