import { XMLParser } from 'fast-xml-parser';
import type { Listing, NewsMode } from './domain';
import { editorialTitle, plainText, publisherUrl, recentArticle, publisherOwnsFeed, syndicatedCreditAllowed, type NewsHint } from './openNews.ts';
import { parseResponse } from './http.ts';
import { yahooSymbol } from './quotes.ts';
import { companyIdentity } from './companyNews.ts';

const parser = new XMLParser({ ignoreAttributes: false, processEntities: false });
export function feedCandidates(xml: string, now = Date.now(), feedUrl?: string, mode: NewsMode = 'strict'): NewsHint[] {
  const channel = parser.parse(xml)?.rss?.channel;
  if (!channel) throw Error('News feed unavailable');
  const rows = Array.isArray(channel.item) ? channel.item : channel.item ? [channel.item] : [];
  const found: NewsHint[] = [];
  for (const row of rows) {
    const title = plainText(String(row.title || ''));
    const categories = [row.category].flat().map((value) => typeof value === 'string' ? value : value?.['#text']);
    if (categories.some((value) => /^(?:diary|sponsored(?: content)?|advertorial)$/i.test(value || '') ||
        (mode === 'strict' && /^(?:opinion|commentary)$/i.test(value || '')))) continue;
    const stamp = String(row.pubDate || '');
    // Investing.com emits UTC without an offset. Hermes and the phone's local
    // time zone otherwise disagree about these stories around the 48-hour cutoff.
    const investingUtc = feedUrl?.startsWith('https://www.investing.com/rss/') && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(stamp);
    const published = Date.parse(investingUtc ? stamp.replace(' ', 'T') + 'Z' : stamp);
    if (!title || !editorialTitle(title, mode) || !recentArticle(published, now, mode)) continue;
    try {
      const link = new URL(String(row.link).replace(/&amp;/g, '&'));
      // A search feed can name its destination explicitly. Never publish the intermediary.
      const destination = link.hostname === 'www.bing.com' && link.pathname === '/news/apiclick.aspx'
        ? link.searchParams.get('url') : link.href;
      const url = destination && publisherUrl(destination, mode);
      if (!url) continue;
      const firstParty = !!feedUrl && publisherOwnsFeed(url, feedUrl, mode);
      const summary = typeof row.description === 'string' ? plainText(row.description).slice(0, 650) : '';
      const credit = firstParty && url.hostname.endsWith('nasdaq.com') && typeof row['dc:creator'] === 'string'
        ? plainText(row['dc:creator']).slice(0, 100) : '';
      if (credit && !syndicatedCreditAllowed(credit, mode)) continue;
      found.push({ title, published, url: url.href, ...(firstParty ? { publisherFeed: feedUrl } : {}),
        ...(summary ? { summary } : {}), ...(credit ? { credit } : {}) });
    } catch { /* A feed can include malformed links. */ }
  }
  return found;
}

export function parseFeed(xml: string, now: number, url: string, mode: NewsMode, signal?: AbortSignal) {
  // Even a medium-sized RSS response runs XML parsing and URL/source validation
  // for dozens of articles. Schedule these one at a time between interactions.
  return parseResponse(xml, feed => feedCandidates(feed, now, url, mode), signal, 16000);
}
type SearchRow = { title?: string; link?: string; publisher?: string; type?: string; providerPublishTime?: number; relatedTickers?: string[] };
export async function tickerNews(listing: Listing, mode: NewsMode, read: (url: string) => Promise<string>, now = Date.now(), signal?: AbortSignal) {
  const symbol = yahooSymbol(listing.symbol);
  const nasdaq = 'https://www.nasdaq.com/feed/rssoutbound?symbol=' + encodeURIComponent(listing.symbol);
  const issuer = companyIdentity(listing);
  const issuerSymbols = issuer.listings ?? [symbol];
  async function fromYahoo(query: string) {
    const yahoo = 'https://query1.finance.yahoo.com/v1/finance/search?q=' + encodeURIComponent(query) + '&quotesCount=0&newsCount=20';
    const data = await parseResponse(await read(yahoo), JSON.parse, signal);
    if (!Array.isArray(data.news)) throw Error('Ticker news unavailable');
    return (data.news as SearchRow[]).flatMap((row): NewsHint[] => {
      if (row?.type !== 'STORY' || typeof row.title !== 'string' || typeof row.link !== 'string') return [];
      const url = publisherUrl(row.link, mode);
      const title = plainText(row.title);
      const published = Number(row.providerPublishTime) * 1000;
      const credit = typeof row.publisher === 'string' ? plainText(row.publisher).slice(0, 100) : '';
      if (!url || !title || !recentArticle(published, now, mode) || !editorialTitle(title, mode) || (credit && !syndicatedCreditAllowed(credit, mode))) return [];
      const tickerScoped = Array.isArray(row.relatedTickers) && row.relatedTickers.some((t) => issuerSymbols.includes(t));
      // Providers sometimes tag an article only to a different share class, or omit
      // the issuer's ticker altogether. The publisher's article is still checked.
      if (!tickerScoped && !issuer.matches(title)) return [];
      return [{ title, published, url: url.href, tickerScoped, ...(publisherOwnsFeed(url, yahoo, mode) ? { publisherFeed: yahoo, credit } : {}) }];
    });
  }
  const channels = [fromYahoo(symbol)];
  if (issuer.localSymbol && issuer.localSymbol !== symbol) channels.push(fromYahoo(issuer.localSymbol));
  if (listing.currency === 'USD' && /^[A-Z0-9.-]+$/.test(listing.symbol))
    channels.push(read(nasdaq).then(rss => parseFeed(rss, now, nasdaq, mode, signal)));
  const results = await Promise.allSettled(channels);
  if (results.every((r) => r.status === 'rejected')) throw Error('Ticker news unavailable');
  const found = new Map<string, NewsHint>();
  for (const result of results) {
    if (result.status !== 'fulfilled') continue;
    for (const hint of result.value) if (!found.has(hint.url) || hint.tickerScoped) found.set(hint.url, hint);
  }
  return [...found.values()];
}

export function yahooHeadlines(listings: Listing[]) {
  const symbols = new Set(listings.flatMap((item) => {
    const local = companyIdentity(item).localSymbol;
    return local ? [yahooSymbol(item.symbol), local] : [yahooSymbol(item.symbol)];
  }));
  // This separate Yahoo syndication feed covers several tickers in one request.
  const query = [...symbols].join(',') || '^GSPC,^STOXX50E';
  return 'https://feeds.finance.yahoo.com/rss/2.0/headline?s=' + encodeURIComponent(query) + '&region=US&lang=en-US';
}
