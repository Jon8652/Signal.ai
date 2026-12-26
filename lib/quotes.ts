import { usCloseMinute } from './usSession.ts';
import type { Listing, Quote } from './domain';
import { Decimal } from 'decimal.js';
import { marketClock } from './marketClock.ts';

type Raw = Record<string, unknown>;
// Providers can disagree about the OTC quotation tier for the same US security.
// Ticker and currency must still match. A foreign ordinary share or a different
// ADR remains a distinct listing even when it represents the same company.
const otcMarkets = new Set(['OTC', 'OTCPK', 'OTCQB', 'OTCQX', 'OTCID', 'PNK', 'OQB', 'OQX', 'OEM']);
export function sameQuoteVenue(a: string, b: string) {
  return a === b || (otcMarkets.has(a.toUpperCase()) && otcMarkets.has(b.toUpperCase()));
}
export function matchesQuote(item: Listing, q?: Quote | null): q is Quote {
  return !!q && q.symbol === item.symbol && q.currency === item.currency &&
    (!q.exchange || (typeof q.exchange === 'string' && sameQuoteVenue(q.exchange, item.exchange))) &&
    Number.isFinite(q.price) && q.price > 0;
}

export function listedQuotes(items: Listing[], saved: Record<string, Quote>) {
  let filtered = saved;
  for (const item of items) {
    if (item.symbol in saved && !matchesQuote(item, saved[item.symbol])) {
      if (filtered === saved) filtered = { ...saved };
      delete filtered[item.symbol];
    }
  }
  return filtered;
}

export function usQuoteVenue(exchange: string) {
  return ['NASDAQ', 'NYSE', 'NYSE Arca', 'NYSE American'].includes(exchange) || otcMarkets.has(exchange.toUpperCase());
}
export function price(raw: unknown): number | null {
  if (typeof raw !== 'number' && typeof raw !== 'string') return null;
  const n = Number(String(raw).replace(/,/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

// Retain actual dated closes when a later intraday trade takes over the quote.
// A trade timestamp, including a trade late in the session, does not establish a close.
export function publishedClose(listing: Listing, quote: Quote | undefined, before = '9999-12-31', now = Date.now()) {
  if (!matchesQuote(listing, quote)) return;
  const day = quote.at <= now + 60000 ? quoteSessionDay(listing, quote) : '';
  const candidates: (Quote['lastClose'])[] = [];
  if (quote.daily) candidates.push({ day, price: quote.price });
  if (quote.previous) candidates.push({ day, price: quote.previous, previous: true });
  const mark = quote.overnight;
  if (mark?.close) candidates.push({ day: mark.closeDay || mark.day, price: mark.close, previous: !mark.closeDay });
  candidates.push(quote.lastClose);
  return candidates.filter((c): c is NonNullable<Quote['lastClose']> =>
    !!c && /^\d{4}-\d\d-\d\d$/.test(c.day) && (c.day < before || (c.previous === true && c.day === before)) && !!price(c.price))
    .sort((a, b) => b.day.localeCompare(a.day) || Number(!!a.previous) - Number(!!b.previous))[0];
}

export function preferQuote(listing: Listing, a: Quote | undefined, b: Quote | null) {
  if (!matchesQuote(listing, b)) return matchesQuote(listing, a) ? a : undefined;
  if (!matchesQuote(listing, a)) return b;
  const newest = a.at > b.at ? a : b;
  const before = newest.daily ? new Date(newest.at).toISOString().slice(0, 10) : undefined;
  const previous = publishedClose(listing, a, before), incoming = publishedClose(listing, b, before);
  const close = [incoming, previous].filter((c): c is NonNullable<Quote['lastClose']> => !!c)
    .sort((a, b) => b.day.localeCompare(a.day) || Number(!!a.previous) - Number(!!b.previous))[0];
  const extended = a.extended && a.extended.at > newest.at ? a.extended : newest.extended;
  return { ...newest, lastClose: close, overnight: newest.overnight ?? a.overnight, extended };
}
export function parseCnbc(row: Raw, now: number): { listing: Listing; quote: Quote } | null {
  if (Number(row.code) !== 0 || !['STOCK', 'ETF'].includes(String(row.type)) || !row.exchange || !row.name)
    return null;
  const symbol = String(row.symbol).toUpperCase();
  const currency = String(row.currencyCode);
  if (!/^[A-Z]{3}$/.test(currency) || !/^[A-Z0-9.^:-]{1,24}$/.test(symbol)) return null;
  const time = String(row.last_time).replace(/([+-]\d\d)(\d\d)$/, '$1:$2');
  const daily = /^\d{4}-\d\d-\d\d$/.test(time);
  if (!daily && !/T.*(?:Z|[+-]\d\d:\d\d)$/.test(time)) return null;
  const at = Date.parse(daily ? time + 'T00:00:00Z' : time);
  const last = price(row.last);
  if (!last || !Number.isFinite(at) || at <= 0 || at > now + 60000) return null;
  // Before the opening bell the date-only close may also be in previous_day_closing.
  // The reported net change is measured against the session that preceded it.
  const change = String(row.change ?? '').replace(/,/g, '');
  const previous = daily && /^[+-]?\d+(?:\.\d+)?$/.test(change)
    ? price(new Decimal(last).minus(change).toNumber()) : price(row.previous_day_closing);
  return {
    listing: { symbol, currency, name: String(row.name), exchange: String(row.exchange) },
    quote: {
      symbol,
      exchange: String(row.exchange),
      currency,
      price: last,
      previous,
      at,
      checked: now,
      source: 'CNBC',
      url: 'https://www.cnbc.com/quotes/' + encodeURIComponent(symbol),
      daily,
      delayed: String(row.realTime) !== 'true',
    },
  };
}
const venues: Record<string, [string, number, number]> = {
  NASDAQ: ['America/New_York', 9 * 60 + 30, 16 * 60],
  NYSE: ['America/New_York', 9 * 60 + 30, 16 * 60],
  OTCPK: ['America/New_York', 9 * 60 + 30, 16 * 60],
  XETRA: ['Europe/Berlin', 9 * 60, 17 * 60 + 30],
  'Euronext Amsterdam': ['Europe/Amsterdam', 9 * 60, 17 * 60 + 30],
  'Euronext Paris': ['Europe/Paris', 9 * 60, 17 * 60 + 30],
  'Euronext Brussels': ['Europe/Brussels', 9 * 60, 17 * 60 + 30],
  'London Stock Exchange': ['Europe/London', 8 * 60, 16 * 60 + 30],
  'Borsa Italiana': ['Europe/Rome', 9 * 60, 17 * 60 + 30],
  'Bolsa de Madrid': ['Europe/Madrid', 9 * 60, 17 * 60 + 30],
};
export function quoteSessionDay(listing: Listing, quote: Pick<Quote, 'at' | 'daily'>) {
  if (!Number.isFinite(quote.at) || quote.at <= 0) return '';
  if (quote.daily) return new Date(quote.at).toISOString().slice(0, 10);
  const zone = (venues[listing.exchange] || venues.NYSE)[0];
  return marketClock(quote.at, zone).date;
}
export function withinTradingHours(listing: Listing, now: number) {
  const venue = venues[listing.exchange] || (listing.currency === 'USD' ? venues.NYSE : undefined);
  if (!venue) return true;
  const { weekday, minute, date } = marketClock(now, venue[0]);
  if (venue[0] === 'America/New_York') return minute >= 570 && minute < usCloseMinute(date);
  return weekday !== 'Sat' && weekday !== 'Sun' && minute >= venue[1] && minute < venue[2];
}
export function needsIntraday(listing: Listing, quote: Quote | undefined, now: number) {
  if (!matchesQuote(listing, quote) || now - quote.at > 4 * 86400000) return true;
  return withinTradingHours(listing, now) && (quote.daily || now - quote.at > 15 * 60000);
}
export function yahooSymbol(symbol: string) {
  const suffixes: Record<string, string> = {
    DE: '.DE',
    FR: '.PA',
    NL: '.AS',
    IT: '.MI',
    BE: '.BR',
    ES: '.MC',
    UK: '.L',
  };
  return symbol.replace(/-([A-Z]{2})$/, (whole, market) => suffixes[market] || whole);
}
const exchangeAliases: Record<string, string[]> = {
  NASDAQ: ['NMS', 'NGM', 'NCM', 'NASDAQ'],
  NYSE: ['NYQ', 'NYSE'],
  XETRA: ['GER', 'XETRA'],
  'Euronext Amsterdam': ['AMS'],
  'Euronext Paris': ['PAR'],
  'Euronext Brussels': ['BRU'],
  'London Stock Exchange': ['LSE'],
  'Borsa Italiana': ['MIL'],
  'Bolsa de Madrid': ['MCE'],
  'NYSE Arca': ['PCX', 'NYSEARCA'],
  'NYSE American': ['ASE', 'NYSEAMERICAN'],
};
export function matchesYahooListing(symbol: unknown, currency: unknown, exchange: unknown, listing: Listing) {
  const venue = String(exchange).toUpperCase();
  return symbol === yahooSymbol(listing.symbol) && currency === listing.currency &&
    (sameQuoteVenue(listing.exchange.toUpperCase(), venue) || !!exchangeAliases[listing.exchange]?.includes(venue));
}
export function parseYahoo(meta: Raw, listing: Listing, now: number): Quote | null {
  const last = price(meta.regularMarketPrice);
  const at = Number(meta.regularMarketTime) * 1000;
  if (
    !matchesYahooListing(meta.symbol, meta.currency, meta.exchangeName, listing) ||
    !last ||
    !Number.isFinite(at) ||
    at <= 0 ||
    at > now + 60000
  )
    return null;
  return {
    symbol: listing.symbol,
    currency: listing.currency,
    price: last,
    previous: price(meta.previousClose) ?? price(meta.chartPreviousClose),
    at,
    checked: now,
    source: 'Yahoo Finance',
    exchange: listing.exchange,
    url: 'https://finance.yahoo.com/quote/' + encodeURIComponent(String(meta.symbol)) + '/',
    daily: false,
    delayed: true,
  };
}
export function parseAlpha(raw: Record<string, string>, listing: Listing, now: number): Quote | null {
  const date = raw['07. latest trading day'];
  const last = price(raw['05. price']);
  if (
    !last ||
    !/^\d{4}-\d\d-\d\d$/.test(date) ||
    listing.currency !== 'USD' ||
    raw['01. symbol'] !== listing.symbol
  )
    return null;
  const at = Date.parse(date + 'T00:00:00Z');
  if (!Number.isFinite(at) || at > now) return null;
  return {
    symbol: listing.symbol,
    price: last,
    previous: price(raw['08. previous close']),
    currency: 'USD',
    at,
    checked: now,
    source: 'Alpha Vantage',
    exchange: listing.exchange,
    url: 'https://www.alphavantage.co/documentation/#latestprice',
    daily: true,
    delayed: true,
  };
}

export function parseNasdaq(
  raw: { symbol?: string; exchange?: string; primaryData?: Raw },
  listing: Listing,
  now: number,
): Quote | null {
  const exchange = String(raw.exchange || '').toUpperCase();
  const exchangeMatches =
    listing.exchange === 'NASDAQ'
      ? /^NASDAQ(?:-|$)/.test(exchange)
      : exchange === listing.exchange.toUpperCase();
  const trade = raw.primaryData;
  if (!trade || !exchangeMatches || listing.currency !== 'USD' || raw.symbol !== listing.symbol) return null;
  const quoted = String(trade.lastSalePrice);
  if (!quoted.startsWith('$')) return null;
  const last = price(quoted.slice(1));
  const time = /^([A-Z][a-z]{2}) (\d{1,2}), (\d{4}) (\d{1,2}):(\d{2}) (AM|PM) ET$/.exec(
    String(trade.lastTradeTimestamp),
  );
  if (!last || !time) return null;
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].indexOf(
    time[1],
  );
  if (month < 0) return null;
  const hour = (Number(time[4]) % 12) + (time[6] === 'PM' ? 12 : 0);
  const minuteOfDay = hour * 60 + Number(time[5]);
  // Nasdaq can place an extended-session trade in primaryData. Only regular trades
  // can set this quote's price and previous-close baseline.
  const wall = Date.UTC(Number(time[3]), month, Number(time[2]), hour, Number(time[5]));
  if (minuteOfDay < 570 || minuteOfDay > usCloseMinute(new Date(wall).toISOString().slice(0,10))) return null;
  const eastern = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/New_York',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const clock = String(hour).padStart(2, '0') + ':' + time[5];
  const at = [wall + 4 * 3600000, wall + 5 * 3600000].find((t) => eastern.format(t) === clock);
  if (at === undefined || at > now + 60000) return null;
  const change = String(trade.netChange).replace(/,/g, '');
  const previous = /^[+-]?\d+(\.\d+)?$/.test(change)
    ? price(new Decimal(last).minus(change).toNumber())
    : null;
  return {
    symbol: listing.symbol,
    currency: 'USD',
    price: last,
    previous,
    at,
    checked: now,
    daily: false,
    delayed: trade.isRealTime !== true,
    source: 'Nasdaq',
    exchange: listing.exchange,
    url: 'https://www.nasdaq.com/market-activity/stocks/' + listing.symbol.toLowerCase(),
  };
}
