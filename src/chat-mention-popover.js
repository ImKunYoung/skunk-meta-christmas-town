import { mountTemplateRoot } from './hud-template-mount.js';

export const CHAT_MENTION_POPOVER_HTML = `<div id="chat-mention-popover" class="chat-mention-popover" role="listbox" aria-label="Mention a visitor" data-i18n-aria-label="chat.mentionSuggestionsAria" data-world-wheel-ignore="true" hidden></div>`;

export function mountChatMentionPopover(chatForm = null, doc = document) {
  return mountTemplateRoot({
    container: chatForm,
    containerId: 'chat-form',
    existingId: 'chat-mention-popover',
    html: CHAT_MENTION_POPOVER_HTML,
    anchorId: 'chat-image-input',
    fallbackAnchorIds: ['chat-input'],
    doc,
  });
}
