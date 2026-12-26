import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { makeBudget } from './budget';
import { listedQuotes } from './quotes';
import { loadIndustries } from './industries';
import { createSnapshotStore } from './snapshotStore';
import { emptyHistory, recordObservation, type PortfolioHistory } from './portfolioHistory';
import { dailyRefreshModule } from './dailySchedule';
import { positionChanges, type PositionActivity, type TradeInput } from './trades';
import { createChatLibrary } from './savedChats';
import { restoreSettings, type BackgroundRefreshStatus, type Instrument, type PortfolioPage, type Quote, type Settings, type Keys } from './domain';

const prefix = '@signal/personal-v1/';
export const chatLibrary = createChatLibrary(AsyncStorage, prefix);
let performanceRead: Promise<PortfolioHistory> | undefined;
export function loadPerformanceHistory() {
  // Headless refresh, the chart and the activity share this JS runtime. Parse the
  // growing history once and replace the cached value only after its write commits.
  if (!performanceRead) {
    const loading = read<PortfolioHistory>('performance', emptyHistory()).catch(error => {
      if (performanceRead === loading) performanceRead = undefined;
      throw error;
    });
    performanceRead = loading;
  }
  return performanceRead;
}
const historyListeners = new Set<(history: PortfolioHistory) => void>();
function historyCommitted(history: PortfolioHistory) {
  performanceRead = Promise.resolve(history);
  historyListeners.forEach(listener => listener(history));
}
export function subscribePerformance(listener: (history: PortfolioHistory) => void) {
  historyListeners.add(listener);
  return () => { historyListeners.delete(listener); };
}
let historyQueue = Promise.resolve();
function withHistoryLock<T>(operation: () => Promise<T>) {
  const next = historyQueue.then(operation);
  historyQueue = next.then(() => {}, () => {});
  return next;
}
export async function restorePersonalData(data: import('./backup').PersonalData) {
  await withHistoryLock(async () => {
    const history = data.performance ?? emptyHistory();
    const trades = data.activity ?? [];
    const chunks: [string, string][] = [];
    for (let i = 0; i < trades.length; i += activityPageSize)
      chunks.push([activityKey(i), JSON.stringify(trades.slice(i, i + activityPageSize))]);
    const writes: [string, string][] = [
      [prefix + 'instruments', JSON.stringify(data.items)],
      [prefix + 'settings', JSON.stringify(data.settings)],
      [prefix + 'portfolioPage', data.portfolioPage],
      [prefix + 'performance', JSON.stringify(history)],
      [prefix + 'activityCount', JSON.stringify(trades.length)], ...chunks,
    ];
    if (data.savedChats !== undefined) await chatLibrary.restore(data.savedChats, writes);
    else await AsyncStorage.multiSet(writes);
    historyCommitted(history);
  });
}
async function read<T>(key: string, fallback: T): Promise<T> {
  const raw = await AsyncStorage.getItem(prefix + key);
  return raw === null ? fallback : (JSON.parse(raw) as T);
}
export const loadSettings = async () => restoreSettings(await read<Settings | null>('settings', null));
export const savePortfolioPage = (page: PortfolioPage) => AsyncStorage.setItem(prefix + 'portfolioPage', page);
export const loadInstruments = () => read<Instrument[]>('instruments', []);
export const loadPortfolioIndustries = (holdings: Instrument[], signal?: AbortSignal) => loadIndustries(holdings, AsyncStorage, signal);
let cacheDamaged = false;
const snapshots = createSnapshotStore(AsyncStorage, prefix, async (error) => {
  if (!dailyRefreshModule || !/CursorWindow|row too big/i.test(String(error))) throw error;
  return dailyRefreshModule.readLegacySnapshot();
}, () => { cacheDamaged = true; });
export const loadSnapshot = snapshots.load;
export const saveSnapshot = snapshots.save;
export const loadNarrowerBriefs = snapshots.narrowerBriefs;
function initializeWatchlist(): Promise<Instrument[]> {
  return withHistoryLock(async () => {
    // A concurrent startup, edit or backup restore may already have committed a list.
    const keys = await AsyncStorage.getAllKeys();
    if (keys.includes(prefix + 'instruments')) return loadInstruments();
    if (keys.some(key => key.startsWith('@signal/'))) return [];
    if (dailyRefreshModule && !await dailyRefreshModule.isFirstInstall()) return [];

    const items = [
      ['TSLA', 'Tesla'], ['AMZN', 'Amazon'], ['GOOGL', 'Alphabet Class A'],
      ['MSFT', 'Microsoft'], ['NVDA', 'NVIDIA'], ['AAPL', 'Apple'], ['META', 'Meta Platforms'],
    ].map(([symbol, name]) => ({ symbol, name, exchange: 'NASDAQ', currency: 'USD', watched: true }));
    await AsyncStorage.setItem(prefix + 'instruments', JSON.stringify(items));
    return items;
  });
}
async function readStartupPreferences() {
  const rows = new Map(await AsyncStorage.multiGet(['settings', 'instruments', 'portfolioPage', 'alphaAttempts'].map(key => prefix + key)));
  const page: PortfolioPage = rows.get(prefix + 'portfolioPage') === 'heatmap' ? 'heatmap' : 'value';
  const items: Instrument[] = [...rows.values()].every(value => value === null)
    ? await initializeWatchlist() : JSON.parse(rows.get(prefix + 'instruments') ?? '[]');
  const rawSettings = rows.get(prefix + 'settings');
  const settings = rawSettings == null ? null : JSON.parse(rawSettings);
  if ((rawSettings != null && (!settings || typeof settings !== 'object' || Array.isArray(settings) ||
      ['base','model','topics','secContact'].some(key => settings[key] != null && typeof settings[key] !== 'string'))) ||
      !Array.isArray(items) || items.some(i => !i || ![i.symbol, i.name, i.exchange, i.currency].every(s => typeof s === 'string' && s) ||
        (i.position && (![i.position.shares, i.position.average].every(v => typeof v === 'string' && /^\d+(\.\d+)?$/.test(v)) || Number(i.position.shares) <= 0))))
    throw Error('Personal records could not be read.');
  return {
    settings: restoreSettings(settings),
    items,
    portfolioPage: page,
    used: recentAttempts(JSON.parse(rows.get(prefix + 'alphaAttempts') || '[]')),
  };
}

export async function loadStartupData() {
  const preferences = readStartupPreferences();
  const [saved, snapshot] = await Promise.all([preferences, loadSnapshot(preferences.then(p => p.settings.newsMode))
    .catch(() => { cacheDamaged = true; return { quotes: {}, history: [] }; })]);
  const cacheIssue = cacheDamaged;
  cacheDamaged = false;
  const quotes = listedQuotes(saved.items, snapshot.quotes);
  return { ...saved, snapshot: quotes === snapshot.quotes ? snapshot : { ...snapshot, quotes }, cacheIssue };
}
export const loadBackgroundStatus = () => read<BackgroundRefreshStatus>('backgroundStatus', {});
const backgroundListeners = new Set<() => void>();
export function subscribeBackgroundStatus(listener: () => void) {
  backgroundListeners.add(listener);
  return () => { backgroundListeners.delete(listener); };
}
export async function saveBackgroundStatus(status: BackgroundRefreshStatus) {
  await AsyncStorage.setItem(prefix + 'backgroundStatus', JSON.stringify(status));
  for (const listener of backgroundListeners) listener();
}
// Both the activity and the headless worker use the same ReactHost. Read the current
// holdings inside the queue so a delayed quote refresh cannot restore removed shares.
export function savePerformanceQuotes(quotes: Record<string, Quote>) {
  return withHistoryLock(async () => {
    const [items, previous] = await Promise.all([loadInstruments(), loadPerformanceHistory()]);
    const history = recordObservation(previous, items, quotes);
    if (history !== previous) {
      await AsyncStorage.setItem(prefix + 'performance', JSON.stringify(history));
      historyCommitted(history);
    }
  });
}
const activityPageSize = 128;
const activityKey = (offset: number) => prefix + 'activity/' + Math.floor(offset / activityPageSize);
export function loadPositionActivity() {
  return withHistoryLock(async (): Promise<PositionActivity[]> => {
    const count = await read('activityCount', 0);
    if (!count) return [];
    const keys = Array.from({ length: Math.ceil(count / activityPageSize) }, (_, i) => activityKey(i * activityPageSize));
    const chunks = await AsyncStorage.multiGet(keys);
    return chunks.flatMap(([, chunk]) => JSON.parse(chunk ?? '[]') as PositionActivity[]).slice(0, count);
  });
}
export const saveInstruments = (items: Instrument[], quotes: Record<string, Quote> = {}, execution?: { symbol: string; input: TradeInput }) =>
  withHistoryLock(async () => {
    const [priorItems, previous] = await Promise.all([loadInstruments(), loadPerformanceHistory()]);
    const history = recordObservation(previous, items, quotes);
    const writes: [string, string][] = [[prefix + 'instruments', JSON.stringify(items)]];
    const changes = positionChanges(priorItems, items, Date.now(), execution);
    if (changes.length) {
      const count = await read('activityCount', 0);
      const offset = count % activityPageSize;
      const page: PositionActivity[] = offset ? JSON.parse(await AsyncStorage.getItem(activityKey(count)) ?? '[]') : [];
      const appended = [...page.slice(0, offset), ...changes];
      for (let i = 0; i < appended.length; i += activityPageSize)
        writes.push([activityKey(count - offset + i), JSON.stringify(appended.slice(i, i + activityPageSize))]);
      writes.push([prefix + 'activityCount', JSON.stringify(count + changes.length)]);
    }
    if (history !== previous) writes.push([prefix + 'performance', JSON.stringify(history)]);
    await AsyncStorage.multiSet(writes);
    if (history !== previous) historyCommitted(history);
  });
function aiKey(base: string) {
  return 'signal.ai.' + new URL(base).host.replace(/[^a-zA-Z0-9.-]/g, '_');
}
export async function readKeys(settings: Settings): Promise<Keys> {
  const [qwen, alpha] = await Promise.all([
    SecureStore.getItemAsync(aiKey(settings.base)),
    SecureStore.getItemAsync('signal.alpha'),
  ]);
  return { qwen: qwen || '', alpha: alpha || '' };
}
async function setKey(name: string, value: string) {
  if (value) await SecureStore.setItemAsync(name, value);
  else await SecureStore.deleteItemAsync(name);
}
export async function saveSettings(settings: Settings, keys?: Keys) {
  if (keys) {
    await setKey(aiKey(settings.base), keys.qwen.trim());
    await setKey('signal.alpha', keys.alpha.trim());
  }
  await AsyncStorage.setItem(prefix + 'settings', JSON.stringify(settings));
}
export const reserveAlpha = makeBudget(
  () => read<number[]>('alphaAttempts', []),
  (times) => AsyncStorage.setItem(prefix + 'alphaAttempts', JSON.stringify(times)),
);
export async function alphaUsage() {
  return recentAttempts(await read<number[]>('alphaAttempts', []));
}
function recentAttempts(attempts: number[]) {
  const cutoff = Date.now() - 86400000;
  return attempts.filter(t => t > cutoff).length;
}
