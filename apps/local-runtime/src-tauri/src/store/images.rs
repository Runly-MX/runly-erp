//! AirFlow D2 photos: a bounded, SHA-256 verified cache of product thumbnails for the offline grid.
//! Only refs the current catalog names are fetched and kept; least recently shown photos go first over the cap.
use super::{db_err, Store};
use base64::Engine;
use rusqlite::params;
use serde_json::{json, Map, Value};

/// Total cache size and per-photo size. A 320px WebP is ~10-30 KiB, so the cap holds thousands of products.
pub const CACHE_CAP_BYTES: i64 = 48 * 1024 * 1024;
pub const MAX_IMAGE_BYTES: usize = 256 * 1024;
/// A refused or broken photo is retried after a day (a fixed cover reaches the register at the next sync after that).
const MISS_RETRY_MS: i64 = 24 * 3600 * 1000;

/// "<uuid>.<revision>", the only shape the instance issues; anything else is never requested.
pub fn valid_ref(r: &str) -> bool {
    let Some((id, rev)) = r.split_once('.') else { return false };
    id.len() == 36 && id.chars().all(|c| c.is_ascii_hexdigit() || c == '-') && !rev.is_empty() && rev.len() <= 9 && rev.chars().all(|c| c.is_ascii_digit())
}

/// RIFF....WEBP: the endpoint only ever sends WebP; anything else is not stored.
fn is_webp(b: &[u8]) -> bool { b.len() > 12 && &b[0..4] == b"RIFF" && &b[8..12] == b"WEBP" }

impl Store {
    /// Refs the live catalog names that are neither cached nor waiting out a recent failure.
    pub fn missing_image_refs(&self, company: &str, now: i64, limit: i64) -> Result<Vec<String>, String> {
        let mut st = self.conn.prepare_cached("SELECT DISTINCT c.image_ref FROM catalog_item c WHERE c.company_id=?1 AND c.active=1 AND c.image_ref IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM catalog_image i WHERE i.company_id=c.company_id AND i.ref=c.image_ref)
            AND NOT EXISTS (SELECT 1 FROM catalog_image_miss m WHERE m.company_id=c.company_id AND m.ref=c.image_ref AND m.retry_at > ?2)
            ORDER BY c.image_ref LIMIT ?3").map_err(db_err)?;
        let rows = st.query_map(params![company, now, limit], |r| r.get::<_, String>(0)).map_err(db_err)?;
        Ok(rows.filter_map(Result::ok).filter(|r| valid_ref(r)).collect())
    }

    /// Stores a fetched photo only if it is a WebP within the size limit whose SHA-256 matches the one it came with.
    pub fn image_put(&mut self, company: &str, image_ref: &str, bytes: &[u8], sha_claimed: &str, now: i64) -> Result<(), String> {
        let refuse = |s: &mut Store, why: &str| -> Result<(), String> { s.image_miss(company, image_ref, why, now)?; Err(why.to_string()) };
        if !valid_ref(image_ref) { return Err("IMAGE_REF_INVALID".into()); }
        if bytes.len() > MAX_IMAGE_BYTES { return refuse(self, "IMAGE_TOO_LARGE"); }
        if !is_webp(bytes) { return refuse(self, "IMAGE_NOT_WEBP"); }
        let sha = crate::update_sig::sha256_hex(bytes);
        if !sha.eq_ignore_ascii_case(sha_claimed) { return refuse(self, "IMAGE_HASH_MISMATCH"); }
        self.conn.execute("INSERT INTO catalog_image(company_id,ref,sha256,bytes,size,fetched_at,used_at) VALUES(?1,?2,?3,?4,?5,?6,?6)
            ON CONFLICT(company_id,ref) DO UPDATE SET sha256=excluded.sha256, bytes=excluded.bytes, size=excluded.size, fetched_at=excluded.fetched_at",
            params![company, image_ref, sha, bytes, bytes.len() as i64, now]).map_err(db_err)?;
        self.conn.execute("DELETE FROM catalog_image_miss WHERE company_id=?1 AND ref=?2", params![company, image_ref]).map_err(db_err)?;
        Ok(())
    }

    pub fn image_miss(&mut self, company: &str, image_ref: &str, reason: &str, now: i64) -> Result<(), String> {
        self.conn.execute("INSERT INTO catalog_image_miss(company_id,ref,retry_at,reason) VALUES(?1,?2,?3,?4) ON CONFLICT(company_id,ref) DO UPDATE SET retry_at=excluded.retry_at, reason=excluded.reason",
            params![company, image_ref, now + MISS_RETRY_MS, reason]).map_err(db_err).map(|_| ())
    }

    /// Drops photos the catalog no longer names, then the least recently shown ones while over the cap.
    pub fn image_prune(&mut self, company: &str, cap: i64) -> Result<Value, String> {
        let orphans = self.conn.execute("DELETE FROM catalog_image WHERE company_id=?1 AND ref NOT IN (SELECT image_ref FROM catalog_item WHERE company_id=?1 AND image_ref IS NOT NULL)", [company]).map_err(db_err)?;
        let total: i64 = self.conn.query_row("SELECT COALESCE(SUM(size),0) FROM catalog_image WHERE company_id=?1", [company], |r| r.get(0)).map_err(db_err)?;
        let mut over = total - cap;
        let mut victims: Vec<i64> = vec![];
        if over > 0 {
            let mut st = self.conn.prepare("SELECT rowid, size FROM catalog_image WHERE company_id=?1 ORDER BY used_at, ref").map_err(db_err)?;
            let mut rows = st.query([company]).map_err(db_err)?;
            while over > 0 { let Some(r) = rows.next().map_err(db_err)? else { break }; victims.push(r.get(0).map_err(db_err)?); over -= r.get::<_, i64>(1).map_err(db_err)?; }
        }
        for id in &victims { self.conn.execute("DELETE FROM catalog_image WHERE rowid=?1", [id]).map_err(db_err)?; }
        let bytes: i64 = self.conn.query_row("SELECT COALESCE(SUM(size),0) FROM catalog_image WHERE company_id=?1", [company], |r| r.get(0)).map_err(db_err)?;
        Ok(json!({ "orphans": orphans, "evicted": victims.len(), "bytes": bytes }))
    }

    /// The cached photos among `refs` as data: URLs (the CSP allows img-src data:), re-verified on read; marks them used.
    pub fn images_get(&mut self, company: &str, refs: &[String], now: i64) -> Result<Value, String> {
        let mut out = Map::new();
        for r in refs.iter().filter(|r| valid_ref(r)).take(200) {
            let row: Option<(String, Vec<u8>)> = self.conn.query_row("SELECT sha256, bytes FROM catalog_image WHERE company_id=?1 AND ref=?2", params![company, r], |x| Ok((x.get(0)?, x.get(1)?))).ok();
            let Some((sha, bytes)) = row else { continue };
            if crate::update_sig::sha256_hex(&bytes) != sha {
                // A damaged cache entry is dropped and fetched again: never shown.
                self.conn.execute("DELETE FROM catalog_image WHERE company_id=?1 AND ref=?2", params![company, r]).map_err(db_err)?;
                continue;
            }
            self.conn.execute("UPDATE catalog_image SET used_at=?3 WHERE company_id=?1 AND ref=?2", params![company, r, now]).map_err(db_err)?;
            out.insert(r.clone(), json!(format!("data:image/webp;base64,{}", base64::engine::general_purpose::STANDARD.encode(&bytes))));
        }
        Ok(Value::Object(out))
    }
}
