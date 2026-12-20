<script lang="ts">
  import { app, t } from '@frameplayer/plugin';
  import { errorKey } from './api';
  import { author, episodeName, title } from './media';
  import { play, type Opening } from './playback';
  import TranslationPicker from './TranslationPicker.svelte';

  let { item }: { item: Opening } = $props();
  let busy = $state(false);
  let error = $state('');
  let edit = $state.raw<Opening['pick']>();
  let pick = $derived(item.pick);
  // Progress notifications must not reset a studio the viewer is still choosing.
  let selection = $derived(edit?.tracks === pick.tracks ? edit : pick);
  let changed = $derived(selection.track.id !== pick.track.id || selection.quality !== pick.quality);

  async function apply() {
    if (busy || !changed) return;
    busy = true;
    error = '';
    try {
      await play(selection, item);
      edit = undefined;
    } catch (e) {
      error = errorKey(e);
    } finally {
      busy = false;
    }
  }

  function time(seconds: number) {
    return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
  }
</script>

<fp-stack gap="s">
  <fp-heading level={3}>{item.started ? t('nowPlaying') : t('lastOpened')}</fp-heading>
  <fp-text strong>{title(pick.series, app.locale)} · {episodeName(pick.episode)}</fp-text>
  <fp-text tone="muted" size="s">{[author(pick.track), item.position !== undefined && time(item.position)].filter(Boolean).join(' · ')}</fp-text>
  <TranslationPicker tracks={pick.tracks} selected={selection.track} quality={selection.quality} disabled={busy}
    choose={track => { error = ''; edit = { ...selection, track }; }}
    setQuality={quality => { error = ''; edit = { ...selection, quality }; }} />
  <fp-text size="s" tone="muted">{item.session === undefined ? t('switchNoPosition') : t('switchPosition')}</fp-text>
  <fp-row>
    <fp-button kind="primary" icon="play" {busy} disabled={!changed} onpress={apply}>{t('switchStream')}</fp-button>
  </fp-row>
  {#if error}<fp-text tone="error">{t(error)}</fp-text>{/if}
</fp-stack>
<fp-divider />
