import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { setImmediate } from 'node:timers/promises';
import { defaultSettings } from '../lib/domain.ts';

test('startup overlaps the snapshot index with one preferences batch and reads only the saved news mode', async t => {
  const prefix = '@signal/personal-v1/';
  const day = '2026-12-01';
  const modes = ['strict', 'normal', 'flexible'];
  const briefId = mode => prefix + 'brief/' + mode + '/' + day;
  const quotes = { META: { price: 100 } };
  const items = [{ symbol: 'META', name: 'Meta Platforms', currency: 'USD', exchange: 'NASDAQ', watched: true }];
  const preferenceKeys = ['settings', 'instruments', 'portfolioPage', 'alphaAttempts'].map(key => prefix + key);
  const mockModule = code => ({ url: 'data:text/javascript,' + encodeURIComponent(code), shortCircuit: true });
  const hooks = registerHooks({ resolve(spec, context, next) {
    if (!context.parentURL?.includes('/lib/storage.ts?')) return next(spec, context);
    if (spec === '@react-native-async-storage/async-storage') {
      return mockModule('export default { getItem: k => globalThis.startupDb.getItem(k), multiGet: keys => globalThis.startupDb.multiGet(keys) }');
    }
    if (spec === 'expo-secure-store') return mockModule('export const getItemAsync = key => globalThis.startupDb.readSecret(key)');
    if (spec === './dailySchedule') return mockModule('export const dailyRefreshModule = null');
    return next(spec.startsWith('./') ? spec + '.ts' : spec, context);
  } });
  t.after(() => { hooks.deregister(); delete globalThis.startupDb; });

  for (const [label, saved, mode] of [
    ['saved Flexible', { newsMode: 'flexible', privateMode: true }, 'flexible'],
    ['first install', null, 'normal'],
    ['pre-mode settings', {}, 'strict'],
  ]) await t.test(label, async () => {
    const { promise, resolve } = Promise.withResolvers();
    const indexReads = [], batches = [], secretReads = [];
    const rows = new Map(modes.map(m => [briefId(m), JSON.stringify({ newsMode: m, day, stories: [], coverage: {} })]));
    rows.set(prefix + 'snapshot', JSON.stringify({ version: 2, briefs: modes.map(briefId), quotes }));
    if (saved) {
      rows.set(prefix + 'settings', JSON.stringify(saved));
      rows.set(prefix + 'instruments', JSON.stringify(items));
      rows.set(prefix + 'portfolioPage', 'heatmap');
      rows.set(prefix + 'alphaAttempts', JSON.stringify([Date.now(), Date.now() - 48 * 3600000]));
    }
    globalThis.startupDb = {
      async getItem(key) { indexReads.push(key); return rows.get(key) ?? null; },
      async multiGet(keys) {
        batches.push(keys);
        if (keys.includes(prefix + 'settings')) await promise;
        return keys.map(key => [key, rows.get(key) ?? null]);
      },
      async readSecret(key) { secretReads.push(key); throw Error('Keystore is locked'); },
    };
    const { loadStartupData } = await import('../lib/storage.ts?startup=' + mode);
    const loading = loadStartupData();
    // Allow the fast index read to finish while the batched preference read is still blocked.
    await setImmediate();
    assert.deepEqual(indexReads, [prefix + 'snapshot']);
    assert.equal(batches.length, 1);
    assert.deepEqual([...batches[0]].sort(), [...preferenceKeys].sort());
    resolve();
    const data = await loading;
    assert.deepEqual(batches.slice(1), [[briefId(mode)]]);
    assert.deepEqual(secretReads, []);
    assert.deepEqual(data.snapshot, { quotes, history: [JSON.parse(rows.get(briefId(mode)))] });
    assert.deepEqual(data.items, saved ? items : []);
    assert.equal(data.used, saved ? 1 : 0);
    assert.equal(data.portfolioPage, saved ? 'heatmap' : 'value');
    assert.deepEqual(data.settings, { ...defaultSettings, ...saved, newsMode: mode });
  });
});
