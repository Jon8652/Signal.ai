import assert from 'node:assert/strict';
import test from 'node:test';
import { companyIdentity, createBriefReviewer, reviewSavedBriefs } from '../lib/companyNews.ts';
import { examples } from '../lib/domain.ts';
import { briefListings, heatColor, heatInk, portfolioSummary } from '../lib/portfolio.ts';
import { samplePortfolio } from './portfolio.fixture.mjs';
import { briefSections, watchInsights } from '../lib/briefSections.ts';
import { uniqueHeadlines } from '../lib/evidence.ts';

test('same-issuer syndication ignores publisher suffixes and preserves distinct headlines and issuer sections', () => {
  const story = { symbol: 'IREN', title: 'IREN expands AI capacity', url: 'https://nasdaq.com/story', publisher: 'The Motley Fool via Nasdaq' };
  const copy = { ...story, title: story.title + ' | The Motley Fool', url: 'https://fool.com/story', publisher: 'The Motley Fool' };
  const distinct = { ...story, title: story.title + ' | Q3 update', url: 'https://fool.com/update' };
  const secondIssuer = { ...copy, symbol: 'NVDA' };
  assert.deepEqual(uniqueHeadlines([story, copy, distinct, secondIssuer], true), [story, distinct, secondIssuer]);
  assert.deepEqual(uniqueHeadlines([story, copy], false), [story, copy]);
});

const find = (symbol) => examples.find((listing) => listing.symbol === symbol);

test('market previews and expanded stories never repeat a watch item from a saved brief in any mode', () => {
  const story = {symbol:'Market',publisher:'Reuters',title:'Chipmakers lift the Nasdaq',url:'https://www.example.org/news?id=2&utm_source=rss',published:4};
  const via = {...story,symbol:'NVDA',title:story.title+' | Reuters',url:'https://othersite.org/article',publisher:'Reuters via Yahoo Finance'};
  const sameUrl = {...story,title:'Market closes higher',url:'https://example.org/news?id=2#top'};
  const distinct = Array.from({length:6},(_,i)=>({...story,title:'Separate story '+i,url:'https://example.org/news?id='+(10+i),published:i}));
  for (const newsMode of ['strict','normal','flexible']) {
    const brief={newsMode,stories:[story,sameUrl,...distinct,via],insights:[{article:via},{article:story}]};
    assert.equal(watchInsights(brief).length,1);
    const [market] = briefSections(brief,['Market','NVDA']);
    assert.equal(market.preview.length,4);
    assert.deepEqual(new Set([...market.preview,...market.more]),new Set(newsMode==='strict'?distinct.slice(0,4):distinct));
  }
});

test('Xiaomi ADR, IREN and Alphabet match operating-company news and reject namesakes on reread', () => {
  const listings = [
    { symbol: 'XIACY', name: 'Xiaomi Corporation', exchange: 'OTCQB', currency: 'USD' },
    { symbol: 'IREN', name: 'IREN Limited', exchange: 'NASDAQ', currency: 'USD' },
    { symbol: 'GOOGL', name: 'Alphabet Class A', exchange: 'NASDAQ', currency: 'USD' },
  ];
  const headlines = [
    ['Xiaomi Auto deliveries remain above target', 'Xiaomi vs Vivo: camera specifications compared'],
    ['Jim Chanos questions IREN’s AI contract prices', 'Italian utility Iren reports earnings on electricity sales'],
    ['Google secures new cloud contract', 'Not Alphabet. This other stock could benefit from AI demand.'],
  ];
  const now = Date.now();
  const stories = listings.flatMap((item, i) => {
    const identity = companyIdentity(item);
    const [good, bad] = headlines[i];
    assert.equal(identity.matches(good), true);
    assert.equal(identity.matches(bad, good), false);
    return [good, bad].map((title) => ({ symbol: item.symbol, url: 'https://www.reuters.com/business/example-2026-12-01/',
      title, summary: good, published: now - 26 * 3600000, accessCheckedAt: now }));
  });
  for (const newsMode of ['strict', 'normal', 'flexible']) {
    const out = reviewSavedBriefs([{ newsMode, stories, coverage: {} }], listings, newsMode, now);
    assert.deepEqual(out[0].stories.map((s) => s.title), headlines.map(([good]) => good));
  }
  assert.equal(companyIdentity(listings[1]).matches('Iris Energy expands compute capacity'), true);
  assert.equal(companyIdentity(listings[2]).matches('An alphabet soup of investment funds'), false);
});

test('the brief looks beyond shared market headlines and keeps the rest of each issuer’s coverage available', () => {
  const stock = (title, published, symbol = 'NVDA') => ({ title, published, symbol });
  const stories = [stock('Chip orders', 10, 'Market'), stock('New chip', 9, 'Market'),
    stock('Chip orders', 10), stock('New chip', 9), stock('Factories', 7), stock('Shipments', 8),
    stock('Chip orders', 10, 'AVGO')];
  for (const newsMode of ['normal', 'flexible']) {
    const [, nvda, avgo] = briefSections({ newsMode, stories }, ['Market', 'NVDA', 'AVGO']);
    assert.deepEqual(nvda.preview.map((s) => s.title), ['Shipments', 'Factories']);
    assert.deepEqual(nvda.more.map((s) => s.title), ['Chip orders', 'New chip']);
    assert.equal(avgo.preview[0].title, 'Chip orders');
  }
  const strict = briefSections({ newsMode: 'strict', stories }, ['Market', 'NVDA']);
  assert.equal(strict[1].coveredAbove, true);
});
const nio = companyIdentity({ ...find('NIO'), name: 'NIO Inc. Sponsored ADR Class A' });
const chemistry = 'Effect of NiO–SnO₂ nanocomposite ratios on EV battery performance';

test('issuer searches and headline checks disambiguate NIO, including namesakes with finance words', () => {
  assert.match(nio.query, /"NIO Inc\.?"/);
  assert.match(nio.query, /"NYSE:NIO"/);
  for (const headline of [chemistry, chemistry.toUpperCase(), 'NIO Capital raises money for a new EV fund',
    'NIO Strategic Metals reports earnings', 'NYSE:NIOS surges', 'A paper about NiO stock solutions']) {
    assert.equal(nio.matches(headline), false, headline);
  }
  for (const title of ['NIO reports record deliveries', 'Nio unveils the new ES8', 'NIO Inc. releases an update',
    'An earnings preview for NYSE: NIO', '$NIO rallies', 'NIO shares rise']) {
    assert.equal(nio.matches(title), true, title);
  }
  assert.equal(nio.matches('New delivery record', 'The electric automaker Nio released its November figures.'), true);
  assert.equal(nio.matches('EV battery investment', chemistry), false);
});

test('all seven issuers have identifiable headlines, and incidental names and bare tickers are insufficient', () => {
  const pairs = [
    ['META', 'Meta Platforms introduces a new tool', 'Meta-analysis of investor behaviour'],
    ['SOFI', 'SoFi expands its lending business', 'Ticket sales surge for a concert at SoFi Stadium'],
    ['BYDDY', 'BYD unveils two electric vehicles', 'New system named BYDDY unveiled'],
    ['RKLB', 'Rocket Lab wins spacecraft contract', 'Teachers assemble a rocket lab for the science fair'],
    ['NIO', 'Nio posts quarterly earnings', chemistry],
    ['NVDA', 'NVIDIA launches a chip', 'Software called NVDAX'],
    ['AVGO', 'Broadcom wins a new customer', 'AVGO mentioned in a puzzle'],
  ];
  for (const [symbol, good, bad] of pairs) {
    const company = companyIdentity(find(symbol));
    assert.equal(company.matches(good), true, good);
    assert.equal(company.matches(bad), false, bad);
  }
  const apple = companyIdentity({ symbol: 'AAPL', name: 'Apple Inc.', exchange: 'NASDAQ', currency: 'USD' });
  assert.equal(apple.matches('Apple Hospitality REIT reports earnings'), false);
  assert.equal(apple.matches('Apple announces a new phone'), true);
  const sap = companyIdentity({ symbol: 'SAP-DE', name: 'SAP SE', exchange: 'XETRA', currency: 'EUR' });
  assert.equal(sap.matches('Plant sap yields a new material'), false);
  assert.equal(sap.matches('XETRA:SAP files quarterly results'), true);
});

test('legacy stories are rechecked before offline display and stale coverage and insights are cleared', () => {
  const bad = { symbol: 'NIO', title: chemistry, published: 1, accessCheckedAt: 1, url: 'https://apnews.com/article/test', publisher: 'Associated Press' };
  const ok = { ...bad, symbol: 'Market', title: 'Market overview' };
  const history = [{ stories: [bad, ok], coverage: { Market: 'Verified', NIO: 'Verified' },
    insights: [{ topic: 'Products', article: bad, followUp: '' }] }];
  const reviewed = reviewSavedBriefs(history, examples);
  assert.deepEqual(reviewed[0].stories, [ok]);
  assert.deepEqual(reviewed[0].insights, []);
  assert.equal(reviewed[0].coverage.NIO, 'No new verified headlines');
  assert.equal(history[0].stories.length, 2);
  assert.deepEqual(reviewSavedBriefs(reviewed, examples), reviewed);
});

test('brief company order follows live position values, ties, unavailable prices and then the watchlist', () => {
  const { items, quotes } = samplePortfolio();
  items.reverse();
  const nioItem = items.find((i) => i.symbol === 'NIO');
  nioItem.position = undefined;
  delete quotes.BYDDY;
  for (const price of [150, 2]) {
    quotes.NVDA.price = price;
    const order = briefListings(items, quotes).map((i) => i.symbol);
    assert.deepEqual(order, [...portfolioSummary(items, quotes).holdings.map((h) => h.item.symbol), 'NIO']);
    assert.equal(order[0], price === 150 ? 'NVDA' : 'SOFI');
    assert.deepEqual(order.slice(-2), ['BYDDY', 'NIO']);
    assert.ok(order.indexOf('META') < order.indexOf('AVGO'));
  }
});

test('larger daily moves darken both color ramps and all tile labels retain contrast', () => {
  function luminance(hex) {
    const [r, g, b] = hex.slice(1).match(/../g).map((s) => {
      const c = Number.parseInt(s, 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  for (const sign of [1, -1]) {
    let last = 1;
    for (const size of [0.01, 0.2, 0.5, 0.9, 1, 2, 3, 5, 7, 10, 25, 50]) {
      const fill = heatColor(sign * size);
      assert.ok(luminance(fill) < last, sign * size);
      last = luminance(fill);
    }
    for (let size = 0; size <= 30; size += 0.05) {
      const fill = heatColor(sign * size);
      const l = luminance(fill), ink = luminance(heatInk(fill));
      assert.ok((Math.max(l, ink) + 0.05) / (Math.min(l, ink) + 0.05) >= 4.5);
    }
  }
  assert.notEqual(heatColor(0), heatColor(null));
});
test('a cached article is reviewed again under new listing rules and ages out on reopen', () => {
  const now = Date.parse('2026-12-01T17:00:00Z');
  const story = { symbol: 'NIO', title: 'NiO-SnO2 nanocomposite ratios studied by researchers', publisher: 'CNBC',
    url: 'https://www.cnbc.com/2026/12/01/materials-research.html', published: now, accessCheckedAt: now };
  const history = [{ newsMode: 'normal', checked: now, stories: [story], coverage: { NIO: 'Verified' } }];
  const review = createBriefReviewer([], 'normal');
  assert.equal(review(history, now - 1000)[0].stories.length, 0);
  assert.equal(review(history, now)[0].stories.length, 1);
  assert.equal(review(history, now + 48 * 3600000 + 1)[0].stories.length, 0);
  assert.equal(createBriefReviewer(examples, 'normal')(history, now)[0].stories.length, 0);
});
