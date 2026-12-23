import { lazy, Suspense, useEffect, type ComponentType } from "react";
import { useStore, type UiState } from "@/state/store";
import { handleKey } from "@/app/keys";
import { TitleBar } from "@/features/titlebar/TitleBar";
import { Sidebar } from "@/features/sidebar/Sidebar";
import { Rail } from "@/features/rail/Rail";
import { Workspace } from "@/features/workspace/Workspace";
import { InboxPanel } from "@/features/inbox/InboxPanel";
import { ClipboardPanel, ClipPicker } from "@/features/clipboard/ClipboardPanel";
import { Composer } from "@/features/composer/Composer";
import { Overview, PeekCard } from "@/features/overview/Overview";
import { Launcher } from "@/features/launcher/Launcher";
import { startPreviewListener } from "@/lib/preview";
import { Palette } from "@/features/palette/Palette";
import { ContextMenu, PromptDialog, Toasts } from "@/features/feedback/Feedback";
import { StatusBar } from "@/features/statusbar/StatusBar";
import { TooltipLayer } from "@/ui/Tooltip";

/**
 * A screen loaded the first time it's opened: until then its code isn't read, compiled or kept in
 * memory (for the Code view that includes CodeMirror). Nothing here is on screen at start.
 */
function onDemand(open: (ui: UiState) => boolean, load: () => Promise<{ default: ComponentType }>) {
  const Screen = lazy(load);
  return function OnDemand() {
    const show = useStore((s) => open(s.ui));
    return show ? <Suspense fallback={null}><Screen /></Suspense> : null;
  };
}
const CodeView = onDemand((ui) => ui.code, () => import("@/features/code/CodeView"));
const Skills = onDemand((ui) => ui.skills, () => import("@/features/skills/Skills"));
const ChangesPanel = onDemand((ui) => ui.changes, () => import("@/features/changes/ChangesPanel").then((m) => ({ default: m.ChangesPanel })));
const SettingsModal = onDemand((ui) => ui.settings, () => import("@/features/settings/SettingsModal").then((m) => ({ default: m.SettingsModal })));
const ModelPicker = onDemand((ui) => ui.modelPicker, () => import("@/features/models/ModelPicker").then((m) => ({ default: m.ModelPicker })));
const Onboarding = onDemand((ui) => ui.onboarding, () => import("@/features/onboarding/Onboarding").then((m) => ({ default: m.Onboarding })));
const CompareStart = onDemand((ui) => ui.compareStart != null, () => import("@/features/compare/CompareStart").then((m) => ({ default: m.CompareStart })));
const UsagePopup = onDemand((ui) => ui.usage, () => import("@/features/usage/UsagePopup").then((m) => ({ default: m.UsagePopup })));
const DiagnosticsPopup = onDemand((ui) => ui.diagnostics, () => import("@/features/diagnostics/DiagnosticsPopup").then((m) => ({ default: m.DiagnosticsPopup })));
const WhatsNew = onDemand((ui) => ui.whatsNew, () => import("@/features/updates/WhatsNew").then((m) => ({ default: m.WhatsNew })));

export function App() {
  const ready = useStore((s) => s.ready);
  const sidebar = useStore((s) => s.ui.sidebar);
  const focused = useStore((s) => s.windowFocused);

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
            <Skills />
          </div>
          <CodeView />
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
