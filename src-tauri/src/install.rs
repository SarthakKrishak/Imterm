//! One-click install for agent CLIs. Each agent has a fixed recipe: its official installer
//! (checked against the vendor's docs), the command it provides, where that command lands, and
//! the Node.js it needs. The UI can only name an agent; it can never pass a command to run.
//! install.ps1 does the work in a visible pane and exits 0 only once the command answers
//! `--version`.

use base64::Engine;

pub struct Recipe {
    pub name: &'static str,
    bin: &'static str,
    /// "script" (the vendor's PowerShell installer), "npm", "winget" or "uv" (Python tools)
    method: &'static str,
    /// What the user is told is being used.
    source: &'static str,
    /// Script URL, npm package, winget id or uv tool.
    package: &'static str,
    node_min: u32,
    /// Where the vendor's installer puts the command, in case it doesn't add it to PATH.
    dirs: &'static [&'static str],
    docs: &'static str,
    note: &'static str,
}

const NPM_DIR: &str = r"%APPDATA%\npm";

pub fn recipe(agent: &str) -> Option<Recipe> {
    let r = match agent {
        "claude" => Recipe {
            name: "Claude Code", bin: "claude", method: "script",
            source: "Anthropic's official installer (claude.ai/install.ps1)", package: "https://claude.ai/install.ps1",
            node_min: 0, dirs: &[r"%USERPROFILE%\.local\bin"], docs: "https://code.claude.com/docs/en/setup", note: "",
        },
        "codex" => Recipe {
            name: "Codex", bin: "codex", method: "npm",
            source: "npm (@openai/codex), OpenAI's official package", package: "@openai/codex",
            node_min: 18, dirs: &[NPM_DIR], docs: "https://developers.openai.com/codex/cli", note: "",
        },
        "gemini" => Recipe {
            name: "Gemini CLI", bin: "gemini", method: "npm",
            source: "npm (@google/gemini-cli), Google's official package", package: "@google/gemini-cli",
            node_min: 20, dirs: &[NPM_DIR], docs: "https://geminicli.com/docs/get-started/installation/", note: "",
        },
        "opencode" => Recipe {
            name: "OpenCode", bin: "opencode", method: "npm",
            source: "npm (opencode-ai), the official package", package: "opencode-ai",
            node_min: 18, dirs: &[NPM_DIR], docs: "https://opencode.ai/docs", note: "",
        },
        "qwen" => Recipe {
            name: "Qwen Code", bin: "qwen", method: "npm",
            source: "npm (@qwen-code/qwen-code), the official package", package: "@qwen-code/qwen-code@latest",
            node_min: 22, dirs: &[NPM_DIR], docs: "https://github.com/QwenLM/qwen-code", note: "",
        },
        "copilot" => Recipe {
            name: "Copilot CLI", bin: "copilot", method: "winget",
            source: "winget (GitHub.Copilot), GitHub's official package", package: "GitHub.Copilot",
            node_min: 0, dirs: &[], docs: "https://docs.github.com/en/copilot/how-tos/copilot-cli/install-copilot-cli",
            note: "Copilot CLI needs an active GitHub Copilot subscription, and PowerShell 7 on Windows (winget install Microsoft.PowerShell).",
        },
        "cursor" => Recipe {
            name: "Cursor Agent", bin: "cursor-agent", method: "script",
            source: "Cursor's official installer (cursor.com/install)", package: "https://cursor.com/install?win32=true",
            node_min: 0, dirs: &[r"%LOCALAPPDATA%\cursor-agent"], docs: "https://cursor.com/docs/cli/installation", note: "",
        },
        "antigravity" => Recipe {
            name: "Antigravity", bin: "agy", method: "script",
            source: "Google's official installer (antigravity.google/cli/install.ps1)", package: "https://antigravity.google/cli/install.ps1",
            node_min: 0, dirs: &[r"%LOCALAPPDATA%\agy\bin"], docs: "https://antigravity.google/docs/cli/install", note: "",
        },
        "pi" => Recipe {
            name: "Pi", bin: "pi", method: "script",
            source: "Pi's official installer (pi.dev/install.ps1)", package: "https://pi.dev/install.ps1",
            node_min: 0, dirs: &[NPM_DIR], docs: "https://pi.dev",
            note: "Pi runs its commands in Git Bash: install Git for Windows (winget install Git.Git) if you haven't. Then run /login in Pi to pick a model.",
        },
        "amp" => Recipe {
            name: "Amp", bin: "amp", method: "npm",
            source: "npm (@sourcegraph/amp), Sourcegraph's official package", package: "@sourcegraph/amp",
            node_min: 18, dirs: &[NPM_DIR], docs: "https://ampcode.com/manual", note: "",
        },
        "droid" => Recipe {
            name: "Droid", bin: "droid", method: "script",
            source: "Factory's official installer (app.factory.ai/cli/windows)", package: "https://app.factory.ai/cli/windows",
            node_min: 0, dirs: &[r"%USERPROFILE%\bin", r"%USERPROFILE%\.factory\bin"], docs: "https://docs.factory.ai/cli/getting-started/quickstart",
            note: "Droid asks you to sign in to a (free) Factory account the first time.",
        },
        "kimi" => Recipe {
            name: "Kimi Code", bin: "kimi", method: "script",
            source: "Moonshot AI's official installer (code.kimi.com)", package: "https://code.kimi.com/kimi-code/install.ps1",
            node_min: 0, dirs: &[r"%USERPROFILE%\.local\bin"], docs: "https://www.kimi.com/code/docs/en/kimi-code-cli/guides/getting-started.html",
            note: "Kimi Code uses Git Bash: install Git for Windows (winget install Git.Git) if you haven't.",
        },
        "kiro" => Recipe {
            name: "Kiro CLI", bin: "kiro-cli", method: "script",
            source: "Kiro's official installer (cli.kiro.dev/install.ps1)", package: "https://cli.kiro.dev/install.ps1",
            node_min: 0, dirs: &[r"%USERPROFILE%\.local\bin"], docs: "https://kiro.dev/docs/cli/installation/",
            note: "Kiro CLI needs Windows 11.",
        },
        "cline" => Recipe {
            name: "Cline", bin: "cline", method: "npm",
            source: "npm (cline), Cline's official package", package: "cline",
            node_min: 20, dirs: &[NPM_DIR], docs: "https://docs.cline.bot/cline-cli/installation", note: "",
        },
        "kilo" => Recipe {
            name: "Kilo Code", bin: "kilo", method: "npm",
            source: "npm (@kilocode/cli), Kilo's official package", package: "@kilocode/cli",
            node_min: 18, dirs: &[NPM_DIR], docs: "https://kilo.ai/docs/cli", note: "",
        },
        "auggie" => Recipe {
            name: "Auggie", bin: "auggie", method: "npm",
            source: "npm (@augmentcode/auggie), Augment's official package", package: "@augmentcode/auggie",
            node_min: 22, dirs: &[NPM_DIR], docs: "https://docs.augmentcode.com/cli/setup-auggie/install-auggie-cli", note: "",
        },
        "crush" => Recipe {
            name: "Crush", bin: "crush", method: "winget",
            source: "winget (charmbracelet.crush), Charm's official package", package: "charmbracelet.crush",
            node_min: 0, dirs: &[], docs: "https://github.com/charmbracelet/crush#installation", note: "",
        },
        "muse" => Recipe {
            name: "Muse Code", bin: "muse", method: "script",
            source: "Meta's official installer (dev.meta.ai/install.ps1)", package: "https://dev.meta.ai/install.ps1",
            node_min: 0, dirs: &[r"%LOCALAPPDATA%\Programs\muse"], docs: "https://dev.meta.ai/docs/muse-code", note: "Muse Code asks you to sign in the first time.",
        },
        "grok" => Recipe {
            name: "Grok", bin: "grok", method: "script",
            source: "xAI's official installer (x.ai/cli/install.ps1)", package: "https://x.ai/cli/install.ps1",
            node_min: 0, dirs: &[r"%USERPROFILE%\.grok\bin"], docs: "https://docs.x.ai/build/cli/reference", note: "Grok asks you to sign in the first time.",
        },
        "dsh" => Recipe {
            name: "DeepSeek Harness", bin: "dsh", method: "npm",
            source: "npm (@deepseek-ai/dsh), DeepSeek's official package", package: "@deepseek-ai/dsh",
            node_min: 24, dirs: &[NPM_DIR], docs: "https://github.com/deepseek-ai/deepseek-harness",
            note: "This is DeepSeek's developer preview. It runs in this terminal and opens its page in your browser.",
        },
        "deepcode" => Recipe {
            name: "Deep Code", bin: "deepcode", method: "npm",
            source: "npm (@vegamo/deepcode-cli), a community agent for DeepSeek models", package: "@vegamo/deepcode-cli",
            node_min: 22, dirs: &[NPM_DIR], docs: "https://www.npmjs.com/package/@vegamo/deepcode-cli", note: "Deep Code needs a DeepSeek API key.",
        },
        "codewhale" => Recipe {
            name: "CodeWhale", bin: "codewhale", method: "npm",
            source: "npm (codewhale), a community agent that uses DeepSeek by default", package: "codewhale",
            node_min: 22, dirs: &[NPM_DIR], docs: "https://www.npmjs.com/package/codewhale", note: "CodeWhale needs a DeepSeek API key, or a key for another model.",
        },
        "vibe" => Recipe {
            name: "Mistral Vibe", bin: "vibe", method: "uv",
            source: "uv (mistral-vibe), Mistral's official package", package: "mistral-vibe",
            node_min: 0, dirs: &[r"%USERPROFILE%\.local\bin"], docs: "https://github.com/mistralai/mistral-vibe", note: "Mistral Vibe asks for your Mistral API key the first time.",
        },
        "goose" => Recipe {
            name: "Goose", bin: "goose", method: "script",
            source: "Goose's official installer (github.com/aaif-goose/goose)", package: "https://raw.githubusercontent.com/aaif-goose/goose/main/download_cli.ps1",
            node_min: 0, dirs: &[r"%USERPROFILE%\.local\bin"], docs: "https://github.com/aaif-goose/goose", note: "Run \"goose configure\" once to choose a model.",
        },
        "hermes" => Recipe {
            name: "Hermes Agent", bin: "hermes", method: "script",
            source: "Nous Research's official installer (hermes-agent.nousresearch.com)", package: "https://hermes-agent.nousresearch.com/install.ps1",
            node_min: 0, dirs: &[r"%LOCALAPPDATA%\hermes\bin"], docs: "https://github.com/NousResearch/hermes-agent", note: "",
        },
        "continue" => Recipe {
            name: "Continue", bin: "cn", method: "npm",
            source: "npm (@continuedev/cli), Continue's official package", package: "@continuedev/cli",
            node_min: 20, dirs: &[NPM_DIR], docs: "https://docs.continue.dev/guides/cli", note: "",
        },
        "qoder" => Recipe {
            name: "Qoder", bin: "qodercli", method: "npm",
            source: "npm (@qoder-ai/qodercli), Qoder's official package", package: "@qoder-ai/qodercli",
            node_min: 20, dirs: &[NPM_DIR], docs: "https://docs.qoder.com/cli/quick-start", note: "",
        },
        "codebuddy" => Recipe {
            name: "CodeBuddy", bin: "codebuddy", method: "npm",
            source: "npm (@tencent-ai/codebuddy-code), Tencent's official package", package: "@tencent-ai/codebuddy-code",
            node_min: 20, dirs: &[NPM_DIR], docs: "https://www.codebuddy.ai/cli", note: "",
        },
        "freebuff" => Recipe {
            name: "Freebuff", bin: "freebuff", method: "npm",
            source: "npm (freebuff), Codebuff's official package", package: "freebuff",
            node_min: 18, dirs: &[NPM_DIR], docs: "https://www.npmjs.com/package/freebuff", note: "Freebuff is free and shows ads.",
        },
        "aider" => Recipe {
            name: "Aider", bin: "aider", method: "script",
            source: "Aider's official installer (aider.chat/install.ps1)", package: "https://aider.chat/install.ps1",
            node_min: 0, dirs: &[r"%USERPROFILE%\.local\bin"], docs: "https://aider.chat/docs/install.html", note: "",
        },
        "ollama" => Recipe {
            name: "Ollama", bin: "ollama", method: "script",
            source: "Ollama's official installer (ollama.com/install.ps1)", package: "https://ollama.com/install.ps1",
            node_min: 0, dirs: &[r"%LOCALAPPDATA%\Programs\Ollama"], docs: "https://docs.ollama.com/windows",
            note: "Ollama runs in the background. Pull a model next: Settings → Models → Local models.",
        },
        _ => return None,
    };
    Some(r)
}

fn quote(s: &str) -> String {
    crate::profiles::ps_quote(s)
}

/// The full installer script for an agent: its recipe as variables, then install.ps1.
pub fn script(r: &Recipe) -> String {
    let dirs = r.dirs.iter().map(|d| quote(d)).collect::<Vec<_>>().join(", ");
    format!(
        "$Name = {}\n$Bin = {}\n$Method = {}\n$Source = {}\n$Package = {}\n$NodeMin = {}\n$Dirs = @({})\n$Docs = {}\n$Note = {}\n{}",
        quote(r.name), quote(r.bin), quote(r.method), quote(r.source), quote(r.package), r.node_min, dirs, quote(r.docs), quote(r.note),
        include_str!("install.ps1")
    )
}

/// Program and arguments that run the installer for `agent` in a pane.
pub fn launch(agent: &str) -> Result<(String, Vec<String>), String> {
    let r = recipe(agent).ok_or_else(|| format!("Termium can't install '{agent}' automatically."))?;
    let utf16: Vec<u8> = script(&r).encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
    let encoded = base64::engine::general_purpose::STANDARD.encode(utf16);
    let root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
    Ok((
        format!(r"{root}\System32\WindowsPowerShell\v1.0\powershell.exe"),
        vec!["-NoLogo".into(), "-NoProfile".into(), "-ExecutionPolicy".into(), "Bypass".into(), "-EncodedCommand".into(), encoded],
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_known_agent_has_a_recipe_and_unknown_ones_dont() {
        for id in crate::profiles::tests::known_ids() {
            let r = recipe(id).unwrap_or_else(|| panic!("no recipe for {id}"));
            assert!(["script", "npm", "winget", "uv"].contains(&r.method));
            if r.method == "npm" { assert!(r.node_min >= 18); }
            if r.method == "script" { assert!(r.package.starts_with("https://")); }
        }
        assert!(recipe("rm -rf /").is_none());
        assert!(launch("whatever").is_err());
    }

    #[test]
    fn command_line_fits_and_quotes_safely() {
        for id in crate::profiles::tests::known_ids() {
            let (prog, args) = launch(id).unwrap();
            assert!(prog.ends_with("powershell.exe"));
            // Windows command lines max out at 32,767 characters.
            assert!(args.iter().map(|a| a.len() + 1).sum::<usize>() < 30_000, "{id} command line too long");
        }
        assert_eq!(quote("it's"), "'it''s'");
    }

    /// These folders once lost their backslashes (`%USERPROFILE%.local<backspace>in`), so agents
    /// installed but not yet on PATH were never found.
    #[test]
    fn install_folders_are_real_paths() {
        for id in crate::profiles::tests::known_ids() {
            for d in recipe(id).unwrap().dirs {
                assert!(crate::profiles::well_formed_dir(d), "{id}: bad folder {d:?}");
            }
        }
    }
}
