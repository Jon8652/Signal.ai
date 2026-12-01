import type { NewsMode, Story } from './domain';
import { mapLimit } from './http.ts';
import { publisherUrl, recentArticle, sourcePriority, type ArticleDetail } from './openNews.ts';
import { nearbyEvent, sameEvent } from './newsPolicy.ts';

type Sources = {
  search: () => Promise<string[]>;
  open: (url: string) => Promise<ArticleDetail | null>;
  classify?: (articles: ArticleDetail[]) => Promise<unknown>;
};

export async function alternativeCoverage(story: Story, mode: NewsMode, cached: Story[], sources: Sources): Promise<ArticleDetail[]> {
  const original = publisherUrl(story.url, mode);
  if (!original) return [];
  const host = (url: URL) => url.hostname.replace(/^www\./, '').replace(/^twitter\.com$/, 'x.com');
  const fromOtherOutlet = (url: string) => {
    const candidate = publisherUrl(url, mode);
    if (!candidate) return false;
    const a = host(original), b = host(candidate);
    return a !== b && !a.endsWith('.' + b) && !b.endsWith('.' + a);
  };
  const fromCache = cached.filter((s) => !s.access && sameEvent(story, s)).map((s) => s.url);
  const fromSearch = await sources.search().catch(() => []);
  const urls = [...new Set([...fromCache, ...fromSearch])].filter(fromOtherOutlet).slice(0, 10);
  const checked = await mapLimit(urls, 3, (url) => sources.open(url).catch(() => null));
  const now = Date.now();
  const currentBrief = mode !== 'strict' && recentArticle(story.published, now, mode);
  const open = checked.filter((d): d is ArticleDetail => !!d && !d.story.access && !!d.excerpt.trim() &&
    fromOtherOutlet(d.story.url) && nearbyEvent(story, d.story) &&
    (!currentBrief || recentArticle(d.story.published, now, mode)));
  if (!open.length) return [];
  const ids = await sources.classify?.(open).catch(() => null);
  const related = Array.isArray(ids) ? open.filter((_, i) => ids.includes(i)) : open.filter((d) => sameEvent(story, d.story));
  related.sort((a, b) => {
    const newest = b.story.published - a.story.published;
    const priority = sourcePriority(b.story.url) - sourcePriority(a.story.url);
    return mode === 'strict' ? priority || newest : newest || priority;
  });
  const seen = new Set<string>();
  return related.filter((d) => {
    const outlet = host(new URL(d.story.url));
    if (seen.has(outlet)) return false;
    seen.add(outlet);
    return true;
  }).slice(0, 3);
}
