import test from 'node:test';
import assert from 'node:assert/strict';
import { makeBudget } from '../lib/budget.ts';
import { parseCnbc, parseYahoo, parseAlpha, parseNasdaq, needsIntraday, matchesYahooListing, withinTradingHours, quoteSessionDay } from '../lib/quotes.ts';
import { restoreSettings, valuation, positiveDecimal, normalizeBase } from '../lib/domain.ts';
import { selectEvidence } from '../lib/evidence.ts';

const now = Date.parse('2026-11-30T15:20:00Z');
test('cached market minutes keep venue dates and opening boundaries distinct across spring DST', () => {
  const us = { exchange: 'NASDAQ', currency: 'USD' }, eu = { exchange: 'XETRA', currency: 'EUR' };
  const at = iso => Date.parse('2026-03-09T' + iso + 'Z');
  const day = (listing, time) => quoteSessionDay(listing, { at: at(time), daily: false });
  assert.equal(day(us, '00:05:00'), '2026-03-08');
  assert.equal(day(eu, '00:05:00'), '2026-03-09');
  assert.equal(withinTradingHours(us, at('13:29:59.999')), false);
  assert.equal(withinTradingHours(us, at('13:30:00.000')), true);
  assert.equal(withinTradingHours(eu, at('16:30:00')), false);
  assert.equal(withinTradingHours(us, at('16:30:00')), true);
  assert.equal(withinTradingHours(us, at('20:00:00')), false);
  assert.equal(quoteSessionDay(us, { at: at('00:05:00'), daily: true }), '2026-03-09');
});

test('matched US OTC tickers tolerate different tier names while rejecting other securities and exchanges', () => {
  const xiaomi = {symbol:'XIACY', exchange:'OTCQB', currency:'USD'};
  for (const [item, tier] of [[xiaomi, 'PNK'], [{ ...xiaomi, exchange: 'OTCQX'}, 'OQX']])
    assert.equal(matchesYahooListing(item.symbol, 'USD', tier, item), true);
  assert.equal(matchesYahooListing('1810.HK', 'HKD', 'HKG', xiaomi), false);
  assert.equal(matchesYahooListing('XIACF', 'USD', 'PNK', xiaomi), false);
  assert.equal(matchesYahooListing('XIACY', 'USD', 'NMS', xiaomi), false);
});
const row = {
  code: 0,
  type: 'STOCK',
  name: 'BYD Company',
  currencyCode: 'USD',
  exchange: 'OTCPK',
  symbol: 'BYDDY',
  last: '10.30',
  previous_day_closing: '10.20',
  last_time: '2026-11-30T10:05:00.000-0500',
  realTime: 'false',
};
const { listing, quote } = parseCnbc(row, now);
test('daily refresh defaults on for new and existing installs and remembers a saved opt-out', () => {
  assert.equal(restoreSettings(null).dailyRefresh, true);
  assert.equal(restoreSettings({ newsMode: 'flexible' }).dailyRefresh, true);
  assert.equal(restoreSettings({ dailyRefresh: false }).dailyRefresh, false);
});
test('updating a saved install drops the education preference and retains active settings', () => {
  const saved = { ...restoreSettings(null), base: 'https://example.org/v1', model: 'custom', topics: 'chips',
    newsMode: 'flexible', dailyRefresh: false, privateMode: true };
  assert.deepEqual(restoreSettings({ ...saved, education: true }), saved);
});
test('OTC uses source time, unit, venue and previous close', () => {
  assert.equal(quote.at, now - 15 * 60000);
  assert.equal(quote.delayed, true);
  assert.equal(needsIntraday(listing, quote, now), false);
  assert.equal(needsIntraday(listing, quote, now + 60000), true);
  assert.equal(parseCnbc({ ...row, last_time: 'today' }, now), null);
  assert.equal(parseCnbc({ ...row, last_time: '2028-01-01T12:00:00Z' }, now), null);
});
test('cross listings and prices without matching provenance are rejected', () => {
  const meta = {
    symbol: 'BYDDY',
    exchangeName: 'PNK',
    currency: 'USD',
    regularMarketPrice: 10.3,
    regularMarketTime: quote.at / 1000,
  };
  assert.equal(parseYahoo(meta, listing, now).price, 10.3);
  for (const invalid of [
    { symbol: '1211.HK' },
    { exchangeName: 'HKG' },
    { currency: 'HKD' },
    { regularMarketTime: 0 },
  ])
    assert.equal(parseYahoo({ ...meta, ...invalid }, listing, now), null);
  assert.equal(
    parseAlpha(
      { '01. symbol': 'NIO', '05. price': '3', '07. latest trading day': '2026-11-27' },
      listing,
      now,
    ),
    null,
  );
});
test('daily closes retain trading date and cannot satisfy an intraday query', () => {
  const daily = parseAlpha(
    { '01. symbol': 'BYDDY', '05. price': '10.2', '07. latest trading day': '2026-11-27' },
    listing,
    now,
  );
  assert.equal(daily.daily, true);
  assert.equal(daily.previous, null);
  assert.equal(needsIntraday(listing, daily, now), true);
});
test('Nasdaq fallback resolves Eastern market time and verifies venue', () => {
  const stock = { ...listing, symbol: 'META', exchange: 'NASDAQ' };
  const data = {
    symbol: 'META',
    exchange: 'NASDAQ-GS',
    primaryData: {
      lastSalePrice: '$10.30',
      netChange: '+0.10',
      isRealTime: true,
      lastTradeTimestamp: 'Nov 30, 2026 10:05 AM ET',
    },
  };
  assert.equal(parseNasdaq(data, stock, now).at, quote.at);
  assert.equal(parseNasdaq(data, stock, now).previous, 10.2);
  assert.equal(parseNasdaq(data, { ...stock, exchange: 'NYSE' }, now), null);
});
test('fractional positions use decimal arithmetic and cannot mix currencies', () => {
  const item = { ...listing, watched: true, position: { shares: '1.25', average: '10.1' } };
  const v = valuation(item, quote);
  assert.equal(v.value.toString(), '12.875');
  assert.equal(v.gain.toString(), '0.25');
  assert.equal(v.day.toString(), '0.125');
  assert.equal(valuation({ ...item, currency: 'EUR' }, quote), null);
  assert.equal(positiveDecimal('-1'), false);
  assert.equal(positiveDecimal('0'), false);
  assert.equal(positiveDecimal('0', true), true);
});
test('only fetched evidence can render even when a model invents digits or spells out a price', () => {
  const evidence = [
    {
      title: 'Company reports earnings',
      url: 'https://example.com/story',
      publisher: 'Issuer',
      symbol: 'NIO',
      published: now,
    },
  ];
  const result = selectEvidence(evidence, [7, 'the price is one hundred dollars', { price: 999 }, 0, 0]);
  assert.deepEqual(result.ordered, evidence);
  assert.equal(result.insights.length, 1);
  assert.ok(!JSON.stringify(result).includes('hundred'));
  assert.equal(selectEvidence([], ['A price']).curated, false);
});
test('25 reservations persist across restarts and concurrent requests', async () => {
  let ledger = Array(24).fill(now),
    time = now;
  const build = () =>
    makeBudget(
      async () => ledger,
      async (r) => {
        ledger = r;
      },
      () => time,
    );
  const reserve = build();
  assert.deepEqual(await Promise.all([reserve(), reserve(), reserve()]), [true, false, false]);
  assert.equal(await build()(), false);
  time += 86400000;
  assert.equal(await build()(), true);
  const fail = makeBudget(
    async () => [],
    async () => {
      throw Error('disk full');
    },
  );
  await assert.rejects(fail());
});
test('provider URL normalization keeps the configured path', () => {
  assert.equal(
    normalizeBase('https://dashscope-intl.aliyuncs.com/compatible-mode/v1/'),
    'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
  );
  assert.throws(() => normalizeBase('http://example.com'));
  assert.throws(() => normalizeBase('https://key@host/v1'));
});
