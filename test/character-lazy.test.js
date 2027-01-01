import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as THREE from 'three';
import * as realCharacterModule from '../src/character.js';
import { createLazyCharacterController } from '../src/world.js';

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createFakeNamesContainer() {
  const children = [];
  const makeNode = (tag) => {
    const attrs = new Map();
    const classes = new Set();
    const node = {
      tagName: tag,
      className: '',
      textContent: '',
      hidden: false,
      style: {
        setProperty(key, value) {
          this[key] = value;
        },
      },
      dataset: {},
      children: [],
      classList: {
        add: (...names) => {
          for (const n of names) classes.add(n);
        },
        remove: (...names) => {
          for (const n of names) classes.delete(n);
        },
        toggle: (name, force) => {
          if (force) classes.add(name);
          else classes.delete(name);
        },
        contains: (name) => classes.has(name),
      },
      setAttribute(key, value) {
        attrs.set(key, String(value));
      },
      getAttribute(key) {
        return attrs.get(key) ?? null;
      },
      removeAttribute(key) {
        attrs.delete(key);
      },
      appendChild(child) {
        child.parentNode = node;
        node.children.push(child);
        return child;
      },
      append(...nodes) {
        for (const child of nodes) {
          if (typeof child === 'object' && child !== null) {
            node.appendChild(child);
          }
        }
      },
      remove() {
        const list = node.parentNode?.children;
        if (!list) return;
        const idx = list.indexOf(node);
        if (idx >= 0) list.splice(idx, 1);
        node.parentNode = null;
      },
    };
    return node;
  };

  const container = {
    children,
    appendChild(child) {
      child.parentNode = container;
      children.push(child);
      return child;
    },
    append(...nodes) {
      for (const child of nodes) {
        if (typeof child === 'object' && child !== null) {
          container.appendChild(child);
        }
      }
    },
  };

  const fakeDocument = {
    createElement: (tag) => makeNode(tag),
    createElementNS: (_ns, tag) => makeNode(tag),
  };

  return { container, fakeDocument };
}

function createSpyCharacterModule() {
  const calls = [];
  const createdLocals = [];
  const actorsMap = new Map();

  const actorsSystem = {
    add(player) {
      calls.push(['actors.add', { ...player }]);
      actorsMap.set(player.id, { ...player });
    },
    update(player) {
      calls.push(['actors.update', { ...player }]);
      const existing = actorsMap.get(player.id);
      if (existing) Object.assign(existing, player);
    },
    remove(id) {
      calls.push(['actors.remove', id]);
      actorsMap.delete(id);
    },
    setVoice(id, state) {
      calls.push(['actors.setVoice', id, state ? { ...state } : state]);
    },
    setPresence(id, state) {
      calls.push(['actors.setPresence', id, state ? { ...state } : state]);
    },
    setQuietMode(id, enabled) {
      calls.push(['actors.setQuietMode', id, enabled]);
    },
    setHandRaised(id, raised) {
      calls.push(['actors.setHandRaised', id, raised]);
    },
    showBubble(id, text, kind) {
      calls.push(['actors.showBubble', id, text, kind]);
    },
    clearBubble(id) {
      calls.push(['actors.clearBubble', id]);
    },
    triggerEmote(id, emote) {
      calls.push(['actors.triggerEmote', id, emote]);
    },
    setNameplateExpanded(activeId) {
      calls.push(['actors.setNameplateExpanded', activeId]);
    },
    refreshLocale() {
      calls.push(['actors.refreshLocale']);
    },
    animate(...args) {
      calls.push(['actors.animate', args.length]);
    },
    clear() {
      calls.push(['actors.clear']);
      actorsMap.clear();
    },
    getActors() {
      return actorsMap;
    },
  };

  const mod = {
    createCharacterSystem(_scene, _names) {
      calls.push(['createCharacterSystem']);
      return actorsSystem;
    },
    createCharacter(_scene, _names, player) {
      calls.push(['createCharacter', { ...player }]);
      const avatar = {
        player: { ...player },
        visible: null,
        disposed: false,
        update(next) {
          calls.push(['local.update', { ...next }]);
        },
        setVisible(visible, opts) {
          avatar.visible = visible;
          calls.push(['local.setVisible', visible, opts]);
        },
        setPresence(state) {
          calls.push(['local.setPresence', { ...state }]);
        },
        setQuietMode(enabled) {
          calls.push(['local.setQuietMode', enabled]);
        },
        setHandRaised(raised) {
          calls.push(['local.setHandRaised', raised]);
        },
        showBubble(text, kind) {
          calls.push(['local.showBubble', text, kind]);
        },
        triggerEmote(emote) {
          calls.push(['local.triggerEmote', emote]);
        },
        refreshLocale() {
          calls.push(['local.refreshLocale']);
        },
        animate() {
          calls.push(['local.animate']);
        },
        dispose() {
          avatar.disposed = true;
          calls.push(['local.dispose']);
        },
      };
      createdLocals.push(avatar);
      return avatar;
    },
  };

  return { mod, calls, createdLocals, actorsMap };
}

test('src/world.js dynamically loads ./character.js without a static top-level import', () => {
  const worldSrc = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');
  assert.equal(
    /^\s*import\s+[\s\S]*?from\s+['"]\.\/character\.js['"]/m.test(worldSrc),
    false,
    'src/world.js must not statically import ./character.js',
  );
  assert.match(
    worldSrc,
    /import\(\s*['"]\.\/character\.js['"]\s*\)/,
    'src/world.js must dynamically import ./character.js',
  );
});

test('createLazyCharacterController defers load until first local or remote player and replays local/remote state deterministically', async () => {
  const deferred = createDeferred();
  let loadCalls = 0;
  let cameraMode = 'first-person';
  const { mod, calls, createdLocals } = createSpyCharacterModule();

  const controller = createLazyCharacterController(null, null, {
    loadModule: () => {
      loadCalls += 1;
      return deferred.promise;
    },
    getCameraMode: () => cameraMode,
  });

  // No-op calls before join must not trigger character chunk loading
  controller.setLocalPlayer(null);
  controller.remove('missing');
  controller.clear();
  controller.refreshLocale();
  assert.equal(controller.getActors(), null);
  assert.equal(loadCalls, 0, 'non-spawning calls must not trigger character.js load');

  // Local player burst + camera mode switch while loading
  controller.setLocalPlayer({
    id: 'self-1',
    name: 'Marisol',
    color: '#ff9900',
    x: 1,
    north: 2,
    floor: 0.9,
    angle: 0.5,
  });
  controller.setLocalPresence({ status: 'busy', statusText: 'At plaza' });
  controller.setLocalPresence({ afk: true });
  controller.setLocalQuietMode(true);
  controller.setLocalHandRaised(true);
  controller.triggerLocalEmote('wave');
  controller.showLocalBubble('Hola!', 'chat');
  cameraMode = 'third-person';

  // Remote players burst + high-frequency updates coalesced per player ID
  controller.add({
    id: 'p1',
    name: 'Hector',
    color: '#33aaff',
    x: 0,
    north: 10,
    floor: 0.9,
    angle: 0,
    sitting: false,
  });
  controller.add({
    id: 'p2',
    name: 'Imelda',
    color: '#ff44aa',
    x: 5,
    north: 12,
    floor: 0.9,
    angle: 1,
    sitting: false,
  });
  for (let i = 1; i <= 50; i += 1) {
    controller.update({
      id: 'p1',
      x: i,
      north: 10 + i,
      floor: 1.5,
      angle: 1.25,
      sitting: i === 50,
    });
  }
  controller.setVoice('p1', { mic: true, speaking: true, muted: false });
  controller.setPresence('p1', { status: 'dnd', statusEmoji: '🎵' });
  controller.setQuietMode('p1', true);
  controller.setHandRaised('p1', true);
  controller.showBubble('p1', 'First', 'chat');
  controller.clearBubble('p1');
  controller.triggerEmote('p1', 'cheer');
  controller.setNameplateExpanded('p1');

  // Remove p2 before chunk resolves — must never appear on replay
  controller.remove('p2');

  assert.equal(loadCalls, 1, 'concurrent local and remote calls must share a single-flight load');
  assert.equal(controller.loaded, false);

  deferred.resolve(mod);
  await controller.whenPendingLoad();
  assert.equal(controller.loaded, true);

  // Local avatar created with current third-person visibility and merged presence
  assert.equal(createdLocals.length, 1);
  assert.equal(createdLocals[0].visible, true);

  assert.deepEqual(calls, [
    ['createCharacterSystem'],
    [
      'createCharacter',
      {
        id: 'self-1',
        name: 'Marisol',
        color: '#ff9900',
        x: 1,
        north: 2,
        floor: 0.9,
        angle: 0.5,
      },
    ],
    ['local.setPresence', { status: 'busy', statusText: 'At plaza', afk: true }],
    ['local.setQuietMode', true],
    ['local.setHandRaised', true],
    ['local.triggerEmote', 'wave'],
    ['local.showBubble', 'Hola!', 'chat'],
    ['local.setVisible', true, { showNameplate: false }],
    ['local.refreshLocale'],
    [
      'actors.add',
      {
        id: 'p1',
        name: 'Hector',
        color: '#33aaff',
        x: 50,
        north: 60,
        floor: 1.5,
        angle: 1.25,
        sitting: true,
      },
    ],
    ['actors.setPresence', 'p1', { status: 'dnd', statusEmoji: '🎵' }],
    ['actors.setQuietMode', 'p1', true],
    ['actors.setHandRaised', 'p1', true],
    ['actors.setVoice', 'p1', { mic: true, speaking: true, muted: false }],
    ['actors.triggerEmote', 'p1', 'cheer'],
    ['actors.setNameplateExpanded', 'p1'],
    ['actors.refreshLocale'],
  ]);

  // p2 was removed before load and must not exist in actors
  assert.equal(controller.getActors().has('p1'), true);
  assert.equal(controller.getActors().has('p2'), false);
});

test('clear() during pending load invalidates previous room state and supports immediate room switch replay', async () => {
  // Case 1: Disconnect (clear) before chunk resolves -> zero avatars replayed
  const deferredDisconnect = createDeferred();
  const spyDisconnect = createSpyCharacterModule();
  const c1 = createLazyCharacterController(null, null, {
    loadModule: () => deferredDisconnect.promise,
  });

  c1.setLocalPlayer({ id: 'self-a', name: 'A', color: '#fff', x: 0, north: 0, floor: 0, angle: 0 });
  c1.add({ id: 'old-peer', name: 'Old', color: '#fff', x: 1, north: 1, floor: 0, angle: 0 });
  c1.clear();

  deferredDisconnect.resolve(spyDisconnect.mod);
  await c1.whenPendingLoad();
  assert.equal(c1.localAvatar, null);
  assert.equal(c1.getActors().size, 0);
  assert.deepEqual(spyDisconnect.calls, [['createCharacterSystem']]);

  // Case 2: Switch from Room A to Room B while chunk is still downloading -> only Room B replays
  const deferredSwitch = createDeferred();
  const spySwitch = createSpyCharacterModule();
  const c2 = createLazyCharacterController(null, null, {
    loadModule: () => deferredSwitch.promise,
  });

  c2.setLocalPlayer({ id: 'self-a', name: 'A', color: '#fff', x: 0, north: 0, floor: 0, angle: 0 });
  c2.add({ id: 'room-a-peer', name: 'PeerA', color: '#f00', x: 1, north: 1, floor: 0, angle: 0 });
  c2.clear();
  c2.setLocalPlayer({ id: 'self-b', name: 'B', color: '#0f0', x: 9, north: 9, floor: 1, angle: 2 });
  c2.add({ id: 'room-b-peer', name: 'PeerB', color: '#00f', x: 4, north: 5, floor: 1, angle: 0 });

  deferredSwitch.resolve(spySwitch.mod);
  await c2.whenPendingLoad();
  assert.equal(c2.localAvatar.player.id, 'self-b');
  assert.equal(c2.getActors().has('room-a-peer'), false);
  assert.equal(c2.getActors().has('room-b-peer'), true);
});

test('load failure does not throw and retries cleanly on subsequent join or add', async () => {
  let attempts = 0;
  const errors = [];
  const { mod, actorsMap } = createSpyCharacterModule();

  const controller = createLazyCharacterController(null, null, {
    loadModule: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('network offline');
      return mod;
    },
    onError: (err) => errors.push(err.message),
  });

  controller.add({ id: 'p1', name: 'Elena', color: '#ff0', x: 2, north: 3, floor: 0, angle: 0 });
  await controller.whenPendingLoad();
  assert.equal(controller.loaded, false);
  assert.deepEqual(errors, ['network offline']);

  // Retry triggered by another add() reconciles both previously buffered and newly added players
  controller.add({ id: 'p2', name: 'Dante', color: '#0ff', x: 4, north: 5, floor: 0, angle: 0 });
  await controller.whenPendingLoad();
  assert.equal(controller.loaded, true);
  assert.equal(attempts, 2);
  assert.equal(actorsMap.has('p1'), true);
  assert.equal(actorsMap.has('p2'), true);
});

test('replays buffered local and remote state into the real src/character.js module', async () => {
  const prevDocument = globalThis.document;
  const { container, fakeDocument } = createFakeNamesContainer();
  globalThis.document = fakeDocument;

  try {
    const deferred = createDeferred();
    const scene = new THREE.Scene();
    const controller = createLazyCharacterController(scene, container, {
      loadModule: () => deferred.promise,
      getCameraMode: () => 'third-person',
    });

    controller.setLocalPlayer({
      id: 'local-1',
      name: 'Miguel',
      color: '#e85d3f',
      x: 2,
      north: 70,
      floor: 0.9,
      angle: 0,
    });
    controller.setLocalQuietMode(true);
    controller.setLocalHandRaised(true);
    controller.add({
      id: 'remote-1',
      name: 'Hector',
      color: '#4ea8de',
      x: 4,
      north: 72,
      floor: 0.9,
      angle: 0.2,
    });
    controller.update({
      id: 'remote-1',
      x: 6,
      north: 75,
      floor: 0.9,
      angle: 0.8,
      sitting: true,
    });
    controller.setVoice('remote-1', { mic: true, speaking: false, muted: true });
    controller.setQuietMode('remote-1', true);
    controller.setHandRaised('remote-1', true);
    controller.add({
      id: 'remote-ghost',
      name: 'Ghost',
      color: '#999999',
      x: 0,
      north: 0,
      floor: 0,
      angle: 0,
    });
    controller.remove('remote-ghost');

    deferred.resolve(realCharacterModule);
    await controller.whenPendingLoad();

    const actors = controller.getActors();
    assert.equal(actors.size, 1);
    assert.equal(actors.has('remote-ghost'), false);

    const hector = actors.get('remote-1');
    assert.equal(hector.x, 6);
    assert.equal(hector.z, -75);
    assert.equal(hector.sitting, true);
    assert.equal(hector.handRaised, true);
    assert.equal(hector.label.dataset.mic, 'true');
    assert.equal(hector.label.dataset.muted, 'true');
    assert.equal(hector.label.dataset.speaking, 'false');
    assert.equal(hector.label.dataset.quiet, 'true');
    assert.equal(hector.label.dataset.handRaised, 'true');

    controller.clear();
    assert.equal(controller.getActors().size, 0);
    assert.equal(controller.localAvatar, null);
  } finally {
    globalThis.document = prevDocument;
  }
});

test('animateLocal skips hidden per-frame setVisible/update/animate calls, reuses frozen options, and updates before showing', async () => {
  const { mod, calls } = createSpyCharacterModule();
  let cameraMode = 'first-person';
  const controller = createLazyCharacterController(null, null, {
    loadModule: async () => mod,
    getCameraMode: () => cameraMode,
  });

  const player = {
    id: 'local-1',
    name: 'Marisol',
    color: '#ff9900',
    x: 1,
    north: 2,
    floor: 0,
    angle: 0.2,
  };
  controller.setLocalPlayer(player);
  await controller.whenPendingLoad();
  calls.length = 0;

  const localUpdate = { x: 0, north: 0, floor: 0, angle: 0, sitting: false };
  // Multiple hidden first-person frames must do zero setVisible/update/animate calls
  for (let i = 0; i < 10; i += 1) {
    player.x += 1;
    controller.animateLocal(null, 1280, 720, 0.016, false, player, false, localUpdate);
  }
  assert.deepEqual(
    calls,
    [],
    'hidden first-person frames must not call setVisible, update, or animate',
  );

  // Transition to visible third-person: update must precede setVisible(true, frozenOpts)
  cameraMode = 'third-person';
  controller.animateLocal(null, 1280, 720, 0.016, false, player, true, localUpdate);
  assert.equal(calls.length, 3);
  assert.equal(calls[0][0], 'local.update');
  assert.equal(calls[0][1].x, 11);
  assert.equal(calls[1][0], 'local.setVisible');
  assert.equal(calls[1][1], true);
  const showOpts = calls[1][2];
  assert.deepEqual(showOpts, { showNameplate: false });
  assert.equal(Object.isFrozen(showOpts), true, 'visibility options must be frozen');
  assert.equal(calls[2][0], 'local.animate');

  // Subsequent visible frame must not repeat setVisible
  calls.length = 0;
  controller.animateLocal(null, 1280, 720, 0.016, false, player, true, localUpdate);
  assert.deepEqual(
    calls.map((c) => c[0]),
    ['local.update', 'local.animate'],
  );

  // Transition back to hidden: must call setVisible(false, same frozen opts) once, then stop
  calls.length = 0;
  controller.animateLocal(null, 1280, 720, 0.016, false, player, false, localUpdate);
  controller.animateLocal(null, 1280, 720, 0.016, false, player, false, localUpdate);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'local.setVisible');
  assert.equal(calls[0][1], false);
  assert.equal(
    calls[0][2],
    showOpts,
    'animateLocal must reuse the exact same frozen LOCAL_VISIBILITY_OPTIONS object',
  );
});

test('createLazyCharacterController routes localAvatar through actors.createLocalAvatar when available and isolates setLocalPlayer(null)', async () => {
  const prevDocument = globalThis.document;
  const { container, fakeDocument } = createFakeNamesContainer();
  globalThis.document = fakeDocument;

  try {
    const scene = new THREE.Scene();
    const controller = createLazyCharacterController(scene, container, {
      loadModule: async () => realCharacterModule,
      getCameraMode: () => 'third-person',
    });

    controller.setLocalPlayer({
      id: 'local-batched',
      name: 'Miguel',
      color: '#e85d3f',
      x: 0,
      north: 8,
      floor: 0,
      angle: 0,
    });
    controller.add({
      id: 'remote-1',
      name: 'Hector',
      color: '#4ea8de',
      x: 2,
      north: 8,
      floor: 0,
      angle: 0,
    });
    await controller.whenPendingLoad();

    let instancedMeshes = 0;
    let regularMeshes = 0;
    scene.traverse((obj) => {
      if (obj.isInstancedMesh) instancedMeshes += 1;
      else if (obj.isMesh) regularMeshes += 1;
    });
    assert.equal(instancedMeshes, 12, 'expected 12 InstancedMesh buckets from character system');
    assert.equal(regularMeshes, 0, 'localAvatar must not add uninstanced THREE.Mesh objects');

    // Disposing local player via setLocalPlayer(null) must not clear remote visitors
    controller.setLocalPlayer(null);
    assert.equal(controller.localAvatar, null);
    assert.equal(controller.getActors().size, 1);
    assert.equal(controller.getActors().has('remote-1'), true);

    controller.clear();
  } finally {
    globalThis.document = prevDocument;
  }
});

test('animateLocal forwards riding and visualFloor to localAvatar.update and passes isLocal to createCharacter fallback', async () => {
  const { mod, calls } = createSpyCharacterModule();
  const createCharOptions = [];
  const origCreateCharacter = mod.createCharacter;
  mod.createCharacter = (scene, names, player, options) => {
    createCharOptions.push(options);
    return origCreateCharacter(scene, names, player, options);
  };

  const controller = createLazyCharacterController(null, null, {
    loadModule: async () => mod,
    getCameraMode: () => 'third-person',
  });

  const player = {
    id: 'local-rider',
    name: 'Miguel',
    color: '#ff9900',
    x: 4,
    north: 12,
    floor: 1.5,
    angle: 0.75,
  };
  controller.setLocalPlayer(player);
  await controller.whenPendingLoad();
  assert.deepEqual(
    createCharOptions,
    [{ isLocal: true }],
    'standalone createCharacter fallback must receive { isLocal: true }',
  );

  calls.length = 0;
  const localUpdate = {
    x: 0,
    north: 0,
    floor: 0,
    angle: 0,
    sitting: false,
    sitDrop: null,
    riding: true,
  };
  controller.animateLocal(null, 1280, 720, 1 / 60, false, player, true, localUpdate, 1.28);

  const updateCall = calls.find(([name]) => name === 'local.update');
  assert.ok(updateCall, 'expected local.update call');
  assert.equal(updateCall[1].riding, true, 'animateLocal must forward riding flag');
  assert.equal(updateCall[1].floor, 1.28, 'animateLocal must forward visualFloor as floor');
  assert.equal(updateCall[1].x, 4);
  assert.equal(updateCall[1].north, 12);
  assert.equal(updateCall[1].angle, 0.75);

  // Omitting visualFloor falls back to player.floor
  calls.length = 0;
  localUpdate.riding = false;
  controller.animateLocal(null, 1280, 720, 1 / 60, false, player, true, localUpdate);
  const fallbackCall = calls.find(([name]) => name === 'local.update');
  assert.ok(fallbackCall, 'expected local.update call');
  assert.equal(fallbackCall[1].riding, false);
  assert.equal(fallbackCall[1].floor, 1.5, 'omitting visualFloor must fall back to player.floor');

  controller.clear();
});
