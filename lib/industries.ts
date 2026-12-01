import type { Listing } from './domain.ts';
import { mapLimit, request, withDeadline } from './http.ts';
import { matchesYahooListing, yahooSymbol } from './quotes.ts';

type Store = {
  multiGet: (keys: string[]) => Promise<readonly (readonly [string, string | null])[]>;
  multiSet: (pairs: [string, string][]) => Promise<void>;
};
type Cached = { at: number; industry: string | null };
export type Industries = Record<string, string>;
const day = 86400000;
function industryName(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 90 && /\p{L}/u.test(value) &&
    !/[<>\n\r]/.test(value) && !/^(unknown|n\/?a|not available|unclassified)$/i.test(value);
}
export function industryProfileUrl(item: Listing) {
  return 'https://finance.yahoo.com/quote/' + encodeURIComponent(yahooSymbol(item.symbol)) + '/profile/';
}

// Company profiles change far less often than prices. Read them only for a portfolio
// question. Keep old verified labels usable if the provider is temporarily unreachable.
export async function loadIndustries(listings: Listing[], store: Store, signal?: AbortSignal,
  read: (url: string, signal: AbortSignal) => Promise<string> = (url, signal) => request(url, { signal }), now = Date.now()): Promise<Industries> {
  if (!listings.length) return {};
  const key = (i: Listing) => '@signal/personal-v1/industry/' + [i.symbol, i.exchange, i.currency].map(encodeURIComponent).join('/');
  const saved = new Map(await store.multiGet(listings.map(key)).catch(() => []));
  const result: Industries = {};
  const pending = listings.filter((item) => {
    try {
      const entry: Cached = JSON.parse(saved.get(key(item)) || 'null');
      if (!entry || !Number.isFinite(entry.at) || entry.at > now) return true;
      if (industryName(entry.industry)) result[item.symbol] = entry.industry;
      return now - entry.at >= (result[item.symbol] ? 30 * day : day);
    } catch { return true; }
  });
  if (!pending.length) return result;
  const until = withDeadline(3500, signal);
  const writes: [string, string][] = [];
  try {
    await mapLimit(pending, 4, async (item) => {
      if (until.signal.aborted) return;
      try {
        const url = 'https://query1.finance.yahoo.com/v1/finance/search?quotesCount=8&newsCount=0&q=' + encodeURIComponent(yahooSymbol(item.symbol));
        const data = JSON.parse(await read(url, until.signal));
        if (!Array.isArray(data.quotes)) return;
        // Search may return leveraged ETFs, other exchanges and similarly named issuers.
        // Some search rows omit currency; an exact symbol and venue still identify the listing.
        const row = data.quotes.find((q: Record<string, unknown>) => q && matchesYahooListing(q.symbol, q.currency ?? item.currency, q.exchange, item));
        if (!row) return;
        const industry = industryName(row.industryDisp) ? row.industryDisp : row.industry;
        if (row.quoteType === 'EQUITY' && industryName(industry)) result[item.symbol] = industry;
        else delete result[item.symbol];
        writes.push([key(item), JSON.stringify({ at: now, industry: result[item.symbol] ?? null })]);
      } catch { /* Keep a previously verified industry on transient errors. */ }
    });
    if (writes.length) await store.multiSet(writes).catch(() => {});
    return result;
  } finally { until.dispose(); }
}
