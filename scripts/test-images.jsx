// Pictures that load their addon on demand must behave exactly like the addon loaded up front.
import { Terminal } from "@xterm/xterm";
import { ImageAddon } from "@xterm/addon-image";
import "@xterm/xterm/css/xterm.css";
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import * as reg from "@/terminal/registry";
import { imagesOnDemand } from "@/terminal/images";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (ok, msg) => { if (!ok) throw new Error(msg); };
const SIXEL = '\x1bPq"1;1;24;12#0;2;100;0;0#1;2;0;0;100#0!12~#1!12~-#0!12~#1!12~\x1b\\';
const c = document.createElement("canvas"); c.width = 30; c.height = 20;
c.getContext("2d").fillRect(0, 0, 30, 20);
const IIP = `\x1b]1337;File=inline=1;size=${atob(c.toDataURL().split(",")[1]).length}:${c.toDataURL().split(",")[1]}\x07`;
const CASES = {
  attributes: ["\x1b[c", "\x1b[0c", "\x1b[>c"],
  sizes: ["\x1b[14t\x1b[16t\x1b[18t"],
  graphics: ["\x1b[?1;1S\x1b[?2;1S\x1b[?1;4S\x1b[?9;1S", "\x1b[c"],
  sixel: ["before\r\n", SIXEL, "\r\nafter"],
  "sixel in pieces": ["a\r\n", ...SIXEL.match(/[\s\S]{1,7}/g), "b"],
  "two sixels in one write": [`x\r\n${SIXEL}y\r\n${SIXEL}z\x1b[6n`],
  "sixel without scrolling": ["\x1b[?80h\x1b[5;1H", SIXEL, "\x1b[9;9Hlow"],
  iterm: ["before\r\n", IIP, "after"],
  "iterm in pieces": [...IIP.match(/[\s\S]{1,40}/g), "after\x1b[6n"],
  "broken sixel": ["\x1bPq#0!5~\x18text", SIXEL],
};

async function run(writes, setup) {
  const host = document.body.appendChild(document.createElement("div"));
  const term = new Terminal({ cols: 60, rows: 16, allowProposedApi: true });
  let addon = null, sent = "";
  const load = term.loadAddon.bind(term);
  term.loadAddon = (a) => { if (a instanceof ImageAddon) addon = a; load(a); };
  await setup(term);
  term.open(host);
  term.onData((d) => { sent += d; });
  for (const w of writes) term.write(w);
  await new Promise((r) => term.write("", r));
  await sleep(60);
  const text = [], pictures = [];
  for (let y = 0; y < 16; y++) {
    text.push(term.buffer.active.getLine(y).translateToString(true));
    for (let x = 0; x < 6; x++) {
      const i = addon?.getImageAtBufferCell(x, y);
      if (i) pictures.push([x, y, i.width, i.height, i.toDataURL().length, i.toDataURL().slice(-60)].join());
    }
  }
  const out = { text, sent, cursor: [term.buffer.active.cursorX, term.buffer.active.cursorY], pictures };
  term.dispose(); host.remove();
  return { out: JSON.stringify(out), loaded: !!addon, pictures: pictures.length };
}

/** The find bar: results arrive, in the order typed, and closing it early is harmless. */
async function search() {
  mockWindows("main");
  mockIPC(async () => 1, { shouldMockEvents: true });
  const box = document.body.appendChild(document.createElement("div"));
  box.style.cssText = "width:600px;height:300px";
  reg.attach("p", box);
  reg.writeNote("p", "one two one\r\ntwo one\r\n");
  const seen = [];
  const off = reg.onSearchResults("p", (i, n) => seen.push(n));
  for (const q of ["o", "on", "one", "two"]) reg.findNext("p", q);
  await sleep(600);
  check(seen.at(-1) === 2, `search results: ${seen}`);
  off();
  reg.onSearchResults("p", () => check(false, "called after closing"))();
  reg.clearSearch("p");
  reg.findNext("p", "one");
  await sleep(300);
}

(async () => {
  for (const [name, writes] of Object.entries(CASES)) {
    const before = await run(writes, async (t) => { t.loadAddon(new ImageAddon({ sixelSupport: true, iipSupport: true })); await sleep(120); });
    const now = await run(writes, imagesOnDemand);
    check(before.out === now.out, `${name}: before ${before.out.slice(0, 700)} | now ${now.out.slice(0, 700)}`);
    if (/sixel|iterm/.test(name)) check(now.pictures > 0, `${name}: no picture`);
    if (/attributes|sizes/.test(name)) check(!now.loaded, `${name}: loaded the addon for nothing`);
  }
  const plain = await run(["\x1b[c\x1b[?25l\x1b[?2004h$ npm test\r\n\x1b[32mok\x1b[0m\r\n"], imagesOnDemand);
  check(!plain.loaded, "ordinary output loaded the image addon");
  await search();
  return "PASS";
})().catch((e) => "FAIL " + (e.stack ?? e)).then((body) => fetch("/result", { method: "POST", body }));
