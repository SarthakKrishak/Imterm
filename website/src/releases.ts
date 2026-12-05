// Stylesheets are linked from releases/index.html so the first paint is already styled.
// The list itself is plain HTML, written at build time from src/releases.json (vite.config.ts).
import { initTheme, initTopLinks } from "./theme";
import { initSketches } from "./sketch";

initTheme();
initTopLinks();
initSketches();
