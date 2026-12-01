export type ChatFollow = 'answer' | 'paused' | 'bottom';

export function chatScrollTarget(mode: ChatFollow, answerTop: number | undefined, viewport: number, content: number) {
  if (mode === 'paused' || viewport <= 0 || content <= 0 || answerTop === undefined) return;
  const end = Math.max(0, content - viewport);
  return mode === 'bottom' ? end : Math.min(end, Math.max(0, answerTop));
}

export function followChatScroll(mode: ChatFollow, previousY: number, y: number, height: number, content: number,
  requestedY?: number): ChatFollow {
  // Native scrollTo and reader gestures share one event channel. An acknowledgement
  // of our own scroll must never switch an anchored reply into bottom-following.
  if (Math.abs(previousY - y) < 1 || (requestedY !== undefined && Math.abs(y - requestedY) <= 2)) return mode;
  return y > previousY && content - y - height <= 2 ? 'bottom' : 'paused';
}

export function keyboardOverlap(viewBottom: number, keyboardTop: number | undefined) {
  return keyboardTop === undefined ? 0 : Math.max(0, viewBottom - keyboardTop);
}
