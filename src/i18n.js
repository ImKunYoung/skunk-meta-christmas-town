import { registerLocaleData } from './i18n-core.js';
import * as localeData from './locale-data.js';

registerLocaleData(localeData);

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
