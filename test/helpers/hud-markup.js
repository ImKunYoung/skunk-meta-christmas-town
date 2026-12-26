import { readFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url);

export const HUD_MARKUP_FILES = [
  'src/hud-shell.js',
  'src/hud-photo-shell.js',
  'src/hud-settings-popover.js',
  'src/hud-onboarding.js',
  'src/hud-touch-controls.js',
  'src/hud-nav-pad.js',
  'src/hud-meeting-reader.js',
];

export function readAllHudMarkup() {
  return HUD_MARKUP_FILES.map((file) => readFileSync(new URL(file, root), 'utf8')).join('\n');
}
