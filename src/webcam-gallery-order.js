export function isWebcamGalleryEligiblePeer(peer) {
  return Boolean(peer && (peer.camera === true || peer.mic === true || peer.speaking === true));
}

export function compareWebcamGalleryEntries(a, b, pinnedPeerId = null) {
  const aPinned = a.peer.id === pinnedPeerId ? 1 : 0;
  const bPinned = b.peer.id === pinnedPeerId ? 1 : 0;
  if (aPinned !== bPinned) return bPinned - aPinned;

  const aCam = a.peer.camera === true ? 1 : 0;
  const bCam = b.peer.camera === true ? 1 : 0;
  if (aCam !== bCam) return bCam - aCam;

  const aSpeaking = a.peer.mic && a.peer.speaking ? 1 : 0;
  const bSpeaking = b.peer.mic && b.peer.speaking ? 1 : 0;
  if (aSpeaking !== bSpeaking) return bSpeaking - aSpeaking;

  const aDist = Number(a.range?.distance ?? Number.POSITIVE_INFINITY);
  const bDist = Number(b.range?.distance ?? Number.POSITIVE_INFINITY);
  if (aDist !== bDist) return aDist - bDist;

  const nameDiff = String(a.peer.name ?? '').localeCompare(String(b.peer.name ?? ''));
  if (nameDiff !== 0) return nameDiff;

  return String(a.peer.id ?? '').localeCompare(String(b.peer.id ?? ''));
}

export function sortWebcamGalleryEntries(entries, { pinnedPeerId = null } = {}) {
  return [...entries].sort((a, b) => compareWebcamGalleryEntries(a, b, pinnedPeerId));
}

export function paginateWebcamGalleryEntries(
  sortedEntries,
  {
    galleryExpanded = false,
    pageIndex = 0,
    pinnedPeerId = null,
    compactMax = 1,
    expandedMax = 1,
  } = {},
) {
  const entries = Array.isArray(sortedEntries) ? sortedEntries : [];
  const normalizedCompactMax = Math.max(1, Math.floor(Number(compactMax) || 1));
  const normalizedExpandedMax = Math.max(1, Math.floor(Number(expandedMax) || 1));
  const requestedPage = Math.max(0, Math.floor(Number(pageIndex) || 0));

  if (!galleryExpanded) {
    const visibleEntries = entries.slice(0, normalizedCompactMax);
    const pinnedEntry = pinnedPeerId
      ? (visibleEntries.find((entry) => entry.peer.id === pinnedPeerId) ?? null)
      : null;
    return {
      visibleEntries,
      pinnedEntry,
      pageIndex: 0,
      totalPages: 1,
      overflowCount: Math.max(0, entries.length - visibleEntries.length),
    };
  }

  const pinnedEntry =
    pinnedPeerId && normalizedExpandedMax > 1
      ? (entries.find((entry) => entry.peer.id === pinnedPeerId) ?? null)
      : null;

  let visibleEntries;
  let totalPages;
  let effectivePage;

  if (pinnedEntry) {
    const unpinned = entries.filter((entry) => entry.peer.id !== pinnedPeerId);
    const perPage = Math.max(1, normalizedExpandedMax - 1);
    totalPages = Math.max(1, Math.ceil(unpinned.length / perPage));
    effectivePage = Math.max(0, Math.min(requestedPage, totalPages - 1));
    const start = effectivePage * perPage;
    visibleEntries = [pinnedEntry, ...unpinned.slice(start, start + perPage)];
  } else {
    totalPages = Math.max(1, Math.ceil(entries.length / normalizedExpandedMax));
    effectivePage = Math.max(0, Math.min(requestedPage, totalPages - 1));
    const start = effectivePage * normalizedExpandedMax;
    visibleEntries = entries.slice(start, start + normalizedExpandedMax);
  }

  return {
    visibleEntries,
    pinnedEntry,
    pageIndex: effectivePage,
    totalPages,
    overflowCount: Math.max(0, entries.length - visibleEntries.length),
  };
}
