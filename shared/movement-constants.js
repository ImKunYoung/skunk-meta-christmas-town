// Shared movement, collision, input, camera, and server-validation constants.

// Horizontal locomotion speeds (metres per second).
export const WALK_SPEED = 3.25;
export const RUN_SPEED = 5.1;

// Player capsule & navigation step-sweep dimensions (metres).
export const PLAYER_RADIUS = 0.33;
export const PLAYER_HEIGHT = 1.76;
export const STEP_HEIGHT = 0.18;
export const SWEEP_SPACING = 0.16;
export const SWEEP_RISE = 0.14;
export const SUPPORT_RANGE = 0.28;
export const FLOOR_EPSILON = 1e-6;

// Frame delta clamp, outbound move batching, and hold-key camera turn speeds.
export const MAX_FRAME_STEP_SECONDS = 0.21;
export const MOVE_SEND_INTERVAL_MS = 55;
export const HOLD_YAW_SPEED = 1.65;
export const HOLD_PITCH_SPEED = 1.2;

// Server movement credit & sit tolerances (metres / metres per second).
export const CREDIT_SPEED_MARGIN = 0.3;
export const MAX_CREDIT =
  (MOVE_SEND_INTERVAL_MS / 1000 + MAX_FRAME_STEP_SECONDS) * (RUN_SPEED + CREDIT_SPEED_MARGIN);
export const SIT_MOVE_TOLERANCE = 0.05;

// Camera eye heights (metres above floor).
export const EYE_HEIGHT = 1.64;
export const SIT_EYE_HEIGHT = 1.12;

// Visual camera floor elevation smoothing defaults.
export const FLOOR_SMOOTH_RATE = 14;
export const FLOOR_SMOOTH_SNAP_THRESHOLD = 0.75;
export const FLOOR_SMOOTH_EPSILON = 1e-4;
