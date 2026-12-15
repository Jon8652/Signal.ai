import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { discoverIrPage, irFromFiling } from '../lib/issuerDiscovery.ts';
import { eventScope, issuerFor } from '../lib/issuerEvents.ts';
import { defaultSettings } from '../lib/domain.ts';

const cache = new Map();
globalThis.issuerFixtureStore = {
  multiGet: async keys => keys.map(k => [k, cache.get(k) ?? null]),
  setItem: async (k,v) => { cache.set(k,v); },
  getItem: async k => cache.get(k) ?? null,
};
const mock = source => ({ url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true });
const imports = registerHooks({ resolve(spec, ctx, next) {
  if (spec === '@react-native-async-storage/async-storage') return mock('export default globalThis.issuerFixtureStore');
  if (spec === 'expo/fetch') return mock('export const fetch = (...args) => globalThis.fetch(...args)');
  if (spec === 'expo-modules-core') return mock('export const requireOptionalNativeModule = () => null');
  if (ctx.parentURL?.includes('/lib/') && spec.startsWith('.') && !spec.endsWith('.ts')) return next(spec + '.ts', ctx);
  return next(spec, ctx);
}});
const { refreshIssuerEvents, savedEvents, listenEvents, summarizeEvent } = await import('../lib/eventService.ts');
imports.deregister();

const stock = (symbol, name, exchange = 'NASDAQ') => ({symbol, name, exchange, currency:'USD', watched:true});
const config = {...defaultSettings, model:'qwen4-max', base:'https://provider.example/v1', searchApi:'responses'};
const signal = () => new AbortController().signal;
const page = (body, status = 200) => new Response(body, {status,headers:{'Content-Type':'text/html'}});
const item = stock('OPAL','Opal Robotics Inc.');
const ir = 'https://investors.opalrobotics.example/';
const prefix = '@signal/personal-v1/events/1/';
const instant = Date.parse('2026-12-01T18:00:00Z');

test('the earnings action reads matching official reports once, skips unrelated search results and reuses its analysis', async t => {
  cache.clear();
  const event = { title:'Opal Robotics Q3 results', day:'2026-11-17', kind:'reported', source:'Issuer release',url:ir+'q3.htm' };
  const latest='Quarter ended September 30, 2026', older='Quarter ended June 30, 2026';
  const revenue='Revenue was $12 billion, up 20% year over year.', prior='Revenue was $11 billion.';
  const currentQuote={date:'September 30, 2026',quote:latest,source:0}, priorQuote={date:'June 30, 2026',quote:older,source:1};
  const found=[ir+'q2.htm','https://unrelated.example/earnings','https://www.sec.gov/Archives/edgar/data/99/filing.htm'];
  const requests=[];
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    requests.push(url);
    if (url === event.url || url === found[0]) {
      const body=url===event.url ? latest+'. '+revenue : older+'. '+prior;
      return page('<article>'+body+' '+body+' '+body+'</article>');
    }
    if (url === config.base+'/responses') {
      const links=found.map(url=>({url,symbol:item.symbol}));
      return Response.json({status:'completed',output:[
        {type:'web_search_call',status:'completed',action:{type:'search',sources:links}},
        {type:'message',status:'completed',role:'assistant',content:[{type:'output_text',text:JSON.stringify({links})}]},
      ]});
    }
    if (url === config.base+'/chat/completions') {
      assert.match(init.body,/same fiscal quarter last year/);
      const answer={revenue:{text:revenue,quote:revenue},margins:null,guidance:null,currentQuarter:currentQuote,
        previousQuarter:{quarter:priorQuote,revenue:{text:'Revenue rose from $11 billion to $12 billion.',evidence:[{source:0,quote:revenue},{source:1,quote:prior}]}},
        yearAgo:{revenue:{text:'Revenue grew 20% year over year.',evidence:[{source:0,quote:revenue}]}}};
      return Response.json({choices:[{message:{content:JSON.stringify(answer)}}]});
    }
    throw Error('Unexpected request '+url);
  });
  const record={ir,entries:[event],scope:eventScope(item),checked:instant};
  const result=await summarizeEvent(event,item,record,config,'key');
  assert.deepEqual(result.comparisons.previousQuarter.sources,[event.url,found[0]]);
  assert.deepEqual(result.comparisons.yearAgo.sources,[event.url]);
  assert.deepEqual(requests,[event.url,config.base+'/responses',found[0],config.base+'/chat/completions']);
  assert.deepEqual(await summarizeEvent(event,item,record,config,'key'),result);
  assert.equal(requests.length,4);
});

test('unknown listing reuses its saved Qwen discovery across reloads and replaces last quarter’s report', async t => {
  cache.clear();
  let clock=instant;
  t.mock.method(Date,'now',() => clock);
  let searches = 0, calendarSearches = 0, issuerReads = 0, directoryReads = 0;
  const other = 'https://quotes.example/OPAL';
  t.mock.method(globalThis,'fetch',async (url,init) => {
    if (url.includes('wikidata.org')) { directoryReads++; return Response.json({search:[]}); }
    if (url === config.base + '/responses') {
      const req = JSON.parse(init.body);
      assert.equal(req.tools[0].type,'web_search');
      if (req.input.includes('confirming the next earnings')) {
        calendarSearches++;
        return Response.json({status:'completed',output:[{type:'web_search_call',status:'completed',action:{type:'search',sources:[]}}]});
      }
      searches++;
      assert.match(req.input,/Opal Robotics Inc.*OPAL.*NASDAQ/);
      const links = [other,ir].map(url => ({symbol:item.symbol,url}));
      return Response.json({status:'completed',output:[
        {type:'web_search_call',status:'completed',action:{type:'search',sources:links}},
        {type:'message',status:'completed',role:'assistant',content:[{type:'output_text',text:JSON.stringify({links})}]},
      ]});
    }
    if (url === other) return page('<title>OPAL stock summary</title>NASDAQ: OPAL');
    if (url === ir) {
      issuerReads++;
      const current=clock===instant?['November 20, 2026','q3.pdf','2026-12-12']:['February 20, 2027','q4.pdf','2027-03-12'];
      return page('<title>Opal Robotics | Investor Relations</title><h1>Investors</h1><p>NASDAQ: OPAL</p>'+
        '<table><tr><td>'+current[0]+'</td><td><a href="/'+current[1]+'">Quarterly results</a></td></tr></table>'+
        '<script type="application/ld+json">'+JSON.stringify({'@type':'Event',name:'Investor day',startDate:current[2]})+'</script>');
    }
    throw Error('Unconfigured provider');
  });
  await refreshIssuerEvents([item],config,'fixture-key',signal());
  const stored = (await savedEvents([item])).OPAL;
  assert.equal(stored.ir,ir);
  assert.equal(searches,1);
  assert.equal(calendarSearches,1,'an investor day alone does not settle the next earnings date');
  assert.equal(issuerReads,1,'reuse the verified page for earnings parsing');
  assert.equal(directoryReads,1);
  assert.deepEqual(stored.entries.filter(e=>e.kind==='reported').map(e=>e.url),[ir+'q3.pdf']);
  cache.set(prefix+item.symbol,JSON.stringify({...stored,checked:0}));
  await refreshIssuerEvents([item],config,'fixture-key',signal());
  assert.equal((await savedEvents([item])).OPAL.ir,ir);
  assert.equal(searches,1);
  assert.equal(directoryReads,1);
  clock=Date.parse('2027-03-01T18:00:00Z');
  await refreshIssuerEvents([item],config,'fixture-key',signal());
  const nextQuarter=(await savedEvents([item])).OPAL;
  assert.deepEqual(nextQuarter.entries.filter(e=>e.kind==='reported').map(e=>e.url),[ir+'q4.pdf']);
  assert.equal(searches,1);
});

test('issuer navigation and issuer-owned search results can verify a blocked IR site; namesakes and third-party hosts cannot claim it', async () => {
  const home='https://www.opalrobotics.example/';
  const foreign='https://hosted-ir.example/opal/';
  const rootLink=async()=>({html:'<a href="'+foreign+'">Investor Relations</a>'});
  assert.equal(await discoverIrPage(item,home,undefined,rootLink,signal()),foreign);
  const search=async()=>[{symbol:'WRONG',url:ir},{symbol:'OPAL',url:'https://opalrobotics.example.fraud.example/investors'},
    {symbol:'OPAL',url:ir}];
  const blocked=async()=>{throw Error('Issuer returned HTTP 403.');};
  assert.equal(await discoverIrPage(item,home,search,blocked,signal()),ir);
  assert.equal(await discoverIrPage(item,home,search,async()=>{throw Error('Issuer returned HTTP 404.');},signal()),undefined);
  assert.equal(irFromFiling('Reports are on our investor relations website at investors.opalrobotics.example.'),ir);
  assert.equal(irFromFiling('Read coverage at investors.other.example.'),undefined);
  assert.equal(await discoverIrPage(item,undefined,search,blocked,signal()),undefined);
  assert.equal(await discoverIrPage(item,undefined,search,async url=>({html:url===ir?
    '<title>Opal Robotics Investor Relations</title>NASDAQ: OPALL':'<title>Opal Robotics Investor Relations</title>NASDAQ: OPAL'}),signal()),undefined);
});

function submissions(cik,symbol) {
  const ids=Array.from({length:4},(_,i)=>cik.padStart(10,'0')+'-26-00000'+(4-i));
  return { cik, tickers:[symbol], filings:{recent:{
    form:['8-K','10-Q','8-K','10-Q'],items:['5.02','','2.02,9.01',''],
    filingDate:['2026-11-30','2026-11-05','2026-11-05','2026-08-05'],
    acceptanceDateTime:['2026-11-30T21:00:00Z','2026-11-05T22:00:00Z','2026-11-05T21:00:00Z','2026-08-05T21:00:00Z'],
    accessionNumber:ids,primaryDocument:['board.htm','quarterly.htm','release.htm','prior.htm'],
  }}};
}

const nio=stock('NIO','NIO Inc.','NYSE');
const nioArchive='https://ir.nio.com/news-events/news-releases';
const nioNotice='https://ir.nio.com/news-releases/news-release-details/nio-inc-report-unaudited-third-quarter-2026-financial-results/';
const nioTitle='NIO Inc. to Report Unaudited Third Quarter 2026 Financial Results';
const nioPage='<title>News Release</title><meta property="og:title" content="'+nioTitle+'"><h1>News Release</h1>'+
  '<article>SHANGHAI, Nov. 17, 2026. NIO Inc. will report its unaudited financial results for the quarter ended September 30, 2026 on Tuesday, December 1, 2026 before the U.S. markets open.</article>';
function nioSubmissions() {
  const cik=issuerFor(nio).cik, filing=submissions(cik,nio.symbol);
  filing.filings.recent.form=['20-F'];
  return Response.json(filing);
}
test('the brief discovers NIO’s undated advance headline via issuer navigation, independently of its annual filing', async t => {
  cache.clear();
  let now=Date.parse('2026-11-30T23:00Z');
  t.mock.method(Date,'now',()=>now);
  const urls=[];
  t.mock.method(globalThis,'fetch',async url=>{
    urls.push(url);
    if(url.includes('/submissions/')) return nioSubmissions();
    if(url===issuerFor(nio).ir) return page('<nav><a href="'+nioArchive+'">News Releases</a></nav>');
    if(url===nioArchive) return page('<article><time datetime="2026-11-17">November 17, 2026</time><a href="'+nioNotice+'">'+nioTitle+'</a></article>');
    if(url===nioNotice) return page(nioPage);
    throw Error('Unexpected request '+url);
  });
  const settings={...config,secContact:'test@example.org'};
  await refreshIssuerEvents([nio],settings,'',signal());
  const record=(await savedEvents([nio])).NIO;
  assert.ok(urls.includes(nioNotice));
  assert.deepEqual(record.entries.filter(e=>e.kind==='upcoming').map(e=>[e.day,e.url]),[['2026-12-01',nioNotice]]);
  assert.deepEqual(record.entries.filter(e=>e.kind==='reported').map(e=>e.title),['Annual report · Form 20-F']);
  assert.equal(record.calendarChecked,true);
  now=Date.parse('2026-12-04T12:00Z');
  await refreshIssuerEvents([nio],settings,'',signal());
  assert.deepEqual((await savedEvents([nio])).NIO.entries.map(e=>e.kind),['reported']);
});

test('a blocked issuer calendar and an existing 20-F still trigger advance notice search, verified against the original document', async t => {
  cache.clear();
  t.mock.method(Date,'now',()=>Date.parse('2026-11-30T23:00Z'));
  const ir=issuerFor(nio).ir, blocked='https://ir.nio.com/press', tentative='https://ir.nio.com/tentative';
  const offsite='https://example.org/nio-estimate', urls=[];
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    urls.push(url);
    if(url.includes('/submissions/')) return nioSubmissions();
    if(url===ir || url===blocked) return page('Forbidden',403);
    if(url===config.base+'/responses') {
      assert.match(JSON.parse(init.body).input,/confirming the next earnings/);
      return Response.json({status:'completed',output:[{type:'web_search_call',status:'completed',
        action:{type:'search',sources:[offsite,blocked,tentative,nioNotice].map(url=>({url}))}}]});
    }
    if(url===tentative) return page(nioPage.replace('will report','will report on a tentative date'));
    if(url===nioNotice) return page(nioPage);
    throw Error('Unexpected request '+url);
  });
  const settings={...config,secContact:'test@example.org'};
  await refreshIssuerEvents([nio],settings,'key',signal());
  const record=(await savedEvents([nio])).NIO;
  assert.equal(urls.includes(offsite),false);
  assert.deepEqual(record.entries.filter(e=>e.kind==='upcoming').map(e=>[e.day,e.url]),[['2026-12-01',nioNotice]]);
  assert.deepEqual(record.entries.filter(e=>e.kind==='reported').map(e=>e.title),['Annual report · Form 20-F']);
  const requestCount=urls.length;
  await refreshIssuerEvents([nio],settings,'key',signal());
  assert.equal(urls.length,requestCount);
});
test('AMZN and CRWV use one latest qualifying SEC report for HTTP blocks and challenge pages, then keep it offline', async t => {
  cache.clear();
  t.mock.method(Date,'now',() => instant);
  const items = [stock('AMZN','Amazon.com, Inc.'),stock('CRWV','CoreWeave, Inc.')];
  const settings = {...config,secContact:'test@example.org'};
  const old = {kind:'reported',day:'2026-11-05',title:'Third quarter results',source:'Issuer release',url:'https://example.org/release'};
  for (const i of items) cache.set(prefix+i.symbol,JSON.stringify({scope:eventScope(i),checked:0,ir:issuerFor(i).ir,entries:[old]}));
  let offline = false;
  t.mock.method(globalThis,'fetch',async (url,init) => {
    if (offline) throw Error('offline');
    for (const i of items) {
      const {ir,cik}=issuerFor(i);
      if (url === ir) return i.symbol==='AMZN'?page('Forbidden',403):page('<title>Just a moment</title>Verify you are human');
      if (url.includes('/submissions/CIK'+cik.padStart(10,'0'))) {
        assert.match(init.headers['User-Agent'],/test@example.org/);
        return Response.json(submissions(cik,i.symbol));
      }
    }
    throw Error('Unexpected request');
  });
  await refreshIssuerEvents(items,settings,'',signal());
  const records=await savedEvents(items);
  for (const i of items) {
    const record=records[i.symbol];
    assert.equal(record.irUnavailable,true);
    assert.equal(record.entries.length,1);
    assert.equal(record.entries[0].source,'SEC filing');
    assert.match(record.entries[0].url,/\/quarterly\.htm$/);
    assert.ok(record.entries[0].url.includes('/data/'+issuerFor(i).cik+'/'));
    cache.set(prefix+i.symbol,JSON.stringify({...record,checked:0}));
  }
  offline=true;
  await refreshIssuerEvents(items,settings,'',signal());
  for (const i of items) assert.deepEqual((await savedEvents(items))[i.symbol].entries,records[i.symbol].entries);
});

test('a foreign listing can use its exact issuer name for SEC lookup, even when Qwen cannot verify an IR link', async t => {
  cache.clear();
  let clock=instant;
  t.mock.method(Date,'now',() => clock);
  const eu = stock('OPR-DE','Opal Robotics AG','XETRA');
  const cik='1234567';
  let storedBeforeSearch=false;
  const stop=listenEvents((symbol,record)=>{if(symbol===eu.symbol && record.entries[0]?.source==='SEC filing') storedBeforeSearch=true;});
  t.after(stop);
  t.mock.method(globalThis,'fetch',async url=>{
    if(url.endsWith('/company_tickers.json')) return Response.json({0:{ticker:'ORADR',title:'Opal Robotics AG',cik_str:Number(cik)}});
    if(url.includes('/submissions/')) {
      const raw=submissions(cik,'ORADR');
      if(clock!==instant) {
        const recent=raw.filings.recent;
        for(const [field,value] of Object.entries({form:'20-F',items:'',filingDate:'2027-02-24',acceptanceDateTime:'2027-02-24T20:30:00Z',
          accessionNumber:'0001234567-27-000002',primaryDocument:'new-annual-report.htm'})) recent[field].unshift(value);
      }
      return Response.json({...raw,name:'Opal Robotics AG'});
    }
    if(url.includes('wikidata.org')) return Response.json({search:[]});
    if(url.endsWith('/responses')) { assert.ok(storedBeforeSearch); return page('Unavailable',503); }
    throw Error('Unavailable');
  });
  await refreshIssuerEvents([eu],{...config,secContact:'test@example.org'},'fixture-key',signal());
  const record=(await savedEvents([eu]))[eu.symbol];
  assert.equal(record.ir,undefined);
  assert.equal(record.entries.length,1);
  assert.equal(record.entries[0].source,'SEC filing');
  clock=Date.parse('2027-03-01T18:00:00Z');
  await refreshIssuerEvents([eu],{...config,secContact:'test@example.org'},'fixture-key',signal());
  const updated=(await savedEvents([eu]))[eu.symbol];
  assert.deepEqual(updated.entries.map(e=>e.title),['Annual report · Form 20-F']);
  assert.match(updated.entries[0].url,/new-annual-report\.htm$/);
});

test('an earnings 8-K uses its SEC exhibit as the single source, including when both providers later go offline', async t => {
  cache.clear();
  t.mock.method(Date,'now',()=>instant);
  const issuer=stock('AMZN','Amazon.com, Inc.');
  const {ir,cik}=issuerFor(issuer);
  const upcoming={kind:'upcoming',day:'2026-12-12',title:'Investor day',source:'Investor relations',url:ir};
  const settings={...config,secContact:'test@example.org'};
  let offline=false;
  t.mock.method(globalThis,'fetch',async url=>{
    if(offline) throw Error('offline');
    if(url.includes('/submissions/')) {
      const raw=submissions(cik,'AMZN');
      raw.filings.recent.acceptanceDateTime[2]='2026-11-05T23:00:00Z';
      return Response.json(raw);
    }
    if(url.endsWith('-index.htm')) return page('<tr><td>EX-99.1</td><td><a href="results.htm">Earnings release</a></td></tr>');
    if(url===ir) return page('Access denied',403);
    throw Error('Unavailable');
  });
  await refreshIssuerEvents([issuer],settings,'',signal());
  const { AMZN: found }=await savedEvents([issuer]);
  assert.equal(found.entries.length,1);
  assert.equal(found.entries[0].source,'SEC earnings exhibit');
  assert.ok(found.entries[0].url.endsWith('/results.htm'));
  offline=true;
  const issuerReport={...found.entries[0],source:'Issuer release',url:ir+'previous',title:'Quarterly results'};
  cache.set(prefix+'AMZN',JSON.stringify({...found,entries:[upcoming,issuerReport],checked:0}));
  await refreshIssuerEvents([issuer],settings,'',signal());
  const { AMZN: cached }=await savedEvents([issuer]);
  assert.deepEqual(cached.entries.filter(e=>e.kind==='reported'),found.entries);
  assert.deepEqual(cached.entries.filter(e=>e.kind==='upcoming'),[upcoming]);
});

test('a multi-issuer refresh reads the SEC directory once per run and retries expired data on the next run', async t => {
  cache.clear();
  let clock = Date.parse('2027-06-01T18:00:00Z'), reads = 0, requests = 0;
  t.mock.method(Date, 'now', () => clock);
  const settings = { ...config, secContact: 'test@example.org' };
  const dirKey = prefix + 'sec-issuer-directory';
  const items = Array.from({ length: 12 }, (_, i) => ({ ...stock('FIX' + i, 'Fixture ' + i + ' Inc'), irUrl: ir }));
  const companies = Object.fromEntries(Array.from({ length: 10000 }, (_, i) => ['Directory company ' + i, String(i)]));
  cache.set(dirKey, JSON.stringify({ at: clock, map: { symbols: {}, companies } }));
  t.mock.method(globalThis.issuerFixtureStore, 'getItem', async k => {
    if (k === dirKey) reads++;
    return cache.get(k) ?? null;
  });
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.endsWith('/company_tickers.json')) {
      requests++;
      if (requests === 1) throw Error('offline');
      return Response.json({ 0: { ticker: 'FIX0', cik_str: 1234567, title: items[0].name } });
    }
    if (url.includes('/submissions/')) return Response.json(submissions('1234567', 'FIX0'));
    return page('<html><title>Investor relations</title><p>Company announcements</p></html>');
  });
  await refreshIssuerEvents(items, settings, '', signal());
  assert.equal(reads, 1);
  assert.equal(requests, 0);
  clock += 15 * 86400000;
  await refreshIssuerEvents(items, settings, '', signal());
  assert.equal(reads, 2);
  assert.equal(requests, 1);
  clock += 86400000;
  await refreshIssuerEvents(items, settings, '', signal());
  assert.equal(reads, 3);
  assert.equal(requests, 2);
  assert.equal(JSON.parse(cache.get(dirKey)).map.symbols.FIX0, '1234567');
});
