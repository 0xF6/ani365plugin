import type { PlaybackEvent } from '@frameplayer/plugin';
import { account, authenticated } from './account.svelte';
import { api, errorKey, type Translation } from './api';
import { listOption, type ListOption } from './options.svelte';

const watchedFraction = 0.9;

/** One episode, shared by its successive streams until the viewer leaves it. */
export class Viewing {
  private queue = Promise.resolve();
  private started = false;
  private marked = false;
  private retryOnExit = false;

  constructor(private readonly user: number, private readonly seriesId: number) {}

  private signedIn() {
    return !account.busy && account.user?.id === this.user;
  }

  private async enabled(option: ListOption) {
    if (!this.signedIn()) return false;
    try {
      return await listOption(this.user, option) && this.signedIn();
    } catch {
      if (this.signedIn()) account.error = 'error.storage';
      return false;
    }
  }

  start() {
    if (!this.started) {
      this.started = true;
      this.queue = this.addMissingTitle();
    }
    return this.queue;
  }

  private async addMissingTitle() {
    if (!await this.enabled('autoAdd')) return;
    try {
      const current = await authenticated(token => api.entry(token, this.seriesId));
      if (current !== null || !await this.enabled('autoAdd')) return;
      // Only create. A concurrent add from another device must win unchanged.
      await authenticated(token => api.saveEntry(token, this.seriesId, false, { status: 'watching', episodes: 0 }));
    } catch (e) {
      if (!this.signedIn()) return;
      if (errorKey(e) !== 'error.conflict') {
        account.error = 'error.autoAdd';
        return;
      }
    }
    account.listVersion++;
  }

  async report(event: PlaybackEvent, track: Translation, duration: number) {
    if (this.marked || event.replacedBy !== undefined) return;
    const final = event.type === 'ended' || event.type === 'stopped';
    if (this.retryOnExit && !final) return;
    if (event.type !== 'ended') {
      if (!Number.isFinite(duration) || duration <= 0 ||
          !Number.isFinite(event.position) || event.position < duration * watchedFraction) return;
    }

    // Events can overlap. A stop or the end of the file can retry a failed
    // request, but a normal progress tick must never submit the same mark twice.
    this.queue = this.queue.then(() => {
      if (!this.marked && (final || !this.retryOnExit)) return this.mark(track.id);
    });
    await this.queue;
  }

  private async mark(translationId: number) {
    if (!await this.enabled('syncWatched')) return;
    try {
      await authenticated(token => api.markWatched(token, translationId));
      this.marked = true;
      if (account.error === 'error.watched' || account.error === 'error.autoAdd') account.error = '';
      account.listVersion++;
    } catch {
      this.retryOnExit = true;
      if (this.signedIn()) account.error = 'error.watched';
    }
  }
}
