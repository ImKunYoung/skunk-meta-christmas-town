import { readFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url);

export const HUD_MARKUP_FILES = [
  'src/hud-shell.js',
  'src/hud-photo-shell.js',
  'src/hud-settings-popover.js',
  'src/hud-room-switcher.js',
  'src/hud-onboarding.js',
  'src/hud-touch-controls.js',
  'src/hud-nav-pad.js',
  'src/hud-meeting-reader.js',
];

export const HUD_STYLE_FILES = [
  'src/hud-shell.css',
  'src/hud-meeting-reader.css',
  'src/hud-onboarding.css',
  'src/hud-nav-controls.css',
  'src/hud-settings-popover.css',
  'src/hud-room-switcher.css',
  'src/hud-popover-tabs.css',
  'src/wayfinding.css',
  'src/offline-chat-outbox.css',
  'src/visitor-controls.css',
  'src/visitor-card.css',
];

export function readAllHudMarkup() {
  return HUD_MARKUP_FILES.map((file) => readFileSync(new URL(file, root), 'utf8')).join('\n');
}

export function readAllHudStyles() {
  return HUD_STYLE_FILES.map((file) => readFileSync(new URL(file, root), 'utf8')).join('\n');
}
