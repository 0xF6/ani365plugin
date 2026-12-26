import { expect } from 'bun:test';
import { scenario, type Run } from './fixture';

const film = { key: '25:2', source: '7' };
const event = { ...film, session: 1 };
const start = async (run: Run, duration = 1440) => {
  expect(await run.open(film)).toMatchObject({ variant: '21' });
  await run.playback({ ...event, type: 'started', duration });
};

scenario('a new title goes into Watching at actual start with zero progress, including from history',
  {}, async (run, { state, sent }) => {
    state.entry = null;
    const list = await run.mount();
    await list.choose('tabs', 'list');
    await run.until(() => list.find('message', run.strings.emptyList));
    await run.open({ ...film, prepare: true });
    await run.open(film);
    expect(sent('POST')).toEqual([]);

    await run.playback({ ...event, type: 'started' });
    await run.playback({ ...event, type: 'started' });
    await run.playback({ ...event, type: 'stopped', duration: 1440, position: 45 });
    expect(sent('POST')).toEqual(['POST me/anime-list']);
    expect(state.bodies).toEqual([{ seriesId: 25, status: 'watching', episodes: 0 }]);
    const card = await run.until(() => list.find('card'));
    expect(card.props.subtitle).toContain(run.strings['status.watching']);
    expect(card.props.subtitle).toContain(run.strings.watched.replace('{count}', '0'));
  });

scenario('starting a title already in a personal list leaves its status, rating and progress intact',
  {}, async (run, { state, sent }) => {
    for (const [i, status] of ['planned', 'on_hold', 'completed', 'dropped', 'watching'].entries()) {
      const session = i + 1;
      const before = { episodes: i, score: 9, status };
      state.entry = { ...before };
      await run.open(film);
      await run.playback({ ...film, session, type: 'started' });
      await run.playback({ ...film, session, type: 'stopped', position: 60 });
      expect(state.entry).toEqual(before);
    }
    expect(sent('POST')).toEqual([]);
    expect(sent('PATCH')).toEqual([]);
  });

scenario('a concurrent list addition wins and an unavailable list is never treated as empty',
  {}, async (run, { state, sent }) => {
    state.entry = null;
    state.failEntry = true;
    await start(run);
    expect(sent('POST')).toEqual([]);
    expect(sent('PATCH')).toEqual([]);
    state.failEntry = false;
    state.conflictOnAdd = true;
    await run.open(film);
    await run.playback({ ...film, type: 'started', session: 2 });
    expect(sent('POST')).toEqual(['POST me/anime-list']);
    expect(sent('PATCH')).toEqual([]);
    expect(state.entry).toEqual({ episodes: 1, score: 9, status: 'on_hold' });
  });

scenario('failed opens, unrelated sessions and trailers never enter the list',
  {}, async (run, { state, sent, series }) => {
    state.entry = null;
    state.denied = true;
    expect(await run.open(film)).toMatchObject({ refused: 'no-access' });
    await run.playback({ ...event, type: 'started' });
    state.denied = false;
    await run.open(film);
    await run.playback({ ...event, type: 'started', source: '8' });
    await run.playback({ ...event, type: 'started', key: '25:1' });
    await run.playback({ ...event, type: 'stopped', position: 1440, duration: 1440 });
    series.episodes[1].episodeType = 'preview';
    await run.open(film);
    for (const type of ['started', 'progress', 'ended'] as const) {
      await run.playback({ ...film, session: 2, type, duration: 120, position: 115 });
    }
    expect(sent('me/anime-list')).toEqual([]);
    expect(sent('/watched')).toEqual([]);
    expect(state.entry).toBeNull();
  });

scenario('marking starts exactly at 90 percent and leaves playback and the settings switcher active',
  {}, async (run, { sent }) => {
    await start(run);
    const panel = await run.mount({ kind: 'settings' });
    for (const position of [0, 100, 1295.99]) {
      await run.playback({ ...event, type: 'progress', position, duration: 1440 });
    }
    expect(sent('/watched')).toEqual([]);
    await run.playback({ ...event, type: 'progress', position: 1296, duration: 1440 });
    expect(sent('/watched')).toEqual(['POST translations/21/watched']);
    expect(panel.find('heading', run.strings.nowPlaying)).toBeTruthy();
    expect(sent('PATCH')).toHaveLength(0);
    for (const type of ['paused', 'resumed', 'progress', 'ended', 'stopped'] as const) {
      await run.playback({ ...event, type, position: 1410, duration: 1440 });
    }
    expect(sent('/watched')).toHaveLength(1);
  });

scenario('closing on the credits catches the gap between progress events, including when duration drops to zero',
  {}, async (run, { sent }) => {
    await start(run, 1200);
    await run.playback({ ...event, type: 'progress', position: 1078, duration: 1200 });
    expect(sent('/watched')).toEqual([]);
    await run.playback({ ...event, type: 'stopped', position: 1082, duration: 0 });
    expect(sent('/watched')).toEqual(['POST translations/21/watched']);
  });

scenario('a short episode uses a relative threshold and falls back to the translation duration',
  {}, async (run, { sent, state }) => {
    state.trackDuration = 120;
    await start(run, 0);
    await run.playback({ ...event, type: 'paused', position: 107, duration: 0 });
    expect(sent('/watched')).toEqual([]);
    await run.playback({ ...event, type: 'paused', position: 108, duration: 0 });
    expect(sent('/watched')).toHaveLength(1);
  });

scenario('unknown duration waits for the real end and early stopping never counts',
  {}, async (run, { state, sent }) => {
    state.trackDuration = 0;
    await start(run, 0);
    await run.playback({ ...event, type: 'progress', position: 4500, duration: 0 });
    await run.playback({ ...event, type: 'stopped', position: 4501, duration: 0 });
    expect(sent('/watched')).toHaveLength(0);
    await run.open(film);
    await run.playback({ ...film, session: 2, type: 'started', duration: 0 });
    await run.playback({ ...film, session: 2, type: 'ended', duration: 0 });
    expect(sent('/watched')).toHaveLength(1);
  });

scenario('a dub switch keeps the initial list check and successful mark for the same episode',
  {}, async (run, { state, sent }) => {
    state.entry = null;
    await start(run);
    await run.playback({ ...event, type: 'progress', duration: 1440, position: 1300 });
    await run.open({ ...film, variant: '22' });
    await run.playback({ ...event, type: 'stopped', replacedBy: 2, position: 1301 });
    await run.playback({ ...film, type: 'started', session: 2, replaces: 1, position: 1301 });
    await run.playback({ ...film, type: 'ended', session: 2 });
    expect(sent('me/anime-list/25')).toHaveLength(1);
    expect(sent('POST')).toEqual(['POST me/anime-list', 'POST translations/21/watched']);
  });

scenario('a replacement stop cannot mark an episode on behalf of the old dub', {}, async (run, { sent }) => {
  await start(run);
  await run.open({ ...film, variant: '22' });
  await run.playback({ ...event, type: 'stopped', replacedBy: 2, position: 1320, duration: 1440 });
  expect(sent('/watched')).toEqual([]);
  await run.playback({ ...film, type: 'started', session: 2, replaces: 1 });
  await run.playback({ ...film, type: 'progress', session: 2, position: 1323, duration: 1440 });
  expect(sent('/watched')).toEqual(['POST translations/22/watched']);
});

scenario('marking and adding are independent, per account, and a switch change applies immediately',
  { storage: { 'syncWatched.7': false } }, async (run, { state, sent }) => {
    state.entry = null;
    await start(run);
    await run.playback({ ...event, type: 'progress', position: 1400 });
    await run.playback({ ...event, type: 'ended' });
    expect(sent('POST')).toEqual(['POST me/anime-list']);
    const panel = await run.mount({ kind: 'settings' });
    const s = run.strings;
    await run.until(() => panel.find('switch', s.autoAdd).props.checked);
    await panel.toggle('switch', false, s.autoAdd);
    await run.until(() => run.storage['autoAdd.7'] === false);
    await panel.toggle('switch', true, s.syncWatched);
    await run.until(() => run.storage['syncWatched.7'] === true);
    state.entry = null;
    await run.open(film);
    await run.playback({ ...film, session: 2, type: 'started' });
    expect(state.entry).toBeNull();
    await run.playback({ ...film, session: 2, type: 'progress', position: 144, duration: 160 });
    expect(sent('POST')).toEqual(['POST me/anime-list', 'POST translations/21/watched']);
  });

scenario('without permission no list lookup or automatic write is attempted',
  { withhold: ['playback'] }, async (run, { state, sent }) => {
    state.entry = null;
    await start(run);
    await run.playback({ ...event, type: 'progress', position: 1400, duration: 1440 });
    await run.playback({ ...event, type: 'ended' });
    expect(sent('me/anime-list')).toEqual([]);
    expect(sent('POST')).toEqual([]);
  });

scenario('transient mark errors retry at exit without submitting on every progress tick',
  {}, async (run, { state, sent }) => {
    await start(run);
    state.failWatched = true;
    for (const position of [1300, 1320, 1340]) {
      await run.playback({ ...event, type: 'progress', position, duration: 1440 });
    }
    expect(sent('/watched')).toHaveLength(1);
    state.failWatched = false;
    await run.playback({ ...event, type: 'stopped', position: 1341 });
    expect(sent('/watched')).toHaveLength(2);
    expect(state.entry?.episodes).toBe(2);
  });

scenario('an in-flight progress update, another tick and end share one write',
  {}, async (run, { state, sent }) => {
    await start(run);
    const hold = Promise.withResolvers<void>();
    state.hold = hold.promise;
    const progress = run.playback({ ...event, type: 'progress', position: 1300 });
    await run.until(() => sent('/watched').length === 1);
    const paused = run.playback({ ...event, type: 'paused', position: 1301 });
    const end = run.playback({ ...event, type: 'ended' });
    hold.resolve();
    await Promise.all([progress, paused, end]);
    expect(sent('/watched')).toEqual(['POST translations/21/watched']);
  });

scenario('signing out during a list lookup prevents a late addition under another account',
  {}, async (run, { state, sent }) => {
    state.entry = null;
    const panel = await run.mount({ kind: 'settings' });
    await run.open(film);
    const hold = Promise.withResolvers<void>();
    state.hold = hold.promise;
    const started = run.playback({ ...event, type: 'started' });
    await run.until(() => sent('me/anime-list/25').length === 1);
    await panel.press('button', run.strings.logout);
    await run.until(() => panel.find('form'));
    hold.resolve();
    await started;
    await run.playback({ ...event, type: 'progress', duration: 1440, position: 1400 });
    expect(sent('POST')).toEqual([]);
    expect(state.entry).toBeNull();
  });
