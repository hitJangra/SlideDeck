/**
 * Fixed-capacity FIFO circular buffer.
 * Evicts the oldest item whenever capacity is exceeded.
 */
export class RingBuffer<T> {
  private readonly maxSize: number;
  private items: T[] = [];

  constructor(maxSize: number) {
    if (!Number.isInteger(maxSize) || maxSize <= 0) {
      throw new RangeError("RingBuffer maxSize must be a positive integer.");
    }
    this.maxSize = maxSize;
  }

  get length(): number {
    return this.items.length;
  }

  get capacity(): number {
    return this.maxSize;
  }

  push(item: T): void {
    this.items.push(item);
    if (this.items.length > this.maxSize) {
      this.items.shift();
    }
  }

  clear(): void {
    this.items = [];
  }

  toArray(): T[] {
    return [...this.items];
  }

  filter(predicate: (item: T) => boolean): T[] {
    return this.items.filter(predicate);
  }

  get(index: number): T | undefined {
    return this.items[index];
  }
}
