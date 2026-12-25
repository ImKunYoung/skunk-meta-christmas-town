export const AUDIO_DEVICE_CHANGE_DEBOUNCE_MS = 400;

const VIRTUAL_DEVICE_IDS = new Set(['', 'default', 'communications']);

function isConcreteDeviceId(deviceId) {
  return typeof deviceId === 'string' && !VIRTUAL_DEVICE_IDS.has(deviceId);
}

function collectConcreteIds(devices) {
  const ids = new Set();
  for (const device of devices ?? []) {
    if (isConcreteDeviceId(device?.deviceId)) {
      ids.add(device.deviceId);
    }
  }
  return ids;
}

function tokenizeLabel(label) {
  return String(label ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter((token) => token.length >= 2);
}

function pickMatchingOutput(addedInput, addedOutputs) {
  if (!addedOutputs.length) return null;
  if (!addedInput || addedOutputs.length === 1) return addedOutputs[0];
  const inputTokens = new Set(tokenizeLabel(addedInput.label));
  if (inputTokens.size === 0) return addedOutputs[0];
  let best = addedOutputs[0];
  let bestScore = -1;
  for (const output of addedOutputs) {
    let score = 0;
    for (const token of tokenizeLabel(output.label)) {
      if (inputTokens.has(token)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      best = output;
    }
  }
  return best;
}

export function diffAudioDevices({
  previousInputIds = new Set(),
  previousOutputIds = new Set(),
  inputs = [],
  outputs = [],
  activeOutputId = '',
  supportsOutput = false,
} = {}) {
  const nextInputIds = collectConcreteIds(inputs);
  const nextOutputIds = supportsOutput ? collectConcreteIds(outputs) : new Set();

  const addedInputs = [];
  for (const device of inputs ?? []) {
    if (isConcreteDeviceId(device?.deviceId) && !previousInputIds.has(device.deviceId)) {
      addedInputs.push(device);
    }
  }

  const addedOutputs = [];
  if (supportsOutput) {
    for (const device of outputs ?? []) {
      if (isConcreteDeviceId(device?.deviceId) && !previousOutputIds.has(device.deviceId)) {
        addedOutputs.push(device);
      }
    }
  }

  const outputDisconnected = Boolean(
    supportsOutput && isConcreteDeviceId(activeOutputId) && !nextOutputIds.has(activeOutputId),
  );

  const addedInput = addedInputs[0] ?? null;
  const addedOutput = supportsOutput ? pickMatchingOutput(addedInput, addedOutputs) : null;

  return {
    nextInputIds,
    nextOutputIds,
    outputDisconnected,
    addedInput,
    addedOutput,
  };
}

export function resolveAudioDeviceToastPlan({
  outputDisconnected = false,
  switchCandidate = null,
  supportsOutput = false,
} = {}) {
  const hasOutputDisconnect = Boolean(outputDisconnected && supportsOutput);
  const hasInput = Boolean(switchCandidate?.input);
  const hasOutput = Boolean(switchCandidate?.output && supportsOutput);
  const hasSwitch = Boolean(switchCandidate && (hasInput || hasOutput));

  if (hasOutputDisconnect && hasSwitch) {
    const detailKey =
      hasInput && hasOutput
        ? 'toast.speakerFallbackHeadsetDetail'
        : hasInput
          ? 'toast.speakerFallbackMicDetail'
          : 'toast.speakerFallbackSpeakerDetail';
    return {
      kind: 'combined',
      titleKey: 'toast.speakerFallbackTitle',
      detailKey,
      hasAction: true,
      hasInput,
      hasOutput,
      candidate: switchCandidate,
    };
  }

  if (hasOutputDisconnect) {
    return {
      kind: 'fallback',
      titleKey: 'toast.speakerFallbackTitle',
      detailKey: 'toast.speakerFallbackDetail',
      hasAction: false,
      hasInput: false,
      hasOutput: false,
      candidate: null,
    };
  }

  if (hasSwitch) {
    const detailKey =
      hasInput && hasOutput
        ? 'toast.newHeadsetDetail'
        : hasInput
          ? 'toast.newMicDetail'
          : 'toast.newSpeakerDetail';
    return {
      kind: 'switch',
      titleKey: 'toast.newAudioDeviceTitle',
      detailKey,
      hasAction: true,
      hasInput,
      hasOutput,
      candidate: switchCandidate,
    };
  }

  return null;
}

export function createAudioDeviceMonitor({
  debounceMs = AUDIO_DEVICE_CHANGE_DEBOUNCE_MS,
  onDeviceChange,
  setTimer = (fn, delay) => setTimeout(fn, delay),
  clearTimer = (id) => clearTimeout(id),
} = {}) {
  let initialized = false;
  let knownInputIds = new Set();
  let knownOutputIds = new Set();
  let debounceTimer = null;

  function syncBaseline({ inputs = [], outputs = [], supportsOutput = false } = {}) {
    knownInputIds = collectConcreteIds(inputs);
    knownOutputIds = supportsOutput ? collectConcreteIds(outputs) : new Set();
    initialized = knownInputIds.size > 0 || knownOutputIds.size > 0;
  }

  function evaluate({
    inputs = [],
    outputs = [],
    activeOutputId = '',
    supportsOutput = false,
    allowSwitchPrompt = false,
  } = {}) {
    const hadBaseline = initialized;
    const diff = diffAudioDevices({
      previousInputIds: knownInputIds,
      previousOutputIds: knownOutputIds,
      inputs,
      outputs,
      activeOutputId,
      supportsOutput,
    });
    knownInputIds = diff.nextInputIds;
    knownOutputIds = diff.nextOutputIds;
    if (diff.nextInputIds.size > 0 || diff.nextOutputIds.size > 0) {
      initialized = true;
    }

    const switchCandidate =
      hadBaseline && allowSwitchPrompt && (diff.addedInput || diff.addedOutput)
        ? {
            input: diff.addedInput,
            output: diff.addedOutput,
            label: diff.addedInput?.label || diff.addedOutput?.label || '',
          }
        : null;

    return {
      outputDisconnected: diff.outputDisconnected,
      switchCandidate,
    };
  }

  function scheduleChange() {
    if (debounceTimer !== null) {
      clearTimer(debounceTimer);
    }
    debounceTimer = setTimer(() => {
      debounceTimer = null;
      onDeviceChange?.();
    }, debounceMs);
  }

  function dispose() {
    if (debounceTimer !== null) {
      clearTimer(debounceTimer);
      debounceTimer = null;
    }
  }

  return {
    get initialized() {
      return initialized;
    },
    syncBaseline,
    evaluate,
    resolveToastPlan: resolveAudioDeviceToastPlan,
    scheduleChange,
    dispose,
  };
}
