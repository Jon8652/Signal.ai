import test from 'node:test';
import assert from 'node:assert/strict';
import { alternativeCoverage } from '../lib/alternativeNews.ts';
import { reviewSavedBriefs } from '../lib/companyNews.ts';
import { selectEvidence } from '../lib/evidence.ts';
import { englishArticle } from '../lib/newsPolicy.ts';
import { feedCandidates, tickerNews, yahooHeadlines } from '../lib/newsDiscovery.ts';
import { fetchArticleDetail, parseOpenArticle, publisherUrl, recentArticle } from '../lib/openNews.ts';
const now = Date.now();
const date = new Date(now).toISOString();
const title = 'Nvidia wins a semiconductor supply contract';
const source = 'https://www.ft.com/content/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const specialist = 'https://www.morningstar.com/stocks/nvidia-contract';
const blog = 'https://chipsdesk.substack.com/p/nvidia-contract';
const independ = 'https://industryobserver.com/news/new-contract';
const original = { title, published: now, url: source, symbol: 'NVDA', publisher: 'Financial Times', access: 'Subscription' };
const html = '<html lang="en"><meta property="og:title" content="' + title +
  '"><meta property="article:published_time" content="' + date + '"><article><p>' +
  'The company confirmed that the contract covers supply of chips to an established data centre operator. '.repeat(3) + '</p></article>';

test('mode policy separates investing outlets, independent newsrooms and blogs, and rejects junk everywhere', () => {
  const newsMarkup = '<script type="application/ld+json">{"@type":"NewsArticle","author":"Desk","publisher":"Industry Observer"}</script>';
  assert.equal(parseOpenArticle(specialist, html, now, 'strict'), null);
  assert.equal(parseOpenArticle(specialist, html, now, 'normal').publisher, 'Morningstar');
  assert.equal(parseOpenArticle(independ, html, now, 'normal'), null);
  assert.ok(parseOpenArticle(independ, html + newsMarkup, now, 'normal'));
  assert.equal(parseOpenArticle(blog, html, now, 'normal'), null);
  assert.ok(parseOpenArticle(blog, html, now, 'flexible'));
  for (const mode of ['normal', 'flexible']) {
    for (const bad of ["Doug's Daily Diary", 'Guaranteed returns from a new token'])
      assert.equal(parseOpenArticle(specialist, html.replace(title, bad), now, mode), null);
    for (const url of ['https://localhost/profit', 'https://127.0.0.1/news', 'https://[::1]/post', 'https://news.google.com/rss/articles/id'])
      assert.equal(publisherUrl(url, mode), null);
  }
  const rss = '<rss><channel><item><title>' + title + '</title><link>' + blog + '</link><pubDate>' + date + '</pubDate></item></channel></rss>';
  assert.equal(feedCandidates(rss, now, undefined, 'normal').length, 0);
  assert.equal(feedCandidates(rss, now, undefined, 'flexible').length, 1);
});

test('a dated, bylined independent newsroom can qualify in Normal with ordinary publisher HTML', () => {
  const branding = '<meta property="og:site_name" content="Industry Observer"><a rel="author">Reporter Name</a>';
  assert.equal(parseOpenArticle(independ, html + branding, now, 'normal').publisher, 'Industry Observer');
  assert.equal(parseOpenArticle(independ, html + branding.replace('rel="author"', ''), now, 'normal'), null);
  assert.equal(parseOpenArticle(independ, html + branding, now, 'strict'), null);
});

test('all requested financial desks and central banks accept reported articles in all three modes', () => {
  const addresses = [
    'wsj.com/finance/stocks/orders-increase-123abc', 'bloomberg.com/news/articles/2026-12-01/regulation',
    'barrons.com/articles/orders-increase-1223b', 'marketwatch.com/story/orders-increase-123abc',
    'cnbc.com/2026/12/01/orders-increase.html', 'morningstar.com/stocks/orders-increase', 'investors.com/news/orders-increase/',
    'seekingalpha.com/news/4567890-orders-increase', 'uk.finance.yahoo.com/news/orders-increase-0555123.html', 'nasdaq.com/articles/orders-increase',
    'ft.com/content/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', 'economist.com/business/2026/11/30/orders-increase',
    'reuters.com/technology/orders-increase-2026-12-01/', 'moneyweek.com/investments/orders-increase',
    'cityam.com/semiconductor-orders-increase/', 'theguardian.com/business/2026/dec/01/orders-increase', 'telegraph.co.uk/business/2026/12/01/orders-increase/',
    'handelsblatt.com/unternehmen/industrie/orders/100000004.html', 'lesechos.fr/industrie-services/industrie/orders-213123',
    'ilsole24ore.com/art/orders-increase-AF12', 'expansion.com/empresas/2026/12/01/a14b.html', 'focus.de/finanzen/boerse/orders_4821.html',
    'tagesschau.de/wirtschaft/unternehmen/orders-100.html', 'finextra.com/newsarticle/49000/orders-increase',
    'eu-startups.com/2026/12/new-funding-round/', 'boerse.de/nachrichten/orders-increase/123456',
    'finanznachrichten.de/nachrichten-2026-12/69123456-orders-increase-001.htm',
    'federalreserve.gov/newsevents/pressreleases/monetary20261201a.htm', 'ecb.europa.eu/press/pr/date/2026/html/ecb.mp261201.en.html',
    'bankofengland.co.uk/monetary-policy-summary-and-minutes/2026/november-2026',
  ];
  const full = html.replace('</article>', '<p>' + 'The company confirmed another contract covering its planned production volumes. '.repeat(3) + '</p></article>');
  for (const mode of ['strict', 'normal', 'flexible']) {
    for (const address of addresses) assert.ok(parseOpenArticle('https://' + address, full, now, mode), mode + ' ' + address);
    for (const bad of ['https://finance.yahoo.com/quote/NVDA', 'https://www.nasdaq.com/market-activity/stocks/nvda',
      'https://www.investing.com/equities/nvidia-corp']) assert.equal(publisherUrl(bad, mode), null);
  }
  for (const address of ['https://forum.economist.com/post/106', 'https://focus.de/sport/story-123', 'https://tagesschau.de/sport/story-100',
    'https://seekingalpha.com/article/123456-why-i-own-it']) assert.equal(publisherUrl(address, 'strict'), null);
});

test('SEC EDGAR filing-detail pages use the filer and acceptance timestamp from the index, including US daylight saving', () => {
  const index = 'https://www.sec.gov/Archives/edgar/data/795800/000149315226036682/0001493152-26-036682-index.htm';
  for (const [accepted, expected] of [['2026-08-07 17:30:48', '2026-08-07T21:30:48Z'], ['2026-12-01 08:31:12', '2026-12-01T13:31:12Z']]) {
    const filing = '<div id="formName"><strong>Form 8-K</strong> - Current report</div><div class="infoHead">Accepted</div><div class="info">' +
      accepted + '</div><div class="infoHead">Items</div><div class="info">Item 2.02: Results of Operations</div><span class="companyName">Example Corp. (Filer)\n<acronym>CIK</acronym></span>';
    const at = Date.parse(expected);
    for (const mode of ['strict', 'normal', 'flexible']) {
      const story = parseOpenArticle(index, filing, at + 3600000, mode);
      assert.equal(story.publisher, 'SEC EDGAR');
      assert.equal(story.title, 'Example Corp. files Form 8-K');
      assert.equal(story.published, at);
      assert.match(story.summary, /Results of Operations/);
      assert.equal(parseOpenArticle(index, filing, at - 3600000, mode), null);
    }
  }
});

test('Normal admits dated, genuine publisher previews and Yahoo partner feeds while retaining restrictions and original credit', async () => {
  const adr = { symbol: 'XIACY', name: 'Xiaomi Corporation', currency: 'USD', exchange: 'OTCQB' };
  const feed = yahooHeadlines([adr]);
  assert.deepEqual(new URL(feed).searchParams.get('s').split(','), ['XIACY', '1810.HK']);
  const link = 'https://uk.finance.yahoo.com/news/company-results-090000111.html';
  const stamp = Math.floor(now / 1000) * 1000;
  const summary = 'Xiaomi Corporation announced improved margins after its electric vehicle deliveries grew.';
  const hint = feedCandidates('<rss><channel><item><title>Xiaomi Corporation reports improved margins</title><pubDate>' +
    new Date(stamp).toUTCString() + '</pubDate><description>' + summary + '</description><link>' + link + '?.tsrc=rss</link></item></channel></rss>',
    now, feed, 'normal')[0];
  assert.equal(hint.url, link);
  const redirect = async () => ({ url: link, status: 302, headers: new Headers({ location: 'https://guce.yahoo.com/consent' }) });
  for (const mode of ['strict', 'normal', 'flexible']) {
    const detail = await fetchArticleDetail(link, redirect, { ...hint, credit: 'The Wall Street Journal' }, false, mode);
    assert.equal(detail.story.publisher, 'The Wall Street Journal via Yahoo Finance');
    assert.equal(detail.story.access, 'Access limited');
    assert.equal(detail.excerpt, '');
    assert.equal(await fetchArticleDetail(link, redirect, { ...hint, publisherFeed: 'https://bing.com/news/rss' }, false, mode), null);
  }
  const article = '<meta property="og:title" content="' + title + '"><meta property="og:description" content="' + summary +
    '"><meta property="og:type" content="article"><meta property="article:published_time" content="' + date + '">';
  const investing = 'https://www.investing.com/news/earnings/company-reports-margin-expansion-12345';
  assert.ok(parseOpenArticle(investing, article, now, 'normal'));
  assert.equal(parseOpenArticle(investing, article.replace('content="article"', 'content="website"'), now, 'normal'), null);
  assert.equal(parseOpenArticle(investing, article, now, 'strict'), null);
  const rss = '<rss><channel><item><title>' + title + '</title><pubDate>' +
    new Date(stamp).toISOString().replace('T', ' ').slice(0, 19) + '</pubDate><link>' + investing + '</link></item></channel></rss>';
  assert.equal(feedCandidates(rss, now, 'https://www.investing.com/rss/news_1062.rss', 'normal')[0].published, stamp);
  const syndicated = '<head>' + article + '<script type="application/ld+json">{"provider":{"@type":"Organization","name":"Specialist Wire"}}</script></head>';
  const partner = parseOpenArticle(link, syndicated, now, 'normal');
  assert.equal(partner.publisher, 'Specialist Wire via Yahoo Finance');
  assert.equal(parseOpenArticle(link, syndicated, now, 'strict'), null);
  assert.equal(parseOpenArticle(link, syndicated.replace('Specialist Wire', 'Doug’s Daily Diary'), now, 'flexible'), null);
  assert.deepEqual(reviewSavedBriefs([{ newsMode: 'strict', stories: [partner], coverage: {} }], [], 'strict', now)[0].stories, []);
});

test('broad news uses a rolling inclusive 48-hour boundary and retains old briefs in their historical context', () => {
  const since = now - 48 * 3600000;
  for (const mode of ['normal', 'flexible']) {
    assert.equal(recentArticle(since, now, mode), true);
    assert.equal(recentArticle(since - 1, now, mode), false);
    assert.equal(recentArticle(now + 1, now, mode), false);
    const recent = { ...original, accessCheckedAt: now, published: since };
    const stale = { ...recent, title: 'Previous event', published: since - 1 };
    const brief = { newsMode: mode, stories: [stale, recent], coverage: {}, checked: now, insights: [] };
    const yesterday = { ...brief, checked: now - 86400000, stories: [stale] };
    const [active, archived] = reviewSavedBriefs([brief, yesterday], [], mode, now);
    assert.deepEqual(active.stories, [recent]);
    assert.deepEqual(archived.stories, [stale]);
    const ranked = selectEvidence([recent, { ...recent, url: specialist, published: now }], [0, 1], mode);
    assert.equal(ranked.ordered[0].url, specialist);
  }
  assert.equal(recentArticle(since - 1, now, 'strict'), true);
});

test('ticker news authenticates wire credits at its host, rejects old or unrelated symbols, and looks up BYD issuer aliases', async () => {
  const list = { symbol: 'BYDDY', name: 'BYD Company', currency: 'USD', exchange: 'OTCPK' };
  const host = 'https://finance.yahoo.com/markets/stocks/articles/byd-reports-results.html';
  const time = Math.floor(now / 1000);
  const row = { type: 'STORY', title: 'BYD reports EV sales', publisher: 'Example Newswire', link: host,
    providerPublishTime: time, relatedTickers: ['002594.SZ'] };
  const read = async (url) => url.includes('nasdaq.com') ? '<rss><channel></channel></rss>' :
    JSON.stringify({ news: new URL(url).searchParams.get('q') === '002594.SZ' ? [row,
      { ...row, relatedTickers: ['F'] }, { ...row, providerPublishTime: time - 172801 },
      { ...row, publisher: 'Doug’s Daily Diary' }] : [] });
  const candidates = await tickerNews(list, 'normal', read, now);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].credit, 'Example Newswire');
  const blocked = async () => ({ ok: false, status: 403, url: host, headers: new Headers() });
  const gated = await fetchArticleDetail(host, blocked, candidates[0], false, 'normal');
  assert.equal(gated.story.publisher, 'Example Newswire via Yahoo Finance');
  assert.equal(gated.excerpt, '');
  assert.equal(await fetchArticleDetail(host, blocked, { ...candidates[0], publisherFeed: 'https://impostor.org/rss' }, false, 'normal'), null);
  assert.deepEqual(await tickerNews(list, 'strict', read, now), []);
  const wire = async (href) => (await read(href)).replaceAll('Example Newswire', 'Reuters');
  assert.equal((await tickerNews(list, 'strict', wire, now))[0].credit, 'Reuters');
});

test('cross-listed news uses issuer aliases and permits an explicitly named company despite an inconsistent vendor tag', async () => {
  const base = { type: 'STORY', publisher: 'Newswire', providerPublishTime: Math.floor(now / 1000) };
  const row = (id, title, tags) => ({ ...base, title, link: 'https://finance.yahoo.com/news/' + id, relatedTickers: tags });
  const topics = [
    { item: { symbol: 'XIACY', name: 'Xiaomi Corporation', currency: 'USD', exchange: 'OTCQB' },
      good: row('deliveries', 'November deliveries: electric vehicle market update', ['1810.HK']) },
    { item: { symbol: 'GOOGL', name: 'Alphabet Class A', currency: 'USD', exchange: 'NASDAQ' },
      good: row('contract', 'Google signs a cloud computing contract', ['VENDOR-X']) },
  ];
  for (const { item, good } of topics) {
    const read = async (url) => url.includes('nasdaq.com') ? '<rss><channel></channel></rss>' :
      JSON.stringify({ news: [good, row('elsewhere', 'Supplier adds its own gigawatt campus', ['VENDOR-X']),
        { ...good, link: good.link + '-old', providerPublishTime: base.providerPublishTime - 48 * 3600 - 1 }] });
    assert.deepEqual((await tickerNews(item, 'normal', read, now)).map(s => s.url), [good.link]);
  }
});

test('Flexible validates the X post ID against the embed, with an actual UTC timestamp and author', async () => {
  const id = String((BigInt(now) - 1288834974657n) << 22n);
  const url = 'https://x.com/chipsdesk/status/' + id;
  const json = { url, html: '<blockquote><p lang="en">' + title + '</p><a href="' + url + '">' +
    new Date(now).toISOString().slice(0, 10) + '</a></blockquote>' };
  const send = async (endpoint, options) => {
    assert.equal(new URL(endpoint).hostname, 'publish.x.com');
    assert.equal(options.credentials, 'omit');
    return { url: endpoint, ok: true, json: async () => json };
  };
  assert.equal(await fetchArticleDetail(url, send, undefined, false, 'normal'), null);
  const post = await fetchArticleDetail(url, send, undefined, false, 'flexible');
  assert.equal(post.story.publisher, 'X · @chipsdesk');
  assert.equal(post.story.published, now);
  assert.equal(post.excerpt, title);
  json.url += '1';
  assert.equal(await fetchArticleDetail(url, send, undefined, false, 'flexible'), null);
  assert.equal(publisherUrl('https://x.com/chipsdesk', 'flexible'), null);
});

test('translated articles preserve the first-hand source, date and quoted scope, and missing translations are omitted', async () => {
  const german = { language: 'de-DE', story: { ...original, title: 'Nvidia erhält einen neuen Auftrag' }, excerpt: '' };
  const translated = await englishArticle(german, async (prompt) => {
    assert.match(prompt, /neuen Auftrag/);
    return { language: 'de', title, summary: 'Unverified additional text.' };
  });
  assert.equal(translated.story.url, original.url);
  assert.equal(translated.story.translated, true);
  assert.equal(translated.story.summary, undefined);
  assert.equal(translated.story.published, original.published);
  assert.equal(translated.excerpt, '');
  assert.equal(await englishArticle(german), null);
  assert.equal(await englishArticle(german, async () => ({ title: 'Nvidia shares jump to $995', language: 'de' })), null);
});

test('Normal authenticates a locked investing headline using its publisher feed and checks redirect destinations before sending', async () => {
  const url = 'https://www.investing.com/news/stock-market-news/nvidia-contract';
  const feed = 'https://www.investing.com/rss/news_25.rss';
  const rss = '<rss><channel><item><title>' + title + '</title><link>' + url + '</link><pubDate>' + date + '</pubDate></item></channel></rss>';
  const [hint] = feedCandidates(rss, now, feed, 'normal');
  const gate = async () => ({ ok: false, status: 403, url, headers: new Headers() });
  assert.equal((await fetchArticleDetail(url, gate, hint, false, 'normal')).story.title, title);
  assert.equal(await fetchArticleDetail(url, gate, undefined, false, 'normal'), null);
  assert.equal(await fetchArticleDetail(url, gate, hint, false, 'strict'), null);
  const requested = [];
  const redirect = async (address, options) => {
    requested.push(address); assert.equal(options.redirect, 'manual');
    return { url: address, status: 302, headers: new Headers({ location: 'https://127.0.0.1/private' }) };
  };
  assert.equal(await fetchArticleDetail(url, redirect, hint, false, 'normal'), null);
  assert.deepEqual(requested, [url]);
});

test('cached modes stay isolated, legacy briefs belong to Strict and Flexible ranks credible sources first', () => {
  const st = { ...original, accessCheckedAt: now };
  const strict = { stories: [st], coverage: {} }, normal = { ...strict, newsMode: 'normal' };
  const flexible = { ...strict, newsMode: 'flexible', stories: [{ ...st, url: blog }] };
  const history = [strict, normal, flexible];
  assert.deepEqual(reviewSavedBriefs(history, [], 'strict'), [strict]);
  assert.deepEqual(reviewSavedBriefs(history, [], 'normal'), [normal]);
  assert.deepEqual(reviewSavedBriefs(history, [], 'flexible'), [flexible]);
  const ranked = selectEvidence([{ ...st, url: blog }, { ...st, url: specialist }, st], [0, 1, 2], 'flexible');
  assert.deepEqual(ranked.ordered.map((s) => s.url), [source, specialist, blog]);
});

test('blocked-story fallback searches in the chosen mode and excludes locked, unrelated and original sources', async () => {
  const ap = 'https://apnews.com/article/contract123', other = 'https://www.bbc.com/news/articles/unrelated';
  const blocked = 'https://www.bbc.com/news/articles/locked';
  const sources = { search: async () => [source, specialist, blog, other, blocked, ap],
    open: async (url) => ({ story: { ...original, url, access: url === blocked ? 'Subscription' : undefined,
      title: url === other ? 'Nvidia enters handset market' : title }, excerpt: url === blocked ? '' : 'Original reporting.' }) };
  assert.deepEqual((await alternativeCoverage(original, 'strict', [], sources)).map((d) => d.story.url), [ap, specialist]);
  assert.deepEqual((await alternativeCoverage(original, 'normal', [], sources)).map((d) => d.story.url), [ap, specialist]);
  assert.deepEqual((await alternativeCoverage(original, 'flexible', [], sources)).map((d) => d.story.url), [ap, specialist, blog]);
  assert.deepEqual(await alternativeCoverage(original, 'flexible', [], { ...sources, classify: async () => [] }), []);
  const dated = { ...sources, open: async (url) => {
    const detail = await sources.open(url);
    const hours = url === specialist ? 37 : url === ap ? 49 : 3;
    return { ...detail, story: { ...detail.story, published: now - hours * 3600000 } };
  } };
  assert.deepEqual((await alternativeCoverage(original, 'flexible', [], dated)).map((d) => d.story.url), [blog, specialist]);
  let searches = 0;
  const cached = [{ ...original, access:undefined, url:ap }];
  const saved = await alternativeCoverage(original, 'normal', cached, {
    ...sources, search:async()=>{ searches++; return []; },
  });
  assert.equal(saved[0].story.url,ap);
  assert.equal(searches,0);
});
