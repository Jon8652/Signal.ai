import AsyncStorage from '@react-native-async-storage/async-storage';
import { request } from './http';
import { reserveAlpha } from './storage';

const inFlight = new Map<string, Promise<Record<string, unknown>>>();
let cooldownKey = '',
  cooldownUntil = 0;
export async function alphaData(fn: 'GLOBAL_QUOTE' | 'SYMBOL_SEARCH', query: string, key: string) {
  const id = '@signal/alpha/' + fn + '/' + encodeURIComponent(query.toUpperCase());
  const same = inFlight.get(id);
  if (same) return same;
  const task = (async () => {
    const entry = await AsyncStorage.getItem(id);
    if (entry) {
      const { checked, data } = JSON.parse(entry);
      const ttl = fn === 'SYMBOL_SEARCH' ? 7 * 86400000 : 6 * 3600000;
      if (Date.now() - checked < ttl) return data as Record<string, unknown>;
    }
    if (key === cooldownKey && Date.now() < cooldownUntil) throw Error('Alpha Vantage cooldown');
    if (!key || !(await reserveAlpha())) throw Error('Alpha Vantage daily budget exhausted');
    const param = fn === 'GLOBAL_QUOTE' ? 'symbol' : 'keywords';
    const data = JSON.parse(
      await request(
        'https://www.alphavantage.co/query?function=' +
          fn +
          '&' +
          param +
          '=' +
          encodeURIComponent(query) +
          '&apikey=' +
          encodeURIComponent(key),
      ),
    );
    if (data.Note || data.Information) {
      cooldownKey = key;
      cooldownUntil = Date.now() + 60 * 60000;
      throw Error('Alpha Vantage unavailable');
    }
    if (
      data['Error Message'] ||
      !(fn === 'GLOBAL_QUOTE'
        ? data['Global Quote']?.['07. latest trading day']
        : Array.isArray(data.bestMatches))
    )
      throw Error('Alpha Vantage returned no matching data');
    await AsyncStorage.setItem(id, JSON.stringify({ checked: Date.now(), data }));
    return data as Record<string, unknown>;
  })();
  inFlight.set(id, task);
  try {
    return await task;
  } finally {
    inFlight.delete(id);
  }
}
