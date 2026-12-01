import test from 'node:test';
import assert from 'node:assert/strict';
import { readChatStream } from '../lib/chatStream.ts';
import { chatLink, parseChatMarkdown } from '../lib/chatMarkdown.ts';
import { chatScrollTarget, followChatScroll, keyboardOverlap } from '../lib/chatLayout.ts';
import { createGroundedReader, readGroundedStream } from '../lib/groundedStream.ts';

test('incremental checking preserves citations and drops unsupported figures at every stream boundary', () => {
  const text = '  \r\n[[0]] **Market** opened higher. The quote was $90.' +
    '\r\n \t\r\n[[1,0]] Technology shares led.\n\n[[99]] Unsupported.\n\n[[0]] More coverage.\nPotential price twenty.';
  const sources = [{ label: 'Market' }, { label: 'Stocks' }];
  for (const grounded of [true, false]) for (const length of [1, 2, 7, 30]) {
    const append = createGroundedReader(sources, grounded);
    for (let i = 0; i < text.length; i += length) {
      assert.deepEqual(append(text.slice(i, i + length)), readGroundedStream(text.slice(0, i + length), sources, grounded));
    }
  }
  const append = createGroundedReader(sources, true);
  const initial = append('[[0]] Stable.\n\n' + ' '.repeat(18000));
  assert.deepEqual(append('[[1]] Outside the limit.'), initial);
  assert.deepEqual(initial, { text: 'Stable.', refs: [0] });
  assert.deepEqual(readGroundedStream(text, sources, true), { text: '**Market** opened higher.\n\nTechnology shares led.\n\nMore coverage.', refs: [0, 1] });
});

const enc = new TextEncoder();
function event(delta) {
  return 'data: ' + JSON.stringify({ choices: [{ delta: { content: delta } }] }) + '\r\n\r\n';
}
test('OpenAI-compatible streaming delivers actual deltas before completion, including split UTF-8', async () => {
  let input;
  const stream = new ReadableStream({ start(controller) { input = controller; } });
  const deltas = [];
  const reading = readChatStream(stream, (s) => deltas.push(s));
  const bytes = enc.encode(': keepalive\n' + event('**Café**'));
  const at = bytes.indexOf(0xc3);
  input.enqueue(bytes.slice(0, at + 1));
  input.enqueue(bytes.slice(at + 1));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(deltas, ['**Café**']);
  input.enqueue(enc.encode(event(' / fin.') + 'data: [DONE]\n\n'));
  assert.equal(await reading, '**Café** / fin.');
  assert.deepEqual(deltas, ['**Café**', ' / fin.']);
});
test('stream interruption and provider errors do not commit a completed answer', async () => {
  for (const body of [event('Partial'), 'data: {"error":{"code":"denied"}}\n\n', 'data: {invalid}\n\n']) {
    await assert.rejects(() => readChatStream(new Response(body).body, () => {}));
  }
});
test('tokens delivered together share one display update without waiting for the next network read', async () => {
  let input;
  const stream = new ReadableStream({ start(controller) { input = controller; } });
  const updates = [];
  const result = readChatStream(stream, (text) => updates.push(text));
  input.enqueue(enc.encode(event('**Market') + event(' drivers') + event('**')));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(updates, ['**Market drivers**']);
  input.enqueue(enc.encode(event(' today.') + 'data: [DONE]\n'));
  assert.equal(await result, '**Market drivers** today.');
  assert.deepEqual(updates, ['**Market drivers**', ' today.']);
});
function all(nodes) {
  return nodes.flatMap((node) => [node.token, ...all(node.children)]);
}
test('streaming and completed Markdown render headings, emphasis, lists, and only complete source links', () => {
  const doc = '### Drivers\n\n- **Demand** rose. [FT](https://www.ft.com/story)';
  for (const streaming of [true, false]) {
    const tokens = all(parseChatMarkdown(doc, streaming));
    for (const type of ['heading_open', 'bullet_list_open', 'strong_open', 'link_open']) {
      assert.ok(tokens.some((t) => t.type === type));
    }
    assert.equal(chatLink(tokens.find((t) => t.type === 'link_open').attrGet('href')), 'https://www.ft.com/story');
  }
  const pending = all(parseChatMarkdown('Read [FT](https://www.ft.com/sto', true));
  assert.ok(!pending.some((t) => t.type === 'link_open') && pending.some((t) => t.content === 'Read FT'));
  for (const value of ['javascript:void(0)', 'file:///tmp', 'https://name:key@foo.test/path', '../story']) assert.equal(chatLink(value), undefined);
});
test('a growing response follows its start and stays anchored through completion and keyboard resize', () => {
  assert.equal(chatScrollTarget('answer', undefined, 500, 1400), undefined);
  assert.equal(chatScrollTarget('answer', 740, 500, 1100), 600);
  assert.equal(chatScrollTarget('answer', 740, 500, 1240), 740);
  assert.equal(followChatScroll('answer', 600, 740, 500, 1240, 740), 'answer');
  assert.equal(chatScrollTarget('answer', 740, 500, 2600), 740);
  assert.equal(chatScrollTarget('answer', 740, 260, 2600), 740);
});
test('manual reading during a stream pauses anchor following; returning to the bottom follows future tokens', () => {
  assert.equal(followChatScroll('answer', 500, 410, 500, 1010), 'paused');
  assert.equal(chatScrollTarget('paused', 500, 500, 1110), undefined);
  assert.equal(followChatScroll('paused', 410, 410, 500, 1110), 'paused');
  assert.equal(followChatScroll('paused', 410, 560, 500, 1110), 'paused');
  assert.equal(followChatScroll('paused', 560, 610, 500, 1110), 'bottom');
  assert.equal(chatScrollTarget('bottom', 500, 500, 1550), 1050);
  assert.equal(followChatScroll('bottom', 610, 1050, 500, 1550, 1050), 'bottom');
});
test('composer avoids the part actually covered by the keyboard even when Android already resized the window', () => {
  assert.equal(keyboardOverlap(760, 540), 220);
  assert.equal(keyboardOverlap(490, 540), 0);
  assert.equal(keyboardOverlap(760, undefined), 0);
});
