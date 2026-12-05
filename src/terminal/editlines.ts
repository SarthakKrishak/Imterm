// Which files an agent says it just changed, read from the tool-call lines it prints.
// Kept free of imports so it can be tested on its own (scripts/test-editlines.mjs).

/** Lines where an agent says it changed a file. Group 1 is the path. */
export const EDIT_LINES: RegExp[] = [
  // Claude Code: "⏺ Update(src/app.ts)", "⏺ Write(src/new.ts)", "⏺ Edit(…)", "⏺ MultiEdit(…)"
  /^[\s⏺●•◦]*(?:Update|Write|Edit|MultiEdit|Create)\(([^)\s]+)\)/,
  // Codex: "• Edited src/app.ts (+3 -1)", "• Added test/x.test.ts (+52)", "• Deleted old.ts"
  /^[\s⏺●•◦└]*(?:Edited|Added|Updated|Deleted|Created|Wrote)\s+([\w@./\\-]+\.[\w]+)(?:\s|$)/,
  // Gemini CLI and OpenCode style: "✓ WriteFile Writing to src/app.ts", "✓ Edit src/app.ts: …"
  /^[\s✓✔⏺●•]*(?:WriteFile|Edit|Replace)\s+(?:Writing to\s+)?([\w@./\\-]+\.[\w]+)/,
];

/** Paths an agent reports editing in these screen lines (as written, relative to its folder). */
export function editedFiles(lines: string[]): string[] {
  const out = new Set<string>();
  for (const line of lines) {
    for (const re of EDIT_LINES) {
      const m = re.exec(line);
      if (m) {
        const p = m[1].replace(/\\/g, "/").replace(/^\.\//, "").replace(/[,:;]+$/, "");
        if (p.length > 2 && !p.includes("..")) out.add(p);
        break;
      }
    }
  }
  return [...out];
}
