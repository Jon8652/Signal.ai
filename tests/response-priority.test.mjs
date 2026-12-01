import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { parseResponse, prioritizeTabPress } from '../lib/http.ts';

test('a tab press wins the next frame even if an article is already queued; repeated presses cannot starve it', async t => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const advance = ms => { now += ms; t.mock.timers.tick(ms); };
  const idle = [];
  const previousIdle = globalThis.requestIdleCallback;
  globalThis.requestIdleCallback = callback => idle.push(callback);
  t.after(() => {
    if (previousIdle) globalThis.requestIdleCallback = previousIdle;
    else delete globalThis.requestIdleCallback;
  });

  const parsed = [];
  const article = parseResponse('x'.repeat(210000), () => parsed.push('article'));
  await setImmediate();
  assert.equal(idle.length, 1);
  prioritizeTabPress();
  idle.shift()();
  await setImmediate();
  assert.deepEqual(parsed, []);
  advance(80);
  prioritizeTabPress();
  advance(20);
  await setImmediate();
  assert.deepEqual(parsed, ['article']);
  await article;

  const cancel = new AbortController();
  const small = parseResponse('rss', () => parsed.push('cancelled feed'), cancel.signal);
  await setImmediate();
  cancel.abort();
  await assert.rejects(small, /interrupted/);
  advance(100);
  const unguarded = parseResponse('rss', () => parsed.push('feed'));
  assert.deepEqual(parsed, ['article', 'feed'], 'small replies parse immediately when the touch window has ended');
  await unguarded;
});
