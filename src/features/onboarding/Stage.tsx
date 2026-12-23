// The picture beside the setup steps: Termium at work, in the theme picked so far. Plain markup,
// drawn once per choice; nothing in it runs.
import { Folder } from "lucide-react";
import { useStore } from "@/state/store";
import { themeById } from "@/lib/themes";
import { AgentGlyph, Logo } from "@/ui/icons";
import { Status } from "@/ui/primitives";

export function Stage({ step }: { step: number }) {
  const theme = themeById(useStore((s) => s.settings.theme));
  const c = theme.term;
  const dim = { color: c.brightBlack };
  return (
    <div className="ob-stage" aria-hidden="true">
      <div className="mock">
        <div className="mock-bar">
          <Logo size={15} /><b>Termium</b>
          <span className="mock-tab on"><AgentGlyph id="claude" size={12} />Checkout flow</span>
          <span className="mock-tab"><AgentGlyph id="codex" size={12} />Rate limits</span>
        </div>
        <div className="mock-body">
          <div className="mock-side">
            <div className="mock-space"><Folder size={13} />storefront</div>
            <div className="mock-agent on"><AgentGlyph id="claude" size={13} /><span>Checkout flow</span><Status state="needs_you" size={6} /></div>
            <div className="mock-agent"><AgentGlyph id="gemini" size={13} /><span>Fix flaky tests</span><Status state="done" size={6} /></div>
            <div className="mock-space"><Folder size={13} />api</div>
            <div className="mock-agent"><AgentGlyph id="codex" size={13} /><span>Rate limits</span><Status state="idle" size={6} /></div>
          </div>
          <div className="mock-panes" style={{ color: c.foreground }}>
            <div className={`mock-pane ${step === 2 ? "needs" : ""} ${theme.light ? "theme-light" : ""}`}>
              <header><AgentGlyph id="claude" size={13} />Claude Code<span style={{ color: "var(--st-needs-text)" }}>Needs input</span></header>
              <pre>
                <span style={{ color: c.green }}>{">"}</span>{" add a promo code field to checkout\n\n"}
                <span style={{ color: c.magenta }}>●</span>{" Update("}<span style={{ color: c.cyan }}>Checkout.tsx</span>{")\n"}
                <span style={{ color: c.green }}>{"  + <PromoField onApply={apply} />\n"}</span>
                <span style={{ color: c.red }}>{"  - <Total value={total} />\n"}</span>
                <span style={{ color: c.green }}>{"  + <Total value={total - off} />\n\n"}</span>
                <span style={{ color: c.magenta }}>●</span>{" Bash("}<span style={{ color: c.cyan }}>npm test</span>{")\n"}
                <span style={dim}>{"  42 passed in 3.1 s\n\n"}</span>
                <span style={{ color: c.yellow }}>{"Run the migration now?\n"}</span>
                <span style={{ color: c.blue }}>{"> 1. Yes\n"}</span>{"  2. No, tell me more\n"}
              </pre>
            </div>
            <div className={`mock-pane ${theme.light ? "theme-light" : ""}`}>
              <header><AgentGlyph id="codex" size={13} />Codex<span style={{ color: "var(--fg-3)" }}>Idle</span></header>
              <pre>
                <span style={{ color: c.green }}>{">"}</span>{" limit login attempts per IP\n\n"}
                <span style={dim}>{"Read middleware/auth.ts\nRead lib/redis.ts\n\n"}</span>
                {"Added a sliding window of "}<span style={{ color: c.yellow }}>10</span>{" tries\nper minute, stored in Redis.\n\n"}
                <span style={{ color: c.green }}>{"+ export const loginLimit =\n+   slidingWindow(10, \"1 m\")\n\n"}</span>
                <span style={{ color: c.blue }}>{"2 files changed\n"}</span>
              </pre>
            </div>
          </div>
        </div>
      </div>
      {step === 2 && (
        <div className="mock-toast">
          <Logo size={28} />
          <div><b>Claude Code needs input</b><span>Checkout flow: Run the migration now?</span></div>
        </div>
      )}
    </div>
  );
}
