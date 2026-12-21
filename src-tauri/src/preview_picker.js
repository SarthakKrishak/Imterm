// Injected into Termium's preview window before the page's own scripts run (preview.rs).
// Adds a small floating bar: "Pick element", Back, Reload. A picked element is described
// (selector, HTML, key styles, the component and source file when the dev build exposes it)
// and handed to Termium through the page title, prefixed with a per-window key that only this
// closure knows: the page itself has no IPC access, and can't forge a pick without the key.
(() => {
  "use strict";
  const KEY = "__TERMIUM_PICK_KEY__";
  if (window.top !== window || window.__termiumPicker) return;
  Object.defineProperty(window, "__termiumPicker", { value: true });

  const MAX_TITLE = 3800; // Chromium cuts page titles at 4096 characters.
  const STYLE_PROPS = [
    "display", "position", "box-sizing", "width", "height", "margin", "padding", "gap",
    "flex-direction", "justify-content", "align-items", "grid-template-columns",
    "color", "background-color", "background-image", "border", "border-radius", "box-shadow", "opacity",
    "font-family", "font-size", "font-weight", "line-height", "letter-spacing", "text-align", "text-transform",
  ];
  const SKIP = new Set(["none", "normal", "auto", "0px", "rgba(0, 0, 0, 0)", "0px none rgb(0, 0, 0)", "start", "static", "content-box"]);

  let host, root, box, tag, pickBtn;
  let picking = false;
  let current = null;

  function mount() {
    if (host && host.isConnected) return;
    host = document.createElement("termium-preview-bar");
    host.style.cssText = "all: initial; position: fixed; z-index: 2147483647; right: 14px; bottom: 14px;";
    root = host.attachShadow({ mode: "closed" });
    // A constructed stylesheet still applies on pages whose CSP forbids inline <style>.
    const css = `
        .bar { display: flex; gap: 2px; padding: 3px; border-radius: 10px; background: rgba(20,20,20,.92); box-shadow: 0 6px 24px rgba(0,0,0,.35), inset 0 0 0 1px rgba(255,255,255,.12); font: 500 12px/1 "Segoe UI", system-ui, sans-serif; }
        button { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 10px; border-radius: 7px; color: #e6e6e6; }
        button:hover { background: rgba(255,255,255,.1); }
        button.on { background: #6ea8ff; color: #0d0d0d; }
        .box { position: fixed; pointer-events: none; display: none; border: 2px solid #6ea8ff; background: rgba(110,168,255,.12); border-radius: 2px; z-index: 2147483646; }
        .tag { position: fixed; pointer-events: none; display: none; padding: 3px 6px; border-radius: 4px; background: #6ea8ff; color: #0d0d0d; font: 600 11px/1.2 ui-monospace, Consolas, monospace; white-space: nowrap; max-width: 60vw; overflow: hidden; text-overflow: ellipsis; z-index: 2147483647; }`;
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      root.adoptedStyleSheets = [sheet];
    } catch (_) {
      const st = document.createElement("style");
      st.textContent = css;
      root.appendChild(st);
    }
    // Built with DOM calls, not innerHTML, so pages that enforce Trusted Types still get the bar.
    const el = (tagName, cls, text, title) => {
      const n = document.createElement(tagName);
      n.className = cls;
      if (text) n.textContent = text;
      if (title) n.title = title;
      return n;
    };
    box = el("div", "box");
    tag = el("div", "tag");
    const bar = el("div", "bar");
    pickBtn = el("button", "pick", "\u25CE Pick element", "Click an element to send it to your agent (Esc to stop)");
    const back = el("button", "back", "\u2039", "Back");
    const reload = el("button", "reload", "\u27F3", "Reload");
    pickBtn.addEventListener("click", (e) => { e.stopPropagation(); setPicking(!picking); });
    back.addEventListener("click", (e) => { e.stopPropagation(); history.back(); });
    reload.addEventListener("click", (e) => { e.stopPropagation(); location.reload(); });
    bar.append(pickBtn, back, reload);
    root.append(box, tag, bar);
    (document.body || document.documentElement).appendChild(host);
  }

  function inBar(e) {
    return e.composedPath().includes(host);
  }

  function setPicking(on) {
    picking = on;
    pickBtn.classList.toggle("on", on);
    pickBtn.textContent = on ? "Click an element\u2026 (Esc)" : "\u25CE Pick element";
    if (!on) { box.style.display = "none"; tag.style.display = "none"; current = null; }
    document.documentElement.style.cursor = on ? "crosshair" : "";
  }

  function show(el) {
    const r = el.getBoundingClientRect();
    Object.assign(box.style, { display: "block", left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
    tag.textContent = `${describe(el)}  ${Math.round(r.width)}\u00D7${Math.round(r.height)}`;
    const top = r.top > 24 ? r.top - 22 : r.bottom + 4;
    Object.assign(tag.style, { display: "block", left: Math.max(4, r.left) + "px", top: top + "px" });
  }

  function describe(el) {
    let s = el.tagName.toLowerCase();
    if (el.id) s += "#" + el.id;
    const cls = [...el.classList].slice(0, 2);
    if (cls.length) s += "." + cls.join(".");
    return s;
  }

  function selectorOf(el) {
    const esc = (v) => (window.CSS && CSS.escape ? CSS.escape(v) : v);
    if (el.id && document.querySelectorAll("#" + esc(el.id)).length === 1) return "#" + esc(el.id);
    const parts = [];
    let e = el;
    while (e && e.nodeType === 1 && e !== document.documentElement && parts.length < 6) {
      let p = e.tagName.toLowerCase();
      if (e.id) { parts.unshift(p + "#" + esc(e.id)); break; }
      // Generated class names (CSS modules, styled-components\u2026) change between builds.
      const cls = [...e.classList].filter((c) => !/^(css|sc|jsx|svelte|emotion|tw)-|[0-9a-f]{6,}/i.test(c)).slice(0, 2);
      if (cls.length) p += "." + cls.map(esc).join(".");
      const parent = e.parentElement;
      if (parent) {
        const same = [...parent.children].filter((x) => x.tagName === e.tagName);
        if (same.length > 1) p += `:nth-of-type(${same.indexOf(e) + 1})`;
      }
      parts.unshift(p);
      e = parent;
    }
    return parts.join(" > ");
  }

  /** The component that rendered it, and its source file, when a dev build exposes them. */
  function componentOf(el) {
    try {
      const fiberKey = Object.keys(el).find((k) => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"));
      if (fiberKey) {
        let f = el[fiberKey];
        for (let i = 0; f && i < 25; i++, f = f.return) {
          const t = f.type;
          const name = typeof t === "function" ? t.displayName || t.name : t && typeof t === "object" ? t.displayName || (t.render && (t.render.displayName || t.render.name)) : null;
          if (name) {
            const src = f._debugSource || (f._debugInfo && f._debugInfo.source);
            return { name, source: src && src.fileName ? `${src.fileName}:${src.lineNumber || 0}` : null };
          }
        }
      }
      let v = el;
      while (v && !v.__vueParentComponent && !v.__vue__) v = v.parentElement;
      if (v && v.__vueParentComponent) {
        const t = v.__vueParentComponent.type || {};
        return { name: t.name || t.__name || null, source: t.__file || null };
      }
      if (v && v.__vue__) {
        const o = v.__vue__.$options || {};
        return { name: o.name || null, source: o.__file || null };
      }
      let s = el;
      while (s && !s.__svelte_meta) s = s.parentElement;
      if (s && s.__svelte_meta && s.__svelte_meta.loc) {
        const loc = s.__svelte_meta.loc;
        return { name: null, source: `${loc.file}:${(loc.line || 0) + 1}` };
      }
    } catch (_) { /* best effort */ }
    return null;
  }

  function stylesOf(el) {
    const cs = getComputedStyle(el);
    const out = [];
    for (const p of STYLE_PROPS) {
      const v = cs.getPropertyValue(p);
      if (v && !SKIP.has(v)) out.push(`${p}: ${v}`);
    }
    return out.join("; ");
  }

  function send(el) {
    const r = el.getBoundingClientRect();
    const comp = componentOf(el);
    const text = (el.innerText || "").replace(/\s+/g, " ").trim().slice(0, 160);
    const pick = {
      url: location.href.slice(0, 300),
      selector: selectorOf(el).slice(0, 400),
      component: comp && comp.name ? String(comp.name).slice(0, 80) : null,
      source: comp && comp.source ? String(comp.source).slice(-200) : null,
      size: `${Math.round(r.width)}\u00D7${Math.round(r.height)}`,
      text,
      styles: stylesOf(el).slice(0, 900),
      html: "",
    };
    let html = el.outerHTML.replace(/\s+/g, " ");
    const fits = (h) => KEY.length + JSON.stringify({ ...pick, html: h }).length <= MAX_TITLE;
    let n = Math.min(html.length, 1800);
    while (n > 0 && !fits(html.slice(0, n) + "\u2026")) n = Math.floor(n * 0.8);
    pick.html = n >= html.length ? html : html.slice(0, n) + "\u2026";
    const title = KEY + JSON.stringify(pick);
    const before = document.title;
    document.title = title;
    setTimeout(() => { if (document.title === title) document.title = before; }, 120);
  }

  const block = (e) => {
    if (!picking || inBar(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  };

  window.addEventListener("mousemove", (e) => {
    if (!picking || inBar(e)) return;
    const el = e.target;
    if (el && el.nodeType === 1 && el !== current) { current = el; show(el); }
  }, true);
  for (const type of ["mousedown", "mouseup", "pointerdown", "pointerup", "dblclick", "contextmenu"]) {
    window.addEventListener(type, block, true);
  }
  window.addEventListener("click", (e) => {
    if (!picking || inBar(e)) return;
    block(e);
    const el = e.target;
    setPicking(false);
    if (el && el.nodeType === 1) send(el);
  }, true);
  window.addEventListener("keydown", (e) => {
    if (picking && e.key === "Escape") { block(e); setPicking(false); }
  }, true);
  window.addEventListener("scroll", () => { if (picking && current) show(current); }, true);

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount, { once: true });
  else mount();
  // Single-page apps sometimes replace <body>: put the bar back.
  new MutationObserver(() => { if (host && !host.isConnected) mount(); }).observe(document.documentElement, { childList: true });
})();
