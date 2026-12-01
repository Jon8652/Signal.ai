import { dailyRefreshModule } from './dailySchedule';
import { checkActive, request, withDeadline } from './http';

type NativeBlob = Blob & { data?: { blobId: string; offset: number; size: number }; close?: () => void };

export async function readYahooQuotePage(url: string, signal?: AbortSignal) {
  const native = dailyRefreshModule;
  if (!native?.extractQuotePage) return request(url, { signal, headers: { Accept: 'text/html' } }, 6500);
  const deadline = withDeadline(6500, signal);
  let blob: NativeBlob | undefined;
  try {
    const response = await fetch(url, { signal: deadline.signal, credentials: 'omit', headers: { Accept: 'text/html' } });
    if (!response.ok) throw Error('Provider returned HTTP ' + response.status);
    blob = await response.blob();
    const data = blob.data;
    const page = data ? await native.extractQuotePage(data.blobId, data.offset, data.size) : await new Response(blob).text();
    checkActive(deadline.signal);
    return page;
  } finally {
    blob?.close?.();
    deadline.dispose();
  }
}
