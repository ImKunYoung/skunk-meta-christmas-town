import { mountTemplateRoot } from './hud-template-mount.js';

export const HUD_SVG_SYMBOLS_HTML = `<symbol id="icon-chat" viewBox="0 0 24 24">
  <path d="M3 4h18v12H9l-6 4Zm4 5h10M7 12h6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
</symbol>
<symbol id="icon-emoji" viewBox="0 0 24 24">
  <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.6"/>
  <circle cx="9" cy="10" r="1.1" fill="currentColor"/>
  <circle cx="15" cy="10" r="1.1" fill="currentColor"/>
  <path d="M8.5 14.2a4.2 4.2 0 0 0 7 0" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
</symbol>
<symbol id="icon-mic-muted" viewBox="0 0 24 24">
  <path d="M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0Zm-3 6v1a6 6 0 0 0 12 0v-1m-6 7v4m-3 0h6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
  <path d="M3 3l18 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
</symbol>
<symbol id="icon-voice" viewBox="0 0 24 24">
  <path d="M4 9v6h4l5 4V5L8 9H4Zm11.5 1a4 4 0 0 1 0 4m2.5-6.5a7.5 7.5 0 0 1 0 9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
</symbol>
<symbol id="icon-speaking" viewBox="0 0 24 24">
  <path d="M4 10v4m4-7v10m4-13v16m4-12v8m4-5v2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
</symbol>
<symbol id="icon-music" viewBox="0 0 24 24">
  <path d="M9 18V6l11-2v12M9 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Zm11-2a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
</symbol>
<symbol id="icon-compass" viewBox="0 0 24 24">
  <path d="M12 2a10 10 0 1 1-.001 20.001A10 10 0 0 1 12 2Zm4.5 5.5-2.6 6.4-6.4 2.6 2.6-6.4Z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
</symbol>
<symbol id="icon-respawn" viewBox="0 0 24 24">
  <path d="M9 14 4 9l5-5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M20 20v-7a4 4 0 0 0-4-4H4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
</symbol>
<symbol id="icon-plus" viewBox="0 0 24 24">
  <path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
</symbol>
<symbol id="icon-minus" viewBox="0 0 24 24">
  <path d="M5 12h14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
</symbol>
<symbol id="icon-chevron-up" viewBox="0 0 24 24">
  <path d="m6 15 6-6 6 6" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>
</symbol>
<symbol id="icon-chevron-down" viewBox="0 0 24 24">
  <path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>
</symbol>
<symbol id="icon-chevron-left" viewBox="0 0 24 24">
  <path d="m15 6-6 6 6 6" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>
</symbol>
<symbol id="icon-chevron-right" viewBox="0 0 24 24">
  <path d="m9 6 6 6-6 6" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>
</symbol>
<symbol id="icon-check" viewBox="0 0 24 24">
  <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.7"/>
  <path d="m8.5 12.2 2.4 2.4 4.8-5.1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
</symbol>
<symbol id="icon-circle" viewBox="0 0 24 24">
  <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.5"/>
</symbol>
<symbol id="icon-keys" viewBox="0 0 24 24">
  <rect x="2.5" y="5.5" width="19" height="13" rx="2.2" fill="none" stroke="currentColor" stroke-width="1.6"/>
  <path d="M6.5 9.5h1m3 0h1m3 0h1m3 0h1M6.5 12.5h1m3 0h1m3 0h1m3 0h1M8 15.5h8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
</symbol>
<symbol id="icon-link" viewBox="0 0 24 24">
  <path d="M10 14a4.5 4.5 0 0 0 6.36 0l2.83-2.83a4.5 4.5 0 0 0-6.36-6.36L11.2 6.44M14 10a4.5 4.5 0 0 0-6.36 0l-2.83 2.83a4.5 4.5 0 0 0 6.36 6.36l1.63-1.63" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
</symbol>
<symbol id="icon-expand" viewBox="0 0 24 24">
  <path d="M14 4h6v6M10 20H4v-6M20 4l-6.5 6.5M4 20l6.5-6.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
</symbol>
<symbol id="icon-close" viewBox="0 0 24 24">
  <path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
</symbol>
<symbol id="icon-search" viewBox="0 0 24 24">
  <circle cx="11" cy="11" r="6.8" fill="none" stroke="currentColor" stroke-width="1.8"/>
  <path d="m16.2 16.2 4.3 4.3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
</symbol>
<symbol id="icon-sliders" viewBox="0 0 24 24">
  <path d="M4 6h16M4 12h16M4 18h16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
  <circle cx="9" cy="6" r="2" fill="currentColor"/>
  <circle cx="15" cy="12" r="2" fill="currentColor"/>
  <circle cx="11" cy="18" r="2" fill="currentColor"/>
</symbol>
<symbol id="icon-camera-view" viewBox="0 0 24 24">
  <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>
  <circle cx="12" cy="12" r="2.8" fill="none" stroke="currentColor" stroke-width="1.6"/>
</symbol>
<symbol id="icon-photo" viewBox="0 0 24 24">
  <path d="M4 8.5A2.5 2.5 0 0 1 6.5 6H8l1.4-2h5.2L16 6h1.5A2.5 2.5 0 0 1 20 8.5v9a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>
  <circle cx="12" cy="13" r="3.4" fill="none" stroke="currentColor" stroke-width="1.6"/>
</symbol>
<symbol id="icon-orbit" viewBox="0 0 24 24">
  <path d="M20 12a8 8 0 0 1-13.66 5.66M4 12a8 8 0 0 1 13.66-5.66" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
  <path d="M16.5 4.5 18 6.5l-2.4.6M7.5 19.5 6 17.5l2.4-.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="12" cy="12" r="2.3" fill="none" stroke="currentColor" stroke-width="1.6"/>
</symbol>
<symbol id="icon-timer" viewBox="0 0 24 24">
  <line x1="10" y1="2.5" x2="14" y2="2.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
  <line x1="12" y1="13.5" x2="15.2" y2="10.3" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
  <circle cx="12" cy="13.5" r="7.5" fill="none" stroke="currentColor" stroke-width="1.7"/>
</symbol>
<symbol id="icon-copy" viewBox="0 0 24 24">
  <rect x="8.5" y="8.5" width="12" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
  <path d="M5.5 15.5h-1A1.5 1.5 0 0 1 3 14V4.5A1.5 1.5 0 0 1 4.5 3H14a1.5 1.5 0 0 1 1.5 1.5v1" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
</symbol>
<symbol id="icon-help" viewBox="0 0 24 24">
  <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.6"/>
  <path d="M9.6 9.4a2.5 2.5 0 0 1 4.8.9c0 1.6-2.4 2-2.4 3.4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
  <circle cx="12" cy="17" r="1" fill="currentColor"/>
</symbol>
<symbol id="icon-quiet" viewBox="0 0 24 24">
  <path d="M20.2 14.8A8.5 8.5 0 0 1 9.2 3.8a8.5 8.5 0 1 0 11 11Z" fill="currentColor" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>
</symbol>
<symbol id="icon-bell" viewBox="0 0 24 24">
  <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M13.73 21a2 2 0 0 1-3.46 0" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
</symbol>
<symbol id="icon-door" viewBox="0 0 24 24">
  <path d="M5 20V5.5A1.5 1.5 0 0 1 6.5 4h9A1.5 1.5 0 0 1 17 5.5V20M3 20h18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="13.5" cy="12" r="1.1" fill="currentColor"/>
</symbol>
<symbol id="icon-hand" viewBox="0 0 24 24">
  <path d="M18 11.5V6a1.5 1.5 0 0 0-3 0v4.5m0-5.5V4.5a1.5 1.5 0 0 0-3 0V10m0-4.5a1.5 1.5 0 0 0-3 0v6.5m0-3.5a1.5 1.5 0 0 0-3 0V14a6 6 0 0 0 12 0v-2.5Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
</symbol>
<defs>
  <pattern id="map-skyway-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
    <rect width="6" height="6" fill="#45e3ce" fill-opacity="0.22"/>
    <path d="M0 0 L0 6" fill="none" stroke="#45e3ce" stroke-opacity="0.72" stroke-width="1.4"/>
  </pattern>
</defs>
<symbol id="map-pin-trolley" viewBox="-10 -10 20 20">
  <polygon points="0,-6.5 6.5,0 0,6.5 -6.5,0"/>
</symbol>
<symbol id="map-pin-cable" viewBox="-10 -10 20 20">
  <rect x="-5.5" y="-5.5" width="11" height="11" rx="1.2"/>
</symbol>
<symbol id="map-pin-landmark-undiscovered" viewBox="-10 -10 20 20">
  <circle cx="0" cy="0" r="5"/>
</symbol>
<symbol id="map-pin-landmark-discovered" viewBox="-10 -10 20 20">
  <circle cx="0" cy="0" r="6"/>
  <path d="M-2.6 0.2 L-0.7 2.2 L2.9 -2.1" fill="none" stroke="#120b1a" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
</symbol>
<symbol id="map-pin-visitor" viewBox="-10 -10 20 20">
  <circle cx="0" cy="0" r="6.8" fill="none" stroke="currentColor" stroke-width="1.4" stroke-opacity="0.9"/>
  <circle cx="0" cy="0" r="3.6" fill="currentColor"/>
</symbol>
<symbol id="map-pin-npc" viewBox="-10 -10 20 20">
  <circle cx="0" cy="-3.2" r="2.6"/>
  <path d="M-5.2 6.2 C-5.2 2.4 -2.8 0.8 0 0.8 C2.8 0.8 5.2 2.4 5.2 6.2 Z"/>
</symbol>
<symbol id="map-pin-alebrije" viewBox="-10 -10 20 20">
  <path d="M0 -7.2 L2.2 -2.2 L7.6 -3.4 L3.4 0.8 L5.6 6.4 L0 3.2 L-5.6 6.4 L-3.4 0.8 L-7.6 -3.4 L-2.2 -2.2 Z"/>
</symbol>`;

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
          <span id="connection-poor-badge" class="connection-poor-badge" aria-hidden="true" hidden></span>
          <svg class="hud-room-chevron" viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-chevron-down"/></svg>
        </summary>
        <div class="hud-room-popover roster-popover" role="group" aria-label="Room switcher" data-i18n-aria-label="room.hudPopoverAria">
          <div class="hud-room-popover-head">
            <div class="hud-room-popover-heading">
              <strong id="hud-room-popover-title" class="hud-room-title" data-i18n="room.mainName">Main District</strong>
              <span id="hud-room-total-meta" class="room-total-meta" hidden></span>
            </div>
            <div
              id="connection-quality"
              class="connection-quality"
              role="img"
              data-quality="good"
              aria-label="Connection quality"
              data-i18n-aria-label="connection.signalBadgeInitialAria"
              hidden
            >
              <span class="signal-bars" aria-hidden="true">
                <span class="signal-bar signal-bar-1"></span>
                <span class="signal-bar signal-bar-2"></span>
                <span class="signal-bar signal-bar-3"></span>
              </span>
              <span id="connection-quality-tier" class="connection-quality-tier"></span>
              <span id="connection-quality-rtt" class="connection-quality-rtt"></span>
            </div>
          </div>
          <div class="room-presence-tabs" role="tablist" aria-label="Room and visitors sections" data-i18n-aria-label="hud.roomPresenceTabsAria">
            <button
              id="room-presence-tab-visitors"
              type="button"
              class="settings-tab reflow-btn is-active"
              role="tab"
              aria-selected="true"
              aria-controls="room-presence-panel-visitors"
              tabindex="0"
              data-room-presence-tab="visitors"
              data-i18n="hud.roomPresenceTabVisitors"
            >Visitors</button>
            <button
              id="room-presence-tab-rooms"
              type="button"
              class="settings-tab reflow-btn"
              role="tab"
              aria-selected="false"
              aria-controls="room-presence-panel-rooms"
              tabindex="-1"
              data-room-presence-tab="rooms"
              data-i18n="hud.roomPresenceTabRooms"
            >Rooms</button>
          </div>
          <div id="room-presence-panel-visitors" class="settings-tabpanel room-presence-tabpanel" role="tabpanel" aria-labelledby="room-presence-tab-visitors">
            <div class="search-field roster-search">
              <svg class="search-field-icon" viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-search"/></svg>
              <input
                id="roster-search"
                type="search"
                class="search-field-input"
                placeholder="Search visitors…"
                data-i18n-placeholder="roster.searchPlaceholder"
                aria-label="Search visitors"
                data-i18n-aria-label="roster.searchAria"
                autocomplete="off"
                spellcheck="false"
              />
              <button
                id="roster-search-clear"
                type="button"
                class="search-field-clear"
                aria-label="Clear visitor search"
                data-i18n-aria-label="roster.searchClearAria"
                hidden
              >
                <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-close"/></svg>
              </button>
            </div>
            <div class="roster-status-bar">
              <span id="status-picker-label" class="roster-status-label" data-i18n="presence.yourStatus">Your status</span>
              <div id="status-picker" class="status-picker" role="group" aria-labelledby="status-picker-label">
                <button type="button" class="status-pill target-min" data-status="active" aria-pressed="true" aria-label="Set status to Active" data-i18n-aria-label="presence.setActiveAria">
                  <span class="status-dot status-dot-active" aria-hidden="true"></span>
                  <span data-i18n="presence.active">Active</span>
                </button>
                <button type="button" class="status-pill target-min" data-status="busy" aria-pressed="false" aria-label="Set status to Busy" data-i18n-aria-label="presence.setBusyAria">
                  <span class="status-dot status-dot-busy" aria-hidden="true"></span>
                  <span data-i18n="presence.busy">Busy</span>
                </button>
                <button type="button" class="status-pill target-min" data-status="away" aria-pressed="false" aria-label="Set status to Away" data-i18n-aria-label="presence.setAwayAria">
                  <span class="status-dot status-dot-away" aria-hidden="true"></span>
                  <span data-i18n="presence.away">Away</span>
                </button>
              </div>
              <div class="custom-status-controls">
                <div class="custom-status-input-row">
                  <select
                    id="custom-status-emoji"
                    class="custom-status-emoji target-min"
                    aria-label="Custom status emoji"
                    data-i18n-aria-label="presence.customEmojiAria"
                  >
                    <option value="">—</option>
                    <option value="💬">💬</option>
                    <option value="📅">📅</option>
                    <option value="🎯">🎯</option>
                    <option value="☕">☕</option>
                    <option value="🎧">🎧</option>
                    <option value="🍽️">🍽️</option>
                    <option value="🚶">🚶</option>
                    <option value="🎉">🎉</option>
                  </select>
                  <div class="custom-status-input-wrap">
                    <input
                      id="custom-status-input"
                      type="text"
                      class="custom-status-input"
                      maxlength="60"
                      placeholder="What are you up to?"
                      data-i18n-placeholder="presence.customPlaceholder"
                      aria-label="Custom status message"
                      data-i18n-aria-label="presence.customInputAria"
                      autocomplete="off"
                      spellcheck="false"
                    />
                    <button
                      id="custom-status-clear"
                      type="button"
                      class="custom-status-clear target-min"
                      aria-label="Clear custom status"
                      data-i18n-aria-label="presence.customClearAria"
                      hidden
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-close"/></svg>
                    </button>
                  </div>
                </div>
                <div
                  id="custom-status-presets"
                  class="custom-status-presets"
                  role="group"
                  aria-label="Quick status presets"
                  data-i18n-aria-label="presence.presetsAria"
                >
                  <button type="button" class="custom-status-preset target-min" data-preset-id="meeting" data-preset-emoji="📅" data-preset-status="busy" aria-pressed="false">
                    <span aria-hidden="true">📅</span>
                    <span data-i18n="presence.presetMeeting">In a meeting</span>
                  </button>
                  <button type="button" class="custom-status-preset target-min" data-preset-id="focusing" data-preset-emoji="🎯" data-preset-status="busy" aria-pressed="false">
                    <span aria-hidden="true">🎯</span>
                    <span data-i18n="presence.presetFocusing">Focusing</span>
                  </button>
                  <button type="button" class="custom-status-preset target-min" data-preset-id="coffee" data-preset-emoji="☕" data-preset-status="away" aria-pressed="false">
                    <span aria-hidden="true">☕</span>
                    <span data-i18n="presence.presetCoffee">Coffee break</span>
                  </button>
                  <button type="button" class="custom-status-preset target-min" data-preset-id="listening" data-preset-emoji="🎧" data-preset-status="active" aria-pressed="false">
                    <span aria-hidden="true">🎧</span>
                    <span data-i18n="presence.presetListening">Listening</span>
                  </button>
                </div>
              </div>
            </div>
            <div id="roster" role="region" aria-label="Visitors in the district" data-i18n-aria-label="hud.rosterAria"></div>
            <p id="roster-empty" class="roster-empty" data-i18n="roster.noMatches" hidden>No visitors match your search.</p>
            <div id="roster-solo-empty" class="roster-solo-empty" hidden>
              <p class="roster-solo-copy" data-i18n="solo.rosterCopy">No other visitors yet. Share your link to meet here.</p>
              <div class="roster-solo-actions">
                <button id="roster-solo-invite" type="button" class="solo-btn-primary" data-i18n="solo.copyInvite">Copy Invite Link</button>
                <button id="roster-solo-map" type="button" class="solo-btn-secondary" data-i18n="solo.exploreMap">Explore District Map</button>
              </div>
            </div>
            <p id="voice-range-hint" class="roster-footer"></p>
            <p id="quiet-roster-hint" class="roster-footer roster-quiet-hint" data-i18n="hud.quietRosterHint" hidden>Quiet mode turns off your mic and pauses incoming voice, DMs, and teleports.</p>
          </div>
          <div id="room-presence-panel-rooms" class="settings-tabpanel room-presence-tabpanel" role="tabpanel" aria-labelledby="room-presence-tab-rooms" hidden>
            <div class="room-list-label eyebrow" data-i18n="room.activeRoomsLabel">Active rooms</div>
            <div id="hud-room-list" class="room-chips" role="group" aria-label="Active rooms" data-i18n-aria-label="room.activeRoomsLabel"></div>
            <p id="hud-room-status" class="hud-room-status" hidden></p>
            <p id="hud-room-error" class="room-slug-error" hidden></p>
            <form id="hud-room-passcode-prompt" class="hud-room-passcode-prompt" novalidate hidden>
              <label id="hud-room-passcode-prompt-label" for="hud-room-passcode-prompt-input" class="eyebrow"></label>
              <div class="room-custom-row">
                <input id="hud-room-passcode-prompt-input" type="password" maxlength="64" autocomplete="off" placeholder="Enter room passcode" data-i18n-placeholder="room.passcodeInputPlaceholder" />
                <button id="hud-room-passcode-prompt-submit" type="submit" class="room-custom-apply" data-i18n="room.passcodePromptSubmit">Join</button>
                <button id="hud-room-passcode-prompt-cancel" type="button" class="hud-room-secondary-btn" data-i18n="room.passcodePromptCancel">Cancel</button>
              </div>
            </form>
            <div id="hud-room-host-controls" class="hud-room-host-controls" hidden>
              <div class="hud-room-divider" aria-hidden="true"></div>
              <div class="room-list-label eyebrow" data-i18n="room.hostControlsLabel">Host privacy controls</div>
              <div class="hud-room-host-toggles">
                <button id="hud-room-unlisted-toggle" type="button" class="hud-room-toggle-btn" aria-pressed="false" data-i18n="room.hostUnlistedToggle">Unlisted room</button>
                <button id="hud-room-lock-toggle" type="button" class="hud-room-toggle-btn" aria-pressed="false" data-i18n="room.hostLockToggle">Lock room</button>
              </div>
              <form id="hud-room-host-passcode-form" class="room-custom-group" novalidate>
                <label for="hud-room-host-passcode-input" class="eyebrow" data-i18n="room.hostPasscodeLabel">Room passcode</label>
                <div class="room-custom-row">
                  <input id="hud-room-host-passcode-input" type="password" maxlength="64" autocomplete="off" placeholder="Set or change passcode" data-i18n-placeholder="room.hostPasscodePlaceholder" />
                  <button id="hud-room-host-passcode-save" type="submit" class="room-custom-apply" data-i18n="room.hostPasscodeSave">Save</button>
                  <button id="hud-room-host-passcode-clear" type="button" class="hud-room-secondary-btn" data-i18n="room.hostPasscodeClear" hidden>Clear</button>
                </div>
                <p id="hud-room-host-passcode-status" class="hud-room-note" data-i18n="room.hostPasscodeActive" hidden>Passcode enabled</p>
                <p id="hud-room-host-passcode-error" class="room-slug-error" hidden></p>
              </form>
            </div>
            <div class="hud-room-divider" aria-hidden="true"></div>
            <form id="hud-room-custom-form" class="room-custom-group" novalidate>
              <label for="hud-room-slug-input" class="eyebrow" data-i18n="room.customLabel">Custom room URL</label>
              <div class="room-custom-row">
                <input id="hud-room-slug-input" type="text" maxlength="32" autocomplete="off" spellcheck="false" placeholder="e.g. team-fiesta" data-i18n-placeholder="room.customPlaceholder" />
                <button id="hud-room-slug-apply" type="submit" class="room-custom-apply" data-i18n="room.switchButton">Switch</button>
              </div>
              <div class="room-custom-privacy">
                <input id="hud-room-custom-topic" type="text" maxlength="160" autocomplete="off" placeholder="Optional room topic or notice" data-i18n-placeholder="room.topicPlaceholder" aria-label="Optional room topic or notice" data-i18n-aria-label="room.topicPlaceholder" />
                <label for="hud-room-custom-passcode" class="eyebrow" data-i18n="room.customPasscodeLabel">Room passcode (optional)</label>
                <input id="hud-room-custom-passcode" type="password" maxlength="64" autocomplete="off" placeholder="Optional passcode" data-i18n-placeholder="room.passcodePlaceholder" />
                <label class="room-custom-checkbox">
                  <input id="hud-room-custom-unlisted" type="checkbox" />
                  <span data-i18n="room.unlistedOption">Unlisted (hide from public list)</span>
                </label>
              </div>
            </form>
            <p class="hud-room-note" data-i18n="room.voicePersistNote">Voice and audio settings stay active when switching.</p>
          </div>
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
      </div>
      <details id="audio-settings" class="plaque audio-settings settings-menu">
        <summary aria-label="Settings" data-i18n-aria-label="hud.settingsAria">
          <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-sliders"/></svg>
          <span class="audio-settings-label" data-i18n="hud.settings">Settings</span>
        </summary>
      </details>
      <button id="leave" type="button" class="plaque button-quiet" title="Leave" data-i18n-title="hud.leave"><span data-i18n="hud.leave">Leave</span> <svg aria-hidden="true"><use href="#icon-arrow"/></svg></button>
    </div>
  </header>

  <div id="hud-stack" class="hud-stack" role="region" aria-label="Status notices" data-i18n-aria-label="hud.stackAria">
    <div class="location plaque"><svg aria-hidden="true"><use href="#icon-spark"/></svg><span id="location">Marigold Bridge</span></div>
    <div id="private-zone-badge" class="private-zone-badge plaque" hidden>
      <span class="private-zone-dot" aria-hidden="true"></span>
      <span id="private-zone-label" class="private-zone-label"></span>
    </div>
    <div id="spotlight-zone-badge" class="spotlight-zone-badge plaque" hidden>
      <span class="spotlight-zone-dot" aria-hidden="true"></span>
      <span id="spotlight-zone-label" class="spotlight-zone-label"></span>
    </div>
    <div id="active-speaker-pill" class="active-speaker-pill plaque reflow-row" role="region" aria-label="Active speakers" data-i18n-aria-label="activeSpeakers.regionAria" hidden></div>
    <div id="wayfinding-pill" class="wayfinding-pill plaque reflow-row" role="region" aria-label="Active waypoint status" data-i18n-aria-label="wayfinding.regionAria" hidden>
      <span class="wayfinding-dot" aria-hidden="true"></span>
      <span id="wayfinding-text" class="wayfinding-text"></span>
      <button id="wayfinding-jump" type="button" class="wayfinding-btn wayfinding-jump reflow-btn target-min" data-i18n="teleport.jumpTo" hidden>Jump to</button>
      <button id="wayfinding-action" type="button" class="wayfinding-btn wayfinding-action reflow-btn target-min" data-i18n="wayfinding.clear">Clear</button>
    </div>
    <div id="solo-welcome-banner" class="solo-welcome-banner plaque" role="region" aria-label="Solo room welcome" data-i18n-aria-label="solo.bannerRegionAria" hidden>
      <div class="solo-welcome-copy">
        <p class="solo-welcome-title" data-i18n="solo.welcomeTitle">You are the first visitor here</p>
        <p class="solo-welcome-subtitle" data-i18n="solo.welcomeSubtitle">Invite a friend to arrive beside you, or explore landmarks across the city.</p>
      </div>
      <div class="solo-welcome-actions">
        <button id="solo-welcome-invite" type="button" class="solo-btn-primary">
          <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-link"/></svg>
          <span data-i18n="solo.copyInvite">Copy Invite Link</span>
        </button>
        <button id="solo-welcome-map" type="button" class="solo-btn-secondary">
          <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-compass"/></svg>
          <span data-i18n="solo.exploreMap">Explore District Map</span>
        </button>
      </div>
      <button id="solo-welcome-dismiss" type="button" class="solo-welcome-dismiss target-min" data-i18n="solo.dismiss">Dismiss</button>
    </div>
    <p id="mic-status" class="plaque"></p>
    <div id="mic-recovery" class="mic-recovery plaque" role="region" aria-label="Microphone recovery" data-i18n-aria-label="voice.recoveryRegionAria" hidden>
      <div class="mic-recovery-copy">
        <p id="mic-recovery-title" class="mic-recovery-title"></p>
        <p id="mic-recovery-steps" class="mic-recovery-steps"></p>
      </div>
      <div class="mic-recovery-actions">
        <button id="mic-dismiss" type="button" class="button-quiet mic-dismiss" data-i18n="voice.dismiss">Dismiss</button>
        <button id="mic-retry" type="button" class="mic-retry" data-i18n="voice.retry">Retry microphone</button>
      </div>
    </div>
    <div id="connection-banner" class="connection-banner plaque" role="region" aria-label="Connection status" data-i18n-aria-label="connection.regionAria" hidden>
      <span id="connection-message" class="connection-message"></span>
      <div id="connection-actions" class="connection-actions">
        <button id="join-main-plaza" type="button" class="connection-retry" data-i18n="connection.joinMainPlaza" hidden>Join Main Plaza</button>
        <button id="retry-connect" type="button" class="connection-retry" data-i18n="connection.retryNow">Retry now</button>
        <button id="return-arrival" type="button" class="button-quiet connection-return" data-i18n="connection.returnArrival">Return to arrival</button>
      </div>
    </div>
  </div>
</div>

<div id="hud-toast-slot" class="hud-toast-slot">
  <div id="interactive-toast" class="event-toast event-toast-interactive plaque" hidden></div>
  <div id="event-toast" class="event-toast plaque" hidden></div>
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
    <button type="button" id="emote-picker-toggle" class="emote-btn emote-picker-toggle reflow-btn" aria-expanded="false" aria-haspopup="dialog" aria-controls="emote-picker-popover" aria-label="More reactions" data-i18n-aria-label="emote.pickerToggleAria" title="More reactions" data-i18n-title="emote.pickerToggleAria"><svg aria-hidden="true"><use href="#icon-emoji"/></svg></button>
    <div id="emote-picker-popover" class="emote-picker-popover" role="dialog" aria-label="Emoji reactions" data-i18n-aria-label="emote.pickerAria" hidden></div>
    <button type="button" class="emote-btn emote-hand-btn reflow-btn" id="raise-hand-btn" data-action="raise-hand" aria-pressed="false" aria-label="Raise hand 5" data-i18n-aria-label="emote.raiseHandAria" aria-keyshortcuts="5" data-i18n-title="emote.raiseHandAria" title="Raise hand 5"><svg class="emote-hand-icon" viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-hand"/></svg><span id="raise-hand-label" class="emote-hand-label" data-i18n="emote.raiseHand">Raise hand</span> <kbd aria-hidden="true">5</kbd></button>
  </div>
  <div class="controls plaque" role="group" aria-label="Movement controls" data-i18n-aria-label="controls.ariaLabel"><span id="walk-hint"><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> <span data-i18n="controls.walk">walk</span></span> <b>·</b> <kbd>←</kbd><kbd>→</kbd> <span data-i18n="controls.turn">turn</span> <b>·</b> <kbd>PgUp</kbd><kbd>PgDn</kbd><kbd>Home</kbd> <span data-i18n="controls.tilt">tilt</span> <b>·</b> <kbd>Shift</kbd> <span data-i18n="controls.run">run</span> <b>·</b> <span id="click-walk-hint" class="controls-highlight"><kbd><span data-i18n="controls.clickGround">Click ground</span></kbd> <span data-i18n="controls.walk">walk</span></span> <span id="interact-hint" data-char-shortcut-hint><b>·</b> <kbd>E</kbd> <span data-i18n="controls.interact">interact</span></span> <span data-char-shortcut-hint><b>·</b> <kbd>1</kbd>–<kbd>4</kbd> <span data-i18n="controls.emote">emote</span></span> <span data-char-shortcut-hint><b>·</b> <kbd>5</kbd> <span data-i18n="controls.raiseHand">raise hand</span></span> <span data-char-shortcut-hint><b>·</b> <kbd>C</kbd> <span data-i18n="controls.view">view</span></span> <span data-char-shortcut-hint><b>·</b> <kbd>P</kbd> <span data-i18n="controls.photo">photo</span></span> <span data-char-shortcut-hint><b>·</b> <span id="mic-hint"><kbd>V</kbd> <span data-i18n="controls.mute">mute</span></span></span> <span data-char-shortcut-hint><b>·</b> <kbd>M</kbd> <span data-i18n="controls.map">map</span></span> <b>·</b> <span id="look-hint">Drag to look</span> <b>·</b> <kbd>Enter</kbd> <span data-i18n="controls.chat">chat</span></div>
</div>

<div class="side-panels">
  <div class="chat plaque">
    <header>
      <h2><svg aria-hidden="true"><use href="#icon-chat"/></svg> <span data-i18n="chat.title">Plaza chat</span> <span id="chat-unread" class="chat-unread reflow-pill" hidden>0</span></h2>
      <div class="chat-header-actions">
        <button type="button" class="chat-alert-toggle target-min" id="chat-alert-toggle" aria-pressed="true" data-state="on" aria-label="Chat alerts" data-i18n-aria-label="chat.alertAria" title="Chat alerts on" data-i18n-title="chat.alertOnTitle"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-bell"/><path class="chat-alert-slash" d="M3 3l18 18" fill="none" stroke="currentColor" stroke-width="2"/></svg></button>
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
          <span id="chat-tab-room-badge" class="chat-tab-badge" aria-hidden="true" hidden>0</span>
        </button>
        <button type="button" id="chat-tab-nearby" class="chat-tab" role="tab" aria-selected="false" aria-controls="chat-tabpanel" tabindex="-1" data-chat-tab="nearby">
          <span id="chat-tab-nearby-label" class="chat-tab-label" data-i18n="chat.tabNearby">Nearby</span>
          <span id="chat-tab-nearby-badge" class="chat-tab-badge" aria-hidden="true" hidden>0</span>
        </button>
        <button type="button" id="chat-tab-dm" class="chat-tab" role="tab" aria-selected="false" aria-controls="chat-tabpanel" tabindex="-1" data-chat-tab="dm">
          <span class="chat-tab-label" data-i18n="chat.tabDm">DMs</span>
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
      <p id="chat-dm-prompt" class="chat-dm-prompt" data-i18n="chat.dmPrompt" hidden>Pick a visitor from the roster or click Reply on a DM.</p>
      <div id="chat-target" class="chat-target" hidden>
        <span id="chat-target-label" class="chat-target-label"></span>
        <button type="button" id="chat-target-clear" class="chat-target-clear target-min" aria-label="Return to public chat" data-i18n-aria-label="chat.targetClearAria">×</button>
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
        <div id="chat-mention-popover" class="chat-mention-popover" role="listbox" aria-label="Mention a visitor" data-i18n-aria-label="chat.mentionSuggestionsAria" hidden></div>
        <input id="chat-input" aria-autocomplete="list" aria-haspopup="listbox" aria-controls="chat-mention-popover" aria-label="Message" data-i18n-aria-label="chat.inputAria" placeholder="Write a message…" data-i18n-placeholder="chat.inputPlaceholder" maxlength="280" required />
        <button type="button" id="chat-emoji-toggle" class="chat-emoji-toggle" aria-expanded="false" aria-haspopup="dialog" aria-controls="chat-emoji-popover" aria-label="Insert emoji" data-i18n-aria-label="chat.emojiToggleAria" title="Insert emoji" data-i18n-title="chat.emojiToggleAria"><svg aria-hidden="true"><use href="#icon-emoji"/></svg></button>
        <div id="chat-emoji-popover" class="chat-emoji-popover" role="dialog" aria-label="Emoji picker" data-i18n-aria-label="chat.emojiPickerAria" hidden>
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
        </div>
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
<div id="waypoint-edge-arrow" class="waypoint-edge-arrow" aria-hidden="true" hidden>
  <span class="waypoint-edge-chevron" aria-hidden="true">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h12m0 0-5-5m5 5-5 5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
  </span>
  <span id="waypoint-edge-distance" class="waypoint-edge-distance"></span>
</div>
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

export const HOST_MODERATION_CONTROLS_HTML = `
<div id="hud-room-host-moderation-section" class="hud-room-host-moderation-section">
  <div id="hud-room-host-moderation-label" class="room-list-label eyebrow" data-i18n="room.hostModerationLabel">Host moderation</div>
  <div class="hud-room-host-moderation">
    <button id="hud-room-gather-all" type="button" class="hud-room-secondary-btn hud-room-gather-btn" data-i18n="room.hostGatherAll">Gather everyone here</button>
    <button id="hud-room-mute-all" type="button" class="hud-room-secondary-btn" data-i18n="room.hostMuteAll">Mute all</button>
    <button id="hud-room-lower-all-hands" type="button" class="hud-room-secondary-btn" data-i18n="room.hostLowerAllHands">Lower all hands</button>
    <button id="hud-room-mics-lock-toggle" type="button" class="hud-room-toggle-btn" aria-pressed="false" data-i18n="room.hostMicsLockToggle">Lock audience mics</button>
    <button id="hud-room-chat-pause-toggle" type="button" class="hud-room-toggle-btn" aria-pressed="false" data-i18n="room.hostChatPauseToggle">Pause room chat</button>
  </div>
  <p id="hud-room-gather-status" class="hud-room-note" hidden></p>
</div>
`;

export const HOST_TOPIC_CONTROLS_HTML = `
<form id="hud-room-host-topic-form" class="room-custom-group" novalidate>
  <label id="hud-room-host-topic-label" for="hud-room-host-topic-input" class="eyebrow" data-i18n="room.hostTopicLabel">Room topic or pinned notice</label>
  <div class="room-custom-row">
    <input id="hud-room-host-topic-input" type="text" maxlength="160" autocomplete="off" placeholder="Set room topic or pinned notice" data-i18n-placeholder="room.hostTopicPlaceholder" />
    <button id="hud-room-host-topic-save" type="submit" class="room-custom-apply" data-i18n="room.hostTopicSave">Save</button>
    <button id="hud-room-host-topic-clear" type="button" class="hud-room-secondary-btn" data-i18n="room.hostTopicClear" hidden>Clear</button>
  </div>
</form>
`;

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
