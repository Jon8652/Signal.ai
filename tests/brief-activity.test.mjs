import test from 'node:test';
import assert from 'node:assert/strict';
import { createBriefActivity, holdingMarks, largestMove, nextUnread } from '../lib/briefActivity.ts';
import { samplePortfolio } from './portfolio.fixture.mjs';

const time = Date.parse('2026-11-30T17:00:00Z');
const ago = hours => time - hours * 3600000;
function stored() {
  const rows = new Map();
  return { getItem: async key => rows.get(key) ?? null, setItem: async (key, value) => { rows.set(key, value); } };
}

test('ranks comparable holdings by absolute observed dollar movement, irrespective of average cost or percentage size', () => {
  const { items, quotes } = samplePortfolio();
  const visit = { viewedAt: ago(1), marks: holdingMarks(items, quotes) };
  const latest = { ...quotes,
    BYDDY: { ...quotes.BYDDY, price: 9.25, at: time }, // 20 shares, down $15
    RKLB: { ...quotes.RKLB, price: 34, at: time }, // 3 shares, up $12
    NIO: { ...quotes.NIO, price: 7, at: time }, // 1 share, up 75%
  };
  const move = largestMove(visit, holdingMarks(items, latest));
  assert.equal(move.largest.symbol, 'BYDDY');
  assert.equal(move.largest.dollars.toString(), '-15');
  assert.equal(move.largest.percent, -7.5);
  assert.equal(move.comparable, items.length);
});

test('ignores new or resized positions, older quotes, missing prices, mismatched venues and currencies', () => {
  const { items, quotes } = samplePortfolio();
  const marks = holdingMarks(items, quotes);
  const updated = items.map((i, n) => ({
    ...i, position: { ...i.position, ...(n === 0 ? { shares: '888' } : n === 1 ? { addedAt: time } : {}) },
  }));
  const latest = { ...quotes, META: { ...quotes.META, price: 1000 }, AVGO: { ...quotes.AVGO, price: 1000 },
    SOFI: { ...quotes.SOFI, at: ago(2), price: 1000 }, BYDDY: undefined,
    NIO: { ...quotes.NIO, exchange: 'XETRA' }, NVDA: { ...quotes.NVDA, currency: 'EUR' } };
  const result = largestMove({ viewedAt: ago(1), marks }, holdingMarks(updated, latest));
  assert.equal(result.largest, undefined);
  assert.equal(result.comparable, 1);
});

test('only explicitly recorded views advance the persisted comparison point', async () => {
  const storage = stored();
  const { items, quotes } = samplePortfolio();
  const ui = createBriefActivity(storage);
  await ui.load();
  assert.equal(ui.currentVisit(), null);
  const first = { viewedAt: ago(1), marks: holdingMarks(items, quotes) };
  await ui.recordVisit(first);
  const prior = ui.currentVisit();
  const refreshed = holdingMarks(items, { ...quotes, NVDA: { ...quotes.NVDA, at: time, price: 170 } });
  const reopened = createBriefActivity(storage);
  await reopened.load();
  assert.deepEqual(reopened.currentVisit(), first);
  assert.equal(largestMove(prior, refreshed).largest.dollars.toString(), '40');
  await reopened.recordVisit({ viewedAt: time, marks: refreshed });
  assert.deepEqual(prior, first);
  assert.equal(largestMove(reopened.currentVisit(), refreshed).largest, undefined);
});

test('selects a single recent relevant unread headline and remembers reads across URL variants, syndication, and restarts', async () => {
  const { items } = samplePortfolio(), storage = stored();
  const ui = createBriefActivity(storage);
  const story = (symbol, title, published) => ({ symbol, title, published, publisher: 'Reuters', url: 'https://www.reuters.com/news/' + symbol });
  const owned = story('NVDA', 'Chip demand expands', ago(1));
  const copy = { ...owned, title: 'Chip demand expands | Reuters', url: 'https://finance.yahoo.com/wire/a' };
  const watch = story('GOOGL', 'New Google product', ago(0.5));
  const market = story('Market', 'US markets close higher', ago(0.25));
  const expired = story('META', 'Older story', ago(49));
  const unrelated = story('XYZ', 'Untracked stock', time);
  const brief = { stories: [unrelated, expired, market, watch, copy, owned] };
  const tracked = [...items, { symbol: 'GOOGL', watched: true }];
  await ui.load();
  assert.equal(nextUnread(brief, tracked, ui.readKeys(), time).symbol, 'NVDA');
  // An actual open or article request can happen while the card is still hydrating.
  const session = createBriefActivity(storage);
  await Promise.all([
    session.markRead({ ...owned, url: owned.url + '?utm_source=rss#section' }),
    session.markRead(market),
  ]);
  const reopened = createBriefActivity(storage);
  await reopened.load();
  assert.equal(nextUnread(brief, tracked, reopened.readKeys(), time), watch);
  await reopened.markRead(watch);
  assert.equal(nextUnread(brief, tracked, reopened.readKeys(), time), undefined);
  assert.equal(brief.stories.length, 6);
});
