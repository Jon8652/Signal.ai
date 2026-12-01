import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeBase } from '../lib/domain.ts';
import { requestResponsesSearch, usesResponsesSearch } from '../lib/responsesSearch.ts';

const base = 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1';
const source = 'https://www.cnbc.com/quotes/NVDA';
const invented = 'https://www.cnbc.com/quotes/FAKE';
const search = {
  type: 'web_search_call',
  status: 'completed',
  action: { type: 'search', sources: [{ type: 'url', url: source }] },
};
function answer(value) {
  return {
    type: 'message', role: 'assistant', status: 'completed',
    content: [{ type: 'output_text', text: JSON.stringify(value) }],
  };
}
function run(field, result, checkRequest, status = 200) {
  const signal = new AbortController().signal;
  return requestResponsesSearch(base, 'qwen4-max', 'fixture-key', 'Find sources.', field, signal,
    async (url, init) => {
      checkRequest?.(url, init);
      return { ok: status === 200, status, text: async () => JSON.stringify(result) };
    });
}

test('Qwen4 Max search uses the Singapore Responses endpoint and the saved bearer credential', async () => {
  assert.equal(usesResponsesSearch('qwen4-max'), true);
  assert.equal(usesResponsesSearch('qwen3.7-plus'), false);
  assert.equal(normalizeBase(base + '/responses/'), base);
  assert.equal(normalizeBase(base + '/chat/completions'), base);
  const result = { status: 'completed', output: [search, answer({ urls: [invented] })] };
  const found = await run('urls', result, (url, init) => {
    assert.equal(url, base + '/responses');
    assert.equal(init.method, 'POST');
    assert.equal(init.headers.Authorization, 'Bearer fixture-key');
    const body = JSON.parse(init.body);
    assert.equal(body.model, 'qwen4-max');
    assert.deepEqual(body.tools, [{ type: 'web_search' }]);
    assert.match(body.input, /Find sources/);
    assert.equal(body.messages, undefined);
    assert.equal(body.enable_search, undefined);
  });
  assert.deepEqual(found, { urls: [source] });
});

test('both company search paths accept only tool-sourced links and discard generated prices', async () => {
  for (const field of ['articles', 'links']) {
    const rows = [{ symbol: 'NVDA', url: source, price: 999 }, { symbol: 'FAKE', url: invented }];
    const result = { status: 'completed', output: [search, answer({ [field]: rows })] };
    assert.deepEqual(await run(field, result), { [field]: [{ symbol: 'NVDA', url: source }] });
  }
});

test('unconfirmed searches and incomplete provider responses fail closed', async () => {
  const message = answer({ urls: [source] });
  for (const call of [null, { ...search, status: 'failed' },
    { ...search, action: { type: 'search', sources: [] } }]) {
    await assert.rejects(run('urls', { status: 'completed', output: [call, message] }), /no sources/);
  }
  await assert.rejects(run('urls', { status: 'incomplete', output: [search] }), /did not complete/);
  await assert.rejects(run('links', { status: 'completed', output: [search] }), /company links/);
});

test('failed API requests report the provider error code', async () => {
  await assert.rejects(run('urls', { error: { code: 'InvalidParameter' } }, null, 400),
    /Responses HTTP 400 \(InvalidParameter\)/);
});

test('large search results yield to pending input and keep only verified company links', async () => {
  const result = {
    status: 'completed',
    output: [
      { ...search, action: { ...search.action, sources: [{ url: source, snippet: 'a'.repeat(70000) }] } },
      answer({ links: [{ symbol: 'NVDA', url: source }, { symbol: 'FAKE', url: invented }] }),
    ],
  };
  let inputHandled = false;
  const pending = setTimeout(() => { inputHandled = true; }, 0);
  try {
    assert.deepEqual(await run('links', result), { links: [{ symbol: 'NVDA', url: source }] });
    assert.ok(inputHandled);
  } finally { clearTimeout(pending); }
});
