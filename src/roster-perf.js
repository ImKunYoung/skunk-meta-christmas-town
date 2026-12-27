import {
  normalizeCustomStatusEmoji,
  normalizeCustomStatusText,
  normalizePresenceStatus,
} from '../shared/presence.js';
import { resolvePrivateVoiceZone, resolveSpotlightVoiceZone } from '../shared/voice.js';
import { matchesSearchFields, normalizeSearchQuery } from './search.js';
import { applyVoiceDataset, syncVoiceBadgeA11y } from './voice-badge.js';
import {
  computePeerVoiceRange,
  DEFAULT_PRIVATE_VOICE_ZONES,
  DEFAULT_SPOTLIGHT_VOICE_ZONES,
} from './voice-range.js';

export function createRosterFilterState() {
  return {
    active: false,
    lastClearHidden: null,
    lastEmptyHidden: null,
    lastSoloHidden: null,
  };
}

export function resetRosterFilterState(state) {
  state.active = false;
  state.lastClearHidden = null;
  state.lastEmptyHidden = null;
  state.lastSoloHidden = null;
}

export function applyRosterFilterState({
  state,
  query,
  rosterRows,
  self,
  others,
  districtOf,
  localizeRegion,
  rosterSearchClear = null,
  rosterEmpty = null,
  rosterSoloEmpty = null,
  onFilterChanged = null,
}) {
  const normalized = normalizeSearchQuery(query);
  const total = rosterRows.size;

  if (normalized.length === 0) {
    const wasActive = state.active;
    if (wasActive) {
      state.active = false;
      for (const row of rosterRows.values()) {
        if (row.item.hidden) row.item.hidden = false;
      }
    }
    if (rosterSearchClear && state.lastClearHidden !== true) {
      rosterSearchClear.hidden = true;
      state.lastClearHidden = true;
    }
    if (rosterEmpty && state.lastEmptyHidden !== true) {
      rosterEmpty.hidden = true;
      state.lastEmptyHidden = true;
    }
    const nextSoloHidden = !self || others.size > 0;
    if (rosterSoloEmpty && state.lastSoloHidden !== nextSoloHidden) {
      rosterSoloEmpty.hidden = nextSoloHidden;
      state.lastSoloHidden = nextSoloHidden;
    }
    if (wasActive) {
      onFilterChanged?.();
    }
    return { count: total, total };
  }

  state.active = true;
  if (rosterSearchClear && state.lastClearHidden !== false) {
    rosterSearchClear.hidden = false;
    state.lastClearHidden = false;
  }

  let visibleCount = 0;
  for (const [id, row] of rosterRows) {
    const player = id === self?.id ? self : others.get(id);
    const rawDistrict = player ? districtOf(player.x, player.north, player.floor) : '';
    const enRegion = rawDistrict ? localizeRegion(rawDistrict, 'en') : null;
    const koRegion = rawDistrict ? localizeRegion(rawDistrict, 'ko') : null;
    const matched = matchesSearchFields(normalized, [
      player?.name,
      row.nameEl.textContent,
      row.areaEl.textContent,
      rawDistrict,
      enRegion?.location,
      enRegion?.caption,
      koRegion?.location,
      koRegion?.caption,
    ]);
    const nextHidden = !matched;
    if (row.item.hidden !== nextHidden) row.item.hidden = nextHidden;
    if (matched) visibleCount += 1;
  }

  onFilterChanged?.();

  const nextEmptyHidden = visibleCount > 0 || total === 0;
  if (rosterEmpty && state.lastEmptyHidden !== nextEmptyHidden) {
    rosterEmpty.hidden = nextEmptyHidden;
    state.lastEmptyHidden = nextEmptyHidden;
  }
  if (rosterSoloEmpty && state.lastSoloHidden !== true) {
    rosterSoloEmpty.hidden = true;
    state.lastSoloHidden = true;
  }

  return { count: visibleCount, total };
}

export function syncRosterRowVoiceState({
  row,
  player,
  self,
  blockedPeers = null,
  voice = null,
  t,
  range = undefined,
  zones = undefined,
}) {
  const micOn = Boolean(player.mic);
  const own = Boolean(self && self.id === player.id);
  const blocked = !own && Boolean(blockedPeers?.has?.(player.id));
  const muted = !own && Boolean(voice?.isPeerMuted?.(player.id));
  const resolvedRange =
    range !== undefined
      ? range
      : own
        ? null
        : computePeerVoiceRange(self, player, zones !== undefined ? { zones } : undefined);
  const inRange = own ? true : Boolean(resolvedRange?.inRange);
  const isSpotlight = Boolean(!own && !blocked && resolvedRange?.isSpotlight);
  const outOfRangeSpeaking = Boolean(
    !own && micOn && player.speaking && !blocked && !muted && !inRange,
  );
  const state = applyVoiceDataset(row.item, {
    mic: micOn,
    speaking: Boolean(player.speaking) && !blocked && inRange,
    muted,
  });
  const outOfRangeStr = String(outOfRangeSpeaking);
  if (row.item.dataset.outOfRangeSpeaking !== outOfRangeStr) {
    row.item.dataset.outOfRangeSpeaking = outOfRangeStr;
  }
  const spotlightStr = String(isSpotlight);
  if (row.item.dataset.spotlight !== spotlightStr) {
    row.item.dataset.spotlight = spotlightStr;
  }
  if (blocked) {
    syncVoiceBadgeA11y(row.voiceBadge, { mic: false, speaking: false, muted: false });
  } else if (outOfRangeSpeaking) {
    syncVoiceBadgeA11y(
      row.voiceBadge,
      { mic: true, speaking: true, muted: false },
      { speakingLabel: t('voice.speakingOutOfRange') },
    );
  } else if (state.muted) {
    syncVoiceBadgeA11y(row.voiceBadge, state, { mutedLabel: t('voice.mutedLocally') });
  } else if (state.speaking) {
    syncVoiceBadgeA11y(row.voiceBadge, state, { speakingLabel: t('voice.speaking') });
  } else if (state.mic) {
    syncVoiceBadgeA11y(row.voiceBadge, state, { micOnLabel: t('voice.micOn') });
  } else {
    syncVoiceBadgeA11y(row.voiceBadge, state);
  }
  return {
    state,
    range: resolvedRange,
    own,
    blocked,
    muted,
    inRange,
    isSpotlight,
    outOfRangeSpeaking,
  };
}

export function syncRosterRowRange({
  row,
  player,
  self,
  blockedPeers = null,
  t,
  locale = '',
  range = undefined,
  zones = undefined,
}) {
  const own = Boolean(self && self.id === player.id);
  const blocked = !own && Boolean(blockedPeers?.has?.(player.id));
  const resolvedRange =
    range !== undefined
      ? range
      : own
        ? null
        : computePeerVoiceRange(self, player, zones !== undefined ? { zones } : undefined);
  if (own) {
    if ('voiceRange' in row.item.dataset) {
      delete row.item.dataset.voiceRange;
    }
    return resolvedRange;
  }
  const nextDatasetRange = blocked ? 'blocked' : resolvedRange.tier;
  if (row.item.dataset.voiceRange !== nextDatasetRange) {
    row.item.dataset.voiceRange = nextDatasetRange;
  }
  if (!row.rangeBadge) return resolvedRange;

  const isSpotlight = Boolean(resolvedRange?.isSpotlight);
  const cacheKey =
    blocked || !resolvedRange
      ? 'hidden'
      : `${locale}|${resolvedRange.tier}|${isSpotlight ? 'spotlight' : ''}|${resolvedRange.tier === 'out' ? '' : resolvedRange.roundedMetres}`;
  if (row._rangeBadgeKey === cacheKey) return resolvedRange;
  row._rangeBadgeKey = cacheKey;

  if (blocked || !resolvedRange) {
    row.rangeBadge.hidden = true;
    return resolvedRange;
  }
  row.rangeBadge.hidden = false;
  row.rangeBadge.dataset.voiceRange = resolvedRange.tier;
  const spotlightBadgeStr = String(isSpotlight);
  if (row.rangeBadge.dataset.spotlight !== spotlightBadgeStr) {
    row.rangeBadge.dataset.spotlight = spotlightBadgeStr;
  }
  if (isSpotlight) {
    row.rangeBadge.textContent = t('roster.spotlightBadge');
    row.rangeBadge.setAttribute('aria-label', t('roster.spotlightAria'));
  } else if (resolvedRange.tier === 'full') {
    row.rangeBadge.textContent = t('roster.inRangeFullBadge', {
      distance: resolvedRange.roundedMetres,
    });
    row.rangeBadge.setAttribute(
      'aria-label',
      t('roster.inRangeFullAria', { distance: resolvedRange.roundedMetres }),
    );
  } else if (resolvedRange.tier === 'fading') {
    row.rangeBadge.textContent = t('roster.inRangeFadingBadge', {
      distance: resolvedRange.roundedMetres,
    });
    row.rangeBadge.setAttribute(
      'aria-label',
      t('roster.inRangeFadingAria', { distance: resolvedRange.roundedMetres }),
    );
  } else {
    row.rangeBadge.textContent = t('roster.outOfRangeBadge');
    row.rangeBadge.setAttribute('aria-label', t('roster.outOfRangeAria'));
  }
  return resolvedRange;
}

export function applySinglePeerPresenceUpdate({
  id,
  status,
  afk,
  statusText,
  statusEmoji,
  self,
  others,
  world,
  rosterRows,
  updateStatusPickerUI,
  updateRosterRowPresence,
  districtMap = null,
}) {
  const nextStatus = normalizePresenceStatus(status);
  const nextAfk = Boolean(afk);
  const isSelf = Boolean(self && self.id === id);
  const target = isSelf ? self : others.get(id);
  if (!target) return false;
  const prevStatusText = normalizeCustomStatusText(target.statusText);
  const prevStatusEmoji = normalizeCustomStatusEmoji(target.statusEmoji);
  const nextStatusText =
    statusText !== undefined ? normalizeCustomStatusText(statusText) : prevStatusText;
  const nextStatusEmoji =
    statusEmoji !== undefined ? normalizeCustomStatusEmoji(statusEmoji) : prevStatusEmoji;
  if (
    target.status === nextStatus &&
    Boolean(target.afk) === nextAfk &&
    prevStatusText === nextStatusText &&
    prevStatusEmoji === nextStatusEmoji
  ) {
    return false;
  }
  target.status = nextStatus;
  target.afk = nextAfk;
  target.statusText = nextStatusText;
  target.statusEmoji = nextStatusEmoji;
  if (isSelf) {
    world?.setLocalPresence?.(self);
    updateStatusPickerUI?.();
  } else {
    world?.setPresence?.(id, {
      status: nextStatus,
      afk: nextAfk,
      statusText: nextStatusText,
      statusEmoji: nextStatusEmoji,
    });
  }
  const row = rosterRows.get(id);
  if (row) updateRosterRowPresence(row, target);
  if (districtMap?.isOpen?.()) {
    districtMap.syncVisitors();
  }
  return true;
}

export function applySinglePeerQuietUpdate({
  id,
  enabled,
  self,
  others,
  world,
  rosterRows,
  updateRosterRowVoice,
  districtMap = null,
  onSelfQuiet = null,
  onPeerQuiet = null,
}) {
  const nextQuiet = Boolean(enabled);
  if (self && self.id === id) {
    onSelfQuiet?.(nextQuiet);
    return true;
  }
  const peer = others.get(id);
  if (!peer) return false;
  if (Boolean(peer.quietMode) === nextQuiet) return false;
  peer.quietMode = nextQuiet;
  world?.setQuietMode?.(id, nextQuiet);
  onPeerQuiet?.(id, nextQuiet);
  const row = rosterRows.get(id);
  if (row) updateRosterRowVoice(row, peer);
  if (districtMap?.isOpen?.()) {
    districtMap.syncVisitors();
  }
  return true;
}

export function createChatScopeRenderState() {
  return {
    dmActive: null,
    statusOnly: null,
    isNearby: null,
    nearbyCount: null,
    privateZoneId: undefined,
    locale: null,
  };
}

export function syncChatScopeControls({
  state,
  chatBodyHidden = false,
  chatScopeBar,
  chatScopePills = null,
  chatScopeStatus = null,
  chatScopeStatusText = null,
  chatScopeStatusSr = null,
  chatScopeRoomBtn = null,
  chatScopeNearbyBtn = null,
  chatTabNearbyLabel = null,
  activeTab = 'all',
  dmActive,
  isNearby,
  nearbyCount,
  privateZone = null,
  localizeSpot = null,
  locale = '',
  t,
  silentMetres,
}) {
  if (!chatScopeBar || chatBodyHidden) return false;
  const nextDmActive = Boolean(dmActive);
  const nextActiveTab = activeTab ?? 'all';
  const nextBarHidden = nextDmActive || (nextActiveTab !== 'all' && nextActiveTab !== 'nearby');
  const nextStatusOnly = !nextDmActive && nextActiveTab === 'nearby';
  const nextIsNearby = Boolean(isNearby);
  const nextNearbyCount =
    typeof nearbyCount === 'function' ? nearbyCount() : Number(nearbyCount ?? 0);
  const nextPrivateZoneId = privateZone?.id ?? null;
  const nextLocale = String(locale ?? '');

  let wrote = false;

  if (state.dmActive !== nextBarHidden) {
    chatScopeBar.hidden = nextBarHidden;
    state.dmActive = nextBarHidden;
    wrote = true;
  }

  if (state.statusOnly !== nextStatusOnly) {
    if (chatScopePills) {
      chatScopePills.hidden = nextStatusOnly;
      wrote = true;
    }
    if (chatScopeStatus) {
      chatScopeStatus.hidden = !nextStatusOnly;
      wrote = true;
    }
    state.statusOnly = nextStatusOnly;
  }

  const scopeChanged = state.isNearby !== nextIsNearby;
  const localeChanged = state.locale !== nextLocale;
  const nearbyLabelChanged =
    localeChanged ||
    state.nearbyCount !== nextNearbyCount ||
    state.privateZoneId !== nextPrivateZoneId;

  if (chatScopeRoomBtn) {
    if (scopeChanged) {
      chatScopeRoomBtn.setAttribute('aria-pressed', String(!nextIsNearby));
      wrote = true;
    }
    if (localeChanged) {
      chatScopeRoomBtn.textContent = t('chat.scopeRoom');
      wrote = true;
    }
  }

  let nearbyShortText = null;
  let nearbyAriaText = null;
  let privateZoneName = '';
  if (
    nearbyLabelChanged &&
    (chatScopeNearbyBtn ||
      chatScopeStatus ||
      chatScopeStatusText ||
      chatScopeStatusSr ||
      chatTabNearbyLabel)
  ) {
    if (privateZone) {
      privateZoneName = localizeSpot ? localizeSpot(privateZone).name : (privateZone.name ?? '');
      nearbyShortText = t('chat.scopePrivate', { count: nextNearbyCount });
      nearbyAriaText = t('chat.scopePrivateAria', {
        count: nextNearbyCount,
        name: privateZoneName,
      });
    } else {
      nearbyShortText = t('chat.scopeNearby', { count: nextNearbyCount });
      nearbyAriaText = t('chat.scopeNearbyAria', {
        count: nextNearbyCount,
        metres: silentMetres,
      });
    }
  }

  if (chatScopeNearbyBtn) {
    if (scopeChanged) {
      chatScopeNearbyBtn.setAttribute('aria-pressed', String(nextIsNearby));
      wrote = true;
    }
    if (nearbyLabelChanged) {
      chatScopeNearbyBtn.textContent = nearbyShortText;
      chatScopeNearbyBtn.setAttribute('aria-label', nearbyAriaText);
      wrote = true;
    }
  }

  if (nearbyLabelChanged && (chatScopeStatus || chatScopeStatusText || chatScopeStatusSr)) {
    if (chatScopeStatusText || chatScopeStatusSr) {
      if (chatScopeStatusText) {
        chatScopeStatusText.textContent = privateZone
          ? t('chat.scopePrivateStatus', { name: privateZoneName, count: nextNearbyCount })
          : nearbyShortText;
        wrote = true;
      }
      if (chatScopeStatusSr) {
        chatScopeStatusSr.textContent = nearbyAriaText;
        wrote = true;
      }
    } else if (chatScopeStatus) {
      chatScopeStatus.textContent = nearbyAriaText;
      wrote = true;
    }
  }

  if (chatTabNearbyLabel && nearbyLabelChanged) {
    chatTabNearbyLabel.textContent = nearbyShortText;
    wrote = true;
  }

  state.isNearby = nextIsNearby;
  state.nearbyCount = nextNearbyCount;
  state.privateZoneId = nextPrivateZoneId;
  state.locale = nextLocale;
  return wrote;
}

export function countVoiceRangePeers(
  self,
  others,
  { blockedPeers = null, rangeByPeer = null, zones = undefined, spotlightZones = undefined } = {},
) {
  let inRangeCount = 0;
  let nearbyChatCount = 0;
  if (!self || !others) return { inRangeCount, nearbyChatCount };
  const iterable = typeof others.values === 'function' ? others.values() : others;
  const activeZones = zones !== undefined ? zones : DEFAULT_PRIVATE_VOICE_ZONES;
  const activeSpotlightZones =
    spotlightZones !== undefined ? spotlightZones : DEFAULT_SPOTLIGHT_VOICE_ZONES;
  let selfZone;
  let selfSpotlight;
  let rangeOpts;
  for (const peer of iterable) {
    if (!peer || peer.id === self.id) continue;
    if (blockedPeers?.has?.(peer.id)) continue;
    let range = rangeByPeer?.get?.(peer.id);
    if (!range) {
      if (selfZone === undefined) {
        selfZone = resolvePrivateVoiceZone(self, activeZones);
        selfSpotlight = resolveSpotlightVoiceZone(self, activeSpotlightZones);
        rangeOpts = {
          zones: activeZones,
          selfZone,
          spotlightZones: activeSpotlightZones,
          selfSpotlight,
        };
      }
      range = computePeerVoiceRange(self, peer, rangeOpts);
    }
    if (range.outboundInRange ?? range.inRange) {
      inRangeCount += 1;
      if (!peer.quietMode) {
        nearbyChatCount += 1;
      }
    }
  }
  return { inRangeCount, nearbyChatCount };
}
