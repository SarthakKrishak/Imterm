// The small pictures beside release notes, in the app's What's new and on the website's Releases
// page (scripts/sync-releases.mjs copies this file and styles/release-art.css there). Plain HTML
// with fixed text: no images to load besides the agents' logos, and nothing that moves.

/** Gives the address of an agent's logo. */
type Logo = (id: string) => string;

const img = (logo: Logo, id: string, size = 16) => `<img src="${logo(id)}" width="${size}" height="${size}" alt="" />`;
const each = <T>(list: T[], f: (x: T, i: number) => string) => list.map(f).join("");

const ART = {
  logos: (logo) => `<div class="ra-logos">${each(
    ["claude", "codex", "gemini", "muse", "grok", "dsh", "vibe", "goose", "hermes", "codewhale", "deepcode", "continue", "qoder", "codebuddy", "freebuff", "copilot", "cursor", "opencode"],
    (id) => `<span>${img(logo, id, 24)}</span>`)}</div>`,

  menu: (logo) => `<div class="ra-menus">
    <div class="ra-pop"><p>Open</p><p>Open in new window</p><p class="on"><i class="ra-t"></i>Open in Termium<b>›</b></p><p>Copy as path</p><p>Properties</p></div>
    <div class="ra-pop">${each([["claude", "Claude Code"], ["codex", "Codex"], ["gemini", "Gemini CLI"], ["opencode", "OpenCode"]], ([id, n], i) => `<p${i ? "" : ' class="on"'}>${img(logo, id)}${n}</p>`)}<p class="sep"><i class="ra-t"></i>Terminal</p></div>
  </div>`,

  look: () => `<div class="ra-win ra-set"><nav><b>Settings</b><i class="on">General</i><i>Appearance</i><i>Terminal</i><i>Agents</i><i>SSH and remote</i></nav>
    <div><h6>General</h6><p>Reopen tabs on launch<u class="on"></u></p><p>Confirm before quitting<u class="on"></u></p><p>Dim inactive panes<u></u></p></div></div>`,

  ssh: () => `<div class="ra-split">
    <div class="ra-win"><header>This PC</header><pre><i>PS C:\\shop&gt;</i> git push
<s>main → main</s>
<i>PS C:\\shop&gt;</i> <u></u></pre></div>
    <div class="ra-win on"><header>web-01<em>SSH</em></header><pre><i>deploy@web-01:~$</i> docker ps
<s>shop-api   Up 6 days</s>
<s>postgres   Up 6 days</s>
<i>deploy@web-01:~$</i> <u></u></pre></div></div>`,

  agents: (logo) => `<div class="ra-rows">${each([["claude", "Claude Code", 1], ["muse", "Muse Code", 1], ["grok", "Grok", 0], ["vibe", "Mistral Vibe", 0]] as [string, string, number][],
    ([id, n, has]) => `<p>${img(logo, id, 18)}${n}${has ? '<em class="ok">Ready</em>' : "<em class=\"btn\">Install</em>"}</p>`)}</div>`,

  cpu: () => `<div class="ra-bars"><p>CPU with four agents working</p><div><span>0.4.1</span><i style="width:100%"></i><b>18.1%</b></div><div class="on"><span>0.5.0</span><i style="width:40.3%"></i><b>7.3%</b></div></div>`,

  preview: () => `<div class="ra-win ra-page"><header><em>Pick element</em>localhost:3000</header><div><h6>Your cart</h6><p></p><p class="s"></p><span class="pick">Checkout<b>button.checkout</b></span></div></div>`,

  marks: () => `<div class="ra-win"><header>server.ts</header><pre class="ra-code"><span>const app = express();</span><span class="n">const limiter = rateLimit();</span><span class="c">app.use("/api", limiter, routes);</span><span></span><span class="n">server.keepAliveTimeout = 5_000;</span></pre></div>`,

  compare: (logo) => `<div class="ra-cards">${each([["claude", "Claude Code", "86", "12"], ["codex", "Codex", "61", "9"], ["gemini", "Gemini CLI", "38", "4"]],
    ([id, n, a, d], i) => `<div${i ? "" : ' class="on"'}><p>${img(logo, id)}${n}</p><small><ins>+${a}</ins> <del>-${d}</del></small><em class="btn">${i ? "Apply" : "Applied"}</em></div>`)}</div>`,

  notes: () => `<div class="ra-win"><header>limit.ts</header><pre class="ra-code"><span class="n">if (bucket.left &gt;= 0) return next();</span><span class="n">res.status(429).end();</span></pre><p class="ra-note">Say when to try again: add a Retry-After header.</p></div>`,

  checks: () => `<div class="ra-rows"><p><b>#128</b>Rate limit the public API<em class="ok">Open</em></p><p><i class="dot ok"></i>build<small>passed</small></p><p><i class="dot ok"></i>typecheck<small>passed</small></p><p><i class="dot bad"></i>test<em class="btn">Fix checks</em></p></div>`,

  plan: (logo) => `<div class="ra-plan"><svg viewBox="0 0 36 36" width="92" height="92" aria-hidden="true"><circle cx="18" cy="18" r="15.5" /><circle class="v" cx="18" cy="18" r="15.5" pathLength="100" stroke-dasharray="62 100" transform="rotate(-90 18 18)" /></svg><div><p>${img(logo, "claude")}Claude</p><b>62% left</b><small>This session resets in 2 h 10 min</small></div></div>`,

  colours: () => `<div class="ra-rows ra-spaces"><small>Work</small><p style="--c:#6ea8ff"><i></i>shop-api</p><p style="--c:#4cc38a" class="on"><i></i>shop-web</p><small>Personal</small><p style="--c:#e0a13c"><i></i>notes</p></div>`,

  skills: () => `<div class="ra-rows"><p><b>pdf</b><small>Read and fill in PDF files</small><em class="ok">Added</em></p><p><b>frontend-design</b><small>Better looking pages</small><em class="btn">Add</em></p><p><b>code-review</b><small>Find bugs in a change</small><em class="btn">Add</em></p></div>`,
} satisfies Record<string, (logo: Logo) => string>;

export type ReleaseArtId = keyof typeof ART;

/** The picture, as HTML. Decoration only: the note beside it says the same in words. */
export const releaseArt = (id: ReleaseArtId, logo: Logo) => `<div class="ra" aria-hidden="true">${(ART[id] as (l: Logo) => string)(logo)}</div>`;
