import manifest from '../plugin.json';

export const site = 'https://smotret-anime.app';
const client = 'app-9ed2b106276862cadd295cf0';
export const tokenPage = site + '/api/accessToken?app=' + client;

/** The token page returns JSON, so the viewer can paste the whole response. */
export function pastedToken(input: string): string {
  const raw = input.trim();
  if (!raw || raw.length > 4096) return '';
  let token = raw;
  if (/^[\[{"'<>]/.test(raw)) {
    try {
      const value = JSON.parse(raw);
      token = typeof value === 'string' ? value : value?.data?.access_token ?? value?.access_token;
    } catch {
      return '';
    }
  }
  return typeof token === 'string' && token.length <= 2048 && !/[\s"'<>{}]/.test(token) && !token.includes('://')
    ? token : '';
}

export interface User {
  id: number;
  name: string;
  isLogined: boolean;
  isPremium: boolean;
  premiumUntil?: string;
}

export interface Series {
  id: number;
  titles: Record<string, string>;
  typeTitle: string;
  year: number;
  numberOfEpisodes: number;
  myAnimeListScore: number;
  isAiring: number;
  season?: string;
  genres?: { id: number; title: string }[];
  posterUrl?: string;
  posterUrlSmall?: string;
}

export interface SeriesDetail extends Series {
  type?: string;
  myAnimeListId?: number;
  descriptions?: { value: string }[];
  episodes: Episode[];
}

export interface CatalogFilter {
  query?: string;
  type?: string;
  year?: string;
  season?: string;
  genres?: number[];
  airing?: '0' | '1' | '';
}

export interface Recent {
  series: Series;
  episode: Episode;
}

export interface Episode {
  id: number;
  seriesId: number;
  episodeFull: string;
  episodeTitle: string;
  episodeInt: number;
  episodeType: string;
  firstUploadedDateTime?: string;
  isActive: number;
  isFirstUploaded: number;
}

export interface Translation {
  id: number;
  episodeId: number;
  seriesId: number;
  type: string;
  typeLang: string;
  typeKind: string;
  authorsSummary: string;
  authorsList?: string[];
  qualityType: string;
  height: number;
  duration: number;
  priority: number;
  isActive: number;
}

export interface Embed {
  stream?: { height: number; urls: string[] }[];
  subtitlesUrl?: string | null;
  subtitlesVttUrl?: string | null;
}

interface PersonalSeries {
  id: number;
  title: string;
  posterUrl: string;
}

export interface ListEntry {
  series: PersonalSeries;
  episodes: number;
  status: string;
  score: number;
}

export interface WatchNext {
  episode: Episode;
  series: PersonalSeries;
  status: 'watching' | 'planned';
  displayDate: { text: string };
}

export class ApiError extends Error {
  constructor(readonly key: string, readonly host?: string) {
    super(key);
  }
}

export function errorKey(error: unknown) {
  return error instanceof ApiError ? error.key : 'error.network';
}

export function validId(id: unknown): id is number {
  return typeof id === 'number' && Number.isSafeInteger(id) && id > 0;
}

type Query = Record<string, string | number | undefined>;

// The service can return an error envelope even with HTTP 200. Neither the
// request URL nor the service's free-form error text belongs in the player log.
async function request<T>(path: string, params: Query = {}, method = 'GET', data?: object): Promise<T> {
  const url = new URL(site + '/api/' + path);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
  }

  let response: Response;
  let body: { data?: T; error?: { code?: number } };
  try {
    response = await fetch(url.href, {
      method,
      headers: {
        Accept: 'application/json', 'User-Agent': `Ani365plugin/${manifest.version} (Frame Player 2)`,
        ...(data && { 'Content-Type': 'application/json' }),
      },
      body: data ? JSON.stringify(data) : undefined,
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(6000) : undefined,
    });
    body = await response.json().catch(() => null);
  } catch {
    throw new ApiError('error.network');
  }

  const code = response.ok ? Number(body?.error?.code) : response.status;
  if (!response.ok || body?.error) {
    if (code === 401 || code === 403) {
      if (path === 'login') throw new ApiError('error.credentials');
      if (path.startsWith('translations/embed/')) throw new ApiError('error.denied');
      throw new ApiError('error.session');
    }
    if (code === 409) throw new ApiError('error.conflict');
    if (code === 422) throw new ApiError('error.listFields');
    throw new ApiError(code === 404 ? 'error.notFound' : 'error.network');
  }
  if (body?.data == null) throw new ApiError('error.response');
  return body.data;
}

function list<T>(items: T[]): T[] {
  if (!Array.isArray(items)) throw new ApiError('error.response');
  return items;
}

const fields = 'id,titles,year,season,typeTitle,numberOfEpisodes,isAiring,myAnimeListScore,posterUrlSmall,posterUrl,genres';

export const api = {
  async login(email: string, password: string): Promise<string> {
    const data = await request<{ access_token: string }>('login', { app: client, email, password });
    if (typeof data.access_token !== 'string' || !data.access_token.trim()) throw new ApiError('error.credentials');
    return data.access_token;
  },

  async me(token: string): Promise<User> {
    if (!token) throw new ApiError('error.session');
    const me = await request<User>('me', { access_token: token });
    if (me.isLogined !== true || !validId(me.id)) throw new ApiError('error.session');
    return {
      id: me.id, name: me.name, isLogined: true,
      isPremium: me.isPremium === true, premiumUntil: me.premiumUntil,
    };
  },

  async catalog(filter: CatalogFilter, offset: number, limit: number) {
    const { query, type, year, season, genres, airing } = filter;
    // Anime 365 ignores query when chips is present. For text searches the
    // caller filters genres after each page instead.
    const chips = !query && genres?.length ? 'genre@=' + genres.join(',') + ';genre_op=and' : undefined;
    return list(await request<Series[]>('series', {
      fields, query, isActive: 1, isAiring: airing, type, year, chips,
      season: year && season ? season + ' ' + year : undefined, limit, offset,
    }));
  },

  async recent() {
    return list(await request<Recent[]>('translations', {
      feed: 'recent', isActive: 1, fields: 'series,episode', limit: 48,
    }));
  },

  async series(id: number): Promise<SeriesDetail> {
    if (!validId(id)) throw new ApiError('error.notFound');
    const data = await request<SeriesDetail>('series/' + id, {
      fields: fields + ',type,myAnimeListId,descriptions,episodes',
    });
    if (data.id !== id || !data.titles) throw new ApiError('error.response');
    data.episodes = list(data.episodes ?? []).filter(e =>
      validId(e.id) && e.seriesId === id && e.isActive === 1 && e.isFirstUploaded === 1
    );
    return data;
  },

  async translations(episode: Episode) {
    const data = await request<{ id: number; translations: Translation[] }>('episodes/' + episode.id, {
      fields: 'id,translations',
    });
    if (data.id !== episode.id) throw new ApiError('error.response');
    return list(data.translations ?? []).filter(t => validId(t.id) && t.isActive === 1 &&
      t.episodeId === episode.id && t.seriesId === episode.seriesId && t.type);
  },

  async watchNext(token: string, offset: number, limit: number) {
    return list(await request<WatchNext[]>('me/watch-next', { access_token: token, offset, limit }));
  },

  async animeList(token: string, status: string, offset: number, limit: number) {
    return list(await request<ListEntry[]>('me/anime-list', { access_token: token, status, offset, limit }));
  },

  async entry(token: string, seriesId: number) {
    try {
      return await request<ListEntry>('me/anime-list/' + seriesId, { access_token: token });
    } catch (error) {
      if (errorKey(error) !== 'error.notFound') throw error;
      return null;
    }
  },

  saveEntry(token: string, seriesId: number, exists: boolean, data: Partial<Pick<ListEntry, 'status' | 'episodes' | 'score'>>) {
    const path = 'me/anime-list';
    const params = { access_token: token };
    return exists
      ? request<ListEntry>(path + '/' + seriesId, params, 'PATCH', data)
      : request<ListEntry>(path, params, 'POST', { seriesId, ...data });
  },

  async removeEntry(token: string, seriesId: number) {
    await request('me/anime-list/' + seriesId, { access_token: token }, 'DELETE');
  },

  async markWatched(token: string, translationId: number) {
    const data = await request<{ userRate: ListEntry }>('translations/' + translationId + '/watched', { access_token: token }, 'POST');
    if (!data.userRate?.status) throw new ApiError('error.response');
    return data.userRate;
  },

  embed(token: string, translationId: number) {
    return request<Embed>('translations/embed/' + translationId, { access_token: token });
  },
};
