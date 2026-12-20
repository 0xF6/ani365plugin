<script lang="ts">
  import { app, t } from '@frameplayer/plugin';
  import { untrack } from 'svelte';
  import { account, authenticated } from './account.svelte';
  import { api, ApiError, errorKey, type ListEntry, type SeriesDetail, type Translation } from './api';
  import { genreIds, type Card } from './library';
  import { author, episodeName, mediaUrl, nextEpisode, orderedEpisodes, preferred, ranked, title, type Preference } from './media';
  import { allow, nowPlaying, play, preference } from './playback';
  import Picker from './Picker.svelte';
  import ListEditor from './ListEditor.svelte';
  import Settings from './Settings.svelte';
  import TranslationPicker from './TranslationPicker.svelte';

  let { card, cached, suggested, issue, onback, ongenre }: {
    card: Card;
    cached?: SeriesDetail;
    suggested?: { user?: number; pref?: Preference };
    issue?: unknown;
    onback: () => void;
    ongenre?: (id: number) => void;
  } = $props();

  let series = $state.raw<SeriesDetail>();
  let pref = $state.raw<Preference>();
  let failed = $state('');
  let about = $derived(series ?? card.series);

  let name = $derived(about ? title(about, app.locale) : card.title);
  let original = $derived([about?.titles?.romaji, about?.titles?.ja, about?.titles?.en].find(s => s && s !== name));
  let description = $derived(series?.descriptions?.find(d => d.value)?.value.slice(0, 4000) ?? '');
  let facts = $derived(!about ? undefined : [
    ...[
      about.typeTitle, String(about.year || ''),
      about.numberOfEpisodes > 0 ? t('count', { count: about.numberOfEpisodes }) : '',
    ].filter(Boolean),
    ...(about.isAiring ? [{ text: t('ongoing'), tone: 'accent' as const }] : []),
    ...(about.myAnimeListScore > 0
      ? [{ text: about.myAnimeListScore.toFixed(2), icon: 'star' as const, label: 'MyAnimeList' }] : []),
    ...(series?.genres ?? []).filter(g => !ongenre || !genreIds.includes(g.id)).map(g => g.title.slice(0, 80)),
  ].slice(0, 12));

  /** The title's place in the viewer's list: null when it is not there, undefined when it is not known. */
  let entry = $state.raw<ListEntry | null>();
  let known = untrack(() => account.listVersion);
  let reloading = $state(false);
  let listError = $state('');
  let owner = $state<number>();

  async function load() {
    failed = '';
    try {
      series = cached ?? await api.series(card.id);
    } catch (e) {
      failed = errorKey(e);
    }
  }

  async function loadEntry() {
    const id = account.user?.id;
    const version = account.listVersion;
    if (owner !== id) {
      owner = id;
      entry = undefined;
      pref = choice = quality = undefined;
    }
    listError = '';
    if (!id) { reloading = false; return; }
    reloading = true;
    try {
      const [last, current] = await Promise.all([
        preference(card.id, id),
        authenticated(token => api.entry(token, card.id)),
      ]);
      if (account.user?.id !== id || version !== account.listVersion) return;
      entry = current;
      pref = (suggested?.user === id && suggested.pref) || last;
    } catch (e) {
      if (version === account.listVersion) {
        entry = undefined;
        listError = errorKey(e);
      }
    } finally {
      if (version === account.listVersion) reloading = false;
    }
  }

  function update(data: ListEntry | null) {
    entry = data;
    known = ++account.listVersion;
  }

  $effect(() => {
    const version = account.listVersion;
    const user = account.user?.id;
    if (version === known && user === owner) return;
    known = version;
    untrack(() => void loadEntry());
  });

  let episodes = $derived(orderedEpisodes(series?.episodes ?? []));
  let chosen = $state(untrack(() => card.episodeId));
  let episode = $derived(episodes.find(e => e.id === chosen) ?? nextEpisode(episodes, pref?.episode, entry));
  let position = $derived(episodes.indexOf(episode));
  let attempt = $state(0);
  // Those of the last episode stay in the controls, switched off, until the new ones are here.
  let tracks = $state.raw<Translation[]>([]);
  let settled = $state(0);
  let missing = $state('');
  $effect(() => {
    attempt;
    const wanted = episode;
    if (!wanted) return;
    let over = false;
    settled = 0;
    missing = '';
    api.translations(wanted).then(ranked).then(
      found => { if (!over) { tracks = found; settled = wanted.id; } },
      e => { if (!over) missing = errorKey(e); },
    );
    return () => { over = true; };
  });
  let ready = $derived(!!episode && settled === episode.id);
  let choice = $state.raw<Preference>();
  let quality = $state<number>();
  let height = $derived(quality ?? pref?.quality ?? 0);
  let last = $derived(choice ?? pref);
  let match = $derived(preferred(tracks, last));
  let selected = $derived(match ?? tracks.find(tr => tr.type === last?.type) ?? tracks[0]);
  let playing = $state(false);
  let error = $state(untrack(() => issue ? errorKey(issue) : ''));
  let stranger = $state(untrack(() => issue instanceof ApiError ? issue.host ?? '' : ''));

  untrack(() => void load());

  function selectEpisode(id: number) {
    error = stranger = '';
    chosen = id;
  }

  function selectTrack(track: Translation) {
    error = stranger = '';
    choice = {
      translation: track.id, type: track.type, author: author(track), episode: episode.id, quality: height,
    };
  }

  // The host parks this page during playback. Reflect switches and automatic
  // episode changes when the viewer eventually comes back.
  let observed = untrack(() => $nowPlaying?.pick);
  $effect(() => {
    const active = $nowPlaying;
    if (!active || observed === active.pick) return;
    observed = active.pick;
    if (active.pick.series.id !== card.id || active.source !== String(account.user?.id)) return;
    const { track, quality: resolution, episode: current } = active.pick;
    chosen = current.id;
    quality = resolution;
    choice = { translation: track.id, type: track.type, author: author(track), episode: current.id, quality: resolution };
  });

  async function watch(track: Translation) {
    if (playing || !ready || !series) return;
    playing = true;
    error = '';
    stranger = '';
    try {
      await play({ series, episode, track, tracks, quality: height });
    } catch (e) {
      error = errorKey(e);
      stranger = e instanceof ApiError && e.host || '';
    } finally {
      playing = false;
    }
  }

  async function allowServer(track: Translation) {
    if (playing || !series) return;
    playing = true;
    let open = false;
    try {
      open = await allow(stranger, { series, episode, track, tracks, quality: height });
    } catch {
      error = 'error.host';
    } finally {
      playing = false;
    }
    if (open) await watch(track);
  }

</script>

<fp-detail title={name} subtitle={original?.slice(0, 300)} {facts} text={description}
  image={mediaUrl(about?.posterUrl) ?? card.image} watched={entry?.status === 'completed'}
  progress={entry && about && about.numberOfEpisodes > 0 ? Math.min(1, entry.episodes / about.numberOfEpisodes) : undefined}
  back={playing ? undefined : t('back')} {onback}>
  {#if failed}
    <fp-message title={t(failed)} kind="error" icon="warn">
      <fp-button icon="refresh" onpress={load}>{t('retry')}</fp-button>
    </fp-message>
  {:else}
    <fp-stack gap="m">
      {#if series && !episode}
        <fp-message icon="clock" title={t('noEpisodes')} />
      {:else}
        {#if series ? episodes.length > 1 : about?.numberOfEpisodes !== 1}
          <fp-row align="end" gap="s">
            <Picker label={t('episode')} disabled={playing || !episode} value={episode ? String(episode.id) : ''}
              choices={episode ? episodes.map(e => ({ value: String(e.id), label: episodeName(e) })) : [{ value: '', label: '…' }]}
              choose={v => selectEpisode(Number(v))} />
            <fp-button icon="back" label={t('previous')} disabled={playing || position <= 0}
              onpress={() => selectEpisode(episodes[position - 1].id)} />
            <fp-button icon="next" label={t('following')} disabled={playing || !episode || position >= episodes.length - 1}
              onpress={() => selectEpisode(episodes[position + 1].id)} />
          </fp-row>
        {:else}
          <fp-heading level={3}>{episode ? episodeName(episode) : '…'}</fp-heading>
        {/if}

        {#if missing}
          <fp-message kind="error" title={t(missing)} icon="warn">
            <fp-button icon="refresh" onpress={() => attempt++}>{t('retry')}</fp-button>
          </fp-message>
        {:else if ready && !selected}
          <fp-message icon="info" title={t('noTranslations')} />
        {:else}
          <TranslationPicker {tracks} {selected} quality={height} disabled={playing || !ready}
            choose={selectTrack} setQuality={h => { quality = h; error = stranger = ''; }} />
          {#if ready && last && !match}
            <fp-text size="s" tone="warn">{t('missingStudio')}</fp-text>
          {/if}
          {#if account.busy}
            <fp-spinner label={t('checking')} />
          {:else if account.user?.isPremium}
            <fp-row>
              <fp-button kind="primary" icon="play" busy={playing} disabled={!ready} onpress={() => watch(selected)}>{t('play')}</fp-button>
              {#if selected?.duration > 0}
                <fp-text tone="muted">{t('duration', { minutes: Math.round(selected.duration / 60) })}</fp-text>
              {/if}
            </fp-row>
            <fp-text size="s" tone="muted">{t('switchHint')}</fp-text>
            {#if error}
              <fp-text tone="error">{t(error)}</fp-text>
              {#if error === 'error.denied'}<Settings />{/if}
              {#if error === 'error.host' && stranger}
                <fp-text tone="muted" size="s">{t('allowHint', { host: stranger })}</fp-text>
                <fp-row>
                  <fp-button icon="check" disabled={playing} onpress={() => allowServer(selected)}>{t('allowServer')}</fp-button>
                </fp-row>
              {/if}
            {/if}
          {:else if ready}
            <fp-divider />
            <Settings />
          {/if}
        {/if}
      {/if}
      {#if series && account.user}
        {#if listError}<fp-text tone="error">{t(listError)}</fp-text>{/if}
        {#if reloading && entry === undefined}
          <fp-spinner label={t('loading')} />
        {:else}
          {#key account.user.id}
            <ListEditor {series} {entry} {episode} track={ready ? selected : undefined}
              disabled={playing || reloading} {update} reload={loadEntry} pin={v => chosen = v} />
          {/key}
        {/if}
      {/if}
      {#if ongenre && series?.genres?.length}
        <fp-row gap="s">
          {#each series.genres.filter(g => genreIds.includes(g.id)) as genre}
            <fp-button kind="quiet" disabled={playing} onpress={() => ongenre?.(genre.id)}>{t('genre.' + genre.id)}</fp-button>
          {/each}
        </fp-row>
      {/if}
    </fp-stack>
  {/if}
</fp-detail>
