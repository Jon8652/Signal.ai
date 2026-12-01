import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { answerQuestion, lookupChatQuotes, type ChatRequest, type ChatServices, type ChatTurn } from '../lib/assistant';
import { complete, streamChat } from '../lib/aiClient';
import { pageKey, type ChatSource } from '../lib/chatSources';
import { markPageRead } from '../lib/personalBrief';
import { fetchListings, getQuotes } from '../lib/marketData';
import { findAlternativeCoverage, getBrief, readNewsArticle } from '../lib/news';
import { getStockPerformance } from '../lib/stockPerformance';
import { loadPortfolioIndustries } from '../lib/storage';
import type { Instrument, Keys, Settings, Snapshot, Story } from '../lib/domain';
import { dailyRefreshModule } from '../lib/dailySchedule';

export function useMarketChat(items: Instrument[], snapshot: Snapshot, settings: Settings, keys: Keys, services?: ChatServices) {
  const [turns, setTurns] = useState<(ChatTurn & { id: number })[]>([]);
  const [draft, setDraft] = useState('');
  const [article, attach] = useState<Story>();
  const [pending, setPending] = useState('');
  const [phase, setPhase] = useState('');
  const [partial, setPartial] = useState('');
  const [partialSources, setPartialSources] = useState<ChatSource[]>([]);
  const [error, setError] = useState('');
  const [failed, setFailed] = useState<ChatRequest>();
  const generation = useRef(0);
  const active = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const previousMode = useRef(settings.newsMode);
  const portfolio = useRef(snapshot);
  useLayoutEffect(() => { portfolio.current = snapshot; }, [snapshot]);
  const invalidate = useCallback(() => {
    generation.current++;
    controller.current?.abort();
    controller.current = null;
    active.current = false;
    setPending(''); setPartial(''); setPartialSources([]); setPhase(''); setError(''); setFailed(undefined);
  }, []);
  const clear = useCallback(() => {
    invalidate();
    setTurns([]); setDraft(''); attach(undefined);
  }, [invalidate]);
  useLayoutEffect(() => {
    if (previousMode.current !== settings.newsMode) {
      previousMode.current = settings.newsMode;
      clear();
    }
  }, [settings.newsMode, clear]);
  useLayoutEffect(() => () => {
    generation.current++;
    controller.current?.abort();
  }, []);
  function discuss(story: Story) {
    invalidate();
    attach(story); setDraft('Summarize this article and explain why it matters.');
  }
  function analyze(stock: Instrument) {
    invalidate();
    return submit({ question: 'Analyze ' + stock.name + ' (' + stock.symbol + '): recent news and today’s, weekly and year-to-date performance.', stock });
  }
  function openClose(day: string) {
    invalidate();
    return submit({ mode: 'market', question: 'Summarize the US trading day · ' + day, closeDay: day });
  }
  async function submit(preset?: ChatRequest) {
    const request = preset ?? { question: draft.trim(), article };
    if (active.current || !request.question.trim()) return;
    if (request.article) markPageRead(request.article);
    const ticket = ++generation.current;
    const abort = new AbortController();
    controller.current = abort;
    active.current = true;
    setError(''); setFailed(undefined); setPartial(''); setPartialSources([]); setPending(request.question);
    if (request !== failed) { setDraft(''); attach(undefined); }
    try {
      let turn: ChatTurn;
      if (request.mode === 'market' && dailyRefreshModule && !services) {
        setPhase('Checking the US market close…');
        const { usCloseTurn } = await import('../lib/closeRecapService');
        turn = await usCloseTurn(request.question, request.closeDay, items, settings, snapshot, keys.qwen, abort.signal,
          (text) => { if (generation.current === ticket) setPartial(text); });
      } else turn = await answerQuestion(request, turns, items, snapshot.history[0], services ?? {
        newsMode: settings.newsMode,
        ask: (prompt) => complete(settings, keys.qwen, prompt),
        stream: (prompt, onDelta) => streamChat(settings, keys.qwen, prompt, onDelta, abort.signal),
        discover: fetchListings,
        quotes: (selected) => lookupChatQuotes(selected, () => portfolio.current.quotes,
          () => getQuotes(selected, portfolio.current.quotes, keys, settings, () => {}, abort.signal), abort.signal),
        industries: (holdings) => loadPortfolioIndustries(holdings, abort.signal),
        news: (listings) => getBrief(listings, settings, keys.qwen),
        article: (url) => readNewsArticle(url, settings, keys.qwen, true),
        alternatives: (story) => findAlternativeCoverage(story, settings, keys.qwen, snapshot.history[0]?.stories),
        performance: getStockPerformance,
      }, (status) => { if (generation.current === ticket) setPhase(status); },
      (text, sources) => {
        if (generation.current !== ticket) return;
        setPartial(text);
        if (sources) setPartialSources(sources);
      });
      if (generation.current === ticket) {
        if (turn.article) markPageRead(turn.article);
        if (request.stock) {
          const cited = new Set(turn.sources.map(source => pageKey(source.url)));
          for (const story of snapshot.history[0]?.stories || []) {
            if (story.symbol === request.stock.symbol && cited.has(pageKey(story.url))) markPageRead(story);
          }
        }
        setTurns((old) => [...old, { ...turn, id: ticket }].slice(-24));
      }
    } catch (e) {
      if (generation.current === ticket) {
        setError(e instanceof Error ? e.message : 'Chat could not complete this request.');
        setFailed(request);
      }
    } finally {
      if (generation.current === ticket) {
        controller.current = null; active.current = false; setPartial(''); setPartialSources([]); setPhase(''); setPending('');
      }
    }
  }
  return { turns, draft, setDraft, article, attach, pending, pendingId: generation.current, partial, partialSources, phase, error, retry: () => failed && submit(failed),
    submit, discuss, analyze, openClose, clear };
}
