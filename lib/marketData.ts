import { listedQuotes } from './quotes';
import type { Instrument, Keys, Listing, Quote, Settings } from './domain';
import { request, mapLimit, checkActive, withDeadline } from './http';
import { needsIntraday, parseAlpha, parseCnbc, parseNasdaq, parseYahoo, preferQuote as prefer, sameQuoteVenue, usQuoteVenue, yahooSymbol } from './quotes';
import { complete } from './aiClient';
import { searchRoute } from './responsesSearch';
import { alphaData } from './alpha';
import { addExtendedQuotes } from './extendedQuotes';
import { readYahooQuotePage } from './yahooQuotePage';

const cnbc =
  'https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?requestMethod=quick&noform=1&partnerId=2&output=json&symbols=';
export async function fetchListings(symbols: string[], extended = true, signal?: AbortSignal) {
  const unique = [...new Set(symbols.map((s) => s.trim().toUpperCase()))].filter((s) =>
    /^[A-Z0-9.^:-]{1,24}$/.test(s),
  );
  if (!unique.length) return [];
  const json = JSON.parse(await request(cnbc + encodeURIComponent(unique.join('|')), {
    signal,
    headers: { Accept: 'application/json', 'User-Agent': 'Signal.ai/1.0 (Android)' },
  }));
  const raw = json?.FormattedQuoteResult?.FormattedQuote;
  const rows = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const verified = rows
    .map((r) => parseCnbc(r, Date.now()))
    .filter((r): r is { listing: Listing; quote: Quote } => r !== null && unique.includes(r.listing.symbol));
  if (extended && verified.length) {
    const quotes = Object.fromEntries(verified.map(({ listing, quote }) => [listing.symbol, quote]));
    await addExtendedQuotes(verified.map(({ listing }) => listing), quotes, Date.now(), signal, readYahooQuotePage);
    return verified.map(({ listing }) => ({ listing, quote: quotes[listing.symbol] }));
  }
  return verified;
}
export async function lookup(symbol: string) {
  const listing = (await fetchListings([symbol], false))[0]?.listing;
  if (!listing) throw Error('No verified listing. Enter the exact ticker, including its exchange suffix.');
  return listing;
}
async function yahoo(listing: Listing, signal?: AbortSignal) {
  const url =
    'https://query1.finance.yahoo.com/v8/finance/chart/' +
    encodeURIComponent(yahooSymbol(listing.symbol)) +
    '?range=1d&interval=5m';
  const data = JSON.parse(await request(url, { signal }));
  return data.chart?.result?.[0]?.meta ? parseYahoo(data.chart.result[0].meta, listing, Date.now()) : null;
}
function freshDailyCheck(q: Quote | undefined, now: number) {
  return q?.daily && now - q.checked < 6 * 3600000;
}
export async function getQuotes(
  items: Instrument[],
  saved: Record<string, Quote>,
  keys: Keys,
  settings: Settings,
  onQuotes: (quotes: Record<string, Quote>) => void,
  signal?: AbortSignal,
  searchTimeout = 240000,
) {
  const quotes = { ...listedQuotes(items, saved) };
  const ordered = [...items].sort((a, b) => Number(!!b.position) - Number(!!a.position));
  const confirmed = new Set<string>();
  for (let i = 0; i < ordered.length; i += 25) {
    const batch = ordered.slice(i, i + 25);
    const rows = await fetchListings(batch.map((s) => s.symbol), false, signal).catch(() => []);
    for (const row of rows) {
      const held = batch.find((item) => item.symbol === row.listing.symbol);
      if (!held || held.currency !== row.listing.currency || !sameQuoteVenue(held.exchange, row.listing.exchange)) continue;
      const best = prefer(held, quotes[held.symbol], row.quote);
      if (best) quotes[held.symbol] = best;
      // A date-only market-close response cannot re-verify a cached, timed trade.
      if (!row.quote.daily && best?.at === row.quote.at) confirmed.add(held.symbol);
    }
  }
  checkActive(signal);
  onQuotes({ ...quotes });
  const missing = ordered.filter(
    (i) => !confirmed.has(i.symbol) || needsIntraday(i, quotes[i.symbol], Date.now()),
  );
  const unresolved: Instrument[] = [];
  await mapLimit(missing, 3, async (item) => {
    checkActive(signal);
    const backup = await yahoo(item, signal).catch(() => null);
    const best = prefer(item, quotes[item.symbol], backup);
    if (best) quotes[item.symbol] = best;
    if (!backup || needsIntraday(item, backup, Date.now())) unresolved.push(item);
  });
  // Search yields source links only. A price is always parsed independently on the phone.
  if (unresolved.length && keys.qwen && settings.model && searchRoute(settings) !== 'off') {
    const list = unresolved.map(({ symbol, name, exchange }) => ({ symbol, name, exchange }));
    const lookup = withDeadline(searchTimeout, signal);
    const found = await complete(
      settings,
      keys.qwen,
      'Search for a fresh quote source for each listing. Prefer the Nasdaq market-activity stock page for US listings, or its exact CNBC or Yahoo Finance quote page. Return {"links":[{"symbol":"...","url":"https://..."}]}. Do not return prices. ' +
        JSON.stringify(list),
      'links', lookup.signal,
    ).catch(() => null).finally(lookup.dispose);
    if (Array.isArray(found?.links)) {
      await mapLimit(unresolved, 3, async (item) => {
        const link = found.links.find((x: { symbol?: string }) => x?.symbol === item.symbol)?.url;
        if (typeof link !== 'string') return;
        try {
          const url = new URL(link);
          const path = url.pathname.replace(/\/$/, '');
          let verified: Quote | null = null;
          if (
            url.protocol === 'https:' &&
            ['nasdaq.com', 'www.nasdaq.com'].includes(url.hostname) &&
            path.toLowerCase() === '/market-activity/stocks/' + item.symbol.toLowerCase()
          ) {
            const json = JSON.parse(
              await request(
                'https://api.nasdaq.com/api/quote/' +
                  encodeURIComponent(item.symbol) +
                  '/info?assetclass=stocks',
                { signal, headers: { Accept: 'application/json', 'User-Agent': 'Signal.ai/1.0' } },
              ),
            );
            if (json.data) verified = parseNasdaq(json.data, item, Date.now());
          }
          if (
            url.protocol === 'https:' &&
            ['finance.yahoo.com', 'uk.finance.yahoo.com'].includes(url.hostname) &&
            path === '/quote/' + yahooSymbol(item.symbol)
          )
            verified = await yahoo(item, signal);
          if (
            url.protocol === 'https:' &&
            ['www.cnbc.com', 'cnbc.com'].includes(url.hostname) &&
            path === '/quotes/' + item.symbol
          ) {
            const row = (await fetchListings([item.symbol], false, signal))[0];
            if (row && sameQuoteVenue(row.listing.exchange, item.exchange) && row.listing.currency === item.currency)
              verified = row.quote;
          }
          const best = prefer(item, quotes[item.symbol], verified);
          if (best) quotes[item.symbol] = best;
        } catch {
          /* Preserve the timestamp of the best verified observation. */
        }
      });
    }
  }
  // The free Alpha endpoint supplies a dated US close when no usable trade is available.
  for (const item of ordered) {
    checkActive(signal);
    const current = quotes[item.symbol];
    if (
      !keys.alpha ||
      item.currency !== 'USD' ||
      !usQuoteVenue(item.exchange) ||
      freshDailyCheck(current, Date.now()) ||
      (current && Date.now() - current.at < 86400000)
    )
      continue;
    try {
      const data = await alphaData('GLOBAL_QUOTE', item.symbol, keys.alpha);
      const best = prefer(
        item,
        current,
        parseAlpha(data['Global Quote'] as Record<string, string>, item, Date.now()),
      );
      if (best) quotes[item.symbol] = best;
    } catch {
      break;
    }
  }
  await addExtendedQuotes(ordered, quotes, Date.now(), signal, readYahooQuotePage);
  checkActive(signal);
  return quotes;
}
