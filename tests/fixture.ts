// The built plugin with the player and the service pretended: no network, no real account.
import { expect, test } from 'bun:test';
import { startPlugin } from '@frameplayer/plugin/test';
import { site } from '../src/api';

export type Run = Awaited<ReturnType<typeof startPlugin>>;
export const secretKey = 'anime365.access';

export function service() {
  const token = crypto.randomUUID();
  const state = {
    token, userId: 7, premium: true, denied: false, loggedIn: true, down: false,
    trackDuration: 1430,
    failWatched: false,
    failEntry: false,
    conflictOnAdd: false,
    /** Only one of the studios has the episodes. */
    single: false,
    captions: '/captions.ass',
    /** Answers wait for it. */
    hold: undefined as Promise<void> | undefined,
    entry: { status: 'watching', episodes: 1, score: 0 } as Record<string, any> | null,
    calls: [] as string[],
    searches: [] as URLSearchParams[],
    failMovies: false,
    bodies: [] as any[],
  };
  const series = {
    id: 25, titles: { ru: 'Тестовый сериал', romaji: 'Series' }, typeTitle: 'ТВ', type: 'tv', myAnimeListId: 52991,
    myAnimeListScore: 8.73, year: 2026, numberOfEpisodes: 2, isAiring: 1,
    genres: [{ id: 4, title: 'Комедия' }, { id: 10, title: 'Фэнтези' }],
    posterUrl: site + '/posters/25.jpg', posterUrlSmall: site + '/posters/small.jpg',
    episodes: [1, 2].map(n => ({
      id: n, episodeFull: n + ' серия', episodeInt: n, episodeType: 'tv', seriesId: 25, isActive: 1, isFirstUploaded: 1,
    })),
  };
  const personal = { id: 25, title: series.titles.ru, posterUrl: series.posterUrl };
  const queue = [{ series: personal, episode: series.episodes[1], displayDate: { text: 'Сегодня' }, status: 'watching' }];
  const titles = new Map([[series.id, series]]);
  const tracks = (episodeId: number) => ['subRu', 'voiceRu', 'voiceRu'].map((type, i) => ({
    id: episodeId * 10 + i, episodeId, seriesId: 25, isActive: 1, type, typeKind: type.slice(0, -2), typeLang: 'ru',
    authorsSummary: 'Studio ' + i, priority: 10 - i, height: 1080, duration: state.trackDuration,
  }));
  const ok = (data: unknown) => Response.json({ data });
  const fail = (code: number, status = code) => Response.json({ error: { code } }, { status });
  const entry = () => ({ ...state.entry, seriesId: 25, series: personal });

  async function fetch(url: string, init?: RequestInit) {
    const { pathname, searchParams, origin } = new URL(url);
    const path = pathname.slice('/api/'.length);
    const method = init?.method ?? 'GET';
    state.calls.push((method === 'GET' ? '' : method + ' ') + path);
    await state.hold;
    if (state.down) throw new Error('offline');
    if (origin !== site || init?.redirect !== 'error') throw new Error('Unexpected request');
    if (path === 'login') {
      if (!searchParams.get('app') || !searchParams.get('password') || !searchParams.get('email')) return fail(403, 200);
      return ok({ access_token: token });
    }
    if (path === 'series') {
      state.searches.push(searchParams);
      if (state.failMovies && searchParams.get('type') === 'movie') return fail(503);
      if (searchParams.get('query') === 'пагинация' && searchParams.get('offset') === '0') {
        return ok(Array.from({ length: 101 }, (_, i) => ({ ...series, id: 100 + i, genres: series.genres.slice(0, 1) })));
      }
      return ok(searchParams.get('query') === 'пусто' ? [] : [series]);
    }
    if (path === 'translations') {
      const recent = { series, episode: series.episodes[1] };
      return ok([recent, recent, { series, episode: { ...series.episodes[0], episodeType: 'preview' } }]);
    }
    if (path.startsWith('series/')) return ok(titles.get(Number(path.split('/')[1])));
    if (path.startsWith('episodes/')) {
      const id = Number(path.split('/')[1]);
      return ok({ id, translations: state.single ? [tracks(id)[1]] : tracks(id) });
    }
    if (searchParams.get('access_token') !== token) return fail(403);
    if (path === 'me') return ok({ isLogined: state.loggedIn, isPremium: state.premium, id: state.userId, name: 'Viewer', premiumUntil: '2027-01-31 00:00:00' });
    if (path === 'me/watch-next') {
      const start = Number(searchParams.get('offset'));
      return ok(queue.slice(start, start + Number(searchParams.get('limit'))));
    }
    if (path === 'me/anime-list' && method === 'GET') return ok(state.entry ? [entry()] : []);
    if (path.startsWith('me/anime-list')) {
      if (state.failEntry && method === 'GET') return fail(503);
      const values = init?.body ? JSON.parse(String(init.body)) : undefined;
      if (values) state.bodies.push(values);
      if (method === 'POST') {
        if (state.conflictOnAdd) state.entry = { episodes: 1, score: 9, status: 'on_hold' };
        if (state.entry) return fail(409);
        state.entry = { episodes: 0, score: 0, ...values };
        return ok(entry());
      }
      if (!state.entry) return fail(404);
      if (method === 'DELETE') state.entry = null;
      if (method === 'PATCH') {
        if (values.score === 1) return fail(422);
        Object.assign(state.entry!, values);
        if (state.entry!.episodes === series.numberOfEpisodes) state.entry!.status = 'completed';
      }
      return ok(state.entry ? entry() : { seriesId: 25, deleted: true });
    }
    if (path.startsWith('translations/embed/')) {
      if (state.denied) return fail(403, 200);
      return ok({
        stream: [720, 1080].map(height => ({ height, urls: ['', '-mirror'].map(m => `${site}/video/${height}${m}`) })),
        subtitlesUrl: state.captions,
      });
    }
    if (path.endsWith('/watched') && method === 'POST') {
      if (state.failWatched) return fail(503);
      state.entry = { score: 0, status: 'watching', ...state.entry, episodes: Math.floor(Number(path.split('/')[1]) / 10) };
      return ok({ userRate: entry() });
    }
    throw new Error('Unexpected endpoint ' + path);
  }
  const sent = (part: string) => state.calls.filter(c => c.includes(part));
  return { state, fetch, sent, series, queue, titles };
}

type Service = ReturnType<typeof service>;
type Options = NonNullable<Parameters<typeof startPlugin>[0]>;

export function scenario(name: string, options: Options & { guest?: boolean }, body: (run: Run, api: Service) => Promise<void>) {
  test(name, async () => {
    const api = service();
    const { guest, ...rest } = options;
    const run = await startPlugin({
      locale: 'ru', fetch: api.fetch, secrets: guest ? {} : { [secretKey]: api.state.token }, ...rest,
    });
    try {
      await body(run, api);
      expect(run.errors).toEqual([]);
      // Nothing private is written down anywhere but the keychain.
      const written = JSON.stringify([run.storage, run.log]);
      expect(written).not.toContain('https://');
      expect(written).not.toContain(api.state.token);
    } finally {
      await run.stop();
    }
  });
}
