import { localDay, saveBriefInHistory, type Brief, type Instrument, type Keys, type Settings, type Snapshot } from './domain';
import { checkActive, waitForIdle, withDeadline } from './http';
import * as store from './storage';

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
  checkActive(signal);
  observer.onSnapshot?.(snapshot);
  if (kind === 'open') await waitForIdle(signal, expedite);
  observer.onPhase?.('Refreshing quotes');
  // The batch, fallback and final result can be different maps of exactly the same
  // quote objects. Preserve the map already on screen until an observation changes.
  function withQuotes(quotes: Snapshot['quotes']) {
    const old = snapshot.quotes;
    const symbols = Object.keys(quotes);
    return quotes === old || (symbols.length === Object.keys(old).length && symbols.every(symbol => quotes[symbol] === old[symbol]))
      ? snapshot : { ...snapshot, quotes };
  }
  // Public structured trades and closing prices cover the unattended pass. Opening the
  // app retains both the Alpha budget and the full quote-source lookup for missing trades.
  const quoteKeys = kind === 'background' ? { alpha: '', qwen: '' } : keys;
  const { getQuotes } = await import('./marketData');
  checkActive(signal);
  const quotes = await getQuotes(items, snapshot.quotes, quoteKeys, settings, (partial) => {
    if (signal.aborted || !observer.onSnapshot) return;
    const updated = withQuotes(partial);
    if (updated !== snapshot) {
      snapshot = updated;
      observer.onSnapshot(updated);
    }
  }, signal);
  checkActive(signal);
  const quoteUpdated = items.some(({ symbol }) => {
    const q = quotes[symbol];
    return q && Math.max(q.checked, q.extended?.checked ?? 0, q.overnight?.checked ?? 0) >= started;
  });
  const beforeFinal = snapshot;
  snapshot = withQuotes(quotes);
  await store.saveSnapshot(snapshot, settings.newsMode);
  await store.savePerformanceQuotes(quotes);
  if (quoteUpdated) observer.onSaved?.('quotes');
  checkActive(signal);
  if (snapshot !== beforeFinal) observer.onSnapshot?.(snapshot);

  const previous = snapshot.history.find((b) => (b.newsMode ?? 'strict') === settings.newsMode);
  const scope = newsScope(input);
  const completed = snapshot.completedBrief;
  if (kind === 'open' && !expedite?.aborted && completed?.scope === scope && previous?.checked === completed.checked && previous.day === localDay(started)) {
    const age = started - completed.checked;
    const reuseFor = completed.origin === 'background' ? 3600000 : 15 * 60000;
    if (age >= 0 && age < reuseFor) return;
  }

  if (kind === 'open') await waitForIdle(signal, expedite);
  observer.onPhase?.('Checking news');
  async function publish(brief: Brief, complete: boolean) {
    checkActive(signal);
    // getBrief can return retained stories when all providers fail. Those remain
    // available in the old snapshot without moving its timestamp forward.
    if (kind === 'background' && !Object.values(brief.coverage).some((v) => v !== 'Lookup unavailable')) {
      if (complete) throw Error('News sources are unavailable.');
      return;
    }
    snapshot = { ...snapshot, history: saveBriefInHistory(snapshot.history, brief) };
    if (complete && Object.values(brief.coverage).every((value) => value !== 'Lookup unavailable')) {
      snapshot.completedBrief = { scope, checked: brief.checked, origin: kind === 'background' ? 'background' : 'foreground' };
    } else {
      delete snapshot.completedBrief;
    }
    await store.saveSnapshot(snapshot, settings.newsMode);
    observer.onSaved?.(complete ? 'brief' : 'sources');
    if (!signal.aborted) observer.onSnapshot?.(snapshot);
  }
  const [{ getBrief }, { briefListings }] = await Promise.all([import('./news'), import('./portfolio')]);
  checkActive(signal);
  const brief = await getBrief(briefListings(items, quotes), settings, keys.qwen, previous,
    (early) => publish(early, false), signal, kind === 'open' && !expedite?.aborted);
  await publish(brief, true);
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
    try {
      const [keys, items] = await Promise.all([store.readKeys(settings), store.loadInstruments()]);
      checkActive(job.signal);
      await refreshData({ items, settings, keys }, 'background', job.signal, { onSaved: (part) => {
        saved = true;
        if (part === 'quotes') refreshedQuotes = true;
      } });
      const complete = refreshedQuotes || !items.length;
      await store.saveBackgroundStatus(complete ? { lastAttemptAt, lastSuccessAt: Date.now(), outcome: 'updated' }
        : { ...previousStatus, lastAttemptAt, outcome: 'partial' });
      return 'updated';
    } catch {
      if ((preempted || parent?.aborted) && !saved) return 'skipped';
      await store.saveBackgroundStatus({ ...previousStatus, lastAttemptAt, outcome: saved ? 'partial' : 'failed' });
      return saved ? 'updated' : 'failed';
    }
  }
  const done = run().catch((): BackgroundResult => 'failed').finally(() => {
    job.dispose();
    background = undefined;
  });
  background = { done, stop: () => { preempted = true; job.abort(); } };
  return done;
}
