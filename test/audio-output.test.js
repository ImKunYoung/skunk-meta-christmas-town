import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyAudioOutputDevice, supportsAudioOutputSelection } from '../src/audio-output.js';

function withAudioGlobals(overrides, fn) {
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const prevAudioContext = Object.getOwnPropertyDescriptor(globalThis, 'AudioContext');

  if (Object.hasOwn(overrides, 'window')) {
    if (overrides.window === undefined) {
      delete globalThis.window;
    } else {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        writable: true,
        value: overrides.window,
      });
    }
  }
  if (Object.hasOwn(overrides, 'AudioContext')) {
    if (overrides.AudioContext === undefined) {
      delete globalThis.AudioContext;
    } else {
      Object.defineProperty(globalThis, 'AudioContext', {
        configurable: true,
        writable: true,
        value: overrides.AudioContext,
      });
    }
  }

  try {
    return fn();
  } finally {
    if (prevWindow) {
      Object.defineProperty(globalThis, 'window', prevWindow);
    } else {
      delete globalThis.window;
    }
    if (prevAudioContext) {
      Object.defineProperty(globalThis, 'AudioContext', prevAudioContext);
    } else {
      delete globalThis.AudioContext;
    }
  }
}

test('supportsAudioOutputSelection inspects targetCtx first and falls back to AudioContext.prototype.setSinkId', () => {
  class SupportedAudioContext {
    setSinkId() {}
  }
  class UnsupportedAudioContext {}

  assert.equal(supportsAudioOutputSelection({ setSinkId: async () => {} }), true);
  assert.equal(supportsAudioOutputSelection({}), false);

  withAudioGlobals({ window: undefined, AudioContext: SupportedAudioContext }, () => {
    assert.equal(supportsAudioOutputSelection(), true);
    assert.equal(supportsAudioOutputSelection(null), true);
    assert.equal(supportsAudioOutputSelection({}), false);
  });

  withAudioGlobals({ window: undefined, AudioContext: UnsupportedAudioContext }, () => {
    assert.equal(supportsAudioOutputSelection(), false);
  });

  withAudioGlobals({ window: undefined, AudioContext: undefined }, () => {
    assert.equal(supportsAudioOutputSelection(), false);
  });

  withAudioGlobals(
    { window: { AudioContext: SupportedAudioContext }, AudioContext: UnsupportedAudioContext },
    () => {
      assert.equal(supportsAudioOutputSelection(), true);
    },
  );

  withAudioGlobals(
    { window: { AudioContext: UnsupportedAudioContext }, AudioContext: SupportedAudioContext },
    () => {
      assert.equal(supportsAudioOutputSelection(), false);
    },
  );
});

test('applyAudioOutputDevice routes supported contexts and normalizes non-string IDs', async () => {
  const calls = [];
  const ctx = {
    async setSinkId(id) {
      calls.push(id);
    },
  };

  const ok = await applyAudioOutputDevice(ctx, 'spk-bt');
  assert.deepEqual(ok, { supported: true, deviceId: 'spk-bt', fallback: false });

  const normalized = await applyAudioOutputDevice(ctx, null);
  assert.deepEqual(normalized, { supported: true, deviceId: '', fallback: false });

  assert.deepEqual(calls, ['spk-bt', '']);
});

test('applyAudioOutputDevice falls back to default sink on non-empty device error', async () => {
  const calls = [];
  const ctx = {
    async setSinkId(id) {
      calls.push(id);
      if (id === 'spk-missing') {
        const err = new Error('Device disconnected');
        err.name = 'NotFoundError';
        throw err;
      }
    },
  };

  const res = await applyAudioOutputDevice(ctx, 'spk-missing');
  assert.deepEqual(res, {
    supported: true,
    deviceId: '',
    fallback: true,
    errorName: 'NotFoundError',
  });
  assert.deepEqual(calls, ['spk-missing', '']);
});

test('applyAudioOutputDevice ignores secondary errors during default-sink fallback', async () => {
  const calls = [];
  const ctx = {
    async setSinkId(id) {
      calls.push(id);
      if (id === 'spk-broken') {
        throw {};
      }
      throw new Error('Default sink unavailable');
    },
  };

  const res = await applyAudioOutputDevice(ctx, 'spk-broken');
  assert.deepEqual(res, {
    supported: true,
    deviceId: '',
    fallback: true,
    errorName: 'Error',
  });
  assert.deepEqual(calls, ['spk-broken', '']);
});

test('applyAudioOutputDevice reports empty-ID failure without a redundant fallback call', async () => {
  const calls = [];
  const ctx = {
    async setSinkId(id) {
      calls.push(id);
      const err = new Error('Not allowed');
      err.name = 'NotAllowedError';
      throw err;
    },
  };

  const res = await applyAudioOutputDevice(ctx, '');
  assert.deepEqual(res, {
    supported: true,
    deviceId: '',
    fallback: false,
    errorName: 'NotAllowedError',
  });
  assert.deepEqual(calls, ['']);
});

test('applyAudioOutputDevice degrades cleanly when setSinkId is unsupported', async () => {
  assert.deepEqual(await applyAudioOutputDevice(null, 'spk-bt'), {
    supported: false,
    deviceId: '',
    fallback: false,
  });
  assert.deepEqual(await applyAudioOutputDevice({}, 'spk-bt'), {
    supported: false,
    deviceId: '',
    fallback: false,
  });
});
