<script lang="ts">
  import { t } from '@frameplayer/plugin';

  let { label, choices, value, disabled, choose }: {
    label: string;
    choices: { value: string; label: string }[];
    value: string;
    disabled: boolean;
    choose: (value: string) => void;
  } = $props();

  // Keep the entire list searchable unless the SDK's single-prop limits require ranges.
  let size = $derived(choices.length <= 5000 && JSON.stringify(choices).length <= 524288
    ? Math.max(1, choices.length) : 500);
  let index = $derived(Math.max(0, choices.findIndex(c => c.value === value)));
  let start = $derived(Math.floor(index / size) * size);
  let ranges = $derived(Array.from({ length: Math.ceil(choices.length / size) }, (_, i) => ({
    value: String(i * size), label: `${i * size + 1} – ${Math.min((i + 1) * size, choices.length)}`,
  })));
</script>

{#if ranges.length > 1}
  <fp-select label={t('range')} {disabled} value={String(start)} choices={ranges}
    onchange={e => choose(choices[Number(e.value)].value)} />
{/if}
<fp-stack grow>
  <fp-select {label} {disabled} {value} choices={choices.slice(start, start + size)} onchange={e => choose(e.value)} />
</fp-stack>
