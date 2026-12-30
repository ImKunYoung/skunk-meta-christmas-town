import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join as joinPath, resolve as resolvePath } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { GRAPHICS_STORAGE_KEYS } from '../../src/graphics.js';
import {
  captureFailureScreenshots,
  joinVisitor,
  launchBrowser,
  startCityServer,
  waitForJoinReady,
} from '../helpers/browser.js';
import { diffPngBuffers } from '../helpers/image-diff.js';
import {
  flattenManifestAngles,
  VISUAL_AUDIT_CATEGORIES,
  VISUAL_AUDIT_MANIFEST,
} from '../helpers/visual-audit-manifest.js';

export const VISUAL_AUDIT_VIEWPORT = Object.freeze({ width: 1280, height: 720 });
const DEFAULT_SCALE_FACTOR = 0.5;
const TIMEOUT_MS = 90_000;
const SETTLE_MS = 250;
const SETTLE_FRAMES = 2;
const WORKER_COUNT = 2;
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const TRACKED_EVIDENCE_DIR = joinPath(REPO_ROOT, 'evidence', 'visual-audit');

function readRequiredFlagValue(argv, index, flagName) {
  const value = argv[index + 1];
  if (!value || value.startsWith('--')) {
    throw new Error(`Missing argument for ${flagName}`);
  }
  return value;
}

export function parseVisualAuditCliArgs(argv = process.argv.slice(2), env = process.env) {
  const options = {
    outDir: env?.EVIDENCE_DIR ? resolvePath(env.EVIDENCE_DIR) : null,
    baselineDir: env?.VISUAL_AUDIT_BASELINE_DIR ? resolvePath(env.VISUAL_AUDIT_BASELINE_DIR) : null,
    diffDir: null,
    maxDiffRatio: null,
    channelTolerance: 2,
    scaleFactor: DEFAULT_SCALE_FACTOR,
    categories: null,
    viewpoints: null,
    assertDiff: true,
    saveEvidence: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--no-assert') {
      options.assertDiff = false;
    } else if (arg === '--save-evidence') {
      options.saveEvidence = true;
    } else if (arg === '--out') {
      options.outDir = resolvePath(readRequiredFlagValue(argv, i, '--out'));
      i += 1;
    } else if (arg.startsWith('--out=')) {
      const value = arg.slice('--out='.length);
      if (!value) throw new Error('Missing argument for --out');
      options.outDir = resolvePath(value);
    } else if (arg === '--baseline' || arg === '--before') {
      options.baselineDir = resolvePath(readRequiredFlagValue(argv, i, arg));
      i += 1;
    } else if (arg.startsWith('--baseline=') || arg.startsWith('--before=')) {
      const value = arg.slice(arg.indexOf('=') + 1);
      if (!value) throw new Error(`Missing argument for ${arg.split('=')[0]}`);
      options.baselineDir = resolvePath(value);
    } else if (arg === '--diff-dir') {
      options.diffDir = resolvePath(readRequiredFlagValue(argv, i, '--diff-dir'));
      i += 1;
    } else if (arg.startsWith('--diff-dir=')) {
      const value = arg.slice('--diff-dir='.length);
      if (!value) throw new Error('Missing argument for --diff-dir');
      options.diffDir = resolvePath(value);
    } else if (arg === '--max-diff-ratio') {
      const value = Number(readRequiredFlagValue(argv, i, '--max-diff-ratio'));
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
      const value = Number(readRequiredFlagValue(argv, i, '--channel-tolerance'));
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
      const value = Number(readRequiredFlagValue(argv, i, '--scale'));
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
    } else if (arg === '--categories') {
      options.categories = readRequiredFlagValue(argv, i, '--categories')
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean);
      i += 1;
    } else if (arg.startsWith('--categories=')) {
      options.categories = arg
        .slice('--categories='.length)
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean);
    } else if (arg === '--viewpoints') {
      options.viewpoints = readRequiredFlagValue(argv, i, '--viewpoints')
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean);
      i += 1;
    } else if (arg.startsWith('--viewpoints=')) {
      options.viewpoints = arg
        .slice('--viewpoints='.length)
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean);
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  if (options.saveEvidence && !options.outDir) {
    options.outDir = TRACKED_EVIDENCE_DIR;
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

export async function compareAuditDirectories({
  beforeDir,
  afterDir,
  diffDir = null,
  channelTolerance = 2,
  maxDiffRatio = null,
  angles = flattenManifestAngles(VISUAL_AUDIT_MANIFEST),
} = {}) {
  if (diffDir) await mkdir(diffDir, { recursive: true });
  const results = {};
  const exceeded = [];

  for (const angle of angles) {
    const fileName = `${angle.name}.png`;
    const beforeBytes = await readFile(joinPath(beforeDir, fileName));
    const afterBytes = await readFile(joinPath(afterDir, fileName));
    const diff = diffPngBuffers(afterBytes, beforeBytes, {
      channelTolerance,
      emitDiffPng: Boolean(diffDir),
    });
    const diffFile = diffDir && diff.diffPng ? `${angle.name}-diff.png` : null;
    if (diffFile) {
      await writeFile(joinPath(diffDir, diffFile), diff.diffPng);
    }
    const summary = {
      changedPixels: diff.changedPixels,
      totalPixels: diff.totalPixels,
      changedRatio: Number(diff.changedRatio.toFixed(6)),
      maxChannelDelta: diff.maxChannelDelta,
      meanAbsoluteError: Number(diff.meanAbsoluteError.toFixed(4)),
      diffFile,
    };
    results[angle.name] = summary;
    if (maxDiffRatio !== null && summary.changedRatio > maxDiffRatio) {
      exceeded.push({ name: angle.name, changedRatio: summary.changedRatio, maxDiffRatio });
    }
  }

  return {
    beforeDir,
    afterDir,
    diffDir,
    channelTolerance,
    maxDiffRatio,
    passed: exceeded.length === 0,
    exceeded,
    results,
  };
}

export async function runVisualAudit(options = {}) {
  const outDir = options.outDir ?? (await mkdtemp(joinPath(tmpdir(), 'coco-visual-audit-')));
  const baselineDir = options.baselineDir ?? null;
  const diffDir = options.diffDir ?? (baselineDir ? joinPath(outDir, 'diffs') : null);
  const maxDiffRatio = options.maxDiffRatio ?? null;
  const channelTolerance = options.channelTolerance ?? 2;
  const scaleFactor = options.scaleFactor ?? DEFAULT_SCALE_FACTOR;
  const assertDiff = options.assertDiff ?? true;

  let selectedAngles = flattenManifestAngles(VISUAL_AUDIT_MANIFEST);
  if (Array.isArray(options.categories) && options.categories.length > 0) {
    const allowedCats = new Set(options.categories);
    selectedAngles = selectedAngles.filter((a) => allowedCats.has(a.category));
  }
  if (Array.isArray(options.viewpoints) && options.viewpoints.length > 0) {
    const allowedVps = new Set(options.viewpoints);
    selectedAngles = selectedAngles.filter((a) => allowedVps.has(a.viewpointId));
  }
  if (selectedAngles.length === 0) {
    throw new Error('No visual audit angles matched the requested filters');
  }

  await mkdir(outDir, { recursive: true });
  if (diffDir) await mkdir(diffDir, { recursive: true });

  const errors = [];
  const server = await startCityServer(0);
  const browser = await launchBrowser({ noSandbox: true });
  const unorderedCaptures = {};

  async function captureBatch(batch, workerIndex) {
    const context = await browser.newContext({
      viewport: VISUAL_AUDIT_VIEWPORT,
      deviceScaleFactor: scaleFactor,
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    page.setDefaultTimeout(60_000);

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
          window.localStorage.setItem(presetKey, 'medium');
          window.localStorage.setItem(bloomKey, 'false');
          window.localStorage.setItem('coco.onboardingDone', '1');
        } catch {
          // Ignore unavailable storage.
        }
      },
      [GRAPHICS_STORAGE_KEYS.preset, GRAPHICS_STORAGE_KEYS.bloom],
    );

    let activeAngle = 'init';
    page.on('pageerror', (err) => errors.push(`[${activeAngle}] pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`[${activeAngle}] console.error: ${msg.text()}`);
    });

    const roomParam = `room=visual-audit-worker-${workerIndex}`;
    try {
      let isFirst = true;
      for (const angle of batch) {
        activeAngle = angle.name;
        const startedAt = Date.now();
        const separator = angle.query.includes('?') ? '&' : '?';
        const url = `${server.origin}/${angle.query}${separator}${roomParam}`;

        try {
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
            name: 'Auditor',
            clickStrategy: 'dispatchEvent',
            joinReadyTimeout: TIMEOUT_MS,
            readyTimeout: TIMEOUT_MS,
          });
          await page.waitForTimeout(SETTLE_MS);
          await waitForAnimationFrames(page, SETTLE_FRAMES);

          const fileName = `${angle.name}.png`;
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
            const diffFile = diffDir && diff.diffPng ? `${angle.name}-diff.png` : null;
            if (diffFile) {
              await writeFile(joinPath(diffDir, diffFile), diff.diffPng);
            }
            diffSummary = {
              changedPixels: diff.changedPixels,
              totalPixels: diff.totalPixels,
              changedRatio: Number(diff.changedRatio.toFixed(6)),
              maxChannelDelta: diff.maxChannelDelta,
              meanAbsoluteError: Number(diff.meanAbsoluteError.toFixed(4)),
              diffFile,
            };
          }

          unorderedCaptures[angle.name] = {
            file: fileName,
            category: angle.category,
            viewpointId: angle.viewpointId,
            angleId: angle.angleId,
            x: angle.x,
            north: angle.north,
            floor: angle.floor,
            yaw: angle.yaw,
            query: angle.query,
            bytes: pngBytes.length,
            diff: diffSummary,
          };
          const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
          const diffNote = diffSummary
            ? ` [diff ${(diffSummary.changedRatio * 100).toFixed(2)}%]`
            : '';
          console.log(`  captured ${angle.name} (${elapsed}s)${diffNote}`);
        } catch (err) {
          await captureFailureScreenshots([page], {
            name: `visual-audit-failure-${angle.name}`,
            evidenceDir: outDir,
          });
          throw err;
        }
      }
    } finally {
      await context.close();
    }
  }

  try {
    const batches = Array.from({ length: WORKER_COUNT }, () => []);
    for (let i = 0; i < selectedAngles.length; i += 1) {
      batches[i % WORKER_COUNT].push(selectedAngles[i]);
    }
    await Promise.all(
      batches.map((b, idx) => (b.length > 0 ? captureBatch(b, idx) : null)).filter(Boolean),
    );
  } finally {
    await browser.close();
    await server.stop();
  }

  const captures = {};
  const categorySummary = Object.fromEntries(VISUAL_AUDIT_CATEGORIES.map((cat) => [cat, 0]));
  for (const angle of selectedAngles) {
    if (unorderedCaptures[angle.name]) {
      captures[angle.name] = unorderedCaptures[angle.name];
      categorySummary[angle.category] = (categorySummary[angle.category] ?? 0) + 1;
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
    viewport: { ...VISUAL_AUDIT_VIEWPORT, deviceScaleFactor: scaleFactor },
    reducedMotion: true,
    categories: categorySummary,
    captureCount: Object.keys(captures).length,
    captures,
    errors,
    diffCheck: baselineDir
      ? {
          baselineDir,
          diffDir,
          maxDiffRatio,
          channelTolerance,
          passed: exceeded.length === 0,
          exceeded,
        }
      : null,
  };

  const reportPath = joinPath(outDir, 'visual-audit-report.json');
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(
    `Captured ${report.captureCount} multi-angle PNG views across ${Object.values(categorySummary).filter((n) => n > 0).length} categories to ${outDir}`,
  );

  if (errors.length > 0) {
    console.warn(`Visual audit encountered ${errors.length} browser error(s):`);
    for (const err of errors) console.warn(`  - ${err}`);
    if (assertDiff) process.exitCode = 1;
  }
  if (assertDiff && exceeded.length > 0) {
    console.error(`Pixel diff threshold exceeded on ${exceeded.length} angle(s):`, exceeded);
    process.exitCode = 1;
  }

  return { outDir, reportPath, report };
}

async function main() {
  const options = parseVisualAuditCliArgs(process.argv.slice(2));
  await runVisualAudit(options);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error?.stack || error?.message || String(error));
    process.exitCode = 1;
  });
}
