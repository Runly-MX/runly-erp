//! Real catalog projection (F01-E). Pages arrive by product; a product's sellable rows are replaced together, in
//! the same transaction as the cursor. A pass is only usable once the final manifest (product count + sha256 of
//! the sorted product ids) matches what this device holds: otherwise reads stay blocked and the next run restarts
//! from the beginning, dropping every product the server no longer lists.
use super::{db_err, Store};
use ring::digest;
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};

fn hex(b: &[u8]) -> String { b.iter().map(|x| format!("{x:02x}")).collect() }

impl Store {
    pub fn projection_state(&self, company: &str) -> Result<Option<(String, i64)>, String> {
        self.conn.query_row("SELECT state, gen FROM projection_state WHERE company_id=?1 AND resource='catalog'", [company], |r| Ok((r.get(0)?, r.get(1)?))).optional().map_err(db_err)
    }

    /// Reads of the commercial catalog are refused while a real projection exists and is not COMPLETE.
    pub fn projection_ready(&self, company: &str) -> Result<(), String> {
        match self.projection_state(company)? { Some((s, _)) if s != "COMPLETE" => Err("PROJECTION_INCOMPLETE".into()), _ => Ok(()) }
    }

    /// Starts a pass. A missing cursor means a full pass: new generation and blocked reads until it is verified.
    pub fn projection_begin(&mut self, company: &str, now: i64) -> Result<(i64, bool), String> {
        // A COMPLETE catalog stays in service while an update is staged and verified (atomic activation).
        if let Some((state, gen)) = self.projection_state(company)? {
            if state == "COMPLETE" && self.cursor(company, "catalog")?.is_some() {
                if self.stage(company)?.is_none() {
                    let full = self.meta(&format!("catalog_force_full:{company}"))?.is_some();
                    let cursor = if full { None } else { self.cursor(company, "catalog")? };
                    self.conn.execute("INSERT INTO catalog_stage(company_id,mode,cursor,started_at) VALUES(?1,?2,?3,?4)", params![company, if full { "FULL" } else { "INCREMENTAL" }, cursor, now]).map_err(db_err)?;
                }
                return Ok((gen, false));
            }
        }
        let restart = self.cursor(company, "catalog")?.is_none();
        let prev = self.projection_state(company)?;
        // A pass is "full" (drops what it did not confirm) until one has been verified, even when it resumes after a cut.
        let full = restart || prev.as_ref().map_or(true, |(s, _)| s != "COMPLETE");
        let gen = match (&prev, restart) { (Some((_, g)), true) => g + 1, (Some((_, g)), false) => *g, (None, _) => 1 };
        if restart || prev.is_none() {
            self.conn.execute("INSERT INTO projection_state(company_id,resource,state,gen,updated_at) VALUES(?1,'catalog','DOWNLOADING',?2,?3) ON CONFLICT(company_id,resource) DO UPDATE SET state='DOWNLOADING', gen=excluded.gen, updated_at=excluded.updated_at", params![company, gen, now]).map_err(db_err)?;
        }
        Ok((gen, full))
    }

    fn stage(&self, company: &str) -> Result<Option<(String, Option<String>)>, String> {
        self.conn.query_row("SELECT mode, cursor FROM catalog_stage WHERE company_id=?1", [company], |r| Ok((r.get(0)?, r.get(1)?))).optional().map_err(db_err)
    }
    /// Where the next page starts: the stage's own cursor while an update is being staged, else the active one.
    pub fn projection_cursor(&self, company: &str) -> Result<Option<String>, String> {
        match self.stage(company)? { Some((_, c)) => Ok(c), None => self.cursor(company, "catalog") }
    }
    /// Server-ordered or local-policy invalidation: the catalog stops being usable at once (reads fail closed).
    pub fn projection_invalidate(&mut self, company: &str, now: i64) -> Result<(), String> {
        let tx = self.conn.transaction().map_err(db_err)?;
        tx.execute("UPDATE projection_state SET state='INCOMPLETE', updated_at=?2 WHERE company_id=?1 AND resource='catalog'", params![company, now]).map_err(db_err)?;
        for t in ["catalog_stage_item", "catalog_stage_seen", "catalog_stage"] { tx.execute(&format!("DELETE FROM {t} WHERE company_id=?1"), [company]).map_err(db_err)?; }
        tx.execute("DELETE FROM sync_cursor WHERE company_id=?1 AND resource='catalog'", [company]).map_err(db_err)?;
        tx.commit().map_err(db_err)
    }

    pub fn apply_projection_page(&mut self, company: &str, items: &[Value], next_cursor: &str, gen: i64, now: i64) -> Result<Value, String> {
        if self.stage(company)?.is_some() { return self.apply_stage_page(company, items, next_cursor); }
        let tx = self.conn.transaction().map_err(db_err)?;
        let (mut products, mut rows) = (0i64, 0i64);
        {
            let mut del = tx.prepare_cached("DELETE FROM catalog_item WHERE company_id=?1 AND product_id=?2").map_err(db_err)?;
            let mut seen = tx.prepare_cached("INSERT INTO catalog_product_seen(company_id,product_id,gen) VALUES(?1,?2,?3) ON CONFLICT(company_id,product_id) DO UPDATE SET gen=excluded.gen").map_err(db_err)?;
            let mut ins = tx.prepare_cached("INSERT INTO catalog_item(company_id,id,sku,barcode,name,name_norm,price_minor,active,rev,product_id,variant_id,variant_label,category_id,category_name,price,currency,tax_rate,tax_included,price_version,track_stock,quantity_unit,quantity_min,quantity_step,image_ref) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,1,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23) ON CONFLICT(company_id,id) DO UPDATE SET sku=excluded.sku,barcode=excluded.barcode,name=excluded.name,name_norm=excluded.name_norm,price_minor=excluded.price_minor,active=excluded.active,product_id=excluded.product_id,variant_id=excluded.variant_id,variant_label=excluded.variant_label,category_id=excluded.category_id,category_name=excluded.category_name,price=excluded.price,currency=excluded.currency,tax_rate=excluded.tax_rate,tax_included=excluded.tax_included,price_version=excluded.price_version,track_stock=excluded.track_stock,quantity_unit=excluded.quantity_unit,quantity_min=excluded.quantity_min,quantity_step=excluded.quantity_step,image_ref=excluded.image_ref").map_err(db_err)?;
            for it in items {
                let pid = it["productId"].as_str().ok_or("BAD_ITEM")?;
                del.execute(params![company, pid]).map_err(db_err)?;
                seen.execute(params![company, pid, gen]).map_err(db_err)?;
                products += 1;
                for r in it["rows"].as_array().ok_or("BAD_ITEM")? {
                    let (id, name) = (r["id"].as_str().ok_or("BAD_ITEM")?, r["name"].as_str().ok_or("BAD_ITEM")?);
                    let label = r["variantLabel"].as_str();
                    let full_name = label.map(|l| format!("{name} {l}")).unwrap_or_else(|| name.to_string());
                    ins.execute(params![company, id, r["sku"].as_str().filter(|s| !s.trim().is_empty()), r["barcode"].as_str(), name, super::catalog::normalize(&full_name), r["priceMinor"].as_i64().ok_or("BAD_ITEM")?,
                        i64::from(r["active"].as_bool().unwrap_or(false)), pid, r["variantId"].as_str(), label, r["categoryId"].as_str(), r["categoryName"].as_str(),
                        r["price"].as_str(), r["currency"].as_str(), r["tax"]["rate"].as_str(), r["tax"]["included"].as_bool().map(i64::from), r["priceVersion"].as_i64(), r["trackStock"].as_bool().map(i64::from), r["quantityUnit"].as_str(), r["quantityMin"].as_str(), r["quantityStep"].as_str(), r["imageRef"].as_str().filter(|x| super::images::valid_ref(x))]).map_err(db_err)?;
                    rows += 1;
                }
            }
        }
        tx.execute("INSERT INTO sync_cursor(company_id,resource,cursor,updated_at) VALUES(?1,'catalog',?2,?3) ON CONFLICT(company_id,resource) DO UPDATE SET cursor=excluded.cursor, updated_at=excluded.updated_at", params![company, next_cursor, now]).map_err(db_err)?;
        tx.commit().map_err(db_err)?;
        Ok(json!({ "products": products, "rows": rows }))
    }

    fn apply_stage_page(&mut self, company: &str, items: &[Value], next_cursor: &str) -> Result<Value, String> {
        let tx = self.conn.transaction().map_err(db_err)?;
        let (mut products, mut rows) = (0i64, 0i64);
        {
            let mut del = tx.prepare_cached("DELETE FROM catalog_stage_item WHERE company_id=?1 AND product_id=?2").map_err(db_err)?;
            let mut seen = tx.prepare_cached("INSERT OR IGNORE INTO catalog_stage_seen(company_id,product_id) VALUES(?1,?2)").map_err(db_err)?;
            let mut ins = tx.prepare_cached("INSERT OR REPLACE INTO catalog_stage_item(company_id,id,sku,barcode,name,name_norm,price_minor,active,product_id,variant_id,variant_label,category_id,category_name,price,currency,tax_rate,tax_included,price_version,track_stock,quantity_unit,quantity_min,quantity_step,image_ref) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23)").map_err(db_err)?;
            for it in items {
                let pid = it["productId"].as_str().ok_or("BAD_ITEM")?;
                del.execute(params![company, pid]).map_err(db_err)?;
                seen.execute(params![company, pid]).map_err(db_err)?;
                products += 1;
                for r in it["rows"].as_array().ok_or("BAD_ITEM")? {
                    let (id, name) = (r["id"].as_str().ok_or("BAD_ITEM")?, r["name"].as_str().ok_or("BAD_ITEM")?);
                    let label = r["variantLabel"].as_str();
                    let full_name = label.map(|l| format!("{name} {l}")).unwrap_or_else(|| name.to_string());
                    ins.execute(params![company, id, r["sku"].as_str().filter(|s| !s.trim().is_empty()), r["barcode"].as_str(), name, super::catalog::normalize(&full_name), r["priceMinor"].as_i64().ok_or("BAD_ITEM")?,
                        i64::from(r["active"].as_bool().unwrap_or(false)), pid, r["variantId"].as_str(), label, r["categoryId"].as_str(), r["categoryName"].as_str(),
                        r["price"].as_str(), r["currency"].as_str(), r["tax"]["rate"].as_str(), r["tax"]["included"].as_bool().map(i64::from), r["priceVersion"].as_i64(), r["trackStock"].as_bool().map(i64::from), r["quantityUnit"].as_str(), r["quantityMin"].as_str(), r["quantityStep"].as_str(), r["imageRef"].as_str().filter(|x| super::images::valid_ref(x))]).map_err(db_err)?;
                    rows += 1;
                }
            }
        }
        tx.execute("UPDATE catalog_stage SET cursor=?2 WHERE company_id=?1", params![company, next_cursor]).map_err(db_err)?;
        tx.commit().map_err(db_err)?;
        Ok(json!({ "products": products, "rows": rows, "staged": true }))
    }

    /// Merges the stage into the active catalog inside ONE transaction and verifies the server manifest before
    /// committing. On a mismatch nothing of the active catalog changes: the previous complete version keeps serving,
    /// the stage is discarded and the next run downloads a full pass (a hard deletion cannot be seen by a cursor).
    fn activate_stage(&mut self, company: &str, manifest: &Value, meta: &Value, now: i64) -> Result<Value, String> {
        let (mode, cursor) = self.stage(company)?.ok_or("NO_STAGE")?;
        let gen: i64 = self.conn.query_row("SELECT gen FROM projection_state WHERE company_id=?1 AND resource='catalog'", [company], |r| r.get(0)).map_err(db_err)?;
        let tx = self.conn.transaction().map_err(db_err)?;
        tx.execute("DELETE FROM catalog_item WHERE company_id=?1 AND product_id IN (SELECT product_id FROM catalog_stage_seen WHERE company_id=?1)", [company]).map_err(db_err)?;
        tx.execute("INSERT INTO catalog_item(company_id,id,sku,barcode,name,name_norm,price_minor,active,rev,product_id,variant_id,variant_label,category_id,category_name,price,currency,tax_rate,tax_included,price_version,track_stock,quantity_unit,quantity_min,quantity_step,image_ref) \
            SELECT company_id,id,sku,barcode,name,name_norm,price_minor,active,1,product_id,variant_id,variant_label,category_id,category_name,price,currency,tax_rate,tax_included,price_version,track_stock,quantity_unit,quantity_min,quantity_step,image_ref FROM catalog_stage_item WHERE company_id=?1", [company]).map_err(db_err)?;
        tx.execute("INSERT INTO catalog_product_seen(company_id,product_id,gen) SELECT company_id,product_id,?2 FROM catalog_stage_seen WHERE company_id=?1 ON CONFLICT(company_id,product_id) DO UPDATE SET gen=excluded.gen", params![company, gen]).map_err(db_err)?;
        if mode == "FULL" {
            tx.execute("DELETE FROM catalog_item WHERE company_id=?1 AND product_id NOT IN (SELECT product_id FROM catalog_stage_seen WHERE company_id=?1)", [company]).map_err(db_err)?;
            tx.execute("DELETE FROM catalog_product_seen WHERE company_id=?1 AND product_id NOT IN (SELECT product_id FROM catalog_stage_seen WHERE company_id=?1)", [company]).map_err(db_err)?;
        }
        let (n, digest_hex) = Self::digest_of(&tx, "SELECT product_id FROM catalog_product_seen WHERE company_id=?1", company)?;
        let (vn, vdigest) = Self::digest_of(&tx, "SELECT variant_id FROM catalog_item WHERE company_id=?1 AND variant_id IS NOT NULL", company)?;
        let variants_ok = manifest["variantCount"].is_null() || (manifest["variantCount"].as_i64() == Some(vn) && manifest["variantDigest"].as_str() == Some(vdigest.as_str()));
        let ok = variants_ok && manifest["count"].as_i64() == Some(n) && manifest["digest"].as_str() == Some(digest_hex.as_str());
        if !ok {
            drop(tx); // rollback: the active catalog is untouched
            let tx = self.conn.transaction().map_err(db_err)?;
            for t in ["catalog_stage_item", "catalog_stage_seen", "catalog_stage"] { tx.execute(&format!("DELETE FROM {t} WHERE company_id=?1"), [company]).map_err(db_err)?; }
            tx.execute("INSERT INTO runtime_meta(key,value) VALUES(?1,'1') ON CONFLICT(key) DO UPDATE SET value='1'", [format!("catalog_force_full:{company}")]).map_err(db_err)?;
            tx.commit().map_err(db_err)?;
            return Ok(json!({ "state": "COMPLETE", "activated": false, "rejected": "MANIFEST_MISMATCH", "kept": "PREVIOUS_VERSION", "localProducts": n, "serverProducts": manifest["count"] }));
        }
        tx.execute("UPDATE projection_state SET projection_version=?2, outlet_id=?3, currency=COALESCE(?4, currency), manifest_count=?5, manifest_digest=?6, completed_at=?7, updated_at=?7 WHERE company_id=?1 AND resource='catalog'",
            params![company, meta["projectionVersion"].as_i64(), meta["outletId"].as_str(), meta["currency"].as_str(), manifest["count"].as_i64(), manifest["digest"].as_str(), now]).map_err(db_err)?;
        tx.execute("INSERT INTO sync_cursor(company_id,resource,cursor,updated_at) VALUES(?1,'catalog',?2,?3) ON CONFLICT(company_id,resource) DO UPDATE SET cursor=excluded.cursor, updated_at=excluded.updated_at", params![company, cursor.unwrap_or_default(), now]).map_err(db_err)?;
        for t in ["catalog_stage_item", "catalog_stage_seen", "catalog_stage"] { tx.execute(&format!("DELETE FROM {t} WHERE company_id=?1"), [company]).map_err(db_err)?; }
        tx.execute("DELETE FROM runtime_meta WHERE key=?1", [format!("catalog_force_full:{company}")]).map_err(db_err)?;
        tx.commit().map_err(db_err)?;
        Ok(json!({ "state": "COMPLETE", "activated": true, "mode": mode, "localProducts": n, "serverProducts": manifest["count"] }))
    }

    fn digest_of(tx: &rusqlite::Transaction, sql: &str, company: &str) -> Result<(i64, String), String> {
        let mut v: Vec<String> = tx.prepare(sql).map_err(db_err)?.query_map([company], |r| r.get(0)).map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)?;
        v.sort();
        Ok((v.len() as i64, hex(digest::digest(&digest::SHA256, v.join(",").as_bytes()).as_ref())))
    }

    /// Final step of a pass. `full` drops every product this pass did not confirm. Returns the resulting state.
    pub fn projection_finish(&mut self, company: &str, manifest: &Value, full: bool, gen: i64, meta: &Value, now: i64) -> Result<Value, String> {
        if self.stage(company)?.is_some() { return self.activate_stage(company, manifest, meta, now); }
        let tx = self.conn.transaction().map_err(db_err)?;
        if full {
            tx.execute("DELETE FROM catalog_item WHERE company_id=?1 AND product_id IN (SELECT product_id FROM catalog_product_seen WHERE company_id=?1 AND gen<>?2)", params![company, gen]).map_err(db_err)?;
            tx.execute("DELETE FROM catalog_product_seen WHERE company_id=?1 AND gen<>?2", params![company, gen]).map_err(db_err)?;
        }
        let ids: Vec<String> = tx.prepare("SELECT product_id FROM catalog_product_seen WHERE company_id=?1").map_err(db_err)?.query_map([company], |r| r.get(0)).map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)?;
        let mut sorted = ids.clone();
        sorted.sort();
        let digest_hex = hex(digest::digest(&digest::SHA256, sorted.join(",").as_bytes()).as_ref());
        let mut vids: Vec<String> = tx.prepare("SELECT variant_id FROM catalog_item WHERE company_id=?1 AND variant_id IS NOT NULL").map_err(db_err)?.query_map([company], |r| r.get(0)).map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)?;
        vids.sort();
        let vdigest = hex(digest::digest(&digest::SHA256, vids.join(",").as_bytes()).as_ref());
        let variants_ok = manifest["variantCount"].is_null() || (manifest["variantCount"].as_i64() == Some(vids.len() as i64) && manifest["variantDigest"].as_str() == Some(vdigest.as_str()));
        let ok = variants_ok && manifest["count"].as_i64() == Some(sorted.len() as i64) && manifest["digest"].as_str() == Some(digest_hex.as_str());
        let state = if ok { "COMPLETE" } else { "INCOMPLETE" };
        // An incremental page with no changed product carries no currency: keep the one already known.
        tx.execute("UPDATE projection_state SET state=?2, projection_version=?3, outlet_id=?4, currency=COALESCE(?5, currency), manifest_count=?6, manifest_digest=?7, completed_at=CASE WHEN ?2='COMPLETE' THEN ?8 ELSE completed_at END, updated_at=?8 WHERE company_id=?1 AND resource='catalog'",
            params![company, state, meta["projectionVersion"].as_i64(), meta["outletId"].as_str(), meta["currency"].as_str(), manifest["count"].as_i64(), manifest["digest"].as_str(), now]).map_err(db_err)?;
        // A mismatch means something was deleted (or lost) that no cursor can show: restart from the beginning.
        if !ok { tx.execute("DELETE FROM sync_cursor WHERE company_id=?1 AND resource='catalog'", [company]).map_err(db_err)?; }
        tx.commit().map_err(db_err)?;
        Ok(json!({ "state": state, "localProducts": sorted.len(), "serverProducts": manifest["count"] }))
    }

    pub fn projection_status(&self, company: &str) -> Result<Value, String> {
        self.conn.query_row("SELECT state, gen, projection_version, outlet_id, currency, manifest_count, completed_at, manifest_digest FROM projection_state WHERE company_id=?1 AND resource='catalog'", [company],
            |r| Ok(json!({ "state": r.get::<_, String>(0)?, "gen": r.get::<_, i64>(1)?, "projectionVersion": r.get::<_, Option<i64>>(2)?, "outletId": r.get::<_, Option<String>>(3)?, "currency": r.get::<_, Option<String>>(4)?, "products": r.get::<_, Option<i64>>(5)?, "completedAt": r.get::<_, Option<i64>>(6)?, "manifestDigest": r.get::<_, Option<String>>(7)? })))
            .optional().map_err(db_err).map(|v| v.unwrap_or(Value::Null))
    }
}
