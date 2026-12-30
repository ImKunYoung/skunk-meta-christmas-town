import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join as joinPath, resolve as resolvePath } from 'node:path';
import { pathToFileURL } from 'node:url';
import { GRAPHICS_STORAGE_KEYS } from '../../src/graphics.js';
import {
  joinVisitor,
  launchBrowser,
  startCityServer,
  waitForJoinReady,
} from '../helpers/browser.js';
import {
  analyzePng,
  computeBloomSkyDrift,
  computePngRoiColorDrift,
  DEFAULT_PHOTOMETRIC_BUDGETS,
  diffMetricReports,
  evaluateSuiteBudgets,
  formatMetricDiff,
  formatMetricSummary,
} from '../helpers/photometrics.js';

export const VIEWPORT = Object.freeze({ width: 1280, height: 800 });
export const UI_OVERLAY_WAYPOINT_QUERY = 'Palacio';
export const UI_OVERLAY_ROI = Object.freeze({ x: 634, y: 168, width: 12, height: 40 });
const TIMEOUT_MS = 90_000;
const FOG_SETTLE_MS = 900;
const SETTLE_FRAMES = 4;

export const LIGHTING_VIEWS = Object.freeze([
  Object.freeze({
    name: 'landmark-plaza-bloom-on',
    category: 'landmark',
    query: '?spot=plaza-ofrenda',
    bloom: true,
    preset: 'high',
    checkSkyBanding: true,
    bloomTogglePair: 'landmark-plaza-bloom-off',
    uiBloomPair: Object.freeze({
      onView: 'landmark-plaza-ui-bloom-on',
      offView: 'landmark-plaza-ui-bloom-off',
    }),
    lowPresetPair: 'landmark-plaza-low-preset',
  }),
  Object.freeze({
    name: 'landmark-plaza-bloom-off',
    category: 'landmark',
    query: '?spot=plaza-ofrenda',
    bloom: false,
    preset: 'high',
    checkSkyBanding: true,
    pairedFrom: 'landmark-plaza-bloom-on',
  }),
  Object.freeze({
    name: 'landmark-plaza-ui-bloom-on',
    category: 'landmark',
    query: '?spot=plaza-ofrenda',
    bloom: true,
    preset: 'high',
    uiOverlay: 'waypoint-beacon',
    checkSkyBanding: true,
    pairedFrom: 'landmark-plaza-bloom-on',
  }),
  Object.freeze({
    name: 'landmark-plaza-ui-bloom-off',
    category: 'landmark',
    query: '?spot=plaza-ofrenda',
    bloom: false,
    preset: 'high',
    uiOverlay: 'waypoint-beacon',
    checkSkyBanding: true,
    pairedFrom: 'landmark-plaza-bloom-on',
  }),
  Object.freeze({
    name: 'landmark-plaza-low-preset',
    category: 'landmark',
    query: '?spot=plaza-ofrenda',
    bloom: false,
    preset: 'low',
    checkSkyBanding: true,
    pairedFrom: 'landmark-plaza-bloom-on',
  }),
  Object.freeze({
    name: 'landmark-starlight-summit',
    category: 'landmark',
    query: '?spot=starlight-summit',
    bloom: true,
    checkSkyBanding: true,
  }),
  Object.freeze({
    name: 'landmark-marigold-tunnel',
    category: 'landmark',
    query: '?spot=marigold-tunnel',
    bloom: true,
    checkSkyBanding: true,
  }),
  Object.freeze({
    name: 'alley-lower-city',
    category: 'corridor',
    query: '?x=59&z=120&floor=-3.6&yaw=0',
    bloom: true,
    checkSkyBanding: true,
  }),
  Object.freeze({
    name: 'corridor-casa-reloj-hearth',
    category: 'corridor',
    query: '?spot=casa-reloj-hearth',
    bloom: true,
    checkSkyBanding: false,
  }),
  Object.freeze({
    name: 'corridor-cenote-cave',
    category: 'corridor',
    query: '?spot=cenote-cave',
    bloom: true,
    checkSkyBanding: false,
  }),
]);

export function parseCliArgs(argv = process.argv.slice(2)) {
  const options = {
    outDir: null,
    baselineDir: null,
    assertBudgets: true,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--no-assert') {
      options.assertBudgets = false;
    } else if (arg === '--out') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) {
        throw new Error('Missing directory argument for --out');
      }
      options.outDir = resolvePath(value);
      i += 1;
    } else if (arg.startsWith('--out=')) {
      const value = arg.slice('--out='.length);
      if (!value) throw new Error('Missing directory argument for --out');
      options.outDir = resolvePath(value);
    } else if (arg === '--baseline') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) {
        throw new Error('Missing directory argument for --baseline');
      }
      options.baselineDir = resolvePath(value);
      i += 1;
    } else if (arg.startsWith('--baseline=')) {
      const value = arg.slice('--baseline='.length);
      if (!value) throw new Error('Missing directory argument for --baseline');
      options.baselineDir = resolvePath(value);
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  return options;
}

async function waitForAnimationFrames(page, count = SETTLE_FRAMES) {
  await page.evaluate(
    (frames) =>
      new Promise((resolve) => {
        let remaining = frames;
        const step = () => {
          remaining -= 1;
          if (remaining <= 0) {
            resolve();
            return;
          }
          requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    count,
  );
}

async function waitForSceneStability(page, settleMs = FOG_SETTLE_MS) {
  if (settleMs > 0) {
    await page.waitForTimeout(settleMs);
  }
  await waitForAnimationFrames(page, SETTLE_FRAMES);
}

async function navigateAndJoinView(page, origin, view, { waitForAssets = false } = {}) {
  await page.evaluate(
    ([presetKey, presetValue, bloomKey, bloomValue]) => {
      try {
        window.localStorage.setItem(presetKey, presetValue);
        window.localStorage.setItem(bloomKey, bloomValue);
        window.localStorage.setItem('coco.onboardingDone', '1');
      } catch {
        // Ignore unavailable storage.
      }
    },
    [
      GRAPHICS_STORAGE_KEYS.preset,
      view.preset ?? 'high',
      GRAPHICS_STORAGE_KEYS.bloom,
      String(view.bloom),
    ],
  );

  const url = `${origin}/${view.query}`;
  if (waitForAssets) {
    await Promise.all([
      ...['ciudad.glb', 'draco_decoder'].map((resource) =>
        page.waitForResponse((response) => response.url().includes(resource) && response.ok(), {
          timeout: TIMEOUT_MS,
        }),
      ),
      page.goto(url, { waitUntil: 'domcontentloaded' }),
    ]);
  } else {
    await page.goto(url, { waitUntil: 'domcontentloaded' });
  }

  await waitForJoinReady(page, { timeout: TIMEOUT_MS });
  await joinVisitor(page, {
    name: 'Photometrics',
    clickStrategy: 'dispatchEvent',
    joinReadyTimeout: TIMEOUT_MS,
    readyTimeout: TIMEOUT_MS,
  });
  await waitForSceneStability(page, FOG_SETTLE_MS);
}

async function toggleBloomInSettings(page, enabled) {
  await page.evaluate(() => {
    const details = document.querySelector('#audio-settings');
    if (!details) throw new Error('#audio-settings not found');
    details.open = true;
  });
  await page.waitForFunction(() => Boolean(document.querySelector('#graphics-bloom')), null, {
    timeout: 30_000,
    polling: 100,
  });
  await waitForAnimationFrames(page, 2);
  await page.evaluate((nextEnabled) => {
    const input = document.querySelector('#graphics-bloom');
    if (!input) throw new Error('#graphics-bloom input not found');
    input.checked = nextEnabled;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    const details = document.querySelector('#audio-settings');
    if (details) details.open = false;
  }, enabled);
  await page.waitForFunction(
    ([key, expected]) => window.localStorage.getItem(key) === expected,
    [GRAPHICS_STORAGE_KEYS.bloom, String(enabled)],
    { timeout: 30_000, polling: 100 },
  );
  await waitForSceneStability(page, 300);
}

async function setGraphicsPresetInSettings(page, preset) {
  await page.evaluate(() => {
    const details = document.querySelector('#audio-settings');
    if (!details) throw new Error('#audio-settings not found');
    details.open = true;
  });
  await page.waitForFunction(() => Boolean(document.querySelector('#graphics-preset')), null, {
    timeout: 30_000,
    polling: 100,
  });
  await waitForAnimationFrames(page, 2);
  await page.evaluate((nextPreset) => {
    const select = document.querySelector('#graphics-preset');
    if (!select) throw new Error('#graphics-preset select not found');
    select.value = nextPreset;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    const details = document.querySelector('#audio-settings');
    if (details) details.open = false;
  }, preset);
  await page.waitForFunction(
    ([key, expected]) => window.localStorage.getItem(key) === expected,
    [GRAPHICS_STORAGE_KEYS.preset, preset],
    { timeout: 30_000, polling: 100 },
  );
  await waitForSceneStability(page, 300);
}

async function activateWaypointBeaconOverlay(page, searchQuery = UI_OVERLAY_WAYPOINT_QUERY) {
  await page.evaluate(() => {
    const btn = document.querySelector(
      '#map-toggle, #route-map-toggle, [aria-controls="district-map-modal"]',
    );
    if (!btn) throw new Error('District map toggle button not found');
    btn.click();
  });
  await page.waitForFunction(
    () => {
      const modal = document.querySelector('#district-map-modal');
      return Boolean(modal && !modal.hidden && document.querySelector('#map-detail-waypoint'));
    },
    null,
    { timeout: 30_000, polling: 100 },
  );
  await page.evaluate((query) => {
    const search = document.querySelector('#map-search');
    if (search) {
      search.value = query;
      search.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }, searchQuery);
  await waitForAnimationFrames(page, 2);
  await page.evaluate((query) => {
    const needle = query.toLowerCase();
    const item = [...document.querySelectorAll('#district-map-modal button')].find((btn) =>
      (btn.textContent || '').toLowerCase().includes(needle),
    );
    if (!item) throw new Error(`District map landmark matching "${query}" not found`);
    item.click();
  }, searchQuery);
  await waitForAnimationFrames(page, 2);
  await page.evaluate(() => {
    const waypointBtn = document.querySelector('#map-detail-waypoint');
    if (!waypointBtn) throw new Error('#map-detail-waypoint button not found');
    waypointBtn.click();
    document.querySelector('#district-map-close')?.click();
  });
  await page.waitForFunction(
    () => {
      const pill = document.querySelector('#wayfinding-pill');
      const modal = document.querySelector('#district-map-modal');
      return Boolean(pill && !pill.hidden && (!modal || modal.hidden));
    },
    null,
    { timeout: 30_000, polling: 100 },
  );
  await waitForSceneStability(page, 200);
}

async function clearWaypointBeaconOverlay(page) {
  await page.evaluate(() => {
    const clearBtn = document.querySelector('#wayfinding-action');
    if (clearBtn) clearBtn.click();
  });
  await page.waitForFunction(
    () => {
      const pill = document.querySelector('#wayfinding-pill');
      return !pill || pill.hidden;
    },
    null,
    { timeout: 30_000, polling: 100 },
  );
  await waitForAnimationFrames(page, SETTLE_FRAMES);
}

async function captureLosslessPng(page, outDir, view, { returnBytes = false } = {}) {
  const fileName = `${view.name}.png`;
  const filePath = joinPath(outDir, fileName);
  const pngBytes = await page.screenshot({ type: 'png' });
  await writeFile(filePath, pngBytes);
  const metrics = analyzePng(pngBytes);
  const entry = {
    file: fileName,
    category: view.category,
    query: view.query,
    bloom: view.bloom,
    preset: view.preset ?? 'high',
    checkSkyBanding: view.checkSkyBanding,
    metrics,
  };
  if (view.uiOverlay) {
    entry.uiOverlay = view.uiOverlay;
  }
  return returnBytes ? { entry, pngBytes } : entry;
}

async function readBaselineMetrics(baselineDir) {
  const metricsPath = joinPath(baselineDir, 'metrics.json');
  let raw;
  try {
    raw = await readFile(metricsPath, 'utf8');
  } catch (error) {
    throw new Error(`Could not read baseline metrics at ${metricsPath}: ${error.message}`, {
      cause: error,
    });
  }
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(`Invalid JSON in baseline metrics at ${metricsPath}: ${error.message}`, {
      cause: error,
    });
  }
}

async function captureViewBatch(
  browser,
  origin,
  batch,
  viewByName,
  outDir,
  views,
  uiPngBytes,
  errors,
) {
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  await page.addInitScript(
    ([presetKey, bloomKey]) => {
      try {
        if (window.localStorage.getItem(presetKey) === null) {
          window.localStorage.setItem(presetKey, 'high');
        }
        if (window.localStorage.getItem(bloomKey) === null) {
          window.localStorage.setItem(bloomKey, 'true');
        }
        window.localStorage.setItem('coco.onboardingDone', '1');
      } catch {
        // Ignore unavailable storage.
      }
    },
    [GRAPHICS_STORAGE_KEYS.preset, GRAPHICS_STORAGE_KEYS.bloom],
  );
  let activeViewName = 'init';
  page.on('pageerror', (error) => errors.push(`[${activeViewName}] pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(`[${activeViewName}] console.error: ${message.text()}`);
    }
  });

  try {
    let isFirst = true;
    for (const view of batch) {
      activeViewName = view.name;
      const startedAt = Date.now();
      if (isFirst) {
        await Promise.all([
          ...['ciudad.glb', 'draco_decoder'].map((resource) =>
            page.waitForResponse((response) => response.url().includes(resource) && response.ok(), {
              timeout: TIMEOUT_MS,
            }),
          ),
          page.goto(`${origin}/${view.query}`, { waitUntil: 'domcontentloaded' }),
        ]);
        await waitForJoinReady(page, { timeout: TIMEOUT_MS });
        await joinVisitor(page, {
          name: 'Photometrics',
          clickStrategy: 'dispatchEvent',
          joinReadyTimeout: TIMEOUT_MS,
          readyTimeout: TIMEOUT_MS,
        });
        await waitForSceneStability(page, FOG_SETTLE_MS);
        isFirst = false;
      } else {
        await navigateAndJoinView(page, origin, view, { waitForAssets: false });
      }

      views[view.name] = await captureLosslessPng(page, outDir, view);
      console.log(`  captured ${view.name} (${((Date.now() - startedAt) / 1000).toFixed(1)}s)`);

      let currentBloom = view.bloom;
      let bloomOffPngBytes = null;
      if (view.bloomTogglePair) {
        const pairedView = viewByName.get(view.bloomTogglePair);
        activeViewName = pairedView.name;
        const pairStartedAt = Date.now();
        await toggleBloomInSettings(page, pairedView.bloom);
        currentBloom = pairedView.bloom;
        const pairCapture = await captureLosslessPng(page, outDir, pairedView, {
          returnBytes: Boolean(view.uiBloomPair),
        });
        if (view.uiBloomPair) {
          views[pairedView.name] = pairCapture.entry;
          bloomOffPngBytes = pairCapture.pngBytes;
        } else {
          views[pairedView.name] = pairCapture;
        }
        console.log(
          `  captured ${pairedView.name} (${((Date.now() - pairStartedAt) / 1000).toFixed(1)}s)`,
        );
      }

      if (view.uiBloomPair) {
        const uiOffView = viewByName.get(view.uiBloomPair.offView);
        const uiOnView = viewByName.get(view.uiBloomPair.onView);
        try {
          if (currentBloom !== false) {
            await toggleBloomInSettings(page, false);
            currentBloom = false;
          }
          activeViewName = uiOffView.name;
          const uiOffStartedAt = Date.now();
          await activateWaypointBeaconOverlay(page, UI_OVERLAY_WAYPOINT_QUERY);
          const offCapture = await captureLosslessPng(page, outDir, uiOffView, {
            returnBytes: true,
          });
          if (bloomOffPngBytes) {
            const visibilityDelta = computePngRoiColorDrift(
              offCapture.pngBytes,
              bloomOffPngBytes,
              UI_OVERLAY_ROI,
            );
            if (visibilityDelta.maxChannelDrift < 0.05) {
              throw new Error(
                `3D UI waypoint beacon overlay was not visible in ROI ${JSON.stringify(UI_OVERLAY_ROI)} (maxChannelDrift=${visibilityDelta.maxChannelDrift})`,
              );
            }
          }
          views[uiOffView.name] = offCapture.entry;
          uiPngBytes.off = offCapture.pngBytes;
          console.log(
            `  captured ${uiOffView.name} (${((Date.now() - uiOffStartedAt) / 1000).toFixed(1)}s)`,
          );

          activeViewName = uiOnView.name;
          const uiOnStartedAt = Date.now();
          await toggleBloomInSettings(page, true);
          currentBloom = true;
          const onCapture = await captureLosslessPng(page, outDir, uiOnView, {
            returnBytes: true,
          });
          views[uiOnView.name] = onCapture.entry;
          uiPngBytes.on = onCapture.pngBytes;
          console.log(
            `  captured ${uiOnView.name} (${((Date.now() - uiOnStartedAt) / 1000).toFixed(1)}s)`,
          );
        } finally {
          await clearWaypointBeaconOverlay(page);
        }
      }

      if (view.lowPresetPair) {
        const lowPresetView = viewByName.get(view.lowPresetPair);
        activeViewName = lowPresetView.name;
        const lowStartedAt = Date.now();
        try {
          await setGraphicsPresetInSettings(page, lowPresetView.preset ?? 'low');
          const activePreset = await page.evaluate(
            (key) => window.localStorage.getItem(key),
            GRAPHICS_STORAGE_KEYS.preset,
          );
          if (activePreset !== 'low') {
            throw new Error(
              `Expected ${GRAPHICS_STORAGE_KEYS.preset} to equal "low", got "${activePreset}"`,
            );
          }
          views[lowPresetView.name] = await captureLosslessPng(page, outDir, lowPresetView);
          console.log(
            `  captured ${lowPresetView.name} (${((Date.now() - lowStartedAt) / 1000).toFixed(1)}s)`,
          );
        } finally {
          await setGraphicsPresetInSettings(page, 'high');
        }
        const restoredPreset = await page.evaluate(
          (key) => window.localStorage.getItem(key),
          GRAPHICS_STORAGE_KEYS.preset,
        );
        if (restoredPreset !== 'high') {
          throw new Error(
            `Expected ${GRAPHICS_STORAGE_KEYS.preset} to be restored to "high", got "${restoredPreset}"`,
          );
        }
      }
    }
  } finally {
    await context.close();
  }
}

export async function runLightingCapture(options = {}) {
  const outDir = options.outDir ?? (await mkdtemp(joinPath(tmpdir(), 'coco-lighting-capture-')));
  const baselineDir = options.baselineDir ?? null;
  const assertBudgets = options.assertBudgets ?? true;
  await mkdir(outDir, { recursive: true });

  const errors = [];
  const server = await startCityServer(0);
  const browser = await launchBrowser({ noSandbox: true });
  const unorderedViews = {};
  const uiPngBytes = { on: null, off: null };

  try {
    const viewByName = new Map(LIGHTING_VIEWS.map((view) => [view.name, view]));
    const primaryViews = LIGHTING_VIEWS.filter((view) => !view.pairedFrom);
    await captureViewBatch(
      browser,
      server.origin,
      primaryViews,
      viewByName,
      outDir,
      unorderedViews,
      uiPngBytes,
      errors,
    );
  } finally {
    await browser.close();
    await server.stop();
  }

  const views = {};
  for (const view of LIGHTING_VIEWS) {
    if (unorderedViews[view.name]) {
      views[view.name] = unorderedViews[view.name];
    }
  }

  const bloomOnEntry = views['landmark-plaza-bloom-on'];
  const bloomOffEntry = views['landmark-plaza-bloom-off'];
  const bloomPair =
    bloomOnEntry && bloomOffEntry
      ? {
          onView: 'landmark-plaza-bloom-on',
          offView: 'landmark-plaza-bloom-off',
          drift: computeBloomSkyDrift(bloomOnEntry.metrics, bloomOffEntry.metrics),
        }
      : null;

  const uiBloomPair =
    uiPngBytes.on && uiPngBytes.off
      ? {
          onView: 'landmark-plaza-ui-bloom-on',
          offView: 'landmark-plaza-ui-bloom-off',
          overlay: 'waypoint-beacon',
          roi: UI_OVERLAY_ROI,
          drift: computePngRoiColorDrift(uiPngBytes.on, uiPngBytes.off, UI_OVERLAY_ROI),
        }
      : null;

  const report = {
    capturedAt: new Date().toISOString(),
    viewport: { ...VIEWPORT, deviceScaleFactor: 1 },
    budgets: DEFAULT_PHOTOMETRIC_BUDGETS,
    views,
    bloomPair,
    uiBloomPair,
    errors,
  };

  const evaluation = evaluateSuiteBudgets(report, DEFAULT_PHOTOMETRIC_BUDGETS);
  report.evaluation = evaluation;

  const metricsPath = joinPath(outDir, 'metrics.json');
  await writeFile(metricsPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  console.log(`Captured ${Object.keys(views).length} lossless PNG views to ${outDir}`);
  console.log(formatMetricSummary(report, evaluation));

  if (errors.length > 0) {
    console.warn(`Captured with ${errors.length} browser console/page error(s):`);
    for (const err of errors) {
      console.warn(`  - ${err}`);
    }
  }

  let diff = null;
  if (baselineDir) {
    const baselineReport = await readBaselineMetrics(baselineDir);
    diff = diffMetricReports(report, baselineReport);
    console.log('');
    console.log(formatMetricDiff(diff));
  }

  if (assertBudgets && !evaluation.passed) {
    process.exitCode = 1;
  }

  return { outDir, metricsPath, report, evaluation, diff };
}

async function main() {
  const options = parseCliArgs(process.argv.slice(2));
  await runLightingCapture(options);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error?.stack || error?.message || String(error));
    process.exitCode = 1;
  });
}
