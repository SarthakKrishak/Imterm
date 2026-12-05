import type { LayoutNode, SplitDir } from "@/types";
import { uid } from "@/lib/util";

export function leaves(n: LayoutNode): string[] {
  return n.type === "leaf" ? [n.paneId] : [...leaves(n.a), ...leaves(n.b)];
}

export function splitLeaf(root: LayoutNode, target: string, newId: string, dir: SplitDir, before = false): LayoutNode {
  if (root.type === "leaf") {
    if (root.paneId !== target) return root;
    const a: LayoutNode = { type: "leaf", paneId: target };
    const b: LayoutNode = { type: "leaf", paneId: newId };
    return { type: "split", id: uid(), dir, ratio: 0.5, a: before ? b : a, b: before ? a : b };
  }
  return { ...root, a: splitLeaf(root.a, target, newId, dir, before), b: splitLeaf(root.b, target, newId, dir, before) };
}

export function removeLeaf(root: LayoutNode, id: string): LayoutNode | null {
  if (root.type === "leaf") return root.paneId === id ? null : root;
  const a = removeLeaf(root.a, id);
  const b = removeLeaf(root.b, id);
  if (!a) return b;
  if (!b) return a;
  return { ...root, a, b };
}

export function setRatio(root: LayoutNode, splitId: string, ratio: number): LayoutNode {
  if (root.type === "leaf") return root;
  if (root.id === splitId) return { ...root, ratio: Math.min(0.9, Math.max(0.1, ratio)) };
  return { ...root, a: setRatio(root.a, splitId, ratio), b: setRatio(root.b, splitId, ratio) };
}

/** Adjust the nearest ancestor split of `paneId` with the given direction. */
export function nudge(root: LayoutNode, paneId: string, dir: SplitDir, delta: number): LayoutNode {
  const path: Extract<LayoutNode, { type: "split" }>[] = [];
  const find = (n: LayoutNode): boolean => {
    if (n.type === "leaf") return n.paneId === paneId;
    path.push(n);
    if (find(n.a) || find(n.b)) return true;
    path.pop();
    return false;
  };
  if (!find(root)) return root;
  for (let i = path.length - 1; i >= 0; i--) {
    const s = path[i];
    if (s.dir === dir) {
      const inA = leaves(s.a).includes(paneId);
      return setRatio(root, s.id, s.ratio + (inA ? delta : -delta));
    }
  }
  return root;
}

interface Rect { x: number; y: number; w: number; h: number }

export function rects(n: LayoutNode, r: Rect = { x: 0, y: 0, w: 1, h: 1 }, out = new Map<string, Rect>()) {
  if (n.type === "leaf") {
    out.set(n.paneId, r);
    return out;
  }
  if (n.dir === "row") {
    const w1 = r.w * n.ratio;
    rects(n.a, { x: r.x, y: r.y, w: w1, h: r.h }, out);
    rects(n.b, { x: r.x + w1, y: r.y, w: r.w - w1, h: r.h }, out);
  } else {
    const h1 = r.h * n.ratio;
    rects(n.a, { x: r.x, y: r.y, w: r.w, h: h1 }, out);
    rects(n.b, { x: r.x, y: r.y + h1, w: r.w, h: r.h - h1 }, out);
  }
  return out;
}

export function neighbor(root: LayoutNode, from: string, d: "left" | "right" | "up" | "down"): string | null {
  const all = rects(root);
  const s = all.get(from);
  if (!s) return null;
  const cx = s.x + s.w / 2;
  const cy = s.y + s.h / 2;
  let best: string | null = null;
  let bestScore = Infinity;
  const eps = 1e-6;
  for (const [id, r] of all) {
    if (id === from) continue;
    let ok = false;
    let primary = 0;
    let overlap = 0;
    if (d === "left") { ok = r.x + r.w <= s.x + eps; primary = s.x - (r.x + r.w); overlap = Math.min(s.y + s.h, r.y + r.h) - Math.max(s.y, r.y); }
    if (d === "right") { ok = r.x >= s.x + s.w - eps; primary = r.x - (s.x + s.w); overlap = Math.min(s.y + s.h, r.y + r.h) - Math.max(s.y, r.y); }
    if (d === "up") { ok = r.y + r.h <= s.y + eps; primary = s.y - (r.y + r.h); overlap = Math.min(s.x + s.w, r.x + r.w) - Math.max(s.x, r.x); }
    if (d === "down") { ok = r.y >= s.y + s.h - eps; primary = r.y - (s.y + s.h); overlap = Math.min(s.x + s.w, r.x + r.w) - Math.max(s.x, r.x); }
    if (!ok || overlap <= 0) continue;
    const ox = r.x + r.w / 2 - cx;
    const oy = r.y + r.h / 2 - cy;
    const score = primary * 10 + Math.hypot(ox, oy);
    if (score < bestScore) { bestScore = score; best = id; }
  }
  return best;
}
