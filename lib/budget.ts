export function makeBudget(
  read: () => Promise<number[]>,
  write: (times: number[]) => Promise<void>,
  now = Date.now,
) {
  let queue: Promise<unknown> = Promise.resolve();
  return () => {
    const result = queue.then(async () => {
      const time = now();
      const recent = (await read()).filter((t) => Number.isFinite(t) && t > time - 86400000);
      if (recent.length >= 25) return false;
      await write([...recent, time]);
      return true;
    });
    queue = result.catch(() => undefined);
    return result;
  };
}
