// Product-specific marks. Generic UI icons come from lucide-react.
// Every mark is drawn directly at its size: no tiles, no boxes behind icons.
// Agent marks are original, simple glyphs (not vendor logos), coloured per agent.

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

/** Two letters for agents whose logo Termium doesn't ship. */
const AGENT_LETTERS: Record<string, string> = {
  muse: "Mu", grok: "Gk", dsh: "Ds", deepcode: "Dc", codewhale: "Cw", vibe: "Vi",
  goose: "Go", hermes: "He", continue: "Cn", qoder: "Qo", codebuddy: "Cb", freebuff: "Fb",
};

const BRANDS = import.meta.glob("../assets/brands/*.svg", { eager: true, query: "?url", import: "default" }) as Record<string, string>;
const brand = (file: string) => BRANDS[`../assets/brands/${file}.svg`];
const BrandImg = ({ src, size }: { src: string; size: number }) => (
  <img src={src} width={size} height={size} alt="" draggable={false} style={{ display: "block", flexShrink: 0 }} />
);

export function AgentGlyph({ id, size = 16 }: { id?: string; size?: number }) {
  const logo = id ? brand(`agent-${id}`) : undefined;
  if (logo) return <BrandImg src={logo} size={size} />;
  return <DrawnAgentGlyph id={id} size={size} />;
}

function DrawnAgentGlyph({ id, size = 16 }: { id?: string; size?: number }) {
  const c = agentColor(id);
  const s = size;
  switch (id) {
    case "claude":
      return (
        <svg width={s} height={s} viewBox="0 0 16 16" aria-hidden>
          <g stroke={c} strokeWidth="1.7" strokeLinecap="round">
            <path d="M8 2v12M2 8h12M3.8 3.8l8.4 8.4M12.2 3.8l-8.4 8.4" />
          </g>
        </svg>
      );
    case "codex":
      return (
        <svg width={s} height={s} viewBox="0 0 16 16" aria-hidden>
          <path d="M8 1.6 13.6 4.8v6.4L8 14.4 2.4 11.2V4.8z" fill="none" stroke={c} strokeWidth="1.4" strokeLinejoin="round" />
          <path d="m5.6 6.4 1.8 1.6-1.8 1.6M8.9 9.7h1.8" stroke={c} strokeWidth="1.4" strokeLinecap="round" fill="none" />
        </svg>
      );
    case "gemini":
      return (
        <svg width={s} height={s} viewBox="0 0 16 16" aria-hidden>
          <path d="M8 1.3C8.6 5.1 10.9 7.4 14.7 8 10.9 8.6 8.6 10.9 8 14.7 7.4 10.9 5.1 8.6 1.3 8 5.1 7.4 7.4 5.1 8 1.3z" fill={c} />
        </svg>
      );
    case "antigravity":
      return (
        <svg width={s} height={s} viewBox="0 0 16 16" aria-hidden>
          <path d="M8 2.3 13.8 13.2H2.2z" fill="none" stroke={c} strokeWidth="1.4" strokeLinejoin="round" />
          <circle cx="8" cy="9.6" r="1.5" fill={c} />
        </svg>
      );
    case "opencode":
      return (
        <svg width={s} height={s} viewBox="0 0 16 16" aria-hidden>
          <rect x="2.2" y="2.2" width="11.6" height="11.6" rx="2.8" fill="none" stroke={c} strokeWidth="1.4" />
          <path d="M6.2 6.2 4.8 8l1.4 1.8M9.8 6.2 11.2 8 9.8 9.8" stroke={c} strokeWidth="1.4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "copilot":
      return (
        <svg width={s} height={s} viewBox="0 0 16 16" aria-hidden>
          <rect x="1.8" y="3.8" width="12.4" height="9.4" rx="4.2" fill="none" stroke={c} strokeWidth="1.4" />
          <circle cx="6" cy="8.5" r="1.15" fill={c} />
          <circle cx="10" cy="8.5" r="1.15" fill={c} />
        </svg>
      );
    case "cursor":
      return (
        <svg width={s} height={s} viewBox="0 0 16 16" aria-hidden>
          <path d="M3.2 2.6 12.8 7 8.6 8.6 7 12.8z" fill="none" stroke={c} strokeWidth="1.4" strokeLinejoin="round" />
        </svg>
      );
    default:
      if (id && AGENT_LETTERS[id]) {
        return (
          <svg width={s} height={s} viewBox="0 0 16 16" aria-hidden>
            <rect x="0.6" y="0.6" width="14.8" height="14.8" rx="4" fill={c} fillOpacity="0.16" stroke={c} strokeOpacity="0.45" strokeWidth="0.8" />
            <text x="8" y="10.9" textAnchor="middle" fill={c} style={{ font: "650 8px var(--font)", letterSpacing: "-0.03em" }}>{AGENT_LETTERS[id]}</text>
          </svg>
        );
      }
      return (
        <svg width={s} height={s} viewBox="0 0 16 16" aria-hidden>
          <circle cx="8" cy="8" r="5.6" fill="none" stroke={c} strokeWidth="1.4" />
          <circle cx="8" cy="8" r="2" fill={c} />
        </svg>
      );
  }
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
