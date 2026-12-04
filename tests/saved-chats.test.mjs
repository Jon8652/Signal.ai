import test from 'node:test';
import assert from 'node:assert/strict';
import { createChatLibrary } from '../lib/savedChats.ts';
import { parseBackup, serializeBackup } from '../lib/backup.ts';
import { defaultSettings, normalizeRefreshTimes, restoreSettings } from '../lib/domain.ts';

test('backed-up starred threads reopen with every reply, source and attachment on a fresh phone', async () => {
  function phone() {
    const db = new Map();
    return createChatLibrary({
      getItem: async k => db.get(k) ?? null,
      multiGet: async keys => keys.map(k => [k, db.get(k) ?? null]),
      multiSet: async pairs => pairs.forEach(([k,v]) => db.set(k,v)),
      multiRemove: async keys => keys.forEach(k => db.delete(k))
    }, 'local/');
  }
  const old = phone(), next = phone();
  const source = { title:'Éarnings 小米', url:'https://www.ft.com/story', publisher:'Financial Times', at:123, access:'Subscription', preview:'First\nsecond' };
  const article = { title:source.title, url:source.url, publisher:source.publisher, symbol:'XIACY', summary:'Translated\nreport', published:123,
    accessCheckedAt:125, translated:true, access:'Subscription' };
  const turn = { id:9, question:'What\nchanged?', answer:'**Margins**\n\n- Improved', sources:[source], article,
    facts:[{label:'Report',detail:'Revenue\nMargins',sourceOnly:true,url:source.url}] };
  const turns = [turn,{...turn,id:11,question:'What next?',answer:'Guidance held.'}];
  await old.save('a','normal',turns);
  await old.save('b','flexible',[turn]);
  const personal = { items:[], settings:{...defaultSettings,refreshTimes:[420,495]},portfolioPage:'heatmap' };
  const exported = await old.exportAll();
  const data = parseBackup(serializeBackup({...personal, savedChats:exported}));
  assert.deepEqual(data.savedChats,exported);
  await next.restore(data.savedChats,[]);
  assert.deepEqual(await next.open('a'),await old.open('a'));
  assert.deepEqual(await next.open('b'),await old.open('b'));
  const revision = next.revision;
  await next.restore([],[]);
  await assert.rejects(next.save('a','normal',turns,revision),/restored/);
  assert.deepEqual(await next.list(),[]);
  const unsafe=structuredClone(exported);
  unsafe[0].turns[0].sources[0].url='javascript:alert(1)';
  assert.throws(()=>serializeBackup({...personal,savedChats:unsafe}),/link/);
  const incomplete=structuredClone(exported);
  incomplete[0].entry.count++;
  assert.throws(()=>serializeBackup({...personal,savedChats:incomplete}),/replies/);
});

test('old backups omit the chat replacement and default to 7 am; selected times are normalized and portable', () => {
  const data = { items:[],settings:{...defaultSettings},portfolioPage:'value' };
  const legacy=JSON.parse(serializeBackup(data));
  delete legacy.settings.refreshTimes;
  const result=parseBackup(JSON.stringify(legacy));
  assert.equal(result.savedChats,undefined);
  assert.deepEqual(result.settings.refreshTimes,[420]);
  assert.deepEqual(restoreSettings({dailyRefresh:false}).refreshTimes,[420]);
  assert.equal(restoreSettings({dailyRefresh:false}).dailyRefresh,false);
  assert.deepEqual(normalizeRefreshTimes([600,0,420,420,1439]),[0,420,600,1439]);
  for(const bad of [[],[1440],[30.5],['07:00']]) {
    assert.throws(()=>serializeBackup({...data,settings:{...data.settings,refreshTimes:bad}}));
  }
});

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
