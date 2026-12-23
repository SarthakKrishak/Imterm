// The agents Termium knows, with the official command it runs to install each one. They mirror the
// app (src-tauri/src/profiles.rs and src/lib/agents.ts); `next` marks those added after 0.4.1.

export interface Agent { id: string; name: string; by: string; about: string; install: string; next?: boolean; mark?: string }

export const AGENTS: Agent[] = [
  { id: "claude", name: "Claude Code", by: "Anthropic", about: "Claude in your terminal", install: "irm https://claude.ai/install.ps1 | iex" },
  { id: "codex", name: "Codex", by: "OpenAI", about: "Uses your ChatGPT plan or an API key", install: "npm install -g @openai/codex" },
  { id: "gemini", name: "Gemini CLI", by: "Google", about: "Gemini models, open source", install: "npm install -g @google/gemini-cli" },
  { id: "antigravity", name: "Antigravity", by: "Google", about: "Antigravity's agent as a CLI", install: "irm https://antigravity.google/cli/install.ps1 | iex" },
  { id: "opencode", name: "OpenCode", by: "SST", about: "Open source, any model", install: "npm install -g opencode-ai" },
  { id: "copilot", name: "Copilot CLI", by: "GitHub", about: "Needs a Copilot subscription", install: "winget install --id GitHub.Copilot --exact" },
  { id: "cursor", name: "Cursor Agent", by: "Cursor", about: "Cursor's agent as a CLI", install: "irm 'https://cursor.com/install?win32=true' | iex" },
  { id: "muse", name: "Muse Code", by: "Meta", about: "Muse models, by Meta", install: "irm https://dev.meta.ai/install.ps1 | iex", next: true, mark: "Mu" },
  { id: "grok", name: "Grok", by: "xAI", about: "Grok's coding agent", install: "irm https://x.ai/cli/install.ps1 | iex", next: true, mark: "Gk" },
  { id: "qwen", name: "Qwen Code", by: "Alibaba", about: "Qwen models, open source", install: "npm install -g @qwen-code/qwen-code@latest" },
  { id: "pi", name: "Pi", by: "Pi", about: "Small, extensible agent", install: "irm https://pi.dev/install.ps1 | iex" },
  { id: "amp", name: "Amp", by: "Sourcegraph", about: "Frontier models, team threads", install: "npm install -g @sourcegraph/amp" },
  { id: "droid", name: "Droid", by: "Factory", about: "Factory's coding agent", install: "irm https://app.factory.ai/cli/windows | iex" },
  { id: "kimi", name: "Kimi Code", by: "Moonshot AI", about: "Kimi models", install: "irm https://code.kimi.com/kimi-code/install.ps1 | iex" },
  { id: "kiro", name: "Kiro CLI", by: "AWS", about: "Spec-driven agent", install: "irm 'https://cli.kiro.dev/install.ps1' | iex" },
  { id: "cline", name: "Cline", by: "Cline", about: "Open source, any model", install: "npm install -g cline" },
  { id: "kilo", name: "Kilo Code", by: "Kilo", about: "Open source, any model", install: "npm install -g @kilocode/cli" },
  { id: "auggie", name: "Auggie", by: "Augment Code", about: "Large-codebase context", install: "npm install -g @augmentcode/auggie" },
  { id: "crush", name: "Crush", by: "Charm", about: "Open source, any model", install: "winget install --id charmbracelet.crush --exact" },
  { id: "dsh", name: "DeepSeek Harness", by: "DeepSeek", about: "Official preview, opens in your browser", install: "npm install -g @deepseek-ai/dsh", next: true, mark: "Ds" },
  { id: "deepcode", name: "Deep Code", by: "Community", about: "DeepSeek models in the terminal", install: "npm install -g @vegamo/deepcode-cli", next: true, mark: "Dc" },
  { id: "codewhale", name: "CodeWhale", by: "Community", about: "Terminal agent, DeepSeek by default", install: "npm install -g codewhale", next: true, mark: "Cw" },
  { id: "vibe", name: "Mistral Vibe", by: "Mistral AI", about: "Mistral models, open source", install: "uv tool install --python 3.14 mistral-vibe", next: true, mark: "Vi" },
  { id: "goose", name: "Goose", by: "Agentic AI Foundation", about: "Open source, any model", install: "irm https://raw.githubusercontent.com/aaif-goose/goose/main/download_cli.ps1 | iex", next: true, mark: "Go" },
  { id: "hermes", name: "Hermes Agent", by: "Nous Research", about: "Open source, any model", install: "irm https://hermes-agent.nousresearch.com/install.ps1 | iex", next: true, mark: "He" },
  { id: "continue", name: "Continue", by: "Continue", about: "Open source, any model", install: "npm install -g @continuedev/cli", next: true, mark: "Cn" },
  { id: "qoder", name: "Qoder", by: "Alibaba", about: "Qoder's agent as a CLI", install: "npm install -g @qoder-ai/qodercli", next: true, mark: "Qo" },
  { id: "codebuddy", name: "CodeBuddy", by: "Tencent", about: "Tencent's coding agent", install: "npm install -g @tencent-ai/codebuddy-code", next: true, mark: "Cb" },
  { id: "freebuff", name: "Freebuff", by: "Codebuff", about: "Free, supported by ads", install: "npm install -g freebuff", next: true, mark: "Fb" },
  { id: "aider", name: "Aider", by: "Aider", about: "Pair programming with git", install: "irm https://aider.chat/install.ps1 | iex" },
  { id: "ollama", name: "Ollama", by: "Ollama", about: "Runs models on this PC", install: "irm https://ollama.com/install.ps1 | iex" },
];
