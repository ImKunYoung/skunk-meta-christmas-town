import assert from 'node:assert/strict';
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
} from '../src/click-to-move.js';
import { createGroundRing } from '../src/ground-ring.js';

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
  // Touch pointers are ignored so touch drag-look and joystick remain unaffected.
  assert.equal(
    classifyCanvasPointerRelease({
      startX: 100,
      startY: 100,
      endX: 100,
      endY: 100,
      durationMs: 60,
      dragged: false,
      pointerType: 'touch',
    }),
    'ignore',
  );
});

test('isDoubleClickGround detects rapid ground clicks within time and pixel distance', () => {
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
