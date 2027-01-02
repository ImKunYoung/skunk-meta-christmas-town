import { mountTemplateRoot } from './hud-template-mount.js';

const svgSym = (id, body) => `<symbol id="icon-${id}" viewBox="0 0 24 24">${body}</symbol>`;
const svgPath = (d, w = 1.6, extra = ' stroke-linecap="round" stroke-linejoin="round"') =>
  `<path d="${d}" fill="none" stroke="currentColor" stroke-width="${w}"${extra}/>`;
const svgCircle = (cx, cy, r, w = 1.6) =>
  w === 0
    ? `<circle cx="${cx}" cy="${cy}" r="${r}" fill="currentColor"/>`
    : `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="currentColor" stroke-width="${w}"/>`;

export const HUD_SVG_SYMBOLS_HTML = [
  svgSym('chat', svgPath('M3 4h18v12H9l-6 4Zm4 5h10M7 12h6', 1.5)),
  svgSym(
    'emoji',
    svgCircle(12, 12, 9) +
      svgCircle(9, 10, 1.1, 0) +
      svgCircle(15, 10, 1.1, 0) +
      svgPath('M8.5 14.2a4.2 4.2 0 0 0 7 0', 1.6, ' stroke-linecap="round"'),
  ),
  `<symbol id="icon-mic-muted" viewBox="0 0 24 24">${svgPath('M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0Zm-3 6v1a6 6 0 0 0 12 0v-1m-6 7v4m-3 0h6', 1.5, ' stroke-linecap="round"')}${svgPath('M3 3l18 18', 2, ' stroke-linecap="round"')}</symbol>`,
  svgSym('voice', svgPath('M4 9v6h4l5 4V5L8 9H4Zm11.5 1a4 4 0 0 1 0 4m2.5-6.5a7.5 7.5 0 0 1 0 9')),
  svgSym(
    'speaking',
    svgPath('M4 10v4m4-7v10m4-13v16m4-12v8m4-5v2', 1.8, ' stroke-linecap="round"'),
  ),
  svgSym(
    'music',
    svgPath(
      'M9 18V6l11-2v12M9 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Zm11-2a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z',
    ),
  ),
  svgSym(
    'compass',
    svgPath(
      'M12 2a10 10 0 1 1-.001 20.001A10 10 0 0 1 12 2Zm4.5 5.5-2.6 6.4-6.4 2.6 2.6-6.4Z',
      1.5,
    ),
  ),
  `<symbol id="icon-respawn" viewBox="0 0 24 24">${svgPath('M9 14 4 9l5-5', 1.7)}${svgPath('M20 20v-7a4 4 0 0 0-4-4H4', 1.7)}</symbol>`,
  svgSym(
    'home',
    svgPath('M3 10.5 12 3l9 7.5', 1.7) + svgPath('M5.5 9.5V20h13V9.5M9.5 20v-6h5v6', 1.7),
  ),
  svgSym('plus', svgPath('M12 5v14M5 12h14', 1.8, ' stroke-linecap="round"')),
  svgSym('minus', svgPath('M5 12h14', 1.8, ' stroke-linecap="round"')),
  svgSym('chevron-up', svgPath('m6 15 6-6 6 6', 1.9)),
  svgSym('chevron-down', svgPath('m6 9 6 6 6-6', 1.9)),
  svgSym('chevron-left', svgPath('m15 6-6 6 6 6', 1.9)),
  svgSym('chevron-right', svgPath('m9 6 6 6-6 6', 1.9)),
  svgSym('check', svgCircle(12, 12, 9, 1.7) + svgPath('m8.5 12.2 2.4 2.4 4.8-5.1', 1.8)),
  svgSym('circle', svgCircle(12, 12, 9, 1.5)),
  svgSym(
    'keys',
    '<rect x="2.5" y="5.5" width="19" height="13" rx="2.2" fill="none" stroke="currentColor" stroke-width="1.6"/>' +
      svgPath(
        'M6.5 9.5h1m3 0h1m3 0h1m3 0h1M6.5 12.5h1m3 0h1m3 0h1m3 0h1M8 15.5h8',
        1.6,
        ' stroke-linecap="round"',
      ),
  ),
  svgSym(
    'link',
    svgPath(
      'M10 14a4.5 4.5 0 0 0 6.36 0l2.83-2.83a4.5 4.5 0 0 0-6.36-6.36L11.2 6.44M14 10a4.5 4.5 0 0 0-6.36 0l-2.83 2.83a4.5 4.5 0 0 0 6.36 6.36l1.63-1.63',
    ),
  ),
  svgSym('expand', svgPath('M14 4h6v6M10 20H4v-6M20 4l-6.5 6.5M4 20l6.5-6.5', 1.7)),
  svgSym('close', svgPath('M6 6l12 12M18 6 6 18', 1.8)),
  svgSym(
    'search',
    svgCircle(11, 11, 6.8, 1.8) + svgPath('m16.2 16.2 4.3 4.3', 1.8, ' stroke-linecap="round"'),
  ),
  svgSym(
    'sliders',
    svgPath('M4 6h16M4 12h16M4 18h16', 1.6, ' stroke-linecap="round"') +
      svgCircle(9, 6, 2, 0) +
      svgCircle(15, 12, 2, 0) +
      svgCircle(11, 18, 2, 0),
  ),
  svgSym(
    'camera-view',
    svgPath(
      'M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z',
      1.6,
      ' stroke-linejoin="round"',
    ) + svgCircle(12, 12, 2.8),
  ),
  svgSym(
    'photo',
    svgPath(
      'M4 8.5A2.5 2.5 0 0 1 6.5 6H8l1.4-2h5.2L16 6h1.5A2.5 2.5 0 0 1 20 8.5v9a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5Z',
      1.6,
      ' stroke-linejoin="round"',
    ) + svgCircle(12, 13, 3.4),
  ),
  svgSym(
    'orbit',
    svgPath(
      'M20 12a8 8 0 0 1-13.66 5.66M4 12a8 8 0 0 1 13.66-5.66',
      1.6,
      ' stroke-linecap="round"',
    ) +
      svgPath('M16.5 4.5 18 6.5l-2.4.6M7.5 19.5 6 17.5l2.4-.6') +
      svgCircle(12, 12, 2.3),
  ),
  svgSym(
    'timer',
    '<line x1="10" y1="2.5" x2="14" y2="2.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><line x1="12" y1="13.5" x2="15.2" y2="10.3" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>' +
      svgCircle(12, 13.5, 7.5, 1.7),
  ),
  svgSym(
    'copy',
    '<rect x="8.5" y="8.5" width="12" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>' +
      svgPath(
        'M5.5 15.5h-1A1.5 1.5 0 0 1 3 14V4.5A1.5 1.5 0 0 1 4.5 3H14a1.5 1.5 0 0 1 1.5 1.5v1',
        1.7,
      ),
  ),
  svgSym(
    'help',
    svgCircle(12, 12, 9) +
      svgPath('M9.6 9.4a2.5 2.5 0 0 1 4.8.9c0 1.6-2.4 2-2.4 3.4', 1.6, ' stroke-linecap="round"') +
      svgCircle(12, 17, 1, 0),
  ),
  svgSym(
    'quiet',
    '<path d="M20.2 14.8A8.5 8.5 0 0 1 9.2 3.8a8.5 8.5 0 1 0 11 11Z" fill="currentColor" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>',
  ),
  svgSym(
    'bell',
    svgPath('M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9', 1.7) +
      svgPath('M13.73 21a2 2 0 0 1-3.46 0', 1.7),
  ),
  svgSym(
    'door',
    svgPath('M5 20V5.5A1.5 1.5 0 0 1 6.5 4h9A1.5 1.5 0 0 1 17 5.5V20M3 20h18') +
      svgCircle(13.5, 12, 1.1, 0),
  ),
  svgSym(
    'hand',
    svgPath(
      'M18 11.5V6a1.5 1.5 0 0 0-3 0v4.5m0-5.5V4.5a1.5 1.5 0 0 0-3 0V10m0-4.5a1.5 1.5 0 0 0-3 0v6.5m0-3.5a1.5 1.5 0 0 0-3 0V14a6 6 0 0 0 12 0v-2.5Z',
      1.7,
    ),
  ),
  svgSym(
    'megaphone',
    svgPath(
      'M4 10.5v3a1.5 1.5 0 0 0 1.5 1.5H7l2.2 4.5a1 1 0 0 0 1.8-.8L9.6 15H11l8 3.5v-13L11 9H5.5A1.5 1.5 0 0 0 4 10.5Z',
    ) + svgPath('M21 9.5a3.5 3.5 0 0 1 0 5', 1.6, ' stroke-linecap="round"'),
  ),
].join('\n');

export const HUD_SHELL_HTML = `<section id="hud" aria-labelledby="hud-title" hidden>
<div class="hud-top">
<header class="top-bar">
<div class="brand plaque">
<div class="brand-icon"><svg aria-hidden="true"><use href="#icon-skull"/></svg></div>
<div><h1 id="hud-title" class="brand-title" tabindex="-1" data-i18n="hud.brandTitle">Land of the Dead</h1><div class="eyebrow world-label" lang="es">TIERRA DE LOS MUERTOS</div></div>
</div>
<div class="presence">
<details id="hud-room-switcher" class="plaque hud-room-switcher presence-card">
<summary id="hud-room-trigger">
<svg class="hud-room-icon" viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-door"/></svg>
<span id="hud-room-dot" class="room-dot" data-state="open" aria-hidden="true"></span>
<span id="hud-room-label" class="hud-room-label" data-i18n="room.mainName">Main District</span>
<span class="hud-room-presence-sep" aria-hidden="true">·</span>
<span id="presence-dot" class="online-dot" data-presence="active" aria-hidden="true"></span>
<span id="presence-count">1</span> <span id="presence-label">visitor</span>
<span id="presence-status-pill" class="presence-badge" aria-hidden="true" hidden></span>
<span id="presence-hand-badge" class="presence-hand-badge" hidden><svg class="presence-hand-icon" viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-hand"/></svg><span id="presence-hand-count" aria-hidden="true">0</span><span id="presence-hand-sr" class="sr-only"></span></span>
<span id="presence-status-sr" class="sr-only">Status: Active</span>
<span id="hud-room-knock-badge" class="hud-room-knock-badge" hidden><svg class="hud-room-knock-icon" viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-bell"/></svg><span id="hud-room-knock-count" aria-hidden="true">0</span><span id="hud-room-knock-sr" class="sr-only"></span></span>
<span id="connection-poor-badge" class="connection-poor-badge" aria-hidden="true" hidden></span>
<svg class="hud-room-chevron" viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-chevron-down"/></svg>
</summary>
<div id="hud-room-switcher-status" class="hud-popover-status hud-popover-status-room" role="status" aria-live="polite" data-state="loading">
<span class="hud-popover-spinner" aria-hidden="true"></span>
<span class="hud-popover-status-text" data-i18n="room.loadingPopover">Loading room switcher…</span>
<button type="button" id="hud-room-switcher-retry" class="hud-popover-retry target-min" data-i18n="hud.popoverRetry" aria-label="Retry opening room switcher" data-i18n-aria-label="room.retryLoadAria" hidden>Retry</button>
</div>
</details>
<button id="hud-invite-btn" type="button" class="plaque hud-invite-btn" aria-haspopup="dialog" aria-label="Invite — share link and QR code" data-i18n-aria-label="hud.inviteAria" title="Invite — share link and QR code" data-i18n-title="hud.inviteAria">
<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-link"/></svg>
<span id="hud-invite-label" data-i18n="hud.invite">Invite</span>
</button>
<div class="audio-quick-group" role="group" aria-label="Quick audio controls" data-i18n-aria-label="hud.quickAudioAria">
<button id="voice-toggle" type="button" class="plaque button-quiet" data-state="on" aria-pressed="true" title="Voice" data-i18n-title="hud.voice">
<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-voice"/><path class="voice-slash" d="M3 3l18 18" fill="none" stroke="currentColor" stroke-width="2"/></svg>
<span id="voice-label" data-i18n="hud.voice">Voice</span>
</button>
<button id="mic-toggle" type="button" class="plaque button-quiet" data-state="off" aria-pressed="false" title="Mic" data-i18n-title="hud.mic">
<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-mic"/><path class="mic-slash" d="M3 3l18 18" fill="none" stroke="currentColor" stroke-width="2"/></svg>
<span id="mic-label" data-i18n="hud.mic">Mic</span>
</button>
<button id="megaphone-toggle" type="button" class="plaque button-quiet megaphone-toggle" data-state="off" aria-pressed="false" title="Megaphone" data-i18n-title="hud.megaphone" aria-label="Megaphone — broadcast voice room-wide" data-i18n-aria-label="hud.megaphoneAria" hidden>
<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-megaphone"/></svg>
<span id="megaphone-label" data-i18n="hud.megaphone">Megaphone</span>
</button>
<button id="camera-toggle" type="button" class="plaque button-quiet" data-state="off" aria-pressed="false" title="Camera" data-i18n-title="hud.webcam">
<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="6.5" width="13" height="11" rx="2.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="m16 10 5-2.6v9.2L16 14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path class="camera-slash" d="M3 3l18 18" fill="none" stroke="currentColor" stroke-width="2"/></svg>
<span id="camera-label" data-i18n="hud.webcam">Camera</span>
</button>
<button id="captions-toggle" type="button" class="plaque button-quiet captions-toggle" data-state="off" aria-pressed="false" aria-label="Live captions CC" data-i18n-aria-label="hud.captionsToggleAria" title="Live captions" data-i18n-title="hud.liveCaptions">
<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="5" width="19" height="14" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10.2 10.2a2.2 2.2 0 1 0 0 3.6m6.2-3.6a2.2 2.2 0 1 0 0 3.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
<span id="captions-label" data-i18n="hud.captionsShort">CC</span>
</button>
<button id="ghost-toggle" type="button" class="plaque button-quiet ghost-toggle" data-state="off" aria-pressed="false" aria-label="Ghost — hold to pass through silently" data-i18n-aria-label="hud.ghostHoldAria" title="Hold G for Ghost pass-through" data-i18n-title="hud.ghostHoldTitle">
<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 20v-9a6 6 0 1 1 12 0v9l-3-2-3 2-3-2-3 2Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><circle cx="10" cy="10.5" r="1" fill="currentColor"/><circle cx="14" cy="10.5" r="1" fill="currentColor"/></svg>
<span id="ghost-label" data-i18n="hud.ghost">Ghost</span>
</button>
</div>
<details id="audio-settings" class="plaque audio-settings settings-menu">
<summary aria-label="Settings" data-i18n-aria-label="hud.settingsAria">
<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-sliders"/></svg>
<span class="audio-settings-label" data-i18n="hud.settings">Settings</span>
</summary>
<div id="audio-settings-status" class="hud-popover-status hud-popover-status-settings" role="status" aria-live="polite" data-state="loading">
<span class="hud-popover-spinner" aria-hidden="true"></span>
<span class="hud-popover-status-text" data-i18n="settings.loadingPopover">Loading settings…</span>
<button type="button" id="audio-settings-retry" class="hud-popover-retry target-min" data-i18n="hud.popoverRetry" aria-label="Retry opening settings" data-i18n-aria-label="settings.retryLoadAria" hidden>Retry</button>
</div>
</details>
<button id="leave" type="button" class="plaque button-quiet" title="Leave" data-i18n-title="hud.leave"><span data-i18n="hud.leave">Leave</span> <svg aria-hidden="true"><use href="#icon-arrow"/></svg></button>
</div>
</header>
<section id="webcam-bubble-strip" class="webcam-bubble-strip" role="region" aria-label="Nearby webcam videos" data-i18n-aria-label="webcam.stripAria" data-expanded="false" hidden></section>
<div id="hud-stack" class="hud-stack" role="region" aria-label="Status notices" data-i18n-aria-label="hud.stackAria">
<div class="hud-location-row">
<div class="location plaque"><svg aria-hidden="true"><use href="#icon-spark"/></svg><span id="location">Marigold Bridge</span></div>
<button id="quick-jump-trigger" type="button" class="plaque quick-jump-trigger target-min" aria-haspopup="dialog" aria-expanded="false" aria-label="Open Quick Jump" data-i18n-aria-label="quickJump.openAria" title="Quick Jump (Cmd/Ctrl+K)" data-i18n-title="quickJump.openTitle">
<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-search"/></svg>
</button>
</div>
<div id="ghost-mode-pill" class="ghost-mode-pill plaque" hidden>
<span class="ghost-mode-dot" aria-hidden="true"></span>
<span id="ghost-mode-label" class="ghost-mode-label" data-i18n="hud.ghostPill">Ghost pass-through · Release G</span>
</div>
<div id="private-zone-badge" class="private-zone-badge plaque" hidden>
<span class="private-zone-dot" aria-hidden="true"></span>
<span id="private-zone-label" class="private-zone-label"></span>
</div>
<div id="spotlight-zone-badge" class="spotlight-zone-badge plaque" hidden>
<span class="spotlight-zone-dot" aria-hidden="true"></span>
<span id="spotlight-zone-label" class="spotlight-zone-label"></span>
<button id="spotlight-leave-btn" type="button" class="spotlight-leave-btn target-min" data-i18n="voice.leaveSpotlight" hidden>Leave spotlight</button>
</div>
<p id="mic-status" class="plaque"></p>
</div>
</div>
<div class="hud-bottom-center">
<div id="emote-self-badge" class="emote-self-badge plaque" hidden></div>
<div id="prompt-stack" class="prompt-stack">
<div id="prompt-status" class="sr-only" role="status" aria-live="polite" aria-atomic="true"></div>
<div id="transit-eta" class="transit-eta plaque" hidden></div>
<div id="prompt-bar" class="prompt-bar" hidden>
<button id="spot-action" type="button" class="spot-action plaque" hidden></button>
<button id="spot-cycle" type="button" class="spot-cycle plaque" hidden></button>
</div>
</div>
<div class="emote-bar plaque reflow-row" id="emote-bar" role="group" aria-label="Avatar emotes" data-i18n-aria-label="emote.barAria">
<button type="button" class="emote-btn reflow-btn" data-emote="wave" aria-label="Wave 1" data-i18n-aria-label="emote.waveAria" aria-keyshortcuts="1" data-i18n-title="emote.waveAria" title="Wave 1"><span class="emote-icon" aria-hidden="true">👋</span><kbd aria-hidden="true">1</kbd></button>
<button type="button" class="emote-btn reflow-btn" data-emote="clap" aria-label="Clap 2" data-i18n-aria-label="emote.clapAria" aria-keyshortcuts="2" data-i18n-title="emote.clapAria" title="Clap 2"><span class="emote-icon" aria-hidden="true">👏</span><kbd aria-hidden="true">2</kbd></button>
<button type="button" class="emote-btn reflow-btn" data-emote="cheer" aria-label="Cheer 3" data-i18n-aria-label="emote.cheerAria" aria-keyshortcuts="3" data-i18n-title="emote.cheerAria" title="Cheer 3"><span class="emote-icon" aria-hidden="true">🎉</span><kbd aria-hidden="true">3</kbd></button>
<button type="button" class="emote-btn reflow-btn" data-emote="heart" aria-label="Heart 4" data-i18n-aria-label="emote.heartAria" aria-keyshortcuts="4" data-i18n-title="emote.heartAria" title="Heart 4"><span class="emote-icon" aria-hidden="true">❤️</span><kbd aria-hidden="true">4</kbd></button>
<button type="button" id="dance-btn" class="emote-btn emote-dance-btn reflow-btn" data-emote="dance" aria-pressed="false" aria-label="Dance Z" data-i18n-aria-label="emote.danceAria" aria-keyshortcuts="z" data-i18n-title="emote.danceAria" title="Dance Z"><span class="emote-icon" aria-hidden="true">💃</span><kbd aria-hidden="true">Z</kbd></button>
<button type="button" class="emote-btn reflow-btn" data-emote="confetti" aria-label="Confetti 6" data-i18n-aria-label="emote.confettiAria" aria-keyshortcuts="6" data-i18n-title="emote.confettiAria" title="Confetti 6"><span class="emote-icon" aria-hidden="true">🎊</span><kbd aria-hidden="true">6</kbd></button>
<button type="button" id="emote-picker-toggle" class="emote-btn emote-picker-toggle reflow-btn" aria-expanded="false" aria-haspopup="dialog" aria-controls="emote-picker-popover" aria-label="More reactions" data-i18n-aria-label="emote.pickerToggleAria" title="More reactions" data-i18n-title="emote.pickerToggleAria"><svg aria-hidden="true"><use href="#icon-emoji"/></svg></button>
<div id="emote-picker-popover" class="emote-picker-popover" role="dialog" aria-label="Emoji reactions" data-i18n-aria-label="emote.pickerAria" hidden></div>
<button type="button" class="emote-btn emote-hand-btn reflow-btn" id="raise-hand-btn" data-action="raise-hand" aria-pressed="false" aria-label="Raise hand 5" data-i18n-aria-label="emote.raiseHandAria" aria-keyshortcuts="5" data-i18n-title="emote.raiseHandAria" title="Raise hand 5"><svg class="emote-hand-icon" viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-hand"/></svg><span id="raise-hand-label" class="emote-hand-label" data-i18n="emote.raiseHand">Raise hand</span> <kbd aria-hidden="true">5</kbd></button>
</div>
<div class="controls plaque" role="group" aria-label="Movement controls" data-i18n-aria-label="controls.ariaLabel"><span id="walk-hint"><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> <span data-i18n="controls.walk">walk</span></span> <b>·</b> <kbd>←</kbd><kbd>→</kbd> <span data-i18n="controls.turn">turn</span> <b>·</b> <kbd>PgUp</kbd><kbd>PgDn</kbd><kbd>Home</kbd> <span data-i18n="controls.tilt">tilt</span> <b>·</b> <kbd>Shift</kbd> <span data-i18n="controls.run">run</span> <b>·</b> <span id="click-walk-hint" class="controls-highlight"><kbd><span data-i18n="controls.clickGround">Click ground</span></kbd> <span data-i18n="controls.walk">walk</span></span> <span id="interact-hint" data-char-shortcut-hint><b>·</b> <kbd>E</kbd> <span data-i18n="controls.interact">interact</span></span> <span data-char-shortcut-hint><b>·</b> <kbd>1</kbd>–<kbd>4</kbd> <span data-i18n="controls.emote">emote</span></span> <span data-char-shortcut-hint><b>·</b> <kbd>Z</kbd> <span data-i18n="controls.dance">dance</span></span> <span data-char-shortcut-hint><b>·</b> <kbd>6</kbd> <span data-i18n="controls.confetti">confetti</span></span> <span data-char-shortcut-hint><b>·</b> <kbd>5</kbd> <span data-i18n="controls.raiseHand">raise hand</span></span> <span data-char-shortcut-hint><b>·</b> <kbd>C</kbd> <span data-i18n="controls.view">view</span></span> <span data-char-shortcut-hint><b>·</b> <kbd>P</kbd> <span data-i18n="controls.photo">photo</span></span> <span data-char-shortcut-hint><b>·</b> <span id="ghost-hint"><span data-i18n="controls.hold">Hold</span> <kbd>G</kbd> <span data-i18n="controls.ghost">ghost</span></span></span> <span data-char-shortcut-hint><b>·</b> <span id="mic-hint"><kbd>V</kbd> <span data-i18n="controls.mute">mute</span></span></span> <span data-char-shortcut-hint><b>·</b> <kbd>M</kbd> <span data-i18n="controls.map">map</span></span> <b>·</b> <span id="look-hint">Drag to look</span> <b>·</b> <kbd>Enter</kbd> <span data-i18n="controls.chat">chat</span></div>
</div>
<div class="side-panels">
<div class="chat plaque">
<header>
<h2><svg aria-hidden="true"><use href="#icon-chat"/></svg> <span data-i18n="chat.title">Plaza chat</span> <span id="chat-unread" class="chat-unread reflow-pill" hidden>0</span></h2>
<div class="chat-header-actions">
<button type="button" class="chat-alert-toggle target-min" id="chat-alert-toggle" aria-haspopup="dialog" aria-expanded="false" data-state="on" aria-label="Chat alerts on" data-i18n-aria-label="chat.alertOnTitle" title="Chat alerts on" data-i18n-title="chat.alertOnTitle"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-bell"/><path class="chat-alert-slash" d="M3 3l18 18" fill="none" stroke="currentColor" stroke-width="2"/></svg></button>
<button type="button" class="collapse target-min" id="chat-toggle" aria-controls="chat-body" aria-expanded="true" aria-label="Hide chat">−</button>
</div>
</header>
<div id="chat-body">
<div id="chat-room-topic" class="chat-room-topic" role="region" aria-label="Pinned room notice" data-i18n-aria-label="chat.roomTopicAria" hidden>
<span class="chat-room-topic-label" data-i18n="chat.roomTopicLabel">Notice</span>
<p id="chat-room-topic-text" class="chat-room-topic-text"></p>
<button type="button" id="chat-room-topic-dismiss" class="chat-room-topic-dismiss target-min" aria-label="Dismiss pinned room notice" data-i18n-aria-label="chat.roomTopicDismissAria" title="Dismiss pinned room notice" data-i18n-title="chat.roomTopicDismissAria">×</button>
</div>
<div id="chat-tabs" class="chat-tabs" role="tablist" aria-label="Chat channels" data-i18n-aria-label="chat.tabsAria">
<button type="button" id="chat-tab-all" class="chat-tab is-active" role="tab" aria-selected="true" aria-controls="chat-tabpanel" tabindex="0" data-chat-tab="all">
<span class="chat-tab-label" data-i18n="chat.tabAll">All</span>
</button>
<button type="button" id="chat-tab-room" class="chat-tab" role="tab" aria-selected="false" aria-controls="chat-tabpanel" tabindex="-1" data-chat-tab="room">
<span class="chat-tab-label" data-i18n="chat.tabRoom">Room</span>
<span id="chat-tab-room-draft" class="chat-tab-draft" aria-hidden="true" data-i18n="chat.draftBadge" hidden>Draft</span>
<span id="chat-tab-room-badge" class="chat-tab-badge" aria-hidden="true" hidden>0</span>
</button>
<button type="button" id="chat-tab-nearby" class="chat-tab" role="tab" aria-selected="false" aria-controls="chat-tabpanel" tabindex="-1" data-chat-tab="nearby">
<span id="chat-tab-nearby-label" class="chat-tab-label" data-i18n="chat.tabNearby">Nearby</span>
<span id="chat-tab-nearby-draft" class="chat-tab-draft" aria-hidden="true" data-i18n="chat.draftBadge" hidden>Draft</span>
<span id="chat-tab-nearby-badge" class="chat-tab-badge" aria-hidden="true" hidden>0</span>
</button>
<button type="button" id="chat-tab-dm" class="chat-tab" role="tab" aria-selected="false" aria-controls="chat-tabpanel" tabindex="-1" data-chat-tab="dm">
<span class="chat-tab-label" data-i18n="chat.tabDm">DMs</span>
<span id="chat-tab-dm-draft" class="chat-tab-draft" aria-hidden="true" data-i18n="chat.draftBadge" hidden>Draft</span>
<span id="chat-tab-dm-badge" class="chat-tab-badge" aria-hidden="true" hidden>0</span>
</button>
</div>
<div class="search-field chat-search">
<svg class="search-field-icon" viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-search"/></svg>
<input
id="chat-search"
type="search"
class="search-field-input"
placeholder="Search messages…"
data-i18n-placeholder="chat.searchPlaceholder"
aria-label="Search messages"
data-i18n-aria-label="chat.searchAria"
autocomplete="off"
spellcheck="false"
/>
<button
id="chat-search-clear"
type="button"
class="search-field-clear"
aria-label="Clear message search"
data-i18n-aria-label="chat.searchClearAria"
hidden
>
<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-close"/></svg>
</button>
</div>
<div id="chat-dm-threads" class="chat-dm-threads" role="group" aria-label="Direct message threads" data-i18n-aria-label="chat.dmThreadsAria" hidden></div>
<div id="chat-tabpanel" class="chat-log-wrap" role="tabpanel" aria-labelledby="chat-tab-all">
<p id="chat-empty" data-i18n="chat.empty">Say hello to the other side.</p>
<ol id="chat-log" aria-label="Chat messages" data-i18n-aria-label="chat.logAria" aria-live="polite" tabindex="0"></ol>
<button type="button" id="chat-jump-latest" class="chat-jump-latest target-min" hidden></button>
</div>
<p id="chat-typing" class="chat-typing" hidden></p>
<div id="chat-dm-prompt-row" class="chat-dm-prompt-row">
<p id="chat-dm-prompt" class="chat-dm-prompt" data-i18n="chat.dmPrompt" hidden>Pick a visitor from the roster or click Reply on a DM.</p>
<button type="button" id="chat-dm-add" class="chat-target-add target-min" aria-expanded="false" aria-haspopup="dialog" aria-controls="chat-recipient-popover" aria-label="Add DM recipients" data-i18n-aria-label="chat.dmAddRecipientAria" data-i18n="chat.dmAddRecipient" hidden>+ Add</button>
</div>
<div id="chat-target-wrap" class="chat-target-wrap">
<div id="chat-target" class="chat-target" hidden>
<div id="chat-target-chips" class="chat-target-chips" role="list" aria-label="DM recipients" data-i18n-aria-label="chat.dmRecipientsAria"></div>
<span id="chat-target-label" class="chat-target-label sr-only"></span>
<button type="button" id="chat-target-clear" class="chat-target-clear target-min" aria-label="Return to public chat" data-i18n-aria-label="chat.targetClearAria">×</button>
</div>
</div>
<div id="chat-scope" class="chat-scope reflow-row" role="group" aria-label="Chat audience" data-i18n-aria-label="chat.scopeAria">
<span id="chat-scope-label" class="chat-scope-label" data-i18n="chat.scopeLabel">Send to</span>
<div id="chat-scope-pills" class="chat-scope-pills">
<button type="button" id="chat-scope-room" class="chat-scope-btn reflow-btn" data-chat-scope="room" aria-pressed="true" data-i18n="chat.scopeRoom">Room</button>
<button type="button" id="chat-scope-nearby" class="chat-scope-btn reflow-btn" data-chat-scope="nearby" aria-pressed="false">Nearby (0)</button>
</div>
<span id="chat-scope-status" class="chat-scope-status" hidden><span id="chat-scope-status-text" aria-hidden="true"></span><span id="chat-scope-status-sr" class="sr-only"></span></span>
</div>
<div id="chat-outbox" class="chat-outbox" role="region" aria-label="Offline outbox" data-i18n-aria-label="chat.outboxAria" hidden></div>
<form id="chat-form" autocomplete="off">
<input id="chat-image-input" type="file" accept="image/png,image/jpeg,image/webp,.pdf,.txt,.md,.csv,.json,.docx,.xlsx,.pptx" hidden />
<textarea id="chat-input" rows="1" data-world-wheel-ignore="true" aria-autocomplete="list" aria-haspopup="listbox" aria-controls="chat-mention-popover" aria-label="Message" data-i18n-aria-label="chat.inputAria" placeholder="Write a message…" data-i18n-placeholder="chat.inputPlaceholder" maxlength="1000"></textarea>
<button type="button" id="chat-attach-btn" class="chat-attach-btn" aria-label="Attach file or image (images, PDF, or documents)" data-i18n-aria-label="chat.attachImageAria" title="Attach file or image" data-i18n-title="chat.attachImageTitle"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21.44 11.05 12.25 20.24a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
<button type="button" id="chat-emoji-toggle" class="chat-emoji-toggle" aria-expanded="false" aria-haspopup="dialog" aria-controls="chat-emoji-popover" aria-label="Insert emoji" data-i18n-aria-label="chat.emojiToggleAria" title="Insert emoji" data-i18n-title="chat.emojiToggleAria"><svg aria-hidden="true"><use href="#icon-emoji"/></svg></button>
<button type="submit" aria-label="Send message" data-i18n-aria-label="chat.sendAria" title="Send message" data-i18n-title="chat.sendAria"><svg aria-hidden="true"><use href="#icon-arrow"/></svg></button>
</form>
<p id="chat-status" role="status" aria-live="polite"></p>
</div>
</div>
<aside id="route-card" class="route plaque" aria-label="District map" data-i18n-aria-label="map.ariaLabel">
<div class="route-header">
<div class="eyebrow route-caption"><svg aria-hidden="true"><use href="#icon-compass"/></svg> <span data-i18n="map.caption">DISTRICT MAP</span></div>
<button id="map-toggle" type="button" class="map-toggle target-min" aria-label="Open District Map (M)" data-i18n-aria-label="map.openAria" title="Open District Map (M)" data-i18n-title="map.openAria" aria-haspopup="dialog" aria-expanded="false">
<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-expand"/></svg>
</button>
</div>
<svg id="district-plan" class="route-map" aria-hidden="true">
<g transform="scale(1 -1)">
<g id="map-regions"></g>
<g id="map-visitors"></g>
<g id="map-waypoint"></g>
<path id="map-aim" d="M -2.5 3.9 L 0 7.1 L 2.5 3.9"/>
<circle id="map-marker" r="3.2"/>
</g>
</svg>
<span id="route-name" lang="es">Puente de Flores</span>
<span id="route-waypoint" class="route-waypoint" hidden></span>
</aside>
</div>
<span class="reticle" aria-hidden="true"></span>
</section>`;

function mountHudIcons(doc = document) {
  const iconLibrary = doc.querySelector?.('.icon-library') ?? null;
  if (!iconLibrary) return false;
  if (iconLibrary.dataset?.hudIconsMounted === 'true' || doc.getElementById('icon-chat')) {
    return false;
  }
  const svgWrap =
    typeof doc.createElementNS === 'function'
      ? doc.createElementNS('http://www.w3.org/2000/svg', 'svg')
      : doc.createElement('svg');
  svgWrap.innerHTML = HUD_SVG_SYMBOLS_HTML;
  while (svgWrap.firstChild) {
    iconLibrary.append(svgWrap.firstChild);
  }
  if (iconLibrary.dataset) {
    iconLibrary.dataset.hudIconsMounted = 'true';
  }
  return true;
}

export function mountHudShell(container = null, doc = document) {
  mountHudIcons(doc);

  const hudRoot = mountTemplateRoot({
    container,
    containerId: 'app',
    fallbackToBody: true,
    existingId: 'hud',
    html: HUD_SHELL_HTML,
    anchorId: 'webgl-notice',
    doc,
  });

  return { hudRoot };
}
