import {
  CHAT_PIN_LIMIT,
  CHAT_SNIPPET_MAX_LENGTH,
  computeReactionPan,
  EMOTE_PICKER_REACTIONS,
  getChatReactionLabelKey,
  getNamedEmoteForEmoji,
  isValidChatReactionEmoji,
  truncateChatSnippet,
} from '../shared/chat-reactions.js';
import {
  buildInviteUrl,
  buildLandmarkUrl,
  findNearestSpot,
  stripInviteParams,
} from '../shared/invite.js';
import {
  alebrijes,
  benches,
  canStand,
  events,
  floorAt,
  moveFloor,
  npcs,
  RUN_SPEED,
  regionAt,
  resolveSlidingStep,
  spots,
  transit,
  WALK_SPEED,
  walks,
} from '../shared/navigation.js';
import { quantizeMoveCoord } from '../shared/navigation-shared.js';
import {
  CUSTOM_STATUS_PRESETS,
  computeStatusExpiresAt,
  formatStatusRemaining,
  isStatusExpired,
  isValidPresenceStatus,
  normalizeCustomStatusEmoji,
  normalizeCustomStatusText,
  normalizePresenceStatus,
  normalizeStatusExpiresAt,
  projectVisitorAvailability,
  resolveEffectivePresence,
} from '../shared/presence.js';
import { DEFAULT_ROOM_ID, isAutoOverflowRoom, isOverflowRoomId } from '../shared/rooms.js';
import {
  FULL_VOLUME_METRES,
  resolvePrivateVoiceZone,
  resolveSpotlightVoiceZone,
  SILENT_METRES,
} from '../shared/voice.js';
import { createActiveSpeakerHudController } from './active-speaker-hud.js';
import { formatToastAnnouncement } from './announcer.js';
import { syncToggleButton } from './audio-check-ui.js';
import {
  CAMERA_ZOOM_BUTTON_DELTA_Y,
  clampPhotoFov,
  loadCameraSettings,
  MAX_CAMERA_ZOOM_DISTANCE,
  PHOTO_FOV_DEFAULT,
  pinchSpanDeltaToZoomDeltaY,
  saveCameraSettings,
} from './camera-settings.js';
import { resolveChatBubbleTarget } from './chat-bubble.js';
import {
  createChatChannelStore,
  createChatTabsController,
  formatUnreadBadgeCount,
} from './chat-channels.js';
import {
  applyMentionSelection,
  buildMentionNames,
  CHAT_MAX_LENGTH,
  CHAT_SCROLL_BOTTOM_THRESHOLD,
  filterMentionCandidates,
  findAdjacentChatLineControl,
  findFocusableChatLineControl,
  findMentionQuery,
  formatTypingIndicator,
  insertEmojiAtCursor,
  isChatNearBottom,
  populateChatLine,
  refreshChatLogLocale,
  renderChatHistoryFragment,
  renderMentionSuggestions,
  resolveChatLandmarkWarp,
  shouldAutoScrollChat,
  syncChatLineReactions,
  tokenizeChatText,
  updateMentionActiveOption,
} from './chat-format.js';
import {
  countVoiceRangePeers,
  createChatScopeRenderState,
  syncChatScopeControls,
} from './chat-scope.js';
import { createRttProbe } from './connection-quality.js';
import { formatCooldownClock } from './cooldown-clock.js';
import { createDeferredLoader, showDeferredLoadError } from './deferred-loader.js';
import { setFieldErrorState } from './field-error.js';
import {
  createBackgroundInertController,
  findAdjacentEntry,
  focusElement,
  getFocusableWithin,
  preserveFocusAcrossUpdate,
  restoreFocusBeforeHide,
  setElementDisabled,
  setElementHidden,
  wireFocusTrap,
} from './focus.js';
import {
  applyVoiceStateUpdate,
  createHudOverlayManager,
  createPhotoModeController,
  createPresenceAlertQueue,
  createSettingsTabsController,
  createShortcutDispatcher,
  createSoloBannerController,
  isEditableTarget,
  releaseHudFocusOnClick,
  syncLazyOverlayTriggers,
  syncNavZoomButtons,
} from './hud-controls.js';
import { createHudToastController } from './hud-toasts.js';
import {
  getLocale,
  hasDistrictKoData,
  hasLocaleData,
  hasLocaleMessages,
  hasNpcDialogue,
  loadDistrictKo,
  loadLocaleData,
  loadNpcDialogue,
  localizeAlebrije,
  localizeBench,
  localizeCableCar,
  localizeEvent,
  localizeNpc,
  localizeRegion,
  localizeSpot,
  localizeStation,
  localizeTrolley,
  t,
} from './i18n-core.js';
import { rankCandidates, resolveSelectedAction } from './interactions.js';
import { districtOf, loadProgress, saveProgress } from './journal.js';
import { buildLangNodes, renderTextWithLang, segmentText } from './lang.js';
import { createSingleFlightLoader } from './lazy-loader.js';
import { createLookController } from './look.js';
import { buildMapGeometry, renderBaseMapPaths } from './map-geometry.js';
import { buildPromptRenderKey } from './minimap.js';
import { executeTickStep } from './motion.js';
import {
  applySinglePeerPresenceUpdate,
  createAfkTracker,
  PRESENCE_ANNOUNCE_DEDUPE_KEY,
  syncPresenceSummary,
} from './presence.js';
import { createReconnectController } from './reconnect.js';
import { closeRoomSocketGracefully, openRoomWebSocket } from './room-occupancy.js';
import { createRoomTopicNoticeController } from './room-topic-notice.js';
import { createSearchFieldController } from './search-field.js';
import {
  loadSavedRooms,
  loadSessionPreferences,
  recordRecentRoomVisit,
  removeSavedRoomFromStorage,
  saveSessionPreferences,
  toggleFavoriteRoomInStorage,
} from './session-preferences.js';
import {
  canUseCharacterShortcuts as canUseCharacterShortcutsForContext,
  hasShortcutModifier,
  isQuickJumpShortcut,
} from './shortcuts.js';
import {
  isCandleShrine,
  playFeedbackAudio,
  resolveSpotDiscoveryFeedback,
  resolveSpotInteractionFeedback,
  resolveStreetEventFeedback,
} from './spot-feedback.js';
import { createVoiceIcon, createVoiceIconGroup } from './voice-badge.js';
import {
  countVisitorsInVoiceRange,
  DEFAULT_PRIVATE_VOICE_ZONES,
  DEFAULT_SPOTLIGHT_VOICE_ZONES,
} from './voice-range.js';
import { createVoiceZoneShellController } from './voice-zone-shell.js';

export { createVoiceZoneShellController };

export function dispatchMeetingActionPacket({
  type,
  spotId,
  payload,
  allowWhenLocked = false,
  isLockedByOther = false,
  socket = null,
  openReadyState = typeof WebSocket !== 'undefined' ? WebSocket.OPEN : 1,
  offlineTitleKey = null,
  offlineDedupeKey = null,
  showToast = null,
  announcer = null,
  t: translate = t,
} = {}) {
  if (!spotId || !payload?.action) return false;
  if (!allowWhenLocked && isLockedByOther) return false;
  if (socket?.readyState === openReadyState) {
    socket.send(JSON.stringify({ type, spotId, ...payload }));
    return true;
  }
  if (offlineTitleKey) {
    const detail = translate('meeting.offlineDetail');
    showToast?.(translate(offlineTitleKey), detail, { announce: false });
    announcer?.announcePolite?.(detail, {
      dedupeKey: offlineDedupeKey ?? `meeting-offline-${type}`,
      forceRepeat: true,
    });
  }
  return false;
}

export function createMeetingPacketBuffer({ maxPacketsPerSpot = 24 } = {}) {
  let welcomeSnapshot = null;
  const queuedPackets = [];

  function setWelcomeSnapshot(snapshot, receivedAt = Date.now()) {
    welcomeSnapshot = snapshot
      ? {
          meetingPresenters: snapshot.meetingPresenters ?? null,
          meetingZoneLocks: snapshot.meetingZoneLocks ?? null,
          meetingPolls: snapshot.meetingPolls ?? null,
          meetingTimers: snapshot.meetingTimers ?? null,
          meetingNotes: snapshot.meetingNotes ?? null,
          meetingWhiteboards: snapshot.meetingWhiteboards ?? null,
          meetingScreens: snapshot.meetingScreens ?? null,
          serverNow: snapshot.serverNow ?? null,
          receivedAt,
        }
      : null;
    queuedPackets.length = 0;
  }

  function enqueue(packet, { receivedAt = Date.now(), allowFeedback = false } = {}) {
    if (!packet || typeof packet !== 'object') return false;
    const spotId =
      typeof packet.spotId === 'string' && packet.spotId ? packet.spotId : '__unknown__';
    if (packet.type === 'meeting_notes' || packet.type === 'meeting_pointer') {
      for (let i = queuedPackets.length - 1; i >= 0; i -= 1) {
        if (queuedPackets[i].spotId === spotId && queuedPackets[i].packet?.type === packet.type) {
          queuedPackets.splice(i, 1);
        }
      }
    } else if (packet.type === 'meeting_whiteboard' && packet.action === 'sync') {
      const incomingRevision = Number.isInteger(packet.revision) ? packet.revision : null;
      const isMultiChunk = Number.isInteger(packet.chunkCount) && packet.chunkCount > 1;
      const incomingChunkIndex =
        isMultiChunk && Number.isInteger(packet.chunkIndex) ? packet.chunkIndex : null;
      if (incomingRevision !== null) {
        for (let i = 0; i < queuedPackets.length; i += 1) {
          const existing = queuedPackets[i];
          if (
            existing.spotId === spotId &&
            existing.packet?.type === 'meeting_whiteboard' &&
            existing.packet?.action === 'sync' &&
            Number.isInteger(existing.packet.revision) &&
            existing.packet.revision > incomingRevision
          ) {
            return false;
          }
        }
      }
      for (let i = queuedPackets.length - 1; i >= 0; i -= 1) {
        const existing = queuedPackets[i];
        if (existing.spotId !== spotId || existing.packet?.type !== 'meeting_whiteboard') continue;
        if (
          isMultiChunk &&
          existing.packet.action === 'sync' &&
          existing.packet.revision === incomingRevision &&
          existing.packet.chunkCount === packet.chunkCount &&
          existing.packet.chunkIndex !== incomingChunkIndex
        ) {
          continue;
        }
        queuedPackets.splice(i, 1);
      }
    }
    let spotCount = 0;
    let oldestIndex = -1;
    for (let i = 0; i < queuedPackets.length; i += 1) {
      if (queuedPackets[i].spotId === spotId) {
        if (oldestIndex === -1) oldestIndex = i;
        spotCount += 1;
      }
    }
    if (spotCount >= maxPacketsPerSpot && oldestIndex !== -1) {
      queuedPackets.splice(oldestIndex, 1);
    }
    queuedPackets.push({ spotId, packet, receivedAt, allowFeedback: Boolean(allowFeedback) });
    return true;
  }

  function getBufferedPresenterId(spotId) {
    if (!spotId) return null;
    for (let i = queuedPackets.length - 1; i >= 0; i -= 1) {
      const entry = queuedPackets[i];
      if (entry.packet?.type === 'meeting_presenter' && entry.spotId === spotId) {
        return typeof entry.packet.presenterId === 'string' && entry.packet.presenterId
          ? entry.packet.presenterId
          : null;
      }
    }
    const raw = welcomeSnapshot?.meetingPresenters?.[spotId];
    return typeof raw?.presenterId === 'string' && raw.presenterId ? raw.presenterId : null;
  }

  function clear() {
    welcomeSnapshot = null;
    queuedPackets.length = 0;
  }

  function drain() {
    const drained = {
      welcomeSnapshot,
      packets: queuedPackets.splice(0, queuedPackets.length),
    };
    welcomeSnapshot = null;
    return drained;
  }

  return {
    setWelcomeSnapshot,
    enqueue,
    getBufferedPresenterId,
    clear,
    drain,
    hasPending: () => Boolean(welcomeSnapshot || queuedPackets.length > 0),
    size: () => queuedPackets.length,
  };
}

function isElementVerticallyScrollable(el) {
  return Boolean(el && el.scrollHeight > el.clientHeight + 1);
}

function syncScrollableFocusability(
  el,
  doc = el?.ownerDocument ?? (typeof document !== 'undefined' ? document : null),
  { assumeBlurred = false } = {},
) {
  if (!el) return false;
  const overflowing = isElementVerticallyScrollable(el);
  if (overflowing) {
    if (el.getAttribute?.('tabindex') !== '0') {
      el.setAttribute?.('tabindex', '0');
    }
    return true;
  }
  if (!assumeBlurred && doc?.activeElement === el) {
    return false;
  }
  if (el.hasAttribute?.('tabindex')) {
    el.removeAttribute?.('tabindex');
  }
  return false;
}

export function observeScrollableFocusability(
  el,
  { doc, ResizeObserverCtor, requestAnimationFrameFn, cancelAnimationFrameFn } = {},
) {
  if (!el) {
    return { sync: () => false, isScrollable: () => false, disconnect: () => {} };
  }
  const targetDoc = doc ?? el.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
  const raf =
    requestAnimationFrameFn !== undefined
      ? requestAnimationFrameFn
      : typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame
        : null;
  const cancelRaf =
    cancelAnimationFrameFn !== undefined
      ? cancelAnimationFrameFn
      : typeof cancelAnimationFrame === 'function'
        ? cancelAnimationFrame
        : null;

  let scrollable = false;
  let pendingFrameId = null;
  let disconnected = false;

  const cancelPendingSync = () => {
    if (pendingFrameId !== null) {
      cancelRaf?.(pendingFrameId);
      pendingFrameId = null;
    }
  };

  const sync = () => {
    cancelPendingSync();
    scrollable = syncScrollableFocusability(el, targetDoc);
    return scrollable;
  };

  const scheduleSync = () => {
    if (disconnected) return;
    if (typeof raf !== 'function') {
      sync();
      return;
    }
    if (pendingFrameId !== null) return;
    let fired = false;
    const frameId = raf(() => {
      fired = true;
      pendingFrameId = null;
      if (!disconnected) {
        sync();
      }
    });
    if (!fired && !disconnected) {
      pendingFrameId = frameId;
    }
  };

  const onBlur = () => {
    cancelPendingSync();
    scrollable = syncScrollableFocusability(el, targetDoc, { assumeBlurred: true });
  };
  el.addEventListener?.('blur', onBlur);

  const RO =
    ResizeObserverCtor !== undefined
      ? ResizeObserverCtor
      : typeof ResizeObserver === 'function'
        ? ResizeObserver
        : null;
  const resizeObserver = RO ? new RO(() => scheduleSync()) : null;
  resizeObserver?.observe?.(el);
  if (resizeObserver?.observe && el.children) {
    for (const child of Array.from(el.children)) {
      if (child) {
        resizeObserver.observe(child);
      }
    }
  }

  sync();

  return {
    sync,
    isScrollable: () => scrollable,
    disconnect() {
      disconnected = true;
      cancelPendingSync();
      el.removeEventListener?.('blur', onBlur);
      resizeObserver?.disconnect?.();
    },
  };
}

export function shouldIgnoreWorldWheelTarget(
  target,
  {
    chatLog = null,
    chatMentionPopover = null,
    meetingSlideBody = null,
    meetingTimerBody = null,
    meetingPollBody = null,
    meetingBoardBody = null,
    hudStack = null,
    isHudStackScrollable = undefined,
  } = {},
) {
  if (!target || (typeof Node !== 'undefined' && !(target instanceof Node))) {
    return false;
  }
  if (chatLog?.contains?.(target) || chatMentionPopover?.contains?.(target)) {
    return true;
  }
  if (
    (meetingSlideBody && !meetingSlideBody.hidden && meetingSlideBody.contains?.(target)) ||
    (meetingTimerBody && !meetingTimerBody.hidden && meetingTimerBody.contains?.(target)) ||
    (meetingPollBody && !meetingPollBody.hidden && meetingPollBody.contains?.(target)) ||
    (meetingBoardBody && !meetingBoardBody.hidden && meetingBoardBody.contains?.(target))
  ) {
    return true;
  }
  if (hudStack?.contains?.(target)) {
    const hudStackScrollable =
      typeof isHudStackScrollable === 'function'
        ? Boolean(isHudStackScrollable())
        : typeof isHudStackScrollable === 'boolean'
          ? isHudStackScrollable
          : isElementVerticallyScrollable(hudStack);
    if (hudStackScrollable) {
      return true;
    }
  }
  return false;
}

export function syncRosterRowActionControls(
  row,
  {
    blocked = false,
    canLocate = false,
    canFollow = false,
    followingPeer = false,
    canJump = false,
    canMessage = false,
    canRing = false,
    volumeResetDisabled = false,
  } = {},
  { focusWorld = null, doc = null } = {},
) {
  if (!row) return;
  const rowDoc =
    doc ??
    row.item?.ownerDocument ??
    row.socialActionsRow?.ownerDocument ??
    row.volumeRow?.ownerDocument ??
    (typeof document !== 'undefined' ? document : null);

  const socialActionsHidden = Boolean(blocked);
  const muteHidden = Boolean(blocked);
  const locateHidden = !canLocate;
  const followHidden = !canLocate;
  const followDisabled = !canFollow && !followingPeer;
  const jumpHidden = Boolean(blocked);
  const jumpDisabled = !canJump;
  const messageHidden = Boolean(blocked);
  const messageDisabled = !canMessage;
  const ringHidden = Boolean(blocked);
  const ringDisabled = !canRing;
  const volumeRowHidden = Boolean(blocked);
  const resetDisabled = Boolean(volumeResetDisabled);

  // Enable or reveal controls first so they are focusable candidates before hiding/disabling siblings.
  if (row.socialActionsRow && !socialActionsHidden) {
    setElementHidden(row.socialActionsRow, false, { doc: rowDoc });
  }
  if (row.muteButton && !muteHidden) {
    setElementHidden(row.muteButton, false, { doc: rowDoc });
  }
  if (row.locateBtn && !locateHidden) {
    setElementHidden(row.locateBtn, false, { doc: rowDoc });
  }
  if (row.followBtn) {
    if (!followHidden) setElementHidden(row.followBtn, false, { doc: rowDoc });
    if (!followDisabled) setElementDisabled(row.followBtn, false, { doc: rowDoc });
  }
  if (row.jumpBtn) {
    if (!jumpHidden) setElementHidden(row.jumpBtn, false, { doc: rowDoc });
    if (!jumpDisabled) setElementDisabled(row.jumpBtn, false, { doc: rowDoc });
  }
  if (row.messageBtn) {
    if (!messageHidden) setElementHidden(row.messageBtn, false, { doc: rowDoc });
    if (!messageDisabled) setElementDisabled(row.messageBtn, false, { doc: rowDoc });
  }
  if (row.ringBtn) {
    if (!ringHidden) setElementHidden(row.ringBtn, false, { doc: rowDoc });
    if (!ringDisabled) setElementDisabled(row.ringBtn, false, { doc: rowDoc });
  }
  if (row.volumeRow && !volumeRowHidden) {
    setElementHidden(row.volumeRow, false, { doc: rowDoc });
  }
  if (row.volumeReset && !resetDisabled) {
    setElementDisabled(row.volumeReset, false, { doc: rowDoc });
  }

  // Hide or disable controls with explicit candidate chains so focus never drops to document.body.
  const peerCandidates = [
    row.locateBtn,
    row.followBtn,
    row.jumpBtn,
    row.messageBtn,
    row.ringBtn,
    row.muteButton,
    row.blockButton,
    row.closeBtn,
  ];
  const containerCandidates = [row.muteButton, row.blockButton, row.closeBtn];

  if (row.muteButton && muteHidden) {
    setElementHidden(row.muteButton, true, {
      doc: rowDoc,
      candidates: [row.blockButton, row.closeBtn],
      fallback: focusWorld,
    });
  }
  if (row.socialActionsRow && socialActionsHidden) {
    setElementHidden(row.socialActionsRow, true, {
      doc: rowDoc,
      candidates: containerCandidates,
      fallback: focusWorld,
    });
  }
  if (row.locateBtn && locateHidden) {
    setElementHidden(row.locateBtn, true, {
      doc: rowDoc,
      candidates: peerCandidates,
      fallback: focusWorld,
    });
  }
  if (row.followBtn) {
    if (followHidden) {
      setElementHidden(row.followBtn, true, {
        doc: rowDoc,
        candidates: peerCandidates,
        fallback: focusWorld,
      });
    }
    if (followDisabled) {
      setElementDisabled(row.followBtn, true, {
        doc: rowDoc,
        candidates: peerCandidates,
        fallback: focusWorld,
      });
    }
  }
  if (row.jumpBtn) {
    if (jumpHidden) {
      setElementHidden(row.jumpBtn, true, {
        doc: rowDoc,
        candidates: peerCandidates,
        fallback: focusWorld,
      });
    }
    if (jumpDisabled) {
      setElementDisabled(row.jumpBtn, true, {
        doc: rowDoc,
        candidates: peerCandidates,
        fallback: focusWorld,
      });
    }
  }
  if (row.messageBtn) {
    if (messageHidden) {
      setElementHidden(row.messageBtn, true, {
        doc: rowDoc,
        candidates: peerCandidates,
        fallback: focusWorld,
      });
    }
    if (messageDisabled) {
      setElementDisabled(row.messageBtn, true, {
        doc: rowDoc,
        candidates: peerCandidates,
        fallback: focusWorld,
      });
    }
  }
  if (row.ringBtn) {
    if (ringHidden) {
      setElementHidden(row.ringBtn, true, {
        doc: rowDoc,
        candidates: peerCandidates,
        fallback: focusWorld,
      });
    }
    if (ringDisabled) {
      setElementDisabled(row.ringBtn, true, {
        doc: rowDoc,
        candidates: peerCandidates,
        fallback: focusWorld,
      });
    }
  }
  if (row.volumeRow && volumeRowHidden) {
    setElementHidden(row.volumeRow, true, {
      doc: rowDoc,
      candidates: containerCandidates,
      fallback: focusWorld,
    });
  }
  if (row.volumeReset && resetDisabled) {
    setElementDisabled(row.volumeReset, true, {
      doc: rowDoc,
      candidates: [row.volumeSlider, row.muteButton, row.blockButton, row.closeBtn],
      fallback: focusWorld,
    });
  }
}

export function syncPhotoCaptureControls(
  {
    photoShutter = null,
    photoCopy = null,
    photoTimerToggle = null,
    photoToolsToggle = null,
    photoExit = null,
  } = {},
  { captureBlocked = false, countdownRunning = false } = {},
  { focusWorld = null, doc = null } = {},
) {
  const controlDoc =
    doc ??
    photoShutter?.ownerDocument ??
    photoCopy?.ownerDocument ??
    (typeof document !== 'undefined' ? document : null);
  const shutterDisabled = Boolean(captureBlocked);
  const copyDisabled = Boolean(captureBlocked || countdownRunning);

  if (photoShutter && !shutterDisabled) {
    setElementDisabled(photoShutter, false, { doc: controlDoc });
  }
  if (photoCopy && !copyDisabled) {
    setElementDisabled(photoCopy, false, { doc: controlDoc });
  }
  if (photoShutter && shutterDisabled) {
    setElementDisabled(photoShutter, true, {
      doc: controlDoc,
      candidates: [photoTimerToggle, photoToolsToggle, photoExit],
      fallback: focusWorld,
    });
  }
  if (photoCopy && copyDisabled) {
    setElementDisabled(photoCopy, true, {
      doc: controlDoc,
      candidates: [photoShutter, photoTimerToggle, photoExit],
      fallback: focusWorld,
    });
  }
}
const defaultScheduleChatLiveFrame = (fn) => {
  if (typeof requestAnimationFrame === 'function') {
    return requestAnimationFrame(fn);
  }
  return setTimeout(fn, 0);
};

const defaultCancelChatLiveFrame = (id) => {
  if (typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(id);
    return;
  }
  clearTimeout(id);
};

export function createChatLogLiveRegionController(
  element,
  {
    scheduleFrame = defaultScheduleChatLiveFrame,
    cancelFrame = defaultCancelChatLiveFrame,
    liveMode = 'polite',
  } = {},
) {
  let restoreFrameId = null;

  function cancelPendingRestore() {
    if (restoreFrameId !== null) {
      cancelFrame(restoreFrameId);
      restoreFrameId = null;
    }
  }

  function restoreNow() {
    cancelPendingRestore();
    if (!element) return;
    element.setAttribute?.('aria-live', liveMode);
    element.removeAttribute?.('aria-busy');
  }

  function runSilentUpdate(mutate) {
    if (!element) {
      return typeof mutate === 'function' ? mutate() : undefined;
    }
    cancelPendingRestore();
    element.setAttribute?.('aria-live', 'off');
    element.setAttribute?.('aria-busy', 'true');
    try {
      return typeof mutate === 'function' ? mutate() : undefined;
    } finally {
      cancelPendingRestore();
      restoreFrameId = scheduleFrame(() => {
        restoreFrameId = null;
        element.setAttribute?.('aria-live', liveMode);
        element.removeAttribute?.('aria-busy');
      });
    }
  }

  function destroy() {
    restoreNow();
  }

  return {
    runSilentUpdate,
    restoreNow,
    destroy,
  };
}

export function createHudSession(bridge) {
  const {
    get,
    applyStaticLocale,
    bindLocaleButton,
    copyTextToClipboard,
    formatViewportString,
    canvas,
    arrival,
    hud,
    arrivalControls,
    motionButton,
    visitorName,
    visitorNameError,
    entryButton,
    entryStatus,
    arrivalAudioCheck,
    coarsePointer,
    announcer,
    motion,
    cocoAudio,
    AUDIO_STORAGE_KEYS,
    MIC_RECOVERY_GUIDES,
    getLocalStorage,
    readStorage,
    writeStorage,
    formatRoomName,
    syncRoomUrl,
    findNextOpenOverflowRoom,
    renderRoomOccupancy,
    fetchRoomOccupancy,
    startOccupancyPolling,
    stopOccupancyPolling,
    setEntryStatus,
    updateInvitePreview,
    renderMicLevel,
    renderMicTestUI,
    renderSpeakerStatus,
    renderArrivalJoinMuteUI,
    applyOutputDevice,
    refreshAudioDevices,
    applyMicModeSelection,
    applyMicDeviceSelection,
    runSpeakerTest,
    clearSpeakerTest,
    initVoiceForConnection,
    requestMicToggle,
    getWorld,
    isWorldLoaded,
    getVoice,
    clearVoice,
    getVoiceInitPromise,
    getVoiceVolume,
    setVoiceVolume,
    getVoiceMuted,
    setVoiceMuted,
    getVoiceBlocked,
    getSavedMicDeviceId,
    setSavedMicDeviceId,
    getSavedMicMode,
    getSavedJoinMuted,
    getSavedCameraDeviceId,
    setSavedCameraDeviceId,
    getSavedWebcamLowBandwidth,
    setSavedWebcamLowBandwidth,
    getArrivalJoinCameraOff,
    resetArrivalJoinCameraOff,
    refreshCameraDevices,
    stopArrivalCameraPreview,
    getSavedAudioProcessing,
    setSavedAudioProcessing,
    setMicTestState,
    setMicTestMessage,
    getMicTestMessageKey,
    setMicTestMessageKey,
    setSpeakerStatusKey,
    getLookSensitivity,
    setLookSensitivity,
    getInvertY,
    setInvertY,
    getGraphicsSettings,
    setGraphicsSettings,
    getActiveRoomId,
    setActiveRoomId,
    getRequestedRoomOnJoin,
    setRequestedRoomOnJoin,
    getRoomSummary,
    setRoomSummary,
    getRoomFetchFailed,
    setRoomFetchFailed,
    getPendingInvite,
    clearPendingInvite,
    ROOM_POLL_RETRY_MS,
  } = bridge;

  const world = getWorld();

  const hudTitle = get('hud-title');

  const hudRoomSwitcher = get('hud-room-switcher');
  const hudRoomSummary = get('hud-room-trigger');
  const hudRoomLabel = get('hud-room-label');
  let hudRoomPopoverTitle = null;
  let roomPresenceTabVisitors = null;
  let roomPresenceTabRooms = null;
  let roomPresencePanelVisitors = null;
  let roomPresencePanelRooms = null;
  let roomPresenceTabs = null;

  let roster = null;
  let rosterSearchInput = null;
  let rosterSearchClear = null;
  let rosterEmpty = null;
  let rosterSoloEmpty = null;
  let rosterSoloInvite = null;
  let rosterSoloMap = null;
  const presenceCard = get('presence-menu') ?? hudRoomSwitcher;
  const presenceSummary = presenceCard?.querySelector('summary') ?? hudRoomSummary;
  const hudInviteButton = get('hud-invite-btn');
  let soloWelcomeBanner = null;
  let soloWelcomeInvite = null;
  let soloWelcomeMap = null;
  let soloWelcomeDismiss = null;
  const ONBOARDING_STORAGE_KEY = 'coco.onboardingDone';
  let onboardingChecklistEl = null;
  let onboardingTitleEl = null;
  let onboardingProgressEl = null;
  let onboardingCompleteMsg = null;
  let onboardingToggleBtn = null;
  let onboardingBodyEl = null;
  let onboardingHelpBtn = null;
  let onboardingDismissBtn = null;
  let onboardingStepElements = null;
  let onboardingChecklist = null;
  let onboardingBodyScrollObserver = null;
  const cleanupOnboardingBodyScrollObserver = () => {
    onboardingBodyScrollObserver?.disconnect();
    onboardingBodyScrollObserver = null;
    window.removeEventListener('pagehide', cleanupOnboardingBodyScrollObserver);
  };
  const pendingOnboardingSteps = new Set();
  let onboardingDeferredInMeetingZone = false;
  let onboardingArrivalGeneration = 0;
  const presence = get('presence-count');
  const presenceLabel = get('presence-label');
  const presenceDot = get('presence-dot');
  const presenceStatusPill = get('presence-status-pill');
  const presenceHandBadge = get('presence-hand-badge');
  const presenceHandCount = get('presence-hand-count');
  const presenceHandSr = get('presence-hand-sr');
  const presenceStatusSr = get('presence-status-sr');
  let statusPicker = null;
  let statusPickerButtons = [];
  let customStatusEmoji = null;
  let customStatusInput = null;
  let customStatusClear = null;
  let customStatusPresets = null;
  let customStatusPresetButtons = [];
  let statusAutoClear = null;
  let statusExpiryHint = null;
  let selectedStatusDuration = 'none';
  const customStatusPresetById = new Map(
    CUSTOM_STATUS_PRESETS.map((preset) => [preset.id, preset]),
  );
  const hudStack = get('hud-stack');
  const hudStackScrollObserver = observeScrollableFocusability(hudStack);
  const cleanupHudStackScrollObserver = () => {
    hudStackScrollObserver.disconnect();
    world?.setMeetingDecks?.(null, null);
    meetingRuntime?.clearSlideImageCache?.();
    window.removeEventListener('pagehide', cleanupHudStackScrollObserver);
  };
  window.addEventListener('pagehide', cleanupHudStackScrollObserver);
  world?.setMeetingSessionTokenProvider?.(() => resumeToken);
  const locationLabel = get('location');
  const mapToggle = get('map-toggle');
  let districtMapModal = null;
  const mapMarker = get('map-marker');
  const mapAim = get('map-aim');
  const routeCard = get('route-card');
  const lookHint = get('look-hint');
  const routeName = get('route-name');
  let settingsCameraButton = null;
  let settingsCameraLabel = null;
  let settingsPhotoButton = null;
  let settingsPhotoLabel = null;
  let photoBar = null;
  let photoShutter = null;
  let photoShutterLabel = null;
  let photoTimerToggle = null;
  let photoZoom = null;
  let photoZoomValue = null;
  let photoPoseGroup = null;
  let photoRaiseHand = null;
  let photoCopy = null;
  let photoViewToggle = null;
  let photoViewLabel = null;
  let photoSelfieToggle = null;
  let photoMoveToggle = null;
  let photoToolsToggle = null;
  let photoToolsDrawer = null;
  let photoExit = null;
  let photoCountdown = null;
  let photoFlash = null;
  let photoZoomHelpers = null;
  const chatTabpanel = get('chat-tabpanel');
  const chatLog = get('chat-log');
  const chatLogLiveRegion = createChatLogLiveRegionController(chatLog);
  const chatEmpty = get('chat-empty');
  const chatJumpLatest = get('chat-jump-latest');
  const chatTyping = get('chat-typing');
  const chatDmPrompt = get('chat-dm-prompt');
  const chatTabAll = get('chat-tab-all');
  const chatTabRoom = get('chat-tab-room');
  const chatTabNearby = get('chat-tab-nearby');
  const chatTabNearbyLabel = get('chat-tab-nearby-label');
  const chatTabDm = get('chat-tab-dm');
  const chatTabRoomBadge = get('chat-tab-room-badge');
  const chatTabNearbyBadge = get('chat-tab-nearby-badge');
  const chatTabDmBadge = get('chat-tab-dm-badge');
  const chatSearchInput = get('chat-search');
  const chatSearchClear = get('chat-search-clear');
  const chatDmThreads = get('chat-dm-threads');
  let chatPinnedBar = document.getElementById?.('chat-pinned-bar') ?? null;
  let chatPinnedBadge = null;
  let chatPinnedJumpLatest = null;
  let chatPinnedLatestText = null;
  let chatPinnedUnpinLatest = null;
  let chatPinnedToggle = null;
  let chatPinnedList = null;
  const chatTargetBar = get('chat-target');
  const chatTargetLabel = get('chat-target-label');
  const chatTargetClear = get('chat-target-clear');
  let chatReplyTargetBar = document.getElementById?.('chat-reply-target') ?? null;
  let chatReplyTargetLabel = null;
  let chatReplyTargetSnippet = null;
  let chatReplyTargetClear = null;
  const chatScopeBar = get('chat-scope');
  const chatScopePills = get('chat-scope-pills');
  const chatScopeStatus = get('chat-scope-status');
  const chatScopeStatusText = get('chat-scope-status-text');
  const chatScopeStatusSr = get('chat-scope-status-sr');
  const chatScopeRoomBtn = get('chat-scope-room');
  const chatScopeNearbyBtn = get('chat-scope-nearby');
  const chatOutboxBar = get('chat-outbox');
  const chatForm = get('chat-form');
  const chatImageInput = get('chat-image-input');
  const chatInput = get('chat-input');
  const chatAttachBtn = get('chat-attach-btn');
  let chatMentionPopover = null;
  const chatEmojiToggle = get('chat-emoji-toggle');
  let chatEmojiPopover = null;
  const chatSubmit = chatForm.querySelector('button[type="submit"]');
  const chatStatus = get('chat-status');
  const chatBody = get('chat-body');
  const chatRoomTopic = get('chat-room-topic');
  const chatRoomTopicText = get('chat-room-topic-text');
  const chatRoomTopicDismiss = get('chat-room-topic-dismiss');
  const roomTopicNotice = createRoomTopicNoticeController({
    bannerEl: chatRoomTopic,
    textEl: chatRoomTopicText,
    dismissEl: chatRoomTopicDismiss,
    doc: document,
    fallbackCandidates: () => [
      [chatTabAll, chatTabRoom, chatTabNearby, chatTabDm].find(
        (tab) => tab?.getAttribute?.('aria-selected') === 'true',
      ) ?? chatTabAll,
      chatSearchInput,
      chatLog,
    ],
  });
  const chatToggle = get('chat-toggle');
  const chatAlertToggle = get('chat-alert-toggle');
  const chatUnread = get('chat-unread');
  const emoteBar = get('emote-bar');
  const emotePickerToggle = get('emote-picker-toggle');
  const emotePickerPopover = get('emote-picker-popover');
  const raiseHandBtn = get('raise-hand-btn');
  const raiseHandLabel = get('raise-hand-label');
  const emoteSelfBadge = get('emote-self-badge');
  let joystick = null;
  let joystickThumb = null;
  let touchControls = null;
  let touchPttButton = null;
  let touchPttLabel = null;
  let touchModeToggle = null;
  let navPad = null;
  let navPadToggle = null;
  let navPadClose = null;
  let navRunToggle = null;
  let navZoomIn = null;
  let navZoomOut = null;
  let navPadButtons = [];
  let pendingNavPadOpen = null;

  const micButton = get('mic-toggle');
  const micLabel = get('mic-label');
  const cameraButton = get('camera-toggle');
  const cameraLabel = get('camera-label');
  const webcamBubbleStrip = get('webcam-bubble-strip');
  const cameraRecovery = get('camera-recovery');
  const cameraRecoveryTitle = get('camera-recovery-title');
  const cameraRecoverySteps = get('camera-recovery-steps');
  const cameraRetryButton = get('camera-retry');
  const cameraDismissButton = get('camera-dismiss');
  let webcamDeviceSelect = null;
  let webcamPreviewToggle = null;
  let webcamPreviewLabel = null;
  let webcamSettingsPreview = null;
  let webcamSettingsPreviewVideo = null;
  let webcamSettingsStatus = null;
  let webcamSettingsRecovery = null;
  let webcamLowBandwidthInput = null;
  const micStatus = get('mic-status');
  const audioButton = get('audio-toggle');
  const audioLabel = get('audio-label');
  let settingsAudioButton = null;
  let settingsAudioLabel = null;
  const voiceButton = get('voice-toggle');
  const voiceLabel = get('voice-label');
  const captionsButton = get('captions-toggle');
  const captionsLabel = get('captions-label');
  let voiceCaptionsTray = null;
  let voiceCaptionsList = null;
  let voiceCaptionsLive = null;
  let settingsCaptionsButton = null;
  let settingsCaptionsLabel = null;
  let settingsCaptionsNote = null;
  let voiceRangeHint = null;
  const privateZoneBadge = get('private-zone-badge');
  const privateZoneLabel = get('private-zone-label');
  const spotlightZoneBadge = get('spotlight-zone-badge');
  const spotlightZoneLabel = get('spotlight-zone-label');
  const activeSpeakerPill = get('active-speaker-pill');
  let settingsQuietButton = null;
  let settingsQuietLabel = null;
  let quietRosterHint = null;
  let shortcutsButton = null;
  let shortcutsLabel = null;
  const walkHint = get('walk-hint');
  const micHint = get('mic-hint');
  const charShortcutHints = Array.from(
    document.querySelectorAll('.controls [data-char-shortcut-hint]'),
  );
  const micHintWrapper = micHint?.closest('[data-char-shortcut-hint]') ?? null;

  const audioSettings = get('audio-settings');
  const audioSettingsSummary = audioSettings?.querySelector('summary') ?? null;
  let settingsTabGeneral = null;
  let settingsTabAudio = null;
  let settingsTabDisplay = null;
  let settingsPanelGeneral = null;
  let settingsDesktopAlertsButton = null;
  let settingsDesktopAlertsLabel = null;
  let settingsDesktopAlertsStatus = null;
  let settingsPanelAudio = null;
  let settingsPanelDisplay = null;
  let settingsRespawnButton = null;
  let respawnEnabled = true;
  let controlsHelpToggle = null;
  let onboardingReplayToggle = null;
  let micModeSelect = null;
  let pttKeyController = null;
  const rawSavedPttKey = readStorage(AUDIO_STORAGE_KEYS.pttKey);
  let activePttKey =
    typeof rawSavedPttKey === 'string' && /^[A-Za-z][A-Za-z0-9]{0,31}$/.test(rawSavedPttKey)
      ? rawSavedPttKey
      : 'KeyB';
  let activePttKeyLabel = '';
  const getActivePttKey = () => activePttKey;
  const getActivePttKeyLabel = () =>
    activePttKeyLabel ||
    (activePttKey === 'CapsLock' ? 'Caps Lock' : activePttKey.replace(/^(Key|Digit|Arrow)/, ''));
  function applyPttKeySelection(code, label = '') {
    activePttKey = typeof code === 'string' && code ? code : 'KeyB';
    activePttKeyLabel = label;
    writeStorage(AUDIO_STORAGE_KEYS.pttKey, activePttKey);
    getVoice()?.setPushToTalk(false);
    syncHudMicModeOptionLabel();
    pttKeyController?.sync();
    updateMicHint();
    renderMicStatus({ announce: false });
    controlsHelpModal.getInstance()?.syncPttKey?.();
  }
  let micDeviceSelect = null;
  let micTestToggle = null;
  let micTestLabel = null;
  let micLevelMeter = null;
  let micLevelFill = null;
  let micTestStatus = null;
  let voiceEchoCancellationInput = null;
  let voiceNoiseSuppressionInput = null;
  let voiceAutoGainControlInput = null;
  let speakerDeviceSelect = null;
  let speakerTestButton = null;
  let speakerUnsupported = null;
  let speakerStatus = null;

  let musicVolumeInput = null;
  let musicVolumeValue = null;
  let musicDuckingInput = null;
  let musicDuckingStatus = null;
  let sfxVolumeInput = null;
  let sfxVolumeValue = null;
  let voiceVolumeInput = null;
  let voiceVolumeValue = null;
  let lookSensitivityInput = null;
  let lookSensitivityValue = null;
  let invertYInput = null;
  let graphicsPresetSelect = null;
  let graphicsBloomInput = null;
  let hudMicLevelRenderer = null;
  const interactiveToast = get('interactive-toast');
  const eventToast = get('event-toast');
  const promptStatus = get('prompt-status');
  const promptBar = get('prompt-bar');
  const spotAction = get('spot-action');

  let connectionQuality = null;
  let connectionQualityTier = null;
  let connectionQualityRtt = null;
  const connectionPoorBadge = get('connection-poor-badge');
  const spotCycle = get('spot-cycle');
  const transitEta = get('transit-eta');

  const MUSIC_DUCKING_STORAGE_KEY = 'coco.musicDucking';
  let musicDuckingEnabled = readStorage(MUSIC_DUCKING_STORAGE_KEY) !== 'false';
  let musicDuckingActive = false;
  let localVoiceSpeaking = false;
  let hasAudibleRemoteSpeakers = false;

  function isIncomingVoiceAudible() {
    const activeVoice = getVoice();
    const muted = activeVoice ? activeVoice.muted : getVoiceMuted();
    return !muted && getVoiceVolume() > 0;
  }

  function renderMusicDuckingStatus() {
    if (!musicDuckingStatus) return;
    musicDuckingStatus.hidden = !musicDuckingActive;
    musicDuckingStatus.textContent = musicDuckingActive ? t('hud.musicDuckingActive') : '';
    if (musicDuckingActive) {
      musicDuckingStatus.dataset.tone = 'active';
    } else {
      delete musicDuckingStatus.dataset.tone;
    }
  }

  function syncMusicDucking() {
    const incomingVoiceAudible = isIncomingVoiceAudible();
    const shouldDuck =
      musicDuckingEnabled &&
      !quietMode &&
      (localVoiceSpeaking ||
        (incomingVoiceAudible &&
          (hasAudibleRemoteSpeakers || Boolean(privateZoneHud.getActiveZone()))));
    musicDuckingActive = Boolean(shouldDuck);
    cocoAudio.setVoiceDucking?.(musicDuckingActive);
    renderMusicDuckingStatus();
  }

  let meetingRuntime = null;
  let meetingIceServers = null;
  let meetingSessionGeneration = 0;
  const meetingBuffer = createMeetingPacketBuffer();

  function isMeetingSlideLockedByOther(spotId) {
    if (meetingRuntime) {
      return meetingRuntime.isSlideLockedByOther(spotId);
    }
    const presenterId = meetingBuffer.getBufferedPresenterId(spotId);
    return Boolean(presenterId && (!self || presenterId !== self.id));
  }

  function isMeetingPacketNearSelf(packet) {
    if (!self || !packet || typeof packet.spotId !== 'string' || !packet.spotId) return false;
    const activeZone = privateZoneHud.getActiveZone();
    if (activeZone?.id === packet.spotId) return true;
    const actorId = packet.presenterId ?? packet.actorId ?? null;
    if (actorId && actorId === self.id) return true;
    const spot = DEFAULT_PRIVATE_VOICE_ZONES.find((z) => z.id === packet.spotId);
    if (!spot) return false;
    return (
      Math.hypot(self.x - spot.x, self.north - spot.north) <= spot.radius + 4 &&
      Math.abs(self.floor - spot.floor) <= 2.4
    );
  }

  const privateZoneHud = createVoiceZoneShellController({
    badgeEl: privateZoneBadge,
    labelEl: privateZoneLabel,
    spotlightBadgeEl: spotlightZoneBadge,
    spotlightLabelEl: spotlightZoneLabel,
    voiceRangeHintEl: voiceRangeHint,
    announcer,
    t,
    localizeSpot,
    getZones: () => DEFAULT_PRIVATE_VOICE_ZONES,
    getSpotlightZones: () => DEFAULT_SPOTLIGHT_VOICE_ZONES,
    onRender: (zone) => {
      world.setActiveMeetingSpot?.(zone?.id ?? null);
      meetingRuntime?.setActiveZone(zone);
    },
    onRefreshLocale: () => {
      meetingRuntime?.refreshLocale();
    },
    onReset: () => {
      world.setActiveMeetingSpot?.(null);
      meetingRuntime?.reset();
    },
    onZoneChange: (nextZone) => {
      world.setActiveMeetingSpot?.(nextZone?.id ?? null);
      if (nextZone) {
        void ensureMeetingRuntime();
      } else if (onboardingDeferredInMeetingZone && self) {
        onboardingDeferredInMeetingZone = false;
        showArrivalOnboardingChecklist();
      }
      refreshVoiceZoneHud({ syncDucking: true });
    },
    onSpotlightZoneChange: () => {
      refreshVoiceZoneHud();
    },
  });

  function refreshVoiceZoneHud({ syncDucking = false } = {}) {
    renderChatTarget();
    if (micState === 'on' || micState === 'standby') {
      renderMicStatus({ announce: false });
    }
    syncVoiceRangeHalo();
    if (presenceCard?.open) {
      refreshRosterAreas();
    } else if (self && activeSpeakerHud.needsRangeSync()) {
      activeSpeakerHud.sync();
    }
    syncWebcamProximity();
    if (syncDucking) {
      syncMusicDucking();
    }
  }
  privateZoneHud.refreshLocale();

  const ensureMeetingSlideReader = createDeferredLoader(
    () =>
      Promise.all([import('./hud-meeting-reader.css'), import('./hud-meeting-reader.js')]).then(
        ([, mod]) => mod,
      ),
    {
      fallback: null,
      triggers: () => [privateZoneBadge].filter(Boolean),
      logLabel: 'meeting slide reader',
      onError() {
        showHudDeferredLoadError('meeting', () => {
          if (privateZoneHud.getActiveZone()) {
            void ensureMeetingRuntime();
          }
        });
      },
    },
  );

  function ensureMeetingRuntime() {
    if (meetingRuntime) {
      if (meetingBuffer.hasPending()) {
        meetingRuntime.replayBufferedState(meetingBuffer.drain());
      }
      return Promise.resolve(meetingRuntime);
    }
    const gen = meetingSessionGeneration;
    return ensureMeetingSlideReader().then((mod) => {
      if (!mod || !self || gen !== meetingSessionGeneration) {
        return null;
      }
      if (!meetingRuntime) {
        meetingRuntime = mod.createPrivateMeetingRuntime({
          mountSlideReader: mod.mountMeetingSlideReader,
          hudEl: hud,
          hudStack,
          getElementById: get,
          applyStaticLocale,
          getActiveZone: () => privateZoneHud.getActiveZone(),
          getSelf: () => self,
          getOthers: () => others,
          getBlockedPeers: () => blockedPeers,
          getQuietMode: () => quietMode,
          getIsRoomHost: () => isModeratorInCustomRoom(),
          getWorld: () => world,
          getRoomId: () => getActiveRoomId(),
          getSessionToken: () => resumeToken,
          getIceServers: () => meetingIceServers,
          triggerMeetingSlideAction,
          triggerMeetingDeckReset,
          triggerMeetingSlideAltUpdate,
          triggerMeetingNotesAction,
          triggerMeetingPointerAction,
          sendMeetingActionPacket,
          sendRawMeetingPacket,
          onZoneLockChange: syncVoiceRangeHalo,
          clearInput,
          checkInteractions,
          playBell,
          showToast,
          announcer,
          focusWorld,
          spots,
          t,
          localizeSpot,
          getLocaleFn: getLocale,
        });
      }
      meetingRuntime.setActiveZone(privateZoneHud.getActiveZone());
      if (meetingBuffer.hasPending()) {
        meetingRuntime.replayBufferedState(meetingBuffer.drain());
      }
      return meetingRuntime;
    });
  }

  function handleMeetingPacket(packet) {
    if (meetingRuntime) {
      meetingRuntime.applyPacket(packet);
      return;
    }
    if (packet.type === 'meeting_slide' && Number.isInteger(packet.slideIndex)) {
      if (typeof packet.spotId === 'string' && packet.spotId) {
        world?.setMeetingSlide?.(packet.spotId, packet.slideIndex);
      }
    } else if (
      packet.type === 'meeting_deck' &&
      (packet.action === 'upload' || packet.action === 'reset') &&
      typeof packet.spotId === 'string' &&
      packet.spotId
    ) {
      const nextDeck =
        packet.action === 'upload' || packet.action === 'sync' || packet.action === 'update_alt'
          ? (packet.deck ?? null)
          : null;
      const nextIndex = Number.isInteger(packet.slideIndex) ? packet.slideIndex : 0;
      world?.setMeetingDeck?.(packet.spotId, nextDeck, nextIndex);
    }
    const isSilentSync =
      (packet.type === 'meeting_deck' || packet.type === 'meeting_notes') &&
      packet.action === 'sync' &&
      !packet.conflict;
    const needsFeedback = !isSilentSync && isMeetingPacketNearSelf(packet);
    if (packet.type === 'meeting_pointer' && !needsFeedback && !privateZoneHud.getActiveZone()) {
      return;
    }
    meetingBuffer.enqueue(packet, {
      receivedAt: Date.now(),
      allowFeedback: needsFeedback,
    });
    if (packet.type === 'meeting_presenter' && self) {
      checkInteractions();
    }
    if (needsFeedback || privateZoneHud.getActiveZone()) {
      void ensureMeetingRuntime();
    }
  }

  const SHORTCUTS_STORAGE_KEY = 'coco:character-shortcuts';
  const keys = new Set();
  const others = new Map();
  let rosterUi = null;
  let roomSwitcherPopoverMounted = false;
  const blockedPeers = new Set();
  const initialSessionPreferences = loadSessionPreferences(getLocalStorage());
  let quietMode = initialSessionPreferences.quietMode;
  let savedRoomsState = loadSavedRooms(getLocalStorage());
  function recordRoomVisit(roomId) {
    savedRoomsState = recordRecentRoomVisit(getLocalStorage(), roomId);
    renderRoomOccupancy({ announce: false });
  }
  function toggleFavoriteRoom(roomId) {
    savedRoomsState = toggleFavoriteRoomInStorage(getLocalStorage(), roomId);
    renderRoomOccupancy({ announce: false });
  }
  function removeSavedRoom(roomId, options) {
    savedRoomsState = removeSavedRoomFromStorage(getLocalStorage(), roomId, options);
    renderRoomOccupancy({ announce: false });
  }
  const narrowActiveSpeakerQuery = window.matchMedia?.('(max-width: 650px)') ?? null;
  const activeSpeakerHud = createActiveSpeakerHudController({
    pill: activeSpeakerPill,
    getSelf: () => self,
    others,
    getVoice: () => getVoice(),
    blockedPeers,
    isQuietMode: () => quietMode,
    isVoiceMuted: () => !isIncomingVoiceAudible(),
    isNarrowViewport: () => Boolean(narrowActiveSpeakerQuery?.matches),
    onLocateVisitor: (id) => locateVisitor(id),
    onOpenRoster: (opener) => {
      overlayManager.open('room-switcher', { opener });
      void ensureHudRoomSwitcher().then(() => {
        roomPresenceTabs?.selectTab?.('visitors');
        if (roster) {
          if (!roster.hasAttribute?.('tabindex')) roster.tabIndex = -1;
          roster.focus?.({ preventScroll: true });
        }
      });
    },
    onActiveSpeakersChange: (active) => {
      hasAudibleRemoteSpeakers = Boolean(active);
      syncMusicDucking();
    },
    onRestoreFocus: focusWorld,
    t,
    getLocale,
    localizeSpot,
    doc: document,
  });
  narrowActiveSpeakerQuery?.addEventListener?.('change', () => {
    activeSpeakerHud.sync();
    webcamRuntime?.syncProximity();
  });

  const narrowWebcamQuery = window.matchMedia?.('(max-width: 768px)') ?? null;
  let webcamRuntime = null;
  let webcamRuntimePromise = null;

  function updateCameraButton() {
    if (!cameraButton) return;
    const locked = isRoomCamerasLockedForSelf();
    const active = Boolean(webcamRuntime?.rtc.enabled);
    const pending = Boolean(webcamRuntime?.rtc.pending);
    cameraButton.disabled = locked && !active;
    syncToggleButton(cameraButton, {
      pressed: active,
      state: active ? 'on' : pending ? 'pending' : 'off',
      label: t('hud.webcam'),
      labelEl: cameraLabel,
      ariaLabel: null,
      title: locked ? t('moderation.cameraLockedTitle') : t('hud.webcam'),
    });
  }

  function renderSettingsWebcamUI() {
    if (webcamRuntime) {
      webcamRuntime.refreshLocale();
      return;
    }
    if (webcamPreviewToggle) {
      syncToggleButton(webcamPreviewToggle, {
        pressed: false,
        state: 'off',
        label: t('arrival.testCamera'),
        labelEl: webcamPreviewLabel,
        ariaLabel: null,
      });
    }
    if (webcamLowBandwidthInput) {
      webcamLowBandwidthInput.checked = Boolean(getSavedWebcamLowBandwidth());
    }
  }

  function ensureWebcamRuntime() {
    if (webcamRuntime) return Promise.resolve(webcamRuntime);
    if (webcamRuntimePromise) return webcamRuntimePromise;
    webcamRuntimePromise = import('./webcam-runtime.js')
      .then((mod) => {
        if (webcamRuntime) return webcamRuntime;
        webcamRuntime = mod.createWebcamRuntime({
          strip: webcamBubbleStrip,
          cameraRecovery,
          cameraRecoveryTitle,
          cameraRecoverySteps,
          cameraRetryButton,
          webcamPreviewToggle,
          webcamPreviewLabel,
          webcamSettingsPreview,
          webcamSettingsPreviewVideo,
          webcamSettingsStatus,
          webcamSettingsRecovery,
          webcamLowBandwidthInput,
          syncToggleButton,
          getSelf: () => self,
          others,
          getVoice: () => getVoice(),
          blockedPeers,
          isQuietMode: () => quietMode,
          narrowWebcamQuery,
          getIceServers: () => meetingIceServers,
          isCamerasLockedForSelf: () => isRoomCamerasLockedForSelf(),
          getSavedCameraDeviceId,
          getSavedWebcamLowBandwidth,
          refreshCameraDevices,
          sendCameraState: (enabled) => {
            if (socket?.readyState !== WebSocket.OPEN) return false;
            socket.send(JSON.stringify({ type: 'camera_state', enabled: Boolean(enabled) }));
            return true;
          },
          sendRtcSignal: (payload) => {
            if (socket?.readyState !== WebSocket.OPEN) return false;
            socket.send(JSON.stringify(payload));
            return true;
          },
          onButtonSync: updateCameraButton,
          onCameraLockedByHost: notifyCameraLockedByHost,
          onLocateVisitor: (id) => locateVisitor(id),
          announcer,
          t,
          doc: document,
        });
        return webcamRuntime;
      })
      .finally(() => {
        webcamRuntimePromise = null;
      });
    return webcamRuntimePromise;
  }

  function syncWebcamProximity() {
    if (!self) return;
    if (!webcamRuntime) {
      for (const peer of others.values()) {
        if (peer?.camera === true) {
          void ensureWebcamRuntime().then((rt) => rt?.syncProximity());
          break;
        }
      }
      return;
    }
    webcamRuntime.syncProximity();
  }

  cameraButton?.addEventListener('click', (event) => {
    if (self) void ensureWebcamRuntime().then((rt) => rt.toggleCamera());
    releaseHudFocus(event);
  });
  cameraDismissButton?.addEventListener('click', (event) => {
    webcamRuntime?.hideRecovery();
    releaseHudFocus(event);
  });
  cameraRetryButton?.addEventListener('click', (event) => {
    webcamRuntime?.hideRecovery();
    void ensureWebcamRuntime().then((rt) => rt.rtc.enable());
    releaseHudFocus(event);
  });
  let liveCaptionsEnabled = readStorage(AUDIO_STORAGE_KEYS.liveCaptions) === 'on';
  let liveCaptions = null;
  const ensureLiveCaptions = createDeferredLoader(
    () =>
      Promise.all([import('./live-captions-hud.css'), import('./live-captions-hud.js')]).then(
        ([, { createLiveCaptionsSession, mountLiveCaptionsTray }]) => {
          if (!liveCaptions) {
            const mounted = mountLiveCaptionsTray(
              hud?.querySelector?.('.hud-bottom-center') ?? null,
              document,
            );
            voiceCaptionsTray = mounted.tray;
            voiceCaptionsList = mounted.list;
            voiceCaptionsLive = mounted.liveRegion;
            if (voiceCaptionsTray && getLocale() !== 'en') {
              applyStaticLocale(voiceCaptionsTray);
            }
            liveCaptions = createLiveCaptionsSession({
              tray: voiceCaptionsTray,
              list: voiceCaptionsList,
              liveRegion: voiceCaptionsLive,
              getSelf: () => self,
              others,
              getVoice: () => getVoice(),
              getSocket: () => socket,
              blockedPeers,
              isQuietMode: () => quietMode,
              isEnabled: () => liveCaptionsEnabled,
              t,
              getLocale,
              localizeSpot,
              doc: document,
            });
          }
          return liveCaptions;
        },
      ),
    { fallback: null, logLabel: 'live captions' },
  );
  if (liveCaptionsEnabled) {
    void ensureLiveCaptions().then((lc) => {
      lc?.hud.sync();
      lc?.capture.sync();
    });
  }
  const discoveredSpots = new Set();
  const triggeredEvents = new Set();
  const metNpcs = new Set();
  const spottedAlebrijes = new Set();
  const eventCooldowns = new Map();
  let lastAlebrijeSpotCheckAt = -Infinity;

  function persistJournalProgress() {
    saveProgress(discoveredSpots, triggeredEvents, undefined, {
      metNpcs,
      spottedAlebrijes,
    });
  }
  const characterWalkKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD']);
  const navigationKeys = new Set([
    'ArrowUp',
    'ArrowLeft',
    'ArrowDown',
    'ArrowRight',
    'ShiftLeft',
    'ShiftRight',
  ]);
  const lookKeys = new Set(['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home']);
  const PAD_TAP_YAW = Math.PI / 12;
  const PAD_TAP_PITCH = Math.PI / 18;
  const PAD_TAP_STEP = 1.2;
  const KEY_TAP_YAW = Math.PI / 36;
  const KEY_TAP_PITCH = Math.PI / 45;
  const HOLD_YAW_SPEED = 1.65;
  const HOLD_PITCH_SPEED = 1.2;
  const HOLD_DELAY_MS = 180;
  const navInput = {
    held: new Set(),
    holds: new Map(),
    padRun: false,
    pendingWalk: null,
    suppressClickButton: null,
    touchMode: initialSessionPreferences.touchMode,
  };
  const EMOTE_KEYS = {
    Digit1: 'wave',
    Digit2: 'clap',
    Digit3: 'cheer',
    Digit4: 'heart',
  };
  const EMOTE_LABEL_KEYS = {
    wave: 'emote.waveBadge',
    clap: 'emote.clapBadge',
    cheer: 'emote.cheerBadge',
    heart: 'emote.heartBadge',
  };
  const EMOTE_COOLDOWN = 1000;

  function parseSavedChatAlerts(raw) {
    return raw !== 'off';
  }

  let chatAlertsEnabled = parseSavedChatAlerts(readStorage(AUDIO_STORAGE_KEYS.chatAlerts));
  let backgroundAlerts = null;
  const ensureBackgroundAlerts = createDeferredLoader(
    () =>
      import('./background-alerts.js').then(({ createBackgroundAlertController }) => {
        if (!backgroundAlerts) {
          backgroundAlerts = createBackgroundAlertController({
            storageKey: AUDIO_STORAGE_KEYS.desktopAlerts,
            readStorage,
            writeStorage,
            getBaseTitle: () => t('doc.title'),
            t,
            onReplayRing: (ring) => showRingToast(ring),
            onReplayGather: (invite) => showGatherInviteToast(invite),
            onLocateVisitor: (id) => locateVisitor(id),
            onOpenChat: () => setChatOpen(true),
          });
        }
        return backgroundAlerts;
      }),
    {
      fallback: null,
      logLabel: 'background alerts',
    },
  );
  if (document.hidden) {
    void ensureBackgroundAlerts();
  }
  let cachedMentionNames = null;
  let mentionCandidates = [];
  let mentionRange = null;
  let mentionActiveIndex = 0;
  let mentionScrollRafId = null;
  let pendingMentionScrollId = '';
  let chatInputComposing = false;
  let scrolledUpUnreadCount = 0;
  let chatLogDirty = false;
  let chatScrollRafId = null;
  const renderedChatLinesByChannel = {
    room: [],
    nearby: [],
    dm: [],
  };
  const renderedChatLinesById = new Map();
  const renderedChatLinesBySeq = new Map();
  const renderedChatEntriesByLine = new WeakMap();
  let localTypingActive = false;
  let localTypingTargetId = null;
  let localTypingScope = 'room';
  let lastTypingSentAt = -Infinity;
  let localTypingStopTimer = null;
  const remoteTypingPeers = new Map();
  const CHAT_TYPING_THROTTLE_MS = 2000;
  const CHAT_TYPING_IDLE_STOP_MS = 3000;
  const CHAT_TYPING_EXPIRE_MS = 4000;

  function invalidateMentionNamesCache() {
    cachedMentionNames = null;
  }

  function getMentionNames() {
    if (!cachedMentionNames) {
      cachedMentionNames = buildMentionNames(self?.name ?? '', others);
    }
    return cachedMentionNames;
  }

  let socket;

  let self;
  let micState = 'off';
  let micMessage = '';
  let micMessageKey = null;

  let dirty = false;
  let positionDirty = false;
  let lastMove = 0;
  let lastMessage = -Infinity;
  let lastEmote = -Infinity;
  let emotesOnline = true;
  let emoteCooldownActive = false;
  let emoteCooldownTimer = null;
  let emoteFeedbackToastActive = false;
  let lastEmoteFeedbackReason = null;
  let lastEmoteFeedbackAt = -Infinity;
  const EMOTE_OFFLINE_FEEDBACK_DEDUPE_MS = 2500;
  const chatChannels = createChatChannelStore();
  let lastAnnouncedUnreadCount = 0;
  let chatTarget = null;
  let deferDmChipSync = false;
  let chatReplyTarget = null;
  let pinnedBarExpanded = false;
  let chatJumpHighlightTimer = null;
  let chatJumpHighlightedLine = null;
  let chatScope = 'room';
  let chatQuery = '';
  const renderedChatKeys = new Set();
  const chatTimeFormatters = new Map();
  let selfEmoteTimer;
  let activeSelfEmote = null;
  let place;
  let drag;
  let stick;
  let activeAction = null;
  let npcTalkPending = false;
  let actionCandidates = [];
  let activeActionIndex = -1;
  let manualSelectionId = null;
  let manualSelectionOrigin = null;
  let lastPromptKey = '';
  let lastPromptAnnouncement = '';
  let lastEtaText = '';
  let lastMarkerCx = '';
  let lastMarkerCy = '';
  let lastInteractionCheck = 0;
  let lastWheelCycle = 0;
  let lastRideMoveHintAt = -Infinity;
  let riding = null; // { kind: 'trolley' | 'cablecar', vehicle, stopRequested }
  let sitting = false;
  let photoMode = false;
  let photoMoveEnabled = false;
  let photoToolsOpen = false;
  let photoCapturing = false;
  let photoTimerEnabled = false;
  let photoZoomFov = PHOTO_FOV_DEFAULT;
  let photoStyleLoaded = false;
  let pendingPhotoOpen = null;
  let photoCountdownTimer = null;
  let photoCaptureToken = 0;

  const loadPhotoModule = createDeferredLoader(() => import('./photo.js'), {
    rethrow: true,
    triggers: () => [settingsPhotoButton].filter(Boolean),
    logLabel: 'photo module',
  });

  const loadPhotoStyle = createDeferredLoader(
    () =>
      import('./photo-mode.css').then(() => {
        photoStyleLoaded = true;
      }),
    {
      rethrow: true,
      triggers: () => [settingsPhotoButton].filter(Boolean),
      logLabel: 'photo mode styles',
    },
  );

  function wirePhotoBarListeners() {
    photoShutter?.addEventListener('click', (event) => {
      if (photoCountdownTimer?.isRunning()) {
        cancelPhotoCountdown({ notify: true });
      } else {
        void takePhoto('download');
      }
      releaseHudFocus(event);
    });
    photoTimerToggle?.addEventListener('click', (event) => {
      photoTimerEnabled = !photoTimerEnabled;
      if (!photoTimerEnabled && photoCountdownTimer?.isRunning()) {
        cancelPhotoCountdown({ notify: true });
      }
      updatePhotoUI();
      releaseHudFocus(event);
    });
    photoZoom?.addEventListener('input', () => {
      if (!photoZoomHelpers) return;
      const targetFov = photoZoomHelpers.photoZoomToFov(Number(photoZoom.value));
      const nextFov = world ? world.setPhotoFov(targetFov) : targetFov;
      syncPhotoZoomUI(nextFov);
    });
    photoCopy?.addEventListener('click', (event) => {
      void takePhoto('copy');
      releaseHudFocus(event);
    });
    photoViewToggle?.addEventListener('click', (event) => {
      toggleCameraView();
      releaseHudFocus(event);
    });
    photoSelfieToggle?.addEventListener('click', (event) => {
      toggleSelfieOrbit();
      releaseHudFocus(event);
    });
    photoPoseGroup?.addEventListener('click', handleEmoteActionClick);
    photoMoveToggle?.addEventListener('click', (event) => {
      photoMoveEnabled = !photoMoveEnabled;
      if (photoMoveEnabled) {
        overlayManager.close('photo-tools', { reason: 'mutual-exclusion', restoreFocus: false });
      }
      document.body.classList.toggle('photo-mode-move', photoMode && photoMoveEnabled);
      updatePhotoUI();
      releaseHudFocus(event);
    });
    photoToolsToggle?.addEventListener('click', (event) => {
      if (!photoMode) return;
      const reason = event.detail === 0 ? 'keyboard' : 'pointer';
      overlayManager.toggle('photo-tools', { reason, opener: photoToolsToggle });
      releaseHudFocus(event);
    });
    photoExit?.addEventListener('click', (event) => {
      const reason = event.detail === 0 ? 'keyboard' : 'pointer';
      setPhotoMode(false, { reason });
    });
  }

  const ensurePhotoShell = createDeferredLoader(
    () =>
      import('./hud-photo-shell.js').then((mod) => {
        photoZoomHelpers = mod;
        if (!photoBar) {
          const { photoRoot } = mod.mountPhotoShell();
          photoBar = photoRoot;
          if (photoBar && getLocale() !== 'en') {
            applyStaticLocale(photoBar);
          }
          photoShutter = get('photo-shutter');
          photoShutterLabel = get('photo-shutter-label');
          photoTimerToggle = get('photo-timer-toggle');
          photoZoom = get('photo-zoom');
          photoZoomValue = get('photo-zoom-value');
          photoPoseGroup = get('photo-pose-group');
          photoRaiseHand = get('photo-raise-hand');
          photoCopy = get('photo-copy');
          photoViewToggle = get('photo-view-toggle');
          photoViewLabel = get('photo-view-label');
          photoSelfieToggle = get('photo-selfie-toggle');
          photoMoveToggle = get('photo-move-toggle');
          photoToolsToggle = get('photo-tools-toggle');
          photoToolsDrawer = get('photo-tools-drawer');
          photoExit = get('photo-exit');
          photoCountdown = get('photo-countdown');
          photoFlash = get('photo-flash');
          photoModeController.setElements({
            photoBar,
            primaryFocus: photoShutter,
            fallbackFocus: [
              photoToolsToggle,
              photoTimerToggle,
              photoCopy,
              photoViewToggle,
              photoSelfieToggle,
              photoExit,
            ],
          });
          overlayManager.register('photo-tools', {
            element: photoToolsDrawer,
            trigger: photoToolsToggle,
            isOpen: () => Boolean(photoMode && photoToolsOpen),
            open: () => {
              if (!photoMode) return;
              photoToolsOpen = true;
              if (photoMoveEnabled) {
                photoMoveEnabled = false;
                document.body.classList.toggle('photo-mode-move', false);
              }
              updatePhotoUI();
            },
            close: () => {
              photoToolsOpen = false;
              updatePhotoUI();
            },
          });
          wirePhotoBarListeners();
          updateCameraUI();
          updateRaiseHandUI();
          updatePhotoUI();
        }
        return mod;
      }),
    {
      rethrow: true,
      triggers: () => [settingsPhotoButton, audioSettingsSummary].filter(Boolean),
      logLabel: 'photo mode shell',
    },
  );
  let wayfinding = null;
  let pendingWayfindingRetry = null;
  let pendingVoiceLoadError = null;
  let gymReps = 0;
  let candlesLit = 0;
  let marketSamples = 0;
  let mutedSpeechToastActive = false;
  let presenceToastActive = false;
  let sessionName = '';
  let resumeToken = null;

  let hudRoomController = null;

  let rosterRefreshTimer = null;
  let lastRosterRefresh = 0;
  let rosterAreasDirty = false;
  let rosterPresenceDirty = false;
  let rosterRefreshExistingDirty = false;
  const chatScopeRenderState = createChatScopeRenderState();

  const ROSTER_REFRESH_MS = 450;

  let lookHintKey = 'controls.dragToLook';
  let chatStatusTimer;
  const CLICK_DRAG_THRESHOLD_PX = 5;
  const TOUCH_DRAG_THRESHOLD_PX = 12;
  const CLICK_CANCEL_KEYS = new Set([
    'KeyW',
    'KeyA',
    'KeyS',
    'KeyD',
    'ArrowUp',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight',
  ]);
  let clickToMoveMod = null;
  let clickToMove = null;
  let lastGroundClick = null;
  let lastHoverPickAt = 0;
  let lastHoverPickX = Number.NaN;
  let lastHoverPickY = Number.NaN;
  let lastHoverPoseVersion = -1;
  let pendingGroundClickToken = 0;
  let hasPendingGroundClick = false;

  function resetHoverPickCache() {
    lastHoverPickX = Number.NaN;
    lastHoverPickY = Number.NaN;
    lastHoverPoseVersion = -1;
  }

  function cancelPendingGroundClick() {
    if (!hasPendingGroundClick) return false;
    hasPendingGroundClick = false;
    pendingGroundClickToken += 1;
    return true;
  }

  function hasActiveOrPendingClickToMove() {
    return Boolean(clickToMove?.isActive() || hasPendingGroundClick);
  }

  const ensureClickToMove = createSingleFlightLoader(
    () =>
      import('./click-to-move.js').then((mod) => {
        clickToMoveMod = mod;
        clickToMove = mod.createClickToMoveController({
          floorAt,
          canStand,
          moveFloor,
          resolveSlidingStep,
          getDistrictVersion: () => walks,
          walkSpeed: WALK_SPEED,
          runSpeed: RUN_SPEED,
          angleLerp: mod.lerpAngle,
        });
        return clickToMove;
      }),
    { fallback: null },
  );

  function syncGroundRing({ hover, blocked } = {}) {
    world?.setGroundRing?.({
      hover,
      target: clickToMove?.getTarget() ?? null,
      blocked,
      photoMode,
      reducedMotion: motion.paused,
    });
  }

  function showBlockedGroundFeedback(point, { hover } = {}) {
    syncGroundRing({ hover, blocked: point ?? null });
    announcer.announcePolite(t('clickToMove.blocked'), {
      dedupeKey: 'click-to-move-blocked',
    });
  }

  function cancelClickToMove({ clearHover = false } = {}) {
    const canceledPending = cancelPendingGroundClick();
    const canceled = (clickToMove?.cancel() ?? false) || canceledPending;
    if (canceled || clearHover) {
      syncGroundRing(clearHover ? { hover: null } : undefined);
    }
    return canceled;
  }

  function focusWorld() {
    canvas.focus({ preventScroll: true });
  }

  function releaseHudFocus(event) {
    if (event.detail > 0) focusWorld();
  }

  hud.addEventListener('click', (event) => {
    releaseHudFocusOnClick(event, { hud, doc: document, focusWorld });
  });

  function clearChatStatus() {
    clearTimeout(chatStatusTimer);
    chatStatus.textContent = '';
  }

  function showChatStatus(message = t('chat.rateLimited')) {
    chatStatus.textContent = message;
    clearTimeout(chatStatusTimer);
    chatStatusTimer = setTimeout(() => {
      chatStatus.textContent = '';
    }, 2400);
  }

  function formatChatTime(ts, locale = getLocale()) {
    const tag = locale === 'ko' ? 'ko-KR' : 'en-US';
    let formatter = chatTimeFormatters.get(tag);
    if (!formatter) {
      formatter = new Intl.DateTimeFormat(tag, { hour: '2-digit', minute: '2-digit' });
      chatTimeFormatters.set(tag, formatter);
    }
    return formatter.format(new Date(ts));
  }

  function chatMessageKey(entry) {
    if (typeof entry?.messageId === 'string' && entry.messageId) {
      return `mid:${entry.messageId}`;
    }
    return `${entry.ts ?? ''}|${entry.id ?? ''}|${entry.text ?? ''}`;
  }

  function getActivePrivateZone() {
    return (
      privateZoneHud.getActiveZone() ??
      (self ? resolvePrivateVoiceZone(self, DEFAULT_PRIVATE_VOICE_ZONES) : null)
    );
  }

  function getActiveSpotlightZone() {
    return (
      privateZoneHud.getActiveSpotlightZone() ??
      (self ? resolveSpotlightVoiceZone(self, DEFAULT_SPOTLIGHT_VOICE_ZONES) : null)
    );
  }

  function getNearbyChatCount() {
    return self ? countVisitorsInVoiceRange(self, others, { blockedPeers, excludeQuiet: true }) : 0;
  }

  function getChatTabLabel(tabId) {
    if (tabId === 'room') return t('chat.tabRoom');
    if (tabId === 'nearby') return t('chat.tabNearby');
    if (tabId === 'dm') return t('chat.tabDm');
    return t('chat.tabAll');
  }

  function updateChatEmptyState(counts = null) {
    let visibleCount = 0;
    let totalCount = 0;
    if (counts && Number.isFinite(counts.count) && Number.isFinite(counts.total)) {
      visibleCount = counts.count;
      totalCount = counts.total;
    } else {
      for (const child of chatLog.children) {
        totalCount += 1;
        if (!child.hidden) visibleCount += 1;
      }
    }
    const summary = { count: visibleCount, total: totalCount };
    if (!chatEmpty) return summary;
    const tab = chatChannels.getActiveTab();
    const hasQuery = typeof chatQuery === 'string' && chatQuery.trim().length > 0;
    const key = hasQuery
      ? 'chat.searchNoMatches'
      : tab === 'room'
        ? 'chat.emptyRoom'
        : tab === 'nearby'
          ? 'chat.emptyNearby'
          : tab === 'dm'
            ? 'chat.emptyDm'
            : 'chat.empty';
    chatEmpty.textContent = t(key);
    chatEmpty.hidden = visibleCount > 0;
    return summary;
  }

  function clearRenderedChatLines() {
    renderedChatLinesByChannel.room.length = 0;
    renderedChatLinesByChannel.nearby.length = 0;
    renderedChatLinesByChannel.dm.length = 0;
    if (typeof renderedChatLinesById !== 'undefined') {
      renderedChatLinesById.clear();
    }
    if (typeof renderedChatLinesBySeq !== 'undefined') {
      renderedChatLinesBySeq.clear();
    }
  }

  function rebuildRenderedChatLines(entries = null) {
    clearRenderedChatLines();
    const resolvedEntries = Array.isArray(entries)
      ? entries
      : typeof chatChannels !== 'undefined' && typeof chatChannels.getMessages === 'function'
        ? chatChannels.getMessages(undefined, {
            query: '',
            dmPartnerId: null,
            selfId: self?.id,
          })
        : null;
    const alignEntries =
      Array.isArray(resolvedEntries) && resolvedEntries.length === chatLog.children.length;
    let index = 0;
    for (const child of chatLog.children) {
      const channel = child.dataset?.channel;
      if (channel && channel in renderedChatLinesByChannel) {
        renderedChatLinesByChannel[channel].push(child);
      }
      const messageId = child.dataset?.messageId;
      if (messageId && typeof renderedChatLinesById !== 'undefined') {
        renderedChatLinesById.set(messageId, child);
      }
      const entry = alignEntries
        ? resolvedEntries[index]
        : messageId && typeof chatChannels !== 'undefined'
          ? chatChannels.getMessageById?.(messageId)
          : null;
      if (entry) {
        if (typeof renderedChatEntriesByLine !== 'undefined') {
          renderedChatEntriesByLine.set(child, entry);
        }
        if (typeof renderedChatLinesBySeq !== 'undefined' && Number.isFinite(entry._seq)) {
          renderedChatLinesBySeq.set(entry._seq, child);
        }
      }
      index += 1;
    }
  }

  function renderChatLogForActiveTab() {
    chatLogDirty = false;
    const query = typeof chatQuery === 'string' ? chatQuery : '';
    const dmPartnerId =
      typeof chatChannels.getActiveDmPartnerId === 'function'
        ? chatChannels.getActiveDmPartnerId()
        : null;
    const selfId = self?.id;
    const entries = chatChannels.getMessages(undefined, {
      query: '',
      dmPartnerId: null,
      selfId,
    });
    let visibleCount = 0;
    if (entries.length === 0) {
      if (typeof chatLogLiveRegion !== 'undefined') {
        chatLogLiveRegion.runSilentUpdate(() => {
          chatLog.replaceChildren();
        });
      } else {
        chatLog.replaceChildren();
      }
      clearRenderedChatLines();
    } else {
      const frag = renderChatHistoryFragment(
        entries.map((entry) => ({ ...entry, isRemoteLive: false })),
        makeChatCtx(),
      );
      const fragChildren = frag.children;
      const canMatch = typeof chatChannels.matchesMessage === 'function';
      for (let i = 0; i < entries.length; i += 1) {
        const line = fragChildren[i];
        if (!line) continue;
        const matched = canMatch
          ? chatChannels.matchesMessage(entries[i], { query, dmPartnerId, selfId })
          : true;
        line.hidden = !matched;
        if (matched) visibleCount += 1;
      }
      if (typeof chatLogLiveRegion !== 'undefined') {
        chatLogLiveRegion.runSilentUpdate(() => {
          chatLog.replaceChildren(frag);
        });
      } else {
        chatLog.replaceChildren(frag);
      }
      rebuildRenderedChatLines(entries);
    }
    const summary = updateChatEmptyState({ count: visibleCount, total: entries.length });
    scheduleChatScrollToBottom();
    if (scrolledUpUnreadCount > 0) resetScrolledUpUnread();
    return summary;
  }

  function applyChatLogFilter({ scrollToBottom = true } = {}) {
    const query = typeof chatQuery === 'string' ? chatQuery : '';
    const dmPartnerId =
      typeof chatChannels.getActiveDmPartnerId === 'function'
        ? chatChannels.getActiveDmPartnerId()
        : null;
    const selfId = self?.id;
    if (chatBody.hidden) {
      chatLogDirty = true;
      const total = chatChannels.getMessages(undefined, {
        query: '',
        dmPartnerId: null,
        selfId,
      }).length;
      const count = chatChannels.getMessages(undefined, {
        query,
        dmPartnerId,
        selfId,
      }).length;
      return { count, total };
    }
    if (chatLogDirty) {
      return renderChatLogForActiveTab();
    }
    const canMatch = typeof chatChannels.matchesMessage === 'function';
    let visibleCount = 0;
    let totalCount = 0;
    const updateHiddenStates = () => {
      for (const line of chatLog.children) {
        totalCount += 1;
        const entry =
          (typeof renderedChatEntriesByLine !== 'undefined'
            ? renderedChatEntriesByLine.get(line)
            : null) ??
          (line.dataset?.messageId ? chatChannels.getMessageById?.(line.dataset.messageId) : null);
        const matched =
          !entry || !canMatch
            ? true
            : chatChannels.matchesMessage(entry, { query, dmPartnerId, selfId });
        const nextHidden = !matched;
        if (line.hidden !== nextHidden) {
          line.hidden = nextHidden;
        }
        if (matched) visibleCount += 1;
      }
    };
    const applyHiddenUpdates = () => {
      if (typeof chatLogLiveRegion !== 'undefined') {
        chatLogLiveRegion.runSilentUpdate(updateHiddenStates);
      } else {
        updateHiddenStates();
      }
    };
    if (typeof preserveFocusAcrossUpdate === 'function') {
      preserveFocusAcrossUpdate(chatLog, applyHiddenUpdates, {
        doc: document,
        capture: (active) => active?.closest?.('li') ?? null,
        resolveTarget: (focusedLine) =>
          (focusedLine && !focusedLine.hidden
            ? findFocusableChatLineControl(focusedLine, document)
            : null) ??
          findAdjacentChatLineControl(chatLog, { referenceLine: focusedLine, doc: document }),
        candidates: [chatLog],
      });
    } else {
      applyHiddenUpdates();
    }
    const summary = updateChatEmptyState({ count: visibleCount, total: totalCount });
    if (scrollToBottom) {
      scheduleChatScrollToBottom();
      if (scrolledUpUnreadCount > 0) resetScrolledUpUnread();
    }
    return summary;
  }

  function syncChatTabBadges() {
    chatTabsController?.syncBadges(chatChannels.getUnreadCounts(), {
      getTabLabel: getChatTabLabel,
      formatUnreadAria: (tab, count) => t('chat.tabUnreadAria', { tab, count }),
    });
  }

  function isChatComposerBlocked() {
    return !chatTarget && chatChannels.getActiveTab() === 'dm';
  }

  function applyChatTabSelection(nextTab, { announce = false } = {}) {
    const { changed, activeTab } = chatChannels.setActiveTab(nextTab, {
      chatOpen: !chatBody.hidden,
    });
    if (activeTab === 'room') {
      if (chatTarget) clearChatTarget({ announce: false });
      else chatChannels.setActiveDmPartner?.(null, { chatOpen: !chatBody.hidden });
      setChatScope('room', { announce: false });
    } else if (activeTab === 'nearby') {
      if (chatTarget) clearChatTarget({ announce: false });
      else chatChannels.setActiveDmPartner?.(null, { chatOpen: !chatBody.hidden });
      setChatScope('nearby', { announce: false });
    } else {
      if (activeTab === 'dm' && chatTarget) {
        chatChannels.setActiveDmPartner?.(chatTarget.id, { chatOpen: !chatBody.hidden });
      }
      if (isChatComposerBlocked()) {
        stopLocalTyping({ send: true });
      }
      renderChatTarget();
    }
    if (typeof renderChatDmThreads === 'function') {
      renderChatDmThreads();
    }
    if (chatBody.hidden) {
      chatLogDirty = true;
    } else {
      renderChatLogForActiveTab();
    }
    updateUnread();
    if (announce && changed) {
      announcer.announcePolite(t('chat.tabSwitchedAnnounce', { tab: getChatTabLabel(activeTab) }), {
        dedupeKey: 'chat-tab',
        forceRepeat: true,
      });
    }
  }

  const chatTabsController = createChatTabsController({
    initialTab: 'all',
    panel: chatTabpanel,
    tabs: [
      { id: 'all', button: chatTabAll, badge: null },
      { id: 'room', button: chatTabRoom, badge: chatTabRoomBadge },
      { id: 'nearby', button: chatTabNearby, badge: chatTabNearbyBadge },
      { id: 'dm', button: chatTabDm, badge: chatTabDmBadge },
    ],
    onSelect: (tab) => {
      applyChatTabSelection(tab, { announce: true });
    },
  });

  const chatSearchController = createSearchFieldController({
    input: chatSearchInput,
    clearBtn: chatSearchClear,
    announcer,
    dedupeKey: 'chat-search',
    onFocus: clearInput,
    onQueryChange: (nextValue) => {
      chatQuery = nextValue;
      return applyChatLogFilter();
    },
    formatStatus: ({ count, cleared }) => {
      if (cleared) {
        return count === 1
          ? t('chat.searchClearedSingular')
          : t('chat.searchClearedPlural', { count });
      }
      if (count === 0) return t('chat.searchNoMatches');
      return count === 1
        ? t('chat.searchResultsSingular')
        : t('chat.searchResultsPlural', { count });
    },
  });

  function clearChatSearch() {
    chatSearchController.clear({ focusInput: false, announce: false });
  }

  function renderChatDmThreads() {
    if (!chatDmThreads) return;
    preserveFocusAcrossUpdate(
      chatDmThreads,
      () => {
        if (chatChannels.getActiveTab() !== 'dm') {
          chatDmThreads.hidden = true;
          chatDmThreads.replaceChildren();
          return;
        }
        const partners = chatChannels.getDmPartners(self?.id);
        if (partners.length === 0) {
          chatDmThreads.hidden = true;
          chatDmThreads.replaceChildren();
          return;
        }
        const activePartnerId = chatChannels.getActiveDmPartnerId();
        const frag = document.createDocumentFragment();
        const ce = (tag) => document.createElement(tag);

        const allBtn = ce('button');
        allBtn.type = 'button';
        allBtn.className = 'chat-dm-chip';
        allBtn.dataset.dmPartner = '';
        allBtn.setAttribute('aria-pressed', String(activePartnerId === null));
        const allLabel = ce('span');
        allLabel.className = 'chat-dm-chip-label';
        allLabel.textContent = t('chat.dmThreadAll');
        allBtn.append(allLabel);
        frag.append(allBtn);

        for (const partner of partners) {
          const livePeer = others.get(partner.id);
          const displayName = livePeer?.name || partner.name;
          const isSelected = activePartnerId === partner.id;
          const btn = ce('button');
          btn.type = 'button';
          btn.className = 'chat-dm-chip';
          btn.dataset.dmPartner = partner.id;
          btn.setAttribute('aria-pressed', String(isSelected));
          const label = ce('span');
          label.className = 'chat-dm-chip-label';
          label.textContent = displayName;
          btn.append(label);
          if (partner.unreadCount > 0 && !isSelected) {
            const badge = ce('span');
            badge.className = 'chat-dm-chip-badge';
            badge.setAttribute('aria-hidden', 'true');
            badge.textContent = formatUnreadBadgeCount(partner.unreadCount);
            btn.append(badge);
            btn.setAttribute(
              'aria-label',
              t('chat.dmThreadUnreadAria', { name: displayName, count: partner.unreadCount }),
            );
          }
          frag.append(btn);
        }

        chatDmThreads.replaceChildren(frag);
        chatDmThreads.hidden = false;
      },
      {
        doc: document,
        capture: (active) => {
          const chip =
            active?.closest?.('.chat-dm-chip') ??
            (active?.classList?.contains?.('chat-dm-chip') ? active : null);
          return chip && typeof chip.dataset?.dmPartner === 'string'
            ? chip.dataset.dmPartner
            : null;
        },
        resolveTarget: (partnerId) => {
          if (partnerId === null || chatDmThreads.hidden) return null;
          for (const chip of chatDmThreads.querySelectorAll('.chat-dm-chip')) {
            if (chip.dataset.dmPartner === partnerId) return chip;
          }
          return null;
        },
        candidates: () => [
          chatDmThreads.hidden ? null : chatDmThreads.querySelector?.('.chat-dm-chip'),
          chatTabDm,
          chatLog,
        ],
      },
    );
  }

  function selectDmPartnerChip(partnerId) {
    const normalizedId = typeof partnerId === 'string' && partnerId ? partnerId : null;
    if (!normalizedId) {
      if (chatTarget) {
        deferDmChipSync = true;
        try {
          clearChatTarget({ announce: false });
        } finally {
          deferDmChipSync = false;
        }
      }
      chatChannels.setActiveDmPartner(null, { chatOpen: !chatBody.hidden });
      renderChatTarget();
      renderChatDmThreads();
      applyChatLogFilter();
      updateUnread();
      announcer.announcePolite(t('chat.dmThreadAllAnnounce'), {
        dedupeKey: 'chat-dm-thread',
        forceRepeat: true,
      });
      return;
    }

    const target = others.get(normalizedId);
    let canReply = false;
    let unavailableReason = null;
    let unavailableName = '';
    if (target) {
      const availability = projectVisitorAvailability(target, { blockedPeers });
      if (availability.canMessage) {
        canReply = true;
      } else {
        unavailableReason = availability.unavailableReason ?? 'unavailable';
        unavailableName = target.name;
      }
    } else {
      unavailableReason = 'offline';
    }

    deferDmChipSync = true;
    try {
      if (canReply) {
        setChatTarget(target, { announce: false });
      } else {
        if (chatTarget) {
          clearChatTarget({ announce: false });
        }
        chatChannels.setActiveDmPartner(normalizedId, { chatOpen: !chatBody.hidden });
        renderChatTarget();
      }
    } finally {
      deferDmChipSync = false;
    }
    renderChatDmThreads();
    applyChatLogFilter();
    updateUnread();

    if (unavailableReason) {
      reportUnavailableDm(unavailableReason, unavailableName);
    } else {
      const partnerName =
        target?.name ||
        chatChannels.getDmPartners(self?.id).find((p) => p.id === normalizedId)?.name ||
        normalizedId;
      announcer.announcePolite(t('chat.dmThreadSelectedAnnounce', { name: partnerName }), {
        dedupeKey: 'chat-dm-thread',
        forceRepeat: true,
      });
    }
  }

  chatDmThreads?.addEventListener('click', (event) => {
    const chip = event.target?.closest?.('.chat-dm-chip');
    if (!chip || !chatDmThreads.contains(chip)) return;
    selectDmPartnerChip(chip.dataset.dmPartner ?? '');
  });

  function renderChatScope({ nearbyCount = undefined } = {}) {
    if (!chatScopeBar || chatBody?.hidden) return;
    syncChatScopeControls({
      state: chatScopeRenderState,
      chatBodyHidden: Boolean(chatBody?.hidden),
      chatScopeBar,
      chatScopePills,
      chatScopeStatus,
      chatScopeStatusText,
      chatScopeStatusSr,
      chatScopeRoomBtn,
      chatScopeNearbyBtn,
      chatTabNearbyLabel,
      activeTab: chatChannels.getActiveTab(),
      dmActive: Boolean(chatTarget),
      isNearby: chatScope === 'nearby',
      nearbyCount: nearbyCount !== undefined ? nearbyCount : getNearbyChatCount(),
      privateZone: getActivePrivateZone(),
      localizeSpot,
      locale: getRosterLocaleKey(),
      t,
      silentMetres: SILENT_METRES,
    });
  }

  function setChatScope(nextScope, { announce = false } = {}) {
    const normalized = nextScope === 'nearby' ? 'nearby' : 'room';
    const changed = chatScope !== normalized;
    chatScope = normalized;
    if (changed && chatReplyTarget && (chatReplyTarget.dm || chatReplyTarget.scope !== chatScope)) {
      clearChatReplyTarget({ announce: false });
    }
    if (changed && !chatTarget && localTypingActive) {
      stopLocalTyping({ send: true });
      if (chatInput.value.trim().length > 0) {
        handleLocalChatInput();
      }
    }
    renderChatTarget();
    if (announce && changed) {
      const privateZone = getActivePrivateZone();
      announcer.announcePolite(
        chatScope === 'nearby'
          ? privateZone
            ? t('chat.scopePrivateAnnounce', {
                count: getNearbyChatCount(),
                name: localizeSpot(privateZone).name,
              })
            : t('chat.scopeNearbyAnnounce', { count: getNearbyChatCount(), metres: SILENT_METRES })
          : t('chat.scopeRoomAnnounce'),
        { dedupeKey: 'chat-scope', forceRepeat: true },
      );
    }
  }

  function renderChatTarget() {
    const isDmTab = chatChannels.getActiveTab() === 'dm';
    if (chatTarget) {
      const dmLabel = t('chat.dmTarget', { name: chatTarget.name });
      chatTargetBar.hidden = false;
      chatTargetBar.style.setProperty('--avatar-color', chatTarget.color);
      chatTargetLabel.textContent = dmLabel;
      chatInput.placeholder = t('chat.dmInputPlaceholder', { name: chatTarget.name });
      chatInput.setAttribute('aria-label', dmLabel);
      if (chatDmPrompt) chatDmPrompt.hidden = true;
    } else {
      chatTargetBar.hidden = true;
      chatTargetLabel.textContent = '';
      if (chatDmPrompt) chatDmPrompt.hidden = !isDmTab;
      if (isDmTab) {
        chatInput.placeholder = t('chat.dmSelectPlaceholder');
        chatInput.setAttribute('aria-label', t('chat.dmPrompt'));
      } else if (chatScope === 'nearby') {
        const privateZone = getActivePrivateZone();
        if (privateZone) {
          chatInput.placeholder = t('chat.privateInputPlaceholder');
          chatInput.setAttribute(
            'aria-label',
            t('chat.privateInputAria', { name: localizeSpot(privateZone).name }),
          );
        } else {
          chatInput.placeholder = t('chat.nearbyInputPlaceholder');
          chatInput.setAttribute(
            'aria-label',
            t('chat.nearbyInputAria', { metres: SILENT_METRES }),
          );
        }
      } else {
        chatInput.placeholder = t('chat.inputPlaceholder');
        chatInput.setAttribute('aria-label', t('chat.inputAria'));
      }
    }
    renderChatScope();
  }

  function setChatTarget(player, { announce = false } = {}) {
    if (!player) {
      clearChatTarget({ announce });
      return;
    }
    const prevTargetId = chatTarget?.id ?? null;
    if (localTypingActive && prevTargetId !== player.id) {
      stopLocalTyping();
    }
    if (
      chatReplyTarget &&
      (!chatReplyTarget.dm ||
        (chatReplyTarget.partnerId && chatReplyTarget.partnerId !== player.id))
    ) {
      clearChatReplyTarget({ announce: false });
    }
    chatTarget = { id: player.id, name: player.name, color: player.color };
    const partnerResult = chatChannels.setActiveDmPartner?.(player.id, {
      chatOpen: !chatBody.hidden,
    });
    const currentTab = chatChannels.getActiveTab();
    if (currentTab === 'room' || currentTab === 'nearby') {
      chatTabsController.setActiveTab('dm', { focus: false, notify: false });
      applyChatTabSelection('dm', { announce: false });
    } else {
      renderChatTarget();
      if (currentTab === 'dm') {
        if (!deferDmChipSync) {
          renderChatDmThreads();
        }
        if (!deferDmChipSync && partnerResult?.changed) {
          if (chatBody.hidden) {
            chatLogDirty = true;
          } else {
            applyChatLogFilter();
          }
        }
        updateUnread();
      }
    }
    if (announce) {
      announcer.announcePolite(t('chat.dmTarget', { name: chatTarget.name }), {
        dedupeKey: 'chat-target',
        forceRepeat: true,
      });
    }
  }

  function clearChatTarget({ announce = false } = {}) {
    const hadTarget = chatTarget !== null;
    if (localTypingActive && hadTarget) {
      stopLocalTyping();
    }
    if (chatReplyTarget?.dm) {
      clearChatReplyTarget({ announce: false });
    }
    chatTarget = null;
    const partnerResult = chatChannels.setActiveDmPartner?.(null, {
      chatOpen: !chatBody.hidden,
    });
    if (partnerResult?.changed && chatChannels.getActiveTab() === 'dm') {
      if (!deferDmChipSync) {
        renderChatDmThreads();
      }
      if (!deferDmChipSync) {
        if (chatBody.hidden) {
          chatLogDirty = true;
        } else {
          applyChatLogFilter();
        }
      }
      updateUnread();
    }
    renderChatTarget();
    if (announce && hadTarget) {
      if (isChatComposerBlocked()) {
        announcer.announcePolite(t('chat.dmCleared'), {
          dedupeKey: 'chat-target',
          forceRepeat: true,
        });
      } else if (chatScope === 'nearby') {
        const privateZone = getActivePrivateZone();
        announcer.announcePolite(
          privateZone
            ? t('chat.returnedToPrivate', { name: localizeSpot(privateZone).name })
            : t('chat.returnedToNearby', { metres: SILENT_METRES }),
          {
            dedupeKey: 'chat-target',
            forceRepeat: true,
          },
        );
      } else {
        announcer.announcePolite(t('chat.returnedToPublic'), {
          dedupeKey: 'chat-target',
          forceRepeat: true,
        });
      }
    }
  }

  function getUnavailableDmMessage(reason, name = '') {
    if (reason === 'blocked') {
      return name ? t('chat.recipientBlocked', { name }) : t('chat.recipientUnavailable');
    }
    if (reason === 'quiet') return t('quiet.unavailableTitle');
    if (reason === 'busy') return t('presence.busyUnavailableTitle');
    if (reason === 'offline') return t('chat.recipientOffline');
    return t('chat.recipientUnavailable');
  }

  function reportUnavailableDm(reason, name = '') {
    const message = getUnavailableDmMessage(reason, name);
    showChatStatus(message);
    announcer.announcePolite(message, {
      dedupeKey: 'chat-reply-unavailable',
      forceRepeat: true,
    });
  }

  function startDirectMessage(id) {
    const target = others.get(id);
    if (!target) {
      reportUnavailableDm('offline');
      return;
    }
    const availability = projectVisitorAvailability(target, { blockedPeers });
    if (!availability.canMessage) {
      reportUnavailableDm(availability.unavailableReason ?? 'unavailable', target.name);
      return;
    }
    setChatTarget(target, { announce: true });
    setChatOpen(true);
    const details = roster.closest('details');
    if (details) details.open = false;
    chatInput.focus();
  }

  function updateChatAlertButton() {
    const on = Boolean(chatAlertsEnabled);
    syncToggleButton(chatAlertToggle, {
      pressed: on,
      state: on ? 'on' : 'off',
      ariaLabel: t('chat.alertAria'),
      title: on ? t('chat.alertOnTitle') : t('chat.alertOffTitle'),
    });
  }

  function setChatAlertsEnabled(enabled, { persist = false, announce = false } = {}) {
    chatAlertsEnabled = Boolean(enabled);
    if (persist) {
      writeStorage(AUDIO_STORAGE_KEYS.chatAlerts, chatAlertsEnabled ? 'on' : 'off');
    }
    updateChatAlertButton();
    if (announce) {
      announcer.announcePolite(
        chatAlertsEnabled ? t('chat.alertEnabledAnnounce') : t('chat.alertDisabledAnnounce'),
      );
    }
  }

  function refreshChatLocale() {
    if (chatBody.hidden) {
      chatLogDirty = true;
    } else {
      const opts = { t, formatChatTime, locale: getLocale() };
      if (typeof chatLogLiveRegion !== 'undefined') {
        chatLogLiveRegion.runSilentUpdate(() => {
          refreshChatLogLocale(chatLog, opts);
        });
      } else {
        refreshChatLogLocale(chatLog, opts);
      }
    }
    updateChatAlertButton();
    renderChatTarget();
    if (typeof renderChatReplyTarget === 'function') {
      renderChatReplyTarget();
    }
    if (typeof renderPinnedMessagesBar === 'function') {
      renderPinnedMessagesBar();
    }
    if (typeof renderChatDmThreads === 'function') {
      renderChatDmThreads();
    }
    updateChatEmptyState();
    syncChatTabBadges();
    updateChatJumpLatest();
    renderChatTyping({ announce: false });
    if (typeof offlineChatOutbox !== 'undefined' && offlineChatOutbox) {
      offlineChatOutbox.render();
    }
  }

  const MAX_COHOSTS = 5;

  const DEFAULT_ROOM_SETTINGS = {
    unlisted: false,
    locked: false,
    hasPasscode: false,
    isHost: false,
    isCoHost: false,
    hostId: null,
    coHostIds: [],
    bannedList: [],
    topic: '',
    micsLocked: false,
    camerasLocked: false,
    chatPaused: false,
  };
  let roomSettings = { ...DEFAULT_ROOM_SETTINGS };

  function trimStr(v) {
    return typeof v === 'string' ? v.trim() : '';
  }

  function normalizeRoomSettings(raw) {
    if (!raw || typeof raw !== 'object') return { ...DEFAULT_ROOM_SETTINGS };
    const hostId = trimStr(raw.hostId) || null;
    const coHostIds = Array.isArray(raw.coHostIds)
      ? [...new Set(raw.coHostIds.map(trimStr).filter((id) => id && id !== hostId))].slice(
          0,
          MAX_COHOSTS,
        )
      : [];
    const bannedList = Array.isArray(raw.bannedList)
      ? raw.bannedList
          .filter((e) => e && typeof e === 'object' && trimStr(e.banId))
          .map((e) => ({
            banId: trimStr(e.banId),
            name: trimStr(e.name),
            byName: trimStr(e.byName),
            bannedAt: Number.isFinite(e.bannedAt) ? e.bannedAt : 0,
          }))
      : [];
    return {
      unlisted: Boolean(raw.unlisted),
      locked: Boolean(raw.locked),
      hasPasscode: Boolean(raw.hasPasscode),
      isHost: Boolean(raw.isHost),
      isCoHost: Boolean(raw.isCoHost) && !raw.isHost,
      hostId,
      coHostIds,
      bannedList,
      topic: trimStr(raw.topic),
      micsLocked: Boolean(raw.micsLocked),
      camerasLocked: Boolean(raw.camerasLocked),
      chatPaused: Boolean(raw.chatPaused),
    };
  }

  function getActiveRoomHostId() {
    return !isAutoOverflowRoom(getActiveRoomId()) ? roomSettings.hostId : null;
  }

  function isPlayerRoomHost(playerId) {
    const activeHostId = getActiveRoomHostId();
    return Boolean(activeHostId && playerId && playerId === activeHostId);
  }

  function isPlayerRoomCoHost(playerId) {
    if (isAutoOverflowRoom(getActiveRoomId()) || !playerId) return false;
    return Array.isArray(roomSettings.coHostIds) && roomSettings.coHostIds.includes(playerId);
  }

  function isHostInCustomRoom() {
    return !isAutoOverflowRoom(getActiveRoomId()) && Boolean(roomSettings.isHost);
  }

  function isModeratorInCustomRoom() {
    return (
      !isAutoOverflowRoom(getActiveRoomId()) &&
      (Boolean(roomSettings.isHost) || Boolean(roomSettings.isCoHost))
    );
  }

  function getCoHostCount() {
    return Array.isArray(roomSettings.coHostIds) ? roomSettings.coHostIds.length : 0;
  }

  function getConnectedCoHosts() {
    if (isAutoOverflowRoom(getActiveRoomId()) || !Array.isArray(roomSettings.coHostIds)) {
      return [];
    }
    return roomSettings.coHostIds.map((id) => {
      if (self && self.id === id) {
        return { id, name: self.name || id };
      }
      const peer = others.get(id);
      return { id, name: peer?.name || id };
    });
  }

  function isRoomMicsLockedForSelf() {
    return (
      !isAutoOverflowRoom(getActiveRoomId()) &&
      Boolean(roomSettings.micsLocked) &&
      !isModeratorInCustomRoom()
    );
  }

  function isRoomCamerasLockedForSelf() {
    return (
      !isAutoOverflowRoom(getActiveRoomId()) &&
      Boolean(roomSettings.camerasLocked) &&
      !isModeratorInCustomRoom()
    );
  }

  function stopLocalCameraForHostLock() {
    webcamRuntime?.stopSettingsPreview({ clearError: true });
    if (webcamRuntime?.rtc.enabled || webcamRuntime?.rtc.pending) {
      webcamRuntime.rtc.disable({ notifyServer: false });
    }
    updateCameraButton();
  }

  function notifyCameraLockedByHost() {
    const title = t('moderation.cameraLockedTitle');
    const detail = t('moderation.cameraLockedDetail');
    showToast(title, detail, {
      iconId: 'icon-webcam',
      key: 'camera-locked',
      scope: 'room',
    });
    announcer.announcePolite(`${title}. ${detail}`, {
      dedupeKey: 'camera-locked',
      forceRepeat: true,
    });
  }

  function isRoomChatPausedForSelf() {
    return (
      !isAutoOverflowRoom(getActiveRoomId()) &&
      Boolean(roomSettings.chatPaused) &&
      !isModeratorInCustomRoom()
    );
  }

  let roomModerationBanner = null;
  let chatPausedBanner = null;

  function ensureRoomModerationBanner() {
    if (roomModerationBanner) return roomModerationBanner;
    if (!hudStack || typeof document?.createElement !== 'function') return null;
    const el = document.createElement('div');
    el.id = 'room-moderation-banner';
    el.className = 'chat-room-topic chat-room-topic-text room-moderation-banner plaque';
    el.setAttribute('role', 'region');
    el.setAttribute('aria-label', t('moderation.bannerRegionAria'));
    el.hidden = true;
    const anchor = spotlightZoneBadge?.nextSibling ?? activeSpeakerPill ?? null;
    if (anchor && anchor.parentNode === hudStack) {
      hudStack.insertBefore(el, anchor);
    } else {
      hudStack.append(el);
    }
    roomModerationBanner = el;
    return el;
  }

  function ensureChatPausedBanner() {
    if (chatPausedBanner) return chatPausedBanner;
    if (!chatBody || typeof document?.createElement !== 'function') return null;
    const el = document.createElement('p');
    el.id = 'chat-paused-banner';
    el.className = 'chat-room-topic chat-room-topic-text chat-paused-banner';
    el.hidden = true;
    const anchor = chatOutboxBar?.parentNode === chatBody ? chatOutboxBar : chatForm;
    if (anchor && anchor.parentNode === chatBody) {
      chatBody.insertBefore(el, anchor);
    } else {
      chatBody.append(el);
    }
    chatPausedBanner = el;
    return el;
  }

  function stopLocalMicForHostLock() {
    releaseTouchPttHold('all');
    const activeVoice = getVoice();
    if (activeVoice?.stopMic) {
      activeVoice.stopMic('', null, { notifyServer: false });
    } else if (micState !== 'off') {
      showMic('off');
    }
  }

  function notifyMicLockedByHost() {
    const title = t('moderation.micLockedTitle');
    const detail = t('moderation.micLockedDetail');
    showToast(title, detail, {
      iconId: 'icon-mic-muted',
      key: 'host-mic-locked',
      scope: 'room',
    });
    announcer.announcePolite(detail, { dedupeKey: 'host-mic-locked', forceRepeat: true });
  }

  function syncRoomModerationUI() {
    const customRoom = !isAutoOverflowRoom(getActiveRoomId());
    const micsLocked = customRoom && Boolean(roomSettings.micsLocked);
    const chatPaused = customRoom && Boolean(roomSettings.chatPaused);
    const isHost = customRoom && (Boolean(roomSettings.isHost) || Boolean(roomSettings.isCoHost));
    const micLockedForSelf = micsLocked && !isHost;

    if (micButton) {
      setElementDisabled(micButton, micLockedForSelf, {
        doc: document,
        candidates: [voiceButton, audioButton, hudTitle],
      });
    }
    if (touchPttButton) {
      setElementDisabled(touchPttButton, micLockedForSelf, {
        doc: document,
        candidates: [voiceButton, audioButton, hudTitle],
      });
    }

    const banner = micsLocked || chatPaused ? ensureRoomModerationBanner() : roomModerationBanner;
    if (banner) {
      banner.setAttribute('aria-label', t('moderation.bannerRegionAria'));
      if (micsLocked || chatPaused) {
        let key;
        if (micsLocked && chatPaused) {
          key = isHost ? 'moderation.hostMicsAndChatBanner' : 'moderation.micsAndChatBanner';
        } else if (micsLocked) {
          key = isHost ? 'moderation.hostMicsLockedBanner' : 'moderation.micsLockedBanner';
        } else {
          key = isHost ? 'moderation.hostChatPausedBanner' : 'moderation.chatPausedBanner';
        }
        banner.textContent = t(key);
        banner.dataset.micsLocked = String(micsLocked);
        banner.dataset.chatPaused = String(chatPaused);
        banner.hidden = false;
      } else {
        banner.textContent = '';
        delete banner.dataset.micsLocked;
        delete banner.dataset.chatPaused;
        banner.hidden = true;
      }
    }

    const chatBanner = chatPaused ? ensureChatPausedBanner() : chatPausedBanner;
    if (chatBanner) {
      if (chatPaused) {
        chatBanner.textContent = t(
          isHost ? 'moderation.chatPausedHostInline' : 'moderation.chatPausedInline',
        );
        chatBanner.hidden = false;
      } else {
        chatBanner.textContent = '';
        chatBanner.hidden = true;
      }
    }
  }

  function resetRoomModerationUI() {
    if (micButton) micButton.disabled = false;
    if (touchPttButton) touchPttButton.disabled = false;
    if (roomModerationBanner) {
      roomModerationBanner.textContent = '';
      delete roomModerationBanner.dataset.micsLocked;
      delete roomModerationBanner.dataset.chatPaused;
      roomModerationBanner.hidden = true;
    }
    if (chatPausedBanner) {
      chatPausedBanner.textContent = '';
      chatPausedBanner.hidden = true;
    }
  }

  function sendModPacket(payload, ownerOnly = false) {
    if (!(ownerOnly ? isHostInCustomRoom() : isModeratorInCustomRoom())) return;
    if (socket?.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify(payload));
  }

  function requestHostMutePeer(targetId) {
    if (targetId) sendModPacket({ type: 'mute_peer', targetId });
  }

  function requestHostMuteAll() {
    sendModPacket({ type: 'mute_all' });
  }

  function isLocalHostUnavailableForGather() {
    return Boolean(quietMode || self?.quietMode || self?.status === 'busy');
  }

  function requestHostGatherAll() {
    if (!isModeratorInCustomRoom() || socket?.readyState !== WebSocket.OPEN) return;
    if (isLocalHostUnavailableForGather()) {
      showToast(t('gather.hostUnavailableTitle'), t('gather.hostUnavailableDetail'), {
        key: 'gather-rejected',
        scope: 'room',
      });
      return;
    }
    markLocalActivity();
    socket.send(JSON.stringify({ type: 'gather_all' }));
  }

  function requestHostLowerHand(targetId) {
    if (targetId) sendModPacket({ type: 'lower_hand', targetId });
  }

  function requestHostLowerAllHands() {
    sendModPacket({ type: 'lower_hand', all: true });
  }

  function showHostTransferRejected(reason) {
    let detailKey = 'moderation.hostTransferFailedDetail';
    if (reason === 'offline') detailKey = 'moderation.hostTransferOfflineDetail';
    else if (reason === 'rate_limited') detailKey = 'moderation.hostTransferRateLimitedDetail';
    else if (reason === 'target_not_found') detailKey = 'moderation.hostTransferDepartedDetail';
    else if (reason === 'target_blocked') detailKey = 'moderation.hostTransferBlockedDetail';
    else if (reason === 'not_host') detailKey = 'moderation.hostTransferNotHostDetail';
    const title = t('moderation.hostTransferFailedTitle');
    const detail = t(detailKey);
    showToast(title, detail, {
      key: 'host-transfer-rejected',
      scope: 'room',
    });
    announcer.announcePolite(`${title}. ${detail}`, {
      dedupeKey: 'host-transfer-rejected',
      forceRepeat: true,
    });
  }

  function requestHostTransfer(targetId) {
    if (!targetId) return;
    if (!isHostInCustomRoom()) {
      showHostTransferRejected('not_host');
      return;
    }
    if (blockedPeers.has(targetId)) {
      showHostTransferRejected('target_blocked');
      return;
    }
    if (socket?.readyState !== WebSocket.OPEN) {
      showHostTransferRejected('offline');
      return;
    }
    socket.send(JSON.stringify({ type: 'transfer_host', targetId }));
  }

  function requestHostSetCoHost(targetId, enabled) {
    if (targetId) sendModPacket({ type: 'set_cohost', targetId, enabled: Boolean(enabled) }, true);
  }

  function requestHostKickPeer(targetId) {
    if (targetId) sendModPacket({ type: 'kick', targetId });
  }

  function requestHostBanPeer(targetId) {
    if (targetId) sendModPacket({ type: 'ban_peer', targetId });
  }

  function requestHostUnbanPeer(banId) {
    if (banId) sendModPacket({ type: 'unban_peer', banId });
  }

  function syncHostNameplates() {
    if (self) {
      world.setLocalHost?.(isPlayerRoomHost(self.id));
      world.setLocalCoHost?.(isPlayerRoomCoHost(self.id));
    }
    for (const id of others.keys()) {
      world.setHost?.(id, isPlayerRoomHost(id));
      world.setCoHost?.(id, isPlayerRoomCoHost(id));
    }
  }

  function refreshHostModerationUI() {
    rosterUi?.updateAllVoices();
    syncOpenVisitorCard();
    syncHostNameplates();
  }

  function wireRoomSwitcherPopoverListeners() {
    rosterSoloInvite?.addEventListener('click', handleInviteClick);
    rosterSoloMap?.addEventListener('click', (event) => {
      event.stopPropagation();
      overlayManager.open('district-map', { opener: presenceSummary ?? mapToggle });
    });
    statusPicker?.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-status]');
      if (!btn || !self) return;
      const nextStatus = btn.dataset.status;
      if (!isValidPresenceStatus(nextStatus)) return;
      markLocalActivity();
      if (nextStatus === 'active') {
        selectedStatusDuration = 'none';
        sendPresenceStatus(nextStatus, false, { statusExpiresAt: null });
      } else {
        const nextStatusExpiresAt =
          selectedStatusDuration !== 'none'
            ? computeStatusExpiresAt(selectedStatusDuration)
            : normalizeStatusExpiresAt(self.statusExpiresAt);
        sendPresenceStatus(nextStatus, false, { statusExpiresAt: nextStatusExpiresAt });
      }
      announcePresenceStatus(nextStatus);
    });
    statusAutoClear?.addEventListener('change', () => {
      if (!self) return;
      markLocalActivity();
      clearCustomStatusDebounce();
      selectedStatusDuration = statusAutoClear.value || 'none';
      const nextStatusExpiresAt = computeStatusExpiresAt(selectedStatusDuration);
      sendPresenceStatus(self.status, false, { statusExpiresAt: nextStatusExpiresAt });
    });
    customStatusEmoji?.addEventListener('change', () => {
      if (!self) return;
      markLocalActivity();
      clearCustomStatusDebounce();
      sendPresenceStatus(self.status, false, {
        statusEmoji: customStatusEmoji.value,
        statusText: customStatusInput ? customStatusInput.value : self.statusText,
      });
    });
    customStatusInput?.addEventListener('focus', () => {
      clearInput();
    });
    customStatusInput?.addEventListener('input', () => {
      if (!self) return;
      markLocalActivity();
      if (customStatusClear) {
        const hasDraft = Boolean(
          normalizeCustomStatusEmoji(customStatusEmoji?.value ?? self.statusEmoji) ||
            normalizeCustomStatusText(customStatusInput.value),
        );
        setElementHidden(customStatusClear, !hasDraft, {
          doc: document,
          candidates: [customStatusInput],
          fallback: focusWorld,
        });
      }
      clearCustomStatusDebounce();
      customStatusDebounceTimer = setTimeout(() => {
        customStatusDebounceTimer = null;
        if (!self) return;
        sendPresenceStatus(self.status, false, { statusText: customStatusInput.value });
      }, 350);
    });
    customStatusInput?.addEventListener('blur', () => {
      if (!self) return;
      clearCustomStatusDebounce();
      sendPresenceStatus(self.status, false, { statusText: customStatusInput.value });
    });
    customStatusInput?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        clearCustomStatusDebounce();
        if (self) {
          sendPresenceStatus(self.status, false, { statusText: customStatusInput.value });
        }
        restoreFocusBeforeHide(customStatusInput, {
          doc: document,
          candidates: [presenceSummary, customStatusEmoji, ...statusPickerButtons],
          fallback: focusWorld,
        });
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        restoreFocusBeforeHide(customStatusInput, {
          doc: document,
          candidates: [presenceSummary, customStatusEmoji, ...statusPickerButtons],
          fallback: focusWorld,
        });
      }
    });
    customStatusClear?.addEventListener('click', () => {
      if (!self) return;
      markLocalActivity();
      clearCustomStatusDebounce();
      if (customStatusInput) customStatusInput.value = '';
      if (customStatusEmoji) customStatusEmoji.value = '';
      const clearExpiry = normalizePresenceStatus(self.status) === 'active';
      if (clearExpiry) {
        selectedStatusDuration = 'none';
      }
      sendPresenceStatus(self.status, false, {
        statusText: '',
        statusEmoji: '',
        ...(clearExpiry ? { statusExpiresAt: null } : null),
      });
    });
    customStatusPresets?.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-preset-id]');
      if (!btn || !self) return;
      const preset = customStatusPresetById.get(btn.dataset.presetId);
      if (!preset) return;
      markLocalActivity();
      clearCustomStatusDebounce();
      const presetText = t(preset.labelKey);
      if (customStatusInput) customStatusInput.value = presetText;
      if (customStatusEmoji) customStatusEmoji.value = preset.emoji;
      selectedStatusDuration = preset.defaultDuration ?? 'none';
      const nextStatusExpiresAt = computeStatusExpiresAt(selectedStatusDuration);
      const prevEffective = resolveEffectivePresence(self.status, self.afk);
      sendPresenceStatus(preset.status, false, {
        statusText: presetText,
        statusEmoji: preset.emoji,
        statusExpiresAt: nextStatusExpiresAt,
      });
      const nextEffective = resolveEffectivePresence(self.status, self.afk);
      if (nextEffective !== prevEffective) {
        announcePresenceStatus(nextEffective);
      }
    });
  }

  const ensureHudRoomSwitcher = createDeferredLoader(
    () =>
      Promise.all([import('./hud-room-switcher.css'), import('./hud-room-switcher.js')]).then(
        ([
          ,
          {
            mountRoomSwitcherPopover,
            createHudRoomSwitcherController,
            createHudRosterUiController,
          },
        ]) => {
          if (!roomSwitcherPopoverMounted) {
            const popoverEl = mountRoomSwitcherPopover(hudRoomSwitcher);
            if (popoverEl && getLocale() !== 'en') {
              applyStaticLocale(popoverEl);
            }
            hudRoomPopoverTitle = get('hud-room-popover-title');
            roomPresenceTabVisitors = get('room-presence-tab-visitors');
            roomPresenceTabRooms = get('room-presence-tab-rooms');
            roomPresencePanelVisitors = get('room-presence-panel-visitors');
            roomPresencePanelRooms = get('room-presence-panel-rooms');
            roster = get('roster');
            rosterSearchInput = get('roster-search');
            rosterSearchClear = get('roster-search-clear');
            rosterEmpty = get('roster-empty');
            rosterSoloEmpty = get('roster-solo-empty');
            rosterSoloInvite = get('roster-solo-invite');
            rosterSoloMap = get('roster-solo-map');
            statusPicker = get('status-picker');
            statusPickerButtons = statusPicker
              ? Array.from(statusPicker.querySelectorAll('[data-status]'))
              : [];
            customStatusEmoji = get('custom-status-emoji');
            customStatusInput = get('custom-status-input');
            customStatusClear = get('custom-status-clear');
            customStatusPresets = get('custom-status-presets');
            customStatusPresetButtons = customStatusPresets
              ? Array.from(customStatusPresets.querySelectorAll('[data-preset-id]'))
              : [];
            statusAutoClear = get('status-auto-clear');
            statusExpiryHint = get('status-expiry-hint');
            voiceRangeHint = get('voice-range-hint');
            quietRosterHint = get('quiet-roster-hint');
            connectionQuality = get('connection-quality');
            connectionQualityTier = get('connection-quality-tier');
            connectionQualityRtt = get('connection-quality-rtt');

            roomPresenceTabs = createSettingsTabsController({
              initialTab: 'visitors',
              tabs: [
                {
                  id: 'visitors',
                  button: roomPresenceTabVisitors,
                  panel: roomPresencePanelVisitors,
                },
                { id: 'rooms', button: roomPresenceTabRooms, panel: roomPresencePanelRooms },
              ],
            });
            privateZoneHud.setVoiceRangeHintEl(voiceRangeHint);
            if (rosterSoloInvite) {
              overlayManager.attachTrigger('invite-share', rosterSoloInvite);
            }
            wireRoomSwitcherPopoverListeners();

            rosterUi = createHudRosterUiController({
              doc: document,
              rosterEl: roster,
              rosterSearchInput,
              rosterSearchClear,
              rosterEmpty,
              rosterSoloEmpty,
              getSelf: () => self,
              getOthers: () => others,
              blockedPeers,
              getVoice,
              getWayfinding: () => wayfinding,
              getMicState: () => micState,
              t,
              getRosterLocaleKey,
              presenceLabelFor,
              districtOf,
              localizeRegion,
              areaFor,
              createVoiceIcon,
              createVoiceIconGroup,
              isPlayerRoomHost,
              isPlayerRoomCoHost,
              isHostInCustomRoom,
              isModeratorInCustomRoom,
              getCoHostCount,
              focusWorld,
              clearInput,
              announcer,
              onOpenDistrictMap: ({ focusVisitorId }) => {
                overlayManager.open('district-map', {
                  focusVisitorId,
                  tab: 'visitors',
                  opener: mapToggle,
                });
              },
              onUpdatePresenceHandBadge: updatePresenceHandBadge,
              onRenderChatScope: (opts) => renderChatScope(opts),
              onRenderMicStatus: (opts) => renderMicStatus(opts),
              onSyncActiveSpeakerHud: (opts) => activeSpeakerHud.sync(opts),
              onSyncOpenVisitorCard: (id) => syncOpenVisitorCard(id),
              locateVisitor,
              toggleFollowVisitor,
              requestTeleport,
              startDirectMessage,
              requestRing,
              syncVisitorMute,
              setPeerBlocked,
              requestHostMutePeer,
              requestHostLowerHand,
              requestHostTransfer,
              requestHostSetCoHost,
              requestHostKickPeer,
              requestHostBanPeer,
            });

            hudRoomController = createHudRoomSwitcherController({
              switcherEl: hudRoomSwitcher,
              summaryEl: hudRoomSummary,
              labelEl: hudRoomLabel,
              titleEl: hudRoomPopoverTitle,
              formatRoomName,
              findNextOpenOverflowRoom,
              onCancelReconnect: () => reconnect.cancel(),
              onSwitchFailed: () => {
                if (self && (!socket || socket.readyState !== WebSocket.OPEN)) {
                  reconnect.handleDisconnect();
                }
              },
              onClosePopover: () =>
                overlayManager.close('room-switcher', { reason: 'programmatic' }),
              onPromoteSocket: promoteRoomSocket,
              onFetchRoomOccupancy: () => void fetchRoomOccupancy(),
              onUpdateRoomSettings: (patch) => {
                if (socket?.readyState === WebSocket.OPEN && patch && typeof patch === 'object') {
                  socket.send(JSON.stringify({ type: 'room_settings', ...patch }));
                }
              },
              onGatherAll: requestHostGatherAll,
              onMuteAll: requestHostMuteAll,
              onLowerAllHands: requestHostLowerAllHands,
              onRemoveCoHost: (targetId) => requestHostSetCoHost(targetId, false),
              onUnbanPeer: requestHostUnbanPeer,
              onToggleFavoriteRoom: toggleFavoriteRoom,
              onRemoveSavedRoom: removeSavedRoom,
              onShowToast: showToast,
              onAnnounce: (text, dedupeKey) => announcer.announcePolite(text, { dedupeKey }),
              announcer,
              getState: () => {
                savedRoomsState = loadSavedRooms(getLocalStorage());
                return {
                  hasSelf: Boolean(self),
                  sessionName,
                  activeRoomId: getActiveRoomId(),
                  roomSummary: getRoomSummary(),
                  roomFetchFailed: getRoomFetchFailed(),
                  roomSettings,
                  coHosts: getConnectedCoHosts(),
                  favoriteRooms: savedRoomsState.favoriteRooms,
                  recentRooms: savedRoomsState.recentRooms,
                  quietMode: Boolean(quietMode || self?.quietMode),
                  selfStatus: self?.status ?? 'active',
                  localOccupancy: self
                    ? {
                        players: 1 + others.size,
                        occupantPreview: [self.name, ...Array.from(others.values(), (p) => p.name)]
                          .filter((name) => typeof name === 'string' && name.trim())
                          .slice(0, 4),
                      }
                    : null,
                };
              },
            });

            roomSwitcherPopoverMounted = true;
            updateStatusPickerUI();
            updateQuietModeUI();
            renderConnectionQuality();
          }
          return hudRoomController;
        },
      ),
    {
      fallback: null,
      triggers: () => [hudRoomSummary].filter(Boolean),
      logLabel: 'room switcher',
      onError() {
        if (hudRoomSwitcher?.open) {
          overlayManager.close('room-switcher', { reason: 'programmatic' });
        }
        showHudDeferredLoadError('room', () => {
          overlayManager.open('room-switcher', { opener: hudRoomSummary });
        });
      },
    },
  );

  function updateHudRoomBadge() {
    if (hudRoomController) {
      hudRoomController.render({ announce: false });
      return;
    }
    const label = formatRoomName(getActiveRoomId());
    if (hudRoomLabel) hudRoomLabel.textContent = label;
    if (hudRoomPopoverTitle) hudRoomPopoverTitle.textContent = label;
  }

  function loadCharacterShortcutsPref() {
    return readStorage(SHORTCUTS_STORAGE_KEY) !== 'off';
  }

  function saveCharacterShortcutsPref(enabled) {
    writeStorage(SHORTCUTS_STORAGE_KEY, enabled ? 'on' : 'off');
  }

  let characterShortcutsEnabled = loadCharacterShortcutsPref();

  function canUseCharacterShortcuts(event) {
    if (overlayManager.hasOpenOverlay()) return false;
    return canUseCharacterShortcutsForContext(event, {
      enabled: characterShortcutsEnabled,
      activeElement: document.activeElement,
      pointerLockElement: document.pointerLockElement,
      canvas,
      body: document.body,
      hudTitle,
    });
  }

  function updateShortcutsUI() {
    const on = characterShortcutsEnabled;
    syncToggleButton(shortcutsButton, {
      pressed: on,
      state: on ? 'on' : 'off',
      label: t('hud.shortcuts'),
      labelEl: shortcutsLabel,
      ariaLabel: null,
    });
    walkHint.replaceChildren();
    if (on) {
      for (const key of ['W', 'A', 'S', 'D']) {
        const kbd = document.createElement('kbd');
        kbd.textContent = key;
        walkHint.append(kbd);
      }
      walkHint.append(document.createTextNode(` ${t('controls.walk')}`));
    } else {
      const kbd = document.createElement('kbd');
      kbd.textContent = t('controls.arrows');
      walkHint.append(kbd, document.createTextNode(` ${t('controls.walk')}`));
    }
    for (const hint of charShortcutHints) {
      hint.hidden = !on;
    }
    if (activeAction) setPrompt(activeAction, activeActionIndex, actionCandidates.length || 1);
  }

  function setCharacterShortcuts(enabled, { persist = false } = {}) {
    characterShortcutsEnabled = enabled;
    if (persist) saveCharacterShortcutsPref(enabled);
    if (!enabled) clearInput();
    updateShortcutsUI();
  }

  const NPC_TALK_CELEBRATE = {
    crystal: 'crystal_shimmer',
    lantern: 'lanterns',
    conductor: 'station_bell',
    market: 'supermarket_chime',
    meeting: 'meeting_slide',
    coach: 'confetti_swirl',
    coffee: 'tunnel_glow',
    trumpet: 'firework_warm',
    singer: 'firework_warm',
    guitar: 'petal_whirl',
    violin: 'petal_whirl',
    accordion: 'petal_whirl',
    maracas: 'petal_whirl',
  };

  function playNotes(
    notes = [293.66, 369.99, 440.0, 587.33],
    wave = 'celesta',
    step = 0.065,
    dur = 0.85,
  ) {
    cocoAudio.playNotes(notes, wave, step, dur);
  }

  function playBell() {
    cocoAudio.playBell();
  }

  function updateAudioButton() {
    const on = cocoAudio.active;
    const state = on ? 'on' : 'off';
    const label = t('hud.music');
    if (audioButton) {
      syncToggleButton(audioButton, {
        pressed: on,
        state,
        label,
        labelEl: audioLabel,
        ariaLabel: null,
      });
    }
    syncToggleButton(settingsAudioButton, {
      pressed: on,
      state,
      label,
      labelEl: settingsAudioLabel,
      ariaLabel: null,
    });
  }
  cocoAudio.onStateChange(updateAudioButton);
  cocoAudio.onNpcPhrase?.((agent, kind, gain) => world.npcs?.pulsePhrase(agent, kind, gain));
  updateAudioButton();

  function syncVolumeControls() {
    const musicPct = Math.round(cocoAudio.musicVolume * 100);
    if (musicVolumeInput) musicVolumeInput.value = String(musicPct);
    if (musicVolumeValue) musicVolumeValue.textContent = `${musicPct}%`;
    if (musicDuckingInput) musicDuckingInput.checked = musicDuckingEnabled;
    renderMusicDuckingStatus();
    const sfxPct = Math.round(cocoAudio.sfxVolume * 100);
    if (sfxVolumeInput) sfxVolumeInput.value = String(sfxPct);
    if (sfxVolumeValue) sfxVolumeValue.textContent = `${sfxPct}%`;
    const voicePct = Math.round(getVoiceVolume() * 100);
    if (voiceVolumeInput) voiceVolumeInput.value = String(voicePct);
    if (voiceVolumeValue) voiceVolumeValue.textContent = `${voicePct}%`;
    if (micModeSelect) micModeSelect.value = getSavedMicMode();
  }

  function syncCameraControls() {
    const pct = Math.round(getLookSensitivity() * 100);
    if (lookSensitivityInput) lookSensitivityInput.value = String(pct);
    if (lookSensitivityValue) lookSensitivityValue.textContent = `${pct}%`;
    if (invertYInput) invertYInput.checked = getInvertY();
  }

  let touchPttPointerId = null;
  let touchPttKeyHeld = false;
  let touchPttToggled = false;
  let suppressTouchPttClick = false;
  let suppressTouchPttClickTimer = null;
  let lastTouchPttLive = false;

  function clearTouchPttClickSuppression() {
    if (suppressTouchPttClickTimer !== null) {
      clearTimeout(suppressTouchPttClickTimer);
      suppressTouchPttClickTimer = null;
    }
    suppressTouchPttClick = false;
  }

  function scheduleTouchPttClickSuppressionReset() {
    if (suppressTouchPttClickTimer !== null) {
      clearTimeout(suppressTouchPttClickTimer);
    }
    suppressTouchPttClickTimer = setTimeout(() => {
      suppressTouchPttClickTimer = null;
      suppressTouchPttClick = false;
    }, 0);
  }

  function notifyMicUnavailableInQuietMode() {
    showMic('off', t('quiet.unavailableTitle'), 'quiet.unavailableTitle');
  }

  function activateTouchPtt(isStillActive) {
    if (quietMode) {
      notifyMicUnavailableInQuietMode();
      return;
    }
    if (isRoomMicsLockedForSelf()) {
      notifyMicLockedByHost();
      return;
    }
    const activeVoice = getVoice();
    if (activeVoice) {
      activeVoice.setPushToTalk(true);
    } else {
      const pending =
        getVoiceInitPromise() ??
        (self || socket
          ? initVoiceForConnection(socket, {
              trigger: touchPttButton,
              onRetry: () => {
                void initVoiceForConnection(socket, { trigger: touchPttButton });
              },
            })
          : null);
      void pending?.then((v) => {
        if (v && isStillActive()) v.setPushToTalk(true);
      });
    }
  }

  function isTouchPttKey(event) {
    return event.code === 'Space' || event.key === ' ' || event.key === 'Enter';
  }

  function releaseTouchPttHold(scope = 'all', pointerId = touchPttPointerId) {
    const releasePointer = scope === 'all' || scope === 'pointer';
    const releaseKeyboard = scope === 'all' || scope === 'keyboard';
    const releaseToggle = scope === 'all' || scope === 'toggle';
    let released = false;

    if (releasePointer && touchPttPointerId !== null) {
      if (pointerId === null || pointerId === touchPttPointerId) {
        const activeId = touchPttPointerId;
        touchPttPointerId = null;
        released = true;
        try {
          if (touchPttButton?.hasPointerCapture?.(activeId)) {
            touchPttButton.releasePointerCapture(activeId);
          }
        } catch {}
      }
    }

    if (releaseKeyboard && touchPttKeyHeld) {
      touchPttKeyHeld = false;
      released = true;
    }

    if (releaseToggle && touchPttToggled) {
      touchPttToggled = false;
      released = true;
    }

    if (scope === 'all') {
      clearTouchPttClickSuppression();
    } else if (released && suppressTouchPttClick) {
      scheduleTouchPttClickSuppressionReset();
    }

    if (!released) return;
    if (touchPttPointerId === null && !touchPttKeyHeld && !touchPttToggled) {
      getVoice()?.setPushToTalk(false);
    }
  }

  function syncTouchPttUI() {
    const visible = coarsePointer.matches && getSavedMicMode() === 'ptt';
    if (touchPttButton) touchPttButton.hidden = !visible;
    if (!visible) {
      if (
        touchPttPointerId !== null ||
        touchPttKeyHeld ||
        touchPttToggled ||
        suppressTouchPttClick
      ) {
        releaseTouchPttHold('all');
      }
      lastTouchPttLive = false;
      announcer.resetKey('touch-ptt');
    }
    const isLive = micState === 'on';
    if (touchPttButton) {
      touchPttButton.dataset.state = micState;
      touchPttButton.setAttribute('aria-pressed', String(isLive));
    }
    if (touchPttLabel) touchPttLabel.textContent = t('touch.pttHold');
    if (visible && isLive !== lastTouchPttLive) {
      lastTouchPttLive = isLive;
      if (isLive) {
        announcer.announcePolite(t('touch.pttLive'), { dedupeKey: 'touch-ptt' });
      } else if (micState === 'standby') {
        announcer.announcePolite(t('voice.pttStandbyTouch'), { dedupeKey: 'touch-ptt' });
      } else {
        announcer.resetKey('touch-ptt');
      }
    }
  }

  function updateMicHint() {
    if (!micHint) return;
    micHint.replaceChildren();
    if (getSavedMicMode() === 'ptt') {
      const kbd = document.createElement('kbd');
      kbd.textContent = getActivePttKeyLabel();
      micHint.append(kbd, document.createTextNode(` ${t('controls.ptt')}`));
    } else {
      const kbdV = document.createElement('kbd');
      kbdV.textContent = 'V';
      micHint.append(kbdV, document.createTextNode(` ${t('controls.mute')}`));
    }
    if (micHintWrapper) {
      micHintWrapper.hidden = !characterShortcutsEnabled;
    }
  }

  const micLevelRenderer = {
    render: (level, options) => hudMicLevelRenderer?.render(level, options),
    flush: () => hudMicLevelRenderer?.flush(),
    reset: () => hudMicLevelRenderer?.reset(),
  };

  function syncGraphicsControls() {
    const graphicsSettings = getGraphicsSettings();
    if (graphicsPresetSelect) graphicsPresetSelect.value = graphicsSettings.preset;
    if (graphicsBloomInput) graphicsBloomInput.checked = graphicsSettings.bloom;
  }

  function syncAudioProcessingControls() {
    const savedAudioProcessing = getSavedAudioProcessing();
    if (voiceEchoCancellationInput) {
      voiceEchoCancellationInput.checked = savedAudioProcessing.echoCancellation;
    }
    if (voiceNoiseSuppressionInput) {
      voiceNoiseSuppressionInput.checked = savedAudioProcessing.noiseSuppression;
    }
    if (voiceAutoGainControlInput) {
      voiceAutoGainControlInput.checked = savedAudioProcessing.autoGainControl;
    }
  }

  function updateVoiceButton() {
    const activeVoice = getVoice();
    const on = !(activeVoice ? activeVoice.muted : getVoiceMuted());
    syncToggleButton(voiceButton, {
      pressed: on,
      state: on ? 'on' : 'off',
      label: t('hud.voice'),
      labelEl: voiceLabel,
      ariaLabel: null,
    });
  }

  function updatePresenceDndNotice() {
    if (!quietRosterHint) return;
    const quietOn = Boolean(quietMode);
    const busyOn = !quietOn && normalizePresenceStatus(self?.status) === 'busy';
    if (quietOn) {
      quietRosterHint.hidden = false;
      quietRosterHint.dataset.mode = 'quiet';
      quietRosterHint.dataset.i18n = 'hud.quietRosterHint';
      quietRosterHint.textContent = t('hud.quietRosterHint');
    } else if (busyOn) {
      quietRosterHint.hidden = false;
      quietRosterHint.dataset.mode = 'busy';
      quietRosterHint.dataset.i18n = 'presence.busyNotice';
      quietRosterHint.textContent = t('presence.busyNotice');
    } else {
      quietRosterHint.hidden = true;
      delete quietRosterHint.dataset.mode;
      quietRosterHint.dataset.i18n = 'hud.quietRosterHint';
      quietRosterHint.textContent = t('hud.quietRosterHint');
    }
  }

  function updateLiveCaptionsUI() {
    const on = Boolean(liveCaptionsEnabled);
    const state = on ? 'on' : 'off';
    const title = on ? t('hud.liveCaptionsOnTitle') : t('hud.liveCaptionsOffTitle');
    syncToggleButton(captionsButton, {
      pressed: on,
      state,
      label: t('hud.captionsShort'),
      labelEl: captionsLabel,
      ariaLabel: t('hud.captionsToggleAria'),
      title,
    });
    syncToggleButton(settingsCaptionsButton, {
      pressed: on,
      state,
      label: t('hud.liveCaptions'),
      labelEl: settingsCaptionsLabel,
      ariaLabel: null,
      title,
    });
    if (settingsCaptionsNote) {
      const supported =
        typeof window !== 'undefined' &&
        typeof (window.SpeechRecognition ?? window.webkitSpeechRecognition) === 'function';
      settingsCaptionsNote.hidden = supported;
      settingsCaptionsNote.textContent = t('hud.liveCaptionsUnsupportedCapture');
    }
  }

  function setLiveCaptionsEnabled(next, { persist = true, announce = true } = {}) {
    const enabled = Boolean(next);
    const changed = liveCaptionsEnabled !== enabled;
    liveCaptionsEnabled = enabled;
    if (persist) {
      writeStorage(AUDIO_STORAGE_KEYS.liveCaptions, enabled ? 'on' : 'off');
    }
    updateLiveCaptionsUI();
    if (enabled) {
      void ensureLiveCaptions().then((lc) => {
        lc?.hud.sync();
        lc?.capture.sync();
      });
    } else if (liveCaptions) {
      liveCaptions.hud.sync();
      liveCaptions.capture.sync();
    }
    if (announce && changed) {
      announcer.announcePolite(
        t(enabled ? 'hud.liveCaptionsEnabledAnnounce' : 'hud.liveCaptionsDisabledAnnounce'),
      );
    }
  }

  function updateQuietModeUI() {
    const on = Boolean(quietMode);
    const state = on ? 'on' : 'off';
    const label = t('hud.quietMode');
    syncToggleButton(settingsQuietButton, {
      pressed: on,
      state,
      label,
      labelEl: settingsQuietLabel,
      ariaLabel: null,
    });
    updatePresenceDndNotice();
  }

  function updateDesktopAlertsUI() {
    if (!settingsDesktopAlertsButton || !backgroundAlerts) return;
    const ui = backgroundAlerts.getUiState();
    const label = t('hud.desktopAlerts');
    syncToggleButton(settingsDesktopAlertsButton, {
      pressed: ui.enabled,
      state: ui.state,
      label,
      labelEl: settingsDesktopAlertsLabel,
      ariaLabel: null,
      title: ui.enabled ? t('hud.desktopAlertsOnTitle') : t('hud.desktopAlertsOffTitle'),
    });
    setElementDisabled(settingsDesktopAlertsButton, ui.disabled, {
      doc: document,
      candidates: [
        settingsQuietButton,
        micModeSelect,
        settingsAudioButton,
        settingsTabAudio,
        audioSettingsSummary,
      ],
      fallback: focusWorld,
    });
    if (settingsDesktopAlertsStatus) {
      if (ui.statusKey) {
        settingsDesktopAlertsStatus.textContent = t(ui.statusKey);
        if (ui.tone) settingsDesktopAlertsStatus.dataset.tone = ui.tone;
        else delete settingsDesktopAlertsStatus.dataset.tone;
        settingsDesktopAlertsStatus.hidden = false;
      } else {
        settingsDesktopAlertsStatus.textContent = '';
        delete settingsDesktopAlertsStatus.dataset.tone;
        settingsDesktopAlertsStatus.hidden = true;
      }
    }
  }

  function setQuietMode(next, { syncServer = true, notify = true, persist = syncServer } = {}) {
    const enabled = Boolean(next);
    const changed = quietMode !== enabled;
    quietMode = enabled;
    if (persist) {
      saveSessionPreferences(getLocalStorage(), { quietMode: enabled });
    }
    if (enabled) {
      backgroundAlerts?.clearPendingMissedRing();
    }
    if (self) self.quietMode = enabled;
    if (enabled) {
      localVoiceSpeaking = false;
      releaseTouchPttHold('all');
    } else if (micMessageKey === 'quiet.unavailableTitle') {
      showMic(micState, '', null);
    }
    getVoice()?.setQuietMode?.(enabled);
    world.setLocalQuietMode?.(enabled);
    updateQuietModeUI();
    hudRoomController?.render({ announce: false });
    activeSpeakerHud.sync();
    syncWebcamProximity();
    liveCaptions?.hud.sync();
    liveCaptions?.capture.sync();
    syncMusicDucking();
    if (self) {
      rosterUi?.updatePeerVoice(self.id, self);
      if (districtMap?.isOpen()) districtMap.syncVisitors();
    }
    if (syncServer && socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'quiet_mode', enabled }));
    }
    if (notify && changed) {
      const title = enabled ? t('quiet.toastOnTitle') : t('quiet.toastOffTitle');
      const detail = enabled ? t('quiet.toastOnDetail') : t('quiet.toastOffDetail');
      showToast(title, detail);
      announcer.announcePolite(`${title}. ${detail}`);
    }
  }

  function applyQuietState(id, enabled) {
    const nextQuiet = Boolean(enabled);
    if (self && self.id === id) {
      if (self.quietMode === nextQuiet && quietMode === nextQuiet) return;
      setQuietMode(nextQuiet, { syncServer: false, notify: false });
      return;
    }
    const peer = others.get(id);
    if (!peer || Boolean(peer.quietMode) === nextQuiet) return;
    peer.quietMode = nextQuiet;
    world?.setQuietMode?.(id, nextQuiet);
    wayfinding?.handlePeerQuiet?.(id, nextQuiet);
    syncOpenVisitorCard(id);
    renderChatScope();
    rosterUi?.updatePeerVoice(id, peer);
    if (districtMap?.isOpen?.()) {
      districtMap.syncVisitors();
    }
  }

  function setPeerBlocked(id, nextBlocked, { syncServer = true, notify = true } = {}) {
    if (!id || (self && id === self.id)) return;
    const blocked = Boolean(nextBlocked);
    const changed = blockedPeers.has(id) !== blocked;
    if (blocked) blockedPeers.add(id);
    else blockedPeers.delete(id);
    getVoice()?.setPeerBlocked?.(id, blocked);
    const peer = others.get(id);
    if (blocked) {
      webcamRuntime?.rtc.handlePeerBlockedOrMuted(id);
      world.clearBubble?.(id);
      wayfinding?.handlePeerBlocked(id);
      meetingRuntime?.handlePeerBlocked?.(id);
      clearRemotePeerTyping(id);
      if (typeof dismissToastByKey === 'function') {
        dismissToastByKey(`hand-raise:${id}`);
        dismissToastByKey(`ring:${id}`);
        dismissToastByKey(`gather-invite:${id}`);
      }
      if (chatTarget && chatTarget.id === id) {
        const targetName = peer?.name ?? chatTarget.name;
        clearChatTarget();
        showChatStatus(t('chat.recipientBlocked', { name: targetName }));
      }
      offlineChatOutbox?.pruneInvalidDirectMessages({ others, blockedPeers, announce: true });
    }
    if (peer) syncVisitorMute(id);
    else {
      activeSpeakerHud.sync();
      webcamRuntime?.bubblesHud.sync();
      liveCaptions?.hud.sync();
    }
    if (syncServer && socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'block_peer', targetId: id, blocked }));
    }
    if (self) {
      updatePresenceHandBadge();
      if (presenceCard?.open && rosterUi) rosterUi.syncGroups();
      else rosterAreasDirty = true;
      const needChatScope = Boolean(chatScopeBar && !chatBody.hidden);
      const needMicStatus = micState === 'on' || micState === 'standby';
      const counts =
        needChatScope || needMicStatus
          ? countVoiceRangePeers(self, others, { blockedPeers })
          : null;
      if (needChatScope) renderChatScope({ nearbyCount: counts.nearbyChatCount });
      if (isMentionPopoverOpen()) updateMentionAutocomplete();
      if (needMicStatus) {
        renderMicStatus({ announce: false, inRangeCount: counts.inRangeCount });
      }
    }
    districtMap?.syncVisitorBlock?.(id);
    if (notify && changed && peer) {
      const title = blocked
        ? t('block.toastBlockedTitle', { name: peer.name })
        : t('block.toastUnblockedTitle', { name: peer.name });
      const detail = blocked ? t('block.toastBlockedDetail') : t('block.toastUnblockedDetail');
      showToast(title, detail);
      announcer.announcePolite(title);
    }
  }

  function syncMicDescribedBy() {
    if (!micButton) return;
    if (micStatus?.textContent) {
      if (micButton.getAttribute('aria-describedby') !== 'mic-status') {
        micButton.setAttribute('aria-describedby', 'mic-status');
      }
    } else if (micButton.hasAttribute('aria-describedby')) {
      micButton.removeAttribute('aria-describedby');
    }
  }

  function setMicStatusText(tone, message) {
    if (tone) {
      if (micStatus.dataset.tone !== tone) micStatus.dataset.tone = tone;
    } else if ('tone' in micStatus.dataset) {
      delete micStatus.dataset.tone;
    }
    if (micStatus.textContent !== message) micStatus.textContent = message;
  }

  let micRecoveryController = null;
  let pendingMicRecovery = null;
  const ensureMicRecovery = createDeferredLoader(
    () =>
      Promise.all([import('./hud-mic-recovery.css'), import('./hud-mic-recovery.js')]).then(
        ([, { createMicRecoveryController }]) => {
          if (!micRecoveryController) {
            micRecoveryController = createMicRecoveryController({
              hudStack,
              doc: document,
              getLocale,
              applyStaticLocale,
              guides: MIC_RECOVERY_GUIDES,
              t,
              setMicStatusText,
              announcer,
              syncMicDescribedBy,
              onRestoreFocus(source) {
                if (
                  source === 'test' &&
                  audioSettings?.open &&
                  micTestToggle &&
                  !micTestToggle.hidden &&
                  !micTestToggle.disabled
                ) {
                  micTestToggle.focus({ preventScroll: true });
                } else if (!hud.hidden && !micButton.hidden && !micButton.disabled) {
                  micButton.focus({ preventScroll: true });
                } else {
                  focusWorld();
                }
              },
              onRetry(source, event) {
                if (source === 'test') {
                  if (audioSettings && !audioSettings.open) overlayManager.open('audio-settings');
                  void getVoice()?.startTest();
                } else if (quietMode) {
                  notifyMicUnavailableInQuietMode();
                } else if (isRoomMicsLockedForSelf()) {
                  notifyMicLockedByHost();
                } else {
                  void getVoice()?.toggle();
                }
                releaseHudFocus(event);
              },
              onDismiss(source, event) {
                if (source !== 'test') {
                  micMessage = '';
                  micMessageKey = null;
                }
                const testMessageKey = getMicTestMessageKey();
                if (testMessageKey && MIC_RECOVERY_GUIDES[testMessageKey]) {
                  setMicTestMessage('');
                  setMicTestMessageKey(null);
                  renderMicTestUI({ announce: false });
                }
                renderMicStatus();
                releaseHudFocus(event);
              },
            });
          }
          return micRecoveryController;
        },
      ),
    { fallback: null, logLabel: 'mic recovery' },
  );

  function hideMicRecovery() {
    pendingMicRecovery = null;
    micRecoveryController?.hide();
  }

  function showMicRecoveryCard(messageKey, message, source, options = {}) {
    if (micRecoveryController) {
      pendingMicRecovery = null;
      micRecoveryController.show(messageKey, message, source, options);
      return;
    }
    pendingMicRecovery = { messageKey, message, source, options };
    void ensureMicRecovery().then((ctrl) => {
      if (!ctrl || !pendingMicRecovery) return;
      const req = pendingMicRecovery;
      pendingMicRecovery = null;
      ctrl.show(req.messageKey, req.message, req.source, req.options);
    });
  }

  function syncVoiceRangeHalo() {
    world?.setVoiceRangeHalo?.({
      micState,
      photoMode,
      reducedMotion: motion.paused,
      privateZone: privateZoneHud.getActiveZone(),
    });
    const zone = privateZoneHud.getActiveZone();
    if (zone && meetingRuntime?.isZoneLocked?.(zone.id)) {
      world?.setVoiceRangeHalo?.({ privateZone: { ...zone, locked: true } });
    }
    syncGroundRing(photoMode ? { hover: null } : undefined);
  }

  function renderVoiceRangeMicStatus({
    tone,
    privateKey,
    spotlightKey,
    rangeKey,
    announce,
    inRangeCount,
  }) {
    const count =
      inRangeCount !== undefined
        ? inRangeCount
        : countVisitorsInVoiceRange(self, others, { blockedPeers });
    const privateZone = getActivePrivateZone();
    const spotlightZone = privateZone ? null : getActiveSpotlightZone();
    const key = getActivePttKeyLabel();
    const message = privateZone
      ? t(privateKey, { count, name: localizeSpot(privateZone).name, key })
      : spotlightZone
        ? t(spotlightKey, { count, name: localizeSpot(spotlightZone).name, key })
        : t(rangeKey, { count, full: FULL_VOLUME_METRES, silent: SILENT_METRES, key });
    setMicStatusText(tone, message);
    if (announce) announcer.announcePolite(message, { dedupeKey: 'mic-status' });
    syncMicDescribedBy();
  }

  function renderMicStatus({ announce = true, inRangeCount = undefined } = {}) {
    if (getVoiceBlocked()) {
      const message = t('voice.playbackBlocked');
      hideMicRecovery();
      setMicStatusText('warning', message);
      if (announce) announcer.announcePolite(message, { dedupeKey: 'mic-status' });
      syncMicDescribedBy();
      return;
    }
    const activeMicMessage = micMessageKey ? t(micMessageKey) : micMessage;
    if (activeMicMessage) {
      if (micMessageKey && MIC_RECOVERY_GUIDES[micMessageKey]) {
        showMicRecoveryCard(micMessageKey, activeMicMessage, 'live', { announce });
        return;
      }
      hideMicRecovery();
      setMicStatusText('error', activeMicMessage);
      if (announce) announcer.announceAssertive(activeMicMessage, { dedupeKey: 'mic-status' });
      syncMicDescribedBy();
      return;
    }
    const testMessageKey = getMicTestMessageKey();
    if (self && testMessageKey && MIC_RECOVERY_GUIDES[testMessageKey]) {
      showMicRecoveryCard(testMessageKey, t(testMessageKey), 'test', { announce });
      return;
    }
    hideMicRecovery();
    if (micState === 'on') {
      renderVoiceRangeMicStatus({
        tone: 'active',
        privateKey: 'voice.micOnPrivateCount',
        spotlightKey: 'voice.micOnSpotlightCount',
        rangeKey: 'voice.micOnRangeCount',
        announce,
        inRangeCount,
      });
      return;
    }
    if (micState === 'pending') {
      const message = t('voice.micPending');
      setMicStatusText('standby', message);
      if (announce) announcer.announcePolite(message, { dedupeKey: 'mic-status' });
      syncMicDescribedBy();
      return;
    }
    if (micState === 'standby') {
      const isCoarsePointer = coarsePointer.matches;
      renderVoiceRangeMicStatus({
        tone: 'standby',
        privateKey: isCoarsePointer
          ? 'voice.pttStandbyTouchPrivateCount'
          : 'voice.pttStandbyPrivateCount',
        spotlightKey: isCoarsePointer
          ? 'voice.pttStandbyTouchSpotlightCount'
          : 'voice.pttStandbySpotlightCount',
        rangeKey: isCoarsePointer ? 'voice.pttStandbyTouchCount' : 'voice.pttStandbyCount',
        announce,
        inRangeCount,
      });
      return;
    }
    setMicStatusText(null, '');
    announcer.resetKey('mic-status');
    syncMicDescribedBy();
  }

  function updateCameraUI() {
    const mode = world?.cameraMode ?? 'first-person';
    const isThird = mode === 'third-person';
    const label = t('hud.cameraThirdPerson');
    const title = t('hud.cameraThirdPersonTitle');
    if (settingsCameraButton) {
      settingsCameraButton.dataset.mode = mode;
      syncToggleButton(settingsCameraButton, {
        pressed: isThird,
        label,
        labelEl: settingsCameraLabel,
        title,
        ariaLabel: null,
      });
    }
    if (photoViewToggle) {
      syncToggleButton(photoViewToggle, {
        pressed: isThird,
        label: t('photo.thirdPerson'),
        labelEl: photoViewLabel,
        title,
        ariaLabel: null,
      });
    }
    const selfie = Boolean(world?.selfieOrbit);
    if (photoSelfieToggle) {
      photoSelfieToggle.setAttribute('aria-pressed', String(selfie));
      photoSelfieToggle.title = t('photo.selfieOrbitAria');
    }
    const zoomDistance = world?.cameraZoomDistance ?? 0;
    const atMinZoom = !isThird;
    const atMaxZoom = isThird && zoomDistance >= MAX_CAMERA_ZOOM_DISTANCE - 1e-6;
    syncNavZoomButtons({
      navZoomIn,
      navZoomOut,
      fallbackTarget: navRunToggle,
      atMinZoom,
      atMaxZoom,
      doc: document,
    });
  }

  function stepWorldZoom(direction) {
    if (!self || !world || (direction !== -1 && direction !== 1)) return null;
    const zoomResult = world.adjustCameraZoom(direction * CAMERA_ZOOM_BUTTON_DELTA_Y, 0);
    if (zoomResult) {
      saveCameraSettings(getLocalStorage(), {
        cameraMode: zoomResult.cameraMode,
        zoomDistance: zoomResult.zoomDistance,
      });
    }
    updateCameraUI();
    if (!zoomResult) return null;
    const announcement =
      zoomResult.cameraMode === 'first-person'
        ? t('camera.zoomFirstPerson')
        : t('camera.zoomDistance', { meters: Number(zoomResult.zoomDistance).toFixed(1) });
    announcer.announcePolite(announcement, { dedupeKey: 'camera-zoom' });
    return zoomResult;
  }

  function syncPhotoZoomUI(fov = photoZoomFov) {
    const clamped = clampPhotoFov(fov);
    photoZoomFov = clamped;
    if (!photoZoomHelpers) return;
    const zoom = photoZoomHelpers.fovToPhotoZoom(clamped);
    const label = photoZoomHelpers.formatPhotoZoom(zoom);
    if (photoZoom) {
      photoZoom.value = String(zoom);
      photoZoom.setAttribute('aria-valuetext', label);
    }
    if (photoZoomValue) {
      photoZoomValue.textContent = label;
    }
  }

  function stepPhotoZoom(direction) {
    if (!self || !photoMode || !photoZoomHelpers || (direction !== -1 && direction !== 1)) {
      return null;
    }
    const nextZoom = photoZoomHelpers.clampPhotoZoom(
      Math.round(
        (photoZoomHelpers.fovToPhotoZoom(photoZoomFov) +
          direction * photoZoomHelpers.PHOTO_ZOOM_STEP) *
          100,
      ) / 100,
    );
    const targetFov = photoZoomHelpers.photoZoomToFov(nextZoom);
    const nextFov = world ? world.setPhotoFov(targetFov) : targetFov;
    syncPhotoZoomUI(nextFov);
    const label = photoZoomHelpers.formatPhotoZoom(photoZoomHelpers.fovToPhotoZoom(nextFov));
    announcer.announcePolite(`${t('photo.zoom')} ${label}`, { dedupeKey: 'photo-zoom' });
    return nextFov;
  }

  function updatePhotoUI() {
    const photoAria = t('hud.photoModeAria');
    const photoText = t('hud.photoMode');
    if (settingsPhotoButton) {
      settingsPhotoButton.setAttribute('aria-pressed', String(photoMode));
      settingsPhotoButton.setAttribute('aria-label', photoAria);
      settingsPhotoButton.title = photoAria;
    }
    if (settingsPhotoLabel) {
      settingsPhotoLabel.textContent = photoText;
    }
    if (!photoBar) return;
    photoBar.hidden = !photoMode;
    const countdownRunning = Boolean(photoCountdownTimer?.isRunning());
    const captureBlocked = photoCapturing || Boolean(world?.contextLost);
    syncPhotoCaptureControls(
      { photoShutter, photoCopy, photoTimerToggle, photoToolsToggle, photoExit },
      { captureBlocked, countdownRunning },
      { focusWorld, doc: document },
    );
    if (photoShutter) {
      photoShutter.classList.toggle('is-cancelling', countdownRunning);
      photoShutter.setAttribute(
        'aria-label',
        countdownRunning ? t('photo.cancelCountdownAria') : t('photo.shutterAria'),
      );
    }
    if (photoShutterLabel) {
      photoShutterLabel.textContent = countdownRunning
        ? t('photo.cancelCountdown')
        : t('photo.shutter');
    }
    if (photoTimerToggle) {
      photoTimerToggle.setAttribute('aria-pressed', String(photoTimerEnabled));
    }
    if (photoMoveToggle) {
      photoMoveToggle.setAttribute('aria-pressed', String(photoMode && photoMoveEnabled));
    }
    const toolsOpen = photoMode && photoToolsOpen;
    if (photoToolsToggle) {
      photoToolsToggle.setAttribute('aria-expanded', String(toolsOpen));
    }
    if (photoToolsDrawer) {
      photoToolsDrawer.dataset.open = String(toolsOpen);
    }
    syncPhotoZoomUI();
  }

  function setPhotoMode(active, options = {}) {
    if (!active) {
      pendingPhotoOpen = null;
      return photoModeController.setActive(false, options);
    }
    if (!self) return false;
    closeVisitorCard({ restoreFocus: false, announce: false });
    if (photoStyleLoaded && loadPhotoModule.isLoaded() && ensurePhotoShell.isLoaded()) {
      return photoModeController.setActive(true, options);
    }
    pendingPhotoOpen = options;
    const trigger = options.opener ?? settingsPhotoButton ?? audioSettingsSummary;
    void Promise.all([
      loadPhotoStyle({ trigger }),
      loadPhotoModule({ trigger }),
      ensurePhotoShell({ trigger }),
    ])
      .then(() => {
        if (pendingPhotoOpen === null) return;
        const openOptions = pendingPhotoOpen;
        pendingPhotoOpen = null;
        if (self) {
          photoModeController.setActive(true, openOptions);
        }
      })
      .catch(() => {
        const failedOptions = pendingPhotoOpen;
        const wasPending = failedOptions !== null;
        pendingPhotoOpen = null;
        if (wasPending) {
          showHudDeferredLoadError('photo', () => {
            setPhotoMode(true, failedOptions);
          });
        }
      });
    return true;
  }

  function toggleCameraView() {
    if (!self || !world) return;
    const mode = world.toggleCameraMode();
    saveCameraSettings(getLocalStorage(), { cameraMode: mode });
    updateCameraUI();
    if (mode === 'third-person') {
      showToast(t('camera.toastThirdTitle'), t('camera.toastThirdDetail'));
    } else {
      showToast(t('camera.toastFirstTitle'), t('camera.toastFirstDetail'));
    }
  }

  function toggleSelfieOrbit() {
    if (!self || !world) return;
    const active = world.toggleSelfieOrbit();
    updateCameraUI();
    if (active) {
      showToast(t('camera.toastSelfieOnTitle'), t('camera.toastSelfieOnDetail'));
    } else {
      showToast(t('camera.toastSelfieOffTitle'), t('camera.toastSelfieOffDetail'));
    }
  }

  function triggerPhotoFlash() {
    if (!photoFlash) return;
    photoFlash.classList.remove('is-flashing');
    // Force reflow so rapid captures retrigger the CSS animation cleanly.
    void photoFlash.offsetWidth;
    photoFlash.classList.add('is-flashing');
  }

  function hidePhotoCountdown() {
    announcer.resetKey('photo-countdown');
    if (!photoCountdown) return;
    photoCountdown.hidden = true;
    photoCountdown.textContent = '';
  }

  function cancelPhotoCountdown({ notify = false } = {}) {
    photoCaptureToken += 1;
    const cancelled = Boolean(photoCountdownTimer?.cancel('cancelled'));
    hidePhotoCountdown();
    if (cancelled) {
      updatePhotoUI();
      if (notify) {
        showToast(t('photo.countdownCancelledTitle'), t('photo.countdownCancelledDetail'));
      }
    }
    return cancelled;
  }

  function recordAlebrijeSighting(
    sighting,
    {
      x = 0,
      north = 0,
      yaw = 0,
      floor = 0,
      celebratePos = null,
      showSpottedToast = true,
      deferComplete = false,
    } = {},
  ) {
    if (!sighting || spottedAlebrijes.has(sighting.id)) return null;
    const prevCount = spottedAlebrijes.size;
    const total = alebrijes.length;
    spottedAlebrijes.add(sighting.id);
    const completed = total > 0 && prevCount < total && spottedAlebrijes.size === total;
    persistJournalProgress();
    districtMap?.syncProgress();
    const activeWaypoint = districtMap?.getWaypoint?.();
    if (activeWaypoint?.kind === 'alebrije' && activeWaypoint.id === sighting.id) {
      districtMap.clearWaypoint?.();
    }
    const dx = sighting.x - x;
    const dn = sighting.north - north;
    const horiz = Math.hypot(dx, dn);
    const viewYaw = Number.isFinite(yaw) ? yaw : 0;
    const pan =
      horiz > 0.01 ? ((dx * Math.cos(viewYaw) - dn * Math.sin(viewYaw)) / horiz) * 0.75 : 0;
    cocoAudio.playAlebrijeSwoop?.(pan, sighting.def?.archetype ?? null);
    const locAl = localizeAlebrije(sighting.def);
    const spotted = {
      name: locAl.name,
      count: spottedAlebrijes.size,
      total,
    };
    if (showSpottedToast) {
      showToast(t('toast.alebrijeSpottedTitle', spotted), locAl.lore);
    }
    announcer.announcePolite(t('announce.alebrijeSpotted', spotted));
    const finish = () => {
      if (!completed) return;
      const pos = celebratePos ?? { x, north, floor };
      world.celebrate?.('alebrije_swoop', pos.x, pos.north, pos.floor);
      showToast(t('toast.alebrijesCompleteTitle', { total }), t('toast.alebrijesCompleteDetail'));
      announcer.announcePolite(t('announce.alebrijesComplete', { total }));
    };
    if (!deferComplete) finish();
    return { spotted, completed, finish };
  }

  const REMOTE_ALEBRIJE_REACTION_AUDIBLE_RANGE = 96;

  function playAlebrijeEmoteAudio(reaction, remote = false) {
    if (!reaction || !self || !Number.isFinite(self.x + self.north + reaction.x + reaction.north)) {
      return false;
    }
    const dx = reaction.x - self.x;
    const dn = reaction.north - self.north;
    const horiz = Math.hypot(dx, dn);
    const rawGain =
      horiz >= REMOTE_ALEBRIJE_REACTION_AUDIBLE_RANGE
        ? 0
        : horiz <= 18
          ? 1
          : (1 - (horiz - 18) / (REMOTE_ALEBRIJE_REACTION_AUDIBLE_RANGE - 18)) ** 2.2;
    if (remote && rawGain < 0.03) return false;
    const gainScale = remote ? rawGain : Math.max(0.15, rawGain);
    const viewYaw = Number.isFinite(world.yaw) ? world.yaw : 0;
    const pan =
      horiz > 0.01 ? ((dx * Math.cos(viewYaw) - dn * Math.sin(viewYaw)) / horiz) * 0.75 : 0;
    if (reaction.type === 'swoop') {
      cocoAudio.playAlebrijeSwoop?.(pan, reaction.archetype ?? null, gainScale);
      return true;
    }
    if (reaction.type === 'stardust') {
      cocoAudio.playAlebrijeChime?.(pan, reaction.archetype ?? null, gainScale);
      return true;
    }
    return false;
  }

  const REMOTE_NPC_REACTION_AUDIBLE_RANGE = 24;

  function playNpcEmoteAudio(npcReaction, remote = false) {
    const pan = computeReactionPan(
      self,
      npcReaction,
      world.yaw,
      remote ? REMOTE_NPC_REACTION_AUDIBLE_RANGE : Infinity,
    );
    if (pan === null) return false;
    cocoAudio.playNpcTalkChime?.(npcReaction.soundKind, pan);
    return true;
  }

  async function capturePhotoNow(mode = 'download') {
    if (!self || !world || photoCapturing) return;
    if (world.contextLost) {
      showToast(t('photo.errorTitle'), t('photo.errorContextLost'));
      return;
    }
    photoCapturing = true;
    updatePhotoUI();
    try {
      let photoMod;
      try {
        photoMod = await loadPhotoModule();
      } catch (error) {
        console.error('Could not load photo module:', error);
        showToast(t('photo.errorTitle'), t('photo.errorLoadDetail'));
        return;
      }
      const { copyOrDownloadPhotoBlob, downloadPhotoBlob, formatPhotoFilename } = photoMod;
      let blob;
      try {
        blob = await world.captureFrame();
      } catch (error) {
        console.error('Could not capture photo frame:', error);
        showToast(
          t('photo.errorTitle'),
          world.contextLost ? t('photo.errorContextLost') : t('photo.errorFailed'),
        );
        return;
      }
      if (!blob || blob.size === 0) {
        showToast(
          t('photo.errorTitle'),
          world.contextLost ? t('photo.errorContextLost') : t('photo.errorFailed'),
        );
        return;
      }
      triggerPhotoFlash();
      let sightingRecord = null;
      if (
        self &&
        spottedAlebrijes.size < alebrijes.length &&
        typeof world.alebrijes?.querySighting === 'function'
      ) {
        const camPose = world.getCameraSightingPose?.();
        const viewX = camPose?.x ?? self.x;
        const viewNorth = camPose?.north ?? self.north;
        const viewFloor = camPose?.floor ?? self.floor;
        const viewYaw = camPose?.yaw ?? world.yaw;
        const viewPitch = camPose?.pitch ?? world.pitch;
        const sighting = world.alebrijes.querySighting({
          x: viewX,
          north: viewNorth,
          floor: viewFloor,
          yaw: viewYaw,
          pitch: viewPitch,
          minCosAngle: camPose?.minCosAngle,
          spottedIds: spottedAlebrijes,
          requireLook: true,
        });
        sightingRecord = recordAlebrijeSighting(sighting, {
          x: viewX,
          north: viewNorth,
          yaw: viewYaw,
          celebratePos: self,
          showSpottedToast: false,
          deferComplete: true,
        });
      }
      const spottedAlebrije = sightingRecord?.spotted ?? null;
      const filename = formatPhotoFilename(new Date());
      if (mode === 'copy') {
        const result = await copyOrDownloadPhotoBlob(blob, {
          filename,
          downloadBlob: downloadPhotoBlob,
        });
        if (result.method === 'clipboard') {
          showToast(
            t('photo.copiedTitle'),
            spottedAlebrije
              ? t('photo.copiedAlebrijeDetail', spottedAlebrije)
              : t('photo.copiedDetail'),
          );
        } else {
          showToast(
            t('photo.copyFallbackTitle'),
            spottedAlebrije
              ? t('photo.copyFallbackAlebrijeDetail', { filename, ...spottedAlebrije })
              : t('photo.copyFallbackDetail', { filename }),
          );
        }
        sightingRecord?.finish();
        return;
      }
      downloadPhotoBlob(blob, filename);
      showToast(
        t('photo.savedTitle'),
        spottedAlebrije
          ? t('photo.savedAlebrijeDetail', { filename, ...spottedAlebrije })
          : t('photo.savedDetail', { filename }),
      );
      sightingRecord?.finish();
    } finally {
      photoCapturing = false;
      updatePhotoUI();
    }
  }

  async function takePhoto(mode = 'download') {
    if (!self || !world || photoCapturing || photoCountdownTimer?.isRunning()) return;
    if (world.contextLost) {
      showToast(t('photo.errorTitle'), t('photo.errorContextLost'));
      return;
    }
    if (photoTimerEnabled) {
      const token = ++photoCaptureToken;
      let photoMod;
      try {
        photoMod = await loadPhotoModule();
      } catch (error) {
        console.error('Could not load photo module:', error);
        if (token === photoCaptureToken && self && photoMode) {
          showToast(t('photo.errorTitle'), t('photo.errorLoadDetail'));
        }
        return;
      }
      if (token !== photoCaptureToken || !self || !world || world.contextLost || !photoMode) return;
      const { createPhotoCountdown } = photoMod;
      overlayManager.close('photo-tools', { reason: 'programmatic', restoreFocus: false });
      photoCountdownTimer ??= createPhotoCountdown();
      photoCountdownTimer.start({
        onTick: (remaining) => {
          const text = String(remaining);
          if (photoCountdown) {
            photoCountdown.textContent = text;
            photoCountdown.hidden = false;
          }
          announcer.announceAssertive(text, {
            dedupeKey: 'photo-countdown',
            forceRepeat: true,
          });
        },
        onComplete: () => {
          hidePhotoCountdown();
          updatePhotoUI();
          void capturePhotoNow(mode);
        },
        onCancel: () => {
          hidePhotoCountdown();
        },
      });
      updatePhotoUI();
      return;
    }
    await capturePhotoNow(mode);
  }

  function isTrackableToastReturnFocus(el) {
    return (
      el instanceof HTMLElement &&
      el !== document.body &&
      el !== document.documentElement &&
      el !== interactiveToast &&
      !interactiveToast.contains(el) &&
      el !== eventToast &&
      !eventToast.contains(el)
    );
  }

  const toastController = createHudToastController({
    statusToast: eventToast,
    interactiveToast,
    doc: document,
    announcer,
    t,
    buildLangNodes,
    segmentText,
    createVoiceIcon,
    restoreFocusBeforeHide,
    isTrackableToastReturnFocus,
    focusWorld,
    onStatusCleared: () => {
      mutedSpeechToastActive = false;
      presenceToastActive = false;
      emoteFeedbackToastActive = false;
    },
  });

  function hasActiveInteractiveToast() {
    return toastController.hasActiveInteractive();
  }

  function refreshInteractiveToastLocale() {
    toastController.refreshInteractiveLocale();
  }

  function dismissToast(options) {
    toastController.dismissToast(options);
  }

  function dismissToastByKey(key, options) {
    return toastController.dismissByKey(key, options);
  }

  function setInteractiveToastsPaused(paused, options) {
    toastController.setInteractivePaused(paused, options);
  }

  function dismissStatusToast() {
    toastController.dismissStatus();
  }

  function dismissToastsByScope(scope, options) {
    toastController.dismissByScope(scope, options);
  }

  function dismissAllToasts(options) {
    toastController.dismissAll(options);
  }

  function showToast(title, detail, options) {
    return toastController.showToast(title, detail, options);
  }

  function showHudDeferredLoadError(prefix, onRetry) {
    if (!self) return false;
    return showDeferredLoadError({
      showToast,
      title: t(`${prefix}.errorLoadTitle`),
      detail: t(`${prefix}.errorLoadDetail`),
      retryLabel: t('toast.retryAction'),
      retryAriaLabel: t(`${prefix}.retryLoadAria`),
      onRetry: () => {
        if (self) onRetry();
      },
    });
  }

  function triggerMeetingSlideAction(spotId, action) {
    if (!spotId) return;
    void ensureMeetingRuntime();
    if (action === 'claim' || action === 'release') {
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'meeting_slide', action, spotId }));
      }
      return;
    }
    if (isMeetingSlideLockedByOther(spotId)) return;
    const normalizedAction = action === 'prev' ? 'prev' : 'next';
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'meeting_slide', action: normalizedAction, spotId }));
      return;
    }
    const slide = world?.stepMeetingSlide?.(spotId, normalizedAction === 'prev' ? -1 : 1);
    if (!slide) return;
    playBell();
    if (self) {
      world?.celebrate?.('meeting_slide', self.x, self.north, self.floor);
    }
    showToast(t('toast.meetingTitle'), t('toast.meetingDetail', { title: slide.title }), {
      announce: false,
    });
    if (meetingRuntime) {
      meetingRuntime.handleLocalSlideStep(spotId, slide);
    } else {
      void ensureMeetingRuntime().then((runtime) => {
        runtime?.handleLocalSlideStep(spotId, slide);
      });
    }
  }

  function triggerMeetingDeckReset(spotId) {
    if (!spotId) return false;
    void ensureMeetingRuntime();
    const canResetWhenLocked = isModeratorInCustomRoom();
    if (!canResetWhenLocked && isMeetingSlideLockedByOther(spotId)) return false;
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'meeting_deck', action: 'reset', spotId }));
      return true;
    }
    showToast(t('toast.meetingTitle'), t('meeting.deckResetErrorOffline'));
    return false;
  }

  function triggerMeetingSlideAltUpdate(spotId, slideIndex, alt) {
    if (!spotId || !Number.isInteger(slideIndex) || slideIndex < 0) return false;
    void ensureMeetingRuntime();
    if (isMeetingSlideLockedByOther(spotId)) return false;
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(
        JSON.stringify({
          type: 'meeting_deck',
          action: 'update_alt',
          spotId,
          slideIndex,
          alt: typeof alt === 'string' ? alt : '',
        }),
      );
      return true;
    }
    showToast(t('toast.meetingTitle'), t('meeting.deckErrorOffline'));
    return false;
  }

  function sendMeetingActionPacket(
    type,
    spotId,
    payload,
    { allowWhenLocked = false, offlineTitleKey = null, offlineDedupeKey = null } = {},
  ) {
    return dispatchMeetingActionPacket({
      type,
      spotId,
      payload,
      allowWhenLocked,
      isLockedByOther: !allowWhenLocked && Boolean(spotId) && isMeetingSlideLockedByOther(spotId),
      socket,
      offlineTitleKey,
      offlineDedupeKey,
      showToast,
      announcer,
      t,
    });
  }

  function triggerMeetingNotesAction(spotId, payload) {
    return sendMeetingActionPacket('meeting_notes', spotId, payload, {
      offlineTitleKey: 'meeting.notesLabel',
      offlineDedupeKey: 'meeting-notes',
    });
  }

  function sendRawMeetingPacket(type, spotId, payload) {
    if (
      !spotId ||
      !payload ||
      typeof payload !== 'object' ||
      socket?.readyState !== WebSocket.OPEN
    ) {
      return false;
    }
    socket.send(JSON.stringify({ type, spotId, ...payload }));
    return true;
  }

  function triggerMeetingPointerAction(spotId, payload) {
    if (payload?.action !== 'hide' && isMeetingSlideLockedByOther(spotId)) return false;
    return sendRawMeetingPacket('meeting_pointer', spotId, payload);
  }

  function showMutedSpeechWarning(mode) {
    if (!self || quietMode || mode !== 'ptt') return;
    const detailKey = coarsePointer.matches
      ? 'voice.mutedSpeakingPttTouchDetail'
      : 'voice.mutedSpeakingPttDetail';
    const shown = showToast(
      t('voice.mutedSpeakingTitle'),
      t(detailKey, { key: getActivePttKeyLabel() }),
      {
        iconId: 'icon-mic-muted',
        durationMs: 5200,
      },
    );
    mutedSpeechToastActive = shown;
  }

  function setTransitEta(text) {
    if (text === lastEtaText) return;
    lastEtaText = text;
    if (!text) {
      transitEta.hidden = true;
      transitEta.textContent = '';
      announcer.resetKey('transit-eta');
      return;
    }
    transitEta.textContent = text;
    transitEta.hidden = false;
    announcer.announcePolite(text, { dedupeKey: 'transit-eta', throttleMs: 5000 });
  }

  function setPrompt(action, index = 0, total = action ? 1 : 0) {
    activeAction = action;
    activeActionIndex = action ? index : -1;
    const isTouch = coarsePointer.matches;
    const key = buildPromptRenderKey(action, index, total, {
      isTouch,
      shortcutsEnabled: characterShortcutsEnabled,
      locale: getLocale(),
    });
    if (key === lastPromptKey) return;
    lastPromptKey = key;

    if (!action) {
      promptBar.hidden = true;
      spotAction.hidden = true;
      spotAction.replaceChildren();
      spotCycle.hidden = true;
      spotCycle.removeAttribute('aria-keyshortcuts');
      if (lastPromptAnnouncement !== '') {
        lastPromptAnnouncement = '';
        promptStatus.textContent = '';
      }
      return;
    }
    const ce = (tag) => document.createElement(tag);
    spotAction.replaceChildren();
    const label = ce('span');
    label.append(...buildLangNodes(action.segments ?? segmentText(action.label)));
    if (characterShortcutsEnabled && !isTouch) {
      const kbd = ce('kbd');
      kbd.textContent = 'E';
      spotAction.append(kbd);
    }
    spotAction.append(label);
    spotAction.hidden = false;

    if (total > 1) {
      spotCycle.replaceChildren();
      const cycleLabel = ce('span');
      cycleLabel.textContent = t('prompt.nextCycle', { index: index + 1, total });
      const cycleIcon = ce('span');
      cycleIcon.setAttribute('aria-hidden', 'true');
      cycleIcon.textContent = '⟳';
      spotCycle.append(cycleLabel, ' ', cycleIcon);
      if (characterShortcutsEnabled && !isTouch) {
        const qKbd = ce('kbd');
        qKbd.textContent = 'Q';
        spotCycle.append(' ', qKbd);
        spotCycle.setAttribute('aria-keyshortcuts', 'q');
      } else {
        spotCycle.removeAttribute('aria-keyshortcuts');
      }
      spotCycle.hidden = false;
    } else {
      spotCycle.hidden = true;
      spotCycle.removeAttribute('aria-keyshortcuts');
    }
    promptBar.hidden = false;

    const nextAnnouncement =
      total > 1
        ? t('prompt.statusOf', { label: action.label, index: index + 1, total })
        : action.label;
    if (nextAnnouncement !== lastPromptAnnouncement) {
      lastPromptAnnouncement = nextAnnouncement;
      promptStatus.textContent = nextAnnouncement;
    }
  }

  function cycleAction(delta = 1) {
    if (!self || actionCandidates.length < 2) return;
    const count = actionCandidates.length;
    const current = Math.max(activeActionIndex, 0);
    const nextIdx = (((current + delta) % count) + count) % count;
    const next = actionCandidates[nextIdx];
    manualSelectionId = next.id;
    manualSelectionOrigin = { x: self.x, north: self.north };
    setPrompt(next, nextIdx, count);
  }

  function syncHudMicModeOptionLabel(
    label = coarsePointer.matches
      ? t('hud.micModePttTouch')
      : t('hud.micModePtt', { key: getActivePttKeyLabel() }),
  ) {
    const pttOption = micModeSelect?.querySelector('option[value="ptt"]');
    if (pttOption) pttOption.textContent = label;
  }

  const compactOnboardingMedia =
    window.matchMedia?.('(pointer: coarse), (max-width: 650px)') ?? null;
  const isCompactOnboardingViewport = () =>
    Boolean(coarsePointer.matches || compactOnboardingMedia?.matches);

  coarsePointer.addEventListener?.('change', () => {
    if (coarsePointer.matches) {
      void ensureTouchControls();
    }
    syncHudMicModeOptionLabel();
    pttKeyController?.sync();
    syncTouchPttUI();
    renderMicStatus();
    onboardingChecklist?.setInputMode(coarsePointer.matches);
    onboardingChecklist?.setCompactLayout(isCompactOnboardingViewport());
    onboardingBodyScrollObserver?.sync();
    if (activeAction) setPrompt(activeAction, activeActionIndex, actionCandidates.length || 1);
  });
  compactOnboardingMedia?.addEventListener?.('change', () => {
    onboardingChecklist?.setCompactLayout(isCompactOnboardingViewport());
    onboardingBodyScrollObserver?.sync();
  });

  function checkInteractions() {
    if (!self) return;
    const { x, north, floor } = self;
    const nowMs = performance.now();

    function resolveAlebrijeArchetypeAt(px, pnorth, pfloor) {
      if (typeof world.alebrijes?.queryNearestAudioTarget === 'function') {
        const nearest = world.alebrijes.queryNearestAudioTarget(px, pnorth, pfloor, Infinity);
        if (nearest?.archetype) return nearest.archetype;
      }
      let bestArch = null;
      let bestDistSq = Infinity;
      for (let i = 0; i < alebrijes.length; i++) {
        const a = alebrijes[i];
        const dx = (a.cx ?? 0) - px;
        const dn = -(a.cz ?? 0) - pnorth;
        const dSq = dx * dx + dn * dn;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestArch = a.archetype ?? null;
        }
      }
      return bestArch;
    }

    function checkLandmarkDiscovery(nearStation = null) {
      const nearSpots = [];
      let nearestSpot = null;
      let spotDist = Infinity;
      for (const s of spots) {
        const d = Math.hypot(x - s.x, north - s.north);
        if (d <= s.radius && Math.abs(floor - s.floor) <= 2.4) {
          nearSpots.push(s);
          if (d < spotDist) {
            spotDist = d;
            nearestSpot = s;
          }
        }
      }
      if (!nearestSpot && nearStation?.platform) {
        const [px, pn] = nearStation.platform;
        for (const s of spots) {
          if (s.kind === 'station' && Math.hypot(s.x - px, s.north - pn) <= 0.01) {
            nearestSpot = s;
            break;
          }
        }
      }
      if (nearestSpot && !discoveredSpots.has(nearestSpot.id)) {
        discoveredSpots.add(nearestSpot.id);
        persistJournalProgress();
        districtMap?.syncProgress();
        const feedback = resolveSpotDiscoveryFeedback(nearestSpot, {
          player: { x, north },
          yaw: world.yaw,
          archetype:
            nearestSpot.event === 'alebrije_swoop'
              ? resolveAlebrijeArchetypeAt(x, north, floor)
              : null,
        });
        world.celebrate(feedback.effect, x, north, floor);
        playFeedbackAudio(cocoAudio, feedback.audio);
        const locSpot = localizeSpot(nearestSpot);
        showToast(`${locSpot.name} (${discoveredSpots.size}/${spots.length})`, locSpot.subtitle);
      }
      return { nearSpots, nearestSpot };
    }

    function checkAlebrijeSighting() {
      if (
        !photoMode &&
        nowMs - lastAlebrijeSpotCheckAt >= 450 &&
        spottedAlebrijes.size < alebrijes.length &&
        typeof world.alebrijes?.querySighting === 'function'
      ) {
        lastAlebrijeSpotCheckAt = nowMs;
        const sighting = world.alebrijes.querySighting({
          x,
          north,
          floor,
          yaw: world.yaw,
          pitch: world.pitch,
          spottedIds: spottedAlebrijes,
        });
        recordAlebrijeSighting(sighting, { x, north, floor, yaw: world.yaw });
      }
    }

    // 1. If currently riding a Trolley or Cable Car!
    if (riding) {
      manualSelectionOrigin = null;
      setTransitEta('');
      const pose = world.transit.getRiderPose(riding);
      checkLandmarkDiscovery(pose.nearStation);
      checkAlebrijeSighting();
      if (motion.paused) {
        const ridingCandidates = [];
        const nearAction = pose.nearStation
          ? {
              id: 'disembark',
              type: 'disembark',
              label: t('prompt.disembarkAt', { station: localizeStation(pose.nearStation) }),
            }
          : null;
        const nextAction =
          pose.nextStation && pose.nextStation.id !== pose.nearStation?.id
            ? {
                id: 'disembark-next',
                type: 'disembark-next',
                label: t('prompt.teleportToStation', {
                  station: localizeStation(pose.nextStation),
                }),
              }
            : null;
        if (nearAction && nextAction) {
          if (riding.boardedStationId === pose.nearStation.id) {
            ridingCandidates.push(nextAction, nearAction);
          } else {
            ridingCandidates.push(nearAction, nextAction);
          }
        } else if (nearAction) {
          ridingCandidates.push(nearAction);
        } else if (nextAction) {
          ridingCandidates.push(nextAction);
        } else {
          ridingCandidates.push({
            id: 'disembark',
            type: 'disembark',
            label: t('prompt.teleportToStation', { station: t('transit.nextStationFallback') }),
          });
        }
        const resolved = resolveSelectedAction(ridingCandidates, manualSelectionId);
        if (manualSelectionId && resolved.active?.id !== manualSelectionId) {
          manualSelectionId = null;
        }
        actionCandidates = resolved.candidates;
        setPrompt(resolved.active, resolved.index, resolved.candidates.length);
        world.setMood('outdoor');
        return;
      }
      actionCandidates = [];
      manualSelectionId = null;
      let label;
      if (pose.nearStation) {
        label = t('prompt.disembarkAt', { station: localizeStation(pose.nearStation) });
      } else {
        const nextName = pose.nextStation
          ? localizeStation(pose.nextStation)
          : t('transit.nextStationFallback');
        label = riding.stopRequested
          ? t('prompt.stopRequested', { station: nextName })
          : t('prompt.requestStop', { station: nextName });
      }
      setPrompt({ id: 'disembark', type: 'disembark', label }, 0, 1);
      world.setMood('outdoor');
      return;
    }

    // 2. Check automatic Path Events along EVERY street, terrace, bridge & winding bumpy alley!
    for (const ev of events) {
      if (
        Math.hypot(x - ev.x, north - ev.north) <= ev.radius &&
        Math.abs(floor - ev.floor) <= 2.6
      ) {
        const firstTime = !triggeredEvents.has(ev.id);
        const lastAt = eventCooldowns.get(ev.id) ?? -Infinity;
        if (firstTime) {
          triggeredEvents.add(ev.id);
          persistJournalProgress();
          districtMap?.syncProgress();
          eventCooldowns.set(ev.id, nowMs);
          const feedback = resolveStreetEventFeedback(ev, {
            firstTime: true,
            player: { x, north },
            yaw: world.yaw,
            archetype:
              ev.effect === 'alebrije_swoop' ? resolveAlebrijeArchetypeAt(x, north, floor) : null,
          });
          world.celebrate(feedback.effect, x, north, floor);
          playFeedbackAudio(cocoAudio, feedback.audio);
          playFeedbackAudio(cocoAudio, feedback.extraAudio);
          const locEv = localizeEvent(ev);
          showToast(`${locEv.title} (${triggeredEvents.size}/${events.length})`, locEv.detail);
          break;
        } else if (nowMs - lastAt > 42_000) {
          // Re-visiting any street gently replays its magical visual swirl so every walk stays alive!
          eventCooldowns.set(ev.id, nowMs);
          const feedback = resolveStreetEventFeedback(ev, {
            firstTime: false,
            player: { x, north },
            yaw: world.yaw,
            archetype:
              ev.effect === 'alebrije_swoop' ? resolveAlebrijeArchetypeAt(x, north, floor) : null,
          });
          world.celebrate(feedback.effect, x, north, floor);
          playFeedbackAudio(cocoAudio, feedback.extraAudio);
          break;
        }
      }
    }

    // 3. Collect all in-range Landmark Spots (and trigger first-time discovery for nearest)
    const { nearSpots, nearestSpot } = checkLandmarkDiscovery();

    // 3b. Throttled sky sighting check for soaring alebrijes
    checkAlebrijeSighting();

    // Atmospheric mood for Cave & Tunnel
    const mood =
      nearestSpot?.kind === 'cave' || place === 'Cenote Crystal Cave'
        ? 'cave'
        : nearestSpot?.kind === 'tunnel' || place === 'Marigold Vault Tunnel'
          ? 'tunnel'
          : 'outdoor';
    world.setMood(mood);

    // Clear manual cycle pin if the visitor walked away from where they cycled
    if (
      manualSelectionOrigin &&
      Math.hypot(x - manualSelectionOrigin.x, north - manualSelectionOrigin.north) > 3.0
    ) {
      manualSelectionId = null;
      manualSelectionOrigin = null;
    }

    // 4. Collect all in-range interaction candidates (stand, docked board, bench, npc, spot)
    const candidates = [];

    if (sitting) {
      candidates.push({
        id: 'stand',
        type: 'stand',
        label: t('prompt.standUp'),
        x,
        north,
      });
    }

    const platformMatches =
      world.transit.nearestBoardable(x, north, floor, { motionPaused: motion.paused }) ?? [];
    const waitingLabels = [];
    for (const match of platformMatches) {
      if (match.boardable) {
        candidates.push({
          id: match.id,
          type: 'board',
          boardable: match,
          label: match.label,
          x: match.x,
          north: match.north,
        });
      } else {
        if (match.label && !waitingLabels.includes(match.label)) {
          waitingLabels.push(match.label);
        }
        if (match.paused && match.warpTarget && match.warpLabel) {
          candidates.push({
            id: match.id,
            type: 'platform-warp',
            lineId: match.lineId,
            destination: match.warpTarget,
            label: match.warpLabel,
            x: match.x,
            north: match.north,
          });
        }
      }
    }
    setTransitEta(waitingLabels.join(' · '));

    // In-range Benches or Conference Table Chairs (only when not already seated)
    if (!sitting) {
      for (const b of benches) {
        const d = Math.hypot(x - b.x, north - b.north);
        if (d <= 2.45 && Math.abs(floor - b.floor) <= 1.4) {
          const locBench = localizeBench(b);
          candidates.push({
            id: `bench:${b.id}`,
            type: 'bench',
            bench: b,
            label: `${locBench.label} · ${locBench.name}`,
            x: b.x,
            north: b.north,
          });
        }
      }
    }

    // In-range Coco Skeleton NPCs
    const nearNpcs = world.npcs.nearbyNpcs(x, north, floor, 3.6);
    if (nearNpcs.length > 0 && typeof loadNpcDialogue === 'function') {
      const dialogueLocale = getLocale();
      if (!hasNpcDialogue(dialogueLocale)) {
        void loadNpcDialogue(dialogueLocale).catch(() => {});
      }
    }
    for (const npc of nearNpcs) {
      const locNpc = localizeNpc(npc.def);
      candidates.push({
        id: `npc:${npc.def.id}`,
        type: 'npc',
        npc,
        label: t('prompt.talkTo', { name: locNpc.name, role: locNpc.role }),
        x: npc.x,
        north: npc.north,
      });
    }

    // In-range Interactive Spot Actions
    for (const spot of nearSpots) {
      if (spot.kind === 'meeting') {
        if (isMeetingSlideLockedByOther(spot.id)) continue;
        candidates.push(
          {
            id: `spot:${spot.id}`,
            type: 'spot',
            spot,
            slideAction: 'next',
            label: t('prompt.nextSlide'),
            x: spot.x,
            north: spot.north,
          },
          {
            id: `spot:${spot.id}:prev`,
            type: 'spot',
            spot,
            slideAction: 'prev',
            label: t('prompt.prevSlide'),
            x: spot.x,
            north: spot.north,
          },
        );
        continue;
      }
      const locSpot = localizeSpot(spot);
      let label = locSpot.action;
      if (spot.kind === 'fitness' && gymReps > 0)
        label = t('prompt.fitnessReps', { action: locSpot.action, count: gymReps });
      else if (isCandleShrine(spot) && candlesLit > 0)
        label = t('prompt.candlesLit', { action: locSpot.action, count: candlesLit });
      else if (spot.kind === 'supermarket' && marketSamples > 0)
        label = t('prompt.marketSamples', { action: locSpot.action, count: marketSamples });
      candidates.push({
        id: `spot:${spot.id}`,
        type: 'spot',
        spot,
        label,
        x: spot.x,
        north: spot.north,
      });
    }

    const ranked = rankCandidates(candidates, self, world.yaw, activeAction?.id ?? null);
    const resolved = resolveSelectedAction(ranked, manualSelectionId);
    if (manualSelectionId && resolved.active?.id !== manualSelectionId) {
      manualSelectionId = null;
      manualSelectionOrigin = null;
    }
    actionCandidates = resolved.candidates;
    setPrompt(resolved.active, resolved.index, resolved.candidates.length);
  }

  function completePlatformArrival(dest, { mode, lineId, toastTitle, toastDetail }) {
    self.x = dest.x;
    self.north = dest.north;
    self.floor = dest.floor;
    playBell();
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(
        JSON.stringify({
          type: 'transit',
          mode,
          ...(lineId !== undefined ? { lineId } : {}),
          x: dest.x,
          north: dest.north,
          floor: dest.floor,
          angle: self.angle,
        }),
      );
    }
    showToast(toastTitle, toastDetail);
    updatePlace();
  }

  function disembarkRider(dest) {
    riding = null;
    world?.setRiding(false);
    manualSelectionId = null;
    manualSelectionOrigin = null;
    lastRideMoveHintAt = -Infinity;
    completePlatformArrival(dest, {
      mode: 'disembark',
      toastTitle: t('toast.disembarkTitle', { station: localizeStation(dest) }),
      toastDetail: t('toast.disembarkDetail'),
    });
  }

  function warpToPlatform(dest, lineId) {
    cancelClickToMove({ clearHover: true });
    wayfinding?.stopFollowing({ reason: 'transit', silent: true });
    manualSelectionId = null;
    manualSelectionOrigin = null;
    navInput.pendingWalk = null;
    dirty = false;
    positionDirty = false;
    if (sitting) {
      sitting = false;
      if (self) self.sitting = false;
      world?.setSitting(false);
      dirty = true;
    }
    lastMove = performance.now();
    completePlatformArrival(dest, {
      mode: 'warp',
      lineId,
      toastTitle: t('toast.platformWarpTitle', { station: localizeStation(dest) }),
      toastDetail: t('toast.platformWarpDetail'),
    });
    checkInteractions();
  }

  function triggerInteraction() {
    if (!self || !activeAction) return;
    const act = activeAction;

    if (act.type === 'stand') {
      if (sitting) {
        sitting = false;
        if (self) self.sitting = false;
        world.setSitting(false);
        dirty = true;
      }
      showToast(t('toast.stoodUpTitle'), t('toast.stoodUpDetail'));
      checkInteractions();
      return;
    }

    if (act.type === 'platform-warp' && act.destination) {
      warpToPlatform(act.destination, act.lineId);
      return;
    }

    if (act.type === 'board') {
      const b = act.boardable;
      cancelClickToMove({ clearHover: true });
      wayfinding?.stopFollowing({ reason: 'transit', silent: true });
      if (sitting) dirty = true;
      sitting = false;
      if (self) self.sitting = false;
      world.setSitting(false);
      manualSelectionId = null;
      manualSelectionOrigin = null;
      lastRideMoveHintAt = -Infinity;
      riding = {
        kind: b.kind,
        vehicle: b.vehicle,
        stopRequested: false,
        boardedStationId: b.station?.id ?? null,
      };
      world.setRiding(true);
      playBell();
      world.celebrate('lanterns', self.x, self.north, self.floor);
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'transit', mode: 'board', vehicle: b.vehicle.id }));
      }
      const vehicleName =
        b.kind === 'trolley' ? localizeTrolley(b.vehicle) : localizeCableCar(b.vehicle);
      showToast(
        b.kind === 'trolley'
          ? t('toast.boardTrolleyTitle', { vehicle: vehicleName })
          : t('toast.boardCableCarTitle', { vehicle: vehicleName }),
        motion.paused ? t('toast.boardReducedMotionDetail') : t('toast.boardDetail'),
      );
      checkInteractions();
      return;
    }

    if (act.type === 'disembark-next' && riding) {
      const dest =
        world.transit.getNextStationPlatform(riding) ??
        world.transit.getDisembarkPlatform(riding, { allowFallback: true });
      if (dest) {
        disembarkRider(dest);
        return;
      }
    }

    if (act.type === 'disembark' && riding) {
      const dest = world.transit.getDisembarkPlatform(riding, { allowFallback: motion.paused });
      if (dest) {
        disembarkRider(dest);
        return;
      }
      riding.stopRequested = !riding.stopRequested;
      const pose = world.transit.getRiderPose(riding);
      const nextName = pose.nextStation
        ? localizeStation(pose.nextStation)
        : t('transit.nextStationFallback');
      if (riding.stopRequested) {
        playBell();
        showToast(
          t('toast.stopRequestedTitle'),
          t('toast.stopRequestedDetail', { station: nextName }),
        );
      } else {
        showToast(t('toast.stopCanceledTitle'), t('toast.stopCanceledDetail'));
      }
      checkInteractions();
      return;
    }

    if (act.type === 'bench') {
      cancelClickToMove({ clearHover: true });
      wayfinding?.stopFollowing({ reason: 'sit', silent: true });
      sitting = true;
      if (self) self.sitting = true;
      world.setSitting(true, act.bench.yaw);
      self.angle = act.bench.yaw;
      dirty = true;
      lookController.syncAimMarker();
      districtMap?.syncSelf({ positionChanged: false });
      world.celebrate('lanterns', self.x, self.north, self.floor);
      playNotes([261.63, 329.63, 392.0], 'sine', 0.09, 0.85);
      const locBench = localizeBench(act.bench);
      showToast(locBench.name, t('toast.benchDetail'));
      checkInteractions();
      return;
    }

    if (act.type === 'npc') {
      if (typeof npcTalkPending !== 'undefined' && npcTalkPending) return;
      const setNpcTalkPending = (pending) => {
        if (typeof npcTalkPending !== 'undefined') npcTalkPending = pending;
        if (typeof spotAction !== 'undefined' && spotAction) {
          if (pending) spotAction.setAttribute?.('aria-busy', 'true');
          else spotAction.removeAttribute?.('aria-busy');
        }
      };
      const finishNpcTalk = () => {
        if (!self) return;
        const currentArea = regionAt(self.x, self.north, self.floor)?.[0] ?? '';
        const npcArea = regionAt(act.npc.x, act.npc.north, act.npc.floor)?.[0] ?? '';
        const matchedDistrict =
          currentArea && npcArea && currentArea === npcArea ? currentArea : '';
        const allowContext = act.npc.lineCursor > 0;
        const coreLineCount =
          (act.npc?.def && typeof localizeNpc === 'function'
            ? localizeNpc(act.npc.def)?.lines?.length
            : 0) ||
          (act.npc?.def?.lines?.length ?? 0);
        const allowRepeat =
          coreLineCount > 0 &&
          ((Boolean(act.npc.restoredMet) && act.npc.lineCursor === 0) ||
            (allowContext && act.npc.lineCursor >= coreLineCount));
        const hasMeaningfulDiscovery =
          discoveredSpots.size > (discoveredSpots.has('arrival-checkpoint') ? 1 : 0);
        const speech = world.npcs.talk(act.npc, self.x, self.north, {
          alebrije: allowContext && Boolean(world.alebrijes?.hasNearby?.(self.x, self.north, 92)),
          discovered: allowContext && hasMeaningfulDiscovery,
          district: allowContext ? matchedDistrict : '',
          repeat: allowRepeat,
        });
        if (!speech?.text?.trim()) return;
        const npcId = act.npc?.def?.id ?? act.npc?.id;
        const firstTime = Boolean(npcId) && !metNpcs.has(npcId);
        const prevMetCount = metNpcs.size;
        const totalNpcs = npcs.length;
        if (firstTime) {
          metNpcs.add(npcId);
          world.npcs?.syncMetNpcs?.(metNpcs);
          persistJournalProgress();
          districtMap?.syncProgress();
        }
        if (npcId) {
          const activeWaypoint = districtMap?.getWaypoint?.();
          if (activeWaypoint?.kind === 'npc' && activeWaypoint.id === npcId) {
            districtMap.clearWaypoint?.();
          }
        }
        const completedAllNpcs =
          firstTime && totalNpcs > 0 && prevMetCount < totalNpcs && metNpcs.size === totalNpcs;
        const soundKind = speech.sound ?? speech.prop;
        const dx = act.npc.x - self.x;
        const dn = act.npc.north - self.north;
        const horiz = Math.hypot(dx, dn);
        const yaw = Number.isFinite(world.yaw) ? world.yaw : (self.angle ?? 0);
        const rightX = Math.cos(yaw);
        const rightN = -Math.sin(yaw);
        const pan = horiz > 0.01 ? ((dx * rightX + dn * rightN) / horiz) * 0.75 : 0;
        cocoAudio.playNpcTalkChime(soundKind, pan);
        world.celebrate(
          completedAllNpcs ? 'concert_finale' : (NPC_TALK_CELEBRATE[soundKind] ?? 'petal_whirl'),
          act.npc.x,
          act.npc.north,
          act.npc.floor,
        );
        showToast(
          firstTime
            ? t('toast.npcMetTitle', {
                name: speech.name,
                role: speech.role,
                count: metNpcs.size,
                total: totalNpcs,
              })
            : `${speech.name} (${speech.role})`,
          speech.text,
        );
        if (completedAllNpcs) {
          showToast(
            t('toast.residentsCompleteTitle', { total: totalNpcs }),
            t('toast.residentsCompleteDetail'),
          );
          if (typeof announcer !== 'undefined') {
            announcer?.announcePolite?.(t('announce.residentsComplete', { total: totalNpcs }));
          }
        }
      };
      const startNpcTalk = () => {
        if (!self) return;
        if (typeof npcTalkPending !== 'undefined' && npcTalkPending) return;
        const dialogueLocale = typeof getLocale === 'function' ? getLocale() : 'en';
        const dialogueReady =
          typeof hasNpcDialogue === 'function' ? hasNpcDialogue(dialogueLocale) : true;
        if (!dialogueReady && typeof loadNpcDialogue === 'function') {
          setNpcTalkPending(true);
          void (async () => {
            try {
              let targetLocale = dialogueLocale;
              while (true) {
                await loadNpcDialogue(targetLocale);
                if (!self) return;
                const nextLocale = typeof getLocale === 'function' ? getLocale() : targetLocale;
                if (nextLocale === targetLocale) break;
                targetLocale = nextLocale;
                if (typeof hasNpcDialogue === 'function' && hasNpcDialogue(targetLocale)) break;
              }
            } catch {
              if (!self) return;
              if (typeof showHudDeferredLoadError === 'function') {
                showHudDeferredLoadError('npc', () => {
                  if (self) startNpcTalk();
                });
              }
              return;
            } finally {
              setNpcTalkPending(false);
            }
            if (!self) return;
            finishNpcTalk();
          })();
          return;
        }
        finishNpcTalk();
      };
      startNpcTalk();
      return;
    }

    if (act.type === 'spot') {
      const spot = act.spot;
      const locSpot = localizeSpot(spot);
      if (spot.sit) {
        cancelClickToMove({ clearHover: true });
        sitting = !sitting;
        if (self) self.sitting = sitting;
        world.setSitting(sitting);
        dirty = true;
        if (sitting) {
          world.celebrate(spot.event, self.x, self.north, self.floor);
          playNotes([293.66, 369.99, 440.0, 587.33]);
          showToast(
            locSpot.name,
            spot.kind === 'cafe' ? t('toast.cafeSitDetail') : t('toast.restSitDetail'),
          );
        } else {
          showToast(locSpot.name, t('toast.spotStandDetail'));
        }
        checkInteractions();
        return;
      }
      if (spot.kind === 'meeting') {
        const action = act.slideAction === 'prev' ? 'prev' : 'next';
        triggerMeetingSlideAction(spot.id, action);
        return;
      }
      let spotArchetype = null;
      if (spot.event === 'alebrije_swoop') {
        const nearest = world.alebrijes?.queryNearestAudioTarget?.(
          self.x,
          self.north,
          self.floor,
          Infinity,
        );
        if (nearest?.archetype) {
          spotArchetype = nearest.archetype;
        } else {
          let bestDistSq = Infinity;
          for (let i = 0; i < alebrijes.length; i++) {
            const a = alebrijes[i];
            const dx = (a.cx ?? 0) - self.x;
            const dn = -(a.cz ?? 0) - self.north;
            const dSq = dx * dx + dn * dn;
            if (dSq < bestDistSq) {
              bestDistSq = dSq;
              spotArchetype = a.archetype ?? null;
            }
          }
        }
      }
      const feedback = resolveSpotInteractionFeedback(spot, {
        locSpot,
        transit,
        counters: { gymReps, candlesLit, marketSamples },
        player: self,
        yaw: world.yaw,
        archetype: spotArchetype,
      });
      gymReps = feedback.counters.gymReps;
      candlesLit = feedback.counters.candlesLit;
      marketSamples = feedback.counters.marketSamples;
      playFeedbackAudio(cocoAudio, feedback.audio);
      if (feedback.effect) {
        world.celebrate(feedback.effect, self.x, self.north, self.floor);
      }
      const toastTitle = feedback.toast.titleKey
        ? t(feedback.toast.titleKey, feedback.toast.titleParams)
        : feedback.toast.title;
      const toastDetail = feedback.toast.detailKey
        ? t(feedback.toast.detailKey, feedback.toast.detailParams)
        : feedback.toast.detail;
      showToast(toastTitle, toastDetail);
      if (feedback.refreshInteractions) checkInteractions();
    }
  }

  let districtMap = null;
  let pendingMapOpen = null;
  let mapGeometry = null;

  function drawMap() {
    mapGeometry = buildMapGeometry();
    renderBaseMapPaths(get('map-regions'), mapGeometry);
    const { vbX, vbY, vbW, vbH } = mapGeometry.bounds;
    get('district-plan').setAttribute('viewBox', `${vbX} ${vbY} ${vbW} ${vbH}`);
  }

  function requestTeleport(payload) {
    if (!self || socket?.readyState !== WebSocket.OPEN) {
      showToast(t('teleport.rejectedTitle'), t('teleport.offlineDetail'));
      return false;
    }
    cancelClickToMove({ clearHover: true });
    socket.send(JSON.stringify({ type: 'teleport', ...payload }));
    return true;
  }

  function syncDistrictMapTriggers(
    expanded = Boolean(districtMap?.isOpen()) || pendingMapOpen !== null,
  ) {
    syncLazyOverlayTriggers([mapToggle], {
      controlsId: 'district-map-modal',
      mounted: Boolean(districtMapModal),
      expanded,
    });
  }

  const loadDistrictMap = createDeferredLoader(
    () =>
      Promise.all([
        import('./hud-modal-chrome.css'),
        import('./district-map-modal.css'),
        import('./district-map.js'),
      ]).then(([, , { createDistrictMap, mountDistrictMapModal }]) => {
        districtMapModal = mountDistrictMapModal(hud);
        districtMapOverlay.element = districtMapModal;
        syncDistrictMapTriggers();
        if (getLocale() !== 'en') {
          applyStaticLocale(districtMapModal);
        }
        districtMap = createDistrictMap({
          geometry: mapGeometry,
          getSelf: () => self,
          getOthers: () => others,
          getNpcs: () => world.npcs?.getAgents() ?? [],
          getNpcById: (id) => world.npcs?.getAgentById?.(id) ?? null,
          getAlebrijes: () => world.alebrijes?.getPositions?.() ?? [],
          getAlebrijeById: (id) => world.alebrijes?.getPositionById?.(id) ?? null,
          isPeerBlocked: (id) => blockedPeers.has(id),
          discoveredSpots,
          triggeredEvents,
          metNpcs,
          spottedAlebrijes,
          onOpen: () => {
            clearInput();
            syncDistrictMapTriggers(true);
          },
          onClose: ({ reason }) => {
            syncDistrictMapTriggers(false);
            if (reason === 'pointer') focusWorld();
          },
          onWaypointReached: (target) => {
            showToast(t('toast.waypointReachedTitle'), target.title);
            announcer.announcePolite(t('wayfinding.arrivedAnnounce', { title: target.title }));
          },
          onWaypointChange: (next) => {
            if (wayfinding) {
              wayfinding.handleWaypointChange(next);
            } else if (next) {
              pendingWayfindingRetry = () => {
                void ensureWayfinding().then((wf) => wf?.handleWaypointChange(next));
              };
              void ensureWayfinding().then((wf) => wf?.handleWaypointChange(next));
            }
          },
          isFollowingVisitor: (id) => Boolean(wayfinding?.isFollowing(id)),
          onToggleFollow: (id) => {
            pendingWayfindingRetry = () => {
              void ensureWayfinding().then((wf) => wf?.toggleFollow(id));
            };
            void ensureWayfinding().then((wf) => wf?.toggleFollow(id));
          },
          onTeleport: requestTeleport,
          onCopyLandmarkLink: (target) => copyLandmarkLink(target, { showFeedbackToast: false }),
          announcer,
        });
        districtMap.syncProgress();
        districtMap.syncVisitors();
        if (self) districtMap.syncSelf();
        if (pendingMapOpen !== null) {
          const openOptions = pendingMapOpen;
          pendingMapOpen = null;
          if (self) {
            districtMap.open(openOptions);
          }
        }
        return districtMap;
      }),
    {
      fallback: null,
      triggers: () => [mapToggle, routeCard].filter(Boolean),
      logLabel: 'district map',
      onError() {
        const failedOptions = pendingMapOpen;
        if (pendingMapOpen !== null) {
          pendingMapOpen = null;
          if (districtMapModal) districtMapModal.hidden = true;
        }
        syncDistrictMapTriggers(false);
        showHudDeferredLoadError('map', () => {
          overlayManager.open('district-map', {
            ...(failedOptions ?? {}),
            opener: failedOptions?.opener ?? mapToggle,
          });
        });
      },
    },
  );

  function ensureDistrictMap() {
    const activeLocale = getLocale();
    if (!hasLocaleData(activeLocale)) {
      void loadLocaleData(activeLocale)
        .then(() => {
          districtMap?.refreshLocale?.();
        })
        .catch(() => {});
    }
    return loadDistrictMap();
  }

  const lookController = createLookController({
    getSelf: () => self,
    getWorld: () => world,
    hud,
    mapAim,
    onHeadingChanged: () => {
      dirty = true;
      districtMap?.syncSelf({ positionChanged: false });
    },
  });

  const arrivalBackgroundInert = createBackgroundInertController(arrival, {
    levels: 1,
    initialTargets: canvas?.inert ? [canvas] : [],
    exclude: (el) => el?.id === 'webgl-notice',
  });

  const overlayManager = createHudOverlayManager({
    doc: document,
    canvas,
    focusWorld,
    releaseLook,
  });

  const photoModeController = createPhotoModeController({
    doc: document,
    canvas,
    trigger: audioSettingsSummary,
    photoBar,
    primaryFocus: photoShutter,
    fallbackFocus: [
      photoToolsToggle,
      photoTimerToggle,
      photoCopy,
      photoViewToggle,
      photoSelfieToggle,
      photoExit,
    ],
    overlayManager,
    canEnter: () => Boolean(self),
    focusWorld,
    releaseLook,
    onStateChange: (active) => {
      overlayManager.close('photo-tools', { reason: 'programmatic', restoreFocus: false });
      photoMode = active;
      photoToolsOpen = false;
      if (!photoMode) {
        cancelPhotoCountdown();
        photoMoveEnabled = false;
        photoZoomFov = PHOTO_FOV_DEFAULT;
        world?.resetPhotoFov?.();
        syncPhotoZoomUI(PHOTO_FOV_DEFAULT);
        if (world?.selfieOrbit) {
          world.setSelfieOrbit(false);
          updateCameraUI();
        }
      } else {
        overlayManager.close('emote-picker-popover', {
          reason: 'programmatic',
          restoreFocus: false,
        });
        closeVisitorCard({ restoreFocus: false, announce: false });
        cancelClickToMove({ clearHover: true });
        setInteractiveToastsPaused(true, { restoreFocus: false });
        void loadPhotoModule().catch(() => {});
      }
      document.body.classList.toggle('photo-mode', photoMode);
      document.body.classList.toggle('photo-mode-move', photoMode && photoMoveEnabled);
      if (!photoMode) {
        setInteractiveToastsPaused(false);
      }
      wayfinding?.setPhotoMode?.(photoMode);
      syncVoiceRangeHalo();
      updatePhotoUI();
    },
    onAnnounce: (active) => {
      if (active) {
        showToast(
          t('photo.toastEnterTitle'),
          t(coarsePointer.matches ? 'photo.toastEnterDetailTouch' : 'photo.toastEnterDetail'),
        );
      } else {
        showToast(t('photo.toastExitTitle'), t('photo.toastExitDetail'));
      }
    },
  });

  function flushPendingRosterSync() {
    if (!rosterUi || !presenceCard?.open) return;
    if (rosterPresenceDirty) {
      if (rosterRefreshTimer) {
        clearTimeout(rosterRefreshTimer);
        rosterRefreshTimer = null;
      }
      const refreshExisting = rosterRefreshExistingDirty || rosterAreasDirty;
      rosterPresenceDirty = false;
      rosterAreasDirty = false;
      rosterRefreshExistingDirty = false;
      updatePresence({ syncMap: false, refreshExisting });
    } else if (rosterAreasDirty) {
      if (rosterRefreshTimer) {
        clearTimeout(rosterRefreshTimer);
        rosterRefreshTimer = null;
      }
      refreshRosterAreas();
    }
  }

  overlayManager.register('room-switcher', {
    element: hudRoomSwitcher,
    trigger: hudRoomSummary,
    fallbackTrigger: audioSettingsSummary,
    isDetails: true,
    onOpen: () => {
      void ensureHudRoomSwitcher().then((ctrl) => {
        if (!ctrl?.isSwitching()) ctrl?.clearError();
        ctrl?.render();
        flushPendingRosterSync();
      });
      startOccupancyPolling({ immediate: true });
      flushPendingRosterSync();
    },
    onClose: () => {
      stopOccupancyPolling();
      if (!hudRoomController?.isSwitching()) hudRoomController?.clearError();
      rosterUi?.clearSearch();
    },
  });

  let soloBannerInstance = null;
  let soloBannerDismissedBeforeMount = false;
  let pendingSoloBannerShow = null;
  const ensureSoloWelcomeBanner = createDeferredLoader(
    () =>
      Promise.all([import('./hud-solo-welcome.css'), import('./hud-solo-welcome.js')]).then(
        ([, { mountSoloWelcomeBanner }]) => {
          if (!soloBannerInstance) {
            soloWelcomeBanner = mountSoloWelcomeBanner(hudStack);
            if (soloWelcomeBanner && getLocale() !== 'en') {
              applyStaticLocale(soloWelcomeBanner);
            }
            soloWelcomeInvite = get('solo-welcome-invite');
            soloWelcomeMap = get('solo-welcome-map');
            soloWelcomeDismiss = get('solo-welcome-dismiss');
            if (soloWelcomeInvite) {
              overlayManager.attachTrigger('invite-share', soloWelcomeInvite);
              inviteShareModal.syncTriggers();
              soloWelcomeInvite.addEventListener('click', handleInviteClick);
            }
            soloWelcomeMap?.addEventListener('click', (event) => {
              event.stopPropagation();
              overlayManager.open('district-map', { opener: soloWelcomeMap });
            });
            soloWelcomeDismiss?.addEventListener('click', (event) => {
              soloBannerController.dismiss();
              releaseHudFocus(event);
            });
            soloBannerInstance = createSoloBannerController({
              element: soloWelcomeBanner,
              doc: document,
              onRestoreFocus: focusWorld,
            });
            if (soloBannerDismissedBeforeMount) {
              soloBannerInstance.dismiss();
            }
          }
          return soloBannerInstance;
        },
      ),
    { fallback: null, logLabel: 'solo welcome banner' },
  );

  const soloBannerController = {
    show(opts = {}) {
      if (soloBannerInstance) {
        soloBannerInstance.show(opts);
        return;
      }
      if (opts.hasOthers || opts.isReconnect || soloBannerDismissedBeforeMount) {
        pendingSoloBannerShow = null;
        return;
      }
      pendingSoloBannerShow = opts;
      void ensureSoloWelcomeBanner().then((ctrl) => {
        if (!ctrl || !pendingSoloBannerShow) return;
        const next = pendingSoloBannerShow;
        pendingSoloBannerShow = null;
        ctrl.show(next);
      });
    },
    syncPresence(count) {
      if (count > 0) pendingSoloBannerShow = null;
      soloBannerInstance?.syncPresence(count);
    },
    dismiss() {
      pendingSoloBannerShow = null;
      soloBannerDismissedBeforeMount = true;
      soloBannerInstance?.dismiss();
    },
    reset() {
      pendingSoloBannerShow = null;
      soloBannerDismissedBeforeMount = false;
      soloBannerInstance?.reset();
    },
  };

  function formatPresenceAlertSegment(kind, visitors) {
    if (visitors.length === 1) {
      return t(kind === 'join' ? 'presence.joinedSingle' : 'presence.leftSingle', {
        name: visitors[0].name,
      });
    }
    return t(kind === 'join' ? 'presence.joinedBatch' : 'presence.leftBatch', {
      count: visitors.length,
    });
  }

  function handlePresenceAlertFlush({ joined, left, shouldChime }) {
    const doNotDisturb = Boolean(quietMode) || self?.status === 'busy';
    if (!self || doNotDisturb || photoMode) return;
    const visibleJoined = joined.filter((v) => v.id !== self.id && !blockedPeers.has(v.id));
    const visibleLeft = left.filter((v) => v.id !== self.id && !blockedPeers.has(v.id));
    if (visibleJoined.length === 0 && visibleLeft.length === 0) return;

    let title = '';
    let detail = '';
    if (visibleJoined.length > 0 && visibleLeft.length > 0) {
      title = formatPresenceAlertSegment('join', visibleJoined);
      detail = formatPresenceAlertSegment('leave', visibleLeft);
    } else if (visibleJoined.length > 0) {
      title = formatPresenceAlertSegment('join', visibleJoined);
    } else {
      title = formatPresenceAlertSegment('leave', visibleLeft);
    }

    if (!eventToast.hidden && !presenceToastActive) {
      announcer.announcePolite(formatToastAnnouncement({ title, detail }));
    } else {
      const shown = showToast(title, detail, {
        durationMs: 3600,
        announce: true,
      });
      if (shown) {
        presenceToastActive = true;
      }
    }

    if (shouldChime && chatAlertsEnabled && !doNotDisturb) {
      cocoAudio.playPresenceAlert(visibleJoined.length > 0 ? 'join' : 'leave');
    }
  }

  const presenceAlertQueue = createPresenceAlertQueue({
    onFlush: handlePresenceAlertFlush,
  });

  function clearDeferredOnboarding() {
    onboardingDeferredInMeetingZone = false;
    onboardingArrivalGeneration += 1;
    pendingOnboardingSteps.clear();
  }

  function completeOnboardingStep(stepId) {
    if (onboardingDeferredInMeetingZone) {
      pendingOnboardingSteps.add(stepId);
    } else if (onboardingChecklist) {
      onboardingChecklist.completeStep(stepId);
      onboardingBodyScrollObserver?.sync();
    } else if (ensureOnboardingChecklist.isPending()) {
      pendingOnboardingSteps.add(stepId);
    }
  }

  function flushPendingOnboardingSteps() {
    if (!onboardingChecklist || pendingOnboardingSteps.size === 0) return;
    for (const stepId of pendingOnboardingSteps) {
      onboardingChecklist.completeStep(stepId);
    }
    pendingOnboardingSteps.clear();
    onboardingBodyScrollObserver?.sync();
  }

  function showArrivalOnboardingChecklist() {
    const gen = onboardingArrivalGeneration;
    void ensureOnboardingChecklist().then((ctrl) => {
      if (!ctrl || !self || gen !== onboardingArrivalGeneration) return;
      const shownOnboarding = ctrl.showOnArrival({
        isReconnect: false,
        isRoomSwitch: false,
      });
      if (shownOnboarding) {
        flushPendingOnboardingSteps();
      } else {
        pendingOnboardingSteps.clear();
        soloBannerController.show({ hasOthers: others.size > 0, isReconnect: false });
      }
      onboardingBodyScrollObserver?.sync();
    });
  }

  const ensureOnboardingChecklist = createDeferredLoader(
    () =>
      Promise.all([import('./hud-onboarding.css'), import('./hud-onboarding.js')]).then(
        ([, { createOnboardingChecklistController, mountOnboardingChecklist }]) => {
          if (!onboardingChecklist) {
            onboardingChecklistEl = mountOnboardingChecklist(hudStack);
            if (onboardingChecklistEl && getLocale() !== 'en') {
              applyStaticLocale(onboardingChecklistEl);
            }
            onboardingTitleEl = get('onboarding-checklist-title');
            onboardingProgressEl = get('onboarding-checklist-progress');
            onboardingCompleteMsg = get('onboarding-complete-msg');
            onboardingToggleBtn = get('onboarding-toggle-btn');
            onboardingBodyEl = get('onboarding-checklist-body');
            onboardingHelpBtn = get('onboarding-help-btn');
            onboardingDismissBtn = get('onboarding-dismiss-btn');
            onboardingStepElements = {
              move: {
                item: get('onboarding-step-move'),
                title: get('onboarding-step-move-title'),
                hint: get('onboarding-step-move-hint'),
                iconUse: get('onboarding-step-move-icon'),
                status: get('onboarding-step-move-status'),
              },
              map: {
                item: get('onboarding-step-map'),
                title: get('onboarding-step-map-title'),
                hint: get('onboarding-step-map-hint'),
                iconUse: get('onboarding-step-map-icon'),
                status: get('onboarding-step-map-status'),
              },
              communicate: {
                item: get('onboarding-step-communicate'),
                title: get('onboarding-step-communicate-title'),
                hint: get('onboarding-step-communicate-hint'),
                iconUse: get('onboarding-step-communicate-icon'),
                status: get('onboarding-step-communicate-status'),
              },
              emote: {
                item: get('onboarding-step-emote'),
                title: get('onboarding-step-emote-title'),
                hint: get('onboarding-step-emote-hint'),
                iconUse: get('onboarding-step-emote-icon'),
                status: get('onboarding-step-emote-status'),
              },
            };
            onboardingChecklist = createOnboardingChecklistController({
              element: onboardingChecklistEl,
              titleEl: onboardingTitleEl,
              progressEl: onboardingProgressEl,
              completeEl: onboardingCompleteMsg,
              toggleButton: onboardingToggleBtn,
              bodyEl: onboardingBodyEl,
              stepElements: onboardingStepElements,
              helpButton: onboardingHelpBtn,
              dismissButton: onboardingDismissBtn,
              readStorage,
              writeStorage,
              t,
              announcer,
              isCoarsePointer: () => coarsePointer.matches,
              isCompactLayout: isCompactOnboardingViewport,
              isReducedMotion: () =>
                Boolean(
                  motion.paused || window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches,
                ),
              doc: document,
              onRestoreFocus: focusWorld,
            });
            onboardingBodyScrollObserver = observeScrollableFocusability(onboardingBodyEl);
            window.addEventListener('pagehide', cleanupOnboardingBodyScrollObserver);
            onboardingToggleBtn?.addEventListener('click', (event) => {
              event.stopPropagation();
              onboardingChecklist?.toggleCollapsed();
              onboardingBodyScrollObserver?.sync();
            });
            onboardingHelpBtn?.addEventListener('click', (event) => {
              event.stopPropagation();
              overlayManager.open('controls-help', { opener: onboardingHelpBtn });
            });
            onboardingDismissBtn?.addEventListener('click', (event) => {
              onboardingChecklist?.dismiss();
              onboardingBodyScrollObserver?.sync();
              releaseHudFocus(event);
            });
            overlayManager.attachTrigger('controls-help', onboardingHelpBtn);
            controlsHelpModal.syncTriggers();
          }
          return onboardingChecklist;
        },
      ),
    {
      fallback: null,
      triggers: () => [onboardingReplayToggle, audioSettingsSummary].filter(Boolean),
      logLabel: 'onboarding checklist',
      onError() {
        pendingOnboardingSteps.clear();
        showHudDeferredLoadError('onboarding', () => {
          void ensureOnboardingChecklist().then((ctrl) => {
            if (ctrl && self) {
              ctrl.replay();
              onboardingBodyScrollObserver?.sync();
            }
          });
        });
      },
    },
  );

  let settingsPopoverMounted = false;

  const ensureSettingsPopover = createDeferredLoader(
    () =>
      Promise.all([import('./hud-settings-popover.css'), import('./hud-settings-popover.js')]).then(
        ([, mod]) => {
          if (!settingsPopoverMounted) {
            const popoverEl = mod.mountSettingsPopover(audioSettings);
            if (popoverEl && getLocale() !== 'en') {
              applyStaticLocale(popoverEl);
            }
            settingsTabGeneral = get('settings-tab-general');
            settingsTabAudio = get('settings-tab-audio');
            settingsTabDisplay = get('settings-tab-display');
            settingsPanelGeneral = get('settings-panel-general');
            settingsDesktopAlertsButton = get('settings-desktop-alerts-toggle');
            settingsDesktopAlertsLabel = get('settings-desktop-alerts-label');
            settingsDesktopAlertsStatus = get('settings-desktop-alerts-status');
            settingsCaptionsButton = get('settings-captions-toggle');
            settingsCaptionsLabel = get('settings-captions-label');
            settingsCaptionsNote = get('settings-captions-note');
            settingsPanelAudio = get('settings-panel-audio');
            settingsPanelDisplay = get('settings-panel-display');
            settingsRespawnButton = get('settings-respawn');
            navPadToggle = get('nav-pad-toggle');
            controlsHelpToggle = get('controls-help-toggle');
            onboardingReplayToggle = get('onboarding-replay-toggle');
            settingsCameraButton = get('settings-camera-toggle');
            settingsCameraLabel = get('settings-camera-label');
            settingsPhotoButton = get('settings-photo-toggle');
            settingsPhotoLabel = get('settings-photo-label');
            settingsAudioButton = get('settings-audio-toggle');
            settingsAudioLabel = get('settings-audio-label');
            settingsQuietButton = get('settings-quiet-toggle');
            settingsQuietLabel = get('settings-quiet-label');
            shortcutsButton = get('shortcuts-toggle');
            shortcutsLabel = get('shortcuts-label');
            micModeSelect = get('mic-mode');
            micDeviceSelect = get('mic-device');
            micTestToggle = get('mic-test-toggle');
            micTestLabel = get('mic-test-label');
            micLevelMeter = get('mic-level-meter');
            micLevelFill = get('mic-level-fill');
            micTestStatus = get('mic-test-status');
            voiceEchoCancellationInput = get('voice-echo-cancellation');
            voiceNoiseSuppressionInput = get('voice-noise-suppression');
            voiceAutoGainControlInput = get('voice-auto-gain-control');
            speakerDeviceSelect = get('speaker-device');
            speakerTestButton = get('speaker-test');
            speakerUnsupported = get('speaker-unsupported');
            speakerStatus = get('speaker-status');
            musicVolumeInput = get('music-volume');
            musicVolumeValue = get('music-volume-value');
            musicDuckingInput = get('music-ducking');
            musicDuckingStatus = get('music-ducking-status');
            sfxVolumeInput = get('sfx-volume');
            sfxVolumeValue = get('sfx-volume-value');
            voiceVolumeInput = get('voice-volume');
            voiceVolumeValue = get('voice-volume-value');
            webcamDeviceSelect = get('webcam-device');
            webcamPreviewToggle = get('webcam-preview-toggle');
            webcamPreviewLabel = get('webcam-preview-label');
            webcamSettingsPreview = get('webcam-settings-preview');
            webcamSettingsPreviewVideo = get('webcam-settings-preview-video');
            webcamSettingsStatus = get('webcam-settings-status');
            webcamSettingsRecovery = get('webcam-settings-recovery');
            webcamLowBandwidthInput = get('webcam-low-bandwidth');
            lookSensitivityInput = get('look-sensitivity');
            lookSensitivityValue = get('look-sensitivity-value');
            invertYInput = get('invert-y');
            graphicsPresetSelect = get('graphics-preset');
            graphicsBloomInput = get('graphics-bloom');

            bindLocaleButton?.(get('hud-locale-toggle'));
            hudMicLevelRenderer = mod.createMicLevelRenderer([
              { container: audioSettings, fill: micLevelFill, meter: micLevelMeter },
            ]);
            mod.createSettingsTabsController({
              initialTab: 'general',
              tabs: [
                { id: 'general', button: settingsTabGeneral, panel: settingsPanelGeneral },
                { id: 'audio', button: settingsTabAudio, panel: settingsPanelAudio },
                { id: 'display', button: settingsTabDisplay, panel: settingsPanelDisplay },
              ],
            });
            if (self) {
              settingsPanelDisplay?.querySelector('.settings-graphics')?.append(motionButton);
            }
            overlayManager.attachTrigger('controls-help', controlsHelpToggle, { expanded: true });
            controlsHelpModal.syncTriggers();
            if (navPadToggle) {
              overlayManager.attachTrigger('nav-pad', navPadToggle, {
                primary: true,
                expanded: true,
              });
              syncNavPadTriggers();
              navPadToggle.addEventListener('click', (event) => {
                const reason = event.detail > 0 ? 'pointer' : 'keyboard';
                if (!navPad || navPad.hidden) {
                  overlayManager.open('nav-pad', { reason });
                  releaseHudFocus(event);
                } else {
                  overlayManager.close('nav-pad', { reason });
                }
              });
            }
            wireSettingsPopoverListeners(mod);
            settingsPopoverMounted = true;

            syncVolumeControls();
            renderSettingsWebcamUI();
            void refreshCameraDevices();
            syncCameraControls();
            syncGraphicsControls();
            syncAudioProcessingControls();
            syncHudMicModeOptionLabel();
            pttKeyController = mod.createPttKeyController({
              root: popoverEl,
              isVisible: () => !coarsePointer.matches && getSavedMicMode() === 'ptt',
              getActiveKey: getActivePttKey,
              onSelectKey: applyPttKeySelection,
              onReleasePtt: () => getVoice()?.setPushToTalk(false),
              t,
              announcer,
            });
            updateAudioButton();
            updateQuietModeUI();
            updateLiveCaptionsUI();
            if (backgroundAlerts) {
              updateDesktopAlertsUI();
            } else {
              void ensureBackgroundAlerts().then(() => updateDesktopAlertsUI());
            }
            updateShortcutsUI();
            updateCameraUI();
            updatePhotoUI();
            syncSettingsRespawnDisabled();
            if (speakerDeviceSelect && speakerUnsupported) {
              const supported = Boolean(cocoAudio.supportsOutputDevice);
              speakerDeviceSelect.hidden = !supported;
              speakerUnsupported.hidden = supported;
            }
            if (speakerTestButton) {
              speakerTestButton.textContent =
                speakerTestButton.dataset.state === 'playing'
                  ? t('hud.speakerTestPlaying')
                  : t('hud.speakerTest');
            }
            renderMicTestUI({ announce: false });
            renderSpeakerStatus({ announce: false });
          }
          return mod;
        },
      ),
    {
      fallback: null,
      triggers: () => [audioSettingsSummary].filter(Boolean),
      logLabel: 'settings popover',
      onError() {
        if (audioSettings?.open) {
          overlayManager.close('audio-settings', { reason: 'programmatic' });
        }
        showHudDeferredLoadError('settings', () => {
          overlayManager.open('audio-settings', { opener: audioSettingsSummary });
        });
      },
    },
  );

  overlayManager.register('audio-settings', {
    element: audioSettings,
    trigger: audioSettingsSummary,
    isDetails: true,
    onOpen: () => {
      void ensureSettingsPopover().then((mod) => {
        if (!mod || !audioSettings?.open) return;
        micLevelRenderer.flush();
        void refreshAudioDevices();
      });
    },
    onClose: () => {
      pttKeyController?.stopCapture({ clearError: true });
      getVoice()?.stopTest();
      renderMicLevel(0, { force: true });
    },
  });

  function syncNavPadTriggers(
    expanded = Boolean((navPad && !navPad.hidden) || pendingNavPadOpen !== null),
  ) {
    syncLazyOverlayTriggers([navPadToggle], {
      controlsId: 'nav-pad',
      mounted: Boolean(navPad),
      expanded,
    });
  }

  function showMountedNavPad(options = {}) {
    if (!navPad) return;
    navPad.hidden = false;
    overlayManager.syncExpandedState('nav-pad', true);
    syncNavPadTriggers(true);
    if (options?.reason === 'keyboard') {
      navPad.scrollTop = 0;
      navPadClose?.focus({ preventScroll: true });
    }
  }

  const ensureNavPad = createDeferredLoader(
    () =>
      Promise.all([import('./hud-nav-controls.css'), import('./hud-nav-pad.js')]).then(
        ([, { mountNavPad }]) => {
          if (!navPad) {
            navPad = mountNavPad(hud);
            if (navPad && getLocale() !== 'en') {
              applyStaticLocale(navPad);
            }
            navPadClose = get('nav-pad-close');
            navRunToggle = get('nav-run-toggle');
            navZoomIn = get('nav-zoom-in');
            navZoomOut = get('nav-zoom-out');
            navPadButtons = Array.from(navPad.querySelectorAll('[data-nav-action]'));
            navPadOverlay.element = navPad;
            syncNavPadTriggers();
            wireNavPadListeners();
            setPadRun(navInput.padRun);
            updateCameraUI();
          }
          return navPad;
        },
      ),
    {
      fallback: null,
      triggers: () => [navPadToggle, touchModeToggle].filter(Boolean),
      logLabel: 'navigation pad',
      onError() {
        const failedOptions = pendingNavPadOpen;
        pendingNavPadOpen = null;
        overlayManager.syncExpandedState('nav-pad', false);
        syncNavPadTriggers(false);
        if (coarsePointer.matches && navInput.touchMode === 'pad') {
          syncTouchModeUI('joystick');
        }
        showHudDeferredLoadError('navPad', () => {
          overlayManager.open('nav-pad', failedOptions ?? {});
        });
      },
    },
  );

  const ensureTouchControls = createDeferredLoader(
    () =>
      Promise.all([import('./hud-nav-controls.css'), import('./hud-touch-controls.js')]).then(
        ([, { mountTouchControls }]) => {
          if (!touchControls) {
            touchControls = mountTouchControls(hud);
            if (touchControls && getLocale() !== 'en') {
              applyStaticLocale(touchControls);
            }
            joystick = get('joystick');
            joystickThumb = get('joystick-thumb');
            touchPttButton = get('touch-ptt');
            touchPttLabel = get('touch-ptt-label');
            touchModeToggle = get('touch-mode-toggle');
            overlayManager.attachTrigger('nav-pad', touchModeToggle);
            wireTouchControlsListeners();
            syncTouchModeUI(navInput.touchMode);
            syncTouchPttUI();
          }
          return touchControls;
        },
      ),
    {
      fallback: null,
      logLabel: 'touch controls',
      onError() {
        showHudDeferredLoadError('touch', () => {
          if (coarsePointer.matches) void ensureTouchControls();
        });
      },
    },
  );

  const navPadOverlay = overlayManager.register('nav-pad', {
    element: navPad,
    trigger: navPadToggle,
    triggers: [navPadToggle, chatToggle].filter(Boolean),
    expandedTriggers: [navPadToggle].filter(Boolean),
    fallbackTrigger: audioSettingsSummary,
    isOpen: () => Boolean((navPad && !navPad.hidden) || pendingNavPadOpen !== null),
    open: (options) => {
      if (navPad) {
        showMountedNavPad(options);
        return;
      }
      pendingNavPadOpen = options ?? {};
      syncNavPadTriggers(true);
      void ensureNavPad().then((pad) => {
        if (!pad || pendingNavPadOpen === null) return;
        const openOptions = pendingNavPadOpen;
        pendingNavPadOpen = null;
        if (self) {
          showMountedNavPad(openOptions);
        }
      });
    },
    close: () => {
      pendingNavPadOpen = null;
      if (navPad) navPad.hidden = true;
      overlayManager.syncExpandedState('nav-pad', false);
      syncNavPadTriggers(false);
      releasePadHolds();
      if (coarsePointer.matches && navInput.touchMode === 'pad') {
        syncTouchModeUI('joystick');
      }
    },
  });

  let chatImageController = null;
  let chatImageControllerPromise = null;
  function ensureChatImageController() {
    if (chatImageController) return Promise.resolve(chatImageController);
    if (!chatImageControllerPromise) {
      chatImageControllerPromise = import('./chat-images.js')
        .then(({ createChatImageController }) => {
          chatImageController = createChatImageController({
            hud,
            overlayManager,
            isChatComposerBlocked,
            getActiveRoomId,
            getSessionToken: () => resumeToken,
            showChatStatus,
            clearChatStatus,
            announcer,
            t,
            formatChatTime,
          });
          return chatImageController;
        })
        .catch(() => {
          chatImageControllerPromise = null;
          return null;
        });
    }
    return chatImageControllerPromise;
  }
  function renderChatAttachment(container, payload, doc) {
    if (chatImageController) {
      chatImageController.renderAttachment(container, payload, doc);
      return;
    }
    const slot = doc.createElement('div');
    slot.className = 'chat-attachment';
    container.append(slot);
    void ensureChatImageController().then((ctrl) => ctrl?.renderAttachment(slot, payload, doc));
  }

  let pendingEmojiPopoverOpen = false;
  const ensureChatEmojiPopover = createDeferredLoader(
    () =>
      Promise.all([import('./chat-emoji-popover.css'), import('./chat-emoji-popover.js')]).then(
        ([, { mountChatEmojiPopover }]) => {
          if (!chatEmojiPopover) {
            chatEmojiPopover = mountChatEmojiPopover(chatForm);
            if (chatEmojiPopover && getLocale() !== 'en') {
              applyStaticLocale(chatEmojiPopover);
            }
            chatEmojiOverlay.element = chatEmojiPopover;
            chatEmojiPopover?.addEventListener('focusout', handleEmojiFocusOut);
            chatEmojiPopover?.addEventListener('click', (event) => {
              const btn = event.target.closest('.chat-emoji-item');
              if (!btn) return;
              const emoji = btn.dataset.emoji ?? btn.textContent ?? '';
              const start = chatInput.selectionStart ?? chatInput.value.length;
              const end = chatInput.selectionEnd ?? start;
              const result = insertEmojiAtCursor(
                chatInput.value,
                emoji,
                start,
                end,
                getChatInputMaxLength(),
              );
              applyChatInputInsertion(result);
            });
          }
          return chatEmojiPopover;
        },
      ),
    { fallback: null, logLabel: 'chat emoji popover' },
  );

  const chatEmojiOverlay = overlayManager.register('chat-emoji-popover', {
    element: chatEmojiPopover,
    trigger: chatEmojiToggle,
    isOpen: () =>
      Boolean((chatEmojiPopover && !chatEmojiPopover.hidden) || pendingEmojiPopoverOpen),
    open: () => {
      applyEmojiPopoverState(true);
    },
    close: () => {
      applyEmojiPopoverState(false);
    },
  });

  overlayManager.register('emote-picker-popover', {
    element: emotePickerPopover,
    trigger: emotePickerToggle,
    isOpen: () => Boolean(emotePickerPopover && !emotePickerPopover.hidden),
    open: () => {
      applyEmotePickerState(true);
    },
    close: () => {
      applyEmotePickerState(false);
    },
  });

  const districtMapOverlay = overlayManager.register('district-map', {
    element: null,
    trigger: mapToggle,
    triggers: [mapToggle, routeCard],
    pausesWorldRender: true,
    isOpen: () => Boolean(districtMap?.isOpen()) || pendingMapOpen !== null,
    open: (options) => {
      completeOnboardingStep('map');
      if (districtMap) {
        districtMap.open(options);
        syncDistrictMapTriggers(true);
      } else if (self) {
        pendingMapOpen = options ?? {};
        syncDistrictMapTriggers(true);
        clearInput();
        void ensureDistrictMap();
      }
    },
    close: (options) => {
      pendingMapOpen = null;
      if (districtMap) {
        districtMap.close(options);
      } else if (districtMapModal) {
        districtMapModal.hidden = true;
      }
      syncDistrictMapTriggers(false);
    },
  });

  function registerLazyModalOverlay({
    id,
    controlsId,
    trigger,
    triggers = [],
    expandedTriggers = [],
    getSyncTriggers,
    getLoaderTriggers,
    logLabel,
    errorPrefix,
    retryOpener = trigger,
    loadModal,
    normalizeOpenOptions = (options = {}) => options,
    openModal = (modalInstance, options) => modalInstance.open(options),
  }) {
    let instance = null;
    let pendingOpen = null;

    function isOpen() {
      return Boolean((instance?.modal && !instance.modal.hidden) || pendingOpen !== null);
    }

    function syncTriggers(expanded = isOpen()) {
      syncLazyOverlayTriggers(getSyncTriggers(), {
        controlsId,
        mounted: Boolean(instance?.modal),
        expanded,
      });
    }

    const ensure = createDeferredLoader(
      () =>
        loadModal({
          isOpen,
          onClose: (reason) => overlayManager.close(id, { reason }),
        }).then((created) => {
          instance = created;
          overlay.element = instance.modal;
          syncTriggers();
          if (getLocale() !== 'en') {
            applyStaticLocale(instance.modal);
          }
          if (pendingOpen !== null) {
            const options = pendingOpen;
            pendingOpen = null;
            openModal(instance, options);
            overlayManager.syncExpandedState(id, true);
            syncTriggers(true);
          }
          return instance;
        }),
      {
        fallback: null,
        triggers: () => getLoaderTriggers().filter(Boolean),
        logLabel,
        onError() {
          const failedOptions = pendingOpen;
          pendingOpen = null;
          overlayManager.syncExpandedState(id, false);
          syncTriggers(false);
          showHudDeferredLoadError(errorPrefix, () => {
            overlayManager.open(id, {
              ...(failedOptions ?? {}),
              opener: retryOpener,
            });
          });
        },
      },
    );

    const overlay = overlayManager.register(id, {
      element: null,
      trigger,
      triggers: triggers.filter(Boolean),
      expandedTriggers: expandedTriggers.filter(Boolean),
      pausesWorldRender: true,
      isOpen,
      open: (rawOptions = {}) => {
        clearInput();
        const options = normalizeOpenOptions(rawOptions);
        if (instance) {
          openModal(instance, options);
          overlayManager.syncExpandedState(id, true);
          syncTriggers(true);
        } else {
          pendingOpen = options;
          overlayManager.syncExpandedState(id, true);
          syncTriggers(true);
          void ensure();
        }
      },
      close: () => {
        pendingOpen = null;
        if (instance) instance.close();
        overlayManager.syncExpandedState(id, false);
        syncTriggers(false);
      },
    });

    return {
      getInstance: () => instance,
      isOpen,
      syncTriggers,
      ensure,
      overlay,
    };
  }

  const controlsHelpModal = registerLazyModalOverlay({
    id: 'controls-help',
    controlsId: 'controls-help-modal',
    trigger: audioSettingsSummary,
    triggers: [audioSettingsSummary, controlsHelpToggle, onboardingHelpBtn],
    expandedTriggers: [controlsHelpToggle],
    getSyncTriggers: () => [controlsHelpToggle, onboardingHelpBtn],
    getLoaderTriggers: () => [controlsHelpToggle, onboardingHelpBtn, audioSettingsSummary],
    logLabel: 'controls help',
    errorPrefix: 'help',
    retryOpener: audioSettingsSummary,
    loadModal: ({ isOpen, onClose }) =>
      Promise.all([
        import('./hud-modal-chrome.css'),
        import('./controls-help-modal.css'),
        import('./controls-help-modal.js'),
      ]).then(([, , { createControlsHelpModal }]) =>
        createControlsHelpModal({
          container: hud,
          isOpen,
          onClose,
          wireFocusTrap,
          announcer,
          t,
          getPttKeyLabel: getActivePttKeyLabel,
          getDiagnostics: () => {
            const graphics = getGraphicsSettings();
            const rendererInfo = world?.getRendererInfo?.() ?? {
              webgl2: false,
              renderer: 'unknown',
            };
            const bannerPayload = connectionBannerController.isHidden()
              ? null
              : connectionBannerController.getPayload();
            let connectionState = 'disconnected';
            if (bannerPayload?.state) {
              connectionState = bannerPayload.state;
            } else if (socket?.readyState === WebSocket.OPEN) {
              connectionState = 'connected';
            } else if (socket?.readyState === WebSocket.CONNECTING) {
              connectionState = 'connecting';
            }
            return {
              roomId: getActiveRoomId() || 'main',
              connectionState,
              rttMs: latestRttSample.rttMs,
              connectionQuality: latestRttSample.quality,
              voiceStatus: micState,
              micPermission: getVoice()?.permissionState ?? 'unknown',
              graphicsTier: graphics?.preset ?? 'unknown',
              bloom: Boolean(graphics?.bloom),
              webgl2: rendererInfo.webgl2,
              renderer: rendererInfo.renderer,
              viewport: formatViewportString(window),
              locale: getLocale(),
            };
          },
          runConnectionCheck,
        }),
      ),
    normalizeOpenOptions: ({ tab } = {}) => ({
      tab: tab ?? (coarsePointer.matches ? 'touch' : 'keyboard'),
    }),
    openModal: (modal, { tab }) => modal.open(tab),
  });

  const inviteShareModal = registerLazyModalOverlay({
    id: 'invite-share',
    controlsId: 'invite-share-modal',
    trigger: hudInviteButton,
    triggers: [hudInviteButton, rosterSoloInvite, soloWelcomeInvite],
    expandedTriggers: [hudInviteButton],
    getSyncTriggers: () => [hudInviteButton, rosterSoloInvite, soloWelcomeInvite],
    getLoaderTriggers: () => [hudInviteButton, rosterSoloInvite, soloWelcomeInvite],
    logLabel: 'invite share',
    errorPrefix: 'invite',
    retryOpener: hudInviteButton,
    loadModal: ({ isOpen, onClose }) =>
      Promise.all([
        import('./hud-modal-chrome.css'),
        import('./invite-share-modal.css'),
        import('./invite-share-modal.js'),
      ]).then(([, , { createInviteShareModal }]) =>
        createInviteShareModal({
          container: hud,
          isOpen,
          onClose,
          wireFocusTrap,
          announcer,
          t,
          getInviteContext: () => ({
            roomId: getActiveRoomId(),
            topic: typeof roomSettings.topic === 'string' ? roomSettings.topic : '',
            locked: Boolean(roomSettings.locked),
            hasPasscode: Boolean(roomSettings.hasPasscode),
            isHost: Boolean(roomSettings.isHost),
            buildUrl: (includeLocation) => buildCurrentInviteUrl({ includeLocation }),
          }),
          onCopy: ({ includeLocation }) =>
            copyInviteLink({ includeLocation, showFeedbackToast: false }),
        }),
      ),
    normalizeOpenOptions: ({ scope } = {}) => (scope ? { scope } : {}),
    openModal: (modal, options) => modal.open(options),
  });

  const quickJumpModal = registerLazyModalOverlay({
    id: 'quick-jump',
    controlsId: 'quick-jump-modal',
    trigger: canvas,
    getSyncTriggers: () => [],
    getLoaderTriggers: () => [],
    logLabel: 'quick jump',
    errorPrefix: 'quickJump',
    retryOpener: canvas,
    loadModal: ({ isOpen, onClose }) =>
      Promise.all([
        import('./hud-modal-chrome.css'),
        import('./quick-jump-modal.css'),
        import('./quick-jump-modal.js'),
      ]).then(([, , { createHudQuickJumpModal }]) =>
        createHudQuickJumpModal({
          container: hud,
          isOpen,
          onClose,
          wireFocusTrap,
          announcer,
          t,
          spots,
          others,
          blockedPeers,
          getWayfinding: () => wayfinding,
          getRoomSummary,
          getActiveRoomId,
          formatRoomName,
          districtOf,
          projectVisitorAvailability,
          isOnline: () => Boolean(self && socket?.readyState === WebSocket.OPEN),
          isQuietMode: () => Boolean(quietMode || self?.quietMode),
          localizeSpot,
          localizeRegion,
          closeQuickJump: () => overlayManager.close('quick-jump', { reason: 'programmatic' }),
          requestTeleport,
          ensureDistrictMap,
          toggleFollowVisitor,
          ensureHudRoomSwitcher,
          openRoomSwitcherRooms: (roomId) => {
            overlayManager.open('room-switcher', { opener: hudRoomSummary });
            void ensureHudRoomSwitcher().then((ctrl) => {
              roomPresenceTabs?.selectTab?.('rooms');
              ctrl?.switchRoom(roomId);
            });
          },
        }),
      ),
    openModal: (modal, options) => {
      modal.open(options);
      void fetchRoomOccupancy().then(() => {
        if (quickJumpModal.isOpen()) quickJumpModal.getInstance()?.refresh?.();
      });
    },
  });

  const visitorCardOverlay = overlayManager.register('visitor-action-card', {
    element: null,
    triggerSelector: 'button.avatar-name[data-visitor-id]',
    pausesWorldRender: false,
    isOpen: isVisitorCardOpen,
    open: ({ id, anchorX, anchorY, anchorRect = null, opener = null } = {}) => {
      const peer = id ? others.get(id) : null;
      if (!peer) return;
      const showLoadedVisitorCard = () => {
        const livePeer = others.get(id);
        if (!visitorCard || !livePeer) return;
        activeVisitorCardId = id;
        activeVisitorCardAnchor = { anchorX, anchorY, anchorRect };
        activeVisitorCardOpener = opener;
        syncGroundRing({ hover: null });
        visitorCard.item.hidden = false;
        world?.setVisitorNameplateExpanded?.(id);
        syncOpenVisitorCard(id);
        positionVisitorCard();
        const focusables = getFocusableWithin(visitorCard.item);
        const focusTarget = focusables.find((el) => el !== visitorCard.closeBtn) ?? focusables[0];
        (focusTarget ?? visitorCard.item).focus({ preventScroll: true });
        announcer.announcePolite(t('visitorCard.openedAnnounce', { name: livePeer.name }));
      };
      if (visitorCard) {
        pendingVisitorCardOpen = null;
        showLoadedVisitorCard();
        return;
      }
      const request = { id, anchorX, anchorY, anchorRect, opener };
      pendingVisitorCardOpen = request;
      void ensureVisitorCard().then((card) => {
        if (!card || pendingVisitorCardOpen !== request) return;
        pendingVisitorCardOpen = null;
        if (!self || photoMode || riding || document.pointerLockElement === canvas) return;
        showLoadedVisitorCard();
      });
    },
    close: ({ reason = 'programmatic' } = {}) => {
      pendingVisitorCardOpen = null;
      if (!isVisitorCardOpen()) {
        activeVisitorCardId = null;
        activeVisitorCardAnchor = null;
        activeVisitorCardOpener = null;
        return;
      }
      const opener = activeVisitorCardOpener;
      activeVisitorCardId = null;
      activeVisitorCardAnchor = null;
      activeVisitorCardOpener = null;
      if (reason !== 'mutual-exclusion' && reason !== 'pointer') {
        restoreFocusBeforeHide(visitorCard.item, {
          doc: document,
          candidates: [opener],
          fallback: focusWorld,
        });
      }
      visitorCard.item.hidden = true;
      world?.setVisitorNameplateExpanded?.(null);
      const shouldAnnounce = pendingVisitorCardCloseAnnounce ?? reason === 'keyboard';
      if (shouldAnnounce) {
        announcer.announcePolite(t('visitorCard.closedAnnounce'));
      }
    },
  });

  document.addEventListener('pointerdown', (event) => {
    if (!self) return;
    overlayManager.handlePointerDown(event);
  });

  routeCard.addEventListener('click', () =>
    overlayManager.open('district-map', { opener: mapToggle }),
  );
  function areaFor(player, own = false) {
    if (own && riding && place) return place;
    const area = districtOf(player.x, player.north, player.floor);
    return area === 'Land of the Dead'
      ? t('hud.brandTitle')
      : localizeRegion(area).location || t('hud.exploringDistrict');
  }

  const ensureWayfinding = createDeferredLoader(
    () =>
      Promise.all([import('./wayfinding.css'), import('./wayfinding.js')]).then(
        ([, { createWayfindingController, mountWayfindingHud }]) => {
          pendingWayfindingRetry = null;
          const mounted = mountWayfindingHud(hudStack, hud);
          if (getLocale() !== 'en') {
            if (mounted.pill) applyStaticLocale(mounted.pill);
            if (mounted.edgeArrow) applyStaticLocale(mounted.edgeArrow);
          }
          wayfinding = createWayfindingController({
            getSelf: () => self,
            getOthers: () => others,
            blockedPeers,
            getWorld: () => world,
            getDistrictMap: () => districtMap,
            ensureDistrictMap,
            isPhotoMode: () => photoMode,
            isRiding: () => Boolean(riding),
            isSitting: () => sitting,
            clearSitting: () => {
              if (sitting) dirty = true;
              sitting = false;
              if (self) self.sitting = false;
              world.setSitting(false);
            },
            areaFor,
            showToast,
            announcer,
            requestTeleport,
            onFollowUIUpdate: () => {
              rosterUi?.updateAllVoices();
              syncOpenVisitorCard();
            },
            onAngleChanged: (nextYaw) => {
              if (self && self.angle !== nextYaw) {
                self.angle = nextYaw;
                dirty = true;
              }
            },
            onPlaceUpdate: updatePlace,
            focusWorld,
          });
          return wayfinding;
        },
      ),
    {
      fallback: null,
      triggers: () => {
        const active = document.activeElement;
        return active && hud.contains(active) && typeof active.setAttribute === 'function'
          ? [active]
          : [];
      },
      logLabel: 'wayfinding',
      onError() {
        const retryAction = pendingWayfindingRetry;
        pendingWayfindingRetry = null;
        showHudDeferredLoadError('wayfinding', () => {
          if (retryAction) retryAction();
          else void ensureWayfinding();
        });
      },
    },
  );

  function locateVisitor(id) {
    if (wayfinding) {
      wayfinding.locateVisitor(id);
    } else {
      pendingWayfindingRetry = () => locateVisitor(id);
      void ensureWayfinding().then((wf) => wf?.locateVisitor(id));
    }
  }

  function toggleFollowVisitor(id) {
    cancelClickToMove({ clearHover: true });
    if (wayfinding) {
      wayfinding.toggleFollow(id);
    } else {
      pendingWayfindingRetry = () => toggleFollowVisitor(id);
      void ensureWayfinding().then((wf) => wf?.toggleFollow(id));
    }
  }

  function presenceLabelFor(effective) {
    return t(`presence.${effective === 'afk' ? 'afk' : normalizePresenceStatus(effective)}`);
  }

  function updateStatusPickerUI() {
    const status = normalizePresenceStatus(self?.status);
    const afk = Boolean(self?.afk);
    const statusText = normalizeCustomStatusText(self?.statusText);
    const statusEmoji = normalizeCustomStatusEmoji(self?.statusEmoji);
    const statusExpiresAt = normalizeStatusExpiresAt(self?.statusExpiresAt);
    const effective = resolveEffectivePresence(status, afk);
    const label = presenceLabelFor(effective);
    const remaining = formatStatusRemaining(statusExpiresAt);
    const showPillRemaining = Boolean(remaining && (effective === 'busy' || effective === 'away'));
    const pillLabel = showPillRemaining ? `${label} · ${remaining}` : label;
    const badgeAria = showPillRemaining
      ? t('presence.badgeAriaWithRemaining', { status: label, remaining })
      : t('presence.badgeAria', { status: label });
    syncPresenceSummary(
      presenceDot,
      presenceStatusPill,
      presenceStatusSr,
      effective,
      label,
      badgeAria,
      { pillLabel },
    );
    for (const btn of statusPickerButtons) {
      const active = btn.dataset.status === status;
      btn.setAttribute('aria-pressed', String(active));
      btn.classList.toggle('is-active', active);
    }
    if (customStatusEmoji && customStatusEmoji.value !== statusEmoji) {
      customStatusEmoji.value = statusEmoji;
    }
    if (
      customStatusInput &&
      document.activeElement !== customStatusInput &&
      customStatusInput.value !== statusText
    ) {
      customStatusInput.value = statusText;
    }
    if (customStatusClear) {
      const hasDraft = Boolean(
        statusEmoji || statusText || normalizeCustomStatusText(customStatusInput?.value ?? ''),
      );
      setElementHidden(customStatusClear, !hasDraft, {
        doc: document,
        candidates: [customStatusInput],
        fallback: focusWorld,
      });
    }
    for (const btn of customStatusPresetButtons) {
      const preset = customStatusPresetById.get(btn.dataset.presetId);
      const presetText = preset ? t(preset.labelKey) : '';
      const active = Boolean(preset && statusEmoji === preset.emoji && statusText === presetText);
      btn.setAttribute('aria-pressed', String(active));
      btn.classList.toggle('is-active', active);
    }
    if (statusAutoClear) {
      let targetDuration = selectedStatusDuration;
      if (!statusExpiresAt && (status !== 'active' || statusText || statusEmoji)) {
        targetDuration = 'none';
        selectedStatusDuration = 'none';
      } else if (statusExpiresAt && targetDuration === 'none') {
        const remainingMs = statusExpiresAt - Date.now();
        targetDuration =
          remainingMs <= 30 * 60 * 1000
            ? '30m'
            : remainingMs <= 60 * 60 * 1000
              ? '1h'
              : remainingMs <= 4 * 60 * 60 * 1000
                ? '4h'
                : 'today';
        selectedStatusDuration = targetDuration;
      }
      if (statusAutoClear.value !== targetDuration) {
        statusAutoClear.value = targetDuration;
      }
    }
    if (statusExpiryHint) {
      statusExpiryHint.hidden = !remaining;
      const nextHint = remaining ? t('presence.clearsIn', { remaining }) : '';
      if (statusExpiryHint.textContent !== nextHint) {
        statusExpiryHint.textContent = nextHint;
      }
    }
    updatePresenceDndNotice();
  }

  function getRosterLocaleKey() {
    const currentLocale = getLocale();
    return `${currentLocale}:${hasLocaleMessages(currentLocale) ? 1 : 0}:${hasLocaleData(currentLocale) ? 1 : 0}`;
  }

  function syncVisitorMute(id) {
    const peer = others.get(id);
    if (!peer) return;
    const blocked = blockedPeers.has(id);
    const muted = Boolean(getVoice()?.isPeerMuted?.(id)) || blocked;
    world.setVoice(id, {
      mic: Boolean(peer.mic),
      speaking: Boolean(peer.speaking && !blocked),
      muted,
    });
    rosterUi?.updatePeerVoice(id, peer);
    syncOpenVisitorCard(id);
    activeSpeakerHud.sync();
    if (muted) {
      webcamRuntime?.rtc.handlePeerBlockedOrMuted(id);
    } else {
      webcamRuntime?.rtc.reconcilePeers();
    }
    webcamRuntime?.bubblesHud.sync();
    liveCaptions?.hud.sync();
  }

  let visitorCard = null;
  let visitorCardModule = null;
  let pendingVisitorCardOpen = null;
  let activeVisitorCardId = null;
  let activeVisitorCardAnchor = null;
  let activeVisitorCardOpener = null;
  let pendingVisitorCardCloseAnnounce = null;

  const ensureVisitorCard = createDeferredLoader(
    () =>
      Promise.all([import('./visitor-card.css'), import('./visitor-card.js')]).then(([, mod]) => {
        visitorCardModule = mod;
        if (!visitorCard) {
          visitorCard = mod.createVisitorCardElement(document, {
            t,
            createVoiceIcon,
            createVoiceIconGroup,
          });
          hud.append(visitorCard.item);
          visitorCardOverlay.element = visitorCard.item;
          visitorCard.closeBtn.addEventListener('click', () => {
            closeVisitorCard({ restoreFocus: true, announce: true });
          });
          mod.bindVisitorControlHandlers(visitorCard, {
            getPeerId: () => activeVisitorCardId,
            others,
            blockedPeers,
            getVoice,
            isFollowing: (id) => Boolean(wayfinding?.isFollowing(id)),
            locateVisitor,
            toggleFollowVisitor,
            requestTeleport,
            startDirectMessage,
            requestRing,
            syncVisitorMute,
            setPeerBlocked,
            syncVisitorVolume: (id) => {
              const peer = others.get(id);
              if (!peer) return;
              rosterUi?.updatePeerVoice(id, peer);
              syncOpenVisitorCard(id);
            },
            requestHostMutePeer,
            requestHostLowerHand,
            requestHostTransfer,
            requestHostSetCoHost,
            requestHostKickPeer,
            requestHostBanPeer,
            onBeforeJump: () => {
              closeVisitorCard({ restoreFocus: false, announce: false });
            },
            onAfterMessage: () => {
              closeVisitorCard({ restoreFocus: false, announce: false });
            },
            onBeforeKick: () => {
              closeVisitorCard({ restoreFocus: false, announce: false });
            },
            onBeforeBan: () => {
              closeVisitorCard({ restoreFocus: false, announce: false });
            },
            translate: t,
            announcer,
          });
        }
        return visitorCard;
      }),
    {
      fallback: null,
      triggers: () => [pendingVisitorCardOpen?.opener ?? activeVisitorCardOpener].filter(Boolean),
      logLabel: 'visitor card',
      onError() {
        const failed = pendingVisitorCardOpen;
        pendingVisitorCardOpen = null;
        showHudDeferredLoadError('visitorCard', () => {
          if (failed?.id) openVisitorCard(failed.id, failed);
        });
      },
    },
  );

  function isVisitorCardOpen() {
    return Boolean(visitorCard && activeVisitorCardId !== null && !visitorCard.item.hidden);
  }

  function positionVisitorCard() {
    if (!isVisitorCardOpen() || !visitorCardModule) return;
    const anchor = activeVisitorCardAnchor ?? {};
    const cardRect = visitorCard.item.getBoundingClientRect();
    const pos = visitorCardModule.computeVisitorCardPosition({
      anchorX: anchor.anchorX,
      anchorY: anchor.anchorY,
      anchorRect: anchor.anchorRect ?? null,
      cardWidth: cardRect.width || 296,
      cardHeight: cardRect.height || 210,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    });
    visitorCard.item.style.left = `${pos.left}px`;
    visitorCard.item.style.top = `${pos.top}px`;
  }

  function syncOpenVisitorCard(targetId = null, precomputedRange = undefined) {
    if (!isVisitorCardOpen() || !visitorCardModule) return;
    if (targetId !== null && targetId !== activeVisitorCardId) return;
    const peer = others.get(activeVisitorCardId);
    if (!peer) {
      closeVisitorCard({ restoreFocus: false, announce: false });
      return;
    }
    visitorCard.item.dataset.id = peer.id;
    visitorCard.item.dataset.playerId = peer.id;
    visitorCard.item.setAttribute('aria-label', t('visitorCard.dialogAria', { name: peer.name }));
    visitorCard.closeBtn.setAttribute('aria-label', t('visitorCard.closeAria'));
    if (visitorCard.nameEl.textContent !== peer.name) {
      visitorCard.nameEl.textContent = peer.name;
    }
    if (peer.color) {
      visitorCard.dot.style.setProperty('--avatar-color', peer.color);
    }
    const nextArea = areaFor(peer, false);
    if (visitorCard.areaEl.textContent !== nextArea) {
      visitorCard.areaEl.textContent = nextArea;
    }
    const locale = getRosterLocaleKey();
    if (precomputedRange !== undefined) {
      visitorCardModule.updateVisitorRowRange(visitorCard, peer, {
        self,
        blockedPeers,
        voice: getVoice(),
        t,
        locale,
        precomputedRange,
      });
    }
    visitorCardModule.updateVisitorRowVoice(visitorCard, peer, {
      self,
      blockedPeers,
      voice: getVoice(),
      t,
      locale,
      isPlayerRoomHost,
      isPlayerRoomCoHost,
      isHostInCustomRoom,
      isModeratorInCustomRoom,
      coHostCount: getCoHostCount(),
      isFollowing: (id) => Boolean(wayfinding?.isFollowing(id)),
      focusWorld,
    });
    visitorCardModule.updateVisitorRowPresence(visitorCard, peer, { presenceLabelFor, t });
  }

  function closeVisitorCard({ reason, restoreFocus = false, announce = false } = {}) {
    pendingVisitorCardOpen = null;
    if (visitorCard?.hostTransferButton) {
      delete visitorCard.hostTransferButton.dataset.confirm;
      delete visitorCard.hostTransferButton.dataset.confirmId;
    }
    if (visitorCard?.hostKickButton) {
      delete visitorCard.hostKickButton.dataset.confirm;
      delete visitorCard.hostKickButton.dataset.confirmId;
    }
    if (visitorCard?.hostBanButton) {
      delete visitorCard.hostBanButton.dataset.confirm;
      delete visitorCard.hostBanButton.dataset.confirmId;
    }
    if (!isVisitorCardOpen()) {
      activeVisitorCardId = null;
      activeVisitorCardAnchor = null;
      activeVisitorCardOpener = null;
      return false;
    }
    const closeReason = reason ?? (restoreFocus ? 'keyboard' : 'programmatic');
    pendingVisitorCardCloseAnnounce = Boolean(announce);
    try {
      return overlayManager.close('visitor-action-card', {
        reason: closeReason,
        restoreFocus,
      });
    } finally {
      pendingVisitorCardCloseAnnounce = null;
    }
  }

  function openVisitorCard(id, { anchorX, anchorY, anchorRect = null, opener = null } = {}) {
    if (!self || !id || photoMode || riding || document.pointerLockElement === canvas) return false;
    const peer = others.get(id);
    if (!peer) return false;
    return overlayManager.open('visitor-action-card', {
      id,
      anchorX,
      anchorY,
      anchorRect,
      opener,
    });
  }

  const namesOverlay = get('names');
  namesOverlay?.addEventListener('click', (event) => {
    const btn =
      event.target instanceof Element
        ? event.target.closest('button.avatar-name[data-visitor-id]')
        : null;
    if (!btn) return;
    if (
      !self ||
      photoMode ||
      riding ||
      document.pointerLockElement === canvas ||
      controlsHelpModal.isOpen() ||
      inviteShareModal.isOpen() ||
      quickJumpModal.isOpen() ||
      districtMap?.isOpen() ||
      pendingMapOpen !== null
    ) {
      return;
    }
    const id = btn.dataset.visitorId;
    if (!id) return;
    if (isVisitorCardOpen() && activeVisitorCardId === id) {
      closeVisitorCard({ restoreFocus: true, announce: true });
      return;
    }
    openVisitorCard(id, {
      anchorRect: btn.getBoundingClientRect(),
      opener: btn,
    });
  });
  window.addEventListener('resize', () => {
    positionVisitorCard();
  });

  function syncClosedRosterVoiceRange() {
    const needChatScope = Boolean(chatScopeBar && !chatBody?.hidden);
    const needMicStatus = micState === 'on' || micState === 'standby';
    if (!needChatScope && !needMicStatus) return;
    const { inRangeCount, nearbyChatCount } = countVoiceRangePeers(self, others, {
      blockedPeers,
    });
    if (needChatScope) renderChatScope({ nearbyCount: nearbyChatCount });
    if (needMicStatus) renderMicStatus({ announce: false, inRangeCount });
  }

  function refreshRosterAreas() {
    rosterRefreshTimer = null;
    lastRosterRefresh = performance.now();
    if (!presenceCard?.open || !rosterUi) {
      rosterAreasDirty = true;
      if (self && isVisitorCardOpen()) {
        syncOpenVisitorCard();
      }
      syncClosedRosterVoiceRange();
      if (self && activeSpeakerHud.needsRangeSync()) {
        activeSpeakerHud.sync();
      }
      return;
    }
    rosterAreasDirty = false;
    rosterUi.refreshAreas({
      onPeerRange(player, range) {
        if (player.id === activeVisitorCardId) {
          syncOpenVisitorCard(player.id, range);
        }
      },
    });
  }

  function scheduleRosterRefresh() {
    if (
      (!presenceCard?.open || !rosterUi) &&
      !isVisitorCardOpen() &&
      micState !== 'on' &&
      micState !== 'standby' &&
      chatBody.hidden &&
      !activeSpeakerHud.needsRangeSync()
    ) {
      rosterAreasDirty = true;
      return;
    }
    const now = performance.now();
    const elapsed = now - lastRosterRefresh;
    if (elapsed >= ROSTER_REFRESH_MS) {
      if (rosterRefreshTimer) {
        clearTimeout(rosterRefreshTimer);
        rosterRefreshTimer = null;
      }
      refreshRosterAreas();
      return;
    }
    if (!rosterRefreshTimer) {
      rosterRefreshTimer = setTimeout(refreshRosterAreas, ROSTER_REFRESH_MS - elapsed);
    }
  }

  function updatePresence({ syncMap = true, refreshExisting = false } = {}) {
    if (!self) return;
    presence.textContent = String(1 + others.size);
    presenceLabel.textContent = others.size ? t('hud.visitorPlural') : t('hud.visitorSingular');
    updateStatusPickerUI();
    updatePresenceHandBadge();

    if (!presenceCard?.open || !rosterUi) {
      rosterPresenceDirty = true;
      rosterRefreshExistingDirty = rosterRefreshExistingDirty || refreshExisting;
      soloBannerController.syncPresence(others.size);
      syncClosedRosterVoiceRange();
      if (isMentionPopoverOpen()) updateMentionAutocomplete();
      syncOpenVisitorCard();
      if (activeSpeakerHud.needsRangeSync()) {
        activeSpeakerHud.sync();
      }
      if (syncMap) districtMap?.syncVisitors();
      return;
    }

    rosterPresenceDirty = false;
    rosterRefreshExistingDirty = false;
    rosterUi.syncPresence({
      refreshExisting,
      onAfterPeers() {
        rosterAreasDirty = false;
      },
      onAfterGroups() {
        soloBannerController.syncPresence(others.size);
      },
      onAfterChatScope() {
        if (isMentionPopoverOpen()) updateMentionAutocomplete();
        syncOpenVisitorCard();
      },
    });
    if (syncMap) districtMap?.syncVisitors();
  }

  const validSpotIds = new Set(spots.map((spot) => spot.id));

  function buildCurrentInviteUrl({ includeLocation = true } = {}) {
    if (!self) return window.location.href;
    const nearestSpot = includeLocation
      ? findNearestSpot(spots, self.x, self.north, self.floor)
      : null;
    return buildInviteUrl({
      origin: window.location.origin,
      pathname: window.location.pathname,
      roomId: getActiveRoomId(),
      hostId: self.id,
      x: self.x,
      north: self.north,
      floor: self.floor,
      angle: self.angle,
      spotId: nearestSpot?.id,
      includeLocation,
    });
  }

  async function copyInviteLink({ includeLocation = true, showFeedbackToast = true } = {}) {
    const url = buildCurrentInviteUrl({ includeLocation });
    const copied = await copyTextToClipboard(url);
    if (showFeedbackToast) {
      if (copied) {
        let detail = includeLocation
          ? t('toast.inviteCopiedDetail')
          : t('toast.inviteRoomCopiedDetail');
        const isHost = Boolean(roomSettings.isHost);
        if (roomSettings.locked && roomSettings.hasPasscode) {
          detail = `${detail} ${t(
            isHost
              ? 'toast.inviteCopiedLockedPasscodeNote'
              : 'toast.inviteCopiedLockedPasscodeGuestNote',
          )}`;
        } else if (roomSettings.locked) {
          detail = `${detail} ${t(
            isHost ? 'toast.inviteCopiedLockedNote' : 'toast.inviteCopiedLockedGuestNote',
          )}`;
        } else if (roomSettings.hasPasscode) {
          detail = `${detail} ${t('toast.inviteCopiedPasscodeNote')}`;
        }
        showToast(t('toast.inviteCopiedTitle'), detail);
      } else {
        showToast(t('toast.inviteCopyFallbackTitle'), url);
      }
    }
    return { copied, url };
  }

  async function copyLandmarkLink({ spotId, title } = {}, { showFeedbackToast = true } = {}) {
    const url = buildLandmarkUrl({
      origin: window.location.origin,
      pathname: window.location.pathname,
      roomId: getActiveRoomId(),
      landmarkId: spotId,
    });
    const copied = await copyTextToClipboard(url);
    const spot = spots.find((item) => item.id === spotId);
    const label = title || (spot ? localizeSpot(spot).name : spotId);
    const statusText = copied
      ? `${t('toast.landmarkCopiedTitle')} — ${t('toast.landmarkCopiedDetail', { name: label })}`
      : `${t('toast.landmarkCopyFallbackTitle')}: ${url}`;
    if (showFeedbackToast) {
      if (copied) {
        showToast(t('toast.landmarkCopiedTitle'), t('toast.landmarkCopiedDetail', { name: label }));
      } else {
        showToast(t('toast.landmarkCopyFallbackTitle'), url);
      }
    }
    return { copied, url, statusText };
  }

  function applyPresenceState(id, status, afk, statusText, statusEmoji, statusExpiresAt) {
    const peer = others.get(id);
    const wasBusy = peer?.status === 'busy';
    applySinglePeerPresenceUpdate({
      id,
      status,
      afk,
      statusText,
      statusEmoji,
      statusExpiresAt,
      self,
      others,
      world,
      rosterRows: rosterUi?.rosterRows,
      updateStatusPickerUI,
      updateRosterRowPresence: (row, player) => rosterUi?.updateRowPresence(row, player),
      districtMap,
    });
    if (peer) {
      const isBusy = peer.status === 'busy';
      if (wasBusy !== isBusy) {
        rosterUi?.updatePeerVoice(id, peer);
        if (isBusy) wayfinding?.handlePeerBusy?.(id, true);
      }
    }
    if (self && id === self.id) {
      if (!self.statusExpiresAt) {
        selectedStatusDuration = 'none';
      }
      scheduleStatusExpiryTimer();
      hudRoomController?.render({ announce: false });
    }
    syncOpenVisitorCard(id);
  }

  let customStatusDebounceTimer = null;
  let statusExpiryTimer = null;
  let statusCountdownTimer = null;

  function clearCustomStatusDebounce() {
    if (customStatusDebounceTimer !== null) {
      clearTimeout(customStatusDebounceTimer);
      customStatusDebounceTimer = null;
    }
  }

  function clearStatusExpiryTimers() {
    if (statusExpiryTimer !== null) {
      clearTimeout(statusExpiryTimer);
      statusExpiryTimer = null;
    }
    if (statusCountdownTimer !== null) {
      clearTimeout(statusCountdownTimer);
      statusCountdownTimer = null;
    }
  }

  function handleLocalStatusExpired() {
    clearStatusExpiryTimers();
    if (!self) return;
    selectedStatusDuration = 'none';
    sendPresenceStatus('active', false, {
      statusText: '',
      statusEmoji: '',
      statusExpiresAt: null,
      persist: true,
    });
    announcer.announcePolite(t('presence.autoClearedAnnounced'), {
      dedupeKey: PRESENCE_ANNOUNCE_DEDUPE_KEY,
    });
  }

  function scheduleStatusExpiryTimer() {
    clearStatusExpiryTimers();
    if (!self || self.statusExpiresAt === null || self.statusExpiresAt === undefined) return;
    const now = Date.now();
    if (isStatusExpired(self.statusExpiresAt, { now })) {
      handleLocalStatusExpired();
      return;
    }
    const remainingMs = Math.max(0, self.statusExpiresAt - now);
    statusExpiryTimer = setTimeout(() => {
      statusExpiryTimer = null;
      handleLocalStatusExpired();
    }, remainingMs);
    const nextTickMs = Math.min(remainingMs, remainingMs % 60_000 || 60_000);
    if (nextTickMs < remainingMs) {
      statusCountdownTimer = setTimeout(() => {
        statusCountdownTimer = null;
        if (!self) return;
        updateStatusPickerUI();
        rosterUi?.updatePeerPresence(self.id, self);
        scheduleStatusExpiryTimer();
      }, nextTickMs);
    }
  }

  function sendPresenceStatus(
    nextStatus,
    nextAfk,
    { statusText, statusEmoji, statusExpiresAt, persist = true } = {},
  ) {
    if (!self) return;
    const status = normalizePresenceStatus(nextStatus);
    const afk = Boolean(nextAfk);
    const prevStatusText = normalizeCustomStatusText(self.statusText);
    const prevStatusEmoji = normalizeCustomStatusEmoji(self.statusEmoji);
    const prevStatusExpiresAt = normalizeStatusExpiresAt(self.statusExpiresAt);
    const nextStatusText =
      statusText !== undefined ? normalizeCustomStatusText(statusText) : prevStatusText;
    const nextStatusEmoji =
      statusEmoji !== undefined ? normalizeCustomStatusEmoji(statusEmoji) : prevStatusEmoji;
    const rawNextStatusExpiresAt =
      statusExpiresAt !== undefined
        ? normalizeStatusExpiresAt(statusExpiresAt)
        : prevStatusExpiresAt;
    const nextStatusExpiresAt =
      status === 'active' && !nextStatusText && !nextStatusEmoji ? null : rawNextStatusExpiresAt;
    const changed =
      self.status !== status ||
      Boolean(self.afk) !== afk ||
      prevStatusText !== nextStatusText ||
      prevStatusEmoji !== nextStatusEmoji ||
      prevStatusExpiresAt !== nextStatusExpiresAt;
    self.status = status;
    self.afk = afk;
    self.statusText = nextStatusText;
    self.statusEmoji = nextStatusEmoji;
    self.statusExpiresAt = nextStatusExpiresAt;
    if (persist) {
      saveSessionPreferences(getLocalStorage(), {
        status,
        statusText: nextStatusText,
        statusEmoji: nextStatusEmoji,
        statusExpiresAt: nextStatusExpiresAt,
      });
    }
    world.setLocalPresence(self);
    updateStatusPickerUI();
    scheduleStatusExpiryTimer();
    hudRoomController?.render({ announce: false });
    rosterUi?.updatePeerPresence(self.id, self);
    if (districtMap?.isOpen()) districtMap.syncVisitors();
    if (changed && socket?.readyState === WebSocket.OPEN) {
      socket.send(
        JSON.stringify({
          type: 'status',
          status,
          afk,
          statusText: nextStatusText,
          statusEmoji: nextStatusEmoji,
          statusExpiresAt: nextStatusExpiresAt,
        }),
      );
    }
  }

  function announcePresenceStatus(effective) {
    announcer.announcePolite(t('presence.announced', { status: presenceLabelFor(effective) }), {
      dedupeKey: PRESENCE_ANNOUNCE_DEDUPE_KEY,
    });
  }

  let lastPointerActivityAt = 0;
  const afkTracker = createAfkTracker({
    onAfkChange(nextAfk) {
      if (!self) return;
      const prevEffective = resolveEffectivePresence(self.status, self.afk);
      if (nextAfk) meetingRuntime?.handleSelfAfk?.();
      sendPresenceStatus(self.status, nextAfk, { persist: false });
      const nextEffective = resolveEffectivePresence(self.status, self.afk);
      if (nextEffective !== prevEffective) announcePresenceStatus(nextEffective);
    },
  });

  function markLocalActivity({ throttle = false } = {}) {
    if (!self) return;
    if (throttle) {
      const now = performance.now();
      if (now - lastPointerActivityAt < 500) return;
      lastPointerActivityAt = now;
    }
    afkTracker.recordActivity();
  }

  function applyVoiceState(id, mic, speaking) {
    const changed = applyVoiceStateUpdate({
      id,
      mic,
      speaking,
      self,
      others,
      rosterRows: rosterUi?.rosterRows,
      world,
      voice: getVoice(),
      blockedPeers,
      updateRosterRowVoice: (row, player) => rosterUi?.updateRowVoiceState(row, player),
    });
    syncOpenVisitorCard(id);
    if (changed && (!self || id !== self.id)) {
      activeSpeakerHud.sync();
    }
    if (changed) {
      webcamRuntime?.bubblesHud.sync();
    }
  }

  function updatePlace() {
    const { x, north, floor } = self;
    let resolvedArea;
    if (riding) {
      const label =
        riding.kind === 'trolley'
          ? localizeTrolley(riding.vehicle)
          : localizeCableCar(riding.vehicle);
      if (place !== label) {
        place = label;
        renderTextWithLang(locationLabel, label);
        renderTextWithLang(
          routeName,
          riding.kind === 'trolley' ? t('transit.ridingTrolley') : t('transit.ridingCableCar'),
        );
      }
      resolvedArea = place;
    } else {
      const area = regionAt(x, north, floor)?.[0];
      if (area && place !== area) {
        place = area;
        const loc = localizeRegion(area);
        renderTextWithLang(locationLabel, loc.location);
        renderTextWithLang(routeName, loc.caption);
      }
      const activeArea = area ?? place;
      resolvedArea = activeArea ? localizeRegion(activeArea).location : t('hud.exploringDistrict');
    }
    const easting = x.toFixed(2);
    const northing = north.toFixed(2);
    if (easting !== lastMarkerCx) {
      lastMarkerCx = easting;
      mapMarker.setAttribute('cx', easting);
    }
    if (northing !== lastMarkerCy) {
      lastMarkerCy = northing;
      mapMarker.setAttribute('cy', northing);
    }
    lookController.syncAimMarker();
    districtMap?.syncSelf();
    rosterUi?.updateRowArea(self, true, resolvedArea);
    privateZoneHud.sync(self, { announce: true });
    scheduleRosterRefresh();
    checkInteractions();
  }

  function updateUnread() {
    syncChatTabBadges();
    const totalUnread = chatChannels.getTotalUnread();
    if (totalUnread <= 0 || !chatBody.hidden) {
      chatUnread.hidden = true;
      chatUnread.textContent = totalUnread > 0 ? formatUnreadBadgeCount(totalUnread) : '0';
      if (totalUnread <= 0) {
        lastAnnouncedUnreadCount = 0;
        backgroundAlerts?.clearChatUnread({ hidden: document.hidden });
      }
    } else {
      chatUnread.textContent = formatUnreadBadgeCount(totalUnread);
      chatUnread.hidden = false;
      if (totalUnread > lastAnnouncedUnreadCount) {
        const announcement =
          totalUnread === 1
            ? t('chat.unreadSingular')
            : t('chat.unreadPlural', { count: totalUnread });
        announcer.announcePolite(announcement);
        lastAnnouncedUnreadCount = totalUnread;
      }
    }
  }

  function resetUnread() {
    chatChannels.clearAllUnread();
    updateUnread();
  }

  function isChatLogNearBottom() {
    return isChatNearBottom(chatLog, CHAT_SCROLL_BOTTOM_THRESHOLD);
  }

  function updateChatJumpLatest() {
    if (!chatJumpLatest) return;
    if (scrolledUpUnreadCount <= 0 || chatBody.hidden) {
      chatJumpLatest.hidden = true;
      chatJumpLatest.textContent = '';
    } else {
      chatJumpLatest.textContent =
        scrolledUpUnreadCount === 1
          ? t('chat.jumpLatestSingular')
          : t('chat.jumpLatestPlural', { count: scrolledUpUnreadCount });
      chatJumpLatest.hidden = false;
    }
  }

  function resetScrolledUpUnread() {
    scrolledUpUnreadCount = 0;
    updateChatJumpLatest();
  }

  function cancelScheduledChatScroll() {
    if (chatScrollRafId !== null) {
      if (typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(chatScrollRafId);
      }
      chatScrollRafId = null;
    }
  }

  function scheduleChatScrollToBottom() {
    if (chatBody.hidden) return;
    if (typeof requestAnimationFrame !== 'function') {
      chatLog.scrollTop = chatLog.scrollHeight;
      return;
    }
    if (chatScrollRafId !== null) return;
    chatScrollRafId = requestAnimationFrame(() => {
      chatScrollRafId = null;
      if (chatBody.hidden) return;
      chatLog.scrollTop = chatLog.scrollHeight;
    });
  }

  function scrollChatToLatest() {
    cancelScheduledChatScroll();
    chatLog.scrollTop = chatLog.scrollHeight;
    resetScrolledUpUnread();
  }

  function isMentionPopoverOpen() {
    return Boolean(
      chatMentionPopover && !chatMentionPopover.hidden && mentionCandidates.length > 0,
    );
  }

  function cancelMentionScroll() {
    pendingMentionScrollId = '';
    if (mentionScrollRafId !== null) {
      if (typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(mentionScrollRafId);
      }
      mentionScrollRafId = null;
    }
  }

  function scheduleMentionScroll(activeId) {
    if (!activeId) {
      cancelMentionScroll();
      return;
    }
    if (typeof requestAnimationFrame !== 'function') {
      const activeEl = document.getElementById(activeId);
      activeEl?.scrollIntoView?.({ block: 'nearest' });
      return;
    }
    pendingMentionScrollId = activeId;
    if (mentionScrollRafId !== null) return;
    mentionScrollRafId = requestAnimationFrame(() => {
      mentionScrollRafId = null;
      const targetId = pendingMentionScrollId;
      pendingMentionScrollId = '';
      if (!targetId || !isMentionPopoverOpen()) return;
      const activeEl = document.getElementById(targetId);
      activeEl?.scrollIntoView?.({ block: 'nearest' });
    });
  }

  function syncMentionActiveDescendant(activeId) {
    if (activeId) {
      chatInput.setAttribute('aria-activedescendant', activeId);
      scheduleMentionScroll(activeId);
    } else {
      cancelMentionScroll();
      chatInput.removeAttribute('aria-activedescendant');
    }
  }

  function mentionCandidatesEqual(prev, next) {
    if (prev.length !== next.length) return false;
    for (let i = 0; i < prev.length; i += 1) {
      if (
        prev[i].id !== next[i].id ||
        prev[i].name !== next[i].name ||
        prev[i].color !== next[i].color
      ) {
        return false;
      }
    }
    return true;
  }

  function closeMentionPopover() {
    cancelMentionScroll();
    mentionCandidates = [];
    mentionRange = null;
    mentionActiveIndex = 0;
    if (chatMentionPopover) {
      chatMentionPopover.hidden = true;
      chatMentionPopover.replaceChildren();
    }
    chatInput.removeAttribute('role');
    chatInput.removeAttribute('aria-expanded');
    chatInput.removeAttribute('aria-activedescendant');
  }

  function renderMentionPopover() {
    if (!chatMentionPopover) return;
    if (mentionCandidates.length === 0) {
      closeMentionPopover();
      return;
    }
    const clamped = Math.max(0, Math.min(mentionCandidates.length - 1, mentionActiveIndex));
    mentionActiveIndex = clamped;
    const activeId = renderMentionSuggestions(
      chatMentionPopover,
      mentionCandidates,
      clamped,
      document,
    );
    setEmojiPopoverOpen(false);
    chatMentionPopover.hidden = false;
    chatInput.setAttribute('role', 'combobox');
    chatInput.setAttribute('aria-expanded', 'true');
    syncMentionActiveDescendant(activeId);
  }

  function updateMentionSelectionInPlace(previousIndex, nextIndex) {
    if (!chatMentionPopover || mentionCandidates.length === 0) {
      closeMentionPopover();
      return;
    }
    const clamped = Math.max(0, Math.min(mentionCandidates.length - 1, nextIndex));
    mentionActiveIndex = clamped;
    if (
      chatMentionPopover.hidden ||
      chatMentionPopover.children.length !== mentionCandidates.length
    ) {
      renderMentionPopover();
      return;
    }
    const activeId = updateMentionActiveOption(
      chatMentionPopover,
      previousIndex,
      clamped,
      document,
    );
    if (!activeId) {
      renderMentionPopover();
      return;
    }
    syncMentionActiveDescendant(activeId);
  }

  const ensureChatMentionPopover = createDeferredLoader(
    () =>
      Promise.all([import('./chat-mention-popover.css'), import('./chat-mention-popover.js')]).then(
        ([, { mountChatMentionPopover }]) => {
          if (!chatMentionPopover) {
            chatMentionPopover = mountChatMentionPopover(chatForm);
            if (chatMentionPopover && getLocale() !== 'en') {
              applyStaticLocale(chatMentionPopover);
            }
            chatMentionPopover?.addEventListener('pointerdown', (event) => {
              event.preventDefault();
            });
            chatMentionPopover?.addEventListener('mousedown', (event) => {
              event.preventDefault();
            });
            chatMentionPopover?.addEventListener('click', (event) => {
              const option = event.target.closest('[data-mention-index]');
              if (!option) return;
              selectMentionCandidate(Number(option.dataset.mentionIndex));
            });
          }
          return chatMentionPopover;
        },
      ),
    { fallback: null, logLabel: 'chat mention popover' },
  );

  function updateMentionAutocomplete() {
    if (!self || chatInputComposing || chatInput.disabled) {
      if (!chatInputComposing) closeMentionPopover();
      return;
    }
    const cursor = chatInput.selectionStart ?? chatInput.value.length;
    const range = findMentionQuery(chatInput.value, cursor);
    if (!range) {
      closeMentionPopover();
      return;
    }
    const candidates = filterMentionCandidates(others, range.query, {
      blockedPeers,
      selfId: self.id,
    });
    if (candidates.length === 0) {
      closeMentionPopover();
      return;
    }
    const wasOpen = isMentionPopoverOpen();
    const prevCandidates = mentionCandidates;
    const prevActiveIndex = mentionActiveIndex;
    const prevActiveId = prevCandidates[prevActiveIndex]?.id ?? null;
    mentionRange = range;
    mentionCandidates = candidates;
    const preservedIndex = prevActiveId ? candidates.findIndex((c) => c.id === prevActiveId) : -1;
    const nextActiveIndex = Math.max(preservedIndex, 0);
    mentionActiveIndex = nextActiveIndex;
    if (!chatMentionPopover) {
      void ensureChatMentionPopover().then((el) => {
        if (!el || mentionCandidates.length === 0) return;
        renderMentionPopover();
      });
      return;
    }
    if (
      wasOpen &&
      mentionCandidatesEqual(prevCandidates, candidates) &&
      chatMentionPopover.children.length === candidates.length
    ) {
      if (nextActiveIndex !== prevActiveIndex) {
        updateMentionSelectionInPlace(prevActiveIndex, nextActiveIndex);
      }
      return;
    }
    renderMentionPopover();
  }

  function getChatInputMaxLength() {
    return Number(chatInput.getAttribute('maxlength')) || CHAT_MAX_LENGTH;
  }

  function applyChatInputInsertion(result) {
    if (result.inserted) {
      chatInput.value = result.value;
      chatInput.focus();
      chatInput.setSelectionRange(result.cursor, result.cursor);
      handleLocalChatInput();
    } else {
      chatInput.focus();
    }
  }

  function selectMentionCandidate(index) {
    if (!mentionRange) {
      closeMentionPopover();
      return;
    }
    const candidate = mentionCandidates[index];
    if (!candidate) {
      closeMentionPopover();
      return;
    }
    const result = applyMentionSelection(
      chatInput.value,
      mentionRange,
      candidate.name,
      getChatInputMaxLength(),
    );
    closeMentionPopover();
    applyChatInputInsertion(result);
  }

  function applyEmojiPopoverState(open) {
    if (!chatEmojiToggle) return;
    const next = Boolean(open);
    if (next) {
      closeMentionPopover();
      if (!chatEmojiPopover) {
        pendingEmojiPopoverOpen = true;
        chatEmojiToggle.setAttribute('aria-expanded', 'true');
        chatEmojiToggle.dataset.open = 'true';
        void ensureChatEmojiPopover().then((el) => {
          if (!el || !pendingEmojiPopoverOpen) return;
          pendingEmojiPopoverOpen = false;
          applyEmojiPopoverState(true);
        });
        return;
      }
    }
    pendingEmojiPopoverOpen = false;
    if (chatEmojiPopover) chatEmojiPopover.hidden = !next;
    chatEmojiToggle.setAttribute('aria-expanded', String(next));
    chatEmojiToggle.dataset.open = next ? 'true' : 'false';
    if (next && chatEmojiPopover) {
      const [firstItem] = getFocusableWithin(chatEmojiPopover);
      firstItem?.focus({ preventScroll: true });
    }
  }

  function setEmojiPopoverOpen(open, { restoreFocus = false, reason } = {}) {
    if (!chatEmojiToggle) return;
    const next = Boolean(open);
    if (next) {
      overlayManager.open('chat-emoji-popover', {
        opener: chatEmojiToggle,
        reason: reason ?? 'keyboard',
      });
      return;
    }
    const closed = overlayManager.close('chat-emoji-popover', {
      reason: reason ?? (restoreFocus ? 'keyboard' : 'programmatic'),
      restoreFocus,
    });
    if (!closed) {
      applyEmojiPopoverState(false);
    }
  }

  function sendTypingPacket(typing, targetId = chatTarget?.id ?? null, scope = chatScope) {
    if (!self || socket?.readyState !== WebSocket.OPEN) return;
    const payload = targetId
      ? { type: 'typing', typing, to: targetId }
      : { type: 'typing', typing, scope };
    socket.send(JSON.stringify(payload));
  }

  function stopLocalTyping({ send = true } = {}) {
    clearTimeout(localTypingStopTimer);
    localTypingStopTimer = null;
    if (localTypingActive && send) {
      sendTypingPacket(false, localTypingTargetId, localTypingScope);
    }
    localTypingActive = false;
    localTypingTargetId = null;
    localTypingScope = chatScope;
    lastTypingSentAt = -Infinity;
  }

  function handleLocalChatInput() {
    if (isChatComposerBlocked()) {
      stopLocalTyping({ send: true });
      return;
    }
    if (!self || socket?.readyState !== WebSocket.OPEN) return;
    const hasText = chatInput.value.trim().length > 0;
    const targetId = chatTarget?.id ?? null;
    const scope = targetId ? null : chatScope;
    if (!hasText) {
      stopLocalTyping({ send: true });
      return;
    }
    const now = performance.now();
    const contextChanged =
      localTypingTargetId !== targetId || (!targetId && localTypingScope !== scope);
    if (!localTypingActive || contextChanged || now - lastTypingSentAt >= CHAT_TYPING_THROTTLE_MS) {
      if (localTypingActive && contextChanged) {
        sendTypingPacket(false, localTypingTargetId, localTypingScope);
      }
      sendTypingPacket(true, targetId, scope ?? chatScope);
      localTypingActive = true;
      localTypingTargetId = targetId;
      localTypingScope = scope ?? chatScope;
      lastTypingSentAt = now;
    }
    clearTimeout(localTypingStopTimer);
    localTypingStopTimer = setTimeout(() => {
      stopLocalTyping({ send: true });
    }, CHAT_TYPING_IDLE_STOP_MS);
  }

  const CHAT_TYPING_ANNOUNCE_THROTTLE_MS = 3_000;

  function renderChatTyping({ announce = true } = {}) {
    if (!chatTyping) return;
    const entries = [...remoteTypingPeers.values()];
    if (entries.length === 0) {
      chatTyping.hidden = true;
      chatTyping.textContent = '';
      announcer.resetKey('chat-typing');
      return;
    }
    const text = formatTypingIndicator(entries, t);
    chatTyping.textContent = text;
    chatTyping.hidden = !text;
    if (!text) {
      announcer.resetKey('chat-typing');
    } else if (announce) {
      announcer.announcePolite(text, {
        dedupeKey: 'chat-typing',
        throttleMs: CHAT_TYPING_ANNOUNCE_THROTTLE_MS,
      });
    }
  }

  function clearRemotePeerTyping(id) {
    const existing = remoteTypingPeers.get(id);
    if (!existing) return;
    clearTimeout(existing.timer);
    remoteTypingPeers.delete(id);
    renderChatTyping();
  }

  function setRemotePeerTyping(id, name, { dm = false } = {}) {
    if (!id || (self && id === self.id) || blockedPeers.has(id)) return;
    const displayName = (typeof name === 'string' && name.trim()) || others.get(id)?.name || '';
    if (!displayName) return;
    const existing = remoteTypingPeers.get(id);
    if (existing) clearTimeout(existing.timer);
    const timer = setTimeout(() => {
      remoteTypingPeers.delete(id);
      renderChatTyping();
    }, CHAT_TYPING_EXPIRE_MS);
    remoteTypingPeers.set(id, { id, name: displayName, dm: Boolean(dm), timer });
    renderChatTyping();
  }

  function clearAllRemoteTyping() {
    for (const entry of remoteTypingPeers.values()) {
      clearTimeout(entry.timer);
    }
    remoteTypingPeers.clear();
    renderChatTyping();
  }

  function ensureEmotePickerGrid() {
    if (!emotePickerPopover || emotePickerPopover.childElementCount > 0) return;
    const grid = document.createElement('div');
    grid.className = 'emote-picker-grid';
    for (const { emoji, labelKey } of EMOTE_PICKER_REACTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'emote-picker-item';
      btn.dataset.emoteReaction = emoji;
      btn.dataset.i18nAriaLabel = labelKey;
      btn.dataset.i18nTitle = labelKey;
      const label = t(labelKey);
      btn.setAttribute('aria-label', label);
      btn.title = label;
      btn.textContent = emoji;
      grid.append(btn);
    }
    emotePickerPopover.append(grid);
    syncEmoteControlsState();
  }

  function applyEmotePickerState(open) {
    if (!emotePickerPopover || !emotePickerToggle) return;
    const next = Boolean(open);
    if (next) ensureEmotePickerGrid();
    setElementHidden(emotePickerPopover, !next, {
      doc: document,
      candidates: [emotePickerToggle],
      fallback: focusWorld,
    });
    emotePickerToggle.setAttribute('aria-expanded', String(next));
    emotePickerToggle.dataset.open = next ? 'true' : 'false';
    if (emoteBar) {
      if (next) emoteBar.dataset.pickerOpen = 'true';
      else delete emoteBar.dataset.pickerOpen;
    }
    if (next) {
      const [firstItem] = getFocusableWithin(emotePickerPopover);
      firstItem?.focus({ preventScroll: true });
    }
  }

  function isSupportedEmote(emote) {
    return (
      typeof emote === 'string' &&
      (Object.hasOwn(EMOTE_LABEL_KEYS, emote) || isValidChatReactionEmoji(emote))
    );
  }

  function formatEmoteLabel(emote) {
    if (typeof emote !== 'string') return '';
    if (Object.hasOwn(EMOTE_LABEL_KEYS, emote)) {
      return t(EMOTE_LABEL_KEYS[emote]);
    }
    if (isValidChatReactionEmoji(emote)) {
      const labelKey = getChatReactionLabelKey(emote);
      const description = labelKey ? t(labelKey) : '';
      return description ? `${emote} ${description}` : emote;
    }
    return '';
  }

  function highlightEmoteButton(emote) {
    const namedEmote = Object.hasOwn(EMOTE_LABEL_KEYS, emote)
      ? emote
      : getNamedEmoteForEmoji(emote);
    if (namedEmote) {
      for (const container of [emoteBar, photoPoseGroup]) {
        const activeBtn = container?.querySelector(`[data-emote="${namedEmote}"]`);
        if (activeBtn) {
          activeBtn.dataset.active = 'true';
          setTimeout(() => {
            delete activeBtn.dataset.active;
          }, 350);
        }
      }
      return;
    }
    if (isValidChatReactionEmoji(emote) && emotePickerToggle) {
      emotePickerToggle.dataset.active = 'true';
      setTimeout(() => {
        delete emotePickerToggle.dataset.active;
      }, 350);
    }
  }

  function syncEmoteSelfBadge() {
    if (activeSelfEmote && isSupportedEmote(activeSelfEmote)) {
      emoteSelfBadge.textContent = formatEmoteLabel(activeSelfEmote);
      delete emoteSelfBadge.dataset.handRaised;
      emoteSelfBadge.hidden = false;
      return;
    }
    if (self?.handRaised) {
      emoteSelfBadge.textContent = t('emote.handRaisedBadge');
      emoteSelfBadge.dataset.handRaised = 'true';
      emoteSelfBadge.hidden = false;
      return;
    }
    delete emoteSelfBadge.dataset.handRaised;
    emoteSelfBadge.hidden = true;
  }

  function updateRaiseHandUI() {
    const raised = Boolean(self?.handRaised);
    const aria = t('emote.raiseHandAria');
    if (raiseHandBtn) {
      syncToggleButton(raiseHandBtn, {
        pressed: raised,
        label: t('emote.raiseHand'),
        labelEl: raiseHandLabel,
        ariaLabel: aria,
        title: aria,
      });
    }
    if (photoRaiseHand) {
      syncToggleButton(photoRaiseHand, {
        pressed: raised,
        ariaLabel: aria,
        title: aria,
      });
    }
    syncEmoteSelfBadge();
  }

  function showSelfEmote(emote) {
    const label = formatEmoteLabel(emote);
    if (!label) return;
    activeSelfEmote = emote;
    syncEmoteSelfBadge();
    announcer.announcePolite(label);
    highlightEmoteButton(emote);
    clearTimeout(selfEmoteTimer);
    selfEmoteTimer = setTimeout(() => {
      activeSelfEmote = null;
      syncEmoteSelfBadge();
    }, 1800);
  }

  function syncEmoteControlsState() {
    const disabled = !emotesOnline || emoteCooldownActive;
    if (emoteBar) {
      if (!emotesOnline) {
        emoteBar.dataset.offline = 'true';
      } else {
        delete emoteBar.dataset.offline;
      }
      if (emoteCooldownActive && emotesOnline) {
        emoteBar.dataset.cooldown = 'true';
      } else {
        delete emoteBar.dataset.cooldown;
      }
    }
    const controls = [
      ...(emoteBar ? emoteBar.querySelectorAll('[data-emote], [data-emote-reaction]') : []),
      ...(emotePickerToggle ? [emotePickerToggle] : []),
      ...(photoPoseGroup ? photoPoseGroup.querySelectorAll('[data-emote]') : []),
    ];
    for (const control of controls) {
      if (disabled) {
        control.setAttribute('aria-disabled', 'true');
      } else {
        control.removeAttribute('aria-disabled');
      }
    }
  }

  function clearEmoteCooldown() {
    clearTimeout(emoteCooldownTimer);
    emoteCooldownTimer = null;
    if (emoteCooldownActive) {
      emoteCooldownActive = false;
      syncEmoteControlsState();
    }
  }

  function startEmoteCooldown() {
    clearTimeout(emoteCooldownTimer);
    emoteCooldownActive = true;
    syncEmoteControlsState();
    emoteCooldownTimer = setTimeout(() => {
      emoteCooldownTimer = null;
      emoteCooldownActive = false;
      syncEmoteControlsState();
    }, EMOTE_COOLDOWN);
  }

  function setEmotesEnabled(enabled) {
    const online = Boolean(enabled);
    if (online && !emotesOnline) {
      lastEmoteFeedbackReason = null;
      lastEmoteFeedbackAt = -Infinity;
    }
    emotesOnline = online;
    if (!online) {
      clearTimeout(emoteCooldownTimer);
      emoteCooldownTimer = null;
      emoteCooldownActive = false;
    }
    syncEmoteControlsState();
  }

  function showEmoteBlockedFeedback(reason, now = performance.now()) {
    const isOffline = reason === 'offline';
    const isDuplicateCooldown =
      !isOffline &&
      emoteFeedbackToastActive &&
      lastEmoteFeedbackReason === 'cooldown' &&
      lastEmoteFeedbackAt >= lastEmote;
    const isDuplicateOffline =
      isOffline &&
      emoteFeedbackToastActive &&
      lastEmoteFeedbackReason === 'offline' &&
      now - lastEmoteFeedbackAt < EMOTE_OFFLINE_FEEDBACK_DEDUPE_MS;
    if (isDuplicateCooldown || isDuplicateOffline) return;

    const title = t(isOffline ? 'emote.offlineTitle' : 'emote.cooldownTitle');
    const detail = t(isOffline ? 'emote.offlineDetail' : 'emote.cooldownDetail');
    const dedupeKey = isOffline ? 'emote-offline' : 'emote-cooldown';
    lastEmoteFeedbackReason = reason;
    lastEmoteFeedbackAt = now;
    showToast(title, detail, {
      announce: false,
      key: dedupeKey,
      scope: 'room',
      durationMs: 2600,
    });
    emoteFeedbackToastActive = true;
    announcer.announcePolite(detail, { dedupeKey, forceRepeat: true });
  }

  function sendEmote(emote) {
    if (!self || !isSupportedEmote(emote)) return;
    if (socket?.readyState !== WebSocket.OPEN) {
      showEmoteBlockedFeedback('offline');
      return;
    }
    const now = performance.now();
    if (now - lastEmote < EMOTE_COOLDOWN) {
      showEmoteBlockedFeedback('cooldown', now);
      return;
    }
    lastEmote = now;
    startEmoteCooldown();
    markLocalActivity();
    socket.send(JSON.stringify({ type: 'emote', emote }));
    completeOnboardingStep('emote');
  }

  function normalizeHandRaisedAt(raised, raisedAt) {
    return raised && Number.isFinite(raisedAt) ? raisedAt : null;
  }

  function updatePresenceHandBadge() {
    if (!presenceHandBadge) return;
    let count = self?.handRaised ? 1 : 0;
    for (const peer of others.values()) {
      if (peer?.handRaised === true && !blockedPeers.has(peer.id)) {
        count += 1;
      }
    }
    const hidden = count === 0;
    if (presenceHandBadge.hidden !== hidden) {
      presenceHandBadge.hidden = hidden;
    }
    if (hidden) {
      if (presenceHandCount && presenceHandCount.textContent !== '0') {
        presenceHandCount.textContent = '0';
      }
      if (presenceHandSr && presenceHandSr.textContent !== '') {
        presenceHandSr.textContent = '';
      }
      if (presenceHandBadge.hasAttribute('title')) {
        presenceHandBadge.removeAttribute('title');
      }
      return;
    }
    const countText = String(count);
    if (presenceHandCount && presenceHandCount.textContent !== countText) {
      presenceHandCount.textContent = countText;
    }
    const label =
      count === 1 ? t('presence.handsRaisedSingular') : t('presence.handsRaisedPlural', { count });
    if (presenceHandSr && presenceHandSr.textContent !== label) {
      presenceHandSr.textContent = label;
    }
    if (presenceHandBadge.title !== label) {
      presenceHandBadge.title = label;
    }
  }

  function toggleRaiseHand() {
    if (!self || socket?.readyState !== WebSocket.OPEN) return;
    markLocalActivity();
    socket.send(JSON.stringify({ type: 'raise_hand', raised: !self.handRaised }));
    completeOnboardingStep('emote');
  }

  function applyHandRaisedState(id, raised, handRaisedAt = null) {
    const nextRaised = Boolean(raised);
    const nextRaisedAt = normalizeHandRaisedAt(nextRaised, handRaisedAt);
    if (self && self.id === id) {
      const changed = Boolean(self.handRaised) !== nextRaised;
      self.handRaised = nextRaised;
      self.handRaisedAt = nextRaisedAt;
      world.setLocalHandRaised?.(nextRaised);
      updateRaiseHandUI();
      updatePresenceHandBadge();
      if (typeof rosterUi !== 'undefined' && rosterUi) {
        rosterUi.updatePeerVoice(self.id, self);
      }
      if (changed) {
        announcer.announcePolite(
          t(nextRaised ? 'emote.handRaisedAnnounce' : 'emote.handLoweredAnnounce'),
        );
      }
      return;
    }
    const peer = others.get(id);
    if (!peer) return;
    const wasRaised = Boolean(peer.handRaised);
    peer.handRaised = nextRaised;
    peer.handRaisedAt = nextRaisedAt;
    world.setHandRaised?.(id, nextRaised);
    if (typeof rosterUi !== 'undefined' && rosterUi) {
      rosterUi.updatePeerVoice(id, peer);
    }
    updatePresenceHandBadge();
    if (presenceCard?.open && typeof rosterUi !== 'undefined' && rosterUi) {
      rosterUi.syncGroups();
    } else {
      rosterAreasDirty = true;
    }
    syncOpenVisitorCard(id);
    if (!nextRaised) {
      if (typeof dismissToastByKey === 'function') {
        dismissToastByKey(`hand-raise:${id}`);
      }
    } else if (!wasRaised && !quietMode && self?.status !== 'busy' && !blockedPeers.has(id)) {
      const rawArea = districtOf(peer.x, peer.north, peer.floor);
      const area = rawArea ? localizeRegion(rawArea).location : '';
      const title = t('handRaise.toastTitle', { name: peer.name });
      const detail = area ? t('handRaise.toastDetail', { area }) : '';
      const shown = showToast(title, detail, {
        iconId: 'icon-hand',
        actionLabel: t('hud.locate'),
        actionAriaLabel: t('hud.locateAria', { name: peer.name }),
        onAction: () => locateVisitor(id),
        durationMs: 6000,
        key: `hand-raise:${id}`,
        scope: 'room',
      });
      if (!shown) {
        announcer.announcePolite(
          area
            ? t('handRaise.announceWithArea', { name: peer.name, area })
            : t('handRaise.announce', { name: peer.name }),
        );
      }
      const inPhotoMode = typeof photoMode !== 'undefined' && photoMode;
      if (chatAlertsEnabled && !inPhotoMode) {
        cocoAudio.playHandRaiseAlert();
      }
    }
  }

  function requestRing(targetId) {
    if (!self || !targetId || socket?.readyState !== WebSocket.OPEN) return;
    const live = others.get(targetId);
    if (!live || !projectVisitorAvailability(live, { blockedPeers }).canRing) return;
    markLocalActivity();
    socket.send(JSON.stringify({ type: 'ring', targetId }));
  }

  function showRingToast({ fromId = '', fromName = '', rawArea = '' }) {
    const area = rawArea ? localizeRegion(rawArea).location : '';
    const live = fromId ? others.get(fromId) : null;
    const canJump = Boolean(live && projectVisitorAvailability(live, { blockedPeers }).canJump);
    const actions = [];
    if (fromId && canJump) {
      actions.push({
        label: t('teleport.jumpTo'),
        ariaLabel: t('teleport.jumpToAria', { name: fromName }),
        onAction: () => {
          const current = others.get(fromId);
          if (!current) {
            showToast(t('teleport.rejectedTitle'), t('teleport.playerUnavailableDetail'));
            return;
          }
          const availability = projectVisitorAvailability(current, { blockedPeers });
          if (!availability.canJump) {
            const detail =
              availability.unavailableReason === 'quiet'
                ? t('teleport.targetQuietDetail')
                : availability.unavailableReason === 'busy'
                  ? t('teleport.targetBusyDetail')
                  : t('teleport.targetUnavailableDetail');
            showToast(t('teleport.rejectedTitle'), detail);
            return;
          }
          requestTeleport({ targetType: 'player', playerId: fromId });
        },
      });
    }
    if (fromId) {
      actions.push({
        label: t('ring.locate'),
        ariaLabel: t('ring.locateAria', { name: fromName }),
        onAction: () => locateVisitor(fromId),
        secondary: canJump,
      });
    }
    showToast(
      t('ring.incomingTitle', { name: fromName }),
      area ? t('ring.incomingDetail', { area }) : '',
      {
        iconId: 'icon-bell',
        actions: actions.length > 0 ? actions : null,
        durationMs: 7000,
        key: fromId ? `ring:${fromId}` : null,
        scope: 'room',
      },
    );
  }

  function handleIncomingAlert(packet, options) {
    const { senderIdField, senderNameField, resolveArea, recordBackground, showVisible } = options;
    const doNotDisturb = Boolean(quietMode) || self?.status === 'busy';
    if (!self || doNotDisturb) return;
    const senderId = typeof packet[senderIdField] === 'string' ? packet[senderIdField] : '';
    if (senderId && blockedPeers.has(senderId)) return;
    const inPhotoMode = typeof photoMode !== 'undefined' && photoMode;
    if (chatAlertsEnabled && !doNotDisturb && !inPhotoMode) {
      cocoAudio.playRingAlert();
    }
    const sender = senderId ? others.get(senderId) : null;
    const senderName = packet[senderNameField] || sender?.name || '';
    const rawArea = sender
      ? districtOf(sender.x, sender.north, sender.floor)
      : Number.isFinite(packet.x) && Number.isFinite(packet.north) && Number.isFinite(packet.floor)
        ? districtOf(packet.x, packet.north, packet.floor)
        : '';
    if (document.hidden) {
      const area = resolveArea(rawArea);
      recordBackground({
        senderId,
        senderName,
        rawArea,
        area,
        x: packet.x,
        north: packet.north,
        floor: packet.floor,
        quietMode: doNotDisturb,
        status: self.status,
        isBlocked: Boolean(senderId && blockedPeers.has(senderId)),
      });
      return;
    }
    showVisible({ senderId, senderName, rawArea });
  }

  function handleIncomingRing(packet) {
    handleIncomingAlert(packet, {
      senderIdField: 'fromId',
      senderNameField: 'fromName',
      resolveArea: (rawArea) => (rawArea ? localizeRegion(rawArea).location : ''),
      recordBackground: ({ senderId, senderName, ...rest }) => {
        const args = { fromId: senderId, fromName: senderName, ...rest };
        if (backgroundAlerts) {
          backgroundAlerts.recordBackgroundRing(args);
        } else {
          void ensureBackgroundAlerts().then((ctrl) => ctrl?.recordBackgroundRing(args));
        }
      },
      showVisible: ({ senderId, senderName, rawArea }) =>
        showRingToast({ fromId: senderId, fromName: senderName, rawArea }),
    });
  }

  function resolveGatherAreaLabel({ spotId = null, rawArea = '' } = {}) {
    if (spotId) {
      const spot = spots.find((item) => item.id === spotId) ?? null;
      if (spot) return localizeSpot(spot).name;
    }
    return rawArea ? localizeRegion(rawArea).location : '';
  }

  function showGatherInviteToast({ hostId = '', hostName = '', spotId = null, rawArea = '' }) {
    const area = resolveGatherAreaLabel({ spotId, rawArea });
    const canJoin = Boolean(spotId || hostId);
    showToast(
      t('gather.inviteTitle', { name: hostName }),
      area ? t('gather.inviteDetail', { area }) : t('gather.inviteDetailFallback'),
      {
        iconId: 'icon-bell',
        actionLabel: canJoin ? t('gather.joinAction') : null,
        actionAriaLabel: canJoin ? t('gather.joinActionAria', { name: hostName }) : null,
        onAction: canJoin
          ? () => {
              if (spotId) {
                requestTeleport({ targetType: 'spot', spotId });
              } else if (hostId) {
                requestTeleport({ targetType: 'player', playerId: hostId });
              }
            }
          : null,
        durationMs: 12000,
        key: hostId ? `gather-invite:${hostId}` : 'gather-invite',
        scope: 'room',
      },
    );
  }

  function handleIncomingGatherInvite(packet) {
    const spotId = typeof packet?.spotId === 'string' && packet.spotId ? packet.spotId : null;
    handleIncomingAlert(packet, {
      senderIdField: 'hostId',
      senderNameField: 'hostName',
      resolveArea: (rawArea) => resolveGatherAreaLabel({ spotId, rawArea }),
      recordBackground: ({ senderId, senderName, ...rest }) => {
        const args = {
          hostId: senderId,
          hostName: senderName,
          spotId,
          ...rest,
        };
        if (backgroundAlerts) {
          backgroundAlerts.recordBackgroundGather(args);
        } else {
          void ensureBackgroundAlerts().then((ctrl) => ctrl?.recordBackgroundGather(args));
        }
      },
      showVisible: ({ senderId, senderName, rawArea }) =>
        showGatherInviteToast({ hostId: senderId, hostName: senderName, spotId, rawArea }),
    });
  }

  function setChatOpen(open) {
    const isOpen = Boolean(open);
    const isNarrowCoarse =
      Boolean(coarsePointer?.matches) &&
      (window.matchMedia?.('(max-width: 420px)')?.matches ?? window.innerWidth <= 420);
    if (isOpen && isNarrowCoarse && typeof meetingRuntime !== 'undefined') {
      meetingRuntime?.collapsePanels?.({ restoreFocusTo: [chatToggle] });
    }
    if (!isOpen && !chatBody.hidden && typeof restoreFocusBeforeHide === 'function') {
      restoreFocusBeforeHide(chatBody, {
        candidates: [chatToggle],
        fallback: typeof focusWorld === 'function' ? focusWorld : null,
      });
    }
    hud.dataset.chatOpen = String(isOpen);
    chatBody.hidden = !isOpen;
    chatToggle.textContent = isOpen ? '−' : '+';
    chatToggle.setAttribute('aria-expanded', String(isOpen));
    chatToggle.setAttribute('aria-label', isOpen ? t('chat.hide') : t('chat.show'));
    if (isOpen) {
      if (coarsePointer.matches || window.innerHeight < 920) {
        releaseStick();
        overlayManager.close('nav-pad', { reason: 'programmatic', restoreFocus: false });
      }
      chatChannels.clearUnreadForTab();
      updateUnread();
      if (typeof renderChatDmThreads === 'function') {
        renderChatDmThreads();
      }
      renderChatScope();
      if (chatLogDirty) {
        renderChatLogForActiveTab();
      } else if (scrolledUpUnreadCount === 0) {
        scheduleChatScrollToBottom();
      }
      updateChatJumpLatest();
    } else {
      cancelScheduledChatScroll();
      updateUnread();
      closeMentionPopover();
      setEmojiPopoverOpen(false);
    }
  }

  function setPadRun(enabled) {
    navInput.padRun = Boolean(enabled);
    navRunToggle?.setAttribute('aria-pressed', String(navInput.padRun));
  }

  function updateTouchModeButton() {
    if (!touchModeToggle) return;
    const usingPad = navInput.touchMode === 'pad';
    syncToggleButton(touchModeToggle, {
      pressed: usingPad,
      state: usingPad ? 'on' : 'off',
      label: t('touch.modeTapPad'),
      ariaLabel: null,
    });
  }

  function syncTouchModeUI(mode) {
    const next = mode === 'pad' ? 'pad' : 'joystick';
    navInput.touchMode = next;
    if (touchControls) touchControls.dataset.mode = next;
    hud.dataset.touchMode = next;
    updateTouchModeButton();
  }

  function setNavPadOpen(open, { reason = 'programmatic' } = {}) {
    if (open) overlayManager.open('nav-pad');
    else overlayManager.close('nav-pad', { reason });
  }

  function setTouchMode(mode, { persist = true } = {}) {
    const next = mode === 'pad' ? 'pad' : 'joystick';
    syncTouchModeUI(next);
    if (persist) {
      saveSessionPreferences(getLocalStorage(), { touchMode: next });
    }
    if (next === 'pad') {
      releaseStick();
      if (!chatBody.hidden && window.innerHeight < 920) setChatOpen(false);
      overlayManager.open('nav-pad');
    } else {
      overlayManager.close('nav-pad', { reason: 'programmatic' });
    }
  }

  function sendChatReaction(messageId, emoji) {
    if (typeof messageId !== 'string' || !messageId || typeof emoji !== 'string' || !emoji) return;
    if (socket?.readyState !== WebSocket.OPEN) {
      showChatStatus(t('chat.reactionOffline'));
      return;
    }
    socket.send(JSON.stringify({ type: 'chat_react', messageId, emoji }));
  }

  function sendChatEdit(messageId, text) {
    if (typeof messageId !== 'string' || !messageId || typeof text !== 'string') return false;
    const trimmed = text.trim();
    if (!trimmed) return false;
    if (socket?.readyState !== WebSocket.OPEN) {
      showChatStatus(t('chat.editOffline'));
      return false;
    }
    socket.send(JSON.stringify({ type: 'chat_edit', messageId, text: trimmed }));
    return true;
  }

  function sendChatDelete(messageId) {
    if (typeof messageId !== 'string' || !messageId) return false;
    if (socket?.readyState !== WebSocket.OPEN) {
      showChatStatus(t('chat.deleteOffline'));
      return false;
    }
    socket.send(JSON.stringify({ type: 'chat_delete', messageId }));
    return true;
  }

  function sendChatPin(messageId, pinned) {
    if (typeof messageId !== 'string' || !messageId) return;
    if (socket?.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify({ type: 'chat_pin', messageId, pinned: Boolean(pinned) }));
  }

  function ensureReplyTargetDom() {
    const ce = (tag) => document.createElement(tag);
    if (!chatReplyTargetBar && chatBody) {
      chatReplyTargetBar = ce('div');
      chatReplyTargetBar.id = 'chat-reply-target';
      chatReplyTargetBar.className = 'chat-reply-target';
      chatReplyTargetBar.setAttribute('role', 'region');
      chatReplyTargetBar.hidden = true;
      if (chatOutboxBar?.parentNode === chatBody) {
        chatBody.insertBefore(chatReplyTargetBar, chatOutboxBar);
      } else if (chatForm?.parentNode === chatBody) {
        chatBody.insertBefore(chatReplyTargetBar, chatForm);
      } else {
        chatBody.append(chatReplyTargetBar);
      }
    }
    if (!chatReplyTargetBar || chatReplyTargetLabel) return;
    const contentEl = ce('div');
    contentEl.className = 'chat-reply-target-content';

    chatReplyTargetLabel = ce('span');
    chatReplyTargetLabel.id = 'chat-reply-target-label';
    chatReplyTargetLabel.className = 'chat-reply-target-label';

    chatReplyTargetSnippet = ce('span');
    chatReplyTargetSnippet.id = 'chat-reply-target-snippet';
    chatReplyTargetSnippet.className = 'chat-reply-target-snippet';

    contentEl.append(chatReplyTargetLabel, chatReplyTargetSnippet);

    chatReplyTargetClear = ce('button');
    chatReplyTargetClear.type = 'button';
    chatReplyTargetClear.id = 'chat-reply-target-clear';
    chatReplyTargetClear.className = 'chat-reply-target-clear target-min';
    chatReplyTargetClear.textContent = '×';
    chatReplyTargetClear.addEventListener('click', () => {
      clearChatReplyTarget({ announce: true, restoreFocus: true });
    });

    chatReplyTargetBar.append(contentEl, chatReplyTargetClear);
  }

  function ensurePinnedBarDom() {
    const ce = (tag) => document.createElement(tag);
    if (!chatPinnedBar && chatBody) {
      chatPinnedBar = ce('div');
      chatPinnedBar.id = 'chat-pinned-bar';
      chatPinnedBar.className = 'chat-pinned-bar';
      chatPinnedBar.setAttribute('role', 'region');
      chatPinnedBar.hidden = true;
      if (chatTabpanel?.parentNode === chatBody) {
        chatBody.insertBefore(chatPinnedBar, chatTabpanel);
      } else {
        chatBody.prepend(chatPinnedBar);
      }
    }
    if (!chatPinnedBar || chatPinnedJumpLatest) return;
    const headerEl = ce('div');
    headerEl.className = 'chat-pinned-header';

    chatPinnedJumpLatest = ce('button');
    chatPinnedJumpLatest.type = 'button';
    chatPinnedJumpLatest.id = 'chat-pinned-jump-latest';
    chatPinnedJumpLatest.className = 'chat-pinned-summary target-min';
    chatPinnedJumpLatest.addEventListener('click', () => {
      const messageId = chatPinnedJumpLatest.dataset?.messageId;
      if (messageId) jumpToChatMessage(messageId);
    });

    chatPinnedBadge = ce('span');
    chatPinnedBadge.className = 'chat-pinned-badge';

    chatPinnedLatestText = ce('span');
    chatPinnedLatestText.id = 'chat-pinned-latest-text';
    chatPinnedLatestText.className = 'chat-pinned-latest-text';

    chatPinnedJumpLatest.append(chatPinnedBadge, chatPinnedLatestText);

    chatPinnedUnpinLatest = ce('button');
    chatPinnedUnpinLatest.type = 'button';
    chatPinnedUnpinLatest.id = 'chat-pinned-unpin-latest';
    chatPinnedUnpinLatest.className = 'chat-pinned-unpin target-min';
    chatPinnedUnpinLatest.textContent = '×';
    chatPinnedUnpinLatest.hidden = true;
    chatPinnedUnpinLatest.addEventListener('click', () => {
      const messageId = chatPinnedUnpinLatest.dataset?.messageId;
      if (messageId) sendChatPin(messageId, false);
    });

    chatPinnedToggle = ce('button');
    chatPinnedToggle.type = 'button';
    chatPinnedToggle.id = 'chat-pinned-toggle';
    chatPinnedToggle.className = 'chat-pinned-toggle target-min';
    chatPinnedToggle.setAttribute('aria-expanded', 'false');
    chatPinnedToggle.setAttribute('aria-controls', 'chat-pinned-list');
    chatPinnedToggle.hidden = true;
    chatPinnedToggle.addEventListener('click', () => {
      pinnedBarExpanded = !pinnedBarExpanded;
      renderPinnedMessagesBar();
    });

    headerEl.append(chatPinnedJumpLatest, chatPinnedUnpinLatest, chatPinnedToggle);

    chatPinnedList = ce('ol');
    chatPinnedList.id = 'chat-pinned-list';
    chatPinnedList.className = 'chat-pinned-list';
    chatPinnedList.hidden = true;

    chatPinnedBar.append(headerEl, chatPinnedList);
  }

  function renderChatReplyTarget() {
    if (!chatReplyTarget) {
      if (!chatReplyTargetBar) return;
      if (!chatReplyTargetBar.hidden) {
        restoreFocusBeforeHide(chatReplyTargetBar, {
          doc: document,
          candidates: [chatInput, chatLog],
        });
      }
      chatReplyTargetBar.hidden = true;
      if (chatReplyTargetLabel) chatReplyTargetLabel.textContent = '';
      if (chatReplyTargetSnippet) chatReplyTargetSnippet.textContent = '';
      return;
    }
    ensureReplyTargetDom();
    if (!chatReplyTargetBar) return;
    chatReplyTargetBar.hidden = false;
    chatReplyTargetBar.setAttribute('aria-label', t('chat.replyTargetAria'));
    if (chatReplyTargetLabel) {
      chatReplyTargetLabel.textContent = t('chat.replyTargetLabel', {
        name: chatReplyTarget.name ?? '',
      });
    }
    if (chatReplyTargetSnippet) {
      chatReplyTargetSnippet.textContent = chatReplyTarget.text ?? '';
    }
    if (chatReplyTargetClear) {
      const clearLabel = t('chat.replyTargetClearAria');
      chatReplyTargetClear.setAttribute('aria-label', clearLabel);
      chatReplyTargetClear.setAttribute('title', clearLabel);
    }
  }

  function clearChatReplyTarget({ announce = false, restoreFocus = false } = {}) {
    const hadReply = chatReplyTarget !== null;
    chatReplyTarget = null;
    renderChatReplyTarget();
    if (restoreFocus) {
      chatInput?.focus?.();
    }
    if (announce && hadReply) {
      announcer.announcePolite(t('chat.replyTargetCleared'), {
        dedupeKey: 'chat-reply-target',
        forceRepeat: true,
      });
    }
  }

  function setChatReplyTarget(entry, { announce = true } = {}) {
    if (!entry || typeof entry.messageId !== 'string' || !entry.messageId || entry.deleted) return;
    const isDm = Boolean(entry.dm);
    const scope = !isDm && entry.scope === 'nearby' ? 'nearby' : 'room';
    let partnerId = null;
    if (isDm) {
      partnerId = self && entry.id === self.id ? (entry.to ?? null) : (entry.id ?? null);
      if (!partnerId) {
        reportUnavailableDm('offline', entry.name ?? '');
        return;
      }
      const partner = others.get(partnerId);
      if (!partner) {
        reportUnavailableDm('offline', entry.name ?? '');
        return;
      }
      const availability = projectVisitorAvailability(partner, { blockedPeers });
      if (!availability.canMessage) {
        const reason = availability.blocked
          ? 'blocked'
          : availability.quiet
            ? 'quiet'
            : 'unavailable';
        reportUnavailableDm(reason, partner.name);
        return;
      }
      chatReplyTarget = {
        messageId: entry.messageId,
        id: entry.id ?? '',
        name: entry.name ?? '',
        text: truncateChatSnippet(entry.text ?? '', CHAT_SNIPPET_MAX_LENGTH),
        dm: true,
        scope: 'room',
        partnerId,
      };
      setChatTarget(partner, { announce: false });
    } else {
      chatReplyTarget = {
        messageId: entry.messageId,
        id: entry.id ?? '',
        name: entry.name ?? '',
        text: truncateChatSnippet(entry.text ?? '', CHAT_SNIPPET_MAX_LENGTH),
        dm: false,
        scope,
        partnerId: null,
      };
      if (chatTarget) {
        clearChatTarget({ announce: false });
      }
      if (chatScope !== scope) {
        setChatScope(scope, { announce: false });
      }
    }
    renderChatReplyTarget();
    setChatOpen(true);
    chatInput?.focus?.();
    if (announce) {
      announcer.announcePolite(t('chat.replyingToAnnounce', { name: chatReplyTarget.name }), {
        dedupeKey: 'chat-reply-target',
        forceRepeat: true,
      });
    }
  }

  function renderPinnedMessagesBar() {
    const pins = chatChannels.getPinnedMessages?.() ?? [];
    if (pins.length === 0) {
      pinnedBarExpanded = false;
      if (!chatPinnedBar) return;
      if (!chatPinnedBar.hidden) {
        restoreFocusBeforeHide(chatPinnedBar, {
          doc: document,
          candidates: [chatLog, chatInput],
        });
      }
      chatPinnedBar.hidden = true;
      if (chatPinnedList) {
        chatPinnedList.hidden = true;
        chatPinnedList.replaceChildren();
      }
      if (chatPinnedToggle) {
        chatPinnedToggle.hidden = true;
        chatPinnedToggle.setAttribute('aria-expanded', 'false');
      }
      if (chatPinnedUnpinLatest) {
        chatPinnedUnpinLatest.hidden = true;
      }
      return;
    }
    const isHost = typeof roomSettings !== 'undefined' && Boolean(roomSettings?.isHost);
    const latest = pins[0];
    if (pins.length <= 1) {
      pinnedBarExpanded = false;
    }
    ensurePinnedBarDom();
    if (!chatPinnedBar) return;
    chatPinnedBar.hidden = false;
    chatPinnedBar.setAttribute('aria-label', t('chat.pinnedBarAria'));
    if (chatPinnedBadge) {
      chatPinnedBadge.textContent = t('chat.pinnedBadge');
    }
    const visibleSummary = latest.name
      ? `${latest.name}: ${latest.text ?? ''}`
      : (latest.text ?? '');
    if (chatPinnedLatestText) {
      chatPinnedLatestText.textContent = visibleSummary;
    }
    if (chatPinnedJumpLatest) {
      chatPinnedJumpLatest.dataset.messageId = latest.messageId;
      const latestLabel = `${t('chat.pinnedBadge')} ${visibleSummary}`.trim();
      chatPinnedJumpLatest.setAttribute(
        'aria-label',
        t('chat.pinnedJumpAria', { label: latestLabel }),
      );
    }
    if (chatPinnedUnpinLatest) {
      const showSingleUnpin = isHost && pins.length === 1;
      if (!showSingleUnpin && !chatPinnedUnpinLatest.hidden) {
        restoreFocusBeforeHide(chatPinnedUnpinLatest, {
          doc: document,
          candidates: [chatPinnedJumpLatest, chatLog],
        });
      }
      chatPinnedUnpinLatest.hidden = !showSingleUnpin;
      chatPinnedUnpinLatest.dataset.messageId = latest.messageId;
      const unpinLabel = t('chat.unpinAria');
      chatPinnedUnpinLatest.setAttribute('aria-label', unpinLabel);
      chatPinnedUnpinLatest.setAttribute('title', unpinLabel);
    }
    if (chatPinnedToggle) {
      const showToggle = pins.length > 1;
      if (!showToggle && !chatPinnedToggle.hidden) {
        restoreFocusBeforeHide(chatPinnedToggle, {
          doc: document,
          candidates: [chatPinnedJumpLatest, chatLog],
        });
      }
      chatPinnedToggle.hidden = !showToggle;
      if (showToggle) {
        chatPinnedToggle.setAttribute('aria-expanded', String(pinnedBarExpanded));
        chatPinnedToggle.textContent = `${t('chat.pinnedCount', { count: pins.length })} ${pinnedBarExpanded ? '▴' : '▾'}`;
        chatPinnedToggle.setAttribute(
          'aria-label',
          pinnedBarExpanded
            ? t('chat.pinnedCollapseAria', { count: pins.length })
            : t('chat.pinnedExpandAria', { count: pins.length }),
        );
      }
    }
    if (chatPinnedList) {
      const showList = pins.length > 1 && pinnedBarExpanded;
      const nextEntries = new Map();
      preserveFocusAcrossUpdate(
        chatPinnedList,
        () => {
          chatPinnedList.hidden = !showList;
          chatPinnedList.setAttribute('aria-label', t('chat.pinnedListAria'));
          chatPinnedList.replaceChildren();
          if (showList) {
            for (const item of pins) {
              const li = document.createElement('li');
              li.className = 'chat-pinned-item';
              li.dataset.messageId = item.messageId;

              const jumpBtn = document.createElement('button');
              jumpBtn.type = 'button';
              jumpBtn.className = 'chat-pinned-item-jump target-min';
              const visibleLabel = item.name
                ? `${item.name}: ${item.text ?? ''}`
                : (item.text ?? '');
              jumpBtn.setAttribute('aria-label', t('chat.pinnedJumpAria', { label: visibleLabel }));
              if (item.name) {
                const authorEl = document.createElement('strong');
                authorEl.className = 'chat-pinned-item-author';
                authorEl.textContent = `${item.name}: `;
                if (item.color) authorEl.style.setProperty('--avatar-color', item.color);
                jumpBtn.append(authorEl);
              }
              const snippetEl = document.createElement('span');
              snippetEl.className = 'chat-pinned-item-text';
              snippetEl.textContent = item.text ?? '';
              jumpBtn.append(snippetEl);
              jumpBtn.addEventListener('click', () => {
                jumpToChatMessage(item.messageId);
              });
              li.append(jumpBtn);

              let unpinBtn = null;
              if (isHost) {
                unpinBtn = document.createElement('button');
                unpinBtn.type = 'button';
                unpinBtn.className = 'chat-pinned-unpin target-min';
                unpinBtn.textContent = '×';
                const unpinLabel = t('chat.unpinAria');
                unpinBtn.setAttribute('aria-label', unpinLabel);
                unpinBtn.setAttribute('title', unpinLabel);
                unpinBtn.addEventListener('click', (event) => {
                  event.stopPropagation();
                  sendChatPin(item.messageId, false);
                });
                li.append(unpinBtn);
              }
              nextEntries.set(item.messageId, { jumpBtn, unpinBtn });
              chatPinnedList.append(li);
            }
          }
        },
        {
          doc: document,
          capture: (active) => {
            const itemEl = active?.closest?.('.chat-pinned-item') ?? null;
            const messageId = itemEl?.dataset?.messageId ?? null;
            const isUnpin = Boolean(
              active?.classList?.contains?.('chat-pinned-unpin') ||
                active?.closest?.('.chat-pinned-unpin'),
            );
            const previousKeys = [];
            for (const child of chatPinnedList.children ?? []) {
              const id = child?.dataset?.messageId;
              if (id) previousKeys.push(id);
            }
            return {
              messageId,
              role: isUnpin ? 'unpin' : 'jump',
              previousKeys,
            };
          },
          resolveTarget: (captured) => {
            if (!showList || chatPinnedList.hidden || !captured?.messageId) return null;
            const pickButton = (entry) => {
              if (!entry) return null;
              if (captured.role === 'unpin') {
                return entry.unpinBtn ?? entry.jumpBtn ?? null;
              }
              return entry.jumpBtn ?? entry.unpinBtn ?? null;
            };
            const exact = nextEntries.get(captured.messageId);
            if (exact) return pickButton(exact);
            const adjacent = findAdjacentEntry(
              captured.previousKeys,
              captured.messageId,
              nextEntries,
            );
            return pickButton(adjacent);
          },
          candidates: [chatPinnedToggle, chatPinnedJumpLatest, chatLog],
        },
      );
    }
  }

  function applyChatPinPacket(packet) {
    if (!packet || typeof packet !== 'object') return false;
    const result = chatChannels.applyPinUpdate(packet);
    renderPinnedMessagesBar();
    if (typeof packet.messageId === 'string' && packet.messageId) {
      const entry = chatChannels.getMessageById(packet.messageId);
      const line = findRenderedChatLineById(packet.messageId);
      if (entry && line && !chatBody.hidden && line.dataset?.editing !== 'true') {
        preserveFocusAcrossUpdate(
          line,
          () => {
            populateChatLine(line, { ...entry, isRemoteLive: false }, makeChatCtx());
          },
          {
            doc: document,
            resolveTarget: () =>
              findFocusableChatLineControl(line, document) ??
              findAdjacentChatLineControl(chatLog, { referenceLine: line, doc: document }),
            candidates: [chatLog],
          },
        );
      }
    } else {
      refreshVisibleChatControls();
    }
    if (result.changed && (packet.action === 'pin' || packet.action === 'unpin')) {
      announcer.announcePolite(
        t(packet.action === 'pin' ? 'chat.pinnedAddedAnnounce' : 'chat.pinnedRemovedAnnounce'),
        { dedupeKey: 'chat-pin', forceRepeat: true },
      );
    }
    return result.changed;
  }

  function jumpToChatMessage(messageId, { deleted = false } = {}) {
    if (typeof messageId !== 'string' || !messageId) return false;
    const entry = chatChannels.getMessageById(messageId);
    if (!entry) {
      const msg = t(deleted ? 'chat.quoteDeletedStatus' : 'chat.quoteUnavailableStatus');
      showChatStatus(msg);
      announcer.announcePolite(msg, { dedupeKey: 'chat-quote-jump', forceRepeat: true });
      return false;
    }
    const activeBeforeRerender = document.activeElement ?? null;
    const hadChatLogFocus = Boolean(
      activeBeforeRerender &&
        typeof chatLog?.contains === 'function' &&
        chatLog.contains(activeBeforeRerender),
    );
    setChatOpen(true);
    if (typeof chatQuery === 'string' && chatQuery.trim()) {
      clearChatSearch();
    }
    const activeTab = chatChannels.getActiveTab();
    if (activeTab !== 'all' && activeTab !== entry.channel) {
      chatTabsController.setActiveTab(entry.channel, { focus: false, notify: false });
      applyChatTabSelection(entry.channel, { announce: false });
    } else if (chatLogDirty) {
      renderChatLogForActiveTab();
    }
    const line = findRenderedChatLineById(messageId);
    if (!line) {
      const activeNow = document.activeElement ?? null;
      const focusDetached =
        hadChatLogFocus &&
        (!activeNow ||
          activeNow === document.body ||
          activeNow.isConnected === false ||
          (typeof document.contains === 'function' && !document.contains(activeNow)));
      if (focusDetached) {
        if (!focusElement(chatLog, { doc: document, preventScroll: true })) {
          focusElement(chatInput, { doc: document, preventScroll: true });
        }
      }
      const msg = t('chat.quoteUnavailableStatus');
      showChatStatus(msg);
      announcer.announcePolite(msg, { dedupeKey: 'chat-quote-jump', forceRepeat: true });
      return false;
    }
    cancelScheduledChatScroll();
    const prefersReducedMotion =
      motion.paused || window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    line.scrollIntoView?.({
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
      block: 'center',
    });
    const lineControl = findFocusableChatLineControl(line, document);
    if (!focusElement(lineControl, { doc: document, preventScroll: true })) {
      line.setAttribute?.('tabindex', '-1');
      if (!focusElement(line, { doc: document, preventScroll: true })) {
        focusElement(chatLog, { doc: document, preventScroll: true });
      }
    }
    if (chatJumpHighlightedLine && chatJumpHighlightedLine !== line) {
      chatJumpHighlightedLine.classList.remove('is-jump-highlight');
    }
    if (chatJumpHighlightTimer !== null) {
      clearTimeout(chatJumpHighlightTimer);
      chatJumpHighlightTimer = null;
    }
    line.classList.remove('is-jump-highlight');
    void line.offsetWidth;
    line.classList.add('is-jump-highlight');
    chatJumpHighlightedLine = line;
    chatJumpHighlightTimer = setTimeout(() => {
      line.classList.remove('is-jump-highlight');
      if (chatJumpHighlightedLine === line) chatJumpHighlightedLine = null;
      chatJumpHighlightTimer = null;
    }, 1800);
    announcer.announcePolite(t('chat.quoteJumpedAnnounce', { name: entry.name ?? '' }), {
      dedupeKey: 'chat-quote-jump',
      forceRepeat: true,
    });
    return true;
  }

  function refreshAffectedChatLines(messageIds) {
    if (!Array.isArray(messageIds) || messageIds.length === 0) return;
    if (chatBody.hidden) {
      chatLogDirty = true;
      return;
    }
    const ctx = makeChatCtx();
    for (const id of messageIds) {
      const entry = chatChannels.getMessageById(id);
      const line = findRenderedChatLineById(id);
      if (entry && line && line.dataset?.editing !== 'true') {
        preserveFocusAcrossUpdate(
          line,
          () => {
            populateChatLine(line, { ...entry, isRemoteLive: false }, ctx);
          },
          {
            doc: document,
            resolveTarget: () =>
              findFocusableChatLineControl(line, document) ??
              findAdjacentChatLineControl(chatLog, { referenceLine: line, doc: document }),
            candidates: [chatLog],
          },
        );
      }
    }
  }

  function findRenderedChatLineById(messageId) {
    if (typeof messageId !== 'string' || !messageId) return null;
    if (typeof renderedChatLinesById !== 'undefined') {
      const cached = renderedChatLinesById.get(messageId);
      if (cached && cached.parentNode === chatLog) return cached;
    }
    for (const child of chatLog.children) {
      if (child?.dataset?.messageId === messageId) {
        if (typeof renderedChatLinesById !== 'undefined') {
          renderedChatLinesById.set(messageId, child);
        }
        return child;
      }
    }
    return null;
  }

  function applyChatReactionPacket(packet, options = null) {
    if (!packet || typeof packet.messageId !== 'string' || !packet.messageId) return false;
    const isDelta = typeof packet.emoji === 'string' && typeof packet.active === 'boolean';
    const result = isDelta
      ? chatChannels.applyReactionDelta(packet.messageId, packet, {
          selfId: self?.id ?? '',
          blockedPeers,
        })
      : chatChannels.applyReaction(packet.messageId, packet.reactions);
    if (!result.updated) return false;
    if (chatBody.hidden) {
      if (result.isVisibleInActiveTab) chatLogDirty = true;
      return true;
    }
    if (!result.isVisibleInActiveTab) return true;
    const line = findRenderedChatLineById(packet.messageId);
    if (line) {
      let wasNearBottom;
      if (typeof options?.wasNearBottom === 'boolean') {
        wasNearBottom = options.wasNearBottom;
      } else {
        wasNearBottom = chatScrollRafId !== null || isChatLogNearBottom();
        if (options) options.wasNearBottom = wasNearBottom;
      }
      syncChatLineReactions(line, result.entry.reactions, {
        selfId: self?.id,
        selfName: self?.name ?? '',
        others,
        blockedPeers,
        t,
        onReact: typeof sendChatReaction === 'function' ? sendChatReaction : undefined,
      });
      if (options?.deferScroll) {
        options.visibleUpdated = true;
      } else if (wasNearBottom) {
        scheduleChatScrollToBottom();
      }
    }
    return true;
  }

  function applyChatLineMutationPacket(
    packet,
    mutateStore,
    { rerenderOnActiveQuery = false, focusUpdatedLine = false } = {},
  ) {
    if (!packet || typeof packet.messageId !== 'string' || !packet.messageId) return false;
    const result = mutateStore(packet.messageId);
    if (!result.updated) return false;
    if (chatBody.hidden) {
      if (result.isVisibleInActiveTab) chatLogDirty = true;
      return true;
    }
    if (!result.isVisibleInActiveTab) return true;
    const line = findRenderedChatLineById(packet.messageId);
    if (line) {
      const wasHidden = Boolean(line.hidden);
      const activeQuery = typeof chatQuery === 'string' ? chatQuery : '';
      const hasActiveQuery = activeQuery.trim().length > 0;
      const dmPartnerId =
        typeof chatChannels.getActiveDmPartnerId === 'function'
          ? chatChannels.getActiveDmPartnerId()
          : null;
      const shouldHide =
        rerenderOnActiveQuery && hasActiveQuery && typeof chatChannels.matchesMessage === 'function'
          ? !chatChannels.matchesMessage(result.entry, {
              query: activeQuery,
              dmPartnerId,
              selfId: self?.id,
            })
          : wasHidden;
      const updateLine = () => {
        populateChatLine(line, { ...result.entry, isRemoteLive: false }, makeChatCtx());
        if (line.hidden !== shouldHide) {
          line.hidden = shouldHide;
        }
      };
      preserveFocusAcrossUpdate(
        line,
        () => {
          if (shouldHide && typeof chatLogLiveRegion !== 'undefined') {
            chatLogLiveRegion.runSilentUpdate(updateLine);
          } else {
            updateLine();
          }
        },
        {
          doc: document,
          resolveTarget: () =>
            (focusUpdatedLine && !line.hidden
              ? findFocusableChatLineControl(line, document)
              : null) ??
            findAdjacentChatLineControl(chatLog, { referenceLine: line, doc: document }),
          candidates: [chatLog],
        },
      );
      if (wasHidden !== Boolean(line.hidden) && typeof updateChatEmptyState === 'function') {
        updateChatEmptyState();
      }
    }
    return true;
  }

  function applyChatEditPacket(packet) {
    let editResult = null;
    const updated = applyChatLineMutationPacket(
      packet,
      (messageId) => {
        editResult = chatChannels.editMessage(messageId, {
          text: packet.text,
          editedAt: packet.editedAt,
        });
        return editResult;
      },
      { rerenderOnActiveQuery: true, focusUpdatedLine: true },
    );
    if (editResult?.affectedReplyIds?.length) {
      refreshAffectedChatLines(editResult.affectedReplyIds);
    }
    if (editResult?.pinUpdated) {
      renderPinnedMessagesBar();
    }
    if (
      chatReplyTarget &&
      packet?.messageId === chatReplyTarget.messageId &&
      typeof packet.text === 'string'
    ) {
      chatReplyTarget.text = truncateChatSnippet(packet.text, CHAT_SNIPPET_MAX_LENGTH);
      renderChatReplyTarget();
    }
    return updated || Boolean(editResult?.pinUpdated || editResult?.affectedReplyIds?.length);
  }

  function applyChatDeletePacket(packet) {
    const existingEntry =
      typeof packet?.messageId === 'string' ? chatChannels.getMessageById(packet.messageId) : null;
    chatImageController?.handleMessageDeleted(packet?.messageId, existingEntry?.attachment?.url);
    let deleteResult = null;
    const updated = applyChatLineMutationPacket(packet, (messageId) => {
      deleteResult = chatChannels.deleteMessage(messageId, {
        deletedByHost: Boolean(packet.deletedByHost),
      });
      return deleteResult;
    });
    if (deleteResult?.affectedReplyIds?.length) {
      refreshAffectedChatLines(deleteResult.affectedReplyIds);
    }
    if (deleteResult?.pinUpdated) {
      renderPinnedMessagesBar();
    }
    if (chatReplyTarget && packet?.messageId === chatReplyTarget.messageId) {
      clearChatReplyTarget({ announce: false });
    }
    return updated || Boolean(deleteResult?.pinUpdated || deleteResult?.affectedReplyIds?.length);
  }

  function refreshVisibleChatControls() {
    if (chatBody.hidden) {
      chatLogDirty = true;
      return;
    }
    const ctx = makeChatCtx();
    for (const child of chatLog.children) {
      if (child?.dataset?.editing === 'true') continue;
      const messageId = child?.dataset?.messageId;
      if (!messageId) continue;
      const entry = chatChannels.getMessageById(messageId);
      if (entry && entry.channel === 'room' && !entry.deleted) {
        preserveFocusAcrossUpdate(
          child,
          () => {
            populateChatLine(child, { ...entry, isRemoteLive: false }, ctx);
          },
          {
            doc: document,
            resolveTarget: () =>
              findFocusableChatLineControl(child, document) ??
              findAdjacentChatLineControl(chatLog, { referenceLine: child, doc: document }),
            candidates: [chatLog],
          },
        );
      }
    }
  }

  function applyChatReactionUpdates(reactionUpdates) {
    if (!reactionUpdates || typeof reactionUpdates !== 'object') return 0;
    const batchOptions = chatBody.hidden
      ? null
      : { wasNearBottom: null, deferScroll: true, visibleUpdated: false };
    let updatedCount = 0;
    for (const [messageId, reactions] of Object.entries(reactionUpdates)) {
      if (applyChatReactionPacket({ messageId, reactions }, batchOptions)) {
        updatedCount += 1;
      }
    }
    if (batchOptions?.visibleUpdated && batchOptions.wasNearBottom) {
      scheduleChatScrollToBottom();
    }
    return updatedCount;
  }

  function makeChatCtx() {
    return {
      selfId: self?.id,
      selfName: self?.name ?? '',
      others,
      mentionNames: getMentionNames(),
      blockedPeers,
      isHost: typeof roomSettings !== 'undefined' && Boolean(roomSettings?.isHost),
      canModerate: typeof roomSettings !== 'undefined' && isModeratorInCustomRoom(),
      isMessagePinned:
        typeof chatChannels !== 'undefined' && typeof chatChannels?.isMessagePinned === 'function'
          ? (messageId) => chatChannels.isMessagePinned(messageId)
          : undefined,
      t,
      formatChatTime,
      onReply: startDirectMessage,
      onQuoteReply: typeof setChatReplyTarget === 'function' ? setChatReplyTarget : undefined,
      onJumpToMessage: typeof jumpToChatMessage === 'function' ? jumpToChatMessage : undefined,
      onTogglePin: typeof sendChatPin === 'function' ? sendChatPin : undefined,
      onReplyUnavailable: (reason, info) => reportUnavailableDm(reason, info?.name ?? ''),
      onReact: typeof sendChatReaction === 'function' ? sendChatReaction : undefined,
      onEdit: typeof sendChatEdit === 'function' ? sendChatEdit : undefined,
      onDelete: typeof sendChatDelete === 'function' ? sendChatDelete : undefined,
      renderAttachment:
        typeof renderChatAttachment === 'function' ? renderChatAttachment : undefined,
    };
  }

  function say(
    {
      messageId,
      id,
      name,
      color,
      text,
      ts,
      dm = false,
      to,
      toName,
      scope,
      reactions,
      replyTo,
      editedAt,
      deleted = false,
      deletedByHost = false,
      attachment = null,
    },
    { fromHistory = false } = {},
  ) {
    const timestamp = Number.isFinite(ts) ? ts : Date.now();
    const normalizedScope = !dm && scope === 'nearby' ? 'nearby' : 'room';
    if (!dm && normalizedScope !== 'nearby') {
      renderedChatKeys.add(chatMessageKey({ messageId, id, text, ts: timestamp }));
    }
    const isRemoteLive = Boolean(!fromHistory && !deleted && id && self && id !== self.id);
    const payload = {
      messageId,
      id,
      name,
      color,
      text: typeof text === 'string' ? text : '',
      timestamp,
      dm,
      to,
      toName,
      scope: normalizedScope,
      reactions,
      replyTo,
      editedAt,
      deleted,
      deletedByHost,
      ...(attachment ? { attachment } : {}),
      isRemoteLive,
    };
    const storeResult = chatChannels.addMessage(payload, {
      isRemoteLive,
      chatOpen: !chatBody.hidden,
      selfId: self?.id,
    });
    let messageHasSelfMention = false;
    const handleLiveFeedback = (hasSelfMention) => {
      messageHasSelfMention = Boolean(hasSelfMention);
      if (!chatBody.hidden && (dm || hasSelfMention)) {
        announcer.announcePolite(
          t(dm ? 'chat.dmReceivedAnnounce' : 'chat.mentionAnnounce', { name: name ?? '' }),
        );
      }
      if (chatAlertsEnabled && !quietMode && self?.status !== 'busy') {
        const kind = dm ? 'dm' : hasSelfMention ? 'mention' : chatBody.hidden ? 'public' : null;
        if (kind) cocoAudio.playChatAlert(kind);
      }
    };
    const activeTab = chatChannels.getActiveTab();
    const isInActiveTab = activeTab === 'all' || activeTab === storeResult.channel;
    const activeQuery = typeof chatQuery === 'string' ? chatQuery : '';
    const activeDmPartnerId =
      typeof chatChannels.getActiveDmPartnerId === 'function'
        ? chatChannels.getActiveDmPartnerId()
        : null;
    const matchesActiveSearch =
      typeof chatChannels.matchesMessage === 'function'
        ? chatChannels.matchesMessage(storeResult.entry, {
            query: activeQuery,
            dmPartnerId: activeDmPartnerId,
            selfId: self?.id,
          })
        : storeResult.isVisibleInActiveTab;
    if (isInActiveTab && !chatBody.hidden) {
      const ctx = {
        ...makeChatCtx(),
        onReplyUnavailable: (reason, info) => reportUnavailableDm(reason, info?.name ?? name),
        onFeedback: handleLiveFeedback,
      };
      const line = document.createElement('li');
      populateChatLine(line, payload, ctx);
      line.hidden = !matchesActiveSearch;

      const wasNearBottom = matchesActiveSearch
        ? chatScrollRafId !== null || isChatLogNearBottom()
        : false;
      const channelQueue = renderedChatLinesByChannel[storeResult.channel];
      let evictedVisible = false;
      const mountAndEvict = () => {
        chatLog.append(line);
        if (typeof renderedChatEntriesByLine !== 'undefined') {
          renderedChatEntriesByLine.set(line, storeResult.entry);
        }
        if (
          typeof renderedChatLinesBySeq !== 'undefined' &&
          Number.isFinite(storeResult.entry?._seq)
        ) {
          renderedChatLinesBySeq.set(storeResult.entry._seq, line);
        }
        if (typeof renderedChatLinesById !== 'undefined' && messageId) {
          renderedChatLinesById.set(messageId, line);
        }
        if (channelQueue) channelQueue.push(line);
        if (storeResult.evicted) {
          const evictedList =
            Array.isArray(storeResult.evictedEntries) && storeResult.evictedEntries.length > 0
              ? storeResult.evictedEntries
              : [null];
          for (const evictedEntry of evictedList) {
            let evictedLine = null;
            if (
              evictedEntry &&
              typeof renderedChatLinesBySeq !== 'undefined' &&
              Number.isFinite(evictedEntry._seq)
            ) {
              evictedLine = renderedChatLinesBySeq.get(evictedEntry._seq) ?? null;
            }
            if (
              !evictedLine &&
              evictedEntry?.messageId &&
              typeof renderedChatLinesById !== 'undefined'
            ) {
              evictedLine = renderedChatLinesById.get(evictedEntry.messageId) ?? null;
            }
            if (!evictedLine) {
              evictedLine = channelQueue?.shift() ?? null;
            } else if (channelQueue) {
              if (channelQueue[0] === evictedLine) {
                channelQueue.shift();
              } else {
                const idx = channelQueue.indexOf(evictedLine);
                if (idx !== -1) channelQueue.splice(idx, 1);
              }
            }
            if (!evictedLine) continue;
            if (
              evictedEntry &&
              typeof renderedChatLinesBySeq !== 'undefined' &&
              Number.isFinite(evictedEntry._seq) &&
              renderedChatLinesBySeq.get(evictedEntry._seq) === evictedLine
            ) {
              renderedChatLinesBySeq.delete(evictedEntry._seq);
            }
            if (
              evictedLine.dataset?.messageId &&
              typeof renderedChatLinesById !== 'undefined' &&
              renderedChatLinesById.get(evictedLine.dataset.messageId) === evictedLine
            ) {
              renderedChatLinesById.delete(evictedLine.dataset.messageId);
            }
            if (!evictedLine.hidden) evictedVisible = true;
            evictedLine.remove();
          }
        }
      };

      if (matchesActiveSearch) {
        if (typeof chatLogLiveRegion !== 'undefined') {
          chatLogLiveRegion.restoreNow();
        }
        mountAndEvict();
        chatEmpty.hidden = true;
        const isSelfMsg = Boolean(self && id === self.id);
        const shouldScroll = shouldAutoScrollChat({
          isNearBottom: wasNearBottom,
          isSelf: isSelfMsg,
          fromHistory,
        });
        if (shouldScroll) {
          scheduleChatScrollToBottom();
          if (scrolledUpUnreadCount > 0) resetScrolledUpUnread();
        } else if (isRemoteLive) {
          scrolledUpUnreadCount += 1;
          updateChatJumpLatest();
        }
      } else {
        if (typeof chatLogLiveRegion !== 'undefined') {
          chatLogLiveRegion.runSilentUpdate(mountAndEvict);
        } else {
          mountAndEvict();
        }
        if (evictedVisible && typeof updateChatEmptyState === 'function') {
          updateChatEmptyState();
        }
      }
    } else {
      if (isInActiveTab && chatBody.hidden) {
        chatLogDirty = true;
      }
      if (isRemoteLive) {
        const input = typeof text === 'string' ? text : '';
        const formatted = input.includes('@')
          ? tokenizeChatText(input, { mentionNames: getMentionNames() })
          : { hasSelfMention: false };
        handleLiveFeedback(formatted.hasSelfMention);
      }
    }

    if (storeResult.channel === 'dm' && typeof renderChatDmThreads === 'function') {
      renderChatDmThreads();
    }

    const bubbleTarget = resolveChatBubbleTarget({ id, selfId: self?.id, dm, fromHistory });
    if (bubbleTarget === 'remote') {
      world.showBubble(id, text, 'chat');
    } else if (bubbleTarget === 'local') {
      world.showLocalBubble(text, 'chat');
    }
    if (storeResult.unreadIncremented) {
      updateUnread();
    }
    if (isRemoteLive && document.hidden) {
      const args = {
        id,
        name: name ?? '',
        text: text ?? '',
        dm: Boolean(dm),
        hasSelfMention: messageHasSelfMention,
        quietMode: Boolean(quietMode) || self?.status === 'busy',
        status: self?.status,
        chatAlertsEnabled,
        isBlocked: Boolean(id && blockedPeers.has(id)),
      };
      if (backgroundAlerts) {
        backgroundAlerts.recordBackgroundChat(args);
      } else {
        void ensureBackgroundAlerts().then((ctrl) => ctrl?.recordBackgroundChat(args));
      }
    }
  }

  function replayChatHistory(history) {
    if (!Array.isArray(history) || !history.length) return;
    const isChatHidden = typeof chatBody !== 'undefined' ? Boolean(chatBody?.hidden) : false;
    const reactionBatch = isChatHidden
      ? null
      : { wasNearBottom: null, deferScroll: true, visibleUpdated: false };
    const pending = [];
    for (const e of history) {
      if (e.id && blockedPeers.has(e.id)) continue;
      const timestamp = Number.isFinite(e.ts) ? e.ts : Date.now();
      const dm = Boolean(e.dm);
      const scope = !dm && e.scope === 'nearby' ? 'nearby' : 'room';
      const key = chatMessageKey(e);
      if (renderedChatKeys.has(key)) {
        if (e.messageId) {
          if (e.deleted && typeof applyChatDeletePacket === 'function') {
            applyChatDeletePacket({
              messageId: e.messageId,
              deletedByHost: Boolean(e.deletedByHost),
            });
          } else {
            if (Number.isFinite(e.editedAt) && typeof applyChatEditPacket === 'function') {
              applyChatEditPacket({
                messageId: e.messageId,
                text: e.text,
                editedAt: e.editedAt,
              });
            }
            if (e.reactions && typeof applyChatReactionPacket === 'function') {
              applyChatReactionPacket(
                { messageId: e.messageId, reactions: e.reactions },
                reactionBatch,
              );
            }
          }
        }
        continue;
      }
      if (!dm && scope !== 'nearby') {
        renderedChatKeys.add(key);
        renderedChatKeys.add(
          chatMessageKey({ messageId: e.messageId, id: e.id, text: e.text, ts: timestamp }),
        );
      }
      pending.push({ ...e, timestamp, dm, to: e.to, scope, isRemoteLive: false });
    }
    if (!pending.length) {
      if (
        reactionBatch?.visibleUpdated &&
        reactionBatch.wasNearBottom &&
        typeof scheduleChatScrollToBottom === 'function'
      ) {
        scheduleChatScrollToBottom();
      }
      return;
    }

    if (typeof chatChannels !== 'undefined') {
      const { addedToActiveView } = chatChannels.addHistoryBatch(pending, { selfId: self?.id });
      if (typeof renderChatDmThreads === 'function') {
        renderChatDmThreads();
      }
      if (!addedToActiveView) {
        if (
          reactionBatch?.visibleUpdated &&
          reactionBatch.wasNearBottom &&
          typeof scheduleChatScrollToBottom === 'function'
        ) {
          scheduleChatScrollToBottom();
        }
        return;
      }
      if (isChatHidden) {
        chatLogDirty = true;
        return;
      }
      const hasActiveQuery = typeof chatQuery === 'string' && chatQuery.trim().length > 0;
      const hasActiveDmPartner =
        chatChannels.getActiveTab() === 'dm' && Boolean(chatChannels.getActiveDmPartnerId?.());
      const counts = chatChannels.getBufferCounts();
      if (
        hasActiveQuery ||
        hasActiveDmPartner ||
        (chatChannels.getActiveTab() === 'all' && (counts.dm > 0 || counts.nearby > 0))
      ) {
        renderChatLogForActiveTab();
        return;
      }
    } else if (isChatHidden) {
      chatLogDirty = true;
      return;
    }

    const frag = renderChatHistoryFragment(pending, makeChatCtx());
    const applyHistoryDom = () => {
      chatLog.append(frag);
      while (chatLog.childElementCount > 80) chatLog.firstElementChild.remove();
    };
    if (typeof chatLogLiveRegion !== 'undefined') {
      chatLogLiveRegion.runSilentUpdate(applyHistoryDom);
    } else {
      applyHistoryDom();
    }
    if (typeof rebuildRenderedChatLines === 'function') rebuildRenderedChatLines();
    chatEmpty.hidden = true;
    if (typeof scheduleChatScrollToBottom === 'function') {
      scheduleChatScrollToBottom();
    } else {
      chatLog.scrollTop = chatLog.scrollHeight;
    }
    if (scrolledUpUnreadCount > 0) resetScrolledUpUnread();
  }

  const MAX_OFFLINE_CHAT_OUTBOX = 5;
  const OFFLINE_CHAT_FLUSH_INTERVAL_MS = 480;
  let offlineChatOutbox = null;
  let pendingOutboxEnqueues = [];
  let pendingOutboxReconnect = null;

  const ensureOfflineChatOutbox = createDeferredLoader(
    () =>
      Promise.all([import('./offline-chat-outbox.css'), import('./offline-chat-outbox.js')]).then(
        ([, { createOfflineChatOutboxController }]) => {
          if (!offlineChatOutbox) {
            offlineChatOutbox = createOfflineChatOutboxController({
              outboxEl: chatOutboxBar,
              chatInput,
              getSocket: () => socket,
              isSocketOpen: () => socket?.readyState === WebSocket.OPEN,
              sendPayload: (payload) => {
                socket.send(JSON.stringify(payload));
              },
              getOthers: () => others,
              getBlockedPeers: () => blockedPeers,
              getActiveRoomId: () => getActiveRoomId(),
              formatRoomName,
              getLastMessageTime: () => lastMessage,
              setLastMessageTime: (ts) => {
                lastMessage = ts;
              },
              t,
              showChatStatus,
              announcer,
              onSent: () => {
                completeOnboardingStep('communicate');
              },
              maxOutbox: MAX_OFFLINE_CHAT_OUTBOX,
              flushIntervalMs: OFFLINE_CHAT_FLUSH_INTERVAL_MS,
            });
          }
          if (pendingOutboxEnqueues.length > 0) {
            const buffered = pendingOutboxEnqueues;
            pendingOutboxEnqueues = [];
            for (const entry of buffered) {
              offlineChatOutbox.enqueue(entry);
            }
          }
          if (pendingOutboxReconnect) {
            const reconnectOpts = pendingOutboxReconnect;
            pendingOutboxReconnect = null;
            offlineChatOutbox.handleReconnect(reconnectOpts);
          }
          return offlineChatOutbox;
        },
      ),
    {
      fallback: null,
      triggers: () => [chatSubmit].filter(Boolean),
      logLabel: 'offline chat outbox',
    },
  );

  function enqueueOfflineChatEntry(entry) {
    if (offlineChatOutbox) {
      return offlineChatOutbox.enqueue(entry);
    }
    if (pendingOutboxEnqueues.length >= MAX_OFFLINE_CHAT_OUTBOX) {
      return { queued: false, count: pendingOutboxEnqueues.length };
    }
    pendingOutboxEnqueues.push(entry);
    void ensureOfflineChatOutbox();
    return { queued: true, count: pendingOutboxEnqueues.length };
  }

  function stopOfflineChatFlush() {
    offlineChatOutbox?.stopFlush();
  }

  function clearOfflineChatOutbox() {
    pendingOutboxEnqueues = [];
    pendingOutboxReconnect = null;
    offlineChatOutbox?.clear();
  }

  function setChatEnabled(enabled) {
    const online = Boolean(enabled);
    const labelKey = online ? 'chat.sendAria' : 'chat.queueOfflineAria';
    const label = t(labelKey);
    chatSubmit.disabled = false;
    chatSubmit.dataset.i18nAriaLabel = labelKey;
    chatSubmit.dataset.i18nTitle = labelKey;
    chatSubmit.setAttribute('aria-label', label);
    chatSubmit.title = label;
    if (online) {
      delete chatSubmit.dataset.offline;
    } else {
      chatSubmit.dataset.offline = 'true';
    }
  }

  function syncSettingsRespawnDisabled() {
    if (!settingsRespawnButton) return;
    setElementDisabled(settingsRespawnButton, !respawnEnabled, {
      doc: document,
      candidates: [
        controlsHelpToggle,
        onboardingReplayToggle,
        navPadToggle,
        shortcutsButton,
        settingsTabGeneral,
        audioSettingsSummary,
      ],
      fallback: focusWorld,
    });
  }

  function setRespawnEnabled(enabled) {
    respawnEnabled = Boolean(enabled);
    syncSettingsRespawnDisabled();
  }

  let connectionBannerSession = null;
  let pendingConnectionBannerOp = null;
  const ensureConnectionBanner = createDeferredLoader(
    () =>
      Promise.all([
        import('./hud-connection-banner.css'),
        import('./hud-connection-banner.js'),
      ]).then(([, { createHudConnectionBannerSession }]) => {
        if (!connectionBannerSession) {
          connectionBannerSession = createHudConnectionBannerSession({
            hudStack,
            doc: document,
            t,
            getLocale,
            applyStaticLocale,
            focusFallback: () => {
              if (hudTitle && !hud.hidden) {
                hudTitle.focus({ preventScroll: true });
              } else {
                focusWorld();
              }
            },
            announcer,
            canAct: () => Boolean(self && sessionName),
            onJoinMainPlaza() {
              reconnect.cancel();
              disconnectSocket(false);
              resumeToken = null;
              setRequestedRoomOnJoin(DEFAULT_ROOM_ID);
              setActiveRoomId(DEFAULT_ROOM_ID);
              syncRoomUrl(DEFAULT_ROOM_ID);
              connectRoom(sessionName, { isReconnect: false, isRoomSwitch: true });
            },
            onRetryKicked() {
              connectRoom(sessionName, { isReconnect: true });
            },
            onRetryNow() {
              reconnect.retryNow();
            },
            onReturnArrival() {
              returnToLanding('status.connectionLost');
            },
          });
        }
        return connectionBannerSession;
      }),
    { fallback: null, logLabel: 'connection banner' },
  );

  function dispatchConnectionBannerOp(op) {
    if (connectionBannerSession) {
      pendingConnectionBannerOp = null;
      op.run(connectionBannerSession);
      return;
    }
    pendingConnectionBannerOp = op;
    void ensureConnectionBanner().then((ctrl) => {
      if (!ctrl || pendingConnectionBannerOp !== op) return;
      pendingConnectionBannerOp = null;
      op.run(ctrl);
    });
  }

  const connectionBannerController = {
    hideIfState(state) {
      if (pendingConnectionBannerOp?.state === state) {
        pendingConnectionBannerOp = null;
      }
      return connectionBannerSession?.hideIfState(state) ?? false;
    },
    getPayload: () =>
      connectionBannerSession?.getPayload() ?? pendingConnectionBannerOp?.payload ?? null,
    isHidden: () =>
      connectionBannerSession
        ? connectionBannerSession.isHidden()
        : pendingConnectionBannerOp === null,
  };

  const JOIN_ERROR_KEYS = {
    invalid_name: 'status.invalidName',
    ip_connection_limit: 'status.ipConnectionLimit',
    join_rate_limited: 'status.joinRateLimited',
    room_full: 'status.roomFull',
    room_locked: 'status.roomLocked',
    kicked_by_host: 'status.kickedByHost',
    banned_by_host: 'status.bannedByHost',
    passcode_required: 'status.passcodeRequired',
    invalid_passcode: 'status.invalidPasscode',
    district_full: 'status.districtFull',
  };

  function resolveErrorKey(code, fallbackKey) {
    return typeof code === 'string' && Object.hasOwn(JOIN_ERROR_KEYS, code)
      ? JOIN_ERROR_KEYS[code]
      : fallbackKey;
  }

  function renderConnectionBanner() {
    connectionBannerSession?.renderLocale();
  }

  function hideConnectionBanner() {
    pendingConnectionBannerOp = null;
    connectionBannerSession?.hide();
  }

  function showConnectionBanner(state, msgSpec = {}, options = {}) {
    dispatchConnectionBannerOp({
      state,
      payload: { state, ...msgSpec },
      run: (ctrl) => ctrl.show(state, msgSpec, options),
    });
  }

  function showKickedBanner(retryAfterMs = 0) {
    dispatchConnectionBannerOp({
      state: 'kicked',
      payload: { state: 'kicked' },
      run: (ctrl) => ctrl.showKicked(retryAfterMs),
    });
  }

  function suspendForHostRemoval() {
    reconnect.cancel();
    rttProbe.stop({ reset: true });
    setChatEnabled(false);
    setRespawnEnabled(false);
    setEmotesEnabled(false);
  }

  function handleKickedByHost(retryAfterMs = 0) {
    suspendForHostRemoval();
    showKickedBanner(retryAfterMs);
  }

  function handleBannedByHost() {
    suspendForHostRemoval();
    dispatchConnectionBannerOp({
      state: 'kicked',
      payload: { state: 'kicked' },
      run: (ctrl) => ctrl.showBanned(),
    });
  }

  function setKickedEntryStatus(retryAfterMs = 0) {
    const normalizedMs =
      typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs)
        ? Math.max(0, retryAfterMs)
        : 0;
    if (normalizedMs <= 0) return;
    entryStatus.textContent = t('connection.kickedCooldown', {
      time: formatCooldownClock(Math.ceil(normalizedMs / 1_000)),
    });
  }

  const SIGNAL_TIER_KEYS = {
    good: 'connection.signalGood',
    fair: 'connection.signalFair',
    poor: 'connection.signalPoor',
  };

  let latestRttSample = { rttMs: null, quality: null };

  function renderConnectionQuality() {
    if (!connectionQuality) return;
    const { rttMs, quality } = latestRttSample;
    if (rttMs === null || !quality || !self) {
      connectionQuality.hidden = true;
      if (connectionPoorBadge) connectionPoorBadge.hidden = true;
      return;
    }
    const tierLabel = t(SIGNAL_TIER_KEYS[quality] ?? SIGNAL_TIER_KEYS.good);
    const badgeAria = t('connection.signalBadgeAria', { tier: tierLabel, rtt: rttMs });
    connectionQuality.dataset.quality = quality;
    connectionQuality.setAttribute('aria-label', badgeAria);
    connectionQuality.title = badgeAria;
    if (connectionQualityTier) connectionQualityTier.textContent = tierLabel;
    if (connectionQualityRtt) connectionQualityRtt.textContent = `${rttMs} ms`;
    connectionQuality.hidden = false;
    if (connectionPoorBadge) {
      connectionPoorBadge.hidden = quality !== 'poor';
      connectionPoorBadge.title = quality === 'poor' ? badgeAria : '';
    }
  }

  const CONNECTION_CHECK_TIMEOUT_MS = 4_000;
  let pendingConnectionCheck = null;

  function settlePendingConnectionCheck(result) {
    if (!pendingConnectionCheck) return;
    const pending = pendingConnectionCheck;
    pendingConnectionCheck = null;
    clearTimeout(pending.timer);
    pending.resolve(result);
  }

  function runConnectionCheck() {
    if (socket?.readyState !== WebSocket.OPEN) {
      return Promise.resolve({ status: 'offline', rttMs: null, quality: null });
    }
    if (pendingConnectionCheck) {
      return pendingConnectionCheck.promise;
    }
    let resolveFn;
    const promise = new Promise((resolve) => {
      resolveFn = resolve;
    });
    const timer = setTimeout(() => {
      settlePendingConnectionCheck({ status: 'timeout', rttMs: null, quality: null });
    }, CONNECTION_CHECK_TIMEOUT_MS);
    pendingConnectionCheck = { promise, resolve: resolveFn, timer };
    rttProbe.probeOnce();
    return promise;
  }

  const rttProbe = createRttProbe({
    sendPing(ts) {
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'ping', ts }));
      }
    },
    onSample({ rttMs, rawRttMs, quality }) {
      latestRttSample = { rttMs, quality };
      renderConnectionQuality();
      if (rttMs !== null) {
        settlePendingConnectionCheck({ status: 'ok', rttMs, rawRttMs, quality });
      } else {
        settlePendingConnectionCheck({ status: 'offline', rttMs: null, quality: null });
      }
      if (
        controlsHelpModal.isOpen() &&
        controlsHelpModal.getInstance()?.getActiveTab?.() === 'diagnostics'
      ) {
        controlsHelpModal.getInstance()?.refreshDiagnostics?.();
      }
    },
  });

  function handleVoiceBackpressure({ degraded } = {}) {
    if (degraded) {
      if (!self || socket?.readyState !== WebSocket.OPEN) return;
      showConnectionBanner('degraded', { key: 'connection.voiceDegraded' }, { showActions: false });
    } else {
      connectionBannerController.hideIfState('degraded');
    }
  }

  function resetSessionState({ preserveCameraMode = false } = {}) {
    closeVisitorCard({ restoreFocus: false, announce: false });
    clearCustomStatusDebounce();
    clearStatusExpiryTimers();
    others.clear();
    invalidateMentionNamesCache();
    cancelClickToMove({ clearHover: true });
    lastGroundClick = null;
    wayfinding?.reset();
    world.clear(preserveCameraMode ? { preserveCameraMode: true } : undefined);
    riding = null;
    sitting = false;
    actionCandidates = [];
    manualSelectionId = null;
    manualSelectionOrigin = null;
    lastRideMoveHintAt = -Infinity;
    lastMarkerCx = '';
    lastMarkerCy = '';
    lookController.reset();
    dirty = false;
    positionDirty = false;
    lastMove = 0;
    place = undefined;
    setPrompt(null);
    localVoiceSpeaking = false;
    hasAudibleRemoteSpeakers = false;
    meetingSessionGeneration += 1;
    meetingBuffer.clear();
    privateZoneHud.reset();
    activeSpeakerHud.reset();
    liveCaptions?.hud.reset();
    liveCaptions?.capture.stop();
    syncMusicDucking();
    setTransitEta('');
    setPadRun(false);
    setTouchMode('joystick', { persist: false });
    setNavPadOpen(false);
  }

  function resetChatAndRosterState({
    stopTypingBeforeClearTarget = true,
    clearWaypoint = false,
    clearOfflineOutbox = false,
  } = {}) {
    rosterUi?.reset();
    if (stopTypingBeforeClearTarget) {
      stopLocalTyping({ send: false });
      chatChannels.reset();
      clearChatSearch();
      chatTabsController.setActiveTab('all', { focus: false, notify: false });
      renderChatDmThreads();
      clearChatTarget();
    } else {
      clearChatTarget();
      chatChannels.reset();
      clearChatSearch();
      chatTabsController.setActiveTab('all', { focus: false, notify: false });
      renderChatDmThreads();
    }
    renderedChatKeys.clear();
    chatImageController?.reset();
    if (clearOfflineOutbox) {
      clearOfflineChatOutbox();
    }
    clearChatStatus();
    cancelScheduledChatScroll();
    chatLogDirty = false;
    chatLogLiveRegion.runSilentUpdate(() => {
      chatLog.replaceChildren();
    });
    clearRenderedChatLines();
    clearChatReplyTarget({ announce: false });
    pinnedBarExpanded = false;
    renderPinnedMessagesBar();
    updateChatEmptyState();
    renderChatTarget();
    resetUnread();
    resetScrolledUpUnread();
    closeMentionPopover();
    setEmojiPopoverOpen(false);
    if (!stopTypingBeforeClearTarget) {
      stopLocalTyping({ send: false });
    }
    clearAllRemoteTyping();
    if (clearWaypoint) {
      districtMap?.clearWaypoint();
    }
  }

  function arrive(packet, options = false) {
    const isReconnect = typeof options === 'boolean' ? options : Boolean(options?.isReconnect);
    const isRoomSwitch = typeof options === 'object' && Boolean(options?.isRoomSwitch);
    presenceAlertQueue.reset();
    stopOccupancyPolling();
    resumeToken = packet.resumeToken ?? null;
    roomSettings = normalizeRoomSettings(packet.roomSettings);
    const arrivalPasscodeField = get('room-passcode-field');
    const arrivalPasscodeInput = get('room-passcode-input');
    const arrivalPasscodeError = get('room-passcode-error');
    if (arrivalPasscodeField) {
      arrivalPasscodeField.hidden = true;
      delete arrivalPasscodeField.dataset.required;
    }
    if (arrivalPasscodeInput) arrivalPasscodeInput.value = '';
    if (arrivalPasscodeInput && arrivalPasscodeError) {
      setFieldErrorState({
        input: arrivalPasscodeInput,
        errorEl: arrivalPasscodeError,
        message: null,
        announcer,
      });
    }
    const previousRoomId = getActiveRoomId();
    const assignedRoomId =
      typeof packet.roomId === 'string' && packet.roomId ? packet.roomId : previousRoomId;
    const roomChanged = Boolean(
      previousRoomId && assignedRoomId && previousRoomId !== assignedRoomId,
    );
    const autoOverflowed =
      !isReconnect &&
      getRequestedRoomOnJoin() !== assignedRoomId &&
      isOverflowRoomId(assignedRoomId);
    setActiveRoomId(assignedRoomId);
    if (!isReconnect) {
      recordRoomVisit?.(assignedRoomId);
    }
    roomTopicNotice.sync({
      roomId: assignedRoomId,
      topic: roomSettings.topic,
      resetDismissed: !isReconnect || isRoomSwitch,
    });
    syncRoomModerationUI();
    if (isRoomMicsLockedForSelf()) {
      stopLocalMicForHostLock();
    }
    syncRoomUrl(assignedRoomId);
    setChatEnabled(true);
    setRespawnEnabled(true);
    setEmotesEnabled(true);
    const preservedQuietMode = isRoomSwitch ? quietMode : false;
    const preservedMicActive = isRoomSwitch && micState === 'on' && !isRoomMicsLockedForSelf();
    const preservedStatus = isRoomSwitch ? normalizePresenceStatus(self?.status) : 'active';
    const preservedStatusText = isRoomSwitch ? normalizeCustomStatusText(self?.statusText) : '';
    const preservedStatusEmoji = isRoomSwitch ? normalizeCustomStatusEmoji(self?.statusEmoji) : '';
    const preservedStatusExpiresAt = isRoomSwitch
      ? normalizeStatusExpiresAt(self?.statusExpiresAt)
      : null;
    const isFreshArrival = !isReconnect && !isRoomSwitch;
    const savedSessionPrefs = isFreshArrival ? loadSessionPreferences(getLocalStorage()) : null;
    const targetTouchMode =
      isRoomSwitch || isReconnect ? navInput.touchMode : savedSessionPrefs.touchMode;
    if (isReconnect || isRoomSwitch) {
      resetSessionState({ preserveCameraMode: true });
      if (
        isReconnect &&
        (micMessageKey === 'voice.pausedReconnecting' ||
          micMessageKey === 'voice.unavailableReconnecting')
      ) {
        showMic('off', '', null);
      }
    } else {
      const savedCamera = loadCameraSettings(getLocalStorage());
      world.setCameraPreferences?.({
        cameraMode: savedCamera.cameraMode,
        zoomDistance: savedCamera.zoomDistance,
      });
      setPadRun(false);
      setTouchMode('joystick', { persist: false });
      setNavPadOpen(false);
    }
    if (isRoomSwitch) {
      clearDeferredOnboarding();
      resetChatAndRosterState({
        stopTypingBeforeClearTarget: false,
        clearWaypoint: true,
        clearOfflineOutbox: true,
      });
    }
    if (isRoomSwitch || roomChanged) {
      dismissToastsByScope('room', { restoreFocus: false });
    }
    self = {
      ...packet.self,
      status: isRoomSwitch ? preservedStatus : normalizePresenceStatus(packet.self?.status),
      afk: isRoomSwitch ? false : Boolean(packet.self?.afk),
      statusText: isRoomSwitch
        ? preservedStatusText
        : normalizeCustomStatusText(packet.self?.statusText),
      statusEmoji: isRoomSwitch
        ? preservedStatusEmoji
        : normalizeCustomStatusEmoji(packet.self?.statusEmoji),
      statusExpiresAt: isRoomSwitch
        ? preservedStatusExpiresAt
        : normalizeStatusExpiresAt(packet.self?.statusExpiresAt),
      sitting: Boolean(packet.self?.sitting),
      handRaised: Boolean(packet.self?.handRaised),
      handRaisedAt: normalizeHandRaisedAt(packet.self?.handRaised, packet.self?.handRaisedAt),
    };
    invalidateMentionNamesCache();
    sitting = self.sitting;
    blockedPeers.clear();
    if (!isRoomSwitch) {
      quietMode = Boolean(self.quietMode);
    } else {
      quietMode = preservedQuietMode;
      self.quietMode = preservedQuietMode;
      if (preservedMicActive) self.mic = true;
    }
    if (isFreshArrival && savedSessionPrefs) {
      quietMode = savedSessionPrefs.quietMode;
      self.quietMode = savedSessionPrefs.quietMode;
      self.status = savedSessionPrefs.status;
      self.afk = false;
      self.statusText = savedSessionPrefs.statusText;
      self.statusEmoji = savedSessionPrefs.statusEmoji;
      self.statusExpiresAt = savedSessionPrefs.statusExpiresAt;
    }
    if (targetTouchMode === 'pad') {
      setTouchMode('pad', { persist: false });
    }
    if (Array.isArray(packet.blockedIds)) {
      for (const blockedId of packet.blockedIds) {
        if (typeof blockedId === 'string' && blockedId && blockedId !== self.id) {
          blockedPeers.add(blockedId);
        }
      }
    }
    if (isFreshArrival && savedSessionPrefs && socket?.readyState === WebSocket.OPEN) {
      if (quietMode) {
        socket.send(JSON.stringify({ type: 'quiet_mode', enabled: true }));
      }
      if (self.status !== 'active' || self.statusText || self.statusEmoji) {
        socket.send(
          JSON.stringify({
            type: 'status',
            status: self.status,
            afk: false,
            statusText: self.statusText,
            statusEmoji: self.statusEmoji,
            statusExpiresAt: self.statusExpiresAt,
          }),
        );
      }
    }
    if (isRoomSwitch && socket?.readyState === WebSocket.OPEN) {
      if (quietMode) socket.send(JSON.stringify({ type: 'quiet_mode', enabled: true }));
      if (preservedMicActive) socket.send(JSON.stringify({ type: 'mic', enabled: true }));
      if (preservedStatus !== 'active') {
        socket.send(
          JSON.stringify({
            type: 'status',
            status: preservedStatus,
            afk: false,
            statusExpiresAt: preservedStatusExpiresAt,
          }),
        );
      }
      if (preservedStatusText || preservedStatusEmoji || preservedStatusExpiresAt !== null) {
        socket.send(
          JSON.stringify({
            type: 'status',
            statusText: preservedStatusText,
            statusEmoji: preservedStatusEmoji,
            statusExpiresAt: preservedStatusExpiresAt,
          }),
        );
      }
    }
    getVoice()?.setQuietMode?.(quietMode);
    getVoice()?.setBlockedPeers?.(blockedPeers);
    world.setLocalPlayer(self);
    world.setSitting(sitting);
    world.setLocalPresence(self);
    world.setLocalQuietMode?.(quietMode);
    world.setLocalHandRaised?.(self.handRaised);
    world.setLocalHost?.(isPlayerRoomHost(self.id));
    world.setLocalCoHost?.(isPlayerRoomCoHost(self.id));
    const welcomeMeetingSlides =
      packet.meetingSlides && typeof packet.meetingSlides === 'object' ? packet.meetingSlides : {};
    const welcomeMeetingDecks =
      packet.meetingDecks && typeof packet.meetingDecks === 'object' ? packet.meetingDecks : {};
    if (typeof world.setMeetingDecks === 'function') {
      world.setMeetingDecks(welcomeMeetingDecks, welcomeMeetingSlides);
    } else {
      world.setMeetingSlides?.(welcomeMeetingSlides);
    }
    if (Array.isArray(packet.iceServers)) {
      meetingIceServers = packet.iceServers;
    }
    const welcomeMeetingSnapshot = {
      meetingSlides: welcomeMeetingSlides,
      meetingDecks: welcomeMeetingDecks,
      meetingPresenters: packet.meetingPresenters,
      meetingZoneLocks: packet.meetingZoneLocks,
      meetingPolls: packet.meetingPolls,
      meetingTimers: packet.meetingTimers,
      meetingNotes: packet.meetingNotes,
      meetingWhiteboards: packet.meetingWhiteboards,
      meetingScreens: packet.meetingScreens,
      serverNow: packet.serverNow,
      receivedAt: Date.now(),
    };
    if (meetingRuntime) {
      meetingRuntime.hydrateWelcomeSnapshot(welcomeMeetingSnapshot);
    } else {
      meetingBuffer.setWelcomeSnapshot(welcomeMeetingSnapshot, welcomeMeetingSnapshot.receivedAt);
    }
    updateQuietModeUI();
    updateStatusPickerUI();
    scheduleStatusExpiryTimer();
    updateRaiseHandUI();
    afkTracker.start();
    updateCameraUI();
    updatePhotoUI();
    if (photoMode) {
      world.setPhotoFov?.(photoZoomFov);
    }
    syncVoiceRangeHalo();
    for (const player of packet.players) {
      const normalizedPlayer = {
        ...player,
        camera: Boolean(player.camera),
        statusText: normalizeCustomStatusText(player.statusText),
        statusEmoji: normalizeCustomStatusEmoji(player.statusEmoji),
        statusExpiresAt: normalizeStatusExpiresAt(player.statusExpiresAt),
        sitting: Boolean(player.sitting),
        handRaised: Boolean(player.handRaised),
        handRaisedAt: normalizeHandRaisedAt(player.handRaised, player.handRaisedAt),
      };
      others.set(normalizedPlayer.id, normalizedPlayer);
      world.add(normalizedPlayer);
      world.setQuietMode?.(normalizedPlayer.id, Boolean(normalizedPlayer.quietMode));
      world.setHandRaised?.(normalizedPlayer.id, Boolean(normalizedPlayer.handRaised));
      world.setHost?.(normalizedPlayer.id, isPlayerRoomHost(normalizedPlayer.id));
      world.setCoHost?.(normalizedPlayer.id, isPlayerRoomCoHost(normalizedPlayer.id));
      if (blockedPeers.has(normalizedPlayer.id)) {
        world.setVoice(normalizedPlayer.id, {
          mic: Boolean(normalizedPlayer.mic),
          speaking: false,
          muted: true,
        });
      }
    }
    invalidateMentionNamesCache();
    if (
      isReconnect &&
      chatTarget &&
      (!others.has(chatTarget.id) || blockedPeers.has(chatTarget.id))
    ) {
      clearChatTarget({ announce: true });
    }
    replayChatHistory(packet.history);
    chatChannels.setPinnedMessages(packet.pinnedMessages ?? []);
    if (!isReconnect || isRoomSwitch || roomChanged) {
      pinnedBarExpanded = false;
    }
    renderPinnedMessagesBar();
    lookController.syncPitch();
    updatePresence({ refreshExisting: isReconnect });
    updatePlace();
    districtMap?.syncProgress();
    if (isRoomSwitch) {
      updateHudRoomBadge();
      world.setYaw(self.angle);
      hideConnectionBanner();
      overlayManager.close('room-switcher', { reason: 'programmatic' });
      hudRoomController?.handleRoomSwitched({ roomId: getActiveRoomId(), autoOverflowed });
    } else if (!isReconnect) {
      updateHudRoomBadge();
      world.setYaw(self.angle);
      if (getPendingInvite()) {
        clearPendingInvite();
        updateInvitePreview();
        try {
          window.history.replaceState(null, '', stripInviteParams(window.location.href));
        } catch {
          // Ignore history errors in restricted browsing contexts.
        }
      }
      if (autoOverflowed) {
        showToast(
          t('toast.overflowJoinedTitle', { room: formatRoomName(getActiveRoomId()) }),
          t('toast.overflowJoinedDetail'),
        );
      }
      setChatOpen(!coarsePointer.matches);
      settingsPanelDisplay?.querySelector('.settings-graphics')?.append(motionButton);
      arrival.hidden = true;
      arrivalBackgroundInert.setActive(false);
      hud.hidden = false;
      document.body.classList.add('in-world');
      window.scrollTo(0, 0);
      updateAudioButton();
      hideConnectionBanner();
      const onboardingDone = readStorage(ONBOARDING_STORAGE_KEY) === '1';
      if (onboardingDone) {
        clearDeferredOnboarding();
        soloBannerController.show({ hasOthers: others.size > 0, isReconnect: false });
      } else {
        soloBannerController.reset();
        if (privateZoneHud.getActiveZone()) {
          onboardingDeferredInMeetingZone = true;
        } else {
          onboardingDeferredInMeetingZone = false;
          showArrivalOnboardingChecklist();
        }
      }
      hudTitle.focus({ preventScroll: true });
      const savedJoinMuted = getSavedJoinMuted();
      if (!savedJoinMuted) {
        requestMicToggle();
      }
      if (!getArrivalJoinCameraOff() && !isRoomCamerasLockedForSelf()) {
        void ensureWebcamRuntime().then((rt) => rt.rtc.enable());
      }
    } else {
      updateHudRoomBadge();
      showConnectionBanner(
        'reconnected',
        { key: packet.resumed ? 'connection.reconnectedResumed' : 'connection.reconnected' },
        { showActions: false, autoDismissMs: 4500 },
      );
    }
    if (pendingVoiceLoadError && !getVoice() && !getVoiceInitPromise()) {
      const retryVoice = pendingVoiceLoadError;
      pendingVoiceLoadError = null;
      showVoiceLoadErrorToast(retryVoice);
    }
    updateCameraButton();
    syncWebcamProximity();
    rttProbe.start({ reset: true });
    // Warm the deferred connection banner while the server is reachable so an unexpected
    // disconnect or server stop can render it immediately without a network fetch.
    if (!connectionBannerSession) {
      void ensureConnectionBanner();
    }
    if (isReconnect) {
      if (offlineChatOutbox) {
        offlineChatOutbox.handleReconnect({
          previousRoomId,
          assignedRoomId,
          others,
          blockedPeers,
        });
      } else if (pendingOutboxEnqueues.length > 0) {
        pendingOutboxReconnect = {
          previousRoomId,
          assignedRoomId,
          others,
          blockedPeers,
        };
        void ensureOfflineChatOutbox();
      }
    }
  }

  function showVoiceLoadErrorToast(onRetry) {
    showHudDeferredLoadError('voice', () => {
      if (typeof onRetry === 'function') {
        onRetry();
      } else {
        void initVoiceForConnection(socket, { trigger: micButton });
      }
    });
  }

  function showMic(state, message = '', messageKey = null) {
    const prevState = micState;
    micState = state;
    micMessage = message;
    micMessageKey = messageKey;
    if ((state === 'on' || state === 'standby') && prevState !== state && self) {
      completeOnboardingStep('communicate');
    }
    if (state === 'on' && mutedSpeechToastActive) {
      dismissStatusToast();
    }
    syncVoiceRangeHalo();
    renderMicStatus();
    syncToggleButton(micButton, {
      pressed: state === 'on',
      state,
      label: t('hud.mic'),
      labelEl: micLabel,
      ariaLabel: null,
      describedBy: micStatus.textContent ? 'mic-status' : null,
    });
    if (self) {
      applyVoiceState(self.id, state === 'on', self.speaking);
    }
    syncTouchPttUI();
    if (state === 'on' || state === 'standby') {
      const activeVoice = getVoice();
      if (activeVoice && getSavedMicDeviceId() && !activeVoice.inputDeviceId) {
        setSavedMicDeviceId('');
        writeStorage(AUDIO_STORAGE_KEYS.micDeviceId, '');
      }
      void refreshAudioDevices();
    }
  }

  function disconnectSocket(sendLeave = false) {
    hudRoomController?.cancelPendingSwitch({ notifyFailure: false });
    stopOfflineChatFlush();
    rttProbe.stop({ reset: true });
    const current = socket;
    socket = undefined;
    closeRoomSocketGracefully(current, sendLeave);
  }

  const reconnect = createReconnectController({
    onAttempt() {
      if (!self || !sessionName) return;
      connectRoom(sessionName, { isReconnect: true });
    },
    onStateChange({ state, attempt, maxAttempts, delayMs, errorKey }) {
      if (state !== 'idle') rttProbe.stop({ reset: true });
      setChatEnabled(state === 'idle');
      setRespawnEnabled(state === 'idle');
      setEmotesEnabled(state === 'idle');
      if (state === 'waiting') {
        const seconds = Math.max(1, Math.ceil((delayMs ?? 0) / 1_000));
        showConnectionBanner(
          'reconnecting',
          { key: 'connection.waiting', vars: { attempt: attempt + 1, maxAttempts, seconds } },
          { showActions: true, retryDisabled: false, countdownSeconds: seconds },
        );
      } else if (state === 'connecting') {
        showConnectionBanner(
          'reconnecting',
          { key: 'connection.connecting', vars: { attempt, maxAttempts } },
          { showActions: true, retryDisabled: true },
        );
      } else if (state === 'offline') {
        showConnectionBanner(
          'offline',
          { key: 'connection.offline' },
          { showActions: true, retryDisabled: false },
        );
      } else if (state === 'error') {
        showConnectionBanner(
          'offline',
          { key: errorKey || 'connection.error' },
          { showActions: true, retryDisabled: false },
        );
      }
    },
  });

  function returnToLanding(statusKey, { errorCode = null } = {}) {
    photoMoveEnabled = false;
    roomSettings = { ...DEFAULT_ROOM_SETTINGS };
    roomTopicNotice.reset();
    resetRoomModerationUI();
    overlayManager.close('photo-tools', { reason: 'programmatic', restoreFocus: false });
    photoToolsOpen = false;
    document.body.classList.remove('photo-mode-move');
    setPhotoMode(false, { reason: 'programmatic', announce: false });
    overlayManager.closeAll({ reason: 'programmatic', restoreFocus: false });
    afkTracker.stop();
    districtMap?.clearWaypoint();
    reconnect.cancel();
    rttProbe.stop({ reset: true });
    hideConnectionBanner();
    clearOfflineChatOutbox();
    clearInput();
    releaseLook();
    disconnectSocket(false);
    hudRoomController?.clearError();
    hudRoomController?.clearInput();
    setPadRun(false);
    setTouchMode('joystick', { persist: false });
    resumeToken = null;
    setChatEnabled(true);
    setRespawnEnabled(true);
    cocoAudio.suspend();
    pendingVoiceLoadError = null;
    webcamRuntime?.reset({ notifyServer: false });
    stopArrivalCameraPreview({ clearError: true });
    resetArrivalJoinCameraOff();
    clearVoice();
    clearSpeakerTest();
    if (arrivalAudioCheck) {
      arrivalAudioCheck.open = false;
    }
    setMicTestState('off');
    setMicTestMessage('');
    setMicTestMessageKey(null);
    setSpeakerStatusKey(null);
    renderMicLevel(0, { force: true });
    renderMicTestUI({ announce: false });
    renderSpeakerStatus({ announce: false });
    renderArrivalJoinMuteUI();
    syncVolumeControls();
    quietMode = false;
    blockedPeers.clear();
    micMessage = '';
    micMessageKey = null;
    updateVoiceButton();
    updateQuietModeUI();
    renderMicStatus();
    sessionName = '';
    self = undefined;
    invalidateMentionNamesCache();
    resetSessionState();
    eventCooldowns.clear();
    presenceAlertQueue.reset();
    dismissAllToasts({ restoreFocus: false });
    clearTimeout(rosterRefreshTimer);
    rosterRefreshTimer = null;
    lastRosterRefresh = 0;
    rosterAreasDirty = false;
    rosterPresenceDirty = false;
    rosterRefreshExistingDirty = false;
    clearTimeout(selfEmoteTimer);
    activeSelfEmote = null;
    clearEmoteCooldown();
    emoteFeedbackToastActive = false;
    lastEmoteFeedbackReason = null;
    lastEmoteFeedbackAt = -Infinity;
    setEmotesEnabled(true);
    updateRaiseHandUI();
    soloBannerController.reset();
    onboardingChecklist?.hide();
    clearDeferredOnboarding();
    onboardingBodyScrollObserver?.sync();
    if (rosterSoloEmpty) rosterSoloEmpty.hidden = true;
    lastMessage = -Infinity;
    lastEmote = -Infinity;
    backgroundAlerts?.reset();
    chatInputComposing = false;
    closeVisitorCard({ restoreFocus: false, announce: false });
    chatInput.value = '';
    chatScope = 'room';
    resetChatAndRosterState({ stopTypingBeforeClearTarget: true });
    districtMap?.syncVisitors();
    world.clear();
    updateCameraUI();
    updatePhotoUI();
    arrivalControls.prepend(motionButton);
    hud.hidden = true;
    arrival.hidden = false;
    arrivalBackgroundInert.setActive(true);
    document.body.classList.remove('in-world');
    entryButton.disabled = !isWorldLoaded();
    entryStatus.classList.remove('is-error');
    setEntryStatus(statusKey);
    const serverUnavailable =
      statusKey === 'status.connectionLost' || statusKey === 'status.unreachable';
    if (serverUnavailable) {
      setRoomSummary(null);
      setRoomFetchFailed(true);
      renderRoomOccupancy();
      startOccupancyPolling({ immediate: false, initialDelayMs: ROOM_POLL_RETRY_MS });
    } else {
      startOccupancyPolling();
    }
    setFieldErrorState({ input: visitorName, errorEl: visitorNameError, message: null, announcer });
    if (errorCode === 'passcode_required' || errorCode === 'invalid_passcode') {
      const passcodeField = get('room-passcode-field');
      const passcodeInput = get('room-passcode-input');
      const passcodeError = get('room-passcode-error');
      if (passcodeField) {
        passcodeField.hidden = false;
        passcodeField.dataset.required = '1';
      }
      if (passcodeInput && passcodeError) {
        setFieldErrorState({
          input: passcodeInput,
          errorEl: passcodeError,
          message: t(
            errorCode === 'invalid_passcode' ? 'room.invalidPasscode' : 'room.passcodeRequired',
          ),
          announcer,
        });
        if (!passcodeInput.dataset.boundPasscodeClear) {
          passcodeInput.dataset.boundPasscodeClear = '1';
          passcodeInput.addEventListener('input', () => {
            if (!passcodeError.hidden) {
              setFieldErrorState({
                input: passcodeInput,
                errorEl: passcodeError,
                message: null,
                announcer,
              });
            }
          });
        }
      }
      passcodeInput?.focus({ preventScroll: true });
    } else {
      visitorName.focus({ preventScroll: true });
    }
  }

  function promoteRoomSocket(connection, targetRoomId, packet) {
    const previousSocket = socket;
    socket = connection;
    resumeToken = null;
    setRequestedRoomOnJoin(targetRoomId);
    setActiveRoomId(targetRoomId);
    syncRoomUrl(targetRoomId);
    if (previousSocket && previousSocket !== connection) {
      closeRoomSocketGracefully(previousSocket, true);
    }
    bindRoomSocketEvents(connection);
    const activeVoice = getVoice();
    if (activeVoice) activeVoice.rebind(connection);
    else void initVoiceForConnection(connection);
    updateVoiceButton();
    reconnect.markConnected();
    arrive(packet, { isReconnect: false, isRoomSwitch: true });
  }

  function sendKnockDecision(knockId, decision) {
    if (!knockId || (decision !== 'admit' && decision !== 'deny')) return;
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'knock_decision', knockId, decision }));
    }
  }

  function connectRoom(
    name,
    {
      isReconnect = false,
      isRoomSwitch = false,
      earlyJoin = null,
      passcode = '',
      admissionToken = '',
    } = {},
  ) {
    const currentRoomId = getActiveRoomId();
    if (!isReconnect) {
      setRequestedRoomOnJoin(currentRoomId);
    }
    const activeLocale = getLocale();
    if (!hasLocaleData(activeLocale)) {
      void loadLocaleData(activeLocale)
        .then(() => {
          refreshHudDistrictLocale();
        })
        .catch(() => {});
    }
    if (activeLocale === 'ko' && !hasDistrictKoData()) {
      void loadDistrictKo()
        .then(() => {
          if (getLocale() === 'ko') refreshHudDistrictLocale();
        })
        .catch(() => {});
    }
    const handoff = earlyJoin ? earlyJoin.attach() : null;
    const connection = handoff ? handoff.connection : openRoomWebSocket(currentRoomId);
    const joinAlreadySent = Boolean(handoff?.joinSent);
    const bufferedEvents = handoff?.bufferedEvents ?? [];
    socket = connection;
    const activeVoice = getVoice();
    if (activeVoice) {
      activeVoice.rebind(connection);
    } else {
      void initVoiceForConnection(connection);
    }
    updateVoiceButton();

    const sendJoinPacket = () => {
      if (connection !== socket) {
        connection.close();
        return;
      }
      const payload = resumeToken
        ? { type: 'join', name, resumeToken }
        : getPendingInvite()
          ? { type: 'join', name, invite: getPendingInvite() }
          : { type: 'join', name };
      const effectivePasscode = passcode || get('room-passcode-input')?.value.trim() || '';
      const effectiveAdmissionToken = admissionToken || handoff?.admissionToken || '';
      if (!resumeToken && effectivePasscode) payload.passcode = effectivePasscode;
      if (!resumeToken && effectiveAdmissionToken) {
        payload.admissionToken = effectiveAdmissionToken;
      }
      connection.send(JSON.stringify(payload));
    };

    const openState = connection.OPEN ?? WebSocket.OPEN;
    const closedState = connection.CLOSED ?? WebSocket.CLOSED;
    if (!joinAlreadySent) {
      if (connection.readyState === openState) {
        sendJoinPacket();
      } else {
        connection.addEventListener('open', sendJoinPacket);
      }
    }

    const { handleMessage, handleClose } = bindRoomSocketEvents(connection, {
      isReconnect,
      isRoomSwitch,
    });
    for (const bufferedEvent of bufferedEvents) {
      if (connection !== socket) break;
      if (bufferedEvent.type === 'message') {
        handleMessage(bufferedEvent);
      } else if (bufferedEvent.type === 'close') {
        handleClose();
      }
    }
    if (connection === socket && connection.readyState === closedState) {
      handleClose();
    }
  }

  function bindRoomSocketEvents(connection, { isReconnect = false, isRoomSwitch = false } = {}) {
    const handleClose = () => {
      if (connection !== socket) return;
      socket = undefined;
      cancelPendingGroundClick();
      rttProbe.stop({ reset: true });
      settlePendingConnectionCheck({ status: 'offline', rttMs: null, quality: null });
      if (!self) {
        returnToLanding('status.unreachable');
        return;
      }
      getVoice()?.disconnect(t('voice.pausedReconnecting'), 'voice.pausedReconnecting');
      reconnect.handleDisconnect();
    };

    const handleMessage = (event) => {
      if (connection !== socket) return;
      if (event.data instanceof ArrayBuffer) {
        const currentVoice = getVoice();
        if (currentVoice) {
          currentVoice.receive(event.data);
        } else {
          const data = event.data;
          void getVoiceInitPromise()?.then((readyVoice) => {
            if (connection === socket) readyVoice?.receive(data);
          });
        }
        return;
      }
      const packet = JSON.parse(event.data);
      switch (packet.type) {
        case 'pong':
          rttProbe.handlePong(packet.ts);
          break;
        case 'welcome': {
          const reconnecting = !isRoomSwitch && (isReconnect || Boolean(self));
          reconnect.markConnected();
          arrive(packet, isRoomSwitch ? { isReconnect: false, isRoomSwitch: true } : reconnecting);
          break;
        }
        case 'error':
          socket = undefined;
          connection.close();
          if (packet.code === 'kicked_by_host' || packet.code === 'banned_by_host') {
            resumeToken = null;
          }
          if (!self) {
            returnToLanding(resolveErrorKey(packet.code, 'status.unreachable'), {
              errorCode: packet.code ?? null,
            });
            if (packet.code === 'kicked_by_host' && packet.retryAfterMs > 0) {
              setKickedEntryStatus(packet.retryAfterMs);
            }
          } else if (packet.code === 'kicked_by_host') {
            getVoice()?.disconnect();
            handleKickedByHost(packet.retryAfterMs);
          } else if (packet.code === 'banned_by_host') {
            getVoice()?.disconnect();
            handleBannedByHost();
          } else {
            getVoice()?.disconnect();
            reconnect.fail(resolveErrorKey(packet.code, 'connection.error'));
          }
          break;
        case 'host_moderation': {
          if (packet.action === 'muted') {
            stopLocalMicForHostLock();
            const title = t('moderation.mutedByHostTitle');
            const detail = packet.locked
              ? t('moderation.mutedAndLockedByHostDetail')
              : t('moderation.mutedByHostDetail');
            showToast(title, detail, {
              iconId: 'icon-mic-muted',
              key: 'host-muted',
              scope: 'room',
            });
            announcer.announcePolite(detail, { dedupeKey: 'host-moderation', forceRepeat: true });
          } else if (packet.action === 'mic_locked') {
            stopLocalMicForHostLock();
            notifyMicLockedByHost();
          } else if (packet.action === 'camera_locked') {
            stopLocalCameraForHostLock();
            notifyCameraLockedByHost();
          } else if (packet.action === 'hand_lowered') {
            showToast(
              t('moderation.handLoweredByHostTitle'),
              t('moderation.handLoweredByHostDetail'),
              {
                iconId: 'icon-hand',
                key: 'host-lowered-hand',
                scope: 'room',
              },
            );
          } else if (packet.action === 'cohost_granted' || packet.action === 'cohost_revoked') {
            const granted = packet.action === 'cohost_granted';
            const title = t(
              granted ? 'moderation.coHostGrantedTitle' : 'moderation.coHostRevokedTitle',
            );
            const detail = t(
              granted ? 'moderation.coHostGrantedDetail' : 'moderation.coHostRevokedDetail',
              { name: packet.byName || '' },
            );
            showToast(title, detail, { key: `host-${packet.action}`, scope: 'room' });
            announcer.announcePolite(`${title}. ${detail}`, {
              dedupeKey: 'host-cohost-status',
              forceRepeat: true,
            });
          }
          break;
        }
        case 'host_moderation_result': {
          let message = '';
          if (packet.action === 'mute_peer') {
            message = t('moderation.hostMutedPeer', { name: packet.targetName || '' });
          } else if (packet.action === 'mute_all') {
            message =
              packet.count > 0
                ? t('moderation.hostMutedAll', { count: packet.count })
                : t('moderation.hostMutedAllNone');
          } else if (packet.action === 'lower_hand') {
            message = t('moderation.hostLoweredHand', { name: packet.targetName || '' });
          } else if (packet.action === 'lower_all_hands') {
            message =
              packet.count > 0
                ? t('moderation.hostLoweredAllHands', { count: packet.count })
                : t('moderation.hostLoweredAllHandsNone');
          } else if (packet.action === 'kick') {
            const targetName = packet.targetName || '';
            const kickId = typeof packet.kickId === 'string' ? packet.kickId.trim() : '';
            const retryAfterMs =
              typeof packet.retryAfterMs === 'number' && Number.isFinite(packet.retryAfterMs)
                ? Math.max(0, packet.retryAfterMs)
                : 0;
            const title = t('moderation.hostKickedPeer', { name: targetName });
            if (kickId) {
              const detail =
                retryAfterMs > 0
                  ? t('moderation.hostKickedDetail', {
                      time: formatCooldownClock(Math.ceil(retryAfterMs / 1_000)),
                    })
                  : '';
              showToast(title, detail, {
                key: 'host-mod-result:kick',
                scope: 'room',
                actionLabel: t('moderation.undoKick'),
                actionAriaLabel: t('moderation.undoKickAria', { name: targetName }),
                onAction: () => {
                  if (socket?.readyState === WebSocket.OPEN) {
                    socket.send(JSON.stringify({ type: 'unkick', kickId }));
                  }
                },
              });
              break;
            }
            message = title;
          } else if (packet.action === 'unkick') {
            message = t('moderation.hostUnkickedPeer', { name: packet.targetName || '' });
          } else if (packet.action === 'transfer_host') {
            message = t('moderation.hostTransferredPeer', { name: packet.targetName || '' });
          } else if (packet.action === 'set_cohost') {
            message = t(
              packet.enabled ? 'moderation.hostAddedCoHost' : 'moderation.hostRemovedCoHost',
              { name: packet.targetName || '' },
            );
          } else if (packet.action === 'set_cohost_limit') {
            message = t('moderation.coHostLimitToast', {
              max: packet.maxCoHosts || MAX_COHOSTS,
            });
          } else if (packet.action === 'ban_peer') {
            message = t('moderation.hostBannedPeer', { name: packet.targetName || '' });
          } else if (packet.action === 'unban_peer') {
            message = t('moderation.hostUnbannedPeer', { name: packet.targetName || '' });
          } else if (packet.action === 'knock_admit') {
            message = t('knock.hostAdmittedToast', { name: packet.targetName || '' });
          } else if (packet.action === 'knock_deny') {
            message = t('knock.hostDeniedToast', { name: packet.targetName || '' });
          } else if (packet.action === 'knock_room_full') {
            message = t('knock.hostRoomFullToast', { name: packet.targetName || '' });
          }
          if (message) {
            showToast(message, '', { key: `host-mod-result:${packet.action}`, scope: 'room' });
            announcer.announcePolite(message, {
              dedupeKey: 'host-moderation-result',
              forceRepeat: true,
            });
          }
          break;
        }
        case 'host_moderation_rejected': {
          if (packet.action === 'transfer_host') {
            showHostTransferRejected(packet.reason);
          }
          break;
        }
        case 'knock_request': {
          const knockId = typeof packet.knockId === 'string' ? packet.knockId.trim() : '';
          if (!knockId) break;
          const visitorName = typeof packet.name === 'string' ? packet.name.trim() : '';
          const roomLabel = formatRoomName(packet.roomId || getActiveRoomId());
          showToast(
            t('knock.toastTitle', { name: visitorName }),
            t('knock.toastDetail', { room: roomLabel }),
            {
              iconId: 'icon-bell',
              key: `knock:${knockId}`,
              scope: 'room',
              actions: [
                {
                  label: t('knock.admitAction'),
                  ariaLabel: t('knock.admitActionAria', { name: visitorName }),
                  onAction: () => sendKnockDecision(knockId, 'admit'),
                },
                {
                  label: t('knock.denyAction'),
                  ariaLabel: t('knock.denyActionAria', { name: visitorName }),
                  secondary: true,
                  onAction: () => sendKnockDecision(knockId, 'deny'),
                },
              ],
            },
          );
          if (!quietMode && !self?.quietMode && self?.status !== 'busy') {
            cocoAudio.playPresenceAlert?.();
          }
          break;
        }
        case 'knock_resolved': {
          const knockId = typeof packet.knockId === 'string' ? packet.knockId.trim() : '';
          if (knockId) {
            toastController.dismissByKey(`knock:${knockId}`);
          }
          break;
        }
        case 'room_settings': {
          const prevIsHost = Boolean(roomSettings.isHost);
          const prevIsCoHost = Boolean(roomSettings.isCoHost);
          const prevHostId = roomSettings.hostId ?? null;
          const prevCoHostKey = roomSettings.coHostIds.join(',');
          const prevMicsLocked = Boolean(roomSettings.micsLocked);
          const prevCamerasLocked = Boolean(roomSettings.camerasLocked);
          const prevChatPaused = Boolean(roomSettings.chatPaused);
          roomSettings = normalizeRoomSettings(packet.roomSettings);
          roomTopicNotice.sync({ roomId: getActiveRoomId(), topic: roomSettings.topic });
          syncRoomModerationUI();
          updateCameraButton();
          if (isRoomMicsLockedForSelf() && (micState !== 'off' || getVoice()?.micOn)) {
            stopLocalMicForHostLock();
          }
          if (
            isRoomCamerasLockedForSelf() &&
            (webcamRuntime?.rtc.enabled || webcamRuntime?.rtc.pending)
          ) {
            stopLocalCameraForHostLock();
          }
          hudRoomController?.handleRoomSettingsUpdated();
          meetingRuntime?.syncPresenter();
          if (inviteShareModal.isOpen()) {
            inviteShareModal.getInstance()?.refresh?.();
          }
          if (prevMicsLocked !== Boolean(roomSettings.micsLocked)) {
            const title = t(
              roomSettings.micsLocked
                ? 'moderation.micsLockedToastTitle'
                : 'moderation.micsUnlockedToastTitle',
            );
            const detail = t(
              roomSettings.micsLocked
                ? 'moderation.micsLockedToastDetail'
                : 'moderation.micsUnlockedToastDetail',
            );
            showToast(title, detail, {
              iconId: roomSettings.micsLocked ? 'icon-mic-muted' : 'icon-mic',
              key: 'room-mics-locked',
              scope: 'room',
            });
            announcer.announcePolite(`${title}. ${detail}`, {
              dedupeKey: 'room-mics-locked',
              forceRepeat: true,
            });
          }
          if (prevCamerasLocked !== Boolean(roomSettings.camerasLocked)) {
            const title = t(
              roomSettings.camerasLocked
                ? 'moderation.camerasLockedToastTitle'
                : 'moderation.camerasUnlockedToastTitle',
            );
            const detail = t(
              roomSettings.camerasLocked
                ? 'moderation.camerasLockedToastDetail'
                : 'moderation.camerasUnlockedToastDetail',
            );
            showToast(title, detail, {
              iconId: 'icon-webcam',
              key: 'room-cameras-locked',
              scope: 'room',
            });
            announcer.announcePolite(`${title}. ${detail}`, {
              dedupeKey: 'room-cameras-locked',
              forceRepeat: true,
            });
          }
          if (prevChatPaused !== Boolean(roomSettings.chatPaused)) {
            const title = t(
              roomSettings.chatPaused
                ? 'moderation.chatPausedToastTitle'
                : 'moderation.chatResumedToastTitle',
            );
            const detail = t(
              roomSettings.chatPaused
                ? 'moderation.chatPausedToastDetail'
                : 'moderation.chatResumedToastDetail',
            );
            showToast(title, detail, {
              iconId: 'icon-chat',
              key: 'room-chat-paused',
              scope: 'room',
            });
            announcer.announcePolite(`${title}. ${detail}`, {
              dedupeKey: 'room-chat-paused',
              forceRepeat: true,
            });
          }
          const roleChanged =
            prevIsHost !== Boolean(roomSettings.isHost) ||
            prevIsCoHost !== Boolean(roomSettings.isCoHost) ||
            prevHostId !== (roomSettings.hostId ?? null) ||
            prevCoHostKey !== roomSettings.coHostIds.join(',');
          if (roleChanged) {
            refreshVisibleChatControls();
            renderPinnedMessagesBar();
            refreshHostModerationUI();
            const manualTransfer =
              packet.hostTransfer && typeof packet.hostTransfer === 'object'
                ? packet.hostTransfer
                : null;
            const fromName =
              typeof manualTransfer?.fromName === 'string' ? manualTransfer.fromName.trim() : '';
            const toName =
              typeof manualTransfer?.toName === 'string' ? manualTransfer.toName.trim() : '';
            if (!prevIsHost && roomSettings.isHost) {
              const title = t('toast.hostTransferredTitle');
              const detail = fromName
                ? t('toast.hostTransferredByDetail', { name: fromName })
                : t('toast.hostTransferredDetail');
              showToast(title, detail, {
                key: 'host-transferred',
                scope: 'room',
              });
              announcer.announcePolite(`${title}. ${detail}`, {
                dedupeKey: 'host-transferred',
                forceRepeat: true,
              });
            } else {
              const isFormerHost =
                prevIsHost ||
                Boolean(manualTransfer?.fromId && self?.id && manualTransfer.fromId === self.id);
              if (!isFormerHost && toName) {
                const title = t('toast.hostChangedTitle', { name: toName });
                const detail = fromName ? t('toast.hostChangedByDetail', { fromName, toName }) : '';
                showToast(title, detail, {
                  key: 'host-transferred',
                  scope: 'room',
                });
                announcer.announcePolite(detail ? `${title}. ${detail}` : title, {
                  dedupeKey: 'host-transferred',
                  forceRepeat: true,
                });
              }
            }
          }
          break;
        }
        case 'room_settings_rejected': {
          hudRoomController?.handleRoomSettingsRejected?.(packet);
          break;
        }
        case 'join': {
          const joinedPlayer = {
            ...packet.player,
            camera: Boolean(packet.player.camera),
            statusText: normalizeCustomStatusText(packet.player.statusText),
            statusEmoji: normalizeCustomStatusEmoji(packet.player.statusEmoji),
            statusExpiresAt: normalizeStatusExpiresAt(packet.player.statusExpiresAt),
            sitting: Boolean(packet.player.sitting),
            handRaised: Boolean(packet.player.handRaised),
            handRaisedAt: normalizeHandRaisedAt(
              packet.player.handRaised,
              packet.player.handRaisedAt,
            ),
          };
          others.set(joinedPlayer.id, joinedPlayer);
          invalidateMentionNamesCache();
          world.add(joinedPlayer);
          world.setQuietMode?.(joinedPlayer.id, Boolean(joinedPlayer.quietMode));
          world.setHandRaised?.(joinedPlayer.id, Boolean(joinedPlayer.handRaised));
          world.setHost?.(joinedPlayer.id, isPlayerRoomHost(joinedPlayer.id));
          world.setCoHost?.(joinedPlayer.id, isPlayerRoomCoHost(joinedPlayer.id));
          if (blockedPeers.has(joinedPlayer.id)) {
            world.setVoice(joinedPlayer.id, {
              mic: Boolean(joinedPlayer.mic),
              speaking: false,
              muted: true,
            });
          }
          updatePresence();
          if (hudRoomSwitcher?.open) {
            hudRoomController?.render({ announce: false });
          }
          if (
            self &&
            !quietMode &&
            self.status !== 'busy' &&
            !photoMode &&
            joinedPlayer.id !== self.id &&
            !blockedPeers.has(joinedPlayer.id)
          ) {
            presenceAlertQueue.enqueue('join', {
              id: joinedPlayer.id,
              name: joinedPlayer.name,
            });
          }
          break;
        }
        case 'move': {
          const remote = others.get(packet.id);
          if (remote) {
            remote.x = packet.x;
            remote.north = packet.north;
            remote.floor = packet.floor;
            remote.angle = packet.angle;
            remote.sitting = Boolean(packet.sitting);
            wayfinding?.handleRemoteMove(remote);
            scheduleRosterRefresh();
            districtMap?.markVisitorDirty(packet.id);
            syncWebcamProximity();
          }
          world.update(packet);
          break;
        }
        case 'moves': {
          if (!Array.isArray(packet.moves) || packet.moves.length === 0) break;
          let updated = false;
          for (const entry of packet.moves) {
            if (!entry || entry.id === self?.id) continue;
            const remote = others.get(entry.id);
            if (!remote) continue;
            remote.x = entry.x;
            remote.north = entry.north;
            remote.floor = entry.floor;
            remote.angle = entry.angle;
            remote.sitting = Boolean(entry.sitting);
            wayfinding?.handleRemoteMove(remote);
            world.update(entry);
            districtMap?.markVisitorDirty(entry.id);
            updated = true;
          }
          if (updated) {
            scheduleRosterRefresh();
            syncWebcamProximity();
          }
          break;
        }
        case 'voice':
          applyVoiceState(packet.id, packet.mic, packet.speaking);
          break;
        case 'camera_state': {
          if (self && packet.id === self.id) {
            self.camera = Boolean(packet.enabled);
          } else {
            const remote = others.get(packet.id);
            if (remote) {
              remote.camera = Boolean(packet.enabled);
              if (remote.camera || webcamRuntime) {
                void ensureWebcamRuntime().then((rt) => {
                  rt.rtc.handlePeerCameraState(packet.id, remote.camera);
                  rt.bubblesHud.sync();
                });
              }
            }
          }
          webcamRuntime?.bubblesHud.sync();
          break;
        }
        case 'rtc_offer':
        case 'rtc_answer':
        case 'rtc_ice':
          void ensureWebcamRuntime().then((rt) => rt.rtc.handleSignal(packet));
          break;
        case 'status':
          applyPresenceState(
            packet.id,
            packet.status,
            packet.afk,
            packet.statusText,
            packet.statusEmoji,
            packet.statusExpiresAt,
          );
          break;
        case 'quiet_mode':
          applyQuietState(packet.id, packet.enabled);
          break;
        case 'raise_hand':
          applyHandRaisedState(packet.id, packet.raised, packet.handRaisedAt);
          break;
        case 'ring':
          handleIncomingRing(packet);
          break;
        case 'ring_sent':
          showToast(t('ring.sentTitle', { name: packet.targetName || '' }));
          break;
        case 'ring_rejected': {
          let detail;
          if (packet.reason === 'cooldown') {
            const seconds = Math.max(1, Math.ceil((packet.retryAfterMs ?? 1000) / 1000));
            showToast(t('ring.cooldownTitle'), t('ring.cooldownDetail', { seconds }));
            break;
          }
          if (packet.reason === 'player_not_found') {
            detail = t('ring.offlineDetail');
          } else {
            detail = t('ring.unavailableDetail');
          }
          showToast(t('ring.unavailableTitle'), detail);
          break;
        }
        case 'gather_invite':
          handleIncomingGatherInvite(packet);
          break;
        case 'gather_sent': {
          const invited = Number.isFinite(packet.invitedCount)
            ? Math.max(0, packet.invitedCount)
            : 0;
          const skipped = Number.isFinite(packet.skippedCount)
            ? Math.max(0, packet.skippedCount)
            : 0;
          const cooldownMs = Number.isFinite(packet.cooldownMs) ? packet.cooldownMs : 30_000;
          hudRoomController?.handleGatherCooldown?.(cooldownMs);
          let detail;
          if (invited === 0) {
            detail = t('gather.sentNoneDetail');
          } else if (skipped > 0) {
            detail =
              invited === 1
                ? t('gather.sentDetailWithSkippedOne', { skipped })
                : t('gather.sentDetailWithSkipped', { invited, skipped });
          } else {
            detail =
              invited === 1 ? t('gather.sentDetailOne') : t('gather.sentDetail', { invited });
          }
          showToast(t('gather.sentTitle'), detail, { key: 'gather-sent', scope: 'room' });
          announcer.announcePolite(`${t('gather.sentTitle')}. ${detail}`, {
            dedupeKey: 'gather-sent',
            forceRepeat: true,
          });
          break;
        }
        case 'gather_rejected': {
          if (packet.reason === 'cooldown') {
            const retryAfterMs = Number.isFinite(packet.retryAfterMs) ? packet.retryAfterMs : 1000;
            const seconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
            hudRoomController?.handleGatherCooldown?.(retryAfterMs);
            showToast(t('gather.cooldownTitle'), t('gather.cooldownDetail', { seconds }), {
              key: 'gather-rejected',
              scope: 'room',
            });
          } else if (packet.reason === 'host_unavailable') {
            showToast(t('gather.hostUnavailableTitle'), t('gather.hostUnavailableDetail'), {
              key: 'gather-rejected',
              scope: 'room',
            });
          } else {
            showToast(t('gather.notHostTitle'), t('gather.notHostDetail'), {
              key: 'gather-rejected',
              scope: 'room',
            });
          }
          break;
        }
        case 'voice_caption':
          if (liveCaptionsEnabled && !quietMode) {
            if (liveCaptions) {
              liveCaptions.hud.handleCaption(packet);
            } else {
              void ensureLiveCaptions().then((lc) => lc?.hud.handleCaption(packet));
            }
          }
          break;
        case 'block_peer':
          if (typeof packet.targetId === 'string' && typeof packet.blocked === 'boolean') {
            setPeerBlocked(packet.targetId, packet.blocked, { syncServer: false, notify: false });
            if (packet.reactionUpdates && typeof packet.reactionUpdates === 'object') {
              applyChatReactionUpdates(packet.reactionUpdates);
            }
          }
          break;
        case 'leave': {
          getVoice()?.forget(packet.id);
          const departed = others.get(packet.id);
          others.delete(packet.id);
          invalidateMentionNamesCache();
          if (activeVisitorCardId === packet.id) {
            closeVisitorCard({ restoreFocus: false, announce: true });
          }
          world.remove(packet.id);
          wayfinding?.handlePeerLeft(packet.id);
          activeSpeakerHud.handlePeerLeft(packet.id);
          webcamRuntime?.rtc.handlePeerLeft(packet.id);
          webcamRuntime?.bubblesHud.sync();
          liveCaptions?.hud.handlePeerLeft(packet.id);
          clearRemotePeerTyping(packet.id);
          dismissToastByKey(`hand-raise:${packet.id}`);
          dismissToastByKey(`ring:${packet.id}`);
          dismissToastByKey(`gather-invite:${packet.id}`);
          let handledByDmStatus = false;
          if (chatTarget && chatTarget.id === packet.id) {
            const departedName = departed?.name ?? chatTarget.name;
            clearChatTarget();
            showChatStatus(t('chat.recipientLeft', { name: departedName }));
            handledByDmStatus = true;
          }
          updatePresence();
          if (hudRoomSwitcher?.open) {
            hudRoomController?.render({ announce: false });
          }
          if (
            !handledByDmStatus &&
            departed &&
            self &&
            !quietMode &&
            self.status !== 'busy' &&
            !photoMode &&
            packet.id !== self.id &&
            !blockedPeers.has(packet.id)
          ) {
            presenceAlertQueue.enqueue('leave', {
              id: packet.id,
              name: departed.name,
            });
          }
          break;
        }
        case 'position':
          if (!self) break;
          self.x = packet.x;
          self.north = packet.north;
          self.floor = packet.floor;
          updatePlace();
          break;
        case 'teleport': {
          if (!self) break;
          wayfinding?.stopFollowing({ reason: 'teleport', silent: true });
          riding = null;
          world.setRiding(false);
          lastRideMoveHintAt = -Infinity;
          sitting = false;
          self.sitting = false;
          world.setSitting(false);
          navInput.pendingWalk = null;
          dirty = false;
          positionDirty = false;
          lastMove = performance.now();
          self.x = packet.x;
          self.north = packet.north;
          self.floor = packet.floor;
          if (
            Number.isFinite(packet.targetX) &&
            Number.isFinite(packet.targetNorth) &&
            Math.hypot(packet.targetX - self.x, packet.targetNorth - self.north) > 1e-4
          ) {
            self.angle = world.faceToward(self.x, self.north, packet.targetX, packet.targetNorth);
          } else if (Number.isFinite(packet.angle)) {
            self.angle = world.faceToward(
              self.x,
              self.north,
              self.x + Math.sin(packet.angle),
              self.north + Math.cos(packet.angle),
            );
          }
          updatePlace();
          districtMap?.close();
          world.celebrate('petal_whirl', self.x, self.north, self.floor);
          if (packet.targetType === 'spawn') {
            showToast(t('teleport.respawnedTitle'), t('teleport.respawnedDetail'));
          } else if (packet.targetType === 'spot') {
            const spot = packet.spotId ? spots.find((s) => s.id === packet.spotId) : null;
            const spotName = spot ? localizeSpot(spot).name : packet.label;
            showToast(
              t('teleport.arrivedSpotTitle', { name: spotName }),
              t('teleport.arrivedSpotDetail'),
            );
          } else if (packet.targetType === 'transit') {
            const stationName = localizeStation({
              id: packet.platformId,
              name: packet.label ?? '',
            });
            showToast(
              t('teleport.arrivedTransitTitle', { name: stationName }),
              t('teleport.arrivedTransitDetail'),
            );
          } else {
            showToast(
              t('teleport.arrivedPlayerTitle', { name: packet.label }),
              t('teleport.arrivedPlayerDetail'),
            );
          }
          break;
        }
        case 'teleport_rejected': {
          let detail;
          if (packet.reason === 'cooldown') {
            const seconds = Math.max(1, Math.ceil((packet.retryAfterMs ?? 1000) / 1000));
            detail = t('teleport.cooldownDetail', { seconds });
          } else if (packet.reason === 'player_not_found') {
            detail = t('teleport.playerUnavailableDetail');
          } else if (packet.reason === 'target_unavailable') {
            detail = t('teleport.targetUnavailableDetail');
          } else if (packet.reason === 'target_in_transit') {
            detail = t('teleport.targetInTransitDetail');
          } else {
            detail = t('teleport.unavailableDetail');
          }
          showToast(t('teleport.rejectedTitle'), detail);
          break;
        }
        case 'chat':
          if (packet.id && blockedPeers.has(packet.id)) break;
          if (packet.id) clearRemotePeerTyping(packet.id);
          say(packet);
          break;
        case 'chat_react':
          applyChatReactionPacket(packet);
          break;
        case 'chat_edit':
          applyChatEditPacket(packet);
          break;
        case 'chat_delete':
          applyChatDeletePacket(packet);
          break;
        case 'chat_pin':
          applyChatPinPacket(packet);
          break;
        case 'typing':
          if (!packet.id || (self && packet.id === self.id) || blockedPeers.has(packet.id)) break;
          if (packet.typing) {
            setRemotePeerTyping(packet.id, packet.name, { dm: Boolean(packet.dm) });
          } else {
            clearRemotePeerTyping(packet.id);
          }
          break;
        case 'emote':
          if (packet.id && blockedPeers.has(packet.id)) break;
          if (packet.id && self && packet.id === self.id) {
            const reaction = world.triggerLocalEmote(packet.emote, self);
            playAlebrijeEmoteAudio(reaction, false);
            playNpcEmoteAudio(reaction?.npcReaction, false);
            if (world.cameraMode === 'third-person') {
              highlightEmoteButton(packet.emote);
            } else {
              showSelfEmote(packet.emote);
            }
          } else if (packet.id) {
            const reaction = world.triggerEmote(packet.id, packet.emote, others.get(packet.id));
            playAlebrijeEmoteAudio(reaction, true);
            playNpcEmoteAudio(reaction?.npcReaction, true);
          }
          break;
        case 'meeting_slide':
        case 'meeting_deck':
        case 'meeting_presenter':
        case 'meeting_poll':
        case 'meeting_timer':
        case 'meeting_notes':
        case 'meeting_whiteboard':
        case 'meeting_pointer':
        case 'meeting_screen':
        case 'meeting_screen_signal':
        case 'meeting_zone_lock':
        case 'meeting_zone_knock':
          handleMeetingPacket(packet);
          break;
        case 'chat_rate_limited':
          if (typeof offlineChatOutbox !== 'undefined' && offlineChatOutbox) {
            offlineChatOutbox.handleServerChatError({ type: 'chat_rate_limited' });
          }
          showChatStatus(t('chat.rateLimited'));
          break;
        case 'chat_error':
          if (packet.code === 'recipient_offline') {
            if (typeof offlineChatOutbox !== 'undefined' && offlineChatOutbox) {
              offlineChatOutbox.handleServerChatError({ type: 'chat_error', code: packet.code });
            }
            clearChatTarget();
            showChatStatus(t('chat.recipientOffline'));
          } else if (packet.code === 'recipient_unavailable') {
            if (typeof offlineChatOutbox !== 'undefined' && offlineChatOutbox) {
              offlineChatOutbox.handleServerChatError({ type: 'chat_error', code: packet.code });
            }
            showChatStatus(t('chat.recipientUnavailable'));
          } else if (packet.code === 'chat_paused') {
            if (!packet.messageId && typeof offlineChatOutbox !== 'undefined') {
              offlineChatOutbox.handleServerChatError({ type: 'chat_error', code: packet.code });
            }
            const pausedNotice = t('chat.pausedByHost');
            showChatStatus(pausedNotice);
            announcer.announcePolite(pausedNotice, {
              dedupeKey: 'chat-paused-error',
              forceRepeat: true,
            });
            if (packet.messageId) {
              const entry = chatChannels.getMessageById(packet.messageId);
              const line = findRenderedChatLineById(packet.messageId);
              if (entry && line) {
                populateChatLine(line, { ...entry, isRemoteLive: false }, makeChatCtx());
              }
            }
          } else if (
            packet.code === 'edit_window_expired' ||
            packet.code === 'edit_expired' ||
            packet.code === 'edit_forbidden'
          ) {
            const editErrorKey =
              packet.code === 'edit_window_expired'
                ? 'chat.editWindowExpired'
                : packet.code === 'edit_expired'
                  ? 'chat.editExpired'
                  : 'chat.editForbidden';
            showChatStatus(t(editErrorKey));
            if (packet.messageId) {
              const entry = chatChannels.getMessageById(packet.messageId);
              const line = findRenderedChatLineById(packet.messageId);
              if (entry && line) {
                populateChatLine(line, { ...entry, isRemoteLive: false }, makeChatCtx());
              }
            }
          } else if (packet.code === 'edit_rate_limited') {
            showChatStatus(t('chat.editRateLimited'));
            if (packet.messageId) {
              const line = findRenderedChatLineById(packet.messageId);
              const editInput = line?.querySelector?.('.chat-edit-input');
              if (line && editInput) {
                line.dataset.editing = 'true';
                editInput.focus?.();
              }
            }
          } else if (packet.code === 'delete_rate_limited') {
            showChatStatus(t('chat.deleteRateLimited'));
          } else if (packet.code === 'delete_expired') {
            showChatStatus(t('chat.deleteExpired'));
          } else if (packet.code === 'delete_forbidden') {
            showChatStatus(t('chat.deleteForbidden'));
          } else if (packet.code === 'reaction_rate_limited') {
            showChatStatus(t('chat.reactionRateLimited'));
          } else if (packet.code === 'reaction_expired') {
            showChatStatus(t('chat.reactionExpired'));
          } else if (packet.code === 'reaction_blocked') {
            showChatStatus(t('chat.reactionBlocked'));
          } else if (packet.code === 'reply_invalid') {
            if (typeof offlineChatOutbox !== 'undefined') {
              offlineChatOutbox.handleServerChatError({ type: 'chat_error', code: packet.code });
            }
            clearChatReplyTarget({ announce: false });
            showChatStatus(t('chat.replyInvalid'));
          } else if (packet.code === 'pin_host_only') {
            showChatStatus(t('chat.pinHostOnly'));
          } else if (packet.code === 'pin_rate_limited') {
            showChatStatus(t('chat.pinRateLimited'));
          } else if (packet.code === 'pin_unavailable') {
            showChatStatus(t('chat.pinUnavailable'));
          } else if (packet.code === 'pin_limit_reached') {
            showChatStatus(t('chat.pinLimitReached', { max: CHAT_PIN_LIMIT }));
          } else {
            if (typeof offlineChatOutbox !== 'undefined' && offlineChatOutbox) {
              offlineChatOutbox.handleServerChatError({ type: 'chat_error', code: packet.code });
            }
            showChatStatus(t('chat.errorGeneric'));
          }
          break;
      }
    };

    connection.addEventListener('close', handleClose);
    connection.addEventListener('message', handleMessage);
    return { handleMessage, handleClose };
  }

  micButton.addEventListener('click', (event) => {
    if (quietMode) {
      notifyMicUnavailableInQuietMode();
    } else if (isRoomMicsLockedForSelf()) {
      notifyMicLockedByHost();
    } else {
      requestMicToggle({ trigger: micButton });
    }
    releaseHudFocus(event);
  });
  const handleAudioToggleClick = (event) => {
    cocoAudio.toggleMute();
    updateAudioButton();
    releaseHudFocus(event);
  };
  audioButton?.addEventListener('click', handleAudioToggleClick);
  voiceButton.addEventListener('click', (event) => {
    const activeVoice = getVoice();
    if (activeVoice) {
      activeVoice.toggleMute();
      setVoiceMuted(activeVoice.muted);
    } else {
      setVoiceMuted(!getVoiceMuted());
    }
    updateVoiceButton();
    activeSpeakerHud.sync();
    syncMusicDucking();
    releaseHudFocus(event);
  });
  captionsButton?.addEventListener('click', (event) => {
    setLiveCaptionsEnabled(!liveCaptionsEnabled);
    releaseHudFocus(event);
  });
  updateQuietModeUI();
  updateLiveCaptionsUI();
  updateShortcutsUI();
  function unlockAudio() {
    if (self) cocoAudio.unlock();
    getVoice()?.unlock();
  }
  window.addEventListener('pointerdown', unlockAudio, { passive: true });
  window.addEventListener('keydown', unlockAudio, { passive: true });

  function applyAudioProcessingChange(key, enabled) {
    const nextValue = Boolean(enabled);
    setSavedAudioProcessing({ ...getSavedAudioProcessing(), [key]: nextValue });
    writeStorage(AUDIO_STORAGE_KEYS[key], String(nextValue));
    syncAudioProcessingControls();
    void getVoice()?.setAudioProcessing({ [key]: nextValue });
  }

  function wireSettingsPopoverListeners({
    clampLookSensitivity,
    saveCameraSettings,
    saveGraphicsSettings,
  }) {
    settingsAudioButton?.addEventListener('click', handleAudioToggleClick);
    settingsQuietButton?.addEventListener('click', (event) => {
      setQuietMode(!quietMode);
      releaseHudFocus(event);
    });
    settingsDesktopAlertsButton?.addEventListener('click', (event) => {
      void ensureBackgroundAlerts()
        .then((ctrl) => ctrl?.toggleDesktopAlerts())
        .then((result) => {
          updateDesktopAlertsUI();
          if (result?.announceKey) {
            announcer.announcePolite(t(result.announceKey));
          }
        });
      releaseHudFocus(event);
    });
    settingsCaptionsButton?.addEventListener('click', (event) => {
      setLiveCaptionsEnabled(!liveCaptionsEnabled);
      releaseHudFocus(event);
    });
    shortcutsButton?.addEventListener('click', (event) => {
      setCharacterShortcuts(!characterShortcutsEnabled, { persist: true });
      releaseHudFocus(event);
    });
    musicVolumeInput?.addEventListener('input', () => {
      const level = cocoAudio.setMusicVolume(Number(musicVolumeInput.value) / 100);
      const pct = Math.round(level * 100);
      if (musicVolumeValue) musicVolumeValue.textContent = `${pct}%`;
      writeStorage(AUDIO_STORAGE_KEYS.musicVolume, String(level));
    });
    musicDuckingInput?.addEventListener('change', () => {
      musicDuckingEnabled = Boolean(musicDuckingInput.checked);
      writeStorage(MUSIC_DUCKING_STORAGE_KEY, String(musicDuckingEnabled));
      syncMusicDucking();
    });
    sfxVolumeInput?.addEventListener('input', () => {
      const level = cocoAudio.setSfxVolume(Number(sfxVolumeInput.value) / 100);
      const pct = Math.round(level * 100);
      if (sfxVolumeValue) sfxVolumeValue.textContent = `${pct}%`;
      writeStorage(AUDIO_STORAGE_KEYS.sfxVolume, String(level));
    });
    voiceVolumeInput?.addEventListener('input', () => {
      const num = Number(voiceVolumeInput.value) / 100;
      const nextVolume = Number.isFinite(num) ? Math.max(0, Math.min(1, num)) : getVoiceVolume();
      setVoiceVolume(nextVolume);
      getVoice()?.setVolume(nextVolume);
      const pct = Math.round(nextVolume * 100);
      if (voiceVolumeValue) voiceVolumeValue.textContent = `${pct}%`;
      writeStorage(AUDIO_STORAGE_KEYS.voiceVolume, String(nextVolume));
      activeSpeakerHud.sync();
      syncMusicDucking();
    });
    webcamDeviceSelect?.addEventListener('change', () => {
      const nextId = webcamDeviceSelect.value || '';
      setSavedCameraDeviceId(nextId);
      webcamRuntime?.handleDeviceChange(nextId);
    });
    webcamPreviewToggle?.addEventListener('click', (event) => {
      void ensureWebcamRuntime().then((rt) => rt.toggleSettingsPreview());
      releaseHudFocus(event);
    });
    webcamLowBandwidthInput?.addEventListener('change', () => {
      const next = Boolean(webcamLowBandwidthInput.checked);
      setSavedWebcamLowBandwidth(next);
      void webcamRuntime?.rtc.setLowBandwidth(next);
    });
    audioSettings?.addEventListener('toggle', () => {
      if (audioSettings.open) {
        if (webcamLowBandwidthInput) {
          webcamLowBandwidthInput.checked = Boolean(
            webcamRuntime ? webcamRuntime.rtc.lowBandwidth : getSavedWebcamLowBandwidth(),
          );
        }
        void refreshCameraDevices();
      } else {
        webcamRuntime?.stopSettingsPreview({ clearError: false });
      }
    });
    lookSensitivityInput?.addEventListener('input', () => {
      const nextSensitivity = clampLookSensitivity(Number(lookSensitivityInput.value) / 100);
      setLookSensitivity(nextSensitivity);
      world?.setLookConfig({ sensitivity: nextSensitivity });
      const pct = Math.round(nextSensitivity * 100);
      if (lookSensitivityValue) lookSensitivityValue.textContent = `${pct}%`;
      saveCameraSettings(getLocalStorage(), { sensitivity: nextSensitivity });
    });
    invertYInput?.addEventListener('change', () => {
      const nextInvertY = Boolean(invertYInput.checked);
      setInvertY(nextInvertY);
      world?.setLookConfig({ invertY: nextInvertY });
      saveCameraSettings(getLocalStorage(), { invertY: nextInvertY });
    });
    micModeSelect?.addEventListener('change', () => {
      applyMicModeSelection(micModeSelect.value);
    });
    micDeviceSelect?.addEventListener('change', () => {
      applyMicDeviceSelection(micDeviceSelect.value);
    });
    micTestToggle?.addEventListener('click', async () => {
      const voiceInitPromise =
        getVoiceInitPromise() ??
        (self || socket
          ? initVoiceForConnection(socket, {
              trigger: micTestToggle,
              onRetry: () => micTestToggle?.click(),
            })
          : null);
      const controller = getVoice() ?? (voiceInitPromise ? await voiceInitPromise : null);
      if (controller && self && controller === getVoice()) void controller.toggleTest();
    });
    voiceEchoCancellationInput?.addEventListener('change', () => {
      applyAudioProcessingChange('echoCancellation', voiceEchoCancellationInput.checked);
    });
    voiceNoiseSuppressionInput?.addEventListener('change', () => {
      applyAudioProcessingChange('noiseSuppression', voiceNoiseSuppressionInput.checked);
    });
    voiceAutoGainControlInput?.addEventListener('change', () => {
      applyAudioProcessingChange('autoGainControl', voiceAutoGainControlInput.checked);
    });
    speakerDeviceSelect?.addEventListener('change', () => {
      void applyOutputDevice(speakerDeviceSelect.value);
    });
    speakerTestButton?.addEventListener('click', () => {
      void runSpeakerTest();
    });
    graphicsPresetSelect?.addEventListener('change', () => {
      const nextGraphics = saveGraphicsSettings(
        { preset: graphicsPresetSelect.value },
        getLocalStorage(),
      );
      setGraphicsSettings(nextGraphics);
      syncGraphicsControls();
      world?.setGraphicsQuality(nextGraphics);
    });
    graphicsBloomInput?.addEventListener('change', () => {
      const nextGraphics = saveGraphicsSettings(
        {
          preset: getGraphicsSettings().preset,
          bloom: graphicsBloomInput.checked,
        },
        getLocalStorage(),
      );
      setGraphicsSettings(nextGraphics);
      syncGraphicsControls();
      world?.setGraphicsQuality(nextGraphics);
    });
    settingsRespawnButton?.addEventListener('click', (event) => {
      const reason = event.detail > 0 ? 'pointer' : 'keyboard';
      if (requestTeleport({ targetType: 'spawn' })) {
        overlayManager.close('audio-settings', { reason });
      }
    });
    settingsCameraButton?.addEventListener('click', (event) => {
      toggleCameraView();
      releaseHudFocus(event);
    });
    settingsPhotoButton?.addEventListener('click', (event) => {
      const reason = event.detail === 0 ? 'keyboard' : 'pointer';
      setPhotoMode(!photoMode, {
        reason,
        opener: reason === 'keyboard' ? audioSettingsSummary : null,
      });
    });
    controlsHelpToggle?.addEventListener('click', (event) => {
      event.stopPropagation();
      overlayManager.open('controls-help', { opener: audioSettingsSummary });
    });
    onboardingReplayToggle?.addEventListener('click', (event) => {
      const reason = event.detail > 0 ? 'pointer' : 'keyboard';
      overlayManager.close('audio-settings', { reason });
      soloBannerController.dismiss();
      clearDeferredOnboarding();
      void ensureOnboardingChecklist({ trigger: audioSettingsSummary }).then((ctrl) => {
        if (ctrl && self) {
          ctrl.replay();
          onboardingBodyScrollObserver?.sync();
        }
      });
      if (reason === 'pointer') {
        releaseHudFocus(event);
      }
    });
  }

  window.addEventListener('online', () => {
    if (self && sessionName) reconnect.handleOnline();
  });

  get('leave').addEventListener('click', () => {
    reconnect.cancel();
    disconnectSocket(true);
    returnToLanding('status.left');
  });

  chatTargetClear.addEventListener('click', () => {
    clearChatTarget({ announce: true });
    chatInput.focus();
  });
  chatScopeBar?.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-chat-scope]');
    if (!btn) return;
    setChatScope(btn.dataset.chatScope, { announce: true });
    if (event.detail > 0) chatInput.focus();
  });
  chatLog.addEventListener(
    'scroll',
    () => {
      if (scrolledUpUnreadCount > 0 && isChatLogNearBottom()) {
        resetScrolledUpUnread();
      }
    },
    { passive: true },
  );
  function hasOpenChatReactBar() {
    for (const child of chatLog.children) {
      if (
        child.classList.contains('is-react-open') ||
        child.querySelector('.chat-delete-confirm')
      ) {
        return true;
      }
    }
    return false;
  }
  function closeOpenChatReactBars({ except = null, restoreFocus = false } = {}) {
    let closed = false;
    for (const child of chatLog.children) {
      if (child === except) continue;
      const isOpen = child.classList.contains('is-react-open');
      const confirmBar = child.querySelector('.chat-delete-confirm');
      if (!isOpen && !confirmBar) continue;
      const deleteBtn = child.querySelector('.chat-delete-btn');
      const trigger = child.querySelector('.chat-react-trigger');
      const reactBar = child.querySelector('.chat-react-bar');
      const focusCandidates = [trigger, child.querySelector('.chat-reaction-pill'), chatLog];
      if (confirmBar) {
        if (restoreFocus) {
          restoreFocusBeforeHide(confirmBar, {
            doc: document,
            candidates: [deleteBtn, ...focusCandidates],
          });
        }
        confirmBar.remove();
      }
      if (restoreFocus && reactBar) {
        restoreFocusBeforeHide(reactBar, {
          doc: document,
          candidates: focusCandidates,
        });
      }
      child.classList.remove('is-react-open');
      trigger?.setAttribute('aria-expanded', 'false');
      closed = true;
    }
    return closed;
  }
  chatLog.addEventListener('click', (event) => {
    const warp = resolveChatLandmarkWarp(event, {
      origin: window.location.origin,
      pathname: window.location.pathname,
      activeRoomId: getActiveRoomId(),
      validSpotIds,
    });
    if (warp) {
      event.preventDefault();
      requestTeleport({ targetType: 'spot', spotId: warp.spotId });
      return;
    }
    const rawTarget = event.target;
    const targetEl = rawTarget?.nodeType === 3 ? rawTarget.parentElement : rawTarget;
    const reactTrigger = targetEl?.closest?.('.chat-react-trigger');
    if (!reactTrigger) return;
    const line = reactTrigger.closest('li[data-message-id]');
    if (!line) return;
    const wasNearBottom = chatScrollRafId !== null || isChatLogNearBottom();
    const willOpen = !line.classList.contains('is-react-open');
    closeOpenChatReactBars({ except: willOpen ? line : null });
    if (willOpen) {
      line.querySelector('.chat-delete-confirm')?.remove();
    }
    line.classList.toggle('is-react-open', willOpen);
    reactTrigger.setAttribute('aria-expanded', String(willOpen));
    if (willOpen && wasNearBottom) {
      scheduleChatScrollToBottom();
    }
  });
  chatJumpLatest?.addEventListener('click', (event) => {
    scrollChatToLatest();
    if (event.detail === 0) chatLog.focus({ preventScroll: true });
    else releaseHudFocus(event);
  });
  chatInput.addEventListener('compositionstart', () => {
    chatInputComposing = true;
  });
  chatInput.addEventListener('compositionend', () => {
    chatInputComposing = false;
    updateMentionAutocomplete();
  });
  chatInput.addEventListener('input', (event) => {
    handleLocalChatInput();
    if (!chatInputComposing && !event.isComposing) {
      updateMentionAutocomplete();
    }
  });
  chatInput.addEventListener('click', () => {
    if (!chatInputComposing) updateMentionAutocomplete();
  });
  chatInput.addEventListener('keyup', (event) => {
    if (
      !chatInputComposing &&
      (event.key === 'ArrowLeft' ||
        event.key === 'ArrowRight' ||
        event.key === 'Home' ||
        event.key === 'End')
    ) {
      updateMentionAutocomplete();
    }
  });
  chatInput.addEventListener('blur', () => {
    closeMentionPopover();
  });
  chatInput.addEventListener('keydown', (event) => {
    if (chatInputComposing || event.isComposing || event.keyCode === 229) return;
    if (!isMentionPopoverOpen()) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      event.stopPropagation();
      const prevIndex = mentionActiveIndex;
      const nextIndex = (prevIndex + 1) % mentionCandidates.length;
      updateMentionSelectionInPlace(prevIndex, nextIndex);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      const prevIndex = mentionActiveIndex;
      const nextIndex = (prevIndex - 1 + mentionCandidates.length) % mentionCandidates.length;
      updateMentionSelectionInPlace(prevIndex, nextIndex);
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      selectMentionCandidate(mentionActiveIndex);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeMentionPopover();
    }
  });
  chatEmojiToggle?.addEventListener('click', (event) => {
    event.stopPropagation();
    overlayManager.toggle('chat-emoji-popover', {
      opener: chatEmojiToggle,
      reason: event.detail === 0 ? 'keyboard' : 'programmatic',
    });
  });
  const handleEmojiFocusOut = (event) => {
    if (!chatEmojiPopover || chatEmojiPopover.hidden) return;
    const next = event.relatedTarget;
    if (!(next instanceof Node)) return;
    if (chatEmojiPopover.contains(next) || chatEmojiToggle?.contains(next)) return;
    overlayManager.close('chat-emoji-popover', { reason: 'programmatic', restoreFocus: false });
  };
  chatEmojiToggle?.addEventListener('focusout', handleEmojiFocusOut);
  document.addEventListener('pointerdown', (event) => {
    if (
      isMentionPopoverOpen() &&
      event.target instanceof Node &&
      !chatMentionPopover.contains(event.target) &&
      !chatInput.contains(event.target)
    ) {
      closeMentionPopover();
    }
    if (hasOpenChatReactBar() && event.target instanceof Node) {
      const targetEl = event.target.nodeType === 3 ? event.target.parentElement : event.target;
      const actionTrigger = targetEl?.closest?.('.chat-react-trigger, .chat-delete-btn');
      if (actionTrigger) {
        const triggerLine = actionTrigger.closest?.('li[data-message-id]') ?? null;
        closeOpenChatReactBars({ except: triggerLine });
      } else {
        const inReactControl = targetEl?.closest?.('.chat-react-bar, .chat-delete-confirm');
        const keepLine = inReactControl?.closest?.('li[data-message-id]') ?? null;
        closeOpenChatReactBars({ except: keepLine });
      }
    }
  });
  function announceChatStatus(msg, dedupeKey) {
    showChatStatus(msg);
    announcer.announcePolite(msg, { dedupeKey, forceRepeat: true });
  }
  chatAttachBtn?.addEventListener('click', () => {
    if (chatImageController?.isUploading()) return;
    if (isChatComposerBlocked()) {
      announceChatStatus(t('chat.dmPrompt'), 'chat-dm-prompt');
      return;
    }
    void ensureChatImageController();
    chatImageInput?.click();
  });
  chatImageInput?.addEventListener('change', () => {
    const file = chatImageInput.files?.[0];
    if (file) void ensureChatImageController().then((ctrl) => ctrl?.stageFile(file));
  });
  chatInput.addEventListener('paste', (event) => {
    const cd = event.clipboardData;
    const item =
      cd && [...(cd.items || [])].find((i) => i.kind === 'file' && i.type?.startsWith('image/'));
    const imageFile =
      item?.getAsFile() || [...(cd?.files || [])].find((f) => f.type?.startsWith('image/'));
    if (imageFile) {
      event.preventDefault();
      void ensureChatImageController().then((ctrl) => ctrl?.stageFile(imageFile));
    }
  });
  function completeSentChatMessage({ target, scope }) {
    lastMessage = performance.now();
    offlineChatOutbox?.clearLastFlushed();
    markLocalActivity();
    clearChatStatus();
    closeMentionPopover();
    setEmojiPopoverOpen(false);
    stopLocalTyping({ send: false });
    clearChatReplyTarget({ announce: false });
    completeOnboardingStep('communicate');
    if (!target && scope === 'nearby' && getNearbyChatCount() === 0) {
      const privateZone = getActivePrivateZone();
      showChatStatus(
        privateZone
          ? t('chat.privateEmptyStatus', { name: localizeSpot(privateZone).name })
          : t('chat.nearbyEmptyStatus', { metres: SILENT_METRES }),
      );
    }
    chatInput.value = '';
  }
  chatForm.addEventListener('submit', (event) => {
    event.preventDefault();
    if (chatInputComposing || chatImageController?.isUploading()) return;
    const text = chatInput.value.trim();
    const hasPendingImage = Boolean(chatImageController?.hasStaged());
    if (!text && !hasPendingImage) return;
    if (isChatComposerBlocked()) {
      stopLocalTyping({ send: true });
      const prompt = t('chat.dmPrompt');
      showChatStatus(prompt);
      announcer.announcePolite(prompt, { dedupeKey: 'chat-dm-prompt', forceRepeat: true });
      return;
    }
    const replyToId = chatReplyTarget?.messageId ?? null;
    if (!chatTarget && isRoomChatPausedForSelf()) {
      stopLocalTyping({ send: true });
      const pausedNotice = t('chat.pausedByHost');
      showChatStatus(pausedNotice);
      announcer.announcePolite(pausedNotice, {
        dedupeKey: 'chat-paused-error',
        forceRepeat: true,
      });
      return;
    }
    if (socket?.readyState !== WebSocket.OPEN) {
      if (!self) return;
      if (hasPendingImage) {
        announceChatStatus(t('chat.imageOfflineRejected'), 'chat-image-offline');
        return;
      }
      const payload = chatTarget
        ? { type: 'chat', text, to: chatTarget.id, ...(replyToId ? { replyTo: replyToId } : {}) }
        : { type: 'chat', text, scope: chatScope, ...(replyToId ? { replyTo: replyToId } : {}) };
      const targetLabel = chatTarget
        ? chatTarget.name
        : chatScope === 'nearby'
          ? t('chat.nearbyBadge')
          : t('chat.scopeRoom');
      const queued = enqueueOfflineChatEntry({
        roomId: getActiveRoomId(),
        to: chatTarget ? chatTarget.id : null,
        targetLabel,
        payload,
      });
      if (!queued.queued) {
        const fullNotice = t('chat.offlineQueueFull', { max: MAX_OFFLINE_CHAT_OUTBOX });
        showChatStatus(fullNotice);
        announcer.announcePolite(fullNotice, {
          dedupeKey: 'chat-offline-queue-full',
          forceRepeat: true,
        });
        return;
      }
      closeMentionPopover();
      setEmojiPopoverOpen(false);
      stopLocalTyping({ send: false });
      clearChatReplyTarget({ announce: false });
      chatInput.value = '';
      const queuedNotice = t('chat.offlineQueued', {
        count: queued.count,
        max: MAX_OFFLINE_CHAT_OUTBOX,
      });
      showChatStatus(queuedNotice);
      announcer.announcePolite(queuedNotice, {
        dedupeKey: 'chat-offline-queued',
        forceRepeat: true,
      });
      return;
    }
    const now = performance.now();
    if (now - lastMessage < 430) {
      showChatStatus(t('chat.rateLimited'));
      return;
    }
    if (hasPendingImage) {
      void chatImageController.submitStaged({
        text,
        target: chatTarget ? { ...chatTarget } : null,
        scope: chatScope,
        replyToId,
        chatSubmit,
        isSocketOpen: () => socket?.readyState === WebSocket.OPEN,
        sendPayload: (p) => socket.send(JSON.stringify(p)),
        onSent: completeSentChatMessage,
      });
      return;
    }
    const payload = chatTarget
      ? { type: 'chat', text, to: chatTarget.id, ...(replyToId ? { replyTo: replyToId } : {}) }
      : { type: 'chat', text, scope: chatScope, ...(replyToId ? { replyTo: replyToId } : {}) };
    socket.send(JSON.stringify(payload));
    completeSentChatMessage({ target: chatTarget, scope: chatScope });
  });
  chatToggle.addEventListener('click', (event) => {
    setChatOpen(chatBody.hidden);
    releaseHudFocus(event);
  });
  chatAlertToggle.addEventListener('click', (event) => {
    setChatAlertsEnabled(!chatAlertsEnabled, { persist: true, announce: true });
    releaseHudFocus(event);
  });
  function handleEmoteActionClick(event) {
    const pickerToggle = event.target.closest('#emote-picker-toggle');
    if (pickerToggle) {
      event.stopPropagation();
      overlayManager.toggle('emote-picker-popover', {
        opener: emotePickerToggle,
        reason: event.detail === 0 ? 'keyboard' : 'programmatic',
      });
      return;
    }
    const reactionBtn = event.target.closest('[data-emote-reaction]');
    if (reactionBtn) {
      const emoji = reactionBtn.dataset.emoteReaction;
      const isKeyboard = event.detail === 0;
      overlayManager.close('emote-picker-popover', {
        reason: isKeyboard ? 'keyboard' : 'programmatic',
        restoreFocus: isKeyboard,
      });
      sendEmote(emoji);
      if (!isKeyboard) {
        releaseHudFocus(event);
      }
      return;
    }
    if (event.target.closest('#emote-picker-popover')) {
      return;
    }
    const handBtn = event.target.closest('[data-action="raise-hand"]');
    if (handBtn) {
      toggleRaiseHand();
      releaseHudFocus(event);
      return;
    }
    const btn = event.target.closest('[data-emote]');
    if (btn) sendEmote(btn.dataset.emote);
    releaseHudFocus(event);
  }
  const handleEmotePickerFocusOut = (event) => {
    if (!emotePickerPopover || emotePickerPopover.hidden) return;
    const next = event.relatedTarget;
    if (!(next instanceof Node)) return;
    if (emotePickerPopover.contains(next) || emotePickerToggle?.contains(next)) return;
    overlayManager.close('emote-picker-popover', { reason: 'programmatic', restoreFocus: false });
  };
  emotePickerPopover?.addEventListener('focusout', handleEmotePickerFocusOut);
  emotePickerToggle?.addEventListener('focusout', handleEmotePickerFocusOut);
  emoteBar.addEventListener('click', handleEmoteActionClick);
  spotAction.addEventListener('click', (event) => {
    triggerInteraction();
    releaseHudFocus(event);
  });
  spotCycle.addEventListener('click', (event) => {
    cycleAction(1);
    releaseHudFocus(event);
  });
  const handleInviteClick = (event) => {
    event.stopPropagation();
    const opener = event.currentTarget ?? hudInviteButton;
    overlayManager.open('invite-share', { opener });
  };
  hudInviteButton?.addEventListener('click', handleInviteClick);
  mapToggle.addEventListener('click', (event) => {
    event.stopPropagation();
    overlayManager.open('district-map', { opener: mapToggle });
  });

  window.addEventListener(
    'wheel',
    (event) => {
      if (
        !self ||
        event.ctrlKey ||
        overlayManager.hasOpenOverlay() ||
        controlsHelpModal.isOpen() ||
        inviteShareModal.isOpen() ||
        quickJumpModal.isOpen() ||
        districtMap?.isOpen() ||
        pendingMapOpen !== null
      )
        return;
      if (
        event.target instanceof Node &&
        (chatLog.contains(event.target) ||
          chatMentionPopover?.contains(event.target) ||
          (!meetingRuntime?.getBoardBodyEl?.()?.hidden &&
            meetingRuntime?.getBoardBodyEl?.()?.contains?.(event.target)) ||
          shouldIgnoreWorldWheelTarget(event.target, {
            meetingSlideBody: meetingRuntime?.getSlideBodyEl?.() ?? null,
            meetingTimerBody: meetingRuntime?.getTimerBodyEl?.() ?? null,
            meetingPollBody: meetingRuntime?.getPollBodyEl?.() ?? null,
            hudStack,
            isHudStackScrollable: hudStackScrollObserver.isScrollable,
          }))
      )
        return;
      if (!photoMode && actionCandidates.length >= 2) {
        const now = performance.now();
        if (now - lastWheelCycle < 120) return;
        if (Math.abs(event.deltaY) < 4) return;
        lastWheelCycle = now;
        cycleAction(event.deltaY > 0 ? 1 : -1);
        return;
      }
      if (!world) return;
      const zoomResult = world.adjustCameraZoom(event.deltaY, event.deltaMode);
      if (zoomResult) {
        saveCameraSettings(getLocalStorage(), {
          cameraMode: zoomResult.cameraMode,
          zoomDistance: zoomResult.zoomDistance,
        });
        updateCameraUI();
      }
    },
    { passive: true },
  );

  const handleShortcutKeyDown = createShortcutDispatcher({
    isInWorld: () => Boolean(self),
    isEditableTarget,
    hasShortcutModifier,
    isQuickJumpShortcut,
    canUseCharacterShortcuts,
    isCharacterShortcutsEnabled: () => characterShortcutsEnabled,
    isPhotoMode: () => photoMode,
    overlayManager,
    getActionCount: () => actionCandidates.length,
    cycleAction,
    emoteKeys: EMOTE_KEYS,
    sendEmote,
    toggleRaiseHand,
    toggleMic: () => {
      if (quietMode) {
        notifyMicUnavailableInQuietMode();
        return;
      }
      if (isRoomMicsLockedForSelf()) {
        notifyMicLockedByHost();
        return;
      }
      requestMicToggle();
    },
    hasActiveAction: () => Boolean(activeAction),
    triggerInteraction,
    openDistrictMap: () => {
      overlayManager.open('district-map', { opener: canvas });
    },
    isDistrictMapOpen: () => Boolean(districtMap?.isOpen()) || pendingMapOpen !== null,
    closeDistrictMap: () => {
      overlayManager.close('district-map', { reason: 'keyboard' });
    },
    openControlsHelp: () => {
      overlayManager.open('controls-help', { opener: canvas });
    },
    isControlsHelpOpen: controlsHelpModal.isOpen,
    closeControlsHelp: () => {
      overlayManager.close('controls-help', { reason: 'keyboard' });
    },
    openQuickJump: () => {
      overlayManager.open('quick-jump', { opener: canvas });
    },
    isQuickJumpOpen: quickJumpModal.isOpen,
    closeQuickJump: () => {
      overlayManager.close('quick-jump', { reason: 'keyboard' });
    },
    canOpenChatWithEnter: (event) =>
      event.target === document.body || event.target === canvas || event.target === hudTitle,
    openChat: () => {
      setChatOpen(true);
      chatInput.focus();
    },
    lookKeys,
    resetCameraPitch,
    handleLookKeyTap: (code) => {
      if (code === 'ArrowLeft') applyTurn(-KEY_TAP_YAW, 0);
      else if (code === 'ArrowRight') applyTurn(KEY_TAP_YAW, 0);
      else if (code === 'PageUp') applyTurn(0, KEY_TAP_PITCH);
      else if (code === 'PageDown') applyTurn(0, -KEY_TAP_PITCH);
    },
    onZoomCamera: (direction) => {
      stepWorldZoom(direction);
    },
    onZoomPhoto: (direction) => {
      stepPhotoZoom(direction);
    },
    characterWalkKeys,
    navigationKeys,
    addKey: (code) => keys.add(code),
    hasKey: (code) => keys.has(code),
    releaseLook,
    focusWorld,
    isHudFocused: () =>
      document.pointerLockElement !== canvas &&
      document.activeElement instanceof HTMLElement &&
      document.activeElement !== hudTitle &&
      hud.contains(document.activeElement),
  });
  function handleExtraShortcutKeyDown(event) {
    if (!self) return false;
    if (event.key === 'Escape') {
      releaseTouchPttHold('all');
      getVoice()?.setPushToTalk(false);
    }
    if (event.key === 'Escape' && photoMode) {
      if (overlayManager.handleEscape()) {
        event.preventDefault();
        return true;
      }
      if (photoCountdownTimer?.isRunning()) {
        cancelPhotoCountdown({ notify: true });
        event.preventDefault();
        return true;
      }
      event.preventDefault();
      setPhotoMode(false, { reason: 'keyboard' });
      return true;
    }
    if (event.key === 'Escape' && isMentionPopoverOpen()) {
      event.preventDefault();
      closeMentionPopover();
      return true;
    }
    if (
      event.key === 'Escape' &&
      typeof hasOpenChatReactBar === 'function' &&
      hasOpenChatReactBar()
    ) {
      event.preventDefault();
      closeOpenChatReactBars({ restoreFocus: true });
      return true;
    }
    if (event.key === 'Escape' && document.activeElement === chatInput && chatReplyTarget) {
      event.preventDefault();
      clearChatReplyTarget({ announce: true, restoreFocus: true });
      return true;
    }
    if (event.key === 'Escape' && document.activeElement === chatInput && chatTarget) {
      event.preventDefault();
      clearChatTarget({ announce: true });
      return true;
    }
    if (
      event.key === 'Escape' &&
      typeof meetingRuntime !== 'undefined' &&
      meetingRuntime &&
      !overlayManager.hasOpenOverlay() &&
      !controlsHelpModal.isOpen() &&
      meetingRuntime.handleEscape?.()
    ) {
      event.preventDefault();
      return true;
    }
    if (
      event.key === 'Escape' &&
      hasActiveInteractiveToast() &&
      !overlayManager.hasOpenOverlay() &&
      !controlsHelpModal.isOpen() &&
      !isEditableTarget(event.target)
    ) {
      event.preventDefault();
      dismissToast();
      return true;
    }
    if (
      event.key === 'Escape' &&
      (clickToMove?.isActive() ||
        (typeof hasPendingGroundClick !== 'undefined' && hasPendingGroundClick)) &&
      !overlayManager.hasOpenOverlay() &&
      !controlsHelpModal.isOpen() &&
      !isEditableTarget(event.target)
    ) {
      event.preventDefault();
      cancelClickToMove();
      return true;
    }
    if (
      event.key === 'Escape' &&
      wayfinding?.isFollowingAny() &&
      !overlayManager.hasOpenOverlay() &&
      !controlsHelpModal.isOpen() &&
      !isEditableTarget(event.target)
    ) {
      event.preventDefault();
      wayfinding.stopFollowing({ reason: 'escape' });
      return true;
    }
    if (
      isEditableTarget(event.target) ||
      controlsHelpModal.isOpen() ||
      inviteShareModal.isOpen() ||
      (typeof quickJumpModal === 'object' && quickJumpModal?.isOpen())
    ) {
      return false;
    }
    if (
      CLICK_CANCEL_KEYS.has(event.code) &&
      (clickToMove?.isActive() ||
        (typeof hasPendingGroundClick !== 'undefined' && hasPendingGroundClick))
    ) {
      cancelClickToMove();
    }
    if (event.code === 'KeyP' && !event.repeat && canUseCharacterShortcuts(event)) {
      event.preventDefault();
      setPhotoMode(!photoMode, { reason: 'keyboard', opener: canvas });
      return true;
    }
    if (event.code === 'KeyC' && !event.repeat && canUseCharacterShortcuts(event)) {
      event.preventDefault();
      toggleCameraView();
      return true;
    }
    if (
      photoMode &&
      !overlayManager.hasOpenOverlay() &&
      !event.repeat &&
      !hasShortcutModifier(event) &&
      (event.code === 'Space' || event.key === 'Enter') &&
      (event.target === document.body || event.target === canvas || event.target === hudTitle)
    ) {
      event.preventDefault();
      void takePhoto();
      return true;
    }
    const activePttKey = typeof getActivePttKey === 'function' ? getActivePttKey() : 'KeyB';
    if (
      event.code === activePttKey &&
      !event.repeat &&
      getSavedMicMode() === 'ptt' &&
      canUseCharacterShortcuts(event)
    ) {
      event.preventDefault();
      if (quietMode) {
        notifyMicUnavailableInQuietMode();
      } else {
        getVoice()?.setPushToTalk(true);
      }
      return true;
    }
    return false;
  }

  window.addEventListener('pointerdown', () => markLocalActivity(), { passive: true });
  window.addEventListener('pointermove', () => markLocalActivity({ throttle: true }), {
    passive: true,
  });
  window.addEventListener('wheel', () => markLocalActivity({ throttle: true }), { passive: true });

  window.addEventListener('keydown', (event) => {
    markLocalActivity();
    if (pttKeyController?.handleKeyDown(event)) return;
    if (handleExtraShortcutKeyDown(event)) return;
    handleShortcutKeyDown(event);
  });
  window.addEventListener('keyup', (event) => {
    keys.delete(event.code);
    if (event.code === getActivePttKey()) getVoice()?.setPushToTalk(false);
  });
  window.addEventListener('blur', clearInput);
  canvas.addEventListener('blur', clearInput);
  window.addEventListener('resize', releaseStick);
  chatInput.addEventListener('focus', () => {
    clearInput();
  });
  function handleBackgroundVisibilityChange() {
    const opts = {
      hidden: document.hidden,
      chatOpen: !chatBody.hidden,
      quietMode: Boolean(quietMode) || self?.status === 'busy',
      status: self?.status,
      isBlocked: (id) => blockedPeers.has(id),
    };
    if (backgroundAlerts) {
      backgroundAlerts.handleVisibilityChange(opts);
    } else if (document.hidden) {
      void ensureBackgroundAlerts().then((ctrl) => ctrl?.handleVisibilityChange(opts));
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearInput();
    afkTracker.handleVisibilityChange(document.hidden);
    if (typeof handleBackgroundVisibilityChange === 'function') handleBackgroundVisibilityChange();
  });

  function releasePadHold(pointerId) {
    const hold = navInput.holds.get(pointerId);
    if (!hold) return;
    clearTimeout(hold.timer);
    navInput.holds.delete(pointerId);
    navInput.held.delete(hold.action);
    delete hold.button.dataset.active;
    if (hold.continuous) {
      navInput.suppressClickButton = hold.button;
    }
    try {
      if (hold.button.hasPointerCapture?.(pointerId)) hold.button.releasePointerCapture(pointerId);
    } catch {}
  }

  function releasePadHolds() {
    for (const pointerId of Array.from(navInput.holds.keys())) releasePadHold(pointerId);
    navInput.held.clear();
    navInput.pendingWalk = null;
    navInput.suppressClickButton = null;
    for (const btn of navPadButtons) delete btn.dataset.active;
  }

  function runPadStep(action) {
    if (!self) return;
    switch (action) {
      case 'turn-left':
        applyTurn(-PAD_TAP_YAW, 0);
        break;
      case 'turn-right':
        applyTurn(PAD_TAP_YAW, 0);
        break;
      case 'look-up':
        applyTurn(0, PAD_TAP_PITCH);
        break;
      case 'look-down':
        applyTurn(0, -PAD_TAP_PITCH);
        break;
      case 'level-view':
        resetCameraPitch();
        break;
      case 'move-forward':
        navInput.pendingWalk = { forward: 1, right: 0, remaining: PAD_TAP_STEP };
        break;
      case 'move-back':
        navInput.pendingWalk = { forward: -1, right: 0, remaining: PAD_TAP_STEP };
        break;
      case 'strafe-left':
        navInput.pendingWalk = { forward: 0, right: -1, remaining: PAD_TAP_STEP };
        break;
      case 'strafe-right':
        navInput.pendingWalk = { forward: 0, right: 1, remaining: PAD_TAP_STEP };
        break;
      case 'zoom-in':
        stepWorldZoom(-1);
        break;
      case 'zoom-out':
        stepWorldZoom(1);
        break;
    }
  }

  function wireNavPadListeners() {
    navPadClose?.addEventListener('click', (event) => {
      const reason = event.detail > 0 ? 'pointer' : 'keyboard';
      overlayManager.close('nav-pad', { reason });
    });
    navRunToggle?.addEventListener('click', (event) => {
      setPadRun(!navInput.padRun);
      releaseHudFocus(event);
    });
    for (const btn of navPadButtons) {
      const action = btn.dataset.navAction;
      btn.addEventListener('pointerdown', (event) => {
        if (
          !self ||
          event.button !== 0 ||
          action === 'level-view' ||
          action === 'zoom-in' ||
          action === 'zoom-out'
        )
          return;
        navInput.suppressClickButton = null;
        if (document.activeElement === chatInput) chatInput.blur();
        try {
          btn.setPointerCapture?.(event.pointerId);
        } catch {}
        const hold = {
          button: btn,
          action,
          continuous: false,
          timer: setTimeout(() => {
            if (!navInput.holds.has(event.pointerId)) return;
            hold.continuous = true;
            navInput.pendingWalk = null;
            navInput.held.add(action);
            btn.dataset.active = 'true';
          }, HOLD_DELAY_MS),
        };
        navInput.holds.set(event.pointerId, hold);
      });
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        btn.addEventListener(type, (event) => releasePadHold(event.pointerId));
      }
      btn.addEventListener('click', () => {
        if (navInput.suppressClickButton === btn) {
          navInput.suppressClickButton = null;
          return;
        }
        runPadStep(action);
      });
    }
  }

  function clearInput() {
    keys.clear();
    releasePadHolds();
    releaseStick();
    releaseLook();
    releaseTouchPttHold('all');
    pttKeyController?.stopCapture({ clearError: true });
    getVoice()?.setPushToTalk(false);
  }

  function moveStick(event) {
    if (stick?.id !== event.pointerId || !joystickThumb) return;
    const dx = event.clientX - stick.x;
    const dy = event.clientY - stick.y;
    const distance = Math.hypot(dx, dy);
    const travel = Math.min(distance / stick.radius, 1);
    const scale = distance > stick.radius ? stick.radius / distance : 1;
    joystickThumb.style.translate = `${dx * scale}px ${dy * scale}px`;
    const deadZone = 0.15;
    stick.speed =
      travel <= deadZone
        ? 0
        : WALK_SPEED + ((RUN_SPEED - WALK_SPEED) * (travel - deadZone)) / (1 - deadZone);
    stick.angle = Math.atan2(dx, -dy);
  }

  function releaseStick() {
    if (!stick) return;
    const { id } = stick;
    stick = undefined;
    if (joystickThumb) joystickThumb.style.translate = '';
    try {
      if (joystick?.hasPointerCapture?.(id)) joystick.releasePointerCapture(id);
    } catch {}
  }

  function wireTouchControlsListeners() {
    touchModeToggle?.addEventListener('click', (event) => {
      setTouchMode(navInput.touchMode === 'pad' ? 'joystick' : 'pad');
      releaseHudFocus(event);
    });
    touchPttButton?.addEventListener('pointerdown', (event) => {
      if (!self || getSavedMicMode() !== 'ptt' || touchPttPointerId !== null || event.button !== 0)
        return;
      event.preventDefault();
      if (document.activeElement === chatInput) chatInput.blur();
      clearTouchPttClickSuppression();
      suppressTouchPttClick = true;
      touchPttToggled = false;
      touchPttPointerId = event.pointerId;
      try {
        touchPttButton.setPointerCapture?.(event.pointerId);
      } catch {}
      activateTouchPtt(() => touchPttPointerId === event.pointerId);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      touchPttButton?.addEventListener(type, (event) => {
        releaseTouchPttHold('pointer', event.pointerId);
      });
    }
    touchPttButton?.addEventListener('keydown', (event) => {
      if (
        !self ||
        getSavedMicMode() !== 'ptt' ||
        hasShortcutModifier(event) ||
        !isTouchPttKey(event)
      ) {
        return;
      }
      event.preventDefault();
      if (event.repeat || touchPttKeyHeld) return;
      clearTouchPttClickSuppression();
      suppressTouchPttClick = true;
      touchPttToggled = false;
      touchPttKeyHeld = true;
      activateTouchPtt(() => touchPttKeyHeld);
    });
    touchPttButton?.addEventListener('keyup', (event) => {
      if (!touchPttKeyHeld || !isTouchPttKey(event)) return;
      event.preventDefault();
      releaseTouchPttHold('keyboard');
    });
    touchPttButton?.addEventListener('blur', () => {
      releaseTouchPttHold('keyboard');
    });
    touchPttButton?.addEventListener('click', () => {
      if (suppressTouchPttClick) {
        clearTouchPttClickSuppression();
        return;
      }
      if (!self || getSavedMicMode() !== 'ptt') return;
      if (touchPttPointerId !== null || touchPttKeyHeld) return;
      if (quietMode) {
        touchPttToggled = false;
        notifyMicUnavailableInQuietMode();
        return;
      }
      touchPttToggled = !touchPttToggled;
      if (touchPttToggled) {
        activateTouchPtt(() => touchPttToggled);
      } else {
        getVoice()?.setPushToTalk(false);
      }
    });
    touchPttButton?.addEventListener('contextmenu', (event) => {
      event.preventDefault();
    });

    joystick?.addEventListener('pointerdown', (event) => {
      if (!self || stick || event.button !== 0 || event.pointerType === 'mouse') return;
      event.preventDefault();
      if (hasActiveOrPendingClickToMove()) cancelClickToMove();
      if (document.activeElement === chatInput) chatInput.blur();
      const rect = joystick.getBoundingClientRect();
      try {
        joystick.setPointerCapture?.(event.pointerId);
      } catch {}
      stick = {
        id: event.pointerId,
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
        radius: (joystick.clientWidth - (joystickThumb?.offsetWidth ?? 0)) / 2,
      };
      moveStick(event);
    });
    joystick?.addEventListener('pointermove', moveStick);
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      joystick?.addEventListener(type, (event) => {
        if (stick?.id === event.pointerId) releaseStick();
      });
    }
  }

  const activeCanvasTouches = new Map();
  let pinchState = null;
  let suppressNextTouchTap = false;

  function getTouchPinchSpan() {
    if (activeCanvasTouches.size < 2) return 0;
    const [first, second] = activeCanvasTouches.values();
    return Math.hypot(second.x - first.x, second.y - first.y);
  }

  function releaseCanvasPointerCapture(pointerId) {
    try {
      if (canvas.hasPointerCapture?.(pointerId)) canvas.releasePointerCapture(pointerId);
    } catch {}
  }

  function clearCanvasTouches() {
    for (const pointerId of activeCanvasTouches.keys()) {
      releaseCanvasPointerCapture(pointerId);
    }
    activeCanvasTouches.clear();
    pinchState = null;
    suppressNextTouchTap = false;
  }

  function releaseLook() {
    lookController.clearPending();
    if (drag) {
      const { id } = drag;
      drag = undefined;
      releaseCanvasPointerCapture(id);
    }
    clearCanvasTouches();
    cancelPendingGroundClick();
    lastGroundClick = null;
    if (document.pointerLockElement === canvas) document.exitPointerLock();
  }

  function applyTurn(dYaw, dPitch = 0) {
    const sens = getLookSensitivity();
    lookController.applyTurn(dYaw * sens, dPitch * sens);
  }

  function resetCameraPitch() {
    lookController.resetPitch();
  }

  function focusAndCaptureCanvasPointer(pointerId) {
    if (document.activeElement === chatInput) chatInput.blur();
    if (document.activeElement instanceof HTMLElement && hud.contains(document.activeElement)) {
      document.activeElement.blur();
    }
    canvas.focus({ preventScroll: true });
    try {
      canvas.setPointerCapture?.(pointerId);
    } catch {}
  }

  function createCanvasDragState(event, pointerType) {
    return {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      startX: event.clientX,
      startY: event.clientY,
      downAt: event.timeStamp || performance.now(),
      pointerType,
      dragged: false,
      pinched: false,
    };
  }

  function canProcessCanvasGroundClick() {
    return Boolean(
      self &&
        !riding &&
        !photoMode &&
        document.pointerLockElement !== canvas &&
        !overlayManager.hasOpenOverlay() &&
        !controlsHelpModal.isOpen() &&
        !inviteShareModal.isOpen() &&
        !quickJumpModal.isOpen() &&
        !districtMap?.isOpen() &&
        pendingMapOpen === null,
    );
  }

  function handleCanvasGroundClick({
    startX,
    startY,
    endX,
    endY,
    downAt,
    upAt,
    dragged,
    pinched,
    pointerType,
  }) {
    if (!clickToMove || !clickToMoveMod) return;
    const gesture = clickToMoveMod.classifyCanvasPointerRelease({
      startX,
      startY,
      endX,
      endY,
      durationMs: upAt - downAt,
      dragged,
      pinched,
      pointerType,
    });
    if (gesture !== 'click') return;
    const pickedVisitor = world?.pickVisitor?.(endX, endY) ?? null;
    if (pickedVisitor) {
      if (isVisitorCardOpen() && activeVisitorCardId === pickedVisitor.id) {
        closeVisitorCard({ restoreFocus: false, announce: true });
      } else {
        openVisitorCard(pickedVisitor.id, {
          anchorX: endX,
          anchorY: endY,
          opener: canvas,
        });
      }
      return;
    }
    const hit = world?.pickGround?.(endX, endY) ?? null;
    if (!hit) return;
    const clickSample = {
      x: endX,
      y: endY,
      at: upAt,
      pointerType,
    };
    const running = clickToMoveMod.isDoubleClickGround(lastGroundClick, clickSample);
    lastGroundClick = clickSample;
    if (sitting) {
      sitting = false;
      self.sitting = false;
      world.setSitting(false);
      dirty = true;
    }
    if (wayfinding?.isFollowingAny()) {
      wayfinding.stopFollowing({ reason: 'manual' });
    }
    const hoverOnClick = pointerType === 'touch' ? null : hit;
    const planned = clickToMove.setTarget(hit, { running, from: self });
    if (!planned) {
      showBlockedGroundFeedback(hit, { hover: hoverOnClick });
      return;
    }
    syncGroundRing({ hover: hoverOnClick, blocked: null });
  }

  canvas.addEventListener('pointerdown', (event) => {
    cancelPendingGroundClick();
    if (
      !self ||
      event.button !== 0 ||
      document.pointerLockElement === canvas ||
      overlayManager.hasOpenOverlay() ||
      controlsHelpModal.isOpen() ||
      inviteShareModal.isOpen() ||
      quickJumpModal.isOpen() ||
      districtMap?.isOpen() ||
      pendingMapOpen !== null
    ) {
      return;
    }
    const pointerType = event.pointerType || 'mouse';
    if (pointerType === 'touch') {
      focusAndCaptureCanvasPointer(event.pointerId);
      activeCanvasTouches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (activeCanvasTouches.size >= 2) {
        lookController.clearPending();
        if (drag) {
          drag.pinched = true;
          drag = undefined;
        }
        suppressNextTouchTap = true;
        lastGroundClick = null;
        syncGroundRing({ hover: null });
        pinchState = { span: getTouchPinchSpan() };
        return;
      }
      if (!drag && !suppressNextTouchTap) {
        if (!clickToMove) void ensureClickToMove();
        void world?.ensureGroundRing?.();
        drag = createCanvasDragState(event, 'touch');
      }
      return;
    }
    if (drag || pinchState) return;
    focusAndCaptureCanvasPointer(event.pointerId);
    if (!clickToMove) void ensureClickToMove();
    void world?.ensureGroundRing?.();
    drag = createCanvasDragState(event, pointerType);
  });
  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement === canvas;
    if (locked) {
      drag = undefined;
      clearCanvasTouches();
      cancelPendingGroundClick();
      syncGroundRing({ hover: null });
    }
    lookHintKey = locked ? 'controls.mouseLook' : 'controls.dragToLook';
    lookHint.textContent = t(lookHintKey);
  });
  document.addEventListener('mousemove', (event) => {
    if (self && document.pointerLockElement === canvas) {
      lookController.queuePointerLook(event.movementX, event.movementY);
    }
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!self || document.pointerLockElement === canvas) return;
    if (event.pointerType === 'touch' && activeCanvasTouches.has(event.pointerId)) {
      activeCanvasTouches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (activeCanvasTouches.size >= 2) {
        const nextSpan = getTouchPinchSpan();
        if (
          pinchState &&
          pinchState.span > 0 &&
          nextSpan > 0 &&
          world &&
          !overlayManager.hasOpenOverlay() &&
          !controlsHelpModal.isOpen() &&
          !inviteShareModal.isOpen() &&
          !quickJumpModal.isOpen() &&
          !districtMap?.isOpen() &&
          pendingMapOpen === null
        ) {
          const deltaY = pinchSpanDeltaToZoomDeltaY(pinchState.span, nextSpan);
          if (deltaY !== 0) {
            const zoomResult = world.adjustCameraZoom(deltaY, 0);
            if (zoomResult) {
              saveCameraSettings(getLocalStorage(), {
                cameraMode: zoomResult.cameraMode,
                zoomDistance: zoomResult.zoomDistance,
              });
              updateCameraUI();
            }
          }
        }
        pinchState = { span: nextSpan };
        return;
      }
    }
    if (drag?.id === event.pointerId) {
      if (!drag.dragged) {
        const thresholdPx =
          drag.pointerType === 'touch' ? TOUCH_DRAG_THRESHOLD_PX : CLICK_DRAG_THRESHOLD_PX;
        const movedPx = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY);
        if (movedPx <= thresholdPx) return;
        drag.dragged = true;
        resetHoverPickCache();
        syncGroundRing({ hover: null });
      }
      lookController.queuePointerLook(event.clientX - drag.x, event.clientY - drag.y);
      drag.x = event.clientX;
      drag.y = event.clientY;
      return;
    }
    if (
      drag ||
      pinchState ||
      riding ||
      photoMode ||
      event.pointerType === 'touch' ||
      overlayManager.hasOpenOverlay()
    ) {
      return;
    }
    const hoverPoseVersion = world?.getCameraPoseVersion?.();
    if (
      event.clientX === lastHoverPickX &&
      event.clientY === lastHoverPickY &&
      hoverPoseVersion !== undefined &&
      hoverPoseVersion === lastHoverPoseVersion
    ) {
      return;
    }
    const now = performance.now();
    if (now - lastHoverPickAt < 28) return;
    lastHoverPickAt = now;
    const hit = world?.pickGround?.(event.clientX, event.clientY) ?? null;
    if (world?.isGroundRingReady?.() !== false) {
      lastHoverPickX = event.clientX;
      lastHoverPickY = event.clientY;
      lastHoverPoseVersion = hoverPoseVersion ?? -1;
    }
    syncGroundRing({ hover: hit });
  });
  canvas.addEventListener('pointerleave', () => {
    resetHoverPickCache();
    if (!drag) syncGroundRing({ hover: null });
  });
  canvas.addEventListener('pointerup', (event) => {
    if (activeCanvasTouches.has(event.pointerId)) {
      activeCanvasTouches.delete(event.pointerId);
      releaseCanvasPointerCapture(event.pointerId);
      if (activeCanvasTouches.size < 2) {
        pinchState = null;
      }
      if (suppressNextTouchTap) {
        if (drag?.id === event.pointerId) drag = undefined;
        if (activeCanvasTouches.size === 0) suppressNextTouchTap = false;
        return;
      }
    }
    if (drag?.id !== event.pointerId) return;
    const activeDrag = drag;
    drag = undefined;
    releaseCanvasPointerCapture(event.pointerId);
    if (!canProcessCanvasGroundClick()) {
      return;
    }
    const capturedGesture = {
      startX: activeDrag.startX,
      startY: activeDrag.startY,
      endX: event.clientX,
      endY: event.clientY,
      downAt: activeDrag.downAt,
      upAt: event.timeStamp || performance.now(),
      dragged: activeDrag.dragged,
      pinched: activeDrag.pinched,
      pointerType: activeDrag.pointerType,
    };
    const needsChunkLoad =
      !clickToMove || !clickToMoveMod || world?.isGroundRingReady?.() === false;
    if (!needsChunkLoad) {
      handleCanvasGroundClick(capturedGesture);
      return;
    }
    if (activeDrag.dragged || activeDrag.pinched) {
      void ensureClickToMove();
      return;
    }
    const capturedSelf = self;
    const token = ++pendingGroundClickToken;
    hasPendingGroundClick = true;
    void Promise.all([ensureClickToMove(), world?.ensureGroundRing?.()]).then(() => {
      if (token !== pendingGroundClickToken) return;
      hasPendingGroundClick = false;
      if (self !== capturedSelf) return;
      if (!clickToMove || !clickToMoveMod) return;
      if (world?.isGroundRingReady?.() === false) return;
      if (!canProcessCanvasGroundClick()) return;
      handleCanvasGroundClick(capturedGesture);
    });
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(type, (event) => {
      if (activeCanvasTouches.has(event.pointerId)) {
        activeCanvasTouches.delete(event.pointerId);
        if (activeCanvasTouches.size < 2) pinchState = null;
        if (activeCanvasTouches.size === 0) suppressNextTouchTap = false;
      }
      if (drag?.id === event.pointerId) drag = undefined;
    });
  }

  function applyAutoWalkStep({ x: x1, north: n1, floor: nextFloor, yaw: nextYaw, moved, running }) {
    self.x = x1;
    self.north = n1;
    self.floor = nextFloor;
    world.setYaw(nextYaw);
    self.angle = nextYaw;
    lookController.syncAimMarker();
    dirty = true;
    markLocalActivity({ throttle: true });
    positionDirty = true;
    cocoAudio.stepMovement(moved, place, running);
    if (moved > 0) {
      completeOnboardingStep('move');
    }
  }

  function walk(dt, time) {
    // Smooth scenic ride synchronization when aboard a Trolley or Cable Car!
    if (riding) {
      const pose = world.transit.getRiderPose(riding);
      self.x = pose.x;
      self.north = pose.north;
      self.floor = pose.floor;

      // Automatic disembark when a stop was requested and the vehicle docks
      if (riding.stopRequested) {
        const dest = world.transit.getDisembarkPlatform(riding);
        if (dest) {
          disembarkRider(dest);
          return;
        }
      }

      // Detect WASD, arrow keys, or touch joystick input while riding and show a rate-limited exit hint
      const rideForward =
        Number(keys.has('KeyW') || keys.has('ArrowUp')) -
        Number(keys.has('KeyS') || keys.has('ArrowDown'));
      const rideRight =
        Number(keys.has('KeyD') || keys.has('ArrowRight')) -
        Number(keys.has('KeyA') || keys.has('ArrowLeft'));
      if ((rideForward || rideRight || stick?.speed > 0) && time - lastRideMoveHintAt >= 3500) {
        lastRideMoveHintAt = time;
        if (motion.paused) {
          const nextName = pose.nextStation
            ? localizeStation(pose.nextStation)
            : pose.nearStation
              ? localizeStation(pose.nearStation)
              : t('transit.nextStationFallback');
          showToast(
            t('toast.reducedMotionTitle'),
            t(
              characterShortcutsEnabled && !coarsePointer.matches
                ? 'toast.reducedMotionTransitDetail'
                : 'toast.reducedMotionTransitPromptDetail',
              { station: nextName },
            ),
          );
        } else if (pose.nearStation) {
          showToast(
            t('toast.rideAtPlatformTitle'),
            t('toast.rideAtPlatformDetail', { station: localizeStation(pose.nearStation) }),
          );
        } else if (riding.stopRequested) {
          const nextName = pose.nextStation
            ? localizeStation(pose.nextStation)
            : t('transit.nextStationFallback');
          showToast(
            t('toast.stopRequestedTitle'),
            t('toast.rideStopRequestedDetail', { station: nextName }),
          );
        } else {
          const nextName = pose.nextStation
            ? localizeStation(pose.nextStation)
            : t('transit.nextStationFallback');
          showToast(
            t('toast.ridingTransitTitle'),
            t('toast.ridingTransitDetail', { station: nextName }),
          );
        }
      }

      if (time - lastMove >= 75) {
        if (socket?.readyState === WebSocket.OPEN) {
          socket.send(
            JSON.stringify({
              type: 'transit',
              mode: 'ride',
              x: self.x,
              north: self.north,
              floor: self.floor,
              angle: self.angle,
            }),
          );
        }
        lastMove = time;
        updatePlace();
      }
      return;
    }

    const forward =
      Number(keys.has('KeyW') || keys.has('ArrowUp') || navInput.held.has('move-forward')) -
      Number(keys.has('KeyS') || keys.has('ArrowDown') || navInput.held.has('move-back'));
    const right =
      Number(keys.has('KeyD') || navInput.held.has('strafe-right')) -
      Number(keys.has('KeyA') || navInput.held.has('strafe-left'));
    const hasManualMove = Boolean(forward || right || stick?.speed);
    const hasArrowTurn = keys.has('ArrowLeft') || keys.has('ArrowRight');
    if (hasManualMove) {
      navInput.pendingWalk = null;
    }
    if (
      (hasManualMove || hasArrowTurn || navInput.pendingWalk) &&
      hasActiveOrPendingClickToMove()
    ) {
      cancelClickToMove();
    }
    if ((hasManualMove || navInput.pendingWalk) && wayfinding?.isFollowingAny()) {
      wayfinding.stopFollowing({ reason: 'manual' });
    }
    if (dt && (hasManualMove || navInput.pendingWalk)) {
      if (sitting) {
        sitting = false;
        self.sitting = false;
        world.setSitting(false);
        dirty = true;
      }
      const usingStick = stick?.speed > 0;
      const running = keys.has('ShiftLeft') || keys.has('ShiftRight') || navInput.padRun;
      let angle;
      let speed;
      let distance;
      if (hasManualMove) {
        angle = world.yaw + (usingStick ? stick.angle : Math.atan2(right, forward));
        speed = usingStick ? stick.speed : running ? RUN_SPEED : WALK_SPEED;
        distance = dt * speed;
      } else {
        angle = world.yaw + Math.atan2(navInput.pendingWalk.right, navInput.pendingWalk.forward);
        speed = running ? RUN_SPEED : WALK_SPEED;
        distance = Math.min(dt * speed, navInput.pendingWalk.remaining);
      }
      const { x, north, floor } = self;
      const step = resolveSlidingStep(x, north, floor, angle, distance, moveFloor);
      if (step) {
        const isRunning = speed > WALK_SPEED + 0.6;
        self.x = step.x;
        self.north = step.north;
        self.floor = step.floor;
        dirty = true;
        markLocalActivity({ throttle: true });
        positionDirty = true;
        cocoAudio.stepMovement(step.moved, place, isRunning);
        if (step.moved > 0) {
          completeOnboardingStep('move');
        }
        if (!hasManualMove && navInput.pendingWalk) {
          navInput.pendingWalk.remaining -= distance;
          if (navInput.pendingWalk.remaining <= 1e-4) navInput.pendingWalk = null;
        }
      } else if (!hasManualMove) {
        navInput.pendingWalk = null;
      }
    } else if (dt && wayfinding?.isFollowingAny() && !sitting) {
      if (hasActiveOrPendingClickToMove()) cancelClickToMove();
      wayfinding.stepFollow({
        dt,
        time,
        moveFloor,
        resolveSlidingStep,
        canStand,
        walkSpeed: WALK_SPEED,
        runSpeed: RUN_SPEED,
        onStepMoved: applyAutoWalkStep,
      });
    } else if (dt && clickToMove?.isActive() && !sitting) {
      clickToMove.step({
        dt,
        self,
        currentYaw: world.yaw,
        canTurn: !drag?.dragged && !world.selfieOrbit,
        onStepMoved: applyAutoWalkStep,
        onArrived: () => {
          syncGroundRing();
        },
        onStalled: (stalledTarget) => {
          showBlockedGroundFeedback(stalledTarget);
        },
      });
    }
    if (dirty && time - lastMove >= 55 && socket?.readyState === WebSocket.OPEN) {
      const { x, north, angle } = self;
      socket.send(
        JSON.stringify({
          type: 'move',
          x: quantizeMoveCoord(x),
          north: quantizeMoveCoord(north),
          angle: quantizeMoveCoord(angle),
          sitting,
        }),
      );
      dirty = false;
      lastMove = time;
      if (positionDirty) {
        positionDirty = false;
        updatePlace();
      }
    }
  }

  function applyContinuousLook(dt) {
    if (!dt) {
      lookController.flushFrame();
      return;
    }
    const yawDir =
      Number(keys.has('ArrowRight') || navInput.held.has('turn-right')) -
      Number(keys.has('ArrowLeft') || navInput.held.has('turn-left'));
    const pitchDir =
      Number(keys.has('PageUp') || navInput.held.has('look-up')) -
      Number(keys.has('PageDown') || navInput.held.has('look-down'));
    lookController.flushFrame({
      yawDelta: yawDir * HOLD_YAW_SPEED * dt * getLookSensitivity(),
      pitchDelta: pitchDir * HOLD_PITCH_SPEED * dt * getLookSensitivity(),
    });
  }
  function refreshHudLocationLocale() {
    if (self) {
      place = undefined;
      updatePlace();
      if (world) checkInteractions();
    } else {
      const start = localizeRegion('Marigold Bridge');
      locationLabel.textContent = start.location;
      routeName.textContent = start.caption;
    }
  }

  function applyHudLocale() {
    if (micDeviceSelect?.options[0]?.value === '') {
      micDeviceSelect.options[0].textContent = t('hud.defaultMic');
    }
    if (speakerDeviceSelect?.options[0]?.value === '') {
      speakerDeviceSelect.options[0].textContent = t('hud.defaultSpeaker');
    }
    if (speakerTestButton) {
      const speakerTestText =
        speakerTestButton.dataset.state === 'playing'
          ? t('hud.speakerTestPlaying')
          : t('hud.speakerTest');
      speakerTestButton.textContent = speakerTestText;
    }
    lookHint.textContent = t(lookHintKey);
    updateAudioButton();
    updateVoiceButton();
    renderMusicDuckingStatus();
    updateQuietModeUI();
    updateLiveCaptionsUI();
    updateDesktopAlertsUI();
    if (backgroundAlerts) {
      backgroundAlerts.syncDocumentTitle();
    } else {
      document.title = t('doc.title');
    }
    updateRaiseHandUI();
    updateCameraUI();
    updatePhotoUI();
    updateTouchModeButton();
    privateZoneHud.refreshLocale();
    activeSpeakerHud.refreshLocale();
    webcamRuntime?.refreshLocale();
    updateCameraButton();
    liveCaptions?.hud.refreshLocale();
    liveCaptions?.capture.refreshLocale();
    showMic(micState, micMessage, micMessageKey);
    syncHudMicModeOptionLabel();
    pttKeyController?.sync();
    updateMicHint();
    updateShortcutsUI();
    setChatOpen(!chatBody.hidden);
    refreshChatLocale();
    syncEmoteSelfBadge();
    renderConnectionBanner();
    renderConnectionQuality();
    wayfinding?.refreshLocale?.();
    lastPromptKey = '';
    lastEtaText = '';
    if (self) {
      updatePresence({ syncMap: false });
      syncOpenVisitorCard();
    }
    refreshHudLocationLocale();
    refreshInteractiveToastLocale();
    districtMap?.refreshLocale?.();
    controlsHelpModal.getInstance()?.refreshDiagnostics?.();
    controlsHelpModal.getInstance()?.syncPttKey?.();
    if (inviteShareModal.isOpen()) {
      inviteShareModal.getInstance()?.refresh?.();
    }
    if (quickJumpModal.isOpen()) {
      quickJumpModal.getInstance()?.refresh?.();
    }
    updateHudRoomBadge();
    syncRoomModerationUI();
    onboardingChecklist?.refreshLocale();
    onboardingBodyScrollObserver?.sync();
  }

  function refreshHudDistrictLocale() {
    if (self) {
      privateZoneHud.refreshLocale();
    }
    refreshHudLocationLocale();
    districtMap?.refreshLocale?.();
    world?.refreshLocale?.();
    updateInvitePreview();
  }

  // Initialize post-entry progress, minimap, and HUD controls before joining.
  const saved = loadProgress(
    new Set(spots.map((s) => s.id)),
    new Set(events.map((e) => e.id)),
    undefined,
    {
      validNpcIds: new Set(npcs.map((n) => n.id)),
      validAlebrijeIds: new Set(alebrijes.map((a) => a.id)),
    },
  );
  for (const id of saved.spots) discoveredSpots.add(id);
  for (const id of saved.events) triggeredEvents.add(id);
  for (const id of saved.npcs) metNpcs.add(id);
  world.npcs?.syncMetNpcs?.(metNpcs);
  for (const id of saved.alebrijes) spottedAlebrijes.add(id);
  drawMap();
  syncVolumeControls();
  syncCameraControls();
  syncGraphicsControls();
  syncAudioProcessingControls();
  syncVoiceRangeHalo();
  applyHudLocale();
  if (coarsePointer.matches) {
    void ensureTouchControls();
  }
  if (getVoice()) {
    void refreshAudioDevices();
  } else if (speakerDeviceSelect && speakerUnsupported) {
    const supported = Boolean(cocoAudio.supportsOutputDevice);
    speakerDeviceSelect.hidden = !supported;
    speakerUnsupported.hidden = supported;
  }
  // Warm the offline- and permission-critical banners once the browser is idle so
  // they stay available even when the network or microphone permission drops.
  if (typeof window !== 'undefined' && typeof requestIdleCallback === 'function') {
    requestIdleCallback(
      () => {
        void ensureConnectionBanner().then(() => ensureMicRecovery());
      },
      { timeout: 1500 },
    );
  }

  return {
    join(name, { earlyJoin = null, passcode = '', admissionToken = '' } = {}) {
      sessionName = name;
      resumeToken = null;
      connectRoom(name, { isReconnect: false, earlyJoin, passcode, admissionToken });
    },
    hasActiveSocket() {
      return Boolean(socket);
    },
    getSocket() {
      return socket;
    },
    hasSelf() {
      return Boolean(self);
    },
    getQuietMode() {
      return quietMode;
    },
    getBlockedPeers() {
      return blockedPeers;
    },
    syncVoiceSpatial(activeVoice) {
      if (self) {
        activeVoice.updateSpatial(
          { x: self.x, north: self.north, floor: self.floor, yaw: world?.yaw ?? 0 },
          others,
        );
      }
    },
    releaseHudFocus,
    showMic,
    showToast,
    showMutedSpeechWarning,
    renderMicStatus,
    updateVoiceButton,
    onVoiceSpeaking(speaking) {
      localVoiceSpeaking = Boolean(speaking);
      if (speaking) markLocalActivity();
      if (self) applyVoiceState(self.id, self.mic, speaking);
      syncMusicDucking();
    },
    clearDeniedMicError() {
      if (micMessageKey !== 'voice.denied') return false;
      micMessage = '';
      micMessageKey = null;
      return true;
    },
    renderMicLevel(level, options) {
      hudMicLevelRenderer?.render(level, options);
    },
    renderHudMicTestUI({ active, pending, noteText, tone }) {
      if (!micTestToggle) return;
      syncToggleButton(micTestToggle, {
        pressed: active,
        state: pending ? 'pending' : active ? 'on' : 'off',
        label: t('hud.micTest'),
        labelEl: micTestLabel,
        ariaLabel: null,
        describedBy: noteText ? 'mic-test-status' : null,
      });
      if (!micTestStatus) return;
      if (!noteText) {
        micTestStatus.hidden = true;
        micTestStatus.textContent = '';
        delete micTestStatus.dataset.tone;
      } else {
        micTestStatus.hidden = false;
        if (tone) micTestStatus.dataset.tone = tone;
        else delete micTestStatus.dataset.tone;
        micTestStatus.textContent = noteText;
      }
    },
    renderHudSpeakerStatus() {
      if (!speakerStatus) return;
      const statusKey = bridge.getSpeakerStatusKey?.();
      if (!statusKey) {
        speakerStatus.hidden = true;
        speakerStatus.textContent = '';
        delete speakerStatus.dataset.tone;
      } else {
        speakerStatus.hidden = false;
        speakerStatus.dataset.tone = 'warning';
        speakerStatus.textContent = t(statusKey);
      }
    },
    setHudSpeakerDeviceValue(value) {
      if (speakerDeviceSelect) speakerDeviceSelect.value = value;
    },
    setHudMicDeviceValue(value) {
      if (micDeviceSelect) micDeviceSelect.value = value;
    },
    setHudSpeakerSupport(supported) {
      if (speakerDeviceSelect) speakerDeviceSelect.hidden = !supported;
      if (speakerUnsupported) speakerUnsupported.hidden = supported;
    },
    populateHudMicDevices(devices, defaultLabel, activeId) {
      if (!micDeviceSelect) return;
      bridge.populateAudioDeviceSelect(micDeviceSelect, devices, defaultLabel, activeId);
    },
    populateHudOutputDevices(devices, defaultLabel, activeId) {
      if (!speakerDeviceSelect) return;
      bridge.populateAudioDeviceSelect(speakerDeviceSelect, devices, defaultLabel, activeId);
    },
    populateHudCameraDevices(devices, defaultLabel, activeId) {
      if (!webcamDeviceSelect) return;
      bridge.populateAudioDeviceSelect(webcamDeviceSelect, devices, defaultLabel, activeId);
    },
    setHudSpeakerTestButtonState(playing, label) {
      if (!speakerTestButton) return;
      if (playing) speakerTestButton.dataset.state = 'playing';
      else delete speakerTestButton.dataset.state;
      speakerTestButton.textContent = label;
    },
    onMicModeChanged(mode) {
      if (micModeSelect) micModeSelect.value = mode;
      if (mode !== 'ptt') {
        releaseTouchPttHold('all');
        pttKeyController?.stopCapture({ clearError: true });
      }
      pttKeyController?.sync();
      updateMicHint();
      syncTouchPttUI();
    },
    syncMicModeOptionLabel: syncHudMicModeOptionLabel,
    onMotionChanged() {
      syncVoiceRangeHalo();
      if (self && world) checkInteractions();
    },
    onStationChime(tr, st) {
      if (self && Math.hypot(self.x - st.platform[0], self.north - st.platform[1]) < 32) {
        playBell();
        if (riding?.vehicle === tr && !riding.stopRequested) {
          showToast(
            t('toast.stationArrivedTitle', { station: localizeStation(st) }),
            t('toast.stationArrivedDetail'),
          );
        }
      }
    },
    onRenderPaused() {
      cancelPhotoCountdown();
      updatePhotoUI();
    },
    onRenderResumed() {
      updatePhotoUI();
    },
    isHudRoomSwitcherOpen() {
      return Boolean(hudRoomSwitcher?.open);
    },
    renderHudRoomSwitcher(options) {
      hudRoomController?.render(options);
    },
    getMicTrigger() {
      return micButton;
    },
    isMicLocked() {
      return isRoomMicsLockedForSelf();
    },
    notifyMicLocked() {
      notifyMicLockedByHost();
    },
    notifyVoiceLoadError(onRetry = null) {
      if (self) {
        pendingVoiceLoadError = null;
        showVoiceLoadErrorToast(onRetry);
      } else {
        pendingVoiceLoadError =
          onRetry ?? (() => void initVoiceForConnection(socket, { trigger: micButton }));
      }
    },
    clearVoiceLoadError() {
      pendingVoiceLoadError = null;
    },
    applyLocale: applyHudLocale,
    refreshDistrictLocale: refreshHudDistrictLocale,
    onVoiceDrop: handleVoiceBackpressure,
    onVoiceTransmitChange() {
      if (liveCaptionsEnabled && !quietMode) {
        void ensureLiveCaptions().then((lc) => lc?.capture.sync());
      } else {
        liveCaptions?.capture.sync();
      }
    },
    onVoiceMicFallback() {
      liveCaptions?.capture.restart();
    },
    dispose() {
      meetingSessionGeneration += 1;
      meetingBuffer.clear();
      clearDeferredOnboarding();
      privateZoneHud.reset();
      liveCaptions?.hud.reset();
      liveCaptions?.capture.close();
      chatLogLiveRegion.destroy();
      cleanupHudStackScrollObserver();
      cleanupOnboardingBodyScrollObserver();
    },
    tickFrame(dt, time) {
      executeTickStep({
        dt,
        time,
        motion,
        self,
        riding,
        modalOpen: overlayManager.hasRenderPausingOverlay(),
        world,
        districtMap,
        wayfinding,
        cocoAudio,
        voice: getVoice(),
        others,
        applyContinuousLook,
        walk,
        shouldCheckInteractions: (now) => {
          if (now - lastInteractionCheck >= 150) {
            lastInteractionCheck = now;
            syncWebcamProximity();
            return true;
          }
          return false;
        },
        checkInteractions,
      });
    },
  };
}
