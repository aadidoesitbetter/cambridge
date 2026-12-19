export interface ScreenLock {
  release(): Promise<void>;
  addEventListener(type: 'release', listener: () => void): void;
}

export class WakeLockOwner {
  private wanted = false;
  private generation = 0;
  private pending = false;
  private lock: ScreenLock | null = null;

  constructor(private readonly request: () => Promise<ScreenLock>) {}

  setActive(active: boolean): void {
    this.wanted = active;
    if (!active) {
      this.generation++;
      const lock = this.lock;
      this.lock = null;
      if (lock) void lock.release().catch(() => {});
    } else void this.acquire();
  }

  private async acquire(): Promise<void> {
    if (!this.wanted || this.pending || this.lock) return;
    this.pending = true;
    const generation = this.generation;
    try {
      const lock = await this.request();
      if (generation !== this.generation || !this.wanted) await lock.release();
      else {
        this.lock = lock;
        lock.addEventListener('release', () => { if (this.lock === lock) this.lock = null; });
      }
    } catch { /* Unsupported/denied wake lock never blocks video. */ }
    finally {
      this.pending = false;
      if (this.wanted && generation !== this.generation) void this.acquire();
    }
  }
}
