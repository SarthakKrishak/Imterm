// Who makes each agent and what it is, for the lists that offer them (Settings, setup, New
// session). The commands and installers live in the backend (profiles.rs, install.rs).

export interface AgentInfo { by: string; about: string }

const INFO: Record<string, AgentInfo> = {
  claude: { by: "Anthropic", about: "Claude in your terminal" },
  codex: { by: "OpenAI", about: "Uses your ChatGPT plan or an API key" },
  gemini: { by: "Google", about: "Gemini models, open source" },
  antigravity: { by: "Google", about: "Antigravity's agent as a CLI" },
  opencode: { by: "SST", about: "Open source, any model" },
  copilot: { by: "GitHub", about: "Needs a Copilot subscription" },
  cursor: { by: "Cursor", about: "Cursor's agent as a CLI" },
  muse: { by: "Meta", about: "Muse models, by Meta" },
  grok: { by: "xAI", about: "Grok's coding agent" },
  qwen: { by: "Alibaba", about: "Qwen models, open source" },
  kimi: { by: "Moonshot AI", about: "Kimi models" },
  dsh: { by: "DeepSeek", about: "Official preview, opens in your browser" },
  deepcode: { by: "Community", about: "DeepSeek models in the terminal" },
  codewhale: { by: "Community", about: "Terminal agent, DeepSeek by default" },
  vibe: { by: "Mistral AI", about: "Mistral models, open source" },
  goose: { by: "Agentic AI Foundation", about: "Open source, any model" },
  hermes: { by: "Nous Research", about: "Open source, any model" },
  amp: { by: "Sourcegraph", about: "Frontier models, team threads" },
  droid: { by: "Factory", about: "Factory's coding agent" },
  pi: { by: "Pi", about: "Small, extensible agent" },
  kiro: { by: "AWS", about: "Spec-driven agent" },
  cline: { by: "Cline", about: "Open source, any model" },
  kilo: { by: "Kilo", about: "Open source, any model" },
  auggie: { by: "Augment Code", about: "Large-codebase context" },
  crush: { by: "Charm", about: "Open source, any model" },
  aider: { by: "Aider", about: "Pair programming with git" },
  continue: { by: "Continue", about: "Open source, any model" },
  qoder: { by: "Alibaba", about: "Qoder's agent as a CLI" },
  codebuddy: { by: "Tencent", about: "Tencent's coding agent" },
  freebuff: { by: "Codebuff", about: "Free, supported by ads" },
  ollama: { by: "Ollama", about: "Runs models on this PC" },
};

export const agentInfo = (id: string): AgentInfo | undefined => INFO[id];

/** What to show first when nothing is installed yet. */
export const POPULAR_AGENTS = ["claude", "codex", "gemini", "opencode", "copilot", "cursor", "muse", "grok"];

/** Agents that match what's typed: by name, maker or description. */
export function matchesAgent(a: { id: string; name: string }, q: string): boolean {
  const t = q.trim().toLowerCase();
  if (!t) return true;
  const i = INFO[a.id];
  return `${a.name} ${a.id} ${i?.by ?? ""} ${i?.about ?? ""}`.toLowerCase().includes(t);
}
