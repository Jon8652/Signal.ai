import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { answerQuestion, lookupChatQuotes, type ChatRequest, type ChatServices, type ChatTurn } from '../lib/assistant';
import { complete, streamChat } from '../lib/aiClient';
import { pageKey, type ChatSource } from '../lib/chatSources';
import { markPageRead } from '../lib/personalBrief';
import { fetchListings, getQuotes } from '../lib/marketData';
import { findAlternativeCoverage, getBrief, readNewsArticle } from '../lib/news';
import { getStockPerformance } from '../lib/stockPerformance';
import { chatLibrary, loadPortfolioIndustries, loadPositionActivity } from '../lib/storage';
import type { SavedTurn } from '../lib/savedChats';
import type { Instrument, Keys, Settings, Snapshot, Story } from '../lib/domain';
import { dailyRefreshModule } from '../lib/dailySchedule';
import { withDeadline } from '../lib/http';

export function useMarketChat(items: Instrument[], snapshot: Snapshot, settings: Settings, keys: Keys, services?: ChatServices) {
  const [turns, setTurns] = useState<SavedTurn[]>([]);
  const [starred, setStarred] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const session = useRef<{ id?: string; mode?: Settings['newsMode'] }>({});
  const libraryBusy = useRef(false);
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
    session.current = {}; libraryBusy.current = false;
    setStarred(false); setSaving(false); setSaveError('');
    setTurns([]); setDraft(''); attach(undefined);
  }, [invalidate]);
  async function changeStar(retry = false) {
    if (active.current || libraryBusy.current || !turns.length) return;
    const current = session.current;
    libraryBusy.current = true; setSaving(true); setSaveError('');
    try {
      if (current.id && !retry) {
        await chatLibrary.remove(current.id);
        delete current.id;
      } else {
        const id = current.id ?? Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
        await chatLibrary.save(id, current.mode ?? settings.newsMode, turns);
        current.id = id;
      }
      if (current === session.current) setStarred(!!current.id);
    } catch { if (current === session.current) setSaveError('Could not update the saved chat.'); }
    finally { if (current === session.current) { libraryBusy.current = false; setSaving(false); } }
  }
  function openSaved(saved: Awaited<ReturnType<typeof chatLibrary.open>>) {
    clear();
    session.current = { id: saved.entry.id, mode: saved.entry.mode };
    setStarred(true);
    for (const turn of saved.turns) generation.current = Math.max(generation.current, turn.id);
    setTurns(saved.turns);
  }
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
    if (session.current.mode && session.current.mode !== settings.newsMode) clear(); else invalidate();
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
    const libraryRevision = chatLibrary.revision;
    if (active.current || libraryBusy.current || !request.question.trim()) return;
    const differentMode = session.current.mode && session.current.mode !== settings.newsMode;
    const previous = differentMode ? [] : turns;
    if (differentMode) clear();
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
      } else turn = await answerQuestion(request, previous, items, snapshot.history[0], services ?? {
        newsMode: settings.newsMode,
        ask: (prompt) => complete(settings, keys.qwen, prompt, undefined, abort.signal),
        stream: (prompt, onDelta) => streamChat(settings, keys.qwen, prompt, onDelta, abort.signal),
        discover: symbols => fetchListings(symbols, true, abort.signal),
        quotes: (selected) => lookupChatQuotes(selected, () => portfolio.current.quotes,
          () => getQuotes(selected, portfolio.current.quotes, keys, settings, () => {}, abort.signal, 12000), abort.signal),
        industries: (holdings) => loadPortfolioIndustries(holdings, abort.signal),
        activity: loadPositionActivity,
        news: async listings => {
          // Don't hold a reply open for a slow provider search or ranking pass.
          const job = withDeadline(20000, abort.signal);
          let verified: Snapshot['history'][number] | undefined;
          try {
            return await getBrief(listings, settings, keys.qwen, undefined, async early => { verified = early; }, job.signal);
          } catch (error) {
            if (verified && !abort.signal.aborted) return verified;
            throw error;
          } finally { job.dispose(); }
        },
        article: url => readNewsArticle(url, settings, keys.qwen, true, undefined, abort.signal),
        alternatives: story => findAlternativeCoverage(story, settings, keys.qwen, snapshot.history[0]?.stories, abort.signal),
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
        const next = [...previous, { ...turn, id: ticket }];
        const current = session.current;
        if (current.id) {
          try { await chatLibrary.save(current.id, settings.newsMode, next, libraryRevision); }
          catch { if (session.current === current) setSaveError('The latest reply could not be saved.'); }
        }
        if (generation.current === ticket) setTurns(next);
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
    submit, discuss, analyze, openClose, clear, starred, saving, saveError, changeStar, openSaved,
    archivedMode: session.current.mode !== settings.newsMode ? session.current.mode : undefined };
}
