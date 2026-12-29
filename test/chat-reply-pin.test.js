import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import vm from 'node:vm';
import { WebSocket } from 'ws';
import { createCityServer } from '../server/index.js';
import {
  CHAT_PIN_LIMIT,
  CHAT_SNIPPET_MAX_LENGTH,
  truncateChatSnippet,
} from '../shared/chat-reactions.js';
import { createChatChannelStore } from '../src/chat-channels.js';
import {
  findFocusableChatLineControl,
  populateChatLine,
  refreshChatLogLocale,
} from '../src/chat-format.js';
import {
  findAdjacentEntry,
  focusElement,
  preserveFocusAcrossUpdate,
  restoreFocusBeforeHide,
} from '../src/focus.js';
import { getLocale, t as realT, setLocale } from '../src/i18n.js';

async function startServer(t, options = {}) {
  const { http, stop } = createCityServer(null, options);
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  t.after(() => {
    if (http.listening) return stop();
  });
  return { origin: `http://127.0.0.1:${http.address().port}` };
}

async function connectClient(origin, name, { roomId = undefined } = {}) {
  const base = `${origin.replace('http:', 'ws:')}/room`;
  const wsUrl = roomId ? `${base}?room=${encodeURIComponent(roomId)}` : base;
  const wire = new WebSocket(wsUrl, { origin });
  const inbox = [];
  wire.on('message', (data, binary) => {
    if (!binary) inbox.push(JSON.parse(data.toString()));
  });
  await once(wire, 'open');
  const send = (packet) => wire.send(JSON.stringify(packet));
  async function take(type, timeoutMs = 2_000, predicate = null) {
    const signal = AbortSignal.timeout(timeoutMs);
    for (;;) {
      const idx = inbox.findIndex(
        (packet) => packet.type === type && (!predicate || predicate(packet)),
      );
      if (idx >= 0) return inbox.splice(idx, 1)[0];
      await once(wire, 'message', { signal });
    }
  }
  async function expectNone(type, waitMs = 120, predicate = null) {
    await delay(waitMs);
    const found = inbox.find((packet) => packet.type === type && (!predicate || predicate(packet)));
    assert.equal(found, undefined, `Did not expect ${type} packet, got ${JSON.stringify(found)}`);
  }
  const joinPacket = { type: 'join', name };
  if (roomId) joinPacket.roomId = roomId;
  send(joinPacket);
  const welcome = await take('welcome');
  return { wire, inbox, send, take, expectNone, welcome };
}

function createFakeDom() {
  class FakeNode {
    constructor(nodeType, tagName = null) {
      this.nodeType = nodeType;
      this.tagName = tagName;
      this.children = [];
      this.parentNode = null;
      this.dataset = {};
      this.className = '';
      this.attributes = {};
      this.listeners = {};
      this.hidden = false;
      this.value = '';
      this.title = '';
      this.style = {
        props: {},
        setProperty(name, value) {
          this.props[name] = value;
        },
      };
      this.classList = {
        add: (...cls) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.add(c);
          this.className = [...set].join(' ');
        },
        remove: (...cls) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.delete(c);
          this.className = [...set].join(' ');
        },
        contains: (c) => this.className.split(/\s+/).filter(Boolean).includes(c),
      };
      this.textContent = '';
    }
    set innerHTML(_val) {
      throw new Error('innerHTML must never be used');
    }
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    }
    getAttribute(name) {
      return this.attributes[name] ?? null;
    }
    removeAttribute(name) {
      delete this.attributes[name];
    }
    addEventListener(type, fn) {
      this.listeners[type] = fn;
    }
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx !== -1) this.parentNode.children.splice(idx, 1);
      this.parentNode = null;
    }
    replaceChildren(...items) {
      for (const child of this.children) child.parentNode = null;
      this.children = [];
      this.append(...items);
    }
    append(...items) {
      for (const item of items) {
        if (!item) continue;
        if (item.nodeType === 11) {
          for (const child of item.children) {
            child.parentNode = this;
            this.children.push(child);
          }
          item.children = [];
          continue;
        }
        if (item.parentNode) item.remove();
        item.parentNode = this;
        this.children.push(item);
      }
    }
    prepend(...items) {
      const normalized = [];
      for (const item of items) {
        if (!item) continue;
        if (item.parentNode) item.remove();
        item.parentNode = this;
        normalized.push(item);
      }
      this.children.unshift(...normalized);
    }
    insertBefore(item, refNode) {
      if (!item) return item;
      if (item.parentNode) item.remove();
      item.parentNode = this;
      const idx = this.children.indexOf(refNode);
      if (idx === -1) {
        this.children.push(item);
      } else {
        this.children.splice(idx, 0, item);
      }
      return item;
    }
    querySelectorAll(selector) {
      const results = [];
      const match = (node) => {
        const classes = (node.className || '').split(/\s+/).filter(Boolean);
        if (selector === '.chat-time[data-ts]') {
          return classes.includes('chat-time') && node.dataset.ts !== undefined;
        }
        return classes.includes(selector.slice(1));
      };
      const walk = (node) => {
        for (const child of node.children || []) {
          if (match(child)) results.push(child);
          walk(child);
        }
      };
      walk(this);
      return results;
    }
  }
  return {
    createDocumentFragment: () => new FakeNode(11, '#fragment'),
    createElement: (tag) => new FakeNode(1, tag.toLowerCase()),
    createTextNode: (value) => {
      const node = new FakeNode(3, '#text');
      node.text = String(value);
      return node;
    },
  };
}

test('server: replyTo attaches server-verified snapshots across room, nearby, and dm, enforces channel boundaries, and updates history on edit/delete', async (t) => {
  const { origin } = await startServer(t);
  const alice = await connectClient(origin, 'Alice');
  const bob = await connectClient(origin, 'Bob');
  const carol = await connectClient(origin, 'Carol');
  t.after(() => {
    alice.wire.close();
    bob.wire.close();
    carol.wire.close();
  });

  // 1. Room reply with long parent text gets truncated to <= 140 chars
  const longText = `Question: ${'a'.repeat(200)}`;
  alice.send({ type: 'chat', text: longText });
  const parentRoom = await alice.take('chat');
  await bob.take('chat');
  await carol.take('chat');

  await delay(440);
  bob.send({ type: 'chat', text: 'Here is the answer!', replyTo: parentRoom.messageId });
  const replyRoom = await alice.take('chat');
  await bob.take('chat');
  await carol.take('chat');

  assert.ok(replyRoom.replyTo, 'expected replyTo snapshot on room reply');
  assert.equal(replyRoom.replyTo.messageId, parentRoom.messageId);
  assert.equal(replyRoom.replyTo.id, alice.welcome.self.id);
  assert.equal(replyRoom.replyTo.name, 'Alice');
  assert.ok(
    replyRoom.replyTo.text.length <= CHAT_SNIPPET_MAX_LENGTH,
    `expected replyTo snippet <= ${CHAT_SNIPPET_MAX_LENGTH} chars`,
  );
  assert.equal(replyRoom.replyTo.text, truncateChatSnippet(longText, CHAT_SNIPPET_MAX_LENGTH));

  // 2. Nearby reply works within nearby scope
  await delay(440);
  alice.send({ type: 'chat', scope: 'nearby', text: 'Nearby hello' });
  const parentNearby = await alice.take('chat');
  await bob.take('chat');
  await carol.take('chat');

  await delay(440);
  bob.send({
    type: 'chat',
    scope: 'nearby',
    text: 'Nearby reply',
    replyTo: parentNearby.messageId,
  });
  const replyNearby = await alice.take('chat');
  await bob.take('chat');
  await carol.take('chat');
  assert.equal(replyNearby.scope, 'nearby');
  assert.equal(replyNearby.replyTo?.messageId, parentNearby.messageId);
  assert.equal(replyNearby.replyTo?.text, 'Nearby hello');

  // 3. DM reply works between the two participants
  await delay(440);
  alice.send({ type: 'chat', to: bob.welcome.self.id, text: 'Secret DM plan' });
  const parentDm = await alice.take('chat');
  await bob.take('chat');

  await delay(440);
  bob.send({
    type: 'chat',
    to: alice.welcome.self.id,
    text: 'Sounds good!',
    replyTo: parentDm.messageId,
  });
  const replyDm = await alice.take('chat');
  assert.equal(replyDm.dm, true);
  assert.equal(replyDm.replyTo?.messageId, parentDm.messageId);
  assert.equal(replyDm.replyTo?.text, 'Secret DM plan');

  // 4. Cross-scope & unauthorized replyTo is rejected without leaking private text
  await delay(440);
  bob.send({ type: 'chat', text: 'Trying to leak DM in room', replyTo: parentDm.messageId });
  const dmLeakErr = await bob.take('chat_error');
  assert.equal(dmLeakErr.code, 'reply_invalid');
  assert.ok(!dmLeakErr.message.includes('Secret DM plan'));
  await carol.expectNone('chat');

  bob.send({
    type: 'chat',
    text: 'Trying to quote nearby in room',
    replyTo: parentNearby.messageId,
  });
  const nearbyLeakErr = await bob.take('chat_error');
  assert.equal(nearbyLeakErr.code, 'reply_invalid');

  bob.send({
    type: 'chat',
    to: carol.welcome.self.id,
    text: 'Quoting Alice DM to Carol',
    replyTo: parentDm.messageId,
  });
  const wrongDmErr = await bob.take('chat_error');
  assert.equal(wrongDmErr.code, 'reply_invalid');

  // 5. Editing parent updates history replyTo snippet; deleting marks history replyTo deleted
  alice.send({ type: 'chat_edit', messageId: parentRoom.messageId, text: 'Edited question text' });
  await alice.take('chat_edit');
  await bob.take('chat_edit');

  const dave = await connectClient(origin, 'Dave');
  const daveReplyInHistory = dave.welcome.history.find((h) => h.messageId === replyRoom.messageId);
  assert.equal(daveReplyInHistory?.replyTo?.text, 'Edited question text');
  dave.wire.close();
  await delay(50);

  alice.send({ type: 'chat_delete', messageId: parentRoom.messageId });
  await alice.take('chat_delete');

  // Replying to a deleted parent is rejected
  await delay(440);
  bob.send({ type: 'chat', text: 'Late reply to deleted', replyTo: parentRoom.messageId });
  const deletedErr = await bob.take('chat_error');
  assert.equal(deletedErr.code, 'reply_invalid');

  const eve = await connectClient(origin, 'Eve');
  t.after(() => eve.wire.close());
  const eveReplyInHistory = eve.welcome.history.find((h) => h.messageId === replyRoom.messageId);
  assert.equal(eveReplyInHistory?.replyTo?.deleted, true);
  assert.equal(eveReplyInHistory?.replyTo?.text, '');
});

test('server: custom-room host pins up to 5 room messages, syncs welcome/edit/delete, and enforces host & scope guards', async (t) => {
  const { origin } = await startServer(t);
  const roomId = 'pin-studio';
  const host = await connectClient(origin, 'Host', { roomId });
  const guest = await connectClient(origin, 'Guest', { roomId });
  const publicUser = await connectClient(origin, 'PublicUser');
  t.after(() => {
    host.wire.close();
    guest.wire.close();
    publicUser.wire.close();
  });

  assert.equal(host.welcome.roomSettings.isHost, true);
  assert.deepEqual(host.welcome.pinnedMessages, []);

  // Public room visitor cannot pin
  publicUser.send({ type: 'chat', text: 'Public msg' });
  const pubMsg = await publicUser.take('chat');
  publicUser.send({ type: 'chat_pin', messageId: pubMsg.messageId, pinned: true });
  const pubErr = await publicUser.take('chat_error');
  assert.equal(pubErr.code, 'pin_host_only');

  // Send 6 room messages in custom room
  const roomMsgs = [];
  for (let i = 1; i <= 6; i += 1) {
    if (i > 1) await delay(440);
    host.send({ type: 'chat', text: `Agenda item ${i}: ${'x'.repeat(160)}` });
    const msg = await host.take('chat');
    await guest.take('chat');
    roomMsgs.push(msg);
  }

  // Non-host cannot pin
  guest.send({ type: 'chat_pin', messageId: roomMsgs[0].messageId, pinned: true });
  const guestErr = await guest.take('chat_error');
  assert.equal(guestErr.code, 'pin_host_only');

  // Host cannot pin a DM or nearby message
  await delay(440);
  host.send({ type: 'chat', to: guest.welcome.self.id, text: 'Private note' });
  const dmMsg = await host.take('chat');
  await guest.take('chat');
  host.send({ type: 'chat_pin', messageId: dmMsg.messageId, pinned: true });
  const dmPinErr = await host.take('chat_error');
  assert.equal(dmPinErr.code, 'pin_unavailable');

  // Wait for pin token bucket refill before pinning 5 messages
  await delay(600);
  for (let i = 0; i < CHAT_PIN_LIMIT; i += 1) {
    if (i > 0) await delay(550);
    host.send({ type: 'chat_pin', messageId: roomMsgs[i].messageId, pinned: true });
    const hostPin = await host.take('chat_pin');
    const guestPin = await guest.take('chat_pin');
    assert.equal(hostPin.action, 'pin');
    assert.equal(hostPin.messageId, roomMsgs[i].messageId);
    assert.equal(guestPin.pinnedMessages.length, i + 1);
    assert.ok(hostPin.pin.text.length <= CHAT_SNIPPET_MAX_LENGTH);
  }

  // 6th pin hits limit of 5
  await delay(550);
  host.send({ type: 'chat_pin', messageId: roomMsgs[5].messageId, pinned: true });
  const limitErr = await host.take('chat_error');
  assert.equal(limitErr.code, 'pin_limit_reached');

  // Late joiner receives all 5 pinned messages in welcome
  const late = await connectClient(origin, 'LateJoiner', { roomId });
  assert.equal(late.welcome.pinnedMessages.length, CHAT_PIN_LIMIT);
  assert.equal(late.welcome.pinnedMessages[0].messageId, roomMsgs[4].messageId);
  late.wire.close();
  await delay(50);

  // Editing a pinned message updates its text in welcome.pinnedMessages
  host.send({ type: 'chat_edit', messageId: roomMsgs[4].messageId, text: 'Updated agenda #5' });
  await host.take('chat_edit');
  await guest.take('chat_edit');
  const late2 = await connectClient(origin, 'Late2', { roomId });
  t.after(() => late2.wire.close());
  assert.equal(late2.welcome.pinnedMessages[0].text, 'Updated agenda #5');

  // Deleting a pinned message automatically unpins it and broadcasts chat_pin unpin
  host.send({ type: 'chat_delete', messageId: roomMsgs[4].messageId });
  await host.take('chat_delete');
  const autoUnpin = await guest.take('chat_pin');
  assert.equal(autoUnpin.action, 'unpin');
  assert.equal(autoUnpin.messageId, roomMsgs[4].messageId);
  assert.equal(autoUnpin.pinnedMessages.length, CHAT_PIN_LIMIT - 1);

  // Explicit unpin works
  await delay(550);
  host.send({ type: 'chat_pin', messageId: roomMsgs[3].messageId, pinned: false });
  const manualUnpin = await guest.take('chat_pin');
  assert.equal(manualUnpin.action, 'unpin');
  assert.equal(manualUnpin.pinnedMessages.length, CHAT_PIN_LIMIT - 2);
});

test('client store: preserves replyTo, manages ordered pinnedMessages, and propagates edit/delete', () => {
  const store = createChatChannelStore();
  store.addMessage({
    messageId: 'm1',
    id: 'u1',
    name: 'Alice',
    text: 'Agenda link: https://example.com',
    timestamp: 1000,
    scope: 'room',
  });
  store.addMessage({
    messageId: 'm2',
    id: 'u2',
    name: 'Bob',
    text: 'Thanks!',
    timestamp: 2000,
    scope: 'room',
    replyTo: {
      messageId: 'm1',
      id: 'u1',
      name: 'Alice',
      text: 'Agenda link: https://example.com',
    },
  });

  assert.equal(store.getMessageById('m2').replyTo.messageId, 'm1');

  store.setPinnedMessages([
    {
      messageId: 'm1',
      id: 'u1',
      name: 'Alice',
      text: 'Agenda link: https://example.com',
      ts: 1000,
    },
  ]);
  assert.equal(store.getPinnedMessages().length, 1);
  assert.equal(store.isMessagePinned('m1'), true);

  // Edit updates both pinned text and quoting message snapshot
  const editRes = store.editMessage('m1', { text: 'Updated agenda link', editedAt: 3000 });
  assert.deepEqual(editRes.affectedReplyIds, ['m2']);
  assert.equal(editRes.pinUpdated, true);
  assert.equal(store.getPinnedMessages()[0].text, 'Updated agenda link');
  assert.equal(store.getMessageById('m2').replyTo.text, 'Updated agenda link');

  // Delete removes pin and marks quoting message deleted
  const delRes = store.deleteMessage('m1');
  assert.deepEqual(delRes.affectedReplyIds, ['m2']);
  assert.equal(delRes.pinUpdated, true);
  assert.equal(store.getPinnedMessages().length, 0);
  assert.equal(store.getMessageById('m2').replyTo.deleted, true);
  assert.equal(store.getMessageById('m2').replyTo.text, '');

  // applyPinUpdate supports pin & unpin and respects cap of 5
  for (let i = 1; i <= 6; i += 1) {
    store.applyPinUpdate({
      action: 'pin',
      messageId: `p${i}`,
      pin: { messageId: `p${i}`, id: 'u1', name: 'Alice', text: `Pin ${i}`, ts: i * 100 },
    });
  }
  assert.equal(store.getPinnedMessages().length, CHAT_PIN_LIMIT);
  assert.equal(store.getPinnedMessages()[0].messageId, 'p6');
  store.applyPinUpdate({ action: 'unpin', messageId: 'p6' });
  assert.equal(store.getPinnedMessages().length, CHAT_PIN_LIMIT - 1);

  store.reset();
  assert.equal(store.getPinnedMessages().length, 0);
});

test('client renderer: shows Reply on all channels, renders inline quote & deleted placeholder, shows host Pin/Unpin on room messages, and refreshes locale', () => {
  const prevLocale = getLocale();
  setLocale('en');
  try {
    const doc = createFakeDom();
    const chatLog = doc.createElement('ol');
    const roomLine = doc.createElement('li');
    const unpinnedRoomLine = doc.createElement('li');
    const nearbyLine = doc.createElement('li');
    chatLog.append(roomLine, unpinnedRoomLine, nearbyLine);

    const quotedReplies = [];
    const jumped = [];
    const pinToggles = [];

    populateChatLine(
      roomLine,
      {
        messageId: 'room-2',
        id: 'u2',
        name: 'Bob',
        color: '#4ad8c8',
        text: 'See you at the plaza!',
        timestamp: 1_700_000_000_000,
        scope: 'room',
        replyTo: {
          messageId: 'room-1',
          id: 'u1',
          name: 'Alice',
          text: 'Where are we meeting?',
        },
      },
      {
        selfId: 'host-1',
        selfName: 'Host',
        isHost: true,
        isMessagePinned: (id) => id === 'room-2',
        t: realT,
        formatChatTime: () => '2:00 PM',
        onQuoteReply: (entry) => quotedReplies.push(entry.messageId),
        onJumpToMessage: (id, meta) => jumped.push({ id, ...meta }),
        onTogglePin: (id, next) => pinToggles.push({ id, next }),
        doc,
      },
    );

    const quoteBtn = roomLine.querySelectorAll('.chat-reply-quote')[0];
    assert.ok(quoteBtn, 'expected clickable .chat-reply-quote');
    assert.ok(
      quoteBtn.classList.contains('target-min'),
      'expected .chat-reply-quote to include .target-min',
    );
    assert.equal(
      quoteBtn.getAttribute('aria-label'),
      'Alice Where are we meeting?, jump to quoted message',
    );
    quoteBtn.listeners.click({ stopPropagation() {} });
    assert.deepEqual(jumped, [{ id: 'room-1', deleted: false }]);

    const replyBtn = roomLine.querySelectorAll('.chat-reply-btn')[0];
    assert.ok(replyBtn, 'expected .chat-reply-btn on room message');
    replyBtn.listeners.click({ stopPropagation() {} });
    assert.deepEqual(quotedReplies, ['room-2']);

    const pinBtn = roomLine.querySelectorAll('.chat-pin-btn')[0];
    assert.ok(pinBtn, 'expected .chat-pin-btn for room host');
    assert.equal(pinBtn.textContent, 'Pin');
    assert.equal(pinBtn.getAttribute('aria-label'), 'Pin message');
    assert.equal(pinBtn.title, 'Pin message');
    assert.equal(pinBtn.getAttribute('aria-pressed'), 'true');
    pinBtn.listeners.click({ detail: 1, stopPropagation() {} });
    assert.deepEqual(pinToggles, [{ id: 'room-2', next: false }]);

    // Unpinned room message keeps the same constant Pin label with aria-pressed="false"
    populateChatLine(
      unpinnedRoomLine,
      {
        messageId: 'room-3',
        id: 'u1',
        name: 'Alice',
        color: '#f5b971',
        text: 'Bringing hot cocoa!',
        timestamp: 1_700_000_001_000,
        scope: 'room',
      },
      {
        selfId: 'host-1',
        selfName: 'Host',
        isHost: true,
        isMessagePinned: (id) => id === 'room-2',
        t: realT,
        formatChatTime: () => '2:01 PM',
        onQuoteReply: (entry) => quotedReplies.push(entry.messageId),
        onJumpToMessage: (id, meta) => jumped.push({ id, ...meta }),
        onTogglePin: (id, next) => pinToggles.push({ id, next }),
        doc,
      },
    );

    const unpinnedPinBtn = unpinnedRoomLine.querySelectorAll('.chat-pin-btn')[0];
    assert.ok(unpinnedPinBtn, 'expected .chat-pin-btn for unpinned room message');
    assert.equal(unpinnedPinBtn.textContent, 'Pin');
    assert.equal(unpinnedPinBtn.getAttribute('aria-label'), 'Pin message');
    assert.equal(unpinnedPinBtn.title, 'Pin message');
    assert.equal(unpinnedPinBtn.getAttribute('aria-pressed'), 'false');
    unpinnedPinBtn.listeners.click({ detail: 1, stopPropagation() {} });
    assert.deepEqual(pinToggles, [
      { id: 'room-2', next: false },
      { id: 'room-3', next: true },
    ]);

    // Nearby message shows Reply and deleted quote placeholder, but NO Pin button even for host
    populateChatLine(
      nearbyLine,
      {
        messageId: 'near-2',
        id: 'u2',
        name: 'Bob',
        color: '#4ad8c8',
        text: 'Following up nearby',
        timestamp: 1_700_000_000_000,
        scope: 'nearby',
        replyTo: {
          messageId: 'near-1',
          id: 'u1',
          name: 'Alice',
          text: '',
          deleted: true,
        },
      },
      {
        selfId: 'host-1',
        selfName: 'Host',
        isHost: true,
        t: realT,
        formatChatTime: () => '2:00 PM',
        onQuoteReply: (entry) => quotedReplies.push(entry.messageId),
        onJumpToMessage: (id, meta) => jumped.push({ id, ...meta }),
        onTogglePin: (id, next) => pinToggles.push({ id, next }),
        doc,
      },
    );

    assert.equal(nearbyLine.querySelectorAll('.chat-reply-btn').length, 1);
    assert.equal(nearbyLine.querySelectorAll('.chat-pin-btn').length, 0);
    const deletedQuote = nearbyLine.querySelectorAll('.chat-reply-quote')[0];
    assert.ok(
      deletedQuote.classList.contains('target-min'),
      'expected deleted .chat-reply-quote to include .target-min',
    );
    assert.ok(deletedQuote.classList.contains('is-deleted'));
    assert.equal(deletedQuote.getAttribute('aria-label'), null);
    assert.equal(
      deletedQuote.querySelectorAll('.chat-reply-quote-text')[0].textContent,
      'Original message deleted',
    );

    // Empty-author quote omits author element and avoids stray punctuation in aria-label
    const emptyAuthorLine = doc.createElement('li');
    chatLog.append(emptyAuthorLine);
    populateChatLine(
      emptyAuthorLine,
      {
        messageId: 'room-3',
        id: 'u2',
        name: 'Bob',
        color: '#4ad8c8',
        text: 'Noted!',
        timestamp: 1_700_000_000_000,
        scope: 'room',
        replyTo: {
          messageId: 'room-0',
          id: 'u0',
          name: '',
          text: 'Plazas open at dusk',
        },
      },
      {
        selfId: 'host-1',
        selfName: 'Host',
        isHost: true,
        t: realT,
        formatChatTime: () => '2:00 PM',
        doc,
      },
    );
    const emptyAuthorQuote = emptyAuthorLine.querySelectorAll('.chat-reply-quote')[0];
    assert.equal(emptyAuthorQuote.querySelectorAll('.chat-reply-quote-author').length, 0);
    assert.equal(
      emptyAuthorQuote.getAttribute('aria-label'),
      'Plazas open at dusk, jump to quoted message',
    );

    // Simulate a stale aria-label on deletedQuote before locale refresh to ensure removal
    deletedQuote.setAttribute('aria-label', 'Stale deleted label');

    // Locale refresh switches Pin label and deleted quote placeholder to Korean while preserving aria-pressed
    setLocale('ko');
    refreshChatLogLocale(chatLog, {
      t: realT,
      formatChatTime: () => '오후 2:00',
      locale: 'ko',
    });
    assert.equal(pinBtn.textContent, '고정');
    assert.equal(pinBtn.getAttribute('aria-label'), '메시지 고정');
    assert.equal(pinBtn.title, '메시지 고정');
    assert.equal(pinBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(unpinnedPinBtn.textContent, '고정');
    assert.equal(unpinnedPinBtn.getAttribute('aria-label'), '메시지 고정');
    assert.equal(unpinnedPinBtn.title, '메시지 고정');
    assert.equal(unpinnedPinBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(
      quoteBtn.getAttribute('aria-label'),
      'Alice Where are we meeting?, 인용 메시지로 이동',
    );
    assert.equal(
      emptyAuthorQuote.getAttribute('aria-label'),
      'Plazas open at dusk, 인용 메시지로 이동',
    );
    assert.equal(deletedQuote.getAttribute('aria-label'), null);
    assert.equal(
      deletedQuote.querySelectorAll('.chat-reply-quote-text')[0].textContent,
      '삭제된 원본 메시지입니다',
    );
  } finally {
    setLocale(prevLocale);
  }
});

test('pinned messages bar buttons satisfy WCAG 2.2 SC 2.5.3 Label in Name in EN and KO', () => {
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const extractFunction = (name) => {
    const re = new RegExp(`function ${name}\\([\\s\\S]*?\\n {2}\\}`);
    const match = hudSrc.match(re);
    assert.ok(match, `expected function ${name}() in src/hud-session.js`);
    return match[0];
  };

  const doc = createFakeDom();
  const chatBody = doc.createElement('div');
  const chatTabpanel = doc.createElement('div');
  const chatLog = doc.createElement('ol');
  const chatInput = doc.createElement('input');
  chatBody.append(chatTabpanel);

  let pins = [];
  const sandbox = {
    document: doc,
    chatBody,
    chatTabpanel,
    chatLog,
    chatInput,
    chatPinnedBar: null,
    chatPinnedJumpLatest: null,
    chatPinnedBadge: null,
    chatPinnedLatestText: null,
    chatPinnedUnpinLatest: null,
    chatPinnedToggle: null,
    chatPinnedList: null,
    pinnedBarExpanded: false,
    roomSettings: { isHost: true },
    chatChannels: {
      getPinnedMessages: () => pins,
    },
    t: realT,
    preserveFocusAcrossUpdate: (_container, update) => update(),
    findAdjacentEntry,
    restoreFocusBeforeHide: () => {},
    jumpToChatMessage: () => {},
    sendChatPin: () => {},
  };

  vm.runInNewContext(
    [
      extractFunction('ensurePinnedBarDom'),
      extractFunction('renderPinnedMessagesBar'),
      'function setPinnedBarExpanded(val) { pinnedBarExpanded = val; }',
    ].join('\n'),
    sandbox,
  );

  const prevLocale = getLocale();
  try {
    pins = [
      { messageId: 'p2', id: 'u2', name: 'Alice', text: 'Meet at the plaza', ts: 2000 },
      { messageId: 'p1', id: 'u1', name: '', text: 'Parade starts at 8', ts: 1000 },
    ];

    for (const [locale, expected] of [
      [
        'en',
        {
          latestVisible: 'Pinned Alice: Meet at the plaza',
          latestAria: 'Pinned Alice: Meet at the plaza, jump to pinned message',
          toggleCountText: '2 pinned',
          toggleExpandAria: '2 pinned, show all messages',
          toggleCollapseAria: '2 pinned, collapse list',
          item0Visible: 'Alice: Meet at the plaza',
          item0Aria: 'Alice: Meet at the plaza, jump to pinned message',
          item1Visible: 'Parade starts at 8',
          item1Aria: 'Parade starts at 8, jump to pinned message',
        },
      ],
      [
        'ko',
        {
          latestVisible: '고정됨 Alice: Meet at the plaza',
          latestAria: '고정됨 Alice: Meet at the plaza, 고정 메시지로 이동',
          toggleCountText: '고정 2개',
          toggleExpandAria: '고정 2개, 모두 보기',
          toggleCollapseAria: '고정 2개, 접기',
          item0Visible: 'Alice: Meet at the plaza',
          item0Aria: 'Alice: Meet at the plaza, 고정 메시지로 이동',
          item1Visible: 'Parade starts at 8',
          item1Aria: 'Parade starts at 8, 고정 메시지로 이동',
        },
      ],
    ]) {
      setLocale(locale);
      sandbox.setPinnedBarExpanded(false);
      sandbox.renderPinnedMessagesBar();

      const latestVisible =
        `${sandbox.chatPinnedBadge.textContent} ${sandbox.chatPinnedLatestText.textContent}`.trim();
      assert.equal(latestVisible, expected.latestVisible);
      const latestAria = sandbox.chatPinnedJumpLatest.getAttribute('aria-label');
      assert.equal(latestAria, expected.latestAria);
      assert.ok(latestAria.startsWith(latestVisible));

      assert.equal(sandbox.chatPinnedToggle.textContent, `${expected.toggleCountText} ▾`);
      const expandAria = sandbox.chatPinnedToggle.getAttribute('aria-label');
      assert.equal(expandAria, expected.toggleExpandAria);
      assert.ok(expandAria.startsWith(expected.toggleCountText));

      sandbox.setPinnedBarExpanded(true);
      sandbox.renderPinnedMessagesBar();

      assert.equal(sandbox.chatPinnedToggle.textContent, `${expected.toggleCountText} ▴`);
      const collapseAria = sandbox.chatPinnedToggle.getAttribute('aria-label');
      assert.equal(collapseAria, expected.toggleCollapseAria);
      assert.ok(collapseAria.startsWith(expected.toggleCountText));

      const itemJumpBtns = sandbox.chatPinnedList.querySelectorAll('.chat-pinned-item-jump');
      assert.equal(itemJumpBtns.length, 2);
      const getBtnText = (btn) => btn.children.map((child) => child.textContent).join('');

      assert.equal(getBtnText(itemJumpBtns[0]), expected.item0Visible);
      assert.equal(itemJumpBtns[0].getAttribute('aria-label'), expected.item0Aria);
      assert.ok(itemJumpBtns[0].getAttribute('aria-label').startsWith(expected.item0Visible));

      assert.equal(getBtnText(itemJumpBtns[1]), expected.item1Visible);
      assert.equal(itemJumpBtns[1].getAttribute('aria-label'), expected.item1Aria);
      assert.ok(itemJumpBtns[1].getAttribute('aria-label').startsWith(expected.item1Visible));
    }

    // Empty-author latest pin avoids stray colon in visible text and aria-label
    pins = [{ messageId: 'p1', id: 'u1', name: '', text: 'Parade starts at 8', ts: 1000 }];
    setLocale('en');
    sandbox.renderPinnedMessagesBar();
    assert.equal(sandbox.chatPinnedLatestText.textContent, 'Parade starts at 8');
    assert.equal(
      sandbox.chatPinnedJumpLatest.getAttribute('aria-label'),
      'Pinned Parade starts at 8, jump to pinned message',
    );
    setLocale('ko');
    sandbox.renderPinnedMessagesBar();
    assert.equal(
      sandbox.chatPinnedJumpLatest.getAttribute('aria-label'),
      '고정됨 Parade starts at 8, 고정 메시지로 이동',
    );
  } finally {
    setLocale(prevLocale);
  }
});

function createInteractiveMockDocument() {
  class MockElement {
    constructor(tagName, ownerDocument) {
      this.nodeType = 1;
      this.tagName = tagName.toUpperCase();
      this.ownerDocument = ownerDocument;
      this.children = [];
      this.parentElement = null;
      this.dataset = {};
      this.className = '';
      this.attributes = {};
      this.listeners = {};
      this.hidden = false;
      this.disabled = false;
      this.inert = false;
      this.textContent = '';
      this.offsetWidth = 100;
      this.focusCalls = [];
      this.scrollCalls = [];
      this.style = {
        props: {},
        setProperty(name, value) {
          this.props[name] = value;
        },
      };
      this.classList = {
        add: (...cls) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.add(c);
          this.className = [...set].join(' ');
        },
        remove: (...cls) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.delete(c);
          this.className = [...set].join(' ');
        },
        contains: (c) => this.className.split(/\s+/).filter(Boolean).includes(c),
      };
    }
    get isConnected() {
      let cur = this;
      while (cur) {
        if (cur === this.ownerDocument.body) return true;
        cur = cur.parentElement;
      }
      return false;
    }
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    }
    getAttribute(name) {
      return this.attributes[name] ?? null;
    }
    removeAttribute(name) {
      delete this.attributes[name];
    }
    addEventListener(type, fn) {
      this.listeners[type] = fn;
    }
    contains(target) {
      if (!target) return false;
      if (target === this) return true;
      return this.children.some((child) => child.contains?.(target));
    }
    matches(selector) {
      if (selector.startsWith('.')) {
        return this.classList.contains(selector.slice(1));
      }
      if (selector.startsWith('#')) {
        return this.id === selector.slice(1);
      }
      return this.tagName.toLowerCase() === selector.toLowerCase();
    }
    closest(selector) {
      let cur = this;
      while (cur) {
        if (cur.matches?.(selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    remove() {
      if (!this.parentElement) return;
      const idx = this.parentElement.children.indexOf(this);
      if (idx !== -1) this.parentElement.children.splice(idx, 1);
      this.parentElement = null;
      if (this.ownerDocument.activeElement && this.contains(this.ownerDocument.activeElement)) {
        this.ownerDocument.activeElement = this.ownerDocument.body;
      }
    }
    replaceChildren(...items) {
      for (const child of [...this.children]) {
        child.parentElement = null;
        if (
          this.ownerDocument.activeElement &&
          child.contains?.(this.ownerDocument.activeElement)
        ) {
          this.ownerDocument.activeElement = this.ownerDocument.body;
        }
      }
      this.children = [];
      this.append(...items);
    }
    append(...items) {
      for (const item of items) {
        if (!item) continue;
        if (item.nodeType === 11) {
          for (const child of [...item.children]) {
            child.parentElement = this;
            this.children.push(child);
          }
          item.children = [];
          continue;
        }
        if (item.parentElement) item.remove();
        item.parentElement = this;
        this.children.push(item);
      }
    }
    querySelectorAll(selector) {
      const results = [];
      const walk = (node) => {
        for (const child of node.children || []) {
          if (child.matches?.(selector)) results.push(child);
          walk(child);
        }
      };
      walk(this);
      return results;
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] ?? null;
    }
    focus(options) {
      this.focusCalls.push(options);
      this.ownerDocument.activeElement = this;
    }
    scrollIntoView(options) {
      this.scrollCalls.push(options);
    }
  }

  const doc = {
    body: null,
    activeElement: null,
    createElement(tag) {
      return new MockElement(tag, doc);
    },
    createDocumentFragment() {
      const frag = new MockElement('#fragment', doc);
      frag.nodeType = 11;
      return frag;
    },
    createTextNode(value) {
      const text = new MockElement('#text', doc);
      text.nodeType = 3;
      text.text = String(value);
      return text;
    },
    contains(node) {
      return Boolean(doc.body?.contains(node));
    },
  };
  doc.body = new MockElement('body', doc);
  doc.activeElement = doc.body;
  return doc;
}

test('HUD renderPinnedMessagesBar preserves focus across expanded pin updates, last-item unpin, and 2->1 collapse', () => {
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const fnMatch = hudSrc.match(/function renderPinnedMessagesBar\(\) \{[\s\S]*?\n {2}\}/);
  assert.ok(fnMatch, 'Expected renderPinnedMessagesBar() in src/hud-session.js');

  const doc = createInteractiveMockDocument();
  const chatPinnedBar = doc.createElement('div');
  const chatPinnedBadge = doc.createElement('span');
  const chatPinnedLatestText = doc.createElement('span');
  const chatPinnedJumpLatest = doc.createElement('button');
  const chatPinnedUnpinLatest = doc.createElement('button');
  const chatPinnedToggle = doc.createElement('button');
  const chatPinnedList = doc.createElement('ol');
  const chatLog = doc.createElement('ol');
  const chatInput = doc.createElement('input');
  chatPinnedJumpLatest.append(chatPinnedBadge, chatPinnedLatestText);
  chatPinnedBar.append(
    chatPinnedJumpLatest,
    chatPinnedUnpinLatest,
    chatPinnedToggle,
    chatPinnedList,
  );
  doc.body.append(chatPinnedBar, chatLog, chatInput);

  const store = createChatChannelStore();
  store.setPinnedMessages([
    { messageId: 'p3', id: 'u1', name: 'Alice', text: 'Pin 3', ts: 300 },
    { messageId: 'p2', id: 'u2', name: 'Bob', text: 'Pin 2', ts: 200 },
    { messageId: 'p1', id: 'u3', name: 'Carol', text: 'Pin 1', ts: 100 },
  ]);

  const unpinnedCalls = [];
  const jumpedCalls = [];

  const harness = new Function(
    'document',
    'chatChannels',
    'roomSettings',
    'chatPinnedBar',
    'chatPinnedBadge',
    'chatPinnedLatestText',
    'chatPinnedJumpLatest',
    'chatPinnedUnpinLatest',
    'chatPinnedToggle',
    'chatPinnedList',
    'chatLog',
    'chatInput',
    't',
    'preserveFocusAcrossUpdate',
    'restoreFocusBeforeHide',
    'findAdjacentEntry',
    'sendChatPin',
    'jumpToChatMessage',
    `
    let pinnedBarExpanded = true;
    function ensurePinnedBarDom() {}
    ${fnMatch[0]}
    return {
      render: renderPinnedMessagesBar,
      setExpanded: (v) => { pinnedBarExpanded = v; },
      isExpanded: () => pinnedBarExpanded,
    };
    `,
  )(
    doc,
    store,
    { isHost: true },
    chatPinnedBar,
    chatPinnedBadge,
    chatPinnedLatestText,
    chatPinnedJumpLatest,
    chatPinnedUnpinLatest,
    chatPinnedToggle,
    chatPinnedList,
    chatLog,
    chatInput,
    realT,
    preserveFocusAcrossUpdate,
    restoreFocusBeforeHide,
    findAdjacentEntry,
    (id, next) => unpinnedCalls.push({ id, next }),
    (id) => jumpedCalls.push(id),
  );

  // Initial expanded render with 3 pins
  harness.render();
  assert.equal(chatPinnedList.hidden, false);
  assert.equal(chatPinnedList.children.length, 3);

  // 1. Focus p2's unpin button and re-render with an added pin (p4) -> focus stays on p2's unpin button
  const p2Item = chatPinnedList.children[1];
  const p2Unpin = p2Item.querySelector('.chat-pinned-unpin');
  p2Unpin.focus();
  assert.equal(doc.activeElement, p2Unpin);

  store.applyPinUpdate({
    action: 'pin',
    messageId: 'p4',
    pin: { messageId: 'p4', id: 'u4', name: 'Dave', text: 'Pin 4', ts: 400 },
  });
  harness.render();
  assert.equal(chatPinnedList.children.length, 4);
  assert.equal(doc.activeElement.classList.contains('chat-pinned-unpin'), true);
  assert.equal(doc.activeElement.closest('.chat-pinned-item')?.dataset.messageId, 'p2');
  assert.equal(doc.activeElement.isConnected, true);

  // 2. Unpinning the last item (p1) moves focus backward to the new last item (p2)
  const p1Item = chatPinnedList.children[3];
  const p1Unpin = p1Item.querySelector('.chat-pinned-unpin');
  p1Unpin.focus();
  store.applyPinUpdate({ action: 'unpin', messageId: 'p1' });
  harness.render();
  assert.equal(chatPinnedList.children.length, 3);
  assert.equal(doc.activeElement.classList.contains('chat-pinned-unpin'), true);
  assert.equal(doc.activeElement.closest('.chat-pinned-item')?.dataset.messageId, 'p2');

  // 3. Unpinning middle item (p3) while focused on its jump button moves focus forward to p2's jump button
  const p3Jump = chatPinnedList.children[1].querySelector('.chat-pinned-item-jump');
  p3Jump.focus();
  store.applyPinUpdate({ action: 'unpin', messageId: 'p3' });
  harness.render();
  assert.equal(chatPinnedList.children.length, 2);
  assert.equal(doc.activeElement.classList.contains('chat-pinned-item-jump'), true);
  assert.equal(doc.activeElement.closest('.chat-pinned-item')?.dataset.messageId, 'p2');

  // 4. Unpinning from 2 pins down to 1 collapses list and toggle, falling back to chatPinnedJumpLatest
  const remainingUnpin = chatPinnedList.children[1].querySelector('.chat-pinned-unpin');
  remainingUnpin.focus();
  store.applyPinUpdate({ action: 'unpin', messageId: 'p2' });
  harness.render();
  assert.equal(harness.isExpanded(), false);
  assert.equal(chatPinnedList.hidden, true);
  assert.equal(chatPinnedToggle.hidden, true);
  assert.equal(doc.activeElement, chatPinnedJumpLatest);
});

test('HUD jumpToChatMessage transfers focus after search clear, tab switch, tombstone target, and missing line rerender', () => {
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const fnMatch = hudSrc.match(/function jumpToChatMessage\([\s\S]*?\n {2}\}/);
  assert.ok(fnMatch, 'Expected jumpToChatMessage() in src/hud-session.js');

  const doc = createInteractiveMockDocument();
  const chatLog = doc.createElement('ol');
  chatLog.setAttribute('tabindex', '0');
  const chatInput = doc.createElement('input');
  const pinnedJumpBtn = doc.createElement('button');
  doc.body.append(pinnedJumpBtn, chatLog, chatInput);

  const store = createChatChannelStore();
  store.addMessage({
    messageId: 'm1',
    id: 'u1',
    name: 'Alice',
    text: 'Original room question',
    timestamp: 1000,
    scope: 'room',
  });
  store.addMessage({
    messageId: 'm2',
    id: 'u2',
    name: 'Bob',
    text: 'Quoted reply in room',
    timestamp: 2000,
    scope: 'room',
    replyTo: { messageId: 'm1', id: 'u1', name: 'Alice', text: 'Original room question' },
  });
  store.addMessage({
    messageId: 'm3',
    id: 'u3',
    name: 'Carol',
    text: 'Deleted soon',
    timestamp: 3000,
    scope: 'room',
  });
  store.deleteMessage('m3');

  let activeTab = 'nearby';
  let chatQuery = 'Quoted';
  let chatLogDirty = false;
  let cancelScrollCalls = 0;
  let rerenderCount = 0;
  let dropTargetLineOnRerender = false;
  const linesById = new Map();
  const announcements = [];
  const statuses = [];

  function renderLines() {
    rerenderCount += 1;
    linesById.clear();
    chatLog.replaceChildren();
    for (const entry of store.getMessages('all')) {
      if (dropTargetLineOnRerender && entry.messageId === 'm1') continue;
      if (activeTab !== 'all' && entry.channel !== activeTab) continue;
      const line = doc.createElement('li');
      line.dataset.messageId = entry.messageId;
      populateChatLine(line, entry, {
        selfId: 'self-1',
        selfName: 'Self',
        isHost: false,
        t: realT,
        formatChatTime: () => '2:00 PM',
        onQuoteReply: () => {},
        onJumpToMessage: () => {},
        doc,
      });
      linesById.set(entry.messageId, line);
      chatLog.append(line);
    }
  }

  // Start with a quote button focused inside chatLog while search is active and tab is mismatched
  const staleLine = doc.createElement('li');
  const staleQuoteBtn = doc.createElement('button');
  staleQuoteBtn.className = 'chat-reply-quote';
  staleLine.append(staleQuoteBtn);
  chatLog.append(staleLine);
  staleQuoteBtn.focus();

  const jump = new Function(
    'document',
    'window',
    'chatChannels',
    'chatTabsController',
    'chatLog',
    'chatInput',
    'motion',
    't',
    'announcer',
    'showChatStatus',
    'setChatOpen',
    'clearChatSearch',
    'applyChatTabSelection',
    'renderChatLogForActiveTab',
    'findRenderedChatLineById',
    'cancelScheduledChatScroll',
    'findFocusableChatLineControl',
    'focusElement',
    'getChatQuery',
    'getChatLogDirty',
    `
    let chatJumpHighlightedLine = null;
    let chatJumpHighlightTimer = null;
    const chatQueryRef = { get value() { return getChatQuery(); } };
    const chatLogDirtyRef = { get value() { return getChatLogDirty(); } };
    ${fnMatch[0]
      .replaceAll(
        "typeof chatQuery === 'string' && chatQuery.trim()",
        "typeof chatQueryRef.value === 'string' && chatQueryRef.value.trim()",
      )
      .replaceAll('else if (chatLogDirty)', 'else if (chatLogDirtyRef.value)')}
    return jumpToChatMessage;
    `,
  )(
    doc,
    { matchMedia: () => ({ matches: true }) },
    {
      getMessageById: (id) => store.getMessageById(id),
      getActiveTab: () => activeTab,
    },
    {
      setActiveTab: (tab) => {
        activeTab = tab;
      },
    },
    chatLog,
    chatInput,
    { paused: true },
    realT,
    {
      announcePolite: (msg) => announcements.push(msg),
    },
    (msg) => statuses.push(msg),
    () => {},
    () => {
      chatQuery = '';
      renderLines();
    },
    (tab) => {
      activeTab = tab;
      renderLines();
    },
    () => {
      chatLogDirty = false;
      renderLines();
    },
    (id) => linesById.get(id) ?? null,
    () => {
      cancelScrollCalls += 1;
    },
    findFocusableChatLineControl,
    focusElement,
    () => chatQuery,
    () => chatLogDirty,
  );

  // 1. Cross-tab + search-cleared quote jump cancels pending scroll rAF and focuses target line's control with preventScroll: true
  const jumpedOk = jump('m1');
  assert.equal(jumpedOk, true);
  assert.equal(chatQuery, '');
  assert.equal(activeTab, 'room');
  assert.ok(rerenderCount >= 1);
  assert.equal(cancelScrollCalls, 1);
  const m1Line = linesById.get('m1');
  assert.ok(m1Line);
  assert.equal(m1Line.scrollCalls.length, 1);
  assert.equal(m1Line.classList.contains('is-jump-highlight'), true);
  assert.equal(m1Line.contains(doc.activeElement), true);
  assert.notEqual(doc.activeElement, m1Line);
  assert.deepEqual(doc.activeElement.focusCalls.at(-1), { preventScroll: true });

  // 2. Pinned-bar jump transfers focus from pinned header to target message control
  pinnedJumpBtn.focus();
  assert.equal(doc.activeElement, pinnedJumpBtn);
  assert.equal(jump('m2'), true);
  const m2Line = linesById.get('m2');
  assert.equal(m2Line.contains(doc.activeElement), true);
  assert.deepEqual(doc.activeElement.focusCalls.at(-1), { preventScroll: true });

  // 3. Jumping to a deleted tombstone (no focusable child controls) sets tabindex="-1" and focuses line itself
  const m3Line = linesById.get('m3');
  assert.ok(m3Line);
  assert.equal(findFocusableChatLineControl(m3Line, doc), null);
  assert.equal(jump('m3'), true);
  assert.equal(m3Line.getAttribute('tabindex'), '-1');
  assert.equal(doc.activeElement, m3Line);
  assert.deepEqual(m3Line.focusCalls.at(-1), { preventScroll: true });

  // 4. Missing line after a rerender detaches focused chatLog button restores focus to chatLog
  const quoteInM2 = m2Line.querySelector('.chat-reply-quote');
  assert.ok(quoteInM2);
  quoteInM2.focus();
  chatLogDirty = true;
  dropTargetLineOnRerender = true;
  assert.equal(jump('m1'), false);
  assert.equal(doc.activeElement, chatLog);
  assert.deepEqual(chatLog.focusCalls.at(-1), { preventScroll: true });
  assert.ok(statuses.length >= 1);
});
