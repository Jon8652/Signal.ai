import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { makeBudget } from './budget';
import { loadIndustries } from './industries';
import { createSnapshotStore } from './snapshotStore';
import { dailyRefreshModule } from './dailySchedule';
import { restoreSettings, type BackgroundRefreshStatus, type Instrument, type PortfolioPage, type Settings, type Keys } from './domain';

const prefix = '@signal/personal-v1/';
export async function restorePersonalData(data: import('./backup').PersonalData) {
  // Android AsyncStorage commits the entire batch in one SQLite transaction.
  await AsyncStorage.multiSet([
    [prefix + 'instruments', JSON.stringify(data.items)],
    [prefix + 'settings', JSON.stringify(data.settings)],
    [prefix + 'portfolioPage', data.portfolioPage],
  ]);
}
async function read<T>(key: string, fallback: T): Promise<T> {
  const raw = await AsyncStorage.getItem(prefix + key);
  return raw === null ? fallback : (JSON.parse(raw) as T);
}
export const loadSettings = async () => restoreSettings(await read<Settings | null>('settings', null));
export async function loadPortfolioPage(): Promise<PortfolioPage> {
  return (await AsyncStorage.getItem(prefix + 'portfolioPage')) === 'heatmap' ? 'heatmap' : 'value';
}
export const savePortfolioPage = (page: PortfolioPage) => AsyncStorage.setItem(prefix + 'portfolioPage', page);
export const loadInstruments = () => read<Instrument[]>('instruments', []);
export const loadPortfolioIndustries = (holdings: Instrument[], signal?: AbortSignal) => loadIndustries(holdings, AsyncStorage, signal);
const snapshots = createSnapshotStore(AsyncStorage, prefix, async (error) => {
  if (!dailyRefreshModule || !/CursorWindow|row too big/i.test(String(error))) throw error;
  return dailyRefreshModule.readLegacySnapshot();
});
export const loadSnapshot = snapshots.load;
export const saveSnapshot = snapshots.save;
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
export const saveInstruments = (s: Instrument[]) =>
  AsyncStorage.setItem(prefix + 'instruments', JSON.stringify(s));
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
  return (await read<number[]>('alphaAttempts', [])).filter((t) => t > Date.now() - 86400000).length;
}
