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
import { VALID_PNG_BYTES } from './helpers/image-fixtures.js';
import { buildChatAssetFormData } from './helpers/multipart-fixtures.js';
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

async function uploadDmImage(origin, sessionToken, alt) {
  const res = await fetch(`${origin}/api/rooms/main/chat-assets`, {
    method: 'POST',
    headers: {
      Origin: origin,
      'X-Coco-Session-Token': sessionToken,
    },
    body: buildChatAssetFormData({
      data: VALID_PNG_BYTES.toString('base64'),
      mimeType: 'image/png',
      width: 64,
      height: 64,
      alt,
    }),
  });
  assert.equal(res.status, 201);
  return (await res.json()).attachment;
}

test('single-item toIds matches to for 1:1 DM delivery, replies, and hasToIds precedence', async (t) => {
  const { origin } = await startRoomServer(t);
  const alice = await joinRoomClient(t, origin, 'Alice');
  const bob = await joinRoomClient(t, origin, 'Bob');
  const carol = await joinRoomClient(t, origin, 'Carol');

  // 1) Send via `to` and via single-item `toIds` — payloads must have identical 1:1 shape.
  alice.send({ type: 'chat', text: 'Via to', to: bob.welcome.self.id });
  const [aViaTo, bViaTo] = await Promise.all([alice.nextPacket('chat'), bob.nextPacket('chat')]);

  await delay(500);
  alice.send({ type: 'chat', text: 'Via toIds', toIds: [bob.welcome.self.id] });
  const [aViaToIds, bViaToIds] = await Promise.all([
    alice.nextPacket('chat'),
    bob.nextPacket('chat'),
  ]);

  for (const [senderPkt, recipPkt] of [
    [aViaTo, bViaTo],
    [aViaToIds, bViaToIds],
  ]) {
    assert.equal(senderPkt.dm, true);
    assert.equal(senderPkt.to, bob.welcome.self.id);
    assert.equal(senderPkt.toName, 'Bob');
    assert.equal(senderPkt.groupKey, undefined);
    assert.equal(senderPkt.toIds, undefined);
    assert.equal(senderPkt.toNames, undefined);
    assert.deepEqual(recipPkt, senderPkt);
  }

  // 2) Valid DM reply works identically via both `to` and single-item `toIds`.
  bob.send({
    type: 'chat',
    text: 'Reply via toIds',
    toIds: [alice.welcome.self.id],
    replyTo: bViaTo.messageId,
  });
  const [aReply1, bReply1] = await Promise.all([alice.nextPacket('chat'), bob.nextPacket('chat')]);
  assert.equal(aReply1.replyTo?.messageId, bViaTo.messageId);
  assert.equal(aReply1.replyTo?.text, 'Via to');
  assert.equal(aReply1.to, alice.welcome.self.id);
  assert.equal(aReply1.groupKey, undefined);
  assert.deepEqual(bReply1, aReply1);

  await delay(500);
  bob.send({
    type: 'chat',
    text: 'Reply via to',
    to: alice.welcome.self.id,
    replyTo: bViaToIds.messageId,
  });
  const [aReply2, bReply2] = await Promise.all([alice.nextPacket('chat'), bob.nextPacket('chat')]);
  assert.equal(aReply2.replyTo?.messageId, bViaToIds.messageId);
  assert.equal(aReply2.replyTo?.text, 'Via toIds');
  assert.equal(aReply2.to, alice.welcome.self.id);
  assert.equal(aReply2.groupKey, undefined);
  assert.deepEqual(bReply2, aReply2);

  // 3) Precedence: when both `toIds` (array) and `to` are present, `hasToIds` wins.
  await delay(500);
  alice.send({
    type: 'chat',
    text: 'Precedence check',
    toIds: [bob.welcome.self.id],
    to: carol.welcome.self.id,
  });
  const [aPrec, bPrec] = await Promise.all([alice.nextPacket('chat'), bob.nextPacket('chat')]);
  assert.equal(aPrec.to, bob.welcome.self.id);
  assert.equal(aPrec.toName, 'Bob');
  assert.equal(bPrec.text, 'Precedence check');

  // Verify Carol did not receive the message sent with toIds: [bob] + to: carol.
  carol.send({ type: 'chat', text: 'Carol room ping' });
  const carolPkt = await carol.nextPacket('chat');
  assert.equal(carolPkt.text, 'Carol room ping');
  assert.equal(carolPkt.dm, undefined);
});

test('single-item toIds matches to for 1:1 DM errors without mutating cooldown or attachments', async (t) => {
  const { origin } = await startRoomServer(t);
  const alice = await joinRoomClient(t, origin, 'Alice');
  const bob = await joinRoomClient(t, origin, 'Bob');
  const carol = await joinRoomClient(t, origin, 'Carol');

  // Create a room message so we can test cross-scope `reply_invalid` in DM.
  carol.send({ type: 'chat', text: 'Public room line' });
  const [roomMsg] = await Promise.all([alice.nextPacket('chat'), bob.nextPacket('chat')]);
  assert.equal(roomMsg.text, 'Public room line');

  // Put Carol in busy mode to test `recipient_unavailable`.
  carol.send({ type: 'status', status: 'busy' });
  await alice.nextPacket('status');

  // Upload a pending attachment before triggering errors; failed sends must not consume it.
  const pendingAsset = await uploadDmImage(origin, alice.welcome.resumeToken, 'preserved.png');

  const cases = [
    {
      label: 'offline via to',
      payload: {
        type: 'chat',
        text: 'fail offline to',
        to: 'missing-peer-id',
        attachment: { assetId: pendingAsset.assetId },
      },
      code: 'recipient_offline',
      message: 'That visitor is no longer in the district.',
    },
    {
      label: 'offline via toIds',
      payload: {
        type: 'chat',
        text: 'fail offline toIds',
        toIds: ['missing-peer-id'],
        attachment: { assetId: pendingAsset.assetId },
      },
      code: 'recipient_offline',
      message: 'That visitor is no longer in the district.',
    },
    {
      label: 'unavailable via to',
      payload: {
        type: 'chat',
        text: 'fail busy to',
        to: carol.welcome.self.id,
        attachment: { assetId: pendingAsset.assetId },
      },
      code: 'recipient_unavailable',
      message: 'That visitor is not available for direct messages right now.',
    },
    {
      label: 'unavailable via toIds',
      payload: {
        type: 'chat',
        text: 'fail busy toIds',
        toIds: [carol.welcome.self.id],
        attachment: { assetId: pendingAsset.assetId },
      },
      code: 'recipient_unavailable',
      message: 'That visitor is not available for direct messages right now.',
    },
    {
      label: 'reply_invalid via to',
      payload: {
        type: 'chat',
        text: 'fail reply to',
        to: bob.welcome.self.id,
        replyTo: roomMsg.messageId,
        attachment: { assetId: pendingAsset.assetId },
      },
      code: 'reply_invalid',
      message: 'That message is no longer available to reply to.',
    },
    {
      label: 'reply_invalid via toIds',
      payload: {
        type: 'chat',
        text: 'fail reply toIds',
        toIds: [bob.welcome.self.id],
        replyTo: roomMsg.messageId,
        attachment: { assetId: pendingAsset.assetId },
      },
      code: 'reply_invalid',
      message: 'That message is no longer available to reply to.',
    },
  ];

  // Send all error cases back-to-back with zero delay — none should trigger chat_rate_limited.
  for (const entry of cases) {
    alice.send(entry.payload);
    const err = await alice.nextPacket('chat_error');
    assert.equal(err.code, entry.code, entry.label);
    assert.equal(err.message, entry.message, entry.label);
  }

  // Immediately send a valid 1:1 DM via toIds reusing the preserved attachment (no cooldown wait).
  alice.send({
    type: 'chat',
    text: 'Now delivered with preserved attachment',
    toIds: [bob.welcome.self.id],
    attachment: { assetId: pendingAsset.assetId, alt: 'updated alt' },
  });
  const [aDelivered, bDelivered] = await Promise.all([
    alice.nextPacket('chat'),
    bob.nextPacket('chat'),
  ]);
  assert.equal(aDelivered.dm, true);
  assert.equal(aDelivered.to, bob.welcome.self.id);
  assert.equal(aDelivered.attachment?.assetId, pendingAsset.assetId);
  assert.equal(aDelivered.attachment?.alt, 'updated alt');
  assert.deepEqual(bDelivered, aDelivered);

  // Attachment is scoped to DM audience: Bob can fetch it, Carol gets 403.
  const bobAssetRes = await fetch(`${origin}${aDelivered.attachment.url}`, {
    headers: { 'X-Coco-Session-Token': bob.welcome.resumeToken },
  });
  assert.equal(bobAssetRes.status, 200);
  const carolAssetRes = await fetch(`${origin}${aDelivered.attachment.url}`, {
    headers: { 'X-Coco-Session-Token': carol.welcome.resumeToken },
  });
  assert.equal(carolAssetRes.status, 403);

  // Parity check: sending a fresh attachment via `to` produces the same attachment fields.
  await delay(500);
  const secondAsset = await uploadDmImage(origin, alice.welcome.resumeToken, 'via-to.png');
  alice.send({
    type: 'chat',
    text: 'Delivered via to',
    to: bob.welcome.self.id,
    attachment: { assetId: secondAsset.assetId, alt: 'via to alt' },
  });
  const [aViaTo, bViaTo] = await Promise.all([alice.nextPacket('chat'), bob.nextPacket('chat')]);
  assert.equal(aViaTo.attachment?.assetId, secondAsset.assetId);
  assert.equal(aViaTo.attachment?.alt, 'via to alt');
  assert.equal(aViaTo.attachment?.mimeType, 'image/png');
  assert.equal(aViaTo.attachment?.width, 64);
  assert.equal(aViaTo.attachment?.height, 64);
  assert.deepEqual(bViaTo, aViaTo);
});

test('single-item toIds matches to for 1:1 DM typing updates, target switching, and silent rejections', async (t) => {
  const { origin } = await startRoomServer(t);
  const alice = await joinRoomClient(t, origin, 'Alice');
  const bob = await joinRoomClient(t, origin, 'Bob');
  const carol = await joinRoomClient(t, origin, 'Carol');

  // Start typing to Bob via single-item `toIds`.
  alice.send({ type: 'typing', typing: true, toIds: [bob.welcome.self.id] });
  const bobStartToIds = await bob.nextPacket('typing');
  assert.equal(bobStartToIds.id, alice.welcome.self.id);
  assert.equal(bobStartToIds.dm, true);
  assert.equal(bobStartToIds.to, bob.welcome.self.id);
  assert.equal(bobStartToIds.typing, true);
  assert.equal(bobStartToIds.groupKey, undefined);
  assert.equal(bobStartToIds.toIds, undefined);

  // Switch typing to Carol via `to` — Bob must receive typing: false and Carol typing: true.
  alice.send({ type: 'typing', typing: true, to: carol.welcome.self.id });
  const [bobCleared, carolStartTo] = await Promise.all([
    bob.nextPacket('typing'),
    carol.nextPacket('typing'),
  ]);
  assert.equal(bobCleared.id, alice.welcome.self.id);
  assert.equal(bobCleared.dm, true);
  assert.equal(bobCleared.to, bob.welcome.self.id);
  assert.equal(bobCleared.typing, false);

  assert.equal(carolStartTo.id, alice.welcome.self.id);
  assert.equal(carolStartTo.dm, true);
  assert.equal(carolStartTo.to, carol.welcome.self.id);
  assert.equal(carolStartTo.typing, true);
  assert.equal(carolStartTo.groupKey, undefined);
  assert.equal(carolStartTo.toIds, undefined);

  // Switch back to Bob via single-item `toIds` — Carol must receive typing: false.
  alice.send({ type: 'typing', typing: true, toIds: [bob.welcome.self.id] });
  const [carolCleared, bobRestart] = await Promise.all([
    carol.nextPacket('typing'),
    bob.nextPacket('typing'),
  ]);
  assert.equal(carolCleared.typing, false);
  assert.equal(carolCleared.to, carol.welcome.self.id);
  assert.equal(bobRestart.typing, true);
  assert.equal(bobRestart.to, bob.welcome.self.id);

  // Stop typing via `to`.
  alice.send({ type: 'typing', typing: false, to: bob.welcome.self.id });
  const bobStop = await bob.nextPacket('typing');
  assert.equal(bobStop.typing, false);
  assert.equal(bobStop.to, bob.welcome.self.id);

  // Put Carol in busy mode; typing to offline, self, or busy via either format returns silently.
  carol.send({ type: 'status', status: 'busy' });
  await alice.nextPacket('status');

  alice.send({ type: 'typing', typing: true, toIds: ['offline-id'] });
  alice.send({ type: 'typing', typing: true, to: 'offline-id' });
  alice.send({ type: 'typing', typing: true, toIds: [alice.welcome.self.id] });
  alice.send({ type: 'typing', typing: true, to: alice.welcome.self.id });
  alice.send({ type: 'typing', typing: true, toIds: [carol.welcome.self.id] });
  alice.send({ type: 'typing', typing: true, to: carol.welcome.self.id });

  // Confirm Carol receives no typing packet by verifying her next chat packet arrives cleanly.
  carol.send({ type: 'chat', text: 'Carol silence check' });
  const carolChat = await carol.nextPacket('chat');
  assert.equal(carolChat.text, 'Carol silence check');
});
