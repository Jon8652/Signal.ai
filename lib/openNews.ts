import type { NewsMode, Story } from './domain';
import { checkActive, parseResponse, withDeadline } from './http.ts';

// Strict accepts named newsrooms and primary sources. Normal and Flexible can
// verify further outlets from the article and its publishing metadata.
const publishers: Record<string, string> = {
  'bbc.com': 'BBC News', 'bbc.co.uk': 'BBC News', 'theguardian.com': 'The Guardian',
  'apnews.com': 'Associated Press', 'cnbc.com': 'CNBC',
  'ft.com': 'Financial Times', 'reuters.com': 'Reuters',
  'federalreserve.gov': 'Federal Reserve', 'sec.gov': 'SEC', 'ecb.europa.eu': 'European Central Bank',
  'bankofengland.co.uk': 'Bank of England',
  'investor.atmeta.com': 'Meta Investor Relations', 'investors.broadcom.com': 'Broadcom Investor Relations',
  'investors.sofi.com': 'SoFi Investor Relations', 'ir.nio.com': 'NIO Investor Relations',
  'investors.rocketlabcorp.com': 'Rocket Lab Investor Relations', 'nvidianews.nvidia.com': 'NVIDIA Newsroom',
  'investor.nvidia.com': 'NVIDIA Investor Relations',
  'ir.mi.com': 'Xiaomi Investor Relations', 'abc.xyz': 'Alphabet Investor Relations',
  'iren.com': 'IREN Investor Relations',
};
const listedPublishers: Record<string, string> = {
  'wsj.com': 'The Wall Street Journal', 'bloomberg.com': 'Bloomberg', 'barrons.com': 'Barron’s',
  'marketwatch.com': 'MarketWatch', 'morningstar.com': 'Morningstar', 'investors.com': 'Investor’s Business Daily',
  'seekingalpha.com': 'Seeking Alpha', 'finance.yahoo.com': 'Yahoo Finance', 'nasdaq.com': 'Nasdaq',
  'economist.com': 'The Economist', 'moneyweek.com': 'MoneyWeek', 'cityam.com': 'City AM',
  'telegraph.co.uk': 'The Telegraph', 'handelsblatt.com': 'Handelsblatt', 'lesechos.fr': 'Les Echos',
  'investir.lesechos.fr': 'Investir – Les Echos', 'ilsole24ore.com': 'Il Sole 24 Ore', 'expansion.com': 'Expansión',
  'focus.de': 'Focus Finanzen', 'tagesschau.de': 'Tagesschau Wirtschaft', 'finextra.com': 'Finextra',
  'eu-startups.com': 'EU-Startups', 'boerse.de': 'boerse.de', 'finanznachrichten.de': 'FinanzNachrichten.de',
};
// An edition of Yahoo Finance can carry the same syndicated article. A general
// Yahoo subdomain is a separate site. Navigation/quote pages are never articles.
const yahooFinance = /^(?:[a-z]{2}\.)?finance\.yahoo\.com$/;
const nonArticle = /^\/(?:quotes?|market-activity|screener|watchlists?|portfolio|authors?|profiles?|symbol|equities|calendar|analyst-ratings\/search)(?:\/|$)/i;
function strictOutlet(host: string) {
  if (Object.prototype.hasOwnProperty.call(publishers, host)) return publishers[host];
  if (Object.prototype.hasOwnProperty.call(listedPublishers, host)) return listedPublishers[host];
  if (yahooFinance.test(host)) return listedPublishers['finance.yahoo.com'];
}
const creditKey = (name: string) => name.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]/g, '');
const strictCredits = new Set([...Object.values(publishers), ...Object.values(listedPublishers),
  'WSJ', 'IBD', 'AP', 'Bloomberg News', 'The Associated Press', 'MarketWatch.com', 'Nasdaq.com', 'FT'].map(creditKey));
export function syndicatedCreditAllowed(credit: string, mode: NewsMode) {
  return editorialTitle(credit, mode) && (mode !== 'strict' || strictCredits.has(creditKey(credit)));
}
export const publicNewsFeeds = [
  'https://feeds.bbci.co.uk/news/business/rss.xml',
  'https://www.theguardian.com/business/rss',
  'https://www.cnbc.com/id/10001147/device/rss/rss.html',
  'https://www.ft.com/markets?format=rss',
  'https://www.nasdaq.com/feed/rssoutbound?category=Stocks',
  'https://feeds.content.dowjones.io/public/rss/mw_topstories',
  'https://www.bankofengland.co.uk/rss/news',
  'https://www.ecb.europa.eu/rss/press.html',
  'https://www.federalreserve.gov/feeds/press_monetary.xml',
];
const investingFeeds = [
  'https://www.investing.com/rss/news_25.rss',
  'https://www.investing.com/rss/news_356.rss',
  'https://www.investing.com/rss/news_1062.rss',
  'https://cnevpost.com/feed/',
];
const allNewsFeeds = [...publicNewsFeeds, ...investingFeeds];
export function feedsForMode(mode: NewsMode) {
  return mode === 'strict' ? publicNewsFeeds : allNewsFeeds;
}
export function publisherOwnsFeed(url: URL, feed: string, mode: NewsMode) {
  let origin: URL;
  try { origin = new URL(feed); } catch { return false; }
  const yahoo = (origin.origin === 'https://query1.finance.yahoo.com' && origin.pathname === '/v1/finance/search') ||
    (origin.origin === 'https://feeds.finance.yahoo.com' && origin.pathname === '/rss/2.0/headline' && origin.searchParams.has('s'));
  if (yahoo && yahooFinance.test(url.hostname)) return true;
  if (origin.origin === 'https://www.nasdaq.com' && origin.pathname === '/feed/rssoutbound' &&
      origin.searchParams.has('symbol') && /^(?:www\.)?nasdaq\.com$/.test(url.hostname)) return true;
  if (!feedsForMode(mode).includes(feed)) return false;
  const publisher = url.hostname.replace(/^www\./, '');
  const feedHost = origin.hostname.replace(/^www\./, '');
  return publisher === feedHost || (feedHost === 'feeds.bbci.co.uk' && ['bbc.com', 'bbc.co.uk'].includes(publisher)) ||
    (feedHost === 'feeds.content.dowjones.io' && publisher === 'marketwatch.com');
}
const businessPublishers: Record<string, string> = {
  'investopedia.com': 'Investopedia', 'investing.com': 'Investing.com',
  'fool.com': 'The Motley Fool', 'benzinga.com': 'Benzinga',
  'nikkei.com': 'Nikkei', 'scmp.com': 'South China Morning Post', 'dw.com': 'Deutsche Welle',
  'euronews.com': 'Euronews', 'marketbeat.com': 'MarketBeat', 'thestreet.com': 'TheStreet',
  'businesswire.com': 'Business Wire', 'globenewswire.com': 'GlobeNewswire',
  'prnewswire.com': 'PR Newswire', 'techcrunch.com': 'TechCrunch', 'cnevpost.com': 'CnEVPost',
};
const businessDomains = Object.keys(businessPublishers);
const outlet = (host: string) => {
  const named = strictOutlet(host);
  if (named) return named;
  const match = businessDomains.find((domain) => host === domain || host.endsWith('.' + domain));
  return match ? businessPublishers[match] : undefined;
};
const personalHost = /(?:^|\.)(?:substack\.com|wordpress\.com|blogspot\.com|medium\.com|reddit\.com|threads\.net|threads\.com|bsky\.app|linkedin\.com|x\.com|twitter\.com|facebook\.com|instagram\.com|youtube\.com|tiktok\.com)$/i;
const xHost = /^(?:www\.)?(?:x\.com|twitter\.com)$/;
const officialHost = /^(?:ir|investors?|investorrelations|newsroom|press)\.|\.(?:gov|gov\.uk|gouv\.fr)$/;
export function sourcePriority(raw: string) {
  try {
    const host = new URL(raw).hostname.replace(/^www\./, '');
    if (Object.prototype.hasOwnProperty.call(publishers, host) || officialHost.test(host)) return 3;
    if (outlet(host)) return 2;
    return personalHost.test(host) ? 0 : 1;
  } catch { return 0; }
}

const blockedPath = /\/(?:pro|investingclub|opinion|commentisfree|live|liveblog|blogs?|diary|premium|paidcontent|advertorial|sponsored|login|signin|sign-in|subscribe|challenge|consent)(?:\/|$)/i;
const disallowedPath = /\/(?:diary|paidcontent|advertorial|sponsored|login|signin|sign-in|subscribe|challenge|consent|search)(?:\/|$)/i;
export function publisherUrl(raw: string, mode: NewsMode = 'strict') {
  try {
    const url = new URL(raw);
    const host = url.hostname.replace(/^www\./, '');
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    if (yahooFinance.test(host) && url.searchParams.has('.tsrc')) url.searchParams.delete('.tsrc');
    if (outlet(host) && nonArticle.test(url.pathname)) return null;
    // Only the requested finance desks qualify as named Strict sources on these general news sites.
    if (mode === 'strict' && ((host === 'focus.de' && !url.pathname.startsWith('/finanzen/')) ||
        (host === 'tagesschau.de' && !url.pathname.startsWith('/wirtschaft/')) ||
        (host === 'seekingalpha.com' && !/^\/(?:news\/\d+|article\/\d+[^/]*transcript)/i.test(url.pathname)))) return null;
    if (mode !== 'strict') {
      if (!/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/i.test(host) || /\.(?:localhost|local|internal|test|example|invalid|onion|lan|home|arpa)$/.test(host) ||
          /(?:^|\.)(?:google\.[a-z.]+|bing\.com|duckduckgo\.com|t\.co|bit\.ly|tinyurl\.com)$/.test(host) ||
          url.pathname.length < 3 || disallowedPath.test(url.pathname)) return null;
      if (personalHost.test(host) && mode !== 'flexible') return null;
      if (/daily[-_]?diary/i.test(host + url.pathname)) return null;
      if (xHost.test(host) && !/^\/(?:[\w]{1,15}|i\/web)\/status\/\d{6,21}\/?$/.test(url.pathname)) return null;
      url.hash = '';
      return url;
    }
    if (!strictOutlet(host)) return null;
    if (url.pathname.length < 5 || blockedPath.test(url.pathname)) return null;
    if (host.startsWith('bbc.') && !url.pathname.startsWith('/news/')) return null;
    if (host === 'apnews.com' && !url.pathname.startsWith('/article/')) return null;
    if (host === 'cnbc.com' && !/^\/\d{4}\/\d\d\/\d\d\//.test(url.pathname)) return null;
    if (host === 'ft.com' && !/^\/content\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/?$/i.test(url.pathname)) return null;
    if (host === 'iren.com' && !url.pathname.startsWith('/investors/')) return null;
    if (host === 'abc.xyz' && !url.pathname.startsWith('/investor/')) return null;
    if (host === 'reuters.com' && !/\/[^/]+-\d{4}-\d\d-\d\d\/?$/.test(url.pathname)) return null;
    url.hash = '';
    return url;
  } catch {
    return null;
  }
}

export function plainText(value: string) {
  return value.replace(/<[^>]+>/g, ' ').replace(/&amp;/gi, '&')
    .replace(/&#(x[0-9a-f]{1,6}|\d{1,7});/gi, (raw, code: string) => {
      const n = /^x/i.test(code) ? parseInt(code.slice(1), 16) : Number(code);
      return n > 0 && n <= 0x10ffff && (n < 0xd800 || n > 0xdfff) ? String.fromCodePoint(n) : raw;
    }).replace(/&nbsp;|\u00a0/gi, ' ')
    .replace(/&#39;|&apos;|&#x27;/gi, "'").replace(/&quot;/gi, '"')
    .replace(/&rsquo;|&#8217;|&#x2019;/gi, '’').replace(/\s+/g, ' ').trim();
}
export function editorialTitle(title: string, mode: NewsMode = 'strict') {
  if (/\b(?:Doug['’]s Daily Diary|daily diary|sponsored (?:content|post|by)|advertorial|paid (?:content|post)|get rich quick|guaranteed (?:gains|returns)|won['’]t believe|this one weird trick|promo code)\b/i.test(title)) return false;
  return mode !== 'strict' || !/^(?:opinion|commentary|column|letters to the editor)\s*[:|–—-]/i.test(title);
}
export function recentArticle(at: number, now = Date.now(), mode: NewsMode = 'strict') {
  return Number.isFinite(at) && (mode === 'strict'
    ? at <= now + 60000 && at > now - 4 * 86400000
    : at <= now && at >= now - 48 * 3600000);
}

const accessPrompt = /\b(?:verify (?:that )?you(?: are|'re|’re) (?:a )?human|are you a (?:human|robot)|checking your browser|enable javascript and cookies to continue|access denied|unusual traffic|(?:subscribe|register|sign up)(?: now| for free)? to (?:continue|keep reading|read|unlock)|(?:sign|log) in to (?:continue|read|unlock)|(?:subscribers?|members?)[ -]only|(?:reached|used up) your (?:monthly |free )?(?:article|reading) limit|unlock (?:this|the full) (?:article|story))\b/i;
const paidMarkup = /["']isAccessibleForFree["']\s*:\s*["']?false\b|["'](?:isPaywalled|isPremium|requiresSubscription)["']\s*:\s*true\b/i;

export type NewsHint = {
  title: string; url: string; published: number; publisherFeed?: string; summary?: string; credit?: string; tickerScoped?: boolean;
};
export type ArticleDetail = { story: Story; excerpt: string; language?: string };
type NewsFetch = (url: string, init: { credentials: 'omit'; signal: AbortSignal; headers: Record<string, string>; redirect?: RequestRedirect }) => Promise<Response>;


function publisherHint(url: URL, hint: NewsHint | undefined, mode: NewsMode) {
  if (!hint?.publisherFeed || !publisherOwnsFeed(url, hint.publisherFeed, mode)) return;
  const original = publisherUrl(hint.url, mode);
  if (!original || original.hostname.replace(/^www\./, '') !== url.hostname.replace(/^www\./, '') ||
      original.pathname !== url.pathname || (original.search !== url.search && !/^(?:www\.)?ft\.com$/.test(url.hostname))) return;
  return hint;
}

function filingIndex(html: string, url: URL, now: number, includeArchive: boolean, mode: NewsMode): ArticleDetail | null {
  const company = plainText(html.match(/class=["']companyName["']>([^<]+?)\s*\(Filer\)/i)?.[1] || '');
  const form = html.match(/id=["']formName["']>\s*<strong>Form ([\w/-]+)<\/strong>/i)?.[1];
  const accepted = html.match(/>Accepted<\/div>\s*<div class=["']info["']>(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)<\/div>/i);
  if (!company || !form || !accepted) return null;
  // EDGAR lists acceptance in Eastern time. Verify the offset at that instant
  // rather than interpreting it in the time zone of the phone.
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const wall = Date.parse(accepted[1] + 'T' + accepted[2] + 'Z');
  if (!Number.isFinite(wall)) return null;
  const published = [wall + 4 * 3600000, wall + 5 * 3600000].find((time) => clock.format(time) === accepted[2]);
  if (!published || published > now || (!includeArchive && !recentArticle(published, now, mode))) return null;
  const summary = plainText(html.match(/>Items<\/div>\s*<div class=["']info["']>([\s\S]*?)<\/div>/i)?.[1] || '');
  return { story: { title: company + ' files Form ' + form, summary: summary || undefined, published,
    publisher: 'SEC EDGAR', url: url.href, symbol: 'Market', accessCheckedAt: now }, excerpt: summary, language: 'en' };
}

function articleDetail(raw: string, html: string, now: number, hint?: NewsHint, gate?: Story['access'], includeArchive = false, mode: NewsMode = 'strict'): ArticleDetail | null {
  const url = publisherUrl(raw, mode);
  if (!url || html.length > 6_000_000) return null;
  const host = url.hostname.replace(/^www\./, '');
  if (!gate && host === 'sec.gov' && /^\/Archives\/edgar\/data\/\d+\/\d+\/[\d-]+-index\.html?$/i.test(url.pathname))
    return filingIndex(html, url, now, includeArchive, mode);
  const meta = new Map<string, string>();
  const endHead = html.indexOf('</head>');
  const head = endHead < 0 ? html : html.slice(0, endHead);
  for (const tag of head.match(/<meta\s+[^>]*>/gi) || []) {
    const key = tag.match(/(?:property|name|itemprop)\s*=\s*["']([^"']+)["']/i)?.[1].toLowerCase();
    const content = tag.match(/\bcontent\s*=\s*(["'])([\s\S]*?)\1/i)?.[2];
    if (key && content) meta.set(key, plainText(content));
  }
  const section = meta.get('article:section') || '';
  if (/sponsored|advertorial/i.test(section) || (mode === 'strict' && /opinion|commentary/i.test(section))) return null;
  if (!editorialTitle([section, meta.get('og:site_name'), meta.get('author')].join(' '), mode)) return null;
  const publisher = outlet(host);
  const independent = mode === 'normal' && !publisher && !officialHost.test(host);
  if (independent) {
    const byline = meta.get('author') || meta.get('article:author') || /"author"\s*:/.test(html) ||
      /<(?:a|span)\b[^>]*(?:rel=["']author["']|itemprop=["']author["'])[^>]*>\s*[^<]{2,}/i.test(html);
    const article = /["'](?:NewsArticle|ReportageNewsArticle|AnalysisNewsArticle)["']/i.test(html) ||
      meta.get('og:type')?.toLowerCase() === 'article' || /<article\b/i.test(html);
    // Some genuine trade desks publish unsigned wire stories. They still need
    // both a newsroom identity and explicit editorial markup.
    const brand = meta.get('og:site_name') || /"publisher"\s*:/.test(html);
    if (!article || !brand || (!byline && meta.get('og:type')?.toLowerCase() !== 'article' && !/"NewsArticle"/i.test(html))) return null;
  }
  const language = html.match(/<html\b[^>]*?\blang=["']([^"']+)/i)?.[1] || meta.get('og:locale');
  const page = html.replace(/<(script|style|template|noscript|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  const prompt = plainText(page).match(accessPrompt)?.[0] || '';
  let access = gate;
  if (/human|robot|traffic|checking your browser|cookies to continue/i.test(prompt) ||
      /<iframe[^>]+(?:challenge-platform|challenges\.cloudflare\.com|hcaptcha\.com\/captcha)/i.test(page)) access = 'Human check';
  else if (paidMarkup.test(html) || /paid|locked|premium|metered/i.test(meta.get('article:content_tier') || '') ||
      /subscrib|members|limit|unlock/i.test(prompt) || /\b(?:paywall-overlay|paywall-gate|subscription-wall)\b/i.test(page)) access = 'Subscription';
  else if (prompt || /\b(?:regwall|challenge-form)\b/i.test(page)) access = /sign|log|register/i.test(prompt) ? 'Sign-in' : (access || 'Access limited');
  const listing = publisherHint(url, hint, mode);
  const corroborated = access && listing;
  const pageTitle = meta.get('og:title') || plainText(page.match(/<h1(?:\s[^>]*)?>([\s\S]*?)<\/h1>/i)?.[1] || '');
  if (pageTitle && !editorialTitle(pageTitle, mode)) return null;
  const title = corroborated?.title || pageTitle;
  const stamp = meta.get('article:published_time') || meta.get('datepublished') ||
    html.match(/"datePublished"\s*:\s*"([^"]+)"/i)?.[1] || page.match(/<time\b[^>]*datetime=["']([^"']+)/i)?.[1] || '';
  let pageDate = Date.parse(stamp);
  // A central bank's page may give the day while its own feed gives the release
  // time. Only use the extra precision when both sources identify the same day.
  if (/^\d{4}-\d\d-\d\d$/.test(stamp) && listing && new Date(listing.published).toISOString().startsWith(stamp))
    pageDate = listing.published;
  const published = corroborated?.published ?? (Number.isFinite(pageDate) ? pageDate : listing?.published ?? NaN);
  const validDate = includeArchive ? published > 0 && published <= now + 60000 : recentArticle(published, now, mode);
  if (!title || !editorialTitle(title, mode) || !validDate ||
      accessPrompt.test(title) || /^(?:just a moment|sign in|subscribe|access denied|please wait)(?:[.!| -]|$)/i.test(title)) return null;
  // Yahoo also names the originating desk in its own article metadata. A link
  // from search or the separate RSS channel need not contain the partner name.
  const yahooCredit = yahooFinance.test(host) ? head.match(/"provider"\s*:\s*\{\s*"@type"\s*:\s*"Organization"\s*,\s*"name"\s*:\s*"([^"\\]{1,100})"/i)?.[1] : undefined;
  const credit = yahooCredit ? plainText(yahooCredit) : listing?.credit;
  if (credit && !syndicatedCreditAllowed(credit, mode)) return null;
  const outletName = publisher || (independent && meta.get('og:site_name')?.slice(0, 100)) || host;
  const story: Story = { title, published, publisher: credit && credit.toLowerCase() !== outletName.toLowerCase()
    ? credit + ' via ' + outletName : outletName,
    url: url.href, symbol: 'Market', accessCheckedAt: now };
  const deck = meta.get('og:description') || meta.get('description') || '';
  if (deck && deck !== title && !accessPrompt.test(deck) && (!corroborated || pageTitle === title))
    story.summary = deck.split(/\s+/).slice(0, 35).join(' ');
  if (mode !== 'strict' && !story.summary && listing?.summary && !accessPrompt.test(listing.summary))
    story.summary = listing.summary.split(/\s+/).slice(0, 35).join(' ');
  if (access) return { story: { ...story, access }, excerpt: '', language };
  const main = page.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)?.[1] ??
    page.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1];
  // A dated first-party preview is enough for a headline. A chat explanation
  // can use the excerpt only when real, visible article paragraphs were read.
  const preview = mode !== 'strict' && story.summary && story.summary.length >= 45 &&
    (listing || meta.get('og:type') === 'article' || /"(?:BlogPosting|NewsArticle)"\s*[,}]/.test(head))
    ? { story, excerpt: '', language } : null;
  if (!main) return preview;
  const body = main.replace(/<(nav|aside|footer|header|form)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<([a-z]+)\b[^>]*(?:\shidden(?:\s|>|=)|aria-hidden=["']true["']|display:\s*none)[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  const paragraphs = (body.match(/<p(?:\s[^>]*)?>[\s\S]*?<\/p>/gi) || [])
    .map(plainText).filter((p) => p.length >= (mode === 'flexible' ? 12 : 45));
  const length = paragraphs.join(' ').length;
  if (mode === 'strict' ? paragraphs.length < 2 || length < 260 : length < (mode === 'flexible' ? 45 : independent ? 200 : 100)) return preview;
  story.summary ??= paragraphs[0].split(/\s+/).slice(0, 24).join(' ');
  return { story, excerpt: paragraphs.join('\n').slice(0, 6000), language };
}

export function parseOpenArticle(raw: string, html: string, now = Date.now(), mode: NewsMode = 'strict') {
  return articleDetail(raw, html, now, undefined, undefined, false, mode)?.story ?? null;
}
async function fetchPost(url: URL, send: NewsFetch, signal: AbortSignal, includeArchive: boolean): Promise<ArticleDetail | null> {
  const address = 'https://publish.x.com/oembed?omit_script=true&hide_thread=true&url=' +
    encodeURIComponent('https://x.com' + url.pathname);
  const response = await send(address, { credentials: 'omit', signal, headers: { Accept: 'application/json' } });
  if (!response.ok || new URL(response.url).hostname !== 'publish.x.com') return null;
  const data = await response.json();
  const id = url.pathname.split('/').filter(Boolean).pop();
  if (!id) return null;
  const source = typeof data.url === 'string' && publisherUrl(data.url, 'flexible');
  if (!source || !xHost.test(source.hostname) || source.pathname.split('/').filter(Boolean).pop() !== id) return null;
  const html = typeof data.html === 'string' ? data.html : '';
  const paragraph = html.match(/<p\b([^>]*)>([\s\S]*?)<\/p>/i);
  const content = plainText(paragraph?.[2] || '');
  const publishedDay = Date.parse(plainText(html.match(/<a\b[^>]*\/status\/\d+[^>]*>([^<]+)<\/a>/i)?.[1] || ''));
  // X's post IDs encode the UTC instant. Require the date on the actual embed to corroborate it.
  const published = Number(BigInt(id) >> BigInt(22)) + 1288834974657;
  const now = Date.now();
  if (content.length < 12 || !editorialTitle(content, 'flexible') || !Number.isFinite(publishedDay) || Math.abs(published - publishedDay) > 36 * 3600000 ||
      published > now + 60000 || (!includeArchive && !recentArticle(published, now, 'flexible'))) return null;
  const account = source.pathname.split('/')[1];
  return { story: { title: content.slice(0, 230), publisher: 'X · @' + account, symbol: 'Market',
    url: source.href, published, accessCheckedAt: now }, excerpt: content.slice(0, 3000),
    language: paragraph?.[1].match(/\blang=["']([^"']+)/i)?.[1] };
}
export async function fetchArticleDetail(raw: string, send: NewsFetch = fetch, hint?: NewsHint, includeArchive = false, mode: NewsMode = 'strict', signal?: AbortSignal) {
  const url = publisherUrl(raw, mode);
  if (!url) return null;
  const abort = withDeadline(8000, signal);
  try {
    checkActive(abort.signal);
    if (mode === 'flexible' && xHost.test(url.hostname)) return await fetchPost(url, send, abort.signal, includeArchive);
    function gatedRedirect(final: URL) {
      if (!url) return null;
      const host = url.hostname.replace(/^www\./, '');
      const yahooConsent = yahooFinance.test(host) && /^(?:guce|consent|login)\.yahoo\.com$/.test(final.hostname);
      if (final.protocol === 'https:' && !final.username && !final.password && !final.port &&
          (yahooConsent || ((final.hostname === host || final.hostname.endsWith('.' + host)) &&
          /(?:login|sign[-_]?in|subscribe|accounts\.|\/products(?:\/|$))/i.test(final.hostname + final.pathname))) && publisherHint(url, hint, mode)) {
        if (yahooConsent) return articleDetail(raw, '', Date.now(), hint, 'Access limited', includeArchive, mode);
        const access = /subscribe|\/products(?:\/|$)/i.test(final.pathname) ? 'Subscription' : 'Sign-in';
        return articleDetail(raw, '', Date.now(), hint, access, includeArchive, mode);
      }
      return null;
    }
    const options: Parameters<NewsFetch>[1] = { credentials: 'omit', signal: abort.signal, headers: { Accept: 'text/html' },
      redirect: mode === 'strict' ? 'follow' : 'manual' };
    let current = url;
    let response = await send(current.href, options);
    for (let hop = 0; response.status >= 300 && response.status < 400; hop++) {
      const location = response.headers.get('location');
      if (hop >= 4 || !location) return null;
      const next = new URL(location, current.href);
      if (yahooFinance.test(url.hostname) && /^(?:guce|consent|login)\.yahoo\.com$/.test(next.hostname)) return gatedRedirect(next);
      if (!publisherUrl(next.href, mode) || /\/products\/?$/.test(next.pathname)) return gatedRedirect(next);
      current = next;
      response = await send(current.href, options);
    }
    const final = new URL(response.url || current.href);
    if (yahooFinance.test(url.hostname) && /^(?:guce|consent|login)\.yahoo\.com$/.test(final.hostname)) return gatedRedirect(final);
    if (!publisherUrl(final.href, mode) || (mode !== 'strict' && /\/products\/?$/.test(final.pathname))) return gatedRedirect(final);
    const gate = response.headers.get('cf-mitigated') === 'challenge' ? 'Human check' :
      response.status === 401 ? 'Sign-in' : response.status === 402 ? 'Subscription' :
      response.status === 403 ? 'Access limited' : undefined;
    if (!response.ok && !gate) return null;
    const html = /text\/html|application\/xhtml/i.test(response.headers.get('content-type') || '') ? await response.text() : '';
    if (html.length > 6_000_000) return null;
    return await parseResponse(html, (text) => articleDetail(final.href, text, Date.now(), hint, gate, includeArchive, mode), abort.signal);
  } finally {
    abort.dispose();
  }
}
export async function fetchOpenArticle(raw: string, send: typeof fetch = fetch, hint?: NewsHint) {
  return (await fetchArticleDetail(raw, send, hint))?.story ?? null;
}
