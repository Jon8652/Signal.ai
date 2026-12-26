import { matchesQuote } from './quotes.ts';
import { Decimal } from 'decimal.js';
import { valuation, type Instrument, type Quote } from './domain.ts';
import { price as validPrice, publishedClose, quoteSessionDay, withinTradingHours } from './quotes.ts';
import { overnightDay, overnightInputs } from './extendedQuotes.ts';

export function upsertInstrument(items: Instrument[], next: Instrument, now = Date.now()) {
  const index = items.findIndex((item) => item.symbol === next.symbol);
  const prior = items[index]?.position;
  const saved = next.position
    ? { ...next, position: { ...next.position, addedAt: prior ? prior.addedAt : now } }
    : next;
  if (index < 0) return [...items, saved];
  return items.map((item, i) => i === index ? saved : item);
}

function rankedHoldings(items: Instrument[], quotes: Record<string, Quote>) {
  const holdings = items.filter((item) => item.position).map((item) => ({
    item,
    amounts: valuation(item, quotes[item.symbol]),
  }));
  return holdings.sort((a, b) => {
    if (a.amounts && b.amounts) {
      const byValue = b.amounts.value.cmp(a.amounts.value);
      if (byValue) return byValue;
    } else if (a.amounts || b.amounts) {
      return a.amounts ? -1 : 1;
    }
    // Older installations have no timestamps. Stable sorting keeps those ties in saved order.
    return (a.item.position?.addedAt ?? 0) - (b.item.position?.addedAt ?? 0);
  });
}

export function briefListings(items: Instrument[], quotes: Record<string, Quote>) {
  return [
    ...rankedHoldings(items, quotes).map(({ item }) => item),
    ...items.filter((item) => item.watched && !item.position),
  ];
}

function changePercent(price: number, close: number) {
  return new Decimal(price).minus(close).div(close).times(100).toNumber();
}

export function portfolioSummary(items: Instrument[], quotes: Record<string, Quote>, now = Date.now(), priceSession: 'current' | 'overnight' = 'current') {
  const holdings = rankedHoldings(items, quotes);
  const day = overnightDay(now);
  const rows = holdings.map(({ item }) => {
    const q = quotes[item.symbol];
    const baseline = overnightInputs(item, q, day, now);
    const open = priceSession === 'current' && withinTradingHours(item, now);
    const venueDay = quoteSessionDay(item, { at: now, daily: false });
    const intraday = open && matchesQuote(item, q) && !q.daily && item.currency === 'USD' &&
      q.at <= now + 60000 && withinTradingHours(item, q.at) &&
      quoteSessionDay(item, q) === venueDay && validPrice(q.price);
    const night = open ? undefined : baseline.trade;
    // A European venue may already have published today's close while New York is still trading.
    const latestClose = priceSession === 'current' && !intraday && !night && item.currency === 'USD'
      ? publishedClose(item, q, undefined, now) : undefined;
    const venueClose = latestClose?.day === venueDay && !latestClose.previous ? latestClose : undefined;
    const close = venueClose?.price ?? baseline.close;
    const closeDay = venueClose?.day ?? baseline.closeDay;
    const olderClose = !venueClose && baseline.olderClose;
    const shares = item.position!.shares;
    const price = intraday || (night?.price ?? close ?? null);
    const kind = intraday ? 'intraday' as const : night ? 'overnight' as const : close ? 'close' as const : 'missing' as const;
    return { symbol: item.symbol, shares, kind, open, price, close: close ?? null, closeDay, tradeAt: intraday ? q.at : night?.at,
      tradeSession: night ? night.session ?? 'Overnight' : undefined, olderClose,
      value: price === null ? null : new Decimal(shares).times(price) };
  });
  const missingSymbols = rows.filter((r) => r.value === null).map((r) => r.symbol);
  const missingCloseSymbols = rows.filter((r) => r.close === null).map((r) => r.symbol);
  const intraday = rows.filter(r => r.kind === 'intraday').length;
  const trades = rows.filter(r => r.kind === 'overnight').length;
  const closes = rows.filter(r => r.kind === 'close').length;
  const label = intraday && !trades ? 'Intraday' : rows.some(r => r.open) ? 'Session' : 'Overnight';
  const coverage = [intraday && intraday + ' intraday', (trades || label === 'Overnight') && trades + ' overnight',
    closes && closes + ' at close'].filter(Boolean).join(' · ');
  const overnight = {
    day, rows, missingSymbols, missingCloseSymbols, olderCloseSymbols: rows.filter((r) => r.olderClose).map((r) => r.symbol),
    trades, intraday, closes, label, coverage,
    comparable: rows.length - missingCloseSymbols.length,
    value: missingSymbols.length ? null : rows.reduce((sum, row) => sum.plus(row.value!), new Decimal(0)),
    gain: missingCloseSymbols.length ? null : rows.reduce((sum, row) =>
      sum.plus(new Decimal(row.shares).times(new Decimal(row.price!).minus(row.close!))), new Decimal(0)),
  };
  let total = new Decimal(0);
  let gain = new Decimal(0);
  let session = '';
  const priced = holdings.flatMap(({ item, amounts }) => {
    if (!amounts) return [];
    total = total.plus(amounts.value);
    gain = gain.plus(amounts.gain);
    const quote = quotes[item.symbol];
    const day = quoteSessionDay(item, quote);
    if (day > session) session = day;
    return [{ item, quote, day, value: amounts.value }];
  });
  const tiles = priced.map(({ item, quote, day, value }) => {
    const previous = quote.previous;
    const change = day && day === session && previous !== null && Number.isFinite(previous) && previous > 0
      ? changePercent(quote.price, previous)
      : null;
    return { item, change, weight: value.div(total).toNumber() };
  });
  return { holdings, tiles, total, gain, session, overnight };
}

export type Portfolio = ReturnType<typeof portfolioSummary>;

export function holdingsHeatmap({ holdings, tiles, session, overnight }: Portfolio) {
  const openCount = overnight.rows.filter(row => row.open).length;
  if (openCount === holdings.length) return { tiles, day: session, period: 'Day' as const };

  const dailyChanges = new Map(tiles.map(tile => [tile.item.symbol, tile.change]));
  // The breakdown has one row per ranked holding, in the same order.
  const priced = holdings.flatMap(({ item, amounts }, i) => {
    const row = overnight.rows[i];
    const value = row.open ? amounts?.value : row.value;
    if (!value) return [];
    const change = row.open ? dailyChanges.get(item.symbol) ?? null :
      row.price !== null && row.close !== null ? changePercent(row.price, row.close) : null;
    return [{ item, value, change }];
  });
  const total = priced.reduce((sum, p) => sum.plus(p.value), new Decimal(0));
  priced.sort((a, b) => b.value.cmp(a.value));
  return {
    day: overnight.day,
    period: openCount ? 'Session' as const : 'Overnight' as const,
    tiles: priced.map(({ item, change, value }) => ({ item, change, weight: value.div(total).toNumber() })),
  };
}

export function heatColor(change: number | null) {
  if (change === null || !Number.isFinite(change)) return '#43524F';
  if (change === 0) return '#506164';
  // A 3% move is halfway down the ramp. Larger moves continue to darken on the same scale.
  const magnitude = Math.abs(change);
  const strength = magnitude / (magnitude + 3);
  const light = change > 0 ? [210, 244, 219] : [255, 225, 219];
  const dark = change > 0 ? [0, 53, 29] : [90, 4, 17];
  return '#' + light.map((start, i) =>
    Math.round(start + (dark[i] - start) * strength).toString(16).padStart(2, '0'),
  ).join('');
}

export function heatInk(fill: string) {
  const linear = [1, 3, 5].map((offset) => {
    const channel = parseInt(fill.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  return luminance >= 0.179 ? '#000000' : '#FFFFFF';
}

export function changeText(change: number | null) {
  if (change === null) return '—';
  if (change === 0) return '0.00%';
  const magnitude = Math.abs(change);
  return (change > 0 ? '+' : '−') + (magnitude < 0.01 ? '<0.01' : magnitude.toFixed(2)) + '%';
}

export function overnightDateLabel(day: string) {
  return new Date(day + 'T12:00:00Z').toLocaleDateString(undefined, {
    month: 'short', day: 'numeric', timeZone: 'UTC',
  });
}
