export const CHAT_EMOJI_POPOVER_HTML = `<div id="chat-emoji-popover" class="chat-emoji-popover" role="dialog" aria-label="Emoji picker" data-i18n-aria-label="chat.emojiPickerAria" hidden>
  <div class="chat-emoji-grid">
    <button type="button" class="chat-emoji-item" data-emoji="👋" aria-label="Waving hand" data-i18n-aria-label="chat.emojiWaveAria">👋</button>
    <button type="button" class="chat-emoji-item" data-emoji="👏" aria-label="Clapping hands" data-i18n-aria-label="chat.emojiClapAria">👏</button>
    <button type="button" class="chat-emoji-item" data-emoji="🎉" aria-label="Party popper" data-i18n-aria-label="chat.emojiPartyAria">🎉</button>
    <button type="button" class="chat-emoji-item" data-emoji="❤️" aria-label="Red heart" data-i18n-aria-label="chat.emojiHeartAria">❤️</button>
    <button type="button" class="chat-emoji-item" data-emoji="😊" aria-label="Smiling face" data-i18n-aria-label="chat.emojiSmileAria">😊</button>
    <button type="button" class="chat-emoji-item" data-emoji="😂" aria-label="Face with tears of joy" data-i18n-aria-label="chat.emojiLaughAria">😂</button>
    <button type="button" class="chat-emoji-item" data-emoji="🔥" aria-label="Fire" data-i18n-aria-label="chat.emojiFireAria">🔥</button>
    <button type="button" class="chat-emoji-item" data-emoji="✨" aria-label="Sparkles" data-i18n-aria-label="chat.emojiSparklesAria">✨</button>
    <button type="button" class="chat-emoji-item" data-emoji="🎄" aria-label="Christmas tree" data-i18n-aria-label="chat.emojiTreeAria">🎄</button>
    <button type="button" class="chat-emoji-item" data-emoji="🎸" aria-label="Guitar" data-i18n-aria-label="chat.emojiGuitarAria">🎸</button>
    <button type="button" class="chat-emoji-item" data-emoji="🌮" aria-label="Taco" data-i18n-aria-label="chat.emojiTacoAria">🌮</button>
    <button type="button" class="chat-emoji-item" data-emoji="☕" aria-label="Coffee" data-i18n-aria-label="chat.emojiCoffeeAria">☕</button>
  </div>
</div>`;

export function mountChatEmojiPopover(chatForm = null, doc = document) {
  const target = chatForm ?? doc.getElementById('chat-form');
  if (!target) return null;
  let root = doc.getElementById('chat-emoji-popover');
  if (!root) {
    const tpl = doc.createElement('template');
    tpl.innerHTML = CHAT_EMOJI_POPOVER_HTML;
    root = tpl.content.firstElementChild ?? null;
    if (root) {
      const submitBtn = target.querySelector?.('button[type="submit"]') ?? null;
      if (
        submitBtn &&
        submitBtn.parentNode === target &&
        typeof target.insertBefore === 'function'
      ) {
        target.insertBefore(root, submitBtn);
      } else {
        target.append(root);
      }
    }
  }
  return root;
}
