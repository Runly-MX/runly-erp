//! Local sale preparation (F02-B): carts, per-item reservations against the terminal quota, catalog-change review
//! and the validated snapshot F02-C will charge. Nothing here is a sale: no payment, no folio, no stock consumption,
//! no receipt. Rust is the only authority over amounts, discounts and availability; the UI sends intents.
use super::{db_err, Store};
use crate::quantity::{format_milli, parse_milli, validate_sale, Rule};
use crate::money::{cents, fmt_minor, line_gross, line_totals, percent_discount, percent_scaled, Line};
use ring::digest;
use rusqlite::{params, OptionalExtension, Transaction, TransactionBehavior};
use serde_json::{json, Value};

/// Percent an operator with `pos.discount.apply` may give alone; more needs a different supervisor's PIN.
pub const DISCOUNT_LIMIT_PCT: &str = "10.0000";
/// A suspended cart keeps its reservation this long; after that the units return to the terminal pool.
pub const SUSPEND_HOLD_MS: i64 = 12 * 3_600_000;
const MAX_LINES: usize = 200;
const MAX_QTY: i64 = 100_000;
/// Largest quantity of one line, in thousandths (the same 100 000 units the piece-only runtime allowed).
const MAX_LINE_MILLI: i64 = MAX_QTY * 1000;

/// F05-C0: thousandths of a cart line. `qtyMilli` is the authority; a line sealed before the upgrade only has whole pieces in `qty`.
pub(crate) fn line_milli(l: &Value) -> Result<i64, String> {
    if let Some(m) = l["qtyMilli"].as_i64() { return Ok(m); }
    l["qty"].as_i64().and_then(|q| q.checked_mul(1000)).ok_or_else(|| "CART_CORRUPT".to_string())
}
/// Canonical text of a quantity: "5" for whole units, "0.85" style otherwise (no trailing zeros), always exact.
pub(crate) fn qty_text(milli: i64) -> String {
    if milli % 1000 == 0 { return (milli / 1000).to_string(); }
    format_milli(milli).trim_end_matches('0').to_string()
}
/// Display number for JSON consumers that predate exact quantities (never an authority).
pub(crate) fn qty_display(milli: i64) -> Value { if milli % 1000 == 0 { json!(milli / 1000) } else { json!(milli as f64 / 1000.0) } }
fn set_line_qty(l: &mut Value, milli: i64) { l["qtyMilli"] = json!(milli); l["qty"] = qty_display(milli); l["qtyText"] = json!(qty_text(milli)); }
/// Quantity text of an installed quota ("0" allowed, unlike a sale quantity).
fn quota_milli(v: &Value) -> Option<i64> {
    let t = v.as_str()?;
    if t == "0" { return Some(0); }
    parse_milli(t)
}

pub struct Who<'a> {
    pub company: &'a str,
    pub outlet: &'a str,
    pub terminal: &'a str,
    pub user: &'a str,
    pub can_discount: bool,
    pub is_supervisor: bool,
}

pub(crate) fn aad(company: &str, cart: &str) -> String { format!("cart|{company}|{cart}") }
fn hex(b: &[u8]) -> String { b.iter().map(|x| format!("{x:02x}")).collect() }
/// Hash of a snapshot: serde_json (sorted keys) bytes, the same canonical form the JS contracts hash.
pub fn sha_hex(v: &Value) -> String { hex(digest::digest(&digest::SHA256, serde_json::to_string(v).unwrap_or_default().as_bytes()).as_ref()) }
fn clear_prepared(body: &mut Value) {
    body["preparedHash"] = Value::Null;
    if let Some(o) = body.as_object_mut() { o.remove("prepared"); }
}

impl Store {
    pub(crate) fn cart_row(&self, tx: &Transaction, who: &Who, cart_id: &str) -> Result<(String, i64, String, Value), String> {
        type Row = (String, i64, String, String, String, Vec<u8>, String);
        let r: Option<Row> = tx
            .query_row("SELECT state,version,operator_id,company_id,terminal_id,body,body_mac FROM cart WHERE cart_id=?1", [cart_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?)))
            .optional()
            .map_err(db_err)?;
        let (state, version, owner, company, terminal, body, mac) = r.ok_or("CART_NOT_FOUND")?;
        // A cart of another company or terminal does not exist as far as the caller can tell.
        if company != who.company || terminal != who.terminal {
            return Err("CART_NOT_FOUND".into());
        }
        let plain = self.keys.open(&aad(&company, cart_id), &body)?;
        if self.keys.mac_b64(&plain) != mac {
            return Err("CART_CORRUPT".into());
        }
        Ok((state, version, owner, serde_json::from_slice(&plain).map_err(|_| "CART_CORRUPT")?))
    }
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn cart_save(&self, tx: &Transaction, who: &Who, cart_id: &str, state: &str, owner: &str, version: i64, body: &Value, now: i64) -> Result<(), String> {
        let plain = serde_json::to_vec(body).map_err(|e| e.to_string())?;
        let sealed = self.keys.seal(&aad(who.company, cart_id), &plain)?;
        let n = tx
            .execute("UPDATE cart SET state=?2,operator_id=?3,version=?4,updated_at=?5,body=?6,body_mac=?7 WHERE cart_id=?1", params![cart_id, state, owner, version, now, sealed, self.keys.mac_b64(&plain)])
            .map_err(db_err)?;
        if n != 1 {
            return Err("CART_NOT_FOUND".into());
        }
        Ok(())
    }
    pub(crate) fn begin(&self) -> Result<Transaction<'_>, String> { Transaction::new_unchecked(&self.conn, TransactionBehavior::Immediate).map_err(db_err) }
    fn op_seen(tx: &Transaction, op_id: &str, cart_id: &str) -> Result<bool, String> {
        Ok(tx.query_row("SELECT cart_id FROM cart_op WHERE op_id=?1", [op_id], |r| r.get::<_, String>(0)).optional().map_err(db_err)?.is_some_and(|c| c == cart_id))
    }
    fn mark_op(tx: &Transaction, op_id: &str, cart_id: &str, now: i64) -> Result<(), String> {
        tx.execute("INSERT INTO cart_op(op_id,cart_id,applied_at) VALUES(?1,?2,?3)", params![op_id, cart_id, now]).map_err(db_err)?;
        Ok(())
    }
    fn view(state: &str, version: i64, owner: &str, cart_id: &str, body: &Value) -> Value {
        json!({ "ok": true, "cartId": cart_id, "state": state, "version": version, "operatorId": owner, "lines": body["lines"], "totals": body["totals"], "currency": body["currency"],
            "review": body["review"], "authorizations": body["authorizations"], "preparedHash": body["preparedHash"], "reservationReleased": body["reservationReleased"], "snapshotRef": body["snapshotRef"], "customer": body["customer"] })
    }

    // ---- quota (installed from the instance) -----------------------------------------------------------------------
    /// Replaces this terminal's quota set with what the instance reports. A lower version never overwrites a higher one.
    pub fn quota_install(&mut self, company: &str, terminal: &str, quotas: &[Value], now: i64) -> Result<Value, String> {
        let tx = self.conn.transaction().map_err(db_err)?;
        let mut kept = vec![];
        for q in quotas {
            if q["terminalId"].as_str() != Some(terminal) {
                continue; // never another terminal's quota
            }
            let (id, item) = (q["assignmentId"].as_str().ok_or("BAD_QUOTA")?, q["itemId"].as_str().ok_or("BAD_QUOTA")?);
            let assigned = quota_milli(&q["assigned"]).ok_or("BAD_QUOTA")?; // thousandths: "5" -> 5000, "4.150" -> 4150
            let consumed = quota_milli(&q["consumedKnown"]).unwrap_or(0);
            let version = q["version"].as_i64().ok_or("BAD_QUOTA")?;
            kept.push(id.to_string());
            let changed = tx.execute(
                "INSERT INTO stock_quota(company_id,assignment_id,item_id,terminal_id,assigned,consumed_known,version,expires_at,installed_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9) \
                 ON CONFLICT(company_id,assignment_id) DO UPDATE SET assigned=excluded.assigned,consumed_known=excluded.consumed_known,version=excluded.version,expires_at=excluded.expires_at,installed_at=excluded.installed_at WHERE excluded.version>stock_quota.version",
                params![company, id, item, terminal, assigned, consumed, version, q["expiresAt"].as_i64(), now],
            )
            .map_err(db_err)?;
            // A newer quota row carries the instance's own consumed total, which already includes every sale of this terminal the instance
            // acknowledged (the push runs before the quota pull): those units must stop counting as "sold here, not known yet", or each
            // consolidated sale would be subtracted twice. Sales not yet acknowledged keep counting locally.
            // A v4 store (before 005_till) has no consumption table yet.
            let has_consumption: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='stock_consumption')", [], |r| r.get(0)).map_err(db_err)?;
            if changed > 0 && has_consumption {
                tx.execute("UPDATE stock_consumption SET synced=1 WHERE company_id=?1 AND item_id=?2 AND synced=0 AND sale_id IN (SELECT s.sale_id FROM sale s JOIN outbox o ON o.op_id=s.op_id WHERE o.state='ACKNOWLEDGED')", params![company, item]).map_err(db_err)?;
            }
        }
        // Closed or removed assignments stop being available; carts that reserved them are flagged by the next review.
        let all: Vec<String> = tx.prepare("SELECT assignment_id FROM stock_quota WHERE company_id=?1").map_err(db_err)?.query_map([company], |r| r.get(0)).map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)?;
        for id in all.into_iter().filter(|a| !kept.contains(a)) {
            tx.execute("DELETE FROM stock_quota WHERE company_id=?1 AND assignment_id=?2", params![company, id]).map_err(db_err)?;
        }
        tx.commit().map_err(db_err)?;
        Ok(json!({ "installed": kept.len() }))
    }

    pub fn quota_status(&self, company: &str, now: i64) -> Result<Value, String> {
        let mut st = self
            .conn
            .prepare("SELECT q.item_id,q.assigned,q.consumed_known,q.version,q.expires_at,COALESCE((SELECT SUM(r.qty) FROM cart_reserve r WHERE r.item_id=q.item_id),0) FROM stock_quota q WHERE q.company_id=?1 ORDER BY q.item_id")
            .map_err(db_err)?;
        let rows = st.query_map([company], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?, r.get::<_, i64>(3)?, r.get::<_, Option<i64>>(4)?, r.get::<_, i64>(5)?))).map_err(db_err)?;
        let mut out = vec![];
        for r in rows {
            let (item, a, c, v, e, res) = r.map_err(db_err)?;
            let sold = Self::sold_unsynced(&self.conn, company, &item)?;
            out.push(json!({ "itemId": item, "assigned": qty_display(a), "consumedKnown": qty_display(c), "soldLocal": qty_display(sold), "reserved": qty_display(res), "available": qty_display(a - c - sold - res),
                "assignedText": qty_text(a), "availableText": qty_text(a - c - sold - res), "availableMilli": a - c - sold - res, "version": v, "expired": e.is_some_and(|x| x <= now), "expiresAt": e }));
        }
        Ok(json!({ "quotas": out }))
    }

    /// Units this item can still give a cart: quota - known consumption - what OTHER carts hold. None = no valid quota.
    pub(crate) fn quota_free(tx: &Transaction, company: &str, item: &str, except_cart: &str, now: i64) -> Result<Option<i64>, String> {
        // Under an Edge there are no terminal quotas: this is NOT unlimited stock, it only means the local check defers to the
        // Edge, which re-validates against its ledger when the sale is confirmed (INSUFFICIENT_STOCK refuses it, nothing applies).
        if super::edge_mode() { return Ok(Some(i64::MAX / 4)); }
        let q: Option<(i64, i64, i64)> = tx
            .query_row(
                "SELECT SUM(assigned),SUM(consumed_known),MIN(COALESCE(expires_at,9223372036854775807)) FROM stock_quota WHERE company_id=?1 AND item_id=?2 HAVING COUNT(*)>0",
                params![company, item],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()
            .map_err(db_err)?;
        let Some((a, c, exp)) = q else { return Ok(None) };
        if exp <= now {
            return Ok(None);
        }
        let held: i64 = tx.query_row("SELECT COALESCE(SUM(qty),0) FROM cart_reserve WHERE item_id=?1 AND cart_id<>?2", params![item, except_cart], |r| r.get(0)).map_err(db_err)?;
        Ok(Some(a - c - Self::sold_unsynced(tx, company, item)? - held))
    }
    /// Units confirmed sold here that the instance does not count yet (consumed_known excludes them until F02-E).
    pub(crate) fn sold_unsynced(conn: &rusqlite::Connection, company: &str, item: &str) -> Result<i64, String> {
        conn.query_row("SELECT COALESCE(SUM(qty),0) FROM stock_consumption WHERE company_id=?1 AND item_id=?2 AND synced=0", params![company, item], |r| r.get(0)).map_err(db_err)
    }

    /// Stock decision for `qty` of an item in a cart. Err = the code the UI shows.
    fn check_stock(tx: &Transaction, company: &str, item_id: &str, track: Option<bool>, qty: i64, cart_id: &str, now: i64) -> Result<(), String> {
        match track {
            Some(false) => Ok(()),               // explicitly not controlled
            None => Err("STOCK_UNKNOWN".into()), // legacy or unknown: never unlimited
            Some(true) => match Self::quota_free(tx, company, item_id, cart_id, now)? {
                None => Err("NO_VALID_QUOTA".into()),
                Some(free) if free >= qty => Ok(()),
                Some(_) => Err("QUOTA_EXCEEDED".into()),
            },
        }
    }

    fn catalog_item(&self, tx: &rusqlite::Connection, company: &str, item_id: &str) -> Result<Option<Value>, String> {
        let st: Option<String> = tx.query_row("SELECT state FROM projection_state WHERE company_id=?1 AND resource='catalog'", [company], |r| r.get(0)).optional().map_err(db_err)?;
        if st.as_deref().is_some_and(|s| s != "COMPLETE") {
            return Err("PROJECTION_INCOMPLETE".into());
        }
        tx.query_row(
            "SELECT id,sku,name,active,product_id,variant_id,variant_label,price,currency,tax_rate,tax_included,price_version,track_stock,quantity_unit,quantity_min,quantity_step FROM catalog_item WHERE company_id=?1 AND id=?2",
            params![company, item_id],
            |r| {
                Ok(json!({ "id": r.get::<_, String>(0)?, "sku": r.get::<_, Option<String>>(1)?, "name": r.get::<_, String>(2)?, "active": r.get::<_, i64>(3)? == 1, "productId": r.get::<_, Option<String>>(4)?, "variantId": r.get::<_, Option<String>>(5)?,
                    "variantLabel": r.get::<_, Option<String>>(6)?, "price": r.get::<_, Option<String>>(7)?, "currency": r.get::<_, Option<String>>(8)?, "taxRate": r.get::<_, Option<String>>(9)?, "taxIncluded": r.get::<_, Option<i64>>(10)?.map(|v| v == 1),
                    "priceVersion": r.get::<_, Option<i64>>(11)?, "trackStock": r.get::<_, Option<i64>>(12)?.map(|v| v == 1),
                    "quantityUnit": r.get::<_, Option<String>>(13)?, "quantityMin": r.get::<_, Option<String>>(14)?, "quantityStep": r.get::<_, Option<String>>(15)? }))
            },
        )
        .optional()
        .map_err(db_err)
    }

    /// Recomputes every line and the totals with the shared exact arithmetic.
    pub(crate) fn recalc(body: &mut Value) -> Result<(), String> {
        let (mut net, mut tax, mut total) = (0i128, 0i128, 0i128);
        let lines = body["lines"].as_array_mut().ok_or("CART_CORRUPT")?;
        for l in lines.iter_mut() {
            let qty = qty_text(line_milli(l)?);
            let unit = l["unitPrice"].as_str().ok_or("CART_CORRUPT")?.to_string();
            let gross = line_gross(&qty, &unit)?;
            // F05-C: the rule discount (price list/tier + promotion) comes first; the manual discount applies to what is left.
            let (rule, manual) = crate::pricing::manual_discount(cents(&gross)?, cents(l["ruleDiscount"].as_str().unwrap_or("0.00"))?, l["discount"]["type"].as_str(), l["discount"]["value"].as_str())?;
            let discount = fmt_minor(rule + manual);
            let tax_rate = l["taxRate"].as_str().ok_or("CART_CORRUPT")?.to_string();
            let t = line_totals(&Line { quantity: &qty, unit_price: &unit, tax_rate: &tax_rate, tax_included: l["taxIncluded"].as_bool().ok_or("CART_CORRUPT")?, discount: &discount })?;
            net += cents(&t.net_base)?;
            tax += cents(&t.tax_amount)?;
            total += cents(&t.total_amount)?;
            l["discount"]["amount"] = json!(discount);
            l["gross"] = json!(gross);
            l["netBase"] = json!(t.net_base);
            l["taxAmount"] = json!(t.tax_amount);
            l["totalAmount"] = json!(t.total_amount);
        }
        let f = |c: i128| format!("{}.{:02}", c / 100, c % 100);
        body["totals"] = json!({ "netBase": f(net), "taxAmount": f(tax), "totalAmount": f(total), "lineCount": body["lines"].as_array().map_or(0, |a| a.len()) });
        Ok(())
    }

    /// Units per item across all lines, then replaces this cart's reservation. Fails (the transaction aborts) when stock does not allow.
    fn reserve(tx: &Transaction, company: &str, cart_id: &str, body: &Value, now: i64) -> Result<(), String> {
        let mut per: std::collections::BTreeMap<String, (i64, Option<bool>)> = Default::default();
        for l in body["lines"].as_array().into_iter().flatten() {
            let e = per.entry(l["itemId"].as_str().unwrap_or("").to_string()).or_insert((0, l["trackStock"].as_bool()));
            e.0 += line_milli(l)?;
        }
        tx.execute("DELETE FROM cart_reserve WHERE cart_id=?1", [cart_id]).map_err(db_err)?;
        for (item, (qty, track)) in per {
            Self::check_stock(tx, company, &item, track, qty, cart_id, now).map_err(|e| format!("{e}:{item}"))?;
            if track == Some(true) {
                tx.execute("INSERT INTO cart_reserve(cart_id,item_id,qty) VALUES(?1,?2,?3)", params![cart_id, item, qty]).map_err(db_err)?;
            }
        }
        Ok(())
    }

    // ---- commands --------------------------------------------------------------------------------------------------
    /// Creates a draft. The same `op_id` after a lost reply returns the same cart.
    pub fn cart_create(&mut self, who: &Who, op_id: &str, cart_id: &str, now: i64) -> Result<Value, String> {
        let p = self.projection_status(who.company)?;
        let body = json!({ "lines": [], "totals": { "netBase": "0.00", "taxAmount": "0.00", "totalAmount": "0.00", "lineCount": 0 }, "currency": p["currency"], "review": [], "authorizations": [],
            "snapshotRef": { "projectionVersion": p["projectionVersion"], "manifestDigest": p["manifestDigest"], "completedAt": p["completedAt"], "outletId": who.outlet }, "history": [] });
        let tx = self.begin()?;
        if let Some(existing) = tx.query_row("SELECT cart_id FROM cart WHERE create_op_id=?1", [op_id], |r| r.get::<_, String>(0)).optional().map_err(db_err)? {
            let (s, v, o, b) = self.cart_row(&tx, who, &existing)?;
            return Ok(Self::view(&s, v, &o, &existing, &b));
        }
        let plain = serde_json::to_vec(&body).map_err(|e| e.to_string())?;
        let sealed = self.keys.seal(&aad(who.company, cart_id), &plain)?;
        tx.execute(
            "INSERT INTO cart(cart_id,company_id,outlet_id,terminal_id,operator_id,state,version,create_op_id,created_at,updated_at,body,body_mac) VALUES(?1,?2,?3,?4,?5,'DRAFT',1,?6,?7,?7,?8,?9)",
            params![cart_id, who.company, who.outlet, who.terminal, who.user, op_id, now, sealed, self.keys.mac_b64(&plain)],
        )
        .map_err(db_err)?;
        tx.commit().map_err(db_err)?;
        Ok(Self::view("DRAFT", 1, who.user, cart_id, &body))
    }

    /// Applies `edit` to a DRAFT cart owned by the caller: recalculates, reserves and saves in ONE transaction.
    pub(super) fn cart_edit<F>(&mut self, who: &Who, cart_id: &str, op_id: &str, now: i64, edit: F) -> Result<Value, String>
    where
        F: FnOnce(&Self, &Transaction, &mut Value) -> Result<(), String>,
    {
        let tx = self.begin()?;
        let (state, version, owner, mut body) = self.cart_row(&tx, who, cart_id)?;
        if Self::op_seen(&tx, op_id, cart_id)? {
            return Ok(Self::view(&state, version, &owner, cart_id, &body));
        }
        if state != "DRAFT" {
            return Err("CART_NOT_EDITABLE".into());
        }
        if owner != who.user {
            return Err("CART_OWNED_BY_OTHER".into());
        }
        if body["review"].as_array().is_some_and(|r| !r.is_empty()) {
            return Err("REVIEW_REQUIRED".into());
        }
        edit(self, &tx, &mut body)?;
        if body["lines"].as_array().map_or(0, |l| l.len()) > MAX_LINES {
            return Err("TOO_MANY_LINES".into());
        }
        Self::reprice(&tx, who.company, who.outlet, &mut body, now)?;
        Self::recalc(&mut body)?;
        Self::reserve(&tx, who.company, cart_id, &body, now)?;
        body["reservationReleased"] = json!(false);
        clear_prepared(&mut body);
        self.cart_save(&tx, who, cart_id, "DRAFT", &owner, version + 1, &body, now)?;
        Self::mark_op(&tx, op_id, cart_id, now)?;
        tx.commit().map_err(db_err)?;
        Ok(Self::view("DRAFT", version + 1, &owner, cart_id, &body))
    }

    /// What `qty` of an item would cost, with the same rules and arithmetic the cart uses; changes nothing (the capture row's preview).
    pub fn cart_quote_line(&self, who: &Who, item_id: &str, qty: &str) -> Result<Value, String> {
        let item = self.catalog_item(&self.conn, who.company, item_id)?.ok_or("ITEM_NOT_FOUND")?;
        if ["price", "currency", "taxRate", "taxIncluded"].iter().any(|k| item[*k].is_null()) { return Err("ITEM_NOT_COMMERCIAL".into()); }
        let milli = parse_milli(qty).filter(|m| *m <= MAX_LINE_MILLI).ok_or("INVALID_QTY")?;
        let rule = item_rule(&item);
        validate_sale(&Rule { unit: &rule.0, min: &rule.1, step: &rule.2, track_stock: rule.3 }, &qty_text(milli)).map_err(|c| format!("QTY_{c}"))?;
        let text = qty_text(milli);
        let unit = item["price"].as_str().ok_or("ITEM_NOT_COMMERCIAL")?;
        let gross = line_gross(&text, unit)?;
        let t = line_totals(&Line { quantity: &text, unit_price: unit, tax_rate: item["taxRate"].as_str().ok_or("ITEM_NOT_COMMERCIAL")?, tax_included: item["taxIncluded"].as_bool().ok_or("ITEM_NOT_COMMERCIAL")?, discount: "0" })?;
        Ok(json!({ "ok": true, "qtyText": text, "unit": rule.0, "unitPrice": unit, "gross": gross, "total": t.total_amount }))
    }

    /// Adds whole pieces (the pre-F05-C0 entry point): a piece item only.
    #[allow(clippy::too_many_arguments)]
    pub fn cart_add(&mut self, who: &Who, cart_id: &str, op_id: &str, code: Option<&str>, item_id: Option<&str>, qty: i64, now: i64) -> Result<Value, String> {
        if !(1..=MAX_QTY).contains(&qty) {
            return Err("INVALID_QTY".into());
        }
        self.cart_add_qty(who, cart_id, op_id, code, item_id, Some(&qty.to_string()), now)
    }

    /// Adds `qty` (canonical decimal text) of a catalog item by exact code (SKU or barcode) or by item id; a repeated scan raises the same
    /// line. `None` = "one piece" and is only valid for piece items: a measured item (kg, L, m) never gets a default quantity.
    #[allow(clippy::too_many_arguments)]
    pub fn cart_add_qty(&mut self, who: &Who, cart_id: &str, op_id: &str, code: Option<&str>, item_id: Option<&str>, qty: Option<&str>, now: i64) -> Result<Value, String> {
        self.cart_add_inner(who, cart_id, op_id, code, item_id, qty, None, now)
    }

    /// F05-C0: adds a weight the operator confirmed (`source` = { kind: SCALE, unit, deviceId, readingId, seq, simulated }). The scale's unit must be
    /// the item's own (kilograms for a kilogram item): nothing is converted.
    #[allow(clippy::too_many_arguments)]
    pub fn cart_add_weight(&mut self, who: &Who, cart_id: &str, op_id: &str, item_id: &str, net: &str, source: &Value, now: i64) -> Result<Value, String> {
        self.cart_add_inner(who, cart_id, op_id, None, Some(item_id), Some(net), Some(source.clone()), now)
    }

    #[allow(clippy::too_many_arguments)]
    fn cart_add_inner(&mut self, who: &Who, cart_id: &str, op_id: &str, code: Option<&str>, item_id: Option<&str>, qty: Option<&str>, weight: Option<Value>, now: i64) -> Result<Value, String> {
        let (code, item_id, company, qty) = (code.map(str::to_string), item_id.map(str::to_string), who.company.to_string(), qty.map(str::to_string));
        self.cart_edit(who, cart_id, op_id, now, move |s, tx, body| {
            let found = match (&item_id, &code) {
                (Some(id), _) => s.catalog_item(tx, &company, id)?,
                (None, Some(c)) => match resolve_code(tx, &company, c)? {
                    Some(id) => s.catalog_item(tx, &company, &id)?,
                    None => None,
                },
                _ => None,
            };
            let item = found.ok_or("ITEM_NOT_FOUND")?;
            if item["active"] != json!(true) {
                return Err("ITEM_INACTIVE".into());
            }
            // A legacy row without commercial data (price, currency, tax) cannot be sold.
            if ["price", "currency", "taxRate", "taxIncluded"].iter().any(|k| item[*k].is_null()) {
                return Err("ITEM_NOT_COMMERCIAL".into());
            }
            if body["currency"].as_str().is_some_and(|c| Some(c) != item["currency"].as_str()) {
                return Err("CURRENCY_MISMATCH".into());
            }
            if body["currency"].is_null() {
                body["currency"] = item["currency"].clone();
            }
            let rule = item_rule(&item);
            let measured = rule.0 != "PIECE";
            let text = match (&qty, measured) {
                (Some(t), _) => t.as_str(),
                (None, false) => "1",
                (None, true) => return Err(format!("QUANTITY_REQUIRED:{}", item["id"].as_str().unwrap_or(""))),
            };
            if let Some(src) = &weight {
                if rule.0 != "KG" || src["unit"].as_str() != Some("kg") { return Err("WEIGHT_UNIT_MISMATCH".into()); }
            }
            let source = weight.clone().unwrap_or_else(|| json!({ "kind": "MANUAL" }));
            let add = parse_milli(text).ok_or("INVALID_QTY")?;
            let lines = body["lines"].as_array_mut().ok_or("CART_CORRUPT")?;
            // A line pinned by a quote keeps its quantity and price: the same product scanned again is a new line at today's price.
            let existing = lines.iter().position(|l| l["itemId"] == item["id"] && l["quote"].is_null());
            let total = match existing { Some(i) => line_milli(&lines[i])?.checked_add(add).ok_or("INVALID_QTY")?, None => add };
            if total > MAX_LINE_MILLI {
                return Err("INVALID_QTY".into());
            }
            validate_sale(&Rule { unit: &rule.0, min: &rule.1, step: &rule.2, track_stock: rule.3 }, &qty_text(total)).map_err(|c| format!("QTY_{c}"))?;
            if let Some(i) = existing {
                let same = lines[i]["qtySource"]["kind"].as_str().unwrap_or("MANUAL") == "MANUAL" && source["kind"] == json!("MANUAL"); // anything involving a weighing is MIXED once added to
                set_line_qty(&mut lines[i], total);
                lines[i]["qtySource"] = if same { source } else { json!({ "kind": "MIXED" }) };
            } else {
                let mut line = json!({ "lineId": crate::runtime::uuid_v4()?, "itemId": item["id"], "productId": item["productId"], "variantId": item["variantId"], "sku": item["sku"], "name": item["name"], "variantLabel": item["variantLabel"],
                    "unit": rule.0, "unitMin": rule.1, "unitStep": rule.2, "unitPrice": item["price"], "currency": item["currency"], "taxRate": item["taxRate"], "taxIncluded": item["taxIncluded"], "priceVersion": item["priceVersion"], "trackStock": item["trackStock"], "discount": { "type": null, "value": null } });
                set_line_qty(&mut line, total);
                line["qtySource"] = source;
                lines.push(line);
            }
            Ok(())
        })
    }

    pub fn cart_set_qty(&mut self, who: &Who, cart_id: &str, op_id: &str, line_id: &str, qty: i64, now: i64) -> Result<Value, String> {
        if !(0..=MAX_QTY).contains(&qty) {
            return Err("INVALID_QTY".into());
        }
        self.cart_set_qty_text(who, cart_id, op_id, line_id, &qty.to_string(), now)
    }

    /// Sets a line to `qty` (canonical decimal text, "0" removes the line), re-validated against the unit rule the line was added under.
    pub fn cart_set_qty_text(&mut self, who: &Who, cart_id: &str, op_id: &str, line_id: &str, qty: &str, now: i64) -> Result<Value, String> {
        let (line_id, qty) = (line_id.to_string(), qty.to_string());
        self.cart_edit(who, cart_id, op_id, now, move |_, _, body| {
            let lines = body["lines"].as_array_mut().ok_or("CART_CORRUPT")?;
            let i = lines.iter().position(|l| l["lineId"] == json!(line_id)).ok_or("LINE_NOT_FOUND")?;
            if lines[i]["quote"].is_object() { return Err("QUOTE_LINE_LOCKED".into()); }
            if qty == "0" {
                lines.remove(i);
                return Ok(());
            }
            let milli = parse_milli(&qty).filter(|m| *m <= MAX_LINE_MILLI).ok_or("INVALID_QTY")?;
            let l = &lines[i];
            let rule = (l["unit"].as_str().unwrap_or("PIECE").to_string(), l["unitMin"].as_str().unwrap_or("1").to_string(), l["unitStep"].as_str().unwrap_or("1").to_string(), l["trackStock"].as_bool().unwrap_or(true));
            validate_sale(&Rule { unit: &rule.0, min: &rule.1, step: &rule.2, track_stock: rule.3 }, &qty_text(milli)).map_err(|c| format!("QTY_{c}"))?;
            set_line_qty(&mut lines[i], milli);
            lines[i]["qtySource"] = json!({ "kind": "MANUAL" }); // a typed quantity replaces whatever origin the line had
            Ok(())
        })
    }

    /// Line discount: PERCENT (value "5.0000") or AMOUNT ("12.50"). Above the limit a different supervisor must approve
    /// (`approver` is already PIN-verified by the runtime). Prices and taxes can never be edited.
    #[allow(clippy::too_many_arguments)]
    pub fn cart_discount(&mut self, who: &Who, cart_id: &str, op_id: &str, line_id: &str, kind: &str, value: &str, approver: Option<&str>, now: i64) -> Result<Value, String> {
        if !who.can_discount {
            return Err("DISCOUNT_NOT_AUTHORIZED".into());
        }
        if !["PERCENT", "AMOUNT", "NONE"].contains(&kind) {
            return Err("INVALID_DISCOUNT".into());
        }
        let (line_id, kind, value, approver, user) = (line_id.to_string(), kind.to_string(), value.to_string(), approver.map(str::to_string), who.user.to_string());
        self.cart_edit(who, cart_id, op_id, now, move |_, _, body| {
            let lines = body["lines"].as_array_mut().ok_or("CART_CORRUPT")?;
            let l = lines.iter_mut().find(|l| l["lineId"] == json!(line_id)).ok_or("LINE_NOT_FOUND")?;
            if l["quote"].is_object() { return Err("QUOTE_LINE_LOCKED".into()); }
            if kind == "NONE" {
                l["discount"] = json!({ "type": null, "value": null });
                return Ok(());
            }
            let gross = line_gross(&qty_text(line_milli(l)?), l["unitPrice"].as_str().unwrap_or("0"))?;
            let pct = if kind == "PERCENT" {
                percent_scaled(&value)?
            } else {
                if !value.contains('.') {
                    return Err("INVALID_DISCOUNT".into()); // amounts carry cents: "1000" is never read as 10.00
                }
                let (a, g) = (cents(&value)?, cents(&gross)?);
                if g == 0 {
                    return Err("INVALID_DISCOUNT".into());
                }
                a * 1_000_000 / g
            };
            if pct > 1_000_000 {
                return Err("DISCOUNT_EXCEEDS_LINE".into());
            }
            if pct > percent_scaled(DISCOUNT_LIMIT_PCT)? {
                let ap = approver.clone().ok_or("SUPERVISOR_REQUIRED")?;
                if ap == user {
                    return Err("SUPERVISOR_MUST_DIFFER".into());
                }
                body["authorizations"].as_array_mut().ok_or("CART_CORRUPT")?.push(json!({ "kind": "DISCOUNT_OVER_LIMIT", "lineId": line_id, "approvedBy": ap, "type": kind, "value": value }));
            }
            let l = body["lines"].as_array_mut().ok_or("CART_CORRUPT")?.iter_mut().find(|l| l["lineId"] == json!(line_id)).ok_or("LINE_NOT_FOUND")?;
            l["discount"] = json!({ "type": kind, "value": value });
            Ok(())
        })
    }

    /// Reads a cart, flagging (never silently applying) catalog changes since it was built.
    pub fn cart_get(&mut self, who: &Who, cart_id: &str, now: i64) -> Result<Value, String> {
        let tx = self.begin()?;
        let (state, version, owner, mut body) = self.cart_row(&tx, who, cart_id)?;
        if matches!(state.as_str(), "DRAFT" | "SUSPENDED" | "READY_FOR_PAYMENT") {
            let review = self.review_of(&tx, who.company, &body)?;
            if review != body["review"] {
                body["review"] = review;
                let mut st = state.clone();
                if st == "READY_FOR_PAYMENT" {
                    st = "DRAFT".into();
                    clear_prepared(&mut body);
                }
                self.cart_save(&tx, who, cart_id, &st, &owner, version + 1, &body, now)?;
                tx.commit().map_err(db_err)?;
                return Ok(Self::view(&st, version + 1, &owner, cart_id, &body));
            }
        }
        Ok(Self::view(&state, version, &owner, cart_id, &body))
    }

    pub(crate) fn review_of(&self, tx: &Transaction, company: &str, body: &Value) -> Result<Value, String> {
        if self.projection_ready(company).is_err() {
            return Ok(json!([{ "reason": "CATALOG_INVALIDATED" }]));
        }
        let mut out = vec![];
        for l in body["lines"].as_array().into_iter().flatten() {
            match self.catalog_item(tx, company, l["itemId"].as_str().unwrap_or(""))? {
                None => out.push(json!({ "lineId": l["lineId"], "reason": "REMOVED" })),
                Some(c) if c["active"] != json!(true) => out.push(json!({ "lineId": l["lineId"], "reason": "INACTIVE" })),
                Some(c) => {
                    if c["price"] != l["unitPrice"] && l["quote"].is_null() {
                        out.push(json!({ "lineId": l["lineId"], "reason": "PRICE_CHANGED", "from": l["unitPrice"], "to": c["price"] }));
                    }
                    if c["taxRate"] != l["taxRate"] || c["taxIncluded"] != l["taxIncluded"] {
                        out.push(json!({ "lineId": l["lineId"], "reason": "TAX_CHANGED", "from": l["taxRate"], "to": c["taxRate"] }));
                    }
                    if c["currency"] != l["currency"] {
                        out.push(json!({ "lineId": l["lineId"], "reason": "CURRENCY_CHANGED" }));
                    }
                    if c["trackStock"] != l["trackStock"] {
                        out.push(json!({ "lineId": l["lineId"], "reason": "STOCK_POLICY_CHANGED" }));
                    }
                }
            }
        }
        Ok(json!(out))
    }

    /// The operator reviewed the flagged changes: removed/inactive lines drop, prices and taxes take the current catalog.
    pub fn cart_accept_changes(&mut self, who: &Who, cart_id: &str, op_id: &str, now: i64) -> Result<Value, String> {
        let tx = self.begin()?;
        let (state, version, owner, mut body) = self.cart_row(&tx, who, cart_id)?;
        if Self::op_seen(&tx, op_id, cart_id)? {
            return Ok(Self::view(&state, version, &owner, cart_id, &body));
        }
        if state != "DRAFT" && state != "SUSPENDED" {
            return Err("CART_NOT_EDITABLE".into());
        }
        if owner != who.user {
            return Err("CART_OWNED_BY_OTHER".into());
        }
        self.projection_ready(who.company)?; // cannot accept against an unusable catalog
        let mut keep = vec![];
        for l in body["lines"].as_array().into_iter().flatten() {
            if let Some(c) = self.catalog_item(&tx, who.company, l["itemId"].as_str().unwrap_or(""))? {
                if c["active"] == json!(true) && ["price", "taxRate", "taxIncluded", "currency"].iter().all(|k| !c[*k].is_null()) {
                    let mut n = l.clone();
                    for (k, ck) in [("unitPrice", "price"), ("priceVersion", "priceVersion"), ("taxRate", "taxRate"), ("taxIncluded", "taxIncluded"), ("currency", "currency"), ("trackStock", "trackStock"), ("name", "name")] {
                        if k == "unitPrice" && l["quote"].is_object() { continue; } // the quoted price holds
                        n[k] = c[ck].clone();
                    }
                    keep.push(n);
                }
            }
        }
        body["lines"] = json!(keep);
        body["review"] = json!([]);
        let p = self.projection_status(who.company)?;
        body["snapshotRef"] = json!({ "projectionVersion": p["projectionVersion"], "manifestDigest": p["manifestDigest"], "completedAt": p["completedAt"], "outletId": who.outlet });
        Self::reprice(&tx, who.company, who.outlet, &mut body, now)?;
        Self::recalc(&mut body)?;
        Self::reserve(&tx, who.company, cart_id, &body, now)?;
        clear_prepared(&mut body);
        self.cart_save(&tx, who, cart_id, &state, &owner, version + 1, &body, now)?;
        Self::mark_op(&tx, op_id, cart_id, now)?;
        tx.commit().map_err(db_err)?;
        Ok(Self::view(&state, version + 1, &owner, cart_id, &body))
    }

    pub fn cart_suspend(&mut self, who: &Who, cart_id: &str, op_id: &str, now: i64) -> Result<Value, String> {
        let tx = self.begin()?;
        let (state, version, owner, mut body) = self.cart_row(&tx, who, cart_id)?;
        if Self::op_seen(&tx, op_id, cart_id)? {
            return Ok(Self::view(&state, version, &owner, cart_id, &body));
        }
        if state != "DRAFT" && state != "READY_FOR_PAYMENT" {
            return Err("INVALID_TRANSITION".into());
        }
        if owner != who.user {
            return Err("CART_OWNED_BY_OTHER".into());
        }
        clear_prepared(&mut body);
        body["suspendedAt"] = json!(now);
        self.cart_save(&tx, who, cart_id, "SUSPENDED", &owner, version + 1, &body, now)?;
        Self::mark_op(&tx, op_id, cart_id, now)?;
        tx.commit().map_err(db_err)?;
        Ok(Self::view("SUSPENDED", version + 1, &owner, cart_id, &body))
    }

    /// rc.4 (acceptance C10): a cancelled charge returns the SAME sale to editing, so the next read joins it instead of
    /// silently starting another. Refused while a charge attempt on this cart is still STARTED (a payment may be in
    /// progress); the abandoned attempt keeps its record and the next charge is a new attempt on a new preparation.
    pub fn cart_reopen(&mut self, who: &Who, cart_id: &str, op_id: &str, now: i64) -> Result<Value, String> {
        let tx = self.begin()?;
        let (state, version, owner, mut body) = self.cart_row(&tx, who, cart_id)?;
        if Self::op_seen(&tx, op_id, cart_id)? {
            return Ok(Self::view(&state, version, &owner, cart_id, &body));
        }
        if state != "READY_FOR_PAYMENT" {
            return Err("INVALID_TRANSITION".into());
        }
        if owner != who.user {
            return Err("CART_OWNED_BY_OTHER".into());
        }
        let live: i64 = tx.query_row("SELECT COUNT(*) FROM charge_attempt WHERE company_id=?1 AND cart_id=?2 AND state='STARTED'", rusqlite::params![who.company, cart_id], |r| r.get(0)).map_err(db_err)?;
        if live > 0 {
            return Err("CHARGE_IN_PROGRESS".into());
        }
        clear_prepared(&mut body);
        self.cart_save(&tx, who, cart_id, "DRAFT", &owner, version + 1, &body, now)?;
        Self::mark_op(&tx, op_id, cart_id, now)?;
        tx.commit().map_err(db_err)?;
        Ok(Self::view("DRAFT", version + 1, &owner, cart_id, &body))
    }

    /// Resume by any operator of this terminal (shift change); ownership moves and the move is recorded.
    pub fn cart_resume(&mut self, who: &Who, cart_id: &str, op_id: &str, now: i64) -> Result<Value, String> {
        let tx = self.begin()?;
        let (state, version, owner, mut body) = self.cart_row(&tx, who, cart_id)?;
        if Self::op_seen(&tx, op_id, cart_id)? {
            return Ok(Self::view(&state, version, &owner, cart_id, &body));
        }
        if state != "SUSPENDED" {
            return Err("INVALID_TRANSITION".into());
        }
        if owner != who.user {
            if let Some(h) = body["history"].as_array_mut() {
                h.push(json!({ "event": "TAKEN_OVER", "from": owner, "to": who.user, "at": now }));
            }
        }
        // Units released after the hold must be obtainable again; otherwise the cart is flagged, not silently accepted.
        body["review"] = self.review_of(&tx, who.company, &body)?;
        match Self::reserve(&tx, who.company, cart_id, &body, now) {
            Ok(()) => body["reservationReleased"] = json!(false),
            Err(e) => {
                if let Some(r) = body["review"].as_array_mut() {
                    r.push(json!({ "reason": "RESERVATION_LOST", "detail": e }));
                }
                body["reservationReleased"] = json!(true);
                tx.execute("DELETE FROM cart_reserve WHERE cart_id=?1", [cart_id]).map_err(db_err)?;
            }
        }
        if let Some(o) = body.as_object_mut() {
            o.remove("suspendedAt");
        }
        self.cart_save(&tx, who, cart_id, "DRAFT", who.user, version + 1, &body, now)?;
        Self::mark_op(&tx, op_id, cart_id, now)?;
        tx.commit().map_err(db_err)?;
        Ok(Self::view("DRAFT", version + 1, who.user, cart_id, &body))
    }

    pub fn cart_cancel(&mut self, who: &Who, cart_id: &str, op_id: &str, now: i64) -> Result<Value, String> {
        let tx = self.begin()?;
        let (state, version, owner, body) = self.cart_row(&tx, who, cart_id)?;
        if state == "CANCELLED" || Self::op_seen(&tx, op_id, cart_id)? {
            return Ok(Self::view(&state, version, &owner, cart_id, &body));
        }
        if state == "PAID" {
            return Err("CART_PAID".into()); // a confirmed sale is reversed by a refund, never by cancelling its cart
        }
        if owner != who.user && !who.is_supervisor {
            return Err("CART_OWNED_BY_OTHER".into());
        }
        tx.execute("DELETE FROM cart_reserve WHERE cart_id=?1", [cart_id]).map_err(db_err)?;
        self.cart_save(&tx, who, cart_id, "CANCELLED", &owner, version + 1, &body, now)?;
        Self::mark_op(&tx, op_id, cart_id, now)?;
        tx.commit().map_err(db_err)?;
        Ok(Self::view("CANCELLED", version + 1, &owner, cart_id, &body))
    }

    /// Releases the reservation of suspended carts held longer than SUSPEND_HOLD_MS. The carts stay recoverable.
    pub fn cart_expire_holds(&mut self, company: &str, now: i64) -> Result<i64, String> {
        let ids: Vec<(String, String, String, String)> = {
            let mut st = self.conn.prepare("SELECT cart_id,terminal_id,operator_id,outlet_id FROM cart WHERE company_id=?1 AND state='SUSPENDED' AND cart_id IN (SELECT cart_id FROM cart_reserve)").map_err(db_err)?;
            let rows = st.query_map([company], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).map_err(db_err)?;
            rows.collect::<Result<_, _>>().map_err(db_err)?
        };
        let mut n = 0;
        for (id, terminal, owner, outlet) in ids {
            let who = Who { company, outlet: &outlet, terminal: &terminal, user: &owner, can_discount: false, is_supervisor: false };
            let tx = self.begin()?;
            let (state, version, own, mut body) = self.cart_row(&tx, &who, &id)?;
            if state == "SUSPENDED" && now - body["suspendedAt"].as_i64().unwrap_or(now) >= SUSPEND_HOLD_MS {
                tx.execute("DELETE FROM cart_reserve WHERE cart_id=?1", [&id]).map_err(db_err)?;
                body["reservationReleased"] = json!(true);
                self.cart_save(&tx, &who, &id, "SUSPENDED", &own, version + 1, &body, now)?;
                n += 1;
            }
            tx.commit().map_err(db_err)?;
        }
        Ok(n)
    }

    pub fn cart_list(&self, who: &Who, states: &[&str]) -> Result<Value, String> {
        let mut st = self.conn.prepare("SELECT cart_id,state,operator_id,created_at,updated_at,version,body FROM cart WHERE company_id=?1 AND terminal_id=?2 ORDER BY updated_at DESC LIMIT 100").map_err(db_err)?;
        let rows = st.query_map(params![who.company, who.terminal], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, i64>(3)?, r.get::<_, i64>(4)?, r.get::<_, i64>(5)?, r.get::<_, Vec<u8>>(6)?))).map_err(db_err)?;
        let mut out = vec![];
        for r in rows {
            let (id, state, op, c, u, v, sealed) = r.map_err(db_err)?;
            if !states.is_empty() && !states.contains(&state.as_str()) {
                continue;
            }
            let body: Value = serde_json::from_slice(&self.keys.open(&aad(who.company, &id), &sealed)?).unwrap_or(Value::Null);
            out.push(json!({ "cartId": id, "state": state, "operatorId": op, "createdAt": c, "updatedAt": u, "version": v, "total": body["totals"]["totalAmount"], "lineCount": body["totals"]["lineCount"], "reservationReleased": body["reservationReleased"] }));
        }
        Ok(json!({ "carts": out }))
    }

    /// Freezes the validated snapshot F02-C will charge. `expected_total` is what the UI shows: any mismatch aborts.
    pub fn cart_prepare(&mut self, who: &Who, cart_id: &str, op_id: &str, expected_total: &str, now: i64) -> Result<Value, String> {
        let tx = self.begin()?;
        let (state, version, owner, mut body) = self.cart_row(&tx, who, cart_id)?;
        if Self::op_seen(&tx, op_id, cart_id)? {
            return Ok(Self::view(&state, version, &owner, cart_id, &body));
        }
        if state != "DRAFT" {
            return Err("INVALID_TRANSITION".into());
        }
        if owner != who.user {
            return Err("CART_OWNED_BY_OTHER".into());
        }
        self.projection_ready(who.company)?;
        let review = self.review_of(&tx, who.company, &body)?;
        if review.as_array().is_some_and(|r| !r.is_empty()) {
            body["review"] = review;
            self.cart_save(&tx, who, cart_id, "DRAFT", &owner, version + 1, &body, now)?;
            tx.commit().map_err(db_err)?;
            return Err("REVIEW_REQUIRED".into());
        }
        if body["lines"].as_array().map_or(true, |l| l.is_empty()) {
            return Err("CART_EMPTY".into());
        }
        if body["quote"]["validUntilMs"].as_i64().is_some_and(|v| v < now) { return Err("QUOTE_EXPIRED".into()); }
        Self::reprice(&tx, who.company, who.outlet, &mut body, now)?;
        Self::recalc(&mut body)?; // stored amounts are never trusted
        if body["totals"]["totalAmount"].as_str() != Some(expected_total) {
            return Err("TOTAL_MISMATCH".into());
        }
        Self::reserve(&tx, who.company, cart_id, &body, now)?;
        let reservations: Vec<Value> = {
            let mut st = tx.prepare("SELECT item_id,qty FROM cart_reserve WHERE cart_id=?1 ORDER BY item_id").map_err(db_err)?;
            let r = st.query_map([cart_id], |r| Ok(json!({ "itemId": r.get::<_, String>(0)?, "qtyMilli": r.get::<_, i64>(1)? }))).map_err(db_err)?;
            r.collect::<Result<_, _>>().map_err(db_err)?
        };
        let prepared = json!({ "contract": "runly.prepared-sale/v1", "cartId": cart_id, "cartVersion": version + 1, "companyId": who.company, "outletId": who.outlet, "terminalId": who.terminal, "operatorId": owner,
            "currency": body["currency"], "lines": body["lines"], "totals": body["totals"], "snapshotRef": body["snapshotRef"], "reservations": reservations, "authorizations": body["authorizations"], "customer": body["customer"], "quote": body["quote"], "preparedAt": now });
        body["preparedHash"] = json!(sha_hex(&prepared));
        body["prepared"] = prepared;
        body["reservationReleased"] = json!(false);
        self.cart_save(&tx, who, cart_id, "READY_FOR_PAYMENT", &owner, version + 1, &body, now)?;
        Self::mark_op(&tx, op_id, cart_id, now)?;
        tx.commit().map_err(db_err)?;
        Ok(Self::view("READY_FOR_PAYMENT", version + 1, &owner, cart_id, &body))
    }

    /// What F02-C will consume: the prepared snapshot, only if intact and still the one the caller expects.
    pub fn cart_prepared(&mut self, who: &Who, cart_id: &str, expected_hash: &str) -> Result<Value, String> {
        let tx = self.begin()?;
        let (state, _v, _o, body) = self.cart_row(&tx, who, cart_id)?;
        if state != "READY_FOR_PAYMENT" {
            return Err("NOT_PREPARED".into());
        }
        let prepared = body["prepared"].clone();
        let h = sha_hex(&prepared);
        if body["preparedHash"].as_str() != Some(&h) || h != expected_hash {
            return Err("PREPARED_CHANGED".into());
        }
        Ok(prepared)
    }
}

/// F04-C: a scanned or typed code to ONE catalog row. Exact SKU, then exact barcode (case and leading zeros kept). Two rows
/// answering the same code is CODE_AMBIGUOUS (the screen lets the operator pick), never "the first one". Only when nothing
/// matched exactly, the GS1 equivalence of the same number is tried: UPC-A (12 digits) == EAN-13 with a leading 0. A code
/// is never read as a quantity, a price or a command.
pub fn resolve_code(tx: &rusqlite::Connection, company: &str, code: &str) -> Result<Option<String>, String> {
    if code.is_empty() || code.chars().count() > 128 || code.chars().any(|c| c.is_control() && c != '\u{1d}') { return Err("INVALID_CODE".into()); }
    let find = |col: &str, v: &str| -> Result<Vec<String>, String> {
        let mut st = tx.prepare_cached(&format!("SELECT id FROM catalog_item WHERE company_id=?1 AND {col}=?2 LIMIT 2")).map_err(super::db_err)?;
        let ids = st.query_map(params![company, v], |r| r.get::<_, String>(0)).map_err(super::db_err)?.collect::<Result<Vec<_>, _>>().map_err(super::db_err)?;
        Ok(ids)
    };
    let mut alts = vec![code.to_string()];
    if code.bytes().all(|b| b.is_ascii_digit()) {
        if code.len() == 12 { alts.push(format!("0{code}")) } else if code.len() == 13 && code.starts_with('0') { alts.push(code[1..].to_string()) }
    }
    for (i, v) in alts.iter().enumerate() {
        for col in ["sku", "barcode"] {
            if i > 0 && col == "sku" { continue; } // the GS1 equivalence is about barcodes only
            let ids = find(col, v)?;
            if ids.len() > 1 { return Err("CODE_AMBIGUOUS".into()); }
            if let Some(id) = ids.into_iter().next() { return Ok(Some(id)); }
        }
    }
    Ok(None)
}

/// (unit, minimum, step, tracks stock) of a catalog row; a row from before F05-C0 is a piece item sold one at a time.
fn item_rule(item: &Value) -> (String, String, String, bool) {
    (item["quantityUnit"].as_str().unwrap_or("PIECE").to_string(), item["quantityMin"].as_str().unwrap_or("1").to_string(), item["quantityStep"].as_str().unwrap_or("1").to_string(), item["trackStock"].as_bool().unwrap_or(true))
}
