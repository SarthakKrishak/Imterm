// Vendored from Glyph (packages/core/src/list.ts) by scripts/sync-glyph.mjs. Edit it in Glyph, then re-sync.
// @ts-nocheck
import { useState } from 'react';

export interface ListNavOptions {
  /** Number of visible rows (scroll window). */
  limit: number;
  initialIndex?: number;
  /** Wrap from last to first. @default true */
  loop?: boolean;
  /** Skip items for which this returns true. */
  isDisabled?: (index: number) => boolean;
}

export interface ListNav {
  index: number;
  /** First visible item index. */
  offset: number;
  /** Visible window end (exclusive). */
  end: number;
  setIndex: (i: number) => void;
  next: () => void;
  prev: () => void;
  pageDown: () => void;
  pageUp: () => void;
  first: () => void;
  last: () => void;
}

/**
 * Keyboard list navigation with a scroll window that follows the cursor.
 * Pure state — wire it to keys with `useKeymap`.
 */
export function useListNav(count: number, { limit, initialIndex = 0, loop = true, isDisabled }: ListNavOptions): ListNav {
  const [state, setState] = useState({ index: Math.min(initialIndex, Math.max(0, count - 1)), offset: 0 });
  const size = Math.max(1, Math.min(limit, count));

  const clampIdx = Math.max(0, Math.min(state.index, count - 1));
  // Keep the cursor inside the window (also after resize / count change).
  let offset = Math.min(state.offset, Math.max(0, count - size));
  if (clampIdx < offset) offset = clampIdx;
  if (clampIdx >= offset + size) offset = clampIdx - size + 1;

  const move = (target: number, dir: 1 | -1) => {
    if (count === 0) return;
    let i = target;
    for (let n = 0; n < count; n++) {
      if (i < 0) i = loop ? count - 1 : 0;
      if (i >= count) i = loop ? 0 : count - 1;
      if (!isDisabled?.(i)) break;
      i += dir;
    }
    setState({ index: i, offset });
  };

  return {
    index: clampIdx,
    offset,
    end: Math.min(count, offset + size),
    setIndex: (i) => move(i, 1),
    next: () => move(clampIdx + 1, 1),
    prev: () => move(clampIdx - 1, -1),
    pageDown: () => move(Math.min(count - 1, clampIdx + size), 1),
    pageUp: () => move(Math.max(0, clampIdx - size), -1),
    first: () => move(0, 1),
    last: () => move(count - 1, -1),
  };
}
