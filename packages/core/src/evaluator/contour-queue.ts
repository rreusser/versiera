/** Cells to visit, the least key first: a binary heap (`contour.ts`, steps 6 and 7). */
export class CellQueue {
  private readonly heap: number[] = [];
  private readonly keys: number[] = [];

  get size(): number {
    return this.heap.length;
  }

  push(cell: number, key: number): void {
    const { heap, keys } = this;
    let n = heap.length;
    heap.push(cell);
    keys.push(key);
    while (n > 0) {
      const up = (n - 1) >> 1;
      if (keys[up] <= key) break;
      heap[n] = heap[up];
      keys[n] = keys[up];
      n = up;
    }
    heap[n] = cell;
    keys[n] = key;
  }

  /** The cell with the least key; the queue must hold one. */
  pop(): number {
    const { heap, keys } = this;
    const top = heap[0];
    const cell = heap.pop()!;
    const key = keys.pop()!;
    const size = heap.length;
    if (size > 0) {
      let n = 0;
      for (;;) {
        let m = 2 * n + 1;
        if (m >= size) break;
        if (m + 1 < size && keys[m + 1] < keys[m]) m++;
        if (keys[m] >= key) break;
        heap[n] = heap[m];
        keys[n] = keys[m];
        n = m;
      }
      heap[n] = cell;
      keys[n] = key;
    }
    return top;
  }

  clear(): void {
    this.heap.length = 0;
    this.keys.length = 0;
  }
}
