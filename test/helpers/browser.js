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

export function launchBrowser({
  channel = process.env.BROWSER_CHANNEL || 'chrome',
  fakeMediaDevice = false,
  noSandbox = false,
  args = [],
  ...launchOptions
} = {}) {
  const launchArgs = [
    ...(noSandbox ? ['--no-sandbox'] : []),
    ...(fakeMediaDevice ? ['--use-fake-device-for-media-stream'] : []),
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
  const effectiveJoinReadyTimeout = joinReadyTimeout ?? Math.max(28_000, readyTimeout);
  await waitForJoinReady(page, { timeout: effectiveJoinReadyTimeout });
  await page.getByLabel('Your visitor name').fill(name);
  const joinButton = page.getByRole('button', { name: 'Cross the bridge' });
  if (clickStrategy === 'dispatchEvent') {
    await joinButton.waitFor({ state: 'visible', timeout: clickTimeout ?? readyTimeout });
    await joinButton.dispatchEvent('click');
  } else {
    await joinButton.click(clickTimeout !== undefined ? { timeout: clickTimeout } : undefined);
  }
  if (readyLocator) {
    await readyLocator.waitFor({
      ...(readyState ? { state: readyState } : {}),
      timeout: readyTimeout,
    });
  }
}
