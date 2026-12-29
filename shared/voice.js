export const VOICE_RATE = 8_000;
export const VOICE_FRAME_MS = 40;
export const VOICE_SAMPLES = (VOICE_RATE * VOICE_FRAME_MS) / 1_000;
export const VOICE_ID_BYTES = 36; // Room UUID in ASCII.
export const VOICE_HEADER_BYTES = VOICE_ID_BYTES + 1;
export const VOICE_BACKLOG = 2_048;

export const FULL_VOLUME_METRES = 3;
export const SILENT_METRES = 12;
export const PRIVATE_ZONE_FLOOR_TOLERANCE = 2.4;
export const SPOTLIGHT_PODIUM_RADIUS = 2.5;
const SPOTLIGHT_SPOT_IDS = new Set(['fiesta-concert', 'starlight-summit']);

export function getPrivateVoiceZones(spots) {
  if (!Array.isArray(spots) || spots.length === 0) return [];
  return spots.filter((spot) => spot?.kind === 'meeting');
}

export function getSpotlightVoiceZones(spots, { podiumRadius = SPOTLIGHT_PODIUM_RADIUS } = {}) {
  if (!Array.isArray(spots) || spots.length === 0) return [];
  const zones = [];
  for (const spot of spots) {
    if (!spot || (!SPOTLIGHT_SPOT_IDS.has(spot.id) && spot.spotlight !== true)) continue;
    if (!Number.isFinite(spot.x) || !Number.isFinite(spot.north)) continue;
    const baseRadius = Number.isFinite(spot.podiumRadius)
      ? spot.podiumRadius
      : spot.spotlight === true && Number.isFinite(spot.radius)
        ? spot.radius
        : Number.isFinite(spot.radius)
          ? Math.min(spot.radius, podiumRadius)
          : podiumRadius;
    if (!Number.isFinite(baseRadius) || baseRadius <= 0) continue;
    zones.push({
      ...spot,
      radius: baseRadius,
      podiumRadius: baseRadius,
      spotlight: true,
    });
  }
  return zones;
}

function resolveClosestVoiceZone(
  position,
  zones,
  getZoneRadius,
  { floorTolerance = PRIVATE_ZONE_FLOOR_TOLERANCE } = {},
) {
  if (
    !position ||
    !Array.isArray(zones) ||
    zones.length === 0 ||
    !Number.isFinite(position.x) ||
    !Number.isFinite(position.north)
  ) {
    return null;
  }
  const floor = Number.isFinite(position.floor) ? position.floor : 0;
  let closest = null;
  let closestDistSq = Infinity;
  for (const spot of zones) {
    const radius = getZoneRadius(spot, position);
    if (!Number.isFinite(radius)) continue;
    if (!Number.isFinite(spot.x) || !Number.isFinite(spot.north)) continue;
    const spotFloor = Number.isFinite(spot.floor) ? spot.floor : 0;
    if (Math.abs(floor - spotFloor) > floorTolerance) continue;
    const dx = position.x - spot.x;
    const dn = position.north - spot.north;
    const distSq = dx * dx + dn * dn;
    if (distSq <= radius * radius && distSq < closestDistSq) {
      closestDistSq = distSq;
      closest = spot;
    }
  }
  return closest;
}

function isPrivateZoneAccessible(spot, position) {
  if (!spot?.locked) return true;
  const peerId = typeof position?.id === 'string' && position.id ? position.id : null;
  if (!peerId) return false;
  const admitted = spot.admittedIds;
  if (admitted instanceof Set) return admitted.has(peerId);
  if (Array.isArray(admitted)) return admitted.includes(peerId);
  return false;
}

function getPrivateZoneRadius(spot, position) {
  if (spot?.kind !== 'meeting') return null;
  if (!isPrivateZoneAccessible(spot, position)) return null;
  return Number.isFinite(spot.radius) ? spot.radius : null;
}

function getSpotlightZoneRadius(spot) {
  if (!spot || (!spot.spotlight && !SPOTLIGHT_SPOT_IDS.has(spot.id))) return null;
  const radius = Number.isFinite(spot.podiumRadius)
    ? spot.podiumRadius
    : spot.spotlight === true && Number.isFinite(spot.radius)
      ? spot.radius
      : Number.isFinite(spot.radius)
        ? Math.min(spot.radius, SPOTLIGHT_PODIUM_RADIUS)
        : SPOTLIGHT_PODIUM_RADIUS;
  return Number.isFinite(radius) && radius > 0 ? radius : null;
}

export function resolvePrivateVoiceZone(position, zones, options) {
  return resolveClosestVoiceZone(position, zones, getPrivateZoneRadius, options);
}

export function resolveSpotlightVoiceZone(position, zones, options) {
  return resolveClosestVoiceZone(position, zones, getSpotlightZoneRadius, options);
}

function computeDirectionalVolume(
  sender,
  listener,
  heightDifference,
  zones,
  senderZone,
  listenerZone,
  spotlightZones,
  senderSpotlight,
) {
  const hasZones = Array.isArray(zones) && zones.length > 0;
  if (hasZones || senderZone !== undefined || listenerZone !== undefined) {
    const resolvedSenderZone =
      senderZone !== undefined
        ? senderZone
        : hasZones
          ? resolvePrivateVoiceZone(sender, zones)
          : null;
    const resolvedListenerZone =
      listenerZone !== undefined
        ? listenerZone
        : hasZones
          ? resolvePrivateVoiceZone(listener, zones)
          : null;
    if (resolvedSenderZone || resolvedListenerZone) {
      return resolvedSenderZone &&
        resolvedListenerZone &&
        resolvedSenderZone.id === resolvedListenerZone.id
        ? 255
        : 0;
    }
  }
  const hasSpotlightZones = Array.isArray(spotlightZones) && spotlightZones.length > 0;
  if (hasSpotlightZones || senderSpotlight !== undefined) {
    const resolvedSenderSpotlight =
      senderSpotlight !== undefined
        ? senderSpotlight
        : hasSpotlightZones
          ? resolveSpotlightVoiceZone(sender, spotlightZones)
          : null;
    if (resolvedSenderSpotlight) {
      return 255;
    }
  }
  const distanceSquared =
    (sender.x - listener.x) ** 2 + (sender.north - listener.north) ** 2 + heightDifference ** 2;
  if (distanceSquared >= SILENT_METRES ** 2) return 0;
  if (distanceSquared <= FULL_VOLUME_METRES ** 2) return 255;
  return Math.round(
    (255 * (SILENT_METRES - Math.sqrt(distanceSquared))) / (SILENT_METRES - FULL_VOLUME_METRES),
  );
}

export function directionalVoiceVolume(
  sender,
  listener,
  {
    heightDifference = undefined,
    zones = null,
    senderZone = undefined,
    listenerZone = undefined,
    spotlightZones = null,
    senderSpotlight = undefined,
  } = {},
) {
  if (!sender || !listener) return 0;
  const resolvedHeightDiff =
    heightDifference !== undefined ? heightDifference : (sender.floor ?? 0) - (listener.floor ?? 0);
  return computeDirectionalVolume(
    sender,
    listener,
    resolvedHeightDiff,
    zones,
    senderZone,
    listenerZone,
    spotlightZones,
    senderSpotlight,
  );
}

export function voiceVolume(
  a,
  b,
  heightDifference,
  zones = null,
  { zoneA, zoneB, spotlightZones = null, spotlightA } = {},
) {
  return computeDirectionalVolume(
    a,
    b,
    heightDifference,
    zones,
    zoneA,
    zoneB,
    spotlightZones,
    spotlightA,
  );
}

// G.711 µ-law: one byte per sample, about 8 KB/s per speaking visitor.
export function encodeSample(sample) {
  const pcm = sample * 32_768;
  const biased = Math.min(32_635, Math.abs(pcm)) + 132;
  const exponent = 24 - Math.clz32(biased);
  return ((pcm < 0 ? 128 : 0) | (exponent << 4) | ((biased >> (exponent + 3)) & 15)) ^ 255;
}

export function decodeSample(byte) {
  const code = byte ^ 255;
  const pcm = (((code & 15) * 8 + 132) << ((code >> 4) & 7)) - 132;
  return pcm / (code & 128 ? -32_768 : 32_768);
}
