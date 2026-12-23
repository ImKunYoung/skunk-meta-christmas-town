import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildChromiumLaunchArgs,
  DEFAULT_CHROMIUM_ARGS,
  resolveBrowserChannel,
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
