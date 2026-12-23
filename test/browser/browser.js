import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join as joinPath } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RUN_SPEED, WALK_SPEED } from '../../shared/navigation.js';
import {
  joinVisitor,
  launchBrowser,
  startCityServer,
  waitForJoinReady,
} from '../helpers/browser.js';

const require = createRequire(import.meta.url);
const axeSource = await readFile(require.resolve('axe-core'), 'utf8');

const saveEvidence = process.argv.includes('--save-evidence');
const customEvidenceDir = process.env.EVIDENCE_DIR;
let screenshotDir;
let cleanupScreenshotDir = false;
if (customEvidenceDir) {
  screenshotDir = customEvidenceDir;
  await mkdir(screenshotDir, { recursive: true });
} else if (saveEvidence) {
  screenshotDir = fileURLToPath(new URL('../../evidence/', import.meta.url));
  await mkdir(screenshotDir, { recursive: true });
} else {
  screenshotDir = await mkdtemp(joinPath(tmpdir(), 'coco-browser-evidence-'));
  cleanupScreenshotDir = true;
}
const screenshotPath = (name) => joinPath(screenshotDir, `${name}.jpg`);
const timeout = 60_000;
const errors = [];
let server;
let browser;

async function visit(width = 1440, height = 900, touch = false, initScript = null) {
  const deviceScaleFactor = saveEvidence ? 1 : 0.25;
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor,
    hasTouch: touch,
    isMobile: touch,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  if (initScript) await page.addInitScript({ content: initScript });
  await page.addInitScript(() => {
    const contexts = [];
    window.__audioContexts = contexts;
    const NativeAudioContext = window.AudioContext;
    if (!NativeAudioContext) return;
    class TrackedAudioContext extends NativeAudioContext {
      constructor(...args) {
        super(...args);
        contexts.push(this);
      }
    }
    window.AudioContext = TrackedAudioContext;
  });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await Promise.all([
    ...['ciudad.glb', 'draco_decoder'].map((resource) =>
      page.waitForResponse((r) => r.url().includes(resource) && r.ok(), { timeout }),
    ),
    page.goto(server.origin, { waitUntil: 'domcontentloaded' }),
  ]);
  await waitForJoinReady(page, { timeout });
  return { page, context };
}

function query(page, selector, pattern) {
  return page.waitForFunction(
    ([selector, value]) => document.querySelector(selector).textContent === value,
    [selector, pattern],
    { timeout, polling: 130 },
  );
}

function visibleName(page, name) {
  return page.locator('.avatar-name:not([hidden])').filter({ hasText: name });
}

async function send(page, line) {
  await page.getByRole('textbox', { name: 'Message' }).fill(line);
  await page.getByRole('button', { name: 'Send message' }).click();
}

async function shot(page, name) {
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  // The screenshot comes from the rendered page, not from the Blender viewport.
  const bytes = await page.screenshot({ type: 'jpeg', quality: 91 });
  await writeFile(screenshotPath(name), bytes);
}

async function runTo(page, key, attr, target, { decreasing = false, sprint = true } = {}) {
  if (sprint) await page.keyboard.down('Shift');
  await page.keyboard.down(key);
  try {
    await page.waitForFunction(
      ([attr, value, decreasing]) => {
        const current = Number(document.querySelector('#map-marker').getAttribute(attr));
        return decreasing ? current <= value : current >= value;
      },
      [attr, target, decreasing],
      { timeout: timeout * 5, polling: 70 },
    );
  } catch (cause) {
    const at = await page.locator('#map-marker').getAttribute(attr);
    const area = await page.locator('#location').textContent();
    throw new Error(`${key}: ${attr} stalled at ${at}, aiming for ${target} in ${area}`, { cause });
  } finally {
    await page.keyboard.up(key);
    if (sprint) await page.keyboard.up('Shift');
  }
}

async function coordinate(page, axis) {
  return Number(await page.locator('#map-marker').getAttribute(axis));
}

async function mouseAim(page, dx, dy) {
  const x = 710;
  const y = 390;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  const locked = await page.evaluate(
    () => document.pointerLockElement === document.querySelector('#world'),
  );
  if (dx || dy) await page.mouse.move(x + dx, y + dy, { steps: 5 });
  await page.mouse.up();
  return locked;
}

// The map publishes position periodically. Measure between two publications using
// capped frame time so a slow software renderer doesn't look like a slower stick.
function touchSpeed(page) {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const marker = document.querySelector('#map-marker');
        const north = () => Number(marker.getAttribute('cy'));
        const initial = north();
        let start;
        let previous;
        let elapsed = 0;
        const deadline = performance.now() + 5_000;
        function frame(time) {
          const position = north();
          if (start === undefined && position > initial) start = position;
          else if (start !== undefined) {
            elapsed += Math.min((time - previous) / 1000, 0.05);
            if (position - start >= 0.85) return resolve((position - start) / elapsed);
          }
          if (time >= deadline)
            return reject(new Error('Joystick did not sustain forward movement'));
          previous = time;
          requestAnimationFrame(frame);
        }
        requestAnimationFrame(frame);
      }),
  );
}

async function touchLayout(page) {
  const stick = await page.locator('.touch-controls').boundingBox();
  const chat = await page.locator('.chat').boundingBox();
  const map = await page.locator('.route').boundingBox();
  const bar = await page.locator('.top-bar').boundingBox();
  const panels = await page.locator('.side-panels').boundingBox();
  assert.ok(
    stick.x + stick.width < Math.min(chat.x, map.x),
    'Joystick must be left of both panels',
  );
  assert.ok(chat.y + chat.height < map.y, 'Chat must not cover the map');
  assert.ok(bar.y + bar.height < panels.y, 'Panels must stay below the top bar');
}

function boxesOverlap(a, b, tol = 0.5) {
  return (
    a.x + a.width > b.x + tol &&
    b.x + b.width > a.x + tol &&
    a.y + a.height > b.y + tol &&
    b.y + b.height > a.y + tol
  );
}

function assertInViewport(box, width, height, label, margin = 0) {
  assert.ok(
    box.x >= margin - 0.5 &&
      box.y >= margin - 0.5 &&
      box.x + box.width <= width - margin + 0.5 &&
      box.y + box.height <= height - margin + 0.5,
    `${label} escaped ${width}x${height} viewport (margin ${margin}): ${JSON.stringify(box)}`,
  );
}

async function assertHudLayout(page, width, height, touch) {
  const selectors = [
    '.top-bar',
    '.location',
    '#event-toast',
    '.controls',
    '#spot-action',
    '.touch-controls',
  ];
  if (touch) selectors.push('.side-panels');
  else selectors.push('.chat', '.route');
  const visible = [];
  for (const selector of selectors) {
    const locator = page.locator(selector);
    if (await locator.isVisible()) {
      const box = await locator.boundingBox();
      if (box && box.width > 0 && box.height > 0) {
        assertInViewport(box, width, height, `${selector} (${width}x${height}, touch=${touch})`);
        visible.push([selector, box]);
      }
    }
  }
  for (let i = 0; i < visible.length; i++) {
    for (let j = i + 1; j < visible.length; j++) {
      const [nameA, boxA] = visible[i];
      const [nameB, boxB] = visible[j];
      assert.equal(
        boxesOverlap(boxA, boxB),
        false,
        `${nameA} and ${nameB} overlap at ${width}x${height} (touch=${touch}): ${JSON.stringify(boxA)} vs ${JSON.stringify(boxB)}`,
      );
    }
  }

  // Empty #mic-status must collapse so it leaves no blank gap in the HUD stack.
  assert.equal(
    await page.locator('#mic-status').boundingBox(),
    null,
    '#mic-status:empty must collapse',
  );

  // All visible 3D nameplates in #names must stay clamped inside the viewport.
  const labels = await page
    .locator('#names > :not([hidden])')
    .evaluateAll((els) =>
      els.map((el) => ({ text: el.textContent, rect: el.getBoundingClientRect().toJSON() })),
    );
  assert.ok(labels.length > 0, `Expected at least one visible nameplate at ${width}x${height}`);
  for (const { text, rect } of labels) {
    assertInViewport(rect, width, height, `Nameplate "${text}"`, 7);
  }
}

async function walkToPrompt(page) {
  const promptVisible = () => {
    const el = document.querySelector('#spot-action');
    return Boolean(el && !el.hidden && document.querySelector('#names > :not([hidden])'));
  };
  await page.keyboard.down('ArrowUp');
  try {
    await page.waitForFunction(promptVisible, null, { timeout: timeout * 4, polling: 70 });
  } finally {
    await page.keyboard.up('ArrowUp');
  }
}

async function maybeCapture(page, name) {
  const dir = process.env.CAPTURE_DIR;
  if (!dir) return;
  await mkdir(dir, { recursive: true });
  await page.screenshot({ path: `${dir}/${name}.png` });
}

async function assertLocaleOptionContrast(page, selector, expectedLocale, label) {
  await page.waitForFunction(
    ([sel, locale]) => document.querySelector(sel)?.dataset.locale === locale,
    [selector, expectedLocale],
    { timeout },
  );
  const options = await page.locator(`${selector} .locale-opt`).evaluateAll((els) =>
    els.map((el) => {
      const style = getComputedStyle(el);
      return {
        lang: el.dataset.lang,
        active: el.classList.contains('active'),
        color: style.color,
        opacity: style.opacity,
        textDecorationLine: style.textDecorationLine,
      };
    }),
  );
  assert.equal(options.length, 2, `Expected 2 .locale-opt elements in ${selector} (${label})`);
  for (const opt of options) {
    assert.equal(
      opt.opacity,
      '1',
      `Expected full opacity on ${selector} .locale-opt[data-lang="${opt.lang}"] (${label}, locale=${expectedLocale}), got ${opt.opacity}`,
    );
    const shouldBeActive = opt.lang === expectedLocale;
    assert.equal(
      opt.active,
      shouldBeActive,
      `Expected active=${shouldBeActive} on ${selector} .locale-opt[data-lang="${opt.lang}"] (${label}, locale=${expectedLocale})`,
    );
    assert.equal(
      opt.color,
      shouldBeActive ? 'rgb(246, 186, 112)' : 'rgb(192, 172, 190)',
      `Expected accessible foreground color on ${selector} .locale-opt[data-lang="${opt.lang}"] (${label}, locale=${expectedLocale}), got ${opt.color}`,
    );
    assert.equal(
      opt.textDecorationLine.includes('underline'),
      shouldBeActive,
      `Expected underline=${shouldBeActive} on ${selector} .locale-opt[data-lang="${opt.lang}"] (${label}, locale=${expectedLocale}), got ${opt.textDecorationLine}`,
    );
  }
  const contrast = await page.evaluate(async (sel) => {
    const results = await window.axe.run(sel, {
      runOnly: { type: 'rule', values: ['color-contrast'] },
    });
    return {
      violations: results.violations.map((v) => ({
        id: v.id,
        nodes: v.nodes.map((n) => ({ target: n.target, failureSummary: n.failureSummary })),
      })),
      passes: results.passes.reduce((count, p) => count + p.nodes.length, 0),
      incomplete: results.incomplete.reduce((count, p) => count + p.nodes.length, 0),
    };
  }, selector);
  assert.deepEqual(
    contrast.violations,
    [],
    `Expected zero axe-core color-contrast violations on ${selector} (${label}, locale=${expectedLocale}): ${JSON.stringify(contrast.violations)}`,
  );
  if (selector === '#hud-locale-toggle') {
    assert.equal(
      await page.locator(selector).isVisible(),
      true,
      `Expected ${selector} to be visible inside open #audio-settings (${label}, locale=${expectedLocale})`,
    );
    assert.ok(
      contrast.passes + contrast.incomplete >= 2,
      `Expected axe-core color-contrast to evaluate both .locale-opt nodes in ${selector} (${label}, locale=${expectedLocale}), got ${contrast.passes} passes and ${contrast.incomplete} incomplete`,
    );
  }
}

async function localeOptionContrast() {
  const session = await visit(390, 844, false, axeSource);
  try {
    const { page } = session;
    for (const [width, height, tag] of [
      [390, 844, 'mobile-390x844'],
      [1280, 800, 'desktop-1280x800'],
    ]) {
      await page.setViewportSize({ width, height });
      await assertLocaleOptionContrast(page, '#arrival-locale-toggle', 'en', tag);
      await page.locator('#arrival-locale-toggle').dispatchEvent('click');
      await assertLocaleOptionContrast(page, '#arrival-locale-toggle', 'ko', tag);
      await page.locator('#arrival-locale-toggle').dispatchEvent('click');
      await assertLocaleOptionContrast(page, '#arrival-locale-toggle', 'en', tag);
    }

    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => {
      document.querySelector('#visitor-name').value = 'Sol';
      document.querySelector('#join-button').click();
    });
    await page.locator('#hud').waitFor({ state: 'visible', timeout });
    await page.evaluate(() => {
      document.querySelector('#audio-settings').open = true;
    });

    for (const [width, height, tag] of [
      [390, 844, 'mobile-390x844'],
      [1280, 800, 'desktop-1280x800'],
    ]) {
      await page.setViewportSize({ width, height });
      await assertLocaleOptionContrast(page, '#hud-locale-toggle', 'en', tag);
      await page.locator('#hud-locale-toggle').dispatchEvent('click');
      await assertLocaleOptionContrast(page, '#hud-locale-toggle', 'ko', tag);
      await page.locator('#hud-locale-toggle').dispatchEvent('click');
      await assertLocaleOptionContrast(page, '#hud-locale-toggle', 'en', tag);
    }
  } finally {
    await session.context.close();
  }
  console.log(
    'Locale option contrast: verified opacity=1, active underline, and axe-core color-contrast passes for #arrival-locale-toggle and #hud-locale-toggle in en/ko at 1280x800 and 390x844.',
  );
}

async function responsiveHud(mode = 'all') {
  if (mode === 'all' || mode === 'pointer') {
    const nonTouch = await visit(390, 844, false);
    try {
      const { page } = nonTouch;
      const inputBox = await page.locator('#visitor-name').boundingBox();
      const buttonBox = await page.locator('#join-button').boundingBox();
      assert.ok(
        buttonBox.y >= inputBox.y + inputBox.height - 0.5,
        `Expected stacked .entry-field at 390x844: input=${JSON.stringify(inputBox)} button=${JSON.stringify(buttonBox)}`,
      );
      assert.ok(
        Math.abs(inputBox.width - buttonBox.width) <= 2,
        'Expected full-width stacked controls at 390x844',
      );
      await maybeCapture(page, 'arrival-mobile-390');

      await joinVisitor(page, { name: 'Elena', joinReadyTimeout: timeout, readyTimeout: timeout });

      assert.equal(await page.locator('#audio-toggle').getAttribute('title'), 'Music on');
      assert.equal(await page.locator('#mic-toggle').getAttribute('title'), 'Mic off');
      await page.locator('#audio-toggle').click();
      assert.equal(await page.locator('#audio-toggle').getAttribute('title'), 'Music off');
      await page.locator('#audio-toggle').click();
      assert.equal(await page.locator('#audio-toggle').getAttribute('title'), 'Music on');

      const chevron = await page.locator('.presence .chevron').boundingBox();
      assert.ok(
        chevron && chevron.width > 0 && chevron.height > 0,
        'Expected visible .presence .chevron at 390x844',
      );

      // Walk north on Marigold Bridge until Héctor's interaction prompt appears.
      await walkToPrompt(page);
      assert.equal(
        await page.locator('#spot-action kbd').count(),
        1,
        'Expected <kbd>E</kbd> badge in #spot-action on pointer devices',
      );

      for (const [width, height, tag] of [
        [390, 844, 'hud-mobile-390'],
        [768, 1024, 'hud-tablet-768'],
        [1280, 800, 'hud-desktop-1280'],
      ]) {
        await page.setViewportSize({ width, height });
        await page.evaluate(
          () =>
            new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
        );
        if (await page.locator('#spot-action').isVisible()) {
          await page.locator('#spot-action').dispatchEvent('click');
          await page.locator('#event-toast').waitFor({ state: 'visible', timeout });
        }
        await assertHudLayout(page, width, height, false);
        await maybeCapture(page, tag);
      }
    } finally {
      await nonTouch.context.close();
    }
  }

  if (mode === 'all' || mode === 'touch') {
    const touchCtx = await visit(390, 844, true);
    try {
      const { page } = touchCtx;
      await joinVisitor(page, { name: 'Elena', joinReadyTimeout: timeout, readyTimeout: timeout });
      await walkToPrompt(page);
      assert.equal(
        await page.locator('#spot-action kbd').count(),
        0,
        'Expected no <kbd> badge in #spot-action on coarse pointer devices',
      );

      await page.locator('#spot-action').dispatchEvent('click');
      await page.locator('#event-toast').waitFor({ state: 'visible', timeout });

      await assertHudLayout(page, 390, 844, true);
      await maybeCapture(page, 'hud-touch-390');
      const actionBox = await page.locator('#spot-action').boundingBox();
      const panelsBox = await page.locator('.side-panels').boundingBox();
      const stickBox = await page.locator('.touch-controls').boundingBox();
      assert.ok(
        actionBox.y + actionBox.height <= panelsBox.y + 0.5,
        `Expected #spot-action above .side-panels: ${JSON.stringify(actionBox)} vs ${JSON.stringify(panelsBox)}`,
      );
      assert.ok(
        actionBox.y + actionBox.height <= stickBox.y + 0.5 || !boxesOverlap(actionBox, stickBox),
        `Expected #spot-action unobstructed by .touch-controls: ${JSON.stringify(actionBox)} vs ${JSON.stringify(stickBox)}`,
      );
    } finally {
      await touchCtx.context.close();
    }
  }
  console.log(
    `Responsive HUD (${mode}): verified non-overlapping flow bands, touch prompt, tooltips/chevron, stacked entry, and clamped nameplates.`,
  );
}

async function touchWalk({ page, context }) {
  const input = await context.newCDPSession(page);
  const touch = (type, ...touchPoints) =>
    input.send('Input.dispatchTouchEvent', { type, touchPoints });
  const { x, y, width, height } = await page.locator('#joystick').boundingBox();
  const point = (dx, dy) => ({ id: 1, x: x + width / 2 + dx, y: y + height / 2 + dy });
  const position = () => page.locator('#map-aim').getAttribute('transform');
  const resting = async () => {
    // Let the final pre-release position publish before checking for drift.
    await page.waitForTimeout(120);
    const stopped = await position();
    await page.waitForTimeout(260);
    assert.equal(await position(), stopped);
  };

  const initial = await position();
  await touch('touchStart', point(0, 0));
  await resting();
  assert.equal(await position(), initial, 'Centered stick must not move');
  await touch('touchMove', point(0, -10));
  const slow = await touchSpeed(page);
  assert.ok(Math.abs(slow - WALK_SPEED) < 0.5, `Near-center drag: ${slow} units/s`);
  await touch('touchMove', point(0, -80));
  const fast = await touchSpeed(page);
  assert.ok(Math.abs(fast - RUN_SPEED) < 0.5, `Full drag: ${fast} units/s`);

  const east = await coordinate(page, 'cx');
  const north = await coordinate(page, 'cy');
  await touch('touchMove', point(30, -30));
  await page.waitForFunction(
    ([east, north]) => {
      const marker = document.querySelector('#map-marker');
      return (
        Number(marker.getAttribute('cx')) > east + 0.3 &&
        Number(marker.getAttribute('cy')) > north + 0.3
      );
    },
    [east, north],
    { timeout: 5_000 },
  );

  const look = { id: 2, x: 325, y: 336 };
  await touch('touchStart', point(0, -50), look);
  await touch('touchMove', point(0, -50), { ...look, x: look.x + 65 });
  await page.waitForFunction(
    () => {
      const turn = document
        .querySelector('#map-aim')
        .getAttribute('transform')
        .match(/rotate\(([-.0-9]+)\)/);
      return Number(turn?.[1]) < -12;
    },
    null,
    { timeout: 5_000 },
  );
  const afterLook = await coordinate(page, 'cy');
  await page.waitForFunction(
    (north) => Number(document.querySelector('#map-marker').getAttribute('cy')) > north + 0.5,
    afterLook,
    { timeout: 5_000 },
  );
  await touch('touchEnd');
  await resting();
  assert.equal(await page.evaluate(() => document.pointerLockElement), null);

  await touch('touchStart', point(0, 28));
  await touchBackward(page);
  await touch('touchCancel');
  await resting();

  await touch('touchStart', point(0, 28));
  await touchBackward(page);
  await page.setViewportSize({ width: 740, height: 320 });
  await touch('touchMove', { id: 1, x: 60, y: 240 });
  await resting();
  await touch('touchEnd');
}

async function touchBackward(page) {
  const north = await coordinate(page, 'cy');
  await page.waitForFunction(
    (north) => Number(document.querySelector('#map-marker').getAttribute('cy')) < north - 0.3,
    north,
    { timeout: 5_000 },
  );
}

async function mobileControls(saveEvidence = false) {
  const mobile = await visit(436, 748, true);
  const { page, context } = mobile;
  try {
    await joinVisitor(page, { name: 'Mar', joinReadyTimeout: timeout, readyTimeout: timeout });
    assert.equal(await page.locator('#chat-toggle').getAttribute('aria-expanded'), 'false');
    assert.equal(await page.locator('#chat-body').isVisible(), false);
    await touchLayout(page);
    await page.getByRole('button', { name: 'Show chat' }).tap();
    assert.ok(await page.locator('#chat-body').isVisible());
    await touchLayout(page);
    await page.getByRole('button', { name: 'Hide chat' }).tap();
    await touchWalk(mobile);
    if (saveEvidence) {
      await page.setViewportSize({ width: 436, height: 748 });
      await shot(page, '08-touch-look');
    }
    for (const [width, height] of [
      [320, 568],
      [740, 320],
    ]) {
      await page.setViewportSize({ width, height });
      await touchLayout(page);
      await page.getByRole('button', { name: 'Show chat' }).tap();
      await touchLayout(page);
      await page.getByRole('button', { name: 'Hide chat' }).tap();
    }
    // Emulate the shorter layout viewport left by an on-screen keyboard.
    await page.getByRole('button', { name: 'Show chat' }).tap();
    const message = page.getByRole('textbox', { name: 'Message' });
    await message.tap();
    await page.setViewportSize({ width: 740, height: 200 });
    await touchLayout(page);
    await send(page, 'Short viewport chat');
    await page
      .locator('#chat-log li')
      .filter({ hasText: 'Short viewport chat' })
      .waitFor({ timeout });
  } finally {
    await context.close();
  }
  console.log(
    'Mobile joystick: neutral, variable speed, diagonal and reverse movement, simultaneous touch look, release/cancel/resize, and chat layout on short viewports.',
  );
}

const ALLOWED_LOCAL_STORAGE_KEYS = ['coco.exploration.v1'];

async function noStorage({ page, context }) {
  assert.deepEqual(await context.cookies(), []);
  assert.deepEqual(
    await page.evaluate(async (allowedKeys) => {
      const allowed = new Set(allowedKeys);
      const unexpectedLocalKeys = Object.keys(localStorage).filter((key) => !allowed.has(key));
      return [
        unexpectedLocalKeys,
        sessionStorage.length,
        (await indexedDB.databases()).length,
        (await caches.keys()).length,
      ];
    }, ALLOWED_LOCAL_STORAGE_KEYS),
    [[], 0, 0, 0],
  );
}

async function districtTour() {
  const { port } = server;
  const a = await visit();
  const staticLangs = await a.page.evaluate(() => {
    const eyebrow = document.querySelector('.entry-eyebrow');
    const rules = [...eyebrow.querySelectorAll('span')].map((el) =>
      Math.round(el.getBoundingClientRect().width),
    );
    return {
      eyebrowLang: eyebrow.getAttribute('lang'),
      eyebrowRules: rules,
      footerEs: document.querySelector('.entry-footer span[lang="es"]')?.textContent,
      worldLabelLang: document.querySelector('.world-label')?.getAttribute('lang'),
      initialRouteLang: document.querySelector('#route-name')?.getAttribute('lang'),
      initialRouteText: document.querySelector('#route-name')?.textContent,
    };
  });
  assert.equal(staticLangs.eyebrowLang, 'es');
  assert.equal(staticLangs.eyebrowRules.length, 2);
  assert.ok(
    staticLangs.eyebrowRules.every((w) => w >= 20),
    `expected decorative eyebrow lines, got ${staticLangs.eyebrowRules}`,
  );
  assert.equal(staticLangs.footerEs, '01 / PUENTE DE FLORES');
  assert.equal(staticLangs.worldLabelLang, 'es');
  assert.equal(staticLangs.initialRouteLang, 'es');
  assert.equal(staticLangs.initialRouteText, 'Puente de Flores');
  assert.equal(await a.page.locator('#audio-toggle').getAttribute('data-state'), 'off');
  assert.equal(await a.page.locator('#audio-toggle').getAttribute('aria-pressed'), 'false');
  assert.equal(await a.page.locator('#audio-label').textContent(), 'Music off');
  await shot(a.page, '01-arrival-vista');
  const arrivalRender = await a.page.evaluate(() =>
    document.querySelector('#world')?.__renderInfo?.(),
  );
  assert.ok(
    arrivalRender && arrivalRender.calls > 0,
    `expected positive WebGL draw calls, got ${JSON.stringify(arrivalRender)}`,
  );
  assert.ok(
    arrivalRender.calls <= 400,
    `expected total draw calls <= 400 after BatchedMesh optimization (was 1,600+), got ${arrivalRender.calls}`,
  );
  assert.equal(
    arrivalRender.cityBatches,
    73,
    `expected 73 static city BatchedMesh draw-call objects, got ${arrivalRender.cityBatches}`,
  );
  assert.equal(
    arrivalRender.cityNodes,
    74,
    `expected 74 static city scene-graph nodes, got ${arrivalRender.cityNodes}`,
  );
  console.log(
    `Arrival vista WebGL draw calls: ${arrivalRender.calls} (${arrivalRender.cityBatches} static city batches, ${arrivalRender.cityNodes} static nodes, ${arrivalRender.triangles} triangles).`,
  );
  assert.equal(
    await a.page.locator('#audio-toggle').isVisible(),
    false,
    'Audio toggle stays hidden on arrival',
  );
  const nameBox = await a.page.getByLabel('Your visitor name').boundingBox();
  await a.page.mouse.click(nameBox.x + nameBox.width / 2, nameBox.y + nameBox.height / 2);
  await a.page.keyboard.type('Sol');
  await a.page.keyboard.press('ArrowUp');
  await a.page.mouse.click(24, 24);
  await a.page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  assert.equal(
    await a.page.evaluate(() => window.__audioContexts.length),
    0,
    'Arrival input must not unlock audio before join',
  );
  await joinVisitor(a.page, { name: 'Sol', joinReadyTimeout: timeout, readyTimeout: timeout });
  const bridgeRoute = await a.page.evaluate(() => ({
    parentLang: document.querySelector('#route-name').getAttribute('lang'),
    text: document.querySelector('#route-name').textContent,
    es: document.querySelector('#route-name span[lang="es"]')?.textContent,
    ko: document.querySelector('#route-name span[lang="ko"]')?.textContent,
  }));
  assert.equal(bridgeRoute.parentLang, null);
  assert.equal(bridgeRoute.text, 'Puente de Flores');
  assert.equal(bridgeRoute.es, 'Puente de Flores');
  assert.equal(bridgeRoute.ko, undefined);
  assert.equal(
    await a.page.locator('#audio-toggle').isVisible(),
    true,
    'Audio toggle is visible after join',
  );
  await a.page.waitForFunction(
    () => window.__audioContexts.length > 0 && window.__audioContexts[0].state === 'running',
    null,
    { timeout },
  );
  console.log(
    'Arrival audio gate: pointer/key interactions kept AudioContext locked until explicit join.',
  );
  assert.equal(
    await a.page.evaluate(() => document.activeElement?.id),
    'hud-title',
    'joining should focus #hud-title',
  );
  await a.page.waitForFunction(
    () => document.querySelector('#audio-toggle').dataset.state === 'on',
    null,
    { timeout },
  );
  assert.equal(await a.page.locator('#audio-toggle').getAttribute('aria-pressed'), 'true');
  assert.equal(await a.page.locator('#audio-label').textContent(), 'Music on');

  // Clicking HUD buttons should return focus to #world so Enter reliably opens chat.
  await a.page.locator('#audio-toggle').click();
  assert.equal(await a.page.locator('#audio-toggle').getAttribute('data-state'), 'off');
  assert.equal(await a.page.evaluate(() => document.activeElement?.id), 'world');
  await a.page.locator('#audio-toggle').click();
  assert.equal(await a.page.locator('#audio-toggle').getAttribute('data-state'), 'on');
  assert.equal(await a.page.evaluate(() => document.activeElement?.id), 'world');
  await a.page.locator('#chat-toggle').click();
  assert.equal(await a.page.evaluate(() => document.activeElement?.id), 'world');
  await a.page.keyboard.press('Enter');
  await a.page.waitForFunction(
    () => document.activeElement === document.querySelector('#chat-input'),
    null,
    { timeout },
  );
  await a.page.keyboard.press('Escape');
  assert.equal(await a.page.evaluate(() => document.activeElement?.id), 'world');

  // Keyboard-focused HUD controls should return focus to #world on Escape so Enter opens chat.
  await a.page.locator('#audio-toggle').focus();
  assert.equal(await a.page.evaluate(() => document.activeElement?.id), 'audio-toggle');
  await a.page.keyboard.press('Escape');
  assert.equal(await a.page.evaluate(() => document.activeElement?.id), 'world');
  await a.page.keyboard.press('Enter');
  await a.page.waitForFunction(
    () => document.activeElement === document.querySelector('#chat-input'),
    null,
    { timeout },
  );
  await a.page.keyboard.press('Escape');
  const b = await visit(1040, 720);
  await joinVisitor(b.page, {
    name: 'Luna',
    joinReadyTimeout: timeout,
    clickStrategy: 'dispatchEvent',
    readyTimeout: timeout,
  });
  await Promise.all([query(a.page, '#presence-count', '2'), query(b.page, '#presence-count', '2')]);

  // Verify #roster renders both visitors, remote controls, and updates cleanly across locale toggles.
  const rosterCheck = await a.page.evaluate(() => {
    const summary = document.querySelector('.presence-card > summary');
    summary?.click();
    const readState = () => {
      const rows = [...document.querySelectorAll('#roster li')];
      const selfRow = document.querySelector('#roster li[data-own="true"]');
      const remoteRow = document.querySelector('#roster li:not([data-own="true"])');
      const muteBtn = remoteRow?.querySelector('.roster-mute');
      const locateBtn = remoteRow?.querySelector('.roster-locate');
      const muteRect = muteBtn?.getBoundingClientRect();
      const locateRect = locateBtn?.getBoundingClientRect();
      return {
        rowCount: rows.length,
        selfCount: document.querySelectorAll('#roster li[data-own="true"]').length,
        remoteCount: document.querySelectorAll('#roster li:not([data-own="true"])').length,
        selfName: selfRow?.querySelector('.roster-name')?.textContent ?? null,
        selfMuteCount: selfRow?.querySelectorAll('.roster-mute').length ?? -1,
        selfLocateCount: selfRow?.querySelectorAll('.roster-locate').length ?? -1,
        remoteName: remoteRow?.querySelector('.roster-name')?.textContent ?? null,
        muteVisible: Boolean(muteRect && muteRect.width > 0 && muteRect.height > 0),
        locateVisible: Boolean(locateRect && locateRect.width > 0 && locateRect.height > 0),
        locateText: locateBtn?.textContent ?? null,
        mutePressed: muteBtn?.getAttribute('aria-pressed') ?? null,
      };
    };
    const initial = readState();
    const muteBtn = document.querySelector('#roster li:not([data-own="true"]) .roster-mute');
    muteBtn?.click();
    const muteAfterFirst = muteBtn?.getAttribute('aria-pressed') ?? null;
    muteBtn?.click();
    const muteAfterSecond = muteBtn?.getAttribute('aria-pressed') ?? null;

    const localeToggle = document.querySelector('#hud-locale-toggle');
    localeToggle?.click();
    const koLocale = localeToggle?.dataset.locale ?? null;
    const ko = readState();

    localeToggle?.click();
    const enLocale = localeToggle?.dataset.locale ?? null;
    const en = readState();
    localStorage.removeItem('coco-locale');

    summary?.click();
    return { initial, muteAfterFirst, muteAfterSecond, koLocale, ko, enLocale, en };
  });
  assert.equal(rosterCheck.initial.rowCount, 2);
  assert.equal(rosterCheck.initial.selfCount, 1);
  assert.equal(rosterCheck.initial.remoteCount, 1);
  assert.equal(rosterCheck.initial.selfName, 'Sol (you)');
  assert.equal(rosterCheck.initial.selfMuteCount, 0);
  assert.equal(rosterCheck.initial.selfLocateCount, 0);
  assert.equal(rosterCheck.initial.remoteName, 'Luna');
  assert.equal(rosterCheck.initial.muteVisible, true);
  assert.equal(rosterCheck.initial.locateVisible, true);
  assert.equal(rosterCheck.initial.locateText, 'Locate');
  assert.equal(rosterCheck.initial.mutePressed, 'false');
  assert.equal(rosterCheck.muteAfterFirst, 'true');
  assert.equal(rosterCheck.muteAfterSecond, 'false');
  assert.equal(rosterCheck.koLocale, 'ko');
  assert.equal(rosterCheck.ko.rowCount, 2);
  assert.equal(rosterCheck.ko.selfName, 'Sol (나)');
  assert.equal(rosterCheck.ko.remoteName, 'Luna');
  assert.equal(rosterCheck.ko.locateText, '찾기');
  assert.equal(rosterCheck.enLocale, 'en');
  assert.equal(rosterCheck.en.rowCount, 2);
  assert.equal(rosterCheck.en.selfName, 'Sol (you)');
  assert.equal(rosterCheck.en.locateText, 'Locate');
  assert.deepEqual(errors, []);
  console.log(
    'Multiplayer roster: verified 2 visitor rows, Luna mute/locate controls, and EN/KO locale refresh with zero page errors.',
  );
  await b.page.bringToFront();
  await runTo(b.page, 'ArrowUp', 'cy', 9.5);
  await visibleName(a.page, 'Luna').waitFor({ timeout });
  const before = await visibleName(a.page, 'Luna').boundingBox();
  await runTo(b.page, 'ArrowUp', 'cy', 13);
  await a.page.waitForFunction(
    ([x0, y0]) => {
      const label = [...document.querySelectorAll('.avatar-name:not([hidden])')].find(
        (el) => el.textContent === 'Luna',
      );
      if (!label) return false;
      const { x, y } = label.getBoundingClientRect();
      return Math.hypot(x - x0, y - y0) > 10;
    },
    [before.x, before.y],
    { timeout, polling: 130 },
  );
  assert.equal(await visibleName(a.page, 'Sol').count(), 0);
  await a.page.bringToFront();
  const chatCapture = await mouseAim(a.page, 0, 0);
  await a.page.keyboard.press('Enter');
  await a.page.waitForFunction(
    () =>
      document.activeElement === document.querySelector('#chat-input') &&
      !document.pointerLockElement,
    null,
    { timeout },
  );
  const northBeforeChat = await coordinate(a.page, 'cy');
  await a.page.keyboard.type('wasd');
  assert.equal(await a.page.getByRole('textbox', { name: 'Message' }).inputValue(), 'wasd');
  assert.equal(await coordinate(a.page, 'cy'), northBeforeChat);
  await a.page.getByRole('textbox', { name: 'Message' }).fill('');
  await a.page.keyboard.press('Escape');
  assert.equal(await a.page.evaluate(() => document.activeElement?.id), 'world');
  console.log(
    `First-person chat: Enter focused chat and released ${chatCapture ? 'pointer lock' : 'look controls'}; typing did not move the visitor; Escape blurred chat.`,
  );

  const literal = '<b>Viva la luz</b>';
  // Rapid second send within 430 ms should display inline cooldown notice and preserve draft text.
  const cooldownCheck = await a.page.evaluate((firstMessage) => {
    const input = document.querySelector('#chat-input');
    const form = document.querySelector('#chat-form');
    const submit = (value) => {
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      form.requestSubmit();
    };
    submit(firstMessage);
    submit('Draft during cooldown');
    return {
      draft: input.value,
      status: document.querySelector('#chat-status').textContent.trim(),
    };
  }, literal);
  assert.equal(cooldownCheck.draft, 'Draft during cooldown');
  assert.ok(cooldownCheck.status.length > 0, 'expected inline cooldown notice after rapid send');
  await b.page.locator('#chat-log').getByText(literal, { exact: false }).waitFor({ timeout });
  assert.equal(await b.page.locator('#chat-log b').count(), 0);
  await a.page.waitForTimeout(460);
  await a.page.getByRole('button', { name: 'Send message' }).dispatchEvent('click');
  await b.page
    .locator('#chat-log')
    .getByText('Draft during cooldown', { exact: false })
    .waitFor({ timeout });
  assert.equal(await a.page.locator('#chat-status').textContent(), '');

  await send(b.page, 'Meet me at the ofrenda.');
  await a.page
    .locator('#chat-log')
    .getByText('Meet me at the ofrenda.', { exact: false })
    .waitFor({ timeout });
  await noStorage(a);
  await noStorage(b);
  await shot(a.page, '02-marigold-bridge-multiplayer');
  await a.page.keyboard.press('Escape');
  await runTo(a.page, 'ArrowUp', 'cy', 19);
  await visibleName(b.page, 'Sol').waitFor({ timeout });
  console.log(
    'Two Chrome contexts saw each other from first person and saw remote movement; two-way text chat and no browser storage.',
  );

  await b.page.getByRole('button', { name: 'Leave' }).click();
  await b.page.waitForFunction(() => window.__audioContexts[0]?.state === 'suspended', null, {
    timeout,
  });
  await query(a.page, '#presence-count', '1');
  await visibleName(a.page, 'Luna').waitFor({ state: 'detached', timeout });
  assert.equal(await a.page.locator('#roster li').count(), 1);
  assert.equal(await b.page.locator('#chat-log li').count(), 0);
  await joinVisitor(b.page, {
    name: 'Luna',
    joinReadyTimeout: timeout,
    clickStrategy: 'dispatchEvent',
    readyTimeout: timeout,
  });
  await b.page.waitForFunction(() => window.__audioContexts[0]?.state === 'running', null, {
    timeout,
  });
  await query(a.page, '#presence-count', '2');
  assert.equal(await a.page.locator('#roster li').count(), 2);
  assert.equal(await a.page.locator('#roster li:not([data-own="true"]) .roster-mute').count(), 1);
  assert.equal(await a.page.locator('#roster li:not([data-own="true"]) .roster-locate').count(), 1);
  assert.equal(await b.page.locator('#chat-log li').count(), 3);
  await b.context.close();
  await query(a.page, '#presence-count', '1');
  await visibleName(a.page, 'Luna').waitFor({ state: 'detached', timeout });
  assert.equal(await a.page.locator('#roster li').count(), 1);
  const c = await visit(1040, 720);
  await joinVisitor(c.page, {
    name: 'Luna',
    joinReadyTimeout: timeout,
    clickStrategy: 'dispatchEvent',
    readyTimeout: timeout,
  });
  await query(a.page, '#presence-count', '2');
  assert.equal(await a.page.locator('#roster li').count(), 2);
  assert.equal(await c.page.locator('#chat-log li').count(), 3);
  await noStorage(c);
  await c.context.close();
  console.log(
    'Leave button and abrupt browser closure both cleared the avatar; rejoins received the 3-message server chat history.',
  );

  await a.page.bringToFront();
  await runTo(a.page, 'ArrowUp', 'cy', 44);
  await query(a.page, '#location', 'Arrival Gate');
  const gateLangs = await a.page.evaluate(() => {
    const route = document.querySelector('#route-name');
    const span = route.querySelector('span[lang]');
    return {
      routeLang: route.getAttribute('lang'),
      routeText: route.textContent,
      routeSpanLang: span?.getAttribute('lang'),
      routeSpanText: span?.textContent,
      toastHidden: document.querySelector('#event-toast').hidden,
    };
  });
  assert.equal(gateLangs.routeLang, null);
  assert.ok(
    ['es', 'ko'].includes(gateLangs.routeSpanLang),
    `expected a lang-tagged route span, got ${gateLangs.routeSpanLang}`,
  );
  assert.equal(gateLangs.routeSpanText, gateLangs.routeText);
  assert.equal(gateLangs.toastHidden, false);
  await runTo(a.page, 'ArrowUp', 'cy', 60);
  await query(a.page, '#location', 'Lantern Street');
  await runTo(a.page, 'ArrowUp', 'cy', 69.2);
  const npcPrompt = await a.page
    .waitForFunction(
      () => {
        const el = document.querySelector('#spot-action');
        const span = el && !el.hidden && el.querySelector('span[lang]');
        return span
          ? { text: el.textContent, lang: span.getAttribute('lang'), spanText: span.textContent }
          : null;
      },
      null,
      { timeout },
    )
    .then((handle) => handle.jsonValue());
  assert.ok(
    ['es', 'ko'].includes(npcPrompt.lang),
    `expected a lang-tagged NPC role in #spot-action, got ${npcPrompt.text}`,
  );
  await a.page.keyboard.press('KeyE');
  await a.page.waitForFunction(
    () => {
      const toast = document.querySelector('#event-toast');
      return toast && !toast.hidden && toast.querySelector('span[lang="es"], span[lang="ko"]');
    },
    null,
    { timeout },
  );
  console.log(
    `Multilingual lang tags verified: static lang="es", #route-name, #spot-action (${npcPrompt.spanText}), and #event-toast.`,
  );
  await runTo(a.page, 'ArrowUp', 'cy', 73.2);
  await query(a.page, '#location', 'Plaza of Memories');
  await a.page.getByRole('button', { name: 'Hide chat' }).click();
  await shot(a.page, '03-plaza-street-level');
  await runTo(a.page, 'ArrowUp', 'cy', 75.25, { sprint: false });
  await runTo(a.page, 'KeyD', 'cx', 9.15, { sprint: false });
  await runTo(a.page, 'ArrowUp', 'cy', 80.15, { sprint: false });
  await shot(a.page, '07-plaza-alebrije');
  await runTo(a.page, 'KeyD', 'cx', 27.69, { sprint: false });
  await query(a.page, '#location', 'East Lookout');
  await runTo(a.page, 'ArrowUp', 'cy', 86.12);
  await query(a.page, '#location', 'Belfry Walk');
  await shot(a.page, '04-belfry-walk');
  await runTo(a.page, 'ArrowUp', 'cy', 103);
  await query(a.page, '#location', 'Terrace Stair');
  await runTo(a.page, 'ArrowUp', 'cy', 112.6);
  await query(a.page, '#location', 'Lantern Quarter');
  await runTo(a.page, 'KeyA', 'cx', 0.33, { decreasing: true });
  await runTo(a.page, 'ArrowUp', 'cy', 117.7);
  await shot(a.page, '05-lantern-quarter');
  await runTo(a.page, 'ArrowUp', 'cy', 145.2);
  await query(a.page, '#location', 'Sky Stair');
  await runTo(a.page, 'ArrowUp', 'cy', 156.2);
  await query(a.page, '#location', 'Crown Overlook');
  console.log(
    'Continuous first-person walk: marigold bridge → gate → plaza → Belfry Walk → Lantern Quarter → Crown Overlook.',
  );

  const xBeforeLook = await coordinate(a.page, 'cx');
  const mouseLocked = await mouseAim(a.page, 146, -30);
  await a.page.waitForFunction(
    () => {
      const turn = document
        .querySelector('#map-aim')
        .getAttribute('transform')
        .match(/rotate\(([-.0-9]+)\)/);
      return Number(turn?.[1]) < -24;
    },
    null,
    { timeout },
  );
  await runTo(a.page, 'ArrowUp', 'cx', xBeforeLook + 1, { sprint: false });
  await a.page.keyboard.press('Escape');
  await shot(a.page, '06-crown-overlook');
  console.log(
    `Desktop ${mouseLocked ? 'pointer lock' : 'drag fallback'} moved the view right; forward followed the new heading.`,
  );

  await mobileControls(true);
  await responsiveHud();
  await localeOptionContrast();

  await server.stop();
  await a.page.getByRole('button', { name: 'Cross the bridge' }).waitFor({ timeout });
  server = await startCityServer(port);
  await a.page.reload({ waitUntil: 'domcontentloaded' });
  await joinVisitor(a.page, { name: 'Sol', joinReadyTimeout: timeout, readyTimeout: timeout });
  await query(a.page, '#presence-count', '1');
  assert.equal(await a.page.locator('#chat-log li').count(), 0);
  await noStorage(a);
  assert.deepEqual(errors, []);
  console.log(
    'Server restart on the same origin: one new visitor, empty chat and storage; no browser errors.',
  );
}

try {
  server = await startCityServer();
  browser = await launchBrowser();
  const responsiveArg = process.argv.find(
    (arg) => arg === '--responsive' || arg.startsWith('--responsive='),
  );
  if (process.argv.includes('--touch')) {
    await mobileControls();
    assert.deepEqual(errors, []);
  } else if (process.argv.includes('--contrast')) {
    await localeOptionContrast();
    assert.deepEqual(errors, []);
  } else if (responsiveArg) {
    await responsiveHud(responsiveArg.split('=')[1] || 'all');
    assert.deepEqual(errors, []);
  } else await districtTour();
} finally {
  if (browser) await browser.close();
  if (server) await server.stop();
  if (cleanupScreenshotDir) await rm(screenshotDir, { recursive: true, force: true });
}
