import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { CHAT_EDIT_WINDOW_MS } from '../shared/chat-reactions.js';
import { createChatChannelStore } from '../src/chat-channels.js';
import {
  findAdjacentChatLineControl,
  findFocusableChatLineControl,
  populateChatLine,
  refreshChatLogLocale,
} from '../src/chat-format.js';
import { getLocale, t as realT, setLocale } from '../src/i18n.js';
import { joinRoomClient, startRoomServer } from './helpers/room-ws-harness.js';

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
      this.focused = false;
      this.selected = false;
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
    focus() {
      this.focused = true;
    }
    select() {
      this.selected = true;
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

test('server: author edits Room, Nearby, and DM messages within window and history replays edited text', async (t) => {
  const { origin } = await startRoomServer(t);
  const alice = await joinRoomClient(t, origin, 'Alice');
  const bob = await joinRoomClient(t, origin, 'Bob');
  t.after(() => {
    alice.ws.close();
    bob.ws.close();
  });

  // Room edit
  alice.send({ type: 'chat', text: 'Helo plaza' });
  const roomMsg = await alice.nextPacket('chat');
  await bob.nextPacket('chat');

  alice.send({ type: 'chat_edit', messageId: roomMsg.messageId, text: 'Hello plaza!' });
  const aliceEdit = await alice.nextPacket('chat_edit');
  const bobEdit = await bob.nextPacket('chat_edit');
  assert.equal(aliceEdit.messageId, roomMsg.messageId);
  assert.equal(aliceEdit.text, 'Hello plaza!');
  assert.equal(typeof aliceEdit.editedAt, 'number');
  assert.equal(bobEdit.text, 'Hello plaza!');

  // Non-author edit rejected
  bob.send({ type: 'chat_edit', messageId: roomMsg.messageId, text: 'Hacked' });
  await alice.expectNone('chat_edit');

  // Late joiner gets edited text in welcome.history
  const carol = await joinRoomClient(t, origin, 'Carol');
  t.after(() => carol.ws.close());
  const replayed = carol.welcome.history.find((h) => h.messageId === roomMsg.messageId);
  assert.ok(replayed, 'expected edited message in welcome.history');
  assert.equal(replayed.text, 'Hello plaza!');
  assert.equal(replayed.editedAt, aliceEdit.editedAt);

  // Nearby edit
  await delay(450);
  alice.send({ type: 'chat', scope: 'nearby', text: 'Near typo' });
  const nearbyMsg = await alice.nextPacket('chat');
  await bob.nextPacket('chat');
  alice.send({ type: 'chat_edit', messageId: nearbyMsg.messageId, text: 'Near fixed' });
  const nearbyEditBob = await bob.nextPacket('chat_edit');
  assert.equal(nearbyEditBob.messageId, nearbyMsg.messageId);
  assert.equal(nearbyEditBob.text, 'Near fixed');

  // DM edit
  await delay(450);
  alice.send({ type: 'chat', to: bob.welcome.self.id, text: 'DM typo' });
  const dmMsg = await alice.nextPacket('chat');
  await bob.nextPacket('chat');
  alice.send({ type: 'chat_edit', messageId: dmMsg.messageId, text: 'DM fixed' });
  const dmEditBob = await bob.nextPacket('chat_edit');
  assert.equal(dmEditBob.messageId, dmMsg.messageId);
  assert.equal(dmEditBob.text, 'DM fixed');
  await carol.expectNone((p) => p.type === 'chat_edit' && p.messageId === dmMsg.messageId, 100);
});

test('server: chat_edit returns chat_error edit_window_expired after window expires', async (t) => {
  assert.equal(CHAT_EDIT_WINDOW_MS, 900_000);
  const { origin } = await startRoomServer(t, { chatEditWindowMs: 40 });
  const alice = await joinRoomClient(t, origin, 'Alice');
  t.after(() => alice.ws.close());

  alice.send({ type: 'chat', text: 'Old message' });
  const msg = await alice.nextPacket('chat');

  await delay(70);
  alice.send({ type: 'chat_edit', messageId: msg.messageId, text: 'Too late' });
  const err = await alice.nextPacket('chat_error');
  assert.equal(err.code, 'edit_window_expired');
  assert.equal(err.messageId, msg.messageId);

  const late = await joinRoomClient(t, origin, 'Late');
  t.after(() => late.ws.close());
  const replayed = late.welcome.history.find((h) => h.messageId === msg.messageId);
  assert.equal(replayed.text, 'Old message');
  assert.equal(replayed.editedAt, undefined);
});

test('server: author delete clears text and reactions, rejects future edits/reactions, and replays tombstone', async (t) => {
  const { origin } = await startRoomServer(t);
  const alice = await joinRoomClient(t, origin, 'Alice');
  const bob = await joinRoomClient(t, origin, 'Bob');
  t.after(() => {
    alice.ws.close();
    bob.ws.close();
  });

  alice.send({ type: 'chat', text: 'Secret typo' });
  const msg = await alice.nextPacket('chat');
  await bob.nextPacket('chat');

  bob.send({ type: 'chat_react', messageId: msg.messageId, emoji: '❤️' });
  await alice.nextPacket('chat_react');
  await bob.nextPacket('chat_react');

  alice.send({ type: 'chat_delete', messageId: msg.messageId });
  const aliceDel = await alice.nextPacket('chat_delete');
  const bobDel = await bob.nextPacket('chat_delete');
  assert.equal(aliceDel.messageId, msg.messageId);
  assert.equal(aliceDel.deletedByHost, false);
  assert.equal(bobDel.deletedByHost, false);

  // Subsequent edit and reaction on deleted message must be rejected
  alice.send({ type: 'chat_edit', messageId: msg.messageId, text: 'Revive?' });
  await alice.expectNone('chat_edit');
  bob.send({ type: 'chat_react', messageId: msg.messageId, emoji: '🔥' });
  await alice.expectNone('chat_react');

  // Late joiner sees tombstone with empty text and cleared reactions
  const carol = await joinRoomClient(t, origin, 'Carol');
  t.after(() => carol.ws.close());
  const replayed = carol.welcome.history.find((h) => h.messageId === msg.messageId);
  assert.ok(replayed, 'expected tombstone in welcome.history');
  assert.equal(replayed.deleted, true);
  assert.equal(replayed.deletedByHost, false);
  assert.equal(replayed.text, '');
  assert.deepEqual(replayed.reactions, {});
});

test('server: custom room host moderates Room messages only, public rooms disallow host delete, and host transfer grants authority', async (t) => {
  const { origin } = await startRoomServer(t, { maxPlayersPerIp: 8, maxConnectionsPerIp: 10 });

  // Public room: no host moderation
  const pubA = await joinRoomClient(t, origin, 'PubA');
  const pubB = await joinRoomClient(t, origin, 'PubB');
  t.after(() => {
    pubA.ws.close();
    pubB.ws.close();
  });
  assert.equal(pubA.welcome.roomSettings.isHost, false);
  pubB.send({ type: 'chat', text: 'Public msg' });
  const pubMsg = await pubB.nextPacket('chat');
  await pubA.nextPacket('chat');
  pubA.send({ type: 'chat_delete', messageId: pubMsg.messageId });
  await pubB.expectNone('chat_delete');

  // Custom room
  const host = await joinRoomClient(t, origin, 'Host', { roomId: 'fiesta' });
  const guest = await joinRoomClient(t, origin, 'Guest', { roomId: 'fiesta' });
  const third = await joinRoomClient(t, origin, 'Third', { roomId: 'fiesta' });
  t.after(() => {
    host.ws.close();
    guest.ws.close();
    third.ws.close();
  });
  assert.equal(host.welcome.roomSettings.isHost, true);
  assert.equal(guest.welcome.roomSettings.isHost, false);

  guest.send({ type: 'chat', text: 'Unwanted room message' });
  const guestRoomMsg = await guest.nextPacket('chat');
  await host.nextPacket('chat');
  await third.nextPacket('chat');

  // Host cannot edit guest's message
  host.send({ type: 'chat_edit', messageId: guestRoomMsg.messageId, text: 'Host edit' });
  await guest.expectNone('chat_edit');

  // Non-host cannot delete another visitor's message
  third.send({ type: 'chat_delete', messageId: guestRoomMsg.messageId });
  await guest.expectNone('chat_delete');

  // Host CAN delete guest's Room message
  host.send({ type: 'chat_delete', messageId: guestRoomMsg.messageId });
  const hostDel = await host.nextPacket('chat_delete');
  const guestDel = await guest.nextPacket('chat_delete');
  const thirdDel = await third.nextPacket('chat_delete');
  assert.equal(hostDel.messageId, guestRoomMsg.messageId);
  assert.equal(hostDel.deletedByHost, true);
  assert.equal(guestDel.deletedByHost, true);
  assert.equal(thirdDel.deletedByHost, true);

  // Late joiner sees host-removed tombstone in welcome.history
  const late = await joinRoomClient(t, origin, 'Late', { roomId: 'fiesta' });
  t.after(() => late.ws.close());
  const replayed = late.welcome.history.find((h) => h.messageId === guestRoomMsg.messageId);
  assert.equal(replayed.deleted, true);
  assert.equal(replayed.deletedByHost, true);
  assert.equal(replayed.text, '');

  // Host CANNOT delete guest's Nearby or DM messages
  await delay(450);
  guest.send({ type: 'chat', scope: 'nearby', text: 'Guest nearby' });
  const guestNearby = await guest.nextPacket('chat');
  await host.nextPacket('chat');
  host.send({ type: 'chat_delete', messageId: guestNearby.messageId });
  await guest.expectNone('chat_delete');

  await delay(450);
  guest.send({ type: 'chat', to: third.welcome.self.id, text: 'Guest DM' });
  const guestDm = await guest.nextPacket('chat');
  await third.nextPacket('chat');
  host.send({ type: 'chat_delete', messageId: guestDm.messageId });
  await guest.expectNone('chat_delete');

  // Host disconnects -> authority transfers to guest
  host.ws.close();
  const nextSettings = await guest.nextPacket('room_settings');
  assert.equal(nextSettings.roomSettings.isHost, true);

  // New host (guest) can now delete third's Room message
  third.send({ type: 'chat', text: 'Third room msg' });
  const thirdMsg = await third.nextPacket(
    (p) => p.type === 'chat' && p.text === 'Third room msg',
    2_000,
  );
  await guest.nextPacket((p) => p.type === 'chat' && p.messageId === thirdMsg.messageId, 2_000);
  guest.send({ type: 'chat_delete', messageId: thirdMsg.messageId });
  const transferDel = await third.nextPacket(
    (p) => p.type === 'chat_delete' && p.messageId === thirdMsg.messageId,
    2_000,
  );
  assert.equal(transferDel.messageId, thirdMsg.messageId);
  assert.equal(transferDel.deletedByHost, true);
});

test('server: chat_edit and chat_delete enforce dedicated token-bucket rate limits', async (t) => {
  const { origin } = await startRoomServer(t);
  const alice = await joinRoomClient(t, origin, 'Alice');
  t.after(() => alice.ws.close());

  alice.send({ type: 'chat', text: 'Rate test' });
  const msg = await alice.nextPacket('chat');

  // Burst 6 rapid edits (CHAT_EDIT_BURST = 4)
  for (let i = 1; i <= 6; i += 1) {
    alice.send({ type: 'chat_edit', messageId: msg.messageId, text: `Edit ${i}` });
  }
  await delay(120);
  const edits = alice.inbox.filter((p) => p.type === 'chat_edit');
  assert.equal(edits.length, 4, `expected 4 edits within burst, got ${edits.length}`);
});

test('server: chat_edit and chat_delete respect block lists across DM, Nearby, and Room scopes', async (t) => {
  const { origin } = await startRoomServer(t);
  const alice = await joinRoomClient(t, origin, 'Alice');
  const bob = await joinRoomClient(t, origin, 'Bob');
  const carol = await joinRoomClient(t, origin, 'Carol');
  t.after(() => {
    alice.ws.close();
    bob.ws.close();
    carol.ws.close();
  });

  // Send one message in each scope before any blocks are applied
  alice.send({ type: 'chat', text: 'Room initial' });
  const roomMsg = await alice.nextPacket('chat');
  await bob.nextPacket('chat');
  await carol.nextPacket('chat');

  await delay(450);
  alice.send({ type: 'chat', scope: 'nearby', text: 'Nearby initial' });
  const nearbyMsg = await alice.nextPacket('chat');
  await bob.nextPacket('chat');
  await carol.nextPacket('chat');

  await delay(450);
  alice.send({ type: 'chat', to: bob.welcome.self.id, text: 'DM initial' });
  const dmMsg = await alice.nextPacket('chat');
  await bob.nextPacket('chat');

  await delay(450);
  alice.send({ type: 'chat', to: carol.welcome.self.id, text: 'DM for Carol' });
  const dmCarolMsg = await alice.nextPacket('chat');
  await carol.nextPacket('chat');

  // Bob blocks Alice (recipient blocks sender)
  bob.send({ type: 'block_peer', targetId: alice.welcome.self.id, blocked: true });
  await bob.nextPacket('block_peer');

  // Room edit: Carol receives it, blocked Bob is skipped
  alice.send({ type: 'chat_edit', messageId: roomMsg.messageId, text: 'Room edited' });
  const aliceRoomEdit = await alice.nextPacket(
    (p) => p.type === 'chat_edit' && p.messageId === roomMsg.messageId,
    2_000,
  );
  const carolRoomEdit = await carol.nextPacket(
    (p) => p.type === 'chat_edit' && p.messageId === roomMsg.messageId,
    2_000,
  );
  assert.equal(aliceRoomEdit.text, 'Room edited');
  assert.equal(carolRoomEdit.text, 'Room edited');
  await bob.expectNone((p) => p.type === 'chat_edit' && p.messageId === roomMsg.messageId, 120);

  // Room delete: tombstone STILL reaches blocked Bob as well as Carol
  alice.send({ type: 'chat_delete', messageId: roomMsg.messageId });
  const aliceRoomDel = await alice.nextPacket(
    (p) => p.type === 'chat_delete' && p.messageId === roomMsg.messageId,
    2_000,
  );
  const carolRoomDel = await carol.nextPacket(
    (p) => p.type === 'chat_delete' && p.messageId === roomMsg.messageId,
    2_000,
  );
  const bobRoomDel = await bob.nextPacket(
    (p) => p.type === 'chat_delete' && p.messageId === roomMsg.messageId,
    2_000,
  );
  assert.equal(aliceRoomDel.deletedByHost, false);
  assert.equal(carolRoomDel.deletedByHost, false);
  assert.equal(bobRoomDel.deletedByHost, false);

  // Nearby edit & delete: Carol receives both, blocked Bob is skipped for both
  alice.send({ type: 'chat_edit', messageId: nearbyMsg.messageId, text: 'Nearby edited' });
  const aliceNearbyEdit = await alice.nextPacket(
    (p) => p.type === 'chat_edit' && p.messageId === nearbyMsg.messageId,
    2_000,
  );
  const carolNearbyEdit = await carol.nextPacket(
    (p) => p.type === 'chat_edit' && p.messageId === nearbyMsg.messageId,
    2_000,
  );
  assert.equal(aliceNearbyEdit.text, 'Nearby edited');
  assert.equal(carolNearbyEdit.text, 'Nearby edited');
  await bob.expectNone((p) => p.type === 'chat_edit' && p.messageId === nearbyMsg.messageId, 120);

  alice.send({ type: 'chat_delete', messageId: nearbyMsg.messageId });
  await alice.nextPacket(
    (p) => p.type === 'chat_delete' && p.messageId === nearbyMsg.messageId,
    2_000,
  );
  await carol.nextPacket(
    (p) => p.type === 'chat_delete' && p.messageId === nearbyMsg.messageId,
    2_000,
  );
  await bob.expectNone((p) => p.type === 'chat_delete' && p.messageId === nearbyMsg.messageId, 120);

  // DM edit & delete when recipient blocked sender: Alice receives both, Bob is skipped
  alice.send({ type: 'chat_edit', messageId: dmMsg.messageId, text: 'DM edited' });
  const aliceDmEdit = await alice.nextPacket(
    (p) => p.type === 'chat_edit' && p.messageId === dmMsg.messageId,
    2_000,
  );
  assert.equal(aliceDmEdit.text, 'DM edited');
  await bob.expectNone((p) => p.type === 'chat_edit' && p.messageId === dmMsg.messageId, 120);

  alice.send({ type: 'chat_delete', messageId: dmMsg.messageId });
  await alice.nextPacket((p) => p.type === 'chat_delete' && p.messageId === dmMsg.messageId, 2_000);
  await bob.expectNone((p) => p.type === 'chat_delete' && p.messageId === dmMsg.messageId, 120);

  // DM edit & delete when sender blocked recipient: Alice receives both, Carol is skipped
  alice.send({ type: 'block_peer', targetId: carol.welcome.self.id, blocked: true });
  await alice.nextPacket('block_peer');

  alice.send({ type: 'chat_edit', messageId: dmCarolMsg.messageId, text: 'DM Carol edited' });
  const aliceDmCarolEdit = await alice.nextPacket(
    (p) => p.type === 'chat_edit' && p.messageId === dmCarolMsg.messageId,
    2_000,
  );
  assert.equal(aliceDmCarolEdit.text, 'DM Carol edited');
  await carol.expectNone(
    (p) => p.type === 'chat_edit' && p.messageId === dmCarolMsg.messageId,
    120,
  );

  alice.send({ type: 'chat_delete', messageId: dmCarolMsg.messageId });
  await alice.nextPacket(
    (p) => p.type === 'chat_delete' && p.messageId === dmCarolMsg.messageId,
    2_000,
  );
  await carol.expectNone(
    (p) => p.type === 'chat_delete' && p.messageId === dmCarolMsg.messageId,
    120,
  );
});

test('createChatChannelStore editMessage and deleteMessage preserve fields and guard deleted entries', () => {
  const store = createChatChannelStore();
  store.addMessage({
    messageId: 'm1',
    id: 'p1',
    name: 'Alice',
    text: 'Initial',
    timestamp: 1000,
    scope: 'room',
    reactions: { '❤️': { count: 1, selfReacted: true } },
  });

  const edited = store.editMessage('m1', { text: 'Updated', editedAt: 2000 });
  assert.equal(edited.updated, true);
  assert.equal(edited.entry.text, 'Updated');
  assert.equal(edited.entry.editedAt, 2000);

  const deleted = store.deleteMessage('m1', { deletedByHost: true });
  assert.equal(deleted.updated, true);
  assert.equal(deleted.entry.deleted, true);
  assert.equal(deleted.entry.deletedByHost, true);
  assert.equal(deleted.entry.text, '');
  assert.deepEqual(deleted.entry.reactions, {});
  assert.equal(deleted.entry.editedAt, undefined);

  // Reactions and edits on deleted entry are ignored
  assert.equal(store.editMessage('m1', { text: 'Nope', editedAt: 3000 }).updated, false);
  assert.equal(store.applyReaction('m1', { '🔥': { count: 1 } }).updated, false);
  assert.equal(
    store.applyReactionDelta('m1', { emoji: '🔥', id: 'p2', active: true }).updated,
    false,
  );

  // addHistoryBatch preserves editedAt and deleted tombstones
  store.addHistoryBatch([
    {
      messageId: 'm2',
      id: 'p2',
      name: 'Bob',
      text: 'Edited history',
      ts: 3000,
      editedAt: 3500,
    },
    {
      messageId: 'm3',
      id: 'p2',
      name: 'Bob',
      text: 'Should be cleared',
      ts: 4000,
      deleted: true,
      deletedByHost: true,
    },
  ]);
  const m2 = store.getMessageById('m2');
  assert.equal(m2.editedAt, 3500);
  const m3 = store.getMessageById('m3');
  assert.equal(m3.deleted, true);
  assert.equal(m3.deletedByHost, true);
  assert.equal(m3.text, '');
});

test('populateChatLine renders author edit/delete, host Room-only delete, inline edit keyboard flow, tombstones, and locale refresh', () => {
  const prevLocale = getLocale();
  setLocale('en');
  try {
    const doc = createFakeDom();
    const edits = [];
    const deletes = [];
    const baseCtx = {
      selfId: 'self-1',
      selfName: 'Alice',
      others: new Map(),
      blockedPeers: new Set(),
      isHost: false,
      now: 10_000,
      t: realT,
      formatChatTime: () => '12:00',
      onEdit: (id, text) => edits.push({ id, text }),
      onDelete: (id) => deletes.push(id),
      doc,
    };

    // 1. Author within 15-min window sees Edit & Delete
    const authorLine = doc.createElement('li');
    populateChatLine(
      authorLine,
      {
        messageId: 'msg-1',
        id: 'self-1',
        name: 'Alice',
        color: '#fff',
        text: 'Hello typo',
        timestamp: 5_000,
        scope: 'room',
      },
      baseCtx,
    );
    const actions = authorLine.querySelectorAll('.chat-line-actions')[0];
    const reactBar = authorLine.querySelectorAll('.chat-react-bar')[0];
    const editBtn = actions.querySelectorAll('.chat-edit-btn')[0];
    const deleteBtn = actions.querySelectorAll('.chat-delete-btn')[0];
    assert.ok(editBtn, 'author should see Edit button directly inside .chat-line-actions');
    assert.ok(deleteBtn, 'author should see Delete button directly inside .chat-line-actions');
    assert.equal(reactBar.querySelectorAll('.chat-edit-btn').length, 0);
    assert.equal(reactBar.querySelectorAll('.chat-delete-btn').length, 0);
    assert.equal(reactBar.querySelectorAll('.chat-action-sep').length, 0);
    assert.equal(
      reactBar.children.length,
      reactBar.querySelectorAll('.chat-react-btn').length,
      '.chat-react-bar should render only quick reaction emoji buttons',
    );
    assert.ok(editBtn.classList.contains('target-min'));
    assert.ok(deleteBtn.classList.contains('target-min'));

    // Clicking Edit closes any open .chat-react-bar and opens inline form; Escape cancels
    authorLine.classList.add('is-react-open');
    authorLine.querySelectorAll('.chat-react-trigger')[0].setAttribute('aria-expanded', 'true');
    editBtn.listeners.click({});
    assert.equal(authorLine.classList.contains('is-react-open'), false);
    assert.equal(authorLine.dataset.editing, 'true');
    const editInput = authorLine.querySelectorAll('.chat-edit-input')[0];
    assert.ok(editInput);
    assert.equal(editInput.value, 'Hello typo');
    editInput.listeners.keydown({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
    assert.equal(authorLine.dataset.editing, undefined);

    // Click Edit again -> change text & press Enter -> calls onEdit
    authorLine.querySelectorAll('.chat-edit-btn')[0].listeners.click({});
    const editInput2 = authorLine.querySelectorAll('.chat-edit-input')[0];
    editInput2.value = 'Hello fixed';
    editInput2.listeners.keydown({ key: 'Enter', preventDefault() {}, stopPropagation() {} });
    assert.deepEqual(edits, [{ id: 'msg-1', text: 'Hello fixed' }]);

    // 2. Author past 15-min window hides Edit, keeps Delete
    const expiredLine = doc.createElement('li');
    populateChatLine(
      expiredLine,
      {
        messageId: 'msg-old',
        id: 'self-1',
        name: 'Alice',
        color: '#fff',
        text: 'Old msg',
        timestamp: 10_000 - CHAT_EDIT_WINDOW_MS - 1,
        scope: 'room',
      },
      baseCtx,
    );
    assert.equal(expiredLine.querySelectorAll('.chat-edit-btn').length, 0);
    assert.equal(expiredLine.querySelectorAll('.chat-delete-btn').length, 1);

    // 3. Host sees Delete on another visitor's Room message, NOT Nearby or DM
    const hostCtx = { ...baseCtx, isHost: true };
    const guestRoomLine = doc.createElement('li');
    populateChatLine(
      guestRoomLine,
      {
        messageId: 'msg-guest-room',
        id: 'peer-2',
        name: 'Bob',
        color: '#aaa',
        text: 'Room text',
        timestamp: 9_000,
        scope: 'room',
      },
      hostCtx,
    );
    assert.equal(guestRoomLine.querySelectorAll('.chat-edit-btn').length, 0);
    const hostActions = guestRoomLine.querySelectorAll('.chat-line-actions')[0];
    const hostDelBtn = hostActions.querySelectorAll('.chat-delete-btn')[0];
    assert.ok(
      hostDelBtn,
      'host should see Delete directly inside .chat-line-actions on Room message',
    );
    assert.equal(hostDelBtn.dataset.hostMod, 'true');
    assert.equal(hostDelBtn.getAttribute('aria-label'), 'Delete message as host');
    assert.equal(
      guestRoomLine.querySelectorAll('.chat-react-bar')[0].querySelectorAll('.chat-delete-btn')
        .length,
      0,
    );

    // Click Delete closes any open .chat-react-bar -> confirm bar -> Escape cancels -> Click again & Confirm -> calls onDelete
    guestRoomLine.classList.add('is-react-open');
    guestRoomLine.querySelectorAll('.chat-react-trigger')[0].setAttribute('aria-expanded', 'true');
    hostDelBtn.listeners.click({});
    assert.equal(guestRoomLine.classList.contains('is-react-open'), false);
    assert.equal(
      guestRoomLine.querySelectorAll('.chat-react-trigger')[0].getAttribute('aria-expanded'),
      'false',
    );
    const confirmBtnFirst = guestRoomLine.querySelectorAll('.chat-delete-confirm-btn')[0];
    assert.ok(confirmBtnFirst);
    confirmBtnFirst.listeners.keydown({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
    assert.equal(guestRoomLine.querySelectorAll('.chat-delete-confirm').length, 0);
    hostDelBtn.listeners.click({});
    const confirmBtn = guestRoomLine.querySelectorAll('.chat-delete-confirm-btn')[0];
    assert.ok(confirmBtn);
    confirmBtn.listeners.click({});
    assert.deepEqual(deletes, ['msg-guest-room']);

    const guestNearbyLine = doc.createElement('li');
    populateChatLine(
      guestNearbyLine,
      {
        messageId: 'msg-guest-nearby',
        id: 'peer-2',
        name: 'Bob',
        color: '#aaa',
        text: 'Nearby text',
        timestamp: 9_000,
        scope: 'nearby',
      },
      hostCtx,
    );
    assert.equal(guestNearbyLine.querySelectorAll('.chat-delete-btn').length, 0);

    const guestDmLine = doc.createElement('li');
    populateChatLine(
      guestDmLine,
      {
        messageId: 'msg-guest-dm',
        id: 'peer-2',
        name: 'Bob',
        color: '#aaa',
        text: 'DM text',
        timestamp: 9_000,
        dm: true,
      },
      hostCtx,
    );
    assert.equal(guestDmLine.querySelectorAll('.chat-delete-btn').length, 0);

    // 4. Edited badge & tombstones + locale refresh EN -> KO
    const chatLog = doc.createElement('ul');
    const editedLine = doc.createElement('li');
    populateChatLine(
      editedLine,
      {
        messageId: 'msg-edited',
        id: 'self-1',
        name: 'Alice',
        color: '#fff',
        text: 'Edited text',
        timestamp: 9_000,
        editedAt: 9_500,
      },
      baseCtx,
    );
    assert.equal(editedLine.querySelectorAll('.chat-edited-badge')[0].textContent, '(edited)');

    const authorTombstone = doc.createElement('li');
    populateChatLine(
      authorTombstone,
      {
        messageId: 'msg-del-1',
        id: 'self-1',
        name: 'Alice',
        color: '#fff',
        text: '',
        timestamp: 9_000,
        deleted: true,
        deletedByHost: false,
      },
      baseCtx,
    );
    assert.equal(
      authorTombstone.querySelectorAll('.chat-tombstone')[0].textContent,
      'Message deleted',
    );
    assert.equal(authorTombstone.querySelectorAll('.chat-react-bar').length, 0);

    const hostTombstone = doc.createElement('li');
    populateChatLine(
      hostTombstone,
      {
        messageId: 'msg-del-2',
        id: 'peer-2',
        name: 'Bob',
        color: '#aaa',
        text: '',
        timestamp: 9_000,
        deleted: true,
        deletedByHost: true,
      },
      baseCtx,
    );
    assert.equal(
      hostTombstone.querySelectorAll('.chat-tombstone')[0].textContent,
      'Message removed by host',
    );

    chatLog.append(editedLine, authorTombstone, hostTombstone);
    setLocale('ko');
    refreshChatLogLocale(chatLog, { t: realT, formatChatTime: () => '12:00', locale: 'ko' });
    assert.equal(editedLine.querySelectorAll('.chat-edited-badge')[0].textContent, '(수정됨)');
    assert.equal(
      authorTombstone.querySelectorAll('.chat-tombstone')[0].textContent,
      '삭제된 메시지입니다',
    );
    assert.equal(
      hostTombstone.querySelectorAll('.chat-tombstone')[0].textContent,
      '방장이 메시지를 삭제했습니다',
    );
  } finally {
    setLocale(prevLocale);
  }
});

test('populateChatLine restoreLine focuses .chat-edit-btn or .chat-react-trigger without re-opening .chat-react-bar', () => {
  const prevLocale = getLocale();
  setLocale('en');
  try {
    const doc = createFakeDom();
    doc.activeElement = null;
    const origCreate = doc.createElement;
    doc.createElement = (tag) => {
      const node = origCreate(tag);
      node.focus = (opts) => {
        node.focused = true;
        node.lastFocusOptions = opts;
        doc.activeElement = node;
      };
      node.contains = (target) => {
        let cur = target;
        while (cur) {
          if (cur === node) return true;
          cur = cur.parentNode;
        }
        return false;
      };
      return node;
    };

    const ctx = {
      selfId: 'self-1',
      selfName: 'Alice',
      others: new Map(),
      blockedPeers: new Set(),
      isHost: false,
      now: 10_000,
      t: realT,
      formatChatTime: () => '12:00',
      onEdit: () => {},
      onDelete: () => {},
      doc,
    };

    const line = doc.createElement('li');
    populateChatLine(
      line,
      {
        messageId: 'msg-focus-1',
        id: 'self-1',
        name: 'Alice',
        color: '#fff',
        text: 'Original text',
        timestamp: 5_000,
        scope: 'room',
      },
      ctx,
    );

    // 1. Escape cancels edit -> keeps .chat-react-bar closed and focuses .chat-edit-btn
    line.querySelectorAll('.chat-edit-btn')[0].listeners.click({});
    const editInput = line.querySelectorAll('.chat-edit-input')[0];
    editInput.listeners.keydown({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
    assert.equal(line.classList.contains('is-react-open'), false);
    const triggerAfterEsc = line.querySelectorAll('.chat-react-trigger')[0];
    const editBtnAfterEsc = line.querySelectorAll('.chat-edit-btn')[0];
    assert.equal(triggerAfterEsc.getAttribute('aria-expanded'), 'false');
    assert.equal(doc.activeElement, editBtnAfterEsc);
    assert.deepEqual(editBtnAfterEsc.lastFocusOptions, { preventScroll: true });

    // 2. Cancel button keeps .chat-react-bar closed and focuses .chat-edit-btn
    editBtnAfterEsc.listeners.click({});
    line.querySelectorAll('.chat-edit-cancel')[0].listeners.click({});
    assert.equal(line.classList.contains('is-react-open'), false);
    assert.equal(
      line.querySelectorAll('.chat-react-trigger')[0].getAttribute('aria-expanded'),
      'false',
    );
    assert.equal(doc.activeElement, line.querySelectorAll('.chat-edit-btn')[0]);

    // 3. Unchanged submit keeps .chat-react-bar closed and focuses .chat-edit-btn
    line.querySelectorAll('.chat-edit-btn')[0].listeners.click({});
    line
      .querySelectorAll('.chat-edit-input')[0]
      .listeners.keydown({ key: 'Enter', preventDefault() {}, stopPropagation() {} });
    assert.equal(line.classList.contains('is-react-open'), false);
    assert.equal(doc.activeElement, line.querySelectorAll('.chat-edit-btn')[0]);

    // 4. Edit window expires while editing -> falls back to .chat-react-trigger without opening react bar
    line.querySelectorAll('.chat-edit-btn')[0].listeners.click({});
    ctx.now = 5_000 + CHAT_EDIT_WINDOW_MS + 1;
    line.querySelectorAll('.chat-edit-cancel')[0].listeners.click({});
    assert.equal(line.querySelectorAll('.chat-edit-btn').length, 0);
    assert.equal(line.classList.contains('is-react-open'), false);
    const triggerExpired = line.querySelectorAll('.chat-react-trigger')[0];
    assert.equal(triggerExpired.getAttribute('aria-expanded'), 'false');
    assert.equal(doc.activeElement, triggerExpired);
    assert.deepEqual(triggerExpired.lastFocusOptions, { preventScroll: true });
  } finally {
    setLocale(prevLocale);
  }
});

test('delete confirmBtn restores focus before removing confirmBar and adjacent chat line helpers resolve nearest focusable control', () => {
  const prevLocale = getLocale();
  setLocale('en');
  try {
    const doc = createFakeDom();
    doc.activeElement = null;
    const origCreate = doc.createElement;
    doc.createElement = (tag) => {
      const node = origCreate(tag);
      node.focus = (opts) => {
        node.focused = true;
        node.lastFocusOptions = opts;
        doc.activeElement = node;
      };
      node.contains = (target) => {
        let cur = target;
        while (cur) {
          if (cur === node) return true;
          cur = cur.parentNode;
        }
        return false;
      };
      return node;
    };

    const chatLog = doc.createElement('ol');
    chatLog.id = 'chat-log';
    const deletedIds = [];
    const ctx = {
      selfId: 'self-1',
      selfName: 'Alice',
      others: new Map(),
      blockedPeers: new Set(),
      isHost: false,
      now: 10_000,
      t: realT,
      formatChatTime: () => '12:00',
      onDelete: (id) => deletedIds.push(id),
      doc,
    };

    const line1 = doc.createElement('li');
    const line2 = doc.createElement('li');
    const line3 = doc.createElement('li');
    populateChatLine(
      line1,
      {
        messageId: 'm1',
        id: 'self-1',
        name: 'Alice',
        color: '#fff',
        text: 'First',
        timestamp: 1000,
      },
      ctx,
    );
    populateChatLine(
      line2,
      {
        messageId: 'm2',
        id: 'self-1',
        name: 'Alice',
        color: '#fff',
        text: 'Second',
        timestamp: 2000,
      },
      ctx,
    );
    populateChatLine(
      line3,
      {
        messageId: 'm3',
        id: 'self-1',
        name: 'Alice',
        color: '#fff',
        text: 'Third',
        timestamp: 3000,
      },
      ctx,
    );
    chatLog.append(line1, line2, line3);

    // Click Delete -> confirmBtn gets focus -> clicking confirm moves focus to deleteBtn before removing confirmBar
    const deleteBtn = line2.querySelectorAll('.chat-delete-btn')[0];
    deleteBtn.listeners.click({});
    const confirmBtn = line2.querySelectorAll('.chat-delete-confirm-btn')[0];
    assert.equal(doc.activeElement, confirmBtn);
    confirmBtn.listeners.click({});
    assert.deepEqual(deletedIds, ['m2']);
    assert.equal(line2.querySelectorAll('.chat-delete-confirm').length, 0);
    assert.equal(doc.activeElement, deleteBtn);
    assert.deepEqual(deleteBtn.lastFocusOptions, { preventScroll: true });

    // Adjacent control lookup prefers next sibling line, then previous sibling line
    assert.equal(
      findFocusableChatLineControl(line1, doc),
      line1.querySelectorAll('.chat-react-trigger')[0],
    );
    assert.equal(
      findAdjacentChatLineControl(chatLog, { referenceLine: line2, doc }),
      line3.querySelectorAll('.chat-react-trigger')[0],
    );
    assert.equal(
      findAdjacentChatLineControl(chatLog, { referenceLine: line3, doc }),
      line2.querySelectorAll('.chat-react-trigger')[0],
    );

    // Search-filtered lookup using previousMessageIds finds surviving adjacent line
    line2.remove();
    assert.equal(
      findAdjacentChatLineControl(chatLog, {
        previousMessageIds: ['m1', 'm2', 'm3'],
        focusedIndex: 1,
        doc,
      }),
      line3.querySelectorAll('.chat-react-trigger')[0],
    );
  } finally {
    setLocale(prevLocale);
  }
});

test('server: chat_edit emits structured chat_error for edit_forbidden, edit_expired, and edit_rate_limited', async (t) => {
  const { origin } = await startRoomServer(t);
  const alice = await joinRoomClient(t, origin, 'Alice');
  const bob = await joinRoomClient(t, origin, 'Bob');
  t.after(() => {
    alice.ws.close();
    bob.ws.close();
  });

  alice.send({ type: 'chat', text: 'Original line' });
  const msg = await alice.nextPacket('chat');
  await bob.nextPacket('chat');

  // Non-author edit -> edit_forbidden with messageId
  bob.send({ type: 'chat_edit', messageId: msg.messageId, text: 'Unauthorized edit' });
  const forbiddenErr = await bob.nextPacket('chat_error');
  assert.equal(forbiddenErr.code, 'edit_forbidden');
  assert.equal(forbiddenErr.messageId, msg.messageId);

  // Missing message -> edit_expired with messageId
  alice.send({ type: 'chat_edit', messageId: 'missing-msg-id', text: 'Ghost edit' });
  const missingErr = await alice.nextPacket('chat_error');
  assert.equal(missingErr.code, 'edit_expired');
  assert.equal(missingErr.messageId, 'missing-msg-id');

  // Burst edits past CHAT_EDIT_BURST -> edit_rate_limited with messageId
  for (let i = 1; i <= 6; i += 1) {
    alice.send({ type: 'chat_edit', messageId: msg.messageId, text: `Burst ${i}` });
  }
  const rateErr = await alice.nextPacket(
    (p) => p.type === 'chat_error' && p.code === 'edit_rate_limited',
    2_000,
  );
  assert.equal(rateErr.code, 'edit_rate_limited');
  assert.equal(rateErr.messageId, msg.messageId);

  // Deleted message -> edit_expired with messageId (after bucket refills)
  alice.send({ type: 'chat_delete', messageId: msg.messageId });
  await alice.nextPacket('chat_delete');
  await delay(1_100);
  alice.send({ type: 'chat_edit', messageId: msg.messageId, text: 'Edit after delete' });
  const deletedErr = await alice.nextPacket(
    (p) => p.type === 'chat_error' && p.code === 'edit_expired',
    2_000,
  );
  assert.equal(deletedErr.code, 'edit_expired');
  assert.equal(deletedErr.messageId, msg.messageId);
});

test('server: chat_delete emits structured chat_error for delete_forbidden, delete_expired, and delete_rate_limited', async (t) => {
  const { origin } = await startRoomServer(t);
  const alice = await joinRoomClient(t, origin, 'Alice');
  const bob = await joinRoomClient(t, origin, 'Bob');
  t.after(() => {
    alice.ws.close();
    bob.ws.close();
  });

  alice.send({ type: 'chat', text: 'Keep me' });
  const msg = await alice.nextPacket('chat');
  await bob.nextPacket('chat');

  // Non-author delete in public room -> delete_forbidden with messageId
  bob.send({ type: 'chat_delete', messageId: msg.messageId });
  const forbiddenErr = await bob.nextPacket('chat_error');
  assert.equal(forbiddenErr.code, 'delete_forbidden');
  assert.equal(forbiddenErr.messageId, msg.messageId);

  // Missing message -> delete_expired with messageId
  alice.send({ type: 'chat_delete', messageId: 'missing-delete-id' });
  const missingErr = await alice.nextPacket('chat_error');
  assert.equal(missingErr.code, 'delete_expired');
  assert.equal(missingErr.messageId, 'missing-delete-id');

  // Already deleted message -> delete_expired with messageId
  alice.send({ type: 'chat_delete', messageId: msg.messageId });
  await alice.nextPacket('chat_delete');
  alice.send({ type: 'chat_delete', messageId: msg.messageId });
  const alreadyDeletedErr = await alice.nextPacket(
    (p) => p.type === 'chat_error' && p.code === 'delete_expired',
    2_000,
  );
  assert.equal(alreadyDeletedErr.code, 'delete_expired');
  assert.equal(alreadyDeletedErr.messageId, msg.messageId);

  // Burst deletes past CHAT_DELETE_BURST -> delete_rate_limited with messageId
  for (let i = 1; i <= 6; i += 1) {
    alice.send({ type: 'chat_delete', messageId: msg.messageId });
  }
  const rateErr = await alice.nextPacket(
    (p) => p.type === 'chat_error' && p.code === 'delete_rate_limited',
    2_000,
  );
  assert.equal(rateErr.code, 'delete_rate_limited');
  assert.equal(rateErr.messageId, msg.messageId);
});

test('populateChatLine submitEdit keeps form open and focused when onEdit returns false', () => {
  const prevLocale = getLocale();
  setLocale('en');
  try {
    const doc = createFakeDom();
    let shouldSucceed = false;
    const attempts = [];
    const ctx = {
      selfId: 'self-1',
      selfName: 'Alice',
      others: new Map(),
      blockedPeers: new Set(),
      isHost: false,
      now: 10_000,
      t: realT,
      formatChatTime: () => '12:00',
      onEdit: (id, text) => {
        attempts.push({ id, text });
        return shouldSucceed;
      },
      doc,
    };

    const line = doc.createElement('li');
    populateChatLine(
      line,
      {
        messageId: 'msg-offline-1',
        id: 'self-1',
        name: 'Alice',
        color: '#fff',
        text: 'Before edit',
        timestamp: 5_000,
        scope: 'room',
      },
      ctx,
    );

    line.querySelectorAll('.chat-edit-btn')[0].listeners.click({});
    const editInput = line.querySelectorAll('.chat-edit-input')[0];
    editInput.value = 'Draft while offline';
    editInput.focused = false;

    editInput.listeners.keydown({ key: 'Enter', preventDefault() {}, stopPropagation() {} });
    assert.deepEqual(attempts, [{ id: 'msg-offline-1', text: 'Draft while offline' }]);
    assert.equal(line.dataset.editing, 'true');
    assert.equal(line.querySelectorAll('.chat-edit-form').length, 1);
    assert.equal(line.querySelectorAll('.chat-edit-input')[0].value, 'Draft while offline');
    assert.equal(editInput.focused, true);

    // Retry once back online -> clears dataset.editing
    shouldSucceed = true;
    editInput.listeners.keydown({ key: 'Enter', preventDefault() {}, stopPropagation() {} });
    assert.equal(attempts.length, 2);
    assert.equal(line.dataset.editing, undefined);
  } finally {
    setLocale(prevLocale);
  }
});

test('chat edit and delete error localization keys exist in EN and KO', () => {
  const prevLocale = getLocale();
  const keys = [
    'chat.editEmpty',
    'chat.editOffline',
    'chat.editRateLimited',
    'chat.editExpired',
    'chat.editForbidden',
    'chat.deleteOffline',
    'chat.deleteRateLimited',
    'chat.deleteExpired',
    'chat.deleteForbidden',
  ];
  try {
    setLocale('en');
    for (const key of keys) {
      const val = realT(key);
      assert.ok(val && val !== key, `Missing EN translation for ${key}`);
      assert.equal(/[가-힣]/.test(val), false, `Unexpected Hangul in EN ${key}: ${val}`);
    }
    setLocale('ko');
    for (const key of keys) {
      const val = realT(key);
      assert.ok(val && val !== key, `Missing KO translation for ${key}`);
      assert.equal(/[가-힣]/.test(val), true, `Expected Hangul in KO ${key}: ${val}`);
    }
  } finally {
    setLocale(prevLocale);
  }
});

test('populateChatLine inline edit shows accessible error on empty submit and clears on input, cancel, and retry', () => {
  const prevLocale = getLocale();
  setLocale('en');
  try {
    const doc = createFakeDom();
    const announced = [];
    const resetKeys = [];
    const announcer = {
      announceAssertive(message, opts) {
        announced.push({ message, opts });
      },
      resetKey(key) {
        resetKeys.push(key);
      },
    };
    const edits = [];
    const ctx = {
      selfId: 'self-1',
      selfName: 'Alice',
      others: new Map(),
      blockedPeers: new Set(),
      isHost: false,
      now: 10_000,
      t: realT,
      formatChatTime: () => '12:00',
      onEdit: (id, text) => {
        edits.push({ id, text });
        return true;
      },
      announcer,
      doc,
    };

    const line = doc.createElement('li');
    populateChatLine(
      line,
      {
        messageId: 'msg-empty-1',
        id: 'self-1',
        name: 'Alice',
        color: '#fff',
        text: 'Original message',
        timestamp: 5_000,
        scope: 'room',
      },
      ctx,
    );

    line.querySelectorAll('.chat-edit-btn')[0].listeners.click({});
    const editForm = line.querySelectorAll('.chat-edit-form')[0];
    const editInput = line.querySelectorAll('.chat-edit-input')[0];
    const editError = line.querySelectorAll('.chat-edit-error')[0];
    assert.ok(editError, 'expected hidden .chat-edit-error paragraph in .chat-edit-form');
    assert.equal(editError.hidden, true);
    assert.equal(editError.id, 'chat-edit-error-msg-empty-1');
    assert.equal(editInput.getAttribute('aria-invalid'), null);
    assert.equal(editInput.getAttribute('aria-describedby'), null);

    // Submit empty whitespace text
    editInput.value = '   ';
    editInput.focused = false;
    editForm.listeners.submit({ preventDefault() {}, stopPropagation() {} });

    assert.equal(edits.length, 0);
    assert.equal(editInput.focused, true);
    assert.equal(editInput.getAttribute('aria-invalid'), 'true');
    assert.equal(editInput.getAttribute('aria-describedby'), editError.id);
    assert.equal(editError.hidden, false);
    assert.equal(editError.textContent, realT('chat.editEmpty'));
    assert.equal(editError.dataset.errorKey, 'chat.editEmpty');
    assert.equal(announced.length, 1);
    assert.equal(announced[0].message, realT('chat.editEmpty'));
    assert.equal(announced[0].opts.dedupeKey, editError.id);
    assert.equal(announced[0].opts.forceRepeat, true);

    // Typing clears the inline error
    editInput.value = 'Updated text';
    editInput.listeners.input({});
    assert.equal(editInput.getAttribute('aria-invalid'), null);
    assert.equal(editInput.getAttribute('aria-describedby'), null);
    assert.equal(editError.hidden, true);
    assert.equal(editError.textContent, '');
    assert.equal(editError.dataset.errorKey, undefined);
    assert.deepEqual(resetKeys, [editError.id]);

    // Trigger empty error again, then cancel clears error and restores line
    editInput.value = '';
    editForm.listeners.submit({ preventDefault() {}, stopPropagation() {} });
    assert.equal(editError.hidden, false);
    line.querySelectorAll('.chat-edit-cancel')[0].listeners.click({ stopPropagation() {} });
    assert.equal(line.dataset.editing, undefined);
    assert.equal(line.querySelectorAll('.chat-edit-form').length, 0);
    assert.equal(resetKeys.length, 2);
  } finally {
    setLocale(prevLocale);
  }
});

test('populateChatLine inline edit renders offline/object/string errors, re-translates on locale change, and clears on retry', () => {
  const prevLocale = getLocale();
  setLocale('en');
  try {
    const doc = createFakeDom();
    let mode = 'offline';
    const ctx = {
      selfId: 'self-1',
      selfName: 'Alice',
      others: new Map(),
      blockedPeers: new Set(),
      isHost: false,
      now: 10_000,
      t: realT,
      formatChatTime: () => '12:00',
      onEdit: () => {
        if (mode === 'offline') {
          return { ok: false, errorKey: 'chat.editOffline', error: realT('chat.editOffline') };
        }
        if (mode === 'string') {
          return 'Custom edit error';
        }
        return true;
      },
      doc,
    };

    const chatLog = doc.createElement('ul');
    const line = doc.createElement('li');
    chatLog.append(line);
    populateChatLine(
      line,
      {
        messageId: 'msg-offline-err',
        id: 'self-1',
        name: 'Alice',
        color: '#fff',
        text: 'Initial',
        timestamp: 5_000,
        scope: 'room',
      },
      ctx,
    );

    line.querySelectorAll('.chat-edit-btn')[0].listeners.click({});
    const editInput = line.querySelectorAll('.chat-edit-input')[0];
    const editError = line.querySelectorAll('.chat-edit-error')[0];
    editInput.value = 'Edited offline';
    editInput.listeners.keydown({ key: 'Enter', preventDefault() {}, stopPropagation() {} });

    assert.equal(line.dataset.editing, 'true');
    assert.equal(editInput.getAttribute('aria-invalid'), 'true');
    assert.equal(editInput.getAttribute('aria-describedby'), editError.id);
    assert.equal(editError.hidden, false);
    assert.equal(editError.textContent, realT('chat.editOffline'));
    assert.equal(editError.dataset.errorKey, 'chat.editOffline');

    // Locale switch re-translates visible .chat-edit-error via dataset.errorKey
    setLocale('ko');
    refreshChatLogLocale(chatLog, { t: realT, formatChatTime: () => '12:00' });
    assert.equal(editError.textContent, realT('chat.editOffline'));

    // String return from onEdit sets custom error and clears errorKey
    mode = 'string';
    editInput.listeners.keydown({ key: 'Enter', preventDefault() {}, stopPropagation() {} });
    assert.equal(editError.hidden, false);
    assert.equal(editError.textContent, 'Custom edit error');
    assert.equal(editError.dataset.errorKey, undefined);

    // Successful retry clears inline error and editing flag
    mode = 'ok';
    editInput.listeners.keydown({ key: 'Enter', preventDefault() {}, stopPropagation() {} });
    assert.equal(line.dataset.editing, undefined);
    assert.equal(editError.hidden, true);
    assert.equal(editError.textContent, '');
    assert.equal(editInput.getAttribute('aria-invalid'), null);
    assert.equal(editInput.getAttribute('aria-describedby'), null);
  } finally {
    setLocale(prevLocale);
  }
});

test('populateChatLine sanitizes messageId into unique .chat-edit-error IDs across open editors', () => {
  const prevLocale = getLocale();
  setLocale('en');
  try {
    const doc = createFakeDom();
    const ctx = {
      selfId: 'self-1',
      selfName: 'Alice',
      others: new Map(),
      blockedPeers: new Set(),
      isHost: false,
      now: 10_000,
      t: realT,
      formatChatTime: () => '12:00',
      onEdit: () => true,
      doc,
    };

    const lineA = doc.createElement('li');
    const lineB = doc.createElement('li');
    populateChatLine(
      lineA,
      {
        messageId: 'room:1/a b',
        id: 'self-1',
        name: 'Alice',
        color: '#fff',
        text: 'First',
        timestamp: 5_000,
        scope: 'room',
      },
      ctx,
    );
    populateChatLine(
      lineB,
      {
        messageId: 'room/1:a b',
        id: 'self-1',
        name: 'Alice',
        color: '#fff',
        text: 'Second',
        timestamp: 5_000,
        scope: 'room',
      },
      ctx,
    );

    lineA.querySelectorAll('.chat-edit-btn')[0].listeners.click({});
    lineB.querySelectorAll('.chat-edit-btn')[0].listeners.click({});
    const errA = lineA.querySelectorAll('.chat-edit-error')[0];
    const errB = lineB.querySelectorAll('.chat-edit-error')[0];
    assert.match(errA.id, /^chat-edit-error-[A-Za-z0-9_-]+$/);
    assert.match(errB.id, /^chat-edit-error-[A-Za-z0-9_-]+$/);
    assert.notEqual(errA.id, errB.id);
  } finally {
    setLocale(prevLocale);
  }
});

test('hud-session wires persistent terminal edit errors, inline rate-limit/offline errors, and announcer', () => {
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  assert.match(
    hudSrc,
    /function showChatStatus\(message = t\('chat\.rateLimited'\), \{\s*persist\s*=\s*false\s*\}\s*=\s*\{\}\)/,
    'showChatStatus should accept a { persist = false } option',
  );
  assert.match(
    hudSrc,
    /function sendChatEdit\([\s\S]*?errorKey:\s*'chat\.editOffline'/,
    'sendChatEdit should return an inline offline error object instead of auto-clearing #chat-status',
  );
  assert.match(
    hudSrc,
    /showChatStatus\(t\(editErrorKey\),\s*\{\s*persist:\s*true\s*\}\)/,
    'terminal edit errors should persist in #chat-status',
  );
  assert.match(
    hudSrc,
    /packet\.code === 'edit_rate_limited'[\s\S]*?chat\.editRateLimited[\s\S]*?setChatEditError\(editInput, editError,/,
    'edit_rate_limited should link error via setChatEditError on active .chat-edit-input/.chat-edit-error',
  );
  assert.match(
    hudSrc,
    /function makeChatCtx\(\)\s*\{[\s\S]*?announcer:/,
    'makeChatCtx should pass announcer for inline field error announcements',
  );
});
