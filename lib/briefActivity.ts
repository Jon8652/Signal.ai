import { Decimal } from 'decimal.js';
import { headlineKey } from './briefSections.ts';
import { pageKey } from './chatSources.ts';
import { sameQuoteVenue } from './quotes.ts';
import type { Brief, Instrument, Quote, Story } from './domain.ts';

type Mark = { symbol: string; exchange: string; addedAt?: number; shares: string; price: number; at: number };
export type BriefVisit = { viewedAt: number; marks: Mark[] };
export type ReadablePage = { url: string; title?: string; publisher?: string };
type Storage = { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void> };
const visitKey = '@signal/personal-v1/lastViewedBrief';
const readsKey = '@signal/personal-v1/readArticles';

export function holdingMarks(items: Instrument[], quotes: Record<string, Quote>): Mark[] {
  return items.flatMap(({ symbol, exchange, position, currency }) => {
    const q = quotes[symbol];
    if (!position || !q || q.symbol !== symbol || (q.exchange && !sameQuoteVenue(q.exchange, exchange)) ||
      q.currency !== 'USD' || currency !== 'USD' ||
      !(q.price > 0 && Number.isFinite(q.price) && q.at > 0 && Number.isFinite(q.at))) return [];
    return [{ symbol, exchange, addedAt: position.addedAt, shares: position.shares, price: q.price, at: q.at }];
  });
}

export function largestMove(previous: BriefVisit, current: Mark[]) {
  let largest: { symbol: string; dollars: Decimal; percent: number } | undefined;
  let comparable = 0;
  const old = new Map(previous.marks.map(mark => [mark.symbol, mark]));
  for (const mark of current) {
    const prior = old.get(mark.symbol);
    // A purchase, sale, or newly tracked position is not an observed market move.
    if (!prior || prior.addedAt !== mark.addedAt || prior.exchange !== mark.exchange ||
      mark.at < prior.at || !new Decimal(mark.shares).eq(prior.shares)) continue;
    comparable++;
    const change = new Decimal(mark.price).minus(prior.price);
    const dollars = change.times(mark.shares);
    if (!dollars.isZero() && (!largest || dollars.abs().gt(largest.dollars.abs())))
      largest = { symbol: mark.symbol, dollars, percent: change.div(prior.price).times(100).toNumber() };
  }
  return { largest, comparable };
}

function articleKeys(page: ReadablePage) {
  const keys = ['url:' + pageKey(page.url)];
  if (page.title) keys.push('title:' + headlineKey({ title: page.title, publisher: page.publisher || '' }));
  return keys;
}

export function nextUnread(brief: Brief | undefined, items: Instrument[], read: ReadonlySet<string>, now: number, lastView = 0) {
  if (!brief) return;
  const holdings = new Set(items.filter(item => item.position).map(item => item.symbol));
  const watchlist = new Set(items.filter(item => item.watched).map(item => item.symbol));
  const topics = new Set(brief.insights?.map(insight => insight.article.url));
  let best: { story: Story; rank: number } | undefined;
  for (const story of [...brief.stories, ...(brief.insights || []).map(i => i.article)]) {
    if (!Number.isFinite(story.published) || story.published > now || story.published < now - 48 * 3600000) continue;
    const rank = holdings.has(story.symbol) ? 4 : topics.has(story.url) ? 3 : watchlist.has(story.symbol) ? 2 : story.symbol === 'Market' ? 1 : 0;
    const priority = rank + (story.published > lastView ? 4 : 0);
    if (!rank || (best && (priority < best.rank || (priority === best.rank && story.published <= best.story.published)))) continue;
    if (read.size && articleKeys(story).some(key => read.has(key))) continue;
    best = { story, rank: priority };
  }
  return best?.story;
}

export function createBriefActivity(storage: Storage) {
  let visit: BriefVisit | null | undefined;
  let reads: Set<string> | undefined;
  let loading: Promise<void> | undefined;
  let saving = Promise.resolve();
  const listeners = new Set<() => void>();
  function load() {
    return loading ??= Promise.all([storage.getItem(visitKey), storage.getItem(readsKey)]).then(([v, r]) => {
      visit = v ? JSON.parse(v) : null;
      reads = new Set<string>(r ? JSON.parse(r) : []);
      for (const cb of listeners) cb();
    }).catch(error => { loading = undefined; throw error; });
  }
  function persist(key: string, value: string) {
    const write = saving.then(() => storage.setItem(key, value));
    saving = write.catch(() => {});
    return write;
  }
  return {
    load,
    currentVisit: () => visit,
    readKeys: () => reads,
    subscribe(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb); }; },
    async recordVisit(next: BriefVisit) {
      await load();
      visit = next;
      await persist(visitKey, JSON.stringify(next));
    },
    async markRead(page: ReadablePage) {
      await load();
      const keys = articleKeys(page);
      if (keys.every(key => reads!.has(key))) return;
      const next = new Set(reads);
      for (const key of keys) { next.delete(key); next.add(key); }
      reads = new Set([...next].slice(-2048));
      for (const cb of listeners) cb();
      await persist(readsKey, JSON.stringify([...reads]));
    },
  };
}
