import { spots as defaultSpots } from '../shared/navigation.js';
import { createModalDialogShell, focusElement } from './focus.js';
import { mountTemplateRoot } from './hud-template-mount.js';
import {
  hasLocaleData as defaultHasLocaleData,
  loadAllLocaleData as defaultLoadAllLocaleData,
  localizeRegion as defaultLocalizeRegion,
  localizeSpot as defaultLocalizeSpot,
} from './i18n-core.js';
import { deriveSavedRoomChips } from './saved-rooms.js';
import { matchesSearchFields, matchesSpotSearch, matchesVisitorSearch } from './search.js';
import { createSearchFieldController } from './search-field.js';

export const QUICK_JUMP_MODAL_HTML = `<div id="quick-jump-modal" class="quick-jump-modal" role="dialog" aria-modal="true" aria-labelledby="quick-jump-title" hidden>
  <div id="quick-jump-backdrop" class="quick-jump-modal-backdrop"></div>
  <div class="quick-jump-modal-shell">
    <header class="quick-jump-modal-header">
      <div class="quick-jump-modal-heading">
        <p class="eyebrow quick-jump-modal-eyebrow" data-i18n="quickJump.eyebrow">COMMAND PALETTE</p>
        <h2 id="quick-jump-title" data-i18n="quickJump.title">Quick Jump</h2>
      </div>
      <div class="quick-jump-modal-actions">
        <span class="quick-jump-shortcut-pill" aria-hidden="true">Cmd/Ctrl+K · Esc</span>
        <button id="quick-jump-close" type="button" class="map-icon-btn" aria-label="Close quick jump" data-i18n-aria-label="quickJump.closeAria">
          <svg aria-hidden="true"><use href="#icon-close"/></svg>
        </button>
      </div>
    </header>

    <div class="quick-jump-search-bar">
      <input
        id="quick-jump-search"
        class="quick-jump-search-input"
        type="search"
        role="combobox"
        aria-haspopup="grid"
        aria-autocomplete="list"
        aria-controls="quick-jump-results"
        aria-expanded="false"
        aria-label="Search landmarks, visitors, and rooms"
        data-i18n-aria-label="quickJump.searchAria"
        data-i18n-placeholder="quickJump.searchPlaceholder"
        placeholder="Jump to a landmark, visitor, or room…"
        autocomplete="off"
        spellcheck="false"
      />
      <button id="quick-jump-search-clear" type="button" class="quick-jump-search-clear" data-i18n="quickJump.clear" hidden>Clear</button>
    </div>

    <div id="quick-jump-results" class="quick-jump-results" role="grid" aria-label="Quick jump results" data-i18n-aria-label="quickJump.resultsAria"></div>
    <p id="quick-jump-empty" class="quick-jump-empty" role="status" hidden></p>

    <footer class="quick-jump-modal-footer">
      <p class="quick-jump-footer-desktop" data-i18n="quickJump.footerHint">Use ↑/↓, Home/End to navigate, Enter to jump, Esc to close.</p>
      <p class="quick-jump-footer-touch" data-i18n="quickJump.footerHintTouch">Tap a result to jump or set a waypoint.</p>
    </footer>
  </div>
</div>`;

export function mountQuickJumpModal(container, doc = document) {
  return mountTemplateRoot({
    container,
    existingId: 'quick-jump-modal',
    html: QUICK_JUMP_MODAL_HTML,
    doc,
  });
}

function createTextNodeEl(doc, tag, className, text) {
  const el = doc.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = text;
  return el;
}

function createHomeIconEl(doc) {
  const wrap = doc.createElement('span');
  wrap.className = 'quick-jump-home-icon';
  wrap.setAttribute?.('aria-hidden', 'true');
  const createSvg = (tag) =>
    typeof doc.createElementNS === 'function'
      ? doc.createElementNS('http://www.w3.org/2000/svg', tag)
      : doc.createElement(tag);
  const svg = createSvg('svg');
  svg.setAttribute?.('viewBox', '0 0 24 24');
  svg.setAttribute?.('aria-hidden', 'true');
  const use = createSvg('use');
  use.setAttribute?.('href', '#icon-home');
  svg.append?.(use);
  wrap.append?.(svg);
  return wrap;
}

export function createQuickJumpModal({
  container,
  doc = document,
  isOpen,
  onClose,
  wireFocusTrap,
  getSpots = () => defaultSpots,
  getVisitors = () => [],
  getSavedRooms = () => [],
  getRooms = () => [],
  getHomeSpotId = () => null,
  isPeerBlocked = () => false,
  isOnline = () => true,
  isQuietMode = () => false,
  localizeSpot = defaultLocalizeSpot,
  localizeRegion = defaultLocalizeRegion,
  hasLocaleData = defaultHasLocaleData,
  loadAllLocaleData = defaultLoadAllLocaleData,
  onWarpSpot = null,
  onSetSpotWaypoint = null,
  onSetHomeSpot = null,
  onWarpVisitor = null,
  onToggleFollowVisitor = null,
  onSelectRoom = null,
  announcer = null,
  t = (key) => key,
  searchDebounceMs,
  setTimer,
  clearTimer,
}) {
  const modal = mountQuickJumpModal(container, doc);
  const backdrop = doc.getElementById('quick-jump-backdrop');
  const closeBtn = doc.getElementById('quick-jump-close');
  const searchInput = doc.getElementById('quick-jump-search');
  const clearBtn = doc.getElementById('quick-jump-search-clear');
  const resultsEl = doc.getElementById('quick-jump-results');
  const emptyEl = doc.getElementById('quick-jump-empty');

  let query = '';
  let items = [];
  let rowElements = [];
  let rowEntries = [];
  let activeIndex = -1;
  let localeLoadPromise = null;

  function isModalOpen() {
    return typeof isOpen === 'function' ? Boolean(isOpen()) : Boolean(modal && !modal.hidden);
  }

  function ensureAllLocaleData() {
    if (hasLocaleData?.('all')) return;
    if (localeLoadPromise) return;
    if (typeof loadAllLocaleData !== 'function') return;
    let pending;
    try {
      pending = Promise.resolve(loadAllLocaleData());
    } catch {
      return;
    }
    localeLoadPromise = pending
      .then(() => {
        localeLoadPromise = null;
        if (isModalOpen()) {
          render({ preserveActiveKey: true });
        }
      })
      .catch(() => {
        localeLoadPromise = null;
      });
  }

  function resolveSpotTitle(spot) {
    return localizeSpot?.(spot)?.name || spot?.name || spot?.id || '';
  }

  function resolveDistrictLabel(rawDistrict) {
    if (!rawDistrict) return '';
    return localizeRegion?.(rawDistrict)?.location || rawDistrict;
  }

  function buildRoomItem(room, { saved = false } = {}) {
    const roomName = room.name || room.id;
    const isCurrent = Boolean(room.isCurrent);
    const players = Number.isFinite(room.players) ? room.players : 0;
    const capacity = Number.isFinite(room.capacity) ? room.capacity : null;
    const isFull = capacity !== null && players >= capacity;
    const occupancyText =
      capacity !== null
        ? t('quickJump.roomOccupancy', { players, capacity })
        : t('quickJump.roomOccupancyOpen', { players });
    const subtitle = room.topic ? `${occupancyText} · ${room.topic}` : occupancyText;
    const badges = [];
    if (saved) {
      if (room.isFavorite) {
        badges.push({ text: t('quickJump.roomStarred'), muted: false });
      } else {
        badges.push({ text: t('quickJump.roomRecent'), muted: true });
      }
    }
    if (isCurrent) badges.push({ text: t('quickJump.roomCurrent'), muted: false });
    if (saved && room.isIdle && !isCurrent) {
      badges.push({ text: t('quickJump.roomIdle'), muted: true });
    }
    if (room.locked) badges.push({ text: t('quickJump.roomLocked'), muted: true });
    if (room.hasPasscode) badges.push({ text: t('quickJump.roomPasscode'), muted: true });
    if (isFull) badges.push({ text: t('quickJump.roomFull'), muted: true });

    return {
      key: `room:${room.id}`,
      kind: 'room',
      title: roomName,
      subtitle,
      badges,
      primaryLabel: isCurrent ? t('quickJump.roomCurrent') : t('quickJump.actionSwitchRoom'),
      primaryDisabled: isCurrent,
      primaryDisabledTitle: '',
      onPrimary: () => {
        if (isCurrent) return;
        onSelectRoom?.(room);
      },
      secondary: null,
    };
  }

  function buildSections() {
    const online = Boolean(isOnline?.());
    const quiet = Boolean(isQuietMode?.());
    const sections = [];

    const candidateSpots = getSpots?.();
    const rawSpots = Array.isArray(candidateSpots) ? candidateSpots : [];
    const rawHomeSpotId = typeof getHomeSpotId === 'function' ? getHomeSpotId() : null;
    const homeSpot =
      typeof rawHomeSpotId === 'string' && rawHomeSpotId
        ? (rawSpots.find((spot) => spot?.id === rawHomeSpotId) ?? null)
        : null;

    if (homeSpot && matchesSpotSearch(homeSpot, query)) {
      const homeTitle = resolveSpotTitle(homeSpot);
      const warpDisabled = !online;
      sections.push({
        id: 'home-landmark',
        label: t('quickJump.sectionHomeLandmark'),
        items: [
          {
            key: `home-spot:${homeSpot.id}`,
            kind: 'home-landmark',
            icon: 'home',
            title: homeTitle,
            subtitle: t('quickJump.homeSpawnHint'),
            badges: [],
            primaryLabel: t('quickJump.actionGoHome'),
            primaryVariant: 'accent',
            primaryDisabled: warpDisabled,
            primaryDisabledTitle: warpDisabled ? t('quickJump.offlineUnavailable') : '',
            onPrimary: () => {
              if (warpDisabled) return;
              onWarpSpot?.(homeSpot, { title: homeTitle });
            },
            secondary: onSetHomeSpot
              ? {
                  label: t('quickJump.actionClearHome'),
                  ariaLabel: t('quickJump.clearHomeAria', { name: homeTitle }),
                  variant: 'quiet',
                  actionKind: 'clear-home',
                  active: false,
                  disabled: false,
                  title: '',
                  onClick: () => {
                    onSetHomeSpot(null);
                    render({ preserveActiveKey: false, restoreFocus: true });
                  },
                }
              : null,
            secondaryActions: onSetHomeSpot
              ? [
                  {
                    label: t('quickJump.actionClearHome'),
                    ariaLabel: t('quickJump.clearHomeAria', { name: homeTitle }),
                    variant: 'quiet',
                    actionKind: 'clear-home',
                    active: false,
                    disabled: false,
                    title: '',
                    onClick: () => {
                      onSetHomeSpot(null);
                      render({ preserveActiveKey: false, restoreFocus: true });
                    },
                  },
                ]
              : [],
          },
        ],
      });
    }

    const rawSavedRooms = Array.isArray(getSavedRooms?.()) ? getSavedRooms() : [];
    const savedRoomIds = new Set();
    for (const room of rawSavedRooms) {
      if (room?.id) savedRoomIds.add(room.id);
    }
    const savedRoomItems = rawSavedRooms
      .filter((room) => {
        if (!room?.id) return false;
        const roomName = room.name || room.id;
        return matchesSearchFields(query, [room.id, roomName, room.topic]);
      })
      .map((room) => buildRoomItem(room, { saved: true }));
    if (savedRoomItems.length > 0) {
      sections.push({
        id: 'saved-rooms',
        label: t('quickJump.sectionSavedRooms'),
        items: savedRoomItems,
      });
    }

    const spotItems = rawSpots
      .filter((spot) => spot && matchesSpotSearch(spot, query))
      .map((spot) => {
        const title = resolveSpotTitle(spot);
        const districtLabel = resolveDistrictLabel(spot.district);
        const warpDisabled = !online;
        const isHome = Boolean(homeSpot && spot.id === homeSpot.id);
        const badges = isHome ? [{ text: t('quickJump.homeBadge'), muted: false }] : [];
        const secondaryActions = [];
        if (onSetSpotWaypoint) {
          secondaryActions.push({
            label: t('quickJump.actionWaypoint'),
            ariaLabel: t('quickJump.waypointAria', { name: title }),
            variant: 'secondary',
            active: false,
            disabled: false,
            title: '',
            onClick: () => {
              onSetSpotWaypoint(spot, { title });
            },
          });
        }
        if (onSetHomeSpot && !isHome) {
          secondaryActions.push({
            label: t('quickJump.actionSetHome'),
            ariaLabel: t('quickJump.setHomeAria', { name: title }),
            variant: 'quiet',
            actionKind: 'set-home',
            active: false,
            disabled: false,
            title: '',
            onClick: () => {
              onSetHomeSpot(spot.id, { title });
              render({ preserveActiveKey: true, restoreFocus: true });
            },
          });
        }
        return {
          key: `spot:${spot.id}`,
          kind: 'spot',
          title,
          subtitle: districtLabel,
          badges,
          primaryLabel: t('quickJump.actionWarp'),
          primaryDisabled: warpDisabled,
          primaryDisabledTitle: warpDisabled ? t('quickJump.offlineUnavailable') : '',
          onPrimary: () => {
            if (warpDisabled) return;
            onWarpSpot?.(spot, { title });
          },
          secondary: secondaryActions[0] ?? null,
          secondaryActions,
        };
      });
    if (spotItems.length > 0) {
      sections.push({
        id: 'landmarks',
        label: t('quickJump.sectionLandmarks'),
        items: spotItems,
      });
    }

    const rawVisitors = Array.isArray(getVisitors?.()) ? getVisitors() : [];
    const visitorItems = rawVisitors
      .filter((visitor) => {
        if (!visitor?.id) return false;
        if (isPeerBlocked?.(visitor.id)) return false;
        return matchesVisitorSearch(visitor, query);
      })
      .map((visitor) => {
        const name = visitor.name || visitor.id;
        const districtLabel = resolveDistrictLabel(visitor.district);
        const availability = visitor.availability ?? {};
        const visitorQuiet = Boolean(visitor.quietMode || availability.quiet);
        const unavailableReason = availability.unavailableReason ?? (visitorQuiet ? 'quiet' : null);
        const canJumpByStatus = availability.canJump !== false && !visitorQuiet;
        const canJump = online && !quiet && canJumpByStatus;
        let jumpUnavailableTitle = '';
        if (!online) {
          jumpUnavailableTitle = t('quickJump.offlineUnavailable');
        } else if (quiet || unavailableReason === 'quiet') {
          jumpUnavailableTitle = t('quiet.unavailableTitle');
        } else if (unavailableReason === 'busy') {
          jumpUnavailableTitle = t('presence.busyUnavailableTitle');
        }

        const following = Boolean(visitor.following);
        const canFollow = availability.canFollow !== false && !visitorQuiet;
        const followDisabled = !canFollow && !following;
        const followUnavailableTitle =
          unavailableReason === 'busy'
            ? t('presence.busyUnavailableTitle')
            : t('quiet.unavailableTitle');

        const badges = [];
        if (following) {
          badges.push({ text: t('follow.active'), muted: false });
        }
        if (visitorQuiet) {
          badges.push({ text: t('hud.quietBadge'), muted: true });
        } else if (unavailableReason === 'busy') {
          badges.push({ text: t('presence.busy'), muted: true });
        }

        return {
          key: `visitor:${visitor.id}`,
          kind: 'visitor',
          title: name,
          subtitle: districtLabel,
          badges,
          primaryLabel: t('teleport.jumpTo'),
          primaryDisabled: !canJump,
          primaryDisabledTitle: jumpUnavailableTitle,
          onPrimary: () => {
            if (!canJump) return;
            onWarpVisitor?.(visitor);
          },
          secondary: onToggleFollowVisitor
            ? {
                label: following ? t('follow.active') : t('follow.action'),
                ariaLabel: following
                  ? t('follow.activeAria', { name })
                  : canFollow
                    ? t('follow.actionAria', { name })
                    : t(
                        unavailableReason === 'busy'
                          ? 'follow.actionBusyAria'
                          : 'follow.actionQuietAria',
                        { name },
                      ),
                active: following,
                disabled: followDisabled,
                title: followDisabled ? followUnavailableTitle : '',
                onClick: () => {
                  if (followDisabled) return;
                  onToggleFollowVisitor(visitor);
                },
              }
            : null,
        };
      });
    if (visitorItems.length > 0) {
      sections.push({
        id: 'visitors',
        label: t('quickJump.sectionVisitors'),
        items: visitorItems,
      });
    }

    const rawRooms = Array.isArray(getRooms?.()) ? getRooms() : [];
    const roomItems = rawRooms
      .filter((room) => {
        if (!room?.id || savedRoomIds.has(room.id)) return false;
        const roomName = room.name || room.id;
        return matchesSearchFields(query, [room.id, roomName, room.topic]);
      })
      .map((room) => buildRoomItem(room, { saved: false }));
    if (roomItems.length > 0) {
      sections.push({
        id: 'rooms',
        label: t('quickJump.sectionRooms'),
        items: roomItems,
      });
    }

    return sections;
  }

  function getFocusedRowButtonSlot() {
    const activeEl = doc?.activeElement ?? null;
    if (!activeEl) return null;
    for (const entry of rowEntries) {
      if (entry.primaryBtn === activeEl) return { kind: 'primary' };
      const actionIndex = entry.actionButtons.indexOf(activeEl);
      if (actionIndex >= 0) return { kind: 'action', index: actionIndex };
    }
    return null;
  }

  function syncActiveSelection({ scroll = false, moveFocus = false } = {}) {
    const focusedSlot = moveFocus ? getFocusedRowButtonSlot() : null;
    for (let i = 0; i < rowElements.length; i += 1) {
      const row = rowElements[i];
      const entry = rowEntries[i];
      const active = i === activeIndex;
      row.classList?.toggle('is-active', active);
      row.setAttribute?.('aria-selected', active ? 'true' : 'false');
      if (entry?.primaryBtn) {
        entry.primaryBtn.setAttribute?.(
          'tabindex',
          active && !entry.primaryBtn.disabled ? '0' : '-1',
        );
      }
      for (const actionBtn of entry?.actionButtons ?? []) {
        actionBtn.setAttribute?.('tabindex', active && !actionBtn.disabled ? '0' : '-1');
      }
    }
    if (searchInput) {
      const activeRow = activeIndex >= 0 ? rowElements[activeIndex] : null;
      if (activeRow?.id) {
        searchInput.setAttribute?.('aria-activedescendant', activeRow.id);
      } else {
        searchInput.removeAttribute?.('aria-activedescendant');
      }
    }
    if (scroll && activeIndex >= 0) {
      rowElements[activeIndex]?.scrollIntoView?.({ block: 'nearest' });
    }
    if (focusedSlot) {
      const activeEntry = activeIndex >= 0 ? rowEntries[activeIndex] : null;
      const actionBtns = activeEntry?.actionButtons ?? [];
      const candidates =
        focusedSlot.kind === 'action'
          ? [
              actionBtns[focusedSlot.index],
              actionBtns[actionBtns.length - 1],
              activeEntry?.primaryBtn,
              searchInput,
            ]
          : [activeEntry?.primaryBtn, ...actionBtns, searchInput];
      for (const candidate of candidates) {
        if (focusElement(candidate, { doc })) break;
      }
    }
  }

  function render({ preserveActiveKey = false, restoreFocus = false } = {}) {
    const previousKey =
      preserveActiveKey && activeIndex >= 0 && items[activeIndex] ? items[activeIndex].key : null;
    const activeEl = doc?.activeElement ?? null;
    const hadFocusInResults = Boolean(
      getFocusedRowButtonSlot() || (activeEl && resultsEl?.contains?.(activeEl)),
    );
    const shouldRestoreFocus = Boolean(restoreFocus || hadFocusInResults);
    const sections = buildSections();
    items = [];
    rowElements = [];
    rowEntries = [];

    if (clearBtn) {
      clearBtn.hidden = query.trim().length === 0;
    }

    if (!resultsEl) return items;
    resultsEl.replaceChildren?.();

    if (sections.length === 0) {
      activeIndex = -1;
      resultsEl.hidden = true;
      if (emptyEl) {
        emptyEl.textContent = query.trim() ? t('quickJump.emptySearch') : t('quickJump.empty');
        emptyEl.hidden = false;
      }
      searchInput?.setAttribute?.('aria-expanded', 'false');
      syncActiveSelection();
      if (shouldRestoreFocus) {
        focusElement(searchInput, { doc });
      }
      return items;
    }

    resultsEl.hidden = false;
    if (emptyEl) {
      emptyEl.hidden = true;
      emptyEl.textContent = '';
    }
    searchInput?.setAttribute?.('aria-expanded', 'true');

    let flatIndex = 0;
    for (const section of sections) {
      const groupEl = doc.createElement('div');
      groupEl.className = 'quick-jump-group';
      groupEl.setAttribute?.('role', 'rowgroup');
      const headingId = `quick-jump-group-${section.id}`;
      groupEl.setAttribute?.('aria-labelledby', headingId);

      const headerRowEl = doc.createElement('div');
      headerRowEl.className = 'quick-jump-group-header';
      headerRowEl.setAttribute?.('role', 'row');

      const headingEl = createTextNodeEl(doc, 'div', 'quick-jump-group-title', section.label);
      headingEl.id = headingId;
      headingEl.setAttribute?.('role', 'rowheader');
      headingEl.setAttribute?.('aria-colspan', '2');
      headerRowEl.append(headingEl);
      groupEl.append(headerRowEl);

      for (const item of section.items) {
        const index = flatIndex;
        flatIndex += 1;
        items.push(item);

        const actions = Array.isArray(item.secondaryActions)
          ? item.secondaryActions
          : item.secondary
            ? [item.secondary]
            : [];
        const hasSecondary = actions.length > 0;

        const rowEl = doc.createElement('div');
        rowEl.id = `quick-jump-opt-${index}`;
        rowEl.className = hasSecondary ? 'quick-jump-row has-secondary' : 'quick-jump-row';
        rowEl.setAttribute?.('role', 'row');
        rowEl.setAttribute?.('aria-selected', 'false');
        rowEl.dataset.quickJumpKey = item.key;
        rowEl.dataset.quickJumpKind = item.kind;

        const primaryCell = doc.createElement('div');
        primaryCell.className = 'quick-jump-cell quick-jump-cell-primary quick-jump-item-body';
        primaryCell.setAttribute?.('role', 'gridcell');
        if (!hasSecondary) {
          primaryCell.setAttribute?.('aria-colspan', '2');
        }

        const textCol = doc.createElement('div');
        textCol.className = 'quick-jump-item-text';

        const titleRow = doc.createElement('div');
        titleRow.className = 'quick-jump-item-title-row';
        titleRow.append(createTextNodeEl(doc, 'span', 'quick-jump-item-title', item.title));
        if (item.badges.length > 0) {
          const badgesEl = doc.createElement('span');
          badgesEl.className = 'quick-jump-item-badges';
          for (const badge of item.badges) {
            badgesEl.append(
              createTextNodeEl(
                doc,
                'span',
                badge.muted ? 'quick-jump-badge quick-jump-badge-muted' : 'quick-jump-badge',
                badge.text,
              ),
            );
          }
          titleRow.append(badgesEl);
        }
        textCol.append(titleRow);

        if (item.subtitle) {
          textCol.append(createTextNodeEl(doc, 'span', 'quick-jump-item-meta', item.subtitle));
        }

        const primaryBtn = doc.createElement('button');
        primaryBtn.type = 'button';
        primaryBtn.className = 'quick-jump-primary-btn';
        primaryBtn.disabled = Boolean(item.primaryDisabled);
        primaryBtn.setAttribute?.('tabindex', '-1');
        if (item.primaryDisabledTitle) {
          primaryBtn.title = item.primaryDisabledTitle;
        }
        const primaryLead =
          item.icon === 'home'
            ? (() => {
                const leadEl = doc.createElement('span');
                leadEl.className = 'quick-jump-item-lead';
                leadEl.append(createHomeIconEl(doc), textCol);
                return leadEl;
              })()
            : textCol;
        const primaryHintClass =
          item.primaryVariant === 'accent'
            ? 'quick-jump-primary-hint quick-jump-primary-hint-accent'
            : 'quick-jump-primary-hint';
        primaryBtn.append(
          primaryLead,
          createTextNodeEl(doc, 'span', primaryHintClass, item.primaryLabel),
        );
        if (item.primaryDisabled && item.primaryDisabledTitle) {
          primaryBtn.append(
            createTextNodeEl(doc, 'span', 'sr-only', `, ${item.primaryDisabledTitle}`),
          );
        }

        primaryBtn.addEventListener?.('focus', () => {
          if (activeIndex !== index) {
            activeIndex = index;
            syncActiveSelection();
          }
        });

        primaryBtn.addEventListener?.('click', (event) => {
          event?.stopPropagation?.();
          activeIndex = index;
          syncActiveSelection();
          if (!item.primaryDisabled) {
            item.onPrimary?.();
          }
        });

        primaryCell.append(primaryBtn);
        rowEl.append(primaryCell);

        const actionButtons = [];
        if (hasSecondary) {
          const secondaryCell = doc.createElement('div');
          secondaryCell.className =
            'quick-jump-cell quick-jump-cell-secondary quick-jump-row-actions';
          secondaryCell.setAttribute?.('role', 'gridcell');

          for (const action of actions) {
            const btnClass =
              action.variant === 'quiet'
                ? 'quick-jump-quiet-btn'
                : action.active
                  ? 'quick-jump-secondary-btn is-active'
                  : 'quick-jump-secondary-btn';
            const actionBtn = createTextNodeEl(doc, 'button', btnClass, action.label);
            actionBtn.type = 'button';
            actionBtn.disabled = Boolean(action.disabled);
            actionBtn.setAttribute?.('tabindex', '-1');
            actionBtn.dataset.quickJumpSecondary = '1';
            if (action.actionKind) {
              actionBtn.dataset.quickJumpAction = action.actionKind;
            }
            if (action.ariaLabel) {
              actionBtn.setAttribute?.('aria-label', action.ariaLabel);
            }
            if (action.title) {
              actionBtn.title = action.title;
            }
            actionBtn.addEventListener?.('focus', () => {
              if (activeIndex !== index) {
                activeIndex = index;
                syncActiveSelection();
              }
            });
            actionBtn.addEventListener?.('click', (event) => {
              event?.stopPropagation?.();
              activeIndex = index;
              syncActiveSelection();
              if (!action.disabled) {
                action.onClick?.();
              }
            });
            actionButtons.push(actionBtn);
            secondaryCell.append(actionBtn);
          }

          rowEl.append(secondaryCell);
        }

        rowEl.addEventListener?.('click', () => {
          activeIndex = index;
          syncActiveSelection();
          if (!item.primaryDisabled) {
            item.onPrimary?.();
          }
        });

        rowEl.addEventListener?.('pointerenter', () => {
          if (activeIndex !== index) {
            activeIndex = index;
            syncActiveSelection();
          }
        });

        rowElements.push(rowEl);
        rowEntries.push({
          row: rowEl,
          primaryBtn,
          secondaryBtn: actionButtons[0] ?? null,
          actionButtons,
        });
        groupEl.append(rowEl);
      }

      resultsEl.append(groupEl);
    }

    if (previousKey) {
      const preservedIndex = items.findIndex((item) => item.key === previousKey);
      activeIndex = Math.max(preservedIndex, 0);
    } else {
      activeIndex = items.length > 0 ? 0 : -1;
    }
    syncActiveSelection();
    if (shouldRestoreFocus) {
      const activeEntry = activeIndex >= 0 ? rowEntries[activeIndex] : null;
      const candidates = [
        activeEntry?.primaryBtn,
        ...(activeEntry?.actionButtons ?? []),
        searchInput,
      ];
      for (const candidate of candidates) {
        if (focusElement(candidate, { doc })) break;
      }
    }
    return items;
  }

  function moveActiveIndex(nextIndex) {
    if (items.length === 0) {
      activeIndex = -1;
      syncActiveSelection();
      return -1;
    }
    activeIndex = ((nextIndex % items.length) + items.length) % items.length;
    syncActiveSelection({ scroll: true, moveFocus: true });
    return activeIndex;
  }

  function handleKeyDown(event) {
    if (!event) return;
    if (!isModalOpen()) return;

    if (event.key === 'Escape') {
      event.preventDefault?.();
      event.stopPropagation?.();
      onClose?.('keyboard');
      return;
    }

    if (event.altKey || event.ctrlKey || event.metaKey) return;

    if (event.key === 'ArrowDown') {
      if (items.length === 0) return;
      event.preventDefault?.();
      moveActiveIndex(activeIndex < 0 ? 0 : activeIndex + 1);
      return;
    }

    if (event.key === 'ArrowUp') {
      if (items.length === 0) return;
      event.preventDefault?.();
      moveActiveIndex(activeIndex < 0 ? items.length - 1 : activeIndex - 1);
      return;
    }

    if (event.key === 'Home') {
      if (items.length === 0) return;
      event.preventDefault?.();
      moveActiveIndex(0);
      return;
    }

    if (event.key === 'End') {
      if (items.length === 0) return;
      event.preventDefault?.();
      moveActiveIndex(items.length - 1);
      return;
    }

    if (event.key === 'Enter') {
      const targetTag = event.target?.tagName?.toUpperCase?.();
      if (targetTag === 'BUTTON') return;
      if (event.target?.dataset?.quickJumpSecondary === '1') return;
      if (event.target === closeBtn || event.target === clearBtn) return;
      if (activeIndex < 0 || !items[activeIndex]) return;
      event.preventDefault?.();
      const activeItem = items[activeIndex];
      if (!activeItem.primaryDisabled) {
        activeItem.onPrimary?.();
      } else if (activeItem.primaryDisabledTitle) {
        announcer?.announcePolite?.(activeItem.primaryDisabledTitle);
      }
    }
  }

  const shell = createModalDialogShell({
    modal,
    backdrop,
    closeBtn,
    initialFocusEl: searchInput ?? closeBtn,
    isOpen,
    onClose,
    wireFocusTrap,
  });

  modal?.addEventListener?.('keydown', handleKeyDown);

  const searchControllerOptions = {
    input: searchInput,
    clearBtn,
    announcer,
    dedupeKey: 'quick-jump-search',
    onFocus: () => {
      ensureAllLocaleData();
    },
    onQueryChange: (nextValue) => {
      query = nextValue;
      ensureAllLocaleData();
      const nextItems = render({ preserveActiveKey: false });
      return { count: nextItems.length };
    },
    formatStatus: ({ count, cleared }) => {
      if (cleared) {
        if (count === 0) return t('quickJump.empty');
        return count === 1
          ? t('quickJump.searchClearedSingular')
          : t('quickJump.searchClearedPlural', { count });
      }
      if (count === 0) return t('quickJump.emptySearch');
      return count === 1
        ? t('quickJump.searchResultsSingular')
        : t('quickJump.searchResultsPlural', { count });
    },
  };
  if (searchDebounceMs !== undefined) searchControllerOptions.debounceMs = searchDebounceMs;
  if (setTimer !== undefined) searchControllerOptions.setTimer = setTimer;
  if (clearTimer !== undefined) searchControllerOptions.clearTimer = clearTimer;

  const searchController = createSearchFieldController(searchControllerOptions);

  return {
    modal,
    getQuery: () => query,
    getActiveIndex: () => activeIndex,
    getItems: () => items,
    setQuery(nextQuery) {
      searchController.setQuery(String(nextQuery ?? ''), {
        source: 'programmatic',
        announce: false,
      });
      return items;
    },
    refresh() {
      return render({ preserveActiveKey: true });
    },
    open({ query: initialQuery = '' } = {}) {
      searchController.setQuery(String(initialQuery ?? ''), {
        source: 'programmatic',
        announce: false,
      });
      shell.open();
      searchInput?.select?.();
    },
    close() {
      searchController.cancel();
      if (searchInput) {
        searchInput.setAttribute?.('aria-expanded', 'false');
      }
      shell.close();
    },
  };
}

export function createHudQuickJumpModal({
  container,
  doc = document,
  isOpen,
  onClose,
  wireFocusTrap,
  announcer = null,
  t = (key) => key,
  spots,
  getSpots,
  others,
  blockedPeers,
  getWayfinding,
  getRoomSummary,
  getActiveRoomId,
  getSavedRooms = null,
  getLocalOccupancy = null,
  getRoomSettings = null,
  getHomeSpotId = () => null,
  onSetHomeSpot = null,
  formatRoomName,
  districtOf,
  projectVisitorAvailability,
  isOnline,
  isQuietMode,
  localizeSpot = defaultLocalizeSpot,
  localizeRegion = defaultLocalizeRegion,
  closeQuickJump,
  requestTeleport,
  ensureDistrictMap,
  toggleFollowVisitor,
  ensureHudRoomSwitcher,
  openRoomSwitcherRooms,
}) {
  let cachedSpotsRef = null;
  let cachedEnrichedSpots = [];
  function getEnrichedSpots() {
    const sourceSpots =
      typeof getSpots === 'function' ? getSpots() : spots === undefined ? defaultSpots : spots;
    if (!Array.isArray(sourceSpots)) return [];
    if (sourceSpots === cachedSpotsRef) return cachedEnrichedSpots;
    cachedSpotsRef = sourceSpots;
    cachedEnrichedSpots =
      typeof districtOf === 'function'
        ? sourceSpots.map((spot) =>
            spot && !spot.district
              ? { ...spot, district: districtOf(spot.x, spot.north, spot.floor) }
              : spot,
          )
        : sourceSpots;
    return cachedEnrichedSpots;
  }

  return createQuickJumpModal({
    container,
    doc,
    isOpen,
    onClose,
    wireFocusTrap,
    announcer,
    t,
    getSpots: getEnrichedSpots,
    getVisitors: () => {
      const list = [];
      for (const peer of others?.values?.() ?? []) {
        if (!peer || blockedPeers?.has?.(peer.id)) continue;
        list.push({
          ...peer,
          district: districtOf(peer.x, peer.north, peer.floor),
          availability: projectVisitorAvailability(peer, { blockedPeers }),
          following: Boolean(getWayfinding?.()?.isFollowing?.(peer.id)),
        });
      }
      return list;
    },
    getSavedRooms: () => {
      const saved = typeof getSavedRooms === 'function' ? getSavedRooms() : null;
      const favoriteRooms = Array.isArray(saved?.favoriteRooms) ? saved.favoriteRooms : [];
      const recentRooms = Array.isArray(saved?.recentRooms) ? saved.recentRooms : [];
      if (favoriteRooms.length === 0 && recentRooms.length === 0) return [];
      const activeRoomId = getActiveRoomId();
      const { favoriteChips, recentChips } = deriveSavedRoomChips({
        roomSummary: getRoomSummary(),
        favoriteRooms,
        recentRooms,
        activeRoomId,
        localOccupancy: typeof getLocalOccupancy === 'function' ? getLocalOccupancy() : null,
        roomSettings: typeof getRoomSettings === 'function' ? getRoomSettings() : null,
      });
      return [...favoriteChips, ...recentChips].map((room) => ({
        ...room,
        name: formatRoomName(room.id),
        isCurrent: room.id === activeRoomId,
      }));
    },
    getRooms: () => {
      const activeRoomId = getActiveRoomId();
      const rooms = getRoomSummary()?.rooms;
      if (!Array.isArray(rooms)) return [];
      return rooms.map((room) => ({
        ...room,
        name: formatRoomName(room.id),
        isCurrent: room.id === activeRoomId,
      }));
    },
    getHomeSpotId,
    isPeerBlocked: (id) => Boolean(blockedPeers?.has?.(id)),
    isOnline,
    isQuietMode,
    localizeSpot,
    localizeRegion,
    onWarpSpot: (spot) => {
      if (!spot?.id) return;
      closeQuickJump();
      requestTeleport({ targetType: 'spot', spotId: spot.id });
    },
    onSetHomeSpot,
    onSetSpotWaypoint: (spot, { title } = {}) => {
      if (!spot?.id) return;
      closeQuickJump();
      void ensureDistrictMap().then((map) => {
        map?.setWaypoint({
          kind: 'spot',
          id: spot.id,
          title: title || localizeSpot(spot).name || spot.name,
          x: spot.x,
          north: spot.north,
          floor: spot.floor,
        });
      });
    },
    onWarpVisitor: (visitor) => {
      if (!visitor?.id || blockedPeers?.has?.(visitor.id)) return;
      if (!isOnline() || isQuietMode()) return;
      const live = others?.get?.(visitor.id);
      if (!live || !projectVisitorAvailability(live, { blockedPeers }).canJump) return;
      closeQuickJump();
      requestTeleport({ targetType: 'player', playerId: visitor.id });
    },
    onToggleFollowVisitor: (visitor) => {
      if (!visitor?.id || blockedPeers?.has?.(visitor.id)) return;
      closeQuickJump();
      toggleFollowVisitor(visitor.id);
    },
    onSelectRoom: (room) => {
      if (!room?.id) return;
      closeQuickJump();
      if (room.id === getActiveRoomId()) return;
      const isFull =
        Number.isFinite(room.players) &&
        Number.isFinite(room.capacity) &&
        room.players >= room.capacity;
      if (room.locked || room.hasPasscode || isFull) {
        openRoomSwitcherRooms(room.id);
        return;
      }
      void ensureHudRoomSwitcher().then((ctrl) => {
        if (!ctrl) return;
        if (!ctrl.switchRoom(room.id)) {
          openRoomSwitcherRooms(room.id);
        }
      });
    },
  });
}
