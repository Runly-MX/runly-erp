//! Synthetic reference domain for the Local Transaction Engine: a development-only simulated receipt.
//! It moves no money, no stock and takes no folio; it exists to prove the engine's guarantees.
use super::journal::{Actor, Op};
use super::{db_err, Store};
use rusqlite::params;
use serde_json::{json, Value};

pub const OP_TYPE: &str = "sim.receipt.create";

impl Store {
    pub fn sim_receipt_create(&mut self, actor: &Actor, op_id: &str, code: &str, qty: i64, now: i64) -> Result<Value, String> {
        if !(1..=100).contains(&qty) {
            return Err("INVALID_QTY".into());
        }
        let item = self.catalog_by_code(&actor.company_id, code.trim())?.ok_or("ITEM_NOT_FOUND")?;
        if item["active"] != json!(true) {
            return Err("ITEM_INACTIVE".into());
        }
        let (item_id, sku, price) = (item["id"].as_str().unwrap_or_default().to_string(), item["sku"].as_str().unwrap_or_default().to_string(), item["priceMinor"].as_i64().unwrap_or(0));
        let total = price.checked_mul(qty).ok_or("INVALID_QTY")?;
        let payload = json!({ "simulation": true, "itemId": item_id, "sku": sku, "qty": qty, "unitPriceMinor": price, "totalMinor": total, "itemRev": item["rev"] });
        let op = Op { op_id, op_type: OP_TYPE, contract_version: 1, payload };
        let (company, user) = (actor.company_id.clone(), actor.user_id.clone());
        self.commit(actor, &op, now, move |tx| {
            tx.execute("INSERT INTO sim_receipt(op_id,company_id,item_id,sku,qty,total_minor,operator,created_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)", params![op_id, company, item_id, sku, qty, total, user, now]).map_err(db_err)?;
            Ok(json!({ "sku": sku, "qty": qty, "totalMinor": total, "simulation": true }))
        })
    }
}
