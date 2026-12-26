import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { defaultSettings, localDay, visibleBriefHistory, type Instrument, type Keys, type PortfolioPage, type Settings, type Snapshot } from '../lib/domain';
import { listedQuotes } from '../lib/quotes';
import { dailyRefreshModule } from '../lib/dailySchedule';
import { expediteForegroundRefresh, listenForRecoveredNews, refreshForeground } from '../lib/signalRefresh';
import { broaderNewsPreview, createBriefReviewer } from '../lib/companyNews';
import * as store from '../lib/storage';

type Model = { ready: boolean; keysStatus: 'loading' | 'ready' | 'error'; settings: Settings; keys: Keys; items: Instrument[]; snapshot: Snapshot; used: number; portfolioPage: PortfolioPage };
const initial: Model = {
  ready: false,
  keysStatus: 'loading',
  settings: defaultSettings,
  keys: { qwen: '', alpha: '' },
  items: [],
  snapshot: { quotes: {}, history: [] },
  used: 0,
  portfolioPage: 'value',
};
export function useSignal(showNews: boolean) {
  const [attempt, retry] = useState(0), [loadFailed, setLoadFailed] = useState(false), [cacheIssue, warn] = useState(false);
  const [model, setModel] = useState(initial),
    [reviewTime, setReviewTime] = useState(Date.now),
    [phase, setPhase] = useState(''),
    [notice, say] = useState('');
  const state = useRef(initial),
    active = useRef<AbortController | null>(null),
    pending = useRef(false),
    reconnected = useRef(false),
    revision = useRef(0),
    mounted = useRef(false),
    loaded = useRef(false);
  const update = useCallback((v: Partial<Model>) => {
    state.current = { ...state.current, ...v };
    if (mounted.current) setModel(state.current);
  }, []);
  const run = useCallback(async (manual: boolean) => {
    if (!loaded.current) {
      if (manual) pending.current = true;
      return;
    }
    setReviewTime(Date.now());
    if (active.current) {
      if (manual && !expediteForegroundRefresh(active.current.signal)) pending.current = true;
      return;
    }
    try {
      do {
        pending.current = false;
        const controller = new AbortController();
        active.current = controller;
        const version = revision.current;
        const { items, settings } = state.current;
        let keys = state.current.keys;
        const valid = () => mounted.current && version === revision.current;
        if (valid()) say('');
        try {
          // The saved portfolio and brief can be used while Android opens the keystore.
          if (state.current.keysStatus !== 'ready') {
            try { keys = await store.readKeys(settings); }
            catch {
              if (valid()) {
                update({ keysStatus: 'error' });
                say('Your saved API keys could not be opened. Tap Refresh to retry.');
              }
              if (!valid()) { manual = true; continue; }
              return;
            }
            if (!valid()) { manual = true; continue; }
            update({ keys, keysStatus: 'ready' });
            // A pull during key loading upgrades this pass instead of launching a second one.
            if (pending.current) { manual = true; pending.current = false; }
          }
          await refreshForeground({ items, settings, keys }, manual, controller.signal, {
            onNewsNeeded: started => { void dailyRefreshModule?.queueNewsContinuation(started).catch(() => {}); },
            onPhase: (phase) => { if (valid()) setPhase(phase); },
            onSnapshot: (snapshot) => {
              if (valid() && state.current.snapshot !== snapshot) startTransition(() => update({ snapshot }));
            },
          });
        } catch (e) {
          if (valid() && !controller.signal.aborted) say(e instanceof Error ? e.message : 'Refresh failed.');
        }
        if (!valid()) { manual = true; continue; }
        const used = await store.alphaUsage();
        if (valid() && state.current.used !== used) update({ used });
        if (reconnected.current) {
          reconnected.current = false;
          if (!recentBrief(state.current)) pending.current = true;
        }
        manual = true;
      } while (pending.current && mounted.current);
    } catch (e) {
      if (mounted.current) say(e instanceof Error ? e.message : 'Refresh failed.');
    } finally {
      active.current = null;
      if (mounted.current) setPhase('');
    }
  }, [update]);
  useEffect(() => {
    let cancelled = false;
    mounted.current = true;
    (async () => {
      try {
        const saved = await store.loadStartupData();
        if (cancelled) return;
        warn(saved.cacheIssue);
        update({ ...saved, ready: true });
        loaded.current = true;
        void run(pending.current);
      } catch {
        if (!cancelled) setLoadFailed(true);
      }
    })();
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        void run(false);
      }
    });
    const network = dailyRefreshModule?.addListener('connectionRestored', () => {
      if (!loaded.current || AppState.currentState !== 'active' || recentBrief(state.current)) return;
      if (active.current) reconnected.current = true;
      else void run(false);
    });
    const reloadSaved = () => {
      if (!loaded.current || active.current || AppState.currentState !== 'active') return;
      const version = revision.current;
      void store.loadSnapshot(state.current.settings.newsMode).then(snapshot => {
        if (!cancelled && !active.current && version === revision.current) update({ snapshot });
      }).catch(() => {});
    };
    const unsubscribe = store.subscribeBackgroundStatus(reloadSaved);
    const stopRecovery = listenForRecoveredNews(reloadSaved);
    return () => {
      cancelled = true;
      mounted.current = false;
      loaded.current = false;
      active.current?.abort();
      sub.remove();
      network?.remove();
      unsubscribe();
      stopRecovery();
    };
  }, [run, update, attempt]);
  const changed = () => {
    revision.current++;
    if (active.current) { pending.current = true; active.current.abort(); }
    else void run(true);
  };
  const saveItems = async (items: Instrument[], execution?: { symbol: string; input: import('../lib/trades').TradeInput }) => {
    await store.saveInstruments(items, state.current.snapshot.quotes, execution);
    update({ items });
    changed();
  };
  const configure = async (settings: Settings, keys: Keys) => {
    const previous = state.current;
    const credentialsChanged = settings.base !== previous.settings.base || keys.qwen !== previous.keys.qwen || keys.alpha !== previous.keys.alpha;
    await store.saveSettings(settings, credentialsChanged ? keys : undefined);
    const preview = settings.newsMode !== previous.settings.newsMode
      ? broaderNewsPreview(undefined, previous.snapshot.history, previous.items, settings.newsMode) : undefined;
    update({ settings, keys, ...(preview ? { snapshot: { ...previous.snapshot, history: [preview] } } : {}) });
    if (credentialsChanged || settings.model !== previous.settings.model ||
        settings.chatApi !== previous.settings.chatApi || settings.searchApi !== previous.settings.searchApi ||
        settings.searchModel !== previous.settings.searchModel ||
        settings.newsMode !== previous.settings.newsMode || settings.topics !== previous.settings.topics ||
        settings.secContact !== previous.settings.secContact) changed();
  };
  const restore = async (data: import('../lib/backup').PersonalData) => {
    const keys = await store.readKeys(data.settings);
    await store.restorePersonalData(data);
    update({ items: data.items, settings: data.settings, portfolioPage: data.portfolioPage, keys });
    changed();
  };
  const choosePortfolioPage = useCallback((portfolioPage: PortfolioPage) => {
    if (state.current.portfolioPage === portfolioPage) return;
    update({ portfolioPage });
    void store.savePortfolioPage(portfolioPage).catch(() => say('Could not save your Portfolio view.'));
  }, [update]);
  const review = useMemo(() => createBriefReviewer(model.items, model.settings.newsMode), [model.items, model.settings.newsMode]);
  // Quotes can update on any screen. Review a newly delivered brief when a news
  // consumer opens, before a story can be shown or used as chat context.
  const news = showNews ? model.snapshot.history : initial.snapshot.history;
  const history = useMemo(() => {
    if (!news.length) return news;
    const now = Math.max(reviewTime, Date.now());
    const visible = visibleBriefHistory(news, model.settings.newsMode, now);
    return review(visible, now);
  }, [news, model.settings.newsMode, review, reviewTime]);
  const quotes = useMemo(() => listedQuotes(model.items, model.snapshot.quotes), [model.items, model.snapshot.quotes]);
  const snapshot = useMemo(() => ({ ...model.snapshot, history, quotes }), [model.snapshot, history, quotes]);
  const refresh = useCallback(() => { warn(false); return run(true); }, [run]);
  const retryStartup = () => { setLoadFailed(false); retry(n => n + 1); };
  return { model: { ...model, snapshot }, ready: model.ready, phase, notice, refresh, saveItems, configure, choosePortfolioPage, restore,
    retryStartup, loadFailed, cacheIssue };
}

function recentBrief(model: Model) {
  const brief = model.snapshot.history[0];
  const age = Date.now() - (brief?.checked ?? 0);
  return brief && brief.day === localDay() && brief.newsMode === model.settings.newsMode &&
    model.snapshot.completedBrief?.checked === brief.checked && age >= 0 && age < 15 * 60000;
}
