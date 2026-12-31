//! How many PCs use Termium. Downloads can't tell: people click twice, or never install.
//!
//! The first time, Termium makes a random number and keeps it in its settings folder. About once
//! a day it sends that number to the website (website/api/count.ts), which keeps it with the time
//! it was last seen. The number is made of nothing but chance: it isn't derived from the PC, the
//! user or their files, and nothing else is sent with it.
//!
//! It's a setting (Settings → General → Count this PC). Turned off, nothing is sent, and the PC is
//! taken out of the count. Debug builds and test profiles are never counted.

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const SITE: &str = "https://termium.imaginum.in/api/count/";
/// Less than a day, so a PC used at the same hour every day is seen every day.
const AGAIN: Duration = Duration::from_secs(20 * 60 * 60);

#[derive(Serialize, Deserialize)]
struct Pc {
    /// 128 random bits, in hex.
    id: String,
    /// When the website last took it (seconds since 1970; 0: never).
    #[serde(default)]
    sent: u64,
}

#[derive(Serialize)]
struct Report<'a> {
    id: &'a str,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    leave: bool,
}

fn file(dir: &Path) -> PathBuf {
    dir.join("pc.json")
}

fn load(dir: &Path) -> Option<Pc> {
    let pc: Pc = serde_json::from_slice(&std::fs::read(file(dir)).ok()?).ok()?;
    (pc.id.len() == 32 && pc.id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))).then_some(pc)
}

fn save(dir: &Path, pc: &Pc) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    crate::accounts::write_atomic(&file(dir), &serde_json::to_vec(pc).map_err(|e| e.to_string())?)
}

/// Report this PC, unless it was reported in the last day.
fn report(dir: &Path, now: u64, send: impl Fn(&Report) -> Result<(), String>) -> Result<(), String> {
    let mut pc = match load(dir) {
        Some(pc) => pc,
        None => {
            let mut bits = [0u8; 16];
            getrandom::fill(&mut bits).map_err(|e| e.to_string())?;
            let pc = Pc { id: format!("{:032x}", u128::from_le_bytes(bits)), sent: 0 };
            // Kept before it's sent: a number that can't be kept would be a new PC every day.
            save(dir, &pc)?;
            pc
        }
    };
    // A time in the future means the clock was set back: don't wait for it.
    if pc.sent <= now && now - pc.sent < AGAIN.as_secs() {
        return Ok(());
    }
    send(&Report { id: &pc.id, leave: false })?;
    pc.sent = now;
    save(dir, &pc)
}

/// Take this PC out of the count and drop its number. If the website can't be reached, the number
/// is gone all the same, and stops counting as in use after 30 days.
fn leave(dir: &Path, send: impl Fn(&Report) -> Result<(), String>) -> Result<(), String> {
    let pc = load(dir);
    match std::fs::remove_file(file(dir)) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.to_string()),
        _ => {}
    }
    match pc {
        Some(pc) if pc.sent > 0 => send(&Report { id: &pc.id, leave: true }),
        _ => Ok(()),
    }
}

fn post(url: &str, body: &Report) -> Result<(), String> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(15)))
        .user_agent("Termium")
        .build()
        .into();
    let body = serde_json::to_string(body).map_err(|e| e.to_string())?;
    agent.post(url).header("Content-Type", "application/json").send(body).map(|_| ()).map_err(|e| e.to_string())
}

/// Count this PC (at most once a day), or take it out of the count.
pub fn set(on: bool) -> Result<(), String> {
    // One at a time: the switch can be flipped faster than the website answers.
    static ONE: Mutex<()> = Mutex::new(());
    if cfg!(debug_assertions) || crate::system::profile().is_some() {
        return Ok(());
    }
    let _one = ONE.lock();
    let dir = crate::system::config_dir();
    let send = |r: &Report| post(SITE, r);
    if on {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        report(&dir, now, send)
    } else {
        leave(&dir, send)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    const DAY: u64 = 24 * 60 * 60;

    fn scratch(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("termium-count-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn one_number_once_a_day() {
        let dir = scratch("daily");
        let sent = RefCell::new(vec![]);
        let send = |r: &Report| { sent.borrow_mut().push(serde_json::to_string(r).unwrap()); Ok(()) };
        let t = 1_800_000_000;
        report(&dir, t, send).unwrap();
        report(&dir, t + 60, send).unwrap(); // Termium opened again the same day
        report(&dir, t + DAY, send).unwrap();
        report(&dir, t - 5 * DAY, send).unwrap(); // the clock was set back
        let sent = sent.into_inner();
        assert_eq!(sent.len(), 3);
        assert!(sent.iter().all(|s| *s == sent[0]), "the same PC every time");
        // The number is all there is.
        let v: serde_json::Value = serde_json::from_str(&sent[0]).unwrap();
        assert_eq!(v.as_object().unwrap().keys().collect::<Vec<_>>(), ["id"]);
        assert_eq!(v["id"].as_str().unwrap().len(), 32);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn offline_tries_again_with_the_same_number() {
        let dir = scratch("offline");
        let t = 1_800_000_000;
        assert!(report(&dir, t, |_| Err("offline".into())).is_err());
        let first = load(&dir).unwrap().id;
        let sent = RefCell::new(String::new());
        report(&dir, t + 60, |r| { *sent.borrow_mut() = r.id.to_string(); Ok(()) }).unwrap();
        assert_eq!(*sent.borrow(), first);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_number_that_cannot_be_kept_is_not_sent() {
        // The settings folder can't be written: a file is in its place.
        let dir = scratch("readonly");
        std::fs::write(&dir, "x").unwrap();
        let sent = RefCell::new(0);
        assert!(report(&dir, 1_800_000_000, |_| { *sent.borrow_mut() += 1; Ok(()) }).is_err());
        assert_eq!(*sent.borrow(), 0);
        let _ = std::fs::remove_file(&dir);
    }

    #[test]
    fn turning_it_off_takes_the_pc_out() {
        let dir = scratch("leave");
        // Never counted: nothing to take back, so nothing is sent.
        leave(&dir, |_| panic!("sent something")).unwrap();
        report(&dir, 1_800_000_000, |_| Ok(())).unwrap();
        let id = load(&dir).unwrap().id;
        let sent = RefCell::new(String::new());
        leave(&dir, |r| { *sent.borrow_mut() = serde_json::to_string(r).unwrap(); Ok(()) }).unwrap();
        assert_eq!(*sent.borrow(), format!(r#"{{"id":"{id}","leave":true}}"#));
        assert!(load(&dir).is_none(), "the number is gone from this PC");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Against the website's own code: scripts/test-user-count.mjs runs this with TERMIUM_COUNT_URL.
    #[test]
    #[ignore]
    fn reports_to_the_website() {
        let url = std::env::var("TERMIUM_COUNT_URL").expect("TERMIUM_COUNT_URL");
        let dir = scratch("website");
        let now = 1_800_000_000;
        report(&dir, now, |r| post(&url, r)).unwrap();
        report(&dir, now + DAY, |r| post(&url, r)).unwrap();
        if std::env::var_os("TERMIUM_COUNT_LEAVE").is_some() {
            leave(&dir, |r| post(&url, r)).unwrap();
        }
        assert!(post(&url, &Report { id: "not-an-id", leave: false }).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
