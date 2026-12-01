import { localDay, saveBriefInHistory, type Brief, type Instrument, type Keys, type Settings, type Snapshot } from './domain';
import { checkActive, withDeadline } from './http';
import { getQuotes } from './marketData';
import { getBrief } from './news';
import { refreshIssuerEvents } from './eventService';
import { briefListings } from './portfolio';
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

async function refreshData(input: Input, kind: RefreshKind, signal: AbortSignal, observer: Observer) {
  const events = refreshIssuerEvents(input.items, input.settings, input.keys.qwen, signal).catch(() => {});
  try { await refreshMarketData(input, kind, signal, observer); }
  finally { if (kind === 'background') await events; }
}

async function refreshMarketData(input: Input, kind: RefreshKind, signal: AbortSignal, observer: Observer) {
  const { items, settings, keys } = input;
  const started = Date.now();
  let snapshot = await store.loadSnapshot(settings.newsMode);
  checkActive(signal);
  observer.onSnapshot?.(snapshot);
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
  if (kind === 'open' && completed?.scope === scope && previous?.checked === completed.checked && previous.day === localDay(started)) {
    const age = started - completed.checked;
    const reuseFor = completed.origin === 'background' ? 3600000 : 15 * 60000;
    if (age >= 0 && age < reuseFor) return;
  }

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
  const brief = await getBrief(briefListings(items, quotes), settings, keys.qwen, previous,
    (early) => publish(early, false), signal);
  await publish(brief, true);
}

// Headless JS and the activity share the Application's ReactHost. Wait for any
// outstanding background disk write before the foreground reads and takes over.
let foreground = 0;
let foregroundTail: Promise<void> = Promise.resolve();
let background: { stop: () => void; done: Promise<BackgroundResult> } | undefined;

export function refreshForeground(input: Input, manual: boolean, signal: AbortSignal, observer: Observer) {
  foreground++;
  const job = background;
  job?.stop();
  const done = foregroundTail.then(async () => {
    if (job) await job.done;
    checkActive(signal);
    await refreshData(input, manual ? 'manual' : 'open', signal, observer);
  }).finally(() => {
    foreground--;
  });
  foregroundTail = done.catch(() => {});
  return done;
}

export function runBackgroundRefresh(parent?: AbortSignal): Promise<BackgroundResult> {
  if (parent?.aborted || foreground > 0) return Promise.resolve('skipped');
  if (background) return background.done;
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
