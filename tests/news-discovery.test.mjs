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
  if (spec === './aiClient') return code('export const complete=(...args)=>globalThis.newsTestQwen(...args), searchProvider=complete');
  if (context.parentURL?.includes('/lib/') && spec.startsWith('.') && !spec.endsWith('.ts')) return next(spec + '.ts', context);
  return next(spec, context);
} });
test.after(() => hooks.deregister());
const { getBrief } = await import('../lib/news.ts');

test('an interrupted Qwen sweep keeps completed ticker batches and retries only missing searches for the same request', async t => {
  const settings = {...defaultSettings,model:'fixture',newsMode:'normal'};
  const stocks = examples.slice(0,4), request = {requestedAt:Date.now(),scope:'fixture'};
  t.mock.method(globalThis,'fetch',async()=>({ok:true,text:async()=>'<rss><channel><title>Fixture</title></channel></rss>'}));
  const calls = [];
  let failing = true;
  globalThis.newsTestQwen = async (_settings, _key, prompt, tool) => {
    assert.equal(tool,'articles');
    const symbols=JSON.parse(prompt.split('; listings: ')[1]).map(q=>q.symbol);
    calls.push(symbols);
    if(failing && symbols.includes(stocks[3].symbol)) throw Error('temporary search outage');
    return {articles:[]};
  };
  t.after(()=>{delete globalThis.newsTestQwen;});
  const checkpoints=[];
  const run=(previous,state)=>getBrief(stocks,settings,'key',previous,async b=>{checkpoints.push(b);},
    new AbortController().signal,false,state);
  const partial=await run(undefined,request);
  const first=['Market',stocks[0].symbol,stocks[1].symbol], missing=stocks.slice(2).map(s=>s.symbol);
  assert.equal(partial.partial,true);
  assert.deepEqual(partial.pendingSearch.searched,first);
  assert.ok(checkpoints.some(b=>b.pendingSearch?.searched.length===3),'the batch survives even if Android kills JS before the final save');
  calls.length=0; failing=false;
  const complete=await run(partial,request);
  assert.deepEqual(calls,[missing]);
  assert.equal(complete.pendingSearch,undefined);
  assert.equal(complete.partial,undefined);
  calls.length=0;
  await run(partial,{...request,scope:'changed preferences'});
  assert.deepEqual(calls,[first,missing]);
});

test('a fast verified publisher is displayed before the slow feed finishes, without a Qwen key', { timeout: 3500 }, async t => {
  const gate = Promise.withResolvers(), first = Promise.withResolvers();
  const address = 'https://www.bbc.com/news/articles/marketmorning';
  const title = 'Stock markets rise on strong earnings';
  const stamp = new Date(Date.now() - 60000);
  t.mock.method(globalThis, 'fetch', async url => {
    if (url === address) return { ok: true, url, headers: new Headers({ 'content-type': 'text/html' }),
      text: async () => '<meta property="og:title" content="' + title + '"><meta property="article:published_time" content="' +
        stamp.toISOString() + '"><article><p>' + 'Markets gained after companies reported higher earnings. '.repeat(5) + '</p></article>' };
    let items = '';
    if (url === 'https://feeds.bbci.co.uk/news/business/rss.xml')
      items = '<item><title>' + title + '</title><link>' + address + '</link><pubDate>' + stamp.toUTCString() + '</pubDate></item>';
    else await gate.promise;
    return { ok: true, text: async () => '<rss><channel>' + items + '</channel></rss>' };
  });
  const pending = getBrief([], defaultSettings, '', undefined, async b => first.resolve(b), new AbortController().signal, true);
  try {
    const b = await first.promise;
    assert.equal(b.stories[0].url, address);
    assert.equal(b.partial, true);
  } finally { gate.resolve(); }
  assert.equal((await pending).partial, undefined);
});

test('two typical-size RSS replies parse on separate idle turns and cancellation skips the waiting reply', async t => {
  const { parseFeed } = await import('../lib/newsDiscovery.ts');
  const originalIdle = globalThis.requestIdleCallback;
  t.after(() => {
    if (originalIdle) globalThis.requestIdleCallback = originalIdle;
    else delete globalThis.requestIdleCallback;
  });
  const idle = [];
  globalThis.requestIdleCallback = callback => idle.push(callback);
  const now = Date.now(), feed = 'https://feeds.bbci.co.uk/news/business/rss.xml';
  const xml = '<rss><channel>' + Array.from({ length: 80 }, (_, i) =>
    '<item><link>https://www.bbc.com/news/articles/story' + i + '</link><title>Company reports quarterly earnings ' + i +
    '</title><description>Market coverage of the company and its latest sales numbers.</description><pubDate>' +
    new Date(now - 60000).toUTCString() + '</pubDate></item>').join('') + '</channel></rss>';
  const controller = new AbortController();
  const first = parseFeed(xml, now, feed, 'normal');
  const second = parseFeed(xml, now, feed, 'normal', controller.signal);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(idle.length, 1);
  idle.shift()();
  assert.equal((await first).length, 80);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(idle.length, 1);
  controller.abort();
  await assert.rejects(second, /interrupted/);
});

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
