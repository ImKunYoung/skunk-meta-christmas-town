export function installMockDom() {
  let hiddenWrites = 0;
  let restored = false;
  const labels = [];
  const appended = [];
  const prevDocument = globalThis.document;

  globalThis.document = {
    createElement(tag) {
      let _hidden = false;
      const el = {
        tagName: String(tag).toUpperCase(),
        className: '',
        textContent: '',
        removed: false,
        style: {
          transform: '',
          props: new Map(),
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
    resetHiddenWrites: () => {
      hiddenWrites = 0;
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
