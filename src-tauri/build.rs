use std::{collections::BTreeMap, env, fmt::Write, fs, path::Path};

fn main() {
    let icons = agent_icons();
    let mut rc = String::new();
    let mut table = String::from("pub const AGENT_ICONS: &[(&str, u16)] = &[\n");
    for (id, (name, path)) in &icons {
        writeln!(rc, "{id} ICON \"{}\"", path.replace('\\', "/")).unwrap();
        writeln!(table, "    ({name:?}, {id}),").unwrap();
    }
    table.push_str("];\n");
    fs::write(Path::new(&env::var("OUT_DIR").unwrap()).join("agent_icons.rs"), table).unwrap();
    let windows = tauri_build::WindowsAttributes::new().append_rc_content(rc);
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows)).expect("tauri build script failed");
}

/// The agent logos for File Explorer's menu (made by scripts/agent-icons.mjs), by resource id.
///
/// An id comes from the agent's name, so it stays the same when others are added: Windows caches
/// icons by file and id. All are above 32512, Termium's own icon, because Windows takes the
/// lowest one as the program's icon.
fn agent_icons() -> BTreeMap<u16, (String, String)> {
    let dir = Path::new(&env::var("CARGO_MANIFEST_DIR").unwrap()).join("icons").join("agents");
    println!("cargo:rerun-if-changed={}", dir.display());
    let mut out = BTreeMap::new();
    for f in fs::read_dir(&dir).expect("icons/agents is missing: run node scripts/agent-icons.mjs") {
        let path = f.unwrap().path();
        if path.extension().and_then(|e| e.to_str()) != Some("ico") {
            continue;
        }
        println!("cargo:rerun-if-changed={}", path.display());
        let name = path.file_stem().unwrap().to_str().unwrap().to_string();
        let hash = name.bytes().fold(0x811c_9dc5u32, |h, b| (h ^ u32::from(b)).wrapping_mul(0x0100_0193));
        let id = 33_000 + (hash % 32_000) as u16;
        if let Some((other, _)) = out.insert(id, (name.clone(), path.display().to_string())) {
            panic!("{name} and {other} get the same icon id");
        }
    }
    out
}
