// File-type icons for the Code view's tree, tabs and Go to file: a lucide glyph tinted by
// language, so a file's kind reads at a glance without a separate icon font.

import {
  File, FileArchive, FileAudio, FileBraces, FileCode, FileCog, FileDiff, FileImage, FileKey, FileLock,
  FileSpreadsheet, FileTerminal, FileText, FileType, FileVideo, type LucideIcon,
} from "lucide-react";

type Kind = { icon: LucideIcon; color: string };

const k = (icon: LucideIcon, color: string): Kind => ({ icon, color });

const TS = k(FileCode, "#3b8eea");
const JS = k(FileCode, "#e8c547");
const REACT = k(FileCode, "#4fc1e9");
const PY = k(FileCode, "#4b8bbe");
const RS = k(FileCode, "#de8a5a");
const GO = k(FileCode, "#4fc3d7");
const C = k(FileCode, "#6f9fd8");
const JAVA = k(FileCode, "#e0723a");
const WEB = k(FileCode, "#e5653b");
const CSS = k(FileCode, "#6d8ff0");
const JSON_ = k(FileBraces, "#d9b44a");
const CONFIG = k(FileCog, "#9aa0ab");
const DOC = k(FileText, "#5fa8e8");
const TEXT = k(FileText, "#9aa0ab");
const SHELL = k(FileTerminal, "#7cc36e");
const IMAGE = k(FileImage, "#b47fe0");
const VIDEO = k(FileVideo, "#e0607e");
const AUDIO = k(FileAudio, "#e0607e");
const ARCHIVE = k(FileArchive, "#c49a5a");
const SHEET = k(FileSpreadsheet, "#4fb37a");
const FONT = k(FileType, "#e06c75");
const LOCK = k(FileLock, "#8a909b");
const KEY = k(FileKey, "#e8c547");
const DIFF = k(FileDiff, "#7cc36e");
const PLAIN = k(File, "var(--fg-4)");

const BY_EXT: Record<string, Kind> = {
  ts: TS, mts: TS, cts: TS, tsx: REACT, jsx: REACT,
  js: JS, mjs: JS, cjs: JS,
  py: PY, pyi: PY, ipynb: PY,
  rs: RS, go: GO,
  c: C, h: C, cpp: C, cc: C, cxx: C, hpp: C, hh: C, cs: k(FileCode, "#9b72d8"),
  java: JAVA, kt: k(FileCode, "#a97bff"), kts: k(FileCode, "#a97bff"), scala: k(FileCode, "#de3423"),
  swift: k(FileCode, "#f05138"), dart: k(FileCode, "#40c4ff"), rb: k(FileCode, "#d9534f"), php: k(FileCode, "#8892bf"),
  lua: k(FileCode, "#5a6fd8"), zig: k(FileCode, "#f7a41d"), ex: k(FileCode, "#9b6fc6"), exs: k(FileCode, "#9b6fc6"),
  html: WEB, htm: WEB, vue: k(FileCode, "#41b883"), svelte: k(FileCode, "#ff3e00"), astro: k(FileCode, "#ff5d01"),
  css: CSS, scss: k(FileCode, "#cd6799"), sass: k(FileCode, "#cd6799"), less: CSS,
  json: JSON_, jsonc: JSON_, json5: JSON_,
  yml: CONFIG, yaml: CONFIG, toml: CONFIG, ini: CONFIG, cfg: CONFIG, conf: CONFIG, xml: k(FileCode, "#e5653b"), env: KEY,
  md: DOC, mdx: DOC, rst: DOC, txt: TEXT, log: TEXT, pdf: k(FileText, "#e05252"), doc: DOC, docx: DOC,
  sql: k(FileCode, "#e3a14b"), graphql: k(FileCode, "#e535ab"), gql: k(FileCode, "#e535ab"), prisma: k(FileCode, "#5a67d8"),
  sh: SHELL, bash: SHELL, zsh: SHELL, fish: SHELL, ps1: k(FileTerminal, "#5391fe"), psm1: k(FileTerminal, "#5391fe"), bat: SHELL, cmd: SHELL,
  png: IMAGE, jpg: IMAGE, jpeg: IMAGE, gif: IMAGE, webp: IMAGE, bmp: IMAGE, ico: IMAGE, svg: k(FileImage, "#f0a03a"), avif: IMAGE,
  mp4: VIDEO, mov: VIDEO, webm: VIDEO, mkv: VIDEO, avi: VIDEO,
  mp3: AUDIO, wav: AUDIO, ogg: AUDIO, flac: AUDIO, m4a: AUDIO,
  zip: ARCHIVE, tar: ARCHIVE, gz: ARCHIVE, tgz: ARCHIVE, "7z": ARCHIVE, rar: ARCHIVE, xz: ARCHIVE,
  csv: SHEET, tsv: SHEET, xlsx: SHEET, xls: SHEET,
  ttf: FONT, otf: FONT, woff: FONT, woff2: FONT,
  lock: LOCK, pem: KEY, key: KEY, crt: KEY,
  diff: DIFF, patch: DIFF,
};

const BY_NAME: Record<string, Kind> = {
  "package.json": k(FileBraces, "#7cc36e"),
  "tsconfig.json": k(FileCog, "#3b8eea"),
  "cargo.toml": k(FileCog, "#de8a5a"),
  "dockerfile": k(FileCog, "#2496ed"),
  "makefile": k(FileTerminal, "#e3a14b"),
  "license": k(FileText, "#e8c547"),
  "readme.md": k(FileText, "#5fa8e8"),
  ".gitignore": k(FileCog, "#e5653b"),
  ".gitattributes": k(FileCog, "#e5653b"),
  ".editorconfig": CONFIG,
  ".npmrc": CONFIG,
  ".prettierrc": CONFIG,
  "pnpm-lock.yaml": LOCK,
  "yarn.lock": LOCK,
  "package-lock.json": LOCK,
  "cargo.lock": LOCK,
};

export function fileKind(name: string): Kind {
  const n = name.toLowerCase();
  const exact = BY_NAME[n];
  if (exact) return exact;
  if (n.startsWith(".env")) return KEY;
  if (n.startsWith("dockerfile")) return BY_NAME.dockerfile;
  const dot = n.lastIndexOf(".");
  return (dot > 0 || (dot === 0 && n.length > 1) ? BY_EXT[n.slice(dot + 1)] : undefined) ?? PLAIN;
}

export function FileIcon({ name, size = 14, className = "" }: { name: string; size?: number; className?: string }) {
  const { icon: Icon, color } = fileKind(name);
  return <Icon size={size} className={`cv-file-icon ${className}`} style={{ color }} aria-hidden />;
}
