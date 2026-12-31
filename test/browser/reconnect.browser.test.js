import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { WebSocket } from 'ws';
import {
  joinVisitor,
  launchBrowser,
  startCityServer,
  withFailureScreenshots,
} from '../helpers/browser.js';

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
    let lastDeliveredTs = 0;
    const pending = [];
    const stepWaiters = [];
    const flush = () => {
      while (pending.length > 0 && (!paused || stepBudget > 0)) {
        const isStepped = paused;
        if (isStepped) stepBudget -= 1;
        const batch = pending.splice(0, pending.length);
        const waiter = isStepped ? stepWaiters.shift() : null;
        origRAF((ts) => {
          const minTs = isStepped ? lastDeliveredTs + 160 : lastDeliveredTs;
          const deliveredTs = Math.max(ts, minTs);
          lastDeliveredTs = deliveredTs;
          try {
            for (const cb of batch) {
              cb(deliveredTs);
            }
          } finally {
            waiter?.();
          }
        });
      }
    };
    if (enableControl) {
      window.__setRafPaused = (next) => {
        paused = Boolean(next);
        if (!paused) {
          stepBudget = 0;
          flush();
          while (stepWaiters.length > 0) {
            stepWaiters.shift()();
          }
        }
      };
      window.__stepOneRaf = () =>
        new Promise((resolve) => {
          if (!paused) {
            origRAF(() => resolve());
            return;
          }
          stepBudget += 1;
          stepWaiters.push(resolve);
          flush();
        });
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
          const deliveredTs = Math.max(ts, lastDeliveredTs);
          lastDeliveredTs = deliveredTs;
          cb(deliveredTs);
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
    deviceScaleFactor: 0.25,
    permissions: ['microphone'],
  });
  const pageA = await contextA.newPage();
  const errorsA = [];
  pageA.on('pageerror', (err) => errorsA.push(err.message));

  await withFailureScreenshots(
    pageA,
    async () => {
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
      // The Send button stays enabled offline and queues the draft for delivery on reconnect.
      await clickFast(pageA.getByRole('button', { name: 'Send message (queues offline)' }));
      await pageA.waitForFunction(
        () => (document.querySelector('#chat-status')?.textContent ?? '').includes('(1/5)'),
        null,
        { polling: 100, timeout: 10_000 },
      );
      assert.equal(
        await pageA.getByRole('textbox', { name: 'Message' }).inputValue(),
        '',
        'offline Send queues the draft and clears the chat input',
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
      // Closed-drawer roster rows flush lazily when the presence drawer opens after reconnect.
      await pageA.evaluate(() => {
        document.querySelector('#hud-room-switcher').open = true;
      });
      await pageA.waitForFunction(
        () => {
          const text = document.querySelector('#roster')?.textContent ?? '';
          return text.includes('Sol') && text.includes('Mateo') && !text.includes('Luna');
        },
        null,
        { polling: 100, timeout: 15_000 },
      );
      const rosterText = await pageA.locator('#roster').textContent();
      assert.match(rosterText, /Sol/);
      assert.match(rosterText, /Mateo/);
      assert.doesNotMatch(rosterText, /Luna/);
      await pageA.evaluate(() => {
        document.querySelector('#hud-room-switcher').open = false;
      });

      // Banner auto-dismisses
      await waitForBannerHidden(pageA, 15_000);

      // Draft chat queued offline flushes to the chat log on the rebound connection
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
    },
    { name: t.name },
  );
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

  await withFailureScreenshots(
    pageMobile,
    async () => {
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
          () =>
            new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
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
    },
    { name: t.name },
  );
});

test('reconnect restores transit ETA visibility when ETA text matches pre-disconnect value', {
  timeout: 120_000,
}, async (t) => {
  let server = await startCityServer();
  t.after(() => server.stop());

  const browser = await launchBrowser({ noSandbox: true });
  t.after(() => browser.close());

  const context = await browser.newContext({
    viewport: { width: 1280, height: 760 },
    deviceScaleFactor: 0.25,
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await withFailureScreenshots(
    page,
    async () => {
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
      // Freeze simulation frames and step until #transit-eta decrements into a fresh >=2s bucket.
      // Because checkInteractions() runs before world.frame() (clamped to MAX_FRAME_STEP_SECONDS =
      // 0.21s), pausing immediately after a decrement leaves at least 0.58s before the next second
      // boundary so stepping one frame after reconnect always renders the exact pre-disconnect ETA.
      const etaBefore = await page.evaluate(async () => {
        const readEta = () => {
          const el = document.querySelector('#transit-eta');
          if (!el || el.hidden) return { text: '', seconds: null };
          const text = el.textContent?.trim() ?? '';
          const match = text.match(/(\d+)s\b/);
          return { text, seconds: match ? Number(match[1]) : null };
        };

        window.__setRafPaused(true);
        let prevSeconds = readEta().seconds;
        const maxSteps = 200;
        for (let step = 0; step < maxSteps; step += 1) {
          await window.__stepOneRaf();
          const current = readEta();
          if (
            current.seconds !== null &&
            prevSeconds !== null &&
            current.seconds < prevSeconds &&
            current.seconds >= 2
          ) {
            return current.text;
          }
          prevSeconds = current.seconds;
        }
        throw new Error(
          `Transit ETA did not enter a fresh >=2s bucket within ${maxSteps} stepped frames (last: ${JSON.stringify(readEta())})`,
        );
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
    },
    { name: t.name },
  );
});

test('room switch and reconnect resync voice halo, close @ mention popover, and preserve Photo Mode zoom', {
  timeout: 120_000,
}, async (t) => {
  let server = await startCityServer();
  t.after(() => server.stop());

  const browser = await launchBrowser({
    noSandbox: true,
    fakeMediaDevice: true,
  });
  t.after(() => browser.close());

  const context = await browser.newContext({
    viewport: { width: 1280, height: 760 },
    deviceScaleFactor: 0.25,
    reducedMotion: 'reduce',
    permissions: ['microphone'],
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await withFailureScreenshots(
    page,
    async () => {
      await throttleAnimationFrames(page);
      await joinVisitor(page, {
        origin: server.origin,
        name: 'Elena',
        gotoOptions: { waitUntil: 'domcontentloaded' },
        joinReadyTimeout: 60_000,
        clickStrategy: 'dispatchEvent',
        clickTimeout: 20_000,
        readyTimeout: 30_000,
      });

      // Connect a peer in the initial room so @ mention suggestions populate.
      const peer = await connectWsVisitor(server.origin, 'Mateo');
      t.after(() => peer.ws.close());

      // Wait for Mateo to appear in the roster (open the drawer so closed-drawer rows flush).
      await page.evaluate(() => {
        document.querySelector('#hud-room-switcher').open = true;
      });
      await page.waitForFunction(
        () => Boolean(document.querySelector('#roster')?.textContent?.includes('Mateo')),
        null,
        { polling: 100, timeout: 15_000 },
      );
      await page.evaluate(() => {
        document.querySelector('#hud-room-switcher').open = false;
      });

      // Enable microphone and confirm the 3D voice-range halo is visible.
      const micToggle = page.locator('#mic-toggle');
      if ((await micToggle.getAttribute('aria-pressed')) !== 'true') {
        await clickFast(micToggle);
      }
      await page.waitForFunction(
        () =>
          document.querySelector('#mic-toggle')?.getAttribute('aria-pressed') === 'true' &&
          document.querySelector('#world')?.__renderInfo?.()?.voiceRangeHalo?.visible === true,
        null,
        { polling: 100, timeout: 30_000 },
      );

      // Type an @ mention in chat so the mention popover opens with ARIA state.
      await page.evaluate(() => {
        const input = document.querySelector('#chat-input');
        input.focus();
        input.value = 'Hola @Ma';
        input.setSelectionRange(input.value.length, input.value.length);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await page.waitForFunction(
        () => {
          const pop = document.querySelector('#chat-mention-popover');
          const input = document.querySelector('#chat-input');
          return (
            Boolean(pop && !pop.hidden && pop.children.length > 0) &&
            input?.getAttribute('aria-expanded') === 'true' &&
            Boolean(input?.getAttribute('aria-activedescendant'))
          );
        },
        null,
        { polling: 100, timeout: 15_000 },
      );

      // Switch to a custom room via the HUD room switcher.
      await clickFast(page.locator('#hud-room-trigger'));
      await clickFast(page.locator('#room-presence-tab-rooms'));
      await page.locator('#hud-room-slug-input').waitFor({ state: 'visible', timeout: 15_000 });
      await page.evaluate(() => {
        const slugInput = document.querySelector('#hud-room-slug-input');
        slugInput.value = 'fiesta-resync';
        slugInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await clickFast(page.locator('#hud-room-slug-apply'));

      // Wait for room switch to complete and verify mention popover closed while draft & voice halo persist.
      await page.waitForFunction(
        () => document.querySelector('#hud-room-label')?.textContent?.includes('fiesta-resync'),
        null,
        { polling: 100, timeout: 20_000 },
      );
      await page.waitForFunction(
        () => document.querySelector('#world')?.__renderInfo?.()?.voiceRangeHalo?.visible === true,
        null,
        { polling: 100, timeout: 20_000 },
      );

      const afterSwitch = await page.evaluate(() => {
        const pop = document.querySelector('#chat-mention-popover');
        const input = document.querySelector('#chat-input');
        const mic = document.querySelector('#mic-toggle');
        return {
          popoverHidden: Boolean(pop?.hidden),
          popoverChildren: pop?.children?.length ?? -1,
          ariaExpanded: input?.getAttribute('aria-expanded'),
          ariaActiveDescendant: input?.getAttribute('aria-activedescendant'),
          draftValue: input?.value ?? '',
          micPressed: mic?.getAttribute('aria-pressed'),
          haloVisible: Boolean(
            document.querySelector('#world')?.__renderInfo?.()?.voiceRangeHalo?.visible,
          ),
        };
      });
      assert.equal(afterSwitch.popoverHidden, true, 'Mention popover must close on room switch');
      assert.equal(afterSwitch.popoverChildren, 0, 'Stale mention candidates must be cleared');
      assert.equal(afterSwitch.ariaExpanded, null, 'chatInput aria-expanded must be removed');
      assert.equal(
        afterSwitch.ariaActiveDescendant,
        null,
        'chatInput aria-activedescendant must be removed',
      );
      assert.equal(
        afterSwitch.draftValue,
        'Hola @Ma',
        'User-typed draft text must be preserved when closing mention popover',
      );
      assert.equal(afterSwitch.micPressed, 'true', 'Mic must remain active after room switch');
      assert.equal(
        afterSwitch.haloVisible,
        true,
        '3D voice-range halo must remain visible after room switch with active mic',
      );

      if (process.env.CAPTURE_SCREENSHOTS) {
        await page.screenshot({
          path: '/tmp/arrive-resync-room-switch.png',
          animations: 'disabled',
          timeout: 60_000,
        });
      }

      // Enter Photo Mode, set a custom zoom magnification (1.85x -> 40° FOV), and verify halo hides in Photo Mode.
      await clickFast(page.locator('#audio-settings > summary'));
      await clickFast(page.locator('#settings-tab-display'));
      await clickFast(page.locator('#settings-photo-toggle'));
      await page.locator('#photo-bar').waitFor({ state: 'visible', timeout: 20_000 });
      await page.evaluate(() => {
        const zoom = document.querySelector('#photo-zoom');
        zoom.value = '1.85';
        zoom.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await page.waitForFunction(
        () =>
          document.querySelector('#photo-zoom-value')?.textContent?.trim() === '1.85x' &&
          document.querySelector('#world')?.__renderInfo?.()?.voiceRangeHalo?.visible === false,
        null,
        { polling: 100, timeout: 15_000 },
      );

      // Stop and restart the server to trigger reconnect while in Photo Mode.
      const port = server.port;
      await server.stop();
      await waitForBannerVisible(page, 20_000);

      server = await startCityServer(port);
      await waitForBannerState(page, 'reconnected', 30_000);

      const afterReconnect = await page.evaluate(() => ({
        photoBarHidden: Boolean(document.querySelector('#photo-bar')?.hidden),
        zoomValue: document.querySelector('#photo-zoom')?.value ?? '',
        zoomLabel: document.querySelector('#photo-zoom-value')?.textContent?.trim() ?? '',
        haloVisible: Boolean(
          document.querySelector('#world')?.__renderInfo?.()?.voiceRangeHalo?.visible,
        ),
      }));
      assert.equal(
        afterReconnect.photoBarHidden,
        false,
        'Photo Mode must stay active across reconnect',
      );
      assert.equal(afterReconnect.zoomValue, '1.85', 'Photo zoom slider must preserve custom zoom');
      assert.equal(afterReconnect.zoomLabel, '1.85x', 'Photo zoom label must preserve custom zoom');
      assert.equal(
        afterReconnect.haloVisible,
        false,
        'Voice-range halo must stay hidden while Photo Mode is active',
      );

      if (process.env.CAPTURE_SCREENSHOTS) {
        await page.screenshot({
          path: '/tmp/arrive-resync-photo-reconnect.png',
          animations: 'disabled',
          timeout: 60_000,
        });
      }

      assert.deepEqual(errors, []);
      await context.close();
    },
    { name: t.name },
  );
});

test('offline chat outbox queues up to 5 messages with live retry countdown and flushes FIFO on reconnect', {
  timeout: 120_000,
}, async (t) => {
  let server = await startCityServer();
  t.after(() => server.stop());

  const browser = await launchBrowser({ noSandbox: true });
  t.after(() => browser.close());

  const context = await browser.newContext({
    viewport: { width: 1280, height: 760 },
    deviceScaleFactor: 0.25,
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await withFailureScreenshots(
    page,
    async () => {
      await throttleAnimationFrames(page);
      await joinVisitor(page, {
        origin: server.origin,
        name: 'Sol',
        gotoOptions: { waitUntil: 'domcontentloaded' },
        joinReadyTimeout: 30_000,
        clickStrategy: 'dispatchEvent',
        clickTimeout: 20_000,
        readyTimeout: 20_000,
      });

      const chatInput = page.getByRole('textbox', { name: 'Message' });
      const chatSubmit = page.locator('#chat-form button[type="submit"]');
      const readChatSubmitState = async () =>
        chatSubmit.evaluate((btn) => ({
          disabled: btn.disabled,
          ariaLabel: btn.getAttribute('aria-label'),
          title: btn.getAttribute('title'),
          i18nAriaLabel: btn.dataset.i18nAriaLabel ?? null,
          i18nTitle: btn.dataset.i18nTitle ?? null,
          offline: btn.dataset.offline ?? null,
        }));

      // Online baseline: Send button is enabled with standard accessible name
      const onlineSubmitState = await readChatSubmitState();
      assert.equal(onlineSubmitState.disabled, false);
      assert.equal(onlineSubmitState.ariaLabel, 'Send message');
      assert.equal(onlineSubmitState.title, 'Send message');
      assert.equal(onlineSubmitState.offline, null);

      // Disconnect server and verify waiting banner shows a live retry countdown
      const port = server.port;
      await server.stop();
      await waitForBannerVisible(page, 20_000);
      await page.waitForFunction(
        () => /\bin \d+s\b/.test(document.querySelector('#connection-message')?.textContent ?? ''),
        null,
        { polling: 100, timeout: 15_000 },
      );

      // Offline state: Send button remains enabled, updates its accessible name, and stays in Tab order
      const offlineSubmitState = await readChatSubmitState();
      assert.equal(
        offlineSubmitState.disabled,
        false,
        'chat submit button must stay enabled offline',
      );
      assert.equal(offlineSubmitState.ariaLabel, 'Send message (queues offline)');
      assert.equal(offlineSubmitState.title, 'Send message (queues offline)');
      assert.equal(offlineSubmitState.i18nAriaLabel, 'chat.queueOfflineAria');
      assert.equal(offlineSubmitState.i18nTitle, 'chat.queueOfflineAria');
      assert.equal(offlineSubmitState.offline, 'true');

      await chatInput.evaluate((el) => el.focus());
      let submitFocusedByTab = false;
      for (let step = 0; step < 4 && !submitFocusedByTab; step += 1) {
        await page.keyboard.press('Tab');
        submitFocusedByTab = await chatSubmit.evaluate((btn) => document.activeElement === btn);
      }
      assert.equal(
        submitFocusedByTab,
        true,
        'chat submit button must remain reachable via Tab while offline',
      );

      // Queue 5 messages while offline:
      // - Message 1 via real browser Enter keypress (native HTML form submission, no disabled bypass)
      // - Message 2 via accessible-name button locator + native btn.click() (no-op if disabled)
      // - Messages 3-5 & 6 (overflow) via native submit button .click()
      const submitOfflineViaEnter = async (text) => {
        await page.evaluate((msg) => {
          const input = document.querySelector('#chat-input');
          const status = document.querySelector('#chat-status');
          window.__pendingChatStatus = new Promise((resolve) => {
            const observer = new MutationObserver(() => {
              const next = status?.textContent?.trim() ?? '';
              if (next) {
                observer.disconnect();
                resolve(next);
              }
            });
            observer.observe(status, { childList: true, characterData: true, subtree: true });
            setTimeout(() => {
              observer.disconnect();
              resolve(status?.textContent?.trim() ?? '');
            }, 15_000);
          });
          input.focus();
          input.value = msg;
          input.dispatchEvent(new Event('input', { bubbles: true }));
        }, text);
        await page.keyboard.press('Enter');
        return page.evaluate(async () => {
          const statusText = await window.__pendingChatStatus;
          delete window.__pendingChatStatus;
          return {
            inputValue: document.querySelector('#chat-input')?.value ?? '',
            statusText,
          };
        });
      };

      await page
        .getByRole('button', { name: 'Send message (queues offline)' })
        .waitFor({ state: 'visible', timeout: 10_000 });

      const submitOfflineViaNativeClick = async (text) =>
        page.evaluate((msg) => {
          const input = document.querySelector('#chat-input');
          const submit = document.querySelector('#chat-form button[type="submit"]');
          const status = document.querySelector('#chat-status');
          input.focus();
          input.value = msg;
          input.dispatchEvent(new Event('input', { bubbles: true }));
          submit.click();
          return {
            inputValue: input.value,
            statusText: status?.textContent ?? '',
          };
        }, text);

      for (let i = 1; i <= 5; i += 1) {
        const result =
          i === 1
            ? await submitOfflineViaEnter(`Queued ${i}`)
            : await submitOfflineViaNativeClick(`Queued ${i}`);
        assert.equal(
          result.inputValue,
          '',
          `chatInput must clear after queuing offline message ${i}`,
        );
        assert.match(
          result.statusText,
          new RegExp(`\\(${i}/5\\)`),
          `chat status should show (${i}/5) queued count`,
        );
        if (i === 1 && process.env.CAPTURE_SCREENSHOTS) {
          await page.screenshot({
            path: '/tmp/offline-chat-queued-countdown.png',
            animations: 'disabled',
            timeout: 60_000,
          });
        }
      }

      // 6th message keeps draft in chatInput and shows queue-full notice via button click
      const overflowResult = await submitOfflineViaNativeClick('Queued 6 overflow');
      assert.equal(
        overflowResult.inputValue,
        'Queued 6 overflow',
        'draft must stay in chatInput when offline outbox is full',
      );
      assert.match(overflowResult.statusText, /full \(5 messages\)/i);

      if (process.env.CAPTURE_SCREENSHOTS) {
        await page.screenshot({
          path: '/tmp/offline-chat-outbox-and-countdown.png',
          animations: 'disabled',
          timeout: 60_000,
        });
      }

      // Restart server -> queued messages flush in FIFO order with rate-limit-safe spacing
      server = await startCityServer(port);
      const bannerState = await page.locator('#connection-banner').getAttribute('data-state');
      if (bannerState === 'offline') {
        await clickFast(page.getByRole('button', { name: 'Retry now' }));
      }
      await waitForBannerState(page, 'reconnected', 30_000);

      const reconnectedSubmitState = await readChatSubmitState();
      assert.equal(reconnectedSubmitState.disabled, false);
      assert.equal(reconnectedSubmitState.ariaLabel, 'Send message');
      assert.equal(reconnectedSubmitState.title, 'Send message');
      assert.equal(reconnectedSubmitState.i18nAriaLabel, 'chat.sendAria');
      assert.equal(reconnectedSubmitState.i18nTitle, 'chat.sendAria');
      assert.equal(reconnectedSubmitState.offline, null);

      await page
        .locator('#chat-log li')
        .filter({ hasText: 'Queued 5' })
        .waitFor({ timeout: 20_000 });

      const deliveredTexts = await page.locator('#chat-log li').allTextContents();
      const queuedIndices = [1, 2, 3, 4, 5].map((i) =>
        deliveredTexts.findIndex((entry) => entry.includes(`Queued ${i}`)),
      );
      for (let i = 0; i < queuedIndices.length; i += 1) {
        assert.ok(
          queuedIndices[i] >= 0,
          `Expected Queued ${i + 1} to be delivered after reconnect`,
        );
        if (i > 0) {
          assert.ok(
            queuedIndices[i] > queuedIndices[i - 1],
            `Expected FIFO order: Queued ${i + 1} after Queued ${i}`,
          );
        }
      }
      assert.equal(
        await chatInput.inputValue(),
        'Queued 6 overflow',
        'overflow draft should remain in chatInput after reconnect',
      );

      // Returning to arrival clears any queued offline messages so they do not leak into a new session
      await server.stop();
      await waitForBannerVisible(page, 20_000);
      await chatInput.fill('Should not send after return');
      await chatInput.press('Enter');
      assert.equal(await chatInput.inputValue(), '');

      await clickFast(page.getByRole('button', { name: 'Return to arrival' }));
      await page.locator('#arrival').waitFor({ state: 'visible', timeout: 10_000 });

      server = await startCityServer(port);
      await joinVisitor(page, {
        origin: server.origin,
        name: 'Sol',
        gotoOptions: { waitUntil: 'domcontentloaded' },
        joinReadyTimeout: 30_000,
        clickStrategy: 'dispatchEvent',
        clickTimeout: 20_000,
        readyTimeout: 20_000,
      });
      await page.waitForTimeout(1_000);
      const postReturnLog = await page.locator('#chat-log').textContent();
      assert.doesNotMatch(postReturnLog ?? '', /Should not send after return/);

      assert.deepEqual(errors, []);
      await context.close();
    },
    { name: t.name },
  );
});

test('photo mode clears pre-existing interactive toast and keeps entry toast, capture toast, and connection banner visible', async (t) => {
  let server = await startCityServer(0);
  const browser = await launchBrowser({ noSandbox: true, fakeMediaDevice: true });
  let peerWs = null;
  t.after(async () => {
    try {
      peerWs?.close();
    } catch {}
    await browser.close();
    await server?.stop().catch(() => {});
  });

  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 0.5,
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await withFailureScreenshots(
    page,
    async () => {
      await throttleAnimationFrames(page);
      await joinVisitor(page, {
        origin: server.origin,
        name: 'Clara',
        gotoOptions: { waitUntil: 'domcontentloaded' },
        joinReadyTimeout: 30_000,
        clickStrategy: 'dispatchEvent',
        clickTimeout: 20_000,
        readyTimeout: 20_000,
      });

      // Connect a peer who raises their hand to trigger a persistent interactive toast (#interactive-toast.has-action).
      const peer = await connectWsVisitor(server.origin, 'Mateo');
      peerWs = peer.ws;
      peerWs.on('error', () => {});
      peerWs.send(JSON.stringify({ type: 'raise_hand', raised: true }));

      await page.waitForFunction(
        () => {
          const toast = document.querySelector('#interactive-toast');
          return Boolean(
            toast &&
              !toast.hidden &&
              toast.classList.contains('has-action') &&
              toast.textContent?.includes('Mateo'),
          );
        },
        null,
        { polling: 100, timeout: 15_000 },
      );

      // Enter Photo Mode via keyboard activation on #settings-photo-toggle so focus lands on #photo-shutter.
      await page.locator('#audio-settings > summary').dispatchEvent('click');
      await page.locator('#settings-tab-display').dispatchEvent('click');
      await page.locator('#settings-photo-toggle').waitFor({ state: 'visible', timeout: 10_000 });
      await page.locator('#settings-photo-toggle').focus();
      await page.keyboard.press('Enter');

      await page.locator('#photo-bar').waitFor({ state: 'visible', timeout: 15_000 });

      // Entry toast must be visible (not blocked by the pre-existing interactive toast),
      // focus must remain on #photo-shutter, non-essential .hud-stack children must be hidden,
      // and .hud-stack must have pointer-events: none.
      const entryState = await page.waitForFunction(
        () => {
          const toast = document.querySelector('#event-toast');
          const hudStack = document.querySelector('#hud-stack');
          const loc = document.querySelector('#hud-stack .location');
          if (!document.body.classList.contains('photo-mode')) return false;
          if (!toast || toast.hidden || toast.classList.contains('has-action')) return false;
          const toastStyle = getComputedStyle(toast);
          if (toastStyle.display === 'none' || toastStyle.visibility === 'hidden') return false;
          const toastRect = toast.getBoundingClientRect();
          if (toastRect.width <= 0 || toastRect.height <= 0) return false;
          const toastText = toast.textContent ?? '';
          if (!/Photo Mode/i.test(toastText)) return false;
          return {
            toastText,
            activeId: document.activeElement?.id ?? '',
            hudStackPointerEvents: hudStack ? getComputedStyle(hudStack).pointerEvents : '',
            locationDisplay: loc ? getComputedStyle(loc).display : '',
          };
        },
        null,
        { polling: 100, timeout: 15_000 },
      );
      const entryInfo = await entryState.jsonValue();
      assert.match(entryInfo.toastText, /Photo Mode/i);
      assert.equal(entryInfo.activeId, 'photo-shutter');
      assert.equal(entryInfo.hudStackPointerEvents, 'none');
      assert.equal(entryInfo.locationDisplay, 'none');

      if (process.env.CAPTURE_SCREENSHOTS) {
        await page.screenshot({
          path: '/tmp/photo-mode-entry-toast.png',
          animations: 'disabled',
          timeout: 60_000,
        });
      }

      // Trigger photo capture and verify capture confirmation toast is visible in #event-toast.
      await clickFast(page.locator('#photo-shutter'));
      const captureState = await page.waitForFunction(
        () => {
          const toast = document.querySelector('#event-toast');
          if (!toast || toast.hidden) return false;
          const style = getComputedStyle(toast);
          if (style.display === 'none' || style.visibility === 'hidden') return false;
          const rect = toast.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) return false;
          const text = toast.textContent ?? '';
          return /saved|photo/i.test(text) && !/Photo Mode\s*—/i.test(text) ? text : false;
        },
        null,
        { polling: 100, timeout: 20_000 },
      );
      const captureText = await captureState.jsonValue();
      assert.match(captureText, /saved|photo/i);

      // Stop the server while in Photo Mode and verify #connection-banner is visible and interactive.
      await server.stop();
      server = null;

      const disconnectHandle = await page.waitForFunction(
        () => {
          const banner = document.querySelector('#connection-banner');
          const retry = document.querySelector('#retry-connect');
          const ret = document.querySelector('#return-arrival');
          const hudStack = document.querySelector('#hud-stack');
          if (!banner || banner.hidden) return false;
          const bannerStyle = getComputedStyle(banner);
          if (bannerStyle.display === 'none' || bannerStyle.visibility === 'hidden') return false;
          const bannerRect = banner.getBoundingClientRect();
          if (bannerRect.width <= 0 || bannerRect.height <= 0) return false;
          return {
            bannerDisplay: bannerStyle.display,
            bannerPointerEvents: bannerStyle.pointerEvents,
            retryPointerEvents: retry ? getComputedStyle(retry).pointerEvents : '',
            returnPointerEvents: ret ? getComputedStyle(ret).pointerEvents : '',
            hudStackPointerEvents: hudStack ? getComputedStyle(hudStack).pointerEvents : '',
          };
        },
        null,
        { polling: 100, timeout: 20_000 },
      );
      const disconnectInfo = await disconnectHandle.jsonValue();
      assert.notEqual(disconnectInfo.bannerDisplay, 'none');
      assert.equal(disconnectInfo.bannerPointerEvents, 'auto');
      assert.equal(disconnectInfo.retryPointerEvents, 'auto');
      assert.equal(disconnectInfo.returnPointerEvents, 'auto');
      assert.equal(disconnectInfo.hudStackPointerEvents, 'none');

      if (process.env.CAPTURE_SCREENSHOTS) {
        await page.screenshot({
          path: '/tmp/photo-mode-disconnect-banner.png',
          animations: 'disabled',
          timeout: 60_000,
        });
      }

      assert.deepEqual(errors, []);
      await context.close();
    },
    { name: t.name },
  );
});
