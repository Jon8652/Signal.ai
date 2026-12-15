export function responseText(result: any): string {
  if (result?.error || (result?.status && result.status !== 'completed'))
    throw Error('The provider did not complete the response.');
  const choice = result?.choices?.[0];
  if (choice?.finish_reason && choice.finish_reason !== 'stop') throw Error('The provider cut the response short.');
  const message = choice?.message?.content;
  if (typeof message === 'string' && message.trim()) return message;
  if (typeof result?.output_text === 'string' && result.output_text.trim()) return result.output_text;
  const parts = Array.isArray(message) ? message : Array.isArray(result?.output)
    ? result.output.filter((row: any) => row?.type === 'message' && row.role === 'assistant').flatMap((row: any) => row.content) : [];
  const text = parts.filter((part: any) => ['text', 'output_text'].includes(part?.type) && typeof part.text === 'string')
    .map((part: any) => part.text).join('');
  if (!text.trim()) throw Error('The provider returned no answer text. Check your model and API type.');
  return text;
}

/** Consume both APIs' SSE events as bytes arrive, including split UTF-8 characters. */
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
    if (event.error || ['error', 'response.failed', 'response.incomplete'].includes(event.type))
      throw Error('The provider interrupted the response.');
    if (event.type === 'response.output_text.delta' && typeof event.delta === 'string') content += event.delta;
    if (event.type === 'response.completed') {
      if (event.response?.error || (event.response?.status && event.response.status !== 'completed'))
        throw Error('The provider interrupted the response.');
      if (!content) content = responseText(event.response);
      doneEvent = true;
      return;
    }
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
      // Some compatible gateways ignore stream:true and send a plain JSON
      // response without setting Content-Type. Never replay a partial stream.
      if (!content && pending.trimStart().startsWith('{')) {
        if (!done) continue;
        content = responseText(JSON.parse(pending));
        onDelta(content);
        return content;
      }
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
