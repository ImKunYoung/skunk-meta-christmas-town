import {
  buildInviteUrl,
  buildLandmarkUrl,
  findNearestSpot,
  stripInviteParams,
} from '../shared/invite.js';
import {
  clampMeetingTimerDurationMs,
  computeMeetingTimerRemainingMs,
  createIdleMeetingTimer,
  formatMeetingTimerClock,
  MEETING_POLL_MAX_OPTIONS,
  MEETING_POLL_MIN_OPTIONS,
  MEETING_TIMER_DEFAULT_DURATION_MS,
  validatePollDraft,
} from '../shared/meeting.js';
import {
  benches,
  canStand,
  events,
  floorAt,
  moveFloor,
  RUN_SPEED,
  regionAt,
  resolveSlidingStep,
  spots,
  WALK_SPEED,
  walks,
} from '../shared/navigation.js';
import { quantizeMoveCoord } from '../shared/navigation-shared.js';
import {
  CUSTOM_STATUS_PRESETS,
  formatCustomStatus,
  isValidPresenceStatus,
  normalizeCustomStatusEmoji,
  normalizeCustomStatusText,
  normalizePresenceStatus,
  projectVisitorAvailability,
  resolveEffectivePresence,
} from '../shared/presence.js';
import { isOverflowRoomId } from '../shared/rooms.js';
import {
  FULL_VOLUME_METRES,
  resolvePrivateVoiceZone,
  resolveSpotlightVoiceZone,
  SILENT_METRES,
} from '../shared/voice.js';
import { createActiveSpeakerHudController } from './active-speaker-hud.js';
import { formatToastAnnouncement } from './announcer.js';
import { syncToggleButton } from './audio-check-ui.js';
import { createBackgroundAlertController } from './background-alerts.js';
import {
  CAMERA_ZOOM_BUTTON_DELTA_Y,
  clampPhotoFov,
  MAX_CAMERA_ZOOM_DISTANCE,
  PHOTO_FOV_DEFAULT,
  pinchSpanDeltaToZoomDeltaY,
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
import { createConnectionBannerController, isAriaDisabled } from './connection-banner.js';
import { createRttProbe } from './connection-quality.js';
import { createDeferredLoader, showDeferredLoadError } from './deferred-loader.js';
import { setFieldErrorState } from './field-error.js';
import {
  createBackgroundInertController,
  getFocusableWithin,
  reconcileChildren,
  restoreFocusBeforeHide,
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
  hasLocaleData,
  hasLocaleMessages,
  loadLocaleData,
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
  createAfkTracker,
  PRESENCE_ANNOUNCE_DEDUPE_KEY,
  syncPresenceBadge,
  syncPresenceSummary,
} from './presence.js';
import { createReconnectController } from './reconnect.js';
import { closeRoomSocketGracefully, openRoomWebSocket } from './room-occupancy.js';
import { createRoomTopicNoticeController } from './room-topic-notice.js';
import {
  applyRosterFilterState,
  applySinglePeerPresenceUpdate,
  applySinglePeerQuietUpdate,
  countVoiceRangePeers,
  createChatScopeRenderState,
  createRosterFilterState,
  resetRosterFilterState,
  syncChatScopeControls,
  syncRosterRowRange,
  syncRosterRowVoiceState,
} from './roster-perf.js';
import { createSearchFieldController } from './search-field.js';
import {
  canUseCharacterShortcuts as canUseCharacterShortcutsForContext,
  hasShortcutModifier,
} from './shortcuts.js';
import {
  computeVisitorCardPosition,
  createVisitorActionRows,
  createVisitorBadges,
  createVisitorCardElement,
  createVisitorVolumeRow,
} from './visitor-card.js';
import { createVoiceIcon, createVoiceIconGroup } from './voice-badge.js';
import {
  classifyRosterVoiceGroups,
  computePeerVoiceRange,
  countVisitorsInVoiceRange,
  DEFAULT_PRIVATE_VOICE_ZONES,
  DEFAULT_SPOTLIGHT_VOICE_ZONES,
} from './voice-range.js';

export const MEETING_SLIDE_ANNOUNCE_KEY = 'meeting-slide';
export const MEETING_PRESENTER_ANNOUNCE_KEY = 'meeting-presenter';
export const MEETING_POLL_ANNOUNCE_KEY = 'meeting-poll';
export const MEETING_TIMER_ANNOUNCE_KEY = 'meeting-timer';

function normalizeMeetingPresenter(entry) {
  if (!entry || typeof entry !== 'object') return null;
  if (typeof entry.presenterId !== 'string' || !entry.presenterId) return null;
  const presenterName = typeof entry.presenterName === 'string' ? entry.presenterName.trim() : '';
  return {
    presenterId: entry.presenterId,
    presenterName,
  };
}

function normalizeMeetingPoll(entry) {
  if (!entry || typeof entry !== 'object') return null;
  if (typeof entry.id !== 'string' || !entry.id) return null;
  if (typeof entry.question !== 'string' || !entry.question.trim()) return null;
  if (!Array.isArray(entry.options) || entry.options.length < MEETING_POLL_MIN_OPTIONS) return null;
  const options = entry.options
    .slice(0, MEETING_POLL_MAX_OPTIONS)
    .map((opt, index) => ({
      id: typeof opt?.id === 'string' && opt.id ? opt.id : `opt-${index}`,
      label: typeof opt?.label === 'string' ? opt.label.trim() : '',
      votes: Number.isInteger(opt?.votes) && opt.votes >= 0 ? opt.votes : 0,
    }))
    .filter((opt) => opt.label);
  if (options.length < MEETING_POLL_MIN_OPTIONS) return null;
  const votesByPlayer = {};
  if (entry.votesByPlayer && typeof entry.votesByPlayer === 'object') {
    for (const [playerId, optionIndex] of Object.entries(entry.votesByPlayer)) {
      if (
        playerId &&
        Number.isInteger(optionIndex) &&
        optionIndex >= 0 &&
        optionIndex < options.length
      ) {
        votesByPlayer[playerId] = optionIndex;
      }
    }
  }
  const totalVotes =
    Number.isInteger(entry.totalVotes) && entry.totalVotes >= 0
      ? entry.totalVotes
      : options.reduce((sum, opt) => sum + opt.votes, 0);
  return {
    id: entry.id,
    question: entry.question.trim(),
    options,
    totalVotes,
    votesByPlayer,
    status: entry.status === 'closed' ? 'closed' : 'open',
    createdById: typeof entry.createdById === 'string' ? entry.createdById : null,
    createdByName: typeof entry.createdByName === 'string' ? entry.createdByName.trim() : '',
    createdAt: Number.isFinite(entry.createdAt) ? entry.createdAt : null,
    closedAt: Number.isFinite(entry.closedAt) ? entry.closedAt : null,
  };
}

function normalizeMeetingTimer(entry, { serverNow = null, localNow = Date.now() } = {}) {
  if (!entry || typeof entry !== 'object') return createIdleMeetingTimer();
  const durationMs =
    clampMeetingTimerDurationMs(entry.durationMs) ?? MEETING_TIMER_DEFAULT_DURATION_MS;
  const status =
    entry.status === 'running' || entry.status === 'paused' || entry.status === 'idle'
      ? entry.status
      : 'idle';
  let remainingMs = Number.isFinite(entry.remainingMs)
    ? Math.max(0, entry.remainingMs)
    : durationMs;
  let endsAt = null;
  if (status === 'running' && Number.isFinite(entry.endsAt)) {
    if (Number.isFinite(serverNow)) {
      const serverRemaining = Math.max(0, entry.endsAt - serverNow);
      remainingMs = serverRemaining;
      endsAt = localNow + serverRemaining;
    } else {
      endsAt = entry.endsAt;
      remainingMs = Math.max(0, endsAt - localNow);
    }
  }
  return {
    status,
    durationMs,
    remainingMs,
    endsAt,
    updatedById: typeof entry.updatedById === 'string' ? entry.updatedById : null,
    updatedByName: typeof entry.updatedByName === 'string' ? entry.updatedByName.trim() : '',
  };
}

export function formatMeetingSlideAnnouncement(slide, { presenter = '', t: translate = t } = {}) {
  if (!slide) return '';
  const current = Number.isInteger(slide.index) ? slide.index + 1 : 1;
  const total = Number.isInteger(slide.total) && slide.total > 0 ? slide.total : 1;
  const title = typeof slide.title === 'string' ? slide.title.trim() : '';
  const subtitle = typeof slide.subtitle === 'string' ? slide.subtitle.trim() : '';
  const bullets = Array.isArray(slide.bullets)
    ? slide.bullets.map((line) => String(line ?? '').trim()).filter(Boolean)
    : [];
  const details = [subtitle, ...bullets].filter(Boolean).join('. ');
  const key = presenter ? 'meeting.slideSyncedAnnounce' : 'meeting.slideAnnounce';
  const raw = translate(key, {
    presenter,
    current,
    total,
    title,
    details,
  });
  return details ? raw : raw.replace(/\.\s*$/, '');
}

export function createPrivateZoneHudController({
  badgeEl = null,
  labelEl = null,
  spotlightBadgeEl = null,
  spotlightLabelEl = null,
  voiceRangeHintEl = null,
  slideReaderEl = null,
  slideToggleEl = null,
  slideBodyEl = null,
  slideCounterEl = null,
  slideSummaryTitleEl = null,
  slideTitleEl = null,
  slideSubtitleEl = null,
  slideBulletsEl = null,
  slideFooterEl = null,
  slidePresenterBadgeEl = null,
  slideLockToggleEl = null,
  slidePrevEl = null,
  slideNextEl = null,
  timerToggleEl = null,
  timerBodyEl = null,
  timerDisplayEl = null,
  timerStatusEl = null,
  timerStartEl = null,
  timerPauseEl = null,
  timerResetEl = null,
  timerCustomMinEl = null,
  timerCustomSecEl = null,
  timerPresetEls = null,
  pollToggleEl = null,
  pollBodyEl = null,
  pollSummaryEl = null,
  pollActiveEl = null,
  pollQuestionEl = null,
  pollStatusBadgeEl = null,
  pollMetaEl = null,
  pollOptionsEl = null,
  pollCloseEl = null,
  pollClearEl = null,
  pollNewEl = null,
  pollFormEl = null,
  pollOptionRows = null,
  pollCancelEl = null,
  pollErrorEl = null,
  getSlide = null,
  getPresenter = null,
  getPoll = null,
  getTimer = null,
  getSelfId = null,
  getIsRoomHost = null,
  onVoteOption = null,
  onTimerComplete = null,
  nowFn = () => Date.now(),
  setIntervalFn = (fn, ms) => setInterval(fn, ms),
  clearIntervalFn = (id) => clearInterval(id),
  announcer = null,
  t: translate = t,
  localizeSpot: localize = localizeSpot,
  getZones = () => DEFAULT_PRIVATE_VOICE_ZONES,
  getSpotlightZones = () => DEFAULT_SPOTLIGHT_VOICE_ZONES,
  onZoneChange = null,
  onSpotlightZoneChange = null,
} = {}) {
  let activeZone = null;
  let activeSpotlightZone = null;
  let slideExpanded = false;
  let timerExpanded = false;
  let pollExpanded = false;
  let pollComposerOpen = false;
  let hasRendered = false;
  let timerTickHandle = null;
  let timerPendingCompleteKey = null;
  const timerCompletedKeys = new Set();
  let selectedDurationMs = MEETING_TIMER_DEFAULT_DURATION_MS;
  let selectedDurationDirty = false;
  let lastTimerClock = null;
  let lastTimerState = null;
  let lastTimerStatusLabel = null;
  let lastTimerStartDisabled = null;
  let lastTimerStartLabelKey = null;
  let lastTimerPauseDisabled = null;
  let lastTimerResetDisabled = null;

  function getPresenterLockState(zone) {
    const lock = zone ? (getPresenter?.(zone.id) ?? null) : null;
    const selfId = getSelfId?.() ?? null;
    const isSelfPresenter = Boolean(lock && selfId && lock.presenterId === selfId);
    const isLockedByOther = Boolean(lock && !isSelfPresenter);
    const canHostUnlock = Boolean(isLockedByOther && getIsRoomHost?.());
    return { lock, isSelfPresenter, isLockedByOther, canHostUnlock };
  }

  function resetTimerRenderCache() {
    lastTimerClock = null;
    lastTimerState = null;
    lastTimerStatusLabel = null;
    lastTimerStartDisabled = null;
    lastTimerStartLabelKey = null;
    lastTimerPauseDisabled = null;
    lastTimerResetDisabled = null;
  }

  function stopTimerTick() {
    if (timerTickHandle !== null) {
      clearIntervalFn(timerTickHandle);
      timerTickHandle = null;
    }
    timerPendingCompleteKey = null;
  }

  function setSlideExpanded(expanded) {
    slideExpanded = Boolean(expanded);
    if (slideToggleEl) {
      slideToggleEl.setAttribute('aria-expanded', String(slideExpanded));
    }
    if (slideBodyEl) {
      slideBodyEl.hidden = !slideExpanded;
    }
  }

  function setTimerExpanded(expanded) {
    timerExpanded = Boolean(expanded);
    if (timerExpanded && pollExpanded) {
      setPollExpanded(false);
    }
    if (timerToggleEl) {
      timerToggleEl.setAttribute('aria-expanded', String(timerExpanded));
    }
    if (timerBodyEl) {
      timerBodyEl.hidden = !timerExpanded;
    }
    if (timerExpanded && activeZone) {
      const timer = getTimer?.(activeZone.id) ?? createIdleMeetingTimer();
      const { isLockedByOther } = getPresenterLockState(activeZone);
      syncTimerActionButtons(
        timer,
        computeMeetingTimerRemainingMs(timer, nowFn()),
        isLockedByOther,
      );
    }
  }

  function setPollExpanded(expanded) {
    pollExpanded = Boolean(expanded);
    if (pollExpanded && timerExpanded) {
      setTimerExpanded(false);
    }
    if (pollToggleEl) {
      pollToggleEl.setAttribute('aria-expanded', String(pollExpanded));
    }
    if (pollBodyEl) {
      pollBodyEl.hidden = !pollExpanded;
    }
  }

  function syncTimerPresetButtons(isLockedByOther = false) {
    if (!timerPresetEls) return;
    for (const btn of timerPresetEls) {
      const presetMs = Number(btn?.dataset?.timerPresetMs);
      btn.setAttribute('aria-pressed', String(presetMs === selectedDurationMs));
      if (btn.disabled !== isLockedByOther) {
        btn.disabled = isLockedByOther;
      }
    }
  }

  function syncTimerCustomInputDisabled(isLockedByOther = false) {
    if (timerCustomMinEl && timerCustomMinEl.disabled !== isLockedByOther) {
      timerCustomMinEl.disabled = isLockedByOther;
    }
    if (timerCustomSecEl && timerCustomSecEl.disabled !== isLockedByOther) {
      timerCustomSecEl.disabled = isLockedByOther;
    }
  }

  function syncTimerCustomInputs(durationMs) {
    const totalSeconds = Math.round(durationMs / 1000);
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    if (timerCustomMinEl) timerCustomMinEl.value = String(mins);
    if (timerCustomSecEl) timerCustomSecEl.value = String(secs);
  }

  function selectTimerDuration(durationMs, { userInitiated = false } = {}) {
    const clamped = clampMeetingTimerDurationMs(durationMs);
    if (clamped === null) return selectedDurationMs;
    selectedDurationMs = clamped;
    if (userInitiated) {
      selectedDurationDirty = true;
    }
    const { isLockedByOther } = getPresenterLockState(activeZone);
    syncTimerPresetButtons(isLockedByOther);
    if (!userInitiated) {
      syncTimerCustomInputs(clamped);
    }
    if (activeZone && timerExpanded) {
      const timer = getTimer?.(activeZone.id) ?? createIdleMeetingTimer();
      syncTimerActionButtons(
        timer,
        computeMeetingTimerRemainingMs(timer, nowFn()),
        isLockedByOther,
      );
    }
    return selectedDurationMs;
  }

  function syncTimerActionButtons(timer, remainingMs, isLockedByOther = false) {
    if (!timerExpanded) return;
    const isRunning = timer.status === 'running' && remainingMs > 0;
    const isPaused = timer.status === 'paused';
    if (timerStartEl) {
      const startDisabled = isLockedByOther || isRunning;
      if (startDisabled !== lastTimerStartDisabled) {
        timerStartEl.disabled = startDisabled;
        lastTimerStartDisabled = startDisabled;
      }
      const startLabelKey =
        isPaused && remainingMs > 0 && !selectedDurationDirty
          ? 'meeting.timerResume'
          : 'meeting.timerStart';
      if (startLabelKey !== lastTimerStartLabelKey) {
        timerStartEl.textContent = translate(startLabelKey);
        lastTimerStartLabelKey = startLabelKey;
      }
    }
    if (timerPauseEl) {
      const pauseDisabled = isLockedByOther || !isRunning;
      if (pauseDisabled !== lastTimerPauseDisabled) {
        timerPauseEl.disabled = pauseDisabled;
        lastTimerPauseDisabled = pauseDisabled;
      }
    }
    if (timerResetEl) {
      const resetDisabled =
        isLockedByOther || (timer.status === 'idle' && remainingMs === timer.durationMs);
      if (resetDisabled !== lastTimerResetDisabled) {
        timerResetEl.disabled = resetDisabled;
        lastTimerResetDisabled = resetDisabled;
      }
    }
  }

  function updateTimerDisplay(zone, timer, { allowComplete = false } = {}) {
    const now = nowFn();
    const remainingMs = computeMeetingTimerRemainingMs(timer, now);
    const isRunning = timer.status === 'running' && remainingMs > 0;
    const isDone = timer.status === 'running' && remainingMs <= 0;
    const isPaused = timer.status === 'paused';

    if (timerDisplayEl) {
      const clock = formatMeetingTimerClock(remainingMs);
      if (clock !== lastTimerClock) {
        timerDisplayEl.textContent = clock;
        lastTimerClock = clock;
      }
    }
    if (timerStatusEl) {
      let state = 'idle';
      let labelKey = 'meeting.timerIdle';
      if (isRunning) {
        state = 'running';
        labelKey = 'meeting.timerRunning';
      } else if (isDone) {
        state = 'done';
        labelKey = 'meeting.timerDone';
      } else if (isPaused) {
        state = 'paused';
        labelKey = 'meeting.timerPaused';
      }
      if (state !== lastTimerState) {
        const statusLabel = translate(labelKey);
        if (statusLabel !== lastTimerStatusLabel) {
          timerStatusEl.textContent = statusLabel;
          lastTimerStatusLabel = statusLabel;
        }
        if (timerStatusEl.dataset) timerStatusEl.dataset.state = state;
        lastTimerState = state;
      }
    }
    const { isLockedByOther } = getPresenterLockState(zone);
    syncTimerActionButtons(timer, remainingMs, isLockedByOther);

    if (isDone) {
      const completeKey = `${zone.id}:${timer.endsAt ?? 'done'}`;
      if (
        allowComplete &&
        timerPendingCompleteKey === completeKey &&
        !timerCompletedKeys.has(completeKey)
      ) {
        timerCompletedKeys.add(completeKey);
        stopTimerTick();
        onTimerComplete?.(zone, timer);
      } else {
        stopTimerTick();
      }
    }
    return { isRunning, isDone, remainingMs };
  }

  function renderTimer(zone) {
    stopTimerTick();
    if (!zone) {
      setTimerExpanded(false);
      selectedDurationDirty = false;
      return null;
    }
    const timer = getTimer?.(zone.id) ?? createIdleMeetingTimer();
    const { isLockedByOther } = getPresenterLockState(zone);
    if (!selectedDurationDirty && Number.isFinite(timer.durationMs)) {
      selectedDurationMs = timer.durationMs;
      syncTimerPresetButtons(isLockedByOther);
      syncTimerCustomInputs(timer.durationMs);
    } else {
      syncTimerPresetButtons(isLockedByOther);
    }
    syncTimerCustomInputDisabled(isLockedByOther);
    const { isRunning, remainingMs } = updateTimerDisplay(zone, timer, { allowComplete: false });
    if (isRunning && Number.isFinite(timer.endsAt)) {
      const completeKey = `${zone.id}:${timer.endsAt}`;
      timerPendingCompleteKey = completeKey;
      const tickMs = Math.min(1000, Math.max(50, remainingMs));
      timerTickHandle = setIntervalFn(() => {
        if (!activeZone || activeZone.id !== zone.id) {
          stopTimerTick();
          return;
        }
        const liveTimer = getTimer?.(zone.id) ?? timer;
        updateTimerDisplay(zone, liveTimer, { allowComplete: true });
      }, tickMs);
    }
    return timer;
  }

  function formatPollVotes(count) {
    return count === 1
      ? translate('meeting.pollVoteSingle')
      : translate('meeting.pollVotesCount', { count });
  }

  function refreshPollFormLabels() {
    if (!pollOptionRows) return;
    pollOptionRows.forEach((row, index) => {
      const labelEl = row.querySelector?.('label');
      const inputEl = row.querySelector?.('input');
      const removeBtn = row.querySelector?.('button[data-remove-option]');
      const num = index + 1;
      if (labelEl) labelEl.textContent = translate('meeting.pollOptionLabel', { index: num });
      if (inputEl) inputEl.placeholder = translate('meeting.pollOptionPlaceholder', { index: num });
      if (removeBtn) {
        removeBtn.setAttribute('aria-label', translate('meeting.pollRemoveOption', { index: num }));
      }
    });
  }

  function clearPollOptions() {
    if (!pollOptionsEl) return;
    if (typeof pollOptionsEl.replaceChildren === 'function') {
      pollOptionsEl.replaceChildren();
    } else if (Array.isArray(pollOptionsEl.children)) {
      pollOptionsEl.children.length = 0;
    } else {
      pollOptionsEl.textContent = '';
    }
  }

  function renderPoll(zone) {
    if (!zone) {
      setPollExpanded(false);
      pollComposerOpen = false;
      if (pollSummaryEl) pollSummaryEl.textContent = translate('meeting.pollSummaryNone');
      if (pollActiveEl) pollActiveEl.hidden = true;
      if (pollFormEl) pollFormEl.hidden = true;
      if (pollErrorEl) {
        pollErrorEl.hidden = true;
        pollErrorEl.textContent = '';
      }
      clearPollOptions();
      return null;
    }

    const poll = getPoll?.(zone.id) ?? null;
    const { isLockedByOther } = getPresenterLockState(zone);
    if ((poll && poll.status === 'open') || isLockedByOther) {
      pollComposerOpen = false;
    }

    if (pollSummaryEl) {
      if (!poll) {
        pollSummaryEl.textContent = translate('meeting.pollSummaryNone');
      } else {
        const countLabel = formatPollVotes(poll.totalVotes);
        pollSummaryEl.textContent = translate(
          poll.status === 'closed' ? 'meeting.pollSummaryClosed' : 'meeting.pollSummaryOpen',
          { count: countLabel },
        );
      }
    }

    const showForm = !isLockedByOther && (!poll || (poll.status === 'closed' && pollComposerOpen));
    if (pollActiveEl) pollActiveEl.hidden = !poll || showForm;
    if (pollFormEl) pollFormEl.hidden = !showForm;
    if (pollCancelEl) pollCancelEl.hidden = !(poll && poll.status === 'closed' && showForm);
    refreshPollFormLabels();

    if (!poll || showForm) {
      if (!poll) clearPollOptions();
      return poll;
    }

    const selfId = getSelfId?.() ?? null;
    const selfVote =
      selfId && poll.votesByPlayer && Number.isInteger(poll.votesByPlayer[selfId])
        ? poll.votesByPlayer[selfId]
        : -1;
    const isClosed = poll.status === 'closed';

    if (pollQuestionEl) pollQuestionEl.textContent = poll.question;
    if (pollStatusBadgeEl) {
      pollStatusBadgeEl.textContent = translate(
        isClosed ? 'meeting.pollStatusClosed' : 'meeting.pollStatusOpen',
      );
      if (pollStatusBadgeEl.dataset) pollStatusBadgeEl.dataset.status = poll.status;
    }
    if (pollMetaEl) {
      const parts = [formatPollVotes(poll.totalVotes)];
      if (poll.createdByName) {
        parts.push(translate('meeting.pollCreatedBy', { name: poll.createdByName }));
      }
      pollMetaEl.textContent = parts.join(' · ');
    }
    if (pollCloseEl) {
      pollCloseEl.hidden = isClosed || isLockedByOther;
      pollCloseEl.disabled = isLockedByOther;
    }
    if (pollNewEl) {
      pollNewEl.hidden = !isClosed || isLockedByOther;
      pollNewEl.disabled = isLockedByOther;
    }
    if (pollClearEl) {
      pollClearEl.hidden = isLockedByOther;
      pollClearEl.disabled = isLockedByOther;
    }

    if (pollOptionsEl) {
      const doc =
        pollOptionsEl.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
      if (doc && typeof doc.createElement === 'function') {
        const nodes = poll.options.map((opt, index) => {
          const pct = poll.totalVotes > 0 ? Math.round((opt.votes / poll.totalVotes) * 100) : 0;
          const btn = doc.createElement('button');
          btn.type = 'button';
          btn.className = 'meeting-poll-option-btn target-min reflow-btn';
          btn.disabled = isClosed;
          btn.setAttribute('aria-pressed', String(selfVote === index));
          if (btn.dataset) btn.dataset.optionIndex = String(index);

          const fill = doc.createElement('span');
          fill.className = 'meeting-poll-option-fill';
          fill.setAttribute('aria-hidden', 'true');
          if (fill.style) fill.style.width = `${pct}%`;

          const label = doc.createElement('span');
          label.className = 'meeting-poll-option-label';
          label.textContent = opt.label;

          const tally = doc.createElement('span');
          tally.className = 'meeting-poll-option-tally';
          tally.textContent = `${opt.votes} (${pct}%)`;

          btn.appendChild?.(fill);
          btn.appendChild?.(label);
          btn.appendChild?.(tally);
          btn.addEventListener?.('click', () => {
            if (!isClosed) {
              onVoteOption?.(zone.id, index, poll.id);
            }
          });
          return btn;
        });
        if (typeof pollOptionsEl.replaceChildren === 'function') {
          pollOptionsEl.replaceChildren(...nodes);
        } else {
          clearPollOptions();
          for (const node of nodes) {
            pollOptionsEl.appendChild?.(node);
          }
        }
      }
    }
    return poll;
  }

  function clearSlideBullets() {
    if (!slideBulletsEl) return;
    if (typeof slideBulletsEl.replaceChildren === 'function') {
      slideBulletsEl.replaceChildren();
    } else if (Array.isArray(slideBulletsEl.children)) {
      slideBulletsEl.children.length = 0;
    } else {
      slideBulletsEl.textContent = '';
    }
  }

  function renderSlideBullets(bullets) {
    if (!slideBulletsEl) return;
    const items = Array.isArray(bullets)
      ? bullets.map((line) => String(line ?? '').trim()).filter(Boolean)
      : [];
    const doc = slideBulletsEl.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
    if (doc && typeof doc.createElement === 'function') {
      const nodes = items.map((line) => {
        const li = doc.createElement('li');
        li.textContent = line;
        return li;
      });
      if (typeof slideBulletsEl.replaceChildren === 'function') {
        slideBulletsEl.replaceChildren(...nodes);
      } else {
        clearSlideBullets();
        for (const node of nodes) {
          slideBulletsEl.appendChild?.(node);
        }
      }
      return;
    }
    slideBulletsEl.textContent = items.join('\n');
  }

  function renderSlidePresenter(zone) {
    if (!zone) {
      if (slidePresenterBadgeEl) {
        slidePresenterBadgeEl.hidden = true;
        slidePresenterBadgeEl.textContent = '';
        if (slidePresenterBadgeEl.dataset) delete slidePresenterBadgeEl.dataset.state;
      }
      if (slideLockToggleEl) {
        slideLockToggleEl.hidden = true;
        slideLockToggleEl.disabled = false;
        slideLockToggleEl.setAttribute('aria-pressed', 'false');
      }
      if (slidePrevEl) slidePrevEl.disabled = false;
      if (slideNextEl) slideNextEl.disabled = false;
      return;
    }
    const { lock, isSelfPresenter, isLockedByOther, canHostUnlock } = getPresenterLockState(zone);
    if (slidePresenterBadgeEl) {
      if (isSelfPresenter) {
        slidePresenterBadgeEl.hidden = false;
        slidePresenterBadgeEl.textContent = translate('meeting.presenterSelf');
        if (slidePresenterBadgeEl.dataset) slidePresenterBadgeEl.dataset.state = 'self';
      } else if (isLockedByOther) {
        slidePresenterBadgeEl.hidden = false;
        slidePresenterBadgeEl.textContent = translate('meeting.presenterLockedBy', {
          name: lock.presenterName || '',
        });
        if (slidePresenterBadgeEl.dataset) slidePresenterBadgeEl.dataset.state = 'other';
      } else {
        slidePresenterBadgeEl.hidden = true;
        slidePresenterBadgeEl.textContent = '';
        if (slidePresenterBadgeEl.dataset) delete slidePresenterBadgeEl.dataset.state;
      }
    }
    if (slideLockToggleEl) {
      if (isLockedByOther && !canHostUnlock) {
        slideLockToggleEl.hidden = true;
        slideLockToggleEl.disabled = true;
        slideLockToggleEl.setAttribute('aria-pressed', 'false');
      } else {
        const canRelease = isSelfPresenter || canHostUnlock;
        const label = canRelease
          ? translate('meeting.releasePresenter')
          : translate('meeting.claimPresenter');
        slideLockToggleEl.hidden = false;
        slideLockToggleEl.disabled = false;
        slideLockToggleEl.textContent = label;
        slideLockToggleEl.setAttribute('aria-pressed', String(canRelease));
        slideLockToggleEl.setAttribute('aria-label', label);
      }
    }
    if (slidePrevEl) slidePrevEl.disabled = isLockedByOther;
    if (slideNextEl) slideNextEl.disabled = isLockedByOther;
  }

  function renderSlide(zone, slideOverride = null) {
    if (!slideReaderEl) return null;
    if (!zone) {
      slideReaderEl.hidden = true;
      if (slideReaderEl.dataset) delete slideReaderEl.dataset.spotId;
      setSlideExpanded(false);
      if (slideCounterEl) slideCounterEl.textContent = '';
      if (slideSummaryTitleEl) slideSummaryTitleEl.textContent = '';
      if (slideTitleEl) slideTitleEl.textContent = '';
      if (slideSubtitleEl) {
        slideSubtitleEl.textContent = '';
        slideSubtitleEl.hidden = true;
      }
      clearSlideBullets();
      if (slideFooterEl) slideFooterEl.textContent = '';
      renderSlidePresenter(null);
      return null;
    }
    const slide = slideOverride ?? getSlide?.(zone.id) ?? null;
    if (!slide) {
      slideReaderEl.hidden = true;
      if (slideReaderEl.dataset) delete slideReaderEl.dataset.spotId;
      renderSlidePresenter(null);
      return null;
    }
    slideReaderEl.hidden = false;
    if (slideReaderEl.dataset) {
      slideReaderEl.dataset.spotId = slide.spotId || zone.id;
    }
    const fallbackCounter =
      Number.isInteger(slide.index) && Number.isInteger(slide.total)
        ? `${slide.index + 1} / ${slide.total}`
        : '';
    const counterText = slide.footer || fallbackCounter;
    if (slideCounterEl) slideCounterEl.textContent = counterText;
    if (slideSummaryTitleEl) slideSummaryTitleEl.textContent = slide.title || '';
    if (slideTitleEl) slideTitleEl.textContent = slide.title || '';
    if (slideSubtitleEl) {
      slideSubtitleEl.textContent = slide.subtitle || '';
      slideSubtitleEl.hidden = !slide.subtitle;
    }
    renderSlideBullets(slide.bullets);
    if (slideFooterEl) slideFooterEl.textContent = counterText;
    renderSlidePresenter(zone);
    return slide;
  }

  function render(zone, spotlightZone = null) {
    hasRendered = true;
    const zoneName = zone ? localize(zone).name : '';
    const spotlightName = !zone && spotlightZone ? localize(spotlightZone).name : '';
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
    if (spotlightBadgeEl) {
      spotlightBadgeEl.hidden = !(!zone && spotlightZone);
      if (!zone && spotlightZone) {
        spotlightBadgeEl.dataset.zoneId = spotlightZone.id;
      } else {
        delete spotlightBadgeEl.dataset.zoneId;
      }
    }
    if (spotlightLabelEl) {
      spotlightLabelEl.textContent =
        !zone && spotlightZone
          ? translate('voice.spotlightZoneBadge', { name: spotlightName })
          : '';
    }
    if (voiceRangeHintEl) {
      voiceRangeHintEl.textContent = zone
        ? translate('voice.rangeHintPrivate', { name: zoneName })
        : spotlightZone
          ? translate('voice.rangeHintSpotlight', { name: spotlightName })
          : translate('voice.rangeHint', {
              full: FULL_VOLUME_METRES,
              silent: SILENT_METRES,
            });
    }
    renderSlide(zone);
    if (zone) {
      const activePoll = getPoll?.(zone.id) ?? null;
      if (activePoll?.status === 'open') {
        setPollExpanded(true);
      }
    }
    renderTimer(zone);
    renderPoll(zone);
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

  function syncSlide(spotId = activeZone?.id, slideOverride = null) {
    if (!activeZone) return null;
    if (spotId && spotId !== activeZone.id) return null;
    return renderSlide(activeZone, slideOverride);
  }

  function syncPresenter(spotId = activeZone?.id) {
    if (!activeZone) return false;
    if (spotId && spotId !== activeZone.id) return false;
    renderSlidePresenter(activeZone);
    const { isLockedByOther } = getPresenterLockState(activeZone);
    syncTimerPresetButtons(isLockedByOther);
    syncTimerCustomInputDisabled(isLockedByOther);
    if (timerExpanded) {
      const timer = getTimer?.(activeZone.id) ?? createIdleMeetingTimer();
      syncTimerActionButtons(
        timer,
        computeMeetingTimerRemainingMs(timer, nowFn()),
        isLockedByOther,
      );
    }
    renderPoll(activeZone);
    return true;
  }

  function syncPoll(spotId = activeZone?.id, { autoExpand = false } = {}) {
    if (!activeZone) return null;
    if (spotId && spotId !== activeZone.id) return null;
    const poll = getPoll?.(activeZone.id) ?? null;
    if (autoExpand && poll?.status === 'open') {
      setPollExpanded(true);
    }
    return renderPoll(activeZone);
  }

  function syncTimer(spotId = activeZone?.id) {
    if (!activeZone) return null;
    if (spotId && spotId !== activeZone.id) return null;
    selectedDurationDirty = false;
    return renderTimer(activeZone);
  }

  function toggleSlideExpanded() {
    setSlideExpanded(!slideExpanded);
    return slideExpanded;
  }

  function toggleTimerExpanded() {
    setTimerExpanded(!timerExpanded);
    return timerExpanded;
  }

  function togglePollExpanded() {
    setPollExpanded(!pollExpanded);
    return pollExpanded;
  }

  function setPollComposerOpen(open) {
    pollComposerOpen = Boolean(open);
    if (activeZone) renderPoll(activeZone);
    return pollComposerOpen;
  }

  function refreshLocale() {
    resetTimerRenderCache();
    render(activeZone, activeSpotlightZone);
  }

  function reset() {
    const hadSpotlight = Boolean(activeSpotlightZone || spotlightBadgeEl || spotlightLabelEl);
    stopTimerTick();
    resetTimerRenderCache();
    timerCompletedKeys.clear();
    selectedDurationDirty = false;
    pollComposerOpen = false;
    activeZone = null;
    activeSpotlightZone = null;
    render(null, null);
    announcer?.resetKey?.('private-zone');
    if (hadSpotlight) {
      announcer?.resetKey?.('spotlight-zone');
    }
    if (slideReaderEl) {
      announcer?.resetKey?.(MEETING_SLIDE_ANNOUNCE_KEY);
      announcer?.resetKey?.(MEETING_PRESENTER_ANNOUNCE_KEY);
      announcer?.resetKey?.(MEETING_POLL_ANNOUNCE_KEY);
      announcer?.resetKey?.(MEETING_TIMER_ANNOUNCE_KEY);
    }
  }

  function bindMeetingElements(elements = {}) {
    if (elements.slideReaderEl !== undefined) slideReaderEl = elements.slideReaderEl;
    if (elements.slideToggleEl !== undefined) slideToggleEl = elements.slideToggleEl;
    if (elements.slideBodyEl !== undefined) slideBodyEl = elements.slideBodyEl;
    if (elements.slideCounterEl !== undefined) slideCounterEl = elements.slideCounterEl;
    if (elements.slideSummaryTitleEl !== undefined) {
      slideSummaryTitleEl = elements.slideSummaryTitleEl;
    }
    if (elements.slideTitleEl !== undefined) slideTitleEl = elements.slideTitleEl;
    if (elements.slideSubtitleEl !== undefined) slideSubtitleEl = elements.slideSubtitleEl;
    if (elements.slideBulletsEl !== undefined) slideBulletsEl = elements.slideBulletsEl;
    if (elements.slideFooterEl !== undefined) slideFooterEl = elements.slideFooterEl;
    if (elements.slidePresenterBadgeEl !== undefined) {
      slidePresenterBadgeEl = elements.slidePresenterBadgeEl;
    }
    if (elements.slideLockToggleEl !== undefined) slideLockToggleEl = elements.slideLockToggleEl;
    if (elements.slidePrevEl !== undefined) slidePrevEl = elements.slidePrevEl;
    if (elements.slideNextEl !== undefined) slideNextEl = elements.slideNextEl;
    if (elements.timerToggleEl !== undefined) timerToggleEl = elements.timerToggleEl;
    if (elements.timerBodyEl !== undefined) timerBodyEl = elements.timerBodyEl;
    if (elements.timerDisplayEl !== undefined) timerDisplayEl = elements.timerDisplayEl;
    if (elements.timerStatusEl !== undefined) timerStatusEl = elements.timerStatusEl;
    if (elements.timerStartEl !== undefined) timerStartEl = elements.timerStartEl;
    if (elements.timerPauseEl !== undefined) timerPauseEl = elements.timerPauseEl;
    if (elements.timerResetEl !== undefined) timerResetEl = elements.timerResetEl;
    if (elements.timerCustomMinEl !== undefined) timerCustomMinEl = elements.timerCustomMinEl;
    if (elements.timerCustomSecEl !== undefined) timerCustomSecEl = elements.timerCustomSecEl;
    if (elements.timerPresetEls !== undefined) timerPresetEls = elements.timerPresetEls;
    if (elements.pollToggleEl !== undefined) pollToggleEl = elements.pollToggleEl;
    if (elements.pollBodyEl !== undefined) pollBodyEl = elements.pollBodyEl;
    if (elements.pollSummaryEl !== undefined) pollSummaryEl = elements.pollSummaryEl;
    if (elements.pollActiveEl !== undefined) pollActiveEl = elements.pollActiveEl;
    if (elements.pollQuestionEl !== undefined) pollQuestionEl = elements.pollQuestionEl;
    if (elements.pollStatusBadgeEl !== undefined) pollStatusBadgeEl = elements.pollStatusBadgeEl;
    if (elements.pollMetaEl !== undefined) pollMetaEl = elements.pollMetaEl;
    if (elements.pollOptionsEl !== undefined) pollOptionsEl = elements.pollOptionsEl;
    if (elements.pollCloseEl !== undefined) pollCloseEl = elements.pollCloseEl;
    if (elements.pollClearEl !== undefined) pollClearEl = elements.pollClearEl;
    if (elements.pollNewEl !== undefined) pollNewEl = elements.pollNewEl;
    if (elements.pollFormEl !== undefined) pollFormEl = elements.pollFormEl;
    if (elements.pollOptionRows !== undefined) pollOptionRows = elements.pollOptionRows;
    if (elements.pollCancelEl !== undefined) pollCancelEl = elements.pollCancelEl;
    if (elements.pollErrorEl !== undefined) pollErrorEl = elements.pollErrorEl;
    resetTimerRenderCache();
    setSlideExpanded(slideExpanded);
    setTimerExpanded(timerExpanded);
    setPollExpanded(pollExpanded);
    render(activeZone, activeSpotlightZone);
  }

  setSlideExpanded(false);
  setTimerExpanded(false);
  setPollExpanded(false);

  return {
    getActiveZone: () => activeZone,
    getActiveSpotlightZone: () => activeSpotlightZone,
    bindMeetingElements,
    toggleSlideExpanded,
    toggleTimerExpanded,
    togglePollExpanded,
    setPollComposerOpen,
    selectTimerDuration,
    isSelectedDurationDirty: () => selectedDurationDirty,
    sync,
    syncSlide,
    syncPresenter,
    syncPoll,
    syncTimer,
    refreshLocale,
    reset,
  };
}

export function evaluateMeetingSlideFeedback({
  self,
  spot,
  presenterId = null,
  blockedPeers = null,
  quietMode = false,
}) {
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

export function applyMeetingSlidePacket(
  packet,
  {
    spots: meetingSpots = spots,
    self = null,
    others = null,
    blockedPeers = null,
    quietMode = false,
    world = null,
    playBell = null,
    showToast = null,
    announcer = null,
    onSlideUpdated = null,
    t: translate = t,
  } = {},
) {
  if (!packet || !Number.isInteger(packet.slideIndex)) return false;
  if (typeof packet.spotId !== 'string' || !packet.spotId) return false;
  const spot = meetingSpots.find((s) => s.id === packet.spotId && s.kind === 'meeting');
  if (!spot) return false;
  const slide = world?.setMeetingSlide?.(spot.id, packet.slideIndex);
  if (slide) {
    onSlideUpdated?.(slide, spot);
  }
  const { shouldPlayEffects, shouldShowToast } = evaluateMeetingSlideFeedback({
    self,
    spot,
    presenterId: packet.presenterId,
    blockedPeers,
    quietMode,
  });
  if (shouldPlayEffects) {
    playBell?.();
    world?.celebrate?.('meeting_slide', spot.x, spot.north, spot.floor);
  }
  if (shouldShowToast && slide) {
    const presenter =
      typeof packet.presenterName === 'string' && packet.presenterName.trim()
        ? packet.presenterName.trim()
        : others?.get?.(packet.presenterId)?.name || self?.name || '';
    const toastTitle = translate('toast.meetingTitle');
    const toastDetail = translate('toast.meetingSyncedDetail', {
      presenter,
      current: slide.index + 1,
      total: slide.total,
      title: slide.title,
    });
    if (announcer) {
      showToast?.(toastTitle, toastDetail, { announce: false });
      announcer.announcePolite(formatMeetingSlideAnnouncement(slide, { presenter, t: translate }), {
        dedupeKey: MEETING_SLIDE_ANNOUNCE_KEY,
        forceRepeat: true,
      });
    } else {
      showToast?.(toastTitle, toastDetail);
    }
  }
  return true;
}

export function applyMeetingPresenterPacket(
  packet,
  {
    spots: meetingSpots = spots,
    self = null,
    blockedPeers = null,
    quietMode = false,
    meetingPresenters = null,
    onPresenterUpdated = null,
    announcer = null,
    t: translate = t,
  } = {},
) {
  if (!packet || typeof packet.spotId !== 'string' || !packet.spotId) return false;
  const spot = meetingSpots.find((s) => s.id === packet.spotId && s.kind === 'meeting');
  if (!spot) return false;
  const lock = normalizeMeetingPresenter(packet);
  if (meetingPresenters) {
    if (lock) {
      meetingPresenters.set(spot.id, lock);
    } else {
      meetingPresenters.delete(spot.id);
    }
  }
  onPresenterUpdated?.(lock, spot);
  if (announcer && self) {
    const isNearby =
      Math.hypot(self.x - spot.x, self.north - spot.north) <= spot.radius + 4 &&
      Math.abs(self.floor - spot.floor) <= 2.4;
    if (isNearby) {
      if (lock) {
        const isSelf = lock.presenterId === self.id;
        const isBlocked = Boolean(blockedPeers?.has(lock.presenterId));
        if (!isBlocked && (isSelf || !quietMode)) {
          announcer.announcePolite(
            translate('meeting.presenterClaimedAnnounce', { name: lock.presenterName || '' }),
            { dedupeKey: MEETING_PRESENTER_ANNOUNCE_KEY, forceRepeat: true },
          );
        }
      } else if (!quietMode) {
        announcer.announcePolite(translate('meeting.presenterReleasedAnnounce'), {
          dedupeKey: MEETING_PRESENTER_ANNOUNCE_KEY,
          forceRepeat: true,
        });
      }
    }
  }
  return true;
}

export function applyMeetingPollPacket(
  packet,
  {
    spots: meetingSpots = spots,
    self = null,
    others = null,
    blockedPeers = null,
    quietMode = false,
    meetingPolls = null,
    onPollUpdated = null,
    showToast = null,
    announcer = null,
    t: translate = t,
  } = {},
) {
  if (!packet || typeof packet.spotId !== 'string' || !packet.spotId) return false;
  const action = packet.action;
  if (action !== 'create' && action !== 'vote' && action !== 'close' && action !== 'clear') {
    return false;
  }
  const spot = meetingSpots.find((s) => s.id === packet.spotId && s.kind === 'meeting');
  if (!spot) return false;
  const poll = action === 'clear' ? null : normalizeMeetingPoll(packet.poll);
  if (action !== 'clear' && !poll) return false;
  if (meetingPolls) {
    if (poll) {
      meetingPolls.set(spot.id, poll);
    } else {
      meetingPolls.delete(spot.id);
    }
  }
  onPollUpdated?.(poll, spot, action);
  if (action === 'vote') return true;

  const { shouldShowToast } = evaluateMeetingSlideFeedback({
    self,
    spot,
    presenterId: packet.actorId,
    blockedPeers,
    quietMode,
  });
  if (shouldShowToast) {
    const actorName =
      typeof packet.actorName === 'string' && packet.actorName.trim()
        ? packet.actorName.trim()
        : others?.get?.(packet.actorId)?.name || self?.name || '';
    const detail =
      action === 'create'
        ? translate('meeting.pollCreatedToast', { name: actorName, question: poll.question })
        : action === 'close'
          ? translate('meeting.pollClosedToast', { name: actorName })
          : translate('meeting.pollClearedToast', { name: actorName });
    const toastTitle = translate('meeting.pollLabel');
    if (announcer) {
      showToast?.(toastTitle, detail, { announce: false });
      announcer.announcePolite(detail, {
        dedupeKey: MEETING_POLL_ANNOUNCE_KEY,
        forceRepeat: true,
      });
    } else {
      showToast?.(toastTitle, detail);
    }
  }
  return true;
}

export function applyMeetingTimerPacket(
  packet,
  {
    spots: meetingSpots = spots,
    self = null,
    others = null,
    blockedPeers = null,
    quietMode = false,
    meetingTimers = null,
    onTimerUpdated = null,
    showToast = null,
    announcer = null,
    nowFn = () => Date.now(),
    t: translate = t,
  } = {},
) {
  if (!packet || typeof packet.spotId !== 'string' || !packet.spotId) return false;
  const action = packet.action;
  if (action !== 'start' && action !== 'pause' && action !== 'reset') return false;
  const spot = meetingSpots.find((s) => s.id === packet.spotId && s.kind === 'meeting');
  if (!spot) return false;
  if (!packet.timer || typeof packet.timer !== 'object') return false;

  const localNow = nowFn();
  const normalized = normalizeMeetingTimer(packet.timer, {
    serverNow: packet.serverNow,
    localNow,
  });
  meetingTimers?.set(spot.id, normalized);
  onTimerUpdated?.(normalized, spot, action);

  const { shouldShowToast } = evaluateMeetingSlideFeedback({
    self,
    spot,
    presenterId: packet.actorId,
    blockedPeers,
    quietMode,
  });
  if (shouldShowToast) {
    const actorName =
      typeof packet.actorName === 'string' && packet.actorName.trim()
        ? packet.actorName.trim()
        : others?.get?.(packet.actorId)?.name || self?.name || '';
    const clock = formatMeetingTimerClock(computeMeetingTimerRemainingMs(normalized, localNow));
    const detail =
      action === 'start'
        ? translate('meeting.timerStartedToast', { name: actorName, clock })
        : action === 'pause'
          ? translate('meeting.timerPausedToast', { name: actorName, clock })
          : translate('meeting.timerResetToast', { name: actorName });
    const toastTitle = translate('meeting.timerLabel');
    if (announcer) {
      showToast?.(toastTitle, detail, { announce: false });
      announcer.announcePolite(detail, {
        dedupeKey: MEETING_TIMER_ANNOUNCE_KEY,
        forceRepeat: true,
      });
    } else {
      showToast?.(toastTitle, detail);
    }
  }
  return true;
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
  if (meetingSlideBody && !meetingSlideBody.hidden && meetingSlideBody.contains?.(target)) {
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

export function bindVisitorControlHandlers(
  controls,
  {
    getPeerId,
    others,
    blockedPeers,
    getVoice,
    isFollowing,
    locateVisitor,
    toggleFollowVisitor,
    requestTeleport,
    startDirectMessage,
    requestRing,
    syncVisitorMute,
    setPeerBlocked,
    syncVisitorVolume,
    onBeforeJump,
    onAfterMessage,
  },
) {
  controls.locateBtn.addEventListener('click', () => {
    const id = getPeerId();
    if (id) locateVisitor(id);
  });
  controls.followBtn.addEventListener('click', () => {
    const id = getPeerId();
    if (!id) return;
    const live = others.get(id);
    if (
      !isFollowing?.(id) &&
      (!live || !projectVisitorAvailability(live, { blockedPeers }).canFollow)
    ) {
      return;
    }
    toggleFollowVisitor(id);
  });
  controls.jumpBtn.addEventListener('click', () => {
    const id = getPeerId();
    if (!id) return;
    const live = others.get(id);
    if (!live || !projectVisitorAvailability(live, { blockedPeers }).canJump) return;
    onBeforeJump?.(id);
    requestTeleport({ targetType: 'player', playerId: id });
  });
  controls.messageBtn.addEventListener('click', () => {
    const id = getPeerId();
    if (!id) return;
    startDirectMessage(id);
    onAfterMessage?.(id);
  });
  controls.ringBtn.addEventListener('click', () => {
    const id = getPeerId();
    if (id) requestRing(id);
  });
  controls.muteButton.addEventListener('click', () => {
    const id = getPeerId();
    if (!id) return;
    getVoice()?.togglePeerMuted?.(id);
    syncVisitorMute(id);
  });
  controls.blockButton.addEventListener('click', () => {
    const id = getPeerId();
    if (!id) return;
    setPeerBlocked(id, !blockedPeers.has(id));
  });
  controls.volumeSlider.addEventListener('input', () => {
    const id = getPeerId();
    if (!id) return;
    const percent = Math.max(
      0,
      Math.min(200, Math.round(Number(controls.volumeSlider.value) || 0)),
    );
    const activeVoice = getVoice();
    activeVoice?.setPeerVolume?.(id, percent / 100);
    if (percent > 0 && activeVoice?.isPeerMuted?.(id)) {
      activeVoice.setPeerMuted(id, false);
      syncVisitorMute(id);
    } else {
      syncVisitorVolume(id);
    }
  });
  controls.volumeReset.addEventListener('click', () => {
    const id = getPeerId();
    if (!id) return;
    const activeVoice = getVoice();
    activeVoice?.setPeerVolume?.(id, 1);
    if (activeVoice?.isPeerMuted?.(id)) {
      activeVoice.setPeerMuted(id, false);
      syncVisitorMute(id);
    } else {
      syncVisitorVolume(id);
    }
  });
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
  const hudRoomPopoverTitle = get('hud-room-popover-title');
  const hudRoomCustomForm = get('hud-room-custom-form');
  const hudRoomSlugInput = get('hud-room-slug-input');
  const roomPresenceTabVisitors = get('room-presence-tab-visitors');
  const roomPresenceTabRooms = get('room-presence-tab-rooms');
  const roomPresencePanelVisitors = get('room-presence-panel-visitors');
  const roomPresencePanelRooms = get('room-presence-panel-rooms');

  const roster = get('roster');
  const rosterSearchInput = get('roster-search');
  const rosterSearchClear = get('roster-search-clear');
  const rosterEmpty = get('roster-empty');
  const rosterSoloEmpty = get('roster-solo-empty');
  const rosterSoloInvite = get('roster-solo-invite');
  const rosterSoloMap = get('roster-solo-map');
  const presenceCard = get('presence-menu') ?? roster.closest('details');
  const presenceSummary = presenceCard?.querySelector('summary') ?? null;
  const hudInviteButton = get('hud-invite-btn');
  const soloWelcomeBanner = get('solo-welcome-banner');
  const soloWelcomeInvite = get('solo-welcome-invite');
  const soloWelcomeMap = get('solo-welcome-map');
  const soloWelcomeDismiss = get('solo-welcome-dismiss');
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
  const pendingOnboardingSteps = new Set();
  const presence = get('presence-count');
  const presenceLabel = get('presence-label');
  const presenceDot = get('presence-dot');
  const presenceStatusPill = get('presence-status-pill');
  const presenceHandBadge = get('presence-hand-badge');
  const presenceHandCount = get('presence-hand-count');
  const presenceHandSr = get('presence-hand-sr');
  const presenceStatusSr = get('presence-status-sr');
  const statusPicker = get('status-picker');
  const statusPickerButtons = statusPicker
    ? Array.from(statusPicker.querySelectorAll('[data-status]'))
    : [];
  const customStatusEmoji = get('custom-status-emoji');
  const customStatusInput = get('custom-status-input');
  const customStatusClear = get('custom-status-clear');
  const customStatusPresets = get('custom-status-presets');
  const customStatusPresetButtons = customStatusPresets
    ? Array.from(customStatusPresets.querySelectorAll('[data-preset-id]'))
    : [];
  const customStatusPresetById = new Map(
    CUSTOM_STATUS_PRESETS.map((preset) => [preset.id, preset]),
  );
  const hudStack = get('hud-stack');
  const hudStackScrollObserver = observeScrollableFocusability(hudStack);
  const cleanupHudStackScrollObserver = () => {
    hudStackScrollObserver.disconnect();
    window.removeEventListener('pagehide', cleanupHudStackScrollObserver);
  };
  window.addEventListener('pagehide', cleanupHudStackScrollObserver);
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
  const chatTargetBar = get('chat-target');
  const chatTargetLabel = get('chat-target-label');
  const chatTargetClear = get('chat-target-clear');
  const chatScopeBar = get('chat-scope');
  const chatScopePills = get('chat-scope-pills');
  const chatScopeStatus = get('chat-scope-status');
  const chatScopeStatusText = get('chat-scope-status-text');
  const chatScopeStatusSr = get('chat-scope-status-sr');
  const chatScopeRoomBtn = get('chat-scope-room');
  const chatScopeNearbyBtn = get('chat-scope-nearby');
  const chatForm = get('chat-form');
  const chatInput = get('chat-input');
  const chatMentionPopover = get('chat-mention-popover');
  const chatEmojiToggle = get('chat-emoji-toggle');
  const chatEmojiPopover = get('chat-emoji-popover');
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
  });
  const chatToggle = get('chat-toggle');
  const chatAlertToggle = get('chat-alert-toggle');
  const chatUnread = get('chat-unread');
  const emoteBar = get('emote-bar');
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
  const micStatus = get('mic-status');
  const micRecovery = get('mic-recovery');
  const micRecoveryTitle = get('mic-recovery-title');
  const micRecoverySteps = get('mic-recovery-steps');
  const micRetryButton = get('mic-retry');
  const micDismissButton = get('mic-dismiss');
  const audioButton = get('audio-toggle');
  const audioLabel = get('audio-label');
  let settingsAudioButton = null;
  let settingsAudioLabel = null;
  const voiceButton = get('voice-toggle');
  const voiceLabel = get('voice-label');
  const voiceRangeHint = get('voice-range-hint');
  const privateZoneBadge = get('private-zone-badge');
  const privateZoneLabel = get('private-zone-label');
  const spotlightZoneBadge = get('spotlight-zone-badge');
  const spotlightZoneLabel = get('spotlight-zone-label');
  const activeSpeakerPill = get('active-speaker-pill');
  let meetingSlideReader = null;
  let meetingSlideToggle = null;
  let meetingSlideBody = null;
  let meetingSlideCounter = null;
  let meetingSlideSummaryTitle = null;
  let meetingSlideTitle = null;
  let meetingSlideSubtitle = null;
  let meetingSlideBullets = null;
  let meetingSlideFooter = null;
  let meetingSlidePrev = null;
  let meetingSlideNext = null;
  let meetingSlidePresenterBadge = null;
  let meetingSlideLockToggle = null;
  let meetingTimerToggle = null;
  let meetingTimerBody = null;
  let meetingTimerDisplay = null;
  let meetingTimerStatus = null;
  let meetingTimerStart = null;
  let meetingTimerPause = null;
  let meetingTimerReset = null;
  let meetingTimerCustomMin = null;
  let meetingTimerCustomSec = null;
  let meetingTimerPresetEls = [];
  let meetingPollToggle = null;
  let meetingPollBody = null;
  let meetingPollSummary = null;
  let meetingPollActive = null;
  let meetingPollQuestion = null;
  let meetingPollStatusBadge = null;
  let meetingPollMeta = null;
  let meetingPollOptions = null;
  let meetingPollClose = null;
  let meetingPollClear = null;
  let meetingPollNew = null;
  let meetingPollForm = null;
  let meetingPollQuestionInput = null;
  let meetingPollOptionRows = [];
  let meetingPollAddOption = null;
  let meetingPollCancel = null;
  let meetingPollError = null;
  let settingsQuietButton = null;
  let settingsQuietLabel = null;
  const quietRosterHint = get('quiet-roster-hint');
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

  const connectionBanner = get('connection-banner');
  const connectionMessage = get('connection-message');
  const connectionActions = get('connection-actions');
  const retryConnectButton = get('retry-connect');
  const returnArrivalButton = get('return-arrival');
  const connectionQuality = get('connection-quality');
  const connectionQualityTier = get('connection-quality-tier');
  const connectionQualityRtt = get('connection-quality-rtt');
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

  const meetingPresenters = new Map();
  const meetingPolls = new Map();
  const meetingTimers = new Map();

  function getMeetingPresenter(spotId) {
    return spotId ? (meetingPresenters.get(spotId) ?? null) : null;
  }

  function getMeetingPoll(spotId) {
    return spotId ? (meetingPolls.get(spotId) ?? null) : null;
  }

  function getMeetingTimer(spotId) {
    return spotId
      ? (meetingTimers.get(spotId) ?? createIdleMeetingTimer())
      : createIdleMeetingTimer();
  }

  function isMeetingSlideLockedByOther(spotId) {
    const lock = getMeetingPresenter(spotId);
    return Boolean(lock && (!self || lock.presenterId !== self.id));
  }

  function hydrateMeetingPresenters(rawPresenters) {
    meetingPresenters.clear();
    if (!rawPresenters || typeof rawPresenters !== 'object') return;
    for (const [spotId, entry] of Object.entries(rawPresenters)) {
      const normalized = normalizeMeetingPresenter(entry);
      if (normalized) {
        meetingPresenters.set(spotId, normalized);
      }
    }
  }

  function hydrateMeetingPolls(rawPolls) {
    meetingPolls.clear();
    if (!rawPolls || typeof rawPolls !== 'object') return;
    for (const [spotId, entry] of Object.entries(rawPolls)) {
      const normalized = normalizeMeetingPoll(entry);
      if (normalized) {
        meetingPolls.set(spotId, normalized);
      }
    }
  }

  function hydrateMeetingTimers(rawTimers, serverNow = null) {
    meetingTimers.clear();
    if (!rawTimers || typeof rawTimers !== 'object') return;
    const localNow = Date.now();
    for (const [spotId, entry] of Object.entries(rawTimers)) {
      meetingTimers.set(spotId, normalizeMeetingTimer(entry, { serverNow, localNow }));
    }
  }

  const privateZoneHud = createPrivateZoneHudController({
    badgeEl: privateZoneBadge,
    labelEl: privateZoneLabel,
    spotlightBadgeEl: spotlightZoneBadge,
    spotlightLabelEl: spotlightZoneLabel,
    voiceRangeHintEl: voiceRangeHint,
    slideReaderEl: meetingSlideReader,
    slideToggleEl: meetingSlideToggle,
    slideBodyEl: meetingSlideBody,
    slideCounterEl: meetingSlideCounter,
    slideSummaryTitleEl: meetingSlideSummaryTitle,
    slideTitleEl: meetingSlideTitle,
    slideSubtitleEl: meetingSlideSubtitle,
    slideBulletsEl: meetingSlideBullets,
    slideFooterEl: meetingSlideFooter,
    slidePresenterBadgeEl: meetingSlidePresenterBadge,
    slideLockToggleEl: meetingSlideLockToggle,
    slidePrevEl: meetingSlidePrev,
    slideNextEl: meetingSlideNext,
    timerToggleEl: meetingTimerToggle,
    timerBodyEl: meetingTimerBody,
    timerDisplayEl: meetingTimerDisplay,
    timerStatusEl: meetingTimerStatus,
    timerStartEl: meetingTimerStart,
    timerPauseEl: meetingTimerPause,
    timerResetEl: meetingTimerReset,
    timerCustomMinEl: meetingTimerCustomMin,
    timerCustomSecEl: meetingTimerCustomSec,
    timerPresetEls: meetingTimerPresetEls,
    pollToggleEl: meetingPollToggle,
    pollBodyEl: meetingPollBody,
    pollSummaryEl: meetingPollSummary,
    pollActiveEl: meetingPollActive,
    pollQuestionEl: meetingPollQuestion,
    pollStatusBadgeEl: meetingPollStatusBadge,
    pollMetaEl: meetingPollMeta,
    pollOptionsEl: meetingPollOptions,
    pollCloseEl: meetingPollClose,
    pollClearEl: meetingPollClear,
    pollNewEl: meetingPollNew,
    pollFormEl: meetingPollForm,
    pollOptionRows: meetingPollOptionRows,
    pollCancelEl: meetingPollCancel,
    pollErrorEl: meetingPollError,
    getSlide: (spotId) => world?.getMeetingSlide?.(spotId) ?? null,
    getPresenter: getMeetingPresenter,
    getPoll: getMeetingPoll,
    getTimer: getMeetingTimer,
    getSelfId: () => self?.id ?? null,
    getIsRoomHost: () => Boolean(roomSettings.isHost),
    onVoteOption: (spotId, optionIndex, pollId) => {
      triggerMeetingPollAction(spotId, { action: 'vote', optionIndex, pollId });
    },
    onTimerComplete: (zone, timer) => {
      if (quietMode) return;
      if (timer?.updatedById && blockedPeers.has(timer.updatedById)) return;
      playBell();
      const zoneName = localizeSpot(zone).name;
      showToast(t('meeting.timerLabel'), t('meeting.timerFinishedToast'), { announce: false });
      announcer.announcePolite(t('meeting.timerFinishedAnnounce', { zone: zoneName }), {
        dedupeKey: MEETING_TIMER_ANNOUNCE_KEY,
        forceRepeat: true,
      });
    },
    announcer,
    t,
    localizeSpot,
    getZones: () => DEFAULT_PRIVATE_VOICE_ZONES,
    getSpotlightZones: () => DEFAULT_SPOTLIGHT_VOICE_ZONES,
    onZoneChange: (nextZone) => {
      if (nextZone) {
        void ensureMeetingSlideReader();
      }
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
      syncMusicDucking();
    },
    onSpotlightZoneChange: () => {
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
    },
  });
  privateZoneHud.refreshLocale();

  function readCustomTimerDurationMs() {
    const mins = Number.parseInt(meetingTimerCustomMin?.value ?? '0', 10);
    const secs = Number.parseInt(meetingTimerCustomSec?.value ?? '0', 10);
    const safeMins = Number.isFinite(mins) ? Math.max(0, Math.min(60, mins)) : 0;
    const safeSecs = Number.isFinite(secs) ? Math.max(0, Math.min(59, secs)) : 0;
    return (
      clampMeetingTimerDurationMs((safeMins * 60 + safeSecs) * 1000) ??
      MEETING_TIMER_DEFAULT_DURATION_MS
    );
  }

  function syncPollOptionRowVisibility() {
    const visibleCount = meetingPollOptionRows.filter((row) => !row.hidden).length;
    if (meetingPollAddOption) {
      meetingPollAddOption.hidden = visibleCount >= MEETING_POLL_MAX_OPTIONS;
    }
  }

  function clearPollForm() {
    if (meetingPollQuestionInput) meetingPollQuestionInput.value = '';
    meetingPollOptionRows.forEach((row, index) => {
      const input = row.querySelector?.('input');
      if (input) input.value = '';
      row.hidden = index >= MEETING_POLL_MIN_OPTIONS;
    });
    if (meetingPollError) {
      meetingPollError.hidden = true;
      meetingPollError.textContent = '';
    }
    syncPollOptionRowVisibility();
  }

  function wireMeetingSlideReaderListeners() {
    meetingSlideToggle?.addEventListener('click', () => {
      privateZoneHud.toggleSlideExpanded();
    });
    meetingSlidePrev?.addEventListener('click', () => {
      const activeZone = privateZoneHud.getActiveZone();
      if (activeZone) triggerMeetingSlideAction(activeZone.id, 'prev');
    });
    meetingSlideNext?.addEventListener('click', () => {
      const activeZone = privateZoneHud.getActiveZone();
      if (activeZone) triggerMeetingSlideAction(activeZone.id, 'next');
    });
    meetingSlideLockToggle?.addEventListener('click', () => {
      const activeZone = privateZoneHud.getActiveZone();
      if (!activeZone) return;
      const lock = getMeetingPresenter(activeZone.id);
      const isSelfPresenter = Boolean(lock && self && lock.presenterId === self.id);
      const canHostUnlock = Boolean(lock && !isSelfPresenter && roomSettings.isHost);
      if (isSelfPresenter || canHostUnlock) {
        triggerMeetingSlideAction(activeZone.id, 'release');
      } else if (!lock) {
        triggerMeetingSlideAction(activeZone.id, 'claim');
      }
    });
    meetingTimerToggle?.addEventListener('click', () => {
      privateZoneHud.toggleTimerExpanded();
    });
    meetingPollToggle?.addEventListener('click', () => {
      privateZoneHud.togglePollExpanded();
    });

    for (const presetBtn of meetingTimerPresetEls) {
      presetBtn.addEventListener('click', () => {
        const durationMs = Number(presetBtn.dataset?.timerPresetMs);
        const selected = privateZoneHud.selectTimerDuration(durationMs, { userInitiated: true });
        const totalSeconds = Math.round(selected / 1000);
        if (meetingTimerCustomMin) {
          meetingTimerCustomMin.value = String(Math.floor(totalSeconds / 60));
        }
        if (meetingTimerCustomSec) meetingTimerCustomSec.value = String(totalSeconds % 60);
        const activeZone = privateZoneHud.getActiveZone();
        if (activeZone && meetingTimerStart) {
          meetingTimerStart.textContent = t('meeting.timerStart');
        }
      });
    }

    function handleCustomTimerInputChange() {
      const durationMs = readCustomTimerDurationMs();
      privateZoneHud.selectTimerDuration(durationMs, { userInitiated: true });
      if (meetingTimerStart) {
        meetingTimerStart.textContent = t('meeting.timerStart');
      }
    }
    meetingTimerCustomMin?.addEventListener('change', handleCustomTimerInputChange);
    meetingTimerCustomSec?.addEventListener('change', handleCustomTimerInputChange);
    meetingTimerCustomMin?.addEventListener('focus', () => clearInput());
    meetingTimerCustomSec?.addEventListener('focus', () => clearInput());

    meetingTimerStart?.addEventListener('click', () => {
      const activeZone = privateZoneHud.getActiveZone();
      if (!activeZone) return;
      const currentTimer = getMeetingTimer(activeZone.id);
      const isResuming =
        currentTimer.status === 'paused' &&
        computeMeetingTimerRemainingMs(currentTimer) > 0 &&
        !privateZoneHud.isSelectedDurationDirty();
      if (isResuming) {
        triggerMeetingTimerAction(activeZone.id, { action: 'start' });
      } else {
        const durationMs = readCustomTimerDurationMs();
        triggerMeetingTimerAction(activeZone.id, { action: 'start', durationMs });
      }
    });
    meetingTimerPause?.addEventListener('click', () => {
      const activeZone = privateZoneHud.getActiveZone();
      if (activeZone) triggerMeetingTimerAction(activeZone.id, { action: 'pause' });
    });
    meetingTimerReset?.addEventListener('click', () => {
      const activeZone = privateZoneHud.getActiveZone();
      if (!activeZone) return;
      const durationMs = privateZoneHud.isSelectedDurationDirty()
        ? readCustomTimerDurationMs()
        : undefined;
      triggerMeetingTimerAction(
        activeZone.id,
        durationMs !== undefined ? { action: 'reset', durationMs } : { action: 'reset' },
      );
    });

    meetingPollQuestionInput?.addEventListener('focus', () => clearInput());
    for (const row of meetingPollOptionRows) {
      const input = row.querySelector?.('input');
      input?.addEventListener('focus', () => clearInput());
      const removeBtn = row.querySelector?.('button[data-remove-option]');
      removeBtn?.addEventListener('click', () => {
        if (input) input.value = '';
        row.hidden = true;
        syncPollOptionRowVisibility();
      });
    }
    meetingPollAddOption?.addEventListener('click', () => {
      const hiddenRow = meetingPollOptionRows.find((row) => row.hidden);
      if (!hiddenRow) return;
      hiddenRow.hidden = false;
      syncPollOptionRowVisibility();
      hiddenRow.querySelector?.('input')?.focus?.();
    });
    meetingPollCancel?.addEventListener('click', () => {
      clearPollForm();
      privateZoneHud.setPollComposerOpen(false);
    });
    meetingPollNew?.addEventListener('click', () => {
      clearPollForm();
      privateZoneHud.setPollComposerOpen(true);
      meetingPollQuestionInput?.focus?.();
    });
    meetingPollClose?.addEventListener('click', () => {
      const activeZone = privateZoneHud.getActiveZone();
      if (activeZone) triggerMeetingPollAction(activeZone.id, { action: 'close' });
    });
    meetingPollClear?.addEventListener('click', () => {
      const activeZone = privateZoneHud.getActiveZone();
      if (activeZone) {
        clearPollForm();
        triggerMeetingPollAction(activeZone.id, { action: 'clear' });
      }
    });
    meetingPollForm?.addEventListener('submit', (event) => {
      event.preventDefault();
      const activeZone = privateZoneHud.getActiveZone();
      if (!activeZone) return;
      const question = meetingPollQuestionInput?.value ?? '';
      const options = meetingPollOptionRows
        .filter((row) => !row.hidden)
        .map((row) => row.querySelector?.('input')?.value ?? '');
      const validated = validatePollDraft({ question, options });
      if (!validated.ok) {
        const errorText =
          validated.error === 'question_required'
            ? t('meeting.pollErrorQuestion')
            : t('meeting.pollErrorOptions');
        if (meetingPollError) {
          meetingPollError.textContent = errorText;
          meetingPollError.hidden = false;
        }
        announcer.announceAssertive?.(errorText, {
          dedupeKey: MEETING_POLL_ANNOUNCE_KEY,
          forceRepeat: true,
        });
        return;
      }
      if (meetingPollError) {
        meetingPollError.hidden = true;
        meetingPollError.textContent = '';
      }
      triggerMeetingPollAction(activeZone.id, {
        action: 'create',
        question: validated.question,
        options: validated.options,
      });
      clearPollForm();
    });
    syncPollOptionRowVisibility();
  }

  const ensureMeetingSlideReader = createDeferredLoader(
    () =>
      import('./hud-meeting-reader.js').then(({ mountMeetingSlideReader }) => {
        if (!meetingSlideReader) {
          meetingSlideReader = mountMeetingSlideReader(hudStack);
          if (meetingSlideReader && getLocale() !== 'en') {
            applyStaticLocale(meetingSlideReader);
          }
          meetingSlideToggle = get('meeting-slide-toggle');
          meetingSlideBody = get('meeting-slide-body');
          meetingSlideCounter = get('meeting-slide-counter');
          meetingSlideSummaryTitle = get('meeting-slide-summary-title');
          meetingSlideTitle = get('meeting-slide-title');
          meetingSlideSubtitle = get('meeting-slide-subtitle');
          meetingSlideBullets = get('meeting-slide-bullets');
          meetingSlideFooter = get('meeting-slide-footer');
          meetingSlidePrev = get('meeting-slide-prev');
          meetingSlideNext = get('meeting-slide-next');
          meetingSlidePresenterBadge = get('meeting-slide-presenter-badge');
          meetingSlideLockToggle = get('meeting-slide-lock-toggle');
          meetingTimerToggle = get('meeting-timer-toggle');
          meetingTimerBody = get('meeting-timer-body');
          meetingTimerDisplay = get('meeting-timer-display');
          meetingTimerStatus = get('meeting-timer-status');
          meetingTimerStart = get('meeting-timer-start');
          meetingTimerPause = get('meeting-timer-pause');
          meetingTimerReset = get('meeting-timer-reset');
          meetingTimerCustomMin = get('meeting-timer-custom-min');
          meetingTimerCustomSec = get('meeting-timer-custom-sec');
          meetingTimerPresetEls = Array.from(
            meetingTimerBody?.querySelectorAll?.('[data-timer-preset-ms]') ?? [],
          );
          meetingPollToggle = get('meeting-poll-toggle');
          meetingPollBody = get('meeting-poll-body');
          meetingPollSummary = get('meeting-poll-summary');
          meetingPollActive = get('meeting-poll-active');
          meetingPollQuestion = get('meeting-poll-question');
          meetingPollStatusBadge = get('meeting-poll-status-badge');
          meetingPollMeta = get('meeting-poll-meta');
          meetingPollOptions = get('meeting-poll-options');
          meetingPollClose = get('meeting-poll-close');
          meetingPollClear = get('meeting-poll-clear');
          meetingPollNew = get('meeting-poll-new');
          meetingPollForm = get('meeting-poll-form');
          meetingPollQuestionInput = get('meeting-poll-question-input');
          meetingPollOptionRows = Array.from(
            meetingPollForm?.querySelectorAll?.('.meeting-poll-option-row') ?? [],
          );
          meetingPollAddOption = get('meeting-poll-add-option');
          meetingPollCancel = get('meeting-poll-cancel');
          meetingPollError = get('meeting-poll-error');
          privateZoneHud.bindMeetingElements({
            slideReaderEl: meetingSlideReader,
            slideToggleEl: meetingSlideToggle,
            slideBodyEl: meetingSlideBody,
            slideCounterEl: meetingSlideCounter,
            slideSummaryTitleEl: meetingSlideSummaryTitle,
            slideTitleEl: meetingSlideTitle,
            slideSubtitleEl: meetingSlideSubtitle,
            slideBulletsEl: meetingSlideBullets,
            slideFooterEl: meetingSlideFooter,
            slidePresenterBadgeEl: meetingSlidePresenterBadge,
            slideLockToggleEl: meetingSlideLockToggle,
            slidePrevEl: meetingSlidePrev,
            slideNextEl: meetingSlideNext,
            timerToggleEl: meetingTimerToggle,
            timerBodyEl: meetingTimerBody,
            timerDisplayEl: meetingTimerDisplay,
            timerStatusEl: meetingTimerStatus,
            timerStartEl: meetingTimerStart,
            timerPauseEl: meetingTimerPause,
            timerResetEl: meetingTimerReset,
            timerCustomMinEl: meetingTimerCustomMin,
            timerCustomSecEl: meetingTimerCustomSec,
            timerPresetEls: meetingTimerPresetEls,
            pollToggleEl: meetingPollToggle,
            pollBodyEl: meetingPollBody,
            pollSummaryEl: meetingPollSummary,
            pollActiveEl: meetingPollActive,
            pollQuestionEl: meetingPollQuestion,
            pollStatusBadgeEl: meetingPollStatusBadge,
            pollMetaEl: meetingPollMeta,
            pollOptionsEl: meetingPollOptions,
            pollCloseEl: meetingPollClose,
            pollClearEl: meetingPollClear,
            pollNewEl: meetingPollNew,
            pollFormEl: meetingPollForm,
            pollOptionRows: meetingPollOptionRows,
            pollCancelEl: meetingPollCancel,
            pollErrorEl: meetingPollError,
          });
          wireMeetingSlideReaderListeners();
        }
        return meetingSlideReader;
      }),
    {
      fallback: null,
      triggers: () => [privateZoneBadge].filter(Boolean),
      logLabel: 'meeting slide reader',
      onError() {
        if (!self) return;
        showDeferredLoadError({
          showToast,
          title: t('meeting.errorLoadTitle'),
          detail: t('meeting.errorLoadDetail'),
          retryLabel: t('toast.retryAction'),
          retryAriaLabel: t('meeting.retryLoadAria'),
          onRetry: () => {
            if (self && privateZoneHud.getActiveZone()) {
              void ensureMeetingSlideReader();
            }
          },
        });
      },
    },
  );

  const SHORTCUTS_STORAGE_KEY = 'coco:character-shortcuts';
  const keys = new Set();
  const others = new Map();
  const rosterRows = new Map();
  const blockedPeers = new Set();
  let quietMode = false;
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
      roomPresenceTabs?.selectTab?.('visitors');
      overlayManager.open('room-switcher', { opener });
      if (roster) {
        if (!roster.hasAttribute?.('tabindex')) roster.tabIndex = -1;
        roster.focus?.({ preventScroll: true });
      }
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
  });
  const discoveredSpots = new Set();
  const triggeredEvents = new Set();
  const eventCooldowns = new Map();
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
    touchMode: 'joystick',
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
  const backgroundAlerts = createBackgroundAlertController({
    storageKey: AUDIO_STORAGE_KEYS.desktopAlerts,
    readStorage,
    writeStorage,
    getBaseTitle: () => t('doc.title'),
    t,
    onReplayRing: (ring) => showRingToast(ring),
    onLocateVisitor: (id) => locateVisitor(id),
    onOpenChat: () => setChatOpen(true),
  });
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

  let micRecoverySource = null;

  let dirty = false;
  let positionDirty = false;
  let lastMove = 0;
  let lastMessage = -Infinity;
  let lastEmote = -Infinity;
  const chatChannels = createChatChannelStore();
  let lastAnnouncedUnreadCount = 0;
  let chatTarget = null;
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
  let controlsHelp = null;
  let pendingControlsHelpOpen = null;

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
  let lastRosterLocale = null;
  const rosterFilterState = createRosterFilterState();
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

  function updateChatEmptyState() {
    if (!chatEmpty) return;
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
    chatEmpty.hidden = chatLog.childElementCount > 0;
  }

  function clearRenderedChatLines() {
    renderedChatLinesByChannel.room.length = 0;
    renderedChatLinesByChannel.nearby.length = 0;
    renderedChatLinesByChannel.dm.length = 0;
    if (typeof renderedChatLinesById !== 'undefined') {
      renderedChatLinesById.clear();
    }
  }

  function rebuildRenderedChatLines() {
    clearRenderedChatLines();
    for (const child of chatLog.children) {
      const channel = child.dataset?.channel;
      if (channel && channel in renderedChatLinesByChannel) {
        renderedChatLinesByChannel[channel].push(child);
      }
      const messageId = child.dataset?.messageId;
      if (messageId && typeof renderedChatLinesById !== 'undefined') {
        renderedChatLinesById.set(messageId, child);
      }
    }
  }

  function renderChatLogForActiveTab() {
    chatLogDirty = false;
    const query = typeof chatQuery === 'string' ? chatQuery : '';
    const dmPartnerId =
      typeof chatChannels.getActiveDmPartnerId === 'function'
        ? chatChannels.getActiveDmPartnerId()
        : null;
    const entries = chatChannels.getMessages(undefined, {
      query,
      dmPartnerId,
      selfId: self?.id,
    });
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
      if (typeof chatLogLiveRegion !== 'undefined') {
        chatLogLiveRegion.runSilentUpdate(() => {
          chatLog.replaceChildren(frag);
        });
      } else {
        chatLog.replaceChildren(frag);
      }
      rebuildRenderedChatLines();
    }
    if (typeof renderChatDmThreads === 'function') {
      renderChatDmThreads();
    }
    updateChatEmptyState();
    scheduleChatScrollToBottom();
    if (scrolledUpUnreadCount > 0) resetScrolledUpUnread();
    return { count: entries.length, total: entries.length };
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
      return renderChatLogForActiveTab();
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

    const allBtn = document.createElement('button');
    allBtn.type = 'button';
    allBtn.className = 'chat-dm-chip';
    allBtn.dataset.dmPartner = '';
    allBtn.setAttribute('aria-pressed', String(activePartnerId === null));
    const allLabel = document.createElement('span');
    allLabel.className = 'chat-dm-chip-label';
    allLabel.textContent = t('chat.dmThreadAll');
    allBtn.append(allLabel);
    frag.append(allBtn);

    for (const partner of partners) {
      const livePeer = others.get(partner.id);
      const displayName = livePeer?.name || partner.name;
      const isSelected = activePartnerId === partner.id;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chat-dm-chip';
      btn.dataset.dmPartner = partner.id;
      btn.setAttribute('aria-pressed', String(isSelected));
      const label = document.createElement('span');
      label.className = 'chat-dm-chip-label';
      label.textContent = displayName;
      btn.append(label);
      if (partner.unreadCount > 0 && !isSelected) {
        const badge = document.createElement('span');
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
  }

  function selectDmPartnerChip(partnerId) {
    const normalizedId = typeof partnerId === 'string' && partnerId ? partnerId : null;
    if (!normalizedId) {
      if (chatTarget) {
        clearChatTarget({ announce: false });
      }
      chatChannels.setActiveDmPartner(null, { chatOpen: !chatBody.hidden });
      renderChatTarget();
      renderChatDmThreads();
      renderChatLogForActiveTab();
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
        unavailableReason = availability.blocked
          ? 'blocked'
          : availability.quiet
            ? 'quiet'
            : 'unavailable';
        unavailableName = target.name;
      }
    } else {
      unavailableReason = 'offline';
    }

    if (canReply) {
      setChatTarget(target, { announce: false });
    } else {
      if (chatTarget) {
        clearChatTarget({ announce: false });
      }
      chatChannels.setActiveDmPartner(normalizedId, { chatOpen: !chatBody.hidden });
      renderChatTarget();
    }
    renderChatDmThreads();
    renderChatLogForActiveTab();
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
        renderChatDmThreads();
        if (partnerResult?.changed) {
          if (chatBody.hidden) {
            chatLogDirty = true;
          } else {
            renderChatLogForActiveTab();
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
    chatTarget = null;
    const partnerResult = chatChannels.setActiveDmPartner?.(null, {
      chatOpen: !chatBody.hidden,
    });
    if (partnerResult?.changed && chatChannels.getActiveTab() === 'dm') {
      renderChatDmThreads();
      if (chatBody.hidden) {
        chatLogDirty = true;
      } else {
        renderChatLogForActiveTab();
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
      const reason = availability.blocked
        ? 'blocked'
        : availability.quiet
          ? 'quiet'
          : 'unavailable';
      reportUnavailableDm(reason, target.name);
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
    if (typeof renderChatDmThreads === 'function') {
      renderChatDmThreads();
    }
    updateChatEmptyState();
    syncChatTabBadges();
    updateChatJumpLatest();
    renderChatTyping({ announce: false });
  }

  const DEFAULT_ROOM_SETTINGS = {
    unlisted: false,
    locked: false,
    hasPasscode: false,
    isHost: false,
    topic: '',
  };
  let roomSettings = { ...DEFAULT_ROOM_SETTINGS };

  function normalizeRoomSettings(raw) {
    if (!raw || typeof raw !== 'object') return { ...DEFAULT_ROOM_SETTINGS };
    return {
      unlisted: Boolean(raw.unlisted),
      locked: Boolean(raw.locked),
      hasPasscode: Boolean(raw.hasPasscode),
      isHost: Boolean(raw.isHost),
      topic: typeof raw.topic === 'string' ? raw.topic.trim() : '',
    };
  }

  const ensureHudRoomSwitcher = createDeferredLoader(
    () =>
      import('./hud-room-switcher.js').then(({ createHudRoomSwitcherController }) => {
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
          onClosePopover: () => overlayManager.close('room-switcher', { reason: 'programmatic' }),
          onPromoteSocket: promoteRoomSocket,
          onFetchRoomOccupancy: () => void fetchRoomOccupancy(),
          onUpdateRoomSettings: (patch) => {
            if (socket?.readyState === WebSocket.OPEN && patch && typeof patch === 'object') {
              socket.send(JSON.stringify({ type: 'room_settings', ...patch }));
            }
          },
          onShowToast: showToast,
          onAnnounce: (text, dedupeKey) => announcer.announcePolite(text, { dedupeKey }),
          announcer,
          getState: () => ({
            hasSelf: Boolean(self),
            sessionName,
            activeRoomId: getActiveRoomId(),
            roomSummary: getRoomSummary(),
            roomFetchFailed: getRoomFetchFailed(),
            roomSettings,
          }),
        });
        return hudRoomController;
      }),
    {
      fallback: null,
      triggers: () => [hudRoomSummary].filter(Boolean),
      logLabel: 'room switcher',
      onError() {
        if (hudRoomSwitcher?.open) {
          overlayManager.close('room-switcher', { reason: 'programmatic' });
        }
        if (self) {
          showDeferredLoadError({
            showToast,
            title: t('room.errorLoadTitle'),
            detail: t('room.errorLoadDetail'),
            retryLabel: t('toast.retryAction'),
            retryAriaLabel: t('room.retryLoadAria'),
            onRetry: () => {
              if (self) overlayManager.open('room-switcher', { opener: hudRoomSummary });
            },
          });
        }
      },
    },
  );

  hudRoomCustomForm?.addEventListener('submit', (event) => {
    if (hudRoomController) return;
    event.preventDefault();
    void ensureHudRoomSwitcher().then((ctrl) => {
      if (!ctrl) return;
      ctrl.render();
      const raw = hudRoomSlugInput?.value?.trim() ?? '';
      if (raw) ctrl.switchRoom(raw, { clearCustomInput: false });
    });
  });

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
      kbd.textContent = 'B';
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
    if (quietRosterHint) {
      quietRosterHint.hidden = !on;
      quietRosterHint.textContent = t('hud.quietRosterHint');
    }
  }

  function updateDesktopAlertsUI() {
    if (!settingsDesktopAlertsButton) return;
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
    settingsDesktopAlertsButton.disabled = ui.disabled;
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

  function setQuietMode(next, { syncServer = true, notify = true } = {}) {
    const enabled = Boolean(next);
    const changed = quietMode !== enabled;
    quietMode = enabled;
    if (enabled) {
      backgroundAlerts.clearPendingMissedRing();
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
    activeSpeakerHud.sync();
    syncMusicDucking();
    if (self) {
      const row = rosterRows.get(self.id);
      if (row) updateRosterRowVoice(row, self);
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
    applySinglePeerQuietUpdate({
      id,
      enabled,
      self,
      others,
      world,
      rosterRows,
      updateRosterRowVoice,
      districtMap,
      onSelfQuiet: (nextQuiet) => {
        if (self.quietMode === nextQuiet && quietMode === nextQuiet) return;
        setQuietMode(nextQuiet, { syncServer: false, notify: false });
      },
      onPeerQuiet: (peerId, nextQuiet) => {
        wayfinding?.handlePeerQuiet?.(peerId, nextQuiet);
        syncOpenVisitorCard(peerId);
        renderChatScope();
      },
    });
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
      world.clearBubble?.(id);
      wayfinding?.handlePeerBlocked(id);
      clearRemotePeerTyping(id);
      if (chatTarget && chatTarget.id === id) {
        const targetName = peer?.name ?? chatTarget.name;
        clearChatTarget();
        showChatStatus(t('chat.recipientBlocked', { name: targetName }));
      }
    }
    if (peer) syncVisitorMute(id);
    else activeSpeakerHud.sync();
    if (syncServer && socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'block_peer', targetId: id, blocked }));
    }
    if (self) {
      if (changed) refreshVisibleChatReactions();
      updatePresenceHandBadge();
      if (presenceCard?.open) syncRosterGroups();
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

  function hideMicRecovery() {
    const active = document.activeElement;
    if (!micRecovery.hidden && active && micRecovery.contains(active)) {
      if (
        micRecoverySource === 'test' &&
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
    }
    micRecoverySource = null;
    if (!micRecovery.hidden) micRecovery.hidden = true;
  }

  function showMicRecoveryCard(messageKey, message, source, { announce = true } = {}) {
    const guideKey = MIC_RECOVERY_GUIDES[messageKey];
    const steps = t(guideKey);
    setMicStatusText(null, '');
    micRecoveryTitle.textContent = message;
    micRecoverySteps.textContent = steps;
    const hideRetry = messageKey === 'voice.unsupported';
    if (hideRetry && document.activeElement === micRetryButton) {
      micDismissButton.focus({ preventScroll: true });
    }
    micRetryButton.hidden = hideRetry;
    micRecovery.dataset.reason = messageKey.slice('voice.'.length);
    micRecoverySource = source;
    micRecovery.hidden = false;
    if (announce) announcer.announceAssertive(`${message} ${steps}`, { dedupeKey: 'mic-status' });
    syncMicDescribedBy();
  }

  function syncVoiceRangeHalo() {
    world?.setVoiceRangeHalo?.({
      micState,
      photoMode,
      reducedMotion: motion.paused,
      privateZone: privateZoneHud.getActiveZone(),
    });
    syncGroundRing(photoMode ? { hover: null } : undefined);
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
      const count =
        inRangeCount !== undefined
          ? inRangeCount
          : countVisitorsInVoiceRange(self, others, { blockedPeers });
      const privateZone = getActivePrivateZone();
      const spotlightZone = privateZone ? null : getActiveSpotlightZone();
      const message = privateZone
        ? t('voice.micOnPrivateCount', {
            count,
            name: localizeSpot(privateZone).name,
          })
        : spotlightZone
          ? t('voice.micOnSpotlightCount', {
              count,
              name: localizeSpot(spotlightZone).name,
            })
          : t('voice.micOnRangeCount', {
              count,
              full: FULL_VOLUME_METRES,
              silent: SILENT_METRES,
            });
      setMicStatusText('active', message);
      if (announce) announcer.announcePolite(message, { dedupeKey: 'mic-status' });
      syncMicDescribedBy();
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
      const count =
        inRangeCount !== undefined
          ? inRangeCount
          : countVisitorsInVoiceRange(self, others, { blockedPeers });
      const privateZone = getActivePrivateZone();
      const spotlightZone = privateZone ? null : getActiveSpotlightZone();
      const message = privateZone
        ? t(
            coarsePointer.matches
              ? 'voice.pttStandbyTouchPrivateCount'
              : 'voice.pttStandbyPrivateCount',
            {
              count,
              name: localizeSpot(privateZone).name,
            },
          )
        : spotlightZone
          ? t(
              coarsePointer.matches
                ? 'voice.pttStandbyTouchSpotlightCount'
                : 'voice.pttStandbySpotlightCount',
              {
                count,
                name: localizeSpot(spotlightZone).name,
              },
            )
          : t(coarsePointer.matches ? 'voice.pttStandbyTouchCount' : 'voice.pttStandbyCount', {
              count,
              full: FULL_VOLUME_METRES,
              silent: SILENT_METRES,
            });
      setMicStatusText('standby', message);
      if (announce) announcer.announcePolite(message, { dedupeKey: 'mic-status' });
      syncMicDescribedBy();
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
    if (photoShutter) {
      photoShutter.disabled = captureBlocked;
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
    if (photoCopy) {
      photoCopy.disabled = captureBlocked || countdownRunning;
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
        if (wasPending && self) {
          showDeferredLoadError({
            showToast,
            title: t('photo.errorLoadTitle'),
            detail: t('photo.errorLoadDetail'),
            retryLabel: t('toast.retryAction'),
            retryAriaLabel: t('photo.retryLoadAria'),
            onRetry: () => {
              if (self) setPhotoMode(true, failedOptions);
            },
          });
        }
      });
    return true;
  }

  function toggleCameraView() {
    if (!self || !world) return;
    const mode = world.toggleCameraMode();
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
      const filename = formatPhotoFilename(new Date());
      if (mode === 'copy') {
        const result = await copyOrDownloadPhotoBlob(blob, {
          filename,
          downloadBlob: downloadPhotoBlob,
        });
        if (result.method === 'clipboard') {
          showToast(t('photo.copiedTitle'), t('photo.copiedDetail'));
        } else {
          showToast(t('photo.copyFallbackTitle'), t('photo.copyFallbackDetail', { filename }));
        }
        return;
      }
      downloadPhotoBlob(blob, filename);
      showToast(t('photo.savedTitle'), t('photo.savedDetail', { filename }));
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

  function triggerMeetingSlideAction(spotId, action) {
    if (!spotId) return;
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
    privateZoneHud.syncSlide(spotId, slide);
    playBell();
    if (self) {
      world?.celebrate?.('meeting_slide', self.x, self.north, self.floor);
    }
    showToast(t('toast.meetingTitle'), t('toast.meetingDetail', { title: slide.title }), {
      announce: false,
    });
    announcer.announcePolite(formatMeetingSlideAnnouncement(slide, { t }), {
      dedupeKey: MEETING_SLIDE_ANNOUNCE_KEY,
      forceRepeat: true,
    });
  }

  function triggerMeetingPollAction(spotId, payload) {
    if (!spotId || !payload?.action) return;
    if (payload.action !== 'vote' && isMeetingSlideLockedByOther(spotId)) return;
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'meeting_poll', spotId, ...payload }));
    }
  }

  function triggerMeetingTimerAction(spotId, payload) {
    if (!spotId || !payload?.action) return;
    if (isMeetingSlideLockedByOther(spotId)) return;
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'meeting_timer', spotId, ...payload }));
    }
  }

  function showMutedSpeechWarning(mode) {
    if (!self || quietMode || mode !== 'ptt') return;
    const detailKey = coarsePointer.matches
      ? 'voice.mutedSpeakingPttTouchDetail'
      : 'voice.mutedSpeakingPttDetail';
    const shown = showToast(t('voice.mutedSpeakingTitle'), t(detailKey), {
      iconId: 'icon-mic-muted',
      durationMs: 5200,
    });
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
    spotAction.replaceChildren();
    const label = document.createElement('span');
    label.append(...buildLangNodes(action.segments ?? segmentText(action.label)));
    if (characterShortcutsEnabled && !isTouch) {
      const kbd = document.createElement('kbd');
      kbd.textContent = 'E';
      spotAction.append(kbd);
    }
    spotAction.append(label);
    spotAction.hidden = false;

    if (total > 1) {
      spotCycle.replaceChildren();
      const cycleLabel = document.createElement('span');
      cycleLabel.textContent = t('prompt.nextCycle', { index: index + 1, total });
      const cycleIcon = document.createElement('span');
      cycleIcon.setAttribute('aria-hidden', 'true');
      cycleIcon.textContent = '⟳';
      spotCycle.append(cycleLabel, ' ', cycleIcon);
      if (characterShortcutsEnabled && !isTouch) {
        const qKbd = document.createElement('kbd');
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
    label = coarsePointer.matches ? t('hud.micModePttTouch') : t('hud.micModePtt'),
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
    syncTouchPttUI();
    renderMicStatus();
    onboardingChecklist?.setInputMode(coarsePointer.matches);
    onboardingChecklist?.setCompactLayout(isCompactOnboardingViewport());
    if (activeAction) setPrompt(activeAction, activeActionIndex, actionCandidates.length || 1);
  });
  compactOnboardingMedia?.addEventListener?.('change', () => {
    onboardingChecklist?.setCompactLayout(isCompactOnboardingViewport());
  });

  function checkInteractions() {
    if (!self) return;
    const { x, north, floor } = self;

    // 1. If currently riding a Trolley or Cable Car!
    if (riding) {
      manualSelectionOrigin = null;
      setTransitEta('');
      const pose = world.transit.getRiderPose(riding);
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
    const nowMs = performance.now();
    for (const ev of events) {
      if (
        Math.hypot(x - ev.x, north - ev.north) <= ev.radius &&
        Math.abs(floor - ev.floor) <= 2.6
      ) {
        const firstTime = !triggeredEvents.has(ev.id);
        const lastAt = eventCooldowns.get(ev.id) ?? -Infinity;
        if (firstTime) {
          triggeredEvents.add(ev.id);
          saveProgress(discoveredSpots, triggeredEvents);
          districtMap?.syncProgress();
          eventCooldowns.set(ev.id, nowMs);
          world.celebrate(ev.effect, x, north, floor);
          if (ev.notes) playNotes(ev.notes);
          else if (ev.effect === 'station_bell') playBell();
          const locEv = localizeEvent(ev);
          showToast(`${locEv.title} (${triggeredEvents.size}/${events.length})`, locEv.detail);
          break;
        } else if (nowMs - lastAt > 42_000) {
          // Re-visiting any street gently replays its magical visual swirl so every walk stays alive!
          eventCooldowns.set(ev.id, nowMs);
          world.celebrate(ev.effect, x, north, floor);
          break;
        }
      }
    }

    // 3. Collect all in-range Landmark Spots (and trigger first-time discovery for nearest)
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
    if (nearestSpot && !discoveredSpots.has(nearestSpot.id)) {
      discoveredSpots.add(nearestSpot.id);
      saveProgress(discoveredSpots, triggeredEvents);
      districtMap?.syncProgress();
      world.celebrate(nearestSpot.event, x, north, floor);
      if (
        nearestSpot.kind === 'shop' ||
        nearestSpot.kind === 'shrine' ||
        nearestSpot.kind === 'concert'
      )
        playNotes();
      const locSpot = localizeSpot(nearestSpot);
      showToast(`${locSpot.name} (${discoveredSpots.size}/${spots.length})`, locSpot.subtitle);
    }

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
      else if (spot.kind === 'shrine' && candlesLit > 0)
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
      const speech = world.npcs.talk(act.npc, self.x, self.north);
      if (speech.prop === 'guitar' || speech.sound === 'guitar')
        playNotes([293.66, 369.99, 440.0, 587.33], 'guitar', 0.055, 0.9);
      else if (speech.prop === 'violin' || speech.prop === 'trumpet' || speech.prop === 'accordion')
        playNotes([392.0, 493.88, 587.33, 783.99], 'celesta', 0.06, 0.75);
      else playNotes([440.0, 554.37, 659.25], 'celesta', 0.06, 0.45);
      world.celebrate('petal_whirl', act.npc.x, act.npc.north, act.npc.floor);
      showToast(`${speech.name} (${speech.role})`, speech.text);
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
      if (spot.kind === 'supermarket') {
        marketSamples += 1;
        playNotes([523.25, 659.25, 783.99, 1046.5], 'sine', 0.05, 0.5);
        world.celebrate('supermarket_chime', self.x, self.north, self.floor);
        showToast(locSpot.name, t('toast.marketDetail', { count: marketSamples }));
        checkInteractions();
        return;
      }
      if (spot.kind === 'fitness') {
        gymReps += 1;
        const milestone = gymReps % 3 === 0;
        if (milestone) world.celebrate('concert_finale', self.x, self.north, self.floor);
        showToast(
          t('toast.fitnessTitle', { count: gymReps }),
          milestone ? t('toast.fitnessMilestone') : t('toast.fitnessContinue'),
        );
        checkInteractions();
        return;
      }
      if (spot.kind === 'shop' || spot.kind === 'concert') {
        playNotes([293.66, 369.99, 440.0, 587.33, 739.99]);
        world.celebrate('concert_finale', self.x, self.north, self.floor);
        showToast(locSpot.name, t('toast.concertDetail'));
        return;
      }
      if (spot.kind === 'shrine') {
        candlesLit += 1;
        playNotes([261.63, 329.63, 392.0, 523.25]);
        world.celebrate('shrine_lanterns', self.x, self.north, self.floor);
        showToast(locSpot.name, t('toast.shrineDetail', { count: candlesLit }));
        checkInteractions();
        return;
      }
      if (spot.kind === 'cave') {
        playNotes([392.0, 493.88, 587.33, 783.99], 'sine', 0.08, 1.1);
        world.celebrate('crystal_shimmer', self.x, self.north, self.floor);
        showToast(locSpot.name, t('toast.caveDetail'));
        return;
      }
      if (spot.kind === 'station') {
        playBell();
        world.celebrate('station_bell', self.x, self.north, self.floor);
        showToast(locSpot.name, t('toast.stationDetail'));
        return;
      }
      world.celebrate(spot.event, self.x, self.north, self.floor);
      showToast(locSpot.name, locSpot.subtitle);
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
          isPeerBlocked: (id) => blockedPeers.has(id),
          discoveredSpots,
          triggeredEvents,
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
        if (self) {
          showDeferredLoadError({
            showToast,
            title: t('map.errorLoadTitle'),
            detail: t('map.errorLoadDetail'),
            retryLabel: t('toast.retryAction'),
            retryAriaLabel: t('map.retryLoadAria'),
            onRetry: () => {
              if (self) {
                overlayManager.open('district-map', {
                  ...(failedOptions ?? {}),
                  opener: failedOptions?.opener ?? mapToggle,
                });
              }
            },
          });
        }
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
        closeVisitorCard({ restoreFocus: false, announce: false });
        cancelClickToMove({ clearHover: true });
        if (hasActiveInteractiveToast()) {
          dismissToast({ restoreFocus: false });
        }
        void loadPhotoModule().catch(() => {});
      }
      document.body.classList.toggle('photo-mode', photoMode);
      document.body.classList.toggle('photo-mode-move', photoMode && photoMoveEnabled);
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

  const roomPresenceTabs = createSettingsTabsController({
    initialTab: 'visitors',
    tabs: [
      { id: 'visitors', button: roomPresenceTabVisitors, panel: roomPresencePanelVisitors },
      { id: 'rooms', button: roomPresenceTabRooms, panel: roomPresencePanelRooms },
    ],
  });

  overlayManager.register('room-switcher', {
    element: hudRoomSwitcher,
    trigger: hudRoomSummary,
    fallbackTrigger: audioSettingsSummary,
    isDetails: true,
    onOpen: () => {
      void ensureHudRoomSwitcher().then((ctrl) => {
        if (!ctrl?.isSwitching()) ctrl?.clearError();
        ctrl?.render();
      });
      startOccupancyPolling({ immediate: true });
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
    },
    onClose: () => {
      stopOccupancyPolling();
      if (!hudRoomController?.isSwitching()) hudRoomController?.clearError();
      clearRosterSearch();
    },
  });

  const soloBannerController = createSoloBannerController({
    element: soloWelcomeBanner,
    doc: document,
    onRestoreFocus: focusWorld,
  });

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
    if (!self || quietMode || photoMode) return;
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

    if (shouldChime && chatAlertsEnabled && !quietMode) {
      cocoAudio.playPresenceAlert(visibleJoined.length > 0 ? 'join' : 'leave');
    }
  }

  const presenceAlertQueue = createPresenceAlertQueue({
    onFlush: handlePresenceAlertFlush,
  });

  function completeOnboardingStep(stepId) {
    if (onboardingChecklist) {
      onboardingChecklist.completeStep(stepId);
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
  }

  const ensureOnboardingChecklist = createDeferredLoader(
    () =>
      import('./hud-onboarding.js').then(
        ({ createOnboardingChecklistController, mountOnboardingChecklist }) => {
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
            onboardingToggleBtn?.addEventListener('click', (event) => {
              event.stopPropagation();
              onboardingChecklist?.toggleCollapsed();
            });
            onboardingHelpBtn?.addEventListener('click', (event) => {
              event.stopPropagation();
              overlayManager.open('controls-help', { opener: onboardingHelpBtn });
            });
            onboardingDismissBtn?.addEventListener('click', (event) => {
              onboardingChecklist?.dismiss();
              releaseHudFocus(event);
            });
            overlayManager.attachTrigger('controls-help', onboardingHelpBtn);
            syncControlsHelpTriggers();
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
        if (!self) return;
        showDeferredLoadError({
          showToast,
          title: t('onboarding.errorLoadTitle'),
          detail: t('onboarding.errorLoadDetail'),
          retryLabel: t('toast.retryAction'),
          retryAriaLabel: t('onboarding.retryLoadAria'),
          onRetry: () => {
            if (!self) return;
            void ensureOnboardingChecklist().then((ctrl) => {
              if (ctrl && self) ctrl.replay();
            });
          },
        });
      },
    },
  );

  let settingsPopoverMounted = false;

  const ensureSettingsPopover = createDeferredLoader(
    () =>
      import('./hud-settings-popover.js').then((mod) => {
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
          syncControlsHelpTriggers();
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
          syncCameraControls();
          syncGraphicsControls();
          syncAudioProcessingControls();
          syncHudMicModeOptionLabel();
          updateAudioButton();
          updateQuietModeUI();
          updateDesktopAlertsUI();
          updateShortcutsUI();
          updateCameraUI();
          updatePhotoUI();
          if (settingsRespawnButton) settingsRespawnButton.disabled = !respawnEnabled;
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
      }),
    {
      fallback: null,
      triggers: () => [audioSettingsSummary].filter(Boolean),
      logLabel: 'settings popover',
      onError() {
        if (audioSettings?.open) {
          overlayManager.close('audio-settings', { reason: 'programmatic' });
        }
        if (!self) return;
        showDeferredLoadError({
          showToast,
          title: t('settings.errorLoadTitle'),
          detail: t('settings.errorLoadDetail'),
          retryLabel: t('toast.retryAction'),
          retryAriaLabel: t('settings.retryLoadAria'),
          onRetry: () => {
            if (self) overlayManager.open('audio-settings', { opener: audioSettingsSummary });
          },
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
      import('./hud-nav-pad.js').then(({ mountNavPad }) => {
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
      }),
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
        if (!self) return;
        showDeferredLoadError({
          showToast,
          title: t('navPad.errorLoadTitle'),
          detail: t('navPad.errorLoadDetail'),
          retryLabel: t('toast.retryAction'),
          retryAriaLabel: t('navPad.retryLoadAria'),
          onRetry: () => {
            if (self) overlayManager.open('nav-pad', failedOptions ?? {});
          },
        });
      },
    },
  );

  const ensureTouchControls = createDeferredLoader(
    () =>
      import('./hud-touch-controls.js').then(({ mountTouchControls }) => {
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
      }),
    {
      fallback: null,
      logLabel: 'touch controls',
      onError() {
        if (!self) return;
        showDeferredLoadError({
          showToast,
          title: t('touch.errorLoadTitle'),
          detail: t('touch.errorLoadDetail'),
          retryLabel: t('toast.retryAction'),
          retryAriaLabel: t('touch.retryLoadAria'),
          onRetry: () => {
            if (self && coarsePointer.matches) void ensureTouchControls();
          },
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

  overlayManager.register('chat-emoji-popover', {
    element: chatEmojiPopover,
    trigger: chatEmojiToggle,
    isOpen: () => Boolean(chatEmojiPopover && !chatEmojiPopover.hidden),
    open: () => {
      applyEmojiPopoverState(true);
    },
    close: () => {
      applyEmojiPopoverState(false);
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

  function isControlsHelpOpen() {
    return Boolean(
      (controlsHelp?.modal && !controlsHelp.modal.hidden) || pendingControlsHelpOpen !== null,
    );
  }

  function syncControlsHelpTriggers(expanded = isControlsHelpOpen()) {
    syncLazyOverlayTriggers([controlsHelpToggle, onboardingHelpBtn], {
      controlsId: 'controls-help-modal',
      mounted: Boolean(controlsHelp?.modal),
      expanded,
    });
  }

  const ensureControlsHelp = createDeferredLoader(
    () =>
      Promise.all([
        import('./hud-modal-chrome.css'),
        import('./controls-help-modal.css'),
        import('./controls-help-modal.js'),
      ]).then(([, , { createControlsHelpModal }]) => {
        controlsHelp = createControlsHelpModal({
          container: hud,
          isOpen: isControlsHelpOpen,
          onClose: (reason) => overlayManager.close('controls-help', { reason }),
          wireFocusTrap,
          announcer,
          t,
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
        });
        controlsHelpOverlay.element = controlsHelp.modal;
        syncControlsHelpTriggers();
        if (getLocale() !== 'en') {
          applyStaticLocale(controlsHelp.modal);
        }
        if (pendingControlsHelpOpen !== null) {
          const { tab } = pendingControlsHelpOpen;
          pendingControlsHelpOpen = null;
          controlsHelp.open(tab);
          overlayManager.syncExpandedState('controls-help', true);
          syncControlsHelpTriggers(true);
        }
        return controlsHelp;
      }),
    {
      fallback: null,
      triggers: () => [controlsHelpToggle, onboardingHelpBtn, audioSettingsSummary].filter(Boolean),
      logLabel: 'controls help',
      onError() {
        const failedOptions = pendingControlsHelpOpen;
        pendingControlsHelpOpen = null;
        overlayManager.syncExpandedState('controls-help', false);
        syncControlsHelpTriggers(false);
        if (self) {
          showDeferredLoadError({
            showToast,
            title: t('help.errorLoadTitle'),
            detail: t('help.errorLoadDetail'),
            retryLabel: t('toast.retryAction'),
            retryAriaLabel: t('help.retryLoadAria'),
            onRetry: () => {
              if (self) {
                overlayManager.open('controls-help', {
                  ...(failedOptions ?? {}),
                  opener: audioSettingsSummary,
                });
              }
            },
          });
        }
      },
    },
  );

  const controlsHelpOverlay = overlayManager.register('controls-help', {
    element: null,
    trigger: audioSettingsSummary,
    triggers: [audioSettingsSummary, controlsHelpToggle, onboardingHelpBtn].filter(Boolean),
    expandedTriggers: [controlsHelpToggle].filter(Boolean),
    pausesWorldRender: true,
    isOpen: isControlsHelpOpen,
    open: ({ tab } = {}) => {
      clearInput();
      const resolvedTab = tab ?? (coarsePointer.matches ? 'touch' : 'keyboard');
      if (controlsHelp) {
        controlsHelp.open(resolvedTab);
        overlayManager.syncExpandedState('controls-help', true);
        syncControlsHelpTriggers(true);
      } else {
        pendingControlsHelpOpen = { tab: resolvedTab };
        overlayManager.syncExpandedState('controls-help', true);
        syncControlsHelpTriggers(true);
        void ensureControlsHelp();
      }
    },
    close: () => {
      pendingControlsHelpOpen = null;
      if (controlsHelp) controlsHelp.close();
      overlayManager.syncExpandedState('controls-help', false);
      syncControlsHelpTriggers(false);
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
      announcer.announcePolite(t('visitorCard.openedAnnounce', { name: peer.name }));
    },
    close: ({ reason = 'programmatic' } = {}) => {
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
      import('./wayfinding.js').then(({ createWayfindingController }) => {
        pendingWayfindingRetry = null;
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
            for (const [id, row] of rosterRows) {
              const peer = id === self?.id ? self : others.get(id);
              if (peer) updateRosterRowVoice(row, peer);
            }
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
        if (self) {
          showDeferredLoadError({
            showToast,
            title: t('wayfinding.errorLoadTitle'),
            detail: t('wayfinding.errorLoadDetail'),
            retryLabel: t('toast.retryAction'),
            retryAriaLabel: t('wayfinding.retryLoadAria'),
            onRetry: () => {
              if (!self) return;
              if (retryAction) retryAction();
              else void ensureWayfinding();
            },
          });
        }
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
    const effective = resolveEffectivePresence(status, afk);
    const label = presenceLabelFor(effective);
    syncPresenceSummary(
      presenceDot,
      presenceStatusPill,
      presenceStatusSr,
      effective,
      label,
      t('presence.badgeAria', { status: label }),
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
      if (!hasDraft && !customStatusClear.hidden) {
        restoreFocusBeforeHide(customStatusClear, {
          doc: document,
          candidates: [customStatusInput],
          fallback: focusWorld,
        });
      }
      customStatusClear.hidden = !hasDraft;
    }
    for (const btn of customStatusPresetButtons) {
      const preset = customStatusPresetById.get(btn.dataset.presetId);
      const presetText = preset ? t(preset.labelKey) : '';
      const active = Boolean(preset && statusEmoji === preset.emoji && statusText === presetText);
      btn.setAttribute('aria-pressed', String(active));
      btn.classList.toggle('is-active', active);
    }
  }

  function updateRosterRowPresence(row, player) {
    const effective = resolveEffectivePresence(player.status, player.afk);
    row.item.dataset.presence = effective;
    if (row.dot) row.dot.dataset.presence = effective;
    if (row.customStatusEl) {
      const customText = formatCustomStatus(player.statusEmoji, player.statusText);
      row.customStatusEl.hidden = !customText;
      if (row.customStatusEl.textContent !== customText) {
        row.customStatusEl.textContent = customText;
      }
      if (row.customStatusEl.title !== customText) {
        row.customStatusEl.title = customText;
      }
    }
    if (!row.presenceBadge) return;
    const label = effective === 'active' ? '' : presenceLabelFor(effective);
    syncPresenceBadge(
      row.presenceBadge,
      effective,
      label,
      label ? t('presence.badgeAria', { status: label }) : '',
    );
  }

  function updateRosterRowVoiceState(row, player) {
    return syncRosterRowVoiceState({
      row,
      player,
      self,
      blockedPeers,
      voice: getVoice(),
      t,
    });
  }

  let activeVoiceRangeSnapshot = null;

  function getRosterLocaleKey() {
    const currentLocale = getLocale();
    return `${currentLocale}:${hasLocaleMessages(currentLocale) ? 1 : 0}:${hasLocaleData(currentLocale) ? 1 : 0}`;
  }

  function updateRosterRowRange(row, player, precomputedRange = undefined) {
    const range = syncRosterRowRange({
      row,
      player,
      self,
      blockedPeers,
      t,
      locale: getRosterLocaleKey(),
      range: precomputedRange,
    });
    syncRosterRowVoiceState({
      row,
      player,
      self,
      blockedPeers,
      voice: getVoice(),
      t,
      range,
    });
  }

  function updateRosterRowVoice(row, player) {
    const own = Boolean(self && self.id === player.id);
    const availability = projectVisitorAvailability(player, { own, blockedPeers });
    const { blocked, quiet, canLocate, canFollow, canJump, canMessage, canRing } = availability;
    const rosterLocaleKey = getRosterLocaleKey();
    const refreshStatic = row.staticLocale !== rosterLocaleKey || row.staticName !== player.name;
    const range = syncRosterRowRange({
      row,
      player,
      self,
      blockedPeers,
      t,
      locale: rosterLocaleKey,
      range: activeVoiceRangeSnapshot?.get(player.id),
    });
    const { state } = syncRosterRowVoiceState({
      row,
      player,
      self,
      blockedPeers,
      voice: getVoice(),
      t,
      range,
    });
    const blockedStr = String(blocked);
    if (row.item.dataset.blocked !== blockedStr) row.item.dataset.blocked = blockedStr;
    const quietStr = String(quiet);
    if (row.item.dataset.quiet !== quietStr) row.item.dataset.quiet = quietStr;
    const handRaised = Boolean(player.handRaised) && !blocked;
    const handRaisedStr = String(handRaised);
    if (row.item.dataset.handRaised !== handRaisedStr) row.item.dataset.handRaised = handRaisedStr;
    if (row.handBadge) {
      row.handBadge.hidden = !handRaised;
      if (refreshStatic && row.handBadgeText) {
        row.handBadgeText.textContent = t('roster.handRaisedBadge');
      }
    }
    if (row.quietBadge) {
      row.quietBadge.hidden = !quiet || blocked;
      if (refreshStatic && row.quietBadgeText) row.quietBadgeText.textContent = t('hud.quietBadge');
    }
    if (row.blockedBadge) {
      row.blockedBadge.hidden = !blocked;
      if (refreshStatic) row.blockedBadge.textContent = t('roster.blockedBadge');
    }
    if (row.socialActionsRow) {
      row.socialActionsRow.hidden = blocked;
    }
    if (row.quietNote) {
      row.quietNote.hidden = !quiet || blocked;
      if (refreshStatic) row.quietNote.textContent = t('quiet.unavailableTitle');
    }
    if (row.muteButton) {
      const muteAria = t('hud.mutePeerAria', { name: player.name });
      row.muteButton.hidden = blocked;
      syncToggleButton(row.muteButton, {
        pressed: state.muted,
        label: row.muteLabel ? t('hud.mutePeer') : undefined,
        labelEl: row.muteLabel,
        ariaLabel: muteAria,
        title: muteAria,
      });
    }
    if (row.blockButton) {
      const blockAria = t('roster.blockAria', { name: player.name });
      syncToggleButton(row.blockButton, {
        pressed: blocked,
        label: t('roster.block'),
        ariaLabel: blockAria,
        title: blockAria,
      });
    }
    if (row.locateBtn) {
      row.locateBtn.hidden = !canLocate;
      if (refreshStatic) {
        row.locateBtn.textContent = t('hud.locate');
        row.locateBtn.setAttribute('aria-label', t('hud.locateAria', { name: player.name }));
      }
    }
    const followingPeer = Boolean(!own && wayfinding?.isFollowing(player.id));
    row.item.dataset.following = String(followingPeer);
    if (row.followBtn) {
      row.followBtn.hidden = !canLocate;
      row.followBtn.disabled = !canFollow && !followingPeer;
      row.followBtn.setAttribute('aria-pressed', String(followingPeer));
      row.followBtn.textContent = followingPeer ? t('follow.active') : t('follow.action');
      if (quiet && !blocked && !followingPeer) {
        row.followBtn.title = t('quiet.unavailableTitle');
        row.followBtn.setAttribute(
          'aria-label',
          t('follow.actionQuietAria', { name: player.name }),
        );
      } else {
        row.followBtn.removeAttribute('title');
        row.followBtn.setAttribute(
          'aria-label',
          followingPeer
            ? t('follow.activeAria', { name: player.name })
            : t('follow.actionAria', { name: player.name }),
        );
      }
    }
    if (row.jumpBtn) {
      row.jumpBtn.hidden = blocked;
      row.jumpBtn.disabled = !canJump;
      if (refreshStatic) row.jumpBtn.textContent = t('teleport.jumpTo');
      if (quiet && !blocked) {
        row.jumpBtn.title = t('quiet.unavailableTitle');
        row.jumpBtn.setAttribute(
          'aria-label',
          t('teleport.jumpToQuietAria', { name: player.name }),
        );
      } else {
        row.jumpBtn.removeAttribute('title');
        row.jumpBtn.setAttribute('aria-label', t('teleport.jumpToAria', { name: player.name }));
      }
    }
    if (row.messageBtn) {
      row.messageBtn.hidden = blocked;
      row.messageBtn.disabled = !canMessage;
      if (refreshStatic) row.messageBtn.textContent = t('roster.message');
      if (quiet && !blocked) {
        row.messageBtn.title = t('quiet.unavailableTitle');
        row.messageBtn.setAttribute(
          'aria-label',
          t('roster.messageQuietAria', { name: player.name }),
        );
      } else {
        row.messageBtn.removeAttribute('title');
        row.messageBtn.setAttribute('aria-label', t('roster.messageAria', { name: player.name }));
      }
    }
    if (row.ringBtn) {
      row.ringBtn.hidden = blocked;
      row.ringBtn.disabled = !canRing;
      if (refreshStatic && row.ringLabel) row.ringLabel.textContent = t('roster.ring');
      if (quiet && !blocked) {
        row.ringBtn.title = t('quiet.unavailableTitle');
        row.ringBtn.setAttribute('aria-label', t('roster.ringQuietAria', { name: player.name }));
      } else {
        row.ringBtn.removeAttribute('title');
        row.ringBtn.setAttribute('aria-label', t('roster.ringAria', { name: player.name }));
      }
    }
    if (row.volumeRow && row.volumeSlider && row.volumeValue && row.volumeReset) {
      row.volumeRow.hidden = blocked;
      const savedLevel = getVoice()?.getPeerVolume?.(player.id) ?? 1;
      const savedPercent = Math.round(Math.max(0, Math.min(2, savedLevel)) * 100);
      const displayPercent = state.muted ? 0 : savedPercent;
      row.volumeSlider.value = String(displayPercent);
      row.volumeSlider.style.setProperty('--volume-pct', `${displayPercent / 2}%`);
      row.volumeSlider.setAttribute('aria-valuetext', `${displayPercent}%`);
      row.volumeValue.textContent = `${displayPercent}%`;
      if (refreshStatic) {
        row.volumeSlider.setAttribute('aria-label', t('roster.volumeAria', { name: player.name }));
        row.volumeReset.textContent = t('roster.volumeReset');
        const resetAria = t('roster.volumeResetAria', { name: player.name });
        row.volumeReset.setAttribute('aria-label', resetAria);
        row.volumeReset.title = resetAria;
      }
      row.volumeReset.disabled = !state.muted && displayPercent === 100;
    }
    if (refreshStatic) {
      row.staticLocale = rosterLocaleKey;
      row.staticName = player.name;
    }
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
    const row = rosterRows.get(id);
    if (row) updateRosterRowVoice(row, peer);
    syncOpenVisitorCard(id);
    activeSpeakerHud.sync();
  }

  const visitorCard = createVisitorCardElement(document, {
    t,
    createVoiceIcon,
    createVoiceIconGroup,
  });
  hud.append(visitorCard.item);
  visitorCardOverlay.element = visitorCard.item;
  let activeVisitorCardId = null;
  let activeVisitorCardAnchor = null;
  let activeVisitorCardOpener = null;
  let pendingVisitorCardCloseAnnounce = null;

  function isVisitorCardOpen() {
    return activeVisitorCardId !== null && !visitorCard.item.hidden;
  }

  function positionVisitorCard() {
    if (!isVisitorCardOpen()) return;
    const anchor = activeVisitorCardAnchor ?? {};
    const cardRect = visitorCard.item.getBoundingClientRect();
    const pos = computeVisitorCardPosition({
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
    if (!isVisitorCardOpen()) return;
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
    if (precomputedRange !== undefined) {
      updateRosterRowRange(visitorCard, peer, precomputedRange);
    }
    updateRosterRowVoice(visitorCard, peer);
    updateRosterRowPresence(visitorCard, peer);
  }

  function closeVisitorCard({ reason, restoreFocus = false, announce = false } = {}) {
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

  function bindSessionVisitorControls(
    controls,
    { getPeerId, onBeforeJump, onAfterMessage, row = null, fallbackPeer = null },
  ) {
    bindVisitorControlHandlers(controls, {
      getPeerId,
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
        const peer = others.get(id) ?? fallbackPeer;
        if (!peer) return;
        const targetRow = row ?? rosterRows.get(id);
        if (targetRow) updateRosterRowVoice(targetRow, peer);
        syncOpenVisitorCard(id);
      },
      onBeforeJump,
      onAfterMessage,
    });
  }

  visitorCard.closeBtn.addEventListener('click', () => {
    closeVisitorCard({ restoreFocus: true, announce: true });
  });
  bindSessionVisitorControls(visitorCard, {
    getPeerId: () => activeVisitorCardId,
    onBeforeJump: () => {
      closeVisitorCard({ restoreFocus: false, announce: false });
    },
    onAfterMessage: () => {
      closeVisitorCard({ restoreFocus: false, announce: false });
    },
  });

  const namesOverlay = document.getElementById('names');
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
      isControlsHelpOpen() ||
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

  function visitorRow(player, own) {
    const item = document.createElement('li');
    item.dataset.id = player.id;
    item.dataset.playerId = player.id;
    if (own) item.dataset.own = 'true';

    const mainRow = document.createElement('div');
    mainRow.className = 'roster-main';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'roster-btn target-min';
    const dot = document.createElement('span');
    dot.className = 'roster-dot';
    dot.style.setProperty('--avatar-color', player.color);
    const info = document.createElement('span');
    info.className = 'roster-info';
    const nameRow = document.createElement('span');
    nameRow.className = 'roster-name-row';
    const nameEl = document.createElement('span');
    nameEl.className = 'roster-name';
    nameEl.textContent = `${player.name}${own ? t('hud.youSuffix') : ''}`;
    const presenceBadge = document.createElement('span');
    presenceBadge.className = 'presence-badge';
    presenceBadge.hidden = true;
    nameRow.append(nameEl, presenceBadge);

    let blockedBadge = null;
    if (!own) {
      blockedBadge = document.createElement('span');
      blockedBadge.className = 'roster-blocked-badge';
      blockedBadge.textContent = t('roster.blockedBadge');
      blockedBadge.hidden = true;
      nameRow.append(blockedBadge);
    }
    const customStatusEl = document.createElement('span');
    customStatusEl.className = 'roster-custom-status';
    customStatusEl.hidden = true;
    const areaEl = document.createElement('span');
    areaEl.className = 'roster-district';
    areaEl.textContent = areaFor(player, own);
    info.append(nameRow, customStatusEl, areaEl);
    btn.append(dot, info);
    btn.addEventListener('click', () => {
      overlayManager.open('district-map', {
        focusVisitorId: own || blockedPeers.has(player.id) ? null : player.id,
        tab: 'visitors',
        opener: mapToggle,
      });
    });

    const { handBadge, handBadgeText, quietBadge, quietBadgeText, rangeBadge, voiceBadge } =
      createVisitorBadges(document, {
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
    let locateBtn = null;
    let followBtn = null;
    let jumpBtn = null;
    let messageBtn = null;
    let ringBtn = null;
    let ringLabel = null;
    let volumeRow = null;
    let volumeSlider = null;
    let volumeValue = null;
    let volumeReset = null;
    if (!own) {
      const actionControls = createVisitorActionRows(document, {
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
        locateBtn,
        followBtn,
        jumpBtn,
        messageBtn,
        ringBtn,
        ringLabel,
      } = actionControls);
      item.append(actionControls.actions);

      ({ volumeRow, volumeSlider, volumeValue, volumeReset } = createVisitorVolumeRow(document, {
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
      locateBtn,
      followBtn,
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
      bindSessionVisitorControls(row, {
        getPeerId: () => player.id,
        row,
        fallbackPeer: player,
        onBeforeJump: () => {
          if (roster.closest('details')) roster.closest('details').open = false;
        },
      });
    }
    updateRosterRowVoice(row, player);
    updateRosterRowPresence(row, player);
    return row;
  }

  function updateRosterRowArea(player, own = false, resolvedArea = undefined) {
    const row = rosterRows.get(player.id);
    if (!row) return;
    const nextArea = resolvedArea ?? areaFor(player, own);
    if (row.areaEl.textContent !== nextArea) row.areaEl.textContent = nextArea;
  }

  let rosterQuery = '';

  const rosterSelfList = document.createElement('ul');
  rosterSelfList.className = 'roster-list roster-self-list';
  rosterSelfList.hidden = true;

  const rosterRaisedGroup = document.createElement('div');
  rosterRaisedGroup.className = 'roster-group';
  rosterRaisedGroup.dataset.rosterGroup = 'raised-hands';
  rosterRaisedGroup.hidden = true;

  const rosterRaisedHeading = document.createElement('h2');
  rosterRaisedHeading.id = 'roster-group-raised-hands';
  rosterRaisedHeading.className = 'roster-group-header';
  rosterRaisedHeading.dataset.rosterGroup = 'raised-hands';

  const rosterRaisedList = document.createElement('ul');
  rosterRaisedList.className = 'roster-list';
  rosterRaisedList.setAttribute('aria-labelledby', rosterRaisedHeading.id);
  rosterRaisedGroup.append(rosterRaisedHeading, rosterRaisedList);

  const rosterInRangeGroup = document.createElement('div');
  rosterInRangeGroup.className = 'roster-group';
  rosterInRangeGroup.dataset.rosterGroup = 'in-range';
  rosterInRangeGroup.hidden = true;

  const rosterInRangeHeading = document.createElement('h2');
  rosterInRangeHeading.id = 'roster-group-in-range';
  rosterInRangeHeading.className = 'roster-group-header';
  rosterInRangeHeading.dataset.rosterGroup = 'in-range';

  const rosterInRangeList = document.createElement('ul');
  rosterInRangeList.className = 'roster-list';
  rosterInRangeList.setAttribute('aria-labelledby', rosterInRangeHeading.id);
  rosterInRangeGroup.append(rosterInRangeHeading, rosterInRangeList);

  const rosterOutOfRangeGroup = document.createElement('div');
  rosterOutOfRangeGroup.className = 'roster-group';
  rosterOutOfRangeGroup.dataset.rosterGroup = 'out-of-range';
  rosterOutOfRangeGroup.hidden = true;

  const rosterOutOfRangeHeading = document.createElement('h2');
  rosterOutOfRangeHeading.id = 'roster-group-out-of-range';
  rosterOutOfRangeHeading.className = 'roster-group-header';
  rosterOutOfRangeHeading.dataset.rosterGroup = 'out-of-range';

  const rosterOutOfRangeList = document.createElement('ul');
  rosterOutOfRangeList.className = 'roster-list';
  rosterOutOfRangeList.setAttribute('aria-labelledby', rosterOutOfRangeHeading.id);
  rosterOutOfRangeGroup.append(rosterOutOfRangeHeading, rosterOutOfRangeList);

  function clearRosterContainers() {
    rosterSelfList.replaceChildren();
    rosterRaisedList.replaceChildren();
    rosterInRangeList.replaceChildren();
    rosterOutOfRangeList.replaceChildren();
    rosterSelfList.hidden = true;
    rosterRaisedGroup.hidden = true;
    rosterInRangeGroup.hidden = true;
    rosterOutOfRangeGroup.hidden = true;
    roster.replaceChildren();
    updatePresenceHandBadge();
  }

  function syncRosterGroups({ rangeByPeer = null } = {}) {
    const activeEl = document.activeElement;
    const hadFocusInRoster = Boolean(activeEl && roster.contains(activeEl));

    const selfRow = self ? rosterRows.get(self.id) : null;
    const { raisedHands, inRange, outOfRange } = classifyRosterVoiceGroups(self, others, {
      blockedPeers,
      rangeByPeer,
      quantizeMetres: true,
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

    reconcileChildren(rosterSelfList, selfItems, document);
    reconcileChildren(rosterRaisedList, raisedItems, document);
    reconcileChildren(rosterInRangeList, inRangeItems, document);
    reconcileChildren(rosterOutOfRangeList, outOfRangeItems, document);

    const desired = [];
    if (selfItems.length > 0) desired.push(rosterSelfList);
    if (raisedItems.length > 0) desired.push(rosterRaisedGroup);
    if (inRangeItems.length > 0) desired.push(rosterInRangeGroup);
    if (outOfRangeItems.length > 0) desired.push(rosterOutOfRangeGroup);

    reconcileChildren(roster, desired, document);

    if (
      hadFocusInRoster &&
      activeEl &&
      roster.contains(activeEl) &&
      document.activeElement !== activeEl &&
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
      self,
      others,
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

  function clearRosterSearch() {
    rosterSearchController.clear({ focusInput: false, announce: false });
  }

  function syncRosterVoiceRangeSnapshot({ onPeer, afterPeers, afterGroups, afterChatScope } = {}) {
    const rangeByPeer = new Map();
    let inRangeCount = 0;
    let nearbyChatCount = 0;
    const selfZone =
      self && others.size > 0 ? resolvePrivateVoiceZone(self, DEFAULT_PRIVATE_VOICE_ZONES) : null;
    const selfSpotlight =
      self && others.size > 0
        ? resolveSpotlightVoiceZone(self, DEFAULT_SPOTLIGHT_VOICE_ZONES)
        : null;
    const rangeOpts = { selfZone, selfSpotlight };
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
    renderChatScope({ nearbyCount: nearbyChatCount });
    afterChatScope?.();
    if (micState === 'on' || micState === 'standby') {
      renderMicStatus({ announce: false, inRangeCount });
    }
    activeSpeakerHud.sync({ rangeByPeer });
  }

  function refreshRosterAreas() {
    rosterRefreshTimer = null;
    lastRosterRefresh = performance.now();
    if (!presenceCard?.open) {
      rosterAreasDirty = true;
      if (self && isVisitorCardOpen()) {
        syncOpenVisitorCard();
      }
      const needChatScope = Boolean(chatScopeBar && !chatBody.hidden);
      const needMicStatus = micState === 'on' || micState === 'standby';
      if (needChatScope || needMicStatus) {
        const { inRangeCount, nearbyChatCount } = countVoiceRangePeers(self, others, {
          blockedPeers,
        });
        if (needChatScope) renderChatScope({ nearbyCount: nearbyChatCount });
        if (needMicStatus) renderMicStatus({ announce: false, inRangeCount });
      }
      if (self && activeSpeakerHud.needsRangeSync()) {
        activeSpeakerHud.sync();
      }
      return;
    }
    rosterAreasDirty = false;
    if (self) updateRosterRowArea(self, true);
    syncRosterVoiceRangeSnapshot({
      onPeer(player, range) {
        updateRosterRowArea(player, false);
        const row = rosterRows.get(player.id);
        if (row) updateRosterRowRange(row, player, range);
        if (player.id === activeVisitorCardId) {
          syncOpenVisitorCard(player.id, range);
        }
      },
    });
  }

  function scheduleRosterRefresh() {
    if (
      !presenceCard?.open &&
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

    if (!presenceCard?.open) {
      rosterPresenceDirty = true;
      rosterRefreshExistingDirty = rosterRefreshExistingDirty || refreshExisting;
      soloBannerController.syncPresence(others.size);
      const needChatScope = Boolean(chatScopeBar && !chatBody?.hidden);
      const needMicStatus = micState === 'on' || micState === 'standby';
      if (needChatScope || needMicStatus) {
        const { inRangeCount, nearbyChatCount } = countVoiceRangePeers(self, others, {
          blockedPeers,
        });
        if (needChatScope) renderChatScope({ nearbyCount: nearbyChatCount });
        if (needMicStatus) renderMicStatus({ announce: false, inRangeCount });
      }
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
      updateRosterRowArea(self, true);
      updateRosterRowVoice(selfRow, self);
      updateRosterRowPresence(selfRow, self);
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
          updateRosterRowArea(player, false);
          updateRosterRowVoice(row, player);
          updateRosterRowPresence(row, player);
          updateRosterRowRange(row, player, range);
        }
      },
      afterPeers() {
        if (shouldRefreshRows) {
          rosterAreasDirty = false;
        }
      },
      afterGroups() {
        soloBannerController.syncPresence(others.size);
      },
      afterChatScope() {
        if (isMentionPopoverOpen()) updateMentionAutocomplete();
        syncOpenVisitorCard();
      },
    });
    if (syncMap) districtMap?.syncVisitors();
  }

  const validSpotIds = new Set(spots.map((spot) => spot.id));

  async function copyInviteLink() {
    const nearestSpot = self ? findNearestSpot(spots, self.x, self.north, self.floor) : null;
    const url = self
      ? buildInviteUrl({
          origin: window.location.origin,
          pathname: window.location.pathname,
          roomId: getActiveRoomId(),
          hostId: self.id,
          x: self.x,
          north: self.north,
          floor: self.floor,
          angle: self.angle,
          spotId: nearestSpot?.id,
        })
      : window.location.href;
    const copied = await copyTextToClipboard(url);
    if (copied) {
      showToast(t('toast.inviteCopiedTitle'), t('toast.inviteCopiedDetail'));
    } else {
      showToast(t('toast.inviteCopyFallbackTitle'), url);
    }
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

  function applyPresenceState(id, status, afk, statusText, statusEmoji) {
    applySinglePeerPresenceUpdate({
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
      districtMap,
    });
    syncOpenVisitorCard(id);
  }

  let customStatusDebounceTimer = null;

  function clearCustomStatusDebounce() {
    if (customStatusDebounceTimer !== null) {
      clearTimeout(customStatusDebounceTimer);
      customStatusDebounceTimer = null;
    }
  }

  function sendPresenceStatus(nextStatus, nextAfk, { statusText, statusEmoji } = {}) {
    if (!self) return;
    const status = normalizePresenceStatus(nextStatus);
    const afk = Boolean(nextAfk);
    const prevStatusText = normalizeCustomStatusText(self.statusText);
    const prevStatusEmoji = normalizeCustomStatusEmoji(self.statusEmoji);
    const nextStatusText =
      statusText !== undefined ? normalizeCustomStatusText(statusText) : prevStatusText;
    const nextStatusEmoji =
      statusEmoji !== undefined ? normalizeCustomStatusEmoji(statusEmoji) : prevStatusEmoji;
    const changed =
      self.status !== status ||
      Boolean(self.afk) !== afk ||
      prevStatusText !== nextStatusText ||
      prevStatusEmoji !== nextStatusEmoji;
    self.status = status;
    self.afk = afk;
    self.statusText = nextStatusText;
    self.statusEmoji = nextStatusEmoji;
    world.setLocalPresence(self);
    updateStatusPickerUI();
    const row = rosterRows.get(self.id);
    if (row) updateRosterRowPresence(row, self);
    if (districtMap?.isOpen()) districtMap.syncVisitors();
    if (changed && socket?.readyState === WebSocket.OPEN) {
      socket.send(
        JSON.stringify({
          type: 'status',
          status,
          afk,
          statusText: nextStatusText,
          statusEmoji: nextStatusEmoji,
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
      sendPresenceStatus(self.status, nextAfk);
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
      rosterRows,
      world,
      voice: getVoice(),
      blockedPeers,
      updateRosterRowVoice: updateRosterRowVoiceState,
    });
    syncOpenVisitorCard(id);
    if (changed && (!self || id !== self.id)) {
      activeSpeakerHud.sync();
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
    updateRosterRowArea(self, true, resolvedArea);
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
        backgroundAlerts.clearChatUnread({ hidden: document.hidden });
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

  function updateMentionAutocomplete() {
    if (!chatMentionPopover || !self || chatInputComposing || chatInput.disabled) {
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
    if (!chatEmojiPopover || !chatEmojiToggle) return;
    const next = Boolean(open);
    if (next) closeMentionPopover();
    chatEmojiPopover.hidden = !next;
    chatEmojiToggle.setAttribute('aria-expanded', String(next));
    chatEmojiToggle.dataset.open = next ? 'true' : 'false';
    if (next) {
      const [firstItem] = getFocusableWithin(chatEmojiPopover);
      firstItem?.focus({ preventScroll: true });
    }
  }

  function setEmojiPopoverOpen(open, { restoreFocus = false, reason } = {}) {
    if (!chatEmojiPopover || !chatEmojiToggle) return;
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

  function highlightEmoteButton(emote) {
    for (const container of [emoteBar, photoPoseGroup]) {
      const activeBtn = container?.querySelector(`[data-emote="${emote}"]`);
      if (activeBtn) {
        activeBtn.dataset.active = 'true';
        setTimeout(() => {
          delete activeBtn.dataset.active;
        }, 350);
      }
    }
  }

  function syncEmoteSelfBadge() {
    if (activeSelfEmote && EMOTE_LABEL_KEYS[activeSelfEmote]) {
      emoteSelfBadge.textContent = t(EMOTE_LABEL_KEYS[activeSelfEmote]);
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
    const key = EMOTE_LABEL_KEYS[emote];
    if (!key) return;
    const label = t(key);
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

  function sendEmote(emote) {
    if (!self || !EMOTE_LABEL_KEYS[emote] || socket?.readyState !== WebSocket.OPEN) return;
    const now = performance.now();
    if (now - lastEmote < EMOTE_COOLDOWN) return;
    lastEmote = now;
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
      const selfRow = rosterRows.get(self.id);
      if (selfRow) updateRosterRowVoice(selfRow, self);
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
    const row = rosterRows.get(id);
    if (row) updateRosterRowVoice(row, peer);
    updatePresenceHandBadge();
    if (presenceCard?.open) syncRosterGroups();
    else rosterAreasDirty = true;
    syncOpenVisitorCard(id);
    if (!wasRaised && nextRaised && !quietMode && !blockedPeers.has(id)) {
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
      if (chatAlertsEnabled) {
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
          if (!current || !projectVisitorAvailability(current, { blockedPeers }).canJump) {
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

  function handleIncomingRing(packet) {
    if (!self || quietMode) return;
    const fromId = typeof packet.fromId === 'string' ? packet.fromId : '';
    if (fromId && blockedPeers.has(fromId)) return;
    if (chatAlertsEnabled && !quietMode) {
      cocoAudio.playRingAlert();
    }
    const sender = fromId ? others.get(fromId) : null;
    const fromName = packet.fromName || sender?.name || '';
    const rawArea = sender
      ? districtOf(sender.x, sender.north, sender.floor)
      : Number.isFinite(packet.x) && Number.isFinite(packet.north) && Number.isFinite(packet.floor)
        ? districtOf(packet.x, packet.north, packet.floor)
        : '';
    if (document.hidden) {
      const area = rawArea ? localizeRegion(rawArea).location : '';
      backgroundAlerts.recordBackgroundRing({
        fromId,
        fromName,
        rawArea,
        area,
        x: packet.x,
        north: packet.north,
        floor: packet.floor,
        quietMode,
        isBlocked: Boolean(fromId && blockedPeers.has(fromId)),
      });
      return;
    }
    showRingToast({ fromId, fromName, rawArea });
  }

  function setChatOpen(open) {
    const isOpen = Boolean(open);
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

  function setTouchMode(mode) {
    const next = mode === 'pad' ? 'pad' : 'joystick';
    syncTouchModeUI(next);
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
    if (socket?.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify({ type: 'chat_react', messageId, emoji }));
  }

  function sendChatEdit(messageId, text) {
    if (typeof messageId !== 'string' || !messageId || typeof text !== 'string') return;
    const trimmed = text.trim();
    if (!trimmed) return;
    if (socket?.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify({ type: 'chat_edit', messageId, text: trimmed }));
  }

  function sendChatDelete(messageId) {
    if (typeof messageId !== 'string' || !messageId) return;
    if (socket?.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify({ type: 'chat_delete', messageId }));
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

  function applyChatReactionPacket(packet) {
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
      syncChatLineReactions(line, result.entry.reactions, makeChatCtx());
    }
    return true;
  }

  function applyChatEditPacket(packet) {
    if (!packet || typeof packet.messageId !== 'string' || !packet.messageId) return false;
    const result = chatChannels.editMessage(packet.messageId, {
      text: packet.text,
      editedAt: packet.editedAt,
    });
    if (!result.updated) return false;
    if (chatBody.hidden) {
      if (result.isVisibleInActiveTab) chatLogDirty = true;
      return true;
    }
    if (!result.isVisibleInActiveTab) return true;
    const activeQuery = typeof chatQuery === 'string' ? chatQuery.trim() : '';
    if (activeQuery) {
      renderChatLogForActiveTab();
      return true;
    }
    const line = findRenderedChatLineById(packet.messageId);
    if (line) {
      populateChatLine(line, { ...result.entry, isRemoteLive: false }, makeChatCtx());
    }
    return true;
  }

  function applyChatDeletePacket(packet) {
    if (!packet || typeof packet.messageId !== 'string' || !packet.messageId) return false;
    const result = chatChannels.deleteMessage(packet.messageId, {
      deletedByHost: Boolean(packet.deletedByHost),
    });
    if (!result.updated) return false;
    if (chatBody.hidden) {
      if (result.isVisibleInActiveTab) chatLogDirty = true;
      return true;
    }
    if (!result.isVisibleInActiveTab) return true;
    const line = findRenderedChatLineById(packet.messageId);
    if (line) {
      populateChatLine(line, { ...result.entry, isRemoteLive: false }, makeChatCtx());
    }
    return true;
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
        populateChatLine(child, { ...entry, isRemoteLive: false }, ctx);
      }
    }
  }

  function applyChatReactionUpdates(reactionUpdates) {
    if (!reactionUpdates || typeof reactionUpdates !== 'object') return 0;
    let updatedCount = 0;
    for (const [messageId, reactions] of Object.entries(reactionUpdates)) {
      if (applyChatReactionPacket({ messageId, reactions })) {
        updatedCount += 1;
      }
    }
    return updatedCount;
  }

  function refreshVisibleChatReactions() {
    if (chatBody.hidden) {
      chatLogDirty = true;
      return;
    }
    const ctx = makeChatCtx();
    for (const child of chatLog.children) {
      const messageId = child?.dataset?.messageId;
      if (!messageId) continue;
      const entry = chatChannels.getMessageById(messageId);
      if (entry) {
        syncChatLineReactions(child, entry.reactions, ctx);
      }
    }
  }

  function makeChatCtx() {
    return {
      selfId: self?.id,
      selfName: self?.name ?? '',
      others,
      mentionNames: getMentionNames(),
      blockedPeers,
      isHost: typeof roomSettings !== 'undefined' && Boolean(roomSettings?.isHost),
      t,
      formatChatTime,
      onReply: startDirectMessage,
      onReplyUnavailable: (reason, info) => reportUnavailableDm(reason, info?.name ?? ''),
      onReact: typeof sendChatReaction === 'function' ? sendChatReaction : undefined,
      onEdit: typeof sendChatEdit === 'function' ? sendChatEdit : undefined,
      onDelete: typeof sendChatDelete === 'function' ? sendChatDelete : undefined,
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
      editedAt,
      deleted = false,
      deletedByHost = false,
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
      text,
      timestamp,
      dm,
      to,
      toName,
      scope: normalizedScope,
      reactions,
      editedAt,
      deleted,
      deletedByHost,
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
      if (chatAlertsEnabled && !quietMode) {
        const kind = dm ? 'dm' : hasSelfMention ? 'mention' : chatBody.hidden ? 'public' : null;
        if (kind) cocoAudio.playChatAlert(kind);
      }
    };
    const activeQuery = typeof chatQuery === 'string' ? chatQuery : '';
    const hasActiveQuery = activeQuery.trim().length > 0;
    const matchesActiveSearch =
      !hasActiveQuery ||
      (typeof chatChannels.matchesMessage === 'function'
        ? chatChannels.matchesMessage(storeResult.entry, {
            query: activeQuery,
            selfId: self?.id,
          })
        : true);
    if (storeResult.isVisibleInActiveTab && matchesActiveSearch && !chatBody.hidden) {
      const ctx = {
        ...makeChatCtx(),
        onReplyUnavailable: (reason, info) => reportUnavailableDm(reason, info?.name ?? name),
        onFeedback: handleLiveFeedback,
      };
      const line = document.createElement('li');
      populateChatLine(line, payload, ctx);

      const wasNearBottom = chatScrollRafId !== null || isChatLogNearBottom();
      if (typeof chatLogLiveRegion !== 'undefined') {
        chatLogLiveRegion.restoreNow();
      }
      chatLog.append(line);
      if (typeof renderedChatLinesById !== 'undefined' && messageId) {
        renderedChatLinesById.set(messageId, line);
      }
      const channelQueue = renderedChatLinesByChannel[storeResult.channel];
      if (channelQueue) channelQueue.push(line);
      if (storeResult.evicted) {
        const isFilteredView =
          hasActiveQuery ||
          (storeResult.channel === 'dm' &&
            chatChannels.getActiveTab() === 'dm' &&
            Boolean(chatChannels.getActiveDmPartnerId?.()));
        if (isFilteredView) {
          renderChatLogForActiveTab();
        } else {
          const evictedLine = channelQueue?.shift();
          if (
            evictedLine?.dataset?.messageId &&
            typeof renderedChatLinesById !== 'undefined' &&
            renderedChatLinesById.get(evictedLine.dataset.messageId) === evictedLine
          ) {
            renderedChatLinesById.delete(evictedLine.dataset.messageId);
          }
          evictedLine?.remove();
        }
      }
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
      if (storeResult.isVisibleInActiveTab && matchesActiveSearch && chatBody.hidden) {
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
      backgroundAlerts.recordBackgroundChat({
        id,
        name: name ?? '',
        text: text ?? '',
        dm: Boolean(dm),
        hasSelfMention: messageHasSelfMention,
        quietMode,
        chatAlertsEnabled,
        isBlocked: Boolean(id && blockedPeers.has(id)),
      });
    }
  }

  function replayChatHistory(history) {
    if (!Array.isArray(history) || !history.length) return;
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
              applyChatReactionPacket({ messageId: e.messageId, reactions: e.reactions });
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
    if (!pending.length) return;

    const isChatHidden = typeof chatBody !== 'undefined' ? Boolean(chatBody?.hidden) : false;
    if (typeof chatChannels !== 'undefined') {
      const { addedToActiveView } = chatChannels.addHistoryBatch(pending, { selfId: self?.id });
      if (typeof renderChatDmThreads === 'function') {
        renderChatDmThreads();
      }
      if (!addedToActiveView) return;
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
  const OFFLINE_CHAT_FLUSH_INTERVAL_MS = 450;
  const offlineChatOutbox = [];
  let offlineChatFlushTimer = null;

  function stopOfflineChatFlush() {
    if (offlineChatFlushTimer !== null) {
      clearTimeout(offlineChatFlushTimer);
      offlineChatFlushTimer = null;
    }
  }

  function clearOfflineChatOutbox() {
    stopOfflineChatFlush();
    offlineChatOutbox.length = 0;
  }

  function flushOfflineChatOutbox() {
    stopOfflineChatFlush();
    if (offlineChatOutbox.length === 0 || socket?.readyState !== WebSocket.OPEN) return;
    const now = performance.now();
    const waitMs = Math.max(0, OFFLINE_CHAT_FLUSH_INTERVAL_MS - (now - lastMessage));
    if (waitMs > 0) {
      offlineChatFlushTimer = setTimeout(() => {
        offlineChatFlushTimer = null;
        flushOfflineChatOutbox();
      }, waitMs);
      return;
    }
    const payload = offlineChatOutbox.shift();
    lastMessage = now;
    socket.send(JSON.stringify(payload));
    completeOnboardingStep('communicate');
    if (offlineChatOutbox.length > 0) {
      offlineChatFlushTimer = setTimeout(() => {
        offlineChatFlushTimer = null;
        flushOfflineChatOutbox();
      }, OFFLINE_CHAT_FLUSH_INTERVAL_MS);
    }
  }

  function setChatEnabled(enabled) {
    chatSubmit.disabled = !enabled;
  }

  function setRespawnEnabled(enabled) {
    respawnEnabled = Boolean(enabled);
    if (settingsRespawnButton) settingsRespawnButton.disabled = !respawnEnabled;
  }

  const connectionBannerController = createConnectionBannerController({
    bannerEl: connectionBanner,
    messageEl: connectionMessage,
    actionsEl: connectionActions,
    retryButtonEl: retryConnectButton,
    doc: document,
    focusFallback: () => {
      if (hudTitle && !hud.hidden) {
        hudTitle.focus({ preventScroll: true });
      } else {
        focusWorld();
      }
    },
    announcer,
  });

  const JOIN_ERROR_KEYS = {
    invalid_name: 'status.invalidName',
    ip_connection_limit: 'status.ipConnectionLimit',
    join_rate_limited: 'status.joinRateLimited',
    room_full: 'status.roomFull',
    room_locked: 'status.roomLocked',
    passcode_required: 'status.passcodeRequired',
    invalid_passcode: 'status.invalidPasscode',
    district_full: 'status.districtFull',
  };

  function resolveErrorKey(code, fallbackKey) {
    return typeof code === 'string' && Object.hasOwn(JOIN_ERROR_KEYS, code)
      ? JOIN_ERROR_KEYS[code]
      : fallbackKey;
  }

  function resolveConnectionBannerMessage(payload) {
    if (!payload?.key) return '';
    return t(payload.key, payload.vars ?? null);
  }

  function renderConnectionBanner() {
    const payload = connectionBannerController.getPayload();
    if (!payload || connectionBannerController.isHidden()) return;
    connectionBannerController.updateMessage(resolveConnectionBannerMessage(payload));
  }

  function hideConnectionBanner() {
    connectionBannerController.hide();
  }

  function showConnectionBanner(
    state,
    { key = null, vars = null } = {},
    {
      showActions = state !== 'degraded',
      retryDisabled = false,
      autoDismissMs = 0,
      countdownSeconds = 0,
    } = {},
  ) {
    const normalizedSeconds =
      typeof countdownSeconds === 'number' && Number.isFinite(countdownSeconds)
        ? Math.max(0, Math.ceil(countdownSeconds))
        : 0;
    const payload = {
      state,
      key,
      vars: normalizedSeconds > 0 ? { ...(vars ?? {}), seconds: normalizedSeconds } : vars,
    };
    const message = resolveConnectionBannerMessage(payload);
    connectionBannerController.show(state, message, {
      showActions,
      retryDisabled,
      autoDismissMs,
      payload,
      countdownSeconds: normalizedSeconds,
      formatCountdown:
        normalizedSeconds > 0
          ? (seconds) => {
              payload.vars = { ...(payload.vars ?? {}), seconds };
              return resolveConnectionBannerMessage(payload);
            }
          : null,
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

  const rttProbe = createRttProbe({
    sendPing(ts) {
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'ping', ts }));
      }
    },
    onSample({ rttMs, quality }) {
      latestRttSample = { rttMs, quality };
      renderConnectionQuality();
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
    meetingPresenters.clear();
    meetingPolls.clear();
    meetingTimers.clear();
    privateZoneHud.reset();
    activeSpeakerHud.reset();
    syncMusicDucking();
    setTransitEta('');
    setPadRun(false);
    setTouchMode('joystick');
    setNavPadOpen(false);
  }

  function arrive(packet, options = false) {
    const isReconnect = typeof options === 'boolean' ? options : Boolean(options?.isReconnect);
    const isRoomSwitch = typeof options === 'object' && Boolean(options?.isRoomSwitch);
    presenceAlertQueue.reset();
    stopOccupancyPolling();
    resumeToken = packet.resumeToken ?? null;
    roomSettings = normalizeRoomSettings(packet.roomSettings);
    const arrivalPasscodeField = document.getElementById('room-passcode-field');
    const arrivalPasscodeInput = document.getElementById('room-passcode-input');
    const arrivalPasscodeError = document.getElementById('room-passcode-error');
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
    const assignedRoomId =
      typeof packet.roomId === 'string' && packet.roomId ? packet.roomId : getActiveRoomId();
    const autoOverflowed =
      !isReconnect &&
      getRequestedRoomOnJoin() !== assignedRoomId &&
      isOverflowRoomId(assignedRoomId);
    setActiveRoomId(assignedRoomId);
    roomTopicNotice.sync({
      roomId: assignedRoomId,
      topic: roomSettings.topic,
      resetDismissed: !isReconnect || isRoomSwitch,
    });
    syncRoomUrl(assignedRoomId);
    setChatEnabled(true);
    setRespawnEnabled(true);
    const preservedQuietMode = isRoomSwitch ? quietMode : false;
    const preservedMicActive = isRoomSwitch && micState === 'on';
    const preservedStatus = isRoomSwitch ? normalizePresenceStatus(self?.status) : 'active';
    const preservedStatusText = isRoomSwitch ? normalizeCustomStatusText(self?.statusText) : '';
    const preservedStatusEmoji = isRoomSwitch ? normalizeCustomStatusEmoji(self?.statusEmoji) : '';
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
      setPadRun(false);
      setTouchMode('joystick');
      setNavPadOpen(false);
    }
    if (isRoomSwitch) {
      rosterRows.clear();
      clearRosterSearch();
      clearRosterContainers();
      clearChatTarget();
      chatChannels.reset();
      clearChatSearch();
      chatTabsController.setActiveTab('all', { focus: false, notify: false });
      renderChatDmThreads();
      renderedChatKeys.clear();
      clearOfflineChatOutbox();
      clearChatStatus();
      cancelScheduledChatScroll();
      chatLogDirty = false;
      chatLogLiveRegion.runSilentUpdate(() => {
        chatLog.replaceChildren();
      });
      clearRenderedChatLines();
      updateChatEmptyState();
      renderChatTarget();
      resetUnread();
      resetScrolledUpUnread();
      closeMentionPopover();
      setEmojiPopoverOpen(false);
      stopLocalTyping({ send: false });
      clearAllRemoteTyping();
      districtMap?.clearWaypoint();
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
    if (Array.isArray(packet.blockedIds)) {
      for (const blockedId of packet.blockedIds) {
        if (typeof blockedId === 'string' && blockedId && blockedId !== self.id) {
          blockedPeers.add(blockedId);
        }
      }
    }
    if (isRoomSwitch && socket?.readyState === WebSocket.OPEN) {
      if (quietMode) socket.send(JSON.stringify({ type: 'quiet_mode', enabled: true }));
      if (preservedMicActive) socket.send(JSON.stringify({ type: 'mic', enabled: true }));
      if (preservedStatus !== 'active') {
        socket.send(JSON.stringify({ type: 'status', status: preservedStatus, afk: false }));
      }
      if (preservedStatusText || preservedStatusEmoji) {
        socket.send(
          JSON.stringify({
            type: 'status',
            statusText: preservedStatusText,
            statusEmoji: preservedStatusEmoji,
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
    world.setMeetingSlides?.(
      packet.meetingSlides && typeof packet.meetingSlides === 'object' ? packet.meetingSlides : {},
    );
    hydrateMeetingPresenters(packet.meetingPresenters);
    hydrateMeetingPolls(packet.meetingPolls);
    hydrateMeetingTimers(packet.meetingTimers, packet.serverNow);
    privateZoneHud.syncSlide();
    privateZoneHud.syncPoll(undefined, { autoExpand: true });
    privateZoneHud.syncTimer();
    updateQuietModeUI();
    updateStatusPickerUI();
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
        statusText: normalizeCustomStatusText(player.statusText),
        statusEmoji: normalizeCustomStatusEmoji(player.statusEmoji),
        sitting: Boolean(player.sitting),
        handRaised: Boolean(player.handRaised),
        handRaisedAt: normalizeHandRaisedAt(player.handRaised, player.handRaisedAt),
      };
      others.set(normalizedPlayer.id, normalizedPlayer);
      world.add(normalizedPlayer);
      world.setQuietMode?.(normalizedPlayer.id, Boolean(normalizedPlayer.quietMode));
      world.setHandRaised?.(normalizedPlayer.id, Boolean(normalizedPlayer.handRaised));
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
    lookController.syncPitch();
    updatePresence({ refreshExisting: isReconnect });
    updatePlace();
    districtMap?.syncProgress();
    if (isRoomSwitch) {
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
        soloBannerController.show({ hasOthers: others.size > 0, isReconnect: false });
      } else {
        soloBannerController.reset();
        void ensureOnboardingChecklist().then((ctrl) => {
          if (!ctrl || !self) return;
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
        });
      }
      hudTitle.focus({ preventScroll: true });
      const savedJoinMuted = getSavedJoinMuted();
      if (!savedJoinMuted) {
        requestMicToggle();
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
    rttProbe.start({ reset: true });
    if (isReconnect) {
      flushOfflineChatOutbox();
    }
  }

  function showVoiceLoadErrorToast(onRetry) {
    showDeferredLoadError({
      showToast,
      title: t('voice.errorLoadTitle'),
      detail: t('voice.errorLoadDetail'),
      retryLabel: t('toast.retryAction'),
      retryAriaLabel: t('voice.retryLoadAria'),
      onRetry: () => {
        if (!self) return;
        if (typeof onRetry === 'function') {
          onRetry();
        } else {
          void initVoiceForConnection(socket, { trigger: micButton });
        }
      },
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
    setTouchMode('joystick');
    resumeToken = null;
    setChatEnabled(true);
    setRespawnEnabled(true);
    cocoAudio.suspend();
    pendingVoiceLoadError = null;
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
    lastRosterLocale = null;
    resetRosterFilterState(rosterFilterState);
    clearTimeout(selfEmoteTimer);
    activeSelfEmote = null;
    updateRaiseHandUI();
    soloBannerController.reset();
    onboardingChecklist?.hide();
    pendingOnboardingSteps.clear();
    if (rosterSoloEmpty) rosterSoloEmpty.hidden = true;
    lastMessage = -Infinity;
    lastEmote = -Infinity;
    resetUnread();
    backgroundAlerts.reset();
    resetScrolledUpUnread();
    closeMentionPopover();
    chatInputComposing = false;
    setEmojiPopoverOpen(false);
    stopLocalTyping({ send: false });
    clearAllRemoteTyping();
    rosterRows.clear();
    closeVisitorCard({ restoreFocus: false, announce: false });
    clearRosterSearch();
    districtMap?.syncVisitors();
    clearRosterContainers();
    chatInput.value = '';
    chatScope = 'room';
    chatChannels.reset();
    clearChatSearch();
    chatTabsController.setActiveTab('all', { focus: false, notify: false });
    renderChatDmThreads();
    clearChatTarget();
    renderedChatKeys.clear();
    clearChatStatus();
    cancelScheduledChatScroll();
    chatLogDirty = false;
    chatLogLiveRegion.runSilentUpdate(() => {
      chatLog.replaceChildren();
    });
    clearRenderedChatLines();
    updateChatEmptyState();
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
      const passcodeField = document.getElementById('room-passcode-field');
      const passcodeInput = document.getElementById('room-passcode-input');
      const passcodeError = document.getElementById('room-passcode-error');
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

  function connectRoom(name, { isReconnect = false, earlyJoin = null, passcode = '' } = {}) {
    const currentRoomId = getActiveRoomId();
    if (!isReconnect) {
      setRequestedRoomOnJoin(currentRoomId);
    }
    if (!hasLocaleData(getLocale())) {
      void loadLocaleData(getLocale())
        .then(() => {
          refreshHudDistrictLocale();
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
      const effectivePasscode =
        passcode || document.getElementById('room-passcode-input')?.value.trim() || '';
      if (!resumeToken && effectivePasscode) payload.passcode = effectivePasscode;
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

    const { handleMessage, handleClose } = bindRoomSocketEvents(connection, { isReconnect });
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

  function bindRoomSocketEvents(connection, { isReconnect = false } = {}) {
    const handleClose = () => {
      if (connection !== socket) return;
      socket = undefined;
      cancelPendingGroundClick();
      rttProbe.stop({ reset: true });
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
          const reconnecting = isReconnect || Boolean(self);
          reconnect.markConnected();
          arrive(packet, reconnecting);
          break;
        }
        case 'error':
          socket = undefined;
          connection.close();
          if (!self) {
            returnToLanding(resolveErrorKey(packet.code, 'status.unreachable'), {
              errorCode: packet.code ?? null,
            });
          } else {
            getVoice()?.disconnect();
            reconnect.fail(resolveErrorKey(packet.code, 'connection.error'));
          }
          break;
        case 'room_settings': {
          const prevIsHost = Boolean(roomSettings.isHost);
          roomSettings = normalizeRoomSettings(packet.roomSettings);
          roomTopicNotice.sync({ roomId: getActiveRoomId(), topic: roomSettings.topic });
          hudRoomController?.render({ announce: false });
          privateZoneHud.syncPresenter();
          if (prevIsHost !== Boolean(roomSettings.isHost)) {
            refreshVisibleChatControls();
          }
          break;
        }
        case 'join': {
          const joinedPlayer = {
            ...packet.player,
            statusText: normalizeCustomStatusText(packet.player.statusText),
            statusEmoji: normalizeCustomStatusEmoji(packet.player.statusEmoji),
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
          if (blockedPeers.has(joinedPlayer.id)) {
            world.setVoice(joinedPlayer.id, {
              mic: Boolean(joinedPlayer.mic),
              speaking: false,
              muted: true,
            });
          }
          updatePresence();
          if (
            self &&
            !quietMode &&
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
          }
          break;
        }
        case 'voice':
          applyVoiceState(packet.id, packet.mic, packet.speaking);
          break;
        case 'status':
          applyPresenceState(
            packet.id,
            packet.status,
            packet.afk,
            packet.statusText,
            packet.statusEmoji,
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
          clearRemotePeerTyping(packet.id);
          let handledByDmStatus = false;
          if (chatTarget && chatTarget.id === packet.id) {
            const departedName = departed?.name ?? chatTarget.name;
            clearChatTarget();
            showChatStatus(t('chat.recipientLeft', { name: departedName }));
            handledByDmStatus = true;
          }
          updatePresence();
          if (
            !handledByDmStatus &&
            departed &&
            self &&
            !quietMode &&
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
            world.triggerLocalEmote(packet.emote);
            if (world.cameraMode === 'third-person') {
              highlightEmoteButton(packet.emote);
            } else {
              showSelfEmote(packet.emote);
            }
          } else if (packet.id) {
            world.triggerEmote(packet.id, packet.emote);
          }
          break;
        case 'meeting_slide':
          applyMeetingSlidePacket(packet, {
            spots,
            self,
            others,
            blockedPeers,
            quietMode,
            world,
            playBell,
            showToast,
            announcer,
            onSlideUpdated: (slide, spot) => {
              privateZoneHud.syncSlide(spot.id, slide);
            },
            t,
          });
          break;
        case 'meeting_presenter':
          applyMeetingPresenterPacket(packet, {
            spots,
            self,
            blockedPeers,
            quietMode,
            meetingPresenters,
            announcer,
            onPresenterUpdated: (_lock, spot) => {
              privateZoneHud.syncPresenter(spot.id);
              if (self) checkInteractions();
            },
            t,
          });
          break;
        case 'meeting_poll':
          applyMeetingPollPacket(packet, {
            spots,
            self,
            others,
            blockedPeers,
            quietMode,
            meetingPolls,
            showToast,
            announcer,
            onPollUpdated: (_poll, spot, action) => {
              privateZoneHud.syncPoll(spot.id, { autoExpand: action === 'create' });
            },
            t,
          });
          break;
        case 'meeting_timer':
          applyMeetingTimerPacket(packet, {
            spots,
            self,
            others,
            blockedPeers,
            quietMode,
            meetingTimers,
            showToast,
            announcer,
            onTimerUpdated: (_timer, spot) => {
              privateZoneHud.syncTimer(spot.id);
            },
            t,
          });
          break;
        case 'chat_rate_limited':
          showChatStatus(t('chat.rateLimited'));
          break;
        case 'chat_error':
          if (packet.code === 'recipient_offline') {
            clearChatTarget();
            showChatStatus(t('chat.recipientOffline'));
          } else if (packet.code === 'recipient_unavailable') {
            showChatStatus(t('chat.recipientUnavailable'));
          } else if (packet.code === 'edit_window_expired') {
            showChatStatus(t('chat.editWindowExpired'));
            if (packet.messageId) {
              const entry = chatChannels.getMessageById(packet.messageId);
              const line = findRenderedChatLineById(packet.messageId);
              if (entry && line) {
                populateChatLine(line, { ...entry, isRemoteLive: false }, makeChatCtx());
              }
            }
          } else {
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
    } else {
      requestMicToggle({ trigger: micButton });
    }
    releaseHudFocus(event);
  });
  micRetryButton.addEventListener('click', (event) => {
    if (micRecoverySource === 'test') {
      if (audioSettings && !audioSettings.open) overlayManager.open('audio-settings');
      void getVoice()?.startTest();
    } else if (quietMode) {
      notifyMicUnavailableInQuietMode();
    } else {
      void getVoice()?.toggle();
    }
    releaseHudFocus(event);
  });
  micDismissButton.addEventListener('click', (event) => {
    if (micRecoverySource !== 'test') {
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
  updateQuietModeUI();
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
      void backgroundAlerts.toggleDesktopAlerts().then((result) => {
        updateDesktopAlertsUI();
        if (result.announceKey) {
          announcer.announcePolite(t(result.announceKey));
        }
      });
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
      void ensureOnboardingChecklist({ trigger: audioSettingsSummary }).then((ctrl) => {
        if (ctrl && self) ctrl.replay();
      });
      if (reason === 'pointer') {
        releaseHudFocus(event);
      }
    });
  }

  window.addEventListener('online', () => {
    if (self && sessionName) reconnect.handleOnline();
  });

  retryConnectButton.addEventListener('click', () => {
    if (isAriaDisabled(retryConnectButton)) return;
    if (self && sessionName) reconnect.retryNow();
  });

  returnArrivalButton.addEventListener('click', () => {
    returnToLanding('status.connectionLost');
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
    if (targetEl?.closest?.('button, a, input, form')) return;
    const line = targetEl?.closest?.('li[data-message-id]');
    for (const child of chatLog.children) {
      if (child !== line) child.classList.remove('is-react-open');
    }
    if (line) {
      line.classList.toggle('is-react-open');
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
    if (!isMentionPopoverOpen()) {
      if (event.key === 'Enter' && !event.shiftKey && chatSubmit.disabled) {
        event.preventDefault();
        chatForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      }
      return;
    }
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
  chatEmojiPopover?.addEventListener('focusout', handleEmojiFocusOut);
  chatEmojiToggle?.addEventListener('focusout', handleEmojiFocusOut);
  chatEmojiPopover?.addEventListener('click', (event) => {
    const btn = event.target.closest('.chat-emoji-item');
    if (!btn) return;
    const emoji = btn.dataset.emoji ?? btn.textContent ?? '';
    const start = chatInput.selectionStart ?? chatInput.value.length;
    const end = chatInput.selectionEnd ?? start;
    const result = insertEmojiAtCursor(chatInput.value, emoji, start, end, getChatInputMaxLength());
    applyChatInputInsertion(result);
  });
  document.addEventListener('pointerdown', (event) => {
    if (
      isMentionPopoverOpen() &&
      event.target instanceof Node &&
      !chatMentionPopover.contains(event.target) &&
      !chatInput.contains(event.target)
    ) {
      closeMentionPopover();
    }
  });
  chatForm.addEventListener('submit', (event) => {
    event.preventDefault();
    if (chatInputComposing) return;
    const text = chatInput.value.trim();
    if (!text) return;
    if (isChatComposerBlocked()) {
      stopLocalTyping({ send: true });
      const prompt = t('chat.dmPrompt');
      showChatStatus(prompt);
      announcer.announcePolite(prompt, { dedupeKey: 'chat-dm-prompt', forceRepeat: true });
      return;
    }
    const payload = chatTarget
      ? { type: 'chat', text, to: chatTarget.id }
      : { type: 'chat', text, scope: chatScope };
    if (socket?.readyState !== WebSocket.OPEN) {
      if (!self) return;
      if (offlineChatOutbox.length >= MAX_OFFLINE_CHAT_OUTBOX) {
        const fullNotice = t('chat.offlineQueueFull', { max: MAX_OFFLINE_CHAT_OUTBOX });
        showChatStatus(fullNotice);
        announcer.announcePolite(fullNotice, {
          dedupeKey: 'chat-offline-queue-full',
          forceRepeat: true,
        });
        return;
      }
      offlineChatOutbox.push(payload);
      closeMentionPopover();
      setEmojiPopoverOpen(false);
      stopLocalTyping({ send: false });
      chatInput.value = '';
      const queuedNotice = t('chat.offlineQueued', {
        count: offlineChatOutbox.length,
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
    lastMessage = now;
    markLocalActivity();
    clearChatStatus();
    closeMentionPopover();
    setEmojiPopoverOpen(false);
    stopLocalTyping({ send: false });
    socket.send(JSON.stringify(payload));
    completeOnboardingStep('communicate');
    if (!chatTarget && chatScope === 'nearby' && getNearbyChatCount() === 0) {
      const privateZone = getActivePrivateZone();
      showChatStatus(
        privateZone
          ? t('chat.privateEmptyStatus', { name: localizeSpot(privateZone).name })
          : t('chat.nearbyEmptyStatus', { metres: SILENT_METRES }),
      );
    }
    chatInput.value = '';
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
    void copyInviteLink();
    releaseHudFocus(event);
  };
  hudInviteButton?.addEventListener('click', handleInviteClick);
  rosterSoloInvite?.addEventListener('click', handleInviteClick);
  soloWelcomeInvite?.addEventListener('click', handleInviteClick);
  rosterSoloMap?.addEventListener('click', (event) => {
    event.stopPropagation();
    overlayManager.open('district-map', { opener: presenceSummary ?? mapToggle });
  });
  soloWelcomeMap?.addEventListener('click', (event) => {
    event.stopPropagation();
    overlayManager.open('district-map', { opener: soloWelcomeMap });
  });
  soloWelcomeDismiss?.addEventListener('click', (event) => {
    soloBannerController.dismiss();
    releaseHudFocus(event);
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
        isControlsHelpOpen() ||
        districtMap?.isOpen() ||
        pendingMapOpen !== null
      )
        return;
      if (
        event.target instanceof Node &&
        (chatLog.contains(event.target) ||
          chatMentionPopover?.contains(event.target) ||
          shouldIgnoreWorldWheelTarget(event.target, {
            meetingSlideBody,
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
        updateCameraUI();
      }
    },
    { passive: true },
  );

  const handleShortcutKeyDown = createShortcutDispatcher({
    isInWorld: () => Boolean(self),
    isEditableTarget,
    hasShortcutModifier,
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
    isControlsHelpOpen,
    closeControlsHelp: () => {
      overlayManager.close('controls-help', { reason: 'keyboard' });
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
    if (event.key === 'Escape' && document.activeElement === chatInput && chatTarget) {
      event.preventDefault();
      clearChatTarget({ announce: true });
      return true;
    }
    if (
      event.key === 'Escape' &&
      hasActiveInteractiveToast() &&
      !overlayManager.hasOpenOverlay() &&
      !isControlsHelpOpen() &&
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
      !isControlsHelpOpen() &&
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
      !isControlsHelpOpen() &&
      !isEditableTarget(event.target)
    ) {
      event.preventDefault();
      wayfinding.stopFollowing({ reason: 'escape' });
      return true;
    }
    if (isEditableTarget(event.target) || isControlsHelpOpen()) return false;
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
    if (
      event.code === 'KeyB' &&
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

  statusPicker?.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-status]');
    if (!btn || !self) return;
    const nextStatus = btn.dataset.status;
    if (!isValidPresenceStatus(nextStatus)) return;
    markLocalActivity();
    sendPresenceStatus(nextStatus, false);
    announcePresenceStatus(nextStatus);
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
      if (!hasDraft && !customStatusClear.hidden) {
        restoreFocusBeforeHide(customStatusClear, {
          doc: document,
          candidates: [customStatusInput],
          fallback: focusWorld,
        });
      }
      customStatusClear.hidden = !hasDraft;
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
    sendPresenceStatus(self.status, false, { statusText: '', statusEmoji: '' });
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
    const prevEffective = resolveEffectivePresence(self.status, self.afk);
    sendPresenceStatus(preset.status, false, {
      statusText: presetText,
      statusEmoji: preset.emoji,
    });
    const nextEffective = resolveEffectivePresence(self.status, self.afk);
    if (nextEffective !== prevEffective) {
      announcePresenceStatus(nextEffective);
    }
  });

  window.addEventListener('pointerdown', () => markLocalActivity(), { passive: true });
  window.addEventListener('pointermove', () => markLocalActivity({ throttle: true }), {
    passive: true,
  });
  window.addEventListener('wheel', () => markLocalActivity({ throttle: true }), { passive: true });

  window.addEventListener('keydown', (event) => {
    markLocalActivity();
    if (handleExtraShortcutKeyDown(event)) return;
    handleShortcutKeyDown(event);
  });
  window.addEventListener('keyup', (event) => {
    keys.delete(event.code);
    if (event.code === 'KeyB') getVoice()?.setPushToTalk(false);
  });
  window.addEventListener('blur', clearInput);
  canvas.addEventListener('blur', clearInput);
  window.addEventListener('resize', releaseStick);
  chatInput.addEventListener('focus', () => {
    clearInput();
  });
  function handleBackgroundVisibilityChange() {
    backgroundAlerts.handleVisibilityChange({
      hidden: document.hidden,
      chatOpen: !chatBody.hidden,
      quietMode,
      isBlocked: (id) => blockedPeers.has(id),
    });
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
        !isControlsHelpOpen() &&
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
      isControlsHelpOpen() ||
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
          !isControlsHelpOpen() &&
          !districtMap?.isOpen() &&
          pendingMapOpen === null
        ) {
          const deltaY = pinchSpanDeltaToZoomDeltaY(pinchState.span, nextSpan);
          if (deltaY !== 0) {
            const zoomResult = world.adjustCameraZoom(deltaY, 0);
            if (zoomResult) {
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
    updateDesktopAlertsUI();
    backgroundAlerts.syncDocumentTitle();
    updateRaiseHandUI();
    updateCameraUI();
    updatePhotoUI();
    updateTouchModeButton();
    privateZoneHud.refreshLocale();
    activeSpeakerHud.refreshLocale();
    showMic(micState, micMessage, micMessageKey);
    syncHudMicModeOptionLabel();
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
    controlsHelp?.refreshDiagnostics?.();
    updateHudRoomBadge();
    onboardingChecklist?.refreshLocale();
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
  const saved = loadProgress(new Set(spots.map((s) => s.id)), new Set(events.map((e) => e.id)));
  for (const id of saved.spots) discoveredSpots.add(id);
  for (const id of saved.events) triggeredEvents.add(id);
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

  return {
    join(name, { earlyJoin = null, passcode = '' } = {}) {
      sessionName = name;
      resumeToken = null;
      connectRoom(name, { isReconnect: false, earlyJoin, passcode });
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
    setHudSpeakerTestButtonState(playing, label) {
      if (!speakerTestButton) return;
      if (playing) speakerTestButton.dataset.state = 'playing';
      else delete speakerTestButton.dataset.state;
      speakerTestButton.textContent = label;
    },
    onMicModeChanged(mode) {
      if (micModeSelect) micModeSelect.value = mode;
      if (mode !== 'ptt') releaseTouchPttHold('all');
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
    dispose() {
      privateZoneHud.reset();
      chatLogLiveRegion.destroy();
      cleanupHudStackScrollObserver();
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
            return true;
          }
          return false;
        },
        checkInteractions,
      });
    },
  };
}
