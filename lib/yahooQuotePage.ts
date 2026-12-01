import { request } from './http.ts';

export function readYahooQuotePage(url: string, signal?: AbortSignal) {
  return request(url, { signal, headers: { Accept: 'text/html' } }, 6500);
}
