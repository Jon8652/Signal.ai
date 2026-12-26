import { usCloseMinute } from './usSession.ts';
import { matchesQuote } from './quotes.ts';
import type { Instrument, Listing, Quote } from './domain';
import { publishedClose, matchesYahooListing, price, quoteSessionDay, usQuoteVenue, yahooSymbol } from './quotes.ts';
import { mapLimit, parseResponse, request } from './http.ts';
import { readYahooQuotePage as fetchQuoteHtml } from './yahooQuotePage.ts';
import { marketClock } from './marketClock.ts';

type Extended = NonNullable<Quote['extended']>;
type BasketTrade = NonNullable<NonNullable<Quote['overnight']>['trade']>;
type Raw = Record<string, unknown>;
export function overnightDay(now: number) {
  const clock = marketClock(now, 'America/New_York');
  const date = new Date(clock.date + 'T12:00:00Z');
  if (clock.minute >= usCloseMinute(clock.date)) date.setUTCDate(date.getUTCDate() + 1);
  while (!usCloseMinute(date.toISOString().slice(0, 10))) date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}
function sessionAt(time: number) {
  const { date, minute, weekday: dow } = marketClock(time, 'America/New_York');
  const coreEnd = usCloseMinute(date);
  if (minute >= 20 * 60 && !['Fri', 'Sat'].includes(dow)) {
    const next = new Date(Date.parse(date + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10);
    return usCloseMinute(next) ? { session: 'Overnight' as const, day: next, date } : null;
  }
  if (coreEnd && minute < 4 * 60) return { session: 'Overnight' as const, day: date, date };
  if (coreEnd && minute < 570) return { session: 'Pre-market' as const, day: date, date };
  if (coreEnd && minute >= coreEnd && minute < 20 * 60) return { session: 'After-hours' as const, day: overnightDay(time), date };
  return null;
}
function eligible(listing: Listing) {
  return listing.currency === 'USD' && usQuoteVenue(listing.exchange);
}
function current(session: Extended['session'], at: number, now: number) {
  if (!Number.isFinite(at) || at <= 0 || at > now + 60000 || now - at > 12 * 3600000) return false;
  const live = sessionAt(now), trade = sessionAt(at);
  return !!live && session === live.session && trade?.session === session && live.day === trade.day;
}
function matchesBasket(trade: BasketTrade, day: string, now: number) {
  if (!price(trade.price) || !Number.isFinite(trade.at) || trade.at <= 0 || trade.at > now + 60000) return false;
  const period = sessionAt(trade.at);
  // Older installs saved only true overnight prints in an unlabelled mark.
  return period?.day === day && period.session === (trade.session ?? 'Overnight');
}

export function overnightInputs(item: Listing, quote: Quote | undefined, day: string, now: number) {
  if (!matchesQuote(item, quote) || item.currency !== 'USD') return {};
  const mark = quote.overnight?.day === day ? quote.overnight : undefined;
  const date = quoteSessionDay(item, quote);
  const dated = publishedClose(item, quote, day, now);
  const targetPrevious = date === day && quote.at <= now + 60000 ? price(quote.previous) : null;
  const scoped = price(mark?.close);
  const close = targetPrevious ?? scoped ?? dated?.price;
  const closeDay = targetPrevious ? undefined : scoped ? mark?.closeDay : dated?.previous ? undefined : dated?.day;
  // On a holiday or an illiquid listing a verified close can be older than the last
  // weekday. Keep it usable offline while trying history for a newer completed bar.
  const expected = new Date(day + 'T12:00:00Z');
  do { expected.setUTCDate(expected.getUTCDate() - 1); } while (!usCloseMinute(expected.toISOString().slice(0, 10)));
  const newlyReported = quote.daily && date === dated?.day && quote.checked <= now + 60000 &&
    Number.isFinite(quote.checked) && overnightDay(quote.checked) === day;
  const olderClose = !!dated && !targetPrevious && !scoped && !newlyReported &&
    (dated.previous ? dated.day < day : dated.day < expected.toISOString().slice(0, 10));
  let trade: BasketTrade | undefined;
  if (eligible(item)) {
    for (const candidate of [mark?.trade, quote.extended]) {
      if (candidate && (!trade || candidate.at > trade.at) && matchesBasket(candidate, day, now)) trade = candidate;
    }
  }
  return { close, closeDay, olderClose, trade };
}
export function visibleExtended(listing: Listing, quote?: Quote, now = Date.now()) {
  const trade = quote?.extended;
  if (!matchesQuote(listing, quote) || !trade || !eligible(listing) || !price(trade.price) ||
      !current(trade.session, trade.at, now) || trade.at <= quote.at) return;
  // A date-only close has a midnight UTC sentinel. A pre-open print from that same date is older.
  if (quote.daily && trade.session !== 'After-hours' && sessionAt(trade.at)!.day <= new Date(quote.at).toISOString().slice(0, 10)) return;
  return trade;
}
function raw(value: unknown): unknown {
  return typeof value === 'object' && value !== null && 'raw' in value ? value.raw : value;
}
function yahooTrades(html: string, listing: Listing, now: number, day: string) {
  let latest: Extended | undefined;
  let overnight: Extended | undefined;
  let matched = false;
  if (!eligible(listing) || html.length > 5_000_000) return { latest, overnight, matched };
  // Yahoo embeds the structured quote returned to its public stock page. Parse individual
  // records so numbers belonging to recommendations or other symbols can never be paired.
  const embedded = /<script\b([^>]*data-sveltekit-fetched[^>]*)>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = embedded.exec(html)) !== null) {
    const [, attr, json] = match;
    if (!/\/finance\/(?:quote\?|quoteSummary\/)/.test(attr) || !json.includes('MarketTime')) continue;
    try {
      const data = JSON.parse(JSON.parse(json).body);
      const rows = data.quoteResponse?.result ?? data.quoteSummary?.result?.map((item: { price?: Raw }) => item.price) ?? [];
      for (const q of rows) {
        if (!q || !matchesYahooListing(q.symbol, q.currency, q.exchange, listing)) continue;
        matched = true;
        for (const [prefix, session] of [['overnight', 'Overnight'], ['pre', 'Pre-market'], ['post', 'After-hours']] as const) {
          const value = price(raw(q[prefix + 'MarketPrice']));
          const at = Number(raw(q[prefix + 'MarketTime'])) * 1000;
          if (!value) continue;
          const trade = { session, price: value, at, source: 'Yahoo Finance', url: 'https://finance.yahoo.com/quote/' + encodeURIComponent(yahooSymbol(listing.symbol)) + '/' };
          if (current(session, at, now) && (!latest || at > latest.at)) latest = trade;
          if (matchesBasket(trade, day, now) && (!overnight || at > overnight.at)) overnight = trade;
        }
      }
    } catch { /* Other embedded datasets or a changed page format cannot supply a price. */ }
  }
  return { latest, overnight, matched };
}
export function parseYahooExtendedPage(html: string, listing: Listing, now: number): Extended | undefined {
  return yahooTrades(html, listing, now, overnightDay(now)).latest;
}
function robinhoodBasketTrade(row: Raw, listing: Listing, now: number, day: string): Extended | undefined {
  if (!eligible(listing) || row.symbol !== listing.symbol || row.state !== 'active' || row.trading_halted || row.has_traded !== true) return;
  const value = price(row.last_non_reg_trade_price);
  const stamp = String(row.venue_last_non_reg_trade_time);
  if (!value || !/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(stamp)) return;
  const at = Date.parse(stamp.replace(/(\.\d{3})\d+(?=Z$)/, '$1'));
  const period = Number.isFinite(at) && at > 0 && at <= now + 60000 ? sessionAt(at) : undefined;
  if (!period || period.day !== day) return;
  const { session } = period;
  if (session === 'Overnight' && !/boats|blue.?ocean|bruce|overnight/i.test(String(row.last_non_reg_trade_price_source))) return;
  return { session, price: value, at, source: 'Robinhood', url: 'https://robinhood.com/us/en/stocks/' + encodeURIComponent(listing.symbol) + '/' };
}
export function parseRobinhoodExtended(row: Raw, listing: Listing, now: number): Extended | undefined {
  const trade = robinhoodBasketTrade(row, listing, now, overnightDay(now));
  return trade && current(trade.session, trade.at, now) ? trade : undefined;
}

async function fetchPriorClose(item: Listing, day: string, now: number, signal?: AbortSignal) {
  const url = 'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(yahooSymbol(item.symbol)) +
    '?range=1mo&interval=1d&includePrePost=false';
  const data = JSON.parse(await request(url, { signal, headers: { Accept: 'application/json' } }, 6000)).chart?.result?.[0];
  const meta = data?.meta;
  if (meta?.dataGranularity !== '1d' || !matchesYahooListing(meta.symbol, meta.currency, meta.exchangeName, item)) return;
  const times = data.timestamp, closes = data.indicators?.quote?.[0]?.close;
  if (!Array.isArray(times) || !Array.isArray(closes) || times.length !== closes.length) return;
  const precision = Number.isInteger(meta.priceHint) && meta.priceHint >= 0 && meta.priceHint <= 8 ? meta.priceHint : 6;
  const end = Number(meta.currentTradingPeriod?.regular?.end) * 1000;
  const start = Number(meta.currentTradingPeriod?.regular?.start) * 1000;
  const localDate = (at: number) => quoteSessionDay(item, { at, daily: false });
  for (let i = times.length - 1; i >= 0; i--) {
    const at = Number(times[i]) * 1000;
    const value = price(closes[i]);
    if (!value || !Number.isFinite(at) || at <= 0 || at > now || localDate(at) >= day) continue;
    // The publisher includes an in-progress daily candle, including on shortened sessions.
    if (localDate(at) === localDate(now) && (!Number.isFinite(start) || !Number.isFinite(end) ||
        localDate(start) !== localDate(at) || now < end)) continue;
    return { value: Number(value.toFixed(precision)), day: localDate(at) };
  }
}

export async function addExtendedQuotes(items: (Listing | Instrument)[], quotes: Record<string, Quote>, now = Date.now(), signal?: AbortSignal,
  readQuotePage = fetchQuoteHtml) {
  const active = sessionAt(now);
  const day = overnightDay(now);
  const held = new Set(items.filter((item) => 'position' in item && item.position && item.currency === 'USD').map((item) => item.symbol));
  function updateMark(item: Listing, update: Partial<NonNullable<Quote['overnight']>>) {
    const q = quotes[item.symbol];
    const previous = q.overnight?.day === day ? q.overnight : undefined;
    quotes[item.symbol] = { ...q, overnight: { ...previous, ...update, day } };
  }
  for (const item of items) {
    if (!held.has(item.symbol) || !quotes[item.symbol]) continue;
    const q = quotes[item.symbol];
    // Retain a previous night's dated close before rotating the session bucket.
    const dated = publishedClose(item, q, day, now);
    if (dated) quotes[item.symbol] = { ...q, lastClose: dated };
    const { close, closeDay, olderClose, trade } = overnightInputs(item, q, day, now);
    updateMark(item, { trade, close: olderClose ? undefined : close, closeDay: olderClose ? undefined : closeDay });
  }
  // A new holding with no regular trade can still have a published daily close.
  const unquoted = items.filter((item) => held.has(item.symbol) && !quotes[item.symbol]);
  await mapLimit(unquoted, 4, async (item) => {
    const observation = await fetchPriorClose(item, day, now, signal).catch(() => undefined);
    if (observation) {
      quotes[item.symbol] = { symbol: item.symbol, currency: item.currency, price: observation.value, previous: null,
        source: 'Yahoo Finance', exchange: item.exchange, url: 'https://finance.yahoo.com/quote/' + encodeURIComponent(yahooSymbol(item.symbol)) + '/history/',
        daily: true, delayed: true, at: Date.parse(observation.day + 'T00:00:00Z'), checked: now,
        overnight: { day, close: observation.value, closeDay: observation.day } };
    }
  });
  const selected = items.filter((item) => {
    const q = quotes[item.symbol];
    if (!q) return false;
    if (q.extended && !visibleExtended(item, q, now)) {
      const clean = { ...q };
      delete clean.extended;
      quotes[item.symbol] = clean;
    }
    return active && eligible(item);
  });
  function save(item: Listing, trade?: Extended) {
    const q = quotes[item.symbol];
    if (!trade || (q.extended && trade.at < q.extended.at)) return;
    const candidate = { ...q, extended: { ...trade, checked: now } };
    if (visibleExtended(item, candidate, now)) quotes[item.symbol] = candidate;
    if (held.has(item.symbol) && trade.at >= (quotes[item.symbol].overnight?.trade?.at ?? 0)) updateMark(item, { trade });
  }
  for (let i = 0; i < selected.length; i += 25) {
    const batch = selected.slice(i, i + 25);
    const symbols = batch.map((item) => item.symbol);
    try {
      const url = 'https://api.robinhood.com/quotes/?symbols=' + encodeURIComponent(symbols.join(','));
      const result = JSON.parse(await request(url, { signal, headers: { Accept: 'application/json' } }, 5000));
      for (const row of result.results ?? []) {
        const listing = batch.find((item) => item.symbol === row?.symbol);
        if (listing) save(listing, robinhoodBasketTrade(row, listing, now, day));
      }
    } catch { /* The public publisher page is an independent source. */ }
  }
  const liveMissing = new Set(selected.filter((i) => now - (quotes[i.symbol].extended?.at ?? 0) > 15 * 60000).map((i) => i.symbol));
  const nightHasEnded = !active && marketClock(now, 'America/New_York').date === day;
  function needsCompletedNight(item: Listing) {
    if (!quotes[item.symbol] || !held.has(item.symbol) || !eligible(item) || !nightHasEnded) return false;
    const checked = quotes[item.symbol].overnight?.checked;
    if (!checked) return true;
    const when = marketClock(checked, 'America/New_York');
    return when.date !== day || when.minute < 570;
  }
  const remaining = items.filter((item) => liveMissing.has(item.symbol) || needsCompletedNight(item));
  await mapLimit(remaining, 4, async (listing) => {
    try {
      const url = 'https://finance.yahoo.com/quote/' + encodeURIComponent(yahooSymbol(listing.symbol)) + '/';
      const html = await readQuotePage(url, signal);
      const trades = await parseResponse(html, (page) => yahooTrades(page, listing, now, day), signal);
      save(listing, trades.latest);
      if (held.has(listing.symbol) && trades.matched) {
        const existing = quotes[listing.symbol].overnight?.trade;
        const trade = trades.overnight && (!existing || trades.overnight.at >= existing.at) ? trades.overnight : existing;
        updateMark(listing, { trade, checked: now });
      }
    } catch { /* Retain the last verified regular quote when an extended source is unavailable. */ }
  });
  const needClose = items.filter((item) => held.has(item.symbol) && quotes[item.symbol] && !quotes[item.symbol].overnight?.close);
  await mapLimit(needClose, 4, async (item) => {
    const close = await fetchPriorClose(item, day, now, signal).catch(() => undefined);
    if (close) updateMark(item, { close: close.value, closeDay: close.day });
  });
}
