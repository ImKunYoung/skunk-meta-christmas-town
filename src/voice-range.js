import { spots } from '../shared/navigation.js';
import { resolvePrivateVoiceZone, voiceVolume } from '../shared/voice.js';

export {
  shouldShowVoiceRangeHalo,
  VOICE_HALO_FLOOR_OFFSET,
  VOICE_HALO_INNER_RADIUS,
  VOICE_HALO_OUTER_RADIUS,
} from './voice-halo-config.js';

export function computePeerVoiceRange(self, peer, { zones = spots } = {}) {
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
      privateZoneId: null,
      samePrivateZone: false,
    };
  }
  const heightDiff = (peer.floor ?? 0) - (self.floor ?? 0);
  const selfZone = resolvePrivateVoiceZone(self, zones);
  const peerZone = resolvePrivateVoiceZone(peer, zones);
  const samePrivateZone = Boolean(selfZone && peerZone && selfZone.id === peerZone.id);
  const volume = voiceVolume(self, peer, heightDiff, zones);
  const distance = Math.hypot(self.x - peer.x, self.north - peer.north, heightDiff);
  const inRange = volume > 0;
  const tier = !inRange ? 'out' : volume === 255 ? 'full' : 'fading';
  return {
    volume,
    distance,
    roundedMetres: Math.max(0, Math.round(distance)),
    inRange,
    tier,
    privateZoneId: selfZone?.id ?? null,
    samePrivateZone,
  };
}

export function countVisitorsInVoiceRange(
  self,
  others,
  { blockedPeers = null, rangeByPeer = null, excludeQuiet = false, zones = spots } = {},
) {
  if (!self || !others) return 0;
  const iterable = typeof others.values === 'function' ? others.values() : others;
  let count = 0;
  for (const peer of iterable) {
    if (!peer || peer.id === self.id) continue;
    if (blockedPeers?.has?.(peer.id)) continue;
    if (excludeQuiet && peer.quietMode) continue;
    const range = rangeByPeer?.get?.(peer.id) ?? computePeerVoiceRange(self, peer, { zones });
    if (range.inRange) {
      count += 1;
    }
  }
  return count;
}

export function classifyRosterVoiceGroups(
  self,
  others,
  { blockedPeers = null, rangeByPeer = null, quantizeMetres = false, zones = spots } = {},
) {
  const raisedHands = [];
  const inRange = [];
  const outOfRange = [];
  if (!others) return { raisedHands, inRange, outOfRange };
  const iterable = typeof others.values === 'function' ? others.values() : others;
  for (const peer of iterable) {
    if (!peer || (self && peer.id === self.id)) continue;
    const blocked = Boolean(blockedPeers?.has?.(peer.id));
    const range = rangeByPeer?.get?.(peer.id) ?? computePeerVoiceRange(self, peer, { zones });
    if (!blocked && peer.handRaised === true) {
      raisedHands.push({ player: peer, range, blocked });
    } else if (!blocked && range.inRange) {
      inRange.push({ player: peer, range, blocked });
    } else {
      outOfRange.push({ player: peer, range, blocked });
    }
  }
  raisedHands.sort((a, b) => {
    const raisedAtA = Number.isFinite(a.player.handRaisedAt)
      ? a.player.handRaisedAt
      : Number.POSITIVE_INFINITY;
    const raisedAtB = Number.isFinite(b.player.handRaisedAt)
      ? b.player.handRaisedAt
      : Number.POSITIVE_INFINITY;
    if (raisedAtA !== raisedAtB) return raisedAtA - raisedAtB;
    const nameDiff = String(a.player.name ?? '').localeCompare(String(b.player.name ?? ''));
    if (nameDiff !== 0) return nameDiff;
    return String(a.player.id ?? '').localeCompare(String(b.player.id ?? ''));
  });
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
  return { raisedHands, inRange, outOfRange };
}
