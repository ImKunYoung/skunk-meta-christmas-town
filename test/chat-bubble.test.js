import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveChatBubbleTarget } from '../src/chat-bubble.js';

test('shows local bubble for live public messages from self', () => {
  assert.equal(
    resolveChatBubbleTarget({ id: 'self-1', selfId: 'self-1', dm: false, fromHistory: false }),
    'local',
  );
  assert.equal(resolveChatBubbleTarget({ id: 'self-1', selfId: 'self-1' }), 'local');
});

test('suppresses local bubble for private direct messages', () => {
  assert.equal(
    resolveChatBubbleTarget({ id: 'self-1', selfId: 'self-1', dm: true, fromHistory: false }),
    null,
  );
});

test('suppresses local bubble for replayed history messages', () => {
  assert.equal(
    resolveChatBubbleTarget({ id: 'self-1', selfId: 'self-1', dm: false, fromHistory: true }),
    null,
  );
  assert.equal(
    resolveChatBubbleTarget({ id: 'self-1', selfId: 'self-1', dm: true, fromHistory: true }),
    null,
  );
});

test('shows remote bubble only for live public messages from other players', () => {
  assert.equal(
    resolveChatBubbleTarget({ id: 'peer-2', selfId: 'self-1', dm: false, fromHistory: false }),
    'remote',
  );
  assert.equal(
    resolveChatBubbleTarget({ id: 'peer-2', selfId: 'self-1', dm: true, fromHistory: false }),
    null,
  );
  assert.equal(
    resolveChatBubbleTarget({ id: 'peer-2', selfId: 'self-1', dm: false, fromHistory: true }),
    null,
  );
});

test('returns null when sender id or self id is missing', () => {
  assert.equal(resolveChatBubbleTarget({ id: '', selfId: 'self-1' }), null);
  assert.equal(resolveChatBubbleTarget({ id: 'self-1', selfId: '' }), null);
  assert.equal(resolveChatBubbleTarget({ id: null, selfId: 'self-1' }), null);
  assert.equal(resolveChatBubbleTarget({ id: 'self-1', selfId: undefined }), null);
  assert.equal(resolveChatBubbleTarget(), null);
});

test('shows local and remote bubbles for live nearby messages received by the client', () => {
  assert.equal(
    resolveChatBubbleTarget({
      id: 'self-1',
      selfId: 'self-1',
      dm: false,
      scope: 'nearby',
      fromHistory: false,
    }),
    'local',
  );
  assert.equal(
    resolveChatBubbleTarget({
      id: 'peer-2',
      selfId: 'self-1',
      dm: false,
      scope: 'nearby',
      fromHistory: false,
    }),
    'remote',
  );
});
