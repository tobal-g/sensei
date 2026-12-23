import type { ProviderId } from './providers';

export interface Settings {
  /** The AI service in use. */
  provider: ProviderId;
  keys: Partial<Record<ProviderId, string>>;
  /** Only the models that someone chose. */
  models: Partial<Record<ProviderId, string>>;
  /** Of the server that is not one of the known services. */
  address: string;
  /** Ask the AI without a click when the dictionary is not enough. */
  autoExplain: boolean;
  /** Host names where selecting text does nothing. */
  offSites: string[];
}

const DEFAULTS: Settings = { provider: 'claude', keys: {}, models: {}, address: '', autoExplain: true, offSites: [] };

export async function readSettings(): Promise<Settings> {
  // Before version 1.6 there was one key, and it was for Claude.
  const { apiKey, ...stored } = await chrome.storage.local.get({ ...DEFAULTS, apiKey: '' } as Record<string, unknown>);
  const settings = stored as unknown as Settings;
  return apiKey && settings.keys.claude === undefined ? { ...settings, keys: { ...settings.keys, claude: apiKey as string } } : settings;
}

export const saveSettings = (changes: Partial<Settings>) => chrome.storage.local.set(changes);

/** Changes the key and the model of one service and leaves the others alone. */
export async function saveService(id: ProviderId, { key, model }: { key?: string; model?: string }, more: Partial<Settings> = {}) {
  const { keys, models } = await readSettings();
  await saveSettings({ ...more, ...(key === undefined ? {} : { keys: { ...keys, [id]: key } }), ...(model === undefined ? {} : { models: { ...models, [id]: model } }) });
  if (key !== undefined) await chrome.storage.local.remove('apiKey');
}
