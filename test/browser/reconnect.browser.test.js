import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { WebSocket } from 'ws';
import { joinVisitor, launchBrowser, startCityServer } from '../helpers/browser.js';

async function connectWsVisitor(origin, name) {
  const ws = new WebSocket(origin.replace('http:', 'ws:') + '/room', { origin });
  await once(ws, 'open');
  ws.send(JSON.stringify({ type: 'join', name }));
  const welcome = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for welcome')), 5_000);
    const onMessage = (data, binary) => {
      if (binary) return;
      const msg = JSON.parse(data.toString());
      if (msg.type === 'welcome') {
        clearTimeout(timer);
        ws.off('message', onMessage);
        resolve(msg);
      }
    };
    ws.on('message', onMessage);
  });
  return { ws, welcome };
}

async function clickFast(locator) {
  await locator.waitFor({ state: 'visible', timeout: 20_000 });
  await locator.dispatchEvent('click');
}

async function waitForBannerVisible(page, timeout = 15_000) {
  await page.waitForFunction(
    () => {
      const banner = document.querySelector('#connection-banner');
      return Boolean(banner && !banner.hidden);
    },
    null,
    { polling: 100, timeout },
  );
}

async function waitForBannerHidden(page, timeout = 15_000) {
  await page.waitForFunction(
    () => {
      const banner = document.querySelector('#connection-banner');
      return Boolean(banner?.hidden);
    },
    null,
    { polling: 100, timeout },
  );
}

async function waitForBannerState(page, state, timeout = 20_000) {
  await page.waitForFunction(
    (expected) => document.querySelector('#connection-banner')?.dataset.state === expected,
    state,
    { polling: 100, timeout },
  );
}

async function throttleAnimationFrames(page, { controllable = false } = {}) {
  await page.addInitScript((enableControl) => {
    const origRAF = window.requestAnimationFrame.bind(window);
    let paused = false;
    let stepBudget = 0;
    const pending = [];
    const flush = () => {
      while (pending.length > 0 && (!paused || stepBudget > 0)) {
        const cb = pending.shift();
        if (paused) stepBudget -= 1;
        origRAF((ts) => {
          cb(ts);
        });
      }
    };
    if (enableControl) {
      window.__setRafPaused = (next) => {
        paused = Boolean(next);
        if (!paused) flush();
      };
      window.__stepOneRaf = () => {
        stepBudget += 1;
        flush();
      };
    }
    window.requestAnimationFrame = (cb) => {
      if (paused) {
        pending.push(cb);
        flush();
        return 0;
      }
      return window.setTimeout(() => {
        if (paused) {
          pending.push(cb);
          flush();
          return;
        }
        origRAF((ts) => {
          if (paused) {
            pending.push(cb);
            flush();
            return;
          }
          cb(ts);
        });
      }, 350);
    };
  }, controllable);
}

test('desktop auto-reconnect preserves HUD, chat, roster accuracy, voice pause/rebind, offline retry, and Leave teardown', {
  timeout: 180_000,
}, async (t) => {
  let server = await startCityServer();
  t.after(() => server.stop());

  const browser = await launchBrowser({
    noSandbox: true,
    fakeMediaDevice: true,
  });
  t.after(() => browser.close());

  // --- Part 1: Desktop session ---
  const contextA = await browser.newContext({
    viewport: { width: 1280, height: 760 },
    permissions: ['microphone'],
  });
  const pageA = await contextA.newPage();
  const errorsA = [];
  pageA.on('pageerror', (err) => errorsA.push(err.message));

  await throttleAnimationFrames(pageA);
  await joinVisitor(pageA, {
    origin: server.origin,
    name: 'Sol',
    gotoOptions: { waitUntil: 'domcontentloaded' },
    joinReadyTimeout: 30_000,
    clickStrategy: 'dispatchEvent',
    clickTimeout: 20_000,
    readyTimeout: 20_000,
  });
  const luna = await connectWsVisitor(server.origin, 'Luna');
  await pageA.waitForFunction(
    () => document.querySelector('#presence-count').textContent === '2',
    null,
    { polling: 100, timeout: 15_000 },
  );

  // Send chat before disconnect
  await pageA.getByRole('textbox', { name: 'Message' }).fill('Hola from before the blip!');
  await clickFast(pageA.getByRole('button', { name: 'Send message' }));
  await pageA
    .locator('#chat-log li')
    .filter({ hasText: 'Hola from before the blip!' })
    .waitFor({ timeout: 15_000 });

  // Enable mic to verify pause on disconnect and rebind on reconnect
  const micA = pageA.getByRole('button', { name: 'Mic', exact: true });
  await clickFast(micA);
  await pageA
    .getByRole('button', { name: 'Mic', exact: true, pressed: true })
    .waitFor({ timeout: 30_000 });

  // Close remote visitor Luna cleanly before server stop
  luna.ws.close();

  // Simulate unexpected disconnect
  const port = server.port;
  await server.stop();

  const bannerA = pageA.locator('#connection-banner');
  await waitForBannerVisible(pageA, 20_000);
  assert.equal(await bannerA.getAttribute('role'), 'region');
  assert.equal(await bannerA.getAttribute('aria-label'), 'Connection status');
  assert.equal(await bannerA.getAttribute('aria-live'), null);
  assert.equal(await pageA.locator('#hud').isVisible(), true);
  assert.equal(await pageA.locator('#arrival').isVisible(), false);
  assert.equal(
    await micA.getAttribute('aria-pressed'),
    'false',
    'Mic should pause during disconnect',
  );

  if (process.env.CAPTURE_SCREENSHOTS) {
    await pageA.screenshot({ path: '/tmp/reconnect-desktop-reconnecting.png' });
  }

  // Movement and chat input while offline do not throw errors
  await pageA.keyboard.down('KeyW');
  await pageA.waitForTimeout(150);
  await pageA.keyboard.up('KeyW');
  await pageA.getByRole('textbox', { name: 'Message' }).fill('Draft while offline');
  await clickFast(pageA.getByRole('button', { name: 'Send message' }));
  assert.equal(
    await pageA.getByRole('textbox', { name: 'Message' }).inputValue(),
    'Draft while offline',
  );

  // Restart server -> automatic reconnect succeeds
  server = await startCityServer(port);
  const mateo = await connectWsVisitor(server.origin, 'Mateo');
  t.after(() => mateo.ws.close());

  await waitForBannerState(pageA, 'reconnected', 30_000);
  assert.match(await pageA.locator('#connection-message').textContent(), /Marigold Bridge/);

  if (process.env.CAPTURE_SCREENSHOTS) {
    await pageA.screenshot({ path: '/tmp/reconnect-desktop-reconnected.png' });
  }

  // Chat preserved, roster reflects only current visitors (Sol + Mateo, NOT stale Luna)
  await pageA
    .locator('#chat-log li')
    .filter({ hasText: 'Hola from before the blip!' })
    .waitFor({ timeout: 5_000 });
  assert.equal(await pageA.locator('#location').textContent(), 'Marigold Bridge');
  await pageA.waitForFunction(
    () => document.querySelector('#presence-count').textContent === '2',
    null,
    { polling: 100, timeout: 15_000 },
  );
  const rosterText = await pageA.locator('#roster').textContent();
  assert.match(rosterText, /Sol/);
  assert.match(rosterText, /Mateo/);
  assert.doesNotMatch(rosterText, /Luna/);

  // Banner auto-dismisses
  await waitForBannerHidden(pageA, 15_000);

  // Draft chat sends cleanly on rebound connection
  await clickFast(pageA.getByRole('button', { name: 'Send message' }));
  await pageA
    .locator('#chat-log li')
    .filter({ hasText: 'Draft while offline' })
    .waitFor({ timeout: 15_000 });

  // Voice rebinds cleanly
  await clickFast(micA);
  await pageA
    .getByRole('button', { name: 'Mic', exact: true, pressed: true })
    .waitFor({ timeout: 15_000 });
  await clickFast(micA);
  assert.equal(await micA.getAttribute('aria-pressed'), 'false');

  // Exhaust retries -> offline state -> manual Retry now succeeds
  mateo.ws.close();
  await server.stop();
  await waitForBannerVisible(pageA, 15_000);
  const retryBtn = pageA.getByRole('button', { name: 'Retry now' });
  for (let i = 0; i < 6; i++) {
    await pageA.waitForFunction(
      () => {
        const b = document.querySelector('#connection-banner');
        const btn = document.querySelector('#retry-connect');
        return (
          b?.dataset.state === 'offline' ||
          (btn && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true')
        );
      },
      null,
      { polling: 100, timeout: 20_000 },
    );
    if ((await bannerA.getAttribute('data-state')) === 'offline') break;
    await clickFast(retryBtn);
  }
  await waitForBannerState(pageA, 'offline', 30_000);

  if (process.env.CAPTURE_SCREENSHOTS) {
    await pageA.screenshot({ path: '/tmp/reconnect-desktop-offline.png' });
  }

  // Bring server back and click Retry now
  server = await startCityServer(port);
  await clickFast(retryBtn);
  await waitForBannerState(pageA, 'reconnected', 30_000);
  // Clicking Leave cancels reconnect / resets to arrival
  await clickFast(pageA.getByRole('button', { name: 'Leave' }));
  await pageA.locator('#arrival').waitFor({ state: 'visible', timeout: 10_000 });
  assert.equal(await pageA.locator('#hud').isVisible(), false);
  assert.equal(await pageA.locator('#chat-log li').count(), 0);
  assert.deepEqual(errorsA, []);
  await contextA.close();
});

test('mobile auto-reconnect keeps banner readable, preserves chat visibility, and Return to arrival resets cleanly', {
  timeout: 90_000,
}, async (t) => {
  let server = await startCityServer();
  t.after(() => server.stop());

  const browser = await launchBrowser({ noSandbox: true });
  t.after(() => browser.close());

  const contextMobile = await browser.newContext({
    viewport: { width: 390, height: 744 },
    hasTouch: true,
    isMobile: true,
  });
  const pageMobile = await contextMobile.newPage();
  const errorsMobile = [];
  pageMobile.on('pageerror', (err) => errorsMobile.push(err.message));

  await throttleAnimationFrames(pageMobile);
  await joinVisitor(pageMobile, {
    origin: server.origin,
    name: 'Mar',
    gotoOptions: { waitUntil: 'domcontentloaded' },
    joinReadyTimeout: 30_000,
    clickStrategy: 'dispatchEvent',
    clickTimeout: 20_000,
    readyTimeout: 20_000,
  });
  // Open chat explicitly to confirm visibility is preserved across reconnect
  await clickFast(pageMobile.getByRole('button', { name: 'Show chat' }));
  assert.equal(await pageMobile.locator('#chat-body').isVisible(), true);

  const port = server.port;
  await server.stop();
  await waitForBannerVisible(pageMobile, 15_000);

  if (process.env.CAPTURE_SCREENSHOTS) {
    await pageMobile.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    await pageMobile.screenshot({ path: '/tmp/reconnect-mobile-reconnecting.png' });
  }

  server = await startCityServer(port);
  await waitForBannerState(pageMobile, 'reconnected', 30_000);
  assert.equal(
    await pageMobile.locator('#chat-body').isVisible(),
    true,
    'Mobile chat visibility should stay open',
  );

  // Stop server again and test Return to arrival button
  await server.stop();
  await waitForBannerVisible(pageMobile, 15_000);
  await clickFast(pageMobile.getByRole('button', { name: 'Return to arrival' }));
  await pageMobile.locator('#arrival').waitFor({ state: 'visible', timeout: 10_000 });
  assert.equal(await pageMobile.locator('#hud').isVisible(), false);
  assert.deepEqual(errorsMobile, []);
  await contextMobile.close();
});

test('reconnect restores transit ETA visibility when ETA text matches pre-disconnect value', {
  timeout: 90_000,
}, async (t) => {
  let server = await startCityServer();
  t.after(() => server.stop());

  const browser = await launchBrowser({ noSandbox: true });
  t.after(() => browser.close());

  const context = await browser.newContext({
    viewport: { width: 1280, height: 760 },
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  // Position visitor at Estación Central trolley platform on every welcome packet
  await page.routeWebSocket(/\/room(?:\?.*)?$/, (ws) => {
    const serverWs = ws.connectToServer();
    serverWs.onMessage((message) => {
      if (typeof message === 'string') {
        const packet = JSON.parse(message);
        if (packet.type === 'welcome' && packet.self) {
          packet.self.x = 114.5;
          packet.self.north = 122;
          packet.self.floor = 2.7;
          ws.send(JSON.stringify(packet));
          return;
        }
      }
      ws.send(message);
    });
  });

  await throttleAnimationFrames(page, { controllable: true });
  await joinVisitor(page, {
    origin: server.origin,
    name: 'Elena',
    gotoOptions: { waitUntil: 'domcontentloaded' },
    joinReadyTimeout: 30_000,
    clickStrategy: 'dispatchEvent',
    clickTimeout: 20_000,
    readyTimeout: 20_000,
  });

  const transitEta = page.locator('#transit-eta');
  await transitEta.waitFor({ state: 'visible', timeout: 30_000 });
  // Freeze simulation frames atomically with reading the ETA so the trolley cannot dock or
  // tick into a different 1-second bucket while the server stops and restarts.
  const etaBefore = await page.evaluate(() => {
    window.__setRafPaused(true);
    return document.querySelector('#transit-eta')?.textContent?.trim() ?? '';
  });
  assert.ok(etaBefore.length > 0, 'Expected non-empty transit ETA before disconnect');

  const port = server.port;
  await server.stop();
  await waitForBannerVisible(page, 20_000);

  server = await startCityServer(port);
  await waitForBannerState(page, 'reconnected', 30_000);

  // Step a single animation frame so checkInteractions() runs with the exact pre-disconnect
  // transit state and verifies #transit-eta becomes visible again despite identical ETA text.
  await page.evaluate(() => window.__stepOneRaf());
  const etaAfter = await page.waitForFunction(
    () => {
      const el = document.querySelector('#transit-eta');
      if (!el || el.hidden) return false;
      return el.textContent?.trim() ?? '';
    },
    null,
    { polling: 100, timeout: 10_000 },
  );
  assert.equal(await etaAfter.jsonValue(), etaBefore);

  await page.evaluate(() => window.__setRafPaused(false));
  if (process.env.CAPTURE_SCREENSHOTS) {
    await page.screenshot({ path: '/tmp/reconnect-transit-eta.png' });
  }

  assert.deepEqual(errors, []);
  await context.close();
});
