import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { examples, defaultSettings } from '../lib/domain.ts';

// Exercise the APK's getBrief entry point using local HTTP fixtures in place of
// React Native's transport and Qwen. No credentials or network are needed.
const code = (body) => ({ url: 'data:text/javascript,' + encodeURIComponent(body), shortCircuit: true });
const hooks = registerHooks({ resolve(spec, context, next) {
  if (spec === 'react-native') return code('export const Platform={OS:"android"}');
  if (spec === 'expo/fetch') return code('export const fetch=(...args)=>globalThis.fetch(...args)');
  if (spec === './aiClient') return code('export const complete=(...args)=>globalThis.newsTestQwen(...args)');
  if (context.parentURL?.includes('/lib/') && spec.startsWith('.') && !spec.endsWith('.ts')) return next(spec + '.ts', context);
  return next(spec, context);
} });
test.after(() => hooks.deregister());
const { getBrief } = await import('../lib/news.ts');

test('automatic opens check the same publisher feeds with at most four outstanding requests', async (t) => {
  const { feedsForMode } = await import('../lib/openNews.ts');
  const { yahooHeadlines } = await import('../lib/newsDiscovery.ts');
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  for (const mode of ['strict', 'normal', 'flexible']) {
    const urls = [...feedsForMode(mode), yahooHeadlines([])];
    for (const automatic of [true, false]) {
      let active = 0, peak = 0;
      const visited = [];
      globalThis.fetch = async (address) => {
        if (urls.includes(address)) {
          visited.push(address);
          peak = Math.max(peak, ++active);
          await new Promise(resolve => setImmediate(resolve));
          active--;
        }
        return { ok: true, text: async () => '<rss><channel><title>Empty</title></channel></rss>' };
      };
      await getBrief([], { ...defaultSettings, newsMode: mode }, '', undefined, undefined, undefined, automatic);
      assert.deepEqual(visited, urls);
      assert.equal(peak, automatic ? 4 : urls.length, mode);
    }
  }
});

test('a ticker feed publishes a verified first pass and retains in-window cached news when Qwen is empty', async () => {
  const originalFetch = globalThis.fetch;
  try {
    const listing = examples.find((i) => i.symbol === 'NIO');
    const now = Date.now(), published = Math.floor((now - 5000) / 1000);
    const url = 'https://finance.yahoo.com/markets/stocks/articles/nio-deliveries.html';
    const title = 'NIO reports new vehicle deliveries';
    const previous = { day: 'previous', checked: now - 86400000, newsMode: 'normal', coverage: { NIO: 'Verified' },
      stories: [{ symbol: 'NIO', title: 'NIO reports earnings', url: 'https://www.cnbc.com/2026/12/01/nio-earnings.html',
        accessCheckedAt: now - 86400000, published: now - 25 * 3600000, publisher: 'CNBC' }] };
    let early = false;
    globalThis.newsTestQwen = async () => { assert.equal(early, true); return {}; };
    let articlesRead = 0;
    globalThis.fetch = async (address) => {
      let body = '<rss><channel><title>Empty</title></channel></rss>', type = 'text/xml';
      if (address.startsWith('https://query1.finance.yahoo.com')) {
        type = 'application/json';
        body = JSON.stringify({ news: [{ title, publisher: 'Business Wire', link: url, type: 'STORY',
          relatedTickers: ['NIO'], providerPublishTime: published }] });
      } else if (address === url) {
        articlesRead++;
        type = 'text/html';
        body = '<meta property="og:title" content="' + title + '"><meta property="article:published_time" content="' +
          new Date(published * 1000).toISOString() + '"><article><p>' +
          'NIO reported deliveries for its latest range of battery electric vehicles. '.repeat(4) + '</p></article>';
      }
      return { ok: true, status: 200, headers: new Headers({ 'content-type': type }), url: address, text: async () => body };
    };
    const brief = await getBrief([listing], { ...defaultSettings, model: 'fixture' }, 'fixture', previous, async (first) => {
      early = true;
      assert.deepEqual(first.stories.map((story) => story.title), [title, previous.stories[0].title]);
    });
    assert.equal(early, true);
    assert.equal(brief.stories[0].publisher, 'Business Wire via Yahoo Finance');
    assert.deepEqual(brief.stories.map((story) => story.title), [title, previous.stories[0].title]);
    await getBrief([listing], { ...defaultSettings }, '', brief);
    assert.equal(articlesRead, 1);
    const expired = { ...brief, stories: brief.stories.map((s) => ({ ...s, accessCheckedAt: now - 16 * 60000 })) };
    await getBrief([listing], { ...defaultSettings }, '', expired);
    assert.equal(articlesRead, 2);
  } finally {
    globalThis.fetch = originalFetch;
    delete globalThis.newsTestQwen;
  }
});
