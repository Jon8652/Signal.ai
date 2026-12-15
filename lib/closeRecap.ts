import type { Instrument, NewsMode, Quote, Story } from './domain.ts';
import { quoteSessionDay, sameQuoteVenue, usQuoteVenue } from './quotes.ts';
import { pageKey } from './chatSources.ts';

export type CloseSession = { day: string; previous: string; closeAt: number };
export type Move = { symbol: string; name: string; pct: number; url: string; publisher: string; at: number };
export type CloseRecap = {
  session: CloseSession; mode: NewsMode; indexes: Move[]; movers: Move[]; tracked: Move[]; news: Story[];
};
const easternDay = (at: number) => quoteSessionDay({ symbol: '', name: '', exchange: 'NYSE', currency: 'USD' }, { daily: false, at });
const nearUsClose = (at: number, end: number) => at >= end - 16 * 60000 && at <= end + 60000;
const pctText = (n: number) => (n > 0 ? '+' : '') + n.toFixed(2) + '%';
export const moveText = (m: Move) => m.name + ' ' + pctText(m.pct);
export const indexNames: Record<string, string> = { '^GSPC': 'S&P 500', '^IXIC': 'Nasdaq Composite', '^DJI': 'Dow Industrials' };

type Chart = { meta?: { symbol?: string; currency?: string; instrumentType?: string; regularMarketTime?: number; dataGranularity?: string };
  timestamp?: number[]; indicators?: { quote?: { close?: (number | null)[] }[] } };
export function indexMove(symbol: string, chart: Chart | undefined, session: CloseSession): Move | undefined {
  const meta = chart?.meta, dates = chart?.timestamp, closes = chart?.indicators?.quote?.[0]?.close;
  if (!indexNames[symbol] || meta?.symbol !== symbol || meta.currency !== 'USD' || meta.instrumentType !== 'INDEX' ||
    meta.dataGranularity !== '1d' || !dates || !closes || closes.length !== dates.length ||
    !(Number(meta.regularMarketTime) * 1000 >= session.closeAt - 60000)) return;
  const day = dates.findIndex((time) => easternDay(time * 1000) === session.day);
  const before = dates.findIndex((time) => easternDay(time * 1000) === session.previous);
  const last = closes[day], previous = closes[before];
  if (!last || !previous || last <= 0 || previous <= 0 || !Number.isFinite(last / previous)) return;
  return { symbol, name: indexNames[symbol], pct: (last / previous - 1) * 100, at: session.closeAt,
    publisher: 'Yahoo Finance', url: 'https://finance.yahoo.com/quote/' + encodeURIComponent(symbol) + '/history/' };
}

export function trackedMoves(items: Instrument[], quotes: Record<string, Quote>, session: CloseSession): Move[] {
  return items.flatMap((item) => {
    const q = quotes[item.symbol];
    if (!q || !q.previous || q.previous <= 0 || q.price <= 0 || !Number.isFinite(q.price / q.previous) ||
      q.symbol !== item.symbol || q.currency !== item.currency || (q.exchange && !sameQuoteVenue(q.exchange, item.exchange)) ||
      quoteSessionDay(item, q) !== session.day || (!q.daily && (usQuoteVenue(item.exchange)
        ? !nearUsClose(q.at, session.closeAt) : q.at > session.closeAt))) return [];
    return [{ symbol: item.symbol, name: item.symbol, pct: (q.price / q.previous - 1) * 100, at: q.at, url: q.url, publisher: q.source }];
  }).sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct)).slice(0, 3);
}

type ScreenerRow = { symbol?: string; region?: string; exchange?: string; currency?: string; quoteType?: string;
  regularMarketTime?: number; regularMarketChangePercent?: number };
export function screenMove(rows: ScreenerRow[], up: boolean, session: CloseSession): Move | undefined {
  const us = new Set(['NMS', 'NYQ', 'NGM', 'NCM', 'ASE', 'PCX', 'BTS']);
  return rows.flatMap((q) => {
    const at = Number(q.regularMarketTime) * 1000, symbol = q.symbol || '', pct = q.regularMarketChangePercent;
    if (q.quoteType !== 'EQUITY' || !us.has(q.exchange || '') || q.currency !== 'USD' || !/^[A-Z][A-Z0-9.-]{0,12}$/.test(symbol) ||
        !Number.isFinite(at) || easternDay(at) !== session.day || !nearUsClose(at, session.closeAt) ||
        typeof pct !== 'number' || !Number.isFinite(pct) || (up ? pct <= 0 : pct >= 0)) return [];
    return [{ symbol, name: symbol, pct, at, url: 'https://finance.yahoo.com/quote/' + symbol + '/', publisher: 'Yahoo Finance' }];
  }).sort((a, b) => up ? b.pct - a.pct : a.pct - b.pct)[0];
}

export const usMarketStory = (story: Story) =>
  /\b(?:U\.?S\.?\s+(?:stocks?|equities|markets?|economy)|wall street|S&P|Nasdaq|Dow Jones|Dow Industrials|Federal Reserve|Fed|Treasur(?:y|ies))\b/i
    .test(story.title + ' ' + (story.summary || ''));

export function closeNews(stories: Story[], items: Pick<Instrument, 'symbol'>[], topics: string, session: CloseSession) {
  const tracked = new Set(items.map((s) => s.symbol));
  const terms = topics.toLowerCase().split(/[,;]+/).map((s) => s.trim()).filter(Boolean);
  const seen = new Set<string>();
  const eligible = stories.map((s) => {
    const text = s.title + ' ' + (s.summary || '');
    const rank = Number(tracked.has(s.symbol)) * 2 + Number(usMarketStory(s)) +
      Number(terms.some((term) => text.toLowerCase().includes(term)));
    return { s, rank };
  }).filter(({ s, rank }) => rank && easternDay(s.published) === session.day && s.published <= session.closeAt + 3600000)
    .sort((a, b) => b.rank - a.rank || b.s.published - a.s.published).filter(({ s }) => {
      const key = pageKey(s.url), title = s.title.trim().toLowerCase();
      if (seen.has(key) || seen.has(title)) return false;
      seen.add(key); seen.add(title); return true;
    }).map(({ s }) => s);
  // Keep broad closing coverage visible even with a long list of tracked movers.
  const broad = eligible.filter(s => s.symbol === 'Market' && usMarketStory(s)).slice(0, 2);
  return [...new Set([...broad, ...eligible])].slice(0, 5);
}

export function recapNotification(recap: CloseRecap, privateMode: boolean) {
  const benchmark = recap.indexes.slice(0, 2).map(moveText).join(', ');
  const tracked = !privateMode && recap.tracked.find((m) => Math.abs(m.pct) >= 1);
  const mover = recap.movers[0];
  return [benchmark, tracked ? moveText(tracked) + ' on your list' : mover ? moveText(mover) : ''].filter(Boolean).join(' · ');
}
