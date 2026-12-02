/**
 * Debounced saves by key: the last value of each key is written once things
 * are quiet. A key counts as held until its save ends, so that a reload in the
 * middle does not put the old value back on the screen.
 */
export class Autosave<T> {
  private waiting = new Map<string, T>();
  private saving = new Map<string, T>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private tail: Promise<void> = Promise.resolve();

  /** `save` reports its own failures and does not reject. */
  constructor(
    private readonly save: (items: Map<string, T>) => Promise<void>,
    private readonly delay = 400,
  ) {}

  set(key: string, value: T) {
    this.waiting.set(key, value);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), this.delay);
  }

  has(key: string): boolean {
    return this.waiting.has(key) || this.saving.has(key);
  }

  /** Writes what is waiting now. Resolves when everything is written. */
  flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.tail = this.tail.then(async () => {
      if (this.waiting.size === 0) return;
      this.saving = this.waiting;
      this.waiting = new Map();
      await this.save(this.saving);
      this.saving = new Map();
    });
    return this.tail;
  }
}
