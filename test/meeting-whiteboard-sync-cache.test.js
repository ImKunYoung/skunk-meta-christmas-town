import assert from 'node:assert/strict';
import test from 'node:test';
import { estimateMeetingWhiteboardSingleFrameMinBytes } from '../server/room.js';
import {
  MEETING_WHITEBOARD_COLORS,
  MEETING_WHITEBOARD_MAX_ITEMS,
  MEETING_WHITEBOARD_MAX_PAGES,
  MEETING_WHITEBOARD_MAX_POINTS_PER_STROKE,
  MEETING_WHITEBOARD_MAX_STROKES,
} from '../shared/meeting.js';
import { joinRoomClient, startRoomServer, teleportToSpot } from './helpers/room-ws-harness.js';

const SYNC_CHUNK_MAX_BYTES = 32 * 1024;

function makeSerializedStroke(index, pointCount) {
  const points = [];
  for (let i = 0; i < pointCount; i += 1) {
    points.push([0, 0]);
  }
  return {
    id: `s${index}`,
    tool: 'pen',
    color: MEETING_WHITEBOARD_COLORS[index % MEETING_WHITEBOARD_COLORS.length],
    width: 2,
    points,
    authorId: null,
    authorName: '',
    createdAt: null,
  };
}

function makeSerializedItem(index, text = '') {
  return {
    id: `i${index}`,
    type: 'sticky',
    x: 0,
    y: 0,
    w: 0.2,
    h: 0.2,
    color: MEETING_WHITEBOARD_COLORS[index % MEETING_WHITEBOARD_COLORS.length],
    text,
    authorId: null,
    authorName: '',
    createdAt: null,
    updatedAt: null,
  };
}

function measureActualSingleFrameBytes(spotId, board) {
  return Buffer.byteLength(
    JSON.stringify({
      type: 'meeting_whiteboard',
      action: 'sync',
      spotId,
      revision: board.revision ?? 0,
      board,
    }),
    'utf8',
  );
}

test('estimateMeetingWhiteboardSingleFrameMinBytes is a strict lower bound and never skips boards <= 32 KiB', () => {
  assert.ok(estimateMeetingWhiteboardSingleFrameMinBytes(null) <= SYNC_CHUNK_MAX_BYTES);

  // Empty board
  const emptyPage = { id: 'page-1', title: 'Page 1', strokes: [], items: [] };
  const emptyBoard = {
    pages: [emptyPage],
    activePageId: 'page-1',
    strokes: emptyPage.strokes,
    items: emptyPage.items,
    revision: 0,
    updatedById: null,
    updatedByName: '',
    updatedAt: null,
  };
  const emptyEstimate = estimateMeetingWhiteboardSingleFrameMinBytes(emptyBoard);
  const emptyActual = measureActualSingleFrameBytes('meeting-consejo', emptyBoard);
  assert.ok(emptyEstimate <= emptyActual, `empty: ${emptyEstimate} <= ${emptyActual}`);
  assert.ok(emptyEstimate <= SYNC_CHUNK_MAX_BYTES);

  // Grow a 1-page board right up to and past the 32 KiB boundary
  const boundaryStrokes = [];
  let sawNearBoundaryUnderLimit = false;
  let sawOverLimit = false;
  for (let i = 0; i < 120; i += 1) {
    boundaryStrokes.push(makeSerializedStroke(i, 16));
    const page = { id: 'page-1', title: 'P', strokes: boundaryStrokes, items: [] };
    const board = {
      pages: [page],
      activePageId: 'page-1',
      strokes: page.strokes,
      items: page.items,
      revision: i + 1,
      updatedById: null,
      updatedByName: '',
      updatedAt: null,
    };
    const estimate = estimateMeetingWhiteboardSingleFrameMinBytes(board);
    const actual = measureActualSingleFrameBytes('', board);
    assert.ok(
      estimate <= actual,
      `strict lower bound violated at ${i + 1} strokes: estimate=${estimate} actual=${actual}`,
    );
    if (actual <= SYNC_CHUNK_MAX_BYTES) {
      assert.ok(
        estimate <= SYNC_CHUNK_MAX_BYTES,
        `estimator falsely exceeded 32 KiB for fitting board (${actual} bytes)`,
      );
      if (actual > SYNC_CHUNK_MAX_BYTES - 1500) sawNearBoundaryUnderLimit = true;
    } else if (estimate > SYNC_CHUNK_MAX_BYTES) {
      sawOverLimit = true;
    }
  }
  assert.equal(sawNearBoundaryUnderLimit, true, 'should exercise boards near 32 KiB boundary');
  assert.equal(
    sawOverLimit,
    true,
    'should exceed 32 KiB estimate once board is sufficiently large',
  );

  // Legacy board with empty pages array falls back to top-level strokes/items
  const legacyBoard = {
    pages: [],
    strokes: [makeSerializedStroke(0, 4)],
    items: [makeSerializedItem(0, 'hello')],
    revision: 1,
  };
  assert.ok(estimateMeetingWhiteboardSingleFrameMinBytes(legacyBoard) > emptyEstimate);

  // 6-page max-capacity board is guaranteed to exceed 32 KiB without JSON.stringify
  const maxPages = [];
  for (let p = 0; p < MEETING_WHITEBOARD_MAX_PAGES; p += 1) {
    const strokes = Array.from({ length: MEETING_WHITEBOARD_MAX_STROKES }, (_, i) =>
      makeSerializedStroke(i, MEETING_WHITEBOARD_MAX_POINTS_PER_STROKE),
    );
    const items = Array.from({ length: MEETING_WHITEBOARD_MAX_ITEMS }, (_, i) =>
      makeSerializedItem(i, 'sticky note text'),
    );
    maxPages.push({ id: `page-${p + 1}`, title: `Page ${p + 1}`, strokes, items });
  }
  const maxBoard = {
    pages: maxPages,
    activePageId: maxPages[0].id,
    strokes: maxPages[0].strokes,
    items: maxPages[0].items,
    revision: 42,
    updatedById: null,
    updatedByName: '',
    updatedAt: null,
  };
  const maxEstimate = estimateMeetingWhiteboardSingleFrameMinBytes(maxBoard);
  assert.ok(
    maxEstimate > SYNC_CHUNK_MAX_BYTES,
    `6-page max board estimate (${maxEstimate}) must exceed 32 KiB`,
  );
});

test('small board delivers single frame with top-level strokes and items and invalidates cache immediately on revision increment', async (tCtx) => {
  const { origin } = await startRoomServer(tCtx, {
    teleportIntervalMs: 0,
    meetingWhiteboardIntervalMs: 0,
    meetingWhiteboardBurst: 100,
  });

  const author = await joinRoomClient(tCtx, origin, 'Author');
  const peerA = await joinRoomClient(tCtx, origin, 'PeerA');
  const peerB = await joinRoomClient(tCtx, origin, 'PeerB');
  const peerC = await joinRoomClient(tCtx, origin, 'PeerC');
  tCtx.after(() => {
    author.ws.close();
    peerA.ws.close();
    peerB.ws.close();
    peerC.ws.close();
  });

  await teleportToSpot(author, 'meeting-consejo');

  // Add one stroke and one item -> revision 2
  author.send({
    type: 'meeting_whiteboard',
    action: 'stroke',
    spotId: 'meeting-consejo',
    stroke: {
      tool: 'pen',
      color: '#fabc45',
      width: 2.5,
      points: [
        [0.1, 0.2],
        [0.4, 0.5],
      ],
    },
  });
  const strokeEcho = await author.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'stroke',
  );

  author.send({
    type: 'meeting_whiteboard',
    action: 'item_add',
    spotId: 'meeting-consejo',
    item: {
      type: 'sticky',
      x: 0.25,
      y: 0.25,
      color: '#3ce8c9',
      text: 'Cached note',
    },
  });
  const itemEcho = await author.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'item_add',
  );
  const revBefore = itemEcho.revision;

  // PeerA populates the cache, PeerB reuses the cached single frame at the same revision
  await teleportToSpot(peerA, 'meeting-consejo');
  const syncA = await peerA.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'sync' && p.spotId === 'meeting-consejo',
  );
  await teleportToSpot(peerB, 'meeting-consejo');
  const syncB = await peerB.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'sync' && p.spotId === 'meeting-consejo',
  );

  for (const syncPkt of [syncA, syncB]) {
    assert.equal(syncPkt.chunkIndex, undefined, 'small board must stay single-frame');
    assert.equal(syncPkt.revision, revBefore);
    assert.ok(Array.isArray(syncPkt.board.pages));
    assert.equal(syncPkt.board.strokes.length, 1);
    assert.equal(syncPkt.board.strokes[0].id, strokeEcho.stroke.id);
    assert.equal(syncPkt.board.items.length, 1);
    assert.equal(syncPkt.board.items[0].id, itemEcho.item.id);
  }
  assert.deepEqual(syncA, syncB, 'cached single-frame sync must be identical across peers');

  // Mutate board (increment revision) -> cache must invalidate immediately
  author.send({
    type: 'meeting_whiteboard',
    action: 'stroke',
    spotId: 'meeting-consejo',
    stroke: {
      tool: 'pen',
      color: '#ffb4ab',
      width: 3,
      points: [
        [0.5, 0.5],
        [0.8, 0.7],
      ],
    },
  });
  const secondStrokeEcho = await author.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'stroke',
  );
  assert.equal(secondStrokeEcho.revision, revBefore + 1);

  // PeerC enters after mutation and must receive the updated revision, not stale cached frames
  await teleportToSpot(peerC, 'meeting-consejo');
  const syncC = await peerC.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'sync' && p.spotId === 'meeting-consejo',
  );
  assert.equal(syncC.chunkIndex, undefined);
  assert.equal(syncC.revision, revBefore + 1);
  assert.equal(syncC.board.strokes.length, 2);
  assert.equal(syncC.board.strokes[1].id, secondStrokeEcho.stroke.id);
  assert.equal(syncC.board.items.length, 1);
});

test('24 peers joining a chunked multi-page board receive identical cached sync chunks', async (tCtx) => {
  const { origin } = await startRoomServer(tCtx, {
    maxConnectionsPerIp: 32,
    maxPlayersPerIp: 32,
    teleportIntervalMs: 0,
    meetingWhiteboardIntervalMs: 0,
    meetingWhiteboardBurst: 200,
  });

  const author = await joinRoomClient(tCtx, origin, 'Author');
  const peers = [];
  tCtx.after(() => {
    author.ws.close();
    for (const p of peers) p.ws.close();
  });

  await teleportToSpot(author, 'meeting-consejo');

  // Build a 2-page board exceeding 32 KiB so sync uses chunk frames
  const points = Array.from({ length: 128 }, (_, i) => [
    Number(((i % 16) * 0.0623).toFixed(4)),
    Number((Math.floor(i / 16) * 0.1234).toFixed(4)),
  ]);
  for (let i = 0; i < 50; i += 1) {
    author.send({
      type: 'meeting_whiteboard',
      action: 'stroke',
      spotId: 'meeting-consejo',
      stroke: {
        tool: 'pen',
        color: '#fabc45',
        width: 2.5,
        points,
      },
    });
    await author.nextPacket((p) => p.type === 'meeting_whiteboard' && p.action === 'stroke');
  }
  author.send({
    type: 'meeting_whiteboard',
    action: 'page_add',
    spotId: 'meeting-consejo',
    title: 'Page 2',
  });
  const pageAdd = await author.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'page_add',
  );
  author.send({
    type: 'meeting_whiteboard',
    action: 'item_add',
    spotId: 'meeting-consejo',
    pageId: pageAdd.page.id,
    item: {
      type: 'sticky',
      x: 0.3,
      y: 0.3,
      color: '#e0e0fe',
      text: 'Second page note',
    },
  });
  const finalEcho = await author.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'item_add',
  );
  const targetRevision = finalEcho.revision;

  // Join 23 additional peers (24 total in room) and teleport them into the meeting spot
  for (let i = 0; i < 23; i += 1) {
    peers.push(await joinRoomClient(tCtx, origin, `Peer-${i + 1}`, { packetTimeoutMs: 10_000 }));
  }

  const collectChunks = async (client) => {
    await teleportToSpot(client, 'meeting-consejo');
    const first = await client.nextPacket(
      (p) =>
        p.type === 'meeting_whiteboard' && p.action === 'sync' && p.spotId === 'meeting-consejo',
    );
    assert.ok(
      Number.isInteger(first.chunkCount) && first.chunkCount > 1,
      'expected multi-chunk sync',
    );
    const chunks = [first];
    while (chunks.length < first.chunkCount) {
      chunks.push(
        await client.nextPacket(
          (p) =>
            p.type === 'meeting_whiteboard' &&
            p.action === 'sync' &&
            p.spotId === 'meeting-consejo',
        ),
      );
    }
    return chunks;
  };

  const allPeerChunks = await Promise.all(peers.map((p) => collectChunks(p)));
  const reference = allPeerChunks[0];
  assert.equal(reference[0].revision, targetRevision);
  assert.equal(reference[0].pagesMeta.length, 2);

  let totalStrokes = 0;
  let totalItems = 0;
  for (const chunk of reference) {
    totalStrokes += chunk.strokes.length;
    totalItems += chunk.items.length;
  }
  assert.equal(totalStrokes, 50);
  assert.equal(totalItems, 1);

  for (let i = 1; i < allPeerChunks.length; i += 1) {
    assert.deepEqual(
      allPeerChunks[i],
      reference,
      `peer ${i + 1} must receive byte-identical cached chunks`,
    );
  }
});
