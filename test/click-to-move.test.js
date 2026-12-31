import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  canStand,
  clipCameraSegment,
  floorAt,
  fountains,
  moveFloor,
  RUN_SPEED,
  resolveSlidingStep,
  WALK_SPEED,
} from '../shared/navigation.js';
import { createNavigation } from '../shared/navigation-core.js';
import {
  APPROACH_SLOWDOWN_RADIUS,
  ARRIVAL_RADIUS,
  CLICK_MAX_DURATION_MS,
  CLICK_MAX_MOVE_PX,
  classifyCanvasPointerRelease,
  createClickToMoveController,
  DEFAULT_PLAN_TIME_BUDGET_MS,
  DOUBLE_CLICK_MAX_PX,
  DOUBLE_CLICK_MS,
  isDoubleClickGround,
  lerpAngle,
  MIN_APPROACH_SPEED,
  pickGroundPoint,
  STALL_TIMEOUT_MS,
  TOUCH_DOUBLE_TAP_MAX_PX,
  TOUCH_DOUBLE_TAP_MS,
  TOUCH_TAP_MAX_DURATION_MS,
  TOUCH_TAP_MAX_MOVE_PX,
} from '../src/click-to-move.js';
import { BLOCKED_RING_DURATION_MS, createGroundRing } from '../src/ground-ring.js';
import { createLocalPathfinder } from '../src/pathfinding.js';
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

  const preparePointerRayMatch = worldSrc.match(
    /function preparePointerRay\([^)]*\)\s*\{[\s\S]*?\n {2}\}/,
  );
  assert.ok(preparePointerRayMatch, 'Expected preparePointerRay() in src/world.js');
  assert.match(preparePointerRayMatch[0], /canvasBounds\.get\(\)/);
  assert.doesNotMatch(
    preparePointerRayMatch[0],
    /getBoundingClientRect/,
    'preparePointerRay() must not call getBoundingClientRect() directly',
  );

  const pickGroundMatch = worldSrc.match(/pickGround\(clientX,\s*clientY\)\s*\{[\s\S]*?\n {4}\},/);
  assert.ok(pickGroundMatch, 'Expected pickGround(clientX, clientY) in src/world.js');
  assert.match(pickGroundMatch[0], /preparePointerRay\(/);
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
  let meshCount = 0;
  ring.group.traverse((obj) => {
    if (obj.isMesh) meshCount += 1;
  });
  assert.equal(meshCount, 2, 'expected createGroundRing to allocate exactly 2 meshes');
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

test('click-to-move routes around real plaza fountain in shared/district.json without stalling', () => {
  const fountain = fountains[0];
  assert.ok(fountain, 'Expected at least one fountain in shared/district.json');
  const start = {
    x: fountain.x - 4,
    north: fountain.north,
    floor: floorAt(fountain.x - 4, fountain.north, fountain.floor),
  };
  const goal = {
    x: fountain.x + 4,
    north: fountain.north,
    floor: floorAt(fountain.x + 4, fountain.north, fountain.floor),
  };
  assert.equal(canStand(start.x, start.north, start.floor), true);
  assert.equal(canStand(goal.x, goal.north, goal.floor), true);
  assert.equal(
    moveFloor(start.x, start.north, goal.x, goal.north, start.floor),
    undefined,
    'Straight line across fountain should be blocked',
  );

  const controller = createClickToMoveController({
    floorAt,
    canStand,
    moveFloor,
    resolveSlidingStep,
    walkSpeed: WALK_SPEED,
    runSpeed: RUN_SPEED,
    angleLerp: lerpAngle,
  });

  const self = { ...start };
  const planned = controller.setTarget(goal, { running: false, from: self });
  assert.ok(planned, 'Expected pathfinder to find a route around the fountain');

  let yaw = 0;
  let arrived = false;
  let stalled = false;
  let steps = 0;
  let maxWaypoints = controller.getWaypoints().length;
  while (controller.isActive() && steps < 300) {
    steps += 1;
    controller.step({
      dt: 0.05,
      self,
      currentYaw: yaw,
      onStepMoved: ({ x, north, floor, yaw: nextYaw }) => {
        self.x = x;
        self.north = north;
        self.floor = floor;
        yaw = nextYaw;
      },
      onArrived: () => {
        arrived = true;
      },
      onStalled: () => {
        stalled = true;
      },
    });
    maxWaypoints = Math.max(maxWaypoints, controller.getWaypoints().length);
  }

  assert.ok(
    maxWaypoints >= 2,
    `Expected multi-waypoint detour around fountain, got ${maxWaypoints}`,
  );
  assert.equal(stalled, false, 'Avatar must not stall while routing around fountain');
  assert.equal(arrived, true, 'Avatar should arrive at destination behind fountain');
  assert.ok(Math.hypot(self.x - goal.x, self.north - goal.north) <= ARRIVAL_RADIUS + 0.02);
});

test('click-to-move routes around concave U-shaped obstacle and arrives cleanly', () => {
  // Synthetic 24m x 24m plaza with a concave U-shaped wall trapping direct straight-line movement.
  const nav = createNavigation({
    walks: [['plaza', -12, 12, -12, 12, 0]],
    boxes: [
      // Back wall across x = [-3, 3], north = [1.5, 2.5]
      [-3, 3, 1.5, 2.5, 0, 2.5],
      // Left wing along x = [-3, -2], north = [-2.5, 2.5]
      [-3, -2, -2.5, 2.5, 0, 2.5],
      // Right wing along x = [2, 3], north = [-2.5, 2.5]
      [2, 3, -2.5, 2.5, 0, 2.5],
    ],
    obbs: [],
    circles: [],
  });

  const controller = createClickToMoveController({
    floorAt: nav.floorAt,
    canStand: nav.canStand,
    moveFloor: nav.moveFloor,
    resolveSlidingStep: nav.resolveSlidingStep,
    getDistrictVersion: nav.getDistrictVersion,
    walkSpeed: WALK_SPEED,
    runSpeed: RUN_SPEED,
    angleLerp: lerpAngle,
  });

  // Player starts inside the concave pocket at (0, 0) and clicks behind the back wall at (0, 5).
  const self = { x: 0, north: 0, floor: 0 };
  const goal = { x: 0, north: 5, floor: 0 };
  assert.equal(nav.moveFloor(self.x, self.north, goal.x, goal.north, 0), undefined);

  const planned = controller.setTarget(goal, { running: true, from: self });
  assert.ok(planned, 'Expected A* to route out of concave U-shaped pocket');

  let arrived = false;
  let stalled = false;
  let yaw = 0;
  let maxWaypoints = controller.getWaypoints().length;
  for (let i = 0; i < 400 && controller.isActive(); i++) {
    controller.step({
      dt: 0.05,
      self,
      currentYaw: yaw,
      onStepMoved: ({ x, north, floor, yaw: nextYaw }) => {
        self.x = x;
        self.north = north;
        self.floor = floor;
        yaw = nextYaw;
      },
      onArrived: () => {
        arrived = true;
      },
      onStalled: () => {
        stalled = true;
      },
    });
    maxWaypoints = Math.max(maxWaypoints, controller.getWaypoints().length);
  }

  assert.ok(
    maxWaypoints >= 3,
    `Expected >= 3 waypoints around U-shaped obstacle, got ${maxWaypoints}`,
  );
  assert.equal(stalled, false);
  assert.equal(arrived, true);
  assert.ok(Math.hypot(self.x - goal.x, self.north - goal.north) <= ARRIVAL_RADIUS + 0.02);
});

test('pathfinder rejects unreachable walled-off walkable surfaces and cancels active movement', () => {
  // Two disconnected walkable platforms separated by a void gap.
  const nav = createNavigation({
    walks: [
      ['west', -10, -2, -6, 6, 0],
      ['east', 2, 10, -6, 6, 0],
    ],
    boxes: [],
    obbs: [],
    circles: [],
  });

  const controller = createClickToMoveController({
    floorAt: nav.floorAt,
    canStand: nav.canStand,
    moveFloor: nav.moveFloor,
    resolveSlidingStep: nav.resolveSlidingStep,
    getDistrictVersion: nav.getDistrictVersion,
    planTimeBudgetMs: 50,
    walkSpeed: WALK_SPEED,
    runSpeed: RUN_SPEED,
    angleLerp: lerpAngle,
  });

  const self = { x: -6, north: 0, floor: 0 };
  // First start a valid walk on the west platform.
  assert.ok(controller.setTarget({ x: -4, north: 2, floor: 0 }, { from: self }));
  assert.equal(controller.isActive(), true);

  // Clicking walkable ground on the disconnected east platform rejects and cancels immediately.
  const unreachable = { x: 6, north: 0, floor: 0 };
  assert.equal(nav.canStand(unreachable.x, unreachable.north, unreachable.floor), true);
  const result = controller.setTarget(unreachable, { from: self });
  assert.equal(result, null, 'Unreachable target must return null');
  assert.equal(controller.isActive(), false, 'Active movement must be canceled immediately');
});

test('string-pulling produces direct line-of-sight segments with no grid zigzag and minimal corner waypoints', () => {
  const nav = createNavigation({
    walks: [['plaza', -12, 12, -12, 12, 0]],
    boxes: [[-1, 1, -1, 1, 0, 2.5]],
    obbs: [],
    circles: [],
  });

  const pathfinder = createLocalPathfinder({
    floorAt: nav.floorAt,
    canStand: nav.canStand,
    moveFloor: nav.moveFloor,
    getDistrictVersion: nav.getDistrictVersion,
  });

  // Open diagonal on plaza -> single direct waypoint (zero grid zigzag).
  const openPath = pathfinder.findPath(
    { x: -8, north: -8, floor: 0 },
    { x: -2, north: -4, floor: 0 },
  );
  assert.ok(openPath);
  assert.equal(openPath.length, 1, 'Open plaza segment should collapse to 1 direct waypoint');
  assert.deepEqual(openPath[0], { x: -2, north: -4, floor: 0 });

  // Path around a 2m x 2m pillar should smooth to 2-3 clean segments rather than ~15 grid steps.
  const detourPath = pathfinder.findPath(
    { x: -5, north: 0, floor: 0 },
    { x: 5, north: 0, floor: 0 },
  );
  assert.ok(detourPath);
  assert.ok(
    detourPath.length >= 2 && detourPath.length <= 4,
    `Expected smoothed detour of 2-4 waypoints, got ${detourPath.length}`,
  );
  // Every smoothed segment must be verified collision-free by moveFloor.
  let prev = { x: -5, north: 0, floor: 0 };
  for (const wp of detourPath) {
    const endFloor = nav.moveFloor(prev.x, prev.north, wp.x, wp.north, prev.floor);
    assert.notEqual(endFloor, undefined, 'Each smoothed segment must pass moveFloor');
    prev = { x: wp.x, north: wp.north, floor: endFloor };
  }
});

test('local pathfinder tile cache is bounded and clears automatically when district changes', () => {
  const nav = createNavigation({
    walks: [['plaza', -20, 20, -20, 20, 0]],
    boxes: [[-1, 1, -1, 1, 0, 2.5]],
    obbs: [],
    circles: [],
  });

  const pathfinder = createLocalPathfinder({
    floorAt: nav.floorAt,
    canStand: nav.canStand,
    moveFloor: nav.moveFloor,
    getDistrictVersion: nav.getDistrictVersion,
    maxTiles: 8,
  });

  // Initially lazy: zero tiles baked before any path query.
  assert.equal(pathfinder.getCacheStats().tileCount, 0);

  const path = pathfinder.findPath({ x: -6, north: 0, floor: 0 }, { x: 6, north: 0, floor: 0 });
  assert.ok(path && path.length >= 2);
  const statsAfter = pathfinder.getCacheStats();
  assert.ok(statsAfter.tileCount > 0, 'Expected tile cache to populate lazily');
  assert.ok(
    statsAfter.tileCount <= statsAfter.maxTiles,
    `Tile cache (${statsAfter.tileCount}) must stay within maxTiles (${statsAfter.maxTiles})`,
  );

  // Switching the active district automatically invalidates cached tiles.
  nav.setDistrict({
    walks: [['plaza', -20, 20, -20, 20, 0]],
    boxes: [],
    obbs: [],
    circles: [],
  });
  assert.equal(
    pathfinder.getCacheStats().tileCount,
    0,
    'Tile cache must clear automatically when district changes',
  );
});

test('click-to-move attempts one local replan on stall before firing onStalled', () => {
  let planCalls = 0;
  let allowMove = false;
  const controller = createClickToMoveController({
    moveFloor: () => 0,
    resolveSlidingStep: (x, north, floor, angle, distance) => {
      if (!allowMove) return null;
      return {
        x: x + Math.sin(angle) * distance,
        north: north + Math.cos(angle) * distance,
        floor,
        moved: distance,
      };
    },
    pathfinder: {
      findPath: (_from, goal) => {
        planCalls += 1;
        return [{ x: goal.x, north: goal.north, floor: goal.floor }];
      },
    },
    walkSpeed: WALK_SPEED,
    runSpeed: RUN_SPEED,
    angleLerp: lerpAngle,
  });

  const self = { x: 0, north: 0, floor: 0 };
  assert.ok(controller.setTarget({ x: 5, north: 0, floor: 0 }, { from: self }));
  assert.equal(planCalls, 1);

  let stalledCount = 0;
  // First 400ms stall triggers a single local replan instead of firing onStalled immediately.
  const firstStallStatus = controller.step({
    dt: STALL_TIMEOUT_MS / 1000,
    self,
    currentYaw: 0,
    onStalled: () => {
      stalledCount += 1;
    },
  });
  assert.equal(firstStallStatus, 'blocked');
  assert.equal(planCalls, 2, 'Expected exactly one replan attempt on first stall');
  assert.equal(stalledCount, 0);
  assert.equal(controller.isActive(), true);

  // A second 400ms stall after replan cancels and fires onStalled without replanning again.
  const secondStallStatus = controller.step({
    dt: STALL_TIMEOUT_MS / 1000,
    self,
    currentYaw: 0,
    onStalled: () => {
      stalledCount += 1;
    },
  });
  assert.equal(secondStallStatus, 'stalled');
  assert.equal(planCalls, 2, 'Must not replan more than once per target');
  assert.equal(stalledCount, 1);
  assert.equal(controller.isActive(), false);
  allowMove = true;
  assert.equal(allowMove, true);
});

test('createGroundRing renders coral-red blocked state and stays static under reducedMotion', () => {
  assert.equal(BLOCKED_RING_DURATION_MS, 600);
  const ring = createGroundRing();
  assert.equal(ring.getState().blockedVisible, false);
  assert.equal(ring.blockedGroup.visible, false);

  const blockedA = ring.update({
    blocked: { x: 3, north: 8, floor: 0, progress: 0.1 },
    ambientTime: 0.05,
    reducedMotion: false,
  });
  const blockedB = ring.update({
    blocked: { x: 3, north: 8, floor: 0, progress: 0.45 },
    ambientTime: 0.25,
    reducedMotion: false,
  });
  assert.equal(blockedA.blockedVisible, true);
  assert.equal(ring.blockedGroup.visible, true);
  assert.notEqual(
    blockedA.blockedScale,
    blockedB.blockedScale,
    'Blocked ring should animate scale when reducedMotion is false',
  );

  // Under reducedMotion: true, blocked ring renders statically with scale 1 and no pulse.
  const reducedA = ring.update({
    blocked: { x: 3, north: 8, floor: 0, progress: 0.1 },
    ambientTime: 0.05,
    reducedMotion: true,
  });
  const reducedB = ring.update({
    blocked: { x: 3, north: 8, floor: 0, progress: 0.45 },
    ambientTime: 0.25,
    reducedMotion: true,
  });
  assert.equal(reducedA.blockedVisible, true);
  assert.equal(reducedA.blockedScale, 1);
  assert.equal(reducedB.blockedScale, 1);

  // Clearing blocked hides blockedGroup.
  const cleared = ring.update({ blocked: null, reducedMotion: false });
  assert.equal(cleared.blockedVisible, false);
  assert.equal(ring.blockedGroup.visible, false);

  ring.dispose();

  // Verify src/world.js and src/hud-session.js wire blocked ring feedback and polite announcements.
  const worldSrc = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');
  assert.match(
    worldSrc,
    /setGroundRing\(\{\s*hover,\s*target,\s*blocked,\s*photoMode,\s*reducedMotion\s*\}/,
  );
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  assert.match(hudSrc, /announcer\.announcePolite\(t\('clickToMove\.blocked'\)/);
  assert.match(hudSrc, /clickToMove\.setTarget\(hit,\s*\{\s*running,\s*from:\s*self\s*\}\)/);
});

test('Photo Mode cancels active click-to-move and suppresses groundRing updates in world.js', () => {
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const worldSrc = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');

  // syncGroundRing forwards photoMode to world.setGroundRing
  const syncGroundRingMatch = hudSrc.match(
    /function syncGroundRing\([^)]*\)\s*\{([\s\S]*?)\n\s*\}/,
  );
  assert.ok(syncGroundRingMatch, 'Expected syncGroundRing helper in src/hud-session.js');
  assert.match(syncGroundRingMatch[1], /\bphotoMode\b/);

  // photoModeController.onStateChange cancels click-to-move with clearHover: true when entering Photo Mode
  const photoStateMatch = hudSrc.match(/onStateChange:\s*\(active\)\s*=>\s*\{([\s\S]*?)\n\s*\},/);
  assert.ok(photoStateMatch, 'Expected photoModeController.onStateChange in src/hud-session.js');
  assert.match(photoStateMatch[1], /cancelClickToMove\(\{\s*clearHover:\s*true\s*\}\)/);

  // src/world.js gates setGroundRing and render groundRing.update on !groundRingPhotoMode
  assert.match(worldSrc, /let groundRingPhotoMode = false;/);
  assert.match(
    worldSrc,
    /if\s*\(\s*!groundRingPhotoMode\s*&&\s*\(groundRingState\.hover \|\| groundRingState\.target \|\| groundRingState\.blocked\)\s*\)/,
  );
  assert.match(
    worldSrc,
    /groundRing\?\.update\(\{\s*\.\.\.\(player && !groundRingPhotoMode \? groundRingState : null\)/,
  );
});

test('warpToPlatform, spot.sit, and click-to-move stand-up cancel auto-walk and sync sitting state', () => {
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');

  // warpToPlatform cancels click-to-move and sets self.sitting = false and dirty = true when standing up
  const warpMatch = hudSrc.match(
    /function warpToPlatform\(dest,\s*lineId\)\s*\{([\s\S]*?)\n {2}\}/,
  );
  assert.ok(warpMatch, 'Expected warpToPlatform in src/hud-session.js');
  const warpBody = warpMatch[1];
  assert.match(warpBody, /cancelClickToMove\(\{\s*clearHover:\s*true\s*\}\)/);
  assert.match(
    warpBody,
    /dirty = false;[\s\S]*?if\s*\(sitting\)\s*\{[\s\S]*?if\s*\(self\)\s*self\.sitting = false;[\s\S]*?dirty = true;[\s\S]*?\}/,
  );

  // spot.sit cancels click-to-move before toggling sitting
  const spotSitMatch = hudSrc.match(/if\s*\(spot\.sit\)\s*\{([\s\S]*?)\n\s*return;\s*\n\s*\}/);
  assert.ok(spotSitMatch, 'Expected spot.sit handler in src/hud-session.js');
  assert.match(spotSitMatch[1], /cancelClickToMove\(\{\s*clearHover:\s*true\s*\}\)/);

  // Click-to-move stand-up on pointerup sets dirty = true before clickToMove.setTarget so
  // immediate arrivals (<= ARRIVAL_RADIUS) and blocked targets still broadcast sitting: false
  const standUpMatch = hudSrc.match(
    /if\s*\(sitting\)\s*\{\s*sitting = false;\s*self\.sitting = false;\s*world\.setSitting\(false\);\s*dirty = true;\s*\}\s*if\s*\(wayfinding\?\.isFollowingAny\(\)\)/,
  );
  assert.ok(
    standUpMatch,
    'Expected click-to-move stand-up to set dirty = true before setTarget in src/hud-session.js',
  );
});

test('pathfinder tile cache uses packed numeric keys with zero Map mutations on cache hits and reuses scratch buffers', () => {
  const nav = createNavigation({
    walks: [['plaza', -24, 24, -24, 24, 0]],
    boxes: [[-1.5, 1.5, -1.5, 1.5, 0, 2.5]],
    obbs: [],
    circles: [],
  });

  const pathfinder = createLocalPathfinder({
    floorAt: nav.floorAt,
    canStand: nav.canStand,
    moveFloor: nav.moveFloor,
    getDistrictVersion: nav.getDistrictVersion,
    maxTiles: 64,
  });

  // Zero tiles allocated before the first query.
  assert.equal(pathfinder.getCacheStats().tileCount, 0);

  const start = { x: -8, north: -1, floor: 0 };
  const goal = { x: 8, north: 1, floor: 0 };

  const origMapSet = Map.prototype.set;
  const origMapDelete = Map.prototype.delete;
  const origFloat32 = globalThis.Float32Array;
  const origInt32 = globalThis.Int32Array;
  const origUint32 = globalThis.Uint32Array;
  const origFloat64 = globalThis.Float64Array;

  const coldKeys = [];
  let warmSetCalls = 0;
  let warmDeleteCalls = 0;
  let warmTypedArrayAllocs = 0;

  let coldPath;
  let warmPathA;
  let warmPathB;

  try {
    // Track keys written during cold population (negative and positive coordinates).
    Map.prototype.set = function patchedSet(k, v) {
      coldKeys.push(k);
      return origMapSet.call(this, k, v);
    };
    coldPath = pathfinder.findPath(start, goal);
    assert.ok(coldPath && coldPath.length >= 2);
    assert.ok(coldKeys.length > 0, 'Expected cold search to populate tile cache');
    for (const k of coldKeys) {
      assert.equal(typeof k, 'number', `Expected numeric packed tile key, got ${typeof k}`);
      assert.equal(Number.isSafeInteger(k), true, `Expected safe integer tile key, got ${k}`);
    }

    // On warm cache hits, verify zero Map.set / Map.delete calls and zero scratch TypedArray allocations.
    Map.prototype.set = function patchedWarmSet(k, v) {
      warmSetCalls += 1;
      return origMapSet.call(this, k, v);
    };
    Map.prototype.delete = function patchedWarmDelete(k) {
      warmDeleteCalls += 1;
      return origMapDelete.call(this, k);
    };
    globalThis.Float32Array = function CountingFloat32Array(...args) {
      warmTypedArrayAllocs += 1;
      return new origFloat32(...args);
    };
    globalThis.Int32Array = function CountingInt32Array(...args) {
      warmTypedArrayAllocs += 1;
      return new origInt32(...args);
    };
    globalThis.Uint32Array = function CountingUint32Array(...args) {
      warmTypedArrayAllocs += 1;
      return new origUint32(...args);
    };
    globalThis.Float64Array = function CountingFloat64Array(...args) {
      warmTypedArrayAllocs += 1;
      return new origFloat64(...args);
    };

    warmPathA = pathfinder.findPath(start, goal);
    warmPathB = pathfinder.findPath({ x: -6, north: -1, floor: 0 }, { x: 6, north: 1, floor: 0 });
  } finally {
    Map.prototype.set = origMapSet;
    Map.prototype.delete = origMapDelete;
    globalThis.Float32Array = origFloat32;
    globalThis.Int32Array = origInt32;
    globalThis.Uint32Array = origUint32;
    globalThis.Float64Array = origFloat64;
  }

  assert.deepEqual(warmPathA, coldPath, 'Warm cached path must match cold path exactly');
  assert.ok(
    warmPathB && warmPathB.length >= 2,
    'Smaller follow-up search should reuse scratch cleanly',
  );
  assert.equal(warmSetCalls, 0, 'Warm cache hits must perform zero Map.set calls');
  assert.equal(warmDeleteCalls, 0, 'Warm cache hits must perform zero Map.delete calls');
  assert.equal(
    warmTypedArrayAllocs,
    0,
    'Repeated findPath calls within capacity must allocate zero scratch TypedArrays',
  );
});

test('pathfinder caches symmetric reverse edges on bidirectional corridors and enforces LRU tile capacity', () => {
  // Narrow U-shaped corridor forcing both A -> B and B -> A through the exact same hallway.
  const nav = createNavigation({
    walks: [
      ['west-leg', -5.5, -3.5, -2, 5.5, 0],
      ['north-hall', -5.5, 5.5, 3.5, 5.5, 0],
      ['east-leg', 3.5, 5.5, -2, 5.5, 0],
      ['upper-west-leg', -5.5, -3.5, -2, 5.5, 4],
      ['upper-north-hall', -5.5, 5.5, 3.5, 5.5, 4],
      ['upper-east-leg', 3.5, 5.5, -2, 5.5, 4],
    ],
    boxes: [],
    obbs: [],
    circles: [],
  });

  // Measure fresh cold reverse run vs reverse run after forward pass.
  let freshReverseMoves = 0;
  const freshPf = createLocalPathfinder({
    floorAt: nav.floorAt,
    canStand: nav.canStand,
    moveFloor: (...args) => {
      freshReverseMoves += 1;
      return nav.moveFloor(...args);
    },
    getDistrictVersion: nav.getDistrictVersion,
  });
  const pointA = { x: -4.5, north: -1, floor: 0 };
  const pointB = { x: 4.5, north: -1, floor: 0 };
  const expectedRevPath = freshPf.findPath(pointB, pointA);
  assert.ok(expectedRevPath && expectedRevPath.length >= 2);

  let sharedMoves = 0;
  const sharedPf = createLocalPathfinder({
    floorAt: nav.floorAt,
    canStand: nav.canStand,
    moveFloor: (...args) => {
      sharedMoves += 1;
      return nav.moveFloor(...args);
    },
    getDistrictVersion: nav.getDistrictVersion,
  });
  const fwdPath = sharedPf.findPath(pointA, pointB);
  assert.ok(fwdPath && fwdPath.length >= 2);

  sharedMoves = 0;
  const cachedRevPath = sharedPf.findPath(pointB, pointA);
  assert.deepEqual(cachedRevPath, expectedRevPath);
  assert.ok(
    sharedMoves < freshReverseMoves * 0.7,
    `Expected symmetric reverse-edge caching to cut reverse moveFloor calls by >30% (${sharedMoves} vs ${freshReverseMoves})`,
  );

  // Verify strict tile-capacity bound and multi-level / negative coordinate isolation under LRU eviction.
  const boundedPf = createLocalPathfinder({
    floorAt: nav.floorAt,
    canStand: nav.canStand,
    moveFloor: nav.moveFloor,
    getDistrictVersion: nav.getDistrictVersion,
    maxTiles: 8,
  });
  assert.equal(boundedPf.getCacheStats().tileCount, 0);

  const lowerPath = boundedPf.findPath(pointA, pointB);
  assert.ok(lowerPath && lowerPath.length >= 2);
  assert.ok(boundedPf.getCacheStats().tileCount <= 8);

  const upperPath = boundedPf.findPath(
    { x: -4.5, north: -1, floor: 4 },
    { x: 4.5, north: -1, floor: 4 },
  );
  assert.ok(upperPath && upperPath.length >= 2);
  assert.equal(upperPath[upperPath.length - 1].floor, 4);
  assert.ok(boundedPf.getCacheStats().tileCount <= 8);
});

test('adaptive pickGroundPoint and grid-accelerated LOS match baseline on bridges, plazas, curbs, and behind buildings with >70% fewer queries', () => {
  const district = JSON.parse(
    readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
  );
  const cameraLosStats = { cellsVisited: 0, cellsSkipped: 0, blockedChecks: 0 };
  const nav = createNavigation(district, { cameraLosStats });

  // Reference fixed-step (0.35m march + 0.12m LOS) ground picker for parity comparison.
  function referencePickGround({ origin, direction }) {
    const { x: ox, y: oy, z: oz } = origin;
    const { x: dx, y: dy, z: dz } = direction;
    const dirLen = Math.hypot(dx, dy, dz);
    if (dirLen < 1e-6) return null;
    const ndx = dx / dirLen;
    const ndy = dy / dirLen;
    const ndz = dz / dirLen;
    if (ndy > 0.15) return null;
    let prevT = 0.45;
    let prevPy = oy + ndy * prevT;
    let queries = 0;
    for (let t = 0.45 + 0.35; t <= 48 + 1e-4; t += 0.35) {
      const sampleT = Math.min(t, 48);
      const px = ox + ndx * sampleT;
      const py = oy + ndy * sampleT;
      const pn = -(oz + ndz * sampleT);
      queries += 1;
      const f = nav.floorAt(px, pn, py);
      if (f !== undefined && py <= f + 0.04 && prevPy >= f - 0.12) {
        let lo = prevT;
        let hi = sampleT;
        for (let i = 0; i < 6; i++) {
          const mid = (lo + hi) * 0.5;
          queries += 1;
          const mf = nav.floorAt(ox + ndx * mid, -(oz + ndz * mid), oy + ndy * mid);
          if (mf !== undefined && oy + ndy * mid <= mf) hi = mid;
          else lo = mid;
        }
        const hx = ox + ndx * hi;
        const hy = oy + ndy * hi;
        const hn = -(oz + ndz * hi);
        queries += 1;
        const hf = nav.floorAt(hx, hn, hy);
        if (hf !== undefined && Math.abs(hy - hf) <= 0.38 && nav.canStand(hx, hn, hf)) {
          queries += 1;
          const segDist = Math.hypot(hx - ox, hn - -oz, hf + 0.22 - oy);
          const fixedLosSteps = Math.max(1, Math.ceil(segDist / 0.12));
          const clearT = nav.clipCameraSegment(ox, -oz, oy, hx, hn, hf + 0.22, 0.12);
          queries +=
            clearT < 1
              ? Math.min(fixedLosSteps, Math.round(clearT * fixedLosSteps) + 1)
              : fixedLosSteps;
          if (clearT < 0.96) return { hit: null, queries };
          return { hit: { x: hx, north: hn, floor: hf }, queries };
        }
      }
      prevT = sampleT;
      prevPy = py;
    }
    return { hit: null, queries };
  }

  // Test across Marigold Bridge, distant plaza sightline, uphill stairs, and building-occluded ground.
  const scenarios = [
    {
      label: 'Marigold Bridge near',
      origin: { x: 0, y: 1.64, z: 0 },
      direction: { x: 0, y: -0.22, z: -1 },
      expectHit: true,
    },
    {
      label: 'Distant plaza approach (~34m uphill stairs)',
      origin: { x: 0, y: 2.2, z: -20 },
      direction: { x: 0, y: -0.049, z: -1 },
      expectHit: true,
    },
    {
      label: 'Distant Marigold Bridge (~41m open sightline)',
      origin: { x: 0, y: 1.64, z: 0 },
      direction: { x: 0, y: -0.04, z: -1 },
      expectHit: true,
    },
    {
      label: 'Distant Central Plaza (~33m open sightline)',
      origin: { x: -6, y: 2.54, z: -60 },
      direction: { x: 0, y: -0.05, z: -1 },
      expectHit: true,
    },
    {
      label: 'Occluded behind building wall',
      origin: { x: -16, y: 2.54, z: -70 },
      direction: { x: -0.75, y: -0.09, z: -0.65 },
      expectHit: false,
    },
  ];

  let totalBaselineQueries = 0;
  let totalAdaptiveQueries = 0;

  for (const scenario of scenarios) {
    const baseline = referencePickGround(scenario);
    let floorCalls = 0;
    let canStandCalls = 0;
    const prevBlocked = cameraLosStats.blockedChecks;
    const actual = pickGroundPoint({
      origin: scenario.origin,
      direction: scenario.direction,
      floorAt: (x, n, y) => {
        floorCalls += 1;
        return nav.floorAt(x, n, y);
      },
      canStand: (x, n, f) => {
        canStandCalls += 1;
        return nav.canStand(x, n, f);
      },
      clipCameraSegment: nav.clipCameraSegment,
    });
    const blockedChecks = cameraLosStats.blockedChecks - prevBlocked;
    const adaptiveQueries = floorCalls + canStandCalls + blockedChecks;
    totalBaselineQueries += baseline.queries;
    totalAdaptiveQueries += adaptiveQueries;

    assert.equal(Boolean(actual), scenario.expectHit, `Unexpected hit state for ${scenario.label}`);
    assert.equal(
      Boolean(actual),
      Boolean(baseline.hit),
      `Adaptive hit/miss must match baseline for ${scenario.label}`,
    );
    if (actual && baseline.hit) {
      const dirLen = Math.hypot(scenario.direction.x, scenario.direction.y, scenario.direction.z);
      const maxRayProjectionErr = Math.max(0.25, 0.045 / Math.abs(scenario.direction.y / dirLen));
      const err = Math.hypot(
        actual.x - baseline.hit.x,
        actual.north - baseline.hit.north,
        actual.floor - baseline.hit.floor,
      );
      assert.ok(
        err <= maxRayProjectionErr,
        `Adaptive hit differed from baseline by ${err.toFixed(3)}m (limit ${maxRayProjectionErr.toFixed(3)}m) on ${scenario.label}`,
      );
      assert.ok(
        Math.abs(actual.floor - nav.floorAt(actual.x, actual.north, actual.floor)) < 0.02,
        `Adaptive hit floor mismatch on ${scenario.label}`,
      );
      assert.equal(nav.canStand(actual.x, actual.north, actual.floor), true);
    }
  }

  assert.ok(
    totalAdaptiveQueries < totalBaselineQueries * 0.3,
    `Expected >70% spatial query reduction across scenarios (${totalAdaptiveQueries} vs ${totalBaselineQueries})`,
  );

  // Shallow horizon misses (0.01 <= ndy <= 0.15) perform far fewer than 135 floorAt calls.
  let horizonFloorCalls = 0;
  const horizonHit = pickGroundPoint({
    origin: { x: 0, y: 1.64, z: 0 },
    direction: { x: 0, y: 0.05, z: -1 },
    floorAt: (x, n, y) => {
      horizonFloorCalls += 1;
      return nav.floorAt(x, n, y);
    },
    canStand: nav.canStand,
    clipCameraSegment: nav.clipCameraSegment,
  });
  assert.equal(horizonHit, null);
  assert.ok(
    horizonFloorCalls < 50,
    `Expected shallow horizon miss to use <50 floorAt calls, got ${horizonFloorCalls}`,
  );

  // Rays starting above maxFloor and aiming upward exit immediately with zero floorAt calls.
  let aboveEnvelopeCalls = 0;
  const aboveHit = pickGroundPoint({
    origin: { x: 0, y: 66, z: 0 },
    direction: { x: 0, y: 0.05, z: -1 },
    floorAt: () => {
      aboveEnvelopeCalls += 1;
      return 0;
    },
    canStand: () => true,
  });
  assert.equal(aboveHit, null);
  assert.equal(aboveEnvelopeCalls, 0);

  // Explicit maxFloor override still rejects rays starting above it with zero floorAt calls.
  let aboveExplicitCalls = 0;
  const aboveExplicitHit = pickGroundPoint({
    origin: { x: 0, y: 28, z: 0 },
    direction: { x: 0, y: 0.05, z: -1 },
    maxFloor: 26,
    floorAt: () => {
      aboveExplicitCalls += 1;
      return 0;
    },
    canStand: () => true,
  });
  assert.equal(aboveExplicitHit, null);
  assert.equal(aboveExplicitCalls, 0);

  // Narrow walkable curb (0.9m deep) and elevated bridge are hit without being stepped over.
  const curbNav = createNavigation({
    walks: [
      ['Plaza', -10, 10, 0, 12, 0],
      ['Narrow Curb', -4, 4, 12, 12.9, 0.25],
      ['Upper Deck', -10, 10, 12.9, 25, 0.25],
    ],
    quads: [],
    boxes: [],
    obbs: [],
    circles: [],
  });
  const curbHit = pickGroundPoint({
    origin: { x: 0, y: 1.8, z: -6 },
    direction: { x: 0, y: -0.24, z: -1 },
    floorAt: curbNav.floorAt,
    canStand: curbNav.canStand,
    clipCameraSegment: curbNav.clipCameraSegment,
  });
  assert.ok(curbHit, 'Expected hit on narrow curb');
  assert.ok(
    curbHit.north >= 11.9 && curbHit.north <= 13.0,
    `Expected curb hit near north=12.4, got ${curbHit.north}`,
  );
  assert.equal(curbHit.floor, 0.25);
});

test('preparePointerRay skips redundant camera.updateMatrixWorld() and hud-session skips duplicate hover picks when pose is unchanged', () => {
  const worldSrc = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');
  const preparePointerRayMatch = worldSrc.match(
    /function preparePointerRay\([^)]*\)\s*\{[\s\S]*?\n {2}\}/,
  );
  assert.ok(preparePointerRayMatch, 'Expected preparePointerRay() in src/world.js');
  assert.match(
    preparePointerRayMatch[0],
    /if\s*\(\s*cameraMatrixDirty\s*\|\|\s*camera\.matrixWorldNeedsUpdate\s*\)\s*\{[\s\S]*?camera\.updateMatrixWorld\(\)/,
    'preparePointerRay() must only call camera.updateMatrixWorld() when the camera matrix is dirty',
  );
  assert.match(
    worldSrc,
    /getCameraPoseVersion\(\)\s*\{\s*return cameraPoseVersion;\s*\}/,
    'world.js must expose getCameraPoseVersion() for hover pick deduplication',
  );

  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  assert.match(
    hudSrc,
    /event\.clientX === lastHoverPickX &&[\s\S]*?event\.clientY === lastHoverPickY &&[\s\S]*?hoverPoseVersion === lastHoverPoseVersion/,
    'hud-session.js pointermove must skip duplicate hover picks when pointer coordinates and camera pose are unchanged',
  );
  assert.match(
    hudSrc,
    /canvas\.addEventListener\('pointerleave',\s*\(\)\s*=>\s*\{\s*resetHoverPickCache\(\);/,
    'hud-session.js pointerleave must reset cached hover pick coordinates',
  );
});

test('createLocalPathfinder resolves all 5 named stacked-floor and switchback-stair routes in shared/district.json without floor teleportation', () => {
  const district = JSON.parse(
    readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
  );
  const nav = createNavigation(district);
  let districtVersion = 1;
  const pathfinder = createLocalPathfinder({
    floorAt: nav.floorAt,
    canStand: nav.canStand,
    moveFloor: nav.moveFloor,
    getDistrictVersion: () => districtVersion,
  });

  const spotById = new Map(district.spots.map((s) => [s.id, s]));
  const namedRoutes = [
    ['casa-w5-parlor', 'casa-w6-hearth'],
    ['casa-e5-study', 'casa-e6-hearth'],
    ['spot-west-hills-skybridge-terrace', 'spot-west-hills-summit-terrace'],
    ['grand-central-station', 'spot-station-clock-footbridge'],
    ['arrival-checkpoint', 'station-puerta-sur'],
  ];

  for (const [startId, goalId] of namedRoutes) {
    const startSpot = spotById.get(startId);
    const goalSpot = spotById.get(goalId);
    assert.ok(startSpot, `Expected spot ${startId} in shared/district.json`);
    assert.ok(goalSpot, `Expected spot ${goalId} in shared/district.json`);

    const start = { x: startSpot.x, north: startSpot.north ?? startSpot.z, floor: startSpot.floor };
    const goal = { x: goalSpot.x, north: goalSpot.north ?? goalSpot.z, floor: goalSpot.floor };
    const path = pathfinder.findPath(start, goal);
    assert.ok(path && path.length >= 2, `Expected walkable 3D path from ${startId} to ${goalId}`);

    let cursor = start;
    for (let i = 0; i < path.length; i++) {
      const wp = path[i];
      assert.equal(
        nav.canStand(wp.x, wp.north, wp.floor),
        true,
        `Waypoint ${i} on ${startId} -> ${goalId} must be standable`,
      );
      const arrivedFloor = nav.moveFloor(cursor.x, cursor.north, wp.x, wp.north, cursor.floor);
      assert.notEqual(
        arrivedFloor,
        undefined,
        `Segment ${i} on ${startId} -> ${goalId} must pass moveFloor without teleporting`,
      );
      assert.ok(
        Math.abs(arrivedFloor - wp.floor) <= 0.35,
        `Segment ${i} on ${startId} -> ${goalId} floor mismatch (${arrivedFloor} vs ${wp.floor})`,
      );
      cursor = wp;
    }

    assert.ok(
      Math.hypot(cursor.x - goal.x, cursor.north - goal.north) <= 0.1,
      `Final waypoint XY on ${startId} -> ${goalId} must match goal`,
    );
    assert.ok(
      Math.abs(cursor.floor - goal.floor) <= 0.35,
      `Final waypoint floor on ${startId} -> ${goalId} must match goal`,
    );
  }

  // Verify resumable cross-floor createPathSearch().step(deadline) and district version invalidation.
  const casaStart = spotById.get('casa-w5-parlor');
  const casaGoal = spotById.get('casa-w6-hearth');
  const s = { x: casaStart.x, north: casaStart.north ?? casaStart.z, floor: casaStart.floor };
  const g = { x: casaGoal.x, north: casaGoal.north ?? casaGoal.z, floor: casaGoal.floor };
  const syncPath = pathfinder.findPath(s, g);
  assert.ok(syncPath && syncPath.length >= 2);

  const search = pathfinder.createPathSearch(s, g);
  let res = search.step(performance.now() - 1);
  assert.equal(res.done, false, 'Expected immediate deadline to yield before finishing');
  districtVersion += 1;
  res = search.step(Infinity);
  assert.equal(res.done, true);
  assert.deepEqual(
    res.path,
    syncPath,
    'Resumed cross-floor search after district version bump must match synchronous findPath',
  );

  // Verify maxSearchLayers cap bounds vertical slab exploration.
  const capped = pathfinder.findPath(s, g, { maxSearchLayers: 1 });
  assert.equal(capped, null, 'maxSearchLayers=1 must block crossing into a second floorLevel slab');
});

test('createClickToMoveController does not fire onArrived on 0.0m-XY stacked target until avatar climbs to target floor', () => {
  const district = JSON.parse(
    readFileSync(new URL('../shared/district.json', import.meta.url), 'utf8'),
  );
  const nav = createNavigation(district);
  const spotById = new Map(district.spots.map((s) => [s.id, s]));
  const lower = spotById.get('casa-w5-parlor');
  const upper = spotById.get('casa-w6-hearth');
  const start = { x: lower.x, north: lower.north ?? lower.z, floor: lower.floor };
  const goal = { x: upper.x, north: upper.north ?? upper.z, floor: upper.floor };
  assert.equal(Math.hypot(goal.x - start.x, goal.north - start.north), 0);

  const controller = createClickToMoveController({
    floorAt: nav.floorAt,
    canStand: nav.canStand,
    moveFloor: nav.moveFloor,
    resolveSlidingStep,
    walkSpeed: WALK_SPEED,
    runSpeed: RUN_SPEED,
  });

  const plannedTarget = controller.setTarget(goal, { from: start, running: true });
  assert.ok(plannedTarget, 'Expected setTarget to plan stacked-floor route');

  const self = { ...start };
  let yaw = 0;
  let arrivedAt = null;
  let stalled = false;
  let steps = 0;
  let firstMoveChecked = false;
  let maxWaypoints = controller.getWaypoints().length;

  while (controller.isActive() && steps < 400) {
    steps += 1;
    const status = controller.step({
      dt: 0.1,
      self,
      currentYaw: yaw,
      onStepMoved: (next) => {
        self.x = next.x;
        self.north = next.north;
        self.floor = next.floor;
        yaw = next.yaw;
      },
      onArrived: (reached) => {
        arrivedAt = { ...self, targetFloor: reached.floor };
      },
      onStalled: () => {
        stalled = true;
      },
    });
    maxWaypoints = Math.max(maxWaypoints, controller.getWaypoints().length);
    if (status === 'planning') {
      assert.equal(arrivedAt, null, 'Must not arrive while cross-floor search is still planning');
    } else if (!firstMoveChecked) {
      firstMoveChecked = true;
      assert.equal(
        status,
        'moving',
        'First step at 0.0m-XY on lower floor must move toward stairwell rather than arriving early',
      );
      assert.equal(arrivedAt, null);
    }
  }

  assert.ok(
    maxWaypoints >= 2,
    'Expected multi-waypoint stairwell route for stacked 0.0m-XY target',
  );
  assert.equal(stalled, false, 'Avatar must climb switchback stairs without stalling');
  assert.ok(arrivedAt, 'Avatar must eventually arrive at upper stacked floor');
  assert.ok(
    Math.hypot(arrivedAt.x - goal.x, arrivedAt.north - goal.north) <= ARRIVAL_RADIUS + 0.05,
    'Arrival XY must match upper target',
  );
  assert.ok(
    Math.abs(arrivedAt.floor - goal.floor) <= 0.38,
    `Arrival floor (${arrivedAt.floor}) must match upper target floor (${goal.floor})`,
  );
});

test('createClickToMoveController requires floor elevation match for intermediate waypoint advancement and arrival checks', () => {
  // Synthetic custom pathfinder returning stacked overlapping waypoints (floor 0 -> floor 4 at same XY).
  const scriptedWaypoints = [
    { x: 0, north: 0, floor: 4 },
    { x: 4, north: 0, floor: 4 },
  ];
  const controller = createClickToMoveController({
    pathfinder: {
      findPath: () => scriptedWaypoints.map((wp) => ({ ...wp })),
    },
    moveFloor: (_x0, _n0, _x1, _n1, f) => f,
    resolveSlidingStep: (x, north, floor, angle, dist) => ({
      x: x + Math.sin(angle) * dist,
      north: north + Math.cos(angle) * dist,
      floor,
      moved: dist,
    }),
    walkSpeed: 4,
    runSpeed: 6,
  });

  const self = { x: 0, north: 0, floor: 0 };
  const target = { x: 4, north: 0, floor: 4 };
  controller.setTarget(target, { from: self });

  // At (0, 0, floor=0), waypoint 0 is at (0, 0, floor=4): XY matches, but floor differs -> must NOT skip waypoint 0.
  let arrived = false;
  const statusOnLower = controller.step({
    dt: 0.05,
    self,
    currentYaw: 0,
    onArrived: () => {
      arrived = true;
    },
  });
  assert.notEqual(statusOnLower, 'arrived');
  assert.equal(arrived, false);
  assert.equal(
    controller.getWaypoints().length,
    2,
    'Intermediate waypoint at matching XY on a different floor must not be skipped',
  );

  // Once avatar is on floor 4 at (0, 0), waypoint 0 advances and avatar moves toward (4, 0, floor=4).
  self.floor = 4;
  const statusOnUpper = controller.step({
    dt: 0.1,
    self,
    currentYaw: 0,
    onStepMoved: (next) => {
      self.x = next.x;
      self.north = next.north;
      self.floor = next.floor;
    },
    onArrived: () => {
      arrived = true;
    },
  });
  assert.equal(statusOnUpper, 'moving');
  assert.equal(
    controller.getWaypoints().length,
    1,
    'Intermediate waypoint must advance once both XY and floor match',
  );

  // Moving to final XY on the wrong floor must NOT trigger post-step or pre-step arrival.
  self.x = 3.9;
  self.north = 0;
  self.floor = 0;
  const wrongFloorFinal = controller.step({
    dt: 0.1,
    self,
    currentYaw: 0,
    onStepMoved: (next) => {
      self.x = next.x;
      self.north = next.north;
      self.floor = next.floor;
    },
    onArrived: () => {
      arrived = true;
    },
  });
  assert.notEqual(wrongFloorFinal, 'arrived');
  assert.equal(arrived, false, 'Post-step arrival must not fire on wrong floor');

  // Now match floor at target XY -> pre-step arrival fires.
  self.floor = 4;
  const rightFloorFinal = controller.step({
    dt: 0.1,
    self,
    currentYaw: 0,
    onArrived: () => {
      arrived = true;
    },
  });
  assert.equal(rightFloorFinal, 'arrived');
  assert.equal(arrived, true, 'Arrival must fire once both XY and floor match');
});

test('click-to-move slows smoothly inside APPROACH_SLOWDOWN_RADIUS and arrives without false stalls across frame rates', () => {
  for (const hz of [20, 30, 60, 120, 144, 240]) {
    const dt = 1 / hz;
    const controller = createClickToMoveController({
      moveFloor,
      resolveSlidingStep,
      walkSpeed: WALK_SPEED,
      runSpeed: RUN_SPEED,
      angleLerp: lerpAngle,
    });

    const self = { x: 0, north: 0, floor: 0 };
    const goal = { x: 0, north: 3, floor: 0 };
    controller.setTarget(goal, { running: false });

    const farSpeeds = [];
    const approachSpeeds = [];
    let arrived = false;
    let stalled = false;
    let blockedCount = 0;

    for (let i = 0; i < 1000 && controller.isActive(); i++) {
      const remainingBefore = Math.hypot(goal.x - self.x, goal.north - self.north);
      const status = controller.step({
        dt,
        self,
        currentYaw: 0,
        onStepMoved: ({ x, north, floor, moved }) => {
          const stepSpeed = moved / dt;
          if (remainingBefore > APPROACH_SLOWDOWN_RADIUS + 0.1) {
            farSpeeds.push(stepSpeed);
          } else if (remainingBefore < APPROACH_SLOWDOWN_RADIUS - 0.05) {
            approachSpeeds.push(stepSpeed);
          }
          self.x = x;
          self.north = north;
          self.floor = floor;
        },
        onArrived: () => {
          arrived = true;
        },
        onStalled: () => {
          stalled = true;
        },
      });
      if (status === 'blocked') blockedCount += 1;
    }

    assert.equal(arrived, true, `Expected arrival at ${hz}Hz`);
    assert.equal(stalled, false, `Must not false-stall at ${hz}Hz`);
    assert.equal(blockedCount, 0, `Must not register blocked frames during slowdown at ${hz}Hz`);
    assert.ok(
      Math.hypot(self.x - goal.x, self.north - goal.north) <= ARRIVAL_RADIUS + 0.01,
      `Expected stop within ARRIVAL_RADIUS at ${hz}Hz`,
    );
    assert.ok(farSpeeds.length > 0 && approachSpeeds.length >= 2);
    const finalApproachSpeed = approachSpeeds[approachSpeeds.length - 1];
    assert.ok(
      finalApproachSpeed < farSpeeds[0] - 0.5,
      `Expected approach speed (${finalApproachSpeed}) to slow below cruise (${farSpeeds[0]}) at ${hz}Hz`,
    );
    // Final approach step reaches near MIN_APPROACH_SPEED regardless of refresh rate.
    const maxAllowedFinalSpeed =
      MIN_APPROACH_SPEED + ((WALK_SPEED - MIN_APPROACH_SPEED) * (dt * MIN_APPROACH_SPEED * 2)) / 1;
    assert.ok(
      finalApproachSpeed >= MIN_APPROACH_SPEED - 1e-6 &&
        finalApproachSpeed <= Math.max(MIN_APPROACH_SPEED + 0.08, maxAllowedFinalSpeed),
      `Expected final approach speed (${finalApproachSpeed.toFixed(4)}) near MIN_APPROACH_SPEED (${MIN_APPROACH_SPEED}) at ${hz}Hz`,
    );
    // Speeds inside approach zone decrease monotonically.
    for (let j = 1; j < approachSpeeds.length; j++) {
      assert.ok(
        approachSpeeds[j] <= approachSpeeds[j - 1] + 1e-6,
        `Approach speed should decrease monotonically at ${hz}Hz`,
      );
    }
  }
});

test('click-to-move slides smoothly along oblique walls without false stalls and still stalls when blocked across 30Hz to 240Hz', () => {
  const refreshRates = [30, 60, 120, 144, 240];

  for (const slideSpeed of [1.2, 2.0]) {
    for (const hz of refreshRates) {
      const dt = 1 / hz;
      const controller = createClickToMoveController({
        moveFloor: (_x0, _n0, _x1, _n1, f) => f,
        resolveSlidingStep: (x, north, floor, desiredAngle, stepDistance) => {
          // Simulate an oblique wall that limits travel along the wall to slideSpeed (m/s).
          const moved = Math.min(stepDistance, slideSpeed * dt);
          return {
            x: x + Math.sin(desiredAngle) * moved,
            north: north + Math.cos(desiredAngle) * moved,
            floor,
            moved,
          };
        },
        walkSpeed: WALK_SPEED,
        runSpeed: RUN_SPEED,
        angleLerp: lerpAngle,
      });

      const self = { x: 0, north: 0, floor: 0 };
      const goal = { x: 0, north: 2.5, floor: 0 };
      controller.setTarget(goal, { running: false });

      let arrived = false;
      let stalled = false;
      let blockedCount = 0;

      for (let i = 0; i < 1500 && controller.isActive(); i++) {
        const status = controller.step({
          dt,
          self,
          currentYaw: 0,
          onStepMoved: ({ x, north, floor }) => {
            self.x = x;
            self.north = north;
            self.floor = floor;
          },
          onArrived: () => {
            arrived = true;
          },
          onStalled: () => {
            stalled = true;
          },
        });
        if (status === 'blocked') blockedCount += 1;
      }

      assert.equal(
        arrived,
        true,
        `Expected arrival for ${slideSpeed} m/s oblique slide at ${hz}Hz`,
      );
      assert.equal(stalled, false, `Must not false-stall for ${slideSpeed} m/s slide at ${hz}Hz`);
      assert.equal(
        blockedCount,
        0,
        `Must not count blocked frames for ${slideSpeed} m/s slide at ${hz}Hz`,
      );
    }
  }

  // Blocked movement (zero progress or sub-epsilon floating-point jitter) still stalls at STALL_TIMEOUT_MS across 30Hz to 240Hz.
  for (const hz of refreshRates) {
    const dt = 1 / hz;
    for (const jitter of [0, 1e-6]) {
      const controller = createClickToMoveController({
        moveFloor: (_x0, _n0, _x1, _n1, f) => f,
        resolveSlidingStep: (x, north, floor) => ({
          x,
          north: north + jitter,
          floor,
          moved: jitter,
        }),
        walkSpeed: WALK_SPEED,
        runSpeed: RUN_SPEED,
        angleLerp: lerpAngle,
      });

      const self = { x: 0, north: 0, floor: 0 };
      controller.setTarget({ x: 0, north: 5, floor: 0 }, { running: false });

      let stalled = false;
      let elapsedMs = 0;
      let finalStatus = 'idle';

      for (let i = 0; i < 400 && controller.isActive(); i++) {
        elapsedMs += dt * 1000;
        finalStatus = controller.step({
          dt,
          self,
          currentYaw: 0,
          onStalled: () => {
            stalled = true;
          },
        });
      }

      assert.equal(finalStatus, 'stalled', `Expected stall at ${hz}Hz (jitter=${jitter})`);
      assert.equal(stalled, true, `Expected onStalled at ${hz}Hz (jitter=${jitter})`);
      assert.ok(
        elapsedMs >= STALL_TIMEOUT_MS - 1e-6 && elapsedMs <= STALL_TIMEOUT_MS + dt * 1000 + 1e-6,
        `Expected stall near ${STALL_TIMEOUT_MS}ms at ${hz}Hz (jitter=${jitter}), got ${elapsedMs.toFixed(2)}ms`,
      );
    }
  }

  // Large dt lag spike near the goal must not falsely stall a valid final arrival step.
  const lagController = createClickToMoveController({
    moveFloor: (_x0, _n0, _x1, _n1, f) => f,
    resolveSlidingStep: (x, north, floor, desiredAngle, stepDistance) => ({
      x: x + Math.sin(desiredAngle) * stepDistance,
      north: north + Math.cos(desiredAngle) * stepDistance,
      floor,
      moved: stepDistance,
    }),
    walkSpeed: WALK_SPEED,
    runSpeed: RUN_SPEED,
    angleLerp: lerpAngle,
  });
  const lagSelf = { x: 0, north: 0, floor: 0 };
  lagController.setTarget({ x: 0, north: ARRIVAL_RADIUS + 0.04, floor: 0 }, { running: false });
  let lagArrived = false;
  let lagStalled = false;
  const lagStatus = lagController.step({
    dt: 1.5,
    self: lagSelf,
    currentYaw: 0,
    onStepMoved: ({ x, north, floor }) => {
      lagSelf.x = x;
      lagSelf.north = north;
      lagSelf.floor = floor;
    },
    onArrived: () => {
      lagArrived = true;
    },
    onStalled: () => {
      lagStalled = true;
    },
  });
  assert.equal(lagStatus, 'arrived');
  assert.equal(lagArrived, true);
  assert.equal(lagStalled, false);
});

test('click-to-move skips arrival easing when reducedMotion is active', () => {
  const controller = createClickToMoveController({
    moveFloor,
    resolveSlidingStep,
    walkSpeed: WALK_SPEED,
    runSpeed: RUN_SPEED,
    angleLerp: lerpAngle,
  });

  const self = { x: 0, north: 0, floor: 0 };
  const goal = { x: 0, north: 0.9, floor: 0 }; // Starts inside APPROACH_SLOWDOWN_RADIUS (1.28m)
  controller.setTarget(goal, { running: false });

  let measuredSpeed = 0;
  controller.step({
    dt: 0.05,
    self,
    currentYaw: 0,
    reducedMotion: true,
    onStepMoved: ({ x, north, floor, moved }) => {
      measuredSpeed = moved / 0.05;
      self.x = x;
      self.north = north;
      self.floor = floor;
    },
  });

  assert.ok(
    Math.abs(measuredSpeed - WALK_SPEED) < 0.05,
    `Expected constant WALK_SPEED under reducedMotion, got ${measuredSpeed}`,
  );
});

test('createClickToMoveController time-slices pathfinding via createPathSearch().step(deadline) without stalling or drifting', () => {
  assert.equal(DEFAULT_PLAN_TIME_BUDGET_MS, 2.5);

  const scriptedPath = [
    { x: 2, north: 0, floor: 0 },
    { x: 4, north: 0, floor: 0 },
  ];
  let findPathCalls = 0;
  let createSearchCalls = 0;
  let stepCalls = 0;
  const observedBudgets = [];

  const controller = createClickToMoveController({
    moveFloor: (_x0, _n0, _x1, _n1, f) => f,
    resolveSlidingStep: (x, north, floor, angle, dist) => ({
      x: x + Math.sin(angle) * dist,
      north: north + Math.cos(angle) * dist,
      floor,
      moved: dist,
    }),
    pathfinder: {
      findPath: () => {
        findPathCalls += 1;
        return scriptedPath;
      },
      createPathSearch: () => {
        createSearchCalls += 1;
        let remaining = 4;
        return {
          step: (deadlineMs) => {
            stepCalls += 1;
            assert.equal(
              Number.isFinite(deadlineMs),
              true,
              'createPathSearch().step() must receive a finite frame deadline',
            );
            observedBudgets.push(deadlineMs - performance.now());
            remaining -= 1;
            if (remaining > 0) return { done: false, path: null };
            return { done: true, path: scriptedPath.map((wp) => ({ ...wp })) };
          },
          cancel: () => {},
        };
      },
    },
    planTimeBudgetMs: 2.5,
    walkSpeed: WALK_SPEED,
    runSpeed: RUN_SPEED,
  });

  const self = { x: 0, north: 0, floor: 0 };
  const target = { x: 4, north: 0, floor: 0 };
  const setResult = controller.setTarget(target, { from: self });
  assert.ok(setResult, 'Unfinished search in setTarget should keep target active');
  assert.equal(findPathCalls, 0, 'Must use createPathSearch instead of synchronous findPath');
  assert.equal(createSearchCalls, 1);
  assert.equal(stepCalls, 1, 'setTarget must execute one bounded initial slice');
  assert.equal(controller.getWaypoints().length, 0);

  // Next 2 frames remain in 'planning' even when elapsed dt exceeds STALL_TIMEOUT_MS.
  let movedCount = 0;
  let stalledCount = 0;
  for (let i = 0; i < 2; i++) {
    const status = controller.step({
      dt: 0.3,
      self,
      currentYaw: 0,
      onStepMoved: () => {
        movedCount += 1;
      },
      onStalled: () => {
        stalledCount += 1;
      },
    });
    assert.equal(status, 'planning');
  }
  assert.equal(movedCount, 0, 'Avatar must remain stationary while search is in progress');
  assert.equal(stalledCount, 0, 'Planning frames must not increment stalledMs or fire onStalled');

  // 4th slice completes search and immediately begins moving along planned waypoints.
  const resumeStatus = controller.step({
    dt: 0.1,
    self,
    currentYaw: 0,
    onStepMoved: (next) => {
      movedCount += 1;
      self.x = next.x;
      self.north = next.north;
      self.floor = next.floor;
    },
    onStalled: () => {
      stalledCount += 1;
    },
  });
  assert.equal(resumeStatus, 'moving');
  assert.equal(movedCount, 1);
  assert.equal(stalledCount, 0);
  assert.equal(stepCalls, 4);
  for (const b of observedBudgets) {
    assert.ok(b <= 5 && b >= -2, `Expected ~2.5ms slice budget, got ${b.toFixed(2)}ms`);
  }
});

test('createClickToMoveController clears state and fires onStalled when multi-frame search finishes with no path, and cancels stale searches on cancel() or new setTarget()', () => {
  const handles = [];
  const controller = createClickToMoveController({
    moveFloor: (_x0, _n0, _x1, _n1, f) => f,
    resolveSlidingStep: (x, north, floor, angle, dist) => ({
      x: x + Math.sin(angle) * dist,
      north: north + Math.cos(angle) * dist,
      floor,
      moved: dist,
    }),
    pathfinder: {
      createPathSearch: (_from, goal) => {
        let stepsLeft = 3;
        const handle = {
          goal,
          canceled: false,
          step: () => {
            if (handle.canceled) return { done: true, path: null };
            stepsLeft -= 1;
            if (stepsLeft > 0) return { done: false, path: null };
            if (goal.x < 0) return { done: true, path: null };
            return { done: true, path: [{ x: goal.x, north: goal.north, floor: goal.floor }] };
          },
          cancel: () => {
            handle.canceled = true;
          },
        };
        handles.push(handle);
        return handle;
      },
    },
    walkSpeed: WALK_SPEED,
    runSpeed: RUN_SPEED,
  });

  const self = { x: 0, north: 0, floor: 0 };

  // 1. Multi-frame unreachable search fires onStalled once complete.
  assert.ok(controller.setTarget({ x: -10, north: 0, floor: 0 }, { from: self }));
  let stalledTarget = null;
  assert.equal(
    controller.step({
      dt: 0.05,
      self,
      currentYaw: 0,
      onStalled: (t) => {
        stalledTarget = t;
      },
    }),
    'planning',
  );
  assert.equal(stalledTarget, null);
  assert.equal(
    controller.step({
      dt: 0.05,
      self,
      currentYaw: 0,
      onStalled: (t) => {
        stalledTarget = t;
      },
    }),
    'stalled',
  );
  assert.ok(stalledTarget && stalledTarget.x === -10);
  assert.equal(controller.isActive(), false);

  // 2. cancel() mid-search cancels the active search handle immediately.
  assert.ok(controller.setTarget({ x: -8, north: 0, floor: 0 }, { from: self }));
  const cancelHandle = handles[handles.length - 1];
  assert.equal(cancelHandle.canceled, false);
  assert.equal(controller.cancel(), true);
  assert.equal(cancelHandle.canceled, true);
  assert.equal(controller.isActive(), false);

  // 3. New setTarget() mid-search cancels the prior handle and prevents stale callbacks.
  assert.ok(controller.setTarget({ x: -6, north: 0, floor: 0 }, { from: self }));
  const staleHandle = handles[handles.length - 1];
  assert.ok(controller.setTarget({ x: 6, north: 0, floor: 0 }, { from: self }));
  assert.equal(
    staleHandle.canceled,
    true,
    'Prior in-flight search must be canceled on new setTarget',
  );
  let staleCalls = 0;
  let moved = false;
  assert.equal(
    controller.step({
      dt: 0.05,
      self,
      currentYaw: 0,
      onStalled: () => {
        staleCalls += 1;
      },
    }),
    'planning',
  );
  assert.equal(
    controller.step({
      dt: 0.05,
      self,
      currentYaw: 0,
      onStepMoved: () => {
        moved = true;
      },
      onStalled: () => {
        staleCalls += 1;
      },
    }),
    'moving',
  );
  assert.equal(staleCalls, 0);
  assert.equal(moved, true);
});

test('createLocalPathfinder defaults to 2048 tiles and uses O(1) Map LRU eviction at capacity', () => {
  const nav = createNavigation({
    walks: [['plaza', -32, 32, -32, 32, 0]],
    boxes: [[-1, 1, -1, 1, 0, 2.5]],
    obbs: [],
    circles: [],
  });

  const defaultPf = createLocalPathfinder({
    floorAt: nav.floorAt,
    canStand: nav.canStand,
    moveFloor: nav.moveFloor,
    getDistrictVersion: nav.getDistrictVersion,
  });
  assert.equal(defaultPf.getCacheStats().maxTiles, 2048);

  const boundedPf = createLocalPathfinder({
    floorAt: nav.floorAt,
    canStand: nav.canStand,
    moveFloor: nav.moveFloor,
    getDistrictVersion: nav.getDistrictVersion,
    maxTiles: 8,
  });
  const pathA = boundedPf.findPath({ x: -12, north: 0, floor: 0 }, { x: 12, north: 0, floor: 0 });
  assert.ok(pathA && pathA.length >= 2);
  assert.equal(boundedPf.getCacheStats().tileCount, 8);
});

function createSwitchbackTowerDistrict(targetHeight, flightRise = 2, flightRun = 4) {
  const walks = [];
  const flightCount = Math.round(targetHeight / flightRise);
  // Ground landing at x in [-2, 2], north in [-2, 2], floor 0
  walks.push(['tower-base', -2, 2, -2, 2, 0]);
  for (let i = 0; i < flightCount; i++) {
    const h0 = i * flightRise;
    const h1 = (i + 1) * flightRise;
    const goingEast = i % 2 === 0;
    const laneN0 = goingEast ? -2 : 2;
    const laneN1 = goingEast ? 2 : 6;
    if (goingEast) {
      // Ramp east from x = 2 to x = 2 + flightRun
      walks.push([`ramp-${i}`, 2, 2 + flightRun, laneN0, laneN1, h0, h1, 'x']);
      // East landing connecting north to the return lane
      walks.push([`landing-${i}`, 2 + flightRun, 6 + flightRun, -2, 6, h1]);
    } else {
      // Ramp west from x = 2 + flightRun back to x = 2
      walks.push([`ramp-${i}`, 2, 2 + flightRun, laneN0, laneN1, h1, h0, 'x']);
      // West landing connecting south to the next outbound lane
      walks.push([`landing-${i}`, -2, 2, -2, 6, h1]);
    }
  }
  const topGoingEast = (flightCount - 1) % 2 === 0;
  const goal = topGoingEast
    ? { x: 4 + flightRun, north: 2, floor: targetHeight }
    : { x: 0, north: 2, floor: targetHeight };
  return {
    district: { walks, boxes: [], obbs: [], circles: [] },
    start: { x: 0, north: 0, floor: 0 },
    goal,
  };
}

test('createLocalPathfinder navigates 32 m, 40 m, and 54 m switchback towers under defaults and respects explicit maxSearchLayers', () => {
  for (const height of [32, 40, 54]) {
    const { district, start, goal } = createSwitchbackTowerDistrict(height);
    const nav = createNavigation(district);
    assert.equal(nav.canStand(start.x, start.north, start.floor), true);
    assert.equal(nav.canStand(goal.x, goal.north, goal.floor), true);

    // Default pathfinder without getFloorBounds succeeds using raised default + start-to-goal dynamic span.
    const defaultPf = createLocalPathfinder({
      floorAt: nav.floorAt,
      canStand: nav.canStand,
      moveFloor: nav.moveFloor,
    });
    const defaultPath = defaultPf.findPath(start, goal);
    assert.ok(
      defaultPath && defaultPath.length >= 2,
      `expected default pathfinder to solve ${height} m switchback tower`,
    );
    const tail = defaultPath[defaultPath.length - 1];
    assert.ok(
      Math.hypot(tail.x - goal.x, tail.north - goal.north) <= 0.6 &&
        Math.abs(tail.floor - goal.floor) <= 0.5,
      `expected ${height} m path to reach goal`,
    );

    // Pathfinder wired with live getFloorBounds also succeeds.
    const boundedPf = createLocalPathfinder({
      floorAt: nav.floorAt,
      canStand: nav.canStand,
      moveFloor: nav.moveFloor,
      getFloorBounds: nav.getFloorBounds,
    });
    const boundedPath = boundedPf.findPath(start, goal);
    assert.ok(
      boundedPath && boundedPath.length >= 2,
      `expected getFloorBounds pathfinder to solve ${height} m switchback tower`,
    );
  }

  // Unindexed getFloorBounds (maxH < minH) falls back cleanly to default vertical span.
  const { district: tower32, start: s32, goal: g32 } = createSwitchbackTowerDistrict(32);
  const nav32 = createNavigation(tower32);
  const unindexedPf = createLocalPathfinder({
    floorAt: nav32.floorAt,
    canStand: nav32.canStand,
    moveFloor: nav32.moveFloor,
    getFloorBounds: () => ({ minH: 0, maxH: -1, minFloor: Infinity, maxFloor: -Infinity }),
  });
  assert.ok(unindexedPf.findPath(s32, g32), 'unindexed getFloorBounds must fall back cleanly');

  // Explicit maxSearchLayers override (both per-call and constructor) is strictly respected.
  const cappedByOption = unindexedPf.findPath(s32, g32, { maxSearchLayers: 6 });
  assert.equal(cappedByOption, null, 'per-call maxSearchLayers=6 must cap 32 m climb');

  const cappedByCtor = createLocalPathfinder({
    floorAt: nav32.floorAt,
    canStand: nav32.canStand,
    moveFloor: nav32.moveFloor,
    getFloorBounds: nav32.getFloorBounds,
    maxSearchLayers: 6,
  });
  assert.equal(
    cappedByCtor.findPath(s32, g32),
    null,
    'constructor maxSearchLayers=6 must cap climb',
  );
});

test('pickGroundPoint picks 30 m to 60 m decks by default and higher decks via dynamic floor bounds', () => {
  for (const deckHeight of [30, 45, 60]) {
    const nav = createNavigation({
      walks: [['tower-deck', -8, 8, -8, 8, deckHeight]],
      boxes: [],
      obbs: [],
      circles: [],
    });
    const hit = pickGroundPoint({
      origin: { x: 0, y: deckHeight + 4, z: 4 },
      direction: { x: 0, y: -1, z: -1 },
      floorAt: nav.floorAt,
      canStand: nav.canStand,
    });
    assert.ok(hit, `expected default pickGroundPoint to hit ${deckHeight} m deck`);
    assert.ok(
      Math.abs(hit.floor - deckHeight) < 0.05,
      `expected hit floor ~${deckHeight} m, got ${hit.floor}`,
    );
  }

  // Above the 64 m standalone fallback, passing dynamic bounds from getFloorBounds() succeeds.
  const nav72 = createNavigation({
    walks: [['spire-deck', -8, 8, -8, 8, 72]],
    boxes: [],
    obbs: [],
    circles: [],
  });
  assert.equal(nav72.floorAt(0, 0, 72), 72);
  const bounds = nav72.getFloorBounds();
  assert.ok(bounds.maxH >= bounds.minH && bounds.maxFloor >= 72);
  const highHit = pickGroundPoint({
    origin: { x: 0, y: 76, z: 4 },
    direction: { x: 0, y: -1, z: -1 },
    floorAt: nav72.floorAt,
    canStand: nav72.canStand,
    minFloor: bounds.minFloor - 4,
    maxFloor: bounds.maxFloor + 4,
  });
  assert.ok(highHit, 'expected pickGroundPoint with dynamic getFloorBounds to hit 72 m deck');
  assert.ok(Math.abs(highHit.floor - 72) < 0.05);
});
