import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';

test('Android releases the native quote blob on success, extraction failure and cancellation', async () => {
  const before = globalThis.fetch;
  const calls = [];
  let extract;
  globalThis.quotePageNativeTest = { extractQuotePage: (...args) => { calls.push(args); return extract(); } };
  const hooks = registerHooks({ resolve(spec, ctx, next) {
    if (!ctx.parentURL?.endsWith('/yahooQuotePage.android.ts')) return next(spec, ctx);
    if (spec === './dailySchedule') return { url: 'data:text/javascript,export const dailyRefreshModule=globalThis.quotePageNativeTest', shortCircuit: true };
    return next(spec === './http' ? './http.ts' : spec, ctx);
  } });
  let releases = 0;
  globalThis.fetch = async () => ({ ok: true, blob: async () => ({ data: { blobId: 'test-id', offset: 0, size: 123456 },
    close() { releases++; } }) });
  try {
    const { readYahooQuotePage } = await import('../lib/yahooQuotePage.android.ts');
    const url = 'https://finance.yahoo.com/quote/NVDA/';
    extract = async () => 'source script';
    assert.equal(await readYahooQuotePage(url), 'source script');
    extract = async () => { throw Error('could not extract'); };
    await assert.rejects(readYahooQuotePage(url), /could not extract/);
    const stop = new AbortController();
    extract = async () => { stop.abort(); return 'interrupted'; };
    await assert.rejects(readYahooQuotePage(url, stop.signal), /interrupted/i);
    assert.equal(releases, 3);
    assert.deepEqual(calls, Array.from({ length: 3 }, () => ['test-id', 0, 123456]));
  } finally {
    hooks.deregister();
    globalThis.fetch = before;
    delete globalThis.quotePageNativeTest;
  }
});
