import type { NewsMode, Story } from './domain';
import { sourcePriority } from './openNews.ts';

export type Insight = { topic: string; article: Story; followUp: string };
export function uniqueHeadlines(stories: Story[], broad: boolean) {
  const urls = new Set<string>(), titles = new Set<string>();
  const clean = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]+/gu, ' ').trim();
  return stories.filter((story) => {
    let title = story.title;
    if (broad) {
      const lastPipe = title.lastIndexOf('|');
      if (lastPipe > 0) {
        const suffix = clean(title.slice(lastPipe + 1));
        if (story.publisher.split(/\s+via\s+/i).some((p) => clean(p) === suffix)) title = title.slice(0, lastPipe);
      }
      title = clean(title);
    }
    const urlKey = story.symbol + '\n' + story.url, titleKey = story.symbol + '\n' + title;
    const duplicate = urls.has(urlKey) || titles.has(titleKey);
    urls.add(urlKey);
    titles.add(titleKey);
    return !duplicate;
  });
}
const themes = [
  {
    topic: 'Earnings and guidance',
    match: /\b(earnings|guidance|quarterly|profit|revenue|results)\b/i,
    followUp: 'Compare the reported results with management’s next guidance update.',
  },
  {
    topic: 'Capital and ownership',
    match: /\b(buyback|buybacks|repurchase|dividend|offering|issuance|financing|shareholders)\b/i,
    followUp: 'Check the filing for timing, share count and any conditions.',
  },
  {
    topic: 'Regulation and policy',
    match: /\b(tariffs?|regulat\w*|antitrust|sanctions?|legislation|lawsuit|ruling)\b/i,
    followUp: 'Track the decision date and which business lines the measure covers.',
  },
  {
    topic: 'Products and demand',
    match: /\b(launch\w*|deliveries|shipments?|orders?|contracts?|production|demand|sales)\b/i,
    followUp: 'Look for delivery milestones and subsequent evidence of demand.',
  },
  {
    topic: 'Rates and inflation',
    match: /\b(inflation|rates?|yields?|cpi|fed|ecb|central bank)\b/i,
    followUp: 'Compare the next economic release with the trend described in the report.',
  },
];
export function selectEvidence(stories: Story[], requested: unknown, mode: NewsMode = 'strict') {
  const ids = Array.isArray(requested)
    ? [
        ...new Set<number>(
          requested.filter(
            (n: unknown) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < stories.length,
          ),
        ),
      ]
    : [];
  const seen = new Set(ids);
  const ordered = [...ids.map((id) => stories[id]), ...stories.filter((_, i) => !seen.has(i))];
  if (mode !== 'strict') ordered.sort((a, b) => b.published - a.published || sourcePriority(b.url) - sourcePriority(a.url));
  const insights: Insight[] = [];
  for (const article of ordered) {
    const theme = themes.find(
      (t) => t.match.test(article.title) && !insights.some((x) => x.topic === t.topic),
    );
    if (theme) insights.push({ topic: theme.topic, article, followUp: theme.followUp });
    if (insights.length === 2) break;
  }
  return { ordered, insights, curated: ids.length > 0 };
}
