// The built plugin with the player and the service pretended: no network, no real account.
import { expect, test } from 'bun:test';
import { startPlugin } from '@frameplayer/plugin/test';
import { site, tokenPage } from '../src/api';

type Run = Awaited<ReturnType<typeof startPlugin>>;
const secretKey = 'anime365.access';

function service() {
  const token = crypto.randomUUID();
  const state = {
    token, userId: 7, premium: true, denied: false, loggedIn: true, down: false,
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
    authorsSummary: 'Studio ' + i, priority: 10 - i, height: 1080, duration: 1430,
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
      const values = init?.body ? JSON.parse(String(init.body)) : undefined;
      if (values) state.bodies.push(values);
      if (method === 'POST') {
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

function scenario(name: string, options: Options & { guest?: boolean }, body: (run: Run, api: Service) => Promise<void>) {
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

/** The title's page has everything in its controls. */
const settled = (run: Run, page: Awaited<ReturnType<Run['mount']>>) =>
  run.until(() => page.find('select', run.strings.studio).props.disabled !== true);

async function title(run: Run, tab?: string) {
  const page = await run.mount();
  if (tab) await page.choose('tabs', tab);
  await page.press(await run.until(() => page.find('card')));
  await settled(run, page);
  return page;
}

scenario('a guest browses, signs in on the title page and signs out', { guest: true }, async (run, { state, sent, series }) => {
  const s = run.strings;
  const page = await title(run);
  expect(page.query('button', { icon: 'play' })).toBeNull();
  expect(page.query('button', s.editList)).toBeNull();
  expect(await run.open({ key: '25:1', source: '7' })).toEqual({ refused: 'sign-in', action: { section: 'films', route: 'account' } });
  await page.type('input', 'viewer@example.com', s.email);
  await page.type('input', crypto.randomUUID() + '&?', s.password);
  await page.fire('form', 'submit', { values: { email: 'viewer@example.com', password: crypto.randomUUID() } });
  await run.until(() => page.find('button', s.play));
  expect(sent('login')).toHaveLength(1);
  expect(run.secrets[secretKey] === state.token).toBeTrue();
  expect(sent('embed')).toHaveLength(0);
  await run.until(() => page.find('button', s.editList));

  const settings = await run.mount({ kind: 'settings' });
  await settings.press('button', s.logout);
  await run.until(() => settings.find('form'));
  expect(run.secrets[secretKey]).toBeUndefined();
  const list = await run.mount();
  const card = await run.until(() => list.find('card'));
  expect(card.props).toMatchObject({ id: 'airing/25', image: series.posterUrlSmall, prefetch: [series.posterUrl] });
});

scenario('a pasted token is verified before it is stored', { guest: true }, async (run, { state, sent }) => {
  const s = run.strings;
  const page = await run.mount({ kind: 'settings' });
  await page.choose('tabs', 'token');
  await page.fire('form', 'submit', { values: { token: crypto.randomUUID() } });
  await run.until(() => page.find('form').props.error === s['error.session']);
  expect(run.secrets[secretKey]).toBeUndefined();
  state.premium = false;
  await page.fire('form', 'submit', { values: { token: state.token } });
  await run.until(() => page.find('text', s['error.premium']));
  state.premium = true;
  await page.press('button', s.check);
  await run.until(() => page.find('text', s.active));
  expect(sent('login')).toHaveLength(0);
});

scenario('the subscription is checked at every start, and a refusal says the way out', {}, async (run, { state, sent }) => {
  const s = run.strings;
  const page = await title(run);
  state.premium = false;
  await page.press('button', s.play);
  await run.until(() => page.find('text', s['error.premium']));
  expect(await run.open({ key: '25:1', source: '7' })).toEqual({ refused: 'no-access', action: 'settings' });
  expect(sent('embed')).toHaveLength(0);
  state.premium = true;
  state.denied = true;
  expect(await run.open({ key: '25:1', source: '7' })).toEqual({ refused: 'no-access', action: 'settings' });
  state.down = true;
  expect(await run.open({ key: '25:1', source: '7' })).toEqual({ refused: 'network', action: 'retry' });
  state.down = state.denied = false;
  expect((await run.open({ key: '25:2/other' }))?.refused).toBe('unavailable');
  expect((await run.open({ key: '25:2', source: '8' }))?.refused).toBe('sign-in');
  state.loggedIn = false;
  expect((await run.open({ key: '25:1', source: '7' }))?.refused).toBe('sign-in');
  expect(run.opened).toHaveLength(0);
});

scenario('studio and quality carry over into the queue, and a missing studio is not replaced', {}, async (run, { state, sent }) => {
  const s = run.strings;
  const page = await title(run);
  await page.press('button', { icon: 'back', label: s.previous });
  await run.until(() => page.find('select', s.translation));
  await page.choose('select', 'voiceRu', s.translation);
  await page.choose('select', '12', s.studio);
  await page.choose('select', '720', s.quality);
  await page.press('button', s.play);
  await run.until(() => run.opened.length === 1);
  expect(run.opened[0]).toMatchObject({ key: '25:1', source: '7', url: site + '/video/720', variant: '12' });
  expect(run.opened[0].ids).toEqual({ mal: 52991, episode: 1 });
  expect(run.opened[0].episodes?.map(e => e.key)).toEqual(['25:1', '25:2']);
  expect(run.opened[0].variants?.map(v => v.id)).toEqual(['11', '12', '10']);
  const next = await run.open({ key: '25:2', source: '7' });
  expect(next).toMatchObject({ url: site + '/video/720', variant: '22', ids: { mal: 52991, episode: 2 } });
  expect(sent('embed/22')).toHaveLength(1);
  state.single = true;
  expect(await run.open({ key: '25:2', source: '7' })).toEqual({
    refused: 'no-variant', action: { section: 'films', route: 'title:25:2' },
  });
  // The way out opens the title at that episode.
  const way = await run.mount({ kind: 'section', id: 'films', route: 'title:25:2' });
  await run.until(() => way.find('select', s.episode).props.value === '2');
  await run.until(() => way.find('text', s.missingStudio));
});

scenario('another translation chosen in the audio menu plays and is remembered', {}, async (run) => {
  await run.open({ key: '25:1', source: '7' });
  await run.playback({ type: 'started', key: '25:1', source: '7', session: 1 });
  expect(await run.open({ key: '25:1', source: '7', variant: '10' })).toMatchObject({
    key: '25:1', variant: '10', subtitles: [{ url: site + '/captions.ass' }], subtitle: { title: 'Studio 0' },
  });
  await run.playback({ type: 'started', key: '25:1', source: '7', session: 2, replaces: 1 });
  expect(await run.open({ key: '25:2', source: '7' })).toMatchObject({ variant: '20' });
  expect((await run.open({ key: '25:1', source: '7', variant: '99' }))?.refused).toBe('no-variant');
});

scenario('a neighbour is given for its sound in the smallest stream, unless switched off', {}, async (run, { sent, state }) => {
  await run.open({ key: '25:1', source: '7' });
  const kept = JSON.stringify(run.storage);
  const before = sent('episodes/2').length;
  for (let i = 0; i < 3; i++) {
    expect(await run.open({ key: '25:2', source: '7', prepare: true })).toMatchObject({ url: site + '/video/720' });
  }
  // Asked of the catalog once, of the account and the stream each time; what is watched is not touched.
  expect(sent('episodes/2')).toHaveLength(before + 1);
  expect(sent('embed/21')).toHaveLength(3);
  expect(JSON.stringify(run.storage)).toBe(kept);
  await run.playback({ type: 'started', key: '25:2', source: '7', session: 3 });
  await run.playback({ type: 'ended', key: '25:2', source: '7', session: 3 });
  expect(sent('/watched')).toHaveLength(0);
  state.premium = false;
  expect(await run.open({ key: '25:2', source: '7', prepare: true })).toBeUndefined();
  state.premium = true;

  const settings = await run.mount({ kind: 'settings' });
  await settings.toggle('switch', false, run.strings.openings);
  expect(await run.open({ key: '25:2', source: '7', prepare: true })).toBeUndefined();
});

scenario('"up next" plays from its card, and only a finished episode is marked, once', {}, async (run, { sent }) => {
  const page = await run.mount();
  await page.choose('tabs', 'next');
  const card = await run.until(() => page.find('card'));
  expect(card.listens.has('play')).toBeTrue();
  await page.fire(card, 'play');
  await run.until(() => run.opened.length === 1);
  const film = { key: run.opened[0].key, source: '7' };
  expect(film.key).toBe('25:2');
  for (const type of ['started', 'progress', 'stopped'] as const) await run.playback({ type, ...film, session: 1 });
  expect(sent('/watched')).toHaveLength(0);
  // An opening this plugin knows nothing of.
  for (const type of ['started', 'ended', 'stopped'] as const) await run.playback({ type, ...film, session: 9 });
  expect(sent('/watched')).toHaveLength(0);
  await run.open(film);
  for (const type of ['started', 'ended', 'ended', 'stopped'] as const) await run.playback({ type, ...film, session: 10 });
  expect(sent('/watched')).toEqual(['POST translations/21/watched']);

  const settings = await run.mount({ kind: 'settings' });
  await settings.toggle('switch', false, run.strings.syncWatched);
  await run.open(film);
  for (const type of ['started', 'ended', 'stopped'] as const) await run.playback({ type, ...film, session: 11 });
  expect(sent('/watched')).toHaveLength(1);
});

scenario('a card that cannot play opens its title and says why', {}, async (run, { state }) => {
  const page = await run.mount();
  await page.choose('tabs', 'next');
  const card = await run.until(() => page.find('card'));
  state.denied = true;
  await page.fire(card, 'play');
  await run.until(() => page.find('text', run.strings['error.denied']));
  await run.until(() => page.find('select', run.strings.episode).props.value === '2');
  expect(run.opened).toHaveLength(0);
});

scenario('a stream that does not begin is replaced once, from another mirror', {}, async (run) => {
  const page = await title(run);
  await page.press('button', run.strings.play);
  await run.until(() => run.opened.length === 1);
  const film = { key: run.opened[0].key, source: '7' };
  await run.playback({ type: 'failed', ...film, session: 1 });
  expect(run.replaced).toHaveLength(1);
  expect(run.replaced[0]).toMatchObject({ session: 1, film: { ...film, url: site + '/video/1080-mirror' } });
  await run.playback({ type: 'stopped', ...film, session: 1 });
  await run.playback({ type: 'failed', ...film, session: 2 });
  expect(run.replaced).toHaveLength(1);
});

scenario('list edits are explicit and a rejected edit leaves the previous server record intact', {}, async (run, { state, sent }) => {
  const s = run.strings;
  const page = await title(run, 'list');
  await page.press('button', s.editList);
  expect(page.find('select', s.episode).props.value).toBe('2');
  await page.type('input', '3', s.progress);
  expect(page.find('button', s.save).props.disabled).toBeTrue();
  expect(page.find('input', s.progress).props.error).toContain('2');
  await page.type('input', '1', s.progress);
  await page.choose('select', '9', s.score);
  expect(state.bodies).toHaveLength(0);
  await page.press('button', s.save);
  await run.until(() => state.entry?.score === 9 && !page.find('select', s.score).props.disabled);
  expect(state.bodies[0]).toEqual({ score: 9 });
  await page.choose('select', '1', s.score);
  await page.press('button', s.save);
  await run.until(() => page.find('text', s['error.listFields']));
  expect(state.entry?.score).toBe(9);
  await page.press('button', s.collapse);
  await page.press('button', s.markEpisode);
  await run.until(() => state.entry?.episodes === 2 && page.find('button', s.unmarkEpisode));
  expect(page.find('select', s.episode).props.value).toBe('2');
  await page.press('button', s.unmarkEpisode);
  expect(state.entry?.episodes).toBe(2);
  await page.press('button', s.confirmReduce);
  await run.until(() => state.entry?.episodes === 1 && page.find('button', s.markEpisode));
  await page.press('button', s.editList);
  await page.press('button', s.deleteEntry);
  expect(sent('DELETE')).toHaveLength(0);
  await page.press('button', s.confirmDelete);
  await run.until(() => state.entry === null && page.find('button', s.editList));
  expect(sent('DELETE')).toHaveLength(1);
  await page.press('button', s.editList);
  await page.press('button', s.save);
  await run.until(() => state.entry?.status === 'planned');
  expect(state.bodies.at(-1)).toEqual({ seriesId: 25, status: 'planned', episodes: 0, score: 0 });
});

scenario('search, filters and the way back', {}, async (run, { sent }) => {
  const s = run.strings;
  const found = await run.mount({ kind: 'search', query: 'пусто' });
  await run.until(() => found.find('message', s.noResults));
  const page = await run.mount();
  await page.choose('tabs', 'catalog');
  await run.until(() => page.find('card'));
  await page.type('input', 'пусто');
  await page.submit('input');
  await run.until(() => page.find('message', s.noResults));
  await page.press('button', s.clear);
  await page.press(await run.until(() => page.find('card')));
  await run.until(() => page.find('select', s.episode));
  const asked = sent('series').length;
  await page.fire('detail', 'back');
  // The cards are there at once: the player brings the viewer back to the one they opened.
  expect(page.all('card')).toHaveLength(1);
  expect(sent('series')).toHaveLength(asked);
});

scenario('without playback events the settings say why episodes are not marked', { withhold: ['playback'] }, async (run) => {
  const page = await run.mount({ kind: 'settings' });
  const mark = await run.until(() => page.find('switch', run.strings.syncWatched));
  expect(mark.props).toMatchObject({ disabled: true, hint: run.strings['mark.denied'] });
  expect(mark.props.checked).toBeFalsy();
});

scenario('a title opens in its final shape, and the controls are filled in as the answers come', {}, async (run, { state }) => {
  const s = run.strings;
  const page = await run.mount();
  let release = () => {};
  const hold = () => { state.hold = new Promise(done => { release = () => { state.hold = undefined; done(); }; }); };
  await run.until(() => page.find('card'));
  hold();
  await page.choose('tabs', 'catalog');
  await page.choose('tabs', 'grid', s.layout);
  // The first page is placeholders of cards, not a spinner.
  expect(page.find('grid').props.busy).toBeTrue();
  expect(page.query('spinner')).toBeNull();
  release();
  const card = await run.until(() => page.find('card'));
  hold();
  await page.press(card);
  const detail = page.find('detail');
  expect(detail.props).toMatchObject({ title: 'Тестовый сериал', subtitle: 'Series', back: s.back });
  expect(JSON.stringify(detail.props.facts)).toContain('8.73');
  expect(page.query('spinner')).toBeNull();
  for (const label of [s.episode, s.translation, s.studio]) {
    expect(page.find('select', label).props).toMatchObject({ disabled: true, choices: [{ value: '', label: '…' }] });
  }
  expect(page.find('button', s.play).props.disabled).toBeTrue();
  release();
  await settled(run, page);
  expect(page.find('button', s.play).props.disabled).toBeFalsy();
  // Another episode: the controls keep what they show, switched off, until its translations are here.
  hold();
  await page.press('button', { icon: 'back', label: s.previous });
  expect(page.query('spinner')).toBeNull();
  expect(page.find('select', s.studio).props.disabled).toBeTrue();
  expect(page.find('select', s.studio).props.choices).not.toHaveLength(0);
  expect(page.find('button', s.play).props.disabled).toBeTrue();
  release();
  await settled(run, page);
});

scenario('the section opens on the episodes to watch next', {}, async (run) => {
  const page = await run.mount();
  await run.until(() => page.find('card'));
  expect(page.find('tabs').props).toMatchObject({ value: 'next' });
  expect(page.find('tabs').props.choices.map((c: any) => c.value)).toEqual(['catalog', 'airing', 'next', 'unwatched', 'list']);
});

scenario('for a guest it opens on the catalog, and signing in leaves them there', { guest: true }, async (run, { state }) => {
  const page = await run.mount();
  await run.until(() => page.find('card'));
  expect(page.find('tabs').props.value).toBe('catalog');
  const settings = await run.mount({ kind: 'settings' });
  await settings.choose('tabs', 'token');
  await settings.fire('form', 'submit', { values: { token: state.token } });
  await run.until(() => settings.find('text', run.strings.active));
  expect(page.find('tabs').props.value).toBe('catalog');
});

scenario('a title that did not load keeps its name and its way back', {}, async (run, { state }) => {
  const page = await run.mount();
  const card = await run.until(() => page.find('card'));
  state.down = true;
  await page.press(card);
  await run.until(() => page.find('message', run.strings['error.network']));
  expect(page.find('detail').props).toMatchObject({ title: 'Тестовый сериал', back: run.strings.back });
  state.down = false;
  await page.press('button', run.strings.retry);
  await settled(run, page);
});

scenario('the account has the way back in the head of the window, and says the day the subscription ends', {}, async (run) => {
  const s = run.strings;
  const page = await run.mount();
  await page.press(await run.until(() => page.find('button', 'Viewer')));
  expect(page.find('detail').props).toMatchObject({ title: s.account, back: s.back });
  expect(page.query('button', s.back)).toBeNull();
  expect(page.find('text', s.until.replace('{date}', '31 января 2027 г.'))).toBeTruthy();
  await page.fire('detail', 'back');
  expect(page.query('detail')).toBeNull();
});

scenario('a server nobody named is asked about, and refused it stays refused', {}, async (run, { state }) => {
  const s = run.strings;
  const page = await title(run);
  state.captions = 'https://new.example.com/captions.ass?key=private';
  await page.choose('select', 'subRu', s.translation);
  await page.press('button', s.play);
  const button = await run.until(() => page.find('button', s.allowServer));
  expect(page.find('text', s.allowHint.replace('{host}', 'new.example.com'))).toBeTruthy();
  expect(JSON.stringify(run.log)).toContain('new.example.com');
  expect(JSON.stringify(run.log)).not.toContain('private');
  await page.press(button);
  await run.until(() => !page.find('button', s.allowServer).props.disabled);
  expect(run.opened).toHaveLength(0);
  expect(run.storage.asking).toBeUndefined();
  // From the queue it says where to allow it.
  expect(run.storage['last.7.25']).toBeUndefined();
  expect(await run.open({ key: '25:1', source: '7', variant: '10' })).toMatchObject({ refused: 'unavailable', action: { route: 'title:25:1' } });
  state.captions = 'https://smotret-anime.co/captions.ass';
  await page.press('button', s.play);
  await run.until(() => run.opened.length === 1);
  expect(run.opened[0].subtitles?.[0].url).toBe(state.captions);
});

scenario('once the server is allowed the episode is there again, in the translation chosen', {
  origins: ['https://new.example.com'], granted: 'https://new.example.com',
  storage: { asking: '25:1', 'last.7.25': { episode: 1, translation: 10, type: 'subRu', author: 'Studio 0', quality: 0 } },
}, async (run, { state }) => {
  const s = run.strings;
  state.captions = 'https://new.example.com/captions.ass';
  const page = await run.mount();
  await settled(run, page);
  expect(page.find('select', s.episode).props.value).toBe('1');
  expect(page.find('select', s.studio).props.value).toBe('10');
  expect(run.storage.asking).toBeUndefined();
  await page.press('button', s.play);
  await run.until(() => run.opened.length === 1);
  expect(run.opened[0].subtitles?.[0].url).toBe(state.captions);
  // Once: the next time the section opens as it always does.
  const again = await run.mount();
  await run.until(() => again.find('card'));
});

test('signed in while the service is down: nothing to type, a way to try again', async () => {
  const api = service();
  api.state.down = true;
  const run = await startPlugin({ locale: 'ru', fetch: api.fetch, secrets: { [secretKey]: api.state.token } });
  try {
    const page = await run.mount({ kind: 'settings' });
    await run.until(() => page.find('message'));
    expect(page.query('form')).toBeNull();
    api.state.down = false;
    await page.press('button', run.strings.retry);
    await run.until(() => page.find('text', run.strings.active));
  } finally {
    await run.stop();
  }
});

test('the three languages have the same words', async () => {
  const [en, ru, zh] = await Promise.all(['en', 'ru', 'zh'].map(l => Bun.file(`locales/${l}.json`).json()));
  expect(Object.keys(ru).sort()).toEqual(Object.keys(en).sort());
  expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort());
});

// Review of the incoming 0.2.1 tree. Uses only this file's mock service.
scenario('review 01: retain the account opt-out on upgrade from 0.2.0',
  { storage: { 'syncWatched.7': false } }, async (run, { sent }) => {
    const event = { key: '25:2', source: '7', session: 101 };
    await run.open({ key: event.key, source: event.source });
    for (const type of ['started', 'ended', 'stopped'] as const) await run.playback({ type, ...event });
    expect(sent('/watched')).toEqual([]);
  });

scenario('review 02: a click on an earlier episode should not silently reset the entire season', {}, async (run, { state }) => {
  state.entry = { status: 'completed', episodes: 2, score: 9 };
  const page = await title(run, 'list');
  await page.choose('select', '1', run.strings.episode);
  await settled(run, page);
  await page.press('button', run.strings.unmarkEpisode);
  await run.until(() => page.find('button', run.strings.confirmReduce));
  expect(state.entry).toMatchObject({ status: 'completed', episodes: 2 });
  await page.press('button', run.strings.cancel);
  expect(state.bodies).toHaveLength(0);
});

scenario('review 03: a rejected player.open should preserve the last working studio', {
  withhold: ['player.open'],
  storage: { 'last.7.25': { episode: 2, translation: 21, type: 'voiceRu', author: 'Studio 1', quality: 0 } },
}, async run => {
  const page = await title(run);
  await page.choose('select', '22', run.strings.studio);
  await page.press('button', run.strings.play);
  await run.until(() => page.find('text', run.strings['error.player']));
  expect(run.storage['last.7.25']).toMatchObject({ translation: 21 });
});

scenario('review 04: creating a title should start with POST, without a failed PATCH', {}, async (run, { state, sent }) => {
  state.entry = null;
  const page = await title(run, 'catalog');
  await page.press('button', run.strings.editList);
  await page.choose('select', 'watching', run.strings.status);
  expect(sent('POST')).toHaveLength(0);
  await page.press('button', run.strings.save);
  await run.until(() => state.entry?.status === 'watching');
  expect(sent('me/anime-list').filter(c => c.includes(' '))).toEqual(['POST me/anime-list']);
});

scenario('review 05: native menu changes should reach the parked episode page', {}, async run => {
  const page = await title(run, 'next');
  await page.press('button', run.strings.play);
  await run.until(() => run.opened.length === 1);
  const event = { key: '25:2', source: '7' };
  await run.playback({ ...event, type: 'started', session: 1 });
  expect(await run.open({ ...event, variant: '22' })).toMatchObject({ variant: '22' });
  await run.playback({ ...event, type: 'stopped', session: 1, replacedBy: 2 });
  await run.playback({ ...event, type: 'started', session: 2, replaces: 1 });
  await run.playback({ ...event, type: 'stopped', session: 2 });
  await settled(run, page);
  expect(run.storage['last.7.25']).toMatchObject({ translation: 22 });
  expect(page.find('select', run.strings.studio).props.value).toBe('22');
});

scenario('review 06: preserve the 0.2.0 unwatched tab and catalog shelves', {}, async run => {
  const page = await run.mount();
  await run.until(() => page.find('card'));
  const tabs = page.find('tabs').props.choices.map((choice: { value: string }) => choice.value);
  await page.choose('tabs', 'catalog');
  await run.until(() => page.all('shelf').length === 4);
  expect({ tabs, shelves: page.all('shelf').length }).toMatchObject({
    tabs: expect.arrayContaining(['unwatched', 'next', 'list', 'catalog', 'airing']), shelves: 4,
  });
});

scenario('review 07: after a failed switch, count the restored stream and retain its studio', {}, async (run, { sent }) => {
  const e = { key: '25:1', source: '7' };
  expect(await run.open(e)).toMatchObject({ variant: '11' });
  await run.playback({ ...e, type: 'started', session: 1 });
  expect(await run.open({ ...e, variant: '12' })).toMatchObject({ variant: '12' });
  await run.playback({ ...e, type: 'stopped', session: 1, replacedBy: 2 });
  // Frame Player goBack starts a third session for the original stream without another fpOpen.
  await run.playback({ ...e, type: 'stopped', session: 2, replacedBy: 3 });
  await run.playback({ ...e, type: 'started', session: 3, replaces: 2 });
  await run.playback({ ...e, type: 'ended', session: 3 });
  await run.playback({ ...e, type: 'stopped', session: 3 });
  const next = await run.open({ key: '25:2', source: '7' });
  expect({ reports: sent('/watched'), next }).toMatchObject({
    reports: ['POST translations/11/watched'], next: { variant: '21' },
  });
});

scenario('review 08: request confirmation before removing an entry from the status menu', {}, async (run, { sent }) => {
  const page = await title(run, 'list');
  await page.press('button', run.strings.editList);
  await page.press('button', run.strings.deleteEntry);
  await run.until(() => page.find('button', run.strings.confirmDelete));
  await page.press('button', run.strings.cancel);
  expect(sent('DELETE')).toHaveLength(0);
});

scenario('review 09: a successful native switch counts the new studio and keeps it for the next episode', {}, async (run, { sent }) => {
  const e = { key: '25:1', source: '7' };
  expect(await run.open(e)).toMatchObject({ variant: '11' });
  await run.playback({ ...e, type: 'started', session: 1 });
  expect(await run.open({ ...e, variant: '12' })).toMatchObject({ variant: '12' });
  await run.playback({ ...e, type: 'stopped', session: 1, replacedBy: 2 });
  await run.playback({ ...e, type: 'started', session: 2, replaces: 1 });
  await run.playback({ ...e, type: 'ended', session: 2 });
  await run.playback({ ...e, type: 'stopped', session: 2 });
  expect(sent('/watched')).toEqual(['POST translations/12/watched']);
  expect(await run.open({ key: '25:2', source: '7' })).toMatchObject({ variant: '22' });
});

scenario('browser sign-in opens the official pages and accepts the full token response', { guest: true }, async (run, { state, sent }) => {
  const page = await run.mount({ kind: 'settings' });
  const s = run.strings;
  await page.choose('tabs', 'token');
  await page.press('button', s.siteLogin);
  await page.press('button', s.getToken);
  expect(run.external).toEqual([site + '/users/login', tokenPage]);
  expect(page.query('input', { kind: 'url' })).toBeNull();
  expect(page.query('text', s.browserHint)).toBeNull();
  expect(sent('login')).toHaveLength(0);
  await page.type('input', JSON.stringify({ data: { access_token: state.token } }), s.tokenLabel);
  await page.press('button', s.login);
  await run.until(() => page.find('text', s.active));
  expect(run.secrets[secretKey] === state.token).toBeTrue();
  expect(sent('me')).toHaveLength(1);
});

scenario('the complete token URL is selectable when the OS browser rejects a launch', {
  guest: true, openExternal: () => { throw new Error('test browser unavailable'); },
}, async run => {
  const page = await run.mount({ kind: 'settings' });
  await page.choose('tabs', 'token');
  await page.press('button', run.strings.getToken);
  const field = await run.until(() => page.find('input', { kind: 'url' }));
  expect(field.props.value).toBe(tokenPage);
  expect(field.props.value.length).toBeGreaterThan(64);
  expect(page.find('text', run.strings.browserFailed)).toBeTruthy();
  expect(page.query('text', run.strings.browserHint)).toBeNull();
  expect(page.query('text', tokenPage)).toBeNull();
  await page.choose('tabs', 'email');
  expect(page.query('input', { kind: 'url' })).toBeNull();
});

scenario('a host without browser permission offers addresses and can still sign in', {
  guest: true, withhold: ['browser'],
}, async (run, { state, sent }) => {
  const page = await run.mount({ kind: 'settings' });
  const s = run.strings;
  await page.choose('tabs', 'token');
  expect(page.query('button', s.getToken)).toBeNull();
  expect(page.find('code', s.siteLogin).props.value).toBe(site + '/users/login');
  expect(page.find('input', { kind: 'url' }).props.value).toBe(tokenPage);
  expect(run.external).toHaveLength(0);
  for (const token of [tokenPage, '{"error":{"code":403}}', '{"data":', '<html>']) {
    await page.fire('form', 'submit', { values: { token } });
    expect(page.find('form').props.error).toBe(s['error.paste']);
  }
  expect(sent('me')).toHaveLength(0);
  await page.fire('form', 'submit', { values: { token: JSON.stringify({ access_token: state.token }) } });
  await run.until(() => page.find('text', s.active));
  expect(run.secrets[secretKey] === state.token).toBeTrue();
});

scenario('fresh translations are deduplicated and poster, detail and genre navigation keep the episode', {}, async (run, { sent, state }) => {
  const s = run.strings;
  const page = await run.mount();
  await page.choose('tabs', 'catalog');
  await run.until(() => page.all('shelf').length === 4);
  const recent = page.find('shelf', s.recent);
  const cards = page.all('card').filter(c => c.parent === recent);
  expect(cards).toHaveLength(1);
  expect(cards[0].props).toMatchObject({ subtitle: '2 серия', id: 'recent/2' });
  expect(cards[0].listens.has('play')).toBeTrue();
  await page.press(cards[0]);
  await settled(run, page);
  expect(page.find('select', s.episode).props.value).toBe('2');
  await page.fire('detail', 'back');
  expect(sent('translations')).toHaveLength(1);
  await page.fire(page.find('shelf', s['type.movie']), 'more');
  expect(page.find('select', s.type).props.value).toBe('movie');
  expect(state.searches.at(-1)?.get('type')).toBe('movie');
  await page.press(await run.until(() => page.find('card')));
  await settled(run, page);
  await page.press('button', s['genre.10']);
  expect(state.searches.at(-1)?.get('chips')).toBe('genre@=10;genre_op=and');
  expect(state.searches.at(-1)?.has('type')).toBeFalse();
});

scenario('one failed shelf can be retried without reloading the other three', {}, async (run, { sent, state }) => {
  state.failMovies = true;
  const page = await run.mount();
  await page.choose('tabs', 'catalog');
  await run.until(() => page.find('message', run.strings['type.movie']));
  expect(page.all('shelf')).toHaveLength(3);
  state.failMovies = false;
  await page.press('button', run.strings.retry);
  await run.until(() => page.all('shelf').length === 4);
  expect(state.searches).toHaveLength(4);
  expect(sent('translations')).toHaveLength(1);
});

scenario('full catalog combines both genres with season, format and airing, and switches layouts locally', {}, async (run, { state }) => {
  const s = run.strings;
  const page = await run.mount();
  await page.choose('tabs', 'catalog');
  await page.press('button', s.filters);
  await page.choose('select', '4', s.genre);
  await page.choose('select', '10', s.alsoGenre);
  await page.choose('select', '2023', s.year);
  await page.choose('select', 'Осень', s.season);
  await page.choose('select', '0', s.release);
  await page.choose('select', 'tv', s.type);
  expect(Object.fromEntries(state.searches.at(-1)!)).toMatchObject({
    chips: 'genre@=4,10;genre_op=and', year: '2023', season: 'Осень 2023', type: 'tv', isAiring: '0',
  });
  const calls = state.searches.length;
  await page.choose('tabs', 'rows', s.layout);
  expect(state.searches).toHaveLength(calls);
  expect(page.find('list').props.shape).toBe('poster');
  expect(page.find('card').props.text).toContain('Комедия · Фэнтези');
  await page.press('button', s.clear);
  expect(state.searches.at(-1)!.has('chips')).toBeFalse();
  expect(state.searches.at(-1)!.has('season')).toBeFalse();
  await page.choose('tabs', 'airing');
  expect(state.searches.at(-1)!.get('isAiring')).toBe('1');
});

scenario('a filtered empty page has a cursor and advances by the raw result count', {}, async (run, { state }) => {
  const s = run.strings;
  const page = await run.mount();
  await page.choose('tabs', 'catalog');
  await page.press('button', s.filters);
  await page.choose('select', '4', s.genre);
  await page.choose('select', '10', s.alsoGenre);
  await page.type('input', 'пагинация');
  await page.submit('input');
  await run.until(() => page.find('button', s.moreTitles));
  expect(state.searches.at(-1)!.has('chips')).toBeFalse();
  expect(page.all('card')).toHaveLength(0);
  expect(page.all('message')).toHaveLength(0);
  expect(page.find('grid').props.page).toContain('100');
  await page.fire('grid', 'end');
  await run.until(() => page.find('card'));
  expect(Object.fromEntries(state.searches.at(-1)!)).toMatchObject({ query: 'пагинация', offset: '100' });
  expect(page.all('card')).toHaveLength(1);
  expect(page.find('grid').props.page).toBeUndefined();
});

scenario('unwatched groups only released episodes and opens the requested episode without another series call',
  {}, async (run, { queue, sent, series }) => {
    const make = (n: number) => ({
      ...series.episodes[0], episodeInt: n, id: n, episodeFull: n + ' серия', firstUploadedDateTime: '2020-03-05 15:00:00',
    });
    series.episodes = [
      make(3), make(1), make(2), { ...make(4), isFirstUploaded: 0 }, { ...make(5), isActive: 0 },
      { ...make(6), episodeType: 'preview' }, { ...make(7), firstUploadedDateTime: '2999-01-01 10:00:00' }, make(2.5),
    ];
    queue.unshift({ ...queue[0], episode: make(3) });
    const page = await run.mount();
    await page.choose('tabs', 'unwatched');
    await run.until(() => page.find('button', '3 серия'));
    expect(page.all('button').map(b => b.text).filter(s => s?.endsWith(' серия'))).toEqual(['2 серия', '3 серия']);
    expect(page.find('image').props.src).toBe(series.posterUrlSmall);
    await page.press('button', '3 серия');
    await settled(run, page);
    expect(page.find('select', run.strings.episode).props.value).toBe('3');
    expect(sent('series/25')).toHaveLength(1);
    expect(sent('embed')).toHaveLength(0);
    await page.fire('detail', 'back');
    queue.length = 0;
    await page.press('button', run.strings.refresh);
    await run.until(() => page.find('message', run.strings.caughtUp));
  });

scenario('unwatched updates on ended and ignores stops or duplicate events', {}, async (run, { sent, queue }) => {
  const page = await run.mount();
  await page.choose('tabs', 'unwatched');
  await page.press(await run.until(() => page.find('button', '2 серия')));
  await settled(run, page);
  await page.press('button', run.strings.play);
  await run.until(() => run.opened.length === 1);
  const event = { key: '25:2', source: '7', session: 1 };
  await run.playback({ type: 'started', ...event });
  queue.length = 0;
  for (const type of ['ended', 'ended', 'stopped'] as const) await run.playback({ type, ...event });
  await page.fire('detail', 'back');
  await run.until(() => page.find('message', run.strings.caughtUp));
  expect(sent('/watched')).toEqual(['POST translations/21/watched']);
});

scenario('long seasons and pages of titles expand separately', {}, async (run, { series, titles, queue, sent }) => {
  series.episodes = Array.from({ length: 15 }, (_, i) =>
    ({ ...series.episodes[0], id: i + 1, episodeFull: i + 1 + ' серия', episodeInt: i + 1 }));
  for (let id = 26; id <= 31; id++) {
    const episode = { ...series.episodes[0], id: 100 + id, seriesId: id };
    titles.set(id, { ...series, id, titles: { ...series.titles, ru: 'Title ' + id }, episodes: [episode] });
    queue.push({ ...queue[0], series: { ...queue[0].series, id }, episode, status: 'planned' });
  }
  const page = await run.mount();
  await page.choose('tabs', 'unwatched');
  await run.until(() => page.find('button', run.strings.moreTitles));
  expect(page.all('heading')).toHaveLength(6);
  expect(sent('series/31')).toHaveLength(0);
  await page.press('button', run.strings.moreEpisodes);
  await page.press('button', run.strings.moreTitles);
  await run.until(() => page.find('heading', 'Title 31'));
  expect(page.all('heading')).toHaveLength(7);
  expect(sent('series/25')).toHaveLength(1);
  await page.press('button', '15 серия');
  await settled(run, page);
  expect(page.find('select', run.strings.episode).props.value).toBe('15');
});

scenario('a guest cannot request the private episode queue', { guest: true }, async (run, { sent }) => {
  const page = await run.mount();
  await page.choose('tabs', 'unwatched');
  await run.until(() => page.find('form', run.strings.signIn));
  expect(sent('me/watch-next')).toHaveLength(0);
});

scenario('switching quality in settings uses the active session without forcing the last sampled time', {}, async (run, { sent }) => {
  const page = await title(run, 'next');
  const s = run.strings;
  await page.press('button', s.play);
  await run.until(() => run.opened.length === 1);
  const e = { key: '25:2', source: '7' };
  await run.playback({ ...e, type: 'started', session: 1 });
  const panel = await run.mount({ kind: 'settings' });
  await panel.choose('select', '22', s.studio);
  await panel.choose('select', '720', s.quality);
  await run.playback({ ...e, session: 1, type: 'paused', paused: true, position: 362.5 });
  expect(panel.text).toContain('6:02');
  await panel.press('button', s.switchStream);
  await run.until(() => run.replaced.length === 1);
  expect(run.replaced[0]).toMatchObject({ session: 1, film: { ...e, url: site + '/video/720', variant: '22' } });
  expect(run.replaced[0].film.startAt).toBeUndefined();
  expect(run.opened).toHaveLength(1);
  expect(run.storage['last.7.25']).toMatchObject({ translation: 21 });
  await run.playback({ ...e, type: 'stopped', session: 1, replacedBy: 2 });
  await run.playback({ ...e, type: 'started', session: 2, replaces: 1, position: 362.5 });
  expect(page.find('select', s.studio).props.value).toBe('22');
  expect(page.find('select', s.quality).props.value).toBe('720');
  expect(run.storage['last.7.25']).toMatchObject({ translation: 22, quality: 720 });
  expect(sent('/watched')).toHaveLength(0);
  expect(sent('embed/22')).toHaveLength(1);
});

scenario('a late settings response cannot restart a stopped episode', {}, async (run, { state, sent }) => {
  const page = await title(run);
  const s = run.strings;
  await page.press('button', s.play);
  await run.until(() => run.opened.length === 1);
  const e = { key: '25:2', source: '7', session: 1 };
  await run.playback({ ...e, type: 'started' });
  const panel = await run.mount({ kind: 'settings' });
  await panel.choose('select', '22', s.studio);
  const hold = Promise.withResolvers<void>();
  state.hold = hold.promise;
  const before = sent('me').length;
  await panel.press('button', s.switchStream);
  await run.until(() => sent('me').length > before);
  await run.playback({ ...e, type: 'stopped' });
  hold.resolve();
  await run.until(() => sent('embed/22').length === 1);
  expect(run.replaced).toHaveLength(0);
  expect(run.opened).toHaveLength(1);
  expect(run.storage['last.7.25']).toMatchObject({ translation: 21 });
});

scenario('without events a refused switch keeps the studio and a successful native selection carries over',
  { withhold: ['playback'] }, async (run, { state }) => {
    const page = await title(run);
    const s = run.strings;
    await page.press('button', s.play);
    await run.until(() => run.opened.length === 1);
    const panel = await run.mount({ kind: 'settings' });
    expect(panel.find('heading', s.lastOpened)).toBeTruthy();
    await panel.choose('select', '22', s.studio);
    state.denied = true;
    await panel.press('button', s.switchStream);
    await run.until(() => panel.find('text', s['error.denied']));
    expect(run.replaced).toHaveLength(0);
    expect(run.storage['last.7.25']).toMatchObject({ translation: 21 });
    state.denied = false;
    await run.open({ key: '25:2', source: '7', variant: '22' });
    expect(await run.open({ key: '25:1', source: '7' })).toMatchObject({ variant: '12' });
  });

scenario('0.2.1 tracking and openings opt-outs survive a restart', {
  storage: { settings: { mark: false, openings: false } },
}, async (run, { sent }) => {
  const s = run.strings;
  const panel = await run.mount({ kind: 'settings' });
  await run.until(() => !panel.find('switch', s.syncWatched).props.disabled);
  expect(panel.find('switch', s.syncWatched).props.checked).toBeFalsy();
  expect(panel.find('switch', s.openings).props.checked).toBeFalsy();
  expect(await run.open({ key: '25:2', source: '7', prepare: true })).toBeUndefined();
  expect(sent('embed')).toHaveLength(0);
  await panel.toggle('switch', true, s.syncWatched);
  await run.until(() => run.storage['syncWatched.7'] === true);
  expect(run.storage.settings).toMatchObject({ mark: false });
});

scenario('an explicit reduction in the editor must confirm the new progress and then refresh the list',
  {}, async (run, { state }) => {
    const page = await title(run, 'list');
    const s = run.strings;
    await page.press('button', s.editList);
    await page.type('input', '0', s.progress);
    await page.press('button', s.save);
    expect(state.bodies).toHaveLength(0);
    await page.press('button', s.confirmReduce);
    await run.until(() => state.entry?.episodes === 0);
    expect(state.bodies).toEqual([{ episodes: 0 }]);
    await page.type('input', '2', s.progress);
    await page.choose('select', '8', s.score);
    await page.press('button', s.save);
    await run.until(() => page.find('select', s.status).props.value === 'completed');
    await page.fire('detail', 'back');
    const card = await run.until(() => page.find('card', { watched: true }));
    expect(card.props.corner).toBe('8');
  });

scenario('signing out clears the switcher and keeps both accounts’ tracking preferences separate',
  { storage: { 'syncWatched.7': false } }, async (run, { state, sent }) => {
    const s = run.strings;
    const page = await title(run);
    await page.press('button', s.play);
    await run.until(() => run.opened.length === 1);
    const old = { key: '25:2', source: '7', session: 1 };
    await run.playback({ ...old, type: 'started' });
    const panel = await run.mount({ kind: 'settings' });
    await run.until(() => !panel.find('switch', s.syncWatched).props.disabled);
    expect(panel.find('switch', s.syncWatched).props.checked).toBeFalsy();
    expect(panel.find('heading', s.nowPlaying)).toBeTruthy();
    await panel.press('button', s.logout);
    await run.until(() => panel.find('form'));
    state.userId = 8;
    await panel.choose('tabs', 'token');
    await panel.fire('form', 'submit', { values: { token: state.token } });
    await run.until(() => panel.find('switch', s.syncWatched).props.checked);
    expect(panel.query('button', s.switchStream)).toBeNull();
    await run.playback({ ...old, type: 'ended' });
    expect(sent('/watched')).toHaveLength(0);
    expect(await run.open(old)).toMatchObject({ refused: 'sign-in' });
    await panel.toggle('switch', false, s.syncWatched);
    await run.until(() => run.storage['syncWatched.8'] === false);
    expect(run.storage['syncWatched.7']).toBeFalse();
    expect(run.storage['last.8.25']).toBeUndefined();
  });

scenario('failed automatic recovery never marks an episode and requests permission for each stream only through the host',
  {}, async (run, { state, sent }) => {
    const page = await title(run);
    await page.press('button', run.strings.play);
    await run.until(() => run.opened.length === 1);
    const e = { key: '25:2', source: '7', session: 1 };
    const previous = sent('embed/').length;
    state.premium = false;
    await run.playback({ ...e, type: 'failed' });
    await run.playback({ ...e, type: 'stopped' });
    expect(run.replaced).toHaveLength(0);
    expect(sent('embed/')).toHaveLength(previous);
    expect(sent('/watched')).toHaveLength(0);
  });

scenario('a newly approved media host resumes the unsaved choice without overwriting the working preference', {
  origins: ['https://new.example.com'], granted: 'https://new.example.com',
  storage: {
    asking: { key: '25:1', host: 'new.example.com', user: 7,
      pref: { episode: 1, translation: 10, type: 'subRu', author: 'Studio 0', quality: 720 } },
    'last.7.25': { episode: 2, translation: 21, type: 'voiceRu', author: 'Studio 1', quality: 0 },
  },
}, async run => {
  const page = await run.mount();
  await settled(run, page);
  expect(page.find('select', run.strings.episode).props.value).toBe('1');
  expect(page.find('select', run.strings.studio).props.value).toBe('10');
  expect(page.find('select', run.strings.quality).props.value).toBe('720');
  expect(run.storage.asking).toBeUndefined();
  expect(run.storage['last.7.25']).toMatchObject({ translation: 21 });
});
