import { localDay, saveBriefInHistory, type Brief, type Instrument, type Keys, type Settings, type Snapshot } from './domain';
import { checkActive, waitForIdle, withDeadline } from './http';
import * as store from './storage';
import { broaderNewsPreview } from './companyNews';

type Input = { items: Instrument[]; settings: Settings; keys: Keys };
type Observer = {
  onPhase?: (phase: string) => void;
  onSnapshot?: (snapshot: Snapshot) => void;
  onSaved?: (part: 'quotes' | 'sources' | 'brief') => void;
};
type RefreshKind = 'background' | 'open' | 'manual';
type BackgroundResult = 'updated' | 'skipped' | 'failed';

function newsScope({ items, settings, keys }: Input) {
  const listings = items.map(({ symbol, name, exchange, currency, position }) =>
    [symbol, name, exchange, currency, !!position]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  return JSON.stringify([settings.newsMode, settings.topics, settings.base, settings.model, !!keys.qwen, listings]);
}

async function updateIssuers(input: Input, signal: AbortSignal) {
  if (!input.items.length || signal.aborted) return;
  const { refreshIssuerEvents } = await import('./eventService');
  checkActive(signal);
  await refreshIssuerEvents(input.items, input.settings, input.keys.qwen, signal);
}

let automaticIssuers: AbortController | undefined;
async function refreshData(input: Input, kind: RefreshKind, signal: AbortSignal, observer: Observer, expedite?: AbortSignal) {
  if (kind !== 'open') {
    const events = updateIssuers(input, signal).catch(() => {});
    try { await refreshMarketData(input, kind, signal, observer); }
    finally { if (kind === 'background') await events; }
    return;
  }
  // Keep issuer discovery off the opening screen's critical path. If the quote or
  // news provider is slow, start filings after one normal provider timeout instead
  // of waiting minutes for AI curation to finish.
  if (!input.items.length) return refreshMarketData(input, kind, signal, observer, expedite);
  const issuerJob = new AbortController();
  automaticIssuers = issuerJob;
  const abortIssuer = () => issuerJob.abort();
  signal.addEventListener('abort', abortIssuer);
  let started = false;
  function startIssuers() {
    if (started) return;
    started = true;
    clearTimeout(timer);
    void waitForIdle(issuerJob.signal).then(() => updateIssuers(input, issuerJob.signal)).catch(() => {}).finally(() => {
      signal.removeEventListener('abort', abortIssuer);
      if (automaticIssuers === issuerJob) automaticIssuers = undefined;
    });
  }
  const timer = setTimeout(startIssuers, 12000);
  try { await refreshMarketData(input, kind, signal, observer, expedite); }
  finally { startIssuers(); }
}

async function refreshMarketData(input: Input, kind: RefreshKind, signal: AbortSignal, observer: Observer, expedite?: AbortSignal) {
  const { items, settings, keys } = input;
  const started = Date.now();
  let snapshot = await store.loadSnapshot(settings.newsMode);
  const previous = snapshot.history.find(b => (b.newsMode ?? 'strict') === settings.newsMode);
  const scope = newsScope(input);
  const completed = snapshot.completedBrief;
  const reuse = kind === 'open' && !previous?.savedPreview && completed?.scope === scope &&
    previous?.checked === completed.checked && previous.day === localDay(started) &&
    started >= completed.checked && started - completed.checked < 15 * 60000;
  let seed = previous;
  if (!reuse && settings.newsMode !== 'strict') {
    const sinceDay = localDay(Math.max(started - 48 * 3600000, previous?.checked ?? 0));
    const candidates = await store.loadNarrowerBriefs(settings.newsMode, sinceDay);
    seed = broaderNewsPreview(previous, candidates, items, settings.newsMode, started);
    if (seed && seed !== previous) snapshot = { ...snapshot, history: saveBriefInHistory(snapshot.history, seed) };
  }
  checkActive(signal);
  observer.onSnapshot?.(snapshot);
  if (kind === 'open') await waitForIdle(signal, expedite);
  observer.onPhase?.('Refreshing quotes');

  // A quote result and a news checkpoint can arrive together. Each change is merged
  // before queuing its immutable snapshot, so a slow write cannot roll back the other.
  let writes = Promise.resolve();
  function persist() {
    const next = snapshot;
    const result = writes.then(() => store.saveSnapshot(next, settings.newsMode));
    writes = result.catch(() => {});
    return result;
  }
  function setQuotes(quotes: Snapshot['quotes']) {
    const old = snapshot.quotes;
    const symbols = Object.keys(quotes);
    if (quotes === old || (symbols.length === Object.keys(old).length && symbols.every(s => quotes[s] === old[s]))) return;
    snapshot = { ...snapshot, quotes };
    observer.onSnapshot?.(snapshot);
  }
  async function refreshQuotes() {
    const { getQuotes } = await import('./marketData');
    checkActive(signal);
    const quoteKeys = kind === 'background' ? { alpha: '', qwen: '' } : keys;
    const quotes = await getQuotes(items, snapshot.quotes, quoteKeys, settings, partial => {
      if (!signal.aborted && observer.onSnapshot) setQuotes(partial);
    }, signal);
    checkActive(signal);
    setQuotes(quotes);
    await persist();
    if (items.some(({ symbol }) => {
      const q = quotes[symbol];
      return q && Math.max(q.checked, q.extended?.checked ?? 0, q.overnight?.checked ?? 0) >= started;
    })) observer.onSaved?.('quotes');
    await store.savePerformanceQuotes(quotes);
  }
  async function refreshNews() {
    if (kind === 'open') await waitForIdle(signal, expedite);
    if (reuse && !expedite?.aborted) return;
    checkActive(signal);
    observer.onPhase?.('Checking news');
    async function publish(brief: Brief, complete: boolean) {
      checkActive(signal);
      const coverage = Object.values(brief.coverage);
      if (!coverage.some(v => v !== 'Lookup unavailable')) {
        if (complete) throw Error('News sources are unavailable. Showing the last saved brief.');
        return;
      }
      snapshot = { ...snapshot, history: saveBriefInHistory(snapshot.history, brief) };
      const finished = complete && coverage.every(value => value !== 'Lookup unavailable');
      if (finished) {
        snapshot.completedBrief = { scope, checked: brief.checked, origin: kind === 'background' ? 'background' : 'foreground' };
      } else {
        delete snapshot.completedBrief;
      }
      await persist();
      observer.onSaved?.(finished ? 'brief' : 'sources');
      if (!signal.aborted) observer.onSnapshot?.(snapshot);
    }
    const [{ getBrief }, { briefListings }] = await Promise.all([import('./news'), import('./portfolio')]);
    checkActive(signal);
    const brief = await getBrief(briefListings(items, snapshot.quotes), settings, keys.qwen, seed,
      early => publish(early, false), signal, kind === 'open' && !expedite?.aborted);
    await publish(brief, true);
  }
  const results = await Promise.allSettled([refreshQuotes(), refreshNews()]);
  for (const result of results) if (result.status === 'rejected') throw result.reason;
}

// Headless JS and the activity share the Application's ReactHost. Wait for any
// outstanding background disk write before the foreground reads and takes over.
let foreground = 0;
let foregroundTail: Promise<void> = Promise.resolve();
let background: { stop: () => void; done: Promise<BackgroundResult> } | undefined;
const openPriorities = new WeakMap<AbortSignal, AbortController>();

export function expediteForegroundRefresh(signal: AbortSignal) {
  const priority = openPriorities.get(signal);
  priority?.abort();
  return !!priority;
}

export function refreshForeground(input: Input, manual: boolean, signal: AbortSignal, observer: Observer) {
  const priority = new AbortController();
  if (manual) priority.abort();
  openPriorities.set(signal, priority);
  automaticIssuers?.abort();
  foreground++;
  const job = background;
  job?.stop();
  const done = foregroundTail.then(async () => {
    if (job) await job.done;
    checkActive(signal);
    automaticIssuers?.abort();
    await refreshData(input, manual ? 'manual' : 'open', signal, observer, priority.signal);
  }).finally(() => {
    foreground--;
    openPriorities.delete(signal);
  });
  foregroundTail = done.catch(() => {});
  return done;
}

export function runBackgroundRefresh(parent?: AbortSignal): Promise<BackgroundResult> {
  if (parent?.aborted || foreground > 0) return Promise.resolve('skipped');
  if (background) return background.done;
  automaticIssuers?.abort();
  const job = withDeadline(330000, parent);
  let preempted = false;
  async function run(): Promise<BackgroundResult> {
    const settings = await store.loadSettings();
    if (!settings.dailyRefresh || job.signal.aborted) return 'skipped';
    const previousStatus = await store.loadBackgroundStatus();
    const lastAttemptAt = Date.now();
    let saved = false;
    let refreshedQuotes = false;
    let finishedNews = false;
    try {
      // Public feeds can still deliver the morning edition if Android cannot open
      // the credential store. A later keyed pass has a different news scope.
      const [keys, items] = await Promise.all([store.readKeys(settings).catch(() => ({ alpha: '', qwen: '' })), store.loadInstruments()]);
      checkActive(job.signal);
      await refreshData({ items, settings, keys }, 'background', job.signal, { onSaved: (part) => {
        saved = true;
        if (part === 'quotes') refreshedQuotes = true;
        if (part === 'brief') finishedNews = true;
      } });
      const complete = finishedNews && (refreshedQuotes || !items.length);
      await store.saveBackgroundStatus(complete ? { lastAttemptAt, lastSuccessAt: Date.now(), outcome: 'updated' }
        : { ...previousStatus, lastAttemptAt, outcome: 'partial' });
      return finishedNews ? 'updated' : 'failed';
    } catch {
      if ((preempted || parent?.aborted) && !saved) return 'skipped';
      await store.saveBackgroundStatus({ ...previousStatus, lastAttemptAt, outcome: saved ? 'partial' : 'failed' });
      return finishedNews ? 'updated' : 'failed';
    }
  }
  const done = run().catch((): BackgroundResult => 'failed').finally(() => {
    job.dispose();
    background = undefined;
  });
  background = { done, stop: () => { preempted = true; job.abort(); } };
  return done;
}
