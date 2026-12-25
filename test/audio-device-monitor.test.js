import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AUDIO_DEVICE_CHANGE_DEBOUNCE_MS,
  createAudioDeviceMonitor,
  diffAudioDevices,
} from '../src/audio-device-monitor.js';
import { MESSAGES } from '../src/i18n.js';

test('createAudioDeviceMonitor debounces rapid devicechange bursts into one callback', () => {
  const scheduled = [];
  const cleared = [];
  let nextId = 1;
  let invocations = 0;

  const monitor = createAudioDeviceMonitor({
    debounceMs: AUDIO_DEVICE_CHANGE_DEBOUNCE_MS,
    onDeviceChange: () => {
      invocations += 1;
    },
    setTimer: (fn, delay) => {
      const id = nextId++;
      scheduled.push({ id, fn, delay });
      return id;
    },
    clearTimer: (id) => {
      cleared.push(id);
    },
  });

  assert.ok(
    AUDIO_DEVICE_CHANGE_DEBOUNCE_MS >= 300 && AUDIO_DEVICE_CHANGE_DEBOUNCE_MS <= 500,
    'debounce window must be between 300 and 500 ms',
  );

  // Simulate Bluetooth HFP/A2DP firing 3 rapid devicechange events.
  monitor.scheduleChange();
  monitor.scheduleChange();
  monitor.scheduleChange();

  assert.equal(scheduled.length, 3);
  assert.deepEqual(cleared, [1, 2]);
  assert.equal(invocations, 0);

  // Only the latest timer runs.
  scheduled.at(-1).fn();
  assert.equal(invocations, 1);

  monitor.scheduleChange();
  monitor.dispose();
  assert.deepEqual(cleared, [1, 2, 4]);
});

test('createAudioDeviceMonitor suppresses switch toast before baseline or before joining a room', () => {
  const monitor = createAudioDeviceMonitor();
  const initialInputs = [
    { deviceId: 'default', label: 'Default microphone' },
    { deviceId: 'mic-builtin', label: 'Built-in Mic' },
  ];
  const initialOutputs = [
    { deviceId: 'default', label: 'Default speaker' },
    { deviceId: 'spk-builtin', label: 'Built-in Speaker' },
  ];

  // First evaluation without prior baseline must not prompt.
  const first = monitor.evaluate({
    inputs: initialInputs,
    outputs: initialOutputs,
    activeOutputId: '',
    supportsOutput: true,
    allowSwitchPrompt: true,
  });
  assert.equal(first.outputDisconnected, false);
  assert.equal(first.switchCandidate, null);

  // New headset attached before joining room (allowSwitchPrompt: false) must not prompt.
  const preJoin = monitor.evaluate({
    inputs: [...initialInputs, { deviceId: 'mic-usb', label: 'USB Headset Mic' }],
    outputs: [...initialOutputs, { deviceId: 'spk-usb', label: 'USB Headset Speaker' }],
    activeOutputId: '',
    supportsOutput: true,
    allowSwitchPrompt: false,
  });
  assert.equal(preJoin.switchCandidate, null);

  // Subsequent new headset attached while in room (allowSwitchPrompt: true) prompts once.
  const inRoom = monitor.evaluate({
    inputs: [
      ...initialInputs,
      { deviceId: 'mic-usb', label: 'USB Headset Mic' },
      { deviceId: 'mic-bt', label: 'AirPods Pro Hands-Free' },
    ],
    outputs: [
      ...initialOutputs,
      { deviceId: 'spk-usb', label: 'USB Headset Speaker' },
      { deviceId: 'spk-bt', label: 'AirPods Pro Stereo' },
    ],
    activeOutputId: '',
    supportsOutput: true,
    allowSwitchPrompt: true,
  });
  assert.equal(inRoom.outputDisconnected, false);
  assert.deepEqual(inRoom.switchCandidate, {
    input: { deviceId: 'mic-bt', label: 'AirPods Pro Hands-Free' },
    output: { deviceId: 'spk-bt', label: 'AirPods Pro Stereo' },
    label: 'AirPods Pro Hands-Free',
  });
});

test('diffAudioDevices detects disconnected output only when output selection is supported', () => {
  const prevInputs = new Set(['mic-1']);
  const prevOutputs = new Set(['spk-builtin', 'spk-bt']);

  const disconnected = diffAudioDevices({
    previousInputIds: prevInputs,
    previousOutputIds: prevOutputs,
    inputs: [{ deviceId: 'mic-1', label: 'Built-in Mic' }],
    outputs: [{ deviceId: 'spk-builtin', label: 'Built-in Speaker' }],
    activeOutputId: 'spk-bt',
    supportsOutput: true,
  });
  assert.equal(disconnected.outputDisconnected, true);
  assert.equal(disconnected.addedInput, null);
  assert.equal(disconnected.addedOutput, null);

  // When browser lacks setSinkId support, skip output disconnect & output switch actions.
  const unsupported = diffAudioDevices({
    previousInputIds: prevInputs,
    previousOutputIds: prevOutputs,
    inputs: [{ deviceId: 'mic-1', label: 'Built-in Mic' }],
    outputs: [
      { deviceId: 'spk-builtin', label: 'Built-in Speaker' },
      { deviceId: 'spk-new', label: 'USB DAC' },
    ],
    activeOutputId: 'spk-bt',
    supportsOutput: false,
  });
  assert.equal(unsupported.outputDisconnected, false);
  assert.equal(unsupported.addedOutput, null);
});

test('diffAudioDevices ignores virtual IDs and matches headset output by label when multiple outputs appear', () => {
  const diff = diffAudioDevices({
    previousInputIds: new Set(['mic-1']),
    previousOutputIds: new Set(['spk-1']),
    inputs: [
      { deviceId: 'default', label: 'Default' },
      { deviceId: 'communications', label: 'Communications' },
      { deviceId: 'mic-1', label: 'Built-in Mic' },
      { deviceId: 'mic-jabra', label: 'Jabra Evolve2 Headset' },
    ],
    outputs: [
      { deviceId: 'default', label: 'Default' },
      { deviceId: 'spk-1', label: 'Built-in Speaker' },
      { deviceId: 'spk-hdmi', label: 'HDMI Monitor Audio' },
      { deviceId: 'spk-jabra', label: 'Jabra Evolve2 Headphones' },
    ],
    activeOutputId: 'spk-1',
    supportsOutput: true,
  });
  assert.equal(diff.outputDisconnected, false);
  assert.equal(diff.addedInput?.deviceId, 'mic-jabra');
  assert.equal(diff.addedOutput?.deviceId, 'spk-jabra');
});

test('audio fallback and switch toast i18n keys exist in EN and KO and satisfy WCAG 2.5.3 Label in Name', () => {
  const keys = [
    'toast.micFallbackTitle',
    'toast.micFallbackDetail',
    'toast.speakerFallbackTitle',
    'toast.speakerFallbackDetail',
    'toast.newAudioDeviceTitle',
    'toast.newHeadsetDetail',
    'toast.newMicDetail',
    'toast.newSpeakerDetail',
    'toast.switchAudioAction',
    'toast.switchAudioActionAria',
  ];
  for (const locale of ['en', 'ko']) {
    for (const key of keys) {
      assert.ok(MESSAGES[locale][key]?.trim(), `Missing ${locale} message for ${key}`);
    }
    const visible = MESSAGES[locale]['toast.switchAudioAction'].toLowerCase();
    const aria = MESSAGES[locale]['toast.switchAudioActionAria']
      .replace('{device}', 'USB Headset')
      .toLowerCase();
    assert.ok(
      aria.startsWith(visible),
      `SC 2.5.3: switchAudioActionAria (${locale}) "${aria}" should start with visible "${visible}"`,
    );
  }
});
