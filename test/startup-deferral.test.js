import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  CONTROLS_HELP_MODAL_HTML,
  createControlsHelpModal,
  mountControlsHelpModal,
} from '../src/controls-help-modal.js';
import { DISTRICT_MAP_MODAL_HTML, mountDistrictMapModal } from '../src/district-map-modal.js';
import { PHOTO_SHELL_HTML } from '../src/hud-photo-shell.js';
import { SETTINGS_POPOVER_HTML } from '../src/hud-settings-popover.js';
import { HUD_SHELL_HTML, HUD_SVG_SYMBOLS_HTML, mountHudShell } from '../src/hud-shell.js';
import {
  getLocale,
  hasLocaleMessages,
  loadLocaleMessages,
  registerLocaleMessages,
  setLocale,
  subscribe,
  t,
} from '../src/i18n-core.js';

const root = new URL('../', import.meta.url);
const rootDir = fileURLToPath(root);

test('source index.html and src/style.css exclude deferred modals and photo CSS while preserving live regions and reduced-motion rules', () => {
  const indexHtml = readFileSync(new URL('index.html', root), 'utf8');
  const styleCss = readFileSync(new URL('src/style.css', root), 'utf8');

  assert.equal(indexHtml.includes('id="hud"'), false, 'index.html must not embed #hud eagerly');
  assert.equal(
    indexHtml.includes('id="photo-bar"'),
    false,
    'index.html must not embed #photo-bar eagerly',
  );
  assert.equal(
    indexHtml.includes('id="district-map-modal"'),
    false,
    'index.html must not embed #district-map-modal eagerly',
  );
  assert.equal(
    indexHtml.includes('id="controls-help-modal"'),
    false,
    'index.html must not embed #controls-help-modal eagerly',
  );
  const arrivalSymbolIds = [...indexHtml.matchAll(/<symbol\s+id="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(
    arrivalSymbolIds.sort(),
    ['icon-arrow', 'icon-mic', 'icon-motion', 'icon-skull', 'icon-spark'],
    'index.html must keep only the 5 arrival SVG symbols',
  );
  assert.ok(indexHtml.includes('id="webgl-notice"'), 'index.html must keep #webgl-notice');
  assert.ok(indexHtml.includes('id="hud-live-polite"'), 'index.html must keep #hud-live-polite');
  assert.ok(
    indexHtml.includes('id="hud-live-assertive"'),
    'index.html must keep #hud-live-assertive',
  );

  for (const selector of [
    '.map-modal',
    '.help-modal',
    '.photo-bar',
    '#hud',
    '.top-bar',
    '.roster-popover',
    '.chat-log-wrap',
    '.nav-pad',
    '.touch-controls',
  ]) {
    assert.equal(
      styleCss.includes(selector),
      false,
      `src/style.css must exclude deferred selector ${selector}`,
    );
  }
  assert.ok(
    styleCss.includes('html[data-motion="paused"]'),
    'src/style.css must retain html[data-motion="paused"] rules',
  );
  assert.ok(
    styleCss.includes('@media (prefers-reduced-motion: reduce)'),
    'src/style.css must retain @media (prefers-reduced-motion: reduce) rules',
  );
});

test('built dist/index.html is minified, excludes deferred modals, and emits split modal and photo CSS chunks', () => {
  const distIndexPath = path.join(rootDir, 'dist', 'index.html');
  if (!existsSync(distIndexPath)) {
    if (process.env.CI) {
      assert.fail(
        'expected dist/index.html to exist in CI (run `npm run build` before `npm test`)',
      );
    }
    return;
  }

  const distHtml = readFileSync(distIndexPath, 'utf8');
  const distAssetsDir = path.join(rootDir, 'dist', 'assets');
  const assetFiles = readdirSync(distAssetsDir);

  // Minified HTML must have no indentation newlines and must drop >40% from the 57,576 B pre-HUD-deferral baseline.
  assert.equal(
    />\n\s+</.test(distHtml),
    false,
    'dist/index.html must collapse inter-tag whitespace newlines',
  );
  assert.ok(
    Buffer.byteLength(distHtml, 'utf8') < 34_000,
    `dist/index.html (${Buffer.byteLength(distHtml, 'utf8')} B) exceeds minified size budget`,
  );
  assert.equal(distHtml.includes('id="hud"'), false);
  assert.equal(distHtml.includes('id="photo-bar"'), false);
  assert.equal(distHtml.includes('id="district-map-modal"'), false);
  assert.equal(distHtml.includes('id="controls-help-modal"'), false);

  // Inline spaces between phrasing elements must survive in HUD shell markup (WCAG SC 2.5.3 Label in Name).
  assert.match(
    HUD_SHELL_HTML,
    /\s<kbd\b/,
    'HUD_SHELL_HTML must preserve inline space before <kbd>',
  );
  assert.match(
    SETTINGS_POPOVER_HTML,
    /id="hud-locale-toggle"[\s\S]*?<\/span>\s+<span class="locale-pills">/,
    'SETTINGS_POPOVER_HTML must preserve inline whitespace between #hud-locale-toggle label and locale pills',
  );

  // Initial render-blocking CSS must exclude deferred HUD/modal/photo selectors and keep reduced-motion rules.
  const indexCssName = assetFiles.find((name) => /^index-.*\.css$/.test(name));
  assert.ok(indexCssName, 'expected dist/assets/index-*.css');
  const indexCss = readFileSync(path.join(distAssetsDir, indexCssName), 'utf8');

  for (const selector of [
    '.map-modal',
    '.help-modal',
    '.photo-bar',
    '#hud',
    '.top-bar',
    '.roster-popover',
    '.chat-log-wrap',
    '.nav-pad',
    '.touch-controls',
  ]) {
    assert.equal(
      indexCss.includes(selector),
      false,
      `render-blocking ${indexCssName} must exclude ${selector}`,
    );
  }
  assert.ok(
    indexCss.includes('data-motion=paused') || indexCss.includes('data-motion="paused"'),
    `render-blocking ${indexCssName} must keep html[data-motion="paused"] rules`,
  );
  assert.ok(
    indexCss.includes('prefers-reduced-motion:reduce') ||
      indexCss.includes('prefers-reduced-motion: reduce'),
    `render-blocking ${indexCssName} must keep prefers-reduced-motion rules`,
  );

  // Separate CSS chunks must be emitted for HUD Shell, Modal Chrome, District Map, Controls Help, and Photo Mode.
  for (const prefix of [
    'hud-shell',
    'hud-modal-chrome',
    'district-map-modal',
    'controls-help-modal',
    'photo-mode',
  ]) {
    const cssChunk = assetFiles.find((name) => new RegExp(`^${prefix}-.*\\.css$`).test(name));
    assert.ok(cssChunk, `expected separate ${prefix}-*.css chunk in dist/assets`);
    assert.equal(
      distHtml.includes(cssChunk),
      false,
      `dist/index.html must not eagerly link deferred ${cssChunk}`,
    );
  }

  const hudShellCssName = assetFiles.find((name) => /^hud-shell-.*\.css$/.test(name));
  const hudShellCss = readFileSync(path.join(distAssetsDir, hudShellCssName), 'utf8');
  for (const selector of ['.map-modal', '.help-modal', '.map-icon-btn']) {
    assert.equal(
      hudShellCss.includes(selector),
      false,
      `deferred ${hudShellCssName} must exclude modal selector ${selector}`,
    );
  }
});

test('src/main.js scopes static applyLocale() sweeps on default English boot and deduplicates openDistrict() startup', () => {
  const mainSrc = readFileSync(new URL('src/main.js', root), 'utf8');

  assert.match(
    mainSrc,
    /let appliedArrivalStaticLocale = 'en';\s*let appliedHudStaticLocale = 'en';/,
    'src/main.js must initialize appliedArrivalStaticLocale and appliedHudStaticLocale to en so default English boot skips [data-i18n*] sweeps',
  );
  assert.match(
    mainSrc,
    /function applyStaticLocale\(root = document\)/,
    'src/main.js must support root-scoped static localization',
  );
  assert.match(
    mainSrc,
    /const arrivalStaticLocaleKey = hasLocaleMessages\(locale, 'startup'\) \? locale : 'en';\s*const hudStaticLocaleKey = hasLocaleMessages\(locale, 'hud'\)\s*\? locale\s*: hasLocaleMessages\('en', 'hud'\)\s*\? 'en'\s*: appliedHudStaticLocale;\s*document\.title = t\('doc\.title'\);\s*if \(arrivalStaticLocaleKey !== appliedArrivalStaticLocale\)\s*\{\s*applyStaticLocale\(arrival\);\s*applyStaticLocale\(canvas\);\s*applyStaticLocale\(webglNotice\);\s*appliedArrivalStaticLocale = arrivalStaticLocaleKey;\s*\}\s*if \(hud && hudStaticLocaleKey !== appliedHudStaticLocale\)\s*\{\s*applyStaticLocale\(hud\);\s*const photoBarEl = get\('photo-bar'\);\s*if \(photoBarEl\) applyStaticLocale\(photoBarEl\);\s*appliedHudStaticLocale = hudStaticLocaleKey;\s*\}/,
    'applyLocale() must track #arrival and mounted #hud/#photo-bar static DOM sweeps separately by startup/hud scope, guard unloaded en HUD catalogs, and skip when already applied',
  );
  assert.match(
    mainSrc,
    /import\('\.\/hud-shell\.js'\)[\s\S]*?import\('\.\/hud-shell\.css'\)/,
    'ensureHudSession() must dynamically load ./hud-shell.js and ./hud-shell.css in parallel',
  );
  assert.match(
    mainSrc,
    /if \(locale !== 'en'\)\s*\{\s*applyStaticLocale\(hudRoot\);/,
    'ensureHudSession() must localize hudRoot immediately after mount when locale is not en',
  );

  const openDistrictMatch = mainSrc.match(/async function openDistrict\(\)[\s\S]*?\n\}/);
  assert.ok(openDistrictMatch, 'expected openDistrict() in src/main.js');
  const openDistrictBody = openDistrictMatch[0];
  const districtReadyMatch = openDistrictBody.match(
    /const districtReady = [\s\S]*?\.then\(async \(\) => \{[\s\S]*?\n\s*\}\);/,
  );
  assert.ok(districtReadyMatch, 'expected districtReady callback in openDistrict()');
  const districtReadyBody = districtReadyMatch[0];
  assert.equal(
    (districtReadyBody.match(/\bapplyLocale\(\)/g) ?? []).length,
    0,
    'openDistrict() districtReady callback must not repeat applyLocale()',
  );
  assert.ok(
    districtReadyBody.includes('refreshDistrictLocale()'),
    'openDistrict() districtReady callback must call refreshDistrictLocale() instead of repeating applyLocale()',
  );
  const hudSrc = readFileSync(new URL('src/hud-session.js', root), 'utf8');
  assert.match(
    hudSrc,
    /if \(getLocale\(\) !== 'en'\)\s*\{\s*applyStaticLocale\(districtMapModal\);\s*\}/,
    'ensureDistrictMap() must localize #district-map-modal on first mount when locale is not en',
  );
  assert.match(
    hudSrc,
    /function registerLazyModalOverlay\([\s\S]*?if \(getLocale\(\) !== 'en'\)\s*\{\s*applyStaticLocale\(instance\.modal\);\s*\}/,
    'registerLazyModalOverlay() must localize lazy modals on first mount when locale is not en',
  );
  assert.match(
    hudSrc,
    /const controlsHelpModal = registerLazyModalOverlay\(\{\s*id:\s*'controls-help',/,
    'controls-help must be registered via registerLazyModalOverlay()',
  );
});

test('lazy modal mount helpers are idempotent and preserve dialog IDs and tab/close wiring', () => {
  assert.ok(DISTRICT_MAP_MODAL_HTML.includes('id="district-map-modal"'));
  assert.ok(CONTROLS_HELP_MODAL_HTML.includes('id="controls-help-modal"'));

  const mounted = new Map();
  const makeNode = (id = '') => {
    const listeners = new Map();
    const attrs = new Map();
    const classes = new Set();
    return {
      id,
      hidden: true,
      tabIndex: 0,
      focused: false,
      classList: {
        toggle: (name, force) => {
          if (force) classes.add(name);
          else classes.delete(name);
        },
        contains: (name) => classes.has(name),
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => attrs.get(k) ?? null,
      addEventListener: (type, fn) => {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatch: (type, event = {}) => {
        for (const fn of listeners.get(type) ?? []) fn(event);
      },
      focus() {
        this.focused = true;
      },
    };
  };

  const container = {
    appended: [],
    append(node) {
      this.appended.push(node);
      mounted.set(node.id, node);
    },
  };
  const fakeDoc = {
    getElementById: (id) => mounted.get(id) ?? null,
    createElement: () => ({
      _html: '',
      set innerHTML(val) {
        this._html = val;
        const idMatch = val.match(/id="([^"]+)"/);
        const node = makeNode(idMatch ? idMatch[1] : '');
        this.content = { firstElementChild: node };
      },
    }),
  };

  const mapA = mountDistrictMapModal(container, fakeDoc);
  const mapB = mountDistrictMapModal(container, fakeDoc);
  assert.equal(mapA, mapB, 'mountDistrictMapModal must be idempotent');
  assert.equal(container.appended.length, 1);

  const helpA = mountControlsHelpModal(container, fakeDoc);
  const helpB = mountControlsHelpModal(container, fakeDoc);
  assert.equal(helpA, helpB, 'mountControlsHelpModal must be idempotent');
  assert.equal(container.appended.length, 2);

  // Wire controls-help modal with tab switching, close, and focus trap
  for (const id of [
    'controls-help-backdrop',
    'controls-help-close',
    'controls-tab-keyboard',
    'controls-tab-touch',
    'controls-panel-keyboard',
    'controls-panel-touch',
  ]) {
    mounted.set(id, makeNode(id));
  }
  const closedReasons = [];
  let trapWired = false;
  const ctrl = createControlsHelpModal({
    container,
    doc: fakeDoc,
    isOpen: () => !helpA.hidden,
    onClose: (reason) => closedReasons.push(reason),
    wireFocusTrap: () => {
      trapWired = true;
    },
  });
  assert.equal(trapWired, true, 'createControlsHelpModal must wire focus trap');

  ctrl.open('touch');
  assert.equal(helpA.hidden, false);
  assert.equal(mounted.get('controls-panel-touch').hidden, false);
  assert.equal(mounted.get('controls-panel-keyboard').hidden, true);
  assert.equal(mounted.get('controls-help-close').focused, true);

  mounted.get('controls-help-backdrop').dispatch('click');
  mounted.get('controls-help-close').dispatch('click', { detail: 0 });
  assert.deepEqual(closedReasons, ['pointer', 'keyboard']);

  ctrl.close();
  assert.equal(helpA.hidden, true);
});

test('mountHudShell is idempotent and mounts post-entry icons and #hud without optional subtrees', () => {
  assert.ok(HUD_SHELL_HTML.includes('id="hud"'));
  assert.equal(HUD_SHELL_HTML.includes('id="photo-bar"'), false);
  assert.ok(PHOTO_SHELL_HTML.includes('id="photo-bar"'));
  const postEntrySymbols = [...HUD_SVG_SYMBOLS_HTML.matchAll(/<symbol\s+id="([^"]+)"/g)].map(
    (m) => m[1],
  );
  assert.equal(postEntrySymbols.length, 40, 'expected 40 post-entry SVG symbols in hud-shell.js');

  const mounted = new Map();
  const iconLibrary = {
    dataset: {},
    children: [],
    append(node) {
      this.children.push(node);
      if (node.id) mounted.set(node.id, node);
    },
  };
  const container = {
    appended: [],
    append(node) {
      this.appended.push(node);
      if (node.id) mounted.set(node.id, node);
    },
  };
  const fakeDoc = {
    getElementById: (id) => mounted.get(id) ?? null,
    querySelector: (sel) => (sel === '.icon-library' ? iconLibrary : null),
    createElementNS: () => ({
      _children: [],
      get firstChild() {
        return this._children[0] ?? null;
      },
      set innerHTML(val) {
        this._children = [...val.matchAll(/<(symbol|defs)\b[^>]*>/g)].map((m) => ({
          tagName: m[1],
          id: m[0].match(/id="([^"]+)"/)?.[1] ?? '',
        }));
        const origAppend = iconLibrary.append.bind(iconLibrary);
        iconLibrary.append = (node) => {
          this._children.shift();
          origAppend(node);
        };
      },
    }),
    createElement: () => ({
      set innerHTML(val) {
        const ids = [...val.matchAll(/<(?:section|div)\s+id="([^"]+)"/g)].map((m) => m[1]);
        const nodes = ids.map((id) => ({ id }));
        this.content = { firstElementChild: nodes[0], children: nodes };
      },
    }),
  };

  const first = mountHudShell(container, fakeDoc);
  const second = mountHudShell(container, fakeDoc);
  assert.equal(first.hudRoot, second.hudRoot, 'mountHudShell must be idempotent for #hud');
  assert.equal(first.photoRoot, undefined, 'mountHudShell must not eagerly mount #photo-bar');
  assert.equal(iconLibrary.dataset.hudIconsMounted, 'true');
  assert.equal(
    iconLibrary.children.length,
    41,
    'expected 40 symbols + 1 defs appended to .icon-library',
  );
});

test('Korean HUD load skips en HUD catalog and switching ko -> en updates static HUD text after en HUD resolves', async () => {
  const prevLocale = getLocale();
  const prevHadEnHud = hasLocaleMessages('en', 'hud');
  const prevHadKoStartup = hasLocaleMessages('ko', 'startup');
  const prevHadKoHud = hasLocaleMessages('ko', 'hud');

  let unsubscribe = null;
  try {
    registerLocaleMessages('en', null, 'hud');
    registerLocaleMessages('ko', null, 'all');

    setLocale('ko');
    await loadLocaleMessages('ko', 'startup');
    await loadLocaleMessages('ko', 'hud');

    assert.equal(
      hasLocaleMessages('ko', 'hud'),
      true,
      'Korean HUD session must load ko HUD messages',
    );
    assert.equal(
      hasLocaleMessages('en', 'hud'),
      false,
      'Korean HUD session must skip loading en HUD messages',
    );

    const hudTitleEl = { textContent: t('hud.brandTitle') };
    const koTitle = hudTitleEl.textContent;
    assert.notEqual(koTitle, 'hud.brandTitle', 'Korean HUD text must resolve from ko HUD catalog');
    assert.notEqual(koTitle, 'Land of the Dead', 'Korean HUD text must be localized in Korean');

    let appliedHudStaticLocale = 'ko';
    const observedTexts = [];
    let resolveEnHudApplied;
    const enHudApplied = new Promise((resolve) => {
      resolveEnHudApplied = resolve;
    });

    const applyHudStaticLocale = () => {
      const locale = getLocale();
      const hudStaticLocaleKey = hasLocaleMessages(locale, 'hud')
        ? locale
        : hasLocaleMessages('en', 'hud')
          ? 'en'
          : appliedHudStaticLocale;
      if (hudStaticLocaleKey !== appliedHudStaticLocale) {
        hudTitleEl.textContent = t('hud.brandTitle');
        appliedHudStaticLocale = hudStaticLocaleKey;
        if (locale === 'en' && hasLocaleMessages('en', 'hud')) {
          resolveEnHudApplied();
        }
      }
      observedTexts.push(hudTitleEl.textContent);
    };

    unsubscribe = subscribe(applyHudStaticLocale);

    setLocale('en');
    // Immediately after synchronous notification, en HUD is not yet loaded so static HUD must not show raw keys.
    assert.equal(
      observedTexts[0],
      koTitle,
      'static HUD text must not overwrite with raw keys before en HUD messages resolve',
    );
    assert.notEqual(
      hudTitleEl.textContent,
      'hud.brandTitle',
      'static HUD text must never expose raw i18n keys during ko -> en transition',
    );

    await enHudApplied;

    assert.equal(
      hasLocaleMessages('en', 'hud'),
      true,
      'switching from ko to en with active HUD scope must load en HUD messages on demand',
    );
    assert.equal(
      appliedHudStaticLocale,
      'en',
      'appliedHudStaticLocale must advance to en once en HUD messages resolve',
    );
    assert.equal(
      hudTitleEl.textContent,
      'Land of the Dead',
      'static HUD text must update to English once en HUD messages resolve',
    );
  } finally {
    unsubscribe?.();
    if (prevHadEnHud) await loadLocaleMessages('en', 'hud');
    if (prevHadKoStartup) await loadLocaleMessages('ko', 'startup');
    if (prevHadKoHud) await loadLocaleMessages('ko', 'hud');
    setLocale(prevLocale);
  }
});
