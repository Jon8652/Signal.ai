import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { defaultSettings, restoreSettings } from '../lib/domain.ts';
import { parseBackup, serializeBackup } from '../lib/backup.ts';
import { answerQuestion } from '../lib/assistant.ts';
import { searchRoute, SearchUnavailable } from '../lib/responsesSearch.ts';

const mock = body => ({ url: 'data:text/javascript,' + encodeURIComponent(body), shortCircuit: true });
const hooks = registerHooks({ resolve(name, ctx, next) {
  if (name === 'expo/fetch') return mock('export const fetch = (...args) => globalThis.fetch(...args)');
  if (name === 'react-native') return mock('export const Platform = {OS:"android"}');
  if (ctx.parentURL?.includes('/lib/') && name.startsWith('.') && !name.endsWith('.ts')) return next(name + '.ts',ctx);
  return next(name,ctx);
}});
const { complete, streamChat, searchProvider } = await import('../lib/aiClient.ts');
const { getBrief, getChatNews } = await import('../lib/news.ts');
hooks.deregister();

const key = 'test-bearer';
const config = {...defaultSettings, base: 'https://gateway.example/api/v1', model:'sample-model'};
const chat = (content, annotations) => Response.json({choices:[{finish_reason:'stop', message:{content,annotations}}]});
const output = (text, annotations) => ({type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text,annotations}]});
const events = (...rows) => new Response(rows.map(row=>'data: '+ JSON.stringify(row)+'\r\n\r\n').join(''),
  {headers:{'Content-Type':'text/event-stream'}});
const source = 'https://www.cnbc.com/quotes/NVDA';
const links = [{url:source, symbol:'NVDA'}];

test('custom Chat Completions accepts a versioned path and bearer token without vendor extensions, with a non-stream fallback', async t => {
  for (const base of ['https://gateway.example/v1/chat/completions/','https://campus.example/api/v1/']) {
    const cfg = {...config,base};
    assert.equal(searchRoute(cfg),'off');
    const calls = [], deltas = [];
    const fake = t.mock.method(globalThis,'fetch',async (url,init) => {
      assert.equal(url,base.replace(/\/(chat\/completions\/)?$/,'')+'/chat/completions');
      assert.equal(init.headers.Authorization,'Bearer '+key);
      const request = JSON.parse(init.body);
      assert.deepEqual(Object.keys(request).sort(),request.stream ? ['messages','model','stream'] : ['messages','model']);
      calls.push(request);
      if (request.stream) return new Response('unsupported',{status:422});
      return chat(request.messages[1].content==='route' ? '{"mode":"learn"}' : 'An answer.');
    });
    assert.deepEqual(await complete(cfg,key,'route'),{mode:'learn'});
    assert.equal(await streamChat(cfg,key,'answer',text=>deltas.push(text)),'An answer.');
    assert.deepEqual(deltas,['An answer.']);
    await assert.rejects(complete(cfg,key,'search','urls'),SearchUnavailable);
    assert.equal(calls.length,3);
    fake.mock.restore();
  }
});

test('a gateway that ignores streaming and omits JSON headers yields a single reply', async t => {
  const emitted=[];
  t.mock.method(globalThis,'fetch',async () => new Response(JSON.stringify({choices:[{message:{content:'Hello'}}]},null,2)));
  assert.equal(await streamChat(config,key,'ask',delta=>emitted.push(delta)),'Hello');
  assert.deepEqual(emitted,['Hello']);
});

test('Responses handles JSON tasks, ordinary streaming deltas and failures without enabling tools for chat', async t => {
  const cfg={...config,chatApi:'responses',searchApi:'off'};
  const emitted=[];
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    assert.equal(url,config.base+'/responses');
    const req=JSON.parse(init.body);
    assert.equal(req.tools,undefined);
    assert.equal(req.messages,undefined);
    if (!req.stream) return Response.json({status:'completed',output:[{type:'reasoning'},output('{"ok":true}')]});
    if (req.input==='stop') return events({type:'response.incomplete'});
    return events({type:'response.created'},{type:'response.output_text.delta',delta:'Hello '},
      {type:'response.output_text.delta',delta:'🌍'},{type:'response.completed',response:{status:'completed',output:[output('Hello 🌍')]}});
  });
  assert.deepEqual(await complete(cfg,key,'route'),{ok:true});
  assert.equal(await streamChat(cfg,key,'ask',delta=>emitted.push(delta)),'Hello 🌍');
  assert.equal(emitted.join(''),'Hello 🌍');
  await assert.rejects(streamChat(cfg,key,'stop',()=>{}),/interrupted/);
});

test('OpenAI search keeps only cited links, uses the separate search model and never changes the chat API', async t=>{
  const cfg={...config,base:'https://api.openai.com/v1',searchModel:'search-model'};
  assert.equal(searchRoute(cfg),'responses');
  const answer=JSON.stringify({links:[...links,{url:'https://fake.example/',symbol:'FAKE'}]});
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    const request=JSON.parse(init.body);
    if (request.model===cfg.model) {
      assert.equal(url,cfg.base+'/chat/completions');
      assert.equal(request.web_search_options,undefined);
      return chat('Ordinary response');
    }
    assert.equal(request.model,cfg.searchModel);
    assert.equal(request.enable_search,undefined);
    if(url.endsWith('/responses')) {
      assert.deepEqual(request.include,['web_search_call.action.sources']);
      return Response.json({status:'completed',output:[{type:'web_search_call',status:'completed',action:{type:'search'}},
        output(answer,[{type:'url_citation',url:source}])]});
    }
    assert.deepEqual(request.web_search_options,{});
    return chat(answer+'\n\n[Source]('+source+')',[{type:'url_citation',url_citation:{url:source}}]);
  });
  assert.deepEqual(await complete(cfg,key,'search','links'),{links});
  assert.deepEqual(await complete({...cfg,searchApi:'chat'},key,'search','links'),{links});
  assert.equal(await streamChat(cfg,key,'what?',()=>{}),'Ordinary response');
});

test('an unsupported tool finishes a feed-only brief and a stock answer can use the saved story even when the new lookup is empty', async t=>{
  const cfg={...config,searchApi:'responses'};
  const stock={symbol:'NVDA',name:'Nvidia',currency:'USD',exchange:'NASDAQ',watched:true};
  const story={title:'Nvidia unveils new chips',symbol:'NVDA',url:'https://www.bbc.com/news/articles/teststory',
    published:Date.now()-3600000,publisher:'BBC',summary:'Chip demand is growing.'};
  let attempts=0;
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    if (url===cfg.base+'/responses') {
      attempts++;
      return new Response('unsupported search',{status:400});
    }
    if (url===cfg.base+'/chat/completions') {
      assert.match(JSON.parse(init.body).messages[1].content,/Nvidia unveils new chips/);
      return chat('[[2]] Nvidia unveiled new chips.');
    }
    return new Response('<rss><channel><title>Business</title></channel></rss>');
  });
  const brief=await getBrief([stock],cfg,key,undefined,undefined,new AbortController().signal,false,{requestedAt:Date.now(),scope:'test'});
  assert.equal(brief.partial,undefined);
  assert.equal(brief.pendingSearch,undefined);
  assert.equal(attempts,1);
  await assert.rejects(complete(cfg,key,'search','urls'),SearchUnavailable);
  assert.equal(attempts,1);
  const result=await answerQuestion({stock,question:'Analyze NVDA'},[],[stock],
    {newsMode:'normal',stories:[story],checked:Date.now()-3600000},
    {newsMode:'normal',quotes:async()=>({}),news:async()=>brief,
      stream:(prompt,emit)=>streamChat(cfg,key,prompt,emit)});
  assert.ok(result.sources.some(row=>row.url===story.url));
  assert.match(result.answer,/Nvidia unveiled new chips/);
  await assert.rejects(searchProvider(cfg,key,'test','urls',undefined,true),SearchUnavailable);
  assert.equal(attempts,2);
});

test('chat searches with either API, reads the cited pages, and rejects wrong dates and unrelated issuers', async t => {
  const now=Date.parse('2026-12-14T21:15:00Z');
  t.mock.method(Date,'now',()=>now);
  const session={day:'2026-12-14',closeAt:now-900000,previous:'2026-12-11'};
  const bbc='https://www.bbc.com/news/articles/';
  const pages=new Map([
    ['wrap','Wall Street closes higher on strong jobs data'],
    ['old','Wall Street drops on inflation fears'],
    ['chips','Nvidia earnings rise with data center demand'],
    ['other','Oil prices slip ahead of talks'],
  ]);
  const requests=[];
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    if (url.startsWith(config.base)) {
      const body=JSON.parse(init.body);
      requests.push(body);
      const urls=[...pages.keys()].map(slug=>bbc+slug);
      if (url.endsWith('/responses')) return Response.json({status:'completed',output:[
        {type:'web_search_call',status:'completed',action:{type:'search',sources:urls.map(url=>({url}))}},
        output('{"urls":[]}'),
      ]});
      return chat('{"urls":[]}',urls.map(url=>({type:'url_citation',url_citation:{url}})));
    }
    if (url.startsWith(bbc)) {
      const slug=url.slice(bbc.length),title=pages.get(slug);
      const time=new Date(now-(slug==='old'?86400000:60000)).toISOString();
      return {ok:true,url,headers:new Headers({'content-type':'text/html'}),text:async()=>
        '<html lang="en"><meta property="og:title" content="'+title+'"><meta property="article:published_time" content="'+time+
        '"><article><p>'+(title+' as traders assessed company results and the economy. ').repeat(5)+'</p></article></html>'};
    }
    return new Response('<rss><channel><title>Empty</title></channel></rss>');
  });
  const phases=[];
  const run=(query,searchApi)=>getChatNews(query,{...config,searchApi,searchModel:'with-citations'},key,new AbortController().signal,s=>phases.push(s));
  const recap=await run({kind:'close',listings:[],session,movers:['AVGO']},'responses');
  assert.deepEqual(recap.stories.map(s=>s.url),[bbc+'wrap']);
  assert.match(requests[0].input,/2026-12-14.*AVGO/);
  const listing={symbol:'NVDA',name:'Nvidia',exchange:'NASDAQ',currency:'USD',position:{shares:'888.88',average:'987.01'}};
  const company=await run({kind:'company',listings:[listing],topic:'earnings'},'chat');
  assert.deepEqual(company.stories.map(s=>s.url),[bbc+'chips']);
  assert.equal(company.stories[0].symbol,'NVDA');
  assert.equal(requests.length,2);
  assert.deepEqual(requests[1].web_search_options,{});
  assert.match(requests[1].messages[1].content,/NVDA.*earnings/);
  assert.doesNotMatch(JSON.stringify(requests),/888\.88|987\.01/);
  assert.match(phases.join(' '),/Searching the web.*Checking article dates/);
});

test('provider outage or search off keeps feed reporting available without duplicate tool requests', async t => {
  let attempts=0;
  const story='https://www.bbc.com/news/articles/marketmorning', title='Wall Street stocks climb on trade news';
  const at=new Date(Date.now()-60000);
  t.mock.method(globalThis,'fetch',async url=>{
    if(url.startsWith(config.base)) { attempts++; return new Response('busy',{status:503}); }
    if(url===story) return {ok:true,url,headers:new Headers({'content-type':'text/html'}),text:async()=>
      '<meta property="og:title" content="'+title+'"><meta property="article:published_time" content="'+
      at.toISOString()+'"><article><p>'+'Stocks gained after companies reported rising earnings. '.repeat(5)+'</p></article>'};
    const item=url==='https://feeds.bbci.co.uk/news/business/rss.xml'
      ? '<item><title>'+title+'</title><link>'+story+'</link><pubDate>'+at.toUTCString()+'</pubDate></item>' : '';
    return new Response('<rss><channel>'+item+'</channel></rss>');
  });
  for (const searchApi of ['off','responses']) {
    const messages=[];
    const result=await getChatNews({kind:'market',listings:[]},{...config,searchApi,searchModel:'web-only'},key,
      new AbortController().signal,s=>messages.push(s));
    assert.equal(result.stories[0].url,story);
    assert.equal(attempts,searchApi==='off'?0:1);
    assert.ok(messages.some(s=>s.includes('publisher feeds')));
  }
});

test('old settings and backups keep DashScope defaults, independent API selections round-trip without keys', () => {
  const restored=restoreSettings({model:'qwen4-max'});
  assert.equal(restored.chatApi,'chat');
  assert.equal(searchRoute(restored),'responses');
  assert.equal(searchRoute({...defaultSettings,model:'qwen-plus'}),'dashscope');
  const settings={...config,chatApi:'responses',searchApi:'chat',searchModel:'another-model'};
  const serialized=serializeBackup({items:[],portfolioPage:'value',settings:{...settings,apiKey:key}});
  assert.ok(!serialized.includes(key));
  assert.deepEqual(parseBackup(serialized).settings,settings);
  const old=JSON.parse(serialized);
  for (const k of ['chatApi','searchApi','searchModel']) delete old.settings[k];
  assert.deepEqual(parseBackup(JSON.stringify(old)).settings,config);
});
