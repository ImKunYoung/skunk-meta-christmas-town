export function installMockDom() {
  let hiddenWrites = 0;
  let transformWrites = 0;
  let opacityWrites = 0;
  let restored = false;
  const labels = [];
  const appended = [];
  const prevDocument = globalThis.document;

  globalThis.document = {
    createElement(tag) {
      let _hidden = false;
      let _transform = '';
      let _opacity = '';
      const el = {
        tagName: String(tag).toUpperCase(),
        className: '',
        textContent: '',
        dataset: {},
        removed: false,
        style: {
          props: new Map(),
          get transform() {
            return _transform;
          },
          set transform(v) {
            transformWrites += 1;
            _transform = String(v);
          },
          get opacity() {
            return _opacity;
          },
          set opacity(v) {
            opacityWrites += 1;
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
    resetHiddenWrites: () => {
      hiddenWrites = 0;
    },
    resetDomWrites: () => {
      hiddenWrites = 0;
      transformWrites = 0;
      opacityWrites = 0;
    },
    restore: () => {
      if (restored) return;
      restored = true;
      if (prevDocument === undefined) delete globalThis.document;
      else globalThis.document = prevDocument;
    },
  };
}

export function withMockDom(fn) {
  const dom = installMockDom();
  try {
    return fn(dom);
  } finally {
    dom.restore();
  }
}
