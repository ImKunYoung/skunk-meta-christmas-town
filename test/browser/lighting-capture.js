import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join as joinPath } from 'node:path';
import { pathToFileURL } from 'node:url';
import { GRAPHICS_STORAGE_KEYS } from '../../src/graphics.js';
import { captureFailureScreenshots, launchBrowser, startCityServer } from '../helpers/browser.js';
import {
  analyzePng,
  computeBloomSkyDrift,
  computePngRoiColorDrift,
  DEFAULT_PHOTOMETRIC_BUDGETS,
  DEFAULT_PHOTOMETRIC_DRIFT_BUDGETS,
  diffMetricReports,
  evaluatePhotometricDrift,
  evaluateSuiteBudgets,
  formatMetricDiff,
  formatMetricSummary,
} from '../helpers/photometrics.js';
import {
  createAuditContext,
  navigateAndJoinAuditView,
  parseAuditCliArgs,
  runWorkerShardedBatch,
  waitForAnimationFrames,
} from './audit-harness.js';

export const VIEWPORT = Object.freeze({ width: 1280, height: 800 });
export const UI_OVERLAY_WAYPOINT_QUERY = 'Palacio';
export const UI_OVERLAY_ROI = Object.freeze({ x: 634, y: 168, width: 12, height: 40 });
const TIMEOUT_MS = 150_000;
const UI_ACTION_TIMEOUT_MS = 60_000;
const FOG_SETTLE_MS = 900;
const SETTLE_FRAMES = 4;
// 1280x800 scaleFactor:1 high-preset + bloom saturates SwiftShader on 4-vCPU CI runners
// when more than one worker renders concurrently, causing 30s+ frame stalls and timeouts.
const WORKER_COUNT = 1;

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
    name: 'alley-lower-city-hw-shaders',
    category: 'corridor',
    query: '?x=59&z=120&floor=-3.6&yaw=0&hardwareShaders=1',
    bloom: true,
    preset: 'high',
    hardwareShaders: true,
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
  Object.freeze({
    name: 'landmark-gothic-castle-courtyard',
    category: 'landmark',
    query: '?x=0&z=556&floor=18.9&yaw=0',
    bloom: true,
    checkSkyBanding: true,
  }),
  Object.freeze({
    name: 'corridor-gothic-candlelit-hall',
    category: 'corridor',
    query: '?x=0&z=584&floor=18.9&yaw=0',
    bloom: true,
    checkSkyBanding: false,
  }),
  Object.freeze({
    name: 'wizarding-village-high-street',
    category: 'corridor',
    query: '?x=-252&z=225.5&floor=8.1&yaw=-1.35',
    bloom: true,
    checkSkyBanding: true,
  }),
  Object.freeze({
    name: 'wizarding-village-square',
    category: 'landmark',
    query: '?x=-290&z=232&floor=8.1&yaw=-1.5708',
    bloom: true,
    checkSkyBanding: true,
  }),
  Object.freeze({
    name: 'landmark-marigold-bridge',
    category: 'landmark',
    query: '?x=0&z=12&floor=0&yaw=0',
    bloom: true,
    checkSkyBanding: true,
  }),
  Object.freeze({
    name: 'landmark-cafe-marigold',
    category: 'landmark',
    query: '?x=-47.5&z=68&floor=2.7&yaw=-2.9679',
    bloom: true,
    checkSkyBanding: true,
  }),
  Object.freeze({
    name: 'landmark-estacion-central',
    category: 'landmark',
    query: '?x=112&z=114&floor=2.7&yaw=0.3029',
    bloom: true,
    checkSkyBanding: true,
  }),
  Object.freeze({
    name: 'corridor-alebrije-trail',
    category: 'corridor',
    query: '?x=-120.46&z=245.72&floor=8.85&yaw=-0.0944',
    bloom: true,
    checkSkyBanding: true,
  }),
]);

export function parseCliArgs(argv = process.argv.slice(2)) {
  return parseAuditCliArgs(argv, {
    defaults: {
      outDir: null,
      baselineDir: null,
      assertBudgets: true,
    },
    missingDirectoryPrefix: 'Missing directory argument',
    assertOptionKey: 'assertBudgets',
  });
}

export function shouldFailLightingCapture({
  assertBudgets = true,
  evaluation,
  driftEvaluation = null,
  errors = [],
} = {}) {
  if (!assertBudgets) return false;
  return (
    !evaluation?.passed ||
    (driftEvaluation !== null && !driftEvaluation.passed) ||
    (Array.isArray(errors) && errors.length > 0)
  );
}

async function keepVisitorActive(page) {
  await page.evaluate(() => {
    window.dispatchEvent(new Event('pointermove'));
  });
}

async function waitForSceneStability(page, settleMs = FOG_SETTLE_MS) {
  await keepVisitorActive(page);
  if (settleMs > 0) {
    await page.waitForTimeout(settleMs);
  }
  await waitForAnimationFrames(page, SETTLE_FRAMES);
}

async function toggleBloomInSettings(page, enabled) {
  await keepVisitorActive(page);
  await page.evaluate(() => {
    const details = document.querySelector('#audio-settings');
    if (!details) throw new Error('#audio-settings not found');
    details.open = true;
  });
  await page.waitForFunction(() => Boolean(document.querySelector('#graphics-bloom')), null, {
    timeout: UI_ACTION_TIMEOUT_MS,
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
    { timeout: UI_ACTION_TIMEOUT_MS, polling: 100 },
  );
  await waitForSceneStability(page, 300);
}

async function setGraphicsPresetInSettings(page, preset) {
  await keepVisitorActive(page);
  await page.evaluate(() => {
    const details = document.querySelector('#audio-settings');
    if (!details) throw new Error('#audio-settings not found');
    details.open = true;
  });
  await page.waitForFunction(() => Boolean(document.querySelector('#graphics-preset')), null, {
    timeout: UI_ACTION_TIMEOUT_MS,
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
    { timeout: UI_ACTION_TIMEOUT_MS, polling: 100 },
  );
  await waitForSceneStability(page, 300);
}

async function activateWaypointBeaconOverlay(page, searchQuery = UI_OVERLAY_WAYPOINT_QUERY) {
  await keepVisitorActive(page);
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
    { timeout: UI_ACTION_TIMEOUT_MS, polling: 100 },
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
    { timeout: UI_ACTION_TIMEOUT_MS, polling: 100 },
  );
  await waitForSceneStability(page, 200);
}

async function clearWaypointBeaconOverlay(page) {
  await keepVisitorActive(page);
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
    { timeout: UI_ACTION_TIMEOUT_MS, polling: 100 },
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
  if (view.hardwareShaders) {
    entry.hardwareShaders = true;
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
  workerIndex = 0,
) {
  const { context, page, setActiveLabel } = await createAuditContext(browser, {
    viewport: VIEWPORT,
    scaleFactor: 1,
    defaultTimeout: TIMEOUT_MS,
    blockExternalRequests: true,
    origin,
    graphicsPreset: 'high',
    bloom: true,
    preserveExistingStorage: true,
    errors,
  });

  const roomParam = `room=lighting-capture-worker-${workerIndex}`;
  try {
    let isFirst = true;
    for (const view of batch) {
      let activeViewLabel = view.name;
      const setViewLabel = (label) => {
        activeViewLabel = label;
        setActiveLabel(label);
      };
      setViewLabel(view.name);
      const startedAt = Date.now();
      try {
        await navigateAndJoinAuditView(page, {
          origin,
          query: view.query,
          roomParam,
          waitForAssets: isFirst,
          timeout: TIMEOUT_MS,
          visitorName: 'Photometrics',
          settleMs: FOG_SETTLE_MS,
          settleFrames: SETTLE_FRAMES,
          storageOverrides: isFirst
            ? null
            : {
                graphicsPreset: view.preset ?? 'high',
                bloom: view.bloom,
              },
        });
        isFirst = false;

        views[view.name] = await captureLosslessPng(page, outDir, view);
        console.log(`  captured ${view.name} (${((Date.now() - startedAt) / 1000).toFixed(1)}s)`);

        let currentBloom = view.bloom;
        let bloomOffPngBytes = null;
        if (view.bloomTogglePair) {
          const pairedView = viewByName.get(view.bloomTogglePair);
          setViewLabel(pairedView.name);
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
            setViewLabel(uiOffView.name);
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

            setViewLabel(uiOnView.name);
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
          setViewLabel(lowPresetView.name);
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
      } catch (err) {
        await captureFailureScreenshots([page], {
          name: `lighting-capture-failure-${activeViewLabel}`,
          evidenceDir: outDir,
        });
        throw err;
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
    await runWorkerShardedBatch(
      primaryViews,
      (batch, workerIndex) =>
        captureViewBatch(
          browser,
          server.origin,
          batch,
          viewByName,
          outDir,
          unorderedViews,
          uiPngBytes,
          errors,
          workerIndex,
        ),
      { workerCount: WORKER_COUNT },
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

  let diff = null;
  let driftEvaluation = null;
  if (baselineDir) {
    const baselineReport = await readBaselineMetrics(baselineDir);
    diff = diffMetricReports(report, baselineReport);
    driftEvaluation = evaluatePhotometricDrift(diff, DEFAULT_PHOTOMETRIC_DRIFT_BUDGETS);
    report.baselineDiff = {
      baselineDir,
      budgets: DEFAULT_PHOTOMETRIC_DRIFT_BUDGETS,
      diff,
      evaluation: driftEvaluation,
    };
  }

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

  if (diff) {
    console.log('');
    console.log(formatMetricDiff(diff));
    if (driftEvaluation && !driftEvaluation.passed) {
      console.error(
        `Photometric baseline drift failed (${driftEvaluation.violations.length} violation(s)):`,
      );
      for (const violation of driftEvaluation.violations) {
        console.error(`  - ${violation.message}`);
      }
    }
  }

  if (shouldFailLightingCapture({ assertBudgets, evaluation, driftEvaluation, errors })) {
    process.exitCode = 1;
  }

  return { outDir, metricsPath, report, evaluation, diff, driftEvaluation };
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
