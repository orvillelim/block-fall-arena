interface Waiting {
  name: string;
  take(): void;
}

/** Stands in for the browser's `navigator.locks`, which every tab of a browser shares. */
export class FakeLocks {
  /** What to do when another tab takes the lock. */
  private readonly held = new Map<string, () => void>();
  private waiting: Waiting[] = [];

  get names(): string[] {
    return [...this.held.keys()];
  }

  request(
    name: string,
    { ifAvailable, steal, signal }: LockOptions,
    callback: (lock: Lock | null) => unknown,
  ): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const take = async () => {
        const lose = () => reject(new DOMException('stolen', 'AbortError'));
        this.held.set(name, lose);
        resolve(await callback({ name, mode: 'exclusive' }));
        if (this.held.get(name) === lose) this.closeTab(name);
      };
      if (steal) this.held.get(name)?.();
      if (steal || !this.held.has(name)) return void take();
      if (ifAvailable) return resolve(callback(null));
      const waiting = { name, take };
      this.waiting.push(waiting);
      signal?.addEventListener('abort', () => {
        this.waiting = this.waiting.filter((other) => other !== waiting);
        reject(signal.reason);
      });
    });
  }

  /** The browser frees the locks of a tab that closes, without telling the tab. */
  closeTab(...names: string[]): void {
    for (const name of names) {
      this.held.delete(name);
      const next = this.waiting.find((waiting) => waiting.name === name);
      this.waiting = this.waiting.filter((waiting) => waiting !== next);
      next?.take();
    }
  }
}
