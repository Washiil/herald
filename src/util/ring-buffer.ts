/** Keeps the newest `capacity` items pushed, dropping the oldest, in fixed memory. */
export class RingBuffer<T> {
  private items: T[] = [];
  /** Where the oldest item sits once the buffer is full. */
  private start = 0;

  constructor(readonly capacity: number) {}

  push(item: T): void {
    if (this.items.length < this.capacity) {
      this.items.push(item);
      return;
    }
    this.items[this.start] = item;
    this.start = (this.start + 1) % this.capacity;
  }

  /** The items kept, oldest first. */
  toArray(): T[] {
    return [...this.items.slice(this.start), ...this.items.slice(0, this.start)];
  }
}
