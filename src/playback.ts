import { app, log, player, requestOrigin, storage, type Film, type PlaybackEvent, type Plugin, type Refusal } from '@frameplayer/plugin';
import { get, writable } from 'svelte/store';
import { account, subscriber } from './account.svelte';
import { api, ApiError, errorKey } from './api';
import { author, countsForProgress, filmKey, makeFilm, parseKey, preferred, ranked, type Preference, type Selection } from './media';
import { options } from './options.svelte';
import { Viewing } from './viewing';

const prefKey = (userId: number, seriesId: number) => `last.${userId}.${seriesId}`;

export async function preference(seriesId: number, userId?: number): Promise<Preference | undefined> {
  if (!userId) return;
  return storage.get(prefKey(userId, seriesId)).catch(() => undefined);
}

function asPreference({ episode, track, quality }: Selection): Preference {
  return {
    episode: episode.id, translation: track.id, type: track.type, author: author(track), quality,
  };
}

async function remember(item: Opening) {
  await storage.set(prefKey(Number(item.source), item.pick.series.id), asPreference(item.pick))
    .catch(() => { account.error = 'error.storage'; });
}

const asking = 'asking';

/**
 * Asks the viewer to allow a server the service put a video on. When they agree the plugin starts again, so what they
 * were about to watch is kept, and `granted` gives it back. `true`: it could be reached already.
 */
export async function allow(host: string, selection: Selection): Promise<boolean> {
  if (!account.user || account.busy) return false;
  await storage.set(asking, {
    key: filmKey(selection.episode), user: account.user.id, pref: asPreference(selection), host,
  });
  try {
    return await requestOrigin('https://' + host);
  } finally {
    // Still running: they did not agree, or there was nothing to ask.
    await storage.remove(asking).catch(() => {});
  }
}

/** The episode the viewer was about to watch when they allowed its server: its page is opened for them, once. */
let waiting: { key: string; user?: number; pref?: Preference } | undefined;
export async function granted() {
  const key = await storage.get(asking).catch(() => undefined);
  if (key === undefined) return;
  await storage.remove(asking).catch(() => {});
  if (!app.granted) return;
  if (typeof key === 'string') waiting = { key }; // Older request from 0.2.1.
  else if (key?.host && app.granted === 'https://' + key.host) waiting = key;
}
export function resumed() {
  const key = waiting;
  waiting = undefined;
  return key;
}

// The player asks for the same neighbours several times over an episode, to compare their openings and then their
// credits. What the catalog says of them is kept for a few minutes; the account and the stream are asked each time.
const readings = new Map<string, { at: number; answer: Promise<unknown> }>();
function recent<T>(key: string, ask: () => Promise<T>): Promise<T> {
  const now = Date.now();
  for (const [name, { at }] of readings) if (now - at > 5 * 60_000) readings.delete(name);
  const kept = readings.get(key);
  if (kept) return kept.answer as Promise<T>;
  if (readings.size >= 24) readings.delete(readings.keys().next().value!);
  const answer = ask();
  readings.set(key, { at: now, answer });
  answer.catch(() => readings.delete(key));
  return answer;
}

/** The film of a key as it was last watched, or in the translation the viewer chose in the player's audio menu. */
async function fromKey(key: string, userId: number, { variant, prepare }: How): Promise<Selection> {
  const ask = prepare ? recent : <T>(_: string, get: () => Promise<T>) => get();
  const ids = parseKey(key);
  if (!ids) throw new ApiError('error.notFound');
  const [series, pref] = await Promise.all([
    ask('series/' + ids.seriesId, () => api.series(ids.seriesId)), preference(ids.seriesId, userId),
  ]);
  const episode = series.episodes.find(e => e.id === ids.episodeId);
  if (!episode) throw new ApiError('error.notFound');
  const tracks = ranked(await ask('episode/' + episode.id, () => api.translations(episode)));
  const track = variant ? tracks.find(t => String(t.id) === variant) : pref ? preferred(tracks, pref) : tracks[0];
  // Never silently change to another studio or language between episodes.
  if (!track) throw new ApiError('error.translation');
  // Only the sound is compared, and it is the same in the smallest stream.
  return { series, episode, track, tracks, quality: prepare ? 1 : pref?.quality ?? 0 };
}

/** Why a film from the history or the queue does not play, with the way out the viewer is offered. */
function refusal(error: string, key: string): Refusal {
  const page = { section: 'films', route: 'title:' + key };
  switch (error) {
    case 'error.session':
    case 'error.account': return { refused: 'sign-in', action: { section: 'films', route: 'account' } };
    case 'error.premium':
    case 'error.denied': return { refused: 'no-access', action: 'settings' };
    case 'error.translation': return { refused: 'no-variant', action: page };
    case 'error.stream':
    case 'error.host': return { refused: 'unavailable', action: page };
    case 'error.network': return { refused: 'network', action: 'retry' };
    default: return { refused: 'unavailable' };
  }
}

interface How {
  variant?: string;
  /** Nothing will play: the player reads the ends of the next episode. */
  prepare?: boolean;
  attempt?: number;
}

async function resolve(input: Selection | string, source?: string, how: How = {}) {
  const { film, selection, userId } = await subscriber(source, async (token, user) => {
    const selection = typeof input === 'string' ? await fromKey(input, user.id, how) : input;
    const { series, episode, track } = selection;
    if (series.id !== episode.seriesId || track.episodeId !== episode.id || track.seriesId !== series.id) {
      throw new ApiError('error.translation');
    }
    const embed = await api.embed(token, track.id);
    try {
      return { film: makeFilm(selection, embed, user.id, app.locale, how.attempt), selection, userId: user.id };
    } catch (e) {
      // The server's name alone: an address may hold a key.
      if (e instanceof ApiError && e.host) log.warn('a server that is not allowed:', e.host);
      throw e;
    }
  });

  if (account.busy || account.user?.id !== userId) throw new ApiError('error.account');
  const item: Opening = { key: film.key, source: String(userId), pick: selection, attempt: how.attempt ?? 0 };
  return { film, item };
}

export interface Opening {
  key: string;
  source: string;
  pick: Selection;
  session?: number;
  position?: number;
  duration?: number;
  viewing?: Viewing;
  attempt: number;
  started?: boolean;
  // A failed handover can return to this selection without calling open again.
  fallback?: Selection;
}

export const nowPlaying = writable<Opening | undefined>();
// Only one film plays. Keep at most one candidate and one rollback selection,
// including when the viewer withholds playback events. Never store the URL.
let pending: Opening | undefined;
let newest = 0;
let requestId = 0;

export function clearPlayback() {
  requestId++;
  pending = undefined;
  nowPlaying.set(undefined);
}

function sameFilm(item: Opening | undefined, film: { key: string; source?: string }) {
  return item?.key === film.key && item.source === film.source;
}

function track(item: Opening, previous?: Opening) {
  if (!app.allowed('playback')) return;
  if (previous && sameFilm(previous, item)) {
    item.fallback = previous.pick;
    item.viewing = previous.viewing;
  }
  pending = item;
}

async function commit(item: Opening) {
  nowPlaying.set(item);
  await remember(item);
}

/** Direct starts get an explicit session. Playback events can arrive before that reply. */
export async function play(input: Selection | string, replace?: Opening, attempt = 0) {
  if (!account.user || account.busy) throw new ApiError('error.session');
  const id = ++requestId;
  const { film, item } = await resolve(input, String(account.user.id), { attempt });
  if (id !== requestId || (replace && (replace !== get(nowPlaying) || !sameFilm(replace, film)))) {
    throw new ApiError('error.changed');
  }
  track(item, replace);
  try {
    const { session } = replace?.session !== undefined
      ? await player.replace(replace.session, film) : await player.open(film);
    if (id !== requestId || session < newest || account.user?.id !== Number(item.source)) return;
    if (app.allowed('playback') && pending !== item) return; // Already handled by an early event.
    item.session = session;
    if (!app.allowed('playback') || !replace) {
      // A rejected open never changes the preferred studio. For a replacement,
      // wait for started so the old version can stay active during handover.
      pending = undefined;
      newest = session;
      await commit(item);
    }
  } catch {
    if (pending === item) pending = undefined;
    throw new ApiError('error.player');
  }
}

export async function reopen(request: Parameters<NonNullable<Plugin['open']>>[0]): Promise<Film | Refusal | void> {
  const { key, source, prepare, variant } = request;
  if (prepare && !options.openings) return;
  const id = prepare ? requestId : ++requestId;
  try {
    const { film, item } = await resolve(key, source, { prepare, variant });
    if (prepare) return film; // Comparison is read-only and has no playback session.
    if (id !== requestId) return;
    if (app.allowed('playback')) track(item, variant ? get(nowPlaying) : undefined);
    else await commit(item); // No callbacks: this is the last selection we can observe.
    if (id === requestId && account.user?.id === Number(item.source) && !account.busy) return film;
  } catch (e) {
    if (!prepare) return refusal(errorKey(e), key);
  }
}

/** Map direct and host-initiated starts, including the host's automatic rollback. */
function match(event: PlaybackEvent): Opening | undefined {
  const active = get(nowPlaying);
  if (active?.session === event.session && sameFilm(active, event)) return active;
  if (event.session <= newest || !pending || !sameFilm(pending, event)) return;
  if (pending.session !== undefined && pending.session !== event.session) return;
  const item = pending;
  pending = undefined;
  item.session = event.session;
  newest = event.session;
  return item;
}

export async function playback(event: PlaybackEvent) {
  if (!app.allowed('playback') || String(account.user?.id) !== event.source) return;
  const item = match(event);
  if (!item) return;
  if (Number.isFinite(event.duration) && event.duration > 0) item.duration = event.duration;
  const duration = item.duration ?? item.pick.track.duration;
  if (event.type === 'stopped') {
    const next = event.replacedBy;
    if (next !== undefined && next > newest) {
      if (pending && sameFilm(pending, event)) {
        pending.session = next;
        pending.fallback = item.pick;
        pending.viewing = item.viewing;
      } else if (item.fallback && !item.started) {
        // mpv rejected B. The player creates a fresh session for A itself.
        pending = { key: item.key, source: item.source, session: next, pick: item.fallback, attempt: 0, viewing: item.viewing };
      }
    }
  }
  if (event.type === 'stopped' || event.type === 'ended') {
    if (get(nowPlaying) === item) nowPlaying.set(undefined);
    if (item.started) await item.viewing?.report(event, item.pick.track, duration);
    return;
  }
  if (event.type === 'failed') {
    if (get(nowPlaying) !== item) nowPlaying.set(item);
    if (!item.attempt && !pending) {
      try {
        await play(item.pick, item, 1);
        return;
      } catch {
        // Failed streams do not count as viewed, even if a mirror is unavailable.
      }
    }
    if (get(nowPlaying) === item) nowPlaying.set(undefined);
    return;
  }
  if (Number.isFinite(event.position) && event.position >= 0) item.position = event.position;
  if (event.type === 'started') {
    const { series, episode } = item.pick;
    if (countsForProgress(episode) && (!series.type || series.type === episode.episodeType)) {
      item.viewing ??= new Viewing(Number(item.source), series.id);
    }
    item.started = true;
    item.fallback = undefined;
    await Promise.all([commit(item), item.viewing?.start()]);
  } else {
    nowPlaying.set(item);
    if (item.started && event.type !== 'track') await item.viewing?.report(event, item.pick.track, duration);
  }
}
