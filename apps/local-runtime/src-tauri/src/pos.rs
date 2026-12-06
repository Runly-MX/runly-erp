//! F02-B: POS workspace commands. Authorization is decided here on every call; the UI only sends intents.
//! Nothing in this file charges, issues a folio or consumes stock: it prepares a sale for F02-C.
use crate::identity::has_cap;
use crate::runtime::{cap, is_uuid, Runtime, APP_ID};
use crate::store::cart::Who;
use serde_json::{json, Value};

fn s<'a>(a: &'a Value, k: &str) -> Result<&'a str, String> { a[k].as_str().filter(|v| !v.is_empty() && v.len() <= 200).ok_or_else(|| format!("INVALID_ARG:{k}")) }
fn op(a: &Value) -> Result<&str, String> { let o = s(a, "opId")?; if is_uuid(o) { Ok(o) } else { Err("INVALID_OP_ID".into()) } }
fn int(a: &Value, k: &str) -> Result<i64, String> { a[k].as_i64().ok_or_else(|| format!("INVALID_ARG:{k}")) }

impl Runtime {
    /// The terminal this device was provisioned for (None for apps/grants without one).
    pub fn pos_terminal(&self) -> Result<Option<String>, String> {
        if APP_ID != "runly.pos" { return Ok(None); }
        let id = self.identity()?;
        Ok(self.claims(&id).and_then(|c| c["terminalId"].as_str().map(String::from)))
    }
    /// Whether a lease request is due, with the request id that must be reused until the instance's answer is installed.
    pub fn folio_lease_need(&mut self, company: &str) -> Result<(bool, String, i64), String> {
        let st = self.store_mut()?;
        let status = st.folio_status(company)?;
        let have_series = status["series"].as_array().is_some_and(|s| !s.is_empty());
        let low = status["series"].as_array().map_or(true, |s| s.iter().all(|x| x["status"] != "ACTIVE" || x["remaining"].as_i64().unwrap_or(0) < 100));
        let req = match st.meta("folio_lease_req")? { Some(r) => r, None => { let r = crate::runtime::uuid_v4()?; if low || !have_series { st.set_meta("folio_lease_req", &r)?; } r } };
        Ok((low || !have_series, req, st.restore_epoch()?))
    }
    pub fn folio_lease_install(&mut self, company: &str, body: &Value, now: i64) -> Result<Value, String> {
        let st = self.store_mut()?;
        st.folio_install_series(company, &body["series"], now)?;
        let r = st.folio_install_lease(company, &body["lease"], now)?;
        st.conn.execute("DELETE FROM runtime_meta WHERE key='folio_lease_req'", []).map_err(crate::store::db_err)?;
        Ok(r)
    }

    /// Closed set of cart actions. Returns `{ok:false, reason}` for authorization denials and Err(code) for failures.
    pub fn pos_cart(&mut self, action: &str, a: &Value, now: i64) -> Result<Value, String> {
        if APP_ID != "runly.pos" { return Err("NOT_POS".into()); }
        let intent = if matches!(action, "list" | "get" | "quotas" | "folio") { "read" } else { "create" };
        let (id, user) = match self.gate(&cap("sale.create"), intent, now)? { Ok(v) => v, Err(denied) => return Ok(denied) };
        let claims = self.claims(&id).ok_or("NOT_PROVISIONED")?;
        let (company, outlet, terminal) = (id.company_id.clone().ok_or("NOT_PROVISIONED")?, claims["branchId"].as_str().ok_or("NO_TERMINAL")?.to_string(), claims["terminalId"].as_str().ok_or("NO_TERMINAL")?.to_string());
        let can_discount = has_cap(&claims, &user, &cap("discount.apply"));
        let is_supervisor = has_cap(&claims, &user, "device.recover");
        // Approver for a discount above the operator's limit: a DIFFERENT enrolled supervisor proves their PIN now.
        let approver = if action == "discount" && a["approver"].is_object() {
            let (ap, pin) = (s(&a["approver"], "userId")?.to_string(), s(&a["approver"], "pin")?.to_string());
            if ap == user { return Err("SUPERVISOR_MUST_DIFFER".into()); }
            if !has_cap(&claims, &ap, "device.recover") || !has_cap(&claims, &ap, &cap("discount.apply")) { return Ok(json!({ "ok": false, "reason": "APPROVER_NOT_AUTHORIZED" })); }
            let r = self.verify_pin(&ap, &pin, now)?;
            if r["ok"] != json!(true) { return Ok(json!({ "ok": false, "reason": "APPROVER_PIN", "detail": r["reason"] })); }
            self.audit(now, "discount-approved", Some(&ap))?;
            Some(ap)
        } else { None };
        let who = Who { company: &company, outlet: &outlet, terminal: &terminal, user: &user, can_discount, is_supervisor };
        let st = self.store_mut()?;
        let r = match action {
            "create" => { let cid = crate::runtime::uuid_v4()?; st.cart_create(&who, op(a)?, &cid, now) }
            "add" => {
                // Pieces only: a fractional or non-numeric quantity is an error, never silently rounded to 1.
                let qty = if a["qty"].is_null() { 1 } else { a["qty"].as_i64().ok_or("INVALID_QTY")? };
                st.cart_add(&who, s(a, "cartId")?, op(a)?, a["code"].as_str(), a["itemId"].as_str(), qty, now)
            }
            "setQty" => st.cart_set_qty(&who, s(a, "cartId")?, op(a)?, s(a, "lineId")?, int(a, "qty")?, now),
            "discount" => st.cart_discount(&who, s(a, "cartId")?, op(a)?, s(a, "lineId")?, s(a, "kind")?, a["value"].as_str().unwrap_or(""), approver.as_deref(), now),
            "suspend" => st.cart_suspend(&who, s(a, "cartId")?, op(a)?, now),
            "resume" => st.cart_resume(&who, s(a, "cartId")?, op(a)?, now),
            "cancel" => st.cart_cancel(&who, s(a, "cartId")?, op(a)?, now),
            "accept" => st.cart_accept_changes(&who, s(a, "cartId")?, op(a)?, now),
            "prepare" => st.cart_prepare(&who, s(a, "cartId")?, op(a)?, s(a, "expectedTotal")?, now),
            "prepared" => st.cart_prepared(&who, s(a, "cartId")?, s(a, "hash")?).map(|p| json!({ "ok": true, "prepared": p })),
            "get" => st.cart_get(&who, s(a, "cartId")?, now),
            "list" => { st.cart_expire_holds(&company, now)?; let states: Vec<&str> = a["states"].as_array().map(|x| x.iter().filter_map(|v| v.as_str()).collect()).unwrap_or_default(); st.cart_list(&who, &states).map(|mut v| { v["ok"] = json!(true); v }) }
            "folio" => st.folio_status(&company).map(|mut v| { v["ok"] = json!(true); v }),
            "quotas" => st.quota_status(&company, now).map(|mut v| { v["ok"] = json!(true); v }),
            _ => Err("UNKNOWN_ACTION".into()),
        }?;
        if matches!(action, "prepare" | "cancel" | "suspend") { self.audit(now, &format!("cart-{action}"), Some(&user))?; }
        Ok(r)
    }
}
