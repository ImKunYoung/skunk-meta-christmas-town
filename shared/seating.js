// Shared bench seating geometry, slot layout, and per-seat vertical drop metadata.

export const BENCH_SIT_MAX_HORIZONTAL = 2.45;
export const BENCH_SIT_MAX_VERTICAL = 1.4;

// Standing pelvis bottom in src/calavera.js (0.785 - 0.17 * 0.5 = 0.700 m).
export const PELVIS_STANDING_BOTTOM_Y = 0.7;

// Cushion top elevations (metres above floor) matching shared/overlay-specs.js and art/coco_geom.py.
export const STANDARD_BENCH_SEAT_HEIGHT = 0.545;
export const BISTRO_CHAIR_SEAT_HEIGHT = 0.485;
export const CONFERENCE_CHAIR_SEAT_HEIGHT = 0.49;

export const STANDARD_SIT_BODY_DROP = Number(
  (PELVIS_STANDING_BOTTOM_Y - STANDARD_BENCH_SEAT_HEIGHT).toFixed(6),
);
export const BISTRO_SIT_BODY_DROP = Number(
  (PELVIS_STANDING_BOTTOM_Y - BISTRO_CHAIR_SEAT_HEIGHT).toFixed(6),
);
export const CONFERENCE_SIT_BODY_DROP = Number(
  (PELVIS_STANDING_BOTTOM_Y - CONFERENCE_CHAIR_SEAT_HEIGHT).toFixed(6),
);

// Maximum physically valid drop before thigh length (0.33 m) is exhausted.
export const MAX_SIT_BODY_DROP = 0.32;

// Lateral seat offsets along a bench's right axis (metres): center first, then left/right.
export const STANDARD_BENCH_SLOT_OFFSETS = Object.freeze([0, -0.56, 0.56]);
export const SINGLE_SEAT_SLOT_OFFSETS = Object.freeze([0]);

const BISTRO_NAME_RE = /\bbistro\b/i;
const BISTRO_ID_RE = /bistro/i;
const CONFERENCE_SEAT_ID_RE = /-seat-\d+-\d+$/;

export function normalizeSitDrop(value, fallback = STANDARD_SIT_BODY_DROP) {
  if (!Number.isFinite(value)) return fallback;
  if (value < 0 || value > MAX_SIT_BODY_DROP) return fallback;
  return Number(value.toFixed(4));
}

export function isBistroSeat(bench) {
  if (!bench || typeof bench !== 'object') return false;
  if (bench.seatKind === 'bistro') return true;
  const name = typeof bench.name === 'string' ? bench.name : '';
  const id = typeof bench.id === 'string' ? bench.id : '';
  return BISTRO_NAME_RE.test(name) || BISTRO_ID_RE.test(id);
}

export function isConferenceChairSeat(bench) {
  if (!bench || typeof bench !== 'object') return false;
  if (bench.seatKind === 'conference') return true;
  const label = typeof bench.label === 'string' ? bench.label : '';
  const id = typeof bench.id === 'string' ? bench.id : '';
  return label === 'Sit at Conference Table' || CONFERENCE_SEAT_ID_RE.test(id);
}

export function getBenchSeatMetadata(bench) {
  const bistro = isBistroSeat(bench);
  const conference = !bistro && isConferenceChairSeat(bench);

  let seatHeight = STANDARD_BENCH_SEAT_HEIGHT;
  let sitDrop = STANDARD_SIT_BODY_DROP;
  let slotOffsets = STANDARD_BENCH_SLOT_OFFSETS;

  if (bistro) {
    seatHeight = BISTRO_CHAIR_SEAT_HEIGHT;
    sitDrop = BISTRO_SIT_BODY_DROP;
    slotOffsets = SINGLE_SEAT_SLOT_OFFSETS;
  } else if (conference) {
    seatHeight = CONFERENCE_CHAIR_SEAT_HEIGHT;
    sitDrop = CONFERENCE_SIT_BODY_DROP;
    slotOffsets = SINGLE_SEAT_SLOT_OFFSETS;
  }

  if (Number.isFinite(bench?.sitDrop)) {
    sitDrop = normalizeSitDrop(bench.sitDrop, sitDrop);
    seatHeight = Number((PELVIS_STANDING_BOTTOM_Y - sitDrop).toFixed(6));
  } else if (Number.isFinite(bench?.seatHeight)) {
    const derivedDrop = PELVIS_STANDING_BOTTOM_Y - bench.seatHeight;
    sitDrop = normalizeSitDrop(derivedDrop, sitDrop);
    seatHeight = Number((PELVIS_STANDING_BOTTOM_Y - sitDrop).toFixed(6));
  }

  if (Array.isArray(bench?.slotOffsets) && bench.slotOffsets.length > 0) {
    const validOffsets = bench.slotOffsets.filter((offset) => Number.isFinite(offset));
    if (validOffsets.length > 0) {
      slotOffsets = validOffsets;
    }
  }

  return { seatHeight, sitDrop, slotOffsets };
}

export function computeBenchSlotPose(bench, slotIndex = 0) {
  const meta = getBenchSeatMetadata(bench);
  const safeIndex =
    Number.isInteger(slotIndex) && slotIndex >= 0 && slotIndex < meta.slotOffsets.length
      ? slotIndex
      : 0;
  const lateralOffset = meta.slotOffsets[safeIndex] ?? 0;
  const yaw = Number.isFinite(bench?.yaw) ? bench.yaw : 0;
  const rightX = Math.cos(yaw);
  const rightNorth = -Math.sin(yaw);
  return {
    benchId: bench?.id ?? '',
    slotIndex: safeIndex,
    x: (bench?.x ?? 0) + rightX * lateralOffset,
    north: (bench?.north ?? 0) + rightNorth * lateralOffset,
    floor: Number.isFinite(bench?.floor) ? bench.floor : 0,
    angle: yaw,
    sitDrop: meta.sitDrop,
    seatHeight: meta.seatHeight,
  };
}

export function isWithinBenchSitRange(x, north, floor, bench) {
  if (
    !bench ||
    !Number.isFinite(x) ||
    !Number.isFinite(north) ||
    !Number.isFinite(floor) ||
    !Number.isFinite(bench.x) ||
    !Number.isFinite(bench.north) ||
    !Number.isFinite(bench.floor)
  ) {
    return false;
  }
  return (
    Math.hypot(x - bench.x, north - bench.north) <= BENCH_SIT_MAX_HORIZONTAL &&
    Math.abs(floor - bench.floor) <= BENCH_SIT_MAX_VERTICAL
  );
}
