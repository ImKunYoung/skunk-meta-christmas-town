import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { spots } from '../shared/navigation.js';
import { MESSAGES, t as realT, setLocale } from '../src/i18n.js';
import { createChatScopeRenderState, syncChatScopeControls } from '../src/roster-perf.js';

const hudSessionJs = fs.readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
const hudShellJs = fs.readFileSync(new URL('../src/hud-shell.js', import.meta.url), 'utf8');
const hudShellCss = fs.readFileSync(new URL('../src/hud-shell.css', import.meta.url), 'utf8');

function createMockElement() {
  let hidden = false;
  let textContent = '';
  const attrs = new Map();
  let writes = 0;
  return {
    get writes() {
      return writes;
    },
    resetWrites() {
      writes = 0;
    },
    get hidden() {
      return hidden;
    },
    set hidden(value) {
      writes += 1;
      hidden = Boolean(value);
    },
    get textContent() {
      return textContent;
    },
    set textContent(value) {
      writes += 1;
      textContent = String(value);
    },
    getAttribute(name) {
      return attrs.get(name) ?? null;
    },
    setAttribute(name, value) {
      writes += 1;
      attrs.set(name, String(value));
    },
  };
}

test('syncChatScopeControls keeps Nearby tab label and compact status pill live on Nearby tab and private zones', () => {
  setLocale('en');
  const chatScopeBar = createMockElement();
  const chatScopePills = createMockElement();
  const chatScopeStatus = createMockElement();
  const chatScopeStatusText = createMockElement();
  const chatScopeStatusSr = createMockElement();
  const chatScopeRoomBtn = createMockElement();
  const chatScopeNearbyBtn = createMockElement();
  const chatTabNearbyLabel = createMockElement();
  const state = createChatScopeRenderState();
  const consejo = spots.find((spot) => spot.id === 'meeting-consejo');
  assert.ok(consejo, 'expected meeting-consejo private zone in shared/district.js');

  const sync = (overrides = {}) =>
    syncChatScopeControls({
      state,
      chatBodyHidden: false,
      chatScopeBar,
      chatScopePills,
      chatScopeStatus,
      chatScopeStatusText,
      chatScopeStatusSr,
      chatScopeRoomBtn,
      chatScopeNearbyBtn,
      chatTabNearbyLabel,
      activeTab: 'all',
      dmActive: false,
      isNearby: false,
      nearbyCount: 2,
      privateZone: null,
      localizeSpot: (spot) => ({ name: spot.name }),
      locale: 'en:1:1',
      t: realT,
      silentMetres: 26,
      ...overrides,
    });

  // All tab: scope bar and toggle pills visible, status pill hidden, Nearby tab label has live count.
  assert.equal(sync(), true);
  assert.equal(chatScopeBar.hidden, false);
  assert.equal(chatScopePills.hidden, false);
  assert.equal(chatScopeStatus.hidden, true);
  assert.equal(chatScopeStatus.getAttribute('aria-label'), null);
  assert.equal(chatTabNearbyLabel.textContent, 'Nearby (2)');
  assert.equal(chatScopeNearbyBtn.textContent, 'Nearby (2)');
  assert.equal(
    chatScopeNearbyBtn.getAttribute('aria-label'),
    'Nearby (2), visitors within 26 metres',
  );
  assert.ok(
    chatScopeNearbyBtn.getAttribute('aria-label').startsWith(chatScopeNearbyBtn.textContent),
  );

  // Switching to Nearby tab keeps #chat-scope visible in compact status-pill mode.
  assert.equal(sync({ activeTab: 'nearby', isNearby: true, nearbyCount: 4 }), true);
  assert.equal(chatScopeBar.hidden, false);
  assert.equal(chatScopePills.hidden, true);
  assert.equal(chatScopeStatus.hidden, false);
  assert.equal(chatScopeStatus.getAttribute('aria-label'), null);
  assert.equal(chatScopeStatusText.textContent, 'Nearby (4)');
  assert.equal(
    chatScopeStatusSr.textContent,
    realT('chat.scopeNearbyAria', { count: 4, metres: 26 }),
  );
  assert.equal(chatTabNearbyLabel.textContent, 'Nearby (4)');

  // Entering a private zone on the Nearby tab displays the active private-zone name and live count.
  assert.equal(
    sync({ activeTab: 'nearby', isNearby: true, nearbyCount: 3, privateZone: consejo }),
    true,
  );
  assert.equal(chatScopeBar.hidden, false);
  assert.equal(chatScopeStatus.hidden, false);
  assert.equal(chatScopeStatus.getAttribute('aria-label'), null);
  assert.equal(chatScopeStatusText.textContent, `Private · ${consejo.name} (3)`);
  assert.equal(
    chatScopeStatusSr.textContent,
    realT('chat.scopePrivateAria', { count: 3, name: consejo.name }),
  );
  assert.equal(chatTabNearbyLabel.textContent, 'Private (3)');

  // Unchanged steady-state tick writes nothing.
  for (const el of [
    chatScopeBar,
    chatScopePills,
    chatScopeStatus,
    chatScopeStatusText,
    chatScopeStatusSr,
    chatScopeRoomBtn,
    chatScopeNearbyBtn,
    chatTabNearbyLabel,
  ]) {
    el.resetWrites();
  }
  assert.equal(
    sync({ activeTab: 'nearby', isNearby: true, nearbyCount: 3, privateZone: consejo }),
    false,
  );
  assert.equal(chatScopeBar.writes, 0);
  assert.equal(chatScopeStatus.writes, 0);
  assert.equal(chatScopeStatusText.writes, 0);
  assert.equal(chatScopeStatusSr.writes, 0);
  assert.equal(chatTabNearbyLabel.writes, 0);

  // Room and DM tabs hide #chat-scope while keeping Nearby tab count fresh.
  assert.equal(
    sync({ activeTab: 'room', isNearby: false, nearbyCount: 5, privateZone: null }),
    true,
  );
  assert.equal(chatScopeBar.hidden, true);
  assert.equal(chatTabNearbyLabel.textContent, 'Nearby (5)');

  assert.equal(sync({ activeTab: 'dm', dmActive: false, isNearby: false, nearbyCount: 1 }), true);
  assert.equal(chatScopeBar.hidden, true);
  assert.equal(chatTabNearbyLabel.textContent, 'Nearby (1)');

  // Locale switch updates Korean copy for both Nearby tab and private-zone status pill.
  setLocale('ko');
  assert.equal(
    sync({
      activeTab: 'nearby',
      isNearby: true,
      nearbyCount: 2,
      privateZone: consejo,
      locale: 'ko:1:1',
    }),
    true,
  );
  assert.equal(chatScopeBar.hidden, false);
  assert.equal(chatScopeStatus.getAttribute('aria-label'), null);
  assert.equal(chatScopeStatusText.textContent, `비공개 · ${consejo.name} (2)`);
  assert.equal(
    chatScopeStatusSr.textContent,
    realT('chat.scopePrivateAria', { count: 2, name: consejo.name }),
  );
  assert.equal(chatTabNearbyLabel.textContent, '비공개 (2)');
  setLocale('en');

  // Fallback when child status spans are omitted writes nearbyAriaText to textContent without aria-label.
  const fallbackStatus = createMockElement();
  const fallbackState = createChatScopeRenderState();
  assert.equal(
    syncChatScopeControls({
      state: fallbackState,
      chatBodyHidden: false,
      chatScopeBar: createMockElement(),
      chatScopePills: createMockElement(),
      chatScopeStatus: fallbackStatus,
      activeTab: 'nearby',
      dmActive: false,
      isNearby: true,
      nearbyCount: 2,
      privateZone: null,
      localizeSpot: (spot) => ({ name: spot.name }),
      locale: 'en:1:1',
      t: realT,
      silentMetres: 26,
    }),
    true,
  );
  assert.equal(fallbackStatus.getAttribute('aria-label'), null);
  assert.equal(fallbackStatus.textContent, realT('chat.scopeNearbyAria', { count: 2, metres: 26 }));
});

test('hud-session.js guards blocked DM typing, tab switches, submit, and clearChatTarget announcements', () => {
  const blockedFn = hudSessionJs.match(/function isChatComposerBlocked\(\)\s*\{([\s\S]*?)\n {2}\}/);
  assert.ok(blockedFn, 'expected shared isChatComposerBlocked() helper in src/hud-session.js');
  assert.match(blockedFn[1], /!chatTarget\s*&&\s*chatChannels\.getActiveTab\(\)\s*===\s*'dm'/);

  const inputFn = hudSessionJs.match(/function handleLocalChatInput\(\)\s*\{([\s\S]*?)\n {2}\}/);
  assert.ok(inputFn, 'expected handleLocalChatInput() in src/hud-session.js');
  assert.match(
    inputFn[1],
    /if\s*\(isChatComposerBlocked\(\)\)\s*\{\s*stopLocalTyping\(\{\s*send:\s*true\s*\}\);\s*return;\s*\}/,
  );

  const tabFn = hudSessionJs.match(
    /function applyChatTabSelection\([^)]*\)\s*\{([\s\S]*?)\n {2}\}/,
  );
  assert.ok(tabFn, 'expected applyChatTabSelection() in src/hud-session.js');
  assert.match(
    tabFn[1],
    /if\s*\(isChatComposerBlocked\(\)\)\s*\{\s*stopLocalTyping\(\{\s*send:\s*true\s*\}\);\s*\}/,
  );

  const submitFn = hudSessionJs.match(
    /chatForm\.addEventListener\('submit',\s*\(event\)\s*=>\s*\{([\s\S]*?)\n {2}\}\);/,
  );
  assert.ok(submitFn, 'expected chatForm submit listener in src/hud-session.js');
  assert.match(
    submitFn[1],
    /if\s*\(isChatComposerBlocked\(\)\)\s*\{\s*stopLocalTyping\(\{\s*send:\s*true\s*\}\);/,
  );

  const clearFn = hudSessionJs.match(/function clearChatTarget\([^)]*\)\s*\{([\s\S]*?)\n {2}\}/);
  assert.ok(clearFn, 'expected clearChatTarget() in src/hud-session.js');
  assert.match(
    clearFn[1],
    /if\s*\(isChatComposerBlocked\(\)\)\s*\{\s*announcer\.announcePolite\(t\('chat\.dmCleared'\)/,
  );
});

test('hud-shell markup, mobile CSS order, and EN/KO i18n keys anchor labeled #chat-scope above #chat-form', () => {
  assert.match(
    hudShellJs,
    /<div id="chat-scope"[\s\S]*?id="chat-scope-label"[^>]*data-i18n="chat\.scopeLabel"[\s\S]*?id="chat-scope-pills"[\s\S]*?<span id="chat-scope-status" class="chat-scope-status" hidden><span id="chat-scope-status-text" aria-hidden="true"><\/span><span id="chat-scope-status-sr" class="sr-only"><\/span><\/span>[\s\S]*?<\/div>\s*<form id="chat-form"/,
  );
  assert.match(hudShellJs, /id="chat-tab-nearby"[\s\S]*?id="chat-tab-nearby-label"/);

  const narrowCoarseBlock = hudShellCss.match(
    /@media \(pointer: coarse\) and \(max-width: 420px\)\s*\{([\s\S]*?)\n\}/,
  );
  assert.ok(narrowCoarseBlock, 'expected mobile <= 420px coarse block in src/hud-shell.css');
  assert.doesNotMatch(
    narrowCoarseBlock[1],
    /order:\s*-2\b/,
    'mobile .chat-tabs must not invert DOM order with order: -2',
  );
  assert.doesNotMatch(
    narrowCoarseBlock[1],
    /order:\s*-1\b/,
    'mobile .chat-scope must not invert DOM order with order: -1',
  );
  assert.match(
    narrowCoarseBlock[1],
    /#hud\[data-chat-open="true"\]\s+#chat-log\s*\{[^}]*height:\s*min\(224px,\s*35dvh\)/,
  );

  for (const key of ['chat.scopeLabel', 'chat.scopePrivateStatus', 'chat.dmCleared']) {
    assert.ok(MESSAGES.en[key], `Missing EN message for ${key}`);
    assert.ok(MESSAGES.ko[key], `Missing KO message for ${key}`);
    assert.ok(/[가-힣]/.test(MESSAGES.ko[key]), `Expected Hangul in KO message for ${key}`);
  }

  for (const locale of ['en', 'ko']) {
    setLocale(locale);
    const nearbyVisible = realT('chat.scopeNearby', { count: 3 });
    const nearbyAria = realT('chat.scopeNearbyAria', { count: 3, metres: 26 });
    assert.ok(
      nearbyAria.startsWith(nearbyVisible),
      `chat.scopeNearbyAria (${locale}) must start with visible chat.scopeNearby ("${nearbyVisible}"): "${nearbyAria}"`,
    );

    const privateVisible = realT('chat.scopePrivate', { count: 2 });
    const privateAria = realT('chat.scopePrivateAria', { count: 2, name: 'El Consejo' });
    assert.ok(
      privateAria.startsWith(privateVisible),
      `chat.scopePrivateAria (${locale}) must start with visible chat.scopePrivate ("${privateVisible}"): "${privateAria}"`,
    );
  }
  setLocale('en');
});

test('hud-session.js scopes drafts across tab/scope/target switches and suppresses phantom typing on setChatScope', () => {
  const scopeFn = hudSessionJs.match(/function setChatScope\([^)]*\)\s*\{([\s\S]*?)\n {2}\}/);
  assert.ok(scopeFn, 'expected setChatScope() in src/hud-session.js');
  assert.match(scopeFn[1], /runChatDraftTransition/);
  assert.doesNotMatch(
    scopeFn[1],
    /handleLocalChatInput\(/,
    'setChatScope() must not call handleLocalChatInput() and emit phantom typing indicators',
  );
  assert.match(scopeFn[1], /syncChatComposerUi\(\)/);

  const tabFn = hudSessionJs.match(
    /function applyChatTabSelection\([^)]*\)\s*\{([\s\S]*?)\n {2}\}/,
  );
  assert.ok(tabFn, 'expected applyChatTabSelection() in src/hud-session.js');
  assert.match(tabFn[1], /runChatDraftTransition/);

  const setTargetFn = hudSessionJs.match(/function setChatTarget\([^)]*\)\s*\{([\s\S]*?)\n {2}\}/);
  assert.ok(setTargetFn, 'expected setChatTarget() in src/hud-session.js');
  assert.match(setTargetFn[1], /runChatDraftTransition/);

  const clearTargetFn = hudSessionJs.match(
    /function clearChatTarget\([^)]*\)\s*\{([\s\S]*?)\n {2}\}/,
  );
  assert.ok(clearTargetFn, 'expected clearChatTarget() in src/hud-session.js');
  assert.match(clearTargetFn[1], /runChatDraftTransition/);

  const completeSentFn = hudSessionJs.match(
    /function completeSentChatMessage\([^)]*\)\s*\{([\s\S]*?)\n {2}\}/,
  );
  assert.ok(completeSentFn, 'expected completeSentChatMessage() in src/hud-session.js');
  assert.match(completeSentFn[1], /clearChatDraftForKey\(/);

  const submitFn = hudSessionJs.match(
    /chatForm\.addEventListener\('submit',\s*\(event\)\s*=>\s*\{([\s\S]*?)\n {2}\}\);/,
  );
  assert.ok(submitFn, 'expected chatForm submit listener in src/hud-session.js');
  assert.match(submitFn[1], /clearChatDraftForKey\(getActiveChatDraftKey\(\)\)/);

  assert.match(hudShellJs, /id="chat-tab-room-draft"[^>]*class="chat-tab-draft"/);
  assert.match(hudShellJs, /id="chat-tab-nearby-draft"[^>]*class="chat-tab-draft"/);
  assert.match(hudShellJs, /id="chat-tab-dm-draft"[^>]*class="chat-tab-draft"/);
  assert.match(hudShellCss, /\.chat-tab-draft,\s*\.chat-dm-chip-draft\s*\{/);

  for (const key of [
    'chat.draftBadge',
    'chat.tabDraftAria',
    'chat.tabUnreadDraftAria',
    'chat.tabMutedDraftAria',
    'chat.tabMutedUnreadDraftAria',
    'chat.dmThreadDraftAria',
    'chat.dmThreadUnreadDraftAria',
    'chat.dmThreadMutedDraftAria',
    'chat.dmThreadMutedUnreadDraftAria',
  ]) {
    assert.ok(MESSAGES.en[key], `Missing EN message for ${key}`);
    assert.ok(MESSAGES.ko[key], `Missing KO message for ${key}`);
    assert.ok(/[가-힣]/.test(MESSAGES.ko[key]), `Expected Hangul in KO message for ${key}`);
  }

  // WCAG 2.2 SC 2.5.3 Label in Name (Technique G208): every draft aria-label must start
  // with the normalized visible tab/thread label followed by the visible chat.draftBadge text
  // (and the unread count immediately after for unread+draft combinations).
  const normalizeLabel = (value) =>
    value
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const draftAriaChecks = [
    { key: 'chat.tabDraftAria', placeholder: 'tab', hasUnread: false },
    { key: 'chat.tabUnreadDraftAria', placeholder: 'tab', hasUnread: true },
    { key: 'chat.tabMutedDraftAria', placeholder: 'tab', hasUnread: false },
    { key: 'chat.tabMutedUnreadDraftAria', placeholder: 'tab', hasUnread: true },
    { key: 'chat.dmThreadDraftAria', placeholder: 'name', hasUnread: false },
    { key: 'chat.dmThreadUnreadDraftAria', placeholder: 'name', hasUnread: true },
    { key: 'chat.dmThreadMutedDraftAria', placeholder: 'name', hasUnread: false },
    { key: 'chat.dmThreadMutedUnreadDraftAria', placeholder: 'name', hasUnread: true },
  ];

  for (const locale of ['en', 'ko']) {
    const messages = MESSAGES[locale];
    const draftBadge = messages['chat.draftBadge'];
    for (const { key, placeholder, hasUnread } of draftAriaChecks) {
      const sampleLabel = placeholder === 'tab' ? messages['chat.tabRoom'] : 'Alex';
      const renderedAria = messages[key]
        .replaceAll(`{${placeholder}}`, sampleLabel)
        .replaceAll('{count}', '2');
      const expectedVisible = hasUnread
        ? `${sampleLabel} ${draftBadge} 2`
        : `${sampleLabel} ${draftBadge}`;
      const normalizedAria = normalizeLabel(renderedAria);
      const normalizedVisible = normalizeLabel(expectedVisible);
      assert.ok(
        normalizedAria.startsWith(normalizedVisible),
        `SC 2.5.3 Label in Name (${locale}) ${key}: "${normalizedAria}" must start with "${normalizedVisible}"`,
      );
    }
  }
});
