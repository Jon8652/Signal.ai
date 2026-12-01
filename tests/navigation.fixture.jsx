// Phone-sized navigation fixture using the real Home, storage and refresh hooks.
// The quote response is released by the driver after switching away from Portfolio.
import { createRoot } from 'react-dom/client';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import webSecureStore from 'expo-secure-store/build/ExpoSecureStore.web';
import Home from '../app/index';
import { SystemThemeProvider } from '../components/ui';
import { samplePortfolio } from './portfolio.fixture.mjs';

const { items, quotes } = samplePortfolio();
const prefix = '@signal/personal-v1/';
webSecureStore.getValueWithKeyAsync = async () => null;
const now = Date.parse('2026-12-01T16:10:00Z');
Date.now = () => now;
const history = [];
const scenario = new URLSearchParams(location.search);
if (scenario.has('slowKeys')) {
  const keysReady = new Promise(resolve => { window.releaseNavigationKeys = resolve; });
  webSecureStore.getValueWithKeyAsync = async key => {
    await keysReady;
    return key.startsWith('signal.ai.') ? 'saved-fixture-key' : null;
  };
  localStorage.setItem(prefix + 'settings', JSON.stringify({ newsMode: 'normal', model: 'fixture-model' }));
}
if (scenario.has('longPortfolio')) {
  while (items.length < 28) {
    const symbol = 'ST' + items.length;
    items.push({ ...items[0], symbol, name: 'Test company ' + symbol });
    quotes[symbol] = { ...quotes.META, symbol };
  }
  localStorage.setItem(prefix + 'settings', JSON.stringify({ newsMode: 'normal', privateMode: true, education: true }));
}
if (scenario.has('fullBrief')) {
  while (items.length < 20) {
    const symbol = 'ST' + items.length;
    items.push({ symbol, name: 'Test Issuer ' + symbol, exchange: 'NASDAQ', currency: 'USD', watched: true });
  }
  const symbols = ['Market', ...items.map((item) => item.symbol)];
  const stories = symbols.flatMap((symbol) => Array.from({ length: 5 }, (_, n) => ({
    symbol, title: (symbol === 'Market' ? 'Stock markets' : '$' + symbol) + ' earnings update ' + (n + 1),
    summary: 'This fixture contains the publisher preview for a recent earnings report. '.repeat(3),
    url: 'https://www.bbc.com/news/articles/' + symbol.toLowerCase() + n,
    publisher: 'BBC News', published: now - (n + 1) * 3600000, accessCheckedAt: now,
  })));
  history.push({ day: '2026-12-01', checked: now, newsMode: 'normal', stories,
    coverage: Object.fromEntries(symbols.map((symbol) => [symbol, 'Verified'])) });
}
localStorage.setItem(prefix + 'instruments', JSON.stringify(items));
localStorage.setItem(prefix + 'snapshot', JSON.stringify({ quotes, history }));
let release;
const held = new Promise((resolve) => { release = resolve; });
window.releaseNavigationQuotes = release;
// Keep the real RSS discovery, article verification, cache and rendering paths active.
// Only the provider/network boundaries are simulated in this scenario.
const providerRows = new Map();
let rss;
const news = { requested: 0, delivered: 0, bytes: 0, lastDelivery: 0 };
if (scenario.has('busyNews') && history[0]) {
  const widgets = '<script type="application/json">' + JSON.stringify(Array.from({ length: 2400 },
    (_, id) => ({ id, type: 'related', title: 'Related coverage', section: 'Business and financial markets', image: '/images/related-story-thumb.jpg' }))) + '</script>';
  const feed = history[0].stories.map((story) => {
    const title = story.title.replace('earnings update', 'reports quarterly earnings');
    const published = new Date(story.published);
    const summary = story.symbol + ' reported quarterly earnings and the company updated investors on its outlook for the next quarter. ';
    providerRows.set(story.url, () => '<html lang="en"><head><meta property="og:title" content="' + title +
      '"><meta property="article:published_time" content="' + published.toISOString() + '"></head><body><article><h1>' +
      title + '</h1><p>' + summary + '</p><p>' + summary + '</p></article>' + widgets + '</body></html>');
    return '<item><title>' + title + '</title><link>' + story.url + '</link><description>' +
      summary + '</description><pubDate>' + published.toUTCString() + '</pubDate></item>';
  });
  rss = '<rss><channel>' + feed.join('') + '</channel></rss>';
  window.navigationNews = news;
}
globalThis.fetch = async (url) => {
  const href = String(url);
  if (rss && href === 'https://feeds.bbci.co.uk/news/business/rss.xml') return new Response(rss);
  if (providerRows.has(href)) {
    const request = ++news.requested;
    await new Promise((resolve) => setTimeout(resolve, 275 + request % 4 * 40));
    const body = providerRows.get(href)();
    news.delivered++;
    news.bytes += body.length;
    news.lastDelivery = performance.now();
    return new Response(body, { headers: { 'Content-Type': 'text/html' } });
  }
  if (!String(url).startsWith('https://quote.cnbc.com/')) throw new Error('No other fixture data');
  await held;
  const rows = items.filter((i) => quotes[i.symbol]).map((i) => ({
    symbol: i.symbol, currencyCode: i.currency, code: 0, type: 'STOCK', name: i.name, exchange: i.exchange,
    last: i.symbol === 'NVDA' ? 155 : quotes[i.symbol].price,
    last_time: new Date(now - 1000).toISOString(), previous_day_closing: quotes[i.symbol].previous,
  }));
  return Response.json({ FormattedQuoteResult: { FormattedQuote: rows } });
};
createRoot(document.getElementById('root')).render(<SafeAreaProvider><SystemThemeProvider><Home /></SystemThemeProvider></SafeAreaProvider>);
