import test from 'node:test';
import assert from 'node:assert/strict';
import { createChatLibrary } from '../lib/savedChats.ts';

test('star, resume with sources, append, restart and unstar entire independent conversations', async () => {
  const rows = new Map(), writes = [];
  const disk = {
    getItem: async key => rows.get(key) ?? null,
    multiGet: async keys => keys.map(key => [key, rows.get(key) ?? null]),
    multiSet: async pairs => { writes.push(pairs.length); for (const [k,v] of pairs) rows.set(k,v); },
    multiRemove: async keys => keys.forEach(key => rows.delete(key)),
  };
  const library = createChatLibrary(disk, 'sample/');
  const first = {id:2, question:'Explain the earnings', answer:'**Margin improved.**', article:{title:'Earnings'},
    facts:[{label:'Revenue',detail:'Reported'}], sources:[{url:'https://example.org/',title:'Release',publisher:'Issuer'}]};
  const second = {...first, id:3, question:'And the outlook?'};
  const conversation = Array.from({length:30}, (_,i) => ({...second,id:3+i}));
  await Promise.all([library.save('a','normal',[first]), library.save('b','strict',[second])]);
  await library.save('a','normal',[first,...conversation]);
  assert.deepEqual(writes,[2,2,31]);
  const restart = createChatLibrary(disk, 'sample/');
  assert.deepEqual((await restart.list()).map(r => [r.id,r.count,r.mode]),[['a',31,'normal'],['b',1,'strict']]);
  assert.deepEqual((await restart.open('a')).turns,[first,...conversation]);
  await restart.remove('a');
  assert.deepEqual((await library.list()).map(r => r.id),['b']);
  assert.deepEqual((await library.open('b')).turns,[second]);
  assert.ok(![...rows.keys()].some(key => key.includes('/a/')));
  await assert.rejects(library.open('a'),/no longer saved/);
});
