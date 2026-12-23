import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { App } from "@/app/App";
import { boot } from "@/state/actions";
import { useStore } from "@/state/store";
import { focus as focusPane } from "@/terminal/registry";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "@/styles/index.css";

createRoot(document.getElementById("root")!).render(<App />);
// Tell the startup watchdog (lib.rs) the page is alive.
invoke("page_ready").catch(() => {});

// Agents are watched while Termium is minimized: keep the page from being frozen
// (a held Web Lock opts out of Chromium freezing).
navigator.locks?.request("termium-keepalive", () => new Promise<never>(() => {})).catch(() => {});

// Show the window only after the first paint → no white flash on startup.
// Once: a second call would pull the window, and the keyboard, back from wherever you went.
let shown = false;
const show = () => {
  if (shown) return;
  shown = true;
  getCurrentWindow()
    .show()
    .then(() => getCurrentWindow().setFocus())
    .catch(() => {})
    .finally(() => {
      const id = useStore.getState().focusedPaneId;
      if (id) setTimeout(() => focusPane(id), 50);
    });
};
// Terminal cell metrics are measured when xterm opens, so the bundled fonts must be
// ready first (otherwise the grid is sized for a fallback font).
const fontsReady = Promise.race([
  Promise.all([
    document.fonts.load('400 13px "JetBrains Mono Variable"'),
    document.fonts.load('600 13px "JetBrains Mono Variable"'),
    document.fonts.load('400 13px "Inter Variable"'),
  ]),
  new Promise((r) => setTimeout(r, 1500)),
]).catch(() => {});

boot(fontsReady)
  .catch((e) => console.error("boot failed", e))
  .finally(() => requestAnimationFrame(() => requestAnimationFrame(show)));
// Safety net: never leave the window hidden.
setTimeout(show, 2500);

// Dev-only hook for automated UI tests (never present in release builds).
if (import.meta.env.MODE === "development") {
  Promise.all([import("@/state/store"), import("@/terminal/registry"), import("@/state/actions")]).then(([store, reg, actions]) => {
    (window as unknown as Record<string, unknown>).__termium = { store, reg, actions };
  });
}
