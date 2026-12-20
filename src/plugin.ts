import { definePlugin } from '@frameplayer/plugin';
import { ready, refresh } from './account.svelte';
import { loadOptions } from './options.svelte';
import { granted, playback, reopen } from './playback';
import Catalog from './sections/films.svelte';
import Settings from './Settings.svelte';

export default definePlugin({
  sections: { films: Catalog },
  search: Catalog,
  settings: Settings,
  async start() {
    // The public catalog does not have to wait for the account service.
    void refresh();
    await Promise.all([loadOptions(), granted()]);
  },
  async open(request) {
    await ready;
    return reopen(request);
  },
  playback,
});
