<script lang="ts">
  import { t } from '@frameplayer/plugin';
  import { account, authenticated } from './account.svelte';
  import { api, errorKey, type Episode, type ListEntry, type SeriesDetail, type Translation } from './api';
  import { countsForProgress } from './media';

  let { series, entry, episode, track, disabled, update, reload, pin }: {
    series: SeriesDetail;
    entry: ListEntry | null | undefined;
    episode?: Episode;
    track?: Translation;
    disabled: boolean;
    update: (entry: ListEntry | null) => void;
    reload: () => void;
    pin: (id: number) => void;
  } = $props();

  const statuses = ['planned', 'watching', 'completed', 'on_hold', 'dropped'];
  let limit = $derived(series.numberOfEpisodes > 0 ? series.numberOfEpisodes : 9999);
  let editing = $state(false);
  let status = $state('');
  let progress = $state('');
  let score = $state(0);
  let busy = $state(false);
  let blocked = $derived(disabled || busy || account.busy);
  let error = $state('');
  let saved = $state(false);
  let valid = $derived(/^\d+$/.test(progress) && Number(progress) <= limit);
  let changed = $derived(!entry || status !== entry.status || Number(progress) !== entry.episodes || score !== entry.score);
  let seen = $derived(!!entry && !!episode && (entry.status === 'completed' || episode.episodeInt <= entry.episodes));
  type Operation = 'mark' | 'undo' | 'delete' | 'edit';
  let confirmation = $state.raw<{ action: Operation; entry: ListEntry; episode?: number; to: number }>();

  function populate(data: ListEntry | null) {
    status = data?.status ?? 'planned';
    progress = String(data?.episodes ?? 0);
    score = data?.score ?? 0;
    confirmation = undefined;
    error = '';
    saved = false;
  }

  // A confirmation must never apply to a different episode or newer progress.
  $effect(() => {
    if (confirmation && (confirmation.episode !== episode?.id || confirmation.entry !== entry)) confirmation = undefined;
  });

  async function save(action: Operation, confirmed = false) {
    if (blocked || entry === undefined) return;
    if (action === 'edit' && (!valid || !changed)) return;
    if ((action === 'undo' || action === 'mark') && (!episode || !track || track.episodeId !== episode.id)) return;
    const before = entry;
    const to = action === 'undo' ? episode!.episodeInt - 1 : Number(progress);
    if (!confirmed && before && (action === 'delete' || action === 'undo' || action === 'edit' && to < before.episodes)) {
      confirmation = { action, entry: before, episode: episode?.id, to };
      return;
    }
    if (confirmed && (!confirmation || confirmation.entry !== entry || confirmation.episode !== episode?.id ||
        confirmation.action !== action || confirmation.to !== to)) return;
    confirmation = undefined;
    const data: Partial<Pick<ListEntry, 'status' | 'episodes' | 'score'>> = {};
    if (action === 'undo') {
      data.episodes = to;
      if (before?.status === 'completed') data.status = 'watching';
    } else if (action === 'edit') {
      if (status !== before?.status && statuses.includes(status)) data.status = status;
      if (to !== before?.episodes) data.episodes = to;
      if (score !== before?.score) data.score = score;
    }
    busy = true;
    saved = false;
    error = '';
    const translationId = track?.id;
    const currentEpisode = episode?.id;
    try {
      const result = await authenticated(async token => {
        if (action === 'delete') {
          await api.removeEntry(token, series.id);
          return null;
        }
        if (action === 'mark') return api.markWatched(token, translationId!);
        return api.saveEntry(token, series.id, !!before, data);
      });
      if ((action === 'mark' || action === 'undo') && currentEpisode) pin(currentEpisode);
      populate(result);
      if (!result) editing = false;
      update(result);
      saved = true;
    } catch (e) {
      error = errorKey(e);
    } finally {
      busy = false;
    }
  }
</script>

<fp-divider />
{#if entry === undefined}
  <fp-row>
    <fp-button icon="refresh" disabled={blocked} onpress={reload}>{t('refreshList')}</fp-button>
  </fp-row>
{:else}
  {#if !editing && !confirmation}
    <fp-row gap="s">
      <fp-button icon="list" disabled={blocked} onpress={() => { populate(entry ?? null); editing = true; }}>
        {t('editList')}
      </fp-button>
      {#if episode && track && countsForProgress(episode) && episode.episodeType === series.type && account.user?.isPremium}
        <fp-button icon="check" kind={seen ? 'quiet' : 'normal'} {busy} disabled={blocked}
          onpress={() => save(seen ? 'undo' : 'mark')}>{t(seen ? 'unmarkEpisode' : 'markEpisode')}</fp-button>
      {/if}
    </fp-row>
    {#if entry}
      <fp-text size="s" tone="muted">{[t('status.' + entry.status), t('watched', { count: entry.episodes }),
        entry.score && entry.score + '/10'].filter(Boolean).join(' · ')}</fp-text>
    {/if}
  {:else if confirmation}
    <fp-text tone="warn">{confirmation.action === 'delete' ? t('deleteConfirm')
      : t('reduceConfirm', { from: confirmation.entry.episodes, to: confirmation.to })}</fp-text>
    <fp-row>
      <fp-button kind="danger" disabled={blocked} onpress={() => { if (confirmation) void save(confirmation.action, true); }}>
        {t(confirmation.action === 'delete' ? 'confirmDelete' : 'confirmReduce')}
      </fp-button>
      <fp-button disabled={blocked} onpress={() => confirmation = undefined}>{t('cancel')}</fp-button>
    </fp-row>
  {:else}
    <fp-heading level={3}>{t(entry ? 'list' : 'addList')}</fp-heading>
    <fp-row align="end">
      <fp-select label={t('status')} value={status} disabled={blocked}
        choices={(entry?.status === 'rewatching' ? ['rewatching', ...statuses] : statuses)
          .map(value => ({ value, label: t('status.' + value) }))}
        onchange={e => status = e.value} />
      <fp-input label={t('progress')} value={progress} disabled={blocked} maxlength={Math.max(4, String(limit).length)}
        error={valid ? undefined : t('progressLimit', { count: limit })} oninput={e => progress = e.value} />
      <fp-select label={t('score')} value={String(score)} disabled={blocked}
        choices={Array.from({ length: 11 }, (_, i) => ({ value: String(i), label: i ? String(i) : t('noScore') }))}
        onchange={e => score = Number(e.value)} />
    </fp-row>
    <fp-row>
      <fp-button icon="check" {busy} disabled={!valid || !changed || blocked} onpress={() => save('edit')}>{t('save')}</fp-button>
      <fp-button kind="quiet" disabled={blocked} onpress={() => { editing = false; error = ''; }}>{t('collapse')}</fp-button>
      {#if entry}
        <fp-button kind="quiet" icon="trash" disabled={blocked} onpress={() => save('delete')}>{t('deleteEntry')}</fp-button>
      {/if}
    </fp-row>
  {/if}
  {#if saved && (!editing || !changed)}<fp-text tone="ok">{t('listSaved')}</fp-text>{/if}
  {#if error}
    <fp-text tone="error">{t(error)}</fp-text>
    {#if error === 'error.conflict' || error === 'error.notFound'}
      <fp-button icon="refresh" disabled={blocked} onpress={() => { editing = false; error = ''; reload(); }}>{t('refresh')}</fp-button>
    {/if}
  {/if}
{/if}
