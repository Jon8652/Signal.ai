import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { emptyHistory, recordObservation, historyWindow } from '../lib/portfolioHistory.ts';
import { defaultSettings } from '../lib/domain.ts';
import { parseBackup, serializeBackup } from '../lib/backup.ts';

const start = Date.parse('2026-11-30T15:30:00Z');
const day = 86400000;
const minute = 60000;
const holding = (symbol, shares = '10', average = '40') => ({ symbol, name: symbol, currency: 'USD', exchange: 'NASDAQ', watched: false, position: { shares, average } });
const quote = (symbol, price, at) => ({ symbol, price, at, currency: 'USD', exchange: 'NASDAQ', daily: false });
const nvda = holding('NVDA'), meta = holding('META', '5', '1000');

test('pre-existing gains and losses immediately change value without being recorded as a market return', () => {
  let h = recordObservation(emptyHistory(), [nvda], { NVDA: quote('NVDA', 100, start) }, start);
  assert.deepEqual([h.points[0].gain, h.points[0].value, h.points[0].index], [0, 1000, 1]);
  const at = start + day;
  const quotes = { NVDA: quote('NVDA', 102, at), META: quote('META', 200, at) };
  h = recordObservation(h, [nvda, meta], quotes, at);
  assert.deepEqual([h.points[1].gain, h.points[1].value, h.points[1].index], [20, 2020, 1.02]);
  h = recordObservation(h, [holding('NVDA', '20', '1'), meta], quotes, at + minute);
  assert.deepEqual([h.points[1].gain, h.points[1].value, h.points[1].index], [20, 3040, 1.02]);
  h = recordObservation(h, [holding('NVDA', '20', '15')], { NVDA: quote('NVDA', 103, at + 2 * minute), META: quote('META', 199, at + 2 * minute) }, at + 2 * minute);
  assert.equal(h.points.at(-1).gain, 35);
  assert.equal(h.points.at(-1).value, 2060);
  assert.ok(Math.abs(h.points.at(-1).index - 1.02 * (3055 / 3040)) < 1e-12);
  const flat = recordObservation(h, [], {}, at + 3 * minute);
  assert.equal(flat.points.at(-1).value, 0);
  assert.equal(flat.points.at(-1).gain, 35);
  const reopened = recordObservation(flat, [nvda], { NVDA: quote('NVDA', 90, at + 4 * minute) }, at + 4 * minute);
  assert.equal(reopened.points.at(-1).gain, 35);
});

test('missing and out-of-order prices never produce a fake loss or a jump on first pricing', () => {
  const q = quote('NVDA', 100, start);
  const before = emptyHistory();
  assert.equal(recordObservation(before, [nvda], { NVDA: q }, start + 5 * day), before);
  const firstOnFile = recordObservation(before, [nvda], { NVDA: { ...q, price: 130, checked: start + 5 * day } }, start + 5 * day);
  assert.equal(firstOnFile.points[0].gain, 0);
  const first = recordObservation(emptyHistory(), [nvda, meta], { NVDA: q }, start);
  assert.equal(first.points[0].value, null);
  assert.equal(recordObservation(first, [nvda, meta], { NVDA: { ...q, price: 50, at: start - minute } }, start + minute), first);
  const at = start + day;
  let h = recordObservation(first, [nvda, meta], { META: quote('META', 200, at) }, at);
  assert.equal(h.points.at(-1).value, 2000);
  assert.equal(h.points.at(-1).gain, 0);
  const close = { ...q, daily: true, price: 102, at: Date.parse('2026-11-30T00:00:00Z') };
  h = recordObservation(h, [nvda, meta], { NVDA: close }, at + minute);
  assert.equal(h.points.at(-1).gain, 20);
  assert.equal(recordObservation(h, [nvda, meta], { NVDA: q }, at + 2 * minute), h);
  assert.equal(recordObservation(h, [nvda, meta], { META: { ...quote('META', 500, at + minute), currency: 'HKD' } }, at + 2 * minute), h);
});

test('New York date buckets, range selection and encrypted backup payload preserve history across phones', () => {
  const at = Date.parse('2027-01-01T01:00:00Z');
  const h = recordObservation(emptyHistory(), [meta], { META: { ...quote('META', 189, at - 3600000), checked: at } }, at);
  assert.equal(h.points[0].day, '2026-12-31');
  assert.equal(historyWindow(h.points, 'YTD', at + day).length, 0);
  assert.equal(historyWindow(h.points, '1W', at + day).length, 1);
  const payload = { settings: defaultSettings, items: [meta], performance: h, portfolioPage: 'value' };
  assert.deepEqual(parseBackup(serializeBackup(payload)).performance, h);
  const { performance, ...legacy } = payload;
  assert.equal(parseBackup(serializeBackup(legacy)).performance, undefined);
  assert.throws(() => serializeBackup({ ...payload, items: [nvda] }));
});

test('chart and refresh share one history read, retry failures and see only committed changes after restore or edit', async () => {
  const rows = new Map(), state = { reads: 0, failRead: true, failWrite: false };
  const storage = {
    getItem: async key => {
      if (key.endsWith('/performance')) {
        state.reads++;
        if (state.failRead) throw Error('read failed');
      }
      return rows.get(key) ?? null;
    },
    multiSet: async pairs => {
      if (state.failWrite) throw Error('write failed');
      for (const [key, value] of pairs) rows.set(key, value);
    },
  };
  globalThis.historyDevice = storage;
  const hooks = registerHooks({ resolve(name, context, next) {
    const mock = name === '@react-native-async-storage/async-storage' ? 'export default globalThis.historyDevice' :
      name === 'expo-secure-store' ? 'export default {}' :
      context.parentURL?.endsWith('/storage.ts') && name === './dailySchedule' ? 'export const dailyRefreshModule=null' : undefined;
    if (mock) return { url: 'data:text/javascript,' + encodeURIComponent(mock), shortCircuit: true };
    if (context.parentURL?.includes('/lib/') && name.startsWith('.') && !name.endsWith('.ts')) return next(name + '.ts', context);
    return next(name, context);
  } });
  try {
    const service = await import('../lib/storage.ts');
    await assert.rejects(service.loadPerformanceHistory(), /read failed/);
    state.failRead = false;
    const [first, concurrent] = await Promise.all([service.loadPerformanceHistory(), service.loadPerformanceHistory()]);
    assert.strictEqual(concurrent, first);
    assert.equal(state.reads, 2);
    const observed = Date.now() - 60000;
    const restored = recordObservation(emptyHistory(), [nvda], { NVDA: quote('NVDA', 50, observed) }, observed);
    const backup = { items: [nvda], settings: defaultSettings, portfolioPage: 'value', performance: restored };
    state.failWrite = true;
    await assert.rejects(service.restorePersonalData(backup), /write failed/);
    assert.strictEqual(await service.loadPerformanceHistory(), first);
    state.failWrite = false;
    await service.restorePersonalData(backup);
    assert.strictEqual(await service.loadPerformanceHistory(), restored);
    await service.saveInstruments([], {});
    assert.equal((await service.loadPerformanceHistory()).points.at(-1).value, 0);
    await service.restorePersonalData({ ...backup, performance: undefined });
    assert.deepEqual(await service.loadPerformanceHistory(), emptyHistory());
    assert.equal(state.reads, 2);
  } finally { hooks.deregister(); delete globalThis.historyDevice; }
});
