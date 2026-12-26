import { visibleBriefHistory, type Brief, type NewsMode, type Snapshot } from './domain.ts';

type Storage = {
  getItem: (key: string) => Promise<string | null>;
  getAllKeys: () => Promise<readonly string[]>;
  multiGet: (keys: string[]) => Promise<readonly (readonly [string, string | null])[]>;
  multiSet: (rows: [string, string][]) => Promise<void>;
  multiRemove: (keys: string[]) => Promise<void>;
};
type Index = Omit<Snapshot, 'history'> & { version: 2; briefs: string[] };

// Keep one Android SQLite row per day/mode. The small index and all changed rows
// commit in one AsyncStorage multiSet transaction, including the upgrade from v1.
export function createSnapshotStore(storage: Storage, prefix: string, recover: (error: unknown) => Promise<string | null>, damaged = () => {}) {
  const indexKey = prefix + 'snapshot', rowPrefix = prefix + 'brief/';
  const key = (brief: Brief) => rowPrefix + (brief.newsMode ?? 'strict') + '/' + brief.day;
  let index: Index | undefined;
  let loading: Promise<void> | undefined;
  let lastView: Snapshot | undefined;
  const stored = new Map<string, Brief>();
  let legacy = false;
  let dirtyIndex = false;
  let sweep = true;

  async function readIndex() {
    const raw = await storage.getItem(indexKey).catch(recover);
    if (raw === null) {
      index = { version: 2, quotes: {}, briefs: [] };
      return;
    }
    let parsed: Snapshot | Index;
    try {
      parsed = JSON.parse(raw);
      if (!parsed?.quotes || typeof parsed.quotes !== 'object' || Array.isArray(parsed.quotes) ||
          (!('version' in parsed) && !Array.isArray(parsed.history))) throw Error('Invalid market snapshot');
    }
    catch { damaged(); index = { version: 2, quotes: {}, briefs: [] }; return; }
    if ('version' in parsed) {
      if (parsed.version !== 2) throw Error('Unknown market cache version.');
      if (!Array.isArray(parsed.briefs) || parsed.briefs.some(id => typeof id !== 'string' || !id.startsWith(rowPrefix))) {
        damaged();
        dirtyIndex = true;
        parsed = { ...parsed, briefs: [], completedBrief: undefined };
      }
      index = parsed;
    } else {
      const { history, ...rest } = parsed;
      history.forEach(b => { if (valid(b)) stored.set(key(b), b); else damaged(); });
      index = { ...rest, version: 2, briefs: [...stored.keys()] };
      legacy = true;
    }
  }
  function valid(b: Brief) {
    return b && typeof b.day === 'string' && Array.isArray(b.stories) &&
      b.stories.every(s => s && typeof s.title === 'string' && typeof s.url === 'string' &&
        typeof s.symbol === 'string' && typeof s.publisher === 'string' && Number.isFinite(s.published));
  }
  async function readRows(active: Index, ids: string[]) {
    const values = new Map(await storage.multiGet(ids).catch(() => Promise.all(ids.map(async id =>
      [id, await storage.getItem(id)] as const))));
    if (index !== active) return;
    const bad = new Set<string>();
    for (const id of ids) {
      try {
        const b = JSON.parse(values.get(id) ?? 'null');
        if (valid(b) && key(b) === id) { stored.set(id, b); continue; }
      } catch { /* Discard only this cache reference. */ }
      bad.add(id);
    }
    if (!bad.size) return;
    damaged();
    const repaired = { ...active, briefs: active.briefs.filter(id => !bad.has(id)), completedBrief: undefined };
    index = repaired;
    await storage.multiSet([[indexKey, JSON.stringify(repaired)]]).catch(() => { dirtyIndex = true; });
  }
  async function current() {
    if (!index) {
      loading ??= readIndex().finally(() => { loading = undefined; });
      await loading;
    }
    return index!;
  }
  async function load(requestedMode?: NewsMode | Promise<NewsMode>, now = Date.now()): Promise<Snapshot> {
    // Start the index read alongside startup preferences. Only materialize briefs
    // after learning the saved news mode, including on a weekend.
    const [active, mode] = await Promise.all([current(), requestedMode]);
    const { version: _version, briefs, ...rest } = active;
    const ids = mode ? visibleBriefHistory(briefs.filter((id) => id.startsWith(rowPrefix + mode + '/'))
      .map((id) => ({ id, day: id.slice(id.lastIndexOf('/') + 1), newsMode: mode })), mode, now).map((b) => b.id) : briefs;
    const missing = ids.filter((id) => !stored.has(id));
    if (missing.length) {
      await readRows(active, missing);
      if (index !== active) return load(mode, now);
    }
    const previous = lastView?.history;
    const history = previous && ids.length === previous.length && ids.every((id, i) => stored.get(id) === previous[i])
      ? previous : ids.map(id => stored.get(id)!);
    if (lastView?.history === history && lastView.quotes === rest.quotes && lastView.completedBrief === rest.completedBrief) return lastView;
    lastView = { ...rest, history };
    return lastView;
  }
  async function save(snapshot: Snapshot, mode?: NewsMode) {
    const active = await current();
    const { history, ...rest } = snapshot;
    const entries = new Map(history.map((brief) => [key(brief), brief]));
    const modePrefix = rowPrefix + mode + '/';
    // A scoped read only materializes the current brief and weekend review. Merge its
    // updates with the durable index so no archived or other-mode rows are discarded.
    const briefs = mode ? [...new Set([...entries.keys(), ...active.briefs.filter((id) => id.startsWith(modePrefix))])]
      .slice(0, 30).concat(active.briefs.filter((id) => !id.startsWith(modePrefix))) : [...entries.keys()];
    const next: Index = { ...rest, version: 2, briefs };
    const rows: [string, string][] = [];
    if (dirtyIndex || legacy || active.quotes !== next.quotes || active.completedBrief !== next.completedBrief ||
        briefs.length !== active.briefs.length || briefs.some((id, i) => id !== active.briefs[i]))
      rows.push([indexKey, JSON.stringify(next)]);
    for (const id of briefs) {
      const brief = entries.get(id);
      if (legacy || (brief && stored.get(id) !== brief)) rows.push([id, JSON.stringify(brief ?? stored.get(id))]);
    }
    if (rows.length) await storage.multiSet(rows);
    index = next;
    lastView = snapshot;
    legacy = false;
    dirtyIndex = false;
    for (const [id, brief] of entries) stored.set(id, brief);
    const keep = new Set(briefs);
    for (const id of stored.keys()) if (!keep.has(id)) stored.delete(id);
    // Orphans from a process stop between commit and pruning are harmless and
    // are removed on the next launch. Never remove anything before the commit.
    try {
      const oldKeys = sweep ? await storage.getAllKeys() : active.briefs;
      const unused = oldKeys.filter((id) => id.startsWith(rowPrefix) && !keep.has(id));
      if (unused.length) await storage.multiRemove(unused);
      sweep = false;
    } catch { sweep = true; }
  }
  async function narrowerBriefs(mode: NewsMode, sinceDay: string): Promise<Brief[]> {
    if (mode === 'strict') return [];
    const active = await current();
    const ids = (mode === 'flexible' ? ['normal', 'strict'] : ['strict']).flatMap(source => {
      const id = active.briefs.find(id => id.startsWith(rowPrefix + source + '/'));
      return id && id.slice(-10) >= sinceDay ? [id] : [];
    });
    const missing = ids.filter(id => !stored.has(id));
    if (missing.length) {
      await readRows(active, missing);
      if (active !== index) return narrowerBriefs(mode, sinceDay);
    }
    return ids.flatMap(id => stored.get(id) ?? []);
  }
  return { load, save, narrowerBriefs };
}
