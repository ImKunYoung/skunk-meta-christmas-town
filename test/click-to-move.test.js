import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  canStand,
  clipCameraSegment,
  floorAt,
  moveFloor,
  RUN_SPEED,
  resolveSlidingStep,
  WALK_SPEED,
} from '../shared/navigation.js';
import {
  ARRIVAL_RADIUS,
  CLICK_MAX_DURATION_MS,
  CLICK_MAX_MOVE_PX,
  classifyCanvasPointerRelease,
  createClickToMoveController,
  DOUBLE_CLICK_MAX_PX,
  DOUBLE_CLICK_MS,
  isDoubleClickGround,
  lerpAngle,
  pickGroundPoint,
  STALL_TIMEOUT_MS,
  TOUCH_DOUBLE_TAP_MAX_PX,
  TOUCH_DOUBLE_TAP_MS,
  TOUCH_TAP_MAX_DURATION_MS,
  TOUCH_TAP_MAX_MOVE_PX,
} from '../src/click-to-move.js';
import { createGroundRing } from '../src/ground-ring.js';
import { createCanvasBoundsCache } from '../src/world.js';

test('classifyCanvasPointerRelease distinguishes short clicks from drag-look and touch', () => {
  assert.equal(
    classifyCanvasPointerRelease({
      startX: 400,
      startY: 300,
      endX: 403,
      endY: 304,
      durationMs: 120,
      dragged: false,
      pointerType: 'mouse',
    }),
    'click',
  );
  // Exactly at the 5px / 250ms boundary is still a short click.
  assert.equal(
    classifyCanvasPointerRelease({
      startX: 100,
      startY: 100,
      endX: 105,
      endY: 100,
      durationMs: CLICK_MAX_DURATION_MS,
      dragged: false,
      pointerType: 'mouse',
    }),
    'click',
  );
  // Movement > 5px classifies as drag.
  assert.equal(
    classifyCanvasPointerRelease({
      startX: 100,
      startY: 100,
      endX: 100 + CLICK_MAX_MOVE_PX + 1,
      endY: 100,
      durationMs: 90,
      dragged: false,
      pointerType: 'mouse',
    }),
    'drag',
  );
  // Duration > 250ms classifies as drag/hold.
  assert.equal(
    classifyCanvasPointerRelease({
      startX: 100,
      startY: 100,
      endX: 100,
      endY: 100,
      durationMs: CLICK_MAX_DURATION_MS + 1,
      dragged: false,
      pointerType: 'mouse',
    }),
    'drag',
  );
  // Touch taps allow wider finger jitter and slightly longer press duration than mouse clicks.
  assert.ok(TOUCH_TAP_MAX_MOVE_PX > CLICK_MAX_MOVE_PX);
  assert.ok(TOUCH_TAP_MAX_DURATION_MS > CLICK_MAX_DURATION_MS);
  assert.equal(
    classifyCanvasPointerRelease({
      startX: 100,
      startY: 100,
      endX: 100 + CLICK_MAX_MOVE_PX + 3,
      endY: 100,
      durationMs: CLICK_MAX_DURATION_MS + 30,
      dragged: false,
      pointerType: 'touch',
    }),
    'click',
  );
  // Touch movement beyond TOUCH_TAP_MAX_MOVE_PX classifies as drag-to-look.
  assert.equal(
    classifyCanvasPointerRelease({
      startX: 100,
      startY: 100,
      endX: 100 + TOUCH_TAP_MAX_MOVE_PX + 1,
      endY: 100,
      durationMs: 90,
      dragged: false,
      pointerType: 'touch',
    }),
    'drag',
  );
  // Touch duration beyond TOUCH_TAP_MAX_DURATION_MS classifies as drag/hold.
  assert.equal(
    classifyCanvasPointerRelease({
      startX: 100,
      startY: 100,
      endX: 100,
      endY: 100,
      durationMs: TOUCH_TAP_MAX_DURATION_MS + 1,
      dragged: false,
      pointerType: 'touch',
    }),
    'drag',
  );
  // Releases after a two-finger pinch gesture are ignored so lifting fingers never triggers a tap.
  assert.equal(
    classifyCanvasPointerRelease({
      startX: 100,
      startY: 100,
      endX: 100,
      endY: 100,
      durationMs: 60,
      dragged: false,
      pinched: true,
      pointerType: 'touch',
    }),
    'ignore',
  );
});

test('isDoubleClickGround detects rapid ground clicks and touch double-taps within tolerances', () => {
  const first = { x: 520, y: 410, at: 1000 };
  assert.equal(
    isDoubleClickGround(first, { x: 526, y: 414, at: 1000 + DOUBLE_CLICK_MS - 50 }),
    true,
  );
  assert.equal(
    isDoubleClickGround(first, { x: 520, y: 410, at: 1000 + DOUBLE_CLICK_MS + 10 }),
    false,
  );
  assert.equal(
    isDoubleClickGround(first, { x: 520 + DOUBLE_CLICK_MAX_PX + 5, y: 410, at: 1120 }),
    false,
  );

  // Touch double-taps allow wider finger jitter and timing than mouse double-clicks.
  assert.ok(TOUCH_DOUBLE_TAP_MAX_PX > DOUBLE_CLICK_MAX_PX);
  assert.ok(TOUCH_DOUBLE_TAP_MS > DOUBLE_CLICK_MS);
  const firstTouch = { x: 200, y: 300, at: 2000, pointerType: 'touch' };
  assert.equal(
    isDoubleClickGround(firstTouch, {
      x: 200 + DOUBLE_CLICK_MAX_PX + 6,
      y: 300,
      at: 2000 + DOUBLE_CLICK_MS + 20,
      pointerType: 'touch',
    }),
    true,
  );
  assert.equal(
    isDoubleClickGround(firstTouch, {
      x: 200 + TOUCH_DOUBLE_TAP_MAX_PX + 2,
      y: 300,
      at: 2150,
      pointerType: 'touch',
    }),
    false,
  );
  assert.equal(
    isDoubleClickGround(firstTouch, {
      x: 200,
      y: 300,
      at: 2000 + TOUCH_DOUBLE_TAP_MS + 10,
      pointerType: 'touch',
    }),
    false,
  );
  // Do not pair a touch tap with a mouse click.
  assert.equal(
    isDoubleClickGround(firstTouch, { x: 200, y: 300, at: 2100, pointerType: 'mouse' }),
    false,
  );
});

test('pickGroundPoint picks valid Marigold Bridge ground and rejects sky and off-walkable areas', () => {
  // Camera standing on Marigold Bridge at (0, floor=0, north=0 => z=0) looking forward & down.
  const bridgeHit = pickGroundPoint({
    origin: { x: 0, y: 1.64, z: 0 },
    direction: { x: 0, y: -0.22, z: -1 },
    floorAt,
    canStand,
    clipCameraSegment,
  });
  assert.ok(bridgeHit, 'Expected walkable ground hit on Marigold Bridge');
  assert.ok(
    bridgeHit.north > 3 && bridgeHit.north < 15,
    `Unexpected bridge north: ${bridgeHit.north}`,
  );
  assert.ok(Math.abs(bridgeHit.x) < 1, `Unexpected bridge x: ${bridgeHit.x}`);
  assert.equal(canStand(bridgeHit.x, bridgeHit.north, bridgeHit.floor), true);
  assert.ok(
    Math.abs(bridgeHit.floor - floorAt(bridgeHit.x, bridgeHit.north, bridgeHit.floor)) < 0.05,
  );

  // Looking upward into the sky returns null.
  const skyHit = pickGroundPoint({
    origin: { x: 0, y: 1.64, z: 0 },
    direction: { x: 0, y: 0.4, z: -1 },
    floorAt,
    canStand,
    clipCameraSegment,
  });
  assert.equal(skyHit, null);

  // Looking off the side of Marigold Bridge into the void/non-walkable area returns null.
  const voidHit = pickGroundPoint({
    origin: { x: 0, y: 1.64, z: 0 },
    direction: { x: 1, y: -0.15, z: 0 },
    floorAt,
    canStand,
    clipCameraSegment,
  });
  assert.equal(voidHit, null);

  // Ray blocked by an obstacle wall before reaching ground returns null.
  const blockedHit = pickGroundPoint({
    origin: { x: 0, y: 1.64, z: 0 },
    direction: { x: 0, y: -0.22, z: -1 },
    floorAt,
    canStand,
    clipCameraSegment: () => 0.05,
  });
  assert.equal(blockedHit, null);
});

test('pickGroundPoint skips upfront 48m occlusion march and runs one hit-distance LOS check', () => {
  const origin = { x: 0, y: 1.64, z: 0 };
  const nearDir = { x: 0, y: -0.35, z: -1 };

  const nearCalls = [];
  const nearHit = pickGroundPoint({
    origin,
    direction: nearDir,
    floorAt,
    canStand,
    clipCameraSegment: (x0, n0, y0, x1, n1, y1, radius) => {
      const dist = Math.hypot(x1 - x0, n1 - n0, y1 - y0);
      nearCalls.push({ dist, radius });
      return clipCameraSegment(x0, n0, y0, x1, n1, y1, radius);
    },
  });
  assert.ok(nearHit, 'Expected near floor hit on Marigold Bridge');
  assert.equal(nearCalls.length, 1, 'Expected exactly one hit-distance clipCameraSegment call');
  assert.ok(
    nearCalls[0].dist < 10,
    `Expected hit-distance LOS check (< 10m), got ${nearCalls[0].dist.toFixed(2)}m`,
  );

  // Occluded floor hit returns null after one hit-distance LOS check.
  const occludedCalls = [];
  const occludedHit = pickGroundPoint({
    origin,
    direction: nearDir,
    floorAt,
    canStand,
    clipCameraSegment: (x0, n0, y0, x1, n1, y1, radius) => {
      occludedCalls.push({ dist: Math.hypot(x1 - x0, n1 - n0, y1 - y0), radius });
      return 0.4;
    },
  });
  assert.equal(occludedHit, null);
  assert.equal(occludedCalls.length, 1, 'Expected one hit-distance LOS check for occluded floor');
  assert.ok(occludedCalls[0].dist < 10);

  // Void and sky rays perform zero clipCameraSegment calls (no upfront 48m march).
  let missCalls = 0;
  const countClip = (...args) => {
    missCalls += 1;
    return clipCameraSegment(...args);
  };
  assert.equal(
    pickGroundPoint({
      origin,
      direction: { x: 1, y: -0.15, z: 0 },
      floorAt,
      canStand,
      clipCameraSegment: countClip,
    }),
    null,
  );
  assert.equal(
    pickGroundPoint({
      origin,
      direction: { x: 0, y: 0.4, z: -1 },
      floorAt,
      canStand,
      clipCameraSegment: countClip,
    }),
    null,
  );
  assert.equal(
    pickGroundPoint({
      origin,
      direction: nearDir,
      floorAt,
      canStand,
      clipCameraSegment: countClip,
      maxDistance: 0.2,
    }),
    null,
  );
  assert.equal(missCalls, 0, 'Expected zero upfront clipCameraSegment calls on non-hitting rays');
});

test('world.pickGround uses cached canvas bounds instead of calling getBoundingClientRect per hover pick', () => {
  let rectCalls = 0;
  let currentRect = { left: 0, top: 0, width: 0, height: 0 };
  const canvas = {
    clientWidth: 0,
    clientHeight: 0,
    getBoundingClientRect() {
      rectCalls += 1;
      return currentRect;
    },
  };

  const bounds = createCanvasBoundsCache(canvas);

  // Initial zero-size layout refreshes once and reports zero dimensions.
  const empty = bounds.get();
  assert.equal(empty.width, 0);
  assert.equal(empty.height, 0);
  assert.equal(rectCalls, 1);

  // Late layout completion refreshes once on next get() and caches the bounds.
  currentRect = { left: 12, top: 8, width: 1280, height: 720 };
  canvas.clientWidth = 1280;
  canvas.clientHeight = 720;
  const firstValid = bounds.get();
  assert.deepEqual(firstValid, { left: 12, top: 8, width: 1280, height: 720 });
  assert.equal(rectCalls, 2);

  // Repeated hover picks reuse cached bounds without triggering layout reads.
  for (let i = 0; i < 20; i++) {
    const cached = bounds.get();
    assert.equal(cached.width, 1280);
    assert.equal(cached.height, 720);
  }
  assert.equal(
    rectCalls,
    2,
    'Hover picks must not call getBoundingClientRect once bounds are cached',
  );

  // Explicit refresh (called by resize) updates cached bounds.
  currentRect = { left: 0, top: 0, width: 1920, height: 1080 };
  canvas.clientWidth = 1920;
  canvas.clientHeight = 1080;
  bounds.refresh();
  assert.deepEqual(bounds.get(), { left: 0, top: 0, width: 1920, height: 1080 });
  assert.equal(rectCalls, 3);

  // Falls back to clientWidth/clientHeight when getBoundingClientRect returns zero or is absent.
  const fallbackBounds = createCanvasBoundsCache({
    clientWidth: 800,
    clientHeight: 600,
    getBoundingClientRect: () => ({ left: 4, top: 6, width: 0, height: 0 }),
  });
  assert.deepEqual(fallbackBounds.get(), { left: 4, top: 6, width: 800, height: 600 });

  // Verify src/world.js wires resize() and pickGround() to cached canvasBounds.
  const worldSrc = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');
  const resizeMatch = worldSrc.match(/function resize\(\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(resizeMatch, 'Expected resize() in src/world.js');
  assert.match(resizeMatch[0], /canvasBounds\.refresh\(\)/);

  const pickGroundMatch = worldSrc.match(/pickGround\(clientX,\s*clientY\)\s*\{[\s\S]*?\n {4}\},/);
  assert.ok(pickGroundMatch, 'Expected pickGround(clientX, clientY) in src/world.js');
  assert.match(pickGroundMatch[0], /canvasBounds\.get\(\)/);
  assert.doesNotMatch(
    pickGroundMatch[0],
    /getBoundingClientRect/,
    'pickGround() must not call getBoundingClientRect() directly',
  );
});

test('click-to-move controller walks at WALK_SPEED, runs at RUN_SPEED, and arrives cleanly', () => {
  const controller = createClickToMoveController({
    moveFloor,
    resolveSlidingStep,
    walkSpeed: WALK_SPEED,
    runSpeed: RUN_SPEED,
    angleLerp: lerpAngle,
  });

  const self = { x: 0, north: 0, floor: 0 };
  let yaw = 0.5;
  controller.setTarget({ x: 0, north: 6, floor: 0 }, { running: false });
  assert.equal(controller.isActive(), true);

  let steps = 0;
  let arrived = false;
  let firstStepSpeed = 0;
  while (controller.isActive() && steps < 200) {
    steps++;
    controller.step({
      dt: 0.1,
      self,
      currentYaw: yaw,
      onStepMoved: ({ x, north, floor, yaw: nextYaw, moved, running }) => {
        if (steps === 1) firstStepSpeed = moved / 0.1;
        assert.equal(running, false);
        self.x = x;
        self.north = north;
        self.floor = floor;
        yaw = nextYaw;
      },
      onArrived: () => {
        arrived = true;
      },
    });
  }

  assert.equal(arrived, true);
  assert.equal(controller.isActive(), false);
  assert.ok(
    Math.abs(firstStepSpeed - WALK_SPEED) < 0.15,
    `Expected WALK_SPEED, got ${firstStepSpeed}`,
  );
  assert.ok(Math.hypot(self.x - 0, self.north - 6) <= ARRIVAL_RADIUS + 0.01);
  assert.ok(Math.abs(yaw) < 0.05, `Expected yaw to interpolate toward 0, got ${yaw}`);

  // Double-click target runs at RUN_SPEED.
  controller.setTarget({ x: 0, north: 14, floor: 0 }, { running: true });
  let runSpeedMeasured = 0;
  controller.step({
    dt: 0.1,
    self,
    currentYaw: yaw,
    onStepMoved: ({ x, north, floor, moved, running }) => {
      assert.equal(running, true);
      runSpeedMeasured = moved / 0.1;
      self.x = x;
      self.north = north;
      self.floor = floor;
    },
  });
  assert.ok(
    Math.abs(runSpeedMeasured - RUN_SPEED) < 0.15,
    `Expected RUN_SPEED, got ${runSpeedMeasured}`,
  );

  // Cancellation clears immediately.
  assert.equal(controller.cancel(), true);
  assert.equal(controller.isActive(), false);
});

test('click-to-move controller cancels gracefully after stalling > 400ms against an obstacle', () => {
  const controller = createClickToMoveController({
    moveFloor: () => undefined,
    resolveSlidingStep: () => null,
    walkSpeed: WALK_SPEED,
    runSpeed: RUN_SPEED,
    angleLerp: lerpAngle,
  });

  const self = { x: 0, north: 0, floor: 0 };
  controller.setTarget({ x: 5, north: 5, floor: 0 }, { running: false });

  let stalled = false;
  // 350ms blocked -> still active (below 400ms threshold).
  for (let i = 0; i < 7; i++) {
    const status = controller.step({
      dt: 0.05,
      self,
      currentYaw: 0,
      onStalled: () => {
        stalled = true;
      },
    });
    assert.equal(status, 'blocked');
  }
  assert.equal(stalled, false);
  assert.equal(controller.isActive(), true);

  // One more 60ms frame crosses STALL_TIMEOUT_MS (400ms) -> stalls and cancels.
  const finalStatus = controller.step({
    dt: (STALL_TIMEOUT_MS - 350 + 10) / 1000,
    self,
    currentYaw: 0,
    onStalled: () => {
      stalled = true;
    },
  });
  assert.equal(finalStatus, 'stalled');
  assert.equal(stalled, true);
  assert.equal(controller.isActive(), false);
});

test('createGroundRing renders hover/destination rings and suppresses animation under reduced motion', () => {
  const ring = createGroundRing();
  assert.equal(ring.getState().hoverVisible, false);
  assert.equal(ring.getState().targetVisible, false);

  const animatedA = ring.update({
    hover: { x: 1, north: 5, floor: 0 },
    target: { x: 2, north: 10, floor: 0, running: false },
    cameraPosition: { x: 0, y: 1.64, z: 0 },
    ambientTime: 0.1,
    reducedMotion: false,
  });
  const animatedB = ring.update({
    hover: { x: 1, north: 5, floor: 0 },
    target: { x: 2, north: 10, floor: 0, running: false },
    cameraPosition: { x: 0, y: 1.64, z: 0 },
    ambientTime: 0.65,
    reducedMotion: false,
  });
  assert.equal(animatedA.hoverVisible, true);
  assert.equal(animatedA.targetVisible, true);
  assert.notEqual(animatedA.rippleScale, animatedB.rippleScale);

  const reducedA = ring.update({
    hover: null,
    target: { x: 2, north: 10, floor: 0, running: false },
    cameraPosition: { x: 0, y: 1.64, z: 0 },
    ambientTime: 0.1,
    reducedMotion: true,
  });
  const reducedB = ring.update({
    hover: null,
    target: { x: 2, north: 10, floor: 0, running: false },
    cameraPosition: { x: 0, y: 1.64, z: 0 },
    ambientTime: 0.65,
    reducedMotion: true,
  });
  assert.equal(reducedA.hoverVisible, false);
  assert.equal(reducedA.targetVisible, true);
  assert.equal(reducedA.rippleScale, reducedB.rippleScale);
  assert.equal(reducedA.chevronY, reducedB.chevronY);

  ring.dispose();
});
