import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { createCityServer } from '../server/index.js';
import { VOICE_ID_BYTES } from '../shared/voice.js';

async function until(check) {
  const expires = performance.now() + 8_000;
  while (!check()) {
    assert.ok(performance.now() < expires, 'Timed out waiting for room traffic');
    await delay(20);
  }
}

test('nearby voices play with the mic off, cut out with distance, and return on approach', { timeout: 30_000 }, async t => {
  const { http, stop } = createCityServer();
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  t.after(stop);
  const origin = `http://127.0.0.1:${http.address().port}`;
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome', args: [
    '--use-fake-device-for-media-stream', '--enable-unsafe-swiftshader', '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
  ] });
  t.after(() => browser.close());

  async function visit(name, viewport, hasTouch = false) {
    const context = await browser.newContext({ permissions: ['microphone'], viewport, hasTouch, isMobile: hasTouch });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const traffic = { sent: 0, volume: [], north: 0 };
    page.on('websocket', ws => {
      ws.on('framesent', ({ payload }) => { if (Buffer.isBuffer(payload)) traffic.sent++; });
      ws.on('framereceived', ({ payload }) => {
        if (Buffer.isBuffer(payload)) traffic.volume.push(payload[VOICE_ID_BYTES]);
        else {
          const packet = JSON.parse(payload);
          if (packet.type === 'move') traffic.north = packet.north;
        }
      });
    });
    await page.addInitScript(() => {
      const probe = window.voiceProbe = { tracks: [], audibleChunks: 0 };
      const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async constraints => {
        const stream = await capture(constraints);
        probe.tracks.push(...stream.getAudioTracks());
        return stream;
      };
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...args) {
        start.apply(this, args);
        if (this.buffer.getChannelData(0).some(sample => Math.abs(sample) > 0.01)) probe.audibleChunks++;
      };
    });
    await page.goto(origin);
    await page.getByLabel('Your visitor name').fill(name);
    await page.getByRole('button', { name: 'Cross the bridge' }).click({ timeout: 12_000 });
    const mic = page.getByRole('button', { name: /^Mic/ });
    await mic.waitFor({ timeout: 6_000 });
    await page.getByRole('button', { name: 'Mic off', pressed: false }).waitFor({ timeout: 6_000 });
    await page.getByRole('button', { name: 'Music on', pressed: true }).waitFor({ timeout: 6_000 });
    assert.equal(await mic.getAttribute('aria-pressed'), 'false');
    assert.deepEqual(await trackStates(page), []);
    return { page, mic, traffic, errors };
  }

  const trackStates = page => page.evaluate(() => window.voiceProbe.tracks.map(track => track.readyState));
  const audible = page => page.evaluate(() => window.voiceProbe.audibleChunks);
  const a = await visit('Sol', { width: 1100, height: 700 });
  const b = await visit('Luna', { width: 320, height: 680 }, true);
  const micBox = await b.mic.boundingBox();
  const brandBox = await b.page.locator('.brand').boundingBox();
  const presenceBox = await b.page.locator('.presence').boundingBox();
  const leaveBox = await b.page.getByRole('button', { name: 'Leave' }).boundingBox();
  assert.ok(brandBox.x + brandBox.width <= presenceBox.x);
  assert.ok(micBox.x + micBox.width <= leaveBox.x);
  assert.ok(leaveBox.x + leaveBox.width <= 320);
  if (process.env.VOICE_SCREENSHOT) await b.page.screenshot({ path: process.env.VOICE_SCREENSHOT });

  await a.mic.click();
  await a.page.getByRole('button', { name: 'Mic on', pressed: true }).waitFor({ timeout: 6_000 });
  assert.deepEqual(await trackStates(a.page), ['live']);
  await b.page.waitForFunction(() => window.voiceProbe.audibleChunks > 1);
  assert.deepEqual(await trackStates(b.page), []);

  async function walkTo(key, arrived) {
    await b.page.bringToFront();
    await b.page.keyboard.down('Shift');
    await b.page.keyboard.down(key);
    try { await until(() => arrived(a.traffic.north)); }
    finally {
      await b.page.keyboard.up(key);
      await b.page.keyboard.up('Shift');
    }
  }

  await walkTo('ArrowUp', north => north >= 16);
  assert.ok(b.traffic.volume.some(volume => volume > 0 && volume < 255), 'voice should fade before the cutoff');
  const farFrames = b.traffic.volume.length;
  const sentFar = a.traffic.sent;
  await until(() => a.traffic.sent >= sentFar + 8);
  assert.equal(b.traffic.volume.length, farFrames, 'the server should not relay voice outside the radius');
  const farPlayback = await audible(b.page);

  await walkTo('ArrowDown', north => north <= 6);
  await b.page.waitForFunction(previous => window.voiceProbe.audibleChunks > previous, farPlayback);
  await a.mic.click();
  assert.equal(await a.mic.getAttribute('aria-pressed'), 'false');
  assert.deepEqual(await trackStates(a.page), ['ended']);

  await b.mic.click();
  await b.page.getByRole('button', { name: 'Mic on', pressed: true }).waitFor({ timeout: 6_000 });
  await a.page.waitForFunction(() => window.voiceProbe.audibleChunks > 1);
  await b.page.getByRole('button', { name: 'Leave' }).click();
  assert.deepEqual(await trackStates(b.page), ['ended']);
  assert.deepEqual([...a.errors, ...b.errors], []);
});
