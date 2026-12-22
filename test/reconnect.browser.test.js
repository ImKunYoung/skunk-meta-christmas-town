import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { WebSocket } from 'ws';
import { createCityServer } from '../server/index.js';

async function startServer(port = 0) {
  const service = createCityServer();
  service.http.listen(port, '127.0.0.1');
  await once(service.http, 'listening');
  const boundPort = service.http.address().port;
  return {
    service,
    port: boundPort,
    origin: `http://127.0.0.1:${boundPort}`,
  };
}

async function stopServer(server) {
  if (!server?.service?.http.listening) return;
  const closing = server.service.stop();
  server.service.http.closeAllConnections();
  await closing;
}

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

async function joinVisitor(page, origin, name) {
  await page.addInitScript(() => {
    const origRAF = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb) => window.setTimeout(() => origRAF(cb), 350);
  });
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !document.querySelector('#join-button').disabled, null, {
    timeout: 30_000,
  });
  await page.getByLabel('Your visitor name').fill(name);
  await clickFast(page.getByRole('button', { name: 'Cross the bridge' }));
  await page.locator('#hud').waitFor({ state: 'visible', timeout: 20_000 });
}

test('desktop auto-reconnect preserves HUD, chat, roster accuracy, voice pause/rebind, offline retry, and Leave teardown', {
  timeout: 180_000,
}, async (t) => {
  let server = await startServer(0);
  t.after(() => stopServer(server));

  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || 'chrome',
    args: [
      '--no-sandbox',
      '--use-fake-device-for-media-stream',
      '--enable-unsafe-swiftshader',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
    ],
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

  await joinVisitor(pageA, server.origin, 'Sol');
  const luna = await connectWsVisitor(server.origin, 'Luna');
  await pageA.waitForFunction(
    () => document.querySelector('#presence-count').textContent === '2',
    null,
    { timeout: 10_000 },
  );

  // Send chat before disconnect
  await pageA.getByRole('textbox', { name: 'Message' }).fill('Hola from before the blip!');
  await clickFast(pageA.getByRole('button', { name: 'Send message' }));
  await pageA
    .locator('#chat-log li')
    .filter({ hasText: 'Hola from before the blip!' })
    .waitFor({ timeout: 15_000 });

  // Enable mic to verify pause on disconnect and rebind on reconnect
  const micA = pageA.getByRole('button', { name: /^Mic/ });
  await clickFast(micA);
  await pageA.getByRole('button', { name: 'Mic on', pressed: true }).waitFor({ timeout: 30_000 });

  // Close remote visitor Luna cleanly before server stop
  luna.ws.close();

  // Simulate unexpected disconnect
  const port = server.port;
  await stopServer(server);

  const bannerA = pageA.locator('#connection-banner');
  await bannerA.waitFor({ state: 'visible', timeout: 10_000 });
  assert.equal(await bannerA.getAttribute('role'), 'status');
  assert.equal(await bannerA.getAttribute('aria-live'), 'polite');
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
  server = await startServer(port);
  const mateo = await connectWsVisitor(server.origin, 'Mateo');
  t.after(() => mateo.ws.close());

  await pageA.waitForFunction(
    () => document.querySelector('#connection-banner')?.dataset.state === 'reconnected',
    null,
    { timeout: 20_000 },
  );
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
    { timeout: 10_000 },
  );
  const rosterText = await pageA.locator('#roster').textContent();
  assert.match(rosterText, /Sol/);
  assert.match(rosterText, /Mateo/);
  assert.doesNotMatch(rosterText, /Luna/);

  // Banner auto-dismisses
  await bannerA.waitFor({ state: 'hidden', timeout: 10_000 });

  // Draft chat sends cleanly on rebound connection
  await clickFast(pageA.getByRole('button', { name: 'Send message' }));
  await pageA
    .locator('#chat-log li')
    .filter({ hasText: 'Draft while offline' })
    .waitFor({ timeout: 15_000 });

  // Voice rebinds cleanly
  await clickFast(micA);
  await pageA.getByRole('button', { name: 'Mic on', pressed: true }).waitFor({ timeout: 15_000 });
  await clickFast(micA);
  assert.equal(await micA.getAttribute('aria-pressed'), 'false');

  // Exhaust retries -> offline state -> manual Retry now succeeds
  mateo.ws.close();
  await stopServer(server);
  await bannerA.waitFor({ state: 'visible', timeout: 15_000 });
  const retryBtn = pageA.getByRole('button', { name: 'Retry now' });
  for (let i = 0; i < 6; i++) {
    await pageA.waitForFunction(
      () => {
        const b = document.querySelector('#connection-banner');
        const btn = document.querySelector('#retry-connect');
        return b?.dataset.state === 'offline' || (btn && !btn.disabled);
      },
      null,
      { timeout: 20_000 },
    );
    if ((await bannerA.getAttribute('data-state')) === 'offline') break;
    await clickFast(retryBtn);
  }
  await pageA.waitForFunction(
    () => document.querySelector('#connection-banner')?.dataset.state === 'offline',
    null,
    { timeout: 20_000 },
  );

  if (process.env.CAPTURE_SCREENSHOTS) {
    await pageA.screenshot({ path: '/tmp/reconnect-desktop-offline.png' });
  }

  // Bring server back and click Retry now
  server = await startServer(port);
  await clickFast(retryBtn);
  await pageA.waitForFunction(
    () => document.querySelector('#connection-banner')?.dataset.state === 'reconnected',
    null,
    { timeout: 20_000 },
  );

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
  let server = await startServer(0);
  t.after(() => stopServer(server));

  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || 'chrome',
    args: [
      '--no-sandbox',
      '--enable-unsafe-swiftshader',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
    ],
  });
  t.after(() => browser.close());

  const contextMobile = await browser.newContext({
    viewport: { width: 390, height: 744 },
    hasTouch: true,
    isMobile: true,
  });
  const pageMobile = await contextMobile.newPage();
  const errorsMobile = [];
  pageMobile.on('pageerror', (err) => errorsMobile.push(err.message));

  await joinVisitor(pageMobile, server.origin, 'Mar');
  // Open chat explicitly to confirm visibility is preserved across reconnect
  await clickFast(pageMobile.getByRole('button', { name: 'Show chat' }));
  assert.equal(await pageMobile.locator('#chat-body').isVisible(), true);

  const port = server.port;
  await stopServer(server);
  const bannerMobile = pageMobile.locator('#connection-banner');
  await bannerMobile.waitFor({ state: 'visible', timeout: 10_000 });

  if (process.env.CAPTURE_SCREENSHOTS) {
    await pageMobile.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    await pageMobile.screenshot({ path: '/tmp/reconnect-mobile-reconnecting.png' });
  }

  server = await startServer(port);
  await pageMobile.waitForFunction(
    () => document.querySelector('#connection-banner')?.dataset.state === 'reconnected',
    null,
    { timeout: 20_000 },
  );
  assert.equal(
    await pageMobile.locator('#chat-body').isVisible(),
    true,
    'Mobile chat visibility should stay open',
  );

  // Stop server again and test Return to arrival button
  await stopServer(server);
  await bannerMobile.waitFor({ state: 'visible', timeout: 15_000 });
  await clickFast(pageMobile.getByRole('button', { name: 'Return to arrival' }));
  await pageMobile.locator('#arrival').waitFor({ state: 'visible', timeout: 10_000 });
  assert.equal(await pageMobile.locator('#hud').isVisible(), false);
  assert.deepEqual(errorsMobile, []);
  await contextMobile.close();
});

test('reconnect restores transit ETA visibility when ETA text matches pre-disconnect value', {
  timeout: 90_000,
}, async (t) => {
  let server = await startServer(0);
  t.after(() => stopServer(server));

  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || 'chrome',
    args: [
      '--no-sandbox',
      '--enable-unsafe-swiftshader',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
    ],
  });
  t.after(() => browser.close());

  const context = await browser.newContext({
    viewport: { width: 1280, height: 760 },
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  // Position visitor at Estación Central trolley platform on every welcome packet
  await page.routeWebSocket(/\/room$/, (ws) => {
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

  await joinVisitor(page, server.origin, 'Elena');

  const transitEta = page.locator('#transit-eta');
  await transitEta.waitFor({ state: 'visible', timeout: 20_000 });
  // Pause motion so the transit ETA text stays identical across reconnect
  await clickFast(page.getByRole('button', { name: 'Pause motion' }));
  const etaBefore = (await transitEta.textContent()).trim();
  assert.ok(etaBefore.length > 0, 'Expected non-empty transit ETA before disconnect');

  const port = server.port;
  await stopServer(server);
  await page.locator('#connection-banner').waitFor({ state: 'visible', timeout: 10_000 });

  server = await startServer(port);
  await page.waitForFunction(
    () => document.querySelector('#connection-banner')?.dataset.state === 'reconnected',
    null,
    { timeout: 20_000 },
  );

  await transitEta.waitFor({ state: 'visible', timeout: 10_000 });
  assert.equal((await transitEta.textContent()).trim(), etaBefore);

  if (process.env.CAPTURE_SCREENSHOTS) {
    await page.screenshot({ path: '/tmp/reconnect-transit-eta.png' });
  }

  assert.deepEqual(errors, []);
  await context.close();
});
