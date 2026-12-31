// CodeMirror 6 for the Code view: Termium's look, language by file extension (each language
// loaded only when a file needs it), and a highlight on lines an agent just changed.
// CodeMirror draws only the lines on screen, so a 100k-line file costs the same as a short one.

import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, Decoration, gutter, GutterMarker, type DecorationSet } from "@codemirror/view";
import { EditorState, Compartment, RangeSet, StateEffect, StateField, Transaction, type Extension, type Range, type Text } from "@codemirror/state";
import type { LineChanges } from "./linediff";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import { bracketMatching, foldGutter, foldKeymap, indentOnInput, syntaxHighlighting, HighlightStyle, StreamLanguage, type StreamParser } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";

// ── Look ─────────────────────────────────────────────────────────────────

const theme = EditorView.theme(
  {
    "&": { height: "100%", fontSize: "12.5px", backgroundColor: "var(--term-bg)", color: "var(--fg)" },
    // body sets cursor: default app-wide; the text area wants the I-beam back (gutters keep the arrow).
    ".cm-scroller": { fontFamily: "var(--mono)", lineHeight: "1.6", cursor: "text" },
    ".cm-content": { caretColor: "var(--accent)", padding: "8px 0" },
    ".cm-gutters": { backgroundColor: "var(--term-bg)", color: "var(--fg-4)", border: "none", paddingLeft: "6px", cursor: "default" },
    ".cm-lineNumbers .cm-gutterElement": { padding: "0 10px 0 6px", minWidth: "32px" },
    ".cm-activeLine": { backgroundColor: "rgba(255,255,255,0.025)" },
    ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--fg-2)" },
    "&.cm-focused .cm-cursor": { borderLeftColor: "var(--accent)", borderLeftWidth: "2px" },
    ".cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection": { backgroundColor: "rgba(143,151,255,0.24) !important" },
    ".cm-selectionMatch": { backgroundColor: "rgba(143,151,255,0.12)" },
    ".cm-matchingBracket": { backgroundColor: "rgba(143,151,255,0.18)", outline: "none" },
    ".cm-foldGutter .cm-gutterElement": { color: "var(--fg-4)", padding: "0 4px" },
    ".cm-searchMatch": { backgroundColor: "rgba(245,165,36,0.25)" },
    ".cm-searchMatch-selected": { backgroundColor: "rgba(245,165,36,0.45)" },
    ".cm-panels": { backgroundColor: "var(--bg-elev)", color: "var(--fg)", borderTop: "1px solid var(--line-2)" },
    ".cm-panels input, .cm-panels button": { fontFamily: "var(--font)", fontSize: "12px" },
    ".cm-textfield": { backgroundColor: "var(--bg-input)", border: "1px solid var(--line-2)", borderRadius: "6px", color: "var(--fg)" },
    ".cm-button": { backgroundImage: "none", backgroundColor: "var(--bg-raised)", border: "1px solid var(--line-2)", borderRadius: "6px", color: "var(--fg)" },
    ".cm-agent-line": { backgroundColor: "rgba(62,207,142,0.13)", transition: "background-color 1.2s ease" },
    ".cm-agent-gutter": { color: "var(--st-done)" },
    // Changes since the last commit: a bar beside the line numbers and a soft line background.
    ".cm-chg-gutter": { width: "4px", paddingLeft: "0", marginRight: "2px" },
    ".cm-chg-gutter .cm-gutterElement": { position: "relative", padding: "0" },
    ".cm-chg": { position: "absolute", left: "0", top: "0", bottom: "0", width: "3px", borderRadius: "1.5px" },
    ".cm-chg-add": { backgroundColor: "rgba(62,207,142,0.85)" },
    ".cm-chg-mod": { backgroundColor: "rgba(110,168,255,0.85)" },
    ".cm-chg-del, .cm-chg-del-end": { width: "0", height: "0", borderRadius: "0", borderTop: "4px solid transparent", borderBottom: "4px solid transparent", borderLeft: "5px solid rgba(242,107,112,0.95)", bottom: "auto", top: "-4px" },
    ".cm-chg-del-end": { top: "auto", bottom: "-4px" },
    ".cm-chg-line-add": { backgroundColor: "rgba(62,207,142,0.07)" },
    ".cm-chg-line-mod": { backgroundColor: "rgba(110,168,255,0.07)" },
  },
  { dark: true },
);

const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.moduleKeyword, t.operatorKeyword], color: "#c792ea" },
  { tag: [t.definitionKeyword, t.modifier], color: "#c792ea" },
  { tag: [t.string, t.special(t.string), t.regexp], color: "#a5d6a7" },
  { tag: [t.number, t.bool, t.null, t.atom], color: "#f78c6c" },
  { tag: [t.comment, t.lineComment, t.blockComment], color: "#6b6b78", fontStyle: "italic" },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: "#82aaff" },
  { tag: [t.definition(t.variableName), t.definition(t.propertyName)], color: "#e6e6ee" },
  { tag: [t.typeName, t.className, t.namespace], color: "#ffcb6b" },
  { tag: [t.propertyName, t.attributeName], color: "#8fd3ff" },
  { tag: [t.tagName], color: "#f07178" },
  { tag: [t.operator, t.punctuation, t.bracket], color: "#a3a3b5" },
  { tag: [t.heading], color: "#82aaff", fontWeight: "600" },
  { tag: [t.link, t.url], color: "#8fd3ff", textDecoration: "underline" },
  { tag: [t.emphasis], fontStyle: "italic" },
  { tag: [t.strong], fontWeight: "700" },
  { tag: [t.meta, t.annotation, t.processingInstruction], color: "#89ddff" },
  { tag: t.invalid, color: "#f26b70" },
]);

// ── Languages ────────────────────────────────────────────────────────────

const legacy = (p: StreamParser<unknown>) => StreamLanguage.define(p);

/** The language for a file name, loaded on first use. */
async function languageFor(name: string): Promise<Extension> {
  const lower = name.toLowerCase();
  const ext = lower.includes(".") ? lower.slice(lower.lastIndexOf(".") + 1) : lower;
  switch (ext) {
    case "ts": case "mts": case "cts": return (await import("@codemirror/lang-javascript")).javascript({ typescript: true });
    case "tsx": return (await import("@codemirror/lang-javascript")).javascript({ typescript: true, jsx: true });
    case "js": case "mjs": case "cjs": case "jsx": return (await import("@codemirror/lang-javascript")).javascript({ jsx: true });
    case "json": case "jsonc": case "json5": return (await import("@codemirror/lang-json")).json();
    case "css": case "scss": case "less": return (await import("@codemirror/lang-css")).css();
    case "html": case "htm": case "vue": case "svelte": case "astro": return (await import("@codemirror/lang-html")).html();
    case "md": case "mdx": case "markdown": return (await import("@codemirror/lang-markdown")).markdown();
    case "py": case "pyi": return (await import("@codemirror/lang-python")).python();
    case "rs": return (await import("@codemirror/lang-rust")).rust();
    case "go": return (await import("@codemirror/lang-go")).go();
    case "java": case "kt": case "kts": case "cs": return (await import("@codemirror/lang-java")).java();
    case "c": case "h": case "cpp": case "cc": case "cxx": case "hpp": case "hh": return (await import("@codemirror/lang-cpp")).cpp();
    case "yml": case "yaml": return (await import("@codemirror/lang-yaml")).yaml();
    case "sql": return (await import("@codemirror/lang-sql")).sql();
    case "xml": case "svg": case "csproj": case "props": case "xaml": case "plist": return (await import("@codemirror/lang-xml")).xml();
    case "sh": case "bash": case "zsh": case "env": return legacy((await import("@codemirror/legacy-modes/mode/shell")).shell);
    case "ps1": case "psm1": case "psd1": return legacy((await import("@codemirror/legacy-modes/mode/powershell")).powerShell);
    case "toml": return legacy((await import("@codemirror/legacy-modes/mode/toml")).toml);
    case "dockerfile": return legacy((await import("@codemirror/legacy-modes/mode/dockerfile")).dockerFile);
    case "lua": return legacy((await import("@codemirror/legacy-modes/mode/lua")).lua);
    case "rb": return legacy((await import("@codemirror/legacy-modes/mode/ruby")).ruby);
    case "swift": return legacy((await import("@codemirror/legacy-modes/mode/swift")).swift);
    default: return [];
  }
}

export function languageLabel(name: string): string {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  const L: Record<string, string> = {
    ts: "TypeScript", tsx: "TypeScript JSX", js: "JavaScript", jsx: "JavaScript JSX", mjs: "JavaScript", json: "JSON", css: "CSS", scss: "SCSS",
    html: "HTML", md: "Markdown", py: "Python", rs: "Rust", go: "Go", java: "Java", kt: "Kotlin", cs: "C#", c: "C", h: "C header", cpp: "C++",
    hpp: "C++ header", yml: "YAML", yaml: "YAML", sql: "SQL", xml: "XML", svg: "SVG", sh: "Shell", ps1: "PowerShell", toml: "TOML", lua: "Lua",
    rb: "Ruby", swift: "Swift", vue: "Vue", svelte: "Svelte",
  };
  return L[ext] ?? (ext && ext !== name.toLowerCase() ? ext.toUpperCase() : "Plain text");
}

// ── Lines an agent just changed ──────────────────────────────────────────

const flash = StateEffect.define<{ from: number; to: number } | null>();
const agentLine = Decoration.line({ class: "cm-agent-line" });

const flashField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(flash)) continue;
      if (!e.value) return Decoration.none;
      const { from, to } = e.value;
      const doc = tr.state.doc;
      const first = doc.lineAt(Math.min(from, doc.length)).number;
      const last = doc.lineAt(Math.min(Math.max(from, to), doc.length)).number;
      const marks = [];
      for (let n = first; n <= last && n - first < 400; n++) marks.push(agentLine.range(doc.line(n).from));
      deco = Decoration.set(marks);
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// ── Changes since the last commit (the VS Code-style bar and line background) ──

class ChangeBar extends GutterMarker {
  constructor(readonly kind: "add" | "mod" | "del" | "del-end") { super(); }
  eq(o: ChangeBar) { return o.kind === this.kind; }
  toDOM() {
    const el = document.createElement("div");
    el.className = `cm-chg cm-chg-${this.kind}`;
    return el;
  }
}
const BARS = { add: new ChangeBar("add"), mod: new ChangeBar("mod"), del: new ChangeBar("del"), "del-end": new ChangeBar("del-end") };
const addLine = Decoration.line({ class: "cm-chg-line-add" });
const modLine = Decoration.line({ class: "cm-chg-line-mod" });

type ChangeDecos = { lines: DecorationSet; bars: RangeSet<GutterMarker> };
const EMPTY_CHANGES: ChangeDecos = { lines: Decoration.none, bars: RangeSet.empty };
const setChanges = StateEffect.define<LineChanges | null>();

function buildChanges(doc: Text, c: LineChanges): ChangeDecos {
  const lines: Range<Decoration>[] = [];
  const bars: Range<GutterMarker>[] = [];
  const total = doc.lines;
  const mark = (ranges: [number, number][], deco: Decoration, bar: GutterMarker) => {
    for (const [a, b] of ranges) {
      for (let n = Math.max(1, a); n <= Math.min(b, total); n++) {
        const from = doc.line(n).from;
        lines.push(deco.range(from));
        bars.push(bar.range(from));
      }
    }
  };
  mark(c.added, addLine, BARS.add);
  mark(c.modified, modLine, BARS.mod);
  for (const n of c.deleted) {
    // Removed lines are shown as a notch on the line after them, or under the last line.
    if (total === 0) continue;
    if (n > total) bars.push(BARS["del-end"].range(doc.line(total).from));
    else bars.push(BARS.del.range(doc.line(Math.max(1, n)).from));
  }
  return { lines: Decoration.set(lines, true), bars: RangeSet.of(bars, true) };
}

const changeField = StateField.define<ChangeDecos>({
  create: () => EMPTY_CHANGES,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setChanges)) return e.value ? buildChanges(tr.state.doc, e.value) : EMPTY_CHANGES;
    // Until the next diff (a moment after typing stops), marks move with the text.
    return tr.docChanged ? { lines: value.lines.map(tr.changes), bars: value.bars.map(tr.changes) } : value;
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.lines),
});

const changeGutter = gutter({
  class: "cm-chg-gutter",
  markers: (v) => v.state.field(changeField).bars,
});

/** The editor's text is the same as `saved` (cheap when the lengths differ, as most edits do). */
export function sameText(doc: Text, saved: Text): boolean {
  return doc.length === saved.length && doc.eq(saved);
}

/** The changed span between two versions: common prefix and suffix trimmed off. */
export function changedSpan(prev: string, next: string): { from: number; to: number; insert: string; nextTo: number } | null {
  if (prev === next) return null;
  let a = 0;
  const max = Math.min(prev.length, next.length);
  while (a < max && prev.charCodeAt(a) === next.charCodeAt(a)) a++;
  let b = 0;
  while (b < max - a && prev.charCodeAt(prev.length - 1 - b) === next.charCodeAt(next.length - 1 - b)) b++;
  return { from: a, to: prev.length - b, insert: next.slice(a, next.length - b), nextTo: next.length - b };
}

// ── Editor ───────────────────────────────────────────────────────────────

export interface Editor {
  view: EditorView;
  /** A fresh state for a file (one per tab, so each keeps its own undo history and cursor). */
  createState(name: string, text: string): Promise<EditorState>;
  /**
   * Apply a new on-disk version: only the changed span is replaced (so the view keeps its
   * scroll and cursor) and highlighted for a few seconds. `state` is the tab's state; when it's
   * the one on screen the change goes through the view. Returns the tab's new state and the
   * first changed line, or null when nothing changed.
   */
  applyExternal(state: EditorState, next: string): { state: EditorState; line: number } | null;
  /** Put a file's state on screen. What an agent just changed in it stays lit for a moment. */
  open(state: EditorState): void;
  /** Show which lines differ from the last commit (null: no marks), on the visible document. */
  showChanges(changes: LineChanges | null): void;
  destroy(): void;
}

// A restored draft must save through the current view, even when its
// CodeMirror state was constructed by a previous mount.
type EditorCallbacks = { onSave: () => void; onChange: () => void; onCursor: () => void };
const callbacks = new WeakMap<EditorView, EditorCallbacks>();

export function createEditor(parent: HTMLElement, opts: EditorCallbacks): Editor {
  const listener = EditorView.updateListener.of((u) => {
    if (u.docChanged && !u.transactions.some((tr) => tr.annotation(Transaction.remote))) callbacks.get(u.view)?.onChange();
    if (u.selectionSet || u.docChanged) callbacks.get(u.view)?.onCursor();
  });
  const base = (lang: Extension): Extension[] => [
    lineNumbers(), changeGutter, foldGutter(), highlightActiveLineGutter(), history(), drawSelection(), indentOnInput(), bracketMatching(),
    highlightActiveLine(), highlightSelectionMatches(), EditorState.tabSize.of(2),
    keymap.of([{ key: "Mod-s", preventDefault: true, run: (v) => { callbacks.get(v)?.onSave(); return true; } }, indentWithTab, ...defaultKeymap, ...historyKeymap, ...searchKeymap, ...foldKeymap]),
    theme, syntaxHighlighting(highlight, { fallback: true }), changeField, flashField, listener, new Compartment().of(lang),
  ];
  const view = new EditorView({ parent, state: EditorState.create({ doc: "", extensions: base([]) }) });
  callbacks.set(view, opts);
  let flashTimer = 0;
  const fade = () => {
    clearTimeout(flashTimer);
    flashTimer = window.setTimeout(() => view.dispatch({ effects: flash.of(null) }), 4000);
  };
  return {
    view,
    async createState(name, text) {
      return EditorState.create({ doc: text, extensions: base(await languageFor(name)) });
    },
    applyExternal(state, next) {
      const span = changedSpan(state.doc.toString(), next);
      if (!span) return null;
      const spec = {
        changes: { from: span.from, to: span.to, insert: span.insert },
        effects: flash.of({ from: span.from, to: span.from + span.insert.length }),
        annotations: [Transaction.addToHistory.of(false), Transaction.remote.of(true)],
      };
      let out: EditorState;
      if (view.state === state) {
        view.dispatch(spec);
        out = view.state;
        fade();
      } else {
        out = state.update(spec).state;
      }
      return { state: out, line: out.doc.lineAt(span.from).number };
    },
    open(state) {
      view.setState(state);
      fade();
    },
    showChanges(changes) {
      view.dispatch({ effects: setChanges.of(changes), annotations: Transaction.addToHistory.of(false) });
    },
    destroy() {
      callbacks.delete(view);
      clearTimeout(flashTimer);
      view.destroy();
    },
  };
}

export { EditorView };
export type { EditorState };
