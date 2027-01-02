export function resolveDoc(...elements) {
  for (const el of elements) {
    if (el?.ownerDocument) return el.ownerDocument;
  }
  return typeof document !== 'undefined' ? document : null;
}

export function evaluateMeetingSlideFeedback({
  self,
  spot,
  presenterId = null,
  blockedPeers = null,
  quietMode = false,
} = {}) {
  const isNearby =
    Boolean(self && spot) &&
    Math.hypot(self.x - spot.x, self.north - spot.north) <= spot.radius + 4 &&
    Math.abs(self.floor - spot.floor) <= 2.4;
  const isPresenter = Boolean(self && presenterId && presenterId === self.id);
  const isBlocked = Boolean(presenterId && blockedPeers?.has(presenterId));
  const shouldPlayEffects = !isBlocked && isNearby && (isPresenter || !quietMode);
  const shouldShowToast = !isBlocked && (isPresenter || (isNearby && !quietMode));
  return {
    isNearby,
    isPresenter,
    isBlocked,
    shouldPlayEffects,
    shouldShowToast,
  };
}

export function hydrateMeetingMap(targetMap, rawEntries, normalizeEntry) {
  targetMap.clear();
  if (!rawEntries || typeof rawEntries !== 'object') return;
  for (const [spotId, entry] of Object.entries(rawEntries)) {
    const normalized = normalizeEntry(entry);
    if (normalized) targetMap.set(spotId, normalized);
  }
}

export function resolveMeetingActorName(
  explicitName,
  actorId,
  others,
  self,
  { fallbackToSelf = false } = {},
) {
  if (typeof explicitName === 'string' && explicitName.trim()) {
    return explicitName.trim();
  }
  if (!fallbackToSelf) {
    if (actorId && self?.id && actorId === self.id && self.name) {
      return self.name;
    }
    return (actorId && others?.get?.(actorId)?.name) || '';
  }
  return others?.get?.(actorId)?.name || self?.name || '';
}
