import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  classifyRttQuality,
  createRttProbe,
  RTT_PROBE_INTERVAL_MS,
  smoothRtt,
} from '../src/connection-quality.js';
import { setLocale, t } from '../src/i18n.js';

test('classifyRttQuality maps latency thresholds to good, fair, and poor tiers', () => {
  assert.equal(classifyRttQuality(0), 'good');
  assert.equal(classifyRttQuality(42), 'good');
  assert.equal(classifyRttQuality(119), 'good');
  assert.equal(classifyRttQuality(120), 'fair');
  assert.equal(classifyRttQuality(299), 'fair');
  assert.equal(classifyRttQuality(300), 'poor');
  assert.equal(classifyRttQuality(640), 'poor');
  assert.equal(classifyRttQuality(-5), null);
  assert.equal(classifyRttQuality(Number.NaN), null);
  assert.equal(classifyRttQuality(null), null);
});

test('smoothRtt initializes from first sample and applies EWMA smoothing thereafter', () => {
  assert.equal(smoothRtt(null, 40.4), 40);
  assert.equal(smoothRtt(40, 140), 70);
  assert.equal(smoothRtt(70, 70), 70);
  assert.equal(smoothRtt(100, -10), 70);
});

test('createRttProbe sends periodic pings, smooths pong samples, and resets on stop', () => {
  let clock = 1_000;
  const sentPings = [];
  const samples = [];
  let intervalFn = null;
  let intervalMsUsed = null;
  let clearedId = null;

  const probe = createRttProbe({
    sendPing: (ts) => sentPings.push(ts),
    onSample: (sample) => samples.push(sample),
    now: () => clock,
    schedule: (fn, ms) => {
      intervalFn = fn;
      intervalMsUsed = ms;
      return 77;
    },
    unschedule: (id) => {
      clearedId = id;
      intervalFn = null;
    },
  });

  probe.start();
  assert.equal(probe.isRunning(), true);
  assert.equal(intervalMsUsed, RTT_PROBE_INTERVAL_MS);
  assert.deepEqual(sentPings, [1_000]);

  clock = 1_045;
  const first = probe.handlePong(1_000);
  assert.deepEqual(first, { rttMs: 45, rawRttMs: 45, quality: 'good' });
  assert.equal(probe.getRttMs(), 45);
  assert.equal(probe.getQuality(), 'good');

  // Trigger periodic 5s ping
  clock = 6_000;
  intervalFn();
  assert.deepEqual(sentPings, [1_000, 6_000]);

  // High latency spike smooths upward into fair tier
  clock = 6_345;
  const second = probe.handlePong(6_000);
  assert.equal(second.rawRttMs, 345);
  assert.equal(second.rttMs, 135);
  assert.equal(second.quality, 'fair');

  // Invalid / stale pong timestamps are ignored
  assert.equal(probe.handlePong('bad'), null);
  assert.equal(probe.handlePong(99_999), null);
  assert.equal(samples.length, 2);

  // Stopping with reset clears timer and emits null sample
  probe.stop({ reset: true });
  assert.equal(clearedId, 77);
  assert.equal(probe.isRunning(), false);
  assert.equal(probe.getRttMs(), null);
  assert.equal(probe.getQuality(), null);
  assert.deepEqual(samples.at(-1), { rttMs: null, rawRttMs: null, quality: null });
});

test('connection quality and degraded voice warning render in both English and Korean', () => {
  try {
    setLocale('en');
    assert.equal(t('connection.signalGood'), 'Good');
    assert.equal(t('connection.signalFair'), 'Fair');
    assert.equal(t('connection.signalPoor'), 'Poor');
    assert.equal(
      t('connection.signalBadgeAria', { tier: t('connection.signalGood'), rtt: 42 }),
      'Connection quality: Good, 42 ms',
    );
    assert.match(t('connection.voiceDegraded'), /voice/i);

    setLocale('ko');
    assert.equal(t('connection.signalGood'), '양호');
    assert.equal(t('connection.signalFair'), '보통');
    assert.equal(t('connection.signalPoor'), '불안정');
    assert.equal(
      t('connection.signalBadgeAria', { tier: t('connection.signalPoor'), rtt: 350 }),
      '연결 품질: 불안정, 지연 350ms',
    );
    assert.match(t('connection.voiceDegraded'), /[가-힣]/);
  } finally {
    setLocale('en');
  }
});
