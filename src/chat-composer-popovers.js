import {
  applyMentionSelection,
  CHAT_MAX_LENGTH,
  filterMentionCandidates,
  findMentionQuery,
  insertEmojiAtCursor,
  renderMentionSuggestions,
  updateMentionActiveOption,
} from './chat-mention-autocomplete.js';
import { createDeferredLoader } from './deferred-loader.js';
import { getFocusableWithin, restoreFocusBeforeHide } from './focus.js';

function mentionCandidatesEqual(prev, next) {
  if (prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i += 1) {
    if (
      prev[i].id !== next[i].id ||
      prev[i].name !== next[i].name ||
      prev[i].color !== next[i].color ||
      prev[i].kind !== next[i].kind ||
      prev[i].description !== next[i].description
    ) {
      return false;
    }
  }
  return true;
}

export function createChatComposerPopoversController(bridge) {
  const {
    chatInput,
    chatLog,
    chatForm = null,
    chatEmojiToggle,
    overlayManager,
    others,
    blockedPeers,
    getSelf,
    getChatChannel = null,
    t = null,
    isChatInputComposing,
    handleLocalChatInput,
    isChatScrollScheduled,
    isChatLogNearBottom,
    scheduleChatScrollToBottom,
    getLocale = null,
    applyStaticLocale = null,
    onEmojiPopoverMounted = null,
    doc = document,
  } = bridge;

  let chatMentionPopover = null;
  let chatEmojiPopover = null;
  let pendingEmojiPopoverOpen = false;
  let mentionCandidates = [];
  let mentionRange = null;
  let mentionActiveIndex = 0;
  let mentionScrollRafId = null;
  let pendingMentionScrollId = '';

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

  function isMentionPopoverOpen() {
    return Boolean(
      chatMentionPopover && !chatMentionPopover.hidden && mentionCandidates.length > 0,
    );
  }

  function isEmojiPopoverOpen() {
    return Boolean((chatEmojiPopover && !chatEmojiPopover.hidden) || pendingEmojiPopoverOpen);
  }

  function getChatMentionPopover() {
    return chatMentionPopover;
  }

  const ensureChatMentionPopover = createDeferredLoader(
    () =>
      Promise.all([import('./chat-mention-popover.css'), import('./chat-mention-popover.js')]).then(
        ([, { mountChatMentionPopover }]) => {
          if (!chatMentionPopover) {
            chatMentionPopover = mountChatMentionPopover(chatForm, doc);
            if (chatMentionPopover && getLocale?.() !== 'en') {
              applyStaticLocale?.(chatMentionPopover);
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

  const ensureChatEmojiPopover = createDeferredLoader(
    () =>
      Promise.all([import('./chat-emoji-popover.css'), import('./chat-emoji-popover.js')]).then(
        ([, { mountChatEmojiPopover }]) => {
          if (!chatEmojiPopover) {
            chatEmojiPopover = mountChatEmojiPopover(chatForm, doc);
            if (chatEmojiPopover && getLocale?.() !== 'en') {
              applyStaticLocale?.(chatEmojiPopover);
            }
            onEmojiPopoverMounted?.(chatEmojiPopover);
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
      const activeEl = doc.getElementById(activeId);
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
      const activeEl = doc.getElementById(targetId);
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

  function renderMentionPopover() {
    if (!chatMentionPopover) return;
    if (mentionCandidates.length === 0) {
      closeMentionPopover();
      return;
    }
    const clamped = Math.max(0, Math.min(mentionCandidates.length - 1, mentionActiveIndex));
    mentionActiveIndex = clamped;
    const activeId = renderMentionSuggestions(chatMentionPopover, mentionCandidates, clamped, doc);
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
    const activeId = updateMentionActiveOption(chatMentionPopover, previousIndex, clamped, doc);
    if (!activeId) {
      renderMentionPopover();
      return;
    }
    syncMentionActiveDescendant(activeId);
  }

  function updateMentionAutocomplete() {
    const self = getSelf();
    const composing = isChatInputComposing();
    if (!self || composing || chatInput.disabled) {
      if (!composing) closeMentionPopover();
      return;
    }
    const cursor = chatInput.selectionStart ?? chatInput.value.length;
    const range = findMentionQuery(chatInput.value, cursor);
    if (!range) {
      closeMentionPopover();
      return;
    }
    const channel = typeof getChatChannel === 'function' ? getChatChannel() : null;
    const candidates = filterMentionCandidates(others, range.query, {
      blockedPeers,
      selfId: self.id,
      channel,
      t: typeof t === 'function' ? t : null,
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

  function handleMentionKeyDown(event) {
    if (!isMentionPopoverOpen()) return false;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      event.stopPropagation();
      const prevIndex = mentionActiveIndex;
      const nextIndex = (prevIndex + 1) % mentionCandidates.length;
      updateMentionSelectionInPlace(prevIndex, nextIndex);
      return true;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      const prevIndex = mentionActiveIndex;
      const nextIndex = (prevIndex - 1 + mentionCandidates.length) % mentionCandidates.length;
      updateMentionSelectionInPlace(prevIndex, nextIndex);
      return true;
    }
    if (event.key === 'Enter' && event.shiftKey) {
      closeMentionPopover();
      return false;
    }
    if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      selectMentionCandidate(mentionActiveIndex);
      return true;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeMentionPopover();
      return true;
    }
    return false;
  }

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
            doc,
            candidates: [deleteBtn, ...focusCandidates],
          });
        }
        confirmBar.remove();
      }
      if (restoreFocus && reactBar) {
        restoreFocusBeforeHide(reactBar, {
          doc,
          candidates: focusCandidates,
        });
      }
      child.classList.remove('is-react-open');
      trigger?.setAttribute('aria-expanded', 'false');
      closed = true;
    }
    return closed;
  }

  function handleChatReactTriggerClick(reactTrigger) {
    const line = reactTrigger?.closest?.('li[data-message-id]');
    if (!line) return;
    const wasNearBottom = isChatScrollScheduled() || isChatLogNearBottom();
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
  }

  function handleDocumentPointerDown(event) {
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
  }

  const handleEmojiFocusOut = (event) => {
    if (!chatEmojiPopover || chatEmojiPopover.hidden) return;
    const next = event.relatedTarget;
    if (!(next instanceof Node)) return;
    if (chatEmojiPopover.contains(next) || chatEmojiToggle?.contains(next)) return;
    overlayManager.close('chat-emoji-popover', { reason: 'programmatic', restoreFocus: false });
  };
  chatEmojiToggle?.addEventListener('focusout', handleEmojiFocusOut);

  return {
    isMentionPopoverOpen,
    isEmojiPopoverOpen,
    getChatMentionPopover,
    closeMentionPopover,
    updateMentionAutocomplete,
    selectMentionCandidate,
    handleMentionKeyDown,
    applyEmojiPopoverState,
    setEmojiPopoverOpen,
    hasOpenChatReactBar,
    closeOpenChatReactBars,
    handleChatReactTriggerClick,
    handleDocumentPointerDown,
    destroy: () => {
      cancelMentionScroll();
    },
  };
}
