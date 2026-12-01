import { examples } from '../lib/domain.ts';

// Synthetic prices and positions, chosen to exercise ranking and day changes independently.
export function samplePortfolio() {
  const positions = [
    ['META', '1.5', 100, 105],
    ['AVGO', '0.75', 200, 190],
    ['SOFI', '50', 5, 5],
    ['BYDDY', '20', 10, 10.05],
    ['NIO', '1', 4, null],
    ['RKLB', '3', 30, 24],
    ['NVDA', '2', 150, 149],
  ];
  const items = [], quotes = {};
  for (const [index, [symbol, shares, price, previous]] of positions.entries()) {
    const listing = examples.find((item) => item.symbol === symbol);
    items.push({ ...listing, watched: true, position: { shares, average: '20', addedAt: index + 10 } });
    quotes[symbol] = {
      symbol, price, previous, at: Date.parse('2026-11-30T16:00:00Z'), checked: 0,
      currency: 'USD', url: '', source: 'Test fixture', daily: false, delayed: true,
    };
  }
  return { items, quotes };
}
