import {
  CUSTOM_STATUS_PRESETS,
  computeStatusExpiresAt,
  isValidPresenceStatus,
  normalizeCustomStatusEmoji,
  normalizeCustomStatusText,
  normalizePresenceStatus,
  normalizeStatusExpiresAt,
  resolveEffectivePresence,
} from '../shared/presence.js';
import {
  normalizeProfileLinkUrl,
  normalizeVisitorProfile,
  PROFILE_BIO_MAX,
} from '../shared/profile.js';
import { isAutoOverflowRoom, normalizeRoomId } from '../shared/rooms.js';
import { formatCooldownClock } from './cooldown-clock.js';
import { setFieldErrorState, syncAriaDescribedByToken } from './field-error.js';
import { setElementDisabled, setElementHidden } from './focus.js';
import { createSettingsTabsController } from './hud-controls.js';
import { createHudRosterUiController } from './hud-roster-ui.js';
import { mountTemplateRoot } from './hud-template-mount.js';
import { getLocale, t } from './i18n-core.js';
import { setInlineStatusState } from './inline-status.js';
import { createKnockSession } from './knock-session.js';
import {
  closeRoomSocketGracefully,
  deriveRoomOccupancySnapshot,
  openRoomWebSocket,
} from './room-occupancy.js';
import { createRoomChipReconciler } from './room-switcher.js';
import { deriveSavedRoomChips } from './saved-rooms.js';

export { createHudRosterUiController };

export function validateProfileLinkRows(rows) {
  const links = [];
  const seenUrls = new Set();
  for (let i = 0; i < rows.length; i += 1) {
    const rawUrl = String(rows[i]?.url ?? '').trim();
    const rawLabel = String(rows[i]?.label ?? '').trim();
    if (!rawUrl) {
      if (rawLabel) {
        return { ok: false, errorKey: 'profile.missingLinkUrl', rowIndex: i };
      }
      continue;
    }
    const normalizedUrl = normalizeProfileLinkUrl(rawUrl);
    if (!normalizedUrl) {
      return { ok: false, errorKey: 'profile.invalidLinkUrl', rowIndex: i };
    }
    if (seenUrls.has(normalizedUrl)) {
      return { ok: false, errorKey: 'profile.duplicateLinkUrl', rowIndex: i };
    }
    seenUrls.add(normalizedUrl);
    links.push({ label: rawLabel, url: normalizedUrl });
  }
  return { ok: true, links };
}

export const ROOM_SWITCHER_POPOVER_HTML = `<div class="hud-room-popover roster-popover" role="group" aria-label="Room switcher" data-i18n-aria-label="room.hudPopoverAria">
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
        <div class="status-auto-clear-row">
          <div class="status-auto-clear-field">
            <label class="status-auto-clear-label" for="status-auto-clear" data-i18n="presence.clearAfterLabel">Clear after</label>
            <select
              id="status-auto-clear"
              class="status-auto-clear-select target-min"
            >
              <option value="none" data-i18n="presence.clearNone">Don't clear</option>
              <option value="30m" data-i18n="presence.clear30m">30 minutes</option>
              <option value="1h" data-i18n="presence.clear1h">1 hour</option>
              <option value="4h" data-i18n="presence.clear4h">4 hours</option>
              <option value="today" data-i18n="presence.clearToday">Today</option>
            </select>
          </div>
          <span id="status-expiry-hint" class="status-expiry-hint" hidden></span>
        </div>
      </div>
    </div>
    <details id="profile-editor" class="profile-editor">
      <summary class="profile-editor-summary target-min">
        <span class="profile-editor-title" data-i18n="profile.sectionTitle">Your profile</span>
        <svg class="profile-editor-chevron" viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-chevron-down"/></svg>
      </summary>
      <form id="profile-editor-form" class="profile-editor-form" novalidate>
        <div class="profile-field">
          <label class="profile-field-label" for="profile-role-input" data-i18n="profile.roleLabel">Role / title</label>
          <input
            id="profile-role-input"
            type="text"
            class="profile-text-input"
            maxlength="48"
            placeholder="e.g. Frontend Engineer"
            data-i18n-placeholder="profile.rolePlaceholder"
            autocomplete="off"
          />
        </div>
        <div class="profile-field">
          <div class="profile-field-head">
            <label class="profile-field-label" for="profile-bio-input" data-i18n="profile.bioLabel">Bio</label>
            <span id="profile-bio-counter" class="profile-bio-counter">0 / 140</span>
          </div>
          <textarea
            id="profile-bio-input"
            class="profile-textarea"
            maxlength="140"
            rows="2"
            placeholder="Share what you’re working on…"
            data-i18n-placeholder="profile.bioPlaceholder"
          ></textarea>
        </div>
        <div class="profile-field">
          <span class="profile-field-label" data-i18n="profile.linksLabel">Links (up to 2)</span>
          <div class="profile-link-row">
            <input
              id="profile-link-label-0"
              type="text"
              class="profile-text-input profile-link-label-input"
              maxlength="24"
              placeholder="Label"
              data-i18n-placeholder="profile.linkLabelPlaceholder"
              aria-label="Link 1 label"
              autocomplete="off"
            />
            <input
              id="profile-link-url-0"
              type="url"
              class="profile-text-input profile-link-url-input"
              maxlength="200"
              placeholder="https://..."
              data-i18n-placeholder="profile.linkUrlPlaceholder"
              aria-label="Link 1 HTTPS URL"
              autocomplete="off"
              spellcheck="false"
            />
          </div>
          <div class="profile-link-row">
            <input
              id="profile-link-label-1"
              type="text"
              class="profile-text-input profile-link-label-input"
              maxlength="24"
              placeholder="Label"
              data-i18n-placeholder="profile.linkLabelPlaceholder"
              aria-label="Link 2 label"
              autocomplete="off"
            />
            <input
              id="profile-link-url-1"
              type="url"
              class="profile-text-input profile-link-url-input"
              maxlength="200"
              placeholder="https://..."
              data-i18n-placeholder="profile.linkUrlPlaceholder"
              aria-label="Link 2 HTTPS URL"
              autocomplete="off"
              spellcheck="false"
            />
          </div>
        </div>
        <p id="profile-editor-error" class="profile-editor-error" hidden></p>
        <div class="profile-editor-actions">
          <span id="profile-editor-status" class="profile-editor-status" hidden></span>
          <button id="profile-save-btn" type="submit" class="profile-save-btn target-min" data-i18n="profile.saveButton">Save profile</button>
        </div>
      </form>
    </details>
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
    <div id="hud-room-saved-section" class="room-saved-section" hidden>
      <div id="hud-room-favorites-group" class="room-saved-group" hidden>
        <div class="room-list-label eyebrow" data-i18n="room.favoritesLabel">Favorites</div>
        <div id="hud-room-favorites-list" class="room-chips" role="group" aria-label="Favorites" data-i18n-aria-label="room.favoritesLabel"></div>
      </div>
      <div id="hud-room-recent-group" class="room-saved-group" hidden>
        <div class="room-list-label eyebrow" data-i18n="room.recentRoomsLabel">Recent rooms</div>
        <div id="hud-room-recent-list" class="room-chips" role="group" aria-label="Recent rooms" data-i18n-aria-label="room.recentRoomsLabel"></div>
      </div>
    </div>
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
      <div id="hud-room-host-privacy-section" class="hud-room-host-privacy-section">
        <div class="room-list-label eyebrow" data-i18n="room.hostControlsLabel">Host privacy controls</div>
        <div class="hud-room-host-toggles">
          <button id="hud-room-unlisted-toggle" type="button" class="hud-room-toggle-btn" aria-pressed="false" data-i18n="room.hostUnlistedToggle">Unlisted room</button>
          <button id="hud-room-lock-toggle" type="button" class="hud-room-toggle-btn" aria-pressed="false" data-i18n="room.hostLockToggle">Lock room</button>
        </div>
        <div id="hud-room-pending-knocks-section" class="hud-room-pending-knocks-section" hidden>
          <div id="hud-room-pending-knocks-label" class="room-list-label eyebrow"></div>
          <ul id="hud-room-pending-knocks-list" class="hud-room-pending-knocks-list" aria-labelledby="hud-room-pending-knocks-label" hidden></ul>
          <p id="hud-room-pending-knocks-empty" class="hud-room-note" data-i18n="knock.pendingEmpty" hidden>No visitors waiting right now.</p>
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
</div>`;

export const HOST_MODERATION_CONTROLS_HTML = `
<div id="hud-room-host-moderation-section" class="hud-room-host-moderation-section">
  <div id="hud-room-host-moderation-label" class="room-list-label eyebrow" data-i18n="room.hostModerationLabel">Host moderation</div>
  <div class="hud-room-host-moderation">
    <button id="hud-room-megaphone-toggle" type="button" class="hud-room-toggle-btn hud-room-megaphone-toggle" aria-pressed="false" data-i18n="room.hostMegaphoneToggle">Megaphone</button>
    <button id="hud-room-gather-all" type="button" class="hud-room-secondary-btn hud-room-gather-btn" data-i18n="room.hostGatherAll">Gather everyone here</button>
    <button id="hud-room-mute-all" type="button" class="hud-room-secondary-btn" data-i18n="room.hostMuteAll">Mute all</button>
    <button id="hud-room-lower-all-hands" type="button" class="hud-room-secondary-btn" data-i18n="room.hostLowerAllHands">Lower all hands</button>
    <button id="hud-room-mics-lock-toggle" type="button" class="hud-room-toggle-btn" aria-pressed="false" data-i18n="room.hostMicsLockToggle">Lock audience mics</button>
    <button id="hud-room-cameras-lock-toggle" type="button" class="hud-room-toggle-btn" aria-pressed="false" data-i18n="room.hostCamerasLockToggle">Lock audience cameras</button>
    <button id="hud-room-chat-pause-toggle" type="button" class="hud-room-toggle-btn" aria-pressed="false" data-i18n="room.hostChatPauseToggle">Pause room chat</button>
  </div>
  <p id="hud-room-spotlight-limit-note" class="hud-room-note" hidden></p>
  <p id="hud-room-gather-status" class="hud-room-note" hidden></p>
</div>
`;

export const HOST_COHOSTS_AND_BANS_HTML = `
<div id="hud-room-cohosts-section" class="hud-room-mgmt-section">
  <div id="hud-room-cohosts-label" class="room-list-label eyebrow"></div>
  <ul id="hud-room-cohosts-list" class="hud-room-mgmt-list" hidden></ul>
  <p id="hud-room-cohosts-empty" class="hud-room-note" data-i18n="room.coHostsEmpty">No co-hosts appointed yet.</p>
</div>
<div id="hud-room-banned-section" class="hud-room-mgmt-section">
  <div id="hud-room-banned-label" class="room-list-label eyebrow"></div>
  <ul id="hud-room-banned-list" class="hud-room-mgmt-list" hidden></ul>
  <p id="hud-room-banned-empty" class="hud-room-note" data-i18n="room.bannedEmpty">No banned visitors this session.</p>
</div>
`;

const MAX_COHOSTS = 5;
const MAX_SPOTLIGHT_SPEAKERS = 3;

const HOST_TOPIC_CONTROLS_HTML = `
<form id="hud-room-host-topic-form" class="room-custom-group" novalidate>
  <label id="hud-room-host-topic-label" for="hud-room-host-topic-input" class="eyebrow" data-i18n="room.hostTopicLabel">Room topic or pinned notice</label>
  <div class="room-custom-row">
    <input id="hud-room-host-topic-input" type="text" maxlength="160" autocomplete="off" placeholder="Set room topic or pinned notice" data-i18n-placeholder="room.hostTopicPlaceholder" />
    <button id="hud-room-host-topic-save" type="submit" class="room-custom-apply" data-i18n="room.hostTopicSave">Save</button>
    <button id="hud-room-host-topic-clear" type="button" class="hud-room-secondary-btn" data-i18n="room.hostTopicClear" hidden>Clear</button>
  </div>
</form>
`;

export function mountRoomSwitcherPopover(switcherEl = null, doc = document) {
  return mountTemplateRoot({
    container: switcherEl,
    containerId: 'hud-room-switcher',
    existingSelector: '.hud-room-popover',
    html: ROOM_SWITCHER_POPOVER_HTML,
    doc,
  });
}

const HUD_ROOM_KNOCK_PROMPT_HTML = `<form id="hud-room-knock-prompt" class="hud-room-knock-prompt" novalidate hidden>
  <p id="hud-room-knock-message" class="hud-room-knock-message"></p>
  <div id="hud-room-knock-passcode-row" class="room-custom-group" hidden>
    <label id="hud-room-knock-passcode-label" for="hud-room-knock-passcode-input" class="eyebrow"></label>
    <div class="room-custom-row">
      <input id="hud-room-knock-passcode-input" type="password" maxlength="64" autocomplete="off" placeholder="Enter room passcode" data-i18n-placeholder="room.passcodeInputPlaceholder" />
    </div>
  </div>
  <div id="hud-room-knock-note-row" class="room-custom-group">
    <label id="hud-room-knock-note-label" for="hud-room-knock-note-input" class="eyebrow" data-i18n="knock.noteLabel">Add a short note (optional, 120 chars)</label>
    <div class="room-custom-row">
      <input id="hud-room-knock-note-input" type="text" maxlength="120" autocomplete="off" placeholder="e.g. Quick question on Q4 slides" data-i18n-placeholder="knock.notePlaceholder" />
    </div>
  </div>
  <div class="hud-room-knock-actions">
    <button id="hud-room-knock-send" type="submit" class="room-custom-apply" data-i18n="room.knockButton">Knock to enter</button>
    <button id="hud-room-knock-cancel" type="button" class="hud-room-secondary-btn" data-i18n="room.knockCancel">Cancel</button>
  </div>
</form>`;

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
  onSetMegaphone = null,
  onMuteAll = null,
  onLowerAllHands = null,
  onRemoveCoHost = null,
  onUnbanPeer = null,
  onAdmitKnock = null,
  onDenyKnock = null,
  onKnockDecision = null,
  pendingKnocksById = null,
  onToggleFavoriteRoom = null,
  onRemoveSavedRoom = null,
  onShowToast = null,
  onAnnounce = null,
  announcer = null,
  now = () => Date.now(),
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
  maxSpotlightSpeakers = MAX_SPOTLIGHT_SPEAKERS,
  getState,
}) {
  const byIdEl = (id) => switcherEl?.querySelector(`#${id}`) ?? null;
  const dotEl = byIdEl('hud-room-dot');
  const totalMetaEl = byIdEl('hud-room-total-meta');
  const savedSectionEl = byIdEl('hud-room-saved-section');
  const favoritesGroupEl = byIdEl('hud-room-favorites-group');
  const favoritesListEl = byIdEl('hud-room-favorites-list');
  const recentGroupEl = byIdEl('hud-room-recent-group');
  const recentListEl = byIdEl('hud-room-recent-list');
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
  if (
    passcodePromptEl &&
    !byIdEl('hud-room-knock-prompt') &&
    typeof passcodePromptEl.insertAdjacentHTML === 'function'
  ) {
    passcodePromptEl.insertAdjacentHTML('afterend', HUD_ROOM_KNOCK_PROMPT_HTML);
  }
  const knockPromptEl = byIdEl('hud-room-knock-prompt');
  const knockMessageEl = byIdEl('hud-room-knock-message');
  const knockPasscodeRowEl = byIdEl('hud-room-knock-passcode-row');
  const knockPasscodeLabelEl = byIdEl('hud-room-knock-passcode-label');
  const knockPasscodeInputEl = byIdEl('hud-room-knock-passcode-input');
  const knockNoteLabelEl = byIdEl('hud-room-knock-note-label');
  const knockNoteInputEl = byIdEl('hud-room-knock-note-input');
  const knockSendEl = byIdEl('hud-room-knock-send');
  const knockCancelEl = byIdEl('hud-room-knock-cancel');
  const hostControlsEl = byIdEl('hud-room-host-controls');
  const hostPrivacySectionEl = byIdEl('hud-room-host-privacy-section');
  const unlistedToggleEl = byIdEl('hud-room-unlisted-toggle');
  const lockToggleEl = byIdEl('hud-room-lock-toggle');
  const pendingKnocksSectionEl = byIdEl('hud-room-pending-knocks-section');
  const pendingKnocksLabelEl = byIdEl('hud-room-pending-knocks-label');
  const pendingKnocksListEl = byIdEl('hud-room-pending-knocks-list');
  const pendingKnocksEmptyEl = byIdEl('hud-room-pending-knocks-empty');
  const knockBadgeEl = byIdEl('hud-room-knock-badge');
  const knockBadgeCountEl = byIdEl('hud-room-knock-count');
  const knockBadgeSrEl = byIdEl('hud-room-knock-sr');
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
  const megaphoneToggleEl = byIdEl('hud-room-megaphone-toggle');
  const spotlightLimitNoteEl = byIdEl('hud-room-spotlight-limit-note');
  const gatherAllEl = byIdEl('hud-room-gather-all');
  const gatherStatusEl = byIdEl('hud-room-gather-status');
  const muteAllEl = byIdEl('hud-room-mute-all');
  const lowerAllHandsEl = byIdEl('hud-room-lower-all-hands');
  const micsLockToggleEl = byIdEl('hud-room-mics-lock-toggle');
  const camerasLockToggleEl = byIdEl('hud-room-cameras-lock-toggle');
  const chatPauseToggleEl = byIdEl('hud-room-chat-pause-toggle');
  if (
    hostControlsEl &&
    !byIdEl('hud-room-cohosts-section') &&
    typeof hostControlsEl.insertAdjacentHTML === 'function'
  ) {
    hostControlsEl.insertAdjacentHTML('beforeend', HOST_COHOSTS_AND_BANS_HTML);
  }
  const coHostsLabelEl = byIdEl('hud-room-cohosts-label');
  const coHostsListEl = byIdEl('hud-room-cohosts-list');
  const coHostsEmptyEl = byIdEl('hud-room-cohosts-empty');
  const bannedLabelEl = byIdEl('hud-room-banned-label');
  const bannedListEl = byIdEl('hud-room-banned-list');
  const bannedEmptyEl = byIdEl('hud-room-banned-empty');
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
  const knockSession = createKnockSession({ closeStaleSocket: (socket) => socket.close() });
  let promptTargetRoomId = null;
  let passcodePromptOpener = null;
  let knockPromptTargetRoomId = null;
  let knockPromptRequiresPasscode = false;
  let knockPromptOpener = null;
  let pendingHostPasscodeAction = null;
  let switchTokenSeq = 0;
  let gatherCooldownUntil = 0;
  let gatherCooldownTimer = null;
  let pendingKnocksTimer = null;
  let activePendingKnockEntries = [];
  let lastGatherStatusMode = 'ready';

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
    setElementDisabled(gatherAllEl, true, {
      doc: getDoc(),
      candidates: [muteAllEl, lowerAllHandsEl, unlistedToggleEl, summaryEl],
    });
  }

  function syncGatherCooldownUI({ announce = true } = {}) {
    clearGatherCooldownTimer();
    const remainingMs = Math.max(0, gatherCooldownUntil - now());
    const unavailable = isHostUnavailableForGather();
    const prevMode = lastGatherStatusMode;
    if (remainingMs > 0) {
      const seconds = Math.max(1, Math.ceil(remainingMs / 1000));
      const nextMode = unavailable ? 'unavailable' : 'cooldown';
      const message = unavailable
        ? t('room.hostGatherUnavailable')
        : t('room.hostGatherCooldown', { seconds });
      disableGatherAllButton();
      lastGatherStatusMode = nextMode;
      setInlineStatusState({
        statusEl: gatherStatusEl,
        controls: gatherAllEl,
        message,
        announcer,
        dedupeKey: 'hud-room-gather-status',
        announce: announce && prevMode !== nextMode,
      });
      const delayMs = remainingMs % 1000 || 1000;
      gatherCooldownTimer = setTimeoutFn(() => {
        gatherCooldownTimer = null;
        syncGatherCooldownUI({ announce: true });
      }, delayMs);
      gatherCooldownTimer?.unref?.();
      return;
    }
    gatherCooldownUntil = 0;
    if (unavailable) {
      disableGatherAllButton();
      lastGatherStatusMode = 'unavailable';
      setInlineStatusState({
        statusEl: gatherStatusEl,
        controls: gatherAllEl,
        message: t('room.hostGatherUnavailable'),
        announcer,
        dedupeKey: 'hud-room-gather-status',
        announce: announce && prevMode !== 'unavailable',
      });
      return;
    }
    if (gatherAllEl) {
      gatherAllEl.disabled = false;
    }
    lastGatherStatusMode = 'ready';
    const finishedCooldown = announce && prevMode === 'cooldown';
    setInlineStatusState({
      statusEl: gatherStatusEl,
      controls: gatherAllEl,
      message: '',
      announcer,
      dedupeKey: 'hud-room-gather-status',
      announce: false,
      resetOnClear: !finishedCooldown,
    });
    if (finishedCooldown) {
      announcer?.announcePolite?.(t('room.hostGatherReady'), {
        dedupeKey: 'hud-room-gather-status',
      });
    }
  }

  function clearGatherCooldown({ announce = false } = {}) {
    gatherCooldownUntil = 0;
    syncGatherCooldownUI({ announce });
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

  const getStarLabel = (roomName, starred) =>
    t(starred ? 'room.unstarRoomAria' : 'room.starRoomAria', { room: roomName });
  const getRemoveLabel = (roomName) => t('room.removeSavedAria', { room: roomName });
  const isRoomFavorited = (roomId) => {
    const favorites = getState?.()?.favoriteRooms;
    return Array.isArray(favorites) && favorites.includes(roomId);
  };
  const firstChipButton = (container) => container?.querySelector?.('button') ?? null;

  const chipReconciler = createRoomChipReconciler({
    roomList: listEl,
    focusFallback: summaryEl,
    onSelect: (roomId) => {
      switchRoom(roomId, { clearCustomInput: true });
    },
    onToggleFavorite: onToggleFavoriteRoom,
    isFavorite: isRoomFavorited,
    formatRoomName,
    getFullLabel: () => t('room.chipFull'),
    getLockedLabel: () => t('room.chipLocked'),
    getPasscodeLabel: () => t('room.chipPasscode'),
    getUnlistedLabel: () => t('room.chipUnlisted'),
    getStarLabel,
  });

  const favoritesReconciler = favoritesListEl
    ? createRoomChipReconciler({
        roomList: favoritesListEl,
        focusFallback: () => firstChipButton(recentListEl) ?? firstChipButton(listEl) ?? summaryEl,
        onSelect: (roomId) => {
          switchRoom(roomId, { clearCustomInput: true });
        },
        onToggleFavorite: onToggleFavoriteRoom,
        onRemove: onRemoveSavedRoom
          ? (roomId) => onRemoveSavedRoom(roomId, { scope: 'all' })
          : null,
        isFavorite: () => true,
        formatRoomName,
        getFullLabel: () => t('room.chipFull'),
        getLockedLabel: () => t('room.chipLocked'),
        getPasscodeLabel: () => t('room.chipPasscode'),
        getUnlistedLabel: () => t('room.chipUnlisted'),
        getStarLabel,
        getRemoveLabel,
      })
    : null;

  const recentReconciler = recentListEl
    ? createRoomChipReconciler({
        roomList: recentListEl,
        focusFallback: () =>
          firstChipButton(favoritesListEl) ?? firstChipButton(listEl) ?? summaryEl,
        onSelect: (roomId) => {
          switchRoom(roomId, { clearCustomInput: true });
        },
        onToggleFavorite: onToggleFavoriteRoom,
        onRemove: onRemoveSavedRoom
          ? (roomId) => onRemoveSavedRoom(roomId, { scope: 'recent' })
          : null,
        isFavorite: () => false,
        formatRoomName,
        getFullLabel: () => t('room.chipFull'),
        getLockedLabel: () => t('room.chipLocked'),
        getPasscodeLabel: () => t('room.chipPasscode'),
        getUnlistedLabel: () => t('room.chipUnlisted'),
        getStarLabel,
        getRemoveLabel,
      })
    : null;

  function resolveErrorMessage(state) {
    if (!state) return null;
    if (state.rawMessage) return state.rawMessage;
    if (state.key) return t(state.key, state.vars ?? null);
    return null;
  }

  function setError({ key = null, vars = null, rawMessage = null, announce = true } = {}) {
    errorState = key || rawMessage ? { key, vars, rawMessage } : null;
    const errorTargetInput =
      promptTargetRoomId && passcodePromptInputEl
        ? passcodePromptInputEl
        : knockPromptTargetRoomId && knockPromptRequiresPasscode && knockPasscodeInputEl
          ? knockPasscodeInputEl
          : inputEl;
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
    if (knockPasscodeInputEl && knockPasscodeInputEl !== inputEl) {
      setFieldErrorState({
        input: knockPasscodeInputEl,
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

  function syncKnockPromptCopy() {
    if (!knockPromptEl) return;
    if (knockSendEl) knockSendEl.textContent = t('room.knockButton');
    if (knockCancelEl) knockCancelEl.textContent = t('room.knockCancel');
    if (knockPasscodeLabelEl) {
      knockPasscodeLabelEl.textContent = t('room.hostPasscodeLabel');
    }
    if (knockPasscodeInputEl) {
      knockPasscodeInputEl.placeholder = t('room.passcodeInputPlaceholder');
    }
    if (knockNoteLabelEl) {
      knockNoteLabelEl.textContent = t('knock.noteLabel');
    }
    if (knockNoteInputEl) {
      knockNoteInputEl.placeholder = t('knock.notePlaceholder');
    }
    if (!knockPromptTargetRoomId) return;
    const roomLabel = formatRoomName(knockPromptTargetRoomId);
    if (knockPasscodeLabelEl) {
      knockPasscodeLabelEl.textContent = t('room.passcodePromptTitle', { room: roomLabel });
    }
    if (knockMessageEl) {
      knockMessageEl.textContent =
        knockSession.getTargetRoomId() === knockPromptTargetRoomId
          ? t('knock.waitingStatus', { room: roomLabel })
          : t('room.knockPromptTitle', { room: roomLabel });
    }
    if (knockPasscodeRowEl) {
      knockPasscodeRowEl.hidden = !knockPromptRequiresPasscode;
    }
  }

  function hideKnockPrompt({ clearInputValue = true } = {}) {
    const opener = knockPromptOpener;
    knockPromptOpener = null;
    knockPromptTargetRoomId = null;
    knockPromptRequiresPasscode = false;
    setElementHidden(knockPromptEl, true, {
      doc: getDoc(),
      candidates: [opener, inputEl, summaryEl],
    });
    if (clearInputValue && knockPasscodeInputEl) knockPasscodeInputEl.value = '';
    if (clearInputValue && knockNoteInputEl) knockNoteInputEl.value = '';
  }

  function showKnockPrompt(roomId, { hasPasscode = false, passcode = '', errorKey = null } = {}) {
    if (!knockPromptEl) return false;
    hidePasscodePrompt();
    const active = getDoc()?.activeElement ?? null;
    const isInsidePrompt =
      Boolean(active) &&
      (active === knockPromptEl ||
        (typeof knockPromptEl.contains === 'function' && knockPromptEl.contains(active)));
    if (active && !isInsidePrompt) {
      knockPromptOpener = active;
    }
    knockPromptTargetRoomId = roomId;
    knockPromptRequiresPasscode = Boolean(hasPasscode);
    if (knockPasscodeInputEl && passcode) {
      knockPasscodeInputEl.value = passcode;
    }
    knockPromptEl.hidden = false;
    syncKnockPromptCopy();
    if (errorKey) {
      setError({ key: errorKey });
    } else {
      clearError();
      announcer?.announcePolite?.(t('room.knockPromptTitle', { room: formatRoomName(roomId) }), {
        dedupeKey: 'hud-room-knock-prompt',
      });
    }
    if (knockPromptRequiresPasscode && knockPasscodeInputEl) {
      knockPasscodeInputEl.focus?.();
    } else {
      knockSendEl?.focus?.();
    }
    return true;
  }

  function cancelPendingKnock({ sendCancel = true, hidePrompt = false } = {}) {
    knockSession.cancel({ sendCancel });
    if (hidePrompt) {
      hideKnockPrompt();
    } else {
      syncKnockPromptCopy();
    }
    renderStatus({ announce: false });
  }

  function startKnock(roomId, passcode = '', note = '') {
    const { hasSelf, sessionName } = getState();
    if (!hasSelf || !sessionName || !roomId) return false;
    cancelPendingSwitch({ notifyFailure: false });
    clearError();
    const roomLabel = formatRoomName(roomId);
    const failKnock = ({
      key = null,
      vars = null,
      rawMessage = null,
      needPasscode = false,
    } = {}) => {
      if (needPasscode) {
        knockPromptRequiresPasscode = true;
      }
      syncKnockPromptCopy();
      setError(key ? { key, vars } : rawMessage ? { rawMessage } : { key: 'room.switchFailed' });
      renderStatus({ announce: false });
      if (needPasscode && knockPasscodeInputEl) {
        knockPasscodeInputEl.focus?.();
      }
      if (switcherEl?.open) {
        onFetchRoomOccupancy?.();
      } else {
        const toastMsg = key ? t(key, vars) : rawMessage || t('room.switchFailed');
        onShowToast?.(t('room.knockSummary'), toastMsg);
      }
    };

    knockSession.start({
      roomId,
      name: sessionName,
      passcode,
      note,
      onAdmitted: (admissionToken) => {
        hideKnockPrompt();
        switchRoom(roomId, { passcode, admissionToken });
      },
      onDenied: (packet) => {
        const reason = typeof packet?.reason === 'string' ? packet.reason.trim() : '';
        if (reason) {
          failKnock({
            key: 'knock.deniedWithReasonStatus',
            vars: { room: roomLabel, reason },
          });
        } else {
          failKnock({ key: 'knock.deniedStatus', vars: { room: roomLabel } });
        }
      },
      onExpired: ({ reason }) => {
        const key = reason === 'room_closed' ? 'knock.roomClosedStatus' : 'knock.expiredStatus';
        failKnock({ key, vars: { room: roomLabel } });
      },
      onRoomNotLocked: () => {
        hideKnockPrompt();
        switchRoom(roomId, { passcode });
      },
      onError: ({ code, message }) => {
        if (code === 'passcode_required') {
          failKnock({ key: 'room.passcodeRequired', needPasscode: true });
        } else if (code === 'invalid_passcode') {
          failKnock({ key: 'room.invalidPasscode', needPasscode: true });
        } else if (code === 'kicked_by_host') {
          failKnock({ key: 'room.kickedError' });
        } else if (code === 'banned_by_host') {
          failKnock({ key: 'room.bannedError' });
        } else if (code === 'knock_rate_limited') {
          failKnock({ key: 'knock.rateLimited' });
        } else if (code === 'knock_denied_cooldown') {
          failKnock({ key: 'knock.deniedCooldown' });
        } else if (code === 'knock_queue_full') {
          failKnock({ key: 'knock.queueFull' });
        } else if (code === 'room_not_found') {
          failKnock({ key: 'knock.roomNotFound' });
        } else {
          failKnock({ rawMessage: message || null });
        }
      },
      onClose: () => {
        failKnock();
      },
    });
    knockPromptTargetRoomId = roomId;
    if (knockPromptEl) knockPromptEl.hidden = false;
    syncKnockPromptCopy();
    renderStatus();
    return true;
  }

  function hidePasscodePrompt({ clearInputValue = true } = {}) {
    const opener = passcodePromptOpener;
    passcodePromptOpener = null;
    promptTargetRoomId = null;
    setElementHidden(passcodePromptEl, true, {
      doc: getDoc(),
      candidates: [opener, inputEl, summaryEl],
    });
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
    if (!knockSession.isPending()) hideKnockPrompt();
  }

  function isSwitching() {
    return Boolean(pendingSwitch);
  }

  function cancelPendingSwitch({ notifyFailure = true } = {}) {
    cancelPendingKnock({ sendCancel: true, hidePrompt: false });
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
    const {
      clearCustomInput = false,
      unlisted = false,
      passcode = '',
      topic = '',
      admissionToken = '',
    } = options;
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
    if (knockPromptTargetRoomId && knockPromptTargetRoomId !== normalized) {
      cancelPendingKnock({ sendCancel: true, hidePrompt: true });
    }
    if (clearCustomInput) clearInput();
    if (normalized === activeRoomId) {
      cancelPendingSwitch();
      onClosePopover?.();
      return true;
    }
    if (roomSummary && !isAutoOverflowRoom(normalized)) {
      const target = roomSummary.rooms.find((r) => r.id === normalized);
      if (target?.locked && !admissionToken) {
        if (showKnockPrompt(normalized, { hasPasscode: Boolean(target.hasPasscode), passcode })) {
          return false;
        }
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
    const fail = ({
      key = null,
      vars = null,
      rawMessage = null,
      passcodePromptKey = null,
    } = {}) => {
      cleanup();
      pendingSwitch = null;
      if (passcodePromptKey && passcodePromptEl) {
        showPasscodePrompt(normalized, passcodePromptKey);
      } else {
        setError(key ? { key, vars } : rawMessage ? { rawMessage } : { key: 'room.switchFailed' });
      }
      renderStatus();
      if (switcherEl?.open) onFetchRoomOccupancy?.();
      else {
        const toastMsg = key ? t(key, vars) : rawMessage || t('room.switchFailed');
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
      const { selfProfile, homeSpotId } = getState();
      const joinPayload = { type: 'join', name: sessionName };
      if (selfProfile) joinPayload.profile = normalizeVisitorProfile(selfProfile);
      if (typeof homeSpotId === 'string' && homeSpotId.trim()) {
        joinPayload.homeSpotId = homeSpotId.trim();
      }
      if (unlisted) joinPayload.unlisted = true;
      if (passcode) joinPayload.passcode = passcode;
      if (topic) joinPayload.topic = topic;
      if (admissionToken) joinPayload.admissionToken = admissionToken;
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
          if (knockPromptEl) {
            pendingSwitch = null;
            showKnockPrompt(normalized, { hasPasscode: false, passcode });
            renderStatus({ announce: false });
          } else {
            fail({ key: 'room.lockedError' });
          }
        } else if (packet.code === 'kicked_by_host') {
          const retryAfterMs =
            typeof packet.retryAfterMs === 'number' && Number.isFinite(packet.retryAfterMs)
              ? Math.max(0, packet.retryAfterMs)
              : 0;
          if (retryAfterMs > 0) {
            fail({
              key: 'room.kickedErrorCooldown',
              vars: { time: formatCooldownClock(Math.ceil(retryAfterMs / 1_000)) },
            });
          } else {
            fail({ key: 'room.kickedError' });
          }
        } else if (packet.code === 'banned_by_host') {
          fail({ key: 'room.bannedError' });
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

  function captureFocusedMgmtAction(listEl, dataAttr) {
    const doc = getDoc();
    const active = doc?.activeElement ?? null;
    if (!listEl || !active || (typeof listEl.contains === 'function' && !listEl.contains(active))) {
      return null;
    }
    const buttons =
      typeof listEl.querySelectorAll === 'function' ? [...listEl.querySelectorAll('button')] : [];
    const index = buttons.indexOf(active);
    const id = active.getAttribute?.(dataAttr) ?? null;
    return { id, index };
  }

  function restoreFocusedMgmtAction(listEl, dataAttr, focusState) {
    if (!focusState || !listEl) return;
    const buttons =
      typeof listEl.querySelectorAll === 'function' ? [...listEl.querySelectorAll('button')] : [];
    const byId = focusState.id
      ? buttons.find((btn) => btn.getAttribute?.(dataAttr) === focusState.id)
      : null;
    if (byId) {
      byId.focus?.();
      return;
    }
    if (buttons.length > 0) {
      const nextIndex = Math.min(Math.max(0, focusState.index), buttons.length - 1);
      buttons[nextIndex]?.focus?.();
      return;
    }
    (muteAllEl || gatherAllEl || summaryEl)?.focus?.();
  }

  function stopPendingKnocksTimer() {
    if (pendingKnocksTimer !== null) {
      clearIntervalFn(pendingKnocksTimer);
      pendingKnocksTimer = null;
    }
  }

  function formatKnockRemaining(expiresAt) {
    if (!Number.isFinite(expiresAt)) return '';
    const seconds = Math.max(0, Math.ceil((expiresAt - now()) / 1000));
    return t('knock.remainingSeconds', { seconds });
  }

  function captureFocusedKnockAction() {
    const doc = getDoc();
    const active = doc?.activeElement ?? null;
    if (
      !pendingKnocksListEl ||
      !active ||
      (typeof pendingKnocksListEl.contains === 'function' && !pendingKnocksListEl.contains(active))
    ) {
      return null;
    }
    const buttons =
      typeof pendingKnocksListEl.querySelectorAll === 'function'
        ? [...pendingKnocksListEl.querySelectorAll('button')]
        : [];
    const index = buttons.indexOf(active);
    const knockId = active.getAttribute?.('data-knock-id') ?? null;
    const action = active.getAttribute?.('data-knock-action') ?? null;
    return { knockId, action, index };
  }

  function restoreFocusedKnockAction(focusState) {
    if (!focusState || !pendingKnocksListEl) return;
    const buttons =
      typeof pendingKnocksListEl.querySelectorAll === 'function'
        ? [...pendingKnocksListEl.querySelectorAll('button')]
        : [];
    const exact =
      focusState.knockId && focusState.action
        ? buttons.find(
            (btn) =>
              btn.getAttribute?.('data-knock-id') === focusState.knockId &&
              btn.getAttribute?.('data-knock-action') === focusState.action,
          )
        : null;
    if (exact) {
      exact.focus?.();
      return;
    }
    if (buttons.length > 0) {
      const nextIndex = Math.min(Math.max(0, focusState.index), buttons.length - 1);
      buttons[nextIndex]?.focus?.();
      return;
    }
    (lockToggleEl || unlistedToggleEl || summaryEl)?.focus?.();
  }

  function tickPendingKnockCountdowns() {
    if (!pendingKnocksListEl || activePendingKnockEntries.length === 0) {
      stopPendingKnocksTimer();
      return;
    }
    const nowMs = now();
    let anyExpired = false;
    for (const entry of activePendingKnockEntries) {
      if (Number.isFinite(entry.expiresAt) && entry.expiresAt <= nowMs) {
        anyExpired = true;
        break;
      }
    }
    if (anyExpired) {
      renderPendingKnocks();
      return;
    }
    const countdownEls =
      typeof pendingKnocksListEl.querySelectorAll === 'function'
        ? [...pendingKnocksListEl.querySelectorAll('[data-knock-countdown-id]')]
        : [];
    const byId = new Map(activePendingKnockEntries.map((entry) => [entry.knockId, entry]));
    for (const el of countdownEls) {
      const id = el.getAttribute?.('data-knock-countdown-id');
      const entry = id ? byId.get(id) : null;
      if (entry) {
        const nextText = formatKnockRemaining(entry.expiresAt);
        if (el.textContent !== nextText) {
          el.textContent = nextText;
        }
      }
    }
  }

  function syncKnockBadge(count) {
    if (!knockBadgeEl) return;
    const safeCount = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
    knockBadgeEl.hidden = safeCount === 0;
    if (safeCount === 0) {
      if (knockBadgeCountEl) knockBadgeCountEl.textContent = '0';
      if (knockBadgeSrEl) knockBadgeSrEl.textContent = '';
      knockBadgeEl.removeAttribute?.('title');
      return;
    }
    if (knockBadgeCountEl) knockBadgeCountEl.textContent = String(safeCount);
    const label =
      safeCount === 1 ? t('knock.badgeSingular') : t('knock.badgePlural', { count: safeCount });
    if (knockBadgeSrEl) knockBadgeSrEl.textContent = label;
    knockBadgeEl.title = label;
  }

  function renderPendingKnocks(overrides = null) {
    const state = getState?.() ?? {};
    const activeRoomId = overrides?.activeRoomId ?? state.activeRoomId;
    const roomSettings = overrides?.roomSettings ?? state.roomSettings;
    const rawEntries =
      overrides?.pendingKnocks ??
      state.pendingKnocks ??
      (pendingKnocksById ? Array.from(pendingKnocksById.values()) : []);
    const isCustomRoom = !isAutoOverflowRoom(activeRoomId);
    const isPrimaryHost = isCustomRoom && Boolean(roomSettings?.isHost);
    const nowMs = now();
    const entries = Array.isArray(rawEntries)
      ? rawEntries
          .filter(
            (entry) =>
              entry &&
              typeof entry.knockId === 'string' &&
              entry.knockId &&
              (!Number.isFinite(entry.expiresAt) || entry.expiresAt > nowMs),
          )
          .sort(
            (a, b) =>
              (a.expiresAt ?? Infinity) - (b.expiresAt ?? Infinity) ||
              (a.receivedAt ?? 0) - (b.receivedAt ?? 0),
          )
      : [];
    syncKnockBadge(isPrimaryHost ? entries.length : 0);
    if (!pendingKnocksSectionEl) return;
    const shouldShowSection =
      isPrimaryHost && (Boolean(roomSettings?.locked) || entries.length > 0);
    setElementHidden(pendingKnocksSectionEl, !shouldShowSection, {
      doc: getDoc(),
      candidates: [lockToggleEl, unlistedToggleEl, summaryEl],
    });
    if (!shouldShowSection) {
      activePendingKnockEntries = [];
      stopPendingKnocksTimer();
      return;
    }
    activePendingKnockEntries = entries;
    if (pendingKnocksLabelEl) {
      pendingKnocksLabelEl.textContent = t('knock.pendingHeading', { count: entries.length });
    }
    const doc = getDoc();
    if (pendingKnocksListEl && doc?.createElement) {
      pendingKnocksListEl.setAttribute?.(
        'aria-labelledby',
        pendingKnocksLabelEl?.id || 'hud-room-pending-knocks-label',
      );
      const focusState = captureFocusedKnockAction();
      pendingKnocksListEl.textContent = '';
      for (const entry of entries) {
        const visitorLabel = entry.name || entry.knockId;
        const li = doc.createElement('li');
        li.className = 'hud-room-knock-row';
        li.dataset.knockId = entry.knockId;

        const info = doc.createElement('div');
        info.className = 'hud-room-knock-info';

        const nameRow = doc.createElement('div');
        nameRow.className = 'hud-room-knock-name-row';

        const nameEl = doc.createElement('span');
        nameEl.className = 'hud-room-knock-name';
        nameEl.textContent = visitorLabel;
        nameRow.append(nameEl);

        if (Number.isFinite(entry.expiresAt)) {
          const sepEl = doc.createElement('span');
          sepEl.className = 'hud-room-knock-sep';
          sepEl.setAttribute('aria-hidden', 'true');
          sepEl.textContent = '·';

          const countdownEl = doc.createElement('span');
          countdownEl.className = 'hud-room-knock-countdown';
          countdownEl.setAttribute('data-knock-countdown-id', entry.knockId);
          countdownEl.textContent = formatKnockRemaining(entry.expiresAt);
          nameRow.append(sepEl, countdownEl);
        }

        info.append(nameRow);

        if (typeof entry.note === 'string' && entry.note.trim()) {
          const noteEl = doc.createElement('span');
          noteEl.className = 'hud-room-knock-note';
          noteEl.textContent = entry.note.trim();
          info.append(noteEl);
        }

        const actions = doc.createElement('div');
        actions.className = 'hud-room-knock-row-actions';

        const admitBtn = doc.createElement('button');
        admitBtn.type = 'button';
        admitBtn.className = 'hud-room-knock-admit-btn';
        admitBtn.setAttribute('data-knock-id', entry.knockId);
        admitBtn.setAttribute('data-knock-action', 'admit');
        admitBtn.textContent = t('knock.admitAction');
        admitBtn.setAttribute('aria-label', t('knock.admitActionAria', { name: visitorLabel }));

        const denyBtn = doc.createElement('button');
        denyBtn.type = 'button';
        denyBtn.className = 'hud-room-secondary-btn hud-room-knock-deny-btn';
        denyBtn.setAttribute('data-knock-id', entry.knockId);
        denyBtn.setAttribute('data-knock-action', 'deny');
        denyBtn.textContent = t('knock.denyAction');
        denyBtn.setAttribute('aria-label', t('knock.denyActionAria', { name: visitorLabel }));

        actions.append(admitBtn, denyBtn);
        li.append(info, actions);
        pendingKnocksListEl.append(li);
      }
      pendingKnocksListEl.hidden = entries.length === 0;
      restoreFocusedKnockAction(focusState);
    }
    if (pendingKnocksEmptyEl) {
      pendingKnocksEmptyEl.textContent = t('knock.pendingEmpty');
      pendingKnocksEmptyEl.hidden = entries.length > 0;
    }
    if (entries.length > 0 && pendingKnocksTimer === null) {
      pendingKnocksTimer = setIntervalFn(tickPendingKnockCountdowns, 1000);
    } else if (entries.length === 0) {
      stopPendingKnocksTimer();
    }
  }

  function renderCoHostsAndBans(roomSettings, { isPrimaryHost, sessionName, coHosts }) {
    const doc = getDoc();
    const coHostEntries = Array.isArray(coHosts)
      ? coHosts
      : Array.isArray(roomSettings?.coHostIds)
        ? roomSettings.coHostIds.map((id) => ({ id, name: id }))
        : [];
    if (coHostsLabelEl) {
      coHostsLabelEl.textContent = t('room.coHostsLabel', {
        count: coHostEntries.length,
        max: MAX_COHOSTS,
      });
    }
    if (coHostsListEl && doc?.createElement) {
      const focusState = captureFocusedMgmtAction(coHostsListEl, 'data-cohost-remove-id');
      coHostsListEl.textContent = '';
      for (const entry of coHostEntries) {
        const li = doc.createElement('li');
        li.className = 'hud-room-mgmt-row';
        li.dataset.playerId = entry.id;
        const info = doc.createElement('div');
        info.className = 'hud-room-mgmt-info';
        const nameRow = doc.createElement('div');
        nameRow.className = 'hud-room-mgmt-name-row';
        const nameEl = doc.createElement('span');
        nameEl.className = 'hud-room-mgmt-name';
        nameEl.textContent = entry.name || entry.id;
        const badgeEl = doc.createElement('span');
        badgeEl.className = 'roster-cohost-badge';
        badgeEl.textContent = t('roster.coHostBadge');
        nameRow.append(nameEl, badgeEl);
        info.append(nameRow);
        li.append(info);
        if (isPrimaryHost) {
          const removeBtn = doc.createElement('button');
          removeBtn.type = 'button';
          removeBtn.className = 'hud-room-secondary-btn hud-room-mgmt-action';
          removeBtn.setAttribute('data-cohost-remove-id', entry.id);
          removeBtn.textContent = t('room.coHostRemove');
          removeBtn.setAttribute(
            'aria-label',
            t('room.coHostRemoveAria', { name: entry.name || entry.id }),
          );
          li.append(removeBtn);
        }
        coHostsListEl.append(li);
      }
      coHostsListEl.hidden = coHostEntries.length === 0;
      restoreFocusedMgmtAction(coHostsListEl, 'data-cohost-remove-id', focusState);
    }
    if (coHostsEmptyEl) {
      coHostsEmptyEl.textContent = t('room.coHostsEmpty');
      coHostsEmptyEl.hidden = coHostEntries.length > 0;
    }

    const bannedList = Array.isArray(roomSettings?.bannedList) ? roomSettings.bannedList : [];
    if (bannedLabelEl) {
      bannedLabelEl.textContent = t('room.bannedLabel', { count: bannedList.length });
    }
    if (bannedListEl && doc?.createElement) {
      const focusState = captureFocusedMgmtAction(bannedListEl, 'data-unban-id');
      bannedListEl.textContent = '';
      for (const entry of bannedList) {
        const li = doc.createElement('li');
        li.className = 'hud-room-mgmt-row';
        li.dataset.banId = entry.banId;
        const info = doc.createElement('div');
        info.className = 'hud-room-mgmt-info';
        const nameEl = doc.createElement('span');
        nameEl.className = 'hud-room-mgmt-name';
        nameEl.textContent = entry.name || entry.banId;
        const metaEl = doc.createElement('span');
        metaEl.className = 'hud-room-mgmt-meta';
        const byDisplay =
          entry.byName && sessionName && entry.byName === sessionName
            ? t('room.bannedByYou')
            : entry.byName || t('roster.hostBadge');
        metaEl.textContent = t('room.bannedMeta', { byName: byDisplay });
        info.append(nameEl, metaEl);
        const unbanBtn = doc.createElement('button');
        unbanBtn.type = 'button';
        unbanBtn.className = 'hud-room-secondary-btn hud-room-mgmt-action';
        unbanBtn.setAttribute('data-unban-id', entry.banId);
        unbanBtn.textContent = t('room.unban');
        unbanBtn.setAttribute(
          'aria-label',
          t('room.unbanAria', { name: entry.name || entry.banId }),
        );
        li.append(info, unbanBtn);
        bannedListEl.append(li);
      }
      bannedListEl.hidden = bannedList.length === 0;
      restoreFocusedMgmtAction(bannedListEl, 'data-unban-id', focusState);
    }
    if (bannedEmptyEl) {
      bannedEmptyEl.textContent = t('room.bannedEmpty');
      bannedEmptyEl.hidden = bannedList.length > 0;
    }
  }

  function renderHostControls(
    activeRoomId,
    roomSettings,
    { announce = true, announceHostPasscode = false } = {},
  ) {
    if (!hostControlsEl) return;
    const isCustomRoom = !isAutoOverflowRoom(activeRoomId);
    const isPrimaryHost = isCustomRoom && Boolean(roomSettings?.isHost);
    const isCoHost = isCustomRoom && !isPrimaryHost && Boolean(roomSettings?.isCoHost);
    const isModeratorInCustom = isPrimaryHost || isCoHost;
    setElementHidden(hostControlsEl, !isModeratorInCustom, {
      doc: getDoc(),
      candidates: [inputEl, summaryEl],
    });
    if (!isModeratorInCustom) {
      pendingHostPasscodeAction = null;
      clearGatherCooldown({ announce: false });
      clearHostPasscodeError();
      stopPendingKnocksTimer();
      activePendingKnockEntries = [];
      syncKnockBadge(0);
      return;
    }
    if (hostPrivacySectionEl) {
      setElementHidden(hostPrivacySectionEl, !isPrimaryHost, {
        doc: getDoc(),
        candidates: [gatherAllEl, muteAllEl, summaryEl],
      });
    } else {
      setElementHidden(unlistedToggleEl, !isPrimaryHost, {
        doc: getDoc(),
        candidates: [gatherAllEl, muteAllEl, summaryEl],
      });
      setElementHidden(lockToggleEl, !isPrimaryHost, {
        doc: getDoc(),
        candidates: [gatherAllEl, muteAllEl, summaryEl],
      });
      setElementHidden(hostPasscodeFormEl, !isPrimaryHost, {
        doc: getDoc(),
        candidates: [gatherAllEl, muteAllEl, summaryEl],
      });
    }
    if (hostTopicFormEl) {
      setElementHidden(hostTopicFormEl, !isPrimaryHost, {
        doc: getDoc(),
        candidates: [gatherAllEl, muteAllEl, summaryEl],
      });
    }
    if (!isPrimaryHost) {
      pendingHostPasscodeAction = null;
      clearHostPasscodeError();
      stopPendingKnocksTimer();
      activePendingKnockEntries = [];
    }
    const isUnlisted = Boolean(roomSettings?.unlisted);
    const isLocked = Boolean(roomSettings?.locked);
    const isMicsLocked = Boolean(roomSettings?.micsLocked);
    const isCamerasLocked = Boolean(roomSettings?.camerasLocked);
    const isChatPaused = Boolean(roomSettings?.chatPaused);
    const hasPasscode = Boolean(roomSettings?.hasPasscode);
    const currentTopic = typeof roomSettings?.topic === 'string' ? roomSettings.topic : '';
    if (isPrimaryHost) {
      if (unlistedToggleEl) {
        unlistedToggleEl.setAttribute('aria-pressed', String(isUnlisted));
        unlistedToggleEl.classList.toggle('is-active', isUnlisted);
      }
      if (lockToggleEl) {
        lockToggleEl.setAttribute('aria-pressed', String(isLocked));
        lockToggleEl.classList.toggle('is-active', isLocked);
      }
      setElementHidden(hostPasscodeClearEl, !hasPasscode, {
        doc: getDoc(),
        candidates: [hostPasscodeInputEl, lockToggleEl, summaryEl],
      });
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
        setElementHidden(hostTopicClearEl, !currentTopic, {
          doc: getDoc(),
          candidates: [hostTopicInputEl, hostTopicSaveEl, summaryEl],
        });
      }
    }
    if (hostModerationLabelEl) {
      hostModerationLabelEl.textContent = t('room.hostModerationLabel');
    }
    const state = getState?.() ?? {};
    renderPendingKnocks({
      activeRoomId,
      roomSettings,
      pendingKnocks: state.pendingKnocks,
    });
    const selfId = state.selfId ?? null;
    const spotlightSpeakerIds = Array.isArray(roomSettings?.spotlightSpeakerIds)
      ? roomSettings.spotlightSpeakerIds
      : [];
    const resolvedMaxSpotlightSpeakers =
      Number.isFinite(maxSpotlightSpeakers) && maxSpotlightSpeakers > 0
        ? Math.floor(maxSpotlightSpeakers)
        : MAX_SPOTLIGHT_SPEAKERS;
    const isMegaphoneActive = Boolean(selfId && spotlightSpeakerIds.includes(selfId));
    const megaphoneAtLimit =
      !isMegaphoneActive && spotlightSpeakerIds.length >= resolvedMaxSpotlightSpeakers;
    if (megaphoneToggleEl) {
      megaphoneToggleEl.textContent = t('room.hostMegaphoneToggle');
      megaphoneToggleEl.setAttribute('aria-pressed', String(isMegaphoneActive));
      megaphoneToggleEl.classList.toggle('is-active', isMegaphoneActive);
      megaphoneToggleEl.dataset.state = isMegaphoneActive ? 'on' : 'off';
      setElementDisabled(megaphoneToggleEl, megaphoneAtLimit, {
        doc: getDoc(),
        candidates: [gatherAllEl, muteAllEl, lowerAllHandsEl, unlistedToggleEl, summaryEl],
      });
      megaphoneToggleEl.title = megaphoneAtLimit
        ? t('moderation.spotlightLimitReached', { max: resolvedMaxSpotlightSpeakers })
        : '';
    }
    setInlineStatusState({
      statusEl: spotlightLimitNoteEl,
      controls: megaphoneToggleEl,
      message: megaphoneAtLimit
        ? t('room.hostSpotlightLimitNote', {
            count: spotlightSpeakerIds.length,
            max: resolvedMaxSpotlightSpeakers,
          })
        : '',
      announce: false,
    });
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
    if (camerasLockToggleEl) {
      camerasLockToggleEl.textContent = t('room.hostCamerasLockToggle');
      camerasLockToggleEl.setAttribute('aria-pressed', String(isCamerasLocked));
      camerasLockToggleEl.classList.toggle('is-active', isCamerasLocked);
    }
    if (chatPauseToggleEl) {
      chatPauseToggleEl.textContent = t('room.hostChatPauseToggle');
      chatPauseToggleEl.setAttribute('aria-pressed', String(isChatPaused));
      chatPauseToggleEl.classList.toggle('is-active', isChatPaused);
    }
    renderCoHostsAndBans(roomSettings, {
      isPrimaryHost,
      sessionName: state.sessionName ?? '',
      coHosts: state.coHosts ?? null,
    });
    syncGatherCooldownUI({ announce });
  }

  function renderStatus({ announce = true } = {}) {
    if (!statusEl) return;
    const state = getState();
    const pendingTargetRoomId = pendingSwitch?.targetRoomId ?? state.pendingTargetRoomId ?? null;
    const knockingTargetRoomId = knockSession.getTargetRoomId();
    const { roomSummary, roomFetchFailed } = state;
    const switching = Boolean(pendingTargetRoomId);
    const knocking = Boolean(knockingTargetRoomId);
    setElementDisabled(applyEl, switching, {
      doc: getDoc(),
      candidates: [inputEl, summaryEl],
    });
    setElementDisabled(passcodePromptSubmitEl, switching, {
      doc: getDoc(),
      candidates: [passcodePromptCancelEl, passcodePromptInputEl, summaryEl],
    });
    setElementDisabled(knockSendEl, switching || knocking, {
      doc: getDoc(),
      candidates: [knockCancelEl, knockPasscodeInputEl, summaryEl],
    });
    let statusText = '';
    if (switching) {
      statusText = t('room.switchingTo', {
        room: formatRoomName(pendingTargetRoomId),
      });
    } else if (knocking) {
      statusText = t('knock.waitingStatus', {
        room: formatRoomName(knockingTargetRoomId),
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
    const state = getState();
    const { activeRoomId, roomSummary, roomFetchFailed, roomSettings, localOccupancy } = state;
    const label = formatRoomName(activeRoomId);
    if (labelEl) labelEl.textContent = label;
    if (titleEl) titleEl.textContent = label;
    renderHostControls(activeRoomId, roomSettings, { announce, announceHostPasscode });
    if (promptTargetRoomId && passcodePromptLabelEl) {
      passcodePromptLabelEl.textContent = t('room.passcodePromptTitle', {
        room: formatRoomName(promptTargetRoomId),
      });
    }
    syncKnockPromptCopy();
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
    if (favoritesReconciler || recentReconciler || savedSectionEl) {
      const { favoriteChips, recentChips } = deriveSavedRoomChips({
        roomSummary,
        favoriteRooms: state.favoriteRooms ?? [],
        recentRooms: state.recentRooms ?? [],
        activeRoomId,
        localOccupancy: localOccupancy ?? null,
        roomSettings: roomSettings ?? null,
      });
      favoritesReconciler?.render(favoriteChips, activeRoomId);
      recentReconciler?.render(recentChips, activeRoomId);
      if (favoritesGroupEl) {
        favoritesGroupEl.hidden = favoriteChips.length === 0;
      }
      if (recentGroupEl) {
        recentGroupEl.hidden = recentChips.length === 0;
      }
      if (savedSectionEl) {
        savedSectionEl.hidden = favoriteChips.length === 0 && recentChips.length === 0;
      }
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

  knockPromptEl?.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!knockPromptTargetRoomId || knockSession.isPending()) return;
    const passcode = knockPasscodeInputEl?.value?.trim() ?? '';
    const note = knockNoteInputEl?.value?.trim() ?? '';
    if (knockPromptRequiresPasscode && !passcode) {
      setError({ key: 'room.passcodeRequired' });
      knockPasscodeInputEl?.focus?.();
      return;
    }
    startKnock(knockPromptTargetRoomId, passcode, note);
  });

  knockCancelEl?.addEventListener('click', () => {
    const wasKnocking = knockSession.isPending();
    cancelPendingKnock({ sendCancel: true, hidePrompt: true });
    clearError();
    if (wasKnocking) {
      announcer?.announcePolite?.(t('knock.cancelledStatus'), {
        dedupeKey: 'hud-room-knock-cancel',
      });
    }
  });

  knockPasscodeInputEl?.addEventListener('input', () => {
    if (!errorEl?.hidden || knockPasscodeInputEl.hasAttribute('aria-invalid')) {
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

  megaphoneToggleEl?.addEventListener('click', () => {
    if (megaphoneToggleEl.disabled) return;
    const state = getState?.();
    const selfId = state?.selfId ?? null;
    const activeIds = Array.isArray(state?.roomSettings?.spotlightSpeakerIds)
      ? state.roomSettings.spotlightSpeakerIds
      : [];
    const resolvedMaxSpotlightSpeakers =
      Number.isFinite(maxSpotlightSpeakers) && maxSpotlightSpeakers > 0
        ? Math.floor(maxSpotlightSpeakers)
        : MAX_SPOTLIGHT_SPEAKERS;
    const active = Boolean(selfId && activeIds.includes(selfId));
    if (!active && activeIds.length >= resolvedMaxSpotlightSpeakers) return;
    onSetMegaphone?.(!active);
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

  camerasLockToggleEl?.addEventListener('click', () => {
    const current = Boolean(getState()?.roomSettings?.camerasLocked);
    onUpdateRoomSettings?.({ camerasLocked: !current });
  });

  chatPauseToggleEl?.addEventListener('click', () => {
    const current = Boolean(getState()?.roomSettings?.chatPaused);
    onUpdateRoomSettings?.({ chatPaused: !current });
  });

  coHostsListEl?.addEventListener('click', (event) => {
    const btn = event.target?.closest?.('[data-cohost-remove-id]');
    const targetId = btn?.getAttribute?.('data-cohost-remove-id');
    if (targetId) {
      onRemoveCoHost?.(targetId);
    }
  });

  bannedListEl?.addEventListener('click', (event) => {
    const btn = event.target?.closest?.('[data-unban-id]');
    const banId = btn?.getAttribute?.('data-unban-id');
    if (banId) {
      onUnbanPeer?.(banId);
    }
  });

  pendingKnocksListEl?.addEventListener('click', (event) => {
    const btn = event.target?.closest?.('[data-knock-id][data-knock-action]');
    const knockId = btn?.getAttribute?.('data-knock-id');
    const action = btn?.getAttribute?.('data-knock-action');
    if (!knockId) return;
    if (action === 'admit') {
      (onAdmitKnock ?? ((id) => onKnockDecision?.(id, 'admit')))(knockId);
    } else if (action === 'deny') {
      (onDenyKnock ?? ((id) => onKnockDecision?.(id, 'deny')))(knockId);
    }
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
    renderPendingKnocks,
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

const SIGNAL_TIER_KEYS = {
  good: 'connection.signalGood',
  fair: 'connection.signalFair',
  poor: 'connection.signalPoor',
};

const customStatusPresetById = new Map(CUSTOM_STATUS_PRESETS.map((preset) => [preset.id, preset]));

export function createHudRoomModerationController(bridge) {
  const {
    doc = typeof document !== 'undefined' ? document : null,
    maxCoHosts = 5,
    maxSpotlightSpeakers = 3,
    hudStack,
    spotlightZoneBadge,
    activeSpeakerPill,
    chatBody,
    chatOutboxBar,
    chatForm,
    micButton,
    touchPttButton,
    voiceButton,
    audioButton,
    hudTitle,
    blockedPeers,
    getSelf,
    getSocket,
    getRoomSettings,
    getActiveRoomId,
    getQuietMode,
    getMicState,
    getVoice,
    isHostInCustomRoom,
    isModeratorInCustomRoom,
    isRoomMicsLockedForSelf,
    formatRoomName,
    markLocalActivity,
    stopLocalMicForHostLock,
    notifyMicLockedByHost,
    stopLocalCameraForHostLock,
    notifyCameraLockedByHost,
    isRoomCamerasLockedForSelf,
    updateCameraButton,
    getWebcamRuntime,
    showToast,
    toastController,
    announcer,
    cocoAudio,
    roomTopicNotice,
    getHudRoomController,
    getMeetingRuntime,
    inviteShareModal,
    refreshVisibleChatControls,
    renderPinnedMessagesBar,
    refreshHostModerationUI,
    pendingKnocksById = null,
    onSpotlightSpeakersChanged = null,
  } = bridge;

  let roomModerationBanner = null;
  let chatPausedBanner = null;
  let pendingKnockPruneTimer = null;

  function clearPendingKnockTimer() {
    if (pendingKnockPruneTimer !== null) {
      clearTimeout(pendingKnockPruneTimer);
      pendingKnockPruneTimer = null;
    }
  }

  function clearPendingKnocks() {
    clearPendingKnockTimer();
    if (pendingKnocksById) {
      for (const id of pendingKnocksById.keys()) {
        toastController.dismissByKey(`knock:${id}`);
      }
      pendingKnocksById.clear();
    }
    getHudRoomController()?.renderPendingKnocks?.();
  }

  function schedulePendingKnockPrune() {
    clearPendingKnockTimer();
    if (!pendingKnocksById || pendingKnocksById.size === 0) return;
    let earliestExpiry = Infinity;
    for (const entry of pendingKnocksById.values()) {
      if (Number.isFinite(entry.expiresAt) && entry.expiresAt < earliestExpiry) {
        earliestExpiry = entry.expiresAt;
      }
    }
    if (!Number.isFinite(earliestExpiry)) return;
    const delayMs = Math.max(250, earliestExpiry - Date.now() + 50);
    pendingKnockPruneTimer = setTimeout(() => {
      pendingKnockPruneTimer = null;
      const nowMs = Date.now();
      let changed = false;
      for (const [id, entry] of pendingKnocksById) {
        if (Number.isFinite(entry.expiresAt) && entry.expiresAt <= nowMs) {
          pendingKnocksById.delete(id);
          toastController.dismissByKey(`knock:${id}`);
          changed = true;
        }
      }
      if (changed) {
        getHudRoomController()?.renderPendingKnocks?.();
      }
      schedulePendingKnockPrune();
    }, delayMs);
  }

  function ensureRoomModerationBanner() {
    if (roomModerationBanner) return roomModerationBanner;
    if (!hudStack || typeof doc?.createElement !== 'function') return null;
    const el = doc.createElement('div');
    el.id = 'room-moderation-banner';
    el.className = 'chat-room-topic chat-room-topic-text room-moderation-banner plaque';
    el.setAttribute('role', 'region');
    el.setAttribute('aria-label', t('moderation.bannerRegionAria'));
    el.hidden = true;
    const anchor = spotlightZoneBadge?.nextSibling ?? activeSpeakerPill ?? null;
    if (anchor && anchor.parentNode === hudStack) {
      hudStack.insertBefore(el, anchor);
    } else {
      hudStack.append(el);
    }
    roomModerationBanner = el;
    return el;
  }

  function ensureChatPausedBanner() {
    if (chatPausedBanner) return chatPausedBanner;
    if (!chatBody || typeof doc?.createElement !== 'function') return null;
    const el = doc.createElement('p');
    el.id = 'chat-paused-banner';
    el.className = 'chat-room-topic chat-room-topic-text chat-paused-banner';
    el.hidden = true;
    const anchor = chatOutboxBar?.parentNode === chatBody ? chatOutboxBar : chatForm;
    if (anchor && anchor.parentNode === chatBody) {
      chatBody.insertBefore(el, anchor);
    } else {
      chatBody.append(el);
    }
    chatPausedBanner = el;
    return el;
  }

  function syncRoomModerationUI() {
    const roomSettings = getRoomSettings();
    const self = getSelf();
    const customRoom = !isAutoOverflowRoom(getActiveRoomId());
    const micsLocked = customRoom && Boolean(roomSettings.micsLocked);
    const chatPaused = customRoom && Boolean(roomSettings.chatPaused);
    const isHost = customRoom && (Boolean(roomSettings.isHost) || Boolean(roomSettings.isCoHost));
    const isSpotlightedSelf =
      customRoom &&
      !isHost &&
      Boolean(
        self?.id &&
          Array.isArray(roomSettings.spotlightSpeakerIds) &&
          roomSettings.spotlightSpeakerIds.includes(self.id),
      );
    const micLockedForSelf =
      typeof isRoomMicsLockedForSelf === 'function'
        ? isRoomMicsLockedForSelf()
        : micsLocked && !isHost && !isSpotlightedSelf;

    if (micButton) {
      setElementDisabled(micButton, micLockedForSelf, {
        doc,
        candidates: [voiceButton, audioButton, hudTitle],
      });
    }
    if (touchPttButton) {
      setElementDisabled(touchPttButton, micLockedForSelf, {
        doc,
        candidates: [voiceButton, audioButton, hudTitle],
      });
    }

    const banner = micsLocked || chatPaused ? ensureRoomModerationBanner() : roomModerationBanner;
    if (banner) {
      banner.setAttribute('aria-label', t('moderation.bannerRegionAria'));
      if (micsLocked || chatPaused) {
        let key;
        if (micsLocked && chatPaused) {
          key = isHost
            ? 'moderation.hostMicsAndChatBanner'
            : isSpotlightedSelf
              ? 'moderation.spotlightMicsAndChatBanner'
              : 'moderation.micsAndChatBanner';
        } else if (micsLocked) {
          key = isHost
            ? 'moderation.hostMicsLockedBanner'
            : isSpotlightedSelf
              ? 'moderation.spotlightMicsLockedBanner'
              : 'moderation.micsLockedBanner';
        } else {
          key = isHost ? 'moderation.hostChatPausedBanner' : 'moderation.chatPausedBanner';
        }
        banner.textContent = t(key);
        banner.dataset.micsLocked = String(micsLocked);
        banner.dataset.chatPaused = String(chatPaused);
        if (isSpotlightedSelf && micsLocked) {
          banner.dataset.spotlightOverride = 'true';
        } else {
          delete banner.dataset.spotlightOverride;
        }
        banner.hidden = false;
      } else {
        banner.textContent = '';
        delete banner.dataset.micsLocked;
        delete banner.dataset.chatPaused;
        delete banner.dataset.spotlightOverride;
        banner.hidden = true;
      }
    }

    const chatBanner = chatPaused ? ensureChatPausedBanner() : chatPausedBanner;
    if (chatBanner) {
      if (chatPaused) {
        chatBanner.textContent = t(
          isHost ? 'moderation.chatPausedHostInline' : 'moderation.chatPausedInline',
        );
        chatBanner.hidden = false;
      } else {
        chatBanner.textContent = '';
        chatBanner.hidden = true;
      }
    }
  }

  function resetRoomModerationUI() {
    clearPendingKnocks();
    if (micButton) micButton.disabled = false;
    if (touchPttButton) touchPttButton.disabled = false;
    if (roomModerationBanner) {
      roomModerationBanner.textContent = '';
      delete roomModerationBanner.dataset.micsLocked;
      delete roomModerationBanner.dataset.chatPaused;
      roomModerationBanner.hidden = true;
    }
    if (chatPausedBanner) {
      chatPausedBanner.textContent = '';
      chatPausedBanner.hidden = true;
    }
  }

  function sendModPacket(payload, ownerOnly = false) {
    if (!(ownerOnly ? isHostInCustomRoom() : isModeratorInCustomRoom())) return;
    const socket = getSocket();
    if (socket?.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify(payload));
  }

  function sendKnockDecision(knockId, decision, reason = '') {
    if (!knockId) return;
    if (decision !== 'admit' && decision !== 'deny') return;
    const trimmedReason =
      decision === 'deny' && typeof reason === 'string'
        ? reason.replace(/\s+/g, ' ').trim().slice(0, 120).trimEnd()
        : '';
    sendModPacket(
      {
        type: 'knock_decision',
        knockId,
        decision,
        ...(trimmedReason ? { reason: trimmedReason } : {}),
      },
      true,
    );
    if (pendingKnocksById?.delete(knockId)) {
      schedulePendingKnockPrune();
    }
    toastController.dismissByKey(`knock:${knockId}`);
    getHudRoomController()?.renderPendingKnocks?.();
  }

  function requestHostMutePeer(targetId) {
    if (targetId) sendModPacket({ type: 'mute_peer', targetId });
  }

  function requestHostSetMegaphone(enabled) {
    sendModPacket({ type: 'set_megaphone', enabled: Boolean(enabled) });
  }

  function requestHostSetSpotlight(targetId, enabled) {
    if (targetId) sendModPacket({ type: 'set_spotlight', targetId, enabled: Boolean(enabled) });
  }

  function requestHostMuteAll() {
    sendModPacket({ type: 'mute_all' });
  }

  function isLocalHostUnavailableForGather() {
    const self = getSelf();
    return Boolean(getQuietMode() || self?.quietMode || self?.status === 'busy');
  }

  function requestHostGatherAll() {
    const socket = getSocket();
    if (!isModeratorInCustomRoom() || socket?.readyState !== WebSocket.OPEN) return;
    if (isLocalHostUnavailableForGather()) {
      showToast(t('gather.hostUnavailableTitle'), t('gather.hostUnavailableDetail'), {
        key: 'gather-rejected',
        scope: 'room',
      });
      return;
    }
    markLocalActivity();
    socket.send(JSON.stringify({ type: 'gather_all' }));
  }

  function requestHostLowerHand(targetId) {
    if (targetId) sendModPacket({ type: 'lower_hand', targetId });
  }

  function requestHostLowerAllHands() {
    sendModPacket({ type: 'lower_hand', all: true });
  }

  function showHostTransferRejected(reason) {
    let detailKey = 'moderation.hostTransferFailedDetail';
    if (reason === 'offline') detailKey = 'moderation.hostTransferOfflineDetail';
    else if (reason === 'rate_limited') detailKey = 'moderation.hostTransferRateLimitedDetail';
    else if (reason === 'target_not_found') detailKey = 'moderation.hostTransferDepartedDetail';
    else if (reason === 'target_blocked') detailKey = 'moderation.hostTransferBlockedDetail';
    else if (reason === 'not_host') detailKey = 'moderation.hostTransferNotHostDetail';
    const title = t('moderation.hostTransferFailedTitle');
    const detail = t(detailKey);
    showToast(title, detail, {
      key: 'host-transfer-rejected',
      scope: 'room',
    });
    announcer.announcePolite(`${title}. ${detail}`, {
      dedupeKey: 'host-transfer-rejected',
      forceRepeat: true,
    });
  }

  function requestHostTransfer(targetId) {
    if (!targetId) return;
    if (!isHostInCustomRoom()) {
      showHostTransferRejected('not_host');
      return;
    }
    if (blockedPeers.has(targetId)) {
      showHostTransferRejected('target_blocked');
      return;
    }
    const socket = getSocket();
    if (socket?.readyState !== WebSocket.OPEN) {
      showHostTransferRejected('offline');
      return;
    }
    socket.send(JSON.stringify({ type: 'transfer_host', targetId }));
  }

  function requestHostSetCoHost(targetId, enabled) {
    if (targetId) sendModPacket({ type: 'set_cohost', targetId, enabled: Boolean(enabled) }, true);
  }

  function requestHostKickPeer(targetId) {
    if (targetId) sendModPacket({ type: 'kick', targetId });
  }

  function requestHostBanPeer(targetId) {
    if (targetId) sendModPacket({ type: 'ban_peer', targetId });
  }

  function requestHostUnbanPeer(banId) {
    if (banId) sendModPacket({ type: 'unban_peer', banId });
  }

  function handleRoomSettingsPacket(packet, prev) {
    const roomSettings = getRoomSettings();
    if (!roomSettings.isHost) {
      clearPendingKnocks();
    }
    const self = getSelf();
    roomTopicNotice.sync({ roomId: getActiveRoomId(), topic: roomSettings.topic });
    syncRoomModerationUI();
    updateCameraButton?.();
    if (isRoomMicsLockedForSelf() && (getMicState() !== 'off' || getVoice()?.micOn)) {
      stopLocalMicForHostLock();
    }
    if (
      isRoomCamerasLockedForSelf?.() &&
      (getWebcamRuntime?.()?.rtc.enabled || getWebcamRuntime?.()?.rtc.pending)
    ) {
      stopLocalCameraForHostLock?.();
    }
    getHudRoomController()?.handleRoomSettingsUpdated();
    getMeetingRuntime()?.syncPresenter();
    if (inviteShareModal.isOpen()) {
      inviteShareModal.getInstance()?.refresh?.();
    }
    if (prev.micsLocked !== Boolean(roomSettings.micsLocked)) {
      const title = t(
        roomSettings.micsLocked
          ? 'moderation.micsLockedToastTitle'
          : 'moderation.micsUnlockedToastTitle',
      );
      const detail = t(
        roomSettings.micsLocked
          ? 'moderation.micsLockedToastDetail'
          : 'moderation.micsUnlockedToastDetail',
      );
      showToast(title, detail, {
        iconId: roomSettings.micsLocked ? 'icon-mic-muted' : 'icon-mic',
        key: 'room-mics-locked',
        scope: 'room',
      });
      announcer.announcePolite(`${title}. ${detail}`, {
        dedupeKey: 'room-mics-locked',
        forceRepeat: true,
      });
    }
    if (prev.camerasLocked !== Boolean(roomSettings.camerasLocked)) {
      const title = t(
        roomSettings.camerasLocked
          ? 'moderation.camerasLockedToastTitle'
          : 'moderation.camerasUnlockedToastTitle',
      );
      const detail = t(
        roomSettings.camerasLocked
          ? 'moderation.camerasLockedToastDetail'
          : 'moderation.camerasUnlockedToastDetail',
      );
      showToast(title, detail, {
        iconId: 'icon-webcam',
        key: 'room-cameras-locked',
        scope: 'room',
      });
      announcer.announcePolite(`${title}. ${detail}`, {
        dedupeKey: 'room-cameras-locked',
        forceRepeat: true,
      });
    }
    if (prev.chatPaused !== Boolean(roomSettings.chatPaused)) {
      const title = t(
        roomSettings.chatPaused
          ? 'moderation.chatPausedToastTitle'
          : 'moderation.chatResumedToastTitle',
      );
      const detail = t(
        roomSettings.chatPaused
          ? 'moderation.chatPausedToastDetail'
          : 'moderation.chatResumedToastDetail',
      );
      showToast(title, detail, {
        iconId: 'icon-chat',
        key: 'room-chat-paused',
        scope: 'room',
      });
      announcer.announcePolite(`${title}. ${detail}`, {
        dedupeKey: 'room-chat-paused',
        forceRepeat: true,
      });
    }
    const roleChanged =
      prev.isHost !== Boolean(roomSettings.isHost) ||
      prev.isCoHost !== Boolean(roomSettings.isCoHost) ||
      prev.hostId !== (roomSettings.hostId ?? null) ||
      prev.coHostKey !== roomSettings.coHostIds.join(',');
    const spotlightKey = Array.isArray(roomSettings.spotlightSpeakerIds)
      ? roomSettings.spotlightSpeakerIds.join(',')
      : '';
    const spotlightChanged = (prev.spotlightKey ?? '') !== spotlightKey;
    if (roleChanged || spotlightChanged) {
      onSpotlightSpeakersChanged?.();
    }
    if (roleChanged) {
      refreshVisibleChatControls();
      renderPinnedMessagesBar();
      refreshHostModerationUI();
      const manualTransfer =
        packet.hostTransfer && typeof packet.hostTransfer === 'object' ? packet.hostTransfer : null;
      const fromName =
        typeof manualTransfer?.fromName === 'string' ? manualTransfer.fromName.trim() : '';
      const toName = typeof manualTransfer?.toName === 'string' ? manualTransfer.toName.trim() : '';
      if (!prev.isHost && roomSettings.isHost) {
        const title = t('toast.hostTransferredTitle');
        const detail = fromName
          ? t('toast.hostTransferredByDetail', { name: fromName })
          : t('toast.hostTransferredDetail');
        showToast(title, detail, {
          key: 'host-transferred',
          scope: 'room',
        });
        announcer.announcePolite(`${title}. ${detail}`, {
          dedupeKey: 'host-transferred',
          forceRepeat: true,
        });
      } else {
        const isFormerHost =
          prev.isHost ||
          Boolean(manualTransfer?.fromId && self?.id && manualTransfer.fromId === self.id);
        if (!isFormerHost && toName) {
          const title = t('toast.hostChangedTitle', { name: toName });
          const detail = fromName ? t('toast.hostChangedByDetail', { fromName, toName }) : '';
          showToast(title, detail, {
            key: 'host-transferred',
            scope: 'room',
          });
          announcer.announcePolite(detail ? `${title}. ${detail}` : title, {
            dedupeKey: 'host-transferred',
            forceRepeat: true,
          });
        }
      }
    }
  }

  function handleSocketPacket(packet) {
    const socket = getSocket();
    const self = getSelf();
    const hudRoomController = getHudRoomController();
    switch (packet.type) {
      case 'host_moderation': {
        if (packet.action === 'muted') {
          stopLocalMicForHostLock();
          const title = t('moderation.mutedByHostTitle');
          const detail = packet.locked
            ? t('moderation.mutedAndLockedByHostDetail')
            : t('moderation.mutedByHostDetail');
          showToast(title, detail, {
            iconId: 'icon-mic-muted',
            key: 'host-muted',
            scope: 'room',
          });
          announcer.announcePolite(detail, { dedupeKey: 'host-moderation', forceRepeat: true });
        } else if (packet.action === 'mic_locked') {
          stopLocalMicForHostLock();
          notifyMicLockedByHost();
        } else if (packet.action === 'camera_locked') {
          stopLocalCameraForHostLock?.();
          notifyCameraLockedByHost?.();
        } else if (packet.action === 'hand_lowered') {
          showToast(
            t('moderation.handLoweredByHostTitle'),
            t('moderation.handLoweredByHostDetail'),
            {
              iconId: 'icon-hand',
              key: 'host-lowered-hand',
              scope: 'room',
            },
          );
        } else if (packet.action === 'cohost_granted' || packet.action === 'cohost_revoked') {
          const granted = packet.action === 'cohost_granted';
          const title = t(
            granted ? 'moderation.coHostGrantedTitle' : 'moderation.coHostRevokedTitle',
          );
          const detail = t(
            granted ? 'moderation.coHostGrantedDetail' : 'moderation.coHostRevokedDetail',
            { name: packet.byName || '' },
          );
          showToast(title, detail, { key: `host-${packet.action}`, scope: 'room' });
          announcer.announcePolite(`${title}. ${detail}`, {
            dedupeKey: 'host-cohost-status',
            forceRepeat: true,
          });
        } else if (packet.action === 'spotlight_granted' || packet.action === 'spotlight_revoked') {
          const granted = packet.action === 'spotlight_granted';
          const title = t(
            granted ? 'moderation.spotlightGrantedTitle' : 'moderation.spotlightRevokedTitle',
          );
          const detail = t(
            granted ? 'moderation.spotlightGrantedDetail' : 'moderation.spotlightRevokedDetail',
            { name: packet.byName || '' },
          );
          showToast(title, detail, {
            iconId: 'icon-megaphone',
            key: `host-${packet.action}`,
            scope: 'room',
          });
          announcer.announcePolite(`${title}. ${detail}`, {
            dedupeKey: 'host-spotlight-status',
            forceRepeat: true,
          });
        }
        break;
      }
      case 'host_moderation_result': {
        let message = '';
        if (packet.action === 'mute_peer') {
          message = t('moderation.hostMutedPeer', { name: packet.targetName || '' });
        } else if (packet.action === 'mute_all') {
          message =
            packet.count > 0
              ? t('moderation.hostMutedAll', { count: packet.count })
              : t('moderation.hostMutedAllNone');
        } else if (packet.action === 'lower_hand') {
          message = t('moderation.hostLoweredHand', { name: packet.targetName || '' });
        } else if (packet.action === 'lower_all_hands') {
          message =
            packet.count > 0
              ? t('moderation.hostLoweredAllHands', { count: packet.count })
              : t('moderation.hostLoweredAllHandsNone');
        } else if (packet.action === 'kick') {
          const targetName = packet.targetName || '';
          const kickId = typeof packet.kickId === 'string' ? packet.kickId.trim() : '';
          const retryAfterMs =
            typeof packet.retryAfterMs === 'number' && Number.isFinite(packet.retryAfterMs)
              ? Math.max(0, packet.retryAfterMs)
              : 0;
          const title = t('moderation.hostKickedPeer', { name: targetName });
          if (kickId) {
            const detail =
              retryAfterMs > 0
                ? t('moderation.hostKickedDetail', {
                    time: formatCooldownClock(Math.ceil(retryAfterMs / 1_000)),
                  })
                : '';
            showToast(title, detail, {
              key: 'host-mod-result:kick',
              scope: 'room',
              actionLabel: t('moderation.undoKick'),
              actionAriaLabel: t('moderation.undoKickAria', { name: targetName }),
              onAction: () => {
                const activeSocket = getSocket();
                if (activeSocket?.readyState === WebSocket.OPEN) {
                  activeSocket.send(JSON.stringify({ type: 'unkick', kickId }));
                }
              },
            });
            break;
          }
          message = title;
        } else if (packet.action === 'unkick') {
          message = t('moderation.hostUnkickedPeer', { name: packet.targetName || '' });
        } else if (packet.action === 'transfer_host') {
          message = t('moderation.hostTransferredPeer', { name: packet.targetName || '' });
        } else if (packet.action === 'set_cohost') {
          message = t(
            packet.enabled ? 'moderation.hostAddedCoHost' : 'moderation.hostRemovedCoHost',
            { name: packet.targetName || '' },
          );
        } else if (packet.action === 'set_cohost_limit') {
          message = t('moderation.coHostLimitToast', {
            max: packet.maxCoHosts || maxCoHosts,
          });
        } else if (packet.action === 'set_megaphone') {
          message = t(
            packet.enabled
              ? packet.pausedInPrivateZone
                ? 'moderation.megaphonePausedPrivateZoneToast'
                : 'moderation.megaphoneEnabledToast'
              : 'moderation.megaphoneDisabledToast',
          );
        } else if (packet.action === 'leave_spotlight') {
          message = t('moderation.spotlightLeftToast');
        } else if (packet.action === 'set_spotlight') {
          message = t(
            packet.enabled ? 'moderation.hostSpotlightedPeer' : 'moderation.hostEndedSpotlightPeer',
            { name: packet.targetName || '' },
          );
        } else if (packet.action === 'set_spotlight_limit') {
          message = t('moderation.spotlightLimitToast', {
            max: packet.maxSpotlightSpeakers || maxSpotlightSpeakers,
          });
        } else if (packet.action === 'ban_peer') {
          message = t('moderation.hostBannedPeer', { name: packet.targetName || '' });
        } else if (packet.action === 'unban_peer') {
          message = t('moderation.hostUnbannedPeer', { name: packet.targetName || '' });
        } else if (packet.action === 'knock_admit') {
          message = t('knock.hostAdmittedToast', { name: packet.targetName || '' });
        } else if (packet.action === 'knock_deny') {
          message = t('knock.hostDeniedToast', { name: packet.targetName || '' });
        } else if (packet.action === 'knock_room_full') {
          message = t('knock.hostRoomFullToast', { name: packet.targetName || '' });
        }
        if (message) {
          showToast(message, '', { key: `host-mod-result:${packet.action}`, scope: 'room' });
          announcer.announcePolite(message, {
            dedupeKey: 'host-moderation-result',
            forceRepeat: true,
          });
        }
        break;
      }
      case 'host_moderation_rejected': {
        if (packet.action === 'transfer_host') {
          showHostTransferRejected(packet.reason);
        }
        break;
      }
      case 'knock_request': {
        const knockId = typeof packet.knockId === 'string' ? packet.knockId.trim() : '';
        if (!knockId) break;
        const visitorName = typeof packet.name === 'string' ? packet.name.trim() : '';
        const visitorNote = typeof packet.note === 'string' ? packet.note.trim() : '';
        const nowMs = Date.now();
        const expiresAt = Number.isFinite(packet.expiresAt) ? packet.expiresAt : nowMs + 60_000;
        if (pendingKnocksById && expiresAt > nowMs) {
          pendingKnocksById.set(knockId, {
            knockId,
            name: visitorName,
            roomId: packet.roomId || getActiveRoomId(),
            note: visitorNote,
            expiresAt,
            receivedAt: pendingKnocksById.get(knockId)?.receivedAt ?? nowMs,
          });
        }
        const roomLabel = formatRoomName(packet.roomId || getActiveRoomId());
        const detail = visitorNote
          ? t('knock.toastDetailWithNote', { room: roomLabel, note: visitorNote })
          : t('knock.toastDetail', { room: roomLabel });
        showToast(t('knock.toastTitle', { name: visitorName }), detail, {
          iconId: 'icon-bell',
          key: `knock:${knockId}`,
          scope: 'room',
          actions: [
            {
              label: t('knock.admitAction'),
              ariaLabel: t('knock.admitActionAria', { name: visitorName }),
              onAction: () => sendKnockDecision(knockId, 'admit'),
            },
            {
              label: t('knock.denyAction'),
              ariaLabel: t('knock.denyActionAria', { name: visitorName }),
              secondary: true,
              onAction: () => sendKnockDecision(knockId, 'deny'),
              declinePrompt: {
                presets: [
                  t('knock.reasonWrappingUp'),
                  t('knock.reasonPrivate'),
                  t('knock.reasonBusy'),
                ],
                placeholder: t('knock.reasonPlaceholder'),
                sendLabel: t('knock.sendDeclineAction'),
                sendAriaLabel: t('knock.sendDeclineActionAria', { name: visitorName }),
                onSubmit: (reason) => sendKnockDecision(knockId, 'deny', reason),
              },
            },
          ],
        });
        if (!getQuietMode() && !self?.quietMode && self?.status !== 'busy') {
          cocoAudio.playPresenceAlert?.();
        }
        schedulePendingKnockPrune();
        hudRoomController?.renderPendingKnocks?.();
        break;
      }
      case 'knock_resolved': {
        const knockId = typeof packet.knockId === 'string' ? packet.knockId.trim() : '';
        if (knockId) {
          toastController.dismissByKey(`knock:${knockId}`);
          pendingKnocksById?.delete(knockId);
          schedulePendingKnockPrune();
          hudRoomController?.renderPendingKnocks?.();
        }
        break;
      }
      case 'gather_sent': {
        const invited = Number.isFinite(packet.invitedCount) ? Math.max(0, packet.invitedCount) : 0;
        const skipped = Number.isFinite(packet.skippedCount) ? Math.max(0, packet.skippedCount) : 0;
        const cooldownMs = Number.isFinite(packet.cooldownMs) ? packet.cooldownMs : 30_000;
        hudRoomController?.handleGatherCooldown?.(cooldownMs);
        let detail;
        if (invited === 0) {
          detail = t('gather.sentNoneDetail');
        } else if (skipped > 0) {
          detail =
            invited === 1
              ? t('gather.sentDetailWithSkippedOne', { skipped })
              : t('gather.sentDetailWithSkipped', { invited, skipped });
        } else {
          detail = invited === 1 ? t('gather.sentDetailOne') : t('gather.sentDetail', { invited });
        }
        showToast(t('gather.sentTitle'), detail, { key: 'gather-sent', scope: 'room' });
        announcer.announcePolite(`${t('gather.sentTitle')}. ${detail}`, {
          dedupeKey: 'gather-sent',
          forceRepeat: true,
        });
        break;
      }
      case 'gather_rejected': {
        if (packet.reason === 'cooldown') {
          const retryAfterMs = Number.isFinite(packet.retryAfterMs) ? packet.retryAfterMs : 1000;
          const seconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
          hudRoomController?.handleGatherCooldown?.(retryAfterMs);
          showToast(t('gather.cooldownTitle'), t('gather.cooldownDetail', { seconds }), {
            key: 'gather-rejected',
            scope: 'room',
          });
        } else if (packet.reason === 'host_unavailable') {
          showToast(t('gather.hostUnavailableTitle'), t('gather.hostUnavailableDetail'), {
            key: 'gather-rejected',
            scope: 'room',
          });
        } else {
          showToast(t('gather.notHostTitle'), t('gather.notHostDetail'), {
            key: 'gather-rejected',
            scope: 'room',
          });
        }
        break;
      }
      default:
        break;
    }
    void socket;
  }

  function requestLeaveSelfSpotlight() {
    const self = getSelf();
    const roomSettings = getRoomSettings();
    const socket = getSocket();
    if (
      !self?.id ||
      isModeratorInCustomRoom() ||
      !Array.isArray(roomSettings?.spotlightSpeakerIds) ||
      !roomSettings.spotlightSpeakerIds.includes(self.id) ||
      socket?.readyState !== WebSocket.OPEN
    ) {
      return;
    }
    socket.send(JSON.stringify({ type: 'set_spotlight', targetId: self.id, enabled: false }));
  }

  function notifyMegaphonePausedInPrivateZone() {
    const message = t('moderation.megaphonePausedPrivateZoneToast');
    showToast(message, '', { key: 'host-mod-result:set_megaphone', scope: 'room' });
    announcer.announcePolite(message, {
      dedupeKey: 'host-moderation-result',
      forceRepeat: true,
    });
  }

  return {
    syncRoomModerationUI,
    resetRoomModerationUI,
    requestLeaveSelfSpotlight,
    notifyMegaphonePausedInPrivateZone,
    sendKnockDecision,
    clearPendingKnocks,
    clearPendingKnockTimer,
    requestHostMutePeer,
    requestHostSetMegaphone,
    requestHostSetSpotlight,
    requestHostMuteAll,
    requestHostGatherAll,
    requestHostLowerHand,
    requestHostLowerAllHands,
    showHostTransferRejected,
    requestHostTransfer,
    requestHostSetCoHost,
    requestHostKickPeer,
    requestHostBanPeer,
    requestHostUnbanPeer,
    handleRoomSettingsPacket,
    handleSocketPacket,
  };
}

export function createHudRoomPopoverController(bridge) {
  const {
    doc = typeof document !== 'undefined' ? document : null,
    get,
    hudRoomSwitcher,
    hudRoomSummary,
    hudRoomLabel,
    presenceSummary,
    mapToggle,
    connectionPoorBadge,
    applyStaticLocale,
    overlayManager,
    privateZoneHud,
    handleInviteClick,
    focusWorld,
    onDismissCustomStatusFocus,
    clearInput,
    markLocalActivity,
    sendPresenceStatus,
    sendProfileUpdate = null,
    clearProfileSaveState = null,
    announcePresenceStatus,
    announceProfileSaved = null,
    announcer: bridgeAnnouncer = null,
    getSelf,
    getQuietMode,
    getStatusDuration = () => 'none',
    setStatusDuration = () => {},
    rosterBridge,
    switcherBridge,
  } = bridge;
  const announcer = bridgeAnnouncer ?? switcherBridge?.announcer ?? rosterBridge?.announcer ?? null;

  const popoverEl = mountRoomSwitcherPopover(hudRoomSwitcher);
  if (popoverEl && getLocale() !== 'en') {
    applyStaticLocale(popoverEl);
  }

  const hudRoomPopoverTitle = get('hud-room-popover-title');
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
  const statusAutoClear = get('status-auto-clear');
  const statusExpiryHint = get('status-expiry-hint');
  const profileEditor = get('profile-editor');
  const profileEditorForm = get('profile-editor-form');
  const profileRoleInput = get('profile-role-input');
  const profileBioInput = get('profile-bio-input');
  const profileBioCounter = get('profile-bio-counter');
  const profileLinkLabel0 = get('profile-link-label-0');
  const profileLinkUrl0 = get('profile-link-url-0');
  const profileLinkLabel1 = get('profile-link-label-1');
  const profileLinkUrl1 = get('profile-link-url-1');
  const profileEditorError = get('profile-editor-error');
  const profileEditorStatus = get('profile-editor-status');
  const profileSaveBtn = get('profile-save-btn');
  const profileLinkRows = [
    { labelInput: profileLinkLabel0, urlInput: profileLinkUrl0 },
    { labelInput: profileLinkLabel1, urlInput: profileLinkUrl1 },
  ];
  const profileInputs = [
    profileRoleInput,
    profileBioInput,
    profileLinkLabel0,
    profileLinkUrl0,
    profileLinkLabel1,
    profileLinkUrl1,
  ].filter(Boolean);
  const voiceRangeHint = get('voice-range-hint');
  const quietRosterHint = get('quiet-roster-hint');
  const connectionQuality = get('connection-quality');
  const connectionQualityTier = get('connection-quality-tier');
  const connectionQualityRtt = get('connection-quality-rtt');

  let customStatusDebounceTimer = null;

  function clearCustomStatusDebounce() {
    if (customStatusDebounceTimer !== null) {
      clearTimeout(customStatusDebounceTimer);
      customStatusDebounceTimer = null;
    }
  }

  const roomPresenceTabs = createSettingsTabsController({
    initialTab: 'visitors',
    tabs: [
      {
        id: 'visitors',
        button: roomPresenceTabVisitors,
        panel: roomPresencePanelVisitors,
      },
      { id: 'rooms', button: roomPresenceTabRooms, panel: roomPresencePanelRooms },
    ],
  });
  privateZoneHud.setVoiceRangeHintEl(voiceRangeHint);
  if (rosterSoloInvite) {
    overlayManager.attachTrigger('invite-share', rosterSoloInvite);
  }

  rosterSoloInvite?.addEventListener('click', handleInviteClick);
  rosterSoloMap?.addEventListener('click', (event) => {
    event.stopPropagation();
    overlayManager.open('district-map', { opener: presenceSummary ?? mapToggle });
  });
  statusPicker?.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-status]');
    const self = getSelf();
    if (!btn || !self) return;
    const nextStatus = btn.dataset.status;
    if (!isValidPresenceStatus(nextStatus)) return;
    markLocalActivity();
    if (nextStatus === 'active') {
      setStatusDuration('none');
      sendPresenceStatus(nextStatus, false, { statusExpiresAt: null });
    } else {
      const currentDuration = getStatusDuration();
      const nextStatusExpiresAt =
        currentDuration !== 'none'
          ? computeStatusExpiresAt(currentDuration)
          : normalizeStatusExpiresAt(self.statusExpiresAt);
      sendPresenceStatus(nextStatus, false, { statusExpiresAt: nextStatusExpiresAt });
    }
    announcePresenceStatus(nextStatus);
  });
  statusAutoClear?.addEventListener('change', () => {
    const self = getSelf();
    if (!self) return;
    markLocalActivity();
    clearCustomStatusDebounce();
    setStatusDuration(statusAutoClear.value || 'none');
    const nextStatusExpiresAt = computeStatusExpiresAt(getStatusDuration());
    sendPresenceStatus(self.status, false, { statusExpiresAt: nextStatusExpiresAt });
    const nextHint = statusExpiryHint?.hidden
      ? ''
      : String(statusExpiryHint?.textContent ?? '').trim();
    if (nextHint) {
      announcer?.announcePolite?.(nextHint, {
        dedupeKey: 'status-auto-clear',
        forceRepeat: true,
      });
    } else {
      announcer?.resetKey?.('status-auto-clear');
    }
  });
  function resolveStatusExpiresAtForEdit(
    self,
    { nextStatus = self.status, nextStatusText, nextStatusEmoji } = {},
  ) {
    const status = normalizePresenceStatus(nextStatus);
    const text = normalizeCustomStatusText(
      nextStatusText !== undefined ? nextStatusText : self.statusText,
    );
    const emoji = normalizeCustomStatusEmoji(
      nextStatusEmoji !== undefined ? nextStatusEmoji : self.statusEmoji,
    );
    if (status === 'active' && !text && !emoji) {
      return null;
    }
    const existing = normalizeStatusExpiresAt(self.statusExpiresAt);
    if (existing !== null) {
      return existing;
    }
    const duration = getStatusDuration();
    return duration !== 'none' ? computeStatusExpiresAt(duration) : null;
  }

  function commitCustomStatusText(self, nextValue) {
    const nextEmoji = customStatusEmoji ? customStatusEmoji.value : self.statusEmoji;
    sendPresenceStatus(self.status, false, {
      statusText: nextValue,
      statusExpiresAt: resolveStatusExpiresAtForEdit(self, {
        nextStatusText: nextValue,
        nextStatusEmoji: nextEmoji,
      }),
    });
  }

  customStatusEmoji?.addEventListener('change', () => {
    const self = getSelf();
    if (!self) return;
    markLocalActivity();
    clearCustomStatusDebounce();
    const nextEmoji = customStatusEmoji.value;
    const nextText = customStatusInput ? customStatusInput.value : self.statusText;
    sendPresenceStatus(self.status, false, {
      statusEmoji: nextEmoji,
      statusText: nextText,
      statusExpiresAt: resolveStatusExpiresAtForEdit(self, {
        nextStatusEmoji: nextEmoji,
        nextStatusText: nextText,
      }),
    });
  });
  customStatusInput?.addEventListener('focus', () => {
    clearInput();
  });
  customStatusInput?.addEventListener('input', () => {
    const self = getSelf();
    if (!self) return;
    markLocalActivity();
    if (customStatusClear) {
      const hasDraft = Boolean(
        normalizeCustomStatusEmoji(customStatusEmoji?.value ?? self.statusEmoji) ||
          normalizeCustomStatusText(customStatusInput.value),
      );
      setElementHidden(customStatusClear, !hasDraft, {
        doc,
        candidates: [customStatusInput],
        fallback: focusWorld,
      });
    }
    clearCustomStatusDebounce();
    customStatusDebounceTimer = setTimeout(() => {
      customStatusDebounceTimer = null;
      const activeSelf = getSelf();
      if (!activeSelf) return;
      commitCustomStatusText(activeSelf, customStatusInput.value);
    }, 350);
  });
  customStatusInput?.addEventListener('blur', () => {
    const self = getSelf();
    if (!self) return;
    clearCustomStatusDebounce();
    commitCustomStatusText(self, customStatusInput.value);
  });
  customStatusInput?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      clearCustomStatusDebounce();
      const self = getSelf();
      if (self) {
        commitCustomStatusText(self, customStatusInput.value);
      }
      onDismissCustomStatusFocus(customStatusInput, {
        doc,
        candidates: [presenceSummary, customStatusEmoji, ...statusPickerButtons],
        fallback: focusWorld,
      });
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onDismissCustomStatusFocus(customStatusInput, {
        doc,
        candidates: [presenceSummary, customStatusEmoji, ...statusPickerButtons],
        fallback: focusWorld,
      });
    }
  });
  customStatusClear?.addEventListener('click', () => {
    const self = getSelf();
    if (!self) return;
    markLocalActivity();
    clearCustomStatusDebounce();
    if (customStatusInput) customStatusInput.value = '';
    if (customStatusEmoji) customStatusEmoji.value = '';
    const clearExpiry = normalizePresenceStatus(self.status) === 'active';
    if (clearExpiry) {
      setStatusDuration('none');
    }
    sendPresenceStatus(self.status, false, {
      statusText: '',
      statusEmoji: '',
      ...(clearExpiry ? { statusExpiresAt: null } : null),
    });
  });
  customStatusPresets?.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-preset-id]');
    const self = getSelf();
    if (!btn || !self) return;
    const preset = customStatusPresetById.get(btn.dataset.presetId);
    if (!preset) return;
    markLocalActivity();
    clearCustomStatusDebounce();
    const presetText = t(preset.labelKey);
    if (customStatusInput) customStatusInput.value = presetText;
    if (customStatusEmoji) customStatusEmoji.value = preset.emoji;
    setStatusDuration(preset.defaultDuration ?? 'none');
    const nextStatusExpiresAt = computeStatusExpiresAt(getStatusDuration());
    const prevEffective = resolveEffectivePresence(self.status, self.afk);
    sendPresenceStatus(preset.status, false, {
      statusText: presetText,
      statusEmoji: preset.emoji,
      statusExpiresAt: nextStatusExpiresAt,
    });
    const nextEffective = resolveEffectivePresence(self.status, self.afk);
    if (nextEffective !== prevEffective) {
      announcePresenceStatus(nextEffective);
    }
  });

  function updateProfileBioCounter() {
    if (!profileBioCounter || !profileBioInput) return;
    profileBioCounter.textContent = `${profileBioInput.value.length} / ${PROFILE_BIO_MAX}`;
  }

  const PROFILE_STATUS_KEYS = {
    saved: 'profile.statusSaved',
    pending: 'profile.statusPendingSync',
    synced: 'profile.statusSynced',
  };

  function syncProfileSaveStatus(saveState) {
    if (!profileEditorStatus) return;
    const key = saveState ? PROFILE_STATUS_KEYS[saveState] : null;
    setInlineStatusState({
      statusEl: profileEditorStatus,
      controls: profileSaveBtn,
      message: key ? t(key) : '',
      state: key ? saveState : '',
      announce: false,
    });
  }

  function clearStaleProfileSaveStatus() {
    if (profileEditorStatus?.dataset?.state !== 'pending') {
      clearProfileSaveState?.();
      syncProfileSaveStatus(null);
    }
  }

  function clearProfileError() {
    for (const { urlInput } of profileLinkRows) {
      if (urlInput) {
        setFieldErrorState({
          input: urlInput,
          errorEl: profileEditorError,
          message: null,
          announce: false,
        });
      }
    }
    if (profileEditorError) {
      profileEditorError.textContent = '';
      profileEditorError.hidden = true;
    }
  }

  function syncProfileLinkAriaLabels() {
    for (let i = 0; i < profileLinkRows.length; i += 1) {
      const { labelInput, urlInput } = profileLinkRows[i];
      if (labelInput) {
        labelInput.setAttribute('aria-label', t('profile.linkLabelAria', { index: i + 1 }));
      }
      if (urlInput) {
        urlInput.setAttribute('aria-label', t('profile.linkUrlAria', { index: i + 1 }));
      }
    }
  }
  syncProfileLinkAriaLabels();

  for (const input of profileInputs) {
    input.addEventListener('focus', () => {
      clearInput();
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onDismissCustomStatusFocus(input, {
          doc,
          candidates: [profileEditor?.querySelector('summary'), presenceSummary],
          fallback: focusWorld,
        });
      }
    });
  }
  profileRoleInput?.addEventListener('input', () => {
    markLocalActivity();
    clearStaleProfileSaveStatus();
  });
  profileBioInput?.addEventListener('input', () => {
    markLocalActivity();
    updateProfileBioCounter();
    clearStaleProfileSaveStatus();
  });
  for (const { labelInput, urlInput } of profileLinkRows) {
    labelInput?.addEventListener('input', () => {
      markLocalActivity();
      clearProfileError();
      clearStaleProfileSaveStatus();
    });
    urlInput?.addEventListener('input', () => {
      markLocalActivity();
      clearProfileError();
      clearStaleProfileSaveStatus();
    });
  }
  profileEditorForm?.addEventListener('submit', (event) => {
    event.preventDefault();
    const self = getSelf();
    if (!self) return;
    markLocalActivity();
    clearProfileError();
    const validation = validateProfileLinkRows(
      profileLinkRows.map(({ labelInput, urlInput }) => ({
        label: labelInput?.value ?? '',
        url: urlInput?.value ?? '',
      })),
    );
    if (!validation.ok) {
      const offendingUrlInput = profileLinkRows[validation.rowIndex]?.urlInput ?? null;
      setFieldErrorState({
        input: offendingUrlInput,
        errorEl: profileEditorError,
        message: t(validation.errorKey),
        announce: false,
      });
      offendingUrlInput?.focus();
      return;
    }
    const nextProfile = normalizeVisitorProfile({
      role: profileRoleInput?.value ?? '',
      bio: profileBioInput?.value ?? '',
      links: validation.links,
    });
    const saveState = sendProfileUpdate?.(nextProfile) ?? 'saved';
    updateProfileEditorControls(nextProfile, { force: true, saveState });
    announceProfileSaved?.(saveState);
  });

  const rosterUi = createHudRosterUiController({
    ...rosterBridge,
    doc,
    rosterEl: roster,
    rosterSearchInput,
    rosterSearchClear,
    rosterEmpty,
    rosterSoloEmpty,
  });

  const hudRoomController = createHudRoomSwitcherController({
    ...switcherBridge,
    switcherEl: hudRoomSwitcher,
    summaryEl: hudRoomSummary,
    labelEl: hudRoomLabel,
    titleEl: hudRoomPopoverTitle,
  });

  function updateStatusPickerControls({
    status,
    statusText,
    statusEmoji,
    statusExpiresAt = null,
    remaining = '',
  }) {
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
      doc?.activeElement !== customStatusInput &&
      customStatusInput.value !== statusText
    ) {
      customStatusInput.value = statusText;
    }
    if (customStatusClear) {
      const hasDraft = Boolean(
        statusEmoji || statusText || normalizeCustomStatusText(customStatusInput?.value ?? ''),
      );
      setElementHidden(customStatusClear, !hasDraft, {
        doc,
        candidates: [customStatusInput],
        fallback: focusWorld,
      });
    }
    for (const btn of customStatusPresetButtons) {
      const preset = customStatusPresetById.get(btn.dataset.presetId);
      const presetText = preset ? t(preset.labelKey) : '';
      const active = Boolean(preset && statusEmoji === preset.emoji && statusText === presetText);
      btn.setAttribute('aria-pressed', String(active));
      btn.classList.toggle('is-active', active);
    }
    let targetDuration = getStatusDuration();
    if (statusAutoClear) {
      if (!statusExpiresAt && (status !== 'active' || statusText || statusEmoji)) {
        targetDuration = 'none';
        setStatusDuration('none');
      } else if (statusExpiresAt && targetDuration === 'none') {
        const remainingMs = statusExpiresAt - Date.now();
        targetDuration =
          remainingMs <= 30 * 60 * 1000
            ? '30m'
            : remainingMs <= 60 * 60 * 1000
              ? '1h'
              : remainingMs <= 4 * 60 * 60 * 1000
                ? '4h'
                : 'today';
        setStatusDuration(targetDuration);
      }
      if (statusAutoClear.value !== targetDuration) {
        statusAutoClear.value = targetDuration;
      }
    }
    if (statusExpiryHint) {
      const isArmed =
        !remaining &&
        !statusExpiresAt &&
        status === 'active' &&
        !statusText &&
        !statusEmoji &&
        targetDuration !== 'none';
      const nextHint = remaining
        ? t('presence.clearsIn', { remaining })
        : isArmed
          ? t('presence.clearArmedHint')
          : '';
      statusExpiryHint.hidden = !nextHint;
      if (statusExpiryHint.dataset) {
        if (remaining) {
          statusExpiryHint.dataset.state = 'active';
        } else if (isArmed) {
          statusExpiryHint.dataset.state = 'armed';
        } else {
          delete statusExpiryHint.dataset.state;
        }
      }
      if (statusExpiryHint.textContent !== nextHint) {
        statusExpiryHint.textContent = nextHint;
      }
      syncAriaDescribedByToken(statusAutoClear, 'status-expiry-hint', Boolean(nextHint));
    }
  }

  function updateProfileEditorControls(rawProfile, { force = false, saveState } = {}) {
    syncProfileLinkAriaLabels();
    if (saveState !== undefined) {
      syncProfileSaveStatus(saveState);
    }
    if (
      !force &&
      profileEditorForm &&
      doc?.activeElement &&
      profileEditorForm.contains(doc.activeElement)
    ) {
      return;
    }
    const profile = normalizeVisitorProfile(rawProfile);
    if (profileRoleInput && profileRoleInput.value !== profile.role) {
      profileRoleInput.value = profile.role;
    }
    if (profileBioInput && profileBioInput.value !== profile.bio) {
      profileBioInput.value = profile.bio;
    }
    updateProfileBioCounter();
    for (let i = 0; i < profileLinkRows.length; i += 1) {
      const { labelInput, urlInput } = profileLinkRows[i];
      const link = profile.links[i] ?? null;
      if (labelInput) labelInput.value = link ? link.label : '';
      if (urlInput) urlInput.value = link ? link.url : '';
    }
    clearProfileError();
  }

  function updatePresenceDndNotice() {
    if (!quietRosterHint) return;
    const quietOn = Boolean(getQuietMode());
    const busyOn = !quietOn && normalizePresenceStatus(getSelf()?.status) === 'busy';
    if (quietOn) {
      quietRosterHint.hidden = false;
      quietRosterHint.dataset.mode = 'quiet';
      quietRosterHint.dataset.i18n = 'hud.quietRosterHint';
      quietRosterHint.textContent = t('hud.quietRosterHint');
    } else if (busyOn) {
      quietRosterHint.hidden = false;
      quietRosterHint.dataset.mode = 'busy';
      quietRosterHint.dataset.i18n = 'presence.busyNotice';
      quietRosterHint.textContent = t('presence.busyNotice');
    } else {
      quietRosterHint.hidden = true;
      delete quietRosterHint.dataset.mode;
      quietRosterHint.dataset.i18n = 'hud.quietRosterHint';
      quietRosterHint.textContent = t('hud.quietRosterHint');
    }
  }

  function renderConnectionQuality(sample) {
    if (!connectionQuality) return;
    const { rttMs, quality } = sample ?? {};
    if (rttMs === null || rttMs === undefined || !quality || !getSelf()) {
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

  return {
    rosterUi,
    hudRoomController,
    getRoster: () => roster,
    getRosterSoloInvite: () => rosterSoloInvite,
    selectTab: (tabId) => roomPresenceTabs.selectTab?.(tabId),
    setTitle: (label) => {
      if (hudRoomPopoverTitle) hudRoomPopoverTitle.textContent = label;
    },
    hideSoloEmpty: () => {
      if (rosterSoloEmpty) rosterSoloEmpty.hidden = true;
    },
    clearCustomStatusDebounce,
    updateStatusPickerControls,
    updateProfileEditorControls,
    updatePresenceDndNotice,
    renderConnectionQuality,
  };
}
