// Vendored from Glyph (packages/browser-runtime/src/index.ts) by scripts/sync-glyph.mjs. Edit it in Glyph, then re-sync.
// @ts-nocheck
/**
 * Mount Ink / Glyph components into an xterm.js terminal in the browser.
 *
 *   import '@glyph/browser-runtime/shims/process.ts'; // first import in your entry
 *   import { mountInk } from '@glyph/browser-runtime';
 *   const app = mountInk(<App />, xterm);
 */
import './shims/process.js';
import { EventEmitter } from './shims/events.js';
import type { ReactElement } from 'react';
import { render, type Instance } from 'ink';
import type { Terminal } from '@xterm/xterm';

class BrowserStdout extends EventEmitter {
  isTTY = true;
  constructor(private term: Terminal) {
    super();
    this.setMaxListeners(100);
  }
  get columns() {
    return this.term.cols;
  }
  get rows() {
    return this.term.rows;
  }
  write = (data: string) => {
    // Ink emits "\n"; terminals need "\r\n" when not in raw mode.
    this.term.write(data.replace(/\r?\n/g, '\r\n'));
    return true;
  };
  // Ink calls these on real streams; harmless no-ops here.
  cursorTo() {
    return true;
  }
  moveCursor() {
    return true;
  }
  clearLine() {
    return true;
  }
  getColorDepth() {
    return 24;
  }
  hasColors() {
    return true;
  }
}

class BrowserStdin extends EventEmitter {
  isTTY = true;
  isRaw = false;
  private queue: string[] = [];
  constructor() {
    super();
    this.setMaxListeners(100);
  }
  push(data: string) {
    this.queue.push(data);
    this.emit('readable');
    this.emit('data', data);
  }
  read() {
    return this.queue.shift() ?? null;
  }
  setRawMode(mode: boolean) {
    this.isRaw = mode;
    return this;
  }
  setEncoding() {
    return this;
  }
  resume() {
    return this;
  }
  pause() {
    return this;
  }
  ref() {
    return this;
  }
  unref() {
    return this;
  }
}

export interface MountedInk {
  instance: Instance;
  /** Re-render with a new element (e.g. after props change). */
  rerender: (element: ReactElement) => void;
  unmount: () => void;
}

/** Render a React/Ink element into an xterm.js terminal and wire keyboard + resize. */
export function mountInk(element: ReactElement, term: Terminal): MountedInk {
  const stdout = new BrowserStdout(term);
  const stdin = new BrowserStdin();

  const dataSub = term.onData((d) => stdin.push(d));
  const resizeSub = term.onResize(() => {
    // Clear so stale wider frames don't linger after shrinking.
    term.write('\x1b[2J\x1b[3J\x1b[H');
    stdout.emit('resize');
  });

  const instance = render(element, {
    stdout: stdout as unknown as NodeJS.WriteStream,
    stderr: stdout as unknown as NodeJS.WriteStream,
    stdin: stdin as unknown as NodeJS.ReadStream,
    exitOnCtrlC: false,
    patchConsole: false,
  });

  return {
    instance,
    rerender: (el) => instance.rerender(el),
    unmount: () => {
      dataSub.dispose();
      resizeSub.dispose();
      instance.unmount();
      term.write('\x1b[2J\x1b[3J\x1b[H\x1b[?25h');
    },
  };
}
