//! AirFlow D2 customers: the minimal POS customer list (id, display name, price group) kept for offline selling.
//! Store credit and points are never offline (spec I9): nothing here can charge or grant them.
use super::cart::Who;
use super::{db_err, Store};
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};

const MAX_CUSTOMERS: usize = 5000;

fn is_uuid(s: &str) -> bool { s.len() == 36 && s.chars().enumerate().all(|(i, c)| if [8, 13, 18, 23].contains(&i) { c == '-' } else { c.is_ascii_hexdigit() }) }

impl Store {
    /// Replaces the company's customer list with the instance's (malformed entries are skipped, never stored).
    pub fn customers_install(&mut self, company: &str, list: &[Value], now: i64) -> Result<Value, String> {
        let tx = self.conn.transaction().map_err(db_err)?;
        tx.execute("DELETE FROM pos_customer WHERE company_id=?1", [company]).map_err(db_err)?;
        let mut n = 0;
        {
            let mut ins = tx.prepare_cached("INSERT OR REPLACE INTO pos_customer(company_id,customer_id,name,name_norm,price_group,synced_at) VALUES(?1,?2,?3,?4,?5,?6)").map_err(db_err)?;
            for c in list.iter().take(MAX_CUSTOMERS) {
                let (Some(id), Some(name)) = (c["id"].as_str(), c["name"].as_str()) else { continue };
                let group = c["priceGroup"].as_str().filter(|g| !g.is_empty() && g.chars().count() <= 60);
                if !is_uuid(id) || name.trim().is_empty() || name.chars().count() > 160 { continue; }
                ins.execute(params![company, id, name.trim(), super::catalog::normalize(name), group, now]).map_err(db_err)?;
                n += 1;
            }
        }
        tx.commit().map_err(db_err)?;
        Ok(json!({ "installed": n }))
    }

    /// Up to 20 customers whose name contains `query` (accents and case ignored).
    pub fn customers_search(&self, company: &str, query: &str, limit: i64) -> Result<Value, String> {
        let q = super::catalog::normalize(query).replace(['%', '_', '\\'], "");
        let mut st = self.conn.prepare_cached("SELECT customer_id, name, price_group FROM pos_customer WHERE company_id=?1 AND name_norm LIKE ?2 ORDER BY name_norm, customer_id LIMIT ?3").map_err(db_err)?;
        let rows = st.query_map(params![company, format!("%{q}%"), limit.clamp(1, 20)], |r| Ok(json!({ "id": r.get::<_, String>(0)?, "name": r.get::<_, String>(1)?, "priceGroup": r.get::<_, Option<String>>(2)? }))).map_err(db_err)?;
        Ok(json!({ "ok": true, "customers": rows.collect::<Result<Vec<_>, _>>().map_err(db_err)? }))
    }

    /// Names (or clears, with None) the cart's customer; its price group re-prices the cart through the same rules.
    pub fn cart_set_customer(&mut self, who: &Who, cart_id: &str, op_id: &str, customer: Option<&str>, now: i64) -> Result<Value, String> {
        let found: Option<Value> = match customer {
            None => None,
            Some(id) => Some(self.conn.query_row("SELECT customer_id, name, price_group FROM pos_customer WHERE company_id=?1 AND customer_id=?2", params![who.company, id],
                |r| Ok(json!({ "id": r.get::<_, String>(0)?, "name": r.get::<_, String>(1)?, "priceGroup": r.get::<_, Option<String>>(2)? }))).optional().map_err(db_err)?.ok_or("CUSTOMER_NOT_FOUND")?),
        };
        self.cart_edit(who, cart_id, op_id, now, move |_, _, body| { body["customer"] = found.unwrap_or(Value::Null); Ok(()) })
    }
}
