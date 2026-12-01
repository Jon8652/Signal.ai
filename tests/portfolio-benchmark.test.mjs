import test from 'node:test';
import assert from 'node:assert/strict';
import { benchmarkCloses, benchmarkComparison, loadBenchmark } from '../lib/portfolioBenchmark.ts';

const sec = iso => Date.parse(iso) / 1000;
const from = '2026-11-25', to = '2026-11-30', today = Date.parse(to + 'T18:00:00Z');
const chart = {
  meta: { symbol: '^GSPC', currency: 'USD', instrumentType: 'INDEX', dataGranularity: '1d',
    regularMarketTime: sec(to + 'T17:55:00Z'), currentTradingPeriod: { regular: { end: sec(to + 'T21:00:00Z') } } },
  timestamp: [from, '2026-11-27', to].map(d => sec(d + 'T14:30:00Z')), indicators: { quote: [{ close: [110, 121, 140] }] },
};
const closed = { [from]: 110, '2026-11-27': 121 };
const point = (day, index, value = 1200) => ({ day, index, value, openingIndex: .25 });

test('uses verified completed index closes and excludes delayed intraday bars even the next morning', () => {
  assert.deepEqual(benchmarkCloses(chart, from, to, today), closed);
  assert.deepEqual(benchmarkCloses(chart, from, to, today + 86400000), closed);
  const end = chart.meta.currentTradingPeriod.regular.end;
  const final = { ...chart, meta: { ...chart.meta, regularMarketTime: end } };
  assert.deepEqual(benchmarkCloses(final, from, to, end * 1000 + 60000), { ...closed, [to]: 140 });
  for (const meta of [{ symbol: 'SPY' }, { currency: 'EUR' }, { instrumentType: 'ETF' }, { dataGranularity: '1h' }])
    assert.throws(() => benchmarkCloses({ ...chart, meta: { ...chart.meta, ...meta } }, from, to, today));
});

test('compares only observed, valued matching dates without an invented opening return', () => {
  const points = [point('2026-11-24', 15), point(from, 2), point('2026-11-27', 2.1), point(to, 4)];
  const result = benchmarkComparison(points, closed);
  assert.equal(result.first, from); assert.equal(result.last, '2026-11-27');
  assert.ok(Math.abs(result.portfolio - 5) < 1e-9); assert.ok(Math.abs(result.benchmark - 10) < 1e-9);
  assert.equal(benchmarkComparison([point(from, 2), point('2026-11-27', 3, null)], closed), undefined);
  assert.equal(benchmarkComparison([point(from, 2)], closed), undefined);
});

test('opt-in history reuses cached closes over a narrower window and remains usable offline', async () => {
  let saved = null, calls = 0;
  const store = { getItem: async () => saved, setItem: async (_, value) => { saved = value; } };
  const read = async url => {
    calls++;
    assert.match(url, /%5EGSPC/);
    return JSON.stringify({ chart: { result: [chart] } });
  };
  assert.deepEqual(await loadBenchmark(from, to, store, today, read), closed);
  assert.deepEqual(await loadBenchmark('2026-11-27', to, store, today + 1000, read), closed);
  assert.equal(calls, 1);
  assert.deepEqual(await loadBenchmark(from, to, store, today + 86400000, async () => { throw Error('offline'); }), closed);
});
