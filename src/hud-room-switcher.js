import { isAutoOverflowRoom, normalizeRoomId } from '../shared/rooms.js';
import { setFieldErrorState } from './field-error.js';
import { restoreFocusBeforeDisable, restoreFocusBeforeHide } from './focus.js';
import { HOST_MODERATION_CONTROLS_HTML, HOST_TOPIC_CONTROLS_HTML } from './hud-shell.js';
import { t } from './i18n-core.js';
import {
  closeRoomSocketGracefully,
  deriveRoomOccupancySnapshot,
  openRoomWebSocket,
} from './room-occupancy.js';
import { createRoomChipReconciler } from './room-switcher.js';

export function createHudRoomSwitcherController({
  switcherEl,
  summaryEl,
  labelEl,
  titleEl,
  formatRoomName,
  findNextOpenOverflowRoom,
  onSwitchRoom = null,
  onCancelReconnect = null,
  onSwitchFailed = null,
  onClosePopover = null,
  onPromoteSocket = null,
  onFetchRoomOccupancy = null,
  onUpdateRoomSettings = null,
  onGatherAll = null,
  onMuteAll = null,
  onLowerAllHands = null,
  onShowToast = null,
  onAnnounce = null,
  announcer = null,
  now = () => Date.now(),
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  getState,
}) {
  const byIdEl = (id) => switcherEl?.querySelector(`#${id}`) ?? null;
  const dotEl = byIdEl('hud-room-dot');
  const totalMetaEl = byIdEl('hud-room-total-meta');
  const listEl = byIdEl('hud-room-list');
  const statusEl = byIdEl('hud-room-status');
  const errorEl = byIdEl('hud-room-error');
  const formEl = byIdEl('hud-room-custom-form');
  const inputEl = byIdEl('hud-room-slug-input');
  const applyEl = byIdEl('hud-room-slug-apply');
  const customTopicEl = byIdEl('hud-room-custom-topic');
  const customPasscodeEl = byIdEl('hud-room-custom-passcode');
  const customUnlistedEl = byIdEl('hud-room-custom-unlisted');
  const passcodePromptEl = byIdEl('hud-room-passcode-prompt');
  const passcodePromptLabelEl = byIdEl('hud-room-passcode-prompt-label');
  const passcodePromptInputEl = byIdEl('hud-room-passcode-prompt-input');
  const passcodePromptSubmitEl = byIdEl('hud-room-passcode-prompt-submit');
  const passcodePromptCancelEl = byIdEl('hud-room-passcode-prompt-cancel');
  const hostControlsEl = byIdEl('hud-room-host-controls');
  const unlistedToggleEl = byIdEl('hud-room-unlisted-toggle');
  const lockToggleEl = byIdEl('hud-room-lock-toggle');
  const hostPasscodeFormEl = byIdEl('hud-room-host-passcode-form');
  const hostPasscodeInputEl = byIdEl('hud-room-host-passcode-input');
  const hostPasscodeClearEl = byIdEl('hud-room-host-passcode-clear');
  const hostPasscodeStatusEl = byIdEl('hud-room-host-passcode-status');
  const hostPasscodeErrorEl = byIdEl('hud-room-host-passcode-error');
  if (
    hostControlsEl &&
    !byIdEl('hud-room-mute-all') &&
    typeof hostControlsEl.insertAdjacentHTML === 'function'
  ) {
    hostControlsEl.insertAdjacentHTML('beforeend', HOST_MODERATION_CONTROLS_HTML);
  }
  const hostModerationLabelEl = byIdEl('hud-room-host-moderation-label');
  const gatherAllEl = byIdEl('hud-room-gather-all');
  const gatherStatusEl = byIdEl('hud-room-gather-status');
  const muteAllEl = byIdEl('hud-room-mute-all');
  const lowerAllHandsEl = byIdEl('hud-room-lower-all-hands');
  const micsLockToggleEl = byIdEl('hud-room-mics-lock-toggle');
  const chatPauseToggleEl = byIdEl('hud-room-chat-pause-toggle');
  if (
    hostControlsEl &&
    !byIdEl('hud-room-host-topic-form') &&
    typeof hostControlsEl.insertAdjacentHTML === 'function'
  ) {
    hostControlsEl.insertAdjacentHTML('beforeend', HOST_TOPIC_CONTROLS_HTML);
  }
  const hostTopicFormEl = byIdEl('hud-room-host-topic-form');
  const hostTopicLabelEl = byIdEl('hud-room-host-topic-label');
  const hostTopicInputEl = byIdEl('hud-room-host-topic-input');
  const hostTopicSaveEl = byIdEl('hud-room-host-topic-save');
  const hostTopicClearEl = byIdEl('hud-room-host-topic-clear');
  let errorState = null;
  let hostPasscodeErrorState = null;
  let pendingSwitch = null;
  let promptTargetRoomId = null;
  let passcodePromptOpener = null;
  let pendingHostPasscodeAction = null;
  let switchTokenSeq = 0;
  let gatherCooldownUntil = 0;
  let gatherCooldownTimer = null;

  function clearGatherCooldownTimer() {
    if (gatherCooldownTimer !== null) {
      clearTimeoutFn(gatherCooldownTimer);
      gatherCooldownTimer = null;
    }
  }

  function isHostUnavailableForGather() {
    const state = getState?.();
    return Boolean(state?.quietMode) || state?.selfStatus === 'busy';
  }

  function disableGatherAllButton() {
    if (!gatherAllEl) return;
    if (!gatherAllEl.disabled) {
      restoreFocusBeforeDisable(gatherAllEl, {
        doc: getDoc(),
        candidates: [muteAllEl, lowerAllHandsEl, unlistedToggleEl, summaryEl],
      });
    }
    gatherAllEl.disabled = true;
  }

  function syncGatherCooldownUI() {
    clearGatherCooldownTimer();
    const remainingMs = Math.max(0, gatherCooldownUntil - now());
    const unavailable = isHostUnavailableForGather();
    if (remainingMs > 0) {
      const seconds = Math.max(1, Math.ceil(remainingMs / 1000));
      disableGatherAllButton();
      if (gatherStatusEl) {
        gatherStatusEl.textContent = unavailable
          ? t('room.hostGatherUnavailable')
          : t('room.hostGatherCooldown', { seconds });
        gatherStatusEl.hidden = false;
      }
      const delayMs = remainingMs % 1000 || 1000;
      gatherCooldownTimer = setTimeoutFn(() => {
        gatherCooldownTimer = null;
        syncGatherCooldownUI();
      }, delayMs);
      gatherCooldownTimer?.unref?.();
      return;
    }
    gatherCooldownUntil = 0;
    if (unavailable) {
      disableGatherAllButton();
      if (gatherStatusEl) {
        gatherStatusEl.textContent = t('room.hostGatherUnavailable');
        gatherStatusEl.hidden = false;
      }
      return;
    }
    if (gatherAllEl) {
      gatherAllEl.disabled = false;
    }
    if (gatherStatusEl) {
      gatherStatusEl.hidden = true;
      gatherStatusEl.textContent = '';
    }
  }

  function clearGatherCooldown() {
    gatherCooldownUntil = 0;
    syncGatherCooldownUI();
  }

  function handleGatherCooldown(retryAfterMs) {
    const ms = Number.isFinite(retryAfterMs) ? Math.max(0, Math.ceil(retryAfterMs)) : 0;
    if (ms <= 0) {
      clearGatherCooldown();
      return;
    }
    gatherCooldownUntil = now() + ms;
    syncGatherCooldownUI();
  }

  function getDoc() {
    return switcherEl?.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
  }

  const chipReconciler = createRoomChipReconciler({
    roomList: listEl,
    focusFallback: summaryEl,
    onSelect: (roomId) => {
      switchRoom(roomId, { clearCustomInput: true });
    },
    formatRoomName,
    getFullLabel: () => t('room.chipFull'),
    getLockedLabel: () => t('room.chipLocked'),
    getPasscodeLabel: () => t('room.chipPasscode'),
    getUnlistedLabel: () => t('room.chipUnlisted'),
  });

  function resolveErrorMessage(state) {
    if (!state) return null;
    if (state.rawMessage) return state.rawMessage;
    if (state.key) return t(state.key, state.vars ?? null);
    return null;
  }

  function setError({ key = null, vars = null, rawMessage = null, announce = true } = {}) {
    errorState = key || rawMessage ? { key, vars, rawMessage } : null;
    const errorTargetInput =
      promptTargetRoomId && passcodePromptInputEl ? passcodePromptInputEl : inputEl;
    setFieldErrorState({
      input: errorTargetInput,
      errorEl,
      message: resolveErrorMessage(errorState),
      announcer,
      dedupeKey: 'hud-room-error',
      announce,
    });
  }

  function setHostPasscodeError({
    key = null,
    vars = null,
    rawMessage = null,
    announce = true,
  } = {}) {
    hostPasscodeErrorState = key || rawMessage ? { key, vars, rawMessage } : null;
    if (hostPasscodeErrorEl) {
      setFieldErrorState({
        input: hostPasscodeInputEl,
        errorEl: hostPasscodeErrorEl,
        message: resolveErrorMessage(hostPasscodeErrorState),
        announcer,
        dedupeKey: 'hud-room-host-passcode-error',
        announce,
      });
    } else if (hostPasscodeErrorState) {
      setError({ ...hostPasscodeErrorState, announce });
    }
  }

  function clearHostPasscodeError() {
    hostPasscodeErrorState = null;
    if (hostPasscodeErrorEl) {
      setFieldErrorState({
        input: hostPasscodeInputEl,
        errorEl: hostPasscodeErrorEl,
        message: null,
        announcer,
        dedupeKey: 'hud-room-host-passcode-error',
        announce: false,
      });
    }
  }

  function clearError() {
    if (passcodePromptInputEl && passcodePromptInputEl !== inputEl) {
      setFieldErrorState({
        input: passcodePromptInputEl,
        errorEl,
        message: null,
        announcer,
        dedupeKey: 'hud-room-error',
        announce: false,
      });
    }
    clearHostPasscodeError();
    setError();
  }

  function hidePasscodePrompt({ clearInputValue = true } = {}) {
    const opener = passcodePromptOpener;
    passcodePromptOpener = null;
    promptTargetRoomId = null;
    if (passcodePromptEl && !passcodePromptEl.hidden) {
      restoreFocusBeforeHide(passcodePromptEl, {
        doc: getDoc(),
        candidates: [opener, inputEl, summaryEl],
      });
    }
    if (passcodePromptEl) passcodePromptEl.hidden = true;
    if (clearInputValue && passcodePromptInputEl) passcodePromptInputEl.value = '';
  }

  function showPasscodePrompt(roomId, errorKey) {
    const active = getDoc()?.activeElement ?? null;
    const isInsidePrompt =
      Boolean(active) &&
      Boolean(passcodePromptEl) &&
      (active === passcodePromptEl ||
        (typeof passcodePromptEl.contains === 'function' && passcodePromptEl.contains(active)));
    if (active && !isInsidePrompt) {
      passcodePromptOpener = active;
    }
    promptTargetRoomId = roomId;
    if (passcodePromptLabelEl) {
      passcodePromptLabelEl.textContent = t('room.passcodePromptTitle', {
        room: formatRoomName(roomId),
      });
    }
    if (passcodePromptEl) passcodePromptEl.hidden = false;
    setError({ key: errorKey });
    passcodePromptInputEl?.focus();
  }

  function clearInput() {
    pendingHostPasscodeAction = null;
    clearHostPasscodeError();
    if (inputEl) inputEl.value = '';
    if (customTopicEl) customTopicEl.value = '';
    if (customPasscodeEl) customPasscodeEl.value = '';
    if (customUnlistedEl) customUnlistedEl.checked = false;
    if (hostPasscodeInputEl) hostPasscodeInputEl.value = '';
    hidePasscodePrompt();
  }

  function isSwitching() {
    return Boolean(pendingSwitch);
  }

  function cancelPendingSwitch({ notifyFailure = true } = {}) {
    const pending = pendingSwitch;
    pendingSwitch = null;
    pending?.cleanup?.();
    if (pending?.socket) {
      closeRoomSocketGracefully(pending.socket, false);
    }
    renderStatus();
    if (pending && notifyFailure) {
      onSwitchFailed?.();
    }
  }

  function switchRoom(nextRoomId, options = {}) {
    const { clearCustomInput = false, unlisted = false, passcode = '', topic = '' } = options;
    if (onSwitchRoom) {
      onSwitchRoom(nextRoomId, options);
      return true;
    }
    const { hasSelf, sessionName, activeRoomId, roomSummary } = getState();
    if (!hasSelf || !sessionName) return false;
    const normalized = normalizeRoomId(nextRoomId);
    if (!normalized) {
      setError({ key: 'room.customInvalid' });
      return false;
    }
    clearError();
    if (promptTargetRoomId && promptTargetRoomId !== normalized) {
      hidePasscodePrompt();
    }
    if (clearCustomInput) clearInput();
    if (normalized === activeRoomId) {
      cancelPendingSwitch();
      onClosePopover?.();
      return true;
    }
    if (roomSummary && !isAutoOverflowRoom(normalized)) {
      const target = roomSummary.rooms.find((r) => r.id === normalized);
      if (target?.locked) {
        setError({ key: 'room.lockedError' });
        return false;
      }
      if (target && target.players >= target.capacity) {
        setError({
          key: 'room.customFullNotice',
          vars: {
            room: formatRoomName(normalized),
            players: target.players,
            capacity: target.capacity,
          },
        });
        return false;
      }
    }
    cancelPendingSwitch({ notifyFailure: false });
    onCancelReconnect?.();
    switchTokenSeq += 1;
    const token = switchTokenSeq;
    const connection = openRoomWebSocket(normalized);
    const cleanup = () => {
      connection.removeEventListener('open', onOpen);
      connection.removeEventListener('close', onClose);
      connection.removeEventListener('message', onMessage);
    };
    pendingSwitch = { targetRoomId: normalized, socket: connection, token, cleanup };
    renderStatus();

    const isPending = () => pendingSwitch?.token === token && pendingSwitch.socket === connection;
    const fail = ({ key = null, rawMessage = null, passcodePromptKey = null } = {}) => {
      cleanup();
      pendingSwitch = null;
      if (passcodePromptKey && passcodePromptEl) {
        showPasscodePrompt(normalized, passcodePromptKey);
      } else {
        setError(key ? { key } : rawMessage ? { rawMessage } : { key: 'room.switchFailed' });
      }
      renderStatus();
      if (switcherEl?.open) onFetchRoomOccupancy?.();
      else {
        const toastMsg = key ? t(key) : rawMessage || t('room.switchFailed');
        onShowToast?.(t('room.switchSummary'), toastMsg);
      }
      onSwitchFailed?.();
    };
    const onOpen = () => {
      if (!isPending()) {
        cleanup();
        connection.close();
        return;
      }
      const joinPayload = { type: 'join', name: sessionName };
      if (unlisted) joinPayload.unlisted = true;
      if (passcode) joinPayload.passcode = passcode;
      if (topic) joinPayload.topic = topic;
      connection.send(JSON.stringify(joinPayload));
    };
    const onClose = () => {
      if (isPending()) fail();
    };
    const onMessage = (event) => {
      if (!isPending() || event.data instanceof ArrayBuffer) return;
      const packet = JSON.parse(event.data);
      if (packet.type === 'welcome') {
        cleanup();
        pendingSwitch = null;
        hidePasscodePrompt();
        onPromoteSocket?.(connection, normalized, packet);
      } else if (packet.type === 'error') {
        cleanup();
        connection.close();
        if (packet.code === 'passcode_required') {
          fail({
            key: 'room.passcodeRequired',
            passcodePromptKey: 'room.passcodeRequired',
          });
        } else if (packet.code === 'invalid_passcode') {
          fail({
            key: 'room.invalidPasscode',
            passcodePromptKey: 'room.invalidPasscode',
          });
        } else if (packet.code === 'room_locked') {
          fail({ key: 'room.lockedError' });
        } else if (packet.code === 'kicked_by_host') {
          fail({ key: 'room.kickedError' });
        } else {
          fail({ rawMessage: packet.message || null });
        }
      }
    };
    connection.addEventListener('open', onOpen);
    connection.addEventListener('close', onClose);
    connection.addEventListener('message', onMessage);
    return true;
  }

  function handleRoomSwitched({ roomId, autoOverflowed }) {
    clearGatherCooldown();
    clearInput();
    clearError();
    render();
    const roomTitle = formatRoomName(roomId);
    onShowToast?.(
      autoOverflowed
        ? t('toast.overflowJoinedTitle', { room: roomTitle })
        : t('toast.roomSwitchedTitle', { room: roomTitle }),
      autoOverflowed ? t('toast.overflowJoinedDetail') : t('toast.roomSwitchedDetail'),
    );
    onAnnounce?.(t('toast.roomSwitchedTitle', { room: roomTitle }), 'room-switch');
  }

  function renderHostControls(activeRoomId, roomSettings, { announceHostPasscode = false } = {}) {
    if (!hostControlsEl) return;
    const isHostInCustom = !isAutoOverflowRoom(activeRoomId) && Boolean(roomSettings?.isHost);
    if (!isHostInCustom && !hostControlsEl.hidden) {
      restoreFocusBeforeHide(hostControlsEl, {
        doc: getDoc(),
        candidates: [inputEl, summaryEl],
      });
    }
    hostControlsEl.hidden = !isHostInCustom;
    if (!isHostInCustom) {
      pendingHostPasscodeAction = null;
      clearGatherCooldown();
      clearHostPasscodeError();
      return;
    }
    const isUnlisted = Boolean(roomSettings?.unlisted);
    const isLocked = Boolean(roomSettings?.locked);
    const isMicsLocked = Boolean(roomSettings?.micsLocked);
    const isChatPaused = Boolean(roomSettings?.chatPaused);
    const hasPasscode = Boolean(roomSettings?.hasPasscode);
    const currentTopic = typeof roomSettings?.topic === 'string' ? roomSettings.topic : '';
    if (unlistedToggleEl) {
      unlistedToggleEl.setAttribute('aria-pressed', String(isUnlisted));
      unlistedToggleEl.classList.toggle('is-active', isUnlisted);
    }
    if (lockToggleEl) {
      lockToggleEl.setAttribute('aria-pressed', String(isLocked));
      lockToggleEl.classList.toggle('is-active', isLocked);
    }
    if (hostPasscodeClearEl) {
      if (!hasPasscode && !hostPasscodeClearEl.hidden) {
        restoreFocusBeforeHide(hostPasscodeClearEl, {
          doc: getDoc(),
          candidates: [hostPasscodeInputEl, lockToggleEl, summaryEl],
        });
      }
      hostPasscodeClearEl.hidden = !hasPasscode;
    }
    if (hostPasscodeStatusEl) {
      hostPasscodeStatusEl.hidden = !hasPasscode;
    }
    if (announceHostPasscode && pendingHostPasscodeAction) {
      if (pendingHostPasscodeAction === 'save' && hasPasscode) {
        pendingHostPasscodeAction = null;
        clearHostPasscodeError();
        if (hostPasscodeInputEl) hostPasscodeInputEl.value = '';
        announcer?.announcePolite(t('room.hostPasscodeSaved'), {
          dedupeKey: 'hud-room-host-passcode',
          forceRepeat: true,
        });
      } else if (pendingHostPasscodeAction === 'clear' && !hasPasscode) {
        pendingHostPasscodeAction = null;
        clearHostPasscodeError();
        if (hostPasscodeInputEl) hostPasscodeInputEl.value = '';
        announcer?.announcePolite(t('room.hostPasscodeCleared'), {
          dedupeKey: 'hud-room-host-passcode',
          forceRepeat: true,
        });
      }
    }
    if (hostTopicLabelEl) {
      hostTopicLabelEl.textContent = t('room.hostTopicLabel');
    }
    if (hostTopicInputEl) {
      hostTopicInputEl.placeholder = t('room.hostTopicPlaceholder');
      if (globalThis.document?.activeElement !== hostTopicInputEl) {
        hostTopicInputEl.value = currentTopic;
      }
    }
    if (hostTopicSaveEl) {
      hostTopicSaveEl.textContent = t('room.hostTopicSave');
    }
    if (hostTopicClearEl) {
      hostTopicClearEl.textContent = t('room.hostTopicClear');
      if (!currentTopic && !hostTopicClearEl.hidden) {
        restoreFocusBeforeHide(hostTopicClearEl, {
          doc: getDoc(),
          candidates: [hostTopicInputEl, hostTopicSaveEl, summaryEl],
        });
      }
      hostTopicClearEl.hidden = !currentTopic;
    }
    if (hostModerationLabelEl) {
      hostModerationLabelEl.textContent = t('room.hostModerationLabel');
    }
    if (gatherAllEl) {
      gatherAllEl.textContent = t('room.hostGatherAll');
    }
    if (muteAllEl) {
      muteAllEl.textContent = t('room.hostMuteAll');
    }
    if (lowerAllHandsEl) {
      lowerAllHandsEl.textContent = t('room.hostLowerAllHands');
    }
    if (micsLockToggleEl) {
      micsLockToggleEl.textContent = t('room.hostMicsLockToggle');
      micsLockToggleEl.setAttribute('aria-pressed', String(isMicsLocked));
      micsLockToggleEl.classList.toggle('is-active', isMicsLocked);
    }
    if (chatPauseToggleEl) {
      chatPauseToggleEl.textContent = t('room.hostChatPauseToggle');
      chatPauseToggleEl.setAttribute('aria-pressed', String(isChatPaused));
      chatPauseToggleEl.classList.toggle('is-active', isChatPaused);
    }
    syncGatherCooldownUI();
  }

  function renderStatus({ announce = true } = {}) {
    if (!statusEl) return;
    const state = getState();
    const pendingTargetRoomId = pendingSwitch?.targetRoomId ?? state.pendingTargetRoomId ?? null;
    const { roomSummary, roomFetchFailed } = state;
    const switching = Boolean(pendingTargetRoomId);
    if (applyEl) {
      if (switching && !applyEl.disabled) {
        restoreFocusBeforeDisable(applyEl, {
          doc: getDoc(),
          candidates: [inputEl, summaryEl],
        });
      }
      applyEl.disabled = switching;
    }
    if (passcodePromptSubmitEl) {
      if (switching && !passcodePromptSubmitEl.disabled) {
        restoreFocusBeforeDisable(passcodePromptSubmitEl, {
          doc: getDoc(),
          candidates: [passcodePromptCancelEl, passcodePromptInputEl, summaryEl],
        });
      }
      passcodePromptSubmitEl.disabled = switching;
    }
    let statusText = '';
    if (switching) {
      statusText = t('room.switchingTo', {
        room: formatRoomName(pendingTargetRoomId),
      });
    } else if (!roomSummary && switcherEl?.open) {
      statusText = roomFetchFailed ? t('room.unavailable') : t('room.checking');
    }
    if (statusText) {
      statusEl.textContent = statusText;
      statusEl.hidden = false;
      if (announce) {
        announcer?.announcePolite(statusText, { dedupeKey: 'hud-room-status' });
      }
    } else {
      statusEl.hidden = true;
      statusEl.textContent = '';
      announcer?.resetKey('hud-room-status');
    }
  }

  function render({ announce = true, announceHostPasscode = false } = {}) {
    const { activeRoomId, roomSummary, roomFetchFailed, roomSettings, localOccupancy } = getState();
    const label = formatRoomName(activeRoomId);
    if (labelEl) labelEl.textContent = label;
    if (titleEl) titleEl.textContent = label;
    renderHostControls(activeRoomId, roomSettings, { announceHostPasscode });
    if (promptTargetRoomId && passcodePromptLabelEl) {
      passcodePromptLabelEl.textContent = t('room.passcodePromptTitle', {
        room: formatRoomName(promptTargetRoomId),
      });
    }
    const snapshot =
      roomSummary && (dotEl || listEl)
        ? deriveRoomOccupancySnapshot({
            roomSummary,
            activeRoomId,
            findNextOpenOverflowRoom,
            includeOverflow: Boolean(listEl),
            localOccupancy: localOccupancy ?? null,
            roomSettings: roomSettings ?? null,
          })
        : null;
    if (dotEl) {
      if (!roomSummary) {
        dotEl.dataset.state = roomSettings?.locked
          ? 'locked'
          : roomFetchFailed && switcherEl?.open
            ? 'offline'
            : 'open';
      } else {
        dotEl.dataset.state = snapshot.dotState;
      }
    }
    renderStatus({ announce });
    if (errorState) {
      const errorTargetInput =
        promptTargetRoomId && passcodePromptInputEl ? passcodePromptInputEl : inputEl;
      setFieldErrorState({
        input: errorTargetInput,
        errorEl,
        message: resolveErrorMessage(errorState),
        announcer,
        dedupeKey: 'hud-room-error',
        announce: false,
      });
    }
    if (hostPasscodeErrorState && hostPasscodeErrorEl) {
      setFieldErrorState({
        input: hostPasscodeInputEl,
        errorEl: hostPasscodeErrorEl,
        message: resolveErrorMessage(hostPasscodeErrorState),
        announcer,
        dedupeKey: 'hud-room-host-passcode-error',
        announce: false,
      });
    }
    if (!listEl) return;
    if (!snapshot) {
      if (totalMetaEl) totalMetaEl.hidden = true;
      return;
    }
    const { byId, current, chipRooms } = snapshot;
    if (totalMetaEl) {
      const summaryCurrent = byId.get(activeRoomId) ?? null;
      const totalRooms = roomSummary.rooms.length + (summaryCurrent ? 0 : 1);
      const totalPlayers =
        roomSummary.totalPlayers +
        (summaryCurrent ? current.players - summaryCurrent.players : current.players);
      totalMetaEl.textContent =
        totalRooms > 1
          ? t('room.totalOnline', {
              total: Math.max(0, totalPlayers),
              rooms: totalRooms,
            })
          : t('room.occupancyOnline', {
              players: current.players,
              capacity: current.capacity,
            });
      totalMetaEl.hidden = false;
    }
    chipReconciler.render(chipRooms, activeRoomId);
  }

  formEl?.addEventListener('submit', (event) => {
    event.preventDefault();
    const normalized = normalizeRoomId(inputEl.value);
    if (!normalized) {
      setError({ key: 'room.customInvalid' });
      inputEl.focus();
      return;
    }
    inputEl.value = normalized;
    const unlisted = Boolean(customUnlistedEl?.checked);
    const passcode = customPasscodeEl?.value?.trim() ?? '';
    const topic = customTopicEl?.value?.trim() ?? '';
    const switchOpts = {};
    if (unlisted) switchOpts.unlisted = true;
    if (passcode) switchOpts.passcode = passcode;
    if (topic) switchOpts.topic = topic;
    switchRoom(normalized, switchOpts);
  });

  passcodePromptEl?.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!promptTargetRoomId) return;
    const passcode = passcodePromptInputEl?.value?.trim() ?? '';
    if (!passcode) {
      setError({ key: 'room.passcodeRequired' });
      passcodePromptInputEl?.focus();
      return;
    }
    switchRoom(promptTargetRoomId, { passcode });
  });

  passcodePromptCancelEl?.addEventListener('click', () => {
    hidePasscodePrompt();
    clearError();
  });

  passcodePromptInputEl?.addEventListener('input', () => {
    if (!errorEl?.hidden || passcodePromptInputEl.hasAttribute('aria-invalid')) {
      clearError();
    }
  });

  unlistedToggleEl?.addEventListener('click', () => {
    const current = Boolean(getState()?.roomSettings?.unlisted);
    onUpdateRoomSettings?.({ unlisted: !current });
  });

  lockToggleEl?.addEventListener('click', () => {
    const current = Boolean(getState()?.roomSettings?.locked);
    onUpdateRoomSettings?.({ locked: !current });
  });

  gatherAllEl?.addEventListener('click', () => {
    if (gatherCooldownUntil > now() || isHostUnavailableForGather()) return;
    onGatherAll?.();
  });

  muteAllEl?.addEventListener('click', () => {
    onMuteAll?.();
  });

  lowerAllHandsEl?.addEventListener('click', () => {
    onLowerAllHands?.();
  });

  micsLockToggleEl?.addEventListener('click', () => {
    const current = Boolean(getState()?.roomSettings?.micsLocked);
    onUpdateRoomSettings?.({ micsLocked: !current });
  });

  chatPauseToggleEl?.addEventListener('click', () => {
    const current = Boolean(getState()?.roomSettings?.chatPaused);
    onUpdateRoomSettings?.({ chatPaused: !current });
  });

  hostPasscodeFormEl?.addEventListener('submit', (event) => {
    event.preventDefault();
    const passcode = hostPasscodeInputEl?.value?.trim() ?? '';
    if (!passcode) return;
    clearHostPasscodeError();
    pendingHostPasscodeAction = 'save';
    onUpdateRoomSettings?.({ passcode });
  });

  hostPasscodeInputEl?.addEventListener('input', () => {
    if (!hostPasscodeErrorEl?.hidden || hostPasscodeInputEl.hasAttribute('aria-invalid')) {
      clearHostPasscodeError();
    }
  });

  hostPasscodeClearEl?.addEventListener('click', () => {
    clearHostPasscodeError();
    pendingHostPasscodeAction = 'clear';
    onUpdateRoomSettings?.({ passcode: null });
    if (hostPasscodeInputEl) hostPasscodeInputEl.value = '';
  });

  hostTopicFormEl?.addEventListener('submit', (event) => {
    event.preventDefault();
    const topic = hostTopicInputEl?.value?.trim() ?? '';
    onUpdateRoomSettings?.({ topic });
  });

  hostTopicClearEl?.addEventListener('click', () => {
    onUpdateRoomSettings?.({ topic: '' });
    if (hostTopicInputEl) hostTopicInputEl.value = '';
  });

  inputEl?.addEventListener('input', () => {
    if (!errorEl.hidden || inputEl.hasAttribute('aria-invalid')) {
      clearError();
    }
  });

  function handleRoomSettingsUpdated() {
    render({ announce: false, announceHostPasscode: true });
  }

  function handleRoomSettingsRejected(packet = null) {
    pendingHostPasscodeAction = null;
    const key =
      packet?.reason === 'rate_limited'
        ? 'room.hostPasscodeRateLimited'
        : 'room.hostPasscodeRateLimited';
    setHostPasscodeError({ key });
  }

  render({ announce: false });

  return {
    render,
    renderStatus,
    clearError,
    clearInput,
    switchRoom,
    cancelPendingSwitch,
    isSwitching,
    handleRoomSwitched,
    handleRoomSettingsUpdated,
    handleRoomSettingsRejected,
    handleGatherCooldown,
  };
}
