import test from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createSnapshotStore } from '../lib/snapshotStore.ts';

const prefix = '@signal/personal-v1/', indexKey = prefix + 'snapshot';
const crash = () => { throw Error('interrupted commit'); };
function device() {
  const db = new Map(), writes = [];
  const safeRead = (key) => {
    const value = db.get(key) ?? null;
    if (value && Buffer.byteLength(value) > 2 * 1024 * 1024) throw Error('Row too big to fit into CursorWindow');
    return value;
  };
  const storage = {
    async getItem(id) { return safeRead(id); },
    async getAllKeys() { return [...db.keys()]; },
    async multiGet(keys) { return keys.map((k) => [k, safeRead(k)]); },
    async multiSet(rows) {
      writes.push(rows.map(([id]) => id));
      if (storage.failCommit) crash();
      for (const [key, value] of rows) db.set(key, value);
    },
    async multiRemove(keys) { if (storage.failCleanup) crash(); keys.forEach((k) => db.delete(k)); },
  };
  return { db, storage, writes, reopen: () => createSnapshotStore(storage, prefix, async () => db.get(indexKey)) };
}
const archived = (day, newsMode) => ({ day, newsMode, stories: [], checked: Date.now(), coverage: {}, curated: false });

test('cache repair drops only the missing or corrupt day and lets a refresh replace it', async () => {
  for (const damage of [null, '{', '{}']) {
    const { db, reopen } = device();
    const latest = archived('2026-12-03', 'normal'), old = archived('2026-12-02', 'normal');
    const quotes = { META: { price: 100 } };
    await reopen().save({ quotes, history: [latest, old], completedBrief: latest.day });
    const [broken, healthy] = JSON.parse(db.get(indexKey)).briefs;
    if (damage === null) db.delete(broken);
    else db.set(broken, damage);
    const reader = reopen(), result = await reader.load('normal');
    assert.deepEqual(result.history, [old]);
    assert.deepEqual(result.quotes, quotes);
    assert.equal(result.completedBrief, undefined);
    assert.deepEqual(JSON.parse(db.get(indexKey)).briefs, [healthy]);
    await reader.save({ quotes, history: [latest] }, 'normal');
    assert.deepEqual((await reopen().load()).history, [latest, old]);
  }
});

test('a broader view can reuse newer narrower coverage after restart without reading the full archive', async () => {
  const { reopen } = device(), writer = reopen();
  const normal = archived('2026-12-03', 'normal'), flexible = archived('2026-12-01', 'flexible');
  await writer.save({ quotes: {}, history: [normal, archived('2026-12-02', 'normal'), flexible, archived('2026-11-30', 'strict')] });
  const reader = reopen();
  assert.deepEqual(await reader.narrowerBriefs('flexible', '2026-12-01'), [normal]);
  assert.deepEqual(await reader.narrowerBriefs('normal', '2026-12-01'), []);
  assert.deepEqual(await reader.narrowerBriefs('strict', '2026-12-01'), []);
  assert.deepEqual((await reader.load('flexible')).history, [flexible]);
});

test('reloading an unchanged view preserves history, while the weekend and same-day edits are visible', async () => {
  const { reopen, writes } = device(), store = reopen();
  const friday = archived('2026-12-04', 'normal'), monday = archived('2026-11-30', 'normal');
  await store.save({ quotes: {}, history: [friday, monday] }, 'normal');
  const time = +new Date(2026, 11, 4, 12), weekday = await store.load('normal', time);
  assert.strictEqual(await store.load('normal', time), weekday);
  const priced = { ...weekday, quotes: { META: { price: 100 } } };
  await store.save(priced, 'normal');
  assert.strictEqual(await store.load('normal', time), priced);
  const count = writes.length;
  await store.save(priced, 'normal');
  assert.equal(writes.length, count);
  const saturday = Number(new Date(2026, 11, 5, 12));
  const weekend = await store.load('normal', saturday);
  assert.deepEqual(weekend.history.map(b => b.day), [friday.day, monday.day]);
  const updated = { ...friday, checked: friday.checked + 1 };
  await store.save({ ...weekend, history: [updated, monday] }, 'normal');
  assert.deepEqual(writes.at(-1), [prefix + 'brief/normal/' + friday.day]);
  assert.deepEqual((await reopen().load('normal', saturday)).history, [updated, monday]);
});

test('a weekday opens only one of ninety archive rows, retaining unmaterialized history on save', async () => {
  const { storage, reopen } = device();
  const history = ['strict', 'normal', 'flexible'].flatMap((mode) => Array.from({length: 30}, (_, i) =>
    archived('2026-11-' + String(30 - i).padStart(2, '0'), mode)));
  await reopen().save({ quotes: {}, history });
  const fresh = reopen();
  let calls = [];
  const getRows = storage.multiGet.bind(storage);
  storage.multiGet = (ids) => { calls.push(...ids); return getRows(ids); };
  const now = new Date(2026, 11, 1, 9).getTime();
  const visible = await fresh.load('normal', now);
  assert.deepEqual(visible.history, [history[30]]);
  assert.deepEqual(calls, [prefix + 'brief/normal/2026-11-30']);
  const next = archived('2026-12-01', 'normal');
  await fresh.save({ quotes: {}, history: [next, ...visible.history] }, 'normal');
  calls = [];
  assert.deepEqual((await fresh.load('normal', now)).history, [next]);
  assert.equal(calls.length, 0);
  const everything = await reopen().load();
  assert.equal(everything.history.length, 90);
  assert.deepEqual(everything.history.filter((s) => s.newsMode === 'strict'), history.slice(0,30));
  assert.deepEqual(everything.history.filter((s) => s.newsMode === 'normal'), [next,...history.slice(30,59)]);
  const weekend = await reopen().load('flexible', new Date(2026, 10, 28, 9).getTime());
  assert.deepEqual(weekend.history.map((b) => b.day), ['2026-11-30','2026-11-27','2026-11-26','2026-11-25','2026-11-24','2026-11-23']);
});

test('migrates a legacy archive exceeding Android row size, preserves 30 daily briefs per mode, and only writes changed rows', async () => {
  const { db, storage, writes, reopen } = device(), history = [];
  for (const mode of ['strict', 'normal', 'flexible']) for (let day = 1; day <= 30; day++) {
    const b = archived('2026-11-' + String(day).padStart(2,'0'), mode);
    for (let stock = 0; stock < 20; stock++) for (let i = 0; i < 5; i++) {
      b.stories.push({ symbol: 'FIX' + stock, title: 'Daily issuer news ' + i, summary: 'Coverage of the issuer and its trading day. '.repeat(6),
        url: 'https://finance.yahoo.com/news/listing-' + stock + '/story-' + i, publisher: 'Market news', published: Date.now() });
    }
    history.push(b);
  }
  const original = { quotes: {}, history };
  db.set(indexKey, JSON.stringify(original));
  await assert.rejects(storage.getItem(indexKey), /CursorWindow/);
  const archive = reopen();
  const loaded = await archive.load();
  storage.failCommit = true;
  await assert.rejects(archive.save(loaded), /interrupted/);
  assert.deepEqual(JSON.parse(db.get(indexKey)), original);
  storage.failCommit = false;
  await archive.save(loaded);
  assert.deepEqual(await reopen().load(), original);
  assert.equal(writes.at(-1).length, 91);
  await archive.save({ ...loaded, quotes: { META: { price: 50 } } });
  assert.deepEqual(writes.at(-1), [indexKey]);
  assert.ok([...db.values()].every((v) => Buffer.byteLength(v) < 100000));
});

test('a stop after committing the new index preserves its briefs and cleans up only unreachable rows on restart', async () => {
  const { db, storage, reopen } = device(), archive = reopen();
  const old = archived('2026-10-30', 'normal'), next = archived('2026-12-02', 'normal');
  db.set(prefix + 'settings', '{}');
  await archive.save({ quotes: {}, history: [old] });
  storage.failCleanup = true;
  await archive.save({ quotes: {}, history: [next] });
  assert.ok(db.has(prefix + 'brief/normal/' + old.day));
  storage.failCleanup = false;
  const fresh = reopen(), snapshot = await fresh.load();
  assert.deepEqual(snapshot.history, [next]);
  await fresh.save(snapshot);
  assert.equal(db.has(prefix + 'brief/normal/' + old.day), false);
  assert.ok(db.has(prefix + 'settings'));
});
