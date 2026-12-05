// Vendored from Glyph (packages/core/src/keymap.ts) by scripts/sync-glyph.mjs. Edit it in Glyph, then re-sync.
// @ts-nocheck
import { useRef } from 'react';
import { useInput, type Key } from 'ink';

/**
 * Declarative keybindings.
 *
 * Key specs: 'up' 'down' 'left' 'right' 'enter' 'escape' 'tab' 'shift+tab'
 * 'backspace' 'delete' 'space' 'pageup' 'pagedown' 'home' 'end',
 * modifiers 'ctrl+x' 'meta+x' 'shift+x', or any literal character ('k', '?', '/').
 */
export type KeySpec = string;

export interface KeyBinding {
  keys: KeySpec | KeySpec[];
  run: (input: string, key: Key) => void;
  /** Shown in help / key hint bars. */
  label?: string;
  /** Display string for hints, e.g. '↑↓'. Defaults to the first key. */
  hint?: string;
}

const named: Record<string, (k: Key, input: string) => boolean> = {
  up: (k) => k.upArrow,
  down: (k) => k.downArrow,
  left: (k) => k.leftArrow,
  right: (k) => k.rightArrow,
  enter: (k) => k.return,
  return: (k) => k.return,
  escape: (k) => k.escape,
  esc: (k) => k.escape,
  tab: (k) => k.tab,
  backspace: (k) => k.backspace,
  delete: (k) => k.delete,
  pageup: (k) => k.pageUp,
  pagedown: (k) => k.pageDown,
  home: (k) => k.home,
  end: (k) => k.end,
  space: (_k, input) => input === ' ',
};

export function matchKey(spec: KeySpec, input: string, key: Key): boolean {
  const parts = spec.toLowerCase().split('+');
  const base = parts.pop()!;
  const mods = new Set(parts);
  if (mods.has('ctrl') !== key.ctrl) return false;
  if (mods.has('meta') !== key.meta) return false;
  const namedMatch = named[base];
  if (namedMatch) {
    if (mods.has('shift') !== key.shift) return false;
    return namedMatch(key, input);
  }
  if (spec.length === 1) return input === spec; // case-sensitive single char ('G' vs 'g')
  return input.toLowerCase() === base && (!mods.has('shift') || key.shift);
}

export function useKeymap(bindings: KeyBinding[], options: { isActive?: boolean } = {}): void {
  const ref = useRef(bindings);
  ref.current = bindings;
  useInput(
    (input, key) => {
      for (const b of ref.current) {
        const specs = Array.isArray(b.keys) ? b.keys : [b.keys];
        if (specs.some((s) => matchKey(s, input, key))) {
          b.run(input, key);
          return;
        }
      }
    },
    { isActive: options.isActive ?? true },
  );
}

const pretty: Record<string, string> = {
  up: '↑',
  down: '↓',
  left: '←',
  right: '→',
  enter: 'enter',
  escape: 'esc',
  esc: 'esc',
  space: 'space',
  tab: 'tab',
  'shift+tab': '⇧tab',
  backspace: '⌫',
  pageup: 'pgup',
  pagedown: 'pgdn',
};

export function formatKey(spec: KeySpec): string {
  return pretty[spec.toLowerCase()] ?? spec.replace(/^ctrl\+/i, '^');
}
