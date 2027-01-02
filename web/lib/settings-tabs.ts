/** The settings sections, grouped into link tabs. Kept in one place so a deep link and a tab stay in step. */
export const SETTINGS_TABS = [
  { id: 'appearance', label: 'Appearance' },
  { id: 'connection', label: 'Connection' },
  { id: 'sorting', label: 'Sorting' },
  { id: 'templates', label: 'Templates' },
  { id: 'data', label: 'Export & data' },
  { id: 'system', label: 'System' },
] as const;

export type SettingsTabId = (typeof SETTINGS_TABS)[number]['id'];

/** Existing anchors on Settings, so a saved link still opens the panel that holds its section. */
export const SETTINGS_SECTION_TAB: Record<string, SettingsTabId> = {
  'appearance-h': 'appearance',
  'connect-h': 'connection',
  'devices-h': 'connection',
  'calendar-h': 'connection',
  'gmail-h': 'connection',
  'prolife-h': 'connection',
  'judge-h': 'sorting',
  'templates-h': 'templates',
  'export-h': 'data',
  'ignored-h': 'data',
  'import-h': 'data',
  'csv-h': 'data',
  'trash-h': 'data',
  'health-h': 'system',
  'account-h': 'system',
};

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export function parseSettingsTab(raw: unknown): SettingsTabId | undefined {
  return SETTINGS_TABS.find((tab) => tab.id === raw)?.id;
}

export function settingsTabForSection(id: string): SettingsTabId | undefined {
  return Object.hasOwn(SETTINGS_SECTION_TAB, id) ? SETTINGS_SECTION_TAB[id] : undefined;
}

export const settingsTabHref = (id: SettingsTabId) => `/settings?tab=${id}`;

/** Google sends the owner back with `?gmail=...`; that result belongs to the Connection tab. */
export function initialSettingsTab(params: { tab?: string | string[]; gmail?: string | string[] }): SettingsTabId {
  if (first(params.gmail)) return 'connection';
  return parseSettingsTab(first(params.tab)) ?? 'appearance';
}
