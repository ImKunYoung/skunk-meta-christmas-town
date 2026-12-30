import { registerLocaleData, registerLocaleMessages, registerNpcDialogue } from './i18n-core.js';
import { MESSAGES_EN_CAPTIONS } from './i18n-en-captions.js';
import { MESSAGES_EN_HELP } from './i18n-en-help.js';
import { MESSAGES_EN_HUD } from './i18n-en-hud.js';
import { MESSAGES_EN_INVITE } from './i18n-en-invite.js';
import { MESSAGES_EN_MAP } from './i18n-en-map.js';
import { MESSAGES_EN_MEETING } from './i18n-en-meeting.js';
import { MESSAGES_EN_ONBOARDING } from './i18n-en-onboarding.js';
import { MESSAGES_EN_PHOTO } from './i18n-en-photo.js';
import { MESSAGES_EN_QUICK_JUMP } from './i18n-en-quick-jump.js';
import { MESSAGES_EN_WAYFINDING } from './i18n-en-wayfinding.js';
import { MESSAGES_EN_WEBCAM } from './i18n-en-webcam.js';
import { MESSAGES_KO_CAPTIONS } from './i18n-ko-captions.js';
import { MESSAGES_KO_HELP } from './i18n-ko-help.js';
import { MESSAGES_KO_HUD } from './i18n-ko-hud.js';
import { MESSAGES_KO_INVITE } from './i18n-ko-invite.js';
import { MESSAGES_KO_MAP } from './i18n-ko-map.js';
import { MESSAGES_KO_MEETING } from './i18n-ko-meeting.js';
import { MESSAGES_KO_ONBOARDING } from './i18n-ko-onboarding.js';
import { MESSAGES_KO_PHOTO } from './i18n-ko-photo.js';
import { MESSAGES_KO_QUICK_JUMP } from './i18n-ko-quick-jump.js';
import { MESSAGES_KO_STARTUP } from './i18n-ko-startup.js';
import { MESSAGES_KO_WAYFINDING } from './i18n-ko-wayfinding.js';
import { MESSAGES_KO_WEBCAM } from './i18n-ko-webcam.js';
import * as localeDataEn from './locale-data-en.js';
import * as localeDataKo from './locale-data-ko.js';
import * as localeDataShared from './locale-data-shared.js';
import { NPC_DIALOGUE_EN } from './npc-dialogue-en.js';
import { NPC_DIALOGUE_KO } from './npc-dialogue-ko.js';

registerLocaleMessages('en', MESSAGES_EN_HUD, 'hud');
registerLocaleMessages('en', MESSAGES_EN_MEETING, 'meeting');
registerLocaleMessages('en', MESSAGES_EN_MAP, 'map');
registerLocaleMessages('en', MESSAGES_EN_HELP, 'help');
registerLocaleMessages('en', MESSAGES_EN_INVITE, 'invite');
registerLocaleMessages('en', MESSAGES_EN_PHOTO, 'photo');
registerLocaleMessages('en', MESSAGES_EN_QUICK_JUMP, 'quickJump');
registerLocaleMessages('en', MESSAGES_EN_ONBOARDING, 'onboarding');
registerLocaleMessages('en', MESSAGES_EN_CAPTIONS, 'captions');
registerLocaleMessages('en', MESSAGES_EN_WEBCAM, 'webcam');
registerLocaleMessages('en', MESSAGES_EN_WAYFINDING, 'wayfinding');
registerLocaleMessages('ko', MESSAGES_KO_STARTUP, 'startup');
registerLocaleMessages('ko', MESSAGES_KO_HUD, 'hud');
registerLocaleMessages('ko', MESSAGES_KO_MEETING, 'meeting');
registerLocaleMessages('ko', MESSAGES_KO_MAP, 'map');
registerLocaleMessages('ko', MESSAGES_KO_HELP, 'help');
registerLocaleMessages('ko', MESSAGES_KO_INVITE, 'invite');
registerLocaleMessages('ko', MESSAGES_KO_PHOTO, 'photo');
registerLocaleMessages('ko', MESSAGES_KO_QUICK_JUMP, 'quickJump');
registerLocaleMessages('ko', MESSAGES_KO_ONBOARDING, 'onboarding');
registerLocaleMessages('ko', MESSAGES_KO_CAPTIONS, 'captions');
registerLocaleMessages('ko', MESSAGES_KO_WEBCAM, 'webcam');
registerLocaleMessages('ko', MESSAGES_KO_WAYFINDING, 'wayfinding');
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
