import { resolvePrivateVoiceZone, resolveSpotlightVoiceZone } from '../shared/voice.js';
import { reconcileChildren } from './focus.js';
import {
  applyRosterFilterState,
  createRosterFilterState,
  syncRosterRowVoiceState,
} from './roster-perf.js';
import { createSearchFieldController } from './search-field.js';
import {
  bindVisitorControlHandlers,
  createVisitorActionRows,
  createVisitorBadges,
  createVisitorVolumeRow,
  syncHostBadge,
  syncRoleBadge,
  updateVisitorRowPresence,
  updateVisitorRowRange,
  updateVisitorRowVoice,
} from './visitor-card.js';
import {
  classifyRosterVoiceGroups,
  computePeerVoiceRange,
  DEFAULT_PRIVATE_VOICE_ZONES,
  DEFAULT_SPOTLIGHT_VOICE_ZONES,
} from './voice-range.js';

export function createHudRosterUiController({
  doc = document,
  rosterEl,
  rosterSearchInput,
  rosterSearchClear,
  rosterEmpty,
  rosterSoloEmpty,
  getSelf,
  getOthers,
  blockedPeers,
  getVoice,
  getWayfinding,
  getMicState,
  t,
  getRosterLocaleKey,
  presenceLabelFor,
  districtOf,
  localizeRegion,
  areaFor,
  createVoiceIcon,
  createVoiceIconGroup,
  isPlayerRoomHost,
  isPlayerRoomCoHost = null,
  isPlayerSpotlighted = null,
  getSpotlightSpeakerIds = null,
  isHostInCustomRoom,
  isModeratorInCustomRoom = null,
  getCoHostCount = null,
  getSpotlightCount = null,
  focusWorld,
  clearInput,
  announcer,
  onOpenDistrictMap,
  onUpdatePresenceHandBadge,
  onRenderChatScope,
  onRenderMicStatus,
  onSyncActiveSpeakerHud,
  onSyncOpenVisitorCard,
  locateVisitor,
  toggleFollowVisitor,
  requestFollowInvite = null,
  getFollowInviteCooldownRemaining = null,
  requestTeleport,
  startDirectMessage,
  requestRing,
  syncVisitorMute,
  setPeerBlocked,
  requestHostMutePeer,
  requestHostSetSpotlight = null,
  requestHostLowerHand,
  requestHostSetCoHost = null,
  requestHostTransfer,
  requestHostKickPeer,
  requestHostBanPeer = null,
}) {
  const rosterRows = new Map();
  const rosterFilterState = createRosterFilterState();
  let rosterQuery = '';
  let activeVoiceRangeSnapshot = null;
  let lastRosterLocale = null;

  const rosterSelfList = doc.createElement('ul');
  rosterSelfList.className = 'roster-list roster-self-list';
  rosterSelfList.hidden = true;

  const rosterRaisedGroup = doc.createElement('div');
  rosterRaisedGroup.className = 'roster-group';
  rosterRaisedGroup.dataset.rosterGroup = 'raised-hands';
  rosterRaisedGroup.hidden = true;

  const rosterRaisedHeading = doc.createElement('h2');
  rosterRaisedHeading.id = 'roster-group-raised-hands';
  rosterRaisedHeading.className = 'roster-group-header';
  rosterRaisedHeading.dataset.rosterGroup = 'raised-hands';

  const rosterRaisedList = doc.createElement('ul');
  rosterRaisedList.className = 'roster-list';
  rosterRaisedList.setAttribute('aria-labelledby', rosterRaisedHeading.id);
  rosterRaisedGroup.append(rosterRaisedHeading, rosterRaisedList);

  const rosterInRangeGroup = doc.createElement('div');
  rosterInRangeGroup.className = 'roster-group';
  rosterInRangeGroup.dataset.rosterGroup = 'in-range';
  rosterInRangeGroup.hidden = true;

  const rosterInRangeHeading = doc.createElement('h2');
  rosterInRangeHeading.id = 'roster-group-in-range';
  rosterInRangeHeading.className = 'roster-group-header';
  rosterInRangeHeading.dataset.rosterGroup = 'in-range';

  const rosterInRangeList = doc.createElement('ul');
  rosterInRangeList.className = 'roster-list';
  rosterInRangeList.setAttribute('aria-labelledby', rosterInRangeHeading.id);
  rosterInRangeGroup.append(rosterInRangeHeading, rosterInRangeList);

  const rosterOutOfRangeGroup = doc.createElement('div');
  rosterOutOfRangeGroup.className = 'roster-group';
  rosterOutOfRangeGroup.dataset.rosterGroup = 'out-of-range';
  rosterOutOfRangeGroup.hidden = true;

  const rosterOutOfRangeHeading = doc.createElement('h2');
  rosterOutOfRangeHeading.id = 'roster-group-out-of-range';
  rosterOutOfRangeHeading.className = 'roster-group-header';
  rosterOutOfRangeHeading.dataset.rosterGroup = 'out-of-range';

  const rosterOutOfRangeList = doc.createElement('ul');
  rosterOutOfRangeList.className = 'roster-list';
  rosterOutOfRangeList.setAttribute('aria-labelledby', rosterOutOfRangeHeading.id);
  rosterOutOfRangeGroup.append(rosterOutOfRangeHeading, rosterOutOfRangeList);

  function updateRowPresence(row, player) {
    updateVisitorRowPresence(row, player, { presenceLabelFor, t });
  }

  function isPeerModerator(id) {
    return Boolean(isPlayerRoomHost?.(id) || isPlayerRoomCoHost?.(id));
  }

  function updateRowVoiceState(row, player) {
    return syncRosterRowVoiceState({
      row,
      player,
      self: getSelf(),
      blockedPeers,
      voice: getVoice(),
      t,
      spotlightSpeakerIds: getSpotlightSpeakerIds?.() ?? null,
      isPeerModerator,
    });
  }

  function updateRowRange(row, player, precomputedRange = undefined) {
    updateVisitorRowRange(row, player, {
      self: getSelf(),
      blockedPeers,
      voice: getVoice(),
      t,
      locale: getRosterLocaleKey(),
      precomputedRange,
      spotlightSpeakerIds: getSpotlightSpeakerIds?.() ?? null,
      isPeerModerator,
    });
  }

  function updateRowVoice(row, player) {
    updateVisitorRowVoice(row, player, {
      self: getSelf(),
      blockedPeers,
      voice: getVoice(),
      t,
      locale: getRosterLocaleKey(),
      activeVoiceRangeSnapshot,
      isPlayerRoomHost,
      isPlayerRoomCoHost,
      isPlayerSpotlighted,
      getSpotlightSpeakerIds,
      isHostInCustomRoom,
      isModeratorInCustomRoom,
      getCoHostCount,
      getSpotlightCount,
      isFollowing: (id) => Boolean(getWayfinding()?.isFollowing(id)),
      getFollowInviteCooldownRemaining,
      focusWorld,
    });
  }

  function updateRowArea(player, own = false, resolvedArea = undefined) {
    if (!player) return;
    const row = rosterRows.get(player.id);
    if (!row) return;
    const nextArea = resolvedArea ?? areaFor(player, own);
    if (row.areaEl.textContent !== nextArea) row.areaEl.textContent = nextArea;
  }

  function visitorRow(player, own) {
    const item = doc.createElement('li');
    item.dataset.id = player.id;
    item.dataset.playerId = player.id;
    if (own) item.dataset.own = 'true';

    const mainRow = doc.createElement('div');
    mainRow.className = 'roster-main';

    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'roster-btn target-min';
    const dot = doc.createElement('span');
    dot.className = 'roster-dot';
    dot.style.setProperty('--avatar-color', player.color);
    const info = doc.createElement('span');
    info.className = 'roster-info';
    const nameRow = doc.createElement('span');
    nameRow.className = 'roster-name-row';
    const nameEl = doc.createElement('span');
    nameEl.className = 'roster-name';
    nameEl.textContent = `${player.name}${own ? t('hud.youSuffix') : ''}`;
    const hostBadge = doc.createElement('span');
    hostBadge.className = 'roster-host-badge';
    syncHostBadge(hostBadge, false, t('roster.hostBadge'), t('roster.hostBadgeAria'));
    const coHostBadge = doc.createElement('span');
    coHostBadge.className = 'roster-cohost-badge';
    syncRoleBadge(
      coHostBadge,
      false,
      t('roster.coHostBadge'),
      t('roster.coHostBadgeAria'),
      'cohost-badge-text',
    );
    const presenceBadge = doc.createElement('span');
    presenceBadge.className = 'presence-badge';
    presenceBadge.hidden = true;
    nameRow.append(nameEl, hostBadge, coHostBadge, presenceBadge);

    let blockedBadge = null;
    if (!own) {
      blockedBadge = doc.createElement('span');
      blockedBadge.className = 'roster-blocked-badge';
      blockedBadge.textContent = t('roster.blockedBadge');
      blockedBadge.hidden = true;
      nameRow.append(blockedBadge);
    }
    const customStatusEl = doc.createElement('span');
    customStatusEl.className = 'roster-custom-status';
    customStatusEl.hidden = true;
    const areaEl = doc.createElement('span');
    areaEl.className = 'roster-district';
    areaEl.textContent = areaFor(player, own);
    info.append(nameRow, customStatusEl, areaEl);
    btn.append(dot, info);
    btn.addEventListener('click', () => {
      onOpenDistrictMap({
        focusVisitorId: own || blockedPeers.has(player.id) ? null : player.id,
      });
    });

    const { handBadge, handBadgeText, quietBadge, quietBadgeText, rangeBadge, voiceBadge } =
      createVisitorBadges(doc, {
        t,
        createVoiceIcon,
        createVoiceIconGroup,
        includeRange: !own,
        handRaised: Boolean(player.handRaised),
      });

    if (rangeBadge) {
      mainRow.append(btn, handBadge, quietBadge, rangeBadge, voiceBadge);
    } else {
      mainRow.append(btn, handBadge, quietBadge, voiceBadge);
    }
    item.append(mainRow);

    let socialActionsRow = null;
    let quietNote = null;
    let safetyActionsRow = null;
    let muteButton = null;
    let muteLabel = null;
    let blockButton = null;
    let hostActionsRow = null;
    let hostMuteButton = null;
    let hostSpotlightButton = null;
    let hostLowerHandButton = null;
    let hostCoHostButton = null;
    let hostTransferButton = null;
    let hostKickButton = null;
    let hostBanButton = null;
    let locateBtn = null;
    let followBtn = null;
    let inviteFollowBtn = null;
    let jumpBtn = null;
    let messageBtn = null;
    let ringBtn = null;
    let ringLabel = null;
    let volumeRow = null;
    let volumeSlider = null;
    let volumeValue = null;
    let volumeReset = null;
    if (!own) {
      const actionControls = createVisitorActionRows(doc, {
        t,
        createVoiceIcon,
        playerName: player.name,
      });
      ({
        socialActionsRow,
        quietNote,
        safetyActionsRow,
        muteButton,
        muteLabel,
        blockButton,
        hostActionsRow,
        hostMuteButton,
        hostSpotlightButton,
        hostLowerHandButton,
        hostCoHostButton,
        hostTransferButton,
        hostKickButton,
        hostBanButton,
        locateBtn,
        followBtn,
        inviteFollowBtn,
        jumpBtn,
        messageBtn,
        ringBtn,
        ringLabel,
      } = actionControls);
      item.append(actionControls.actions);

      ({ volumeRow, volumeSlider, volumeValue, volumeReset } = createVisitorVolumeRow(doc, {
        t,
        createVoiceIcon,
        playerName: player.name,
      }));
      item.append(volumeRow);
    }
    const row = {
      item,
      dot,
      nameEl,
      hostBadge,
      coHostBadge,
      presenceBadge,
      customStatusEl,
      areaEl,
      voiceBadge,
      rangeBadge,
      handBadge,
      handBadgeText,
      quietBadge,
      quietBadgeText,
      blockedBadge,
      socialActionsRow,
      quietNote,
      safetyActionsRow,
      muteButton,
      muteLabel,
      blockButton,
      hostActionsRow,
      hostMuteButton,
      hostSpotlightButton,
      hostLowerHandButton,
      hostCoHostButton,
      hostTransferButton,
      hostKickButton,
      hostBanButton,
      locateBtn,
      followBtn,
      inviteFollowBtn,
      jumpBtn,
      messageBtn,
      ringBtn,
      ringLabel,
      volumeRow,
      volumeSlider,
      volumeValue,
      volumeReset,
    };
    if (!own) {
      bindVisitorControlHandlers(row, {
        getPeerId: () => player.id,
        others: getOthers(),
        blockedPeers,
        getVoice,
        isFollowing: (id) => Boolean(getWayfinding()?.isFollowing(id)),
        locateVisitor,
        toggleFollowVisitor,
        requestFollowInvite,
        requestTeleport,
        startDirectMessage,
        requestRing,
        syncVisitorMute,
        setPeerBlocked,
        syncVisitorVolume: (id) => {
          const peer = getOthers().get(id) ?? player;
          if (!peer) return;
          updateRowVoice(row, peer);
          onSyncOpenVisitorCard(id);
        },
        requestHostMutePeer,
        requestHostSetSpotlight,
        requestHostLowerHand,
        requestHostSetCoHost,
        requestHostTransfer,
        requestHostKickPeer,
        requestHostBanPeer,
        isPlayerRoomCoHost,
        isPlayerSpotlighted,
        onBeforeJump: () => {
          if (rosterEl.closest('details')) rosterEl.closest('details').open = false;
        },
        translate: t,
        announcer,
      });
    }
    updateRowVoice(row, player);
    updateRowPresence(row, player);
    return row;
  }

  function clearContainers() {
    rosterSelfList.replaceChildren();
    rosterRaisedList.replaceChildren();
    rosterInRangeList.replaceChildren();
    rosterOutOfRangeList.replaceChildren();
    rosterSelfList.hidden = true;
    rosterRaisedGroup.hidden = true;
    rosterInRangeGroup.hidden = true;
    rosterOutOfRangeGroup.hidden = true;
    rosterEl.replaceChildren();
    onUpdatePresenceHandBadge();
  }

  function syncRosterGroups({ rangeByPeer = null } = {}) {
    const self = getSelf();
    const others = getOthers();
    const activeEl = doc.activeElement;
    const hadFocusInRoster = Boolean(activeEl && rosterEl.contains(activeEl));

    const selfRow = self ? rosterRows.get(self.id) : null;
    const { raisedHands, inRange, outOfRange } = classifyRosterVoiceGroups(self, others, {
      blockedPeers,
      rangeByPeer,
      quantizeMetres: true,
      spotlightSpeakerIds: getSpotlightSpeakerIds?.() ?? null,
      isPeerModerator,
    });

    const selfItems = selfRow ? [selfRow.item] : [];
    const raisedItems = [];
    let visibleRaised = 0;
    for (const entry of raisedHands) {
      const row = rosterRows.get(entry.player.id);
      if (row) {
        raisedItems.push(row.item);
        if (!row.item.hidden) visibleRaised += 1;
      }
    }
    const inRangeItems = [];
    let visibleInRange = 0;
    for (const entry of inRange) {
      const row = rosterRows.get(entry.player.id);
      if (row) {
        inRangeItems.push(row.item);
        if (!row.item.hidden) visibleInRange += 1;
      }
    }
    const outOfRangeItems = [];
    let visibleOutOfRange = 0;
    for (const entry of outOfRange) {
      const row = rosterRows.get(entry.player.id);
      if (row) {
        outOfRangeItems.push(row.item);
        if (!row.item.hidden) visibleOutOfRange += 1;
      }
    }

    const selfHidden = !selfRow || selfRow.item.hidden;
    if (rosterSelfList.hidden !== selfHidden) {
      rosterSelfList.hidden = selfHidden;
    }

    const raisedHidden = visibleRaised === 0;
    if (rosterRaisedGroup.hidden !== raisedHidden) {
      rosterRaisedGroup.hidden = raisedHidden;
    }
    const raisedText = t('roster.raisedHandsHeading', { count: visibleRaised });
    if (rosterRaisedHeading.textContent !== raisedText) {
      rosterRaisedHeading.textContent = raisedText;
    }

    const inRangeHidden = visibleInRange === 0;
    if (rosterInRangeGroup.hidden !== inRangeHidden) {
      rosterInRangeGroup.hidden = inRangeHidden;
    }
    const inRangeText = t('roster.inVoiceRangeHeading', { count: visibleInRange });
    if (rosterInRangeHeading.textContent !== inRangeText) {
      rosterInRangeHeading.textContent = inRangeText;
    }
    const outOfRangeHidden = visibleOutOfRange === 0;
    if (rosterOutOfRangeGroup.hidden !== outOfRangeHidden) {
      rosterOutOfRangeGroup.hidden = outOfRangeHidden;
    }
    const outOfRangeText = t('roster.outOfRangeHeading', { count: visibleOutOfRange });
    if (rosterOutOfRangeHeading.textContent !== outOfRangeText) {
      rosterOutOfRangeHeading.textContent = outOfRangeText;
    }

    reconcileChildren(rosterSelfList, selfItems, doc);
    reconcileChildren(rosterRaisedList, raisedItems, doc);
    reconcileChildren(rosterInRangeList, inRangeItems, doc);
    reconcileChildren(rosterOutOfRangeList, outOfRangeItems, doc);

    const desired = [];
    if (selfItems.length > 0) desired.push(rosterSelfList);
    if (raisedItems.length > 0) desired.push(rosterRaisedGroup);
    if (inRangeItems.length > 0) desired.push(rosterInRangeGroup);
    if (outOfRangeItems.length > 0) desired.push(rosterOutOfRangeGroup);

    reconcileChildren(rosterEl, desired, doc);

    if (
      hadFocusInRoster &&
      activeEl &&
      rosterEl.contains(activeEl) &&
      doc.activeElement !== activeEl &&
      typeof activeEl.focus === 'function'
    ) {
      activeEl.focus({ preventScroll: true });
    }
  }

  function applyRosterFilter() {
    return applyRosterFilterState({
      state: rosterFilterState,
      query: rosterQuery,
      rosterRows,
      self: getSelf(),
      others: getOthers(),
      districtOf,
      localizeRegion,
      rosterSearchClear,
      rosterEmpty,
      rosterSoloEmpty,
      onFilterChanged: activeVoiceRangeSnapshot ? null : syncRosterGroups,
    });
  }

  const rosterSearchController = createSearchFieldController({
    input: rosterSearchInput,
    clearBtn: rosterSearchClear,
    announcer,
    dedupeKey: 'roster-search',
    onFocus: clearInput,
    onQueryChange: (nextValue) => {
      rosterQuery = nextValue;
      return applyRosterFilter();
    },
    formatStatus: ({ count, cleared }) => {
      if (cleared) {
        return count === 1
          ? t('roster.searchClearedSingular')
          : t('roster.searchClearedPlural', { count });
      }
      if (count === 0) return t('roster.noMatches');
      return count === 1
        ? t('roster.searchResultsSingular')
        : t('roster.searchResultsPlural', { count });
    },
  });

  function clearSearch() {
    rosterSearchController.clear({ focusInput: false, announce: false });
  }

  function syncRosterVoiceRangeSnapshot({ onPeer, afterPeers, afterGroups, afterChatScope } = {}) {
    const self = getSelf();
    const others = getOthers();
    const rangeByPeer = new Map();
    let inRangeCount = 0;
    let nearbyChatCount = 0;
    const selfZone =
      self && others.size > 0 ? resolvePrivateVoiceZone(self, DEFAULT_PRIVATE_VOICE_ZONES) : null;
    const selfSpotlight =
      self && others.size > 0
        ? resolveSpotlightVoiceZone(self, DEFAULT_SPOTLIGHT_VOICE_ZONES)
        : null;
    const spotlightSpeakerIds = getSpotlightSpeakerIds?.() ?? null;
    const rangeOpts = { selfZone, selfSpotlight, spotlightSpeakerIds, isPeerModerator };
    activeVoiceRangeSnapshot = rangeByPeer;
    try {
      for (const player of others.values()) {
        const range = computePeerVoiceRange(self, player, rangeOpts);
        rangeByPeer.set(player.id, range);
        if ((range.outboundInRange ?? range.inRange) && !blockedPeers.has(player.id)) {
          inRangeCount += 1;
          if (!player.quietMode) nearbyChatCount += 1;
        }
        onPeer?.(player, range);
      }
      afterPeers?.();
      applyRosterFilter();
    } finally {
      activeVoiceRangeSnapshot = null;
    }
    syncRosterGroups({ rangeByPeer });
    afterGroups?.();
    onRenderChatScope({ nearbyCount: nearbyChatCount });
    afterChatScope?.();
    const micState = getMicState();
    if (micState === 'on' || micState === 'standby') {
      onRenderMicStatus({ announce: false, inRangeCount });
    }
    onSyncActiveSpeakerHud({ rangeByPeer });
  }

  function refreshAreas({ onPeerRange } = {}) {
    const self = getSelf();
    if (self) updateRowArea(self, true);
    syncRosterVoiceRangeSnapshot({
      onPeer(player, range) {
        updateRowArea(player, false);
        const row = rosterRows.get(player.id);
        if (row) updateRowRange(row, player, range);
        onPeerRange?.(player, range);
      },
    });
  }

  function syncPresence({
    refreshExisting = false,
    onAfterPeers,
    onAfterGroups,
    onAfterChatScope,
  } = {}) {
    const self = getSelf();
    const others = getOthers();
    if (!self) return;
    const rosterLocaleKey = getRosterLocaleKey();
    const refreshStaticLabels = lastRosterLocale !== null && lastRosterLocale !== rosterLocaleKey;
    const shouldRefreshRows = refreshStaticLabels || refreshExisting;
    lastRosterLocale = rosterLocaleKey;

    const activeIds = new Set([self.id, ...others.keys()]);
    for (const [id, row] of rosterRows) {
      if (!activeIds.has(id)) {
        row.item.remove();
        rosterRows.delete(id);
      }
    }

    let selfRow = rosterRows.get(self.id);
    if (!selfRow) {
      selfRow = visitorRow(self, true);
      rosterRows.set(self.id, selfRow);
    } else if (shouldRefreshRows) {
      selfRow.nameEl.textContent = `${self.name}${t('hud.youSuffix')}`;
      if (selfRow.dot && self.color) {
        selfRow.dot.style.setProperty('--avatar-color', self.color);
      }
      updateRowArea(self, true);
      updateRowVoice(selfRow, self);
      updateRowPresence(selfRow, self);
    }

    syncRosterVoiceRangeSnapshot({
      onPeer(player, range) {
        let row = rosterRows.get(player.id);
        if (!row) {
          row = visitorRow(player, false);
          rosterRows.set(player.id, row);
        } else if (shouldRefreshRows) {
          row.nameEl.textContent = player.name;
          if (row.dot && player.color) {
            row.dot.style.setProperty('--avatar-color', player.color);
          }
          updateRowArea(player, false);
          updateRowVoice(row, player);
          updateRowPresence(row, player);
          updateRowRange(row, player, range);
        }
      },
      afterPeers() {
        if (shouldRefreshRows) onAfterPeers?.();
      },
      afterGroups: onAfterGroups,
      afterChatScope: onAfterChatScope,
    });
  }

  function updatePeerVoice(id, player) {
    const row = rosterRows.get(id);
    if (row && player) updateRowVoice(row, player);
  }

  function updatePeerPresence(id, player) {
    const row = rosterRows.get(id);
    if (row && player) updateRowPresence(row, player);
  }

  function updateAllVoices() {
    const self = getSelf();
    const others = getOthers();
    if (self) {
      const selfRow = rosterRows.get(self.id);
      if (selfRow) updateRowVoice(selfRow, self);
    }
    for (const [id, row] of rosterRows) {
      if (self && id === self.id) continue;
      const peer = others.get(id);
      if (peer) updateRowVoice(row, peer);
    }
  }

  function reset() {
    rosterRows.clear();
    clearContainers();
    clearSearch();
    lastRosterLocale = null;
  }

  return {
    rosterRows,
    updateRowPresence,
    updateRowVoiceState,
    updateRowRange,
    updateRowVoice,
    updateRowArea,
    updatePeerVoice,
    updatePeerPresence,
    updateAllVoices,
    clearContainers,
    syncGroups: syncRosterGroups,
    applyFilter: applyRosterFilter,
    clearSearch,
    syncVoiceRangeSnapshot: syncRosterVoiceRangeSnapshot,
    refreshAreas,
    syncPresence,
    reset,
  };
}
