import { priceText, type Listing } from './domain.ts';
import { request } from './http.ts';
import { parseYahoo, price, quoteSessionDay, yahooSymbol } from './quotes.ts';

export type PerformanceFact = { label: string; detail: string; url: string };
type Chart = {
  meta?: Record<string, unknown>;
  timestamp?: number[];
  indicators?: { quote?: { close?: (number | null)[] }[] };
};
type Bar = { day: string; close: number };

export function performanceFromChart(listing: Listing, chart?: Chart, now = Date.now()): PerformanceFact[] {
  const url = 'https://finance.yahoo.com/quote/' + encodeURIComponent(yahooSymbol(listing.symbol)) + '/history/';
  const fact = (label: string, detail: string) => ({ label: listing.symbol + ' · ' + label, detail, url });
  const quote = chart?.meta && parseYahoo(chart.meta, listing, now);
  const last = quote && quoteSessionDay(listing, quote);
  const unavailable = 'Comparable price history unavailable.';
  const latest = last ? ' Latest regular session ' + last + '.' : '';
  const today = quote && quoteSessionDay(listing, { ...quote, at: now });
  const dayLabel = last && today !== last ? 'Last regular session' : 'Today';
  const missing = [dayLabel, 'Week · five trading sessions', 'Year to date'].map((label) => fact(label, unavailable + latest));
  if (!quote || !last || chart?.meta?.dataGranularity !== '1d') return missing;
  const dates = chart.timestamp ?? [], closes = chart.indicators?.quote?.[0]?.close ?? [];
  if (dates.length !== closes.length) return missing;
  const history = new Map<string, number | null>();
  for (let i = 0; i < dates.length; i++) {
    const at = dates[i] * 1000;
    if (!Number.isFinite(at) || at <= 0 || at > now + 60000) continue;
    const day = quoteSessionDay(listing, { ...quote, at });
    if (day && day < last) history.set(day, price(closes[i]));
  }
  const prior = [...history.keys()].sort();
  function anchor(index: number): Bar | undefined {
    const day = prior[index], close = history.get(day);
    return close && day ? { day, close } : undefined;
  }
  const dayPrice = (n: number) => priceText(n, listing.currency);
  const pct = (n: number) => (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  const daysApart = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86400000;
  function change(base?: Bar) {
    if (!base) return unavailable + latest;
    return pct((quote!.price / base.close - 1) * 100) + ' price change from ' + dayPrice(base.close) +
      ' on ' + base.day + ' to ' + dayPrice(quote!.price) + ' on ' + last + '.';
  }
  const previous = anchor(prior.length - 1);
  const week = anchor(prior.length - 5);
  const startOfYear = last.slice(0, 4) + '-01-01';
  // This price return excludes dividends. It requires an observed close from the end of the prior year.
  let boundary = prior.length - 1;
  while (boundary >= 0 && prior[boundary] >= startOfYear) boundary--;
  const year = anchor(boundary);
  const coverage = [
    fact(dayLabel, change(previous && daysApart(previous.day, last) <= 10 ? previous : undefined)),
    fact('Week · five trading sessions', change(week && daysApart(week.day, last) <= 16 ? week : undefined)),
    fact('Year to date', change(year && today?.slice(0, 4) === last.slice(0, 4) && daysApart(year.day, startOfYear) <= 10 ? year : undefined)),
  ];
  const high = price(chart.meta.regularMarketDayHigh), low = price(chart.meta.regularMarketDayLow);
  if (low && high && low <= quote.price && quote.price <= high)
    coverage.push(fact('Session range', dayPrice(low) + ' to ' + dayPrice(high) + ' on ' + last + '. Latest regular trade ' + dayPrice(quote.price) + '.'));
  const window = prior.slice(-19);
  if (window.length === 19 && daysApart(window[0], last) <= 40 && window.every((day) => history.get(day))) {
    const mean = (quote.price + window.reduce((sum, day) => sum + history.get(day)!, 0)) / 20;
    coverage.push(fact('20-session moving average', dayPrice(mean) + ' using the latest regular price and preceding session closes. ' +
      'Price is ' + pct((quote.price / mean - 1) * 100) + ' relative to the average as of ' + last + '.'));
  }
  return coverage;
}

export async function getStockPerformance(listing: Listing): Promise<PerformanceFact[]> {
  const url = 'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(yahooSymbol(listing.symbol)) +
    '?interval=1d&range=2y&includePrePost=false';
  try {
    const data = JSON.parse(await request(url, { headers: { Accept: 'application/json' } }));
    return performanceFromChart(listing, data.chart?.result?.[0]);
  } catch {
    return performanceFromChart(listing);
  }
}
