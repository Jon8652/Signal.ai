import { useEffect, useMemo, useState } from 'react';
import type { Instrument } from '../lib/domain';
import { listenEvents, savedEvents } from '../lib/eventService';
import { eventScope, type Calendar } from '../lib/issuerEvents';

export function useIssuerCalendar(items: Instrument[]) {
  const [cache, setCache] = useState<Calendar>({});
  useEffect(() => {
    if (!items.length) return;
    let current = true;
    const scopes = new Map(items.map(item => [item.symbol, eventScope(item)]));
    const updates: Calendar = {};
    const stop = listenEvents((symbol, record) => {
      if (scopes.get(symbol) !== record.scope) return;
      updates[symbol] = record;
      setCache(older => ({ ...older, [symbol]: record }));
    });
    void savedEvents(items).then(saved => {
      if (current) setCache({ ...saved, ...updates });
    }).catch(() => {});
    return () => { current = false; stop(); };
  }, [items]);
  return cache;
}

export function useIssuerRecord(item?: Instrument) {
  const items = useMemo(() => item ? [item] : [], [item]);
  const cache = useIssuerCalendar(items);
  const record = item && cache[item.symbol];
  return item && record?.scope === eventScope(item) ? record : undefined;
}
