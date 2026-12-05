import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

test('the headless entry reports refresh outcomes and honors Android cancellation even during a cold start', async () => {
  const handlers = new Map(), listeners = new Set(), results = [];
  let active = true, refresh;
  const harness = {
    app: { registerHeadlessTask: (name, provider) => handlers.set(name, provider()) },
    events: { addListener(name, callback) {
      assert.equal(name, 'SignalDailyRefreshStopped');
      listeners.add(callback);
      return { remove: () => listeners.delete(callback) };
    } },
    native: { isRunActive: () => active, finishRun: (id, ok) => results.push([id, ok]) },
    run: (signal) => refresh(signal),
    continue: (at,signal) => { assert.equal(at,123456); return refresh(signal); },
    close: (day, id, signal) => {
      assert.equal(day, '2026-11-27');
      assert.equal(id, 'after-hours');
      assert.equal(signal.aborted, false);
      return true;
    },
  };
  globalThis.signalWorkerTest = harness;
  const code = (body) => ({ url: 'data:text/javascript,' + encodeURIComponent(body), shortCircuit: true });
  const hooks = registerHooks({ resolve(spec, ctx, next) {
    if (!ctx.parentURL?.endsWith('/dailyRefreshTask.ts')) return next(spec, ctx);
    if (spec === 'react-native') return code('export const Platform={OS:"android"},AppRegistry=globalThis.signalWorkerTest.app,DeviceEventEmitter=globalThis.signalWorkerTest.events');
    if (spec === './dailySchedule') return code('export const dailyRefreshModule=globalThis.signalWorkerTest.native');
    if (spec === './signalRefresh') return code('export const runBackgroundRefresh=globalThis.signalWorkerTest.run,continueNews=globalThis.signalWorkerTest.continue');
    if (spec === './closeRecapService') return code('export const notifyUsClose=globalThis.signalWorkerTest.close');
    return next(spec, ctx);
  } });
  try {
    await import('../lib/dailyRefreshTask.ts');
    const close = handlers.get('signal.market-close');
    await close({ token: 'after-hours', day: '2026-11-27' });
    assert.deepEqual(results.pop(), ['after-hours', true]);
    const run = handlers.get('signal.daily-refresh');
    for (const [outcome, expected] of [['updated', true], ['skipped', false], ['failed', false]]) {
      refresh = async () => outcome;
      await run({ token: 'current' });
      assert.deepEqual(results.pop(), ['current', expected]);
      assert.equal(listeners.size, 0);
    }
    refresh = async () => { throw new Error('Temporary storage or network error'); };
    await run({ token: 'exception' });
    assert.deepEqual(results.pop(), ['exception', false]);
    let calls = 0;
    refresh = async (signal) => {
      calls++;
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
      return 'skipped';
    };
    active = false;
    await run({ token: 'expired-before-launch' });
    assert.equal(calls, 0);
    assert.deepEqual(results.pop(), ['expired-before-launch', false]);
    active = true;
    const pending = run({ token: 'running' });
    for (const callback of listeners) callback('some-other-run');
    assert.equal(listeners.size, 1);
    for (const callback of listeners) callback('running');
    await pending;
    assert.deepEqual(results.pop(), ['running', false]);
    assert.equal(listeners.size, 0);
    const news = handlers.get('signal.continue-news');
    refresh = async () => 'updated';
    await news({token:'handoff', requestedAt:123456});
    assert.deepEqual(results.pop(), ['handoff',true]);
    await news({token:'malformed'});
    assert.deepEqual(results.pop(), ['malformed',false]);
    const begun = Promise.withResolvers();
    refresh = async signal => {
      begun.resolve();
      await new Promise(r=>signal.addEventListener('abort',r,{once:true}));
      return 'failed';
    };
    const recovery = news({token:'offline', requestedAt:123456});
    await begun.promise;
    for(const handle of listeners) handle('offline');
    await recovery;
    assert.deepEqual(results.pop(), ['offline',false]);
    assert.equal(listeners.size,0);
  } finally {
    delete globalThis.signalWorkerTest;
    hooks.deregister();
  }
});
