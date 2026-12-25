import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AUDIO_DEVICE_CHANGE_DEBOUNCE_MS,
  createAudioDeviceMonitor,
  diffAudioDevices,
  resolveAudioDeviceToastPlan,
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

test('createAudioDeviceMonitor keeps initialized false on blank or virtual IDs until concrete IDs hydrate baseline', () => {
  const monitor = createAudioDeviceMonitor();
  const blankInputs = [
    { deviceId: '', label: 'Microphone 1' },
    { deviceId: 'default', label: 'Default microphone' },
    { deviceId: 'communications', label: 'Communications' },
  ];
  const blankOutputs = [
    { deviceId: '', label: 'Speaker 1' },
    { deviceId: 'default', label: 'Default speaker' },
  ];

  // Pre-permission syncBaseline with blank/virtual IDs must not lock initialized.
  monitor.syncBaseline({ inputs: blankInputs, outputs: blankOutputs, supportsOutput: true });
  assert.equal(monitor.initialized, false);

  // Pre-permission evaluate with blank/virtual IDs must also leave initialized false.
  const prePermEval = monitor.evaluate({
    inputs: blankInputs,
    outputs: blankOutputs,
    activeOutputId: '',
    supportsOutput: true,
    allowSwitchPrompt: true,
  });
  assert.equal(monitor.initialized, false);
  assert.equal(prePermEval.outputDisconnected, false);
  assert.equal(prePermEval.switchCandidate, null);

  // Post-permission syncBaseline with concrete built-in IDs locks initialized silently.
  const builtInInputs = [
    { deviceId: 'default', label: 'Default microphone' },
    { deviceId: 'mic-builtin', label: 'Built-in Mic' },
  ];
  const builtInOutputs = [
    { deviceId: 'default', label: 'Default speaker' },
    { deviceId: 'spk-builtin', label: 'Built-in Speaker' },
  ];
  monitor.syncBaseline({ inputs: builtInInputs, outputs: builtInOutputs, supportsOutput: true });
  assert.equal(monitor.initialized, true);

  // Next unchanged devicechange event must produce no switchCandidate.
  const unchanged = monitor.evaluate({
    inputs: builtInInputs,
    outputs: builtInOutputs,
    activeOutputId: 'spk-builtin',
    supportsOutput: true,
    allowSwitchPrompt: true,
  });
  assert.equal(unchanged.outputDisconnected, false);
  assert.equal(unchanged.switchCandidate, null);

  // Connecting external hardware later triggers a real switch prompt.
  const external = monitor.evaluate({
    inputs: [...builtInInputs, { deviceId: 'mic-usb', label: 'USB Headset' }],
    outputs: [...builtInOutputs, { deviceId: 'spk-usb', label: 'USB Headset' }],
    activeOutputId: 'spk-builtin',
    supportsOutput: true,
    allowSwitchPrompt: true,
  });
  assert.equal(external.outputDisconnected, false);
  assert.deepEqual(external.switchCandidate, {
    input: { deviceId: 'mic-usb', label: 'USB Headset' },
    output: { deviceId: 'spk-usb', label: 'USB Headset' },
    label: 'USB Headset',
  });
});

test('createAudioDeviceMonitor hydrates silently on first concrete evaluate after blank pre-permission calls', () => {
  const monitor = createAudioDeviceMonitor();
  monitor.syncBaseline({
    inputs: [{ deviceId: '', label: 'Microphone 1' }],
    outputs: [{ deviceId: '', label: 'Speaker 1' }],
    supportsOutput: true,
  });
  assert.equal(monitor.initialized, false);

  const builtInInputs = [{ deviceId: 'mic-builtin', label: 'Built-in Mic' }];
  const builtInOutputs = [{ deviceId: 'spk-builtin', label: 'Built-in Speaker' }];

  // Even if devicechange fires before syncBaseline, first concrete evaluate hydrates silently.
  const hydrated = monitor.evaluate({
    inputs: builtInInputs,
    outputs: builtInOutputs,
    activeOutputId: '',
    supportsOutput: true,
    allowSwitchPrompt: true,
  });
  assert.equal(monitor.initialized, true);
  assert.equal(hydrated.switchCandidate, null);

  // Unchanged subsequent evaluate stays silent.
  const unchanged = monitor.evaluate({
    inputs: builtInInputs,
    outputs: builtInOutputs,
    activeOutputId: '',
    supportsOutput: true,
    allowSwitchPrompt: true,
  });
  assert.equal(unchanged.switchCandidate, null);
});

test('simultaneous speaker disconnect and new device arrival resolves to one combined actionable toast plan', () => {
  const monitor = createAudioDeviceMonitor();
  monitor.syncBaseline({
    inputs: [{ deviceId: 'mic-builtin', label: 'Built-in Mic' }],
    outputs: [
      { deviceId: 'spk-builtin', label: 'Built-in Speaker' },
      { deviceId: 'spk-old-bt', label: 'Old Bluetooth Speaker' },
    ],
    supportsOutput: true,
  });

  const evaluation = monitor.evaluate({
    inputs: [
      { deviceId: 'mic-builtin', label: 'Built-in Mic' },
      { deviceId: 'mic-new-usb', label: 'USB Studio Headset' },
    ],
    outputs: [
      { deviceId: 'spk-builtin', label: 'Built-in Speaker' },
      { deviceId: 'spk-new-usb', label: 'USB Studio Headset' },
    ],
    activeOutputId: 'spk-old-bt',
    supportsOutput: true,
    allowSwitchPrompt: true,
  });

  assert.equal(evaluation.outputDisconnected, true);
  assert.deepEqual(evaluation.switchCandidate, {
    input: { deviceId: 'mic-new-usb', label: 'USB Studio Headset' },
    output: { deviceId: 'spk-new-usb', label: 'USB Studio Headset' },
    label: 'USB Studio Headset',
  });

  const combinedPlan = monitor.resolveToastPlan({
    outputDisconnected: evaluation.outputDisconnected,
    switchCandidate: evaluation.switchCandidate,
    supportsOutput: true,
  });
  assert.deepEqual(combinedPlan, {
    kind: 'combined',
    titleKey: 'toast.speakerFallbackTitle',
    detailKey: 'toast.speakerFallbackHeadsetDetail',
    hasAction: true,
    hasInput: true,
    hasOutput: true,
    candidate: evaluation.switchCandidate,
  });

  // Mic-only arrival with output disconnect.
  const combinedMic = resolveAudioDeviceToastPlan({
    outputDisconnected: true,
    switchCandidate: {
      input: { deviceId: 'mic-usb', label: 'USB Mic' },
      output: null,
      label: 'USB Mic',
    },
    supportsOutput: true,
  });
  assert.equal(combinedMic?.kind, 'combined');
  assert.equal(combinedMic?.detailKey, 'toast.speakerFallbackMicDetail');
  assert.equal(combinedMic?.hasAction, true);

  // Speaker-only arrival with output disconnect.
  const combinedSpeaker = resolveAudioDeviceToastPlan({
    outputDisconnected: true,
    switchCandidate: {
      input: null,
      output: { deviceId: 'spk-dac', label: 'USB DAC' },
      label: 'USB DAC',
    },
    supportsOutput: true,
  });
  assert.equal(combinedSpeaker?.kind, 'combined');
  assert.equal(combinedSpeaker?.detailKey, 'toast.speakerFallbackSpeakerDetail');
  assert.equal(combinedSpeaker?.hasAction, true);

  // Fallback-only when no new device arrived.
  const fallbackOnly = resolveAudioDeviceToastPlan({
    outputDisconnected: true,
    switchCandidate: null,
    supportsOutput: true,
  });
  assert.equal(fallbackOnly?.kind, 'fallback');
  assert.equal(fallbackOnly?.detailKey, 'toast.speakerFallbackDetail');
  assert.equal(fallbackOnly?.hasAction, false);

  // Switch-only when output did not disconnect.
  const switchOnly = resolveAudioDeviceToastPlan({
    outputDisconnected: false,
    switchCandidate: evaluation.switchCandidate,
    supportsOutput: true,
  });
  assert.equal(switchOnly?.kind, 'switch');
  assert.equal(switchOnly?.titleKey, 'toast.newAudioDeviceTitle');
  assert.equal(switchOnly?.detailKey, 'toast.newHeadsetDetail');
  assert.equal(switchOnly?.hasAction, true);

  // When output selection is unsupported, output disconnect and output-only switches are ignored.
  const unsupportedOutputOnly = resolveAudioDeviceToastPlan({
    outputDisconnected: true,
    switchCandidate: {
      input: null,
      output: { deviceId: 'spk-dac', label: 'USB DAC' },
      label: 'USB DAC',
    },
    supportsOutput: false,
  });
  assert.equal(unsupportedOutputOnly, null);
});

test('audio fallback and switch toast i18n keys exist in EN and KO and satisfy WCAG 2.5.3 Label in Name', () => {
  const keys = [
    'toast.micFallbackTitle',
    'toast.micFallbackDetail',
    'toast.speakerFallbackTitle',
    'toast.speakerFallbackDetail',
    'toast.speakerFallbackHeadsetDetail',
    'toast.speakerFallbackMicDetail',
    'toast.speakerFallbackSpeakerDetail',
    'toast.newAudioDeviceTitle',
    'toast.newHeadsetDetail',
    'toast.newMicDetail',
    'toast.newSpeakerDetail',
    'toast.audioSwitchedTitle',
    'toast.audioSwitchedHeadsetDetail',
    'toast.audioSwitchedMicDetail',
    'toast.audioSwitchedSpeakerDetail',
    'toast.switchAudioAction',
    'toast.switchAudioActionAria',
  ];
  const devicePlaceholderKeys = [
    'toast.speakerFallbackHeadsetDetail',
    'toast.speakerFallbackMicDetail',
    'toast.speakerFallbackSpeakerDetail',
    'toast.newHeadsetDetail',
    'toast.newMicDetail',
    'toast.newSpeakerDetail',
    'toast.audioSwitchedHeadsetDetail',
    'toast.audioSwitchedMicDetail',
    'toast.audioSwitchedSpeakerDetail',
    'toast.switchAudioActionAria',
  ];
  for (const locale of ['en', 'ko']) {
    for (const key of keys) {
      assert.ok(MESSAGES[locale][key]?.trim(), `Missing ${locale} message for ${key}`);
    }
    for (const key of devicePlaceholderKeys) {
      assert.ok(
        MESSAGES[locale][key].includes('{device}'),
        `Expected {device} placeholder in ${locale} message for ${key}`,
      );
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
