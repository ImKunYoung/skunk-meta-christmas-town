import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { VOICE_ID_BYTES, VOICE_SAMPLES } from '../../shared/voice.js';
import { joinVisitor, launchBrowser, startCityServer } from '../helpers/browser.js';

async function until(check, maxMs = 90_000) {
  const expires = performance.now() + maxMs;
  while (!check()) {
    assert.ok(performance.now() < expires, 'Timed out waiting for room traffic');
    await delay(20);
  }
}

// The Settings popover is lazy-mounted on first open; tests that inspect or drive its
// controls (audio sliders, locale toggle, mic mode, voice processing) must open it first.
async function openSettingsPopover(page) {
  await page.evaluate(() => {
    const details = document.getElementById('audio-settings');
    if (details) details.open = true;
  });
  await page.waitForFunction(
    () => Boolean(document.getElementById('settings-audio-toggle')),
    null,
    {
      timeout: 60_000,
    },
  );
}

test('nearby voices play with the mic off, cut out with distance, and return on approach', {
  timeout: 720_000,
}, async (t) => {
  const { origin, stop } = await startCityServer();
  t.after(stop);
  const browser = await launchBrowser({ fakeMediaDevice: true });
  t.after(() => browser.close());

  async function visit(name, viewport, hasTouch = false) {
    const context = await browser.newContext({
      permissions: ['microphone'],
      viewport,
      deviceScaleFactor: 0.25,
      hasTouch,
      isMobile: hasTouch,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(120_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const traffic = { sent: 0, volume: [], north: 0 };
    page.on('websocket', (ws) => {
      ws.on('framesent', ({ payload }) => {
        if (Buffer.isBuffer(payload)) traffic.sent++;
      });
      ws.on('framereceived', ({ payload }) => {
        if (Buffer.isBuffer(payload)) traffic.volume.push(payload[VOICE_ID_BYTES]);
        else {
          const packet = JSON.parse(payload);
          if (packet.type === 'move') traffic.north = packet.north;
          else if (packet.type === 'moves') {
            const last = packet.moves?.at(-1);
            if (last) traffic.north = last.north;
          }
        }
      });
    });
    await page.addInitScript(() => {
      window.voiceProbe = { tracks: [], audibleChunks: 0, workletPlaybackNodes: 0 };
      const probe = window.voiceProbe;
      const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        const stream = await capture(constraints);
        probe.tracks.push(...stream.getAudioTracks());
        return stream;
      };
      const decodeMulaw = (byte) => {
        const code = byte ^ 255;
        const pcm = (((code & 15) * 8 + 132) << ((code >> 4) & 7)) - 132;
        return pcm / (code & 128 ? -32_768 : 32_768);
      };
      const OrigWorkletNode = window.AudioWorkletNode;
      if (typeof OrigWorkletNode === 'function') {
        window.AudioWorkletNode = class extends OrigWorkletNode {
          constructor(ctx, name, options) {
            super(ctx, name, options);
            if (name === 'voice-playback' && this.port) {
              probe.workletPlaybackNodes++;
              const origPostMessage = this.port.postMessage.bind(this.port);
              this.port.postMessage = (data, transfer) => {
                if (data instanceof ArrayBuffer && data.byteLength === 357) {
                  const frame = new Uint8Array(data);
                  const scale = frame[36] / 255;
                  for (let i = 37; i < 357; i++) {
                    if (Math.abs(decodeMulaw(frame[i]) * scale) > 0.01) {
                      probe.audibleChunks++;
                      break;
                    }
                  }
                }
                return origPostMessage(data, transfer);
              };
            }
          }
        };
      }
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...args) {
        start.apply(this, args);
        if (this.buffer.getChannelData(0).some((sample) => Math.abs(sample) > 0.01))
          probe.audibleChunks++;
      };
    });
    const mic = page.getByRole('button', { name: 'Mic', exact: true });
    await joinVisitor(page, {
      origin,
      name,
      joinReadyTimeout: 90_000,
      clickStrategy: 'dispatchEvent',
      clickTimeout: 60_000,
      readyLocator: mic,
      readyState: undefined,
      readyTimeout: 90_000,
    });
    await page
      .getByRole('button', { name: 'Mic', exact: true, pressed: false })
      .waitFor({ timeout: 60_000 });
    await openSettingsPopover(page);
    await page.waitForFunction(
      () =>
        document.querySelector('#settings-audio-toggle')?.getAttribute('aria-pressed') === 'true',
      null,
      { timeout: 60_000, polling: 100 },
    );
    await page.evaluate(() => {
      const details = document.getElementById('audio-settings');
      if (details) details.open = false;
    });
    assert.equal(await mic.getAttribute('aria-pressed'), 'false');
    assert.deepEqual(await trackStates(page), []);
    return { page, mic, traffic, errors };
  }

  const trackStates = (page) =>
    page.evaluate(() => window.voiceProbe.tracks.map((track) => track.readyState));
  const audible = (page) => page.evaluate(() => window.voiceProbe.audibleChunks);
  const a = await visit('Sol', { width: 1100, height: 700 });
  const b = await visit('Luna', { width: 320, height: 680 }, true);
  const { micBox, brandBox, presenceBox, leaveBox } = await b.page.evaluate(() => {
    const rect = (el) => el.getBoundingClientRect().toJSON();
    return {
      micBox: rect(document.querySelector('#mic-toggle')),
      brandBox: rect(document.querySelector('.brand')),
      presenceBox: rect(document.querySelector('.presence')),
      leaveBox: rect(document.querySelector('#leave')),
    };
  });
  assert.ok(brandBox.x + brandBox.width <= presenceBox.x + 0.5);
  // Controls wrap across rows on 320px coarse-pointer viewports to keep 44px touch targets,
  // so check 2D non-overlap and viewport bounds rather than single-row x-order.
  const overlaps = (first, second) =>
    first.x < second.x + second.width - 0.5 &&
    first.x + first.width > second.x + 0.5 &&
    first.y < second.y + second.height - 0.5 &&
    first.y + first.height > second.y + 0.5;
  assert.ok(!overlaps(micBox, leaveBox), 'mic toggle overlaps leave button');
  assert.ok(micBox.x + micBox.width <= 320.5);
  assert.ok(leaveBox.x + leaveBox.width <= 320.5);
  if (process.env.VOICE_SCREENSHOT) {
    await b.page.screenshot({ path: process.env.VOICE_SCREENSHOT, animations: 'disabled' });
  }

  // Synthetic click bypasses window pointerdown, so refresh Sol's activity before unmuting
  // in case joining Luna under software WebGL exceeded IDLE_AFK_MS (180s).
  await a.page.evaluate(() => window.dispatchEvent(new Event('pointerdown')));
  await a.mic.dispatchEvent('click');
  await a.page
    .getByRole('button', { name: 'Mic', exact: true, pressed: true })
    .waitFor({ timeout: 60_000 });
  assert.deepEqual(await trackStates(a.page), ['live']);
  await b.page.waitForFunction(() => window.voiceProbe.audibleChunks > 1, null, {
    timeout: 60_000,
    polling: 100,
  });
  assert.deepEqual(await trackStates(b.page), []);

  async function walkTo(key, arrived) {
    await b.page.bringToFront();
    await b.page.keyboard.down('Shift');
    await b.page.keyboard.down(key);
    try {
      await until(() => arrived(a.traffic.north), 180_000);
    } finally {
      await b.page.keyboard.up(key);
      await b.page.keyboard.up('Shift');
    }
  }

  await walkTo('ArrowUp', (north) => north >= 16);
  assert.ok(
    b.traffic.volume.some((volume) => volume > 0 && volume < 255),
    'voice should fade before the cutoff',
  );
  const farFrames = b.traffic.volume.length;
  const sentFar = a.traffic.sent;
  await until(() => a.traffic.sent >= sentFar + 8);
  assert.equal(
    b.traffic.volume.length,
    farFrames,
    'the server should not relay voice outside the radius',
  );
  const farPlayback = await audible(b.page);

  await walkTo('ArrowDown', (north) => north <= 6);
  await b.page.waitForFunction(
    (previous) => window.voiceProbe.audibleChunks > previous,
    farPlayback,
    { timeout: 60_000, polling: 100 },
  );
  await a.mic.dispatchEvent('click');
  assert.equal(await a.mic.getAttribute('aria-pressed'), 'false');
  // Toggle-mode mute releases the microphone hardware: the capture track ends immediately.
  assert.deepEqual(await trackStates(a.page), ['ended']);

  await b.mic.dispatchEvent('click');
  await b.page
    .getByRole('button', { name: 'Mic', exact: true, pressed: true })
    .waitFor({ timeout: 60_000 });
  await a.page.waitForFunction(() => window.voiceProbe.audibleChunks > 1, null, {
    timeout: 60_000,
    polling: 100,
  });
  await b.page.getByRole('button', { name: 'Leave' }).dispatchEvent('click');
  assert.deepEqual(await trackStates(b.page), ['ended']);
  assert.deepEqual([...a.errors, ...b.errors], []);
});

test('incoming voice mute, speaking indicators, range cues, and autoplay recovery work end to end', {
  timeout: 150_000,
}, async (t) => {
  const { origin, stop } = await startCityServer();
  t.after(stop);
  const browser = await launchBrowser({
    fakeMediaDevice: true,
    args: ['--use-fake-ui-for-media-stream'],
  });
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
  await peerTake((p) => p.type === 'welcome');

  // Open browser visitor ("Elena") with a controlled AudioContext so we can test autoplay blocking & GainNode mute.
  const context = await browser.newContext({
    permissions: ['microphone'],
    viewport: { width: 680, height: 400 },
    deviceScaleFactor: 0.25,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(120_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    window.voiceUiProbe = { contexts: [], allowUnlock: false };
    const probe = window.voiceUiProbe;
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

  await joinVisitor(page, {
    origin,
    name: 'Elena',
    gotoOptions: { waitUntil: 'domcontentloaded' },
    joinReadyTimeout: 90_000,
    clickStrategy: 'dispatchEvent',
    readyLocator: null,
  });
  await page.waitForFunction(
    () =>
      document.getElementById('hud') &&
      !document.getElementById('hud').hidden &&
      document.getElementById('voice-toggle')?.getAttribute('aria-pressed') === 'true',
    null,
    { timeout: 15_000 },
  );
  assert.equal(await page.locator('#voice-label').textContent(), 'Voice');
  const joinPacket = await peerTake((p) => p.type === 'join' && p.player.name === 'Elena');
  const elenaId = joinPacket.player.id;

  // Open roster and verify range hint is displayed.
  await page.evaluate(() => {
    document.querySelector('.presence-card').open = true;
  });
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
  await page.waitForFunction(
    () => {
      const row = Array.from(document.querySelectorAll('#roster li')).find((li) =>
        li.textContent.includes('Mateo'),
      );
      const nameplate = Array.from(document.querySelectorAll('.avatar-name')).find((el) =>
        el.textContent.includes('Mateo'),
      );
      return (
        row?.dataset.mic === 'true' &&
        row?.dataset.speaking === 'true' &&
        nameplate?.dataset.mic === 'true' &&
        nameplate?.dataset.speaking === 'true'
      );
    },
    undefined,
    { timeout: 10_000 },
  );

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
  await openSettingsPopover(page);
  await page.evaluate(() => {
    document.getElementById('audio-settings').open = false;
  });
  await page.evaluate(() => document.getElementById('voice-toggle').click());
  await page.waitForFunction(
    () => document.getElementById('voice-toggle')?.getAttribute('aria-pressed') === 'false',
    undefined,
    { timeout: 6_000 },
  );
  assert.equal(await page.locator('#voice-label').textContent(), 'Voice');
  assert.equal(await page.locator('#settings-audio-toggle').getAttribute('aria-pressed'), 'true');
  const mutedGain = await page.evaluate(
    () => window.voiceUiProbe.contexts[1]?.gains[0]?.gain.value,
  );
  assert.equal(mutedGain, 0);

  await page.evaluate(() => document.getElementById('voice-toggle').click());
  await page.waitForFunction(
    () => document.getElementById('voice-toggle')?.getAttribute('aria-pressed') === 'true',
    undefined,
    { timeout: 6_000 },
  );
  assert.equal(await page.locator('#voice-label').textContent(), 'Voice');
  const unmutedGain = await page.evaluate(
    () => window.voiceUiProbe.contexts[1]?.gains[0]?.gain.value,
  );
  assert.equal(unmutedGain, 1);

  // Mateo stops speaking -> speaking indicator clears while mic indicator remains.
  peerWire.send(JSON.stringify({ type: 'speaking', speaking: false }));
  await page.waitForFunction(
    () => {
      const row = Array.from(document.querySelectorAll('#roster li')).find((li) =>
        li.textContent.includes('Mateo'),
      );
      const nameplate = Array.from(document.querySelectorAll('.avatar-name')).find((el) =>
        el.textContent.includes('Mateo'),
      );
      return (
        row?.dataset.mic === 'true' &&
        row?.dataset.speaking === 'false' &&
        nameplate?.dataset.mic === 'true' &&
        nameplate?.dataset.speaking === 'false'
      );
    },
    undefined,
    { timeout: 10_000 },
  );

  // Elena turns on her own mic -> range hint appears in #mic-status and fake mic triggers speaking broadcast to Mateo.
  await page.evaluate(() => document.getElementById('mic-toggle').click());
  await page.waitForFunction(
    () => document.getElementById('mic-toggle')?.getAttribute('aria-pressed') === 'true',
    undefined,
    { timeout: 20_000 },
  );
  assert.match(await page.locator('#mic-status').textContent(), /3.*12\s*m/);
  await peerTake((p) => p.type === 'voice' && p.id === elenaId && p.mic === true);
  await peerTake(
    (p) => p.type === 'voice' && p.id === elenaId && p.mic === true && p.speaking === true,
  );

  // Elena turns off her mic -> speaking and mic clear cleanly.
  await page.evaluate(() => document.getElementById('mic-toggle').click());
  await page.waitForFunction(
    () => document.getElementById('mic-toggle')?.getAttribute('aria-pressed') === 'false',
    undefined,
    { timeout: 10_000 },
  );
  await peerTake(
    (p) => p.type === 'voice' && p.id === elenaId && p.mic === false && p.speaking === false,
  );

  // Verify narrow 320px viewport keeps all top-bar buttons within bounds without overlapping .brand.
  await page.setViewportSize({ width: 320, height: 680 });
  const boxes = await page.evaluate(() => {
    const rect = (sel) => document.querySelector(sel).getBoundingClientRect();
    return {
      brand: rect('.brand'),
      presence: rect('.presence'),
      voice: rect('#voice-toggle'),
      mic: rect('#mic-toggle'),
      leave: rect('#leave'),
    };
  });
  assert.ok(
    boxes.brand.right <= boxes.presence.left + 0.5,
    `brand (${boxes.brand.right}) overlaps presence (${boxes.presence.left})`,
  );
  // Controls may wrap to a second row on narrow viewports, so check 2D overlap rather than x-order.
  const overlaps = (a, b) =>
    a.left < b.right - 0.5 &&
    a.right > b.left + 0.5 &&
    a.top < b.bottom - 0.5 &&
    a.bottom > b.top + 0.5;
  assert.ok(!overlaps(boxes.voice, boxes.mic), 'voice toggle overlaps mic toggle');
  assert.ok(!overlaps(boxes.mic, boxes.leave), 'mic toggle overlaps leave button');
  assert.ok(
    boxes.leave.right <= 320.5,
    `leave button overflows 320px viewport (${boxes.leave.right})`,
  );
  assert.deepEqual(errors, []);
});

test('audio mixer popover updates sliders, falls back on missing deviceId, KeyV toggles mute, KeyM toggles map, and KeyB push-to-talk gates frames', {
  timeout: 300_000,
}, async (t) => {
  const { origin, stop } = await startCityServer();
  t.after(stop);
  const browser = await launchBrowser({ fakeMediaDevice: true });
  t.after(() => browser.close());

  const context = await browser.newContext({
    permissions: ['microphone'],
    viewport: { width: 480, height: 320 },
    deviceScaleFactor: 0.25,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(120_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const traffic = { sent: 0, micPackets: [] };
  page.on('websocket', (ws) => {
    ws.on('framesent', ({ payload }) => {
      if (Buffer.isBuffer(payload)) {
        traffic.sent++;
      } else {
        try {
          const packet = JSON.parse(payload);
          if (packet.type === 'mic') traffic.micPackets.push(packet.enabled);
        } catch {}
      }
    });
  });

  await page.addInitScript(() => {
    window.mixerProbe = {
      constraints: [],
      tracks: [],
      gainNodes: [],
      exitPointerLockCalls: 0,
      holdNextGetUserMedia: false,
      releaseGetUserMedia: null,
    };
    const probe = window.mixerProbe;
    const origExitPointerLock = document.exitPointerLock?.bind(document);
    document.exitPointerLock = () => {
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
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      probe.constraints.push(structuredClone(constraints));
      const exactId =
        constraints?.audio && typeof constraints.audio === 'object'
          ? constraints.audio.deviceId?.exact
          : undefined;
      if (exactId === 'mic-missing') {
        throw new DOMException('Requested device not found', 'NotFoundError');
      }
      if (probe.holdNextGetUserMedia) {
        probe.holdNextGetUserMedia = false;
        await new Promise((resolve) => {
          probe.releaseGetUserMedia = resolve;
        });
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

  const mic = page.getByRole('button', { name: 'Mic', exact: true });
  await joinVisitor(page, {
    origin,
    name: 'Elena',
    joinReadyTimeout: 90_000,
    clickStrategy: 'dispatchEvent',
    clickTimeout: 60_000,
    readyLocator: mic,
    readyState: undefined,
    readyTimeout: 60_000,
  });
  assert.equal(await mic.getAttribute('aria-pressed'), 'false');

  // Modifier, repeat, and input-focused KeyV presses must be ignored.
  const ignoredChecks = await page.evaluate(() => {
    const micBtn = document.querySelector('#mic-toggle');
    const chat = document.querySelector('#chat-input');
    window.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'KeyV', key: 'v', ctrlKey: true, bubbles: true }),
    );
    const afterCtrl = micBtn.getAttribute('aria-pressed');
    chat.focus();
    chat.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyV', key: 'v', bubbles: true }));
    const afterChat = micBtn.getAttribute('aria-pressed');
    chat.blur();
    return { afterCtrl, afterChat };
  });
  assert.deepEqual(ignoredChecks, { afterCtrl: 'false', afterChat: 'false' });

  // KeyM toggles the district map modal without toggling the microphone.
  await page.keyboard.press('KeyM');
  await page.locator('#district-map-modal').waitFor({ state: 'visible', timeout: 25_000 });
  assert.equal(await mic.getAttribute('aria-pressed'), 'false');
  await page.keyboard.press('KeyM');
  await page.locator('#district-map-modal').waitFor({ state: 'hidden', timeout: 25_000 });
  // KeyV toggles microphone on without releasing pointer lock.
  await page.keyboard.press('KeyV');
  await page
    .getByRole('button', { name: 'Mic', exact: true, pressed: true })
    .waitFor({ timeout: 25_000 });
  assert.equal(await page.evaluate(() => window.mixerProbe.exitPointerLockCalls), 0);

  // Repeated KeyV events and select-focused KeyV events must be ignored; sliders update state and storage.
  const audioSettings = page.locator('#audio-settings');
  await audioSettings.locator('summary').dispatchEvent('click');
  await page.locator('#settings-tab-audio').dispatchEvent('click');
  const mixerCheck = await page.evaluate(() => {
    const details = document.querySelector('#audio-settings');
    const select = document.querySelector('#mic-device');
    const micBtn = document.querySelector('#mic-toggle');
    window.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'KeyV', key: 'v', repeat: true, bubbles: true }),
    );
    const afterRepeat = micBtn.getAttribute('aria-pressed');
    select.focus();
    select.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyV', key: 'v', bubbles: true }));
    const afterSelectKeyV = micBtn.getAttribute('aria-pressed');

    const musicInput = document.querySelector('#music-volume');
    musicInput.value = '40';
    musicInput.dispatchEvent(new Event('input', { bubbles: true }));
    const voiceInput = document.querySelector('#voice-volume');
    voiceInput.value = '65';
    voiceInput.dispatchEvent(new Event('input', { bubbles: true }));

    return {
      open: details.open,
      optionValues: Array.from(select.options, (o) => o.value),
      afterRepeat,
      afterSelectKeyV,
      musicLabel: document.querySelector('#music-volume-value').textContent,
      voiceLabel: document.querySelector('#voice-volume-value').textContent,
      storedMusic: localStorage.getItem('coco.musicVolume'),
      storedVoice: localStorage.getItem('coco.voiceVolume'),
      hasVoiceGain65: window.mixerProbe.gainNodes.some(
        (node) => Math.abs(node.gain.value - 0.65) < 1e-4,
      ),
    };
  });
  assert.equal(mixerCheck.open, true);
  assert.deepEqual(mixerCheck.optionValues, ['', 'mic-usb', 'mic-missing']);
  assert.equal(mixerCheck.afterRepeat, 'true');
  assert.equal(mixerCheck.afterSelectKeyV, 'true');
  assert.equal(mixerCheck.musicLabel, '40%');
  assert.equal(mixerCheck.voiceLabel, '65%');
  assert.equal(mixerCheck.storedMusic, '0.4');
  assert.equal(mixerCheck.storedVoice, '0.65');
  assert.equal(mixerCheck.hasVoiceGain65, true);

  // Switching to a valid device restarts active capture with { deviceId: { exact } }.
  const micSelect = page.locator('#mic-device');
  await micSelect.selectOption('mic-usb', { timeout: 25_000 });
  await page.waitForFunction(() => window.mixerProbe.constraints.length >= 2, null, {
    timeout: 25_000,
  });
  await page
    .getByRole('button', { name: 'Mic', exact: true, pressed: true })
    .waitFor({ timeout: 25_000 });
  const afterUsb = await page.evaluate(() => ({
    lastConstraint: window.mixerProbe.constraints.at(-1),
    trackStates: window.mixerProbe.tracks.map((track) => track.readyState),
  }));
  assert.deepEqual(afterUsb.lastConstraint, {
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      deviceId: { exact: 'mic-usb' },
    },
  });
  assert.deepEqual(afterUsb.trackStates, ['ended', 'live']);

  // Switching to a disconnected device falls back cleanly to the default mic while keeping voice processing constraints.
  await micSelect.selectOption('mic-missing', { timeout: 25_000 });
  await page.waitForFunction(() => window.mixerProbe.constraints.length >= 4, null, {
    timeout: 25_000,
  });
  await page
    .getByRole('button', { name: 'Mic', exact: true, pressed: true })
    .waitFor({ timeout: 25_000 });
  const afterFallback = await page.evaluate(() => ({
    lastTwo: window.mixerProbe.constraints.slice(-2),
    selectedValue: document.querySelector('#mic-device').value,
    storedDevice: localStorage.getItem('coco.micDeviceId'),
  }));
  assert.deepEqual(afterFallback.lastTwo, [
    {
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        deviceId: { exact: 'mic-missing' },
      },
    },
    {
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    },
  ]);
  assert.equal(afterFallback.selectedValue, '');
  assert.equal(afterFallback.storedDevice, '');

  // Escape closes audio mixer and restores focus to its trigger; focusing #world lets KeyV toggle mic off, and Leave closes a reopened popover.
  await page.keyboard.press('Escape');
  assert.equal(await audioSettings.evaluate((el) => el.open), false);
  await page.evaluate(() => document.querySelector('#world').focus());
  await page.keyboard.press('KeyV');
  assert.equal(await mic.getAttribute('aria-pressed'), 'false');
  await audioSettings.locator('summary').dispatchEvent('click');
  assert.equal(await audioSettings.evaluate((el) => el.open), true);

  assert.equal(await mic.getAttribute('aria-pressed'), 'false');

  // Switch #mic-mode to push-to-talk and verify persistence and controls hint.
  const micModeSelect = page.locator('#mic-mode');
  await micModeSelect.selectOption('ptt', { timeout: 25_000 });
  await page.evaluate(() => document.querySelector('#mic-mode').blur());
  const pttSetup = await page.evaluate(() => ({
    storedMode: localStorage.getItem('coco.micMode'),
    hintText: document.querySelector('#mic-hint')?.textContent ?? '',
  }));
  assert.equal(pttSetup.storedMode, 'ptt');
  assert.match(pttSetup.hintText, /B/);

  // KeyB must be ignored while #audio-settings is open, while a HUD button is focused, or when #shortcuts-toggle is off.
  const constraintsBeforeBlocked = await page.evaluate(() => window.mixerProbe.constraints.length);
  await page.evaluate(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyB', key: 'b', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyB', key: 'b', bubbles: true }));
  });
  assert.equal(
    await page.evaluate(() => window.mixerProbe.constraints.length),
    constraintsBeforeBlocked,
    'KeyB must not activate push-to-talk while #audio-settings is open',
  );

  await page.keyboard.press('Escape');
  assert.equal(await audioSettings.evaluate((el) => el.open), false);

  const shortcutHintState = await page.evaluate(() => {
    const snapshot = () => {
      const hints = Array.from(document.querySelectorAll('.controls [data-char-shortcut-hint]'));
      return {
        count: hints.length,
        walkText: document.querySelector('#walk-hint')?.textContent?.trim() ?? '',
        micHintText: document.querySelector('#mic-hint')?.textContent?.trim() ?? '',
        micWrapperHidden:
          document.querySelector('#mic-hint')?.closest('[data-char-shortcut-hint]')?.hidden ?? null,
        micWrapperDisplay: (() => {
          const wrapper = document.querySelector('#mic-hint')?.closest('[data-char-shortcut-hint]');
          return wrapper ? getComputedStyle(wrapper).display : null;
        })(),
        controlsVisibleText: (() => {
          const controlsEl = document.querySelector('.controls');
          if (!controlsEl) return '';
          return Array.from(controlsEl.childNodes)
            .filter(
              (node) =>
                node.nodeType !== Node.ELEMENT_NODE ||
                (!node.hidden && getComputedStyle(node).display !== 'none'),
            )
            .map((node) => node.textContent)
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();
        })(),
        items: hints.map((el) => ({
          id: el.id || null,
          text: el.textContent.replace(/\s+/g, ' ').trim(),
          hidden: el.hidden,
          display: getComputedStyle(el).display,
        })),
      };
    };

    const beforeOff = snapshot();

    document.querySelector('#voice-toggle').focus();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyB', key: 'b', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyB', key: 'b', bubbles: true }));

    document.querySelector('#shortcuts-toggle').click();
    document.querySelector('#world').focus();
    const whileOffPtt = snapshot();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyB', key: 'b', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyB', key: 'b', bubbles: true }));

    const select = document.querySelector('#mic-mode');
    select.value = 'toggle';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    const whileOffToggle = snapshot();

    select.value = 'ptt';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    const whileOffBackToPtt = snapshot();

    document.querySelector('#shortcuts-toggle').click();
    document.querySelector('#world').focus();
    const afterOn = snapshot();

    return { beforeOff, whileOffPtt, whileOffToggle, whileOffBackToPtt, afterOn };
  });
  assert.equal(
    await page.evaluate(() => window.mixerProbe.constraints.length),
    constraintsBeforeBlocked,
    'KeyB must not activate push-to-talk when a HUD button is focused or #shortcuts-toggle is off',
  );
  assert.equal(
    shortcutHintState.beforeOff.count,
    8,
    'expected 8 character-key shortcut hints in .controls (E, 1-4, 5, C, P, ghost, mic, M)',
  );
  assert.ok(
    shortcutHintState.beforeOff.items.every((item) => !item.hidden && item.display !== 'none'),
    'all character-key shortcut hints should be visible when Keys on is active',
  );
  for (const state of [
    shortcutHintState.whileOffPtt,
    shortcutHintState.whileOffToggle,
    shortcutHintState.whileOffBackToPtt,
  ]) {
    assert.ok(
      state.items.every((item) => item.hidden && item.display === 'none'),
      'all 8 character-key shortcut hints (E, 1-4, 5, C, P, ghost, #mic-hint, M) must be hidden when Keys off is active',
    );
    assert.equal(state.micWrapperHidden, true);
    assert.equal(state.micWrapperDisplay, 'none');
    assert.doesNotMatch(
      state.controlsVisibleText,
      /·\s*·|^\s*·|·\s*$/,
      `visible .controls bar must not have orphaned separators: "${state.controlsVisibleText}"`,
    );
  }
  assert.match(
    shortcutHintState.whileOffToggle.micHintText,
    /\bV\b/,
    '#mic-hint label should update to V when switching to toggle mode while Keys off',
  );
  assert.match(
    shortcutHintState.whileOffBackToPtt.micHintText,
    /\bB\b/,
    '#mic-hint label should update to B when switching back to PTT mode while Keys off',
  );
  assert.ok(
    shortcutHintState.afterOn.items.every((item) => !item.hidden && item.display !== 'none'),
    'all 8 character-key shortcut hints should be restored when Keys on is active again',
  );
  assert.match(shortcutHintState.afterOn.micHintText, /\bB\b/);
  assert.match(shortcutHintState.afterOn.walkText, /WASD/);

  // Early release before getUserMedia resolves must land in standby without transmitting.
  const sentBeforeEarly = traffic.sent;
  const micPacketsBeforeEarly = traffic.micPackets.length;
  await page.evaluate(() => {
    window.mixerProbe.holdNextGetUserMedia = true;
  });
  await page.keyboard.down('KeyB');
  await page.waitForFunction(
    () => typeof window.mixerProbe.releaseGetUserMedia === 'function',
    null,
    { timeout: 10_000 },
  );
  await page.keyboard.up('KeyB');
  await page.evaluate(() => window.mixerProbe.releaseGetUserMedia());
  await page.waitForFunction(
    () => document.querySelector('#mic-toggle')?.dataset.state === 'standby',
    null,
    { timeout: 15_000 },
  );
  await delay(150);
  assert.equal(await mic.getAttribute('aria-pressed'), 'false');
  assert.equal(traffic.sent, sentBeforeEarly, 'early-released PTT must not send audio frames');
  assert.equal(
    traffic.micPackets.length,
    micPacketsBeforeEarly,
    'early-released PTT must not send mic enabled packet',
  );

  // Holding KeyB while warm transmits frames without recreating getUserMedia tracks.
  const constraintsBeforeHold = await page.evaluate(() => window.mixerProbe.constraints.length);
  const tracksBeforeHold = await page.evaluate(() => window.mixerProbe.tracks.length);
  const sentBeforeHold = traffic.sent;
  await page.keyboard.down('KeyB');
  await page.waitForFunction(
    () => document.querySelector('#mic-toggle')?.getAttribute('aria-pressed') === 'true',
    null,
    { timeout: 10_000 },
  );
  await until(() => traffic.sent >= sentBeforeHold + 3);
  assert.equal(
    await page.evaluate(() => window.mixerProbe.constraints.length),
    constraintsBeforeHold,
    'holding KeyB in standby must reuse the warm stream without calling getUserMedia again',
  );
  assert.equal(await page.evaluate(() => window.mixerProbe.tracks.length), tracksBeforeHold);
  assert.equal(traffic.micPackets.at(-1), true);

  // Releasing KeyB gates outgoing frames and keeps the track live in standby.
  await page.keyboard.up('KeyB');
  await page.waitForFunction(
    () => document.querySelector('#mic-toggle')?.dataset.state === 'standby',
    null,
    { timeout: 10_000 },
  );
  assert.equal(await mic.getAttribute('aria-pressed'), 'false');
  assert.equal(traffic.micPackets.at(-1), false);
  const sentAfterRelease = traffic.sent;
  await delay(200);
  assert.equal(traffic.sent, sentAfterRelease, 'releasing KeyB must gate outgoing frames');
  assert.equal(
    await page.evaluate(() => window.mixerProbe.tracks.at(-1)?.readyState),
    'live',
    'standby must keep audio track live',
  );

  // Window blur while holding KeyB releases transmission cleanly to standby.
  const sentBeforeBlur = traffic.sent;
  await page.keyboard.down('KeyB');
  await until(() => traffic.sent >= sentBeforeBlur + 2);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.waitForFunction(
    () => document.querySelector('#mic-toggle')?.dataset.state === 'standby',
    null,
    { timeout: 10_000 },
  );
  assert.equal(await mic.getAttribute('aria-pressed'), 'false');
  assert.equal(traffic.micPackets.at(-1), false);
  const sentAfterBlur = traffic.sent;
  await delay(200);
  assert.equal(traffic.sent, sentAfterBlur, 'blur must release PTT transmission');
  await page.keyboard.up('KeyB');

  // Reopen #audio-settings and switch #mic-mode back to toggle to tear down the warm stream.
  await page.evaluate(() => {
    document.querySelector('#audio-settings').open = true;
  });
  assert.equal(await audioSettings.evaluate((el) => el.open), true);
  await micModeSelect.selectOption('toggle', { timeout: 25_000 });
  assert.equal(await mic.getAttribute('data-state'), 'off');
  assert.equal(
    await page.evaluate(() => window.mixerProbe.tracks.at(-1)?.readyState),
    'ended',
    'leaving PTT mode must stop audio tracks',
  );

  await page.getByRole('button', { name: 'Leave' }).dispatchEvent('click');
  assert.equal(await audioSettings.evaluate((el) => el.open), false);
  assert.deepEqual(errors, []);
});

test('in-HUD mic level meter, local loopback test, speaker selector, and speaker test tone work in EN/KO and degrade without setSinkId', {
  timeout: 180_000,
}, async (t) => {
  const { origin, stop } = await startCityServer();
  t.after(stop);
  const browser = await launchBrowser({
    fakeMediaDevice: true,
    args: ['--use-fake-ui-for-media-stream'],
  });
  t.after(() => browser.close());

  // Part 1: Browser with setSinkId support.
  const context = await browser.newContext({
    permissions: ['microphone'],
    viewport: { width: 520, height: 420 },
    deviceScaleFactor: 0.25,
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const traffic = { binarySent: 0, micPackets: [], speakingPackets: [] };
  page.on('websocket', (ws) => {
    ws.on('framesent', ({ payload }) => {
      if (Buffer.isBuffer(payload)) {
        traffic.binarySent++;
      } else {
        try {
          const packet = JSON.parse(payload);
          if (packet.type === 'mic') traffic.micPackets.push(packet.enabled);
          if (packet.type === 'speaking') traffic.speakingPackets.push(packet.speaking);
        } catch {}
      }
    });
  });

  await page.addInitScript(() => {
    window.audioProbe = {
      sinkCalls: [],
      tracks: [],
      constraints: [],
      testToneOscillators: 0,
      loopbackGains: [],
    };
    const probe = window.audioProbe;
    AudioContext.prototype.setSinkId = async function (id) {
      probe.sinkCalls.push(id);
      if (id === 'spk-missing') {
        throw new DOMException('Speaker not found', 'NotFoundError');
      }
      this._mockSinkId = id;
    };
    const origCreateOsc = BaseAudioContext.prototype.createOscillator;
    BaseAudioContext.prototype.createOscillator = function (...args) {
      const osc = origCreateOsc.apply(this, args);
      const origStart = osc.start.bind(osc);
      osc.start = (...startArgs) => {
        probe.testToneOscillators++;
        return origStart(...startArgs);
      };
      return osc;
    };
    const origGetUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      probe.constraints.push(structuredClone(constraints));
      const stream = await origGetUserMedia({ audio: true });
      probe.tracks.push(...stream.getAudioTracks());
      return stream;
    };
    navigator.mediaDevices.enumerateDevices = async () => [
      { kind: 'audioinput', deviceId: 'default', label: 'Default Mic' },
      { kind: 'audioinput', deviceId: 'mic-headset', label: 'USB Headset Mic' },
      { kind: 'audiooutput', deviceId: 'default', label: 'System Speakers' },
      { kind: 'audiooutput', deviceId: 'spk-bt', label: 'Bluetooth Headphones' },
      { kind: 'audiooutput', deviceId: 'spk-missing', label: 'Unplugged Monitor' },
    ];
  });

  await joinVisitor(page, {
    origin,
    name: 'Marisol',
    gotoOptions: { waitUntil: 'domcontentloaded' },
    clickStrategy: 'dispatchEvent',
    readyLocator: page.locator('#audio-settings'),
    readyState: 'visible',
    readyTimeout: 25_000,
  });

  await page.evaluate(() => {
    document.querySelector('#audio-settings').open = true;
  });
  await page.waitForFunction(
    () =>
      document.querySelector('#speaker-device')?.options.length >= 3 &&
      document.querySelector('#speaker-unsupported')?.hidden === true,
    null,
    { timeout: 10_000 },
  );

  // Start local loopback test: meter moves, zero WS frames/mic/speaking packets, self mic stays off.
  const binaryBefore = traffic.binarySent;
  const micPacketsBefore = traffic.micPackets.length;
  const speakingPacketsBefore = traffic.speakingPackets.length;
  await page.evaluate(() => document.querySelector('#mic-test-toggle').click());
  await page.waitForFunction(
    () =>
      document.querySelector('#mic-test-toggle')?.getAttribute('aria-pressed') === 'true' &&
      Number(document.querySelector('#mic-level-meter')?.getAttribute('aria-valuenow')) > 0,
    null,
    { timeout: 30_000, polling: 100 },
  );
  const loopbackCheck = await page.evaluate(() => ({
    micPressed: document.querySelector('#mic-toggle')?.getAttribute('aria-pressed'),
    echoCancellation: window.audioProbe.constraints.at(-1)?.audio?.echoCancellation,
  }));
  assert.equal(loopbackCheck.micPressed, 'false');
  assert.equal(
    loopbackCheck.echoCancellation,
    true,
    'local loopback test should request echoCancellation',
  );
  assert.equal(traffic.binarySent, binaryBefore, 'local loopback must never send binary WS frames');
  assert.equal(
    traffic.micPackets.length,
    micPacketsBefore,
    'local loopback must never send mic packets',
  );
  assert.equal(
    traffic.speakingPackets.length,
    speakingPacketsBefore,
    'local loopback must never send speaking packets',
  );

  // Closing #audio-settings stops the local loopback test and releases mic tracks.
  await page.keyboard.press('Escape');
  await page.waitForFunction(
    () =>
      document.querySelector('#audio-settings')?.open === false &&
      document.querySelector('#mic-test-toggle')?.getAttribute('aria-pressed') === 'false' &&
      window.audioProbe.tracks.every((track) => track.readyState === 'ended'),
    null,
    { timeout: 10_000 },
  );

  // Reopen, start loopback test again, and verify toggling live mic stops loopback cleanly.
  await page.evaluate(() => {
    document.querySelector('#audio-settings').open = true;
    document.querySelector('#mic-test-toggle').click();
  });
  await page.waitForFunction(
    () => document.querySelector('#mic-test-toggle')?.getAttribute('aria-pressed') === 'true',
    null,
    { timeout: 30_000, polling: 100 },
  );
  await page.evaluate(() => document.querySelector('#mic-toggle').click());
  await page.waitForFunction(
    () =>
      document.querySelector('#mic-toggle')?.getAttribute('aria-pressed') === 'true' &&
      document.querySelector('#mic-test-toggle')?.getAttribute('aria-pressed') === 'false',
    null,
    { timeout: 30_000, polling: 100 },
  );
  await page.evaluate(() => document.querySelector('#mic-toggle').click());
  await page.waitForFunction(
    () => document.querySelector('#mic-toggle')?.getAttribute('aria-pressed') === 'false',
    null,
    { timeout: 10_000 },
  );

  // Select Bluetooth headphones: both AudioContexts receive setSinkId('spk-bt') and choice persists.
  await page.evaluate(() => {
    const sel = document.querySelector('#speaker-device');
    sel.value = 'spk-bt';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.waitForFunction(
    () =>
      window.audioProbe.sinkCalls.filter((id) => id === 'spk-bt').length >= 2 &&
      localStorage.getItem('coco.speakerDeviceId') === 'spk-bt',
    null,
    { timeout: 10_000 },
  );

  // Mute park music, then click speaker test: chime oscillators still schedule.
  const oscsBeforeTone = await page.evaluate(() => {
    document.querySelector('#settings-audio-toggle').click();
    return window.audioProbe.testToneOscillators;
  });
  await page.waitForFunction(
    () =>
      document.querySelector('#settings-audio-toggle')?.getAttribute('aria-pressed') === 'false',
    null,
    { timeout: 6_000 },
  );
  await page.evaluate(() => document.querySelector('#speaker-test').click());
  await page.waitForFunction(
    (prev) => window.audioProbe.testToneOscillators >= prev + 3,
    oscsBeforeTone,
    { timeout: 6_000 },
  );
  // Wait for the tone to finish so the label returns from "playing" before switching locales.
  await page.waitForFunction(
    () => document.querySelector('#speaker-test')?.dataset.state !== 'playing',
    null,
    { timeout: 6_000 },
  );

  // Switching to Korean renders localized labels cleanly.
  await page.evaluate(() => {
    document.querySelector('#hud-locale-toggle').click();
  });
  await page.waitForFunction(
    () => document.documentElement.lang === 'ko' && /[가-힣]/.test(document.title),
    null,
    { timeout: 10_000 },
  );
  const koLabels = await page.evaluate(() => ({
    micTest: document.querySelector('#mic-test-label')?.textContent,
    speakerTest: document.querySelector('#speaker-test')?.textContent,
    defaultSpeaker: document.querySelector('#speaker-device option[value=""]')?.textContent,
  }));
  assert.equal(koLabels.micTest, '마이크 테스트');
  assert.equal(koLabels.speakerTest, '스피커 테스트');
  assert.equal(koLabels.defaultSpeaker, '기본 스피커');

  // Disconnected speaker falls back to default and clears localStorage.
  await page.evaluate(() => {
    const sel = document.querySelector('#speaker-device');
    sel.value = 'spk-missing';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.waitForFunction(
    () =>
      document.querySelector('#speaker-device')?.value === '' &&
      localStorage.getItem('coco.speakerDeviceId') === '',
    null,
    { timeout: 10_000 },
  );

  // Leave cleanly stops an active loopback test.
  await page.evaluate(() => document.querySelector('#mic-test-toggle').click());
  await page.waitForFunction(
    () => document.querySelector('#mic-test-toggle')?.getAttribute('aria-pressed') === 'true',
    null,
    { timeout: 30_000, polling: 100 },
  );
  await page.evaluate(() => document.querySelector('#leave').click());
  await page.waitForFunction(
    () => window.audioProbe.tracks.every((track) => track.readyState === 'ended'),
    null,
    { timeout: 10_000 },
  );
  assert.deepEqual(errors, []);
  await context.close();
});

test('audio settings degrade gracefully when AudioContext.prototype.setSinkId is unavailable', {
  timeout: 120_000,
}, async (t) => {
  const { origin, stop } = await startCityServer();
  t.after(stop);
  const browser = await launchBrowser({
    fakeMediaDevice: true,
    args: ['--use-fake-ui-for-media-stream'],
  });
  t.after(() => browser.close());

  const noSinkContext = await browser.newContext({
    permissions: ['microphone'],
    viewport: { width: 520, height: 420 },
    deviceScaleFactor: 0.25,
  });
  const noSinkPage = await noSinkContext.newPage();
  const noSinkErrors = [];
  noSinkPage.on('pageerror', (error) => noSinkErrors.push(error.message));
  await noSinkPage.addInitScript(() => {
    delete AudioContext.prototype.setSinkId;
  });
  await joinVisitor(noSinkPage, {
    origin,
    name: 'Hector',
    clickStrategy: 'dispatchEvent',
    readyLocator: noSinkPage.locator('#audio-settings'),
    readyState: 'visible',
    readyTimeout: 25_000,
  });
  await openSettingsPopover(noSinkPage);
  const noSinkState = await noSinkPage.evaluate(() => ({
    speakerSelectHidden: document.querySelector('#speaker-device')?.hidden,
    speakerUnsupportedHidden: document.querySelector('#speaker-unsupported')?.hidden,
    speakerTestHidden: document.querySelector('#speaker-test')?.hidden,
    micTestHidden: document.querySelector('#mic-test-toggle')?.hidden,
    musicSliderHidden: document.querySelector('#music-volume')?.hidden,
    voiceSliderHidden: document.querySelector('#voice-volume')?.hidden,
  }));
  assert.deepEqual(noSinkState, {
    speakerSelectHidden: true,
    speakerUnsupportedHidden: false,
    speakerTestHidden: false,
    micTestHidden: false,
    musicSliderHidden: false,
    voiceSliderHidden: false,
  });
  assert.deepEqual(noSinkErrors, []);
  await noSinkContext.close();
});

test('inline microphone recovery card guides denied/missing mic recovery, switches locale, retries, dismisses, and auto-recovers on permission change', {
  timeout: 180_000,
}, async (t) => {
  const { origin, stop } = await startCityServer();
  t.after(stop);
  const browser = await launchBrowser({
    fakeMediaDevice: true,
    args: ['--use-fake-ui-for-media-stream'],
  });
  t.after(() => browser.close());

  const context = await browser.newContext({
    permissions: ['microphone'],
    viewport: { width: 680, height: 400 },
    deviceScaleFactor: 0.25,
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await page.addInitScript(() => {
    window.micRecoveryProbe = {
      mode: 'denied',
      attempts: 0,
      permissionStatus: { state: 'denied', onchange: null },
    };
    const probe = window.micRecoveryProbe;
    const origGetUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      probe.attempts++;
      if (probe.mode === 'denied') {
        throw new DOMException('Permission denied', 'NotAllowedError');
      }
      if (probe.mode === 'noDevice') {
        throw new DOMException('Requested device not found', 'NotFoundError');
      }
      return origGetUserMedia(constraints);
    };
    Object.defineProperty(navigator, 'permissions', {
      configurable: true,
      value: {
        query: async (desc) => {
          if (desc?.name === 'microphone') return probe.permissionStatus;
          return { state: 'granted', onchange: null };
        },
      },
    });
  });

  await joinVisitor(page, {
    origin,
    name: 'Hector',
    gotoOptions: { waitUntil: 'domcontentloaded' },
    joinReadyTimeout: 90_000,
    clickStrategy: 'dispatchEvent',
    readyLocator: null,
  });
  await page.waitForFunction(
    () =>
      document.getElementById('hud') &&
      !document.getElementById('hud').hidden &&
      Boolean(document.getElementById('mic-toggle')),
    null,
    { timeout: 15_000 },
  );

  // The locale toggle lives in the deferred Settings popover; mount it once up front.
  await openSettingsPopover(page);
  await page.evaluate(() => {
    document.getElementById('audio-settings').open = false;
  });

  const readCardState = () =>
    page.evaluate(() => {
      const card = document.getElementById('mic-recovery');
      return {
        cardHidden: !card || card.hidden,
        reason: card?.dataset.reason ?? null,
        title: document.getElementById('mic-recovery-title')?.textContent ?? '',
        steps: document.getElementById('mic-recovery-steps')?.textContent ?? '',
        retryHidden: document.getElementById('mic-retry')?.hidden ?? true,
        retryText: document.getElementById('mic-retry')?.textContent ?? '',
        dismissText: document.getElementById('mic-dismiss')?.textContent ?? '',
        micStatusText: document.getElementById('mic-status').textContent,
        micPressed: document.getElementById('mic-toggle').getAttribute('aria-pressed'),
      };
    });

  assert.equal((await readCardState()).cardHidden, true);

  // 1. Trigger NotAllowedError -> inline recovery card appears with unlock guide, Retry, and Dismiss.
  await page.evaluate(() => document.getElementById('mic-toggle').click());
  await page.waitForFunction(
    () => {
      const card = document.getElementById('mic-recovery');
      return Boolean(card && !card.hidden);
    },
    null,
    {
      timeout: 10_000,
    },
  );
  const deniedState = await readCardState();
  assert.equal(deniedState.reason, 'denied');
  assert.equal(deniedState.title, 'Microphone permission denied.');
  assert.match(deniedState.steps, /address bar/i);
  assert.equal(deniedState.retryHidden, false);
  assert.equal(deniedState.micStatusText, '');

  if (process.env.MIC_RECOVERY_SCREENSHOT) {
    await page.screenshot({ path: process.env.MIC_RECOVERY_SCREENSHOT });
  }

  // 2. Switching locale to Korean re-renders recovery card copy and buttons cleanly.
  await page.evaluate(() => {
    document.getElementById('hud-locale-toggle').click();
  });
  await page.waitForFunction(
    () => document.documentElement.lang === 'ko' && /[가-힣]/.test(document.title),
    null,
    { timeout: 10_000 },
  );
  const koState = await readCardState();
  assert.equal(koState.title, '마이크 권한이 거부되었습니다.');
  assert.match(koState.steps, /주소창/);
  assert.equal(koState.retryText, '마이크 다시 시도');
  assert.equal(koState.dismissText, '닫기');
  await page.evaluate(() => {
    document.getElementById('hud-locale-toggle').click();
  });
  await page.waitForFunction(
    () => document.documentElement.lang === 'en' && !/[가-힣]/.test(document.title),
    null,
    { timeout: 10_000 },
  );
  assert.equal((await readCardState()).title, 'Microphone permission denied.');

  // 3. Automatic permission recovery via navigator.permissions onchange clears voice.denied card
  //    without stealing focus when focus is outside #mic-recovery.
  await page.evaluate(() => document.getElementById('leave').focus());
  await page.evaluate(() => {
    window.micRecoveryProbe.permissionStatus.state = 'granted';
    window.micRecoveryProbe.permissionStatus.onchange?.();
  });
  await page.waitForFunction(() => document.getElementById('mic-recovery').hidden, null, {
    timeout: 6_000,
  });
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'leave');

  // 3b. Automatic permission recovery restores focus to #mic-toggle when #mic-dismiss has focus.
  await page.evaluate(() => {
    window.micRecoveryProbe.permissionStatus.state = 'denied';
    window.micRecoveryProbe.mode = 'denied';
    document.getElementById('mic-toggle').click();
  });
  await page.waitForFunction(() => !document.getElementById('mic-recovery').hidden, null, {
    timeout: 10_000,
  });
  await page.evaluate(() => document.getElementById('mic-dismiss').focus());
  await page.evaluate(() => {
    window.micRecoveryProbe.permissionStatus.state = 'granted';
    window.micRecoveryProbe.permissionStatus.onchange?.();
  });
  await page.waitForFunction(() => document.getElementById('mic-recovery').hidden, null, {
    timeout: 6_000,
  });
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'mic-toggle');

  // 4. NotFoundError shows distinct noDevice guidance, and keyboard Dismiss restores focus to #mic-toggle.
  await page.evaluate(() => {
    window.micRecoveryProbe.mode = 'noDevice';
    document.getElementById('mic-toggle').click();
  });
  await page.waitForFunction(() => !document.getElementById('mic-recovery').hidden, null, {
    timeout: 10_000,
  });
  const noDeviceState = await readCardState();
  assert.equal(noDeviceState.reason, 'noDevice');
  assert.equal(noDeviceState.title, 'No microphone found.');
  assert.match(noDeviceState.steps, /Connect a microphone/i);
  assert.equal(noDeviceState.retryHidden, false);
  await page.evaluate(() => document.getElementById('mic-dismiss').focus());
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.getElementById('mic-recovery').hidden, null, {
    timeout: 6_000,
  });
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'mic-toggle');

  // 5. Keyboard Retry microphone button re-attempts capture, recovers to Mic on, and restores focus to #mic-toggle.
  await page.evaluate(() => {
    window.micRecoveryProbe.mode = 'denied';
    document.getElementById('mic-toggle').click();
  });
  await page.waitForFunction(() => !document.getElementById('mic-recovery').hidden, null, {
    timeout: 10_000,
  });
  await page.evaluate(() => {
    window.micRecoveryProbe.mode = 'allow';
    document.getElementById('mic-retry').focus();
  });
  await page.keyboard.press('Space');
  await page.waitForFunction(
    () =>
      document.getElementById('mic-recovery').hidden &&
      document.getElementById('mic-toggle')?.getAttribute('aria-pressed') === 'true',
    null,
    { timeout: 30_000, polling: 100 },
  );
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'mic-toggle');

  // 6. Cleanly turn off mic (ending the capture), cycle #mic-mode, and verify
  //    voice.unsupported hides #mic-retry on the next capture attempt.
  await page.evaluate(() => document.getElementById('mic-toggle').click());
  await page.waitForFunction(
    () => document.getElementById('mic-toggle')?.getAttribute('aria-pressed') === 'false',
    null,
    { timeout: 10_000 },
  );
  await page.evaluate(() => {
    const select = document.querySelector('#mic-mode');
    select.value = 'ptt';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    select.value = 'toggle';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: undefined,
    });
    document.getElementById('mic-toggle').click();
  });
  await page.waitForFunction(() => !document.getElementById('mic-recovery').hidden, null, {
    timeout: 10_000,
  });
  const unsupportedState = await readCardState();
  assert.equal(unsupportedState.reason, 'unsupported');
  assert.equal(unsupportedState.retryHidden, true);

  await page.evaluate(() => document.getElementById('leave').click());
  assert.deepEqual(errors, []);
});

test('touch push-to-talk button transmits while held, survives joystick drag, and returns to standby on release or pointercancel', {
  timeout: 180_000,
}, async (t) => {
  const { origin, stop } = await startCityServer();
  t.after(stop);
  const browser = await launchBrowser({ fakeMediaDevice: true });
  t.after(() => browser.close());

  const context = await browser.newContext({
    permissions: ['microphone'],
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 0.25,
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const traffic = { sent: 0, micPackets: [], moves: 0 };
  page.on('websocket', (ws) => {
    ws.on('framesent', ({ payload }) => {
      if (Buffer.isBuffer(payload)) {
        traffic.sent++;
      } else {
        try {
          const packet = JSON.parse(payload);
          if (packet.type === 'mic') traffic.micPackets.push(packet.enabled);
          else if (packet.type === 'move') traffic.moves++;
        } catch {}
      }
    });
  });

  await page.addInitScript(() => {
    window.touchPttProbe = { tracks: [], livePoliteAnnouncements: [] };
    const origGetUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await origGetUserMedia(constraints);
      window.touchPttProbe.tracks.push(...stream.getAudioTracks());
      return stream;
    };
    const recordLivePolite = () => {
      const el = document.getElementById('hud-live-polite');
      const text = el?.textContent?.trim();
      if (text) window.touchPttProbe.livePoliteAnnouncements.push(text);
    };
    document.addEventListener('DOMContentLoaded', () => {
      const el = document.getElementById('hud-live-polite');
      if (!el) return;
      recordLivePolite();
      new MutationObserver(recordLivePolite).observe(el, {
        childList: true,
        characterData: true,
        subtree: true,
      });
    });
  });

  const touchPtt = page.locator('#touch-ptt');
  const micModeSelect = page.locator('#mic-mode');

  await joinVisitor(page, {
    origin,
    name: 'Sofia',
    gotoOptions: { waitUntil: 'domcontentloaded' },
    joinReadyTimeout: 90_000,
    clickStrategy: 'dispatchEvent',
    readyLocator: null,
  });
  await page.waitForFunction(
    () =>
      document.getElementById('hud') &&
      !document.getElementById('hud').hidden &&
      Boolean(document.getElementById('mic-toggle')),
    null,
    { timeout: 25_000 },
  );

  // In default toggle mode on a touch viewport, #touch-ptt must stay hidden.
  assert.equal(await touchPtt.isVisible(), false);

  // Open Settings, verify touch-specific PTT option copy, and select push-to-talk.
  await openSettingsPopover(page);
  const pttOptionText = await micModeSelect.locator('option[value="ptt"]').textContent();
  assert.match(pttOptionText, /Hold button/i);
  assert.doesNotMatch(pttOptionText, /Hold B\b/);
  await page.evaluate(() => {
    const select = document.getElementById('mic-mode');
    select.value = 'ptt';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('audio-settings').open = false;
  });

  // #touch-ptt should now be visible with >= 44px touch target.
  await touchPtt.waitFor({ state: 'visible', timeout: 10_000 });
  const pttBox = await touchPtt.boundingBox();
  assert.ok(pttBox.width >= 44 && pttBox.height >= 44, 'touch PTT button must be at least 44x44px');
  assert.equal(await touchPtt.getAttribute('aria-pressed'), 'false');
  assert.equal(await page.locator('#touch-ptt-label').textContent(), 'Hold to talk');

  // Press and hold #touch-ptt -> transitions to live and transmits audio frames.
  const sentBeforeHold = traffic.sent;
  await page.evaluate(() => {
    window.touchPttProbe.livePoliteAnnouncements.length = 0;
    const btn = document.getElementById('touch-ptt');
    const rect = btn.getBoundingClientRect();
    btn.dispatchEvent(
      new PointerEvent('pointerdown', {
        pointerId: 11,
        pointerType: 'touch',
        button: 0,
        clientX: rect.left + rect.width / 2,
        clientY: rect.top + rect.height / 2,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await page.waitForFunction(
    () => document.getElementById('touch-ptt')?.getAttribute('aria-pressed') === 'true',
    null,
    { timeout: 30_000, polling: 100 },
  );
  assert.equal(await touchPtt.getAttribute('data-state'), 'on');
  assert.equal(await page.locator('#touch-ptt-label').textContent(), 'Hold to talk');
  await page.waitForFunction(
    () =>
      document.getElementById('hud-live-polite')?.textContent === 'Talking' ||
      window.touchPttProbe.livePoliteAnnouncements.includes('Talking'),
    null,
    { timeout: 10_000, polling: 100 },
  );
  await until(() => traffic.sent >= sentBeforeHold + 3);
  assert.equal(traffic.micPackets.at(-1), true);

  // Simultaneous joystick drag with a second pointerId moves without dropping PTT.
  const movesBeforeDrag = traffic.moves;
  await page.evaluate(() => {
    const stick = document.getElementById('joystick');
    const rect = stick.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    stick.dispatchEvent(
      new PointerEvent('pointerdown', {
        pointerId: 22,
        pointerType: 'touch',
        button: 0,
        clientX: cx,
        clientY: cy,
        bubbles: true,
        cancelable: true,
      }),
    );
    stick.dispatchEvent(
      new PointerEvent('pointermove', {
        pointerId: 22,
        pointerType: 'touch',
        button: 0,
        clientX: cx,
        clientY: cy - 45,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await until(() => traffic.moves > movesBeforeDrag);
  assert.equal(
    await touchPtt.getAttribute('aria-pressed'),
    'true',
    'joystick drag must not drop touch PTT hold',
  );
  await page.evaluate(() => {
    const stick = document.getElementById('joystick');
    stick.dispatchEvent(
      new PointerEvent('pointerup', {
        pointerId: 22,
        pointerType: 'touch',
        button: 0,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  assert.equal(
    await touchPtt.getAttribute('aria-pressed'),
    'true',
    'releasing joystick must not drop touch PTT hold',
  );

  // Releasing #touch-ptt returns to standby, suppresses any trailing click, gates audio frames, and announces standby copy.
  await page.evaluate(() => {
    window.touchPttProbe.livePoliteAnnouncements.length = 0;
    const btn = document.getElementById('touch-ptt');
    btn.dispatchEvent(
      new PointerEvent('pointerup', {
        pointerId: 11,
        pointerType: 'touch',
        button: 0,
        bubbles: true,
        cancelable: true,
      }),
    );
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
  await page.waitForFunction(
    () => document.getElementById('touch-ptt')?.dataset.state === 'standby',
    null,
    { timeout: 10_000, polling: 100 },
  );
  assert.equal(await touchPtt.getAttribute('aria-pressed'), 'false');
  assert.equal(await page.locator('#touch-ptt-label').textContent(), 'Hold to talk');
  await page.waitForFunction(
    () =>
      /Hold the Hold to talk button to speak/i.test(
        document.getElementById('hud-live-polite')?.textContent ?? '',
      ) ||
      window.touchPttProbe.livePoliteAnnouncements.some((text) =>
        /Hold the Hold to talk button to speak/i.test(text),
      ),
    null,
    { timeout: 10_000, polling: 100 },
  );
  assert.equal(traffic.micPackets.at(-1), false);
  const statusText = await page.locator('#mic-status').textContent();
  assert.match(statusText, /Hold the Hold to talk button to speak/i);
  assert.doesNotMatch(statusText, /Hold B\b/);
  const sentAfterRelease = traffic.sent;
  await delay(200);
  assert.equal(traffic.sent, sentAfterRelease, 'releasing #touch-ptt must gate outgoing frames');

  // Holding #touch-ptt again and firing pointercancel returns cleanly to standby.
  const sentBeforeCancelHold = traffic.sent;
  await page.evaluate(() => {
    const btn = document.getElementById('touch-ptt');
    btn.dispatchEvent(
      new PointerEvent('pointerdown', {
        pointerId: 33,
        pointerType: 'touch',
        button: 0,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await until(() => traffic.sent >= sentBeforeCancelHold + 2);
  await page.evaluate(() => {
    const btn = document.getElementById('touch-ptt');
    btn.dispatchEvent(
      new PointerEvent('pointercancel', {
        pointerId: 33,
        pointerType: 'touch',
        button: 0,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await page.waitForFunction(
    () => document.getElementById('touch-ptt')?.dataset.state === 'standby',
    null,
    { timeout: 10_000, polling: 100 },
  );
  assert.equal(await touchPtt.getAttribute('aria-pressed'), 'false');
  const sentAfterCancel = traffic.sent;
  await delay(200);
  assert.equal(traffic.sent, sentAfterCancel, 'pointercancel must stop transmitting audio frames');

  // Keyboard Space hold and release on focused #touch-ptt (ignoring repeat keydown).
  const readTouchPttState = () =>
    page.evaluate(() => {
      const btn = document.getElementById('touch-ptt');
      return {
        pressed: btn?.getAttribute('aria-pressed'),
        state: btn?.dataset.state,
        label: document.getElementById('touch-ptt-label')?.textContent,
      };
    });

  const sentBeforeSpaceHold = traffic.sent;
  await page.evaluate(() => {
    const btn = document.getElementById('touch-ptt');
    btn.focus();
    btn.dispatchEvent(
      new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }),
    );
    btn.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: ' ',
        code: 'Space',
        repeat: true,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await page.waitForFunction(
    () => document.getElementById('touch-ptt')?.getAttribute('aria-pressed') === 'true',
    null,
    { timeout: 10_000, polling: 100 },
  );
  assert.deepEqual(await readTouchPttState(), {
    pressed: 'true',
    state: 'on',
    label: 'Hold to talk',
  });
  await until(() => traffic.sent >= sentBeforeSpaceHold + 2);
  await page.evaluate(() => {
    const btn = document.getElementById('touch-ptt');
    btn.dispatchEvent(
      new KeyboardEvent('keyup', { key: ' ', code: 'Space', bubbles: true, cancelable: true }),
    );
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
  await page.waitForFunction(
    () => document.getElementById('touch-ptt')?.dataset.state === 'standby',
    null,
    { timeout: 10_000, polling: 100 },
  );
  assert.equal((await readTouchPttState()).pressed, 'false');

  // Keyboard Enter hold and release on focused #touch-ptt.
  const sentBeforeEnterHold = traffic.sent;
  await page.evaluate(() => {
    const btn = document.getElementById('touch-ptt');
    btn.focus();
    btn.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await page.waitForFunction(
    () => document.getElementById('touch-ptt')?.getAttribute('aria-pressed') === 'true',
    null,
    { timeout: 10_000, polling: 100 },
  );
  assert.equal((await readTouchPttState()).label, 'Hold to talk');
  await until(() => traffic.sent >= sentBeforeEnterHold + 2);
  await page.evaluate(() => {
    const btn = document.getElementById('touch-ptt');
    btn.dispatchEvent(
      new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }),
    );
  });
  await page.waitForFunction(
    () => document.getElementById('touch-ptt')?.dataset.state === 'standby',
    null,
    { timeout: 10_000, polling: 100 },
  );
  assert.equal((await readTouchPttState()).pressed, 'false');

  // Blur during an active keyboard hold safely releases transmission.
  await page.evaluate(() => {
    const btn = document.getElementById('touch-ptt');
    btn.focus();
    btn.dispatchEvent(
      new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }),
    );
  });
  await page.waitForFunction(
    () => document.getElementById('touch-ptt')?.getAttribute('aria-pressed') === 'true',
    null,
    { timeout: 10_000, polling: 100 },
  );
  await page.evaluate(() => {
    document.getElementById('touch-ptt').blur();
  });
  await page.waitForFunction(
    () => document.getElementById('touch-ptt')?.dataset.state === 'standby',
    null,
    { timeout: 10_000, polling: 100 },
  );
  assert.equal((await readTouchPttState()).pressed, 'false');

  // Synthetic click toggles transmission on and off for switch access / screen-reader double-tap.
  const sentBeforeClickToggle = traffic.sent;
  await page.evaluate(() => {
    document.getElementById('touch-ptt').click();
  });
  await page.waitForFunction(
    () => document.getElementById('touch-ptt')?.getAttribute('aria-pressed') === 'true',
    null,
    { timeout: 10_000, polling: 100 },
  );
  assert.deepEqual(await readTouchPttState(), {
    pressed: 'true',
    state: 'on',
    label: 'Hold to talk',
  });
  await until(() => traffic.sent >= sentBeforeClickToggle + 2);
  await page.evaluate(() => {
    document.getElementById('touch-ptt').click();
  });
  await page.waitForFunction(
    () => document.getElementById('touch-ptt')?.dataset.state === 'standby',
    null,
    { timeout: 10_000, polling: 100 },
  );
  assert.equal((await readTouchPttState()).pressed, 'false');

  // Escape cancels an active click-toggled transmission.
  await page.evaluate(() => {
    document.getElementById('touch-ptt').click();
  });
  await page.waitForFunction(
    () => document.getElementById('touch-ptt')?.getAttribute('aria-pressed') === 'true',
    null,
    { timeout: 10_000, polling: 100 },
  );
  await page.evaluate(() => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }),
    );
  });
  await page.waitForFunction(
    () => document.getElementById('touch-ptt')?.dataset.state === 'standby',
    null,
    { timeout: 10_000, polling: 100 },
  );
  assert.equal((await readTouchPttState()).pressed, 'false');

  // Switching to pad touch mode keeps #touch-ptt visible.
  await page.evaluate(() => document.getElementById('touch-mode-toggle').click());
  assert.equal(await page.locator('#touch-controls').getAttribute('data-mode'), 'pad');
  assert.equal(await touchPtt.isVisible(), true);

  // Switching #mic-mode back to toggle hides #touch-ptt and tears down audio tracks.
  await page.evaluate(() => {
    const select = document.getElementById('mic-mode');
    select.value = 'toggle';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  assert.equal(await touchPtt.isVisible(), false);
  assert.equal(await page.evaluate(() => window.touchPttProbe.tracks.at(-1)?.readyState), 'ended');

  await page.evaluate(() => document.getElementById('leave').click());
  assert.deepEqual(errors, []);
});

test('ghost toggle and touch ghost support click toggles, pointer-hold click suppression, blur persistence, walking without character shortcuts, Escape exit, and polite announcements', {
  timeout: 180_000,
}, async (t) => {
  const { origin, stop } = await startCityServer();
  t.after(stop);
  const browser = await launchBrowser();
  t.after(() => browser.close());

  const installLivePoliteObserver = () => {
    window.ghostProbe = { livePoliteAnnouncements: [] };
    const recordLivePolite = () => {
      const el = document.getElementById('hud-live-polite');
      const text = el?.textContent?.trim();
      if (text) window.ghostProbe.livePoliteAnnouncements.push(text);
    };
    document.addEventListener('DOMContentLoaded', () => {
      const el = document.getElementById('hud-live-polite');
      if (!el) return;
      recordLivePolite();
      new MutationObserver(recordLivePolite).observe(el, {
        childList: true,
        characterData: true,
        subtree: true,
      });
    });
  };

  const waitForPoliteAnnouncement = async (page, fromIndex, pattern) => {
    try {
      await page.waitForFunction(
        ({ startIndex, source, flags }) => {
          const regex = new RegExp(source, flags);
          return (
            window.ghostProbe?.livePoliteAnnouncements
              ?.slice(startIndex)
              .some((msg) => regex.test(msg)) ?? false
          );
        },
        { startIndex: fromIndex, source: pattern.source, flags: pattern.flags },
        { timeout: 10_000, polling: 100 },
      );
    } catch (error) {
      const announcements = await page
        .evaluate(() => [...(window.ghostProbe?.livePoliteAnnouncements ?? [])])
        .catch(() => null);
      if (announcements !== null) {
        throw new Error(
          `Timed out waiting for polite announcement ${pattern} from index ${fromIndex}; got: ${JSON.stringify(announcements)}`,
          { cause: error },
        );
      }
      throw error;
    }
  };

  // 1. Desktop #ghost-toggle verification
  const desktopContext = await browser.newContext({
    viewport: { width: 680, height: 480 },
    deviceScaleFactor: 0.25,
  });
  t.after(() => desktopContext.close());
  const desktopPage = await desktopContext.newPage();
  const desktopErrors = [];
  desktopPage.on('pageerror', (error) => desktopErrors.push(error.message));
  const desktopTraffic = { moves: 0 };
  desktopPage.on('websocket', (ws) => {
    ws.on('framesent', ({ payload }) => {
      if (typeof payload !== 'string') return;
      try {
        const packet = JSON.parse(payload);
        if (packet.type === 'move') desktopTraffic.moves++;
      } catch {}
    });
  });
  await desktopPage.addInitScript(installLivePoliteObserver);

  await joinVisitor(desktopPage, {
    origin,
    name: 'Elena',
    gotoOptions: { waitUntil: 'domcontentloaded' },
    joinReadyTimeout: 90_000,
    clickStrategy: 'dispatchEvent',
    readyLocator: null,
  });
  await desktopPage.waitForFunction(
    () =>
      document.getElementById('hud') &&
      !document.getElementById('hud').hidden &&
      Boolean(document.getElementById('ghost-toggle')),
    null,
    { timeout: 25_000 },
  );

  const readDesktopGhostState = () =>
    desktopPage.evaluate(() => {
      const btn = document.getElementById('ghost-toggle');
      const pill = document.getElementById('ghost-mode-pill');
      const label = document.getElementById('ghost-mode-label');
      return {
        pressed: btn?.getAttribute('aria-pressed'),
        state: btn?.dataset.state,
        pillHidden: pill?.hidden,
        pillRole: pill?.getAttribute('role'),
        pillAriaLive: pill?.getAttribute('aria-live'),
        pillLabel: label?.textContent?.trim(),
        announcements: [...window.ghostProbe.livePoliteAnnouncements],
      };
    });

  // #ghost-mode-pill stays a visual indicator without duplicate live-region semantics.
  const initialDesktop = await readDesktopGhostState();
  assert.equal(initialDesktop.pressed, 'false');
  assert.equal(initialDesktop.pillHidden, true);
  assert.equal(initialDesktop.pillRole, null);
  assert.equal(initialDesktop.pillAriaLive, null);

  // Turn Character Shortcuts off first so KeyG is unavailable; #ghost-toggle must still allow walking in Ghost mode.
  await openSettingsPopover(desktopPage);
  await desktopPage.evaluate(() => {
    const shortcutsToggle = document.getElementById('shortcuts-toggle');
    if (shortcutsToggle?.getAttribute('aria-pressed') !== 'false') {
      shortcutsToggle.click();
    }
    document.getElementById('audio-settings').open = false;
    document.getElementById('world').focus();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyG', key: 'g', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyG', key: 'g', bubbles: true }));
  });
  assert.equal((await readDesktopGhostState()).pressed, 'false');

  // Synthetic click toggles Ghost on, renders toggle pill copy, and announces politely.
  const announcementsBeforeOn = (await readDesktopGhostState()).announcements.length;
  await desktopPage.evaluate(() => {
    const btn = document.getElementById('ghost-toggle');
    btn.focus();
    btn.click();
  });
  await desktopPage.waitForFunction(
    () => document.getElementById('ghost-toggle')?.getAttribute('aria-pressed') === 'true',
    null,
    { timeout: 10_000, polling: 100 },
  );
  await waitForPoliteAnnouncement(
    desktopPage,
    announcementsBeforeOn,
    /Ghost pass-through enabled/i,
  );
  const afterClickOn = await readDesktopGhostState();
  assert.equal(afterClickOn.state, 'on');
  assert.equal(afterClickOn.pillHidden, false);
  assert.equal(afterClickOn.pillLabel, 'Ghost pass-through · Press Ghost or Esc to resume');
  assert.ok(
    afterClickOn.announcements
      .slice(announcementsBeforeOn)
      .some((msg) => /Ghost pass-through enabled/i.test(msg)),
    `expected Ghost enabled announcement in #hud-live-polite, got: ${JSON.stringify(afterClickOn.announcements)}`,
  );

  // Blurring #ghost-toggle to focus the canvas preserves Ghost mode and allows walking with Character Shortcuts off.
  await desktopPage.evaluate(() => {
    document.getElementById('ghost-toggle').blur();
    document.getElementById('world').focus();
  });
  const afterBlur = await readDesktopGhostState();
  assert.equal(afterBlur.pressed, 'true');
  assert.equal(afterBlur.pillHidden, false);

  const movesBeforeWalk = desktopTraffic.moves;
  await desktopPage.keyboard.down('ArrowUp');
  await until(() => desktopTraffic.moves > movesBeforeWalk, 10_000);
  await desktopPage.keyboard.up('ArrowUp');
  assert.equal((await readDesktopGhostState()).pressed, 'true');

  // Second synthetic click toggles Ghost off and announces politely.
  const announcementsBeforeOff = (await readDesktopGhostState()).announcements.length;
  await desktopPage.evaluate(() => {
    document.getElementById('ghost-toggle').click();
  });
  await desktopPage.waitForFunction(
    () => document.getElementById('ghost-toggle')?.getAttribute('aria-pressed') === 'false',
    null,
    { timeout: 10_000, polling: 100 },
  );
  await waitForPoliteAnnouncement(
    desktopPage,
    announcementsBeforeOff,
    /Ghost pass-through disabled/i,
  );
  const afterClickOff = await readDesktopGhostState();
  assert.equal(afterClickOff.state, 'off');
  assert.equal(afterClickOff.pillHidden, true);
  assert.ok(
    afterClickOff.announcements
      .slice(announcementsBeforeOff)
      .some((msg) => /Ghost pass-through disabled/i.test(msg)),
    `expected Ghost disabled announcement in #hud-live-polite, got: ${JSON.stringify(afterClickOff.announcements)}`,
  );

  // Native keyboard activation (Enter) on focused #ghost-toggle toggles Ghost on, and Escape cancels it.
  await desktopPage.evaluate(() => {
    document.getElementById('ghost-toggle').focus();
  });
  await desktopPage.keyboard.press('Enter');
  await desktopPage.waitForFunction(
    () => document.getElementById('ghost-toggle')?.getAttribute('aria-pressed') === 'true',
    null,
    { timeout: 10_000, polling: 100 },
  );
  await desktopPage.evaluate(() => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }),
    );
  });
  await desktopPage.waitForFunction(
    () => document.getElementById('ghost-toggle')?.getAttribute('aria-pressed') === 'false',
    null,
    { timeout: 10_000, polling: 100 },
  );
  assert.equal((await readDesktopGhostState()).pillHidden, true);

  // Pointer hold on #ghost-toggle uses hold pill copy and suppresses the trailing click on release.
  await desktopPage.evaluate(() => {
    const btn = document.getElementById('ghost-toggle');
    btn.dispatchEvent(
      new PointerEvent('pointerdown', {
        pointerId: 11,
        pointerType: 'mouse',
        button: 0,
        buttons: 1,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await desktopPage.waitForFunction(
    () => document.getElementById('ghost-toggle')?.getAttribute('aria-pressed') === 'true',
    null,
    { timeout: 10_000, polling: 100 },
  );
  assert.equal((await readDesktopGhostState()).pillLabel, 'Ghost pass-through · Release to resume');
  await desktopPage.evaluate(() => {
    const btn = document.getElementById('ghost-toggle');
    btn.dispatchEvent(
      new PointerEvent('pointerup', {
        pointerId: 11,
        pointerType: 'mouse',
        button: 0,
        buttons: 0,
        bubbles: true,
        cancelable: true,
      }),
    );
    btn.click();
  });
  await desktopPage.waitForTimeout(30);
  const afterPointerRelease = await readDesktopGhostState();
  assert.equal(afterPointerRelease.pressed, 'false');
  assert.equal(afterPointerRelease.pillHidden, true);

  // After the zero-delay suppression reset, synthetic click toggles Ghost on again.
  await desktopPage.evaluate(() => {
    document.getElementById('ghost-toggle').click();
  });
  await desktopPage.waitForFunction(
    () => document.getElementById('ghost-toggle')?.getAttribute('aria-pressed') === 'true',
    null,
    { timeout: 10_000, polling: 100 },
  );
  await desktopPage.evaluate(() => {
    document.getElementById('leave').click();
  });
  assert.deepEqual(desktopErrors, []);
  await desktopContext.close();

  // 2. Mobile/touch #touch-ghost verification
  const touchContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 0.25,
    hasTouch: true,
    isMobile: true,
  });
  t.after(() => touchContext.close());
  const touchPage = await touchContext.newPage();
  const touchErrors = [];
  touchPage.on('pageerror', (error) => touchErrors.push(error.message));
  await touchPage.addInitScript(installLivePoliteObserver);

  await joinVisitor(touchPage, {
    origin,
    name: 'Mateo',
    gotoOptions: { waitUntil: 'domcontentloaded' },
    joinReadyTimeout: 90_000,
    clickStrategy: 'dispatchEvent',
    readyLocator: null,
  });
  await touchPage.waitForFunction(
    () =>
      document.getElementById('hud') &&
      !document.getElementById('hud').hidden &&
      Boolean(document.getElementById('touch-ghost')),
    null,
    { timeout: 25_000 },
  );

  const readTouchGhostState = () =>
    touchPage.evaluate(() => {
      const btn = document.getElementById('touch-ghost');
      const pill = document.getElementById('ghost-mode-pill');
      const label = document.getElementById('ghost-mode-label');
      return {
        pressed: btn?.getAttribute('aria-pressed'),
        state: btn?.dataset.state,
        pillHidden: pill?.hidden,
        pillLabel: label?.textContent?.trim(),
        announcements: [...window.ghostProbe.livePoliteAnnouncements],
      };
    });

  // Synthetic click toggles #touch-ghost on, updates pill copy, announces politely, and persists across blur.
  const touchAnnouncementsBeforeOn = (await readTouchGhostState()).announcements.length;
  await touchPage.evaluate(() => {
    document.getElementById('touch-ghost').click();
  });
  await touchPage.waitForFunction(
    () => document.getElementById('touch-ghost')?.getAttribute('aria-pressed') === 'true',
    null,
    { timeout: 10_000, polling: 100 },
  );
  await touchPage.evaluate(() => {
    document.getElementById('touch-ghost').blur();
  });
  await waitForPoliteAnnouncement(
    touchPage,
    touchAnnouncementsBeforeOn,
    /Ghost pass-through enabled/i,
  );
  const touchAfterOn = await readTouchGhostState();
  assert.equal(touchAfterOn.pressed, 'true');
  assert.equal(touchAfterOn.state, 'on');
  assert.equal(touchAfterOn.pillHidden, false);
  assert.equal(touchAfterOn.pillLabel, 'Ghost pass-through · Press Ghost or Esc to resume');
  assert.ok(
    touchAfterOn.announcements
      .slice(touchAnnouncementsBeforeOn)
      .some((msg) => /Ghost pass-through enabled/i.test(msg)),
    `expected Ghost enabled announcement in #hud-live-polite, got: ${JSON.stringify(touchAfterOn.announcements)}`,
  );

  // Second synthetic click toggles #touch-ghost off and announces politely.
  const touchAnnouncementsBeforeOff = touchAfterOn.announcements.length;
  await touchPage.evaluate(() => {
    document.getElementById('touch-ghost').click();
  });
  await touchPage.waitForFunction(
    () => document.getElementById('touch-ghost')?.getAttribute('aria-pressed') === 'false',
    null,
    { timeout: 10_000, polling: 100 },
  );
  await waitForPoliteAnnouncement(
    touchPage,
    touchAnnouncementsBeforeOff,
    /Ghost pass-through disabled/i,
  );
  const touchAfterOff = await readTouchGhostState();
  assert.equal(touchAfterOff.state, 'off');
  assert.equal(touchAfterOff.pillHidden, true);
  assert.ok(
    touchAfterOff.announcements
      .slice(touchAnnouncementsBeforeOff)
      .some((msg) => /Ghost pass-through disabled/i.test(msg)),
    `expected Ghost disabled announcement in #hud-live-polite, got: ${JSON.stringify(touchAfterOff.announcements)}`,
  );

  // Escape cancels an active click-toggled #touch-ghost state.
  await touchPage.evaluate(() => {
    document.getElementById('touch-ghost').click();
  });
  await touchPage.waitForFunction(
    () => document.getElementById('touch-ghost')?.getAttribute('aria-pressed') === 'true',
    null,
    { timeout: 10_000, polling: 100 },
  );
  await touchPage.evaluate(() => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }),
    );
  });
  await touchPage.waitForFunction(
    () => document.getElementById('touch-ghost')?.getAttribute('aria-pressed') === 'false',
    null,
    { timeout: 10_000, polling: 100 },
  );

  // Pointer press-and-hold on #touch-ghost suppresses the trailing click on release.
  await touchPage.evaluate(() => {
    const btn = document.getElementById('touch-ghost');
    btn.dispatchEvent(
      new PointerEvent('pointerdown', {
        pointerId: 19,
        pointerType: 'touch',
        button: 0,
        buttons: 1,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await touchPage.waitForFunction(
    () => document.getElementById('touch-ghost')?.getAttribute('aria-pressed') === 'true',
    null,
    { timeout: 10_000, polling: 100 },
  );
  assert.equal((await readTouchGhostState()).pillLabel, 'Ghost pass-through · Release to resume');
  await touchPage.evaluate(() => {
    const btn = document.getElementById('touch-ghost');
    btn.dispatchEvent(
      new PointerEvent('pointerup', {
        pointerId: 19,
        pointerType: 'touch',
        button: 0,
        buttons: 0,
        bubbles: true,
        cancelable: true,
      }),
    );
    btn.click();
  });
  await touchPage.waitForTimeout(30);
  const touchAfterPointerRelease = await readTouchGhostState();
  assert.equal(touchAfterPointerRelease.pressed, 'false');
  assert.equal(touchAfterPointerRelease.pillHidden, true);

  await touchPage.evaluate(() => document.getElementById('leave').click());
  assert.deepEqual(touchErrors, []);
});

test('mic test surfaces recovery card for denied/missing mic, retries locally, clears on permission grant, and shows neutral timeout status', {
  timeout: 180_000,
}, async (t) => {
  const { origin, stop } = await startCityServer();
  t.after(stop);
  const browser = await launchBrowser({
    fakeMediaDevice: true,
    args: ['--use-fake-ui-for-media-stream'],
  });
  t.after(() => browser.close());

  const context = await browser.newContext({
    permissions: ['microphone'],
    viewport: { width: 680, height: 480 },
    deviceScaleFactor: 0.25,
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const traffic = { binarySent: 0, micPackets: [] };
  page.on('websocket', (ws) => {
    ws.on('framesent', ({ payload }) => {
      if (Buffer.isBuffer(payload)) {
        traffic.binarySent++;
      } else {
        try {
          const packet = JSON.parse(payload);
          if (packet.type === 'mic') traffic.micPackets.push(packet.enabled);
        } catch {}
      }
    });
  });

  await page.addInitScript(() => {
    window.micTestProbe = {
      mode: 'noDevice',
      fastTimeout: false,
      permissionStatus: { state: 'denied', onchange: null },
    };
    const probe = window.micTestProbe;
    const origSetTimeout = window.setTimeout.bind(window);
    window.setTimeout = (fn, ms, ...args) => {
      const adjusted = probe.fastTimeout && ms === 10_000 ? 150 : ms;
      return origSetTimeout(fn, adjusted, ...args);
    };
    const origGetUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      if (probe.mode === 'denied') {
        throw new DOMException('Permission denied', 'NotAllowedError');
      }
      if (probe.mode === 'noDevice') {
        throw new DOMException('Requested device not found', 'NotFoundError');
      }
      return origGetUserMedia(constraints);
    };
    Object.defineProperty(navigator, 'permissions', {
      configurable: true,
      value: {
        query: async (desc) => {
          if (desc?.name === 'microphone') return probe.permissionStatus;
          return { state: 'granted', onchange: null };
        },
      },
    });
  });

  await joinVisitor(page, {
    origin,
    name: 'Elena',
    gotoOptions: { waitUntil: 'domcontentloaded' },
    joinReadyTimeout: 90_000,
    clickStrategy: 'dispatchEvent',
    readyLocator: null,
  });
  await page.waitForFunction(
    () =>
      document.getElementById('hud') &&
      !document.getElementById('hud').hidden &&
      Boolean(document.getElementById('mic-toggle')),
    null,
    { timeout: 15_000 },
  );

  const readState = () =>
    page.evaluate(() => {
      const card = document.getElementById('mic-recovery');
      return {
        cardHidden: !card || card.hidden,
        reason: card?.dataset.reason ?? null,
        title: document.getElementById('mic-recovery-title')?.textContent ?? '',
        steps: document.getElementById('mic-recovery-steps')?.textContent ?? '',
        retryHidden: document.getElementById('mic-retry')?.hidden ?? true,
        testPressed: document.getElementById('mic-test-toggle').getAttribute('aria-pressed'),
        micPressed: document.getElementById('mic-toggle').getAttribute('aria-pressed'),
        testStatusHidden: document.getElementById('mic-test-status').hidden,
        testStatusText: document.getElementById('mic-test-status').textContent,
        testStatusTone: document.getElementById('mic-test-status').dataset.tone ?? null,
        livePolite: document.getElementById('hud-live-polite')?.textContent ?? '',
      };
    });

  // Open Settings and trigger NotFoundError during mic test.
  await openSettingsPopover(page);
  await page.evaluate(() => document.getElementById('mic-test-toggle').click());
  await page.waitForFunction(
    () => {
      const card = document.getElementById('mic-recovery');
      return Boolean(card && !card.hidden);
    },
    null,
    {
      timeout: 10_000,
    },
  );
  const noDeviceState = await readState();
  assert.equal(noDeviceState.reason, 'noDevice');
  assert.equal(noDeviceState.title, 'No microphone found.');
  assert.match(noDeviceState.steps, /Connect a microphone/i);
  assert.equal(noDeviceState.retryHidden, false);
  assert.equal(noDeviceState.testStatusHidden, false);
  assert.equal(noDeviceState.testStatusText, 'No microphone found.');
  assert.equal(noDeviceState.testStatusTone, 'error');

  if (process.env.MIC_TEST_RECOVERY_SCREENSHOT) {
    await page.screenshot({
      path: process.env.MIC_TEST_RECOVERY_SCREENSHOT,
      animations: 'disabled',
    });
  }

  // Dismissing the recovery card clears both #mic-recovery and recoverable #mic-test-status.
  await page.evaluate(() => document.getElementById('mic-dismiss').click());
  await page.waitForFunction(
    () =>
      document.getElementById('mic-recovery').hidden &&
      document.getElementById('mic-test-status').hidden,
    null,
    { timeout: 6_000 },
  );

  // Trigger NotAllowedError during mic test -> permission grant clears both card and status note.
  await page.evaluate(() => {
    window.micTestProbe.mode = 'denied';
    document.getElementById('mic-test-toggle').click();
  });
  await page.waitForFunction(
    () =>
      !document.getElementById('mic-recovery').hidden &&
      document.getElementById('mic-recovery').dataset.reason === 'denied',
    null,
    { timeout: 10_000 },
  );
  await page.evaluate(() => {
    window.micTestProbe.permissionStatus.state = 'granted';
    window.micTestProbe.permissionStatus.onchange?.();
  });
  await page.waitForFunction(
    () =>
      document.getElementById('mic-recovery').hidden &&
      document.getElementById('mic-test-status').hidden,
    null,
    { timeout: 6_000 },
  );
  assert.match((await readState()).livePolite, /permission restored/i);

  // Trigger NotFoundError again, then click #mic-retry -> restarts local test (not live mic) and shows neutral timeout note.
  await page.evaluate(() => {
    window.micTestProbe.mode = 'noDevice';
    document.getElementById('mic-test-toggle').click();
  });
  await page.waitForFunction(() => !document.getElementById('mic-recovery').hidden, null, {
    timeout: 10_000,
  });
  const binaryBefore = traffic.binarySent;
  const micPacketsBefore = traffic.micPackets.length;
  await page.evaluate(() => {
    window.micTestProbe.mode = 'allow';
    window.micTestProbe.fastTimeout = true;
    document.getElementById('mic-retry').click();
  });
  await page.waitForFunction(
    () =>
      document.getElementById('mic-recovery').hidden &&
      document.getElementById('mic-test-toggle').getAttribute('aria-pressed') === 'false' &&
      !document.getElementById('mic-test-status').hidden &&
      /10 seconds/i.test(document.getElementById('mic-test-status').textContent),
    null,
    { timeout: 60_000, polling: 100 },
  );
  const timeoutState = await readState();
  assert.equal(timeoutState.cardHidden, true);
  assert.equal(timeoutState.micPressed, 'false');
  assert.equal(timeoutState.testPressed, 'false');
  assert.equal(timeoutState.testStatusText, 'Mic test ended after 10 seconds.');
  assert.equal(timeoutState.testStatusTone, null);
  assert.equal(traffic.binarySent, binaryBefore);
  assert.equal(traffic.micPackets.length, micPacketsBefore);

  if (process.env.MIC_TEST_TIMEOUT_SCREENSHOT) {
    await page.screenshot({
      path: process.env.MIC_TEST_TIMEOUT_SCREENSHOT,
      animations: 'disabled',
    });
  }

  // Switching locale to Korean translates timeout copy while keeping neutral tone.
  await page.evaluate(() => document.getElementById('hud-locale-toggle').click());
  await page.waitForFunction(
    () => document.documentElement.lang === 'ko' && /[가-힣]/.test(document.title),
    null,
    { timeout: 10_000 },
  );
  const koTimeout = await readState();
  assert.equal(koTimeout.testStatusText, '10초가 지나 마이크 테스트가 종료되었습니다.');
  assert.equal(koTimeout.testStatusTone, null);

  await page.evaluate(() => document.getElementById('leave').click());
  assert.deepEqual(errors, []);
});

test('remote voices route through per-peer HRTF PannerNode, track peer movement, and disconnect on leave', {
  timeout: 150_000,
}, async (t) => {
  const { origin, stop } = await startCityServer();
  t.after(stop);
  const browser = await launchBrowser({ fakeMediaDevice: true });
  t.after(() => browser.close());

  const peerWire = new WebSocket(`${origin.replace('http:', 'ws:')}/room`, { origin });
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
  const welcome = await peerTake((p) => p.type === 'welcome');
  const startX = welcome.self.x;
  const startNorth = welcome.self.north;
  const startFloor = welcome.self.floor;

  const context = await browser.newContext({
    permissions: ['microphone'],
    viewport: { width: 680, height: 400 },
    deviceScaleFactor: 0.25,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(120_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await page.addInitScript(() => {
    window.spatialProbe = { panners: [], disconnected: 0, listener: null };
    const origCreatePanner = BaseAudioContext.prototype.createPanner;
    BaseAudioContext.prototype.createPanner = function (...args) {
      const panner = origCreatePanner.apply(this, args);
      window.spatialProbe.listener = this.listener;
      window.spatialProbe.panners.push(panner);
      return panner;
    };
    const origDisconnect = PannerNode.prototype.disconnect;
    PannerNode.prototype.disconnect = function (...args) {
      window.spatialProbe.disconnected++;
      return origDisconnect.apply(this, args);
    };
  });

  await joinVisitor(page, {
    origin,
    name: 'Elena',
    gotoOptions: { waitUntil: 'domcontentloaded' },
    joinReadyTimeout: 90_000,
    clickStrategy: 'dispatchEvent',
    readyLocator: null,
  });
  await page.waitForFunction(
    () =>
      document.getElementById('hud') &&
      !document.getElementById('hud').hidden &&
      document.getElementById('voice-toggle')?.getAttribute('aria-pressed') === 'true',
    null,
    { timeout: 15_000 },
  );
  await peerTake((p) => p.type === 'join' && p.player.name === 'Elena');

  // Mateo sends periodic voice frames while active so Elena creates and retains an HRTF PannerNode
  // (voice.js reclaims idle panners after IDLE_PANNER_GRACE_SECONDS = 1.5s of silence).
  peerWire.send(JSON.stringify({ type: 'mic', enabled: true }));
  const voiceFrame = Buffer.alloc(VOICE_SAMPLES, 0x91);
  peerWire.send(voiceFrame);
  const voiceFeed = setInterval(() => {
    if (peerWire.readyState === WebSocket.OPEN) peerWire.send(voiceFrame);
  }, 250);
  t.after(() => clearInterval(voiceFeed));

  await page.waitForFunction(() => window.spatialProbe.panners.length >= 1, null, {
    timeout: 15_000,
    polling: 50,
  });

  const initial = await page.evaluate(() => {
    const p = window.spatialProbe.panners[0];
    const l = window.spatialProbe.listener;
    return {
      count: window.spatialProbe.panners.length,
      panningModel: p.panningModel,
      rolloffFactor: p.rolloffFactor,
      pos: [p.positionX.value, p.positionY.value, p.positionZ.value],
      upY: l?.upY?.value ?? null,
    };
  });
  assert.equal(initial.count, 1);
  assert.equal(initial.panningModel, 'HRTF');
  assert.equal(initial.rolloffFactor, 0);
  assert.equal(initial.upY, 1);

  // Move Mateo within move credit -> PannerNode position updates to (x, floor, -north).
  const movedX = startX + 0.8;
  const movedNorth = startNorth + 0.5;
  peerWire.send(
    JSON.stringify({ type: 'move', x: movedX, north: movedNorth, floor: startFloor, angle: 0 }),
  );
  await page.waitForFunction(
    ([ex, ey, ez]) => {
      const p = window.spatialProbe.panners[0];
      return (
        Math.abs(p.positionX.value - ex) < 0.05 &&
        Math.abs(p.positionY.value - ey) < 0.05 &&
        Math.abs(p.positionZ.value - ez) < 0.05
      );
    },
    [movedX, startFloor, -movedNorth],
    { timeout: 10_000, polling: 50 },
  );

  // Mateo leaves -> peer panner disconnects cleanly.
  clearInterval(voiceFeed);
  peerWire.close();
  await page.waitForFunction(() => window.spatialProbe.disconnected >= 1, null, {
    timeout: 10_000,
    polling: 50,
  });
  assert.deepEqual(errors, []);
});

test('voice processing toggles default on, restart active capture and mic test, and persist across reload', {
  timeout: 180_000,
}, async (t) => {
  const { origin, stop } = await startCityServer();
  t.after(stop);
  const browser = await launchBrowser({
    fakeMediaDevice: true,
    args: ['--use-fake-ui-for-media-stream'],
  });
  t.after(() => browser.close());

  const context = await browser.newContext({
    permissions: ['microphone'],
    viewport: { width: 960, height: 640 },
    deviceScaleFactor: 0.25,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(90_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await page.addInitScript(() => {
    window.voiceProcessingProbe = { calls: [] };
    const origGetUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      window.voiceProcessingProbe.calls.push(structuredClone(constraints));
      return origGetUserMedia(constraints);
    };
  });

  async function joinAndWaitForHud() {
    await joinVisitor(page, {
      origin,
      name: 'Clara',
      gotoOptions: { waitUntil: 'domcontentloaded' },
      joinReadyTimeout: 90_000,
      clickStrategy: 'dispatchEvent',
      readyLocator: null,
    });
    await page.waitForFunction(
      () =>
        document.getElementById('hud') &&
        !document.getElementById('hud').hidden &&
        document.getElementById('mic-toggle')?.getAttribute('aria-pressed') === 'false',
      null,
      { timeout: 30_000, polling: 100 },
    );
  }

  await joinAndWaitForHud();

  // Open Settings -> Audio tab and verify all three voice processing checkboxes default to checked.
  await openSettingsPopover(page);
  await page.evaluate(() => {
    document.getElementById('settings-tab-audio')?.click();
  });
  const initialStates = await page.evaluate(() => ({
    panelVisible: !document.getElementById('settings-panel-audio')?.hidden,
    ec: document.getElementById('voice-echo-cancellation')?.checked,
    ns: document.getElementById('voice-noise-suppression')?.checked,
    agc: document.getElementById('voice-auto-gain-control')?.checked,
  }));
  assert.deepEqual(initialStates, {
    panelVisible: true,
    ec: true,
    ns: true,
    agc: true,
  });

  if (process.env.VOICE_PROCESSING_SCREENSHOT) {
    await page.screenshot({
      path: process.env.VOICE_PROCESSING_SCREENSHOT,
      animations: 'disabled',
    });
  }

  // Enable live mic on fresh profile -> getUserMedia requests all three constraints set to true.
  await page.evaluate(() => document.getElementById('mic-toggle')?.click());
  await page.waitForFunction(
    () =>
      document.getElementById('mic-toggle')?.getAttribute('aria-pressed') === 'true' &&
      window.voiceProcessingProbe.calls.length >= 1,
    null,
    { timeout: 30_000, polling: 100 },
  );
  const firstCall = await page.evaluate(() => window.voiceProcessingProbe.calls.at(-1));
  assert.deepEqual(firstCall, {
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });

  // Uncheck Noise suppression while live capture is active -> restarts capture with updated constraints and persists.
  const callsBeforeNsToggle = await page.evaluate(() => window.voiceProcessingProbe.calls.length);
  await page.evaluate(() => {
    const input = document.getElementById('voice-noise-suppression');
    input.checked = false;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.waitForFunction(
    (prev) =>
      window.voiceProcessingProbe.calls.length > prev &&
      document.getElementById('mic-toggle')?.getAttribute('aria-pressed') === 'true',
    callsBeforeNsToggle,
    { timeout: 30_000, polling: 100 },
  );
  const afterNsToggle = await page.evaluate(() => ({
    constraints: window.voiceProcessingProbe.calls.at(-1),
    stored: window.localStorage.getItem('coco.voiceNoiseSuppression'),
    hudVisible: !document.getElementById('hud').hidden,
  }));
  assert.deepEqual(afterNsToggle, {
    constraints: {
      audio: {
        echoCancellation: true,
        noiseSuppression: false,
        autoGainControl: true,
      },
    },
    stored: 'false',
    hudVisible: true,
  });

  // Start Mic test, then uncheck Echo cancellation -> restarts mic test with updated constraints and persists.
  const callsBeforeTest = await page.evaluate(() => window.voiceProcessingProbe.calls.length);
  await page.evaluate(() => document.getElementById('mic-test-toggle')?.click());
  await page.waitForFunction(
    (prev) =>
      window.voiceProcessingProbe.calls.length > prev &&
      document.getElementById('mic-test-toggle')?.getAttribute('aria-pressed') === 'true',
    callsBeforeTest,
    { timeout: 30_000, polling: 100 },
  );
  const callsBeforeEcToggle = await page.evaluate(() => window.voiceProcessingProbe.calls.length);
  await page.evaluate(() => {
    const input = document.getElementById('voice-echo-cancellation');
    input.checked = false;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.waitForFunction(
    (prev) =>
      window.voiceProcessingProbe.calls.length > prev &&
      document.getElementById('mic-test-toggle')?.getAttribute('aria-pressed') === 'true',
    callsBeforeEcToggle,
    { timeout: 45_000, polling: 100 },
  );
  const afterEcToggle = await page.evaluate(() => ({
    constraints: window.voiceProcessingProbe.calls.at(-1),
    stored: window.localStorage.getItem('coco.voiceEchoCancellation'),
  }));
  assert.deepEqual(afterEcToggle, {
    constraints: {
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: true,
      },
    },
    stored: 'false',
  });

  // Reload and re-join -> checkboxes restore persisted values and live capture uses them.
  await joinAndWaitForHud();
  await openSettingsPopover(page);
  await page.evaluate(() => {
    document.getElementById('settings-tab-audio')?.click();
  });
  const restoredStates = await page.evaluate(() => ({
    ec: document.getElementById('voice-echo-cancellation')?.checked,
    ns: document.getElementById('voice-noise-suppression')?.checked,
    agc: document.getElementById('voice-auto-gain-control')?.checked,
  }));
  assert.deepEqual(restoredStates, {
    ec: false,
    ns: false,
    agc: true,
  });

  await page.evaluate(() => document.getElementById('mic-toggle')?.click());
  await page.waitForFunction(
    () =>
      document.getElementById('mic-toggle')?.getAttribute('aria-pressed') === 'true' &&
      window.voiceProcessingProbe.calls.length >= 1,
    null,
    { timeout: 30_000, polling: 100 },
  );
  const reloadedCall = await page.evaluate(() => window.voiceProcessingProbe.calls.at(-1));
  assert.deepEqual(reloadedCall, {
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: true,
    },
  });

  assert.deepEqual(errors, []);
});

test('private meeting spot anchors 6.2 m voice halo, hides badge and halo in Photo Mode, and restores open rings on leave', {
  timeout: 180_000,
}, async (t) => {
  const { origin, stop } = await startCityServer();
  t.after(stop);
  const browser = await launchBrowser({
    fakeMediaDevice: true,
    args: ['--use-fake-ui-for-media-stream'],
  });
  t.after(() => browser.close());

  const context = await browser.newContext({
    permissions: ['microphone'],
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: process.env.CAPTURE_PRIVATE_HALO_SCREENSHOTS ? 1 : 0.25,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));

  const mic = page.locator('#mic-toggle');
  await joinVisitor(page, {
    origin,
    name: 'Frida',
    joinReadyTimeout: 60_000,
    clickStrategy: 'dispatchEvent',
    clickTimeout: 30_000,
    readyLocator: mic,
    readyState: undefined,
    readyTimeout: 60_000,
  });

  // Enable microphone so the 3D voice halo is active in open proximity mode.
  await mic.dispatchEvent('click');
  await page.waitForFunction(
    () =>
      document.querySelector('#mic-toggle')?.getAttribute('aria-pressed') === 'true' &&
      document.querySelector('#world')?.__renderInfo?.()?.voiceRangeHalo?.visible === true,
    null,
    { polling: 100, timeout: 90_000 },
  );

  const openBefore = await page.evaluate(() => ({
    halo: document.querySelector('#world')?.__renderInfo?.()?.voiceRangeHalo,
    badgeHidden: Boolean(document.querySelector('#private-zone-badge')?.hidden),
  }));
  assert.equal(openBefore.badgeHidden, true);
  assert.equal(openBefore.halo.mode, 'open');
  assert.equal(openBefore.halo.innerRadius, 3);
  assert.equal(openBefore.halo.outerRadius, 12);
  assert.equal(openBefore.halo.outerVisible, true);

  // Warp to meeting-consejo via the District Map modal.
  async function warpToSpot(spotId) {
    await page.locator('#map-toggle').dispatchEvent('click');
    await page.locator('#district-map-modal').waitFor({ state: 'visible', timeout: 20_000 });
    await page.locator(`[data-pin-id="${spotId}"]`).dispatchEvent('click');
    const picker = page.locator('#map-pin-picker');
    if (await picker.isVisible()) {
      // Overlapping pins open the stacked pin picker; choose the requested pin from it.
      await page
        .locator(`#map-pin-picker-list [data-pin-id="${spotId}"]`)
        .dispatchEvent('click', { timeout: 20_000 });
    }
    await page.locator('#map-detail-warp').waitFor({ state: 'visible', timeout: 20_000 });
    await page.locator('#map-detail-warp').dispatchEvent('click');
    await page.locator('#district-map-modal').waitFor({ state: 'hidden', timeout: 20_000 });
  }

  await warpToSpot('meeting-consejo');
  await page.waitForFunction(
    () => {
      const badge = document.querySelector('#private-zone-badge');
      const halo = document.querySelector('#world')?.__renderInfo?.()?.voiceRangeHalo;
      return (
        badge &&
        !badge.hidden &&
        badge.dataset.zoneId === 'meeting-consejo' &&
        halo?.visible === true &&
        halo?.mode === 'private-zone'
      );
    },
    null,
    { polling: 100, timeout: 30_000 },
  );

  const insideMeeting = await page.evaluate(() => {
    const badge = document.querySelector('#private-zone-badge');
    return {
      halo: document.querySelector('#world')?.__renderInfo?.()?.voiceRangeHalo,
      badgeDisplay: badge ? getComputedStyle(badge).display : null,
      badgeHidden: Boolean(badge?.hidden),
    };
  });
  assert.equal(insideMeeting.badgeHidden, false);
  assert.notEqual(insideMeeting.badgeDisplay, 'none');
  assert.equal(insideMeeting.halo.visible, true);
  assert.equal(insideMeeting.halo.mode, 'private-zone');
  assert.equal(insideMeeting.halo.privateZoneId, 'meeting-consejo');
  assert.equal(insideMeeting.halo.effectiveRadius, 6.2);
  assert.equal(insideMeeting.halo.outerRadius, null);
  assert.equal(insideMeeting.halo.outerVisible, false);
  assert.equal(insideMeeting.halo.x, 154);
  assert.equal(insideMeeting.halo.z, -61.2);

  if (process.env.CAPTURE_PRIVATE_HALO_SCREENSHOTS) {
    await page.screenshot({
      path: '/tmp/meeting-room-normal-halo-badge.png',
      animations: 'disabled',
      timeout: 60_000,
    });
  }

  // Enter Photo Mode inside meeting-consejo -> #private-zone-badge has display: none and halo is hidden.
  await page.locator('#audio-settings > summary').dispatchEvent('click');
  await page.locator('#settings-photo-toggle').dispatchEvent('click');
  await page.locator('#photo-bar').waitFor({ state: 'visible', timeout: 20_000 });
  await page.waitForFunction(
    () => {
      const badge = document.querySelector('#private-zone-badge');
      const halo = document.querySelector('#world')?.__renderInfo?.()?.voiceRangeHalo;
      return (
        document.body.classList.contains('photo-mode') &&
        badge &&
        getComputedStyle(badge).display === 'none' &&
        halo?.visible === false
      );
    },
    null,
    { polling: 100, timeout: 20_000 },
  );

  if (process.env.CAPTURE_PRIVATE_HALO_SCREENSHOTS) {
    await page.screenshot({
      path: '/tmp/meeting-room-photo-mode-clean.png',
      animations: 'disabled',
      timeout: 60_000,
    });
  }

  // Exit Photo Mode -> #private-zone-badge and private-zone halo restore.
  await page.locator('#photo-exit').dispatchEvent('click');
  await page.waitForFunction(
    () => {
      const badge = document.querySelector('#private-zone-badge');
      const halo = document.querySelector('#world')?.__renderInfo?.()?.voiceRangeHalo;
      return (
        !document.body.classList.contains('photo-mode') &&
        badge &&
        getComputedStyle(badge).display !== 'none' &&
        halo?.visible === true &&
        halo?.mode === 'private-zone'
      );
    },
    null,
    { polling: 100, timeout: 20_000 },
  );

  // Leave meeting-consejo to an open plaza spot -> halo returns to 3 m / 12 m open rings.
  await warpToSpot('cafe-plaza-terrace');
  await page.waitForFunction(
    () => {
      const badge = document.querySelector('#private-zone-badge');
      const halo = document.querySelector('#world')?.__renderInfo?.()?.voiceRangeHalo;
      return Boolean(badge?.hidden) && halo?.visible === true && halo?.mode === 'open';
    },
    null,
    { polling: 100, timeout: 30_000 },
  );

  const openAfter = await page.evaluate(
    () => document.querySelector('#world')?.__renderInfo?.()?.voiceRangeHalo,
  );
  assert.equal(openAfter.visible, true);
  assert.equal(openAfter.mode, 'open');
  assert.equal(openAfter.privateZoneId, null);
  assert.equal(openAfter.innerRadius, 3);
  assert.equal(openAfter.outerRadius, 12);
  assert.equal(openAfter.effectiveRadius, 12);
  assert.equal(openAfter.outerVisible, true);
  assert.deepEqual(errors, []);
});

test('configurable push-to-talk keybinding persists across presets and custom capture, rejects reserved keys, updates labels, and gates audio with Space', {
  timeout: 180_000,
}, async (t) => {
  const { origin, stop } = await startCityServer();
  t.after(stop);
  const browser = await launchBrowser({
    fakeMediaDevice: true,
    args: ['--use-fake-ui-for-media-stream'],
  });
  t.after(() => browser.close());

  const context = await browser.newContext({
    permissions: ['microphone'],
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 0.25,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(90_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const traffic = { sent: 0 };
  page.on('websocket', (ws) => {
    ws.on('framesent', ({ payload }) => {
      if (Buffer.isBuffer(payload)) traffic.sent++;
    });
  });

  await page.addInitScript(() => {
    localStorage.setItem('coco.onboardingDone', '1');
  });

  const mic = page.getByRole('button', { name: 'Mic', exact: true });
  await joinVisitor(page, {
    origin,
    name: 'Elena',
    joinReadyTimeout: 90_000,
    clickStrategy: 'dispatchEvent',
    clickTimeout: 60_000,
    readyLocator: mic,
    readyState: undefined,
    readyTimeout: 90_000,
  });

  await openSettingsPopover(page);
  await page.locator('#settings-tab-audio').click();

  // Hidden in toggle mode, shown in ptt mode
  assert.equal(await page.locator('#ptt-key-field').isHidden(), true);
  await page.locator('#mic-mode').selectOption('ptt');
  await page.locator('#ptt-key-field').waitFor({ state: 'visible', timeout: 15_000 });
  assert.equal(
    await page.locator('#mic-mode option[value="ptt"]').textContent(),
    'Push-to-talk (Hold B)',
  );

  // Select Space preset
  await page.locator('.ptt-key-preset[data-ptt-key="Space"]').click();
  assert.equal(await page.evaluate(() => localStorage.getItem('coco.pttKey')), 'Space');
  assert.equal(
    await page.locator('#mic-mode option[value="ptt"]').textContent(),
    'Push-to-talk (Hold Space)',
  );
  assert.equal(await page.locator('#mic-hint kbd').textContent(), 'Space');

  if (process.env.CAPTURE_PTT_SCREENSHOT) {
    await page.screenshot({
      path: process.env.CAPTURE_PTT_SCREENSHOT,
      animations: 'disabled',
      timeout: 60_000,
    });
  }

  // Custom key capture: reject reserved key KeyW, cancel on Escape, then capture KeyF
  await page.locator('#ptt-key-capture').click();
  assert.equal(await page.locator('#ptt-key-capture').getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('KeyW');
  assert.equal(await page.locator('#ptt-key-status').getAttribute('data-tone'), 'error');
  assert.equal(await page.evaluate(() => localStorage.getItem('coco.pttKey')), 'Space');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#ptt-key-capture').getAttribute('aria-pressed'), 'false');
  assert.equal(await page.locator('#audio-settings').evaluate((el) => el.open), true);

  await page.locator('#ptt-key-capture').click();
  await page.keyboard.press('KeyF');
  assert.equal(await page.evaluate(() => localStorage.getItem('coco.pttKey')), 'KeyF');
  assert.equal(
    await page.locator('#mic-mode option[value="ptt"]').textContent(),
    'Push-to-talk (Hold F)',
  );
  assert.equal(await page.locator('#mic-hint kbd').textContent(), 'F');

  // Switch back to Space and verify Controls & Help modal reflects Hold Space
  await page.locator('.ptt-key-preset[data-ptt-key="Space"]').click();
  await page.locator('#settings-tab-general').click();
  await page.locator('#controls-help-toggle').click();
  await page.locator('#help-ptt-key').waitFor({ state: 'visible', timeout: 15_000 });
  assert.equal(await page.locator('#help-ptt-key').textContent(), 'Hold Space');
  await page.locator('#controls-help-close').click();

  // Arm push-to-talk in standby, then verify Space gates outgoing audio frames and KeyB does not
  await page.evaluate(() => {
    const details = document.getElementById('audio-settings');
    if (details) details.open = false;
    document.getElementById('world')?.focus();
  });
  await mic.dispatchEvent('click');
  await page.waitForFunction(
    () => document.querySelector('#mic-toggle')?.dataset.state === 'standby',
    null,
    { timeout: 30_000, polling: 100 },
  );

  // KeyB should no longer activate push-to-talk
  const sentBeforeB = traffic.sent;
  await page.keyboard.down('KeyB');
  await delay(250);
  await page.keyboard.up('KeyB');
  assert.equal(traffic.sent, sentBeforeB, 'KeyB must not transmit after remapping PTT to Space');

  // Holding Space transmits audio frames; releasing Space gates them
  const sentBeforeSpace = traffic.sent;
  await page.keyboard.down('Space');
  await until(() => traffic.sent > sentBeforeSpace + 2, 30_000);
  await page.keyboard.up('Space');
  await delay(250);
  const sentAfterRelease = traffic.sent;
  await delay(300);
  assert.equal(traffic.sent, sentAfterRelease, 'releasing Space must gate outgoing frames');

  assert.deepEqual(errors, []);
});
