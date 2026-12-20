<script lang="ts">
  import { t } from '@frameplayer/plugin';
  import type { CatalogFilter } from './api';
  import { genreIds } from './library';

  let { filter, airing, layout, apply, setLayout }: {
    filter: CatalogFilter;
    airing: boolean;
    layout: string;
    apply: (next: CatalogFilter) => void;
    setLayout: (view: string) => void;
  } = $props();

  const types = ['tv', 'movie', 'ova', 'ona', 'special', 'tv_special', 'music'];
  const seasons = ['Зима', 'Весна', 'Лето', 'Осень'];
  const currentYear = new Date().getFullYear();
  const years = Array.from({ length: currentYear + 2 - 1917 }, (_, i) => String(currentYear + 1 - i));

  let draft = $derived(filter.query ?? '');
  let genres = $derived(filter.genres ?? []);
  let options = $derived(genreIds.map(id => ({ value: String(id), label: t('genre.' + id) }))
    .sort((a, b) => a.label.localeCompare(b.label)));
  let summary = $derived([
    ...genres.map(id => t('genre.' + id)),
    filter.season && t('season.' + seasons.indexOf(filter.season)),
    filter.year,
    !airing && filter.airing && t('release.' + filter.airing),
  ].filter(Boolean).join(' · '));
  let expanded = $state(false);

  function change(patch: CatalogFilter) {
    apply({ ...filter, query: draft.trim(), ...patch });
  }

  function search(text: string) {
    draft = text.trim();
    change({ query: draft });
  }
</script>

<fp-row align="end" gap="s">
  <fp-stack grow>
    <fp-input kind="search" label={t('search')} hidelabel placeholder={t('searchHint')}
      value={draft} maxlength={180} oninput={e => draft = e.value} onsubmit={e => search(e.value)} />
  </fp-stack>
  <fp-select label={t('type')} hidelabel value={filter.type ?? ''}
    choices={[{ value: '', label: t('allTypes') }, ...types.map(value => ({ value, label: t('type.' + value) }))]}
    onchange={e => change({ type: e.value })} />
  <fp-button icon="search" onpress={() => search(draft)}>{t('search')}</fp-button>
  <fp-button icon="gear" onpress={() => expanded = !expanded}>{t(expanded ? 'hideFilters' : 'filters')}</fp-button>
  {#if filter.query || filter.type || summary || draft}
    <fp-button kind="quiet" icon="cross" onpress={() => { draft = ''; apply({}); }}>{t('clear')}</fp-button>
  {/if}
</fp-row>
{#if expanded}
  <fp-row align="end">
    <fp-select label={t('genre')} value={String(genres[0] ?? '')}
      choices={[{ value: '', label: t('allGenres') }, ...options]}
      onchange={e => change({ genres: e.value ? [Number(e.value)] : [] })} />
    {#if genres.length}
      <fp-select label={t('alsoGenre')} value={String(genres[1] ?? '')}
        choices={[{ value: '', label: t('anyGenre') }, ...options.filter(o => Number(o.value) !== genres[0])]}
        onchange={e => change({ genres: e.value ? [genres[0], Number(e.value)] : [genres[0]] })} />
    {/if}
    <fp-select label={t('year')} value={filter.year ?? ''}
      choices={[{ value: '', label: t('allYears') }, ...years.map(value => ({ value, label: value }))]}
      onchange={e => change({ year: e.value, season: e.value ? filter.season : '' })} />
    <fp-select label={t('season')} value={filter.season ?? ''}
      choices={[{ value: '', label: t('allSeasons') }, ...seasons.map((value, i) => ({ value, label: t('season.' + i) }))]}
      onchange={e => change({ year: filter.year || (e.value ? String(currentYear) : ''), season: e.value })} />
    {#if !airing}
      <fp-select label={t('release')} value={filter.airing ?? ''}
        choices={[{ value: '', label: t('anyRelease') }, { value: '1', label: t('release.1') }, { value: '0', label: t('release.0') }]}
        onchange={e => change({ airing: e.value === '1' ? '1' : e.value === '0' ? '0' : '' })} />
    {/if}
  </fp-row>
{:else if summary}
  <fp-text tone="muted" size="s">{summary}</fp-text>
{/if}
<fp-row justify="between">
  <fp-tabs label={t('layout')} value={layout}
    choices={(airing ? ['grid', 'rows'] : ['showcase', 'grid', 'rows']).map(value => ({ value, label: t('layout.' + value) }))}
    onchange={e => { if (e.value === 'showcase') { expanded = false; draft = ''; } setLayout(e.value); }} />
</fp-row>
