import { spots } from '../shared/navigation.js';
import {
  directionalVoiceVolume,
  getPrivateVoiceZones,
  getSpotlightVoiceZones,
  resolvePrivateVoiceZone,
  resolveSpotlightVoiceZone,
} from '../shared/voice.js';

export const DEFAULT_PRIVATE_VOICE_ZONES = getPrivateVoiceZones(spots);
export const DEFAULT_SPOTLIGHT_VOICE_ZONES = getSpotlightVoiceZones(spots);

const HOST_SPOTLIGHT_MARKER = Object.freeze({ id: 'host-spotlight', hostSpotlight: true });

function hasSpotlightSpeakerId(spotlightSpeakerIds, peerId) {
  if (!spotlightSpeakerIds || !peerId) return false;
  if (typeof spotlightSpeakerIds === 'function') return Boolean(spotlightSpeakerIds(peerId));
  if (spotlightSpeakerIds instanceof Set) return spotlightSpeakerIds.has(peerId);
  if (Array.isArray(spotlightSpeakerIds)) return spotlightSpeakerIds.includes(peerId);
  return false;
}

export function computePeerVoiceRange(
  self,
  peer,
  {
    zones = DEFAULT_PRIVATE_VOICE_ZONES,
    selfZone = undefined,
    spotlightZones = DEFAULT_SPOTLIGHT_VOICE_ZONES,
    selfSpotlight = undefined,
    spotlightSpeakerIds = null,
    isPeerModerator = null,
  } = {},
) {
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
      outboundVolume: 0,
      outboundInRange: false,
      outboundTier: 'out',
      outboundIsSpotlight: false,
      privateZoneId: null,
      samePrivateZone: false,
      spotlightZoneId: null,
      peerSpotlightZone: null,
      spotlightSource: null,
      isSpotlight: false,
    };
  }
  const heightDiff = (peer.floor ?? 0) - (self.floor ?? 0);
  const resolvedSelfZone = selfZone !== undefined ? selfZone : resolvePrivateVoiceZone(self, zones);
  const peerZone = resolvePrivateVoiceZone(peer, zones);
  const samePrivateZone = Boolean(
    resolvedSelfZone && peerZone && resolvedSelfZone.id === peerZone.id,
  );
  const selfPodiumSpotlight =
    selfSpotlight !== undefined ? selfSpotlight : resolveSpotlightVoiceZone(self, spotlightZones);
  const selfHostSpotlight = hasSpotlightSpeakerId(spotlightSpeakerIds, self.id);
  const resolvedSelfSpotlight =
    selfPodiumSpotlight || (selfHostSpotlight ? HOST_SPOTLIGHT_MARKER : null);
  const peerPodiumSpotlight = resolveSpotlightVoiceZone(peer, spotlightZones);
  const peerHostSpotlight = hasSpotlightSpeakerId(spotlightSpeakerIds, peer.id);
  const peerSpotlight = peerPodiumSpotlight || (peerHostSpotlight ? HOST_SPOTLIGHT_MARKER : null);
  const isSpotlight = Boolean(!resolvedSelfZone && !peerZone && peerSpotlight);
  const spotlightSource = !isSpotlight
    ? null
    : peerHostSpotlight
      ? isPeerModerator?.(peer.id)
        ? 'megaphone'
        : 'spotlight'
      : 'podium';
  const outboundIsSpotlight = Boolean(!resolvedSelfZone && !peerZone && resolvedSelfSpotlight);
  const volume = directionalVoiceVolume(peer, self, {
    heightDifference: heightDiff,
    zones,
    senderZone: peerZone,
    listenerZone: resolvedSelfZone,
    spotlightZones,
    senderSpotlight: peerSpotlight,
  });
  const outboundVolume = directionalVoiceVolume(self, peer, {
    heightDifference: -heightDiff,
    zones,
    senderZone: resolvedSelfZone,
    listenerZone: peerZone,
    spotlightZones,
    senderSpotlight: resolvedSelfSpotlight,
  });
  const distance = Math.hypot(self.x - peer.x, self.north - peer.north, heightDiff);
  const inRange = volume > 0;
  const tier = !inRange ? 'out' : volume === 255 ? 'full' : 'fading';
  const outboundInRange = outboundVolume > 0;
  const outboundTier = !outboundInRange ? 'out' : outboundVolume === 255 ? 'full' : 'fading';
  return {
    volume,
    distance,
    roundedMetres: Math.max(0, Math.round(distance)),
    inRange,
    tier,
    outboundVolume,
    outboundInRange,
    outboundTier,
    outboundIsSpotlight,
    privateZoneId: resolvedSelfZone?.id ?? null,
    samePrivateZone,
    spotlightZoneId: peerPodiumSpotlight?.id ?? null,
    peerSpotlightZone: peerPodiumSpotlight ?? null,
    spotlightSource,
    isSpotlight,
  };
}

export function countVisitorsInVoiceRange(
  self,
  others,
  {
    blockedPeers = null,
    rangeByPeer = null,
    excludeQuiet = false,
    zones = DEFAULT_PRIVATE_VOICE_ZONES,
    spotlightZones = DEFAULT_SPOTLIGHT_VOICE_ZONES,
    spotlightSpeakerIds = null,
    isPeerModerator = null,
  } = {},
) {
  if (!self || !others) return 0;
  const iterable = typeof others.values === 'function' ? others.values() : others;
  let count = 0;
  let selfZone;
  let selfSpotlight;
  let rangeOpts;
  for (const peer of iterable) {
    if (!peer || peer.id === self.id) continue;
    if (blockedPeers?.has?.(peer.id)) continue;
    if (excludeQuiet && peer.quietMode) continue;
    let range = rangeByPeer?.get?.(peer.id);
    if (!range) {
      if (selfZone === undefined) {
        selfZone = resolvePrivateVoiceZone(self, zones);
        selfSpotlight = resolveSpotlightVoiceZone(self, spotlightZones);
        rangeOpts = {
          zones,
          selfZone,
          spotlightZones,
          selfSpotlight,
          spotlightSpeakerIds,
          isPeerModerator,
        };
      }
      range = computePeerVoiceRange(self, peer, rangeOpts);
    }
    if (range.outboundInRange ?? range.inRange) {
      count += 1;
    }
  }
  return count;
}

export function classifyRosterVoiceGroups(
  self,
  others,
  {
    blockedPeers = null,
    rangeByPeer = null,
    quantizeMetres = false,
    zones = DEFAULT_PRIVATE_VOICE_ZONES,
    spotlightZones = DEFAULT_SPOTLIGHT_VOICE_ZONES,
    spotlightSpeakerIds = null,
    isPeerModerator = null,
  } = {},
) {
  const raisedHands = [];
  const inRange = [];
  const outOfRange = [];
  if (!others) return { raisedHands, inRange, outOfRange };
  const iterable = typeof others.values === 'function' ? others.values() : others;
  let selfZone;
  let selfSpotlight;
  let rangeOpts;
  for (const peer of iterable) {
    if (!peer || (self && peer.id === self.id)) continue;
    const blocked = Boolean(blockedPeers?.has?.(peer.id));
    let range = rangeByPeer?.get?.(peer.id);
    if (!range) {
      if (selfZone === undefined) {
        selfZone = resolvePrivateVoiceZone(self, zones);
        selfSpotlight = resolveSpotlightVoiceZone(self, spotlightZones);
        rangeOpts = {
          zones,
          selfZone,
          spotlightZones,
          selfSpotlight,
          spotlightSpeakerIds,
          isPeerModerator,
        };
      }
      range = computePeerVoiceRange(self, peer, rangeOpts);
    }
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
