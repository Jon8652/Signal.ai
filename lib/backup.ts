import { investorUrl } from './issuerUrl.ts';
import { newsModes, normalizeBase, positiveDecimal, type Instrument, type PortfolioPage, type Settings } from './domain.ts';
import { historyLimit, type PortfolioHistory } from './portfolioHistory.ts';

export type PersonalData = { items: Instrument[]; settings: Settings; portfolioPage: PortfolioPage; performance?: PortfolioHistory };
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid backup data.');
  return value as Record<string, unknown>;
}
function string(value: unknown, max: number, empty = false): string {
  if (typeof value !== 'string' || (!empty && !value.trim()) || value.length > max || /[\u0000-\u001f]/.test(value))
    throw Error('Invalid text in backup.');
  return value;
}
function bool(value: unknown): boolean {
  if (typeof value !== 'boolean') throw Error('Invalid preference in backup.');
  return value;
}
function readPerformance(value: unknown, items: Instrument[]): PortfolioHistory {
  const data = record(value);
  if (!Array.isArray(data.points) || data.points.length > historyLimit || !Array.isArray(data.marks) || data.marks.length > items.length)
    throw Error('Invalid portfolio history.');
  function num(x: unknown, min = -Infinity) {
    if (typeof x !== 'number' || !Number.isFinite(x) || x < min) throw Error('Invalid portfolio history amount.');
    return x;
  }
  function day(x: unknown) {
    if (typeof x !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(x) || !Number.isFinite(Date.parse(x))) throw Error('Invalid history date.');
    return x;
  }
  const seen = new Set<string>();
  const marks = data.marks.map(raw => {
    const r = record(raw), item = items.find(i => i.symbol === r.symbol);
    if (!item?.position || r.exchange !== item.exchange || r.shares !== item.position.shares || seen.has(item.symbol))
      throw Error('History does not match the imported holdings.');
    seen.add(item.symbol);
    return { symbol: item.symbol, exchange: item.exchange, shares: item.position.shares, at: num(r.at, 1), price: num(r.price, Number.MIN_VALUE),
      daily: bool(r.daily), session: day(r.session) };
  });
  let previous = '';
  const points = data.points.map(raw => {
    const r = record(raw), date = day(r.day);
    if (date <= previous) throw Error('Portfolio history dates are out of order.');
    previous = date;
    return { day: date, at: num(r.at, 1), value: r.value === null ? null : num(r.value, 0), gain: num(r.gain), index: num(r.index, Number.MIN_VALUE),
      openingGain: num(r.openingGain), openingIndex: num(r.openingIndex, Number.MIN_VALUE) };
  });
  return { marks, points };
}
export function parseBackup(text: string): PersonalData {
  if (text.length > 1000000) throw Error('Backup is too large.');
  const data = record(JSON.parse(text));
  if (data.format !== 'signal-personal' || data.version !== 1) throw Error('Unsupported Signal.ai backup version.');
  if (!Array.isArray(data.items)) throw Error('Invalid holdings in backup.');
  const seen = new Set<string>();
  const items = data.items.map((value): Instrument => {
    const row = record(value);
    const symbol = string(row.symbol, 60);
    if (seen.has(symbol) || !/^[A-Za-z0-9^][A-Za-z0-9.:^=/_-]*$/.test(symbol) || ['constructor', 'prototype', '__proto__'].includes(symbol))
      throw Error('Invalid or repeated ticker in backup.');
    seen.add(symbol);
    const item: Instrument = {
      symbol, name: string(row.name, 300), exchange: string(row.exchange, 100),
      currency: string(row.currency, 10), watched: bool(row.watched)
    };
    if (row.irUrl !== undefined) item.irUrl = investorUrl(string(row.irUrl, 2000));
    if (row.position !== undefined) {
      const pos = record(row.position);
      const shares = string(pos.shares, 25), average = string(pos.average, 25);
      if (item.currency !== 'USD' || !positiveDecimal(shares) || !positiveDecimal(average, true)) throw Error('Invalid position in backup.');
      item.position = { shares, average };
      if (pos.addedAt !== undefined) {
        if (typeof pos.addedAt !== 'number' || !Number.isSafeInteger(pos.addedAt) || pos.addedAt < 0) throw Error('Invalid holding date.');
        item.position.addedAt = pos.addedAt;
      }
    }
    if (!item.watched && !item.position) throw Error('Untracked listing in backup.');
    return item;
  });
  const s = record(data.settings);
  const newsMode = newsModes.find((mode) => mode === s.newsMode);
  if (!newsMode || (data.portfolioPage !== 'value' && data.portfolioPage !== 'heatmap')) throw Error('Unknown setting in backup.');
  const settings: Settings = {
    base: normalizeBase(string(s.base, 2000)), model: string(s.model, 300, true),
    topics: string(s.topics, 1000, true), newsMode, dailyRefresh: bool(s.dailyRefresh), privateMode: bool(s.privateMode)
  };
  if (s.secContact) settings.secContact = string(s.secContact, 254);
  if (s.closeAlerts !== undefined && bool(s.closeAlerts)) settings.closeAlerts = true;
  return { items, settings, portfolioPage: data.portfolioPage,
    ...(data.performance !== undefined && { performance: readPerformance(data.performance, items) }) };
}

export function serializeBackup(data: PersonalData) {
  // Reconstruct from the versioned allowlist in both directions. Device secrets and caches never enter the file.
  const header = { format: 'signal-personal', version: 1 };
  const clean = parseBackup(JSON.stringify({ ...header, items: data.items, settings: data.settings, portfolioPage: data.portfolioPage, performance: data.performance }));
  return JSON.stringify({ ...header, ...clean });
}
