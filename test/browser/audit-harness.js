import { readFile, writeFile } from 'node:fs/promises';
import { join as joinPath, resolve as resolvePath } from 'node:path';
import { GRAPHICS_STORAGE_KEYS } from '../../src/graphics.js';
import { captureFailureScreenshots, joinVisitor, waitForJoinReady } from '../helpers/browser.js';
import { diffPngBuffers } from '../helpers/image-diff.js';

export const DEFAULT_AUDIT_TIMEOUT_MS = 90_000;
export const DEFAULT_AUDIT_PAGE_TIMEOUT_MS = 60_000;
export const DEFAULT_AUDIT_ASSETS = Object.freeze(['ciudad.glb', 'draco_decoder']);

export function readRequiredFlagValue(argv, index, flagName, missingPrefix = 'Missing argument') {
  const value = argv[index + 1];
  if (!value || value.startsWith('--')) {
    throw new Error(`${missingPrefix} for ${flagName}`);
  }
  return value;
}

export function parseCommaSeparatedList(rawValue) {
  return String(rawValue)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseNumberInRange(rawValue, flagName, { min, max, minExclusive = false }) {
  const trimmed = String(rawValue).trim();
  const value = trimmed === '' ? Number.NaN : Number(trimmed);
  const belowMin = minExclusive ? value <= min : value < min;
  if (!Number.isFinite(value) || belowMin || value > max) {
    throw new Error(`Expected ${flagName} between ${min} and ${max}`);
  }
  return value;
}

export function parseAuditCliArgs(
  argv = process.argv.slice(2),
  {
    defaults = {},
    missingDirectoryPrefix = 'Missing directory argument',
    missingValuePrefix = 'Missing argument',
    assertOptionKey = 'assertDiff',
    allowBeforeAlias = false,
    allowDiffOptions = false,
    allowSaveEvidence = false,
    listFlags = {},
  } = {},
) {
  const options = { ...defaults };

  const readDirArg = (index, flagName) =>
    resolvePath(readRequiredFlagValue(argv, index, flagName, missingDirectoryPrefix));

  const readInlineDirArg = (arg, flagName) => {
    const value = arg.slice(flagName.length + 1);
    if (!value) {
      throw new Error(`${missingDirectoryPrefix} for ${flagName}`);
    }
    return resolvePath(value);
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--no-assert') {
      options[assertOptionKey] = false;
    } else if (allowSaveEvidence && arg === '--save-evidence') {
      options.saveEvidence = true;
    } else if (arg === '--out') {
      options.outDir = readDirArg(i, '--out');
      i += 1;
    } else if (arg.startsWith('--out=')) {
      options.outDir = readInlineDirArg(arg, '--out');
    } else if (arg === '--baseline' || (allowBeforeAlias && arg === '--before')) {
      options.baselineDir = readDirArg(i, arg);
      i += 1;
    } else if (arg.startsWith('--baseline=') || (allowBeforeAlias && arg.startsWith('--before='))) {
      const flagName = arg.slice(0, arg.indexOf('='));
      options.baselineDir = readInlineDirArg(arg, flagName);
    } else if (allowDiffOptions && arg === '--diff-dir') {
      options.diffDir = readDirArg(i, '--diff-dir');
      i += 1;
    } else if (allowDiffOptions && arg.startsWith('--diff-dir=')) {
      options.diffDir = readInlineDirArg(arg, '--diff-dir');
    } else if (allowDiffOptions && arg === '--max-diff-ratio') {
      const raw = readRequiredFlagValue(argv, i, '--max-diff-ratio', missingValuePrefix);
      options.maxDiffRatio = parseNumberInRange(raw, '--max-diff-ratio', { min: 0, max: 1 });
      i += 1;
    } else if (allowDiffOptions && arg.startsWith('--max-diff-ratio=')) {
      const raw = arg.slice('--max-diff-ratio='.length);
      options.maxDiffRatio = parseNumberInRange(raw, '--max-diff-ratio', { min: 0, max: 1 });
    } else if (allowDiffOptions && arg === '--channel-tolerance') {
      const raw = readRequiredFlagValue(argv, i, '--channel-tolerance', missingValuePrefix);
      options.channelTolerance = parseNumberInRange(raw, '--channel-tolerance', {
        min: 0,
        max: 255,
      });
      i += 1;
    } else if (allowDiffOptions && arg.startsWith('--channel-tolerance=')) {
      const raw = arg.slice('--channel-tolerance='.length);
      options.channelTolerance = parseNumberInRange(raw, '--channel-tolerance', {
        min: 0,
        max: 255,
      });
    } else if (allowDiffOptions && arg === '--scale') {
      const raw = readRequiredFlagValue(argv, i, '--scale', missingValuePrefix);
      options.scaleFactor = parseNumberInRange(raw, '--scale', {
        min: 0,
        max: 2,
        minExclusive: true,
      });
      i += 1;
    } else if (allowDiffOptions && arg.startsWith('--scale=')) {
      const raw = arg.slice('--scale='.length);
      options.scaleFactor = parseNumberInRange(raw, '--scale', {
        min: 0,
        max: 2,
        minExclusive: true,
      });
    } else {
      const eqIndex = arg.indexOf('=');
      const flagName = eqIndex === -1 ? arg : arg.slice(0, eqIndex);
      const listConfig = Object.hasOwn(listFlags, flagName) ? listFlags[flagName] : null;
      if (listConfig) {
        const optionKey = typeof listConfig === 'string' ? listConfig : listConfig.key;
        const missingPrefix =
          typeof listConfig === 'object' && listConfig.missingPrefix
            ? listConfig.missingPrefix
            : missingValuePrefix;
        if (eqIndex === -1) {
          const raw = readRequiredFlagValue(argv, i, flagName, missingPrefix);
          options[optionKey] = parseCommaSeparatedList(raw);
          i += 1;
        } else {
          const raw = arg.slice(eqIndex + 1);
          options[optionKey] = parseCommaSeparatedList(raw);
        }
      } else {
        throw new Error(`Unknown CLI argument: ${arg}`);
      }
    }
  }

  return options;
}

export async function waitForAnimationFrames(page, count = 2) {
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

export async function createAuditContext(
  browser,
  {
    viewport,
    scaleFactor = 1,
    reducedMotion,
    defaultTimeout = DEFAULT_AUDIT_PAGE_TIMEOUT_MS,
    blockExternalRequests = false,
    origin = null,
    graphicsPreset = 'high',
    bloom = false,
    preserveExistingStorage = false,
    errors = [],
  } = {},
) {
  const contextOptions = {
    viewport,
    deviceScaleFactor: scaleFactor,
  };
  if (reducedMotion !== undefined) {
    contextOptions.reducedMotion = reducedMotion;
  }

  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  page.setDefaultTimeout(defaultTimeout);

  if (blockExternalRequests) {
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (
        (origin && url.startsWith(origin)) ||
        url.startsWith('data:') ||
        url.startsWith('blob:')
      ) {
        return route.continue();
      }
      errors.push(`Blocked external request: ${url}`);
      return route.abort();
    });
  }

  await page.addInitScript(
    ([presetKey, presetValue, bloomKey, bloomValue, preserveExisting]) => {
      try {
        if (!preserveExisting || window.localStorage.getItem(presetKey) === null) {
          window.localStorage.setItem(presetKey, presetValue);
        }
        if (!preserveExisting || window.localStorage.getItem(bloomKey) === null) {
          window.localStorage.setItem(bloomKey, bloomValue);
        }
        window.localStorage.setItem('coco.onboardingDone', '1');
      } catch {
        // Ignore unavailable storage.
      }
      if (
        typeof document !== 'undefined' &&
        typeof document.addEventListener === 'function' &&
        typeof MutationObserver === 'function'
      ) {
        const hideTransientOverlays = () => {
          for (const id of ['solo-welcome-banner', 'event-toast', 'interactive-toast']) {
            const el = document.getElementById(id);
            if (el && !el.hidden) {
              el.hidden = true;
            }
          }
        };
        const attachObserver = () => {
          hideTransientOverlays();
          if (!document.body) return;
          const observer = new MutationObserver(hideTransientOverlays);
          observer.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['hidden'],
          });
        };
        if (document.readyState === 'loading') {
          document.addEventListener('DOMContentLoaded', attachObserver, { once: true });
        } else {
          attachObserver();
        }
      }
    },
    [
      GRAPHICS_STORAGE_KEYS.preset,
      graphicsPreset,
      GRAPHICS_STORAGE_KEYS.bloom,
      String(bloom),
      preserveExistingStorage,
    ],
  );

  let activeLabel = 'init';
  page.on('pageerror', (err) => errors.push(`[${activeLabel}] pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.push(`[${activeLabel}] console.error: ${msg.text()}`);
    }
  });

  return {
    context,
    page,
    setActiveLabel(label) {
      activeLabel = label;
    },
  };
}

export async function navigateAndJoinAuditView(
  page,
  {
    origin,
    query,
    roomParam = null,
    waitForAssets = false,
    requiredAssets = DEFAULT_AUDIT_ASSETS,
    timeout = DEFAULT_AUDIT_TIMEOUT_MS,
    visitorName = 'Auditor',
    settleMs = 250,
    settleFrames = 2,
    storageOverrides = null,
    failureScreenshot = null,
  },
) {
  const run = async () => {
    if (storageOverrides) {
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
          storageOverrides.graphicsPreset ?? 'high',
          GRAPHICS_STORAGE_KEYS.bloom,
          String(storageOverrides.bloom ?? false),
        ],
      );
    }

    const url = roomParam
      ? `${origin}/${query}${query.includes('?') ? '&' : '?'}${roomParam}`
      : `${origin}/${query}`;

    if (waitForAssets) {
      await Promise.all([
        ...requiredAssets.map((resource) =>
          page.waitForResponse((res) => res.url().includes(resource) && res.ok(), {
            timeout,
          }),
        ),
        page.goto(url, { waitUntil: 'domcontentloaded' }),
      ]);
    } else {
      await page.goto(url, { waitUntil: 'domcontentloaded' });
    }

    await waitForJoinReady(page, { timeout });
    await joinVisitor(page, {
      name: visitorName,
      clickStrategy: 'dispatchEvent',
      joinReadyTimeout: timeout,
      readyTimeout: timeout,
    });
    if (settleMs > 0) {
      await page.waitForTimeout(settleMs);
    }
    if (settleFrames > 0) {
      await waitForAnimationFrames(page, settleFrames);
    }
  };

  if (!failureScreenshot) {
    return run();
  }

  try {
    return await run();
  } catch (err) {
    await captureFailureScreenshots([page], failureScreenshot);
    throw err;
  }
}

export async function runWorkerShardedBatch(items, workerFn, { workerCount = 2 } = {}) {
  if (!Number.isInteger(workerCount) || workerCount < 1) {
    throw new Error(`Expected workerCount to be a positive integer, got ${workerCount}`);
  }
  const batches = Array.from({ length: workerCount }, () => []);
  for (let i = 0; i < items.length; i += 1) {
    batches[i % workerCount].push(items[i]);
  }
  return Promise.all(
    batches.map((batch, idx) => (batch.length > 0 ? workerFn(batch, idx) : null)).filter(Boolean),
  );
}

export async function diffAndWriteBaselinePng({
  name,
  currentBytes,
  baselineDir,
  baselineBytes,
  diffDir = null,
  channelTolerance = 2,
  allowMissingBaseline = false,
}) {
  let resolvedBaselineBytes = baselineBytes;
  if (!resolvedBaselineBytes) {
    try {
      resolvedBaselineBytes = await readFile(joinPath(baselineDir, `${name}.png`));
    } catch (error) {
      if (allowMissingBaseline && error?.code === 'ENOENT') {
        return {
          missingBaseline: true,
          changedPixels: 0,
          totalPixels: 0,
          changedRatio: 0,
          maxChannelDelta: 0,
          meanAbsoluteError: 0,
          diffFile: null,
        };
      }
      throw error;
    }
  }
  const diff = diffPngBuffers(currentBytes, resolvedBaselineBytes, {
    channelTolerance,
    emitDiffPng: Boolean(diffDir),
  });
  const diffFile = diffDir && diff.diffPng ? `${name}-diff.png` : null;
  if (diffFile) {
    await writeFile(joinPath(diffDir, diffFile), diff.diffPng);
  }
  return {
    changedPixels: diff.changedPixels,
    totalPixels: diff.totalPixels,
    changedRatio: Number(diff.changedRatio.toFixed(6)),
    maxChannelDelta: diff.maxChannelDelta,
    meanAbsoluteError: Number(diff.meanAbsoluteError.toFixed(4)),
    diffFile,
  };
}
