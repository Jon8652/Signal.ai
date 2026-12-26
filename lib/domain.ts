import { matchesQuote } from './quotes.ts';
import { Decimal } from 'decimal.js';
import type { Insight } from './evidence';

export type Listing = { symbol: string; name: string; exchange: string; currency: string };
export type Instrument = Listing & {
  irUrl?: string;
  watched: boolean;
  position?: { shares: string; average: string; addedAt?: number };
};
type ExtendedSession = 'Overnight' | 'Pre-market' | 'After-hours';
export type Quote = {
  exchange?: string;
  // A previous-close field identifies the session it precedes when the provider omits its own date.
  lastClose?: { day: string; price: number; previous?: boolean };
  overnight?: {
    day: string;
    close?: number;
    closeDay?: string;
    trade?: { session?: ExtendedSession; price: number; at: number; source: string; url: string };
    checked?: number;
  };
  extended?: { session: ExtendedSession; price: number; at: number; checked?: number; source: string; url: string };
  symbol: string;
  price: number;
  previous: number | null;
  currency: string;
  at: number;
  checked: number;
  source: string;
  url: string;
  daily: boolean;
  delayed: boolean;
};
export type Story = {
  translated?: boolean;
  access?: 'Subscription' | 'Sign-in' | 'Human check' | 'Access limited';
  accessCheckedAt?: number;
  title: string;
  summary?: string;
  url: string;
  publisher: string;
  published: number;
  symbol: string;
};
export type Brief = {
  pendingSearch?: { requestedAt: number; scope: string; searched: string[] };
  savedPreview?: boolean;
  partial?: boolean;
  newsMode?: NewsMode;
  day: string;
  checked: number;
  stories: Story[];
  coverage: Record<string, string>;
  curated: boolean;
  insights?: Insight[];
};
export const newsModes = ['strict', 'normal', 'flexible'] as const;
export type NewsMode = typeof newsModes[number];
export type PortfolioPage = 'value' | 'heatmap';
export const chatApis = ['chat', 'responses'] as const;
export const searchApis = ['auto', 'off', 'responses', 'chat'] as const;
export type Settings = {
  base: string; model: string; chatApi: typeof chatApis[number]; searchApi: typeof searchApis[number]; searchModel: string;
  topics: string; newsMode: NewsMode; dailyRefresh: boolean; refreshTimes: number[];
  privateMode: boolean; hidePositions?: boolean; secContact?: string; closeAlerts?: boolean;
};
export type Keys = { qwen: string; alpha: string };
export type Snapshot = {
  quotes: Record<string, Quote>;
  history: Brief[];
  completedBrief?: { scope: string; checked: number; origin: 'foreground' | 'background' };
};
export type BackgroundRefreshStatus = {
  lastAttemptAt?: number;
  lastSuccessAt?: number;
  outcome?: 'updated' | 'partial' | 'failed';
};
export const defaultSettings: Settings = {
  dailyRefresh: true,
  refreshTimes: [7 * 60],
  privateMode: false,
  newsMode: 'normal',
  base: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
  model: '',
  chatApi: 'chat',
  searchApi: 'auto',
  searchModel: '',
  topics: '',
};

export function normalizeRefreshTimes(value: unknown): number[] {
  if (!Array.isArray(value) || !value.length || !value.every(v => Number.isInteger(v) && v >= 0 && v < 1440))
    throw Error('Choose at least one valid refresh time.');
  return [...new Set<number>(value)].sort((a, b) => a - b);
}

export function restoreSettings(saved: Partial<Settings> | null): Settings {
  if (!saved) return { ...defaultSettings };
  const newsMode = saved.newsMode === undefined ? 'strict' :
    newsModes.includes(saved.newsMode) ? saved.newsMode : 'normal';
  return {
    base: saved.base ?? defaultSettings.base,
    model: saved.model ?? defaultSettings.model,
    chatApi: chatApis.find(api => api === saved.chatApi) ?? defaultSettings.chatApi,
    searchApi: searchApis.find(api => api === saved.searchApi) ?? defaultSettings.searchApi,
    searchModel: typeof saved.searchModel === 'string' ? saved.searchModel : '',
    topics: saved.topics ?? defaultSettings.topics,
    newsMode,
    dailyRefresh: saved.dailyRefresh !== false,
    refreshTimes: normalizeRefreshTimes(saved.refreshTimes ?? defaultSettings.refreshTimes),
    ...(saved.closeAlerts ? { closeAlerts: true } : {}),
    privateMode: saved.privateMode === true,
    ...(saved.hidePositions === true && { hidePositions: true }),
    ...(saved.secContact ? { secContact: saved.secContact } : {}),
  };
}

export function saveBriefInHistory(history: Brief[], brief: Brief) {
  const mode = brief.newsMode ?? 'strict';
  const sameMode = history.filter((b) => (b.newsMode ?? 'strict') === mode && b.day !== brief.day);
  return [brief, ...sameMode.slice(0, 29), ...history.filter((b) => (b.newsMode ?? 'strict') !== mode)];
}
export const examples: Listing[] = [
  ['META', 'Meta Platforms', 'NASDAQ'],
  ['AVGO', 'Broadcom', 'NASDAQ'],
  ['SOFI', 'SoFi Technologies', 'NASDAQ'],
  ['BYDDY', 'BYD Company', 'OTCPK'],
  ['NIO', 'NIO', 'NYSE'],
  ['RKLB', 'Rocket Lab', 'NASDAQ'],
  ['NVDA', 'NVIDIA', 'NASDAQ'],
].map(([symbol, name, exchange]) => ({ symbol, name, exchange, currency: 'USD' }));

export function localDay(t = Date.now()) {
  const d = new Date(t);
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-');
}
export function positiveDecimal(s: string, allowZero = false) {
  return /^\d{1,14}(\.\d{1,10})?$/.test(s.trim()) && (allowZero || new Decimal(s.trim()).gt(0));
}
export function valuation(item: Instrument, quote?: Quote) {
  if (!item.position || !matchesQuote(item, quote) || item.currency !== 'USD') return null;
  const shares = new Decimal(item.position.shares);
  const price = new Decimal(quote.price);
  return {
    value: shares.mul(price),
    cost: shares.mul(item.position.average),
    gain: shares.mul(price.minus(item.position.average)),
    day: quote.previous === null ? null : shares.mul(price.minus(quote.previous)),
  };
}
const priceFormats = new Map<string, Intl.NumberFormat>();
export function priceText(value: number | Decimal, currency = 'USD') {
  const n = Number(value);
  const digits = Math.abs(n) < 1 ? 4 : 2;
  const key = currency + digits;
  let format = priceFormats.get(key);
  if (!format) {
    format = new Intl.NumberFormat('en-US', {
      style: 'currency', currency, currencyDisplay: 'narrowSymbol', minimumFractionDigits: 2, maximumFractionDigits: digits,
    });
    priceFormats.set(key, format);
  }
  return format.format(n);
}
export function weekInReview<T extends Pick<Brief, 'day'>>(history: T[], today = Date.now()) {
  const d = new Date(today);
  const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
  const friday = new Date(monday);
  friday.setDate(monday.getDate() + 4);
  return history.filter((b) => b.day >= localDay(+monday) && b.day <= localDay(+friday));
}
export function visibleBriefHistory<T extends Pick<Brief, 'day' | 'newsMode'>>(history: T[], mode: NewsMode, now: number) {
  const saved = history.filter((b) => (b.newsMode ?? 'strict') === mode);
  if (saved.length < 2) return saved;
  const day = new Date(now).getDay();
  // The daily view and chat use the latest entry. Only the weekend view also
  // renders archived weekday sessions; earlier weeks stay in persistent history.
  return day === 0 || day === 6 ? [saved[0], ...weekInReview(saved.slice(1), now)] : [saved[0]];
}
const timeLabel = new Intl.DateTimeFormat(undefined, {
  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC',
});
export function labelTime(at: number) {
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) return date.toString();
  // Use the phone's offset at this instant, including daylight saving and travel.
  return timeLabel.format(at - date.getTimezoneOffset() * 60000);
}
export function normalizeBase(raw: string) {
  const url = new URL(raw.trim());
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
    throw Error('Enter an HTTPS base URL without credentials or a query.');
  return url.href.replace(/\/+$/, '').replace(/\/(?:chat\/completions|responses)$/, '');
}
