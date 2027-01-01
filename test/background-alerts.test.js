import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import {
  createBackgroundAlertController,
  formatTabTitle,
  parseSavedDesktopAlerts,
} from '../src/background-alerts.js';
import { MESSAGES, setLocale, t } from '../src/i18n.js';

import { readAllHudMarkup } from './helpers/hud-markup.js';

const hudShellSrc = readAllHudMarkup();
const mainSrc = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const hudSessionSrc = fs.readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');

function createHarness({
  permission = 'default',
  requestPermissionResult = 'granted',
  supported = true,
  initialSaved = null,
  hidden = false,
  baseTitle = 'Coco · Land of the Dead',
} = {}) {
  const storage = new Map();
  if (initialSaved !== null) storage.set('coco.desktopAlerts', initialSaved);

  const notifications = [];
  let permissionRequests = 0;
  let focusCalls = 0;
  let currentBaseTitle = baseTitle;

  const doc = {
    hidden,
    title: baseTitle,
  };

  let NotificationCtor;
  if (supported) {
    NotificationCtor = class MockNotification {
      static permission = permission;
      static async requestPermission() {
        permissionRequests += 1;
        NotificationCtor.permission = requestPermissionResult;
        return requestPermissionResult;
      }
      constructor(title, options = {}) {
        this.title = title;
        this.options = options;
        this.closed = false;
        this.onclick = null;
        this.onclose = null;
        notifications.push(this);
      }
      close() {
        this.closed = true;
        this.onclose?.();
      }
    };
  }

  const win = {
    Notification: NotificationCtor,
    focus() {
      focusCalls += 1;
    },
  };

  const replayedRings = [];
  const locatedVisitors = [];
  let openChatCalls = 0;

  const controller = createBackgroundAlertController({
    doc,
    win,
    storageKey: 'coco.desktopAlerts',
    readStorage: (k) => storage.get(k) ?? null,
    writeStorage: (k, v) => storage.set(k, String(v)),
    getBaseTitle: () => currentBaseTitle,
    t,
    onReplayRing: (ring) => replayedRings.push(ring),
    onLocateVisitor: (id) => locatedVisitors.push(id),
    onOpenChat: () => {
      openChatCalls += 1;
    },
  });

  return {
    controller,
    doc,
    win,
    storage,
    notifications,
    replayedRings,
    locatedVisitors,
    getPermissionRequests: () => permissionRequests,
    getFocusCalls: () => focusCalls,
    getOpenChatCalls: () => openChatCalls,
    setBaseTitle: (next) => {
      currentBaseTitle = next;
    },
    setPermission: (next) => {
      if (NotificationCtor) NotificationCtor.permission = next;
    },
  };
}

test('formatTabTitle and parseSavedDesktopAlerts handle edge values cleanly', () => {
  assert.equal(formatTabTitle('Coco · Land of the Dead', 0), 'Coco · Land of the Dead');
  assert.equal(formatTabTitle('Coco · Land of the Dead', -3), 'Coco · Land of the Dead');
  assert.equal(formatTabTitle('Coco · Land of the Dead', 2), '(2) Coco · Land of the Dead');
  assert.equal(formatTabTitle('코코 · 죽은 자들의 땅', 1), '(1) 코코 · 죽은 자들의 땅');

  assert.equal(parseSavedDesktopAlerts(null), false);
  assert.equal(parseSavedDesktopAlerts('off'), false);
  assert.equal(parseSavedDesktopAlerts(''), false);
  assert.equal(parseSavedDesktopAlerts('on'), true);
});

test('background messages and rings increment tab title badge even when chat is open, and preserve count across locale switches', () => {
  setLocale('en');
  const h = createHarness({ hidden: true });

  // Live remote DM while hidden
  h.controller.recordBackgroundChat({
    id: 'peer-1',
    name: 'Marisol',
    text: 'Meet at the bridge!',
    dm: true,
    hasSelfMention: false,
  });
  assert.equal(h.doc.title, '(1) Coco · Land of the Dead');

  // Live remote ring while hidden
  h.controller.recordBackgroundRing({
    fromId: 'peer-2',
    fromName: 'Mateo',
    rawArea: 'Plaza of Memories',
    area: 'Plaza of Memories',
  });
  assert.equal(h.doc.title, '(2) Coco · Land of the Dead');

  // Locale switch preserves active unread prefix
  setLocale('ko');
  h.setBaseTitle(t('doc.title'));
  h.controller.syncDocumentTitle();
  assert.equal(h.doc.title, `(2) ${t('doc.title')}`);

  // Returning to visible tab with chat expanded clears badge and replays missed ring
  h.doc.hidden = false;
  const res = h.controller.handleVisibilityChange({ hidden: false, chatOpen: true });
  assert.equal(res.replayedRing, true);
  assert.equal(h.replayedRings.length, 1);
  assert.equal(h.replayedRings[0].fromId, 'peer-2');
  assert.equal(h.doc.title, t('doc.title'));
  setLocale('en');
});

test('returning to tab replays only the latest missed ring, respects quietMode and blockedPeers, and clears tab badge', () => {
  setLocale('en');
  const h = createHarness({ hidden: true });

  h.controller.recordBackgroundRing({
    fromId: 'peer-1',
    fromName: 'Marisol',
    rawArea: 'Plaza of Memories',
    area: 'Plaza of Memories',
  });
  h.controller.recordBackgroundRing({
    fromId: 'peer-2',
    fromName: 'Mateo',
    rawArea: 'Marigold Bridge',
    area: 'Marigold Bridge',
  });
  assert.equal(h.doc.title, '(2) Coco · Land of the Dead');

  // Even when chat panel is collapsed, returning after background rings clears ring badge and replays latest ring
  h.doc.hidden = false;
  h.controller.handleVisibilityChange({ hidden: false, chatOpen: false });
  assert.equal(h.replayedRings.length, 1);
  assert.equal(h.replayedRings[0].fromId, 'peer-2');
  assert.equal(h.doc.title, 'Coco · Land of the Dead');

  // Quiet mode suppresses ring replay
  h.doc.hidden = true;
  h.controller.recordBackgroundRing({
    fromId: 'peer-3',
    fromName: 'Elena',
    rawArea: 'Plaza of Memories',
    area: 'Plaza of Memories',
  });
  h.doc.hidden = false;
  h.controller.handleVisibilityChange({ hidden: false, chatOpen: false, quietMode: true });
  assert.equal(h.replayedRings.length, 1);
  assert.equal(h.doc.title, 'Coco · Land of the Dead');

  // Blocked peer suppresses ring replay even if blocked after ring arrived
  h.doc.hidden = true;
  h.controller.recordBackgroundRing({
    fromId: 'peer-4',
    fromName: 'Diego',
    rawArea: 'Plaza of Memories',
    area: 'Plaza of Memories',
  });
  h.doc.hidden = false;
  h.controller.handleVisibilityChange({
    hidden: false,
    chatOpen: false,
    isBlocked: (id) => id === 'peer-4',
  });
  assert.equal(h.replayedRings.length, 1);
});

test('chat unread clears when chat panel is opened after returning to visible tab', () => {
  setLocale('en');
  const h = createHarness({ hidden: true });

  h.controller.recordBackgroundChat({
    id: 'peer-1',
    name: 'Marisol',
    text: 'Hey @you',
    dm: false,
    hasSelfMention: true,
  });
  assert.equal(h.doc.title, '(1) Coco · Land of the Dead');

  // Tab becomes visible while chat panel is still collapsed
  h.doc.hidden = false;
  h.controller.handleVisibilityChange({ hidden: false, chatOpen: false });
  assert.equal(h.doc.title, '(1) Coco · Land of the Dead');

  // Opening chat panel clears background unread and restores base title
  h.controller.clearChatUnread({ hidden: false });
  assert.equal(h.doc.title, 'Coco · Land of the Dead');
});

test('desktop alerts never auto-request permission, request only on click, persist across reloads, and handle denied/unsupported states', async () => {
  setLocale('en');
  // Initializing with saved 'on' and 'default' permission must NOT call requestPermission()
  const h = createHarness({ permission: 'default', initialSaved: 'on' });
  assert.equal(h.getPermissionRequests(), 0);
  assert.equal(h.controller.isDesktopAlertsActive(), false);
  assert.equal(h.controller.getUiState().enabled, false);

  // Explicit click requests permission and enables on grant
  const grantRes = await h.controller.toggleDesktopAlerts();
  assert.equal(h.getPermissionRequests(), 1);
  assert.equal(grantRes.enabled, true);
  assert.equal(grantRes.state, 'on');
  assert.equal(grantRes.announceKey, 'hud.desktopAlertsEnabledAnnounce');
  assert.equal(h.storage.get('coco.desktopAlerts'), 'on');

  // Clicking again disables without requesting permission again
  const offRes = await h.controller.toggleDesktopAlerts();
  assert.equal(h.getPermissionRequests(), 1);
  assert.equal(offRes.enabled, false);
  assert.equal(offRes.state, 'off');
  assert.equal(offRes.announceKey, 'hud.desktopAlertsDisabledAnnounce');
  assert.equal(h.storage.get('coco.desktopAlerts'), 'off');

  // Denied permission shows blocked state without repeated permission prompts
  const denied = createHarness({ permission: 'default', requestPermissionResult: 'denied' });
  const deniedRes = await denied.controller.toggleDesktopAlerts();
  assert.equal(denied.getPermissionRequests(), 1);
  assert.equal(deniedRes.enabled, false);
  assert.equal(deniedRes.state, 'blocked');
  assert.equal(deniedRes.statusKey, 'hud.desktopAlertsBlocked');
  assert.equal(denied.storage.get('coco.desktopAlerts'), 'off');

  const secondDeniedRes = await denied.controller.toggleDesktopAlerts();
  assert.equal(denied.getPermissionRequests(), 1);
  assert.equal(secondDeniedRes.state, 'blocked');

  // Unsupported browser falls back cleanly to disabled state
  const unsupported = createHarness({ supported: false });
  assert.equal(unsupported.controller.getUiState().disabled, true);
  assert.equal(unsupported.controller.getUiState().statusKey, 'hud.desktopAlertsUnsupported');
  const unsupRes = await unsupported.controller.toggleDesktopAlerts();
  assert.equal(unsupRes.disabled, true);
  assert.equal(unsupRes.announceKey, 'hud.desktopAlertsUnsupported');
});

test('toggleDesktopAlerts treats rejected or throwing requestPermission() as dismissed and resets in-flight lock', async () => {
  setLocale('en');
  const h = createHarness({ permission: 'default', requestPermissionResult: 'granted' });
  const originalRequestPermission = h.win.Notification.requestPermission;
  let rejectedCalls = 0;

  // Rejected promise falls back to dismissed state and resets permissionRequestInFlight
  h.win.Notification.requestPermission = async () => {
    rejectedCalls += 1;
    throw new Error('permission prompt failed');
  };
  const rejectedRes = await h.controller.toggleDesktopAlerts();
  assert.equal(rejectedCalls, 1);
  assert.equal(rejectedRes.enabled, false);
  assert.equal(rejectedRes.state, 'off');
  assert.equal(rejectedRes.statusKey, 'hud.desktopAlertsDismissed');
  assert.equal(rejectedRes.tone, 'warning');
  assert.equal(rejectedRes.announceKey, 'hud.desktopAlertsDismissed');
  assert.equal(h.storage.get('coco.desktopAlerts'), 'off');

  // Synchronous throw also falls back to dismissed state and resets permissionRequestInFlight
  let syncThrowCalls = 0;
  h.win.Notification.requestPermission = () => {
    syncThrowCalls += 1;
    throw new Error('sync permission error');
  };
  const syncThrowRes = await h.controller.toggleDesktopAlerts();
  assert.equal(syncThrowCalls, 1);
  assert.equal(syncThrowRes.enabled, false);
  assert.equal(syncThrowRes.state, 'off');
  assert.equal(syncThrowRes.statusKey, 'hud.desktopAlertsDismissed');
  assert.equal(syncThrowRes.tone, 'warning');
  assert.equal(syncThrowRes.announceKey, 'hud.desktopAlertsDismissed');
  assert.equal(h.storage.get('coco.desktopAlerts'), 'off');

  // Subsequent toggle succeeds, confirming permissionRequestInFlight was cleared
  h.win.Notification.requestPermission = originalRequestPermission;
  const retryRes = await h.controller.toggleDesktopAlerts();
  assert.equal(h.getPermissionRequests(), 1);
  assert.equal(retryRes.enabled, true);
  assert.equal(retryRes.state, 'on');
  assert.equal(retryRes.announceKey, 'hud.desktopAlertsEnabledAnnounce');
  assert.equal(h.storage.get('coco.desktopAlerts'), 'on');
});

test('desktop notifications emit tagged alerts when hidden+enabled+granted, respect quietMode/chatAlertsEnabled/blockedPeers, and focus+act on click', () => {
  setLocale('en');
  const h = createHarness({ permission: 'granted', initialSaved: 'on', hidden: true });
  assert.equal(h.controller.isDesktopAlertsActive(), true);

  // DM emits notification with tag coco-dm-<id>
  h.controller.recordBackgroundChat({
    id: 'peer-1',
    name: 'Marisol',
    text: 'Are you there?',
    dm: true,
    hasSelfMention: false,
    quietMode: false,
    chatAlertsEnabled: true,
  });
  assert.equal(h.notifications.length, 1);
  assert.equal(h.notifications[0].title, 'Direct message from Marisol');
  assert.equal(h.notifications[0].options.body, 'Are you there?');
  assert.equal(h.notifications[0].options.tag, 'coco-dm-peer-1');

  // Clicking DM notification focuses window, closes notification, and opens chat
  h.notifications[0].onclick();
  assert.equal(h.getFocusCalls(), 1);
  assert.equal(h.notifications[0].closed, true);
  assert.equal(h.getOpenChatCalls(), 1);

  // Self-mention emits notification with tag coco-mention-<id>
  h.controller.recordBackgroundChat({
    id: 'peer-2',
    name: 'Mateo',
    text: '@Luna check this out',
    dm: false,
    hasSelfMention: true,
    quietMode: false,
    chatAlertsEnabled: true,
  });
  assert.equal(h.notifications.length, 2);
  assert.equal(h.notifications[1].title, 'Mateo mentioned you');
  assert.equal(h.notifications[1].options.tag, 'coco-mention-peer-2');

  // Regular non-DM, non-mention chat increments badge but does NOT emit desktop notification
  h.controller.recordBackgroundChat({
    id: 'peer-3',
    name: 'Elena',
    text: 'Hello everyone',
    dm: false,
    hasSelfMention: false,
    quietMode: false,
    chatAlertsEnabled: true,
  });
  assert.equal(h.notifications.length, 2);

  // Muted chatAlertsEnabled suppresses chat desktop notification
  h.controller.recordBackgroundChat({
    id: 'peer-1',
    name: 'Marisol',
    text: 'Muted DM',
    dm: true,
    hasSelfMention: false,
    quietMode: false,
    chatAlertsEnabled: false,
  });
  assert.equal(h.notifications.length, 2);

  // Quiet mode suppresses chat & ring desktop notifications
  h.controller.recordBackgroundChat({
    id: 'peer-1',
    name: 'Marisol',
    text: 'Quiet DM',
    dm: true,
    hasSelfMention: false,
    quietMode: true,
    chatAlertsEnabled: true,
  });
  h.controller.recordBackgroundRing({
    fromId: 'peer-1',
    fromName: 'Marisol',
    rawArea: 'Plaza of Memories',
    area: 'Plaza of Memories',
    quietMode: true,
  });
  assert.equal(h.notifications.length, 2);

  // Blocked peer suppresses chat & ring desktop notifications
  h.controller.recordBackgroundChat({
    id: 'peer-1',
    name: 'Marisol',
    text: 'Blocked DM',
    dm: true,
    hasSelfMention: false,
    isBlocked: true,
  });
  h.controller.recordBackgroundRing({
    fromId: 'peer-1',
    fromName: 'Marisol',
    rawArea: 'Plaza of Memories',
    area: 'Plaza of Memories',
    isBlocked: true,
  });
  assert.equal(h.notifications.length, 2);

  // Ring emits tagged notification and click focuses, closes, and locates visitor without duplicate replay
  h.controller.recordBackgroundRing({
    fromId: 'peer-9',
    fromName: 'Hector',
    rawArea: 'Marigold Bridge',
    area: 'Marigold Bridge',
  });
  assert.equal(h.notifications.length, 3);
  assert.equal(h.notifications[2].title, 'Hector rang you');
  assert.equal(h.notifications[2].options.body, 'From Marigold Bridge');
  assert.equal(h.notifications[2].options.tag, 'coco-ring-peer-9');

  h.notifications[2].onclick();
  assert.equal(h.getFocusCalls(), 2);
  assert.equal(h.notifications[2].closed, true);
  assert.deepEqual(h.locatedVisitors, ['peer-9']);

  // Returning to visible tab after clicking ring notification does not replay a duplicate toast
  h.doc.hidden = false;
  const vis = h.controller.handleVisibilityChange({ hidden: false, chatOpen: true });
  assert.equal(vis.replayedRing, false);
});

test('Settings General panel markup, storage key, and EN/KO i18n keys are wired for Desktop alerts', () => {
  assert.match(hudShellSrc, /id="settings-desktop-alerts-toggle"/);
  assert.match(hudShellSrc, /id="settings-desktop-alerts-status"/);
  assert.match(mainSrc, /desktopAlerts:\s*'coco\.desktopAlerts'/);
  assert.match(hudSessionSrc, /createBackgroundAlertController/);

  for (const key of [
    'hud.desktopAlerts',
    'hud.desktopAlertsOnTitle',
    'hud.desktopAlertsOffTitle',
    'hud.desktopAlertsEnabledAnnounce',
    'hud.desktopAlertsDisabledAnnounce',
    'hud.desktopAlertsBlocked',
    'hud.desktopAlertsUnsupported',
    'hud.desktopAlertsDismissed',
    'notify.dmTitle',
    'notify.mentionTitle',
    'notify.groupMentionRoomTitle',
    'notify.groupMentionNearbyTitle',
    'notify.ringBodyFallback',
  ]) {
    assert.ok(MESSAGES.en[key], `Missing EN key ${key}`);
    assert.ok(MESSAGES.ko[key], `Missing KO key ${key}`);
  }
});

test('recordBackgroundChat dispatches localized group mention desktop notifications and respects DND, mute, and blocklist', () => {
  setLocale('en');
  const h = createHarness({ permission: 'granted', initialSaved: 'on', hidden: true });

  // Room group mention (@everyone / @here)
  h.controller.recordBackgroundChat({
    id: 'peer-1',
    name: 'Elena',
    text: '@everyone Standup at the Plaza Stage!',
    dm: false,
    hasSelfMention: false,
    hasGroupMention: true,
    groupMentionKind: 'everyone',
    quietMode: false,
    status: 'active',
    chatAlertsEnabled: true,
  });
  assert.equal(h.notifications.length, 1);
  assert.equal(h.notifications[0].title, 'Elena mentioned everyone in the room');
  assert.equal(h.notifications[0].options.body, '@everyone Standup at the Plaza Stage!');
  assert.equal(h.notifications[0].options.tag, 'coco-group-mention-peer-1');

  // Nearby group mention (@nearby) in Korean locale
  setLocale('ko');
  h.controller.recordBackgroundChat({
    id: 'peer-2',
    name: '민수',
    text: '@nearby 여기로 모여 주세요!',
    dm: false,
    hasSelfMention: false,
    hasGroupMention: true,
    groupMentionKind: 'nearby',
    quietMode: false,
    status: 'active',
    chatAlertsEnabled: true,
  });
  assert.equal(h.notifications.length, 2);
  assert.equal(h.notifications[1].title, '민수님이 주변 방문자를 언급했습니다');
  assert.equal(h.notifications[1].options.tag, 'coco-group-mention-peer-2');

  // Self-mention takes precedence over group mention when both are present
  setLocale('en');
  h.controller.recordBackgroundChat({
    id: 'peer-3',
    name: 'Mateo',
    text: '@everyone and @Luna',
    dm: false,
    hasSelfMention: true,
    hasGroupMention: true,
    groupMentionKind: 'everyone',
    quietMode: false,
    status: 'active',
    chatAlertsEnabled: true,
  });
  assert.equal(h.notifications.length, 3);
  assert.equal(h.notifications[2].title, 'Mateo mentioned you');
  assert.equal(h.notifications[2].options.tag, 'coco-mention-peer-3');

  // Suppressed under quietMode, busy status, chatAlertsEnabled: false, or blocked sender
  for (const suppressed of [
    { quietMode: true },
    { status: 'busy' },
    { chatAlertsEnabled: false },
    { isBlocked: true },
  ]) {
    h.controller.recordBackgroundChat({
      id: 'peer-4',
      name: 'Sora',
      text: '@everyone suppressed',
      dm: false,
      hasSelfMention: false,
      hasGroupMention: true,
      groupMentionKind: 'everyone',
      quietMode: false,
      status: 'active',
      chatAlertsEnabled: true,
      isBlocked: false,
      ...suppressed,
    });
  }
  assert.equal(h.notifications.length, 3);
});

test('recordBackgroundChat filters muted channels and DMs while preserving direct @mention bypass under active global alerts', () => {
  setLocale('en');
  const h = createHarness({ permission: 'granted', initialSaved: 'on', hidden: true });

  // Routine muted channel message does not increment tab count or dispatch desktop alert
  const routineRes = h.controller.recordBackgroundChat({
    id: 'peer-1',
    name: 'Elena',
    text: 'Routine chatter',
    dm: false,
    hasSelfMention: false,
    hasGroupMention: false,
    chatAlertsEnabled: true,
    isMuted: true,
  });
  assert.equal(routineRes, false);
  assert.equal(h.doc.title, 'Coco · Land of the Dead');
  assert.equal(h.notifications.length, 0);

  // Muted DM and muted group mention also stay silenced
  assert.equal(
    h.controller.recordBackgroundChat({
      id: 'peer-1',
      name: 'Elena',
      text: 'Muted DM ping',
      dm: true,
      hasSelfMention: false,
      chatAlertsEnabled: true,
      isMuted: true,
    }),
    false,
  );
  assert.equal(
    h.controller.recordBackgroundChat({
      id: 'peer-2',
      name: 'Mateo',
      text: '@everyone in muted room',
      dm: false,
      hasSelfMention: false,
      hasGroupMention: true,
      groupMentionKind: 'everyone',
      chatAlertsEnabled: true,
      isMuted: true,
    }),
    false,
  );
  assert.equal(h.doc.title, 'Coco · Land of the Dead');
  assert.equal(h.notifications.length, 0);

  // Muted DM stays silenced even when it contains a direct @self mention
  assert.equal(
    h.controller.recordBackgroundChat({
      id: 'peer-1',
      name: 'Elena',
      text: 'Muted DM ping @Luna',
      dm: true,
      hasSelfMention: true,
      chatAlertsEnabled: true,
      isMuted: true,
    }),
    false,
  );
  assert.equal(h.doc.title, 'Coco · Land of the Dead');
  assert.equal(h.notifications.length, 0);

  // Direct @mention bypasses channel mute on public channels when global chatAlertsEnabled is true and not DND
  const mentionRes = h.controller.recordBackgroundChat({
    id: 'peer-2',
    name: 'Mateo',
    text: 'Hey @Luna check this',
    dm: false,
    hasSelfMention: true,
    chatAlertsEnabled: true,
    isMuted: true,
  });
  assert.equal(mentionRes, true);
  assert.equal(h.doc.title, '(1) Coco · Land of the Dead');
  assert.equal(h.notifications.length, 1);
  assert.equal(h.notifications[0].title, 'Mateo mentioned you');

  // Top-level overrides (global chatAlertsEnabled=false, quietMode, busy) silence even @mentions on muted channels
  for (const override of [{ chatAlertsEnabled: false }, { quietMode: true }, { status: 'busy' }]) {
    assert.equal(
      h.controller.recordBackgroundChat({
        id: 'peer-3',
        name: 'Sofia',
        text: 'Urgent @Luna',
        dm: false,
        hasSelfMention: true,
        chatAlertsEnabled: true,
        isMuted: true,
        ...override,
      }),
      false,
    );
  }
  assert.equal(h.doc.title, '(1) Coco · Land of the Dead');
  assert.equal(h.notifications.length, 1);
});
