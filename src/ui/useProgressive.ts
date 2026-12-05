import { useEffect, useState } from "react";

/**
 * For long lists in overlays: render the first `first` rows on the frame the overlay
 * opens, and everything after on the next frame. The overlay appears a frame sooner and
 * the rows that were off-screen anyway arrive before anyone could scroll to them.
 */
export function useProgressive<T>(items: T[], first = 20): T[] {
  const [all, setAll] = useState(false);
  useEffect(() => {
    const r = requestAnimationFrame(() => setAll(true));
    return () => cancelAnimationFrame(r);
  }, []);
  return all ? items : items.slice(0, first);
}
