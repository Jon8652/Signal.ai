import test from 'node:test';
import assert from 'node:assert/strict';
import { listedQuotes, withinTradingHours, preferQuote, needsIntraday } from '../lib/quotes.ts';
import { portfolioSummary, holdingsHeatmap } from '../lib/portfolio.ts';
import { overnightDay } from '../lib/extendedQuotes.ts';
import { benchmarkComparison, chartPeriod } from '../lib/portfolioBenchmark.ts';
import { usCloseMinute } from '../lib/usSession.ts';

const item = { symbol: 'XYZ', exchange: 'NYSE', currency: 'USD', name: 'Example', position: { shares: '10', average: '90' } };
const at = Date.parse('2026-11-25T19:00Z');
test('restored position never inherits a conflicting quote or its extended price', () => {
  const good = { symbol: 'XYZ', exchange: 'NYSE', currency: 'USD', price: 120, previous: 100, at, daily: false };
  for (const mismatch of [{exchange:'NASDAQ'}, {symbol:'X'}, {currency:'EUR'}]) {
    const wrong = { ...good, ...mismatch, extended: {price: 150, at: at + 3600000} };
    const map = {XYZ: wrong};
    assert.deepEqual(listedQuotes([item], map), {});
    assert.equal(needsIntraday(item, wrong, at), true);
    assert.equal(preferQuote(item, wrong, null), undefined);
    assert.deepEqual(preferQuote(item, wrong, good), good);
    const result = portfolioSummary([item], map, at);
    assert.equal(result.total.toNumber(), 0);
    assert.equal(result.overnight.value, null);
    assert.equal(holdingsHeatmap(result).tiles.length, 0);
  }
  assert.equal(portfolioSummary([item], {XYZ: good}, at).total.toNumber(), 1200);
  assert.equal(portfolioSummary([{...item, exchange:'OTCPK'}], {XYZ:{...good, exchange:'OTCQX'}}, at).total.toNumber(), 1200);
});
test('US quote and overnight boundaries match the Android holiday and DST schedule', () => {
  for (const [day, end] of Object.entries({
    '2026-11-25':960, '2026-11-26':0, '2026-11-27':780, '2026-04-03':0,
    '2026-12-24':780, '2026-07-03':0, '2028-07-03':780,
  })) assert.equal(usCloseMinute(day), end, day);
  for (const [time, open] of [
    ['11-25T19:00',true], ['11-26T19:00',false], ['11-27T19:00',false],
    ['11-27T17:59',true], ['11-27T18:00',false],
    ['03-06T20:30',true], ['03-09T20:30',false], ['10-30T20:30',false], ['11-02T20:30',true],
  ]) assert.equal(withinTradingHours(item, Date.parse('2026-' + time + 'Z')), open, time);
  assert.equal(overnightDay(Date.parse('2026-11-25T21:00Z')), '2026-11-27');
  assert.equal(overnightDay(Date.parse('2026-11-27T18:00Z')), '2026-11-30');
});
test('comparison rebases chart and row together and retains the earlier dated return', () => {
  const history = [100,110,121].map((value, i) => {
    const day = '2026-12-0' + (i + 1);
    return { day, at: Date.parse(day + (i === 1 ? 'T18:00Z' : 'T21:00Z')), value, gain:value-100, index:value/100, openingIndex:i===2?1.1:1 };
  });
  const closes = {'2026-12-02':500, '2026-12-03':505};
  const period = chartPeriod(history, history.slice(1), closes);
  assert.equal(period.fullStart, '2026-12-01');
  assert.equal(period.fullReturn.toFixed(2), '21.00');
  assert.deepEqual(period.beforeClose, ['2026-12-02']);
  assert.equal(((period.visible.at(-1).index / period.baseIndex - 1)*100).toFixed(2), '10.00');
  assert.equal(benchmarkComparison(history, closes).portfolio.toFixed(2), '10.00');
});
