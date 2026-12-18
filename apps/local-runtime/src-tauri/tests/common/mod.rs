//! D5: a test directory removed when the test ends (pass or panic), so repeated runs leave nothing behind in %TEMP%.
//! It derefs to PathBuf, so `d.join(..)`, `&d` and `d.clone()` keep working; declared first in a test, it is dropped last,
//! after the stores that use it are closed.
#![allow(dead_code)]
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

pub struct TempDir(PathBuf);
impl TempDir {
    pub fn new(path: PathBuf, create: bool) -> Self {
        sweep_earlier_runs(&path);
        let _ = std::fs::remove_dir_all(&path);
        if create { std::fs::create_dir_all(&path).unwrap(); }
        TempDir(path)
    }
}
impl std::ops::Deref for TempDir { type Target = PathBuf; fn deref(&self) -> &PathBuf { &self.0 } }
impl AsRef<Path> for TempDir { fn as_ref(&self) -> &Path { &self.0 } }
impl AsRef<std::ffi::OsStr> for TempDir { fn as_ref(&self) -> &std::ffi::OsStr { self.0.as_os_str() } } // passed to crash-test child processes
impl Drop for TempDir { fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.0); } }

/// A drop can fail on Windows while a store file is still open (helpers that return only the Store drop the guard early).
/// The next run removes those: same test name, another process id, untouched for 10 minutes (so never a run in progress).
/// shortcut: leftovers of the very last run stay until the next run; return the guard from those helpers to remove that.
fn sweep_earlier_runs(path: &Path) {
    let (Some(parent), Some(name)) = (path.parent(), path.file_name().and_then(|n| n.to_str())) else { return };
    let Some((prefix, _pid)) = name.rsplit_once('-') else { return };
    let Ok(entries) = std::fs::read_dir(parent) else { return };
    let old = |p: &Path| p.metadata().and_then(|m| m.modified()).ok().and_then(|t| SystemTime::now().duration_since(t).ok()).is_some_and(|age| age > Duration::from_secs(600));
    for e in entries.flatten() {
        let n = e.file_name();
        let Some(n) = n.to_str() else { continue };
        let same_test = n.strip_prefix(prefix).and_then(|rest| rest.strip_prefix('-')).is_some_and(|pid| !pid.is_empty() && pid.bytes().all(|b| b.is_ascii_digit()));
        if same_test && n != name && old(&e.path()) { let _ = std::fs::remove_dir_all(e.path()); }
    }
}
