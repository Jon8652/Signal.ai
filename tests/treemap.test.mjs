import test from 'node:test';
import assert from 'node:assert/strict';
import { holdingsHeatmap, portfolioSummary } from '../lib/portfolio.ts';
import { layoutTreemap, weightText } from '../lib/treemap.ts';
import { samplePortfolio } from './portfolio.fixture.mjs';

const regularHours = Date.parse('2026-11-30T16:05:00Z');

function verifyAreas(tiles, width, height) {
  const frames = layoutTreemap(tiles, width, height);
  assert.equal(frames.length, tiles.length);
  for (const [i, r] of frames.entries()) {
    assert.ok(r.width > 0 && r.height > 0);
    assert.ok(r.left >= 0 && r.top >= 0);
    assert.ok(r.left + r.width <= width + 1e-8 && r.top + r.height <= height + 1e-8);
    const actual = (r.width * r.height) / (width * height);
    assert.ok(Math.abs(actual / tiles[i].weight - 1) < 1e-9, 'area for tile ' + i);
    for (const other of frames.slice(0, i)) {
      const overlapX = Math.min(r.left + r.width, other.left + other.width) - Math.max(r.left, other.left);
      const overlapY = Math.min(r.top + r.height, other.top + other.height) - Math.max(r.top, other.top);
      assert.ok(overlapX < 1e-8 || overlapY < 1e-8);
    }
  }
  const filled = frames.reduce((sum, r) => sum + r.width * r.height, 0);
  assert.ok(Math.abs(filled - width * height) < 1e-6);
}

test('the seven example tickers occupy their market-value shares in portrait and landscape', () => {
  const { items, quotes } = samplePortfolio();
  const { tiles } = holdingsHeatmap(portfolioSummary(items, quotes, regularHours));
  assert.deepEqual(tiles.map((t) => weightText(t.weight)), ['26.2%', '21.9%', '17.5%', '13.1%', '13.1%', '7.9%', '0.3%']);
  verifyAreas(tiles, 248, 210);
  verifyAreas(tiles, 648, 360);
});

test('a shares edit resizes holdings, while the daily change is independent of portfolio weight', () => {
  const { items, quotes } = samplePortfolio();
  const nvda = items.find((i) => i.symbol === 'NVDA');
  const before = holdingsHeatmap(portfolioSummary(items, quotes, regularHours)).tiles[0];
  nvda.position.shares = '4';
  delete quotes.RKLB;
  const after = holdingsHeatmap(portfolioSummary(items, quotes, regularHours));
  assert.equal(after.tiles.length, 6);
  const tile = after.tiles.find((t) => t.item.symbol === 'NVDA');
  assert.equal(tile.change, before.change);
  assert.equal(tile.weight, 600 / 1354);
  verifyAreas(after.tiles, 318, 250);
});

test('heatmap prices follow after-hours, overnight and pre-market trades across dates and reset at the open', () => {
  const { items, quotes } = samplePortfolio();
  const held = items.filter(i => ['META', 'BYDDY'].includes(i.symbol));
  const after = Date.parse('2026-12-01T22:40:00Z'), night = Date.parse('2026-12-02T06:00:00Z');
  const pre = Date.parse('2026-12-02T12:30:00Z'), open = Date.parse('2026-12-02T15:00:00Z');
  Object.assign(quotes.META, { daily: true, at: Date.parse('2026-12-01'), price: 100, previous: 80 });
  Object.assign(quotes.BYDDY, { daily: true, at: Date.parse('2026-11-27'), price: 10, previous: 8 });
  const trade = (session, at, price) => ({ session, at, price, source: 'Fixture', url: 'https://example.com/META' });
  quotes.META.extended = trade('After-hours', after, 104);
  quotes.BYDDY.extended = trade('Pre-market', pre - 86400000, 20);
  function check(now, expectedPrice, change) {
    const summary = portfolioSummary(held, quotes, now);
    const map = holdingsHeatmap(summary);
    assert.equal(map.period, 'Overnight');
    assert.equal(map.day, summary.overnight.day);
    const meta = map.tiles.find(t => t.item.symbol === 'META');
    const byd = map.tiles.find(t => t.item.symbol === 'BYDDY');
    assert.equal(meta.change, change);
    assert.equal(byd.change, 0, 'a last-close fallback is flat even if the prior day gained');
    assert.equal(meta.weight, expectedPrice * 1.5 / summary.overnight.value.toNumber());
    assert.equal(byd.weight, 200 / summary.overnight.value.toNumber());
    verifyAreas(map.tiles, 322, 220);
  }
  check(after, 104, 4);
  quotes.META.overnight = { day: '2026-12-02', close: 100, trade: trade('Overnight', night, 96) };
  check(night, 96, -4);
  quotes.META.extended = trade('Pre-market', pre, 99);
  check(pre, 99, -1);
  Object.assign(quotes.META, { daily: false, price: 102, previous: 100, at: open });
  const current = holdingsHeatmap(portfolioSummary(held, quotes, open));
  assert.equal(current.period, 'Day');
  assert.equal(current.tiles.find(t => t.item.symbol === 'META').change, 2);
});

test('mixed markets use the session for each listing and only verified values contribute area', () => {
  const { items, quotes } = samplePortfolio();
  const now = Date.parse('2026-12-02T12:00:00Z');
  const held = items.filter(i => ['META', 'NVDA', 'NIO', 'BYDDY'].includes(i.symbol));
  const eu = { ...held[0], symbol: 'EU', exchange: 'XETRA' };
  held.push(eu);
  quotes.EU = { ...quotes.META, symbol: 'EU', at: now, price: 110, previous: 100 };
  quotes.META = { ...quotes.META, daily: true, at: Date.parse('2026-12-01'), price: 100,
    extended: { session: 'Pre-market', at: now, price: 95 } };
  quotes.NVDA = { ...quotes.NVDA, price: 130, previous: null, at: Date.parse('2026-12-01T18:00:00Z'),
    extended: { session: 'Pre-market', at: now, price: 120 } };
  quotes.BYDDY = { ...quotes.BYDDY, price: 12, previous: 10, at: Date.parse('2026-12-01T18:00:00Z') };
  delete quotes.NIO;
  const summary = portfolioSummary(held, quotes, now);
  const map = holdingsHeatmap(summary);
  assert.equal(map.period, 'Session');
  assert.deepEqual(map.tiles.map(t => [t.item.symbol, t.change]), [['NVDA', null], ['BYDDY', 0], ['EU', 10], ['META', -5]]);
  assert.equal(map.tiles[0].weight, 240 / (240 + 200 + 165 + 142.5));
  verifyAreas(map.tiles, 322, 220);
});

test('dominant, tiny, equal, and single holdings fill the chart without losing a tile', () => {
  const weights = [1, ...Array(19).fill(1e-18)];
  verifyAreas(weights.map((weight) => ({ weight })), 300, 200);
  verifyAreas(Array.from({ length: 20 }, () => ({ weight: 0.05 })), 300, 240);
  verifyAreas([{ weight: 1 }], 275, 200);
  assert.deepEqual(layoutTreemap([], 300, 200), []);
  assert.deepEqual(layoutTreemap([{ weight: 1 }], 0, 200), []);
  assert.equal(weightText(0.0002), '<0.1%');
  assert.equal(weightText(0.99999), '>99.9%');
  assert.equal(weightText(1), '100%');
});
