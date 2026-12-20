import { app, t, type Film, type FilmIds } from '@frameplayer/plugin';
import { ApiError, site, validId, type Embed, type Episode, type ListEntry, type Series, type SeriesDetail, type Translation } from './api';
import manifest from '../plugin.json';

export function title(series: Series, locale: string) {
  const names = series.titles ?? {};
  return (names[locale] || names.ru || names.romaji || names.en || names.ja || '#' + series.id).slice(0, 300);
}

/** A day as the viewer writes it. The service says "2027-01-31 00:00:00", in no time zone: the day is taken as it stands. */
export function dayName(value: string, locale: string) {
  const day = /^\d{4}-\d\d-\d\d(?!\d)/.exec(value.trim())?.[0];
  const at = new Date(day + 'T00:00:00Z');
  if (!day || Number.isNaN(at.getTime())) return value;
  return at.toLocaleDateString(locale, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
}

export function episodeName(episode: Episode) {
  return [episode.episodeFull || String(episode.episodeInt), episode.episodeTitle].filter(Boolean).join(' · ').slice(0, 180);
}

// Extras often have the same number as a regular episode.
const extras = ['special', 'tv_special', 'bonus', 'opening', 'ending', 'preview', 'menu', 'other'];

/** The title's own episodes first, then those of another kind (an OVA beside a series), then the extras. */
export function orderedEpisodes(episodes: Episode[]) {
  const count = new Map<string, number>();
  for (const { episodeType } of episodes) count.set(episodeType, (count.get(episodeType) ?? 0) + 1);
  const regular = [...count.keys()].filter(type => !extras.includes(type)).sort((a, b) => count.get(b)! - count.get(a)!);
  const order = [...regular, ...extras];
  return [...episodes].sort((a, b) => order.indexOf(a.episodeType) - order.indexOf(b.episodeType)
    || a.episodeInt - b.episodeInt || a.id - b.id);
}

/** Whether the service can count it: an extra or a fractional number does not move the progress. */
export function countsForProgress(episode: Episode) {
  return ['tv', 'movie', 'ova', 'ona', 'special', 'tv_special'].includes(episode.episodeType) &&
    Number.isInteger(episode.episodeInt) && episode.episodeInt > 0;
}

/** The episode to offer: the last one opened here, unless the viewer's list is already past it. */
export function nextEpisode(ordered: Episode[], lastId?: number, entry?: Pick<ListEntry, 'episodes' | 'status'> | null) {
  const last = ordered.find(e => e.id === lastId);
  const watched = entry && entry.status !== 'completed' ? entry.episodes : 0;
  if (!watched) return last ?? ordered[0];
  const own = ordered.filter(e => e.episodeType === ordered[0].episodeType);
  if (last && (last.episodeInt > watched || !own.includes(last))) return last;
  return own.find(e => e.episodeInt > watched) ?? own[own.length - 1];
}

export function author(track: Translation) {
  return track.authorsSummary?.trim() || track.authorsList?.join(', ') || '';
}

export function translationName(type: string) {
  const key = 'translation.' + type;
  const label = t(key);
  return label === key ? type : label;
}

export function trackName(track: Translation) {
  const source = track.qualityType?.toUpperCase();
  const studio = author(track);
  return [
    studio || '#' + track.id,
    source && !studio.toUpperCase().includes('(' + source + ')') ? source : '',
    track.height > 0 ? track.height + 'p' : '',
  ].filter(Boolean).join(' · ').slice(0, 180);
}

export function ranked(tracks: Translation[]) {
  const types = ['voiceRu', 'subRu', 'voiceUk', 'subUk', 'voiceEn', 'subEn', 'subJa', 'voiceOther', 'raw'];
  const rank = (type: string) => types.includes(type) ? types.indexOf(type) : types.length;
  return [...tracks].sort((a, b) => rank(a.type) - rank(b.type) || b.priority - a.priority || b.height - a.height);
}

export interface Preference {
  episode: number;
  translation: number;
  type: string;
  author: string;
  quality: number;
}

export function preferred(tracks: Translation[], pref?: Preference) {
  if (!pref) return;
  return tracks.find(t => t.id === pref.translation) ??
    tracks.find(t => t.type === pref.type && author(t) === pref.author);
}

export function filmKey(ep: Pick<Episode, 'id' | 'seriesId'>) {
  return `${ep.seriesId}:${ep.id}`;
}

export function parseKey(key: string) {
  if (!/^[1-9]\d*:[1-9]\d*$/.test(key)) return;
  const [seriesId, episodeId] = key.split(':').map(Number);
  if (validId(seriesId) && validId(episodeId)) return { seriesId, episodeId };
}

/**
 * The episode in MyAnimeList, which the player finds openings marked by other viewers by. Only where the service's
 * number is the entry's too: not for an extra or an OVA listed beside a series, and not past the entry's last episode.
 * The service's AniDB number is not given: there a season and its specials often share one.
 */
export function idsOf(series: SeriesDetail, episode: Episode): FilmIds | undefined {
  const { myAnimeListId: mal, numberOfEpisodes: total, type } = series;
  const n = episode.episodeInt;
  if (!validId(mal) || episode.episodeType !== type || !validId(n) || (total > 0 && n > total)) return;
  // Without an episode it is a film.
  return type === 'movie' && total === 1 ? { mal } : { mal, episode: n };
}

/** The whole season by keys. The kit itself cuts it for a player that takes a shorter queue. */
function queue(series: SeriesDetail, current: Episode) {
  const episodes = orderedEpisodes(series.episodes.filter(e => e.episodeType === current.episodeType));
  if (episodes.length < 2) return;
  return episodes.map(e => ({ key: filmKey(e), title: episodeName(e) }));
}

/** The episode's other translations, for the player's audio menu: the best 64, the one that plays among them. */
function variants(tracks: Translation[], current: Translation) {
  if (tracks.length < 2) return;
  const listed = tracks.slice(0, 64);
  if (!listed.some(track => track.id === current.id)) listed[listed.length - 1] = current;
  return listed.map(track => ({
    id: String(track.id),
    label: `${translationName(track.type)} · ${trackName(track)}`.slice(0, 200),
    lang: track.typeLang || undefined,
  }));
}

/** An address that could be a video's, whatever server it is on. */
function parsed(value?: string | null) {
  if (typeof value !== 'string' || !/^(?:https:\/\/|\/)/i.test(value) || value.length > 4000) return;
  try {
    const url = new URL(value, site);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return;
    return url.searchParams.has('access_token') ? undefined : url;
  } catch {
    return;
  }
}

/** A server of the manifest, or one the viewer allowed. */
function reachable({ origin, hostname }: URL) {
  return app.origins.includes(origin) || [...manifest.hosts, ...manifest.mediaHosts]
    .some(host => host.startsWith('*.') ? hostname.endsWith(host.slice(1)) : hostname === host);
}

export function mediaUrl(value?: string | null) {
  const url = parsed(value);
  return url && reachable(url) ? url.href : undefined;
}

/** None of these addresses may be reached: why, with the server the viewer can be asked about. */
function outOfReach(values: (string | null | undefined)[]) {
  const url = values.map(parsed).find(url => url && !reachable(url));
  return url ? new ApiError('error.host', url.hostname) : new ApiError('error.stream');
}

/** `attempt` counts the openings that failed: the next one takes another of the stream's mirrors. */
export function streamUrl(embed: Embed, quality: number, attempt = 0) {
  if (!Array.isArray(embed.stream) || !embed.stream.length) throw new ApiError('error.stream');
  const streams = embed.stream.flatMap(s => {
    const urls = Array.isArray(s.urls) ? s.urls.map(url => mediaUrl(url)).filter(url => url !== undefined) : [];
    return urls.length && s.height > 0 ? [{ height: s.height, urls }] : [];
  }).sort((a, b) => b.height - a.height);
  if (!streams.length) throw outOfReach(embed.stream.flatMap(s => Array.isArray(s.urls) ? s.urls : []));
  const { urls } = streams.find(s => !quality || s.height <= quality) ?? streams[streams.length - 1];
  return urls[attempt % urls.length];
}

export interface Selection {
  series: SeriesDetail;
  episode: Episode;
  track: Translation;
  /** All the translations of the episode, the best first. */
  tracks: Translation[];
  quality: number;
}

export function makeFilm({ series, episode, track, tracks, quality }: Selection, embed: Embed, userId: number,
                         locale: string, attempt = 0): Film {
  const caption = [title(series, locale), episodeName(episode), author(track)].filter(Boolean).join(' · ');
  const film: Film = {
    key: filmKey(episode),
    source: String(userId),
    group: `${series.id}:${track.type}`,
    title: caption.slice(0, 300),
    url: streamUrl(embed, quality, attempt),
    episodes: queue(series, episode),
    ids: idsOf(series, episode),
    variants: variants(tracks, track),
    variant: String(track.id),
  };
  const sub = mediaUrl(embed.subtitlesUrl) || mediaUrl(embed.subtitlesVttUrl);
  const isSub = track.typeKind === 'sub' || track.type.startsWith('sub');
  if (sub && (isSub || embed.subtitlesUrl)) {
    const label = (author(track) || track.type).slice(0, 100);
    film.subtitles = [{ url: sub, title: label, lang: track.typeLang || undefined }];
    if (isSub) film.subtitle = { title: label };
  } else if (isSub && (embed.subtitlesUrl || embed.subtitlesVttUrl)) {
    throw outOfReach([embed.subtitlesUrl, embed.subtitlesVttUrl]);
  }
  return film;
}
