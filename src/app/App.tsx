import { lazy, Suspense, useEffect } from "react";
import { useStore } from "@/state/store";
import { handleKey } from "@/app/keys";
import { TitleBar } from "@/features/titlebar/TitleBar";
import { Sidebar } from "@/features/sidebar/Sidebar";
import { Rail } from "@/features/rail/Rail";
import { Workspace } from "@/features/workspace/Workspace";
import { ChangesPanel } from "@/features/changes/ChangesPanel";
import { InboxPanel } from "@/features/inbox/InboxPanel";
import { ClipboardPanel, ClipPicker } from "@/features/clipboard/ClipboardPanel";
import { Composer } from "@/features/composer/Composer";
import { Overview, PeekCard } from "@/features/overview/Overview";
import { ModelPicker } from "@/features/models/ModelPicker";
import { Onboarding } from "@/features/onboarding/Onboarding";
import { SettingsModal } from "@/features/settings/SettingsModal";
import { Launcher } from "@/features/launcher/Launcher";
import { CompareStart } from "@/features/compare/CompareStart";
import { startPreviewListener } from "@/lib/preview";
import { Palette } from "@/features/palette/Palette";
import { ContextMenu, PromptDialog, Toasts } from "@/features/feedback/Feedback";
import { StatusBar } from "@/features/statusbar/StatusBar";
import { TooltipLayer } from "@/ui/Tooltip";
import { UsagePopup } from "@/features/usage/UsagePopup";
import { DiagnosticsPopup } from "@/features/diagnostics/DiagnosticsPopup";
import { WhatsNew } from "@/features/updates/WhatsNew";

// Loaded the first time it's opened: CodeMirror never costs anything before that.
const CodeView = lazy(() => import("@/features/code/CodeView"));
const Skills = lazy(() => import("@/features/skills/Skills"));

export function App() {
  const ready = useStore((s) => s.ready);
  const sidebar = useStore((s) => s.ui.sidebar);
  const focused = useStore((s) => s.windowFocused);
  const code = useStore((s) => s.ui.code);
  const skills = useStore((s) => s.ui.skills);

  // Picks from the preview window arrive as events, whether or not the status bar is shown.
  useEffect(() => startPreviewListener(), []);

  // Shortcuts when focus isn't inside a terminal (xterm routes its own keys via the registry).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.classList?.contains("xterm-helper-textarea")) return;
      const inField = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT");
      if (inField && !(e.ctrlKey && e.shiftKey && ["p", "h", "m"].includes(e.key.toLowerCase()))) return;
      if (handleKey(e)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("keydown", onKey, true);
    const noMenu = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (!t.closest("input, textarea")) e.preventDefault();
    };
    window.addEventListener("contextmenu", noMenu);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("contextmenu", noMenu);
    };
  }, []);

  return (
    <div className={`app ${focused ? "" : "window-inactive"} ${sidebar ? "" : "no-sidebar"}`}>
      <TitleBar />
      <div className="frame">
        <Rail />
        {sidebar && <Sidebar />}
        <div className="content">
          <div className="work-col">
            {ready ? <Workspace /> : <div className="boot" />}
            <Composer />
            <Overview />
            {skills && <Suspense fallback={null}><Skills /></Suspense>}
          </div>
          {code && <Suspense fallback={null}><CodeView /></Suspense>}
          <ChangesPanel />
          <InboxPanel />
          <ClipboardPanel />
        </div>
      </div>
      <StatusBar />
      <PeekCard />
      <UsagePopup />
      <DiagnosticsPopup />
      <WhatsNew />
      <Launcher />
      <CompareStart />
      <Palette />
      <ClipPicker />
      <SettingsModal />
      <ModelPicker />
      <Onboarding />
      <PromptDialog />
      <ContextMenu />
      <Toasts />
      <TooltipLayer />
    </div>
  );
}
