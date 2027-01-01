import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildMeetingWhiteboardSyncChunks,
  estimateMeetingWhiteboardSingleFrameMinBytes,
} from '../server/room.js';
import {
  MEETING_WHITEBOARD_COLORS,
  MEETING_WHITEBOARD_MAX_ITEMS,
  MEETING_WHITEBOARD_MAX_PAGES,
  MEETING_WHITEBOARD_MAX_POINTS_PER_STROKE,
  MEETING_WHITEBOARD_MAX_STROKES,
  normalizeMeetingWhiteboardPageTitle,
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

function referenceBuildMeetingWhiteboardSyncChunks(spotId, board) {
  const SYNC_CHUNK_MAX_STROKES = 16;
  const rawPages =
    Array.isArray(board?.pages) && board.pages.length > 0
      ? board.pages
      : [
          {
            id: 'page-1',
            title: 'Page 1',
            strokes: Array.isArray(board?.strokes) ? board.strokes : [],
            items: Array.isArray(board?.items) ? board.items : [],
          },
        ];
  const pages = rawPages.map((page, index) => ({
    id: page.id,
    title: normalizeMeetingWhiteboardPageTitle(page.title, index),
    strokes: Array.isArray(page.strokes)
      ? page.strokes.map((stroke) => ({
          id: stroke.id,
          tool: stroke.tool,
          color: stroke.color,
          width: stroke.width,
          points: Array.isArray(stroke.points) ? stroke.points.map((pt) => [pt[0], pt[1]]) : [],
          authorId: stroke.authorId ?? null,
          authorName: stroke.authorName ?? '',
          createdAt: Number.isFinite(stroke.createdAt) ? stroke.createdAt : null,
        }))
      : [],
    items: Array.isArray(page.items)
      ? page.items.map((item) =>
          item.type === 'arrow'
            ? {
                id: item.id,
                type: 'arrow',
                x: item.x,
                y: item.y,
                x2: item.x2,
                y2: item.y2,
                color: item.color,
                text: item.text ?? '',
                authorId: item.authorId ?? null,
                authorName: item.authorName ?? '',
                createdAt: Number.isFinite(item.createdAt) ? item.createdAt : null,
                updatedAt: Number.isFinite(item.updatedAt) ? item.updatedAt : null,
              }
            : {
                id: item.id,
                type: item.type,
                x: item.x,
                y: item.y,
                w: item.w,
                h: item.h,
                color: item.color,
                text: item.text ?? '',
                authorId: item.authorId ?? null,
                authorName: item.authorName ?? '',
                createdAt: Number.isFinite(item.createdAt) ? item.createdAt : null,
                updatedAt: Number.isFinite(item.updatedAt) ? item.updatedAt : null,
              },
        )
      : [],
  }));
  const activePage = pages.find((page) => page.id === board?.activePageId) ?? pages[0];
  const revision = Number.isInteger(board?.revision) && board.revision >= 0 ? board.revision : 0;
  const updatedById = board?.updatedById ?? null;
  const updatedByName = board?.updatedByName ?? '';
  const updatedAt = Number.isFinite(board?.updatedAt) ? board.updatedAt : null;

  const pagesMeta = pages.map((page) => ({ id: page.id, title: page.title }));
  const baseOverhead = 256 + Buffer.byteLength(JSON.stringify(pagesMeta), 'utf8');
  const groups = [];
  for (let p = 0; p < pages.length; p += 1) {
    const page = pages[p];
    let currentGroup = { pageId: page.id, strokes: [], items: [] };
    let currentBytes = baseOverhead;
    for (let i = 0; i < page.strokes.length; i += 1) {
      const stroke = page.strokes[i];
      const strokeBytes = Buffer.byteLength(JSON.stringify(stroke), 'utf8') + 1;
      if (
        currentGroup.strokes.length > 0 &&
        (currentGroup.strokes.length >= SYNC_CHUNK_MAX_STROKES ||
          currentBytes + strokeBytes > SYNC_CHUNK_MAX_BYTES)
      ) {
        groups.push(currentGroup);
        currentGroup = { pageId: page.id, strokes: [], items: [] };
        currentBytes = baseOverhead;
      }
      currentGroup.strokes.push(stroke);
      currentBytes += strokeBytes;
    }
    for (let i = 0; i < page.items.length; i += 1) {
      const item = page.items[i];
      const itemBytes = Buffer.byteLength(JSON.stringify(item), 'utf8') + 1;
      if (
        (currentGroup.strokes.length > 0 || currentGroup.items.length > 0) &&
        currentBytes + itemBytes > SYNC_CHUNK_MAX_BYTES
      ) {
        groups.push(currentGroup);
        currentGroup = { pageId: page.id, strokes: [], items: [] };
        currentBytes = baseOverhead;
      }
      currentGroup.items.push(item);
      currentBytes += itemBytes;
    }
    if (currentGroup.strokes.length > 0 || currentGroup.items.length > 0) {
      groups.push(currentGroup);
    }
  }
  if (groups.length === 0) {
    groups.push({ pageId: pages[0].id, strokes: [], items: [] });
  }
  const chunkCount = groups.length;
  return groups.map((group, chunkIndex) =>
    Buffer.from(
      JSON.stringify({
        type: 'meeting_whiteboard',
        action: 'sync',
        spotId,
        revision,
        chunkIndex,
        chunkCount,
        pageId: group.pageId,
        pagesMeta,
        activePageId: activePage.id,
        strokes: group.strokes,
        items: group.items,
        updatedById,
        updatedByName,
        updatedAt,
      }),
      'utf8',
    ),
  );
}

test('buildMeetingWhiteboardSyncChunks produces byte-identical frames to reference JSON.stringify across chunk limits, escaping, and edge cases', () => {
  // Multi-page populated board hitting both max strokes (16) and max bytes (32 KiB) chunk boundaries
  const densePoints = Array.from({ length: 128 }, (_, i) => [
    Number(((i % 16) * 0.0623).toFixed(4)),
    Number((Math.floor(i / 16) * 0.1234).toFixed(4)),
  ]);
  const multiPageBoard = {
    pages: [
      {
        id: 'page-1',
        title: 'Main "Board" \\ 🎄',
        strokes: Array.from({ length: 35 }, (_, i) => ({
          id: `s-${i}`,
          tool: i % 5 === 0 ? 'eraser' : 'pen',
          color: MEETING_WHITEBOARD_COLORS[i % MEETING_WHITEBOARD_COLORS.length],
          width: 2.5,
          points: densePoints,
          authorId: i % 2 === 0 ? `peer-"${i}"` : undefined,
          authorName: i % 2 === 0 ? `User\\${i} ✨` : undefined,
          createdAt: i % 3 === 0 ? Number.NaN : 1_700_000_000_000 + i,
        })),
        items: [
          {
            id: 'arrow-1',
            type: 'arrow',
            x: 0.1,
            y: 0.2,
            x2: 0.8,
            y2: 0.7,
            color: '#3ce8c9',
            text: 'Line 1\n"Quoted" \\ arrow ➡️',
            authorId: 'u-1',
            authorName: 'Alice "A" \\ 🎄',
            createdAt: 1_700_000_001_000,
            updatedAt: Number.POSITIVE_INFINITY,
          },
          ...Array.from({ length: 180 }, (_, i) => ({
            id: `sticky-${i}`,
            type: 'sticky',
            x: 0.2,
            y: 0.3,
            w: 0.22,
            h: 0.2,
            color: '#fabc45',
            text: `Note #${i}: "hello" \\ world 🌍 ${'x'.repeat(120)}`,
            authorId: null,
            authorName: '',
            createdAt: 1_700_000_002_000 + i,
            updatedAt: 1_700_000_002_500 + i,
          })),
        ],
      },
      {
        id: 'page-"2"\\✨',
        title: '   ',
        strokes: [],
        items: [],
      },
      {
        id: 'page-3',
        title: 'Notes & Diagrams',
        strokes: [makeSerializedStroke(99, 8)],
        items: [makeSerializedItem(99, 'Third page item')],
      },
    ],
    activePageId: 'page-"2"\\✨',
    revision: 77,
    updatedById: 'actor-"7"\\id',
    updatedByName: 'Bob "Builder" \\ 👩‍💻',
    updatedAt: 1_700_000_123_456,
  };

  const spotId = 'spot-"consejo"\\🎄';
  const actualFrames = buildMeetingWhiteboardSyncChunks(spotId, multiPageBoard);
  const expectedFrames = referenceBuildMeetingWhiteboardSyncChunks(spotId, multiPageBoard);

  assert.ok(actualFrames.length > 4, `expected > 4 chunks, got ${actualFrames.length}`);
  assert.equal(actualFrames.length, expectedFrames.length);
  for (let i = 0; i < actualFrames.length; i += 1) {
    assert.equal(
      Buffer.compare(actualFrames[i], expectedFrames[i]),
      0,
      `chunk ${i} must be byte-for-byte identical to reference JSON.stringify`,
    );
    const parsed = JSON.parse(actualFrames[i].toString('utf8'));
    assert.equal(parsed.chunkIndex, i);
    assert.equal(parsed.chunkCount, actualFrames.length);
    assert.ok(parsed.strokes.length <= 16, `chunk ${i} exceeded max strokes per chunk`);
  }

  // Edge cases: null board, empty board, legacy board without pages, missing/unmatched activePageId, non-finite timestamps
  const edgeCases = [
    ['empty-null', null],
    ['empty-obj', {}],
    [
      'empty-pages',
      {
        pages: [{ id: 'page-1', title: 'Page 1', strokes: [], items: [] }],
        activePageId: 'non-existent',
        revision: -5,
        updatedAt: Number.NaN,
      },
    ],
    [
      'legacy-no-pages',
      {
        strokes: [makeSerializedStroke(0, 4)],
        items: [makeSerializedItem(0, 'legacy "text" \\ 🎉')],
        revision: 3,
        updatedById: undefined,
        updatedByName: undefined,
        updatedAt: Number.POSITIVE_INFINITY,
      },
    ],
  ];

  for (const [label, board] of edgeCases) {
    const actual = buildMeetingWhiteboardSyncChunks('meeting-consejo', board);
    const expected = referenceBuildMeetingWhiteboardSyncChunks('meeting-consejo', board);
    assert.equal(actual.length, expected.length, `${label}: chunk count mismatch`);
    for (let i = 0; i < actual.length; i += 1) {
      assert.equal(
        Buffer.compare(actual[i], expected[i]),
        0,
        `${label}: chunk ${i} must be byte-for-byte identical`,
      );
    }
  }
});

test('buildMeetingWhiteboardSyncChunks serializes strokes, items, and pagesMeta in a single JSON.stringify pass', () => {
  const strokeCount = 40;
  const itemCount = 20;
  const pageCount = 2;
  const pages = Array.from({ length: pageCount }, (_, p) => ({
    id: `page-${p + 1}`,
    title: `Page ${p + 1}`,
    strokes: Array.from({ length: strokeCount / pageCount }, (_, i) =>
      makeSerializedStroke(p * 100 + i, 32),
    ),
    items: Array.from({ length: itemCount / pageCount }, (_, i) =>
      makeSerializedItem(p * 100 + i, `Item ${p}-${i}`),
    ),
  }));
  const board = {
    pages,
    activePageId: 'page-1',
    revision: 12,
    updatedById: 'peer-1',
    updatedByName: 'Tester',
    updatedAt: 1_700_000_000_000,
  };

  const originalStringify = JSON.stringify;
  let stringifyCalls = 0;
  JSON.stringify = (...args) => {
    stringifyCalls += 1;
    return originalStringify(...args);
  };
  let frames;
  try {
    frames = buildMeetingWhiteboardSyncChunks('meeting-consejo', board);
  } finally {
    JSON.stringify = originalStringify;
  }

  assert.ok(frames.length >= 4, `expected multi-chunk output, got ${frames.length}`);
  // Expected: 1 (pagesMeta) + pageCount (pageId) + strokeCount + itemCount + 5 (spotId, activePageId, updatedById, updatedByName, updatedAt)
  const expectedCalls = 1 + pageCount + strokeCount + itemCount + 5;
  assert.equal(
    stringifyCalls,
    expectedCalls,
    `expected exactly ${expectedCalls} JSON.stringify calls (single pass), got ${stringifyCalls}`,
  );
});

test('board whose single-frame estimate is <= 32 KiB but serialized single frame exceeds 32 KiB falls back to chunked sync', async (tCtx) => {
  const { origin } = await startRoomServer(tCtx, {
    teleportIntervalMs: 0,
    meetingWhiteboardIntervalMs: 0,
    meetingWhiteboardBurst: 200,
  });

  const author = await joinRoomClient(tCtx, origin, 'AuthorName123456');
  const peer = await joinRoomClient(tCtx, origin, 'Peer');
  tCtx.after(() => {
    author.ws.close();
    peer.ws.close();
  });

  await teleportToSpot(author, 'meeting-consejo');

  // Craft sticky notes with multi-byte Unicode text + quotes so estimate (which uses .length and min item bytes) stays <= 32 KiB while actual UTF-8 single frame exceeds 32 KiB
  const escapedPayload = `${'🎄'.repeat(40)}${'"'.repeat(40)}`;
  let added = 0;
  for (let i = 0; i < 48; i += 1) {
    author.send({
      type: 'meeting_whiteboard',
      action: 'item_add',
      spotId: 'meeting-consejo',
      item: {
        type: 'sticky',
        x: 0.1 + (i % 8) * 0.05,
        y: 0.1 + Math.floor(i / 8) * 0.05,
        color: '#fabc45',
        text: escapedPayload,
      },
    });
    await author.nextPacket((p) => p.type === 'meeting_whiteboard' && p.action === 'item_add');
    added += 1;
  }

  // Verify our test payload really hits the estimate <= 32 KiB && actual > 32 KiB window
  const probeItems = Array.from({ length: added }, (_, i) => makeSerializedItem(i, escapedPayload));
  const probePage = { id: 'page-1', title: 'Page 1', strokes: [], items: probeItems };
  const probeBoard = {
    pages: [probePage],
    activePageId: 'page-1',
    strokes: [],
    items: probeItems,
    revision: added,
    updatedById: 'author-id',
    updatedByName: 'AuthorName123456',
    updatedAt: Date.now(),
  };
  assert.ok(
    estimateMeetingWhiteboardSingleFrameMinBytes(probeBoard) <= SYNC_CHUNK_MAX_BYTES,
    'probe board estimate must stay <= 32 KiB',
  );
  assert.ok(
    measureActualSingleFrameBytes('meeting-consejo', probeBoard) > SYNC_CHUNK_MAX_BYTES,
    'probe board actual single frame must exceed 32 KiB',
  );

  await teleportToSpot(peer, 'meeting-consejo');
  const first = await peer.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'sync' && p.spotId === 'meeting-consejo',
  );
  assert.ok(
    Number.isInteger(first.chunkCount) && first.chunkCount >= 1,
    'expected chunked sync fallback when actual single frame exceeds 32 KiB',
  );
  const chunks = [first];
  while (chunks.length < first.chunkCount) {
    chunks.push(
      await peer.nextPacket(
        (p) =>
          p.type === 'meeting_whiteboard' && p.action === 'sync' && p.spotId === 'meeting-consejo',
      ),
    );
  }
  const totalItems = chunks.reduce((sum, c) => sum + c.items.length, 0);
  assert.equal(totalItems, added);
});
