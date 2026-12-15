import assert from 'node:assert/strict';
import { chatCoverage, savedChatStories } from '../lib/chatCoverage.ts';
import test from 'node:test';
import { closeNews, indexMove, recapNotification, screenMove, trackedMoves } from '../lib/closeRecap.ts';

const session = { day: '2026-11-27', previous: '2026-11-25', closeAt: Date.parse('2026-11-27T18:00:00Z') };
const day = session.closeAt, prior = Date.parse('2026-11-25T20:00:00Z');
const chart = { meta: { instrumentType: 'INDEX', symbol: '^GSPC', currency: 'USD', dataGranularity: '1d', regularMarketTime: day / 1000 },
  timestamp: [prior, day].map((at) => at / 1000), indicators: { quote: [{ close: [5000, 5250] }] } };
const position = { symbol: 'RKLB', name: 'Rocket Lab', currency: 'USD', exchange: 'NASDAQ', watched: false };
const q = { symbol: 'RKLB', currency: 'USD', exchange: 'NASDAQ', price: 94, previous: 100, at: day, daily: false,
  source: 'CNBC', url: 'https://www.cnbc.com/quotes/RKLB' };
const mover = { symbol: 'NVDA', quoteType: 'EQUITY', exchange: 'NMS', currency: 'USD', regularMarketChangePercent: 8,
  regularMarketTime: day / 1000 };

test('close summary verifies the exact index, trading dates and end-of-session data', () => {
  assert.ok(Math.abs(indexMove('^GSPC', chart, session).pct - 5) < 1e-8);
  assert.equal(indexMove('^DJI', chart, session), undefined);
  assert.equal(indexMove('^GSPC', chart, { ...session, previous: '2026-11-26' }), undefined);
  assert.equal(indexMove('^GSPC', { ...chart, meta: { ...chart.meta, regularMarketTime: day / 1000 - 300 } }, session), undefined);
  assert.equal(indexMove('^GSPC', { ...chart, meta: { ...chart.meta, instrumentType: 'EQUITY' } }, session), undefined);
});
test('session movers exclude after-hours, stale days and wrong listings', () => {
  assert.equal(trackedMoves([position], { RKLB: { ...q, exchange: 'OTC' } }, session).length, 0);
  assert.equal(trackedMoves([position], { RKLB: { ...q, at: day + 3600000 } }, session).length, 0);
  assert.equal(trackedMoves([position], { RKLB: { ...q, at: prior } }, session).length, 0);
  assert.equal(trackedMoves([position], { RKLB: q }, session)[0].symbol, 'RKLB');
  assert.equal(screenMove([{ ...mover, exchange: 'HK' }, { ...mover, regularMarketTime: prior / 1000 }, mover], true, session).symbol, 'NVDA');
  assert.equal(screenMove([mover], false, session), undefined);
});
test('notification has a short verified update and respects privacy', () => {
  const recap = { indexes: [indexMove('^GSPC', chart, session)], tracked: trackedMoves([position], { RKLB: q }, session),
    movers: [screenMove([mover], true, session)] };
  assert.equal(recapNotification(recap, false), 'S&P 500 +5.00% · RKLB -6.00% on your list');
  assert.equal(recapNotification(recap, true), 'S&P 500 +5.00% · NVDA +8.00%');
});
test('stale US intraday moves stay out of a closing recap while official closes and earlier EU sessions are retained', () => {
  const morning = day - 3 * 3600000;
  assert.deepEqual(trackedMoves([position], { RKLB: { ...q, at: morning } }, session), []);
  assert.equal(screenMove([{ ...mover, regularMarketTime: morning / 1000 }], true, session), undefined);
  assert.equal(trackedMoves([position], { RKLB: { ...q, at: Date.parse(session.day + 'T00:00Z'), daily: true } }, session).length, 1);
  const european = { ...position, symbol: 'SAP-DE', exchange: 'XETRA', currency: 'EUR' };
  assert.equal(trackedMoves([european], { 'SAP-DE': { ...q, symbol: 'SAP-DE', exchange: 'XETRA', currency: 'EUR', at: day - 5400000 } }, session).length, 1);
});
test('close coverage includes relevant session-specific material only and deduplicates articles', () => {
  const article = { symbol: 'Market', published: day, publisher:'Reuters', title: 'Wall Street wraps up a shortened session', url: 'https://www.reuters.com/us-close' };
  const tracked = { ...article, symbol: 'RKLB', title: 'Rocket Lab updates its launch plan', url: 'https://www.reuters.com/space' };
  const topic = { ...article, title: 'Lithium contract prices rebound', url: 'https://www.reuters.com/metals' };
  const other = { ...article, title:'Asian movie awards announced', url: 'https://www.reuters.com/culture' };
  const selected = closeNews([article, { ...article,url: article.url + '?utm_source=news' }, tracked, topic, other,
    { ...topic, published: prior, title:'Earlier story' }], [position], 'lithium, EVs', session);
  assert.deepEqual(selected.map((s) => s.url).sort(), [article.url, tracked.url, topic.url].sort());
});

test('close checks exclude duplicates, stale stories, other filters and morning-only coverage', () => {
  const query={kind:'close',listings:[position],session};
  const article={symbol:'Market',published:session.closeAt-4*3600000,publisher:'Reuters',title:'Wall Street opens higher',
    url:'https://www.reuters.com/us-open'};
  const tracked={...article,symbol:'RKLB',title:'Rocket Lab updates its launch plan',url:article.url+'/space'};
  const wrap={...article,published:session.closeAt,title:'US stocks rally into the close',url:article.url+'/close'};
  const snapshot={history:[{newsMode:'normal',stories:[article,tracked]},{newsMode:'flexible',stories:[wrap]}]};
  const saved=savedChatStories(snapshot,'normal');
  assert.deepEqual(saved,[article,tracked]);
  for (const invalid of [{...wrap,published:article.published},{...wrap,published:session.closeAt-86400000},
    {...wrap,url:article.url+'?utm_source=test'},{...wrap,title:article.title}]) {
    assert.ok(chatCoverage(query,[...saved,invalid],'normal').gap);
  }
  assert.equal(chatCoverage(query,[...saved,wrap],'normal').gap,undefined);
});
