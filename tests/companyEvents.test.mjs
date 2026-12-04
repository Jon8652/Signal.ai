import test from 'node:test';
import assert from 'node:assert/strict';
import { eventDate, dateLabel } from '../lib/eventDates.ts';
import { alibabaRelease,calendarHtml,hkAnnouncements,secFilings,issuerFor,inWindow,latestEarnings,relevantEvents } from '../lib/issuerEvents.ts';
import { comparisonsFromEvidence, summaryFromEvidence } from '../lib/resultEvidence.ts';

const now=Date.parse('2026-12-01T12:00:00Z');
test('known issuers resolve without a model or SEC email and can still be overridden', () => {
  for (const [symbol, host] of Object.entries({ BABA: 'www.alibabagroup.com', NBIS: 'nebius.com',
    CRWV: 'investors.coreweave.com', AMZN: 'ir.aboutamazon.com' })) {
    assert.equal(new URL(issuerFor({symbol}).ir).hostname, host);
    assert.ok(issuerFor({symbol}).cik);
  }
  assert.equal(issuerFor({symbol:'BABA',irUrl:'https://example.org/ir'}).ir,'https://example.org/ir');
});

test('one latest earnings report survives between quarters, preferring the original on the same day', () => {
  const filing = {kind:'reported',day:'2026-09-02',title:'Quarterly report · Form 10-Q',source:'SEC filing',url:'https://example.org/10q'};
  const original = {...filing, title:'Third quarter financial results',url:'https://example.org/issuer',source:'Issuer release'};
  const entries = [filing, {...filing,source:'Original earnings release',url:'https://example.org/exhibit'}, original,
    {...filing,day:'2026-11-18',title:'Monthly production and sales volume'}, {...filing,kind:'upcoming',day:'2026-12-12'},
    {...filing,day:'2026-12-02',title:'Fourth quarter earnings'}, {...filing,day:'2026-11-27',title:'Earnings conference call'}];
  assert.equal(latestEarnings(entries, now), original);
  assert.equal(latestEarnings(entries.reverse(), now), original);
  const newer = {...filing, day:'2026-11-10'};
  assert.equal(latestEarnings([...entries, newer], now), newer);
});

test('Alibaba document metadata and the Nebius financial card identify a dated original PDF', () => {
  const url='https://www.alibabagroup.com/en-US/document-12345';
  const doc={documentId:'12345',documentTitle:'Alibaba Group Announces September Quarter 2026 Results',
    documentPublishTimeLocal:'November 19, 2026',documentContent:'<a href="https://data.alibabagroup.com/files/results.pdf">Results</a>'};
  const html='<script>window.__ICE_PAGE_PROPS__='+JSON.stringify({document:doc})+';</script>';
  assert.equal(alibabaRelease(html,url).day,'2026-11-19');
  assert.equal(alibabaRelease(html,url).url,'https://data.alibabagroup.com/files/results.pdf');
  assert.equal(alibabaRelease(html,url.replace('12345','12346')),undefined);
  const card='<div class="pc-attachment-card__wrap"><h2>Q3 2026</h2><div class="pc-attachment-card__date">November 12, 2026</div>'+
    '<ul><li><a href="https://assets.nebius.com/p.pdf">Presentation</a></li><li><a href="https://assets.nebius.com/r.pdf?t=1">Earnings release</a></li></ul>';
  const result=latestEarnings(calendarHtml(card,issuerFor({symbol:'NBIS'}).ir,now),now);
  assert.equal(result.url,'https://assets.nebius.com/r.pdf?t=1');
  assert.equal(result.day,'2026-11-12');
});
test('confirmed dates use an instant only for explicit timezones, with daylight saving and date rollover',()=>{
  assert.equal(eventDate('Nov 24, 2026 7:30 PM HKT').at,Date.parse('2026-11-24T11:30:00Z'));
  assert.equal(eventDate('2026-12-02T00:15:00+08:00').at,Date.parse('2026-12-01T16:15:00Z'));
  assert.equal(eventDate('August 12, 2026 4:30 PM ET').at,Date.parse('2026-08-12T20:30:00Z'));
  assert.equal(eventDate('December 12, 2026 4:30 PM ET').at,Date.parse('2026-12-12T21:30:00Z'));
  assert.deepEqual(eventDate('12 December 2026'),{day:'2026-12-12'});
  assert.deepEqual(eventDate('2026年12月12日'),{day:'2026-12-12'});
  assert.equal(eventDate('2026-02-31'),undefined);
  assert.equal(eventDate('December 12, 2026 at 4:30 p.m. Eastern Time').at,Date.parse('2026-12-12T21:30:00Z'));
  assert.match(dateLabel({day:'2026-12-12'}),/date only/);
  assert.ok(inWindow({kind:'reported',day:'2026-12-02',at:now-3000},now));
});
test('issuer calendar drops estimated, past and cancelled dates, never promotes a past scheduled call into results',()=>{
  const html='<script type="application/ld+json">'+JSON.stringify({'@graph':[
    {'@type':'Event',name:'Q4 earnings call',startDate:'2026-12-10T16:30:00-05:00',url:'/call'},
    {'@type':'Event',name:'Investor day',startDate:'2026-12-09',eventStatus:'https://schema.org/EventCancelled'},
    {'@type':'Event',name:'Q3 earnings call',startDate:'2026-11-01'},
    {'@type':'Event',name:'Estimated results',startDate:'2026-12-19'}]})+'</script>'+
    '<tr><td>Dec 15, 2026</td><td><a href="/agm">Shareholder meeting</a></td></tr>';
  const events=calendarHtml(html,'https://issuer.test/calendar',now);
  assert.deepEqual(events.map(e=>[e.kind,e.title,e.url]),[['upcoming','Q4 earnings call','https://issuer.test/call'],
    ['upcoming','Shareholder meeting','https://issuer.test/agm']]);
  assert.equal(relevantEvents([...events,...events],now).length,2);
});
test('Hong Kong disclosures match the local stock code, official document and HK timestamp',()=>{
  assert.match(issuerFor({symbol:'XIACY'}).local,/1810/);
  assert.match(issuerFor({symbol:'BYDDY'}).local,/1211/);
  const release={STOCK_CODE:'01810<br/>81810',TITLE:'RESULTS ANNOUNCEMENT FOR THE THREE AND NINE MONTHS ENDED SEPTEMBER 30, 2026',
    DATE_TIME:'24/11/2026 17:25',FILE_LINK:'/listedco/listconews/sehk/2026/1124/2026112400538.pdf'};
  const rows=[release,{...release,STOCK_CODE:'01211'},{...release,TITLE:'Date of board meeting',FILE_LINK:'/listedco/listconews/sehk/2026/1110/notice.pdf'},
    {...release,FILE_LINK:'https://someone.example/result.pdf'},{...release,TITLE:'Next Day Disclosure Return'}];
  const {entries,notices}=hkAnnouncements(JSON.stringify({result:JSON.stringify(rows)}),'01810',now);
  assert.equal(entries.length,1); assert.equal(entries[0].at,Date.parse('2026-11-24T09:25Z'));
  assert.equal(notices.length,1); assert.ok(entries[0].url.startsWith('https://www1.hkexnews.hk/'));
});

test('Broadcom’s numeric earnings calendar preserves the Eastern call time without guessing other issuers’ dates', () => {
  const row='<tr><td>12/09/2026 5:00 PM EST</td><td><a href="/q4">Q4 2026 Broadcom Earnings Conference Call</a></td></tr>';
  const url=issuerFor({symbol:'AVGO'}).ir;
  const events=calendarHtml(row,url,now);
  assert.deepEqual(events.map(e=>[e.day,new Date(e.at).toISOString()]),[['2026-12-09','2026-12-09T22:00:00.000Z']]);
  assert.deepEqual(calendarHtml(row,url,events[0].at+1),[]);
  assert.deepEqual(calendarHtml(row,'https://europe.example/calendar',now),[]);
  const notice='<article><time datetime="2026-12-01">December 1, 2026</time><a href="/release">Issuer to report quarterly results</a></article>';
  assert.deepEqual(calendarHtml(notice,'https://issuer.example/news-events/news-releases',now),[]);
});
test('SEC submissions distinguish results and item 2.02 from unrelated or undated filings',()=>{
  const recent={form:['8-K','8-K','6-K','10-Q'],filingDate:Array(4).fill('2026-11-20'),items:['2.02,9.01','5.02','',''],
    primaryDocDescription:['','','Board change',''],acceptanceDateTime:Array(4).fill('2026-11-20T21:00:00.000Z'),
    accessionNumber:Array(4).fill('0001045810-26-000123'),primaryDocument:Array(4).fill('filing.htm')};
  const raw={cik:'0001045810',filings:{recent}};
  const releases=secFilings(raw,'1045810',now);
  assert.equal(releases.length,2); assert.match(releases[0].url,/0001045810-26-000123-index\.htm$/);
  assert.equal(releases[0].at,Date.parse('2026-11-20T21:00Z'));
  assert.throws(()=>secFilings(raw,'999',now),/mismatch/);
});
test('summaries require source text per metric and suppress unsupported figures',()=>{
  const quote='Quarterly revenue rose to RMB 8.2 billion.';
  const result=summaryFromEvidence({revenue:{text:'Quarterly revenue reached RMB 8.2 billion.',quote},
    margins:{text:'Margin reached 91%.',quote},guidance:null},quote,'https://issuer.test/filing');
  assert.equal(result.revenue,'Quarterly revenue reached RMB 8.2 billion.'); assert.equal(result.margins,undefined);
  assert.throws(()=>summaryFromEvidence({revenue:{text:'Wrong',quote:'An invented quotation.'},guidance:null,margins:null},quote,'x'));
});

test('earnings comparisons require the fiscal quarter, sourced figures and a matching time horizon', () => {
  const now='Three months ended September 28, 2025', past='Quarter ended June 29, 2025';
  const revenue='Revenue was $12 billion, up 20% year over year.', old='Revenue was $11 billion.';
  const docs=[{url:'https://issuer.test/current',text:now+'. '+revenue},{url:'https://issuer.test/prior',text:past+'. '+old}];
  const comparison={text:'Revenue rose from $11 billion to $12 billion.',evidence:[{quote:revenue,source:0},{quote:old,source:1}]};
  const raw={currentQuarter:{source:0,date:'September 28, 2025',quote:now},
    previousQuarter:{quarter:{source:1,date:'June 29, 2025',quote:past},revenue:comparison},
    yearAgo:{revenue:{text:'Revenue grew 20% year over year.',evidence:[{source:0,quote:revenue}]}}};
  const result=comparisonsFromEvidence(raw,docs);
  assert.deepEqual(result.previousQuarter.sources,docs.map(d=>d.url));
  assert.deepEqual(result.yearAgo.sources,[docs[0].url]);
  assert.equal(result.previousQuarter.revenue,comparison.text);
  assert.equal(comparisonsFromEvidence({...raw,yearAgo:raw.previousQuarter},docs).yearAgo,undefined);
  assert.equal(comparisonsFromEvidence({...raw,previousQuarter:{...raw.previousQuarter,revenue:{...comparison,text:'Revenue grew 90%.'}}},docs).previousQuarter,undefined);
  assert.deepEqual(comparisonsFromEvidence({...raw,currentQuarter:{source:0,date:'December 31, 2025',quote:'Fiscal year ended December 31, 2025'}},docs),{});
});
