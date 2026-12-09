// Object pool for things spawned many times a second (bullets, hit sparks, damage numbers):
// reuse instead of allocating, so the GC does not stutter the frame.

export class Pool<T> {
  private free: T[] = [];
  /** Objects currently handed out. */
  readonly active = new Set<T>();

  constructor(
    private create: () => T,
    private reset: (item: T) => void = () => {},
  ) {}

  get(): T {
    const item = this.free.pop() ?? this.create();
    this.active.add(item);
    return item;
  }

  release(item: T): void {
    if (!this.active.delete(item)) return;
    this.reset(item);
    this.free.push(item);
  }

  releaseAll(): void {
    for (const item of [...this.active]) this.release(item);
  }

  get size(): number {
    return this.active.size + this.free.length;
  }
}
