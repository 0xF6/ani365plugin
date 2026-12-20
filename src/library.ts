import { app, t } from '@frameplayer/plugin';
import { authenticated } from './account.svelte';
import { api, errorKey, type CatalogFilter, type Episode, type ListEntry, type Series, type SeriesDetail, type WatchNext } from './api';
import { countsForProgress, episodeName, mediaUrl, title } from './media';

export interface Feed {
  tab: string;
  filter: CatalogFilter;
  status: string;
  user?: number;
  version: number;
}

export type Item = Series | ListEntry | WatchNext;

export interface Card {
  id: number;
  title: string;
  subtitle: string;
  image?: string;
  badge?: string;
  rating?: string;
  text?: string;
  series?: Series;
  prefetch?: string[];
  episodeId?: number;
  watched?: number;
  completed?: boolean;
}

// The public API returns genres on titles, but has no genre dictionary endpoint.
export const genreIds = [
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 14, 15, 17, 18, 19, 20, 21, 22, 23, 24, 25, 27,
  29, 30, 31, 32, 35, 36, 37, 38, 39, 40, 41, 42, 43, 46, 47, 48, 50, 51, 52, 53, 54, 55,
  57, 58, 59, 60, 61, 62, 63, 64, 66, 67, 68, 69, 70, 72, 73, 74, 75, 76, 77, 78, 79, 80, 82, 83,
];

async function recentEpisodes() {
  const cards = new Map<number, Card>();
  for (const { series, episode } of await api.recent()) {
    if (!series || !episode || !episode.isActive || !episode.isFirstUploaded ||
        episode.seriesId !== series.id || !countsForProgress(episode) || cards.has(episode.id)) continue;
    cards.set(episode.id, { ...asCard(series), episodeId: episode.id, subtitle: episodeName(episode) });
    if (cards.size >= 12) break;
  }
  return [...cards.values()];
}

export function shelves() {
  function shelf(title: string, filter?: CatalogFilter) {
    const load = filter ? async () => (await api.catalog(filter, 0, 12)).map(asCard) : recentEpisodes;
    return { title, filter, load, data: load() };
  }
  return [
    shelf('airing', { airing: '1' }),
    shelf('recent'),
    shelf('type.movie', { type: 'movie' }),
    shelf('genre.46', { genres: [46] }),
  ];
}

export async function page(feed: Feed, offset: number, visible = 0) {
  const { query, genres } = feed.filter;
  const localGenres = query && genres?.length ? genres : undefined;
  // During a refresh keep as much of the loaded list as the service can
  // return at once. Personal endpoints cap the requested limit at 100.
  const size = localGenres ? 100 : Math.min(99, Math.max(36, visible));
  const limit = size + 1;
  let result: Item[];
  if (feed.tab === 'next') result = await authenticated(token => api.watchNext(token, offset, limit));
  else if (feed.tab === 'list') result = await authenticated(token => api.animeList(token, feed.status, offset, limit));
  else result = await api.catalog(feed.filter, offset, limit);
  const batch = result.slice(0, size);
  // Advance by raw rows, even if none of this page matched the genre filter.
  const items = localGenres && feed.tab !== 'list' && feed.tab !== 'next'
    ? batch.filter(item => 'titles' in item && localGenres.every(id => item.genres?.some(g => g.id === id)))
    : batch;
  return { items, more: result.length > size, offset: offset + batch.length };
}

export interface EpisodeGroup {
  series: SeriesDetail;
  episodes: Episode[];
  status: WatchNext['status'];
}

// The service gives the first unwatched episode for each title, including the
// correct numbering for that title. Expand only this part of the user's list.
export async function unwatchedPage(offset: number, loaded: EpisodeGroup[], current: () => boolean) {
  const size = 6;
  const next = await authenticated(token => api.watchNext(token, offset, size + 1));
  const batch = next.slice(0, size);
  const pending = new Map<number, WatchNext>();
  const seen = new Set(loaded.map(group => group.series.id));
  for (const item of batch) {
    const id = item.series.id;
    if (seen.has(id) || !countsForProgress(item.episode)) continue;
    const previous = pending.get(id);
    if (!previous || previous.episode.episodeInt > item.episode.episodeInt) pending.set(id, item);
  }

  const groups: EpisodeGroup[] = [];
  const titles = [...pending.values()];
  for (let i = 0; i < titles.length && current(); i += 3) {
    const results = await Promise.all(titles.slice(i, i + 3).map(async item => {
      try {
        const series = await api.series(item.series.id);
        const first = item.episode;
        // api.series already limits results to active, uploaded episodes.
        const episodes = series.episodes.filter(e =>
          e.episodeType === first.episodeType && countsForProgress(e) && e.episodeInt >= first.episodeInt &&
          !(e.firstUploadedDateTime && Date.parse(e.firstUploadedDateTime.replace(' ', 'T')) > Date.now())
        ).sort((a, b) => a.episodeInt - b.episodeInt);
        if (episodes.length) return { series, episodes, status: item.status };
      } catch (error) {
        if (errorKey(error) !== 'error.notFound') throw error;
      }
    }));
    for (const result of results) if (result) groups.push(result);
  }
  return { groups, offset: offset + batch.length, more: next.length > size };
}

export function asCard(item: Item): Card {
  if ('series' in item) {
    const { id, title, posterUrl } = item.series;
    const base = { id, title: title.slice(0, 300), image: mediaUrl(posterUrl) };
    if ('episode' in item) {
      return {
        ...base, episodeId: item.episode.id, subtitle: episodeName(item.episode),
        badge: item.displayDate?.text?.slice(0, 24),
      };
    }
    return {
      ...base, watched: item.episodes, completed: item.status === 'completed',
      subtitle: [t('status.' + item.status), t('watched', { count: item.episodes })].join(' · '),
      rating: item.score > 0 ? String(item.score) : undefined,
    };
  }
  const small = mediaUrl(item.posterUrlSmall);
  const large = mediaUrl(item.posterUrl);
  return {
    id: item.id, title: title(item, app.locale),
    series: item, prefetch: small && large && small !== large ? [large] : undefined,
    subtitle: [item.typeTitle, item.year, item.numberOfEpisodes > 0 && t('count', { count: item.numberOfEpisodes })]
      .filter(Boolean).join(' · '),
    badge: item.isAiring ? t('ongoing') : undefined,
    rating: item.myAnimeListScore > 0 ? item.myAnimeListScore.toFixed(2) : undefined,
    image: small ?? large,
    text: [item.titles?.romaji, item.genres?.map(g => g.title).join(' · ')].filter(Boolean).join('\n').slice(0, 600),
  };
}
