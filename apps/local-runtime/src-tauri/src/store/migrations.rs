//! Versioned local schema. Applied migrations are immutable (checksum recorded and re-verified on every open),
//! each runs in one transaction, and an existing database is snapshotted first (VACUUM INTO) so a failed or
//! interrupted upgrade leaves the previous version in place. There is no automatic downgrade: a database newer
//! than this binary is refused (SCHEMA_TOO_NEW) instead of being rebuilt.
use super::{db_err, Store};
use ring::digest;

#[derive(Clone, Copy)]
pub struct Migration {
    pub version: i64,
    pub name: &'static str,
    pub sql: &'static str,
}

pub const MIGRATIONS: &[Migration] = &[Migration { version: 1, name: "foundation", sql: include_str!("sql/001_foundation.sql") },
    Migration { version: 2, name: "projection", sql: include_str!("sql/002_projection.sql") },
    Migration { version: 3, name: "commercial", sql: include_str!("sql/003_commercial.sql") },
    Migration { version: 4, name: "cart", sql: include_str!("sql/004_cart.sql") },
    Migration { version: 5, name: "till", sql: include_str!("sql/005_till.sql") },
    Migration { version: 6, name: "documents", sql: include_str!("sql/006_documents.sql") },
    Migration { version: 7, name: "commerce_sync", sql: include_str!("sql/007_commerce_sync.sql") },
    Migration { version: 8, name: "refunds", sql: include_str!("sql/008_refunds.sql") },
    Migration { version: 9, name: "edge_sale", sql: include_str!("sql/009_edge_sale.sql") },
    Migration { version: 10, name: "edge_refunds", sql: include_str!("sql/010_edge_refunds.sql") },
    Migration { version: 11, name: "contingency", sql: include_str!("sql/011_contingency.sql") },
    Migration { version: 12, name: "restore_evidence", sql: include_str!("sql/012_restore_evidence.sql") },
    Migration { version: 13, name: "device_hub", sql: include_str!("sql/013_device_hub.sql") },
    Migration { version: 14, name: "device_registry", sql: include_str!("sql/014_device_registry.sql") },
    Migration { version: 15, name: "scan_profiles", sql: include_str!("sql/015_scan_profiles.sql") },
    Migration { version: 16, name: "peripherals", sql: include_str!("sql/016_peripherals.sql") },
    Migration { version: 17, name: "receipt_templates", sql: include_str!("sql/017_receipt_templates.sql") },
    Migration { version: 18, name: "exact_quantities", sql: include_str!("sql/018_exact_quantities.sql") },
    Migration { version: 19, name: "print_policy", sql: include_str!("sql/019_print_policy.sql") },
    Migration { version: 20, name: "price_rules", sql: include_str!("sql/020_price_rules.sql") },
    Migration { version: 21, name: "charge_tender", sql: include_str!("sql/021_charge_tender.sql") },
    Migration { version: 22, name: "catalog_images", sql: include_str!("sql/022_catalog_images.sql") },
    Migration { version: 23, name: "pos_customers", sql: include_str!("sql/023_pos_customers.sql") },
    Migration { version: 24, name: "online_tenders", sql: include_str!("sql/024_online_tenders.sql") },
    Migration { version: 25, name: "online_hold_intent", sql: include_str!("sql/025_online_hold_intent.sql") },
    Migration { version: 26, name: "optional_sku", sql: include_str!("sql/026_optional_sku.sql") },
];

fn sql_hash(sql: &str) -> String {
    crate::identity::b64e(digest::digest(&digest::SHA256, sql.as_bytes()).as_ref())
}
fn checksum(sql: &str) -> String { sql_hash(&sql.replace("\r\n", "\n")) }
fn legacy_crlf_checksum(sql: &str) -> String {
    sql_hash(&sql.replace("\r\n", "\n").replace("\n", "\r\n"))
}

pub fn migrate(store: &mut Store, migrations: &[Migration]) -> Result<(), String> {
    store.conn.execute_batch("CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, name TEXT NOT NULL, checksum TEXT NOT NULL, applied_at INTEGER NOT NULL) WITHOUT ROWID").map_err(db_err)?;
    let applied: Vec<(i64, String)> = store.conn.prepare("SELECT version, checksum FROM schema_migrations ORDER BY version").map_err(db_err)?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?))).map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)?;
    let known_max = migrations.iter().map(|m| m.version).max().unwrap_or(0);
    for (v, sum) in &applied {
        match migrations.iter().find(|m| m.version == *v) {
            None if *v > known_max => return Err("SCHEMA_TOO_NEW".into()),
            None => return Err("MIGRATION_UNKNOWN".into()),
            Some(m) if &checksum(m.sql) != sum && &legacy_crlf_checksum(m.sql) != sum => return Err("MIGRATION_TAMPERED".into()),
            _ => {}
        }
    }
    let current = applied.last().map_or(0, |a| a.0);
    let pending: Vec<&Migration> = migrations.iter().filter(|m| m.version > current).collect();
    if pending.is_empty() {
        return Ok(());
    }
    if current > 0 {
        // Pre-upgrade snapshot: the documented rollback is restoring it (there is no reverse migration).
        let snap = store.path.with_extension(format!("pre-v{current}"));
        let _ = std::fs::remove_file(&snap);
        store.conn.execute("VACUUM INTO ?1", [snap.to_string_lossy().as_ref()]).map_err(db_err)?;
    }
    // SQLite's table-rebuild procedure (needed to widen a CHECK) requires foreign keys off outside the transaction;
    // integrity is re-proven with foreign_key_check before each commit, and keys are back on afterwards.
    store.conn.execute_batch("PRAGMA foreign_keys=OFF").map_err(db_err)?;
    let run = (|| {
        for m in pending {
            let tx = store.conn.transaction().map_err(db_err)?;
            tx.execute_batch(m.sql).map_err(|e| format!("MIGRATION_FAILED:{}:{}", m.version, db_err(e)))?;
            let broken: i64 = tx.query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |r| r.get(0)).map_err(db_err)?;
            if broken > 0 { return Err(format!("MIGRATION_FAILED:{}:FOREIGN_KEY", m.version)); }
            tx.execute("INSERT INTO schema_migrations(version,name,checksum,applied_at) VALUES(?1,?2,?3,strftime('%s','now')*1000)", rusqlite::params![m.version, m.name, checksum(m.sql)]).map_err(db_err)?;
            tx.commit().map_err(db_err)?;
        }
        Ok(())
    })();
    store.conn.execute_batch("PRAGMA foreign_keys=ON").map_err(db_err)?;
    run
}
