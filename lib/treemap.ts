type Rect = { left: number; top: number; width: number; height: number };

// The inputs are already ordered by holding value. Keep neighbors together, and
// cut across the longer edge to avoid thin strips when a more compact shape fits.
export function layoutTreemap(tiles: readonly { weight: number }[], width: number, height: number): Rect[] {
  if (!tiles.length || width <= 0 || height <= 0) return [];
  const rects: Rect[] = [];

  function draw(start: number, end: number, frame: Rect) {
    if (end - start === 1) {
      rects.push(frame);
      return;
    }
    let sum = 0;
    for (let i = start; i < end; i++) sum += tiles[i].weight;
    let split = start + 1;
    let leftSum = tiles[start].weight;
    while (split < end - 1) {
      const next = leftSum + tiles[split].weight;
      if (Math.abs(sum / 2 - next) >= Math.abs(sum / 2 - leftSum)) break;
      leftSum = next;
      split++;
    }
    const across = frame.width >= frame.height;
    let rightSum = 0;
    for (let i = split; i < end; i++) rightSum += tiles[i].weight;
    const span = across ? frame.width : frame.height;
    // Sum each side directly so a very small holding survives beside a dominant holding.
    const first = sum ? span * (leftSum / sum) : span * ((split - start) / (end - start));
    const second = sum ? span * (rightSum / sum) : span - first;
    if (across) {
      draw(start, split, { ...frame, width: first });
      draw(split, end, { ...frame, left: frame.left + first, width: second });
    } else {
      draw(start, split, { ...frame, height: first });
      draw(split, end, { ...frame, top: frame.top + first, height: second });
    }
  }
  draw(0, tiles.length, { left: 0, top: 0, width, height });
  return rects;
}

export function weightText(weight: number) {
  if (weight > 0 && weight < 0.001) return '<0.1%';
  if (weight < 1 && weight > 0.999) return '>99.9%';
  return Number((weight * 100).toFixed(1)) + '%';
}
