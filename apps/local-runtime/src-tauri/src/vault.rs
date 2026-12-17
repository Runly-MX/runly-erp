//! Protected storage. Windows: DPAPI bound to the signed-in Windows user, with the file's purpose as extra
//! entropy (a sealed file cannot be swapped for another one). Other platforms: not implemented yet, so the
//! runtime refuses to store anything (fail closed) instead of writing plain files.

pub const BACKEND: &str = if cfg!(windows) { "windows-dpapi-user" } else if cfg!(target_os = "android") { "android-keystore-aes-gcm" } else { "unavailable" };

#[cfg(windows)]
mod imp {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB};

    fn blob(data: &[u8]) -> CRYPT_INTEGER_BLOB {
        CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 }
    }
    fn take(out: CRYPT_INTEGER_BLOB) -> Vec<u8> {
        unsafe {
            let v = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
            LocalFree(out.pbData as *mut core::ffi::c_void);
            v
        }
    }
    pub fn seal(purpose: &str, data: &[u8]) -> Result<Vec<u8>, String> {
        let (input, entropy) = (blob(data), blob(purpose.as_bytes()));
        let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
        let ok = unsafe { CryptProtectData(&input, std::ptr::null(), &entropy, std::ptr::null(), std::ptr::null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out) };
        if ok == 0 { Err("PROTECT_FAILED".into()) } else { Ok(take(out)) }
    }
    pub fn open(purpose: &str, data: &[u8]) -> Result<Vec<u8>, String> {
        let (input, entropy) = (blob(data), blob(purpose.as_bytes()));
        let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
        let ok = unsafe { CryptUnprotectData(&input, std::ptr::null_mut(), &entropy, std::ptr::null(), std::ptr::null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out) };
        if ok == 0 { Err("UNPROTECT_FAILED".into()) } else { Ok(take(out)) }
    }
}

#[cfg(target_os = "android")]
mod imp { pub use crate::vault_android::{open, seal}; }

#[cfg(not(any(windows, target_os = "android")))]
mod imp {
    pub fn seal(_: &str, _: &[u8]) -> Result<Vec<u8>, String> {
        Err("PROTECTED_STORAGE_UNAVAILABLE".into())
    }
    pub fn open(_: &str, _: &[u8]) -> Result<Vec<u8>, String> {
        Err("PROTECTED_STORAGE_UNAVAILABLE".into())
    }
}

pub use imp::{open, seal};
