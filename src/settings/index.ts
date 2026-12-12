// Settings and privacy (s21). Registers no slot; the integrator puts the screens on /settings and /privacy.
export { SettingsScreen, GUIDANCE_LINE } from './SettingsScreen';
export { PrivacyScreen } from './PrivacyScreen';
export { CreditsList } from './Credits';
export { buildExport, downloadExport, exportFileName, type MalEExport } from './export';
export { deleteEverything, DELETE_STEPS, REAUTH_TEXT, type DeleteOutcome, type DeleteProgress } from './deleteAll';
export { changeCity, cityChangedText, reportAbout, setUsageCounts } from './actions';
export { APP_VERSION } from './version';
