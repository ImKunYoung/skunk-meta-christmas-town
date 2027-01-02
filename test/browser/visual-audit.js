import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join as joinPath, resolve as resolvePath } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { captureFailureScreenshots, launchBrowser, startCityServer } from '../helpers/browser.js';
import { validateRenderedFrame } from '../helpers/photometrics.js';
import {
  flattenManifestAngles,
  VISUAL_AUDIT_CATEGORIES,
  VISUAL_AUDIT_MANIFEST,
} from '../helpers/visual-audit-manifest.js';
import {
  createAuditContext,
  diffAndWriteBaselinePng,
  navigateAndJoinAuditView,
  parseAuditCliArgs,
  runWorkerShardedBatch,
} from './audit-harness.js';

export const VISUAL_AUDIT_VIEWPORT = Object.freeze({ width: 1280, height: 720 });
const DEFAULT_SCALE_FACTOR = 0.5;
const TIMEOUT_MS = 90_000;
const SETTLE_MS = 250;
const SETTLE_FRAMES = 2;
const WORKER_COUNT = 2;
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const TRACKED_EVIDENCE_DIR = joinPath(REPO_ROOT, 'evidence', 'visual-audit');

export function parseVisualAuditCliArgs(argv = process.argv.slice(2), env = process.env) {
  const options = parseAuditCliArgs(argv, {
    defaults: {
      outDir: env?.EVIDENCE_DIR ? resolvePath(env.EVIDENCE_DIR) : null,
      baselineDir: env?.VISUAL_AUDIT_BASELINE_DIR
        ? resolvePath(env.VISUAL_AUDIT_BASELINE_DIR)
        : null,
      diffDir: null,
      maxDiffRatio: null,
      channelTolerance: 2,
      scaleFactor: DEFAULT_SCALE_FACTOR,
      categories: null,
      viewpoints: null,
      assertDiff: true,
      saveEvidence: false,
    },
    missingDirectoryPrefix: 'Missing argument',
    missingValuePrefix: 'Missing argument',
    assertOptionKey: 'assertDiff',
    allowBeforeAlias: true,
    allowDiffOptions: true,
    allowSaveEvidence: true,
    listFlags: {
      '--categories': 'categories',
      '--viewpoints': 'viewpoints',
    },
  });

  if (options.saveEvidence && !options.outDir) {
    options.outDir = TRACKED_EVIDENCE_DIR;
  }

  return options;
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
    const afterBytes = await readFile(joinPath(afterDir, `${angle.name}.png`));
    const summary = await diffAndWriteBaselinePng({
      name: angle.name,
      currentBytes: afterBytes,
      baselineDir: beforeDir,
      diffDir,
      channelTolerance,
    });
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
    const { context, page, setActiveLabel } = await createAuditContext(browser, {
      viewport: VISUAL_AUDIT_VIEWPORT,
      scaleFactor,
      reducedMotion: 'reduce',
      blockExternalRequests: true,
      origin: server.origin,
      graphicsPreset: 'medium',
      bloom: false,
      preserveExistingStorage: false,
      errors,
    });

    const roomParam = `room=visual-audit-worker-${workerIndex}`;
    try {
      let isFirst = true;
      for (const angle of batch) {
        setActiveLabel(angle.name);
        const startedAt = Date.now();

        try {
          await navigateAndJoinAuditView(page, {
            origin: server.origin,
            query: angle.query,
            roomParam,
            waitForAssets: isFirst,
            timeout: TIMEOUT_MS,
            visitorName: 'Auditor',
            settleMs: SETTLE_MS,
            settleFrames: SETTLE_FRAMES,
          });
          isFirst = false;

          const fileName = `${angle.name}.png`;
          const filePath = joinPath(outDir, fileName);
          const pngBytes = await page.screenshot({ type: 'png', animations: 'disabled' });
          await writeFile(filePath, pngBytes);
          const frame = validateRenderedFrame(pngBytes);

          const diffSummary = baselineDir
            ? await diffAndWriteBaselinePng({
                name: angle.name,
                currentBytes: pngBytes,
                baselineDir,
                diffDir,
                channelTolerance,
                allowMissingBaseline: true,
              })
            : null;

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
          console.log(`  captured ${angle.name} (${elapsed}s)${diffNote}${frameNote}`);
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
    await runWorkerShardedBatch(selectedAngles, captureBatch, { workerCount: WORKER_COUNT });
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
    viewport: { ...VISUAL_AUDIT_VIEWPORT, deviceScaleFactor: scaleFactor },
    reducedMotion: true,
    categories: categorySummary,
    captureCount: Object.keys(captures).length,
    captures,
    errors,
    frameCheck: {
      passed: frameFailures.length === 0,
      failed: frameFailures,
    },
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
  if (assertDiff && frameFailures.length > 0) {
    console.error(`Frame integrity validation failed on ${frameFailures.length} angle(s):`);
    for (const failure of frameFailures) {
      console.error(`  - ${failure.name}: ${failure.reasons.join('; ')}`);
    }
    process.exitCode = 1;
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
