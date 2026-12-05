//! Consistent local backups. `VACUUM INTO` writes a transactionally consistent copy while the database stays
//! in use. The bundle holds the database file and a manifest; it never holds keys, the device identity or the
//! grant, so restoring cannot revive a revoked identity or an old serial: identity state is untouched.
//! Payloads inside stay sealed, so a copy is only readable on the device whose vault holds the master key.
use super::{db_err, Store};
use ring::digest;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

pub const BACKUP_FORMAT: i64 = 1;

fn sha256_file(p: &Path) -> Result<String, String> {
    Ok(crate::identity::b64e(digest::digest(&digest::SHA256, &std::fs::read(p).map_err(|e| e.to_string())?).as_ref()))
}

impl Store {
    /// Writes `<dir>/runly-backup-<now>.db` and `.json`; returns the manifest.
    pub fn backup_create(&self, dir: &Path, device_id: &str, company_id: &str, now: i64) -> Result<Value, String> {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        let file = dir.join(format!("runly-backup-{now}.db"));
        if file.exists() {
            return Err("BACKUP_EXISTS".into());
        }
        self.conn.execute("VACUUM INTO ?1", [file.to_string_lossy().as_ref()]).map_err(db_err)?;
        let integrity = self.verify_integrity()?;
        let manifest = json!({
            "format": BACKUP_FORMAT, "schemaVersion": self.schema_version()?, "deviceId": device_id, "companyId": company_id, "createdAt": now,
            "restoreEpoch": self.restore_epoch()?, "journalMaxSeq": self.max_seq()?, "journalTailMac": integrity["tailMac"], "sha256": sha256_file(&file)?,
        });
        std::fs::write(file.with_extension("json"), serde_json::to_vec_pretty(&manifest).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        Ok(manifest)
    }

    /// Replaces the live database with a backup. The replaced file is kept (`.replaced-<now>`), never deleted:
    /// operations created after the backup stay recoverable by hand. The restore epoch rises so every new
    /// journal row is distinguishable from the lineage that was rolled back, and the next sync flags a rollback.
    pub fn backup_restore(self, backup: &Path, device_id: &str, master: &[u8], now: i64) -> Result<Store, String> {
        let manifest: Value = serde_json::from_slice(&std::fs::read(backup.with_extension("json")).map_err(|_| "MANIFEST_MISSING")?).map_err(|_| "MANIFEST_INVALID")?;
        if manifest["format"] != json!(BACKUP_FORMAT) { return Err("BACKUP_FORMAT_UNSUPPORTED".into()); }
        if manifest["deviceId"].as_str() != Some(device_id) { return Err("BACKUP_OTHER_DEVICE".into()); }
        if manifest["sha256"].as_str() != Some(&sha256_file(backup)?) { return Err("BACKUP_CORRUPT".into()); }
        let live_epoch = self.restore_epoch()?;
        // The candidate must open with this device's keys (sealed payloads and chain verify) before it replaces anything.
        {
            let probe = std::env::temp_dir().join(format!("runly-restore-probe-{now}-{}.db", std::process::id()));
            std::fs::copy(backup, &probe).map_err(|e| e.to_string())?;
            let ok = Store::open(&probe, master).and_then(|s| s.verify_integrity());
            for ext in ["", "-wal", "-shm"] { let _ = std::fs::remove_file(format!("{}{ext}", probe.display())); }
            if !ok?["ok"].as_bool().unwrap_or(false) { return Err("BACKUP_UNREADABLE".into()); }
        }
        let path: PathBuf = self.path.clone();
        self.conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE)").map_err(db_err)?;
        drop(self);
        let kept = PathBuf::from(format!("{}.replaced-{now}", path.display()));
        std::fs::rename(&path, &kept).map_err(|e| e.to_string())?;
        for ext in ["-wal", "-shm"] { let _ = std::fs::remove_file(format!("{}{ext}", path.display())); }
        std::fs::copy(backup, &path).map_err(|e| e.to_string())?;
        let store = Store::open(&path, master)?;
        let epoch = live_epoch.max(manifest["restoreEpoch"].as_i64().unwrap_or(0)) + 1;
        store.set_meta("restore_epoch", &epoch.to_string())?;
        store.set_meta("reconcile", "RESTORED_BACKUP")?;
        Ok(store)
    }
}
