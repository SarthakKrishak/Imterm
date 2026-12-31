// Release notes, newest first. Shown once in What's new after an update (src/lib/updates.ts).
// Write each item for users: what they can do now, in one or two short sentences.

import type { ReleaseArtId } from "./releaseArt";

export interface ReleaseItem {
  title: string;
  text: string;
  /** Its picture (releaseArt.ts). Notes with one are shown large, first. */
  art?: ReleaseArtId;
}
export interface Release {
  version: string;
  date: string;
  items: ReleaseItem[];
}

/** Fixes are written as "Fix: …" and listed on their own, after what's new. */
export const isFix = (i: ReleaseItem) => i.title.startsWith("Fix: ");
export const fixTitle = (i: ReleaseItem) => i.title.charAt(5).toUpperCase() + i.title.slice(6);

export const RELEASES: Release[] = [
  {
    version: "0.5.2",
    date: "December 2026",
    items: [
      { title: "Counting how many people use Termium", text: "Once a day, Termium now sends a random number it made up on your PC, so we know how many people use it. Nothing about you, your files or your agents is sent. Turn it off in Settings → General → Count this PC." },
      { title: "Quicker to start", text: "Finding your installed agents now takes a fraction of the time, so the first tab opens sooner." },
      { title: "Fix: notes on lines stay where they belong", text: "Notes in Changes and Compare follow their code while an agent keeps editing, and one you're still writing is never lost. If its line is gone, the note is shown at the top." },
      { title: "Fix: sending while an agent asks something", text: "Sending notes or a prompt to an agent that's asking for permission could answer the question for you. Termium now asks first." },
      { title: "Fix: typing in the Code view", text: "Ctrl+C, Ctrl+V, Shift+Enter, Ctrl+Shift+K and Alt+arrows now work in the file you're editing, instead of going to the terminal." },
      { title: "Fix: agents' edits that didn't show", text: "A file open in the Code view, or just being opened, always shows the last thing an agent wrote to it." },
      { title: "Fix: a checkpoint no longer stops an agent", text: "When git can't read a file, Termium tells you there's no checkpoint and starts the agent anyway." },
      { title: "Fix: applying a compare result with other encodings", text: "Files that aren't UTF-8, and names with accents, are applied exactly as the agent left them." },
      { title: "Fix: closing a tab", text: "Programs you opened from it in their own window, such as your editor, stay open. What it left running in the background still ends." },
      { title: "Fix: keep going after a usage limit", text: "Reading the same limit message again no longer starts the wait over or puts it off to the next day." },
      { title: "Fix: shortcuts on other keyboards", text: "Ctrl shortcuts work when your keyboard types Russian, Greek, Hindi or another alphabet." },
      { title: "Fix: the secret check covers every new file", text: "Before you commit from a folder inside a project, new files elsewhere in the project are checked too." },
    ],
  },
  {
    version: "0.5.1",
    date: "December 2026",
    items: [
      { title: "Every agent's own logo", art: "logos", text: "Muse Code, Grok, DeepSeek Harness, Mistral Vibe, Goose and the rest of the 12 new agents now show their makers' real logos instead of two letters." },
      { title: "Logos in File Explorer too", art: "menu", text: "Right-click a folder and point at Open in Termium: each agent in the list has its own logo, so you can pick one at a glance." },
      { title: "A better What's new", text: "Each version has its own page, with pictures of the big changes and buttons that take you straight to them." },
      { title: "Less to load at startup", text: "The parts for searching a terminal and for showing pictures in it now load the first time you use them." },
    ],
  },
  {
    version: "0.5.0",
    date: "December 2026",
    items: [
      { title: "A new look, everywhere", art: "look", text: "Settings, What's new, Usage, Diagnostics, the first-run setup and every menu are redesigned, so they're easier to read and find your way around in." },
      { title: "Terminals on other machines, over SSH", art: "ssh", text: "Add a server or another PC in Settings → SSH and remote, and open it like any other terminal: in a tab, a split or an empty space. Hosts in your SSH config appear by themselves. Passwords are asked for in the terminal, and Termium never stores them." },
      { title: "12 more agents", art: "agents", text: "Muse Code, Grok, DeepSeek Harness, Deep Code, CodeWhale, Mistral Vibe, Goose, Hermes Agent, Continue, Qoder, CodeBuddy and Freebuff are found by themselves once they're installed." },
      { title: "About 60% less CPU while agents work", art: "cpu", text: "Measured with four agents working at once, next to 0.4.1. Termium also stops drawing when other windows cover it completely, and catches up when you come back." },
      { title: "A better Preview", art: "preview", text: "Preview shows which of your dev servers are running. Pick element now works inside menus, dialogs and popovers, and on disabled buttons." },
      { title: "Fix: tooltips on one line", text: "A button's name and its shortcut now sit side by side on one line, and tooltips stay inside the window." },
      { title: "Fix: plan usage that stopped updating", text: "Termium asks for your plan's numbers less often, so Claude and ChatGPT stop turning it away. If they do, you see the last numbers and how old they are." },
    ],
  },
  {
    version: "0.4.1",
    date: "December 2026",
    items: [
      { title: "See what changed since the last commit", art: "marks", text: "In the Code view, lines you or an agent changed since the last commit get a coloured bar beside the line numbers and a soft background: green for new lines, blue for changed ones, and a red notch where lines were removed. The marks follow your typing and update after each commit." },
      { title: "Undo your edits and the file is clean again", text: "Unsaved now means different from the file on disk. Type a change, then remove it, and the unsaved dot clears and the status bar says your edits are undone, with nothing to save." },
      { title: "Edited files that went back", text: "In the Code view's Edited list, a file an agent changed and then put back the way it was in the last commit is marked no changes." },
    ],
  },
  {
    version: "0.4.0",
    date: "December 2026",
    items: [
      { title: "Compare agents on one task", art: "compare", text: "Give the same prompt to two to five agents at once. Each works in its own git worktree, so they can't get in each other's way. Changes → Compare shows what each one did; apply the best result to your folder, with a checkpoint first, and remove the rest in a click." },
      { title: "Leave notes on the lines an agent changed", art: "notes", text: "Click a line number in any diff, in Changes or Compare, and write what should change. Send all your notes to the agent as one message, with the file, line and code each one is about." },
      { title: "Pull requests and CI checks", art: "checks", text: "With the GitHub CLI signed in, the Changes panel shows your branch's pull request, its review and its checks. Fix checks sends the failing CI log to your agent, Address review sends the reviewers' comments, and Open pull request pushes and opens one." },
      { title: "Preview your app and pick an element", text: "Preview in the status bar opens your dev server in its own window. Click Pick element, then any part of the page: its selector, HTML, styles, and the component and source file when your dev build exposes them, land in your agent's prompt." },
      { title: "See how much of your plan is left", art: "plan", text: "A ring in the status bar shows how much of your Claude or ChatGPT plan is left for the agent you're using, straight from the same numbers /usage shows. Click it for every limit and when each one resets." },
      { title: "Switch accounts in a click", text: "Save your Claude Code and Codex sign-ins in the plan menu and switch between them with one click. They're encrypted for your Windows account and never leave your PC." },
      { title: "Agents inside WSL", text: "Open a folder that lives in a WSL distro and its terminals and agents run inside that distro, with your Linux shell and the agents installed there. Git, Changes, checkpoints and Compare work there too." },
      { title: "Commit from the Changes panel", text: "Write a message and commit everything, or let the agent in that space write the message and commit for you." },
      { title: "Fix: prompts send in Codex", text: "Prompts sent from the composer, and the new review and CI buttons, now reach Codex as a sent message instead of sitting in its input box." },
    ],
  },
  {
    version: "0.3.0",
    date: "December 2026",
    items: [
      { title: "Colour your spaces", art: "colours", text: "Right-click a space and pick one of nine colours. Its folder icon takes the colour, and the space you're in gets a soft tint, so you can tell projects apart at a glance." },
      { title: "Group spaces, like browser tab groups", text: "Right-click a space and choose Add to new group, or drag spaces onto a group's label. Groups have a name and a colour, fold away with a click, and still show when an agent inside needs you." },
      { title: "Skills for Claude Code", art: "skills", text: "The new Skills page (Ctrl+Shift+L) lists every skill Claude Code can use: yours, the project's, your plugins' and claude.ai's. Browse popular skills or search thousands on skills.sh, read one, and add it in one click." },
      { title: "Skills show up by themselves", text: "A skill you copy in, one Claude Code writes for you, or one a plugin brings appears in Skills within a second, with a note that it's new." },
      { title: "A tab for each agent in a team", text: "When Claude Code starts subagents, a tab for each one appears under its pane. Open one to follow its task, the tools it runs and what they return, live, while the main session keeps running." },
      { title: "Lighter while you're not looking", text: "Termium no longer runs git every few seconds in spaces where nothing is happening, and checks an agent's screen only when it changes, so it uses less CPU while idle." },
      { title: "Your work is safer", text: "Unsaved edits in the Code view survive switching spaces and closing the panel, and Termium won't quit, update or close their space until you save or discard them. If a settings or session file can't be read, Termium keeps it instead of saving over it." },
      { title: "Fix: no processes left behind", text: "Closing a pane, or quitting, now ends every program it started, even ones whose parent had already exited." },
    ],
  },
  {
    version: "0.2.8",
    date: "December 2026",
    items: [
      { title: "A smoother working spinner", text: "The ring next to a working agent now turns evenly, even while a pane is printing a lot of output, and slows down while Termium is in the background." },
      { title: "Less memory in the background", text: "Terminals in tabs you aren't looking at, and every terminal while Termium is minimised, give their graphics memory back. They get it again the moment you look at them." },
      { title: "Fix: the new icon everywhere", text: "Some places in Windows, such as the Start menu, search and taskbar, could keep showing Termium's old icon after an update. Installing an update now refreshes them." },
    ],
  },
  {
    version: "0.2.7",
    date: "December 2026",
    items: [
      { title: "A new look and logo", text: "Termium is now graphite and calm, with a new logo, and Settings and every panel match. Colour means something again: an orange dot is an agent that needs you." },
      { title: "A cleaner sidebar and an icon rail", text: "Overview, Inbox, Changes, Code, Clipboard and Settings moved to a rail at the left edge; hover it for names and shortcuts. Open folder sits under the search box, and each agent is one tidy line." },
      { title: "Checkpoints you can count on", text: "There's now always a checkpoint from before an agent started, even on a freshly committed repo. Restores give back your files byte for byte, every restore can be undone from a clearly named checkpoint, and each git worktree keeps its own." },
      { title: "Fix: Termium is back in the Start menu", text: "If you updated from Imterm, Termium was missing from the Start menu and Windows search. This update puts it back." },
      { title: "Safer with untrusted output", text: "A program could close Termium with one crafted escape sequence, or make it contact a network share the next time it started. Both are fixed, and pasted file names are always quoted safely in PowerShell." },
      { title: "The Code view keeps your files intact", text: "Saving no longer changes Windows line endings, files in other encodings open read-only instead of being rewritten, and an interrupted save can't leave a half-written file." },
      { title: "More fixes", text: "Agents installed but not yet on your PATH are found again, a damaged session no longer stops Termium from starting, and updates now come from the new website address." },
    ],
  },
  {
    version: "0.2.6",
    date: "December 2026",
    items: [
      { title: "File icons in the Code view", text: "Files in the tree, tabs and Go to file (Ctrl+P) now have an icon for their type, coloured by language, so you can tell them apart at a glance." },
      { title: "A text cursor in the editor", text: "The pointer turns into a text cursor over the Code view's editor, so it's clear where you can click and type." },
      { title: "A clearer first-run setup", text: "Setup now shows its steps down the side, so you can jump between them. It also shows which agents are ready, which you can install, and the shells it found." },
      { title: "A new What's new", text: "This window got a redesign: an icon for each change, a heading for each version you missed, and a link to the full release notes." },
    ],
  },
  {
    version: "0.2.5",
    date: "December 2026",
    items: [
      { title: "Imterm is now Termium", text: "Same app, new name and logo. Your spaces, settings, saved keys and checkpoints came with you, and the old Imterm app was removed." },
      { title: "Watch agents write code", text: "Open the Code view (Ctrl+Shift+I) to see your project's files beside the terminal. Files open the moment an agent saves them, with the new lines highlighted. You can edit and save there too." },
      { title: "Run agents on local models", text: "Settings → Models → Local models installs and starts Ollama, pulls models and picks one for agents. Then choose New session → Run on → Local." },
      { title: "Pi and 10 more agents", text: "Pi, Amp, Droid, Kimi Code, Kiro CLI, Cline, Kilo Code, Auggie, Crush and Aider join the list, each with its own logo and a one-click install." },
      { title: "A cleaner look", text: "A refreshed design throughout, hover labels only where they help, and the model picker now opens on top of Settings." },
      { title: "Fixes", text: "You can drag the window again, Usage shows its numbers, and Termium trims its memory after a minute in the background." },
    ],
  },
  {
    version: "0.2.4",
    date: "December 2026",
    items: [
      { title: "Pin your favourite spaces", text: "Drag a space to the top of the sidebar, or click its pin, and it becomes a tile you can reach in one click, with a badge when an agent there needs you. Drag spaces to put them in any order." },
      { title: "Fold the sidebar", text: "Fold a space to hide its agents, fold them all at once, or fold the whole Spaces list. Termium remembers what you folded." },
      { title: "Much lighter while agents work", text: "Termium uses far less CPU while agents run or wait for you, almost none when minimised, and frees graphics memory while it's minimised." },
      { title: "Clearer memory use", text: "Usage now shows Termium's own memory separately from your agents and shells, so you can see what's using it." },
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
      { title: "Always opens, or says why", text: "If something on your PC stops Termium from starting, Termium now says what's wrong instead of doing nothing, and offers to fix the most common cause (a damaged display cache) with one click." },
      { title: "Lighter and quicker", text: "Termium now ships as a true production build: 22% less code to load, and faster screen updates." },
    ],
  },
  {
    version: "0.2.1",
    date: "December 2026",
    items: [
      { title: "Install agents in one click", text: "Pick an agent you don't have yet, or click Install in Settings → Agents. Termium runs its official installer in a tab, adds Node.js first if it needs it, checks it works, then Enter starts it." },
      { title: "New installs found right away", text: "An agent CLI you install while Termium is open shows up without restarting Termium." },
    ],
  },
  {
    version: "0.2.0",
    date: "December 2026",
    items: [
      { title: "Updates, built in", text: "Termium tells you when a new version is out and installs it in one click, whenever it suits you. This popup shows what changed." },
      { title: "Agents on the taskbar", text: "The taskbar button shows a moving bar while an agent works and turns yellow when one needs you, even with Termium minimised." },
      { title: "Tokens per agent", text: "Claude Code and Codex rows in the sidebar show the tokens their conversation has used. Hover for details, including Codex's plan usage." },
      { title: "Codex continues after a usage limit", text: "When Codex's limit resets, Termium types \"continue\" for it, unless you've typed in that pane since. Claude Code already does this on its own." },
      { title: "Collision warnings", text: "Termium warns you when two agents edit the same file in the same folder, before one overwrites the other." },
      { title: "Secret guard", text: "The Changes panel flags API keys and private keys in what changed, so they don't get committed." },
      { title: "Diagnostics", text: "Settings → About → Run diagnostics checks shells, agents, git and the Windows pieces Termium relies on, with a fix for anything that's off." },
      { title: "Lighter and faster", text: "No CPU while Termium isn't the active window, less memory while minimised, and much faster output with Microsoft's current console layer." },
    ],
  },
  {
    version: "0.1.0",
    date: "December 2026",
    items: [
      { title: "The first release", text: "A native Windows terminal for coding agents: Claude Code, Codex, Gemini CLI, Copilot CLI, Cursor CLI, OpenCode, Qwen Code and Antigravity, detected on your PATH." },
      { title: "Live status and a chime", text: "Every agent shows Working, Needs you or Done, and a sound plays when one needs you or finishes, even with Termium minimised." },
      { title: "Checkpoints and the Changes panel", text: "Your working tree is saved before each agent starts, so you can rewind in one click, and the Changes panel shows every file and diff as agents work." },
      { title: "Spaces, splits and the prompt composer", text: "Group tabs by repository, split panes, and send one prompt to several agents at once." },
      { title: "Usage dashboard and clipboard history", text: "See what Termium and each agent cost your PC, and find anything you copied, with passwords never recorded." },
    ],
  },
];
