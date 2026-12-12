// The phone's connection to Termium: one WebSocket, every frame sealed with NaCl secretbox.
// The counterpart of src-tauri/src/remote.rs; keep the two in step.
//
// Nonce: the connection id the PC sends in its hello (16 bytes), the direction (1 = phone → PC,
// 2 = PC → phone) and a 7-byte big-endian frame counter. Each side counts its own frames, so a
// frame that's replayed, dropped or reordered fails to open and the connection is dropped.

import nacl from "tweetnacl";

const F_JSON = 1;
const F_OUTPUT = 2;
const F_INPUT = 3;
const UP = 1;
const DOWN = 2;

export type LinkStatus = "connecting" | "open" | "closed" | "badkey" | "kicked";

export interface LinkEvents {
  json(m: Record<string, any>): void;
  output(pty: number, data: Uint8Array): void;
  status(s: LinkStatus): void;
  latency(ms: number): void;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

export function b64urlDecode(s: string): Uint8Array | null {
  try {
    const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
    return Uint8Array.from(b, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

function nonce(sid: Uint8Array, dir: number, n: number): Uint8Array {
  const b = new Uint8Array(24);
  b.set(sid, 0);
  b[16] = dir;
  for (let i = 23; i >= 17; i--) {
    b[i] = n % 256;
    n = Math.floor(n / 256);
  }
  return b;
}

function deviceName(): string {
  const ua = navigator.userAgent;
  let dev = "Browser";
  if (/iPhone/.test(ua)) dev = "iPhone";
  else if (/iPad|Macintosh.*Mobile/.test(ua)) dev = "iPad";
  else if (/Android/.test(ua)) {
    const model = /Android[^;)]*;\s*([^;)]+?)(?:\s+Build|\))/.exec(ua)?.[1]?.trim();
    dev = model && model.length > 1 ? model : "Android phone";
  }
  const br = /EdgiOS|EdgA|Edg\//.test(ua) ? "Edge" : /CriOS|Chrome\//.test(ua) ? "Chrome" : /FxiOS|Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "";
  return br ? `${dev} · ${br}` : dev;
}

export class Link {
  private ws: WebSocket | null = null;
  private sid: Uint8Array | null = null;
  private up = 0;
  private down = 0;
  private ready = false;
  private retry = 0;
  private retryTimer = 0;
  private pingTimer = 0;
  private lastHeard = 0;
  private stopped = false;
  private pings = new Map<number, number>();

  constructor(private key: Uint8Array, private on: LinkEvents) {}

  get isOpen() {
    return this.ready;
  }

  connect() {
    this.stopped = false;
    clearTimeout(this.retryTimer);
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;
    this.on.status("connecting");
    const ws = new WebSocket(`ws://${location.host}/ws`);
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    this.ready = false;
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      this.lastHeard = Date.now();
      if (typeof ev.data === "string") {
        // The only plaintext frame: the PC's hello with this connection's id.
        const m = JSON.parse(ev.data);
        if (m.t !== "hello") return;
        this.sid = Uint8Array.from(atob(m.sid), (c) => c.charCodeAt(0));
        this.up = 0;
        this.down = 0;
        this.sendJson({ t: "hello", device: deviceName() }, true);
        return;
      }
      if (!this.sid) return;
      const plain = nacl.secretbox.open(new Uint8Array(ev.data), nonce(this.sid, DOWN, this.down++), this.key);
      if (!plain) return ws.close();
      if (plain[0] === F_OUTPUT && plain.length >= 5) {
        const pty = new DataView(plain.buffer, plain.byteOffset + 1, 4).getUint32(0, true);
        this.on.output(pty, plain.subarray(5));
      } else if (plain[0] === F_JSON) {
        const m = JSON.parse(dec.decode(plain.subarray(1)));
        if (m.t === "welcome") {
          this.ready = true;
          this.retry = 0;
          this.on.status("open");
          this.startPings();
        } else if (m.t === "pong") {
          const sent = this.pings.get(m.ts);
          if (sent != null) { this.pings.delete(m.ts); this.on.latency(performance.now() - sent); }
        }
        this.on.json(m);
      }
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ready = false;
      this.ws = null;
      clearInterval(this.pingTimer);
      // Re-pairing or a disconnect from the PC: don't come back by ourselves.
      if (ev.code === 4001 || ev.code === 4000) {
        this.stopped = true;
        return this.on.status(ev.code === 4001 ? "badkey" : "kicked");
      }
      this.on.status("closed");
      if (!this.stopped) this.scheduleRetry();
    };
    ws.onerror = () => { /* onclose follows */ };
  }

  /** Reconnect now (the page came back to the front, or the user asked). */
  kick() {
    if (this.stopped) return;
    this.retry = 0;
    if (!this.ws) this.connect();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    this.ws?.close();
  }

  private scheduleRetry() {
    const wait = Math.min(5000, 400 * 2 ** this.retry++);
    this.retryTimer = window.setTimeout(() => this.connect(), wait);
  }

  private startPings() {
    clearInterval(this.pingTimer);
    this.lastHeard = Date.now();
    const ping = () => {
      // Phones drop sockets silently (sleep, network change): nothing heard for a while = gone.
      if (Date.now() - this.lastHeard > 12_000) return this.ws?.close();
      const ts = Math.round(performance.now() * 1000);
      this.pings.set(ts, performance.now());
      if (this.pings.size > 8) this.pings.delete(this.pings.keys().next().value!);
      this.sendJson({ t: "ping", ts });
    };
    ping();
    this.pingTimer = window.setInterval(ping, 4000);
  }

  private seal(plain: Uint8Array, force = false): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.sid || (!this.ready && !force)) return false;
    this.ws.send(nacl.secretbox(plain, nonce(this.sid, UP, this.up++), this.key) as Uint8Array<ArrayBuffer>);
    return true;
  }

  sendJson(m: unknown, force = false): boolean {
    const body = enc.encode(JSON.stringify(m));
    const f = new Uint8Array(1 + body.length);
    f[0] = F_JSON;
    f.set(body, 1);
    return this.seal(f, force);
  }

  /** Keystrokes for terminal `pty`. Strings are UTF-8; `binary` strings are one byte per char. */
  sendInput(pty: number, data: string, binary = false): boolean {
    const body = binary ? Uint8Array.from(data, (c) => c.charCodeAt(0) & 255) : enc.encode(data);
    const f = new Uint8Array(5 + body.length);
    f[0] = F_INPUT;
    new DataView(f.buffer).setUint32(1, pty, true);
    f.set(body, 5);
    return this.seal(f);
  }
}
