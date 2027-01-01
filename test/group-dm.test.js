import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import {
  computeGroupDmKey,
  formatGroupDmLabel,
  GROUP_DM_KEY_PREFIX,
  isGroupDmKey,
  MAX_GROUP_DM_RECIPIENTS,
  normalizeRecipientIds,
} from '../shared/chat-dm.js';
import { createChatChannelStore, resolveDmThread } from '../src/chat-channels.js';
import { buildChatSendPayload, buildChatTargetFromRecipients } from '../src/hud-deferred-ui.js';
import { createOfflineChatOutboxController } from '../src/offline-chat-outbox.js';
import { joinRoomClient, startRoomServer } from './helpers/room-ws-harness.js';

test('shared/chat-dm helpers compute deterministic canonical keys and labels', () => {
  const keyA = computeGroupDmKey(['u3', 'u1', 'u2']);
  const keyB = computeGroupDmKey(['u2', 'u3', 'u1', 'u2']);
  assert.equal(keyA, `${GROUP_DM_KEY_PREFIX}u1,u2,u3`);
  assert.equal(keyA, keyB);
  assert.equal(isGroupDmKey(keyA), true);
  assert.equal(isGroupDmKey('u1'), false);
  assert.equal(computeGroupDmKey(['u1', 'u2']), null);

  assert.deepEqual(
    normalizeRecipientIds(['u2', 'u1', 'u2', 'self', '', null], { selfId: 'self' }),
    { ids: ['u2', 'u1'], tooMany: false },
  );
  assert.equal(formatGroupDmLabel(['Elena']), 'Elena');
  assert.equal(formatGroupDmLabel(['Elena', 'Mateo']), 'Elena, Mateo');
  assert.equal(formatGroupDmLabel(['Elena', 'Mateo', 'Diego']), 'Elena, Mateo +1');
  assert.equal(formatGroupDmLabel(['Elena', 'Mateo', 'Diego', 'Sofia']), 'Elena, Mateo +2');
});

test('group DM delivers to all targeted recipients with canonical groupKey and excludes bystanders', async (t) => {
  const { origin } = await startRoomServer(t);
  const elena = await joinRoomClient(t, origin, 'Elena');
  const mateo = await joinRoomClient(t, origin, 'Mateo');
  const diego = await joinRoomClient(t, origin, 'Diego');
  const bystander = await joinRoomClient(t, origin, 'Bystander');

  const expectedKey = computeGroupDmKey([
    elena.welcome.self.id,
    mateo.welcome.self.id,
    diego.welcome.self.id,
  ]);

  elena.send({
    type: 'chat',
    text: 'Meet by the Marigold Stage!',
    toIds: [mateo.welcome.self.id, diego.welcome.self.id],
  });

  const [eMsg, mMsg, dMsg] = await Promise.all([
    elena.nextPacket('chat'),
    mateo.nextPacket('chat'),
    diego.nextPacket('chat'),
  ]);

  for (const msg of [eMsg, mMsg, dMsg]) {
    assert.equal(msg.dm, true);
    assert.equal(msg.text, 'Meet by the Marigold Stage!');
    assert.equal(msg.groupKey, expectedKey);
    assert.deepEqual(msg.toIds, [mateo.welcome.self.id, diego.welcome.self.id]);
    assert.deepEqual(msg.toNames, ['Mateo', 'Diego']);
  }

  // Mateo replies to Elena & Diego — canonical groupKey must match identically.
  mateo.send({
    type: 'chat',
    text: 'On my way!',
    toIds: [diego.welcome.self.id, elena.welcome.self.id],
    replyTo: mMsg.messageId,
  });

  const [eReply, mReply, dReply] = await Promise.all([
    elena.nextPacket('chat'),
    mateo.nextPacket('chat'),
    diego.nextPacket('chat'),
  ]);
  for (const reply of [eReply, mReply, dReply]) {
    assert.equal(reply.groupKey, expectedKey);
    assert.equal(reply.replyTo?.messageId, mMsg.messageId);
  }

  // Group DM reaction, edit, and delete fan out to all 3 participants.
  diego.send({ type: 'chat_react', messageId: eMsg.messageId, emoji: '🔥' });
  const [eReact, mReact, dReact] = await Promise.all([
    elena.nextPacket('chat_react'),
    mateo.nextPacket('chat_react'),
    diego.nextPacket('chat_react'),
  ]);
  assert.equal(eReact.messageId, eMsg.messageId);
  assert.equal(mReact.messageId, eMsg.messageId);
  assert.equal(dReact.messageId, eMsg.messageId);

  elena.send({
    type: 'chat_edit',
    messageId: eMsg.messageId,
    text: 'Meet by the Marigold Stage in 5!',
  });
  const [eEdit, mEdit, dEdit] = await Promise.all([
    elena.nextPacket('chat_edit'),
    mateo.nextPacket('chat_edit'),
    diego.nextPacket('chat_edit'),
  ]);
  assert.equal(eEdit.text, 'Meet by the Marigold Stage in 5!');
  assert.equal(mEdit.text, 'Meet by the Marigold Stage in 5!');
  assert.equal(dEdit.text, 'Meet by the Marigold Stage in 5!');

  elena.send({ type: 'chat_delete', messageId: eMsg.messageId });
  const [eDel, mDel, dDel] = await Promise.all([
    elena.nextPacket('chat_delete'),
    mateo.nextPacket('chat_delete'),
    diego.nextPacket('chat_delete'),
  ]);
  assert.equal(eDel.messageId, eMsg.messageId);
  assert.equal(mDel.messageId, eMsg.messageId);
  assert.equal(dDel.messageId, eMsg.messageId);

  // Bystander must not have received any group DM chat, react, edit, or delete packets.
  bystander.send({ type: 'chat', text: 'Public check' });
  const pubMsg = await bystander.nextPacket('chat');
  assert.equal(pubMsg.text, 'Public check');
  assert.equal(pubMsg.dm, undefined);
});

test('group DM enforces 8-recipient cap and handles partial and zero-available delivery', async (t) => {
  const { origin } = await startRoomServer(t);
  const sender = await joinRoomClient(t, origin, 'Sender');
  const available = await joinRoomClient(t, origin, 'Elena');
  const quietPeer = await joinRoomClient(t, origin, 'Sofia');

  // >8 recipients rejected with group_dm_limit
  const nineIds = Array.from({ length: MAX_GROUP_DM_RECIPIENTS + 1 }, (_, i) => `peer-${i}`);
  sender.send({ type: 'chat', text: 'Too many', toIds: nineIds });
  const limitErr = await sender.nextPacket('chat_error');
  assert.equal(limitErr.code, 'group_dm_limit');

  // Put Sofia in busy mode so she cannot receive DMs.
  quietPeer.send({ type: 'status', status: 'busy' });
  await sender.nextPacket('status');

  // Partial delivery: Elena receives it, Sofia does not, sender gets partial_delivery chat_notice.
  sender.send({
    type: 'chat',
    text: 'Partial group message',
    toIds: [available.welcome.self.id, quietPeer.welcome.self.id],
  });

  const [senderMsg, elenaMsg, notice] = await Promise.all([
    sender.nextPacket('chat'),
    available.nextPacket('chat'),
    sender.nextPacket('chat_notice'),
  ]);
  assert.equal(senderMsg.dm, true);
  assert.equal(elenaMsg.text, 'Partial group message');
  assert.equal(notice.code, 'partial_delivery');
  assert.equal(notice.skipped.length, 1);
  assert.equal(notice.skipped[0].id, quietPeer.welcome.self.id);
  assert.equal(notice.skipped[0].name, 'Sofia');
  assert.equal(notice.skipped[0].reason, 'unavailable');

  // Zero available recipients: offline + busy -> chat_error, no chat delivered.
  await delay(500);
  sender.send({
    type: 'chat',
    text: 'Nobody reachable',
    toIds: ['nonexistent-peer-id', quietPeer.welcome.self.id],
  });
  const zeroErr = await sender.nextPacket('chat_error');
  assert.ok(
    zeroErr.code === 'recipient_unavailable' || zeroErr.code === 'recipient_offline',
    `expected unavailable/offline error, got ${zeroErr.code}`,
  );
});

test('group DM partial delivery does not leak block status for active or busy blocked recipients', async (t) => {
  const { origin } = await startRoomServer(t);
  const sender = await joinRoomClient(t, origin, 'Sender');
  const target = await joinRoomClient(t, origin, 'Target');
  const helper = await joinRoomClient(t, origin, 'Helper');

  target.send({ type: 'block_peer', targetId: sender.welcome.self.id, blocked: true });
  const blockAck = await target.nextPacket('block_peer');
  assert.equal(blockAck.blocked, true);

  // Case 1: Blocked recipient is active -> reason must be 'unavailable', never 'blocked'.
  sender.send({
    type: 'chat',
    text: 'inert-group-dm-probe-1',
    toIds: [target.welcome.self.id, helper.welcome.self.id],
  });
  const [senderMsg1, helperMsg1, notice1] = await Promise.all([
    sender.nextPacket('chat'),
    helper.nextPacket('chat'),
    sender.nextPacket('chat_notice'),
  ]);
  assert.equal(senderMsg1.dm, true);
  assert.equal(helperMsg1.text, 'inert-group-dm-probe-1');
  assert.equal(notice1.code, 'partial_delivery');
  assert.equal(notice1.skipped.length, 1);
  assert.equal(notice1.skipped[0].id, target.welcome.self.id);
  assert.equal(notice1.skipped[0].name, 'Target');
  assert.equal(notice1.skipped[0].reason, 'unavailable');
  assert.notEqual(notice1.skipped[0].reason, 'blocked');

  // Case 2: Blocked recipient is also busy -> reason must still be 'unavailable', never 'blocked'.
  target.send({ type: 'status', status: 'busy' });
  await sender.nextPacket('status');
  await delay(500);

  sender.send({
    type: 'chat',
    text: 'inert-group-dm-probe-2',
    toIds: [target.welcome.self.id, helper.welcome.self.id],
  });
  const [senderMsg2, helperMsg2, notice2] = await Promise.all([
    sender.nextPacket('chat'),
    helper.nextPacket('chat'),
    sender.nextPacket('chat_notice'),
  ]);
  assert.equal(senderMsg2.dm, true);
  assert.equal(helperMsg2.text, 'inert-group-dm-probe-2');
  assert.equal(notice2.code, 'partial_delivery');
  assert.equal(notice2.skipped.length, 1);
  assert.equal(notice2.skipped[0].id, target.welcome.self.id);
  assert.equal(notice2.skipped[0].name, 'Target');
  assert.equal(notice2.skipped[0].reason, 'unavailable');
  assert.notEqual(notice2.skipped[0].reason, 'blocked');
});

test('group DM typing routes to targeted recipients and 1-to-1 DMs remain backward compatible', async (t) => {
  const { origin } = await startRoomServer(t);
  const a = await joinRoomClient(t, origin, 'Alma');
  const b = await joinRoomClient(t, origin, 'Beto');
  const c = await joinRoomClient(t, origin, 'Clara');

  a.send({ type: 'typing', typing: true, toIds: [b.welcome.self.id, c.welcome.self.id] });
  const [bTyping, cTyping] = await Promise.all([b.nextPacket('typing'), c.nextPacket('typing')]);
  assert.equal(bTyping.id, a.welcome.self.id);
  assert.equal(bTyping.dm, true);
  assert.equal(bTyping.typing, true);
  assert.equal(cTyping.id, a.welcome.self.id);
  assert.equal(cTyping.dm, true);

  a.send({ type: 'typing', typing: false, toIds: [b.welcome.self.id, c.welcome.self.id] });
  const [bStop, cStop] = await Promise.all([b.nextPacket('typing'), c.nextPacket('typing')]);
  assert.equal(bStop.typing, false);
  assert.equal(cStop.typing, false);

  // 1-to-1 DM backward compatibility: single `to` string, no `groupKey`/`toIds`.
  a.send({ type: 'chat', text: 'Just us two', to: b.welcome.self.id });
  const [aDm, bDm] = await Promise.all([a.nextPacket('chat'), b.nextPacket('chat')]);
  assert.equal(aDm.dm, true);
  assert.equal(aDm.to, b.welcome.self.id);
  assert.equal(aDm.toName, 'Beto');
  assert.equal(aDm.groupKey, undefined);
  assert.equal(aDm.toIds, undefined);
  assert.equal(bDm.to, b.welcome.self.id);
  await delay(10);
});

test('chat-channels store keys group DM threads by canonical groupKey, tracks unread, search, and mute', () => {
  const store = createChatChannelStore({ maxMessages: 50 });
  const selfId = 'self';
  const groupKey = computeGroupDmKey([selfId, 'elena', 'mateo', 'diego']);

  const groupEntry = {
    messageId: 'm1',
    id: 'elena',
    name: 'Elena',
    text: 'Check out the plaza lights!',
    dm: true,
    toIds: [selfId, 'mateo', 'diego'],
    toNames: ['Me', 'Mateo', 'Diego'],
    groupKey,
    at: 1000,
  };
  const directEntry = {
    messageId: 'm2',
    id: 'elena',
    name: 'Elena',
    text: 'Separate 1-to-1 note',
    dm: true,
    to: selfId,
    toName: 'Me',
    at: 2000,
  };

  store.addMessage(groupEntry, { isRemoteLive: true, chatOpen: false, selfId });
  store.addMessage(directEntry, { isRemoteLive: true, chatOpen: false, selfId });

  const resolved = resolveDmThread(groupEntry, selfId);
  assert.equal(resolved.key, groupKey);
  assert.equal(resolved.isGroup, true);
  assert.deepEqual(resolved.participantIds, ['elena', 'mateo', 'diego']);

  const partners = store.getDmPartners(selfId);
  assert.equal(partners.length, 2);
  const groupPartner = partners.find((p) => p.id === groupKey);
  assert.ok(groupPartner);
  assert.equal(groupPartner.isGroup, true);
  assert.equal(groupPartner.name, 'Elena, Mateo +1');
  assert.equal(groupPartner.unreadCount, 1);

  // Selecting the group thread filters to only the group message and clears its unread badge.
  store.setActiveTab('dm', { chatOpen: false });
  store.setActiveDmPartner(groupKey, { chatOpen: true });
  const visible = store.getMessages('dm', { selfId });
  assert.equal(visible.length, 1);
  assert.equal(visible[0].messageId, 'm1');
  const afterSelectPartners = store.getDmPartners(selfId);
  assert.equal(afterSelectPartners.find((p) => p.id === groupKey)?.unreadCount, 0);
  assert.equal(afterSelectPartners.find((p) => p.id === 'elena')?.unreadCount, 1);

  // Search matches recipient names in toNames.
  store.setActiveDmPartner(null, { chatOpen: true });
  const searched = store.getMessages('dm', { query: 'Diego', selfId });
  assert.equal(searched.length, 1);
  assert.equal(searched[0].messageId, 'm1');

  // Muting the group thread does not mute the 1-to-1 thread.
  store.setDmPartnerMuted(groupKey, true);
  assert.equal(store.isMessageMuted(groupEntry, selfId), true);
  assert.equal(store.isMessageMuted(directEntry, selfId), false);
});

test('offline chat outbox and chat target helpers preserve toIds for group DMs', () => {
  const target = buildChatTargetFromRecipients(
    [
      { id: 'elena', name: 'Elena', color: '#f59e0b' },
      { id: 'mateo', name: 'Mateo', color: '#a78bfa' },
    ],
    { selfId: 'self' },
  );
  assert.equal(target.isGroup, true);
  assert.deepEqual(target.ids, ['elena', 'mateo']);

  const { payload, isGroupTarget } = buildChatSendPayload({
    chatTarget: target,
    text: 'Queued group note',
    chatScope: 'room',
    replyToId: null,
  });
  assert.equal(isGroupTarget, true);
  assert.deepEqual(payload.toIds, ['elena', 'mateo']);
  assert.equal(payload.to, undefined);

  const outbox = createOfflineChatOutboxController({
    bar: { hidden: true, replaceChildren() {} },
    onStatus() {},
    onAnnounce() {},
    t: (k) => k,
  });
  const queued = outbox.enqueue({
    roomId: 'plaza',
    to: null,
    toIds: ['elena', 'mateo'],
    targetLabel: 'Elena, Mateo',
    payload,
  });
  assert.equal(queued.queued, true);
  assert.deepEqual(outbox.entries[0].toIds, ['elena', 'mateo']);

  // Still valid while at least one recipient is online and unblocked.
  const others = new Map([['elena', { id: 'elena', name: 'Elena' }]]);
  const blockedPeers = new Set();
  outbox.pruneInvalidDirectMessages({ others, blockedPeers, announce: false });
  assert.equal(outbox.length, 1);

  // Pruned once all recipients are offline/blocked.
  blockedPeers.add('elena');
  outbox.pruneInvalidDirectMessages({ others, blockedPeers, announce: false });
  assert.equal(outbox.length, 0);
});
