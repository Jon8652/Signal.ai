import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { defaultSettings, examples, localDay, visibleBriefHistory } from '../lib/domain.ts';
import { request, waitForIdle } from '../lib/http.ts';

// Exercise the headless entry and the foreground pipeline in the same JS runtime,
// as the Android worker does. Storage and network providers are deterministic.
const exportsFor = {
  './storage': ['loadSnapshot', 'loadNarrowerBriefs', 'saveSnapshot', 'savePerformanceQuotes', 'loadSettings', 'loadInstruments', 'readKeys', 'loadBackgroundStatus', 'saveBackgroundStatus'],
  './marketData': ['getQuotes'],
  './eventService': ['refreshIssuerEvents'],
  './news': ['getBrief'],
};
const hooks = registerHooks({ resolve(name, context, next) {
  if (context.parentURL?.endsWith('/signalRefresh.ts') && exportsFor[name]) {
    const source = exportsFor[name].map((key) => 'export const ' + key + '=(...args)=>globalThis.refreshFixture.' + key + '(...args)').join('\n');
    return { url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true };
  }
  if (context.parentURL?.includes('/lib/') && name.startsWith('.') && !name.endsWith('.ts')) return next(name + '.ts', context);
  return next(name, context);
} });
const { runBackgroundRefresh, refreshForeground, expediteForegroundRefresh, continueNews } = await import('../lib/signalRefresh.ts');
test.after(() => hooks.deregister());
const pause = () => {
  let resolve;
  return { promise: new Promise((r) => { resolve = r; }), resolve };
};
function fixture() {
  const settings = { ...defaultSettings, model: 'model', dailyRefresh: true };
  const item = { ...examples[0], watched: true };
  const input = { settings, items: [item], keys: { qwen: 'ai', alpha: 'quotes' } };
  const data = { snapshot: { quotes: {}, history: [] }, status: {}, reads: [], news: [] };
  const brief = () => ({ day: localDay(), newsMode: settings.newsMode, checked: Date.now(),
    coverage: { Market: 'No new verified headlines' }, stories: [], curated: false });
  globalThis.refreshFixture = {
    loadNarrowerBriefs: async () => [],
    savePerformanceQuotes: async () => {},
    loadSnapshot: async () => structuredClone(data.snapshot),
    saveSnapshot: async (s) => { data.snapshot = structuredClone(s); },
    loadSettings: async () => settings, loadInstruments: async () => input.items, readKeys: async () => input.keys,
    loadBackgroundStatus: async () => data.status, saveBackgroundStatus: async (s) => { data.status = s; },
    getQuotes: async (items, old, keys) => {
      data.reads.push(keys);
      return { ...old, META: { symbol: 'META', price: 100, at: Date.now(), checked: Date.now(), currency: 'USD', daily: false } };
    },
    refreshIssuerEvents: async () => {},
    getBrief: async (items, config, key) => { data.news.push(key); return brief(); },
  };
  return { input, data, brief, api: globalThis.refreshFixture };
}
const foreground = (input, manual = false, observer = {}) =>
  refreshForeground(input, manual, new AbortController().signal, observer);

// Android supplies idle callbacks. Hold individual frames until the simulated
// first paint or tab transition completes.
function idleFrames(t) {
  const frames = new Map();
  let id = 0;
  const request = globalThis.requestIdleCallback, cancel = globalThis.cancelIdleCallback;
  globalThis.requestIdleCallback = cb => { frames.set(++id, cb); return id; };
  globalThis.cancelIdleCallback = id => frames.delete(id);
  t.after(() => {
    if (request) globalThis.requestIdleCallback = request; else delete globalThis.requestIdleCallback;
    if (cancel) globalThis.cancelIdleCallback = cancel; else delete globalThis.cancelIdleCallback;
  });
  return { pending: () => frames.size, run() {
    const [id, cb] = frames.entries().next().value;
    frames.delete(id);
    cb();
  } };
}
async function until(check) {
  const end = Date.now() + 2000;
  while (!check()) {
    assert.ok(Date.now() < end, 'scheduled work should make progress');
    await new Promise(resolve => setTimeout(resolve, 1));
  }
}

test('an automatic open paints the snapshot and gives quotes, then news, then issuer discovery separate idle turns', async (t) => {
  const { input, api } = fixture();
  const frames = idleFrames(t), calls = [];
  for (const key of ['getQuotes', 'getBrief', 'refreshIssuerEvents']) {
    const original = api[key];
    api[key] = (...args) => { calls.push(key); return original(...args); };
  }
  const snapshots = [];
  const job = foreground(input, false, { onSnapshot: s => snapshots.push(s) });
  await until(frames.pending);
  assert.equal(snapshots.length, 1);
  assert.deepEqual(calls, []);
  frames.run();
  await until(frames.pending);
  assert.deepEqual(calls, ['getQuotes']);
  frames.run();
  await job;
  assert.deepEqual(calls, ['getQuotes', 'getBrief']);
  frames.run();
  await until(() => calls.length === 3);
  assert.deepEqual(calls, ['getQuotes', 'getBrief', 'refreshIssuerEvents']);
});

test('a pull while an open waits for idle immediately refreshes quotes and even a fresh brief in the same run', async (t) => {
  const { input, data } = fixture();
  await foreground(input, true);
  const frames = idleFrames(t);
  const controller = new AbortController();
  const job = refreshForeground(input, false, controller.signal, {});
  await until(frames.pending);
  assert.equal(expediteForegroundRefresh(controller.signal), true);
  await job;
  assert.equal(data.reads.length, 2);
  assert.equal(data.news.length, 2);
  assert.equal(expediteForegroundRefresh(controller.signal), false);
  controller.abort();
  assert.equal(frames.pending(), 0);
});

test('cancelling an automatic open while the UI is busy prevents all provider work', async (t) => {
  const { api, input, data } = fixture();
  const frames = idleFrames(t), controller = new AbortController();
  let issuers = 0;
  api.refreshIssuerEvents = () => { issuers++; };
  const job = refreshForeground(input, false, controller.signal, {});
  await until(frames.pending);
  controller.abort();
  await assert.rejects(job, /interrupted/);
  assert.equal(frames.pending(), 0);
  assert.deepEqual([data.reads.length, data.news.length, issuers], [0, 0, 0]);
});

test('a busy native scheduler that never delivers an idle frame cannot strand a refresh', { timeout: 2000 }, async (t) => {
  const frames = idleFrames(t);
  const ready = waitForIdle();
  assert.equal(frames.pending(), 1);
  await ready;
  assert.equal(frames.pending(), 0);
});

test('issuer maintenance can proceed while a provider is slow', async (t) => {
  const { api, input, data } = fixture();
  const realTimer = globalThis.setTimeout;
  let startIssuers;
  t.mock.method(globalThis, 'setTimeout', (fn, delay, ...args) => {
    if (delay === 12000) startIssuers = fn;
    return realTimer(fn, delay, ...args);
  });
  const frames = idleFrames(t), quote = pause(), started = pause();
  const original = api.getQuotes;
  api.getQuotes = async (...args) => { started.resolve(); await quote.promise; return original(...args); };
  let issuers = 0;
  api.refreshIssuerEvents = () => { issuers++; };
  const job = foreground(input);
  await until(frames.pending);
  frames.run();
  await started.promise;
  frames.run();
  await until(() => data.snapshot.completedBrief);
  startIssuers();
  frames.run();
  await until(() => issuers === 1);
  quote.resolve();
  await job;
  assert.equal(issuers, 1);
  assert.equal(data.snapshot.quotes.META.price, 100);
  assert.ok(data.snapshot.completedBrief, 'late quote write retains the already published news');
});

test('opening a cached brief reviews only visible history and keeps the full weekend review in the selected mode', () => {
  const brief = (day, newsMode) => ({ day, newsMode });
  const history = [brief('2026-12-05', 'strict'), brief('2026-12-05', 'normal'),
    brief('2026-12-04', 'normal'), brief('2026-11-30', 'normal'), brief('2026-11-27', 'normal')];
  assert.deepEqual(visibleBriefHistory(history, 'normal', +new Date(2026, 11, 5)),
    [history[1], history[2], history[3]]);
  assert.deepEqual(visibleBriefHistory(history, 'normal', +new Date(2026, 11, 7)), [history[1]]);
  assert.equal(history.length, 5);
});

test('a background pass saves quotes and news, uses Qwen for news only and saves a success time', async () => {
  const { input, data } = fixture();
  assert.equal(await runBackgroundRefresh(), 'updated');
  assert.deepEqual(data.reads, [{ alpha: '', qwen: '' }]);
  assert.deepEqual(data.news, ['ai']);
  assert.ok(data.status.lastSuccessAt >= data.status.lastAttemptAt);
  assert.equal(data.status.outcome, 'updated');
  assert.equal(data.snapshot.quotes.META.price, 100);
  const events = [];
  await foreground(input, false, { onPhase: (p) => events.push(p), onSnapshot: (s) => events.push(s.history.length) });
  assert.equal(events[0], 1, 'cache is displayed before a quote is requested');
  assert.deepEqual(data.reads[1], input.keys);
  assert.equal(data.news.length, 1, 'an open inside the hour reuses the completed background brief');
  await foreground(input, true);
  assert.equal(data.news.length, 2, 'pull to refresh always runs the full news path');
});

test('the morning worker can save public news while the credential store is unavailable', async () => {
  const { api, data, input } = fixture();
  api.readKeys = async () => { throw Error('Keystore unavailable'); };
  assert.equal(await runBackgroundRefresh(), 'updated');
  assert.deepEqual(data.news, ['']);
  await foreground(input);
  assert.deepEqual(data.news, ['', 'ai']);
});

test('equivalent quote batches keep one UI update and a distinct final fallback is still delivered', async () => {
  const { input, data, api } = fixture();
  await foreground(input);
  const cachedNewsCalls = data.news.length;
  for (const fallback of [false, true]) {
    const snapshots = [];
    api.getQuotes = async (_items, previous, _keys, _settings, onQuotes) => {
      onQuotes({ ...previous });
      const mid = { META: { ...previous.META, at: Date.now(), price: 105 } };
      onQuotes({ ...mid });
      return fallback ? { META: { ...mid.META, price: 106 } } : { ...mid };
    };
    await foreground(input, false, { onSnapshot: s => snapshots.push(s) });
    assert.deepEqual(snapshots.slice(1).map(s => s.quotes.META.price), fallback ? [105, 106] : [105]);
    assert.equal(data.snapshot.quotes.META.price, fallback ? 106 : 105);
    assert.ok(snapshots.every(s => s.history === snapshots[0].history));
  }
  assert.equal(data.news.length, cachedNewsCalls);
});

test('changed listings, changed topics and a past-hour background brief prompt a fresh query', async () => {
  for (const change of ['listing', 'topics', 'age']) {
    const { input, data } = fixture();
    await runBackgroundRefresh();
    if (change === 'listing') input.items.push({ ...examples[1], watched: true });
    if (change === 'topics') input.settings.topics = 'Eurozone';
    if (change === 'age') {
      data.snapshot.completedBrief.checked -= 3600001;
      data.snapshot.history[0].checked = data.snapshot.completedBrief.checked;
    }
    await foreground(input);
    assert.equal(data.news.length, 2, change);
  }
});

test('automatic opens refresh quotes every time and reuse only a complete matching brief for 15 minutes', async () => {
  const { input, data, api, brief } = fixture();
  await foreground(input);
  await foreground(input);
  assert.equal(data.reads.length, 2);
  assert.equal(data.news.length, 1);
  data.snapshot.history[0].day = localDay(Date.now() - 86400000);
  await foreground(input);
  assert.equal(data.news.length, 2, 'a new local date starts a new daily brief');
  data.snapshot.completedBrief.checked = Date.now() - 15 * 60000;
  data.snapshot.history[0].checked = data.snapshot.completedBrief.checked;
  await foreground(input);
  assert.equal(data.news.length, 3);
  input.settings.newsMode = 'flexible';
  await foreground(input);
  assert.equal(data.news.length, 4);
  let attempts = 0;
  api.getBrief = async () => { attempts++; return { ...brief(), coverage: { Market: 'Verified', META: 'Lookup unavailable' } }; };
  await foreground(input, true);
  await foreground(input);
  assert.equal(attempts, 2);
});

test('disabling the worker prevents requests, and a network failure retains the last successful data and time', async () => {
  const { input, data, api } = fixture();
  input.settings.dailyRefresh = false;
  assert.equal(await runBackgroundRefresh(), 'skipped');
  assert.deepEqual(data.reads, []);
  input.settings.dailyRefresh = true;
  await runBackgroundRefresh();
  const success = data.status.lastSuccessAt, previous = structuredClone(data.snapshot.history);
  api.getQuotes = async (_, saved) => {
    const q = JSON.parse(JSON.stringify(saved));
    q.META.checked -= 60000;
    return q;
  };
  api.getBrief = async () => ({ ...previous[0], coverage: { Market: 'Lookup unavailable' } });
  assert.equal(await runBackgroundRefresh(), 'failed');
  assert.equal(data.status.outcome, 'failed');
  assert.equal(data.status.lastSuccessAt, success);
  assert.deepEqual(data.snapshot.history, previous);
});

test('stopping a run during Qwen keeps the verified first pass and lets the next foreground open finish it', async () => {
  const { input, data, api, brief } = fixture();
  const ready = pause();
  const parent = new AbortController();
  api.getBrief = async (_items, _settings, _key, _previous, early, signal) => {
    await early(brief());
    ready.resolve();
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(Error('stopped'))));
  };
  const job = runBackgroundRefresh(parent.signal);
  assert.equal(runBackgroundRefresh(), job);
  await ready.promise;
  parent.abort();
  assert.equal(await job, 'failed', 'public results are saved but the unfinished morning job can retry');
  assert.equal(data.status.outcome, 'partial');
  assert.equal(data.snapshot.history.length, 1);
  assert.equal(data.snapshot.completedBrief, undefined);
  api.getBrief = async () => { data.news.push('foreground'); return brief(); };
  await foreground(input);
  assert.deepEqual(data.news, ['foreground']);
});

test('a foreground pass waits for a pending background storage write and excludes overlapping workers', async () => {
  const { input, data, api } = fixture();
  const writing = pause(), finishWrite = pause(), quoteStarted = pause(), finishQuote = pause();
  const save = api.saveSnapshot, fetch = api.getQuotes;
  const news = api.getBrief;
  let backgroundNews = true;
  api.getBrief = (...args) => {
    if (!backgroundNews) return news(...args);
    backgroundNews = false;
    return new Promise((_, reject) => args[5].addEventListener('abort', () => reject(Error('stopped'))));
  };
  let writes = 0;
  api.saveSnapshot = async (snapshot) => {
    if (++writes === 1) { writing.resolve(); await finishWrite.promise; }
    await save(snapshot);
  };
  api.getQuotes = async (...args) => {
    if (args[2].alpha) { quoteStarted.resolve(); await finishQuote.promise; }
    return fetch(...args);
  };
  const bg = runBackgroundRefresh();
  await writing.promise;
  const fg = foreground(input);
  assert.equal(await runBackgroundRefresh(), 'skipped');
  assert.deepEqual(data.news, []);
  finishWrite.resolve();
  await quoteStarted.promise;
  assert.equal(await bg, 'failed', 'interrupted news remains eligible for a constrained retry');
  assert.equal(data.status.outcome, 'partial');
  finishQuote.resolve();
  await fg;
  assert.deepEqual(data.news, ['ai'], 'the interrupted worker cannot replace the foreground brief');
});

test('an already cancelled parent request never calls a provider', async () => {
  const fetch = globalThis.fetch;
  let sent = 0;
  globalThis.fetch = async () => { sent++; throw Error('unexpected network'); };
  try {
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(() => request('https://example.com', { signal: controller.signal }), /interrupted/);
    assert.equal(sent, 0);
  } finally { globalThis.fetch = fetch; }
});

test('opening a stale brief arms Android before the first UI idle frame; going Home joins the same requests', async t => {
  const {input, api, data, brief} = fixture();
  input.settings.dailyRefresh = false;
  const frames = idleFrames(t), queued = [], started = pause(), finish = pause();
  let calls = 0;
  api.getBrief = async (_items, _settings, key, _previous, publish) => {
    calls++;
    assert.equal(key, 'ai');
    await publish({...brief(), partial: true}); started.resolve(); await finish.promise;
    return brief();
  };
  const onNewsNeeded = at => queued.push(at);
  const controller = new AbortController();
  const opening = refreshForeground(input, false, controller.signal, {onNewsNeeded});
  await until(frames.pending);
  assert.equal(queued.length, 1);
  const continuation = continueNews(queued[0], new AbortController().signal);
  frames.run(); await until(frames.pending); frames.run(); await started.promise;
  assert.equal(data.snapshot.history[0].partial, true);
  finish.resolve(); await opening;
  assert.equal(await continuation, 'updated');
  assert.equal(calls, 1);
  assert.equal(data.reads.length, 1);
  assert.deepEqual(data.status, {}, 'morning status is independent');
  // Finish the issuer idle turn, then let further automatic opens run normally.
  if (frames.pending()) frames.run();
  delete globalThis.requestIdleCallback;
  await foreground(input, false, {onNewsNeeded});
  assert.equal(queued.length, 1, 'a completed cached brief needs no job');
  await foreground(input, true, {onNewsNeeded});
  assert.equal(queued.length, 2, 'an explicit refresh has its own request');
});

test('a cold continuation recovers saved partial news with the schedule off, coalesces retries, and an automatic reopen reuses it', async () => {
  const {input, api, data, brief} = fixture();
  input.settings.dailyRefresh = false;
  const partial = {...brief(), partial:true, stories:[{title:'Saved evidence'}]};
  data.snapshot.history = [partial];
  const requestedAt = Date.now(), started = pause(), finish = pause();
  let reads = 0, issuers = 0;
  api.refreshIssuerEvents = async () => { issuers++; };
  api.getBrief = async (_items, _settings, key, saved) => {
    assert.equal(key, 'ai'); assert.deepEqual(saved.stories, partial.stories);
    reads++; started.resolve(); await finish.promise; return brief();
  };
  const signal = new AbortController().signal;
  const recovery = continueNews(requestedAt, signal);
  await started.promise;
  assert.deepEqual(data.reads, []);
  assert.equal(issuers, 0);
  assert.equal(await runBackgroundRefresh(), 'skipped', 'a pending morning job keeps its own completion state');
  const retry = continueNews(requestedAt, signal);
  const reopen = foreground(input);
  finish.resolve();
  assert.equal(await recovery, 'updated');
  assert.equal(await retry, 'updated');
  await reopen;
  assert.equal(reads, 1);
  assert.equal(data.snapshot.completedBrief.origin,'background');
  assert.equal(data.reads.length,1,'only the reopen fetches quotes');
});

test('undelivered news remains retryable and stopping a waiting Android worker leaves the live refresh alone', async () => {
  const {input, api, data, brief} = fixture(), requestedAt=Date.now();
  const started = pause(), finish = pause(), controller = new AbortController();
  const partial = {...brief(), coverage:{Market:'Verified',META:'Lookup unavailable'}};
  api.getBrief = async () => { started.resolve(); await finish.promise; return partial; };
  const opening=foreground(input,true);
  await started.promise;
  const waiting=continueNews(requestedAt,controller.signal);
  controller.abort();
  assert.equal(await waiting,'skipped');
  finish.resolve(); await opening;
  assert.deepEqual(data.snapshot.history[0],partial);
  const signal = new AbortController().signal;
  assert.equal(await continueNews(requestedAt,signal),'failed');
  assert.equal(data.snapshot.completedBrief,undefined);
  api.getBrief=async()=>brief();
  assert.equal(await continueNews(requestedAt,signal),'updated');
  assert.equal(data.snapshot.completedBrief.origin,'background');
});

test('switching from Normal to an older Flexible cache shows rechecked morning coverage before providers finish', async () => {
  const { input, api, data, brief } = fixture();
  const now = Date.now(), old = { ...brief(), day: localDay(now - 2 * 86400000), checked: now - 2 * 86400000, newsMode: 'flexible' };
  const story = { symbol: 'Market', publisher: 'BBC News', title: 'Markets rally on earnings', url: 'https://www.bbc.com/news/articles/markets',
    published: now - 3600000, accessCheckedAt: now - 1800000 };
  const normal = { ...brief(), checked: now - 1800000, stories: [story, { ...story, symbol: 'REMOVED' },
    { ...story, url: story.url + 'old', published: now - 49 * 3600000 }] };
  data.snapshot.history = [old];
  input.settings.newsMode = 'flexible';
  api.loadNarrowerBriefs = async () => [normal];
  const gate = pause(), received = [];
  api.getBrief = async (_items, config, _key, prior) => {
    assert.equal(config.newsMode, 'flexible');
    assert.deepEqual(prior.stories, [story]);
    await gate.promise;
    return { ...brief(), newsMode: 'flexible', stories: [story] };
  };
  const pending = foreground(input, true, { onSnapshot: s => received.push(s) });
  await until(() => received.length);
  assert.equal(received[0].history[0].savedPreview, true);
  assert.equal(received[0].history[0].checked, normal.checked);
  gate.resolve();
  await pending;
  assert.equal(data.snapshot.history[0].savedPreview, undefined);
  assert.ok(data.snapshot.completedBrief.scope.includes('flexible'));
});
