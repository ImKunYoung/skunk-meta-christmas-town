/**
 * Lightweight fake DOM harness shared across chat unit test suites.
 * Covers the union of properties and methods used by chat formatting,
 * channel rendering, reactions, edit/delete, and reply/pin tests.
 */
export class FakeNode {
  constructor(nodeType, tagName = null) {
    this.nodeType = nodeType;
    this.tagName = tagName;
    this.children = [];
    this.parentNode = null;
    this.dataset = {};
    this.className = '';
    this.attributes = {};
    this.listeners = {};
    this.hidden = false;
    this.value = '';
    this.title = '';
    this.focused = false;
    this.selected = false;
    this.style = {
      props: {},
      setProperty(name, value) {
        this.props[name] = value;
      },
    };
    this.classList = {
      add: (...cls) => {
        const set = new Set(this.className.split(/\s+/).filter(Boolean));
        for (const c of cls) set.add(c);
        this.className = [...set].join(' ');
      },
      remove: (...cls) => {
        const set = new Set(this.className.split(/\s+/).filter(Boolean));
        for (const c of cls) set.delete(c);
        this.className = [...set].join(' ');
      },
      contains: (c) => this.className.split(/\s+/).filter(Boolean).includes(c),
    };
    this.href = '';
    this.target = '';
    this.rel = '';
    this.text = '';
    this.textContent = '';
    this.innerHTMLUsed = false;
  }

  set innerHTML(_val) {
    this.innerHTMLUsed = true;
    throw new Error('innerHTML must never be used for chat rendering');
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  getAttribute(name) {
    return this.attributes[name] ?? null;
  }

  removeAttribute(name) {
    delete this.attributes[name];
  }

  addEventListener(type, fn) {
    this.listeners[type] = fn;
  }

  focus() {
    this.focused = true;
  }

  select() {
    this.selected = true;
  }

  remove() {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx !== -1) this.parentNode.children.splice(idx, 1);
    this.parentNode = null;
  }

  replaceChildren(...items) {
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    this.append(...items);
  }

  append(...items) {
    for (const item of items) {
      if (!item) continue;
      if (item.nodeType === 11) {
        for (const child of item.children) {
          child.parentNode = this;
          this.children.push(child);
        }
        item.children = [];
        continue;
      }
      if (item.parentNode) item.remove();
      item.parentNode = this;
      this.children.push(item);
    }
  }

  prepend(...items) {
    const normalized = [];
    for (const item of items) {
      if (!item) continue;
      if (item.parentNode) item.remove();
      item.parentNode = this;
      normalized.push(item);
    }
    this.children.unshift(...normalized);
  }

  insertBefore(item, refNode) {
    if (!item) return item;
    if (item.parentNode) item.remove();
    item.parentNode = this;
    const idx = this.children.indexOf(refNode);
    if (idx === -1) {
      this.children.push(item);
    } else {
      this.children.splice(idx, 0, item);
    }
    return item;
  }

  querySelectorAll(selector) {
    const results = [];
    const match = (node) => {
      const classes = (node.className || '').split(/\s+/).filter(Boolean);
      if (selector === '.chat-time[data-ts]') {
        return classes.includes('chat-time') && node.dataset.ts !== undefined;
      }
      return classes.includes(selector.slice(1));
    };
    const walk = (node) => {
      for (const child of node.children || []) {
        if (match(child)) results.push(child);
        walk(child);
      }
    };
    walk(this);
    return results;
  }
}

export function createChatFakeDom() {
  return {
    createDocumentFragment: () => new FakeNode(11, '#fragment'),
    createElement: (tag) => new FakeNode(1, tag.toLowerCase()),
    createTextNode: (value) => {
      const node = new FakeNode(3, '#text');
      node.text = String(value);
      return node;
    },
  };
}
