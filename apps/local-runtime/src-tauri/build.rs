fn main() {
    // Only these scoped commands exist; there is no SQL, shell, filesystem or secret command.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
        "identity_status",
        "identity_provision",
        "edge_probe",
        "identity_login",
        "identity_logout",
        "identity_authorize",
        "identity_renew",
        "local_catalog_search",
        "local_sim_create",
        "local_history",
        "pos_cart",
        "pos_till",
        "pos_doc",
        "pos_print",
        "local_pending",
        "sync_run",
        "sync_status",
        "storage_backup",
        "storage_restore",
        "storage_verify",
        "identity_recover_export",
        "commerce_recovery",
        "commerce_status",
        "edge_sale_commit",
        "edge_read",
        "edge_refund",
    ])))
    .expect("Tauri build configuration failed");
}
