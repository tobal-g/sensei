export interface Settings {
  apiKey: string;
  /** Ask Haiku without a click when the dictionary is not enough. */
  autoExplain: boolean;
  /** Host names where selecting text does nothing. */
  offSites: string[];
}

const DEFAULTS: Settings = { apiKey: '', autoExplain: true, offSites: [] };

export async function readSettings(): Promise<Settings> {
  return { ...DEFAULTS, ...(await chrome.storage.local.get(DEFAULTS as unknown as Record<string, unknown>)) } as Settings;
}

export const saveSettings = (changes: Partial<Settings>) => chrome.storage.local.set(changes);
