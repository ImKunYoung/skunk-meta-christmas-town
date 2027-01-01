import './chat-recipient-picker.css';
import { MAX_GROUP_DM_RECIPIENTS } from '../shared/chat-dm.js';
import { projectVisitorAvailability } from '../shared/presence.js';

export function createChatRecipientPickerController({
  chatTargetWrap,
  chatTargetChips,
  chatDmAdd,
  chatInput,
  getSelf,
  getOthers,
  getBlockedPeers,
  getRecipients,
  onAddRecipient,
  onRemoveRecipient,
  t,
}) {
  let popover = null;
  let listEl = null;
  let limitEl = null;
  let openerEl = null;

  function ensurePopover() {
    if (popover) return popover;
    if (!chatTargetWrap || typeof document === 'undefined') return null;

    popover = document.createElement('div');
    popover.id = 'chat-recipient-popover';
    popover.className = 'chat-recipient-popover';
    popover.setAttribute('role', 'dialog');
    popover.setAttribute('aria-label', t('chat.dmPickerAria'));
    popover.setAttribute('data-world-wheel-ignore', 'true');
    popover.hidden = true;

    const header = document.createElement('div');
    header.className = 'chat-recipient-popover-header';
    const title = document.createElement('span');
    title.className = 'chat-recipient-popover-title';
    title.textContent = t('chat.dmPickerTitle');
    limitEl = document.createElement('span');
    limitEl.id = 'chat-recipient-popover-limit';
    limitEl.className = 'chat-recipient-popover-limit';
    header.append(title, limitEl);

    listEl = document.createElement('div');
    listEl.id = 'chat-recipient-popover-list';
    listEl.className = 'chat-recipient-popover-list';
    listEl.setAttribute('role', 'group');
    listEl.setAttribute('aria-label', t('chat.dmPickerTitle'));

    popover.append(header, listEl);
    chatTargetWrap.prepend(popover);

    listEl.addEventListener('change', (event) => {
      const checkbox = event.target?.closest?.('.chat-recipient-option-check');
      if (!checkbox) return;
      const recipientId = checkbox.dataset.recipientId;
      if (!recipientId) return;
      if (checkbox.checked) {
        const peer = getOthers().get(recipientId);
        if (peer) onAddRecipient(peer);
      } else {
        onRemoveRecipient(recipientId, { announce: true });
      }
      if (isOpen()) {
        renderPopover();
        const escaped =
          typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
            ? CSS.escape(recipientId)
            : recipientId;
        const nextCheckbox = listEl.querySelector(
          `.chat-recipient-option-check[data-recipient-id="${escaped}"]`,
        );
        nextCheckbox?.focus?.({ preventScroll: true });
      }
    });

    popover.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close({ restoreFocus: true });
      }
    });

    return popover;
  }

  function isOpen() {
    return Boolean(popover && !popover.hidden);
  }

  function syncExpanded(open) {
    const val = String(Boolean(open));
    chatDmAdd?.setAttribute?.('aria-expanded', val);
    const inlineAdd = chatTargetChips?.querySelector?.('#chat-target-add');
    inlineAdd?.setAttribute?.('aria-expanded', val);
  }

  function renderChips(recipients) {
    if (!chatTargetChips) return;
    const others = getOthers();
    const frag = document.createDocumentFragment();
    for (const rec of recipients) {
      const liveName = others.get(rec.id)?.name || rec.name;
      const chip = document.createElement('span');
      chip.className = 'chat-recipient-chip';
      chip.setAttribute('role', 'listitem');
      chip.dataset.recipientId = rec.id;
      const nameSpan = document.createElement('span');
      nameSpan.className = 'chat-recipient-chip-name';
      nameSpan.textContent = liveName;
      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'chat-recipient-chip-remove';
      removeBtn.dataset.removeRecipientId = rec.id;
      removeBtn.textContent = '×';
      removeBtn.setAttribute('aria-label', t('chat.dmRemoveRecipientAria', { name: liveName }));
      chip.append(nameSpan, removeBtn);
      frag.append(chip);
    }
    if (recipients.length < MAX_GROUP_DM_RECIPIENTS) {
      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.id = 'chat-target-add';
      addBtn.className = 'chat-target-add target-min';
      addBtn.setAttribute('aria-haspopup', 'dialog');
      addBtn.setAttribute('aria-controls', 'chat-recipient-popover');
      addBtn.setAttribute('aria-expanded', String(isOpen()));
      addBtn.setAttribute('aria-label', t('chat.dmAddRecipientAria'));
      addBtn.textContent = t('chat.dmAddRecipient');
      frag.append(addBtn);
    }
    chatTargetChips.replaceChildren(frag);
  }

  function renderPopover() {
    const el = ensurePopover();
    if (!el || !listEl) return;
    const selectedIds = new Set(getRecipients().map((r) => r.id));
    const atLimit = selectedIds.size >= MAX_GROUP_DM_RECIPIENTS;
    if (limitEl) {
      limitEl.textContent = atLimit
        ? t('chat.dmPickerLimit', { max: MAX_GROUP_DM_RECIPIENTS })
        : `${selectedIds.size}/${MAX_GROUP_DM_RECIPIENTS}`;
    }
    const self = getSelf();
    const blockedPeers = getBlockedPeers();
    const candidates = [...getOthers().values()]
      .filter((peer) => peer?.id && (!self || peer.id !== self.id) && !blockedPeers.has(peer.id))
      .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
    const frag = document.createDocumentFragment();
    if (candidates.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'chat-recipient-popover-empty';
      empty.textContent = t('chat.dmPickerEmpty');
      frag.append(empty);
    } else {
      for (const peer of candidates) {
        const isChecked = selectedIds.has(peer.id);
        const availability = projectVisitorAvailability(peer, { blockedPeers });
        const canSelect = isChecked || (availability.canMessage && !atLimit);
        const label = document.createElement('label');
        label.className = canSelect ? 'chat-recipient-option' : 'chat-recipient-option is-disabled';
        const main = document.createElement('span');
        main.className = 'chat-recipient-option-main';
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.className = 'chat-recipient-option-check';
        checkbox.checked = isChecked;
        checkbox.disabled = !canSelect;
        checkbox.dataset.recipientId = peer.id;
        const nameEl = document.createElement('span');
        nameEl.className = 'chat-recipient-option-name';
        nameEl.textContent = peer.name;
        main.append(checkbox, nameEl);
        const dot = document.createElement('span');
        dot.className = 'chat-recipient-option-dot';
        dot.setAttribute('aria-hidden', 'true');
        label.append(main, dot);
        frag.append(label);
      }
    }
    listEl.replaceChildren(frag);
  }

  function open(opener = null) {
    const el = ensurePopover();
    if (!el) return;
    openerEl = opener ?? document.activeElement;
    renderPopover();
    el.hidden = false;
    syncExpanded(true);
    const firstInput = listEl?.querySelector?.('input:not(:disabled)');
    firstInput?.focus?.({ preventScroll: true });
  }

  function close({ restoreFocus = false } = {}) {
    if (!popover || popover.hidden) return;
    popover.hidden = true;
    syncExpanded(false);
    if (restoreFocus) {
      const fallback =
        (openerEl && !openerEl.hidden ? openerEl : null) ??
        chatTargetChips?.querySelector?.('#chat-target-add') ??
        (!chatDmAdd?.hidden ? chatDmAdd : null) ??
        chatInput;
      fallback?.focus?.({ preventScroll: true });
    }
    openerEl = null;
  }

  function toggle(opener = null) {
    if (isOpen()) {
      close({ restoreFocus: true });
    } else {
      open(opener);
    }
  }

  function handleDocumentPointerDown(event) {
    if (
      isOpen() &&
      popover &&
      !popover.contains(event.target) &&
      event.target !== chatDmAdd &&
      !chatDmAdd?.contains?.(event.target) &&
      !event.target?.closest?.('#chat-target-add')
    ) {
      close({ restoreFocus: false });
    }
  }

  function syncPresence() {
    if (isOpen()) renderPopover();
  }

  return {
    getElement: () => popover,
    isOpen,
    open,
    close,
    toggle,
    renderChips,
    renderPopover,
    syncPresence,
    handleDocumentPointerDown,
  };
}
