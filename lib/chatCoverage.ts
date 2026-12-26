import type { Listing, NewsMode, Snapshot, Story } from './domain.ts';
import { closeNews, usMarketStory, type CloseSession } from './closeRecap.ts';
import { pageKey } from './chatSources.ts';
import { recentArticle } from './openNews.ts';

export type NewsQuery = {
  kind: 'company' | 'portfolio' | 'market' | 'close';
  listings: Listing[];
  topic?: string;
  session?: CloseSession;
  movers?: string[];
  drivers?: string[];
};
export type Progress = (message: string) => void;
export const savedChatStories = (snapshot: Snapshot, mode: NewsMode) =>
  snapshot.history.filter(b => (b.newsMode ?? 'strict') === mode).slice(0, 3).flatMap(b => b.stories);

// Only public subjects go into search requests. Never pass the user's raw
// question, chat history, portfolio amounts or cost basis to a search tool.
const subjects: [string, RegExp][] = [
  ['earnings', /\b(earnings|guidance|quarterly|results|revenue|profit|margins?|EPS)\b/i],
  ['interest rates', /\b(fed|federal reserve|FOMC|rate[s]?|monetary policy|ECB|central bank)\b/i],
  ['inflation', /\b(inflation|CPI|PPI|PCE)\b/i],
  ['employment', /\b(payrolls?|jobs|labou?r market|employment|unemployment)\b/i],
  ['trade policy', /\b(tariffs?|trade war|trade policy|export (controls?|ban|restrictions?))\b/i],
  ['artificial intelligence', /\b(AI|artificial intelligence|data cent(?:er|re)s?|GPU[s]?)\b/i],
  ['oil', /\b(oil|crude|OPEC|Brent)\b/i],
  ['acquisitions', /\b(acquisitions?|mergers?|takeover|buyout|acquire[sd]?)\b/i],
  ['legal proceedings', /\b(lawsuits?|litigation|court|antitrust|sued|ruling)\b/i],
  ['deliveries', /\b(deliveries|vehicle sales|production figures)\b/i],
  ['dividends', /\b(dividends?|payouts?)\b/i],
  ['analyst ratings', /\b(upgrades?|downgrades?|analysts?|price targets?)\b/i],
];
export const newsTopic = (question: string) => subjects.find(([, pattern]) => pattern.test(question))?.[0];
const hour = 3600000;

export function chatCoverage(query: NewsQuery, candidates: Story[], mode: NewsMode, topics = '', now = Date.now()) {
  const { listings, session, kind } = query;
  if (session) {
    const stories = closeNews(candidates, listings, topics, session);
    const wraps = stories.filter(s => s.symbol === 'Market' && usMarketStory(s));
    const enough = wraps.length >= 2 && wraps.some(s => s.published >= session.closeAt - 2 * hour);
    return { stories, gap: enough ? undefined : query };
  }

  const specific = subjects.find(([name]) => name === query.topic)?.[1];
  const matches = (s: Story) => !specific || specific.test(s.title + ' ' + (s.summary || ''));
  const symbols = new Set(listings.map(row => row.symbol));
  const seen = new Set<string>();
  const stories = candidates.filter(s => recentArticle(s.published, now, mode) &&
    (kind === 'market' ? s.symbol === 'Market' : symbols.has(s.symbol)))
    .sort((a, b) => Number(matches(b)) - Number(matches(a)) || b.published - a.published)
    .filter(s => {
      const url = pageKey(s.url), title = s.title.trim().toLowerCase();
      if (seen.has(url) || seen.has(title)) return false;
      seen.add(url); seen.add(title); return true;
    });

  // The time the brief was opened says nothing about whether it answers this
  // question. Check publication dates, subject and issuer coverage instead.
  const current = stories.filter(s => matches(s) && now - s.published <= 48 * hour);
  const sufficient = (rows: Story[]) => rows.some(s => now - s.published <= 12 * hour) &&
    (rows.length >= 2 || rows.some(s => !s.access && (s.summary?.length || 0) >= 120));
  if (kind === 'market') {
    const enough = sufficient(current.filter(s => specific || usMarketStory(s)));
    return { stories, gap: enough ? undefined : query };
  }
  if (kind === 'portfolio') {
    const covered = new Set(current.map(row => row.symbol));
    if (query.drivers?.length) {
      const missing = query.drivers.flatMap(symbol => listings.filter(l => l.symbol === symbol && !covered.has(symbol)));
      if (missing.length) return { stories, gap: { ...query, listings: missing } };
    }
    if (covered.size >= Math.min(3, listings.length) && sufficient(current)) return { stories, gap: undefined };
  }
  const missing = listings.filter(item => kind === 'portfolio'
    ? !current.some(s => s.symbol === item.symbol) : !sufficient(current.filter(s => s.symbol === item.symbol)));
  return { stories, gap: missing.length ? { ...query, listings: missing } : undefined };
}
