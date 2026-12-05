// Hand-drawn accents, the same pencil style as the website. Used sparingly: a ring around
// empty-state icons and an underline under a few headings. rough.js only computes the
// paths; React renders them, so nothing touches the DOM directly.

import { useMemo, type ReactNode } from "react";
import rough from "roughjs";

const gen = rough.generator();
const pencil = (seed: number, strokeWidth = 1.4) => ({ seed, roughness: 1.3, bowing: 1.2, strokeWidth, stroke: "currentColor" });

function Paths({ sets }: { sets: ReturnType<typeof gen.toPaths> }) {
  return <>{sets.map((p, i) => <path key={i} d={p.d} fill="none" stroke="currentColor" strokeWidth={p.strokeWidth} strokeLinecap="round" vectorEffect="non-scaling-stroke" />)}</>;
}

/** A wobbly underline below its children. */
export function Underline({ children, seed = 7 }: { children: ReactNode; seed?: number }) {
  const sets = useMemo(() => gen.toPaths(gen.curve([[2, 6], [60, 9], [130, 4], [198, 7]], pencil(seed, 2.2))), [seed]);
  return (
    <span className="sk-under">
      {children}
      <svg className="sk-under-line" viewBox="0 0 200 12" preserveAspectRatio="none" aria-hidden="true"><Paths sets={sets} /></svg>
    </span>
  );
}

/** A pencil ring around an icon. */
export function Ring({ children, size = 40, seed = 3 }: { children: ReactNode; size?: number; seed?: number }) {
  const sets = useMemo(() => gen.toPaths(gen.ellipse(size / 2, size / 2, size - 5, size - 6, pencil(seed))), [size, seed]);
  return (
    <span className="sk-ring" style={{ width: size, height: size }}>
      <svg viewBox={`0 0 ${size} ${size}`} aria-hidden="true"><Paths sets={sets} /></svg>
      {children}
    </span>
  );
}
