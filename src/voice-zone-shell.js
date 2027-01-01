import {
  FULL_VOLUME_METRES,
  resolvePrivateVoiceZone,
  resolveSpotlightVoiceZone,
  SILENT_METRES,
} from '../shared/voice.js';
import { setElementHidden } from './focus.js';
import { localizeSpot, t } from './i18n-core.js';
import { DEFAULT_PRIVATE_VOICE_ZONES, DEFAULT_SPOTLIGHT_VOICE_ZONES } from './voice-range.js';

export function createVoiceZoneShellController({
  badgeEl = null,
  labelEl = null,
  spotlightBadgeEl = null,
  spotlightLabelEl = null,
  spotlightLeaveButtonEl = null,
  spotlightLeaveFocusCandidates = [],
  spotlightLeaveFocusFallback = null,
  voiceRangeHintEl = null,
  announcer = null,
  t: translate = t,
  localizeSpot: localize = localizeSpot,
  getZones = () => DEFAULT_PRIVATE_VOICE_ZONES,
  getSpotlightZones = () => DEFAULT_SPOTLIGHT_VOICE_ZONES,
  getSelfBroadcastMode = () => null,
  onLeaveSpotlight = null,
  onZoneChange = null,
  onSpotlightZoneChange = null,
  onRender = null,
  onRefreshLocale = null,
  onBeforeReset = null,
  onReset = null,
} = {}) {
  let currentVoiceRangeHintEl = voiceRangeHintEl;
  let activeZone = null;
  let activeSpotlightZone = null;
  let hasRendered = false;

  if (spotlightLeaveButtonEl && typeof onLeaveSpotlight === 'function') {
    spotlightLeaveButtonEl.addEventListener('click', (event) => {
      event?.preventDefault?.();
      event?.stopPropagation?.();
      onLeaveSpotlight();
    });
  }

  function render(zone, spotlightZone = null) {
    hasRendered = true;
    const zoneName = zone ? localize(zone).name : '';
    const broadcastMode = !zone ? (getSelfBroadcastMode?.() ?? null) : null;
    const hasBroadcast = broadcastMode === 'megaphone' || broadcastMode === 'spotlight';
    const spotlightName =
      !zone && !hasBroadcast && spotlightZone ? localize(spotlightZone).name : '';
    const showSpotlightBadge = !zone && (hasBroadcast || Boolean(spotlightZone));
    if (badgeEl) {
      badgeEl.hidden = !zone;
      if (zone) {
        badgeEl.dataset.zoneId = zone.id;
      } else {
        delete badgeEl.dataset.zoneId;
      }
    }
    if (labelEl) {
      labelEl.textContent = zone ? translate('voice.privateZoneBadge', { name: zoneName }) : '';
    }
    const showLeaveSpotlight = !zone && broadcastMode === 'spotlight';
    if (spotlightLeaveButtonEl) {
      setElementHidden(spotlightLeaveButtonEl, !showLeaveSpotlight, {
        doc: spotlightLeaveButtonEl.ownerDocument ?? null,
        candidates: spotlightLeaveFocusCandidates,
        fallback: spotlightLeaveFocusFallback,
      });
      spotlightLeaveButtonEl.textContent = translate('voice.leaveSpotlight');
      spotlightLeaveButtonEl.setAttribute('aria-label', translate('voice.leaveSpotlightAria'));
    }
    if (spotlightBadgeEl) {
      setElementHidden(spotlightBadgeEl, !showSpotlightBadge, {
        doc: spotlightBadgeEl.ownerDocument ?? null,
        candidates: spotlightLeaveFocusCandidates,
        fallback: spotlightLeaveFocusFallback,
      });
      if (hasBroadcast) {
        spotlightBadgeEl.dataset.mode = broadcastMode;
        delete spotlightBadgeEl.dataset.zoneId;
      } else if (!zone && spotlightZone) {
        spotlightBadgeEl.dataset.zoneId = spotlightZone.id;
        delete spotlightBadgeEl.dataset.mode;
      } else {
        delete spotlightBadgeEl.dataset.zoneId;
        delete spotlightBadgeEl.dataset.mode;
      }
    }
    if (spotlightLabelEl) {
      spotlightLabelEl.textContent = hasBroadcast
        ? translate(
            broadcastMode === 'megaphone'
              ? 'voice.megaphoneActiveBadge'
              : 'voice.spotlightActiveBadge',
          )
        : !zone && spotlightZone
          ? translate('voice.spotlightZoneBadge', { name: spotlightName })
          : '';
    }
    if (currentVoiceRangeHintEl) {
      currentVoiceRangeHintEl.textContent = zone
        ? translate('voice.rangeHintPrivate', { name: zoneName })
        : hasBroadcast
          ? translate(
              broadcastMode === 'megaphone'
                ? 'voice.rangeHintMegaphone'
                : 'voice.rangeHintGuestSpotlight',
            )
          : spotlightZone
            ? translate('voice.rangeHintSpotlight', { name: spotlightName })
            : translate('voice.rangeHint', {
                full: FULL_VOLUME_METRES,
                silent: SILENT_METRES,
              });
    }
    onRender?.(zone, spotlightZone);
  }

  function setVoiceRangeHintEl(el) {
    currentVoiceRangeHintEl = el ?? null;
    if (currentVoiceRangeHintEl) {
      render(activeZone, activeSpotlightZone);
    }
  }

  function setActiveZone(nextZone, nextSpotlightZone = null) {
    activeZone = nextZone ?? null;
    activeSpotlightZone = nextSpotlightZone ?? null;
    render(activeZone, activeSpotlightZone);
  }

  function sync(position, { announce = true } = {}) {
    const nextZone = position ? resolvePrivateVoiceZone(position, getZones()) : null;
    const nextSpotlightZone =
      !nextZone && position ? resolveSpotlightVoiceZone(position, getSpotlightZones()) : null;
    const prevZone = activeZone;
    const prevSpotlightZone = activeSpotlightZone;
    const changed = (nextZone?.id ?? null) !== (prevZone?.id ?? null);
    const spotlightChanged = (nextSpotlightZone?.id ?? null) !== (prevSpotlightZone?.id ?? null);
    activeZone = nextZone;
    activeSpotlightZone = nextSpotlightZone;
    if (changed || spotlightChanged || !hasRendered) {
      render(nextZone, nextSpotlightZone);
    }
    if (changed) {
      if (announce && announcer) {
        if (nextZone) {
          announcer.announcePolite(
            translate('voice.privateZoneEntered', { name: localize(nextZone).name }),
            { dedupeKey: 'private-zone', forceRepeat: true },
          );
        } else if (prevZone) {
          const prevName = localize(prevZone).name;
          announcer.announcePolite(
            prevName
              ? translate('voice.privateZoneLeft', { name: prevName })
              : translate('voice.privateZoneLeftGeneric'),
            { dedupeKey: 'private-zone', forceRepeat: true },
          );
        }
      }
      onZoneChange?.(nextZone, prevZone);
    }
    if (spotlightChanged) {
      if (announce && announcer) {
        if (nextSpotlightZone) {
          announcer.announcePolite(
            translate('voice.spotlightZoneEntered', { name: localize(nextSpotlightZone).name }),
            { dedupeKey: 'spotlight-zone', forceRepeat: true },
          );
        } else if (prevSpotlightZone) {
          const prevSpotlightName = localize(prevSpotlightZone).name;
          announcer.announcePolite(
            prevSpotlightName
              ? translate('voice.spotlightZoneLeft', { name: prevSpotlightName })
              : translate('voice.spotlightZoneLeftGeneric'),
            { dedupeKey: 'spotlight-zone', forceRepeat: true },
          );
        }
      }
      onSpotlightZoneChange?.(nextSpotlightZone, prevSpotlightZone);
    }
    return {
      zone: nextZone,
      changed,
      spotlightZone: nextSpotlightZone,
      spotlightChanged,
    };
  }

  function refreshLocale() {
    onRefreshLocale?.();
    render(activeZone, activeSpotlightZone);
  }

  function reset() {
    const hadSpotlight = Boolean(activeSpotlightZone || spotlightBadgeEl || spotlightLabelEl);
    onBeforeReset?.();
    activeZone = null;
    activeSpotlightZone = null;
    render(null, null);
    announcer?.resetKey?.('private-zone');
    if (hadSpotlight) {
      announcer?.resetKey?.('spotlight-zone');
    }
    onReset?.();
  }

  return {
    getActiveZone: () => activeZone,
    getActiveSpotlightZone: () => activeSpotlightZone,
    setActiveZone,
    setVoiceRangeHintEl,
    render: () => render(activeZone, activeSpotlightZone),
    sync,
    refreshLocale,
    reset,
  };
}
