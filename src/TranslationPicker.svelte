<script lang="ts">
  import { t } from '@frameplayer/plugin';
  import type { Translation } from './api';
  import { trackName, translationName } from './media';
  import Picker from './Picker.svelte';

  let { tracks, selected, quality, disabled, choose, setQuality }: {
    tracks: Translation[];
    selected?: Translation;
    quality: number;
    disabled: boolean;
    choose: (track: Translation) => void;
    setQuality: (height: number) => void;
  } = $props();

  let types = $derived([...new Set(tracks.map(tr => tr.type))]);
  let versions = $derived(tracks.filter(tr => tr.type === selected?.type));
  const blank = [{ value: '', label: '…' }];

</script>

<fp-row align="end">
  <fp-select label={t('translation')} {disabled} value={selected?.type ?? ''}
    choices={selected ? types.map(value => ({ value, label: translationName(value) })) : blank}
    onchange={e => choose(tracks.find(tr => tr.type === e.value)!)} />
  <Picker label={t('studio')} {disabled} value={selected ? String(selected.id) : ''}
    choices={selected ? versions.map(tr => ({ value: String(tr.id), label: trackName(tr) })) : blank}
    choose={v => choose(versions.find(tr => tr.id === Number(v))!)} />
  <fp-select label={t('quality')} {disabled} value={String(quality)}
    choices={[{ value: '0', label: t('best') }, ...[1080, 720, 480, 360].map(h => ({ value: String(h), label: h + 'p' }))]}
    onchange={e => setQuality(Number(e.value))} />
</fp-row>
