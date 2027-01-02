import {
  getChatAttachmentBadgeLabel,
  isAllowedChatImageMime,
  normalizeChatAttachmentAlt,
  sanitizeChatAttachmentFilename,
} from '../shared/chat-attachments.js';
import { MAX_GROUP_DM_RECIPIENTS } from '../shared/chat-dm.js';
import {
  CHAT_PIN_LIMIT,
  CHAT_SNIPPET_MAX_LENGTH,
  computeReactionAudio,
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
  HOLD_PITCH_SPEED,
  HOLD_YAW_SPEED,
  MOVE_SEND_INTERVAL_MS,
} from '../shared/movement-constants.js';
import {
  alebrijes,
  benches,
  canStand,
  events,
  findStandableOffset,
  floorAt,
  getFloorBounds,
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
import {
  enclosuresMatch,
  isEnclosedLocation,
  quantizeMoveCoord,
} from '../shared/navigation-shared.js';
import {
  formatStatusRemaining,
  normalizeCustomStatusEmoji,
  normalizeCustomStatusText,
  normalizePresenceStatus,
  normalizeStatusExpiresAt,
  projectVisitorAvailability,
  resolveEffectivePresence,
} from '../shared/presence.js';
import {
  hasVisitorProfile,
  normalizeVisitorProfile,
  visitorProfilesEqual,
} from '../shared/profile.js';
import { DEFAULT_ROOM_ID, isAutoOverflowRoom, isOverflowRoomId } from '../shared/rooms.js';
import {
  BENCH_SIT_MAX_HORIZONTAL,
  BENCH_SIT_MAX_VERTICAL,
  computeBenchSlotPose,
  normalizeSitDrop,
  STANDARD_SIT_BODY_DROP,
} from '../shared/seating.js';
import {
  FULL_VOLUME_METRES,
  resolvePrivateVoiceZone,
  resolveSpotlightVoiceZone,
  SILENT_METRES,
} from '../shared/voice.js';
import { formatToastAnnouncement } from './announcer.js';
import { createZonePresetHysteresis, resolveZoneAtmospherePreset } from './atmosphere-presets.js';
import { syncToggleButton } from './audio-check-ui.js';
import { bindBlurPrefetchIntent } from './blur-prefetch.js';
import {
  CAMERA_ZOOM_BUTTON_DELTA_Y,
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
  resolveChatDraftKey,
  resolveDmThread,
  serializeChatChannelMutes,
} from './chat-channels.js';
import {
  buildMentionNames,
  CHAT_MAX_LENGTH,
  CHAT_MAX_LINES,
  CHAT_SCROLL_BOTTOM_THRESHOLD,
  findAdjacentChatLineControl,
  findFocusableChatLineControl,
  formatChatValidationError,
  formatTypingIndicator,
  getChatValidationErrorKey,
  getChatValidationErrorParams,
  isChatNearBottom,
  populateChatLine,
  refreshChatLogLocale,
  renderChatHistoryFragment,
  resolveChatLandmarkWarp,
  setChatEditError,
  shouldAutoScrollChat,
  syncAutoGrowTextarea,
  syncChatComposerBudget,
  syncChatLineReactions,
  tokenizeChatText,
  validateChatText,
} from './chat-format.js';
import {
  countVoiceRangePeers,
  createChatScopeRenderState,
  syncChatScopeControls,
} from './chat-scope.js';
import { createRttProbe } from './connection-quality.js';
import { formatCooldownClock } from './cooldown-clock.js';
import { createDeferredLoader, showDeferredLoadError } from './deferred-loader.js';
import { computeEmotePickerPosition } from './emote-picker-position.js';
import { setFieldErrorState } from './field-error.js';
import {
  createBackgroundInertController,
  getFocusableWithin,
  preserveFocusAcrossUpdate,
  restoreFocusBeforeHide,
  setElementHidden,
  wireFocusTrap,
} from './focus.js';
import {
  applyVoiceStateUpdate,
  createHudOverlayManager,
  createPhotoModeController,
  createPresenceAlertQueue,
  createShortcutDispatcher,
  createSoloBannerController,
  isEditableTarget,
  releaseHudFocusOnClick,
  syncLazyOverlayTriggers,
} from './hud-controls.js';
import {
  buildChatSendPayload,
  buildChatTargetFromRecipients,
  createChatMuteUiController,
  createHudDeferredUi,
  formatPartialDeliveryNotice,
  getChatTargetRecipients,
  renderChatDmThreadChips,
  resolveDmPartnerSelection,
  resolveDmReplySelection,
  resolveReconnectedTargetRecipients,
  resolveRemovedTargetRecipient,
} from './hud-deferred-ui.js';
import {
  getLocale,
  hasDistrictKoData,
  hasLocaleData,
  hasLocaleMessages,
  hasNpcDialogue,
  loadDistrictKo,
  loadLocaleData,
  loadLocaleMessages,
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
import { createScalarSpeedEnvelope } from './movement-envelope.js';
import { observeNameplateViewport } from './nameplate-viewport.js';
import {
  applySinglePeerPresenceUpdate,
  createAfkTracker,
  createPresenceCountdownController,
  PRESENCE_ANNOUNCE_DEDUPE_KEY,
  PRESENCE_MIC_PROMPT_TOAST_KEY,
  resolveAfkReturnMicPrompt,
  resolveJoinMicAction,
  resolveOfflineReconnectPresence,
  resolveOfflineReconnectProfile,
  resolvePresenceAutoMute,
  syncPresenceSummary,
} from './presence.js';
import {
  DEFAULT_PTT_KEY,
  formatPttKeyLabel,
  isValidPttKeyCode,
  parseSavedPttKey,
  RESERVED_PTT_KEYS,
} from './ptt-key.js';
import { createReconnectController } from './reconnect.js';
import { closeRoomSocketGracefully, openRoomWebSocket } from './room-occupancy.js';
import { createRoomTopicNoticeController } from './room-topic-notice.js';
import { createSearchFieldController } from './search-field.js';
import {
  loadSavedRooms,
  loadSessionPreferences,
  parseSavedHomeSpotId,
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
import { createVoiceIcon, createVoiceIconGroup } from './voice-badge.js';
import {
  countVisitorsInVoiceRange,
  DEFAULT_PRIVATE_VOICE_ZONES,
  DEFAULT_SPOTLIGHT_VOICE_ZONES,
} from './voice-range.js';
import { createVoiceZoneShellController } from './voice-zone-shell.js';

export { createVoiceZoneShellController };

function createMeetingPacketBuffer() {
  let welcomeSnapshot = null;
  const queuedPackets = [];
  return {
    setWelcomeSnapshot(snapshot, receivedAt = Date.now()) {
      welcomeSnapshot = snapshot ? { ...snapshot, receivedAt } : null;
      queuedPackets.length = 0;
    },
    enqueue(packet, { receivedAt = Date.now(), allowFeedback = false } = {}) {
      if (!packet || typeof packet !== 'object') return false;
      const spotId =
        typeof packet.spotId === 'string' && packet.spotId ? packet.spotId : '__unknown__';
      if (queuedPackets.length >= 256) queuedPackets.shift();
      queuedPackets.push({ spotId, packet, receivedAt, allowFeedback: Boolean(allowFeedback) });
      return true;
    },
    getBufferedPresenterId(spotId) {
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
    },
    clear() {
      welcomeSnapshot = null;
      queuedPackets.length = 0;
    },
    drain() {
      const drained = { welcomeSnapshot, packets: queuedPackets.splice(0, queuedPackets.length) };
      welcomeSnapshot = null;
      return drained;
    },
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
    voiceTranscriptDrawer = null,
    voiceTranscriptList = null,
    hudStack = null,
    isHudStackScrollable = undefined,
  } = {},
) {
  if (!target || (typeof Node !== 'undefined' && !(target instanceof Node))) {
    return false;
  }
  const wheelIgnoreHost =
    typeof target.closest === 'function'
      ? target.closest('[data-world-wheel-ignore]')
      : typeof target.parentElement?.closest === 'function'
        ? target.parentElement.closest('[data-world-wheel-ignore]')
        : null;
  if (
    wheelIgnoreHost &&
    !wheelIgnoreHost.hidden &&
    wheelIgnoreHost.getAttribute?.('data-world-wheel-ignore') !== 'false'
  ) {
    return true;
  }
  if (chatLog?.contains?.(target) || chatMentionPopover?.contains?.(target)) {
    return true;
  }
  if (
    (meetingSlideBody && !meetingSlideBody.hidden && meetingSlideBody.contains?.(target)) ||
    (meetingTimerBody && !meetingTimerBody.hidden && meetingTimerBody.contains?.(target)) ||
    (meetingPollBody && !meetingPollBody.hidden && meetingPollBody.contains?.(target)) ||
    (meetingBoardBody && !meetingBoardBody.hidden && meetingBoardBody.contains?.(target)) ||
    (voiceTranscriptDrawer &&
      !voiceTranscriptDrawer.hidden &&
      voiceTranscriptDrawer.contains?.(target)) ||
    (voiceTranscriptList &&
      !voiceTranscriptList.hidden &&
      !voiceTranscriptDrawer?.hidden &&
      voiceTranscriptList.contains?.(target))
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

export function resolveChatReplyTargetPreview(entry, tFn = (key) => key) {
  const rawText = typeof entry?.text === 'string' ? entry.text.trim() : '';
  const att = entry?.attachment && typeof entry.attachment === 'object' ? entry.attachment : null;
  const isImage = att
    ? att.kind
      ? att.kind === 'image'
      : !att.mimeType || isAllowedChatImageMime(att.mimeType)
    : false;
  const isFile = Boolean(att && !isImage);
  const altText = att ? normalizeChatAttachmentAlt(att.alt) : '';
  const filename =
    att && typeof att.filename === 'string' && att.filename.trim()
      ? sanitizeChatAttachmentFilename(att.filename, att.mimeType)
      : '';
  const attachmentBadge = isFile ? getChatAttachmentBadgeLabel(att.mimeType, filename) : '';
  if (rawText) {
    return {
      text: truncateChatSnippet(rawText, CHAT_SNIPPET_MAX_LENGTH),
      fallbackKey: null,
      attachmentBadge,
    };
  }
  if (altText) {
    return {
      text: truncateChatSnippet(altText, CHAT_SNIPPET_MAX_LENGTH),
      fallbackKey: null,
      attachmentBadge,
    };
  }
  if (filename) {
    return {
      text: truncateChatSnippet(filename, CHAT_SNIPPET_MAX_LENGTH),
      fallbackKey: null,
      attachmentBadge,
    };
  }
  if (isFile) {
    return {
      text: truncateChatSnippet(tFn('chat.fileAltFallback'), CHAT_SNIPPET_MAX_LENGTH),
      fallbackKey: 'chat.fileAltFallback',
      attachmentBadge,
    };
  }
  if (isImage) {
    return {
      text: truncateChatSnippet(tFn('chat.imageAltFallback'), CHAT_SNIPPET_MAX_LENGTH),
      fallbackKey: 'chat.imageAltFallback',
      attachmentBadge: '',
    };
  }
  return {
    text: '',
    fallbackKey: null,
    attachmentBadge: '',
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
    onRoomLockedLanding,
    onRoomJoined,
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
    getSavedWebcamHideIncomingVideo,
    setSavedWebcamHideIncomingVideo,
    getSavedWebcamBlur,
    setSavedWebcamBlur,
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
  observeNameplateViewport({
    topBar: hud?.querySelector?.('.top-bar') ?? null,
    hud,
  });

  const hudTitle = get('hud-title');

  const hudRoomSwitcher = get('hud-room-switcher');
  const hudRoomSummary = get('hud-room-trigger');
  const hudRoomLabel = get('hud-room-label');
  let rosterSoloInvite = null;
  const presenceCard = get('presence-menu') ?? hudRoomSwitcher;
  const presenceSummary = presenceCard?.querySelector('summary') ?? hudRoomSummary;
  const hudInviteButton = get('hud-invite-btn');
  const quickJumpTrigger = get('quick-jump-trigger');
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
  const pendingKnocksById = new Map();
  const presenceStatusSr = get('presence-status-sr');
  let selectedStatusDuration = 'none';
  let presenceDirtyOffline = false;
  let profileDirtyOffline = false;
  let profileSaveState = null;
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
  let settingsPhotoButton = null;
  let photoController = null;
  const chatTabpanel = get('chat-tabpanel');
  const chatLog = get('chat-log');
  const chatLogLiveRegion = createChatLogLiveRegionController(chatLog);
  const chatEmpty = get('chat-empty');
  const chatJumpLatest = get('chat-jump-latest');
  const chatTyping = get('chat-typing');
  const chatDmPrompt = get('chat-dm-prompt');
  const chatDmAdd = get('chat-dm-add');
  const chatTabAll = get('chat-tab-all');
  const chatTabRoom = get('chat-tab-room');
  const chatTabNearby = get('chat-tab-nearby');
  const chatTabNearbyLabel = get('chat-tab-nearby-label');
  const chatTabDm = get('chat-tab-dm');
  const chatTabRoomBadge = get('chat-tab-room-badge');
  const chatTabNearbyBadge = get('chat-tab-nearby-badge');
  const chatTabDmBadge = get('chat-tab-dm-badge');
  const chatTabRoomDraft = get('chat-tab-room-draft');
  const chatTabNearbyDraft = get('chat-tab-nearby-draft');
  const chatTabDmDraft = get('chat-tab-dm-draft');
  const chatSearchInput = get('chat-search');
  const chatSearchClear = get('chat-search-clear');
  const chatDmThreads = get('chat-dm-threads');
  let chatPinnedBarController = null;
  const chatTargetWrap = get('chat-target-wrap');
  const chatTargetBar = get('chat-target');
  const chatTargetChips = get('chat-target-chips');
  const chatTargetLabel = get('chat-target-label');
  const chatTargetClear = get('chat-target-clear');
  let chatRecipientPicker = null;
  let chatReplyTargetBar = document.getElementById?.('chat-reply-target') ?? null;
  let chatReplyTargetLabel = null;
  let chatReplyTargetBadge = null;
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
  const chatEmojiToggle = get('chat-emoji-toggle');
  const chatSubmit = chatForm.querySelector('button[type="submit"]');
  const chatStatus = get('chat-status');
  const chatBody = get('chat-body');
  let chatCharCount = get('chat-char-count');
  if (!chatCharCount && chatBody && chatForm) {
    chatCharCount = document.createElement('p');
    chatCharCount.id = 'chat-char-count';
    chatCharCount.className = 'chat-char-count';
    chatCharCount.hidden = true;
    chatBody.insertBefore(chatCharCount, chatStatus);
  }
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
  const danceBtn = get('dance-btn');
  const emotePickerToggle = get('emote-picker-toggle');
  const emotePickerPopover = get('emote-picker-popover');
  const raiseHandBtn = get('raise-hand-btn');
  const raiseHandLabel = get('raise-hand-label');
  const emoteSelfBadge = get('emote-self-badge');
  let touchControlsController = null;
  let touchModeToggle = null;
  let navPad = null;
  let navPadController = null;
  let navPadToggle = null;
  let pendingNavPadOpen = null;

  const micButton = get('mic-toggle');
  const micLabel = get('mic-label');
  const cameraButton = get('camera-toggle');
  const cameraLabel = get('camera-label');
  const webcamBubbleStrip = get('webcam-bubble-strip');
  let cameraRecovery = null;
  let cameraRecoveryTitle = null;
  let cameraRecoverySteps = null;
  let cameraRetryButton = null;
  let cameraDismissButton = null;
  let webcamBlurGate = null;
  let cameraRecoveryListenersBound = false;
  let webcamDeviceSelect = null;
  let settingsWebcamPreviewSubscriber = null;
  let unsubscribeSettingsWebcamPreview = null;
  const micStatus = get('mic-status');
  const megaphoneButton = get('megaphone-toggle');
  const megaphoneLabel = get('megaphone-label');
  const audioButton = get('audio-toggle');
  const audioLabel = get('audio-label');
  const voiceButton = get('voice-toggle');
  const voiceLabel = get('voice-label');
  const captionsButton = get('captions-toggle');
  const captionsLabel = get('captions-label');
  const ghostButton = get('ghost-toggle');
  const ghostModePill = get('ghost-mode-pill');
  const ghostModeLabel = get('ghost-mode-label');
  const ghostHint = get('ghost-hint');
  let voiceCaptionsTray = null;
  let voiceCaptionsList = null;
  let voiceCaptionsLive = null;
  const privateZoneBadge = get('private-zone-badge');
  const privateZoneLabel = get('private-zone-label');
  const spotlightZoneBadge = get('spotlight-zone-badge');
  const spotlightZoneLabel = get('spotlight-zone-label');
  let activeSpeakerPill = null;
  const walkHint = get('walk-hint');
  const micHint = get('mic-hint');
  const charShortcutHints = Array.from(
    document.querySelectorAll('.controls [data-char-shortcut-hint]'),
  );
  const micHintWrapper = micHint?.closest('[data-char-shortcut-hint]') ?? null;

  const audioSettings = get('audio-settings');
  const audioSettingsSummary = audioSettings?.querySelector('summary') ?? null;
  let settingsPopoverController = null;
  let respawnEnabled = true;
  let controlsHelpToggle = null;
  let pttKeyController = null;
  const rawSavedPttKey = readStorage(AUDIO_STORAGE_KEYS.pttKey);
  const migratedInvalidPttKey =
    typeof rawSavedPttKey === 'string' &&
    rawSavedPttKey.length > 0 &&
    !isValidPttKeyCode(rawSavedPttKey)
      ? rawSavedPttKey
      : null;
  let activePttKey = parseSavedPttKey(rawSavedPttKey);
  if (migratedInvalidPttKey) {
    writeStorage(AUDIO_STORAGE_KEYS.pttKey, activePttKey);
  }
  let pttMigrationNotice = migratedInvalidPttKey
    ? (() => {
        const key = formatPttKeyLabel(DEFAULT_PTT_KEY);
        if (migratedInvalidPttKey === 'KeyG') {
          return {
            titleKey: 'hud.pttKeyMigratedTitle',
            detailKey: 'hud.pttKeyMigratedGhost',
            params: { key },
          };
        }
        if (RESERVED_PTT_KEYS.has(migratedInvalidPttKey)) {
          return {
            titleKey: 'hud.pttKeyMigratedTitle',
            detailKey: 'hud.pttKeyMigratedReserved',
            params: { oldKey: formatPttKeyLabel(migratedInvalidPttKey), key },
          };
        }
        return {
          titleKey: 'hud.pttKeyMigratedTitle',
          detailKey: 'hud.pttKeyMigratedInvalid',
          params: { key },
        };
      })()
    : null;
  let pttMigrationToastPending = Boolean(pttMigrationNotice);
  const getActivePttKey = () => activePttKey;
  const getActivePttKeyLabel = () => formatPttKeyLabel(activePttKey);
  const getPttMigrationNotice = () =>
    pttMigrationNotice ? t(pttMigrationNotice.detailKey, pttMigrationNotice.params) : '';
  const isSpaceBoundToPtt = () =>
    (getSavedMicMode() === 'ptt' || getSavedMicMode() === 'ptm') && activePttKey === 'Space';
  function applyPttKeySelection(code) {
    activePttKey = parseSavedPttKey(code);
    pttMigrationNotice = null;
    pttMigrationToastPending = false;
    writeStorage(AUDIO_STORAGE_KEYS.pttKey, activePttKey);
    getVoice()?.setPushToTalk(false);
    getVoice()?.setPushToMute(false);
    syncHudMicModeOptionLabel();
    pttKeyController?.sync();
    updateMicHint();
    updatePhotoUI();
    renderMicStatus({ announce: false });
    controlsHelpModal.getInstance()?.syncPttKey?.();
  }
  let interactiveToast = null;
  let eventToast = null;
  const promptStatus = get('prompt-status');
  const promptBar = get('prompt-bar');
  const spotAction = get('spot-action');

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
    settingsPopoverController?.renderMusicDuckingStatus();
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

  let self;
  const privateZoneHud = createVoiceZoneShellController({
    badgeEl: privateZoneBadge,
    labelEl: privateZoneLabel,
    spotlightBadgeEl: spotlightZoneBadge,
    spotlightLabelEl: spotlightZoneLabel,
    spotlightLeaveButtonEl: get('spotlight-leave-btn'),
    spotlightLeaveFocusCandidates: [micButton, voiceButton, hudTitle],
    spotlightLeaveFocusFallback: focusWorld,
    voiceRangeHintEl: null,
    announcer,
    t,
    localizeSpot,
    getZones: () => DEFAULT_PRIVATE_VOICE_ZONES,
    getSpotlightZones: () => DEFAULT_SPOTLIGHT_VOICE_ZONES,
    getSelfBroadcastMode: () => getSelfBroadcastMode(),
    onLeaveSpotlight: runRoomMod('requestLeaveSelfSpotlight'),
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
      syncMegaphoneToggle();
      if (nextZone && self && isModeratorInCustomRoom() && isPlayerSpotlighted(self.id)) {
        roomModerationController?.notifyMegaphonePausedInPrivateZone?.();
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

  const loadFeatureLocale = (scope) => loadLocaleMessages(getLocale(), scope);
  void loadFeatureLocale('toast');
  const appliedFeatureStaticLocales = new Map();
  function syncFeatureStaticLocale(scope, ...roots) {
    const mounted = roots.filter(Boolean);
    if (mounted.length === 0) return;
    const locale = getLocale();
    const target = hasLocaleMessages(locale, scope)
      ? locale
      : hasLocaleMessages('en', scope)
        ? 'en'
        : null;
    if (!target || appliedFeatureStaticLocales.get(scope) === target) return;
    for (const root of mounted) applyStaticLocale(root);
    appliedFeatureStaticLocales.set(scope, target);
  }

  const ensureMeetingSlideReader = createDeferredLoader(
    () =>
      Promise.all([
        import('./hud-meeting-reader.css'),
        import('./hud-meeting-reader.js'),
        loadFeatureLocale('meeting'),
      ]).then(([, mod]) => mod),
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
          getSocket: () => socket,
          getIceServers: () => meetingIceServers,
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
    if (
      (packet.type === 'meeting_pointer' || packet.type === 'meeting_screen_annotation') &&
      !needsFeedback &&
      !privateZoneHud.getActiveZone()
    ) {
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
  let roomPopoverController = null;
  let roomModerationController = null;
  const blockedPeers = new Set();
  const initialSessionPreferences = loadSessionPreferences(getLocalStorage());
  let quietMode = initialSessionPreferences.quietMode;
  let homeSpotId = initialSessionPreferences.homeSpotId;
  function setHomeSpotId(nextSpotId, { persist = true, announce = false } = {}) {
    const normalized = parseSavedHomeSpotId(nextSpotId);
    homeSpotId = normalized;
    if (persist) {
      saveSessionPreferences(getLocalStorage(), { homeSpotId: normalized });
    }
    settingsPopoverController?.syncHomeLandmarkControls?.();
    if (quickJumpModal?.isOpen?.()) {
      quickJumpModal.getInstance()?.refresh?.();
    }
    if (announce) {
      if (normalized) {
        const spot = spots.find((candidate) => candidate?.id === normalized) ?? null;
        const name = spot ? localizeSpot(spot)?.name || spot.name || normalized : normalized;
        announcer?.announcePolite?.(t('hud.homeLandmarkSetAnnounced', { name }), {
          dedupeKey: 'home-landmark',
          forceRepeat: true,
        });
      } else {
        announcer?.announcePolite?.(t('hud.homeLandmarkClearedAnnounced'), {
          dedupeKey: 'home-landmark',
          forceRepeat: true,
        });
      }
    }
    return normalized;
  }
  let ghostMode = false;
  let ghostKeyHeld = false;
  let ghostButtonPointerId = null;
  let ghostButtonToggled = false;
  let suppressGhostButtonClick = false;
  let suppressGhostButtonClickTimer = null;
  let touchGhostHeld = false;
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
  let activeSpeakerHudCtrl = null;
  const ensureActiveSpeakerHud = createDeferredLoader(
    () =>
      Promise.all([import('./active-speaker-hud.css'), import('./active-speaker-hud.js')]).then(
        ([, { createActiveSpeakerHudController, mountActiveSpeakerPill }]) => {
          if (!activeSpeakerHudCtrl) {
            activeSpeakerPill = mountActiveSpeakerPill(hudStack);
            if (activeSpeakerPill && getLocale() !== 'en') {
              applyStaticLocale(activeSpeakerPill);
            }
            activeSpeakerHudCtrl = createActiveSpeakerHudController({
              pill: activeSpeakerPill,
              getSelf: () => self,
              others,
              getVoice: () => getVoice(),
              blockedPeers,
              isQuietMode: () => quietMode,
              isVoiceMuted: () => !isIncomingVoiceAudible(),
              isNarrowViewport: () => Boolean(narrowActiveSpeakerQuery?.matches),
              getSpotlightSpeakerIds: () => getSpotlightSpeakerIds(),
              isPeerModerator: (id) => isPlayerRoomHost(id) || isPlayerRoomCoHost(id),
              onLocateVisitor: (id, chipEl) => {
                locateVisitor(id);
                if (isPlayerSpotlighted(id)) {
                  openVisitorCard(id, {
                    anchorRect: chipEl?.getBoundingClientRect?.() ?? null,
                    opener: chipEl ?? null,
                  });
                }
              },
              onOpenRoster: (opener) => {
                overlayManager.open('room-switcher', { opener });
                void ensureHudRoomSwitcher().then(() => {
                  roomPopoverController?.selectTab('visitors');
                  const rosterEl = roomPopoverController?.getRoster?.();
                  if (rosterEl) {
                    if (!rosterEl.hasAttribute?.('tabindex')) rosterEl.tabIndex = -1;
                    rosterEl.focus?.({ preventScroll: true });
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
          }
          return activeSpeakerHudCtrl;
        },
      ),
    { fallback: null, logLabel: 'active speaker hud' },
  );
  const activeSpeakerHud = {
    sync(options) {
      if (activeSpeakerHudCtrl) {
        activeSpeakerHudCtrl.sync(options);
        return;
      }
      let hasSpeaker = Boolean(self?.speaking);
      if (!hasSpeaker) {
        for (const [id, peer] of others) {
          if (peer?.speaking && !blockedPeers.has(id)) {
            hasSpeaker = true;
            break;
          }
        }
      }
      if (hasSpeaker) {
        void ensureActiveSpeakerHud().then((ctrl) => ctrl?.sync(options));
      }
    },
    needsRangeSync: () => Boolean(activeSpeakerHudCtrl?.needsRangeSync()),
    handlePeerLeft: (id) => activeSpeakerHudCtrl?.handlePeerLeft(id),
    reset: () => activeSpeakerHudCtrl?.reset(),
    refreshLocale: () => activeSpeakerHudCtrl?.refreshLocale(),
  };
  narrowActiveSpeakerQuery?.addEventListener?.('change', () => {
    activeSpeakerHud.sync();
    webcamRuntime?.syncProximity();
  });

  const narrowWebcamQuery = window.matchMedia?.('(max-width: 768px)') ?? null;
  let webcamRuntime = null;
  let webcamRuntimePromise = null;
  let webcamProximityDirty = false;

  function updateCameraButton() {
    if (!cameraButton) return;
    const locked = isRoomCamerasLockedForSelf();
    const active = Boolean(webcamRuntime?.rtc.enabled);
    const pending = Boolean(webcamRuntime?.rtc.pending || webcamRuntime?.rtc.blurPaused);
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
    settingsWebcamPreviewSubscriber?.({
      state: 'off',
      stream: null,
      errorKey: null,
      lowBandwidth: Boolean(getSavedWebcamLowBandwidth()),
      hideIncomingVideo: Boolean(getSavedWebcamHideIncomingVideo?.()),
      blurMode: getSavedWebcamBlur?.() || 'off',
      blurPending: false,
      blurPaused: false,
    });
  }

  function attachSettingsWebcamPreviewSubscriber() {
    if (!webcamRuntime || !settingsWebcamPreviewSubscriber) return;
    unsubscribeSettingsWebcamPreview?.();
    unsubscribeSettingsWebcamPreview = webcamRuntime.subscribeSettingsPreview(
      settingsWebcamPreviewSubscriber,
    );
  }

  function ensureWebcamRuntime() {
    if (webcamRuntime) return Promise.resolve(webcamRuntime);
    if (webcamRuntimePromise) return webcamRuntimePromise;
    webcamRuntimePromise = Promise.all([
      import('./webcam-bubbles.css'),
      import('./camera-preview.css'),
      import('./webcam-runtime.js'),
      loadFeatureLocale('webcam'),
    ])
      .then(([, , mod]) => {
        if (webcamRuntime) return webcamRuntime;
        const mountedWebcam = mod.mountWebcamHud(hudStack);
        cameraRecovery = mountedWebcam.cameraRecovery;
        cameraRecoveryTitle = get('camera-recovery-title');
        cameraRecoverySteps = get('camera-recovery-steps');
        cameraRetryButton = get('camera-retry');
        cameraDismissButton = get('camera-dismiss');
        webcamBlurGate = {
          root: mountedWebcam.blurGateRoot,
          titleEl: get('webcam-blur-gate-title'),
          bodyEl: get('webcam-blur-gate-body'),
          videoEl: get('webcam-blur-gate-video'),
          badgeEl: get('webcam-blur-gate-badge'),
          progressEl: get('webcam-blur-gate-progress'),
          keepOffBtn: get('webcam-blur-gate-keep-off'),
          streamRawBtn: get('webcam-blur-gate-stream-raw'),
          closeBtn: get('webcam-blur-gate-close'),
        };
        if (getLocale() !== 'en') {
          if (mountedWebcam.blurGateRoot) applyStaticLocale(mountedWebcam.blurGateRoot);
          if (cameraRecovery) applyStaticLocale(cameraRecovery);
        }
        if (!cameraRecoveryListenersBound) {
          cameraRecoveryListenersBound = true;
          cameraDismissButton?.addEventListener('click', (event) => {
            webcamRuntime?.hideRecovery();
            releaseHudFocus(event);
          });
          cameraRetryButton?.addEventListener('click', (event) => {
            webcamRuntime?.hideRecovery();
            void ensureWebcamRuntime().then((rt) => rt.rtc.enable());
            releaseHudFocus(event);
          });
        }
        webcamRuntime = mod.createWebcamRuntime({
          strip: webcamBubbleStrip,
          cameraButton,
          cameraRecovery,
          cameraRecoveryTitle,
          cameraRecoverySteps,
          cameraRetryButton,
          blurGate: webcamBlurGate,
          onRestoreFocus: focusWorld,
          getSelf: () => self,
          others,
          getVoice: () => getVoice(),
          blockedPeers,
          isQuietMode: () => quietMode,
          isGhostMode: () => ghostMode,
          narrowWebcamQuery,
          getIceServers: () => meetingIceServers,
          isCamerasLockedForSelf: () => isRoomCamerasLockedForSelf(),
          getSavedCameraDeviceId,
          getSavedWebcamLowBandwidth,
          getSavedWebcamHideIncomingVideo,
          setSavedWebcamHideIncomingVideo,
          getSavedWebcamBlur,
          setSavedWebcamBlur,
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
        attachSettingsWebcamPreviewSubscriber();
        return webcamRuntime;
      })
      .finally(() => {
        webcamRuntimePromise = null;
      });
    return webcamRuntimePromise;
  }

  function markWebcamProximityDirty() {
    if (!self) return;
    if (!webcamRuntime && !webcamRuntimePromise) return;
    webcamProximityDirty = true;
  }

  function syncWebcamProximity() {
    webcamProximityDirty = false;
    if (!self) return;
    if (!webcamRuntime) {
      for (const peer of others.values()) {
        if (peer?.camera === true || peer?.mic === true || peer?.speaking === true) {
          void ensureWebcamRuntime().then((rt) => rt?.syncProximity());
          break;
        }
      }
      return;
    }
    webcamRuntime.syncProximity();
  }

  bindBlurPrefetchIntent(cameraButton);
  cameraButton?.addEventListener('click', (event) => {
    if (self) void ensureWebcamRuntime().then((rt) => rt.toggleCamera());
    releaseHudFocus(event);
  });
  let liveCaptionsEnabled = readStorage(AUDIO_STORAGE_KEYS.liveCaptions) === 'on';
  let captionLanguage = readStorage(AUDIO_STORAGE_KEYS.captionLanguage) || 'auto';
  let captionLanguageUnsupportedTag = '';
  let liveCaptions = null;
  let voiceTranscriptDrawer = null;
  let voiceTranscriptList = null;
  const ensureLiveCaptions = createDeferredLoader(
    () =>
      Promise.all([
        import('./live-captions-hud.css'),
        import('./live-captions-hud.js'),
        loadFeatureLocale('captions'),
      ]).then(([, { createLiveCaptionsSession, mountLiveCaptionsTray }]) => {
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
            getLanguage: () => captionLanguage,
            onLanguageChange: (val) => setCaptionLanguage(val),
            onLanguageError: (tag) => {
              captionLanguageUnsupportedTag = tag;
              updateLiveCaptionsUI();
            },
            onReleaseFocus: releaseHudFocus,
            onRestoreFocus: focusWorld,
            onOpenDrawer: ({ opener }) => {
              overlayManager.open('voice-transcript-drawer', { opener });
            },
            onCloseDrawer: () => {
              overlayManager.close('voice-transcript-drawer', { reason: 'keyboard' });
            },
            onToggleDrawer: ({ opener }) => {
              overlayManager.toggle('voice-transcript-drawer', { opener, reason: 'keyboard' });
            },
            onMountDrawer: (...els) => {
              if (getLocale() !== 'en') {
                for (const el of els) {
                  if (el) applyStaticLocale(el);
                }
              }
            },
            onAnnounce: (msg) => announcer.announcePolite(msg),
            t,
            getLocale,
            localizeSpot,
            doc: document,
          });
          voiceTranscriptDrawer =
            liveCaptions.elements?.drawer ?? get('voice-transcript-drawer') ?? null;
          voiceTranscriptList =
            liveCaptions.elements?.drawerList ?? get('voice-transcript-list') ?? null;
          const pillBtn = liveCaptions.elements?.pillBtn ?? get('voice-transcript-pill') ?? null;
          const trayToggleBtn =
            liveCaptions.elements?.trayToggleBtn ?? get('voice-captions-transcript-toggle') ?? null;
          if (voiceTranscriptDrawer) {
            overlayManager.register('voice-transcript-drawer', {
              element: voiceTranscriptDrawer,
              trigger: trayToggleBtn ?? pillBtn,
              triggers: [trayToggleBtn, pillBtn].filter(Boolean),
              expandedTriggers: [trayToggleBtn, pillBtn].filter(Boolean),
              fallbackTrigger: pillBtn ?? captionsButton,
              isOpen: () =>
                Boolean(
                  voiceTranscriptDrawer &&
                    !voiceTranscriptDrawer.hidden &&
                    liveCaptions?.hud.isDrawerOpen(),
                ),
              open: () => {
                liveCaptions?.hud.setDrawerOpen(true);
              },
              close: () => {
                liveCaptions?.hud.setDrawerOpen(false);
              },
            });
          }
          updateLiveCaptionsUI();
        }
        return liveCaptions;
      }),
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
  const zoneMoodHysteresis = createZonePresetHysteresis();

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
    Digit6: 'confetti',
  };
  const EMOTE_LABEL_KEYS = {
    wave: 'emote.waveBadge',
    clap: 'emote.clapBadge',
    cheer: 'emote.cheerBadge',
    heart: 'emote.heartBadge',
    dance: 'emote.danceBadge',
    confetti: 'emote.confettiBadge',
  };
  const EMOTE_COOLDOWN = 1000;
  const DANCE_HOLD_MS = 350;
  let danceKeyDownAt = null;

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
            onReplayFollowInvite: (invite) => runFollowInvite('show', invite),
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
  let chatInputComposing = false;
  let chatComposerPopovers = null;
  let pendingChatEmojiOpen = false;
  const ensureChatComposerPopovers = createDeferredLoader(
    () =>
      import('./chat-composer-popovers.js').then(({ createChatComposerPopoversController }) => {
        if (!chatComposerPopovers) {
          chatComposerPopovers = createChatComposerPopoversController({
            chatInput,
            chatLog,
            chatForm,
            chatEmojiToggle,
            overlayManager,
            getLocale,
            applyStaticLocale,
            onEmojiPopoverMounted: (el) => {
              chatEmojiPopover = el;
              chatEmojiOverlay.element = el;
            },
            others,
            blockedPeers,
            getSelf: () => self,
            getChatChannel: () => (chatTarget ? 'dm' : chatScope),
            t,
            isChatInputComposing: () => chatInputComposing,
            handleLocalChatInput,
            isChatScrollScheduled: () => chatScrollRafId !== null,
            isChatLogNearBottom,
            scheduleChatScrollToBottom,
            doc: document,
          });
        }
        return chatComposerPopovers;
      }),
    { fallback: null, logLabel: 'chat composer popovers' },
  );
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
  const rawSavedChatMutes = readStorage(AUDIO_STORAGE_KEYS.chatChannelMutes);
  const chatChannels = createChatChannelStore({
    initialMutes: rawSavedChatMutes,
  });
  if (rawSavedChatMutes?.includes('dmPartners')) {
    writeStorage(
      AUDIO_STORAGE_KEYS.chatChannelMutes,
      serializeChatChannelMutes(chatChannels.getMuteState()),
    );
  }
  let lastAnnouncedUnreadCount = 0;
  let chatTarget = null;
  let deferDmChipSync = false;
  let chatReplyTarget = null;
  let chatScope = 'room';
  let chatQuery = '';
  const renderedChatKeys = new Set();
  const chatTimeFormatters = new Map();
  let selfEmoteTimer;
  let activeSelfEmote = null;
  let place;
  let drag;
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
  const BENCH_SEAT_PENDING_TIMEOUT_MS = 3000;
  let sitting = false;
  let activeBenchSeat = null; // { bench, benchId, slotIndex, sitDrop, returnPose: { x, north, floor } }
  let pendingBenchSeat = null; // { bench, benchId, seatSeq, returnPose: { x, north, floor }, timer }
  let seatSeq = 0;
  let transitSeq = 0;
  const moveEnvelope = createScalarSpeedEnvelope({ maxSpeed: RUN_SPEED });
  let lastDiscreteLocalAngle = null;
  let photoMode = false;
  let photoZoomFov = PHOTO_FOV_DEFAULT;
  let photoStyleLoaded = false;
  let pendingPhotoOpen = null;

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

  const ensurePhotoShell = createDeferredLoader(
    () =>
      Promise.all([import('./hud-photo-shell.js'), loadFeatureLocale('photo')]).then(([mod]) => {
        if (!photoController) {
          photoController = mod.createHudPhotoController({
            doc: document,
            get,
            getLocale,
            applyStaticLocale,
            getSelf: () => self,
            getWorld: () => world,
            isRiding: () => Boolean(riding),
            getPhotoMode: () => photoMode,
            setPhotoMode,
            getShutterKey: () => (isSpaceBoundToPtt() ? 'Enter' : 'Space'),
            getPhotoZoomFov: () => photoZoomFov,
            setPhotoZoomFov: (fov) => {
              photoZoomFov = fov;
            },
            photoModeController,
            overlayManager,
            loadPhotoModule,
            getAlebrijes: () => alebrijes,
            getSpottedAlebrijes: () => spottedAlebrijes,
            recordAlebrijeSighting,
            toggleCameraView,
            toggleSelfieOrbit,
            handleEmoteActionClick,
            showToast,
            announcer,
            focusWorld,
            releaseHudFocus,
            onSyncSettingsPhotoButton: syncSettingsPhotoButton,
          });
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
          getFloorBounds,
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
    chatStatusTimer = undefined;
    chatStatus.textContent = '';
  }

  function showChatStatus(message = t('chat.rateLimited'), { persist = false } = {}) {
    chatStatus.textContent = message;
    clearTimeout(chatStatusTimer);
    chatStatusTimer = persist
      ? undefined
      : setTimeout(() => {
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

  const ensureChatRichUiCss = createDeferredLoader(() => import('./chat-rich-ui.css'), {
    fallback: null,
    logLabel: 'chat rich ui css',
  });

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
      if (typeof chatImageController !== 'undefined') {
        chatImageController?.unobserveContainer?.(chatLog);
      }
      if (typeof chatLogLiveRegion !== 'undefined') {
        chatLogLiveRegion.runSilentUpdate(() => {
          chatLog.replaceChildren();
        });
      } else {
        chatLog.replaceChildren();
      }
      clearRenderedChatLines();
    } else {
      if (typeof ensureChatRichUiCss === 'function') void ensureChatRichUiCss();
      if (typeof chatImageController !== 'undefined') {
        chatImageController?.unobserveContainer?.(chatLog);
      }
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
      if (typeof chatImageController !== 'undefined') {
        chatImageController?.syncVisibleAttachments?.();
      }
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
    let unhidAny = false;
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
          if (!nextHidden) unhidAny = true;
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
    if (typeof chatImageController !== 'undefined') {
      chatImageController?.syncFilenameHighlights?.(chatLog, query, document);
      if (unhidAny) {
        chatImageController?.syncVisibleAttachments?.();
      }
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
      mutedChannels: chatChannels.getMuteState(),
      formatMutedAria: (tab) => t('chat.tabMutedAria', { tab }),
      formatMutedUnreadAria: (tab, count) => t('chat.tabMutedUnreadAria', { tab, count }),
      draftTabs: {
        room: chatChannels.hasDraft('room'),
        nearby: chatChannels.hasDraft('nearby'),
        dm: chatChannels.hasAnyDmDraft(),
      },
      draftLabel: t('chat.draftBadge'),
      formatDraftAria: (tab) => t('chat.tabDraftAria', { tab }),
      formatUnreadDraftAria: (tab, count) => t('chat.tabUnreadDraftAria', { tab, count }),
      formatMutedDraftAria: (tab) => t('chat.tabMutedDraftAria', { tab }),
      formatMutedUnreadDraftAria: (tab, count) => t('chat.tabMutedUnreadDraftAria', { tab, count }),
    });
  }

  function isChatComposerBlocked() {
    return !chatTarget && chatChannels.getActiveTab() === 'dm';
  }

  let syncingChatDraft = false;
  let preserveChatDraftOnNextTransition = false;

  function runWithPreservedChatDraft(fn) {
    const prev = preserveChatDraftOnNextTransition;
    preserveChatDraftOnNextTransition = true;
    try {
      return fn();
    } finally {
      preserveChatDraftOnNextTransition = prev;
    }
  }

  function getActiveChatDraftKey() {
    return resolveChatDraftKey({
      target: chatTarget,
      scope: chatScope,
      blocked: isChatComposerBlocked(),
    });
  }

  function disposeDraftAttachment(draft) {
    if (draft?.stagedAttachment) {
      chatImageController?.disposeDetachedStaged?.(draft.stagedAttachment);
    }
  }

  function clearChatDraftForKey(key) {
    if (!key) return;
    const removed = chatChannels.clearDraft?.(key);
    disposeDraftAttachment(removed);
  }

  function restoreChatDraftForKey(key) {
    const draft = key ? (chatChannels.getDraft?.(key) ?? null) : null;
    if (key) {
      chatChannels.clearDraft?.(key);
    }
    chatInput.value = draft?.text ?? '';
    let nextReplyTarget = null;
    if (draft?.replyTarget?.messageId) {
      const referenced = chatChannels.getMessageById?.(draft.replyTarget.messageId) ?? null;
      if (referenced && !referenced.deleted) {
        nextReplyTarget = {
          ...draft.replyTarget,
          text: truncateChatSnippet(
            referenced.text ?? draft.replyTarget.text ?? '',
            CHAT_SNIPPET_MAX_LENGTH,
          ),
        };
      }
    }
    chatReplyTarget = nextReplyTarget;
    renderChatReplyTarget();
    if (draft?.stagedAttachment) {
      if (chatImageController) {
        chatImageController.restoreStaged?.(draft.stagedAttachment);
      } else {
        void ensureChatImageController().then((ctrl) => {
          if (getActiveChatDraftKey() === key) {
            ctrl?.restoreStaged?.(draft.stagedAttachment);
          } else {
            ctrl?.disposeDetachedStaged?.(draft.stagedAttachment);
          }
        });
      }
    } else {
      chatImageController?.clearStaged?.({ announce: false });
    }
    syncChatComposerUi();
  }

  function runChatDraftTransition(fn) {
    if (syncingChatDraft || chatImageController?.isUploading?.()) {
      return fn();
    }
    const preserveDraft = preserveChatDraftOnNextTransition;
    const prevTab = chatChannels.getActiveTab();
    const outgoingKey = getActiveChatDraftKey();
    const outgoingText = chatInput.value;
    const outgoingReplyTarget = chatReplyTarget ? { ...chatReplyTarget } : null;
    const prevDeferDmChipSync = deferDmChipSync;
    syncingChatDraft = true;
    deferDmChipSync = true;
    let dmChipsNeedSync = false;
    try {
      const result = fn();
      const incomingKey = getActiveChatDraftKey();
      const nextTab = chatChannels.getActiveTab();
      if (incomingKey !== outgoingKey) {
        if (preserveDraft && incomingKey) {
          if (outgoingKey) {
            clearChatDraftForKey(outgoingKey);
          }
        } else {
          const outgoingAttachment = chatImageController?.detachStaged?.() ?? null;
          if (outgoingKey) {
            const prev = chatChannels.setDraft?.(outgoingKey, {
              text: outgoingText,
              replyTarget: outgoingReplyTarget,
              stagedAttachment: outgoingAttachment,
            });
            if (prev?.stagedAttachment && prev.stagedAttachment !== outgoingAttachment) {
              disposeDraftAttachment(prev);
            }
          } else if (outgoingAttachment) {
            chatImageController?.disposeDetachedStaged?.(outgoingAttachment);
          }
          restoreChatDraftForKey(incomingKey);
        }
        syncChatTabBadges();
        dmChipsNeedSync = nextTab === 'dm' || prevTab === 'dm';
      } else if (nextTab !== prevTab && (nextTab === 'dm' || prevTab === 'dm')) {
        dmChipsNeedSync = true;
      }
      return result;
    } finally {
      syncingChatDraft = false;
      deferDmChipSync = prevDeferDmChipSync;
      if (dmChipsNeedSync && !deferDmChipSync && typeof renderChatDmThreads === 'function') {
        renderChatDmThreads();
      }
    }
  }

  function applyChatTabSelection(nextTab, { announce = false } = {}) {
    const runTransition =
      typeof runChatDraftTransition === 'function' ? runChatDraftTransition : (fn) => fn();
    runTransition(() => {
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
      if (typeof renderChatDmThreads === 'function' && !deferDmChipSync) {
        renderChatDmThreads();
      }
      if (chatBody.hidden) {
        chatLogDirty = true;
      } else {
        renderChatLogForActiveTab();
      }
      updateUnread();
      if (announce && changed) {
        announcer.announcePolite(
          t('chat.tabSwitchedAnnounce', { tab: getChatTabLabel(activeTab) }),
          {
            dedupeKey: 'chat-tab',
            forceRepeat: true,
          },
        );
      }
    });
  }

  const chatTabsController = createChatTabsController({
    initialTab: 'all',
    panel: chatTabpanel,
    tabs: [
      { id: 'all', button: chatTabAll, badge: null, draftBadge: null },
      { id: 'room', button: chatTabRoom, badge: chatTabRoomBadge, draftBadge: chatTabRoomDraft },
      {
        id: 'nearby',
        button: chatTabNearby,
        badge: chatTabNearbyBadge,
        draftBadge: chatTabNearbyDraft,
      },
      { id: 'dm', button: chatTabDm, badge: chatTabDmBadge, draftBadge: chatTabDmDraft },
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
      () =>
        renderChatDmThreadChips({
          chatDmThreads,
          chatChannels,
          self,
          others,
          chatMuteUi,
          t,
        }),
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

    const threadInfo = chatChannels.getDmPartners(self?.id).find((p) => p.id === normalizedId);
    let nextTarget = null;
    let unavailableReason = null;
    let unavailableName = '';
    if (typeof resolveDmPartnerSelection === 'function') {
      ({ nextTarget, unavailableReason, unavailableName } = resolveDmPartnerSelection({
        normalizedId,
        threadInfo,
        selfId: self?.id ?? null,
        others,
        blockedPeers,
        projectVisitorAvailability,
      }));
    } else {
      const target = others.get(normalizedId);
      if (target) {
        const availability = projectVisitorAvailability(target, { blockedPeers });
        if (availability.canMessage) nextTarget = target;
        else {
          unavailableReason = availability.unavailableReason ?? 'unavailable';
          unavailableName = target.name;
        }
      } else {
        unavailableReason = 'offline';
      }
    }

    deferDmChipSync = true;
    try {
      if (nextTarget) {
        setChatTarget(nextTarget, { announce: false });
      } else {
        if (chatTarget) clearChatTarget({ announce: false });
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
      const partnerName = threadInfo?.name || others.get(normalizedId)?.name || normalizedId;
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
    const runTransition =
      typeof runChatDraftTransition === 'function' ? runChatDraftTransition : (fn) => fn();
    runTransition(() => {
      const normalized = nextScope === 'nearby' ? 'nearby' : 'room';
      const changed = chatScope !== normalized;
      chatScope = normalized;
      if (
        changed &&
        chatReplyTarget &&
        (chatReplyTarget.dm || chatReplyTarget.scope !== chatScope)
      ) {
        clearChatReplyTarget({ announce: false });
      }
      if (changed && !chatTarget && localTypingActive) {
        stopLocalTyping({ send: true });
      }
      if (changed) {
        syncChatComposerUi();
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
              : t('chat.scopeNearbyAnnounce', {
                  count: getNearbyChatCount(),
                  metres: SILENT_METRES,
                })
            : t('chat.scopeRoomAnnounce'),
          { dedupeKey: 'chat-scope', forceRepeat: true },
        );
      }
    });
  }

  const ensureChatRecipientPicker = createDeferredLoader(
    () =>
      import('./chat-recipient-picker.js').then(({ createChatRecipientPickerController }) => {
        chatRecipientPicker = createChatRecipientPickerController({
          chatTargetWrap,
          chatTargetChips,
          chatDmAdd,
          chatInput,
          getSelf: () => self,
          getOthers: () => others,
          getBlockedPeers: () => blockedPeers,
          getRecipients: () => getChatTargetRecipients(chatTarget),
          onAddRecipient: (peer) => addChatTargetRecipient(peer),
          onRemoveRecipient: (peerId, opts) => removeChatTargetRecipient(peerId, opts),
          t,
        });
        return chatRecipientPicker;
      }),
    { name: 'chat-recipient-picker' },
  );

  function toggleRecipientPopover(opener = null, reason = 'programmatic') {
    overlayManager.toggle('chat-recipient-popover', { opener, reason });
  }

  function renderChatTarget() {
    const isDmTab = chatChannels.getActiveTab() === 'dm';
    if (chatTarget) {
      const dmLabel = t('chat.dmTarget', { name: chatTarget.name });
      chatTargetBar.hidden = false;
      chatTargetBar.style.setProperty('--avatar-color', chatTarget.color);
      chatTargetLabel.textContent = dmLabel;
      if (chatTargetChips) {
        const recipients = getChatTargetRecipients(chatTarget);
        if (chatRecipientPicker) {
          chatRecipientPicker.renderChips(recipients);
        } else {
          void ensureChatRecipientPicker().then((picker) => {
            if (picker && chatTarget) picker.renderChips(getChatTargetRecipients(chatTarget));
          });
        }
      }
      chatMuteUi?.syncTargetMuteButton?.(chatTarget);
      chatInput.placeholder = t('chat.dmInputPlaceholder', { name: chatTarget.name });
      chatInput.setAttribute('aria-label', dmLabel);
      if (chatDmPrompt) chatDmPrompt.hidden = true;
      if (chatDmAdd) chatDmAdd.hidden = true;
    } else {
      chatTargetBar.hidden = true;
      chatTargetLabel.textContent = '';
      chatTargetChips?.replaceChildren();
      if (chatDmPrompt) chatDmPrompt.hidden = !isDmTab;
      if (chatDmAdd) {
        chatDmAdd.hidden = !isDmTab;
        chatDmAdd.setAttribute('aria-expanded', String(Boolean(chatRecipientPicker?.isOpen())));
        if (isDmTab && !chatRecipientPicker) {
          void ensureChatRecipientPicker();
        }
      }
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
    chatRecipientPicker?.syncPresence();
    renderChatScope();
    if (typeof isMentionPopoverOpen === 'function' && isMentionPopoverOpen()) {
      updateMentionAutocomplete();
    }
  }

  function setChatTargets(players, { announce = false, activeThreadKey = null } = {}) {
    setChatTarget(
      buildChatTargetFromRecipients(players, { selfId: self?.id ?? null, activeThreadKey }),
      { announce },
    );
  }

  function addChatTargetRecipient(player) {
    if (!player?.id) return;
    const current = getChatTargetRecipients(chatTarget);
    if (current.some((r) => r.id === player.id)) return;
    if (current.length >= MAX_GROUP_DM_RECIPIENTS) {
      showChatStatus(t('chat.dmGroupLimit', { max: MAX_GROUP_DM_RECIPIENTS }));
      return;
    }
    setChatTargets([...current, player], { announce: true });
  }

  function removeChatTargetRecipient(peerId, { announce = true } = {}) {
    if (!peerId || !chatTarget) return;
    const remaining = getChatTargetRecipients(chatTarget).filter((r) => r.id !== peerId);
    runWithPreservedChatDraft(() => {
      setChatTargets(remaining, { announce });
    });
  }

  function setChatTarget(player, { announce = false } = {}) {
    if (!player) {
      clearChatTarget({ announce });
      return;
    }
    const runTransition =
      typeof runChatDraftTransition === 'function' ? runChatDraftTransition : (fn) => fn();
    runTransition(() => {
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
      chatTarget = Array.isArray(player.recipients)
        ? player
        : {
            id: player.id,
            name: player.name,
            color: player.color,
            ids: [player.id],
            recipients: [{ id: player.id, name: player.name, color: player.color }],
            isGroup: false,
            threadKey: player.id,
          };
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
    });
  }

  function clearChatTarget({ announce = false } = {}) {
    const runTransition =
      typeof runChatDraftTransition === 'function' ? runChatDraftTransition : (fn) => fn();
    runTransition(() => {
      const hadTarget = chatTarget !== null;
      if (typeof overlayManager !== 'undefined') {
        overlayManager.close('chat-recipient-popover', {
          reason: 'programmatic',
          restoreFocus: false,
        });
      } else if (typeof chatRecipientPicker !== 'undefined') {
        chatRecipientPicker?.close({ restoreFocus: false });
      }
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
    });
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
    const details = roomPopoverController?.getRoster?.()?.closest('details') ?? hudRoomSwitcher;
    if (details) details.open = false;
    chatInput.focus();
  }

  function updateChatAlertButton() {
    chatMuteUi?.syncAlertButton?.();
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
    if (typeof syncChatComposerUi === 'function') {
      syncChatComposerUi();
    }
    if (typeof outbox !== 'undefined') {
      outbox.refreshLocale();
    } else if (typeof offlineChatOutbox !== 'undefined' && offlineChatOutbox) {
      offlineChatOutbox.render();
    }
  }

  const MAX_COHOSTS = 5;
  const MAX_SPOTLIGHT_SPEAKERS = 3;

  const DEFAULT_ROOM_SETTINGS = {
    unlisted: false,
    locked: false,
    hasPasscode: false,
    isHost: false,
    isCoHost: false,
    hostId: null,
    coHostIds: [],
    spotlightSpeakerIds: [],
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
    const spotlightSpeakerIds = Array.isArray(raw.spotlightSpeakerIds)
      ? [...new Set(raw.spotlightSpeakerIds.map(trimStr).filter(Boolean))].slice(
          0,
          MAX_SPOTLIGHT_SPEAKERS,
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
      spotlightSpeakerIds,
      bannedList,
      topic: trimStr(raw.topic),
      micsLocked: Boolean(raw.micsLocked),
      camerasLocked: Boolean(raw.camerasLocked),
      chatPaused: Boolean(raw.chatPaused),
    };
  }

  const isCustomRoom = () => !isAutoOverflowRoom(getActiveRoomId());

  function getActiveRoomHostId() {
    return isCustomRoom() ? roomSettings.hostId : null;
  }

  function isPlayerRoomHost(playerId) {
    const activeHostId = getActiveRoomHostId();
    return Boolean(activeHostId && playerId && playerId === activeHostId);
  }

  function isPlayerRoomCoHost(playerId) {
    return isCustomRoom() && Boolean(playerId && roomSettings.coHostIds?.includes(playerId));
  }

  function isHostInCustomRoom() {
    return isCustomRoom() && Boolean(roomSettings.isHost);
  }

  function isModeratorInCustomRoom() {
    return isCustomRoom() && (Boolean(roomSettings.isHost) || Boolean(roomSettings.isCoHost));
  }

  function getCoHostCount() {
    return roomSettings.coHostIds?.length || 0;
  }

  function getSpotlightSpeakerIds() {
    return isCustomRoom() && Array.isArray(roomSettings.spotlightSpeakerIds)
      ? roomSettings.spotlightSpeakerIds
      : [];
  }

  function isPlayerSpotlighted(playerId) {
    return Boolean(playerId && getSpotlightSpeakerIds().includes(playerId));
  }

  function getSpotlightCount() {
    return getSpotlightSpeakerIds().length;
  }

  function getSelfBroadcastMode() {
    if (!self || !isPlayerSpotlighted(self.id)) return null;
    return isModeratorInCustomRoom() ? 'megaphone' : 'spotlight';
  }

  function syncMegaphoneToggle() {
    if (!megaphoneButton) return;
    const canMegaphone = Boolean(self && isModeratorInCustomRoom());
    setElementHidden(megaphoneButton, !canMegaphone, {
      doc: document,
      candidates: [micButton, voiceButton, hudTitle],
      fallback: focusWorld,
    });
    const armed = canMegaphone && isPlayerSpotlighted(self.id);
    const paused = armed && Boolean(privateZoneHud.getActiveZone());
    const label = t(paused ? 'hud.megaphonePaused' : 'hud.megaphone');
    const ariaLabel = t(paused ? 'hud.megaphonePausedAria' : 'hud.megaphoneAria');
    syncToggleButton(megaphoneButton, {
      pressed: armed,
      state: paused ? 'paused' : armed ? 'on' : 'off',
      label,
      labelEl: megaphoneLabel,
      ariaLabel,
    });
    megaphoneButton.title = paused ? ariaLabel : label;
  }

  function getConnectedCoHosts() {
    if (!isCustomRoom() || !Array.isArray(roomSettings.coHostIds)) return [];
    return roomSettings.coHostIds.map((id) => ({
      id,
      name: (self?.id === id ? self.name : others.get(id)?.name) || id,
    }));
  }

  const isCustomRoomLockForSelf = (flag) =>
    isCustomRoom() && Boolean(roomSettings[flag]) && !isModeratorInCustomRoom();

  function isRoomMicsLockedForSelf() {
    return isCustomRoomLockForSelf('micsLocked') && !isPlayerSpotlighted(self?.id);
  }

  function isRoomCamerasLockedForSelf() {
    return isCustomRoomLockForSelf('camerasLocked');
  }

  function stopLocalCameraForHostLock() {
    webcamRuntime?.stopSettingsPreview({ clearError: true });
    if (webcamRuntime?.rtc.enabled || webcamRuntime?.rtc.pending || webcamRuntime?.rtc.blurPaused) {
      webcamRuntime.rtc.disable({ notifyServer: false });
    }
    updateCameraButton();
  }

  function notifyRoomLock(titleKey, detailKey, iconId, key, announceWithTitle = false) {
    const emit = () => {
      const title = t(titleKey);
      const detail = t(detailKey);
      showToast(title, detail, { iconId, key, scope: 'room' });
      announcer.announcePolite(announceWithTitle ? `${title}. ${detail}` : detail, {
        dedupeKey: key,
        forceRepeat: true,
      });
    };
    if (hasLocaleMessages(getLocale(), 'moderation')) {
      emit();
    } else {
      void loadFeatureLocale('moderation').then(emit);
    }
  }

  function notifyCameraLockedByHost() {
    notifyRoomLock(
      'moderation.cameraLockedTitle',
      'moderation.cameraLockedDetail',
      'icon-webcam',
      'camera-locked',
      true,
    );
  }

  function isRoomChatPausedForSelf() {
    return isCustomRoomLockForSelf('chatPaused');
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
    notifyRoomLock(
      'moderation.micLockedTitle',
      'moderation.micLockedDetail',
      'icon-mic-muted',
      'host-mic-locked',
    );
  }

  function runRoomModeration(fn) {
    if (roomModerationController) {
      fn(roomModerationController);
      return;
    }
    void ensureHudRoomSwitcher().then(() => {
      if (roomModerationController) fn(roomModerationController);
    });
  }

  function syncRoomModerationUI() {
    if (
      roomModerationController ||
      (isCustomRoom() && (roomSettings.micsLocked || roomSettings.chatPaused))
    ) {
      runRoomModeration((mod) => mod.syncRoomModerationUI());
    }
  }

  function resetRoomModerationUI() {
    roomModerationController?.resetRoomModerationUI();
  }

  function runRoomMod(method) {
    return (...args) => runRoomModeration((mod) => mod[method](...args));
  }
  const requestHostMutePeer = runRoomMod('requestHostMutePeer');
  const requestHostMuteAll = runRoomMod('requestHostMuteAll');
  const requestHostGatherAll = runRoomMod('requestHostGatherAll');
  const requestHostLowerHand = runRoomMod('requestHostLowerHand');
  const requestHostLowerAllHands = runRoomMod('requestHostLowerAllHands');
  const requestHostTransfer = runRoomMod('requestHostTransfer');
  const requestHostSetCoHost = runRoomMod('requestHostSetCoHost');
  const requestHostKickPeer = runRoomMod('requestHostKickPeer');
  const requestHostBanPeer = runRoomMod('requestHostBanPeer');
  const requestHostUnbanPeer = runRoomMod('requestHostUnbanPeer');
  const requestHostSetMegaphone = runRoomMod('requestHostSetMegaphone');
  const requestHostSetSpotlight = runRoomMod('requestHostSetSpotlight');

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
    syncMegaphoneToggle();
    privateZoneHud.render();
    activeSpeakerHud.sync();
    rosterUi?.updateAllVoices();
    syncOpenVisitorCard();
    syncHostNameplates();
  }

  function openSettingsPopover() {
    void ensureSettingsPopover().then((mod) => {
      if (!mod || !audioSettings?.open) return;
      micLevelRenderer.flush();
      void refreshAudioDevices();
    });
  }

  const {
    roomStatus,
    settingsStatus,
    outbox,
    refreshLocale: refreshDeferredLocale,
  } = createHudDeferredUi({
    t,
    showChatStatus,
    announcer,
    canWarmup: () => Boolean(self),
    openOverlay: (id, opts) => overlayManager.open(id, opts),
    showHudDeferredLoadError,
    onRetryRoom: () => {
      void ensureHudRoomSwitcher().then((ctrl) => {
        if (!ctrl?.isSwitching()) ctrl?.clearError();
        ctrl?.render();
        flushPendingRosterSync();
      });
    },
    onRetrySettings: openSettingsPopover,
    getOutboxLoader: () => ensureOfflineChatOutbox,
  });

  const ensureHudRoomSwitcher = createDeferredLoader(
    () =>
      Promise.all([
        import('./hud-room-switcher.css'),
        import('./hud-room-switcher.js'),
        loadFeatureLocale('room'),
        loadFeatureLocale('roster'),
        loadFeatureLocale('moderation'),
      ]).then(([, { createHudRoomModerationController, createHudRoomPopoverController }]) => {
        if (!roomPopoverController) {
          roomModerationController = createHudRoomModerationController({
            doc: document,
            maxCoHosts: MAX_COHOSTS,
            maxSpotlightSpeakers: MAX_SPOTLIGHT_SPEAKERS,
            hudStack,
            spotlightZoneBadge,
            activeSpeakerPill: activeSpeakerPill ?? get('active-speaker-pill'),
            chatBody,
            chatOutboxBar,
            chatForm,
            micButton,
            touchPttButton: touchControlsController?.getTouchPttButton?.() ?? null,
            voiceButton,
            audioButton,
            hudTitle,
            blockedPeers,
            getSelf: () => self,
            getSocket: () => socket,
            getRoomSettings: () => roomSettings,
            getActiveRoomId,
            getQuietMode: () => quietMode,
            getMicState: () => micState,
            getVoice,
            isHostInCustomRoom,
            isModeratorInCustomRoom,
            isRoomMicsLockedForSelf,
            formatRoomName,
            markLocalActivity,
            stopLocalMicForHostLock,
            notifyMicLockedByHost,
            stopLocalCameraForHostLock,
            notifyCameraLockedByHost,
            isRoomCamerasLockedForSelf,
            updateCameraButton,
            getWebcamRuntime: () => webcamRuntime,
            showToast,
            toastController,
            announcer,
            cocoAudio,
            roomTopicNotice,
            getHudRoomController: () => hudRoomController,
            getMeetingRuntime: () => meetingRuntime,
            inviteShareModal,
            refreshVisibleChatControls,
            renderPinnedMessagesBar,
            refreshHostModerationUI,
            pendingKnocksById,
            onSpotlightSpeakersChanged: () => {
              refreshHostModerationUI();
              refreshVoiceZoneHud();
            },
          });

          roomPopoverController = createHudRoomPopoverController({
            doc: document,
            get,
            hudRoomSwitcher,
            hudRoomSummary,
            hudRoomLabel,
            presenceSummary,
            mapToggle,
            connectionPoorBadge,
            applyStaticLocale,
            overlayManager,
            privateZoneHud,
            handleInviteClick,
            focusWorld,
            onDismissCustomStatusFocus: restoreFocusBeforeHide,
            clearInput,
            markLocalActivity,
            sendPresenceStatus,
            sendProfileUpdate,
            clearProfileSaveState: () => {
              if (profileSaveState !== 'pending') {
                profileSaveState = null;
              }
            },
            announcePresenceStatus,
            announceProfileSaved,
            announcer,
            getSelf: () => self,
            getQuietMode: () => quietMode,
            getStatusDuration: () => selectedStatusDuration,
            setStatusDuration: (value) => {
              selectedStatusDuration = value || 'none';
            },
            rosterBridge: {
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
              isPlayerSpotlighted,
              getSpotlightSpeakerIds,
              getSpotlightCount,
              isPeerModerator: (id) => isPlayerRoomHost(id) || isPlayerRoomCoHost(id),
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
              requestFollowInvite,
              getFollowInviteCooldownRemaining,
              requestTeleport,
              startDirectMessage,
              requestRing,
              syncVisitorMute,
              setPeerBlocked,
              requestHostMutePeer,
              requestHostSetSpotlight,
              requestHostLowerHand,
              requestHostTransfer,
              requestHostSetCoHost,
              requestHostKickPeer,
              requestHostBanPeer,
            },
            switcherBridge: {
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
              onSetMegaphone: requestHostSetMegaphone,
              onMuteAll: requestHostMuteAll,
              onLowerAllHands: requestHostLowerAllHands,
              onRemoveCoHost: (targetId) => requestHostSetCoHost(targetId, false),
              onUnbanPeer: requestHostUnbanPeer,
              onKnockDecision: runRoomMod('sendKnockDecision'),
              pendingKnocksById,
              onToggleFavoriteRoom: toggleFavoriteRoom,
              onRemoveSavedRoom: removeSavedRoom,
              onShowToast: showToast,
              onAnnounce: (text, dedupeKey) => announcer.announcePolite(text, { dedupeKey }),
              announcer,
              getState: () => {
                savedRoomsState = loadSavedRooms(getLocalStorage());
                return {
                  hasSelf: Boolean(self),
                  selfId: self?.id ?? null,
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
                  selfProfile: getLocalProfilePayload(),
                  homeSpotId,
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
            },
          });

          rosterUi = roomPopoverController.rosterUi;
          hudRoomController = roomPopoverController.hudRoomController;
          rosterSoloInvite = roomPopoverController.getRosterSoloInvite();
          updateStatusPickerUI();
          updateProfileEditorUI();
          updateQuietModeUI();
          renderConnectionQuality();
        }
        roomStatus.remove();
        return hudRoomController;
      }),
    {
      fallback: null,
      triggers: () => [hudRoomSummary].filter(Boolean),
      logLabel: 'room switcher',
      onError: roomStatus.handleLoadError,
    },
  );

  function updateHudRoomBadge() {
    if (hudRoomController) {
      hudRoomController.render({ announce: false });
      return;
    }
    const label = formatRoomName(getActiveRoomId());
    if (hudRoomLabel) hudRoomLabel.textContent = label;
    roomPopoverController?.setTitle(label);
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
    settingsPopoverController?.updateShortcutsUI();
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
    settingsPopoverController?.updateAudioButton();
  }
  cocoAudio.onStateChange(updateAudioButton);
  cocoAudio.onNpcPhrase?.((agent, kind, gain) => world.npcs?.pulsePhrase(agent, kind, gain));
  updateAudioButton();

  function syncVolumeControls() {
    settingsPopoverController?.syncVolumeControls();
  }

  function syncCameraControls() {
    settingsPopoverController?.syncCameraControls();
  }

  function notifyMicUnavailableInQuietMode() {
    showMic('off', t('quiet.unavailableTitle'), 'quiet.unavailableTitle');
  }

  function releaseTouchPttHold(scope = 'all', pointerId = null) {
    touchControlsController?.releaseTouchPttHold(scope, pointerId);
  }

  function syncTouchPttUI() {
    touchControlsController?.syncTouchPttUI();
  }

  function updateMicHint() {
    if (!micHint) return;
    micHint.replaceChildren();
    const mode = getSavedMicMode();
    if (mode === 'ptt') {
      const kbd = document.createElement('kbd');
      kbd.textContent = getActivePttKeyLabel();
      micHint.append(kbd, document.createTextNode(` ${t('controls.ptt')}`));
    } else if (mode === 'ptm') {
      const kbdV = document.createElement('kbd');
      kbdV.textContent = 'V';
      const kbdHold = document.createElement('kbd');
      kbdHold.textContent = getActivePttKeyLabel();
      micHint.append(
        kbdV,
        document.createTextNode(` ${t('controls.mute')} · `),
        kbdHold,
        document.createTextNode(` ${t('controls.ptm')}`),
      );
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
    render: (level, options) => settingsPopoverController?.renderMicLevel(level, options),
    flush: () => settingsPopoverController?.flushMicLevel(),
    reset: () => settingsPopoverController?.resetMicLevel(),
  };

  function syncGraphicsControls() {
    settingsPopoverController?.syncGraphicsControls();
  }

  function syncAudioProcessingControls() {
    settingsPopoverController?.syncAudioProcessingControls();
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
    roomPopoverController?.updatePresenceDndNotice();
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
    const errorMsg = captionLanguageUnsupportedTag
      ? t('hud.captionLanguageUnsupported', { lang: captionLanguageUnsupportedTag })
      : '';
    liveCaptions?.syncLanguageSelect(captionLanguage);
    liveCaptions?.hud.setLanguageError(errorMsg);
    settingsPopoverController?.updateLiveCaptionsUI();
  }

  function setCaptionLanguage(nextLang) {
    const normalized = typeof nextLang === 'string' && nextLang.trim() ? nextLang.trim() : 'auto';
    const changed = captionLanguage !== normalized;
    captionLanguage = normalized;
    captionLanguageUnsupportedTag = '';
    writeStorage(AUDIO_STORAGE_KEYS.captionLanguage, normalized);
    updateLiveCaptionsUI();
    liveCaptions?.capture.refreshLanguage();
    if (changed) {
      announcer.announcePolite(
        t('hud.captionLanguageChangedAnnounce', {
          lang: normalized === 'auto' ? t('hud.captionLanguageAuto') : normalized,
        }),
      );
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
      captionLanguageUnsupportedTag = '';
      void ensureLiveCaptions().then((lc) => {
        if (!lc) return;
        lc.hud.clearDismissedNotice?.();
        lc.capture.restart();
        lc.hud.sync();
      });
    } else if (liveCaptions) {
      overlayManager.close('voice-transcript-drawer', {
        reason: 'programmatic',
        restoreFocus: false,
      });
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
    settingsPopoverController?.updateQuietModeUI();
    updatePresenceDndNotice();
  }

  function updateDesktopAlertsUI() {
    settingsPopoverController?.updateDesktopAlertsUI();
  }

  function clearGhostButtonClickSuppression() {
    if (suppressGhostButtonClickTimer !== null) {
      clearTimeout(suppressGhostButtonClickTimer);
      suppressGhostButtonClickTimer = null;
    }
    suppressGhostButtonClick = false;
  }

  function scheduleGhostButtonClickSuppressionReset() {
    if (suppressGhostButtonClickTimer !== null) {
      clearTimeout(suppressGhostButtonClickTimer);
    }
    suppressGhostButtonClickTimer = setTimeout(() => {
      suppressGhostButtonClickTimer = null;
      suppressGhostButtonClick = false;
    }, 0);
  }

  function updateGhostModeUI() {
    if (ghostButton) {
      ghostButton.dataset.state = ghostMode ? 'on' : 'off';
      ghostButton.setAttribute('aria-pressed', String(ghostMode));
    }
    if (ghostModePill) {
      ghostModePill.hidden = !ghostMode;
    }
    if (ghostModeLabel) {
      const toggledActive =
        (ghostButtonToggled || Boolean(touchControlsController?.isTouchGhostToggled?.())) &&
        !ghostKeyHeld &&
        ghostButtonPointerId === null;
      ghostModeLabel.textContent = t(
        ghostKeyHeld
          ? 'hud.ghostPill'
          : toggledActive
            ? 'hud.ghostPillToggle'
            : 'hud.ghostPillHold',
      );
    }
    if (ghostHint) {
      ghostHint.dataset.active = ghostMode ? 'true' : 'false';
    }
    touchControlsController?.syncTouchGhostUI?.(ghostMode);
  }

  function setGhostMode(next) {
    const enabled = Boolean(next);
    if (ghostMode === enabled) {
      updateGhostModeUI();
      return ghostMode;
    }
    ghostMode = enabled;
    if (enabled && !quietMode) {
      localVoiceSpeaking = false;
    }
    getVoice()?.setGhostMode?.(enabled);
    world.setLocalGhostMode?.(enabled);
    updateGhostModeUI();
    syncWebcamProximity();
    syncMusicDucking();
    announcer.announcePolite(
      t(enabled ? 'hud.ghostEnabledAnnounce' : 'hud.ghostDisabledAnnounce'),
      { dedupeKey: 'ghost-mode' },
    );
    return ghostMode;
  }

  function syncGhostModeFromHolds() {
    setGhostMode(
      ghostKeyHeld || ghostButtonPointerId !== null || ghostButtonToggled || touchGhostHeld,
    );
  }

  function setGhostKeyHeld(held) {
    ghostKeyHeld = Boolean(held);
    syncGhostModeFromHolds();
  }

  function releaseGhostHolds(scope = 'all', pointerId = ghostButtonPointerId) {
    let releasedPointer = false;
    if (scope === 'all' || scope === 'key') {
      ghostKeyHeld = false;
    }
    if (scope === 'all' || scope === 'pointer') {
      if (
        ghostButtonPointerId !== null &&
        (pointerId === null || pointerId === ghostButtonPointerId)
      ) {
        const activeId = ghostButtonPointerId;
        ghostButtonPointerId = null;
        releasedPointer = true;
        try {
          if (ghostButton?.hasPointerCapture?.(activeId)) {
            ghostButton.releasePointerCapture(activeId);
          }
        } catch {}
      }
    }
    if (scope === 'all' || scope === 'toggle') {
      ghostButtonToggled = false;
    }
    if (scope === 'all' || scope === 'touch') {
      touchGhostHeld = false;
      if (scope === 'all') {
        touchControlsController?.releaseTouchGhostHold?.('all');
      }
    }
    if (scope === 'all') {
      clearGhostButtonClickSuppression();
    } else if (releasedPointer && suppressGhostButtonClick) {
      scheduleGhostButtonClickSuppressionReset();
    }
    syncGhostModeFromHolds();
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
      clearPresenceMicPrompt();
    } else if (micMessageKey === 'quiet.unavailableTitle') {
      showMic(micState, '', null);
    }
    getVoice()?.setQuietMode?.(enabled);
    world.setLocalQuietMode?.(enabled);
    updateQuietModeUI();
    hudRoomController?.render({ announce: false });
    activeSpeakerHud.sync();
    syncWebcamProximity();
    if (enabled) {
      overlayManager.close('voice-transcript-drawer', {
        reason: 'programmatic',
        restoreFocus: false,
      });
    }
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
    if (nextQuiet && typeof dismissToastByKey === 'function') {
      dismissToastByKey(`follow-invite:${id}`);
    }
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
        dismissToastByKey(`follow-invite:${id}`);
      }
      const removedTarget = resolveRemovedTargetRecipient({
        chatTarget,
        peerId: id,
        fallbackName: peer?.name,
      });
      if (removedTarget) {
        if (removedTarget.isGroupRemaining) {
          removeChatTargetRecipient(id, { announce: false });
          showChatStatus(t('chat.dmGroupRecipientBlocked', { name: removedTarget.name }));
        } else {
          clearChatTarget();
          showChatStatus(t('chat.recipientBlocked', { name: removedTarget.name }));
        }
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
                const micTestBtn = settingsPopoverController?.getMicTestToggle?.() ?? null;
                if (
                  source === 'test' &&
                  audioSettings?.open &&
                  micTestBtn &&
                  !micTestBtn.hidden &&
                  !micTestBtn.disabled
                ) {
                  micTestBtn.focus({ preventScroll: true });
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
    megaphoneKey,
    guestSpotlightKey,
    rangeKey,
    announce,
    inRangeCount,
  }) {
    const spotlightSpeakerIds = getSpotlightSpeakerIds();
    const count =
      inRangeCount !== undefined
        ? inRangeCount
        : countVisitorsInVoiceRange(self, others, { blockedPeers, spotlightSpeakerIds });
    const privateZone = getActivePrivateZone();
    const spotlightZone = privateZone ? null : getActiveSpotlightZone();
    const broadcastMode = privateZone || spotlightZone ? null : getSelfBroadcastMode();
    const key = getActivePttKeyLabel();
    const message = privateZone
      ? t(privateKey, { count, name: localizeSpot(privateZone).name, key })
      : spotlightZone
        ? t(spotlightKey, { count, name: localizeSpot(spotlightZone).name, key })
        : broadcastMode === 'megaphone' && megaphoneKey
          ? t(megaphoneKey, { count, key })
          : broadcastMode === 'spotlight' && guestSpotlightKey
            ? t(guestSpotlightKey, { count, key })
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
        megaphoneKey: 'voice.micOnMegaphoneCount',
        guestSpotlightKey: 'voice.micOnGuestSpotlightCount',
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
    if (micState === 'hold-muted') {
      const message = t('voice.ptmHoldMuted', { key: getActivePttKeyLabel() });
      setMicStatusText('hold-muted', message);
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
        megaphoneKey: isCoarsePointer
          ? 'voice.pttStandbyTouchMegaphoneCount'
          : 'voice.pttStandbyMegaphoneCount',
        guestSpotlightKey: isCoarsePointer
          ? 'voice.pttStandbyTouchGuestSpotlightCount'
          : 'voice.pttStandbyGuestSpotlightCount',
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
    settingsPopoverController?.updateCameraUI();
    photoController?.syncCameraUI();
    const zoomDistance = world?.cameraZoomDistance ?? 0;
    const atMinZoom = !isThird;
    const atMaxZoom = isThird && zoomDistance >= MAX_CAMERA_ZOOM_DISTANCE - 1e-6;
    navPadController?.syncZoomButtons({ atMinZoom, atMaxZoom });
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

  function syncSettingsPhotoButton() {
    settingsPopoverController?.syncSettingsPhotoButton();
  }

  function stepPhotoZoom(direction) {
    return photoController?.stepZoom(direction) ?? null;
  }

  function updatePhotoUI() {
    if (photoController) {
      photoController.updateUI();
      return;
    }
    syncSettingsPhotoButton();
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

  function cancelPhotoCountdown(options) {
    return Boolean(photoController?.cancelCountdown(options));
  }

  function takePhoto(mode = 'download') {
    return photoController?.takePhoto(mode);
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
    if (!riding) {
      const listenerFloor = Number.isFinite(self.floor) ? self.floor : 0;
      const regionName = regionAt(self.x, self.north, listenerFloor)?.[0] ?? place ?? '';
      if (isEnclosedLocation({ regionName })) {
        return false;
      }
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
    const spatial = computeReactionAudio(self, npcReaction, world.yaw, {
      maxRange: REMOTE_NPC_REACTION_AUDIBLE_RANGE,
      maxFloorDiff: remote ? 3.0 : Infinity,
      minGain: remote ? 0.03 : 0,
    });
    if (!spatial) return false;
    const lookupRegion = typeof regionAt === 'function' ? regionAt : null;
    const classifyEnclosed = typeof isEnclosedLocation === 'function' ? isEnclosedLocation : null;
    const matchEnclosure = typeof enclosuresMatch === 'function' ? enclosuresMatch : null;
    if (classifyEnclosed && matchEnclosure) {
      const listenerFloor = Number.isFinite(self.floor) ? self.floor : 0;
      const listenerRegionName =
        lookupRegion?.(self.x, self.north, listenerFloor)?.[0] ??
        (typeof place === 'string' ? place : '');
      const listenerEnclosed = classifyEnclosed({ regionName: listenerRegionName });
      const npcFloor = Number.isFinite(npcReaction.floor) ? npcReaction.floor : listenerFloor;
      const npcRegionName =
        typeof npcReaction.regionName === 'string'
          ? npcReaction.regionName
          : (lookupRegion?.(npcReaction.x, npcReaction.north, npcFloor)?.[0] ?? '');
      const npcEnclosed =
        typeof npcReaction.enclosed === 'boolean'
          ? npcReaction.enclosed
          : classifyEnclosed({ regionName: npcRegionName });
      if (!matchEnclosure(listenerEnclosed, listenerRegionName, npcEnclosed, npcRegionName)) {
        return false;
      }
    }
    const gainScale = remote ? spatial.gainScale : Math.max(0.15, spatial.gainScale);
    cocoAudio.playNpcTalkChime?.(npcReaction.soundKind, spatial.pan, gainScale);
    return true;
  }

  function isTrackableToastReturnFocus(el) {
    return (
      el instanceof HTMLElement &&
      el !== document.body &&
      el !== document.documentElement &&
      el !== interactiveToast &&
      !interactiveToast?.contains?.(el) &&
      el !== eventToast &&
      !eventToast?.contains?.(el)
    );
  }

  let toastCtrl = null;
  const ensureToastController = createDeferredLoader(
    () =>
      Promise.all([
        import('./hud-toasts.css'),
        import('./hud-toasts.js'),
        loadFeatureLocale('toast'),
      ]).then(([, { createHudToastController, mountHudToastSlot }]) => {
        if (!toastCtrl) {
          const mounted = mountHudToastSlot(hud);
          interactiveToast = mounted.interactiveToast;
          eventToast = mounted.eventToast;
          toastCtrl = createHudToastController({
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
        }
        return toastCtrl;
      }),
    { fallback: null, logLabel: 'hud toasts' },
  );
  const hasActiveInteractiveToast = () => Boolean(toastCtrl?.hasActiveInteractive());
  const refreshInteractiveToastLocale = () => toastCtrl?.refreshInteractiveLocale();
  const dismissToast = (options) => toastCtrl?.dismissToast(options);
  const dismissToastByKey = (key, options) => Boolean(toastCtrl?.dismissByKey(key, options));
  const setInteractiveToastsPaused = (paused, options) =>
    toastCtrl?.setInteractivePaused(paused, options);
  const dismissStatusToast = () => toastCtrl?.dismissStatus();
  const dismissToastsByScope = (scope, options) => toastCtrl?.dismissByScope(scope, options);
  const dismissAllToasts = (options) => toastCtrl?.dismissAll(options);
  function showToast(title, detail, options) {
    if (toastCtrl) return toastCtrl.showToast(title, detail, options);
    void ensureToastController().then((ctrl) => ctrl?.showToast(title, detail, options));
    return true;
  }
  const toastController = {
    hasActiveInteractive: hasActiveInteractiveToast,
    refreshInteractiveLocale: refreshInteractiveToastLocale,
    dismissToast,
    dismissByKey: dismissToastByKey,
    setInteractivePaused: setInteractiveToastsPaused,
    dismissStatus: dismissStatusToast,
    dismissByScope: dismissToastsByScope,
    dismissAll: dismissAllToasts,
    showToast,
  };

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
    const isBusy = Boolean(action?.busy) || npcTalkPending;
    if (isBusy) spotAction.setAttribute?.('aria-busy', 'true');
    else spotAction.removeAttribute?.('aria-busy');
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

  function syncHudMicModeOptionLabel(label) {
    settingsPopoverController?.syncHudMicModeOptionLabel(label);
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

  const isCandleShrine = (spot) => spot?.kind === 'shrine' && spot?.event === 'shrine_lanterns';
  const ensureSpotFeedback = createDeferredLoader(() => import('./spot-feedback.js'), {
    fallback: null,
    logLabel: 'spot feedback',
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
        const spotSnapshot = nearestSpot;
        const px = x;
        const pn = north;
        const pf = floor;
        const yaw = world.yaw;
        const archetype =
          spotSnapshot.event === 'alebrije_swoop' ? resolveAlebrijeArchetypeAt(px, pn, pf) : null;
        void ensureSpotFeedback().then((mod) => {
          if (!mod) return;
          const feedback = mod.resolveSpotDiscoveryFeedback(spotSnapshot, {
            player: { x: px, north: pn },
            yaw,
            archetype,
          });
          world.celebrate(feedback.effect, px, pn, pf);
          mod.playFeedbackAudio(cocoAudio, feedback.audio);
        });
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
          enclosed: typeof riding !== 'undefined' && riding ? false : undefined,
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
      const transitRegionName =
        (typeof regionAt === 'function' ? regionAt(x, north, floor)?.[0] : null) ??
        pose.nearStation?.name ??
        (typeof place === 'string' ? place : '');
      const rawTransitMood =
        typeof resolveZoneAtmospherePreset === 'function'
          ? resolveZoneAtmospherePreset({ regionName: transitRegionName, floor })
          : 'outdoor';
      const transitMood =
        typeof zoneMoodHysteresis !== 'undefined' && zoneMoodHysteresis
          ? zoneMoodHysteresis.update({ preset: rawTransitMood, x, north, floor, nowMs })
          : rawTransitMood;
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
        world.setMood(transitMood, { enclosed: false });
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
      world.setMood(transitMood, { enclosed: false });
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
          const evSnapshot = ev;
          const px = x;
          const pn = north;
          const pf = floor;
          const yaw = world.yaw;
          const archetype =
            evSnapshot.effect === 'alebrije_swoop' ? resolveAlebrijeArchetypeAt(px, pn, pf) : null;
          void ensureSpotFeedback().then((mod) => {
            if (!mod) return;
            const feedback = mod.resolveStreetEventFeedback(evSnapshot, {
              firstTime: true,
              player: { x: px, north: pn },
              yaw,
              archetype,
            });
            world.celebrate(feedback.effect, px, pn, pf);
            mod.playFeedbackAudio(cocoAudio, feedback.audio);
            mod.playFeedbackAudio(cocoAudio, feedback.extraAudio);
          });
          const locEv = localizeEvent(ev);
          showToast(`${locEv.title} (${triggeredEvents.size}/${events.length})`, locEv.detail);
          break;
        } else if (nowMs - lastAt > 42_000) {
          // Re-visiting any street gently replays its magical visual swirl so every walk stays alive!
          eventCooldowns.set(ev.id, nowMs);
          const evSnapshot = ev;
          const px = x;
          const pn = north;
          const pf = floor;
          const yaw = world.yaw;
          const archetype =
            evSnapshot.effect === 'alebrije_swoop' ? resolveAlebrijeArchetypeAt(px, pn, pf) : null;
          void ensureSpotFeedback().then((mod) => {
            if (!mod) return;
            const feedback = mod.resolveStreetEventFeedback(evSnapshot, {
              firstTime: false,
              player: { x: px, north: pn },
              yaw,
              archetype,
            });
            world.celebrate(feedback.effect, px, pn, pf);
            mod.playFeedbackAudio(cocoAudio, feedback.extraAudio);
          });
          break;
        }
      }
    }

    // 3. Collect all in-range Landmark Spots (and trigger first-time discovery for nearest)
    const { nearSpots, nearestSpot } = checkLandmarkDiscovery();

    // 3b. Data-driven zone atmosphere preset (9 district themes + cave, tunnel, gothic_hall) before sky sighting gate
    const regionName = regionAt(x, north, floor)?.[0] ?? place ?? '';
    const spotKind = typeof nearestSpot?.kind === 'string' ? nearestSpot.kind.toLowerCase() : '';
    const rawMood =
      typeof resolveZoneAtmospherePreset === 'function'
        ? resolveZoneAtmospherePreset({ regionName, spotKind, floor })
        : 'outdoor';
    const enclosed = isEnclosedLocation({
      regionName,
      mood: rawMood,
      spotKind: nearestSpot?.kind,
    });
    const mood =
      typeof zoneMoodHysteresis !== 'undefined' && zoneMoodHysteresis
        ? zoneMoodHysteresis.update({ preset: rawMood, x, north, floor, nowMs })
        : rawMood;
    world.setMood(mood, { enclosed });

    // 3c. Throttled sky sighting check for soaring alebrijes (gated indoors and underground)
    if (!enclosed) {
      checkAlebrijeSighting();
    }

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
        if (d <= BENCH_SIT_MAX_HORIZONTAL && Math.abs(floor - b.floor) <= BENCH_SIT_MAX_VERTICAL) {
          const locBench = localizeBench(b);
          const isPendingBench = Boolean(pendingBenchSeat && pendingBenchSeat.benchId === b.id);
          candidates.push({
            id: `bench:${b.id}`,
            type: 'bench',
            bench: b,
            busy: isPendingBench,
            label: isPendingBench
              ? t('prompt.benchPending', { name: locBench.name })
              : `${locBench.label} · ${locBench.name}`,
            x: b.x,
            north: b.north,
          });
        }
      }
    }

    // In-range Coco Skeleton NPCs
    const nearNpcs = world.npcs?.nearbyNpcs(x, north, floor, 3.6) ?? [];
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

  function completePlatformArrival(
    dest,
    { mode, lineId, transitSeq: seq, toastTitle, toastDetail },
  ) {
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
          ...(seq !== undefined ? { transitSeq: seq } : {}),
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
    transitSeq += 1;
    world?.setRiding(false);
    manualSelectionId = null;
    manualSelectionOrigin = null;
    lastRideMoveHintAt = -Infinity;
    completePlatformArrival(dest, {
      mode: 'disembark',
      transitSeq,
      toastTitle: t('toast.disembarkTitle', { station: localizeStation(dest) }),
      toastDetail: t('toast.disembarkDetail'),
    });
  }

  function resolveLocalBenchReturnPose(seat) {
    const ret = seat?.returnPose;
    if (
      ret &&
      Number.isFinite(ret.x) &&
      Number.isFinite(ret.north) &&
      Number.isFinite(ret.floor) &&
      canStand(ret.x, ret.north, ret.floor)
    ) {
      return { x: ret.x, north: ret.north, floor: ret.floor };
    }
    const bench = seat?.bench;
    const originX = bench?.x ?? self?.x ?? 0;
    const originNorth = bench?.north ?? self?.north ?? 0;
    const originFloor = bench?.floor ?? self?.floor ?? 0;
    const baseAngle = Number.isFinite(bench?.yaw) ? bench.yaw : (self?.angle ?? 0);
    const offset = findStandableOffset(originX, originNorth, originFloor, {
      radii: [0.85, 1.0, 1.3, 1.6, 2.0, 2.5, 3.0],
      baseAngle,
    });
    if (offset && canStand(offset.x, offset.north, offset.floor)) {
      return { x: offset.x, north: offset.north, floor: offset.floor };
    }
    return null;
  }

  function clearPendingBenchSeat({ bumpSeq = false, refreshPrompt = false } = {}) {
    if (!pendingBenchSeat) return false;
    if (pendingBenchSeat.timer != null) {
      clearTimeout(pendingBenchSeat.timer);
    }
    pendingBenchSeat = null;
    if (bumpSeq) {
      seatSeq += 1;
    }
    if (typeof spotAction !== 'undefined' && spotAction && !npcTalkPending) {
      spotAction.removeAttribute?.('aria-busy');
    }
    if (refreshPrompt && self) {
      checkInteractions();
    }
    return true;
  }

  function resolveSeatRejectionFeedback(reason, bench) {
    const locBench = bench ? localizeBench(bench) : null;
    const benchName = locBench?.name ?? '';
    switch (reason) {
      case 'occupied':
        return {
          title: t('toast.benchRejectedOccupiedTitle'),
          detail: benchName
            ? t('toast.benchRejectedOccupiedDetail', { name: benchName })
            : t('toast.benchRejectedOccupiedDetailFallback'),
        };
      case 'out_of_range':
        return {
          title: t('toast.benchRejectedOutOfRangeTitle'),
          detail: benchName
            ? t('toast.benchRejectedOutOfRangeDetail', { name: benchName })
            : t('toast.benchRejectedOutOfRangeDetailFallback'),
        };
      case 'riding':
        return {
          title: t('toast.benchRejectedRidingTitle'),
          detail: t('toast.benchRejectedRidingDetail'),
        };
      case 'rate_limited':
        return {
          title: t('toast.benchRejectedRateLimitedTitle'),
          detail: t('toast.benchRejectedRateLimitedDetail'),
        };
      case 'invalid_bench':
      default:
        return {
          title: t('toast.benchRejectedUnavailableTitle'),
          detail: t('toast.benchRejectedUnavailableDetail'),
        };
    }
  }

  function restoreBenchSeatReturnPose({ notifyServer = true } = {}) {
    if (!activeBenchSeat) return false;
    const seat = activeBenchSeat;
    activeBenchSeat = null;
    seatSeq += 1;
    if (self) {
      const exitPose = resolveLocalBenchReturnPose(seat);
      if (exitPose) {
        self.x = exitPose.x;
        self.north = exitPose.north;
        self.floor = exitPose.floor;
      }
      delete self.sitDrop;
      world.snapLocalVisuals(self);
      districtMap?.syncSelf({ positionChanged: true });
      positionDirty = true;
    }
    if (notifyServer && socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'seat', mode: 'stand', seatSeq }));
    }
    return true;
  }

  function warpToPlatform(dest, lineId) {
    cancelClickToMove({ clearHover: true });
    wayfinding?.stopFollowing({ reason: 'transit', silent: true });
    manualSelectionId = null;
    manualSelectionOrigin = null;
    navInput.pendingWalk = null;
    dirty = false;
    positionDirty = false;
    if (typeof clearPendingBenchSeat === 'function') {
      clearPendingBenchSeat({ bumpSeq: true });
    }
    if (activeBenchSeat) {
      activeBenchSeat = null;
      seatSeq += 1;
    }
    if (sitting) {
      sitting = false;
      if (self) self.sitting = false;
      if (self) delete self.sitDrop;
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
        const hadBenchSeat = restoreBenchSeatReturnPose({ notifyServer: true });
        sitting = false;
        if (self) {
          self.sitting = false;
          delete self.sitDrop;
        }
        world.setSitting(false);
        if (!hadBenchSeat) {
          dirty = true;
        } else {
          dirty = false;
          lastMove = performance.now();
          updatePlace();
        }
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
      moveEnvelope.reset();
      if (typeof clearPendingBenchSeat === 'function') {
        clearPendingBenchSeat({ bumpSeq: true });
      }
      if (activeBenchSeat) {
        restoreBenchSeatReturnPose({ notifyServer: false });
      }
      if (sitting) dirty = true;
      sitting = false;
      if (self) {
        self.sitting = false;
        delete self.sitDrop;
      }
      world.setSitting(false);
      if (dirty && socket?.readyState === WebSocket.OPEN) {
        socket.send(
          JSON.stringify({
            type: 'move',
            x: quantizeMoveCoord(self.x),
            north: quantizeMoveCoord(self.north),
            angle: quantizeMoveCoord(self.angle),
            sitting: false,
          }),
        );
        dirty = false;
        lastMove = performance.now();
      }
      manualSelectionId = null;
      manualSelectionOrigin = null;
      lastRideMoveHintAt = -Infinity;
      transitSeq += 1;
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
        socket.send(
          JSON.stringify({ type: 'transit', mode: 'board', vehicle: b.vehicle.id, transitSeq }),
        );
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
      if (pendingBenchSeat && pendingBenchSeat.benchId === act.bench.id) {
        return;
      }
      if (pendingBenchSeat) {
        clearPendingBenchSeat({ bumpSeq: true });
      }
      cancelClickToMove({ clearHover: true });
      wayfinding?.stopFollowing({ reason: 'sit', silent: true });
      moveEnvelope.reset();
      if (dirty && !activeBenchSeat && socket?.readyState === WebSocket.OPEN) {
        socket.send(
          JSON.stringify({
            type: 'move',
            x: quantizeMoveCoord(self.x),
            north: quantizeMoveCoord(self.north),
            angle: quantizeMoveCoord(self.angle),
            sitting: false,
          }),
        );
        dirty = false;
        lastMove = performance.now();
      }
      const returnPose = canStand(self.x, self.north, self.floor)
        ? { x: self.x, north: self.north, floor: self.floor }
        : (findStandableOffset(self.x, self.north, self.floor, {
            radii: [0.85, 1.0, 1.3, 1.6, 2.0, 2.5, 3.0],
            baseAngle: act.bench.yaw,
          }) ?? { x: self.x, north: self.north, floor: self.floor });
      seatSeq += 1;
      if (socket?.readyState === WebSocket.OPEN) {
        const requestSeq = seatSeq;
        const timer = setTimeout(() => {
          if (pendingBenchSeat?.seatSeq === requestSeq) {
            clearPendingBenchSeat({ bumpSeq: true, refreshPrompt: true });
          }
        }, BENCH_SEAT_PENDING_TIMEOUT_MS);
        pendingBenchSeat = {
          bench: act.bench,
          benchId: act.bench.id,
          seatSeq: requestSeq,
          returnPose,
          timer,
        };
        socket.send(
          JSON.stringify({ type: 'seat', mode: 'sit', benchId: act.bench.id, seatSeq: requestSeq }),
        );
        dirty = false;
        lastMove = performance.now();
        checkInteractions();
        return;
      }
      const slotPose = computeBenchSlotPose(act.bench, 0);
      activeBenchSeat = {
        bench: act.bench,
        benchId: act.bench.id,
        slotIndex: slotPose.slotIndex,
        sitDrop: slotPose.sitDrop,
        returnPose,
      };
      sitting = true;
      self.x = slotPose.x;
      self.north = slotPose.north;
      self.floor = slotPose.floor;
      self.angle = act.bench.yaw;
      self.sitting = true;
      self.sitDrop = slotPose.sitDrop;
      if (typeof stopLocalDance === 'function') stopLocalDance();
      world.setSitting(true, act.bench.yaw, slotPose.sitDrop);
      world.snapLocalVisuals(self);
      dirty = true;
      lookController.syncAimMarker();
      districtMap?.syncSelf({ positionChanged: true });
      updatePlace();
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
        moveEnvelope.reset();
        const hadBenchSeat = sitting ? restoreBenchSeatReturnPose({ notifyServer: true }) : false;
        sitting = !sitting;
        if (self) {
          self.sitting = sitting;
          if (!sitting) delete self.sitDrop;
        }
        world.setSitting(sitting);
        dirty = !hadBenchSeat;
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
        if (meetingRuntime) {
          meetingRuntime.triggerSlideAction(spot.id, action);
        } else {
          void ensureMeetingRuntime().then((runtime) => {
            runtime?.triggerSlideAction(spot.id, action);
          });
        }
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
      const px = self.x;
      const pn = self.north;
      const pf = self.floor;
      const yaw = world.yaw;
      void ensureSpotFeedback().then((mod) => {
        if (!mod || !self) return;
        const feedback = mod.resolveSpotInteractionFeedback(spot, {
          locSpot,
          transit,
          counters: { gymReps, candlesLit, marketSamples },
          player: self,
          yaw,
          archetype: spotArchetype,
        });
        gymReps = feedback.counters.gymReps;
        candlesLit = feedback.counters.candlesLit;
        marketSamples = feedback.counters.marketSamples;
        mod.playFeedbackAudio(cocoAudio, feedback.audio);
        if (feedback.effect) {
          world.celebrate(feedback.effect, px, pn, pf);
        }
        const toastTitle = feedback.toast.titleKey
          ? t(feedback.toast.titleKey, feedback.toast.titleParams)
          : feedback.toast.title;
        const toastDetail = feedback.toast.detailKey
          ? t(feedback.toast.detailKey, feedback.toast.detailParams)
          : feedback.toast.detail;
        showToast(toastTitle, toastDetail);
        if (feedback.refreshInteractions) checkInteractions();
      });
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
        loadFeatureLocale('map'),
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
    photoBar: null,
    primaryFocus: null,
    fallbackFocus: [],
    overlayManager,
    canEnter: () => Boolean(self),
    focusWorld,
    releaseLook,
    onStateChange: (active) => {
      overlayManager.close('photo-tools', { reason: 'programmatic', restoreFocus: false });
      photoMode = active;
      photoController?.resetToolsOpen();
      if (!photoMode) {
        stopLocalDance();
        photoZoomFov = PHOTO_FOV_DEFAULT;
        world?.resetPhotoFov?.();
        photoController?.resetForExit();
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
      document.body.classList.toggle(
        'photo-mode-move',
        photoMode && Boolean(photoController?.isMoveEnabled()),
      );
      if (!photoMode) {
        setInteractiveToastsPaused(false);
      }
      wayfinding?.setPhotoMode?.(photoMode);
      syncVoiceRangeHalo();
      updatePhotoUI();
    },
    onAnnounce: (active) => {
      if (active) {
        const detailKey = coarsePointer.matches
          ? 'photo.toastEnterDetailTouch'
          : isSpaceBoundToPtt()
            ? 'photo.toastEnterDetailEnter'
            : 'photo.toastEnterDetail';
        showToast(t('photo.toastEnterTitle'), t(detailKey));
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
      if (typeof roomStatus !== 'undefined' && !ensureHudRoomSwitcher.isLoaded?.()) {
        roomStatus.setLoading();
      }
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

    if (eventToast && !eventToast.hidden && !presenceToastActive) {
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
      Promise.all([
        import('./hud-onboarding.css'),
        import('./hud-onboarding.js'),
        loadFeatureLocale('onboarding'),
      ]).then(([, { createOnboardingChecklistController, mountOnboardingChecklist }]) => {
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
      }),
    {
      fallback: null,
      triggers: () =>
        [settingsPopoverController?.getOnboardingReplayToggle?.(), audioSettingsSummary].filter(
          Boolean,
        ),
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

  const ensureSettingsPopover = createDeferredLoader(
    () =>
      Promise.all([import('./hud-settings-popover.css'), import('./hud-settings-popover.js')]).then(
        ([, mod]) => {
          if (!settingsPopoverController) {
            settingsPopoverController = mod.createHudSettingsPopoverController({
              doc: document,
              get,
              audioSettings,
              audioSettingsSummary,
              motionButton,
              coarsePointer,
              applyStaticLocale,
              bindLocaleButton,
              cocoAudio,
              audioStorageKeys: AUDIO_STORAGE_KEYS,
              musicDuckingStorageKey: MUSIC_DUCKING_STORAGE_KEY,
              writeStorage,
              getLocalStorage,
              getSelf: () => self,
              getSocket: () => socket,
              getWorld: () => world,
              getVoice,
              getVoiceInitPromise,
              initVoiceForConnection,
              getVoiceVolume,
              setVoiceVolume,
              getLookSensitivity,
              setLookSensitivity,
              getInvertY,
              setInvertY,
              getGraphicsSettings,
              setGraphicsSettings,
              getSavedAudioProcessing,
              setSavedAudioProcessing,
              getSavedMicMode,
              getActivePttKey,
              getActivePttKeyLabel,
              getPttMigrationNotice,
              applyPttKeySelection,
              applyMicModeSelection,
              applyMicDeviceSelection,
              applyOutputDevice,
              runSpeakerTest,
              getSpeakerStatusKey: () => bridge.getSpeakerStatusKey?.(),
              populateAudioDeviceSelect: bridge.populateAudioDeviceSelect,
              getMusicDuckingEnabled: () => musicDuckingEnabled,
              setMusicDuckingEnabled: (value) => {
                musicDuckingEnabled = Boolean(value);
              },
              getMusicDuckingActive: () => musicDuckingActive,
              syncMusicDucking,
              getQuietMode: () => quietMode,
              setQuietMode,
              getLiveCaptionsEnabled: () => liveCaptionsEnabled,
              setLiveCaptionsEnabled,
              getCaptionLanguage: () => captionLanguage,
              getCaptionLanguageError: () => captionLanguageUnsupportedTag,
              getLiveCaptions: () => liveCaptions,
              onCaptionLanguageChange: (next) => setCaptionLanguage(next),
              getCharacterShortcutsEnabled: () => characterShortcutsEnabled,
              setCharacterShortcuts,
              getPhotoMode: () => photoMode,
              setPhotoMode,
              getRespawnEnabled: () => respawnEnabled,
              spots,
              localizeSpot,
              getHomeSpotId: () => homeSpotId,
              setHomeSpotId,
              getBackgroundAlerts: () => backgroundAlerts,
              ensureBackgroundAlerts,
              handleAudioToggleClick,
              ensureWebcamRuntime,
              getWebcamRuntime: () => webcamRuntime,
              setSavedCameraDeviceId,
              getSavedWebcamLowBandwidth,
              setSavedWebcamLowBandwidth,
              getSavedWebcamHideIncomingVideo,
              setSavedWebcamHideIncomingVideo,
              getSavedWebcamBlur,
              setSavedWebcamBlur,
              refreshCameraDevices,
              toggleCameraView,
              requestTeleport,
              overlayManager,
              activeSpeakerHud,
              soloBannerController,
              clearDeferredOnboarding,
              ensureOnboardingChecklist,
              getOnboardingBodyScrollObserver: () => onboardingBodyScrollObserver,
              focusWorld,
              releaseHudFocus,
              announcer,
              renderMicTestUI,
              renderSpeakerStatus,
            });
            pttKeyController = settingsPopoverController.pttKeyController;
            controlsHelpToggle = settingsPopoverController.getControlsHelpToggle();
            navPadToggle = settingsPopoverController.getNavPadToggle();
            settingsPhotoButton = settingsPopoverController.getSettingsPhotoButton();
            webcamDeviceSelect = get('webcam-device');
            settingsWebcamPreviewSubscriber = settingsPopoverController.renderWebcamPreviewState;
            attachSettingsWebcamPreviewSubscriber();
            renderSettingsWebcamUI();
            void refreshCameraDevices();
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
          }
          settingsStatus.remove();
          return mod;
        },
      ),
    {
      fallback: null,
      triggers: () => [audioSettingsSummary].filter(Boolean),
      logLabel: 'settings popover',
      onError: settingsStatus.handleLoadError,
    },
  );

  overlayManager.register('audio-settings', {
    element: audioSettings,
    trigger: audioSettingsSummary,
    isDetails: true,
    onOpen: () => {
      if (!ensureSettingsPopover.isLoaded()) settingsStatus.setLoading();
      openSettingsPopover();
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
      navPadController?.focusClose();
    }
  }

  const ensureNavPad = createDeferredLoader(
    () =>
      Promise.all([import('./hud-nav-controls.css'), import('./hud-nav-pad.js')]).then(
        ([, { createHudNavPadController }]) => {
          if (!navPadController) {
            navPadController = createHudNavPadController({
              doc: document,
              get,
              hud,
              chatInput,
              navInput,
              holdDelayMs: HOLD_DELAY_MS,
              padTapYaw: PAD_TAP_YAW,
              padTapPitch: PAD_TAP_PITCH,
              padTapStep: PAD_TAP_STEP,
              applyStaticLocale,
              getSelf: () => self,
              applyTurn,
              resetCameraPitch,
              stepWorldZoom,
              overlayManager,
              releaseHudFocus,
            });
            navPad = navPadController.element;
            navPadOverlay.element = navPad;
            syncNavPadTriggers();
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
        ([, { createHudTouchControlsController }]) => {
          if (!touchControlsController) {
            touchControlsController = createHudTouchControlsController({
              doc: document,
              get,
              hud,
              chatInput,
              coarsePointer,
              navInput,
              walkSpeed: WALK_SPEED,
              runSpeed: RUN_SPEED,
              applyStaticLocale,
              getSelf: () => self,
              getSocket: () => socket,
              getVoice,
              getVoiceInitPromise,
              initVoiceForConnection,
              getSavedMicMode,
              getMicState: () => micState,
              getQuietMode: () => quietMode,
              notifyMicUnavailableInQuietMode,
              isRoomMicsLockedForSelf,
              notifyMicLockedByHost,
              onBeforeUnmute: ensureActiveBeforeUnmute,
              hasActiveOrPendingClickToMove,
              cancelClickToMove,
              setTouchMode,
              releaseHudFocus,
              announcer,
              onGhostHoldChange: (held) => {
                touchGhostHeld = Boolean(held);
                syncGhostModeFromHolds();
              },
            });
            touchModeToggle = touchControlsController.getTouchModeToggle();
            overlayManager.attachTrigger('nav-pad', touchModeToggle);
            syncTouchModeUI(navInput.touchMode);
            syncTouchPttUI();
            touchControlsController.syncTouchGhostUI?.(ghostMode);
          }
          return touchControlsController.element;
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
      chatImageControllerPromise = Promise.all([
        import('./chat-images.css'),
        import('./chat-images.js'),
      ])
        .then(([, { createChatImageController }]) => {
          chatImageController = createChatImageController({
            hud,
            overlayManager,
            isChatComposerBlocked,
            getActiveRoomId,
            getSessionToken: () => resumeToken,
            getChatQuery: () => chatQuery,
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
    if (typeof ensureChatRichUiCss === 'function') void ensureChatRichUiCss();
    if (chatImageController) {
      chatImageController.renderAttachment(container, payload, doc);
      return;
    }
    const slot = doc.createElement('div');
    slot.className = 'chat-attachment';
    container.append(slot);
    void ensureChatImageController().then((ctrl) => {
      if (!ctrl || slot.isConnected === false) return;
      ctrl.renderAttachment(slot, payload, doc);
    });
  }

  const chatMuteUi = createChatMuteUiController({
    doc: document,
    chatAlertToggle,
    chatTargetBar,
    chatTargetClear,
    chatChannels,
    overlayManager,
    announcer,
    t,
    getChatTabLabel,
    getChatAlertsEnabled: () => chatAlertsEnabled,
    setChatAlertsEnabled,
    getChatTarget: () => chatTarget,
    persistMutes: (state) =>
      writeStorage(AUDIO_STORAGE_KEYS.chatChannelMutes, serializeChatChannelMutes(state)),
    onSyncUi: () => {
      renderChatTarget();
      if (typeof renderChatDmThreads === 'function') renderChatDmThreads();
      updateUnread();
    },
    releaseHudFocus,
  });

  let pendingRecipientPopoverOpen = false;
  const chatRecipientOverlay = overlayManager.register('chat-recipient-popover', {
    element: null,
    trigger: chatDmAdd,
    triggerSelector: '#chat-target-add',
    fallbackTrigger: chatInput,
    isOpen: () => Boolean(pendingRecipientPopoverOpen || chatRecipientPicker?.isOpen?.()),
    open: ({ opener = null } = {}) => {
      if (chatRecipientPicker) {
        chatRecipientPicker.open(opener);
        chatRecipientOverlay.element = chatRecipientPicker.getElement?.() ?? null;
      } else {
        pendingRecipientPopoverOpen = true;
        void ensureChatRecipientPicker().then((picker) => {
          if (!pendingRecipientPopoverOpen) return;
          pendingRecipientPopoverOpen = false;
          if (!picker) return;
          if (chatTarget) picker.renderChips(getChatTargetRecipients(chatTarget));
          picker.open(opener);
          chatRecipientOverlay.element = picker.getElement?.() ?? null;
        });
      }
    },
    close: ({ restoreFocus = false } = {}) => {
      pendingRecipientPopoverOpen = false;
      chatRecipientPicker?.close({ restoreFocus });
    },
  });

  let chatEmojiPopover = null;
  const chatEmojiOverlay = overlayManager.register('chat-emoji-popover', {
    element: chatEmojiPopover,
    trigger: chatEmojiToggle,
    isOpen: () => Boolean(pendingChatEmojiOpen || chatComposerPopovers?.isEmojiPopoverOpen?.()),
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
        loadFeatureLocale('help'),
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
        loadFeatureLocale('invite'),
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
    trigger: quickJumpTrigger ?? canvas,
    triggers: [quickJumpTrigger],
    expandedTriggers: [quickJumpTrigger],
    getSyncTriggers: () => [quickJumpTrigger],
    getLoaderTriggers: () => [quickJumpTrigger],
    logLabel: 'quick jump',
    errorPrefix: 'quickJump',
    retryOpener: quickJumpTrigger ?? canvas,
    loadModal: ({ isOpen, onClose }) =>
      Promise.all([
        import('./hud-modal-chrome.css'),
        import('./quick-jump-modal.css'),
        import('./quick-jump-modal.js'),
        loadFeatureLocale('quickJump'),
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
          getSavedRooms: () => {
            savedRoomsState = loadSavedRooms(getLocalStorage());
            return savedRoomsState;
          },
          getLocalOccupancy: () =>
            self
              ? {
                  players: 1 + others.size,
                  occupantPreview: [self.name, ...Array.from(others.values(), (p) => p.name)]
                    .filter((name) => typeof name === 'string' && name.trim())
                    .slice(0, 4),
                }
              : null,
          getRoomSettings: () => roomSettings,
          getHomeSpotId: () => homeSpotId,
          onSetHomeSpot: (nextSpotId) => {
            setHomeSpotId(nextSpotId, { persist: true, announce: true });
          },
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
              roomPopoverController?.selectTab('rooms');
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
      if (visitorCardController) {
        pendingVisitorCardOpen = null;
        visitorCardController.showLoaded({ id, anchorX, anchorY, anchorRect, opener });
        return;
      }
      const request = { id, anchorX, anchorY, anchorRect, opener };
      pendingVisitorCardOpen = request;
      void ensureVisitorCard().then((ctrl) => {
        if (!ctrl || pendingVisitorCardOpen !== request) return;
        pendingVisitorCardOpen = null;
        if (!self || photoMode || riding || document.pointerLockElement === canvas) return;
        ctrl.showLoaded(request);
      });
    },
    close: ({ reason = 'programmatic' } = {}) => {
      pendingVisitorCardOpen = null;
      visitorCardController?.handleOverlayClose({ reason });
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
      Promise.all([
        import('./wayfinding.css'),
        import('./wayfinding.js'),
        loadFeatureLocale('wayfinding'),
      ]).then(([, { createWayfindingController, mountWayfindingHud }]) => {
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
          isSitting: () => sitting || Boolean(pendingBenchSeat),
          clearSitting: () => {
            clearPendingBenchSeat({ bumpSeq: true, refreshPrompt: true });
            if (sitting) {
              restoreBenchSeatReturnPose({ notifyServer: true });
              dirty = true;
            }
            sitting = false;
            if (self) {
              self.sitting = false;
              delete self.sitDrop;
            }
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
      }),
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
    roomPopoverController?.updateStatusPickerControls({
      status,
      statusText,
      statusEmoji,
      statusExpiresAt,
      remaining,
    });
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

  let visitorCardController = null;
  let pendingVisitorCardOpen = null;

  const ensureVisitorCard = createDeferredLoader(
    () =>
      Promise.all([
        import('./visitor-card.css'),
        import('./visitor-card.js'),
        loadFeatureLocale('moderation'),
        loadFeatureLocale('roster'),
      ]).then(([, mod]) => {
        if (!visitorCardController) {
          visitorCardController = mod.createHudVisitorCardController({
            doc: document,
            hud,
            overlay: visitorCardOverlay,
            t,
            createVoiceIcon,
            createVoiceIconGroup,
            others,
            blockedPeers,
            getSelf: () => self,
            getVoice,
            isFollowing: (id) => Boolean(wayfinding?.isFollowing(id)),
            getFollowInviteCooldownRemaining,
            locateVisitor,
            toggleFollowVisitor,
            requestFollowInvite,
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
            requestHostSetSpotlight,
            requestHostLowerHand,
            requestHostTransfer,
            requestHostSetCoHost,
            requestHostKickPeer,
            requestHostBanPeer,
            announcer,
            areaFor,
            getRosterLocaleKey,
            isPlayerRoomHost,
            isPlayerRoomCoHost,
            isHostInCustomRoom,
            isModeratorInCustomRoom,
            getCoHostCount,
            isPlayerSpotlighted,
            getSpotlightSpeakerIds,
            getSpotlightCount,
            isPeerModerator: (id) => isPlayerRoomHost(id) || isPlayerRoomCoHost(id),
            focusWorld,
            presenceLabelFor,
            syncGroundRing,
            world,
            getFocusableWithin,
            restoreFocusBeforeHide,
            closeVisitorCard,
          });
        }
        return visitorCardController;
      }),
    {
      fallback: null,
      triggers: () =>
        [pendingVisitorCardOpen?.opener ?? visitorCardController?.getOpener?.()].filter(Boolean),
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
    return Boolean(visitorCardController?.isOpen());
  }

  function positionVisitorCard() {
    visitorCardController?.position();
  }

  function syncOpenVisitorCard(targetId = null, precomputedRange = undefined) {
    visitorCardController?.syncOpen(targetId, precomputedRange);
  }

  function closeVisitorCard({ reason, restoreFocus = false, announce = false } = {}) {
    pendingVisitorCardOpen = null;
    visitorCardController?.clearConfirmDatasets();
    if (!isVisitorCardOpen()) {
      visitorCardController?.resetClosedState();
      return false;
    }
    const closeReason = reason ?? (restoreFocus ? 'keyboard' : 'programmatic');
    visitorCardController.setPendingCloseAnnounce(Boolean(announce));
    try {
      return overlayManager.close('visitor-action-card', {
        reason: closeReason,
        restoreFocus,
      });
    } finally {
      visitorCardController?.setPendingCloseAnnounce(null);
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
    if (isVisitorCardOpen() && visitorCardController.getActiveId() === id) {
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
        if (player.id === visitorCardController?.getActiveId()) {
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
    if (typeof chatRecipientPicker !== 'undefined') {
      chatRecipientPicker?.syncPresence();
    }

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

  function getLocalProfilePayload() {
    if (self?.profile) {
      return normalizeVisitorProfile(self.profile);
    }
    const prefs = loadSessionPreferences(getLocalStorage());
    return normalizeVisitorProfile({
      role: prefs.profileRole,
      bio: prefs.profileBio,
      links: prefs.profileLinks,
    });
  }

  function updateProfileEditorUI() {
    roomPopoverController?.updateProfileEditorControls(getLocalProfilePayload(), {
      saveState: profileSaveState,
    });
  }

  function applyProfileState(id, rawProfile) {
    const profile = normalizeVisitorProfile(rawProfile);
    if (self && id === self.id) {
      self.profile = profile;
      updateProfileEditorUI();
      return;
    }
    const peer = others.get(id);
    if (!peer) return;
    peer.profile = profile;
    syncOpenVisitorCard(id);
  }

  function sendProfileUpdate(rawProfile) {
    if (!self) return null;
    const nextProfile = normalizeVisitorProfile(rawProfile);
    const prevProfile = normalizeVisitorProfile(self.profile);
    const changed = !visitorProfilesEqual(prevProfile, nextProfile);
    self.profile = nextProfile;
    saveSessionPreferences(getLocalStorage(), {
      profileRole: nextProfile.role,
      profileBio: nextProfile.bio,
      profileLinks: nextProfile.links,
    });
    const socketOpen = socket?.readyState === WebSocket.OPEN;
    if (socketOpen) {
      if (changed || profileDirtyOffline) {
        profileDirtyOffline = false;
        socket.send(
          JSON.stringify({
            type: 'profile',
            profile: nextProfile,
          }),
        );
      }
      profileSaveState = 'saved';
    } else {
      profileDirtyOffline = true;
      profileSaveState = 'pending';
    }
    updateProfileEditorUI();
    return profileSaveState;
  }

  function announceProfileSaved(state = 'saved') {
    const key =
      state === 'pending'
        ? 'profile.statusPendingSync'
        : state === 'synced'
          ? 'profile.statusSynced'
          : 'profile.savedAnnounce';
    announcer.announcePolite(t(key));
  }

  function applyPresenceState(id, status, afk, statusText, statusEmoji, statusExpiresAt) {
    const peer = others.get(id);
    const wasBusy = peer?.status === 'busy';
    const prevSelfExpiresAt =
      self && id === self.id ? normalizeStatusExpiresAt(self.statusExpiresAt) : null;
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
        if (isBusy) {
          wayfinding?.handlePeerBusy?.(id, true);
          if (typeof dismissToastByKey === 'function') {
            dismissToastByKey(`follow-invite:${id}`);
          }
        }
      }
      if (typeof scheduleStatusExpiryTimer === 'function') {
        scheduleStatusExpiryTimer();
      }
    }
    if (self && id === self.id) {
      if (
        !self.statusExpiresAt &&
        (prevSelfExpiresAt !== null ||
          self.status !== 'active' ||
          self.statusText ||
          self.statusEmoji)
      ) {
        selectedStatusDuration = 'none';
      }
      scheduleStatusExpiryTimer();
      hudRoomController?.render({ announce: false });
    }
    syncOpenVisitorCard(id);
  }

  function clearCustomStatusDebounce() {
    roomPopoverController?.clearCustomStatusDebounce();
  }

  const presenceCountdownController = createPresenceCountdownController({
    getSelf: () => self,
    getOthers: () => others,
    onSelfExpired: () => handleLocalStatusExpired(),
    onSelfTick: () => {
      if (!self) return;
      updateStatusPickerUI();
      rosterUi?.updatePeerPresence(self.id, self);
    },
    onPeerTick: (id, peer) => {
      rosterUi?.updatePeerPresence(id, peer);
      syncOpenVisitorCard(id);
    },
  });

  function clearStatusExpiryTimers() {
    presenceCountdownController.clear();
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
    presenceCountdownController.schedule();
  }

  let autoMutedByAfk = false;

  function clearPresenceMicPrompt() {
    autoMutedByAfk = false;
    dismissToastByKey(PRESENCE_MIC_PROMPT_TOAST_KEY);
  }

  function showPresenceMicPrompt(kind) {
    const isAwayJoin = kind === 'away-join';
    const title = t(isAwayJoin ? 'presence.awayJoinMicTitle' : 'presence.afkReturnMicTitle');
    const detail = t(isAwayJoin ? 'presence.awayJoinMicDetail' : 'presence.afkReturnMicDetail');
    const actionLabel = t(
      isAwayJoin ? 'presence.awayJoinUnmuteAction' : 'presence.afkReturnUnmuteAction',
    );
    const actionAriaLabel = t(
      isAwayJoin ? 'presence.awayJoinUnmuteAria' : 'presence.afkReturnUnmuteAria',
    );
    showToast(title, detail, {
      iconId: 'icon-mic-muted',
      actionLabel,
      actionAriaLabel,
      onAction: () => {
        autoMutedByAfk = false;
        if (quietMode) {
          notifyMicUnavailableInQuietMode();
          return;
        }
        if (isRoomMicsLockedForSelf()) {
          notifyMicLockedByHost();
          return;
        }
        if (self?.afk) {
          markLocalActivity();
        }
        ensureActiveBeforeUnmute();
        if (micState !== 'on' && micState !== 'pending') {
          requestMicToggle({ trigger: micButton });
        }
      },
      onDismiss: () => {
        autoMutedByAfk = false;
      },
      key: PRESENCE_MIC_PROMPT_TOAST_KEY,
      scope: 'session',
    });
  }

  function ensureActiveBeforeUnmute() {
    clearPresenceMicPrompt();
    markLocalActivity();
    if (self?.status !== 'away') return;
    sendPresenceStatus('active', false, { statusExpiresAt: null });
  }

  function autoMuteMicForPresence({ prevStatus, prevAfk, nextStatus, nextAfk }) {
    const activeVoice = getVoice();
    const plan = resolvePresenceAutoMute({
      prevStatus,
      prevAfk,
      nextStatus,
      nextAfk,
      micMode: getSavedMicMode(),
      micState,
      transmitting: Boolean(activeVoice?.transmitting),
      quietMode,
    });
    if (!plan.releasePtt && !plan.muteOpenMic) return;
    if (plan.releasePtt) {
      releaseTouchPttHold('all');
      activeVoice?.setPushToTalk?.(false);
      activeVoice?.setPushToMute?.(false);
    }
    if (!plan.muteOpenMic) return;
    localVoiceSpeaking = false;
    if (activeVoice?.stopMic) {
      activeVoice.stopMic();
    } else if (micState !== 'off') {
      showMic('off');
    }
    if (plan.reason === 'away') {
      showToast(t('presence.autoMuteAwayTitle'), t('presence.autoMuteAwayDetail'), {
        iconId: 'icon-mic-muted',
        scope: 'session',
      });
    } else if (plan.reason === 'afk') {
      autoMutedByAfk = true;
    }
  }

  function sendPresenceStatus(
    nextStatus,
    nextAfk,
    { statusText, statusEmoji, statusExpiresAt, persist = true } = {},
  ) {
    if (!self) return;
    const prevStatus = self.status;
    const prevAfk = Boolean(self.afk);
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
      presenceDirtyOffline = false;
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
    } else if (changed) {
      presenceDirtyOffline = true;
    }
    autoMuteMicForPresence({
      prevStatus,
      prevAfk,
      nextStatus: status,
      nextAfk: afk,
    });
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
      const returnPrompt = resolveAfkReturnMicPrompt({
        nextAfk,
        autoMutedByAfk,
        status: self.status,
        micState,
        quietMode,
        micsLocked: isRoomMicsLockedForSelf(),
      });
      if (returnPrompt.clearAutoMuted) {
        clearPresenceMicPrompt();
      } else if (returnPrompt.showPrompt && returnPrompt.promptKind) {
        showPresenceMicPrompt(returnPrompt.promptKind);
      }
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
      if (webcamRuntime) {
        webcamRuntime.bubblesHud.sync();
      } else if (mic || speaking) {
        syncWebcamProximity();
      }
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
    const totalUnread = chatChannels.getUnmutedUnreadTotal();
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
    return Boolean(chatComposerPopovers?.isMentionPopoverOpen());
  }

  function closeMentionPopover() {
    chatComposerPopovers?.closeMentionPopover();
  }

  function updateMentionAutocomplete() {
    if (chatComposerPopovers) {
      chatComposerPopovers.updateMentionAutocomplete();
      return;
    }
    if (!self || chatInputComposing || chatInput.disabled || !chatInput.value.includes('@')) {
      return;
    }
    void ensureChatComposerPopovers().then((ctrl) => {
      ctrl?.updateMentionAutocomplete();
    });
  }

  function applyEmojiPopoverState(open) {
    if (chatComposerPopovers) {
      pendingChatEmojiOpen = false;
      chatComposerPopovers.applyEmojiPopoverState(open);
      return;
    }
    if (!open || !chatEmojiToggle) {
      pendingChatEmojiOpen = false;
      return;
    }
    pendingChatEmojiOpen = true;
    void ensureChatComposerPopovers().then((ctrl) => {
      if (!pendingChatEmojiOpen) return;
      pendingChatEmojiOpen = false;
      ctrl?.applyEmojiPopoverState(true);
    });
  }

  function setEmojiPopoverOpen(open, options = {}) {
    if (chatComposerPopovers) {
      pendingChatEmojiOpen = false;
      chatComposerPopovers.setEmojiPopoverOpen(open, options);
      return;
    }
    if (!open || !chatEmojiToggle) {
      pendingChatEmojiOpen = false;
      return;
    }
    pendingChatEmojiOpen = true;
    void ensureChatComposerPopovers().then((ctrl) => {
      if (!pendingChatEmojiOpen) return;
      pendingChatEmojiOpen = false;
      ctrl?.setEmojiPopoverOpen(true, options);
    });
  }

  function sendTypingPacket(typing, target = chatTarget, scope = chatScope) {
    if (!self || socket?.readyState !== WebSocket.OPEN) return;
    let payload;
    if (target && typeof target === 'object') {
      if (target.isGroup && Array.isArray(target.ids) && target.ids.length >= 2) {
        payload = { type: 'typing', typing, toIds: [...target.ids] };
      } else if (target.id) {
        payload = { type: 'typing', typing, to: target.id };
      } else {
        payload = { type: 'typing', typing, scope };
      }
    } else if (typeof target === 'string' && target) {
      payload = { type: 'typing', typing, to: target };
    } else {
      payload = { type: 'typing', typing, scope };
    }
    socket.send(JSON.stringify(payload));
  }

  let localTypingTargetSnapshot = null;

  function stopLocalTyping({ send = true } = {}) {
    clearTimeout(localTypingStopTimer);
    localTypingStopTimer = null;
    if (localTypingActive && send) {
      sendTypingPacket(false, localTypingTargetSnapshot ?? localTypingTargetId, localTypingScope);
    }
    localTypingActive = false;
    localTypingTargetId = null;
    localTypingTargetSnapshot = null;
    localTypingScope = chatScope;
    lastTypingSentAt = -Infinity;
  }

  let chatComposerBudgetState = 'normal';

  function syncChatComposerUi({ announce = false } = {}) {
    syncAutoGrowTextarea(chatInput);
    chatComposerBudgetState = syncChatComposerBudget({
      chatInput,
      chatCharCount,
      t,
      announcer,
      previousState: chatComposerBudgetState,
      announce,
      maxLength: CHAT_MAX_LENGTH,
      maxLines: CHAT_MAX_LINES,
    });
  }

  function handleLocalChatInput() {
    syncChatComposerUi({ announce: true });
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
        sendTypingPacket(false, localTypingTargetSnapshot ?? localTypingTargetId, localTypingScope);
      }
      sendTypingPacket(true, chatTarget, scope ?? chatScope);
      localTypingActive = true;
      localTypingTargetId = targetId;
      localTypingTargetSnapshot = chatTarget
        ? { ...chatTarget, ids: chatTarget.ids ? [...chatTarget.ids] : undefined }
        : null;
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
    const actionsRow = document.createElement('div');
    actionsRow.className = 'emote-picker-actions';
    for (const [emote, emoji, labelKey, ariaKey] of [
      ['dance', '💃', 'emote.dance', 'emote.danceAria'],
      ['confetti', '🎊', 'emote.confetti', 'emote.confettiAria'],
    ]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'emote-picker-action';
      btn.dataset.emote = emote;
      btn.dataset.i18nAriaLabel = ariaKey;
      btn.dataset.i18nTitle = ariaKey;
      const aria = t(ariaKey);
      btn.setAttribute('aria-label', aria);
      btn.title = aria;
      if (emote === 'dance') {
        btn.setAttribute('aria-pressed', String(Boolean(self?.dancing)));
      }
      btn.textContent = `${emoji} ${t(labelKey)}`;
      actionsRow.append(btn);
    }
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
    emotePickerPopover.append(actionsRow, grid);
    syncEmoteControlsState();
  }

  function positionEmotePickerPopover() {
    if (!emotePickerPopover || emotePickerPopover.hidden) return;
    const anchorEl = emotePickerToggle ?? emoteBar;
    const anchorRect = anchorEl?.getBoundingClientRect?.();
    if (!anchorRect) return;
    const popoverRect = emotePickerPopover.getBoundingClientRect?.();
    const popoverWidth = popoverRect?.width || emotePickerPopover.offsetWidth || 0;
    const popoverHeight = popoverRect?.height || emotePickerPopover.offsetHeight || 0;
    const viewportWidth = window.innerWidth || document.documentElement?.clientWidth || 0;
    const viewportHeight = window.innerHeight || document.documentElement?.clientHeight || 0;
    let topBoundary = 8;
    const promptStackEl = document.getElementById('prompt-stack');
    const promptRect = promptStackEl?.getBoundingClientRect?.();
    if (
      promptRect &&
      promptRect.height > 0 &&
      promptRect.width > 0 &&
      promptRect.bottom <= anchorRect.top + 4
    ) {
      topBoundary = Math.max(topBoundary, promptRect.bottom + 6);
    }
    const { left, top, placement } = computeEmotePickerPosition({
      anchorRect,
      popoverWidth,
      popoverHeight,
      viewportWidth,
      viewportHeight,
      margin: 8,
      gap: 6,
      topBoundary,
    });
    emotePickerPopover.style.left = `${left}px`;
    emotePickerPopover.style.top = `${top}px`;
    emotePickerPopover.dataset.placement = placement;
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
      positionEmotePickerPopover();
      window.addEventListener('resize', positionEmotePickerPopover);
      emoteBar?.addEventListener('scroll', positionEmotePickerPopover, { passive: true });
      const [firstItem] = getFocusableWithin(emotePickerPopover);
      firstItem?.focus({ preventScroll: true });
    } else {
      window.removeEventListener('resize', positionEmotePickerPopover);
      emoteBar?.removeEventListener('scroll', positionEmotePickerPopover);
      emotePickerPopover.style.left = '';
      emotePickerPopover.style.top = '';
      delete emotePickerPopover.dataset.placement;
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
      const photoPoseGroupEl =
        typeof photoController !== 'undefined'
          ? (photoController?.getPhotoPoseGroup() ?? null)
          : null;
      for (const container of [emoteBar, photoPoseGroupEl]) {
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
      delete emoteSelfBadge.dataset.dancing;
      emoteSelfBadge.hidden = false;
      return;
    }
    if (self?.dancing) {
      emoteSelfBadge.textContent = t('emote.dancingBadge');
      emoteSelfBadge.dataset.dancing = 'true';
      delete emoteSelfBadge.dataset.handRaised;
      emoteSelfBadge.hidden = false;
      return;
    }
    if (self?.handRaised) {
      emoteSelfBadge.textContent = t('emote.handRaisedBadge');
      emoteSelfBadge.dataset.handRaised = 'true';
      delete emoteSelfBadge.dataset.dancing;
      emoteSelfBadge.hidden = false;
      return;
    }
    delete emoteSelfBadge.dataset.handRaised;
    delete emoteSelfBadge.dataset.dancing;
    emoteSelfBadge.hidden = true;
  }

  function updateDanceUI() {
    const dancing = Boolean(self?.dancing);
    const aria = t('emote.danceAria');
    if (danceBtn) {
      syncToggleButton(danceBtn, {
        pressed: dancing,
        ariaLabel: aria,
        title: aria,
      });
    }
    const popoverDanceBtn = emotePickerPopover?.querySelector?.('[data-emote="dance"]');
    if (popoverDanceBtn) {
      popoverDanceBtn.setAttribute('aria-pressed', String(dancing));
    }
    photoController?.syncDanceUI?.(dancing, aria);
    syncEmoteSelfBadge();
    if (typeof syncEmoteControlsState === 'function') syncEmoteControlsState();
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
    photoController?.syncRaiseHandUI(raised, aria);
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
    const photoPoseGroupEl =
      typeof photoController !== 'undefined'
        ? (photoController?.getPhotoPoseGroup() ?? null)
        : null;
    const controls = [
      ...(emoteBar ? emoteBar.querySelectorAll('[data-emote], [data-emote-reaction]') : []),
      ...(emotePickerToggle ? [emotePickerToggle] : []),
      ...(photoPoseGroupEl ? photoPoseGroupEl.querySelectorAll('[data-emote]') : []),
    ];
    for (const control of controls) {
      const keepActiveDanceEnabled =
        emotesOnline && self?.dancing && control.dataset?.emote === 'dance';
      if (disabled && !keepActiveDanceEnabled) {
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
      if (typeof stopLocalDance === 'function') {
        stopLocalDance({ notifyServer: false });
      }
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

  function sendEmote(emote, options = null) {
    if (!self || !isSupportedEmote(emote)) return false;
    if (emote === 'dance' && options?.active === false) {
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'emote', emote: 'dance', active: false }));
      }
      return true;
    }
    if (socket?.readyState !== WebSocket.OPEN) {
      showEmoteBlockedFeedback('offline');
      return false;
    }
    const now = performance.now();
    if (now - lastEmote < EMOTE_COOLDOWN) {
      showEmoteBlockedFeedback('cooldown', now);
      return false;
    }
    lastEmote = now;
    startEmoteCooldown();
    markLocalActivity();
    const payload =
      emote === 'dance'
        ? { type: 'emote', emote: 'dance', active: true }
        : { type: 'emote', emote };
    socket.send(JSON.stringify(payload));
    if (emote === 'dance') {
      const wasDancing = Boolean(self.dancing);
      self.dancing = true;
      world?.triggerLocalEmote?.('dance', self);
      if (typeof updateDanceUI === 'function') updateDanceUI();
      if (!wasDancing) announcer?.announcePolite?.(t('emote.danceStartedAnnounce'));
    }
    completeOnboardingStep('emote');
    return true;
  }

  function stopLocalDance({ notifyServer = true } = {}) {
    danceKeyDownAt = null;
    if (!self?.dancing) return false;
    self.dancing = false;
    world?.cancelLocalEmote?.('dance');
    if (typeof updateDanceUI === 'function') updateDanceUI();
    announcer?.announcePolite?.(t('emote.danceStoppedAnnounce'));
    if (notifyServer && socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'emote', emote: 'dance', active: false }));
    }
    return true;
  }

  function toggleDance() {
    if (!self) return false;
    if (self.dancing) {
      return stopLocalDance();
    }
    return sendEmote('dance', { active: true });
  }

  function handleDanceKeyDown() {
    if (!self) return false;
    if (self.dancing) {
      danceKeyDownAt = null;
      return stopLocalDance();
    }
    const sent = sendEmote('dance', { active: true });
    if (sent) {
      danceKeyDownAt = performance.now();
    }
    return sent;
  }

  function handleDanceKeyUp() {
    if (danceKeyDownAt === null) return false;
    const heldMs = performance.now() - danceKeyDownAt;
    danceKeyDownAt = null;
    if (heldMs >= DANCE_HOLD_MS && self?.dancing) {
      return stopLocalDance();
    }
    return false;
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

  let followInviteController = null;
  const ensureFollowInvite = createDeferredLoader(
    () =>
      import('./follow-invite.js').then((mod) => {
        if (!followInviteController) {
          followInviteController = mod.default([
            () => self,
            others,
            blockedPeers,
            () => socket,
            () => quietMode,
            ensureWayfinding,
            t,
            localizeRegion,
            showToast,
            markLocalActivity,
            requestTeleport,
            handleIncomingAlert,
            ensureBackgroundAlerts,
            (id) => {
              const peer = others.get(id);
              if (peer) rosterUi?.updatePeerVoice(id, peer);
              syncOpenVisitorCard(id);
            },
          ]);
        }
        return followInviteController;
      }),
    { fallback: null, logLabel: 'follow invite' },
  );

  function runFollowInvite(method, arg) {
    if (followInviteController) followInviteController[method](arg);
    else void ensureFollowInvite().then((ctrl) => ctrl?.[method](arg));
  }

  const getFollowInviteCooldownRemaining = (targetId) => followInviteController?.cd(targetId) ?? 0;
  const requestFollowInvite = (targetId) => runFollowInvite('req', targetId);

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
    const isNarrowHud =
      (Boolean(coarsePointer?.matches) &&
        (window.matchMedia?.('(max-width: 420px)')?.matches ?? window.innerWidth <= 420)) ||
      (window.matchMedia?.('(max-width: 650px)')?.matches ?? window.innerWidth <= 650);
    if (isOpen && isNarrowHud && typeof meetingRuntime !== 'undefined') {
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
      } else {
        if (typeof chatImageController !== 'undefined') {
          chatImageController?.syncVisibleAttachments?.();
        }
        if (scrolledUpUnreadCount === 0) {
          scheduleChatScrollToBottom();
        }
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
    navPadController?.setPadRun(navInput.padRun);
  }

  function updateTouchModeButton() {
    touchControlsController?.updateTouchModeButton();
  }

  function syncTouchModeUI(mode) {
    const next = mode === 'pad' ? 'pad' : 'joystick';
    navInput.touchMode = next;
    hud.dataset.touchMode = next;
    touchControlsController?.syncTouchModeUI(next);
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
      return { ok: false, errorKey: 'chat.editOffline' };
    }
    if (!chatStatusTimer && chatStatus.textContent) clearChatStatus();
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

    const snippetRowEl = ce('div');
    snippetRowEl.className = 'chat-reply-target-snippet-row';

    chatReplyTargetBadge = ce('span');
    chatReplyTargetBadge.id = 'chat-reply-target-badge';
    chatReplyTargetBadge.className = 'chat-reply-target-badge';
    chatReplyTargetBadge.setAttribute('aria-hidden', 'true');
    chatReplyTargetBadge.hidden = true;

    chatReplyTargetSnippet = ce('span');
    chatReplyTargetSnippet.id = 'chat-reply-target-snippet';
    chatReplyTargetSnippet.className = 'chat-reply-target-snippet';

    snippetRowEl.append(chatReplyTargetBadge, chatReplyTargetSnippet);
    contentEl.append(chatReplyTargetLabel, snippetRowEl);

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

  const ensureChatPinnedBar = createDeferredLoader(
    () =>
      import('./chat-pinned-bar.js').then(({ createChatPinnedBarController }) => {
        if (!chatPinnedBarController) {
          chatPinnedBarController = createChatPinnedBarController({
            doc: document,
            chatBody,
            chatTabpanel,
            chatLog,
            chatInput,
            chatChannels,
            chatTabsController,
            getRoomSettings: () => roomSettings,
            getChatQuery: () => chatQuery,
            getChatLogDirty: () => chatLogDirty,
            setChatOpen,
            clearChatSearch,
            applyChatTabSelection,
            renderChatLogForActiveTab,
            findRenderedChatLineById,
            cancelScheduledChatScroll,
            showChatStatus,
            sendChatPin,
            motion,
            announcer,
          });
        }
        return chatPinnedBarController;
      }),
    { fallback: null, logLabel: 'pinned chat bar' },
  );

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
      if (chatReplyTargetBadge) {
        chatReplyTargetBadge.hidden = true;
        chatReplyTargetBadge.textContent = '';
      }
      if (chatReplyTargetSnippet) chatReplyTargetSnippet.textContent = '';
      return;
    }
    if (typeof ensureChatRichUiCss === 'function') void ensureChatRichUiCss();
    ensureReplyTargetDom();
    if (!chatReplyTargetBar) return;
    chatReplyTargetBar.hidden = false;
    chatReplyTargetBar.setAttribute('aria-label', t('chat.replyTargetAria'));
    if (chatReplyTargetLabel) {
      chatReplyTargetLabel.textContent = t('chat.replyTargetLabel', {
        name: chatReplyTarget.name ?? '',
      });
    }
    if (chatReplyTargetBadge) {
      const badge = chatReplyTarget.attachmentBadge ?? '';
      chatReplyTargetBadge.hidden = !badge;
      chatReplyTargetBadge.textContent = badge;
    }
    if (chatReplyTargetSnippet) {
      chatReplyTargetSnippet.textContent = chatReplyTarget.fallbackKey
        ? t(chatReplyTarget.fallbackKey)
        : (chatReplyTarget.text ?? '');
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
    const preview = resolveChatReplyTargetPreview(entry, t);
    let partnerId = null;
    if (isDm) {
      const resolved = resolveDmReplySelection({
        entry,
        dmThread: resolveDmThread(entry, self?.id),
        selfId: self?.id ?? null,
        others,
        blockedPeers,
        projectVisitorAvailability,
      });
      if (resolved.unavailableReason) {
        reportUnavailableDm(resolved.unavailableReason, resolved.unavailableName);
        return;
      }
      partnerId = resolved.partnerId;
      setChatTarget(resolved.target, { announce: false });
      chatReplyTarget = {
        messageId: entry.messageId,
        id: entry.id ?? '',
        name: entry.name ?? '',
        text: preview.text,
        fallbackKey: preview.fallbackKey,
        attachmentBadge: preview.attachmentBadge,
        dm: true,
        scope: 'room',
        partnerId,
      };
    } else {
      runChatDraftTransition(() => {
        if (chatTarget) {
          clearChatTarget({ announce: false });
        }
        if (chatScope !== scope) {
          setChatScope(scope, { announce: false });
        }
      });
      chatReplyTarget = {
        messageId: entry.messageId,
        id: entry.id ?? '',
        name: entry.name ?? '',
        text: preview.text,
        fallbackKey: preview.fallbackKey,
        attachmentBadge: preview.attachmentBadge,
        dm: false,
        scope,
        partnerId: null,
      };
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
    if (chatPinnedBarController) {
      chatPinnedBarController.renderPinnedMessagesBar();
      return;
    }
    if (pins.length === 0) return;
    void ensureChatPinnedBar().then((ctrl) => ctrl?.renderPinnedMessagesBar());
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

  function jumpToChatMessage(messageId, options = {}) {
    if (chatPinnedBarController) {
      return chatPinnedBarController.jumpToChatMessage(messageId, options);
    }
    void ensureChatPinnedBar().then((ctrl) => ctrl?.jumpToChatMessage(messageId, options));
    return false;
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

  function applyChatLinkPreviewPacket(packet) {
    if (!packet || typeof packet.messageId !== 'string' || !packet.messageId) return false;
    const wasNearBottom = !chatBody.hidden && isChatNearBottom(chatLog);
    const existingLine = !chatBody.hidden ? findRenderedChatLineById(packet.messageId) : null;
    if (existingLine?.dataset?.editing === 'true') {
      const result = chatChannels.setLinkPreview(packet.messageId, packet.linkPreview ?? null);
      return result.updated;
    }
    const updated = applyChatLineMutationPacket(
      packet,
      (messageId) => chatChannels.setLinkPreview(messageId, packet.linkPreview ?? null),
      { rerenderOnActiveQuery: true },
    );
    if (updated && wasNearBottom) {
      scheduleChatScrollToBottom();
    }
    return updated;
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
      const updatedEntry = chatChannels.getMessageById(packet.messageId) ?? { text: packet.text };
      const preview = resolveChatReplyTargetPreview(updatedEntry, t);
      chatReplyTarget.text = preview.text;
      chatReplyTarget.fallbackKey = preview.fallbackKey;
      chatReplyTarget.attachmentBadge = preview.attachmentBadge;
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
      announcer: typeof announcer !== 'undefined' ? announcer : null,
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
      toIds,
      toNames,
      groupKey,
      scope,
      reactions,
      replyTo,
      editedAt,
      deleted = false,
      deletedByHost = false,
      attachment = null,
      linkPreview = null,
    },
    { fromHistory = false } = {},
  ) {
    if (typeof ensureChatRichUiCss === 'function') void ensureChatRichUiCss();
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
      ...(Array.isArray(toIds) ? { toIds } : {}),
      ...(Array.isArray(toNames) ? { toNames } : {}),
      ...(typeof groupKey === 'string' && groupKey ? { groupKey } : {}),
      scope: normalizedScope,
      reactions,
      replyTo,
      editedAt,
      deleted,
      deletedByHost,
      ...(attachment ? { attachment } : {}),
      ...(linkPreview ? { linkPreview } : {}),
      isRemoteLive,
    };
    const storeResult = chatChannels.addMessage(payload, {
      isRemoteLive,
      chatOpen: !chatBody.hidden,
      selfId: self?.id,
    });
    let messageHasSelfMention = false;
    let messageHasGroupMention = false;
    let messageGroupMentionKind = null;
    const handleLiveFeedback = (hasSelfMention, details = null) => {
      const selfMention =
        typeof hasSelfMention === 'object' && hasSelfMention !== null
          ? Boolean(hasSelfMention.hasSelfMention)
          : Boolean(hasSelfMention);
      const groupMention = Boolean(
        details?.hasGroupMention ??
          (typeof hasSelfMention === 'object' && hasSelfMention !== null
            ? hasSelfMention.hasGroupMention
            : false),
      );
      const groupKind =
        details?.groupMentionKind ??
        (typeof hasSelfMention === 'object' && hasSelfMention !== null
          ? hasSelfMention.groupMentionKind
          : null);
      messageHasSelfMention = selfMention;
      messageHasGroupMention = groupMention;
      messageGroupMentionKind = groupKind;
      const isMentioned = selfMention || groupMention;
      const isMessageMuted = chatChannels.isMessageMuted({
        channel: storeResult.channel,
        partnerId: storeResult.partnerId,
      });
      const isDmChannel = storeResult.channel === 'dm' || Boolean(dm);
      const allowMutedSelfMention = !isDmChannel && selfMention;
      if (!chatBody.hidden && (dm || isMentioned) && (!isMessageMuted || allowMutedSelfMention)) {
        const announceKey = dm
          ? 'chat.dmReceivedAnnounce'
          : selfMention
            ? 'chat.mentionAnnounce'
            : groupKind === 'nearby'
              ? 'chat.groupMentionNearbyAnnounce'
              : 'chat.groupMentionRoomAnnounce';
        announcer.announcePolite(t(announceKey, { name: name ?? '' }));
      }
      if (chatAlertsEnabled && !quietMode && self?.status !== 'busy') {
        const kind = isMessageMuted
          ? allowMutedSelfMention
            ? 'mention'
            : null
          : dm
            ? 'dm'
            : isMentioned
              ? 'mention'
              : chatBody.hidden
                ? 'public'
                : null;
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
      line.hidden = !matchesActiveSearch;
      populateChatLine(line, payload, ctx);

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
            if (typeof chatImageController !== 'undefined') {
              chatImageController?.unobserveContainer?.(evictedLine);
            }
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
          ? tokenizeChatText(input, {
              mentionNames: getMentionNames(),
              channel: storeResult.channel,
            })
          : { hasSelfMention: false, hasGroupMention: false, groupMentionKind: null };
        handleLiveFeedback(formatted.hasSelfMention, formatted);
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
        hasGroupMention: messageHasGroupMention,
        groupMentionKind: messageGroupMentionKind,
        quietMode: Boolean(quietMode) || self?.status === 'busy',
        status: self?.status,
        chatAlertsEnabled,
        isMuted: chatChannels.isMessageMuted({
          channel: storeResult.channel,
          partnerId: storeResult.partnerId,
        }),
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
            if (e.linkPreview !== undefined && typeof applyChatLinkPreviewPacket === 'function') {
              applyChatLinkPreviewPacket({
                messageId: e.messageId,
                linkPreview: e.linkPreview,
              });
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
      while (chatLog.childElementCount > 80) {
        const oldestLine = chatLog.firstElementChild;
        if (typeof chatImageController !== 'undefined') {
          chatImageController?.unobserveContainer?.(oldestLine);
        }
        oldestLine.remove();
      }
    };
    if (typeof chatLogLiveRegion !== 'undefined') {
      chatLogLiveRegion.runSilentUpdate(applyHistoryDom);
    } else {
      applyHistoryDom();
    }
    if (typeof rebuildRenderedChatLines === 'function') rebuildRenderedChatLines();
    if (typeof chatImageController !== 'undefined') {
      chatImageController?.syncVisibleAttachments?.();
    }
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
          return outbox.onLoaded(offlineChatOutbox);
        },
      ),
    {
      fallback: null,
      triggers: () => [chatSubmit].filter(Boolean),
      logLabel: 'offline chat outbox',
      onError: outbox.onLoadError,
    },
  );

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
    settingsPopoverController?.syncSettingsRespawnDisabled();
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

  let latestRttSample = { rttMs: null, quality: null };

  function renderConnectionQuality() {
    roomPopoverController?.renderConnectionQuality(latestRttSample);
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
    followInviteController?.clrAll();
    others.clear();
    invalidateMentionNamesCache();
    cancelClickToMove({ clearHover: true });
    lastGroundClick = null;
    wayfinding?.reset();
    world.clear(preserveCameraMode ? { preserveCameraMode: true } : undefined);
    zoneMoodHysteresis.reset();
    riding = null;
    transitSeq += 1;
    sitting = false;
    clearPendingBenchSeat();
    activeBenchSeat = null;
    seatSeq += 1;
    moveEnvelope.reset();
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
    const prevSyncingDraft = syncingChatDraft;
    syncingChatDraft = true;
    try {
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
    } finally {
      syncingChatDraft = prevSyncingDraft;
    }
    renderedChatKeys.clear();
    chatImageController?.reset();
    chatMuteUi.syncAlertButton();
    syncChatTabBadges();
    if (clearOfflineOutbox) {
      outbox.clear();
    }
    clearChatStatus();
    cancelScheduledChatScroll();
    chatLogDirty = false;
    chatLogLiveRegion.runSilentUpdate(() => {
      chatLog.replaceChildren();
    });
    clearRenderedChatLines();
    clearChatReplyTarget({ announce: false });
    chatPinnedBarController?.resetExpanded();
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
    onRoomJoined?.(assignedRoomId);
    if (isRoomSwitch || roomChanged || !roomSettings.isHost) {
      roomModerationController?.clearPendingKnocks?.();
    }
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
    void ensureConnectionBanner({ silent: true });
    outbox.scheduleWarmup();
    const preservedQuietMode = isRoomSwitch ? quietMode : false;
    const preservedMicActive = isRoomSwitch && micState === 'on' && !isRoomMicsLockedForSelf();
    const preservedStatus = isRoomSwitch ? normalizePresenceStatus(self?.status) : 'active';
    const preservedStatusText = isRoomSwitch ? normalizeCustomStatusText(self?.statusText) : '';
    const preservedStatusEmoji = isRoomSwitch ? normalizeCustomStatusEmoji(self?.statusEmoji) : '';
    const preservedStatusExpiresAt = isRoomSwitch
      ? normalizeStatusExpiresAt(self?.statusExpiresAt)
      : null;
    const preservedProfile = isRoomSwitch ? normalizeVisitorProfile(self?.profile) : null;
    const preservedOfflinePresence = resolveOfflineReconnectPresence({
      isReconnect,
      isRoomSwitch,
      presenceDirtyOffline,
      self,
    });
    const preservedOfflineProfile = resolveOfflineReconnectProfile({
      isReconnect,
      isRoomSwitch,
      profileDirtyOffline,
      self,
    });
    if (preservedOfflinePresence?.expired) {
      selectedStatusDuration = 'none';
    }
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
      sitDrop: Number.isFinite(packet.self?.sitDrop)
        ? normalizeSitDrop(packet.self.sitDrop, STANDARD_SIT_BODY_DROP)
        : undefined,
      handRaised: Boolean(packet.self?.handRaised),
      handRaisedAt: normalizeHandRaisedAt(packet.self?.handRaised, packet.self?.handRaisedAt),
      dancing: Boolean(packet.self?.dancing),
      profile: isRoomSwitch
        ? preservedProfile
        : (preservedOfflineProfile ?? normalizeVisitorProfile(packet.self?.profile)),
    };
    invalidateMentionNamesCache();
    syncMegaphoneToggle();
    privateZoneHud.render();
    sitting = self.sitting;
    blockedPeers.clear();
    if (!isRoomSwitch) {
      quietMode = Boolean(self.quietMode);
    } else {
      quietMode = preservedQuietMode;
      self.quietMode = preservedQuietMode;
      if (preservedMicActive) self.mic = true;
    }
    if (preservedOfflinePresence) {
      self.status = preservedOfflinePresence.status;
      self.afk = preservedOfflinePresence.afk;
      self.statusText = preservedOfflinePresence.statusText;
      self.statusEmoji = preservedOfflinePresence.statusEmoji;
      self.statusExpiresAt = preservedOfflinePresence.statusExpiresAt;
    }
    if (isFreshArrival && savedSessionPrefs) {
      quietMode = savedSessionPrefs.quietMode;
      self.quietMode = savedSessionPrefs.quietMode;
      self.status = savedSessionPrefs.status;
      self.afk = false;
      self.statusText = savedSessionPrefs.statusText;
      self.statusEmoji = savedSessionPrefs.statusEmoji;
      self.statusExpiresAt = savedSessionPrefs.statusExpiresAt;
      const savedProfile = normalizeVisitorProfile({
        role: savedSessionPrefs.profileRole,
        bio: savedSessionPrefs.profileBio,
        links: savedSessionPrefs.profileLinks,
      });
      if (!hasVisitorProfile(self.profile) && hasVisitorProfile(savedProfile)) {
        self.profile = savedProfile;
      }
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
      if (hasVisitorProfile(self.profile) && !hasVisitorProfile(packet.self?.profile)) {
        socket.send(
          JSON.stringify({
            type: 'profile',
            profile: self.profile,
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
    if (preservedOfflinePresence && socket?.readyState === WebSocket.OPEN) {
      presenceDirtyOffline = false;
      socket.send(
        JSON.stringify({
          type: 'status',
          status: self.status,
          afk: self.afk,
          statusText: self.statusText,
          statusEmoji: self.statusEmoji,
          statusExpiresAt: self.statusExpiresAt,
        }),
      );
    } else if (isFreshArrival || isRoomSwitch) {
      presenceDirtyOffline = false;
    }
    if (preservedOfflineProfile && socket?.readyState === WebSocket.OPEN) {
      profileDirtyOffline = false;
      profileSaveState = 'synced';
      socket.send(
        JSON.stringify({
          type: 'profile',
          profile: self.profile,
        }),
      );
      announceProfileSaved('synced');
    } else if (isFreshArrival || isRoomSwitch) {
      profileDirtyOffline = false;
      if (isFreshArrival) {
        profileSaveState = null;
      }
    }
    getVoice()?.setQuietMode?.(quietMode);
    getVoice()?.setGhostMode?.(ghostMode);
    getVoice()?.setBlockedPeers?.(blockedPeers);
    world.setLocalPlayer(self);
    world.setSitting(sitting);
    world.setLocalPresence(self);
    world.setLocalQuietMode?.(quietMode);
    world.setLocalGhostMode?.(ghostMode);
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
      meetingWatches: packet.meetingWatches,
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
    updateProfileEditorUI();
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
        sitDrop: Number.isFinite(player.sitDrop)
          ? normalizeSitDrop(player.sitDrop, STANDARD_SIT_BODY_DROP)
          : undefined,
        handRaised: Boolean(player.handRaised),
        handRaisedAt: normalizeHandRaisedAt(player.handRaised, player.handRaisedAt),
        profile: normalizeVisitorProfile(player.profile),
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
    scheduleStatusExpiryTimer();
    invalidateMentionNamesCache();
    if (isReconnect && chatTarget) {
      const recon = resolveReconnectedTargetRecipients({ chatTarget, others, blockedPeers });
      if (recon?.action === 'clear') clearChatTarget({ announce: true });
      else if (recon?.action === 'update') {
        runWithPreservedChatDraft(() => {
          setChatTargets(recon.recipients, { announce: false });
        });
      }
    }
    replayChatHistory(packet.history);
    chatChannels.setPinnedMessages(packet.pinnedMessages ?? []);
    if (!isReconnect || isRoomSwitch || roomChanged) {
      chatPinnedBarController?.resetExpanded();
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
      const isNarrowHud =
        coarsePointer.matches ||
        (window.matchMedia?.('(max-width: 650px)')?.matches ?? window.innerWidth <= 650);
      setChatOpen(!isNarrowHud);
      settingsPopoverController?.attachMotionButton();
      arrival.hidden = true;
      arrivalBackgroundInert.setActive(false);
      hud.hidden = false;
      document.body.classList.add('in-world');
      if (pttMigrationToastPending && pttMigrationNotice) {
        pttMigrationToastPending = false;
        const notice = pttMigrationNotice;
        showToast(t(notice.titleKey, notice.params), t(notice.detailKey, notice.params), {
          scope: 'session',
          key: 'ptt-key-migrated',
          actionLabel: t('hud.settings'),
          autoDismiss: true,
          durationMs: 8000,
          onAction: () => {
            if (audioSettings && !audioSettings.open) {
              overlayManager.open('audio-settings', { reason: 'pointer' });
            }
          },
        });
      }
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
      const joinMicAction = resolveJoinMicAction({
        savedJoinMuted,
        status: self?.status,
        quietMode,
        micsLocked: isRoomMicsLockedForSelf(),
      });
      if (joinMicAction.action === 'prompt-away') {
        showPresenceMicPrompt('away-join');
      } else if (joinMicAction.action === 'unmute') {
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
      outbox.handleReconnect({
        previousRoomId,
        assignedRoomId,
        others,
        blockedPeers,
      });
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
    if (state === 'on') {
      clearPresenceMicPrompt();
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
    roomModerationController?.clearPendingKnocks?.();
    outbox.stopFlush();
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
    stopLocalDance({ notifyServer: false });
    photoController?.resetForExit?.();
    roomSettings = { ...DEFAULT_ROOM_SETTINGS };
    roomTopicNotice.reset();
    resetRoomModerationUI();
    syncMegaphoneToggle();
    privateZoneHud.render();
    overlayManager.close('photo-tools', { reason: 'programmatic', restoreFocus: false });
    document.body.classList.remove('photo-mode-move');
    setPhotoMode(false, { reason: 'programmatic', announce: false });
    overlayManager.closeAll({ reason: 'programmatic', restoreFocus: false });
    afkTracker.stop();
    districtMap?.clearWaypoint();
    reconnect.cancel();
    rttProbe.stop({ reset: true });
    hideConnectionBanner();
    outbox.cancelWarmup();
    outbox.clear();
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
    webcamProximityDirty = false;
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
    selectedStatusDuration = 'none';
    autoMutedByAfk = false;
    presenceDirtyOffline = false;
    profileDirtyOffline = false;
    profileSaveState = null;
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
    roomPopoverController?.hideSoloEmpty();
    lastMessage = -Infinity;
    lastEmote = -Infinity;
    backgroundAlerts?.reset();
    chatInputComposing = false;
    closeVisitorCard({ restoreFocus: false, announce: false });
    chatInput.value = '';
    syncChatComposerUi();
    chatScope = 'room';
    resetChatAndRosterState({ stopTypingBeforeClearTarget: true });
    districtMap?.syncVisitors();
    zoneMoodHysteresis.reset();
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
    } else if (errorCode === 'room_locked') {
      onRoomLockedLanding?.();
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
      if (!resumeToken && !getPendingInvite() && homeSpotId) {
        payload.homeSpotId = homeSpotId;
      }
      const localProfile = getLocalProfilePayload();
      if (hasVisitorProfile(localProfile)) {
        payload.profile = localProfile;
      }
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
      clearPendingBenchSeat({ bumpSeq: true, refreshPrompt: true });
      followInviteController?.clrAll();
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
        case 'host_moderation':
        case 'host_moderation_result':
        case 'host_moderation_rejected':
        case 'knock_request':
        case 'knock_resolved':
          runRoomModeration((mod) => mod.handleSocketPacket(packet));
          break;
        case 'room_settings': {
          const prev = {
            isHost: Boolean(roomSettings.isHost),
            isCoHost: Boolean(roomSettings.isCoHost),
            hostId: roomSettings.hostId ?? null,
            coHostKey: roomSettings.coHostIds.join(','),
            spotlightKey: roomSettings.spotlightSpeakerIds.join(','),
            micsLocked: Boolean(roomSettings.micsLocked),
            camerasLocked: Boolean(roomSettings.camerasLocked),
            chatPaused: Boolean(roomSettings.chatPaused),
          };
          roomSettings = normalizeRoomSettings(packet.roomSettings);
          runRoomModeration((mod) => mod.handleRoomSettingsPacket(packet, prev));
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
            sitDrop: Number.isFinite(packet.player.sitDrop)
              ? normalizeSitDrop(packet.player.sitDrop, STANDARD_SIT_BODY_DROP)
              : undefined,
            handRaised: Boolean(packet.player.handRaised),
            handRaisedAt: normalizeHandRaisedAt(
              packet.player.handRaised,
              packet.player.handRaisedAt,
            ),
            dancing: Boolean(packet.player.dancing),
            profile: normalizeVisitorProfile(packet.player.profile),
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
          if (joinedPlayer.statusExpiresAt !== null) {
            scheduleStatusExpiryTimer();
          }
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
            if (remote.sitting && Number.isFinite(packet.sitDrop)) {
              remote.sitDrop = normalizeSitDrop(packet.sitDrop, STANDARD_SIT_BODY_DROP);
            } else {
              delete remote.sitDrop;
            }
            wayfinding?.handleRemoteMove(remote);
            scheduleRosterRefresh();
            districtMap?.markVisitorDirty(packet.id);
            markWebcamProximityDirty();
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
            if (remote.sitting && Number.isFinite(entry.sitDrop)) {
              remote.sitDrop = normalizeSitDrop(entry.sitDrop, STANDARD_SIT_BODY_DROP);
            } else {
              delete remote.sitDrop;
            }
            wayfinding?.handleRemoteMove(remote);
            world.update(entry);
            districtMap?.markVisitorDirty(entry.id);
            updated = true;
          }
          if (updated) {
            scheduleRosterRefresh();
            markWebcamProximityDirty();
          }
          break;
        }
        case 'voice':
          applyVoiceState(packet.id, packet.mic, packet.speaking);
          break;
        case 'mic_rejected':
          stopLocalMicForHostLock();
          localVoiceSpeaking = false;
          if (!quietMode && !isRoomMicsLockedForSelf()) {
            if (packet.reason === 'away') {
              showPresenceMicPrompt('away-join');
            } else if (packet.reason === 'afk') {
              autoMutedByAfk = true;
              if (!self?.afk) {
                showPresenceMicPrompt('afk-return');
              }
            }
          }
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
        case 'profile':
          applyProfileState(packet.id, packet.profile);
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
        case 'gather_sent':
        case 'gather_rejected':
          runRoomModeration((mod) => mod.handleSocketPacket(packet));
          break;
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
          followInviteController?.clr(packet.id);
          const departed = others.get(packet.id);
          others.delete(packet.id);
          invalidateMentionNamesCache();
          if (chatChannels.isDmPartnerMuted(packet.id)) {
            chatMuteUi.setDmPartnerMuted(packet.id, false, { persist: false, announce: false });
          }
          presenceCountdownController.forgetPeer(packet.id);
          if (departed?.statusExpiresAt !== null && departed?.statusExpiresAt !== undefined) {
            scheduleStatusExpiryTimer();
          }
          if (visitorCardController?.getActiveId() === packet.id) {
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
          dismissToastByKey(`follow-invite:${packet.id}`);
          let handledByDmStatus = false;
          const departedTarget = resolveRemovedTargetRecipient({
            chatTarget,
            peerId: packet.id,
            fallbackName: departed?.name,
          });
          if (departedTarget) {
            if (departedTarget.isGroupRemaining) {
              removeChatTargetRecipient(packet.id, { announce: false });
              showChatStatus(t('chat.dmGroupRecipientLeft', { name: departedTarget.name }));
            } else {
              clearChatTarget();
              showChatStatus(t('chat.recipientLeft', { name: departedTarget.name }));
            }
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
        case 'seat': {
          if (!self) break;
          if (packet.seatSeq != null && packet.seatSeq !== seatSeq) break;
          if (packet.mode === 'sit') {
            const pendingMatch =
              pendingBenchSeat &&
              pendingBenchSeat.benchId === packet.benchId &&
              (packet.seatSeq == null || packet.seatSeq === pendingBenchSeat.seatSeq)
                ? pendingBenchSeat
                : null;
            const activeMatch =
              sitting && (!activeBenchSeat || activeBenchSeat.benchId === packet.benchId);
            if (!pendingMatch && !activeMatch) {
              break;
            }
            const wasPending = Boolean(pendingMatch);
            const matchedBench =
              pendingMatch?.bench ??
              activeBenchSeat?.bench ??
              benches.find((b) => b.id === packet.benchId) ??
              null;
            const preservedReturnPose =
              pendingMatch?.returnPose ?? activeBenchSeat?.returnPose ?? null;
            clearPendingBenchSeat();
            const nextDrop = Number.isFinite(packet.sitDrop)
              ? normalizeSitDrop(packet.sitDrop, STANDARD_SIT_BODY_DROP)
              : STANDARD_SIT_BODY_DROP;
            activeBenchSeat = {
              bench: matchedBench,
              benchId: packet.benchId,
              slotIndex: Number.isInteger(packet.slotIndex) ? packet.slotIndex : 0,
              sitDrop: nextDrop,
              returnPose: preservedReturnPose,
            };
            moveEnvelope.reset();
            sitting = true;
            self.x = packet.x;
            self.north = packet.north;
            self.floor = packet.floor;
            if (Number.isFinite(packet.angle)) self.angle = packet.angle;
            self.sitting = true;
            self.sitDrop = nextDrop;
            world.setSitting(true, self.angle, nextDrop);
            world.snapLocalVisuals(self);
            lookController.syncAimMarker();
            districtMap?.syncSelf({ positionChanged: true });
            updatePlace();
            if (wasPending) {
              world.celebrate('lanterns', self.x, self.north, self.floor);
              playNotes([261.63, 329.63, 392.0], 'sine', 0.09, 0.85);
              const locBench = matchedBench ? localizeBench(matchedBench) : null;
              showToast(locBench?.name ?? t('toast.benchTitleFallback'), t('toast.benchDetail'));
            }
            checkInteractions();
          } else if (packet.mode === 'stand') {
            if (!sitting && !activeBenchSeat) break;
            clearPendingBenchSeat();
            activeBenchSeat = null;
            sitting = false;
            moveEnvelope.reset();
            self.x = packet.x;
            self.north = packet.north;
            self.floor = packet.floor;
            if (Number.isFinite(packet.angle)) self.angle = packet.angle;
            self.sitting = false;
            delete self.sitDrop;
            world.setSitting(false);
            world.snapLocalVisuals(self);
            districtMap?.syncSelf({ positionChanged: true });
            updatePlace();
            checkInteractions();
          }
          break;
        }
        case 'seat_rejected': {
          if (!self) break;
          if (packet.seatSeq != null && packet.seatSeq !== seatSeq) break;
          const matchedPending =
            pendingBenchSeat && (!packet.benchId || pendingBenchSeat.benchId === packet.benchId)
              ? pendingBenchSeat
              : null;
          const matchedActive =
            activeBenchSeat && (!packet.benchId || activeBenchSeat.benchId === packet.benchId)
              ? activeBenchSeat
              : null;
          if (!matchedPending && !matchedActive) break;
          const rejectedBench =
            matchedPending?.bench ??
            matchedActive?.bench ??
            benches.find((b) => b.id === packet.benchId) ??
            null;
          clearPendingBenchSeat();
          if (matchedActive) {
            restoreBenchSeatReturnPose({ notifyServer: false });
            sitting = false;
            self.sitting = false;
            delete self.sitDrop;
            world.setSitting(false);
            dirty = false;
            updatePlace();
          }
          const { title, detail } = resolveSeatRejectionFeedback(packet.reason, rejectedBench);
          showToast(title, detail, { announce: false });
          announcer?.announcePolite?.(formatToastAnnouncement({ title, detail, t }), {
            forceRepeat: true,
          });
          checkInteractions();
          break;
        }
        case 'position': {
          if (!self) break;
          moveEnvelope.reset();
          let exitedRide = false;
          if (packet.riding === false && riding) {
            riding = null;
            transitSeq += 1;
            world.setRiding(false);
            lastRideMoveHintAt = -Infinity;
            manualSelectionId = null;
            manualSelectionOrigin = null;
            exitedRide = true;
          }
          if (typeof clearPendingBenchSeat === 'function') {
            clearPendingBenchSeat({ bumpSeq: true });
          }
          if (activeBenchSeat && canStand(packet.x, packet.north, packet.floor)) {
            activeBenchSeat = null;
            seatSeq += 1;
            sitting = false;
            self.sitting = false;
            delete self.sitDrop;
            world.setSitting(false);
          }
          self.x = packet.x;
          self.north = packet.north;
          self.floor = packet.floor;
          world.snapLocalVisuals(self);
          updatePlace();
          if (exitedRide) {
            checkInteractions();
          }
          break;
        }
        case 'transit_rejected': {
          if (!self) break;
          if (packet.transitSeq != null && packet.transitSeq !== transitSeq) break;
          riding = null;
          world.setRiding(false);
          lastRideMoveHintAt = -Infinity;
          manualSelectionId = null;
          manualSelectionOrigin = null;
          moveEnvelope.reset();
          if (
            Number.isFinite(packet.x) &&
            Number.isFinite(packet.north) &&
            Number.isFinite(packet.floor)
          ) {
            self.x = packet.x;
            self.north = packet.north;
            self.floor = packet.floor;
            world.snapLocalVisuals(self);
            districtMap?.syncSelf({ positionChanged: true });
          }
          dirty = false;
          positionDirty = false;
          updatePlace();
          checkInteractions();
          break;
        }
        case 'teleport': {
          if (!self) break;
          wayfinding?.stopFollowing({ reason: 'teleport', silent: true });
          riding = null;
          transitSeq += 1;
          world.setRiding(false);
          lastRideMoveHintAt = -Infinity;
          if (typeof clearPendingBenchSeat === 'function') {
            clearPendingBenchSeat({ bumpSeq: true });
          }
          if (activeBenchSeat) {
            activeBenchSeat = null;
            seatSeq += 1;
          }
          sitting = false;
          self.sitting = false;
          delete self.sitDrop;
          world.setSitting(false);
          navInput.pendingWalk = null;
          moveEnvelope.reset();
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
          world.snapLocalVisuals(self);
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
        case 'chat_link_preview':
          applyChatLinkPreviewPacket(packet);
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
          if (packet.emote === 'dance') {
            const active = packet.active !== false;
            if (packet.id && self && packet.id === self.id) {
              const changed = Boolean(self.dancing) !== active;
              self.dancing = active;
              if (active) {
                const reaction = world.triggerLocalEmote('dance', self);
                updateDanceUI();
                playAlebrijeEmoteAudio(reaction, false);
                playNpcEmoteAudio(reaction?.npcReaction, false);
                if (changed) announcer.announcePolite(t('emote.danceStartedAnnounce'));
              } else {
                world.cancelLocalEmote?.('dance');
                updateDanceUI();
                if (changed) announcer.announcePolite(t('emote.danceStoppedAnnounce'));
              }
            } else if (packet.id) {
              const peer = others.get(packet.id);
              if (peer) peer.dancing = active;
              if (active) {
                const reaction = world.triggerEmote(packet.id, 'dance', peer);
                playAlebrijeEmoteAudio(reaction, true);
                playNpcEmoteAudio(reaction?.npcReaction, true);
              } else {
                world.cancelEmote?.(packet.id, 'dance');
              }
            }
            break;
          }
          if (packet.id && self && packet.id === self.id) {
            if (self.dancing && Object.hasOwn(EMOTE_LABEL_KEYS, packet.emote)) {
              self.dancing = false;
              updateDanceUI();
            }
            const reaction = world.triggerLocalEmote(packet.emote, self);
            playAlebrijeEmoteAudio(reaction, false);
            playNpcEmoteAudio(reaction?.npcReaction, false);
            if (world.cameraMode === 'third-person') {
              highlightEmoteButton(packet.emote);
            } else {
              showSelfEmote(packet.emote);
            }
          } else if (packet.id) {
            if (others.get(packet.id)?.dancing && Object.hasOwn(EMOTE_LABEL_KEYS, packet.emote)) {
              others.get(packet.id).dancing = false;
            }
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
        case 'meeting_watch':
        case 'meeting_notes':
        case 'meeting_whiteboard':
        case 'meeting_pointer':
        case 'meeting_screen':
        case 'meeting_screen_signal':
        case 'meeting_screen_annotation':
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
        case 'chat_notice':
          if (packet.code === 'partial_delivery' && Array.isArray(packet.skipped)) {
            const notice = formatPartialDeliveryNotice({
              skipped: packet.skipped,
              others,
              chatTarget,
              t,
            });
            showChatStatus(notice);
            announcer.announcePolite(notice, {
              dedupeKey: 'chat-partial-delivery',
              forceRepeat: true,
            });
          }
          break;
        case 'chat_error':
          if (packet.code === 'group_dm_limit') {
            showChatStatus(t('chat.dmGroupLimit', { max: MAX_GROUP_DM_RECIPIENTS }));
          } else if (packet.code === 'recipient_offline') {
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
            const entry = packet.messageId && chatChannels.getMessageById(packet.messageId);
            const line = entry && findRenderedChatLineById(packet.messageId);
            if (line) {
              populateChatLine(line, { ...entry, isRemoteLive: false }, makeChatCtx());
            }
          } else if (packet.code === 'text_too_long' || packet.code === 'too_many_lines') {
            const errorValidation = {
              ok: false,
              code: packet.code,
              maxLength: packet.maxLength ?? CHAT_MAX_LENGTH,
              maxLines: packet.maxLines ?? CHAT_MAX_LINES,
              charCount: packet.charCount ?? 0,
              lineCount: packet.lineCount ?? 0,
              excessChars: packet.excessChars ?? 0,
              excessLines: packet.excessLines ?? 0,
            };
            const errorKey = getChatValidationErrorKey(errorValidation);
            const errorParams = getChatValidationErrorParams(errorValidation);
            const errorMsg = formatChatValidationError(errorValidation, t);
            const line = packet.messageId && findRenderedChatLineById(packet.messageId);
            const editInput = line?.querySelector?.('.chat-edit-input');
            const editError = line?.querySelector?.('.chat-edit-error');
            if (editInput && editError) {
              line.dataset.editing = 'true';
              setChatEditError(editInput, editError, errorMsg, errorKey, announcer, errorParams);
              editInput.focus?.();
            } else {
              if (
                !packet.messageId &&
                typeof offlineChatOutbox !== 'undefined' &&
                offlineChatOutbox
              ) {
                offlineChatOutbox.handleServerChatError({
                  type: 'chat_error',
                  code: packet.code,
                });
              }
              showChatStatus(errorMsg, { persist: true });
              announcer.announcePolite(errorMsg, {
                dedupeKey: `chat-validation-${packet.code}`,
                forceRepeat: true,
              });
            }
          } else if (packet.code === 'edit_rate_limited') {
            const k = 'chat.editRateLimited';
            const line = packet.messageId && findRenderedChatLineById(packet.messageId);
            const editInput = line?.querySelector?.('.chat-edit-input');
            const editError = line?.querySelector?.('.chat-edit-error');
            if (editInput && editError) {
              line.dataset.editing = 'true';
              setChatEditError(editInput, editError, t(k), k, announcer);
              editInput.focus?.();
            } else {
              showChatStatus(t(k), { persist: true });
            }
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
          } else if (packet.code === 'pin_limit_reached') {
            showChatStatus(t('chat.pinLimitReached', { max: CHAT_PIN_LIMIT }));
          } else {
            const editErrorKey = {
              edit_window_expired: 'chat.editWindowExpired',
              edit_expired: 'chat.editExpired',
              edit_forbidden: 'chat.editForbidden',
            }[packet.code];
            const simpleChatErrorKey = {
              delete_rate_limited: 'chat.deleteRateLimited',
              delete_expired: 'chat.deleteExpired',
              delete_forbidden: 'chat.deleteForbidden',
              pin_host_only: 'chat.pinHostOnly',
              pin_rate_limited: 'chat.pinRateLimited',
              pin_unavailable: 'chat.pinUnavailable',
            }[packet.code];
            if (editErrorKey) {
              showChatStatus(t(editErrorKey), { persist: true });
              const entry = packet.messageId && chatChannels.getMessageById(packet.messageId);
              const line = entry && findRenderedChatLineById(packet.messageId);
              if (line) {
                populateChatLine(line, { ...entry, isRemoteLive: false }, makeChatCtx());
              }
            } else if (simpleChatErrorKey) {
              showChatStatus(t(simpleChatErrorKey));
            } else {
              if (typeof offlineChatOutbox !== 'undefined' && offlineChatOutbox) {
                offlineChatOutbox.handleServerChatError({ type: 'chat_error', code: packet.code });
              }
              showChatStatus(t('chat.errorGeneric'));
            }
          }
          break;
        default:
          if (packet.type?.startsWith('follow_invite')) runFollowInvite('pkt', packet);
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
      if (micState !== 'on' && micState !== 'pending') {
        ensureActiveBeforeUnmute();
      }
      requestMicToggle({ trigger: micButton });
    }
    releaseHudFocus(event);
  });
  megaphoneButton?.addEventListener('click', (event) => {
    if (self && isModeratorInCustomRoom()) {
      requestHostSetMegaphone(!isPlayerSpotlighted(self.id));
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
    return Boolean(chatComposerPopovers?.hasOpenChatReactBar());
  }
  function closeOpenChatReactBars(options = {}) {
    return Boolean(chatComposerPopovers?.closeOpenChatReactBars(options));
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
    if (chatComposerPopovers) {
      chatComposerPopovers.handleChatReactTriggerClick(reactTrigger);
    } else {
      void ensureChatComposerPopovers().then((ctrl) => {
        ctrl?.handleChatReactTriggerClick(reactTrigger);
      });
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
    syncChatComposerUi({ announce: true });
    updateMentionAutocomplete();
  });
  chatInput.addEventListener('input', (event) => {
    if (!chatStatusTimer && chatStatus.textContent) clearChatStatus();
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
        event.key === 'ArrowUp' ||
        event.key === 'ArrowDown' ||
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
    if (chatComposerPopovers?.handleMentionKeyDown(event)) return;
    if (
      event.key === 'Enter' &&
      !event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      event.preventDefault();
      if (typeof chatForm.requestSubmit === 'function') {
        chatForm.requestSubmit();
      } else {
        chatForm.dispatchEvent(new Event('submit', { cancelable: true }));
      }
    }
  });
  chatEmojiToggle?.addEventListener('click', (event) => {
    event.stopPropagation();
    const reason = event.detail === 0 ? 'keyboard' : 'programmatic';
    overlayManager.toggle('chat-emoji-popover', { opener: chatEmojiToggle, reason });
  });
  document.addEventListener('pointerdown', (event) => {
    chatComposerPopovers?.handleDocumentPointerDown(event);
    chatRecipientPicker?.handleDocumentPointerDown(event);
  });
  chatDmAdd?.addEventListener('click', (event) => {
    event.stopPropagation();
    const reason = event.detail === 0 ? 'keyboard' : 'programmatic';
    toggleRecipientPopover(chatDmAdd, reason);
  });
  chatTargetChips?.addEventListener('click', (event) => {
    const addBtn = event.target?.closest?.('#chat-target-add');
    if (addBtn && chatTargetChips.contains(addBtn)) {
      event.stopPropagation();
      const reason = event.detail === 0 ? 'keyboard' : 'programmatic';
      toggleRecipientPopover(addBtn, reason);
      return;
    }
    const removeBtn = event.target?.closest?.('[data-remove-recipient-id]');
    if (removeBtn && chatTargetChips.contains(removeBtn)) {
      event.stopPropagation();
      const recipientId = removeBtn.dataset.removeRecipientId;
      removeChatTargetRecipient(recipientId, { announce: true });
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
    if (!file) return;
    const originDraftKey = getActiveChatDraftKey();
    void ensureChatImageController().then((ctrl) => {
      if (getActiveChatDraftKey() === originDraftKey) ctrl?.stageFile(file);
    });
  });
  chatInput.addEventListener('paste', (event) => {
    const cd = event.clipboardData;
    const item = cd && [...(cd.items || [])].find((i) => i.kind === 'file');
    const pastedFile = item?.getAsFile() || [...(cd?.files || [])][0] || null;
    if (pastedFile) {
      event.preventDefault();
      const originDraftKey = getActiveChatDraftKey();
      void ensureChatImageController().then((ctrl) => {
        if (getActiveChatDraftKey() === originDraftKey) ctrl?.stageFile(pastedFile);
      });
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
    const sentKey = resolveChatDraftKey({ target, scope, blocked: false });
    clearChatDraftForKey(sentKey);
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
    syncChatComposerUi();
    syncChatTabBadges();
    if (chatChannels.getActiveTab() === 'dm') {
      renderChatDmThreads();
    }
  }
  chatForm.addEventListener('submit', (event) => {
    event.preventDefault();
    if (chatInputComposing || chatImageController?.isUploading()) return;
    const maxLength = Number(chatInput.getAttribute('maxlength')) || CHAT_MAX_LENGTH;
    const validation = validateChatText(chatInput.value, {
      maxLength,
      maxLines: CHAT_MAX_LINES,
    });
    const hasPendingImage = Boolean(chatImageController?.hasStaged());
    if (validation.code === 'empty' && !hasPendingImage) return;
    if (!validation.ok && validation.code !== 'empty') {
      const errorMsg = formatChatValidationError(validation, t);
      showChatStatus(errorMsg, { persist: true });
      announcer.announcePolite(errorMsg, {
        dedupeKey: `chat-validation-${validation.code}`,
        forceRepeat: true,
      });
      syncChatComposerUi();
      chatInput.focus?.();
      return;
    }
    const text = validation.ok ? validation.text : '';
    if (isChatComposerBlocked()) {
      stopLocalTyping({ send: true });
      announceChatStatus(t('chat.dmPrompt'), 'chat-dm-prompt');
      return;
    }
    const replyToId = chatReplyTarget?.messageId ?? null;
    if (!chatTarget && isRoomChatPausedForSelf()) {
      stopLocalTyping({ send: true });
      announceChatStatus(t('chat.pausedByHost'), 'chat-paused-error');
      return;
    }
    if (socket?.readyState !== WebSocket.OPEN) {
      if (!self) return;
      if (hasPendingImage) {
        announceChatStatus(t('chat.imageOfflineRejected'), 'chat-image-offline');
        return;
      }
      const { payload, isGroupTarget } = buildChatSendPayload({
        chatTarget,
        text,
        chatScope,
        replyToId,
      });
      const targetLabel = chatTarget
        ? chatTarget.name
        : chatScope === 'nearby'
          ? t('chat.nearbyBadge')
          : t('chat.scopeRoom');
      const queued = outbox.enqueue({
        roomId: getActiveRoomId(),
        to: chatTarget && !isGroupTarget ? chatTarget.id : null,
        toIds: isGroupTarget ? [...chatTarget.ids] : null,
        targetLabel,
        payload,
      });
      if (!queued.queued) {
        announceChatStatus(
          t('chat.offlineQueueFull', { max: MAX_OFFLINE_CHAT_OUTBOX }),
          'chat-offline-queue-full',
        );
        return;
      }
      closeMentionPopover();
      setEmojiPopoverOpen(false);
      stopLocalTyping({ send: false });
      clearChatReplyTarget({ announce: false });
      clearChatDraftForKey(getActiveChatDraftKey());
      chatInput.value = '';
      syncChatComposerUi();
      syncChatTabBadges();
      if (chatChannels.getActiveTab() === 'dm') {
        renderChatDmThreads();
      }
      announceChatStatus(
        t('chat.offlineQueued', { count: queued.count, max: MAX_OFFLINE_CHAT_OUTBOX }),
        'chat-offline-queued',
      );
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
    const { payload } = buildChatSendPayload({ chatTarget, text, chatScope, replyToId });
    socket.send(JSON.stringify(payload));
    completeSentChatMessage({ target: chatTarget, scope: chatScope });
  });
  chatToggle.addEventListener('click', (event) => {
    setChatOpen(chatBody.hidden);
    releaseHudFocus(event);
  });
  chatAlertToggle.addEventListener('click', (event) => {
    event.stopPropagation();
    overlayManager.toggle('chat-alert-popover', {
      opener: chatAlertToggle,
      reason: event.detail === 0 ? 'keyboard' : 'programmatic',
    });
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
      const popoverEmoteBtn = event.target.closest('[data-emote]');
      if (popoverEmoteBtn) {
        const emote = popoverEmoteBtn.dataset.emote;
        const isKeyboard = event.detail === 0;
        overlayManager.close('emote-picker-popover', {
          reason: isKeyboard ? 'keyboard' : 'programmatic',
          restoreFocus: isKeyboard,
        });
        if (emote === 'dance' && typeof toggleDance === 'function') {
          toggleDance();
        } else {
          sendEmote(emote);
        }
        if (!isKeyboard) {
          releaseHudFocus(event);
        }
      }
      return;
    }
    const handBtn = event.target.closest('[data-action="raise-hand"]');
    if (handBtn) {
      toggleRaiseHand();
      releaseHudFocus(event);
      return;
    }
    const btn = event.target.closest('[data-emote]');
    if (btn) {
      if (btn.dataset.emote === 'dance' && typeof toggleDance === 'function') {
        toggleDance();
      } else {
        sendEmote(btn.dataset.emote);
      }
    }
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
  quickJumpTrigger?.addEventListener('click', (event) => {
    event.stopPropagation();
    overlayManager.open('quick-jump', { opener: quickJumpTrigger });
  });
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
          chatComposerPopovers?.getChatMentionPopover?.()?.contains?.(event.target) ||
          (!meetingRuntime?.getBoardBodyEl?.()?.hidden &&
            meetingRuntime?.getBoardBodyEl?.()?.contains?.(event.target)) ||
          (voiceTranscriptDrawer &&
            !voiceTranscriptDrawer.hidden &&
            voiceTranscriptDrawer.contains?.(event.target)) ||
          (voiceTranscriptList &&
            !voiceTranscriptList.hidden &&
            !voiceTranscriptDrawer?.hidden &&
            voiceTranscriptList.contains?.(event.target)) ||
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
    danceKey: 'KeyZ',
    onDanceKeyDown: handleDanceKeyDown,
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
      if (micState !== 'on' && micState !== 'pending') {
        ensureActiveBeforeUnmute();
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
      if (typeof releaseGhostHolds === 'function') releaseGhostHolds('all');
      getVoice()?.setPushToTalk(false);
      getVoice()?.setPushToMute(false);
    }
    if (event.key === 'Escape' && photoMode) {
      if (overlayManager.handleEscape()) {
        event.preventDefault();
        return true;
      }
      if (photoController?.isCountdownRunning()) {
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
    const currentPttKey = typeof getActivePttKey === 'function' ? getActivePttKey() : 'KeyB';
    const currentMicMode = typeof getSavedMicMode === 'function' ? getSavedMicMode() : 'toggle';
    const spaceBoundToPtt =
      (currentMicMode === 'ptt' || currentMicMode === 'ptm') && currentPttKey === 'Space';
    if (
      photoMode &&
      !overlayManager.hasOpenOverlay() &&
      !event.repeat &&
      !hasShortcutModifier(event) &&
      ((!spaceBoundToPtt && event.code === 'Space') || event.key === 'Enter') &&
      (event.target === document.body || event.target === canvas || event.target === hudTitle)
    ) {
      event.preventDefault();
      void takePhoto();
      return true;
    }
    if (event.code === 'KeyG' && !event.repeat && canUseCharacterShortcuts(event)) {
      event.preventDefault();
      if (typeof setGhostKeyHeld === 'function') setGhostKeyHeld(true);
      return true;
    }
    if (
      event.code === currentPttKey &&
      !event.repeat &&
      (currentMicMode === 'ptt' || currentMicMode === 'ptm') &&
      canUseCharacterShortcuts(event)
    ) {
      event.preventDefault();
      if (currentMicMode === 'ptt') {
        if (quietMode) {
          notifyMicUnavailableInQuietMode();
        } else {
          ensureActiveBeforeUnmute();
          getVoice()?.setPushToTalk(true);
        }
      } else if (!quietMode) {
        getVoice()?.setPushToMute(true);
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
  ghostButton?.addEventListener('pointerdown', (event) => {
    if (!self || ghostButtonPointerId !== null || event.button !== 0) return;
    event.preventDefault();
    if (document.activeElement === chatInput) chatInput.blur();
    clearGhostButtonClickSuppression();
    suppressGhostButtonClick = true;
    ghostButtonToggled = false;
    ghostButtonPointerId = event.pointerId;
    try {
      ghostButton.setPointerCapture?.(event.pointerId);
    } catch {}
    syncGhostModeFromHolds();
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    ghostButton?.addEventListener(type, (event) => {
      releaseGhostHolds('pointer', event.pointerId);
    });
  }
  ghostButton?.addEventListener('click', () => {
    if (suppressGhostButtonClick) {
      clearGhostButtonClickSuppression();
      return;
    }
    if (!self || ghostButtonPointerId !== null) return;
    ghostButtonToggled = !ghostButtonToggled;
    syncGhostModeFromHolds();
  });
  ghostButton?.addEventListener('contextmenu', (event) => {
    event.preventDefault();
  });

  window.addEventListener('keyup', (event) => {
    keys.delete(event.code);
    if (event.code === 'KeyG') releaseGhostHolds('key');
    if (event.code === 'KeyZ') handleDanceKeyUp();
    if (event.code === getActivePttKey()) {
      getVoice()?.setPushToTalk(false);
      getVoice()?.setPushToMute(false);
    }
  });
  window.addEventListener('blur', () => {
    clearInput();
    stopLocalDance();
  });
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

  function releasePadHolds() {
    navPadController?.releasePadHolds();
    navInput.held.clear();
    navInput.pendingWalk = null;
    navInput.suppressClickButton = null;
  }

  function releaseStick() {
    touchControlsController?.releaseStick();
  }

  function clearInput() {
    keys.clear();
    danceKeyDownAt = null;
    releasePadHolds();
    releaseStick();
    moveEnvelope.reset();
    releaseLook();
    releaseTouchPttHold('all');
    releaseGhostHolds('all');
    pttKeyController?.stopCapture({ clearError: true });
    getVoice()?.setPushToTalk(false);
    getVoice()?.setPushToMute(false);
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
      if (isVisitorCardOpen() && visitorCardController.getActiveId() === pickedVisitor.id) {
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
    clearPendingBenchSeat({ bumpSeq: true, refreshPrompt: true });
    if (sitting) {
      restoreBenchSeatReturnPose({ notifyServer: true });
    }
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
    moveEnvelope.reset();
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
    const stick = touchControlsController?.getStick?.();
    // Smooth scenic ride synchronization when aboard a Trolley or Cable Car!
    if (riding) {
      moveEnvelope.reset();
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
      clearPendingBenchSeat({ bumpSeq: true, refreshPrompt: true });
      if (sitting) {
        restoreBenchSeatReturnPose({ notifyServer: true });
        sitting = false;
        self.sitting = false;
        delete self.sitDrop;
        world.setSitting(false);
        dirty = true;
      }
      const usingStick = stick?.speed > 0;
      const running = keys.has('ShiftLeft') || keys.has('ShiftRight') || navInput.padRun;
      const discreteLocalAngle = usingStick
        ? null
        : hasManualMove
          ? Math.atan2(right, forward)
          : Math.atan2(navInput.pendingWalk.right, navInput.pendingWalk.forward);
      const inputAngle = world.yaw + (usingStick ? stick.angle : discreteLocalAngle);
      const hadEnvelopeHeading = moveEnvelope.getHeading() !== null;
      const discreteTurn = usingStick
        ? undefined
        : hadEnvelopeHeading &&
          lastDiscreteLocalAngle !== null &&
          discreteLocalAngle !== lastDiscreteLocalAngle;
      lastDiscreteLocalAngle = discreteLocalAngle;
      const targetSpeed = hasManualMove
        ? usingStick
          ? stick.speed
          : running
            ? RUN_SPEED
            : WALK_SPEED
        : running
          ? RUN_SPEED
          : WALK_SPEED;
      const envelope = moveEnvelope.step({
        dt,
        active: true,
        targetSpeed,
        heading: inputAngle,
        reducedMotion: motion.paused,
        ...(usingStick ? {} : { discreteTurn }),
      });
      const speed = envelope.speed;
      const angle = envelope.angle ?? inputAngle;
      const distance = hasManualMove
        ? envelope.distance
        : Math.min(envelope.distance, navInput.pendingWalk.remaining);
      const { x, north, floor } = self;
      const step = resolveSlidingStep(x, north, floor, angle, distance, moveFloor);
      if (step && step.moved > 1e-6) {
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
          if (navInput.pendingWalk.remaining <= 1e-4) {
            navInput.pendingWalk = null;
            moveEnvelope.reset();
          }
        }
      } else {
        moveEnvelope.reset();
        if (!hasManualMove) {
          navInput.pendingWalk = null;
        }
      }
    } else if (dt && wayfinding?.isFollowingAny() && !sitting) {
      moveEnvelope.reset();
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
      moveEnvelope.reset();
      clickToMove.step({
        dt,
        self,
        currentYaw: world.yaw,
        canTurn: !drag?.dragged && !world.selfieOrbit,
        reducedMotion: motion.paused,
        onStepMoved: applyAutoWalkStep,
        onArrived: () => {
          syncGroundRing();
        },
        onStalled: (stalledTarget) => {
          showBlockedGroundFeedback(stalledTarget);
        },
      });
    } else if (dt && !sitting && moveEnvelope.getSpeed() > 0) {
      const envelope = moveEnvelope.step({
        dt,
        active: false,
        reducedMotion: motion.paused,
      });
      if (envelope.distance > 0 && envelope.angle !== null) {
        const { x, north, floor } = self;
        const step = resolveSlidingStep(
          x,
          north,
          floor,
          envelope.angle,
          envelope.distance,
          moveFloor,
        );
        if (step && step.moved > 1e-6) {
          const isRunning = envelope.speed > WALK_SPEED + 0.6;
          if (self.dancing) stopLocalDance();
          self.x = step.x;
          self.north = step.north;
          self.floor = step.floor;
          dirty = true;
          markLocalActivity({ throttle: true });
          positionDirty = true;
          cocoAudio.stepMovement(step.moved, place, isRunning);
        } else {
          moveEnvelope.reset();
        }
      }
    } else if (sitting) {
      moveEnvelope.reset();
    }
    if (
      dirty &&
      time - lastMove >= MOVE_SEND_INTERVAL_MS &&
      socket?.readyState === WebSocket.OPEN
    ) {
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
    syncFeatureStaticLocale('meeting', get('meeting-slide-reader'));
    syncFeatureStaticLocale('map', districtMapModal);
    syncFeatureStaticLocale('help', controlsHelpModal.getInstance()?.modal);
    syncFeatureStaticLocale('invite', inviteShareModal.getInstance()?.modal);
    syncFeatureStaticLocale('photo', get('photo-bar'));
    syncFeatureStaticLocale('quickJump', quickJumpModal.getInstance()?.modal);
    syncFeatureStaticLocale('onboarding', onboardingChecklistEl);
    syncFeatureStaticLocale(
      'captions',
      voiceCaptionsTray,
      get('voice-transcript-drawer'),
      get('voice-transcript-pill'),
    );
    syncFeatureStaticLocale('wayfinding', get('wayfinding-pill'), get('waypoint-edge-arrow'));
    settingsPopoverController?.refreshLocaleDefaults();
    lookHint.textContent = t(lookHintKey);
    updateAudioButton();
    updateVoiceButton();
    syncMegaphoneToggle();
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
    updateLiveCaptionsUI();
    liveCaptions?.hud.refreshLocale();
    liveCaptions?.capture.refreshLocale();
    showMic(micState, micMessage, micMessageKey);
    syncHudMicModeOptionLabel();
    pttKeyController?.sync();
    updateMicHint();
    updateShortcutsUI();
    setChatOpen(!chatBody.hidden);
    refreshChatLocale();
    refreshDeferredLocale();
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
  if (world.npcs) {
    world.npcs.syncMetNpcs?.(metNpcs);
  } else {
    void world.syncNpcs?.()?.then((npcSys) => {
      npcSys?.syncMetNpcs?.(metNpcs);
    });
  }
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
  } else {
    settingsPopoverController?.setHudSpeakerSupport(Boolean(cocoAudio.supportsOutputDevice));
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
      settingsPopoverController?.renderMicLevel(level, options);
    },
    renderHudMicTestUI(state) {
      settingsPopoverController?.renderHudMicTestUI(state);
    },
    renderHudSpeakerStatus() {
      settingsPopoverController?.renderHudSpeakerStatus();
    },
    setHudSpeakerDeviceValue(value) {
      settingsPopoverController?.setHudSpeakerDeviceValue(value);
    },
    setHudMicDeviceValue(value) {
      settingsPopoverController?.setHudMicDeviceValue(value);
    },
    setHudSpeakerSupport(supported) {
      settingsPopoverController?.setHudSpeakerSupport(supported);
    },
    populateHudMicDevices(devices, defaultLabel, activeId) {
      settingsPopoverController?.populateHudMicDevices(devices, defaultLabel, activeId);
    },
    populateHudOutputDevices(devices, defaultLabel, activeId) {
      settingsPopoverController?.populateHudOutputDevices(devices, defaultLabel, activeId);
    },
    populateHudCameraDevices(devices, defaultLabel, activeId) {
      if (!webcamDeviceSelect) return;
      bridge.populateAudioDeviceSelect(webcamDeviceSelect, devices, defaultLabel, activeId);
    },
    setHudSpeakerTestButtonState(playing, label) {
      settingsPopoverController?.setHudSpeakerTestButtonState(playing, label);
    },
    onMicModeChanged(mode) {
      settingsPopoverController?.setMicModeValue(mode);
      if (mode !== 'ptt') {
        releaseTouchPttHold('all');
      }
      if (mode !== 'ptt' && mode !== 'ptm') {
        pttKeyController?.stopCapture({ clearError: true });
      }
      pttKeyController?.sync();
      updateMicHint();
      updatePhotoUI();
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
      wayfinding?.dispose?.();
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
            if (webcamProximityDirty || webcamRuntime) {
              syncWebcamProximity();
            }
            return true;
          }
          return false;
        },
        checkInteractions,
      });
    },
  };
}
