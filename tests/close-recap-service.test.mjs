import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { defaultSettings } from '../lib/domain.ts';

test('notification and chat share the saved session, including after the next trading day', async () => {
  const day = '2026-11-27', closeAt = Date.parse(day + 'T18:00:00Z');
  let session = { day, previous: '2026-11-25', closeAt };
  let enabled = true, cached = null, requestCount = 0, posted;
  const settings = { ...defaultSettings, closeAlerts: true };
  const fixtures = {
    storage: { getItem: async () => cached, setItem: async (_key, value) => { cached = value; } },
    native: { lastCloseSession: () => session, showCloseNotification: (token, date, text) => { posted = { token, date, text }; return true; } },
    input: { loadInstruments: async () => [], loadSnapshot: async () => ({ history: [], quotes: {} }),
      loadSettings: async () => ({ ...settings, closeAlerts: enabled }) },
    request: async (url) => {
      requestCount++;
      if (url.includes('scrIds')) return '{}';
      const symbol = decodeURIComponent(new URL(url).pathname.split('/').pop());
      return JSON.stringify({ chart: { result: [{ meta: { symbol, currency: 'USD', instrumentType: 'INDEX',
        regularMarketTime: closeAt / 1000, dataGranularity: '1d' }, timestamp: [Date.parse('2026-11-25T14:30Z') / 1000, closeAt / 1000],
        indicators: { quote: [{ close: [100, 103] }] } }] } });
    },
  };
  globalThis.closeFixtures = fixtures;
  const code = (value) => ({ url: 'data:text/javascript,' + encodeURIComponent(value), shortCircuit: true });
  const hooks = registerHooks({ resolve(spec, ctx, next) {
    if (!ctx.parentURL?.endsWith('closeRecapService.ts')) return next(spec, ctx);
    if (spec.startsWith('@react-native-async-storage')) return code('export default globalThis.closeFixtures.storage');
    if (spec === './dailySchedule') return code('export const dailyRefreshModule=globalThis.closeFixtures.native');
    if (spec === './http') return code('export const request=globalThis.closeFixtures.request, checkActive=()=>{}, withDeadline=()=>({dispose(){}})');
    if (spec === './marketData') return code('export const fetchListings=async()=>[]');
    if (spec === './news') return code('export const getBrief=async()=>({stories:[]}), getChatNews=(...args)=>globalThis.closeFixtures.news(...args)');
    if (spec === './storage') return code('export const {loadInstruments,loadSettings,loadSnapshot}=globalThis.closeFixtures.input');
    if (spec === './aiClient') return code('export const streamChat=()=>{throw Error("no model")}');
    if (spec.startsWith('./')) return next(spec + '.ts', ctx);
    return next(spec, ctx);
  } });
  try {
    const { usCloseTurn, notifyUsClose } = await import('../lib/closeRecapService.ts');
    const signal = new AbortController().signal;
    assert.equal(await notifyUsClose(day, 'token', signal), true);
    assert.deepEqual(posted, { token: 'token', date: day, text: 'S&P 500 +3.00%, Nasdaq Composite +3.00%' });
    const firstCount = requestCount;
    session = { day: '2026-11-30', previous: day, closeAt: Date.parse('2026-11-30T21:00:00Z') };
    const turn = await usCloseTurn('Recap', day, [], settings, { history: [], quotes: {} }, '', signal, ()=>{});
    assert.equal(requestCount, firstCount);
    assert.match(turn.answer, /2026-11-27/);
    assert.match(turn.answer, /S&P 500 \+3.00%/);
    assert.equal(turn.sources.length, 3);
    // Reopen the archived notification while it is still the latest close.
    // Company headlines alone shouldn't suppress a search for market drivers.
    session = { day, previous: '2026-11-25', closeAt };
    const messages = [], queries = [];
    const story = { symbol:'Market', publisher:'Reuters', title:'Wall Street ends higher on jobs data',
      summary:'Payrolls helped lift shares.', published:closeAt+60000, url:'https://www.reuters.com/us-wrap' };
    fixtures.news = async (query, cfg, key, _, progress) => {
      queries.push([query.session.day, cfg.searchApi, key]);
      progress('Searching the web for US market drivers…');
      return { stories:[story, {...story,url:story.url+'?utm_source=again'},
        {...story,title:'US stocks advance as chip shares climb',url:story.url+'/chips'},
        {...story,title:'Wall Street next session',published:closeAt+86400000,url:story.url+'/tomorrow'}] };
    };
    const run=()=>usCloseTurn('Summarize the US trading day',undefined,[],
      {...settings,model:'sample',searchApi:'responses'}, {history:[],quotes:{}},'fixture',signal,()=>{},m=>messages.push(m));
    const updated = await run();
    assert.deepEqual(queries,[[day,'responses','fixture']]);
    assert.equal(requestCount,firstCount);
    assert.equal(updated.sources.length,5);
    assert.match(updated.answer,/Wall Street ends higher/);
    assert.doesNotMatch(updated.answer,/next session/);
    assert.match(messages.join(' '),/Checking saved.*Searching the web.*Writing/);
    assert.deepEqual((await run()).sources,updated.sources);
    assert.equal(queries.length,1);
    assert.equal(requestCount,firstCount);
    enabled = false; posted = undefined;
    assert.equal(await notifyUsClose(session.day, 'disabled', signal), true);
    assert.equal(posted, undefined);
    assert.equal(requestCount, firstCount);
  } finally {
    hooks.deregister(); delete globalThis.closeFixtures;
  }
});
