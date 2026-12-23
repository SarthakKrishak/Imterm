// Product-specific marks. Generic UI icons come from lucide-react.
// Every mark is drawn directly at its size: no tiles, no boxes behind icons.
// Agents and shells show their makers' own logos (src/assets/brands, see NOTICE.txt there).

import { useId } from "react";
import { Folder } from "lucide-react";
import { colorOf } from "@/lib/util";

const AGENT_COLORS: Record<string, string> = {
  claude: "#e8845c",
  codex: "#a3a4ff",
  gemini: "#6aa6ff",
  antigravity: "#3ecf8e",
  opencode: "#d4d4d8",
  copilot: "#b99bff",
  cursor: "#d4d4d8",
  qwen: "#8794ff",
  pi: "#f6f6f6",
  amp: "#f34e3f",
  droid: "#f5a524",
  kimi: "#5b9dff",
  kiro: "#9f7aea",
  cline: "#d4d4d8",
  kilo: "#f8f675",
  auggie: "#3ecf8e",
  crush: "#ff6eb4",
  muse: "#4c9bff",
  grok: "#ececef",
  dsh: "#6f8cff",
  deepcode: "#6f8cff",
  codewhale: "#5cc4e8",
  vibe: "#ff8a3d",
  goose: "#d9d9de",
  hermes: "#e0b84c",
  continue: "#c9c9d1",
  qoder: "#4fd58a",
  codebuddy: "#7f9bff",
  freebuff: "#a5e05a",
  aider: "#4fd1c5",
  ollama: "#ededf0",
};

export const agentColor = (id?: string) => (id && AGENT_COLORS[id]) || "#a1a1aa";

const BRANDS = import.meta.glob("../assets/brands/*.svg", { eager: true, query: "?url", import: "default" }) as Record<string, string>;
const brand = (file: string) => BRANDS[`../assets/brands/${file}.svg`];
const BrandImg = ({ src, size }: { src: string; size: number }) => (
  <img src={src} width={size} height={size} alt="" draggable={false} style={{ display: "block", flexShrink: 0 }} />
);

/** The address of an agent's logo file. */
export const agentLogo = (id: string) => brand(`agent-${id}`) ?? "";

export function AgentGlyph({ id, size = 16 }: { id?: string; size?: number }) {
  const logo = id ? brand(`agent-${id}`) : undefined;
  if (logo) return <BrandImg src={logo} size={size} />;
  // An agent you added yourself.
  const c = agentColor(id);
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden>
      <circle cx="8" cy="8" r="5.6" fill="none" stroke={c} strokeWidth="1.4" />
      <circle cx="8" cy="8" r="2" fill={c} />
    </svg>
  );
}


const DISTROS = ["ubuntu", "debian", "kalilinux", "archlinux", "opensuse", "fedora", "alpinelinux"];

/** Shell mark: PowerShell's blue tile, cmd's console, the Git logo, the WSL distro's logo. */
export function ShellGlyph({ kind, name, size = 16 }: { kind?: string; name?: string; size?: number }) {
  if (kind === "gitbash") return <BrandImg src={brand("shell-git")} size={size} />;
  if (kind === "wsl") {
    const n = (name ?? "").toLowerCase().replace(/[^a-z]/g, "");
    const d = DISTROS.find((x) => n.startsWith(x.replace("linux", "")) || n.startsWith(x));
    return <BrandImg src={brand(`shell-${d ?? "linux"}`)} size={size} />;
  }
  if (kind === "ssh") {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" aria-hidden>
        <rect x="1.9" y="2.4" width="12.2" height="4.7" rx="1.5" />
        <rect x="1.9" y="8.9" width="12.2" height="4.7" rx="1.5" />
        <path d="M4.6 4.75h.01M4.6 11.25h.01M8.6 4.75h3M8.6 11.25h3" />
      </svg>
    );
  }
  if (kind === "cmd") {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden>
        <rect x="0.5" y="1.5" width="15" height="13" rx="2.5" fill="#0c0c0c" stroke="#6b6b73" />
        <text x="8" y="11" textAnchor="middle" fill="#e6e6e6" style={{ font: "700 6.4px var(--mono)" }}>C:</text>
      </svg>
    );
  }
  const bg = kind === "pwsh" ? "#2c3e5c" : "#2671be";
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden>
      <path d="M3.2 1.5h12L12.8 14.5H.8z" fill={bg} />
      <path d="m4.6 5 3.1 3-3.9 3M7.8 11.2h3.4" fill="none" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** A space's mark: a folder in the space's colour (the sidebar draws a larger one). */
export function SpaceDot({ color, size = 8 }: { color: number; size?: number }) {
  return <Folder className="space-mark" size={Math.round(size * 1.75)} strokeWidth={2.2} style={{ color: colorOf(color) ?? "var(--fg-3)" }} aria-hidden />;
}

/** Termium logo: a prompt chevron, then an "i" drawn as a block cursor. */
/**
 * The Termium mark (the same drawing as src-tauri/icons/source.svg): a "T" whose stem is a
 * terminal's block cursor, with the orange light that means an agent needs you, on a graphite
 * tile. Gradient ids are per instance, so several marks on one screen don't share them.
 */
export function Logo({ size = 18 }: { size?: number }) {
  const id = useId().replace(/:/g, "");
  const u = (n: string) => `url(#${id}-${n})`;
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label="Termium">
      <defs>
        <linearGradient id={`${id}-tile`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#303035" /><stop offset="1" stopColor="#0b0b0d" /></linearGradient>
        <linearGradient id={`${id}-sheen`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity=".14" /><stop offset=".45" stopColor="#fff" stopOpacity="0" /></linearGradient>
        <linearGradient id={`${id}-glyph`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" /><stop offset="1" stopColor="#c8c8d0" /></linearGradient>
        <linearGradient id={`${id}-ember`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#ffb582" /><stop offset="1" stopColor="#ee5a22" /></linearGradient>
        <radialGradient id={`${id}-glow`}><stop offset="0" stopColor="#ff7a3d" stopOpacity=".45" /><stop offset="1" stopColor="#ff7a3d" stopOpacity="0" /></radialGradient>
      </defs>
      <rect width="64" height="64" rx="15" fill={u("tile")} />
      <rect width="64" height="64" rx="15" fill={u("sheen")} />
      <rect x=".75" y=".75" width="62.5" height="62.5" rx="14.25" fill="none" stroke="#fff" strokeOpacity=".14" strokeWidth="1.5" />
      <rect x="13.5" y="17" width="26.5" height="7.5" rx="3.75" fill={u("glyph")} />
      <rect x="21" y="28" width="11.5" height="20.5" rx="3" fill={u("glyph")} />
      <circle cx="46.5" cy="20.75" r="9" fill={u("glow")} />
      <circle cx="46.5" cy="20.75" r="4.6" fill={u("ember")} />
    </svg>
  );
}

// Windows 11 caption glyphs (Segoe Fluent style, 10px)
export const WinMin = () => <svg width="10" height="10" viewBox="0 0 10 10"><path d="M0 5h10" stroke="currentColor" strokeWidth="1" /></svg>;
export const WinMax = () => <svg width="10" height="10" viewBox="0 0 10 10"><rect x="0.5" y="0.5" width="9" height="9" rx="1.5" stroke="currentColor" fill="none" strokeWidth="1" /></svg>;
export const WinRestore = () => (
  <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1">
    <rect x="0.5" y="2.5" width="7" height="7" rx="1.2" /><path d="M2.5 2.5V1.8c0-.7.6-1.3 1.3-1.3h4.4c.7 0 1.3.6 1.3 1.3v4.4c0 .7-.6 1.3-1.3 1.3H7.5" />
  </svg>
);
export const WinClose = () => <svg width="10" height="10" viewBox="0 0 10 10"><path d="M0 0l10 10M10 0 0 10" stroke="currentColor" strokeWidth="1" /></svg>;
