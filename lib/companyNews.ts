import type { Brief, Listing, NewsMode, Story } from './domain';
import { uniqueHeadlines } from './evidence.ts';
import { editorialTitle, publisherUrl, recentArticle, syndicatedCreditAllowed } from './openNews.ts';

const finance = /\b(?:stock|shares?|shareholders?|earnings|revenue|dividends?|quarterly results|guidance|investors?|buyback|ceo|ipo|profit|acquisition)\b/i;
type Profile = {
  issuer: string; brand: RegExp; sector: RegExp; searchTerms: string[]; namesake?: RegExp;
  aliases?: string[]; listings?: string[]; localSymbol?: string; newsQuery?: string; unrelated?: RegExp;
};
const profiles: Record<string, Profile> = {
  NIO: {
    issuer: 'NIO Inc', brand: /\b(?:NIO|Nio)\b/g,
    sector: /\b(?:evs?|automaker|carmaker|electric (?:car|vehicle)s?|deliveries|battery swap(?:ping)?|onvo|firefly ev|es[678]|et[579])\b/i,
    searchTerms: ['electric vehicles', 'deliveries'],
    namesake: /^(?:[\s–/-]*(?:SnO2|NiO|nanocomposite|nanoparticle)|\s+(?:Strategic Metals|Capital|Corp)\b)/i,
  },
  META: {
    issuer: 'Meta Platforms', brand: /\bMeta\b/g, sector: /\b(?:facebook|instagram|whatsapp|zuckerberg|threads|reality labs)\b/i,
    searchTerms: ['Facebook', 'Instagram'], namesake: /^[ -](?:analys[ie]s|analysis|review|study|materials?)\b/i,
  },
  SOFI: {
    issuer: 'SoFi Technologies', brand: /\b(?:SoFi|SOFI|Sofi)\b/g, sector: /\b(?:fintech|banking|deposits|loans?|lending|borrowers?)\b/i,
    searchTerms: ['fintech', 'lending'], namesake: /^\s+stadium\b/i,
  },
  BYDDY: {
    issuer: 'BYD Company', brand: /\bBYD\b/g, sector: /\b(?:evs?|automaker|electric|hybrid|cars?|batteries|deliveries|vehicles?|sales|Fang Cheng Bao|Denza|Yangwang)\b/i,
    searchTerms: ['automaker', 'electric vehicles'], listings: ['BYDDY', 'BYDDF', '1211.HK', '002594.SZ'], localSymbol: '002594.SZ',
  },
  XIACY: {
    issuer: 'Xiaomi Corporation', brand: /\bXiaomi\b/gi,
    sector: /\b(?:smartphones?|handsets?|electronics|EVs?|vehicles?|deliveries|automak\w*|Redmi|HyperOS|SU7|YU7|shipments?|sales|launch\w*|India|chipsets?)\b/i,
    searchTerms: ['earnings', 'deliveries'], newsQuery: 'Xiaomi business', listings: ['XIACY', 'XIACF', '1810.HK'], localSymbol: '1810.HK',
  },
  GOOGL: {
    issuer: 'Alphabet Inc', brand: /\b(?:Alphabet|Google)\b/gi, aliases: ['Google'],
    sector: /\b(?:Google|Alphabet|Gemini|Waymo|YouTube|antitrust|DeepMind|cloud|data cent(?:er|re)s?|AI|ads?|advertising|search engine|acqui\w+|partnership|lawsuit|regulator\w*)\b/i,
    searchTerms: ['Google', 'earnings'], newsQuery: 'Alphabet Google stock', listings: ['GOOGL', 'GOOG'],
    namesake: /^\s+(?:soup|letters?|books?|songs?|puzzle|worksheet)\b/i,
  },
  IREN: {
    issuer: 'IREN Limited', brand: /\b(?:IREN|Iris Energy)\b/gi, aliases: ['Iris Energy'],
    sector: /\b(?:AI|GPUs?|cloud|data cent(?:er|re)s?|bitcoin|mining|compute|contracts?|hyperscale\w*|rentals?)\b/i,
    unrelated: /\b(?:Iren S\.?\s*p\.?\s*A\b|Italian utilit\w*|Iren Ambiente|IREN\.MI|Borsa Italiana)\b/i,
    searchTerms: ['data centers', 'bitcoin'], newsQuery: 'IREN stock',
  },
  RKLB: {
    issuer: 'Rocket Lab USA', brand: /\bRocket Lab\b/g, sector: /\b(?:launch(?:es|ed)?|spacecraft|satellites?|orbit|electron|neutron|contracts?)\b/i,
    searchTerms: ['Electron', 'spacecraft'],
  },
};
profiles.BYDDF = profiles.BYDDY;
profiles.XIACF = profiles.XIACY;
profiles.GOOG = profiles.GOOGL;

function words(value: string) {
  return value.normalize('NFKC').toLowerCase().replace(/[^a-zà-ž0-9]+/g, ' ').trim();
}
// A publisher headline is compared with every tracked issuer. Normalize it and
// identify publisher-wide exclusions once, before running issuer-specific checks.
function prepareNewsText(raw: string) {
  const source = raw.normalize('NFKC');
  const exclusions = Array.from(raw.matchAll(/\bnot\s+([\p{L}][\p{L} '-]{0,35})[.!?](?=\s|$)/giu), match => match[1].trim());
  const generic = /\b(?:market report|forecast to \d{4}|market size)\b.*\b(?:featuring profiles|key players|key companies)\b/i.test(raw) ||
    (/\b(?:vs\.?|versus)\s/i.test(raw) && /\b(?:specifications|camera|battery life|specs comparison)\b/i.test(raw));
  return { raw, source, normalized: ' ' + words(source) + ' ', exclusions, generic };
}
export function createNewsTextCache() {
  const cache = new Map<string, ReturnType<typeof prepareNewsText>>();
  return (raw: string) => {
    let text = cache.get(raw);
    if (!text) {
      text = prepareNewsText(raw);
      cache.set(raw, text);
    }
    return text;
  };
}
function escapePattern(value: string) {
  return value.replace(/[.*+?^{}$()|[\]\\]/g, '\\$&');
}
function quoteTerm(value: string) {
  return '"' + value.replace(/["\r\n]/g, ' ').trim() + '"';
}

export function companyIdentity(listing: Listing, prepare = prepareNewsText) {
  const ticker = listing.symbol.replace(/-(DE|FR|NL|IT|BE|ES|UK)$/i, '').toUpperCase();
  const profile = listing.symbol === ticker ? profiles[ticker] : undefined;
  const issuer = listing.name.replace(/\s*[,(-]?\s+(?:(?:sponsored\s+)?ADR\b|class [A-Z]\b|ordinary shares\b).*$/i, '').trim();
  // Strip only legal endings. Words such as "Platforms" and "Technologies" distinguish issuers.
  const base = issuer.replace(/(?:[ ,]+(?:incorporated|corporation|company|limited|inc|corp|co|ltd|plc|ag|se|n\.?v|s\.?a)\.?)+$/i, '').trim() || issuer;
  const company = profile?.issuer ?? issuer;
  const names = new Set([issuer, company, ...(profile?.aliases ?? [])].map(words).filter((n) => n.includes(' ')));
  if (base.includes(' ') && !profile) names.add(words(base));
  if (ticker === 'RKLB') names.delete('rocket lab');
  const venue = /^(OTC|PNK|OQB|OQX)/i.test(listing.exchange) ? '(?:OTC(?:MKTS|PK|QX|QB)?|PINK)' : escapePattern(listing.exchange);
  const qualified = new RegExp('(?:\\$|\\b' + venue + '\\s*:\\s*)' + escapePattern(ticker) + '(?!\\w|[.-]\\w)', 'i');
  const tickerWithContext = new RegExp('\\b' + escapePattern(ticker) + "(?:['’]s)?\\s+(?:[Ss]tock\\b|[Ss]hares\\b|[Ee]arnings\\b)");
  const distinctive = /^(broadcom|nvidia)$/i.test(base);
  const brand = profile?.brand ?? new RegExp('\\b' + escapePattern(base) + '\\b', 'gi');
  const terms = [company, listing.exchange + ':' + ticker].map(quoteTerm);
  const contextTerms = ['stock', 'earnings', ...(profile?.searchTerms ?? [])].map(quoteTerm);
  terms.push('(' + quoteTerm(base) + ' (' + contextTerms.join(' OR ') + '))');
  function matchesText({ source, normalized }: ReturnType<typeof prepareNewsText>) {
    if (qualified.test(source)) return true;
    if (profile?.unrelated?.test(source)) return false;
    if (ticker.length >= 3 && tickerWithContext.test(source)) return true;
    for (const name of names) if (normalized.includes(' ' + name + ' ')) return true;
    if (!base) return false;
    brand.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = brand.exec(source)) !== null) {
      const after = source.slice(match.index + match[0].length);
      if (profile?.namesake?.test(after)) continue;
      const nearby = source.slice(Math.max(0, match.index - 70), match.index + match[0].length + 85);
      const context = nearby.replace(match[0], '');
      if (distinctive || (profile && (finance.test(context) || profile.sector.test(context)))) return true;
      if (profile && /^(?:['’]s)?\s+(?:faces|acquires|launches|reports|invests|unveils|secures|rallies|jumps|soars|surges|slides|wins)\b/i.test(after)) return true;
      // Common one-word names need an action or market reference tied directly to the name.
      if (!profile && base.length >= 3 &&
          /^(?:['’]s)?\s+(?:shares?|stock|earnings|ceo|investors?|launches|announces|acquires|unveils|reports|raises|cuts|partners)\b/i.test(after)) return true;
    }
    return false;
  }
  function matches(rawTitle: string, summary?: string) {
    const title = prepare(rawTitle);
    // "Not Nvidia. Not Alphabet. This other stock..." and shopping comparisons
    // mention an issuer as a foil but do not report a development at the company.
    if (title.generic) return false;
    for (const subject of title.exclusions) {
      brand.lastIndex = 0;
      if (brand.test(subject)) return false;
    }
    if (profile?.unrelated?.test(title.raw) && !qualified.test(title.raw)) return false;
    return matchesText(title) || (!!summary && matchesText(prepare(summary)));
  }
  return { company, query: profile?.newsQuery ?? terms.join(' OR '), matches, newsQuery: profile?.newsQuery || base,
    aliases: profile?.aliases, listings: profile?.listings, localSymbol: profile?.localSymbol };
}

export function createBriefReviewer(listings: Listing[], mode: NewsMode) {
  const companies = new Map(listings.map((item) => [item.symbol, companyIdentity(item)]));
  const decisions = new WeakMap<Story, boolean>();
  function matches(story: Story) {
    if (!story.accessCheckedAt || !publisherUrl(story.url, mode) || !editorialTitle(story.title, mode) || !editorialTitle(story.publisher ?? '', mode)) return false;
    const credit = story.publisher?.match(/^(.+) via (?:Yahoo Finance|Nasdaq)$/i)?.[1];
    if (credit && !syndicatedCreditAllowed(credit, mode)) return false;
    const company = companies.get(story.symbol);
    return !company || company.matches(story.title, story.summary);
  }
  function keep(story: Story, asOf: number) {
    if (mode !== 'strict' && !recentArticle(story.published, asOf, mode)) return false;
    const cached = decisions.get(story);
    if (cached !== undefined) return cached;
    const allowed = matches(story);
    decisions.set(story, allowed);
    return allowed;
  }
  return (history: Brief[], now: number) => history.filter((brief) => (brief.newsMode ?? 'strict') === mode).map((brief, index) => {
    const asOf = index > 0 && Number.isFinite(brief.checked) ? brief.checked : now;
    const stories = brief.stories.filter((s) => keep(s, asOf));
    if (mode !== 'strict') stories.sort((a, b) => b.published - a.published);
    const insights = brief.insights?.filter((insight) => keep(insight.article, asOf));
    if (stories.length === brief.stories.length && stories.every((s, i) => s === brief.stories[i]) &&
        insights?.length === brief.insights?.length) return brief;
    const coverage = { ...brief.coverage };
    const kept = new Set(stories.map((s) => s.symbol));
    for (const story of brief.stories) {
      if (!kept.has(story.symbol) && coverage[story.symbol] === 'Verified') coverage[story.symbol] = 'No new verified headlines';
    }
    return { ...brief, stories, insights, coverage };
  });
}

export function reviewSavedBriefs(history: Brief[], listings: Listing[], mode: NewsMode = 'strict', now = Date.now()) {
  return createBriefReviewer(listings, mode)(history, now);
}

export function broaderNewsPreview(current: Brief | undefined, candidates: Brief[], listings: Listing[], mode: NewsMode, now = Date.now()) {
  const allowed = mode === 'flexible' ? ['normal', 'strict'] : mode === 'normal' ? ['strict'] : [];
  const sources = candidates.filter(b => allowed.includes(b.newsMode ?? 'strict') && b.checked > (current?.checked ?? 0) && b.checked <= now)
    .sort((a, b) => b.checked - a.checked);
  const tracked = new Set(['Market', ...listings.map(item => item.symbol)]);
  const review = createBriefReviewer(listings, mode);
  const accepted = sources.map(b => review([{ ...b, newsMode: mode }], now)[0])
    .map(b => ({ ...b, stories: b.stories.filter(s => tracked.has(s.symbol)) })).filter(b => b.stories.length);
  if (!accepted.length) return current;
  const prior = current ? review([current], now)[0]?.stories ?? [] : [];
  const stories = uniqueHeadlines([...accepted.flatMap(b => b.stories), ...prior].sort((a,b) => b.published - a.published), true);
  return { day: accepted[0].day, checked: accepted[0].checked, newsMode: mode, stories, curated: false, savedPreview: true,
    coverage: Object.fromEntries(stories.map(s => [s.symbol, 'Verified'])) } satisfies Brief;
}
