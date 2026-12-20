<script lang="ts">
  import { app, t, view, type ViewProps } from '@frameplayer/plugin';
  import { untrack } from 'svelte';
  import { account } from '../account.svelte';
  import { errorKey, type CatalogFilter, type SeriesDetail } from '../api';
  import { asCard, page, shelves, unwatchedPage, type Card, type EpisodeGroup, type Feed, type Item } from '../library';
  import { play, resumed } from '../playback';
  import { episodeName, filmKey, mediaUrl, parseKey, title, type Preference } from '../media';
  import Settings from '../Settings.svelte';
  import Detail from '../Detail.svelte';
  import CatalogTools from '../CatalogTools.svelte';

  let { kind, query, route }: ViewProps = $props();
  let globalSearch = $derived(kind === 'search');
  const place = view();
  $effect(() => place.title(t('section.films')));
  let initial = $state('');
  let tab = $derived(initial || (globalSearch || account.read && !account.saved ? 'catalog' : 'next'));
  $effect(() => {
    if (!initial && !globalSearch && account.read && !account.busy) initial = account.user ? 'next' : 'catalog';
  });
  let personal = $derived(tab === 'list' || tab === 'next' || tab === 'unwatched');
  let showAccount = $state(false);
  let filter = $state.raw<CatalogFilter>({});
  let layout = $state('showcase');
  let display = $derived(globalSearch || personal || tab === 'airing' && layout === 'showcase' ? 'grid' : layout);
  let showcase = $derived(display === 'showcase');
  let rows = $derived(showcase ? shelves() : []);
  let status = $state('');
  let selected = $state.raw<{ card: Card; series?: SeriesDetail; suggested?: { user?: number; pref?: Preference }; issue?: unknown }>();
  let starting = $state(false);
  $effect.pre(() => {
    const target = route;
    untrack(() => {
      if (globalSearch) return;
      if (target === 'account') {
        selected = undefined;
        showAccount = true;
        return;
      }
      const pending = target ? undefined : resumed();
      const ids = parseKey(target?.startsWith('title:') ? target.slice(6) : pending?.key ?? '');
      if (ids) {
        showAccount = false;
        selected = {
          card: { id: ids.seriesId, episodeId: ids.episodeId, title: t('section.films'), subtitle: '' },
          suggested: pending,
        };
      }
    });
  });
  let viewer = $derived(account.user?.id);
  let feed: Feed = $derived({
    tab, status,
    filter: personal ? {} : globalSearch ? { query: (query ?? '').trim() }
      : tab === 'airing' ? { ...filter, airing: '1' } : filter,
    user: personal ? viewer : undefined,
    version: personal ? account.listVersion : 0,
  });

  let items = $state.raw<Item[]>([]);
  let groups = $state.raw<EpisodeGroup[]>([]);
  const episodeStep = 12;
  let shown = $state<Record<number, number>>({});
  let cards = $derived(items.map(asCard));
  let busy = $state(false);
  let error = $state('');
  let more = $state(false);
  let offset = $state(0);
  let pageKey = $derived(more ? JSON.stringify([tab, feed.filter, status, offset]).slice(0, 1000) : undefined);
  let lastFeed: Feed | undefined;

  $effect(() => {
    const current = feed;
    const refresh = (current.tab === 'next' || current.tab === 'list') && current.user !== undefined &&
      current.tab === lastFeed?.tab && current.user === lastFeed.user && current.status === lastFeed.status;
    lastFeed = current;
    const visible = refresh ? untrack(() => items.length) : 0;
    if (!refresh) items = [];
    groups = [];
    shown = {};
    offset = 0;
    more = busy = false;
    error = '';
    if (showcase || personal && !current.user || globalSearch && !current.filter.query) return;
    void load(current, 0, visible);
  });

  async function load(current: Feed, start: number, visible = 0) {
    busy = true;
    error = '';
    try {
      if (current.tab === 'unwatched') {
        const result = await unwatchedPage(start, start ? groups : [], () => current === feed);
        if (current !== feed) return;
        groups = [...groups, ...result.groups];
        offset = result.offset;
        more = result.more;
        return;
      }
      const result = await page(current, start, visible);
      if (current !== feed) return;
      const id = (v: Item) => 'episode' in v ? v.episode.id : 'series' in v ? v.series.id : v.id;
      const distinct = new Map([...(start ? items : []), ...result.items].map(v => [id(v), v]));
      more = result.more;
      offset = result.offset;
      items = [...distinct.values()];
    } catch (e) {
      if (current === feed) error = errorKey(e);
    } finally {
      if (current === feed) busy = false;
    }
  }

  function open(card: Card, series?: SeriesDetail) {
    selected = { card, series };
  }

  async function playCard(card: Card) {
    if (starting || !card.episodeId) return;
    starting = true;
    const before = feed;
    try {
      await play(filmKey({ seriesId: card.id, id: card.episodeId }));
    } catch (issue) {
      if (!selected && !showAccount && before.tab === tab && before.user === feed.user) selected = { card, issue };
    } finally {
      starting = false;
    }
  }

  function apply(next: CatalogFilter) {
    filter = next;
    if (layout === 'showcase') layout = 'grid';
  }

  function setLayout(view: string) {
    if (view === 'showcase') filter = {};
    layout = view;
  }

  function byGenre(id: number) {
    selected = undefined;
    initial = 'catalog';
    apply({ genres: [id] });
  }

  function nextPage() {
    if (!busy && !error && more) void load(feed, offset);
  }

  const statuses = ['watching', 'planned', 'completed', 'on_hold', 'dropped', 'rewatching'];
</script>

{#snippet results(entries: Card[], scope: string)}
  {#each entries as card (card.episodeId ?? card.id)}
    {@const props = {
      id: scope + '/' + (card.episodeId ?? card.id), title: card.title, subtitle: card.subtitle, image: card.image,
      text: display === 'rows' ? card.text : undefined, prefetch: card.prefetch, badge: card.badge,
      corner: card.rating, cornertone: Number(card.rating) >= 8 ? 'ok' as const : 'normal' as const,
      watched: card.completed,
    }}
    {#if card.episodeId && account.user?.isPremium && display !== 'rows'}
      <fp-card {...props} onpress={() => open(card)} onplay={() => playCard(card)} />
    {:else}
      <fp-card {...props} onpress={() => open(card)} />
    {/if}
  {/each}
{/snippet}

{#if selected}
  {#key selected}
    <Detail card={selected.card} cached={selected.series} suggested={selected.suggested} issue={selected.issue}
      onback={() => selected = undefined} ongenre={globalSearch ? undefined : byGenre} />
  {/key}
{:else if showAccount}
  <fp-detail title={t('account')} back={t('back')} onback={() => showAccount = false}>
    <Settings wide />
  </fp-detail>
{:else}
  <fp-stack gap="m">
    {#if !globalSearch}
      <fp-row justify="between">
        <fp-tabs label={t('section.films')} value={tab}
          choices={['catalog', 'airing', 'next', 'unwatched', 'list'].map(value => ({ value, label: t(value) }))}
          onchange={e => initial = e.value} />
        <fp-button icon="people" kind="quiet" busy={account.busy} onpress={() => showAccount = true}>
          {account.user?.name || t('login')}
        </fp-button>
      </fp-row>
      {#if !personal}
        <CatalogTools {filter} airing={tab === 'airing'} layout={display} {apply} {setLayout} />
      {:else if account.user}
        <fp-row justify="between">
          {#if tab === 'list'}
            <fp-select label={t('status')} hidelabel value={status}
              choices={[{ value: '', label: t('allStatuses') }, ...statuses.map(value => ({ value, label: t('status.' + value) }))]}
              onchange={e => status = e.value} />
          {:else}
            <fp-text tone="muted" size="s" grow>{tab === 'unwatched' ? t('unwatchedHint') : t('nextHint')}</fp-text>
          {/if}
          <fp-button icon="refresh" kind="quiet" disabled={busy} onpress={() => account.listVersion++}>{t('refresh')}</fp-button>
        </fp-row>
      {/if}
    {/if}

    {#if personal && !account.user}
      {#if account.busy}
        <fp-spinner label={t('checking')} />
      {:else}
        <Settings />
      {/if}
    {:else if globalSearch && !feed.filter.query}
      <fp-message title={t('searchHint')} icon="search" />
    {:else if showcase}
      {#each rows as row (row.title)}
        {#await row.data}
          <fp-spinner label={t(row.title)} />
        {:then entries}
          {#if entries.length}
            <fp-shelf title={t(row.title)} more={row.filter ? t('showAll') : undefined}
              onmore={() => { if (row.filter) apply(row.filter); }}>
              {@render results(entries, row.title)}
            </fp-shelf>
          {/if}
        {:catch e}
          <fp-message kind="error" title={t(row.title)} text={t(errorKey(e))} icon="warn">
            <fp-button icon="refresh" onpress={() => rows = rows.map(r => r === row ? { ...r, data: r.load() } : r)}>
              {t('retry')}
            </fp-button>
          </fp-message>
        {/await}
      {/each}
    {:else}
      {#if tab === 'unwatched'}
        {#each groups as group (group.series.id)}
          {@const series = group.series}
          {@const name = title(series, app.locale)}
          {@const image = mediaUrl(series.posterUrlSmall) ?? mediaUrl(series.posterUrl)}
          {@const limit = shown[series.id] ?? episodeStep}
          {@const last = group.episodes.at(-1)?.firstUploadedDateTime?.slice(0, 10)}
          <fp-divider />
          <fp-row align="start">
            {#if image}<fp-image src={image} alt={name.slice(0, 200)} shape="poster" size="s" />{/if}
            <fp-stack grow gap="s">
              <fp-heading level={3}>{name}</fp-heading>
              <fp-text tone="muted" size="s">
                {[group.status && t('status.' + group.status), t('unwatchedCount', { count: group.episodes.length }),
                  last && t('lastEpisode', { date: last })].filter(Boolean).join(' · ')}
              </fp-text>
              <fp-row gap="s">
                {#each group.episodes.slice(0, limit) as episode (episode.id)}
                  <fp-button onpress={() => open({
                    id: series.id, title: name, image, subtitle: episodeName(episode), episodeId: episode.id,
                  }, series)}>{episodeName(episode)}</fp-button>
                {/each}
                {#if limit < group.episodes.length}
                  <fp-button kind="quiet" icon="plus" onpress={() => shown[series.id] = limit + episodeStep}>
                    {t('moreEpisodes')}
                  </fp-button>
                {/if}
              </fp-row>
            </fp-stack>
          </fp-row>
        {/each}
        {#if busy}
          <fp-spinner label={t('loading')} />
        {:else if !error && more}
          <fp-button icon="plus" onpress={() => load(feed, offset)}>{t('moreTitles')}</fp-button>
        {:else if !error && !groups.length}
          <fp-message title={t('caughtUp')} icon="check" text={t('unwatchedHint')} />
        {/if}
      {:else if cards.length || busy || more}
        {#if display === 'rows'}
          <fp-list label={t(tab)} size="l" shape="poster" {busy} page={pageKey} onend={nextPage}>
            {@render results(cards, tab)}
          </fp-list>
        {:else}
          <fp-grid label={globalSearch ? t('search') : t(tab)} {busy} page={pageKey} onend={nextPage}>
            {@render results(cards, tab)}
          </fp-grid>
        {/if}
      {:else if !error && !more}
        <fp-message title={t(personal ? 'emptyList' : 'noResults')} icon={personal ? 'list' : 'search'}
          text={t(personal ? 'emptyHint' : 'trySearch')}>
          {#if personal}
            <fp-button icon="grid" onpress={() => initial = 'catalog'}>{t('catalog')}</fp-button>
          {/if}
        </fp-message>
      {/if}
      {#if tab !== 'unwatched' && !busy && !error && more}
        <fp-button icon="plus" onpress={nextPage}>{t('moreTitles')}</fp-button>
      {/if}
      {#if error}
        <fp-message kind="error" title={t(error)} icon="warn">
          <fp-button icon="refresh" onpress={() => load(feed, offset)}>{t('retry')}</fp-button>
        </fp-message>
      {/if}
    {/if}
  </fp-stack>
{/if}
