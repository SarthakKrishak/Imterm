// Vendored from Glyph (packages/browser-runtime/src/shims/events.ts) by scripts/sync-glyph.mjs. Edit it in Glyph, then re-sync.
// @ts-nocheck
/**
 * A small, native-ESM EventEmitter for the browser.
 *
 * Replaces Node's `events` / `node:events` so Ink runs in the browser without
 * pulling in a CommonJS polyfill (which Vite's dev server can't serve as ESM
 * when it bypasses dependency pre-bundling).
 */
type Listener = (...args: any[]) => void; // eslint-disable-line @typescript-eslint/no-explicit-any

export class EventEmitter {
  static defaultMaxListeners = 10;
  private _events = new Map<string | symbol, Listener[]>();
  private _max = EventEmitter.defaultMaxListeners;

  on(event: string | symbol, fn: Listener): this {
    const list = this._events.get(event);
    if (list) list.push(fn);
    else this._events.set(event, [fn]);
    return this;
  }
  addListener(event: string | symbol, fn: Listener): this {
    return this.on(event, fn);
  }
  prependListener(event: string | symbol, fn: Listener): this {
    this._events.set(event, [fn, ...(this._events.get(event) ?? [])]);
    return this;
  }
  once(event: string | symbol, fn: Listener): this {
    const wrapped: Listener & { listener?: Listener } = (...args) => {
      this.off(event, wrapped);
      fn.apply(this, args);
    };
    wrapped.listener = fn;
    return this.on(event, wrapped);
  }
  off(event: string | symbol, fn: Listener): this {
    const list = this._events.get(event);
    if (!list) return this;
    const i = list.findIndex((l) => l === fn || (l as Listener & { listener?: Listener }).listener === fn);
    if (i !== -1) list.splice(i, 1);
    if (list.length === 0) this._events.delete(event);
    return this;
  }
  removeListener(event: string | symbol, fn: Listener): this {
    return this.off(event, fn);
  }
  removeAllListeners(event?: string | symbol): this {
    if (event === undefined) this._events.clear();
    else this._events.delete(event);
    return this;
  }
  emit(event: string | symbol, ...args: unknown[]): boolean {
    const list = this._events.get(event);
    if (!list || list.length === 0) {
      if (event === 'error') throw args[0] instanceof Error ? args[0] : new Error(String(args[0]));
      return false;
    }
    for (const fn of [...list]) fn.apply(this, args);
    return true;
  }
  listeners(event: string | symbol): Listener[] {
    return (this._events.get(event) ?? []).map((l) => (l as Listener & { listener?: Listener }).listener ?? l);
  }
  rawListeners(event: string | symbol): Listener[] {
    return [...(this._events.get(event) ?? [])];
  }
  listenerCount(event: string | symbol): number {
    return this._events.get(event)?.length ?? 0;
  }
  eventNames(): (string | symbol)[] {
    return [...this._events.keys()];
  }
  setMaxListeners(n: number): this {
    this._max = n;
    return this;
  }
  getMaxListeners(): number {
    return this._max;
  }
}

/** `events.once(emitter, name)` → Promise of the event's arguments. */
export function once(emitter: EventEmitter, event: string | symbol): Promise<unknown[]> {
  return new Promise((resolve) => emitter.once(event, (...args: unknown[]) => resolve(args)));
}

// Node's default export is the class itself, with itself and `once` as properties.
Object.assign(EventEmitter, { EventEmitter, once });
export default EventEmitter;
