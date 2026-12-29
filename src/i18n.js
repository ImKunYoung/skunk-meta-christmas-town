import { registerLocaleData, registerLocaleMessages, registerNpcDialogue } from './i18n-core.js';
import { MESSAGES_EN_HUD } from './i18n-en-hud.js';
import { MESSAGES_KO_HUD } from './i18n-ko-hud.js';
import { MESSAGES_KO_STARTUP } from './i18n-ko-startup.js';
import * as localeDataEn from './locale-data-en.js';
import * as localeDataKo from './locale-data-ko.js';
import * as localeDataShared from './locale-data-shared.js';
import { NPC_DIALOGUE_EN } from './npc-dialogue-en.js';
import { NPC_DIALOGUE_KO } from './npc-dialogue-ko.js';

registerLocaleMessages('en', MESSAGES_EN_HUD, 'hud');
registerLocaleMessages('ko', MESSAGES_KO_STARTUP, 'startup');
registerLocaleMessages('ko', MESSAGES_KO_HUD, 'hud');
registerLocaleData(localeDataShared, 'shared');
registerLocaleData(localeDataEn, 'en');
registerLocaleData(localeDataKo, 'ko');
registerNpcDialogue('en', NPC_DIALOGUE_EN);
registerNpcDialogue('ko', NPC_DIALOGUE_KO);

function mergeNpcLocale(roles, dialogue) {
  const merged = {};
  for (const [id, entry] of Object.entries(roles)) {
    merged[id] = dialogue[id] ? { ...entry, ...dialogue[id] } : { ...entry };
  }
  return merged;
}

export const NPC_EN = mergeNpcLocale(localeDataEn.NPC_EN, NPC_DIALOGUE_EN);
export const NPC_KO = mergeNpcLocale(localeDataKo.NPC_KO, NPC_DIALOGUE_KO);

export * from './i18n-core.js';
export { ALEBRIJE_EN, BENCH_NAME_EN, EVENT_EN, SPOT_EN } from './locale-data-en.js';
export { BENCH_LABEL_KO, BENCH_NAME_KO, SPOT_KO } from './locale-data-ko.js';
export { CABLECAR_LABELS, STATION_LABELS } from './locale-data-shared.js';
export { NPC_DIALOGUE_EN } from './npc-dialogue-en.js';
export { NPC_DIALOGUE_KO } from './npc-dialogue-ko.js';
