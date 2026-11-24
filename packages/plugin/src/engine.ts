// The SQL engine, loaded lazily: the sql.js wasm is compiled on the first panel render, never at
// plugin load (design decision 2, spec "Phone startup safety"). A failed start is remembered only
// until the next attempt, so a later render retries.

import type { SqlJsStatic } from "sql.js";

export class LazyEngine {
  /** How many times initialisation was started (the debug counter of task 2.2). */
  inits = 0;
  /** Set to a message to make the next initialisation fail with it (debugging and tests). */
  failNext: string | null = null;
  private pending: Promise<SqlJsStatic> | null = null;
  private ready: SqlJsStatic | null = null;

  constructor(
    private readonly load: () => Promise<SqlJsStatic>,
    private readonly log: (msg: string) => void = () => {},
  ) {}

  /** True once sql.js has been initialised successfully. */
  get initialised(): boolean {
    return this.ready !== null;
  }

  /** True while an initialisation is in progress or done (i.e. the wasm has been touched). */
  get started(): boolean {
    return this.pending !== null || this.ready !== null;
  }

  get(): Promise<SqlJsStatic> {
    if (this.ready) return Promise.resolve(this.ready);
    if (!this.pending) {
      this.inits++;
      this.log(`engine init #${this.inits}`);
      const fail = this.failNext;
      this.failNext = null;
      const p = (async () => {
        if (fail !== null) throw new Error(fail);
        const SQL = await this.load();
        this.ready = SQL;
        return SQL;
      })();
      this.pending = p;
      p.catch(() => {
        if (this.pending === p) this.pending = null; // retry on the next render
      });
    }
    return this.pending;
  }
}
