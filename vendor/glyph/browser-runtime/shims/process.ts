// Vendored from Glyph (packages/browser-runtime/src/shims/process.ts) by scripts/sync-glyph.mjs. Edit it in Glyph, then re-sync.
// @ts-nocheck
/**
 * Minimal `process` for running Ink in the browser.
 * Installed on globalThis by the runtime before Ink loads.
 */
import { EventEmitter } from './events.js';

const emitter = new EventEmitter();

const proc = {
  env: { FORCE_COLOR: '3', COLORTERM: 'truecolor', TERM: 'xterm-256color', GLYPH_ASCII: '0' } as Record<string, string | undefined>,
  platform: 'browser',
  argv: [] as string[],
  version: 'v22.0.0',
  versions: { node: '22.0.0' } as Record<string, string>,
  exitCode: undefined as number | undefined,
  stdout: { isTTY: true, columns: 80, rows: 24, write: () => true, on: () => {}, off: () => {} },
  stderr: { isTTY: true, columns: 80, rows: 24, write: () => true, on: () => {}, off: () => {} },
  stdin: { isTTY: true, on: () => {}, off: () => {} },
  cwd: () => '/',
  exit: () => {},
  nextTick: (fn: (...a: unknown[]) => void, ...args: unknown[]) => queueMicrotask(() => fn(...args)),
  hrtime: Object.assign((prev?: [number, number]) => {
    const t = performance.now();
    const s = Math.floor(t / 1000);
    const ns = Math.floor((t % 1000) * 1e6);
    return prev ? [s - prev[0], ns - prev[1]] : [s, ns];
  }, { bigint: () => BigInt(Math.floor(performance.now() * 1e6)) }),
  memoryUsage: () => ({ rss: 0, heapTotal: 0, heapUsed: 0, external: 0 }),
  on: emitter.on.bind(emitter),
  once: emitter.once.bind(emitter),
  off: emitter.off.bind(emitter),
  emit: emitter.emit.bind(emitter),
  removeListener: emitter.removeListener.bind(emitter),
  addListener: emitter.addListener.bind(emitter),
  listeners: emitter.listeners.bind(emitter),
  binding: () => ({}),
  umask: () => 0,
};

const g = globalThis as unknown as { process?: unknown };
if (!g.process) g.process = proc;

export default proc;
export const env = proc.env;
export const platform = proc.platform;
export const argv = proc.argv;
export const stdout = proc.stdout;
export const stderr = proc.stderr;
export const stdin = proc.stdin;
export const cwd = proc.cwd;
export const nextTick = proc.nextTick;
