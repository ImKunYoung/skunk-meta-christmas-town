import {
  formatCustomStatus,
  formatStatusRemaining,
  projectVisitorAvailability,
  resolveEffectivePresence,
} from '../shared/presence.js';
import { normalizeVisitorProfile } from '../shared/profile.js';
import { syncToggleButton } from './audio-check-ui.js';
import {
  preserveFocusAcrossUpdate,
  restoreFocusBeforeHide,
  setElementDisabled,
  setElementHidden,
} from './focus.js';
import { t as defaultTranslate } from './i18n-core.js';
import { syncHostBadge, syncPresenceBadge, syncRoleBadge } from './presence.js';
import { syncRosterRowRange, syncRosterRowVoiceState } from './roster-perf.js';

export { syncHostBadge, syncRoleBadge };

export function syncRosterRowActionControls(
  row,
  {
    blocked = false,
    canLocate = false,
    canFollow = false,
    canInviteFollow = false,
    followInviteCooldownMs = 0,
    followingPeer = false,
    canJump = false,
    canMessage = false,
    canRing = false,
    volumeResetDisabled = false,
  } = {},
  { focusWorld = null, doc = null } = {},
) {
  if (!row) return;
  const rowDoc =
    doc ??
    row.item?.ownerDocument ??
    row.socialActionsRow?.ownerDocument ??
    row.volumeRow?.ownerDocument ??
    (typeof document !== 'undefined' ? document : null);

  const socialActionsHidden = Boolean(blocked);
  const muteHidden = Boolean(blocked);
  const locateHidden = !canLocate;
  const followHidden = !canLocate;
  const followDisabled = !canFollow && !followingPeer;
  const inviteFollowHidden = Boolean(blocked);
  const inviteFollowDisabled = !canInviteFollow || followInviteCooldownMs > 0;
  const jumpHidden = Boolean(blocked);
  const jumpDisabled = !canJump;
  const messageHidden = Boolean(blocked);
  const messageDisabled = !canMessage;
  const ringHidden = Boolean(blocked);
  const ringDisabled = !canRing;
  const volumeRowHidden = Boolean(blocked);
  const resetDisabled = Boolean(volumeResetDisabled);

  // Enable or reveal controls first so they are focusable candidates before hiding/disabling siblings.
  if (row.socialActionsRow && !socialActionsHidden) {
    setElementHidden(row.socialActionsRow, false, { doc: rowDoc });
  }
  if (row.muteButton && !muteHidden) {
    setElementHidden(row.muteButton, false, { doc: rowDoc });
  }
  if (row.locateBtn && !locateHidden) {
    setElementHidden(row.locateBtn, false, { doc: rowDoc });
  }
  if (row.followBtn) {
    if (!followHidden) setElementHidden(row.followBtn, false, { doc: rowDoc });
    if (!followDisabled) setElementDisabled(row.followBtn, false, { doc: rowDoc });
  }
  if (row.inviteFollowBtn) {
    if (!inviteFollowHidden) setElementHidden(row.inviteFollowBtn, false, { doc: rowDoc });
    if (!inviteFollowDisabled) setElementDisabled(row.inviteFollowBtn, false, { doc: rowDoc });
  }
  if (row.jumpBtn) {
    if (!jumpHidden) setElementHidden(row.jumpBtn, false, { doc: rowDoc });
    if (!jumpDisabled) setElementDisabled(row.jumpBtn, false, { doc: rowDoc });
  }
  if (row.messageBtn) {
    if (!messageHidden) setElementHidden(row.messageBtn, false, { doc: rowDoc });
    if (!messageDisabled) setElementDisabled(row.messageBtn, false, { doc: rowDoc });
  }
  if (row.ringBtn) {
    if (!ringHidden) setElementHidden(row.ringBtn, false, { doc: rowDoc });
    if (!ringDisabled) setElementDisabled(row.ringBtn, false, { doc: rowDoc });
  }
  if (row.volumeRow && !volumeRowHidden) {
    setElementHidden(row.volumeRow, false, { doc: rowDoc });
  }
  if (row.volumeReset && !resetDisabled) {
    setElementDisabled(row.volumeReset, false, { doc: rowDoc });
  }

  // Hide or disable controls with explicit candidate chains so focus never drops to document.body.
  const peerCandidates = [
    row.locateBtn,
    row.followBtn,
    row.inviteFollowBtn,
    row.jumpBtn,
    row.messageBtn,
    row.ringBtn,
    row.muteButton,
    row.blockButton,
    row.closeBtn,
  ];
  const containerCandidates = [row.muteButton, row.blockButton, row.closeBtn];

  if (row.muteButton && muteHidden) {
    setElementHidden(row.muteButton, true, {
      doc: rowDoc,
      candidates: [row.blockButton, row.closeBtn],
      fallback: focusWorld,
    });
  }
  if (row.socialActionsRow && socialActionsHidden) {
    setElementHidden(row.socialActionsRow, true, {
      doc: rowDoc,
      candidates: containerCandidates,
      fallback: focusWorld,
    });
  }
  if (row.locateBtn && locateHidden) {
    setElementHidden(row.locateBtn, true, {
      doc: rowDoc,
      candidates: peerCandidates,
      fallback: focusWorld,
    });
  }
  if (row.followBtn) {
    if (followHidden) {
      setElementHidden(row.followBtn, true, {
        doc: rowDoc,
        candidates: peerCandidates,
        fallback: focusWorld,
      });
    }
    if (followDisabled) {
      setElementDisabled(row.followBtn, true, {
        doc: rowDoc,
        candidates: peerCandidates,
        fallback: focusWorld,
      });
    }
  }
  if (row.inviteFollowBtn) {
    if (inviteFollowHidden) {
      setElementHidden(row.inviteFollowBtn, true, {
        doc: rowDoc,
        candidates: peerCandidates,
        fallback: focusWorld,
      });
    }
    if (inviteFollowDisabled) {
      setElementDisabled(row.inviteFollowBtn, true, {
        doc: rowDoc,
        candidates: peerCandidates,
        fallback: focusWorld,
      });
    }
  }
  if (row.jumpBtn) {
    if (jumpHidden) {
      setElementHidden(row.jumpBtn, true, {
        doc: rowDoc,
        candidates: peerCandidates,
        fallback: focusWorld,
      });
    }
    if (jumpDisabled) {
      setElementDisabled(row.jumpBtn, true, {
        doc: rowDoc,
        candidates: peerCandidates,
        fallback: focusWorld,
      });
    }
  }
  if (row.messageBtn) {
    if (messageHidden) {
      setElementHidden(row.messageBtn, true, {
        doc: rowDoc,
        candidates: peerCandidates,
        fallback: focusWorld,
      });
    }
    if (messageDisabled) {
      setElementDisabled(row.messageBtn, true, {
        doc: rowDoc,
        candidates: peerCandidates,
        fallback: focusWorld,
      });
    }
  }
  if (row.ringBtn) {
    if (ringHidden) {
      setElementHidden(row.ringBtn, true, {
        doc: rowDoc,
        candidates: peerCandidates,
        fallback: focusWorld,
      });
    }
    if (ringDisabled) {
      setElementDisabled(row.ringBtn, true, {
        doc: rowDoc,
        candidates: peerCandidates,
        fallback: focusWorld,
      });
    }
  }
  if (row.volumeRow && volumeRowHidden) {
    setElementHidden(row.volumeRow, true, {
      doc: rowDoc,
      candidates: containerCandidates,
      fallback: focusWorld,
    });
  }
  if (row.volumeReset && resetDisabled) {
    setElementDisabled(row.volumeReset, true, {
      doc: rowDoc,
      candidates: [row.volumeSlider, row.muteButton, row.blockButton, row.closeBtn],
      fallback: focusWorld,
    });
  }
}

export function computeVisitorCardPosition({
  anchorX = 0,
  anchorY = 0,
  anchorRect = null,
  cardWidth = 280,
  cardHeight = 220,
  viewportWidth = 1280,
  viewportHeight = 720,
  margin = 12,
  offset = 12,
} = {}) {
  const safeViewportW = Math.max(1, Number(viewportWidth) || 0);
  const safeViewportH = Math.max(1, Number(viewportHeight) || 0);
  const safeCardW = Math.max(0, Number(cardWidth) || 0);
  const safeCardH = Math.max(0, Number(cardHeight) || 0);
  const maxLeft = Math.max(margin, safeViewportW - safeCardW - margin);
  const maxTop = Math.max(margin, safeViewportH - safeCardH - margin);

  let left;
  let top;

  if (
    anchorRect &&
    Number.isFinite(anchorRect.left) &&
    Number.isFinite(anchorRect.right) &&
    Number.isFinite(anchorRect.top) &&
    Number.isFinite(anchorRect.bottom)
  ) {
    const rightSpace = safeViewportW - (anchorRect.right + offset + safeCardW + margin);
    const leftSpace = anchorRect.left - offset - safeCardW - margin;
    if (rightSpace >= 0) {
      left = anchorRect.right + offset;
      top = anchorRect.top;
    } else if (leftSpace >= 0) {
      left = anchorRect.left - offset - safeCardW;
      top = anchorRect.top;
    } else {
      left = (anchorRect.left + anchorRect.right - safeCardW) * 0.5;
      const belowTop = anchorRect.bottom + offset;
      const aboveTop = anchorRect.top - offset - safeCardH;
      top =
        belowTop + safeCardH <= safeViewportH - margin || aboveTop < margin ? belowTop : aboveTop;
    }
  } else {
    const x = Number.isFinite(anchorX) ? anchorX : safeViewportW * 0.5;
    const y = Number.isFinite(anchorY) ? anchorY : safeViewportH * 0.5;
    if (x + offset + safeCardW <= safeViewportW - margin) {
      left = x + offset;
    } else if (x - offset - safeCardW >= margin) {
      left = x - offset - safeCardW;
    } else {
      left = x - safeCardW * 0.5;
    }
    top = y - safeCardH * 0.35;
  }

  return {
    left: Math.round(Math.max(margin, Math.min(maxLeft, left))),
    top: Math.round(Math.max(margin, Math.min(maxTop, top))),
  };
}

export function createVisitorBadges(
  doc,
  { t, createVoiceIcon, createVoiceIconGroup, includeRange = true, handRaised = false },
) {
  const handBadge = doc.createElement('span');
  handBadge.className = 'roster-hand-badge';
  handBadge.hidden = !handRaised;
  const handBadgeText = doc.createElement('span');
  handBadgeText.textContent = t('roster.handRaisedBadge');
  handBadge.append(createVoiceIcon('icon-hand', 'roster-hand-icon'), handBadgeText);

  const quietBadge = doc.createElement('span');
  quietBadge.className = 'roster-quiet-badge';
  quietBadge.hidden = true;
  const quietBadgeText = doc.createElement('span');
  quietBadgeText.textContent = t('hud.quietBadge');
  quietBadge.append(createVoiceIcon('icon-quiet', 'roster-quiet-icon'), quietBadgeText);

  let rangeBadge = null;
  if (includeRange) {
    rangeBadge = doc.createElement('span');
    rangeBadge.className = 'roster-range-badge';
    rangeBadge.hidden = true;
  }

  const voiceBadge = doc.createElement('span');
  voiceBadge.className = 'roster-voice';
  voiceBadge.append(...createVoiceIconGroup());

  return {
    handBadge,
    handBadgeText,
    quietBadge,
    quietBadgeText,
    rangeBadge,
    voiceBadge,
  };
}

export function createVisitorActionRows(
  doc,
  { t, createVoiceIcon, actionsClassName = '', safetyClassName = '', playerName = null },
) {
  const actions = doc.createElement('div');
  actions.className = actionsClassName ? `roster-actions ${actionsClassName}` : 'roster-actions';

  const socialActionsRow = doc.createElement('div');
  socialActionsRow.className = 'roster-actions-social';

  const locateBtn = doc.createElement('button');
  locateBtn.type = 'button';
  locateBtn.className = 'roster-action roster-locate';
  locateBtn.textContent = t('hud.locate');
  if (playerName != null) {
    locateBtn.setAttribute('aria-label', t('hud.locateAria', { name: playerName }));
  }

  const followBtn = doc.createElement('button');
  followBtn.type = 'button';
  followBtn.className = 'roster-action roster-follow';
  followBtn.setAttribute('aria-pressed', 'false');
  followBtn.textContent = t('follow.action');
  if (playerName != null) {
    followBtn.setAttribute('aria-label', t('follow.actionAria', { name: playerName }));
  }

  const inviteFollowBtn = doc.createElement('button');
  inviteFollowBtn.type = 'button';
  inviteFollowBtn.className = 'roster-action roster-invite-follow';
  inviteFollowBtn.textContent = t('followInvite.action');
  if (playerName != null) {
    inviteFollowBtn.setAttribute('aria-label', t('followInvite.actionAria', { name: playerName }));
  }

  const jumpBtn = doc.createElement('button');
  jumpBtn.type = 'button';
  jumpBtn.className = 'roster-action roster-jump';
  jumpBtn.textContent = t('teleport.jumpTo');
  if (playerName != null) {
    jumpBtn.setAttribute('aria-label', t('teleport.jumpToAria', { name: playerName }));
  }

  const messageBtn = doc.createElement('button');
  messageBtn.type = 'button';
  messageBtn.className = 'roster-action roster-message';
  messageBtn.textContent = t('roster.message');
  if (playerName != null) {
    messageBtn.setAttribute('aria-label', t('roster.messageAria', { name: playerName }));
  }

  const ringBtn = doc.createElement('button');
  ringBtn.type = 'button';
  ringBtn.className = 'roster-action roster-ring';
  const ringIcon = createVoiceIcon('icon-bell', 'roster-ring-icon');
  const ringLabel = doc.createElement('span');
  ringLabel.className = 'roster-ring-label';
  ringLabel.textContent = t('roster.ring');
  ringBtn.append(ringIcon, ringLabel);
  if (playerName != null) {
    ringBtn.setAttribute('aria-label', t('roster.ringAria', { name: playerName }));
  }

  socialActionsRow.append(locateBtn, followBtn, inviteFollowBtn, jumpBtn, messageBtn, ringBtn);

  const quietNote = doc.createElement('p');
  quietNote.className = 'roster-quiet-note';
  quietNote.hidden = true;

  const safetyActionsRow = doc.createElement('div');
  safetyActionsRow.className = safetyClassName
    ? `roster-actions-safety ${safetyClassName}`
    : 'roster-actions-safety';

  const muteButton = doc.createElement('button');
  muteButton.type = 'button';
  muteButton.className = 'roster-action roster-mute';
  const muteIcon = createVoiceIcon('icon-mic-muted', 'roster-mute-icon');
  const muteLabel = doc.createElement('span');
  muteLabel.className = 'roster-mute-label';
  muteButton.append(muteIcon, muteLabel);

  const blockButton = doc.createElement('button');
  blockButton.type = 'button';
  blockButton.className = 'roster-action roster-block';

  safetyActionsRow.append(muteButton, blockButton);

  const hostActionsRow = doc.createElement('div');
  hostActionsRow.className = 'roster-actions-host';
  hostActionsRow.setAttribute('role', 'group');
  hostActionsRow.setAttribute('aria-label', t('moderation.hostControlsAria'));
  hostActionsRow.hidden = true;

  const hostMuteButton = doc.createElement('button');
  hostMuteButton.type = 'button';
  hostMuteButton.className = 'roster-action roster-host-mute';
  hostMuteButton.textContent = t('moderation.muteMic');
  if (playerName != null) {
    hostMuteButton.setAttribute('aria-label', t('moderation.muteMicAria', { name: playerName }));
  }

  const hostSpotlightButton = doc.createElement('button');
  hostSpotlightButton.type = 'button';
  hostSpotlightButton.className = 'roster-action roster-host-spotlight';
  hostSpotlightButton.setAttribute('aria-pressed', 'false');
  hostSpotlightButton.dataset.spotlight = 'false';
  hostSpotlightButton.textContent = t('moderation.spotlightSpeaker');
  if (playerName != null) {
    hostSpotlightButton.setAttribute(
      'aria-label',
      t('moderation.spotlightSpeakerAria', { name: playerName }),
    );
  }

  const hostLowerHandButton = doc.createElement('button');
  hostLowerHandButton.type = 'button';
  hostLowerHandButton.className = 'roster-action roster-host-lower-hand';
  hostLowerHandButton.textContent = t('moderation.lowerHand');
  hostLowerHandButton.hidden = true;
  if (playerName != null) {
    hostLowerHandButton.setAttribute(
      'aria-label',
      t('moderation.lowerHandAria', { name: playerName }),
    );
  }

  const hostCoHostButton = doc.createElement('button');
  hostCoHostButton.type = 'button';
  hostCoHostButton.className = 'roster-action roster-host-cohost';
  hostCoHostButton.textContent = t('moderation.makeCoHost');
  hostCoHostButton.hidden = true;
  if (playerName != null) {
    hostCoHostButton.setAttribute(
      'aria-label',
      t('moderation.makeCoHostAria', { name: playerName }),
    );
  }

  const hostTransferButton = doc.createElement('button');
  hostTransferButton.type = 'button';
  hostTransferButton.className = 'roster-action roster-host-transfer';
  hostTransferButton.textContent = t('moderation.makeHost');
  if (playerName != null) {
    hostTransferButton.setAttribute(
      'aria-label',
      t('moderation.makeHostAria', { name: playerName }),
    );
  }

  const hostKickButton = doc.createElement('button');
  hostKickButton.type = 'button';
  hostKickButton.className = 'roster-action roster-host-kick';
  hostKickButton.textContent = t('moderation.kick');
  if (playerName != null) {
    hostKickButton.setAttribute('aria-label', t('moderation.kickAria', { name: playerName }));
  }

  const hostBanButton = doc.createElement('button');
  hostBanButton.type = 'button';
  hostBanButton.className = 'roster-action roster-host-ban';
  hostBanButton.textContent = t('moderation.ban');
  if (playerName != null) {
    hostBanButton.setAttribute('aria-label', t('moderation.banAria', { name: playerName }));
  }

  const hostDangerGroup = doc.createElement('div');
  hostDangerGroup.className = 'roster-actions-host-danger';
  hostDangerGroup.append(hostKickButton, hostBanButton);

  hostActionsRow.append(
    hostMuteButton,
    hostSpotlightButton,
    hostLowerHandButton,
    hostCoHostButton,
    hostTransferButton,
    hostDangerGroup,
  );
  actions.append(socialActionsRow, quietNote, safetyActionsRow, hostActionsRow);

  return {
    actions,
    socialActionsRow,
    quietNote,
    safetyActionsRow,
    muteButton,
    muteLabel,
    blockButton,
    hostActionsRow,
    hostMuteButton,
    hostSpotlightButton,
    hostLowerHandButton,
    hostCoHostButton,
    hostTransferButton,
    hostKickButton,
    hostBanButton,
    locateBtn,
    followBtn,
    inviteFollowBtn,
    jumpBtn,
    messageBtn,
    ringBtn,
    ringLabel,
  };
}

export function createVisitorVolumeRow(
  doc,
  { t, createVoiceIcon, volumeClassName = '', playerName = null },
) {
  const volumeRow = doc.createElement('div');
  volumeRow.className = volumeClassName ? `roster-volume ${volumeClassName}` : 'roster-volume';

  const volumeIcon = createVoiceIcon('icon-voice', 'roster-volume-icon');

  const volumeTrack = doc.createElement('div');
  volumeTrack.className = 'roster-volume-track';
  const volumeTick = doc.createElement('span');
  volumeTick.className = 'roster-volume-tick';
  volumeTick.setAttribute('aria-hidden', 'true');

  const volumeSlider = doc.createElement('input');
  volumeSlider.type = 'range';
  volumeSlider.className = 'roster-volume-slider';
  volumeSlider.min = '0';
  volumeSlider.max = '200';
  volumeSlider.step = '5';
  volumeSlider.value = '100';
  if (playerName != null) {
    volumeSlider.setAttribute('aria-label', t('roster.volumeAria', { name: playerName }));
  }
  volumeSlider.setAttribute('aria-valuetext', '100%');
  volumeTrack.append(volumeTick, volumeSlider);

  const volumeValue = doc.createElement('output');
  volumeValue.className = 'roster-volume-value';
  volumeValue.textContent = '100%';

  const volumeReset = doc.createElement('button');
  volumeReset.type = 'button';
  volumeReset.className = 'roster-volume-reset target-min';
  volumeReset.textContent = t('roster.volumeReset');
  if (playerName != null) {
    volumeReset.setAttribute('aria-label', t('roster.volumeResetAria', { name: playerName }));
  }

  volumeRow.append(volumeIcon, volumeTrack, volumeValue, volumeReset);

  return {
    volumeRow,
    volumeSlider,
    volumeValue,
    volumeReset,
  };
}

export function createVisitorCardElement(doc, { t, createVoiceIcon, createVoiceIconGroup }) {
  const card = doc.createElement('section');
  card.id = 'visitor-action-card';
  card.className = 'visitor-action-card plaque';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'false');
  card.setAttribute('aria-labelledby', 'visitor-card-name');
  card.tabIndex = -1;
  card.hidden = true;

  const header = doc.createElement('div');
  header.className = 'visitor-card-header';

  const identity = doc.createElement('div');
  identity.className = 'visitor-card-identity';

  const dot = doc.createElement('span');
  dot.className = 'roster-dot';

  const info = doc.createElement('div');
  info.className = 'roster-info';

  const nameRow = doc.createElement('div');
  nameRow.className = 'roster-name-row';

  const nameEl = doc.createElement('span');
  nameEl.id = 'visitor-card-name';
  nameEl.className = 'roster-name';

  const hostBadge = doc.createElement('span');
  hostBadge.className = 'roster-host-badge';
  syncHostBadge(hostBadge, false, t('roster.hostBadge'), t('roster.hostBadgeAria'));

  const coHostBadge = doc.createElement('span');
  coHostBadge.className = 'roster-cohost-badge';
  syncRoleBadge(
    coHostBadge,
    false,
    t('roster.coHostBadge'),
    t('roster.coHostBadgeAria'),
    'cohost-badge-text',
  );

  const presenceBadge = doc.createElement('span');
  presenceBadge.className = 'presence-badge';
  presenceBadge.hidden = true;

  const blockedBadge = doc.createElement('span');
  blockedBadge.className = 'roster-blocked-badge';
  blockedBadge.textContent = t('roster.blockedBadge');
  blockedBadge.hidden = true;

  nameRow.append(nameEl, hostBadge, coHostBadge, presenceBadge, blockedBadge);

  const roleEl = doc.createElement('span');
  roleEl.className = 'visitor-card-role';
  roleEl.hidden = true;

  const customStatusEl = doc.createElement('span');
  customStatusEl.className = 'roster-custom-status';
  customStatusEl.hidden = true;

  const areaEl = doc.createElement('span');
  areaEl.className = 'roster-district';

  info.append(nameRow, roleEl, customStatusEl, areaEl);
  identity.append(dot, info);

  const headerMeta = doc.createElement('div');
  headerMeta.className = 'visitor-card-meta';

  const { handBadge, handBadgeText, quietBadge, quietBadgeText, rangeBadge, voiceBadge } =
    createVisitorBadges(doc, { t, createVoiceIcon, createVoiceIconGroup });

  headerMeta.append(handBadge, quietBadge, rangeBadge, voiceBadge);

  const profileSection = doc.createElement('div');
  profileSection.className = 'visitor-card-profile';
  profileSection.hidden = true;

  const bioEl = doc.createElement('p');
  bioEl.className = 'visitor-card-bio';
  bioEl.hidden = true;

  const linksEl = doc.createElement('div');
  linksEl.className = 'visitor-card-links';
  linksEl.setAttribute('role', 'group');
  linksEl.setAttribute('aria-label', t('visitorCard.linksAria'));
  linksEl.hidden = true;

  profileSection.append(bioEl, linksEl);

  const closeBtn = doc.createElement('button');
  closeBtn.id = 'visitor-card-close';
  closeBtn.type = 'button';
  closeBtn.className = 'visitor-card-close target-min';
  closeBtn.setAttribute('aria-label', t('visitorCard.closeAria'));
  closeBtn.append(createVoiceIcon('icon-close', 'visitor-card-close-icon'));

  header.append(identity, closeBtn);

  const {
    actions,
    socialActionsRow,
    quietNote,
    safetyActionsRow,
    muteButton,
    muteLabel,
    blockButton,
    hostActionsRow,
    hostMuteButton,
    hostSpotlightButton,
    hostLowerHandButton,
    hostCoHostButton,
    hostTransferButton,
    hostKickButton,
    hostBanButton,
    locateBtn,
    followBtn,
    inviteFollowBtn,
    jumpBtn,
    messageBtn,
    ringBtn,
    ringLabel,
  } = createVisitorActionRows(doc, {
    t,
    createVoiceIcon,
    actionsClassName: 'visitor-card-actions',
    safetyClassName: 'visitor-card-safety',
  });

  const { volumeRow, volumeSlider, volumeValue, volumeReset } = createVisitorVolumeRow(doc, {
    t,
    createVoiceIcon,
    volumeClassName: 'visitor-card-volume',
  });

  card.append(header, headerMeta, profileSection, actions, volumeRow);

  return {
    item: card,
    dot,
    nameEl,
    hostBadge,
    coHostBadge,
    presenceBadge,
    customStatusEl,
    areaEl,
    voiceBadge,
    rangeBadge,
    handBadge,
    handBadgeText,
    quietBadge,
    quietBadgeText,
    blockedBadge,
    socialActionsRow,
    quietNote,
    safetyActionsRow,
    muteButton,
    muteLabel,
    blockButton,
    hostActionsRow,
    hostMuteButton,
    hostSpotlightButton,
    hostLowerHandButton,
    hostCoHostButton,
    hostTransferButton,
    hostKickButton,
    hostBanButton,
    locateBtn,
    followBtn,
    inviteFollowBtn,
    jumpBtn,
    messageBtn,
    ringBtn,
    ringLabel,
    volumeRow,
    volumeSlider,
    volumeValue,
    volumeReset,
    closeBtn,
    roleEl,
    profileSection,
    bioEl,
    linksEl,
  };
}

export function updateVisitorCardProfile(
  card,
  player,
  {
    blocked = false,
    t = defaultTranslate,
    doc = null,
    createVoiceIcon = null,
    focusWorld = null,
  } = {},
) {
  if (!card) return false;
  const profile = normalizeVisitorProfile(player?.profile);
  const hidePrivateFields = Boolean(blocked);
  const targetDoc =
    doc ??
    card.linksEl?.ownerDocument ??
    card.profileSection?.ownerDocument ??
    card.item?.ownerDocument ??
    (typeof document !== 'undefined' ? document : null);
  const cardFocusCandidates = [
    card.locateBtn,
    card.followBtn,
    card.inviteFollowBtn,
    card.jumpBtn,
    card.messageBtn,
    card.ringBtn,
    card.muteButton,
    card.blockButton,
    card.closeBtn,
    card.item,
  ];
  let changed = false;

  if (card.roleEl) {
    const nextRole = hidePrivateFields ? '' : profile.role;
    const nextHidden = !nextRole;
    if (card.roleEl.textContent !== nextRole) {
      card.roleEl.textContent = nextRole;
      changed = true;
    }
    if (card.roleEl.hidden !== nextHidden) {
      card.roleEl.hidden = nextHidden;
      changed = true;
    }
  }

  if (card.bioEl) {
    const nextBio = hidePrivateFields ? '' : profile.bio;
    const nextHidden = !nextBio;
    if (card.bioEl.textContent !== nextBio) {
      card.bioEl.textContent = nextBio;
      changed = true;
    }
    if (card.bioEl.hidden !== nextHidden) {
      card.bioEl.hidden = nextHidden;
      changed = true;
    }
  }

  if (card.linksEl) {
    const visibleLinks = hidePrivateFields ? [] : profile.links;
    const linksAria = t('visitorCard.linksAria');
    if (card.linksEl.getAttribute?.('aria-label') !== linksAria) {
      card.linksEl.setAttribute?.('aria-label', linksAria);
    }
    const nextKey = visibleLinks.map((link) => `${link.label}\0${link.url}`).join('\n');
    const prevKey = card.linksEl.dataset?.profileLinksKey ?? '';
    const clearLinks = () => {
      if (typeof card.linksEl.replaceChildren === 'function') {
        card.linksEl.replaceChildren();
      } else if (Array.isArray(card.linksEl.children)) {
        card.linksEl.children.length = 0;
      }
    };
    const renderLinks = () => {
      clearLinks();
      if (!targetDoc || visibleLinks.length === 0) return;
      for (const link of visibleLinks) {
        const anchor = targetDoc.createElement('a');
        anchor.className = 'visitor-card-link';
        anchor.href = link.url;
        anchor.setAttribute('href', link.url);
        anchor.target = '_blank';
        anchor.setAttribute('target', '_blank');
        anchor.rel = 'noopener noreferrer';
        anchor.setAttribute('rel', 'noopener noreferrer');
        anchor.title = link.url;
        anchor.setAttribute('title', link.url);
        let host = '';
        try {
          host = new URL(link.url).hostname.replace(/^www\./i, '');
        } catch {
          host = '';
        }
        anchor.setAttribute(
          'aria-label',
          host
            ? t('visitorCard.linkWithHostOpensNewTabAria', { label: link.label, host })
            : t('visitorCard.linkOpensNewTabAria', { label: link.label }),
        );
        const labelSpan = targetDoc.createElement('span');
        labelSpan.className = 'visitor-card-link-label';
        labelSpan.textContent = link.label;
        const nodes = [labelSpan];
        if (host) {
          const hostSpan = targetDoc.createElement('span');
          hostSpan.className = 'visitor-card-link-host';
          hostSpan.textContent = `· ${host}`;
          nodes.push(hostSpan);
        }
        if (typeof createVoiceIcon === 'function') {
          nodes.push(createVoiceIcon('icon-link', 'visitor-card-link-icon'));
        } else {
          const arrowSpan = targetDoc.createElement('span');
          arrowSpan.className = 'visitor-card-link-icon';
          arrowSpan.setAttribute('aria-hidden', 'true');
          arrowSpan.textContent = '↗';
          nodes.push(arrowSpan);
        }
        anchor.append(...nodes);
        card.linksEl.append(anchor);
      }
    };
    if (prevKey !== nextKey) {
      if (card.linksEl.dataset) card.linksEl.dataset.profileLinksKey = nextKey;
      if (visibleLinks.length === 0) {
        restoreFocusBeforeHide(card.linksEl, {
          doc: targetDoc,
          candidates: cardFocusCandidates,
          fallback: focusWorld,
        });
        clearLinks();
      } else {
        preserveFocusAcrossUpdate(card.linksEl, renderLinks, {
          doc: targetDoc,
          capture: (active) => {
            const currentLinks = Array.from(card.linksEl.children ?? []);
            return {
              href: active?.getAttribute?.('href') ?? active?.href ?? '',
              index: currentLinks.indexOf(active),
            };
          },
          resolveTarget: (captured) => {
            const rebuiltLinks = Array.from(card.linksEl.children ?? []);
            if (rebuiltLinks.length === 0) return null;
            if (captured?.href) {
              const match = rebuiltLinks.find(
                (el) => (el.getAttribute?.('href') ?? el.href ?? '') === captured.href,
              );
              if (match) return match;
            }
            if (typeof captured?.index === 'number' && captured.index >= 0) {
              return rebuiltLinks[Math.min(captured.index, rebuiltLinks.length - 1)] ?? null;
            }
            return rebuiltLinks[0] ?? null;
          },
          candidates: cardFocusCandidates,
          fallback: focusWorld,
        });
      }
      changed = true;
    }
    const nextHidden = visibleLinks.length === 0;
    if (card.linksEl.hidden !== nextHidden) {
      setElementHidden(card.linksEl, nextHidden, {
        doc: targetDoc,
        candidates: cardFocusCandidates,
        fallback: focusWorld,
      });
      changed = true;
    }
  }

  if (card.profileSection) {
    const sectionHidden =
      Boolean(card.bioEl?.hidden ?? true) && Boolean(card.linksEl?.hidden ?? true);
    if (card.profileSection.hidden !== sectionHidden) {
      setElementHidden(card.profileSection, sectionHidden, {
        doc: targetDoc,
        candidates: cardFocusCandidates,
        fallback: focusWorld,
      });
      changed = true;
    }
  }

  return changed;
}

function clearHostConfirmDataset(button) {
  if (!button) return;
  delete button.dataset.confirm;
  delete button.dataset.confirmId;
}

function syncHostConfirmButton(button, player, translate, { labelKey, ariaKey }) {
  if (!button) return;
  const confirmingSamePeer =
    button.dataset.confirm === 'true' && button.dataset.confirmId === player.id;
  if (confirmingSamePeer) return;
  clearHostConfirmDataset(button);
  const aria = translate(ariaKey, { name: player.name });
  button.textContent = translate(labelKey);
  button.setAttribute('aria-label', aria);
  button.title = aria;
}

function bindTwoStepHostAction({
  button,
  getPeerId,
  others,
  translate,
  announcer,
  onArm = null,
  onBefore,
  onConfirm,
  labelKey,
  ariaKey,
  confirmLabelKey,
  confirmAriaKey,
  dedupeKey,
  cancelDedupeKey = `${dedupeKey}-cancel`,
}) {
  if (!button) return () => {};

  function clearConfirm() {
    if (button.dataset.confirm !== 'true' && button.dataset.confirmId === undefined) return;
    clearHostConfirmDataset(button);
    const id = getPeerId();
    const live = id ? others.get(id) : null;
    if (translate) {
      button.textContent = translate(labelKey);
      if (live?.name) {
        const aria = translate(ariaKey, { name: live.name });
        button.setAttribute('aria-label', aria);
        button.title = aria;
      }
    }
  }

  button.addEventListener('click', () => {
    const id = getPeerId();
    if (!id) return;
    if (button.dataset.confirm === 'true' && button.dataset.confirmId === id) {
      clearConfirm();
      onBefore?.(id);
      onConfirm?.(id);
      return;
    }
    onArm?.();
    const live = others.get(id);
    button.dataset.confirm = 'true';
    button.dataset.confirmId = id;
    if (translate) {
      button.textContent = translate(confirmLabelKey);
      const aria = translate(confirmAriaKey, { name: live?.name ?? '' });
      button.setAttribute('aria-label', aria);
      button.title = aria;
      announcer?.announcePolite?.(aria, { dedupeKey, forceRepeat: true });
    }
  });

  button.addEventListener('keydown', (event) => {
    if (event?.key !== 'Escape' || button.dataset.confirm !== 'true') return;
    event.preventDefault?.();
    event.stopPropagation?.();
    clearConfirm();
    if (translate) {
      announcer?.announcePolite?.(translate('moderation.confirmCancelled'), {
        dedupeKey: cancelDedupeKey,
        forceRepeat: true,
      });
    }
  });

  button.addEventListener('blur', () => {
    if (button.dataset.confirm !== 'true') return;
    clearConfirm();
  });

  return clearConfirm;
}

export function syncVisitorHostActions(
  row,
  player,
  {
    own = false,
    isHost = false,
    isModerator = Boolean(isHost),
    targetIsHost = false,
    targetIsCoHost = false,
    targetIsSpotlight = false,
    coHostCount = 0,
    maxCoHosts = 5,
    spotlightCount = 0,
    maxSpotlightSpeakers = 3,
    blocked = false,
    refreshStatic = false,
    translate = defaultTranslate,
    focusWorld = null,
    doc = null,
  } = {},
) {
  if (!row?.hostActionsRow) return;
  const rowDoc =
    doc ?? row.hostActionsRow.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
  const canModeratePeer =
    !own && (Boolean(isHost) || (Boolean(isModerator) && !targetIsHost && !targetIsCoHost));
  const showHostActions = canModeratePeer;
  setElementHidden(row.hostActionsRow, !showHostActions, {
    doc: rowDoc,
    candidates: [row.blockButton, row.muteButton, row.closeBtn],
    fallback: focusWorld,
  });
  if (showHostActions) {
    if (refreshStatic) {
      row.hostActionsRow.setAttribute('aria-label', translate('moderation.hostControlsAria'));
    }
    const muteDisabled = !player?.mic;
    const spotlightAtLimit = !targetIsSpotlight && spotlightCount >= maxSpotlightSpeakers;
    const lowerHandHidden = !player?.handRaised;
    const ownerOnlyHidden = !isHost;
    const coHostAtLimit = !targetIsCoHost && coHostCount >= maxCoHosts;
    const transferHidden = Boolean(blocked);
    // Enable or reveal controls first so they are focusable candidates before hiding/disabling siblings.
    if (row.hostMuteButton && !muteDisabled) {
      setElementDisabled(row.hostMuteButton, false, { doc: rowDoc });
    }
    if (
      row.hostSpotlightButton &&
      !spotlightAtLimit &&
      row.hostSpotlightButton.dataset.limitDisabled === 'true'
    ) {
      delete row.hostSpotlightButton.dataset.limitDisabled;
      setElementDisabled(row.hostSpotlightButton, false, { doc: rowDoc });
    }
    if (row.hostLowerHandButton && !lowerHandHidden) {
      setElementHidden(row.hostLowerHandButton, false, { doc: rowDoc });
    }
    if (row.hostCoHostButton && !ownerOnlyHidden) {
      setElementHidden(row.hostCoHostButton, false, { doc: rowDoc });
      if (!coHostAtLimit && row.hostCoHostButton.dataset.limitDisabled === 'true') {
        delete row.hostCoHostButton.dataset.limitDisabled;
        setElementDisabled(row.hostCoHostButton, false, { doc: rowDoc });
      }
    }
    if (row.hostTransferButton && !ownerOnlyHidden && !transferHidden) {
      setElementHidden(row.hostTransferButton, false, { doc: rowDoc });
    }

    if (row.hostMuteButton) {
      if (muteDisabled) {
        setElementDisabled(row.hostMuteButton, true, {
          doc: rowDoc,
          candidates: [
            row.hostLowerHandButton,
            row.hostKickButton,
            row.hostCoHostButton,
            row.hostTransferButton,
            row.hostBanButton,
            row.blockButton,
            row.muteButton,
            row.closeBtn,
          ],
          fallback: focusWorld,
        });
      }
      const hostMuteAria = translate('moderation.muteMicAria', { name: player.name });
      row.hostMuteButton.textContent = translate('moderation.muteMic');
      row.hostMuteButton.setAttribute('aria-label', hostMuteAria);
      row.hostMuteButton.title = hostMuteAria;
    }
    if (row.hostSpotlightButton) {
      if (spotlightAtLimit) {
        row.hostSpotlightButton.dataset.limitDisabled = 'true';
        setElementDisabled(row.hostSpotlightButton, true, {
          doc: rowDoc,
          candidates: [
            row.hostMuteButton,
            row.hostLowerHandButton,
            row.hostCoHostButton,
            row.hostTransferButton,
            row.hostKickButton,
            row.hostBanButton,
            row.blockButton,
            row.muteButton,
            row.closeBtn,
          ],
          fallback: focusWorld,
        });
      }
      const activeSpotlight = Boolean(targetIsSpotlight);
      row.hostSpotlightButton.dataset.spotlight = String(activeSpotlight);
      row.hostSpotlightButton.setAttribute('aria-pressed', String(activeSpotlight));
      const spotlightLabel = translate(
        activeSpotlight ? 'moderation.endSpotlight' : 'moderation.spotlightSpeaker',
      );
      const spotlightAria = translate(
        activeSpotlight ? 'moderation.endSpotlightAria' : 'moderation.spotlightSpeakerAria',
        { name: player.name },
      );
      row.hostSpotlightButton.textContent = spotlightLabel;
      row.hostSpotlightButton.setAttribute('aria-label', spotlightAria);
      row.hostSpotlightButton.title = spotlightAtLimit
        ? translate('moderation.spotlightLimitReached', { max: maxSpotlightSpeakers })
        : spotlightAria;
    }
    if (row.hostLowerHandButton) {
      if (lowerHandHidden) {
        setElementHidden(row.hostLowerHandButton, true, {
          doc: rowDoc,
          candidates: [
            row.hostKickButton,
            row.hostCoHostButton,
            row.hostTransferButton,
            row.hostBanButton,
            row.hostMuteButton,
            row.blockButton,
            row.muteButton,
            row.closeBtn,
          ],
          fallback: focusWorld,
        });
      }
      const lowerAria = translate('moderation.lowerHandAria', { name: player.name });
      row.hostLowerHandButton.textContent = translate('moderation.lowerHand');
      row.hostLowerHandButton.setAttribute('aria-label', lowerAria);
      row.hostLowerHandButton.title = lowerAria;
    }
    if (row.hostCoHostButton) {
      if (ownerOnlyHidden) {
        setElementHidden(row.hostCoHostButton, true, {
          doc: rowDoc,
          candidates: [
            row.hostKickButton,
            row.hostBanButton,
            row.hostMuteButton,
            row.blockButton,
            row.muteButton,
            row.closeBtn,
          ],
          fallback: focusWorld,
        });
      } else {
        if (coHostAtLimit) {
          row.hostCoHostButton.dataset.limitDisabled = 'true';
          setElementDisabled(row.hostCoHostButton, true, {
            doc: rowDoc,
            candidates: [
              row.hostTransferButton,
              row.hostKickButton,
              row.hostBanButton,
              row.hostMuteButton,
              row.blockButton,
              row.muteButton,
              row.closeBtn,
            ],
            fallback: focusWorld,
          });
        }
        row.hostCoHostButton.dataset.cohost = String(Boolean(targetIsCoHost));
        const coHostLabel = translate(
          targetIsCoHost ? 'moderation.removeCoHost' : 'moderation.makeCoHost',
        );
        const coHostAria = translate(
          targetIsCoHost ? 'moderation.removeCoHostAria' : 'moderation.makeCoHostAria',
          { name: player.name },
        );
        row.hostCoHostButton.textContent = coHostLabel;
        row.hostCoHostButton.setAttribute('aria-label', coHostAria);
        row.hostCoHostButton.title = coHostAtLimit
          ? translate('moderation.coHostLimitReached', { max: maxCoHosts })
          : coHostAria;
      }
    }
    if (row.hostTransferButton) {
      if (ownerOnlyHidden || transferHidden) {
        clearHostConfirmDataset(row.hostTransferButton);
        setElementHidden(row.hostTransferButton, true, {
          doc: rowDoc,
          candidates: [
            row.hostKickButton,
            row.hostBanButton,
            row.hostLowerHandButton,
            row.hostMuteButton,
            row.blockButton,
            row.muteButton,
            row.closeBtn,
          ],
          fallback: focusWorld,
        });
      } else {
        syncHostConfirmButton(row.hostTransferButton, player, translate, {
          labelKey: 'moderation.makeHost',
          ariaKey: 'moderation.makeHostAria',
        });
      }
    }
    syncHostConfirmButton(row.hostKickButton, player, translate, {
      labelKey: 'moderation.kick',
      ariaKey: 'moderation.kickAria',
    });
    syncHostConfirmButton(row.hostBanButton, player, translate, {
      labelKey: 'moderation.ban',
      ariaKey: 'moderation.banAria',
    });
  } else {
    clearHostConfirmDataset(row.hostTransferButton);
    clearHostConfirmDataset(row.hostKickButton);
    clearHostConfirmDataset(row.hostBanButton);
  }
}

export function bindVisitorControlHandlers(
  controls,
  {
    getPeerId,
    others,
    blockedPeers,
    getVoice,
    isFollowing,
    locateVisitor,
    toggleFollowVisitor,
    requestFollowInvite = null,
    requestTeleport,
    startDirectMessage,
    requestRing,
    syncVisitorMute,
    setPeerBlocked,
    syncVisitorVolume,
    requestHostMutePeer = null,
    requestHostSetSpotlight = null,
    requestHostLowerHand = null,
    requestHostSetCoHost = null,
    requestHostTransfer = null,
    requestHostKickPeer = null,
    requestHostBanPeer = null,
    isPlayerRoomCoHost = null,
    isPlayerSpotlighted = null,
    onBeforeJump,
    onAfterMessage,
    onBeforeTransferHost = null,
    onBeforeKick = null,
    onBeforeBan = null,
    translate = null,
    announcer = null,
  },
) {
  controls.locateBtn.addEventListener('click', () => {
    const id = getPeerId();
    if (id) locateVisitor(id);
  });
  controls.followBtn.addEventListener('click', () => {
    const id = getPeerId();
    if (!id) return;
    const live = others.get(id);
    if (
      !isFollowing?.(id) &&
      (!live || !projectVisitorAvailability(live, { blockedPeers }).canFollow)
    ) {
      return;
    }
    toggleFollowVisitor(id);
  });
  controls.inviteFollowBtn?.addEventListener('click', () => {
    const id = getPeerId();
    if (!id) return;
    const live = others.get(id);
    if (!live || !projectVisitorAvailability(live, { blockedPeers }).canRing) return;
    requestFollowInvite?.(id);
  });
  controls.jumpBtn.addEventListener('click', () => {
    const id = getPeerId();
    if (!id) return;
    const live = others.get(id);
    if (!live || !projectVisitorAvailability(live, { blockedPeers }).canJump) return;
    onBeforeJump?.(id);
    requestTeleport({ targetType: 'player', playerId: id });
  });
  controls.messageBtn.addEventListener('click', () => {
    const id = getPeerId();
    if (!id) return;
    startDirectMessage(id);
    onAfterMessage?.(id);
  });
  controls.ringBtn.addEventListener('click', () => {
    const id = getPeerId();
    if (id) requestRing(id);
  });
  controls.muteButton.addEventListener('click', () => {
    const id = getPeerId();
    if (!id) return;
    getVoice()?.togglePeerMuted?.(id);
    syncVisitorMute(id);
  });
  controls.blockButton.addEventListener('click', () => {
    const id = getPeerId();
    if (!id) return;
    setPeerBlocked(id, !blockedPeers.has(id));
  });
  controls.hostMuteButton?.addEventListener('click', () => {
    const id = getPeerId();
    if (id) requestHostMutePeer?.(id);
  });
  controls.hostSpotlightButton?.addEventListener('click', () => {
    const id = getPeerId();
    if (!id) return;
    const currentlySpotlighted =
      typeof isPlayerSpotlighted === 'function'
        ? Boolean(isPlayerSpotlighted(id))
        : controls.hostSpotlightButton.dataset.spotlight === 'true';
    requestHostSetSpotlight?.(id, !currentlySpotlighted);
  });
  controls.hostLowerHandButton?.addEventListener('click', () => {
    const id = getPeerId();
    if (id) requestHostLowerHand?.(id);
  });
  controls.hostCoHostButton?.addEventListener('click', () => {
    const id = getPeerId();
    if (!id) return;
    const currentlyCoHost =
      typeof isPlayerRoomCoHost === 'function'
        ? Boolean(isPlayerRoomCoHost(id))
        : controls.hostCoHostButton.dataset.cohost === 'true';
    requestHostSetCoHost?.(id, !currentlyCoHost);
  });
  let clearTransferConfirm = () => {};
  let clearKickConfirm = () => {};
  let clearBanConfirm = () => {};
  clearTransferConfirm = bindTwoStepHostAction({
    button: controls.hostTransferButton,
    getPeerId,
    others,
    translate,
    announcer,
    onArm: () => {
      clearKickConfirm();
      clearBanConfirm();
    },
    onBefore: onBeforeTransferHost,
    onConfirm: requestHostTransfer,
    labelKey: 'moderation.makeHost',
    ariaKey: 'moderation.makeHostAria',
    confirmLabelKey: 'moderation.makeHostConfirm',
    confirmAriaKey: 'moderation.makeHostConfirmAria',
    dedupeKey: 'host-transfer-confirm',
  });
  clearKickConfirm = bindTwoStepHostAction({
    button: controls.hostKickButton,
    getPeerId,
    others,
    translate,
    announcer,
    onArm: () => {
      clearTransferConfirm();
      clearBanConfirm();
    },
    onBefore: onBeforeKick,
    onConfirm: requestHostKickPeer,
    labelKey: 'moderation.kick',
    ariaKey: 'moderation.kickAria',
    confirmLabelKey: 'moderation.kickConfirm',
    confirmAriaKey: 'moderation.kickConfirmAria',
    dedupeKey: 'host-kick-confirm',
  });
  clearBanConfirm = bindTwoStepHostAction({
    button: controls.hostBanButton,
    getPeerId,
    others,
    translate,
    announcer,
    onArm: () => {
      clearTransferConfirm();
      clearKickConfirm();
    },
    onBefore: onBeforeBan,
    onConfirm: requestHostBanPeer,
    labelKey: 'moderation.ban',
    ariaKey: 'moderation.banAria',
    confirmLabelKey: 'moderation.banConfirm',
    confirmAriaKey: 'moderation.banConfirmAria',
    dedupeKey: 'host-ban-confirm',
  });
  controls.volumeSlider.addEventListener('input', () => {
    const id = getPeerId();
    if (!id) return;
    const percent = Math.max(
      0,
      Math.min(200, Math.round(Number(controls.volumeSlider.value) || 0)),
    );
    const activeVoice = getVoice();
    activeVoice?.setPeerVolume?.(id, percent / 100);
    if (percent > 0 && activeVoice?.isPeerMuted?.(id)) {
      activeVoice.setPeerMuted(id, false);
      syncVisitorMute(id);
    } else {
      syncVisitorVolume(id);
    }
  });
  controls.volumeReset.addEventListener('click', () => {
    const id = getPeerId();
    if (!id) return;
    const activeVoice = getVoice();
    activeVoice?.setPeerVolume?.(id, 1);
    if (activeVoice?.isPeerMuted?.(id)) {
      activeVoice.setPeerMuted(id, false);
      syncVisitorMute(id);
    } else {
      syncVisitorVolume(id);
    }
  });
}

export function updateVisitorRowPresence(
  row,
  player,
  { presenceLabelFor, t = defaultTranslate, now = Date.now() },
) {
  const effective = resolveEffectivePresence(player.status, player.afk);
  row.item.dataset.presence = effective;
  if (row.dot) row.dot.dataset.presence = effective;
  if (row.customStatusEl) {
    const customText = formatCustomStatus(player.statusEmoji, player.statusText);
    row.customStatusEl.hidden = !customText;
    if (row.customStatusEl.textContent !== customText) {
      row.customStatusEl.textContent = customText;
    }
    if (row.customStatusEl.title !== customText) {
      row.customStatusEl.title = customText;
    }
  }
  if (!row.presenceBadge) return;
  const label = effective === 'active' ? '' : presenceLabelFor(effective);
  const remaining =
    effective === 'busy' || effective === 'away'
      ? formatStatusRemaining(player.statusExpiresAt, { now })
      : '';
  const badgeLabel = label && remaining ? `${label} · ${remaining}` : label;
  const badgeAria =
    label && remaining
      ? t('presence.badgeAriaWithRemaining', { status: label, remaining })
      : label
        ? t('presence.badgeAria', { status: label })
        : '';
  syncPresenceBadge(row.presenceBadge, effective, badgeLabel, badgeAria);
}

export function updateVisitorRowRange(
  row,
  player,
  {
    self,
    blockedPeers,
    voice,
    t = defaultTranslate,
    locale,
    precomputedRange = undefined,
    spotlightSpeakerIds = null,
    isPeerModerator = null,
  },
) {
  const range = syncRosterRowRange({
    row,
    player,
    self,
    blockedPeers,
    t,
    locale,
    range: precomputedRange,
    spotlightSpeakerIds,
    isPeerModerator,
  });
  syncRosterRowVoiceState({
    row,
    player,
    self,
    blockedPeers,
    voice,
    t,
    range,
    spotlightSpeakerIds,
    isPeerModerator,
  });
}

export function updateVisitorRowVoice(
  row,
  player,
  {
    self,
    blockedPeers,
    voice,
    t = defaultTranslate,
    locale,
    activeVoiceRangeSnapshot = null,
    isPlayerRoomHost,
    isPlayerRoomCoHost = null,
    isPlayerSpotlighted = null,
    getSpotlightSpeakerIds = null,
    isHostInCustomRoom,
    isModeratorInCustomRoom = null,
    getCoHostCount = null,
    getSpotlightCount = null,
    isFollowing,
    getFollowInviteCooldownRemaining = null,
    focusWorld,
  },
) {
  const own = Boolean(self && self.id === player.id);
  const availability = projectVisitorAvailability(player, { own, blockedPeers });
  const { blocked, quiet, unavailableReason, canLocate, canFollow, canJump, canMessage, canRing } =
    availability;
  const canInviteFollow = canRing;
  const followInviteCooldownMs =
    typeof getFollowInviteCooldownRemaining === 'function'
      ? Math.max(0, Number(getFollowInviteCooldownRemaining(player.id)) || 0)
      : 0;
  const unavailableTitle =
    unavailableReason === 'quiet'
      ? t('quiet.unavailableTitle')
      : unavailableReason === 'busy'
        ? t('presence.busyUnavailableTitle')
        : '';
  const refreshStatic = row.staticLocale !== locale || row.staticName !== player.name;
  const spotlightSpeakerIds =
    typeof getSpotlightSpeakerIds === 'function' ? getSpotlightSpeakerIds() : null;
  const isPeerModerator = (id) => Boolean(isPlayerRoomHost?.(id) || isPlayerRoomCoHost?.(id));
  const range = syncRosterRowRange({
    row,
    player,
    self,
    blockedPeers,
    t,
    locale,
    range: activeVoiceRangeSnapshot?.get(player.id),
    spotlightSpeakerIds,
    isPeerModerator,
  });
  const { state } = syncRosterRowVoiceState({
    row,
    player,
    self,
    blockedPeers,
    voice,
    t,
    range,
    spotlightSpeakerIds,
    isPeerModerator,
  });
  const blockedStr = String(blocked);
  if (row.item.dataset.blocked !== blockedStr) row.item.dataset.blocked = blockedStr;
  const quietStr = String(quiet);
  if (row.item.dataset.quiet !== quietStr) row.item.dataset.quiet = quietStr;
  const handRaised = Boolean(player.handRaised) && !blocked;
  const handRaisedStr = String(handRaised);
  if (row.item.dataset.handRaised !== handRaisedStr) row.item.dataset.handRaised = handRaisedStr;
  if (row.handBadge) {
    row.handBadge.hidden = !handRaised;
    if (refreshStatic && row.handBadgeText) {
      row.handBadgeText.textContent = t('roster.handRaisedBadge');
    }
  }
  if (row.quietBadge) {
    row.quietBadge.hidden = !quiet || blocked;
    if (refreshStatic && row.quietBadgeText) row.quietBadgeText.textContent = t('hud.quietBadge');
  }
  const isPeerHost = isPlayerRoomHost(player.id);
  const isPeerCoHost = Boolean(!isPeerHost && isPlayerRoomCoHost?.(player.id));
  const hostStr = String(isPeerHost);
  if (row.item.dataset.host !== hostStr) row.item.dataset.host = hostStr;
  const coHostStr = String(isPeerCoHost);
  if (row.item.dataset.cohost !== coHostStr) row.item.dataset.cohost = coHostStr;
  if (row.hostBadge) {
    syncHostBadge(row.hostBadge, isPeerHost, t('roster.hostBadge'), t('roster.hostBadgeAria'));
  }
  if (row.coHostBadge) {
    syncRoleBadge(
      row.coHostBadge,
      isPeerCoHost,
      t('roster.coHostBadge'),
      t('roster.coHostBadgeAria'),
      'cohost-badge-text',
    );
  }
  if (row.blockedBadge) {
    row.blockedBadge.hidden = !blocked;
    if (refreshStatic) row.blockedBadge.textContent = t('roster.blockedBadge');
  }
  const followingPeer = Boolean(!own && isFollowing?.(player.id));
  row.item.dataset.following = String(followingPeer);
  const hasVolumeControls = Boolean(
    row.volumeRow && row.volumeSlider && row.volumeValue && row.volumeReset,
  );
  const savedLevel = hasVolumeControls ? (voice?.getPeerVolume?.(player.id) ?? 1) : 1;
  const savedPercent = Math.round(Math.max(0, Math.min(2, savedLevel)) * 100);
  const displayPercent = state.muted ? 0 : savedPercent;
  const volumeResetDisabled = !state.muted && displayPercent === 100;

  syncRosterRowActionControls(
    row,
    {
      blocked,
      canLocate,
      canFollow,
      canInviteFollow,
      followInviteCooldownMs,
      followingPeer,
      canJump,
      canMessage,
      canRing,
      volumeResetDisabled,
    },
    { focusWorld, doc: document },
  );
  if (row.quietNote) {
    row.quietNote.hidden = !unavailableTitle;
    if (unavailableTitle && row.quietNote.textContent !== unavailableTitle) {
      row.quietNote.textContent = unavailableTitle;
    }
  }
  if (row.muteButton) {
    const muteAria = t('hud.mutePeerAria', { name: player.name });
    syncToggleButton(row.muteButton, {
      pressed: state.muted,
      label: row.muteLabel ? t('hud.mutePeer') : undefined,
      labelEl: row.muteLabel,
      ariaLabel: muteAria,
      title: muteAria,
    });
  }
  if (row.blockButton) {
    const blockAria = t('roster.blockAria', { name: player.name });
    syncToggleButton(row.blockButton, {
      pressed: blocked,
      label: t('roster.block'),
      ariaLabel: blockAria,
      title: blockAria,
    });
  }
  const selfIsHost = Boolean(isHostInCustomRoom());
  const selfIsModerator = isModeratorInCustomRoom ? Boolean(isModeratorInCustomRoom()) : selfIsHost;
  const targetIsSpotlight = Boolean(isPlayerSpotlighted?.(player.id));
  syncVisitorHostActions(row, player, {
    own,
    isHost: selfIsHost,
    isModerator: selfIsModerator,
    targetIsHost: isPeerHost,
    targetIsCoHost: isPeerCoHost,
    targetIsSpotlight,
    coHostCount: typeof getCoHostCount === 'function' ? getCoHostCount() : 0,
    spotlightCount: typeof getSpotlightCount === 'function' ? getSpotlightCount() : 0,
    blocked,
    refreshStatic,
    translate: t,
    focusWorld,
  });
  if (row.locateBtn) {
    if (refreshStatic) {
      row.locateBtn.textContent = t('hud.locate');
      row.locateBtn.setAttribute('aria-label', t('hud.locateAria', { name: player.name }));
    }
  }
  if (row.followBtn) {
    row.followBtn.setAttribute('aria-pressed', String(followingPeer));
    row.followBtn.textContent = followingPeer ? t('follow.active') : t('follow.action');
    if (unavailableTitle && !followingPeer) {
      row.followBtn.title = unavailableTitle;
      row.followBtn.setAttribute(
        'aria-label',
        t(unavailableReason === 'busy' ? 'follow.actionBusyAria' : 'follow.actionQuietAria', {
          name: player.name,
        }),
      );
    } else {
      row.followBtn.removeAttribute('title');
      row.followBtn.setAttribute(
        'aria-label',
        followingPeer
          ? t('follow.activeAria', { name: player.name })
          : t('follow.actionAria', { name: player.name }),
      );
    }
  }
  if (row.inviteFollowBtn) {
    if (unavailableTitle) {
      row.inviteFollowBtn.textContent = t('followInvite.action');
      row.inviteFollowBtn.title = unavailableTitle;
      row.inviteFollowBtn.setAttribute(
        'aria-label',
        t(
          unavailableReason === 'busy'
            ? 'followInvite.actionBusyAria'
            : 'followInvite.actionQuietAria',
          { name: player.name },
        ),
      );
    } else if (followInviteCooldownMs > 0) {
      const seconds = Math.max(1, Math.ceil(followInviteCooldownMs / 1000));
      row.inviteFollowBtn.textContent = t('followInvite.actionCooldown', { seconds });
      row.inviteFollowBtn.title = t('followInvite.cooldownDetail', { seconds });
      row.inviteFollowBtn.setAttribute(
        'aria-label',
        t('followInvite.actionCooldownAria', { name: player.name, seconds }),
      );
    } else {
      row.inviteFollowBtn.textContent = t('followInvite.action');
      row.inviteFollowBtn.removeAttribute('title');
      row.inviteFollowBtn.setAttribute(
        'aria-label',
        t('followInvite.actionAria', { name: player.name }),
      );
    }
  }
  if (row.jumpBtn) {
    if (refreshStatic) row.jumpBtn.textContent = t('teleport.jumpTo');
    if (unavailableTitle) {
      row.jumpBtn.title = unavailableTitle;
      row.jumpBtn.setAttribute(
        'aria-label',
        t(unavailableReason === 'busy' ? 'teleport.jumpToBusyAria' : 'teleport.jumpToQuietAria', {
          name: player.name,
        }),
      );
    } else {
      row.jumpBtn.removeAttribute('title');
      row.jumpBtn.setAttribute('aria-label', t('teleport.jumpToAria', { name: player.name }));
    }
  }
  if (row.messageBtn) {
    if (refreshStatic) row.messageBtn.textContent = t('roster.message');
    if (unavailableTitle) {
      row.messageBtn.title = unavailableTitle;
      row.messageBtn.setAttribute(
        'aria-label',
        t(unavailableReason === 'busy' ? 'roster.messageBusyAria' : 'roster.messageQuietAria', {
          name: player.name,
        }),
      );
    } else {
      row.messageBtn.removeAttribute('title');
      row.messageBtn.setAttribute('aria-label', t('roster.messageAria', { name: player.name }));
    }
  }
  if (row.ringBtn) {
    if (refreshStatic && row.ringLabel) row.ringLabel.textContent = t('roster.ring');
    if (unavailableTitle) {
      row.ringBtn.title = unavailableTitle;
      row.ringBtn.setAttribute(
        'aria-label',
        t(unavailableReason === 'busy' ? 'roster.ringBusyAria' : 'roster.ringQuietAria', {
          name: player.name,
        }),
      );
    } else {
      row.ringBtn.removeAttribute('title');
      row.ringBtn.setAttribute('aria-label', t('roster.ringAria', { name: player.name }));
    }
  }
  if (hasVolumeControls) {
    row.volumeSlider.value = String(displayPercent);
    row.volumeSlider.style.setProperty('--volume-pct', `${displayPercent / 2}%`);
    row.volumeSlider.setAttribute('aria-valuetext', `${displayPercent}%`);
    row.volumeValue.textContent = `${displayPercent}%`;
    if (refreshStatic) {
      row.volumeSlider.setAttribute('aria-label', t('roster.volumeAria', { name: player.name }));
      row.volumeReset.textContent = t('roster.volumeReset');
      const resetAria = t('roster.volumeResetAria', { name: player.name });
      row.volumeReset.setAttribute('aria-label', resetAria);
      row.volumeReset.title = resetAria;
    }
  }
  if (refreshStatic) {
    row.staticLocale = locale;
    row.staticName = player.name;
  }
}

export function createHudVisitorCardController(bridge) {
  const {
    doc = document,
    hud,
    overlay,
    t,
    createVoiceIcon,
    createVoiceIconGroup,
    others,
    blockedPeers,
    getSelf,
    getVoice,
    isFollowing,
    getFollowInviteCooldownRemaining = null,
    locateVisitor,
    toggleFollowVisitor,
    requestFollowInvite = null,
    requestTeleport,
    startDirectMessage,
    requestRing,
    syncVisitorMute,
    setPeerBlocked,
    syncVisitorVolume,
    requestHostMutePeer,
    requestHostSetSpotlight = null,
    requestHostLowerHand,
    requestHostTransfer,
    requestHostSetCoHost,
    requestHostKickPeer,
    requestHostBanPeer,
    announcer,
    areaFor,
    getRosterLocaleKey,
    isPlayerRoomHost,
    isPlayerRoomCoHost,
    isPlayerSpotlighted = null,
    getSpotlightSpeakerIds = null,
    isHostInCustomRoom,
    isModeratorInCustomRoom,
    getCoHostCount,
    getSpotlightCount = null,
    focusWorld,
    presenceLabelFor,
    syncGroundRing,
    world,
    getFocusableWithin,
    restoreFocusBeforeHide,
    closeVisitorCard,
  } = bridge;

  let activeVisitorCardId = null;
  let activeVisitorCardAnchor = null;
  let activeVisitorCardOpener = null;
  let pendingVisitorCardCloseAnnounce = null;

  const visitorCard = createVisitorCardElement(doc, {
    t,
    createVoiceIcon,
    createVoiceIconGroup,
  });
  hud.append(visitorCard.item);
  if (overlay) overlay.element = visitorCard.item;
  visitorCard.closeBtn.addEventListener('click', () => {
    closeVisitorCard({ restoreFocus: true, announce: true });
  });
  bindVisitorControlHandlers(visitorCard, {
    getPeerId: () => activeVisitorCardId,
    others,
    blockedPeers,
    getVoice,
    isFollowing,
    locateVisitor,
    toggleFollowVisitor,
    requestFollowInvite,
    requestTeleport,
    startDirectMessage,
    requestRing,
    syncVisitorMute,
    setPeerBlocked,
    syncVisitorVolume,
    requestHostMutePeer,
    requestHostSetSpotlight,
    requestHostLowerHand,
    requestHostTransfer,
    requestHostSetCoHost,
    requestHostKickPeer,
    requestHostBanPeer,
    isPlayerRoomCoHost,
    isPlayerSpotlighted,
    onBeforeJump: () => {
      closeVisitorCard({ restoreFocus: false, announce: false });
    },
    onAfterMessage: () => {
      closeVisitorCard({ restoreFocus: false, announce: false });
    },
    onBeforeKick: () => {
      closeVisitorCard({ restoreFocus: false, announce: false });
    },
    onBeforeBan: () => {
      closeVisitorCard({ restoreFocus: false, announce: false });
    },
    translate: t,
    announcer,
  });

  function isOpen() {
    return Boolean(visitorCard && activeVisitorCardId !== null && !visitorCard.item.hidden);
  }

  function position() {
    if (!isOpen()) return;
    const anchor = activeVisitorCardAnchor ?? {};
    const cardRect = visitorCard.item.getBoundingClientRect();
    const pos = computeVisitorCardPosition({
      anchorX: anchor.anchorX,
      anchorY: anchor.anchorY,
      anchorRect: anchor.anchorRect ?? null,
      cardWidth: cardRect.width || 296,
      cardHeight: cardRect.height || 210,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    });
    visitorCard.item.style.left = `${pos.left}px`;
    visitorCard.item.style.top = `${pos.top}px`;
  }

  function syncOpen(targetId = null, precomputedRange = undefined) {
    if (!isOpen()) return;
    if (targetId !== null && targetId !== activeVisitorCardId) return;
    const peer = others.get(activeVisitorCardId);
    if (!peer) {
      closeVisitorCard({ restoreFocus: false, announce: false });
      return;
    }
    visitorCard.item.dataset.id = peer.id;
    visitorCard.item.dataset.playerId = peer.id;
    visitorCard.item.setAttribute('aria-label', t('visitorCard.dialogAria', { name: peer.name }));
    visitorCard.closeBtn.setAttribute('aria-label', t('visitorCard.closeAria'));
    if (visitorCard.nameEl.textContent !== peer.name) {
      visitorCard.nameEl.textContent = peer.name;
    }
    if (peer.color) {
      visitorCard.dot.style.setProperty('--avatar-color', peer.color);
    }
    const nextArea = areaFor(peer, false);
    if (visitorCard.areaEl.textContent !== nextArea) {
      visitorCard.areaEl.textContent = nextArea;
    }
    const locale = getRosterLocaleKey();
    const self = getSelf();
    const spotlightSpeakerIds =
      typeof getSpotlightSpeakerIds === 'function' ? getSpotlightSpeakerIds() : null;
    const isPeerModerator = (id) => Boolean(isPlayerRoomHost?.(id) || isPlayerRoomCoHost?.(id));
    if (precomputedRange !== undefined) {
      updateVisitorRowRange(visitorCard, peer, {
        self,
        blockedPeers,
        voice: getVoice(),
        t,
        locale,
        precomputedRange,
        spotlightSpeakerIds,
        isPeerModerator,
      });
    }
    updateVisitorRowVoice(visitorCard, peer, {
      self,
      blockedPeers,
      voice: getVoice(),
      t,
      locale,
      isPlayerRoomHost,
      isPlayerRoomCoHost,
      isPlayerSpotlighted,
      getSpotlightSpeakerIds,
      isHostInCustomRoom,
      isModeratorInCustomRoom,
      getCoHostCount,
      getSpotlightCount,
      isFollowing,
      getFollowInviteCooldownRemaining,
      focusWorld,
    });
    updateVisitorRowPresence(visitorCard, peer, { presenceLabelFor, t });
    const profileChanged = updateVisitorCardProfile(visitorCard, peer, {
      blocked: blockedPeers.has(peer.id),
      t,
      doc: document,
      createVoiceIcon,
      focusWorld,
    });
    if (profileChanged) {
      position();
    }
  }

  function showLoaded({ id, anchorX, anchorY, anchorRect = null, opener = null } = {}) {
    const livePeer = others.get(id);
    if (!livePeer) return;
    activeVisitorCardId = id;
    activeVisitorCardAnchor = { anchorX, anchorY, anchorRect };
    activeVisitorCardOpener = opener;
    syncGroundRing({ hover: null });
    visitorCard.item.hidden = false;
    world?.setVisitorNameplateExpanded?.(id);
    syncOpen(id);
    position();
    const focusables = getFocusableWithin(visitorCard.item);
    const focusTarget = focusables.find((el) => el !== visitorCard.closeBtn) ?? focusables[0];
    (focusTarget ?? visitorCard.item).focus({ preventScroll: true });
    announcer.announcePolite(t('visitorCard.openedAnnounce', { name: livePeer.name }));
  }

  function handleOverlayClose({ reason = 'programmatic' } = {}) {
    if (!isOpen()) {
      activeVisitorCardId = null;
      activeVisitorCardAnchor = null;
      activeVisitorCardOpener = null;
      return;
    }
    const opener = activeVisitorCardOpener;
    activeVisitorCardId = null;
    activeVisitorCardAnchor = null;
    activeVisitorCardOpener = null;
    if (reason !== 'mutual-exclusion' && reason !== 'pointer') {
      restoreFocusBeforeHide(visitorCard.item, {
        doc,
        candidates: [opener],
        fallback: focusWorld,
      });
    }
    visitorCard.item.hidden = true;
    world?.setVisitorNameplateExpanded?.(null);
    const shouldAnnounce = pendingVisitorCardCloseAnnounce ?? reason === 'keyboard';
    if (shouldAnnounce) {
      announcer.announcePolite(t('visitorCard.closedAnnounce'));
    }
  }

  function clearConfirmDatasets() {
    clearHostConfirmDataset(visitorCard.hostTransferButton);
    clearHostConfirmDataset(visitorCard.hostKickButton);
    clearHostConfirmDataset(visitorCard.hostBanButton);
  }

  function resetClosedState() {
    activeVisitorCardId = null;
    activeVisitorCardAnchor = null;
    activeVisitorCardOpener = null;
  }

  return {
    getActiveId: () => activeVisitorCardId,
    getOpener: () => activeVisitorCardOpener,
    isOpen,
    position,
    syncOpen,
    showLoaded,
    handleOverlayClose,
    clearConfirmDatasets,
    resetClosedState,
    setPendingCloseAnnounce: (val) => {
      pendingVisitorCardCloseAnnounce = val;
    },
  };
}
