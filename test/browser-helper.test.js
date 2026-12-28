import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join as joinPath } from 'node:path';
import { test } from 'node:test';
import {
  buildChromiumLaunchArgs,
  captureFailureScreenshots,
  DEFAULT_CHROMIUM_ARGS,
  resolveBrowserChannel,
  withFailureScreenshots,
} from './helpers/browser.js';

test('resolveBrowserChannel defaults to chrome for local runs', () => {
  assert.equal(resolveBrowserChannel({ env: {} }), 'chrome');
  assert.equal(resolveBrowserChannel({ env: { CI: '' } }), 'chrome');
  assert.equal(resolveBrowserChannel({ env: { CI: 'false' } }), 'chrome');
  assert.equal(resolveBrowserChannel({ env: { CI: 'FALSE' } }), 'chrome');
  assert.equal(resolveBrowserChannel({ env: { CI: '0' } }), 'chrome');
});

test('resolveBrowserChannel returns undefined in CI for bundled Chromium', () => {
  assert.equal(resolveBrowserChannel({ env: { CI: 'true' } }), undefined);
  assert.equal(resolveBrowserChannel({ env: { CI: '1' } }), undefined);
  assert.equal(resolveBrowserChannel({ env: { CI: 'yes' } }), undefined);
});

test('resolveBrowserChannel respects BROWSER_CHANNEL env override including empty string', () => {
  assert.equal(resolveBrowserChannel({ env: { BROWSER_CHANNEL: '' } }), undefined);
  assert.equal(resolveBrowserChannel({ env: { BROWSER_CHANNEL: '   ' } }), undefined);
  assert.equal(resolveBrowserChannel({ env: { BROWSER_CHANNEL: 'msedge' } }), 'msedge');
  assert.equal(resolveBrowserChannel({ env: { CI: 'true', BROWSER_CHANNEL: 'chrome' } }), 'chrome');
  assert.equal(resolveBrowserChannel({ env: { CI: 'false', BROWSER_CHANNEL: '' } }), undefined);
});

test('resolveBrowserChannel prioritizes explicit channel argument over env', () => {
  assert.equal(
    resolveBrowserChannel({ channel: 'msedge', env: { CI: 'true', BROWSER_CHANNEL: '' } }),
    'msedge',
  );
  assert.equal(
    resolveBrowserChannel({ channel: '', env: { BROWSER_CHANNEL: 'msedge' } }),
    undefined,
  );
  assert.equal(
    resolveBrowserChannel({ channel: '   ', env: { BROWSER_CHANNEL: 'msedge' } }),
    undefined,
  );
  assert.equal(
    resolveBrowserChannel({ channel: null, env: { BROWSER_CHANNEL: 'msedge' } }),
    undefined,
  );
});

test('buildChromiumLaunchArgs enables fake media UI alongside fake media device and deduplicates', () => {
  assert.deepEqual(buildChromiumLaunchArgs(), [...DEFAULT_CHROMIUM_ARGS]);
  assert.deepEqual(
    buildChromiumLaunchArgs({
      fakeMediaDevice: true,
      noSandbox: true,
      args: ['--use-fake-ui-for-media-stream', '--mute-audio'],
    }),
    [
      '--no-sandbox',
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--mute-audio',
      ...DEFAULT_CHROMIUM_ARGS,
    ],
  );
});

test('withFailureScreenshots writes PNG screenshots to EVIDENCE_DIR on failure and rethrows original error', async (t) => {
  const rootDir = await mkdtemp(joinPath(tmpdir(), 'coco-browser-helper-'));
  t.after(() => rm(rootDir, { recursive: true, force: true }));
  const nestedEvidenceDir = joinPath(rootDir, 'nested', 'artifacts-reconnect');

  const screenshotCalls = [];
  const fakePage = {
    isClosed: () => false,
    screenshot: async (opts) => {
      screenshotCalls.push(opts);
      await writeFile(opts.path, 'fake-png-bytes');
    },
  };
  const originalError = new Error('boom: assertion failed');

  await assert.rejects(
    () =>
      withFailureScreenshots(
        fakePage,
        async () => {
          throw originalError;
        },
        { name: 'Photo Mode: entry toast check!', evidenceDir: nestedEvidenceDir },
      ),
    (err) => err === originalError,
  );

  assert.equal(screenshotCalls.length, 1);
  assert.equal(screenshotCalls[0].animations, 'disabled');
  const files = await readdir(nestedEvidenceDir);
  assert.deepEqual(files, ['photo-mode-entry-toast-check.png']);
  assert.equal(
    await readFile(joinPath(nestedEvidenceDir, 'photo-mode-entry-toast-check.png'), 'utf8'),
    'fake-png-bytes',
  );
});

test('withFailureScreenshots is a no-op when EVIDENCE_DIR is unset or when test succeeds', async (t) => {
  const rootDir = await mkdtemp(joinPath(tmpdir(), 'coco-browser-helper-noop-'));
  t.after(() => rm(rootDir, { recursive: true, force: true }));
  const evidenceDir = joinPath(rootDir, 'should-not-exist');

  let screenshotCount = 0;
  const fakePage = {
    isClosed: () => false,
    screenshot: async () => {
      screenshotCount += 1;
    },
  };
  const originalError = new Error('expected failure');

  await assert.rejects(
    () =>
      withFailureScreenshots(
        fakePage,
        async () => {
          throw originalError;
        },
        { name: 'unset-dir', evidenceDir: '' },
      ),
    (err) => err === originalError,
  );
  assert.equal(screenshotCount, 0);

  const result = await withFailureScreenshots(fakePage, async () => 'ok', {
    name: 'passing-test',
    evidenceDir,
  });
  assert.equal(result, 'ok');
  assert.equal(screenshotCount, 0);
  const entries = await readdir(rootDir);
  assert.deepEqual(entries, []);
});

test('withFailureScreenshots isolates screenshot and closed-page errors so original failure is preserved', async (t) => {
  const rootDir = await mkdtemp(joinPath(tmpdir(), 'coco-browser-helper-isolate-'));
  t.after(() => rm(rootDir, { recursive: true, force: true }));

  const closedPage = {
    isClosed: () => true,
    screenshot: async () => {
      throw new Error('should not be called on closed page');
    },
  };
  const crashedPage = {
    isClosed: () => false,
    screenshot: async () => {
      throw new Error('Target page, context or browser has been closed');
    },
  };
  const healthyPage = {
    isClosed: () => false,
    screenshot: async (opts) => {
      await writeFile(opts.path, 'ok-png');
    },
  };

  const originalError = new Error('original reconnect failure');
  await assert.rejects(
    () =>
      withFailureScreenshots(
        () => [closedPage, crashedPage, healthyPage],
        async () => {
          throw originalError;
        },
        { name: 'error isolation', evidenceDir: rootDir },
      ),
    (err) => err === originalError,
  );

  const files = await readdir(rootDir);
  assert.deepEqual(files, ['error-isolation-3.png']);

  const writtenEmpty = await captureFailureScreenshots([crashedPage], {
    name: 'only crashed',
    evidenceDir: rootDir,
  });
  assert.deepEqual(writtenEmpty, []);
});
