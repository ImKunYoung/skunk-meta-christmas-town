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

  socialActionsRow.append(locateBtn, followBtn, jumpBtn, messageBtn, ringBtn);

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

  hostActionsRow.append(hostMuteButton, hostLowerHandButton, hostTransferButton, hostKickButton);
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
    hostLowerHandButton,
    hostTransferButton,
    hostKickButton,
    locateBtn,
    followBtn,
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
  hostBadge.textContent = t('roster.hostBadge');
  hostBadge.setAttribute('aria-label', t('roster.hostBadgeAria'));
  hostBadge.hidden = true;

  const presenceBadge = doc.createElement('span');
  presenceBadge.className = 'presence-badge';
  presenceBadge.hidden = true;

  const blockedBadge = doc.createElement('span');
  blockedBadge.className = 'roster-blocked-badge';
  blockedBadge.textContent = t('roster.blockedBadge');
  blockedBadge.hidden = true;

  nameRow.append(nameEl, hostBadge, presenceBadge, blockedBadge);

  const customStatusEl = doc.createElement('span');
  customStatusEl.className = 'roster-custom-status';
  customStatusEl.hidden = true;

  const areaEl = doc.createElement('span');
  areaEl.className = 'roster-district';

  info.append(nameRow, customStatusEl, areaEl);
  identity.append(dot, info);

  const headerMeta = doc.createElement('div');
  headerMeta.className = 'visitor-card-meta';

  const { handBadge, handBadgeText, quietBadge, quietBadgeText, rangeBadge, voiceBadge } =
    createVisitorBadges(doc, { t, createVoiceIcon, createVoiceIconGroup });

  headerMeta.append(handBadge, quietBadge, rangeBadge, voiceBadge);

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
    hostLowerHandButton,
    hostTransferButton,
    hostKickButton,
    locateBtn,
    followBtn,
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

  card.append(header, headerMeta, actions, volumeRow);

  return {
    item: card,
    dot,
    nameEl,
    hostBadge,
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
    hostLowerHandButton,
    hostTransferButton,
    hostKickButton,
    locateBtn,
    followBtn,
    jumpBtn,
    messageBtn,
    ringBtn,
    ringLabel,
    volumeRow,
    volumeSlider,
    volumeValue,
    volumeReset,
    closeBtn,
  };
}
