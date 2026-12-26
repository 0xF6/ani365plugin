<script lang="ts">
  import { app, t, type ViewProps } from '@frameplayer/plugin';
  import { account, refresh, signIn, signOut } from './account.svelte';
  import { pastedToken, site, tokenPage } from './api';
  import { dayName } from './media';
  import { clearPlayback, nowPlaying } from './playback';
  import { changeOption, listOption, options } from './options.svelte';
  import NowPlaying from './NowPlaying.svelte';

  let { kind, wide = false }: Partial<ViewProps> & { wide?: boolean } = $props();
  const hears = app.allowed('playback');
  const canBrowse = app.allowed('browser');
  // Versions before beta.113 leave the new copy control blank.
  const beta = /^2\.0\.0-beta\.(\d+)/.exec(app.version);
  const canCopy = !beta || Number(beta[1]) >= 113;
  const listControls = [
    { option: 'syncWatched', hint: 'syncHint' },
    { option: 'autoAdd', hint: 'addHint' },
  ] as const;
  let method = $state('email');
  let error = $state('');
  let attempt = $state(0);
  let browserLink = $state('');
  let list = $state<{ syncWatched: boolean; autoAdd: boolean }>();
  let opening = $state(false);
  let syncError = $state(false);

  $effect(() => {
    options.revision;
    const id = account.user?.id;
    if (!id || !hears) return;
    let active = true;
    list = undefined;
    syncError = false;
    Promise.all([listOption(id, 'syncWatched'), listOption(id, 'autoAdd')])
      .then(([syncWatched, autoAdd]) => {
        if (active) list = { syncWatched, autoAdd };
      }).catch(() => { if (active) syncError = true; });
    return () => { active = false; };
  });

  async function external(url: string) {
    if (opening || !canBrowse) return;
    opening = true;
    browserLink = '';
    try {
      await app.openExternal(url);
    } catch {
      browserLink = url;
    } finally {
      opening = false;
    }
  }

  async function submit(values: Record<string, string | boolean>) {
    if (account.busy) return;
    const raw = String(values.token || '').trim();
    const token = pastedToken(raw);
    const email = String(values.email || '').trim();
    const password = String(values.password || '');
    if (method === 'token' ? !token : !email || !password) {
      error = method === 'token' && raw ? 'error.paste' : 'error.required';
      return;
    }
    error = '';
    browserLink = '';
    await signIn(method === 'token' ? { token } : { email, password });
    attempt++;
  }
</script>

{#snippet link(url: string, label: string)}
  {#if canBrowse}
    <fp-button icon="external" disabled={opening} onpress={() => external(url)}>{label}</fp-button>
  {/if}
  {#if !canBrowse || browserLink === url}
    {#if browserLink === url}<fp-text size="s" tone="muted">{t('browserFailed')}</fp-text>{/if}
    {#if canCopy}
      <fp-copy value={url} {label} />
    {:else if url.length <= 64}
      <fp-code value={url} {label} />
    {:else}
      <fp-input {label} kind="url" value={url} hint={t('copyAddress')} />
    {/if}
  {/if}
{/snippet}

<fp-stack narrow={!wide} gap="m">
  {#if account.user}
    {@const user = account.user}
    {#if kind === 'settings' && user.isPremium && $nowPlaying?.source === String(user.id)}
      <NowPlaying item={$nowPlaying} />
    {/if}
    <fp-heading level={2}>{user.name || t('account')}</fp-heading>
    {#if user.isPremium}
      <fp-text tone="ok" strong>{t('active')}</fp-text>
      {#if user.premiumUntil}
        <fp-text tone="muted">{t('until', { date: dayName(user.premiumUntil, app.locale) })}</fp-text>
      {/if}
    {:else}
      <fp-text tone="warn" strong>{t('error.premium')}</fp-text>
      {@render link(site + '/support', t('subscription'))}
    {/if}
    <fp-row>
      <fp-button icon="refresh" busy={account.busy} onpress={refresh}>{t('check')}</fp-button>
      <fp-button kind="quiet" disabled={account.busy} onpress={() => { browserLink = ''; clearPlayback(); void signOut(); }}>
        {t('logout')}
      </fp-button>
    </fp-row>
    {#if account.error}<fp-text tone="error">{t(account.error)}</fp-text>{/if}
    <fp-divider />
    {#each listControls as { option, hint }}
      <fp-switch label={t(option)} hint={t(hears ? hint : 'mark.denied')}
        checked={hears && !!list?.[option]} disabled={!hears || !list || options.saving}
        onchange={e => changeOption(e.checked, { user: user.id, option })} />
    {/each}
    <fp-switch label={t('openings')} hint={t('openings.hint')} checked={options.openings}
      disabled={options.saving} onchange={e => changeOption(e.checked)} />
    {#if syncError || options.error}<fp-text tone="error">{t('error.storage')}</fp-text>{/if}
  {:else if account.saved && account.error === 'error.network'}
    <fp-message title={t('account')} kind="error" icon="warn" text={t(account.error)}>
      <fp-row>
        <fp-button icon="refresh" busy={account.busy} onpress={refresh}>{t('retry')}</fp-button>
        <fp-button kind="quiet" disabled={account.busy} onpress={signOut}>{t('logout')}</fp-button>
      </fp-row>
    </fp-message>
  {:else}
    <fp-heading level={2}>{t('signIn')}</fp-heading>
    <fp-text tone="muted">{t('loginHint')}</fp-text>
    <fp-tabs label={t('method')} value={method}
      choices={[{ value: 'email', label: t('byEmail') }, { value: 'token', label: t('byToken') }]}
      onchange={e => { method = e.value; error = ''; browserLink = ''; }} />
    {#if method === 'token'}
      <fp-text size="s">{t('tokenHint')}</fp-text>
      {#if !canBrowse}<fp-text size="s" tone="muted">{t('browserHint')}</fp-text>{/if}
      {@render link(site + '/users/login', t('siteLogin'))}
      {@render link(tokenPage, t('getToken'))}
    {/if}
    {#key attempt}
      <fp-form label={t('signIn')} busy={account.busy}
        error={error || account.error ? t(error || account.error) : undefined}
        onsubmit={e => submit(e.values)}>
        {#if method === 'email'}
          <fp-input name="email" label={t('email')} maxlength={254} disabled={account.busy} />
          <fp-input name="password" kind="password" label={t('password')} disabled={account.busy} />
        {:else}
          <fp-input name="token" label={t('tokenLabel')} kind="password" maxlength={4096} disabled={account.busy} />
        {/if}
        <fp-button submit kind="primary" icon="people" busy={account.busy}>{t('login')}</fp-button>
      </fp-form>
    {/key}
    {#if account.saved || account.error === 'error.keychain'}
      <fp-row>
        <fp-button icon="refresh" disabled={account.busy} onpress={refresh}>{t('retry')}</fp-button>
        {#if account.saved}
          <fp-button kind="quiet" disabled={account.busy} onpress={signOut}>{t('logout')}</fp-button>
        {/if}
      </fp-row>
    {/if}
  {/if}
</fp-stack>
