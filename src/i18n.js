import { registerLocaleData, registerLocaleMessages } from './i18n-core.js';
import { MESSAGES_EN_HUD } from './i18n-en-hud.js';
import { MESSAGES_KO_HUD } from './i18n-ko-hud.js';
import { MESSAGES_KO_STARTUP } from './i18n-ko-startup.js';
import * as localeDataEn from './locale-data-en.js';
import * as localeDataKo from './locale-data-ko.js';
import * as localeDataShared from './locale-data-shared.js';

registerLocaleMessages('en', MESSAGES_EN_HUD, 'hud');
registerLocaleMessages('ko', MESSAGES_KO_STARTUP, 'startup');
registerLocaleMessages('ko', MESSAGES_KO_HUD, 'hud');
registerLocaleData(localeDataShared, 'shared');
registerLocaleData(localeDataEn, 'en');
registerLocaleData(localeDataKo, 'ko');

export * from './i18n-core.js';
export {
  BENCH_LABEL_KO,
  BENCH_NAME_EN,
  CABLECAR_LABELS,
  EVENT_EN,
  NPC_EN,
  SPOT_EN,
  SPOT_KO,
  STATION_LABELS,
} from './locale-data.js';
