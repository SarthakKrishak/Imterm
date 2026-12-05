// Vendored from Glyph (packages/browser-runtime/src/vite.ts) by scripts/sync-glyph.mjs. Edit it in Glyph, then re-sync.
// @ts-nocheck
/**
 * Vite plugin: lets Ink (and therefore every Glyph component) bundle for the
 * browser by replacing Node built-ins / Node-only packages with tiny shims.
 *
 *   import { glyphBrowser } from '@glyph/browser-runtime/vite';
 *   export default defineConfig({ plugins: [glyphBrowser()] });
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

const processShim = fileURLToPath(new URL('./shims/process.ts', import.meta.url));
// Native-ESM EventEmitter: the CommonJS `events` polyfill breaks in Vite dev when it
// bypasses pre-bundling ("does not provide an export named 'EventEmitter'").
const eventsShim = fileURLToPath(new URL('./shims/events.ts', import.meta.url));

// Ink and its tokenizer ship sourcemaps that point at sources they don't publish.
const NO_SOURCEMAP = /\/node_modules\/.*\/(ink|@alcalzone\/ansi-tokenize)\/build\/.*\.js$/;

const PREFIX = '\0glyph-shim:';

const shims: Record<string, string> = {
  'node:process': `export { default } from ${JSON.stringify(processShim)}; export * from ${JSON.stringify(processShim)};`,
  process: `export { default } from ${JSON.stringify(processShim)}; export * from ${JSON.stringify(processShim)};`,
  'node:stream': `import { EventEmitter as B } from ${JSON.stringify(eventsShim)}; export class Stream extends B {} export class Writable extends B {} export class Readable extends B {} export default { Stream, Writable, Readable };`,
  'node:util': `export const types = { isNativeError: (e) => e instanceof Error }; export const inspect = (v) => { try { return typeof v === 'string' ? v : JSON.stringify(v); } catch { return String(v); } }; export const format = (...a) => a.map(inspect).join(' '); export const stripVTControlCharacters = (s) => String(s).replace(/\\u001B\\[[0-?]*[ -/]*[@-~]|\\u001B\\][^\\u0007]*(\\u0007|\\u001B\\\\)/g, ''); export default { types, inspect, format, stripVTControlCharacters };`,
  'node:fs': `export const existsSync = () => false; export const readFileSync = () => ''; export const writeFileSync = () => {}; export default { existsSync, readFileSync, writeFileSync };`,
  'node:path': `export const relative = (a, b) => b; export const join = (...p) => p.join('/'); export const resolve = (...p) => p.join('/'); export const dirname = (p) => p.split('/').slice(0, -1).join('/'); export const sep = '/'; export default { relative, join, resolve, dirname, sep };`,
  'node:url': `export const fileURLToPath = (u) => String(u).replace(/^file:\\/\\//, ''); export const pathToFileURL = (p) => new URL('file://' + p); export default { fileURLToPath, pathToFileURL };`,
  'node:tty': `export const isatty = () => true; export default { isatty };`,
  'node:os': `export const EOL = '\\n'; export const platform = () => 'browser'; export default { EOL, platform };`,
  'node:child_process': `export const execFileSync = () => ''; export const spawnSync = () => ({}); export default { execFileSync, spawnSync };`,
  'terminal-size': `export default () => ({ columns: 80, rows: 24 });`,
  'signal-exit': `const onExit = () => () => {}; export default onExit; export { onExit };`,
  'patch-console': `export default () => () => {};`,
  'is-in-ci': `export default false;`,
  'stack-utils': `export default class StackUtils { static nodeInternals() { return []; } clean(s) { return s; } parseLine() { return null; } captureString() { return ''; } }`,
  'code-excerpt': `export default () => [];`,
  'react-devtools-core': `export default { initialize() {}, connectToDevTools() {} }; export const initialize = () => {}; export const connectToDevTools = () => {};`,
};

const BARE_BUILTINS = new Set(['fs', 'path', 'url', 'util', 'stream', 'tty', 'os', 'child_process']);

export function glyphBrowser(): Plugin {
  return {
    name: 'glyph-browser-runtime',
    enforce: 'pre',
    config() {
      // Follow NODE_ENV so React's runtime matches the JSX transform Vite picked.
      return {
        define: { 'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV ?? 'development') },
        optimizeDeps: {
          // Ink must see the shims, so it is not pre-bundled — but its CommonJS dependencies
          // must be. Nested ids resolve them through ink (pnpm doesn't hoist them to the app).
          exclude: ['ink'],
          // (Every CommonJS package in ink's tree; their own deps are bundled with them.)
          include: [
            'react',
            'ink > react-reconciler',
            'ink > react-reconciler/constants.js',
            'ink > yoga-layout',
            'ink > cli-cursor > restore-cursor > onetime',
          ],
        },
      };
    },
    resolveId(id) {
      if (id === 'events' || id === 'events/' || id === 'node:events') return eventsShim;
      // Bare built-in names ('fs', 'path'…) map to the same shims as 'node:*'.
      const key = BARE_BUILTINS.has(id) ? `node:${id}` : id;
      return key in shims ? PREFIX + key : null;
    },
    load(id) {
      if (id.startsWith(PREFIX)) return shims[id.slice(PREFIX.length)];
      const file = id.split('?')[0]!;
      if (NO_SOURCEMAP.test(file.replace(/\\/g, '/'))) {
        return { code: readFileSync(file, 'utf8').replace(/\/\/# sourceMappingURL=.*$/gm, ''), map: null };
      }
      return null;
    },
  };
}
