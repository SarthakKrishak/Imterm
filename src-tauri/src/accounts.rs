//! Several Claude or ChatGPT (Codex) accounts, one click apart. Termium keeps a copy of each
//! signed-in account's credential file, encrypted for this Windows user (DPAPI), and switching
//! puts the chosen one back where the agent reads it:
//!   Claude Code: ~/.claude/.credentials.json (and the account block in ~/.claude.json)
//!   Codex:       ~/.codex/auth.json
//! Sign-ins rotate their tokens as they're used, so before switching away, the copy of the
//! account in use is refreshed from the file: a saved account never goes stale while active.
//! Nothing leaves this PC. Running sessions keep the account they started with.

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub id: String,
    pub provider: String,
    pub label: String,
    pub email: Option<String>,
    pub plan: Option<String>,
    pub saved_at: u64,
    #[serde(skip_deserializing, default)]
    pub active: bool,
}

static LOCK: Mutex<()> = Mutex::new(());

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

fn dir() -> PathBuf {
    #[cfg(test)]
    if let Some(d) = std::env::var_os("TERMIUM_TEST_ACCOUNTS_DIR") {
        return PathBuf::from(d);
    }
    crate::system::config_dir().join("accounts")
}

fn index_path() -> PathBuf {
    dir().join("accounts.json")
}

fn blob_path(provider: &str, id: &str) -> PathBuf {
    dir().join(format!("{provider}-{id}.bin"))
}

fn read_index() -> Vec<Account> {
    fs::read_to_string(index_path()).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(p) = path.parent() {
        fs::create_dir_all(p).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension(format!("tmp-{}", std::process::id()));
    fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })
}

fn write_index(list: &[Account]) -> Result<(), String> {
    write_atomic(&index_path(), serde_json::to_string_pretty(list).map_err(|e| e.to_string())?.as_bytes())
}

// ── DPAPI ───────────────────────────────────────────────────────────────────

fn protect(data: &[u8], decrypt: bool) -> Result<Vec<u8>, String> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB};
    let input = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 };
    let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
    // SAFETY: input points at `data` for the call; DPAPI allocates `out`, freed with LocalFree below.
    let ok = unsafe {
        if decrypt {
            CryptUnprotectData(&input, std::ptr::null_mut(), std::ptr::null(), std::ptr::null(), std::ptr::null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out)
        } else {
            CryptProtectData(&input, std::ptr::null(), std::ptr::null(), std::ptr::null(), std::ptr::null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out)
        }
    };
    if ok == 0 || out.pbData.is_null() {
        return Err(if decrypt { "This saved account can't be read on this Windows account." } else { "Couldn't encrypt the account." }.into());
    }
    // SAFETY: DPAPI returned `cbData` bytes at `pbData`.
    let v = unsafe { std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec() };
    unsafe { LocalFree(out.pbData as _) };
    Ok(v)
}

// ── What each agent keeps ───────────────────────────────────────────────────

fn creds_path(provider: &str) -> Option<PathBuf> {
    match provider {
        "claude" => crate::agentusage::claude_home().map(|h| h.join(".credentials.json")),
        "codex" => std::env::var_os("CODEX_HOME").filter(|v| !v.is_empty()).map(PathBuf::from)
            .or_else(|| dirs::home_dir().map(|h| h.join(".codex")))
            .map(|h| h.join("auth.json")),
        _ => None,
    }
}

/// ~/.claude.json: Claude Code keeps the signed-in account's name and email there.
fn claude_state_path() -> Option<PathBuf> {
    match std::env::var_os("CLAUDE_CONFIG_DIR").filter(|v| !v.is_empty()) {
        Some(d) => Some(PathBuf::from(d).join(".claude.json")),
        None => dirs::home_dir().map(|h| h.join(".claude.json")),
    }
}

fn jwt_claims(token: &str) -> Option<serde_json::Value> {
    use base64::Engine;
    let payload = token.split('.').nth(1)?;
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(payload.trim_end_matches('=')).ok()?;
    serde_json::from_slice(&bytes).ok()
}

struct Identity {
    id: String,
    email: Option<String>,
    plan: Option<String>,
}

/// `block` is the account block Claude Code keeps in ~/.claude.json. Not every version writes the
/// account's id beside its tokens; the block has it too.
fn claude_identity(o: &serde_json::Value, block: &serde_json::Value) -> Option<Identity> {
    o["accessToken"].as_str().filter(|t| !t.is_empty())?;
    let id = o["accountUuid"].as_str()
        .or_else(|| o["organizationUuid"].as_str())
        .or_else(|| block["accountUuid"].as_str())?;
    let email = [&block["accountUuid"], &block["organizationUuid"]]
        .iter()
        .any(|v| v.as_str() == Some(id))
        .then(|| block["emailAddress"].as_str().map(String::from))
        .flatten();
    let plan = o["subscriptionType"].as_str().map(|s| {
        let tier = o["rateLimitTier"].as_str().unwrap_or_default();
        match s {
            "max" if tier.contains("20x") => "Max 20x".to_string(),
            "max" if tier.contains("5x") => "Max 5x".to_string(),
            _ => cap(s),
        }
    });
    Some(Identity { id: safe_id(id), email, plan })
}

/// Who a credential file belongs to. The id is stable across token refreshes.
fn identity(provider: &str, creds: &serde_json::Value) -> Option<Identity> {
    match provider {
        "claude" => claude_identity(&creds["claudeAiOauth"], &claude_account_block().unwrap_or_default()),
        "codex" => {
            let t = &creds["tokens"];
            t["access_token"].as_str().filter(|x| !x.is_empty())?;
            let claims = t["id_token"].as_str().and_then(jwt_claims).unwrap_or_default();
            let auth = &claims["https://api.openai.com/auth"];
            let id = t["account_id"].as_str().or_else(|| auth["chatgpt_account_id"].as_str()).or_else(|| claims["sub"].as_str())?.to_string();
            let email = claims["email"].as_str().map(String::from);
            let plan = auth["chatgpt_plan_type"].as_str().filter(|p| !p.is_empty()).map(cap);
            // One ChatGPT workspace can hold several people: tell them apart by user too.
            let user = claims["sub"].as_str().or_else(|| auth["chatgpt_user_id"].as_str()).unwrap_or_default();
            Some(Identity { id: safe_id(&format!("{id}-{user}")), email, plan })
        }
        _ => None,
    }
}

/// Which account an agent is signed in to, as a one-way hash: enough to tell two accounts apart.
pub fn fingerprint(provider: &str) -> Option<String> {
    use std::hash::{Hash, Hasher};
    let (creds, _) = read_creds(provider)?;
    let mut h = std::collections::hash_map::DefaultHasher::new();
    identity(provider, &creds)?.id.hash(&mut h);
    Some(format!("{:016x}", h.finish()))
}

fn cap(s: &str) -> String {
    let mut c = s.chars();
    c.next().map_or_else(String::new, |f| f.to_uppercase().collect::<String>() + c.as_str())
}

/// Ids become file names: keep them short and plain.
fn safe_id(raw: &str) -> String {
    let h = raw.bytes().fold(0xcbf29ce484222325u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x100000001b3));
    format!("{h:016x}")
}

fn read_creds(provider: &str) -> Option<(serde_json::Value, Vec<u8>)> {
    let bytes = fs::read(creds_path(provider)?).ok()?;
    let v = serde_json::from_slice(&bytes).ok()?;
    Some((v, bytes))
}

/// The saved copy, with Claude's account block (from ~/.claude.json) alongside.
#[derive(Serialize, Deserialize)]
struct Saved {
    creds: serde_json::Value,
    #[serde(default)]
    claude_account: Option<serde_json::Value>,
}

fn claude_account_block() -> Option<serde_json::Value> {
    let s = fs::read_to_string(claude_state_path()?).ok()?;
    let v: serde_json::Value = serde_json::from_str(&s).ok()?;
    v.get("oauthAccount").cloned().filter(|b| b.is_object())
}

fn store(provider: &str, ident: &Identity, creds: &serde_json::Value, label: Option<&str>) -> Result<(), String> {
    let saved = Saved { creds: creds.clone(), claude_account: if provider == "claude" { claude_account_block() } else { None } };
    let enc = protect(&serde_json::to_vec(&saved).map_err(|e| e.to_string())?, false)?;
    write_atomic(&blob_path(provider, &ident.id), &enc)?;
    let mut list = read_index();
    let existing = list.iter_mut().find(|a| a.provider == provider && a.id == ident.id);
    match existing {
        Some(a) => {
            if let Some(l) = label { a.label = l.to_string(); }
            if ident.email.is_some() { a.email = ident.email.clone(); }
            if ident.plan.is_some() { a.plan = ident.plan.clone(); }
            a.saved_at = now_ms();
        }
        None => list.push(Account {
            id: ident.id.clone(),
            provider: provider.into(),
            label: label.map(String::from).or_else(|| ident.email.clone()).unwrap_or_else(|| format!("Account {}", &ident.id[..6])),
            email: ident.email.clone(),
            plan: ident.plan.clone(),
            saved_at: now_ms(),
            active: false,
        }),
    }
    write_index(&list)
}

// ── Commands ────────────────────────────────────────────────────────────────

pub fn list(provider: &str) -> Vec<Account> {
    let _g = LOCK.lock();
    let active = read_creds(provider).and_then(|(v, _)| identity(provider, &v)).map(|i| i.id);
    read_index()
        .into_iter()
        .filter(|a| a.provider == provider)
        .map(|mut a| {
            a.active = active.as_deref() == Some(a.id.as_str());
            a
        })
        .collect()
}

/// Save the account the agent is signed in to now.
pub fn save_current(provider: &str, label: &str) -> Result<Account, String> {
    let _g = LOCK.lock();
    let (creds, _) = read_creds(provider).ok_or("Sign in to the agent first, then save the account.")?;
    let ident = identity(provider, &creds).ok_or("The agent isn't signed in with a subscription account.")?;
    let label = label.trim();
    store(provider, &ident, &creds, (!label.is_empty()).then_some(label))?;
    let mut a = read_index().into_iter().find(|a| a.provider == provider && a.id == ident.id).ok_or("Couldn't save the account.")?;
    a.active = true;
    Ok(a)
}

pub fn switch(provider: &str, id: &str) -> Result<(), String> {
    let _g = LOCK.lock();
    if !read_index().iter().any(|a| a.provider == provider && a.id == id) {
        return Err("That account isn't saved any more.".into());
    }
    let target = creds_path(provider).ok_or("Unknown agent.")?;
    // Keep the outgoing account's newest tokens (they rotate), and never lose an unsaved sign-in.
    if let Some((cur, _)) = read_creds(provider) {
        if let Some(ident) = identity(provider, &cur) {
            if ident.id == id {
                return Ok(()); // already in use
            }
            store(provider, &ident, &cur, None)?;
        }
    }
    let enc = fs::read(blob_path(provider, id)).map_err(|_| "The saved copy of this account is missing. Sign in to it again and save it.".to_string())?;
    let saved: Saved = serde_json::from_slice(&protect(&enc, true)?).map_err(|_| "The saved copy of this account is damaged.".to_string())?;
    write_atomic(&target, &serde_json::to_vec_pretty(&saved.creds).map_err(|e| e.to_string())?)?;
    if provider == "claude" {
        if let (Some(block), Some(p)) = (saved.claude_account, claude_state_path()) {
            // Only the account block changes; everything else in ~/.claude.json is kept as is.
            if let Some(mut st) = fs::read_to_string(&p).ok().and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok()) {
                if let Some(o) = st.as_object_mut() {
                    o.insert("oauthAccount".into(), block);
                    if let Ok(text) = serde_json::to_string_pretty(&st) {
                        let _ = write_atomic(&p, text.as_bytes());
                    }
                }
            }
        }
    }
    crate::planusage::forget(provider);
    Ok(())
}

pub fn remove(provider: &str, id: &str) -> Result<(), String> {
    let _g = LOCK.lock();
    let mut list = read_index();
    list.retain(|a| !(a.provider == provider && a.id == id));
    write_index(&list)?;
    let _ = fs::remove_file(blob_path(provider, id));
    Ok(())
}

pub fn rename(provider: &str, id: &str, label: &str) -> Result<(), String> {
    let _g = LOCK.lock();
    let label = label.trim();
    if label.is_empty() || label.len() > 80 {
        return Err("Give the account a short name.".into());
    }
    let mut list = read_index();
    let a = list.iter_mut().find(|a| a.provider == provider && a.id == id).ok_or("That account isn't saved any more.")?;
    a.label = label.into();
    write_index(&list)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dpapi_round_trip() {
        let secret = br#"{"claudeAiOauth":{"accessToken":"sk-x"}}"#;
        let enc = protect(secret, false).unwrap();
        assert_ne!(&enc[..], &secret[..]);
        assert_eq!(protect(&enc, true).unwrap(), secret.to_vec());
        assert!(protect(b"not dpapi", true).is_err());
    }

    /// Two Codex sign-ins in a temporary CODEX_HOME: save both, switch back and forth, and the
    /// outgoing account's refreshed tokens are kept.
    #[test]
    fn save_and_switch() {
        use base64::Engine;
        let base = std::env::temp_dir().join(format!("termium-accounts-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(base.join("codex")).unwrap();
        std::env::set_var("CODEX_HOME", base.join("codex"));
        std::env::set_var("TERMIUM_TEST_ACCOUNTS_DIR", base.join("store"));
        let auth = |sub: &str, token: &str| {
            let claims = serde_json::json!({"sub": sub, "email": format!("{sub}@x.y"), "https://api.openai.com/auth": {"chatgpt_plan_type": "pro"}});
            let jwt = format!("h.{}.s", base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(claims.to_string()));
            serde_json::json!({"auth_mode": "chatgpt", "tokens": {"access_token": token, "refresh_token": token, "id_token": jwt, "account_id": "acc"}}).to_string()
        };
        let file = base.join("codex").join("auth.json");
        let current = || serde_json::from_str::<serde_json::Value>(&fs::read_to_string(&file).unwrap()).unwrap()["tokens"]["access_token"].as_str().unwrap().to_string();

        fs::write(&file, auth("ann", "ann-1")).unwrap();
        let ann = save_current("codex", "Work").unwrap();
        fs::write(&file, auth("bob", "bob-1")).unwrap();
        let bob = save_current("codex", "").unwrap();
        assert_eq!(bob.label, "bob@x.y");
        let l = list("codex");
        assert_eq!(l.len(), 2);
        assert!(l.iter().find(|a| a.id == bob.id).unwrap().active);

        // Bob's tokens rotate while in use; switching away keeps the new ones.
        fs::write(&file, auth("bob", "bob-2")).unwrap();
        switch("codex", &ann.id).unwrap();
        assert_eq!(current(), "ann-1");
        assert!(list("codex").iter().find(|a| a.id == ann.id).unwrap().active);
        switch("codex", &bob.id).unwrap();
        assert_eq!(current(), "bob-2");

        rename("codex", &ann.id, "Personal").unwrap();
        remove("codex", &ann.id).unwrap();
        assert_eq!(list("codex").len(), 1);
        assert!(switch("codex", &ann.id).is_err());
        std::env::remove_var("CODEX_HOME");
        std::env::remove_var("TERMIUM_TEST_ACCOUNTS_DIR");
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn identities() {
        let c: serde_json::Value = serde_json::from_str(r#"{"claudeAiOauth":{"accessToken":"a","refreshToken":"r","accountUuid":"u-1","subscriptionType":"max","rateLimitTier":"default_claude_max_20x"}}"#).unwrap();
        let i = identity("claude", &c).unwrap();
        assert_eq!(i.plan.as_deref(), Some("Max 20x"));
        // Same account after a token refresh: same id.
        let c2: serde_json::Value = serde_json::from_str(r#"{"claudeAiOauth":{"accessToken":"b","refreshToken":"s","accountUuid":"u-1","subscriptionType":"max"}}"#).unwrap();
        assert_eq!(identity("claude", &c2).unwrap().id, i.id);
        assert!(identity("claude", &serde_json::json!({})).is_none());

        // Tokens without an account id: the block in ~/.claude.json says whose they are.
        let tokens = serde_json::json!({"accessToken": "a", "subscriptionType": "pro"});
        let block = serde_json::json!({"accountUuid": "u-1", "organizationUuid": "o-1", "emailAddress": "me@x.y"});
        let i3 = claude_identity(&tokens, &block).unwrap();
        assert_eq!((i3.id.as_str(), i3.email.as_deref(), i3.plan.as_deref()), (i.id.as_str(), Some("me@x.y"), Some("Pro")));
        assert!(claude_identity(&tokens, &serde_json::Value::Null).is_none());
        // Someone else's block never names this account.
        let other = serde_json::json!({"accessToken": "a", "accountUuid": "u-2"});
        assert_eq!(claude_identity(&other, &block).unwrap().email, None);

        use base64::Engine;
        let claims = serde_json::json!({"sub": "user-9", "email": "a@b.c", "https://api.openai.com/auth": {"chatgpt_plan_type": "plus"}});
        let jwt = format!("x.{}.y", base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(claims.to_string()));
        let x = serde_json::json!({"tokens": {"access_token": "t", "id_token": jwt, "account_id": "acc-1"}});
        let i = identity("codex", &x).unwrap();
        assert_eq!((i.email.as_deref(), i.plan.as_deref()), (Some("a@b.c"), Some("Plus")));
        assert_eq!(i.id.len(), 16);
        assert!(identity("codex", &serde_json::json!({"OPENAI_API_KEY": "sk"})).is_none());
    }
}
