import { investorUrl } from './issuerUrl.ts';
import { newsModes, normalizeBase, positiveDecimal, type Instrument, type PortfolioPage, type Settings } from './domain.ts';

export type PersonalData = { items: Instrument[]; settings: Settings; portfolioPage: PortfolioPage };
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
  return { items, settings, portfolioPage: data.portfolioPage };
}

export function serializeBackup(data: PersonalData) {
  // Reconstruct from the versioned allowlist in both directions. Device secrets and caches never enter the file.
  const header = { format: 'signal-personal', version: 1 };
  const clean = parseBackup(JSON.stringify({ ...header, items: data.items, settings: data.settings, portfolioPage: data.portfolioPage }));
  return JSON.stringify({ ...header, ...clean });
}
