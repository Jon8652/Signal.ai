import { Decimal } from 'decimal.js';
import type { Instrument, Quote } from './domain.ts';
import { quoteSessionDay, sameQuoteVenue } from './quotes.ts';

type Mark = { symbol: string; exchange: string; shares: string; price: number; at: number; session: string; daily: boolean };
export type HistoryPoint = { day: string; at: number; value: number | null; gain: number; index: number; openingGain: number; openingIndex: number };
export type PortfolioHistory = { marks: Mark[]; points: HistoryPoint[] };
export const emptyHistory = (): PortfolioHistory => ({ marks: [], points: [] });
export const historyLimit = 3660;
const nyDay = (now: number) => quoteSessionDay({ symbol: '', exchange: 'NYSE', currency: 'USD', name: '' }, { at: now, daily: false });

function priceMark(item: Instrument, q: Quote | undefined, now: number): Mark | undefined {
  if (!item.position || !q || item.currency !== 'USD' || q.currency !== 'USD' || q.symbol !== item.symbol ||
      (q.exchange && !sameQuoteVenue(q.exchange, item.exchange)) || !Number.isFinite(q.price) || q.price <= 0 ||
      !Number.isFinite(q.at) || q.at <= 0 || q.at > now + 60000) return;
  return { symbol: item.symbol, exchange: item.exchange, shares: item.position.shares, price: q.price,
    at: q.at, session: quoteSessionDay(item, q), daily: q.daily };
}

// Reprice the old quantities first. Only then apply edits at the observed market price.
// The cost basis is for lifetime unrealized P/L and never enters this return calculation.
export function recordObservation(history: PortfolioHistory, items: Instrument[], quotes: Record<string, Quote>, now = Date.now()): PortfolioHistory {
  const last = history.points.at(-1);
  if (last && now < last.at) return history;
  const held = items.filter(i => i.position && i.currency === 'USD');
  const old = new Map(history.marks.map(mark => [mark.symbol, mark]));
  const marked = new Map<string, Mark>();
  let move = new Decimal(0), oldValue = new Decimal(0), value = new Decimal(0);
  let changed = false;
  for (const prev of history.marks) {
    oldValue = oldValue.plus(new Decimal(prev.shares).times(prev.price));
    const listing = { ...prev, currency: 'USD', name: '', watched: false, position: { shares: prev.shares, average: '0' } };
    const candidate = priceMark(listing, quotes[prev.symbol], now);
    // Daily bars can be stamped at UTC midnight even though their final price follows the intraday trades.
    const newer = candidate && (candidate.session > prev.session || (candidate.session === prev.session &&
      (candidate.daily !== prev.daily ? candidate.daily : candidate.at >= prev.at)));
    const mark = newer ? candidate : prev;
    marked.set(prev.symbol, mark);
    move = move.plus(new Decimal(prev.shares).times(new Decimal(mark.price).minus(prev.price)));
    if (mark.at !== prev.at || mark.daily !== prev.daily || mark.price !== prev.price) changed = true;
  }
  const marks: Mark[] = [];
  for (const item of held) {
    const prev = marked.get(item.symbol);
    const q = quotes[item.symbol];
    // A watchlist quote left on disk for weeks is not an entry-day market price.
    // Wait for the first checked quote when a position has no tracking baseline.
    const checked = q && Math.max(q.at, q.checked || 0);
    const mark = prev && sameQuoteVenue(prev.exchange, item.exchange) ? prev :
      checked && checked >= now - 15 * 60000 && checked <= now + 60000 ? priceMark(item, q, now) : undefined;
    if (!mark) continue;
    const shares = item.position!.shares;
    value = value.plus(new Decimal(shares).times(mark.price));
    marks.push({ ...mark, shares, exchange: item.exchange });
    if (old.get(item.symbol)?.shares !== shares || !prev || prev.exchange !== item.exchange) changed = true;
  }
  const total = marks.length === held.length ? value.toNumber() : null;
  if ((!last && !marks.length) || (last && !changed && history.marks.length === marks.length && total === last.value)) return history;
  const day = nyDay(now);
  const sameDay = last?.day === day;
  const gain = new Decimal(last?.gain ?? 0).plus(move).toNumber();
  const index = oldValue.gt(0) ? new Decimal(last?.index ?? 1).times(oldValue.plus(move)).div(oldValue).toNumber() : last?.index ?? 1;
  const point = { day, at: now, gain, index, value: total, openingGain: (sameDay ? last.openingGain : last?.gain) ?? 0,
    openingIndex: (sameDay ? last.openingIndex : last?.index) ?? 1 };
  return { marks, points: [...(sameDay ? history.points.slice(0, -1) : history.points), point].slice(-historyLimit) };
}

export const historyRanges = ['1W', '1M', 'YTD', 'All'] as const;
export type HistoryRange = typeof historyRanges[number];
export function historyWindow(points: HistoryPoint[], range: HistoryRange, now = Date.now()) {
  const end = nyDay(now);
  const start = new Date(end + 'T12:00:00Z');
  if (range === '1W') start.setUTCDate(start.getUTCDate() - 6);
  if (range === '1M') start.setUTCDate(start.getUTCDate() - 29);
  const since = range === 'All' ? '' : range === 'YTD' ? end.slice(0, 4) + '-01-01' : start.toISOString().slice(0, 10);
  return points.filter(p => p.day >= since && p.day <= end);
}
