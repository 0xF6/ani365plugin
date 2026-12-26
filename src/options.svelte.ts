import { storage } from '@frameplayer/plugin';
import { account } from './account.svelte';

// Keep the 0.2.0 per-account key. The 0.2.1 copy used a single settings record.
export type ListOption = 'syncWatched' | 'autoAdd';
const listKey = (user: number, option: ListOption) => option + '.' + user;
const openingsKey = 'compareOpenings';
export const options = $state({ openings: false, saving: false, error: false, revision: 0 });
const defaults: Record<ListOption, boolean> = { syncWatched: false, autoAdd: false };

export async function loadOptions() {
  try {
    const [legacy, openings] = await Promise.all([storage.get('settings'), storage.get(openingsKey)]);
    defaults.syncWatched = legacy?.mark !== false;
    defaults.autoAdd = true;
    options.openings = typeof openings === 'boolean' ? openings : legacy?.openings !== false;
  } catch {
    // Don't sync or fetch neighbours when we couldn't read the viewer's opt-out.
    options.error = true;
  }
}

export async function listOption(user: number, option: ListOption): Promise<boolean> {
  const saved = await storage.get(listKey(user, option));
  return typeof saved === 'boolean' ? saved : defaults[option];
}

export async function changeOption(value: boolean, setting?: { user: number; option: ListOption }) {
  if (options.saving || (setting && account.user?.id !== setting.user)) return;
  options.saving = true;
  try {
    await storage.set(setting ? listKey(setting.user, setting.option) : openingsKey, value);
    if (!setting) options.openings = value;
    else options.revision++;
    options.error = false;
  } catch {
    options.error = true;
  } finally {
    options.saving = false;
  }
}
