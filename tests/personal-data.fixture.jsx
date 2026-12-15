// Real Home and storage lifecycle, including a replacement installation with no credentials.
import { createRoot } from 'react-dom/client';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import webSecureStore from 'expo-secure-store/build/ExpoSecureStore.web';
import { SystemThemeProvider } from '../components/ui';
import Home from '../app/index';
import { defaultSettings } from '../lib/domain';
import { eventScope, issuerFor } from '../lib/issuerEvents';
import { samplePortfolio } from './portfolio.fixture.mjs';

const prefix='@signal/personal-v1/';
const now=Date.parse('2026-12-01T16:00:00Z');
Date.now=()=>now;
const {items,quotes}=samplePortfolio();
const empty=location.search.includes('empty');
const issuerLookup=location.search.includes('issuer-lookup');
if (!empty) {
  items.push({symbol:'XIACY',name:'Xiaomi Corporation',currency:'USD',exchange:'OTCPK',watched:true});
  if (location.search.includes('session')) {
    for (const q of Object.values(quotes)) Object.assign(q,{at:now-10*60000,checked:now,previous:q.price-1});
    localStorage.setItem(prefix+'snapshot',JSON.stringify({quotes,history:[]}));
    for (const [symbol,name] of Object.entries({CRWV:'CoreWeave',AMZN:'Amazon',NBIS:'Nebius',BABA:'Alibaba',DEMO:'Example issuer'})) {
      const item={symbol,name,currency:'USD',exchange:'NASDAQ',watched:true};
      items.push(item);
      const ir=issuerFor(item).ir || 'https://demo.example.org/investors';
      const filing={kind:'reported',title:'Quarterly report · Form 10-Q',day:'2026-11-10',url:'https://www.sec.gov/Archives/10q.htm',source:'SEC filing'};
      const entries=symbol==='CRWV'?[filing,{...filing,title:'Earnings release · Form 8-K',url:'https://www.sec.gov/Archives/8k.htm'},
        {...filing,title:'CoreWeave quarterly results',url:ir+'release',source:'Issuer release'}]:[];
      localStorage.setItem(prefix+'events/1/'+symbol,JSON.stringify({ir,scope:eventScope(item),checked:now,entries,secEnabled:false,aiEnabled:true,discoveryVersion:1}));
    }
  }
  const listings=issuerLookup ? ['OPAL','AMZN','CRWV'].map((symbol,i)=>({
    symbol,name:['Opal Robotics Inc.','Amazon.com, Inc.','CoreWeave, Inc.'][i],watched:true,currency:'USD',exchange:'NASDAQ'
  })) : items;
  localStorage.setItem(prefix+'instruments',JSON.stringify(listings));
  localStorage.setItem(prefix+'settings',JSON.stringify({...defaultSettings,base:'https://fixture.invalid/v1',searchApi:'responses',model:issuerLookup?'qwen4-max':'fixture-model',
    ...(issuerLookup && {secContact:'test@example.org'}),privateMode:true}));
}
webSecureStore.getValueWithKeyAsync=async name=> !empty && name.startsWith('signal.ai.')?'fixture-key':null;
window.fixtureFetch=globalThis.fetch=async(address,options)=>{
  const url=String(address);
  if (issuerLookup) {
    const ir='https://investors.opalrobotics.example/';
    if (url===ir) return new Response('<title>Opal Robotics Investor Relations</title><h1>Investors</h1>NASDAQ: OPAL');
    if (url.endsWith('/responses') && options.body.includes('official investor relations landing page')) {
      const links=[{symbol:'OPAL',url:ir}];
      return Response.json({status:'completed',output:[{type:'web_search_call',status:'completed',action:{type:'search',sources:links}},
        {type:'message',status:'completed',role:'assistant',content:[{type:'output_text',text:JSON.stringify({links})}]}]});
    }
    if (url.includes('/submissions/CIK')) {
      const cik=url.match(/CIK(\d+)/)[1];
      return Response.json({cik,filings:{recent:{form:['8-K','10-Q','10-Q'],items:['5.02','',''],
        filingDate:['2026-11-26','2026-11-03','2026-08-04'],accessionNumber:['0000000012-26-000003','0000000012-26-000002','0000000012-26-000001'],
        primaryDocument:['board.htm','current.htm','prior.htm']}}});
    }
    if(url.includes('aboutamazon.com')) return new Response('Forbidden',{status:403});
    if(url.includes('coreweave.com')) return new Response('<title>Verify you are human</title>');
  }
  if (url.includes('hkexnews.hk/search/titleSearch')) {
    const rows=url.includes('stockId=190371')?[{STOCK_CODE:'01810',TITLE:'Xiaomi quarterly results announcement',
      DATE_TIME:'24/11/2026 17:25',FILE_LINK:'/listedco/listconews/sehk/2026/1124/test.pdf'}]:[];
    return Response.json({result:JSON.stringify(rows)});
  }
  if (url.endsWith('/earnings-release')) return new Response('<h1>Meta quarterly results</h1><meta property="article:published_time" content="2026-11-30T21:00:00Z">'+
    '<article>Quarterly revenue was RMB 8.2 billion. '.repeat(8)+'</article>');
  if (url.startsWith('https://investor.atmeta.com/')) return new Response('<html><script type="application/ld+json">'+
    JSON.stringify({'@type':'Event',name:'Investor day',startDate:'2026-12-10T16:30:00-05:00'})+'</script><a href="/earnings-release">Meta quarterly results</a></html>');
  if (url.includes('/chat/completions')) {
    const isSummary=options.body.includes('correct period');
    const quote='Quarterly revenue was RMB 8.2 billion.';
    return Response.json({choices:[{message:{content:JSON.stringify(isSummary?{revenue:{text:quote,quote},margins:null,guidance:null}:{events:[]})}}]});
  }
  if (url.endsWith('test.pdf')) return new Response('Quarterly revenue was RMB 8.2 billion. '.repeat(6),{headers:{'Content-Type':'application/pdf'}});
  throw Error('No other fixture feeds');
};
createRoot(document.getElementById('root')).render(<SafeAreaProvider><SystemThemeProvider><Home/></SystemThemeProvider></SafeAreaProvider>);
