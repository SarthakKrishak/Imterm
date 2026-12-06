// Credit for Glyph UI, the terminal component library the Usage and Diagnostics views are built
// with (vendor/glyph). Shown wherever Glyph components render.

export function GlyphCredit() {
  return (
    <span className="glyph-credit" aria-label="Built with Glyph UI">
      <span className="gc-mark" aria-hidden>◆</span>
      Built with <b>Glyph UI</b>
    </span>
  );
}
