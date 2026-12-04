import { Decimal } from 'decimal.js';
import { positiveDecimal, type Instrument } from './domain.ts';
const Amount = Decimal.clone({ precision: 64 });

export type TradeInput = { side: 'buy' | 'sell'; shares: string; price: string };
type Balance = { shares: string; average: string };
export type PositionActivity = {
  symbol: string; name: string; at: number; kind: 'buy' | 'sell' | 'opening' | 'adjustment' | 'removed';
  before?: Balance; after?: Balance; trade?: TradeInput;
};

export function applyTrade(item: Instrument, input: TradeInput): Instrument {
  if (item.currency !== 'USD' || !positiveDecimal(input.shares) || !positiveDecimal(input.price, true))
    throw Error('Enter positive shares and a non-negative execution price in USD.');
  const held = new Amount(item.position?.shares ?? 0);
  const quantity = new Amount(input.shares);
  const next = input.side === 'buy' ? held.plus(quantity) : held.minus(quantity);
  if (next.isNegative()) throw Error('The sale exceeds the number of shares held.');
  if (next.isZero()) return { ...item, position: undefined };
  const average = input.side === 'sell' ? item.position!.average : held.times(item.position?.average ?? 0)
    .plus(quantity.times(input.price)).div(next).toDecimalPlaces(10).toFixed();
  if (!positiveDecimal(next.toFixed()) || !positiveDecimal(average, true)) throw Error('The resulting position exceeds the supported range.');
  return { ...item, position: { ...item.position, shares: next.toFixed(), average } };
}

function balance(item?: Instrument): Balance | undefined {
  return item?.position && { shares: new Decimal(item.position.shares).toFixed(), average: new Decimal(item.position.average).toFixed() };
}
export function positionChanges(old: Instrument[], next: Instrument[], at: number, execution?: {symbol: string; input: TradeInput}): PositionActivity[] {
  const previous = new Map(old.map(item => [item.symbol, item]));
  const updated = new Map(next.map(item => [item.symbol, item]));
  const rows: PositionActivity[] = [];
  for (const symbol of new Set([...previous.keys(), ...updated.keys()])) {
    const a = previous.get(symbol), b = updated.get(symbol);
    const before = balance(a), after = balance(b);
    const trade = execution?.symbol === symbol ? execution.input : undefined;
    if (trade) {
      const expected = balance(applyTrade(a ?? { ...b!, position: undefined }, trade));
      if (expected?.shares !== after?.shares || expected?.average !== after?.average)
        throw Error('This holding changed. Reopen the editor and record the trade again.');
    }
    if (before?.shares === after?.shares && before?.average === after?.average) continue;
    rows.push({ symbol, name: (b ?? a)!.name, at, before, after, trade,
      kind: trade?.side ?? (!before ? 'opening' : !after ? 'removed' : 'adjustment') });
  }
  if (execution && !rows.some(row => row.symbol === execution.symbol && row.trade))
    throw Error('This holding changed. Reopen the editor and record the trade again.');
  return rows;
}

export const activityLabels = { buy: 'Bought', sell: 'Sold', opening: 'Opening balance', adjustment: 'Balance correction', removed: 'Holding removed' };
export function activityDirection(row: PositionActivity) {
  if (!row.after) return 'Position closed in the app.';
  if (!row.before) return 'Position added in the app.';
  const change = new Amount(row.after.shares).cmp(row.before.shares);
  return change === 0 ? 'Quantity unchanged.' : change > 0 ? 'Share count increased.' : 'Share count decreased.';
}
export function activityDetail(row: PositionActivity) {
  if (row.trade) return row.trade.shares + ' shares at $' + row.trade.price + ' per share';
  const describe = (b: Balance | undefined) => b ? b.shares + ' shares · $' + b.average + ' average' : '0 shares';
  return row.before ? describe(row.before) + ' → ' + describe(row.after) : describe(row.after);
}
