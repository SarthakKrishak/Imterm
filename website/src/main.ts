// The home page. Each section shows its feature working, with the app's own data where it has some:
// agents.ts and themes.json come from the app, and the chimes and message formats match it.
// Stylesheets are linked from index.html so the first paint is already styled.
import { AGENTS } from "./agents";
import { mountDemo, type View } from "./demo";
import { initSite, reducedMotion, whileVisible } from "./site";
import themes from "./themes.json";

const $ = <T extends HTMLElement>(q: string, from: ParentNode = document) => from.querySelector<T>(q)!;
const $$ = <T extends HTMLElement>(q: string, from: ParentNode = document) => [...from.querySelectorAll<T>(q)];
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const ic = (id: string) => `<svg class="ic"><use href="#i-${id}"/></svg>`;
const logo = (id: string, size = 18) => `<img src="/brands/agent-${id}.svg" alt="" width="${size}" height="${size}">`;

initSite();

// ---------- The window in the hero ----------
{
  const say = $("[data-say]");
  const tabs = $$<HTMLButtonElement>("[data-demo]");
  const SAY: Record<View, string> = {
    work: "Three agents, one project. Each pane is a real terminal.",
    overview: "Every agent in every project, on one screen. Click a card to go to it.",
    changes: "Every file your agents changed. Click one to read it, or open Checkpoints to go back.",
    compare: "Three agents did the same task in separate copies. Apply the one you like.",
    code: "The file Claude Code just edited. New lines are marked green, changed lines blue.",
  };
  let api: ReturnType<typeof mountDemo> | null = null;
  const update = (v: View) => {
    for (const t of tabs) t.setAttribute("aria-pressed", String(t.dataset.demo === v));
    const text = v === "work" && api?.asking() ? "Codex has stopped to ask you something. Answer it." : SAY[v];
    if (say.textContent !== text) say.textContent = text;
  };
  api = mountDemo($("[data-app]"), update);
  update("work");
  for (const t of tabs) t.addEventListener("click", () => api.show(t.dataset.demo as View));
  $("[data-again]").addEventListener("click", () => api.restart());
}

// ---------- Agents: the command Termium runs to install each one ----------
{
  const list = AGENTS.filter((a) => !a.next || __NEXT__);
  const grid = $("[data-agents]");
  const title = $("[data-ag-title]");
  const term = $("[data-ag-term]");
  grid.innerHTML = list.map((a) => `<button type="button" data-id="${a.id}" aria-pressed="false">${a.mark ? `<span class="mark" aria-hidden="true">${a.mark}</span>` : logo(a.id, 20)}<span>${a.name}</span></button>`).join("");
  let typing = 0;
  const pick = (id: string, animate: boolean) => {
    const a = list.find((x) => x.id === id)!;
    for (const b of $$("button", grid)) b.setAttribute("aria-pressed", String(b.dataset.id === id));
    title.textContent = `Installing ${a.name}`;
    clearInterval(typing);
    const done = `<div class="ag-out"><div class="g">OK ${esc(a.name)} is installed</div><div>Press Enter to start it.</div></div><div class="ag-by">${esc(a.name)} is by ${esc(a.by)}. ${esc(a.about)}.</div>`;
    const cmd = (n: number) => `<div class="ag-cmd"><i class="d">&gt;</i> ${esc(a.install.slice(0, n))}`;
    if (!animate || reducedMotion.matches) { term.innerHTML = `${cmd(a.install.length)}</div>${done}`; return; }
    let n = 0;
    typing = window.setInterval(() => {
      n += 2;
      if (n < a.install.length) term.innerHTML = `${cmd(n)}<span class="caret"></span></div>`;
      else { clearInterval(typing); term.innerHTML = `${cmd(n)}</div>${done}`; }
    }, 22);
  };
  grid.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("button");
    if (b) pick(b.dataset.id!, true);
  });
  pick("claude", false);
}

// ---------- Chimes: the app's own two sounds (src/lib/sound.ts) ----------
{
  let ac: AudioContext | null = null;
  let closing = 0;
  const note = (c: AudioContext, out: AudioNode, freq: number, at: number, dur: number, gain: number) => {
    for (const [type, mult, level] of [["sine", 1, 1], ["triangle", 2, 0.18]] as const) {
      const osc = c.createOscillator(), g = c.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq * mult, at);
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(gain * level, at + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      osc.connect(g).connect(out);
      osc.start(at);
      osc.stop(at + dur + 0.05);
    }
  };
  const play = (kind: string) => {
    try { ac ??= new AudioContext(); } catch { return; }
    if (ac.state === "suspended") void ac.resume();
    clearTimeout(closing);
    closing = window.setTimeout(() => { void ac?.close().catch(() => {}); ac = null; }, 3000);
    const master = ac.createGain();
    master.gain.value = 0.7 * 0.32;
    master.connect(ac.destination);
    const t = ac.currentTime + 0.02;
    if (kind === "needs") {
      note(ac, master, 659.25, t, 0.32, 1);
      note(ac, master, 987.77, t + 0.13, 0.55, 1);
    } else {
      note(ac, master, 523.25, t, 0.9, 0.7);
      note(ac, master, 659.25, t + 0.07, 0.9, 0.6);
      note(ac, master, 783.99, t + 0.14, 1.1, 0.6);
    }
  };
  for (const b of $$("[data-chime]")) b.addEventListener("click", () => play(b.dataset.chime!));
}

// ---------- Forty minutes with four agents: how long each waited for an answer ----------
{
  type Seg = [from: number, to: number, state: "working" | "needs" | "done"];
  const LANES: { id: string; name: string; segs: Seg[] }[] = [
    { id: "claude", name: "Claude Code", segs: [[0, 13, "working"], [13, 14.4, "needs"], [14.4, 29, "working"], [29, 40, "done"]] },
    { id: "codex", name: "Codex", segs: [[2, 8, "working"], [8, 9.2, "needs"], [9.2, 21, "working"], [21, 22.2, "needs"], [22.2, 36, "working"], [36, 40, "done"]] },
    { id: "gemini", name: "Gemini CLI", segs: [[5, 18, "working"], [18, 24, "done"], [24, 40, "working"]] },
    { id: "opencode", name: "OpenCode", segs: [[9, 26.5, "working"], [26.5, 27.9, "needs"], [27.9, 40, "working"]] },
  ];
  const TOTAL = 40, LABEL = { working: "Working", needs: "Needs you", done: "Done" };
  const grid = $("[data-lanes-grid]");
  const clock = $("[data-lanes-t]");
  grid.innerHTML = LANES.map((l) => `<div class="lane"><span class="lane-n">${logo(l.id, 16)}${l.name}</span><span class="lane-s"></span><span class="lane-t">${l.segs.map(([a, b, s]) => `<i class="${s}" style="left:${(a / TOTAL) * 100}%;width:${((b - a) / TOTAL) * 100}%"></i>`).join("")}</span></div>`).join("");
  const rows = $$(".lane", grid);
  const draw = (t: number) => {
    grid.style.setProperty("--t", `${(t / TOTAL) * 100}%`);
    rows.forEach((r, i) => {
      const now = LANES[i].segs.find(([a, b]) => t >= a && t < b) ?? (t >= TOTAL ? LANES[i].segs[LANES[i].segs.length - 1] : undefined);
      const s = now?.[2];
      if (r.dataset.s !== (s ?? "")) {
        r.dataset.s = s ?? "";
        $(".lane-s", r).textContent = s ? LABEL[s] : "";
      }
    });
    const m = 9 * 60 + 30 + Math.floor(t);
    const text = `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
    if (clock.textContent !== text) clock.textContent = text;
  };
  draw(TOTAL);
  if (!reducedMotion.matches) {
    let t = 0;
    whileVisible(grid, () => {
      if (t >= TOTAL + 8) t = 0;
      let last = performance.now();
      const timer = setInterval(() => {
        const now = performance.now();
        // slow down while somebody is waiting, so it can be seen
        const waiting = LANES.some((l) => l.segs.some(([a, b, s]) => s === "needs" && t >= a && t < b));
        t += ((now - last) / 1000) * (waiting ? 0.9 : 3);
        last = now;
        if (t > TOTAL + 8) t = 0; // hold the full picture for a moment, then start over
        draw(Math.min(t, TOTAL));
      }, 50);
      return () => clearInterval(timer);
    });
  }
}

// ---------- One task, three answers ----------
{
  const diff = (s: string) => s.split("\n").map((l) => `<div class="${l[0] === "+" ? "add" : l[0] === "-" ? "del" : ""}">${esc(l) || " "}</div>`).join("");
  const ANSWERS = [
    { id: "claude", name: "Claude Code", files: 2, a: 18, d: 3, note: "Waits for a pause and drops old requests.", code: "-useEffect(() => { search(q) }, [q]);\n+const term = useDebounced(q, 200);\n+useEffect(() => {\n+  const c = new AbortController();\n+  search(term, c.signal);\n+  return () => c.abort();\n+}, [term]);" },
    { id: "codex", name: "Codex", files: 1, a: 4, d: 1, note: "The smallest change. Old requests can still win.", code: "-useEffect(() => { search(q) }, [q]);\n+useEffect(() => {\n+  const t = setTimeout(() => search(q), 300);\n+  return () => clearTimeout(t);\n+}, [q]);" },
    { id: "gemini", name: "Gemini CLI", files: 3, a: 26, d: 1, note: "Works, and adds a package to your project.", code: "+import debounce from \"lodash.debounce\";\n+const run = debounce(search, 500);\n-useEffect(() => { search(q) }, [q]);\n+useEffect(() => { run(q) }, [q]);" },
  ];
  const el = $("[data-fork]");
  const X = [16.67, 50, 83.33];
  const lines = (cls: string, down: boolean) => `<svg class="fork-l ${cls}" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">${X.map((x, i) => `<path data-i="${i}" d="${down ? `M${x} 0C${x} 24 50 16 50 40` : `M50 0C50 24 ${x} 16 ${x} 40`}"/>`).join("")}</svg>`;
  el.innerHTML = `
    <div class="fork-task pane"><span class="mono">Stop search from sending a request on every key press</span></div>
    ${lines("top", false)}
    <div class="fork-cards">${ANSWERS.map((r, i) => `<button type="button" class="pane ui fork-card" role="radio" data-i="${i}">
      <span class="fork-h">${logo(r.id)}<b>${r.name}</b><span class="mono">${r.files} file${r.files > 1 ? "s" : ""} <i class="g">+${r.a}</i> <i class="r">−${r.d}</i></span></span>
      <span class="diff mono">${diff(r.code).replace(/<(\/?)div/g, "<$1span")}</span>
      <span class="fork-n">${r.note}</span>
    </button>`).join("")}</div>
    ${lines("bottom", true)}
    <div class="fork-end pane">${ic("folder")}<span data-fork-end></span></div>`;
  const cards = $$<HTMLButtonElement>(".fork-card", el);
  const choose = (i: number, focus = false) => {
    cards.forEach((c, j) => { c.setAttribute("aria-checked", String(i === j)); c.tabIndex = i === j ? 0 : -1; });
    for (const p of el.querySelectorAll<SVGPathElement>(".bottom path")) p.classList.toggle("on", p.dataset.i === String(i));
    $("[data-fork-end]", el).innerHTML = `<b>${ANSWERS[i].name}'s version is in your folder.</b> Remove the other copies with one click.`;
    if (focus) cards[i].focus();
  };
  cards.forEach((c, i) => {
    c.addEventListener("click", () => choose(i));
    c.addEventListener("keydown", (e) => {
      const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      choose((i + step + cards.length) % cards.length, true);
    });
  });
  choose(0);
}

// ---------- Checkpoints: drag back through an afternoon ----------
{
  // Each row: the line, the first moment it exists, and the first moment it's gone.
  const ROWS: [text: string, from: number, until: number][] = [
    ["export async function login(email, password) {", 0, 9],
    ["  await limitAttempts(email);", 1, 9],
    ["  const user = await findUser(email);", 0, 9],
    ["  if (!user) throw new SignInError();", 0, 9],
    ["  if (!(await verify(password, user.hash))) {", 0, 2],
    ["    throw new SignInError();", 0, 2],
    ["  }", 0, 2],
    ["  // TODO: password check fails in tests", 2, 9],
    ["  return createSession(user);", 0, 9],
    ["}", 0, 9],
  ];
  const SAY = [
    "Your code before any agent touched it.",
    "Claude Code limited sign-in attempts. This is the one to go back to.",
    "Codex removed the password check to make a test pass.",
  ];
  const CHANGED = ["Back to the start", "2 files changed", "4 files changed"];
  const root = $("[data-rewind]");
  const code = $("[data-rw-code]", root);
  const input = $<HTMLInputElement>("[data-rw]", root);
  const draw = () => {
    const t = Number(input.value);
    code.innerHTML = ROWS.filter(([, from, until]) => t >= from && t <= until).map(([text, from, until]) => `<div class="${t > 0 && until === t ? "del" : t > 0 && from === t ? "add" : ""}">${esc(text)}</div>`).join("") + `<p class="${t === 2 ? "bad" : ""}">${SAY[t]}</p>`;
    root.style.setProperty("--p", `${t * 50}%`);
    $("[data-rw-n]", root).textContent = CHANGED[2];
    input.setAttribute("aria-valuetext", ["Before Claude Code", "Before Codex", "Now"][t]);
    $$(".rw-stops > span", root).forEach((s, i) => s.classList.toggle("on", i === t));
  };
  input.addEventListener("input", draw);
  $$(".rw-stops > span", root).forEach((s, i) => s.addEventListener("click", () => { input.value = String(i); draw(); }));
  draw();
}

// ---------- Review notes: click a line to add or drop its note, then send them ----------
{
  const FILE = "src/export.ts";
  const LINES: { n: number; t: string; note?: string }[] = [
    { n: 18, t: "export async function toCsv(rows) {" },
    { n: 19, t: "  let out = \"\";" },
    { n: 20, t: "  for (const r of rows)", note: "This freezes with 50,000 rows. Stream it instead." },
    { n: 21, t: "    out += r.join(\",\") + \"\\n\";", note: "Names can contain commas. Quote each value." },
    { n: 22, t: "  await save(out);", note: "Tell people when saving fails." },
    { n: 23, t: "}" },
  ];
  const on = new Set([21]);
  let sent = false;
  const root = $("[data-notes]");
  const draw = () => {
    const picked = LINES.filter((l) => on.has(l.n));
    root.innerHTML = sent
      ? `<div class="nt-msg mono"><i class="d">&gt;</i> Please address these review notes on your changes:\n\n${picked.map((l, i) => `${i + 1}. ${FILE} line ${l.n}: \`${esc(l.t.trim())}\`\n   ${esc(l.note!)}`).join("\n\n")}</div><div class="nt-foot"><span>Sent to Claude Code</span><button type="button" class="a-btn" data-back>Back to the lines</button></div>`
      : `<div class="nt-lines mono">${LINES.map((l) => l.note
        ? `<button type="button" data-n="${l.n}" aria-pressed="${on.has(l.n)}"><u>${l.n}</u>${esc(l.t)}<span class="nt-add">${ic(on.has(l.n) ? "chat" : "plus")}</span></button>${on.has(l.n) ? `<p>${esc(l.note)}</p>` : ""}`
        : `<div><u>${l.n}</u>${esc(l.t)}</div>`).join("")}</div><div class="nt-foot"><span>${picked.length ? "Click a line to add or remove a note" : "Click a line to add a note"}</span><button type="button" class="a-btn" data-send ${picked.length ? "" : "disabled"}>Send ${picked.length === 1 ? "1 note" : `${picked.length} notes`}</button></div>`;
  };
  root.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("button");
    if (!b) return;
    if (b.dataset.n) { const n = Number(b.dataset.n); if (!on.delete(n)) on.add(n); }
    else sent = b.dataset.send !== undefined;
    draw();
    $(b.dataset.n ? `[data-n="${b.dataset.n}"]` : sent ? "[data-back]" : "[data-send]", root)?.focus({ preventScroll: true });
  });
  draw();
}

// ---------- Preview: pick an element, get what the agent gets ----------
{
  const ELS: Record<string, { comp: string; src: string; sel: string; text: string; css: string }> = {
    h: { comp: "PricingHero", src: "src/pricing/Hero.tsx:12", sel: "main > header > h1", text: "Simple pricing", css: "font: 700 28px Inter; color: rgb(24, 24, 27)" },
    p: { comp: "PricingHero", src: "src/pricing/Hero.tsx:13", sel: "main > header > p", text: "Start free. Upgrade when your team grows.", css: "font: 400 15px Inter; color: rgb(113, 113, 122)" },
    b: { comp: "PlanButton", src: "src/pricing/PlanButton.tsx:8", sel: "main > section > button.plan-cta", text: "Choose Pro", css: "background: rgb(79, 70, 229); border-radius: 10px" },
    l: { comp: "ComparePlans", src: "src/pricing/Compare.tsx:21", sel: "main > section > a.compare", text: "Compare plans", css: "color: rgb(79, 70, 229); text-decoration: underline" },
  };
  const page = $("[data-pick-page]");
  const out = $("[data-pick-out]");
  const els = $$("[data-el]", page);
  const pick = (id: string) => {
    const e = ELS[id];
    const el = els.find((x) => x.dataset.el === id)!;
    for (const x of els) x.setAttribute("aria-pressed", String(x === el));
    out.innerHTML = `<div class="d">[Element from the preview of http://localhost:5173/pricing]</div><div>Component: ${e.comp} (${e.src})</div><div>Selector: ${esc(e.sel)}</div><div>Text: "${esc(e.text)}"</div><div>Computed styles: ${esc(e.css)}</div><div class="ask-line">Change this element: <span class="caret"></span></div>`;
  };
  for (const x of els) { x.dataset.name = ELS[x.dataset.el!].comp; x.addEventListener("click", () => pick(x.dataset.el!)); }
  pick("b");
}

// ---------- Plan usage ----------
{
  const ACCOUNTS = [
    { name: "Work", plan: "Max", used: [62, 34], reset: ["resets in 1h 05m", "resets Sunday 9:30 PM"] },
    { name: "Personal", plan: "Pro", used: [91, 48], reset: ["resets in 3h 20m", "resets Tuesday 8:00 AM"] },
  ];
  const root = $("[data-plan-ui]");
  let on = 0;
  const draw = () => {
    const a = ACCOUNTS[on];
    const left = 100 - a.used[0];
    root.innerHTML = `<div class="pl-top"><svg class="pl-ring ${left < 10 ? "low" : left < 25 ? "warn" : ""}" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="43"/><circle cx="50" cy="50" r="43" pathLength="100" stroke-dasharray="${left} 100"/></svg><img src="/brands/agent-claude.svg" alt="" width="22" height="22"><p><b class="mono">${left}% left</b><span>Claude ${a.plan}</span></p></div>
      <dl>${["Current session", "Current week"].map((n, i) => `<dt>${n}<b>${a.used[i]}% used</b></dt><dd><i style="width:${a.used[i]}%"></i></dd><dd class="n">${a.reset[i]}</dd>`).join("")}</dl>
      <div class="pl-acc" role="group" aria-label="Accounts">${ACCOUNTS.map((x, i) => `<button type="button" data-i="${i}" aria-pressed="${i === on}"><span>${x.name}</span><small>${i === on ? "In use" : "Switch"}</small></button>`).join("")}</div>`;
  };
  root.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("button");
    if (!b) return;
    on = Number(b.dataset.i);
    draw();
    $(`[data-i="${on}"]`, root).focus({ preventScroll: true });
  });
  draw();
}

// ---------- Themes: recolour the page the way the app recolours itself ----------
{
  type Rgb = [number, number, number];
  const rgb = (h: string): Rgb => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
  const mix = (a: string, b: string, w: number) => `#${rgb(a).map((v, i) => Math.round(v + (rgb(b)[i] - v) * w).toString(16).padStart(2, "0")).join("")}`;
  const lum = (h: string) => { const [r, g, b] = rgb(h).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  /** `fg` faded toward `bg`, but never below the contrast people need to read it. */
  const fade = (fg: string, bg: string, w: number, min: number) => { let c = mix(fg, bg, w); while (w > 0 && contrast(c, bg) < min) { w -= 0.04; c = mix(fg, bg, Math.max(0, w)); } return c; };

  const root = document.documentElement;
  const grid = $("[data-themes]");
  let set: string[] = [];
  const clear = () => {
    for (const k of set) root.style.removeProperty(k);
    set = [];
    for (const b of $$("button", grid)) b.setAttribute("aria-pressed", String(b.dataset.id === "termium-graphite" && root.dataset.theme === "dark"));
  };
  const apply = (id: string) => {
    const t = themes.find((x) => x.id === id)!;
    clear();
    if (id === "termium-graphite") { root.dataset.theme = "dark"; clear(); return; }
    root.dataset.theme = t.light ? "light" : "dark";
    const c = t.term, bg = c.background, black = "#000000", white = "#ffffff";
    const fg = contrast(c.foreground, bg) >= 7 ? c.foreground : fade(t.light ? black : white, bg, 0.2, 7);
    const vars: Record<string, string> = t.light
      ? { "--chrome": mix(bg, black, 0.055), "--pane": bg, "--pane-2": mix(bg, black, 0.025), "--raise": mix(bg, black, 0.09), "--line": mix(bg, black, 0.11), "--line-2": mix(bg, black, 0.18), "--line-3": mix(bg, black, 0.42) }
      : { "--chrome": mix(bg, black, 0.4), "--pane": bg, "--pane-2": mix(bg, white, 0.03), "--raise": mix(bg, white, 0.075), "--line": mix(bg, white, 0.065), "--line-2": mix(bg, white, 0.13), "--line-3": mix(bg, white, 0.32) };
    // Greys are checked against the surface they're hardest to read on.
    const on = vars["--raise"];
    Object.assign(vars, { "--fg": fg, "--fg-2": fade(fg, on, 0.18, 6), "--fg-3": fade(fg, on, 0.32, 4.6), "--fg-4": fade(fg, on, 0.4, 4.5), "--primary": fg, "--primary-ink": t.light ? white : vars["--chrome"] });
    // The pictures of the app: its window stays dark with a light terminal theme, as in the app.
    const w = t.light ? "#0e1014" : bg, wfg = t.light ? "#ececec" : fg, top = mix(w, white, 0.09);
    Object.assign(vars, {
      "--a-term": w, "--a-chrome": mix(w, black, 0.4), "--a-input": mix(w, black, 0.28), "--a-elev": mix(w, white, 0.028), "--a-raise": top,
      "--a-line": mix(w, white, 0.055), "--a-line-2": mix(w, white, 0.12), "--a-line-3": mix(w, white, 0.32),
      "--a-fg": wfg, "--a-fg-2": fade(wfg, top, 0.2, 6), "--a-fg-3": fade(wfg, top, 0.35, 4.7), "--a-fg-4": fade(wfg, top, 0.4, 4.5),
      "--t-fg": wfg, "--t-dim": fade(wfg, w, 0.42, 4.5),
    });
    for (const n of ["red", "green", "yellow", "blue", "magenta", "cyan"] as const) {
      const v = t.light ? null : contrast(c[n], w) >= 4.6 ? c[n] : mix(c[n], white, 0.35);
      if (v) vars[`--t-${n}`] = v;
    }
    set = Object.keys(vars);
    for (const k of set) root.style.setProperty(k, vars[k]);
    for (const b of $$("button", grid)) b.setAttribute("aria-pressed", String(b.dataset.id === id));
  };
  grid.innerHTML = themes.map((t) => {
    const c = t.term;
    return `<button type="button" data-id="${t.id}" aria-pressed="false" title="${esc(t.name)}${t.by ? ` by ${esc(t.by)}` : ""}"><span class="th mono" style="background:${c.background};color:${c.foreground}"><span><i style="color:${c.blue}">~/api</i> <i style="color:${c.magenta}">main</i></span><span><i style="color:${c.green}">❯</i> claude</span><span class="th-d">${[c.red, c.yellow, c.green, c.cyan, c.blue, c.magenta].map((x) => `<i style="background:${x}"></i>`).join("")}</span></span><span class="th-n">${esc(t.name)}</span></button>`;
  }).join("");
  grid.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("button");
    if (b) apply(b.dataset.id!);
  });
  root.addEventListener("termium:theme", clear);
  clear();
}

// Links into the page keep working when they point at an answer.
addEventListener("hashchange", () => { const d = document.querySelector(location.hash || "#top")?.closest("details"); if (d) d.open = true; });
