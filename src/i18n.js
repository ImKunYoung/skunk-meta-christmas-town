import { registerLocaleData, registerLocaleMessages } from './i18n-core.js';
import { MESSAGES_KO } from './i18n-ko.js';
import * as localeDataEn from './locale-data-en.js';
import * as localeDataKo from './locale-data-ko.js';
import * as localeDataShared from './locale-data-shared.js';

registerLocaleMessages('ko', MESSAGES_KO);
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
