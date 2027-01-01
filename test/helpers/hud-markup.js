import { readdirSync, readFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const srcDir = new URL('src/', root);

export const HUD_MARKUP_FILES = [
  'src/hud-shell.js',
  'src/hud-photo-shell.js',
  'src/hud-settings-popover.js',
  'src/hud-room-switcher.js',
  'src/hud-onboarding.js',
  'src/hud-touch-controls.js',
  'src/hud-nav-pad.js',
  'src/hud-meeting-reader.js',
  'src/live-captions-hud.js',
  'src/chat-emoji-popover.js',
  'src/hud-solo-welcome.js',
  'src/hud-mic-recovery.js',
  'src/hud-connection-banner.js',
  'src/chat-mention-popover.js',
  'src/wayfinding.js',
  'src/webcam-runtime.js',
  'src/hud-toasts.js',
  'src/active-speaker-hud.js',
];

export const HUD_STYLE_FILES = readdirSync(srcDir)
  .filter((file) => file.endsWith('.css'))
  .sort((a, b) => {
    if (a === 'style.css') return -1;
    if (b === 'style.css') return 1;
    return a.localeCompare(b);
  })
  .map((file) => `src/${file}`);

export function readAllHudMarkup() {
  return HUD_MARKUP_FILES.map((file) => readFileSync(new URL(file, root), 'utf8')).join('\n');
}

export function readAllHudStyleEntries() {
  return HUD_STYLE_FILES.map((file) => ({
    file,
    css: readFileSync(new URL(file, root), 'utf8'),
  }));
}

export function readAllHudStyles() {
  return readAllHudStyleEntries()
    .map(({ css }) => css)
    .join('\n');
}
