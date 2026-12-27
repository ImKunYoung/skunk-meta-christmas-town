/**
 * Builds a lightweight mock DOM with operation counters for exercising
 * createDistrictMap visitor pin updates without a browser.
 */
export function createDistrictMapMockDom() {
  const counters = {
    createElementNS: 0,
    setAttribute: 0,
    modalAriaWrites: 0,
    modalTransformWrites: 0,
    classListToggle: 0,
    replaceChildren: 0,
  };
  const byId = new Map();

  function makeClassList() {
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
    };
  }

  function createEl(tag, ns = null) {
    const attrs = new Map();
    const children = [];
    const styleProps = new Map();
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
      get offsetHeight() {
        return el.hidden ? 0 : 120;
      },
      style: {
        width: '',
        setProperty(k, v) {
          styleProps.set(k, String(v));
        },
        removeProperty(k) {
          styleProps.delete(k);
        },
        getPropertyValue(k) {
          return styleProps.get(k) ?? '';
        },
      },
      classList: makeClassList(),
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
        for (const c of children) c.parentElement = null;
        children.length = 0;
        if (nodes.length) el.append(...nodes);
      },
      remove() {
        if (!el.parentElement) return;
        const idx = el.parentElement.children.indexOf(el);
        if (idx >= 0) el.parentElement.children.splice(idx, 1);
        el.parentElement = null;
      },
      addEventListener() {},
      focus() {},
      contains(target) {
        return target === el || children.some((c) => c.contains(target));
      },
      closest() {
        return null;
      },
      querySelector(sel) {
        return sel === '.self-arrow'
          ? (children.find((c) => c.classList.contains('self-arrow')) ?? null)
          : null;
      },
      querySelectorAll() {
        return [];
      },
      getBoundingClientRect() {
        return { width: 400, height: 300 };
      },
    };
    return el;
  }

  const body = createEl('body');
  const doc = {
    body,
    documentElement: createEl('html'),
    activeElement: body,
    getElementById: (id) => byId.get(id) ?? null,
    createElement: (tag) => createEl(tag),
    createElementNS: (ns, tag) => {
      counters.createElementNS += 1;
      return createEl(tag, ns);
    },
    contains: (target) => body.contains(target),
    addEventListener() {},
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

  return { doc, counters };
}
