// Release notes, newest first. Shown once in What's new after an update (src/lib/updates.ts).
// Write each item for users: what they can do now, in one or two short sentences.

export interface ReleaseItem {
  title: string;
  text: string;
}
export interface Release {
  version: string;
  date: string;
  items: ReleaseItem[];
}

export const RELEASES: Release[] = [
  {
    version: "0.2.4",
    date: "December 2026",
    items: [
      { title: "Pin your favourite spaces", text: "Drag a space to the top of the sidebar, or click its pin, and it becomes a tile you can reach in one click, with a badge when an agent there needs you. Drag spaces to put them in any order." },
      { title: "Fold the sidebar", text: "Fold a space to hide its agents, fold them all at once, or fold the whole Spaces list. Imterm remembers what you folded." },
      { title: "Much lighter while agents work", text: "Imterm uses far less CPU while agents run or wait for you, almost none when minimised, and frees graphics memory while it's minimised." },
      { title: "Clearer memory use", text: "Usage now shows Imterm's own memory separately from your agents and shells, so you can see what's using it." },
    ],
  },
  {
    version: "0.2.3",
    date: "December 2026",
    items: [
      { title: "A clearer sidebar", text: "Each folder you work in is now a card, with its agents running in a lane underneath it. Open folder sits right next to New session." },
      { title: "Easier to get back to work", text: "Esc closes Inbox, Changes and Clipboard, and picking an agent or a space closes Overview. The tool you have open is highlighted." },
      { title: "Quieter", text: "No more hover labels repeating text you can already see, and git is checked less often in spaces you aren't looking at." },
    ],
  },
  {
    version: "0.2.2",
    date: "December 2026",
    items: [
      { title: "Always opens, or says why", text: "If something on your PC stops Imterm from starting, Imterm now says what's wrong instead of doing nothing, and offers to fix the most common cause (a damaged display cache) with one click." },
      { title: "Lighter and quicker", text: "Imterm now ships as a true production build: 22% less code to load, and faster screen updates." },
    ],
  },
  {
    version: "0.2.1",
    date: "December 2026",
    items: [
      { title: "Install agents in one click", text: "Pick an agent you don't have yet, or click Install in Settings → Agents. Imterm runs its official installer in a tab, adds Node.js first if it needs it, checks it works, then Enter starts it." },
      { title: "New installs found right away", text: "An agent CLI you install while Imterm is open shows up without restarting Imterm." },
    ],
  },
  {
    version: "0.2.0",
    date: "December 2026",
    items: [
      { title: "Updates, built in", text: "Imterm tells you when a new version is out and installs it in one click, whenever it suits you. This popup shows what changed." },
      { title: "Agents on the taskbar", text: "The taskbar button shows a moving bar while an agent works and turns yellow when one needs you, even with Imterm minimised." },
      { title: "Tokens per agent", text: "Claude Code and Codex rows in the sidebar show the tokens their conversation has used. Hover for details, including Codex's plan usage." },
      { title: "Codex continues after a usage limit", text: "When Codex's limit resets, Imterm types \"continue\" for it, unless you've typed in that pane since. Claude Code already does this on its own." },
      { title: "Collision warnings", text: "Imterm warns you when two agents edit the same file in the same folder, before one overwrites the other." },
      { title: "Secret guard", text: "The Changes panel flags API keys and private keys in what changed, so they don't get committed." },
      { title: "Diagnostics", text: "Settings → About → Run diagnostics checks shells, agents, git and the Windows pieces Imterm relies on, with a fix for anything that's off." },
      { title: "Lighter and faster", text: "No CPU while Imterm isn't the active window, less memory while minimised, and much faster output with Microsoft's current console layer." },
    ],
  },
  {
    version: "0.1.0",
    date: "December 2026",
    items: [
      { title: "The first release", text: "A native Windows terminal for coding agents: Claude Code, Codex, Gemini CLI, Copilot CLI, Cursor CLI, OpenCode, Qwen Code and Antigravity, detected on your PATH." },
      { title: "Live status and a chime", text: "Every agent shows Working, Needs you or Done, and a sound plays when one needs you or finishes, even with Imterm minimised." },
      { title: "Checkpoints and the Changes panel", text: "Your working tree is saved before each agent starts, so you can rewind in one click, and the Changes panel shows every file and diff as agents work." },
      { title: "Spaces, splits and the prompt composer", text: "Group tabs by repository, split panes, and send one prompt to several agents at once." },
      { title: "Usage dashboard and clipboard history", text: "See what Imterm and each agent cost your PC, and find anything you copied, with passwords never recorded." },
    ],
  },
];
