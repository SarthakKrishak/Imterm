// Vendored from Glyph (packages/core/src/highlight.ts) by scripts/sync-glyph.mjs. Edit it in Glyph, then re-sync.
// @ts-nocheck
/**
 * A tiny, dependency-free syntax highlighter.
 *
 * Not a full parser: it is a fast, line-oriented tokenizer that is "right
 * enough" for code shown in a terminal (and on the docs site). Supports
 * TypeScript/JavaScript (+JSX), JSON, Bash, Python and CSS.
 */
import type { SyntaxColors } from './theme.js';

export type TokenType = keyof SyntaxColors;

export interface Token {
  type: TokenType;
  text: string;
}

type Rule = [RegExp, TokenType | ((match: string, line: string, at: number) => TokenType)];

const kw = (words: string) => new RegExp(`\\b(?:${words.trim().split(/\s+/).join('|')})\\b`, 'y');

const JS_KEYWORDS = kw(`
  import export from default as const let var function return if else for while do switch case break continue
  new class extends implements interface type enum namespace declare public private protected readonly static
  async await yield try catch finally throw typeof instanceof in of keyof satisfies void delete this super
  true false null undefined`);

const tsRules: Rule[] = [
  [/\/\/.*/y, 'comment'],
  [/\/\*.*?(?:\*\/|$)/y, 'comment'],
  [/"(?:\\.|[^"\\])*"?/y, 'string'],
  [/'(?:\\.|[^'\\])*'?/y, 'string'],
  [/`(?:\\.|[^`\\])*`?/y, 'string'],
  [/\b(?:0[xob][\da-f_]+|\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?n?)\b/iy, 'number'],
  [JS_KEYWORDS, 'keyword'],
  [/(?<=<\/?)[A-Za-z][\w.]*/y, 'type'],
  [/[A-Z][A-Za-z0-9_]*\b/y, 'type'],
  [/[a-zA-Z_$][\w$]*(?=\s*(?:<[^>]*>)?\s*\()/y, 'function'],
  [/(?<=\.)[a-zA-Z_$][\w$]*/y, 'property'],
  [/[a-zA-Z_$][\w$]*(?=\s*\??:(?!:))/y, 'property'],
  [/[a-zA-Z_$][\w$]*/y, 'plain'],
  [/=>|[=+\-*/%!<>&|^~?:]+/y, 'operator'],
  [/[{}()[\];,.]/y, 'punctuation'],
];

const jsonRules: Rule[] = [
  [/"(?:\\.|[^"\\])*"?(?=\s*:)/y, 'property'],
  [/"(?:\\.|[^"\\])*"?/y, 'string'],
  [/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/iy, 'number'],
  [/\b(?:true|false|null)\b/y, 'keyword'],
  [/[{}[\],:]/y, 'punctuation'],
];

const bashRules: Rule[] = [
  [/(?:^|(?<=\s))#.*/y, 'comment'],
  [/"(?:\\.|[^"\\])*"?/y, 'string'],
  [/'[^']*'?/y, 'string'],
  [/\$\{[^}]*\}|\$[\w@#?*!-]+/y, 'type'],
  [kw('if then else elif fi for in do done while until case esac function return export local source alias sudo'), 'keyword'],
  [/(?<=(?:^|[|;&]\s*|\$\s|>\s))[\w./@-]+/y, 'function'],
  [/(?<=\s)--?[\w-]+(?:=)?/y, 'property'],
  [/\b\d+\b/y, 'number'],
  [/[|&;<>]+|&&|\|\|/y, 'operator'],
  [/[\w./@:~-]+/y, 'plain'],
];

const pythonRules: Rule[] = [
  [/#.*/y, 'comment'],
  [/[rbfu]*"""[^]*?(?:"""|$)|[rbfu]*'''[^]*?(?:'''|$)/iy, 'string'],
  [/[rbfu]*"(?:\\.|[^"\\])*"?|[rbfu]*'(?:\\.|[^'\\])*'?/iy, 'string'],
  [/@[\w.]+/y, 'function'],
  [/\b\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?j?\b/iy, 'number'],
  [kw('def class return if elif else for while in not and or is import from as with try except finally raise pass break continue lambda yield async await global nonlocal True False None self'), 'keyword'],
  [/[A-Z][A-Za-z0-9_]*\b/y, 'type'],
  [/[a-zA-Z_]\w*(?=\s*\()/y, 'function'],
  [/(?<=\.)[a-zA-Z_]\w*/y, 'property'],
  [/[a-zA-Z_]\w*/y, 'plain'],
  [/[=+\-*/%!<>&|^~:]+/y, 'operator'],
  [/[{}()[\];,.]/y, 'punctuation'],
];

const cssRules: Rule[] = [
  [/\/\*.*?(?:\*\/|$)/y, 'comment'],
  [/"(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?/y, 'string'],
  [/#[\da-f]{3,8}\b/iy, 'number'],
  [/-?\d+(?:\.\d+)?(?:px|rem|em|%|vh|vw|s|ms|deg|fr)?/y, 'number'],
  [/[\w-]+(?=\s*:)/y, 'property'],
  [/[.#]?[\w-]+(?=[^;{}]*\{)/y, 'type'],
  [/[\w-]+(?=\()/y, 'function'],
  [/@[\w-]+|!important/y, 'keyword'],
  [/[\w-]+/y, 'plain'],
  [/[{}();:,>+~*]/y, 'punctuation'],
];

const languages: Record<string, Rule[]> = { ts: tsRules, json: jsonRules, bash: bashRules, python: pythonRules, css: cssRules };

const aliases: Record<string, string> = {
  typescript: 'ts', javascript: 'ts', js: 'ts', jsx: 'ts', tsx: 'ts', mjs: 'ts', cjs: 'ts',
  sh: 'bash', shell: 'bash', zsh: 'bash', console: 'bash', terminal: 'bash',
  py: 'python', jsonc: 'json', scss: 'css',
};

export function resolveLanguage(lang: string | undefined): string | undefined {
  if (!lang) return undefined;
  const l = lang.toLowerCase();
  const key = aliases[l] ?? l;
  return key in languages ? key : undefined;
}

function tokenizeLine(line: string, rules: Rule[], state: { block: boolean }): Token[] {
  const out: Token[] = [];
  const push = (type: TokenType, text: string) => {
    const last = out.at(-1);
    if (last && last.type === type) last.text += text;
    else out.push({ type, text });
  };
  let i = 0;
  if (state.block) {
    const end = line.indexOf('*/');
    if (end === -1) return [{ type: 'comment', text: line }];
    push('comment', line.slice(0, end + 2));
    i = end + 2;
    state.block = false;
  }
  outer: while (i < line.length) {
    const ws = /\s+/y;
    ws.lastIndex = i;
    const w = ws.exec(line);
    if (w) {
      push('plain', w[0]);
      i += w[0].length;
      continue;
    }
    for (const [re, type] of rules) {
      re.lastIndex = i;
      const m = re.exec(line);
      if (m && m[0].length > 0) {
        const t = typeof type === 'function' ? type(m[0], line, i) : type;
        push(t, m[0]);
        if (t === 'comment' && m[0].startsWith('/*') && !m[0].endsWith('*/')) state.block = true;
        i += m[0].length;
        continue outer;
      }
    }
    push('plain', line[i]!);
    i++;
  }
  return out;
}

/** Tokenize source into lines of tokens. Unknown languages yield plain text. */
export function highlight(code: string, lang?: string): Token[][] {
  const lines = code.replace(/\r\n/g, '\n').replace(/\t/g, '  ').split('\n');
  const key = resolveLanguage(lang);
  if (!key) return lines.map((l) => (l ? [{ type: 'plain', text: l }] : []));
  const rules = languages[key]!;
  const state = { block: false };
  return lines.map((l) => tokenizeLine(l, rules, state));
}
