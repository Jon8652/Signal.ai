import type { Brief, Story } from './domain';
import { pageKey } from './chatSources.ts';

export function headlineKey(story: Pick<Story, 'title' | 'publisher'>) {
  const clean = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]+/gu, ' ').trim();
  const publishers = (story.publisher || '').split(/\s+via\s+/i).map(clean);
  const parts = story.title.split(/\s+[–—|-]\s+|\s*\|\s*/);
  while (parts.length > 1 && publishers.includes(clean(parts[parts.length - 1]))) parts.pop();
  return clean(parts.join(' '));
}

function storyTracker() {
  const pages = new Set<string>(), headlines = new Set<string>();
  return (story: Story) => {
    const headline = headlineKey(story), page = pageKey(story.url);
    const fresh = !(page && pages.has(page)) && !headlines.has(headline);
    if (page) pages.add(page);
    headlines.add(headline);
    return fresh;
  };
}

export function watchInsights(brief: Brief) {
  const fresh = storyTracker();
  return (brief.insights || []).filter(insight => fresh(insight.article));
}

export function briefSections(brief: Brief, symbols: string[]) {
  const broad = brief.newsMode === 'normal' || brief.newsMode === 'flexible';
  const freshMarket = storyTracker();
  for (const insight of brief.insights || []) freshMarket(insight.article);
  const bySymbol = new Map<string, Story[]>();
  for (const story of brief.stories) {
    const section = bySymbol.get(story.symbol);
    if (section) section.push(story);
    else bySymbol.set(story.symbol, [story]);
  }
  const seen = new Set<string>();
  return symbols.map((symbol) => {
    const limit = symbol === 'Market' ? 4 : 2;
    const section = bySymbol.get(symbol) ?? [];
    if (broad) section.sort((a, b) => b.published - a.published);
    const stories = symbol === 'Market' ? section.filter(freshMarket) : section;
    let preview: Story[];
    let more: Story[] = [];
    if (broad) {
      // Look through the whole issuer section before reusing coverage shown above.
      // A shared headline is still available when it is all we have for this issuer.
      const unseen = stories.filter((story) => !seen.has(story.title));
      const shared = stories.filter((story) => seen.has(story.title));
      preview = [...unseen, ...shared].slice(0, limit);
      more = stories.filter((story) => !preview.includes(story));
    } else {
      preview = stories.slice(0, limit).filter((story) => !seen.has(story.title));
    }
    preview.forEach((story) => seen.add(story.title));
    return { symbol, preview, more, coveredAbove: section.length > 0 && preview.length === 0 };
  });
}
