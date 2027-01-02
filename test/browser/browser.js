import assert from 'node:assert/strict';
import { once } from 'node:events';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join as joinPath, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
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
const baselineArg = process.argv.find((arg) => arg.startsWith('--baseline='));
const baselineFlagIndex = process.argv.indexOf('--baseline');
const baselineDirRaw = baselineArg
  ? baselineArg.slice('--baseline='.length)
  : baselineFlagIndex !== -1 && process.argv[baselineFlagIndex + 1]
    ? process.argv[baselineFlagIndex + 1]
    : (process.env.BASELINE_DIR ?? '');
const baselineDir = baselineDirRaw.trim() ? resolvePath(baselineDirRaw.trim()) : null;
const maxBaselineDiff = Number.isFinite(Number(process.env.BASELINE_MAX_DIFF))
  ? Number(process.env.BASELINE_MAX_DIFF)
  : 0.18;
const VIEWPOINT_GRID_W = 64;
const VIEWPOINT_GRID_H = 36;
const DEFAULT_MAX_DRAW_CALLS = 550;
const MIN_LUMA_STD_DEV = 8;
const MIN_LUMA_RANGE = 24;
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
const timeout = 90_000;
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

function waitForLocaleApplied(page, locale) {
  return page.waitForFunction(
    (target) =>
      document.documentElement.lang === target &&
      (target === 'ko' ? /[가-힣]/.test(document.title) : !/[가-힣]/.test(document.title)),
    locale,
    { timeout },
  );
}

function visibleName(page, name) {
  return page.locator('.avatar-name:not([hidden])').filter({ hasText: name });
}

async function send(page, line) {
  await page.getByRole('textbox', { name: 'Message' }).fill(line);
  await page.getByRole('button', { name: 'Send message' }).click();
}

async function analyzeCapturedFrame(page, jpegBuffer, baselineBuffer = null) {
  const currentBase64 = jpegBuffer.toString('base64');
  const baselineBase64 = baselineBuffer ? baselineBuffer.toString('base64') : null;
  return page.evaluate(
    async ([curB64, baseB64, gridW, gridH]) => {
      const decodeGrid = async (b64) => {
        const binary = atob(b64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) {
          bytes[i] = binary.charCodeAt(i);
        }
        const blob = new Blob([bytes], { type: 'image/jpeg' });
        const bitmap = await createImageBitmap(blob);
        const canvas = document.createElement('canvas');
        canvas.width = gridW;
        canvas.height = gridH;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(bitmap, 0, 0, gridW, gridH);
        bitmap.close();
        return ctx.getImageData(0, 0, gridW, gridH).data;
      };

      const cur = await decodeGrid(curB64);
      const pixelCount = gridW * gridH;
      let sum = 0;
      let sumSq = 0;
      let minLuma = 255;
      let maxLuma = 0;
      for (let i = 0; i < cur.length; i += 4) {
        const luma = 0.2126 * cur[i] + 0.7152 * cur[i + 1] + 0.0722 * cur[i + 2];
        sum += luma;
        sumSq += luma * luma;
        if (luma < minLuma) minLuma = luma;
        if (luma > maxLuma) maxLuma = luma;
      }
      const meanLuma = sum / pixelCount;
      const variance = Math.max(0, sumSq / pixelCount - meanLuma * meanLuma);
      const stdDevLuma = Math.sqrt(variance);

      let baselineMae = null;
      if (baseB64) {
        const base = await decodeGrid(baseB64);
        let diffSum = 0;
        for (let i = 0; i < cur.length; i += 4) {
          diffSum +=
            Math.abs(cur[i] - base[i]) +
            Math.abs(cur[i + 1] - base[i + 1]) +
            Math.abs(cur[i + 2] - base[i + 2]);
        }
        baselineMae = diffSum / (pixelCount * 3 * 255);
      }

      const location = document.querySelector('#location')?.textContent?.trim() ?? null;
      const renderInfo = document.querySelector('#world')?.__renderInfo?.() ?? null;
      return {
        meanLuma,
        stdDevLuma,
        minLuma,
        maxLuma,
        baselineMae,
        location,
        renderInfo,
      };
    },
    [currentBase64, baselineBase64, VIEWPOINT_GRID_W, VIEWPOINT_GRID_H],
  );
}

async function shot(
  page,
  name,
  {
    verify = true,
    expectedLocation = null,
    maxDrawCalls = DEFAULT_MAX_DRAW_CALLS,
    minLumaStdDev = MIN_LUMA_STD_DEV,
    minLumaRange = MIN_LUMA_RANGE,
  } = {},
) {
  const errorsBefore = errors.length;
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  // The screenshot comes from the rendered page, not from the Blender viewport.
  const bytes = await page.screenshot({ type: 'jpeg', quality: 91 });
  await writeFile(screenshotPath(name), bytes);

  if (!verify) return null;

  let baselineBuffer = null;
  if (baselineDir) {
    const baselineFile = joinPath(baselineDir, `${name}.jpg`);
    try {
      await access(baselineFile);
      baselineBuffer = await readFile(baselineFile);
    } catch {
      // Optional baseline JPEG not present for this viewpoint; skip diff comparison.
    }
  }

  const metrics = await analyzeCapturedFrame(page, bytes, baselineBuffer);
  assert.ok(
    metrics.stdDevLuma >= minLumaStdDev,
    `${name}: frame appears blank or flat (luma stdDev=${metrics.stdDevLuma.toFixed(2)} < ${minLumaStdDev})`,
  );
  assert.ok(
    metrics.maxLuma - metrics.minLuma >= minLumaRange,
    `${name}: frame dynamic range too narrow (${(metrics.maxLuma - metrics.minLuma).toFixed(2)} < ${minLumaRange})`,
  );
  if (expectedLocation !== null) {
    if (expectedLocation instanceof RegExp) {
      assert.match(
        metrics.location ?? '',
        expectedLocation,
        `${name}: unexpected #location "${metrics.location}"`,
      );
    } else {
      assert.equal(
        metrics.location,
        expectedLocation,
        `${name}: expected #location "${expectedLocation}", got "${metrics.location}"`,
      );
    }
  }
  assert.ok(
    metrics.renderInfo && metrics.renderInfo.calls > 0 && metrics.renderInfo.calls <= maxDrawCalls,
    `${name}: expected #world __renderInfo draw calls in (0, ${maxDrawCalls}], got ${JSON.stringify(metrics.renderInfo)}`,
  );
  assert.equal(
    errors.length,
    errorsBefore,
    `${name}: unexpected console/page errors during viewpoint capture: ${errors.slice(errorsBefore).join('; ')}`,
  );
  if (metrics.baselineMae !== null) {
    assert.ok(
      metrics.baselineMae <= maxBaselineDiff,
      `${name}: baseline visual diff MAE=${metrics.baselineMae.toFixed(4)} exceeds threshold ${maxBaselineDiff}`,
    );
  }
  return metrics;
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
      { timeout: timeout * 2, polling: 70 },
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
// the same capped frame time as the render loop (0.21 s) so a slow software renderer
// doesn't look like a slower stick.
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
        const deadline = performance.now() + 20_000;
        function frame(time) {
          const position = north();
          if (start === undefined && position > initial) start = position;
          else if (start !== undefined) {
            elapsed += Math.min((time - previous) / 1000, 0.21);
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
  const bar = await page.locator('.top-bar').boundingBox();
  const chat = await page.locator('.chat').boundingBox();
  const panels = await page.locator('.side-panels').boundingBox();
  const viewport = page.viewportSize();
  const chatOpen = await page.locator('#hud').getAttribute('data-chat-open');

  if (viewport && viewport.width <= 650 && chatOpen === 'true') {
    assert.ok(bar.y + bar.height < panels.y, 'Chat drawer must stay below the top bar');
    assert.ok(
      chat.width >= viewport.width - 28,
      `Expected full-width chat drawer at ${viewport.width}px, got ${JSON.stringify(chat)}`,
    );
    assert.equal(
      await page.locator('#route-card').boundingBox(),
      null,
      'Route card should be hidden while narrow bottom-sheet chat drawer is open',
    );
    assert.equal(
      await page.locator('#emote-bar').boundingBox(),
      null,
      'Emote bar should be hidden while narrow bottom-sheet chat drawer is open',
    );
    const inputBox = await page.locator('#chat-input').boundingBox();
    assert.ok(
      inputBox && inputBox.width >= 160,
      `Expected #chat-input width >= 160px in narrow chat drawer, got ${JSON.stringify(inputBox)}`,
    );
    const roomBox = await page.locator('#chat-scope-room').boundingBox();
    const nearbyBox = await page.locator('#chat-scope-nearby').boundingBox();
    assert.ok(
      roomBox && nearbyBox && Math.abs(roomBox.y - nearbyBox.y) < 4,
      `Expected Room and Nearby scope buttons on one horizontal row, got ${JSON.stringify({ roomBox, nearbyBox })}`,
    );
    return;
  }

  const stick = await page.locator('.touch-controls').boundingBox();
  const map = await page.locator('.route').boundingBox();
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

  // All visible 3D nameplates in #names must stay clamped inside the viewport. Nameplates are
  // frustum-culled by the engine, so a narrow viewport beside the guitarist may show none.
  // Query and measure in one synchronous page.evaluate task so requestAnimationFrame cannot
  // hide a roaming NPC nameplate between locator selection and getBoundingClientRect().
  const labels = await page.evaluate(() =>
    Array.from(document.querySelectorAll('#names > :not([hidden])'), (el) => ({
      text: el.textContent,
      rect: el.getBoundingClientRect().toJSON(),
    })),
  );
  for (const { text, rect } of labels) {
    assertInViewport(rect, width, height, `Nameplate "${text}"`, 7);
  }
}

async function walkToPrompt(page, { sprint = true, trigger = false } = {}) {
  // Walking (instead of sprinting) keeps the player beside the roaming guitarist long enough
  // for slow software-rendered frames to inspect the prompt. The guitarist keeps walking, so a
  // separate visibility check and click can straddle the moment it steps out of range: check on
  // the page's own animation frames and sample (and optionally trigger) the prompt in that
  // same page task once it is on screen.
  if (sprint) await page.keyboard.down('Shift');
  await page.keyboard.down('ArrowUp');
  try {
    return await page.evaluate(
      ({ trigger, timeoutMs }) =>
        new Promise((resolve) => {
          const deadline = performance.now() + timeoutMs;
          const check = () => {
            const action = document.querySelector('#spot-action');
            if (action && !action.hidden) {
              const rect = (el) => {
                if (!el) return null;
                const r = el.getBoundingClientRect();
                return { x: r.x, y: r.y, width: r.width, height: r.height };
              };
              const sample = {
                kbd: action.querySelectorAll('kbd').length,
                action: rect(action),
                panels: rect(document.querySelector('.side-panels')),
                // Touch controls are lazy-mounted only for coarse pointers; absent on desktop.
                stick: rect(document.querySelector('.touch-controls')),
              };
              if (trigger) action.click();
              resolve(sample);
              return;
            }
            if (performance.now() >= deadline) {
              resolve(null);
              return;
            }
            requestAnimationFrame(check);
          };
          requestAnimationFrame(check);
        }),
      { trigger, timeoutMs: timeout * 4 },
    );
  } finally {
    await page.keyboard.up('ArrowUp');
    if (sprint) await page.keyboard.up('Shift');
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
    };
  }, selector);
  assert.deepEqual(
    contrast.violations,
    [],
    `Expected zero axe-core color-contrast violations on ${selector} (${label}, locale=${expectedLocale}): ${JSON.stringify(contrast.violations)}`,
  );
  // Both language toggles sit on translucent panels over the scene background, so axe reports
  // the color-contrast check as indeterminate rather than a pass; their explicit colours,
  // opacity and underline are asserted above and there must be no violations.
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
    // The HUD language toggle lives in the Settings menu, so open it before checking contrast.
    await page.locator('#audio-settings summary').click({ timeout });
    await page.locator('#hud-locale-toggle').waitFor({ state: 'visible', timeout });

    for (const [width, height, tag] of [
      [390, 844, 'mobile-390x844'],
      [1280, 800, 'desktop-1280x800'],
    ]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => {
        document.querySelector('#audio-settings').open = true;
      });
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
    'Locale option contrast: verified opacity=1, active underline, foreground colours, and zero axe-core color-contrast violations for #arrival-locale-toggle and #hud-locale-toggle in en/ko at 1280x800 and 390x844.',
  );
}

async function assertLabelContentNameMismatch(page, label) {
  const results = await page.evaluate(async () => {
    const scan = await window.axe.run(document, {
      runOnly: { type: 'rule', values: ['label-content-name-mismatch'] },
    });
    return {
      violations: scan.violations.map((v) => ({
        id: v.id,
        nodes: v.nodes.map((n) => ({
          target: n.target,
          html: n.html,
          failureSummary: n.failureSummary,
        })),
      })),
      passes: scan.passes.reduce((count, p) => count + p.nodes.length, 0),
    };
  });
  assert.deepEqual(
    results.violations,
    [],
    `Expected zero axe-core label-content-name-mismatch violations (${label}): ${JSON.stringify(results.violations)}`,
  );
  return results.passes;
}

async function labelInNameAccessibility() {
  const session = await visit(1280, 800, false, axeSource);
  let peerWire = null;
  try {
    const { page } = session;
    await page.evaluate(() => {
      document.querySelector('#visitor-name').value = 'Sol';
      document.querySelector('#join-button').click();
    });
    await page.locator('#hud').waitFor({ state: 'visible', timeout });

    // Connect a peer visitor over WebSocket so the Visitor Roster renders .roster-message.
    peerWire = new WebSocket(`${server.origin.replace('http:', 'ws:')}/room`, {
      origin: server.origin,
    });
    await once(peerWire, 'open');
    peerWire.send(JSON.stringify({ type: 'join', name: 'Mateo' }));
    // Roster rows render lazily while the presence drawer is closed; open it once to flush.
    await page.evaluate(() => {
      document.querySelector('.presence-card').open = true;
    });
    await page.waitForFunction(
      () => document.querySelectorAll('#roster .roster-message').length > 0,
      null,
      {
        timeout,
      },
    );
    await page.evaluate(() => {
      document.querySelector('.presence-card').open = false;
    });

    for (const locale of ['en', 'ko']) {
      if (locale === 'ko') {
        await page.evaluate(() => {
          document.querySelector('#audio-settings').open = true;
        });
        await page.locator('#hud-locale-toggle').dispatchEvent('click');
        await waitForLocaleApplied(page, 'ko');
        await page.evaluate(() => {
          document.querySelector('#audio-settings').open = false;
        });
      }

      // 1. Active HUD & Settings -> Display view toggle (both 1st-person and 3rd-person)
      await assertLabelContentNameMismatch(page, `HUD 1st-person (${locale})`);
      await page.evaluate(() => {
        document.querySelector('#audio-settings').open = true;
      });
      await page.locator('#settings-tab-display').click();
      await page.locator('#settings-camera-toggle').waitFor({ state: 'visible', timeout });
      await page.locator('#settings-camera-toggle').click();
      await page.waitForFunction(
        () => document.querySelector('#settings-camera-toggle')?.dataset.mode === 'third-person',
        null,
        { timeout },
      );
      await assertLabelContentNameMismatch(page, `HUD 3rd-person (${locale})`);
      await page.locator('#settings-camera-toggle').click();
      await page.waitForFunction(
        () => document.querySelector('#settings-camera-toggle')?.dataset.mode === 'first-person',
        null,
        { timeout },
      );

      // 2. Settings -> Audio Quiet mode (off and on) and Settings menu tabs
      await page.locator('#settings-tab-audio').click();
      await page.locator('#settings-quiet-toggle').waitFor({ state: 'visible', timeout });
      assert.equal(
        await page.locator('#settings-quiet-toggle').getAttribute('aria-label'),
        null,
        `#settings-quiet-toggle must rely on visible text rather than aria-label (${locale})`,
      );
      await assertLabelContentNameMismatch(page, `HUD quiet-off (${locale})`);
      await page.locator('#settings-quiet-toggle').click();
      await page.waitForFunction(
        () => document.querySelector('#settings-quiet-toggle')?.dataset.state === 'on',
        null,
        { timeout },
      );
      await assertLabelContentNameMismatch(page, `HUD quiet-on (${locale})`);
      await page.locator('#settings-quiet-toggle').click();
      await page.waitForFunction(
        () => document.querySelector('#settings-quiet-toggle')?.dataset.state === 'off',
        null,
        { timeout },
      );
      for (const tabId of ['settings-tab-general', 'settings-tab-audio', 'settings-tab-display']) {
        await page.locator(`#${tabId}`).click();
        await assertLabelContentNameMismatch(page, `Settings ${tabId} (${locale})`);
      }
      await page.locator('#settings-tab-general').click();
      await page.evaluate(() => {
        document.querySelector('#audio-settings').open = false;
      });

      // 3. Open Visitor Roster (with live .roster-message button)
      await page.evaluate(() => {
        document.querySelector('.presence-card').open = true;
      });
      await page.locator('#roster .roster-message').first().waitFor({ state: 'visible', timeout });
      await assertLabelContentNameMismatch(page, `Visitor Roster (${locale})`);
      const rosterA11y = await page.evaluate(async () => {
        const rosterEl = document.querySelector('#roster');
        const scan = await window.axe.run('#roster', {
          runOnly: { type: 'rule', values: ['list', 'listitem'] },
        });
        const visibleGroups = [...rosterEl.querySelectorAll('.roster-group:not([hidden])')].map(
          (group) => {
            const heading = group.querySelector('h2.roster-group-header');
            const list = group.querySelector('ul');
            return {
              headingId: heading?.id ?? null,
              headingText: heading?.textContent?.trim() ?? '',
              listLabelledBy: list?.getAttribute('aria-labelledby') ?? null,
              itemCount: list ? list.querySelectorAll(':scope > li').length : 0,
            };
          },
        );
        return {
          tagName: rosterEl?.tagName ?? null,
          role: rosterEl?.getAttribute('role') ?? null,
          presentationCount: rosterEl?.querySelectorAll('[role="presentation"]').length ?? -1,
          visibleGroups,
          violations: scan.violations.map((v) => ({
            id: v.id,
            nodes: v.nodes.map((n) => ({
              target: n.target,
              html: n.html,
              failureSummary: n.failureSummary,
            })),
          })),
        };
      });
      assert.equal(rosterA11y.tagName, 'DIV', `Expected #roster to be a <div> (${locale})`);
      assert.equal(rosterA11y.role, 'region', `Expected #roster role="region" (${locale})`);
      assert.equal(
        rosterA11y.presentationCount,
        0,
        `Expected zero [role="presentation"] elements inside #roster (${locale})`,
      );
      assert.ok(
        rosterA11y.visibleGroups.length >= 1,
        `Expected at least one visible roster group with 2 visitors (${locale})`,
      );
      for (const group of rosterA11y.visibleGroups) {
        assert.ok(group.headingId, `Expected roster group <h2> to have an id (${locale})`);
        assert.ok(group.headingText.length > 0, `Expected roster group <h2> text (${locale})`);
        assert.equal(
          group.listLabelledBy,
          group.headingId,
          `Expected group <ul> aria-labelledby to match <h2> id (${locale})`,
        );
        assert.ok(group.itemCount >= 1, `Expected visible group <ul> to contain items (${locale})`);
      }
      assert.deepEqual(
        rosterA11y.violations,
        [],
        `Expected zero axe-core list/listitem violations on #roster (${locale}): ${JSON.stringify(rosterA11y.violations)}`,
      );
      await page.evaluate(() => {
        document.querySelector('.presence-card').open = false;
      });

      // 4. Photo Mode (entered via Settings -> Display, then Escape exit, shutter/view toggle, #photo-exit, and 3s timer Escape cancel/exit)
      if (locale === 'en') {
        // Fresh-session Escape exit before any timed capture initializes photoCountdownTimer
        const errorsBeforeFreshEscape = errors.length;
        await page.evaluate(() => {
          document.querySelector('#audio-settings').open = true;
        });
        await page.locator('#settings-tab-display').click();
        await page.locator('#settings-photo-toggle').click();
        await page.locator('#photo-bar').waitFor({ state: 'visible', timeout });
        await page.keyboard.press('Escape');
        await page.locator('#photo-bar').waitFor({ state: 'hidden', timeout });
        assert.equal(
          errors.length,
          errorsBeforeFreshEscape,
          `Expected zero page errors on fresh Photo Mode Escape exit, got: ${JSON.stringify(errors.slice(errorsBeforeFreshEscape))}`,
        );
      }
      await page.evaluate(() => {
        document.querySelector('#audio-settings').open = true;
      });
      await page.locator('#settings-tab-display').click();
      await page.locator('#settings-photo-toggle').click();
      await page.locator('#photo-bar').waitFor({ state: 'visible', timeout });
      await assertLabelContentNameMismatch(page, `Photo Mode 1st-person (${locale})`);
      await page.locator('#photo-view-toggle').click();
      await page.waitForFunction(
        () => document.querySelector('#photo-view-toggle')?.getAttribute('aria-pressed') === 'true',
        null,
        { timeout },
      );
      await assertLabelContentNameMismatch(page, `Photo Mode 3rd-person (${locale})`);
      await page.locator('#photo-view-toggle').click();
      await page.waitForFunction(
        () =>
          document.querySelector('#photo-view-toggle')?.getAttribute('aria-pressed') === 'false',
        null,
        { timeout },
      );
      await page.locator('#photo-exit').click();
      await page.locator('#photo-bar').waitFor({ state: 'hidden', timeout });

      if (locale === 'en') {
        // 3-second timer active: 1st Escape cancels countdown, 2nd Escape exits Photo Mode
        const errorsBeforeTimerEscape = errors.length;
        await page.evaluate(() => {
          document.querySelector('#audio-settings').open = true;
        });
        await page.locator('#settings-tab-display').click();
        await page.locator('#settings-photo-toggle').click();
        await page.locator('#photo-bar').waitFor({ state: 'visible', timeout });
        await page.locator('#photo-timer-toggle').click();
        await page.waitForFunction(
          () =>
            document.querySelector('#photo-timer-toggle')?.getAttribute('aria-pressed') === 'true',
          null,
          { timeout },
        );
        await page.locator('#photo-shutter').dispatchEvent('click');
        await page.waitForFunction(
          () => {
            const el = document.querySelector('#photo-countdown');
            return Boolean(el && !el.hidden && el.textContent.trim().length > 0);
          },
          null,
          { timeout, polling: 50 },
        );
        await page.keyboard.press('Escape');
        await page.waitForFunction(
          () => Boolean(document.querySelector('#photo-countdown')?.hidden),
          null,
          { timeout, polling: 50 },
        );
        assert.equal(
          await page.evaluate(() => !document.querySelector('#photo-bar')?.hidden),
          true,
          'Expected first Escape during 3s photo countdown to cancel countdown while keeping Photo Mode open',
        );
        await page.keyboard.press('Escape');
        await page.locator('#photo-bar').waitFor({ state: 'hidden', timeout });
        assert.equal(
          errors.length,
          errorsBeforeTimerEscape,
          `Expected zero page errors on 3s countdown Escape cancel + exit, got: ${JSON.stringify(errors.slice(errorsBeforeTimerEscape))}`,
        );
      }
    }
  } finally {
    if (peerWire && peerWire.readyState === WebSocket.OPEN) {
      peerWire.close();
    }
    await session.context.close();
  }
  console.log(
    'Label in Name (SC 2.5.3): verified zero axe-core label-content-name-mismatch violations across HUD, Settings, Visitor Roster, and Photo Mode in en/ko.',
  );
}

async function assertNarrowSettingsMenuLabels(page, { touch }) {
  const settings = page.locator('#audio-settings');
  await page.locator('#audio-settings summary').click({ timeout });
  await page.waitForFunction(() => document.querySelector('#audio-settings')?.open === true, null, {
    timeout,
  });
  try {
    const tabLabels = [
      ['#settings-tab-general', touch ? [] : ['#shortcuts-label', '#nav-pad-label']],
      ['#settings-tab-audio', ['#settings-audio-label', '#settings-quiet-label']],
      [
        '#settings-tab-display',
        ['#settings-camera-label', '#settings-photo-label', '#motion-label'],
      ],
    ];
    for (const [tabSelector, visibleLabels] of tabLabels) {
      await page.locator(tabSelector).click();
      for (const selector of visibleLabels) {
        const metrics = await page.locator(selector).evaluate((el) => {
          const rect = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          return {
            text: el.textContent?.trim() ?? '',
            width: rect.width,
            height: rect.height,
            clipPath: style.clipPath,
          };
        });
        assert.ok(
          metrics.text.length > 0 &&
            metrics.width > 4 &&
            metrics.height > 8 &&
            metrics.clipPath === 'none',
          `Expected visible Settings label ${selector} at 390x844 (touch=${touch}), got ${JSON.stringify(metrics)}`,
        );
      }
    }
    await page.locator('#settings-tab-general').click();

    if (touch) {
      for (const selector of ['#shortcuts-toggle', '#nav-pad-toggle']) {
        assert.equal(
          await page.locator(selector).isVisible(),
          false,
          `Expected ${selector} to stay hidden on coarse pointer devices`,
        );
      }
    }

    for (const selector of [
      '#hud-invite-label',
      '#voice-label',
      '#mic-label',
      '.audio-settings-label',
    ]) {
      const box = await page.locator(selector).boundingBox();
      assert.ok(
        box && box.width <= 1.5 && box.height <= 1.5,
        `Expected top-bar label ${selector} to remain visually hidden at 390x844 (touch=${touch}), got ${JSON.stringify(box)}`,
      );
    }

    const popover = await page.locator('.audio-popover').evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
      };
    });
    assertInViewport(popover, 390, 844, `.audio-popover (390x844, touch=${touch})`);
    assert.ok(
      popover.scrollWidth <= popover.clientWidth + 1,
      `Expected no horizontal overflow in .audio-popover at 390x844 (touch=${touch}): ${JSON.stringify(popover)}`,
    );
  } finally {
    await settings.evaluate((el) => {
      el.open = false;
    });
  }
}

async function assertDesktopSettingsAudioPopover(page) {
  const settings = page.locator('#audio-settings');
  await settings.evaluate((el) => {
    el.open = true;
  });
  await page.waitForFunction(() => document.querySelector('#audio-settings')?.open === true, null, {
    timeout,
  });
  try {
    for (const locale of ['en', 'ko']) {
      if (locale === 'ko') {
        await page.locator('#settings-tab-general').dispatchEvent('click');
        await page.locator('#hud-locale-toggle').dispatchEvent('click');
        await page.waitForFunction(
          () => document.documentElement.lang === 'ko' && /[가-힣]/.test(document.title),
          null,
          { timeout, polling: 100 },
        );
      }
      await page.locator('#settings-tab-audio').dispatchEvent('click');
      await page.waitForFunction(
        () => !document.getElementById('settings-panel-audio')?.hidden,
        null,
        { timeout, polling: 100 },
      );
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );

      const layout = await page.evaluate(() => {
        const popover = document.querySelector('.audio-popover');
        const routeCard = document.querySelector('#route-card');
        const emoteBar = document.querySelector('#emote-bar');
        const tabs = document.querySelector('.settings-tabs');
        const voiceSlider = document.querySelector('#voice-volume');
        const rectOf = (el) => {
          const r = el.getBoundingClientRect();
          return { x: r.x, y: r.y, width: r.width, height: r.height, top: r.top, bottom: r.bottom };
        };
        const popoverRect = rectOf(popover);
        const routeRect = rectOf(routeCard);
        const emoteRect = rectOf(emoteBar);
        const initialTabsRect = rectOf(tabs);
        const scrollInfo = {
          scrollHeight: popover.scrollHeight,
          clientHeight: popover.clientHeight,
          scrollWidth: popover.scrollWidth,
          clientWidth: popover.clientWidth,
        };
        popover.scrollTop = popover.scrollHeight;
        const scrolledTop = popover.scrollTop;
        const scrolledTabsRect = rectOf(tabs);
        const voiceRect = rectOf(voiceSlider);
        popover.scrollTop = 0;
        return {
          popoverRect,
          routeRect,
          emoteRect,
          initialTabsRect,
          scrolledTop,
          scrolledTabsRect,
          voiceRect,
          scrollInfo,
        };
      });

      assertInViewport(
        layout.popoverRect,
        1280,
        800,
        `.audio-popover (1280x800, locale=${locale})`,
      );
      assert.ok(
        layout.scrollInfo.scrollWidth <= layout.scrollInfo.clientWidth + 1,
        `Expected no horizontal overflow in .audio-popover at 1280x800 (${locale}): ${JSON.stringify(layout.scrollInfo)}`,
      );
      assert.equal(
        boxesOverlap(layout.popoverRect, layout.routeRect),
        false,
        `Expected .audio-popover to clear #route-card at 1280x800 (${locale}): popover=${JSON.stringify(layout.popoverRect)} route=${JSON.stringify(layout.routeRect)}`,
      );
      assert.equal(
        boxesOverlap(layout.popoverRect, layout.emoteRect),
        false,
        `Expected .audio-popover to clear #emote-bar at 1280x800 (${locale}): popover=${JSON.stringify(layout.popoverRect)} emote=${JSON.stringify(layout.emoteRect)}`,
      );
      assert.ok(
        layout.scrolledTop > 0,
        `Expected #settings-panel-audio to scroll inside clamped .audio-popover (${locale}): ${JSON.stringify(layout.scrollInfo)}`,
      );
      assert.ok(
        layout.scrolledTabsRect.top >= layout.popoverRect.top - 1 &&
          layout.scrolledTabsRect.top <= layout.popoverRect.top + 4,
        `Expected sticky .settings-tabs pinned at top of .audio-popover when scrolled (${locale}): tabs=${JSON.stringify(layout.scrolledTabsRect)} popover=${JSON.stringify(layout.popoverRect)}`,
      );
      assert.ok(
        layout.voiceRect.bottom <= layout.popoverRect.bottom + 1 &&
          layout.voiceRect.top >= layout.scrolledTabsRect.bottom - 1,
        `Expected #voice-volume visible below sticky .settings-tabs when scrolled (${locale}): voice=${JSON.stringify(layout.voiceRect)} tabs=${JSON.stringify(layout.scrolledTabsRect)} popover=${JSON.stringify(layout.popoverRect)}`,
      );
    }
  } finally {
    const lang = await page.evaluate(() => document.documentElement.lang);
    if (lang !== 'en') {
      await page.locator('#settings-tab-general').dispatchEvent('click');
      await page.locator('#hud-locale-toggle').dispatchEvent('click');
      await page.waitForFunction(() => document.documentElement.lang === 'en', null, {
        timeout,
        polling: 100,
      });
    }
    await settings.evaluate((el) => {
      el.open = false;
    });
  }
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

      assert.equal(await page.locator('#mic-toggle').getAttribute('title'), 'Mic');
      await page.locator('#audio-settings summary').click();
      await page.locator('#settings-tab-audio').click();
      await page.locator('#settings-audio-toggle').click();
      assert.equal(
        await page.locator('#settings-audio-toggle').getAttribute('aria-pressed'),
        'false',
      );
      await page.locator('#settings-audio-toggle').click();
      assert.equal(
        await page.locator('#settings-audio-toggle').getAttribute('aria-pressed'),
        'true',
      );
      await page.locator('#settings-tab-general').click();
      await page.locator('#audio-settings summary').click();

      const chevron = await page.locator('#hud-room-trigger .hud-room-chevron').boundingBox();
      assert.ok(
        chevron && chevron.width > 0 && chevron.height > 0,
        'Expected visible #hud-room-trigger .hud-room-chevron at 390x844',
      );
      await assertNarrowSettingsMenuLabels(page, { touch: false });

      // Walk north on Marigold Bridge until Héctor's interaction prompt appears. The prompt is
      // sampled and triggered in the same page task that sees it, so the roaming guitarist
      // cannot step out of range in between.
      const pointerPrompt = await walkToPrompt(page, { sprint: false, trigger: true });
      assert.ok(
        pointerPrompt,
        'Expected the guitarist prompt while walking north on Marigold Bridge',
      );
      assert.equal(
        pointerPrompt.kbd,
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
        const clickedPrompt = await page.evaluate(() => {
          const action = document.querySelector('#spot-action');
          if (!action || action.hidden) return false;
          action.click();
          return true;
        });
        if (clickedPrompt) {
          await page.locator('#event-toast').waitFor({ state: 'visible', timeout });
        }
        await assertHudLayout(page, width, height, false);
        if (width === 1280 && height === 800) {
          await assertDesktopSettingsAudioPopover(page);
        }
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
      await assertNarrowSettingsMenuLabels(page, { touch: true });
      // Sample (and trigger) the prompt in the same page task that sees it: the roaming guitarist
      // can walk out of range after a few slow frames.
      const touchPrompt = await walkToPrompt(page, { sprint: false, trigger: true });
      assert.ok(touchPrompt, 'Expected the touch prompt to be visible beside the guitarist');
      assert.equal(
        touchPrompt.kbd,
        0,
        'Expected no <kbd> badge in #spot-action on coarse pointer devices',
      );
      const actionBox = touchPrompt.action;
      const panelsBox = touchPrompt.panels;
      const stickBox = touchPrompt.stick;
      assert.ok(
        actionBox.y + actionBox.height <= panelsBox.y + 0.5,
        `Expected #spot-action above .side-panels: ${JSON.stringify(actionBox)} vs ${JSON.stringify(panelsBox)}`,
      );
      assert.ok(
        actionBox.y + actionBox.height <= stickBox.y + 0.5 || !boxesOverlap(actionBox, stickBox),
        `Expected #spot-action unobstructed by .touch-controls: ${JSON.stringify(actionBox)} vs ${JSON.stringify(stickBox)}`,
      );

      await page.locator('#event-toast').waitFor({ state: 'visible', timeout });

      await assertHudLayout(page, 390, 844, true);
      await maybeCapture(page, 'hud-touch-390');

      const assertCoarseTopBarRow = async (width, expectedCount) => {
        const metrics = await page.evaluate(() => {
          const readRect = (sel) => {
            const el = document.querySelector(sel);
            if (!el) return null;
            const cs = getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden') return null;
            const r = el.getBoundingClientRect();
            if (r.width === 0 && r.height === 0) return null;
            return {
              x: r.x,
              y: r.y,
              width: r.width,
              height: r.height,
              right: r.right,
              centerY: r.y + r.height / 2,
            };
          };
          const selectors = [
            '#hud-room-trigger',
            '#hud-invite-btn',
            '#voice-toggle',
            '#mic-toggle',
            '#audio-settings summary',
            '#leave',
          ];
          return {
            brand: readRect('.brand'),
            controls: Object.fromEntries(selectors.map((sel) => [sel, readRect(sel)])),
          };
        });
        const visible = Object.entries(metrics.controls).filter(([, r]) => r !== null);
        assert.equal(
          visible.length,
          expectedCount,
          `Expected ${expectedCount} visible top-bar controls at ${width}px, got ${visible.length}`,
        );
        const summary = metrics.controls['#hud-room-trigger'];
        assert.ok(summary, `Expected visible #hud-room-trigger at ${width}px`);
        assert.equal(
          boxesOverlap(metrics.brand, summary),
          false,
          `.brand and #hud-room-trigger must not overlap at ${width}px (brand=${JSON.stringify(metrics.brand)}, summary=${JSON.stringify(summary)})`,
        );
        assert.ok(
          summary.x - metrics.brand.right >= 4 - 0.5,
          `Expected >= 4px gap between .brand and #hud-room-trigger at ${width}px, got ${summary.x - metrics.brand.right} (brand=${JSON.stringify(metrics.brand)}, summary=${JSON.stringify(summary)}, controls=${JSON.stringify(visible)})`,
        );
        const rowCenterY = summary.centerY;
        const singleRowExpected = width >= 390;
        for (const [sel, r] of visible) {
          assert.ok(
            r.width >= 43.9 && r.height >= 43.9,
            `Expected ${sel} >= 44x44px at ${width}px, got ${r.width}x${r.height}`,
          );
          assert.ok(
            r.x >= -0.5 && r.right <= width + 0.5,
            `Expected ${sel} inside ${width}px viewport, got ${JSON.stringify(r)}`,
          );
          if (singleRowExpected) {
            assert.ok(
              Math.abs(r.centerY - rowCenterY) <= 2,
              `Expected ${sel} aligned on one row at ${width}px (${r.centerY} vs ${rowCenterY})`,
            );
          }
        }
      };

      // 390x844 phone: 6 top-bar controls on one row (all >= 44x44px), door icon in #hud-room-trigger
      await assertCoarseTopBarRow(390, 6);
      const roomIconBox = await page.locator('#hud-room-trigger .hud-room-icon').boundingBox();
      assert.ok(
        roomIconBox && roomIconBox.width >= 14 && roomIconBox.height >= 14,
        `Expected recognizable room icon inside #hud-room-trigger at 390px, got ${JSON.stringify(roomIconBox)}`,
      );
      await page.locator('#audio-settings summary').click();
      await page.locator('#settings-tab-audio').click();
      for (const sel of ['#settings-audio-toggle', '#settings-quiet-toggle']) {
        await page.locator(sel).waitFor({ state: 'visible', timeout });
        const box = await page.locator(sel).boundingBox();
        assert.ok(
          box && box.width >= 43.9 && box.height >= 43.9,
          `Expected ${sel} >= 44x44px inside Audio tab, got ${JSON.stringify(box)}`,
        );
        const labelBox = await page.locator(`${sel} span`).first().boundingBox();
        assert.ok(
          labelBox && labelBox.width > 15 && labelBox.height > 8,
          `Expected visible text label inside ${sel}, got ${JSON.stringify(labelBox)}`,
        );
      }
      await page.locator('#settings-tab-display').click();
      for (const sel of ['#settings-camera-toggle', '#settings-photo-toggle']) {
        await page.locator(sel).waitFor({ state: 'visible', timeout });
        const box = await page.locator(sel).boundingBox();
        assert.ok(
          box && box.width >= 43.9 && box.height >= 43.9,
          `Expected ${sel} >= 44x44px inside Display tab, got ${JSON.stringify(box)}`,
        );
        const labelBox = await page.locator(`${sel} span`).first().boundingBox();
        assert.ok(
          labelBox && labelBox.width > 15 && labelBox.height > 8,
          `Expected visible text label inside ${sel}, got ${JSON.stringify(labelBox)}`,
        );
      }
      await page.locator('#settings-camera-toggle').click();
      await page.waitForFunction(
        () => document.querySelector('#settings-camera-toggle')?.dataset.mode === 'third-person',
        null,
        { timeout },
      );
      await page.locator('#settings-photo-toggle').click();
      await page.locator('#photo-bar').waitFor({ state: 'visible', timeout });
      assert.equal(
        await page.evaluate(() => document.querySelector('#audio-settings').open),
        false,
        'Expected tapping #settings-photo-toggle to close #audio-settings',
      );
      await page.locator('#photo-exit').click();
      await page.locator('#photo-bar').waitFor({ state: 'hidden', timeout });

      // 360x800 narrow phone: all 6 top-bar controls stay visible
      await page.setViewportSize({ width: 360, height: 800 });
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      await assertCoarseTopBarRow(360, 6);

      // 320x568 very narrow phone: 6 top-bar controls at >= 44x44px, reachable room switcher, no minimap clipping
      await page.setViewportSize({ width: 320, height: 568 });
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      await assertCoarseTopBarRow(320, 6);
      const narrowRouteBox = await page.locator('#route-card').boundingBox();
      assert.ok(
        narrowRouteBox && narrowRouteBox.y + narrowRouteBox.height <= 568 + 0.5,
        `Expected .route minimap not clipped at 320x568, got ${JSON.stringify(narrowRouteBox)}`,
      );
      await page.locator('#hud-room-trigger').click();
      await page.locator('#room-presence-tab-rooms').click();
      await page.locator('#hud-room-list').waitFor({ state: 'visible', timeout });
      await page.locator('#hud-room-custom-form').waitFor({ state: 'visible', timeout });
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('#hud-room-switcher')?.open, null, {
        timeout,
      });

      // 768x1024 coarse-pointer tablet: all 6 controls stay on one vertically centered row
      await page.setViewportSize({ width: 768, height: 1024 });
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      await assertCoarseTopBarRow(768, 6);
    } finally {
      await touchCtx.context.close();
    }
  }
  if (mode === 'all' || mode === 'touch') {
    await coarseTouchTargets();
  }
  if (mode === 'all' || mode === 'reflow') {
    await reflowAndTextSpacing();
  }
  console.log(
    `Responsive HUD (${mode}): verified non-overlapping flow bands, touch prompt, tooltips/chevron, stacked entry, clamped nameplates, coarse 44px targets, and 320px reflow/text-spacing.`,
  );
}

async function auditCoarseTargetsInRoot(page, rootSelector, label) {
  const result = await page.evaluate((rootSel) => {
    const root = document.querySelector(rootSel);
    if (!root) return { missingRoot: true, checked: 0, violations: [] };
    const interactiveSel =
      'button, a[href], input:not([type="hidden"]), select, summary, [role="button"], [role="tab"], [role="switch"]';
    const seen = new Set();
    const violations = [];
    let checked = 0;

    for (const el of root.querySelectorAll(interactiveSel)) {
      if (el.disabled || el.closest('[hidden]') || el.closest('[aria-hidden="true"]')) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
      // Inline text author links inside chat messages and SVG map canvas pins are not UI chrome controls.
      if (el.classList.contains('chat-author-btn') || el.closest('#district-map-svg')) continue;

      let target = el;
      if (el.tagName === 'INPUT' && el.type === 'checkbox') {
        const wrappingLabel = el.closest('label');
        if (wrappingLabel) target = wrappingLabel;
      }
      if (seen.has(target)) continue;
      seen.add(target);

      const rect = target.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      checked++;
      if (rect.width < 43.5 || rect.height < 43.5) {
        const id = target.id ? `#${target.id}` : '';
        const cls =
          typeof target.className === 'string' && target.className.trim()
            ? `.${target.className.trim().split(/\s+/).join('.')}`
            : '';
        violations.push({
          descriptor: `${target.tagName.toLowerCase()}${id}${cls}`,
          text: (target.textContent || target.getAttribute('aria-label') || '').trim().slice(0, 40),
          width: Math.round(rect.width * 10) / 10,
          height: Math.round(rect.height * 10) / 10,
        });
      }
    }
    return {
      missingRoot: false,
      checked,
      violations,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    };
  }, rootSelector);

  assert.equal(result.missingRoot, false, `Expected root ${rootSelector} for ${label}`);
  assert.ok(result.checked > 0, `Expected at least one interactive control in ${label}`);
  assert.deepEqual(
    result.violations,
    [],
    `Sub-44px coarse-pointer controls in ${label}: ${JSON.stringify(result.violations)}`,
  );
  assert.ok(
    result.scrollWidth <= result.innerWidth + 1,
    `Horizontal overflow in ${label}: scrollWidth=${result.scrollWidth} > innerWidth=${result.innerWidth}`,
  );
}

async function coarseTouchTargets() {
  const ctx = await visit(390, 844, true);
  const { page, context } = ctx;
  const peer = new WebSocket(`${server.origin.replace('http:', 'ws:')}/room`, {
    origin: server.origin,
  });
  let peerId = null;
  let localId = null;
  peer.on('message', (data, isBinary) => {
    if (isBinary) return;
    const msg = JSON.parse(data.toString());
    if (msg.type === 'welcome') peerId = msg.id;
    if (msg.type === 'join' && msg.visitor?.name === 'Elena') localId = msg.visitor.id;
  });
  try {
    await once(peer, 'open');
    peer.send(JSON.stringify({ type: 'join', name: 'Mateo' }));
    await new Promise((r) => setTimeout(r, 120));

    // 1. Arrival + expanded Room Switcher + expanded Audio Check across 320, 390, 768
    await page.evaluate(() => {
      document.querySelector('#room-switcher').open = true;
      document.querySelector('#arrival-audio-check').open = true;
    });
    for (const [width, height] of [
      [320, 568],
      [390, 844],
      [768, 1024],
    ]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
      );
      await auditCoarseTargetsInRoot(page, '#arrival', `Arrival (${width}x${height})`);
    }

    // Join into the world
    await page.setViewportSize({ width: 390, height: 844 });
    await joinVisitor(page, { name: 'Elena', joinReadyTimeout: timeout, readyTimeout: timeout });
    // Wait for Mateo to appear in roster and send a DM to Elena so .chat-reply-btn is rendered
    // (closed-drawer roster rows flush lazily when the presence drawer opens).
    await page.evaluate(() => {
      document.querySelector('#hud-room-switcher').open = true;
    });
    await page.waitForFunction(
      () =>
        document.querySelectorAll('#roster li:not([data-own="true"]):not(.roster-group-header)')
          .length >= 1,
      null,
      { timeout, polling: 150 },
    );
    await page.evaluate(() => {
      document.querySelector('#hud-room-switcher').open = false;
    });
    if (localId && peerId) {
      peer.send(JSON.stringify({ type: 'dm', to: localId, text: 'Hola from Mateo!' }));
      await page.locator('#chat-log li.chat-dm-in .chat-reply-btn').waitFor({
        state: 'attached',
        timeout,
      });
    }

    for (const [width, height] of [
      [320, 568],
      [390, 844],
      [768, 1024],
    ]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
      );

      // 2. Top bar (including #hud-invite-btn) and Emote bar
      await auditCoarseTargetsInRoot(page, '.top-bar', `Top bar (${width}x${height})`);
      const inviteBox = await page.locator('#hud-invite-btn').boundingBox();
      assert.ok(
        inviteBox && inviteBox.width >= 43.5 && inviteBox.height >= 43.5,
        `Expected #hud-invite-btn >= 44x44px at ${width}x${height}, got ${JSON.stringify(inviteBox)}`,
      );
      await auditCoarseTargetsInRoot(page, '#emote-bar', `Emotes (${width}x${height})`);

      // 3. Unified Room & Visitors popover (Visitors tab and Rooms tab)
      await page.evaluate(() => {
        document.querySelector('#hud-room-switcher').open = true;
      });
      await auditCoarseTargetsInRoot(
        page,
        '#hud-room-switcher .hud-room-popover',
        `Room & Visitors - Visitors (${width}x${height})`,
      );
      await page.locator('#room-presence-tab-rooms').click();
      await auditCoarseTargetsInRoot(
        page,
        '#hud-room-switcher .hud-room-popover',
        `Room & Visitors - Rooms (${width}x${height})`,
      );
      await page.locator('#room-presence-tab-visitors').click();
      await page.evaluate(() => {
        document.querySelector('#hud-room-switcher').open = false;
      });

      // 5. Chat (open body, DM reply button, DM target clear button, scope buttons, emoji picker)
      await page.evaluate(() => {
        const toggle = document.querySelector('#chat-toggle');
        if (toggle?.getAttribute('aria-expanded') === 'false') toggle.click();
        const replyBtn = document.querySelector('#chat-log .chat-reply-btn');
        replyBtn?.click();
        const emojiToggle = document.querySelector('#chat-emoji-toggle');
        if (emojiToggle?.getAttribute('aria-expanded') === 'false') emojiToggle.click();
      });
      await auditCoarseTargetsInRoot(page, '.chat', `Chat (${width}x${height})`);
      await page.evaluate(() => {
        const emojiToggle = document.querySelector('#chat-emoji-toggle');
        if (emojiToggle?.getAttribute('aria-expanded') === 'true') emojiToggle.click();
        document.querySelector('#chat-target-clear')?.click();
        const toggle = document.querySelector('#chat-toggle');
        if (toggle?.getAttribute('aria-expanded') === 'true') toggle.click();
      });

      // 6. District Map modal (close, filter chips, 3-button vertical zoom stack, tabs, unclipped bottom row)
      await page.locator('#map-toggle').dispatchEvent('click');
      await page.locator('#district-map-modal').waitFor({ state: 'visible', timeout });
      await auditCoarseTargetsInRoot(
        page,
        '#district-map-modal',
        `District Map (${width}x${height})`,
      );
      const mapChecks = await page.evaluate(() => {
        const panPad = document.querySelector('.map-pan-pad');
        const zoomIn = document.querySelector('#map-zoom-in')?.getBoundingClientRect();
        const zoomOut = document.querySelector('#map-zoom-out')?.getBoundingClientRect();
        const zoomReset = document.querySelector('#map-zoom-reset')?.getBoundingClientRect();
        const body = document.querySelector('.map-modal-body');
        if (body) body.scrollTop = body.scrollHeight;
        const bodyRect = body?.getBoundingClientRect();
        const filterRow = document.querySelector('.journal-filter-row')?.getBoundingClientRect();
        return {
          panHidden: !panPad || getComputedStyle(panPad).display === 'none',
          verticalStack:
            zoomIn &&
            zoomOut &&
            zoomReset &&
            zoomOut.top >= zoomIn.bottom + 7 &&
            zoomReset.top >= zoomOut.bottom + 7,
          filterRowVisible: bodyRect && filterRow && filterRow.bottom <= bodyRect.bottom + 1,
        };
      });
      assert.equal(
        mapChecks.panHidden,
        true,
        `Expected .map-pan-pad hidden on touch (${width}x${height})`,
      );
      assert.equal(
        mapChecks.verticalStack,
        true,
        `Expected vertical 3-button zoom stack with >=8px gap (${width}x${height})`,
      );
      assert.equal(
        mapChecks.filterRowVisible,
        true,
        `Expected bottom district filter row unclipped after scrolling (${width}x${height})`,
      );
      await page.locator('#district-map-close').dispatchEvent('click');
      await page.locator('#district-map-modal').waitFor({ state: 'hidden', timeout });

      // 7. Help modal (close, tabs, unclipped footer)
      await page.evaluate(() => {
        document.querySelector('#audio-settings').open = true;
      });
      await page.locator('#controls-help-toggle').dispatchEvent('click');
      await page.locator('#controls-help-modal').waitFor({ state: 'visible', timeout });
      await auditCoarseTargetsInRoot(page, '#controls-help-modal', `Help (${width}x${height})`);
      const helpFooterVisible = await page.evaluate(() => {
        const shell = document.querySelector('.help-modal-shell')?.getBoundingClientRect();
        const footer = document.querySelector('.help-modal-footer')?.getBoundingClientRect();
        return Boolean(shell && footer && footer.bottom <= shell.bottom + 1);
      });
      assert.equal(
        helpFooterVisible,
        true,
        `Expected Help modal footer unclipped (${width}x${height})`,
      );
      await page.locator('#controls-help-close').dispatchEvent('click');
      await page.locator('#controls-help-modal').waitFor({ state: 'hidden', timeout });
    }
  } finally {
    peer.close();
    await context.close();
  }
  console.log(
    'Coarse touch targets: verified >= 44x44px across Arrival, Room Switcher, Top Bar, Roster, Chat, Emotes, District Map, and Help at 320x568, 390x844, and 768x1024.',
  );
}

async function setWcagTextSpacing(page, enabled) {
  await page.evaluate((apply) => {
    const props = [
      ['line-height', '1.5'],
      ['letter-spacing', '0.12em'],
      ['word-spacing', '0.16em'],
    ];
    for (const el of document.querySelectorAll('body, body *')) {
      if (el instanceof SVGElement) continue;
      for (const [prop, value] of props) {
        if (apply) {
          el.style.setProperty(prop, value, 'important');
        } else {
          el.style.removeProperty(prop);
        }
      }
      if (el.tagName === 'P') {
        if (apply) {
          el.style.setProperty('margin-bottom', '2em', 'important');
        } else {
          el.style.removeProperty('margin-bottom');
        }
      }
    }
  }, enabled);
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
}

async function assertReflowControls(
  page,
  selector,
  { label, viewportWidth = 320, minHeight = 0, checkVerticalClip = false } = {},
) {
  const result = await page.evaluate((sel) => {
    const items = [];
    for (const el of document.querySelectorAll(sel)) {
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || el.hidden) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      items.push({
        id: el.id || el.className || el.tagName,
        text: (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 60),
        rect: {
          x: r.x,
          y: r.y,
          width: r.width,
          height: r.height,
          right: r.right,
          bottom: r.bottom,
        },
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
      });
    }
    return {
      docScrollWidth: document.documentElement.scrollWidth,
      items,
    };
  }, selector);

  assert.ok(
    result.docScrollWidth <= viewportWidth + 1,
    `Expected no horizontal page overflow (${label}): documentElement.scrollWidth=${result.docScrollWidth} > ${viewportWidth}`,
  );
  assert.ok(
    result.items.length > 0,
    `Expected at least one visible control matching "${selector}" (${label})`,
  );

  for (const item of result.items) {
    assert.ok(
      item.scrollWidth <= item.clientWidth + 1,
      `Expected no horizontal text clipping (${label}) on ${item.id} ("${item.text}"): scrollWidth=${item.scrollWidth}, clientWidth=${item.clientWidth}`,
    );
    if (checkVerticalClip) {
      assert.ok(
        item.scrollHeight <= item.clientHeight + 1,
        `Expected no vertical text clipping (${label}) on ${item.id} ("${item.text}"): scrollHeight=${item.scrollHeight}, clientHeight=${item.clientHeight}`,
      );
    }
    if (minHeight > 0) {
      assert.ok(
        item.rect.height >= minHeight - 0.1,
        `Expected ${item.id} height >= ${minHeight}px (${label}), got ${item.rect.height}`,
      );
    }
    assert.ok(
      item.rect.x >= -0.5 && item.rect.right <= viewportWidth + 0.5,
      `Expected ${item.id} inside ${viewportWidth}px viewport (${label}), got ${JSON.stringify(item.rect)}`,
    );
  }

  for (let i = 0; i < result.items.length; i++) {
    for (let j = i + 1; j < result.items.length; j++) {
      const a = result.items[i];
      const b = result.items[j];
      assert.equal(
        boxesOverlap(a.rect, b.rect),
        false,
        `Expected zero overlap (${label}) between ${a.id} (${JSON.stringify(a.rect)}) and ${b.id} (${JSON.stringify(b.rect)})`,
      );
    }
  }
}

async function reflowAndTextSpacing() {
  const width = 320;
  const height = 700;
  const session = await visit(width, height, false);
  try {
    const { page } = session;

    // 1. Arrival screen at 320px in EN and KO, with and without WCAG 2.2 SC 1.4.12 text spacing.
    for (const locale of ['en', 'ko']) {
      if (locale === 'ko') {
        await page.locator('#arrival-locale-toggle').dispatchEvent('click');
        await waitForLocaleApplied(page, 'ko');
      }
      for (const spacing of [false, true]) {
        await setWcagTextSpacing(page, spacing);
        const tag = `Arrival 320px (${locale}, spacing=${spacing})`;
        await assertReflowControls(page, '#motion-toggle, #arrival-locale-toggle', {
          label: tag,
          viewportWidth: width,
        });
        await maybeCapture(page, `reflow-arrival-320-${locale}${spacing ? '-spacing' : ''}`);
      }
      await setWcagTextSpacing(page, false);
    }
    // Reset Arrival to English before joining.
    await page.locator('#arrival-locale-toggle').dispatchEvent('click');
    await waitForLocaleApplied(page, 'en');

    // 2. Join the world and verify Settings, Chat unread badge, Emotes, Photo Mode, and District Map.
    await joinVisitor(page, { name: 'Elena', joinReadyTimeout: timeout, readyTimeout: timeout });

    for (const locale of ['en', 'ko']) {
      if (locale === 'ko') {
        await page.evaluate(() => {
          document.querySelector('#audio-settings').open = true;
        });
        await page.locator('#settings-tab-general').dispatchEvent('click');
        await page.locator('#hud-locale-toggle').dispatchEvent('click');
        await waitForLocaleApplied(page, 'ko');
        await page.evaluate(() => {
          document.querySelector('#audio-settings').open = false;
        });
      }

      for (const spacing of [false, true]) {
        await setWcagTextSpacing(page, spacing);
        const suffix = `${locale}${spacing ? '-spacing' : ''}`;

        // Settings popover: tabs and action buttons
        await page.evaluate(() => {
          document.querySelector('#audio-settings').open = true;
        });
        await page.locator('#settings-tab-general').dispatchEvent('click');
        await page.locator('#settings-actions').waitFor({ state: 'visible', timeout });
        await assertReflowControls(page, '#audio-settings .settings-tab', {
          label: `Settings tabs 320px (${suffix})`,
          viewportWidth: width,
        });
        await assertReflowControls(page, '#settings-actions > button', {
          label: `Settings actions 320px (${suffix})`,
          viewportWidth: width,
        });
        if (spacing) await maybeCapture(page, `reflow-settings-320-${suffix}`);
        await page.evaluate(() => {
          document.querySelector('#audio-settings').open = false;
        });

        // Chat unread badge and Emote bar
        await page.evaluate(() => {
          const badge = document.querySelector('#chat-unread');
          if (badge) {
            badge.textContent = '12';
            badge.hidden = false;
          }
        });
        await assertReflowControls(page, '#chat-unread, .chat-header-actions', {
          label: `Chat unread 320px (${suffix})`,
          viewportWidth: width,
          checkVerticalClip: true,
        });
        await page.evaluate(() => {
          const badge = document.querySelector('#chat-unread');
          if (badge) {
            badge.textContent = '0';
            badge.hidden = true;
          }
        });
        await assertReflowControls(page, '#emote-bar .emote-btn', {
          label: `Emote bar 320px (${suffix})`,
          viewportWidth: width,
          checkVerticalClip: true,
        });

        // Photo Mode toolbar: both 1st-person and 3rd-person view toggle labels
        await page.evaluate(() => {
          document.querySelector('#audio-settings').open = true;
        });
        await page.locator('#settings-tab-display').dispatchEvent('click');
        await page.locator('#settings-photo-toggle').dispatchEvent('click');
        await page.locator('#photo-bar').waitFor({ state: 'visible', timeout });
        await setWcagTextSpacing(page, spacing);
        await assertReflowControls(page, '#photo-bar .photo-btn', {
          label: `Photo bar 1st-person 320px (${suffix})`,
          viewportWidth: width,
          minHeight: 44,
        });
        await maybeCapture(page, `reflow-photo-320-${suffix}`);
        await page.locator('#photo-view-toggle').dispatchEvent('click');
        await page.waitForFunction(
          () =>
            document.querySelector('#photo-view-toggle')?.getAttribute('aria-pressed') === 'true',
          null,
          { timeout },
        );
        await assertReflowControls(page, '#photo-bar .photo-btn', {
          label: `Photo bar 3rd-person 320px (${suffix})`,
          viewportWidth: width,
          minHeight: 44,
        });
        await page.locator('#photo-view-toggle').dispatchEvent('click');
        await page.waitForFunction(
          () =>
            document.querySelector('#photo-view-toggle')?.getAttribute('aria-pressed') === 'false',
          null,
          { timeout },
        );
        await page.locator('#photo-exit').dispatchEvent('click');
        await page.locator('#photo-bar').waitFor({ state: 'hidden', timeout });

        // District Map modal: detail card actions, journal filter row, and wrapped journal titles
        await page.locator('#map-toggle').dispatchEvent('click');
        await page.locator('#district-map-modal').waitFor({ state: 'visible', timeout });
        await page.locator('#journal-list .journal-item-btn').first().waitFor({
          state: 'visible',
          timeout,
        });
        await page.evaluate(() => {
          const buttons = [...document.querySelectorAll('#journal-list .journal-item-btn')];
          let longest = buttons[0];
          let maxLen = 0;
          for (const btn of buttons) {
            const len = (btn.querySelector('.journal-item-title')?.textContent || '').trim().length;
            if (len > maxLen) {
              maxLen = len;
              longest = btn;
            }
          }
          longest?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        });
        await page.locator('#map-detail-card').waitFor({ state: 'visible', timeout });
        await setWcagTextSpacing(page, spacing);
        await assertReflowControls(page, '.map-detail-actions > button', {
          label: `Map detail actions 320px (${suffix})`,
          viewportWidth: width,
        });
        await assertReflowControls(page, '.journal-filter-row > *', {
          label: `Journal filter row 320px (${suffix})`,
          viewportWidth: width,
        });
        await assertReflowControls(page, '#journal-list .journal-item-title', {
          label: `Journal item titles 320px (${suffix})`,
          viewportWidth: width,
          checkVerticalClip: true,
        });
        const journalIconOverlaps = await page.evaluate(() => {
          const issues = [];
          for (const btn of document.querySelectorAll('#journal-list .journal-item-btn')) {
            const title = btn.querySelector('.journal-item-title');
            const icon = btn.querySelector('.journal-item-icon');
            if (!title || !icon) continue;
            const tr = title.getBoundingClientRect();
            const ir = icon.getBoundingClientRect();
            if (
              tr.right > ir.left + 0.5 &&
              ir.right > tr.left + 0.5 &&
              tr.bottom > ir.top + 0.5 &&
              ir.bottom > tr.top + 0.5
            ) {
              issues.push({
                title: (title.textContent || '').trim(),
                titleRect: tr.toJSON(),
                iconRect: ir.toJSON(),
              });
            }
          }
          return issues;
        });
        assert.deepEqual(
          journalIconOverlaps,
          [],
          `Expected zero overlap between .journal-item-title and .journal-item-icon (${suffix})`,
        );
        if (spacing) await maybeCapture(page, `reflow-map-320-${suffix}`);

        // Activate waypoint and verify wayfinding pill & minimap labels at 320px and 1280px
        await page.locator('#map-detail-waypoint').dispatchEvent('click');
        await page.locator('#district-map-close').dispatchEvent('click');
        await page.locator('#district-map-modal').waitFor({ state: 'hidden', timeout });
        await page.locator('#wayfinding-pill').waitFor({ state: 'visible', timeout });
        await page.locator('#route-waypoint').waitFor({ state: 'visible', timeout });
        await setWcagTextSpacing(page, spacing);
        await assertReflowControls(
          page,
          '#wayfinding-pill > .wayfinding-dot, #wayfinding-text, #wayfinding-pill > .wayfinding-btn',
          {
            label: `Wayfinding pill 320px (${suffix})`,
            viewportWidth: width,
            checkVerticalClip: true,
          },
        );
        await assertReflowControls(page, '#route-name, #route-waypoint', {
          label: `Minimap labels 320px (${suffix})`,
          viewportWidth: width,
          checkVerticalClip: true,
        });
        await assertReflowControls(page, '.chat, .route', {
          label: `Chat and minimap 320px (${suffix})`,
          viewportWidth: width,
        });
        if (spacing) await maybeCapture(page, `reflow-wayfinding-320-${suffix}`);

        await page.setViewportSize({ width: 1280, height: 800 });
        await page.evaluate(
          () =>
            new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
        );
        await assertReflowControls(
          page,
          '#wayfinding-pill > .wayfinding-dot, #wayfinding-text, #wayfinding-pill > .wayfinding-btn',
          {
            label: `Wayfinding pill 1280px (${suffix})`,
            viewportWidth: 1280,
            checkVerticalClip: true,
          },
        );
        await assertReflowControls(page, '#route-name, #route-waypoint', {
          label: `Minimap labels 1280px (${suffix})`,
          viewportWidth: 1280,
          checkVerticalClip: true,
        });
        if (spacing) await maybeCapture(page, `reflow-wayfinding-1280-${suffix}`);

        await page.setViewportSize({ width, height });
        await page.evaluate(
          () =>
            new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
        );
        await page.locator('#wayfinding-action').dispatchEvent('click');
        await page.locator('#wayfinding-pill').waitFor({ state: 'hidden', timeout });

        // Top-bar room switcher trigger & label across 320x700, 1024x800, and 1280x800
        // with default and long custom room names under WCAG 1.4.12 text spacing.
        const longCustomRoomName =
          locale === 'ko'
            ? '마리골드축제광장아주긴사용자정의방이름2026'
            : 'Marigold Plaza SuperLongUnbrokenCustomRoomName2026';
        for (const [vpW, vpH] of [
          [width, height],
          [1024, 800],
          [1280, 800],
        ]) {
          await page.setViewportSize({ width: vpW, height: vpH });
          await page.evaluate(
            () =>
              new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
          );
          await assertReflowControls(page, '.brand, #hud-room-trigger', {
            label: `Room trigger ${vpW}px (${suffix})`,
            viewportWidth: vpW,
            checkVerticalClip: true,
          });
          await assertReflowControls(page, '#hud-room-label', {
            label: `Room label ${vpW}px (${suffix})`,
            viewportWidth: vpW,
            checkVerticalClip: true,
          });
          if (spacing && (vpW === 1280 || vpW === 320)) {
            await maybeCapture(page, `reflow-room-label-${vpW}-${suffix}`);
          }

          const originalRoomName = await page.evaluate((customName) => {
            const labelEl = document.getElementById('hud-room-label');
            const prev = labelEl ? labelEl.textContent : '';
            if (labelEl) labelEl.textContent = customName;
            return prev;
          }, longCustomRoomName);
          await page.evaluate(
            () =>
              new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
          );
          await assertReflowControls(page, '.brand, #hud-room-trigger', {
            label: `Room trigger long custom ${vpW}px (${suffix})`,
            viewportWidth: vpW,
            checkVerticalClip: true,
          });
          await assertReflowControls(page, '#hud-room-label', {
            label: `Room label long custom ${vpW}px (${suffix})`,
            viewportWidth: vpW,
            checkVerticalClip: true,
          });
          if (spacing && (vpW === 1280 || vpW === 320)) {
            await maybeCapture(page, `reflow-room-label-long-${vpW}-${suffix}`);
          }
          await page.evaluate((prev) => {
            const labelEl = document.getElementById('hud-room-label');
            if (labelEl) labelEl.textContent = prev;
          }, originalRoomName);
        }
        await page.setViewportSize({ width, height });
        await page.evaluate(
          () =>
            new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
        );
      }
      await setWcagTextSpacing(page, false);
    }

    // 2b. Verify #nav-pad stays inside the viewport and #nav-pad-close is unobstructed across short/zoomed and desktop viewports.
    for (const [vpW, vpH] of [
      [640, 360],
      [844, 390],
      [667, 320],
      [320, 256],
      [1280, 420],
      [1280, 720],
    ]) {
      await page.setViewportSize({ width: vpW, height: vpH });
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      await page.evaluate(() => {
        const details = document.getElementById('audio-settings');
        if (details) details.open = true;
      });
      await page.locator('#nav-pad-toggle').waitFor({ state: 'attached', timeout });
      await page.evaluate(() => {
        const toggle = document.getElementById('nav-pad-toggle');
        toggle?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
      });
      await page.locator('#nav-pad').waitFor({ state: 'visible', timeout });
      const navMetrics = await page.evaluate(() => {
        const pad = document.getElementById('nav-pad');
        const closeBtn = document.getElementById('nav-pad-close');
        const padRect = pad.getBoundingClientRect();
        const closeRect = closeBtn.getBoundingClientRect();
        const style = getComputedStyle(pad);
        const cx = closeRect.left + closeRect.width / 2;
        const cy = closeRect.top + closeRect.height / 2;
        const hitEl = document.elementFromPoint(cx, cy);
        return {
          padRect: padRect.toJSON(),
          closeRect: closeRect.toJSON(),
          position: style.position,
          zIndex: style.zIndex,
          scrollWidth: pad.scrollWidth,
          clientWidth: pad.clientWidth,
          scrollTop: pad.scrollTop,
          activeId: document.activeElement?.id || '',
          hitClose: Boolean(hitEl && (hitEl === closeBtn || closeBtn.contains(hitEl))),
          hitTag: hitEl ? `${hitEl.tagName}#${hitEl.id}.${hitEl.className}` : 'null',
        };
      });
      const label = `#nav-pad at ${vpW}x${vpH}`;
      assert.ok(
        navMetrics.padRect.top >= -0.5 &&
          navMetrics.padRect.left >= -0.5 &&
          navMetrics.padRect.bottom <= vpH + 0.5 &&
          navMetrics.padRect.right <= vpW + 0.5,
        `Expected ${label} inside viewport: ${JSON.stringify(navMetrics.padRect)}`,
      );
      assert.ok(
        navMetrics.closeRect.top >= -0.5 &&
          navMetrics.closeRect.left >= -0.5 &&
          navMetrics.closeRect.bottom <= vpH + 0.5 &&
          navMetrics.closeRect.right <= vpW + 0.5,
        `Expected #nav-pad-close inside viewport at ${vpW}x${vpH}: ${JSON.stringify(navMetrics.closeRect)}`,
      );
      assert.ok(
        navMetrics.scrollWidth <= navMetrics.clientWidth + 1,
        `Expected no horizontal overflow in ${label}: scrollWidth=${navMetrics.scrollWidth} clientWidth=${navMetrics.clientWidth}`,
      );
      assert.equal(
        navMetrics.hitClose,
        true,
        `Expected #nav-pad-close unobstructed at ${vpW}x${vpH}, got hit=${navMetrics.hitTag}`,
      );
      assert.equal(
        navMetrics.activeId,
        'nav-pad-close',
        `Expected keyboard focus on #nav-pad-close at ${vpW}x${vpH}`,
      );
      assert.equal(navMetrics.scrollTop, 0, `Expected #nav-pad scrollTop=0 at ${vpW}x${vpH}`);
      if (vpH <= 660) {
        assert.equal(navMetrics.position, 'fixed', `Expected fixed position for ${label}`);
        assert.equal(navMetrics.zIndex, '6', `Expected z-index 6 for ${label}`);
      } else {
        assert.equal(navMetrics.position, 'static', `Expected static grid position for ${label}`);
      }
      await page.locator('#nav-pad-close').dispatchEvent('click');
      await page.locator('#nav-pad').waitFor({ state: 'hidden', timeout });
    }
    await page.setViewportSize({ width, height });

    // 3. Leave the world and verify #motion-toggle reattaches cleanly inside #arrival-controls.
    await page.locator('#leave').dispatchEvent('click');
    await page.locator('#arrival').waitFor({ state: 'visible', timeout });
    const reattached = await page.evaluate(
      () => document.querySelector('#motion-toggle')?.parentElement?.id === 'arrival-controls',
    );
    assert.equal(
      reattached,
      true,
      'Expected leaving the world to reattach #motion-toggle inside #arrival-controls',
    );
    await assertReflowControls(page, '#motion-toggle, #arrival-locale-toggle', {
      label: 'Arrival after Leave 320px',
      viewportWidth: width,
    });
  } finally {
    await session.context.close();
  }
  console.log(
    'Reflow & text spacing (SC 1.4.10 / 1.4.12): verified zero overlap and zero clipping at 320px and 1280px across Arrival, Settings, Chat unread, Emotes, Photo Mode, District Map journal, Wayfinding pill, Minimap labels, and Leave in en/ko.',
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
    // Let the scalar movement envelope finish coasting (~208 ms max simulated time,
    // or a couple of frames under slow SwiftShader rendering) before checking for drift.
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          const started = performance.now();
          let frames = 0;
          function settle() {
            frames += 1;
            if (frames >= 3 && performance.now() - started >= 300) {
              resolve();
              return;
            }
            requestAnimationFrame(settle);
          }
          requestAnimationFrame(settle);
        }),
    );
    const stopped = await position();
    await page.waitForTimeout(260);
    assert.equal(await position(), stopped);
  };

  const initial = await position();
  await touch('touchStart', point(0, 0));
  await resting();
  assert.equal(await position(), initial, 'Centered stick must not move');

  // A second finger drags the view left; forward then follows the new heading. This runs
  // first, while the visitor is still near the spawn on the wide part of the bridge, and
  // waits for both effects in one page-side poll so slow frames add little drift.
  const look = { id: 2, x: 325, y: 336 };
  await touch('touchStart', point(0, -50), look);
  await touch('touchMove', point(0, -50), { ...look, x: look.x - 65 });
  const lookResult = await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const turn = () => {
          const match = document
            .querySelector('#map-aim')
            .getAttribute('transform')
            .match(/rotate\(([-.0-9]+)\)/);
          return Number(match?.[1]);
        };
        const north = () => Number(document.querySelector('#map-marker').getAttribute('cy'));
        const deadline = performance.now() + 90_000;
        let startNorth;
        function step() {
          if (performance.now() > deadline) {
            reject(new Error('Touch look did not rotate the view and walk forward'));
            return;
          }
          const angle = turn();
          if (startNorth === undefined) {
            if (angle > 12) startNorth = north();
          } else if (north() > startNorth + 0.5) {
            resolve({ angle, startNorth, north: north() });
            return;
          }
          requestAnimationFrame(step);
        }
        requestAnimationFrame(step);
      }),
  );
  assert.ok(lookResult.angle > 12, `Expected a leftward turn, got rotate(${lookResult.angle})`);
  assert.ok(
    lookResult.north > lookResult.startNorth + 0.5,
    'forward should follow the turned heading',
  );
  // Drag the view back to north so later stick directions match the map axes, then release.
  await touch('touchMove', point(0, -50), look);
  await touch('touchEnd');
  await resting();
  assert.equal(await page.evaluate(() => document.pointerLockElement), null);

  // Recentre the stick between phases so the visitor stops while the driver awaits the
  // next step; at low frame rates a held stick otherwise keeps walking to the bridge edge.
  const recentre = () => touch('touchMove', point(0, 0));
  await touch('touchStart', point(0, 0));
  await resting();
  await touch('touchMove', point(0, -10));
  const slow = await touchSpeed(page);
  assert.ok(
    slow > 0 && slow < WALK_SPEED - 0.5,
    `Near-center drag should micro-position slower than walk speed: ${slow} units/s`,
  );
  await recentre();
  await touch('touchMove', point(0, -80));
  const fast = await touchSpeed(page);
  assert.ok(Math.abs(fast - RUN_SPEED) < 0.5, `Full drag: ${fast} units/s`);
  await recentre();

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
    { timeout },
  );
  await recentre();
  await touch('touchEnd');
  await resting();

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
    { timeout },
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

// The app intentionally keeps only the exploration journal (coco.exploration.v1) plus the
// recent/favorite room lists (coco.recentRooms, coco.favoriteRooms) in localStorage.
const PERSISTED_EXPLORATION_KEY = 'coco.exploration.v1';
const PERSISTED_LOCAL_KEYS = new Set([
  PERSISTED_EXPLORATION_KEY,
  'coco.recentRooms',
  'coco.favoriteRooms',
]);

async function noStorage({ page, context }) {
  assert.deepEqual(await context.cookies(), []);
  const usage = await page.evaluate(async () => ({
    localKeys: Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)),
    sessionCount: sessionStorage.length,
    indexedDbCount: (await indexedDB.databases()).length,
    cacheCount: (await caches.keys()).length,
  }));
  assert.deepEqual(
    usage.localKeys.filter((key) => !PERSISTED_LOCAL_KEYS.has(key)),
    [],
    `unexpected localStorage keys: ${usage.localKeys.join(', ')}`,
  );
  assert.equal(usage.sessionCount, 0, 'sessionStorage must stay empty');
  assert.equal(usage.indexedDbCount, 0, 'IndexedDB must stay empty');
  assert.equal(usage.cacheCount, 0, 'Cache Storage must stay empty');
}

async function districtTour({ includeExtras = true } = {}) {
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
    };
  });
  assert.equal(staticLangs.eyebrowLang, 'es');
  assert.equal(staticLangs.eyebrowRules.length, 2);
  assert.ok(
    staticLangs.eyebrowRules.every((w) => w >= 20),
    `expected decorative eyebrow lines, got ${staticLangs.eyebrowRules}`,
  );
  assert.equal(staticLangs.footerEs, '01 / PUENTE DE FLORES');
  assert.equal(
    await a.page.locator('#settings-audio-toggle').count(),
    0,
    'Settings popover must stay deferred on arrival before first open',
  );
  await shot(a.page, '01-arrival-vista');
  const arrivalRender = await a.page.evaluate(() =>
    document.querySelector('#world')?.__renderInfo?.(),
  );
  assert.ok(
    arrivalRender && arrivalRender.calls > 0,
    `expected positive WebGL draw calls, got ${JSON.stringify(arrivalRender)}`,
  );
  assert.ok(
    arrivalRender.calls <= 550,
    `expected bounded panoramic draw calls <= 550 after spatial BatchedMesh chunking (was 1,600+), got ${arrivalRender.calls}`,
  );
  assert.ok(
    arrivalRender.cityBatches > 73 && arrivalRender.cityBatches <= 500,
    `expected bounded spatially chunked cityBatches in (73, 500], got ${arrivalRender.cityBatches}`,
  );
  assert.equal(
    arrivalRender.cityNodes,
    arrivalRender.cityBatches + 1,
    `expected ${arrivalRender.cityBatches + 1} static city scene-graph nodes (1 root + ${arrivalRender.cityBatches} BatchedMesh), got ${arrivalRender.cityNodes}`,
  );
  console.log(
    `Arrival vista WebGL draw calls: ${arrivalRender.calls} (${arrivalRender.cityBatches} static city batches, ${arrivalRender.cityNodes} static nodes, ${arrivalRender.triangles} triangles).`,
  );
  assert.equal(
    await a.page.locator('#voice-toggle').isVisible(),
    false,
    'Voice toggle stays hidden on arrival',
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
  // HUD markup mounts lazily after join; wait for the initial route label to localize.
  await a.page.waitForFunction(
    () => {
      const route = document.querySelector('#route-name');
      return (
        route &&
        route.getAttribute('lang') === null &&
        Boolean(route.querySelector('span[lang="es"]'))
      );
    },
    null,
    { timeout },
  );
  const bridgeRoute = await a.page.evaluate(() => ({
    parentLang: document.querySelector('#route-name').getAttribute('lang'),
    text: document.querySelector('#route-name').textContent,
    es: document.querySelector('#route-name span[lang="es"]')?.textContent,
    ko: document.querySelector('#route-name span[lang="ko"]')?.textContent,
    worldLabelLang: document.querySelector('.world-label')?.getAttribute('lang'),
  }));
  assert.equal(bridgeRoute.parentLang, null);
  assert.equal(bridgeRoute.text, 'Puente de Flores');
  assert.equal(bridgeRoute.es, 'Puente de Flores');
  assert.equal(bridgeRoute.ko, undefined);
  assert.equal(bridgeRoute.worldLabelLang, 'es');
  assert.equal(
    await a.page.locator('#voice-toggle').isVisible(),
    true,
    'Voice toggle is visible after join',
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
  await a.page.locator('#audio-settings summary').click();
  await a.page.waitForFunction(
    () => document.querySelector('#settings-audio-toggle')?.dataset.state === 'on',
    null,
    { timeout },
  );
  assert.equal(await a.page.locator('#settings-audio-toggle').getAttribute('aria-pressed'), 'true');
  assert.equal(await a.page.locator('#settings-audio-label').textContent(), 'Music');
  await a.page.locator('#audio-settings summary').click();

  // Clicking HUD buttons should return focus to #world so Enter reliably opens chat.
  await a.page.locator('#voice-toggle').click();
  assert.equal(await a.page.locator('#voice-toggle').getAttribute('aria-pressed'), 'false');
  assert.equal(await a.page.evaluate(() => document.activeElement?.id), 'world');
  await a.page.locator('#voice-toggle').click();
  assert.equal(await a.page.locator('#voice-toggle').getAttribute('aria-pressed'), 'true');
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

  // Escape returns focus from HUD controls to #world so Enter opens chat.
  await a.page.locator('#voice-toggle').focus();
  assert.equal(await a.page.evaluate(() => document.activeElement?.id), 'voice-toggle');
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
  const readRosterState = () =>
    a.page.evaluate(() => {
      const rows = [...document.querySelectorAll('#roster li:not(.roster-group-header)')];
      const selfRow = document.querySelector('#roster li[data-own="true"]');
      const remoteRow = document.querySelector(
        '#roster li:not([data-own="true"]):not(.roster-group-header)',
      );
      const muteBtn = remoteRow?.querySelector('.roster-mute');
      const locateBtn = remoteRow?.querySelector('.roster-locate');
      const muteRect = muteBtn?.getBoundingClientRect();
      const locateRect = locateBtn?.getBoundingClientRect();
      return {
        rowCount: rows.length,
        selfCount: document.querySelectorAll('#roster li[data-own="true"]').length,
        remoteCount: document.querySelectorAll(
          '#roster li:not([data-own="true"]):not(.roster-group-header)',
        ).length,
        selfName: selfRow?.querySelector('.roster-name')?.textContent ?? null,
        selfMuteCount: selfRow?.querySelectorAll('.roster-mute').length ?? -1,
        selfLocateCount: selfRow?.querySelectorAll('.roster-locate').length ?? -1,
        remoteName: remoteRow?.querySelector('.roster-name')?.textContent ?? null,
        muteVisible: Boolean(muteRect && muteRect.width > 0 && muteRect.height > 0),
        locateVisible: Boolean(locateRect && locateRect.width > 0 && locateRect.height > 0),
        locateText: locateBtn?.textContent ?? null,
        mutePressed: muteBtn?.getAttribute('aria-pressed') ?? null,
      };
    });
  await a.page.evaluate(() => {
    document.querySelector('.presence-card > summary')?.click();
  });
  // The first open lazily fetches the room switcher CSS chunk; wait for the roster popover
  // controls to gain layout before reading their visibility.
  await a.page.waitForFunction(
    () => {
      const muteBtn = document.querySelector(
        '#roster li:not([data-own="true"]):not(.roster-group-header) .roster-mute',
      );
      const rect = muteBtn?.getBoundingClientRect();
      return Boolean(rect && rect.width > 0 && rect.height > 0);
    },
    null,
    { timeout },
  );
  const initial = await readRosterState();
  const { muteAfterFirst, muteAfterSecond, koLocale } = await a.page.evaluate(() => {
    const muteBtn = document.querySelector(
      '#roster li:not([data-own="true"]):not(.roster-group-header) .roster-mute',
    );
    muteBtn?.click();
    const muteAfterFirst = muteBtn?.getAttribute('aria-pressed') ?? null;
    muteBtn?.click();
    const muteAfterSecond = muteBtn?.getAttribute('aria-pressed') ?? null;

    const localeToggle = document.querySelector('#hud-locale-toggle');
    localeToggle?.click();
    return {
      muteAfterFirst,
      muteAfterSecond,
      koLocale: localeToggle?.dataset.locale ?? null,
    };
  });
  await waitForLocaleApplied(a.page, 'ko');
  const ko = await readRosterState();
  const enLocale = await a.page.evaluate(() => {
    const localeToggle = document.querySelector('#hud-locale-toggle');
    localeToggle?.click();
    return localeToggle?.dataset.locale ?? null;
  });
  await waitForLocaleApplied(a.page, 'en');
  const en = await readRosterState();
  await a.page.evaluate(() => {
    localStorage.removeItem('coco-locale');
    document.querySelector('.presence-card > summary')?.click();
  });
  const rosterCheck = { initial, muteAfterFirst, muteAfterSecond, koLocale, ko, enLocale, en };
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
  assert.equal(
    await a.page.locator('.avatar-name:not([hidden])').filter({ hasText: 'Sol' }).count(),
    0,
    'own nameplate stays hidden for the local visitor',
  );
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
  assert.equal(await a.page.evaluate(() => document.activeElement.id), 'world');
  console.log(
    `First-person chat: Enter focused chat and released ${chatCapture ? 'pointer lock' : 'look controls'}; typing did not move the visitor; Escape returned focus to #world.`,
  );

  const literal = '<b>Viva la luz</b>';
  // Send the literal message and a rapid follow-up inside the 430 ms client cooldown in one task,
  // so the cooldown check does not depend on frame rate between separate Playwright calls.
  const rapidSend = await a.page.evaluate((literal) => {
    const form = document.querySelector('#chat-form');
    const input = document.querySelector('#chat-input');
    const submit = (text) => {
      input.value = text;
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    };
    submit(literal);
    submit('Draft during cooldown');
    return {
      value: input.value,
      status: document.querySelector('#chat-status').textContent.trim(),
    };
  }, literal);
  assert.equal(rapidSend.value, 'Draft during cooldown');
  assert.ok(rapidSend.status.length > 0, 'rapid second send should show inline cooldown notice');
  await b.page.locator('#chat-log').getByText(literal, { exact: false }).waitFor({ timeout });
  assert.equal(await b.page.locator('#chat-log b').count(), 0);
  await a.page.waitForTimeout(460);
  await a.page.getByRole('button', { name: 'Send message' }).click();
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
  await shot(a.page, '02-marigold-bridge-multiplayer', {
    expectedLocation: 'Marigold Bridge',
  });
  await a.page.keyboard.press('Escape');
  await runTo(a.page, 'ArrowUp', 'cy', 19);
  await visibleName(b.page, 'Sol').waitFor({ timeout });
  console.log(
    'Two Chrome contexts saw each other from first person and saw remote movement; two-way text chat and no cookies, session, IndexedDB, or cache storage.',
  );

  await b.page.getByRole('button', { name: 'Leave' }).click();
  await b.page.waitForFunction(() => window.__audioContexts[0]?.state === 'suspended', null, {
    timeout,
  });
  await query(a.page, '#presence-count', '1');
  await visibleName(a.page, 'Luna').waitFor({ state: 'detached', timeout });
  await a.page.evaluate(() => {
    document.querySelector('.presence-card').open = true;
  });
  await a.page.waitForFunction(
    () => document.querySelectorAll('#roster li:not(.roster-group-header)').length === 1,
    null,
    { timeout, polling: 100 },
  );
  assert.equal(await a.page.locator('#roster li:not(.roster-group-header)').count(), 1);
  await a.page.evaluate(() => {
    document.querySelector('.presence-card').open = false;
  });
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
  await a.page.evaluate(() => {
    document.querySelector('.presence-card').open = true;
  });
  await a.page.waitForFunction(
    () => document.querySelectorAll('#roster li:not(.roster-group-header)').length === 2,
    null,
    { timeout, polling: 100 },
  );
  assert.equal(await a.page.locator('#roster li:not(.roster-group-header)').count(), 2);
  assert.equal(
    await a.page
      .locator('#roster li:not([data-own="true"]):not(.roster-group-header) .roster-mute')
      .count(),
    1,
  );
  assert.equal(
    await a.page
      .locator('#roster li:not([data-own="true"]):not(.roster-group-header) .roster-locate')
      .count(),
    1,
  );
  await a.page.evaluate(() => {
    document.querySelector('.presence-card').open = false;
  });
  await b.page.locator('#chat-log li').first().waitFor({ timeout });
  assert.equal(
    await b.page.locator('#chat-log li').count(),
    3,
    'rejoin replays the recent room chat history',
  );

  await b.page.bringToFront();
  await b.page.evaluate(() => {
    document.querySelector('#audio-settings').open = true;
  });
  await b.page.locator('#settings-camera-toggle').dispatchEvent('click');
  await b.page.waitForFunction(
    () => document.querySelector('#settings-camera-toggle')?.dataset.mode === 'third-person',
    null,
    { timeout },
  );
  await b.page.evaluate(() => {
    document.querySelector('#audio-settings').open = false;
  });
  await b.page.evaluate(() => {
    document.querySelector('.presence-card').open = true;
  });
  await b.page.locator('#roster .roster-message').first().dispatchEvent('click');
  await b.page.locator('#chat-target:not([hidden])').waitFor({ timeout });
  assert.equal(
    await b.page.locator('#chat-input').getAttribute('aria-label'),
    'Direct message to Sol',
    'DM mode must update #chat-input aria-label to name the recipient',
  );
  await b.page.waitForFunction(
    () => document.querySelector('#hud-live-polite')?.textContent === 'Direct message to Sol',
    null,
    { timeout },
  );
  const dmText = 'Secret marigold whisper';
  await send(b.page, dmText);
  await b.page
    .locator('#chat-log li.chat-dm[data-dm="true"]')
    .getByText(dmText, { exact: false })
    .waitFor({ timeout });
  await a.page
    .locator('#chat-log li.chat-dm[data-dm="true"]')
    .getByText(dmText, { exact: false })
    .waitFor({ timeout });
  await b.page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  assert.equal(
    await b.page.locator('#names .avatar-bubble').count(),
    0,
    'private DMs and replayed history must not render an overhead bubble in #names for the third-person sender',
  );
  assert.equal(
    await a.page.locator('#names .avatar-bubble').filter({ hasText: dmText }).count(),
    0,
    'private DMs must not render an overhead bubble in #names for the recipient',
  );
  await b.page.locator('#chat-target-clear').dispatchEvent('click');
  await b.page.locator('#chat-target[hidden]').waitFor({ state: 'attached', timeout });
  assert.equal(
    await b.page.locator('#chat-input').getAttribute('aria-label'),
    'Message',
    'clearing DM target via #chat-target-clear must restore public #chat-input aria-label',
  );
  await b.page.waitForFunction(
    () => document.querySelector('#hud-live-polite')?.textContent === 'Returned to public chat',
    null,
    { timeout },
  );
  await b.page.evaluate(() => {
    document.querySelector('.presence-card').open = true;
  });
  await b.page.locator('#roster .roster-message').first().dispatchEvent('click');
  await b.page.locator('#chat-target:not([hidden])').waitFor({ timeout });
  await b.page.waitForFunction(
    () => document.querySelector('#hud-live-polite')?.textContent === 'Direct message to Sol',
    null,
    { timeout },
  );
  await b.page.locator('#chat-input').focus();
  await b.page.keyboard.press('Escape');
  await b.page.locator('#chat-target[hidden]').waitFor({ state: 'attached', timeout });
  assert.equal(
    await b.page.locator('#chat-input').getAttribute('aria-label'),
    'Message',
    'pressing Escape in #chat-input must restore public #chat-input aria-label',
  );
  await b.page.waitForFunction(
    () => document.querySelector('#hud-live-polite')?.textContent === 'Returned to public chat',
    null,
    { timeout },
  );
  console.log(
    'Third-person DM: private message rendered in #chat-log without showing a local or remote bubble in #names; #chat-input aria-label and polite announcements tracked DM entry, #chat-target-clear, and Escape.',
  );

  await b.context.close();
  await query(a.page, '#presence-count', '1');
  await visibleName(a.page, 'Luna').waitFor({ state: 'detached', timeout });
  await a.page.evaluate(() => {
    document.querySelector('.presence-card').open = true;
  });
  await a.page.waitForFunction(
    () => document.querySelectorAll('#roster li:not(.roster-group-header)').length === 1,
    null,
    { timeout, polling: 100 },
  );
  assert.equal(await a.page.locator('#roster li:not(.roster-group-header)').count(), 1);
  await a.page.evaluate(() => {
    document.querySelector('.presence-card').open = false;
  });
  const c = await visit(1040, 720);
  await joinVisitor(c.page, {
    name: 'Luna',
    joinReadyTimeout: timeout,
    clickStrategy: 'dispatchEvent',
    readyTimeout: timeout,
  });
  await query(a.page, '#presence-count', '2');
  await a.page.evaluate(() => {
    document.querySelector('.presence-card').open = true;
  });
  await a.page.waitForFunction(
    () => document.querySelectorAll('#roster li:not(.roster-group-header)').length === 2,
    null,
    { timeout, polling: 100 },
  );
  assert.equal(await a.page.locator('#roster li:not(.roster-group-header)').count(), 2);
  await a.page.evaluate(() => {
    document.querySelector('.presence-card').open = false;
  });
  await c.page.locator('#chat-log li').first().waitFor({ timeout });
  assert.equal(
    await c.page.locator('#chat-log li').count(),
    3,
    'a new visitor receives the recent room chat history',
  );
  await noStorage(c);
  await c.context.close();
  console.log(
    'Leave button and abrupt browser closure both cleared the avatar; rejoins replayed the room chat history.',
  );

  await a.page.bringToFront();
  // Enter the Arrival Gate event radius (north 36.5+) and confirm its toast appears with a lang tag
  // before walking on. Observe #event-toast during the walk because on slow software-rendered
  // runners the 4.8 s wall-clock auto-hide timer can expire before runTo finishes releasing keys.
  await a.page.evaluate(() => {
    window.__arrivalGateToastSeen = false;
    window.__arrivalGateToastObserver?.disconnect?.();
    const checkToast = () => {
      const cy = Number(document.querySelector('#map-marker')?.getAttribute('cy'));
      const toast = document.querySelector('#event-toast');
      if (
        cy >= 36 &&
        toast &&
        !toast.hidden &&
        toast.querySelector('span[lang="es"], span[lang="ko"]')
      ) {
        window.__arrivalGateToastSeen = true;
        window.__arrivalGateToastObserver?.disconnect?.();
      }
    };
    const obs = new MutationObserver(checkToast);
    obs.observe(document.body, {
      attributes: true,
      childList: true,
      subtree: true,
      attributeFilter: ['hidden'],
    });
    window.__arrivalGateToastObserver = obs;
  });
  try {
    await runTo(a.page, 'ArrowUp', 'cy', 37);
    await a.page.waitForFunction(
      () => {
        if (window.__arrivalGateToastSeen) return true;
        const toast = document.querySelector('#event-toast');
        return toast && !toast.hidden && toast.querySelector('span[lang="es"], span[lang="ko"]');
      },
      null,
      { timeout, polling: 100 },
    );
  } finally {
    await a.page.evaluate(() => {
      window.__arrivalGateToastObserver?.disconnect?.();
      delete window.__arrivalGateToastObserver;
      delete window.__arrivalGateToastSeen;
    });
  }
  const viaductMetrics = await shot(a.page, '09-viaduct-approach', {
    expectedLocation: /^(Marigold Bridge|Arrival Gate)$/,
  });
  console.log(
    `Architectural viewpoint [09-viaduct-approach]: location=${viaductMetrics.location}, lumaStdDev=${viaductMetrics.stdDevLuma.toFixed(1)}, drawCalls=${viaductMetrics.renderInfo.calls}.`,
  );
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
    };
  });
  assert.equal(gateLangs.routeLang, null);
  assert.ok(
    ['es', 'ko'].includes(gateLangs.routeSpanLang),
    `expected a lang-tagged route span, got ${gateLangs.routeSpanLang}`,
  );
  assert.equal(gateLangs.routeSpanText, gateLangs.routeText);
  await runTo(a.page, 'ArrowUp', 'cy', 60);
  await query(a.page, '#location', 'Lantern Street');
  // Approach the stationary mariachi (north=69.2, radius=3.6) at walking speed and stop
  // short of the Plaza of Memories Ofrenda (north=74.5, radius=3.2 -> starts at 71.3)
  // so slow SwiftShader frames cannot overshoot past the NPC into the shrine prompt.
  await runTo(a.page, 'ArrowUp', 'cy', 67.5, { sprint: false });
  // In the English locale the NPC prompt and dialogue are fully localized to English,
  // while route names stay in Spanish with their own lang tag.
  const npcPrompt = await a.page
    .waitForFunction(
      () => {
        const el = document.querySelector('#spot-action');
        const span = el && !el.hidden && el.querySelector('span');
        return span ? { text: el.textContent, spanText: span.textContent } : null;
      },
      null,
      { timeout },
    )
    .then((handle) => handle.jsonValue());
  assert.match(
    npcPrompt.spanText,
    /^Talk to .+ \(.+\)$/,
    `expected the localized English NPC prompt in #spot-action, got ${npcPrompt.text}`,
  );
  assert.doesNotMatch(
    npcPrompt.spanText,
    /[\u3131-\ud79d]/,
    `expected English NPC prompt text in the English locale, got ${npcPrompt.spanText}`,
  );
  // The nearest NPC may be the stationary mariachi or a strolling neighbour.
  const npcName = npcPrompt.spanText.replace(/^Talk to /, '').replace(/ \(.*$/, '');
  await a.page.keyboard.press('KeyE');
  await a.page.waitForFunction(
    (name) => {
      const toast = document.querySelector('#event-toast');
      return toast && !toast.hidden && toast.textContent.includes(name);
    },
    npcName,
    { timeout },
  );
  console.log(
    `Localized lang tags verified: static lang="es", #route-name, #spot-action (${npcPrompt.spanText}), and #event-toast.`,
  );
  await runTo(a.page, 'ArrowUp', 'cy', 73.2);
  await query(a.page, '#location', 'Plaza of Memories');
  await a.page.getByRole('button', { name: 'Hide chat' }).click();
  await shot(a.page, '03-plaza-street-level', { expectedLocation: 'Plaza of Memories' });
  await runTo(a.page, 'ArrowUp', 'cy', 75.25, { sprint: false });
  const courtyardMetrics = await shot(a.page, '10-courtyard-vista', {
    expectedLocation: 'Plaza of Memories',
  });
  console.log(
    `Architectural viewpoint [10-courtyard-vista]: location=${courtyardMetrics.location}, lumaStdDev=${courtyardMetrics.stdDevLuma.toFixed(1)}, drawCalls=${courtyardMetrics.renderInfo.calls}.`,
  );
  await runTo(a.page, 'KeyD', 'cx', 9.15, { sprint: false });
  await runTo(a.page, 'ArrowUp', 'cy', 80.15, { sprint: false });
  await shot(a.page, '07-plaza-alebrije', { expectedLocation: 'Plaza of Memories' });
  await runTo(a.page, 'KeyD', 'cx', 27.69, { sprint: false });
  await query(a.page, '#location', 'East Lookout');
  await runTo(a.page, 'ArrowUp', 'cy', 86.12);
  await query(a.page, '#location', 'Belfry Walk');
  await shot(a.page, '04-belfry-walk', { expectedLocation: 'Belfry Walk' });
  await runTo(a.page, 'ArrowUp', 'cy', 103);
  await query(a.page, '#location', 'Terrace Stair');
  await runTo(a.page, 'ArrowUp', 'cy', 112.6);
  await query(a.page, '#location', 'Lantern Quarter');
  await runTo(a.page, 'KeyA', 'cx', 0.33, { decreasing: true });
  await runTo(a.page, 'ArrowUp', 'cy', 117.7);
  await shot(a.page, '05-lantern-quarter', { expectedLocation: 'Lantern Quarter' });
  await runTo(a.page, 'ArrowUp', 'cy', 145.2);
  await query(a.page, '#location', 'Sky Stair');
  await runTo(a.page, 'ArrowUp', 'cy', 156.2);
  await query(a.page, '#location', 'Crown Overlook');
  const skylineMetrics = await shot(a.page, '11-town-to-castle-skyline', {
    expectedLocation: 'Crown Overlook',
  });
  console.log(
    `Architectural viewpoint [11-town-to-castle-skyline]: location=${skylineMetrics.location}, lumaStdDev=${skylineMetrics.stdDevLuma.toFixed(1)}, drawCalls=${skylineMetrics.renderInfo.calls}.`,
  );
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
  await shot(a.page, '06-crown-overlook', { expectedLocation: 'Crown Overlook' });
  console.log(
    `Desktop ${mouseLocked ? 'pointer lock' : 'drag fallback'} moved the view right; forward followed the new heading.`,
  );

  await server.stop();
  // The connection banner offers a way back to the arrival screen while the server is down.
  await a.page.getByRole('button', { name: 'Return to arrival' }).click({ timeout });
  await a.page.getByRole('button', { name: 'Cross the bridge' }).waitFor({ timeout });
  server = await startCityServer(port);
  await a.page.reload({ waitUntil: 'domcontentloaded' });
  await joinVisitor(a.page, {
    name: 'Sol',
    joinReadyTimeout: timeout,
    clickStrategy: 'dispatchEvent',
    readyTimeout: timeout,
  });
  await query(a.page, '#presence-count', '1');
  assert.equal(await a.page.locator('#chat-log li').count(), 0);
  await noStorage(a);
  await a.context.close();
  console.log(
    'Server restart on the same origin: one new visitor, empty chat and storage; no other browser errors.',
  );

  if (includeExtras) {
    await mobileControls(true);
    await responsiveHud();
    await localeOptionContrast();
    await labelInNameAccessibility();
  }

  // Reconnect attempts made while the server was deliberately stopped log a WS failure.
  assert.deepEqual(
    errors.filter((message) => !/WebSocket connection to .* failed/.test(message)),
    [],
    'no browser errors besides the reconnect attempt against the stopped server',
  );
}

const ARCHITECTURAL_VIEWPOINTS = Object.freeze([
  Object.freeze({
    name: '09-viaduct-approach',
    query: '?x=0&z=37&floor=0&yaw=0',
    expectedLocation: /^(Marigold Bridge|Arrival Gate)$/,
  }),
  Object.freeze({
    name: '10-courtyard-vista',
    query: '?x=0&z=75.25&floor=0.9&yaw=0',
    expectedLocation: 'Plaza of Memories',
  }),
  Object.freeze({
    name: '11-town-to-castle-skyline',
    query: '?x=0.33&z=156.2&floor=8.1&yaw=0',
    expectedLocation: 'Crown Overlook',
  }),
]);

async function architecturalViewpoints() {
  const session = await visit();
  try {
    await joinVisitor(session.page, {
      name: 'Sol',
      joinReadyTimeout: timeout,
      readyTimeout: timeout,
    });
    for (const vp of ARCHITECTURAL_VIEWPOINTS) {
      await session.page.goto(`${server.origin}/${vp.query}`, { waitUntil: 'domcontentloaded' });
      await joinVisitor(session.page, {
        name: 'Sol',
        joinReadyTimeout: timeout,
        clickStrategy: 'dispatchEvent',
        readyTimeout: timeout,
      });
      await session.page.waitForFunction(
        (pattern) => {
          const text = document.querySelector('#location')?.textContent?.trim() ?? '';
          return pattern.isRegex ? new RegExp(pattern.source).test(text) : text === pattern.source;
        },
        vp.expectedLocation instanceof RegExp
          ? { isRegex: true, source: vp.expectedLocation.source }
          : { isRegex: false, source: vp.expectedLocation },
        { timeout, polling: 130 },
      );
      const metrics = await shot(session.page, vp.name, {
        expectedLocation: vp.expectedLocation,
      });
      const baselineSummary =
        metrics.baselineMae !== null ? `, baselineMae=${metrics.baselineMae.toFixed(4)}` : '';
      console.log(
        `Architectural viewpoint [${vp.name}]: location=${metrics.location}, lumaStdDev=${metrics.stdDevLuma.toFixed(1)}, drawCalls=${metrics.renderInfo.calls}${baselineSummary}.`,
      );
    }
  } finally {
    await session.context.close();
  }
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
    await labelInNameAccessibility();
    assert.deepEqual(errors, []);
  } else if (process.argv.includes('--a11y')) {
    await labelInNameAccessibility();
    assert.deepEqual(errors, []);
  } else if (process.argv.includes('--reflow')) {
    await reflowAndTextSpacing();
    assert.deepEqual(errors, []);
  } else if (process.argv.includes('--touch-targets')) {
    await coarseTouchTargets();
    assert.deepEqual(errors, []);
  } else if (process.argv.includes('--viewpoints')) {
    await architecturalViewpoints();
    assert.deepEqual(errors, []);
  } else if (responsiveArg) {
    await responsiveHud(responsiveArg.split('=')[1] || 'all');
    assert.deepEqual(errors, []);
  } else if (process.argv.includes('--tour')) {
    await districtTour({ includeExtras: false });
  } else await districtTour();
} finally {
  if (browser) await browser.close();
  if (server) await server.stop();
  if (cleanupScreenshotDir) await rm(screenshotDir, { recursive: true, force: true });
}
