import { investorUrl } from './issuerUrl.ts';
import { chatApis, defaultSettings, newsModes, normalizeBase, normalizeRefreshTimes, positiveDecimal, searchApis, type Instrument, type PortfolioPage, type Settings, type Story } from './domain.ts';
import { historyLimit, type PortfolioHistory } from './portfolioHistory.ts';
import type { PositionActivity, TradeInput } from './trades.ts';
import type { SavedConversation, SavedTurn } from './savedChats.ts';

export type PersonalData = { items: Instrument[]; settings: Settings; portfolioPage: PortfolioPage; performance?: PortfolioHistory; activity?: PositionActivity[]; savedChats?: SavedConversation[] };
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
function readActivity(value: unknown): PositionActivity[] {
  if (!Array.isArray(value)) throw Error('Invalid position history.');
  const amount = (raw: unknown, zero = false) => {
    const n = string(raw, 25);
    if (!positiveDecimal(n, zero)) throw Error('Invalid amount in position history.');
    return n;
  };
  function balance(raw: unknown) {
    const row = record(raw);
    return { shares: amount(row.shares), average: amount(row.average, true) };
  }
  return value.map(raw => {
    const row = record(raw);
    const { kind, at } = row;
    if ((kind !== 'buy' && kind !== 'sell' && kind !== 'adjustment' && kind !== 'removed' && kind !== 'opening') ||
        typeof at !== 'number' || !Number.isSafeInteger(at) || at <= 0 || !Number.isFinite(new Date(at).getTime())) throw Error('Invalid position history entry.');
    const info: PositionActivity = { symbol: string(row.symbol, 60), name: string(row.name, 300), kind, at };
    if (row.before) info.before = balance(row.before);
    if (row.after) info.after = balance(row.after);
    if (kind === 'buy' || kind === 'sell') {
      const trade = record(row.trade);
      if (trade.side !== kind) throw Error('Invalid trade direction.');
      info.trade = { side: kind, shares: amount(trade.shares), price: amount(trade.price, true) } satisfies TradeInput;
    }
    return info;
  });
}
// Rebuild the chat schema so an export carries only conversation data. Preserve
// multiline Markdown, Unicode and the exact order of messages and citations.
function chatText(value: unknown): string {
  if (typeof value !== 'string') throw Error('Invalid text in saved chat.');
  return value;
}
function link(value: unknown) {
  const raw = chatText(value);
  const url = new URL(raw);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw Error('Invalid link in saved chat.');
  return raw;
}
function integer(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw Error('Invalid saved chat metadata.');
  return value;
}
function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw Error('Incomplete saved conversation.');
  return value;
}
function readArticle(raw: unknown): Story {
  const r = record(raw);
  const article: Story = { title: chatText(r.title), url: link(r.url), publisher: chatText(r.publisher),
    published: integer(r.published), symbol: chatText(r.symbol) };
  if (r.summary !== undefined) article.summary = chatText(r.summary);
  if (r.accessCheckedAt !== undefined) article.accessCheckedAt = integer(r.accessCheckedAt);
  if (r.translated !== undefined) article.translated = bool(r.translated);
  if (r.access !== undefined) {
    if (r.access !== 'Subscription' && r.access !== 'Sign-in' && r.access !== 'Human check' && r.access !== 'Access limited')
      throw Error('Unknown article access in saved chat.');
    article.access = r.access;
  }
  return article;
}
function readTurn(value: unknown): SavedTurn {
  const row = record(value);
  return { id: integer(row.id), question: chatText(row.question), answer: chatText(row.answer),
    ...(row.article !== undefined && { article: readArticle(row.article) }),
    facts: list(row.facts).map(value => {
      const f = record(value);
      return { label: chatText(f.label), detail: chatText(f.detail), ...(f.url !== undefined && { url: link(f.url) }),
        ...(f.sourceOnly !== undefined && { sourceOnly: bool(f.sourceOnly) }) };
    }),
    sources: list(row.sources).map(value => {
      const s = record(value);
      return { url: link(s.url), title: chatText(s.title), publisher: chatText(s.publisher),
        ...(s.at !== undefined && { at: integer(s.at) }), ...(s.access !== undefined && { access: chatText(s.access) }),
        ...(s.preview !== undefined && { preview: chatText(s.preview) }) };
    }) };
}
function readChats(value: unknown): SavedConversation[] {
  const ids = new Set<string>();
  return list(value).map(raw => {
    const row = record(raw), e = record(row.entry), id = string(e.id, 128);
    const mode = newsModes.find(mode => mode === e.mode);
    if (!/^[A-Za-z0-9_-]+$/.test(id) || ids.has(id) || !mode) throw Error('Invalid saved chat index.');
    ids.add(id);
    const turns = list(row.turns).map(readTurn);
    if (!turns.length || turns.length !== e.count || new Set(turns.map(t => t.id)).size !== turns.length)
      throw Error('Incomplete or repeated replies in saved chat.');
    return { entry: { id, title: chatText(e.title), mode, updated: integer(e.updated), count: turns.length }, turns };
  });
}
export function parseBackup(text: string): PersonalData {
  if (text.length > 32 * 1024 * 1024) throw Error('Backup is too large.');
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
    chatApi: chatApis.find(api => api === s.chatApi) ?? defaultSettings.chatApi,
    searchApi: searchApis.find(api => api === s.searchApi) ?? defaultSettings.searchApi,
    searchModel: s.searchModel === undefined ? '' : string(s.searchModel, 300, true),
    base: normalizeBase(string(s.base, 2000)), model: string(s.model, 300, true),
    topics: string(s.topics, 1000, true), newsMode, dailyRefresh: bool(s.dailyRefresh), privateMode: bool(s.privateMode),
    ...(s.hidePositions === true && { hidePositions: true }),
    refreshTimes: normalizeRefreshTimes(s.refreshTimes === undefined ? defaultSettings.refreshTimes : s.refreshTimes)
  };
  if (s.secContact) settings.secContact = string(s.secContact, 254);
  if (s.closeAlerts !== undefined && bool(s.closeAlerts)) settings.closeAlerts = true;
  return { items, settings, portfolioPage: data.portfolioPage,
    ...(data.savedChats !== undefined && { savedChats: readChats(data.savedChats) }),
    ...(data.activity !== undefined && { activity: readActivity(data.activity) }),
    ...(data.performance !== undefined && { performance: readPerformance(data.performance, items) }) };
}

export function serializeBackup(data: PersonalData) {
  // Reconstruct from the versioned allowlist in both directions. Device secrets and caches never enter the file.
  const header = { format: 'signal-personal', version: 1 };
  const clean = parseBackup(JSON.stringify({ ...header, items: data.items, settings: data.settings, portfolioPage: data.portfolioPage,
    performance: data.performance, activity: data.activity, savedChats: data.savedChats }));
  return JSON.stringify({ ...header, ...clean });
}
