import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join as joinPath, resolve as resolvePath } from 'node:path';
import { pathToFileURL } from 'node:url';
import { captureFailureScreenshots, launchBrowser, startCityServer } from '../helpers/browser.js';
import { validateRenderedFrame } from '../helpers/photometrics.js';
import {
  createAuditContext,
  diffAndWriteBaselinePng,
  navigateAndJoinAuditView,
  parseAuditCliArgs,
  runWorkerShardedBatch,
} from './audit-harness.js';

export const CLOSEUP_VIEWPORT = Object.freeze({ width: 1280, height: 800 });
const DEFAULT_SCALE_FACTOR = 0.5;
const TIMEOUT_MS = 90_000;
const SETTLE_MS = 250;
const SETTLE_FRAMES = 2;
const WORKER_COUNT = 2;

export const CLOSEUP_VIEWS = Object.freeze([
  Object.freeze({
    name: 'ramp-estacion-central-uphill',
    category: 'ramp',
    query: '?x=105.9&z=102&floor=3.25&yaw=0',
  }),
  Object.freeze({
    name: 'ramp-estacion-central-downhill',
    category: 'ramp',
    query: '?x=105.9&z=108&floor=6.55&yaw=3.1416',
  }),
  Object.freeze({
    name: 'ramp-cable-crown-east',
    category: 'ramp',
    query: '?x=-5.5&z=155&floor=8.1&yaw=-1.8539',
  }),
  Object.freeze({
    name: 'ramp-cable-mirador-estrellas',
    category: 'ramp',
    query: '?x=10.5&z=466.55&floor=18.9&yaw=-1.5708',
  }),
  Object.freeze({
    name: 'ramp-cable-sala-mirador',
    category: 'ramp',
    query: '?x=176.5&z=182&floor=8.1&yaw=-1.5708',
  }),
  Object.freeze({
    name: 'aqueduct-marigold-piers',
    category: 'aqueduct',
    query: '?x=-20&z=34&floor=-3.6&yaw=2.45',
  }),
  Object.freeze({
    name: 'aqueduct-belfry-piers',
    category: 'aqueduct',
    query: '?x=59&z=98&floor=-3.6&yaw=-1.5708',
  }),
  Object.freeze({
    name: 'aqueduct-crown-piers',
    category: 'aqueduct',
    query: '?x=0&z=190&floor=-3.6&yaw=3.1416',
  }),
  Object.freeze({
    name: 'bench-hillside-front',
    category: 'bench',
    query: '?x=-73.1&z=41.6&floor=-3.6&yaw=-1.079',
  }),
  Object.freeze({
    name: 'bench-hillside-side',
    category: 'bench',
    query: '?x=-73.7&z=45.3&floor=-3.6&yaw=-2.3562',
  }),
  Object.freeze({
    name: 'hearth-casa-e4-front',
    category: 'hearth',
    query: '?x=47.11&z=201.95&floor=12.6&yaw=0',
  }),
  Object.freeze({
    name: 'hearth-casa-e4-oblique',
    category: 'hearth',
    query: '?x=48.61&z=202.35&floor=12.6&yaw=-0.5984',
  }),
  Object.freeze({
    name: 'bridge-terrace-west-approach',
    category: 'bridge',
    query: '?x=-62.5&z=42.05&floor=7.2&yaw=1.5708',
  }),
  Object.freeze({
    name: 'bridge-terrace-east-approach',
    category: 'bridge',
    query: '?x=-37.5&z=42.05&floor=7.2&yaw=-1.5708',
  }),
  Object.freeze({
    name: 'gothic-castle-courtyard-portal',
    category: 'gothic-castle',
    query: '?x=0&z=556&floor=18.9&yaw=0',
  }),
  Object.freeze({
    name: 'gothic-castle-candlelit-hall',
    category: 'gothic-castle',
    query: '?x=0&z=584&floor=18.9&yaw=0',
  }),
  Object.freeze({
    name: 'gothic-castle-clock-belfry',
    category: 'gothic-castle',
    query: '?x=0&z=622&floor=45&yaw=3.1416',
  }),
  Object.freeze({
    name: 'gothic-castle-sw-turret-deck',
    category: 'gothic-castle',
    query: '?x=-18.8&z=547&floor=32.9&yaw=0.5',
  }),
  Object.freeze({
    name: 'gothic-castle-nw-turret-rampart',
    category: 'gothic-castle',
    query: '?x=-18.8&z=613.38&floor=35.4&yaw=1.5708',
  }),
  Object.freeze({
    name: 'gothic-castle-far-lod-skyline',
    category: 'gothic-castle',
    farLod: true,
    query: '?x=-120.5&z=350&floor=25.16&yaw=0.47',
  }),
  Object.freeze({
    name: 'wizarding-village-high-street',
    category: 'wizarding-village',
    query: '?x=-252&z=225.5&floor=8.1&yaw=-1.35',
  }),
  Object.freeze({
    name: 'wizarding-village-square',
    category: 'wizarding-village',
    query: '?x=-290&z=232&floor=8.1&yaw=-1.5708',
  }),
  Object.freeze({
    name: 'material-paving-plaza',
    category: 'materials',
    query: '?x=-5.5&z=74&floor=0.9&yaw=0.45',
  }),
  Object.freeze({
    name: 'material-wall-plaster',
    category: 'materials',
    query: '?x=9.8&z=100.2&floor=2.7&yaw=0',
  }),
  Object.freeze({
    name: 'material-trim-palacio',
    category: 'materials',
    query: '?x=-4.2&z=99.2&floor=2.7&yaw=0.45',
  }),
  Object.freeze({
    name: 'material-foliage-cypress',
    category: 'materials',
    query: '?x=7.3&z=100.2&floor=2.7&yaw=0',
  }),
]);

export function parseCloseupCliArgs(argv = process.argv.slice(2), env = process.env) {
  return parseAuditCliArgs(argv, {
    defaults: {
      outDir: env?.EVIDENCE_DIR ? resolvePath(env.EVIDENCE_DIR) : null,
      baselineDir: null,
      diffDir: null,
      maxDiffRatio: null,
      channelTolerance: 2,
      scaleFactor: DEFAULT_SCALE_FACTOR,
      views: null,
      categories: null,
      assertDiff: true,
    },
    missingDirectoryPrefix: 'Missing directory argument',
    assertOptionKey: 'assertDiff',
    allowDiffOptions: true,
    listFlags: {
      '--views': {
        key: 'views',
        missingPrefix: 'Missing comma-separated view list',
      },
      '--categories': {
        key: 'categories',
        missingPrefix: 'Missing comma-separated category list',
      },
    },
  });
}

export function selectCloseupViews(
  { views = null, categories = null } = {},
  allViews = CLOSEUP_VIEWS,
) {
  let selected = allViews;
  if (Array.isArray(categories) && categories.length > 0) {
    selected = selected.filter((v) => categories.includes(v.category));
  }
  if (Array.isArray(views) && views.length > 0) {
    selected = selected.filter((v) => views.includes(v.name));
  }
  return selected;
}

export async function captureCloseupView(
  page,
  view,
  {
    origin,
    roomParam = null,
    waitForAssets = false,
    outDir,
    baselineDir = null,
    diffDir = null,
    channelTolerance = 2,
    timeout = TIMEOUT_MS,
    visitorName = 'Inspector',
    settleMs = SETTLE_MS,
    settleFrames = SETTLE_FRAMES,
  } = {},
) {
  const startedAt = Date.now();
  try {
    await navigateAndJoinAuditView(page, {
      origin,
      query: view.query,
      roomParam,
      waitForAssets,
      timeout,
      visitorName,
      settleMs,
      settleFrames,
    });

    const fileName = `${view.name}.png`;
    const filePath = joinPath(outDir, fileName);
    const pngBytes = await page.screenshot({ type: 'png', animations: 'disabled' });
    await writeFile(filePath, pngBytes);
    const frame = validateRenderedFrame(pngBytes);

    const diffSummary = baselineDir
      ? await diffAndWriteBaselinePng({
          name: view.name,
          currentBytes: pngBytes,
          baselineDir,
          diffDir,
          channelTolerance,
          allowMissingBaseline: true,
        })
      : null;

    const entry = {
      file: fileName,
      category: view.category,
      query: view.query,
      bytes: pngBytes.length,
      frame,
      diff: diffSummary,
    };
    const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
    const diffNote = diffSummary
      ? diffSummary.missingBaseline
        ? ' [no baseline]'
        : ` [diff ${(diffSummary.changedRatio * 100).toFixed(2)}%]`
      : '';
    const frameNote = frame.valid ? '' : ` [FRAME INVALID: ${frame.reasons.join('; ')}]`;
    console.log(`  captured ${view.name} (${elapsed}s)${diffNote}${frameNote}`);
    return entry;
  } catch (err) {
    await captureFailureScreenshots([page], {
      name: `geometry-closeups-failure-${view.name}`,
      evidenceDir: outDir,
    });
    throw err;
  }
}

export async function runGeometryCloseups(options = {}) {
  const outDir = options.outDir ?? (await mkdtemp(joinPath(tmpdir(), 'coco-geometry-closeups-')));
  const baselineDir = options.baselineDir ?? null;
  const diffDir = options.diffDir ?? (baselineDir ? joinPath(outDir, 'diffs') : null);
  const maxDiffRatio = options.maxDiffRatio ?? null;
  const channelTolerance = options.channelTolerance ?? 2;
  const scaleFactor = options.scaleFactor ?? DEFAULT_SCALE_FACTOR;
  const selectedViews = selectCloseupViews({
    views: options.views,
    categories: options.categories,
  });
  const assertDiff = options.assertDiff ?? true;

  await mkdir(outDir, { recursive: true });
  if (diffDir) await mkdir(diffDir, { recursive: true });

  const errors = [];
  const server = await startCityServer(0);
  const browser = await launchBrowser({ noSandbox: true });
  const unorderedCaptures = {};

  async function captureBatch(batch, workerIndex) {
    const { context, page, setActiveLabel } = await createAuditContext(browser, {
      viewport: CLOSEUP_VIEWPORT,
      scaleFactor,
      reducedMotion: 'reduce',
      blockExternalRequests: true,
      origin: server.origin,
      graphicsPreset: 'high',
      bloom: false,
      preserveExistingStorage: false,
      errors,
    });

    const roomParam = `room=closeup-worker-${workerIndex}`;
    try {
      let isFirst = true;
      for (const view of batch) {
        setActiveLabel(view.name);
        unorderedCaptures[view.name] = await captureCloseupView(page, view, {
          origin: server.origin,
          roomParam,
          waitForAssets: isFirst,
          outDir,
          baselineDir,
          diffDir,
          channelTolerance,
        });
        isFirst = false;
      }
    } finally {
      await context.close();
    }
  }

  try {
    await runWorkerShardedBatch(selectedViews, captureBatch, { workerCount: WORKER_COUNT });
  } finally {
    await browser.close();
    await server.stop();
  }

  const captures = {};
  for (const view of selectedViews) {
    if (unorderedCaptures[view.name]) {
      captures[view.name] = unorderedCaptures[view.name];
    }
  }

  const frameFailures = [];
  for (const [name, entry] of Object.entries(captures)) {
    if (entry.frame && !entry.frame.valid) {
      frameFailures.push({ name, reasons: entry.frame.reasons, metrics: entry.frame.metrics });
    }
  }

  const exceeded = [];
  if (baselineDir && maxDiffRatio !== null) {
    for (const [name, entry] of Object.entries(captures)) {
      if (entry.diff && entry.diff.changedRatio > maxDiffRatio) {
        exceeded.push({ name, changedRatio: entry.diff.changedRatio, maxDiffRatio });
      }
    }
  }

  const report = {
    capturedAt: new Date().toISOString(),
    viewport: { ...CLOSEUP_VIEWPORT, deviceScaleFactor: scaleFactor },
    reducedMotion: true,
    captures,
    errors,
    frameCheck: {
      passed: frameFailures.length === 0,
      failed: frameFailures,
    },
    diffCheck: baselineDir
      ? { baselineDir, maxDiffRatio, channelTolerance, passed: exceeded.length === 0, exceeded }
      : null,
  };

  const reportPath = joinPath(outDir, 'closeups-report.json');
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(`Captured ${Object.keys(captures).length} close-up PNG views to ${outDir}`);

  if (errors.length > 0) {
    console.warn(`Captured with ${errors.length} browser error(s):`);
    for (const err of errors) console.warn(`  - ${err}`);
    if (assertDiff) process.exitCode = 1;
  }
  if (assertDiff && frameFailures.length > 0) {
    console.error(`Frame integrity validation failed on ${frameFailures.length} view(s):`);
    for (const failure of frameFailures) {
      console.error(`  - ${failure.name}: ${failure.reasons.join('; ')}`);
    }
    process.exitCode = 1;
  }
  if (assertDiff && exceeded.length > 0) {
    console.error(`Pixel diff threshold exceeded on ${exceeded.length} view(s):`, exceeded);
    process.exitCode = 1;
  }

  return { outDir, reportPath, report };
}

async function main() {
  const options = parseCloseupCliArgs(process.argv.slice(2));
  await runGeometryCloseups(options);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error?.stack || error?.message || String(error));
    process.exitCode = 1;
  });
}
