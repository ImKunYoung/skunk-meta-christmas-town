import assert from 'node:assert/strict';
import test from 'node:test';
import { wrapDistrictRuntimeWithOverlayEffect } from '../src/district-overlay-effect-runtime.js';
import { GRAPHICS_PRESETS } from '../src/graphics.js';

function createHarness({
  pointScale = 1.5,
  particleDensity = 0.75,
  runtimeGroupHasAdd = true,
} = {}) {
  const events = [];
  const updateCalls = [];
  const effectGroup = { name: 'EffectGroup' };
  const runtimeGroup = runtimeGroupHasAdd
    ? {
        name: 'RuntimeGroup',
        add(obj) {
          events.push(['runtime.group.add', obj]);
        },
        remove(obj) {
          events.push(['runtime.group.remove', obj]);
        },
      }
    : { name: 'RuntimeGroup' };
  const scene = {
    add(obj) {
      events.push(['scene.add', obj]);
    },
    remove(obj) {
      events.push(['scene.remove', obj]);
    },
  };
  const runtime = {
    group: runtimeGroup,
    mount(defs) {
      events.push(['runtime.mount', defs]);
      return defs.length;
    },
    async mountAsync(defs) {
      events.push(['runtime.mountAsync', defs]);
      return defs.length;
    },
    updateLod(cameraPosition, graphicsSettings, opts) {
      events.push(['runtime.updateLod', cameraPosition, graphicsSettings, opts]);
      return { visibleChunks: 3 };
    },
    getStats() {
      return { modules: 4 };
    },
    dispose() {
      events.push(['runtime.dispose']);
    },
  };
  const effect = {
    group: effectGroup,
    setScale(scale) {
      events.push(['effect.setScale', scale]);
    },
    setDensity(density) {
      events.push(['effect.setDensity', density]);
    },
    syncZones(defs) {
      events.push(['effect.syncZones', defs]);
    },
    update(elapsed, opts) {
      updateCalls.push({
        elapsed,
        optsRef: opts,
        snapshot: opts && typeof opts === 'object' ? { ...opts } : opts,
      });
    },
    getStats() {
      return { activeZones: 2 };
    },
    dispose() {
      events.push(['effect.dispose']);
    },
  };

  const wrapped = wrapDistrictRuntimeWithOverlayEffect({
    scene,
    runtime,
    effect,
    pointScale,
    particleDensity,
    methodNames: {
      setScale: 'setEffectScale',
      setDensity: 'setEffectDensity',
      update: 'updateEffect',
      getStats: 'getEffectStats',
    },
  });

  return { wrapped, events, updateCalls, effectGroup, runtimeGroup };
}

test('wrapDistrictRuntimeWithOverlayEffect initializes effect in order, mounts under runtime.group, and disposes in order', async () => {
  const { wrapped, events, effectGroup, runtimeGroup } = createHarness();

  assert.deepEqual(events, [
    ['effect.setScale', 1.5],
    ['effect.setDensity', 0.75],
    ['runtime.group.add', effectGroup],
  ]);

  assert.equal(wrapped.group, runtimeGroup);
  assert.deepEqual(wrapped.getStats(), { modules: 4 });
  assert.deepEqual(wrapped.getEffectStats(), { activeZones: 2 });

  const defs = [{ id: 'a' }, { id: 'b' }];
  assert.equal(wrapped.mount(defs), 2);
  assert.equal(await wrapped.mountAsync(defs), 2);
  wrapped.setEffectScale(2.25);
  wrapped.setEffectDensity(0.5);
  wrapped.dispose();

  assert.deepEqual(events.slice(3), [
    ['runtime.mount', defs],
    ['effect.syncZones', defs],
    ['runtime.mountAsync', defs],
    ['effect.setScale', 2.25],
    ['effect.setDensity', 0.5],
    ['runtime.group.remove', effectGroup],
    ['effect.dispose'],
    ['runtime.dispose'],
  ]);
});

test('wrapDistrictRuntimeWithOverlayEffect falls back to scene.add and scene.remove when runtime.group has no add method', () => {
  const { wrapped, events, effectGroup } = createHarness({ runtimeGroupHasAdd: false });

  assert.deepEqual(events, [
    ['effect.setScale', 1.5],
    ['effect.setDensity', 0.75],
    ['scene.add', effectGroup],
  ]);

  wrapped.dispose();
  assert.deepEqual(events.slice(3), [
    ['scene.remove', effectGroup],
    ['effect.dispose'],
    ['runtime.dispose'],
  ]);
});

test('wrapDistrictRuntimeWithOverlayEffect caches finite LOD camera and cull distance and handles all 3 update overload branches without per-frame allocation', () => {
  const { wrapped, updateCalls } = createHarness();

  // Branch 1 before any updateLod: null camera and undefined cullDistance
  wrapped.updateEffect(1.0, false);
  assert.deepEqual(updateCalls[0].snapshot, {
    reducedMotion: false,
    cameraPosition: null,
    cullDistance: undefined,
  });

  // updateLod ignores non-finite camera coordinates and undefined cull distance
  const lodResult1 = wrapped.updateLod({ x: Number.NaN, z: 10 }, null, { force: true });
  assert.deepEqual(lodResult1, { visibleChunks: 3 });
  wrapped.updateEffect(1.5, null);
  assert.deepEqual(updateCalls[1].snapshot, {
    reducedMotion: false,
    cameraPosition: null,
    cullDistance: undefined,
  });

  // updateLod caches finite camera x/z and preset cull distance
  wrapped.updateLod({ x: 12, y: 99, z: -24 }, 'low');
  wrapped.updateEffect(2.0, true);
  assert.deepEqual(updateCalls[2].snapshot, {
    reducedMotion: true,
    cameraPosition: { x: 12, z: -24 },
    cullDistance: GRAPHICS_PRESETS.low.overlayCullDistance,
  });

  // Branch 1 with explicit camera and graphicsSettings overrides cached values
  const explicitCam = { x: 40, z: 50 };
  wrapped.updateEffect(2.5, undefined, explicitCam, { overlayCullDistance: 175 });
  assert.deepEqual(updateCalls[3].snapshot, {
    reducedMotion: false,
    cameraPosition: explicitCam,
    cullDistance: 175,
  });

  // Branch 2: object opts with trailing cameraPosition or graphicsSettings
  // Must NOT fall back to cached LOD camera when neither opts.cameraPosition nor cameraPosition is given
  wrapped.updateEffect(3.0, { reducedMotion: true }, undefined, 'medium');
  assert.deepEqual(updateCalls[4].snapshot, {
    reducedMotion: true,
    cameraPosition: null,
    cullDistance: GRAPHICS_PRESETS.medium.overlayCullDistance,
  });

  // Branch 2: prefers opts.cameraPosition and opts.cullDistance over trailing args, else falls back to cachedCullDistance
  const optsCam = { x: 7, z: 8 };
  wrapped.updateEffect(
    3.5,
    { reducedMotion: false, cameraPosition: optsCam, cullDistance: 90 },
    explicitCam,
    'high',
  );
  assert.deepEqual(updateCalls[5].snapshot, {
    reducedMotion: false,
    cameraPosition: optsCam,
    cullDistance: 90,
  });

  wrapped.updateEffect(4.0, { reducedMotion: false }, explicitCam, null);
  assert.deepEqual(updateCalls[6].snapshot, {
    reducedMotion: false,
    cameraPosition: explicitCam,
    cullDistance: GRAPHICS_PRESETS.low.overlayCullDistance,
  });

  // Reusable options object is shared across all branch 1 & 2 calls (zero per-frame allocation)
  for (let i = 1; i <= 6; i++) {
    assert.equal(updateCalls[i].optsRef, updateCalls[0].optsRef);
  }

  // Branch 3: object opts with both trailing args undefined passes opts straight through
  const directOpts = { reducedMotion: true, cameraPosition: { x: 1, z: 2 }, cullDistance: 123 };
  wrapped.updateEffect(5.0, directOpts);
  assert.equal(updateCalls[7].optsRef, directOpts);
  assert.equal(updateCalls[7].elapsed, 5.0);
});
