import test from 'node:test';
import assert from 'node:assert/strict';
import { portfolioSummary } from '../lib/portfolio.ts';
import { layoutTreemap, weightText } from '../lib/treemap.ts';
import { samplePortfolio } from './portfolio.fixture.mjs';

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
  const { tiles } = portfolioSummary(items, quotes);
  assert.deepEqual(tiles.map((t) => weightText(t.weight)), ['26.2%', '21.9%', '17.5%', '13.1%', '13.1%', '7.9%', '0.3%']);
  verifyAreas(tiles, 248, 210);
  verifyAreas(tiles, 648, 360);
});

test('a shares edit resizes holdings, while the daily change is independent of portfolio weight', () => {
  const { items, quotes } = samplePortfolio();
  const nvda = items.find((i) => i.symbol === 'NVDA');
  const before = portfolioSummary(items, quotes).tiles[0];
  nvda.position.shares = '4';
  delete quotes.RKLB;
  const after = portfolioSummary(items, quotes);
  assert.equal(after.tiles.length, 6);
  const tile = after.tiles.find((t) => t.item.symbol === 'NVDA');
  assert.equal(tile.change, before.change);
  assert.equal(tile.weight, 600 / 1354);
  verifyAreas(after.tiles, 318, 250);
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
