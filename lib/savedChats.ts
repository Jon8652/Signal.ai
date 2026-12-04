import type { ChatTurn } from './assistant.ts';
import type { NewsMode } from './domain.ts';

export type SavedTurn = ChatTurn & { id: number };
export type SavedChat = { id: string; title: string; mode: NewsMode; updated: number; count: number };
export type SavedConversation = { entry: SavedChat; turns: SavedTurn[] };
type Disk = {
  getItem(key: string): Promise<string | null>;
  multiGet(keys: string[]): Promise<readonly (readonly [string, string | null])[]>;
  multiSet(rows: [string, string][]): Promise<void>;
  multiRemove(keys: string[]): Promise<void>;
};

// Only the small index is read when opening the library. Store completed messages
// individually so a long conversation does not exceed Android's SQLite row limit.
export function createChatLibrary(disk: Disk, prefix: string) {
  const index = prefix + 'savedChats';
  const key = (id: string, turn: number) => index + '/' + id + '/' + turn;
  let revision = 0;
  let pending = Promise.resolve();
  function queue<T>(work: () => Promise<T>) {
    const result = pending.then(work);
    pending = result.then(() => {}, () => {});
    return result;
  }
  const entries = async (): Promise<SavedChat[]> => JSON.parse(await disk.getItem(index) ?? '[]');
  const turnKeys = (entry: SavedChat) => Array.from({ length: entry.count }, (_, i) => key(entry.id, i));
  async function readConversation(entry: SavedChat): Promise<SavedConversation> {
    const rows = await disk.multiGet(turnKeys(entry));
    const turns = rows.map(([, raw]): SavedTurn => {
      if (raw === null) throw Error('A saved reply could not be read.');
      return JSON.parse(raw);
    });
    return { entry, turns };
  }
  return {
    get revision() { return revision; },
    list: () => queue(entries),
    exportAll: () => queue(async () => {
      const chats: SavedConversation[] = [];
      for (const entry of await entries()) chats.push(await readConversation(entry));
      return chats;
    }),
    restore(chats: SavedConversation[], personalRows: [string, string][]) {
      return queue(async () => {
        const previous = await entries();
        const writes = [...personalRows];
        const kept = new Set<string>();
        for (const { entry, turns } of chats) turns.forEach((turn, i) => {
          const id = key(entry.id, i);
          kept.add(id);
          writes.push([id, JSON.stringify(turn)]);
        });
        writes.push([index, JSON.stringify(chats.map(c => c.entry))]);
        // Replace portfolio, preferences, index and all reachable replies in one transaction.
        await disk.multiSet(writes);
        revision++;
        const obsolete = previous.flatMap(turnKeys).filter(id => !kept.has(id));
        if (obsolete.length) await disk.multiRemove(obsolete).catch(() => {});
      });
    },
    save(id: string, mode: NewsMode, turns: SavedTurn[], expectedRevision = revision) {
      return queue(async () => {
        if (revision !== expectedRevision) throw Error('Saved chats were restored. Reopen the conversation.');
        if (!turns.length) throw Error('Complete a reply before saving this chat.');
        const old = await entries();
        const count = old.find(c => c.id === id)?.count ?? 0;
        if (count > turns.length) throw Error('Reopen the saved chat to load its latest replies.');
        const entry: SavedChat = { id, title: turns[0].question, mode, updated: Date.now(), count: turns.length };
        const writes: [string, string][] = turns.slice(count).map((turn, i) => [key(id, count + i), JSON.stringify(turn)]);
        writes.push([index, JSON.stringify([entry, ...old.filter(c => c.id !== id)])]);
        await disk.multiSet(writes);
      });
    },
    open(id: string) {
      return queue(async () => {
        const entry = (await entries()).find(chat => chat.id === id);
        if (!entry) throw Error('This chat is no longer saved.');
        return readConversation(entry);
      });
    },
    remove(id: string, expectedRevision = revision) {
      return queue(async () => {
        if (revision !== expectedRevision) throw Error('Saved chats were restored. Reopen the conversation.');
        const old = await entries(), entry = old.find(c => c.id === id);
        if (!entry) return;
        await disk.multiSet([[index, JSON.stringify(old.filter(c => c.id !== id))]]);
        await disk.multiRemove(Array.from({ length: entry.count }, (_, i) => key(id, i)));
      });
    },
  };
}
