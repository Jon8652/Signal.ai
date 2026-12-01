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

// Yield one idle frame without delaying work that the user explicitly requests.
export async function waitForIdle(signal?: AbortSignal, expedite?: AbortSignal) {
  checkActive(signal);
  if (expedite?.aborted) return;
  await new Promise<void>(resolve => {
    let idle: number | undefined;
    const finish = () => {
      clearTimeout(timer);
      if (idle !== undefined && typeof cancelIdleCallback === 'function') cancelIdleCallback(idle);
      signal?.removeEventListener('abort', finish);
      expedite?.removeEventListener('abort', finish);
      resolve();
    };
    // RN 0.81's native idle scheduler uses its timeout to set didTimeout, but
    // can still queue the task at idle priority indefinitely. Race a real timer.
    const supported = typeof requestIdleCallback === 'function';
    const timer = setTimeout(finish, supported ? 120 : 0);
    signal?.addEventListener('abort', finish);
    expedite?.addEventListener('abort', finish);
    if (supported) {
      try { idle = requestIdleCallback(() => { idle = undefined; finish(); }, { timeout: 120 }); }
      catch { /* Older Android schedulers can expose the API but throw on use. */ }
    }
  });
  checkActive(signal);
}

// Give touches and animations first use of the JS thread. A timeout also lets a
// refresh progress when there is no idle frame (including a headless Android run).
let parsing = Promise.resolve();
let tabPressUntil = 0;
export function prioritizeTabPress() {
  // A provider reply can arrive between Android's touch-down and touch-up.
  tabPressUntil = performance.now() + 100;
}
export function remainingTabPressMs() {
  return Math.max(0, Math.ceil(tabPressUntil - performance.now()));
}
export function parseResponse<T>(body: string, parse: (text: string) => T, signal?: AbortSignal, idleThreshold = 64000): Promise<T> {
  checkActive(signal);
  const large = body.length >= idleThreshold;
  if (!large && !remainingTabPressMs()) return Promise.resolve(parse(body));
  const result = parsing.then(async () => {
    if (large) await waitForIdle(signal);
    checkActive(signal);
    // Recheck after queueing and yielding. Read the deadline once so further
    // touches cannot keep postponing this response.
    const remaining = remainingTabPressMs();
    if (remaining > 0) {
      await new Promise<void>(resolve => {
        const finish = () => {
          clearTimeout(timer);
          signal?.removeEventListener('abort', finish);
          resolve();
        };
        const timer = setTimeout(finish, remaining);
        signal?.addEventListener('abort', finish);
      });
      checkActive(signal);
    }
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
