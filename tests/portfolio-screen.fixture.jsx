// Touch-test entry point. Bundles the same Positions screen as Android with deterministic quotes.
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ScrollView, Text, View } from 'react-native';
import { BriefView, Headline, Positions } from '../components/MarketViews';
import { MarketChat } from '../components/MarketChat';
import { StockDetail } from '../components/StockDetail';
import { Settings } from '../components/Settings';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useMarketChat } from '../hooks/useMarketChat';
import { getBrief } from '../lib/news';
import { defaultSettings, restoreSettings } from '../lib/domain';
import { SystemThemeProvider, useAppTheme } from '../components/ui';
import { samplePortfolio } from './portfolio.fixture.mjs';

const { items, quotes } = samplePortfolio();
const mode = new URLSearchParams(location.search).get('case');
if (mode === 'overnight' || mode === 'missing-close' || mode === 'overnight-heatmap') {
  const fixtureNow = Date.parse('2026-12-01T06:15:00Z');
  Date.now = () => fixtureNow;
  for (const quote of Object.values(quotes)) {
    quote.daily = true;
    quote.at = Date.parse('2026-11-30T00:00:00Z');
    quote.checked = fixtureNow;
  }
  quotes.NVDA.extended = { session: 'Overnight', price: 155, at: fixtureNow - 60000, source: 'Yahoo Finance',
    url: 'https://finance.yahoo.com/quote/NVDA/' };
  // A thinly traded holding can have an older, verified close when the phone opens.
  quotes.BYDDY.at = Date.parse('2026-11-25T00:00:00Z');
  quotes.BYDDY.checked = Date.parse('2026-11-25T22:00:00Z');
  if (mode === 'missing-close') delete quotes.NIO;
  if (mode === 'overnight-heatmap') {
    quotes.META.extended = { session: 'After-hours', price: 98, at: Date.parse('2026-11-30T22:40:00Z'),
      source: 'Robinhood', url: 'https://robinhood.com/us/en/stocks/META/' };
  }
} else if (!mode || ['dense', 'unpriced', 'concentrated'].includes(mode)) {
  Date.now = () => Date.parse('2026-11-30T16:05:00Z');
}
if (mode === 'unpriced') delete quotes.META;
if (mode === 'concentrated') items.find((item) => item.symbol === 'NVDA').position.shares = '4000';
if (mode === 'dense') {
  for (let i = items.length; i < 20; i++) {
    const symbol = 'T' + i;
    items.push({ ...items[0], symbol });
    quotes[symbol] = { ...quotes.META, symbol };
  }
}
function Fixture() {
  const { s } = useAppTheme();
  const [opened, setOpened] = useState('');
  return (
    <View style={s.page}>
      <Positions items={items} quotes={quotes} holding onAdd={() => {}} onOpen={(item) => setOpened(item.symbol)} />
      <Text testID="opened">{opened}</Text>
    </View>
  );
}
function BriefFixture() {
  const [brief, setBrief] = useState(null);
  useEffect(() => {
    const originals = globalThis.fetch;
    const headlines = ['NIO reports record vehicle deliveries', 'Effect of NiO-SnO2 nanocomposite ratios',
      "Doug's Daily Diary", 'Markets rally after rates decision', 'NIO shares rise in a locked report'];
    const base = 'https://www.bbc.com/news/articles/story';
    const date = new Date().toISOString();
    globalThis.fetch = async (address) => {
      const article = String(address).startsWith(base);
      const index = article ? Number(String(address).slice(base.length)) : -1;
      const html = '<meta property="og:title" content="' + headlines[index] +
        '"><meta property="article:published_time" content="' + date + '"><article><p>' +
        'The business desk reviewed the published results for the quarter. '.repeat(4) + '</p><p>' +
        'The report compares the latest results with those from last November. '.repeat(4) + '</p></article>' +
        (index === 4 ? '<aside>Sign in to read the full story</aside>' : '');
      const rss = '<rss><channel>' + headlines.map((h, i) =>
        '<item><title>' + h + '</title><pubDate>' + date + '</pubDate><link>' + base + i + '</link></item>',
      ).join('') + '</channel></rss>';
      return { ok: true, url: String(address), headers: new Headers({ 'content-type': article ? 'text/html' : 'text/xml' }),
        text: async () => article ? html : rss };
    };
    getBrief(items, defaultSettings, '').then(setBrief);
    return () => { globalThis.fetch = originals; };
  }, []);
  return brief && <BriefView snapshot={{ quotes, history: [brief] }} items={items} hasAi onSetup={() => {}} />;
}
function CoverageFixture() {
  const now = Date.now();
  const market = ['Chip orders accelerate', 'Chipmakers report strong demand'].map((title, i) => ({
    title, symbol: 'Market', published: now - (1 + i) * 3600000, publisher: 'MarketWatch', url: 'https://www.marketwatch.com/story/chips-' + i,
  }));
  const issuer = [...market.map((s) => ({ ...s, symbol: 'NVDA' })),
    { title: 'NVIDIA supplier expands production', symbol: 'NVDA', published: now - 28 * 3600000,
      publisher: 'Semiconductor Engineering', url: 'https://semiengineering.com/chip-orders/' },
    { title: 'NVIDIA raises its delivery outlook', symbol: 'NVDA', published: now - 20 * 3600000,
      publisher: 'NVIDIA Newsroom', url: 'https://nvidianews.nvidia.com/news/delivery-outlook' }];
  const brief = { day: 'Fixture', checked: now, newsMode: 'flexible', coverage: { Market: 'Verified', NVDA: 'Verified' },
    stories: [...market, ...issuer] };
  return <BriefView snapshot={{ quotes, history: [brief] }} items={items.filter((i) => i.symbol === 'NVDA')}
    hasAi onSetup={() => {}} />;
}
function ChatFixture() {
  const [showArticle, show] = useState(true);
  const [detail, setDetail] = useState(mode === 'detail');
  const story = { title: 'NVIDIA reports stronger chip demand', publisher: 'Financial Times', symbol: 'NVDA',
    summary: 'Chip designers reported a rise in new orders.',
    published: Date.now(), access: 'Subscription', url: 'https://www.ft.com/content/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' };
  const snapshot = { quotes, history: [{ checked: Date.now(), stories: [story] }] };
  const chat = useMarketChat(items, snapshot, defaultSettings, { alpha: '', qwen: '' }, {
    async ask(prompt) {
      if (prompt.startsWith('Route')) return { mode: 'quote', symbols: ['META'] };
      if (mode === 'portfolio-analysis') return { paragraphs: [] };
      const article = prompt.includes('"mode":"article"');
      const market = prompt.includes('"mode":"market"');
      return { paragraphs: [{ text: article ? 'The headline describes stronger demand for chips.' :
        market ? 'The publisher reports a stronger market.' : 'Your largest holdings drive your exposure.', refs: [0, 1] }] };
    },
    async quotes(selected) { return Object.fromEntries(selected.map(({ symbol }) =>
      [symbol, { ...quotes[symbol], url: 'https://www.cnbc.com/quotes/' + symbol }])); },
    ...(mode === 'portfolio-analysis' ? { async industries() { return {
      NVDA: 'Semiconductors', AVGO: 'Semiconductors', NIO: 'Auto Manufacturers', BYDDY: 'Auto Manufacturers',
      META: 'Internet Content & Information', SOFI: 'Credit Services', RKLB: 'Aerospace & Defense',
    }; } } : {}),
    async discover() { return []; },
    async news({ listings }) { return { stories: [{ ...story, symbol: 'Market' }, ...(listings.some((l) => l.symbol === 'NVDA') ? [story] : [])] }; },
    async article() { return { story, excerpt: '' }; },
    async alternatives() { return [{ story: { ...story, title: 'Chip buyers raise their orders', publisher: 'BBC News', access: undefined,
      url: 'https://www.bbc.com/news/articles/chip-demand' }, excerpt: 'Chip orders rose in the latest report.' }]; },
    async performance() { return ['Today', 'Week · five trading sessions', 'Year to date'].map((label) => ({
      label, detail: 'Latest comparable session', url: 'https://finance.yahoo.com/quote/NVDA/history/' })); },
    ...(mode === 'stream' ? { async stream(prompt, write) {
      let result = '';
      const chunk = (value) => { result += value; write(value); };
      const advance = () => new Promise((next) => window.addEventListener('fixture-next', next, { once: true }));
      chunk('[[0,3]] **Market direction**');
      await advance();
      chunk('\n' + 'Demand strengthened across chip suppliers. '.repeat(105));
      await advance();
      chunk('\n' + 'Margins also improved at suppliers. '.repeat(40));
      await advance();
      chunk('\n' + 'Orders supported the session. '.repeat(40));
      await advance();
      return result;
    } } : {}),
  });
  if (detail) {
    const held = items.find((i) => i.symbol === 'NVDA');
    const reports = Array.from({ length: 8 }, (_, i) => ({ ...story, title: 'NVIDIA earnings report ' + (i + 1),
      summary: 'The newsroom published its detailed summary of chip orders. '.repeat(5), url: story.url + '?edition=' + i }));
    return <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { left: 0, right: 0, top: 0, bottom: 0 } }}>
      <StockDetail item={held} quote={quotes.NVDA} brief={{ stories: reports, coverage: { NVDA: 'Verified' } }}
        detailKind="Portfolio" onClose={() => {}} onEdit={() => {}} onRemove={() => {}} onDiscuss={() => {}}
        onAnalyze={() => { setDetail(false); show(false); chat.analyze(held); }} />
    </SafeAreaProvider>;
  }
  return <View style={{ flex: 1 }}>
    {showArticle && <Headline story={story} onDiscuss={(selected) => { show(false); chat.discuss(selected); }} />}
    <MarketChat chat={chat} connected onSetup={() => {}} />
  </View>;
}
function SettingsFixture() {
  const [saved, setSaved] = useState(() => restoreSettings(JSON.parse(localStorage.getItem('fixture-settings') || 'null')));
  const restricted = new URLSearchParams(location.search).has('restricted');
  return <ScrollView><Settings initial={saved} schedule={saved.dailyRefresh ? (restricted ? 'restricted' : 'scheduled') : 'off'}
    keys={{ qwen: '', alpha: '' }} used={0} onSave={async (settings) => {
      localStorage.setItem('fixture-settings', JSON.stringify(settings));
      setSaved(settings);
    }} /></ScrollView>;
}
createRoot(document.getElementById('root')).render(<SystemThemeProvider>{mode === 'brief' ? <BriefFixture /> : mode === 'coverage' ? <CoverageFixture /> : mode === 'settings' ? <SettingsFixture /> :
  ['chat', 'stream', 'detail', 'portfolio-analysis'].includes(mode) ? <ChatFixture /> : <Fixture />}</SystemThemeProvider>);
