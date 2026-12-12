// Popular Claude Code skills from well-known publishers, as listed on skills.sh (install counts
// from December 2026). Search covers everything else, live.

export interface PopularSkill {
  source: string;
  skillId: string;
  title: string;
  description: string;
  category: "Coding" | "Design" | "Documents" | "Workflow" | "Platforms";
  installs: number;
}

export const POPULAR: PopularSkill[] = [
  { source: "vercel-labs/skills", skillId: "find-skills", title: "Find skills", category: "Workflow", installs: 4_740_000, description: "Lets the agent search for and suggest skills for the task in front of it." },
  { source: "vercel-labs/agent-browser", skillId: "agent-browser", title: "Agent browser", category: "Coding", installs: 1_870_000, description: "Drives a real browser from the terminal: open pages, click, fill forms, take screenshots." },
  { source: "mattpocock/skills", skillId: "grill-me", title: "Grill me", category: "Workflow", installs: 1_690_000, description: "Interviews you about a plan until every open question is settled, before any code is written." },
  { source: "anthropics/skills", skillId: "frontend-design", title: "Frontend design", category: "Design", installs: 1_230_000, description: "Distinctive, production-grade web interfaces instead of generic-looking UI." },
  { source: "mattpocock/skills", skillId: "handoff", title: "Handoff", category: "Workflow", installs: 1_230_000, description: "Writes a handoff note so a fresh session can pick up exactly where this one stopped." },
  { source: "mattpocock/skills", skillId: "tdd", title: "TDD", category: "Coding", installs: 1_340_000, description: "Red, green, refactor: writes the failing test first, then the code that passes it." },
  { source: "mattpocock/skills", skillId: "diagnosing-bugs", title: "Diagnosing bugs", category: "Coding", installs: 1_030_000, description: "A methodical loop for finding the real cause of a bug before changing anything." },
  { source: "vercel-labs/agent-skills", skillId: "vercel-react-best-practices", title: "React best practices", category: "Coding", installs: 975_000, description: "Vercel's React and Next.js performance and correctness guidelines." },
  { source: "vercel-labs/agent-skills", skillId: "web-design-guidelines", title: "Web design guidelines", category: "Design", installs: 962_000, description: "Reviews UI against accessibility, layout and interaction guidelines." },
  { source: "mattpocock/skills", skillId: "code-review", title: "Code review", category: "Coding", installs: 992_000, description: "A structured review of a change: correctness first, then clarity and tests." },
  { source: "supabase/agent-skills", skillId: "supabase-postgres-best-practices", title: "Postgres best practices", category: "Platforms", installs: 514_000, description: "Supabase's guidance for schemas, indexes, row-level security and queries." },
  { source: "obra/superpowers", skillId: "brainstorming", title: "Brainstorming", category: "Workflow", installs: 461_000, description: "Turns a rough idea into a clear design through questions, before implementation." },
  { source: "anthropics/skills", skillId: "skill-creator", title: "Skill creator", category: "Workflow", installs: 456_000, description: "Helps you write, test and improve your own skills." },
  { source: "supabase/agent-skills", skillId: "supabase", title: "Supabase", category: "Platforms", installs: 386_000, description: "Working with Supabase projects: auth, database, storage and edge functions." },
  { source: "obra/superpowers", skillId: "systematic-debugging", title: "Systematic debugging", category: "Coding", installs: 368_000, description: "Four phases, root cause first: no fixes until the bug is understood." },
  { source: "obra/superpowers", skillId: "writing-plans", title: "Writing plans", category: "Workflow", installs: 332_000, description: "Breaks work into a detailed, step-by-step implementation plan." },
  { source: "obra/superpowers", skillId: "verification-before-completion", title: "Verify before done", category: "Workflow", installs: 309_000, description: "Runs the checks and shows the evidence before saying work is finished." },
  { source: "obra/superpowers", skillId: "test-driven-development", title: "Test-driven development", category: "Coding", installs: 308_000, description: "Strict TDD discipline for features and bug fixes." },
  { source: "vercel-labs/agent-skills", skillId: "vercel-react-native-skills", title: "React Native", category: "Coding", installs: 306_000, description: "Best practices for React Native and Expo apps." },
  { source: "anthropics/skills", skillId: "pptx", title: "PowerPoint", category: "Documents", installs: 274_000, description: "Creates and edits .pptx slide decks." },
  { source: "obra/superpowers", skillId: "using-git-worktrees", title: "Git worktrees", category: "Workflow", installs: 259_000, description: "Isolated worktrees for parallel feature work, set up safely." },
  { source: "anthropics/skills", skillId: "pdf", title: "PDF", category: "Documents", installs: 248_000, description: "Reads, fills, merges, splits and creates PDF files." },
  { source: "microsoft/playwright-cli", skillId: "playwright-cli", title: "Playwright", category: "Coding", installs: 240_000, description: "Browser automation and end-to-end testing with Playwright's CLI." },
  { source: "anthropics/skills", skillId: "docx", title: "Word", category: "Documents", installs: 236_000, description: "Creates and edits .docx documents, with tracked changes and comments." },
  { source: "anthropics/skills", skillId: "webapp-testing", title: "Web app testing", category: "Coding", installs: 228_000, description: "Tests local web apps with Playwright: screenshots, logs, interactions." },
  { source: "anthropics/skills", skillId: "xlsx", title: "Excel", category: "Documents", installs: 215_000, description: "Creates and edits spreadsheets, with formulas and formatting." },
  { source: "anthropics/skills", skillId: "mcp-builder", title: "MCP builder", category: "Coding", installs: 155_000, description: "Guides building high-quality MCP servers for tools and APIs." },
  { source: "anthropics/skills", skillId: "canvas-design", title: "Canvas design", category: "Design", installs: 150_000, description: "Posters and visual designs as PNG and PDF files." },
];

export const CATEGORIES = ["All", "Coding", "Workflow", "Design", "Documents", "Platforms"] as const;
