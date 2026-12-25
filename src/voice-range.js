import { FULL_VOLUME_METRES, SILENT_METRES, voiceVolume } from '../shared/voice.js';

export const VOICE_HALO_FLOOR_OFFSET = 0.06;
export const VOICE_HALO_INNER_RADIUS = FULL_VOLUME_METRES;
export const VOICE_HALO_OUTER_RADIUS = SILENT_METRES;

export function computePeerVoiceRange(self, peer) {
  if (
    !self ||
    !peer ||
    !Number.isFinite(self.x) ||
    !Number.isFinite(self.north) ||
    !Number.isFinite(peer.x) ||
    !Number.isFinite(peer.north)
  ) {
    return {
      volume: 0,
      distance: Number.POSITIVE_INFINITY,
      roundedMetres: Number.POSITIVE_INFINITY,
      inRange: false,
      tier: 'out',
    };
  }
  const heightDiff = (peer.floor ?? 0) - (self.floor ?? 0);
  const volume = voiceVolume(self, peer, heightDiff);
  const distance = Math.hypot(self.x - peer.x, self.north - peer.north, heightDiff);
  const inRange = volume > 0;
  const tier = !inRange ? 'out' : volume === 255 ? 'full' : 'fading';
  return {
    volume,
    distance,
    roundedMetres: Math.max(0, Math.round(distance)),
    inRange,
    tier,
  };
}

export function countVisitorsInVoiceRange(
  self,
  others,
  { blockedPeers = null, rangeByPeer = null, excludeQuiet = false } = {},
) {
  if (!self || !others) return 0;
  const iterable = typeof others.values === 'function' ? others.values() : others;
  let count = 0;
  for (const peer of iterable) {
    if (!peer || peer.id === self.id) continue;
    if (blockedPeers?.has?.(peer.id)) continue;
    if (excludeQuiet && peer.quietMode) continue;
    const range = rangeByPeer?.get?.(peer.id) ?? computePeerVoiceRange(self, peer);
    if (range.inRange) {
      count += 1;
    }
  }
  return count;
}

export function classifyRosterVoiceGroups(
  self,
  others,
  { blockedPeers = null, rangeByPeer = null, quantizeMetres = false } = {},
) {
  const inRange = [];
  const outOfRange = [];
  if (!others) return { inRange, outOfRange };
  const iterable = typeof others.values === 'function' ? others.values() : others;
  for (const peer of iterable) {
    if (!peer || (self && peer.id === self.id)) continue;
    const blocked = Boolean(blockedPeers?.has?.(peer.id));
    const range = rangeByPeer?.get?.(peer.id) ?? computePeerVoiceRange(self, peer);
    if (!blocked && range.inRange) {
      inRange.push({ player: peer, range, blocked });
    } else {
      outOfRange.push({ player: peer, range, blocked });
    }
  }
  const bucket =
    quantizeMetres === true
      ? 1
      : typeof quantizeMetres === 'number' && Number.isFinite(quantizeMetres) && quantizeMetres > 0
        ? quantizeMetres
        : 0;
  inRange.sort((a, b) => {
    const distA =
      bucket === 1
        ? a.range.roundedMetres
        : bucket > 0
          ? Math.round(a.range.distance / bucket)
          : a.range.distance;
    const distB =
      bucket === 1
        ? b.range.roundedMetres
        : bucket > 0
          ? Math.round(b.range.distance / bucket)
          : b.range.distance;
    if (distA !== distB) return distA - distB;
    return String(a.player.name ?? '').localeCompare(String(b.player.name ?? ''));
  });
  return { inRange, outOfRange };
}

export function shouldShowVoiceRangeHalo({
  micState = 'off',
  photoMode = false,
  hasPlayer = false,
} = {}) {
  return Boolean(hasPlayer && !photoMode && (micState === 'on' || micState === 'standby'));
}
