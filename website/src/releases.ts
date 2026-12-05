// Stylesheets are linked from releases/index.html so the first paint is already styled.
// The list itself is plain HTML, written at build time from src/releases.json (vite.config.ts).
import { initDownloadCount, initTheme, initTopLinks } from "./theme";
import { initSmoothScroll } from "./smooth";
import { initSketches } from "./sketch";

initTheme();
initSmoothScroll();
initTopLinks();
initDownloadCount();
initSketches();
