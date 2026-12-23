// Pictures in the terminal (Sixel and iTerm's inline images), loaded when the first one arrives.
//
// Most panes never show a picture, and the image addon is a sizeable part of what Termium would
// load at startup. Until it's needed a few small handlers stand in for it:
//  - programs ask what the terminal can do before they send a picture. They get the same answer
//    the addon gives, so nothing falls back to text;
//  - the first picture is held until the addon is there and then handed to it. xterm waits for
//    that before it reads on, so the output keeps its order.
import type { IDisposable, Terminal } from "@xterm/xterm";
import type { ImageAddon } from "@xterm/addon-image";

/** The addon's answer to "what can you do?" (DA1); the 4 stands for Sixel. */
const DEVICE_ATTRIBUTES = "\x1b[?62;4;9;22c";
/** The most the addon takes for one picture, in characters. Longer ones are dropped, as it does. */
const MAX_LENGTH = 25_000_000;

type Params = (number | number[])[];
interface Handler {
  hook(p: unknown): void; unhook(ok: boolean): boolean | Promise<boolean>;
  start(): void; end(ok: boolean): boolean | Promise<boolean>;
  put(data: Uint32Array, start: number, end: number): void;
  _dec?: unknown;
}
/** What Termium uses from inside xterm and the addon (as the addon itself does with xterm). */
interface Core {
  coreService: { triggerDataEvent(s: string): void };
  _inputHandler: { _parser: { registerDcsHandler(id: { final: string }, h: Partial<Handler>): IDisposable; registerOscHandler(id: number, h: Partial<Handler>): IDisposable } };
}
interface Inside {
  _handlers: Map<string, Handler>;
  _xtermGraphicsAttributes(p: Params): boolean;
  _decset(p: Params): boolean;
  _decrst(p: Params): boolean;
}

export function imagesOnDemand(term: Terminal) {
  const core = (term as unknown as { _core: Core })._core;
  const standIns: IDisposable[] = [];
  let loading: Promise<Inside | null> | null = null;
  const load = () => (loading ??= import("@xterm/addon-image").then(async (m) => {
    const addon: ImageAddon = new m.ImageAddon({ sixelSupport: true, iipSupport: true });
    term.loadAddon(addon);
    const inside = addon as unknown as Inside;
    // Its Sixel decoder starts on its own time, and pictures sent before that are lost.
    for (let i = 0; i < 400 && !inside._handlers.get("sixel")?._dec; i++) await new Promise((r) => setTimeout(r, 5));
    for (const s of standIns.splice(0)) s.dispose();
    return inside;
  }).catch(() => null)); // the pane was closed meanwhile

  /** Keeps a picture's data, then gives it to the addon's own handler. */
  const hold = (kind: "sixel" | "iip"): Partial<Handler> => {
    let parts: Uint32Array[] = [], length = 0, params: unknown;
    const begin = (p?: unknown) => { parts = []; length = 0; params = p; };
    const finish = async (ok: boolean) => {
      const data = parts, fits = length <= MAX_LENGTH, p = params;
      begin();
      if (!ok || !fits) return true;
      const h = (await load())?._handlers.get(kind);
      if (!h) return true;
      if (kind === "sixel") h.hook(p); else h.start();
      for (const d of data) h.put(d, 0, d.length);
      return kind === "sixel" ? h.unhook(true) : h.end(true);
    };
    return {
      // xterm reuses both the parameters and the data after each call: keep copies.
      hook: (p) => begin((p as { clone(): unknown }).clone()),
      start: () => begin(),
      put: (d, from, to) => {
        length += to - from;
        if (length <= MAX_LENGTH) parts.push(d.slice(from, to)); else parts = [];
      },
      unhook: finish,
      end: finish,
    };
  };

  // Programs ask for the size of the window and of a cell to scale their pictures.
  term.options.windowOptions = { ...term.options.windowOptions, getWinSizePixels: true, getCellSizePixels: true, getWinSizeChars: true };
  const sixelScrolling = (set: "_decset" | "_decrst") => (p: Params) => (p.includes(80) ? load().then((a) => a?.[set](p) ?? false) : false);
  standIns.push(
    term.parser.registerCsiHandler({ final: "c" }, (p) => {
      if (!p[0]) core.coreService.triggerDataEvent(DEVICE_ATTRIBUTES);
      return true;
    }),
    term.parser.registerCsiHandler({ prefix: "?", final: "S" }, (p) => load().then((a) => a?._xtermGraphicsAttributes(p) ?? false)),
    term.parser.registerCsiHandler({ prefix: "?", final: "h" }, sixelScrolling("_decset")),
    term.parser.registerCsiHandler({ prefix: "?", final: "l" }, sixelScrolling("_decrst")),
    core._inputHandler._parser.registerDcsHandler({ final: "q" }, hold("sixel")),
    core._inputHandler._parser.registerOscHandler(1337, hold("iip")),
  );
}
