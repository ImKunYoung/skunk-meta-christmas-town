import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { join as joinPath } from 'node:path';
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

function isCiEnv(ci) {
  if (typeof ci === 'boolean') return ci;
  if (ci == null) return false;
  const normalized = String(ci).trim().toLowerCase();
  return normalized !== '' && normalized !== 'false' && normalized !== '0';
}

export function resolveBrowserChannel({ channel, env = process.env } = {}) {
  if (channel !== undefined) {
    if (channel === null) return undefined;
    const trimmed = String(channel).trim();
    return trimmed === '' ? undefined : trimmed;
  }
  if (env && Object.hasOwn(env, 'BROWSER_CHANNEL') && env.BROWSER_CHANNEL !== undefined) {
    const envChannel = String(env.BROWSER_CHANNEL).trim();
    return envChannel === '' ? undefined : envChannel;
  }
  if (isCiEnv(env?.CI)) {
    return undefined;
  }
  return 'chrome';
}

export function buildChromiumLaunchArgs({
  fakeMediaDevice = false,
  noSandbox = false,
  args = [],
} = {}) {
  const launchArgs = [
    ...(noSandbox ? ['--no-sandbox'] : []),
    ...(fakeMediaDevice
      ? ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
      : []),
    ...args,
    ...DEFAULT_CHROMIUM_ARGS,
  ];
  return Array.from(new Set(launchArgs));
}

export function launchBrowser({
  channel,
  fakeMediaDevice = false,
  noSandbox = false,
  args = [],
  ...launchOptions
} = {}) {
  const resolvedChannel = resolveBrowserChannel({ channel });
  const launchArgs = buildChromiumLaunchArgs({ fakeMediaDevice, noSandbox, args });
  return chromium.launch({
    ...launchOptions,
    ...(resolvedChannel !== undefined ? { channel: resolvedChannel } : {}),
    args: launchArgs,
  });
}

export function waitForJoinReady(page, { timeout = 90_000, polling = 100 } = {}) {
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
    timeout: joinReadyTimeout ?? Math.max(90_000, readyTimeout),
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

function sanitizeScreenshotName(name) {
  const sanitized = String(name || 'failure')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120)
    .replace(/-+$/, '');
  return sanitized || 'failure';
}

export async function captureFailureScreenshots(
  pages,
  { name = 'failure', evidenceDir = process.env.EVIDENCE_DIR, screenshotOptions } = {},
) {
  const dir = typeof evidenceDir === 'string' ? evidenceDir.trim() : '';
  if (!dir) return [];
  const pageList = (Array.isArray(pages) ? pages : [pages]).filter(Boolean);
  if (pageList.length === 0) return [];

  try {
    await mkdir(dir, { recursive: true });
  } catch {
    return [];
  }

  const baseName = sanitizeScreenshotName(name);
  const written = [];
  for (let i = 0; i < pageList.length; i += 1) {
    const page = pageList[i];
    if (typeof page?.screenshot !== 'function') continue;
    if (typeof page.isClosed === 'function' && page.isClosed()) continue;
    const suffix = pageList.length > 1 ? `-${i + 1}` : '';
    const filePath = joinPath(dir, `${baseName}${suffix}.png`);
    try {
      await page.screenshot({
        path: filePath,
        animations: 'disabled',
        timeout: 15_000,
        ...screenshotOptions,
      });
      written.push(filePath);
    } catch {
      // Never mask the original test failure if the page is closed or crashed.
    }
  }
  return written;
}

export async function withFailureScreenshots(
  pagesOrGetter,
  fn,
  { name = 'failure', evidenceDir = process.env.EVIDENCE_DIR, screenshotOptions } = {},
) {
  try {
    return await fn();
  } catch (error) {
    let pages = [];
    try {
      pages = typeof pagesOrGetter === 'function' ? pagesOrGetter() : pagesOrGetter;
    } catch {
      pages = [];
    }
    await captureFailureScreenshots(pages, { name, evidenceDir, screenshotOptions });
    throw error;
  }
}
