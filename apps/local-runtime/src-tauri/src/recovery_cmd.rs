//! Recovery commands (supervisor only): local backups, restore by name, integrity check and the export of pending
//! operations when the grant expired.
use crate::commands::{guard, lock, now, Rt};
use serde_json::{json, Value};
use tauri::WebviewWindow;

/// Supervisor-only storage maintenance. Restore takes a backup NAME from the backups folder, never a path.
#[tauri::command]
pub fn storage_backup(window: WebviewWindow, rt: Rt) -> Result<Value, String> {
    guard(&window)?;
    let mut r = lock(&rt)?;
    let t = now();
    let (allow, reason) = r.authorize("device.recover", "recover", t)?;
    if !allow { return Ok(json!({ "ok": false, "reason": reason })); }
    let (device_id, company_id, _) = r.sync_context()?;
    let dir = r.backup_dir();
    let manifest = r.store_mut()?.backup_create(&dir, &device_id, &company_id, t)?;
    r.audit(t, "backup-created", r.session.as_ref().map(|s| s.user_id.clone()).as_deref())?;
    Ok(json!({ "ok": true, "manifest": manifest }))
}

#[tauri::command]
pub fn storage_restore(window: WebviewWindow, rt: Rt, name: String) -> Result<Value, String> {
    guard(&window)?;
    let mut r = lock(&rt)?;
    let t = now();
    let (allow, reason) = r.authorize("device.recover", "recover", t)?;
    if !allow { return Ok(json!({ "ok": false, "reason": reason })); }
    r.restore_backup(&name, t)
}

#[tauri::command]
pub fn storage_verify(window: WebviewWindow, rt: Rt) -> Result<Value, String> {
    guard(&window)?;
    lock(&rt)?.store_mut()?.verify_integrity()
}

/// Supervised recovery: pending operations can be exported (never deleted) even when the grant expired.
#[tauri::command]
pub fn identity_recover_export(window: WebviewWindow, rt: Rt) -> Result<Value, String> {
    guard(&window)?;
    let r = lock(&rt)?;
    let t = now();
    let (allow, reason) = r.authorize("device.recover", "recover", t)?;
    if !allow {
        return Ok(json!({ "ok": false, "reason": reason }));
    }
    let user = r.session.as_ref().map(|s| s.user_id.clone());
    r.audit(t, "recover-export", user.as_deref())?;
    let company = r.identity()?.company_id.ok_or("NOT_PROVISIONED")?;
    let items = match r.store.as_ref() { Some(st) => st.pending_export(&company)?, None => vec![] };
    // Unpaid carts travel apart from confirmed operations: they are drafts and never become sales by being recovered.
    let drafts = match r.store.as_ref() { Some(st) => st.draft_export(&company)?, None => vec![] };
    Ok(json!({ "ok": true, "reason": reason, "items": items, "unpaidDrafts": drafts }))
}
