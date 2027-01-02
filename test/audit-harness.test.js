import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join as joinPath, resolve as resolvePath } from 'node:path';
import test from 'node:test';
import { canStand, floorAt } from '../shared/navigation.js';
import { GRAPHICS_STORAGE_KEYS } from '../src/graphics.js';
import {
  createAuditContext,
  diffAndWriteBaselinePng,
  navigateAndJoinAuditView,
  parseAuditCliArgs,
  parseCommaSeparatedList,
  readRequiredFlagValue,
  runWorkerShardedBatch,
  waitForAnimationFrames,
} from './browser/audit-harness.js';
import {
  CLOSEUP_VIEWS,
  captureCloseupView,
  parseCloseupCliArgs,
  selectCloseupViews,
} from './browser/geometry-closeups.js';
import { parseCliArgs as parseLightingCliArgs } from './browser/lighting-capture.js';
import { compareAuditDirectories, parseVisualAuditCliArgs } from './browser/visual-audit.js';
import { encodePngRgba } from './helpers/image-diff.js';
import { validateRenderedFrame } from './helpers/photometrics.js';

function makeSolidPng(width, height, [r, g, b, a = 255], mutatePixel = null) {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const off = i * 4;
    rgba[off] = r;
    rgba[off + 1] = g;
    rgba[off + 2] = b;
    rgba[off + 3] = a;
  }
  if (mutatePixel) {
    mutatePixel(rgba);
  }
  return encodePngRgba(rgba, width, height);
}

test('parseAuditCliArgs parses shared flags, aliases, list flags, and preserves validation errors', () => {
  assert.deepEqual(parseCommaSeparatedList(' alpha, beta , , gamma '), ['alpha', 'beta', 'gamma']);
  assert.equal(readRequiredFlagValue(['--out', '/tmp/x'], 0, '--out'), '/tmp/x');
  assert.throws(
    () => readRequiredFlagValue(['--out', '--next'], 0, '--out', 'Missing directory argument'),
    /Missing directory argument for --out/,
  );

  const parsed = parseAuditCliArgs(
    [
      '--out=/tmp/out-a',
      '--before',
      '/tmp/base-a',
      '--diff-dir=/tmp/diff-a',
      '--max-diff-ratio=0.05',
      '--channel-tolerance',
      '4',
      '--scale=1.5',
      '--no-assert',
      '--save-evidence',
      '--categories',
      'landmarks, npcs',
      '--viewpoints=vp1,vp2',
    ],
    {
      defaults: {
        outDir: null,
        baselineDir: null,
        diffDir: null,
        maxDiffRatio: null,
        channelTolerance: 2,
        scaleFactor: 0.5,
        categories: null,
        viewpoints: null,
        assertDiff: true,
        saveEvidence: false,
      },
      missingDirectoryPrefix: 'Missing argument',
      allowBeforeAlias: true,
      allowDiffOptions: true,
      allowSaveEvidence: true,
      listFlags: {
        '--categories': 'categories',
        '--viewpoints': 'viewpoints',
      },
    },
  );

  assert.equal(parsed.outDir, resolvePath('/tmp/out-a'));
  assert.equal(parsed.baselineDir, resolvePath('/tmp/base-a'));
  assert.equal(parsed.diffDir, resolvePath('/tmp/diff-a'));
  assert.equal(parsed.maxDiffRatio, 0.05);
  assert.equal(parsed.channelTolerance, 4);
  assert.equal(parsed.scaleFactor, 1.5);
  assert.equal(parsed.assertDiff, false);
  assert.equal(parsed.saveEvidence, true);
  assert.deepEqual(parsed.categories, ['landmarks', 'npcs']);
  assert.deepEqual(parsed.viewpoints, ['vp1', 'vp2']);

  // Numeric range and empty inline value validation
  assert.throws(
    () => parseAuditCliArgs(['--max-diff-ratio=1.2'], { allowDiffOptions: true }),
    /Expected --max-diff-ratio between 0 and 1/,
  );
  assert.throws(
    () => parseAuditCliArgs(['--max-diff-ratio='], { allowDiffOptions: true }),
    /Expected --max-diff-ratio between 0 and 1/,
  );
  assert.throws(
    () => parseAuditCliArgs(['--channel-tolerance', '300'], { allowDiffOptions: true }),
    /Expected --channel-tolerance between 0 and 255/,
  );
  assert.throws(
    () => parseAuditCliArgs(['--scale', '0'], { allowDiffOptions: true }),
    /Expected --scale between 0 and 2/,
  );
  assert.throws(() => parseAuditCliArgs(['--before', '/tmp/b']), /Unknown CLI argument: --before/);
  assert.throws(
    () => parseAuditCliArgs(['--diff-dir', '/tmp/d']),
    /Unknown CLI argument: --diff-dir/,
  );
  assert.throws(() => parseAuditCliArgs(['--out=']), /Missing directory argument for --out/);
});

test('per-script CLI parsers preserve exact flag subsets, env defaults, and error messages', () => {
  // Visual audit parser
  const va = parseVisualAuditCliArgs(['--before=/tmp/before', '--save-evidence'], {
    VISUAL_AUDIT_BASELINE_DIR: '/tmp/env-base',
  });
  assert.equal(va.baselineDir, resolvePath('/tmp/before'));
  assert.equal(va.saveEvidence, true);
  assert.ok(va.outDir.endsWith('/evidence/visual-audit'));
  assert.throws(() => parseVisualAuditCliArgs(['--out'], {}), /Missing argument for --out/);
  assert.throws(() => parseVisualAuditCliArgs(['--before='], {}), /Missing argument for --before/);

  // Geometry closeups parser
  const cu = parseCloseupCliArgs(['--views=ramp-a, bench-b', '--categories', 'materials, ramp'], {
    EVIDENCE_DIR: '/tmp/ev',
  });
  assert.equal(cu.outDir, resolvePath('/tmp/ev'));
  assert.deepEqual(cu.views, ['ramp-a', 'bench-b']);
  assert.deepEqual(cu.categories, ['materials', 'ramp']);
  const cuInlineCat = parseCloseupCliArgs(['--categories=materials'], {});
  assert.deepEqual(cuInlineCat.categories, ['materials']);
  assert.equal(cuInlineCat.views, null);
  assert.throws(() => parseCloseupCliArgs(['--out'], {}), /Missing directory argument for --out/);
  assert.throws(
    () => parseCloseupCliArgs(['--views'], {}),
    /Missing comma-separated view list for --views/,
  );
  assert.throws(
    () => parseCloseupCliArgs(['--categories'], {}),
    /Missing comma-separated category list for --categories/,
  );
  assert.throws(() => parseCloseupCliArgs(['--before', '/tmp/b'], {}), /Unknown CLI argument/);

  // Geometry closeups view selection and standability
  const materialViews = selectCloseupViews({ categories: ['materials'] });
  assert.equal(materialViews.length, 4);
  assert.ok(materialViews.every((v) => v.category === 'materials'));
  assert.deepEqual(
    materialViews.map((v) => v.name),
    [
      'material-paving-plaza',
      'material-wall-plaster',
      'material-trim-palacio',
      'material-foliage-cypress',
    ],
  );
  assert.equal(
    selectCloseupViews({ categories: ['materials'], views: ['material-paving-plaza'] }).length,
    1,
  );
  assert.equal(selectCloseupViews({}).length, CLOSEUP_VIEWS.length);

  for (const view of CLOSEUP_VIEWS) {
    const params = new URLSearchParams(view.query);
    const x = Number(params.get('x'));
    const z = Number(params.get('z'));
    const floor = Number(params.get('floor'));
    const resolvedFloor = floorAt(x, z, floor);
    assert.notEqual(
      resolvedFloor,
      undefined,
      `Expected closeup view "${view.name}" at (${x}, ${z}, floor=${floor}) to have a walkable floor`,
    );
    assert.ok(
      Math.abs(resolvedFloor - floor) <= 0.25,
      `Expected closeup view "${view.name}" floor=${floor} near walkable floor=${resolvedFloor}`,
    );
    assert.equal(
      canStand(x, z, resolvedFloor),
      true,
      `Expected closeup view "${view.name}" at (${x}, ${z}, floor=${resolvedFloor}) to be standable`,
    );
  }

  // Lighting capture parser
  const lc = parseLightingCliArgs(['--out', '/tmp/l-out', '--no-assert']);
  assert.equal(lc.outDir, resolvePath('/tmp/l-out'));
  assert.equal(lc.assertBudgets, false);
  assert.throws(() => parseLightingCliArgs(['--baseline']), /Missing directory argument/);
  assert.throws(() => parseLightingCliArgs(['--scale', '1']), /Unknown CLI argument/);
});

test('runWorkerShardedBatch distributes items round-robin across workers and skips empty workers', async () => {
  const seen = [];
  const results = await runWorkerShardedBatch(
    ['a', 'b', 'c', 'd', 'e'],
    async (batch, workerIndex) => {
      seen.push({ workerIndex, batch });
      return `${workerIndex}:${batch.join(',')}`;
    },
    { workerCount: 2 },
  );

  assert.deepEqual(results, ['0:a,c,e', '1:b,d']);
  assert.deepEqual(seen, [
    { workerIndex: 0, batch: ['a', 'c', 'e'] },
    { workerIndex: 1, batch: ['b', 'd'] },
  ]);

  // Fewer items than workers only invokes populated workers
  const singleSeen = [];
  await runWorkerShardedBatch(
    ['only'],
    async (batch, workerIndex) => {
      singleSeen.push({ workerIndex, batch });
    },
    { workerCount: 4 },
  );
  assert.deepEqual(singleSeen, [{ workerIndex: 0, batch: ['only'] }]);

  // Empty list invokes no workers
  let called = false;
  const emptyResults = await runWorkerShardedBatch([], async () => {
    called = true;
  });
  assert.equal(called, false);
  assert.deepEqual(emptyResults, []);

  // Invalid workerCount rejects
  await assert.rejects(
    () => runWorkerShardedBatch(['a'], async () => {}, { workerCount: 0 }),
    /positive integer/,
  );
});

test('diffAndWriteBaselinePng formats diff summaries, writes diff PNGs, and backs compareAuditDirectories', async () => {
  const workDir = await mkdtemp(joinPath(tmpdir(), 'coco-audit-harness-test-'));
  const beforeDir = joinPath(workDir, 'before');
  const afterDir = joinPath(workDir, 'after');
  const diffDir = joinPath(workDir, 'diffs');

  try {
    const basePng = makeSolidPng(4, 4, [100, 100, 100, 255]);
    const changedPng = makeSolidPng(4, 4, [100, 100, 100, 255], (rgba) => {
      rgba[0] = 160; // +60 red on pixel 0
    });

    await Promise.all([
      writeFile(joinPath(workDir, 'same.png'), basePng),
      writeFile(joinPath(workDir, 'changed.png'), basePng),
    ]);

    const sameSummary = await diffAndWriteBaselinePng({
      name: 'same',
      currentBytes: basePng,
      baselineDir: workDir,
      diffDir: null,
      channelTolerance: 2,
    });
    assert.deepEqual(sameSummary, {
      changedPixels: 0,
      totalPixels: 16,
      changedRatio: 0,
      maxChannelDelta: 0,
      meanAbsoluteError: 0,
      diffFile: null,
    });

    const changedNoFile = await diffAndWriteBaselinePng({
      name: 'changed',
      currentBytes: changedPng,
      baselineBytes: basePng,
      diffDir: null,
      channelTolerance: 2,
    });
    assert.equal(changedNoFile.changedPixels, 1);
    assert.equal(changedNoFile.totalPixels, 16);
    assert.equal(changedNoFile.changedRatio, 0.0625);
    assert.equal(changedNoFile.maxChannelDelta, 60);
    assert.equal(changedNoFile.meanAbsoluteError, 1.25);
    assert.equal(changedNoFile.diffFile, null);

    // Missing baseline returns missingBaseline: true when allowMissingBaseline is enabled
    const missingSummary = await diffAndWriteBaselinePng({
      name: 'brand-new-view',
      currentBytes: changedPng,
      baselineDir: workDir,
      diffDir: null,
      channelTolerance: 2,
      allowMissingBaseline: true,
    });
    assert.equal(missingSummary.missingBaseline, true);
    assert.equal(missingSummary.changedRatio, 0);
    assert.equal(missingSummary.diffFile, null);
    await assert.rejects(
      () =>
        diffAndWriteBaselinePng({
          name: 'brand-new-view',
          currentBytes: changedPng,
          baselineDir: workDir,
          diffDir: null,
        }),
      { code: 'ENOENT' },
    );

    // compareAuditDirectories uses diffAndWriteBaselinePng and writes diff PNGs
    await Promise.all([
      mkdir(beforeDir, { recursive: true }),
      mkdir(afterDir, { recursive: true }),
    ]);
    await writeFile(joinPath(beforeDir, 'angle-a.png'), basePng);
    await writeFile(joinPath(afterDir, 'angle-a.png'), changedPng);

    const comparison = await compareAuditDirectories({
      beforeDir,
      afterDir,
      diffDir,
      channelTolerance: 2,
      maxDiffRatio: 0.05,
      angles: [{ name: 'angle-a' }],
    });
    assert.equal(comparison.passed, false);
    assert.equal(comparison.exceeded.length, 1);
    assert.equal(comparison.results['angle-a'].diffFile, 'angle-a-diff.png');
    const diffStat = await stat(joinPath(diffDir, 'angle-a-diff.png'));
    assert.ok(diffStat.size > 0);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

test('createAuditContext configures viewport, route blocking, storage preservation, and error labels', async () => {
  const newContextCalls = [];
  const initScripts = [];
  const routes = [];
  const listeners = new Map();

  const fakePage = {
    defaultTimeout: null,
    setDefaultTimeout(ms) {
      this.defaultTimeout = ms;
    },
    async route(pattern, handler) {
      routes.push({ pattern, handler });
    },
    async addInitScript(fn, arg) {
      initScripts.push({ fn, arg });
    },
    on(event, handler) {
      listeners.set(event, handler);
    },
  };
  const fakeBrowser = {
    async newContext(opts) {
      newContextCalls.push(opts);
      return {
        async newPage() {
          return fakePage;
        },
      };
    },
  };

  const errors = [];
  const { setActiveLabel } = await createAuditContext(fakeBrowser, {
    viewport: { width: 1280, height: 720 },
    scaleFactor: 0.5,
    reducedMotion: 'reduce',
    blockExternalRequests: true,
    origin: 'http://127.0.0.1:4123',
    graphicsPreset: 'medium',
    bloom: false,
    preserveExistingStorage: false,
    errors,
  });

  assert.deepEqual(newContextCalls[0], {
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 0.5,
    reducedMotion: 'reduce',
  });
  assert.equal(fakePage.defaultTimeout, 60_000);
  assert.equal(routes.length, 1);

  // Verify external request blocking
  let continued = 0;
  let aborted = 0;
  routes[0].handler({
    request: () => ({ url: () => 'http://127.0.0.1:4123/ciudad.glb' }),
    continue: () => {
      continued += 1;
    },
    abort: () => {
      aborted += 1;
    },
  });
  routes[0].handler({
    request: () => ({ url: () => 'https://example.com/tracker.js' }),
    continue: () => {
      continued += 1;
    },
    abort: () => {
      aborted += 1;
    },
  });
  assert.equal(continued, 1);
  assert.equal(aborted, 1);
  assert.deepEqual(errors, ['Blocked external request: https://example.com/tracker.js']);

  // Verify active label tagging on pageerror and console.error
  setActiveLabel('plaza-front');
  listeners.get('pageerror')(new Error('boom'));
  listeners.get('console')({ type: () => 'error', text: () => 'webgl failed' });
  listeners.get('console')({ type: () => 'log', text: () => 'ignored' });
  assert.deepEqual(errors.slice(1), [
    '[plaza-front] pageerror: boom',
    '[plaza-front] console.error: webgl failed',
  ]);

  // Verify initScript behavior for overwrite vs preserveExistingStorage
  const store = new Map([[GRAPHICS_STORAGE_KEYS.preset, 'low']]);
  const prevWindow = globalThis.window;
  globalThis.window = {
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, v),
    },
  };
  try {
    initScripts[0].fn(initScripts[0].arg);
    assert.equal(store.get(GRAPHICS_STORAGE_KEYS.preset), 'medium');
    assert.equal(store.get(GRAPHICS_STORAGE_KEYS.bloom), 'false');
    assert.equal(store.get('coco.onboardingDone'), '1');

    // Now test preserveExistingStorage: true and omitted reducedMotion
    store.set(GRAPHICS_STORAGE_KEYS.preset, 'low');
    store.delete(GRAPHICS_STORAGE_KEYS.bloom);
    await createAuditContext(fakeBrowser, {
      viewport: { width: 1280, height: 800 },
      scaleFactor: 1,
      blockExternalRequests: false,
      graphicsPreset: 'high',
      bloom: true,
      preserveExistingStorage: true,
      errors: [],
    });
    assert.equal(Object.hasOwn(newContextCalls[1], 'reducedMotion'), false);
    initScripts[1].fn(initScripts[1].arg);
    assert.equal(store.get(GRAPHICS_STORAGE_KEYS.preset), 'low');
    assert.equal(store.get(GRAPHICS_STORAGE_KEYS.bloom), 'true');

    // Verify transient HUD banners and toasts are suppressed on init and on DOM mutations
    const elements = new Map([
      ['solo-welcome-banner', { hidden: false }],
      ['event-toast', { hidden: false }],
      ['interactive-toast', { hidden: false }],
    ]);
    let observerCallback = null;
    let observedTarget = null;
    let observedOptions = null;
    const prevDocument = globalThis.document;
    const prevMutationObserver = globalThis.MutationObserver;
    globalThis.document = {
      readyState: 'complete',
      body: { nodeName: 'BODY' },
      addEventListener() {},
      getElementById: (id) => elements.get(id) ?? null,
    };
    globalThis.MutationObserver = class FakeMutationObserver {
      constructor(cb) {
        observerCallback = cb;
      }
      observe(target, opts) {
        observedTarget = target;
        observedOptions = opts;
      }
    };
    try {
      initScripts[0].fn(initScripts[0].arg);
      assert.equal(elements.get('solo-welcome-banner').hidden, true);
      assert.equal(elements.get('event-toast').hidden, true);
      assert.equal(elements.get('interactive-toast').hidden, true);
      assert.equal(observedTarget, globalThis.document.body);
      assert.deepEqual(observedOptions, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['hidden'],
      });

      // Re-showing a toast triggers the observer to hide it again
      elements.get('event-toast').hidden = false;
      elements.get('interactive-toast').hidden = false;
      observerCallback();
      assert.equal(elements.get('event-toast').hidden, true);
      assert.equal(elements.get('interactive-toast').hidden, true);
    } finally {
      if (prevDocument === undefined) {
        delete globalThis.document;
      } else {
        globalThis.document = prevDocument;
      }
      if (prevMutationObserver === undefined) {
        delete globalThis.MutationObserver;
      } else {
        globalThis.MutationObserver = prevMutationObserver;
      }
    }
  } finally {
    if (prevWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = prevWindow;
    }
  }
});

test('waitForAnimationFrames and navigateAndJoinAuditView coordinate asset waits, storage overrides, and failure screenshots', async () => {
  const workDir = await mkdtemp(joinPath(tmpdir(), 'coco-audit-nav-test-'));
  try {
    const events = [];
    const fakePage = {
      async evaluate(_fn, arg) {
        if (typeof arg === 'number') {
          events.push(`raf:${arg}`);
          return;
        }
        if (Array.isArray(arg)) {
          events.push(`storage:${arg[1]}:${arg[3]}`);
          return;
        }
        events.push(`join:${arg}`);
      },
      async waitForResponse(predicate) {
        const matchedCiudad = predicate({
          url: () => 'http://127.0.0.1:4000/ciudad.glb',
          ok: () => true,
        });
        const matchedDraco = predicate({
          url: () => 'http://127.0.0.1:4000/draco_decoder.wasm',
          ok: () => true,
        });
        events.push(`asset:${matchedCiudad ? 'ciudad' : matchedDraco ? 'draco' : 'other'}`);
      },
      async goto(url) {
        events.push(`goto:${url}`);
      },
      async waitForFunction() {
        events.push('waitForJoinReady');
      },
      locator(selector) {
        return {
          async waitFor() {
            events.push(`locator:${selector}`);
          },
        };
      },
      async waitForTimeout(ms) {
        events.push(`timeout:${ms}`);
      },
      async screenshot({ path }) {
        events.push(`screenshot:${path}`);
        if (path) {
          await writeFile(path, Buffer.from('png'));
        }
      },
    };

    await waitForAnimationFrames(fakePage, 3);
    assert.deepEqual(events, ['raf:3']);
    events.length = 0;

    await navigateAndJoinAuditView(fakePage, {
      origin: 'http://127.0.0.1:4000',
      query: '?spot=plaza-ofrenda',
      roomParam: 'room=worker-0',
      waitForAssets: true,
      visitorName: 'Auditor',
      settleMs: 250,
      settleFrames: 2,
      storageOverrides: { graphicsPreset: 'low', bloom: true },
    });

    assert.ok(events.includes('storage:low:true'));
    assert.ok(events.includes('asset:ciudad'));
    assert.ok(events.includes('asset:draco'));
    assert.ok(events.includes('goto:http://127.0.0.1:4000/?spot=plaza-ofrenda&room=worker-0'));
    assert.ok(events.includes('join:Auditor'));
    assert.ok(events.includes('locator:#hud'));
    assert.ok(events.includes('timeout:250'));
    assert.ok(events.includes('raf:2'));

    // Failure screenshot capture on navigation error
    const failingPage = {
      ...fakePage,
      async goto() {
        throw new Error('navigation failed');
      },
    };
    await assert.rejects(
      () =>
        navigateAndJoinAuditView(failingPage, {
          origin: 'http://127.0.0.1:4000',
          query: '?spot=plaza',
          failureScreenshot: { name: 'nav-failure', evidenceDir: workDir },
        }),
      /navigation failed/,
    );
    const failureShot = await readFile(joinPath(workDir, 'nav-failure.png'), 'utf8');
    assert.equal(failureShot, 'png');
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

test('captureCloseupView saves a failure screenshot in outDir and rethrows on capture errors', async () => {
  const workDir = await mkdtemp(joinPath(tmpdir(), 'coco-closeup-failure-test-'));
  const view = {
    name: 'material-paving-plaza',
    category: 'materials',
    query: '?x=-5.5&z=74&floor=0.9&yaw=0.45',
  };

  function makeFakePage({ failGoto = false, failCaptureScreenshot = false, pngBytes = null } = {}) {
    const screenshotCalls = [];
    return {
      screenshotCalls,
      isClosed: () => false,
      async goto() {
        if (failGoto) throw new Error('goto timed out');
      },
      async waitForFunction() {},
      async evaluate() {},
      locator() {
        return { async waitFor() {} };
      },
      async waitForTimeout() {},
      async screenshot(opts = {}) {
        screenshotCalls.push(opts);
        if (opts.path) {
          await writeFile(opts.path, Buffer.from('failure-png'));
          return Buffer.from('failure-png');
        }
        if (failCaptureScreenshot) {
          throw new Error('screenshot capture failed');
        }
        return pngBytes ?? makeSolidPng(4, 4, [100, 100, 100, 255]);
      },
    };
  }

  try {
    // 1. Navigation error saves exactly one failure PNG and rethrows
    const navFailPage = makeFakePage({ failGoto: true });
    await assert.rejects(
      () =>
        captureCloseupView(navFailPage, view, {
          origin: 'http://127.0.0.1:4000',
          roomParam: 'room=closeup-worker-0',
          waitForAssets: false,
          outDir: workDir,
          settleMs: 0,
          settleFrames: 0,
        }),
      /goto timed out/,
    );
    assert.equal(navFailPage.screenshotCalls.length, 1);
    const navFailurePath = joinPath(workDir, `geometry-closeups-failure-${view.name}.png`);
    assert.equal(await readFile(navFailurePath, 'utf8'), 'failure-png');
    await rm(navFailurePath);

    // 2. Post-navigation screenshot error also saves failure PNG and rethrows
    const shotFailPage = makeFakePage({ failCaptureScreenshot: true });
    await assert.rejects(
      () =>
        captureCloseupView(shotFailPage, view, {
          origin: 'http://127.0.0.1:4000',
          roomParam: 'room=closeup-worker-0',
          waitForAssets: false,
          outDir: workDir,
          settleMs: 0,
          settleFrames: 0,
        }),
      /screenshot capture failed/,
    );
    assert.equal(shotFailPage.screenshotCalls.length, 2);
    assert.equal(await readFile(navFailurePath, 'utf8'), 'failure-png');
    await rm(navFailurePath);

    // 3. Successful capture writes view PNG without writing a failure screenshot
    const okPng = makeSolidPng(4, 4, [40, 80, 120, 255], (rgba) => {
      rgba[0] = 220;
    });
    const okPage = makeFakePage({ pngBytes: okPng });
    const entry = await captureCloseupView(okPage, view, {
      origin: 'http://127.0.0.1:4000',
      roomParam: 'room=closeup-worker-0',
      waitForAssets: false,
      outDir: workDir,
      settleMs: 0,
      settleFrames: 0,
    });
    assert.equal(entry.file, `${view.name}.png`);
    assert.equal(entry.category, view.category);
    assert.equal(entry.bytes, okPng.length);
    assert.equal(okPage.screenshotCalls.length, 1);
    assert.ok((await stat(joinPath(workDir, `${view.name}.png`))).size === okPng.length);
    await assert.rejects(() => stat(navFailurePath), { code: 'ENOENT' });
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

test('validateRenderedFrame rejects invalid, solid black, solid white, and uniform gray frames while accepting textured and dark-night scenes', () => {
  // Invalid / truncated buffer
  const invalidResult = validateRenderedFrame(new Uint8Array([1, 2, 3, 4]));
  assert.equal(invalidResult.valid, false);
  assert.equal(invalidResult.metrics, null);
  assert.ok(invalidResult.reasons.some((r) => r.includes('Invalid PNG frame')));

  // Solid black frame
  const blackPng = makeSolidPng(16, 16, [0, 0, 0, 255]);
  const blackResult = validateRenderedFrame(blackPng);
  assert.equal(blackResult.valid, false);
  assert.equal(blackResult.metrics.crushedBlackRate, 1);
  assert.equal(blackResult.metrics.luminanceSpread, 0);
  assert.ok(blackResult.reasons.some((r) => r.includes('crushed black rate')));
  assert.ok(blackResult.reasons.some((r) => r.includes('luminance spread')));

  // Solid white frame
  const whitePng = makeSolidPng(16, 16, [255, 255, 255, 255]);
  const whiteResult = validateRenderedFrame(whitePng);
  assert.equal(whiteResult.valid, false);
  assert.equal(whiteResult.metrics.clippedHighlightRate, 1);
  assert.equal(whiteResult.metrics.luminanceSpread, 0);
  assert.ok(whiteResult.reasons.some((r) => r.includes('clipped highlight rate')));

  // Uniform mid-gray frame
  const grayPng = makeSolidPng(16, 16, [128, 128, 128, 255]);
  const grayResult = validateRenderedFrame(grayPng);
  assert.equal(grayResult.valid, false);
  assert.equal(grayResult.metrics.crushedBlackRate, 0);
  assert.equal(grayResult.metrics.clippedHighlightRate, 0);
  assert.equal(grayResult.metrics.luminanceSpread, 0);
  assert.ok(grayResult.reasons.some((r) => r.includes('luminance spread')));

  // Textured gradient frame passes
  const width = 16;
  const height = 16;
  const texturedRgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const off = (y * width + x) * 4;
      const v = 30 + Math.round(((x + y) / (width + height - 2)) * 180);
      texturedRgba[off] = v;
      texturedRgba[off + 1] = Math.min(255, v + 10);
      texturedRgba[off + 2] = Math.max(0, v - 10);
      texturedRgba[off + 3] = 255;
    }
  }
  const texturedResult = validateRenderedFrame(encodePngRgba(texturedRgba, width, height));
  assert.equal(texturedResult.valid, true);
  assert.deepEqual(texturedResult.reasons, []);
  assert.ok(texturedResult.metrics.luminanceSpread >= 4);

  // Dark night scene with lantern accents (low mean luminance, but real contrast and < 98% crushed black) passes
  const nightRgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const off = i * 4;
    const isLantern = i % 10 === 0;
    nightRgba[off] = isLantern ? 180 : 18;
    nightRgba[off + 1] = isLantern ? 120 : 16;
    nightRgba[off + 2] = isLantern ? 40 : 28;
    nightRgba[off + 3] = 255;
  }
  const nightResult = validateRenderedFrame(encodePngRgba(nightRgba, width, height));
  assert.equal(nightResult.valid, true);
  assert.deepEqual(nightResult.reasons, []);
  assert.ok(nightResult.metrics.meanLuminance < 40);
  assert.ok(nightResult.metrics.luminanceSpread >= 4);
});
