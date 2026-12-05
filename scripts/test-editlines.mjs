// node scripts/test-editlines.mjs — checks the agent edit-line parser against real output shapes.
import assert from "node:assert/strict";
const { editedFiles } = await import("../src/terminal/editlines.ts");

const cases = [
  // Claude Code
  [["⏺ Update(src/api/limit.ts)", "  ⎿  Added 64 lines"], ["src/api/limit.ts"]],
  [["⏺ Write(test/new.test.ts)"], ["test/new.test.ts"]],
  [[String.raw`● Edit(src\app.ts)`], ["src/app.ts"]], // Windows separators
  [["⏺ Read(src/api/server.ts)", "⏺ Bash(pnpm test)"], []], // reads and commands are not edits
  // Codex
  [["• Edited src/app.ts (+3 -1)"], ["src/app.ts"]],
  [["• Added test/limit.test.ts (+52)"], ["test/limit.test.ts"]],
  [["  └ Edited ./README.md"], ["README.md"]],
  [["• Ran pnpm test", "• Explored"], []],
  // Gemini CLI style
  [["✔ WriteFile Writing to src/app.ts"], ["src/app.ts"]],
  // Prose that mentions files must not count
  [["I'll update src/app.ts next.", "The file src/app.ts looks fine"], []],
  [["⏺ Update(../outside.ts)"], []], // paths leaving the folder are ignored
];
let n = 0;
for (const [lines, want] of cases) { assert.deepEqual(editedFiles(lines), want, JSON.stringify(lines)); n++; }
console.log(`editlines: ${n} cases pass`);
