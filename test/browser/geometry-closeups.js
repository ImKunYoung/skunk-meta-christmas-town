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
import { diffPngBuffers } from '../helpers/image-diff.js';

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
]);

export function parseCloseupCliArgs(argv = process.argv.slice(2), env = process.env) {
  const options = {
    outDir: env?.EVIDENCE_DIR ? resolvePath(env.EVIDENCE_DIR) : null,
    baselineDir: null,
    diffDir: null,
    maxDiffRatio: null,
    channelTolerance: 2,
    scaleFactor: DEFAULT_SCALE_FACTOR,
    views: null,
    assertDiff: true,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--no-assert') {
      options.assertDiff = false;
    } else if (arg === '--out') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) throw new Error('Missing directory argument for --out');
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
    } else if (arg === '--diff-dir') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) {
        throw new Error('Missing directory argument for --diff-dir');
      }
      options.diffDir = resolvePath(value);
      i += 1;
    } else if (arg.startsWith('--diff-dir=')) {
      const value = arg.slice('--diff-dir='.length);
      if (!value) throw new Error('Missing directory argument for --diff-dir');
      options.diffDir = resolvePath(value);
    } else if (arg === '--max-diff-ratio') {
      const value = Number(argv[i + 1]);
      if (!Number.isFinite(value) || value < 0 || value > 1) {
        throw new Error('Expected --max-diff-ratio between 0 and 1');
      }
      options.maxDiffRatio = value;
      i += 1;
    } else if (arg.startsWith('--max-diff-ratio=')) {
      const value = Number(arg.slice('--max-diff-ratio='.length));
      if (!Number.isFinite(value) || value < 0 || value > 1) {
        throw new Error('Expected --max-diff-ratio between 0 and 1');
      }
      options.maxDiffRatio = value;
    } else if (arg === '--channel-tolerance') {
      const value = Number(argv[i + 1]);
      if (!Number.isFinite(value) || value < 0 || value > 255) {
        throw new Error('Expected --channel-tolerance between 0 and 255');
      }
      options.channelTolerance = value;
      i += 1;
    } else if (arg.startsWith('--channel-tolerance=')) {
      const value = Number(arg.slice('--channel-tolerance='.length));
      if (!Number.isFinite(value) || value < 0 || value > 255) {
        throw new Error('Expected --channel-tolerance between 0 and 255');
      }
      options.channelTolerance = value;
    } else if (arg === '--scale') {
      const value = Number(argv[i + 1]);
      if (!Number.isFinite(value) || value <= 0 || value > 2) {
        throw new Error('Expected --scale between 0 and 2');
      }
      options.scaleFactor = value;
      i += 1;
    } else if (arg.startsWith('--scale=')) {
      const value = Number(arg.slice('--scale='.length));
      if (!Number.isFinite(value) || value <= 0 || value > 2) {
        throw new Error('Expected --scale between 0 and 2');
      }
      options.scaleFactor = value;
    } else if (arg === '--views') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) {
        throw new Error('Missing comma-separated view list for --views');
      }
      options.views = value
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean);
      i += 1;
    } else if (arg.startsWith('--views=')) {
      const value = arg.slice('--views='.length);
      options.views = value
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean);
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

export async function runGeometryCloseups(options = {}) {
  const outDir = options.outDir ?? (await mkdtemp(joinPath(tmpdir(), 'coco-geometry-closeups-')));
  const baselineDir = options.baselineDir ?? null;
  const diffDir = options.diffDir ?? (baselineDir ? joinPath(outDir, 'diffs') : null);
  const maxDiffRatio = options.maxDiffRatio ?? null;
  const channelTolerance = options.channelTolerance ?? 2;
  const scaleFactor = options.scaleFactor ?? DEFAULT_SCALE_FACTOR;
  const selectedViews =
    Array.isArray(options.views) && options.views.length > 0
      ? CLOSEUP_VIEWS.filter((v) => options.views.includes(v.name))
      : CLOSEUP_VIEWS;
  const assertDiff = options.assertDiff ?? true;

  await mkdir(outDir, { recursive: true });
  if (diffDir) await mkdir(diffDir, { recursive: true });

  const errors = [];
  const server = await startCityServer(0);
  const browser = await launchBrowser({ noSandbox: true });
  const unorderedCaptures = {};

  async function captureBatch(batch, workerIndex) {
    const context = await browser.newContext({
      viewport: CLOSEUP_VIEWPORT,
      deviceScaleFactor: scaleFactor,
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    page.setDefaultTimeout(60_000);

    // Enforce zero external network dependencies.
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith(server.origin) || url.startsWith('data:') || url.startsWith('blob:')) {
        return route.continue();
      }
      errors.push(`Blocked external request: ${url}`);
      return route.abort();
    });

    await page.addInitScript(
      ([presetKey, bloomKey]) => {
        try {
          window.localStorage.setItem(presetKey, 'high');
          window.localStorage.setItem(bloomKey, 'false');
          window.localStorage.setItem('coco.onboardingDone', '1');
        } catch {
          // Ignore unavailable storage.
        }
      },
      [GRAPHICS_STORAGE_KEYS.preset, GRAPHICS_STORAGE_KEYS.bloom],
    );

    let activeView = 'init';
    page.on('pageerror', (err) => errors.push(`[${activeView}] pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`[${activeView}] console.error: ${msg.text()}`);
    });

    const roomParam = `room=closeup-worker-${workerIndex}`;
    try {
      let isFirst = true;
      for (const view of batch) {
        activeView = view.name;
        const startedAt = Date.now();
        const separator = view.query.includes('?') ? '&' : '?';
        const url = `${server.origin}/${view.query}${separator}${roomParam}`;
        if (isFirst) {
          await Promise.all([
            ...['ciudad.glb', 'draco_decoder'].map((resource) =>
              page.waitForResponse((res) => res.url().includes(resource) && res.ok(), {
                timeout: TIMEOUT_MS,
              }),
            ),
            page.goto(url, { waitUntil: 'domcontentloaded' }),
          ]);
          isFirst = false;
        } else {
          await page.goto(url, { waitUntil: 'domcontentloaded' });
        }

        await waitForJoinReady(page, { timeout: TIMEOUT_MS });
        await joinVisitor(page, {
          name: 'Inspector',
          clickStrategy: 'dispatchEvent',
          joinReadyTimeout: TIMEOUT_MS,
          readyTimeout: TIMEOUT_MS,
        });
        await page.waitForTimeout(SETTLE_MS);
        await waitForAnimationFrames(page, SETTLE_FRAMES);

        const fileName = `${view.name}.png`;
        const filePath = joinPath(outDir, fileName);
        const pngBytes = await page.screenshot({ type: 'png', animations: 'disabled' });
        await writeFile(filePath, pngBytes);

        let diffSummary = null;
        if (baselineDir) {
          const baselinePath = joinPath(baselineDir, fileName);
          const baselineBytes = await readFile(baselinePath);
          const diff = diffPngBuffers(pngBytes, baselineBytes, {
            channelTolerance,
            emitDiffPng: Boolean(diffDir),
          });
          if (diffDir && diff.diffPng) {
            await writeFile(joinPath(diffDir, `${view.name}-diff.png`), diff.diffPng);
          }
          diffSummary = {
            changedPixels: diff.changedPixels,
            totalPixels: diff.totalPixels,
            changedRatio: Number(diff.changedRatio.toFixed(6)),
            maxChannelDelta: diff.maxChannelDelta,
            meanAbsoluteError: Number(diff.meanAbsoluteError.toFixed(4)),
            diffFile: diffDir ? `${view.name}-diff.png` : null,
          };
        }

        unorderedCaptures[view.name] = {
          file: fileName,
          category: view.category,
          query: view.query,
          bytes: pngBytes.length,
          diff: diffSummary,
        };
        const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
        const diffNote = diffSummary
          ? ` [diff ${(diffSummary.changedRatio * 100).toFixed(2)}%]`
          : '';
        console.log(`  captured ${view.name} (${elapsed}s)${diffNote}`);
      }
    } finally {
      await context.close();
    }
  }

  try {
    const batches = Array.from({ length: WORKER_COUNT }, () => []);
    for (let i = 0; i < selectedViews.length; i += 1) {
      batches[i % WORKER_COUNT].push(selectedViews[i]);
    }
    await Promise.all(
      batches.map((b, idx) => (b.length > 0 ? captureBatch(b, idx) : null)).filter(Boolean),
    );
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
