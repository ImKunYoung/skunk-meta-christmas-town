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

test('mic state broadcasts, speaking badges highlight, and local per-user mute silences playback', { timeout: 120_000 }, async t => {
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
    const traffic = { sent: 0 };
    page.on('websocket', ws => {
      ws.on('framesent', ({ payload }) => { if (Buffer.isBuffer(payload)) traffic.sent++; });
    });
    await page.addInitScript(() => {
      const probe = window.voiceProbe = { audibleChunks: 0 };
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...args) {
        start.apply(this, args);
        if (this.buffer?.sampleRate === 8000 && this.buffer.getChannelData(0).some(sample => Math.abs(sample) > 0.01)) {
          probe.audibleChunks++;
        }
      };
    });
    await page.goto(origin);
    await page.getByLabel('Your visitor name').fill(name);
    await page.getByRole('button', { name: 'Cross the bridge' }).click({ timeout: 45_000 });
    const mic = page.getByRole('button', { name: /^Mic/ });
    await mic.waitFor({ timeout: 15_000 });
    return { page, mic, traffic, errors };
  }

  const a = await visit('Sol', { width: 1100, height: 700 });
  const b = await visit('Luna', { width: 1100, height: 700 });

  // Open Luna's roster
  await b.page.locator('.presence-card summary').click();
  const solRow = b.page.locator('#roster li', { hasText: 'Sol' });
  const solNameplate = b.page.locator('#names .avatar-name', { hasText: 'Sol' });
  await solRow.waitFor({ timeout: 6_000 });
  assert.equal(await solRow.getAttribute('data-audio'), 'idle');
  assert.equal(await solNameplate.getAttribute('data-audio'), 'idle');

  // Sol enables microphone and speaks
  await a.mic.click();
  await a.page.getByRole('button', { name: 'Mic on', pressed: true }).waitFor({ timeout: 6_000 });
  await b.page.waitForFunction(() => {
    const row = document.querySelector('#roster li[data-audio="speaking"]');
    const plate = document.querySelector('#names .avatar-name[data-audio="speaking"]');
    return Boolean(row && plate);
  }, { timeout: 6_000 });

  // Visitor C joins while Sol's mic is on and immediately sees mic state in welcome
  const c = await visit('Dante', { width: 320, height: 680 }, true);
  await c.page.locator('.presence-card summary').click();
  const solRowOnC = c.page.locator('#roster li', { hasText: 'Sol' });
  await solRowOnC.waitFor({ timeout: 6_000 });
  const cAudioState = await solRowOnC.getAttribute('data-audio');
  assert.ok(cAudioState === 'mic' || cAudioState === 'speaking', `expected mic or speaking for late joiner, got ${cAudioState}`);

  // Luna mutes Sol locally in one click
  const muteBtn = b.page.getByRole('button', { name: 'Mute Sol' });
  await muteBtn.click();
  assert.equal(await solRow.getAttribute('data-audio'), 'muted');
  assert.equal(await solNameplate.getAttribute('data-audio'), 'muted');
  const unmuteBtn = b.page.getByRole('button', { name: 'Unmute Sol' });
  assert.equal(await unmuteBtn.getAttribute('aria-pressed'), 'true');

  // Verify zero audio playback on Luna while Sol keeps transmitting, while Dante still hears Sol
  const chunksBefore = await b.page.evaluate(() => window.voiceProbe.audibleChunks);
  const sentBefore = a.traffic.sent;
  await until(() => a.traffic.sent >= sentBefore + 10);
  const chunksAfter = await b.page.evaluate(() => window.voiceProbe.audibleChunks);
  assert.equal(chunksAfter, chunksBefore, 'muted peer must produce zero AudioBufferSourceNode playback');
  await c.page.waitForFunction(() => window.voiceProbe.audibleChunks > 1, { timeout: 6_000 });

  // Luna unmutes Sol and playback resumes
  await unmuteBtn.click();
  assert.equal(await muteBtn.getAttribute('aria-pressed'), 'false');
  await b.page.waitForFunction(prev => window.voiceProbe.audibleChunks > prev, chunksAfter, { timeout: 6_000 });

  // Sol turns mic off -> badges return to idle
  await a.mic.click();
  await a.page.getByRole('button', { name: 'Mic off', pressed: false }).waitFor({ timeout: 6_000 });
  await b.page.waitForFunction(() => {
    const row = [...document.querySelectorAll('#roster li')].find(el => el.textContent.includes('Sol'));
    const plate = [...document.querySelectorAll('#names .avatar-name')].find(el => el.textContent.includes('Sol'));
    return row?.getAttribute('data-audio') === 'idle' && plate?.getAttribute('data-audio') === 'idle';
  }, { timeout: 6_000 });

  assert.deepEqual([...a.errors, ...b.errors, ...c.errors], []);
});

test('audio mixer popover updates sliders, falls back on missing deviceId, and KeyM toggles mute', { timeout: 150_000 }, async t => {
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

  const context = await browser.newContext({ permissions: ['microphone'], viewport: { width: 480, height: 320 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));

  await page.addInitScript(() => {
    const probe = window.mixerProbe = {
      constraints: [],
      tracks: [],
      gainNodes: [],
      exitPointerLockCalls: 0,
    };
    const origExitPointerLock = document.exitPointerLock?.bind(document);
    document.exitPointerLock = function () {
      probe.exitPointerLockCalls++;
      return origExitPointerLock?.();
    };
    const origCreateGain = AudioContext.prototype.createGain;
    AudioContext.prototype.createGain = function (...args) {
      const node = origCreateGain.apply(this, args);
      probe.gainNodes.push(node);
      return node;
    };
    const origGetUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async constraints => {
      probe.constraints.push(structuredClone(constraints));
      const exactId = constraints?.audio && typeof constraints.audio === 'object'
        ? constraints.audio.deviceId?.exact
        : undefined;
      if (exactId === 'mic-missing') {
        throw new DOMException('Requested device not found', 'NotFoundError');
      }
      const stream = await origGetUserMedia({ audio: true });
      probe.tracks.push(...stream.getAudioTracks());
      return stream;
    };
    navigator.mediaDevices.enumerateDevices = async () => [
      { kind: 'audioinput', deviceId: 'default', label: 'Default - Built-in Mic' },
      { kind: 'audioinput', deviceId: 'mic-usb', label: 'Studio USB Mic' },
      { kind: 'audioinput', deviceId: 'mic-missing', label: 'Disconnected Headset' },
      { kind: 'videoinput', deviceId: 'cam-1', label: 'Webcam' },
    ];
  });

  await page.goto(origin);
  await page.waitForFunction(() => !document.querySelector('#join-button').disabled, null, { timeout: 28_000 });
  await page.getByLabel('Your visitor name').fill('Elena');
  await page.getByRole('button', { name: 'Cross the bridge' }).click({ timeout: 60_000 });
  const mic = page.getByRole('button', { name: /^Mic/ });
  await mic.waitFor({ timeout: 25_000 });
  assert.equal(await mic.getAttribute('aria-pressed'), 'false');

  // Modifier, repeat, and input-focused KeyM presses must be ignored.
  const ignoredChecks = await page.evaluate(() => {
    const micBtn = document.querySelector('#mic-toggle');
    const chat = document.querySelector('#chat-input');
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyM', key: 'm', ctrlKey: true, bubbles: true }));
    const afterCtrl = micBtn.getAttribute('aria-pressed');
    chat.focus();
    chat.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyM', key: 'm', bubbles: true }));
    const afterChat = micBtn.getAttribute('aria-pressed');
    chat.blur();
    return { afterCtrl, afterChat };
  });
  assert.deepEqual(ignoredChecks, { afterCtrl: 'false', afterChat: 'false' });

  // KeyM toggles microphone on without releasing pointer lock.
  await page.keyboard.press('KeyM');
  await page.getByRole('button', { name: 'Mic on', pressed: true }).waitFor({ timeout: 25_000 });
  assert.equal(await page.evaluate(() => window.mixerProbe.exitPointerLockCalls), 0);

  // Repeated KeyM events and select-focused KeyM events must be ignored; sliders update state and storage.
  const audioSettings = page.locator('#audio-settings');
  await audioSettings.locator('summary').click({ timeout: 25_000 });
  const mixerCheck = await page.evaluate(() => {
    const details = document.querySelector('#audio-settings');
    const select = document.querySelector('#mic-device');
    const micBtn = document.querySelector('#mic-toggle');
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyM', key: 'm', repeat: true, bubbles: true }));
    const afterRepeat = micBtn.getAttribute('aria-pressed');
    select.focus();
    select.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyM', key: 'm', bubbles: true }));
    const afterSelectKeyM = micBtn.getAttribute('aria-pressed');

    const musicInput = document.querySelector('#music-volume');
    musicInput.value = '40';
    musicInput.dispatchEvent(new Event('input', { bubbles: true }));
    const voiceInput = document.querySelector('#voice-volume');
    voiceInput.value = '65';
    voiceInput.dispatchEvent(new Event('input', { bubbles: true }));

    return {
      open: details.open,
      optionValues: Array.from(select.options, o => o.value),
      afterRepeat,
      afterSelectKeyM,
      musicLabel: document.querySelector('#music-volume-value').textContent,
      voiceLabel: document.querySelector('#voice-volume-value').textContent,
      storedMusic: localStorage.getItem('coco.musicVolume'),
      storedVoice: localStorage.getItem('coco.voiceVolume'),
      hasVoiceGain65: window.mixerProbe.gainNodes.some(node => Math.abs(node.gain.value - 0.65) < 1e-4),
    };
  });
  assert.equal(mixerCheck.open, true);
  assert.deepEqual(mixerCheck.optionValues, ['', 'mic-usb', 'mic-missing']);
  assert.equal(mixerCheck.afterRepeat, 'true');
  assert.equal(mixerCheck.afterSelectKeyM, 'true');
  assert.equal(mixerCheck.musicLabel, '40%');
  assert.equal(mixerCheck.voiceLabel, '65%');
  assert.equal(mixerCheck.storedMusic, '0.4');
  assert.equal(mixerCheck.storedVoice, '0.65');
  assert.equal(mixerCheck.hasVoiceGain65, true);

  // Switching to a valid device restarts active capture with { deviceId: { exact } }.
  const micSelect = page.locator('#mic-device');
  await micSelect.selectOption('mic-usb', { timeout: 25_000 });
  await page.waitForFunction(() => window.mixerProbe.constraints.length >= 2, null, { timeout: 25_000 });
  await page.getByRole('button', { name: 'Mic on', pressed: true }).waitFor({ timeout: 25_000 });
  const afterUsb = await page.evaluate(() => ({
    lastConstraint: window.mixerProbe.constraints.at(-1),
    trackStates: window.mixerProbe.tracks.map(track => track.readyState),
  }));
  assert.deepEqual(afterUsb.lastConstraint, { audio: { deviceId: { exact: 'mic-usb' } } });
  assert.deepEqual(afterUsb.trackStates, ['ended', 'live']);

  // Switching to a disconnected device falls back cleanly to { audio: true }.
  await micSelect.selectOption('mic-missing', { timeout: 25_000 });
  await page.waitForFunction(() => window.mixerProbe.constraints.length >= 4, null, { timeout: 25_000 });
  await page.getByRole('button', { name: 'Mic on', pressed: true }).waitFor({ timeout: 25_000 });
  const afterFallback = await page.evaluate(() => ({
    lastTwo: window.mixerProbe.constraints.slice(-2),
    selectedValue: document.querySelector('#mic-device').value,
    storedDevice: localStorage.getItem('coco.micDeviceId'),
  }));
  assert.deepEqual(afterFallback.lastTwo, [
    { audio: { deviceId: { exact: 'mic-missing' } } },
    { audio: true },
  ]);
  assert.equal(afterFallback.selectedValue, '');
  assert.equal(afterFallback.storedDevice, '');

  // KeyM toggles microphone off after blurring select, and Leave closes the popover.
  await page.evaluate(() => document.querySelector('#mic-device').blur());
  await page.keyboard.press('KeyM');
  assert.equal(await mic.getAttribute('aria-pressed'), 'false');
  await page.getByRole('button', { name: 'Leave' }).click({ timeout: 25_000 });
  assert.equal(await audioSettings.evaluate(el => el.open), false);
  assert.deepEqual(errors, []);
});
