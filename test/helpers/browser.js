import { once } from 'node:events';
import { chromium } from 'playwright-core';
import { createCityServer } from '../../server/index.js';

export const DEFAULT_CHROMIUM_ARGS = Object.freeze([
  '--enable-unsafe-swiftshader',
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows',
]);

export async function startCityServer(port = 0, { publicOrigin = null, serverOptions } = {}) {
  const service = createCityServer(publicOrigin, serverOptions);
  service.http.listen(port, '127.0.0.1');
  await once(service.http, 'listening');
  const boundPort = service.http.address().port;
  let stopPromise = null;
  const stop = () => {
    if (stopPromise) return stopPromise;
    if (!service.http.listening) return Promise.resolve();
    const closing = service.stop();
    service.http.closeAllConnections();
    stopPromise = closing;
    return stopPromise;
  };
  return {
    service,
    port: boundPort,
    origin: `http://127.0.0.1:${boundPort}`,
    stop,
  };
}

function resolveBrowserChannel() {
  if (process.env.BROWSER_CHANNEL !== undefined) {
    return process.env.BROWSER_CHANNEL || undefined;
  }
  return process.env.CI ? undefined : 'chrome';
}

export function launchBrowser({
  channel = resolveBrowserChannel(),
  fakeMediaDevice = false,
  noSandbox = false,
  args = [],
  ...launchOptions
} = {}) {
  const launchArgs = [
    ...(noSandbox ? ['--no-sandbox'] : []),
    ...(fakeMediaDevice
      ? ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
      : []),
    ...args,
    ...DEFAULT_CHROMIUM_ARGS,
  ];
  return chromium.launch({
    ...launchOptions,
    channel,
    args: launchArgs,
  });
}

export function waitForJoinReady(page, { timeout = 28_000, polling = 130 } = {}) {
  return page.waitForFunction(() => !document.querySelector('#join-button')?.disabled, null, {
    timeout,
    polling,
  });
}

export async function joinVisitor(
  page,
  {
    name,
    origin,
    gotoOptions,
    joinReadyTimeout,
    clickStrategy = 'click',
    clickTimeout,
    readyLocator = page.locator('#hud'),
    readyState = 'visible',
    readyTimeout = 20_000,
  },
) {
  if (origin !== undefined) {
    await page.goto(origin, gotoOptions);
  }
  await waitForJoinReady(page, {
    timeout: joinReadyTimeout ?? Math.max(28_000, readyTimeout),
  });
  if (clickStrategy === 'dispatchEvent') {
    await page.evaluate((value) => {
      const input = document.querySelector('#visitor-name');
      const button = document.querySelector('#join-button');
      if (!input || !button) throw new Error('Join form controls not found');
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      button.click();
    }, name);
  } else {
    await page
      .getByLabel('Your visitor name')
      .fill(name, clickTimeout !== undefined ? { timeout: clickTimeout } : undefined);
    await page
      .getByRole('button', { name: 'Cross the bridge' })
      .click(clickTimeout !== undefined ? { timeout: clickTimeout } : undefined);
  }
  if (readyLocator) {
    await readyLocator.waitFor({
      ...(readyState ? { state: readyState } : {}),
      timeout: readyTimeout,
    });
  }
}
