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
import { spots } from '../shared/navigation.js';
import {
  FULL_VOLUME_METRES,
  resolvePrivateVoiceZone,
  resolveSpotlightVoiceZone,
  SILENT_METRES,
} from '../shared/voice.js';
import { getLocale, localizeSpot, t } from './i18n-core.js';
import { DEFAULT_PRIVATE_VOICE_ZONES, DEFAULT_SPOTLIGHT_VOICE_ZONES } from './voice-range.js';

export const MEETING_SLIDE_ANNOUNCE_KEY = 'meeting-slide';
export const MEETING_PRESENTER_ANNOUNCE_KEY = 'meeting-presenter';
export const MEETING_POLL_ANNOUNCE_KEY = 'meeting-poll';
export const MEETING_TIMER_ANNOUNCE_KEY = 'meeting-timer';

export function normalizeMeetingPresenter(entry) {
  if (!entry || typeof entry !== 'object') return null;
  if (typeof entry.presenterId !== 'string' || !entry.presenterId) return null;
  const presenterName = typeof entry.presenterName === 'string' ? entry.presenterName.trim() : '';
  return {
    presenterId: entry.presenterId,
    presenterName,
  };
}

export function normalizeMeetingPoll(entry) {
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

export function normalizeMeetingTimer(entry, { serverNow = null, localNow = Date.now() } = {}) {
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
    setActiveZone,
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

export function createPrivateMeetingRuntime({
  mountSlideReader,
  hudStack = null,
  getElementById = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null),
  applyStaticLocale = null,
  getActiveZone = () => null,
  getSelf = () => null,
  getOthers = () => null,
  getBlockedPeers = () => null,
  getQuietMode = () => false,
  getIsRoomHost = () => false,
  getWorld = () => null,
  triggerMeetingSlideAction = null,
  triggerMeetingPollAction = null,
  triggerMeetingTimerAction = null,
  clearInput = null,
  checkInteractions = null,
  playBell = null,
  showToast = null,
  announcer = null,
  spots: meetingSpots = spots,
  t: translate = t,
  localizeSpot: localize = localizeSpot,
  getLocaleFn = getLocale,
  nowFn = () => Date.now(),
  setIntervalFn = (fn, ms) => setInterval(fn, ms),
  clearIntervalFn = (id) => clearInterval(id),
} = {}) {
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

  function isSlideLockedByOther(spotId) {
    const lock = getMeetingPresenter(spotId);
    const self = getSelf?.() ?? null;
    return Boolean(lock && (!self || lock.presenterId !== self.id));
  }

  function hydratePresenters(rawPresenters) {
    meetingPresenters.clear();
    if (!rawPresenters || typeof rawPresenters !== 'object') return;
    for (const [spotId, entry] of Object.entries(rawPresenters)) {
      const normalized = normalizeMeetingPresenter(entry);
      if (normalized) {
        meetingPresenters.set(spotId, normalized);
      }
    }
  }

  function hydratePolls(rawPolls) {
    meetingPolls.clear();
    if (!rawPolls || typeof rawPolls !== 'object') return;
    for (const [spotId, entry] of Object.entries(rawPolls)) {
      const normalized = normalizeMeetingPoll(entry);
      if (normalized) {
        meetingPolls.set(spotId, normalized);
      }
    }
  }

  function hydrateTimers(rawTimers, serverNow = null, localNow = nowFn()) {
    meetingTimers.clear();
    if (!rawTimers || typeof rawTimers !== 'object') return;
    for (const [spotId, entry] of Object.entries(rawTimers)) {
      meetingTimers.set(spotId, normalizeMeetingTimer(entry, { serverNow, localNow }));
    }
  }

  const slideReaderEl = mountSlideReader ? mountSlideReader(hudStack) : null;
  if (slideReaderEl && getLocaleFn?.() !== 'en') {
    applyStaticLocale?.(slideReaderEl);
  }

  const slideToggleEl = getElementById('meeting-slide-toggle');
  const slideBodyEl = getElementById('meeting-slide-body');
  const slideCounterEl = getElementById('meeting-slide-counter');
  const slideSummaryTitleEl = getElementById('meeting-slide-summary-title');
  const slideTitleEl = getElementById('meeting-slide-title');
  const slideSubtitleEl = getElementById('meeting-slide-subtitle');
  const slideBulletsEl = getElementById('meeting-slide-bullets');
  const slideFooterEl = getElementById('meeting-slide-footer');
  const slidePrevEl = getElementById('meeting-slide-prev');
  const slideNextEl = getElementById('meeting-slide-next');
  const slidePresenterBadgeEl = getElementById('meeting-slide-presenter-badge');
  const slideLockToggleEl = getElementById('meeting-slide-lock-toggle');
  const timerToggleEl = getElementById('meeting-timer-toggle');
  const timerBodyEl = getElementById('meeting-timer-body');
  const timerDisplayEl = getElementById('meeting-timer-display');
  const timerStatusEl = getElementById('meeting-timer-status');
  const timerStartEl = getElementById('meeting-timer-start');
  const timerPauseEl = getElementById('meeting-timer-pause');
  const timerResetEl = getElementById('meeting-timer-reset');
  const timerCustomMinEl = getElementById('meeting-timer-custom-min');
  const timerCustomSecEl = getElementById('meeting-timer-custom-sec');
  const timerPresetEls = Array.from(
    timerBodyEl?.querySelectorAll?.('[data-timer-preset-ms]') ?? [],
  );
  const pollToggleEl = getElementById('meeting-poll-toggle');
  const pollBodyEl = getElementById('meeting-poll-body');
  const pollSummaryEl = getElementById('meeting-poll-summary');
  const pollActiveEl = getElementById('meeting-poll-active');
  const pollQuestionEl = getElementById('meeting-poll-question');
  const pollStatusBadgeEl = getElementById('meeting-poll-status-badge');
  const pollMetaEl = getElementById('meeting-poll-meta');
  const pollOptionsEl = getElementById('meeting-poll-options');
  const pollCloseEl = getElementById('meeting-poll-close');
  const pollClearEl = getElementById('meeting-poll-clear');
  const pollNewEl = getElementById('meeting-poll-new');
  const pollFormEl = getElementById('meeting-poll-form');
  const pollQuestionInputEl = getElementById('meeting-poll-question-input');
  const pollOptionRows = Array.from(
    pollFormEl?.querySelectorAll?.('.meeting-poll-option-row') ?? [],
  );
  const pollAddOptionEl = getElementById('meeting-poll-add-option');
  const pollCancelEl = getElementById('meeting-poll-cancel');
  const pollErrorEl = getElementById('meeting-poll-error');

  const controller = createPrivateZoneHudController({
    slideReaderEl,
    slideToggleEl,
    slideBodyEl,
    slideCounterEl,
    slideSummaryTitleEl,
    slideTitleEl,
    slideSubtitleEl,
    slideBulletsEl,
    slideFooterEl,
    slidePresenterBadgeEl,
    slideLockToggleEl,
    slidePrevEl,
    slideNextEl,
    timerToggleEl,
    timerBodyEl,
    timerDisplayEl,
    timerStatusEl,
    timerStartEl,
    timerPauseEl,
    timerResetEl,
    timerCustomMinEl,
    timerCustomSecEl,
    timerPresetEls,
    pollToggleEl,
    pollBodyEl,
    pollSummaryEl,
    pollActiveEl,
    pollQuestionEl,
    pollStatusBadgeEl,
    pollMetaEl,
    pollOptionsEl,
    pollCloseEl,
    pollClearEl,
    pollNewEl,
    pollFormEl,
    pollOptionRows,
    pollCancelEl,
    pollErrorEl,
    getSlide: (spotId) => getWorld?.()?.getMeetingSlide?.(spotId) ?? null,
    getPresenter: getMeetingPresenter,
    getPoll: getMeetingPoll,
    getTimer: getMeetingTimer,
    getSelfId: () => getSelf?.()?.id ?? null,
    getIsRoomHost: () => Boolean(getIsRoomHost?.()),
    onVoteOption: (spotId, optionIndex, pollId) => {
      triggerMeetingPollAction?.(spotId, { action: 'vote', optionIndex, pollId });
    },
    onTimerComplete: (zone, timer) => {
      if (getQuietMode?.()) return;
      const blockedPeers = getBlockedPeers?.();
      if (timer?.updatedById && blockedPeers?.has(timer.updatedById)) return;
      playBell?.();
      const zoneName = localize(zone).name;
      showToast?.(translate('meeting.timerLabel'), translate('meeting.timerFinishedToast'), {
        announce: false,
      });
      announcer?.announcePolite?.(translate('meeting.timerFinishedAnnounce', { zone: zoneName }), {
        dedupeKey: MEETING_TIMER_ANNOUNCE_KEY,
        forceRepeat: true,
      });
    },
    nowFn,
    setIntervalFn,
    clearIntervalFn,
    announcer,
    t: translate,
    localizeSpot: localize,
  });

  function readCustomTimerDurationMs() {
    const mins = Number.parseInt(timerCustomMinEl?.value ?? '0', 10);
    const secs = Number.parseInt(timerCustomSecEl?.value ?? '0', 10);
    const safeMins = Number.isFinite(mins) ? Math.max(0, Math.min(60, mins)) : 0;
    const safeSecs = Number.isFinite(secs) ? Math.max(0, Math.min(59, secs)) : 0;
    return (
      clampMeetingTimerDurationMs((safeMins * 60 + safeSecs) * 1000) ??
      MEETING_TIMER_DEFAULT_DURATION_MS
    );
  }

  function syncPollOptionRowVisibility() {
    const visibleCount = pollOptionRows.filter((row) => !row.hidden).length;
    if (pollAddOptionEl) {
      pollAddOptionEl.hidden = visibleCount >= MEETING_POLL_MAX_OPTIONS;
    }
  }

  function clearPollForm() {
    if (pollQuestionInputEl) pollQuestionInputEl.value = '';
    pollOptionRows.forEach((row, index) => {
      const input = row.querySelector?.('input');
      if (input) input.value = '';
      row.hidden = index >= MEETING_POLL_MIN_OPTIONS;
    });
    if (pollErrorEl) {
      pollErrorEl.hidden = true;
      pollErrorEl.textContent = '';
    }
    syncPollOptionRowVisibility();
  }

  function wireMeetingSlideReaderListeners() {
    slideToggleEl?.addEventListener('click', () => {
      controller.toggleSlideExpanded();
    });
    slidePrevEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (activeZone) triggerMeetingSlideAction?.(activeZone.id, 'prev');
    });
    slideNextEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (activeZone) triggerMeetingSlideAction?.(activeZone.id, 'next');
    });
    slideLockToggleEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      const lock = getMeetingPresenter(activeZone.id);
      const self = getSelf?.() ?? null;
      const isSelfPresenter = Boolean(lock && self && lock.presenterId === self.id);
      const canHostUnlock = Boolean(lock && !isSelfPresenter && getIsRoomHost?.());
      if (isSelfPresenter || canHostUnlock) {
        triggerMeetingSlideAction?.(activeZone.id, 'release');
      } else if (!lock) {
        triggerMeetingSlideAction?.(activeZone.id, 'claim');
      }
    });
    timerToggleEl?.addEventListener('click', () => {
      controller.toggleTimerExpanded();
    });
    pollToggleEl?.addEventListener('click', () => {
      controller.togglePollExpanded();
    });

    for (const presetBtn of timerPresetEls) {
      presetBtn.addEventListener('click', () => {
        const durationMs = Number(presetBtn.dataset?.timerPresetMs);
        const selected = controller.selectTimerDuration(durationMs, { userInitiated: true });
        const totalSeconds = Math.round(selected / 1000);
        if (timerCustomMinEl) {
          timerCustomMinEl.value = String(Math.floor(totalSeconds / 60));
        }
        if (timerCustomSecEl) timerCustomSecEl.value = String(totalSeconds % 60);
        const activeZone = getActiveZone();
        if (activeZone && timerStartEl) {
          timerStartEl.textContent = translate('meeting.timerStart');
        }
      });
    }

    function handleCustomTimerInputChange() {
      const durationMs = readCustomTimerDurationMs();
      controller.selectTimerDuration(durationMs, { userInitiated: true });
      if (timerStartEl) {
        timerStartEl.textContent = translate('meeting.timerStart');
      }
    }
    timerCustomMinEl?.addEventListener('change', handleCustomTimerInputChange);
    timerCustomSecEl?.addEventListener('change', handleCustomTimerInputChange);
    timerCustomMinEl?.addEventListener('focus', () => clearInput?.());
    timerCustomSecEl?.addEventListener('focus', () => clearInput?.());

    timerStartEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      const currentTimer = getMeetingTimer(activeZone.id);
      const isResuming =
        currentTimer.status === 'paused' &&
        computeMeetingTimerRemainingMs(currentTimer, nowFn()) > 0 &&
        !controller.isSelectedDurationDirty();
      if (isResuming) {
        triggerMeetingTimerAction?.(activeZone.id, { action: 'start' });
      } else {
        const durationMs = readCustomTimerDurationMs();
        triggerMeetingTimerAction?.(activeZone.id, { action: 'start', durationMs });
      }
    });
    timerPauseEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (activeZone) triggerMeetingTimerAction?.(activeZone.id, { action: 'pause' });
    });
    timerResetEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (!activeZone) return;
      const durationMs = controller.isSelectedDurationDirty()
        ? readCustomTimerDurationMs()
        : undefined;
      triggerMeetingTimerAction?.(
        activeZone.id,
        durationMs !== undefined ? { action: 'reset', durationMs } : { action: 'reset' },
      );
    });

    pollQuestionInputEl?.addEventListener('focus', () => clearInput?.());
    for (const row of pollOptionRows) {
      const input = row.querySelector?.('input');
      input?.addEventListener('focus', () => clearInput?.());
      const removeBtn = row.querySelector?.('button[data-remove-option]');
      removeBtn?.addEventListener('click', () => {
        if (input) input.value = '';
        row.hidden = true;
        syncPollOptionRowVisibility();
      });
    }
    pollAddOptionEl?.addEventListener('click', () => {
      const hiddenRow = pollOptionRows.find((row) => row.hidden);
      if (!hiddenRow) return;
      hiddenRow.hidden = false;
      syncPollOptionRowVisibility();
      hiddenRow.querySelector?.('input')?.focus?.();
    });
    pollCancelEl?.addEventListener('click', () => {
      clearPollForm();
      controller.setPollComposerOpen(false);
    });
    pollNewEl?.addEventListener('click', () => {
      clearPollForm();
      controller.setPollComposerOpen(true);
      pollQuestionInputEl?.focus?.();
    });
    pollCloseEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (activeZone) triggerMeetingPollAction?.(activeZone.id, { action: 'close' });
    });
    pollClearEl?.addEventListener('click', () => {
      const activeZone = getActiveZone();
      if (activeZone) {
        clearPollForm();
        triggerMeetingPollAction?.(activeZone.id, { action: 'clear' });
      }
    });
    pollFormEl?.addEventListener('submit', (event) => {
      event.preventDefault();
      const activeZone = getActiveZone();
      if (!activeZone) return;
      const question = pollQuestionInputEl?.value ?? '';
      const options = pollOptionRows
        .filter((row) => !row.hidden)
        .map((row) => row.querySelector?.('input')?.value ?? '');
      const validated = validatePollDraft({ question, options });
      if (!validated.ok) {
        const errorText =
          validated.error === 'question_required'
            ? translate('meeting.pollErrorQuestion')
            : translate('meeting.pollErrorOptions');
        if (pollErrorEl) {
          pollErrorEl.textContent = errorText;
          pollErrorEl.hidden = false;
        }
        announcer?.announceAssertive?.(errorText, {
          dedupeKey: MEETING_POLL_ANNOUNCE_KEY,
          forceRepeat: true,
        });
        return;
      }
      if (pollErrorEl) {
        pollErrorEl.hidden = true;
        pollErrorEl.textContent = '';
      }
      triggerMeetingPollAction?.(activeZone.id, {
        action: 'create',
        question: validated.question,
        options: validated.options,
      });
      clearPollForm();
    });
    syncPollOptionRowVisibility();
  }

  wireMeetingSlideReaderListeners();

  function hydrateWelcomeSnapshot(snapshot) {
    if (!snapshot) return;
    hydratePresenters(snapshot.meetingPresenters);
    hydratePolls(snapshot.meetingPolls);
    hydrateTimers(
      snapshot.meetingTimers,
      snapshot.serverNow ?? null,
      Number.isFinite(snapshot.receivedAt) ? snapshot.receivedAt : nowFn(),
    );
    controller.syncSlide();
    controller.syncPoll(undefined, { autoExpand: true });
    controller.syncTimer();
  }

  function applyPacket(packet, { allowFeedback = true, receivedAt = null } = {}) {
    if (!packet || typeof packet !== 'object') return false;
    const self = getSelf?.() ?? null;
    const others = getOthers?.() ?? null;
    const blockedPeers = getBlockedPeers?.() ?? null;
    const quietMode = Boolean(getQuietMode?.());
    const world = getWorld?.() ?? null;
    const packetShowToast = allowFeedback ? showToast : null;
    const packetPlayBell = allowFeedback ? playBell : null;
    const packetAnnouncer = allowFeedback ? announcer : null;
    const packetWorld = allowFeedback
      ? world
      : world
        ? { setMeetingSlide: world.setMeetingSlide?.bind(world) }
        : null;

    switch (packet.type) {
      case 'meeting_slide':
        return applyMeetingSlidePacket(packet, {
          spots: meetingSpots,
          self,
          others,
          blockedPeers,
          quietMode,
          world: packetWorld,
          playBell: packetPlayBell,
          showToast: packetShowToast,
          announcer: packetAnnouncer,
          onSlideUpdated: (slide, spot) => {
            controller.syncSlide(spot.id, slide);
          },
          t: translate,
        });
      case 'meeting_presenter':
        return applyMeetingPresenterPacket(packet, {
          spots: meetingSpots,
          self,
          blockedPeers,
          quietMode,
          meetingPresenters,
          announcer: packetAnnouncer,
          onPresenterUpdated: (_lock, spot) => {
            controller.syncPresenter(spot.id);
            if (self) checkInteractions?.();
          },
          t: translate,
        });
      case 'meeting_poll':
        return applyMeetingPollPacket(packet, {
          spots: meetingSpots,
          self,
          others,
          blockedPeers,
          quietMode,
          meetingPolls,
          showToast: packetShowToast,
          announcer: packetAnnouncer,
          onPollUpdated: (_poll, spot, action) => {
            controller.syncPoll(spot.id, { autoExpand: action === 'create' });
          },
          t: translate,
        });
      case 'meeting_timer':
        return applyMeetingTimerPacket(packet, {
          spots: meetingSpots,
          self,
          others,
          blockedPeers,
          quietMode,
          meetingTimers,
          showToast: packetShowToast,
          announcer: packetAnnouncer,
          nowFn: Number.isFinite(receivedAt) ? () => receivedAt : nowFn,
          t: translate,
        });
      default:
        return false;
    }
  }

  function replayBufferedState({ welcomeSnapshot = null, packets = [] } = {}) {
    if (welcomeSnapshot) {
      hydrateWelcomeSnapshot(welcomeSnapshot);
    }
    for (const entry of packets) {
      applyPacket(entry.packet, {
        allowFeedback: Boolean(entry.allowFeedback),
        receivedAt: entry.receivedAt,
      });
    }
    const zone = getActiveZone();
    if (zone) {
      controller.setActiveZone(zone);
    }
  }

  function handleLocalSlideStep(spotId, slide) {
    if (!slide) return;
    controller.syncSlide(spotId, slide);
    announcer?.announcePolite?.(formatMeetingSlideAnnouncement(slide, { t: translate }), {
      dedupeKey: MEETING_SLIDE_ANNOUNCE_KEY,
      forceRepeat: true,
    });
  }

  function reset() {
    meetingPresenters.clear();
    meetingPolls.clear();
    meetingTimers.clear();
    controller.reset();
  }

  return {
    controller,
    getSlideReaderEl: () => slideReaderEl,
    getSlideBodyEl: () => slideBodyEl,
    isSlideLockedByOther,
    setActiveZone: (zone) => controller.setActiveZone(zone),
    syncSlide: (spotId, slide) => controller.syncSlide(spotId, slide),
    syncPresenter: (spotId) => controller.syncPresenter(spotId),
    syncPoll: (spotId, opts) => controller.syncPoll(spotId, opts),
    syncTimer: (spotId) => controller.syncTimer(spotId),
    hydrateWelcomeSnapshot,
    applyPacket,
    replayBufferedState,
    handleLocalSlideStep,
    refreshLocale: () => controller.refreshLocale(),
    reset,
  };
}
