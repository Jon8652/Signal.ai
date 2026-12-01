import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { defaultSettings, visibleBriefHistory, type Instrument, type Keys, type PortfolioPage, type Settings, type Snapshot } from '../lib/domain';
import { refreshForeground } from '../lib/signalRefresh';
import { createBriefReviewer } from '../lib/companyNews';
import * as store from '../lib/storage';

type Model = { settings: Settings; keys: Keys; items: Instrument[]; snapshot: Snapshot; used: number; portfolioPage: PortfolioPage };
const initial: Model = {
  settings: defaultSettings,
  keys: { qwen: '', alpha: '' },
  items: [],
  snapshot: { quotes: {}, history: [] },
  used: 0,
  portfolioPage: 'value',
};
export function useSignal() {
  const [model, setModel] = useState(initial),
    [reviewTime, setReviewTime] = useState(Date.now),
    [ready, setReady] = useState(false),
    [phase, setPhase] = useState(''),
    [notice, say] = useState('');
  const state = useRef(initial),
    active = useRef<AbortController | null>(null),
    pending = useRef(false),
    revision = useRef(0),
    mounted = useRef(false),
    loaded = useRef(false);
  const update = useCallback((v: Partial<Model>) => {
    state.current = { ...state.current, ...v };
    if (mounted.current) setModel(state.current);
  }, []);
  const run = useCallback(async (manual: boolean) => {
    if (!loaded.current) return;
    setReviewTime(Date.now());
    if (active.current) return;
    try {
      do {
        pending.current = false;
        const controller = new AbortController();
        active.current = controller;
        const version = revision.current;
        const { items, settings, keys } = state.current;
        const valid = () => mounted.current && version === revision.current;
        if (valid()) say('');
        try {
          await refreshForeground({ items, settings, keys }, manual, controller.signal, {
            onPhase: (phase) => { if (valid()) setPhase(phase); },
            onSnapshot: (snapshot) => { if (valid()) update({ snapshot }); },
          });
        } catch (e) {
          if (valid() && !controller.signal.aborted) say(e instanceof Error ? e.message : 'Refresh failed.');
        }
        if (!valid()) { manual = true; continue; }
        const used = await store.alphaUsage();
        if (valid()) update({ used });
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
        const config = store.loadSettings();
        const [settings, items, snapshot, used, keys, portfolioPage] = await Promise.all([
          config,
          store.loadInstruments(),
          config.then((s) => store.loadSnapshot(s.newsMode)),
          store.alphaUsage(),
          config.then(store.readKeys),
          store.loadPortfolioPage(),
        ]);
        if (cancelled) return;
        update({ settings, items, snapshot, used, keys, portfolioPage });
        loaded.current = true;
        setReady(true);
        void run(false);
      } catch {
        if (!cancelled) say('Local storage could not be opened. Restart Signal to retry.');
      }
    })();
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        void run(false);
      }
    });
    return () => {
      cancelled = true;
      mounted.current = false;
      loaded.current = false;
      active.current?.abort();
      sub.remove();
    };
  }, [run, update]);
  const changed = () => {
    revision.current++;
    if (active.current) { pending.current = true; active.current.abort(); }
    else void run(true);
  };
  const saveItems = async (items: Instrument[]) => {
    await store.saveInstruments(items, state.current.snapshot.quotes);
    update({ items });
    changed();
  };
  const configure = async (settings: Settings, keys: Keys) => {
    const previous = state.current;
    const credentialsChanged = settings.base !== previous.settings.base || keys.qwen !== previous.keys.qwen || keys.alpha !== previous.keys.alpha;
    await store.saveSettings(settings, credentialsChanged ? keys : undefined);
    update({ settings, keys });
    if (credentialsChanged || settings.model !== previous.settings.model ||
        settings.newsMode !== previous.settings.newsMode || settings.topics !== previous.settings.topics ||
        settings.secContact !== previous.settings.secContact) changed();
  };
  const restore = async (data: import('../lib/backup').PersonalData) => {
    const keys = await store.readKeys(data.settings);
    await store.restorePersonalData(data);
    update({ ...data, keys });
    changed();
  };
  const choosePortfolioPage = useCallback((portfolioPage: PortfolioPage) => {
    if (state.current.portfolioPage === portfolioPage) return;
    update({ portfolioPage });
    void store.savePortfolioPage(portfolioPage).catch(() => say('Could not save your Portfolio view.'));
  }, [update]);
  const review = useMemo(() => createBriefReviewer(model.items, model.settings.newsMode), [model.items, model.settings.newsMode]);
  const history = useMemo(() => {
    const now = Math.max(reviewTime, Date.now());
    const visible = visibleBriefHistory(model.snapshot.history, model.settings.newsMode, now);
    return review(visible, now);
  }, [model.snapshot.history, model.settings.newsMode, review, reviewTime]);
  const snapshot = useMemo(() => ({ ...model.snapshot, history }), [model.snapshot, history]);
  const refresh = useCallback(() => run(true), [run]);
  return { model: { ...model, snapshot }, ready, phase, notice, refresh, saveItems, configure, choosePortfolioPage, restore };
}
