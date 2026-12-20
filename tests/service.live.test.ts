// The built plugin against the real service, reading only. ANI365_LIVE=1 runs what a guest sees; ANI365_TOKEN as
// well, the token of an account with a subscription, checks the list and the streams. The token is never printed.
import { describe, expect, test } from 'bun:test';
import { startPlugin } from '@frameplayer/plugin/test';
import manifest from '../plugin.json';

const live = process.env.ANI365_LIVE === '1';
const token = live ? process.env.ANI365_TOKEN : undefined;
const wait = { timeout: 15_000 };
const start = (secrets: Record<string, string> = {}) => startPlugin({ locale: 'ru', fetch: (url, init) => fetch(url, init), secrets });

describe.skipIf(!live)('the real service', () => {
  test('the service says which title and which episode it is', async () => {
    const answer = await fetch('https://smotret-anime.app/api/series/30414?fields=id,type,myAnimeListId,numberOfEpisodes,episodes');
    const { data } = await answer.json() as any;
    expect(data).toMatchObject({ type: 'tv', myAnimeListId: 52991, numberOfEpisodes: 28 });
    expect(data.episodes.find((e: any) => e.id === 291395)).toMatchObject({ episodeType: 'tv' });
  }, 30_000);

  test('catalog, next page, search and a title for a guest', async () => {
    const run = await start();
    try {
      const page = await run.mount();
      await run.until(() => page.all('shelf').length === 4, wait);
      expect(page.all('card').some(c => c.props.image)).toBeTrue();
      await page.choose('tabs', 'grid', run.strings.layout);
      await run.until(() => page.find('grid') && page.find('card'), wait);
      const first = page.all('card').length;
      expect(page.find('card').props.image).toStartWith('https://smotret-anime.app/posters/');
      await page.fire('grid', 'end');
      await run.until(() => page.all('card').length > first, wait);
      await page.choose('tabs', 'airing');
      await run.until(() => page.find('card', { badge: run.strings.ongoing }), wait);

      const found = await run.mount({ kind: 'search', query: 'frieren' });
      await page.unmount().catch(() => {});
      const card = await run.until(() => found.find('card', c => c.props.id === 'catalog/30414'), wait);
      await found.press(card);
      const studio = await run.until(() => found.find('select', n => n.props.label === run.strings.studio && !n.props.disabled), wait);
      expect(studio.props.choices.length).toBeGreaterThan(0);
      expect(found.find('select', run.strings.episode).props.choices.length).toBeGreaterThan(20);
      expect((await run.open({ key: '30414:291395', source: '1' }))?.refused).toBe('sign-in');
      expect(run.errors).toEqual([]);
    } finally {
      await run.stop();
    }
  }, 60_000);

  test.skipIf(!token)('the list and the streams with a subscription', async () => {
    const run = await start({ 'anime365.access': token! });
    try {
      const page = await run.mount();
      for (const tab of ['list', 'next']) {
        await page.choose('tabs', tab);
        await run.until(() => page.query('card') ?? page.find('message', run.strings.emptyList), wait);
        expect(page.query('message', { kind: 'error' })).toBeNull();
      }
      const film = await run.open({ key: '30414:291395' });
      // Booleans, so that a failure prints no address.
      expect(film?.refused).toBeUndefined();
      const reachable = [...manifest.hosts, ...manifest.mediaHosts];
      const allowed = (url: string) => reachable.some(h => h.startsWith('*.') ? new URL(url).hostname.endsWith(h.slice(1)) : new URL(url).hostname === h);
      expect(allowed(film!.url!)).toBeTrue();
      const head = await fetch(film!.url!, { headers: { Range: 'bytes=0-1023' } });
      await head.body?.cancel();
      // Ranges are what lets the player read only an episode's ends to find its opening.
      expect(head.status).toBe(206);
      expect(allowed(head.url)).toBeTrue();
      const near = await run.open({ key: '30414:291395', prepare: true });
      expect(near?.url !== undefined).toBeTrue();
    } finally {
      await run.stop();
    }
  }, 60_000);
});
