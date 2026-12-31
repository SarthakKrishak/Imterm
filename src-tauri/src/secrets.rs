//! API keys live in Windows Credential Manager (DPAPI-protected, per user), never in
//! settings files and never sent to the UI. The UI only learns whether a key exists
//! and its last four characters.

use windows_sys::Win32::Security::Credentials::{
    CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC,
};

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn target(name: &str) -> String {
    format!("Termium/{name}")
}

pub fn set(name: &str, secret: &str) -> Result<(), String> {
    let mut t = wide(&target(name));
    let mut user = wide("Termium");
    let mut blob = secret.as_bytes().to_vec();
    let cred = CREDENTIALW {
        Type: CRED_TYPE_GENERIC,
        TargetName: t.as_mut_ptr(),
        CredentialBlobSize: blob.len() as u32,
        CredentialBlob: blob.as_mut_ptr(),
        Persist: CRED_PERSIST_LOCAL_MACHINE,
        UserName: user.as_mut_ptr(),
        ..Default::default()
    };
    // SAFETY: all pointers reference live buffers for the duration of the call.
    let ok = unsafe { CredWriteW(&cred, 0) };
    blob.iter_mut().for_each(|b| *b = 0);
    if ok == 0 {
        return Err(format!("Couldn't save to Windows Credential Manager ({})", std::io::Error::last_os_error()));
    }
    Ok(())
}

pub fn get(name: &str) -> Option<String> {
    if let Some(v) = read(&target(name)) {
        return Some(v);
    }
    // Saved before the rename to Termium: move it to the new name.
    let old = format!("Imterm/{name}");
    let v = read(&old)?;
    if set(name, &v).is_ok() {
        let t = wide(&old);
        // SAFETY: plain call with a valid wide string.
        unsafe { CredDeleteW(t.as_ptr(), CRED_TYPE_GENERIC, 0) };
    }
    Some(v)
}

fn read(target: &str) -> Option<String> {
    let t = wide(target);
    let mut p: *mut CREDENTIALW = std::ptr::null_mut();
    // SAFETY: CredReadW allocates `p`; we copy the blob out and free it with CredFree.
    unsafe {
        if CredReadW(t.as_ptr(), CRED_TYPE_GENERIC, 0, &mut p) == 0 || p.is_null() {
            return None;
        }
        let c = &*p;
        // An empty credential has no blob at all.
        let bytes = if c.CredentialBlob.is_null() { vec![] } else { std::slice::from_raw_parts(c.CredentialBlob, c.CredentialBlobSize as usize).to_vec() };
        CredFree(p as *const _);
        String::from_utf8(bytes).ok()
    }
}

pub fn delete(name: &str) -> Result<(), String> {
    let t = wide(&target(name));
    // SAFETY: plain call with a valid wide string.
    unsafe { CredDeleteW(t.as_ptr(), CRED_TYPE_GENERIC, 0) };
    Ok(())
}

/// Non-secret description of a stored key: whether it exists and its last 4 chars.
pub fn hint(name: &str) -> Option<String> {
    get(name).map(|k| {
        let tail: String = k.chars().rev().take(4).collect::<Vec<_>>().into_iter().rev().collect();
        format!("…{tail}")
    })
}
