import test from 'node:test';
import assert from 'node:assert/strict';
import { feedCandidates } from '../lib/newsDiscovery.ts';
import { fetchArticleDetail, fetchOpenArticle, parseOpenArticle, publisherUrl } from '../lib/openNews.ts';
import { reviewSavedBriefs } from '../lib/companyNews.ts';

const url = 'https://www.bbc.com/news/articles/abc123';
const now = Date.now();
const title = 'Markets rise after inflation report';
const metadata = '<meta property="og:title" content="' + title + '"><meta property="article:published_time" content="' + new Date(now).toISOString() + '">';
const paragraphs = '<p>' + 'The business desk reviewed the latest figures from the statistics office. '.repeat(3) + '</p>' +
  '<p>' + 'The report included revised figures for the preceding quarter. '.repeat(3) + '</p>';
const page = metadata + '<main><article>' + paragraphs + '</article></main>';
const response = (overrides = {}) => ({
  url, ok: true, headers: new Headers({ 'content-type': 'text/html' }), text: async () => page, ...overrides,
});

test('an anonymously readable article uses the final trusted publisher URL and an access timestamp', async () => {
  const story = await fetchOpenArticle(url, async (_, init) => {
    assert.equal(init.credentials, 'omit');
    return response({ url: url + '?edition=uk' });
  });
  assert.equal(story.publisher, 'BBC News');
  assert.equal(story.title, title);
  assert.equal(story.url, url + '?edition=uk');
  assert.ok(story.accessCheckedAt >= now);
});

test('unverified failures and unknown destinations cannot qualify', async () => {
  for (const res of [response({ ok: false }), response({ url: 'https://blog.example/article' }),
    response({ url: 'https://www.theguardian.com/subscribe/choose' })]) {
    assert.equal(await fetchOpenArticle(url, async () => res), null);
  }
  for (const address of ['https://bbc.com.untrusted.test/news/articles/test', 'https://forums.bbc.com/news/articles/test',
    'https://www.ft.com/content/example', 'https://news.google.com/rss/articles/example',
    'https://www.theguardian.com/commentisfree/2026/nov/30/example']) assert.equal(publisherUrl(address), null);
});

test('thin anonymous pages, opinion columns and stale stories cannot qualify', () => {
  for (const html of [
    metadata, metadata + '<main><p>Short teaser.</p></main>',
    metadata + '<script type="application/ld+json">{"articleBody":"Full story"}</script>',
    page.replace(title, 'Doug’s Daily Diary: market sentiment'), page + '<meta property="article:section" content="Opinion">',
    metadata + '<main><aside>' + paragraphs + '</aside></main>',
  ]) assert.equal(parseOpenArticle(url, html, now), null);
  assert.ok(parseOpenArticle(url, page + '<footer>Subscribe to our newsletter</footer>', now));
  assert.equal(parseOpenArticle(url, page, now + 7 * 86400000), null);
});

test('trusted gated reporting admits only a dated headline and preview and labels the restriction', async () => {
  const ft = 'https://www.ft.com/content/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  for (const [gate, access] of [
    ['<script>{"isAccessibleForFree":false}</script>', 'Subscription'],
    ['<div>Subscribe to continue reading</div>', 'Subscription'], ['<div>Are you a human?</div>', 'Human check'],
    ['<div>Sign in to read the full story</div>', 'Sign-in'], ['<dialog class="paywall-overlay"></dialog>', 'Subscription'],
  ]) {
    const res = await fetchArticleDetail(ft, async () => response({ url: ft, text: async () => page + gate }));
    assert.equal(res.story.publisher, 'Financial Times');
    assert.equal(res.story.access, access);
    assert.equal(res.excerpt, '');
    assert.equal(res.story.summary, undefined);
  }
  assert.equal(parseOpenArticle(ft, page.replace(title, 'Doug’s Daily Diary') + '<div>Subscribe to read</div>'), null);
  assert.equal(parseOpenArticle(ft, page + '<meta name="article:section" content="Sponsored content"><div>Sign in to read</div>'), null);
});

test('a challenge with no metadata needs a matching article in the publisher’s own feed', async () => {
  const ft = 'https://www.ft.com/content/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const send = async () => response({ url: ft, ok: false, status: 403, text: async () => '<p>Are you a human?</p>' });
  const hint = { url: ft, published: now, title, publisherFeed: 'https://www.ft.com/markets?format=rss' };
  assert.equal((await fetchOpenArticle(ft, send, hint)).access, 'Human check');
  assert.equal(await fetchOpenArticle(ft, send, { ...hint, publisherFeed: undefined }), null);
  assert.equal(await fetchOpenArticle(ft, send, { ...hint, publisherFeed: 'https://www.theguardian.com/business/rss' }), null);
  assert.equal(await fetchOpenArticle(ft, send, { ...hint, title: "Doug's Daily Diary" }), null);
  const redirect = (url) => async () => response({ url, text: async () => '' });
  assert.equal((await fetchOpenArticle(ft, redirect('https://www.ft.com/products'), hint)).access, 'Subscription');
  assert.equal(await fetchOpenArticle(ft, redirect('https://www.ft.com/products')), null);
  assert.equal(await fetchOpenArticle(ft, redirect('https://example.com/products'), hint), null);
});

test('older public articles can be discussed explicitly and stay outside recent briefs', async () => {
  const older = new Date(now - 15 * 86400000).toISOString();
  const send = async () => response({ text: async () => page.replace(new Date(now).toISOString(), older) });
  const article = await fetchArticleDetail(url, send, undefined, true);
  assert.ok(article.excerpt.includes('statistics office'));
  assert.equal(article.story.published, Date.parse(older));
  assert.equal(await fetchOpenArticle(url, send), null);
});

test('RSS only discovers direct credible candidate links; quotes in titles and RSS source names cannot grant trust', () => {
  const row = (name, link) => '<item><title>' + name + '</title><link>' + link + '</link><source>BBC News</source><pubDate>' + new Date(now).toUTCString() + '</pubDate></item>';
  const rss = '<rss><channel>' + row('Market reporting', 'https://www.bing.com/news/apiclick.aspx?url=' + encodeURIComponent(url)) +
    row('Doug’s Daily Diary', url) + row(title, 'https://unknown.example/post') +
    row(title, 'https://news.google.com/rss/articles/id') + '</channel></rss>';
  assert.deepEqual(feedCandidates(rss, now).map((c) => c.url), [url]);
});

test('an earlier RSS headline or metadata-only story cannot reappear in a saved market or ticker brief', () => {
  const good = parseOpenArticle(url, page, now);
  const stories = [good, { ...good, accessCheckedAt: undefined }, { ...good, title: "Doug's Daily Diary" },
    { ...good, symbol: 'SOFI', url: 'https://personal-blog.example/some-stock' }];
  const brief = { stories, coverage: { Market: 'Verified', SOFI: 'Verified' }, insights: [
    { article: stories[1], topic: 'old' }, { article: good, topic: 'new' },
  ] };
  const [clean] = reviewSavedBriefs([brief], []);
  assert.deepEqual(clean.stories, [good]);
  assert.deepEqual(clean.insights.map((i) => i.topic), ['new']);
  assert.equal(clean.coverage.SOFI, 'No new verified headlines');
});
