import { resolvePrivateVoiceZone, resolveSpotlightVoiceZone } from '../shared/voice.js';
import {
  computePeerVoiceRange,
  DEFAULT_PRIVATE_VOICE_ZONES,
  DEFAULT_SPOTLIGHT_VOICE_ZONES,
} from './voice-range.js';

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
