//! AirFlow closure D: quotes on the register. The central prices and keeps every quote; the register only sends a cart's
//! lines to be quoted and, to charge one, builds a cart whose quoted lines are pinned at the quoted price and discount
//! (`line.quote`). Pinned lines cannot be edited; the import verifies them against the quote and converts it once.
use super::cart::{line_milli, qty_text, Who};
use super::{db_err, Store};
use rusqlite::OptionalExtension;
use serde_json::{json, Value};

impl Store {
    /// What the central needs to quote this cart: its lines (product, quantity) and its customer.
    pub fn cart_quote_context(&self, who: &Who, cart_id: &str) -> Result<Value, String> {
        let tx = self.conn.unchecked_transaction().map_err(db_err)?;
        let (_, _, _, body) = self.cart_row(&tx, who, cart_id)?;
        let mut lines = vec![];
        for l in body["lines"].as_array().into_iter().flatten() {
            let product = l["productId"].as_str().ok_or("QUOTE_ITEM_UNAVAILABLE")?;
            lines.push(json!({ "productId": product, "quantity": qty_text(line_milli(l)?) }));
        }
        if lines.is_empty() { return Err("CART_EMPTY".into()); }
        Ok(json!({ "ok": true, "lines": lines, "contactId": body["customer"]["id"] }))
    }

    /// A new cart for `quote` (as the central returned it): every quoted line at its quoted price and discount, pinned.
    /// The same `op_id` after a lost reply returns the same cart (each step is keyed from it).
    pub fn cart_from_quote(&mut self, who: &Who, op_id: &str, quote: &Value, customers_on: bool, now: i64) -> Result<Value, String> {
        let id = quote["id"].as_str().filter(|v| crate::runtime::is_uuid(v)).ok_or("QUOTE_INVALID")?;
        match quote["status"].as_str() {
            Some("DRAFT" | "SENT") => {}
            Some("EXPIRED") => return Err("QUOTE_EXPIRED".into()),
            _ => return Err("QUOTE_NOT_CHARGEABLE".into()),
        }
        let valid = quote["validUntilMs"].as_i64().ok_or("QUOTE_INVALID")?;
        if valid < now { return Err("QUOTE_EXPIRED".into()); }
        let lines = quote["lines"].as_array().filter(|l| !l.is_empty()).ok_or("QUOTE_INVALID")?.clone();
        let mut seen = std::collections::BTreeSet::new();
        // shortcut: one line per product (the ERP quote form makes one); a quote with a repeated product is charged in the ERP.
        if !lines.iter().all(|l| l["productId"].as_str().is_some_and(|p| seen.insert(p.to_string()))) { return Err("QUOTE_DUPLICATE_PRODUCT".into()); }
        let cart_id = match self.conn.query_row("SELECT cart_id FROM cart WHERE create_op_id=?1", [op_id], |r| r.get::<_, String>(0)).optional().map_err(db_err)? {
            Some(c) => c,
            None => { let c = crate::runtime::uuid_v4()?; self.cart_create(who, op_id, &c, now)?; c }
        };
        for (i, l) in lines.iter().enumerate() {
            let product = l["productId"].as_str().unwrap_or("");
            let item: String = self.conn.query_row("SELECT id FROM catalog_item WHERE company_id=?1 AND product_id=?2 AND variant_id IS NULL AND active=1", [who.company, product], |r| r.get(0))
                .optional().map_err(db_err)?.ok_or("QUOTE_ITEM_UNAVAILABLE")?;
            let qty = crate::quantity::parse_milli(l["quantity"].as_str().unwrap_or("")).map(qty_text).ok_or("QUOTE_INVALID")?;
            self.cart_add_qty(who, &cart_id, &format!("{op_id}:line:{i}"), None, Some(&item), Some(&qty), now)?;
        }
        if customers_on { if let Some(c) = quote["contactId"].as_str() { let _ = self.cart_set_customer(who, &cart_id, &format!("{op_id}:customer"), Some(c), now); } }
        let (number, total) = (quote["number"].clone(), quote["totalAmount"].clone());
        self.cart_edit(who, &cart_id, &format!("{op_id}:pin"), now, move |_, _, body| {
            for q in &lines {
                let l = body["lines"].as_array_mut().ok_or("CART_CORRUPT")?.iter_mut().find(|l| l["productId"] == q["productId"] && l["quote"].is_null()).ok_or("QUOTE_ITEM_UNAVAILABLE")?;
                l["unitPrice"] = q["unitPrice"].clone();
                l["quote"] = json!({ "quoteId": id, "number": number, "discountAmount": q["discountAmount"] });
            }
            body["quote"] = json!({ "id": id, "number": number, "validUntilMs": valid, "totalAmount": total });
            Ok(())
        })
    }
}
