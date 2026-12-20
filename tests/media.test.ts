import { expect, mock, test } from 'bun:test';
import { site, type Episode, type SeriesDetail, type Translation } from '../src/api';
import manifest from '../plugin.json';

// The player's words are there only in a started plugin.
mock.module('@frameplayer/plugin', () => ({ t: (key: string) => key, app: { origins: ['https://allowed.example.com'] } }));
const { dayName, idsOf, makeFilm, mediaUrl, nextEpisode, orderedEpisodes, parseKey, streamUrl } = await import('../src/media');

const cdn = 'https://' + manifest.mediaHosts[0].replace('*', 'sample');
const episode = (id: number, type = 'tv'): Episode => ({
  id, seriesId: 5, episodeType: type, episodeFull: String(id), episodeInt: id,
  episodeTitle: '', isActive: 1, isFirstUploaded: 1,
});
const series: SeriesDetail = {
  id: 5, titles: { ru: 'Сериал' }, typeTitle: 'ТВ', year: 2026, myAnimeListScore: 8.3,
  isAiring: 1, numberOfEpisodes: 0, episodes: [episode(1)],
};
const track: Translation = {
  id: 11, seriesId: 5, episodeId: 1, type: 'subRu', typeLang: 'ru', typeKind: 'sub',
  height: 1080, duration: 1234, priority: 10, isActive: 1, qualityType: 'tv', authorsSummary: 'Studio',
};
const stream = [
  { height: 360, urls: [cdn + '/sd'] },
  { height: 1080, urls: ['https://example.com/film', cdn + '/full'] },
  { height: 720, urls: [cdn + '/hd'] },
];

test('best stream, quality fallback and allowed mirrors', () => {
  expect(streamUrl({ stream }, 0)).toBe(cdn + '/full');
  expect(streamUrl({ stream }, 720)).toBe(cdn + '/hd');
  expect(streamUrl({ stream }, 480)).toBe(cdn + '/sd');
  expect(streamUrl({ stream }, 240)).toBe(cdn + '/sd');
  expect(() => streamUrl({}, 0)).toThrow('error.stream');
  expect(() => streamUrl({ stream: [{ height: 720, urls: ['https://example.com/film'] }] }, 0)).toThrow('error.host');
});

test('rejects unknown origins, credentials, malformed IDs and token-bearing links', () => {
  for (const url of [cdn + '.example.com/a', cdn + ':81/a', site + '/a?access_token=', 'file:///a', 'invalid',
    site.replace('https:', 'http:'), site.replace('//', '//user@')]) expect(mediaUrl(url)).toBeUndefined();
  for (const key of ['0:1', '123', '1:2/3', '1.2:3', '1:99999999999999999999']) expect(parseKey(key)).toBeUndefined();
});

test('the service\'s own servers and the one the viewer allowed are reached, another is named', () => {
  for (const url of ['https://smotret-anime.co/translations/ass/1', 'https://time28.anime-on.ru/a', 'https://allowed.example.com/a']) {
    expect(mediaUrl(url)).toBe(url);
  }
  expect(mediaUrl('https://smotret-anime.co.example.com/a')).toBeUndefined();
  const refused = (urls: string[]) => {
    try { streamUrl({ stream: [{ height: 720, urls }] }, 0); } catch (e) { return e as any; }
  };
  expect(refused(['https://new.example.com/film?key=1'])).toMatchObject({ key: 'error.host', host: 'new.example.com' });
  // Nothing to ask about where the address itself is no good.
  expect(refused(['http://new.example.com/film', 'https://new.example.com/film?access_token=1'])).toMatchObject({ key: 'error.stream', host: undefined });
});

test('ASS is selected by studio and VTT is used if ASS is absent', () => {
  const film = (subtitlesUrl?: string) => makeFilm({ series, episode: episode(1), track, tracks: [track], quality: 0 }, {
    stream, subtitlesUrl, subtitlesVttUrl: '/subtitle.vtt',
  }, 3, 'ru');
  expect(film('/subtitle.ass').subtitles).toEqual([{ url: site + '/subtitle.ass', title: 'Studio', lang: 'ru' }]);
  expect(film().subtitle).toEqual({ title: 'Studio' });
  expect(film('').subtitles?.[0].url).toBe(site + '/subtitle.vtt');
});

test('the whole season is the queue, without trailers and addresses', () => {
  const episodes = [episode(8000, 'preview'), ...Array.from({ length: 1180 }, (_, i) => episode(i + 1))];
  expect(orderedEpisodes(episodes)[0].id).toBe(1);
  for (const id of [1, 671, 1180]) {
    const own = { ...track, episodeId: id };
    const film = makeFilm({ series: { ...series, episodes }, episode: episode(id), track: own, tracks: [own], quality: 0 }, { stream }, 3, 'ru');
    expect(film.episodes).toHaveLength(1180);
    expect(film.episodes?.some(e => e.key === film.key)).toBeTrue();
    expect(film.episodes?.some(e => e.key === '5:8000')).toBeFalse();
    expect(film.episodes?.some(e => 'url' in e)).toBeFalse();
  }
});

test('an episode is named by its place in MyAnimeList, and only where the numbers are the same', () => {
  const known = { ...series, type: 'tv', myAnimeListId: 52991, numberOfEpisodes: 28 };
  expect(idsOf(known, episode(3))).toEqual({ mal: 52991, episode: 3 });
  // A title that is still airing may not say how many there will be.
  expect(idsOf({ ...known, numberOfEpisodes: 0 }, episode(40))).toEqual({ mal: 52991, episode: 40 });
  for (const other of [episode(29), episode(0), { ...episode(3), episodeInt: 3.5 }, episode(1, 'ova'), episode(1, 'preview')]) {
    expect(idsOf(known, other)).toBeUndefined();
  }
  expect(idsOf({ ...known, myAnimeListId: 0 }, episode(3))).toBeUndefined();
  const film = { ...known, type: 'movie', numberOfEpisodes: 1 };
  expect(idsOf(film, episode(1, 'movie'))).toEqual({ mal: 52991 });
  expect(idsOf(film, episode(2, 'movie'))).toBeUndefined();
});

test('a day is written as the viewer writes it, whatever their time zone', () => {
  expect(dayName('2027-01-31 00:00:00', 'ru')).toBe('31 января 2027 г.');
  expect(dayName('2027-01-31 23:59:59', 'en')).toBe('January 31, 2027');
  for (const odd of ['', 'never', '2027-13-45 00:00:00']) expect(dayName(odd, 'ru')).toBe(odd);
});

test('an OVA beside a series stands after its episodes, not between them', () => {
  const mixed = [episode(1, 'ova'), episode(1), episode(2, 'ova'), episode(2), episode(3), episode(1, 'preview')];
  expect(orderedEpisodes(mixed).map(e => e.episodeType)).toEqual(['tv', 'tv', 'tv', 'ova', 'ova', 'preview']);
});

test('the episode offered follows both the last one opened and the list', () => {
  const all = [1, 2, 3, 4].map(id => episode(id));
  const at = (last?: number, episodes = 0, status = 'watching') => nextEpisode(all, last, { episodes, status })?.id;
  expect(nextEpisode(all)?.id).toBe(1);
  expect(nextEpisode([])).toBeUndefined();
  expect(at(undefined, 2)).toBe(3);
  expect(at(4, 2)).toBe(4);
  expect(at(1, 2)).toBe(3);
  expect(at(undefined, 4)).toBe(4);
  expect(at(undefined, 4, 'completed')).toBe(1);
});

test('the audio menu has at most 64 translations, the one that plays among them', () => {
  const tracks = Array.from({ length: 105 }, (_, i) => ({ ...track, id: i + 1 }));
  const film = makeFilm({ series, episode: episode(1), track: tracks[90], tracks, quality: 0 }, { stream }, 3, 'ru');
  expect(film.variants).toHaveLength(64);
  expect(film.variant).toBe('91');
  expect(film.variants?.some(v => v.id === '91')).toBeTrue();
});

test('a second attempt takes another mirror, and the same one when there is no other', () => {
  const mirrors = [{ height: 720, urls: [cdn + '/a', cdn + '/b'] }];
  expect(streamUrl({ stream: mirrors }, 0, 1)).toBe(cdn + '/b');
  expect(streamUrl({ stream }, 720, 1)).toBe(cdn + '/hd');
});
