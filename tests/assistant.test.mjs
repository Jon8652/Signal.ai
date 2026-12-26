import test from 'node:test';
import assert from 'node:assert/strict';
import { answerQuestion, lookupChatQuotes } from '../lib/assistant.ts';
import { samplePortfolio } from './portfolio.fixture.mjs';
import { readGroundedStream } from '../lib/groundedStream.ts';
import { collectChatSources } from '../lib/chatSources.ts';
import { restoreSettings, saveBriefInHistory } from '../lib/domain.ts';

const ft = 'https://www.ft.com/content/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const story = { title: 'Chip demand lifts Nvidia earnings', summary: 'The publisher reports stronger demand.', publisher: 'Financial Times',
  published: Date.now(), accessCheckedAt: Date.now(), access: 'Subscription', url: ft, symbol: 'NVDA' };
function setup(plan, response) {
  const { items, quotes } = samplePortfolio();
  for (const quote of Object.values(quotes)) quote.url = 'https://www.cnbc.com/quotes/' + quote.symbol;
  const trace = [];
  const services = {
    async ask(prompt) { trace.push(['ask', prompt]); return prompt.startsWith('Route') ? plan : response; },
    async quotes(listings) { trace.push(['quotes', listings.map((i) => i.symbol)]); return Object.fromEntries(listings.map((i) => [i.symbol, quotes[i.symbol]])); },
    async discover(symbols) { trace.push(['discover', symbols]); return []; },
    async news() { trace.push(['news']); return { stories: [story] }; },
    async article() { trace.push(['article']); return { story, excerpt: '' }; },
  };
  return { items, trace, services };
}
test('three covered holdings cannot hide a missing driver, and complete coverage skips search', async () => {
  const { items, services } = setup(null, { paragraphs: [] });
  const holdings = items.slice(0,4).map(i => ({ ...i, position: { shares:'1', average:'5' } }));
  const requests = [];
  services.quotes = async () => Object.fromEntries(holdings.map(({symbol,exchange},i) => [symbol, {
    symbol, exchange, currency:'USD', price:i ? 10 : 970, previous:i ? 10 : 900, at:Date.now()-60000,
    daily:false, source:'CNBC', url:'https://www.cnbc.com/quotes/' + symbol,
  }]));
  services.news = async query => { requests.push(query.listings.map(l => l.symbol)); return {stories:[]}; };
  const reports = holdings.map(({symbol},i) => ({...story, symbol, title: symbol + ' earnings results', url:ft.slice(0,-1)+i}));
  const ask = stories => answerQuestion({mode:'portfolio',question:'Analyze my portfolio'}, [], holdings, {stories}, services);
  const reply = await ask(reports.slice(1));
  assert.deepEqual(requests, [['META']]);
  assert.match(reply.answer, /META.*No verified report explained/);
  await ask(reports);
  assert.equal(requests.length, 1);
});
test('recorded trades give the agent dated context and exact historical executions stay local for exited stocks', async () => {
  const { items, services, trace } = setup({mode:'activity', symbols:['NIO']}, { paragraphs:[] });
  services.activity = async () => [{ symbol:'NIO', kind:'sell', at:Date.now(), before:{shares:'1.728451',average:'6'},
    trade:{side:'sell',shares:'1.728451',price:'12.938475'} }];
  const history = await answerQuestion({question:'What did I sell NIO for?'}, [], [], undefined, services);
  assert.match(history.facts[0].detail,/1.728451 shares at \$12.938475/);
  assert.equal(history.sources.length, 0);
  await answerQuestion({question:'Analyze my portfolio',mode:'portfolio'}, [], items, undefined, services);
  const synthesis = trace.at(-1)[1];
  assert.match(synthesis, /NIO · Sold/);
  assert.doesNotMatch(synthesis, /1\.728451|12\.938475/);
});
test('portfolio synthesis fetches quotes first, cites calculated amounts locally, and keeps position inputs off the wire', async () => {
  const { items, services, trace } = setup(null, { paragraphs: [{ text: 'Your largest positions drive most of the exposure.', refs: [0, 1] }] });
  items[0].position = { shares: '1.23456789', average: '789.123456' };
  const result = await answerQuestion({ question: 'Analyze my portfolio', mode: 'portfolio' }, [], items, undefined, services);
  assert.deepEqual(trace.map((x) => x[0]), ['quotes', 'news', 'ask']);
  assert.ok(!trace.at(-1)[1].includes('789.123456') && !trace.at(-1)[1].includes('1.23456789'));
  assert.match(result.answer, /drive most/);
  assert.match(result.facts[0].detail, /\$/);
  assert.ok(result.facts.some((f) => f.label === 'Largest positions'));
});
test('price and follow-up queries use verified observations and never display a model quote', async () => {
  const { items, services, trace } = setup({ mode: 'quote', symbols: ['META'] }, { paragraphs: [{ text: 'Price: $777', refs: [0] }] });
  const past = [{ question: 'Tell me about Meta', answer: 'Here is its financial coverage.', facts: [] }];
  const result = await answerQuestion({ question: 'What does it trade at?' }, past, items, undefined, services);
  assert.match(trace[0][1], /Tell me about Meta/);
  assert.deepEqual(trace.map((x) => x[0]), ['ask', 'quotes']);
  assert.match(result.facts[0].detail, /100.00/);
  assert.ok(!JSON.stringify(result).includes('777'));
});
test('XIACY and BYDDY retain the portfolio’s verified prices after an unsuccessful fresh lookup', async () => {
  const now = Date.now(), yesterday = now - 86400000;
  const items = ['XIACY','BYDDY'].map((symbol) => ({ symbol, exchange: symbol === 'XIACY' ? 'OTCQB' : 'OTCPK', currency: 'USD', name: symbol,
    watched: false, position: { shares: '2', average: '4' } }));
  const saved = Object.fromEntries(items.map(({ symbol }, i) => [symbol, { symbol, currency: 'USD', daily: i === 1,
    price: i ? 10 : 20, previous: 9, at: yesterday, checked: yesterday, source: 'CNBC', url: 'https://www.cnbc.com/quotes/' + symbol }]));
  for (const outage of [false, true]) {
    const { services, trace } = setup(null, { paragraphs: [{ text: 'The portfolio includes both holdings.', refs: [0] }] });
    services.quotes = (selected) => lookupChatQuotes(selected, () => saved, async () => {
      trace.push(['live', selected.map((s) => s.symbol)]);
      if (outage) throw Error('Network unavailable');
      return { BYDDY: { ...saved.BYDDY, extended: { checked: now } } };
    });
    const reply = await answerQuestion({ mode: 'portfolio', question: 'Analyze my portfolio' }, [], items, undefined, services);
    assert.deepEqual(trace.map((r) => r[0]), ['live','news','ask']);
    assert.equal(reply.facts[0].detail, '$60.00');
    assert.equal(reply.facts.at(-1).label, 'Pricing note');
    assert.match(reply.facts.at(-1).detail, /saved prices dating to/);
    const input = JSON.parse(trace.at(-1)[1].split('\n').at(-1));
    assert.ok(input.evidence.some((e) => e.label === 'XIACY · position'));
    assert.ok(input.evidence.some((e) => e.label === 'BYDDY · position'));
    assert.ok(!input.evidence.some((e) => /saved (?:daily close|last reported trade)|overnight/i.test(e.label)));
    assert.ok(['XIACY','BYDDY'].every((symbol) => reply.sources.some((s) => s.url === saved[symbol].url && s.at === yesterday)));
    assert.ok(!trace.at(-1)[1].includes('No verified quote on this lookup'));
  }
  const rejected = await lookupChatQuotes(items, () => ({ XIACY: { ...saved.XIACY, currency: 'HKD' },
    BYDDY: { ...saved.BYDDY, symbol: '1211.HK' } }), async () => ({}));
  assert.deepEqual(rejected, {});
  assert.deepEqual(await lookupChatQuotes(items, () => ({ XIACY: { ...saved.XIACY, exchange: 'NYSE' } }), async () => ({})), {});
  const current = await lookupChatQuotes(items, () => saved, async () => ({ BYDDY: { ...saved.BYDDY, at: now, checked: Date.now(), price: 14 } }));
  assert.equal(current.BYDDY.savedRegular, false);
  assert.equal(current.BYDDY.price, 14);
});

test('portfolio overview always shows a compact allocation by market value and leaves quote housekeeping to one ending note', async () => {
  for (const stream of [false, true]) {
    const { items, services, trace } = setup(null, { paragraphs: [{ text: 'Chipmakers account for the largest industry exposure.', refs: [3,4,5,6,7,8,9,10] }] });
    if (stream) services.stream = async (prompt, write) => { trace.push(['stream', prompt]);const text = '[[3,4,5,6,7,8,9,10]] Chipmakers account for the largest industry exposure.'; write(text);return text; };
    services.industries = async () => ({ NVDA: 'Semiconductors', AVGO: 'Semiconductors', NIO: 'Auto Manufacturers', BYDDY: 'Auto Manufacturers',
      META: 'Internet Content & Information', SOFI: 'Credit Services' });
    const turn = await answerQuestion({ mode: 'portfolio', question: 'Analyze my portfolio' }, [], items, undefined, services);
    assert.deepEqual(turn.facts.map((f) => f.label), ['Portfolio value', 'Session P/L · 2026-11-30', 'Largest positions', 'Industry mix · share of priced value', 'Pricing note']);
    assert.equal(turn.facts[0].detail, '$1,144.00');
    assert.equal(turn.facts[1].detail, '+$19.00');
    assert.equal(turn.facts[2].detail, 'NVDA 26.2% · SOFI 21.9% · BYDDY 17.5%');
    assert.equal(turn.facts[3].detail, 'Semiconductors 39.3% · Credit Services 21.9% · Auto Manufacturers 17.8% · Other industries 13.1% · Unclassified 7.9%');
    assert.ok(!JSON.stringify(turn.facts).includes('average cost'));
    assert.equal(turn.sources.filter((s) => s.url.endsWith('/profile/')).length, 6);
    const input = JSON.parse(trace.at(-1)[1].split('\n').at(-1));
    assert.ok(input.evidence.some((e) => e.content.includes('RKLB contributed the largest gain.')));
    assert.ok(input.evidence.some((e) => e.content.includes('META contributed the largest loss.')));
    assert.ok(!input.evidence.some((e) => e.label.includes('last reported trade')));
  }
});

test('unpriced holdings stay out of allocation weights and an explicitly requested quote stays accessible', async () => {
  const { items, services, trace } = setup(null, { paragraphs: [] });
  const lookup = services.quotes;
  services.quotes = async (selected) => { const out = await lookup(selected); delete out.NVDA; return out; };
  services.industries = async () => { throw Error('Profile source offline'); };
  const turn = await answerQuestion({ mode: 'portfolio', question: 'Which quotes for my portfolio came from closes?' }, [], items, undefined, services);
  assert.equal(turn.facts[0].detail, '$844.00');
  assert.match(turn.facts[0].label, /priced holdings/);
  assert.equal(turn.facts.find((f) => f.label.startsWith('Industry mix')).detail, 'Unclassified 100%');
  assert.match(turn.facts.at(-1).detail, /6 of 7 holdings priced/);
  assert.ok(JSON.parse(trace.at(-1)[1].split('\n').at(-1)).evidence.some((e) => e.label === 'META · last reported trade'));
});

test('twenty holdings with mixed dates stay compact and only comparable observations count toward session P/L', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-01T05:00:00Z'));
  const { services, items: seeds } = setup(null, { paragraphs: [] });
  const day = Date.parse('2026-11-30T00:00:00Z');
  const items = Array.from({ length: 20 }, (_, i) => ({ ...seeds[0], symbol: 'EX' + i, position: { shares: '1', average: '5' } }));
  services.quotes = async () => Object.fromEntries(items.slice(0, 19).map(({ symbol }, i) => [symbol, {
    symbol, currency: 'USD', daily: true, price: 100 + i, previous: 100, at: day - (i < 9 ? 0 : 86400000), checked: Date.now(),
    source: 'Example provider', url: 'https://example.com/quote/' + symbol, savedRegular: i > 9,
  }]));
  services.industries = async () => Object.fromEntries(items.map(({ symbol }, i) => [symbol, 'Industry ' + i]));
  services.stream = async (prompt, write) => {
    const input = JSON.parse(prompt.split('\n').at(-1));
    const ids = input.evidence.map((_, i) => i);
    const blocks = ['The gain was concentrated among the advancing holdings.', 'Leadership in the session differed from the largest portfolio weights.',
      'A move shared across the largest exposures would have a greater effect than an isolated move in a smaller holding.'];
    const text = blocks.map((b) => '[[' + ids.join(',') + ']] ' + b).join('\n\n');
    write(text); return text;
  };
  const overview = await answerQuestion({ mode: 'portfolio', question: 'Analyze my portfolio' }, [], items, undefined, services);
  assert.equal(overview.answer.split('\n\n').length, 3);
  assert.equal(overview.facts.length, 5);
  assert.equal(overview.facts[1].detail, '+$36.00');
  assert.match(overview.facts[2].detail, /^EX18 .*EX17 .*EX16 /);
  assert.match(overview.facts[3].detail, /Other industries/);
  assert.match(overview.facts.at(-1).detail, /19 of 20 holdings priced.*9 comparable holdings.*saved prices/);
  const explicit = await answerQuestion({ mode: 'portfolio', question: 'Which quotes are available overnight?' }, [], items, undefined, services);
  assert.equal(explicit.facts.filter((f) => /last reported trade|daily close/.test(f.label)).length, 3);
  assert.match(explicit.facts.find((f) => f.label.startsWith('Overnight value')).detail, /Total unavailable.*0 overnight.*19 at close.*1 unpriced/);
  assert.equal(explicit.facts.at(-1).label, 'Pricing note');
});

test('failed generation or ungrounded text still produces an interpretation of actual session drivers, concentration and verified news', async () => {
  for (const outcome of ['failed stream', 'failed chat', 'ungrounded', 'empty']) {
    const { items, services } = setup(null, { paragraphs: [] });
    const brief = { newsMode: 'normal', checked: Date.now(), stories: [story] };
    services.newsMode = 'normal';
    services.industries = async () => ({ NVDA: 'Semiconductors', AVGO: 'Semiconductors', NIO: 'Auto Manufacturers', BYDDY: 'Auto Manufacturers' });
    if (outcome === 'failed stream') services.stream = async (_, write) => { write('[[0]] Temporary'); throw Error('provider offline'); };
    if (outcome === 'failed chat') services.ask = async () => { throw Error('provider offline'); };
    if (outcome === 'ungrounded') services.stream = async () => '[[1]] The price is $100.';
    const request = { question: 'Analyze my portfolio', ...(outcome === 'failed chat' ? {} : { mode: 'portfolio' }) };
    const answer = await answerQuestion(request, [], items, brief, services);
    assert.match(answer.answer, /Gains outweighed losses.*RKLB added the most.*META was the biggest drag/s);
    assert.match(answer.answer, /NVDA, SOFI and BYDDY together account for most of the priced value/);
    assert.match(answer.answer, /NVDA and AVGO give the portfolio overlapping industry exposure/);
    assert.match(answer.answer, /Financial Times headline.*Chip demand lifts Nvidia earnings/);
    assert.ok(!/[\d$]|overnight|quote availability/.test(answer.answer));
    assert.ok(answer.sources.some((s) => s.url === story.url));
    assert.equal(answer.facts.length, 5);
  }
});
test('unsupported facts, generated prices and invalid citations fall back to publisher or quote evidence', async () => {
  const { items, services } = setup({ mode: 'company', symbols: ['NVDA'] },
    { paragraphs: [{ text: 'Its price is nine hundred dollars.', refs: [0] }, { text: 'Invented outlook.', refs: [100] }] });
  const result = await answerQuestion({ question: 'What is happening with NVDA?' }, [], items, undefined, services);
  assert.ok(!/nine hundred|Invented/.test(result.answer));
  assert.ok(result.facts.some((f) => f.url === ft));
});
test('an attached restricted story and a pasted link use public preview only', async () => {
  for (const request of [{ question: 'Summarize', article: story }, { question: 'Summarize ' + ft }]) {
    const { items, services, trace } = setup(null, { paragraphs: [{ text: 'The headline points to stronger demand.', refs: [0] }] });
    const result = await answerQuestion(request, [], items, undefined, services);
    assert.match(result.answer, /preview only/);
    assert.equal(trace.filter(([type]) => type === 'article').length, 1);
    assert.ok(trace.some(([type]) => type === 'quotes'));
    assert.ok(result.facts.some((f) => f.url === ft));
  }
});
test('market session uses fresh ETF lookup and news even for an empty portfolio; concepts allow direct answers', async () => {
  const { services, trace } = setup({ mode: 'learn', symbols: [] }, { paragraphs: [{ text: 'Diversification spreads exposure across investments.', refs: [] }] });
  await answerQuestion({ question: 'Trading day?', mode: 'market' }, [], [], undefined, services);
  assert.deepEqual(trace[0], ['discover', ['SPY', 'QQQ', 'DIA']]);
  assert.ok(trace.some(([type]) => type === 'news'));
  const reply = await answerQuestion({ question: 'Explain diversification' }, [], [], undefined, services);
  assert.match(reply.answer, /spreads exposure/);
});

test('a linked open article is summarized from its fetched text, and an unknown link never reaches Qwen', async () => {
  const { services, items, trace } = setup(null, { paragraphs: [{ text: 'Customers increased orders ahead of the seasonal peak.', refs: [1] }] });
  services.article = async () => ({ story: { ...story, access: undefined }, excerpt: 'The newsroom found that operators brought orders forward.' });
  const response = await answerQuestion({ question: 'Summarize ' + ft }, [], items, undefined, services);
  assert.match(trace.at(-1)[1], /operators brought orders forward/);
  assert.match(response.answer, /Customers increased/);
  assert.ok(!response.answer.includes('preview only'));
  assert.equal(response.facts.at(-1).url, ft);
  trace.length = 0;
  const unknown = await answerQuestion({ question: 'Summarize https://diary.example/post' }, [], items, undefined, services);
  assert.equal(unknown.facts.length, 0);
  assert.equal(trace.length, 0);
});

test('portfolio news questions refresh issuer reporting alongside positions', async () => {
  const { items, services, trace } = setup({ mode: 'portfolio', symbols: [] }, { paragraphs: [] });
  await answerQuestion({ question: 'Which of my holdings made the news?' }, [], items, undefined, services);
  assert.ok(trace.some(([type]) => type === 'news'));
  assert.match(trace.at(-1)[1], /Chip demand lifts Nvidia earnings/);
});

test('ask for missing subjects and issuers only, even if the brief was just refreshed', async () => {
  const now=Date.now();
  const { items, services, trace } = setup({mode:'company',symbols:['NVDA','NIO']},{paragraphs:[]});
  services.newsMode='normal';
  const rows=[story,{...story,title:'Nvidia reports quarterly results',url:ft+'/two'},
    {...story,title:'Nio opens a new factory',symbol:'NIO',url:ft+'/factory'},
    {...story,title:'Nio delivers more cars',symbol:'NIO',url:ft+'/cars'}];
  const hits=[];
  services.news=async query => {hits.push(query); return {stories:[]};};
  const ask=()=>answerQuestion({question:'Compare NVDA and NIO earnings'},[],items,
    {newsMode:'normal',stories:rows,checked:now},services);
  await ask();
  assert.equal(hits.length,1);
  assert.deepEqual(hits[0].listings.map(item=>item.symbol),['NIO']);
  assert.equal(hits[0].topic,'earnings');
  rows.push({...story,title:'Nio posts earnings',symbol:'NIO',url:ft+'/earnings',access:undefined,summary:'Earnings grew. '.repeat(10)});
  await ask();
  assert.equal(hits.length,1);
  assert.match(trace.at(-1)[1],/Nio posts earnings/);
});

test('cached reporting in Normal and Flexible chat is newest-first within the past 48 hours', async () => {
  const now = Date.now();
  for (const mode of ['normal', 'flexible']) {
    const { items, services, trace } = setup(null, { paragraphs: [] });
    services.newsMode = mode;
    const stories = ['Old', 'Past window', 'Latest'].map((title, i) => ({
      ...story, title, url: ft + '?story=' + i, published: now - [35, 49, 2][i] * 3600000,
    }));
    await answerQuestion({ question: 'Analyze Stock', stock: items.find((i) => i.symbol === 'NVDA') }, [], items,
      { newsMode: mode, checked: now, stories }, services);
    const input = JSON.parse(trace.at(-1)[1].split('\n').at(-1));
    const reports = input.evidence.filter((e) => e.content.startsWith('Publisher headline'));
    assert.deepEqual(reports.map((e) => e.content.split('\n')[1]), ['Latest', 'Old']);
  }
});

test('migrates legacy settings, defaults fresh installs to Normal, and keeps mode-specific brief history', () => {
  assert.equal(restoreSettings(null).newsMode, 'normal');
  assert.equal(restoreSettings({ model: 'qwen4-max' }).newsMode, 'strict');
  assert.equal(restoreSettings({ newsMode: 'flexible' }).newsMode, 'flexible');
  const legacy = { day: '2026-11-30', stories: [] };
  const fresh = { day: legacy.day, newsMode: 'normal', stories: [story] };
  const flexible = { ...fresh, newsMode: 'flexible' };
  assert.deepEqual(saveBriefInHistory([legacy, fresh, flexible], fresh), [fresh, legacy, flexible]);
});

test('stream renders multiple times, groups verified pages below the answer and omits model-supplied figures', async () => {
  const { services, items } = setup(null, null);
  const partial = [], partialSources = [];
  const chunks = ['[[0]] **Exposure**', ' is concentrated.', '\n\n[[3]] The position', ' was influential.'];
  services.stream = async (_, publish) => { for (const chunk of chunks) publish(chunk); return chunks.join(''); };
  const result = await answerQuestion({ mode: 'portfolio', question: 'Analyze my portfolio' }, [], items, undefined,
    services, () => {}, (text, sources) => { partial.push(text); partialSources.push(sources); });
  assert.ok(partial.length >= 3);
  assert.ok(partial[0].includes('**Exposure**') && !partial[0].includes('was influential'));
  assert.ok(partial.every((p) => !/\[Source|https:\/\/|\[\[\d/.test(p)));
  assert.equal(partialSources[0].length, 7);
  assert.deepEqual(partialSources.at(-1), result.sources);
  assert.equal(new Set(result.sources.map((s) => s.url)).size, 7);
  assert.equal(result.answer, partial.at(-1));
  for (const invalid of ['[[77]] unsupported', '[[0]] Price is $453', '[[0]] It costs five hundred dollars.',
    '[[0]] [report](https://diary.example/data)']) assert.equal(readGroundedStream(invalid, [{ label: 'test' }], true).text, '');
  assert.equal(readGroundedStream('[[0]] 1. Demand strengthened. The price is $122.\n2. Chips are one of the drivers.',
    [{ label: 'test' }], true).text, '1. Demand strengthened.\n2. Chips are one of the drivers.');
});

test('a reply lists each HTTPS page once across fragments, trackers and repetitions, keeping distinct documents', () => {
  const page = { title: 'Issuer news', publisher: 'Outlet', at: 1700000000000, preview: 'A public preview.' };
  const all = [
    { label: 'first', page, url: 'https://www.example.com/news/?id=abc&utm_source=rss' },
    { label: 'also cited', url: 'https://example.com/news?id=abc#section' },
    { label: 'different article', url: 'https://example.com/news?id=xyz' },
    { label: 'local label' }, { label: 'invalid', url: 'javascript:void(0)' },
    { label: 'credentials', url: 'https://user:password@example.com/news' },
  ];
  const result = collectChatSources(all);
  assert.equal(result.length, 2);
  assert.equal(result[0].title, page.title);
  assert.equal(result[0].preview, page.preview);
  assert.equal(result[0].at, page.at);
  assert.equal(result[0].url, all[0].url);
});

test('Analyze Stock includes fresh company coverage and dated technical facts even when the model omits a period', async () => {
  const { items, services, trace } = setup(null, { paragraphs: [{ text: 'Demand strengthened.', refs: [0] }] });
  services.performance = async (item) => ['Today', 'Week', 'YTD'].map((label) =>
    ({ label, detail: 'Verified history for ' + item.symbol, url: 'https://finance.yahoo.com/quote/NVDA/history/' }));
  const result = await answerQuestion({ question: 'Analyze Stock', stock: items.find((i) => i.symbol === 'NVDA') },
    [], items, undefined, services);
  assert.ok(trace.some(([type]) => type === 'news'));
  assert.match(trace.at(-1)[1], /technical facts/);
  assert.ok(['Today', 'Week', 'YTD'].every((label) => result.facts.some((f) => f.label === label)));
  assert.ok(result.facts.some((f) => f.url === ft));
  assert.equal(result.sources.filter((s) => s.url.includes('/history/')).length, 1);
  assert.equal(result.sources.find((s) => s.url === ft)?.title, story.title);
  assert.equal(result.facts.find((f) => f.url === ft)?.sourceOnly, true);
});

test('an access notice arrives before the alternative search finishes, and the response includes alternate reporting', async () => {
  const { items, services, trace } = setup(null, { paragraphs: [{ text: 'Stronger orders drove demand.', refs: [2] }] });
  const partial = [];
  const alternative = { story: { ...story, publisher: 'BBC News', access: undefined, url: 'https://www.bbc.com/news/articles/chip-demand' },
    excerpt: 'The newsroom traced stronger orders to chip buyers.' };
  services.alternatives = async () => { assert.match(partial[0], /Source is paywalled/); return [alternative]; };
  const result = await answerQuestion({ question: 'Explain', article: story }, [], items, undefined, services, () => {}, (p) => partial.push(p));
  assert.match(trace.at(-1)[1], /newsroom traced/);
  assert.match(result.answer, /other outlets/);
  assert.ok(result.facts.some((f) => f.url === alternative.story.url));
});
