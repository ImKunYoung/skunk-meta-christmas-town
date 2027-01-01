import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { spots } from '../shared/navigation.js';
import { CUSTOM_STATUS_TEXT_MAX } from '../shared/presence.js';
import {
  normalizeProfileLinkUrl,
  normalizeVisitorProfile,
  PROFILE_BIO_MAX,
  PROFILE_MAX_LINKS,
  PROFILE_ROLE_MAX,
} from '../shared/profile.js';
import {
  DEFAULT_HOME_SPOT_ID,
  DEFAULT_PRESENCE_STATUS,
  DEFAULT_PROFILE_BIO,
  DEFAULT_PROFILE_ROLE,
  DEFAULT_QUIET_MODE,
  DEFAULT_STATUS_EMOJI,
  DEFAULT_STATUS_EXPIRES_AT,
  DEFAULT_STATUS_TEXT,
  DEFAULT_TOUCH_MODE,
  loadSavedRooms,
  loadSessionPreferences,
  MAX_FAVORITE_ROOMS,
  MAX_RECENT_ROOMS,
  parseSavedHomeSpotId,
  parseSavedPresenceStatus,
  parseSavedProfileBio,
  parseSavedProfileLinks,
  parseSavedProfileRole,
  parseSavedQuietMode,
  parseSavedRoomList,
  parseSavedStatusEmoji,
  parseSavedStatusText,
  parseSavedTouchMode,
  recordRecentRoom,
  recordRecentRoomVisit,
  removeSavedRoom,
  removeSavedRoomFromStorage,
  SESSION_PREFERENCE_STORAGE_KEYS,
  saveSavedRooms,
  saveSessionPreferences,
  toggleFavoriteRoom,
  toggleFavoriteRoomInStorage,
} from '../src/session-preferences.js';

const hudSessionSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');

function extractBlock(source, signature) {
  const start = source.indexOf(signature);
  assert.notEqual(start, -1, `Expected to find "${signature}"`);
  const braceStart = source.indexOf('{', start + signature.length);
  assert.notEqual(braceStart, -1, `Expected opening brace for "${signature}"`);
  let depth = 0;
  for (let i = braceStart; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(start, i + 1);
      }
    }
  }
  throw new Error(`Unbalanced braces for "${signature}"`);
}

test('session preference parsers validate values and fall back safely on invalid input', () => {
  assert.equal(parseSavedQuietMode('true'), true);
  assert.equal(parseSavedQuietMode(true), true);
  for (const falsy of [null, undefined, '', 'false', '1', 'yes', 'TRUE', false, 1, 0]) {
    assert.equal(parseSavedQuietMode(falsy), DEFAULT_QUIET_MODE);
  }

  assert.equal(parseSavedPresenceStatus('active'), 'active');
  assert.equal(parseSavedPresenceStatus('busy'), 'busy');
  assert.equal(parseSavedPresenceStatus('away'), 'away');
  for (const invalid of [null, undefined, '', 'afk', 'BUSY', 'offline', 123, true]) {
    assert.equal(parseSavedPresenceStatus(invalid), DEFAULT_PRESENCE_STATUS);
  }

  assert.equal(parseSavedStatusText('  In a\tmeeting  '), 'In a meeting');
  const overlong = 'a'.repeat(CUSTOM_STATUS_TEXT_MAX + 25);
  assert.equal(parseSavedStatusText(overlong).length, CUSTOM_STATUS_TEXT_MAX);
  for (const invalid of [null, undefined, 42, false, {}]) {
    assert.equal(parseSavedStatusText(invalid), DEFAULT_STATUS_TEXT);
  }

  assert.equal(parseSavedStatusEmoji('☕'), '☕');
  assert.equal(parseSavedStatusEmoji(' 🎯 '), '🎯');
  for (const invalid of [null, undefined, '', '🤖', 'not-an-emoji', 123]) {
    assert.equal(parseSavedStatusEmoji(invalid), DEFAULT_STATUS_EMOJI);
  }

  assert.equal(parseSavedTouchMode('pad'), 'pad');
  assert.equal(parseSavedTouchMode('joystick'), 'joystick');
  for (const invalid of [null, undefined, '', 'PAD', 'touch', 1, true]) {
    assert.equal(parseSavedTouchMode(invalid), DEFAULT_TOUCH_MODE);
  }

  const validSpotId = spots[0].id;
  assert.equal(parseSavedHomeSpotId(validSpotId), validSpotId);
  assert.equal(parseSavedHomeSpotId(`  ${validSpotId}  `), validSpotId);
  for (const invalid of [null, undefined, '', '   ', 'unknown-landmark-id', 123, true, {}]) {
    assert.equal(parseSavedHomeSpotId(invalid), DEFAULT_HOME_SPOT_ID);
  }
});

test('loadSessionPreferences and saveSessionPreferences round-trip safely and ignore afk and storage errors', () => {
  const store = new Map();
  const storage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
  };

  assert.deepEqual(loadSessionPreferences(storage), {
    quietMode: DEFAULT_QUIET_MODE,
    status: DEFAULT_PRESENCE_STATUS,
    statusText: DEFAULT_STATUS_TEXT,
    statusEmoji: DEFAULT_STATUS_EMOJI,
    statusExpiresAt: DEFAULT_STATUS_EXPIRES_AT,
    profileRole: DEFAULT_PROFILE_ROLE,
    profileBio: DEFAULT_PROFILE_BIO,
    profileLinks: [],
    touchMode: DEFAULT_TOUCH_MODE,
    homeSpotId: DEFAULT_HOME_SPOT_ID,
  });

  const validSpotId = spots[0].id;
  saveSessionPreferences(storage, {
    quietMode: true,
    status: 'busy',
    statusText: '  Reviewing\tnotes  ',
    statusEmoji: '🎯',
    touchMode: 'pad',
    homeSpotId: validSpotId,
    afk: true,
  });

  assert.equal(store.get(SESSION_PREFERENCE_STORAGE_KEYS.quietMode), 'true');
  assert.equal(store.get(SESSION_PREFERENCE_STORAGE_KEYS.status), 'busy');
  assert.equal(store.get(SESSION_PREFERENCE_STORAGE_KEYS.statusText), 'Reviewing notes');
  assert.equal(store.get(SESSION_PREFERENCE_STORAGE_KEYS.statusEmoji), '🎯');
  assert.equal(store.get(SESSION_PREFERENCE_STORAGE_KEYS.touchMode), 'pad');
  assert.equal(store.get(SESSION_PREFERENCE_STORAGE_KEYS.homeSpotId), validSpotId);
  assert.equal(store.size, 6, 'Must never persist transient afk key');

  const loaded = loadSessionPreferences(storage);
  assert.deepEqual(loaded, {
    quietMode: true,
    status: 'busy',
    statusText: 'Reviewing notes',
    statusEmoji: '🎯',
    statusExpiresAt: DEFAULT_STATUS_EXPIRES_AT,
    profileRole: DEFAULT_PROFILE_ROLE,
    profileBio: DEFAULT_PROFILE_BIO,
    profileLinks: [],
    touchMode: 'pad',
    homeSpotId: validSpotId,
  });
  assert.equal('afk' in loaded, false, 'Loaded preferences must never contain afk');

  // Partial update preserves untouched keys.
  saveSessionPreferences(storage, { quietMode: false });
  assert.deepEqual(loadSessionPreferences(storage), {
    quietMode: false,
    status: 'busy',
    statusText: 'Reviewing notes',
    statusEmoji: '🎯',
    statusExpiresAt: DEFAULT_STATUS_EXPIRES_AT,
    profileRole: DEFAULT_PROFILE_ROLE,
    profileBio: DEFAULT_PROFILE_BIO,
    profileLinks: [],
    touchMode: 'pad',
    homeSpotId: validSpotId,
  });

  // Corrupt values fall back cleanly to defaults.
  store.set(SESSION_PREFERENCE_STORAGE_KEYS.quietMode, 'corrupt');
  store.set(SESSION_PREFERENCE_STORAGE_KEYS.status, 'afk');
  store.set(SESSION_PREFERENCE_STORAGE_KEYS.statusEmoji, '🤖');
  store.set(SESSION_PREFERENCE_STORAGE_KEYS.touchMode, 'invalid-mode');
  store.set(SESSION_PREFERENCE_STORAGE_KEYS.homeSpotId, 'removed-spot-id');
  assert.deepEqual(loadSessionPreferences(storage), {
    quietMode: DEFAULT_QUIET_MODE,
    status: DEFAULT_PRESENCE_STATUS,
    statusText: 'Reviewing notes',
    statusEmoji: DEFAULT_STATUS_EMOJI,
    statusExpiresAt: DEFAULT_STATUS_EXPIRES_AT,
    profileRole: DEFAULT_PROFILE_ROLE,
    profileBio: DEFAULT_PROFILE_BIO,
    profileLinks: [],
    touchMode: DEFAULT_TOUCH_MODE,
    homeSpotId: DEFAULT_HOME_SPOT_ID,
  });

  // Null / unavailable storage falls back cleanly.
  assert.deepEqual(loadSessionPreferences(null), {
    quietMode: DEFAULT_QUIET_MODE,
    status: DEFAULT_PRESENCE_STATUS,
    statusText: DEFAULT_STATUS_TEXT,
    statusEmoji: DEFAULT_STATUS_EMOJI,
    statusExpiresAt: DEFAULT_STATUS_EXPIRES_AT,
    profileRole: DEFAULT_PROFILE_ROLE,
    profileBio: DEFAULT_PROFILE_BIO,
    profileLinks: [],
    touchMode: DEFAULT_TOUCH_MODE,
    homeSpotId: DEFAULT_HOME_SPOT_ID,
  });
  assert.doesNotThrow(() =>
    saveSessionPreferences(null, { quietMode: true, status: 'away', touchMode: 'pad' }),
  );

  // Storage throwing SecurityError / QuotaExceededError never throws.
  const brokenStorage = {
    getItem() {
      throw new Error('SecurityError');
    },
    setItem() {
      throw new Error('QuotaExceededError');
    },
  };
  assert.deepEqual(loadSessionPreferences(brokenStorage), {
    quietMode: DEFAULT_QUIET_MODE,
    status: DEFAULT_PRESENCE_STATUS,
    statusText: DEFAULT_STATUS_TEXT,
    statusEmoji: DEFAULT_STATUS_EMOJI,
    statusExpiresAt: DEFAULT_STATUS_EXPIRES_AT,
    profileRole: DEFAULT_PROFILE_ROLE,
    profileBio: DEFAULT_PROFILE_BIO,
    profileLinks: [],
    touchMode: DEFAULT_TOUCH_MODE,
    homeSpotId: DEFAULT_HOME_SPOT_ID,
  });
  assert.doesNotThrow(() =>
    saveSessionPreferences(brokenStorage, {
      quietMode: true,
      status: 'busy',
      statusText: 'Focus',
      statusEmoji: '🎯',
      touchMode: 'pad',
    }),
  );
});

test('loadSessionPreferences expires past statusExpiresAt on reload and clamps future values', () => {
  const now = 1_700_000_000_000;
  const store = new Map();
  const storage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };

  const validSpotId = spots[0].id;
  // Future expiry round-trips cleanly
  saveSessionPreferences(
    storage,
    {
      quietMode: true,
      status: 'busy',
      statusText: 'In a meeting',
      statusEmoji: '📅',
      statusExpiresAt: now + 30 * 60 * 1000,
      touchMode: 'pad',
      homeSpotId: validSpotId,
    },
    { now },
  );
  assert.equal(
    store.get(SESSION_PREFERENCE_STORAGE_KEYS.statusExpiresAt),
    String(now + 30 * 60 * 1000),
  );
  assert.deepEqual(loadSessionPreferences(storage, { now }), {
    quietMode: true,
    status: 'busy',
    statusText: 'In a meeting',
    statusEmoji: '📅',
    statusExpiresAt: now + 30 * 60 * 1000,
    profileRole: DEFAULT_PROFILE_ROLE,
    profileBio: DEFAULT_PROFILE_BIO,
    profileLinks: [],
    touchMode: 'pad',
    homeSpotId: validSpotId,
  });

  // Loading after expiry resets status, statusText, statusEmoji, and statusExpiresAt while keeping quietMode/touchMode/homeSpotId
  assert.deepEqual(loadSessionPreferences(storage, { now: now + 30 * 60 * 1000 }), {
    quietMode: true,
    status: DEFAULT_PRESENCE_STATUS,
    statusText: DEFAULT_STATUS_TEXT,
    statusEmoji: DEFAULT_STATUS_EMOJI,
    statusExpiresAt: DEFAULT_STATUS_EXPIRES_AT,
    profileRole: DEFAULT_PROFILE_ROLE,
    profileBio: DEFAULT_PROFILE_BIO,
    profileLinks: [],
    touchMode: 'pad',
    homeSpotId: validSpotId,
  });

  // Saving statusExpiresAt: null or homeSpotId: null removes the storage keys
  saveSessionPreferences(storage, { statusExpiresAt: null, homeSpotId: null }, { now });
  assert.equal(store.has(SESSION_PREFERENCE_STORAGE_KEYS.statusExpiresAt), false);
  assert.equal(store.has(SESSION_PREFERENCE_STORAGE_KEYS.homeSpotId), false);
});

test('visitor profile preferences sanitize control characters, truncate lengths, reject non-HTTPS URLs, and survive status expiry', () => {
  const now = 1_700_000_000_000;
  const store = new Map();
  const storage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };

  assert.equal(
    parseSavedProfileRole(`  Lead\u0000\tDesigner ${'x'.repeat(80)}`).length,
    PROFILE_ROLE_MAX,
  );
  assert.equal(
    parseSavedProfileBio(`  Building\n\tspaces ${'y'.repeat(200)}`).length,
    PROFILE_BIO_MAX,
  );

  // Reject non-HTTPS schemes and embedded credentials
  for (const badUrl of [
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'http://example.com',
    'file:///etc/passwd',
    'https://user:pass@example.com/path',
    'not-a-url',
  ]) {
    assert.equal(normalizeProfileLinkUrl(badUrl), '', `expected ${badUrl} to be rejected`);
  }

  const normalized = normalizeVisitorProfile({
    role: '  Product\tDesigner  ',
    bio: '  Hosting\nFriday critiques  ',
    links: [
      { label: 'Bad JS', url: 'javascript:alert(1)' },
      { label: 'Portfolio', url: 'https://maya.design/work' },
      { label: 'Data', url: 'data:text/plain,hi' },
      { label: '', url: 'https://www.github.com/maya' },
      { label: 'Third', url: 'https://extra.example.com' },
    ],
  });
  assert.equal(normalized.role, 'Product Designer');
  assert.equal(normalized.bio, 'Hosting Friday critiques');
  assert.equal(normalized.links.length, PROFILE_MAX_LINKS);
  assert.deepEqual(normalized.links, [
    { label: 'Portfolio', url: 'https://maya.design/work' },
    { label: 'github.com', url: 'https://www.github.com/maya' },
  ]);

  saveSessionPreferences(
    storage,
    {
      status: 'busy',
      statusText: 'In review',
      statusExpiresAt: now + 10_000,
      profileRole: normalized.role,
      profileBio: normalized.bio,
      profileLinks: normalized.links,
    },
    { now },
  );

  // Profile persists even after temporary status expires
  const afterExpiry = loadSessionPreferences(storage, { now: now + 20_000 });
  assert.equal(afterExpiry.status, DEFAULT_PRESENCE_STATUS);
  assert.equal(afterExpiry.statusText, DEFAULT_STATUS_TEXT);
  assert.equal(afterExpiry.profileRole, 'Product Designer');
  assert.equal(afterExpiry.profileBio, 'Hosting Friday critiques');
  assert.deepEqual(afterExpiry.profileLinks, normalized.links);

  // Corrupt JSON in profileLinks falls back cleanly to []
  store.set(SESSION_PREFERENCE_STORAGE_KEYS.profileLinks, '{not-json');
  assert.deepEqual(parseSavedProfileLinks('{not-json'), []);
  assert.deepEqual(loadSessionPreferences(storage, { now: now + 20_000 }).profileLinks, []);
});

test('hud-session.js hydrates saved preferences on fresh welcome without restoring stale afk or overwriting on disconnect/server updates', () => {
  assert.match(
    hudSessionSrc,
    /const initialSessionPreferences = loadSessionPreferences\(getLocalStorage\(\)\);\s*let quietMode = initialSessionPreferences\.quietMode;/,
    'Expected quietMode to hydrate from loadSessionPreferences',
  );
  assert.match(
    hudSessionSrc,
    /touchMode:\s*initialSessionPreferences\.touchMode/,
    'Expected navInput.touchMode to hydrate from loadSessionPreferences',
  );

  // setQuietMode defaults persist to syncServer so server-forced updates do not overwrite saved preferences.
  const setQuietSrc = extractBlock(
    hudSessionSrc,
    'function setQuietMode(next, { syncServer = true, notify = true, persist = syncServer } = {})',
  );
  assert.match(
    setQuietSrc,
    /if \(persist\)\s*\{\s*saveSessionPreferences\(getLocalStorage\(\),\s*\{\s*quietMode:\s*enabled\s*\}\);\s*\}/,
  );
  const applyQuietSrc = extractBlock(hudSessionSrc, 'function applyQuietState(id, enabled)');
  assert.match(
    applyQuietSrc,
    /setQuietMode\(nextQuiet,\s*\{\s*syncServer:\s*false,\s*notify:\s*false\s*\}\);/,
  );

  // sendPresenceStatus persists status/statusText/statusEmoji (never afk), and AFK transitions pass persist: false.
  const sendPresenceStart = hudSessionSrc.indexOf('function sendPresenceStatus(');
  assert.notEqual(sendPresenceStart, -1);
  const sendPresenceSrc = extractBlock(
    hudSessionSrc,
    hudSessionSrc.slice(sendPresenceStart, hudSessionSrc.indexOf(') {', sendPresenceStart) + 1),
  );
  assert.match(
    sendPresenceSrc,
    /if \(persist\)\s*\{\s*saveSessionPreferences\(getLocalStorage\(\),\s*\{\s*status,\s*statusText:\s*nextStatusText,\s*statusEmoji:\s*nextStatusEmoji,\s*statusExpiresAt:\s*nextStatusExpiresAt,?\s*\}\);\s*\}/,
  );
  assert.match(
    hudSessionSrc,
    /onAfkChange\(nextAfk\)\s*\{[\s\S]*?sendPresenceStatus\(self\.status,\s*nextAfk,\s*\{\s*persist:\s*false\s*\}\);/,
  );

  // setTouchMode persists only when persist is true; disconnect resets pass persist: false.
  const setTouchSrc = extractBlock(
    hudSessionSrc,
    'function setTouchMode(mode, { persist = true } = {})',
  );
  assert.match(
    setTouchSrc,
    /if \(persist\)\s*\{\s*saveSessionPreferences\(getLocalStorage\(\),\s*\{\s*touchMode:\s*next\s*\}\);\s*\}/,
  );
  const resetSrc = extractBlock(
    hudSessionSrc,
    'function resetSessionState({ preserveCameraMode = false } = {})',
  );
  assert.match(resetSrc, /setTouchMode\('joystick',\s*\{\s*persist:\s*false\s*\}\);/);
  const returnToLandingSrc = extractBlock(
    hudSessionSrc,
    'function returnToLanding(statusKey, { errorCode = null } = {})',
  );
  assert.match(returnToLandingSrc, /setTouchMode\('joystick',\s*\{\s*persist:\s*false\s*\}\);/);

  // arrive() hydrates saved preferences on fresh arrival with afk: false and syncs quiet_mode & status packets.
  const arriveSrc = extractBlock(hudSessionSrc, 'function arrive(packet, options = false)');
  assert.match(arriveSrc, /const isFreshArrival = !isReconnect && !isRoomSwitch;/);
  assert.match(
    arriveSrc,
    /const savedSessionPrefs = isFreshArrival \? loadSessionPreferences\(getLocalStorage\(\)\) : null;/,
  );
  assert.match(
    arriveSrc,
    /if \(isFreshArrival && savedSessionPrefs\)\s*\{[\s\S]*?self\.afk = false;[\s\S]*?\}/,
  );
  assert.match(
    arriveSrc,
    /if \(isFreshArrival && savedSessionPrefs && socket\?\.readyState === WebSocket\.OPEN\)\s*\{[\s\S]*?type:\s*'quiet_mode',\s*enabled:\s*true[\s\S]*?type:\s*'status',[\s\S]*?afk:\s*false/,
  );
  assert.match(
    arriveSrc,
    /if \(!isReconnect\)\s*\{\s*recordRoomVisit\?\.\(assignedRoomId\);\s*\}/,
    'Expected arrive() to record confirmed room visits after welcome',
  );
});

test('parseSavedRoomList normalizes, deduplicates, caps, rejects invalid slugs/objects, and survives corrupt JSON', () => {
  assert.deepEqual(parseSavedRoomList(null), []);
  assert.deepEqual(parseSavedRoomList(''), []);
  assert.deepEqual(parseSavedRoomList('{not-valid-json'), []);
  assert.deepEqual(parseSavedRoomList('{"room":"team-fiesta"}'), []);

  // Ignores objects (e.g. accidental passcode/invite blobs), invalid slugs, and duplicates.
  const raw = JSON.stringify([
    ' Team-Fiesta ',
    'team-fiesta',
    { id: 'secret', passcode: 'hunter2', invite: 'tok_123' },
    'bad room!',
    'a'.repeat(33),
    'design-crit',
    123,
    null,
  ]);
  assert.deepEqual(parseSavedRoomList(raw), ['team-fiesta', 'design-crit']);

  // Caps to requested limit while preserving order.
  const many = Array.from({ length: 20 }, (_, i) => `room-${i + 1}`);
  assert.equal(parseSavedRoomList(many, { max: MAX_RECENT_ROOMS }).length, MAX_RECENT_ROOMS);
  assert.equal(parseSavedRoomList(many, { max: MAX_FAVORITE_ROOMS }).length, MAX_FAVORITE_ROOMS);
  assert.deepEqual(parseSavedRoomList(many, { max: 3 }), ['room-1', 'room-2', 'room-3']);
});

test('recordRecentRoom, toggleFavoriteRoom, and removeSavedRoom handle overflow exclusion, caps, and storage errors without storing secrets', () => {
  const store = new Map();
  const storage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
  };

  // Auto-overflow rooms (main-2, main-3) are excluded from recents unless starred.
  let state = recordRecentRoom({ favoriteRooms: [], recentRooms: [] }, 'main-2');
  assert.deepEqual(state.recentRooms, []);
  state = recordRecentRoom(state, 'main-3');
  assert.deepEqual(state.recentRooms, []);
  state = recordRecentRoom(state, 'Team-Fiesta');
  assert.deepEqual(state.recentRooms, ['team-fiesta']);

  // Starring main-2 allows it to be recorded in recents too.
  const starred = toggleFavoriteRoom(state, 'main-2');
  assert.equal(starred.isFavorite, true);
  assert.deepEqual(starred.favoriteRooms, ['main-2']);
  const withStarredOverflow = recordRecentRoom(starred, 'main-2');
  assert.deepEqual(withStarredOverflow.recentRooms, ['main-2', 'team-fiesta']);

  // Unstarring removes from favorites without touching recents.
  const unstarred = toggleFavoriteRoom(withStarredOverflow, 'main-2');
  assert.equal(unstarred.isFavorite, false);
  assert.deepEqual(unstarred.favoriteRooms, []);
  assert.deepEqual(unstarred.recentRooms, ['main-2', 'team-fiesta']);

  // Removing with scope: 'recent' vs 'all'.
  const removedRecent = removeSavedRoom(
    { favoriteRooms: ['design-crit'], recentRooms: ['design-crit', 'coffee-chat'] },
    'design-crit',
    { scope: 'recent' },
  );
  assert.deepEqual(removedRecent.favoriteRooms, ['design-crit']);
  assert.deepEqual(removedRecent.recentRooms, ['coffee-chat']);

  const removedAll = removeSavedRoom(
    { favoriteRooms: ['design-crit'], recentRooms: ['design-crit', 'coffee-chat'] },
    'design-crit',
    { scope: 'all' },
  );
  assert.deepEqual(removedAll.favoriteRooms, []);
  assert.deepEqual(removedAll.recentRooms, ['coffee-chat']);

  // Storage round-trip persists only normalized slug arrays (never passcodes or invite tokens).
  recordRecentRoomVisit(storage, 'team-fiesta');
  recordRecentRoomVisit(storage, 'design-crit');
  toggleFavoriteRoomInStorage(storage, 'design-crit');
  assert.deepEqual(loadSavedRooms(storage), {
    favoriteRooms: ['design-crit'],
    recentRooms: ['design-crit', 'team-fiesta'],
  });
  const storedFavJson = store.get(SESSION_PREFERENCE_STORAGE_KEYS.favoriteRooms);
  const storedRecentJson = store.get(SESSION_PREFERENCE_STORAGE_KEYS.recentRooms);
  assert.equal(storedFavJson, '["design-crit"]');
  assert.equal(storedRecentJson, '["design-crit","team-fiesta"]');

  removeSavedRoomFromStorage(storage, 'team-fiesta', { scope: 'recent' });
  assert.deepEqual(loadSavedRooms(storage), {
    favoriteRooms: ['design-crit'],
    recentRooms: ['design-crit'],
  });

  // Malformed JSON and throwing storage degrade cleanly.
  store.set(SESSION_PREFERENCE_STORAGE_KEYS.favoriteRooms, '{broken');
  store.set(SESSION_PREFERENCE_STORAGE_KEYS.recentRooms, 'not-json');
  assert.deepEqual(loadSavedRooms(storage), { favoriteRooms: [], recentRooms: [] });

  const brokenStorage = {
    getItem() {
      throw new Error('SecurityError');
    },
    setItem() {
      throw new Error('QuotaExceededError');
    },
  };
  assert.deepEqual(loadSavedRooms(brokenStorage), { favoriteRooms: [], recentRooms: [] });
  assert.doesNotThrow(() =>
    saveSavedRooms(brokenStorage, { favoriteRooms: ['team-fiesta'], recentRooms: ['coffee-chat'] }),
  );
});
