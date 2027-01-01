function dataAttrToDatasetKey(name) {
  return name.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
}

function matchesSimpleSelector(el, classes, selector) {
  const trimmed = selector.trim();
  if (!trimmed) return false;
  let remaining = trimmed;

  const tagMatch = remaining.match(/^[a-zA-Z][a-zA-Z0-9-]*/);
  if (tagMatch) {
    if (el.tagName.toLowerCase() !== tagMatch[0].toLowerCase()) return false;
    remaining = remaining.slice(tagMatch[0].length);
  }

  while (remaining.length > 0) {
    if (remaining[0] === '.') {
      const match = remaining.match(/^\.([a-zA-Z0-9_-]+)/);
      if (!match || !classes.has(match[1])) return false;
      remaining = remaining.slice(match[0].length);
    } else if (remaining[0] === '#') {
      const match = remaining.match(/^#([a-zA-Z0-9_-]+)/);
      if (!match || el.id !== match[1]) return false;
      remaining = remaining.slice(match[0].length);
    } else if (remaining[0] === '[') {
      const match = remaining.match(/^\[([a-zA-Z0-9_:-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/);
      if (!match) return false;
      const attrName = match[1];
      const expectedValue = match[2] ?? match[3] ?? match[4];
      if (expectedValue !== undefined) {
        if (el.getAttribute(attrName) !== expectedValue) return false;
      } else if (attrName === 'hidden') {
        if (!el.hidden && !el.hasAttribute('hidden')) return false;
      } else if (attrName === 'inert') {
        if (!el.inert && !el.hasAttribute('inert')) return false;
      } else if (!el.hasAttribute(attrName)) {
        return false;
      }
      remaining = remaining.slice(match[0].length);
    } else {
      return false;
    }
  }

  return true;
}

export function createSimpleMockElement(tagName, options = {}) {
  const {
    id = '',
    ns = null,
    ownerDocument = null,
    textContentMode = 'plain',
    clearChildrenOnTextContent = false,
    querySelectorIncludesSelf = false,
  } = options;

  const attrs = new Map();
  const listeners = new Map();
  const classes = new Set();
  const styles = new Map();
  const children = [];
  let parent = null;
  let textContentValue = '';

  function syncClassAttr() {
    if (classes.size === 0) attrs.delete('class');
    else attrs.set('class', Array.from(classes).join(' '));
  }

  const el = {
    tagName: ns ? tagName : String(tagName).toUpperCase(),
    namespaceURI: ns,
    id,
    hidden: false,
    disabled: false,
    checked: false,
    open: false,
    value: '',
    type: '',
    title: '',
    placeholder: '',
    tabIndex: 0,
    min: '',
    max: '',
    step: '',
    isConnected: true,
    inert: false,
    dataset: {},
    ownerDocument,
    focusCount: 0,
    children,
    get childNodes() {
      return children;
    },
    get parentElement() {
      return parent;
    },
    set parentElement(nextParent) {
      parent = nextParent;
    },
    get parentNode() {
      return parent;
    },
    set parentNode(nextParent) {
      parent = nextParent;
    },
    get textContent() {
      if (textContentMode === 'children') {
        return children.length ? children.map((c) => c.textContent).join('') : textContentValue;
      }
      if (textContentMode === 'visibleChildren') {
        return children.length
          ? children
              .filter((c) => !c.hidden)
              .map((c) => c.textContent)
              .join(' ')
          : textContentValue;
      }
      return textContentValue;
    },
    set textContent(value) {
      if (clearChildrenOnTextContent) {
        for (const child of children) {
          child.parentElement = null;
        }
        children.length = 0;
      }
      textContentValue = String(value);
    },
    classList: {
      add(...tokens) {
        for (const token of tokens) {
          for (const part of String(token).split(/\s+/).filter(Boolean)) {
            classes.add(part);
          }
        }
        syncClassAttr();
      },
      remove(...tokens) {
        for (const token of tokens) classes.delete(token);
        syncClassAttr();
      },
      toggle(token, force) {
        const next = force === undefined ? !classes.has(token) : Boolean(force);
        if (next) classes.add(token);
        else classes.delete(token);
        syncClassAttr();
        return next;
      },
      contains(token) {
        return classes.has(token);
      },
    },
    style: {
      width: '',
      setProperty(name, value) {
        styles.set(name, String(value));
      },
      getPropertyValue(name) {
        return styles.get(name) ?? '';
      },
      removeProperty(name) {
        styles.delete(name);
      },
    },
    get className() {
      return Array.from(classes).join(' ');
    },
    set className(value) {
      classes.clear();
      for (const part of String(value || '')
        .split(/\s+/)
        .filter(Boolean)) {
        classes.add(part);
      }
      syncClassAttr();
    },
    setAttribute(name, value) {
      const str = String(value);
      attrs.set(name, str);
      if (name === 'class') {
        classes.clear();
        for (const part of str.split(/\s+/).filter(Boolean)) classes.add(part);
      } else if (name.startsWith('data-')) {
        el.dataset[dataAttrToDatasetKey(name)] = str;
      } else if (name === 'disabled') {
        el.disabled = true;
      }
    },
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    removeAttribute(name) {
      attrs.delete(name);
      if (name === 'class') {
        classes.clear();
      } else if (name.startsWith('data-')) {
        delete el.dataset[dataAttrToDatasetKey(name)];
      } else if (name === 'disabled') {
        el.disabled = false;
      }
    },
    hasAttribute(name) {
      if (name === 'disabled') return el.disabled || attrs.has('disabled');
      return attrs.has(name);
    },
    append(...nodes) {
      for (const node of nodes) {
        if (!node || typeof node !== 'object') continue;
        el.insertBefore(node, null);
      }
    },
    insertBefore(node, referenceNode = null) {
      if (node.parentElement) node.parentElement.removeChild(node);
      node.parentElement = el;
      const idx = referenceNode ? children.indexOf(referenceNode) : -1;
      if (idx === -1) children.push(node);
      else children.splice(idx, 0, node);
      return node;
    },
    removeChild(child) {
      const idx = children.indexOf(child);
      if (idx !== -1) {
        children.splice(idx, 1);
        child.parentElement = null;
      }
      return child;
    },
    remove() {
      el.parentElement?.removeChild(el);
    },
    replaceChildren(...nodes) {
      for (const child of children) child.parentElement = null;
      children.length = 0;
      el.append(...nodes);
    },
    contains(target) {
      if (!target) return false;
      if (target === el) return true;
      return children.some((child) => child.contains(target));
    },
    matches(selector) {
      return String(selector)
        .split(',')
        .some((part) => matchesSimpleSelector(el, classes, part));
    },
    closest(selector) {
      let cur = el;
      while (cur) {
        if (cur.matches(selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelectorAll(selector) {
      const out = [];
      const visit = (node) => {
        for (const child of node.children) {
          if (child.matches(selector)) out.push(child);
          visit(child);
        }
      };
      visit(el);
      return out;
    },
    querySelector(selector) {
      if (querySelectorIncludesSelf && el.matches(selector)) return el;
      return el.querySelectorAll(selector)[0] ?? null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx !== -1) list.splice(idx, 1);
    },
    dispatchEvent(event) {
      const evt = event.target === undefined ? { target: el, ...event } : event;
      for (const fn of [...(listeners.get(evt.type) ?? [])]) fn(evt);
    },
    dispatch(type, event = {}) {
      el.dispatchEvent({
        preventDefault: () => {},
        stopPropagation: () => {},
        target: el,
        ...event,
        type,
      });
    },
    click() {
      el.dispatchEvent({
        type: 'click',
        target: el,
        detail: 1,
        preventDefault() {},
        stopPropagation() {},
      });
    },
    focus() {
      el.focusCount += 1;
      const targetDoc = el.ownerDocument ?? globalThis.document;
      if (targetDoc) targetDoc.activeElement = el;
    },
    blur() {
      const targetDoc = el.ownerDocument ?? globalThis.document;
      if (targetDoc && targetDoc.activeElement === el) {
        targetDoc.activeElement = null;
      }
    },
    getBoundingClientRect() {
      return { width: 800, height: 600, left: 0, top: 0, right: 800, bottom: 600 };
    },
    setPointerCapture() {},
    releasePointerCapture() {},
    hasPointerCapture() {
      return false;
    },
  };

  return el;
}
