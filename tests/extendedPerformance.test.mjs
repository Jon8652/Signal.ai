import test from 'node:test';
import assert from 'node:assert/strict';
import { addExtendedQuotes, parseRobinhoodExtended, parseYahooExtendedPage, visibleExtended } from '../lib/extendedQuotes.ts';
import { performanceFromChart } from '../lib/stockPerformance.ts';
import { parseCnbc } from '../lib/quotes.ts';
import { portfolioSummary } from '../lib/portfolio.ts';

const nvda = { symbol: 'NVDA', name: 'NVIDIA', exchange: 'NASDAQ', currency: 'USD' };
const t = (s) => Date.parse(s);
const night = t('2026-12-01T06:15:00Z'); // 01:15 ET Tuesday
const overnight = { overnightMarketTime: { raw: (night - 60000) / 1000 }, overnightMarketPrice: { raw: 165 } };
const identity = { symbol: 'NVDA', exchange: 'NMS', currency: 'USD' };
const page = (...rows) => '<script type="application/json" data-sveltekit-fetched data-url="https://query1.finance.yahoo.com/v7/finance/quote?symbols=NVDA">' +
  JSON.stringify({ body: JSON.stringify({ quoteResponse: { result: rows } }) }) + '</script>';
const regular = { symbol: 'NVDA', price: 160, previous: 155, at: t('2026-11-30T21:00:00Z'), checked: night,
  currency: 'USD', daily: false, delayed: true, source: 'CNBC', url: 'https://www.cnbc.com/quotes/NVDA' };

test('overnight uses the explicit price, instrument, currency, venue and venue timestamp', () => {
  const html = page({ ...identity, symbol: 'META', ...overnight, overnightMarketPrice: 1500 }, { ...identity, ...overnight });
  const ext = parseYahooExtendedPage(html, nvda, night);
  assert.equal(ext.session, 'Overnight');
  assert.equal(ext.price, 165);
  assert.equal(ext.at, night - 60000);
  for (const changed of [{ exchange: 'GER' }, { symbol: 'NVDL' }, { currency: 'EUR' }, { overnightMarketTime: 0 },
    { overnightMarketPrice: -4 }, { overnightMarketTime: (night + 70000) / 1000 }, { overnightMarketTime: (night - 86400000) / 1000 }])
    assert.equal(parseYahooExtendedPage(page({ ...identity, ...overnight, ...changed }), nvda, night), undefined);
  assert.equal(visibleExtended(nvda, { ...regular, extended: ext }, night), ext);
  assert.equal(visibleExtended(nvda, { ...regular, extended: ext }, t('2026-12-01T10:00:00Z')), undefined);
  assert.equal(visibleExtended(nvda, { ...regular, extended: ext }, t('2026-12-05T06:05:00Z')), undefined);
});

test('extended session qualification handles Sunday evening, Friday close, DST and stale caches', () => {
  for (const [stamp, label, key] of [
    ['2026-05-31T21:01:00-04:00', 'Overnight', 'overnight'],
    ['2026-12-01T06:00:00-05:00', 'Pre-market', 'pre'],
    ['2026-12-04T19:59:00-05:00', 'After-hours', 'post'],
  ]) {
    const at = t(stamp);
    const q = parseYahooExtendedPage(page({ ...identity, [key + 'MarketPrice']: 150, [key + 'MarketTime']: at / 1000 }), nvda, at);
    assert.equal(q.session, label);
  }
  const fri = t('2026-12-04T20:15:00-05:00');
  assert.equal(parseYahooExtendedPage(page({ ...identity, overnightMarketPrice: 150, overnightMarketTime: fri / 1000 }), nvda, fri), undefined);
  const pre = t('2026-12-01T08:00:00-05:00');
  const ext = parseYahooExtendedPage(page({ ...identity, preMarketPrice: 150, preMarketTime: pre / 1000 }), nvda, pre);
  assert.equal(visibleExtended(nvda, { ...regular, daily: true, at: t('2026-12-01'), extended: ext }, pre), undefined);
});

test('Robinhood uses a dated non-regular trade and cannot turn a frozen post-market print or bid into overnight', () => {
  const source = { symbol: 'NVDA', state: 'active', has_traded: true, last_non_reg_trade_price: '165',
    last_non_reg_trade_price_source: 'boats', venue_last_non_reg_trade_time: '2026-12-01T06:14:00.123456789Z' };
  assert.equal(parseRobinhoodExtended(source, nvda, night).at, t('2026-12-01T06:14:00.123Z'));
  assert.equal(parseRobinhoodExtended({ ...source, last_non_reg_trade_price_source: 'nls' }, nvda, night), undefined);
  assert.equal(parseRobinhoodExtended({ ...source, venue_last_non_reg_trade_time: '2026-12-01T00:59:59Z', updated_at: new Date(night).toISOString() }, nvda, night), undefined);
  assert.equal(parseRobinhoodExtended({ ...source, last_non_reg_trade_price: null, bid_price: 200 }, nvda, night), undefined);
});

test('a fresh batch trade preserves regular valuation and avoids a second provider call', async () => {
  const before = globalThis.fetch, requests = [];
  const ext = { symbol: 'NVDA', state: 'active', has_traded: true, last_non_reg_trade_price: 171,
    last_non_reg_trade_price_source: 'boats', venue_last_non_reg_trade_time: new Date(night).toISOString() };
  try {
    globalThis.fetch = async (url) => { requests.push(url); return new Response(JSON.stringify({ results: [ext] })); };
    const quotes = { NVDA: { ...regular } };
    await addExtendedQuotes([nvda], quotes, night);
    assert.equal(quotes.NVDA.extended.price, 171);
    assert.equal(quotes.NVDA.extended.checked, night);
    assert.equal(quotes.NVDA.price, 160);
    assert.equal(quotes.NVDA.previous, 155);
    assert.equal(requests.length, 1);
    await addExtendedQuotes([nvda], quotes, t('2026-12-01T10:00:00-05:00'));
    assert.equal(quotes.NVDA.extended, undefined);
    assert.equal(requests.length, 1);
  } finally { globalThis.fetch = before; }
});

test('a past after-hours print is recovered, survives an offline restart and yields to a newer pre-market print', async (context) => {
  const holding = { ...nvda, position: { shares: '2', average: '140' } };
  const post = t('2026-11-30T17:40:00-05:00'), pre = t('2026-12-01T07:15:00-05:00');
  const row = { symbol: 'NVDA', state: 'active', has_traded: true, last_non_reg_trade_price: '161',
    last_non_reg_trade_price_source: 'nls', venue_last_non_reg_trade_time: new Date(post).toISOString() };
  const fetchBatch = context.mock.method(globalThis, 'fetch', async () => Response.json({ results: [row] }));
  const offline = async () => { throw Error('offline'); };
  let quotes = { NVDA: { ...regular, lastClose: { day: '2026-11-30', price: 160 } } };
  const snapshot = now => {
    const card = portfolioSummary([holding], quotes, now).overnight;
    return [card.coverage, card.rows[0].tradeSession, card.value.toString(), card.gain.toString()];
  };
  await addExtendedQuotes([holding], quotes, night, undefined, offline);
  assert.equal(quotes.NVDA.extended, undefined, 'an earlier session is not advertised as a live overnight print');
  assert.deepEqual(snapshot(night), ['1 overnight', 'After-hours', '322', '2']);
  quotes = JSON.parse(JSON.stringify(quotes));
  fetchBatch.mock.mockImplementation(offline);
  await addExtendedQuotes([holding], quotes, night + 60000, undefined, offline);
  assert.deepEqual(snapshot(night + 60000), ['1 overnight', 'After-hours', '322', '2']);
  const html = page({ ...identity, postMarketPrice: 161, postMarketTime: post / 1000,
    preMarketPrice: 158, preMarketTime: pre / 1000 });
  await addExtendedQuotes([holding], quotes, pre, undefined, async () => html);
  assert.equal(visibleExtended(holding, quotes.NVDA, pre).session, 'Pre-market');
  assert.deepEqual(snapshot(pre), ['1 overnight', 'Pre-market', '316', '-4']);
});

test('date-only CNBC observations before the open retain the correct prior regular close', () => {
  const row = { ...nvda, code: 0, type: 'STOCK', currencyCode: 'USD', last_time: '2026-11-30', last: '152.55',
    previous_day_closing: '152.55', change: '+2.06' };
  const q = parseCnbc(row, night).quote;
  assert.equal(q.previous, 150.49);
  assert.equal(q.daily, true);
});

const chart = {
  meta: { symbol: 'NVDA', exchangeName: 'NMS', currency: 'USD', dataGranularity: '1d', regularMarketPrice: 125,
    regularMarketTime: t('2026-12-01T20:50:00Z') / 1000, regularMarketDayHigh: 128, regularMarketDayLow: 115,
    chartPreviousClose: 1 },
  timestamp: ['2025-12-31','2026-11-23','2026-11-24','2026-11-25','2026-11-27','2026-11-30','2026-12-01'].map((day) => t(day + 'T14:30:00Z') / 1000),
  indicators: { quote: [{ close: [50,100,102,101,104,120,125] }] },
};
const end = t('2026-12-01T20:52:00Z');
test('technical analysis uses verified previous close, five sessions back and the prior year-end close', () => {
  const facts = performanceFromChart(nvda, chart, end);
  assert.match(facts[0].detail, /\+4\.17%.*2026-11-30/);
  assert.match(facts[1].detail, /\+25\.00%.*2026-11-23/);
  assert.match(facts[2].detail, /\+150\.00%.*2025-12-31/);
  assert.match(facts[3].detail, /115.00.*128.00/);
  assert.ok(facts.every((item) => item.url.includes('NVDA/history')));
  assert.match(performanceFromChart(nvda, chart, end + 86400000)[0].label, /Last regular session/);
  assert.match(performanceFromChart(nvda, { ...chart, indicators: { quote: [{ close: [null,100,102,101,104,120,125] }] } }, end)[2].detail, /unavailable/);
  assert.ok(performanceFromChart({ ...nvda, currency: 'EUR' }, chart, end).every((i) => i.detail.includes('unavailable')));
});
