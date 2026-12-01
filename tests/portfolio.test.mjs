import test from 'node:test';
import assert from 'node:assert/strict';
import { changeText, heatColor, portfolioSummary, upsertInstrument } from '../lib/portfolio.ts';
import { restoreSettings } from '../lib/domain.ts';
import { samplePortfolio } from './portfolio.fixture.mjs';

const symbols = (rows) => rows.map(({ item }) => item.symbol);

test('private mode starts off on fresh and upgraded installs and restores the saved switch', () => {
  for (const saved of [null, {}, { privateMode: 'false' }, { privateMode: false }])
    assert.equal(restoreSettings(saved).privateMode, false);
  assert.equal(restoreSettings({ privateMode: true }).privateMode, true);
});

test('all seven holdings rank by exact position value, breaking ties by date added', () => {
  const { items, quotes } = samplePortfolio();
  const original = [...items].reverse();
  const summary = portfolioSummary(original, quotes);
  const expected = ['NVDA', 'SOFI', 'BYDDY', 'META', 'AVGO', 'RKLB', 'NIO'];
  assert.deepEqual(symbols(summary.holdings), expected);
  assert.deepEqual(symbols(summary.tiles), expected);
  assert.equal(summary.total.toString(), '1144');
  assert.equal(summary.session, '2026-11-30');
  assert.deepEqual(original, [...items].reverse());
  quotes.NIO.price = 400;
  assert.equal(portfolioSummary(original, quotes).holdings[0].item.symbol, 'NIO');
});

test('missing and invalid quotes come last in added order, with watch-only listings excluded', () => {
  const { items, quotes } = samplePortfolio();
  delete quotes.META;
  quotes.BYDDY.price = NaN;
  quotes.AVGO.currency = 'EUR';
  items.find((i) => i.symbol === 'NVDA').position = undefined;
  const summary = portfolioSummary(items.reverse(), quotes);
  assert.deepEqual(symbols(summary.holdings).slice(-3), ['META', 'AVGO', 'BYDDY']);
  assert.deepEqual(symbols(summary.tiles), ['SOFI', 'RKLB', 'NIO']);
  assert.equal(summary.total.toString(), '344');
  assert.equal(portfolioSummary(items, {}).tiles.length, 0);
  assert.equal(portfolioSummary([], quotes).holdings.length, 0);
});

test('daily colors reflect price vs previous close independently of cost, including flat and unavailable', () => {
  const { items, quotes } = samplePortfolio();
  const moves = new Map(portfolioSummary(items, quotes).tiles.map(({ item, change }) => [item.symbol, change]));
  assert.deepEqual([...moves].map(([symbol, change]) => [symbol, changeText(change)]), [
    ['NVDA', '+0.67%'], ['SOFI', '0.00%'], ['BYDDY', '−0.50%'], ['META', '−4.76%'],
    ['AVGO', '+5.26%'], ['RKLB', '+25.00%'], ['NIO', '—'],
  ]);
  for (const [symbol, change] of moves) {
    const [r, g] = heatColor(change).slice(1).match(/../g).map((s) => parseInt(s, 16));
    if (change > 0) assert.ok(g > r, symbol);
    if (change < 0) assert.ok(r > g, symbol);
  }
  assert.notEqual(heatColor(0), heatColor(null));
  assert.equal(changeText(-0.0002), '−<0.01%');
});

test('older sessions retain a tile and valuation but have no daily color for the displayed session', () => {
  const { items, quotes } = samplePortfolio();
  quotes.NVDA.at = Date.parse('2026-11-30T01:00:00Z'); // Still the 29th in New York.
  quotes.AVGO.at = Date.parse('2026-11-30T00:00:00Z');
  quotes.AVGO.daily = true; // The provider encodes this session as a UTC date.
  quotes.META.previous = 0;
  const summary = portfolioSummary(items, quotes);
  const move = (symbol) => summary.tiles.find((t) => t.item.symbol === symbol).change;
  assert.equal(summary.tiles.length, 7);
  assert.equal(move('NVDA'), null);
  assert.equal(move('META'), null);
  assert.ok(move('AVGO') > 0);
});

test('ties survive edits and restarts, including holdings saved before added dates existed', () => {
  const { items, quotes } = samplePortfolio();
  const [meta, avgo] = items;
  delete meta.position.addedAt;
  delete avgo.position.addedAt;
  const fresh = { ...avgo, symbol: 'NEW', position: { ...avgo.position } };
  const watching = { ...fresh, position: undefined, watched: true };
  let saved = upsertInstrument([watching, avgo, meta], fresh, 100);
  saved = upsertInstrument(saved, { ...avgo, position: { ...avgo.position, average: '160' } }, 200);
  saved = upsertInstrument(saved, { ...fresh, position: { ...fresh.position, average: '1' } }, 300);
  assert.equal(saved[0].position.addedAt, 100);
  quotes.NEW = { ...quotes.AVGO, symbol: 'NEW' };
  assert.deepEqual(symbols(portfolioSummary(JSON.parse(JSON.stringify(saved)), quotes).holdings), ['AVGO', 'META', 'NEW']);
  saved = upsertInstrument(saved, watching);
  assert.equal(upsertInstrument(saved, fresh, 400)[0].position.addedAt, 400);
});
