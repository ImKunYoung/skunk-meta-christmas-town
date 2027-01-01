import { findFocusableChatLineControl } from './chat-format.js';
import {
  findAdjacentEntry,
  focusElement,
  preserveFocusAcrossUpdate,
  restoreFocusBeforeHide,
} from './focus.js';
import { t } from './i18n-core.js';

export function createChatPinnedBarController(bridge) {
  const {
    doc = typeof document !== 'undefined' ? document : null,
    chatBody,
    chatTabpanel,
    chatLog,
    chatInput,
    chatChannels,
    chatTabsController,
    roomSettings = null,
    chatQuery = '',
    chatLogDirty = false,
    getRoomSettings,
    getChatQuery,
    getChatLogDirty,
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
  } = bridge;

  let chatPinnedBar = doc?.getElementById?.('chat-pinned-bar') ?? null;
  let chatPinnedBadge = null;
  let chatPinnedJumpLatest = null;
  let chatPinnedLatestText = null;
  let chatPinnedUnpinLatest = null;
  let chatPinnedToggle = null;
  let chatPinnedList = null;
  let pinnedBarExpanded = false;
  let chatJumpHighlightTimer = null;
  let chatJumpHighlightedLine = null;

  function ensurePinnedBarDom() {
    if (!chatPinnedBar && chatBody) {
      chatPinnedBar = document.createElement('div');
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
    const headerEl = document.createElement('div');
    headerEl.className = 'chat-pinned-header';

    chatPinnedJumpLatest = document.createElement('button');
    chatPinnedJumpLatest.type = 'button';
    chatPinnedJumpLatest.id = 'chat-pinned-jump-latest';
    chatPinnedJumpLatest.className = 'chat-pinned-summary target-min';
    chatPinnedJumpLatest.addEventListener('click', () => {
      const messageId = chatPinnedJumpLatest.dataset?.messageId;
      if (messageId) jumpToChatMessage(messageId);
    });

    chatPinnedBadge = document.createElement('span');
    chatPinnedBadge.className = 'chat-pinned-badge';

    chatPinnedLatestText = document.createElement('span');
    chatPinnedLatestText.id = 'chat-pinned-latest-text';
    chatPinnedLatestText.className = 'chat-pinned-latest-text';

    chatPinnedJumpLatest.append(chatPinnedBadge, chatPinnedLatestText);

    chatPinnedUnpinLatest = document.createElement('button');
    chatPinnedUnpinLatest.type = 'button';
    chatPinnedUnpinLatest.id = 'chat-pinned-unpin-latest';
    chatPinnedUnpinLatest.className = 'chat-pinned-unpin target-min';
    chatPinnedUnpinLatest.textContent = '×';
    chatPinnedUnpinLatest.hidden = true;
    chatPinnedUnpinLatest.addEventListener('click', () => {
      const messageId = chatPinnedUnpinLatest.dataset?.messageId;
      if (messageId) sendChatPin(messageId, false);
    });

    chatPinnedToggle = document.createElement('button');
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

    chatPinnedList = document.createElement('ol');
    chatPinnedList.id = 'chat-pinned-list';
    chatPinnedList.className = 'chat-pinned-list';
    chatPinnedList.setAttribute('data-world-wheel-ignore', 'true');
    chatPinnedList.hidden = true;

    chatPinnedBar.append(headerEl, chatPinnedList);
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
    const activeRoomSettings =
      typeof getRoomSettings === 'function' ? getRoomSettings() : roomSettings;
    const isHost = Boolean(activeRoomSettings?.isHost);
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
    const activeChatQuery = typeof getChatQuery === 'function' ? getChatQuery() : chatQuery;
    if (typeof activeChatQuery === 'string' && activeChatQuery.trim()) {
      clearChatSearch();
    }
    const activeTab = chatChannels.getActiveTab();
    const isLogDirty = typeof getChatLogDirty === 'function' ? getChatLogDirty() : chatLogDirty;
    if (activeTab !== 'all' && activeTab !== entry.channel) {
      chatTabsController.setActiveTab(entry.channel, { focus: false, notify: false });
      applyChatTabSelection(entry.channel, { announce: false });
    } else if (isLogDirty) {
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

  return {
    renderPinnedMessagesBar,
    jumpToChatMessage,
    resetExpanded: () => {
      pinnedBarExpanded = false;
    },
  };
}
