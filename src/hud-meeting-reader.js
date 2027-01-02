import { mountTemplateRoot } from './hud-template-mount.js';

export const MEETING_SLIDE_READER_HTML = `<div id="meeting-slide-reader" class="meeting-slide-reader plaque" role="region" aria-label="Meeting presentation slide" data-i18n-aria-label="meeting.readerRegionAria" hidden>
  <div id="meeting-zone-locked-banner" class="meeting-zone-locked-banner" hidden>
    <div class="meeting-zone-locked-top reflow-row">
      <div class="meeting-zone-locked-copy">
        <svg class="meeting-zone-lock-icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M17 10h-1V7a4 4 0 0 0-8 0v3H7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2Zm-7-3a2 2 0 0 1 4 0v3h-4V7Z"/></svg>
        <div class="meeting-zone-locked-text-wrap">
          <p id="meeting-zone-locked-title" class="meeting-zone-locked-title"></p>
          <p id="meeting-zone-locked-detail" class="meeting-zone-locked-detail"></p>
        </div>
      </div>
      <div class="meeting-zone-locked-actions reflow-row">
        <button id="meeting-zone-knock-btn" type="button" class="meeting-tool-btn meeting-tool-btn-primary target-min reflow-btn" data-i18n="meeting.zoneKnockBtn">Knock to join</button>
        <button id="meeting-zone-knock-cancel-btn" type="button" class="meeting-tool-btn target-min reflow-btn" data-i18n="meeting.zoneKnockCancelBtn" hidden>Cancel</button>
        <button id="meeting-zone-force-unlock-btn" type="button" class="meeting-tool-btn target-min reflow-btn" data-i18n="meeting.zoneForceUnlockBtn" hidden>Unlock zone</button>
      </div>
    </div>
    <div id="meeting-zone-knock-note-wrap" class="meeting-zone-knock-note-wrap">
      <label for="meeting-zone-knock-note" class="meeting-zone-knock-note-label" data-i18n="meeting.zoneKnockNoteLabel">Add a short note (optional, 120 chars)</label>
      <input id="meeting-zone-knock-note" type="text" class="meeting-zone-knock-note-input" maxlength="120" autocomplete="off" placeholder="e.g. Quick question on Q4 slides" data-i18n-placeholder="meeting.zoneKnockNotePlaceholder" />
    </div>
  </div>
  <div class="meeting-slide-head reflow-row">
    <span id="meeting-slide-counter" class="meeting-slide-counter"></span>
    <span id="meeting-slide-summary-title" class="meeting-slide-summary-title" hidden></span>
    <div id="meeting-presenter-inline" class="meeting-presenter-inline" data-presenter-state="none">
      <span id="meeting-slide-presenter-badge" class="meeting-slide-presenter-badge" hidden></span>
      <span class="meeting-presenter-sep" aria-hidden="true">|</span>
      <button id="meeting-slide-lock-toggle" type="button" class="meeting-slide-lock-btn target-min reflow-btn" aria-pressed="false" data-i18n="meeting.claimPresenter" aria-label="Lock presenter controls" data-i18n-aria-label="meeting.claimPresenterAria">Lock</button>
    </div>
    <button id="meeting-zone-lock-toggle" type="button" class="meeting-zone-lock-btn target-min reflow-btn" aria-pressed="false" aria-label="Lock zone for private meeting" data-i18n-aria-label="meeting.zoneLockBtnAria">
      <svg class="meeting-zone-lock-icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M17 10h-1V7a4 4 0 0 0-8 0v3H7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2Zm-7-3a2 2 0 0 1 4 0v3h-4V7Z"/></svg>
      <span id="meeting-zone-lock-label" data-i18n="meeting.zoneLockBtn">Lock zone</span>
    </button>
    <button id="meeting-deck-toggle" type="button" class="meeting-slide-deck-btn target-min reflow-btn" aria-expanded="false" aria-controls="meeting-deck-panel" data-i18n="meeting.deckToggle" aria-label="Manage slide deck" data-i18n-aria-label="meeting.deckToggleAria">Deck</button>
    <div class="meeting-slide-controls" role="group" aria-label="Presentation slide controls" data-i18n-aria-label="meeting.controlsAria">
      <button id="meeting-slide-prev" type="button" class="meeting-slide-nav-btn target-min reflow-btn" aria-label="Previous presentation slide" data-i18n-aria-label="prompt.prevSlide" title="Previous presentation slide" data-i18n-title="prompt.prevSlide">
        <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-chevron-left"/></svg>
        <span class="meeting-slide-nav-label" data-i18n="meeting.prevShort">Previous</span>
      </button>
      <button id="meeting-slide-next" type="button" class="meeting-slide-nav-btn target-min reflow-btn" aria-label="Next presentation slide" data-i18n-aria-label="prompt.nextSlide" title="Next presentation slide" data-i18n-title="prompt.nextSlide">
        <span class="meeting-slide-nav-label" data-i18n="meeting.nextShort">Next</span>
        <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-chevron-right"/></svg>
      </button>
    </div>
  </div>
  <div id="meeting-zone-knock-strip" class="meeting-zone-knock-strip" hidden>
    <div class="meeting-zone-knock-main reflow-row">
      <div class="meeting-zone-knock-info">
        <span class="meeting-zone-knock-dot" aria-hidden="true"></span>
        <div class="meeting-zone-knock-copy">
          <p id="meeting-zone-knock-text" class="meeting-zone-knock-text"></p>
          <p id="meeting-zone-knock-note-text" class="meeting-zone-knock-note-text" hidden></p>
        </div>
      </div>
      <div class="meeting-zone-knock-actions reflow-row">
        <button id="meeting-zone-knock-admit" type="button" class="meeting-tool-btn meeting-tool-btn-primary target-min reflow-btn" data-i18n="meeting.zoneKnockAdmit">Admit</button>
        <button id="meeting-zone-knock-decline" type="button" class="meeting-tool-btn target-min reflow-btn" aria-expanded="false" aria-controls="meeting-zone-knock-decline-bar" data-i18n="meeting.zoneKnockDecline">Decline</button>
      </div>
    </div>
    <div id="meeting-zone-knock-decline-bar" class="meeting-zone-knock-decline-bar reflow-row" hidden>
      <div class="meeting-zone-knock-reason-chips reflow-row">
        <button id="meeting-zone-knock-reason-wrapping" type="button" class="meeting-zone-knock-reason-chip target-min reflow-btn" aria-pressed="false" data-zone-knock-reason-key="meeting.zoneKnockReasonWrappingUp" data-i18n="meeting.zoneKnockReasonWrappingUp">Wrapping up in 5m</button>
        <button id="meeting-zone-knock-reason-private" type="button" class="meeting-zone-knock-reason-chip target-min reflow-btn" aria-pressed="false" data-zone-knock-reason-key="meeting.zoneKnockReasonPrivate" data-i18n="meeting.zoneKnockReasonPrivate">Private 1:1</button>
        <button id="meeting-zone-knock-reason-busy" type="button" class="meeting-zone-knock-reason-chip target-min reflow-btn" aria-pressed="false" data-zone-knock-reason-key="meeting.zoneKnockReasonBusy" data-i18n="meeting.zoneKnockReasonBusy">Busy right now</button>
      </div>
      <div class="meeting-zone-knock-decline-input-wrap reflow-row">
        <input id="meeting-zone-knock-decline-input" type="text" class="meeting-zone-knock-decline-input" maxlength="120" autocomplete="off" placeholder="Or type a short reason…" data-i18n-placeholder="meeting.zoneKnockReasonPlaceholder" aria-label="Or type a short reason…" data-i18n-aria-label="meeting.zoneKnockReasonPlaceholder" />
        <button id="meeting-zone-knock-decline-send" type="button" class="meeting-tool-btn target-min reflow-btn" data-i18n="meeting.zoneKnockDeclineSend">Send decline</button>
      </div>
    </div>
  </div>
  <div id="meeting-drawer-tabs" class="meeting-tools-bar reflow-row" role="tablist" aria-label="Meeting tools" data-i18n-aria-label="meeting.tabsAria">
    <button id="meeting-slide-toggle" type="button" class="meeting-section-toggle meeting-slide-toggle target-min reflow-btn" role="tab" aria-selected="false" aria-controls="meeting-slide-body" tabindex="0">
      <span class="meeting-section-toggle-label meeting-slide-toggle-label" data-i18n="meeting.slidesTabLabel">Slides</span>
    </button>
    <button id="meeting-screen-toggle" type="button" class="meeting-section-toggle target-min reflow-btn" role="tab" aria-selected="false" aria-controls="meeting-screen-body" tabindex="-1">
      <span class="meeting-section-toggle-label" data-i18n="meeting.screenTabLabel">Screen</span>
      <span id="meeting-screen-summary" class="meeting-screen-summary sr-only" data-state="idle" data-i18n="meeting.screenSummaryIdle">Idle</span>
    </button>
    <button id="meeting-watch-toggle" type="button" class="meeting-section-toggle target-min reflow-btn" role="tab" aria-selected="false" aria-controls="meeting-watch-body" tabindex="-1">
      <span class="meeting-section-toggle-label" data-i18n="meeting.watchTabLabel">Watch</span>
      <span id="meeting-watch-summary" class="meeting-watch-summary sr-only" data-state="idle" data-i18n="meeting.watchSummaryIdle">Idle</span>
    </button>
    <button id="meeting-timer-toggle" type="button" class="meeting-section-toggle target-min reflow-btn" role="tab" aria-selected="false" aria-controls="meeting-timer-body" tabindex="-1">
      <span class="meeting-section-toggle-label" data-i18n="meeting.timerLabel">Timer</span>
      <span id="meeting-timer-display" class="meeting-timer-display">05:00</span>
    </button>
    <button id="meeting-poll-toggle" type="button" class="meeting-section-toggle target-min reflow-btn" role="tab" aria-selected="false" aria-controls="meeting-poll-body" tabindex="-1">
      <span class="meeting-section-toggle-label" data-i18n="meeting.pollTabLabel">Poll</span>
      <span id="meeting-poll-summary" class="meeting-poll-summary" hidden></span>
    </button>
    <button id="meeting-notes-toggle" type="button" class="meeting-section-toggle target-min reflow-btn" role="tab" aria-selected="false" aria-controls="meeting-notes-body" tabindex="-1">
      <span class="meeting-section-toggle-label" data-i18n="meeting.notesTabLabel">Notes</span>
      <span id="meeting-notes-summary" class="meeting-notes-summary sr-only" data-state="empty" data-i18n="meeting.notesSummaryEmpty">Empty</span>
    </button>
    <button id="meeting-board-toggle" type="button" class="meeting-section-toggle target-min reflow-btn" role="tab" aria-selected="false" aria-controls="meeting-board-body" tabindex="-1">
      <span class="meeting-section-toggle-label" data-i18n="meeting.boardTabLabel">Board</span>
      <span id="meeting-board-summary" class="meeting-board-summary sr-only" data-state="empty" data-i18n="meeting.boardSummaryEmpty">Empty</span>
    </button>
  </div>
  <div id="meeting-lock-banner" class="meeting-lock-banner" hidden>
    <svg class="meeting-lock-banner-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 11V8a5 5 0 0 1 10 0v3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><rect x="5" y="11" width="14" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
    <p id="meeting-lock-banner-text" class="meeting-lock-banner-text" role="status" aria-live="polite" aria-atomic="true"></p>
  </div>
  <div id="meeting-deck-panel" class="meeting-deck-panel" role="region" aria-label="Slide deck management" data-i18n-aria-label="meeting.deckPanelAria" hidden>
    <div class="meeting-deck-panel-row reflow-row">
      <p id="meeting-deck-panel-meta" class="meeting-deck-panel-meta" data-i18n="meeting.deckDefaultAttribution">Default festival slides</p>
      <div class="meeting-deck-panel-actions reflow-row">
        <input id="meeting-slide-deck-input" type="file" accept=".pdf,application/pdf,.md,.markdown,text/markdown,image/png,image/jpeg,image/webp" multiple aria-label="Choose PDF, Markdown, or image slide deck" data-i18n-aria-label="meeting.deckInputAria" hidden tabindex="-1" />
        <button id="meeting-slide-deck-upload" type="button" class="meeting-tool-btn meeting-tool-btn-primary target-min reflow-btn" data-i18n="meeting.deckUpload">Upload deck</button>
        <button id="meeting-slide-deck-reset" type="button" class="meeting-tool-btn target-min reflow-btn" data-i18n="meeting.deckReset" hidden>Reset deck</button>
        <button id="meeting-slide-pointer-toggle" type="button" class="meeting-tool-btn meeting-slide-pointer-btn target-min reflow-btn" aria-pressed="false" data-i18n="meeting.pointerToggle" aria-label="Toggle synced slide laser pointer" data-i18n-aria-label="meeting.pointerToggleAria">Pointer</button>
      </div>
    </div>
    <p id="meeting-deck-format-hint" class="meeting-deck-format-hint" data-i18n="meeting.deckFormatHint">PDF, Markdown (.md, split by ---), or PNG, JPEG, WebP · Up to 20 slides, 5 MB</p>
    <div id="meeting-deck-pdf-cap" class="meeting-deck-pdf-cap reflow-row" role="region" aria-label="PDF slide limit warning" data-i18n-aria-label="meeting.deckPdfCapBarAria" hidden>
      <div class="meeting-deck-pdf-cap-message">
        <svg class="meeting-deck-pdf-warn-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 2.5 20h19L12 3Zm0 5.5v5.5m0 3.2h.01" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
        <span id="meeting-deck-pdf-cap-label" class="meeting-deck-pdf-cap-label"></span>
      </div>
      <div class="meeting-deck-pdf-cap-actions reflow-row">
        <button id="meeting-deck-pdf-cap-confirm" type="button" class="meeting-tool-btn meeting-tool-btn-primary target-min reflow-btn" data-i18n="meeting.deckPdfCapConfirm">Import first 20 pages</button>
        <button id="meeting-deck-pdf-cap-cancel" type="button" class="meeting-tool-btn target-min reflow-btn" data-i18n="meeting.deckPdfCancel">Cancel</button>
      </div>
    </div>
    <div id="meeting-deck-pdf-progress" class="meeting-deck-pdf-progress" role="region" aria-label="PDF rasterization progress" data-i18n-aria-label="meeting.deckPdfProgressAria" hidden>
      <div class="meeting-deck-pdf-progress-head reflow-row">
        <div class="meeting-deck-pdf-file">
          <svg class="meeting-deck-pdf-doc-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6Zm0 0v6h6M8 13h8M8 17h5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
          <span id="meeting-deck-pdf-name" class="meeting-deck-pdf-name"></span>
        </div>
        <button id="meeting-deck-pdf-cancel" type="button" class="meeting-tool-btn target-min reflow-btn" data-i18n="meeting.deckPdfCancel">Cancel</button>
      </div>
      <div id="meeting-deck-pdf-bar-track" class="meeting-deck-pdf-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" aria-labelledby="meeting-deck-pdf-status">
        <div id="meeting-deck-pdf-bar-fill" class="meeting-deck-pdf-fill"></div>
      </div>
      <div class="meeting-deck-pdf-meta reflow-row">
        <span id="meeting-deck-pdf-status" class="meeting-deck-pdf-status"></span>
        <span id="meeting-deck-pdf-bytes" class="meeting-deck-pdf-bytes"></span>
      </div>
      <div id="meeting-deck-pdf-truncated" class="meeting-deck-pdf-truncated" hidden>
        <svg class="meeting-deck-pdf-warn-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 2.5 20h19L12 3Zm0 5.5v5.5m0 3.2h.01" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
        <span id="meeting-deck-pdf-truncated-label" class="meeting-deck-pdf-truncated-label"></span>
      </div>
    </div>
    <div id="meeting-deck-reset-confirm" class="meeting-deck-reset-confirm reflow-row" role="group" aria-label="Confirm deck reset" data-i18n-aria-label="meeting.deckResetBarAria" hidden>
      <span id="meeting-deck-reset-confirm-label" class="meeting-deck-reset-confirm-label" data-i18n="meeting.deckResetConfirmPrompt">Reset to default slides for everyone?</span>
      <div class="meeting-deck-reset-confirm-actions reflow-row">
        <button id="meeting-slide-deck-reset-confirm" type="button" class="meeting-tool-btn meeting-tool-btn-danger target-min reflow-btn" data-i18n="meeting.deckResetConfirm">Confirm reset</button>
        <button id="meeting-slide-deck-reset-cancel" type="button" class="meeting-tool-btn target-min reflow-btn" data-i18n="meeting.deckResetCancel">Cancel</button>
      </div>
    </div>
    <p id="meeting-slide-deck-error" class="meeting-slide-deck-error" hidden></p>
  </div>
  <div id="meeting-slide-body" class="meeting-slide-body" role="tabpanel" aria-labelledby="meeting-slide-toggle" tabindex="0" hidden>
    <p id="meeting-slide-deck-attribution" class="meeting-slide-deck-attribution" hidden></p>
    <figure id="meeting-slide-image-wrap" class="meeting-slide-image-wrap" data-image-state="idle" hidden>
      <img id="meeting-slide-image" class="meeting-slide-image" alt="" hidden />
      <div id="meeting-slide-image-loading" class="meeting-slide-image-state meeting-slide-image-loading" hidden>
        <span class="meeting-slide-image-spinner" aria-hidden="true"></span>
        <span id="meeting-slide-image-loading-text" class="meeting-slide-image-state-text" data-i18n="meeting.slideImageLoading">Loading slide image…</span>
      </div>
      <div id="meeting-slide-image-error" class="meeting-slide-image-state meeting-slide-image-error" hidden>
        <p id="meeting-slide-image-error-text" class="meeting-slide-image-error-text" data-i18n="meeting.slideImageError">Could not load slide image.</p>
        <button id="meeting-slide-image-retry" type="button" class="meeting-tool-btn meeting-tool-btn-primary target-min reflow-btn" data-i18n="meeting.slideImageRetry" aria-label="Retry loading slide image" data-i18n-aria-label="meeting.slideImageRetryAria">Retry</button>
      </div>
    </figure>
    <h2 id="meeting-slide-title" class="meeting-slide-title"></h2>
    <form id="meeting-slide-alt-form" class="meeting-slide-alt-form" hidden novalidate>
      <label for="meeting-slide-alt-input" class="meeting-slide-alt-label" data-i18n="meeting.slideAltLabel">Image description</label>
      <div class="meeting-slide-alt-row reflow-row">
        <input id="meeting-slide-alt-input" class="meeting-slide-alt-input" type="text" maxlength="200" autocomplete="off" placeholder="Describe this image (leave blank if decorative)" data-i18n-placeholder="meeting.slideAltPlaceholder" />
        <button id="meeting-slide-alt-save" type="submit" class="meeting-tool-btn meeting-tool-btn-primary target-min reflow-btn" data-i18n="meeting.slideAltSave">Save</button>
      </div>
    </form>
    <p id="meeting-slide-subtitle" class="meeting-slide-subtitle"></p>
    <ul id="meeting-slide-bullets" class="meeting-slide-bullets"></ul>
    <p id="meeting-slide-footer" class="meeting-slide-footer"></p>
    <div id="meeting-slide-pointer-overlay" class="meeting-slide-pointer-overlay" aria-hidden="true" hidden>
      <div id="meeting-slide-pointer-cursor" class="meeting-slide-pointer-cursor">
        <span id="meeting-slide-pointer-dot" class="meeting-slide-pointer-dot"></span>
        <span id="meeting-slide-pointer-label" class="meeting-slide-pointer-label"></span>
      </div>
    </div>
  </div>
  <div id="meeting-screen-body" class="meeting-screen-body" role="tabpanel" aria-labelledby="meeting-screen-toggle" data-world-wheel-ignore="true" hidden></div>
  <div id="meeting-watch-body" class="meeting-watch-body" role="tabpanel" aria-labelledby="meeting-watch-toggle" data-world-wheel-ignore="true" hidden>
    <form id="meeting-watch-form" class="meeting-watch-bar reflow-row" novalidate>
      <input id="meeting-watch-url-input" class="meeting-watch-url-input" type="url" autocomplete="off" spellcheck="false" aria-label="Video or document URL" data-i18n-aria-label="meeting.watchUrlLabel" placeholder="Paste a YouTube, Vimeo, Loom, Figma, Miro, or Google Docs link" data-i18n-placeholder="meeting.watchUrlPlaceholder" />
      <button id="meeting-watch-load-btn" type="submit" class="meeting-tool-btn meeting-tool-btn-primary meeting-watch-load-btn target-min reflow-btn" data-i18n="meeting.watchLoadBtn">Load</button>
      <button id="meeting-watch-clear-btn" type="button" class="meeting-tool-btn meeting-watch-clear-btn target-min reflow-btn" data-i18n="meeting.watchClearBtn" disabled>Clear</button>
    </form>
    <div id="meeting-watch-providers" class="meeting-watch-providers" role="list" aria-label="Supported Watch providers" data-i18n-aria-label="meeting.watchProvidersAria">
      <span class="meeting-watch-provider-chip" role="listitem" data-watch-provider="youtube" data-active="false">YouTube</span>
      <span class="meeting-watch-provider-chip" role="listitem" data-watch-provider="vimeo" data-active="false">Vimeo</span>
      <span class="meeting-watch-provider-chip" role="listitem" data-watch-provider="loom" data-active="false">Loom</span>
      <span class="meeting-watch-provider-chip" role="listitem" data-watch-provider="figma" data-active="false">Figma</span>
      <span class="meeting-watch-provider-chip" role="listitem" data-watch-provider="miro" data-active="false">Miro</span>
      <span class="meeting-watch-provider-chip" role="listitem" data-watch-provider="google_docs" data-active="false">Google Docs</span>
    </div>
    <p id="meeting-watch-error" class="meeting-watch-error" hidden></p>
    <div id="meeting-watch-stage" class="meeting-watch-stage" data-state="idle" data-mode="idle">
      <iframe id="meeting-watch-iframe" class="meeting-watch-iframe" title="Shared Watch embed" data-i18n-title="meeting.watchIframeTitle" sandbox="allow-scripts allow-same-origin allow-presentation allow-popups allow-forms" referrerpolicy="strict-origin-when-cross-origin" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen hidden></iframe>
      <div id="meeting-watch-empty" class="meeting-watch-empty">
        <p id="meeting-watch-empty-title" class="meeting-watch-empty-title" data-i18n="meeting.watchEmptyTitle">Watch videos or review docs together</p>
        <p id="meeting-watch-empty-detail" class="meeting-watch-empty-detail" data-i18n="meeting.watchEmptyDetail">Paste a YouTube, Vimeo, Loom, Figma, Miro, or Google Docs link above to share it with everyone in this spot.</p>
      </div>
      <div id="meeting-watch-overlay-top" class="meeting-watch-overlay-top" hidden>
        <span id="meeting-watch-title-pill" class="meeting-watch-title-pill">
          <span class="meeting-watch-title-dot" aria-hidden="true"></span>
          <span id="meeting-watch-provider-badge" class="meeting-watch-provider-badge" hidden></span>
          <span id="meeting-watch-title-text" class="meeting-watch-title-text" data-i18n="meeting.watchDefaultTitle">Shared embed</span>
        </span>
        <span id="meeting-watch-status-pill" class="meeting-watch-status-pill" role="status" aria-live="polite" aria-atomic="true" data-state="idle">
          <span class="meeting-watch-status-dot" aria-hidden="true"></span>
          <span id="meeting-watch-status-label"></span>
        </span>
      </div>
      <div id="meeting-watch-autoplay-prompt" class="meeting-watch-autoplay-prompt" hidden>
        <button id="meeting-watch-unmute-play-btn" type="button" class="meeting-tool-btn meeting-tool-btn-primary meeting-watch-unmute-btn target-min reflow-btn" data-i18n="meeting.watchUnmuteAndPlay" aria-label="Unmute and Play synchronized video locally" data-i18n-aria-label="meeting.watchUnmuteAndPlayAria">Unmute and Play</button>
      </div>
    </div>
    <div id="meeting-watch-transport" class="meeting-watch-transport reflow-row">
      <button id="meeting-watch-play-btn" type="button" class="meeting-watch-play-btn target-min" aria-label="Play video for everyone" data-i18n-aria-label="meeting.watchPlayAria" data-playing="false" disabled>
        <svg class="meeting-watch-icon-play" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M8 5.14v14l11-7-11-7Z"/></svg>
        <svg class="meeting-watch-icon-pause" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M6 5h4v14H6V5Zm8 0h4v14h-4V5Z"/></svg>
      </button>
      <span id="meeting-watch-time" class="meeting-watch-time">00:00 / 00:00</span>
      <input id="meeting-watch-seek" class="meeting-watch-seek" type="range" min="0" max="100" step="1" value="0" aria-label="Seek video timeline" data-i18n-aria-label="meeting.watchSeekAria" disabled />
      <div class="meeting-watch-audio-controls">
        <button id="meeting-watch-mute-btn" type="button" class="meeting-watch-mute-btn target-min" aria-pressed="false" aria-label="Mute video audio locally" data-i18n-aria-label="meeting.watchMuteAria">
          <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-voice"/><path class="meeting-watch-mute-slash" d="M3 3l18 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
        </button>
        <input id="meeting-watch-volume" class="meeting-watch-volume" type="range" min="0" max="100" step="1" value="75" aria-label="Local video volume" data-i18n-aria-label="meeting.watchVolumeAria" aria-valuetext="75%" />
      </div>
      <span id="meeting-watch-source" class="meeting-watch-source" data-i18n="meeting.watchSourceCaption">YouTube</span>
    </div>
    <div id="meeting-watch-interactive-bar" class="meeting-watch-interactive-bar reflow-row" hidden>
      <span class="meeting-watch-interactive-hint">
        <svg class="meeting-watch-interactive-icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M12 3v18M3 12h18M8 7l4-4 4 4M8 17l4 4 4-4M7 8l-4 4 4 4M17 8l4 4-4 4"/></svg>
        <span data-i18n="meeting.watchInteractiveHint">Interactive embed · Each viewer can scroll and pan</span>
      </span>
      <div class="meeting-watch-interactive-actions">
        <span id="meeting-watch-interactive-source" class="meeting-watch-interactive-source"></span>
        <a id="meeting-watch-open-link" class="meeting-tool-btn meeting-watch-open-link target-min reflow-btn" href="#" target="_blank" rel="noopener noreferrer">
          <span data-i18n="meeting.watchOpenExternal">Open in new tab</span>
          <svg class="meeting-watch-open-icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M14 5h5v5M10 14 19 5M19 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h4"/></svg>
        </a>
      </div>
    </div>
  </div>
  <div id="meeting-timer-body" class="meeting-timer-body" role="tabpanel" aria-labelledby="meeting-timer-toggle" hidden>
    <div class="meeting-timer-presets reflow-row" role="group" aria-label="Timer presets" data-i18n-aria-label="meeting.timerPresetsAria">
      <button type="button" class="meeting-timer-preset-btn target-min reflow-btn" data-timer-preset-ms="60000" aria-pressed="false" data-i18n="meeting.timerPreset1m">1m</button>
      <button type="button" class="meeting-timer-preset-btn target-min reflow-btn" data-timer-preset-ms="180000" aria-pressed="false" data-i18n="meeting.timerPreset3m">3m</button>
      <button type="button" class="meeting-timer-preset-btn target-min reflow-btn" data-timer-preset-ms="300000" aria-pressed="true" data-i18n="meeting.timerPreset5m">5m</button>
      <button type="button" class="meeting-timer-preset-btn target-min reflow-btn" data-timer-preset-ms="600000" aria-pressed="false" data-i18n="meeting.timerPreset10m">10m</button>
    </div>
    <div class="meeting-timer-custom-row reflow-row">
      <div class="meeting-timer-custom">
        <label for="meeting-timer-custom-min" class="meeting-timer-custom-field">
          <span data-i18n="meeting.timerCustomMinLabel">Min</span>
          <input id="meeting-timer-custom-min" class="meeting-timer-input" type="number" min="0" max="60" step="1" value="5" inputmode="numeric" />
        </label>
        <label for="meeting-timer-custom-sec" class="meeting-timer-custom-field">
          <span data-i18n="meeting.timerCustomSecLabel">Sec</span>
          <input id="meeting-timer-custom-sec" class="meeting-timer-input" type="number" min="0" max="59" step="5" value="0" inputmode="numeric" />
        </label>
      </div>
      <span id="meeting-timer-status" class="meeting-timer-status" data-state="idle">Ready</span>
    </div>
    <div class="meeting-timer-actions reflow-row">
      <button id="meeting-timer-start" type="button" class="meeting-tool-btn meeting-tool-btn-primary target-min reflow-btn" data-i18n="meeting.timerStart">Start</button>
      <button id="meeting-timer-pause" type="button" class="meeting-tool-btn target-min reflow-btn" data-i18n="meeting.timerPause" disabled>Pause</button>
      <button id="meeting-timer-reset" type="button" class="meeting-tool-btn target-min reflow-btn" data-i18n="meeting.timerReset">Reset</button>
    </div>
  </div>
  <div id="meeting-poll-body" class="meeting-poll-body" role="tabpanel" aria-labelledby="meeting-poll-toggle" hidden>
    <div id="meeting-poll-empty" class="meeting-poll-empty" hidden>
      <div class="meeting-poll-empty-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="12" width="4" height="8" rx="1" fill="none" stroke="currentColor" stroke-width="2"/><rect x="10" y="6" width="4" height="14" rx="1" fill="none" stroke="currentColor" stroke-width="2"/><rect x="16" y="10" width="4" height="10" rx="1" fill="none" stroke="currentColor" stroke-width="2"/></svg>
      </div>
      <h2 id="meeting-poll-empty-title" class="meeting-poll-empty-title" data-i18n="meeting.pollEmptyTitle">No active poll yet</h2>
      <p id="meeting-poll-empty-detail" class="meeting-poll-empty-detail"></p>
    </div>
    <div id="meeting-poll-active" class="meeting-poll-active" hidden>
      <div class="meeting-poll-header reflow-row">
        <h2 id="meeting-poll-question" class="meeting-poll-question"></h2>
        <span id="meeting-poll-status-badge" class="meeting-poll-status-badge"></span>
      </div>
      <p id="meeting-poll-meta" class="meeting-poll-meta"></p>
      <div id="meeting-poll-options" class="meeting-poll-options" role="group" aria-label="Poll choices" data-i18n-aria-label="meeting.pollOptionsAria"></div>
      <p id="meeting-poll-privacy-note" class="meeting-poll-privacy-note" hidden></p>
      <div class="meeting-poll-manage reflow-row">
        <button id="meeting-poll-copy" type="button" class="meeting-tool-btn meeting-poll-copy-btn target-min reflow-btn" data-i18n="meeting.pollCopyResults">Copy results</button>
        <button id="meeting-poll-close" type="button" class="meeting-tool-btn target-min reflow-btn" data-i18n="meeting.pollClose">Close poll</button>
        <button id="meeting-poll-new" type="button" class="meeting-tool-btn meeting-tool-btn-primary target-min reflow-btn" data-i18n="meeting.pollNew" hidden>New poll</button>
        <button id="meeting-poll-clear" type="button" class="meeting-tool-btn target-min reflow-btn" data-i18n="meeting.pollClear">Clear</button>
      </div>
    </div>
    <form id="meeting-poll-form" class="meeting-poll-form" novalidate>
      <label for="meeting-poll-question-input" class="meeting-poll-field">
        <span class="meeting-poll-field-label" data-i18n="meeting.pollQuestionLabel">Question</span>
        <input id="meeting-poll-question-input" class="meeting-poll-input" type="text" maxlength="120" autocomplete="off" placeholder="e.g. Which cafe spot next?" data-i18n-placeholder="meeting.pollQuestionPlaceholder" />
      </label>
      <div id="meeting-poll-option-inputs" class="meeting-poll-option-inputs">
        <div class="meeting-poll-option-row" data-option-slot="0">
          <label for="meeting-poll-option-0" class="meeting-poll-field-label">Option 1</label>
          <input id="meeting-poll-option-0" class="meeting-poll-input" type="text" maxlength="60" autocomplete="off" placeholder="Option 1" />
        </div>
        <div class="meeting-poll-option-row" data-option-slot="1">
          <label for="meeting-poll-option-1" class="meeting-poll-field-label">Option 2</label>
          <input id="meeting-poll-option-1" class="meeting-poll-input" type="text" maxlength="60" autocomplete="off" placeholder="Option 2" />
        </div>
        <div class="meeting-poll-option-row" data-option-slot="2" hidden>
          <label for="meeting-poll-option-2" class="meeting-poll-field-label">Option 3</label>
          <input id="meeting-poll-option-2" class="meeting-poll-input" type="text" maxlength="60" autocomplete="off" placeholder="Option 3" />
          <button type="button" class="meeting-poll-remove-btn target-min reflow-btn" data-remove-option="2" aria-label="Remove option 3" data-i18n-aria-label="meeting.pollRemoveOption3">×</button>
        </div>
        <div class="meeting-poll-option-row" data-option-slot="3" hidden>
          <label for="meeting-poll-option-3" class="meeting-poll-field-label">Option 4</label>
          <input id="meeting-poll-option-3" class="meeting-poll-input" type="text" maxlength="60" autocomplete="off" placeholder="Option 4" />
          <button type="button" class="meeting-poll-remove-btn target-min reflow-btn" data-remove-option="3" aria-label="Remove option 4" data-i18n-aria-label="meeting.pollRemoveOption4">×</button>
        </div>
      </div>
      <div class="meeting-poll-toggles reflow-row">
        <label for="meeting-poll-multiselect" class="meeting-poll-toggle target-min">
          <input id="meeting-poll-multiselect" class="meeting-poll-toggle-input" type="checkbox" />
          <span data-i18n="meeting.pollAllowMultiple">Allow multiple choices</span>
        </label>
        <label for="meeting-poll-anonymous" class="meeting-poll-toggle target-min">
          <input id="meeting-poll-anonymous" class="meeting-poll-toggle-input" type="checkbox" />
          <span data-i18n="meeting.pollAnonymous">Anonymous voting</span>
        </label>
      </div>
      <p id="meeting-poll-error" class="meeting-poll-error" hidden></p>
      <div class="meeting-poll-form-actions reflow-row">
        <button id="meeting-poll-add-option" type="button" class="meeting-tool-btn target-min reflow-btn" data-i18n="meeting.pollAddOption">+ Add option</button>
        <button id="meeting-poll-cancel" type="button" class="meeting-tool-btn target-min reflow-btn" data-i18n="meeting.pollCancel" hidden>Cancel</button>
        <button id="meeting-poll-submit" type="submit" class="meeting-tool-btn meeting-tool-btn-primary target-min reflow-btn" data-i18n="meeting.pollLaunch">Launch poll</button>
      </div>
    </form>
  </div>
  <div id="meeting-notes-body" class="meeting-notes-body" role="tabpanel" aria-labelledby="meeting-notes-toggle" data-world-wheel-ignore="true" hidden>
    <div class="meeting-notes-header reflow-row">
      <p id="meeting-notes-meta" class="meeting-notes-meta"></p>
      <span id="meeting-notes-save-state" class="meeting-notes-save-state" role="status" aria-live="polite" aria-atomic="true"></span>
    </div>
    <div id="meeting-notes-conflict-banner" class="meeting-notes-conflict-banner reflow-row" hidden>
      <p id="meeting-notes-conflict-text" class="meeting-notes-conflict-text"></p>
      <button id="meeting-notes-load-latest" type="button" class="meeting-tool-btn meeting-notes-load-latest-btn target-min reflow-btn" data-i18n="meeting.notesLoadLatest">Load latest</button>
    </div>
    <label for="meeting-notes-title-input" class="meeting-notes-field">
      <span class="meeting-notes-field-label" data-i18n="meeting.notesTitleLabel">Title</span>
      <input id="meeting-notes-title-input" class="meeting-notes-input" type="text" maxlength="100" autocomplete="off" placeholder="Agenda or meeting topic" data-i18n-placeholder="meeting.notesTitlePlaceholder" />
    </label>
    <label for="meeting-notes-body-input" class="meeting-notes-field">
      <span class="meeting-notes-field-label" data-i18n="meeting.notesBodyLabel">Notes</span>
      <textarea id="meeting-notes-body-input" class="meeting-notes-textarea" rows="3" maxlength="2000" placeholder="Capture agenda items, decisions, and next steps..." data-i18n-placeholder="meeting.notesBodyPlaceholder"></textarea>
    </label>
    <div class="meeting-notes-actions reflow-row">
      <button id="meeting-notes-save" type="button" class="meeting-tool-btn meeting-tool-btn-primary target-min reflow-btn" data-i18n="meeting.notesSave">Save</button>
      <button id="meeting-notes-copy" type="button" class="meeting-tool-btn target-min reflow-btn" data-i18n="meeting.notesCopyMarkdown">Copy Markdown</button>
      <button id="meeting-notes-clear" type="button" class="meeting-tool-btn target-min reflow-btn" data-i18n="meeting.notesClear">Clear</button>
    </div>
  </div>
  <div id="meeting-board-body" class="meeting-board-body" role="tabpanel" aria-labelledby="meeting-board-toggle" hidden></div>
</div>`;

export function mountMeetingSlideReader(hudStack = null, doc = document) {
  return mountTemplateRoot({
    container: hudStack,
    containerId: 'hud-stack',
    existingId: 'meeting-slide-reader',
    html: MEETING_SLIDE_READER_HTML,
    anchorId: 'wayfinding-pill',
    fallbackAnchorIds: ['solo-welcome-banner', 'onboarding-checklist', 'mic-status'],
    doc,
  });
}

export {
  createPrivateMeetingRuntime,
  dispatchMeetingActionPacket,
} from './hud-meeting-runtime.js';
