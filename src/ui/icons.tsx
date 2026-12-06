// Product-specific marks. Generic UI icons come from lucide-react.
// Every mark is drawn directly at its size: no tiles, no boxes behind icons.
// Agent marks are original, simple glyphs (not vendor logos), coloured per agent.

import { Folder } from "lucide-react";
import { SPACE_COLORS } from "@/lib/util";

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
  aider: "#4fd1c5",
  ollama: "#ededf0",
};

export const agentColor = (id?: string) => (id && AGENT_COLORS[id]) || "#a1a1aa";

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

/** A space's colour, as a small rounded square. */
/** A space's mark: a folder in the space's colour (the sidebar draws a larger one). */
export function SpaceDot({ color, size = 8 }: { color: number; size?: number }) {
  return <Folder className="space-mark" size={Math.round(size * 1.75)} strokeWidth={2.2} style={{ color: SPACE_COLORS[color % SPACE_COLORS.length] }} aria-hidden />;
}

/** Termium logo: a prompt chevron, then an "i" drawn as a block cursor. */
export function Logo({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-label="Termium">
      <rect width="64" height="64" rx="15" fill="#4F5AF2" />
      <path d="M16.5 21.5 28 32 16.5 42.5" fill="none" stroke="#fff" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="38.8" y="14" width="7.4" height="31" rx="2" fill="#fff" />
      <rect x="33" y="22.4" width="19" height="6.4" rx="2" fill="#fff" />
      <rect x="38.8" y="38.6" width="13.4" height="6.4" rx="2" fill="#fff" />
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
