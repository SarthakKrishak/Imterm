// Vendored from Glyph (packages/core/src/time.ts) by scripts/sync-glyph.mjs. Edit it in Glyph, then re-sync.
// @ts-nocheck
import { useEffect, useRef, useState } from 'react';

/** `1.2s`, `45s`, `3m 12s`, `1h 04m`. */
export function formatDuration(ms: number): string {
  if (ms < 0) ms = 0;
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)}s`;
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

/** `950`, `1.2k`, `48k`, `1.3M`. */
export function formatTokens(n: number): string {
  if (n < 1000) return String(Math.round(n));
  if (n < 10_000) return `${(n / 1000).toFixed(1)}k`;
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

/** Run `fn` every `ms` while `active`. */
export function useInterval(fn: () => void, ms: number | null, active = true): void {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!active || ms === null) return;
    const t = setInterval(() => ref.current(), ms);
    return () => clearInterval(t);
  }, [ms, active]);
}

/**
 * Milliseconds elapsed since `since` (or since mount), ticking while `active`.
 * Stops counting (but keeps its value) when `active` becomes false.
 */
export function useElapsed(active = true, since?: number, every = 100): number {
  const start = useRef(since ?? Date.now());
  if (since !== undefined) start.current = since;
  const [now, setNow] = useState(() => Date.now());
  useInterval(() => setNow(Date.now()), every, active);
  return Math.max(0, now - start.current);
}
