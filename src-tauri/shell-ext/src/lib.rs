//! "Open in Termium" in the Windows 11 right-click menu.
//!
//! Windows 11 shows only packaged `IExplorerCommand` handlers in its main context menu;
//! classic registry verbs land under "Show more options". This DLL is that handler. It's
//! registered through a sparse package (see `windows/explorer-menu/`), runs in a COM
//! surrogate process (never inside Explorer), and has no list of its own: it shows exactly
//! the entries Termium writes for the classic menu under
//! `HKCU\Software\Classes\Directory\shell\Termium`, so the Settings switch controls both.

#![allow(non_snake_case)]

use std::ffi::c_void;
use std::sync::Mutex;
use windows::Win32::Foundation::{CLASS_E_CLASSNOTAVAILABLE, CLASS_E_NOAGGREGATION, E_FAIL, E_NOTIMPL, E_POINTER, S_FALSE, S_OK};
use windows::Win32::System::Com::{CoTaskMemFree, IBindCtx, IClassFactory, IClassFactory_Impl};
use windows::Win32::UI::Shell::{
    IEnumExplorerCommand, IEnumExplorerCommand_Impl, IExplorerCommand, IExplorerCommand_Impl, IShellItemArray, SHStrDupW, ECF_DEFAULT,
    ECF_HASSUBCOMMANDS, ECS_ENABLED, ECS_HIDDEN, SIGDN_FILESYSPATH,
};
use windows_core::{implement, IUnknown, Interface, Ref, BOOL, GUID, HRESULT, HSTRING, PWSTR};
use winreg::enums::HKEY_CURRENT_USER;
use winreg::RegKey;

/// Must match the Clsid in `windows/explorer-menu/AppxManifest.xml`.
pub const CLSID_OPEN_IN_TERMIUM: GUID = GUID::from_u128(0xb0def46b_e189_4a1f_a3c4_8b1d078e2fab);

const MENU_KEY: &str = r"Software\Classes\Directory\shell\Termium";

/// One entry of Termium's menu: label and the exact command the classic menu runs.
#[derive(Clone, Debug, PartialEq)]
pub struct MenuEntry {
    pub label: String,
    pub command: String,
    /// `path,index`, unquoted.
    pub icon: Option<String>,
}

/// The entries Termium wrote, in its order (agents first, then "Terminal").
pub fn read_entries() -> Vec<MenuEntry> {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let Ok(shell) = hkcu.open_subkey(format!(r"{MENU_KEY}\shell")) else { return vec![] };
    let mut keys: Vec<String> = shell.enum_keys().flatten().collect();
    keys.sort();
    keys.iter()
        .filter_map(|k| {
            let item = shell.open_subkey(k).ok()?;
            let label: String = item.get_value("MUIVerb").ok()?;
            let command: String = item.open_subkey("command").ok()?.get_value("").ok()?;
            let icon = item.get_value::<String, _>("Icon").ok().map(|v| v.replace('"', ""));
            Some(MenuEntry { label, command, icon })
        })
        .collect()
}

/// Termium's icon as `path,index` (the registry stores it quoted).
fn read_icon() -> Option<String> {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let v: String = hkcu.open_subkey(MENU_KEY).ok()?.get_value("Icon").ok()?;
    Some(v.replace('"', ""))
}

/// Split `"C:\…\termium.exe" --open "%V\." --agent x` into the program and the rest, with
/// `%V` replaced by the folder.
pub fn build_command(command: &str, folder: &str) -> Option<(String, String)> {
    if folder.contains('"') {
        return None;
    }
    let rest = command.trim().strip_prefix('"')?;
    let end = rest.find('"')?;
    let exe = rest[..end].to_string();
    let args = rest[end + 1..].trim().replace("%V", folder);
    Some((exe, args))
}

fn dup(s: &str) -> windows_core::Result<PWSTR> {
    // SAFETY: SHStrDupW copies into CoTaskMem the caller frees.
    unsafe { SHStrDupW(&HSTRING::from(s)) }
}

/// The folder the menu was opened on (a selected folder, or the folder whose background
/// was right-clicked).
fn folder_of(items: Ref<IShellItemArray>) -> Option<String> {
    let arr = items.ok().ok()?;
    // SAFETY: COM calls on a live array; the returned string is freed with CoTaskMemFree.
    unsafe {
        let item = arr.GetItemAt(0).ok()?;
        let p = item.GetDisplayName(SIGDN_FILESYSPATH).ok()?;
        let s = p.to_string().ok();
        CoTaskMemFree(Some(p.0 as *const c_void));
        s
    }
}

// ── "Open in Termium ▸" ──────────────────────────────────────────────────────

#[implement(IExplorerCommand)]
struct RootCommand;

impl IExplorerCommand_Impl for RootCommand_Impl {
    fn GetTitle(&self, _: Ref<IShellItemArray>) -> windows_core::Result<PWSTR> {
        dup("Open in Termium")
    }
    fn GetIcon(&self, _: Ref<IShellItemArray>) -> windows_core::Result<PWSTR> {
        read_icon().map(|i| dup(&i)).unwrap_or_else(|| Err(E_NOTIMPL.into()))
    }
    fn GetToolTip(&self, _: Ref<IShellItemArray>) -> windows_core::Result<PWSTR> {
        Err(E_NOTIMPL.into())
    }
    fn GetCanonicalName(&self) -> windows_core::Result<GUID> {
        Ok(CLSID_OPEN_IN_TERMIUM)
    }
    fn GetState(&self, _: Ref<IShellItemArray>, _: BOOL) -> windows_core::Result<u32> {
        // Hidden when the menu is turned off in Termium's settings (no entries written).
        Ok(if read_entries().is_empty() { ECS_HIDDEN.0 as u32 } else { ECS_ENABLED.0 as u32 })
    }
    fn Invoke(&self, _: Ref<IShellItemArray>, _: Ref<IBindCtx>) -> windows_core::Result<()> {
        Err(E_NOTIMPL.into())
    }
    fn GetFlags(&self) -> windows_core::Result<u32> {
        Ok(ECF_HASSUBCOMMANDS.0 as u32)
    }
    fn EnumSubCommands(&self) -> windows_core::Result<IEnumExplorerCommand> {
        let cmds: Vec<IExplorerCommand> = read_entries().into_iter().map(|e| SubCommand { entry: e }.into()).collect();
        Ok(CommandEnum { cmds, pos: Mutex::new(0) }.into())
    }
}

// ── One agent (or "Terminal") ──────────────────────────────────────────────

#[implement(IExplorerCommand)]
struct SubCommand {
    entry: MenuEntry,
}

impl IExplorerCommand_Impl for SubCommand_Impl {
    fn GetTitle(&self, _: Ref<IShellItemArray>) -> windows_core::Result<PWSTR> {
        dup(&self.entry.label)
    }
    fn GetIcon(&self, _: Ref<IShellItemArray>) -> windows_core::Result<PWSTR> {
        self.entry.icon.as_deref().map(dup).unwrap_or_else(|| Err(E_NOTIMPL.into()))
    }
    fn GetToolTip(&self, _: Ref<IShellItemArray>) -> windows_core::Result<PWSTR> {
        Err(E_NOTIMPL.into())
    }
    fn GetCanonicalName(&self) -> windows_core::Result<GUID> {
        Err(E_NOTIMPL.into())
    }
    fn GetState(&self, _: Ref<IShellItemArray>, _: BOOL) -> windows_core::Result<u32> {
        Ok(ECS_ENABLED.0 as u32)
    }
    fn Invoke(&self, items: Ref<IShellItemArray>, _: Ref<IBindCtx>) -> windows_core::Result<()> {
        let folder = folder_of(items).ok_or(windows_core::Error::from(E_FAIL))?;
        let (exe, args) = build_command(&self.entry.command, &folder).ok_or(windows_core::Error::from(E_FAIL))?;
        let mut cmd = std::process::Command::new(exe);
        std::os::windows::process::CommandExt::raw_arg(&mut cmd, args);
        cmd.spawn().map(|_| ()).map_err(|_| E_FAIL.into())
    }
    fn GetFlags(&self) -> windows_core::Result<u32> {
        Ok(ECF_DEFAULT.0 as u32)
    }
    fn EnumSubCommands(&self) -> windows_core::Result<IEnumExplorerCommand> {
        Err(E_NOTIMPL.into())
    }
}

// ── Enumerator ─────────────────────────────────────────────────────────────

#[implement(IEnumExplorerCommand)]
struct CommandEnum {
    cmds: Vec<IExplorerCommand>,
    pos: Mutex<usize>,
}

impl IEnumExplorerCommand_Impl for CommandEnum_Impl {
    fn Next(&self, celt: u32, out: *mut Option<IExplorerCommand>, fetched: *mut u32) -> HRESULT {
        if out.is_null() {
            return E_POINTER;
        }
        let mut pos = self.pos.lock().unwrap_or_else(|e| e.into_inner());
        let mut n = 0u32;
        while n < celt && *pos < self.cmds.len() {
            // SAFETY: the caller provides room for `celt` entries.
            unsafe { out.add(n as usize).write(Some(self.cmds[*pos].clone())) };
            *pos += 1;
            n += 1;
        }
        if !fetched.is_null() {
            // SAFETY: checked non-null.
            unsafe { *fetched = n };
        }
        if n == celt { S_OK } else { S_FALSE }
    }
    fn Skip(&self, celt: u32) -> windows_core::Result<()> {
        let mut pos = self.pos.lock().unwrap_or_else(|e| e.into_inner());
        *pos = (*pos + celt as usize).min(self.cmds.len());
        Ok(())
    }
    fn Reset(&self) -> windows_core::Result<()> {
        *self.pos.lock().unwrap_or_else(|e| e.into_inner()) = 0;
        Ok(())
    }
    fn Clone(&self) -> windows_core::Result<IEnumExplorerCommand> {
        let pos = *self.pos.lock().unwrap_or_else(|e| e.into_inner());
        Ok(CommandEnum { cmds: self.cmds.clone(), pos: Mutex::new(pos) }.into())
    }
}

// ── COM plumbing ───────────────────────────────────────────────────────────

#[implement(IClassFactory)]
struct Factory;

impl IClassFactory_Impl for Factory_Impl {
    fn CreateInstance(&self, outer: Ref<IUnknown>, riid: *const GUID, ppv: *mut *mut c_void) -> windows_core::Result<()> {
        if ppv.is_null() {
            return Err(E_POINTER.into());
        }
        // SAFETY: checked non-null.
        unsafe { *ppv = std::ptr::null_mut() };
        if outer.is_some() {
            return Err(CLASS_E_NOAGGREGATION.into());
        }
        let cmd: IExplorerCommand = RootCommand.into();
        // SAFETY: standard QueryInterface into the caller's out-pointer.
        unsafe { cmd.query(riid, ppv).ok() }
    }
    fn LockServer(&self, _: BOOL) -> windows_core::Result<()> {
        Ok(())
    }
}

/// # Safety
/// Called by COM with valid pointers.
#[no_mangle]
pub unsafe extern "system" fn DllGetClassObject(clsid: *const GUID, riid: *const GUID, ppv: *mut *mut c_void) -> HRESULT {
    if clsid.is_null() || riid.is_null() || ppv.is_null() {
        return E_POINTER;
    }
    *ppv = std::ptr::null_mut();
    if *clsid != CLSID_OPEN_IN_TERMIUM {
        return CLASS_E_CLASSNOTAVAILABLE;
    }
    let factory: IClassFactory = Factory.into();
    factory.query(riid, ppv)
}

/// The COM surrogate keeps the DLL loaded for its lifetime; there's nothing to clean up.
#[no_mangle]
pub extern "system" fn DllCanUnloadNow() -> HRESULT {
    S_FALSE
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn command_substitution() {
        let c = r#""C:\Apps\Termium\termium.exe" --open "%V\." --agent claude"#;
        let (exe, args) = build_command(c, r"E:\code\web").unwrap();
        assert_eq!(exe, r"C:\Apps\Termium\termium.exe");
        assert_eq!(args, r#"--open "E:\code\web\." --agent claude"#);
        assert!(build_command(c, r#"E:\bad"name"#).is_none());
        assert!(build_command("termium.exe --open x", "E:\\x").is_none());
    }

    #[test]
    fn factory_creates_the_menu() {
        // SAFETY: plain COM activation through our own exports.
        unsafe {
            let mut f: *mut c_void = std::ptr::null_mut();
            assert_eq!(DllGetClassObject(&CLSID_OPEN_IN_TERMIUM, &IClassFactory::IID, &mut f), S_OK);
            let factory = IClassFactory::from_raw(f);
            let cmd: IExplorerCommand = factory.CreateInstance(None).unwrap();
            assert_eq!(cmd.GetFlags().unwrap(), ECF_HASSUBCOMMANDS.0 as u32);
            let title = cmd.GetTitle(None).unwrap();
            assert_eq!(title.to_string().unwrap(), "Open in Termium");
            CoTaskMemFree(Some(title.0 as *const c_void));
            // The submenu lists whatever Termium wrote to the registry, in order.
            let n = read_entries().len();
            let e = cmd.EnumSubCommands().unwrap();
            let mut got = 0;
            loop {
                let mut one = [None];
                let mut fetched = 0;
                if e.Next(&mut one, Some(&mut fetched)) != S_OK || fetched == 0 {
                    break;
                }
                got += 1;
            }
            assert_eq!(got, n);
            let mut bad: *mut c_void = std::ptr::null_mut();
            assert_eq!(DllGetClassObject(&GUID::zeroed(), &IClassFactory::IID, &mut bad), CLASS_E_CLASSNOTAVAILABLE);
        }
    }
}
