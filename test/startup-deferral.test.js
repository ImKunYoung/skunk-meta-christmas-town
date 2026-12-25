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

const root = new URL('../', import.meta.url);
const rootDir = fileURLToPath(root);

test('source index.html and src/style.css exclude deferred modals and photo CSS while preserving live regions and reduced-motion rules', () => {
  const indexHtml = readFileSync(new URL('index.html', root), 'utf8');
  const styleCss = readFileSync(new URL('src/style.css', root), 'utf8');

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
  assert.ok(indexHtml.includes('id="hud-live-polite"'), 'index.html must keep #hud-live-polite');
  assert.ok(
    indexHtml.includes('id="hud-live-assertive"'),
    'index.html must keep #hud-live-assertive',
  );

  for (const selector of ['.map-modal', '.help-modal', '.photo-bar']) {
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

  // Minified HTML must have no indentation newlines and must drop >40% from pre-optimization baseline.
  assert.equal(
    />\n\s+</.test(distHtml),
    false,
    'dist/index.html must collapse inter-tag whitespace newlines',
  );
  assert.ok(
    Buffer.byteLength(distHtml, 'utf8') < 65_000,
    `dist/index.html (${Buffer.byteLength(distHtml, 'utf8')} B) exceeds minified size budget`,
  );
  assert.equal(distHtml.includes('id="district-map-modal"'), false);
  assert.equal(distHtml.includes('id="controls-help-modal"'), false);

  // Inline spaces between phrasing elements must survive HTML minification (WCAG SC 2.5.3 Label in Name).
  assert.match(distHtml, /\s<kbd\b/, 'dist/index.html must preserve inline space before <kbd>');
  assert.match(
    distHtml,
    /id="hud-locale-toggle"[\s\S]*?<\/span> <span class="locale-pills">/,
    'dist/index.html must preserve inline space between #hud-locale-toggle label and locale pills',
  );

  // Initial render-blocking CSS must exclude deferred modal/photo selectors and keep reduced-motion rules.
  const indexCssName = assetFiles.find((name) => /^index-.*\.css$/.test(name));
  assert.ok(indexCssName, 'expected dist/assets/index-*.css');
  const indexCss = readFileSync(path.join(distAssetsDir, indexCssName), 'utf8');

  for (const selector of ['.map-modal', '.help-modal', '.photo-bar']) {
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

  // Separate CSS chunks must be emitted for District Map, Controls Help, and Photo Mode.
  for (const prefix of ['district-map-modal', 'controls-help-modal', 'photo-mode']) {
    const cssChunk = assetFiles.find((name) => new RegExp(`^${prefix}-.*\\.css$`).test(name));
    assert.ok(cssChunk, `expected separate ${prefix}-*.css chunk in dist/assets`);
    assert.equal(
      distHtml.includes(cssChunk),
      false,
      `dist/index.html must not eagerly link deferred ${cssChunk}`,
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
    /const arrivalStaticLocaleKey = hasLocaleMessages\(locale, 'startup'\) \? locale : 'en';\s*const hudStaticLocaleKey = hasLocaleMessages\(locale, 'hud'\) \? locale : 'en';\s*document\.title = t\('doc\.title'\);\s*if \(arrivalStaticLocaleKey !== appliedArrivalStaticLocale\)\s*\{\s*applyStaticLocale\(arrival\);\s*applyStaticLocale\(canvas\);\s*applyStaticLocale\(webglNotice\);\s*appliedArrivalStaticLocale = arrivalStaticLocaleKey;\s*\}\s*if \(hudStaticLocaleKey !== appliedHudStaticLocale\)\s*\{\s*applyStaticLocale\(hud\);\s*appliedHudStaticLocale = hudStaticLocaleKey;\s*\}/,
    'applyLocale() must track #arrival and #hud static DOM sweeps separately by startup/hud scope and skip when already applied',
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
    /if \(getLocale\(\) !== 'en'\)\s*\{\s*applyStaticLocale\(controlsHelp\.modal\);\s*\}/,
    'ensureControlsHelp() must localize #controls-help-modal on first mount when locale is not en',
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
