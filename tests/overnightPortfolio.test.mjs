import assert from 'node:assert/strict';
import test from 'node:test';
import { addExtendedQuotes, overnightDay } from '../lib/extendedQuotes.ts';
import { portfolioSummary } from '../lib/portfolio.ts';
import { preferQuote } from '../lib/quotes.ts';
import { samplePortfolio } from './portfolio.fixture.mjs';

const t = Date.parse;
const night = t('2026-12-01T01:15:00-05:00');
const morning = t('2026-12-01T10:30:00-05:00');
const day = '2026-12-01';
const overnight = { session: 'Overnight', price: 155, at: night - 60000, source: 'Yahoo Finance', url: 'https://finance.yahoo.com/quote/NVDA/' };

function sample() {
  const { items, quotes } = samplePortfolio();
  for (const q of Object.values(quotes)) Object.assign(q, { daily: true, at: t('2026-11-30'), checked: night });
  return { items, quotes };
}

test('META and SOFI after-hours prints count once each, with the same prices used for value and P/L', () => {
  const { items, quotes } = sample();
  const closeDay = '2026-12-01', evening = t('2026-12-01T22:40:00Z');
  const held = items.filter(i => ['META', 'SOFI', 'BYDDY'].includes(i.symbol));
  held.find(i => i.symbol === 'META').position.shares = '2';
  for (const [symbol, close, after] of [['META', 647.97, 645.98], ['SOFI', 13.85, 13.80], ['BYDDY', 10, null]]) {
    Object.assign(quotes[symbol], { daily: false, at: t(closeDay + 'T21:00:00Z'), price: close,
      lastClose: { day: closeDay, price: close }, checked: evening });
    if (after) quotes[symbol].extended = { session: 'After-hours', at: evening - 60000, price: after,
      source: 'Robinhood', url: 'https://robinhood.com/us/en/stocks/' + symbol + '/' };
  }
  const card = portfolioSummary(held, quotes, evening).overnight;
  assert.equal(card.day, '2026-12-02');
  assert.equal(card.coverage, '2 overnight · 1 at close');
  assert.equal(card.value.toString(), '2181.96');
  assert.equal(card.gain.toString(), '-6.48');
  assert.deepEqual(card.rows.map(r => [r.symbol, r.kind, r.tradeSession, r.price]), [
    ['META', 'overnight', 'After-hours', 645.98], ['SOFI', 'overnight', 'After-hours', 13.80], ['BYDDY', 'close', undefined, 10],
  ]);
});

test('a single holding rolls from Friday after-hours to Sunday night to Monday pre-market, then intraday', () => {
  const { items, quotes } = sample(), item = items.find(i => i.symbol === 'META'), q = quotes.META;
  const fri = t('2026-12-04T18:00:00-05:00'), sun = t('2026-12-06T21:00:00-05:00'), mon = t('2026-12-07T08:00:00-05:00');
  Object.assign(q, { at: t('2026-12-04'), price: 100, checked: fri });
  const report = at => portfolioSummary([item], quotes, at).overnight;
  q.extended = { ...overnight, session: 'After-hours', price: 101, at: fri };
  assert.equal(report(fri).rows[0].price, 101);
  assert.equal(report(sun).rows[0].price, 101);
  q.overnight = { day: '2026-12-07', close: 100, trade: { price: 103, at: sun, source: 'Yahoo Finance', url: overnight.url } };
  assert.equal(report(mon).rows[0].price, 103, 'old-format overnight marks still work');
  q.extended = { ...q.extended, session: 'Pre-market', price: 104, at: mon };
  assert.equal(report(mon).coverage, '1 overnight');
  assert.equal(report(mon).rows[0].price, 104, 'newest eligible print wins across caches');
  const open = t('2026-12-07T09:35:00-05:00');
  Object.assign(q, { daily: false, price: 106, previous: 100, at: open });
  assert.equal(report(open).coverage, '1 intraday');
  assert.equal(report(open).rows[0].price, 106);
  assert.equal(report(t('2026-12-07T17:40:00-05:00')).coverage, '0 overnight · 1 at close');
});

test('overnight basket weights all seven holdings by shares and close fallbacks have zero session P/L', () => {
  const { items, quotes } = sample();
  quotes.NVDA.extended = overnight;
  quotes.AVGO.extended = { ...overnight, session: 'After-hours', price: 500 };
  const p = portfolioSummary(items, quotes, night);
  assert.equal(p.overnight.value.toString(), '1154');
  assert.equal(p.overnight.gain.toString(), '10');
  assert.deepEqual([p.overnight.trades, p.overnight.closes, p.overnight.comparable], [1,6,7]);
  assert.equal(p.total.toString(), '1144');
  items.find((i) => i.symbol === 'NVDA').position.shares = '1.725';
  quotes.NVDA.extended = { ...overnight, price: 149.59 };
  assert.equal(portfolioSummary(items, quotes, night).overnight.gain.toString(), '-0.70725');
});

test('the active session replaces last night’s price and keeps the preceding close as its baseline', () => {
  const { items, quotes } = sample();
  quotes.NVDA = { ...quotes.NVDA, daily: false, at: morning, price: 190, previous: 150,
    extended: { ...overnight, session: 'Pre-market', price: 900 },
    overnight: { day, trade: overnight, close: 150 } };
  const p = portfolioSummary(items, quotes, morning);
  assert.equal(p.overnight.value.toString(), '1224');
  assert.equal(p.overnight.gain.toString(), '80');
  assert.equal(p.overnight.coverage, '1 intraday · 6 at close');
  assert.equal(p.total.toString(), '1224');
});

test('new nights discard prior trades and do not use a cached mid-session trade as a close', () => {
  const { items, quotes } = sample();
  const next = t('2026-12-01T22:45:00-05:00');
  const nvda = items.find((i) => i.symbol === 'NVDA');
  Object.assign(quotes.NVDA, { price: 190, daily: false, previous: 150, at: morning, overnight: { day, trade: overnight, close: 150 } });
  const q = portfolioSummary([nvda], quotes, next).overnight;
  assert.deepEqual([q.trades, q.closes, q.comparable], [0,1,1]);
  assert.equal(q.value.toString(), '300'); // 2 × last known previous close, never 2 × the intraday trade.
  assert.deepEqual(q.olderCloseSymbols, ['NVDA']);
  assert.equal(overnightDay(t('2026-12-04T22:00:00-05:00')), '2026-12-07');
  assert.equal(overnightDay(t('2026-12-06T17:00:00-05:00')), '2026-12-07');
  assert.equal(overnightDay(t('2026-06-01T22:00:00-04:00')), '2026-06-02');
});

test('all open positions use the same verified prices as the portfolio, including delayed OTC trades', () => {
  const { items, quotes } = sample();
  for (const q of Object.values(quotes)) Object.assign(q, {
    daily: false, at: morning - 14 * 60000, previous: q.price - 1, overnight: { day, trade: overnight },
  });
  const { overnight: current, total } = portfolioSummary(items, quotes, morning);
  assert.equal(current.value.toString(), total.toString());
  assert.equal(current.label, 'Intraday');
  assert.equal(current.coverage, '7 intraday');
  assert.equal(current.gain.toString(), '78.25');
  assert.ok(current.rows.every(r => r.tradeAt === morning - 14 * 60000));
  const historical = portfolioSummary(items, quotes, morning, 'overnight').overnight;
  assert.ok(historical.rows.every(r => r.kind === 'overnight'));
});

test('venue hours isolate intraday, overnight, and close marks across European and US holdings', () => {
  const { items, quotes } = sample();
  const german = { ...items[0], symbol: 'EU', exchange: 'XETRA' };
  const us = items.find(i => i.symbol === 'NVDA');
  const early = t('2026-12-01T08:45:00Z');
  quotes.EU = { ...quotes.META, symbol: 'EU', daily: false, at: early - 60000, price: 109, previous: 100 };
  quotes.NVDA.extended = overnight;
  const mixed = portfolioSummary([german, us], quotes, early).overnight;
  assert.equal(mixed.label, 'Session');
  assert.equal(mixed.coverage, '1 intraday · 1 overnight');
  const late = t('2026-12-01T18:00:00Z');
  Object.assign(quotes.EU, { daily: true, at: t(day), price: 111 });
  Object.assign(quotes.NVDA, { daily: false, at: late - 60000, previous: 150, price: 160 });
  const closing = portfolioSummary([german, us], quotes, late).overnight;
  assert.equal(closing.rows.find(r => r.symbol === 'EU').price, 111);
  assert.equal(closing.coverage, '1 intraday · 1 at close');
  Object.assign(quotes.NVDA, { at: t('2026-11-30T15:30:00Z'), price: 999, lastClose: { day: '2026-11-30', price: 150 } });
  assert.equal(portfolioSummary([us], quotes, late).overnight.rows[0].price, 150);
});

test('a missing holding hides the basket subtotal; an overnight with no baseline only withholds P/L', () => {
  const { items, quotes } = sample();
  quotes.NVDA = { ...quotes.NVDA, price: 190, previous: null, daily: false, at: morning, overnight: { day, trade: overnight } };
  delete quotes.BYDDY;
  const p = portfolioSummary(items, quotes, morning).overnight;
  assert.equal(p.value, null);
  assert.equal(p.gain, null);
  assert.deepEqual(p.missingSymbols, ['BYDDY']);
  assert.deepEqual([...p.missingCloseSymbols].sort(), ['BYDDY','NVDA']);
  const { rows, value, gain } = portfolioSummary(items.filter((i) => i.symbol !== 'BYDDY'), quotes, morning).overnight;
  assert.equal(value.toString(), '1024');
  assert.equal(gain, null);
  assert.deepEqual(rows.filter((r) => r.kind === 'intraday').map((r) => [r.symbol, r.price, r.value.toString()]), [['NVDA', 190, '380']]);
  assert.deepEqual([p.intraday, p.trades, p.closes, p.comparable], [1, 0, 5, 5]);
});

test('all seven legacy positions count offline, including a dated OTC close and a verified preceding close from an older session', async () => {
  const { items, quotes } = sample();
  quotes.NVDA.extended = overnight;
  Object.assign(quotes.BYDDY, { at: t('2026-11-25'), checked: t('2026-11-25T22:00:00Z') });
  // Old installs have neither lastClose nor a closing date in the overnight cache.
  Object.assign(quotes.SOFI, { daily: false, at: t('2026-11-30T12:30:00-05:00'), price: 999,
    previous: null, overnight: { day: '2026-11-30', close: 5 } });
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => { throw Error('offline'); };
    await addExtendedQuotes(items, quotes, night);
    const p = portfolioSummary(items, quotes, night).overnight;
    assert.equal(p.value.toString(), '1154');
    assert.equal(p.gain.toString(), '10');
    assert.deepEqual(p.missingSymbols, []);
    assert.deepEqual([...p.olderCloseSymbols].sort(), ['BYDDY','SOFI']);
    assert.equal(p.rows.find((r) => r.symbol === 'BYDDY').closeDay, '2026-11-25');
    assert.equal(p.rows.find((r) => r.symbol === 'SOFI').closeDay, undefined);
    assert.equal(p.rows.length, 7);
  } finally { globalThis.fetch = original; }
});

test('a daily close survives replacement by intraday quotes and is available across a market holiday', () => {
  const { items, quotes } = sample();
  const item = items.find((i) => i.symbol === 'NVDA');
  const wed = { ...quotes.NVDA, at: t('2026-11-25'), checked: t('2026-11-25T23:00:00Z'), price: 150, previous: null };
  const tradingFriday = t('2026-11-27T11:00:00-05:00');
  const intraday = { ...wed, at: tradingFriday, checked: tradingFriday, price: 190, daily: false };
  const preferred = preferQuote(item, wed, intraday);
  assert.equal(preferred.price, 190);
  assert.equal(preferred.lastClose.day, '2026-11-25');
  const p = portfolioSummary([item], { NVDA: preferred }, tradingFriday).overnight;
  assert.equal(p.value.toString(), '380');
  assert.equal(p.gain.toString(), '80');
  assert.deepEqual(p.missingSymbols, []);
  assert.deepEqual(p.olderCloseSymbols, [], 'Wednesday is the previous session after Thanksgiving');
  assert.equal(preferQuote(item, undefined, intraday), intraday);
});

test('a different listing or future trade cannot supply the missing holding’s close', () => {
  const { items, quotes } = sample();
  const nio = items.find((item) => item.symbol === 'NIO');
  for (const quote of [
    { ...quotes.NIO, symbol: 'NVDA' },
    { ...quotes.NIO, currency: 'EUR' },
    { ...quotes.NIO, daily: false, previous: 9, at: night + 600000 },
  ]) {
    const p = portfolioSummary([nio], { NIO: quote }, night).overnight;
    assert.equal(p.value, null);
    assert.equal(p.gain, null);
    assert.deepEqual(p.missingSymbols, ['NIO']);
  }
});

test('a daytime cold open retrieves the completed overnight once per holding; watching alone adds no daytime page calls', async () => {
  const { items, quotes } = sample();
  const nvda = items.find((i) => i.symbol === 'NVDA');
  const nio = { ...items.find((i) => i.symbol === 'NIO'), position: undefined };
  // Last night's after-hours lookup could only check the regular close.
  quotes.NVDA.overnight = { day, close: 150, checked: t('2026-11-30T18:10:00-05:00') };
  const html = '<script data-sveltekit-fetched data-url="/finance/quote?symbols=NVDA">' + JSON.stringify({ body: JSON.stringify({
    quoteResponse: { result: [{ symbol: 'NVDA', exchange: 'NMS', currency: 'USD', overnightMarketPrice: 155, overnightMarketTime: night/1000 }] },
  }) }) + '</script>';
  const original = globalThis.fetch, requests = [];
  try {
    globalThis.fetch = async (url) => { requests.push(url); return new Response(html); };
    await addExtendedQuotes([nvda, nio], quotes, morning);
    await addExtendedQuotes([nvda, nio], quotes, morning + 60000);
    assert.equal(requests.length, 1);
    assert.equal(quotes.NVDA.overnight.trade.price, 155);
    assert.equal(quotes.NVDA.extended, undefined);
    assert.equal(quotes.NIO.overnight, undefined);
  } finally { globalThis.fetch = original; }
});

test('daily bar fallback handles a missing quote and a shortened session with an explicit close', async () => {
  const { items } = sample();
  const nvda = items.find((i) => i.symbol === 'NVDA'), quotes = {};
  const friday = t('2026-11-27T16:15:00-05:00');
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      if (url.includes('query1.finance.yahoo.com')) return new Response(JSON.stringify({ chart: { result: [{
        meta: { symbol: 'NVDA', exchangeName: 'NMS', currency: 'USD', dataGranularity: '1d', priceHint: 2,
          currentTradingPeriod: { regular: { start: t('2026-11-27T09:30:00-05:00')/1000, end: t('2026-11-27T13:00:00-05:00')/1000 } } },
        timestamp: [t('2026-11-27T09:30:00-05:00')/1000], indicators: { quote: [{ close: [150.550003051] }] },
      }] } }));
      return new Response(JSON.stringify({ results: [] }));
    };
    await addExtendedQuotes([nvda], quotes, friday);
    assert.equal(quotes.NVDA.overnight.close, 150.55);
    assert.equal(quotes.NVDA.overnight.day, '2026-11-30');
    assert.equal(quotes.NVDA.daily, true);
    assert.equal(quotes.NVDA.overnight.trade, undefined);
  } finally { globalThis.fetch = original; }
});
