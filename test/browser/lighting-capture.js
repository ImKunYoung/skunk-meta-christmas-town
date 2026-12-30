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
  DEFAULT_PHOTOMETRIC_BUDGETS,
  diffMetricReports,
  evaluateSuiteBudgets,
  formatMetricDiff,
  formatMetricSummary,
} from '../helpers/photometrics.js';

export const VIEWPORT = Object.freeze({ width: 1280, height: 800 });
const TIMEOUT_MS = 90_000;
const FOG_SETTLE_MS = 900;
const SETTLE_FRAMES = 4;

export const LIGHTING_VIEWS = Object.freeze([
  Object.freeze({
    name: 'landmark-plaza-bloom-on',
    category: 'landmark',
    query: '?spot=plaza-ofrenda',
    bloom: true,
    checkSkyBanding: true,
    bloomTogglePair: 'landmark-plaza-bloom-off',
  }),
  Object.freeze({
    name: 'landmark-plaza-bloom-off',
    category: 'landmark',
    query: '?spot=plaza-ofrenda',
    bloom: false,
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
    ([bloomKey, bloomValue]) => {
      try {
        window.localStorage.setItem(bloomKey, bloomValue);
        window.localStorage.setItem('coco.onboardingDone', '1');
      } catch {
        // Ignore unavailable storage.
      }
    },
    [GRAPHICS_STORAGE_KEYS.bloom, String(view.bloom)],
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

async function captureLosslessPng(page, outDir, view) {
  const fileName = `${view.name}.png`;
  const filePath = joinPath(outDir, fileName);
  const pngBytes = await page.screenshot({ type: 'png' });
  await writeFile(filePath, pngBytes);
  const metrics = analyzePng(pngBytes);
  return {
    file: fileName,
    category: view.category,
    query: view.query,
    bloom: view.bloom,
    checkSkyBanding: view.checkSkyBanding,
    metrics,
  };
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

async function captureViewBatch(browser, origin, batch, viewByName, outDir, views, errors) {
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  await page.addInitScript(
    ([bloomKey]) => {
      try {
        if (window.localStorage.getItem(bloomKey) === null) {
          window.localStorage.setItem(bloomKey, 'true');
        }
        window.localStorage.setItem('coco.onboardingDone', '1');
      } catch {
        // Ignore unavailable storage.
      }
    },
    [GRAPHICS_STORAGE_KEYS.bloom],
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

      if (view.bloomTogglePair) {
        const pairedView = viewByName.get(view.bloomTogglePair);
        activeViewName = pairedView.name;
        const pairStartedAt = Date.now();
        await toggleBloomInSettings(page, pairedView.bloom);
        views[pairedView.name] = await captureLosslessPng(page, outDir, pairedView);
        console.log(
          `  captured ${pairedView.name} (${((Date.now() - pairStartedAt) / 1000).toFixed(1)}s)`,
        );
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

  const report = {
    capturedAt: new Date().toISOString(),
    viewport: { ...VIEWPORT, deviceScaleFactor: 1 },
    budgets: DEFAULT_PHOTOMETRIC_BUDGETS,
    views,
    bloomPair,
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
