export function withDeadline(milliseconds: number, parent?: AbortSignal | null) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (parent?.aborted) abort();
  else parent?.addEventListener('abort', abort);
  const timer = setTimeout(abort, milliseconds);
  return {
    signal: controller.signal, abort,
    dispose() {
      clearTimeout(timer);
      parent?.removeEventListener('abort', abort);
    },
  };
}
export function checkActive(signal?: AbortSignal) {
  if (signal?.aborted) throw Error('Refresh interrupted.');
}

// Give touches and animations first use of the JS thread. A timeout also lets a
// refresh progress when there is no idle frame (including a headless Android run).
let parsing = Promise.resolve();
export function parseResponse<T>(body: string, parse: (text: string) => T, signal?: AbortSignal): Promise<T> {
  checkActive(signal);
  if (body.length < 64000) return Promise.resolve(parse(body));
  const result = parsing.then(async () => {
    checkActive(signal);
    await new Promise<void>((resume) => {
      if (typeof requestIdleCallback === 'function') requestIdleCallback(() => resume(), { timeout: 120 });
      else setTimeout(resume, 0);
    });
    checkActive(signal);
    return parse(body);
  });
  parsing = result.then(() => {}, () => {});
  return result;
}
export async function request(url: string, init: RequestInit = {}, timeout = 12000) {
  const deadline = withDeadline(timeout, init.signal);
  try {
    checkActive(deadline.signal);
    const response = await fetch(url, { ...init, signal: deadline.signal });
    if (!response.ok) throw Error('Provider returned HTTP ' + response.status);
    return await response.text();
  } finally {
    deadline.dispose();
  }
}
export async function mapLimit<T, R>(items: T[], limit: number, run: (item: T) => Promise<R>) {
  const results = new Array<R>(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await run(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(items.length, limit) }, worker));
  return results;
}
