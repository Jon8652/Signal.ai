import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { setImmediate } from 'node:timers/promises';
import { defaultSettings } from '../lib/domain.ts';

const prefix = '@signal/personal-v1/';
test('trades commit with positions, survive restart and full exit, and restore without fabricated orders', async t => {
  mockStorage(t);
  const { applyTrade } = await import('../lib/trades.ts');
  const { parseBackup, serializeBackup } = await import('../lib/backup.ts');
  const rows = new Map();
  let rejectWrite = false;
  globalThis.startupDb = {
    getItem: async key => rows.get(key) ?? null,
    multiGet: async keys => keys.map(key => [key, rows.get(key) ?? null]),
    multiSet: async pairs => {
      if (rejectWrite) throw Error('disk full');
      for (const [key, value] of pairs) rows.set(key, value);
    },
  };
  const store = await import('../lib/storage.ts?trades=write');
  const first = { symbol: 'NIO', name: 'NIO Inc.', exchange: 'NYSE', currency: 'USD', watched: true, position: { shares: '2', average: '10' } };
  // Existing installs have balances but no historical orders.
  rows.set(prefix + 'instruments', JSON.stringify([first]));
  await store.saveInstruments([{ ...first, irUrl: 'https://ir.nio.com/' }]);
  assert.deepEqual(await store.loadPositionActivity(), []);
  const buy = { side: 'buy', shares: '0.5', price: '15' };
  const more = applyTrade(first, buy);
  assert.deepEqual(more.position, { shares: '2.5', average: '11' });
  rejectWrite = true;
  await assert.rejects(store.saveInstruments([more], {}, {symbol:'NIO', input:buy}), /disk full/);
  rejectWrite = false;
  assert.deepEqual(await store.loadPositionActivity(), []);
  await store.saveInstruments([more], {}, {symbol:'NIO', input:buy});
  await assert.rejects(store.saveInstruments([more], {}, { symbol:'NIO', input:buy }), /holding changed/);
  assert.throws(() => applyTrade(more, { side:'sell', shares:'3', price:'20' }), /exceeds/);
  const sale = { side:'sell', shares:'1.25', price:'20' };
  const less = applyTrade(more, sale);
  assert.equal(less.position.average, '11');
  await store.saveInstruments([less], {}, {symbol:'NIO', input:sale});
  assert.equal(applyTrade(less, sale).position, undefined);
  await store.saveInstruments([], {}, {symbol:'NIO', input:sale});
  const restarted = await import('../lib/storage.ts?trades=read');
  const activity = await restarted.loadPositionActivity();
  assert.deepEqual(activity.map(r => [r.kind, r.trade.price]), [['buy','15'],['sell','20'],['sell','20']]);
  const data = { items:[], settings:defaultSettings, portfolioPage:'value', activity };
  await restarted.restorePersonalData(parseBackup(serializeBackup(data)));
  assert.deepEqual(await restarted.loadPositionActivity(), activity);
  await restarted.restorePersonalData({ ...data, activity:undefined, items:[first] });
  assert.deepEqual(await restarted.loadPositionActivity(), []);
  await restarted.saveInstruments([{...first, position:{shares:'2', average:'8'}}]);
  await restarted.saveInstruments([]);
  await restarted.saveInstruments([first]);
  assert.deepEqual((await restarted.loadPositionActivity()).map(v => v.kind), ['adjustment','removed','opening']);
});
function mockStorage(t) {
  const mockModule = code => ({ url: 'data:text/javascript,' + encodeURIComponent(code), shortCircuit: true });
  const hooks = registerHooks({ resolve(spec, context, next) {
    if (!context.parentURL?.includes('/lib/storage.ts?')) return next(spec, context);
    if (spec === '@react-native-async-storage/async-storage') {
      return mockModule(`export default {
        getItem: k => globalThis.startupDb.getItem(k), multiGet: keys => globalThis.startupDb.multiGet(keys),
        getAllKeys: () => globalThis.startupDb.getAllKeys(), setItem: (k,v) => globalThis.startupDb.setItem(k,v),
        multiSet: pairs => globalThis.startupDb.multiSet(pairs),
      }`);
    }
    if (spec === 'expo-secure-store') return mockModule('export const getItemAsync = key => globalThis.startupDb.readSecret(key)');
    if (spec === './dailySchedule') return mockModule('export const dailyRefreshModule = { isFirstInstall: () => globalThis.startupDb.isFirstInstall() }');
    return next(spec.startsWith('./') ? spec + '.ts' : spec, context);
  } });
  t.after(() => { hooks.deregister(); delete globalThis.startupDb; });
}

test('startup isolates bad news from holdings, and preserves unreadable personal records', async t => {
  mockStorage(t);
  const holding = {symbol:'XYZ', name:'Example', currency:'USD', exchange:'NYSE', position:{ shares:'10', average:'90' }};
  for (const damage of [null, '{']) {
    const broken = prefix + 'brief/normal/2026-11-25';
    const rows = new Map([
      [prefix+'instruments', JSON.stringify([holding])], [broken, damage],
      [prefix+'snapshot', JSON.stringify({version:2, briefs:[broken], quotes:{XYZ:{...holding, exchange:'NASDAQ',price:120}}})],
    ]);
    globalThis.startupDb = {
      getItem: async key => rows.get(key) ?? null,
      multiGet: async keys => keys.map(key => [key, rows.get(key) ?? null]),
      multiSet: async pairs => { for (const [key,value] of pairs) rows.set(key,value); },
    };
    const {loadStartupData} = await import('../lib/storage.ts?broken=' + String(damage));
    const result = await loadStartupData();
    assert.equal(result.cacheIssue, true);
    assert.deepEqual(result.snapshot.quotes, {});
    assert.deepEqual(result.items, [holding]);
    assert.deepEqual(JSON.parse(rows.get(prefix+'snapshot')).briefs, []);
    rows.set(prefix+'instruments','{');
    await assert.rejects(loadStartupData());
    assert.equal(rows.get(prefix+'instruments'),'{');
  }
});

test('startup overlaps the snapshot index with one preferences batch and reads only the saved news mode', async t => {
  mockStorage(t);
  const day = '2026-12-01';
  const modes = ['strict', 'normal', 'flexible'];
  const briefId = mode => prefix + 'brief/' + mode + '/' + day;
  const quotes = { META: { price: 100, symbol: 'META', currency: 'USD', exchange: 'NASDAQ' } };
  const items = [{ symbol: 'META', name: 'Meta Platforms', currency: 'USD', exchange: 'NASDAQ', watched: true }];
  const preferenceKeys = ['settings', 'instruments', 'portfolioPage', 'alphaAttempts'].map(key => prefix + key);

  for (const [label, saved, mode] of [
    ['saved Flexible', { newsMode: 'flexible', privateMode: true }, 'flexible'],
    ['existing snapshot without preferences', null, 'normal'],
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
      async getAllKeys() { return [...rows.keys()]; },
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

test('only a fresh install gets seven removable watch-only stocks, once', async t => {
  mockStorage(t);
  const rows = new Map(), writes = [];
  let firstInstall = true, failWrite = true;
  globalThis.startupDb = {
    getItem: async key => rows.get(key) ?? null,
    multiGet: async keys => keys.map(key => [key, rows.get(key) ?? null]),
    getAllKeys: async () => [...rows.keys()],
    isFirstInstall: async () => firstInstall,
    setItem: async (key, value) => {
      if (failWrite) throw Error('write failed');
      rows.set(key, value);
      writes.push(key);
    },
    multiSet: async pairs => { for (const [key, value] of pairs) rows.set(key, value); },
  };
  const store = await import('../lib/storage.ts?starter=first');
  const initial = () => store.loadStartupData().then(data => data.items);
  await assert.rejects(initial(), /write failed/);
  failWrite = false;
  const [first, concurrent] = await Promise.all([initial(), initial()]);
  assert.deepEqual(first.map(i => i.symbol), ['TSLA', 'AMZN', 'GOOGL', 'MSFT', 'NVDA', 'AAPL', 'META']);
  assert.ok(first.every(i => i.watched && !i.position && i.exchange === 'NASDAQ' && i.currency === 'USD'));
  assert.deepEqual(concurrent, first);
  assert.deepEqual(await store.loadInstruments(), first);
  assert.deepEqual(writes, [prefix + 'instruments']);
  await store.saveInstruments(first.slice(2));
  assert.deepEqual(await initial(), first.slice(2));
  await store.saveInstruments([]);
  assert.deepEqual(await initial(), []);

  firstInstall = false;
  rows.clear();
  assert.deepEqual(await initial(), [], 'updating an unopened old APK');
  const owned = [{ ...first[1], watched: false, position: { shares: '2', average: '100' } }];
  await store.restorePersonalData({ items: owned, settings: defaultSettings, portfolioPage: 'value' });
  assert.deepEqual(await initial(), owned, 'restored portfolio with empty watchlist');
  rows.clear();
  rows.set(prefix + 'settings', JSON.stringify({ topics: 'energy' }));
  assert.deepEqual(await initial(), [], 'existing settings without a list');
  assert.deepEqual(writes, [prefix + 'instruments']);
});
