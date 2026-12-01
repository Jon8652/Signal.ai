import { examples, type Listing } from './domain';
import { request } from './http';
import { fetchListings } from './marketData';
import { alphaData } from './alpha';

function localCode(s: string) {
  const markets: Record<string, string> = {
    DE: 'DE',
    PA: 'FR',
    AS: 'NL',
    MI: 'IT',
    BR: 'BE',
    MC: 'ES',
    L: 'UK',
    DEX: 'DE',
    PAR: 'FR',
    AMS: 'NL',
    MIL: 'IT',
    LON: 'UK',
  };
  return s.toUpperCase().replace(/\.([A-Z]+)$/, (all, x) => (markets[x] ? '-' + markets[x] : all));
}
export async function searchListings(input: string, alpha: string) {
  const raw = input.trim(),
    q = raw.toUpperCase();
  if (!q || raw.length > 70) return [];
  const seeds = examples
    .filter((x) => x.symbol === q || x.name.toUpperCase().includes(q))
    .map((x) => x.symbol);
  const direct = /^[A-Z0-9.:-]{1,24}$/.test(q) ? [localCode(q)] : [];
  const confirm = async (symbols: string[]) =>
    (await fetchListings([...new Set(symbols)].slice(0, 15), false)).map((r) => r.listing);
  const matches: Listing[] = await confirm([...direct, ...seeds]).catch(() => []);
  if (matches.length) return matches;
  let candidates: string[] = [];
  try {
    const json = JSON.parse(
      await request(
        'https://query1.finance.yahoo.com/v1/finance/search?newsCount=0&quotesCount=8&q=' +
          encodeURIComponent(raw),
      ),
    );
    candidates = (json.quotes || [])
      .filter((x: { quoteType: string }) => ['EQUITY', 'ETF'].includes(x.quoteType))
      .map((x: { symbol: string }) => localCode(x.symbol));
  } catch {}
  if (!candidates.length && alpha) {
    const res = await alphaData('SYMBOL_SEARCH', raw, alpha);
    candidates = Array.isArray(res.bestMatches)
      ? res.bestMatches.map((x: Record<string, string>) => localCode(x['1. symbol']))
      : [];
  }
  return confirm(candidates);
}
