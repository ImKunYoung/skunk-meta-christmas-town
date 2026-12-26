export function installMockDom(options = {}) {
  const { offsetWidth: defaultOffsetWidth = 0, offsetHeight: defaultOffsetHeight = 0 } = options;
  let hiddenWrites = 0;
  let transformWrites = 0;
  let opacityWrites = 0;
  let layoutReads = 0;
  let forcedReflows = 0;
  let layoutDirty = false;
  let restored = false;
  const labels = [];
  const appended = [];
  const prevDocument = globalThis.document;

  function recordLayoutRead() {
    layoutReads += 1;
    if (layoutDirty) {
      forcedReflows += 1;
      layoutDirty = false;
    }
  }

  globalThis.document = {
    createElement(tag) {
      let _hidden = false;
      let _transform = '';
      let _opacity = '';
      let _textContent = '';
      let _offsetWidth = defaultOffsetWidth;
      let _offsetHeight = defaultOffsetHeight;
      const attrs = new Map();
      const el = {
        tagName: String(tag).toUpperCase(),
        className: '',
        dataset: {},
        removed: false,
        setAttribute(k, v) {
          attrs.set(k, String(v));
        },
        getAttribute(k) {
          return attrs.has(k) ? attrs.get(k) : null;
        },
        hasAttribute(k) {
          return attrs.has(k);
        },
        get textContent() {
          return _textContent;
        },
        set textContent(v) {
          layoutDirty = true;
          _textContent = String(v);
        },
        get offsetWidth() {
          recordLayoutRead();
          return _offsetWidth;
        },
        set offsetWidth(v) {
          _offsetWidth = Number(v);
        },
        get offsetHeight() {
          recordLayoutRead();
          return _offsetHeight;
        },
        set offsetHeight(v) {
          _offsetHeight = Number(v);
        },
        style: {
          props: new Map(),
          get transform() {
            return _transform;
          },
          set transform(v) {
            transformWrites += 1;
            layoutDirty = true;
            _transform = String(v);
          },
          get opacity() {
            return _opacity;
          },
          set opacity(v) {
            opacityWrites += 1;
            layoutDirty = true;
            _opacity = String(v);
          },
          setProperty(k, v) {
            this.props.set(k, v);
          },
        },
        get hidden() {
          return _hidden;
        },
        set hidden(v) {
          hiddenWrites += 1;
          layoutDirty = true;
          _hidden = Boolean(v);
        },
        remove() {
          this.removed = true;
        },
      };
      labels.push(el);
      return el;
    },
  };

  const namesContainer = {
    appended,
    append(el) {
      appended.push(el);
    },
  };

  return {
    labels,
    appended,
    namesContainer,
    getHiddenWrites: () => hiddenWrites,
    getTransformWrites: () => transformWrites,
    getOpacityWrites: () => opacityWrites,
    getTotalDomWrites: () => hiddenWrites + transformWrites + opacityWrites,
    getLayoutReads: () => layoutReads,
    getForcedReflows: () => forcedReflows,
    resetHiddenWrites: () => {
      hiddenWrites = 0;
    },
    resetDomWrites: () => {
      hiddenWrites = 0;
      transformWrites = 0;
      opacityWrites = 0;
    },
    resetLayoutMetrics: () => {
      layoutReads = 0;
      forcedReflows = 0;
      layoutDirty = false;
    },
    restore: () => {
      if (restored) return;
      restored = true;
      if (prevDocument === undefined) delete globalThis.document;
      else globalThis.document = prevDocument;
    },
  };
}

export function withMockDom(optionsOrFn, maybeFn) {
  const hasOptions = typeof optionsOrFn !== 'function';
  const options = hasOptions ? optionsOrFn : {};
  const fn = hasOptions ? maybeFn : optionsOrFn;
  const dom = installMockDom(options);
  try {
    return fn(dom);
  } finally {
    dom.restore();
  }
}
