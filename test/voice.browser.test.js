import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { WebSocket } from 'ws';
import { createCityServer } from '../server/index.js';
import { VOICE_ID_BYTES, VOICE_SAMPLES } from '../shared/voice.js';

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

test('incoming voice mute, speaking indicators, range cues, and autoplay recovery work end to end', { timeout: 90_000 }, async t => {
  const { http, stop } = createCityServer();
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  t.after(stop);
  const origin = `http://127.0.0.1:${http.address().port}`;
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome', args: [
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--enable-unsafe-swiftshader', '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
  ] });
  t.after(() => browser.close());

  // Connect a peer ("Mateo") over WebSocket so the browser renders his 3D avatar and receives real voice traffic.
  const peerWire = new WebSocket(origin.replace('http:', 'ws:') + '/room', { origin });
  const peerInbox = [];
  peerWire.on('message', (data, binary) => {
    if (!binary) peerInbox.push(JSON.parse(data.toString()));
  });
  await once(peerWire, 'open');
  t.after(() => peerWire.terminate());
  async function peerTake(predicate) {
    const expires = performance.now() + 10_000;
    for (;;) {
      const idx = peerInbox.findIndex(predicate);
      if (idx >= 0) return peerInbox.splice(idx, 1)[0];
      assert.ok(performance.now() < expires, 'Timed out waiting for peer packet');
      await delay(20);
    }
  }
  peerWire.send(JSON.stringify({ type: 'join', name: 'Mateo' }));
  await peerTake(p => p.type === 'welcome');

  // Open browser visitor ("Elena") with a controlled AudioContext so we can test autoplay blocking & GainNode mute.
  const context = await browser.newContext({ permissions: ['microphone'], viewport: { width: 680, height: 400 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const probe = window.voiceUiProbe = { contexts: [], allowUnlock: false };
    const ctxEntries = new WeakMap();
    const blockedContexts = new WeakSet();
    const stateDesc = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'state');
    const origCreateGain = BaseAudioContext.prototype.createGain;
    const origResume = AudioContext.prototype.resume;

    function track(ctx) {
      let entry = ctxEntries.get(ctx);
      if (!entry) {
        entry = { ctx, gains: [] };
        ctxEntries.set(ctx, entry);
        probe.contexts.push(entry);
        blockedContexts.add(ctx);
      }
      return entry;
    }

    BaseAudioContext.prototype.createGain = function (...args) {
      const entry = track(this);
      const gain = origCreateGain.apply(this, args);
      entry.gains.push(gain);
      return gain;
    };

    Object.defineProperty(BaseAudioContext.prototype, 'state', {
      configurable: true,
      get() {
        track(this);
        if (blockedContexts.has(this)) return 'suspended';
        return stateDesc.get.call(this);
      },
    });

    AudioContext.prototype.resume = async function (...args) {
      track(this);
      if (!probe.allowUnlock) return;
      blockedContexts.delete(this);
      await origResume.apply(this, args).catch(() => {});
      this.dispatchEvent(new Event('statechange'));
    };
  });

  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !document.getElementById('join-button').disabled, null, { timeout: 25_000 });
  await page.locator('#visitor-name').fill('Elena');
  await page.evaluate(() => document.getElementById('join-button').click());
  await page.waitForFunction(
    () => !document.getElementById('hud').hidden && document.getElementById('voice-toggle')?.getAttribute('aria-pressed') === 'true',
    null,
    { timeout: 15_000 },
  );
  assert.equal(await page.locator('#voice-label').textContent(), 'Voice on');
  const joinPacket = await peerTake(p => p.type === 'join' && p.player.name === 'Elena');
  const elenaId = joinPacket.player.id;

  // Open roster and verify range hint is displayed.
  await page.evaluate(() => { document.querySelector('.presence-card').open = true; });
  assert.match(await page.locator('#voice-range-hint').textContent(), /3.*12\s*m/);

  // Mateo enables mic and sends a voice frame while Elena's AudioContext is suspended.
  peerWire.send(JSON.stringify({ type: 'mic', enabled: true }));
  peerWire.send(JSON.stringify({ type: 'speaking', speaking: true }));
  peerWire.send(Buffer.alloc(VOICE_SAMPLES, 0x91));

  // Verify autoplay recovery prompt appears in #mic-status.
  await page.waitForFunction(
    () => /click or press a key/i.test(document.getElementById('mic-status')?.textContent ?? ''),
    undefined,
    { timeout: 10_000 },
  );

  // Verify Mateo's roster row and 3D nameplate show mic and speaking indicators.
  await page.waitForFunction(() => {
    const row = Array.from(document.querySelectorAll('#roster li')).find(li => li.textContent.includes('Mateo'));
    const nameplate = Array.from(document.querySelectorAll('.avatar-name')).find(el => el.textContent.includes('Mateo'));
    return row?.dataset.mic === 'true' && row?.dataset.speaking === 'true'
      && nameplate?.dataset.mic === 'true' && nameplate?.dataset.speaking === 'true';
  }, undefined, { timeout: 10_000 });

  // Allow unlock and trigger a keydown gesture: recovery prompt clears automatically.
  await page.evaluate(() => {
    window.voiceUiProbe.allowUnlock = true;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
  });
  await page.waitForFunction(
    () => (document.getElementById('mic-status')?.textContent ?? '') === '',
    undefined,
    { timeout: 10_000 },
  );

  // Toggle incoming voice mute independently of ambient music.
  await page.evaluate(() => document.getElementById('voice-toggle').click());
  await page.waitForFunction(
    () => document.getElementById('voice-toggle')?.getAttribute('aria-pressed') === 'false',
    undefined,
    { timeout: 6_000 },
  );
  assert.equal(await page.locator('#voice-label').textContent(), 'Voice off');
  assert.equal(await page.locator('#audio-toggle').getAttribute('aria-pressed'), 'true');
  const mutedGain = await page.evaluate(() => window.voiceUiProbe.contexts[1]?.gains[0]?.gain.value);
  assert.equal(mutedGain, 0);

  await page.evaluate(() => document.getElementById('voice-toggle').click());
  await page.waitForFunction(
    () => document.getElementById('voice-toggle')?.getAttribute('aria-pressed') === 'true',
    undefined,
    { timeout: 6_000 },
  );
  assert.equal(await page.locator('#voice-label').textContent(), 'Voice on');
  const unmutedGain = await page.evaluate(() => window.voiceUiProbe.contexts[1]?.gains[0]?.gain.value);
  assert.equal(unmutedGain, 1);

  // Mateo stops speaking -> speaking indicator clears while mic indicator remains.
  peerWire.send(JSON.stringify({ type: 'speaking', speaking: false }));
  await page.waitForFunction(() => {
    const row = Array.from(document.querySelectorAll('#roster li')).find(li => li.textContent.includes('Mateo'));
    const nameplate = Array.from(document.querySelectorAll('.avatar-name')).find(el => el.textContent.includes('Mateo'));
    return row?.dataset.mic === 'true' && row?.dataset.speaking === 'false'
      && nameplate?.dataset.mic === 'true' && nameplate?.dataset.speaking === 'false';
  }, undefined, { timeout: 10_000 });

  // Elena turns on her own mic -> range hint appears in #mic-status and fake mic triggers speaking broadcast to Mateo.
  await page.evaluate(() => document.getElementById('mic-toggle').click());
  await page.waitForFunction(
    () => document.getElementById('mic-toggle')?.getAttribute('aria-pressed') === 'true',
    undefined,
    { timeout: 20_000 },
  );
  assert.match(await page.locator('#mic-status').textContent(), /3.*12\s*m/);
  await peerTake(p => p.type === 'voice' && p.id === elenaId && p.mic === true);
  await peerTake(p => p.type === 'voice' && p.id === elenaId && p.mic === true && p.speaking === true);

  // Elena turns off her mic -> speaking and mic clear cleanly.
  await page.evaluate(() => document.getElementById('mic-toggle').click());
  await page.waitForFunction(
    () => document.getElementById('mic-toggle')?.getAttribute('aria-pressed') === 'false',
    undefined,
    { timeout: 10_000 },
  );
  await peerTake(p => p.type === 'voice' && p.id === elenaId && p.mic === false && p.speaking === false);

  // Verify narrow 320px viewport keeps all top-bar buttons within bounds without overlapping .brand.
  await page.setViewportSize({ width: 320, height: 680 });
  const boxes = await page.evaluate(() => {
    const rect = sel => document.querySelector(sel).getBoundingClientRect();
    return {
      brand: rect('.brand'),
      presence: rect('.presence'),
      voice: rect('#voice-toggle'),
      mic: rect('#mic-toggle'),
      leave: rect('#leave'),
    };
  });
  assert.ok(boxes.brand.right <= boxes.presence.left + 0.5, `brand (${boxes.brand.right}) overlaps presence (${boxes.presence.left})`);
  assert.ok(boxes.voice.right <= boxes.mic.left + 0.5, 'voice toggle overlaps mic toggle');
  assert.ok(boxes.mic.right <= boxes.leave.left + 0.5, 'mic toggle overlaps leave button');
  assert.ok(boxes.leave.right <= 320.5, `leave button overflows 320px viewport (${boxes.leave.right})`);

  assert.deepEqual(errors, []);
});
