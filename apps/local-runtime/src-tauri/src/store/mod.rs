//! Local transactional store (F01-D). SQLite (bundled, WAL, synchronous=FULL) with versioned migrations.
//! Sensitive columns (operation payloads) are AES-256-GCM sealed with keys derived from a master secret that
//! lives in the vault; the SQLite file itself is NOT page-encrypted (see docs, section "Cifrado").
pub mod analytics;
pub mod backup;
pub mod cart;
pub mod commerce_sync;
pub mod catalog;
pub mod crypto;
pub mod devices;
pub mod docs;
pub mod folio;
pub mod journal;
pub mod migrations;
pub mod peripherals;
pub mod pricing;
pub mod projection;
pub mod refund;
pub mod scan;
pub mod edge_refund;
pub mod sale;
pub mod sim;
pub mod sync;
pub mod templates;
pub mod tender;
pub mod images;
pub mod customers;
pub mod till;
pub mod quote;

use rusqlite::{Connection, ErrorCode};
use std::path::{Path, PathBuf};

pub use crypto::Keys;
pub use migrations::{Migration, MIGRATIONS};

/// F03-B2: the device is linked to a Runly Edge. Under an Edge the Edge's PostgreSQL ledger is the only stock authority:
/// a register holds no stock quota, never treats a cached figure as authorization, and a sale is confirmed only by the
/// Edge's verified ack. Process-wide because one device is linked to exactly one authority.
pub static EDGE_MODE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// F03-D: a supervisor activated contingency (Edge unreachable). The register sells with the F02 autonomous engine
/// (its contingency quotas and contingency lease) until it returns to the Edge; Edge mode is suspended meanwhile.
pub static CONTINGENCY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
pub fn contingency() -> bool { CONTINGENCY.load(std::sync::atomic::Ordering::Relaxed) }
pub fn edge_mode() -> bool { EDGE_MODE.load(std::sync::atomic::Ordering::Relaxed) && !contingency() }

pub struct Store {
    pub conn: Connection,
    pub keys: Keys,
    pub path: PathBuf,
    /// Charge attempts begun by THIS process; a STARTED attempt not listed here was interrupted (crash, kill, power).
    pub attempts_this_run: Vec<String>,
}

/// Maps SQLite failures to stable codes; a full disk or a locked file never looks like a logic error.
pub fn db_err(e: rusqlite::Error) -> String {
    if let rusqlite::Error::SqliteFailure(f, msg) = &e {
        return match f.code {
            ErrorCode::DiskFull => "STORAGE_FULL".into(),
            ErrorCode::DatabaseBusy | ErrorCode::DatabaseLocked => "DB_BUSY".into(),
            ErrorCode::DatabaseCorrupt | ErrorCode::NotADatabase => "DB_CORRUPT".into(),
            ErrorCode::ConstraintViolation => format!("CONSTRAINT:{}", msg.clone().unwrap_or_default()),
            _ => format!("DB_ERROR:{:?}", f.code),
        };
    }
    format!("DB_ERROR:{e}")
}

impl Store {
    pub fn open(path: &Path, master: &[u8]) -> Result<Store, String> {
        Self::open_with(path, master, MIGRATIONS)
    }

    /// Opens (creating on first run), configures and migrates. Never discards or rebuilds an existing file.
    pub fn open_with(path: &Path, master: &[u8], migrations: &[Migration]) -> Result<Store, String> {
        let existed = path.exists();
        let conn = Connection::open(path).map_err(db_err)?;
        conn.busy_timeout(std::time::Duration::from_millis(3000)).map_err(db_err)?;
        // WAL gives crash-safe atomic commits and concurrent readers; FULL syncs the WAL on every commit, so a
        // committed local operation survives power loss.
        conn.query_row("PRAGMA journal_mode=WAL", [], |_| Ok(())).map_err(db_err)?;
        conn.execute_batch("PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF;").map_err(db_err)?;
        let mut store = Store { conn, keys: Keys::derive(master)?, path: path.to_path_buf(), attempts_this_run: vec![] };
        store.check_quick(existed)?;
        migrations::migrate(&mut store, migrations)?;
        // F02-D: a print job caught mid-send by a crash is UNKNOWN (never retried automatically).
        if store.schema_version()? >= 6 { store.print_recover()?; }
        if store.schema_version()? >= 14 { store.action_recover()?; }
        Ok(store)
    }

    fn check_quick(&self, existed: bool) -> Result<(), String> {
        if !existed {
            return Ok(());
        }
        let r: String = self.conn.query_row("PRAGMA quick_check(1)", [], |r| r.get(0)).map_err(db_err)?;
        if r == "ok" { Ok(()) } else { Err("DB_CORRUPT".into()) }
    }

    /// One process per database: exclusive locking keeps a second launch (or a stray tool) out. Taken with a
    /// write transaction because SQLite only acquires the lock on first access.
    pub fn lock_exclusive(&self) -> Result<(), String> {
        self.conn.query_row("PRAGMA locking_mode=EXCLUSIVE", [], |_| Ok(())).map_err(db_err)?;
        self.conn.execute_batch("BEGIN IMMEDIATE; COMMIT;").map_err(db_err)
    }

    pub fn schema_version(&self) -> Result<i64, String> {
        self.conn.query_row("SELECT COALESCE(MAX(version),0) FROM schema_migrations", [], |r| r.get(0)).map_err(db_err)
    }

    /// Test and lab hook: caps the database size so a full disk can be simulated without filling one.
    pub fn limit_pages(&self, pages: i64) -> Result<(), String> {
        self.conn.execute_batch(&format!("PRAGMA max_page_count={pages}")).map_err(db_err)
    }
}
