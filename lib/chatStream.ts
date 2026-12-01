/** Consume Chat Completions events as bytes arrive, including UTF-8 characters split between reads. */
export async function readChatStream(body: ReadableStream<Uint8Array>, onDelta: (delta: string) => void) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  let content = '';
  let finished = false;
  let doneEvent = false;
  function consume(line: string) {
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (!data) return;
    if (data === '[DONE]') {
      doneEvent = true;
      return;
    }
    const event = JSON.parse(data);
    if (event.error) throw Error('The provider interrupted the response.');
    const choice = event.choices?.[0];
    if (choice?.finish_reason === 'content_filter') throw Error('The provider declined this response.');
    if (choice?.finish_reason === 'length') throw Error('The provider cut the answer short. Try a narrower question.');
    if (choice?.finish_reason === 'stop') finished = true;
    const delta = choice?.delta?.content;
    if (typeof delta === 'string') content += delta;
  }
  try {
    while (!doneEvent) {
      const { done, value } = await reader.read();
      const start = content.length;
      pending += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = pending.split('\n');
      pending = lines.pop()!;
      for (const line of lines) {
        consume(line);
        if (doneEvent) break;
      }
      if (done && pending && !doneEvent) consume(pending);
      // A single network read often contains several token events. They arrive
      // together and can share a grounding/Markdown pass before the next read.
      if (content.length > start) onDelta(content.slice(start));
      if (done) break;
    }
    if ((!doneEvent && !finished) || !content.trim()) throw Error('The response ended early. Please retry.');
    return content;
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}
