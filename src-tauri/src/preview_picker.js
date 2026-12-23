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
  const TITLE_MS = 250; // Long enough for Termium to read it, even when the PC is busy.
  const STYLE_PROPS = [
    "display", "position", "box-sizing", "width", "height", "margin", "padding", "gap",
    "flex-direction", "justify-content", "align-items", "grid-template-columns",
    "color", "background-color", "background-image", "border", "border-radius", "box-shadow", "opacity",
    "font-family", "font-size", "font-weight", "line-height", "letter-spacing", "text-align", "text-transform",
  ];
  const SKIP = new Set(["none", "normal", "auto", "0px", "rgba(0, 0, 0, 0)", "0px none rgb(0, 0, 0)", "start", "static", "content-box"]);
  const ICONS = {
    pick: "M7.6 2.5H5A2.5 2.5 0 0 0 2.5 5v6A2.5 2.5 0 0 0 5 13.5h1.6M13.5 6.2V5A2.5 2.5 0 0 0 11 2.5h-.6M8 8l5.6 2-2.5 1.1L10 13.6z",
    back: "M9.8 3.5 5.3 8l4.5 4.5",
    reload: "M13 8a5 5 0 1 1-1.5-3.6M13 2.6v2.6h-2.6",
  };

  let host, root, shield, box, tag, pickBtn, pickLabel;
  let picking = false;
  let current = null;

  function build() {
    host = document.createElement("termium-preview-bar");
    // Every property that a popover, or a page rule such as `* { … }`, could change is set here.
    host.style.cssText = "all: initial; display: block; position: fixed; inset: auto 16px 16px auto; z-index: 2147483647; width: auto; height: auto; margin: 0; padding: 0; border: 0; background: none; overflow: visible;";
    // A popover is drawn above everything, whatever z-index the page uses.
    try { host.popover = "manual"; } catch (_) { /* older engine: z-index alone */ }
    root = host.attachShadow({ mode: "closed" });
    // A constructed stylesheet still applies on pages whose CSP forbids inline <style>.
    const css = `
        .bar { position: relative; z-index: 3; display: flex; align-items: center; gap: 2px; padding: 4px; border-radius: 11px; background: #1b1b1c; box-shadow: 0 0 0 1px rgba(255,255,255,.13), 0 10px 30px rgba(0,0,0,.4); font: 500 12.5px/1 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; user-select: none; }
        button { all: unset; box-sizing: border-box; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 7px; min-width: 30px; height: 30px; padding: 0 7px; border-radius: 7px; color: #b9b9bd; }
        button:hover { background: rgba(255,255,255,.09); color: #f2f2f3; }
        button:focus-visible { box-shadow: inset 0 0 0 1.5px #ff875f; }
        .pick { padding: 0 11px 0 9px; color: #f2f2f3; }
        .pick.on { background: #ff875f; color: #1a0c04; }
        .sep { width: 1px; height: 16px; margin: 0 3px; background: rgba(255,255,255,.13); }
        svg { flex: none; width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; stroke-linejoin: round; }
        .shield { position: fixed; inset: 0; z-index: 1; display: none; cursor: crosshair; }
        .box, .tag { position: fixed; z-index: 2; pointer-events: none; display: none; box-sizing: border-box; }
        .box { border: 1.5px solid #ff875f; background: rgba(255,135,95,.12); border-radius: 2px; }
        .tag { padding: 4px 7px; border-radius: 5px; background: #ff875f; color: #1a0c04; font: 600 11px/1.2 ui-monospace, Consolas, monospace; white-space: nowrap; max-width: min(60vw, 520px); overflow: hidden; text-overflow: ellipsis; }`;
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
    const el = (tagName, cls) => {
      const n = document.createElement(tagName);
      n.className = cls;
      return n;
    };
    const button = (cls, label, title, run) => {
      const b = el("button", cls);
      b.type = "button";
      b.title = title;
      b.setAttribute("aria-label", title);
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 16 16");
      const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
      p.setAttribute("d", ICONS[cls]);
      svg.append(p);
      b.append(svg);
      if (label) b.append(document.createTextNode(label));
      b.run = run;
      return b;
    };
    shield = el("div", "shield");
    box = el("div", "box");
    tag = el("div", "tag");
    const bar = el("div", "bar");
    pickBtn = button("pick", "Pick element", "Click an element to put it in your agent's prompt (Ctrl+Shift+C)", () => setPicking(!picking));
    pickLabel = pickBtn.lastChild;
    bar.append(
      button("back", "", "Back", () => history.back()),
      button("reload", "", "Reload", () => location.reload()),
      el("span", "sep"),
      pickBtn,
    );
    root.append(shield, box, tag, bar);

  }

  // While picking, the shield takes every mouse event, so nothing in the page reacts and
  // elements that swallow events (disabled buttons, embedded frames) can be picked too.
  // Events on the bar and the shield are handled here, at the window, and go no further. This
  // script runs before the page's, so not even a listener that catches every click sees them:
  // an open menu stays open while one of its items is picked.
  function onBarEvent(e) {
    if (!host) return;
    if (e.target !== host) {
      // The pointer didn't leave a menu or tooltip: the shield came between.
      if (picking && e.relatedTarget === host && /(out|leave)$/.test(e.type)) e.stopImmediatePropagation();
      return;
    }
    e.stopImmediatePropagation();
    const at = () => under(e.clientX, e.clientY);
    // A click made with the keyboard has no position.
    const hit = () => (e.type === "click" && e.detail === 0 ? root.activeElement : root.elementFromPoint(e.clientX, e.clientY));
    switch (e.type) {
      case "mousedown":
        e.preventDefault(); // the page keeps its focus: menus and fields that close on blur stay
        break;
      case "mousemove": {
        const el = picking && hit() === shield ? at() : null;
        if (el && el !== current) { current = el; show(el); }
        break;
      }
      case "click": {
        const h = hit();
        const b = h && h.closest("button");
        if (b) b.run();
        else if (picking && h === shield) {
          const el = at();
          setPicking(false);
          if (el) send(el);
        }
        break;
      }
      case "contextmenu":
        e.preventDefault();
        setPicking(false);
        break;
      case "wheel":
        // Lists and panels inside the page still scroll.
        for (let n = at(); n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
          const o = getComputedStyle(n);
          const y = e.deltaY && n.scrollHeight > n.clientHeight && /auto|scroll/.test(o.overflowY);
          const x = e.deltaX && n.scrollWidth > n.clientWidth && /auto|scroll/.test(o.overflowX);
          if (y || x) { e.preventDefault(); n.scrollBy(e.deltaX, e.deltaY); break; }
        }
        break;
    }
  }
  for (const device of ["pointer", "mouse"]) {
    for (const what of ["down", "up", "move", "over", "out", "enter", "leave"]) window.addEventListener(device + what, onBarEvent, true);
  }
  for (const type of ["click", "auxclick", "dblclick", "contextmenu", "wheel", "touchstart", "touchmove", "touchend"]) {
    window.addEventListener(type, onBarEvent, { capture: true, passive: false });
  }

  /** The page's element at a point, looking into open shadow roots. */
  function under(x, y) {
    let el = document.elementsFromPoint(x, y).find((e) => e !== host);
    while (el && el.shadowRoot) {
      const inner = el.shadowRoot.elementsFromPoint(x, y).find((e) => e.getRootNode() === el.shadowRoot);
      if (!inner || inner === el) break;
      el = inner;
    }
    return el || null;
  }

  /** Put the bar in the page. An open modal dialog makes everything outside it unusable, so then the bar goes inside. */
  function mount() {
    if (!host) build();
    let home = document.body || document.documentElement;
    try {
      const modals = document.querySelectorAll("dialog:modal");
      if (modals.length) home = modals[modals.length - 1];
    } catch (_) { /* no :modal */ }
    if (host.parentNode !== home) home.appendChild(host);
    try {
      // Shown again, it goes above a dialog or popover that opened after it.
      if (host.matches(":popover-open")) host.hidePopover();
      host.showPopover();
    } catch (_) { /* no popovers */ }
  }

  let queued = false;
  function mountSoon() {
    if (queued) return;
    queued = true;
    setTimeout(() => { queued = false; if (document.body) mount(); }, 60);
  }

  function setPicking(on) {
    picking = on;
    pickBtn.classList.toggle("on", on);
    pickLabel.data = on ? "Click an element, Esc to stop" : "Pick element";
    shield.style.display = on ? "block" : "none";
    if (!on) { box.style.display = "none"; tag.style.display = "none"; current = null; }
  }

  function show(el) {
    const r = el.getBoundingClientRect();
    Object.assign(box.style, { display: "block", left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
    const comp = componentOf(el);
    tag.textContent = `${comp && comp.name ? comp.name + "  " : ""}${describe(el)}  ${Math.round(r.width)}\u00D7${Math.round(r.height)}`;
    tag.style.display = "block";
    const w = tag.offsetWidth, h = tag.offsetHeight;
    const top = r.top >= h + 4 ? r.top - h - 4 : Math.min(r.bottom + 4, innerHeight - h - 4);
    Object.assign(tag.style, { left: Math.max(4, Math.min(r.left, innerWidth - w - 4)) + "px", top: Math.max(4, top) + "px" });
  }

  const classes = (el) => (el.classList ? [...el.classList] : []);

  function describe(el) {
    let s = el.tagName.toLowerCase();
    if (el.id) s += "#" + el.id;
    const cls = classes(el).slice(0, 2);
    if (cls.length) s += "." + cls.join(".");
    return s;
  }

  function selectorOf(el) {
    const esc = (v) => (window.CSS && CSS.escape ? CSS.escape(v) : v);
    const scope = el.getRootNode();
    const parts = [];
    let e = el;
    while (e && e.nodeType === 1 && e !== document.documentElement && parts.length < 6) {
      if (e.id && scope.querySelectorAll && scope.querySelectorAll("#" + esc(e.id)).length === 1) { parts.unshift("#" + esc(e.id)); break; }
      let p = e.tagName.toLowerCase();
      // Generated class names (CSS modules, styled-components\u2026) change between builds.
      const cls = classes(e).filter((c) => !/^(css|sc|jsx|svelte|emotion|tw)-|[0-9a-f]{6,}/i.test(c)).slice(0, 2);
      if (cls.length) p += "." + cls.map(esc).join(".");
      const parent = e.parentElement;
      if (parent) {
        const same = [...parent.children].filter((x) => x.tagName === e.tagName);
        if (same.length > 1) p += `:nth-of-type(${same.indexOf(e) + 1})`;
      }
      parts.unshift(p);
      e = parent;
    }
    const inside = parts.join(" > ") || el.tagName.toLowerCase();
    // Inside a web component: name the component it belongs to first.
    return scope.host ? `${selectorOf(scope.host)} (shadow root) ${inside}` : inside;
  }

  /**
   * React 19 dropped the source location from its dev build, and keeps the stack of the JSX call
   * instead. Its line numbers are those of the compiled file, so only the file is used.
   */
  function fileInStack(stack) {
    for (const line of String(stack || "").split("\n")) {
      const m = /((?:https?|webpack-internal|file|rsc|about):\/\/[^\s)]+?)(?::\d+)?(?::\d+)?\)?$/.exec(line.trim());
      if (!m) continue;
      const path = decodeURIComponent(m[1].replace(/^about:\/\/React\/[^/]+\//, "").replace(/^webpack-internal:\/\/\/(?:\([^)]*\)\/)?/, "").replace(/^https?:\/\/[^/]+\//, "").replace(/[?#].*$/, "")).replace(/^\.\//, "").replace(/^@fs\//, "");
      if (/node_modules|\.vite\/|^@|^_next\/static|react-dom|jsx-(dev-)?runtime/.test(path)) continue;
      if (/\.(tsx?|jsx?|mdx|vue|svelte|astro)$/.test(path)) return path;
    }
    return null;
  }

  /** The component that rendered it, and its source file, when a dev build exposes them. */
  function componentOf(el) {
    try {
      const fiberKey = Object.keys(el).find((k) => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"));
      if (fiberKey) {
        let f = el[fiberKey];
        let source = null;
        for (let i = 0; f && i < 25; i++, f = f.return) {
          if (!source) {
            const src = f._debugSource;
            source = src && src.fileName ? `${src.fileName}:${src.lineNumber || 0}` : fileInStack(f._debugStack && f._debugStack.stack);
          }
          const t = f.type;
          const name = typeof t === "function" ? t.displayName || t.name : t && typeof t === "object" ? t.displayName || (t.render && (t.render.displayName || t.render.name)) || (t.type && (t.type.displayName || t.type.name)) : null;
          // A server component has no fiber of its own: it's the owner of what it returned.
          const owner = f._debugOwner && typeof f._debugOwner.name === "string" && f._debugOwner.env ? f._debugOwner.name : null;
          if (name || owner) return { name: name || owner, source };
        }
        return source ? { name: null, source } : null;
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
      const astro = el.closest && el.closest("[data-astro-source-file]");
      if (astro) return { name: null, source: `${astro.getAttribute("data-astro-source-file")}:${astro.getAttribute("data-astro-source-loc") || ""}` };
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
    // Never what was typed into the page's fields: only what's written on it.
    const text = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 160);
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
    let markup = el;
    if (el.contains(host)) {
      // The bar sits in <body> or a dialog; it isn't part of the page.
      markup = el.cloneNode(true);
      markup.querySelectorAll("termium-preview-bar").forEach((x) => x.remove());
    }
    const html = markup.outerHTML.replace(/\s+/g, " ");
    const fits = (h) => KEY.length + JSON.stringify({ ...pick, html: h }).length <= MAX_TITLE;
    let n = Math.min(html.length, 1800);
    while (n > 0 && !fits(html.slice(0, n) + "\u2026")) n = Math.floor(n * 0.8);
    pick.html = n >= html.length ? html : html.slice(0, n) + "\u2026";
    const title = KEY + JSON.stringify(pick);
    const before = document.title;
    document.title = title;
    setTimeout(() => { if (document.title === title) document.title = before; }, TITLE_MS);
  }

  window.addEventListener("keydown", (e) => {
    const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (picking && e.key === "Escape") { stop(); setPicking(false); }
    // The shortcut browsers use for the same thing.
    else if (e.ctrlKey && e.shiftKey && !e.altKey && e.code === "KeyC" && host) { stop(); setPicking(!picking); }
    // Keys pressed on the bar aren't the page's shortcuts.
    else if (e.target === host) e.stopImmediatePropagation();
  }, true);
  window.addEventListener("scroll", () => { if (picking && current) show(current); }, true);
  window.addEventListener("resize", () => { if (picking && current) show(current); });
  // A dialog or popover opened or closed: stay on top of it, and usable inside a modal one.
  window.addEventListener("toggle", (e) => { if (e.target !== host && e.target instanceof Element && (e.target.localName === "dialog" || e.target.hasAttribute("popover"))) mountSoon(); }, true);

  // Pages can replace <body> or empty it (frameworks do on a full re-render): put the bar back.
  const seen = new WeakSet();
  const observer = new MutationObserver(() => {
    watch();
    if (host && !host.isConnected) mountSoon();
  });
  function watch() {
    if (document.body && !seen.has(document.body)) {
      seen.add(document.body);
      observer.observe(document.body, { childList: true });
    }
  }
  const start = () => {
    observer.observe(document.documentElement, { childList: true });
    watch();
    mount();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
