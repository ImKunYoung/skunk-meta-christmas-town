import { alebrijes } from '../shared/navigation.js';
import { mountTemplateRoot } from './hud-template-mount.js';

export function buildDistrictMapModalHtml(alebrijeCount = alebrijes.length) {
  return `<div id="district-map-modal" class="map-modal" role="dialog" aria-modal="true" aria-labelledby="district-map-title" hidden>
  <div id="district-map-backdrop" class="map-modal-backdrop"></div>
  <div class="map-modal-shell">
    <header class="map-modal-header">
      <div class="map-modal-heading">
        <h2 id="district-map-title" data-i18n="map.modalTitle">District Map</h2>
        <span class="eyebrow map-modal-subtitle" data-i18n="map.modalSubtitle">NOCTURNAL ATLAS · 145 AREAS</span>
      </div>
      <div class="map-modal-actions">
        <span class="map-shortcut-pill">M / Esc</span>
        <button id="district-map-close" type="button" class="map-icon-btn" aria-label="Close district map" data-i18n-aria-label="map.closeAria">
          <svg aria-hidden="true"><use href="#icon-close"/></svg>
        </button>
      </div>
    </header>

    <div class="map-modal-body">
      <div class="map-main-col">
        <div id="map-filter-bar" class="map-filter-bar" role="group" aria-label="Filter map markers" data-i18n-aria-label="map.filterAria">
          <button type="button" class="map-filter-chip is-active" data-filter="all" aria-pressed="true" data-i18n="map.filterAll">All</button>
          <button type="button" class="map-filter-chip" data-filter="transit" aria-pressed="false" data-i18n="map.filterTransit">Transit</button>
          <button type="button" class="map-filter-chip" data-filter="cafes" aria-pressed="false" data-i18n="map.filterCafes">Cafes</button>
          <button type="button" class="map-filter-chip" data-filter="shrines" aria-pressed="false" data-i18n="map.filterShrines">Shrines &amp; Culture</button>
          <button type="button" class="map-filter-chip" data-filter="shops" aria-pressed="false" data-i18n="map.filterShops">Shops &amp; Markets</button>
          <button type="button" class="map-filter-chip" data-filter="npcs" aria-pressed="false" data-i18n="map.filterResidents">Residents</button>
          <button type="button" class="map-filter-chip" data-filter="alebrijes" aria-pressed="false" data-i18n="map.filterAlebrijes">Alebrijes</button>
          <button type="button" class="map-filter-chip" data-filter="visitors" aria-pressed="false" data-i18n="map.filterVisitors">Visitors</button>
        </div>

        <div id="map-elevation-bar" class="map-elevation-bar" role="group" aria-label="Filter by elevation tier" data-i18n-aria-label="map.elevationFilterAria">
          <button type="button" class="map-elevation-chip is-active" data-elevation-tier="all" aria-pressed="true" data-i18n="map.tierAll">All levels</button>
          <button type="button" class="map-elevation-chip" data-elevation-tier="street" aria-pressed="false" data-i18n="map.tierStreet">Street</button>
          <button type="button" class="map-elevation-chip" data-elevation-tier="mid" aria-pressed="false" data-i18n="map.tierMid">Mid</button>
          <button type="button" class="map-elevation-chip" data-elevation-tier="upper" aria-pressed="false" data-i18n="map.tierUpper">Upper</button>
          <button type="button" class="map-elevation-chip" data-elevation-tier="summit" aria-pressed="false" data-i18n="map.tierSummit">Summit</button>
          <button type="button" class="map-elevation-chip" data-elevation-tier="battlement" aria-pressed="false" data-i18n="map.tierBattlement" hidden>Battlement</button>
          <button type="button" class="map-elevation-chip" data-elevation-tier="spire" aria-pressed="false" data-i18n="map.tierSpire" hidden>Spire</button>
          <button id="map-elevation-my-level" type="button" class="map-elevation-chip map-elevation-my-level" data-elevation-action="my-level" aria-pressed="false" data-i18n="map.tierMyLevel">My level</button>
        </div>
        <p id="map-elevation-status" class="sr-only" role="status" aria-live="polite"></p>
        <div id="map-elevation-search-hint" class="map-elevation-search-hint" role="status" aria-live="polite" hidden>
          <span id="map-elevation-search-hint-text" class="map-elevation-search-hint-text"></span>
          <button id="map-elevation-show-all" type="button" class="map-elevation-show-all-btn" data-i18n="map.elevationShowAll">Show all levels</button>
        </div>

        <div class="map-stage-wrap">
          <div id="district-map-stage" class="map-stage" tabindex="0" role="region" aria-label="Interactive map of the Land of the Dead" data-i18n-aria-label="map.canvasAria" aria-describedby="map-legend-hint">
            <svg id="district-map-svg" class="map-canvas-svg" role="group" aria-label="Interactive map of the Land of the Dead" data-i18n-aria-label="map.canvasAria">
              <defs>
                <pattern id="modal-map-grid" width="40" height="40" patternUnits="userSpaceOnUse">
                  <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#3a3142" stroke-opacity="0.4" stroke-width="0.8"/>
                </pattern>
                <pattern id="map-tier-mid-dots" width="7" height="7" patternUnits="userSpaceOnUse">
                  <rect width="7" height="7" fill="#f4b860" fill-opacity="0.18"/>
                  <circle cx="3.5" cy="3.5" r="1.2" fill="#f4b860" fill-opacity="0.72"/>
                </pattern>
                <pattern id="map-tier-summit-cross" width="7" height="7" patternUnits="userSpaceOnUse">
                  <rect width="7" height="7" fill="#c49bff" fill-opacity="0.22"/>
                  <path d="M0 0 L7 7 M7 0 L0 7" fill="none" stroke="#c49bff" stroke-opacity="0.72" stroke-width="1.1"/>
                </pattern>
                <pattern id="map-tier-battlement-diag" width="7" height="7" patternUnits="userSpaceOnUse">
                  <rect width="7" height="7" fill="#ff96c5" fill-opacity="0.22"/>
                  <path d="M0 7 L7 0" fill="none" stroke="#ff96c5" stroke-opacity="0.76" stroke-width="1.2"/>
                </pattern>
                <pattern id="map-tier-spire-diamond" width="8" height="8" patternUnits="userSpaceOnUse">
                  <rect width="8" height="8" fill="#ffe082" fill-opacity="0.24"/>
                  <path d="M4 1 L7 4 L4 7 L1 4 Z" fill="none" stroke="#ffe082" stroke-opacity="0.8" stroke-width="1.1"/>
                </pattern>
              </defs>
              <rect x="-400" y="-600" width="1200" height="1200" fill="url(#modal-map-grid)"/>
              <g transform="scale(1 -1)">
                <g id="modal-map-regions"></g>
              </g>
              <g id="modal-map-landmarks"></g>
              <g id="modal-map-transit"></g>
              <g id="modal-map-clusters" class="map-clusters-layer" aria-hidden="true"></g>
              <g id="modal-map-npcs"></g>
              <g id="modal-map-alebrijes"></g>
              <g id="modal-map-visitors"></g>
              <g id="modal-map-selection" class="map-selection-layer"></g>
              <g id="modal-map-waypoint"></g>
              <g id="modal-map-self" class="map-self-marker">
                <g class="pin-scale-group">
                  <polygon class="self-arrow" points="0,-11 8,8 0,4 -8,8"/>
                </g>
              </g>
            </svg>

            <div class="map-zoom-controls" role="group" aria-label="Map pan and zoom controls" data-i18n-aria-label="map.zoomGroupAria">
              <div class="map-pan-pad">
                <button id="map-pan-north" type="button" class="map-zoom-btn map-pan-btn map-pan-north" aria-label="Pan north" data-i18n-aria-label="map.panNorth" title="Pan north" data-i18n-title="map.panNorth">
                  <svg aria-hidden="true"><use href="#icon-chevron-up"/></svg>
                </button>
                <button id="map-pan-west" type="button" class="map-zoom-btn map-pan-btn map-pan-west" aria-label="Pan west" data-i18n-aria-label="map.panWest" title="Pan west" data-i18n-title="map.panWest">
                  <svg aria-hidden="true"><use href="#icon-chevron-left"/></svg>
                </button>
                <span class="map-pan-center" aria-hidden="true"></span>
                <button id="map-pan-east" type="button" class="map-zoom-btn map-pan-btn map-pan-east" aria-label="Pan east" data-i18n-aria-label="map.panEast" title="Pan east" data-i18n-title="map.panEast">
                  <svg aria-hidden="true"><use href="#icon-chevron-right"/></svg>
                </button>
                <button id="map-pan-south" type="button" class="map-zoom-btn map-pan-btn map-pan-south" aria-label="Pan south" data-i18n-aria-label="map.panSouth" title="Pan south" data-i18n-title="map.panSouth">
                  <svg aria-hidden="true"><use href="#icon-chevron-down"/></svg>
                </button>
              </div>
              <div class="map-zoom-divider"></div>
              <button id="map-zoom-in" type="button" class="map-zoom-btn map-zoom-action" aria-label="Zoom in" data-i18n-aria-label="map.zoomIn" title="Zoom in" data-i18n-title="map.zoomIn">
                <svg aria-hidden="true"><use href="#icon-plus"/></svg>
              </button>
              <button id="map-zoom-out" type="button" class="map-zoom-btn map-zoom-action" aria-label="Zoom out" data-i18n-aria-label="map.zoomOut" title="Zoom out" data-i18n-title="map.zoomOut">
                <svg aria-hidden="true"><use href="#icon-minus"/></svg>
              </button>
              <div class="map-zoom-divider"></div>
              <button id="map-zoom-reset" type="button" class="map-zoom-reset" data-i18n="map.zoomReset">Reset</button>
            </div>

            <div id="map-pin-picker" class="map-pin-picker" role="dialog" aria-modal="false" aria-labelledby="map-pin-picker-title" hidden>
              <div class="map-pin-picker-header">
                <strong id="map-pin-picker-title" class="map-pin-picker-title"></strong>
                <button id="map-pin-picker-close" type="button" class="map-pin-picker-close" aria-label="Close place picker" data-i18n-aria-label="map.pickerCloseAria">
                  <svg aria-hidden="true"><use href="#icon-close"/></svg>
                </button>
              </div>
              <div id="map-pin-picker-list" class="map-pin-picker-list" role="group" aria-label="Choose a place at this location" data-i18n-aria-label="map.pickerAria"></div>
            </div>
          </div>

          <div id="map-detail-card" class="map-detail-card" hidden>
            <div class="map-detail-text" aria-live="polite" aria-atomic="true">
              <div class="map-detail-top">
                <strong id="map-detail-title"></strong>
                <button id="map-detail-close" type="button" class="map-detail-dismiss" aria-label="Dismiss selection" data-i18n-aria-label="map.dismissDetailAria">
                  <svg aria-hidden="true"><use href="#icon-close"/></svg>
                </button>
              </div>
              <p id="map-detail-meta" class="map-detail-meta"></p>
              <p id="map-detail-extra" class="map-detail-extra" hidden></p>
            </div>
            <div id="map-detail-quote-stepper" class="map-detail-quote-stepper" hidden>
              <div class="map-detail-quote-meta">
                <span id="map-detail-quote-tag" class="map-detail-quote-tag"></span>
                <span id="map-detail-quote-counter" class="map-detail-quote-counter"></span>
              </div>
              <div class="map-detail-quote-controls">
                <button id="map-detail-quote-prev" type="button" class="map-quote-btn" aria-label="Previous quote" data-i18n="map.quotePrev" data-i18n-aria-label="map.quotePrevAria">Previous</button>
                <button id="map-detail-quote-next" type="button" class="map-quote-btn" aria-label="Next quote" data-i18n="map.quoteNext" data-i18n-aria-label="map.quoteNextAria">Next</button>
              </div>
            </div>
            <div class="map-detail-actions reflow-row">
              <button id="map-detail-follow" type="button" class="map-follow-btn reflow-btn" aria-pressed="false" data-i18n="follow.action" hidden>Follow</button>
              <button id="map-detail-warp" type="button" class="map-warp-btn reflow-btn" data-i18n="teleport.warpHere" hidden>Warp here</button>
              <button id="map-detail-copy-link" type="button" class="map-copy-link-btn reflow-btn" data-i18n="map.copyLink" hidden>Copy link</button>
              <button id="map-detail-waypoint" type="button" class="map-waypoint-btn reflow-btn" data-i18n="map.setWaypoint">Set Waypoint</button>
            </div>
            <p id="map-detail-copy-status" class="map-detail-copy-status" role="status" aria-live="polite" hidden></p>
          </div>
        </div>

        <div class="map-legend" role="group" aria-label="Map legend" data-i18n-aria-label="map.legendAria">
          <div class="map-legend-items">
            <span class="legend-item">
              <svg class="legend-swatch legend-swatch-route" viewBox="0 0 24 12" aria-hidden="true">
                <rect class="walk-route tier-street" x="1" y="2" width="22" height="8" rx="1.5"/>
              </svg>
              <span data-i18n="map.legendTierStreet">Street (≤2.7m)</span>
            </span>
            <span class="legend-item">
              <svg class="legend-swatch legend-swatch-route" viewBox="0 0 24 12" aria-hidden="true">
                <rect class="walk-route tier-mid" x="1" y="2" width="22" height="8" rx="1.5" data-pattern="map-tier-mid-dots"/>
              </svg>
              <span data-i18n="map.legendTierMid">Mid Terraces (2.7–10m)</span>
            </span>
            <span class="legend-item">
              <svg class="legend-swatch legend-swatch-route" viewBox="0 0 24 12" aria-hidden="true">
                <rect class="walk-route high-route tier-upper" x="1" y="2" width="22" height="8" rx="1.5" data-pattern="map-skyway-hatch"/>
              </svg>
              <span data-i18n="map.legendTierUpper">Upper Terraces (10–20m)</span>
            </span>
            <span class="legend-item">
              <svg class="legend-swatch legend-swatch-route" viewBox="0 0 24 12" aria-hidden="true">
                <rect class="walk-route tier-summit" x="1" y="2" width="22" height="8" rx="1.5" data-pattern="map-tier-summit-cross"/>
              </svg>
              <span data-i18n="map.legendTierSummit">Summit (20–35m)</span>
            </span>
            <span class="legend-item" data-elevation-legend-tier="battlement" hidden>
              <svg class="legend-swatch legend-swatch-route" viewBox="0 0 24 12" aria-hidden="true">
                <rect class="walk-route tier-battlement" x="1" y="2" width="22" height="8" rx="1.5" data-pattern="map-tier-battlement-diag"/>
              </svg>
              <span data-i18n="map.legendTierBattlement">Battlement (35–50m)</span>
            </span>
            <span class="legend-item" data-elevation-legend-tier="spire" hidden>
              <svg class="legend-swatch legend-swatch-route" viewBox="0 0 24 12" aria-hidden="true">
                <rect class="walk-route tier-spire" x="1" y="2" width="22" height="8" rx="1.5" data-pattern="map-tier-spire-diamond"/>
              </svg>
              <span data-i18n="map.legendTierSpire">Spire (&gt;50m)</span>
            </span>
            <span class="legend-item">
              <svg class="legend-swatch legend-swatch-route" viewBox="0 0 24 12" aria-hidden="true">
                <line class="transit-route" x1="1" y1="6" x2="23" y2="6"/>
              </svg>
              <span data-i18n="map.legendTrolley">Trolley</span>
            </span>
            <span class="legend-item">
              <svg class="legend-swatch legend-swatch-route" viewBox="0 0 24 12" aria-hidden="true">
                <line class="cable-route" x1="2" y1="6" x2="22" y2="6"/>
              </svg>
              <span data-i18n="map.legendCableCar">Cable Car</span>
            </span>
            <span class="legend-item">
              <svg class="legend-swatch legend-swatch-pin transit-pin trolley-pin" viewBox="-10 -10 20 20" aria-hidden="true">
                <use class="pin-shape" href="#map-pin-trolley" x="-10" y="-10" width="20" height="20"/>
              </svg>
              <span data-i18n="map.trolleyStation">Trolley Station</span>
            </span>
            <span class="legend-item">
              <svg class="legend-swatch legend-swatch-pin transit-pin cable-pin" viewBox="-10 -10 20 20" aria-hidden="true">
                <use class="pin-shape" href="#map-pin-cable" x="-10" y="-10" width="20" height="20"/>
              </svg>
              <span data-i18n="map.cableCarTerminal">Cable Car Terminal</span>
            </span>
            <span class="legend-item">
              <svg class="legend-swatch legend-swatch-pin landmark-pin" viewBox="-10 -10 20 20" aria-hidden="true">
                <use class="pin-dot" href="#map-pin-landmark-undiscovered" x="-10" y="-10" width="20" height="20"/>
              </svg>
              <span data-i18n="map.legendLandmarkUndiscovered">Undiscovered Landmark</span>
            </span>
            <span class="legend-item">
              <svg class="legend-swatch legend-swatch-pin landmark-pin is-discovered" viewBox="-10 -10 20 20" aria-hidden="true">
                <use class="pin-dot" href="#map-pin-landmark-discovered" x="-10" y="-10" width="20" height="20"/>
              </svg>
              <span data-i18n="map.legendLandmarkDiscovered">Discovered Landmark</span>
            </span>
            <span class="legend-item">
              <svg class="legend-swatch legend-swatch-pin visitor-pin" viewBox="-10 -10 20 20" aria-hidden="true">
                <use class="visitor-dot" href="#map-pin-visitor" x="-10" y="-10" width="20" height="20"/>
              </svg>
              <span data-i18n="map.legendVisitors">Visitors</span>
            </span>
            <span class="legend-item">
              <svg class="legend-swatch legend-swatch-pin npc-pin is-discovered" viewBox="-10 -10 20 20" aria-hidden="true">
                <use class="pin-shape" href="#map-pin-npc" x="-10" y="-10" width="20" height="20"/>
              </svg>
              <span data-i18n="map.legendResidents">Residents</span>
            </span>
            <span class="legend-item">
              <svg class="legend-swatch legend-swatch-pin alebrije-pin is-discovered" viewBox="-10 -10 20 20" aria-hidden="true">
                <use class="pin-shape" href="#map-pin-alebrije" x="-10" y="-10" width="20" height="20"/>
              </svg>
              <span data-i18n="map.legendAlebrijes">Alebrijes</span>
            </span>
          </div>
          <span id="map-legend-hint" class="map-legend-hint" data-i18n="map.legendHint">Drag, arrows, or buttons to pan · Click pin to inspect</span>
        </div>
      </div>

      <aside class="map-sidebar" aria-label="Exploration journal and visitors" data-i18n-aria-label="map.sidebarAria">
        <div class="map-sidebar-tabs" role="tablist" aria-label="District map sidebar" data-i18n-aria-label="map.sidebarTabsAria">
          <button id="map-tab-journal" type="button" class="map-tab-btn is-active" role="tab" aria-selected="true" aria-controls="map-panel-journal" tabindex="0" data-i18n="map.tabJournal">Journal</button>
          <button id="map-tab-visitors" type="button" class="map-tab-btn" role="tab" aria-selected="false" aria-controls="map-panel-visitors" tabindex="-1">Visitors (1)</button>
        </div>

        <div class="map-sidebar-search">
          <div class="search-field">
            <svg class="search-field-icon" viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-search"/></svg>
            <input
              id="map-search"
              type="search"
              class="search-field-input"
              placeholder="Search landmarks, events, residents, alebrijes…"
              data-i18n-placeholder="map.searchPlaceholder"
              aria-label="Search map and sidebar"
              data-i18n-aria-label="map.searchAria"
              autocomplete="off"
              spellcheck="false"
            />
            <button
              id="map-search-clear"
              type="button"
              class="search-field-clear"
              aria-label="Clear search"
              data-i18n-aria-label="map.searchClearAria"
              hidden
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-close"/></svg>
            </button>
          </div>
        </div>

        <div id="map-panel-journal" class="map-sidebar-panel" role="tabpanel" aria-labelledby="map-tab-journal">
          <div class="journal-progress">
            <div class="progress-row">
              <div class="progress-labels">
                <span data-i18n="map.journalLandmarks">Landmarks</span>
                <span id="journal-landmark-count" class="progress-value-gold">0 / 27</span>
              </div>
              <div class="progress-track"><div id="journal-landmark-bar" class="progress-fill-gold"></div></div>
            </div>
            <div class="progress-row">
              <div class="progress-labels">
                <span data-i18n="map.journalEvents">Walking Events</span>
                <span id="journal-event-count" class="progress-value-teal">0 / 82</span>
              </div>
              <div class="progress-track"><div id="journal-event-bar" class="progress-fill-teal"></div></div>
            </div>
            <div id="journal-npc-row" class="progress-row">
              <div class="progress-labels">
                <span class="progress-label-group">
                  <span data-i18n="map.journalResidents">Residents</span>
                  <span id="journal-npc-complete-badge" class="progress-complete-badge" data-i18n="map.journalCompleteBadge" hidden>Complete</span>
                </span>
                <span id="journal-npc-count" class="progress-value-rose">0 / 85</span>
              </div>
              <div class="progress-track"><div id="journal-npc-bar" class="progress-fill-rose"></div></div>
            </div>
            <div id="journal-alebrije-row" class="progress-row">
              <div class="progress-labels">
                <span class="progress-label-group">
                  <span data-i18n="map.journalAlebrijes">Alebrijes</span>
                  <span id="journal-alebrije-complete-badge" class="progress-complete-badge" data-i18n="map.journalCompleteBadge" hidden>Complete</span>
                </span>
                <span id="journal-alebrije-count" class="progress-value-violet">0 / ${alebrijeCount}</span>
              </div>
              <div class="progress-track"><div id="journal-alebrije-bar" class="progress-fill-violet"></div></div>
            </div>
          </div>

          <div class="journal-controls">
            <div class="journal-subtabs" role="group" aria-label="Journal entry type" data-i18n-aria-label="map.journalTypeAria">
              <button id="journal-view-landmarks" type="button" class="journal-subtab is-active" aria-pressed="true">Landmarks (37)</button>
              <button id="journal-view-events" type="button" class="journal-subtab" aria-pressed="false">Events (82)</button>
              <button id="journal-view-npcs" type="button" class="journal-subtab" aria-pressed="false">Residents (85)</button>
              <button id="journal-view-alebrijes" type="button" class="journal-subtab" aria-pressed="false">Alebrijes (${alebrijeCount})</button>
            </div>
            <div class="journal-filter-row reflow-row">
              <select id="journal-district-filter" class="journal-select" aria-label="Filter by district" data-i18n-aria-label="map.journalDistrictFilterAria"></select>
              <label id="journal-performers-toggle" class="journal-toggle journal-performers-toggle" hidden>
                <input id="journal-performers-only" type="checkbox" />
                <span class="journal-toggle-icon" aria-hidden="true">♪</span>
                <span data-i18n="map.journalPerformers">Performers</span>
              </label>
              <label class="journal-toggle">
                <input id="journal-undiscovered-only" type="checkbox" />
                <span data-i18n="map.journalUndiscovered">Undiscovered</span>
              </label>
            </div>
          </div>

          <div id="journal-list" class="sidebar-scroll"></div>
        </div>

        <div id="map-panel-visitors" class="map-sidebar-panel" role="tabpanel" aria-labelledby="map-tab-visitors" hidden>
          <div id="modal-visitors-list" class="sidebar-scroll"></div>
        </div>
      </aside>
    </div>
  </div>
</div>`;
}

export const DISTRICT_MAP_MODAL_HTML = buildDistrictMapModalHtml(alebrijes.length);

export const DISTRICT_MAP_SVG_SYMBOLS_HTML = `<defs>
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

export function mountDistrictMapSymbols(doc = document) {
  const iconLibrary = doc.querySelector?.('.icon-library') ?? null;
  if (!iconLibrary) return false;
  if (iconLibrary.dataset?.mapSymbolsMounted === 'true' || doc.getElementById('map-pin-trolley')) {
    return false;
  }
  const svgWrap =
    typeof doc.createElementNS === 'function'
      ? doc.createElementNS('http://www.w3.org/2000/svg', 'svg')
      : doc.createElement('svg');
  svgWrap.innerHTML = DISTRICT_MAP_SVG_SYMBOLS_HTML;
  while (svgWrap.firstChild) {
    iconLibrary.append(svgWrap.firstChild);
  }
  if (iconLibrary.dataset) {
    iconLibrary.dataset.mapSymbolsMounted = 'true';
  }
  return true;
}

export function mountDistrictMapModal(container, doc = document) {
  mountDistrictMapSymbols(doc);
  return mountTemplateRoot({
    container,
    existingId: 'district-map-modal',
    html: buildDistrictMapModalHtml(alebrijes.length),
    doc,
  });
}
