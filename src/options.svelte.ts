import { storage } from '@frameplayer/plugin';
import { account } from './account.svelte';

// Keep the 0.2.0 per-account key. The 0.2.1 copy used a single settings record.
const syncKey = (user: number) => 'syncWatched.' + user;
const openingsKey = 'compareOpenings';
export const options = $state({ openings: false, saving: false, error: false, revision: 0 });
let defaultSync = false;

export async function loadOptions() {
  try {
    const [legacy, openings] = await Promise.all([storage.get('settings'), storage.get(openingsKey)]);
    defaultSync = legacy?.mark !== false;
    options.openings = typeof openings === 'boolean' ? openings : legacy?.openings !== false;
  } catch {
    // Don't sync or fetch neighbours when we couldn't read the viewer's opt-out.
    options.error = true;
  }
}

export async function syncEnabled(user: number): Promise<boolean> {
  const saved = await storage.get(syncKey(user));
  return typeof saved === 'boolean' ? saved : defaultSync;
}

export async function changeOption(value: boolean, user?: number) {
  if (options.saving || (user && account.user?.id !== user)) return;
  options.saving = true;
  try {
    await storage.set(user ? syncKey(user) : openingsKey, value);
    if (!user) options.openings = value;
    else options.revision++;
    options.error = false;
  } catch {
    options.error = true;
  } finally {
    options.saving = false;
  }
}
