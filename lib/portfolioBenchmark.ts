import { marketClock } from './marketClock.ts';
import { usCloseMinute } from './usSession.ts';
import { request } from './http.ts';
import type { HistoryPoint } from './portfolioHistory.ts';
import { quoteSessionDay } from './quotes.ts';

const index = { symbol: '^GSPC', name: 'S&P 500', exchange: 'NYSE', currency: 'USD' };
const nyDay = (at: number) => quoteSessionDay(index, { at, daily: false });
export const benchmarkSource = 'https://finance.yahoo.com/quote/%5EGSPC/history/';
type Closes = Record<string, number>;
type BarChart = { meta?: { symbol?: string; currency?: string; instrumentType?: string; dataGranularity?: string; regularMarketTime?: number;
  currentTradingPeriod?: { regular?: { end?: number } } }; timestamp?: number[]; indicators?: { quote?: { close?: (number | null)[] }[] } };

export function benchmarkCloses(chart: BarChart | undefined, from: string, to: string, now: number): Closes {
  const meta = chart?.meta, times = chart?.timestamp, closes = chart?.indicators?.quote?.[0]?.close;
  if (meta?.symbol !== index.symbol || meta.currency !== 'USD' || meta.instrumentType !== 'INDEX' || meta.dataGranularity !== '1d' ||
      !Array.isArray(times) || !Array.isArray(closes) || times.length !== closes.length) throw Error('Index history is unavailable.');
  const today = nyDay(now);
  const end = Number(meta.currentTradingPeriod?.regular?.end) * 1000;
  const lastTrade = Number(meta.regularMarketTime) * 1000;
  if (!Number.isFinite(lastTrade) || lastTrade <= 0 || lastTrade > now + 60000) throw Error('Index observation time is unavailable.');
  const marketDay = nyDay(lastTrade);
  const closed = Number.isFinite(end) && end <= now && nyDay(end) === marketDay && lastTrade >= end;
  const result: Closes = {};
  for (const [i, timestamp] of times.entries()) {
    const at = timestamp * 1000, close = closes[i];
    if (!Number.isFinite(at) || at <= 0 || at > now || typeof close !== 'number' || !Number.isFinite(close) || close <= 0) continue;
    const day = nyDay(at);
    if (day >= from && day <= to && day <= today && (day < marketDay || (day === marketDay && closed))) result[day] = close;
  }
  return result;
}

type Cache = { from: string; to: string; checked: number; closes: Closes };
type Storage = { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<unknown> };
const cacheKey = '@signal/personal-v1/sp500-closes/1';
export async function loadBenchmark(from: string, to: string, storage: Storage, now = Date.now(), fetchText = request): Promise<Closes> {
  let cached: Cache | undefined;
  try { cached = JSON.parse(await storage.getItem(cacheKey) || 'null') || undefined; } catch { /* Fetch a fresh copy. */ }
  if (cached?.closes && cached.from <= from && cached.to >= to && Number.isFinite(cached.checked) &&
    (cached.to < nyDay(cached.checked) || now - cached.checked < 15 * 60000)) return cached.closes;
  try {
    const start = Date.parse(from + 'T00:00:00Z') / 1000;
    const until = Date.parse(to + 'T00:00:00Z') / 1000 + 86400;
    const data = JSON.parse(await fetchText('https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?interval=1d&includePrePost=false&period1=' + start + '&period2=' + until));
    const closes = benchmarkCloses(data.chart?.result?.[0], from, to, now);
    await storage.setItem(cacheKey, JSON.stringify({ from, to, checked: now, closes })).catch(() => {});
    return closes;
  } catch (e) {
    if (cached?.closes && Object.keys(cached.closes).some(day => day >= from && day <= to)) return cached.closes;
    throw e;
  }
}

function sharedDates(points: HistoryPoint[], closes: Closes) {
  return points.filter(point => point.value !== null && point.value > 0 && Number.isFinite(point.index) && point.index > 0 &&
    Number.isFinite(closes[point.day]) && closes[point.day] > 0);
}
export function benchmarkComparison(points: HistoryPoint[], closes: Closes) {
  const matched = sharedDates(points, closes);
  const first = matched[0], last = matched.at(-1);
  if (!first || !last || first.day === last.day) return;
  return { first: first.day, last: last.day, benchmark: 100 * (closes[last.day] / closes[first.day] - 1),
    portfolio: 100 * (last.index / first.index - 1) };
}

export function chartPeriod(history: HistoryPoint[], points: HistoryPoint[], closes?: Closes) {
  const matched = closes ? sharedDates(points, closes) : [];
  const comparing = matched.length >= 2;
  const visible = comparing ? matched : points;
  const first = points[0], last = points.at(-1);
  const prior = first && history[history.indexOf(first) - 1];
  const beforeClose = visible.filter(p => {
    const end = usCloseMinute(p.day);
    return end && Number.isFinite(p.at) && marketClock(p.at, 'America/New_York').minute < end;
  }).map(p => p.day);
  const fullStart = prior?.day ?? (first && first.openingIndex === first.index ? first.day : undefined);
  return { visible, comparing, beforeClose, fullStart,
    fullReturn: first && last ? (last.index / first.openingIndex - 1) * 100 : undefined,
    baseIndex: comparing ? matched[0].index : first?.openingIndex,
    baseGain: comparing ? matched[0].gain : first?.openingGain };
}
