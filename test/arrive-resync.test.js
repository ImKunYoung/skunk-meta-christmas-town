import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { clampPhotoFov, PHOTO_FOV_DEFAULT } from '../src/camera-settings.js';
import { shouldShowVoiceRangeHalo } from '../src/voice-halo-config.js';

const hudSessionSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
const worldSrc = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');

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

test('arrive() closes open @ mention popover during room-switch cleanup without clearing chat draft text', () => {
  const arriveSrc = extractBlock(hudSessionSrc, 'function arrive(packet, options = false)');
  const roomSwitchBlock = extractBlock(arriveSrc, 'if (isRoomSwitch)');
  const returnToLandingSrc = extractBlock(
    hudSessionSrc,
    'function returnToLanding(statusKey, { errorCode = null } = {})',
  );
  const helperStart = hudSessionSrc.indexOf('function resetChatAndRosterState(');
  assert.notEqual(helperStart, -1, 'Expected to find "function resetChatAndRosterState("');
  const helperBodyAnchor = hudSessionSrc.indexOf(') {', helperStart);
  assert.notEqual(helperBodyAnchor, -1, 'Expected body brace for resetChatAndRosterState');
  const teardownHelperSrc = extractBlock(
    hudSessionSrc,
    hudSessionSrc.slice(helperStart, helperBodyAnchor + 1),
  );

  assert.match(
    roomSwitchBlock,
    /resetChatAndRosterState\(\{\s*stopTypingBeforeClearTarget:\s*false,\s*clearWaypoint:\s*true,\s*clearOfflineOutbox:\s*true,?\s*\}\);/,
    'arrive() room-switch cleanup must delegate to resetChatAndRosterState()',
  );
  assert.match(
    returnToLandingSrc,
    /resetChatAndRosterState\(\{\s*stopTypingBeforeClearTarget:\s*true,?\s*\}\);/,
    'returnToLanding() must delegate to resetChatAndRosterState()',
  );
  assert.equal(
    /chatInput\.value\s*=/.test(teardownHelperSrc),
    false,
    'resetChatAndRosterState() must not clear or overwrite user-typed draft text in chatInput',
  );

  const closeMentionIdx = teardownHelperSrc.indexOf('closeMentionPopover();');
  const closeEmojiIdx = teardownHelperSrc.indexOf('setEmojiPopoverOpen(false);');
  assert.notEqual(closeMentionIdx, -1, 'resetChatAndRosterState() must call closeMentionPopover()');
  assert.notEqual(
    closeEmojiIdx,
    -1,
    'resetChatAndRosterState() must call setEmojiPopoverOpen(false)',
  );
  assert.ok(
    Math.abs(closeMentionIdx - closeEmojiIdx) < 80,
    'closeMentionPopover() must be called right next to setEmojiPopoverOpen(false)',
  );

  // Verify closeMentionPopover() clears candidates, hides popover, removes ARIA attrs,
  // and does not overwrite chatInput.value.
  const chatComposerPopoversSrc = readFileSync(
    new URL('../src/chat-composer-popovers.js', import.meta.url),
    'utf8',
  );
  const closeMentionSrc = extractBlock(chatComposerPopoversSrc, 'function closeMentionPopover()');
  assert.match(closeMentionSrc, /mentionCandidates\s*=\s*\[\]/);
  assert.match(closeMentionSrc, /chatMentionPopover\.hidden\s*=\s*true/);
  assert.match(closeMentionSrc, /chatMentionPopover\.replaceChildren\(\)/);
  assert.match(closeMentionSrc, /chatInput\.removeAttribute\('aria-expanded'\)/);
  assert.match(closeMentionSrc, /chatInput\.removeAttribute\('aria-activedescendant'\)/);
  assert.equal(
    /chatInput\.value\s*=/.test(closeMentionSrc),
    false,
    'closeMentionPopover() must not clear or overwrite user-typed draft text in chatInput',
  );
});

test('arrive() resyncs voice-range halo and restores Photo Mode FOV after updating local player and Photo Mode UI', () => {
  const arriveSrc = extractBlock(hudSessionSrc, 'function arrive(packet, options = false)');

  const setLocalPlayerIdx = arriveSrc.indexOf('world.setLocalPlayer(self);');
  const updatePhotoUiIdx = arriveSrc.indexOf('updatePhotoUI();');
  const photoFovMatch = arriveSrc.match(
    /if\s*\(\s*photoMode\s*\)\s*\{\s*world\.setPhotoFov\?\.\(photoZoomFov\);\s*\}/,
  );
  const syncHaloIdx = arriveSrc.indexOf('syncVoiceRangeHalo();');

  assert.notEqual(setLocalPlayerIdx, -1, 'arrive() must call world.setLocalPlayer(self)');
  assert.notEqual(updatePhotoUiIdx, -1, 'arrive() must call updatePhotoUI()');
  assert.ok(
    photoFovMatch,
    'arrive() must call world.setPhotoFov?.(photoZoomFov) only when photoMode is active',
  );
  assert.notEqual(syncHaloIdx, -1, 'arrive() must call syncVoiceRangeHalo()');

  assert.ok(
    setLocalPlayerIdx < updatePhotoUiIdx,
    'world.setLocalPlayer(self) must run before updatePhotoUI()',
  );
  assert.ok(
    updatePhotoUiIdx < photoFovMatch.index,
    'updatePhotoUI() must run before restoring world.setPhotoFov(photoZoomFov)',
  );
  assert.ok(updatePhotoUiIdx < syncHaloIdx, 'updatePhotoUI() must run before syncVoiceRangeHalo()');

  // Verify syncVoiceRangeHalo() forwards micState, photoMode, reducedMotion, and privateZone to world.
  const syncHaloSrc = extractBlock(hudSessionSrc, 'function syncVoiceRangeHalo()');
  assert.match(
    syncHaloSrc,
    /world\?\.setVoiceRangeHalo\?\.\(\{\s*micState,\s*photoMode,\s*reducedMotion:\s*motion\.paused,\s*privateZone:\s*privateZoneHud\.getActiveZone\(\),?\s*\}\)/,
  );
});

test('world.clear() keeps its existing contract while voice halo stays hidden in Photo Mode and custom photoZoomFov clamps cleanly', () => {
  const clearSrc = extractBlock(worldSrc, 'clear({ preserveCameraMode = false } = {})');
  assert.match(clearSrc, /micState:\s*'off'/);
  assert.match(clearSrc, /photoMode:\s*false/);
  assert.match(clearSrc, /photoFov\s*=\s*null/);

  // Voice halo visibility guard: visible for active mic outside Photo Mode, hidden in Photo Mode.
  assert.equal(
    shouldShowVoiceRangeHalo({ micState: 'on', photoMode: false, hasPlayer: true }),
    true,
  );
  assert.equal(
    shouldShowVoiceRangeHalo({ micState: 'on', photoMode: true, hasPlayer: true }),
    false,
  );
  // Fresh join starts with photoMode=false and micState='off', leaving default FOV untouched.
  assert.equal(
    shouldShowVoiceRangeHalo({ micState: 'off', photoMode: false, hasPlayer: true }),
    false,
  );
  assert.notEqual(clampPhotoFov(40), PHOTO_FOV_DEFAULT);
  assert.equal(clampPhotoFov(40), 40);
});
