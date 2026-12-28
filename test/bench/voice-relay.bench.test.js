import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { WebSocket } from 'ws';
import { relayVoiceFrame } from '../../server/room.js';
import { spots } from '../../shared/navigation.js';
import {
  directionalVoiceVolume,
  getPrivateVoiceZones,
  getSpotlightVoiceZones,
  resolvePrivateVoiceZone,
  resolveSpotlightVoiceZone,
  VOICE_HEADER_BYTES,
  VOICE_SAMPLES,
} from '../../shared/voice.js';

const ROOMS = 8;
const PLAYERS_PER_ROOM = 24;
const SPEAKERS_PER_ROOM = 4;
const LISTENERS_PER_SPEAKER = PLAYERS_PER_ROOM - 1;
const FRAMES_PER_SECOND = 25;
const TOTAL_SPEAKERS = ROOMS * SPEAKERS_PER_ROOM; // 32
const TOTAL_FRAMES_PER_SEC = TOTAL_SPEAKERS * FRAMES_PER_SECOND; // 800
const TOTAL_EVALS_PER_SEC = TOTAL_FRAMES_PER_SEC * LISTENERS_PER_SPEAKER; // 18,400
const VOICE_FRAME_BYTES = VOICE_HEADER_BYTES + VOICE_SAMPLES; // 357

const MEETING_SPOTS = getPrivateVoiceZones(spots);
const SPOTLIGHT_SPOTS = getSpotlightVoiceZones(spots);

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

class SinkSocket {
  constructor() {
    this.readyState = WebSocket.OPEN;
    this.bufferedAmount = 0;
    this.bytes = 0;
  }

  send(buf) {
    this.bytes += buf.length;
  }
}

class CountingSocket {
  constructor(onSend) {
    this.readyState = WebSocket.OPEN;
    this.bufferedAmount = 0;
    this.onSend = onSend;
  }

  send(buf) {
    this.onSend(buf);
  }
}

/**
 * Build 8 full rooms of 24 peers on the open plaza where each speaker has
 * 23 listeners distributed across exactly 5 distinct quantized volume rings
 * (full volume 255 + 4 attenuated rings in 1..254).
 */
function buildFiveRingWorkload(createSocket = () => new SinkSocket()) {
  const ringOffsets = [2.0, 4.5, 6.5, 8.5, 10.5];
  const rooms = [];

  for (let r = 0; r < ROOMS; r += 1) {
    const originX = 0;
    const originNorth = 0;
    const originFloor = 0;
    const players = new Map();
    const speakers = [];

    for (let p = 0; p < PLAYERS_PER_ROOM; p += 1) {
      const id = randomUUID();
      const idBytes = Buffer.from(id, 'ascii');
      const isSpeaker = p < SPEAKERS_PER_ROOM;
      let x = originX;
      let north = originNorth;
      if (!isSpeaker) {
        const ringIndex = (p - SPEAKERS_PER_ROOM) % ringOffsets.length;
        const angle =
          ((p - SPEAKERS_PER_ROOM) / (PLAYERS_PER_ROOM - SPEAKERS_PER_ROOM)) * Math.PI * 2;
        const radius = ringOffsets[ringIndex];
        x = originX + Math.cos(angle) * radius;
        north = originNorth + Math.sin(angle) * radius;
      }
      const player = {
        id,
        x,
        north,
        floor: originFloor,
        mic: isSpeaker,
        quietMode: false,
      };
      const privateVoiceZone = resolvePrivateVoiceZone(player, MEETING_SPOTS);
      const spotlightVoiceZone = privateVoiceZone
        ? null
        : resolveSpotlightVoiceZone(player, SPOTLIGHT_SPOTS);
      const peer = {
        player,
        idBytes,
        blockedIds: new Set(),
        privateVoiceZone,
        spotlightVoiceZone,
      };
      const socket = createSocket();
      players.set(socket, peer);
      if (isSpeaker) {
        speakers.push({ socket, peer });
      }
    }
    rooms.push({ players, speakers });
  }
  return rooms;
}

test('cached voice zones speed up 32-speaker 8-room volume evaluation to <= 1.25 ms/sec', () => {
  const rooms = buildFiveRingWorkload();
  const uncachedOpts = {
    heightDifference: 0,
    zones: MEETING_SPOTS,
    senderZone: null,
    listenerZone: undefined,
    spotlightZones: SPOTLIGHT_SPOTS,
    senderSpotlight: null,
  };
  const cachedOpts = {
    heightDifference: 0,
    zones: MEETING_SPOTS,
    senderZone: null,
    listenerZone: null,
    spotlightZones: SPOTLIGHT_SPOTS,
    senderSpotlight: null,
  };

  const runEvalSecond = (useCache) => {
    let checksum = 0;
    const opts = useCache ? cachedOpts : uncachedOpts;
    const t0 = performance.now();
    for (let f = 0; f < FRAMES_PER_SECOND; f += 1) {
      for (let r = 0; r < rooms.length; r += 1) {
        const { players, speakers } = rooms[r];
        for (let s = 0; s < speakers.length; s += 1) {
          const { socket, peer } = speakers[s];
          opts.senderZone = peer.privateVoiceZone;
          opts.senderSpotlight = peer.spotlightVoiceZone;
          for (const [target, listener] of players) {
            if (target === socket) continue;
            opts.heightDifference = peer.player.floor - listener.player.floor;
            if (useCache) {
              opts.listenerZone = listener.privateVoiceZone;
            }
            checksum += directionalVoiceVolume(peer.player, listener.player, opts);
          }
        }
      }
    }
    return { ms: performance.now() - t0, checksum };
  };

  for (let w = 0; w < 15; w += 1) {
    runEvalSecond(false);
    runEvalSecond(true);
  }

  const uncachedRuns = [];
  const cachedRuns = [];
  let uncachedChecksum = 0;
  let cachedChecksum = 0;
  for (let i = 0; i < 11; i += 1) {
    const u = runEvalSecond(false);
    const c = runEvalSecond(true);
    uncachedRuns.push(u.ms);
    cachedRuns.push(c.ms);
    uncachedChecksum = u.checksum;
    cachedChecksum = c.checksum;
  }

  assert.equal(cachedChecksum, uncachedChecksum, 'cached and uncached volume sums must match');
  const uncachedMs = median(uncachedRuns);
  const cachedMs = median(cachedRuns);
  assert.ok(
    cachedMs <= 1.25,
    `expected cached zone volume eval <= 1.25 ms/sec on ${TOTAL_EVALS_PER_SEC} evals/sec, got ${cachedMs.toFixed(3)} ms/sec (uncached ${uncachedMs.toFixed(3)} ms/sec)`,
  );
  assert.ok(
    cachedMs < uncachedMs,
    `expected cached zone eval (${cachedMs.toFixed(3)} ms/sec) to beat uncached (${uncachedMs.toFixed(3)} ms/sec)`,
  );
});

test('relayVoiceFrame achieves <= 3.5 ms/sec CPU and <= 1.5 MiB/sec buffer churn on the 5-ring 32-speaker workload', () => {
  const payload = Buffer.alloc(VOICE_SAMPLES, 0x5a);

  // Timing pass first with monomorphic SinkSocket (no Set overhead or polymorphic send deopt).
  const timingRooms = buildFiveRingWorkload(() => new SinkSocket());
  const runRelaySecond = () => {
    const t0 = performance.now();
    for (let f = 0; f < FRAMES_PER_SECOND; f += 1) {
      for (let r = 0; r < timingRooms.length; r += 1) {
        const { players, speakers } = timingRooms[r];
        for (let s = 0; s < speakers.length; s += 1) {
          relayVoiceFrame(players, speakers[s].socket, speakers[s].peer, payload);
        }
      }
    }
    return performance.now() - t0;
  };

  for (let w = 0; w < 20; w += 1) {
    runRelaySecond();
  }

  const runs = [];
  for (let i = 0; i < 11; i += 1) {
    runs.push(runRelaySecond());
  }

  const relayMs = median(runs);
  assert.ok(
    relayMs <= 3.5,
    `expected end-to-end relayVoiceFrame <= 3.5 ms/sec on 5-ring 32-speaker workload, got ${relayMs.toFixed(3)} ms/sec`,
  );

  // Allocation-counting pass: count unique 357-byte Buffers allocated per frame across 1 simulated second.
  let totalDeliveries = 0;
  let totalUniqueBuffers = 0;
  const frameBuffers = new Set();
  const countRooms = buildFiveRingWorkload(
    () =>
      new CountingSocket((buf) => {
        totalDeliveries += 1;
        frameBuffers.add(buf);
      }),
  );
  for (let f = 0; f < FRAMES_PER_SECOND; f += 1) {
    for (let r = 0; r < countRooms.length; r += 1) {
      const { players, speakers } = countRooms[r];
      for (let s = 0; s < speakers.length; s += 1) {
        frameBuffers.clear();
        relayVoiceFrame(players, speakers[s].socket, speakers[s].peer, payload);
        totalUniqueBuffers += frameBuffers.size;
      }
    }
  }

  assert.equal(totalDeliveries, TOTAL_EVALS_PER_SEC);
  assert.equal(
    totalUniqueBuffers,
    TOTAL_FRAMES_PER_SEC * 5,
    'expected exactly 5 deduplicated buffers per frame across 5 distinct volume rings',
  );
  const mibPerSec = (totalUniqueBuffers * VOICE_FRAME_BYTES) / (1024 * 1024);
  assert.ok(
    mibPerSec <= 1.5,
    `expected <= 1.5 MiB/sec voice buffer churn, got ${mibPerSec.toFixed(3)} MiB/sec`,
  );
});
